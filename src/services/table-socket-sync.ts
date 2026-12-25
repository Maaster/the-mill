import type { GameLogEntry, JudgeEntry, JudgeStatus, SeatSnapshot, ServerResponse, ServerVersionPayload, TableSummary, TableSyncPayload, TurnState, ZoneViewerEntry } from '../models.ts'
import type { TableSocket } from './socket.ts'
import { fetchScryfallCollection } from './deck-data.ts'
import type { TableStore } from '../state/table-store.ts'
import { clearSeatResumeToken, loadSeatResumeToken } from '../state/table-store.ts'
import { FRONTEND_VERSION } from '../version.ts'

export type { ZoneViewerEntry }

export type CardMutationEventName =
  | 'move-sideboard-card'
  | 'move-card-to-battlefield'
  | 'move-card-to-command-zone'
  | 'move-card-to-graveyard'
  | 'move-card-to-library'
  | 'move-top-card-to-battlefield'
  | 'add-supplemental-card'
  | 'set-dungeon-room'

export type TableSocketSyncDeps = {
  socket: TableSocket
  store: TableStore
  connectionDot: HTMLElement
  connectionLabel: HTMLElement
  frontendVersionLabel: HTMLElement
  backendVersionLabel: HTMLElement
  tableNotice: HTMLOutputElement
  deckActionStatus: HTMLOutputElement
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  onRenderTable: (seats: SeatSnapshot[]) => void
  onRenderTurnIndicator: () => void
  onRenderBattlefield: (seat: SeatSnapshot) => void
  onRenderHand: (seat: SeatSnapshot | undefined) => void
  onRenderSideboard: (seat: SeatSnapshot | undefined) => void
  onUpdateLibraryControls: () => void
  onRenderPlanechaseAndSubgameHud?: () => void
  onRenderGameLog: (entries: GameLogEntry[]) => void
  onAppendGameLogEntry: (entry: GameLogEntry) => void
  onClearGameLog: () => void
  onRenderZoneViewers: (viewers: ZoneViewerEntry[]) => void
  onRemoveLibrarySearchCard: (cardId: string) => void
  onTableMetaUpdated?: (meta: TableSummary) => void
  onTableNotFound?: (error: string) => void
  onTableDeleted?: () => void
  isViewingHistoricalReplayFrame?: () => boolean
  onUpdateLiveSnapshot?: (seats: SeatSnapshot[], turnState: TurnState) => void
  onApplyReadOnlyLocks?: () => void
  initialServerVersion?: ServerVersionPayload | null
  zoneAnimator: {
    captureBeforeRender(): void
    animateAfterRender(seats: SeatSnapshot[], stack: NonNullable<TurnState['stack']>): void
    reset(): void
  }
  judgeDrawer: {
    setStatus(status: JudgeStatus): void
    setPublicHistory(entries: JudgeEntry[]): void
    addPublicEntry(entry: JudgeEntry): void
    clearPublicHistory(): void
    resetAll(): void
  }
}

