/**
 * Blocks written before the block protocol settled carried `audience` as one string, with 'both' meaning everyone,
 * and `provenance: 'agent-read'` for a place the run opened itself.
 * A recorded run event and a stored view both hold a block under `block`, so each reads it in today's shape through this,
 * and an old document keeps every block instead of failing on one stale field.
 */
export function upgradeLegacyBlockIn(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null)
    return raw
  const carrier = raw as { block?: unknown }
  if (typeof carrier.block !== 'object' || carrier.block === null)
    return raw
  const { audience, ...block } = carrier.block as { audience?: unknown, audiences?: unknown }
  if (block.audiences === undefined && typeof audience === 'string')
    block.audiences = audience === 'both' ? [] : [audience]
  const upgraded: unknown = JSON.parse(JSON.stringify(block), (key, value: unknown) => key === 'provenance' && value === 'agent-read' ? 'agent' : value)
  return { ...carrier, block: upgraded }
}
