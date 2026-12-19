import type { EdgeId, NodeId, ProposalId } from '@braidhq/schema'
import type { ReactNode } from 'react'
import type { Surface } from './components/CommandPalette'
import { NODE_REFERENCE_KIND } from '@braidhq/schema'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Menu, Settings2, Sparkles, X } from 'lucide-react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BatchInFlightBanner } from './components/BatchInFlightBanner'
import { CommandPalette } from './components/CommandPalette'
import { CreateWorkspaceWizard } from './components/CreateWorkspaceWizard'
import { EmbeddingRebuildBanner } from './components/EmbeddingRebuildBanner'
import { useSubgraphDataSource } from './components/graph/GraphDataSource'
import { viewShowingItems } from './components/graph/GraphToolbar'
import { InFlightRunBanner } from './components/InFlightRunBanner'
import { PageActions, PageActionsHost, PageActionsProvider } from './components/PageActions'
import { ReactorBanner } from './components/ReactorBanner'
import { ReferencePeekAside, ReferencePeekOverride, ReferencePeekProvider } from './components/references/ReferencePeek'
import { ReferenceRegistryProvider } from './components/references/ReferenceRegistryProvider'
import { ReferenceText } from './components/references/ReferenceText'
import { Sidebar } from './components/Sidebar'
import { SourceStatus } from './components/SourceStatus'
import { Button } from './components/ui/button'
import { Sheet, SheetContent, SheetTitle } from './components/ui/sheet'
import { TooltipProvider } from './components/ui/tooltip'
import { UserPicker } from './components/UserPicker'
import { WorkspaceDetailsSheet } from './components/WorkspaceDetailsSheet'
import { ApiError } from './lib/api'
import { clearAuthToken } from './lib/authToken'
import { asNodeId } from './lib/brands'
import { useLandingSurface, useSurfaceReach } from './lib/landingSurface'
import { queryKeys, useBatchStatus, useMe, useReactorCycles, useWorkspaces } from './lib/queries'
import { getServerUrl } from './lib/serverUrl'
import { useAuthGate } from './lib/useAuthGate'
import { useAuthToken } from './lib/useAuthToken'
import { GraphNavigationContext, useGraphNavigation } from './lib/useGraphNavigation'
import { COMPACT_QUERY, NARROW_QUERY, useMediaQuery } from './lib/useMediaQuery'
import { useResetOnRemoteChange } from './lib/useRemoteWorkspaces'
import { TabNavigationContext } from './lib/useTabNavigation'
import { readUrl, useUrlSync } from './lib/useUrlState'
import { useWorkspaceEvents } from './lib/useWorkspaceEvents'
import { cn } from './lib/utils'
import { ActivityPage } from './pages/Activity'
import { AskPage } from './pages/Ask'
import { BatchPage } from './pages/Batch'
import { BuildPage } from './pages/Build'
import { DocumentsPage } from './pages/Documents'
import { GraphSurface, GraphSurfaceActions, useGraphSurfaceState } from './pages/GraphSurface'
import { HistoryPage } from './pages/History'
import { InboxPage } from './pages/Inbox'
import { LoginPage } from './pages/Login'
import { SettingsPage } from './pages/Settings'

/** Stands in for the arrival's origin inside the translated sentence, so the origin can render as rich text. */
const ORIGIN_SLOT = '\u0000'

const NO_ARRIVAL: readonly NodeId[] = Object.freeze([])

export function App() {
  const gate = useAuthGate()
  if (gate.status === 'loading')
    return <BootScreen />
  if (gate.status === 'unreachable')
    return <UnreachableScreen retrying={gate.retrying} onRetry={gate.retry} />
  if (gate.status === 'login')
    return <LoginPage initialError={gate.error ?? null} />
  return <SessionGate />
}

/**
 * Hold the shell until the server says who the viewer is.
 * Without a session every permission check answers no,
 * so rendering early shows a shell with half its surfaces and every owner control greyed out,
 * as if that were the viewer's real access.
 * A session that already resolved keeps the shell up through later refetches and their failures.
 */
