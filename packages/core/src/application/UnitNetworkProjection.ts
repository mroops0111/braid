import type { UnitNetwork } from '@braidhq/schema'
import type { ModelRepository } from '../domain/model/ModelRepository.js'
import type { PluginRegistry } from '../domain/plugin/PluginRegistry.js'
import type { UnitLink } from '../domain/source/unitNetwork.js'
import type { Workspace } from '../domain/workspace/Workspace.js'
import type { SourceUnitItem, UnitLister } from './BatchService.js'
import { deriveUnitNetwork } from '../domain/source/unitNetwork.js'

/**
 * Reads which units name which, through each source's own loader.
 * Only a loader knows how its host writes a reference, such as an issue number, so the framework never parses one.
 */
export type UnitLinkReader = (workspace: Workspace, units: readonly SourceUnitItem[]) => Promise<readonly UnitLink[]>

export interface UnitNetworkProjectionDeps {
  readonly unitLister: UnitLister
  readonly modelRepository: ModelRepository
  readonly pluginRegistry: PluginRegistry
  /** Absent, the network carries no explicit links, which is right for a composition with no loaders to ask. */
  readonly unitLinkReader?: UnitLinkReader
}

/**
 * How the units of a workspace relate, as one read-only network.
 *
 * Nothing writes a network, so it holds no state the graph could contradict.
 * It is derived on every read from the units on disk and the graph that cites them.
 */
export class UnitNetworkProjection {
  constructor(private readonly deps: UnitNetworkProjectionDeps) {}

  async network(workspace: Workspace): Promise<UnitNetwork> {
    const ontology = this.deps.pluginRegistry.requireOntology(workspace.productManifest.ontologyId)
    const units = await this.deps.unitLister(workspace)
    const [nodes, edges, links] = await Promise.all([
      this.deps.modelRepository.listNodes(workspace.id),
      this.deps.modelRepository.listEdges(workspace.id),
      this.deps.unitLinkReader ? this.deps.unitLinkReader(workspace, units) : Promise.resolve([]),
    ])
    const derived = deriveUnitNetwork({
      units: units.map(unit => ({ sourceId: unit.sourceId, path: unit.value, name: unit.title ?? unit.label })),
      nodes,
      edges,
      nodeTypes: ontology.nodeTypes,
      edgeTypes: ontology.edgeTypes,
      links,
    })
    return { workspaceId: workspace.id, ...derived }
  }
}
