import { escapeHtml } from '../domain/card-lookup.ts'
import type { ServerResponse, TableStatus, TableSummary } from '../models.ts'
import { getCachedServerVersion, socket } from '../services/socket.ts'
import { clearSeatResumeToken } from '../state/table-store.ts'
import { formatAiBadgeLabel } from '../ui/table-view-model.ts'
import { FRONTEND_BUILD_DATE, FRONTEND_VERSION } from '../version.ts'
import { downloadBoardstateExport } from './boardstate-export.ts'

export type HomescreenHandle = {
  destroy: () => void
}

type StatusFilter = 'all' | TableStatus

export { escapeHtml }

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}

function renderHomescreenTemplate(): string {
  return `
  <div class="homescreen-shell" data-testid="homescreen">
    <header class="homescreen-header">
      <div class="homescreen-brand">
        <img class="homescreen-logo" src="/the-mill-logo.png" alt="" aria-hidden="true" />
        <div>
          <h1 class="homescreen-title">The Mill</h1>
          <p class="homescreen-subtitle">Multi-Table Magic Tabletop · Concurrent Games, Pause &amp; Post-Game Review</p>
        </div>
      </div>
      <div class="homescreen-header-actions">
        <div class="homescreen-connection" data-testid="homescreen-connection">
          <span class="status-dot" id="home-connection-dot" data-state="offline"></span>
          <span id="home-connection-label">Connecting…</span>
        </div>
        <button type="button" class="home-primary-btn" id="home-new-game-btn" data-testid="home-new-game-btn">
          + New Game
        </button>
      </div>
    </header>

    <div class="homescreen-toolbar">
      <div class="homescreen-filter-tabs" role="tablist" aria-label="Filter tables by status">
        <button type="button" class="home-filter-tab is-active" data-filter="all" data-testid="filter-all" role="tab" aria-selected="true">
          All <span class="home-tab-count" id="count-all">0</span>
        </button>
        <button type="button" class="home-filter-tab" data-filter="active" data-testid="filter-active" role="tab" aria-selected="false">
          Active <span class="home-tab-count" id="count-active">0</span>
        </button>
        <button type="button" class="home-filter-tab" data-filter="paused" data-testid="filter-paused" role="tab" aria-selected="false">
          Paused <span class="home-tab-count" id="count-paused">0</span>
        </button>
        <button type="button" class="home-filter-tab" data-filter="completed" data-testid="filter-completed" role="tab" aria-selected="false">
          Completed <span class="home-tab-count" id="count-completed">0</span>
        </button>
      </div>
      <output class="homescreen-notice" id="home-notice" data-testid="home-notice" aria-live="polite"></output>
    </div>

    <main class="homescreen-main">
      <div class="homescreen-grid" id="home-tables-grid" data-testid="home-tables-grid"></div>
      <div class="homescreen-empty" id="home-tables-empty" data-testid="home-tables-empty" hidden>
        <p id="home-empty-text">No tables match this filter yet.</p>
        <button type="button" class="home-primary-btn" id="home-empty-new-btn">Create a New Game</button>
      </div>
    </main>

    <footer class="homescreen-footer">
      <span class="homescreen-version" data-testid="home-versions">
        Frontend <strong>v${escapeHtml(FRONTEND_VERSION)}</strong>
        <span class="homescreen-build-date" data-testid="home-build-date">(built ${escapeHtml(FRONTEND_BUILD_DATE)})</span>
        · Backend <strong id="home-backend-version">Connecting…</strong>
      </span>
      <p class="homescreen-legal-notice" data-testid="fan-content-notice">
        The Mill is unofficial Fan Content permitted under the <a href="https://company.wizards.com/en/legal/fancontentpolicy" target="_blank" rel="noopener noreferrer">Fan Content Policy</a>. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. &copy;Wizards of the Coast LLC.
      </p>
    </footer>
  </div>

  <dialog class="deck-dialog home-modal-dialog" id="new-game-dialog" data-testid="new-game-dialog" aria-labelledby="new-game-dialog-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div>
          <span class="eyebrow">NEW TABLE</span>
          <h2 id="new-game-dialog-title">Create a New Game</h2>
        </div>
        <button class="dialog-close" id="new-game-close" type="button" aria-label="Close">Close</button>
      </header>
      <form id="new-game-form" class="home-new-game-form">
        <div class="single-card-import">
          <label class="single-card-label" for="new-game-name">TABLE NAME</label>
          <input class="card-name-input" id="new-game-name" data-testid="new-game-name" type="text" maxlength="64" placeholder="e.g. Friday Night Commander" />
        </div>
        <div class="home-checkbox-group">
          <label class="home-checkbox-label">
            <input type="checkbox" id="new-game-rules" data-testid="new-game-rules" />
            <span>Enable Rules Engine (casting, stack, priority &amp; combat)</span>
          </label>
          <label class="home-checkbox-label">
            <input type="checkbox" id="new-game-planechase" data-testid="new-game-planechase" />
            <span>Enable Planechase</span>
          </label>
        </div>
        <output class="loader-status" id="new-game-status" aria-live="polite"></output>
        <div class="deck-dialog-actions">
          <button type="button" class="dialog-close" id="new-game-cancel">Cancel</button>
          <button type="submit" class="deck-submit-button" id="new-game-submit" data-testid="new-game-submit">Create &amp; Open</button>
        </div>
      </form>
    </section>
  </dialog>

  <dialog class="deck-dialog home-modal-dialog" id="delete-table-dialog" data-testid="delete-table-dialog" aria-labelledby="delete-table-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div>
          <span class="eyebrow">DELETE TABLE</span>
          <h2 id="delete-table-title">Delete this table?</h2>
        </div>
        <button class="dialog-close" id="delete-table-close" type="button" aria-label="Close">Close</button>
      </header>
      <p class="home-delete-message" id="delete-table-message"></p>
      <div class="deck-dialog-actions">
        <button type="button" class="dialog-close" id="delete-table-cancel">Cancel</button>
        <button type="button" class="topbar-reset-button" id="delete-table-confirm" data-testid="delete-table-confirm">Delete table</button>
      </div>
    </section>
  </dialog>
`
}

