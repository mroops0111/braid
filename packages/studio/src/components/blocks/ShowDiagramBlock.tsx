import type { ShowDiagram } from '@braidhq/schema'
import { ReferenceText } from '@/components/references/ReferenceText'
import { Mermaid } from '@/components/SkillTranscript/Mermaid'
import { decodeEntities } from '@/lib/entities'

export function ShowDiagramBlock({ block }: { block: ShowDiagram }) {
  return (
    <figure className="my-1">
      {block.title && (
        <figcaption className="mb-2 text-sm font-semibold text-foreground">{decodeEntities(block.title)}</figcaption>
      )}
      <div className="overflow-x-auto rounded-md border border-border bg-card px-3 py-3">
        <Mermaid definition={block.mermaid} />
      </div>
      {block.caption && (
        <figcaption className="mt-1.5 text-xs text-muted-foreground"><ReferenceText text={block.caption} /></figcaption>
      )}
    </figure>
  )
}
