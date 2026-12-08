import type { SkillManifest, Workspace } from '@braidhq/schema'
import type { Sparkles } from 'lucide-react'
import type { Surface } from './CommandPalette'
import { Boxes, ChevronsUpDown, FileText, GitGraph, Globe, Inbox, Laptop, Loader2, LogIn, MessageCircleQuestion, Network, PanelLeftClose, PanelLeftOpen, Plus, Settings } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSurfaceReach } from '@/lib/landingSurface'
import { usePendingClarification, usePendingProposals, useRuns, useSkills } from '@/lib/queries'
import { setActiveRemoteId, useActiveRemoteId } from '@/lib/remotes'
import { startSignIn } from '@/lib/signIn'
import { readStored, STORAGE_KEYS, writeStored } from '@/lib/storage'
import { type RemoteSummary, type RemoteWorkspacesResult, useAllRemoteWorkspaces } from '@/lib/useRemoteWorkspaces'
import { useRunningSkills } from '@/lib/useRun'
import { cn } from '@/lib/utils'
import { BraidLogo } from './icons/BraidLogo'
import { ListRow } from './ListRow'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { WorkspaceSwatch, WorkspaceSwatchWithPending } from './WorkspaceSwatch'

// Server-stripe palette mirrors the workspace swatch palette, but with a stronger left-edge bar tone,
// so it reads as identity even at 2-3px.
// Local always uses the muted token, so the embedded sidecar never competes with named remotes for attention.
// Identity hues skip yellow, which the signal colour owns.
const REMOTE_STRIPE_PALETTE = [
  'bg-sky-500',
  'bg-emerald-500',
  'bg-teal-500',
  'bg-rose-500',
  'bg-violet-500',
  'bg-fuchsia-500',
] as const

function remoteStripeClass(remote: RemoteSummary): string {
  if (remote.isLocal)
    return 'bg-sidebar-foreground/30'
  let h = 0
  for (let i = 0; i < remote.id.length; i++)
    h = (h * 31 + remote.id.charCodeAt(i)) >>> 0
  return REMOTE_STRIPE_PALETTE[h % REMOTE_STRIPE_PALETTE.length]!
}

function readStoredCollapsed(): boolean {
  return readStored(STORAGE_KEYS.sidebarCollapsed) === 'true'
}

function writeStoredCollapsed(collapsed: boolean): void {
  writeStored(STORAGE_KEYS.sidebarCollapsed, String(collapsed))
}

interface SidebarProps {
  workspaces: Workspace[]
  activeWorkspaceId: string | null
  activeSurface: Surface | null
  onSelect: (id: string) => void
  onOpenDetails: (id: string) => void
  onGoHome: () => void
  onSelectSurface: (next: Surface) => void
  /** Opens the add-workspace wizard, which App owns so a resize that reshapes the rail cannot unmount it. */
  onAddWorkspace: () => void
  /**
   * `auto` follows the reader's own toggle.
   * `collapsed` holds the icon rail on a narrow window, and `expanded` fills the drawer on a compact one,
   * where the toggle is hidden because the width decides.
   */
  layout?: 'auto' | 'collapsed' | 'expanded'
}

