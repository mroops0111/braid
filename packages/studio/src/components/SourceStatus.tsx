import { ArrowRight, Bell } from 'lucide-react'
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { useSourceAuthNotice, useUnconnectedSources } from './SourceAuthNotice'
import { useFailingSources, useSourceSyncNotice } from './SourceSyncNotice'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'

interface SourceStatusProps {
  workspaceId: string | null
  /** Opens the workspace details sheet, where each source's connection and sync state live. */
  onOpenDetails: () => void
}

/**
 * A notification bell in the page header for sources that need a person, whether a connection lapsed or refreshes keep failing.
 *
 * It was a full-width banner on every page, which spent a row of each surface on an errand that can wait.
 * The count stays on the bell until the sources are in order, and the sentences open on demand.
 */
export function SourceStatus({ workspaceId, onOpenDetails }: SourceStatusProps) {
  const { t } = useTranslation()
  const unconnected = useUnconnectedSources(workspaceId)
  const failing = useFailingSources(workspaceId)
  const notices = [useSourceAuthNotice(workspaceId), useSourceSyncNotice(workspaceId)].filter(Boolean)
  const count = unconnected.length + failing.length
  if (!workspaceId || count === 0)
    return null
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${t('review.sourceStatus.title')}: ${t('review.sourceStatus.count', { count })}`}
          className="relative flex size-8 shrink-0 items-center justify-center rounded-md text-foreground transition-colors hover:bg-accent pointer-coarse:size-9"
        >
          <Bell className="size-4" />
          {/* A count on the bell, the way any notification reads, until every source is back in order. */}
          <span aria-hidden className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-2xs font-semibold leading-none text-danger-foreground ring-2 ring-card">
            {count}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-2 p-3 text-xs">
        <p className="font-medium text-foreground">{t('review.sourceStatus.title')}</p>
        <p className="text-muted-foreground">{t('review.sourceStatus.count', { count })}</p>
        {notices.map((notice, index) => (
          <Fragment key={index}>
            <p className="leading-relaxed text-foreground">{notice}</p>
          </Fragment>
        ))}
        <button
          type="button"
          onClick={onOpenDetails}
          className="flex items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline"
        >
          <ArrowRight className="size-3.5" />
          {t('review.sourceStatus.openSettings')}
        </button>
      </PopoverContent>
    </Popover>
  )
}
