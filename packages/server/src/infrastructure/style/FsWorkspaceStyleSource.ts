import type { StyleTable, WorkspaceStyleSource } from '@braidhq/core'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'smol-toml'

/** The `subedit.toml` at a workspace's root, the same file subedit itself would read there. */
export class FsWorkspaceStyleSource implements WorkspaceStyleSource {
  async load(workspaceRoot: string): Promise<StyleTable | undefined> {
    let text: string
    try {
      text = await readFile(join(workspaceRoot, 'subedit.toml'), 'utf-8')
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return undefined
      throw error
    }
    return parse(text) as StyleTable
  }
}
