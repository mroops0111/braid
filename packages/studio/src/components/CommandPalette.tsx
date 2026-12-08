import type { NodeId, Workspace } from '@braidhq/schema'
import type { Sparkles } from 'lucide-react'
import { Activity, Boxes, FileText, GitGraph, Inbox, Loader2, MessageCircleQuestion, Network, Settings, Settings2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/command'
import { useSurfaceReach } from '@/lib/landingSurface'
import { useNodeSearch } from '@/lib/queries'
import { useDebounced } from '@/lib/useDebounced'
import { useEmbeddingProgress } from '@/lib/useEmbeddingProgress'
import { cn } from '@/lib/utils'
import { NodeTypeBadge } from './graph/NodeTypeBadge'
import { PaletteProvider, usePalette } from './graph/usePalette'
import { WorkspaceSwatch } from './WorkspaceSwatch'

interface CommandPaletteProps {
  workspaces: Workspace[]
  activeWorkspaceId: string | null
  activeSurface: Surface | null
  onSelectWorkspace: (id: string) => void
  onSelectSurface: (surface: Surface | null) => void
  onOpenWorkspaceDetails: () => void
  /** Take the reader to a node on the graph and centre it there. */
  onSelectNode: (nodeId: NodeId) => void
  /** Lifted so a visible control can open the palette without the shortcut. */
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Every surface the shell can show, and the source of truth for the type.
 *
 * Written once as values, so the url parser can check against the same list rather than a copy.
 * Kept apart, `activity` was addressable in the shell and not in a url, and nothing said so.
 */
export const SURFACES = [
  'activity',
  'ask',
  'bootstrap',
  'build',
  'documents',
  'graph',
  'history',
  'inbox',
  'settings',
] as const

export type Surface = typeof SURFACES[number]

type ChordTarget = { kind: 'surface', surface: Surface | null } | { kind: 'workspace-details' }

/**
 * A chord goes to a surface the sidebar keeps a row for, and to nothing else.
 *
 * Held to that, every one of them is its own first letter, which is the only mapping a reader can guess.
 * Widening it past the sidebar would not survive the second letter,
 * since Ask, Actions, and Activity all open with the same one, as do Build and Batch.
 * Those three are reached by name in this palette, and each already has a way in of its own.
 */
function chordSecondKey(key: string): ChordTarget | undefined {
  switch (key) {
    case 'g': return { kind: 'surface', surface: 'graph' }
    case 'a': return { kind: 'surface', surface: 'ask' }
    case 'b': return { kind: 'surface', surface: 'build' }
    case 'i': return { kind: 'surface', surface: 'inbox' }
    case 'd': return { kind: 'surface', surface: 'documents' }
    case 'h': return { kind: 'surface', surface: 'history' }
    case 's': return { kind: 'surface', surface: 'settings' }
    case 'w': return { kind: 'workspace-details' }
    default: return undefined
  }
}

// `as const` keeps labelKey literal so t() validates each against the typed catalog.
// A shortcut is printed only where `chordSecondKey` answers it, so the hint never promises a key that does nothing.
// In the rail's order, so a reader finds a surface in the same place in both.
const SURFACE_ITEMS = [
  { id: 'ask', labelKey: 'shell.surfaces.ask', Icon: MessageCircleQuestion, shortcut: 'G A' },
  { id: null, labelKey: 'shell.commandPalette.graphHome', Icon: Network, shortcut: 'G G' },
  { id: 'build', labelKey: 'shell.surfaces.build', Icon: Boxes, shortcut: 'G B' },
  { id: 'inbox', labelKey: 'shell.surfaces.inbox', Icon: Inbox, shortcut: 'G I' },
  { id: 'documents', labelKey: 'shell.surfaces.documents', Icon: FileText, shortcut: 'G D' },
  { id: 'history', labelKey: 'shell.surfaces.history', Icon: GitGraph, shortcut: 'G H' },
  { id: 'settings', labelKey: 'shell.surfaces.settings', Icon: Settings, shortcut: 'G S' },
  // Everything below folds into a surface above.
  // Each reaches the same records once they are settled, which is browsing rather than working,
  // so they keep a way in without taking a sidebar row or a chord for it.
  { id: 'activity', labelKey: 'shell.surfaces.activity', Icon: Activity },
  { id: 'bootstrap', labelKey: 'shell.surfaces.bootstrap', Icon: Boxes },
] as const satisfies readonly { id: Surface | null, labelKey: string, Icon: typeof Sparkles, shortcut?: string }[]

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement))
    return false
  if (target.isContentEditable)
    return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

