import type { McpServerConfig, SourceDescriptor, User, Workspace, WorkspaceMember, WorkspaceRole } from '@braidhq/schema'
import type { TFunction } from 'i18next'
import type { TranslationKey } from '@/lib/i18n'
import { localize } from '@braidhq/schema'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Cloud, Crown, Database, Folder, GitBranch, HardDrive, MoreHorizontal, Plug, Plus, RefreshCw, Trash2, UserMinus, UserRound, UserRoundCheck, UserRoundCog, Webhook } from 'lucide-react'
import { DropdownMenu as DropdownPrimitive } from 'radix-ui'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { api } from '@/lib/api'
import { humaniseApiError } from '@/lib/errors'
import { isLocale, SUPPORTED_LOCALES, useLocale, useLocaleFormat } from '@/lib/i18n'
import { queryKeys, useMe, useOntology, useSourceLoaders, useUsers, useWorkspaceMembers, useWorkspaces } from '@/lib/queries'
import { useGithubOAuth } from '@/lib/useGithubOAuth'
import { useGoogleOAuth } from '@/lib/useGoogleOAuth'
import { cn } from '@/lib/utils'
import { useWorkspacePolicy } from '@/policy'
import { AddSourceDialog } from './AddSourceDialog'
import { ArmedConfirmBar } from './ArmedConfirmBar'
import { GithubIcon } from './icons/GithubIcon'
import { MarkdownDescriptionField } from './MarkdownDescriptionField'
import { useSourceConnections, useUnconnectedSources } from './SourceAuthNotice'
import { statusDot } from './StatusBadge'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './ui/sheet'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { WorkspaceSkillPermissions } from './WorkspaceSkillPermissions'

interface WorkspaceDetailsSheetProps {
  workspaceId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onUnregistered: () => void
  onRenamed: (newId: string) => void
}

export function WorkspaceDetailsSheet({ workspaceId, open, onOpenChange, onUnregistered, onRenamed }: WorkspaceDetailsSheetProps) {
  const { t } = useTranslation()
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:!max-w-xl">
        {workspaceId
          ? <Body workspaceId={workspaceId} onUnregistered={onUnregistered} onRenamed={onRenamed} />
          : <p className="p-6 text-sm text-muted-foreground">{t('workspace.details.noWorkspaceSelected')}</p>}
      </SheetContent>
    </Sheet>
  )
}

function Body({ workspaceId, onUnregistered, onRenamed }: {
  workspaceId: string
  onUnregistered: () => void
  onRenamed: (newId: string) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data: workspace, isLoading, error } = useQuery({
    queryKey: queryKeys.workspaceDetail(workspaceId),
    queryFn: () => api.getWorkspace(workspaceId),
  })
  const [addSourceOpen, setAddSourceOpen] = useState(false)
  const canWrite = useWorkspacePolicy(workspaceId).can('workspace.write')

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: queryKeys.workspaces() })
    queryClient.invalidateQueries({ queryKey: queryKeys.workspaceDetail(workspaceId) })
  }

  if (isLoading)
    return <p className="p-6 text-sm text-muted-foreground">{t('common.loading')}</p>
  if (error || !workspace)
    return <p className="p-6 text-sm text-danger-ink">{error instanceof Error ? error.message : t('workspace.details.loadFailed')}</p>

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* The close control sits in this band's corner, so the title leaves it room rather than running under it. */}
      <SheetHeader className="gap-1 border-b border-rule pr-12">
        <SheetTitle className="truncate text-base font-semibold">{workspace.productManifest.name}</SheetTitle>
        <SheetDescription asChild className="space-y-0.5 font-mono text-2xs">
          <div>
            <p className="break-all text-foreground">{workspace.id}</p>
            <p className="break-all">{workspace.rootPath}</p>
          </div>
        </SheetDescription>
      </SheetHeader>

      <div className="flex-1 space-y-8 overflow-y-auto p-4 scrollbar-thin">
        <RenameSection
          workspace={workspace}
          canWrite={canWrite}
          onRenamed={(newId) => {
            invalidate()
            onRenamed(newId)
          }}
        />

        <LanguageSection workspace={workspace} canWrite={canWrite} onChange={invalidate} />

        <section>
          <SectionHeader title={t('workspace.details.sourcesTitle')} onAdd={() => setAddSourceOpen(true)} addLabel={t('workspace.details.addSource')} disabled={!canWrite} />
          <AutoRefreshSwitch
            workspaceId={workspaceId}
            enabled={workspace.productManifest.polling?.enabled !== false}
            canWrite={canWrite}
            onChange={invalidate}
          />
          {workspace.productManifest.sources.length === 0
            ? <p className="mt-3 text-xs text-muted-foreground">{t('workspace.details.sourcesEmpty')}</p>
            : (
                <ul className="mt-3 space-y-2">
                  {workspace.productManifest.sources.map(source => (
                    <SourceRow
                      key={source.id}
                      workspaceId={workspaceId}
                      source={source}
                      paused={workspace.productManifest.polling?.enabled === false}
                      onChange={invalidate}
                    />
                  ))}
                </ul>
              )}
        </section>

        <section>
          <SectionHeader title={t('workspace.details.mcpServersTitle')} />
          {workspace.productManifest.mcpServers.length === 0
            ? <p className="mt-3 text-xs text-muted-foreground">{t('workspace.details.mcpEmpty')}</p>
            : (
                <ul className="mt-3 space-y-2">
                  {workspace.productManifest.mcpServers.map(server => (
                    <McpRow key={server.id} workspaceId={workspaceId} server={server} canWrite={canWrite} onChange={invalidate} />
                  ))}
                </ul>
              )}
        </section>

        <MembersSection workspaceId={workspaceId} />

        <SkillPermissionsForOwners workspaceId={workspaceId} />

        <section className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
          <MetaField icon={Database} label={t('workspace.details.ontologyLabel')} value={ontologyName(t, workspace.productManifest.ontologyId)} id={workspace.productManifest.ontologyId} />
          <MetaField
            icon={HardDrive}
            label={t('workspace.details.storageLabel')}
            value={storageKindName(t, workspace.productManifest.storage.kind)}
            id={workspace.productManifest.storage.kind}
          />
        </section>
      </div>

      <div className="border-t border-border p-4">
        <UnregisterButton
          canWrite={canWrite}
          workspaceId={workspaceId}
          onUnregistered={() => {
            invalidate()
            onUnregistered()
          }}
        />
      </div>

      <AddSourceDialog
        workspaceId={workspaceId}
        open={addSourceOpen}
        onOpenChange={setAddSourceOpen}
        onAdded={invalidate}
      />
    </div>
  )
}

/**
 * Whether this workspace refreshes its sources in the background at all.
 *
 * Off leaves each source's own schedule saved but idle,
 * so a remote under strain can be spared, without unpicking every source and losing what they were set to.
 * It does not affect the refresh that runs before a skill reads a source,
 * which cannot block work and so has nothing to switch off.
 */
