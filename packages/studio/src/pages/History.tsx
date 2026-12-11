import type { ChangeKind, CommitKind, CommitMeta, CommitSha, EdgeId, EdgeTypeId, FileDiff, ModelDiffEnvelope, NodeId, NodeTypeId, TagMeta } from '@braidhq/schema'
import type { TFunction } from 'i18next'
import type { RefObject } from 'react'
import type { GraphDataSource } from '@/components/graph/GraphDataSource'
import type { TranslationKey } from '@/lib/i18n'
import { useIsFetching, useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeftRight, Check, History, Info, Plus, RotateCcw, Tag, Trash2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SectionTitle } from '@/components/DetailPanel'
import { EmptyState } from '@/components/EmptyState'
import { narrowToChangesWithRemoved } from '@/components/graph/GraphDataSource'
import { SubgraphMap } from '@/components/graph/map/SubgraphMap'
import { NodeTypeBadge } from '@/components/graph/NodeTypeBadge'
import { PaletteProvider, usePalette, usePaletteContext } from '@/components/graph/usePalette'
import { ListRow, ListRowMeta, ListRowTitle } from '@/components/ListRow'
import { PageSentinel } from '@/components/PageSentinel'
import { NodeReferenceTag } from '@/components/references/ReferenceTag'
import { StatusBadge, statusDot } from '@/components/StatusBadge'
import { SurfaceBand } from '@/components/SurfaceBand'
import { CollapseListButton, SurfaceLayout } from '@/components/SurfaceLayout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api'
import { asEdgeId, asNodeId } from '@/lib/brands'
import { useLocaleFormat } from '@/lib/i18n'
import { isOverlayOpen } from '@/lib/keyboard'
import { queryKeys, useCommitModelDiff, useHistory, useHistoryCommit, useHistoryTags, useModelSnapshot } from '@/lib/queries'
import { COMPACT_QUERY, useMediaQuery } from '@/lib/useMediaQuery'
import { cn } from '@/lib/utils'
import { useWorkspacePolicy } from '@/policy'
import { RecordFact, RecordHeader } from './history/RecordHeader'

/** Tailwind's `xl`, where a commit's effect has room for its map beside the list. */
const WIDE_QUERY = '(min-width: 1280px)'

interface HistoryPageProps {
  workspaceId: string
}

// Translation-key per commit kind, resolved through t() at render time.
const KIND_LABEL_KEY: Record<CommitKind, TranslationKey> = {
  'proposal-submit': 'history.kind.propose',
  'proposal-apply': 'history.kind.apply',
  'proposal-reject': 'history.kind.reject',
  'clarification-submit': 'history.kind.ask',
  'clarification-answer': 'history.kind.answer',
  'clarification-apply': 'history.kind.closed',
  'clarification-defer': 'history.kind.defer',
  'clarification-skip': 'history.kind.skip',
  'config': 'history.kind.config',
  'restore': 'history.kind.restore',
  'snapshot': 'history.kind.snapshot',
  'initial': 'history.kind.initial',
  'batch-archive': 'history.kind.archive',
}

/**
 * The same kinds as a sentence naming who decided, which is what History is for.
 * A git subject such as "applied proposal-0ff6…" says it in English with the id as the object,
 * whatever the reader's language.
 */
// What the commit did, in the reader's language, set above the raw git subject.
const KIND_MESSAGE_KEY: Record<CommitKind, TranslationKey> = {
  'proposal-submit': 'history.messageLabel.propose',
  'proposal-apply': 'history.messageLabel.apply',
  'proposal-reject': 'history.messageLabel.reject',
  'clarification-submit': 'history.messageLabel.ask',
  'clarification-answer': 'history.messageLabel.answer',
  'clarification-apply': 'history.messageLabel.closed',
  'clarification-defer': 'history.messageLabel.defer',
  'clarification-skip': 'history.messageLabel.skip',
  'config': 'history.messageLabel.config',
  'restore': 'history.messageLabel.restore',
  'snapshot': 'history.messageLabel.snapshot',
  'initial': 'history.messageLabel.initial',
  'batch-archive': 'history.messageLabel.archive',
}

const KIND_DECISION_KEY: Record<CommitKind, TranslationKey> = {
  'proposal-submit': 'history.decision.propose',
  'proposal-apply': 'history.decision.apply',
  'proposal-reject': 'history.decision.reject',
  'clarification-submit': 'history.decision.ask',
  'clarification-answer': 'history.decision.answer',
  'clarification-apply': 'history.decision.closed',
  'clarification-defer': 'history.decision.defer',
  'clarification-skip': 'history.decision.skip',
  'config': 'history.decision.config',
  'restore': 'history.decision.restore',
  'snapshot': 'history.decision.snapshot',
  'initial': 'history.decision.initial',
  'batch-archive': 'history.decision.archive',
}

/**
 * Each kind as the status it leaves behind, so it wears that status's family from `StatusBadge`.
 * Applied and closed are settled,
 * rejected is danger, a submission is pending, and a question or a deferral still waits on a person.
 * Housekeeping commits change no decision and stay neutral.
 */
const KIND_STATUS: Record<CommitKind, string> = {
  'proposal-submit': 'pending',
  'proposal-apply': 'applied',
  'proposal-reject': 'rejected',
  'clarification-submit': 'awaitingDecision',
  'clarification-answer': 'pending',
  'clarification-apply': 'completed',
  'clarification-defer': 'awaitingDecision',
  'clarification-skip': 'draft',
  'config': 'draft',
  'restore': 'draft',
  'snapshot': 'draft',
  'initial': 'draft',
  'batch-archive': 'draft',
}