export function createTableSocketSync(deps: TableSocketSyncDeps) {
  const {
    socket,
    store,
    connectionDot,
    connectionLabel,
    frontendVersionLabel,
    backendVersionLabel,
    tableNotice,
    deckActionStatus,
    showTableNotice,
    onRenderTable,
    onRenderTurnIndicator,
    onRenderBattlefield,
    onRenderHand,
    onRenderSideboard,
    onUpdateLibraryControls,
    onRenderPlanechaseAndSubgameHud,
    onRenderGameLog,
    onAppendGameLogEntry,
    onClearGameLog,
    onRenderZoneViewers,
    onRemoveLibrarySearchCard,
    onTableMetaUpdated,
    onTableNotFound,
    onTableDeleted,
    isViewingHistoricalReplayFrame,
    onUpdateLiveSnapshot,
    onApplyReadOnlyLocks,
    initialServerVersion = null,
    zoneAnimator,
    judgeDrawer,
  } = deps

  const tableId = typeof store.getTableId === 'function' ? store.getTableId() : 'default'

  let notifiedVersionMismatch = ''

  function emitCardMutation(
    eventName: CardMutationEventName,
    payload: Record<string, string | number>,
  ): Promise<ServerResponse> {
    return new Promise((resolve, reject) => {
      socket.timeout(5000).emit(eventName, payload, (error: Error | null, response: ServerResponse) => {
        if (error) reject(new Error('The table server did not respond.'))
        else resolve(response)
      })
    })
  }

  function emitCardAction(
    cardIds: string[],
    errorMessage: string,
    emit: (cardId: string, acknowledge: (error: Error | null, response: ServerResponse) => void) => void,
    successMessage?: string,
  ): void {
    const targetIds = [...new Set(cardIds)]
    if (!socket.connected || !targetIds.length) return

    let remaining = targetIds.length
    let failureMessage: string | null = null
    const acknowledge = (error: Error | null, response: ServerResponse): void => {
      if (error) failureMessage ??= 'The table server did not respond.'
      else if (!response.ok) failureMessage ??= response.error ?? errorMessage
      remaining -= 1
      if (remaining > 0) return
      if (failureMessage) showTableNotice(failureMessage)
      else if (successMessage) showTableNotice(successMessage, 'success')
    }

    targetIds.forEach((cardId) => emit(cardId, acknowledge))
  }

  function setZoneView(zone: 'library' | 'graveyard' | 'exile', targetSeatId: number, active: boolean): void {
    if (socket.connected) socket.emit('zone-view', { zone, targetSeatId, active })
  }

  function adjustSeatLife(seatId: number, delta: number): void {
    if (!store.ownedSeat() || store.ownedSeat()?.id !== seatId || (delta !== 1 && delta !== -1)) return
    socket.timeout(5000).emit('adjust-life', delta, (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to update that life total.')
    })
  }

  function adjustCardCounters(cardId: string, delta: 1 | -1): void {
    emitCardAction(store.getCardActionIds(cardId), 'Unable to update that creature counter.', (targetCardId, acknowledge) => {
      socket.timeout(5000).emit('adjust-plus-one-counters', { cardId: targetCardId, delta }, acknowledge)
    })
  }

  function adjustCardNumberCounter(cardId: string, delta: 1 | -1): void {
    emitCardAction(store.getCardActionIds(cardId), 'Unable to update that counter.', (targetCardId, acknowledge) => {
      socket.timeout(5000).emit('adjust-card-number-counter', { cardId: targetCardId, delta }, acknowledge)
    })
  }

  function adjustCardPowerToughness(cardId: string, stat: 'power' | 'toughness', delta: 1 | -1): void {
    emitCardAction(store.getCardActionIds(cardId), 'Unable to adjust P/T.', (targetCardId, acknowledge) => {
      socket.timeout(5000).emit('adjust-card-power-toughness', { cardId: targetCardId, stat, delta }, acknowledge)
    })
  }

  function deleteSelectedBattlefieldCard(): void {
    emitCardAction([...store.getSelectedCardIds()], 'Unable to delete that card.', (cardId, acknowledge) => {
      socket.timeout(5000).emit('delete-card', cardId, acknowledge)
    })
  }

  async function moveSideboardCard(name: string, x: number, y: number): Promise<void> {
    if (!store.ownedSeat()) return
    deckActionStatus.dataset.state = 'loading'
    deckActionStatus.textContent = `Moving ${name} to the battlefield...`
    try {
      const response = await emitCardMutation('move-sideboard-card', { name, x, y })
      if (!response.ok) throw new Error(response.error ?? 'Unable to move that sideboard card.')
      deckActionStatus.dataset.state = 'success'
      deckActionStatus.textContent = `${name} moved to your battlefield.`
    } catch (error) {
      deckActionStatus.dataset.state = 'error'
      deckActionStatus.textContent = error instanceof Error ? error.message : 'Unable to move that sideboard card.'
    }
  }

  async function runCardMutation(
    eventName: CardMutationEventName,
    payload: Record<string, string | number>,
    fallbackError: string,
    removeSearchCardId?: string,
  ): Promise<void> {
    try {
      const response = await emitCardMutation(eventName, payload)
      if (!response.ok) throw new Error(response.error ?? fallbackError)
      if (removeSearchCardId) onRemoveLibrarySearchCard(removeSearchCardId)
    } catch (error) {
      showTableNotice(error instanceof Error ? error.message : fallbackError)
    }
  }

  function moveBattlefieldCard(id: string, targetSeatId: number, x: number, y: number): Promise<void> {
    if (!socket.connected) return Promise.resolve()
    return runCardMutation('move-card-to-battlefield', { id, targetSeatId, x, y }, 'Unable to move that card.', id)
  }

  function setCommandZoneCard(id: string, targetSeatId: number, zone: 'commander' | 'companion'): Promise<void> {
    return runCardMutation('move-card-to-command-zone', { id, targetSeatId, zone }, `Unable to set the ${zone} card.`, id)
  }

  function moveCardToGraveyard(id: string, targetSeatId: number): Promise<void> {
    return runCardMutation('move-card-to-graveyard', { id, targetSeatId }, 'Unable to move that card to the graveyard.')
  }

  function moveCardToLibrary(id: string, targetSeatId: number, position: 'top' | 'bottom' = 'top'): Promise<void> {
    return runCardMutation('move-card-to-library', { id, targetSeatId, position }, 'Unable to move that card to the library.')
  }

  function moveTopCardToBattlefield(targetSeatId: number, x: number, y: number, pile?: 'attraction' | 'contraption'): Promise<void> {
    return runCardMutation('move-top-card-to-battlefield', { targetSeatId, x, y, ...(pile ? { pile } : {}) }, 'Unable to move the top card to the battlefield.')
  }

  function drawSupplementalCard(pile: 'attraction' | 'contraption'): void {
    if (!socket.connected || !store.ownedSeat()) return
    socket.timeout(5000).emit('draw-supplemental-card', { pile }, (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? `Unable to draw from the ${pile} deck.`)
    })
  }

  function drawTopCard(): void {
    const seat = store.ownedSeat()
    if (!socket.connected || !seat || seat.deckCount === 0 || store.getTurnState().rulesEnabled) return
    socket.timeout(5000).emit('draw-card', (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to draw the top card.')
      else {
        deckActionStatus.dataset.state = 'success'
        deckActionStatus.textContent = 'Drew 1 card.'
      }
    })
  }

  async function sortOwnedHandByManaValue(seatId: number): Promise<void> {
    const seat = store.ownedSeat()
    if (!socket.connected || !seat || seat.id !== seatId) return
    let cmcById: { id: string; cmc: number }[] = []
    const cardsMissingCmc = seat.handCards.filter((card) => !Number.isFinite(card.cmc) || card.cmc! < 0)
    if (cardsMissingCmc.length > 0) {
      try {
        const cardsByName = await fetchScryfallCollection([...new Set(cardsMissingCmc.map((card) => card.name))])
        const currentSeat = store.ownedSeat()
        if (!currentSeat || currentSeat.id !== seatId) return
        cmcById = cardsMissingCmc.flatMap((card) => {
          const scryfallCard = cardsByName.get(card.name.toLowerCase())
          return typeof scryfallCard?.cmc === 'number' ? [{ id: card.id, cmc: scryfallCard.cmc }] : []
        })
      } catch (error) {
        showTableNotice(error instanceof Error ? error.message : 'Unable to look up mana values.')
        return
      }
    }
    socket.timeout(5000).emit('sort-hand-by-mana-value', { cmcById }, (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to sort your hand.')
    })
  }

  function resumeSavedSeat(): void {
    if (!socket.connected || destroyed) return
    if (store.isTableCompleted?.()) return
    const resumeToken = loadSeatResumeToken(tableId)
    if (!resumeToken) return
    socket.timeout(5000).emit('resume-seat', resumeToken, (error: Error | null, response: ServerResponse) => {
      if (destroyed) return
      if (error) showTableNotice('The table server did not respond while restoring your seat.')
      else if (!response.ok) {
        if (response.error !== 'That seat is still connected in another tab.'
          && response.error !== 'This table is completed and read-only.') {
          clearSeatResumeToken(tableId)
        }
        if (response.error !== 'This table is completed and read-only.') {
          showTableNotice(response.error ?? 'Your previous seat is no longer available.')
        }
      }
    })
  }

  function joinCurrentTable(): void {
    if (!socket.connected || destroyed) return
    lastTableSyncSeq = -1
    hasAtomicTableSync = false
    if (typeof socket.timeout !== 'function') {
      resumeSavedSeat()
      return
    }
    socket.timeout(5000).emit('join-table', { tableId }, (error: Error | null, response: ServerResponse & { table?: TableSummary }) => {
      if (destroyed) return
      if (error) {
        showTableNotice('The table server did not respond while joining this table.')
        return
      }
      if (!response?.ok) {
        const msg = response?.error ?? `Table "${tableId}" could not be joined.`
        showTableNotice(msg)
        onTableNotFound?.(msg)
        return
      }
      if (response.table) {
        store.setTableMeta?.(response.table)
        onTableMetaUpdated?.(response.table)
      }
      resumeSavedSeat()
    })
  }

  const handleConnect = (): void => {
    connectionDot.dataset.state = 'online'
    connectionLabel.textContent = 'CONNECTED'
    onRenderTable(store.getSeats())
    tableNotice.textContent = ''
    joinCurrentTable()
  }

  const handleDisconnect = (): void => {
    pendingSeats = null
    pendingTurnState = null
    hasAtomicTableSync = false
    lastTableSyncSeq = -1
    connectionDot.dataset.state = 'offline'
    connectionLabel.textContent = 'RECONNECTING'
    backendVersionLabel.textContent = 'Offline'
    store.setSeats([])
    zoneAnimator.reset()
    onRenderTable(store.getSeats())
  }

  const handleServerVersion = (payload: { backendVersion?: string; testMode?: boolean }): void => {
    if (payload?.testMode === true) {
      ;(window as Window & { __MTG_TEST_STATE__?: () => unknown }).__MTG_TEST_STATE__ = () => ({
        seatId: store.ownedSeat()?.id ?? null,
        seats: store.getSeats(),
        turnState: store.getTurnState(),
        lastNotice: tableNotice.textContent ?? '',
        lastNoticeState: tableNotice.dataset.state ?? '',
      })
    }
    if (typeof payload?.backendVersion === 'string' && payload.backendVersion.length > 0) {
      backendVersionLabel.textContent = `v${payload.backendVersion}`
      const versionBar = frontendVersionLabel.closest('.tools-version-bar')
      const mismatched = payload.backendVersion !== FRONTEND_VERSION
      versionBar?.classList.toggle('is-mismatch', mismatched)
      if (mismatched && notifiedVersionMismatch !== payload.backendVersion) {
        notifiedVersionMismatch = payload.backendVersion
        showTableNotice(`Frontend v${FRONTEND_VERSION} is behind server v${payload.backendVersion} — refresh the page to update.`)
      }
    }
  }

  let pendingSeats: SeatSnapshot[] | null = null
  let pendingTurnState: TurnState | null = null
  let flushScheduled = false
  let hasAtomicTableSync = false
  let lastTableSyncSeq = -1
  let destroyed = false

  function flushPendingState(): void {
    flushScheduled = false
    if (destroyed) return
    const nextSeats = pendingSeats
    const nextTurnState = pendingTurnState
    pendingSeats = null
    pendingTurnState = null
    if (nextSeats === null && nextTurnState === null) return

    if (nextSeats !== null) {
      const effectiveTurnState = nextTurnState ?? store.getTurnState()
      onUpdateLiveSnapshot?.(nextSeats, effectiveTurnState)
      if (isViewingHistoricalReplayFrame?.()) return
      if (nextTurnState !== null) {
        store.setTurnState(nextTurnState)
      }
      onRenderTable(nextSeats)
      return
    }

    if (nextTurnState !== null) {
      onUpdateLiveSnapshot?.(store.getSeats(), nextTurnState)
      if (isViewingHistoricalReplayFrame?.()) return
      zoneAnimator.captureBeforeRender()
      const prevTurnState = store.getTurnState()
      const prevRulesEnabled = prevTurnState.rulesEnabled === true
      const prevCombatKey = JSON.stringify({ a: prevTurnState.attackers ?? [], b: prevTurnState.blockers ?? [] })
      store.setTurnState(nextTurnState)
      const nextRulesEnabled = nextTurnState.rulesEnabled === true
      const nextCombatKey = JSON.stringify({ a: nextTurnState.attackers ?? [], b: nextTurnState.blockers ?? [] })
      onRenderTurnIndicator()
      if (prevRulesEnabled !== nextRulesEnabled || prevCombatKey !== nextCombatKey) {
        for (const seat of store.getSeats()) onRenderBattlefield(seat)
      }
      const mine = store.ownedSeat()
      onRenderHand(mine)
      onRenderSideboard(mine)
      onUpdateLibraryControls()
      onRenderPlanechaseAndSubgameHud?.()
      if (typeof store.isTableReadOnly === 'function' && store.isTableReadOnly()) {
        onApplyReadOnlyLocks?.()
      }
      zoneAnimator.animateAfterRender(store.getSeats(), nextTurnState.stack ?? [])
    }
  }

  function scheduleStateFlush(): void {
    if (flushScheduled || destroyed) return
    flushScheduled = true
    queueMicrotask(flushPendingState)
  }

  const handleTableSync = (payload: TableSyncPayload): void => {
    if (destroyed || !payload || !Array.isArray(payload.seats) || !payload.turnState) return
    if (payload.tableId && payload.tableId !== tableId) return
    if (typeof payload.stateSeq === 'number' && payload.stateSeq <= lastTableSyncSeq) return
    if (typeof payload.stateSeq === 'number') {
      lastTableSyncSeq = payload.stateSeq
    }
    hasAtomicTableSync = true
    pendingSeats = null
    pendingTurnState = null
    if (payload.tableMeta) {
      store.setTableMeta?.(payload.tableMeta)
      onTableMetaUpdated?.(payload.tableMeta)
    }
    onUpdateLiveSnapshot?.(payload.seats, payload.turnState)
    if (isViewingHistoricalReplayFrame?.()) return
    store.setTurnState(payload.turnState)
    onRenderTable(payload.seats)
  }

  const handleTableMeta = (meta: TableSummary): void => {
    if (destroyed || !meta || meta.id !== tableId) return
    store.setTableMeta?.(meta)
    onTableMetaUpdated?.(meta)
  }

  const handleTableDeleted = (payload: { tableId: string }): void => {
    if (destroyed || payload?.tableId !== tableId) return
    clearSeatResumeToken(tableId)
    showTableNotice('This table was deleted.')
    onTableDeleted?.()
  }

  const handleTableState = (seats: SeatSnapshot[]): void => {
    if (hasAtomicTableSync) return
    pendingSeats = seats
    scheduleStateFlush()
  }

  const handleTurnState = (state: TurnState): void => {
    if (hasAtomicTableSync) return
    pendingTurnState = state
    scheduleStateFlush()
  }

  const handleBoardReset = (): void => {
    clearSeatResumeToken(tableId)
    store.setCopiedCard(null)
    store.setSelectedCard(null)
    zoneAnimator.reset()
    judgeDrawer.resetAll()
    showTableNotice('The whole table was reset.', 'success')
  }

  const unsubscribers: Array<() => void> = []
  function listen<Ev extends keyof import('../../shared/types/protocol.ts').ServerToClientEvents | 'connect' | 'disconnect'>(
    event: Ev,
    handler: Ev extends keyof import('../../shared/types/protocol.ts').ServerToClientEvents
      ? import('../../shared/types/protocol.ts').ServerToClientEvents[Ev]
      : () => void,
  ): void {
    const wrapped = handler as never
    socket.on(event, wrapped)
    unsubscribers.push(() => socket.off(event, wrapped))
  }

  const handleTableNotice = (payload: { message: string; state?: 'error' | 'success' }): void => {
    if (destroyed || !payload?.message) return
    showTableNotice(payload.message, payload.state ?? 'success')
  }

  listen('connect', handleConnect)
  listen('disconnect', handleDisconnect)
  listen('server-version', handleServerVersion)
  listen('table-sync', handleTableSync)
  listen('table-meta', handleTableMeta)
  listen('table-deleted', handleTableDeleted)
  listen('table-notice', handleTableNotice)
  listen('table-state', handleTableState)
  listen('game-log-history', (entries: GameLogEntry[]) => onRenderGameLog(entries))
  listen('game-log-entry', (entry: GameLogEntry) => onAppendGameLogEntry(entry))
  listen('game-log-cleared', () => onClearGameLog())
  listen('judge-status', (status: JudgeStatus) => judgeDrawer.setStatus(status))
  listen('judge-public-history', (entries: JudgeEntry[]) => judgeDrawer.setPublicHistory(entries))
  listen('judge-public-message', (entry: JudgeEntry) => judgeDrawer.addPublicEntry(entry))
  listen('judge-public-cleared', () => judgeDrawer.clearPublicHistory())
  listen('zone-viewers', (viewers: ZoneViewerEntry[]) => onRenderZoneViewers(viewers))
  listen('turn-state', handleTurnState)
  listen('board-reset', handleBoardReset)

  if (initialServerVersion) handleServerVersion(initialServerVersion)

  if (socket.connected) {
    connectionDot.dataset.state = 'online'
    connectionLabel.textContent = 'CONNECTED'
    joinCurrentTable()
  }

  function destroy(): void {
    destroyed = true
    pendingSeats = null
    pendingTurnState = null
    hasAtomicTableSync = false
    lastTableSyncSeq = -1
    for (const unsubscribe of unsubscribers) unsubscribe()
    if (socket.connected && typeof socket.emit === 'function') {
      socket.emit('leave-table')
    }
  }

  return {
    emitCardMutation,
    emitCardAction,
    setZoneView,
    adjustSeatLife,
    adjustCardCounters,
    adjustCardNumberCounter,
    adjustCardPowerToughness,
    deleteSelectedBattlefieldCard,
    moveSideboardCard,
    moveBattlefieldCard,
    setCommandZoneCard,
    moveCardToGraveyard,
    moveCardToLibrary,
    moveTopCardToBattlefield,
    drawSupplementalCard,
    drawTopCard,
    sortOwnedHandByManaValue,
    resumeSavedSeat,
    destroy,
  }
}
