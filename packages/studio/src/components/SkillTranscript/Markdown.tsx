import type { ReactNode } from 'react'
import { Children, isValidElement, useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ReferenceTag } from '@/components/references/ReferenceTag'
import { readReferenceProps, rehypeReferences } from '@/components/references/rehypeReferences'
import { decodeEntities } from '@/lib/entities'
import { cn } from '@/lib/utils'
import { Mermaid } from './Mermaid'

interface MarkdownProps {
  text: string
}

/**
 * A table's scrolling box that says when it scrolls.
 * An overlay scrollbar stays hidden until it is touched, so a column past the edge looked like no column at all.
 * A fade on the edge with more to see points at it, and a drawn track under the table shows how much there is and where the reader is,
 * since a page cannot make the platform's own overlay scrollbar stay visible.
 */
function ScrollingTable({ children }: { children: ReactNode }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState({ left: false, right: false, start: 0, size: 1 })
  useEffect(() => {
    const box = boxRef.current
    if (!box)
      return
    const measure = (): void => {
      const left = box.scrollLeft > 1
      const right = box.scrollLeft + box.clientWidth < box.scrollWidth - 1
      const start = box.scrollWidth > 0 ? box.scrollLeft / box.scrollWidth : 0
      const size = box.scrollWidth > 0 ? box.clientWidth / box.scrollWidth : 1
      setMore(current => current.left === left && current.right === right && current.start === start && current.size === size
        ? current
        : { left, right, start, size })
    }
    measure()
    box.addEventListener('scroll', measure, { passive: true })
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    if (box.firstElementChild)
      observer.observe(box.firstElementChild)
    return () => {
      box.removeEventListener('scroll', measure)
      observer.disconnect()
    }
  }, [])
  return (
    <div className="relative my-2">
      <div ref={boxRef} className="overflow-x-auto">
        <table className="w-max min-w-full border-collapse text-xs">{children}</table>
      </div>
      {more.left && <div aria-hidden className="pointer-events-none absolute top-0 bottom-2 left-0 w-8 bg-gradient-to-r from-background to-transparent" />}
      {more.right && <div aria-hidden className="pointer-events-none absolute top-0 bottom-2 right-0 w-8 bg-gradient-to-l from-background to-transparent" />}
      {(more.left || more.right) && (
        <div aria-hidden className="relative mt-1 h-1 rounded-full bg-border">
          <div className="absolute inset-y-0 rounded-full bg-muted-foreground" style={{ left: `${more.start * 100}%`, width: `${more.size * 100}%` }} />
        </div>
      )}
    </div>
  )
}

/** Heading text with any entity escaped twice by its writer decoded, so a title never shows `&amp;`. */
function headingText(children: ReactNode): ReactNode {
  return Children.map(children, child => typeof child === 'string' ? decodeEntities(child) : child)
}

const components: NonNullable<Parameters<typeof ReactMarkdown>[0]['components']> = {
  h1: ({ children }) => <h1 className="mt-3 mb-1.5 text-base font-semibold text-foreground">{headingText(children)}</h1>,
  h2: ({ children }) => <h2 className="mt-3 mb-1.5 text-sm font-semibold text-foreground">{headingText(children)}</h2>,
  h3: ({ children }) => <h3 className="mt-2.5 mb-1 text-sm font-semibold text-foreground">{headingText(children)}</h3>,
  h4: ({ children }) => <h4 className="mt-2 mb-1 text-xs font-semibold text-muted-foreground">{headingText(children)}</h4>,
  p: ({ children }) => <p className="my-1.5">{children}</p>,
  ul: ({ children }) => <ul className="my-1.5 ml-5 list-disc space-y-0.5">{children}</ul>,
  ol: ({ children }) => <ol className="my-1.5 ml-5 list-decimal space-y-0.5">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2 hover:opacity-80">
      {children}
    </a>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-border pl-3 text-muted-foreground italic">{children}</blockquote>
  ),
  hr: () => <hr className="my-3 border-border" />,
  code: ({ className, children }) => {
    const isBlock = className?.startsWith('language-')
    if (isBlock) {
      return (
        <code className={cn('font-mono text-2xs leading-relaxed', className)}>
          {children}
        </code>
      )
    }
    return (
      <code className="rounded bg-muted/60 px-[0.3em] py-[0.1em] font-mono text-foreground">
        {children}
      </code>
    )
  },
  pre: ({ children }) => {
    // react-markdown passes the single `<code>` child here.
    // We sniff its className to peel mermaid blocks out of the normal <pre>, and route them to the Mermaid component,
    // which lazy-loads the mermaid library and renders to SVG.
    const child = Array.isArray(children) ? children[0] : children
    if (isValidElement(child)) {
      const props = child.props as { className?: string, children?: unknown }
      if (props.className === 'language-mermaid') {
        const definition = String(props.children ?? '').trim()
        return <Mermaid definition={definition} />
      }
    }
    return (
      <pre className="my-2 overflow-x-auto rounded-md border border-border bg-card p-2 font-mono text-2xs leading-relaxed text-foreground/90">
        {children}
      </pre>
    )
  },
  table: ({ children }) => (
    // The table takes its content's width and the box scrolls, so a narrow pane never squeezes a column to one character per line.
    // Cells cap at a reading measure, so one long cell wraps rather than stretching the table across thousands of pixels.
    <ScrollingTable>{children}</ScrollingTable>
  ),
  thead: ({ children }) => <thead className="border-b border-border text-muted-foreground">{children}</thead>,
  tbody: ({ children }) => <tbody>{children}</tbody>,
  tr: ({ children }) => <tr className="border-b border-border/40">{children}</tr>,
  th: ({ children, style }) => (
    <th style={style} className="min-w-[6em] max-w-[28em] px-2 py-1 text-left text-xs font-semibold">
      {children}
    </th>
  ),
  td: ({ children, style }) => <td style={style} className="min-w-[6em] max-w-[28em] px-2 py-1 align-top">{children}</td>,
  span: ({ children, node: _node, ...props }) => {
    // A tag sits inside a sentence, so it keeps the prose size and pads in em to scale with it.
    const reference = readReferenceProps(props)
    return reference
      ? <ReferenceTag reference={reference} className="px-[0.3em] py-[0.05em]" />
      : <span {...props}>{children}</span>
  },
}

/**
 * Renders a SkillEvent message body as GitHub-flavored markdown.
 * The prose is set in the app sans font, so headings, lists, and tables read naturally,
 * and only inline code and pre blocks switch to mono, because only there do the characters themselves matter.
 */
export function Markdown({ text }: MarkdownProps) {
  return (
    <div className="text-sm leading-relaxed text-foreground/95">
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeReferences]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  )
}
