export const blocks = {
  // Section heading above a run's rendered output.
  title: 'Answer Blocks',
  findingsHeading: '{count, plural, one {# Finding} other {# Findings}}',
  check: {
    level: {
      recall: 'Recall',
      apply: 'Apply',
      judge: 'Judgement',
    },
    reveal: 'Show Answer',
    right: 'Right',
    wrong: 'Not quite',
  },
  custom: {
    notDrawn: 'Only the application that produced this block can show it. Its kind is',
  },
  activity: {
    starting: 'Starting…',
    graphQueries: '{count, plural, one {graph query} other {graph queries}}',
    toolCalls: '{count, plural, one {tool call} other {tool calls}}',
    rendered: '{count, plural, one {block} other {blocks}}',
  },
  canvas: {
    emptyTitle: 'No Answer Yet',
    emptyDescription: 'Ask a question below and the answer appears here.',
    workingTitle: 'Working',
    workingDescription: 'Each part of the answer appears here when it is done.',
    followUp: 'Follow-up',
    unwrittenTitle: 'No {audience} Version of This Answer',
    unwrittenDescription: 'This answer was written for a different audience. Switch to that audience, or open the transcript.',
    readAs: 'Read as {audience}',
    readTranscript: 'Open Transcript',
  },
  matrix: {
    cellHint: 'Select a cell to see the evidence behind it.',
    tone: {
      affirmed: 'affirmed',
      denied: 'denied',
      conditional: 'conditional',
      conflict: 'conflicting',
      notApplicable: 'not applicable',
    },
  },
  subgraph: {
    notInGraph: '{count, plural, one {# node is} other {# nodes are}} not in the graph or any pending proposal, so not shown.',
    title: 'Graph Slice',
  },
  trace: {
    summary: 'Search Trail',
    searches: 'searches',
    hits: 'hits',
    read: 'read',
    cited: 'cited',
    skipped: '{count} read but not cited',
    searchedHeading: 'Searches',
    citedHeading: 'Nodes Cited',
    readHeading: 'Sources Read',
    skippedHeading: 'Read but Not Cited',
    hitCount: '{count, plural, one {# hit} other {# hits}}',
  },
  outline: {
    // The outline's heading, the same on an answer and a document.
    title: 'Contents',
    showSection: 'Section',
    showCheck: 'Question',
    showCustom: 'Plugin block',
    showAnswer: 'Answer',
    showEvidence: 'Evidence',
    showFinding: 'Finding',
    showMatrix: 'Matrix',
    showTrace: 'Trace',
    showDiagram: 'Diagram',
    showSubgraph: 'Subgraph',
  },
  evidence: {
    title: 'Evidence',
    // Marks a reference the run opened itself, which no node cites yet.
    unrecorded: 'unrecorded',
    unrecordedHint: 'Found by this run. No node in the graph cites it yet.',
    openCanonical: 'Open the canonical source',
    excerptMissing: 'This location is no longer in the local copy.',
    snippetDrifted: 'The cited text is no longer at these lines. The source has changed since it was cited.',
    refCount: '{count, plural, one {# source} other {# sources}}',
  },
  finding: {
    verdict: {
      consistent: 'Consistent',
      conflict: 'Conflict',
      unverifiable: 'Unverifiable',
    },
    support: {
      corroborated: 'corroborated evidence',
      corroboratedHint: 'Every side is backed by a location the graph already cites.',
      partial: 'partial evidence',
      partialHint: 'Every side has a source, but at least one is not in the graph yet.',
      thin: 'thin evidence',
      thinHint: 'At least one side has no source.',
    },
    recorded: 'recorded',
    unrecorded: 'unrecorded',
    unrecordedHint: 'Found by this run. The graph has no drift recorded for it.',
    suggestedSource: 'Would settle this: {source}',
  },
}

export default blocks