function SessionGate() {
  const me = useMe()
  const status = me.error instanceof ApiError ? me.error.status : undefined
  const token = useAuthToken()
  // Only a token the server turned away is worth dropping. Without one, a rejection is the server's answer and stands.
  const tokenRejected = (status === 401 || status === 403) && token !== null
  // The rejected token is dropped, so a server that needs sign-in sends the gate back to it.
  // A server that needs none keeps the gate open either way, so it is asked once more without the token.
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!tokenRejected)
      return
    clearAuthToken()
    void queryClient.resetQueries({ queryKey: queryKeys.me() })
  }, [tokenRejected, queryClient])
  // Once the server has answered, the shell stays up. The shell's own reads of `me` refetch it on mount,
  // and a refetch of a query with no data clears its error for a moment, which would otherwise unmount the shell,
  // remount it, and refetch again without end.
  const answered = me.data !== undefined || (status !== undefined && status < 500 && !tokenRejected)
  const [shellUp, setShellUp] = useState(false)
  if (answered && !shellUp)
    setShellUp(true)
  if (shellUp && !tokenRejected)
    return <AppInner />
  if (tokenRejected)
    return <BootScreen />
  // React Query holds its retries while the window is hidden or unfocused, so a failed first answer can sit unretried.
  // Waiting there would look like a boot that never ends, so a failure that is paused counts as one.
  if (me.isError || (me.failureCount > 0 && me.fetchStatus === 'paused'))
    return <UnreachableScreen retrying={me.fetchStatus === 'fetching'} onRetry={() => void me.refetch()} />
  return <BootScreen />
}

function BootScreen() {
  const { t } = useTranslation()
  return (
    <div className="flex h-screen items-center justify-center bg-background text-xs text-muted-foreground">
      {t('common.loading')}
    </div>
  )
}

function UnreachableScreen({ retrying, onRetry }: { retrying: boolean, onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <main className="flex h-screen flex-col items-center justify-center bg-background px-6 text-foreground">
      <div role="alert" className="w-full max-w-sm space-y-6">
        <header className="space-y-2 text-center">
          <h1 className="text-base font-semibold">{t('shell.unreachable.title')}</h1>
          <p className="text-xs break-words text-muted-foreground">
            {t('shell.unreachable.description', { url: getServerUrl() })}
          </p>
        </header>
        <Button type="button" size="lg" className="w-full" onClick={onRetry} disabled={retrying}>
          {retrying ? t('shell.unreachable.retrying') : t('shell.unreachable.tryAgain')}
        </Button>
      </div>
    </main>
  )
}