function decisionOf(t: TFunction, commit: CommitMeta): string {
  return t(KIND_DECISION_KEY[commit.message.kind], { who: authorOf(t, commit) })
}

/**
 * Who made a commit, in words a reader recognises.
 *
 * Braid's own services commit as `braid-skill`, `braid-batch` and the like, under a `braid.local` address.
 * They are the workspace rather than a person, so they read as the same system label the Inbox gives them.
 */
function authorOf(t: TFunction, commit: CommitMeta): string {
  const { name, email } = commit.author
  return /^braid-[\w-]+@braid\.local$/.test(email) ? t('history.bySystem') : name
}

/** What the decision was about, as the identifier a reader can look up. */
function targetOf(commit: CommitMeta): string | null {
  const { message } = commit
  return message.proposalId ?? message.clarificationId ?? message.sourceId ?? (message.revertedTo ? message.revertedTo.slice(0, 12) : null)
}

export function HistoryPage({ workspaceId }: HistoryPageProps) {
  const { t } = useTranslation()
  const { items: commits, total, first, isLoading, error, hasMore, isFetchingMore, loadMore, refetch } = useHistory(workspaceId)
  // Counted by the history prefix, so a retry already under way keeps its button disabled whichever page it is fetching.
  const isFetching = useIsFetching({ queryKey: queryKeys.history(workspaceId) }) > 0
  // Pending as the query means it, with neither a page nor an error yet.
  const isPending = !first && !error
  const { data: tags } = useHistoryTags(workspaceId)
  const [selectedSha, setSelectedSha] = useState<CommitSha | null>(null)
  const [compareSha, setCompareSha] = useState<CommitSha | null>(null)
  const [pickingCompare, setPickingCompare] = useState(false)
  const [listOpen, setListOpen] = useState(true)
  const [revealList, setRevealList] = useState(0)
  const palette = usePalette(workspaceId)
  const compact = useMediaQuery(COMPACT_QUERY)

  const tagsBySha = groupTagsBySha(tags?.items ?? [])

  // Like Proposals and Clarification, the reviewer lands on the most recent row.
  useEffect(() => {
    if (selectedSha || isLoading || commits.length === 0)
      return
    setSelectedSha(commits[0]!.sha)
  }, [commits, isLoading, selectedSha])

  // Picking the other end of a comparison is the innermost thing open, so Esc puts it away before anything around it.
  // Captured on the window so an outer handler, such as a peek or the shell, does not take the key first.
  // A shown comparison is the next thing in, so once picking is done Esc leaves compare and returns to the single commit.
  // A dialog or menu open over the page owns Esc itself, so the key is left to it.
  useEffect(() => {
    if (!pickingCompare && !compareSha)
      return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented)
        return
      if (!pickingCompare && isOverlayOpen())
        return
      event.stopPropagation()
      if (pickingCompare) {
        setPickingCompare(false)
      }
      else {
        setCompareSha(null)
        setListOpen(true)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [pickingCompare, compareSha])

  const handleRowClick = (sha: CommitSha): void => {
    if (pickingCompare && sha !== selectedSha) {
      setCompareSha(sha)
      setPickingCompare(false)
      // The comparison needs the canvas wide, so the commit list steps aside until the reader leaves compare.
      setListOpen(false)
      return
    }
    // Re-selecting the primary exits compare mode so the diff can't drift.
    setSelectedSha(sha)
    setCompareSha(null)
    setPickingCompare(false)
  }

  const exitCompare = (): void => {
    setCompareSha(null)
    setPickingCompare(false)
    setListOpen(true)
  }

  const selectedCommit = commits.find(commit => commit.sha === selectedSha)

  return (
    // The palette is provided once here, so every type mark in a commit's effect reads as the map's legend does.
    <PaletteProvider value={palette}>
      <div className="flex h-full flex-col">
        <SurfaceLayout
          collapse={{ collapsed: !listOpen, onToggle: next => setListOpen(!next), showLabel: t('common.showList') }}
          {...(revealList > 0 ? { revealKey: revealList } : {})}
          list={(
            <>
              <SurfaceBand
                title={t('shell.surfaces.history')}
                count={isLoading ? undefined : { loaded: commits.length, total }}
                trailing={(
                  <>
                    {/* In the band rather than above the list, because a banner
                        inserted over the commits pushes every row down the
                        moment a reader starts choosing one. */}
                    {pickingCompare && (
                      <>
                        <span className="flex items-center gap-1 truncate text-xs text-info-ink">
                          <ArrowLeftRight className="size-3.5 shrink-0" />
                          {t('history.compareBanner')}
                        </span>
                        <Button
                          variant="ghost"
                          size="xs"
                          className="[&_svg]:size-3.5"
                          title={t('common.cancel')}
                          aria-label={t('common.cancel')}
                          onClick={() => setPickingCompare(false)}
                        >
                          <X />
                        </Button>
                      </>
                    )}
                    {/* A stacked window puts the list away with its own Close, so a second control here would do nothing. */}
                    {!compact && <CollapseListButton label={t('common.hideList')} onCollapse={() => setListOpen(false)} />}
                  </>
                )}
              />
              {isLoading
                ? <div className="px-4 py-3 text-xs text-muted-foreground">{t('common.loading')}</div>
                : commits.length === 0
                  ? null
                  : (
                      <ul className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
                        {commits.map(commit => (
                          <CommitRow
                            key={commit.sha}
                            commit={commit}
                            tags={tagsBySha.get(commit.sha) ?? []}
                            active={compareSha ? compareSha === commit.sha : selectedSha === commit.sha}
                            compareActive={compareSha === commit.sha}
                            base={(pickingCompare || compareSha !== null) && commit.sha === selectedSha}
                            onSelect={() => handleRowClick(commit.sha)}
                          />
                        ))}
                        <li>
                          <PageSentinel
                            loaded={commits.length}
                            total={total}
                            hasMore={hasMore}
                            loading={isFetchingMore}
                            onReach={loadMore}
                          />
                        </li>
                      </ul>
                    )}
            </>
          )}
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {selectedSha && compareSha
              ? (
                  <CompareDetail
                    workspaceId={workspaceId}
                    selectedSha={selectedSha}
                    compareSha={compareSha}
                    commits={commits}
                    onExit={exitCompare}
                    key={`${selectedSha}:${compareSha}`}
                  />
                )
              : selectedSha
                ? (
                    <CommitDetail
                      workspaceId={workspaceId}
                      sha={selectedSha}
                      listed={selectedCommit}
                      tags={tagsBySha.get(selectedSha) ?? []}
                      onStartCompare={() => {
                        setPickingCompare(true)
                        // The pick happens in the list, which a narrow window keeps put away.
                        setListOpen(true)
                        setRevealList(count => count + 1)
                      }}
                      key={selectedSha}
                    />
                  )
                // Nothing while the list is still on its way,
                // since "No commits yet" would be a claim it cannot make yet.
                // Pending covers a retry waiting on a hidden tab too, when the list is no more known than while loading.
                : isPending
                  ? null
                  : error
                    // A failed fetch is not an empty History, so it says so and offers the fetch again.
                    ? (
                        <EmptyState
                          icon={History}
                          title={t('history.empty.failedTitle')}
                          description={error instanceof Error ? error.message : t('history.empty.failedDescription')}
                          action={(
                            <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()}>
                              <RotateCcw className="size-3.5" />
                              {t('common.retry')}
                            </Button>
                          )}
                        />
                      )
                    : commits.length === 0
                      ? <EmptyState icon={History} title={t('history.empty.noCommitsTitle')} description={t('history.empty.noCommitsDescription')} />
                      : <EmptyState icon={History} title={t('history.empty.pickTitle')} description={t('history.empty.pickDescription')} />}
          </div>
        </SurfaceLayout>
      </div>
    </PaletteProvider>
  )
}

