import type { GraphNodeCreate, GraphNodePatch, GraphOperation, ModelSnapshot, NodeId, NodeTypeId } from '@braidhq/schema'

/** One node a proposal writes, and where in the operations it sits. */
export interface WrittenNode {
  readonly key: string
  readonly nodeId?: NodeId
  readonly nodeType?: NodeTypeId
  readonly name?: string
  readonly description?: string
}

/** Every node the operations create or change a name or description of, keyed by its place in the operations. */
export function writtenNodes(operations: readonly GraphOperation[], snapshot: ModelSnapshot): WrittenNode[] {
  // A node the same proposal adds can be updated by a later operation, so its type comes from the proposal too.
  const typeOf = new Map<NodeId, NodeTypeId>(snapshot.nodes.map(node => [node.id, node.type]))
  for (const operation of operations) {
    const payloads = operation.operation === 'addNode' ? [operation.payload] : operation.operation === 'addNodes' ? operation.payloads : []
    for (const payload of payloads) {
      if (payload.id)
        typeOf.set(payload.id, payload.type)
    }
  }
  const created = (key: string, payload: GraphNodeCreate): WrittenNode => ({
    key,
    ...(payload.id ? { nodeId: payload.id } : {}),
    nodeType: payload.type,
    name: payload.name,
    ...(payload.description !== undefined ? { description: payload.description } : {}),
  })
  const patched = (key: string, nodeId: NodeId, patch: GraphNodePatch): WrittenNode => {
    const nodeType = patch.type ?? typeOf.get(nodeId)
    return {
      key,
      nodeId,
      ...(nodeType ? { nodeType } : {}),
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
    }
  }
  return operations.flatMap((operation, index): WrittenNode[] => {
    switch (operation.operation) {
      case 'addNode': return [created(`${index}`, operation.payload)]
      case 'addNodes': return operation.payloads.map((payload, item) => created(`${index}.${item}`, payload))
      case 'updateNode': return [patched(`${index}`, operation.nodeId, operation.patch)]
      case 'updateNodes': return operation.updates.map((update, item) => patched(`${index}.${item}`, update.nodeId, update.patch))
      default: return []
    }
  })
}

/**
 * The operations with the fixed descriptions in place.
 *
 * An operation with nothing fixed is returned as it was, so a caller can tell which ones changed by identity.
 */
export function replaceDescriptions(operations: readonly GraphOperation[], fixed: ReadonlyMap<string, string>): GraphOperation[] {
  const text = (key: string, current: string | undefined): string | undefined => current === undefined ? current : (fixed.get(key) ?? current)
  const changed = (key: string, current: string | undefined): boolean => text(key, current) !== current
  return operations.map((operation, index): GraphOperation => {
    switch (operation.operation) {
      case 'addNode':
        return changed(`${index}`, operation.payload.description)
          ? { ...operation, payload: { ...operation.payload, description: text(`${index}`, operation.payload.description)! } }
          : operation
      case 'addNodes':
        return operation.payloads.some((payload, item) => changed(`${index}.${item}`, payload.description))
          ? { ...operation, payloads: operation.payloads.map((payload, item) => changed(`${index}.${item}`, payload.description) ? { ...payload, description: text(`${index}.${item}`, payload.description)! } : payload) }
          : operation
      case 'updateNode':
        return changed(`${index}`, operation.patch.description)
          ? { ...operation, patch: { ...operation.patch, description: text(`${index}`, operation.patch.description)! } }
          : operation
      case 'updateNodes':
        return operation.updates.some((update, item) => changed(`${index}.${item}`, update.patch.description))
          ? {
              ...operation,
              updates: operation.updates.map((update, item) => changed(`${index}.${item}`, update.patch.description)
                ? { ...update, patch: { ...update.patch, description: text(`${index}.${item}`, update.patch.description)! } }
                : update),
            }
          : operation
      default:
        return operation
    }
  })
}
