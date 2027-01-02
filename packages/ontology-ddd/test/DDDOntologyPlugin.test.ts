import type { BatchUnit } from '@braidhq/schema'
import { BatchUnit as BatchUnitSchema } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { dddOntology } from '../src/DDDOntologyPlugin.js'

describe('dddOntology configuration', () => {
  it('gives every node type a description template that ends in Notes', () => {
    for (const nodeType of dddOntology.nodeTypes) {
      const sections = nodeType.descriptionTemplate?.sections ?? []
      expect(sections.at(-1)?.title, nodeType.id).toEqual({ 'en': 'Notes', 'zh-Hant': '備註' })
    }
  })

  it('declares the ddd ontology id and reuses it as the skill namespace', () => {
    expect(dddOntology.ontologyId).toBe('ddd')
    expect(dddOntology.skillNamespace).toBe('ddd')
  })

  it('requires only a code source, intent is optional for a code-first start', () => {
    const required = dddOntology.sourceRoles.filter(role => role.required).map(role => role.id)
    expect(required).toEqual(['code'])
  })

  it('declares intent as the unit-bearing role', () => {
    const unitBearing = dddOntology.sourceRoles.filter(role => role.unitBearing).map(role => role.id)
    expect(unitBearing).toEqual(['intent'])
  })

  it('ships four skills whose directories are the bare verbs', () => {
    const verbs = (dddOntology.skills ?? []).map((skill) => {
      const path = typeof skill.directory === 'string' ? skill.directory : skill.directory.pathname
      return path.replace(/\/+$/, '').split('/').pop()
    })
    expect(verbs).toEqual(['extract', 'clarify', 'reconcile', 'scan'])
  })

  it('binds merge suggestions to reconcile, pointed at one proposal', () => {
    const binding = dddOntology.mergeSuggestion
    expect(binding?.skillId).toBe('ddd:reconcile')
    expect(binding?.argsFor('proposal-abc' as never)).toBe('merge proposal-abc')
  })

  it('binds the batch loop: extract per unit, reconcile as the chunked checkpoint, scan to derive units', () => {
    const batch = dddOntology.batch
    expect(batch?.perUnit.skillId).toBe('ddd:extract')
    expect(batch?.checkpoint?.skillId).toBe('ddd:reconcile')
    expect(batch?.checkpoint?.chunkSize).toBe(5)
    expect(batch?.checkpoint?.runAtEnd).toBe(true)
    expect(batch?.deriveUnits?.skillId).toBe('ddd:scan')
  })
})

describe('dddOntology batch checkpoint extraEnv', () => {
  const extraEnv = dddOntology.batch?.checkpoint?.extraEnv

  function unit(fields: { sourceId?: string, scopeHint?: string }): BatchUnit {
    return BatchUnitSchema.parse({
      id: 'u-1',
      name: 'unit',
      description: '',
      status: 'pending',
      ...(fields.sourceId ? { sourceId: fields.sourceId } : {}),
      ...(fields.scopeHint ? { scopeHint: fields.scopeHint } : {}),
    })
  }

  it('is declared on the checkpoint', () => {
    expect(extraEnv).toBeTypeOf('function')
  })

  it('joins sourceId::scopeHint for the units that carry both', () => {
    const env = extraEnv!([
      unit({ sourceId: 'src-a', scopeHint: 'orders' }),
      unit({ sourceId: 'src-b', scopeHint: 'billing' }),
    ])
    expect(env).toEqual({ BRAID_CHANGED_UNITS: 'src-a::orders\nsrc-b::billing' })
  })

  it('drops any unit missing a sourceId or a scopeHint', () => {
    const env = extraEnv!([
      unit({ sourceId: 'src-a', scopeHint: 'orders' }),
      unit({ sourceId: 'src-b' }),
      unit({ scopeHint: 'billing' }),
    ])
    expect(env).toEqual({ BRAID_CHANGED_UNITS: 'src-a::orders' })
  })

  it('returns an empty env when no unit carries both fields', () => {
    expect(extraEnv!([unit({ sourceId: 'src-a' }), unit({})])).toEqual({})
    expect(extraEnv!([])).toEqual({})
  })
})
