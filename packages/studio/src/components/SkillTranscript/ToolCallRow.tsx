import type { PairedCall } from './groupTranscript'
import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { formatArgsPreview } from './formatArgsPreview'

interface ToolCallRowProps {
  paired: PairedCall
}

export function ToolCallRow({ paired }: ToolCallRowProps) {
  const { t } = useTranslation()
  const { call, result } = paired
  const isError = result?.isError === true
  const compact = formatArgsPreview(call.args)
  const argsJson = call.args === null ? '' : JSON.stringify(call.args, null, 2)
  return (
    <details
      className={cn(
        'group/row my-0.5 rounded border bg-background/50 open:bg-background/80',
        isError ? 'border-danger-border' : 'border-border/40',
      )}
    >
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1 marker:hidden hover:bg-accent/40">
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-open/row:rotate-90" />
        {/* The tool name stays on one line and gives way only to its own ellipsis,
            so a narrow transcript truncates the arguments first instead of breaking the name mid-word. */}
        <span className={cn('max-w-[75%] shrink-0 truncate font-mono font-medium', isError ? 'text-danger-ink' : 'text-info-ink')}>{call.tool}</span>
        {compact && <span className="min-w-0 truncate font-mono text-muted-foreground/80">{compact}</span>}
        {isError && (
          <span className="ml-auto shrink-0 rounded bg-danger-muted px-1.5 py-0.5 text-2xs font-medium text-danger-ink">
            {t('transcript.toolCall.errorBadge')}
          </span>
        )}
      </summary>
      <div className="border-t border-border/40 px-2 py-1.5">
        {argsJson && (
          <>
            <SectionLabel>{t('transcript.toolCall.arguments')}</SectionLabel>
            <pre className="overflow-x-auto font-mono text-2xs leading-relaxed text-muted-foreground">{argsJson}</pre>
          </>
        )}
        {result && (
          <>
            <SectionLabel className="mt-2">{isError ? t('transcript.toolCall.errorOutput') : t('transcript.toolCall.result')}</SectionLabel>
            <pre
              className={cn(
                'overflow-x-auto whitespace-pre-wrap font-mono text-2xs leading-relaxed',
                isError ? 'text-danger-ink' : 'text-muted-foreground',
              )}
            >
              {result.output || t('transcript.toolCall.emptyOutput')}
            </pre>
          </>
        )}
      </div>
    </details>
  )
}

function SectionLabel({ children, className }: { children: React.ReactNode, className?: string }) {
  return (
    <div className={cn('text-xs font-medium text-muted-foreground', className)}>
      {children}
    </div>
  )
}
