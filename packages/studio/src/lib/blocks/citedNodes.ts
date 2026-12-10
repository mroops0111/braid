import type { EmittedBlock, NodeId } from '@braidhq/schema'
import { NODE_REFERENCE_KIND, scanReferences } from '@braidhq/schema'

/** Block fields that list nodes the block stands on, such as a trace's `cited` or a section's `covers`. */
const NODE_LIST_FIELDS = new Set(['cited', 'nodes', 'covers'])

/**
 * Every node an answer cites, in the order the answer first names it.
 *
 * Read from the block fields that carry node ids, from evidence copied off a node,
 * and from `@node:` references in the prose, so a block kind added later is covered as long as it uses those fields.
 */
export function citedNodeIds(blocks: readonly EmittedBlock[]): NodeId[] {
  const found = new Set<NodeId>()
  const visit = (value: unknown, field: string | null): void => {
    if (typeof value === 'string') {
      if (field === 'nodeId' || (field !== null && NODE_LIST_FIELDS.has(field)))
        found.add(value as NodeId)
      for (const match of scanReferences(value)) {
        if (match.reference.kind === NODE_REFERENCE_KIND)
          found.add(match.reference.id as NodeId)
      }
      return
    }
    if (Array.isArray(value)) {
      for (const item of value)
        visit(item, field)
      return
    }
    if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value))
        visit(inner, key)
    }
  }
  for (const emitted of blocks)
    visit(emitted.block, null)
  return [...found]
}