export function Sidebar({
  activeWorkspaceId,
  activeSurface,
  onSelect,
  onOpenDetails,
  onGoHome,
  onSelectSurface,
  onAddWorkspace,
  layout = 'auto',
}: SidebarProps) {
  const { t } = useTranslation()
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [storedCollapsed, setCollapsedState] = useState<boolean>(readStoredCollapsed)
  const collapsed = layout === 'auto' ? storedCollapsed : layout === 'collapsed'
  const forced = layout !== 'auto'
  const activeRemoteId = useActiveRemoteId()
  const remoteResults = useAllRemoteWorkspaces()

  function setCollapsed(next: boolean): void {
    writeStoredCollapsed(next)
    setCollapsedState(next)
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault()
        setCollapsed(!storedCollapsed)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [storedCollapsed])

  function selectWorkspace(remote: RemoteSummary, workspaceId: string): void {
    if (remote.id !== activeRemoteId)
      setActiveRemoteId(remote.id)
    setSwitcherOpen(false)
    onSelect(workspaceId)
  }

  function openAddWorkspace(remote: RemoteSummary): void {
    if (remote.id !== activeRemoteId)
      setActiveRemoteId(remote.id)
    setSwitcherOpen(false)
    onAddWorkspace()
  }

  function openDetails(workspaceId: string): void {
    setSwitcherOpen(false)
    onOpenDetails(workspaceId)
  }

  function startRemoteSignIn(remote: RemoteSummary): void {
    if (typeof window === 'undefined')
      return
    void startSignIn(remote.url, remote.id)
  }

  // The rail is a full navy field, the way a station's signage band is.
  // The workspace list moved into a switcher at the top, so the rail reads as this workspace's line,
  // and every workspace on every server is one click away rather than a second list competing with it.
  return (
    <aside
      data-slot="sidebar"
      className={cn(
        'flex shrink-0 flex-col bg-sidebar text-sidebar-foreground',
        layout === 'expanded' ? 'h-full w-full' : collapsed ? 'w-14' : 'w-60',
      )}
    >
      {/* A rail the width decides has no toggle to offer, and a wordmark crammed into 56px reads as noise, so the row is left out. */}
      {!(forced && collapsed) && (
        <div className={cn('flex h-13 shrink-0 items-center', collapsed ? 'justify-center px-2' : 'justify-between pl-4 pr-3')}>
          {/* When the width decides the rail's shape, its own toggle would do nothing, so it is not offered. */}
          {collapsed
            ? (forced
                ? <BraidLogo className="h-4 w-auto max-w-9 shrink-0 text-sidebar-accent-foreground" />
                : (
                    <SidebarIconButton onClick={() => setCollapsed(false)} title={t('shell.sidebar.expandTooltip')}>
                      <PanelLeftOpen className="size-4" />
                    </SidebarIconButton>
                  ))
            : (
                <>
                  <BraidLogo className="h-5 w-auto shrink-0 text-sidebar-accent-foreground" />
                  {!forced && (
                    <SidebarIconButton onClick={() => setCollapsed(true)} title={t('shell.sidebar.collapseTooltip')}>
                      <PanelLeftClose className="size-4" />
                    </SidebarIconButton>
                  )}
                </>
              )}
        </div>
      )}

      <div className={cn('shrink-0 pb-3', collapsed ? 'px-2' : 'px-2.5')}>
        <Popover open={switcherOpen} onOpenChange={setSwitcherOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              title={t('shell.sidebar.switchWorkspace')}
              aria-label={t('shell.sidebar.switchWorkspace')}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-md bg-sidebar-accent py-2 text-sm font-semibold text-sidebar-accent-foreground transition-colors hover:bg-sidebar-border',
                collapsed ? 'justify-center px-0' : 'px-2.5',
              )}
            >
              {activeWorkspaceId
                ? <WorkspaceSwatch workspaceId={activeWorkspaceId} size="sm" />
                : <Plus className="size-4" />}
              {!collapsed && (
                <>
                  <span className="min-w-0 flex-1 truncate text-left">{activeWorkspaceId ?? t('shell.sidebar.openWorkspace')}</span>
                  <ChevronsUpDown className="size-3.5 shrink-0 text-sidebar-foreground" />
                </>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent
            side={collapsed ? 'right' : 'bottom'}
            data-slot="sidebar"
            className="max-h-[70vh] w-64 overflow-y-auto scrollbar-thin border-sidebar-border bg-sidebar px-2 pb-2 pt-1 text-sidebar-foreground"
            // Opens on the workspace you are in rather than the first control, the create button,
            // whose tooltip would cover the list and take the first Esc.
            onOpenAutoFocus={(event) => {
              const content = event.currentTarget
              if (!(content instanceof HTMLElement))
                return
              const row = content.querySelector<HTMLElement>('[data-slot="list-row"][aria-current="true"]')
                ?? content.querySelector<HTMLElement>('[data-slot="list-row"]')
              if (!row)
                return
              event.preventDefault()
              row.focus()
            }}
          >
            {remoteResults.map(result => (
              <RemoteSection
                key={result.remote.id}
                result={result}
                showStripe={remoteResults.length > 1}
                collapsed={false}
                activeWorkspaceId={activeWorkspaceId}
                activeRemoteId={activeRemoteId}
                onSelectWorkspace={selectWorkspace}
                onOpenDetails={openDetails}
                onOpenAdd={openAddWorkspace}
                onSignIn={startRemoteSignIn}
              />
            ))}
          </PopoverContent>
        </Popover>
      </div>

      {activeWorkspaceId && (
        <HereSection
          workspaceId={activeWorkspaceId}
          activeSurface={activeSurface}
          collapsed={collapsed}
          onGoHome={onGoHome}
          onSelectSurface={onSelectSurface}
        />
      )}

      <div className="min-h-0 flex-1" />

      <AccountSection
        activeSurface={activeSurface}
        collapsed={collapsed}
        onSelectSurface={onSelectSurface}
      />
    </aside>
  )
}

function RemoteSection({
  result,
  showStripe,
  collapsed,
  activeWorkspaceId,
  activeRemoteId,
  onSelectWorkspace,
  onOpenDetails,
  onOpenAdd,
  onSignIn,
}: {
  result: RemoteWorkspacesResult
  showStripe: boolean
  collapsed: boolean
  activeWorkspaceId: string | null
  activeRemoteId: string
  onSelectWorkspace: (remote: RemoteSummary, workspaceId: string) => void
  onOpenDetails: (workspaceId: string) => void
  onOpenAdd: (remote: RemoteSummary) => void
  onSignIn: (remote: RemoteSummary) => void
}) {
  const { t } = useTranslation()
  const { remote, state } = result
  const isActiveRemote = remote.id === activeRemoteId
  // Server identity stripe only earns its keep with more than one remote.
  // A single local server needs no per-row colour bar.
  const stripe = showStripe ? remoteStripeClass(remote) : ''
  const Icon = remote.isLocal ? Laptop : Globe

  return (
    <div className={cn('pb-1', collapsed ? 'pt-1' : 'pt-2')}>
      {!collapsed && (
        <div className="group/heading flex items-center justify-between px-2 pb-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <Icon className={cn('size-3.5 shrink-0', isActiveRemote ? 'text-sidebar-foreground/80' : 'text-sidebar-foreground/70')} />
            <span
              className={cn(
                'truncate text-xs font-medium',
                isActiveRemote ? 'text-sidebar-foreground/80' : 'text-sidebar-foreground/70',
              )}
              title={remote.url}
            >
              {remote.isLocal ? t('admin.servers.localName') : remote.name}
            </span>
          </div>
          {state.kind === 'ok' && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => onOpenAdd(remote)}
                  aria-label={t('shell.sidebar.createWorkspace')}
                  className="flex size-6 items-center justify-center rounded text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground pointer-coarse:size-9"
                >
                  <Plus className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">{t('shell.sidebar.createWorkspace')}</TooltipContent>
            </Tooltip>
          )}
        </div>
      )}

      {collapsed && (
        <div className="flex justify-center pb-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <div className={cn('h-0.5 w-6 rounded-full', stripe)} />
            </TooltipTrigger>
            <TooltipContent side="right">{remote.name}</TooltipContent>
          </Tooltip>
        </div>
      )}

      <RemoteContent
        state={state}
        remote={remote}
        stripe={stripe}
        collapsed={collapsed}
        isActiveRemote={isActiveRemote}
        activeWorkspaceId={activeWorkspaceId}
        onSelectWorkspace={onSelectWorkspace}
        onOpenDetails={onOpenDetails}
        onOpenAdd={onOpenAdd}
        onSignIn={onSignIn}
      />
    </div>
  )
}

