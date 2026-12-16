import type {
  ModelSnapshot,
  NodeStatus,
  NodeTypeId,
  ValidationCode,
  ValidationIssue,
} from '@braidhq/schema'
import type { OntologyValidator } from '../../src/index.js'
import { makeEdge, makeNode, makeOntology, makeWorkspace } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { ModelValidationService, PluginRegistry, WritingStyleService } from '../../src/index.js'

const emptySnapshot: ModelSnapshot = { nodes: [], edges: [] }

function staticValidator(issues: readonly ValidationIssue[]): OntologyValidator {
  return { validate: async () => issues }
}

describe('ModelValidationService', () => {
  describe('validate', () => {
    it('returns ok=true when no ontology is registered and no framework issues fire', async () => {
      const registry = new PluginRegistry()
      const service = new ModelValidationService({ pluginRegistry: registry })

      const result = await service.validate(emptySnapshot, makeWorkspace())

      expect(result.ok).toBe(true)
      expect(result.issues).toEqual([])
    })

    it('aggregates issues from the active ontology validators', async () => {
      const registry = new PluginRegistry()
      registry.register(makeOntology({
        ontologyId: 'ddd',
        validators: [
          staticValidator([{ code: 'A1' as ValidationCode, severity: 'warning', message: 'soft' }]),
          staticValidator([{ code: 'B1' as ValidationCode, severity: 'error', message: 'hard' }]),
        ],
      }))
      const service = new ModelValidationService({ pluginRegistry: registry })

      const result = await service.validate(emptySnapshot, makeWorkspace())

      expect(result.issues.some(issue => issue.code === ('A1' as ValidationCode))).toBe(true)
      expect(result.issues.some(issue => issue.code === ('B1' as ValidationCode))).toBe(true)
    })

    it('reports ok when the ontology returns only warnings and info', async () => {
      const registry = new PluginRegistry()
      registry.register(makeOntology({
        ontologyId: 'ddd',
        validators: [staticValidator([
          { code: 'A1' as ValidationCode, severity: 'warning', message: 'soft' },
          { code: 'A2' as ValidationCode, severity: 'info', message: 'fyi' },
        ])],
      }))
      const service = new ModelValidationService({ pluginRegistry: registry })

      const result = await service.validate(emptySnapshot, makeWorkspace())

      expect(result.ok).toBe(true)
    })

    it('reports not-ok when any issue is an error', async () => {
      const registry = new PluginRegistry()
      registry.register(makeOntology({
        ontologyId: 'ddd',
        validators: [staticValidator([
          { code: 'A1' as ValidationCode, severity: 'warning', message: 'soft' },
          { code: 'A2' as ValidationCode, severity: 'error', message: 'fail' },
        ])],
      }))
      const service = new ModelValidationService({ pluginRegistry: registry })

      const result = await service.validate(emptySnapshot, makeWorkspace())

      expect(result.ok).toBe(false)
    })
  })

  describe('validateOperations', () => {
    it('previews operations and runs ontology validators on next state', async () => {
      const registry = new PluginRegistry()
      let observedNodeCount = -1
      registry.register(makeOntology({
        ontologyId: 'ddd',
        nodeTypes: [{ id: 'command' as NodeTypeId, label: 'Command', description: 'cmd' }],
        validators: [{
          validate: async (snapshot) => {
            observedNodeCount = snapshot.nodes.length
            return []
          },
        }],
      }))
      const service = new ModelValidationService({ pluginRegistry: registry })
      const draft = 'draft' as NodeStatus
      const ops = [
        { operation: 'addNode' as const, payload: { type: 'command' as NodeTypeId, name: 'x', status: draft } },
        { operation: 'addNode' as const, payload: { type: 'command' as NodeTypeId, name: 'y', status: draft } },
      ]

      const result = await service.validateOperations(emptySnapshot, ops, makeWorkspace())

      // Two new nodes without sourceReferences trip the EvidenceValidator (framework invariant).
      expect(result.ok).toBe(false)
      expect(observedNodeCount).toBe(2)
    })

    it('adds the writing style\'s warnings without changing ok, unless the caller leaves the style out', async () => {
      const pluginRegistry = new PluginRegistry()
      const writingStyle = new WritingStyleService({ pluginRegistry })
      const service = new ModelValidationService({ pluginRegistry, writingStyle })
      const ops = [{
        operation: 'addNode' as const,
        payload: { type: 'command' as NodeTypeId, name: '**x**', status: 'draft' as NodeStatus, metadata: { sourceReferences: [], missingRoles: ['code'] } },
      }]

      const withStyle = await service.validateOperations(emptySnapshot, ops as never, makeWorkspace())
      const withoutStyle = await service.validateOperations(emptySnapshot, ops as never, makeWorkspace(), { style: false })

      expect(withStyle.ok).toBe(true)
      expect(withStyle.issues).toEqual([expect.objectContaining({ code: 'style.markdown-in-plain-text', severity: 'warning' })])
      expect(withoutStyle).toEqual({ ok: true, issues: [] })
    })
  })
  describe('integrityIssues', () => {
    const service = new ModelValidationService({ pluginRegistry: new PluginRegistry() })
    // The live graph already holds an edge whose target is gone, which no draft put made.
    const brokenAlready: ModelSnapshot = { nodes: [makeNode('n-a')], edges: [makeEdge('e-old', 'n-a', 'n-gone')] }
    const addNode = { operation: 'addNode', payload: { ...makeNode('n-b'), metadata: { sourceReferences: [], missingRoles: ['code'] } } } as const

    // Refusing it would refuse every write to a workspace with one stray edge, for a fault the write did not cause.
    it('lets operations through that leave an orphan the graph already held as it was', () => {
      expect(service.integrityIssues(brokenAlready, [addNode as never])).toEqual([])
    })

    // Adding an edge to a missing node fails the preview, so retargeting an edge is how an operation leaves one dangling.
    it('still refuses an orphan the operations create', () => {
      const snapshot: ModelSnapshot = { ...brokenAlready, edges: [...brokenAlready.edges, makeEdge('e-1', 'n-a', 'n-a')] }
      const issues = service.integrityIssues(snapshot, [{ operation: 'updateEdge', edgeId: 'e-1', patch: { toNodeId: 'n-missing' } } as never])
      expect(issues.map(issue => issue.edgeId)).toEqual(['e-1'])
    })

    it('refuses an existing orphan the operations point somewhere else that is also missing', () => {
      const issues = service.integrityIssues(brokenAlready, [{ operation: 'updateEdge', edgeId: 'e-old', patch: { toNodeId: 'n-elsewhere' } } as never])
      expect(issues.map(issue => issue.edgeId)).toEqual(['e-old'])
    })
  })
})
