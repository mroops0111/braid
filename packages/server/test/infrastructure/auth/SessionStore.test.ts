import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UserId } from '@braidhq/schema'
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SESSION_TTL_SECONDS, FsSessionStore, readSessionTtlSeconds } from '../../../src/infrastructure/auth/SessionStore.js'

const alice = UserId.parse('user-alice')
const bob = UserId.parse('user-bob')

describe('FsSessionStore', () => {
  let filePath: string
  let store: FsSessionStore

  beforeEach(async () => {
    const root = await mkdtemp(join(tmpdir(), 'braid-session-store-'))
    filePath = join(root, 'sessions.json')
    store = new FsSessionStore(filePath)
  })

  it('issues a token that resolves back to its user', async () => {
    const issued = await store.issue(alice)
    expect(issued.userId).toBe(alice)
    expect(issued.token.length).toBeGreaterThan(0)
    const resolved = await store.resolve(issued.token)
    expect(resolved?.userId).toBe(alice)
  })

  it('issues a distinct token each time', async () => {
    const a = await store.issue(alice)
    const b = await store.issue(alice)
    expect(a.token).not.toBe(b.token)
  })

  it('persists only the hash, never the plaintext token', async () => {
    const { token } = await store.issue(alice)
    const raw = await readFile(filePath, 'utf-8')
    expect(raw).not.toContain(token)
    const { sessions } = JSON.parse(raw)
    expect(sessions[0].tokenHash).toHaveLength(64)
    expect(sessions[0]).not.toHaveProperty('token')
  })

  it('resolve returns null for an unknown or empty token', async () => {
    expect(await store.resolve('nope')).toBeNull()
    expect(await store.resolve('')).toBeNull()
  })

  it('resolve on a fresh store with no file returns null', async () => {
    expect(await store.resolve('anything')).toBeNull()
  })

  it('resolve stamps lastUsedAt as a side effect', async () => {
    const { token } = await store.issue(alice)
    await store.resolve(token)
    const { sessions } = JSON.parse(await readFile(filePath, 'utf-8'))
    expect(sessions[0].lastUsedAt).toBeDefined()
  })

  it('carries expiresAt through issue and resolve when a ttl is given', async () => {
    const issued = await store.issue(alice, { ttlSeconds: 3600 })
    expect(issued.expiresAt).toBeDefined()
    const resolved = await store.resolve(issued.token)
    expect(resolved?.expiresAt).toBe(issued.expiresAt)
  })

  it('resolve returns null once the token has expired', async () => {
    // A negative ttl stamps expiresAt in the past, no waiting needed.
    const { token } = await store.issue(alice, { ttlSeconds: -1 })
    expect(await store.resolve(token)).toBeNull()
  })

  it('issue prunes already-expired sessions so short-lived tokens do not accumulate', async () => {
    await store.issue(alice, { ttlSeconds: -1 }) // stamps expiresAt in the past
    await store.issue(bob) // triggers the prune, then adds bob's own row

    const content = JSON.parse(await readFile(filePath, 'utf-8')) as { sessions: Array<{ userId: string }> }
    expect(content.sessions.map(s => s.userId)).toEqual([bob])
  })

  it('revoke invalidates a single token', async () => {
    const { token } = await store.issue(alice)
    await store.revoke(token)
    expect(await store.resolve(token)).toBeNull()
  })

  it('revoke on an unknown token is a no-op', async () => {
    const { token } = await store.issue(alice)
    await store.revoke('never-issued')
    expect((await store.resolve(token))?.userId).toBe(alice)
  })

  it('revokeAllForUser drops that user sessions and leaves others', async () => {
    const a1 = await store.issue(alice)
    const a2 = await store.issue(alice)
    const b1 = await store.issue(bob)
    await store.revokeAllForUser(alice)
    expect(await store.resolve(a1.token)).toBeNull()
    expect(await store.resolve(a2.token)).toBeNull()
    expect((await store.resolve(b1.token))?.userId).toBe(bob)
  })

  it('revokeAllForUser with no matching sessions is a no-op', async () => {
    const b1 = await store.issue(bob)
    await store.revokeAllForUser(alice)
    expect((await store.resolve(b1.token))?.userId).toBe(bob)
  })

  it('expires every session, after a week unless the store is given another lifetime', async () => {
    const lifetime = async (s: FsSessionStore) => Date.parse((await s.issue(alice)).expiresAt) - Date.now()
    expect(await lifetime(store)).toBeGreaterThan((DEFAULT_SESSION_TTL_SECONDS - 60) * 1000)
    expect(await lifetime(store)).toBeLessThanOrEqual(DEFAULT_SESSION_TTL_SECONDS * 1000)
    const hour = new FsSessionStore(filePath, { ttlSeconds: 3600 })
    expect(await lifetime(hour)).toBeGreaterThan(3540 * 1000)
    expect(await lifetime(hour)).toBeLessThanOrEqual(3600 * 1000)
  })

  it('expires a session written before sessions expired, a lifetime after it was created', async () => {
    // A token issued by an older server has no expiresAt, and must not outlive the upgrade.
    const { token } = await store.issue(alice)
    const content = JSON.parse(await readFile(filePath, 'utf-8')) as { sessions: Array<Record<string, unknown>> }
    content.sessions = content.sessions.map(({ expiresAt: _, ...row }) => row)
    await writeFile(filePath, JSON.stringify(content))
    expect((await new FsSessionStore(filePath, { ttlSeconds: 3600 }).resolve(token))?.userId).toBe(alice)

    content.sessions = content.sessions.map(row => ({ ...row, createdAt: '2025-01-01T00:00:00.000Z' }))
    await writeFile(filePath, JSON.stringify(content))
    expect(await new FsSessionStore(filePath, { ttlSeconds: 3600 }).resolve(token)).toBeNull()
  })
})

describe('readSessionTtlSeconds', () => {
  it('is a week when unset', () => {
    expect(readSessionTtlSeconds(undefined)).toBe(DEFAULT_SESSION_TTL_SECONDS)
    expect(readSessionTtlSeconds(' ')).toBe(DEFAULT_SESSION_TTL_SECONDS)
  })

  it('reads hours as seconds', () => {
    expect(readSessionTtlSeconds('24')).toBe(86_400)
    expect(readSessionTtlSeconds('0.5')).toBe(1800)
  })

  it.each(['0', '-1', 'abc', '0.0001', '1e10'])('refuses %s, which would never expire, expire at once, or overflow a date', (raw) => {
    expect(() => readSessionTtlSeconds(raw)).toThrow(/BRAID_SESSION_TTL_HOURS/)
  })
})
