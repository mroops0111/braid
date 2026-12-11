import type { AudienceDescriptor, EvidenceDetail, Locale, OutputForm, RunRecord, SessionGroup, SkillManifest } from '@braidhq/schema'
import { formatReference, localize, NODE_REFERENCE_KIND, rendersBlocks } from '@braidhq/schema'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlignLeft, Check, ChevronDown, ChevronRight, Layers, Lock, MapIcon, MessageCircleQuestion, MoreHorizontal, Pencil, Plus, Search, Send, Share2, Trash2, X } from 'lucide-react'
import { DropdownMenu as DropdownPrimitive } from 'radix-ui'
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BlockCanvas, scrollToBlock } from '@/components/blocks/BlockCanvas'
import { BlockOutline } from '@/components/blocks/BlockOutline'
import { RunCost } from '@/components/blocks/RunCost'
import { type TrustSummary, trustSummary } from '@/components/blocks/trustSummary'
import { EmptyState } from '@/components/EmptyState'
import { cardTitle } from '@/components/graph/map/layout'
import { ListRow, ListRowMeta, ListRowTitle } from '@/components/ListRow'
import { PageSentinel } from '@/components/PageSentinel'
import { MentionTextarea } from '@/components/references/MentionTextarea'
import { ReferenceLabel } from '@/components/references/ReferenceLabel'
import { usePeekTarget } from '@/components/references/ReferencePeek'
import { ReferenceText } from '@/components/references/ReferenceText'
import { ShareConversationDialog } from '@/components/ShareConversationDialog'
import { SkillTranscript } from '@/components/SkillTranscript'
import { SurfaceBand } from '@/components/SurfaceBand'
import { CollapseListButton, SurfaceLayout } from '@/components/SurfaceLayout'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { type AnswerView, TRANSCRIPT_VIEW, useAnswerView, visibleBlocks } from '@/lib/blocks/audience'
import { citedNodeIds } from '@/lib/blocks/citedNodes'
import { collectTurns } from '@/lib/blocks/collectBlocks'
import { summariseActivity } from '@/lib/blocks/runActivity'
import { readStats } from '@/lib/blocks/runStats'
import { EvidenceDetailContext, WorkspaceScopeContext } from '@/lib/blocks/WorkspaceScopeContext'
import { useLocaleFormat } from '@/lib/i18n'
import { formOfConversation, useOutputForm } from '@/lib/outputForm'
import { queryKeys, useConversations, useMe, useModelSnapshot, useOntology, useSessionGroup, useSkills, useUsers } from '@/lib/queries'
import { runStore } from '@/lib/runStore'
import { useDebounced } from '@/lib/useDebounced'
import { useGraphNavigation } from '@/lib/useGraphNavigation'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { useConversation, useTurns } from '@/lib/useRun'
import { useSessionShareState } from '@/lib/useSessionShareState'
import { cn } from '@/lib/utils'
import { useWorkspacePolicy } from '@/policy'
import { collapseDuplicateTitles, largestRegions, nodesNamedIn, withoutNode } from './askDerive'

const ASK_CATEGORY = 'ask'
const PROMPT_ID = 'ask-prompt'
// Tailwind's `xl`, the width at which the list, the answer and its outline all fit.
const WIDE_QUERY = '(min-width: 1280px)'
const FORMS: readonly OutputForm[] = ['blocks', 'prose']
// Long enough to wait out a word being typed, short enough that the list keeps up with the reader.
const SEARCH_DELAY_MS = 250

/** A workspace that declares no audiences hides nothing, so `full` is the floor. */
function detailFor(view: AnswerView, audiences: readonly AudienceDescriptor[]): EvidenceDetail {
  return audiences.find(audience => audience.id === view)?.evidenceDetail ?? 'full'
}

/** The run's own accounting, so a reader can see what an answer cost to produce. */
/**
 * The workspace's read surface.
 * An answer is the product, so it holds the page,
 * and the transcript that produced it sits behind a disclosure underneath.
 */
