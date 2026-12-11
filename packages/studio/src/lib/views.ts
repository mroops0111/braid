import type { DocumentGroup, GeneratedView, ViewFormDescriptor, ViewKind, ViewKindDescriptor } from '@braidhq/schema'

/** One kind of subject, and the documents written out of subjects of it. */
export interface DocumentShelf {
  readonly typeId: string
  readonly label: string
  readonly groups: readonly DocumentGroup[]
}

/**
 * The documents a reader has, shelved by what kind of thing each is about.
 *
 * The shelf comes from the ontology, rather than from anything a person put there,
 * so a graph declaring two kinds of container gets two shelves, without this surface learning either name.
 * A flat list is the honest answer while there is only one kind, and the caller draws no heading in that case.
 */
export function shelvesOf(
  groups: readonly DocumentGroup[],
  kindOf: (subject: string) => { readonly id: string, readonly label: string } | undefined,
): readonly DocumentShelf[] {
  const shelved = new Map<string, DocumentShelf>()
  for (const group of groups) {
    const kind = kindOf(group.subject) ?? { id: '', label: '' }
    const held = shelved.get(kind.id)
    shelved.set(kind.id, {
      typeId: kind.id,
      label: kind.label,
      groups: [...(held?.groups ?? []), group],
    })
  }
  return [...shelved.values()].sort((one, other) => one.label.localeCompare(other.label))
}

export function formsOf(
  kinds: readonly ViewKindDescriptor[],
  kind: ViewKind,
): readonly ViewFormDescriptor[] {
  return kinds.find(one => one.kind === kind)?.forms ?? []
}

export function formOf(
  kinds: readonly ViewKindDescriptor[],
  view: Pick<GeneratedView, 'kind' | 'form'>,
): ViewFormDescriptor | undefined {
  return formsOf(kinds, view.kind).find(form => form.id === view.form)
}
