import type { Admission } from '../../../src/infrastructure/auth/Admission.js'
import { describe, expect, it } from 'vitest'
import { AllowlistAdmission, chooseAdmission, OpenAdmission } from '../../../src/infrastructure/auth/Admission.js'

describe('allowlistAdmission', () => {
  const admission = new AllowlistAdmission({ domains: ['Example.com'], emails: ['Alice@Other.org'] })

  it('admits a listed domain or email, whatever the case', () => {
    expect(admission.admits('bob@example.com')).toBe(true)
    expect(admission.admits('alice@other.org')).toBe(true)
  })

  it('admits nobody else, so an unset list fails closed', () => {
    expect(admission.admits('mallory@other.org')).toBe(false)
    expect(new AllowlistAdmission({}).admits('bob@example.com')).toBe(false)
  })
})

describe('openAdmission', () => {
  it('admits everyone, for a deployment whose identity provider already decides who signs in', () => {
    const admission: Admission = new OpenAdmission()
    expect(admission.admits('anyone@anywhere.test')).toBe(true)
  })
})

describe('chooseAdmission', () => {
  it('keeps the allowlist when nothing is named, so an upgrade changes nothing', () => {
    const admission = chooseAdmission({ BRAID_ALLOWED_DOMAINS: 'example.com' })
    expect(admission).toBeInstanceOf(AllowlistAdmission)
    expect(admission.admits('bob@example.com')).toBe(true)
  })

  it('opens sign-in when asked', () => {
    expect(chooseAdmission({ BRAID_ADMISSION: 'open' })).toBeInstanceOf(OpenAdmission)
  })

  it('refuses a value it does not know rather than guessing', () => {
    expect(() => chooseAdmission({ BRAID_ADMISSION: 'everyone' })).toThrow(/BRAID_ADMISSION/)
  })

  it('refuses an allowlist beside open, since one of the two would be silently ignored', () => {
    expect(() => chooseAdmission({ BRAID_ADMISSION: 'open', BRAID_ALLOWED_EMAILS: 'a@b.c' })).toThrow(/BRAID_ALLOWED_EMAILS/)
  })
})