function CommitRow({ commit, tags, active, compareActive, base, onSelect }: {
  commit: CommitMeta
  tags: readonly TagMeta[]
  /** Boxed in ink: the selected commit, or the other end once a comparison is shown, since that is what the surface now reads. */
  active: boolean
  compareActive?: boolean
  /** The commit a comparison is measured from, which stays at full contrast and says so in words rather than fading. */
  base?: boolean
  onSelect: () => void
}) {
  const { t } = useTranslation()
  const { formatRelativeTime } = useLocaleFormat()
  const target = targetOf(commit)
  return (
    <ListRow
      active={active}
      onClick={onSelect}
      className="flex-col items-start gap-1.5"
    >
      {/* Title first and its facts beneath, the shape every queue in Studio shares. */}
      <ListRowTitle>{decisionOf(t, commit)}</ListRowTitle>
      <ListRowMeta
        parts={[
          <StatusBadge key="kind" status={KIND_STATUS[commit.message.kind]} label={t(KIND_LABEL_KEY[commit.message.kind])} className="shrink-0" />,
          base && <Badge key="base" variant="outline" className="shrink-0 text-2xs font-semibold text-foreground">{t('history.baseBadge')}</Badge>,
          compareActive && <Badge key="compare" variant="outline" className="shrink-0 text-2xs font-semibold text-foreground">{t('history.compareBadge')}</Badge>,
          target && <span key="target" className="min-w-0 truncate font-mono">{target}</span>,
          commit.stats && <StatsInline key="stats" className="shrink-0" stats={commit.stats} />,
        ]}
        at={formatRelativeTime(commit.committedAt)}
      />
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {tags.map(tag => (
            <span key={tag.name} className="inline-flex items-center gap-1 rounded-sm border border-border bg-muted px-1.5 py-0.5 text-2xs text-foreground">
              <Tag className="size-3.5" />
              {tag.name}
            </span>
          ))}
        </div>
      )}
    </ListRow>
  )
}

/**
 * The counts a commit carries on itself, when the server stamped them,
 * so the list hints at an effect without fetching one per row.
 */
function StatsInline({ stats, className }: { stats: NonNullable<CommitMeta['stats']>, className?: string }) {
  const { t } = useTranslation()
  return (
    <span className={cn('flex items-center gap-2 tabular-nums', className)}>
      <span>
        {t('history.effect.nodes')}
        {' '}
        <span className="text-success-ink">{`+${stats.nodesAdded}`}</span>
        {' '}
        <span className="text-danger-ink">{`−${stats.nodesRemoved}`}</span>
      </span>
      <span>
        {t('history.effect.edges')}
        {' '}
        <span className="text-success-ink">{`+${stats.edgesAdded}`}</span>
        {' '}
        <span className="text-danger-ink">{`−${stats.edgesRemoved}`}</span>
      </span>
    </span>
  )
}