function AutoRefreshSwitch({ workspaceId, enabled, canWrite, onChange }: {
  workspaceId: string
  enabled: boolean
  canWrite: boolean
  onChange: () => void
}) {
  const { t } = useTranslation()
  const save = useMutation({
    mutationFn: (next: boolean) => api.patchWorkspace(workspaceId, { polling: { enabled: next } }),
    onSuccess: onChange,
  })

  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground">
      <label className="flex min-h-9 items-center gap-2" htmlFor={`polling-${workspaceId}`}>
        <input
          id={`polling-${workspaceId}`}
          type="checkbox"
          className="size-3.5 accent-primary disabled:opacity-50"
          checked={enabled}
          disabled={!canWrite || save.isPending}
          onChange={event => save.mutate(event.target.checked)}
        />
        {t('workspace.details.backgroundRefreshLabel')}
      </label>
      {/* Paused is a choice someone made, so it reads as information rather than as a fault. */}
      {!enabled && <span className="text-xs text-info-ink">{t('workspace.details.backgroundRefreshPaused')}</span>}
      {save.error && <span className="text-xs text-danger-ink">{humaniseApiError(save.error)}</span>}
    </div>
  )
}

function SectionHeader({ title, onAdd, addLabel, disabled = false }: {
  title: string
  onAdd?: (() => void) | undefined
  addLabel?: string | undefined
  disabled?: boolean
}) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {onAdd && (
        <Button variant="ghost" size="sm" onClick={onAdd} disabled={disabled} className="h-8 text-xs">
          <Plus className="size-3.5" />
          {addLabel}
        </Button>
      )}
    </div>
  )
}

