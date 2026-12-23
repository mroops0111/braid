import type { OpenAPIHono } from '@hono/zod-openapi'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/app.js'
import { composeFsApp } from '../../src/composeFsApp.js'

const STUDIO_URL = 'http://localhost:5173'

interface MockedFetchInputs {
  /** Profile the userinfo endpoint will return. */
  profile?: { sub: string, email: string, name: string }
  /** Make the token exchange call fail with a 4xx. */
  tokenFails?: boolean
}

function mockGoogleFetch(inputs: MockedFetchInputs = {}): void {
  const profile = inputs.profile ?? { sub: 'goog-sub-test', email: 'user@example.com', name: 'Test User' }
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (url.includes('oauth2.googleapis.com/token')) {
      if (inputs.tokenFails) {
        return new Response('invalid_grant', { status: 400, statusText: 'Bad Request' })
      }
      return new Response(JSON.stringify({ access_token: 'fake-access-token' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url.includes('userinfo')) {
      return new Response(JSON.stringify(profile), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    throw new Error(`Unmocked fetch: ${url}`)
  })
}

async function buildAuthApp(invites: { email: string, serverRole: 'admin' | 'user' }[] = []): Promise<OpenAPIHono> {
  const braidHome = await mkdtemp(join(tmpdir(), 'braid-auth-callback-'))
  const invitedAt = new Date().toISOString()
  await writeFile(join(braidHome, 'access.json'), JSON.stringify({ invites: invites.map(i => ({ ...i, invitedAt })) }))
  process.env.BRAID_GOOGLE_CLIENT_ID = 'test-client'
  process.env.BRAID_GOOGLE_CLIENT_SECRET = 'test-secret'
  process.env.BRAID_GOOGLE_LOGIN_REDIRECT_URI = `${STUDIO_URL}/auth/google/callback`
  process.env.BRAID_STUDIO_URL = STUDIO_URL
  const deps = await composeFsApp({ braidHome })
  return createApp(deps)
}

async function startFlow(app: OpenAPIHono): Promise<string> {
  const response = await app.request('/auth/google/start')
  expect(response.status).toBe(200)
  const body = await response.json() as { authorizationUrl: string }
  const url = new URL(body.authorizationUrl)
  const state = url.searchParams.get('state')
  expect(state).not.toBeNull()
  return state!
}

describe('OAuth callback', () => {
  it('adopts an existing record by email when the provider changes, rather than forking the person', async () => {
    // An authorization server taking over the login changes the `sub`, though the person behind it is the same.
    // Joining on `sub` alone would create a second record,
    // and their workspaces, runs, and proposals would stay on the first.
    const app = await buildAuthApp()
    mockGoogleFetch({ profile: { sub: 'first-provider', email: 'user@example.com', name: 'Test User' } })
    const first = await app.request(`/auth/google/callback?code=c1&state=${await startFlow(app)}`)
    expect(first.status).toBe(302)

    vi.restoreAllMocks()
    mockGoogleFetch({ profile: { sub: 'second-provider', email: 'user@example.com', name: 'Renamed' } })
    const second = await app.request(`/auth/google/callback?code=c2&state=${await startFlow(app)}`)
    expect(second.status).toBe(302)

    const tokenOf = (response: Response): string =>
      new URL(response.headers.get('location')!).hash.replace('#token=', '')
    const userOf = async (token: string): Promise<{ id: string, email: string } | null> => {
      const body = await (await app.request('/auth/whoami', {
        headers: { Authorization: `Bearer ${token}` },
      })).json() as { user: { id: string, email: string } | null }
      return body.user
    }

    const firstUser = await userOf(tokenOf(first))
    const secondUser = await userOf(tokenOf(second))
    expect(firstUser?.email).toBe('user@example.com')
    expect(secondUser?.id).toBe(firstUser?.id)
  })

  beforeEach(() => {
    mockGoogleFetch()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    delete process.env.BRAID_GOOGLE_CLIENT_ID
    delete process.env.BRAID_GOOGLE_CLIENT_SECRET
    delete process.env.BRAID_GOOGLE_LOGIN_REDIRECT_URI
    delete process.env.BRAID_STUDIO_URL
  })

  it('returns a session only to the browsers CORS answers, the dev defaults when none are named', async () => {
    const app = await buildAuthApp()
    const start = (returnTo: string) => app.request(`/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`)
    expect((await start('http://127.0.0.1:4173/')).status).toBe(200)
    expect((await start('https://evil.example/')).status).toBe(400)
  })

  it('redirects to studio with a session token after a successful sign-in', async () => {
    const app = await buildAuthApp()
    const state = await startFlow(app)

    const response = await app.request(`/auth/google/callback?code=fake-code&state=${state}`)

    expect(response.status).toBe(302)
    const location = response.headers.get('Location')
    expect(location).toMatch(/^http:\/\/localhost:5173#token=/)
  })

  it('redirects to studio with an error when the state token is unknown', async () => {
    const app = await buildAuthApp()

    const response = await app.request('/auth/google/callback?code=anything&state=never-issued')

    expect(response.status).toBe(302)
    const location = response.headers.get('Location') ?? ''
    expect(location).toContain('auth-error=')
    expect(decodeURIComponent(location)).toMatch(/Session expired/)
  })

  it('redirects to studio with an error when Google upstream returns error', async () => {
    const app = await buildAuthApp()

    const response = await app.request('/auth/google/callback?error=access_denied&state=anything')

    expect(response.status).toBe(302)
    const location = response.headers.get('Location') ?? ''
    expect(location).toContain('auth-error=')
  })

  it('redirects to studio with an error when the token exchange fails', async () => {
    mockGoogleFetch({ tokenFails: true })
    const app = await buildAuthApp()
    const state = await startFlow(app)

    const response = await app.request(`/auth/google/callback?code=fake-code&state=${state}`)

    expect(response.status).toBe(302)
    const location = response.headers.get('Location') ?? ''
    expect(location).toContain('auth-error=')
  })

  it('admits anyone the provider signs in, since the provider decides who may', async () => {
    mockGoogleFetch({ profile: { sub: 'goog-stranger', email: 'stranger@elsewhere.com', name: 'Stranger' } })
    const app = await buildAuthApp()
    const state = await startFlow(app)

    const response = await app.request(`/auth/google/callback?code=fake-code&state=${state}`)

    expect(response.headers.get('Location')).toMatch(/^http:\/\/localhost:5173#token=/)
  })

  it('gives a new user the role their invite carries, and redeems it', async () => {
    const app = await buildAuthApp([{ email: 'user@example.com', serverRole: 'admin' }])
    const response = await app.request(`/auth/google/callback?code=fake-code&state=${await startFlow(app)}`)
    const token = new URL(response.headers.get('location')!).hash.replace('#token=', '')

    const whoami = await (await app.request('/auth/whoami', {
      headers: { Authorization: `Bearer ${token}` },
    })).json() as { user: { serverRole: string } | null }
    expect(whoami.user?.serverRole).toBe('admin')
  })
})