function CommitDetail({ workspaceId, sha, listed, tags, onStartCompare }: {
  workspaceId: string
  sha: CommitSha
  listed: CommitMeta | undefined
  tags: readonly TagMeta[]
  onStartCompare: () => void
}) {
  const { t } = useTranslation()
  const { formatDateTime } = useLocaleFormat()
  const { data, isLoading } = useHistoryCommit(workspaceId, sha)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [tagDialogOpen, setTagDialogOpen] = useState(false)
  const canWriteHistory = useWorkspacePolicy(workspaceId).can('history.write')

  // The list already holds who, when, and what, so the header can stand while the files are fetched.
  const commit = data ?? listed
  if (!commit) {
    return isLoading
      ? <div className="p-4 text-xs text-muted-foreground">{t('history.loadingCommit')}</div>
      : null
  }

  const { message } = commit
  const decision = decisionOf(t, commit)

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <RecordHeader
        badges={<StatusBadge status={KIND_STATUS[message.kind]} label={t(KIND_LABEL_KEY[message.kind])} />}
        title={decision}
        subtitle={sha.slice(0, 12)}
        actions={(
          <>
            <Button size="sm" variant="outline" onClick={onStartCompare}>
              <ArrowLeftRight className="size-3.5" />
              {t('history.actions.compare')}
            </Button>
            {canWriteHistory && (
              <>
                <Button size="sm" variant="outline" onClick={() => setTagDialogOpen(true)}>
                  <Tag className="size-3.5" />
                  {t('history.actions.tagButton')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setRestoreOpen(true)}>
                  <RotateCcw className="size-3.5" />
                  {t('history.actions.restore')}
                </Button>
              </>
            )}
          </>
        )}
      />
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        {/* Held to a reading width, so a wide window does not stretch a name and its type mark a screen apart.
            Only the effect's map, beside its list, uses the width past it. */}
        <div className="space-y-6 p-4">
          <section className="max-w-3xl space-y-2">
            <SectionTitle>{t('history.sections.decision')}</SectionTitle>
            <dl className="space-y-1.5">
              <RecordFact label={t('history.fact.who')}>{authorOf(t, commit)}</RecordFact>
              <RecordFact label={t('history.fact.when')}>{formatDateTime(commit.committedAt)}</RecordFact>
              {message.proposalId && <RecordFact label={t('history.fact.proposal')}><span className="font-mono">{message.proposalId}</span></RecordFact>}
              {message.clarificationId && <RecordFact label={t('history.fact.clarification')}><span className="font-mono">{message.clarificationId}</span></RecordFact>}
              {message.sourceId && <RecordFact label={t('history.fact.source')}><span className="font-mono">{message.sourceId}</span></RecordFact>}
              {message.revertedFrom && <RecordFact label={t('history.fact.revertedFrom')}><span className="font-mono">{message.revertedFrom.slice(0, 12)}</span></RecordFact>}
              {message.revertedTo && <RecordFact label={t('history.fact.revertedTo')}><span className="font-mono">{message.revertedTo.slice(0, 12)}</span></RecordFact>}
              <RecordFact label={t('history.fact.message')}>
                {/* The git subject is always English, so it sits under the translated label as the raw record.
                    It is a sentence rather than an id, so it is set as muted prose, not in mono. */}
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span>{t(KIND_MESSAGE_KEY[message.kind])}</span>
                  <span className="break-words text-xs text-muted-foreground">{message.subject}</span>
                </span>
              </RecordFact>
            </dl>
          </section>

          <CommitEffect workspaceId={workspaceId} sha={sha} parent={commit.parents[0] ?? null} />

          {tags.length > 0 && (
            <section className="max-w-3xl space-y-2">
              <SectionTitle>{t('history.sections.tags')}</SectionTitle>
              <ul className="space-y-1">
                {tags.map(tag => (
                  <TagRow key={tag.name} workspaceId={workspaceId} tag={tag} />
                ))}
              </ul>
            </section>
          )}

          {data && (
            <section className="max-w-3xl space-y-2">
              <SectionTitle>{t('history.sections.filesChanged', { count: data.diff.length })}</SectionTitle>
              {data.diff.length === 0
                ? <p className="text-xs text-muted-foreground">{t('history.noFileChanges')}</p>
                : (
                    <ul className="space-y-1">
                      {data.diff.map(file => (
                        <FileDiffRow key={file.path} file={file} />
                      ))}
                    </ul>
                  )}
            </section>
          )}
        </div>
      </div>
      <RestoreDialog
        open={restoreOpen}
        onOpenChange={setRestoreOpen}
        workspaceId={workspaceId}
        sha={sha}
        subject={decision}
      />
      <TagDialog
        open={tagDialogOpen}
        onOpenChange={setTagDialogOpen}
        workspaceId={workspaceId}
        sha={sha}
      />
    </div>
  )
}

/**
 * What the commit did to the graph, read off the graph diff against its parent.
 *
 * The same diff the compare view already asks for, between this commit and the one before it,
 * so a decision is shown with its effect without any new endpoint.
 */
