import { describe, expect, it } from 'vitest'
import { nextOffset } from '@/lib/pagedList'

const page = (count: number, total: number) => ({ items: Array.from({ length: count }, (_, index) => index), total })

describe('nextOffset', () => {
  it('starts the next page after everything loaded so far', () => {
    expect(nextOffset([page(20, 45), page(20, 45)])).toBe(40)
  })

  it('stops once every item is loaded', () => {
    expect(nextOffset([page(20, 25), page(5, 25)])).toBeUndefined()
  })

  it('stops on an empty page, so a total that shrank while reading does not ask forever', () => {
    expect(nextOffset([page(20, 30), page(0, 30)])).toBeUndefined()
  })

  it('stops on an empty list', () => {
    expect(nextOffset([page(0, 0)])).toBeUndefined()
  })
})
