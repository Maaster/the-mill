// CR 730: Subgames (#387).
//
// Manages a LIFO stack of suspended parent games (`turnState.subgameStack`),
// supporting Shahrazad, Enter the Dungeon, The Countdown Is at One, Tug of War,
// Shahrazad and Sindbad, and arbitrarily nested subgames.

import { randomUUID } from 'node:crypto'
import { shuffleCards } from '../table/library-actions.mjs'
import { clearBattlefieldState } from '../table/card-movement.mjs'
import { findAvailableBattlefieldPosition } from '../rules-permanents.mjs'
import { createRulesRuntimeState } from '../rules-state/turn-tracking.mjs'
import { clearExileState } from './exile-and-escape-helpers.mjs'
import { clearStickersOnHiddenZone } from './stickers.mjs'
import { createDelayedTrigger } from './delayed.mjs'
import { randomInt } from './random.mjs'

const SUBGAME_DEFAULTS = Object.freeze({
  shahrazad: { startingLife: 40, sourceName: 'Shahrazad' },
  enterTheDungeon: { startingLife: 5, sourceName: 'Enter the Dungeon' },
  countdownIsAtOne: { startingLife: 1, sourceName: 'The Countdown Is at One' },
  tugOfWar: { startingLife: 5, sourceName: 'Tug of War' },
})

function activeSeatsOf(seats) {
  return (seats ?? []).filter((seat) => seat && !seat.isEliminated)
}

function resetSeatForSubgame(seat, startingLife, subgameDeck, subgameBattlefield, commanderInCommandZone, partnerInCommandZone, attractionPile) {
  seat.lifeTotal = startingLife
  seat.isEliminated = false
  seat.poisonCounters = 0
  seat.energyCounters = 0
  seat.experienceCounters = 0
  seat.radCounters = 0
  seat.ticketCounters = 0
  seat.commanderDamage = {}
  seat.commanderDamageByCardId = {}
  seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  seat.endOfTurnManaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  seat.snowManaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  seat.restrictedManaCounters = {}
  seat.landManaProvenance = []
  seat.hasCityBlessing = false
  seat.hasEnduringStory = false
  seat.speed = 0
  seat.battlefieldCards = subgameBattlefield
  seat.graveyardCards = []
  seat.graveyardCount = 0
  seat.exileCards = []
  seat.exileCount = 0
  seat.junkyardCards = []
  seat.phasedOutPermanentGroups = []
  seat.handCards = []
  seat.handCount = 0
  seat.mainDeck = subgameDeck
  seat.deckCount = subgameDeck.length
  seat.commanderCard = commanderInCommandZone
  seat.partnerCommanderCard = partnerInCommandZone
  seat.attractionPile = attractionPile
  seat.lastAttractionRoll = null
  seat.drewFromEmptyLibrary = false

  // CR 730.2 & 730.3: Shuffle subgame library and draw 7 cards.
  // Players with fewer than 7 cards lose when SBAs are checked (CR 730.3).
  shuffleCards(seat.mainDeck)
  for (let i = 0; i < 7; i += 1) {
    if (seat.mainDeck.length === 0) {
      seat.drewFromEmptyLibrary = true
      break
    }
    seat.handCards.push(seat.mainDeck.pop())
  }
  seat.handCount = seat.handCards.length
  seat.deckCount = seat.mainDeck.length
}