export function AskPage({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const { data: skillsData } = useSkills(workspaceId)

  const askSkill = (skillsData?.items ?? []).find(
    skill => skill.frontmatter.braid.category === ASK_CATEGORY && !skill.frontmatter.braid.hidden,
  )
  // Reading an answer wants the width, so below `xl` an open answer starts with the list of past ones put away.
  // Null until the reader moves the list themselves, after which their choice holds.
  const openTurns = useTurns(workspaceId, askSkill?.id ?? null)
  const wide = useMediaQuery(WIDE_QUERY)
  const [listChoice, setListChoice] = useState<boolean | null>(null)
  const listOpen = listChoice ?? (wide || openTurns.length === 0)

  if (!skillsData)
    return <div className="p-4 text-sm text-muted-foreground">{t('ask.loading')}</div>

  if (!askSkill) {
    return (
      <EmptyState
        icon={MessageCircleQuestion}
        title={t('ask.noSkillTitle')}
        description={t('ask.noSkillDescription')}
      />
    )
  }

  return (
    <div className="flex h-full flex-col">
      <SurfaceLayout
        collapse={{
          collapsed: !listOpen,
          onToggle: next => setListChoice(!next),
          showLabel: t('common.showList'),
        }}
        list={(
          <AnswerList
            workspaceId={workspaceId}
            skill={askSkill}
            onCollapse={() => setListChoice(false)}
          />
        )}
      >
        <Answer workspaceId={workspaceId} skill={askSkill} />
      </SurfaceLayout>
    </div>
  )
}

function AnswerList({ workspaceId, skill, onCollapse }: {
  workspaceId: string
  skill: SkillManifest
  onCollapse: () => void
}) {
  const { t } = useTranslation()
  const activeTurns = useTurns(workspaceId, skill.id)
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  // The server matches the title and the opening question, so the box asks it once the reader pauses rather than per keystroke.
  const searched = useDebounced(query.trim(), SEARCH_DELAY_MS)
  const answers = useConversations(workspaceId, skill.id, searched)
  // Folded over what has loaded, so a title repeated across pages folds once its older conversations arrive.
  const runs = collapseDuplicateTitles(answers.items)
  // Nothing asked at all, as against nothing matching, which only the unfiltered list can say.
  // Judged on the typed text as well as the settled one, so clearing a search keeps the box until the full list answers.
  const noAnswers = query === '' && searched === '' && !answers.isLoading && answers.total === 0
  const isActive = (group: SessionGroup): boolean => activeTurns.includes(group.records[0]?.runId ?? '')

  function toggle(key: string): void {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(key))
        next.delete(key)
      else
        next.add(key)
      return next
    })
  }

  const row = (group: SessionGroup, nested = false) => (
    <AnswerRow
      key={group.groupId}
      workspaceId={workspaceId}
      group={group}
      nested={nested}
      active={isActive(group)}
      onOpen={() => runStore.setTurns(workspaceId, skill.id, group.records.map(record => record.runId))}
    />
  )

  return (
    <>
      <SurfaceBand
        title={t('ask.answersHeading')}
        trailing={(
          <>
            <Button
              variant="ghost"
              size="xs"
              className="[&_svg]:size-3.5"
              onClick={() => runStore.clearTurns(workspaceId, skill.id)}
            >
              <Plus />
              {t('ask.newQuestion')}
            </Button>
            <CollapseListButton label={t('common.hideList')} onCollapse={onCollapse} />
          </>
        )}
      />
      {!noAnswers && (
        <div className="relative shrink-0 border-b border-border px-3 py-2">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder={t('ask.filterPlaceholder')}
            aria-label={t('ask.filterPlaceholder')}
            className="h-8 pl-7 text-xs md:text-xs"
          />
        </div>
      )}
      <div className="flex-1 overflow-y-auto scrollbar-thin">
        {/* Nothing is said while the first page is on its way, so neither empty state flashes before the list. */}
        {answers.isLoading
          ? null
          : noAnswers
            ? (
                <EmptyState icon={MessageCircleQuestion} title={t('ask.noAnswersTitle')} description={t('ask.noAnswers')} />
              )
            : runs.length === 0
              ? <p className="px-4 py-3 text-xs text-muted-foreground">{t('ask.filterNoMatches')}</p>
              : (
                  <ul>
                    {runs.map((run) => {
                      // The open conversation is never folded away, or the list would hide where the reader is.
                      const open = expanded.has(run.key) || run.older.some(isActive)
                      return (
                        <Fragment key={run.key}>
                          {row(run.latest)}
                          {run.older.length > 0 && (
                            <li>
                              <button
                                type="button"
                                aria-expanded={open}
                                onClick={() => toggle(run.key)}
                                className="flex w-full items-center gap-1.5 border-b border-border px-4 py-1.5 text-left text-2xs text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground pointer-coarse:min-h-9"
                              >
                                {open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
                                {open
                                  ? t('ask.hideSameTitle', { count: run.older.length })
                                  : t('ask.showSameTitle', { count: run.older.length })}
                              </button>
                            </li>
                          )}
                          {open && run.older.map(group => row(group, true))}
                        </Fragment>
                      )
                    })}
                  </ul>
                )}
        <PageSentinel
          loaded={answers.items.length}
          total={answers.total}
          hasMore={answers.hasMore}
          loading={answers.isFetchingMore}
          onReach={answers.loadMore}
        />
      </div>
    </>
  )
}

/**
 * One past answer, and the controls for who else may read it.
 *
 * Only the person who asked can lend a conversation out, so the share control is theirs alone,
 * and everyone else sees a marker saying the answer reached them second-hand.
 */
