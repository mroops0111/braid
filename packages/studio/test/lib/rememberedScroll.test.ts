import { beforeEach, describe, expect, it } from 'vitest'
import { forgetScrollPositions, recallScroll, rememberScroll, restorableTop } from '@/lib/rememberedScroll'

describe('remembered scroll positions', () => {
  beforeEach(forgetScrollPositions)

  it('recalls a position by its key', () => {
    rememberScroll('dottedsign:ask:s1:reader', 840)
    expect(recallScroll('dottedsign:ask:s1:reader')).toBe(840)
  })

  it('keeps conversations apart', () => {
    rememberScroll('dottedsign:ask:s1:reader', 840)
    expect(recallScroll('dottedsign:ask:s2:reader')).toBeUndefined()
  })
})

describe('restorableTop', () => {
  it('restores once the content is tall enough to hold the position', () => {
    expect(restorableTop(840, 2000, 600)).toBe(840)
  })

  it('waits while the content is still too short, rather than landing short of the place', () => {
    expect(restorableTop(840, 1200, 600)).toBeNull()
  })

  it('has nothing to restore at the top', () => {
    expect(restorableTop(0, 2000, 600)).toBeNull()
  })
})
