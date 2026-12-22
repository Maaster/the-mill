import type { SeatSnapshot, ServerResponse, TableSummary, TurnState } from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import type { TableStore } from '../state/table-store.ts'

export type ReplayFrameMeta = {
  index: number
  turnNumber: number
  activeSeatId: number | null
  step: string | null
  label: string
  timestamp: number
  gameLogLength: number
}

export type ReplayFramePayload = ReplayFrameMeta & {
  frameCount: number
  seats: SeatSnapshot[]
  turnState: TurnState
}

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
  onShowReplayFrame?: (seats: SeatSnapshot[], turnState: TurnState, gameLogLength?: number | null) => void
}

export function createTableLifecycleUi(deps: TableLifecycleUiDeps) {
  const { socket, store, tableId, promptDialog, showTableNotice, onNavigateHome, onShowReplayFrame } = deps

  const tableViewport = document.querySelector<HTMLElement>('.table-viewport')!
  const backToHomescreenButton = document.querySelector<HTMLButtonElement>('#back-to-homescreen')
  const tableStatusPill = document.querySelector<HTMLElement>('#table-status-pill')
  const tableNameBadge = document.querySelector<HTMLElement>('#table-name-badge')
  const tableStatusLabel = document.querySelector<HTMLElement>('#table-status-label')
  const tableLifecycleBanner = document.querySelector<HTMLElement>('#table-lifecycle-banner')
  const tableLifecycleBannerText = document.querySelector<HTMLElement>('#table-lifecycle-banner-text')
  const bannerResumeTableButton = document.querySelector<HTMLButtonElement>('#banner-resume-table')
  const bannerBackHomeButton = document.querySelector<HTMLButtonElement>('#banner-back-home')
  const replayControls = document.querySelector<HTMLElement>('#replay-controls')
  const replayPrevButton = document.querySelector<HTMLButtonElement>('#replay-prev-btn')
  const replayNextButton = document.querySelector<HTMLButtonElement>('#replay-next-btn')
  const replayFrameLabel = document.querySelector<HTMLElement>('#replay-frame-label')
  const drawerBackHomeButton = document.querySelector<HTMLButtonElement>('#drawer-back-home')
  const drawerTableEyebrow = document.querySelector<HTMLElement>('#drawer-table-eyebrow')
  const togglePauseTableButton = document.querySelector<HTMLButtonElement>('#toggle-pause-table')
  const completeTableButton = document.querySelector<HTMLButtonElement>('#complete-table-btn')

  let replayFrames: ReplayFrameMeta[] = []
  let replayIndex = -1
  let replayLoadedForTable: string | null = null
  let replayLoading = false
  let destroyed = false
  let summaryAbortController: AbortController | null = null
  let frameAbortController: AbortController | null = null
  let liveSnapshot: { seats: SeatSnapshot[]; turnState: TurnState } | null = null
  const replayFrameCache = new Map<number, ReplayFramePayload>()

  function isViewingHistoricalReplayFrame(): boolean {
    return store.isTableCompleted()
      && replayFrames.length > 0
      && replayIndex >= 0
      && replayIndex < replayFrames.length - 1
  }

  function setLiveSnapshot(seats: SeatSnapshot[], turnState: TurnState): void {
    liveSnapshot = { seats, turnState }
  }

  function updateReplayControlsUi(): void {
    if (destroyed || !replayControls || !replayPrevButton || !replayNextButton || !replayFrameLabel) return
    const hasReplay = store.isTableCompleted() && replayFrames.length > 0 && replayIndex >= 0
    replayControls.hidden = !hasReplay
    if (!hasReplay) return
    const meta = replayFrames[replayIndex]
    replayPrevButton.disabled = replayLoading || replayIndex <= 0
    replayNextButton.disabled = replayLoading || replayIndex >= replayFrames.length - 1
    replayFrameLabel.textContent = `${meta?.label ?? `Frame ${replayIndex + 1}`} (${replayIndex + 1}/${replayFrames.length})`
  }

  function applyReplayPayload(index: number, payload: ReplayFramePayload): void {
    const isFinalFrame = index === replayFrames.length - 1
    replayIndex = index
    if (isFinalFrame && liveSnapshot) {
      onShowReplayFrame?.(liveSnapshot.seats, liveSnapshot.turnState, null)
    } else {
      const logLimit = !isFinalFrame && typeof payload.gameLogLength === 'number'
        ? payload.gameLogLength
        : null
      onShowReplayFrame?.(payload.seats, payload.turnState, logLimit)
    }
  }

  async function showReplayFrame(index: number): Promise<void> {
    if (destroyed || index < 0 || index >= replayFrames.length || replayLoading) return
    const isFinalFrame = index === replayFrames.length - 1
    if (isFinalFrame && liveSnapshot) {
      replayIndex = index
      onShowReplayFrame?.(liveSnapshot.seats, liveSnapshot.turnState, null)
      updateReplayControlsUi()
      return
    }
    const cached = replayFrameCache.get(index)
    if (cached) {
      applyReplayPayload(index, cached)
      updateReplayControlsUi()
      return
    }
    frameAbortController?.abort()
    const controller = new AbortController()
    frameAbortController = controller
    replayLoading = true
    updateReplayControlsUi()
    try {
      const res = await fetch(`/api/tables/${encodeURIComponent(tableId)}/replay/${index}`, {
        signal: controller.signal,
      })
      if (destroyed || controller.signal.aborted) return
      if (!res.ok) {
        showTableNotice('Unable to load replay frame.')
        return
      }
      const data = await res.json() as { ok?: boolean; frame?: ReplayFramePayload }
      if (destroyed || controller.signal.aborted) return
      if (!data?.ok || !data.frame) return
      replayFrameCache.set(index, data.frame)
      applyReplayPayload(index, data.frame)
    } catch {
      if (destroyed || controller.signal.aborted) return
      showTableNotice('Unable to load replay frame.')
    } finally {
      if (frameAbortController === controller) frameAbortController = null
      replayLoading = false
      if (!destroyed) updateReplayControlsUi()
    }
  }

  async function loadReplaySummary(): Promise<void> {
    if (destroyed || replayLoadedForTable === tableId || !store.isTableCompleted()) return
    replayLoadedForTable = tableId
    summaryAbortController?.abort()
    const controller = new AbortController()
    summaryAbortController = controller
    try {
      const res = await fetch(`/api/tables/${encodeURIComponent(tableId)}/replay`, {
        signal: controller.signal,
      })
      if (destroyed || controller.signal.aborted) return
      if (!res.ok) {
        replayFrames = []
        replayIndex = -1
        updateReplayControlsUi()
        return
      }
      const data = await res.json() as { ok?: boolean; replay?: { frames?: ReplayFrameMeta[] } }
      if (destroyed || controller.signal.aborted) return
      replayFrames = Array.isArray(data?.replay?.frames) ? data.replay.frames : []
      replayIndex = replayFrames.length > 0 ? replayFrames.length - 1 : -1
      updateReplayControlsUi()
    } catch {
      if (destroyed || controller.signal.aborted) return
      replayFrames = []
      replayIndex = -1
      updateReplayControlsUi()
    } finally {
      if (summaryAbortController === controller) summaryAbortController = null
    }
  }

  replayPrevButton?.addEventListener('click', () => {
    void showReplayFrame(replayIndex - 1)
  })
  replayNextButton?.addEventListener('click', () => {
    void showReplayFrame(replayIndex + 1)
  })

  function applyTableMeta(meta: TableSummary): void {
    if (destroyed) return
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
        void loadReplaySummary()
      } else {
        tableLifecycleBanner.hidden = true
        bannerResumeTableButton.hidden = true
        if (replayControls) replayControls.hidden = true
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
    const buttonSelectors = [
      '#reset-board',
      '#open-deck-import',
      '#open-add-ai',
      '#toggle-combat-rules',
      '#start-game',
      '#end-turn',
      '#advance-combat-step',
      '#undo-last-action',
      '#pass-turn',
      '#cancel-phase-skip',
      '#toggle-auto-pass',
      '#order-combat-blockers',
      '#planechase-roll-die-btn',
      '#toggle-planechase',
      '#toggle-planechase-deck-mode',
      '#subgame-concede-btn',
    ]
    for (const selector of buttonSelectors) {
      const btn = document.querySelector<HTMLButtonElement>(selector)
      if (btn) btn.disabled = true
    }
    document.querySelectorAll<HTMLButtonElement>('#phase-track [data-phase-id]').forEach((pill) => {
      pill.disabled = true
      pill.classList.remove('is-clickable')
    })
    document.querySelectorAll<HTMLButtonElement>(
      '.switcher-life-step, [data-life-seat], #phase-bar-quick-actions button, #special-actions-bar button',
    ).forEach((btn) => {
      btn.disabled = true
    })
  }

  function showTableNotFound(): void {
    if (destroyed || !tableLifecycleBanner || !tableLifecycleBannerText) return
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
    if (!socket.connected || destroyed) return
    const isPaused = store.isTablePaused()
    const eventName = isPaused ? 'resume-table' : 'pause-table'
    socket.timeout(5000).emit(eventName, { tableId }, (error: Error | null, response: ServerResponse & { table?: TableSummary }) => {
      if (destroyed) return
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
    if (!socket.connected || store.isTableCompleted() || destroyed) return
    void (async () => {
      const confirmed = await promptDialog.confirm(
        'Archive game',
        'Mark this table as completed and archive it in read-only review mode? All hands will be revealed and no further changes can be made.',
        { confirmLabel: 'Archive game', cancelLabel: 'Cancel', eyebrow: 'COMPLETE TABLE' },
      )
      if (!confirmed || destroyed) return
      socket.timeout(5000).emit('complete-table', { tableId }, (error: Error | null, response: ServerResponse & { table?: TableSummary }) => {
        if (destroyed) return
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

  function destroy(): void {
    destroyed = true
    summaryAbortController?.abort()
    summaryAbortController = null
    frameAbortController?.abort()
    frameAbortController = null
  }

  return {
    applyTableMeta,
    applyReadOnlyButtonLocks,
    showTableNotFound,
    showReplayFrame,
    isViewingHistoricalReplayFrame,
    setLiveSnapshot,
    destroy,
  }
}
