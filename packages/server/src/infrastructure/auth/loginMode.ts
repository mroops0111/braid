/**
 * Which browser sign-in a deployment offers.
 *
 * Always an authorization server Braid trusts, so who may sign in is decided there and nowhere else.
 */
export type LoginMode =
  | {
    readonly kind: 'oidc'
    readonly issuer: string
    readonly clientId: string
    readonly clientSecret: string
    /** Asked for beside `openid email profile`, for an issuer that picks an organization by scope. */
    readonly extraScopes: readonly string[]
  }
  /** Nobody can sign in. `reason` names what is missing, for the boot log. */
  | { readonly kind: 'none', readonly reason: string }

const ISSUER_VAR = 'BRAID_OIDC_ISSUER'
const CLIENT_ID_VAR = 'BRAID_OIDC_CLIENT_ID'
const CLIENT_SECRET_VAR = 'BRAID_OIDC_CLIENT_SECRET'
const SCOPES_VAR = 'BRAID_OIDC_SCOPES'

/** Pure, so the rule is testable without building a provider. */
export function chooseLoginMode(env: Readonly<Record<string, string | undefined>>): LoginMode {
  const issuer = env[ISSUER_VAR]
  if (!issuer)
    return { kind: 'none', reason: `${ISSUER_VAR} is not set.` }
  const clientId = env[CLIENT_ID_VAR]
  const clientSecret = env[CLIENT_SECRET_VAR]
  if (clientId && clientSecret)
    return { kind: 'oidc', issuer, clientId, clientSecret, extraScopes: env[SCOPES_VAR]?.split(/\s+/).filter(Boolean) ?? [] }
  const missing = [
    ...(clientId ? [] : [CLIENT_ID_VAR]),
    ...(clientSecret ? [] : [CLIENT_SECRET_VAR]),
  ]
  return {
    kind: 'none',
    reason: `${ISSUER_VAR} is set, so sign-in goes through it, but ${missing.join(' and ')} is missing.`,
  }
}

// Settings older versions read to admit people, which a deployment upgrading may still carry.
const RETIRED_ACCESS_VARS = ['BRAID_ALLOWED_DOMAINS', 'BRAID_ALLOWED_EMAILS']

/**
 * Refuses to boot while an allow list older versions enforced is still set.
 * Ignoring it would quietly admit everyone the issuer signs in, the people it used to keep out included.
 */
export function assertNoRetiredAccessSettings(env: Readonly<Record<string, string | undefined>>): void {
  const set = RETIRED_ACCESS_VARS.filter(name => env[name]?.trim())
  if (set.length > 0) {
    throw new Error(
      `${set.join(' and ')} no longer limit who signs in, the authorization server does. `
      + 'Restrict access there, such as with GOOGLE_HOSTED_DOMAIN on the bundled Keycloak, then remove them.',
    )
  }
}
