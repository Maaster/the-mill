import type { AiDifficulty } from '../../shared/types/game-state.ts'
import type { Player, SeatSnapshot, TurnState } from '../models.ts'
import { formatSeatDisplayName } from '../domain/card-lookup.ts'

export function formatAiDifficultyShort(difficulty: AiDifficulty | null | undefined): string | null {
  if (difficulty === 'easy') return 'Easy'
  if (difficulty === 'medium') return 'Med'
  if (difficulty === 'hard') return 'Hard'
  return null
}

export function formatAiBadgeLabel(difficulty: AiDifficulty | null | undefined): string {
  const short = formatAiDifficultyShort(difficulty)
  return short ? `AI · ${short}` : 'AI'
}

type CommanderAvatarInfo = {
  imageUrl: string | null
  commanderName: string | null
  initials: string
}

export type SwitcherSeatViewModel = {
  seatId: number
  seatLabel: string
  displayName: string
  hasCustomName: boolean
  color: string
  occupied: boolean
  isAi: boolean
  aiDifficulty: AiDifficulty | null
  aiBadgeLabel: string
  isMine: boolean
  isEliminated: boolean
  isBottomSeat: boolean
  isSelectedOpponent: boolean
  isActiveTurn: boolean
  hasPriority: boolean
  lifeTotal: number
  handCount: number
  deckCount: number
  poisonCounters: number
  energyCounters: number
  speed: number
  hasCityBlessing: boolean
  hasEnduringStory: boolean
  avatar: CommanderAvatarInfo
}

type VisibleSeatsResolution = {
  bottomSeatId: number
  topSeatId: number
  isSpectator: boolean
  switcherSeats: SwitcherSeatViewModel[]
}

export function getSeatLabel(seat: Pick<SeatSnapshot, 'id' | 'playerName'>, players: readonly Player[]): string {
  return formatSeatDisplayName(seat, players, 'seat')
}

export function getCommanderAvatarInfo(seat: SeatSnapshot, displayName: string): CommanderAvatarInfo {
  const commander = seat.commanderCard
    ?? seat.partnerCommanderCard
    ?? seat.battlefieldCards.find((card) => (card as { isCommander?: boolean }).isCommander === true && !card.isFlipped)
    ?? seat.graveyardCards.find((card) => (card as { isCommander?: boolean }).isCommander === true)
    ?? seat.exileCards.find((card) => (card as { isCommander?: boolean }).isCommander === true)
    ?? seat.handCards.find((card) => (card as { isCommander?: boolean }).isCommander === true)
    ?? seat.battlefieldCards.find((card) => /\bLegendary\b/i.test(card.type_line) && !card.isFlipped)
    ?? null
  const imageUrl = commander
    ? (commander.isTransformed && commander.backImageUrl ? commander.backImageUrl : commander.imageUrl) || null
    : null
  const words = displayName.trim().split(/\s+/).filter(Boolean)
  const initials = words.length >= 2
    ? `${words[0][0]}${words[1][0]}`.toUpperCase()
    : (words[0]?.slice(0, 2) ?? `P${seat.id}`).toUpperCase()
  return {
    imageUrl,
    commanderName: commander?.name ?? null,
    initials,
  }
}

