import {
  type BattlefieldCard,
  type GameLogEntry,
  type JudgeFocusTarget,
  type SeatSnapshot,
  type TableSummary,
  type TurnState,
} from '../models.ts'
import { players } from '../app-shell.ts'
import { formatSeatDisplayName } from '../domain/seat-display.ts'

export type { GameLogEntry }

export const SEAT_RESUME_TOKEN_KEY = 'the-mill-seat-resume-token'
export const PLAYER_NAME_STORAGE_KEY = 'the-mill-player-name'
export const AUTO_PASS_STORAGE_KEY = 'the-mill-auto-pass'

export function getSeatResumeTokenKey(tableId = 'default'): string {
  return `${SEAT_RESUME_TOKEN_KEY}:${tableId}`
}

export function loadSeatResumeToken(tableId = 'default'): string | null {
  const key = getSeatResumeTokenKey(tableId)
  const scoped = localStorage.getItem(key)
  if (scoped) return scoped
  if (tableId === 'default') {
    const legacy = localStorage.getItem(SEAT_RESUME_TOKEN_KEY)
    if (legacy) {
      localStorage.setItem(key, legacy)
      localStorage.removeItem(SEAT_RESUME_TOKEN_KEY)
      return legacy
    }
  }
  return null
}

export function saveSeatResumeToken(tableId: string, token: string): void {
  localStorage.setItem(getSeatResumeTokenKey(tableId), token)
}

export function clearSeatResumeToken(tableId = 'default'): void {
  localStorage.removeItem(getSeatResumeTokenKey(tableId))
  if (tableId === 'default') localStorage.removeItem(SEAT_RESUME_TOKEN_KEY)
}

export type PublicZoneKind = 'graveyard' | 'exile' | 'phasedOut'

export type ViewedPublicZone = {
  seatId: number
  zone: PublicZoneKind
} | null

export function getSeatDisplayName(seat: Pick<SeatSnapshot, 'id' | 'playerName'>): string {
  return formatSeatDisplayName(seat, players, 'player')
}

export type TableStore = ReturnType<typeof createTableStore>