export function mountHomescreen(options: {
  onOpenTable: (tableId: string) => void
}): HomescreenHandle {
  const root = document.querySelector<HTMLDivElement>('#app')!
  root.innerHTML = renderHomescreenTemplate()

  const grid = document.querySelector<HTMLDivElement>('#home-tables-grid')!
  const emptyState = document.querySelector<HTMLDivElement>('#home-tables-empty')!
  const emptyText = document.querySelector<HTMLParagraphElement>('#home-empty-text')!
  const notice = document.querySelector<HTMLOutputElement>('#home-notice')!
  const connectionDot = document.querySelector<HTMLElement>('#home-connection-dot')!
  const connectionLabel = document.querySelector<HTMLElement>('#home-connection-label')!
  const backendVersionEl = document.querySelector<HTMLElement>('#home-backend-version')!
  const filterTabs = [...document.querySelectorAll<HTMLButtonElement>('.home-filter-tab')]

  const newGameBtn = document.querySelector<HTMLButtonElement>('#home-new-game-btn')!
  const emptyNewBtn = document.querySelector<HTMLButtonElement>('#home-empty-new-btn')!
  const newGameDialog = document.querySelector<HTMLDialogElement>('#new-game-dialog')!
  const newGameForm = document.querySelector<HTMLFormElement>('#new-game-form')!
  const newGameNameInput = document.querySelector<HTMLInputElement>('#new-game-name')!
  const newGameRulesInput = document.querySelector<HTMLInputElement>('#new-game-rules')!
  const newGamePlanechaseInput = document.querySelector<HTMLInputElement>('#new-game-planechase')!
  const newGameStatus = document.querySelector<HTMLOutputElement>('#new-game-status')!

  const deleteDialog = document.querySelector<HTMLDialogElement>('#delete-table-dialog')!
  const deleteMessage = document.querySelector<HTMLParagraphElement>('#delete-table-message')!
  const deleteConfirmBtn = document.querySelector<HTMLButtonElement>('#delete-table-confirm')!

  let tables: TableSummary[] = []
  let activeFilter: StatusFilter = 'all'
  let pendingDeleteTableId: string | null = null
  let destroyed = false

  function showNotice(message: string, state: 'error' | 'success' = 'success'): void {
    notice.dataset.state = state
    notice.textContent = message
  }

  function updateCounts(): void {
    const activeCount = tables.filter((t) => t.status === 'active').length
    const pausedCount = tables.filter((t) => t.status === 'paused').length
    const completedCount = tables.filter((t) => t.status === 'completed').length
    document.querySelector<HTMLElement>('#count-all')!.textContent = String(tables.length)
    document.querySelector<HTMLElement>('#count-active')!.textContent = String(activeCount)
    document.querySelector<HTMLElement>('#count-paused')!.textContent = String(pausedCount)
    document.querySelector<HTMLElement>('#count-completed')!.textContent = String(completedCount)
  }

  function renderTableCard(table: TableSummary): string {
    const occupiedSeats = (table.seats ?? []).filter((s) => s.occupied)
    const seatsMarkup = occupiedSeats.length > 0
      ? occupiedSeats.map((s) => {
        const name = escapeHtml(s.playerName || `Seat ${s.id}`)
        const aiTag = s.isAi ? `<span class="home-seat-ai">${escapeHtml(formatAiBadgeLabel(s.aiDifficulty))}</span>` : ''
        const cmd = s.commanderName ? `<span class="home-seat-cmd">${escapeHtml(s.commanderName)}</span>` : ''
        const elim = s.isEliminated ? ' is-eliminated' : ''
        const safeLife = Number.isFinite(Number(s.lifeTotal)) ? Number(s.lifeTotal) : 40
        return `<li class="home-seat-chip${elim}">
          <span class="home-seat-name">${name}${aiTag}</span>
          ${cmd}
          <span class="home-seat-life">${safeLife} ♥</span>
        </li>`
      }).join('')
      : '<li class="home-seat-empty">No players seated yet</li>'

    const statusLabel = table.status === 'paused'
      ? 'Paused'
      : table.status === 'completed'
        ? 'Completed'
        : 'Active'

    const metaBits: string[] = []
    if (table.status === 'completed' && table.winnerName) {
      metaBits.push(`Winner: ${escapeHtml(table.winnerName)}`)
    }
    const safeTurn = Number.isFinite(Number(table.turnNumber)) ? Math.trunc(Number(table.turnNumber)) : 0
    metaBits.push(`Turn ${safeTurn}`)
    if (table.rulesEnabled) metaBits.push('Rules')
    if (table.planechaseEnabled) metaBits.push('Planechase')

    const timeLabel = table.status === 'completed' && table.completedAt
      ? `Completed ${formatTimestamp(table.completedAt)}`
      : table.status === 'paused' && table.pausedAt
        ? `Paused ${formatTimestamp(table.pausedAt)}`
        : `Updated ${formatTimestamp(table.updatedAt)}`

    let actionsMarkup = ''
    if (table.status === 'active') {
      actionsMarkup = `
        <button type="button" class="home-card-btn is-primary" data-action="open" data-table-id="${escapeHtml(table.id)}" data-testid="table-open-${escapeHtml(table.id)}">Open</button>
        <button type="button" class="home-card-btn" data-action="pause" data-table-id="${escapeHtml(table.id)}" data-testid="table-pause-${escapeHtml(table.id)}">Pause</button>
        <button type="button" class="home-card-btn is-danger" data-action="delete" data-table-id="${escapeHtml(table.id)}" data-testid="table-delete-${escapeHtml(table.id)}">Delete</button>
      `
    } else if (table.status === 'paused') {
      actionsMarkup = `
        <button type="button" class="home-card-btn is-primary" data-action="resume-open" data-table-id="${escapeHtml(table.id)}" data-testid="table-resume-${escapeHtml(table.id)}">Resume &amp; Open</button>
        <button type="button" class="home-card-btn" data-action="open" data-table-id="${escapeHtml(table.id)}" data-testid="table-open-${escapeHtml(table.id)}">View Paused</button>
        <button type="button" class="home-card-btn is-danger" data-action="delete" data-table-id="${escapeHtml(table.id)}" data-testid="table-delete-${escapeHtml(table.id)}">Delete</button>
      `
    } else {
      actionsMarkup = `
        <button type="button" class="home-card-btn is-primary" data-action="open" data-table-id="${escapeHtml(table.id)}" data-testid="table-review-${escapeHtml(table.id)}">Review</button>
        <button type="button" class="home-card-btn" data-action="export" data-table-id="${escapeHtml(table.id)}" data-testid="table-export-${escapeHtml(table.id)}">Export JSON</button>
        <button type="button" class="home-card-btn is-danger" data-action="delete" data-table-id="${escapeHtml(table.id)}" data-testid="table-delete-${escapeHtml(table.id)}">Delete</button>
      `
    }

    return `
      <article class="home-table-card" data-status="${escapeHtml(table.status)}" data-table-id="${escapeHtml(table.id)}" data-testid="table-card-${escapeHtml(table.id)}">
        <header class="home-card-header">
          <h2 class="home-card-title">${escapeHtml(table.name || table.id)}</h2>
          <span class="home-status-badge" data-status="${escapeHtml(table.status)}">${statusLabel}</span>
        </header>
        <div class="home-card-meta">${metaBits.join(' · ')}</div>
        <ul class="home-seat-list">${seatsMarkup}</ul>
        <div class="home-card-time">${escapeHtml(timeLabel)}</div>
        <div class="home-card-actions">${actionsMarkup}</div>
      </article>
    `
  }

  function renderTables(): void {
    updateCounts()
    const filtered = activeFilter === 'all'
      ? tables
      : tables.filter((t) => t.status === activeFilter)

    if (filtered.length === 0) {
      grid.innerHTML = ''
      emptyState.hidden = false
      emptyText.textContent = activeFilter === 'all'
        ? 'No tables yet. Create a new game to get started.'
        : `No ${activeFilter} tables right now.`
      return
    }
    emptyState.hidden = true
    grid.innerHTML = filtered.map(renderTableCard).join('')
  }

  function fetchTablesList(): void {
    if (socket.connected) {
      socket.timeout(5000).emit('list-tables', (error: Error | null, response: ServerResponse & { tables?: TableSummary[] }) => {
        if (destroyed) return
        if (!error && response?.ok && Array.isArray(response.tables)) {
          tables = response.tables
          renderTables()
        }
      })
    } else {
      void fetch('/api/tables', { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (destroyed || !Array.isArray(data?.tables)) return
          tables = data.tables
          renderTables()
        })
        .catch(() => {})
    }
  }

  filterTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      activeFilter = (tab.dataset.filter as StatusFilter) || 'all'
      filterTabs.forEach((t) => {
        const selected = t === tab
        t.classList.toggle('is-active', selected)
        t.setAttribute('aria-selected', String(selected))
      })
      renderTables()
    })
  })

  const openNewGameDialog = (): void => {
    newGameNameInput.value = ''
    newGameRulesInput.checked = false
    newGamePlanechaseInput.checked = false
    newGameStatus.textContent = ''
    newGameDialog.showModal()
    newGameNameInput.focus()
  }
  newGameBtn.addEventListener('click', openNewGameDialog)
  emptyNewBtn.addEventListener('click', openNewGameDialog)
  document.querySelector<HTMLButtonElement>('#new-game-close')!.addEventListener('click', () => newGameDialog.close())
  document.querySelector<HTMLButtonElement>('#new-game-cancel')!.addEventListener('click', () => newGameDialog.close())

  newGameForm.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!socket.connected) {
      newGameStatus.textContent = 'Connect to the server before creating a table.'
      return
    }
    newGameStatus.textContent = 'Creating table…'
    socket.timeout(5000).emit('create-table', {
      name: newGameNameInput.value.trim() || undefined,
      rulesEnabled: newGameRulesInput.checked,
      planechaseEnabled: newGamePlanechaseInput.checked,
    }, (error: Error | null, response: ServerResponse & { table?: TableSummary }) => {
      if (destroyed) return
      if (error || !response?.ok || !response.table) {
        newGameStatus.textContent = response?.error ?? 'Unable to create table.'
        return
      }
      newGameDialog.close()
      options.onOpenTable(response.table.id)
    })
  })

  document.querySelector<HTMLButtonElement>('#delete-table-close')!.addEventListener('click', () => deleteDialog.close())
  document.querySelector<HTMLButtonElement>('#delete-table-cancel')!.addEventListener('click', () => deleteDialog.close())
  deleteConfirmBtn.addEventListener('click', () => {
    const id = pendingDeleteTableId
    if (!id || !socket.connected) return
    pendingDeleteTableId = null
    deleteDialog.close()
    socket.timeout(5000).emit('delete-table', { tableId: id }, (error: Error | null, response: ServerResponse) => {
      if (destroyed) return
      if (error || !response?.ok) {
        showNotice(response?.error ?? 'Unable to delete that table.', 'error')
      } else {
        clearSeatResumeToken(id)
        showNotice('Table deleted.', 'success')
      }
    })
  })

  grid.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]')
    if (!button) return
    const action = button.dataset.action
    const tableId = button.dataset.tableId
    if (!tableId) return

    if (action === 'open') {
      options.onOpenTable(tableId)
      return
    }
    if (action === 'pause') {
      socket.timeout(5000).emit('pause-table', { tableId }, (error: Error | null, response: ServerResponse) => {
        if (destroyed) return
        if (error || !response?.ok) showNotice(response?.error ?? 'Unable to pause table.', 'error')
        else showNotice('Table paused.', 'success')
      })
      return
    }
    if (action === 'resume-open') {
      socket.timeout(5000).emit('resume-table', { tableId }, (error: Error | null, response: ServerResponse) => {
        if (destroyed) return
        if (error || !response?.ok) showNotice(response?.error ?? 'Unable to resume table.', 'error')
        else options.onOpenTable(tableId)
      })
      return
    }
    if (action === 'export') {
      void downloadBoardstateExport({ frontendVersion: FRONTEND_VERSION, tableId })
        .then(({ filename }) => {
          if (!destroyed) showNotice(`Exported ${filename}.`, 'success')
        })
        .catch((err: unknown) => {
          if (!destroyed) showNotice(err instanceof Error ? err.message : 'Export failed.', 'error')
        })
      return
    }
    if (action === 'delete') {
      const target = tables.find((t) => t.id === tableId)
      pendingDeleteTableId = tableId
      deleteMessage.textContent = `Permanently delete "${target?.name || tableId}" and its saved state? This cannot be undone.`
      deleteDialog.showModal()
    }
  })

  const handleTablesUpdated = (nextTables: TableSummary[]): void => {
    if (destroyed || !Array.isArray(nextTables)) return
    tables = nextTables
    renderTables()
  }

  const handleConnect = (): void => {
    if (destroyed) return
    connectionDot.dataset.state = 'online'
    connectionLabel.textContent = 'Connected'
    fetchTablesList()
  }

  const handleDisconnect = (): void => {
    if (destroyed) return
    connectionDot.dataset.state = 'offline'
    connectionLabel.textContent = 'Reconnecting…'
    backendVersionEl.textContent = 'Offline'
  }

  const handleServerVersion = (payload: { backendVersion?: string }): void => {
    if (destroyed) return
    if (payload?.backendVersion) {
      backendVersionEl.textContent = `v${payload.backendVersion}`
    }
  }

  socket.on('tables-list-updated', handleTablesUpdated)
  socket.on('connect', handleConnect)
  socket.on('disconnect', handleDisconnect)
  socket.on('server-version', handleServerVersion)

  const cachedVer = getCachedServerVersion()
  if (cachedVer?.backendVersion) backendVersionEl.textContent = `v${cachedVer.backendVersion}`
  if (socket.connected) {
    connectionDot.dataset.state = 'online'
    connectionLabel.textContent = 'Connected'
  }
  fetchTablesList()

  return {
    destroy(): void {
      destroyed = true
      socket.off('tables-list-updated', handleTablesUpdated)
      socket.off('connect', handleConnect)
      socket.off('disconnect', handleDisconnect)
      socket.off('server-version', handleServerVersion)
    },
  }
}
