import type { UserId } from '@braidhq/schema'
import type { Context } from 'hono'
import { getUserId } from '../middleware/auth.js'
import { getViewerContext } from '../middleware/workspaceAccess.js'
import { defaultPermissionRegistry } from '../policy/index.js'

/** Whether this caller sees every member's work, rather than only their own. */
export function seesEveryone(context: Context): boolean {
  const viewer = getViewerContext(context)
  return viewer !== undefined && defaultPermissionRegistry.can('workspace.manage', viewer)
}

/**
 * Whose handoffs a list narrows to, absent when it narrows to nobody.
 *
 * Show All is the one way to read another person's unsettled work, so everyone else is narrowed whatever they send.
 * No viewer is an open composition (in-memory), which narrows nothing.
 */
export function handoffViewerId(context: Context, showAll: boolean | undefined): UserId | undefined {
  return (!getViewerContext(context) || (showAll && seesEveryone(context)))
    ? undefined
    : getUserId(context)
}
