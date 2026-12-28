import './style.css'
import { mountApp } from './app-shell.ts'
import { initializeTable, type TableControllerHandle } from './features/table-controller.ts'
import { mountHomescreen, type HomescreenHandle } from './features/homescreen.ts'
import { getCachedServerVersion } from './services/socket.ts'
import { installBrowserInteractionGuards } from './ui/browser-ux-guards.ts'

installBrowserInteractionGuards(document)

type Route =
  | { kind: 'home' }
  | { kind: 'table'; tableId: string }

function parseRoute(pathname: string): Route {
  const tableMatch = pathname.match(/^\/table\/([^/]+)\/?$/)
  if (tableMatch) {
    try {
      const tableId = decodeURIComponent(tableMatch[1]).trim()
      if (tableId) return { kind: 'table', tableId }
    } catch {
      // Fall through to home
    }
  }
  return { kind: 'home' }
}

let activeHome: HomescreenHandle | null = null
let activeTable: TableControllerHandle | null = null

function unmountCurrentView(): void {
  if (activeHome) {
    activeHome.destroy()
    activeHome = null
  }
  if (activeTable) {
    activeTable.destroy()
    activeTable = null
  }
}

function navigateTo(path: string, { replace = false } = {}): void {
  if (window.location.pathname !== path) {
    if (replace) window.history.replaceState(null, '', path)
    else window.history.pushState(null, '', path)
  }
  renderRoute(window.location.pathname)
}

function renderRoute(pathname: string): void {
  const route = parseRoute(pathname)
  unmountCurrentView()

  if (route.kind === 'table') {
    mountApp()
    activeTable = initializeTable(route.tableId, {
      onNavigateHome: () => navigateTo('/'),
      initialServerVersion: getCachedServerVersion(),
    })
    return
  }

  activeHome = mountHomescreen({
    onOpenTable: (tableId) => navigateTo(`/table/${encodeURIComponent(tableId)}`),
  })
}

window.addEventListener('popstate', () => {
  renderRoute(window.location.pathname)
})

renderRoute(window.location.pathname)