function AppInner() {
  const { t } = useTranslation()
  useResetOnRemoteChange()
  const { data: workspaces } = useWorkspaces()
  // Initial state is hydrated from the URL, so refresh and deep links land back on the same workspace and surface.
  const initial = readUrl()
  const [activeId, setActiveId] = useState<string | null>(initial.workspaceId)
  // Graph is the workspace's home view. Secondary surfaces (Actions, Clarification, Proposals) overlay it when active.
  // `null` = home.
  const [activeSurface, setActiveSurface] = useState<Surface | null>(initial.surface)
  useUrlSync({ workspaceId: activeId, surface: activeSurface })
  // A link or a hand-edited address moves the reader without a reload, the way a deep link should.
  // Studio's own navigation replaces the hash without this event, so the two never loop.
  useEffect(() => {
    function onHashChange(): void {
      const next = readUrl()
      if (next.surface === 'settings') {
        setActiveSurface('settings')
        return
      }
      if (next.workspaceId)
        setActiveId(next.workspaceId)
      setActiveSurface(next.surface)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])
  const [detailsId, setDetailsId] = useState<string | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const graphSurfaceState = useGraphSurfaceState('map')
  // Lifted out of the palette so a visible control can open it, rather than the shortcut being the only way in.
  const [paletteOpen, setPaletteOpen] = useState(false)
  // The app keeps one wizard. The rail swaps between a drawer, icons and full width as the window resizes,
  // so a wizard mounted inside it would unmount mid-entry and lose what the reader typed.
  const [wizardOpen, setWizardOpen] = useState(false)
  const { setView: setGraphView, setSelectedNodeId, setSelectedEdgeId, setFocusMode, requestCenter, setArrival, clearArrival, requestDrift } = graphSurfaceState
  // An arrival belongs to the trip that made it, so leaving the graph ends it.
  // Back has already read where the trip began, and the next answer that opens the map starts a new one.
  useEffect(() => {
    if (activeSurface !== 'graph')
      clearArrival()
  }, [activeSurface, clearArrival])
  // Nodes and units belong to one workspace, so switching ends the trip and closes the unit that was open.
  const { setSelectedUnit } = graphSurfaceState
  useEffect(() => {
    clearArrival()
    setSelectedUnit(null)
  }, [activeId, clearArrival, setSelectedUnit])
  // One-shot deep-link target for the Proposals surface.
  // ProposalsPage consumes and clears it once it selects the matching item.
  const [focusedProposalId, setFocusedProposalId] = useState<ProposalId | null>(null)

  useEffect(() => {
    if (!workspaces?.items.length)
      return
    // The URL might point at a workspace that no longer exists, deleted between sessions.
    // Fall back to the first registered one.
    const exists = activeId && workspaces.items.some(w => w.id === activeId)
    if (!exists)
      setActiveId(workspaces.items[0]!.id)
  }, [activeId, workspaces])

  useWorkspaceEvents(activeId)

  // A bare workspace url states no surface, so the shell picks one.
  // Waiting for the answer beats landing on Graph and jumping a moment later,
  // and the reader keeps whatever they choose from here, including Graph.
  const landing = useLandingSurface(activeId)
  const reaches = useSurfaceReach(activeId)
  useEffect(() => {
    if (activeSurface === null && landing !== undefined)
      setActiveSurface(landing)
  }, [activeSurface, landing])

  const { data: activeBatchPlan } = useBatchStatus(activeId ?? undefined)
  const hasActiveBatch = activeBatchPlan?.status === 'running' || activeBatchPlan?.status === 'deriving'

  // Same query as ReactorBanner, React Query dedupes by key. Drives `InFlightRunBanner.suppress` below.
  // When the reactor is mid-cycle, the extract run is its own per-unit dispatch, shown by the Reactor banner.
  // Showing both would stack two banners for one activity.
  const { data: reactorCycles } = useReactorCycles(activeId)
  const hasActiveReactor = !!(reactorCycles?.items ?? []).find(p => p.status === 'dispatched' || p.status === 'running')

  const items = workspaces?.items ?? []

  function openDetails(id: string) {
    setDetailsId(id)
    setDetailsOpen(true)
  }

  const showGraphItems = useCallback(() => setGraphView(viewShowingItems), [setGraphView])

  // Selecting alone dims every non-neighbour and leaves the target off screen,
  // so an arrival needs centring and focus to land on something readable.
  const focusNode = useCallback((id: NodeId) => {
    setSelectedNodeId(id)
    setSelectedEdgeId(null)
    setFocusMode(true)
    requestCenter()
    showGraphItems()
    setActiveSurface('graph')
  }, [setSelectedNodeId, setSelectedEdgeId, setFocusMode, requestCenter, showGraphItems])

  const focusEdge = useCallback((id: EdgeId) => {
    setSelectedEdgeId(id)
    showGraphItems()
    setActiveSurface('graph')
  }, [setSelectedEdgeId, showGraphItems])

  const focusNodes = useCallback((ids: readonly NodeId[], origin: string) => {
    setArrival({ ids, origin, ...(activeSurface ? { from: activeSurface } : {}) })
    setSelectedNodeId(null)
    // A set of nodes is shown in place on the map, whichever view the reader last left the graph on.
    setGraphView('map')
    setActiveSurface('graph')
  }, [setArrival, setSelectedNodeId, setGraphView, activeSurface])

  // Drift is read region by region, so it opens on the overview with nothing selected and no arrival to quiet it.
  const openDrift = useCallback(() => {
    clearArrival()
    setSelectedNodeId(null)
    setSelectedEdgeId(null)
    setGraphView('map')
    requestDrift()
    setActiveSurface('graph')
  }, [clearArrival, setSelectedNodeId, setSelectedEdgeId, setGraphView, requestDrift])

  const graphNavigation = useMemo(() => ({ focusNode, focusEdge, focusNodes, openDrift }), [focusNode, focusEdge, focusNodes, openDrift])

  // The Inbox is where a change is reviewed, so a link to one lands there.
  // The Proposals surface stays reachable for browsing settled records.

  const focusProposal = useCallback((id: ProposalId) => {
    setFocusedProposalId(id)
    setActiveSurface('inbox')
  }, [])

  const openInbox = useCallback(() => setActiveSurface('inbox'), [])
  const tabNavigation = useMemo(() => ({ focusProposal, openInbox }), [focusProposal, openInbox])

  // The rail's shape follows the window: a drawer when compact, icons when narrow, the reader's choice when wide.
  const compact = useMediaQuery(COMPACT_QUERY)
  const narrow = useMediaQuery(NARROW_QUERY)
  const [navOpen, setNavOpen] = useState(false)
  // Choosing anything in the drawer is a trip to somewhere, so the drawer closes behind the reader.
  const closeNav = (): void => setNavOpen(false)
  // The drawer has no Radix trigger, since its button lives in whichever header is showing,
  // so the button that opened it is remembered and given focus back when the drawer shuts.
  const navOpenerRef = useRef<HTMLElement | null>(null)
  const openNav = (): void => {
    navOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setNavOpen(true)
  }
  const sidebar = (layout: 'auto' | 'collapsed' | 'expanded'): ReactNode => (
    <Sidebar
      workspaces={items}
      activeWorkspaceId={activeId}
      activeSurface={activeSurface}
      layout={layout}
      onSelect={(id) => {
        closeNav()
        setActiveId(id)
        if (activeSurface === 'settings')
          setActiveSurface('graph')
      }}
      onOpenDetails={(id) => {
        closeNav()
        openDetails(id)
      }}
      onGoHome={() => {
        closeNav()
        setActiveSurface('graph')
      }}
      onSelectSurface={(next) => {
        closeNav()
        setActiveSurface(next)
      }}
      onAddWorkspace={() => {
        closeNav()
        setWizardOpen(true)
      }}
    />
  )
  return (
    <GraphNavigationContext.Provider value={graphNavigation}>
      <TabNavigationContext.Provider value={tabNavigation}>
        <ReferenceRegistryProvider workspaceId={activeId ?? undefined}>
          <ReferencePeekProvider resetKey={activeSurface ?? 'landing'}>
            <PageActionsProvider>
              <TooltipProvider>
                <div className="flex h-screen overflow-hidden bg-background text-foreground">
                  {/* Compact windows get the rail as a drawer, narrow ones the icon rail, and wide ones the reader's choice. */}
                  {compact
                    ? (
                        <Sheet open={navOpen} onOpenChange={setNavOpen}>
                          <SheetContent
                            side="left"
                            showCloseButton={false}
                            className="w-72 max-w-[85vw] gap-0 border-r-0 p-0"
                            onCloseAutoFocus={(event) => {
                              const opener = navOpenerRef.current
                              if (opener?.isConnected) {
                                event.preventDefault()
                                opener.focus()
                              }
                            }}
                          >
                            <SheetTitle className="sr-only">{t('shell.sidebar.navigation')}</SheetTitle>
                            {sidebar('expanded')}
                          </SheetContent>
                        </Sheet>
                      )
                    : sidebar(narrow ? 'collapsed' : 'auto')}
                  <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
                    {activeSurface === 'settings'
                      ? <SettingsPage {...(compact ? { navButton: <NavButton onClick={openNav} /> } : {})} />
                      : (
                          <>
                            <WorkspaceHeader
                              workspaceId={activeId}
                              activeSurface={activeSurface}
                              onOpenDetails={() => activeId && openDetails(activeId)}
                              {...(compact ? { onOpenNav: openNav } : {})}
                            />
                            <ReactorBanner workspaceId={activeId} onOpenActivity={() => setActiveSurface('activity')} />
                            <BatchInFlightBanner
                              workspaceId={activeId}
                              onOpenBatch={() => setActiveSurface('bootstrap')}
                              suppress={activeSurface === 'bootstrap'}
                            />
                            <EmbeddingRebuildBanner workspaceId={activeId} />
                            <InFlightRunBanner
                              workspaceId={activeId}
                              // Suppress on surfaces that render the run themselves,
                              // or when a batch banner already shows it.
                              // Both would point at the same in-flight extract subprocess.
                              suppress={activeSurface === 'ask' || activeSurface === 'bootstrap' || hasActiveBatch || hasActiveReactor}
                            />
                            {activeId
                              ? (
                                  // The surface and the node peek share the row under the header, so a peek never covers the header.
                                  <div className="relative flex min-h-0 flex-1">
                                    <div key={activeSurface ?? 'landing'} className="relative min-w-0 flex-1 overflow-hidden duration-150 animate-in fade-in-0">
                                      {activeSurface === 'graph' && (
                                        <GraphHomeView
                                          workspaceId={activeId}
                                          state={graphSurfaceState}
                                          {...(reaches('bootstrap') ? { onStartBootstrap: () => setActiveSurface('bootstrap') } : {})}
                                          onReturn={surface => setActiveSurface(surface as Surface)}
                                          onOpenSearch={() => setPaletteOpen(true)}
                                        />
                                      )}
                                      {activeSurface === 'ask' && (
                                        <AskPage workspaceId={activeId} />
                                      )}
                                      {activeSurface === 'build' && (
                                        <BuildPage workspaceId={activeId} />
                                      )}
                                      {activeSurface === 'inbox' && (
                                        <InboxPage
                                          workspaceId={activeId}
                                          focusedProposalId={focusedProposalId}
                                          onFocusConsumed={() => setFocusedProposalId(null)}
                                        />
                                      )}
                                      {activeSurface === 'documents' && (
                                        <DocumentsPage workspaceId={activeId} onSelectNode={focusNode} />
                                      )}
                                      {activeSurface === 'activity' && (
                                        <ActivityPage workspaceId={activeId} />
                                      )}
                                      {activeSurface === 'history' && (
                                        <HistoryPage workspaceId={activeId} />
                                      )}
                                      {activeSurface === 'bootstrap' && (
                                        <BatchPage workspaceId={activeId} />
                                      )}
                                    </div>
                                    <ReferencePeekAside />
                                  </div>
                                )
                              : (
                                  <NoWorkspaceState onAddWorkspace={() => setWizardOpen(true)} />
                                )}
                          </>
                        )}
                  </main>
                  <CommandPalette
                    workspaces={items}
                    activeWorkspaceId={activeId}
                    activeSurface={activeSurface}
                    onSelectWorkspace={setActiveId}
                    onSelectSurface={setActiveSurface}
                    onOpenWorkspaceDetails={() => activeId && openDetails(activeId)}
                    onSelectNode={focusNode}
                    open={paletteOpen}
                    onOpenChange={setPaletteOpen}
                  />
                  <WorkspaceDetailsSheet
                    workspaceId={detailsId}
                    open={detailsOpen}
                    onOpenChange={setDetailsOpen}
                    onUnregistered={() => {
                      setDetailsOpen(false)
                      if (activeId === detailsId)
                        setActiveId(null)
                      setDetailsId(null)
                    }}
                    onRenamed={(newId) => {
                      if (activeId === detailsId)
                        setActiveId(newId)
                      setDetailsId(newId)
                    }}
                  />
                  <CreateWorkspaceWizard
                    open={wizardOpen}
                    onOpenChange={setWizardOpen}
                    onCreated={(id) => {
                      setActiveId(id)
                      if (activeSurface === 'settings')
                        setActiveSurface('graph')
                    }}
                  />
                </div>
              </TooltipProvider>
            </PageActionsProvider>
          </ReferencePeekProvider>
        </ReferenceRegistryProvider>
      </TabNavigationContext.Provider>
    </GraphNavigationContext.Provider>
  )
}

/**
 * Inlined Graph home view.
 * Mounts the GraphSurface and routes its toolbar through the shared PageActions portal,
 * so the view switch sits in the contextual sub-bar alongside any future graph-only actions.
 */
function GraphHomeView({ workspaceId, state, onStartBootstrap, onReturn, onOpenSearch }: {
  workspaceId: string
  state: ReturnType<typeof useGraphSurfaceState>
  onStartBootstrap?: (() => void) | undefined
  /** Takes the reader back to the surface an arrival came from, where their answer or proposal is still open. */
  onReturn: (surface: string) => void
  /** Opens the command palette, which searches nodes by name, from the map's controls and the table's band. */
  onOpenSearch: () => void
}) {
  const { t } = useTranslation()
  const { view, setView, selectedNodeId, setSelectedNodeId, selectedEdgeId, setSelectedEdgeId, focusMode, focusTarget, setFocusMode, centerRequest, requestCenter, arrival, clearArrival, narrowed, setNarrowed, driftRequested, clearDriftRequest, mapRegion, setMapRegion, hiddenTypes, setHiddenTypes, selectedUnit, setSelectedUnit } = state
  // Only fetched once somebody asks to see the arrival on its own.
  // Until then the whole graph is drawn and the arrival is marked inside it.
  const narrowedSource = useSubgraphDataSource(workspaceId, narrowed && arrival ? arrival.ids : NO_ARRIVAL)

  const navigation = useGraphNavigation()
  // From a node to the unit behind it, and from a unit to its nodes, so the two views lead into each other.
  const openUnit = useCallback((key: string) => {
    setSelectedUnit(key)
    setView('units')
  }, [setSelectedUnit, setView])
  const openNodes = useCallback((ids: readonly NodeId[], origin: string) => {
    navigation?.focusNodes(ids, origin)
  }, [navigation])

  // This surface already shows node detail, so a reference swaps that panel rather than opening an identical one.
  const revealNode = useCallback((id: string) => {
    setSelectedEdgeId(null)
    setSelectedNodeId(asNodeId(id))
    requestCenter()
    setView(viewShowingItems)
  }, [setSelectedNodeId, setSelectedEdgeId, requestCenter, setView])

  return (
    <ReferencePeekOverride kind={NODE_REFERENCE_KIND} onOpen={revealNode}>
      <div className="relative flex h-full flex-col overflow-hidden">
        <PageActions>
          <GraphSurfaceActions view={view} onViewChange={setView} focusMode={focusMode} onFocusChange={setFocusMode} hasSelection={selectedNodeId !== null} onOpenSearch={onOpenSearch} />
        </PageActions>
        {arrival && (
          <div className="flex shrink-0 items-center gap-2 border-b border-signal-border bg-signal-muted px-4 py-2">
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
              {/* The origin is often a question, whose node references read as tags rather than raw tokens. */}
              {t('graph.arrival.from', { origin: ORIGIN_SLOT, count: arrival.ids.length }).split(ORIGIN_SLOT).map((part, index) => (
                <Fragment key={index}>
                  {index > 0 && <ReferenceText text={arrival.origin} />}
                  {part}
                </Fragment>
              ))}
            </span>
            {arrival.from && arrival.from !== 'graph' && (
              <Button size="xs" variant="outline" onClick={() => onReturn(arrival.from!)}>
                <ArrowLeft />
                {t('graph.arrival.back')}
              </Button>
            )}
            {/* The map marks arrivals in place and the Units view draws documents rather than nodes, so narrowing belongs to the table only. */}
            {view === 'table' && (
              <Button size="xs" variant="outline" onClick={() => setNarrowed(!narrowed)}>
                {t(narrowed ? 'graph.arrival.showAll' : 'graph.arrival.onlyThese', { count: arrival.ids.length })}
              </Button>
            )}
            <Button
              size="xs"
              variant="ghost"
              className="text-muted-foreground [&_svg]:size-3.5"
              aria-label={t('graph.arrival.dismiss')}
              onClick={clearArrival}
            >
              <X />
            </Button>
          </div>
        )}
        <GraphSurface
          workspaceId={workspaceId}
          {...(narrowed && arrival && view === 'table' ? { source: narrowedSource } : {})}
          {...(arrival ? { spotlightIds: arrival.ids } : {})}
          view={view}
          selectedNodeId={selectedNodeId}
          onSelectNode={setSelectedNodeId}
          selectedEdgeId={selectedEdgeId}
          onSelectEdge={setSelectedEdgeId}
          focusTarget={focusTarget}
          centerRequest={centerRequest}
          driftRequested={driftRequested}
          onDriftOpened={clearDriftRequest}
          region={mapRegion}
          onRegionChange={setMapRegion}
          hiddenTypes={hiddenTypes}
          onHiddenTypesChange={setHiddenTypes}
          selectedUnit={selectedUnit}
          onSelectUnit={setSelectedUnit}
          onOpenUnit={openUnit}
          onOpenNodes={openNodes}
          {...(onStartBootstrap ? { onStartBootstrap } : {})}
        />
      </div>
    </ReferencePeekOverride>
  )
}

function WorkspaceHeader({ workspaceId, activeSurface, onOpenDetails, onOpenNav }: {
  workspaceId: string | null
  activeSurface: Surface | null
  onOpenDetails: () => void
  /** Present on compact windows, where the rail is a drawer this button opens. */
  onOpenNav?: () => void
}) {
  const { t } = useTranslation()
  // Surface nav lives in the Sidebar's HERE section now.
  // The header reports where you are, workspace name plus optional surface, and hosts page-specific tools on the right.
  // Every surface is named, so the header always says where the reader is, as a station sign does.
  const surfaceLabel = activeSurface ? t(`shell.surfaces.${activeSurface}`) : null

  return (
    <header className={cn('flex h-13 shrink-0 items-center justify-between gap-3 border-b-[3px] border-rule bg-card', onOpenNav ? 'px-2' : 'px-4')}>
      <div className="flex min-w-0 items-center gap-1.5 text-sm">
        {onOpenNav && <NavButton onClick={onOpenNav} />}
        {workspaceId
          ? (
              <>
                <button
                  type="button"
                  onClick={onOpenDetails}
                  title={t('shell.header.workspaceSettingsTooltip')}
                  className="group flex h-7 min-w-0 items-center gap-1.5 rounded-md border border-transparent px-2 text-foreground transition-colors hover:border-border hover:bg-accent"
                >
                  {/* The workspace name gives way first, so the surface name never breaks one character per line. */}
                  <span className="truncate">{workspaceId}</span>
                  {/* Below md the name needs the room more than the hint that it opens settings, which its tooltip still gives. */}
                  <Settings2 className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground max-md:hidden" />
                </button>
                {surfaceLabel && (
                  <>
                    <span aria-hidden className="shrink-0 text-muted-foreground">/</span>
                    <span className="shrink-0 whitespace-nowrap text-foreground">{surfaceLabel}</span>
                  </>
                )}
              </>
            )
          : (
              <>
                <span className="text-muted-foreground">{t('shell.header.workspaceLabel')}</span>
                <span className="text-muted-foreground/60">{t('shell.header.noneRegistered')}</span>
              </>
            )}
      </div>
      <div className="flex items-center gap-2">
        {workspaceId && (
          <PageActionsHost className="flex items-center gap-2 empty:hidden" />
        )}
        <SourceStatus workspaceId={workspaceId} onOpenDetails={onOpenDetails} />
        <UserPicker />
      </div>
    </header>
  )
}

function NoWorkspaceState({ onAddWorkspace }: { onAddWorkspace: () => void }) {
  const { t } = useTranslation()

  return (
    <div className="flex h-full flex-col items-center justify-center px-6">
      <div className="max-w-2xl text-center">
        <h1 className="text-base font-semibold">{t('shell.noWorkspace.title')}</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {t('shell.noWorkspace.description')}
        </p>
      </div>
      <div className="mt-6 grid w-full max-w-md grid-cols-1 gap-3">
        <ActionCard
          icon={Sparkles}
          title={t('shell.noWorkspace.openWorkspaceTitle')}
          description={t('shell.noWorkspace.openWorkspaceDescription')}
          onClick={onAddWorkspace}
        />
      </div>
    </div>
  )
}

function ActionCard({ icon: Icon, title, description, onClick }: {
  icon: typeof Sparkles
  title: string
  description: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/40 hover:bg-accent/30"
    >
      <div className="flex size-9 items-center justify-center rounded-lg bg-muted/60 transition-colors group-hover:bg-primary/10">
        <Icon className="size-4 text-foreground group-hover:text-primary" strokeWidth={1.5} />
      </div>
      <div>
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{description}</p>
      </div>
    </button>
  )
}

/** Opens the navigation drawer on a compact window, where the rail would otherwise take the whole width. */
function NavButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <Button variant="ghost" size="icon-sm" aria-label={t('shell.sidebar.navigation')} onClick={onClick}>
      <Menu />
    </Button>
  )
}
