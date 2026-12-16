import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

interface MermaidProps {
  definition: string
}

let counter = 0
const nextId = () => `mermaid-${++counter}`

let mermaidPromise: Promise<typeof import('mermaid').default> | null = null

function resolveColor(cssVar: string): string {
  // Mermaid (via khroma) does not parse oklch().
  // It understands hex, rgb, hsl, and named colors only.
  // Modern browsers keep oklch in computed style, and do not auto-convert to rgb,
  // so we push the value through a 1x1 canvas.
  // The canvas always quantises to sRGB rgba,
  // so reading imageData back gives integer rgb, regardless of the input colour space.
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue(cssVar)
    .trim()
  if (!raw)
    return 'rgb(128, 128, 128)'
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const ctx = canvas.getContext('2d')
  if (!ctx)
    return 'rgb(128, 128, 128)'
  ctx.fillStyle = raw
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  return `rgb(${r}, ${g}, ${b})`
}

/**
 * Whether the page is dark right now, read from the class the theme setting puts on <html>.
 * Observed rather than taken from `useTheme`, whose state is per component,
 * so a switch made in Settings reaches diagrams already on screen.
 */
function subscribeToThemeClass(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}

function isDarkNow(): boolean {
  return document.documentElement.classList.contains('dark')
}

function useIsDark(): boolean {
  return useSyncExternalStore(subscribeToThemeClass, isDarkNow, () => false)
}

function loadMermaid() {
  mermaidPromise ??= import('mermaid').then(mod => mod.default)
  return mermaidPromise
}

// The theme the shared Mermaid instance was last initialised for.
// Its colours are read from CSS variables at initialise time, so a theme switch must initialise again.
let configuredFor: boolean | null = null

function configureMermaid(lib: typeof import('mermaid').default, dark: boolean): void {
  if (configuredFor === dark)
    return
  configuredFor = dark
  const v = resolveColor
  lib.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    // Mermaid 12 defaults to ELK and the neo look. Pin the layout and look these diagrams were tuned with.
    layout: 'dagre',
    look: 'classic',
    fontFamily: '"Braid Sans", "Overpass Variable", "Noto Sans TC Variable", system-ui, sans-serif',
    themeVariables: {
      darkMode: dark,
      background: 'transparent',
      primaryColor: v('--card'),
      primaryTextColor: v('--foreground'),
      primaryBorderColor: v('--border'),
      lineColor: v('--muted-foreground'),
      secondaryColor: v('--muted'),
      tertiaryColor: v('--accent'),
      mainBkg: v('--card'),
      secondBkg: v('--muted'),
      tertiaryBkg: v('--accent'),
      nodeBorder: v('--border'),
      clusterBkg: v('--background'),
      clusterBorder: v('--border'),
      edgeLabelBackground: v('--background'),
      labelBackground: v('--background'),
      labelTextColor: v('--foreground'),
      nodeTextColor: v('--foreground'),
      fontSize: '13px',
    },
  })
}

export function Mermaid({ definition }: MermaidProps) {
  const { t } = useTranslation()
  const idRef = useRef(nextId())
  const [svg, setSvg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const dark = useIsDark()

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const mermaid = await loadMermaid()
        configureMermaid(mermaid, dark)
        const { svg } = await mermaid.render(idRef.current, definition)
        if (!cancelled)
          setSvg(svg)
      }
      catch (err) {
        if (!cancelled)
          setError(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [definition, dark])

  if (error) {
    return (
      <div className="my-2 rounded-md border border-danger-border bg-danger-muted p-2 font-mono text-2xs text-danger-ink">
        <div className="mb-1 font-semibold">{t('transcript.mermaid.renderError')}</div>
        <pre className="whitespace-pre-wrap">{error}</pre>
        <pre className="mt-2 whitespace-pre-wrap opacity-70">{definition}</pre>
      </div>
    )
  }

  if (!svg)
    return <div className="my-2 h-12 animate-pulse rounded bg-muted/30" />

  return (
    <div
      className="my-3 overflow-x-auto rounded-lg border border-border bg-card/50 px-3 py-4 [&_svg]:mx-auto [&_svg]:max-w-full [&_text]:!font-sans"
      // mermaid sanitises with securityLevel: 'strict'
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}
