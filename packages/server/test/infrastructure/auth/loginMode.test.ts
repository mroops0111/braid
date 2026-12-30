import { describe, expect, it } from 'vitest'
import { assertNoRetiredAccessSettings, chooseLoginMode } from '../../../src/infrastructure/auth/loginMode.js'

const OIDC = {
  BRAID_OIDC_ISSUER: 'https://as.example.com',
  BRAID_OIDC_CLIENT_ID: 'braid',
  BRAID_OIDC_CLIENT_SECRET: 'shh',
}

describe('chooseLoginMode', () => {
  it('signs people in through the authorization server when one is named', () => {
    expect(chooseLoginMode(OIDC)).toEqual({
      kind: 'oidc',
      issuer: 'https://as.example.com',
      clientId: 'braid',
      clientSecret: 'shh',
      extraScopes: [],
    })
  })

  it('reads extra scopes as a space-separated list, for an issuer that routes sign-in by scope', () => {
    const mode = chooseLoginMode({ ...OIDC, BRAID_OIDC_SCOPES: ' urn:zitadel:iam:org:id:42   offline_access ' })
    expect(mode.kind === 'oidc' && mode.extraScopes).toEqual(['urn:zitadel:iam:org:id:42', 'offline_access'])
  })

  it('names what is missing when the issuer is named but incomplete', () => {
    const mode = chooseLoginMode({ BRAID_OIDC_ISSUER: 'https://as.example.com' })
    expect(mode.kind).toBe('none')
    expect(mode.kind === 'none' && mode.reason).toContain('BRAID_OIDC_CLIENT_ID')
    expect(mode.kind === 'none' && mode.reason).toContain('BRAID_OIDC_CLIENT_SECRET')
  })

  it('names the one missing half rather than both', () => {
    const mode = chooseLoginMode({ ...OIDC, BRAID_OIDC_CLIENT_SECRET: undefined })
    expect(mode.kind === 'none' && mode.reason).toContain('BRAID_OIDC_CLIENT_SECRET')
    expect(mode.kind === 'none' && mode.reason).not.toContain('BRAID_OIDC_CLIENT_ID ')
  })

  it('leaves nobody able to sign in without an issuer, whatever else is configured', () => {
    const mode = chooseLoginMode({ BRAID_GOOGLE_CLIENT_ID: 'id', BRAID_GOOGLE_CLIENT_SECRET: 'secret' })
    expect(mode.kind).toBe('none')
    expect(mode.kind === 'none' && mode.reason).toContain('BRAID_OIDC_ISSUER')
  })
})

describe('assertNoRetiredAccessSettings', () => {
  it('refuses to boot while an old allow list is set, rather than quietly admitting everyone', () => {
    expect(() => assertNoRetiredAccessSettings({ BRAID_ALLOWED_DOMAINS: 'example.com' })).toThrow(/BRAID_ALLOWED_DOMAINS/)
    expect(() => assertNoRetiredAccessSettings({ BRAID_ALLOWED_EMAILS: 'a@example.com' })).toThrow(/BRAID_ALLOWED_EMAILS/)
  })

  it('boots when they are unset or empty', () => {
    expect(() => assertNoRetiredAccessSettings({ BRAID_ALLOWED_DOMAINS: ' ' })).not.toThrow()
    expect(() => assertNoRetiredAccessSettings({})).not.toThrow()
  })
})
