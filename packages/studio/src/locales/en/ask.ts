export const ask = {
  // Left panel listing past answers, titled by the question that produced them.
  loading: 'Loading…',
  answersHeading: 'Answers',
  showOnMap: 'Show {count} Cited Nodes on the Map',
  mapOrigin: 'This answer',
  newQuestion: 'New',
  noAnswersTitle: 'No Answers Yet',
  noAnswers: 'Ask a question below.',
  showAnswers: 'Show Answers',
  hideAnswers: 'Hide Answers',
  placeholderHeading: 'Ask a question about this workspace.',
  // Before anything is asked, the largest regions of the domain as places to start.
  startingPoints: 'Start from a region',
  startFrom: 'Start from {name}',
  regionSize: '{count, plural, one {# node} other {# nodes}}',
  // Finding a past answer in the list.
  filterPlaceholder: 'Filter answers…',
  filterNoMatches: 'No answer matches.',
  showSameTitle: '{count, plural, one {# more with this title} other {# more with this title}}',
  hideSameTitle: '{count, plural, one {Hide # with this title} other {Hide # with this title}}',
  // Under the question, the counts a reader weighs the answer by.
  trust: {
    consistent: '{count, plural, one {# check consistent} other {# checks consistent}}',
    sources: '{count, plural, one {# source} other {# sources}}',
    conflicts: '{count, plural, one {# conflict} other {# conflicts}}',
    skipped: '{count} read but not cited',
  },
  inputPlaceholder: 'Ask anything, or use @ to point at a node…',
  followUpPlaceholder: 'Ask a follow-up…',
  send: 'Ask',
  asking: 'Asking…',
  // Letting another member of the workspace read one conversation.
  answerActions: 'More Actions',
  rename: 'Rename',
  deleting: 'Deleting…',
  deleteDialogTitle: 'Delete this conversation?',
  deleteDialogDescription: '{count, plural, one {One turn and its transcript are removed for good.} other {# turns and their transcripts are removed for good. Anyone it was shared with loses access.}}',
  share: 'Share',
  sharedBy: 'Shared by {name}',
  sharedWith: 'Shared with {name}',
  sharedWithCount: 'Shared with {count} people',
  shareDialogTitle: 'Share Conversation',
  shareDialogDescription: 'They read the full transcript, tool calls and thinking included. They cannot reply, rename, or delete.',
  shareFilterPlaceholder: 'Find a member…',
  shareNoMembers: 'No one else is in this workspace.',
  shareNoMatches: 'No member by that name.',
  shareGrant: 'Share',
  shareHolds: 'Shared',
  shareFailed: 'Could not change the share. Try again.',
  shareDone: 'Done',
  sharedReadOnlyNotice: 'Shared with you, read-only. Start a new conversation to continue.',
  sharedPlaceholder: 'Shared with you to read.',
  // Shown when the workspace has no skill in the ask category.
  noSkillTitle: 'No Ask Skill',
  noSkillDescription: 'This workspace has no skill in the ask category.',
  // Only the transcript is named here.
  // Audience labels come from the ontology that declared them, so a downstream product names its own.
  view: {
    transcript: 'Transcript',
  },
  // The form a run is asked to produce, chosen before it starts.
  form: {
    blocks: 'Interactive',
    prose: 'Plain Text',
    blocksHint: 'The answer as blocks you can open and compare.',
    proseHint: 'The answer as plain text. Sources are cited as text you cannot open. Costs less.',
    settled: 'Cannot be changed after the conversation starts.',
    menuTitle: 'Answer form',
    current: 'Answer Form: {form}',
  },
}

export default ask