function RemoteContent({
  state,
  remote,
  stripe,
  collapsed,
  isActiveRemote,
  activeWorkspaceId,
  onSelectWorkspace,
  onOpenDetails,
  onOpenAdd,
  onSignIn,
}: {
  state: RemoteWorkspacesResult['state']
  remote: RemoteSummary
  stripe: string
  collapsed: boolean
  isActiveRemote: boolean
  activeWorkspaceId: string | null
  onSelectWorkspace: (remote: RemoteSummary, workspaceId: string) => void
  onOpenDetails: (workspaceId: string) => void
  onOpenAdd: (remote: RemoteSummary) => void
  onSignIn: (remote: RemoteSummary) => void
}) {
  const { t } = useTranslation()
  if (state.kind === 'loading') {
    if (collapsed)
      return null
    return (
      <div className="px-2 py-1 text-xs text-sidebar-foreground/40">{t('common.loading')}</div>
    )
  }

  if (state.kind === 'unauthenticated') {
    if (collapsed) {
      return (
        <div className="flex justify-center py-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => onSignIn(remote)}
                title={t('shell.sidebar.signInTo', { name: remote.name })}
                aria-label={t('shell.sidebar.signInTo', { name: remote.name })}
                className="flex size-7 items-center justify-center rounded text-sidebar-foreground/60 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
              >
                <LogIn className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">{t('shell.sidebar.signInTo', { name: remote.name })}</TooltipContent>
          </Tooltip>
        </div>
      )
    }
    return (
      <button
        type="button"
        onClick={() => onSignIn(remote)}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
      >
        <LogIn className="size-3.5" />
        <span>{t('common.signIn')}</span>
      </button>
    )
  }

  if (state.kind === 'error') {
    if (collapsed)
      return null
    return (
      <div className="px-2 py-1 text-xs text-destructive" title={state.message}>
        {t('shell.sidebar.unreachable')}
      </div>
    )
  }

  const workspaces = state.workspaces
  if (workspaces.length === 0) {
    if (collapsed) {
      return (
        <div className="flex justify-center py-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => onOpenAdd(remote)}
                aria-label={t('shell.sidebar.createWorkspaceOn', { name: remote.name })}
                className="flex size-7 items-center justify-center rounded text-sidebar-foreground/50 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
              >
                <Plus className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">{t('shell.sidebar.createWorkspaceOn', { name: remote.name })}</TooltipContent>
          </Tooltip>
        </div>
      )
    }
    return (
      <div className="px-2 py-1 text-xs text-sidebar-foreground/40">{t('shell.sidebar.noWorkspaceYet')}</div>
    )
  }

  return (
    <ul className="space-y-px">
      {workspaces.map(ws => (
        <WorkspaceRow
          key={`${remote.id}:${ws.id}`}
          workspace={ws}
          remote={remote}
          stripe={stripe}
          collapsed={collapsed}
          isActiveRemote={isActiveRemote}
          active={isActiveRemote && ws.id === activeWorkspaceId}
          onClick={() => onSelectWorkspace(remote, ws.id)}
          onOpenDetails={() => onOpenDetails(ws.id)}
        />
      ))}
      {collapsed && (
        <li className="flex justify-center py-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => onOpenAdd(remote)}
                aria-label={t('shell.sidebar.createWorkspaceOn', { name: remote.name })}
                className="flex size-7 items-center justify-center rounded text-sidebar-foreground/40 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
              >
                <Plus className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">{t('shell.sidebar.createWorkspaceOn', { name: remote.name })}</TooltipContent>
          </Tooltip>
        </li>
      )}
    </ul>
  )
}

