import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { ValidationError } from '@braidhq/core'
import { z } from 'zod'

const Invite = z.object({
  email: z.string().email().transform(s => s.toLowerCase()),
  invitedAt: z.string().datetime({ offset: true }),
  // Initial server role applied when the invite is redeemed.
  // Defaults to `user`, so an admin who picks `admin` is making a deliberate choice.
  serverRole: z.enum(['admin', 'user']).default('user'),
})
export type Invite = z.infer<typeof Invite>

// Unknown keys, such as the `approvedEmails` older versions wrote, are dropped on the next write.
const Content = z.object({
  invites: z.array(Invite).default([]),
})
type Content = z.infer<typeof Content>

export interface InitialRolePolicyConfig {
  /** Admin email addresses. Matched users get serverRole='admin'. */
  readonly adminEmails?: readonly string[]
}

/**
 * What a person who signs in starts with.
 *
 * Whether they may sign in at all is the authorization server's call, made before Braid sees them.
 * Braid keeps no list of its own, so there is one place to admit or revoke someone.
 *
 * An invite at `${BRAID_HOME}/access.json`, maintained by an admin via `/admin/invites`,
 * only sets the server role a person's record is created with, and is consumed on their first sign-in.
 */
export class InitialRolePolicy {
  private readonly adminEmails: ReadonlySet<string>

  constructor(
    private readonly invitesPath: string,
    config: InitialRolePolicyConfig = {},
  ) {
    this.adminEmails = new Set((config.adminEmails ?? []).map(s => s.toLowerCase()))
  }

  /**
   * The server role a new record for this email starts with.
   * An admin email outranks an invite, and anyone else is a `user`.
   * Reads the invites every call, since they change rarely,
   * and a stale cache would let a person in with the role from before an admin's change.
   */
  async initialRoleFor(email: string): Promise<'admin' | 'user'> {
    if (this.isAdmin(email))
      return 'admin'
    const lower = email.toLowerCase()
    return (await this.readInvites()).find(i => i.email === lower)?.serverRole ?? 'user'
  }

  /**
   * Whether the email is on the admin roster.
   * An existing record is promoted on its next sign-in when its email joins the roster.
   */
  isAdmin(email: string): boolean {
    return this.adminEmails.has(email.toLowerCase())
  }

  async listInvites(): Promise<Invite[]> {
    return this.readInvites()
  }

  async addInvite(input: { email: string, serverRole?: 'admin' | 'user' }): Promise<Invite> {
    const lower = input.email.toLowerCase()
    const content = await this.readContent()
    if (content.invites.some(i => i.email === lower))
      throw new ValidationError(`Invite for "${lower}" already exists`)
    const invite: Invite = {
      email: lower,
      invitedAt: new Date().toISOString(),
      serverRole: input.serverRole ?? 'user',
    }
    content.invites.push(invite)
    await this.writeContent(content)
    return invite
  }

  /** Drops the invite for this email, if any, such as once its record exists. Idempotent. */
  async removeInvite(email: string): Promise<void> {
    const lower = email.toLowerCase()
    const content = await this.readContent()
    const filtered = content.invites.filter(i => i.email !== lower)
    if (filtered.length === content.invites.length)
      return
    await this.writeContent({ ...content, invites: filtered })
  }

  private async readInvites(): Promise<Invite[]> {
    return (await this.readContent()).invites
  }

  private async readContent(): Promise<Content> {
    try {
      const raw = await readFile(this.invitesPath, 'utf-8')
      const parsed = Content.safeParse(JSON.parse(raw))
      if (!parsed.success)
        throw new ValidationError(`Invalid access file at "${this.invitesPath}": ${parsed.error.message}`)
      return parsed.data
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { invites: [] }
      throw error
    }
  }

  private async writeContent(content: Content): Promise<void> {
    await mkdir(dirname(this.invitesPath), { recursive: true })
    await writeFile(this.invitesPath, `${JSON.stringify(content, null, 2)}\n`, 'utf-8')
  }
}
