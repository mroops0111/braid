export const shell = {
  // Surface names shared across the sidebar, header breadcrumb, and command palette.
  surfaces: {
    documents: 'Documents',
    inbox: 'Inbox',
    ask: 'Ask',
    graph: 'Graph',
    bootstrap: 'Bootstrap',
    build: 'Build',
    clarifications: 'Clarifications',
    proposals: 'Proposals',
    activity: 'Activity',
    history: 'History',
    settings: 'Settings',
  },
  // Top workspace header bar.
  header: {
    // Keep the (G W) keyboard hint literal in every locale.
    workspaceSettingsTooltip: 'Workspace settings (G W)',
    workspaceLabel: 'Workspace',
    noneRegistered: '(None registered)',
  },
  // Empty state shown when no workspace is open.
  noWorkspace: {
    title: 'Welcome to Braid',
    description: 'Open a workspace to begin.',
    openWorkspaceTitle: 'Open workspace',
    openWorkspaceDescription: 'Type a name to create a new one or open an existing workspace under the canonical root.',
  },
  // Left sidebar chrome.
  sidebar: {
    // Keep the (⌘\) keyboard hint literal in every locale.
    expandTooltip: 'Expand sidebar (⌘\\)',
    collapseTooltip: 'Collapse sidebar (⌘\\)',
    openWorkspace: 'Open workspace',
    navigation: 'Navigation',
    switchWorkspace: 'Switch workspace',
    signInTo: 'Sign in to {name}',
    unreachable: 'Unreachable',
    createWorkspace: 'Create workspace',
    createWorkspaceOn: 'Create workspace on {name}',
    noWorkspaceYet: 'No workspace yet.',
    detailsLabel: 'Details',
    hereTitle: 'Pages',
    pendingCount: '{count} pending',
    running: 'Running now',
    runsInFlight: '{count, plural, one {# run in flight} other {# runs in flight}}',
    pendingClarifications: '{count, plural, one {# pending clarification} other {# pending clarifications}}',
    pendingProposals: '{count, plural, one {# pending proposal} other {# pending proposals}}',
  },
  // Command palette (⌘K).
  commandPalette: {
    accessibilityTitle: 'Command palette',
    accessibilityDescription: 'Search for a command to run.',
    searchPlaceholder: 'Type a command or search…',
    noMatches: 'No results.',
    searching: 'Searching…',
    nodesTitle: 'Nodes',
    nodesRebuilding: 'Nodes (index rebuilding)',
    nodesSearching: 'Ranking…',
    goToTitle: 'Go to',
    workspacesTitle: 'Workspaces',
    graphHome: 'Graph (home)',
    workspaceSettings: 'Workspace settings',
  },
  // Login gate.
  login: {
    title: 'Sign in to Braid',
    description: 'Sign in with an invited account, or one whose email is on the allowlist.',
    checkingServer: 'Checking server…',
    redirecting: 'Redirecting…',
    signInWithGoogle: 'Sign in with Google',
    // Shown when the server signs people in through an identity provider.
    // Which one is the deployment's business, so the label says none.
    signIn: 'Sign in',
    notConfigured: 'No sign-in is configured on this server. Ask the admin to set one up.',
  },
  // Boot screen when the server never answered.
  unreachable: {
    title: 'Can\'t reach the server',
    description: 'Studio got no answer from {url}. Check that the server is running and reachable, then try again.',
    tryAgain: 'Try again',
    retrying: 'Trying again…',
  },
  // Account picker and rename dialog.
  userPicker: {
    unknown: 'Unknown account',
    renameAccount: 'Rename account',
    dialogTitle: 'Account name',
    dialogDescription: 'Shown in History and reviews. On a local install this is the only account on this machine, and it defaults to your OS username.',
    displayNameLabel: 'Display name',
  },
  // Generic multi-select dropdown.
  multiSelect: {
    filterPlaceholder: 'Filter…',
    noMatches: 'No matches.',
    selectedCount: '{count} selected',
    clearAllButton: 'Clear all',
    removeLabel: 'Remove {label}',
    selectPlaceholder: 'Select {label}…',
  },
}

export default shell