function WorkspaceRow({
  workspace,
  remote,
  stripe,
  collapsed,
  isActiveRemote,
  active,
  onClick,
  onOpenDetails,
}: {
  workspace: Workspace
  remote: RemoteSummary
  stripe: string
  collapsed: boolean
  isActiveRemote: boolean
  active: boolean
  onClick: () => void
  onOpenDetails: () => void
}) {
  const { t } = useTranslation()
  // Inactive remotes get a dimmer stripe, so the active server still reads first,
  // while server identity stays visible across all rows.
  return (
    <ListRow
      variant="sidebar"
      active={collapsed ? false : active}
      onClick={onClick}
      stripeClassName={stripe}
      stripeDim={!isActiveRemote}
      {...(collapsed
        ? { title: `${remote.name} / ${workspace.id}`, className: 'justify-center px-0 py-1 pl-1' }
        : { className: 'pl-3' })}
    >
      {collapsed
        ? (
            isActiveRemote
              ? (
                  <WorkspaceSwatchWithPending
                    workspaceId={workspace.id}
                    active={active}
                  />
                )
              : (
                  <WorkspaceSwatch workspaceId={workspace.id} active={active} />
                )
          )
        : (
            <>
              <WorkspaceSwatch workspaceId={workspace.id} size="sm" />
              <span className="flex-1 truncate text-left font-medium">{workspace.id}</span>
              {isActiveRemote && <WorkspaceBadges workspaceId={workspace.id} />}
              <span
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenDetails()
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.stopPropagation()
                    onOpenDetails()
                  }
                }}
                className="ml-1 flex size-5 shrink-0 items-center justify-center rounded text-sidebar-foreground/40 opacity-0 transition-opacity hover:bg-sidebar-accent hover:text-sidebar-foreground group-hover:opacity-100"
                title={t('shell.sidebar.detailsLabel')}
                aria-label={t('shell.sidebar.detailsLabel')}
              >
                ⋯
              </span>
            </>
          )}
    </ListRow>
  )
}

function SidebarIconButton({ onClick, title, children }: {
  onClick: () => void
  title: string
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="flex size-7 items-center justify-center rounded text-sidebar-foreground/60 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
    >
      {children}
    </button>
  )
}

