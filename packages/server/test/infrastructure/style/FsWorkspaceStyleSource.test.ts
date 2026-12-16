import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FsWorkspaceStyleSource } from '../../../src/infrastructure/style/FsWorkspaceStyleSource.js'

async function makeRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'braid-style-source-'))
}

describe('FsWorkspaceStyleSource', () => {
  const source = new FsWorkspaceStyleSource()

  it('reads nothing from a workspace with no subedit.toml', async () => {
    expect(await source.load(await makeRoot())).toBeUndefined()
  })

  it('parses the workspace\'s subedit.toml', async () => {
    const root = await makeRoot()
    await writeFile(join(root, 'subedit.toml'), '[rules]\n"subedit.Semicolon" = "off"\n\n[templates.rule]\nsections = [{ title = "Reason" }]\n')

    expect(await source.load(root)).toEqual({
      rules: { 'subedit.Semicolon': 'off' },
      templates: { rule: { sections: [{ title: 'Reason' }] } },
    })
  })

  it('throws on a file that does not parse, for the caller to report', async () => {
    const root = await makeRoot()
    await writeFile(join(root, 'subedit.toml'), '[rules\n')

    await expect(source.load(root)).rejects.toThrow()
  })
})