/** A conversation carries one turn per run that did not carry another on. */
function turnCount(group: SessionGroup): number {
  return group.records.filter(record => record.continues === undefined).length
}

/**
 * One past answer, and the actions its author holds over it.
 *
 * Only the person who asked can lend a conversation out,
 * while renaming and deleting follow the same rule the server applies,
 * which lets an owner tidy the workspace history as a whole.
 */
function AnswerRow({ workspaceId, group, active, nested = false, onOpen }: {
  workspaceId: string
  group: SessionGroup
  active: boolean
  /** An earlier conversation under the same title as the row above it, set in so it reads as part of that row. */
  nested?: boolean
  onOpen: () => void
}) {
  const { t } = useTranslation()
  const { formatRelativeTime, formatDateTime } = useLocaleFormat()
  const queryClient = useQueryClient()
  const { data: me } = useMe()
  const { data: users } = useUsers()
  const policy = useWorkspacePolicy(workspaceId)
  const [shareOpen, setShareOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(group.title ?? group.firstPrompt)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!editing)
      setDraft(group.title ?? group.firstPrompt)
  }, [editing, group.title, group.firstPrompt])

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editing])

  const nameOf = (userId: string): string =>
    users?.items.find(user => user.id === userId)?.displayName ?? userId

  const isMine = me !== undefined && group.startedBy === me.id
  const { grantedTo, grantedBy } = useSessionShareState(workspaceId, group.sessionId, group.startedBy)
  // A grant reaches a session, so an orphan run has nothing to hang one on.
  const canShare = group.sessionId !== null && isMine
  // `workspace.manage` is what reaches everybody else's conversations,
  // so the server lets it rename and delete what it did not start.
  const canWrite = isMine || policy.can('workspace.manage')

  // Who a conversation travelled between, said once on the row's own line.
  // A badge saying only that it was shared leaves the reader to guess by whom,
  // and the panel is too narrow to spend on a word that answers nothing.
  const shareNote = grantedBy !== undefined
    ? t('ask.sharedBy', { name: nameOf(grantedBy) })
    : grantedTo.length === 1 && grantedTo[0] !== undefined
      ? t('ask.sharedWith', { name: nameOf(grantedTo[0]) })
      : grantedTo.length > 1
        ? t('ask.sharedWithCount', { count: grantedTo.length })
        : null

  function invalidate(): void {
    // The conversations, titles included, are read under the runs, so one prefix refreshes the list and the open answer.
    void queryClient.invalidateQueries({ queryKey: queryKeys.runs(workspaceId) })
  }

  const rename = useMutation({
    mutationFn: ({ title }: { title: string | null }) => {
      if (!group.sessionId)
        throw new Error('An orphan run has no session to rename.')
      return api.renameSession(workspaceId, group.sessionId, title)
    },
    onSuccess: invalidate,
  })

  const remove = useMutation({
    mutationFn: () => group.sessionId
      ? api.deleteSession(workspaceId, group.sessionId)
      // An orphan row is keyed on its run id, which is all there is to delete.
      : api.deleteRun(workspaceId, group.groupId),
    onSuccess: () => {
      setConfirmOpen(false)
      invalidate()
    },
  })

  function commitRename(): void {
    const next = draft.trim()
    setEditing(false)
    if (!next || next === (group.title ?? group.firstPrompt))
      return
    rename.mutate({ title: next })
  }

  if (editing) {
    return (
      <li className="px-3 py-2">
        <input
          ref={inputRef}
          type="text"
          value={draft}
          onChange={event => setDraft(event.target.value)}
          onBlur={commitRename}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              commitRename()
            }
            else if (event.key === 'Escape') {
              event.preventDefault()
              setDraft(group.title ?? group.firstPrompt)
              setEditing(false)
            }
          }}
          className="w-full rounded border border-input bg-background px-2 py-1 text-xs focus:border-ring focus:outline-none"
          maxLength={200}
        />
      </li>
    )
  }

  // Beside the row rather than inside it, since a button cannot nest in one.
  const menu = canShare || canWrite
    ? (
        <DropdownPrimitive.Root open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownPrimitive.Trigger asChild>
            <button
              type="button"
              title={t('ask.answerActions')}
              aria-label={t('ask.answerActions')}
              className={cn(
                'shrink-0 rounded p-0.5 text-muted-foreground/60 transition-colors duration-150',
                'hover:bg-accent hover:text-foreground',
                menuOpen ? 'inline-flex text-foreground' : 'hidden group-hover/row:inline-flex',
              )}
            >
              <MoreHorizontal className="size-3.5" />
            </button>
          </DropdownPrimitive.Trigger>
          <DropdownPrimitive.Portal>
            <DropdownPrimitive.Content
              align="end"
              sideOffset={4}
              onClick={event => event.stopPropagation()}
              className="z-50 min-w-36 rounded-md border border-border bg-popover p-1 text-xs shadow-md data-[state=open]:animate-in data-[state=open]:fade-in-0"
            >
              {canShare && (
                <DropdownPrimitive.Item
                  className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 outline-none hover:bg-accent focus:bg-accent"
                  onSelect={() => setShareOpen(true)}
                >
                  <Share2 className="size-3.5" />
                  {t('ask.share')}
                </DropdownPrimitive.Item>
              )}
              {canWrite && group.sessionId && (
                <DropdownPrimitive.Item
                  className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 outline-none hover:bg-accent focus:bg-accent"
                  onSelect={() => setEditing(true)}
                >
                  <Pencil className="size-3.5" />
                  {t('ask.rename')}
                </DropdownPrimitive.Item>
              )}
              {canWrite && (
                <>
                  <DropdownPrimitive.Separator className="my-1 h-px bg-border" />
                  <DropdownPrimitive.Item
                    className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-destructive outline-none hover:bg-destructive/10 focus:bg-destructive/10"
                    onSelect={() => setConfirmOpen(true)}
                  >
                    <Trash2 className="size-3.5" />
                    {t('common.delete')}
                  </DropdownPrimitive.Item>
                </>
              )}
            </DropdownPrimitive.Content>
          </DropdownPrimitive.Portal>
        </DropdownPrimitive.Root>
      )
    : null

  return (
    <>
      <ListRow active={active} onClick={onOpen} className={cn('flex-col items-start gap-1', nested && 'pl-9')} trailing={menu}>
        <div className="flex w-full items-start gap-2">
          <ListRowTitle><ReferenceLabel text={group.title ?? group.firstPrompt} /></ListRowTitle>
        </div>
        <ListRowMeta
          parts={[
            shareNote && (
              <span key="share" className="flex min-w-0 items-center gap-1">
                <Share2 className="size-3.5 shrink-0" />
                <span className="truncate">{shareNote}</span>
              </span>
            ),
          ]}
          // Relative, the way Inbox, Build and History list theirs, with the exact time a hover away.
          at={(
            <Tooltip>
              <TooltipTrigger asChild>
                <span>{formatRelativeTime(group.lastStartedAt)}</span>
              </TooltipTrigger>
              <TooltipContent>{formatDateTime(group.lastStartedAt)}</TooltipContent>
            </Tooltip>
          )}
        />
      </ListRow>
      {canShare && group.sessionId && (
        <ShareConversationDialog
          workspaceId={workspaceId}
          sessionId={group.sessionId}
          startedBy={group.startedBy}
          open={shareOpen}
          onOpenChange={setShareOpen}
        />
      )}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('ask.deleteDialogTitle')}</DialogTitle>
            <DialogDescription>
              {t('ask.deleteDialogDescription', { count: turnCount(group) })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmOpen(false)} disabled={remove.isPending}>
              {t('common.cancel')}
            </Button>
            <Button variant="destructive" size="sm" onClick={() => remove.mutate()} disabled={remove.isPending}>
              {remove.isPending ? t('ask.deleting') : t('common.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** The runs that carry another on, which the record holds whatever the log does. */
function carriedOnRuns(records: readonly RunRecord[]): ReadonlySet<string> {
  return new Set(records.filter(record => record.continues !== undefined).map(record => record.runId))
}

/**
 * The question that opened the conversation.
 *
 * A follow-up heads its own section in the canvas, so carrying the latest one up here prints the same sentence twice.
 * A correction is told the gap it must close rather than a question,
 * and is skipped for the same reason it heads no section.
 *
 * Read from the run record.
 * `RUN_STARTED` carries a thread and a run and nothing about what was asked,
 * so a conversation hydrated from the protocol has no event holding it.
 */
function openingQuestion(turnIds: readonly string[], records: readonly RunRecord[]): string | null {
  for (const turnId of turnIds) {
    const record = records.find(entry => entry.runId === turnId)
    if (record && record.continues === undefined)
      return record.args
  }
  return null
}

/** Unsent questions by conversation, kept for the session so a reader can step away and come back to one. */
const drafts = new Map<string, string>()

function Answer({ workspaceId, skill }: { workspaceId: string, skill: SkillManifest }) {
  const { t, i18n } = useTranslation()
  const conversation = useConversation(workspaceId, skill.id)
  // Only the open conversation's runs, which is all the form, the opener and the opening question are read from.
  // Before the agent reports a session, the conversation is keyed on its first run, as the server keys an orphan.
  const { data: session } = useSessionGroup(workspaceId, conversation.sessionId ?? conversation.turnIds[0] ?? null)
  const { data: ontology } = useOntology(workspaceId)
  const policy = useWorkspacePolicy(workspaceId)
  const audiences = ontology?.audiences ?? []
  const [question, setQuestion] = useState('')
  // Each conversation keeps its own unsent draft, so switching answers never carries a half-written question across.
  const draftKey = `${workspaceId}:${conversation.turnIds[0] ?? 'new'}`
  const [draftFor, setDraftFor] = useState(draftKey)
  if (draftFor !== draftKey) {
    drafts.set(draftFor, question)
    setDraftFor(draftKey)
    setQuestion(drafts.get(draftKey) ?? '')
  }
  const [composerFocused, setComposerFocused] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  const running = conversation.phase === 'streaming' || submitting
  const records = session?.records ?? []
  const [requestedForm, setOutputForm] = useOutputForm()
  // A conversation already under way is read in the form its author asked for,
  // so somebody reading one lent to them sees what was made,
  // rather than an answer emptied of the blocks their own habit hides.
  const settledForm = formOfConversation(records, conversation.sessionId)
  const outputForm = settledForm ?? requestedForm
  const turns = collectTurns(conversation.events, carriedOnRuns(records))
  // A conversation that finished without one block answered in its transcript.
  // Runs recorded before the form was kept, and runs that stopped early, say nothing about their form,
  // so what they rendered decides, and every such answer opens on its transcript the same way.
  // A replayed run need not carry its `started` event, so the turns can be empty, and the phase says it has been read.
  const renderedNothing = !running && conversation.turnIds.length > 0 && conversation.phase !== 'idle'
    && turns.every(turn => turn.blocks.length === 0)
  // A run that rendered nothing has no audience to read it as.
  const readableAs = rendersBlocks(outputForm) && !renderedNothing ? audiences : []
  const [view, setView] = useAnswerView(readableAs)
  const openedBy = session?.startedBy ?? null
  const share = useSessionShareState(workspaceId, conversation.sessionId, openedBy)
  // A conversation somebody lent you is read-only.
  // The server already refuses the turn, but it refuses by saying the session is absent,
  // which reads as a bug to someone looking at the transcript it names.
  //
  // `workspace.manage` reads every run and may carry any of them on, so a grant adds nothing to what it already holds,
  // and locking it out would be the lie this block exists to avoid.
  const isBorrowed = share.isBorrowed && !policy.can('workspace.manage')
  // The transcript is not an audience, so it filters nothing.
  const shownTurns = view === TRANSCRIPT_VIEW
    ? turns
    : turns.map(turn => ({ ...turn, blocks: visibleBlocks(turn.blocks, view) }))
  // An answer can be written wholly for other readers, and an empty page would then claim nothing was asked.
  // The canvas says which reader it lacks and offers the readings that do have it.
  const viewLabel = (id: string): string => {
    const audience = readableAs.find(one => one.id === id)
    return audience ? localize(audience.label, i18n.language as Locale) : id
  }
  const unwritten = view !== TRANSCRIPT_VIEW && !running
    && turns.some(turn => turn.blocks.length > 0)
    && shownTurns.every(turn => turn.blocks.length === 0)
    ? {
        audience: viewLabel(view),
        alternatives: readableAs
          .filter(audience => audience.id !== view && turns.some(turn => visibleBlocks(turn.blocks, audience.id).length > 0))
          .map(audience => ({ id: audience.id, label: viewLabel(audience.id) })),
        onSwitch: (next: AnswerView) => setView(next),
      }
    : undefined
  const stats = readStats(conversation.events)
  const askedQuestion = openingQuestion(conversation.turnIds, records)
  const activeRunId = conversation.phase === 'streaming' ? conversation.turnIds.at(-1) ?? null : null
  const toolCalls = conversation.events.filter(event => event.type === 'tool-call').length
  const activity = summariseActivity(conversation.events)
  // Every node the conversation stood on, so the map can show where the answer sits and what is recorded as doubtful nearby.
  const graph = useGraphNavigation()
  const cited = citedNodeIds(turns.flatMap(turn => turn.blocks))
  // Counted from the blocks on the page, so a conflict the reader is sent to is one they can see.
  // The transcript renders no blocks, so it counts the whole answer and has nowhere to send them.
  const trust = trustSummary((view === TRANSCRIPT_VIEW ? turns : shownTurns).flatMap(turn => turn.blocks))
  // The peek takes the outline's room, since rail, list, outline and peek together leave the answer a sliver to read in.
  const peekOpen = usePeekTarget() !== null
  // Nothing asked yet, so there is no reading to choose and nothing to count, only somewhere to begin.
  const hasAnswer = conversation.turnIds.length > 0 || running
  // A finished answer is what the reader came for, so the box for the next question keeps to one line until they use it.
  const composerCollapsed = hasAnswer && !running && !composerFocused && question.length === 0

  function startFrom(nodeId: string): void {
    const reference = formatReference({ kind: NODE_REFERENCE_KIND, id: nodeId })
    // A region already in the question is taken back out, so the chip works as a toggle.
    if (nodesNamedIn(question).has(nodeId)) {
      setQuestion(withoutNode(question, nodeId))
      document.getElementById(PROMPT_ID)?.focus()
      return
    }
    const token = `${reference} `
    const next = question.trim() ? `${question.trimEnd()} ${token}` : token
    setQuestion(next)
    // The value lands on the next render, so the caret is placed after it.
    requestAnimationFrame(() => {
      const box = document.getElementById(PROMPT_ID)
      if (box instanceof HTMLTextAreaElement) {
        box.focus()
        box.setSelectionRange(next.length, next.length)
      }
    })
  }

  const cancel = useMutation({
    mutationFn: () => activeRunId ? api.cancelRun(workspaceId, activeRunId) : Promise.resolve(),
  })

  async function send(): Promise<void> {
    const asked = question.trim()
    if (!asked || running)
      return
    setQuestion('')
    setSubmitting(true)
    setLocalError(null)
    try {
      await runStore.startTurn({
        workspaceId,
        skillId: skill.id,
        question: asked,
        ...(conversation.sessionId ? { resumeSessionId: conversation.sessionId } : {}),
        outputForm,
      })
    }
    catch (error) {
      setLocalError(error instanceof Error ? error.message : String(error))
    }
    finally {
      setSubmitting(false)
    }
  }

  // A run that missed its output contract is resumed by the server,
  // so a turn can appear that this client never started.
  // Adopt it, or the correction's blocks never reach the canvas.
  //
  // Keyed on the run ids rather than on the live turn list, because adopting changes that list,
  // and depending on what you mutate re-fires forever.
  const sessionId = conversation.sessionId
  const sessionRunIds = records
    .filter(record => sessionId !== null && record.sessionId === sessionId)
    .map(record => record.runId)
    .join(',')
  useEffect(() => {
    if (sessionRunIds.length === 0)
      return
    const known = new Set(runStore.getTurns(workspaceId, skill.id))
    for (const runId of sessionRunIds.split(',')) {
      if (!known.has(runId))
        runStore.pushTurn(workspaceId, skill.id, runId)
    }
  }, [sessionRunIds, workspaceId, skill.id])

  const error = localError ?? conversation.error ?? null

  return (
    // A size container, so the composer lays out by the column's width, which the reference peek narrows too.
    <div className="@container/answer flex min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex min-h-11 shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-2.5 sm:gap-4 sm:px-5">
        <div className="min-w-0 flex-1">
          {askedQuestion
            ? <p className="line-clamp-2 text-sm leading-relaxed text-foreground"><ReferenceText text={askedQuestion} /></p>
            : <p className="text-sm text-muted-foreground">{t('ask.placeholderHeading')}</p>}
          {hasAnswer && <TrustLine trust={trust} canJump={view !== TRANSCRIPT_VIEW} />}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {graph && !running && cited.length > 0 && (
            // Narrower than the outline needs, the button keeps only its icon so the question keeps its width.
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="sm" className="h-9" onClick={() => graph.focusNodes(cited, askedQuestion ?? t('ask.mapOrigin'))}>
                  <MapIcon />
                  <span className="sr-only xl:not-sr-only">{t('ask.showOnMap', { count: cited.length })}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent className="xl:hidden">{t('ask.showOnMap', { count: cited.length })}</TooltipContent>
            </Tooltip>
          )}
          {activeRunId && (
            <Button variant="ghost" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
              <X />
              {cancel.isPending ? t('common.cancelling') : t('common.cancel')}
            </Button>
          )}
        </div>
      </header>

      {/* A run that rendered nothing leaves one view, the one it wrote,
          and a toggle offering a single choice is a control that does nothing. */}
      {hasAnswer && readableAs.length > 0 && (
        <SurfaceBand className="px-4">
          <ViewToggle value={view} onChange={setView} audiences={readableAs} toolCalls={toolCalls} />
        </SurfaceBand>
      )}

      {!hasAnswer
        ? <StartingPoints workspaceId={workspaceId} onPick={startFrom} question={question} />
        : view === TRANSCRIPT_VIEW
          ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <SkillTranscript events={[...conversation.events]} error={error} running={running} />
                <RunCost stats={stats} />
              </div>
            )
          : (
              <WorkspaceScopeContext value={workspaceId}>
                <EvidenceDetailContext value={detailFor(view, audiences)}>
                  <div className="flex min-h-0 flex-1">
                    <BlockCanvas
                      turns={shownTurns}
                      running={running}
                      activity={activity}
                      unwritten={unwritten}
                      scrollKey={conversation.sessionId ? `${workspaceId}:${skill.id}:${conversation.sessionId}:${view}` : null}
                    />
                    {!peekOpen && <BlockOutline blocks={shownTurns.flatMap(turn => turn.blocks)} />}
                  </div>
                </EvidenceDetailContext>
              </WorkspaceScopeContext>
            )}

      {isBorrowed && (
        <div className="flex shrink-0 items-start gap-2 border-t border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          <Lock className="mt-0.5 size-3.5 shrink-0" />
          <span>{t('ask.sharedReadOnlyNotice')}</span>
        </div>
      )}
      {/* One row at every width: the box gives up width before the reading area gives up height. */}
      <div
        className="flex shrink-0 items-end gap-2 border-t border-border px-4 py-2.5"
        onFocus={() => setComposerFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setComposerFocused(false)
        }}
      >
        <MentionTextarea
          id={PROMPT_ID}
          className="min-w-0 flex-1"
          rows={composerCollapsed ? 1 : 4}
          // One line holds a short prompt, where the full one would wrap out of sight.
          placeholder={isBorrowed ? t('ask.sharedPlaceholder') : composerCollapsed ? t('ask.followUpPlaceholder') : t('ask.inputPlaceholder')}
          value={question}
          onChange={setQuestion}
          disabled={running || isBorrowed}
          onKeyDown={(event) => {
            // An IME confirming a CJK candidate also sends Enter, so composing input must never submit.
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !running && !isBorrowed) {
              event.preventDefault()
              void send()
            }
          }}
        />
        <FormMenu
          value={outputForm}
          onChange={setOutputForm}
          settled={settledForm !== null}
          disabled={running || isBorrowed}
        />
        <Button size="sm" className="h-9" disabled={running || isBorrowed || !question.trim()} onClick={() => void send()}>
          <Send />
          {running ? t('ask.asking') : t('ask.send')}
        </Button>
      </div>
    </div>
  )
}

