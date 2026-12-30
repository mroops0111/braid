import type { LoginProvider } from '../../src/infrastructure/auth/LoginProvider.js'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SystemClock } from '@braidhq/core'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { AccessPolicy } from '../../src/infrastructure/auth/AccessPolicy.js'
import { FsSessionStore } from '../../src/infrastructure/auth/SessionStore.js'
import { UserRegistryFile } from '../../src/infrastructure/users/UserRegistryFile.js'
import { errorHandler } from '../../src/middleware/error.js'
import { createAuthRouter } from '../../src/routes/auth.js'

const STUDIO = 'https://studio.example.com'

const provider: LoginProvider = {
  id: 'oidc',
  buildLoginUrl: ({ state }) => `https://issuer.example.com/authorize?state=${state}`,
  loginWithCode: async () => ({ sub: 's-1', email: 'alice@example.com', displayName: 'Alice' }),
}

async function appWith(options: { trustedOrigins?: readonly string[], sessionTtlSeconds?: number } = {}) {
  const { sessionTtlSeconds, ...routerOptions } = options
  const dir = await mkdtemp(join(tmpdir(), 'auth-router-'))
  const sessionStore = new FsSessionStore(join(dir, 'sessions.json'), sessionTtlSeconds === undefined ? {} : { ttlSeconds: sessionTtlSeconds })
  const accessPolicy = new AccessPolicy(join(dir, 'access.json'))
  await accessPolicy.addInvite({ email: 'alice@example.com' })
  const app = new Hono()
  app.onError(errorHandler)
  app.route('/auth', createAuthRouter({
    clock: new SystemClock(),
    sessionStore,
    accessPolicy,
    userRegistry: new UserRegistryFile(join(dir, 'users.json')),
    loginProviders: [provider],
    studioUrl: STUDIO,
    requiresAuth: true,
    ...routerOptions,
  }))
  return { app, sessionStore }
}

async function signIn(app: Hono, returnTo: string): Promise<Response> {
  const start = await app.request(`/auth/oidc/start?returnTo=${encodeURIComponent(returnTo)}`)
  const { authorizationUrl } = await start.json() as { authorizationUrl: string }
  const state = new URL(authorizationUrl).searchParams.get('state')!
  return app.request(`/auth/oidc/callback?code=c&state=${state}`)
}

describe('auth router returnTo', () => {
  it('refuses to send a session to an origin it does not trust', async () => {
    // Otherwise anyone can start a sign-in that hands the victim's token to their own site.
    const { app } = await appWith()
    const res = await app.request(`/auth/oidc/start?returnTo=${encodeURIComponent('https://evil.example/')}`)
    expect(res.status).toBe(400)
  })

  it('accepts Studio itself and the origins a deployment names', async () => {
    const { app } = await appWith({ trustedOrigins: ['https://desktop.example.com'] })
    expect((await signIn(app, `${STUDIO}/#/ws`)).headers.get('location')).toMatch(/^https:\/\/studio\.example\.com\/#\/ws#token=/)
    expect((await signIn(app, 'https://desktop.example.com/')).status).toBe(302)
  })

  it('does not name the trusted origins to whoever is refused', async () => {
    const { app } = await appWith({ trustedOrigins: ['https://internal.example.com'] })
    const res = await app.request(`/auth/oidc/start?returnTo=${encodeURIComponent('https://evil.example/')}`)
    expect(await res.text()).not.toContain('internal.example.com')
  })

  it('tells a trusted custom scheme apart from any other, and refuses a URL with no host', async () => {
    // WHATWG gives every custom scheme the origin "null", so comparing origins alone would trust evil:// too.
    const { app } = await appWith({ trustedOrigins: ['tauri://localhost'] })
    expect((await signIn(app, 'tauri://localhost/')).status).toBe(302)
    for (const returnTo of ['evil://attacker.example/steal', 'tauri://attacker.example/', 'data:text/html,x', 'javascript:alert(1)']) {
      const res = await app.request(`/auth/oidc/start?returnTo=${encodeURIComponent(returnTo)}`)
      expect(res.status, returnTo).toBe(400)
    }
  })

  it('refuses an untrusted return address on sign-out too', async () => {
    const { app } = await appWith()
    const res = await app.request('/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ returnTo: 'https://evil.example/' }),
    })
    expect(res.status).toBe(400)
  })
})

describe('auth router sessions', () => {
  it('issues a session that expires after the configured lifetime', async () => {
    const { app, sessionStore } = await appWith({ sessionTtlSeconds: 3600 })
    const location = (await signIn(app, STUDIO)).headers.get('location')!
    const token = decodeURIComponent(location.split('#token=')[1]!)
    const session = await sessionStore.resolve(token)
    expect(session?.userId).toBeDefined()
    const lifetime = Date.parse(session!.expiresAt!) - Date.now()
    expect(lifetime).toBeGreaterThan(3500 * 1000)
    expect(lifetime).toBeLessThanOrEqual(3600 * 1000)
  })
})