function HereSection({
  workspaceId,
  activeSurface,
  collapsed,
  onGoHome,
  onSelectSurface,
}: {
  workspaceId: string
  activeSurface: Surface | null
  collapsed: boolean
  onGoHome: () => void
  onSelectSurface: (next: Surface) => void
}) {
  const { t } = useTranslation()
  const { data: proposals } = usePendingProposals(workspaceId)
  const { data: clarifications } = usePendingClarification(workspaceId)
  const { data: skills } = useSkills(workspaceId)
  const pendingProposals = proposals?.items.length ?? 0
  const pendingClarification = clarifications?.items.length ?? 0
  const reaches = useSurfaceReach(workspaceId)
  const inFlight = useRunsInFlight(workspaceId, skills?.items ?? [])

  return (
    <div className={cn('shrink-0 px-2 pb-2', collapsed ? 'pt-1.5' : 'pt-2')}>
      {!collapsed && (
        <div className="px-2.5 pb-1.5">
          <span className="text-xs font-medium text-sidebar-foreground/80">{t('shell.sidebar.hereTitle')}</span>
        </div>
      )}
      <ul className="space-y-px">
        {reaches('ask') && (
          <HereRow
            collapsed={collapsed}
            icon={MessageCircleQuestion}
            label={t('shell.surfaces.ask')}
            active={activeSurface === 'ask'}
            running={inFlight.asking}
            shortcut="G A"
            onClick={() => onSelectSurface('ask')}
          />
        )}
        <HereRow
          collapsed={collapsed}
          icon={Network}
          label={t('shell.surfaces.graph')}
          active={activeSurface === 'graph'}
          shortcut="G G"
          onClick={onGoHome}
        />
        {reaches('build') && (
          <HereRow
            collapsed={collapsed}
            icon={Boxes}
            label={t('shell.surfaces.build')}
            // Bootstrap runs belong to Build, so the rail keeps Build lit while one is open.
            active={activeSurface === 'build' || activeSurface === 'bootstrap'}
            shortcut="G B"
            onClick={() => onSelectSurface('build')}
          />
        )}
        {reaches('inbox') && (
          <HereRow
            collapsed={collapsed}
            icon={Inbox}
            label={t('shell.surfaces.inbox')}
            active={activeSurface === 'inbox'}
            shortcut="G I"
            count={pendingClarification + pendingProposals}
            running={inFlight.working}
            onClick={() => onSelectSurface('inbox')}
          />
        )}
        {reaches('documents') && (
          <HereRow
            collapsed={collapsed}
            icon={FileText}
            label={t('shell.surfaces.documents')}
            active={activeSurface === 'documents'}
            running={inFlight.writing}
            shortcut="G D"
            onClick={() => onSelectSurface('documents')}
          />
        )}
        {reaches('history') && (
          <HereRow
            collapsed={collapsed}
            icon={GitGraph}
            label={t('shell.surfaces.history')}
            // Reactor activity is part of the record History keeps.
            active={activeSurface === 'history' || activeSurface === 'activity'}
            shortcut="G H"
            onClick={() => onSelectSurface('history')}
          />
        )}
      </ul>
    </div>
  )
}

function AccountSection({
  activeSurface,
  collapsed,
  onSelectSurface,
}: {
  activeSurface: Surface | null
  collapsed: boolean
  onSelectSurface: (next: Surface) => void
}) {
  const { t } = useTranslation()
  return (
    <div className={cn('shrink-0 border-t border-sidebar-border px-2 pb-3', collapsed ? 'pt-2' : 'pt-3')}>
      <ul className="space-y-px">
        <HereRow
          collapsed={collapsed}
          icon={Settings}
          label={t('shell.surfaces.settings')}
          active={activeSurface === 'settings'}
          shortcut="G S"
          onClick={() => onSelectSurface('settings')}
        />
      </ul>
    </div>
  )
}

interface InFlight {
  /** A run on the Ask surface is going. */
  readonly asking: boolean
  /** A run whose outcome lands in the Inbox is going. */
  readonly working: boolean
  /** A run writing a document is going. */
  readonly writing: boolean
}

/**
 * Which surfaces have a run going.
 *
 * Two sources, because neither alone is enough.
 * The local store knows the instant this reader presses a button,
 * and the server's list knows about runs somebody else started.
 * A count of what is waiting cannot stand in for this.
 * Work in flight has no length, and a reader who sees nothing reads the wait as a surface that ignored them.
 */