// Start a Magic subgame (CR 730.2), suspending the current game on `turnState.subgameStack`.
export function beginSubgame(seats, turnState, spec = {}, events = []) {
  const variant = spec.variant ?? 'shahrazad'
  const defaults = SUBGAME_DEFAULTS[variant] ?? SUBGAME_DEFAULTS.shahrazad
  const startingLife = Number.isSafeInteger(spec.startingLife) ? spec.startingLife : defaults.startingLife
  const sourceName = typeof spec.sourceName === 'string' && spec.sourceName ? spec.sourceName : defaults.sourceName
  const active = activeSeatsOf(seats)
  if (active.length === 0) return { ok: false, error: 'No active players for subgame.' }

  // Snapshot parent game state (excluding the stack itself so nesting stays flat & clean)
  const existingStack = Array.isArray(turnState.subgameStack) ? [...turnState.subgameStack] : []
  const parentTurnState = structuredClone({
    ...turnState,
    subgameStack: undefined,
  })
  const parentSeatsSnapshot = structuredClone(seats)

  // Track which main-game library cards are moved into the subgame (CR 730.5)
  const tugOfWarInitialBySeat = spec.tugOfWarInitialCardIdsBySeatId ?? {}
  const subgameParticipantIds = active.map((s) => s.id)
  const subgameEnteredCardsByOwnerId = {}

  const frame = {
    id: randomUUID(),
    variant,
    sourceName,
    startingLife,
    depth: existingStack.length + 1,
    participantSeatIds: subgameParticipantIds,
    tugOfWarInitialCardIdsBySeatId: structuredClone(tugOfWarInitialBySeat),
    subgameEnteredCardsByOwnerId,
    parentSeats: parentSeatsSnapshot,
    parentTurnState,
  }

  // Build each active seat's fresh subgame zones (CR 730.2, 730.2a, 730.2c)
  for (const seat of active) {
    const initialIds = new Set(tugOfWarInitialBySeat[seat.id] ?? [])
    const movedDeck = []
    const initialBattlefield = []
    const enteredSnapshot = []
    for (const card of seat.mainDeck ?? []) {
      if (card && card.isToken !== true && !/\bAttraction\b/i.test(card.type_line ?? '')) {
        enteredSnapshot.push(structuredClone(card))
      }
      if (initialIds.has(card.id)) {
        const perm = { ...card, ownerSeatId: seat.id, controllerSeatId: seat.id, rotation: 0 }
        const pos = findAvailableBattlefieldPosition({ battlefieldCards: initialBattlefield })
        perm.x = pos.x
        perm.y = pos.y
        initialBattlefield.push(perm)
      } else {
        movedDeck.push(card)
      }
    }
    subgameEnteredCardsByOwnerId[seat.id] = enteredSnapshot
    const cmdr = seat.commanderCard ? { ...seat.commanderCard } : null
    const partner = seat.partnerCommanderCard ? { ...seat.partnerCommanderCard } : null
    const attrPile = Array.isArray(seat.attractionPile) ? [...seat.attractionPile] : []
    shuffleCards(attrPile)
    resetSeatForSubgame(seat, startingLife, movedDeck, initialBattlefield, cmdr, partner, attrPile)
  }

  // Pick a random starting player for the subgame (CR 730.2)
  const startingSeatId = subgameParticipantIds[randomInt(subgameParticipantIds.length)]

  // Reset turnState cleanly for the subgame from createRulesRuntimeState() while preserving subgameStack
  const subgamesPlayed = (Number.isSafeInteger(turnState.subgamesPlayedThisMatch) ? turnState.subgamesPlayedThisMatch : 0) + 1
  for (const key of Object.keys(turnState)) delete turnState[key]
  for (const sym of Object.getOwnPropertySymbols(turnState)) delete turnState[sym]
  Object.assign(turnState, createRulesRuntimeState(), {
    subgameStack: [...existingStack, frame],
    subgamesPlayedThisMatch: subgamesPlayed,
    turnNumber: 1,
    activeSeatId: startingSeatId,
    prioritySeatId: startingSeatId,
    passedPrioritySeatIds: [],
    step: 'upkeep',
    attackers: [],
    blockers: [],
    delayedTriggers: [],
    pendingRulesChoice: null,
    monarchSeatId: null,
    dayNight: null,
    gameOver: false,
    winnerSeatId: null,
  })

  events.push({
    type: 'subgame-started',
    depth: frame.depth,
    variant,
    sourceName,
    startingLife,
    startingSeatId,
  })
  return { ok: true, frame }
}

