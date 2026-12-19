import type { ServerResponse, TableSummary } from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import type { TableStore } from '../state/table-store.ts'

export type TableLifecycleUiDeps = {
  socket: TableSocket
  store: TableStore
  tableId: string
  promptDialog: {
    confirm: (
      title: string,
      message: string,
      options?: { confirmLabel?: string; cancelLabel?: string; eyebrow?: string },
    ) => Promise<boolean>
  }
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  onNavigateHome?: () => void
}

export function createTableLifecycleUi(deps: TableLifecycleUiDeps) {
  const { socket, store, tableId, promptDialog, showTableNotice, onNavigateHome } = deps

  const tableViewport = document.querySelector<HTMLElement>('.table-viewport')!
  const backToHomescreenButton = document.querySelector<HTMLButtonElement>('#back-to-homescreen')
  const tableStatusPill = document.querySelector<HTMLElement>('#table-status-pill')
  const tableNameBadge = document.querySelector<HTMLElement>('#table-name-badge')
  const tableStatusLabel = document.querySelector<HTMLElement>('#table-status-label')
  const tableLifecycleBanner = document.querySelector<HTMLElement>('#table-lifecycle-banner')
  const tableLifecycleBannerText = document.querySelector<HTMLElement>('#table-lifecycle-banner-text')
  const bannerResumeTableButton = document.querySelector<HTMLButtonElement>('#banner-resume-table')
  const bannerBackHomeButton = document.querySelector<HTMLButtonElement>('#banner-back-home')
  const drawerBackHomeButton = document.querySelector<HTMLButtonElement>('#drawer-back-home')
  const drawerTableEyebrow = document.querySelector<HTMLElement>('#drawer-table-eyebrow')
  const togglePauseTableButton = document.querySelector<HTMLButtonElement>('#toggle-pause-table')
  const completeTableButton = document.querySelector<HTMLButtonElement>('#complete-table-btn')
  const resetBoardButton = document.querySelector<HTMLButtonElement>('#reset-board')
  const importButton = document.querySelector<HTMLButtonElement>('#open-deck-import')
  const openAddAiButton = document.querySelector<HTMLButtonElement>('#open-add-ai')
  const toggleCombatRulesButton = document.querySelector<HTMLButtonElement>('#toggle-combat-rules')
  const startGameButton = document.querySelector<HTMLButtonElement>('#start-game')
  const endTurnButton = document.querySelector<HTMLButtonElement>('#end-turn')

  function applyTableMeta(meta: TableSummary): void {
    const status = meta.status ?? 'active'
    if (tableNameBadge) tableNameBadge.textContent = meta.name || meta.id
    if (tableStatusPill) tableStatusPill.dataset.status = status
    if (tableStatusLabel) {
      tableStatusLabel.textContent = status === 'paused' ? 'Paused' : status === 'completed' ? 'Completed' : 'Active'
    }
    if (drawerTableEyebrow) drawerTableEyebrow.textContent = `THE MILL · ${meta.name || meta.id}`
    tableViewport.dataset.tableStatus = status
    const isPaused = status === 'paused'
    const isCompleted = status === 'completed'
    const isReadOnly = isPaused || isCompleted
    tableViewport.classList.toggle('is-table-paused', isPaused)
    tableViewport.classList.toggle('is-table-completed', isCompleted)
    tableViewport.classList.toggle('is-table-readonly', isReadOnly)

    if (tableLifecycleBanner && tableLifecycleBannerText && bannerResumeTableButton) {
      if (isPaused) {
        tableLifecycleBanner.hidden = false
        tableLifecycleBanner.dataset.status = 'paused'
        tableLifecycleBannerText.textContent = 'Table Paused — gameplay actions are locked until resumed.'
        bannerResumeTableButton.hidden = false
      } else if (isCompleted) {
        tableLifecycleBanner.hidden = false
        tableLifecycleBanner.dataset.status = 'completed'
        const winnerText = meta.winnerName ? `Winner: ${meta.winnerName}` : 'Game Completed'
        const turnText = `Turn ${meta.turnNumber ?? 0}`
        const timeText = meta.completedAt
          ? new Date(meta.completedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
          : ''
        tableLifecycleBannerText.textContent = `Completed Game Review · ${winnerText} · ${turnText}${timeText ? ` · ${timeText}` : ''} (Read-Only · All Hands Revealed)`
        bannerResumeTableButton.hidden = true
      } else {
        tableLifecycleBanner.hidden = true
        bannerResumeTableButton.hidden = true
      }
    }

    if (togglePauseTableButton) {
      togglePauseTableButton.hidden = isCompleted
      togglePauseTableButton.textContent = isPaused ? 'Resume game' : 'Pause game'
    }
    if (completeTableButton) completeTableButton.hidden = isCompleted
    if (isReadOnly) applyReadOnlyButtonLocks()
  }

  function applyReadOnlyButtonLocks(): void {
    if (resetBoardButton) resetBoardButton.disabled = true
    if (importButton) importButton.disabled = true
    if (openAddAiButton) openAddAiButton.disabled = true
    if (toggleCombatRulesButton) toggleCombatRulesButton.disabled = true
    if (startGameButton) startGameButton.disabled = true
    if (endTurnButton) endTurnButton.disabled = true
  }

  function showTableNotFound(): void {
    if (!tableLifecycleBanner || !tableLifecycleBannerText) return
    tableLifecycleBanner.hidden = false
    tableLifecycleBanner.dataset.status = 'error'
    tableLifecycleBannerText.textContent = `Table "${tableId}" was not found.`
    if (bannerResumeTableButton) bannerResumeTableButton.hidden = true
  }

  const navigateHome = (): void => {
    onNavigateHome?.()
  }
  backToHomescreenButton?.addEventListener('click', navigateHome)
  bannerBackHomeButton?.addEventListener('click', navigateHome)
  drawerBackHomeButton?.addEventListener('click', navigateHome)

  const handleTogglePause = (): void => {
    if (!socket.connected) return
    const isPaused = store.isTablePaused()
    const eventName = isPaused ? 'resume-table' : 'pause-table'
    socket.timeout(5000).emit(eventName, { tableId }, (error: Error | null, response: ServerResponse & { table?: TableSummary }) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response?.ok) showTableNotice(response?.error ?? `Unable to ${isPaused ? 'resume' : 'pause'} this table.`)
      else {
        if (response.table) {
          store.setTableMeta(response.table)
          applyTableMeta(response.table)
        }
        showTableNotice(isPaused ? 'Game resumed.' : 'Game paused.', 'success')
      }
    })
  }
  togglePauseTableButton?.addEventListener('click', handleTogglePause)
  bannerResumeTableButton?.addEventListener('click', () => {
    if (store.isTablePaused()) handleTogglePause()
  })

  completeTableButton?.addEventListener('click', () => {
    if (!socket.connected || store.isTableCompleted()) return
    void (async () => {
      const confirmed = await promptDialog.confirm(
        'Archive game',
        'Mark this table as completed and archive it in read-only review mode? All hands will be revealed and no further changes can be made.',
        { confirmLabel: 'Archive game', cancelLabel: 'Cancel', eyebrow: 'COMPLETE TABLE' },
      )
      if (!confirmed) return
      socket.timeout(5000).emit('complete-table', { tableId }, (error: Error | null, response: ServerResponse & { table?: TableSummary }) => {
        if (error) showTableNotice('The table server did not respond.')
        else if (!response?.ok) showTableNotice(response?.error ?? 'Unable to archive this table.')
        else {
          if (response.table) {
            store.setTableMeta(response.table)
            applyTableMeta(response.table)
          }
          showTableNotice('Table archived in read-only review mode.', 'success')
        }
      })
    })()
  })

  return {
    applyTableMeta,
    applyReadOnlyButtonLocks,
    showTableNotFound,
  }
}