function CommitEffect({ workspaceId, sha, parent }: { workspaceId: string, sha: CommitSha, parent: CommitSha | null }) {
  const { t } = useTranslation()
  const { data, isLoading, error } = useCommitModelDiff(workspaceId, parent, sha)
  const groups = useMemo(() => buildDiffGroups(data ?? null), [data])
  const empty = data != null && groups.every(group => group.entries.length === 0)
  // The map beside the list is the same slice compare draws, with the same marks, and only where there is room for both.
  const wide = useMediaQuery(WIDE_QUERY)
  const full = useMemo(() => envelopeToSource(data ?? null, isLoading), [data, isLoading])
  const changes = useMemo(() => ({ removed: { nodes: data?.removed.nodes ?? [], edges: data?.removed.edges ?? [] } }), [data])
  const source = useMemo(() => narrowToChangesWithRemoved(full, changes.removed.edges), [full, changes])
  const drawable = wide && data != null && !empty && (source.nodes.length > 0 || changes.removed.nodes.length > 0)
  const frameHeight = useVisibleHeight(drawable)
  const frameRef = frameHeight.ref

  return (
    <section className="flex flex-col gap-6 xl:flex-row xl:items-start">
      <div className="max-w-3xl min-w-0 flex-1 space-y-3">
        <div className="flex items-baseline gap-3">
          <SectionTitle>{t('history.sections.effect')}</SectionTitle>
          <DiffStatsInline groups={groups} />
        </div>
        {parent === null && <p className="text-xs text-muted-foreground">{t('history.effect.noParent')}</p>}
        {parent !== null && isLoading && <p className="text-xs text-muted-foreground">{t('history.loadingDiff')}</p>}
        {error && <p className="text-xs text-danger-ink">{t('history.failedToLoadDiff')}</p>}
        {empty && <p className="text-xs text-muted-foreground">{t('history.effect.none')}</p>}
        {data && !empty && <DiffGroups workspaceId={workspaceId} groups={groups} />}
      </div>
      {drawable && (
        // Held in view beside a long list, at a fixed height the slice is fitted into, with its own pan and zoom.
        <div ref={frameRef} style={frameHeight.height ? { height: frameHeight.height } : undefined} className="sticky top-4 h-[calc(100dvh-14rem)] min-h-80 min-w-0 flex-1 rounded-md border border-border p-3">
          <SubgraphMap workspaceId={workspaceId} source={source} emphasizeAdded changes={changes} framed />
        </div>
      )}
    </section>
  )
}

/** The least a framed map is drawn at, below which its zoom controls would crowd the slice. */
const MIN_FRAME_HEIGHT = 320

/**
 * The height that keeps a box whole in the pane it scrolls in, measured where it first lands.
 * The map beside a commit's effect sits under the decision, so a box sized to the window ran past the pane's bottom,
 * taking its zoom controls and half the fitted slice out of view.
 */
function useVisibleHeight(active: boolean): { ref: RefObject<HTMLDivElement | null>, height: number | null } {
  const ref = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number | null>(null)
  useLayoutEffect(() => {
    const box = ref.current
    if (!active || !box)
      return
    const measure = (): void => {
      let pane: HTMLElement | null = box.parentElement
      while (pane && !/auto|scroll/.test(getComputedStyle(pane).overflowY))
        pane = pane.parentElement
      const bottom = Math.min(pane?.getBoundingClientRect().bottom ?? window.innerHeight, window.innerHeight)
      // Measured from where the box lands before any scroll, so a pane already scrolled does not shrink it.
      const top = box.getBoundingClientRect().top + (pane?.scrollTop ?? 0)
      setHeight(Math.max(MIN_FRAME_HEIGHT, Math.round(bottom - top - 16)))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [active])
  return { ref, height }
}

function CompareDetail({ workspaceId, selectedSha, compareSha, commits, onExit }: {
  workspaceId: string
  selectedSha: CommitSha
  compareSha: CommitSha
  commits: readonly CommitMeta[]
  onExit: () => void
}) {
  const { t } = useTranslation()
  const { from, to } = useMemo(() => orderByAge(commits, selectedSha, compareSha), [selectedSha, compareSha, commits])
  const { data, isLoading, error } = useCommitModelDiff(workspaceId, from, to)

  const groups = useMemo(() => buildDiffGroups(data ?? null), [data])
  const full = useMemo(() => envelopeToSource(data ?? null, isLoading), [data, isLoading])
  // What the later commit no longer has comes with the diff, so removals are drawn too.
  const changes = useMemo(() => ({ removed: { nodes: data?.removed.nodes ?? [], edges: data?.removed.edges ?? [] } }), [data])
  // Narrowed to the change and its neighbours, so the fit opens on the change at a readable size.
  const source = useMemo(() => narrowToChangesWithRemoved(full, changes.removed.edges), [full, changes])

  // A compare whose changes leave nothing to draw, such as one that only removes edges between removed nodes' absent ends,
  // gives the space to the list of changes.
  const hasChanges = full.diff !== undefined && (full.diff.nodes.size > 0 || full.diff.edges.size > 0)
  const removalsOnly = hasChanges && source.nodes.length === 0 && changes.removed.nodes.length === 0
  const fromCommit = commits.find(c => c.sha === from)
  const toCommit = commits.find(c => c.sha === to)

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <CompareHeader from={from} to={to} groups={groups} onExit={onExit} />
      <CompareSubjectBar fromCommit={fromCommit} toCommit={toCommit} />
      {/* Side by side where there is room, and the list of changes under the canvas on a narrow window,
          where a fixed-width column beside it would leave the canvas a sliver.
          With only removals there is no canvas, so the notice is a bar over a list that fills the pane at every width. */}
      <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', !removalsOnly && 'xl:flex-row')}>
        {error
          ? (
              <div className="flex h-full flex-1 items-center justify-center p-6 text-center text-sm text-danger-ink">
                {error instanceof Error ? error.message : t('history.failedToLoadDiff')}
              </div>
            )
          : (
              <>
                {removalsOnly
                  ? (
                      <p role="status" className="flex shrink-0 items-center gap-1.5 border-b border-info-border bg-info-muted px-4 py-2 text-xs text-info-ink">
                        <Info className="size-3.5 shrink-0" aria-hidden />
                        <span className="min-w-0 truncate">{t('graph.removalsOnly')}</span>
                      </p>
                    )
                  : (
                      <div className="min-h-0 flex-1 p-4">
                        <SubgraphMap workspaceId={workspaceId} source={source} emphasizeAdded changes={changes} framed />
                      </div>
                    )}
                <DiffSummary workspaceId={workspaceId} groups={groups} hasEnvelope={data != null} isLoading={isLoading} fill={removalsOnly} />
              </>
            )}
      </div>
    </div>
  )
}

function CompareHeader({ from, to, groups, onExit }: {
  from: CommitSha
  to: CommitSha
  groups: readonly DiffGroupModel[]
  onExit: () => void
}) {
  const { t } = useTranslation()
  return (
    <header className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-rule px-4 py-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
        <ArrowLeftRight className="size-4 shrink-0 text-muted-foreground" />
        <span className="font-mono text-xs text-muted-foreground">{from.slice(0, 7)}</span>
        <span aria-hidden className="text-muted-foreground">→</span>
        <span className="font-mono text-xs text-foreground">{to.slice(0, 7)}</span>
        <DiffStatsInline groups={groups} />
      </div>
      <Button size="sm" variant="outline" onClick={onExit}>
        <X className="size-3.5" />
        {t('history.actions.exitCompare')}
      </Button>
    </header>
  )
}

function CompareSubjectBar({ fromCommit, toCommit }: {
  fromCommit: CommitMeta | undefined
  toCommit: CommitMeta | undefined
}) {
  const { t } = useTranslation()
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
      {fromCommit && toCommit
        ? (
            <>
              <SubjectChip label={t('history.fromLabel')} subject={decisionOf(t, fromCommit)} />
              <SubjectChip label={t('history.toLabel')} subject={decisionOf(t, toCommit)} />
            </>
          )
        : <span>{t('history.loadingCommitMetadata')}</span>}
    </div>
  )
}

