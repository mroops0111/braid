export const inbox = {
  filter: {
    all: 'All {count}',
    clarifications: 'Clarifications {count}',
    proposals: 'Proposals {count}',
  },
  emptyTitle: 'Nothing waiting',
  emptyDescription: 'Clarifications a run could not settle on its own, and proposals waiting for review, show up here.',
  kind: { running: 'Running' },
  view: { question: 'Question', change: 'Change', live: 'Live' },
  basis: 'Basis for this',
  basisNoBlocks: 'This run left no evidence blocks. Its full record is under Transcript.',
  basisLoading: 'Loading the run record…',
  group: {
    clarifications: '{count, plural, one {# clarification} other {# clarifications}}',
  },
  moreRegions: '+{count}',
  questionIndex: 'Q{index}',
  answeredWaiting: '{count} answered, waiting for the step that reads them.',
  untitled: 'no description',
  showingAll: 'Showing all',
  mineOnly: 'Mine only',
  showingAllTooltip: 'Showing what every member is waiting on',
  mineOnlyTooltip: 'Showing only yours, and what the system raised',
  bySystem: 'System',
}

export default inbox