function RenameSection({ workspace, canWrite, onRenamed }: { workspace: Workspace, canWrite: boolean, onRenamed: (newId: string) => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState(workspace.productManifest.name)
  const [description, setDescription] = useState(workspace.productManifest.description ?? '')
  const dirty = name !== workspace.productManifest.name || description !== (workspace.productManifest.description ?? '')

  const patch = useMutation({
    mutationFn: () => api.patchWorkspace(workspace.id, { name, ...(description ? { description } : {}) }),
    onSuccess: (result) => {
      if (result.renamed && result.newId)
        onRenamed(result.newId)
      else
        onRenamed(workspace.id)
    },
  })

  return (
    <section className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="rename" className="block text-xs font-medium text-foreground">{t('common.name')}</label>
        <Input id="rename" value={name} disabled={!canWrite} onChange={e => setName(e.target.value)} />
      </div>
      <MarkdownDescriptionField
        id="desc"
        value={description}
        onChange={setDescription}
        label={t('workspace.descriptionLabel')}
        helperText={t('workspace.descriptionHint')}
        placeholder={t('workspace.aboutPlaceholder')}
      />
      {patch.error && <p className="text-xs text-danger-ink">{humaniseApiError(patch.error)}</p>}
      <div className="flex justify-end">
        <Button size="sm" disabled={!canWrite || !dirty || patch.isPending} onClick={() => patch.mutate()}>
          {patch.isPending ? t('common.saving') : t('common.save')}
        </Button>
      </div>
    </section>
  )
}

const LANGUAGE_UNSET = 'unset'

/**
 * The language the workspace's runs write for people in.
 *
 * Unset is a choice of its own, since runs are then told nothing and write as they always have.
 */
function LanguageSection({ workspace, canWrite, onChange }: { workspace: Workspace, canWrite: boolean, onChange: () => void }) {
  const { t } = useTranslation()
  const save = useMutation({
    mutationFn: (value: string) => api.patchWorkspace(workspace.id, { language: isLocale(value) ? value : null }),
    onSuccess: onChange,
  })

  return (
    <section className="space-y-1.5">
      <label htmlFor={`language-${workspace.id}`} className="block text-xs font-medium text-foreground">{t('workspace.details.languageTitle')}</label>
      <Select
        value={workspace.productManifest.language ?? LANGUAGE_UNSET}
        disabled={!canWrite || save.isPending}
        onValueChange={value => save.mutate(value)}
      >
        <SelectTrigger id={`language-${workspace.id}`} size="sm" className="w-56 max-w-full text-xs text-foreground">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={LANGUAGE_UNSET}>{t('workspace.details.languageUnset')}</SelectItem>
          {SUPPORTED_LOCALES.map(option => (
            <SelectItem key={option.code} value={option.code}>{option.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs leading-relaxed text-muted-foreground">{t('workspace.details.languageHint')}</p>
      {save.error && <p className="text-xs text-danger-ink">{humaniseApiError(save.error)}</p>}
    </section>
  )
}

/**
 * A source role by the label its ontology gives it, since a role is a content word rather than a framework one.
 * Falls back to the id while the ontology loads, or for a role the ontology no longer declares.
 */
function useSourceRoleLabel(workspaceId: string): (role: string) => string {
  const { data: ontology } = useOntology(workspaceId)
  const { locale } = useLocale()
  return (role) => {
    const descriptor = ontology?.sourceRoles.find(candidate => candidate.id === role)
    return descriptor ? localize(descriptor.label, locale) : role
  }
}

function SourceRow({ workspaceId, source, paused, onChange }: {
  workspaceId: string
  source: SourceDescriptor
  /** Workspace-level auto refresh is off, so this source's interval is idle. */
  paused: boolean
  onChange: () => void
}) {
  const { t } = useTranslation()
  const roleLabel = useSourceRoleLabel(workspaceId)
  const [editingDescription, setEditingDescription] = useState(false)
  const [draftDescription, setDraftDescription] = useState(source.description ?? '')
  const queryClient = useQueryClient()
  const sync = useMutation({
    mutationFn: () => api.syncSource(workspaceId, source.id),
    onSuccess: () => {
      // The freshness line polls on a slow interval,
      // so without this a manual sync shows the previous revision, for up to a minute.
      void queryClient.invalidateQueries({ queryKey: ['source-sync-states', workspaceId] })
      onChange()
    },
  })
  const remove = useMutation({
    mutationFn: () => api.removeSource(workspaceId, source.id),
    onSuccess: onChange,
  })
  const patch = useMutation({
    mutationFn: () => api.patchSource(workspaceId, source.id, { description: draftDescription }),
    onSuccess: () => {
      setEditingDescription(false)
      onChange()
    },
  })

  const loaderKind = source.kind === 'filesystem' ? (source.loader?.kind ?? 'manual') : null
  // The server's connection list is the authority on which sources connect through an account,
  // so a source it lists is treated as one even when its loader kind is not one the sheet knows by name.
  const listedConnection = useSourceConnections(workspaceId).find(connection => connection.sourceId === source.id)
  const connectionKind = listedConnection?.kind ?? (loaderKind === 'gdrive' || loaderKind === 'github' ? loaderKind : null)
  const detail = source.kind === 'filesystem' ? source.path : `mcp:${source.mcpServerId}`
  const canSync = source.kind === 'filesystem' && !!source.loader
  const canWrite = useWorkspacePolicy(workspaceId).can('workspace.write')

  return (
    <li className="rounded-md border border-border bg-card p-3">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <Badge variant="outline" className="text-2xs text-muted-foreground">{roleLabel(source.role)}</Badge>
          <span className="min-w-0 break-all text-xs font-semibold">{source.name}</span>
          {loaderKind && (
            <span className="flex items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
              <LoaderIcon kind={loaderKind} />
              {loaderKind}
            </span>
          )}
        </div>
        <div className="-mr-1 -mt-1 flex shrink-0 items-center">
          {canSync && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" onClick={() => sync.mutate()} disabled={sync.isPending} aria-label={t('workspace.details.syncButton')}>
                  <RefreshCw className={cn('size-3.5', sync.isPending && 'animate-spin')} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('workspace.details.syncButton')}</TooltipContent>
            </Tooltip>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-danger-ink hover:bg-danger-muted hover:text-danger-ink"
            onClick={() => remove.mutate()}
            disabled={!canWrite || remove.isPending}
            title={t('common.remove')}
            aria-label={t('common.remove')}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </div>
      <p className="mt-1.5 break-all font-mono text-2xs text-muted-foreground">{detail}</p>
      <InlineDescriptionEditor
        canWrite={canWrite}
        idPrefix={`src-${source.id}`}
        stored={source.description}
        draft={draftDescription}
        onDraftChange={setDraftDescription}
        editing={editingDescription}
        onEdit={() => {
          setDraftDescription(source.description ?? '')
          setEditingDescription(true)
        }}
        onCancel={() => {
          setEditingDescription(false)
          setDraftDescription(source.description ?? '')
        }}
        onSave={() => patch.mutate()}
        saving={patch.isPending}
        error={patch.error}
        emptyHint={t('workspace.details.addDescription')}
      />
      {sync.data && (
        <p className="mt-1 text-2xs text-muted-foreground">
          <SyncSummary report={sync.data} />
          {' · '}
          <span>{isoSeconds(sync.data.fetchedAt ?? Date.now())}</span>
        </p>
      )}
      {canSync && (
        <>
          <SourceFreshness
            workspaceId={workspaceId}
            sourceId={source.id}
            maxStalenessMs={source.kind === 'filesystem' ? source.sync?.maxStalenessMs : undefined}
            needsConnection={connectionKind !== null}
          />
          <RefreshSchedule
            workspaceId={workspaceId}
            sourceId={source.id}
            current={source.kind === 'filesystem' ? source.sync?.maxStalenessMs : undefined}
            paused={paused}
            canWrite={canWrite}
            onChange={onChange}
          />
        </>
      )}
      {connectionKind !== null && (
        <SourceConnectionStatus workspaceId={workspaceId} sourceId={source.id} loaderKind={connectionKind} canWrite={canWrite} />
      )}
      {remove.error && <p className="mt-1 text-xs text-danger-ink">{humaniseApiError(remove.error)}</p>}
      {sync.error && (
        <RawError summary={t('workspace.details.syncRequestFailed')} detail={humaniseApiError(sync.error)} />
      )}
      <WebhookPanelGate workspaceId={workspaceId} source={source} />
    </li>
  )
}

// A loader's chip shows where its documents come from, so each kind gets the icon of its place.
const LOADER_ICONS: ReadonlyMap<string, typeof GitBranch> = new Map([
  ['git', GitBranch],
  ['github', GithubIcon],
  ['gdrive', Cloud],
  ['filesystem', Folder],
  ['manual', Folder],
  ['mcp', Plug],
])

function LoaderIcon({ kind }: { kind: string }) {
  const Icon = LOADER_ICONS.get(kind) ?? Folder
  return <Icon className="size-3.5" aria-hidden />
}

/**
 * Connection state for an OAuth-backed source.
 * Any member sees the status, only an owner (`workspace.write`) gets the connect or reconnect action,
 * so a stale token surfaces here rather than only in the server log.
 */
function SourceConnectionStatus({ workspaceId, sourceId, loaderKind, canWrite }: {
  workspaceId: string
  sourceId: string
  loaderKind: string
  canWrite: boolean
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const connection = useQuery({
    queryKey: ['source-connection', workspaceId, sourceId],
    queryFn: () => api.getSourceConnection(workspaceId, sourceId),
  })
  // Refresh this badge and the top banner's list query, so both drop the stale state the moment a connection succeeds.
  const onConnected = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['source-connection', workspaceId, sourceId] })
    void queryClient.invalidateQueries({ queryKey: ['source-connections', workspaceId] })
  }
  const google = useGoogleOAuth(workspaceId, sourceId, { onConnected })
  const github = useGithubOAuth(workspaceId, sourceId, { onConnected })
  const oauth = loaderKind === 'gdrive' ? google : github

  const status = connection.data
  if (!status)
    return null

  const label = status.needsAuth
    ? t('workspace.details.connectionNeedsAuth')
    : status.connected
      ? t('workspace.details.connectionConnected', { name: status.connectedBy?.displayName ?? t('workspace.details.connectionUnknownMember') })
      : t('workspace.details.connectionNotConnected')
  // A connection that works has succeeded, and one that lapsed or never started waits on a person to connect it.
  // The registry has no connection statuses, so each borrows the status whose family it belongs to.
  const dot = statusDot(status.connected && !status.needsAuth ? 'completed' : 'sourceChanged')
  const showAction = canWrite && (status.needsAuth || !status.connected)

  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
      <span className={cn('flex items-center gap-1.5 text-xs', status.needsAuth || !status.connected ? 'text-attention-ink' : 'text-muted-foreground')}>
        <span aria-hidden className={cn('size-2 shrink-0 rounded-full', dot)} />
        <Plug className="size-3.5" />
        {label}
      </span>
      {showAction && (
        <Button variant={status.needsAuth ? 'default' : 'outline'} size="sm" className="h-8 text-xs" disabled={oauth.isPending} onClick={() => oauth.mutate()}>
          {oauth.isPending
            ? t('workspace.details.connectOpening')
            : status.connected ? t('workspace.details.reconnect') : t('workspace.details.connect')}
        </Button>
      )}
      {oauth.error && <span className="text-xs text-danger-ink">{humaniseApiError(oauth.error)}</span>}
    </div>
  )
}

/**
 * Render the GitHub webhook panel only when the server reports, the source's loader plugin as webhook-capable.
 * Asking the server keeps Studio loader-agnostic.
 * Registering a new loader with a `webhook` field, surfaces the panel automatically, no Studio code change.
 */
function WebhookPanelGate({ workspaceId, source }: { workspaceId: string, source: SourceDescriptor }) {
  const loaders = useSourceLoaders()
  if (source.kind !== 'filesystem' || !source.loader)
    return null
  const loaderKind = source.loader.kind
  const entry = loaders.data?.loaders.find(l => l.kind === loaderKind)
  if (!entry?.webhook)
    return null
  return <GithubWebhookPanel workspaceId={workspaceId} sourceId={source.id} provider={webhookProvider(source)} />
}

/**
 * The service the source's repository lives on, named the way that service names itself.
 * A git loader takes any remote, so the panel names the host it points at rather than assuming GitHub.
 */
function webhookProvider(source: SourceDescriptor): string {
  const config = source.kind === 'filesystem' ? source.loader?.config : undefined
  const url = typeof config === 'object' && config !== null && 'url' in config && typeof config.url === 'string' ? config.url : undefined
  if (!url)
    return 'GitHub'
  // Both https://user@host/path and the scp form git@host:path, with any credential before the @ left out.
  const host = (/^[a-z+]+:\/\/(?:[^@/]*@)?([^/:]+)/i.exec(url) ?? /^[^@/]+@([^:]+):/.exec(url))?.[1]?.toLowerCase() ?? ''
  if (host.includes('gitlab'))
    return 'GitLab'
  if (host.includes('github'))
    return 'GitHub'
  return 'Git'
}

function GithubWebhookPanel({ workspaceId, sourceId, provider }: { workspaceId: string, sourceId: string, provider: string }) {
  const { t } = useTranslation()
  const { formatDateTime } = useLocaleFormat()
  const [open, setOpen] = useState(false)
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const status = useQuery({
    queryKey: ['github-webhook-status', workspaceId, sourceId],
    queryFn: () => api.getGithubWebhookStatus(workspaceId, sourceId),
    enabled: open,
  })
  const rotate = useMutation({
    mutationFn: () => api.rotateGithubWebhookSecret(workspaceId, sourceId),
    // Clear any previously-revealed secret before the new rotate request.
    // A transient error during rotation could otherwise leave a stale secret,
    // in the attention callout next to an error message.
    onMutate: () => {
      setRevealedSecret(null)
    },
    onSuccess: (data) => {
      // The rotate response is the only moment the secret is visible to the UI.
      // Subsequent GETs report `hasSecret` without the value.
      // The user must copy it now or generate another one.
      setRevealedSecret(data.secret)
      queryClient.invalidateQueries({ queryKey: ['github-webhook-status', workspaceId, sourceId] })
    },
  })

  // Clearing on collapse keeps the "shown once" contract honest.
  // Re-opening the panel does not re-display the previously rotated secret.
  // The browser tab is the only place the user can keep it.
  const togglePanel = (): void => {
    setOpen((wasOpen) => {
      if (wasOpen)
        setRevealedSecret(null)
      return !wasOpen
    })
  }

  return (
    <div className="mt-2 border-t border-border pt-1 text-xs">
      <button
        type="button"
        aria-expanded={open}
        className="-ml-1 flex min-h-8 items-center gap-1.5 rounded-md px-1 font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        onClick={togglePanel}
      >
        <Webhook className="size-3.5" />
        {open ? t('workspace.details.hideWebhook', { provider }) : t('workspace.details.webhook', { provider })}
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          {status.isLoading && <p className="text-muted-foreground">{t('common.loading')}</p>}
          {status.error && <p className="text-danger-ink">{humaniseApiError(status.error)}</p>}
          {status.data && (
            <>
              <div>
                <span className="block text-xs font-medium text-foreground">{t('workspace.details.payloadUrl')}</span>
                <code className="mt-1 block break-all rounded-md border border-border bg-muted px-2 py-1.5 font-mono text-2xs">
                  {status.data.url}
                </code>
              </div>
              <p className="text-muted-foreground">
                {status.data.hasSecret
                  ? t('workspace.details.secretLastRotated', { date: status.data.createdAt ? formatDateTime(status.data.createdAt) : t('common.unknown') })
                  : t('workspace.details.noSecretConfigured', { provider })}
              </p>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" className="h-8 text-xs" disabled={rotate.isPending} onClick={() => rotate.mutate()}>
                  {rotate.isPending ? t('workspace.details.rotating') : status.data.hasSecret ? t('workspace.details.rotateSecret') : t('workspace.details.generateSecret')}
                </Button>
              </div>
              {revealedSecret && (
                // Shown once and gone on collapse, so it waits on the reader to copy it before anything else.
                <div className="rounded-md border border-attention-border bg-attention-muted p-2 text-foreground">
                  <p className="font-semibold text-attention-ink">{t('workspace.details.copySecretOnce', { provider })}</p>
                  <code className="mt-1 block break-all rounded bg-background px-1.5 py-1 font-mono text-2xs">
                    {revealedSecret}
                  </code>
                </div>
              )}
              {rotate.error && <p className="text-danger-ink">{humaniseApiError(rotate.error)}</p>}
            </>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Persisted sync health, as opposed to the row above it,
 * which shows only the sync the user just triggered, and clears on reload.
 * Without this a mirror that stopped updating leaves no trace in the UI at all.
 */
function SourceFreshness({ workspaceId, sourceId, maxStalenessMs, needsConnection }: {
  workspaceId: string
  sourceId: string
  maxStalenessMs: number | undefined
  /** An OAuth-backed source, whose failures mean nothing until someone connects it. */
  needsConnection: boolean
}) {
  const { t } = useTranslation()
  const { formatRelativeTime } = useLocaleFormat()
  const { data } = useQuery({
    queryKey: ['source-sync-states', workspaceId],
    queryFn: () => api.listSourceSyncStates(workspaceId),
    refetchInterval: 60_000,
  })

  // Same query as the connection line below it, so React Query asks the server once.
  const connection = useQuery({
    queryKey: ['source-connection', workspaceId, sourceId],
    queryFn: () => api.getSourceConnection(workspaceId, sourceId),
    enabled: needsConnection,
  })

  const state = data?.states.find(candidate => candidate.sourceId === sourceId)
  if (!state)
    return null
  // A source nobody has connected fails every pass for that one reason, which the connection line already states.
  // Counting those failures in red as well would warn twice about one fix.
  // The workspace list answers even when the per-source lookup has not, so either one saying unconnected is enough.
  const listed = useUnconnectedSources(workspaceId).some(candidate => candidate.sourceId === sourceId)
  const unconnected = listed || (needsConnection && !!connection.data && (connection.data.needsAuth || !connection.data.connected))

  // A schedule that quietly stopped ages like one never turned on,
  // so say when the source is past the budget it was promised.
  const overdue = maxStalenessMs !== undefined
    && state.lastSuccessAt !== undefined
    && Date.now() - Date.parse(state.lastSuccessAt) > maxStalenessMs

  return (
    <p className="mt-1 text-2xs text-muted-foreground">
      {state.lastSuccessAt
        ? t('workspace.details.lastSyncedAt', { when: formatRelativeTime(state.lastSuccessAt) })
        : t('workspace.details.neverSynced')}
      {/* A mirror past its promised budget waits on someone to look at its source, as the source banner says. */}
      {overdue && <span className="text-attention-ink">{` (${t('workspace.details.refreshOverdue')})`}</span>}
      {state.revision && (
        <>
          <Separator />
          <span className="font-mono">{state.revision.slice(0, 7)}</span>
        </>
      )}
      {state.consecutiveFailures > 0 && !unconnected && (
        <>
          <Separator />
          <span className="text-danger-ink">{t('workspace.details.syncFailures', { count: state.consecutiveFailures })}</span>
        </>
      )}
      {state.lastError && !unconnected && <RawError summary={t('workspace.details.lastSyncError')} detail={state.lastError} />}
    </p>
  )
}

/** A dot between facts on one line, spaced the same on both sides whatever script sits beside it. */
function Separator() {
  return <span aria-hidden className="mx-1.5">·</span>
}

/**
 * A failure said in the reader's language, with what the server or git actually said kept beneath it.
 * The raw text comes from outside Studio and is never translated, so it is set in mono as the record it is.
 * Git errors run long and multi-line, so the record is clamped to one line with the full text on hover.
 */
function RawError({ summary, detail }: { summary: string, detail: string }) {
  return (
    <span className="mt-1 block">
      <span className="block text-danger-ink">{summary}</span>
      <span className="block truncate font-mono text-muted-foreground" title={detail}>{detail}</span>
    </span>
  )
}

// Presets rather than a free number field.
// Nobody reasons in milliseconds, and the exact value never matters, only the order of magnitude.
//
// None of them are minutes-scale.
// Shortening the budget does not make a run read anything newer,
// since the refresh before a run already guarantees that.
// It only makes the background poll the remote harder, all day.
const REFRESH_PRESETS_MS = [900_000, 3_600_000, 21_600_000, 86_400_000] as const
// A Radix Select item cannot carry an empty value, so Off is named.
const REFRESH_OFF = 'off'

const HOUR_MS = 3_600_000

// Whole hours read as hours. "Every 360 min" is arithmetic, not an interval.
function useIntervalLabel(): (ms: number) => string {
  const { t } = useTranslation()
  return ms => (ms % HOUR_MS === 0
    ? t('workspace.details.refreshEveryHours', { hours: ms / HOUR_MS })
    : t('workspace.details.refreshEveryMinutes', { minutes: Math.round(ms / 60_000) }))
}

/**
 * How stale this source may get before Braid refreshes it on its own.
 * Off leaves the source manual, which is what an existing workspace gets until someone opts it in.
 */
function RefreshSchedule({ workspaceId, sourceId, current, paused, canWrite, onChange }: {
  workspaceId: string
  sourceId: string
  current: number | undefined
  paused: boolean
  canWrite: boolean
  onChange: () => void
}) {
  const { t } = useTranslation()
  const intervalLabel = useIntervalLabel()
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (maxStalenessMs: number | null) =>
      api.patchSource(workspaceId, sourceId, { sync: maxStalenessMs === null ? null : { maxStalenessMs } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['source-sync-states', workspaceId] })
      onChange()
    },
  })

  // An unrecognised value from a hand-edited PRODUCT.
  // md still needs an option, else selecting nothing would silently look like Off.
  const options = current !== undefined && !REFRESH_PRESETS_MS.includes(current as never)
    ? [...REFRESH_PRESETS_MS, current].sort((a, b) => a - b)
    : REFRESH_PRESETS_MS

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <label htmlFor={`refresh-${sourceId}`}>{t('workspace.details.refreshIntervalLabel')}</label>
      <Select
        value={current === undefined ? REFRESH_OFF : String(current)}
        disabled={!canWrite || save.isPending}
        onValueChange={value => save.mutate(value === REFRESH_OFF ? null : Number(value))}
      >
        <SelectTrigger id={`refresh-${sourceId}`} size="sm" className="text-xs text-foreground">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={REFRESH_OFF}>{t('workspace.details.refreshOff')}</SelectItem>
          {options.map(ms => (
            <SelectItem key={ms} value={String(ms)}>{intervalLabel(ms)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {/* Say it where the interval is read. A row showing "Every hour" while
          the workspace switch is off otherwise reads as actively refreshing. */}
      {paused && current !== undefined && (
        <span className="text-info-ink">{`(${t('workspace.details.refreshPausedInline')})`}</span>
      )}
      {save.error && <span className="text-danger-ink">{humaniseApiError(save.error)}</span>}
    </div>
  )
}

/**
 * UTC ISO 8601 to the second, deliberately not locale-formatted.
 * It reads the same as the timestamps in the sync-state records,
 * so comparing the two needs no zone or AM/PM conversion in the head.
 */
function isoSeconds(value: string | number): string {
  return `${new Date(value).toISOString().slice(0, 19)}Z`
}

function SyncSummary({ report }: { report: { changed?: boolean, added?: number, updated?: number, removed?: number } }) {
  const { t } = useTranslation()
  // When the loader reports structured counts, use the unified `+a ~u -r` format.
  // Otherwise fall back to a plain changed or unchanged label.
  const hasCounts = report.added !== undefined || report.updated !== undefined || report.removed !== undefined
  if (!hasCounts)
    return <span>{report.changed ? t('workspace.details.updatedLabel') : t('workspace.details.noChangeLabel')}</span>
  const parts: string[] = []
  if ((report.added ?? 0) > 0)
    parts.push(`+${report.added}`)
  if ((report.updated ?? 0) > 0)
    parts.push(`~${report.updated}`)
  if ((report.removed ?? 0) > 0)
    parts.push(`-${report.removed}`)
  return <span>{parts.length === 0 ? t('workspace.details.noChangeLabel') : parts.join(' ')}</span>
}

function McpRow({ workspaceId, server, canWrite, onChange }: {
  workspaceId: string
  server: McpServerConfig
  canWrite: boolean
  onChange: () => void
}) {
  const { t } = useTranslation()
  const [editingDescription, setEditingDescription] = useState(false)
  const [draftDescription, setDraftDescription] = useState(server.description ?? '')
  const patch = useMutation({
    mutationFn: () => api.patchMcpServer(workspaceId, server.id, { description: draftDescription }),
    onSuccess: () => {
      setEditingDescription(false)
      onChange()
    },
  })
  return (
    <li className="rounded-md border border-border bg-card p-3">
      <div className="flex items-center gap-2">
        <Plug className="size-3.5 text-muted-foreground" />
        <span className="font-mono text-xs font-semibold">{server.id}</span>
      </div>
      <p className="mt-1.5 break-all font-mono text-2xs text-muted-foreground">
        {server.transport === 'stdio' ? `${server.command}${server.args ? ` ${server.args.join(' ')}` : ''}` : server.url}
      </p>
      <InlineDescriptionEditor
        canWrite={canWrite}
        idPrefix={`mcp-${server.id}`}
        stored={server.description}
        draft={draftDescription}
        onDraftChange={setDraftDescription}
        editing={editingDescription}
        onEdit={() => {
          setDraftDescription(server.description ?? '')
          setEditingDescription(true)
        }}
        onCancel={() => {
          setEditingDescription(false)
          setDraftDescription(server.description ?? '')
        }}
        onSave={() => patch.mutate()}
        saving={patch.isPending}
        error={patch.error}
        emptyHint={t('workspace.details.addDescription')}
      />
    </li>
  )
}

function InlineDescriptionEditor({
  canWrite,
  idPrefix,
  stored,
  draft,
  onDraftChange,
  editing,
  onEdit,
  onCancel,
  onSave,
  saving,
  error,
  emptyHint,
}: {
  canWrite: boolean
  idPrefix: string
  stored: string | undefined
  draft: string
  onDraftChange: (next: string) => void
  editing: boolean
  onEdit: () => void
  onCancel: () => void
  onSave: () => void
  saving: boolean
  error: unknown
  emptyHint: string
}) {
  const { t } = useTranslation()
  if (!editing) {
    if (!canWrite) {
      return (
        <p className="mt-1.5 py-0.5 text-xs text-muted-foreground">
          {stored ?? <span className="italic">{emptyHint}</span>}
        </p>
      )
    }
    return (
      <button
        type="button"
        onClick={onEdit}
        className="-mx-1 mt-1 w-[calc(100%+0.5rem)] rounded-md px-1 text-left text-xs text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {stored
          ? <span className="block whitespace-pre-wrap py-1">{stored}</span>
          : <span className="block py-1 italic">{emptyHint}</span>}
      </button>
    )
  }
  const dirty = draft !== (stored ?? '')
  return (
    <div className="mt-1 space-y-1.5">
      <MarkdownDescriptionField
        id={`${idPrefix}-desc`}
        value={draft}
        onChange={onDraftChange}
        label=""
        helperText=""
        placeholder={t('workspace.details.markdownSupported')}
        rows={2}
      />
      {error !== null && error !== undefined && (
        <p className="text-xs text-danger-ink">{humaniseApiError(error)}</p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={onCancel} disabled={saving}>
          {t('common.cancel')}
        </Button>
        <Button size="sm" className="h-8 text-xs" onClick={onSave} disabled={!dirty || saving}>
          {saving ? t('common.saving') : t('common.save')}
        </Button>
      </div>
    </div>
  )
}

/** A readable value, with the plugin id it stands for in mono beneath when an operator may need to match it in config. */
function MetaField({ icon: Icon, label, value, id }: { icon: typeof Database, label: string, value: string, id?: string }) {
  return (
    <div className="rounded-md border border-border bg-card p-3">
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Icon className="size-3.5 text-muted-foreground" />
        {label}
      </div>
      <p className="mt-1.5 text-xs text-foreground">{value}</p>
      {id && <p className="mt-0.5 font-mono text-2xs text-muted-foreground">{id}</p>}
    </div>
  )
}

const ONTOLOGY_NAME_KEYS: Record<string, TranslationKey> = {
  ddd: 'workspace.details.ontologyNames.ddd',
}

const STORAGE_KIND_KEYS: Record<string, TranslationKey> = {
  kuzu: 'workspace.details.storageKinds.kuzu',
  neo4j: 'workspace.details.storageKinds.neo4j',
}

/**
 * The ontology's name, since the API carries only its id.
 * One Braid does not ship reads as its id in words, so a plugin added later still shows something readable.
 */
function ontologyName(t: TFunction, ontologyId: string): string {
  const key = ONTOLOGY_NAME_KEYS[ontologyId]
  return key ? t(key) : humaniseId(ontologyId)
}

function storageKindName(t: TFunction, kind: string): string {
  const key = STORAGE_KIND_KEYS[kind]
  return key ? t(key) : humaniseId(kind)
}

function humaniseId(id: string): string {
  return id.split(/[-_.\s]+/).filter(Boolean).map(word => word[0]!.toUpperCase() + word.slice(1)).join(' ')
}

function SkillPermissionsForOwners({ workspaceId }: { workspaceId: string }) {
  const policy = useWorkspacePolicy(workspaceId)
  if (!policy.can('workspace.manage'))
    return null
  return <WorkspaceSkillPermissions workspaceId={workspaceId} />
}

const MEMBER_ROLE_RANK: Record<WorkspaceRole, number> = {
  owner: 0,
  maintainer: 1,
  guest: 2,
}

/**
 * Same ordering as the Admin Console's user list.
 * Self is pinned at the top,
 * then by rank within scope, workspace role here, server role there, then by display name for a predictable scan.
 */
function sortMembers(
  members: readonly WorkspaceMember[],
  myId: string | undefined,
  displayNameFor: (userId: string) => string,
): WorkspaceMember[] {
  return [...members].sort((a, b) => {
    if (myId) {
      if (a.userId === myId)
        return -1
      if (b.userId === myId)
        return 1
    }
    if (a.role !== b.role)
      return MEMBER_ROLE_RANK[a.role] - MEMBER_ROLE_RANK[b.role]
    return displayNameFor(a.userId).localeCompare(displayNameFor(b.userId))
  })
}

function MembersSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data: members, isLoading, error } = useWorkspaceMembers(workspaceId)
  const { data: allUsers } = useUsers()
  const { data: me } = useMe()
  const policy = useWorkspacePolicy(workspaceId)
  const canManageMembers = policy.can('workspace.manage')

  // Admitting everyone edits the workspace itself and backfills the list, so one such save leaves both of them stale,
  // and the toggle below reads its own state from the workspace rather than here.
  function invalidate() {
    queryClient.invalidateQueries({ queryKey: queryKeys.workspaceMembers(workspaceId) })
    queryClient.invalidateQueries({ queryKey: queryKeys.workspaces() })
  }

  if (isLoading) {
    return (
      <section>
        <SectionHeader title={t('workspace.details.membersTitle')} />
        <p className="mt-3 text-xs text-muted-foreground">{t('common.loading')}</p>
      </section>
    )
  }
  if (error) {
    return (
      <section>
        <SectionHeader title={t('workspace.details.membersTitle')} />
        <p className="mt-3 text-xs text-danger-ink">{humaniseApiError(error)}</p>
      </section>
    )
  }

  const memberIds = new Set(members?.items.map(m => m.userId) ?? [])
  const candidates = (allUsers?.items ?? []).filter(u => !memberIds.has(u.id))
  const sortedMembers = sortMembers(
    members?.items ?? [],
    me?.id,
    userId => allUsers?.items.find(u => u.id === userId)?.displayName ?? userId,
  )

  return (
    <section>
      <SectionHeader title={t('workspace.details.membersTitle')} />
      {sortedMembers.length === 0
        ? <p className="mt-3 text-xs text-muted-foreground">{t('workspace.details.membersEmpty')}</p>
        : (
            <ul className="mt-3 overflow-hidden rounded-md border border-border bg-card">
              {sortedMembers.map(member => (
                <MemberRow
                  key={member.userId}
                  member={member}
                  user={allUsers?.items.find(u => u.id === member.userId)}
                  workspaceId={workspaceId}
                  canManage={canManageMembers}
                  isMe={member.userId === me?.id}
                  onChange={invalidate}
                />
              ))}
            </ul>
          )}
      {canManageMembers && candidates.length > 0 && (
        <AddMemberControl workspaceId={workspaceId} candidates={candidates} onAdded={invalidate} />
      )}
      {canManageMembers && <AutoJoinControl workspaceId={workspaceId} onChanged={invalidate} />}
    </section>
  )
}

/**
 * Whether anyone who can sign in joins this workspace as a guest.
 *
 * Sits under the member list because that is what it edits,
 * and saving can add to it, so the list above refreshes when this does.
 */
function AutoJoinControl({ workspaceId, onChanged }: {
  workspaceId: string
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const { data: workspaces } = useWorkspaces()
  const workspace = workspaces?.items.find(candidate => candidate.id === workspaceId)
  const admitting = workspace?.productManifest.autoJoinAs === 'guest'

  const save = useMutation({
    mutationFn: (next: boolean) =>
      api.patchWorkspace(workspaceId, { autoJoinAs: next ? 'guest' : null }),
    onSuccess: onChanged,
  })

  return (
    // The size sits on the row, not on the two spans inside it.
    // A label carries the strut of whatever it inherits, so a span cannot shrink the line box,
    // and the box beside it ends up centred on a taller line than the one it can see.
    <div className="mt-3 flex items-start gap-2.5 border-t border-border pt-3 text-xs">
      <input
        type="checkbox"
        id={`auto-join-${workspaceId}`}
        checked={admitting}
        disabled={save.isPending}
        onChange={event => save.mutate(event.target.checked)}
        className="mt-0.5 size-3.5 shrink-0 accent-primary"
      />
      <label className="flex flex-1 flex-col gap-1" htmlFor={`auto-join-${workspaceId}`}>
        <span className="font-medium text-foreground">
          {t('workspace.details.autoJoinTitle')}
        </span>
        <span className="text-xs leading-relaxed text-muted-foreground">
          {t('workspace.details.autoJoinHint')}
        </span>
      </label>
    </div>
  )
}

type ArmedKind = 'promote' | 'demote' | 'transfer' | 'remove'

function MemberRow({ member, user, workspaceId, canManage, isMe, onChange }: {
  member: WorkspaceMember
  user: User | undefined
  workspaceId: string
  canManage: boolean
  isMe: boolean
  onChange: () => void
}) {
  const { t } = useTranslation()
  const [armed, setArmed] = useState<ArmedKind | null>(null)
  const remove = useMutation({
    mutationFn: () => api.removeWorkspaceMember(workspaceId, member.userId),
    onSuccess: () => {
      setArmed(null)
      onChange()
    },
  })
  const promote = useMutation({
    mutationFn: (role: WorkspaceRole) =>
      api.patchWorkspaceMember(workspaceId, member.userId, { role }),
    onSuccess: () => {
      setArmed(null)
      onChange()
    },
  })
  const transfer = useMutation({
    mutationFn: () => api.transferWorkspaceOwnership(workspaceId, member.userId),
    onSuccess: () => {
      setArmed(null)
      onChange()
    },
  })

  const RoleIcon = member.role === 'owner'
    ? UserRoundCheck
    : member.role === 'maintainer'
      ? UserRoundCog
      : UserRound
  const displayName = user?.displayName ?? member.userId
  const roleLabel = member.role === 'owner'
    ? t('workspace.details.roleOwner')
    : member.role === 'maintainer'
      ? t('workspace.details.roleMaintainer')
      : t('workspace.details.roleGuest')
  // Owners cannot be demoted directly, the server forbids it, use Transfer Ownership instead.
  // Self cannot be removed, it would lock the UI out.
  // Owners are excluded from every kebab action.
  const targetIsOwner = member.role === 'owner'
  const canTransfer = canManage && !targetIsOwner
  const canChangeRole = canManage && !targetIsOwner
  const canRemove = canManage && !targetIsOwner && !isMe
  const showKebab = canTransfer || canChangeRole || canRemove

  function startArmed(kind: ArmedKind) {
    setArmed(kind)
  }

  return (
    <li className="border-b border-border px-3 py-2 last:border-b-0">
      <div className="flex min-h-9 items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-xs font-semibold">{displayName}</span>
            {/* The same marks the Users tab sets, so "you" and a role read alike in both places. */}
            {isMe && (
              <Badge variant="outline" className="shrink-0 border-rule text-2xs text-foreground">
                {t('workspace.details.currentUserLabel')}
              </Badge>
            )}
            <Badge variant="outline" className={cn('ml-auto shrink-0 text-2xs', member.role === 'owner' ? 'text-foreground' : 'text-muted-foreground')}>
              <RoleIcon className="size-3.5" />
              {roleLabel}
            </Badge>
          </div>
          {user?.email && (
            <p className="truncate font-mono text-2xs text-muted-foreground">{user.email}</p>
          )}
        </div>
        {showKebab && (
          <DropdownPrimitive.Root>
            <DropdownPrimitive.Trigger asChild>
              <Button variant="ghost" size="icon-sm" className="shrink-0" title={t('workspace.details.memberActions')} aria-label={t('workspace.details.memberActions')}>
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownPrimitive.Trigger>
            <DropdownPrimitive.Portal>
              <DropdownPrimitive.Content
                align="end"
                sideOffset={4}
                className="z-50 min-w-44 rounded-md border border-border bg-popover p-1 text-xs shadow-md data-[state=open]:animate-in data-[state=open]:fade-in-0"
              >
                {canChangeRole && member.role === 'guest' && (
                  <DropdownPrimitive.Item
                    className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 outline-none hover:bg-accent focus:bg-accent"
                    onSelect={() => startArmed('promote')}
                  >
                    <UserRoundCog className="size-3.5" />
                    {t('workspace.details.promoteToMaintainer')}
                  </DropdownPrimitive.Item>
                )}
                {canChangeRole && member.role === 'maintainer' && (
                  <DropdownPrimitive.Item
                    className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 outline-none hover:bg-accent focus:bg-accent"
                    onSelect={() => startArmed('demote')}
                  >
                    <UserRound className="size-3.5" />
                    {t('workspace.details.demoteToGuest')}
                  </DropdownPrimitive.Item>
                )}
                {canTransfer && (
                  <DropdownPrimitive.Item
                    className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 outline-none hover:bg-accent focus:bg-accent"
                    onSelect={() => startArmed('transfer')}
                  >
                    <Crown className="size-3.5" />
                    {t('workspace.details.transferOwnership')}
                  </DropdownPrimitive.Item>
                )}
                {canRemove && (
                  <>
                    <DropdownPrimitive.Separator className="my-1 h-px bg-border" />
                    <DropdownPrimitive.Item
                      className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-danger-ink outline-none hover:bg-danger-muted focus:bg-danger-muted"
                      onSelect={() => startArmed('remove')}
                    >
                      <UserMinus className="size-3.5" />
                      {t('workspace.details.removeFromWorkspace')}
                    </DropdownPrimitive.Item>
                  </>
                )}
              </DropdownPrimitive.Content>
            </DropdownPrimitive.Portal>
          </DropdownPrimitive.Root>
        )}
      </div>
      {armed && (
        <div className="mt-2 border-t border-border pt-2">
          {armed === 'promote' && (
            <ArmedConfirmBar
              message={(
                <>
                  {t('workspace.details.promoteConfirmPrefix')}
                  {' '}
                  <span className="font-medium">{displayName}</span>
                  {' '}
                  {t('workspace.details.promoteConfirmSuffix')}
                </>
              )}
              confirmLabel={promote.isPending ? t('common.saving') : t('workspace.details.promoteToMaintainer')}
              confirmTone="primary"
              disabled={promote.isPending}
              onCancel={() => setArmed(null)}
              onConfirm={() => promote.mutate('maintainer')}
              errorMessage={promote.error ? humaniseApiError(promote.error) : null}
            />
          )}
          {armed === 'demote' && (
            <ArmedConfirmBar
              message={(
                <>
                  {t('workspace.details.demoteConfirmPrefix')}
                  {' '}
                  <span className="font-medium">{displayName}</span>
                  {' '}
                  {t('workspace.details.demoteConfirmSuffix')}
                </>
              )}
              confirmLabel={promote.isPending ? t('common.saving') : t('workspace.details.demoteToGuest')}
              confirmTone="primary"
              disabled={promote.isPending}
              onCancel={() => setArmed(null)}
              onConfirm={() => promote.mutate('guest')}
              errorMessage={promote.error ? humaniseApiError(promote.error) : null}
            />
          )}
          {armed === 'transfer' && (
            <ArmedConfirmBar
              message={(
                <>
                  {t('workspace.details.transferConfirmPrefix')}
                  {' '}
                  <span className="font-medium">{displayName}</span>
                  {t('workspace.details.transferConfirmSuffix')}
                </>
              )}
              confirmLabel={transfer.isPending ? t('common.saving') : t('workspace.details.transferOwnership')}
              confirmTone="destructive"
              disabled={transfer.isPending}
              onCancel={() => setArmed(null)}
              onConfirm={() => transfer.mutate()}
              errorMessage={transfer.error ? humaniseApiError(transfer.error) : null}
            />
          )}
          {armed === 'remove' && (
            <ArmedConfirmBar
              message={(
                <>
                  {t('workspace.details.removeConfirmPrefix')}
                  {' '}
                  <span className="font-medium">{displayName}</span>
                  {' '}
                  {t('workspace.details.removeConfirmSuffix')}
                </>
              )}
              confirmLabel={remove.isPending ? t('common.removing') : t('workspace.details.removeFromWorkspace')}
              confirmTone="destructive"
              disabled={remove.isPending}
              onCancel={() => setArmed(null)}
              onConfirm={() => remove.mutate()}
              errorMessage={remove.error ? humaniseApiError(remove.error) : null}
            />
          )}
        </div>
      )}
    </li>
  )
}

const MEMBER_SELECT_CLASS
  = 'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30'

function AddMemberControl({ workspaceId, candidates, onAdded }: {
  workspaceId: string
  candidates: readonly User[]
  onAdded: () => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [selectedUserId, setSelectedUserId] = useState<string>('')
  const [role, setRole] = useState<WorkspaceRole>('guest')
  const add = useMutation({
    mutationFn: () => api.addWorkspaceMember(workspaceId, { userId: selectedUserId, role }),
    onSuccess: () => {
      onAdded()
      setSelectedUserId('')
      setOpen(false)
    },
  })

  if (!open) {
    return (
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)} className="mt-2 h-8 text-xs">
        <Plus className="size-3.5" />
        {t('workspace.details.addMember')}
      </Button>
    )
  }
  return (
    <div className="mt-3 space-y-3 rounded-md border border-border bg-card p-3 shadow-[inset_0_3px_0_var(--rule)]">
      <select
        aria-label={t('workspace.details.selectUser')}
        className={MEMBER_SELECT_CLASS}
        value={selectedUserId}
        onChange={e => setSelectedUserId(e.target.value)}
      >
        <option value="">{t('workspace.details.selectUser')}</option>
        {candidates.map(user => (
          <option key={user.id} value={user.id}>
            {user.displayName}
            {user.email ? ` (${user.email})` : ''}
          </option>
        ))}
      </select>
      <select
        aria-label={t('common.role')}
        className={MEMBER_SELECT_CLASS}
        value={role}
        onChange={e => setRole(e.target.value as WorkspaceRole)}
      >
        <option value="guest">{t('workspace.details.roleGuest')}</option>
        <option value="maintainer">{t('workspace.details.roleMaintainer')}</option>
      </select>
      {add.error && <p className="text-xs text-danger-ink">{humaniseApiError(add.error)}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
        <Button size="sm" disabled={!selectedUserId || add.isPending} onClick={() => add.mutate()}>
          {add.isPending ? t('common.adding') : t('common.add')}
        </Button>
      </div>
    </div>
  )
}

function UnregisterButton({ workspaceId, canWrite, onUnregistered }: { workspaceId: string, canWrite: boolean, onUnregistered: () => void }) {
  const { t } = useTranslation()
  const [armed, setArmed] = useState(false)
  const action = useMutation({
    mutationFn: () => api.deleteWorkspace(workspaceId),
    onSuccess: onUnregistered,
  })

  if (!armed) {
    return (
      <Button variant="ghost" size="sm" disabled={!canWrite} onClick={() => setArmed(true)} className="w-full text-danger-ink hover:bg-danger-muted hover:text-danger-ink">
        <Trash2 className="size-3.5" />
        {t('workspace.details.deleteWorkspace')}
      </Button>
    )
  }
  return (
    <div className="space-y-2">
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t('workspace.details.deleteWarning')}
      </p>
      {action.error && <p className="text-xs text-danger-ink">{humaniseApiError(action.error)}</p>}
      <div className="flex gap-2">
        <Button variant="ghost" size="sm" className="flex-1" onClick={() => setArmed(false)}>{t('common.cancel')}</Button>
        <Button variant="destructive" size="sm" className="flex-1" onClick={() => action.mutate()} disabled={action.isPending}>
          {action.isPending ? t('workspace.details.deleting') : t('workspace.details.deletePermanently')}
        </Button>
      </div>
    </div>
  )
}
