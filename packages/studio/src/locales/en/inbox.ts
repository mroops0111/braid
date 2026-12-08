export const inbox = {
  filter: {
    all: 'All {count}',
    clarifications: 'Clarifications {count}',
    proposals: 'Proposals {count}',
  },
  emptyTitle: 'Nothing Waiting',
  emptyDescription: 'Clarifications a run could not settle on its own, and proposals waiting for review, show up here.',
  kind: { running: 'Running' },
  view: { reasoning: 'Basis' },
  reasoning: 'Basis for This',
  reasoningLoading: 'Loading the run record…',
  group: {
    noRun: 'No Run Recorded',
    unknownStep: 'Run',
    clarifications: '{count, plural, one {# clarification} other {# clarifications}}',
    proposals: '{count, plural, one {# proposal} other {# proposals}}',
  },
  moreRegions: '+{count}',
  questionIndex: 'Q{index}',
  answeredWaiting: '{count} answered, waiting for the step that reads them.',
  untitled: 'no description',
  showingAll: 'Showing All',
  mineOnly: 'Mine Only',
  showingAllTooltip: 'Showing what every member is waiting on',
  mineOnlyTooltip: 'Showing only yours, and what the system raised',
  bySystem: 'System',
}

export default inbox
