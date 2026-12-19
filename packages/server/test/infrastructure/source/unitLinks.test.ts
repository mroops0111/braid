import type { PluginRegistry, SourceUnitItem, Workspace } from '@braidhq/core'
import type { AbsolutePath, SourceId } from '@braidhq/schema'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createUnitLinkReader } from '../../../src/infrastructure/source/unitLinks.js'

function makeWorkspace(rootPath: string, sourceIds: string[]): Workspace {
  return {
    id: 'ws-test',
    rootPath: rootPath as AbsolutePath,
    sources: sourceIds.map(id => ({ kind: 'filesystem', id: id as SourceId, role: 'primary', name: id, path: id, loader: { kind: id, config: {} } })),
  } as unknown as Workspace
}

function unit(sourceId: string, value: string): SourceUnitItem {
  return { sourceId, value, label: value } as unknown as SourceUnitItem
}

// Each loader names every `#N` in the text as `items/N.md`, except the one that throws.
const registry = {
  findSourceLoader: (kind: string) => ({
    unitLinks: ({ content }: { content: string }) => {
      if (kind === 'broken')
        throw new Error('config no longer parses')
      return [...content.matchAll(/#(\d+)/g)].map(match => `items/${match[1]}.md`)
    },
  }),
} as unknown as PluginRegistry

describe('createUnitLinkReader', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'braid-unit-links-'))
    for (const id of ['docs', 'broken']) {
      await mkdir(join(root, id, 'items'), { recursive: true })
      await writeFile(join(root, id, 'items/1.md'), 'Follows #2.')
      await writeFile(join(root, id, 'items/2.md'), 'Nothing named.')
    }
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('reads the links each unit names, and passes over a missing file, a directory unit, and a source whose loader throws', async () => {
    const read = createUnitLinkReader(registry)
    const links = await read(makeWorkspace(root, ['docs', 'broken']), [
      unit('docs', 'items/1.md'),
      unit('docs', 'items/2.md'),
      unit('docs', 'items/9.md'),
      unit('docs', 'items/'),
      unit('broken', 'items/1.md'),
    ])
    expect(links).toEqual([
      { from: { sourceId: 'docs', path: 'items/1.md' }, to: { sourceId: 'docs', path: 'items/2.md' } },
    ])
  })
})
