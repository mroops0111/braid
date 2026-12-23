/**
 * Who may sign in on their own standing, before invites and approvals are consulted.
 *
 * A deployment picks one, so the rule grows by a new implementation rather than a new branch in `AccessPolicy`.
 * Invites, approvals and admin roles stay with `AccessPolicy` whichever admission is chosen.
 */
export interface Admission {
  admits: (email: string) => boolean
}

/** Listed domains and emails only. Unset lists admit nobody, so a public instance fails closed. */
export class AllowlistAdmission implements Admission {
  private readonly domains: ReadonlySet<string>
  private readonly emails: ReadonlySet<string>

  constructor(lists: { readonly domains?: readonly string[], readonly emails?: readonly string[] }) {
    this.domains = new Set((lists.domains ?? []).map(s => s.toLowerCase()))
    this.emails = new Set((lists.emails ?? []).map(s => s.toLowerCase()))
  }

  admits(email: string): boolean {
    const lower = email.toLowerCase()
    const domain = lower.split('@')[1] ?? ''
    return this.emails.has(lower) || (domain !== '' && this.domains.has(domain))
  }
}

/**
 * Everyone the identity provider signed in.
 *
 * For a deployment whose authorization server already decides who may reach Braid,
 * so the decision is made once, there, rather than kept in two lists that drift apart.
 */
export class OpenAdmission implements Admission {
  admits(): boolean {
    return true
  }
}

const ADMISSION_VAR = 'BRAID_ADMISSION'
const DOMAINS_VAR = 'BRAID_ALLOWED_DOMAINS'
const EMAILS_VAR = 'BRAID_ALLOWED_EMAILS'

const ADMISSIONS: Readonly<Record<string, (env: Readonly<Record<string, string | undefined>>) => Admission>> = {
  allowlist: env => new AllowlistAdmission({ domains: parseCsv(env[DOMAINS_VAR]), emails: parseCsv(env[EMAILS_VAR]) }),
  open: (env) => {
    const ignored = [DOMAINS_VAR, EMAILS_VAR].filter(name => parseCsv(env[name]).length > 0)
    if (ignored.length > 0)
      throw new Error(`${ADMISSION_VAR}=open admits everyone, so ${ignored.join(' and ')} would be ignored. Unset one or the other.`)
    return new OpenAdmission()
  },
}

/**
 * Reads the admission a deployment names, `allowlist` when it names none.
 *
 * Pure, and strict at boot.
 * An unknown value or a contradiction stops the server rather than starting it with an access rule nobody chose.
 */
export function chooseAdmission(env: Readonly<Record<string, string | undefined>>): Admission {
  const name = env[ADMISSION_VAR]?.trim() || 'allowlist'
  const build = ADMISSIONS[name]
  if (!build)
    throw new Error(`${ADMISSION_VAR}="${name}" is not one of ${Object.keys(ADMISSIONS).join(', ')}.`)
  return build(env)
}

function parseCsv(input: string | undefined): readonly string[] {
  return (input ?? '').split(',').map(s => s.trim()).filter(s => s.length > 0)
}
