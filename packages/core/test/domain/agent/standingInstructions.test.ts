import { makeWorkspace } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { standingInstructions } from '../../../src/index.js'

describe('standingInstructions', () => {
  it('gives a workspace that names no language nothing, so its runs read as before', () => {
    expect(standingInstructions(makeWorkspace())).toEqual([])
  })

  it('tells every run the language the workspace writes for people in', () => {
    const [instruction] = standingInstructions(makeWorkspace({ language: 'zh-Hant' }))
    expect(instruction).toContain('zh-Hant')
    expect(instruction).toContain('descriptions')
    expect(instruction).toContain('clarification')
    expect(instruction).toContain('code identifier')
  })
})
