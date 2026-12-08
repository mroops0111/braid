export const transcript = {
  // Empty state shown before any output arrives.
  emptyDescription: 'Output appears here.',
  // Prompt block labels for a skill run.
  promptLabel: 'Prompt',
  followUpLabel: 'Follow-up',
  // Live run indicator.
  runningStatus: 'running…',
  // Collapsible reasoning section.
  thinkingTitle: 'Thinking',
  // Shown only when the agent actually holds the run.
  // `time` is a preformatted clock time.
  rateLimitWaiting: 'waiting on rate limit',
  rateLimitReset: '(resets {time})',
  // Terminal-style event lines. Bracket tags stay verbatim.
  // `kind` is the block's translated kind, such as Answer or Evidence.
  blockLine: 'Showed {kind}',
  artifactLine: '[artifact] {kind} {id}: {path}',
  completedLine: '[completed] exit={code}',
  errorLine: '[error] {message}',
  // Usage footer turn count.
  turnCount: '{count, plural, one {# turn} other {# turns}}',
  durationMinutes: '{value} min',
  toolCall: {
    arguments: 'Args',
    result: 'Result',
    errorOutput: 'Error Output',
    errorBadge: 'error',
    emptyOutput: '(empty)',
  },
  toolGroup: {
    toolCallCount: '{count, plural, one {# tool call} other {# tool calls}}',
    failedCount: '{count} failed',
  },
  mermaid: {
    renderError: 'Mermaid render error',
  },
}

export default transcript
