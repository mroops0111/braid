import type { WorkspaceId } from '@braidhq/schema'
import { KeyedLock } from './KeyedLock.js'

/**
 * Per-workspace serialisation primitive, at most one task executes per workspace at a time.
 *
 * Used by HITLService to make the load, validate, write, save chain atomic.
 * Without this, two applyProposal calls could pass the same pre-write snapshot,
 * then race on the graph write, leaving one client a spurious `"already exists"` 400.
 */
export class WorkspaceLock extends KeyedLock<WorkspaceId> {}
