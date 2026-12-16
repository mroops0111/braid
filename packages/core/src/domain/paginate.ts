import type { Page } from '@braidhq/schema'

/** Cuts one page out of a list that is already filtered and in order. */
export function paginate<T>(items: readonly T[], limit?: number, offset?: number): Page<T> {
  const start = offset ?? 0
  const end = limit !== undefined ? start + limit : undefined
  return { items: items.slice(start, end), total: items.length }
}
