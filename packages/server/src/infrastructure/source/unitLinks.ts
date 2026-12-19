import type { PluginRegistry, SourceUnitItem, UnitLink, UnitLinkReader, Workspace } from '@braidhq/core'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

/**
 * Asks each source's loader which units a unit's text names.
 *
 * A unit that is a directory has no single text to read,
 * and a source whose loader cannot name units contributes nothing, so both are passed over rather than guessed at.
 * A file that cannot be read is skipped too, since a unit network missing one link is still right about the rest,
 * and so is a source whose loader throws, such as on a config an older version stored.
 */
export function createUnitLinkReader(pluginRegistry: PluginRegistry): UnitLinkReader {
  return async (workspace: Workspace, units: readonly SourceUnitItem[]): Promise<UnitLink[]> => {
    const links: UnitLink[] = []
    for (const source of workspace.sources) {
      if (source.kind !== 'filesystem' || !source.loader)
        continue
      const loader = pluginRegistry.findSourceLoader(source.loader.kind)
      if (!loader?.unitLinks)
        continue
      const root = isAbsolute(source.path) ? source.path : join(workspace.rootPath, source.path)
      const found: UnitLink[] = []
      try {
        for (const unit of units) {
          if (unit.sourceId !== source.id || unit.value.endsWith('/'))
            continue
          const content = await readFile(join(root, unit.value), 'utf-8').catch(() => undefined)
          if (content === undefined)
            continue
          for (const path of loader.unitLinks({ config: source.loader.config, unitPath: unit.value, content }))
            found.push({ from: { sourceId: source.id, path: unit.value }, to: { sourceId: source.id, path } })
        }
      }
      catch {
        continue
      }
      links.push(...found)
    }
    return links
  }
}
