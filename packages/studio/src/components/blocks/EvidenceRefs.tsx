import type { BlockRef } from '@braidhq/schema'
import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ChevronDown, ChevronRight, ExternalLink, FileText, ShieldQuestion } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '@/lib/api'
import { useEvidenceDetail, useWorkspaceScope } from '@/lib/blocks/WorkspaceScopeContext'
import { cn } from '@/lib/utils'
import { HintText } from './HintText'

// A file whose name says nothing about the document it holds.
// The folder around it carries the title, the convention for a spec per folder.
const GENERIC_FILE_NAMES = new Set(['index', 'readme', 'main', 'doc', 'spec'])

/**
 * The name a reader would use for the document a reference points into.
 *
 * The last path segment is usually it, but a spec kept as a folder with an `index.md` inside is called "index",
 * which names every such spec identically, and drops the one segment that identified it.
 */
function documentName(uri: string): string {
  const segments = uri.split('/').filter(Boolean)
  const fileName = segments.at(-1) ?? uri
  const withoutExtension = fileName.replace(/\.[a-z0-9]+$/i, '')
  if (!GENERIC_FILE_NAMES.has(withoutExtension.toLowerCase()))
    return withoutExtension
  return segments.at(-2) ?? withoutExtension
}

/**
 * The same reference, named the way this reader recognises it.
 *
 * A summary reader is told which document and which section, since a path and a line range say nothing to them,
 * and a full path is mostly noise.
 * The reference is not hidden, only spelled differently.
 */
function summariseLocation(ref: BlockRef): ReactNode {
  const { uri, anchor } = ref.reference.location
  const readable = documentName(uri)
  if (!anchor)
    return <LocationPart text={readable} />
  return (
    <>
      <LocationPart text={readable} />
      {' · '}
      <LocationPart text={anchor} />
    </>
  )
}