function SubjectChip({ label, subject }: { label: string, subject: string }) {
  return (
    <span>
      <span className="text-muted-foreground">{label}</span>
      {' '}
      <span className="text-foreground">{subject}</span>
    </span>
  )
}

function DiffStatsInline({ groups }: { groups: readonly DiffGroupModel[] }) {
  const counts = countByKind(groups)
  if (counts.total === 0)
    return null
  return (
    <span className="flex items-center gap-1.5 text-xs font-semibold tabular-nums">
      {counts.added > 0 && <span className="text-success-ink">{`+${counts.added}`}</span>}
      {counts.updated > 0 && <span className="text-info-ink">{`~${counts.updated}`}</span>}
      {counts.removed > 0 && <span className="text-danger-ink">{`−${counts.removed}`}</span>}
    </span>
  )
}

function DiffSummary({ workspaceId, groups, hasEnvelope, isLoading, fill = false }: {
  /** Takes the whole pane, when a removal-only compare leaves the canvas nothing to show. */
  fill?: boolean
  workspaceId: string
  groups: readonly DiffGroupModel[]
  hasEnvelope: boolean
  isLoading: boolean
}) {
  const { t } = useTranslation()
  const empty = hasEnvelope && groups.every(g => g.entries.length === 0)
  return (
    <aside className={cn('flex w-full flex-col bg-card', fill ? 'min-h-0 flex-1' : 'max-h-[45%] shrink-0 border-t border-rule xl:h-full xl:max-h-none xl:w-96 xl:border-l xl:border-t-0')}>
      <SurfaceBand title={t('history.changesTitle')} />
      <div className="min-h-0 flex-1 overflow-y-auto p-3 scrollbar-thin">
        {!hasEnvelope && isLoading && <p className="text-xs text-muted-foreground">{t('history.loadingDiff')}</p>}
        {empty && <p className="text-xs text-muted-foreground">{t('history.noChangesBetween')}</p>}
        {hasEnvelope && !empty && <DiffGroups workspaceId={workspaceId} groups={groups} />}
      </div>
    </aside>
  )
}

interface DiffEntry {
  id: string
  label: string
  type: string
}

interface DiffGroupModel {
  title: TranslationKey
  kind: ChangeKind
  category: 'node' | 'edge'
  entries: readonly DiffEntry[]
}

// Added is a settled gain, removed is a loss, and an update is information about something that stays.
const CHANGE_STATUS: Record<ChangeKind, string> = {
  added: 'applied',
  updated: 'info',
  removed: 'rejected',
}

