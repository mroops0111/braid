import { z } from 'zod'

// A list returns this many unless asked for more, so an unbounded one cannot fill a caller's context by default.
export const DEFAULT_PAGE_SIZE = 20
// A ceiling on what one call can cost a caller's context.
export const MAX_PAGE_SIZE = 100

/** One page of a longer list, with how long the whole list is. */
export interface Page<T> {
  readonly items: T[]
  /** Everything that matched, before the page was cut. */
  readonly total: number
}

/**
 * The wire shape of a page of `item`, with how many matched in all.
 *
 * Without the total a complete answer reads like the first page of a wide one.
 */
export function pageOf<T extends z.ZodType>(item: T, name: string): z.ZodObject<{ items: z.ZodArray<T>, total: z.ZodNumber }> {
  return z.object({
    items: z.array(item),
    total: z.number().int().nonnegative().openapi({ description: 'Everything matching the filters, before `limit` and `offset` cut the page.' }),
  }).openapi(name)
}