/** A name with a code mark in it, such as `share_setting` or `L12-30`, rather than a title written as words. */
const CODE_LIKE = /^[\x21-\x7E]+(?: [\x21-\x7E]+)*$/
const CODE_MARK = /[_./:#()\d]/

/** A file name or code location is set in mono, as every id is, and a document's title stays in the body face. */
function LocationPart({ text }: { text: string }) {
  return CODE_LIKE.test(text) && CODE_MARK.test(text) ? <span className="font-mono">{text}</span> : <>{text}</>
}

/**
 * A link to the canonical copy, when the source's loader can address one.
 *
 * The inline text is the local mirror we already have.
 * This is the document in the browser and the code in its hosted repository,
 * which is where a reader acts on evidence rather than just reads it.
 * Hosted targets forbid framing, and the reader's own session lives in their browser, so it opens a new tab.
 */
function CanonicalLink({ reference }: { reference: BlockRef['reference'] }) {
  const { t } = useTranslation()
  const workspaceId = useWorkspaceScope()
  // Resolved when the reader points at it, never on render.
  // One answer carries dozens of references, and resolving every one on mount saturates the per-host connection pool,
  // which stalls every later request.
  const [wanted, setWanted] = useState(false)
  const { data } = useQuery({
    queryKey: ['source-ref-url', workspaceId, reference.sourceId, reference.location],
    queryFn: () => api.resolveSourceRefUrl(workspaceId!, reference.sourceId, reference.location),
    enabled: wanted && workspaceId !== null,
    staleTime: 5 * 60 * 1000,
  })

  // Resolved to nothing means this source has no host, so there is no link.
  if (wanted && data !== undefined && data.url === null)
    return null

  const shared = 'mt-0.5 inline-flex shrink-0 text-muted-foreground transition-colors duration-150 hover:text-primary'
  const want = (): void => setWanted(true)

  return data?.url
    ? (
        <a href={data.url} target="_blank" rel="noreferrer" title={t('blocks.evidence.openCanonical')} className={shared}>
          <ExternalLink className="size-3.5" />
        </a>
      )
    : (
        <span onMouseEnter={want} onFocus={want} title={t('blocks.evidence.openCanonical')} className={shared}>
          <ExternalLink className="size-3.5" />
        </span>
      )
}

/**
 * The cited lines from the local mirror, read in place.
 *
 * The canonical link leaves for the host, which is right when acting on evidence and wrong when merely reading it.
 * This is the copy already on disk, and the only view a source with no host can offer at all.
 */
/**
 * Whether the mirror still says what was cited.
 *
 * A reference records where something was found at extraction time,
 * so the lines it names can hold something else by the time anyone reads it.
 * Comparing the stored snippet against the lines now there catches that,
 * and it is the difference between evidence and a stale pointer.
 */
function snippetHasDrifted(snippet: string, lines: readonly string[], from: number, to: number): boolean {
  const cited = lines.slice(from, to + 1).join('\n')
  const normalise = (text: string): string => text.replace(/\s+/g, ' ').trim()
  const expected = normalise(snippet)
  if (expected.length === 0)
    return false
  return !normalise(cited).includes(expected)
}

function InlineExcerpt({ reference }: { reference: BlockRef['reference'] }) {
  const { t } = useTranslation()
  const workspaceId = useWorkspaceScope()
  const { data, isError } = useQuery({
    queryKey: ['source-excerpt', workspaceId, reference.sourceId, reference.location],
    queryFn: () => api.readSourceExcerpt(workspaceId!, reference.sourceId, reference.location),
    enabled: workspaceId !== null,
    retry: false,
    staleTime: 5 * 60 * 1000,
  })

  if (isError)
    return <p className="mt-1 text-xs text-muted-foreground">{t('blocks.evidence.excerptMissing')}</p>
  if (!data)
    return null

  const drifted = reference.snippet !== undefined
    && snippetHasDrifted(reference.snippet, data.lines, data.highlightFrom, data.highlightTo)

  return (
    <>
      {drifted && (
        <p className="mt-1 flex items-start gap-1 text-xs font-semibold text-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          {t('blocks.evidence.snippetDrifted')}
        </p>
      )}
      <pre className="mt-1 overflow-x-auto rounded-sm border border-border bg-muted/30 py-1.5 font-mono text-2xs leading-relaxed">
        {data.lines.map((line, index) => (
          <div
            key={index}
            className={cn(
              'flex gap-2 px-2',
              index >= data.highlightFrom && index <= data.highlightTo && 'bg-signal-muted',
            )}
          >
            <span className="shrink-0 select-none text-right text-muted-foreground tabular-nums" style={{ minWidth: '2.5em' }}>
              {data.firstLine + index}
            </span>
            <span className="whitespace-pre text-muted-foreground">{line || ' '}</span>
          </div>
        ))}
      </pre>
    </>
  )
}

/**
 * A reference the run opened itself reads as unrecorded, because no node in the graph cites it yet.
 */
function EvidenceRow({ entry, startClosed }: { entry: BlockRef, startClosed: boolean }) {
  const { t } = useTranslation()
  const detail = useEvidenceDetail()
  const readable = entry.reference.location.startLine !== undefined
  // Anyone may open anything.
  // What the audience settles is whether it starts open, never what may be reached,
  // and a spec is the business reader's own document, so gating the excerpt on evidence depth locked them out of it.
  //
  // One form, two starting states.
  // Depth used to add a path line and a preview of the recorded snippet,
  // which put a second rendering of the same reference beside the first, in a different vocabulary,
  // and then swapped it for a third when the reader expanded it.
  // The reference reads one way now, and a reader who wants the code sees it without asking twice.
  // Held as an override rather than as the state itself, so changing reader changes what a reference opens as,
  // while a row this reader has already opened or shut stays as they left it.
  const [override, setOverride] = useState<boolean | null>(null)
  const open = override ?? (readable && detail === 'full' && !startClosed)
  const unrecorded = entry.provenance === 'agent'
  const label = summariseLocation(entry)

  return (
    <li className="flex items-start gap-1.5">
      {unrecorded
        ? <ShieldQuestion className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        : <FileText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />}
      <div className="min-w-0 flex-1">
        {/* Top-aligned and unwrapped, so a long location wraps under itself, starting flush left,
            and the link icon stays beside its first line rather than dropping to a line of its own. */}
        <span className="flex items-start gap-x-1.5">
          {readable
            ? (
                <button
                  type="button"
                  onClick={() => setOverride(!open)}
                  className="flex min-w-0 items-start gap-0.5 text-left text-xs break-words text-muted-foreground transition-colors duration-150 hover:text-foreground"
                >
                  {open ? <ChevronDown className="mt-0.5 size-3.5 shrink-0" /> : <ChevronRight className="mt-0.5 size-3.5 shrink-0" />}
                  <span className="min-w-0">{label}</span>
                </button>
              )
            : <span className="min-w-0 text-xs break-words text-muted-foreground">{label}</span>}
          <CanonicalLink reference={entry.reference} />
          {unrecorded && (
            <HintText className="shrink-0 text-xs text-muted-foreground" hint={t('blocks.evidence.unrecordedHint')}>
              {t('blocks.evidence.unrecorded')}
            </HintText>
          )}
        </span>
        {open && <InlineExcerpt reference={entry.reference} />}
      </div>
    </li>
  )
}

export function EvidenceRefs({ refs, className, startClosed = false }: {
  refs: readonly BlockRef[]
  className?: string
  /**
   * Starts every excerpt shut whatever the reader, for a block that lists many references,
   * where opening them all would stretch one answer across screens of code.
   */
  startClosed?: boolean
}) {
  if (refs.length === 0)
    return null
  return (
    <ul className={cn('space-y-1', className)}>
      {refs.map((entry, index) => (
        <EvidenceRow key={`${entry.reference.sourceId}-${index}`} entry={entry} startClosed={startClosed} />
      ))}
    </ul>
  )
}