export function createTableStore(initialTableId = 'default') {
  const tableId = initialTableId || 'default'
  let tableMeta: TableSummary | null = null
  let tableSeats: SeatSnapshot[] = []
  let turnState: TurnState = { turnNumber: 0, activeSeatId: null }
  let dragAnchor = { x: 0.5, y: 0.5 }
  let selectedBattlefieldCardIds = new Set<string>()
  let selectedBattlefieldCardId: string | null = null
  let copiedBattlefieldCard: BattlefieldCard | null = null
  let pointerPosition: { x: number; y: number } | null = null
  let viewedPublicZone: ViewedPublicZone = null
  let selectedOpponentSeatId: number | null = null
  let spectatorBottomSeatId: number | null = null
  let handTrayCollapsed = false

  function getSeats(): SeatSnapshot[] {
    return tableSeats
  }

  function setSeats(seats: SeatSnapshot[]): void {
    tableSeats = seats
  }

  function getTurnState(): TurnState {
    return turnState
  }

  function setTurnState(state: TurnState): void {
    turnState = state
  }

  function ownedSeat(): SeatSnapshot | undefined {
    const prioritySeat = tableSeats.find((seat) =>
      seat.id === turnState.prioritySeatId && seat.isMine)
    if (prioritySeat) return prioritySeat
    const activeSeat = tableSeats.find((seat) =>
      seat.id === turnState.activeSeatId && seat.isMine)
    if (activeSeat) return activeSeat
    return tableSeats.find((seat) => seat.isMine)
  }

  function setSelectedCards(cardIds: Iterable<string>, primaryCardId: string | null = null): void {
    selectedBattlefieldCardIds = new Set(cardIds)
    selectedBattlefieldCardId = primaryCardId && selectedBattlefieldCardIds.has(primaryCardId)
      ? primaryCardId
      : [...selectedBattlefieldCardIds].pop() ?? null
    document.querySelectorAll<HTMLButtonElement>('.face-up-card').forEach((card) => {
      const selected = selectedBattlefieldCardIds.has(card.dataset.battlefieldCardId ?? '')
      card.classList.toggle('is-selected', selected)
      card.setAttribute('aria-pressed', String(selected))
    })
  }

  function setSelectedCard(cardId: string | null): void {
    setSelectedCards(cardId ? [cardId] : [], cardId)
  }

  function toggleSelectedCard(cardId: string): void {
    const nextSelection = new Set(selectedBattlefieldCardIds)
    if (nextSelection.has(cardId)) nextSelection.delete(cardId)
    else nextSelection.add(cardId)
    setSelectedCards(nextSelection, nextSelection.has(cardId) ? cardId : null)
  }

  function pruneSelectionToLiveSeats(seats: SeatSnapshot[]): void {
    const liveCardIds = new Set(seats.flatMap((seat) => seat.battlefieldCards.map((card) => card.id)))
    if ([...selectedBattlefieldCardIds].some((cardId) => !liveCardIds.has(cardId))) {
      setSelectedCards(
        [...selectedBattlefieldCardIds].filter((cardId) => liveCardIds.has(cardId)),
        selectedBattlefieldCardId,
      )
    }
  }

  function getCardActionIds(cardId: string | undefined): string[] {
    if (!cardId) return []
    return selectedBattlefieldCardIds.has(cardId) ? [...selectedBattlefieldCardIds] : [cardId]
  }

  function getActionBattlefieldCards(cardId: string | undefined): BattlefieldCard[] {
    const targetIds = new Set(getCardActionIds(cardId))
    return tableSeats.flatMap((seat) => seat.battlefieldCards).filter((card) => targetIds.has(card.id))
  }

  function resolveJudgeFocusForCardId(cardId: string): JudgeFocusTarget | null {
    for (const seat of tableSeats) {
      const bf = seat.battlefieldCards.find((c) => c.id === cardId)
      if (bf) {
        return {
          cardId: bf.id,
          name: bf.name,
          isHiddenZone: bf.isFlipped === true,
        }
      }
      const hand = seat.handCards.find((c) => c.id === cardId)
      if (hand) {
        return {
          cardId: hand.id,
          name: hand.name,
          isHiddenZone: true,
        }
      }
      const gy = seat.graveyardCards.find((c) => c.id === cardId)
      if (gy) return { cardId: gy.id, name: gy.name, isHiddenZone: false }
      const ex = seat.exileCards.find((c) => c.id === cardId)
      if (ex) {
        return {
          cardId: ex.id,
          name: ex.name,
          isHiddenZone: ex.isHidden === true || ex.isHideawayFaceDown === true || ex.isForetoldFaceDown === true,
        }
      }
      if (seat.commanderCard?.id === cardId) return { cardId: seat.commanderCard.id, name: seat.commanderCard.name, isHiddenZone: false }
      if (seat.partnerCommanderCard?.id === cardId) return { cardId: seat.partnerCommanderCard.id, name: seat.partnerCommanderCard.name, isHiddenZone: false }
      if (seat.companionCard?.id === cardId) return { cardId: seat.companionCard.id, name: seat.companionCard.name, isHiddenZone: false }
      const sb = (seat.sideboardCards ?? []).find((c) => c.id === cardId)
      if (sb) return { cardId: sb.id, name: sb.name, isHiddenZone: true }
    }
    const stackItem = (turnState.stack ?? []).find((item) => item.id === cardId || item.sourceCardId === cardId)
    if (stackItem) {
      const snapshot = stackItem.cardSnapshot as {
        isMorphedFaceDown?: boolean
        isDisguisedFaceDown?: boolean
        isManifestedFaceDown?: boolean
        isCloakedFaceDown?: boolean
        isIllusionaryMaskFaceDown?: boolean
        faceDown?: boolean
      } | null | undefined
      const isFaceDown = stackItem.morphCast === true
        || stackItem.disguiseCast === true
        || snapshot?.isMorphedFaceDown === true
        || snapshot?.isDisguisedFaceDown === true
        || snapshot?.isManifestedFaceDown === true
        || snapshot?.isCloakedFaceDown === true
        || snapshot?.isIllusionaryMaskFaceDown === true
        || snapshot?.faceDown === true
      return {
        stackObjectId: stackItem.id,
        name: stackItem.label,
        isHiddenZone: isFaceDown,
      }
    }
    return null
  }

  return {
    getTableId: () => tableId,
    getTableMeta: () => tableMeta,
    setTableMeta: (meta: TableSummary | null) => { tableMeta = meta },
    isTablePaused: () => tableMeta?.status === 'paused',
    isTableCompleted: () => tableMeta?.status === 'completed',
    isTableReadOnly: () => tableMeta?.status === 'paused' || tableMeta?.status === 'completed',
    getSeats,
    setSeats,
    getTurnState,
    setTurnState,
    ownedSeat,
    getSelectedCardIds: () => selectedBattlefieldCardIds,
    getSelectedCardId: () => selectedBattlefieldCardId,
    setSelectedCards,
    setSelectedCard,
    toggleSelectedCard,
    pruneSelectionToLiveSeats,
    getCardActionIds,
    getActionBattlefieldCards,
    resolveJudgeFocusForCardId,
    getCopiedCard: () => copiedBattlefieldCard,
    setCopiedCard: (card: BattlefieldCard | null) => { copiedBattlefieldCard = card },
    getDragAnchor: () => dragAnchor,
    setDragAnchor: (anchor: { x: number; y: number }) => { dragAnchor = anchor },
    resetDragAnchor: () => { dragAnchor = { x: 0.5, y: 0.5 } },
    getPointerPosition: () => pointerPosition,
    setPointerPosition: (pos: { x: number; y: number } | null) => { pointerPosition = pos },
    getViewedPublicZone: () => viewedPublicZone,
    setViewedPublicZone: (zone: ViewedPublicZone) => { viewedPublicZone = zone },
    getSelectedOpponentSeatId: () => selectedOpponentSeatId,
    setSelectedOpponentSeatId: (seatId: number | null) => { selectedOpponentSeatId = seatId },
    getSpectatorBottomSeatId: () => spectatorBottomSeatId,
    setSpectatorBottomSeatId: (seatId: number | null) => { spectatorBottomSeatId = seatId },
    isHandTrayCollapsed: () => handTrayCollapsed,
    setHandTrayCollapsed: (collapsed: boolean) => { handTrayCollapsed = collapsed },
  }
}