/**
 * How far the answer can be trusted, under the question it answers.
 *
 * Kept in the header rather than the outline, so every width shows it.
 * A count of conflicts is only said once something was checked, since "none" from nothing checked would claim more than the answer did.
 */
function TrustLine({ trust, canJump }: { trust: TrustSummary, canJump: boolean }) {
  const { t } = useTranslation()
  const parts: ReactNode[] = []
  if (trust.traced)
    parts.push(<span key="sources">{t('ask.trust.sources', { count: trust.sources })}</span>)
  if (trust.conflicts > 0 || trust.consistent > 0) {
    const label = t('ask.trust.conflicts', { count: trust.conflicts })
    const firstConflict = trust.firstConflictId
    parts.push(trust.conflicts > 0
      ? (
          <span key="conflicts" className="inline-flex items-center gap-1.5">
            {/* The same mark a conflict wears on the map and in the outline. */}
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-signal ring-1 ring-signal-border" />
            {canJump && firstConflict
              ? (
                  <button
                    type="button"
                    onClick={() => scrollToBlock(firstConflict)}
                    className="rounded-sm font-medium text-foreground underline decoration-muted-foreground underline-offset-2 transition-colors duration-150 hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {label}
                  </button>
                )
              : <span className="font-medium text-foreground">{label}</span>}
          </span>
        )
      // Findings that agree, with none in conflict, read as agreement, which "0 conflicts" would bury as an absence.
      : (
          <span key="consistent" className="inline-flex items-center gap-1 text-success-ink">
            <Check aria-hidden className="size-3.5 shrink-0" />
            {t('ask.trust.consistent', { count: trust.consistent })}
          </span>
        ))
  }
  // What was read and left out is a detail of the search trail, which the trail itself states.
  if (parts.length === 0)
    return null
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs text-muted-foreground">
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 && <span aria-hidden>·</span>}
          {part}
        </Fragment>
      ))}
    </p>
  )
}

