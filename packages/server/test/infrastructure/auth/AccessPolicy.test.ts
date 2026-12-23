import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AccessPolicy } from '../../../src/infrastructure/auth/AccessPolicy.js'
import { AllowlistAdmission, OpenAdmission } from '../../../src/infrastructure/auth/Admission.js'

async function invitesPath(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), 'access-policy-')), 'access.json')
}

describe('accessPolicy', () => {
  it('lets an invite in that the admission would turn away', async () => {
    const policy = new AccessPolicy(await invitesPath(), { admission: new AllowlistAdmission({}) })
    await policy.addInvite({ email: 'bob@example.com' })
    const decision = await policy.decide('bob@example.com')
    expect(decision.allow).toBe(true)
    expect(decision.viaInvite?.email).toBe('bob@example.com')
  })

  it('turns away someone neither admitted nor invited', async () => {
    const policy = new AccessPolicy(await invitesPath(), { admission: new AllowlistAdmission({}) })
    const decision = await policy.decide('mallory@example.com')
    expect(decision.allow).toBe(false)
    expect(decision.reason).toBeDefined()
  })

  it('still redeems an invite under open admission, so the role it carries applies', async () => {
    const policy = new AccessPolicy(await invitesPath(), { admission: new OpenAdmission() })
    await policy.addInvite({ email: 'carol@example.com', serverRole: 'admin' })
    expect((await policy.decide('carol@example.com')).viaInvite?.serverRole).toBe('admin')
    expect((await policy.decide('dave@example.com')).allow).toBe(true)
  })
})
