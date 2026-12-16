import type { InboxResponse, Page } from '../src/index.js'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import { pageOf } from '../src/index.js'

describe('pageOf', () => {
  // `Page` is what the server and Studio type a page as, so the wire shape must parse into one.
  it('parses into a Page of its item', () => {
    const page = pageOf(z.object({ id: z.string() }), 'TestPage')
    expectTypeOf<z.infer<typeof page>>().toExtend<Page<{ id: string }>>()
    expect(page.parse({ items: [{ id: 'a' }], total: 3 })).toEqual({ items: [{ id: 'a' }], total: 3 })
  })

  it('keeps an inbox response a Page of its items', () => {
    expectTypeOf<InboxResponse>().toExtend<Page<InboxResponse['items'][number]>>()
  })
})
