import type { ShowEvidence } from '@braidhq/schema'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { decodeEntities } from '@/lib/entities'
import { EvidenceRefs } from './EvidenceRefs'

/**
 * Reference apparatus, not a peer of the answer.
 * Collapsed by default and set quiet, because it is consulted on demand rather than read straight through.
 */
export function ShowEvidenceBlock({ block }: { block: ShowEvidence }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <div className="border-l border-border pl-3">
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        className="flex items-start gap-1.5 text-left text-xs text-muted-foreground transition-colors duration-150 hover:text-foreground"
      >
        {open ? <ChevronDown className="mt-0.5 size-3.5 shrink-0" /> : <ChevronRight className="mt-0.5 size-3.5 shrink-0" />}
        <span>{block.title === undefined ? t('blocks.evidence.title') : decodeEntities(block.title)}</span>
        <span className="shrink-0 whitespace-nowrap text-muted-foreground">{t('blocks.evidence.refCount', { count: block.refs.length })}</span>
      </button>
      {open && <EvidenceRefs refs={block.refs} className="mt-1.5" />}
    </div>
  )
}
