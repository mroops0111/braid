import type { SessionGroup, WorkspaceId } from '@braidhq/schema'
import type { ModelService } from './ModelService.js'
import { sessionGroupsMatching } from '../domain/skill/sessionGroups.js'

/**
 * The conversations whose title or opening question holds the text, keeping every one for a blank text.
 *
 * Matched on the name the graph gives a mentioned node as well as its raw token, since the name is what a reader types.
 * The graph is read only for a search, since a blank text needs no names.
 */
export async function conversationsMatching(
  modelService: Pick<ModelService, 'getSnapshot'>,
  workspaceId: WorkspaceId,
  conversations: readonly SessionGroup[],
  query: string,
): Promise<SessionGroup[]> {
  if (query.trim() === '')
    return [...conversations]
  const model = await modelService.getSnapshot(workspaceId)
  const names = new Map<string, string>(model.nodes.map(node => [node.id, node.name]))
  return sessionGroupsMatching(conversations, nodeId => names.get(nodeId), query)
}
