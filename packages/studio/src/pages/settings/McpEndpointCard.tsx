import type { McpEndpointStatus } from '@/lib/api'
import { Check, Copy, Plug } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { useMcpEndpoint } from '@/lib/queries'
import { SettingsSection } from './SettingsForm'

// Three families rather than five, since a reader acts on serving, broken, or absent.
// Why it is absent is the hint's job, not the badge's.
// The registry has no endpoint statuses, so each borrows the status whose family it belongs to.
const STATUS = {
  ready: 'completed',
  unreachable: 'error',
  off: 'draft',
} as const

const HINT_KEYS = {
  ready: 'admin.mcp.readyHint',
  unreachable: 'admin.mcp.unreachableHint',
  turnedOff: 'admin.mcp.turnedOffHint',
  noAuthorizationServer: 'admin.mcp.noAuthorizationServerHint',
  incomplete: 'admin.mcp.incompleteHint',
} as const

function badgeFor(state: McpEndpointStatus['state']) {
  if (state === 'ready')
    return { status: STATUS.ready, labelKey: 'admin.mcp.stateReady' } as const
  if (state === 'unreachable')
    return { status: STATUS.unreachable, labelKey: 'admin.mcp.stateUnreachable' } as const
  return { status: STATUS.off, labelKey: 'admin.mcp.stateOff' } as const
}

export function McpEndpointCard() {
  const { t } = useTranslation()
  const { data: status } = useMcpEndpoint()
  // A server that reports nothing predates the endpoint, so say nothing rather than claiming it is off.
  if (!status)
    return null
  const badge = badgeFor(status.state)
  return (
    <SettingsSection title={t('admin.mcp.title')}>
      <div className="space-y-3 rounded-md border border-border bg-card p-4">
        <div className="flex items-center gap-2">
          <Plug className="size-3.5 text-muted-foreground" />
          <StatusBadge status={badge.status} label={t(badge.labelKey)} />
        </div>
        <p className="max-w-prose text-xs leading-relaxed text-muted-foreground">{t('admin.mcp.description')}</p>
        {status.endpointUrl && <EndpointRow url={status.endpointUrl} />}
        <p className="max-w-prose text-xs leading-relaxed text-muted-foreground">
          {t(HINT_KEYS[status.state])}
          {status.missing.length > 0 && (
            <span className="font-mono text-2xs text-foreground">
              {' '}
              {status.missing.join(', ')}
            </span>
          )}
        </p>
      </div>
    </SettingsSection>
  )
}

function EndpointRow({ url }: { url: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  return (
    <div className="space-y-1.5">
      <span className="block text-xs font-medium text-foreground">
        {t('admin.mcp.endpointLabel')}
      </span>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md border border-border bg-muted px-2 py-2 font-mono text-2xs text-foreground">
          {url}
        </code>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-9 text-xs [&_svg]:size-3.5"
          onClick={() => {
            void navigator.clipboard.writeText(url).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            })
          }}
        >
          {copied ? <Check /> : <Copy />}
          {copied ? t('admin.mcp.copied') : t('admin.mcp.copy')}
        </Button>
      </div>
    </div>
  )
}
