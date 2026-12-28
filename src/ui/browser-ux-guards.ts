// Global tabletop browser UX guards: disables native browser context menus
// outside editable fields, the Game Log dialog, and the Ask Judge drawer so
// right-clicking anywhere on the playmat/HUD feels like a native game client.

const ALLOW_NATIVE_CONTEXT_SELECTOR = [
  'input',
  'textarea',
  '[contenteditable="true"]',
  '#game-log-dialog',
  '.game-log-entries',
  '.game-log-entry',
  '#judge-drawer',
  '.judge-drawer',
  '#judge-messages',
].join(', ')

const installedDocs = new WeakSet<Document>()

export function isNativeBrowserContextAllowed(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(target.closest(ALLOW_NATIVE_CONTEXT_SELECTOR))
}

export function handleGlobalContextMenuGuard(event: MouseEvent): void {
  if (event.defaultPrevented) return
  if (isNativeBrowserContextAllowed(event.target)) return
  event.preventDefault()
}

export function installBrowserInteractionGuards(doc: Document = document): () => void {
  if (installedDocs.has(doc)) return () => {}
  installedDocs.add(doc)
  doc.addEventListener('contextmenu', handleGlobalContextMenuGuard)
  return () => {
    doc.removeEventListener('contextmenu', handleGlobalContextMenuGuard)
    installedDocs.delete(doc)
  }
}
