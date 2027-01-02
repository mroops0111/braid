import type { EdgeId, NodeId, ProposalChange, ProposalChangeKey } from '@braidhq/schema'
import { ValidationError } from '../errors.js'

// The order operations are applied in. Additions come before what needs them, and node removals last.
const OPERATION_RANK: Record<ProposalChange['operation'], number> = {
  removeEdge: 0,
  addNode: 1,
  updateNode: 2,
  addEdge: 3,
  updateEdge: 4,
  removeNode: 5,
}

/** The key a change on this node or edge is held under. */
export function changeKey(target: { readonly nodeId: NodeId } | { readonly edgeId: EdgeId }): ProposalChangeKey {
  return 'nodeId' in target ? `node:${target.nodeId}` : `edge:${target.edgeId}`
}

/**
 * Changes as operations, in an order the graph can apply in one pass.
 * The rank is a record over every kind, so a new kind of change cannot be added without being placed.
 */
export function inApplyOrder<T extends { readonly operation: ProposalChange['operation'] }>(changes: readonly T[]): T[] {
  return [...changes].sort((left, right) => OPERATION_RANK[left.operation] - OPERATION_RANK[right.operation])
}

/** The key a change is held under, the node or edge it targets. */
export function changeKeyOf(change: ProposalChange): ProposalChangeKey {
  switch (change.operation) {
    case 'addNode':
      return changeKey({ nodeId: change.payload.id })
    case 'updateNode':
    case 'removeNode':
      return changeKey({ nodeId: change.nodeId })
    case 'addEdge':
      return changeKey({ edgeId: change.payload.id })
    case 'updateEdge':
    case 'removeEdge':
      return changeKey({ edgeId: change.edgeId })
  }
}

/**
 * The change that results from putting `next` where `held` already stands for the same target.
 *
 * An update is applied on top of what is held, the way the graph would apply the two in turn.
 * Updating something the draft removes contradicts the draft, so it is refused.
 */
export function foldChange(held: ProposalChange, next: ProposalChange): ProposalChange {
  switch (next.operation) {
    case 'updateNode':
      if (held.operation === 'addNode')
        return { ...held, payload: { ...held.payload, ...setFields(withoutId(next.patch)) } }
      if (held.operation === 'updateNode')
        return { ...held, patch: { ...held.patch, ...setFields(next.patch) } }
      throw new ValidationError(`The draft removes node "${next.nodeId}", so it cannot also update it. Drop the removal first.`)
    case 'updateEdge':
      if (held.operation === 'addEdge')
        return { ...held, payload: { ...held.payload, ...setFields(withoutId(next.patch)) } }
      if (held.operation === 'updateEdge')
        return { ...held, patch: { ...held.patch, ...setFields(next.patch) } }
      throw new ValidationError(`The draft removes edge "${next.edgeId}", so it cannot also update it. Drop the removal first.`)
    case 'addNode':
    case 'removeNode':
    case 'addEdge':
    case 'removeEdge':
      return next
  }
}

function withoutId<T extends { id?: unknown }>(patch: T): Omit<T, 'id'> {
  const { id: _id, ...rest } = patch
  return rest
}

/** A patch's fields with the ones it leaves unset taken out, so spreading it never clears a field. */
export function setFields<T extends object>(patch: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> }
}
