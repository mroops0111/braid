import type { DocumentGroup, EmittedBlock, GeneratedView, Locale, NodeId, NodeTypeId, ViewFormDescriptor, ViewFormId, ViewKind } from '@braidhq/schema'
import { isViewSubject, localize } from '@braidhq/schema'
import { useQueryClient } from '@tanstack/react-query'
import { FileText, Plus, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { blockAnchorId } from '@/components/blocks/BlockCanvas'
import { BlockOutline } from '@/components/blocks/BlockOutline'
import { renderBlock } from '@/components/blocks/renderBlock'
import { EmptyState } from '@/components/EmptyState'
import { NodeTypeBadge } from '@/components/graph/NodeTypeBadge'
import { PaletteProvider, usePalette } from '@/components/graph/usePalette'
import { ListRow, ListRowMeta, ListRowTitle } from '@/components/ListRow'
import { PageSentinel } from '@/components/PageSentinel'
import { StatusBadge } from '@/components/StatusBadge'
import { SurfaceBand } from '@/components/SurfaceBand'
import { SurfaceLayout } from '@/components/SurfaceLayout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api } from '@/lib/api'
import { EvidenceDetailContext, WorkspaceScopeContext } from '@/lib/blocks/WorkspaceScopeContext'
import { decodeEntities } from '@/lib/entities'
import { useLocale } from '@/lib/i18n'
import { useCanWriteDocuments } from '@/lib/landingSurface'
import { queryKeys, useDocuments, useModelSnapshot, useOntology, useView, useViewKinds } from '@/lib/queries'
import { runStore } from '@/lib/runStore'
import { useDebounced } from '@/lib/useDebounced'
import { useRun } from '@/lib/useRun'
import { formsOf, shelvesOf } from '@/lib/views'
import { WriteDocumentDialog } from './documents/WriteDocumentDialog'

/** The form a reader last opened for each document, kept for the session, keyed by the document's kind and subject. */
const lastRead = new Map<string, string>()
// Long enough to wait out a word being typed, short enough that the list keeps up with the reader.
const SEARCH_DELAY_MS = 250

function groupKey(group: Pick<DocumentGroup, 'kind' | 'subject'>): string {
  return `${group.kind}/${group.subject}`
}

export function DocumentsPage({ workspaceId, onSelectNode }: {
  workspaceId: string
  onSelectNode: (nodeId: NodeId) => void
}) {
  const { t } = useTranslation()
  const { locale } = useLocale()
  const queryClient = useQueryClient()
  const kinds = useViewKinds()
  const snapshot = useModelSnapshot(workspaceId)
  const ontology = useOntology(workspaceId)

  const [openPath, setOpenPath] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [writing, setWriting] = useState(false)
  const [runId, setRunId] = useState<string | null>(null)
  const run = useRun(workspaceId, runId)
  // The server matches the subject's name and id, so the box asks it once the reader pauses rather than per keystroke.
  const searched = useDebounced(query.trim(), SEARCH_DELAY_MS)
  const documents = useDocuments(workspaceId, searched)

  const groups = documents.items
  const nameById = useMemo(
    () => new Map((snapshot.data?.nodes ?? []).map(node => [node.id as string, node.name])),
    [snapshot.data],
  )
  const typeById = useMemo(
    () => new Map((snapshot.data?.nodes ?? []).map(node => [node.id as string, node.type])),
    [snapshot.data],
  )

  // A document is only on disk once the run that wrote it has finished,
  // so the list is asked again then rather than on every event.
  useEffect(() => {
    if (runId === null || run?.phase === 'streaming')
      return
    setRunId(null)
    void queryClient.invalidateQueries({ queryKey: queryKeys.views(workspaceId) })
    if (openPath !== null)
      void queryClient.invalidateQueries({ queryKey: queryKeys.view(workspaceId, openPath) })
  }, [run?.phase, runId, workspaceId, openPath, queryClient])

  // Held once found, so a search the open document no longer matches narrows the list without closing what is being read.
  const [heldGroup, setHeldGroup] = useState<DocumentGroup | undefined>(undefined)
  const listedGroup = groups.find(group => group.views.some(view => view.path === openPath))
  if (listedGroup !== undefined && listedGroup !== heldGroup)
    setHeldGroup(listedGroup)
  const openGroup = listedGroup ?? (heldGroup?.views.some(view => view.path === openPath) ? heldGroup : undefined)
  // Remembered as the reader moves between forms, so returning to this document from the list reopens the one they were reading.
  useEffect(() => {
    if (openGroup && openPath)
      lastRead.set(groupKey(openGroup), openPath)
  }, [openGroup, openPath])
  const open = openGroup?.views.find(view => view.path === openPath)

  // What any registered kind will take as a subject, which is what decides whether this workspace can hold a document.
  const writable = useMemo(
    () => (kinds.data?.items ?? []).some(kind =>
      (ontology.data?.nodeTypes ?? []).some(type =>
        isViewSubject(kind.subjects, type)
        && (snapshot.data?.nodes ?? []).some(node => node.type === type.id))),
    [kinds.data, ontology.data, snapshot.data],
  )

  // Shelved by what kind of thing each document is about, which the ontology already says,
  // so nobody files anything by hand to stop this being one long column.
  const shelves = useMemo(() => {
    const nodeById = new Map((snapshot.data?.nodes ?? []).map(node => [node.id as string, node]))
    const labelByType = new Map(
      (ontology.data?.nodeTypes ?? []).map(type => [type.id as string, localize(type.label, locale)]),
    )
    const kindOf = (subject: string) => {
      const type = nodeById.get(subject)?.type
      return type === undefined ? undefined : { id: type as string, label: labelByType.get(type) ?? type }
    }
    return shelvesOf(groups, kindOf)
  }, [groups, snapshot.data, ontology.data, locale])

  async function write(kind: ViewKind, form: ViewFormId, subject: NodeId, asked: Record<string, string>): Promise<void> {
    const started = await api.generateView(workspaceId, { kind, form, subject, asked })
    runStore.loadRun(workspaceId, started.runId, `${kind}:${form}`)
    setRunId(started.runId)
    setOpenPath(null)
    setWriting(false)
  }

  const busy = runId !== null
  const canWrite = useCanWriteDocuments(workspaceId)

  // Three situations read as one blank column, and each has a different next move.
  // Build the graph, write the first document, or widen what was typed.
  const empty = !writable
    ? { title: t('documents.noSubjects.title'), description: t('documents.noSubjects.description') }
    : documents.total === 0 && searched === ''
      ? { title: t('documents.empty.title'), description: t('documents.empty.description') }
      : { title: t('documents.noMatches.title'), description: t('documents.noMatches.description') }

  return (
    <div className="flex h-full flex-col">
      <SurfaceLayout
        list={(
          <>
            <SurfaceBand
              title={t('documents.listHeading')}
              count={documents.isLoading ? undefined : { loaded: documents.items.length, total: documents.total }}
              trailing={(
                <Button
                  variant="ghost"
                  size="xs"
                  className="[&_svg]:size-3.5"
                  disabled={busy || !writable || !canWrite}
                  onClick={() => setWriting(true)}
                >
                  <Plus />
                  {busy ? t('documents.writing') : t('documents.write')}
                </Button>
              )}
            />
            {/* Below the band rather than in it, so the list keeps its name at every width, as Ask's list does. */}
            <div className="shrink-0 border-b border-border px-2 py-1.5">
              <Input
                value={query}
                placeholder={t('documents.filterPlaceholder')}
                className="h-8 w-full border-0 bg-transparent px-1 text-xs shadow-none"
                onChange={event => setQuery(event.target.value)}
              />
            </div>
            {/* The empty state shares this box instead of sitting below it, */}
            {/* since two flex-1 siblings split the column and leave it low. */}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {/* Nothing is said while the first page is on its way, so the empty state does not flash before the list. */}
              {shelves.length === 0 && !documents.isLoading && (
                <EmptyState icon={FileText} title={empty.title} description={empty.description} />
              )}
              {shelves.map(shelf => (
                <section key={shelf.typeId}>
                  {shelves.length > 1 && (
                    <h3 className="sticky top-0 z-10 border-b border-border bg-background px-4 py-1.5 text-xs font-medium text-muted-foreground">
                      {shelf.label}
                    </h3>
                  )}
                  <ul>
                    {shelf.groups.map(group => (
                      <DocumentRow
                        key={groupKey(group)}
                        group={group}
                        name={nameById.get(group.subject) ?? group.subject}
                        forms={formsOf(kinds.data?.items ?? [], group.kind)}
                        openPath={openPath}
                        onOpen={setOpenPath}
                        locale={locale}
                        staleLabel={t('documents.stale')}
                      />
                    ))}
                  </ul>
                </section>
              ))}
              <PageSentinel
                loaded={documents.items.length}
                total={documents.total}
                hasMore={documents.hasMore}
                loading={documents.isFetchingMore}
                onReach={documents.loadMore}
              />
            </div>
          </>
        )}
      >
        {open === undefined
          ? (
              <EmptyState
                icon={FileText}
                title={t('documents.noSelection.title')}
                description={t('documents.noSelection.description')}
              />
            )
          : (
              <DocumentReader
                workspaceId={workspaceId}
                view={open}
                siblings={openGroup?.views ?? [open]}
                forms={formsOf(kinds.data?.items ?? [], open.kind)}
                subject={{ name: nameById.get(open.subject) ?? open.subject, type: typeById.get(open.subject) }}
                locale={locale}
                busy={busy}
                onOpen={setOpenPath}
                onSelectNode={onSelectNode}
                canWrite={canWrite}
                onRegenerate={() => write(open.kind, open.form, open.subject, {})}
              />
            )}
      </SurfaceLayout>

      {writing && (
        <WriteDocumentDialog
          kinds={kinds.data?.items ?? []}
          nodes={snapshot.data?.nodes ?? []}
          nodeTypes={ontology.data?.nodeTypes ?? []}
          onClose={() => setWriting(false)}
          onWrite={write}
        />
      )}
    </div>
  )
}

function DocumentRow({ group, name, forms, openPath, onOpen, locale, staleLabel }: {
  group: DocumentGroup
  name: string
  forms: readonly ViewFormDescriptor[]
  openPath: string | null
  onOpen: (path: string) => void
  locale: Locale
  staleLabel: string
}) {
  const active = group.views.some(view => view.path === openPath)
  const [first] = group.views
  if (first === undefined)
    return null
  // The form open now, else the one last read, else the first, so coming back to a document picks up where the reader was.
  const resume = group.views.find(view => view.path === openPath) ?? group.views.find(view => view.path === lastRead.get(groupKey(group))) ?? first

  return (
    <ListRow active={active} onClick={() => onOpen(resume.path)}>
      {/* Title first and its facts beneath, as every list in Studio reads.
          The forms are named here and switched above the document, so a form is chosen in one place. */}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <ListRowTitle>{name}</ListRowTitle>
        <ListRowMeta
          parts={[
            group.stale && <StatusBadge key="stale" status="awaitingDecision" label={staleLabel} className="shrink-0" />,
            ...group.views.map(view => <span key={view.path} className="shrink-0">{labelOf(forms, view, locale)}</span>),
          ]}
        />
      </div>
    </ListRow>
  )
}

function DocumentReader({ workspaceId, view, siblings, forms, subject, locale, busy, canWrite, onOpen, onSelectNode, onRegenerate }: {
  workspaceId: string
  view: GeneratedView
  /** Every form written about this subject, this one included. */
  siblings: readonly GeneratedView[]
  forms: readonly ViewFormDescriptor[]
  subject: { name: string, type: NodeTypeId | undefined }
  locale: Locale
  busy: boolean
  canWrite: boolean
  onOpen: (path: string) => void
  onSelectNode: (nodeId: NodeId) => void
  onRegenerate: () => void
}) {
  const { t } = useTranslation()
  const blocks = useView(workspaceId, view.path).data?.blocks
  const palette = usePalette(workspaceId)
  // A document's index is its section headings, which is where a reader wants to jump.
  // Every block in the index would list each untitled paragraph by its kind, a column of "Answer" and "Section".
  // The writer often opens with the subject's own name as its first title, and the page should not say it twice,
  // so the header always carries the name and the opening block gives its copy up.
  // Either form then reads the same way: type mark, bold title, id, rule.
  const shown = useMemo(
    () => (blocks ?? []).map((entry, index) => {
      if (index > 0 || entry.block.title === undefined || decodeEntities(entry.block.title) !== subject.name)
        return entry
      const { title: _restated, ...untitled } = entry.block
      return { ...entry, block: untitled as typeof entry.block }
    }),
    [blocks, subject.name],
  )
  // The opening, whatever block it is, is the first stretch of the document, so the index starts there,
  // named by its own title or, when it gave that up to the header, as the overview it is.
  const outline = useMemo(
    () => shown.flatMap((entry, index): EmittedBlock[] => {
      if (entry.block.call === 'showSection')
        return [{ ...entry, block: { ...entry.block, title: decodeEntities(entry.block.heading) } }]
      if (index === 0)
        return [{ ...entry, block: { ...entry.block, title: entry.block.title === undefined ? t('documents.overview') : decodeEntities(entry.block.title) } }]
      return []
    }),
    [shown, t],
  )

  return (
    <PaletteProvider value={palette}>
      <SurfaceBand
        trailing={(
          <Button size="xs" variant="ghost" className="[&_svg]:size-3.5" disabled={busy || !canWrite} onClick={onRegenerate}>
            <RefreshCw />
            {busy ? t('documents.writing') : t('documents.regenerate')}
          </Button>
        )}
      >
        {/* The forms of one subject as tabs, the same underline tabs Ask uses for its readings. */}
        <Tabs value={view.path} onValueChange={onOpen}>
          <TabsList variant="line">
            {siblings.map(sibling => (
              <TabsTrigger key={sibling.path} value={sibling.path}>
                {labelOf(forms, sibling, locale)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </SurfaceBand>
      {view.stale && (
        // Being out of date is worth saying once, in the family for what waits on a person, not worth shouting.
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-attention-border bg-attention-muted px-4 py-2 text-xs">
          <span className="flex items-center gap-1.5 font-semibold text-attention-ink">
            <span aria-hidden className="size-2 rounded-full bg-attention" />
            {t('documents.stale')}
          </span>
          <span className="text-foreground">{t('documents.staleNotice')}</span>
        </div>
      )}
      {/* The same scope a run's blocks are drawn in, so a block naming
          node ids resolves them against this workspace's graph rather
          than reporting that it holds none of them. */}
      <WorkspaceScopeContext value={workspaceId}>
        <EvidenceDetailContext value="full">
          <div className="flex min-h-0 flex-1">
            {/* Keyed by the form, so switching from the reference to the tutorial opens it at its top, not where the other was read to. */}
            <div key={view.path} className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
              {/* A reading column near seventy characters, centred in whatever width the window gives it. */}
              <article className="mx-auto flex w-full max-w-[44rem] flex-col gap-5 px-6 py-6">
                <header className="flex flex-col items-start gap-1.5 border-b border-rule pb-4">
                  {subject.type !== undefined && <NodeTypeBadge type={subject.type} />}
                  <h1 className="text-base font-semibold leading-snug text-foreground">{subject.name}</h1>
                  <button
                    type="button"
                    className="font-mono text-2xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                    onClick={() => onSelectNode(view.subject)}
                  >
                    {view.subject}
                  </button>
                </header>
                {/* Nothing while it is still being fetched. A line saying so
                    would flash and leave, which reads as a fault rather than
                    as the wait it is. */}
                {shown.map(entry => (
                  <div key={entry.id} id={blockAnchorId(entry.id)} tabIndex={-1} className="scroll-mt-6 outline-none">
                    {renderBlock(entry.block)}
                  </div>
                ))}
              </article>
            </div>
            {/* The index Ask keeps beside an answer, so a long document can be navigated the same way. */}
            {outline.length > 1 && <BlockOutline blocks={outline} />}
          </div>
        </EvidenceDetailContext>
      </WorkspaceScopeContext>
    </PaletteProvider>
  )
}

function labelOf(
  forms: readonly ViewFormDescriptor[],
  view: GeneratedView,
  locale: Locale,
): string {
  const form = forms.find(one => one.id === view.form)
  return form === undefined ? view.form : localize(form.label, locale)
}
