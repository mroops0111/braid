import type { AgentCredentialStatus, AgentSummary } from '@/lib/api'
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { KeyRound } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { statusDot } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { queryKeys, useAgentCredential, useAgents } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { SettingsSection } from './SettingsForm'

// Both full stops, since a catalog may be written in either script.
const SENTENCE_END = /(?<=[.。])\s*/

// Three families rather than a badge per source, since a reader acts on whether their runs are their own or refused.
// Their own credential is the settled state, the shared seat is worth knowing, and no credential at all fails a run.
// The registry has no credential statuses, so each borrows the status whose family it belongs to.
const SOURCE_STATUS = {
  own: 'completed',
  server: 'info',
  none: 'failed',
} as const

export function AgentTab() {
  const { t } = useTranslation()
  const { data, isLoading } = useAgents()
  // The same queries each agent's fields read, so this costs no extra request.
  // Saving one's own credential is offered only where the server can store one,
  // since a server without storage answers every agent with an error.
  const credentials = useQueries({
    queries: (data?.agents ?? []).map(agent => ({
      queryKey: queryKeys.agentCredential(agent.kind),
      queryFn: () => api.getAgentCredential(agent.kind),
      retry: false,
    })),
  })
  const canStore = credentials.some(query => query.data !== undefined)

  if (isLoading)
    return <p className="text-xs text-muted-foreground">{t('common.loading')}</p>

  const agents = data?.agents ?? []
  if (agents.length === 0)
    return <p className="text-xs text-muted-foreground">{t('admin.agent.noAgents')}</p>

  return (
    <SettingsSection
      title={t('admin.agent.title')}
      description={<Sentences text={canStore ? `${t('admin.agent.description')} ${t('admin.agent.descriptionOwnCredential')}` : t('admin.agent.description')} />}
    >
      <ul className="overflow-hidden rounded-md border border-border bg-card">
        {agents.map(agent => (
          <li key={agent.kind} className="border-b border-border p-4 last:border-b-0">
            <AgentCredentialFields agent={agent} />
          </li>
        ))}
      </ul>
    </SettingsSection>
  )
}

/**
 * One agent's credential, saved and forgotten on its own.
 *
 * A skill names the agent it wants in its frontmatter, so a person may be running two and owe a credential to each.
 */
function AgentCredentialFields({ agent }: { agent: AgentSummary }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data: status, isLoading, error } = useAgentCredential(agent.kind)
  const [draft, setDraft] = useState('')
  // Replacing is one overwrite rather than a forget followed by a save,
  // so no run in between is refused or charged to the shared seat.
  const [replacing, setReplacing] = useState(false)

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.agentCredential(agent.kind) })
  }

  const save = useMutation({
    mutationFn: () => api.saveAgentCredential(agent.kind, draft.trim()),
    onSuccess: () => {
      setDraft('')
      setReplacing(false)
      invalidate()
    },
  })

  const forget = useMutation({
    mutationFn: () => api.forgetAgentCredential(agent.kind),
    onSuccess: invalidate,
  })

  if (isLoading)
    return <p className="text-xs text-muted-foreground">{t('common.loading')}</p>

  // A deployment with no encryption key stores no credentials at all,
  // which is a fact about the server rather than something a reader fixes.
  if (error || !status)
    return <p className="text-xs text-muted-foreground">{t('admin.agent.unavailable')}</p>

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <h3 className="font-mono text-xs font-semibold text-foreground">{agent.kind}</h3>
        <SourceLine status={status} />
      </div>

      {status.credential
        ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-2xs text-muted-foreground">
                {t('admin.agent.savedMasked', { masked: status.credential.masked })}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="h-8 text-xs"
                onClick={() => {
                  setDraft('')
                  setReplacing(!replacing)
                }}
              >
                {replacing ? t('common.cancel') : t('admin.agent.replaceButton')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-8 text-xs text-danger-ink hover:bg-danger-muted hover:text-danger-ink"
                disabled={forget.isPending}
                onClick={() => forget.mutate()}
              >
                {t('admin.agent.forgetButton')}
              </Button>
              {/* Said only beside a saved credential, since there is nothing stored to describe before that. */}
              <p className="basis-full text-xs leading-relaxed text-muted-foreground">{t('admin.agent.storageNote')}</p>
            </div>
          )
        : null}

      {/* Hidden once one is saved, since an empty box beside a saved value
          says nothing about what typing in it would do. */}
      <div className={cn('flex flex-wrap items-center gap-2', status.credential && !replacing && 'hidden')}>
        <Input
          type="password"
          value={draft}
          onChange={event => setDraft(event.target.value)}
          // The command belongs to the agent, not to this page, so an agent that declares none is asked for plainly.
          placeholder={agent.credentialCommand
            ? t('admin.agent.placeholderCommand', { command: agent.credentialCommand })
            : t('admin.agent.placeholder')}
          className="h-9 min-w-48 max-w-md flex-1 text-xs md:text-xs"
        />
        <Button
          size="sm"
          variant="outline"
          className="h-9 text-xs [&_svg]:size-3.5"
          disabled={draft.trim().length === 0 || save.isPending}
          onClick={() => save.mutate()}
        >
          <KeyRound />
          {t('admin.agent.saveButton')}
        </Button>
      </div>
    </div>
  )
}

/**
 * A paragraph that breaks where its writer put a full stop.
 *
 * A browser breaks wherever the box runs out,
 * which lands mid clause and reads as though the sentence changed direction.
 * Each sentence is its own block instead, so a break falls at a full stop wherever one still has to happen.
 */
function Sentences({ text, className }: { text: string, className?: string }) {
  return (
    <p className={className}>
      {text.split(SENTENCE_END).filter(Boolean).map(sentence => (
        <span key={sentence} className="block">{sentence}</span>
      ))}
    </p>
  )
}

/**
 * Which account the reader's runs currently spend.
 *
 * Shown even where they have saved nothing, because a shared seat is easy to sit on without noticing.
 */
function SourceLine({ status }: { status: AgentCredentialStatus }) {
  const { t } = useTranslation()
  return (
    <p className="flex items-center gap-1.5 text-xs text-foreground">
      <span aria-hidden className={cn('size-2 shrink-0 rounded-full', statusDot(SOURCE_STATUS[status.source]))} />
      {t(`admin.agent.source.${status.source}`)}
    </p>
  )
}