// End the active subgame (CR 730.5), restore the parent game, and apply the
// subgame card's main-game outcome (CR 730.1b).
export function finishSubgame(seats, turnState, winnerSeatId = null, events = [], options = {}) {
  if (!Array.isArray(turnState?.subgameStack) || turnState.subgameStack.length === 0) {
    return { ok: false, error: 'No active subgame to finish.' }
  }

  const stack = [...turnState.subgameStack]
  const frame = stack.pop()

  // CR 730.5: Collect all non-token traditional cards owned by each player from
  // subgame zones (excluding command zone & cloned commanders) to shuffle back into main-game library.
  const excludedCommanderIds = new Set()
  for (const savedSeat of frame.parentSeats ?? []) {
    if (typeof savedSeat?.commanderCard?.id === 'string') excludedCommanderIds.add(savedSeat.commanderCard.id)
    if (typeof savedSeat?.partnerCommanderCard?.id === 'string') excludedCommanderIds.add(savedSeat.partnerCommanderCard.id)
    for (const id of savedSeat?.commanderIds ?? []) {
      if (typeof id === 'string') excludedCommanderIds.add(id)
    }
  }
  const returnedByOwner = new Map()
  const returnedIdsByOwner = new Map()
  const cleanForLibrary = (card) => {
    const clean = { ...card }
    clearBattlefieldState(clean)
    clearExileState(clean)
    clearStickersOnHiddenZone(clean)
    for (const field of [
      'attachedToCardId',
      'attachedToSeatId',
      'x',
      'y',
      'rotation',
      'stickers',
      'nameStickers',
      'mutateStack',
      'augmentStack',
      'isFaceDown',
      'isPhasedOut',
      'controllerSeatId',
      'shieldCounters',
      'shadowCounters',
      'indestructibleCounters',
      'permanentSubtypes',
      'copiedTriggeredAbilities',
      'pairedCardId',
      'soulbondPairedCardId',
      'unlockedRoomDoors',
      'exhaustUsedAbilityIndexes',
      'damagedTurnNumber',
      'noncombatDamagedTurnNumber',
      'hasDealtDamage',
      'cantPhaseOutLocks',
      'sagaGrantedLandAbilities',
      'landGrantedFirebendingUntilEndOfTurn',
      'landGrantedTreasureTriggerTurnNumber',
      'worldSince',
    ]) {
      delete clean[field]
    }
    for (const sym of Object.getOwnPropertySymbols(clean)) delete clean[sym]
    return clean
  }
  const addReturned = (rawEntry, fallbackOwnerId) => {
    const card = rawEntry && typeof rawEntry === 'object' && rawEntry.card && typeof rawEntry.card === 'object'
      ? rawEntry.card
      : rawEntry
    if (!card || typeof card !== 'object') return
    // CR 729.3 / 730.5: Merged permanents (mutate/augment) separate into their component cards.
    if (Array.isArray(card.mutateStack)) {
      for (const comp of card.mutateStack) {
        if (comp && comp !== card && comp.id !== card.id) addReturned(comp, fallbackOwnerId)
      }
    }
    if (Array.isArray(card.augmentStack)) {
      for (const comp of card.augmentStack) {
        if (comp && comp !== card && comp.id !== card.id) addReturned(comp, fallbackOwnerId)
      }
    }
    if (card.isToken === true) return
    if (/\bAttraction\b/i.test(card.type_line ?? '')) return
    if (typeof card.id === 'string' && excludedCommanderIds.has(card.id)) return
    const ownerId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : fallbackOwnerId
    if (!returnedByOwner.has(ownerId)) {
      returnedByOwner.set(ownerId, [])
      returnedIdsByOwner.set(ownerId, new Set())
    }
    if (typeof card.id === 'string') {
      if (returnedIdsByOwner.get(ownerId).has(card.id)) return
      returnedIdsByOwner.get(ownerId).add(card.id)
    }
    returnedByOwner.get(ownerId).push(cleanForLibrary(card))
  }

  for (const seat of seats ?? []) {
    for (const zone of ['battlefieldCards', 'handCards', 'graveyardCards', 'exileCards', 'mainDeck']) {
      for (const card of seat[zone] ?? []) addReturned(card, seat.id)
    }
    for (const group of seat.phasedOutPermanentGroups ?? []) {
      for (const entry of group?.cards ?? []) addReturned(entry?.card ?? entry, seat.id)
    }
  }

  // Restore parent seats in place (clearing subgame-only keys like `isEliminated: true` or `pendingLossReason` first!)
  for (let i = 0; i < seats.length; i += 1) {
    const savedSeat = frame.parentSeats[i]
    if (!savedSeat) continue
    for (const key of Object.keys(seats[i])) delete seats[i][key]
    for (const sym of Object.getOwnPropertySymbols(seats[i])) delete seats[i][sym]
    Object.assign(seats[i], savedSeat)
    seats[i].isEliminated = savedSeat.isEliminated === true
    if (frame.participantSeatIds.includes(seats[i].id)) {
      // Account for every non-token card that entered the subgame for this owner (CR 730.5),
      // even if the player was eliminated mid-subgame while some cards were controlled by opponents.
      const returned = [...(returnedByOwner.get(seats[i].id) ?? [])]
      const seenIds = new Set(returnedIdsByOwner.get(seats[i].id) ?? [])
      const enteredCards = frame.subgameEnteredCardsByOwnerId?.[seats[i].id] ?? savedSeat.mainDeck ?? []
      for (const enteredCard of enteredCards) {
        if (!enteredCard || enteredCard.isToken === true) continue
        if (typeof enteredCard.id === 'string' && (seenIds.has(enteredCard.id) || excludedCommanderIds.has(enteredCard.id))) continue
        if (typeof enteredCard.id === 'string') seenIds.add(enteredCard.id)
        returned.push(cleanForLibrary(enteredCard))
      }
      // For Tug of War, the winner's chosen initial card enters the parent battlefield instead of library
      let tugWinCard = null
      if (frame.variant === 'tugOfWar' && seats[i].id === winnerSeatId) {
        const eligibleIds = new Set(frame.tugOfWarInitialCardIdsBySeatId?.[seats[i].id] ?? [])
        const chosenId = typeof options.tugOfWarChosenCardId === 'string' && eligibleIds.has(options.tugOfWarChosenCardId)
          ? options.tugOfWarChosenCardId
          : [...eligibleIds][0]
        if (chosenId) {
          const idx = returned.findIndex((c) => c.id === chosenId)
          if (idx >= 0) [tugWinCard] = returned.splice(idx, 1)
        }
      }
      seats[i].mainDeck = returned
      shuffleCards(seats[i].mainDeck)
      seats[i].deckCount = seats[i].mainDeck.length
      if (tugWinCard) {
        const perm = { ...tugWinCard, ownerSeatId: seats[i].id, controllerSeatId: seats[i].id, rotation: 0 }
        const pos = findAvailableBattlefieldPosition(seats[i])
        perm.x = pos.x
        perm.y = pos.y
        seats[i].battlefieldCards ??= []
        seats[i].battlefieldCards.push(perm)
        events.push({ type: 'permanent-entered', cardId: perm.id, cardName: perm.name, seatId: seats[i].id })
      }
    }
  }

  // Restore parent turnState in place, preserving subgameStack & match subgame count
  const subgamesPlayed = turnState.subgamesPlayedThisMatch ?? 1
  for (const key of Object.keys(turnState)) delete turnState[key]
  for (const sym of Object.getOwnPropertySymbols(turnState)) delete turnState[sym]
  Object.assign(turnState, frame.parentTurnState)
  turnState.subgameStack = stack
  turnState.subgamesPlayedThisMatch = subgamesPlayed

  // Apply main-game outcome (CR 730.1b)
  const outcomeSummary = []
  if (frame.variant === 'shahrazad') {
    for (const seatId of frame.participantSeatIds) {
      if (seatId === winnerSeatId) continue
      const seat = seats.find((s) => s.id === seatId && !s.isEliminated)
      if (!seat) continue
      const loss = Math.ceil(Math.max(0, seat.lifeTotal) / 2)
      seat.lifeTotal -= loss
      outcomeSummary.push({ seatId, lifeLost: loss })
      events.push({ type: 'life-changed', seatId, delta: -loss, lifeTotal: seat.lifeTotal })
    }
  } else if (frame.variant === 'countdownIsAtOne') {
    turnState.replacementEffects ??= []
    for (const seatId of frame.participantSeatIds) {
      if (seatId === winnerSeatId) continue
      turnState.replacementEffects.push({
        id: randomUUID(),
        sourceName: frame.sourceName,
        eventType: 'damage',
        targetSeatId: seatId,
        duration: 'game',
        operation: { type: 'multiplyDamage', factor: 2 },
      })
      outcomeSummary.push({ seatId, doubleDamageForRestOfGame: true })
    }
  } else if (frame.variant === 'enterTheDungeon' && Number.isSafeInteger(winnerSeatId)) {
    // Queue a 2-card tutor for the winner in the main game
    createDelayedTrigger(
      {
        seats,
        turnState,
        stackObject: {
          controllerSeatId: winnerSeatId,
          cardSnapshot: { name: frame.sourceName },
          label: frame.sourceName,
        },
        bindings: {},
      },
      {
        label: 'Enter the Dungeon: Search your library for two cards, put them into your hand, then shuffle.',
        when: { events: ['subgame-ended'] },
        program: [{
          op: 'searchLibrary',
          player: 'you',
          spec: {
            keyword: 'Enter the Dungeon',
            searchKind: 'any',
            searchLabel: 'card',
            searchCount: 2,
            destination: 'hand',
            reveal: false,
            optionalSearch: true,
          },
        }],
      },
    )
    outcomeSummary.push({ seatId: winnerSeatId, tutorCount: 2 })
  }

  events.push({
    type: 'subgame-ended',
    depth: frame.depth,
    variant: frame.variant,
    sourceName: frame.sourceName,
    winnerSeatId,
    outcomeSummary,
  })
  return { ok: true, frame, winnerSeatId, outcomeSummary }
}

