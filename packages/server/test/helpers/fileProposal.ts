/** What a test hands over, shaped like the whole proposal it means to file. */
export interface ProposalToFile {
  operations: readonly Record<string, unknown>[]
  rationale: string
  generatedBy?: string
  externalReferences?: readonly unknown[]
  clarificationId?: string
}

interface Requester {
  request: (path: string, init?: RequestInit) => Response | Promise<Response>
}

/**
 * Files a proposal the way a run does, by opening a draft, putting its changes, and submitting it.
 *
 * Returns the first response that did not succeed, or the submit's own,
 * so a test can assert on a refusal wherever in the flow it lands.
 * A bulk operation is split into its singular changes, since a draft holds one change per node or edge.
 */
export async function fileProposal(
  app: Requester,
  workspaceId: string,
  proposal: ProposalToFile,
  headers: Record<string, string> = {},
): Promise<Response> {
  const base = `/workspaces/${workspaceId}/proposal-drafts`
  const send = { 'Content-Type': 'application/json', ...headers }
  const { operations, ...fields } = proposal
  const opened = await app.request(base, { method: 'POST', headers: send, body: JSON.stringify(fields) })
  if (opened.status !== 201)
    return opened
  const { id } = await opened.clone().json() as { id: string }
  const changes = operations.flatMap(singular)
  if (changes.length > 0) {
    const put = await app.request(`${base}/${id}/changes`, { method: 'PUT', headers: send, body: JSON.stringify({ changes }) })
    if (put.status !== 200)
      return put
  }
  return app.request(`${base}/${id}/submit`, { method: 'POST', headers: send })
}

function singular(operation: Record<string, unknown>): Record<string, unknown>[] {
  switch (operation.operation) {
    case 'addNodes':
      return (operation.payloads as unknown[]).map(payload => ({ operation: 'addNode', payload }))
    case 'addEdges':
      return (operation.payloads as unknown[]).map(payload => ({ operation: 'addEdge', payload }))
    case 'removeNodes':
      return (operation.nodeIds as unknown[]).map(nodeId => ({ operation: 'removeNode', nodeId }))
    case 'removeEdges':
      return (operation.edgeIds as unknown[]).map(edgeId => ({ operation: 'removeEdge', edgeId }))
    case 'updateNodes':
      return (operation.updates as { nodeId: unknown, patch: unknown }[]).map(update => ({ operation: 'updateNode', ...update }))
    case 'updateEdges':
      return (operation.updates as { edgeId: unknown, patch: unknown }[]).map(update => ({ operation: 'updateEdge', ...update }))
    default:
      return [operation]
  }
}
