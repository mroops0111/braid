/**
 * Which browser sign-in a deployment offers.
 *
 * Always an authorization server Braid trusts, so who may sign in is decided there and nowhere else.
 */
export type LoginMode =
  | { readonly kind: 'oidc', readonly issuer: string, readonly clientId: string, readonly clientSecret: string }
  /** Nobody can sign in. `reason` names what is missing, for the boot log. */
  | { readonly kind: 'none', readonly reason: string }

const ISSUER_VAR = 'BRAID_OIDC_ISSUER'
const CLIENT_ID_VAR = 'BRAID_OIDC_CLIENT_ID'
const CLIENT_SECRET_VAR = 'BRAID_OIDC_CLIENT_SECRET'

/** Pure, so the rule is testable without building a provider. */
export function chooseLoginMode(env: Readonly<Record<string, string | undefined>>): LoginMode {
  const issuer = env[ISSUER_VAR]
  if (!issuer)
    return { kind: 'none', reason: `${ISSUER_VAR} is not set.` }
  const clientId = env[CLIENT_ID_VAR]
  const clientSecret = env[CLIENT_SECRET_VAR]
  if (clientId && clientSecret)
    return { kind: 'oidc', issuer, clientId, clientSecret }
  const missing = [
    ...(clientId ? [] : [CLIENT_ID_VAR]),
    ...(clientSecret ? [] : [CLIENT_SECRET_VAR]),
  ]
  return {
    kind: 'none',
    reason: `${ISSUER_VAR} is set, so sign-in goes through it, but ${missing.join(' and ')} is missing.`,
  }
}
