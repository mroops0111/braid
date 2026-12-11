import { GraphOperation } from '@braidhq/schema'

/** What a test hands over, shaped like the whole proposal it means to file. */
export interface ProposalToFile {
  operations: readonly unknown[]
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
  // An operation the schema does not know is passed through as it is, so the server is the one to refuse it.
  const changes = operations.flatMap((operation) => {
    const parsed = GraphOperation.safeParse(operation)
    return parsed.success ? singular(parsed.data) : [operation]
  })
  if (changes.length > 0) {
    const put = await app.request(`${base}/${id}/changes`, { method: 'PUT', headers: send, body: JSON.stringify({ changes }) })
    if (put.status !== 200)
      return put
  }
  return app.request(`${base}/${id}/submit`, { method: 'POST', headers: send })
}

/** The singular changes a bulk operation stands for, as a request body carries them, so the server validates them as it would any caller's. */
function singular(operation: GraphOperation): unknown[] {
  switch (operation.operation) {
    case 'addNodes':
      return operation.payloads.map(payload => ({ operation: 'addNode', payload }))
    case 'addEdges':
      return operation.payloads.map(payload => ({ operation: 'addEdge', payload }))
    case 'removeNodes':
      return operation.nodeIds.map(nodeId => ({ operation: 'removeNode', nodeId }))
    case 'removeEdges':
      return operation.edgeIds.map(edgeId => ({ operation: 'removeEdge', edgeId }))
    case 'updateNodes':
      return operation.updates.map(update => ({ operation: 'updateNode', ...update }))
    case 'updateEdges':
      return operation.updates.map(update => ({ operation: 'updateEdge', ...update }))
    case 'addNode':
    case 'removeNode':
    case 'updateNode':
    case 'addEdge':
    case 'removeEdge':
    case 'updateEdge':
      return [operation]
  }
}