const CHORD_TIMEOUT_MS = 1000

// The row for where the reader already is stays unselectable, as before,
// but reads as "you are here" in full ink rather than as a greyed-out option.
// No ground or rule, so it never looks stronger than the keyboard cursor row.
const HERE_CLASS = 'data-[disabled=true]:opacity-100 text-foreground'

function YouAreHere() {
  const { t } = useTranslation()
  return (
    <span className="ml-auto inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
      <i aria-hidden className="size-2 rounded-full bg-signal ring-1 ring-signal-border" />
      {t('workspace.youAreHere')}
    </span>
  )
}

export function CommandPalette({
  workspaces,
  activeWorkspaceId,
  activeSurface,
  onSelectWorkspace,
  onSelectSurface,
  onOpenWorkspaceDetails,
  onSelectNode,
  open,
  onOpenChange: setOpen,
}: CommandPaletteProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  // Ranking runs on the server and costs a model call,
  // so the request trails the keystrokes rather than following each one.
  const debouncedQuery = useDebounced(query, 350)
  const { data: nodeData, isFetching: searching } = useNodeSearch(
    activeWorkspaceId ?? undefined,
    debouncedQuery,
  )
  const reaches = useSurfaceReach(activeWorkspaceId)
  // A result names its type the way the map's legend does, so the palette has to know this workspace's ontology.
  const palette = usePalette(activeWorkspaceId ?? '')
  const { rebuilding } = useEmbeddingProgress(open ? activeWorkspaceId : null)

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key === 'k') {
        event.preventDefault()
        setOpen(!open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  // Linear, Gmail, and GitHub-style `g`-chord navigation.
  // Press `g`, then within 1s press the second key, e.g. `g s` for Settings.
  // Ignored while typing into a form so it does not hijack text input.
  const armedRef = useRef<number | null>(null)
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey)
        return
      if (isTypingTarget(event.target))
        return

      const armed = armedRef.current != null && Date.now() - armedRef.current < CHORD_TIMEOUT_MS
      if (!armed) {
        if (event.key === 'g' || event.key === 'G') {
          event.preventDefault()
          armedRef.current = Date.now()
        }
        return
      }

      armedRef.current = null
      const target = chordSecondKey(event.key.toLowerCase())
      if (target === undefined)
        return
      event.preventDefault()
      if (target.kind === 'workspace-details') {
        if (!activeWorkspaceId)
          return
        onOpenWorkspaceDetails()
        return
      }
      if (target.surface !== 'settings' && !activeWorkspaceId)
        return
      // A chord is a shortcut to a surface, never a way around it.
      if (!reaches(target.surface))
        return
      onSelectSurface(target.surface)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeWorkspaceId, onSelectSurface, onOpenWorkspaceDetails, reaches])

  const nodes = nodeData?.items ?? []
  // Node results land a beat after the keystroke, by when cmdk has already highlighted a matching page further down,
  // so Enter would open that page. Once nodes arrive the highlight moves to the best node, which is what the reader typed for.
  // A query that names a page is a trip to that page, as it always was, so the highlight is left where cmdk put it.
  const needle = query.trim().toLocaleLowerCase()
  const namesAPage = needle !== '' && [
    ...SURFACE_ITEMS.map(item => t(item.labelKey)),
    t('shell.commandPalette.workspaceSettings'),
  ].some(label => label.toLocaleLowerCase().includes(needle))
  const topNodeValue = nodes.length > 0 && !namesAPage ? `${query} ${nodes[0]!.id}` : null
  const [highlighted, setHighlighted] = useState('')
  const [steeredFor, setSteeredFor] = useState<string | null>(null)
  if (topNodeValue !== steeredFor) {
    setSteeredFor(topNodeValue)
    if (topNodeValue)
      setHighlighted(topNodeValue)
  }
  const nodesPending = activeWorkspaceId != null && query.trim() !== '' && (query !== debouncedQuery || searching)
  // A rebuild leaves out any node whose vector no longer matches its text,
  // so the list is short for a reason worth naming.
  const nodesHeading = rebuilding
    ? t('shell.commandPalette.nodesRebuilding')
    : searching
      ? t('shell.commandPalette.nodesSearching')
      : t('shell.commandPalette.nodesTitle')

  return (
    <PaletteProvider value={palette}>
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title={t('shell.commandPalette.accessibilityTitle')}
        description={t('shell.commandPalette.accessibilityDescription')}
        {...(topNodeValue ? { commandProps: { value: highlighted, onValueChange: setHighlighted } } : {})}
      >
        <CommandInput
          placeholder={t('shell.commandPalette.searchPlaceholder')}
          value={query}
          onValueChange={setQuery}
        />
        <CommandList>
          {/* Node results arrive a beat after the keystroke, so until they do the list is searching, not empty. */}
          <CommandEmpty>
            {nodesPending
              ? (
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    {t('shell.commandPalette.searching')}
                  </span>
                )
              : t('shell.commandPalette.noMatches')}
          </CommandEmpty>

          {nodes.length > 0 && (
            <CommandGroup heading={nodesHeading}>
              {nodes.map(node => (
                <CommandItem
                  key={node.id}
                  // cmdk scores an item by this value, and the server already ranked these,
                  // so carrying the query keeps every result.
                  value={`${query} ${node.id}`}
                  onSelect={() => {
                    onSelectNode(node.id)
                    setOpen(false)
                  }}
                >
                  <Network className="mr-2 size-3.5 text-muted-foreground" />
                  <span className="truncate">{node.name}</span>
                  <NodeTypeBadge type={node.type} className="ml-auto shrink-0 pl-3" />
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          <CommandGroup heading={t('shell.commandPalette.goToTitle')}>
            {SURFACE_ITEMS.filter(({ id }) => reaches(id)).map((item) => {
              const { id, labelKey, Icon } = item
              const shortcut = 'shortcut' in item ? item.shortcut : undefined
              return (
                <CommandItem
                  key={id ?? 'home'}
                  onSelect={() => {
                    onSelectSurface(id)
                    setOpen(false)
                  }}
                  disabled={(id !== 'settings' && !activeWorkspaceId) || activeSurface === id}
                  className={cn(activeSurface === id && HERE_CLASS)}
                >
                  <Icon />
                  <span>{t(labelKey)}</span>
                  {activeSurface === id && <YouAreHere />}
                  {shortcut && <CommandShortcut className={cn(activeSurface === id && 'ml-2')}>{shortcut}</CommandShortcut>}
                </CommandItem>
              )
            })}
            {activeWorkspaceId && (
              <CommandItem
                key="workspace-details"
                onSelect={() => {
                  onOpenWorkspaceDetails()
                  setOpen(false)
                }}
              >
                <Settings2 />
                <span>{t('shell.commandPalette.workspaceSettings')}</span>
                <CommandShortcut>G W</CommandShortcut>
              </CommandItem>
            )}
          </CommandGroup>

          {workspaces.length > 0 && (
            <CommandGroup heading={t('shell.commandPalette.workspacesTitle')}>
              {workspaces.map(ws => (
                <CommandItem
                  key={ws.id}
                  onSelect={() => {
                    onSelectWorkspace(ws.id)
                    setOpen(false)
                  }}
                  disabled={ws.id === activeWorkspaceId}
                  className={cn(ws.id === activeWorkspaceId && HERE_CLASS)}
                >
                  <WorkspaceSwatch workspaceId={ws.id} size="sm" />
                  <span className="font-mono">{ws.id}</span>
                  {ws.id === activeWorkspaceId && <YouAreHere />}
                </CommandItem>
              ))}
            </CommandGroup>
          )}

        </CommandList>
      </CommandDialog>
    </PaletteProvider>
  )
}
