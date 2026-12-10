// Every keyboard shortcut in the workspace, gathered from the handlers that implement them
// (App.tsx, WorkspaceWebView.performKeyEquivalent and the Mac menu in AppDelegate.swift, the
// editor in Page.tsx, Search, Peek, the chat). The ⌘/ sheet and the command palette read this list.

export interface Shortcut { keys: string; label: string; id?: string }
export interface ShortcutGroup { title: string; items: Shortcut[] }

export const SHORTCUTS: ShortcutGroup[] = [
  { title: 'General', items: [
    { id: 'palette', keys: '⌘K', label: 'Search and run a command (also ⌘P, ⌘F)' },
    { id: 'shortcuts', keys: '⌘/', label: 'Keyboard shortcuts (also ? or ⇧⌘/)' },
    { id: 'settings', keys: '⌘,', label: 'Settings' },
    { id: 'undo', keys: '⌘Z', label: 'Undo (outside a text field)' },
    { id: 'redo', keys: '⇧⌘Z', label: 'Redo' },
    { id: 'classic', keys: '⌘0', label: 'Switch to the classic design' },
    { id: 'fullscreen', keys: '⌃⌘F', label: 'Full screen' }
  ] },
  { title: 'Go to', items: [
    { id: 'go:inbox', keys: '⌘1', label: 'Inbox' },
    { id: 'go:home', keys: '⌘2', label: 'Home' },
    { id: 'go:calendar', keys: '⌘3', label: 'Calendar' },
    { id: 'go:tasks', keys: '⌘4', label: 'Tasks' },
    { id: 'back', keys: '⌘[', label: 'Back' },
    { id: 'forward', keys: '⌘]', label: 'Forward' }
  ] },
  { title: 'Tabs and panels', items: [
    { id: 'tab:new', keys: '⌘T', label: 'New tab' },
    { id: 'tab:close', keys: '⌘W', label: 'Close tab' },
    { id: 'tab:prev', keys: '⇧⌘[', label: 'Previous tab' },
    { id: 'tab:next', keys: '⇧⌘]', label: 'Next tab' },
    { keys: '⌘-click', label: 'Open a sidebar item in a new tab' },
    { id: 'sidebar', keys: '⌘\\', label: 'Show or hide the sidebar' },
    { id: 'chat', keys: '⌘J', label: 'Chat with your agents' },
    { keys: 'Esc', label: 'Close the open to-do, sheet or menu' }
  ] },
  { title: 'To-dos', items: [
    { id: 'quick', keys: '⌘N', label: 'Quick Entry: add a to-do' },
    { keys: '⌃Space', label: 'Quick Entry from any app' },
    { keys: 'Return', label: 'In “New To-Do”: add it and start the next one' },
    { keys: '⇧-click', label: 'Cancel a to-do instead of completing it' },
    { id: 'planDay', keys: '⇧⌘D', label: 'Plan My Day' },
    { id: 'shutdown', keys: '⌥⌘D', label: 'Shut Down the Day' },
    { id: 'review', keys: '⌥⌘R', label: 'Weekly Review' }
  ] },
  { title: 'Pages', items: [
    { keys: '/', label: 'Insert a block (heading, list, to-do, database…)' },
    { keys: '@', label: 'Mention an agent to ask it something' },
    { keys: '⌘B  ⌘I  ⌘U', label: 'Bold, italic, underline' },
    { keys: '# ', label: 'Heading (## and ### for smaller)' },
    { keys: '- ', label: 'Bulleted list (1. for numbered)' },
    { keys: '[] ', label: 'To-do checkbox' },
    { keys: 'Tab', label: 'Indent a block (⇧Tab to outdent)' },
    { keys: 'Return', label: 'In the title: go to the page body' },
    { keys: '⇧⌘↓  ⇧⌘↑', label: 'In a database row: next or previous row' }
  ] },
  { title: 'Chat', items: [
    { keys: 'Return', label: 'Send' },
    { keys: '⇧Return', label: 'New line' },
    { keys: '@', label: 'Mention a page, project or to-do' },
    { keys: '↑ ↓  Return', label: 'Answer an agent’s question' }
  ] },
  { title: 'In the command palette', items: [
    { keys: '↑ ↓', label: 'Move' },
    { keys: 'Return', label: 'Open or run' },
    { keys: 'ask Career …', label: 'Ask an agent (Dee, Work, School, Career)' },
    { keys: 'Esc', label: 'Close' }
  ] }
]

/** The shortcut shown beside a palette item, by its id. */
export const hintFor = (id: string) => SHORTCUTS.flatMap(g => g.items).find(s => s.id === id)?.keys
