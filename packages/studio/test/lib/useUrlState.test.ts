import { afterEach, describe, expect, it, vi } from 'vitest'
import { readUrl } from '../../src/lib/useUrlState'

function atHash(hash: string): void {
  vi.stubGlobal('window', { location: { hash } })
}

describe('readUrl', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reads a workspace surface', () => {
    atHash('#/ws/acme/bootstrap')
    expect(readUrl()).toEqual({ workspaceId: 'acme', surface: 'bootstrap' })
  })

  it('reads a url from before the batch surface was renamed as bootstrap', () => {
    atHash('#/ws/acme/batch')
    expect(readUrl()).toEqual({ workspaceId: 'acme', surface: 'bootstrap' })
  })

  it('drops an unknown surface to the workspace landing', () => {
    atHash('#/ws/acme/constructor')
    expect(readUrl()).toEqual({ workspaceId: 'acme', surface: null })
  })
})
