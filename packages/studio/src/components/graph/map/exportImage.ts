import braidSansLatinExt from '@/assets/fonts/braid-sans-latin-ext.woff2?url'
import braidSansLatin from '@/assets/fonts/braid-sans-latin.woff2?url'

export type ImageFormat = 'png' | 'svg'

/** Room left around what is drawn, so no card touches the file's edge. */
const MARGIN = 24
/**
 * The most pixels a PNG may hold.
 * WebKit, which the desktop app runs on, refuses a canvas larger than this,
 * so a big overview drops below 2x rather than failing to export.
 */
const MAX_PIXELS = 16_000_000
const PNG_SCALE = 2

/**
 * The properties the map's stylesheet sets on SVG content.
 * A downloaded file has no stylesheet, so each is written onto the element as the browser resolved it.
 */
const STYLE_PROPS = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-opacity',
  'stroke-width',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'paint-order',
  'opacity',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant-caps',
  'text-decoration',
  'visibility',
] as const
const COLOR_PROPS = new Set<string>(['fill', 'stroke'])
/** Properties SVG content takes from its parent, written only where they differ from it, so the file stays small. */
const INHERITED_PROPS = new Set<string>(STYLE_PROPS.filter(prop => prop !== 'opacity' && prop !== 'text-decoration'))

/**
 * Downloads what the map currently draws, the overview or one region, as a standalone image.
 *
 * Copies the map's own SVG rather than re-rendering it, so the file shows exactly what is on screen,
 * selection and dimming included, framed to the drawing instead of to the current pan and zoom.
 * Theme colours are resolved to plain sRGB and the Latin face is embedded, so the file reads the same outside Studio.
 * Other scripts fall back to the viewer's own fonts, since embedding a CJK face would add megabytes to every file.
 */
export async function exportMapImage({ svg, viewport, format, fileName }: {
  svg: SVGSVGElement
  viewport: SVGGElement
  format: ImageFormat
  fileName: string
}): Promise<void> {
  const box = viewport.getBBox()
  const width = Math.ceil(box.width + MARGIN * 2)
  const height = Math.ceil(box.height + MARGIN * 2)
  const clone = svg.cloneNode(true) as SVGSVGElement
  inlineStyles(svg, clone)
  // Hit areas are invisible on screen and would only add weight to the file.
  for (const skip of clone.querySelectorAll('[data-export-skip]'))
    skip.remove()
  const cloneViewport = clone.querySelector<SVGGElement>('[data-map-viewport]')
  cloneViewport?.setAttribute('transform', `translate(${MARGIN - box.x},${MARGIN - box.y})`)
  clone.removeAttribute('class')
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('width', String(width))
  clone.setAttribute('height', String(height))
  clone.setAttribute('viewBox', `0 0 ${width} ${height}`)

  const ground = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  ground.setAttribute('width', '100%')
  ground.setAttribute('height', '100%')
  ground.setAttribute('fill', toSrgb(getComputedStyle(svg.parentElement ?? svg).backgroundColor))
  clone.insertBefore(ground, clone.firstChild)

  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
  style.textContent = await fontFaces()
  clone.insertBefore(style, clone.firstChild)

  const markup = new XMLSerializer().serializeToString(clone)
  const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
  download(format === 'svg' ? svgUrl : await rasterise(svgUrl, width, height), fileName)
}

/** Writes each element's resolved style onto its copy, walking the two trees in step. */
function inlineStyles(source: SVGSVGElement, target: SVGSVGElement): void {
  const from = [source, ...source.querySelectorAll('*')]
  const to = [target, ...target.querySelectorAll('*')]
  from.forEach((element, i) => {
    const copy = to[i]
    if (!(copy instanceof SVGElement))
      return
    const computed = getComputedStyle(element)
    const parent = element === source || !element.parentElement ? null : getComputedStyle(element.parentElement)
    for (const prop of STYLE_PROPS) {
      const value = computed.getPropertyValue(prop)
      if (!value || (parent && INHERITED_PROPS.has(prop) && parent.getPropertyValue(prop) === value))
        continue
      if (prop === 'opacity' && value === '1')
        continue
      copy.style.setProperty(prop, COLOR_PROPS.has(prop) ? toSrgb(value) : value)
    }
    // The resolved style now carries the colour, and these attributes may hold oklch, which older viewers drop to black.
    copy.removeAttribute('fill')
    copy.removeAttribute('stroke')
    // Classes point at a stylesheet the file does not carry, and a focus outline is not part of the picture.
    copy.removeAttribute('class')
    copy.removeAttribute('tabindex')
  })
}

let probe: CanvasRenderingContext2D | null = null
const srgbCache = new Map<string, string>()

/**
 * A colour in plain sRGB, which every SVG viewer reads.
 * The theme is written in oklch and color-mix, which older viewers and design tools drop to black,
 * so each colour is painted once and read back as a pixel.
 */
function toSrgb(value: string): string {
  if (value === 'none' || value.startsWith('url(') || value.startsWith('#') || value.startsWith('rgb'))
    return value
  const cached = srgbCache.get(value)
  if (cached)
    return cached
  probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!probe)
    return value
  probe.clearRect(0, 0, 1, 1)
  probe.fillStyle = value
  probe.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data
  const resolved = a === 255 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${((a ?? 0) / 255).toFixed(3)})`
  srgbCache.set(value, resolved)
  return resolved
}

let fontCss: Promise<string> | null = null

/** The map's Latin face as data URLs, fetched once per session. */
function fontFaces(): Promise<string> {
  fontCss ??= Promise.all([braidSansLatin, braidSansLatinExt].map(async (url) => {
    const blob = await (await fetch(url)).blob()
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    return `@font-face{font-family:"Braid Sans";font-weight:100 900;src:url(${data}) format("woff2");}`
  })).then(faces => faces.join('')).catch(() => {
    // Without the face the file still opens, set in the viewer's sans serif.
    fontCss = null
    return ''
  })
  return fontCss
}

/** Paints the SVG onto a canvas at up to 2x and returns it as a PNG data URL. */
async function rasterise(svgUrl: string, width: number, height: number): Promise<string> {
  const scale = Math.min(PNG_SCALE, Math.sqrt(MAX_PIXELS / (width * height)))
  const image = new Image()
  image.src = svgUrl
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(width * scale)
  canvas.height = Math.floor(height * scale)
  const context = canvas.getContext('2d')
  if (!context)
    throw new Error('No 2D canvas context')
  context.scale(scale, scale)
  context.drawImage(image, 0, 0, width, height)
  return canvas.toDataURL('image/png')
}

function download(url: string, fileName: string): void {
  const link = document.createElement('a')
  link.download = fileName
  link.href = url
  link.click()
}

/**
 * Local wall-clock stamp for a downloaded file name, YYYYMMDD-HHmmss.
 * A presentation-only label, so a direct clock read is fine.
 */
export function imageStamp(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}
