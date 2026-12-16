import type { McpServerConfig, ProductManifestCreate, SourceRoleDescriptor } from '@braidhq/schema'
import type { ProvisionSummary } from '@/lib/api'
import type { TranslationKey } from '@/lib/i18n'
import type { SourceDraft as SourceDraftBase } from '@/lib/sourceDraft'
import { localize } from '@braidhq/schema'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { statusDot } from '@/components/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { api } from '@/lib/api'
import { asMcpServerId, asOntologyId, asStorageKind } from '@/lib/brands'
import { type ErrorCase, humaniseApiError } from '@/lib/errors'
import { useLocale } from '@/lib/i18n'
import { queryKeys, useOntologies, useSourceLoaders } from '@/lib/queries'
import { draftPathSegment, loaderKindLabel, nameToId, STUDIO_KNOWN_LOADER_KINDS, toSourceDescriptor } from '@/lib/sourceDraft'
import { useGithubOAuth } from '@/lib/useGithubOAuth'
import { useGoogleOAuth } from '@/lib/useGoogleOAuth'
import { cn } from '@/lib/utils'
import { subscribeWorkspaceEvents } from '@/lib/workspaceEventChannel'
import { MarkdownDescriptionField } from './MarkdownDescriptionField'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { UnknownLoaderWarning } from './UnknownLoaderWarning'

type StepKey = 'basics' | 'sources' | 'mcp' | 'advanced' | 'confirm' | 'progress'

type SourceDraft = SourceDraftBase & { uiId: string }

interface McpDraft {
  uiId: string
  id: string
  url: string
  description: string
  /* headers as raw "Key: Value" lines */
  headersText: string
}

interface CreateWorkspaceWizardProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated?: (workspaceId: string) => void
}

const STEP_ORDER: StepKey[] = ['basics', 'sources', 'mcp', 'advanced', 'confirm', 'progress']
const STEP_LABEL_KEYS: Record<StepKey, TranslationKey> = {
  basics: 'workspace.wizard.stepBasics',
  sources: 'workspace.wizard.stepSources',
  mcp: 'workspace.wizard.stepMcp',
  advanced: 'workspace.wizard.stepAdvanced',
  confirm: 'workspace.wizard.stepConfirm',
  progress: 'workspace.wizard.stepProgress',
}