// Check if the active subgame has ended (<= 1 non-eliminated participant remains).
export function checkAndFinishSubgameIfOver(seats, turnState, events = []) {
  if (!Array.isArray(turnState?.subgameStack) || turnState.subgameStack.length === 0) return false
  const frame = turnState.subgameStack.at(-1)
  const remaining = (seats ?? []).filter(
    (seat) => frame.participantSeatIds.includes(seat.id) && !seat.isEliminated,
  )
  if (remaining.length > 1) return false
  const winnerSeatId = remaining.length === 1 ? remaining[0].id : null
  finishSubgame(seats, turnState, winnerSeatId, events)
  return true
}

// CR 104.3a / 730: Concede only the active subgame (not the parent match).
export function concedeSubgame(seats, turnState, seatId, events = []) {
  if (!Array.isArray(turnState?.subgameStack) || turnState.subgameStack.length === 0) {
    return { ok: false, error: 'There is no active subgame to concede.' }
  }
  const frame = turnState.subgameStack.at(-1)
  const seat = (seats ?? []).find((s) => s.id === seatId)
  if (!seat || !frame.participantSeatIds.includes(seatId) || seat.isEliminated) {
    return { ok: false, error: 'You are not an active participant in this subgame.' }
  }
  seat.isEliminated = true
  events.push({
    type: 'subgame-conceded',
    seatId: seat.id,
    depth: frame.depth,
    sourceName: frame.sourceName,
  })
  const finished = checkAndFinishSubgameIfOver(seats, turnState, events)
  return { ok: true, finished }
}