function DiffGroups({ workspaceId, groups }: { workspaceId: string, groups: readonly DiffGroupModel[] }) {
  const snapshot = useModelSnapshot(workspaceId)
  // A node that is still in the graph opens in the peek, while one that has since gone is only named.
  const present = useMemo(() => new Set((snapshot.data?.nodes ?? []).map(node => node.id as string)), [snapshot.data])
  return (
    <div className="space-y-4">
      {groups.map(group => group.entries.length > 0 && (
        <DiffGroup key={group.title} group={group} present={present} />
      ))}
    </div>
  )
}

function DiffGroup({ group, present }: { group: DiffGroupModel, present: ReadonlySet<string> }) {
  const { t } = useTranslation()
  return (
    <section className="space-y-1.5">
      <h4 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <span aria-hidden className={cn('size-2 shrink-0 rounded-full', statusDot(CHANGE_STATUS[group.kind]))} />
        {t(group.title)}
        <span className="font-medium tabular-nums text-muted-foreground">{group.entries.length}</span>
      </h4>
      <ul className="divide-y divide-border rounded-md border border-border bg-card">
        {group.entries.map(entry => (
          // Type mark then name on one line, the order the Inbox's change list and the detail panel's relation rows use.
          <li key={entry.id} className="flex min-w-0 items-center gap-2 px-2.5 py-1.5 text-xs">
            {group.category === 'node'
              ? <NodeTypeBadge type={entry.type as NodeTypeId} className="shrink-0" />
              : <EdgeTypeMark type={entry.type as EdgeTypeId} />}
            <span className="min-w-0 flex-1 truncate text-foreground">
              {group.category === 'node' && present.has(entry.id)
                ? <NodeReferenceTag nodeId={asNodeId(entry.id)} />
                : entry.label}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** An edge type named the way `NodeTypeBadge` names a node type, a bar in its colour then its label in ink. */
function EdgeTypeMark({ type }: { type: EdgeTypeId }) {
  const palette = usePaletteContext()
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-2xs font-medium text-foreground [font-variant-caps:all-small-caps]">
      <i aria-hidden className="h-[2px] w-3 shrink-0 rounded-full" style={{ background: palette.edgeColor(type) }} />
      {palette.edgeLabel(type)}
    </span>
  )
}

// Newest-first commits list means a higher index == older commit.
function orderByAge(commits: readonly CommitMeta[], a: CommitSha, b: CommitSha): { from: CommitSha, to: CommitSha } {
  const aIdx = commits.findIndex(c => c.sha === a)
  const bIdx = commits.findIndex(c => c.sha === b)
  return aIdx > bIdx ? { from: a, to: b } : { from: b, to: a }
}

function buildDiffGroups(envelope: ModelDiffEnvelope | null): DiffGroupModel[] {
  if (!envelope)
    return []
  const nodesById = indexById([...envelope.snapshot.nodes, ...envelope.removed.nodes])
  const edgesById = indexById([...envelope.snapshot.edges, ...envelope.removed.edges])

  const nodeEntry = (id: string): DiffEntry => {
    const node = nodesById.get(asNodeId(id))
    return { id, label: node?.name ?? id, type: node?.type ?? '' }
  }
  const edgeEntry = (id: string): DiffEntry => {
    const edge = edgesById.get(asEdgeId(id))
    if (!edge)
      return { id, label: id, type: '' }
    const fromName = nodesById.get(edge.fromNodeId)?.name ?? edge.fromNodeId
    const toName = nodesById.get(edge.toNodeId)?.name ?? edge.toNodeId
    return { id, label: `${fromName} → ${toName}`, type: edge.type }
  }

  const collect = (changes: Record<string, ChangeKind>, kind: ChangeKind, project: (id: string) => DiffEntry): DiffEntry[] =>
    Object.entries(changes)
      .filter(([, k]) => k === kind)
      .map(([id]) => project(id))
      .sort((a, b) => a.label.localeCompare(b.label))

  // title holds a translation key, resolved through t() in DiffGroup.
  return [
    { title: 'history.diffGroups.nodesAdded', kind: 'added', category: 'node', entries: collect(envelope.changes.nodes, 'added', nodeEntry) },
    { title: 'history.diffGroups.nodesUpdated', kind: 'updated', category: 'node', entries: collect(envelope.changes.nodes, 'updated', nodeEntry) },
    { title: 'history.diffGroups.nodesRemoved', kind: 'removed', category: 'node', entries: collect(envelope.changes.nodes, 'removed', nodeEntry) },
    { title: 'history.diffGroups.edgesAdded', kind: 'added', category: 'edge', entries: collect(envelope.changes.edges, 'added', edgeEntry) },
    { title: 'history.diffGroups.edgesUpdated', kind: 'updated', category: 'edge', entries: collect(envelope.changes.edges, 'updated', edgeEntry) },
    { title: 'history.diffGroups.edgesRemoved', kind: 'removed', category: 'edge', entries: collect(envelope.changes.edges, 'removed', edgeEntry) },
  ]
}

function countByKind(groups: readonly DiffGroupModel[]): { added: number, updated: number, removed: number, total: number } {
  let added = 0
  let updated = 0
  let removed = 0
  for (const group of groups) {
    if (group.kind === 'added')
      added += group.entries.length
    else if (group.kind === 'updated')
      updated += group.entries.length
    else if (group.kind === 'removed')
      removed += group.entries.length
  }
  return { added, updated, removed, total: added + updated + removed }
}

function envelopeToSource(envelope: ModelDiffEnvelope | null, isLoading: boolean): GraphDataSource {
  if (!envelope) {
    return {
      nodes: [],
      edges: [],
      isLoading,
      isEmpty: !isLoading,
      diff: { nodes: new Map(), edges: new Map() },
    }
  }
  return {
    nodes: envelope.snapshot.nodes,
    edges: envelope.snapshot.edges,
    isLoading: false,
    isEmpty: envelope.snapshot.nodes.length === 0,
    diff: {
      nodes: new Map(Object.entries(envelope.changes.nodes) as [NodeId, ChangeKind][]),
      edges: new Map(Object.entries(envelope.changes.edges) as [EdgeId, ChangeKind][]),
    },
  }
}

function indexById<T extends { id: K }, K extends string>(items: readonly T[]): Map<K, T> {
  const out = new Map<K, T>()
  for (const item of items)
    out.set(item.id, item)
  return out
}

// A file's change as a status family, so it reads like every other status, with its kind said in words.
const FILE_STATUS: Record<FileDiff['status'], string> = {
  added: 'applied',
  removed: 'rejected',
  renamed: 'info',
  updated: 'draft',
}

const FILE_LABEL: Record<FileDiff['status'], TranslationKey> = {
  added: 'history.fileStatus.added',
  removed: 'history.fileStatus.removed',
  renamed: 'history.fileStatus.renamed',
  updated: 'history.fileStatus.updated',
}

function FileDiffRow({ file }: { file: FileDiff }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-border bg-card px-2.5 py-1.5">
      <StatusBadge status={FILE_STATUS[file.status]} label={t(FILE_LABEL[file.status])} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">{file.path}</span>
      {file.previousPath && (
        <span className="w-full truncate text-2xs text-muted-foreground">
          {t('history.fromLabel')}
          {' '}
          <span className="font-mono">{file.previousPath}</span>
        </span>
      )}
    </li>
  )
}

function TagRow({ workspaceId, tag }: { workspaceId: string, tag: TagMeta }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const canWrite = useWorkspacePolicy(workspaceId).can('history.write')
  const remove = useMutation({
    mutationFn: () => api.deleteHistoryTag(workspaceId, tag.name),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.historyTags(workspaceId) })
    },
  })
  return (
    <li className="group/tag flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs">
      <Tag className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="font-semibold text-foreground">{tag.name}</span>
      {tag.note && <span className="truncate text-muted-foreground">{tag.note}</span>}
      {canWrite && (
        // Faded rather than removed until the row is pointed at, so a keyboard can still reach it,
        // and always shown on a narrow window, where there is no pointer to hover with.
        <button
          type="button"
          onClick={() => remove.mutate()}
          disabled={remove.isPending}
          title={t('history.removeTagTooltip')}
          aria-label={t('history.removeTagTooltip')}
          className="ml-auto inline-flex rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-danger-muted hover:text-danger-ink focus-visible:opacity-100 group-hover/tag:opacity-100 max-md:opacity-100"
        >
          <Trash2 className="size-3.5" />
        </button>
      )}
    </li>
  )
}