export function CreateWorkspaceWizard({ open, onOpenChange, onCreated }: CreateWorkspaceWizardProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [step, setStep] = useState<StepKey>('basics')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [sources, setSources] = useState<SourceDraft[]>([])
  const [mcpServers, setMcpServers] = useState<McpDraft[]>([])
  const [ontologyId, setOntologyId] = useState('ddd')
  const ontologies = useOntologies()
  const sourceRoles = ontologies.data?.ontologies.find(o => o.ontologyId === ontologyId)?.sourceRoles ?? []
  const [storageKind, setStorageKind] = useState('kuzu')
  const [provisionResults, setProvisionResults] = useState<ProvisionSummary[]>([])
  // sourceIds whose Google OAuth flow completed in this wizard session.
  // The server stores tokens keyed by `${workspaceId}--${sourceId}`.
  // Since `workspaceId === name` (PRODUCT.md name == folder name),
  // we can run OAuth before the workspace actually exists.
  const [oauthConnectedFor, setOauthConnectedFor] = useState<Set<string>>(new Set())

  const scaffold = useMutation({
    mutationFn: () => {
      const draft = buildDraft({ name, description, sources, mcpServers, ontologyId, storageKind })
      return api.scaffoldWorkspace(name, draft)
    },
    onSuccess: (result) => {
      setProvisionResults(result.provision)
      queryClient.invalidateQueries({ queryKey: queryKeys.workspaces() })
      // Sidebar reads per-remote via `['workspaces-at', remoteId]`,
      // a different cache entry from the single-server `['workspaces']` key.
      // Without this the newly-scaffolded workspace doesn't appear until reload.
      queryClient.invalidateQueries({ queryKey: ['workspaces-at'], exact: false })
      onCreated?.(result.workspace.id)
    },
  })

  function reset() {
    setStep('basics')
    setName('')
    setDescription('')
    setSources([])
    setMcpServers([])
    setOntologyId('ddd')
    setStorageKind('kuzu')
    setProvisionResults([])
    setOauthConnectedFor(new Set())
    scaffold.reset()
  }

  function close() {
    onOpenChange(false)
    setTimeout(reset, 200)
  }

  function next() {
    const index = STEP_ORDER.indexOf(step)
    if (index < STEP_ORDER.length - 1)
      setStep(STEP_ORDER[index + 1]!)
  }
  function back() {
    const index = STEP_ORDER.indexOf(step)
    if (index > 0)
      setStep(STEP_ORDER[index - 1]!)
  }

  const canAdvance = canAdvanceFrom(step, { name, sources, mcpServers, oauthConnectedFor })

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o)
          return
        // Don't let an outside-click or Escape kill the wizard mid-flight.
        // Scaffold and provision can take minutes for gdrive sources.
        // Closing would orphan the request and lose the progress shown.
        if (scaffold.isPending)
          return
        // A finished run holds nothing worth reopening, so discard it.
        if (step === 'progress') {
          close()
          return
        }
        // Anything else is a draft the user typed, so Escape and outside-click keep it for the next open.
        // Only Cancel discards it.
        onOpenChange(false)
      }}
    >
      {/* Below sm the wizard takes the whole window, since a form this long has no room to spare for a margin. */}
      <DialogContent className="max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:content-start max-sm:rounded-none max-sm:border-0 sm:max-w-[720px]">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle>{t('workspace.wizard.createTitle')}</DialogTitle>
          <DialogDescription>
            {t('workspace.wizard.createDescription')}
          </DialogDescription>
        </DialogHeader>

        <StepIndicator step={step} />

        <div className="min-h-[280px]">
          {step === 'basics' && (
            <BasicsStep
              name={name}
              description={description}
              onName={setName}
              onDescription={setDescription}
            />
          )}
          {step === 'sources' && (
            <SourcesStep
              workspaceName={name}
              roles={sourceRoles}
              sources={sources}
              oauthConnectedFor={oauthConnectedFor}
              onChange={setSources}
              onOauthConnected={(sourceId) => {
                setOauthConnectedFor((prev) => {
                  const next = new Set(prev)
                  next.add(sourceId)
                  return next
                })
              }}
            />
          )}
          {step === 'mcp' && (
            <McpStep servers={mcpServers} onChange={setMcpServers} />
          )}
          {step === 'advanced' && (
            <AdvancedStep
              ontologyId={ontologyId}
              storageKind={storageKind}
              onOntologyId={setOntologyId}
              onStorageKind={setStorageKind}
            />
          )}
          {step === 'confirm' && (
            <ConfirmStep
              roles={sourceRoles}
              name={name}
              description={description}
              sources={sources}
              mcpServers={mcpServers}
              ontologyId={ontologyId}
              storageKind={storageKind}
            />
          )}
          {step === 'progress' && (
            <ProgressStep
              workspaceName={name}
              status={scaffold.status}
              error={scaffold.error}
              provision={provisionResults}
              expectedSources={sources
                .filter(s => s.loaderKind !== '')
                .map(s => ({ id: nameToId(s.name), name: s.name, loaderKind: s.loaderKind }))}
              onClose={close}
            />
          )}
        </div>

        {step !== 'progress' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <Button
              variant="ghost"
              size="sm"
              onClick={back}
              disabled={STEP_ORDER.indexOf(step) === 0}
            >
              <ChevronLeft />
              {t('common.back')}
            </Button>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={close}>{t('common.cancel')}</Button>
              {step === 'confirm'
                ? (
                    <Button
                      size="sm"
                      disabled={!canAdvance || scaffold.isPending}
                      onClick={() => {
                        setStep('progress')
                        scaffold.mutate()
                      }}
                    >
                      {t('common.create')}
                    </Button>
                  )
                : (
                    <Button size="sm" disabled={!canAdvance} onClick={next}>
                      {t('common.next')}
                      <ChevronRight />
                    </Button>
                  )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function StepIndicator({ step }: { step: StepKey }) {
  const { t } = useTranslation()
  const current = STEP_ORDER.indexOf(step)
  return (
    // Stations on a line: passed ones filled in ink, the current one ringed, the rest waiting.
    // Below sm only the current station keeps its name, so five labels never crush to one character a line.
    <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-border pb-3 text-xs font-semibold">
      {STEP_ORDER.slice(0, -1).map((key, index) => {
        const active = index === current
        const done = index < current
        return (
          <li key={key} aria-current={active ? 'step' : undefined} className="flex items-center gap-1.5 whitespace-nowrap">
            <span
              className={cn(
                'flex size-5 items-center justify-center rounded-full border text-2xs',
                done
                  ? 'border-primary bg-primary text-primary-foreground'
                  : active
                    ? 'border-rule text-foreground shadow-[inset_0_0_0_1px_var(--rule)]'
                    : 'border-border text-muted-foreground',
              )}
            >
              {index + 1}
            </span>
            <span className={cn(active ? 'text-foreground' : 'hidden text-muted-foreground sm:inline')}>{t(STEP_LABEL_KEYS[key])}</span>
            {index < STEP_ORDER.length - 2 && <span aria-hidden className="h-px w-3 bg-border" />}
          </li>
        )
      })}
    </ol>
  )
}

const WORKSPACE_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/

// One label style for every field in the wizard, matched to the settings forms.
const FIELD_LABEL = 'block text-xs font-medium text-foreground'

// Matched to `Input`, so a select beside a text field reads as the same kind of control.
const SELECT_CLASS
  = 'h-9 rounded-md border border-input bg-transparent px-3 text-sm text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30'

function BasicsStep({ name, description, onName, onDescription }: {
  name: string
  description: string
  onName: (v: string) => void
  onDescription: (v: string) => void
}) {
  const { t } = useTranslation()
  const invalid = name.length > 0 && !WORKSPACE_NAME_PATTERN.test(name)
  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <label htmlFor="ws-name" className={FIELD_LABEL}>{t('workspace.wizard.nameLabel')}</label>
        <Input
          id="ws-name"
          autoFocus
          placeholder={t('workspace.wizard.namePlaceholder')}
          value={name}
          aria-invalid={invalid || undefined}
          onChange={e => onName(e.target.value)}
        />
        <p className="text-xs leading-relaxed text-muted-foreground">{t('workspace.wizard.nameHint')}</p>
        <code className="block truncate rounded-md bg-muted px-2 py-1 font-mono text-2xs text-muted-foreground">
          {t('workspace.wizard.workspacesRootPlaceholder')}
          /
          {name || t('workspace.wizard.namePathPlaceholder')}
        </code>
        {invalid && (
          <p role="alert" className="text-xs text-danger-ink">{t('workspace.wizard.nameInvalid')}</p>
        )}
      </div>
      <MarkdownDescriptionField
        id="ws-desc"
        value={description}
        onChange={onDescription}
        label={t('workspace.descriptionLabel')}
        helperText={t('workspace.descriptionHint')}
        placeholder={t('workspace.aboutPlaceholder')}
      />
    </div>
  )
}

function SourcesStep({ workspaceName, roles, sources, oauthConnectedFor, onChange, onOauthConnected }: {
  workspaceName: string
  roles: readonly SourceRoleDescriptor[]
  sources: SourceDraft[]
  oauthConnectedFor: ReadonlySet<string>
  onChange: (sources: SourceDraft[]) => void
  onOauthConnected: (sourceId: string) => void
}) {
  const { t } = useTranslation()
  const { locale } = useLocale()
  function add(role: SourceRoleDescriptor) {
    onChange([...sources, defaultSourceDraft(role)])
  }
  function update(uiId: string, patch: Partial<SourceDraft>) {
    onChange(sources.map(s => (s.uiId === uiId ? { ...s, ...patch } : s)))
  }
  function remove(uiId: string) {
    onChange(sources.filter(s => s.uiId !== uiId))
  }
  // A role is a content word, so it is shown as the ontology labels it rather than by its id.
  function roleLabelFor(roleId: string): string {
    const descriptor = roles.find(role => role.id === roleId)
    return descriptor ? localize(descriptor.label, locale) : roleId
  }

  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t('workspace.wizard.sourcesDescriptionPrefix')}
        {' '}
        <code className="rounded bg-muted px-1">manual</code>
        {' '}
        {t('workspace.wizard.sourcesDescriptionSuffix')}
      </p>
      <div className="space-y-2">
        {sources.map(source => (
          <SourceRow
            key={source.uiId}
            workspaceName={workspaceName}
            draft={source}
            roleLabel={roleLabelFor(source.role)}
            oauthConnected={oauthConnectedFor.has(nameToId(source.name))}
            onUpdate={patch => update(source.uiId, patch)}
            onRemove={() => remove(source.uiId)}
            onOauthConnected={onOauthConnected}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {roles.map(role => (
          <Button key={role.id} variant="ghost" size="sm" onClick={() => add(role)}>
            <Plus />
            {t('workspace.wizard.sourceRoleButton', { label: localize(role.label, locale) })}
          </Button>
        ))}
      </div>
    </div>
  )
}

function SourceRow({ workspaceName, draft, roleLabel, oauthConnected, onUpdate, onRemove, onOauthConnected }: {
  workspaceName: string
  draft: SourceDraft
  roleLabel: string
  oauthConnected: boolean
  onUpdate: (patch: Partial<SourceDraft>) => void
  onRemove: () => void
  onOauthConnected: (sourceId: string) => void
}) {
  const { t } = useTranslation()
  const id = nameToId(draft.name)
  const targetPath = `./${draftPathSegment(draft)}/${id || t('workspace.wizard.namePathPlaceholder')}`
  return (
    <div className="space-y-3 rounded-md border border-border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="text-2xs text-muted-foreground">{roleLabel}</Badge>
        <Input
          aria-label={t('common.name')}
          placeholder={t('workspace.wizard.sourceNamePlaceholder', { role: draft.role })}
          value={draft.name}
          onChange={e => onUpdate({ name: e.target.value })}
          className="min-w-40 flex-1"
        />
        <LoaderSelect value={draft.loaderKind} onChange={k => onUpdate({ loaderKind: k })} />
        <Button
          variant="ghost"
          size="icon"
          className="text-danger-ink hover:bg-danger-muted hover:text-danger-ink"
          title={t('common.remove')}
          aria-label={t('common.remove')}
          onClick={onRemove}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>

      <p className="font-mono text-2xs text-muted-foreground">{targetPath}</p>

      <MarkdownDescriptionField
        id={`src-desc-${draft.uiId}`}
        value={draft.description}
        onChange={next => onUpdate({ description: next })}
        label={t('workspace.wizard.sourceDescriptionLabel')}
        placeholder={t('workspace.wizard.sourceDescriptionPlaceholder')}
        helperText={t('workspace.wizard.sourceDescriptionHint')}
        rows={2}
      />

      <div className="space-y-2">
        {draft.loaderKind === 'git' && (
          <div className="flex flex-wrap gap-2">
            <Input
              placeholder="https://github.com/org/repo.git"
              value={draft.gitUrl}
              onChange={e => onUpdate({ gitUrl: e.target.value })}
              className="min-w-48 flex-1"
            />
            <Input
              placeholder={t('workspace.wizard.gitBranchPlaceholder')}
              value={draft.gitBranch}
              onChange={e => onUpdate({ gitBranch: e.target.value })}
              className="w-28"
            />
          </div>
        )}
        {draft.loaderKind === 'gdrive' && (
          <>
            <Input
              placeholder={t('workspace.wizard.googleDriveFolderPlaceholder')}
              value={draft.gdriveFolderId}
              onChange={e => onUpdate({ gdriveFolderId: e.target.value })}
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Input
                placeholder={t('workspace.wizard.googleDriveIncludePlaceholder')}
                value={draft.gdriveInclude}
                onChange={e => onUpdate({ gdriveInclude: e.target.value })}
              />
              <Input
                placeholder={t('workspace.wizard.googleDriveExcludePlaceholder')}
                value={draft.gdriveExclude}
                onChange={e => onUpdate({ gdriveExclude: e.target.value })}
              />
            </div>
            <GdriveOauthBlock
              workspaceName={workspaceName}
              sourceName={draft.name}
              connected={oauthConnected}
              onConnected={onOauthConnected}
            />
          </>
        )}
        {draft.loaderKind === 'github' && (
          <GithubOauthBlock
            workspaceName={workspaceName}
            sourceName={draft.name}
            connected={oauthConnected}
            onConnected={onOauthConnected}
          />
        )}
        {draft.loaderKind !== '' && !STUDIO_KNOWN_LOADER_KINDS.has(draft.loaderKind) && (
          <UnknownLoaderWarning
            kind={draft.loaderKind}
            hint={(
              <>
                {t('workspace.wizard.unknownLoaderHintBefore')}
                {' '}
                <code className="rounded bg-muted px-1 font-mono">manual</code>
                {' '}
                {t('workspace.wizard.unknownLoaderHintMiddle')}
                {' '}
                <code className="rounded bg-muted px-1 font-mono">{draft.loaderKind}</code>
                {' '}
                {t('workspace.wizard.unknownLoaderHintAfter')}
              </>
            )}
          />
        )}
      </div>
    </div>
  )
}

/**
 * Loader dropdown for the wizard.
 * Reads the server's `/source-loaders` list, so any newly-registered plugin appears here without a Studio code change.
 * The `manual` option is always offered first, because it is not backed by a plugin.
 * It just tells the workspace the source has no auto-sync.
 */
function LoaderSelect({ value, onChange }: { value: string, onChange: (kind: string) => void }) {
  const { t } = useTranslation()
  const { data } = useSourceLoaders()
  return (
    <select
      value={value}
      onChange={e => onChange(e.target.value)}
      aria-label={t('workspace.wizard.loaderLabel')}
      className={SELECT_CLASS}
    >
      <option value="">{loaderKindLabel('', t)}</option>
      {(data?.loaders ?? []).map(loader => (
        <option key={loader.kind} value={loader.kind}>{loaderKindLabel(loader.kind, t)}</option>
      ))}
    </select>
  )
}

function GdriveOauthBlock({ workspaceName, sourceName, connected, onConnected }: {
  workspaceName: string
  sourceName: string
  connected: boolean
  onConnected: (sourceId: string) => void
}) {
  const { t } = useTranslation()
  // Token storage key is `${workspaceId}--${sourceId}`.
  // Workspace id is the typed name, the PRODUCT.md name, source id is derived from the source name.
  // Both come from the wizard's current state, so we authorise before scaffold.
  const workspaceId = workspaceName.trim()
  const sourceId = nameToId(sourceName)
  const canStart = workspaceId.length > 0 && sourceId.length > 0

  const startOauth = useGoogleOAuth(workspaceId, sourceId, { onConnected })

  return (
    <div className="rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            {/* Connected has succeeded, and anything short of it waits on the reader to authorise. */}
            {canStart && <span aria-hidden className={cn('size-2 shrink-0 rounded-full', statusDot(connected ? 'completed' : 'sourceChanged'))} />}
            {t('workspace.wizard.googleAccount')}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {!canStart
              ? t('workspace.wizard.googleAccountSetNames')
              : connected
                ? t('workspace.wizard.googleAccountConnected', { workspaceId, sourceId })
                : t('workspace.wizard.googleAccountAuthorise')}
          </p>
        </div>
        <Button
          size="sm"
          variant={connected ? 'outline' : 'default'}
          disabled={!canStart || startOauth.isPending}
          onClick={() => startOauth.mutate()}
        >
          {startOauth.isPending ? t('workspace.wizard.opening') : connected ? t('workspace.wizard.reconnect') : t('workspace.wizard.connectGoogle')}
        </Button>
      </div>
      {startOauth.error && (
        <p className="mt-2 text-xs text-danger-ink">{humaniseApiError(startOauth.error)}</p>
      )}
    </div>
  )
}

function GithubOauthBlock({ workspaceName, sourceName, connected, onConnected }: {
  workspaceName: string
  sourceName: string
  connected: boolean
  onConnected: (sourceId: string) => void
}) {
  const { t } = useTranslation()
  // Same pre-scaffold token stashing as gdrive, the key is `${workspaceId}--${sourceId}`, both from the wizard state.
  const workspaceId = workspaceName.trim()
  const sourceId = nameToId(sourceName)
  const canStart = workspaceId.length > 0 && sourceId.length > 0

  const startOauth = useGithubOAuth(workspaceId, sourceId, { onConnected })

  return (
    <div className="rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            {/* Connected has succeeded, and anything short of it waits on the reader to authorise. */}
            {canStart && <span aria-hidden className={cn('size-2 shrink-0 rounded-full', statusDot(connected ? 'completed' : 'sourceChanged'))} />}
            {t('workspace.wizard.githubAccount')}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {!canStart
              ? t('workspace.wizard.githubAccountSetNames')
              : connected
                ? t('workspace.wizard.githubAccountConnected', { workspaceId, sourceId })
                : t('workspace.wizard.githubAccountAuthorise')}
          </p>
        </div>
        <Button
          size="sm"
          variant={connected ? 'outline' : 'default'}
          disabled={!canStart || startOauth.isPending}
          onClick={() => startOauth.mutate()}
        >
          {startOauth.isPending ? t('workspace.wizard.opening') : connected ? t('workspace.wizard.reconnect') : t('workspace.wizard.connectGithub')}
        </Button>
      </div>
      {startOauth.error && (
        <p className="mt-2 text-xs text-danger-ink">{humaniseApiError(startOauth.error)}</p>
      )}
    </div>
  )
}

function McpStep({ servers, onChange }: {
  servers: McpDraft[]
  onChange: (servers: McpDraft[]) => void
}) {
  const { t } = useTranslation()
  function add() {
    onChange([...servers, { uiId: crypto.randomUUID(), id: '', url: '', description: '', headersText: '' }])
  }
  function update(uiId: string, patch: Partial<McpDraft>) {
    onChange(servers.map(s => (s.uiId === uiId ? { ...s, ...patch } : s)))
  }
  function remove(uiId: string) {
    onChange(servers.filter(s => s.uiId !== uiId))
  }

  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t('workspace.wizard.mcpDescriptionPrefix')}
        {' '}
        <code className="rounded bg-muted px-1">
          $
          {'{ENV_VAR}'}
        </code>
        {' '}
        {t('workspace.wizard.mcpDescriptionSuffix')}
      </p>
      <div className="space-y-2">
        {servers.map(server => (
          <div key={server.uiId} className="space-y-3 rounded-md border border-border bg-card p-3">
            <div className="flex flex-wrap gap-2">
              <Input
                placeholder={t('workspace.wizard.mcpServerIdPlaceholder')}
                value={server.id}
                aria-label={t('workspace.wizard.mcpServerIdPlaceholder')}
                onChange={e => update(server.uiId, { id: e.target.value })}
                className="w-56 grow sm:grow-0"
              />
              <Input
                placeholder="https://example.com/mcp"
                value={server.url}
                aria-label="URL"
                onChange={e => update(server.uiId, { url: e.target.value })}
                className="min-w-48 flex-1"
              />
              <Button
                variant="ghost"
                size="icon"
                className="text-danger-ink hover:bg-danger-muted hover:text-danger-ink"
                title={t('common.remove')}
                aria-label={t('common.remove')}
                onClick={() => remove(server.uiId)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
            <MarkdownDescriptionField
              id={`mcp-desc-${server.uiId}`}
              value={server.description}
              onChange={next => update(server.uiId, { description: next })}
              label={t('workspace.wizard.mcpDescriptionLabel')}
              placeholder={t('workspace.wizard.mcpDescriptionPlaceholder')}
              helperText={t('workspace.wizard.sourceDescriptionHint')}
              rows={2}
            />
            <textarea
              // eslint-disable-next-line no-template-curly-in-string
              placeholder={'Authorization: Bearer ${LINEAR_TOKEN}\nX-Workspace-Id: ${WORKSPACE_ID}'}
              value={server.headersText}
              onChange={e => update(server.uiId, { headersText: e.target.value })}
              rows={2}
              aria-label={t('workspace.wizard.mcpHeadersLabel')}
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
            />
          </div>
        ))}
      </div>
      <Button variant="ghost" size="sm" onClick={add}>
        <Plus />
        {t('workspace.wizard.addMcpServer')}
      </Button>
    </div>
  )
}

function AdvancedStep({ ontologyId, storageKind, onOntologyId, onStorageKind }: {
  ontologyId: string
  storageKind: string
  onOntologyId: (v: string) => void
  onStorageKind: (v: string) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-5">
      <p className="text-xs leading-relaxed text-muted-foreground">{t('workspace.wizard.advancedDescription')}</p>
      <div className="space-y-1.5">
        <label htmlFor="ws-ontology" className={FIELD_LABEL}>{t('workspace.wizard.ontologyLabel')}</label>
        <Input id="ws-ontology" value={ontologyId} onChange={e => onOntologyId(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="ws-storage" className={FIELD_LABEL}>{t('workspace.wizard.storageKindLabel')}</label>
        <Input id="ws-storage" value={storageKind} onChange={e => onStorageKind(e.target.value)} />
      </div>
    </div>
  )
}

const REVIEW_TITLE = 'text-xs font-medium text-muted-foreground'

function ConfirmStep({ roles, name, description, sources, mcpServers, ontologyId, storageKind }: {
  roles: readonly SourceRoleDescriptor[]
  name: string
  description: string
  sources: SourceDraft[]
  mcpServers: McpDraft[]
  ontologyId: string
  storageKind: string
}) {
  const { t } = useTranslation()
  const { locale } = useLocale()
  const roleLabelFor = (roleId: string): string => {
    const descriptor = roles.find(role => role.id === roleId)
    return descriptor ? localize(descriptor.label, locale) : roleId
  }
  return (
    <div className="space-y-5 text-xs">
      {/* Label above value, the same pairing the forms use, so the review reads as the steps did. */}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
        <ReviewField label={t('common.name')} value={name} mono />
        <ReviewField label={t('workspace.wizard.folderLabel')} value={`${t('workspace.wizard.workspacesRootPlaceholder')}/${name}`} mono />
        <ReviewField label={t('workspace.wizard.ontologyLabel')} value={ontologyId} mono />
        <ReviewField label={t('workspace.wizard.storageLabel')} value={storageKind} mono />
        {description && <div className="sm:col-span-2"><ReviewField label={t('common.description')} value={description} /></div>}
      </dl>
      <section className="space-y-2">
        <h3 className={REVIEW_TITLE}>{t('workspace.wizard.sourcesTitle')}</h3>
        {sources.length === 0
          ? <p className="text-muted-foreground">{t('workspace.wizard.sourcesEmpty')}</p>
          : (
              <ul className="overflow-hidden rounded-md border border-border bg-card">
                {sources.map(source => (
                  <li key={source.uiId} className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 last:border-b-0">
                    <Badge variant="outline" className="text-2xs text-muted-foreground">{roleLabelFor(source.role)}</Badge>
                    <span className="min-w-0 break-all font-semibold">{source.name}</span>
                    <span className="ml-auto text-2xs text-muted-foreground">{loaderKindLabel(source.loaderKind, t)}</span>
                  </li>
                ))}
              </ul>
            )}
      </section>
      <section className="space-y-2">
        <h3 className={REVIEW_TITLE}>{t('workspace.wizard.mcpServersTitle')}</h3>
        {mcpServers.length === 0
          ? <p className="text-muted-foreground">{t('workspace.wizard.mcpEmpty')}</p>
          : (
              <ul className="overflow-hidden rounded-md border border-border bg-card">
                {mcpServers.map(server => (
                  <li key={server.uiId} className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 font-mono last:border-b-0">
                    <span className="font-semibold">{server.id}</span>
                    <span className="min-w-0 break-all text-muted-foreground">{server.url}</span>
                  </li>
                ))}
              </ul>
            )}
      </section>
    </div>
  )
}

function ReviewField({ label, value, mono }: { label: string, value: string, mono?: boolean }) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className={REVIEW_TITLE}>{label}</dt>
      <dd className={cn('break-all text-foreground', mono && 'font-mono')}>{value}</dd>
    </div>
  )
}

interface ExpectedSource {
  id: string
  name: string
  loaderKind: SourceDraft['loaderKind']
}

function ProgressStep({ workspaceName, status, error, provision, expectedSources, onClose }: {
  workspaceName: string
  status: 'idle' | 'pending' | 'success' | 'error'
  error: unknown
  provision: ProvisionSummary[]
  expectedSources: readonly ExpectedSource[]
  onClose: () => void
  /** Returns to the review step after a failure, keeping what was entered. */
}) {
  const { t } = useTranslation()
  const errorCases: readonly ErrorCase[] = [
    {
      match: e => e.status === 400 && e.message.includes('already exists'),
      message: t('workspace.wizard.nameConflict'),
    },
  ]
  // Live per-source progress via SSE.
  // The workspace is not in the registry yet when we open this stream.
  // `source.synced` events flow off the event bus by string key,
  // so the wizard's typed name catches every event provisionAll fires.
  const [syncedIds, setSyncedIds] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (status !== 'pending' || !workspaceName)
      return
    return subscribeWorkspaceEvents(workspaceName, {
      'source.synced': (event) => {
        try {
          const data = JSON.parse(event.data) as { sourceId?: string }
          if (data.sourceId)
            setSyncedIds(prev => new Set(prev).add(data.sourceId!))
        }
        catch {}
      },
    })
  }, [status, workspaceName])

  if (status === 'pending') {
    return (
      <div className="space-y-3 py-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <div className="size-4 shrink-0 animate-spin rounded-full border-2 border-info border-t-transparent motion-reduce:animate-none" />
          {t('workspace.wizard.creatingWorkspace')}
          {expectedSources.length > 0 && t('workspace.wizard.provisioningSources', { count: expectedSources.length })}
          …
        </div>
        {expectedSources.length > 0 && (
          <ul className="space-y-1.5 rounded-md border border-border bg-card p-3 text-xs">
            {expectedSources.map(s => (
              <li key={s.id} className="flex items-center gap-2">
                {syncedIds.has(s.id)
                  ? <span aria-hidden className={cn('size-2 rounded-full', statusDot('completed'))} />
                  : <span aria-hidden className={cn('size-2 animate-pulse rounded-full motion-reduce:animate-none', statusDot('running'))} />}
                <span className={syncedIds.has(s.id) ? 'text-foreground' : 'text-muted-foreground'}>{s.name}</span>
                <span className="text-muted-foreground">{loaderKindLabel(s.loaderKind, t)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          {t('workspace.wizard.progressWarning')}
        </p>
      </div>
    )
  }
  if (status === 'error') {
    return (
      <div className="space-y-3 py-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-danger-ink">
          <span aria-hidden className={cn('size-2 rounded-full', statusDot('failed'))} />
          {t('workspace.wizard.creationFailed')}
        </p>
        <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-danger-border bg-danger-muted p-3 text-xs text-danger-ink">{humaniseApiError(error, errorCases)}</pre>
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>{t('common.close')}</Button>
        </div>
      </div>
    )
  }
  if (status === 'success') {
    return (
      <div className="space-y-3 py-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-success-ink">
          <span aria-hidden className={cn('size-2 rounded-full', statusDot('completed'))} />
          {t('workspace.wizard.creationSucceeded')}
        </p>
        {provision.length > 0 && (
          <ul className="space-y-1 text-xs">
            {provision.map(entry => (
              <li key={entry.sourceId} className="flex items-center gap-2">
                <span aria-hidden className={cn('size-2 rounded-full', statusDot('completed'))} />
                <span className="font-mono">{entry.sourceId}</span>
                <span className="text-muted-foreground">{t('workspace.wizard.provisionedLabel')}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex justify-end">
          <Button size="sm" onClick={onClose}>{t('common.done')}</Button>
        </div>
      </div>
    )
  }
  return null
}

function canAdvanceFrom(
  step: StepKey,
  state: { name: string, sources: SourceDraft[], mcpServers: McpDraft[], oauthConnectedFor: ReadonlySet<string> },
): boolean {
  if (step === 'basics')
    return WORKSPACE_NAME_PATTERN.test(state.name)
  if (step === 'sources') {
    return state.sources.every((source) => {
      if (source.name.trim().length === 0)
        return false
      if (source.loaderKind === 'gdrive') {
        if (source.gdriveFolderId.trim().length === 0)
          return false
        // OAuth is mandatory for gdrive.
        // Otherwise provisionAll fails server-side with "not connected",
        // and the user gets an opaque error after the remaining steps.
        if (!state.oauthConnectedFor.has(nameToId(source.name)))
          return false
      }
      if (source.loaderKind === 'git' && source.gitUrl.trim().length === 0)
        return false
      // GitHub reads issues over the API, so it needs a connected token before scaffold, else sync fails opaquely.
      if (source.loaderKind === 'github' && !state.oauthConnectedFor.has(nameToId(source.name)))
        return false
      return true
    })
  }
  if (step === 'mcp')
    return state.mcpServers.every(server => server.id.trim().length > 0 && /^https?:\/\//.test(server.url))
  return true
}

function defaultSourceDraft(role: SourceRoleDescriptor): SourceDraft {
  return {
    uiId: crypto.randomUUID(),
    role: role.id,
    pathSegment: role.pathSegment ?? role.id,
    name: '',
    description: '',
    loaderKind: '',
    gitUrl: '',
    gitBranch: 'master',
    gdriveFolderId: '',
    gdriveInclude: '',
    gdriveExclude: '',
    githubOwner: '',
    githubRepo: '',
    githubState: 'all',
    githubLabels: '',
    githubIncludeComments: true,
    mcpUrl: '',
    mcpAuthorization: '',
    mcpTool: '',
  }
}

function buildDraft(input: {
  name: string
  description: string
  sources: SourceDraft[]
  mcpServers: McpDraft[]
  ontologyId: string
  storageKind: string
}): ProductManifestCreate {
  const sources = input.sources.map(toSourceDescriptor)
  const mcpServers = input.mcpServers.map(toMcpServerConfig)
  return {
    name: input.name,
    ...(input.description ? { description: input.description } : {}),
    ontologyId: asOntologyId(input.ontologyId),
    sources,
    mcpServers,
    storage: { kind: asStorageKind(input.storageKind), config: {} },
  }
}

function toMcpServerConfig(draft: McpDraft): McpServerConfig {
  const headers: Record<string, string> = {}
  for (const line of draft.headersText.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed)
      continue
    const colon = trimmed.indexOf(':')
    if (colon === -1)
      continue
    headers[trimmed.slice(0, colon).trim()] = trimmed.slice(colon + 1).trim()
  }
  return {
    id: asMcpServerId(draft.id),
    transport: 'streamable-http',
    url: draft.url,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    ...(draft.description ? { description: draft.description } : {}),
  }
}