const STARTING_POINT_LIMIT = 6

/**
 * Where a first question can begin, before there is an answer to read.
 *
 * The largest regions of the domain, weighed the way the map weighs them,
 * each of which puts a mention of itself in the question box rather than asking anything on the reader's behalf.
 */
function StartingPoints({ workspaceId, onPick, question }: { workspaceId: string, onPick: (nodeId: string) => void, question: string }) {
  const { t } = useTranslation()
  const { data: snapshot } = useModelSnapshot(workspaceId)
  const { data: ontology } = useOntology(workspaceId)
  const regions = useMemo(
    () => largestRegions(snapshot?.nodes ?? [], snapshot?.edges ?? [], ontology?.nodeTypes ?? [], STARTING_POINT_LIMIT),
    [snapshot, ontology],
  )
  const named = useMemo(() => nodesNamedIn(question), [question])
  if (regions.length === 0)
    return <div className="flex-1" />
  return (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin px-4 py-5 sm:px-6">
      <h2 className="text-xs font-medium text-muted-foreground">{t('ask.startingPoints')}</h2>
      <ul className="mt-2.5 flex max-w-2xl flex-wrap gap-2">
        {regions.map((region) => {
          // Already in the question, so it shows as taken, and pressing it again takes the region back out.
          const picked = named.has(region.id)
          return (
            <li key={region.id} className="min-w-0">
              <button
                type="button"
                aria-pressed={picked}
                onClick={() => onPick(region.id)}
                aria-label={t('ask.startFrom', { name: region.name })}
                className={cn(
                  'flex h-8 max-w-full items-center gap-2 rounded-md border px-2.5 text-xs transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:h-9',
                  picked
                    ? 'border-rule bg-accent text-foreground hover:bg-card'
                    : 'border-border bg-card text-foreground hover:bg-accent',
                )}
              >
                {picked && <Check aria-hidden className="size-3.5 shrink-0" />}
                <span className="truncate">{cardTitle(region.name)}</span>
                <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{t('ask.regionSize', { count: region.size })}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/**
 * Which form the next run produces.
 *
 * Beside the question rather than in a setting,
 * because it decides what the run is charged for and cannot be changed once the answer exists.
 * Folded into a small menu, since it is set once per conversation and the row is the reading area's to give.
 */
function FormMenu({ value, onChange, settled, disabled }: {
  value: OutputForm
  onChange: (next: OutputForm) => void
  settled: boolean
  disabled: boolean
}) {
  const { t } = useTranslation()
  const label = t('ask.form.current', { form: t(`ask.form.${value}`) })
  return (
    <DropdownPrimitive.Root>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownPrimitive.Trigger asChild>
            <Button variant="outline" size="icon" className="size-9 text-muted-foreground" disabled={disabled} aria-label={label}>
              {rendersBlocks(value) ? <Layers /> : <AlignLeft />}
            </Button>
          </DropdownPrimitive.Trigger>
        </TooltipTrigger>
        <TooltipContent side="top">{label}</TooltipContent>
      </Tooltip>
      <DropdownPrimitive.Portal>
        <DropdownPrimitive.Content
          align="end"
          side="top"
          sideOffset={6}
          className="z-50 w-64 rounded-md border border-border bg-popover p-1 text-xs shadow-md data-[state=open]:animate-in data-[state=open]:fade-in-0"
        >
          <DropdownPrimitive.Label className="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
            {t('ask.form.menuTitle')}
          </DropdownPrimitive.Label>
          <DropdownPrimitive.RadioGroup value={value} onValueChange={next => onChange(next as OutputForm)}>
            {FORMS.map(form => (
              <DropdownPrimitive.RadioItem
                key={form}
                value={form}
                disabled={settled}
                className="flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 outline-none hover:bg-accent focus:bg-accent data-[disabled]:cursor-default data-[disabled]:hover:bg-transparent"
              >
                {rendersBlocks(form) ? <Layers className="mt-0.5 size-3.5 shrink-0" /> : <AlignLeft className="mt-0.5 size-3.5 shrink-0" />}
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-foreground">{t(`ask.form.${form}`)}</span>
                  <span className="mt-0.5 block text-2xs leading-relaxed text-muted-foreground">{t(`ask.form.${form}Hint`)}</span>
                </span>
                <span className="mt-0.5 size-3.5 shrink-0">
                  <DropdownPrimitive.ItemIndicator>
                    <Check className="size-3.5" />
                  </DropdownPrimitive.ItemIndicator>
                </span>
              </DropdownPrimitive.RadioItem>
            ))}
          </DropdownPrimitive.RadioGroup>
          {settled && (
            <p className="mt-1 border-t border-border px-2 pt-1.5 pb-1 text-2xs text-muted-foreground">{t('ask.form.settled')}</p>
          )}
        </DropdownPrimitive.Content>
      </DropdownPrimitive.Portal>
    </DropdownPrimitive.Root>
  )
}

function ViewToggle({ value, onChange, audiences, toolCalls }: {
  value: AnswerView
  onChange: (next: AnswerView) => void
  audiences: readonly AudienceDescriptor[]
  toolCalls: number
}) {
  const { t, i18n } = useTranslation()
  return (
    <Tabs value={value} onValueChange={next => onChange(next as AnswerView)}>
      <TabsList variant="line">
        {/* The description rides on `title` rather than a Tooltip wrapper.
            Wrapping a trigger stopped Radix marking it selected, and a tab
            that never looks active is worse than a plainer hover. */}
        {audiences.map((audience) => {
          const label = localize(audience.label, i18n.language as Locale)
          return (
            <TabsTrigger
              key={audience.id}
              value={audience.id}
              // `title` gives the hover description, and would otherwise become the accessible name,
              // so the short label is pinned explicitly.
              aria-label={label}
              {...(audience.description ? { title: audience.description } : {})}
            >
              {label}
            </TabsTrigger>
          )
        })}
        <TabsTrigger value={TRANSCRIPT_VIEW} className="gap-1.5">
          {t('common.recordView.transcript')}
          {toolCalls > 0 && <span className="text-muted-foreground">{toolCalls}</span>}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  )
}