function RestoreDialog({ open, onOpenChange, workspaceId, sha, subject }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  sha: CommitSha
  subject: string
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const restore = useMutation({
    mutationFn: () => api.restoreCommit(workspaceId, sha),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workspaces', workspaceId] })
      onOpenChange(false)
    },
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('history.restore.title')}</DialogTitle>
          <DialogDescription>{t('history.restore.description', { subject })}</DialogDescription>
        </DialogHeader>
        {restore.isError && (
          <p className="text-xs text-danger-ink">
            {restore.error instanceof Error ? restore.error.message : t('history.restore.failed')}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={restore.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="destructive" onClick={() => restore.mutate()} disabled={restore.isPending}>
            <Check />
            {restore.isPending ? t('history.actions.restoring') : t('history.actions.restore')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function TagDialog({ open, onOpenChange, workspaceId, sha }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  sha: CommitSha
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const create = useMutation({
    mutationFn: () =>
      api.createHistoryTag(workspaceId, { sha, name: name.trim(), ...(note.trim() ? { note: note.trim() } : {}) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.historyTags(workspaceId) })
      setName('')
      setNote('')
      onOpenChange(false)
    },
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('history.tagDialog.title')}</DialogTitle>
          <DialogDescription>{t('history.tagDialog.description')}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim())
              create.mutate()
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="tag-name">{t('common.name')}</Label>
            <Input id="tag-name" value={name} onChange={e => setName(e.target.value)} placeholder={t('history.tagDialog.namePlaceholder')} autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tag-note">
              {t('history.tagDialog.noteLabel')}
              {' '}
              <span className="text-xs text-muted-foreground">{t('history.tagDialog.noteOptional')}</span>
            </Label>
            <Textarea id="tag-note" value={note} onChange={e => setNote(e.target.value)} rows={2} />
          </div>
          {create.isError && (
            <p className="text-xs text-danger-ink">
              {create.error instanceof Error ? create.error.message : t('history.tagDialog.failed')}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>
              <X />
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={!name.trim() || create.isPending}>
              <Plus />
              {create.isPending ? t('history.tagDialog.tagging') : t('history.tagDialog.createTagButton')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function groupTagsBySha(tags: readonly TagMeta[]): Map<string, TagMeta[]> {
  const out = new Map<string, TagMeta[]>()
  for (const tag of tags) {
    const list = out.get(tag.sha) ?? []
    list.push(tag)
    out.set(tag.sha, list)
  }
  return out
}
