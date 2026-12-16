import type { DescriptionSection, DescriptionTemplate } from '@braidhq/core'

/** The closing section every type shares, for what fits no other. */
const notes: DescriptionSection = {
  title: { 'en': 'Notes', 'zh-Hant': '備註' },
  hint: 'Edge cases, design trade-offs, and what the sources leave out, when no other section fits them, one point to an item.',
  optional: true,
  content: ['list'],
}

/**
 * The sections a description of each DDD type holds, after the paragraph that says what the node is.
 *
 * The sections come from the DDD Crew canvases and the EventStorming grammar,
 * keeping only what the graph cannot hold itself.
 * A command's events and actors, an aggregate's invariants, and a subsystem's neighbours are edges and nodes already,
 * so no section repeats them.
 * The headings use the words a product manager or a tester would use, rather than DDD's.
 * A heading is plural when its section holds a list or a table, and singular when it holds prose.
 */
/** The DDD node types, each of which takes a template. */
export type DddNodeType = 'boundedContext' | 'aggregate' | 'command' | 'query' | 'rule' | 'policy' | 'event' | 'actor'

export const DESCRIPTION_TEMPLATES: Readonly<Record<DddNodeType, DescriptionTemplate>> = {
  boundedContext: {
    sections: [
      { title: { 'en': 'Problem', 'zh-Hant': '問題' }, hint: 'The slice of the business this subsystem exists to handle, and what goes wrong without it.' },
      { title: { 'en': 'Key Terms', 'zh-Hant': '重要詞彙' }, hint: 'The few terms the team uses here, in their own words, with the meaning each carries in this subsystem.', optional: true, content: ['table'] },
      { title: { 'en': 'Assumptions', 'zh-Hant': '前提假設' }, hint: 'What the design takes for granted, and what falls outside this subsystem.', optional: true, content: ['list'] },
      notes,
    ],
  },
  aggregate: {
    sections: [
      { title: { 'en': 'Lifecycle', 'zh-Hant': '生命週期' }, hint: 'The states it moves through from creation to its end, and what moves it, as a state diagram or a table when there are several.', optional: true },
      notes,
    ],
  },
  command: {
    sections: [
      { title: { 'en': 'Trigger', 'zh-Hant': '觸發方式' }, hint: 'Who or what starts it, when, and from which screen or entry point. Leave it out when it would only name the actor.', optional: true },
      { title: { 'en': 'Prerequisites', 'zh-Hant': '執行前提' }, hint: 'What must be true before it runs.', optional: true, content: ['list'] },
      { title: { 'en': 'Outcome', 'zh-Hant': '結果' }, hint: 'What changes and what the person sees once it succeeds. Leave it out when it would only name the event it emits.', optional: true },
      { title: { 'en': 'Error Cases', 'zh-Hant': '錯誤情境' }, hint: 'How it can fail, and what the person sees when it does.', optional: true, content: ['list'] },
      notes,
    ],
  },
  query: {
    sections: [
      { title: { 'en': 'Data Freshness', 'zh-Hant': '資料新鮮度' }, hint: 'Whether the answer is live or may lag, and by how much.', optional: true },
      notes,
    ],
  },
  rule: {
    sections: [
      { title: { 'en': 'Rationale', 'zh-Hant': '業務原因' }, hint: 'Why the business cares, the consequence of breaking it rather than the constraint again. Leave it missing when the sources give no reason.' },
      { title: { 'en': 'Enforcement', 'zh-Hant': '違反處理方式' }, hint: 'How a violation is stopped or shown to the person.', optional: true },
      notes,
    ],
  },
  policy: {
    sections: [
      { title: { 'en': 'Conditions', 'zh-Hant': '觸發條件' }, hint: 'When it reacts and when it does not, including any delay.', optional: true, content: ['list'] },
      { title: { 'en': 'Reliability', 'zh-Hant': '可靠性' }, hint: 'Whether the reaction is guaranteed or best effort, and what happens when it fails.', optional: true },
      notes,
    ],
  },
  // An event and an actor read as prose, so the notes list is the only heading they may hold.
  event: { sections: [notes] },
  actor: { sections: [notes] },
}