export function resolveVisibleSeats(
  seats: readonly SeatSnapshot[],
  players: readonly Player[],
  turnState: TurnState,
  preferredOpponentId: number | null,
  preferredBottomSeatId: number | null = null,
  allowBottomSwitch = false,
): VisibleSeatsResolution {
  const ownedSeats = seats.filter((seat) => seat.isMine)
  const mine = ownedSeats.find((seat) => seat.id === turnState.prioritySeatId)
    ?? ownedSeats.find((seat) => seat.id === turnState.activeSeatId)
    ?? ownedSeats[0]

  const isSpectator = !mine
  const canSwitchBottom = isSpectator || allowBottomSwitch
  const fallbackBottom = (allowBottomSwitch
    ? seats.find((seat) => seat.occupied && seat.handCards.length > 0)?.id
    : undefined)
    ?? seats.find((seat) => seat.occupied)?.id
    ?? players[0]?.id
    ?? 1
  const hasPreferredBottom = preferredBottomSeatId !== null
    && seats.some((seat) => seat.id === preferredBottomSeatId)
  const bottomSeatId = canSwitchBottom && hasPreferredBottom
    ? preferredBottomSeatId!
    : (mine?.id ?? fallbackBottom)

  const candidateOpponents = seats.filter((seat) => seat.id !== bottomSeatId)
  const occupiedOpponents = candidateOpponents.filter((seat) => seat.occupied)

  let topSeatId: number
  if (
    preferredOpponentId !== null
    && preferredOpponentId !== bottomSeatId
    && candidateOpponents.some((seat) => seat.id === preferredOpponentId)
  ) {
    topSeatId = preferredOpponentId
  } else if (
    turnState.activeSeatId !== null
    && turnState.activeSeatId !== bottomSeatId
    && occupiedOpponents.some((seat) => seat.id === turnState.activeSeatId)
  ) {
    topSeatId = turnState.activeSeatId
  } else if (occupiedOpponents.length > 0) {
    topSeatId = occupiedOpponents[0].id
  } else {
    topSeatId = candidateOpponents[0]?.id ?? (bottomSeatId === 1 ? 2 : 1)
  }

  // Order switcher tiles: your bottom seat first, then opponents in clockwise seat order.
  const orderedSeats = [
    ...seats.filter((seat) => seat.id === bottomSeatId),
    ...seats.filter((seat) => seat.id !== bottomSeatId),
  ]

  const switcherSeats: SwitcherSeatViewModel[] = orderedSeats.map((seat) => {
    const player = players[seat.id - 1]
    const displayName = getSeatLabel(seat, players)
    const hasCustomName = Boolean(seat.playerName && seat.playerName !== `Player ${seat.id}`)
    const isAi = seat.isAi === true
    const aiDifficulty = isAi ? (seat.aiDifficulty ?? null) : null
    const aiBadgeLabel = isAi ? formatAiBadgeLabel(aiDifficulty) : ''
    return {
      seatId: seat.id,
      seatLabel: player?.seat ?? `Seat ${seat.id}`,
      displayName,
      hasCustomName,
      color: player?.color ?? 'mint',
      occupied: seat.occupied,
      isAi,
      aiDifficulty,
      aiBadgeLabel,
      isMine: seat.isMine,
      isEliminated: seat.isEliminated,
      isBottomSeat: seat.id === bottomSeatId,
      isSelectedOpponent: seat.id === topSeatId,
      isActiveTurn: seat.id === turnState.activeSeatId,
      hasPriority: turnState.rulesEnabled === true && seat.id === turnState.prioritySeatId,
      lifeTotal: seat.lifeTotal,
      handCount: seat.handCount,
      deckCount: seat.deckCount,
      poisonCounters: seat.poisonCounters ?? 0,
      energyCounters: seat.energyCounters ?? 0,
      speed: seat.speed ?? 0,
      hasCityBlessing: seat.hasCityBlessing === true,
      hasEnduringStory: seat.hasEnduringStory === true,
      avatar: getCommanderAvatarInfo(seat, displayName),
    }
  })

  return {
    bottomSeatId,
    topSeatId,
    isSpectator,
    switcherSeats,
  }
}

type StartGameReadiness = {
  canStart: boolean
  reason: string | null
}

export function getClientStartGameReadiness(
  seats: readonly SeatSnapshot[],
  turnState: TurnState,
  players: readonly Player[],
): StartGameReadiness {
  if (turnState.gameStarted === true || turnState.pregameStatus?.active === true) {
    return { canStart: false, reason: 'The game has already started.' }
  }
  const activeSeats = seats.filter((seat) => seat.occupied && !seat.isEliminated)
  if (activeSeats.length === 0) {
    return { canStart: false, reason: 'At least one player must take a seat before starting.' }
  }

  for (const seat of activeSeats) {
    const label = getSeatLabel(seat, players)
    const hasCardsInPlay = seat.battlefieldCards.length > 0
      || seat.handCount > 0
      || seat.handCards.length > 0
      || seat.graveyardCount > 0
      || seat.graveyardCards.length > 0
      || seat.exileCount > 0
      || seat.exileCards.length > 0
      || (seat.phasedOutCards?.length ?? 0) > 0
    if (hasCardsInPlay) {
      return {
        canStart: false,
        reason: `${label} has cards in their play area. Clear all battlefields, hands, graveyards, and exile before starting.`,
      }
    }
    if (!seat.commanderCard) {
      return {
        canStart: false,
        reason: `${label} needs a Commander in their Commander slot.`,
      }
    }
    const expectedLibrarySize = seat.partnerCommanderCard ? 98 : 99
    if (seat.deckCount !== expectedLibrarySize) {
      return {
        canStart: false,
        reason: `${label} needs ${expectedLibrarySize} cards in their library (currently ${seat.deckCount}).`,
      }
    }
  }

  return { canStart: true, reason: null }
}