function useRunsInFlight(
  workspaceId: string,
  skills: readonly SkillManifest[],
): InFlight {
  const local = useRunningSkills(workspaceId)
  const { data: runs } = useRuns(workspaceId)
  const categories = new Map<string, string | undefined>(
    skills.map(skill => [skill.id, skill.frontmatter.braid.category]),
  )
  const running = new Set<string>([
    ...local,
    ...(runs?.items ?? []).filter(run => !run.completedAt).map(run => run.skillId),
  ])
  const categoryOf = (skillId: string): string | undefined => categories.get(skillId)
  const asking = [...running].some(skillId => categoryOf(skillId) === 'ask')
  const writing = [...running].some(skillId => categoryOf(skillId) === 'generate')
  // A build run lands somewhere to be decided, so the Inbox is where its reader waits, before it has produced a card.
  // A question and a document both land on a surface of their own, so neither waits here.
  const working = [...running].some(skillId =>
    categoryOf(skillId) !== 'ask' && categoryOf(skillId) !== 'generate')
  return { asking, working, writing }
}

function HereRow({ collapsed, icon: Icon, label, active, count = 0, running = false, shortcut, onClick }: {
  collapsed: boolean
  icon: typeof Sparkles
  label: string
  active: boolean
  count?: number
  /**
   * Something is happening on this surface right now.
   *
   * Not a count.
   * A queue has a length and work in flight does not,
   * and a reader who has just started something needs to see it is under way, from wherever they wander off to,
   * not only once it has produced something to decide.
   */
  running?: boolean
  shortcut?: string
  onClick: () => void
}) {
  const { t } = useTranslation()
  // Shortcuts live in the tooltip and the command palette, the way Linear and GitHub carry them,
  // so the rail never prints keys a reader who never uses them has to read past.
  const withShortcut = shortcut ? `${label} (${shortcut})` : label
  const collapsedTitle = [withShortcut, running ? t('shell.sidebar.running') : null, count > 0 ? `(${count})` : null].filter(Boolean).join(' ')
  return (
    <ListRow
      variant="sidebar"
      active={active}
      onClick={onClick}
      title={withShortcut}
      {...(collapsed ? { tooltip: collapsedTitle } : {})}
      {...(collapsed ? { className: 'justify-center px-0 py-1' } : {})}
    >
      {collapsed
        ? (
            <div className="relative">
              <div className={cn(
                'flex size-7 items-center justify-center rounded-md transition-colors',
                active ? 'text-sidebar-primary-foreground' : 'text-sidebar-foreground',
              )}
              >
                <Icon className="size-4" />
              </div>
              {running
                ? <Loader2 className="absolute -right-1 -top-1 size-2.5 animate-spin text-info" />
                : count > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-sidebar-accent-foreground ring-2 ring-sidebar" />
                )}
            </div>
          )
        : (
            <>
              <div className="flex size-5 shrink-0 items-center justify-center">
                <Icon className="size-4" />
              </div>
              <span className="flex-1 truncate text-left font-medium">{label}</span>
              {running && (
                <Loader2 className={cn('size-3.5 shrink-0 animate-spin', active ? 'text-sidebar-primary-foreground' : 'text-info')} aria-label={t('shell.sidebar.running')} />
              )}
              {count > 0 && (
                <span
                  className="rounded-full border-[1.5px] border-current px-1.5 text-2xs font-semibold leading-4"
                  title={t('shell.sidebar.pendingCount', { count })}
                >
                  {count}
                </span>
              )}
            </>
          )}
    </ListRow>
  )
}

function WorkspaceBadges({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const { data: proposals } = usePendingProposals(workspaceId)
  const { data: clarifications } = usePendingClarification(workspaceId)
  const { data: runs } = useRuns(workspaceId)
  const pendingProposals = proposals?.items.length ?? 0
  const pendingClarification = clarifications?.items.length ?? 0
  const running = runs?.items.filter(r => !r.completedAt).length ?? 0
  const total = pendingProposals + pendingClarification + running
  if (total === 0)
    return null
  const breakdown = [
    running > 0 ? t('shell.sidebar.runsInFlight', { count: running }) : null,
    pendingClarification > 0 ? t('shell.sidebar.pendingClarifications', { count: pendingClarification }) : null,
    pendingProposals > 0 ? t('shell.sidebar.pendingProposals', { count: pendingProposals }) : null,
  ].filter(Boolean)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className="ml-auto rounded bg-sidebar-accent px-1.5 py-0.5 text-2xs font-medium text-sidebar-foreground/80"
        >
          {total}
        </span>
      </TooltipTrigger>
      <TooltipContent side="right">
        <ul className="space-y-0.5">
          {breakdown.map(line => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  )
}
