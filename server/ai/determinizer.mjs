// Strict zero-cheat determinizer for AI lookahead search (Issue #30 / Phase 5a).
// Converts a seat's redacted Socket.IO view (`table-state` + `turn-state`) into an
// engine-executable `(seats, turnState)` snapshot where all unseen cards (libraries,
// opponent hands, unrevealed face-down cards) are replaced by deterministic inert
// placeholders—guaranteeing zero hidden-information leakage.

import { createRng } from './rng.mjs'
import {
  getCardLandRulesDefinitions,
  refreshBattlefieldRuleEffects,
} from '../card-rules.mjs'
import {
  hideFaceDownCardIdentity,
  isCardFaceDown,
  isFaceDownPermanent,
} from '../faces/face-down-identity.mjs'
import { createRulesRuntimeState } from '../rules-state.mjs'
import { createDefaultSeat } from '../table/seat-session.mjs'
import {
  serializeSeats,
  serializeTurnStateForSocket,
} from '../table-view.mjs'
import { cloneWithSymbols } from '../util/clone-with-symbols.mjs'

export function createUnknownCardPlaceholder(seatId, zone, index) {
  return {
    id: `sim-unknown-s${seatId}-${zone}-${index}`,
    ownerSeatId: seatId,
    name: 'Unknown Card',
    type_line: 'Card',
    oracle_text: '',
    mana_cost: '',
    cmc: 0,
    colors: [],
    color_identity: [],
    keywords: [],
    isSimulatedUnknown: true,
  }
}

function isViewerAllowedPrivateZones(seatId, turnState, viewerSeatId) {
  if (!Number.isSafeInteger(viewerSeatId) || !Number.isSafeInteger(seatId)) return false
  if (seatId === viewerSeatId) return true
  const control = turnState?.controlledPlayerTurn
  return Boolean(
    control
    && control.controllerSeatId === viewerSeatId
    && control.targetSeatId === seatId,
  )
}

function isLandLikeCard(card) {
  if (!card || typeof card !== 'object' || card.isSimulatedUnknown === true) return false
  if (/\bLand\b/i.test(card.type_line ?? '')) return true
  return Array.isArray(card.card_faces)
    && card.card_faces.some((face) => /\bLand\b/i.test(face?.type_line ?? ''))
}

function fastCloneObjectGraph(value) {
  if (value === null || typeof value !== 'object') return value
  try {
    const cloned = structuredClone(value)
    const symbols = Object.getOwnPropertySymbols(value)
    for (let i = 0; i < symbols.length; i += 1) {
      const sym = symbols[i]
      cloned[sym] = cloneWithSymbols(value[sym])
    }
    return cloned
  } catch {
    return cloneWithSymbols(value)
  }
}

function rehydrateKnownCardForEngine(rawCard, ownerSeatId, { isBattlefield = false } = {}) {
  if (!rawCard || typeof rawCard !== 'object') return rawCard
  const card = fastCloneObjectGraph(rawCard)
  card.ownerSeatId ??= ownerSeatId

  // Restore viewer-visible face-down permanent printed identity (`peek*` from table-view.mjs).
  if (card.faceDownIdentityVisible === true) {
    if (typeof card.peekName === 'string') card.name = card.peekName
    if (typeof card.peekTypeLine === 'string') card.type_line = card.peekTypeLine
    if (typeof card.peekOracleText === 'string') card.oracle_text = card.peekOracleText
    if (typeof card.peekManaCost === 'string') card.mana_cost = card.peekManaCost
    if (typeof card.peekImageUrl === 'string') card.imageUrl = card.peekImageUrl
  }

  // Restore printed type_line / keywords on battlefield cards so continuous effects don't double-apply.
  if (isBattlefield) {
    if (typeof card.printedTypeLine === 'string') {
      card.type_line = card.printedTypeLine
      delete card.printedTypeLine
    }
    if (Array.isArray(card.printedKeywords)) {
      card.keywords = [...card.printedKeywords]
      delete card.printedKeywords
    }
    delete card.derivedPower
    delete card.derivedToughness
    delete card.activeEffects
    delete card.abilitiesRemoved
  }

  // Strip bulky client-view summary fields added by table-view.mjs so simSeats stays lean
  // for fast cloning; `projectSimulationViewForSeat` recomputes these on demand for AI menus.
  delete card.rulesSpell
  delete card.rulesCycling
  delete card.rulesKeywordAbilities
  delete card.landManaOptions
  delete card.landManaAbilityOptions
  delete card.triggeredManaColorChoices

  // Rehydrate stripped land rules definitions from compiled card surfaces.
  if (!card.isFlipped && isLandLikeCard(card) && !card.landRulesDefinitions && !card.landRulesDefinition) {
    const defs = getCardLandRulesDefinitions(card)
    if (Array.isArray(defs) && defs.some(Boolean)) {
      card.landRulesDefinitions = defs
      card.landRulesDefinition = defs[0] ?? null
    }
  }

  return card
}

function sanitizeCardForOpponentHiddenIdentity(rawCard, ownerSeatId, faceDownKind = 'creature') {
  if (!rawCard || typeof rawCard !== 'object') return rawCard
  const isFaceDown = faceDownKind === 'card'
    ? isCardFaceDown(rawCard)
    : isFaceDownPermanent(rawCard)
  if (isFaceDown && rawCard.faceDownIdentityVisible !== true) {
    const stripped = hideFaceDownCardIdentity(rawCard, faceDownKind)
    stripped.ownerSeatId ??= ownerSeatId
    return stripped
  }
  return rehydrateKnownCardForEngine(rawCard, ownerSeatId, {
    isBattlefield: faceDownKind === 'creature',
  })
}

function collectPendingTransientExileIds(seat) {
  const ids = new Set()
  if (typeof seat?.pendingDiscover?.card?.id === 'string') {
    ids.add(seat.pendingDiscover.card.id)
  }
  if (seat?.pendingCascade) {
    if (typeof seat.pendingCascade.card?.id === 'string') {
      ids.add(seat.pendingCascade.card.id)
    }
    for (const c of seat.pendingCascade.exiledCards ?? []) {
      if (typeof c?.id === 'string') ids.add(c.id)
    }
  }
  if (typeof seat?.pendingMadness?.card?.id === 'string') {
    ids.add(seat.pendingMadness.card.id)
  }
  return ids
}

function buildUnseenDecklistPool(knownDecklist, seat, turnState, rng) {
  if (!Array.isArray(knownDecklist) || knownDecklist.length === 0) return null
  const seenCountsByName = new Map()
  const noteCard = (card) => {
    const name = typeof card?.name === 'string' ? card.name : null
    if (!name || card?.isSimulatedUnknown) return
    seenCountsByName.set(name, (seenCountsByName.get(name) ?? 0) + 1)
  }

  for (const zone of [seat.handCards, seat.battlefieldCards, seat.graveyardCards, seat.exileCards]) {
    for (const c of zone ?? []) noteCard(c)
  }
  noteCard(seat.commanderCard)
  noteCard(seat.partnerCommanderCard)
  noteCard(seat.libraryTopCard)
  for (const item of turnState?.stack ?? []) {
    if (item?.ownerSeatId === seat.id || item?.controllerSeatId === seat.id) {
      noteCard(item?.cardSnapshot ?? { name: item?.cardName })
    }
  }

  const unseen = []
  for (const template of knownDecklist) {
    const name = typeof template?.name === 'string' ? template.name : null
    if (!name) continue
    const seen = seenCountsByName.get(name) ?? 0
    if (seen > 0) {
      seenCountsByName.set(name, seen - 1)
      continue
    }
    unseen.push(template)
  }
  return rng.shuffle(unseen)
}

function buildDeterminizedLibrary(seat, seatId, canViewPrivate, turnState, options, rng) {
  const rawCount = Number.isSafeInteger(seat.libraryCount) && seat.libraryCount >= 0
    ? seat.libraryCount
    : Number.isSafeInteger(seat.deckCount) && seat.deckCount >= 0
      ? seat.deckCount
      : Array.isArray(seat.mainDeck)
        ? seat.mainDeck.length
        : 0

  const topKnownCards = []
  if (canViewPrivate && seat.pendingInspection && typeof seat.pendingInspection === 'object') {
    const inspected = Array.isArray(seat.pendingInspection.cards) ? seat.pendingInspection.cards : []
    inspected.forEach((entry, idx) => {
      const typeLine = entry.type_line
        ?? (entry.isBasicLand ? 'Basic Land' : entry.isLand ? 'Land' : entry.isCreature ? 'Creature' : 'Card')
      topKnownCards.push(rehydrateKnownCardForEngine({
        id: entry.id ?? `sim-inspected-s${seatId}-${idx}`,
        ownerSeatId: seatId,
        name: entry.cardName ?? entry.name ?? 'Unknown Card',
        type_line: typeLine,
        oracle_text: entry.oracle_text ?? '',
        mana_cost: entry.mana_cost ?? '',
        cmc: Number.isFinite(entry.cmc) ? entry.cmc : 0,
        colors: Array.isArray(entry.colors) ? [...entry.colors] : [],
        keywords: Array.isArray(entry.keywords) ? [...entry.keywords] : [],
      }, seatId))
    })
  } else if (seat.libraryTopCard && typeof seat.libraryTopCard === 'object') {
    topKnownCards.push(rehydrateKnownCardForEngine(seat.libraryTopCard, seatId))
  }

  const searchKnownCards = []
  if (canViewPrivate && seat.pendingLandcycling && typeof seat.pendingLandcycling === 'object'
    && seat.pendingLandcycling.choiceKind !== 'behold'
    && Array.isArray(seat.pendingLandcycling.cards)) {
    const topIds = new Set(topKnownCards.map((c) => c.id))
    for (const c of seat.pendingLandcycling.cards) {
      if (c && typeof c.id === 'string' && !topIds.has(c.id)) {
        searchKnownCards.push(rehydrateKnownCardForEngine(c, seatId))
      }
    }
  }

  const totalCount = Math.max(rawCount, topKnownCards.length + searchKnownCards.length)
  const unknownSlotsNeeded = Math.max(0, totalCount - topKnownCards.length - searchKnownCards.length)

  const sampledPool = canViewPrivate && seatId === options.viewerSeatId
    ? buildUnseenDecklistPool(options.knownDecklist, seat, turnState, rng)
    : null

  const unknownCards = []
  for (let i = 0; i < unknownSlotsNeeded; i += 1) {
    if (sampledPool && i < sampledPool.length) {
      const sampled = rehydrateKnownCardForEngine({
        ...sampledPool[i],
        id: `sim-sampled-s${seatId}-lib-${i}`,
        ownerSeatId: seatId,
      }, seatId)
      unknownCards.push(sampled)
    } else {
      unknownCards.push(createUnknownCardPlaceholder(seatId, 'lib', i))
    }
  }

  // `mainDeck.at(-1)` is the top of the library; `topKnownCards[0]` goes at the very end.
  return [...unknownCards, ...searchKnownCards, ...topKnownCards.reverse()]
}

function buildDeterminizedHand(seat, seatId, canViewPrivate) {
  const inputHand = Array.isArray(seat.handCards) ? seat.handCards : []
  const targetHandCount = Number.isSafeInteger(seat.handCount) && seat.handCount >= 0
    ? (canViewPrivate ? Math.max(seat.handCount, inputHand.length) : seat.handCount)
    : inputHand.length

  const preserved = inputHand
    .slice(0, targetHandCount)
    .map((card) => (card?.isSimulatedUnknown
      ? fastCloneObjectGraph(card)
      : rehydrateKnownCardForEngine(card, seatId)))

  const result = [...preserved]
  let placeholderIdx = 0
  while (result.length < targetHandCount) {
    const candidate = createUnknownCardPlaceholder(seatId, 'hand', placeholderIdx)
    placeholderIdx += 1
    if (!result.some((existing) => existing?.id === candidate.id)) {
      result.push(candidate)
    }
  }
  return result
}

function normalizeManaPool(pool) {
  const base = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  if (!pool || typeof pool !== 'object') return base
  for (const color of Object.keys(base)) {
    const val = Number(pool[color])
    base[color] = Number.isSafeInteger(val) && val > 0 ? val : 0
  }
  return base
}

export function determinizeStateForSeat(redactedSeats, redactedTurnState, viewerSeatId, options = {}) {
  const rng = options.rng ?? createRng(options.seed ?? 1)
  const inputSeats = Array.isArray(redactedSeats) ? redactedSeats : []
  const inputTurnState = redactedTurnState && typeof redactedTurnState === 'object'
    ? redactedTurnState
    : {}

  const baseRuntime = createRulesRuntimeState()
  const clonedTurn = fastCloneObjectGraph(inputTurnState)
  delete clonedTurn.undoState

  const simTurnState = {
    turnNumber: 1,
    activeSeatId: null,
    gameStarted: true,
    rulesEnabled: true,
    step: 'precombatMain',
    attackers: [],
    blockers: [],
    damageResolved: false,
    prioritySeatId: null,
    passedPrioritySeatIds: [],
    gameOver: false,
    winnerSeatId: null,
    planechaseEnabled: false,
    planechaseSharedDeck: true,
    activePlanes: [],
    planarDieRollsThisTurn: 0,
    lastPlanarDieRoll: null,
    ...baseRuntime,
    ...clonedTurn,
    mulliganWindowOpen: clonedTurn.mulliganWindowOpen === true,
  }

  simTurnState.stack = Array.isArray(clonedTurn.stack) ? clonedTurn.stack : []
  simTurnState.attackers = Array.isArray(clonedTurn.attackers) ? clonedTurn.attackers : []
  simTurnState.blockers = Array.isArray(clonedTurn.blockers) ? clonedTurn.blockers : []
  simTurnState.passedPrioritySeatIds = Array.isArray(clonedTurn.passedPrioritySeatIds)
    ? [...clonedTurn.passedPrioritySeatIds]
    : []
  simTurnState.continuousEffects = Array.isArray(clonedTurn.continuousEffects)
    ? clonedTurn.continuousEffects
    : []
  simTurnState.replacementEffects = Array.isArray(clonedTurn.replacementEffects)
    ? clonedTurn.replacementEffects
    : []
  simTurnState.playerEffects = Array.isArray(clonedTurn.playerEffects)
    ? clonedTurn.playerEffects
    : []

  if (Number.isSafeInteger(clonedTurn.planarDeckCount) && !Array.isArray(simTurnState.planarDeck)) {
    simTurnState.planarDeck = []
  }

  const simSeats = inputSeats.map((rawSeat, idx) => {
    const seatId = Number.isSafeInteger(rawSeat?.id) ? rawSeat.id : idx + 1
    const defaults = createDefaultSeat(seatId)
    const isOccupied = typeof rawSeat?.occupied === 'boolean'
      ? rawSeat.occupied
      : Boolean(rawSeat?.resumeToken)
    const canViewPrivate = isViewerAllowedPrivateZones(seatId, simTurnState, viewerSeatId)

    const transientExileIds = collectPendingTransientExileIds(rawSeat)
    const rawExile = (Array.isArray(rawSeat?.exileCards) ? rawSeat.exileCards : [])
      .filter((c) => !c?.id || !transientExileIds.has(c.id))

    const handCards = buildDeterminizedHand(rawSeat ?? {}, seatId, canViewPrivate)
    const mainDeck = buildDeterminizedLibrary(
      rawSeat ?? {},
      seatId,
      canViewPrivate,
      simTurnState,
      { ...options, viewerSeatId },
      rng,
    )

    const battlefieldCards = (Array.isArray(rawSeat?.battlefieldCards) ? rawSeat.battlefieldCards : [])
      .map((card) => (canViewPrivate
        ? rehydrateKnownCardForEngine(card, seatId, { isBattlefield: true })
        : sanitizeCardForOpponentHiddenIdentity(card, seatId, 'creature')))

    const graveyardCards = (Array.isArray(rawSeat?.graveyardCards) ? rawSeat.graveyardCards : [])
      .map((card) => rehydrateKnownCardForEngine(card, seatId))

    const exileCards = rawExile.map((card) => (canViewPrivate
      ? rehydrateKnownCardForEngine(card, seatId)
      : sanitizeCardForOpponentHiddenIdentity(card, seatId, 'card')))

    let pendingInspection = null
    let pendingInspectionCount = 0
    if (canViewPrivate && rawSeat?.pendingInspection) {
      if (typeof rawSeat.pendingInspection === 'string') {
        pendingInspection = rawSeat.pendingInspection
        pendingInspectionCount = Number.isSafeInteger(rawSeat.pendingInspectionCount) && rawSeat.pendingInspectionCount > 0
          ? rawSeat.pendingInspectionCount
          : 1
      } else if (typeof rawSeat.pendingInspection === 'object' && typeof rawSeat.pendingInspection.mode === 'string') {
        pendingInspection = rawSeat.pendingInspection.mode
        pendingInspectionCount = Array.isArray(rawSeat.pendingInspection.cards) && rawSeat.pendingInspection.cards.length > 0
          ? rawSeat.pendingInspection.cards.length
          : 1
      }
    }

    let pendingLandcycling = null
    if (rawSeat?.pendingLandcycling && typeof rawSeat.pendingLandcycling === 'object') {
      const clonedLc = cloneWithSymbols(rawSeat.pendingLandcycling)
      if (!Array.isArray(clonedLc.candidateCardIds)) {
        clonedLc.candidateCardIds = canViewPrivate && Array.isArray(clonedLc.cards)
          ? clonedLc.cards.map((c) => c?.id).filter((id) => typeof id === 'string')
          : []
      }
      pendingLandcycling = clonedLc
    }

    const pendingRulesChoice = canViewPrivate && rawSeat?.pendingRulesChoice
      ? cloneWithSymbols(rawSeat.pendingRulesChoice)
      : null

    if (pendingRulesChoice && !simTurnState.pendingKeywordChoice) {
      simTurnState.pendingKeywordChoice = {
        ...cloneWithSymbols(pendingRulesChoice),
        chooserSeatId: pendingRulesChoice.chooserSeatId ?? seatId,
      }
    }

    const sideboardCards = canViewPrivate && Array.isArray(rawSeat?.sideboardCards)
      ? rawSeat.sideboardCards.map((card) => rehydrateKnownCardForEngine(card, seatId))
      : []

    return {
      ...defaults,
      id: seatId,
      occupied: isOccupied,
      ownerSocketId: isOccupied ? `sim-socket-${seatId}` : null,
      resumeToken: isOccupied ? `sim-resume-${seatId}` : null,
      playerName: rawSeat?.playerName ?? (isOccupied ? `Seat ${seatId}` : null),
      playerId: rawSeat?.playerId ?? null,
      isAi: rawSeat?.isAi === true,
      isMine: seatId === viewerSeatId,
      autoPassEnabled: canViewPrivate ? rawSeat?.autoPassEnabled === true : false,
      priorityPassTarget: null,
      isEliminated: rawSeat?.isEliminated === true,
      openingHandLockedIn: rawSeat?.openingHandLockedIn !== undefined
        ? rawSeat.openingHandLockedIn === true
        : !simTurnState.mulliganWindowOpen,
      lifeTotal: typeof rawSeat?.lifeTotal === 'number' ? rawSeat.lifeTotal : 40,
      poisonCounters: Number.isSafeInteger(rawSeat?.poisonCounters) ? rawSeat.poisonCounters : 0,
      energyCounters: Number.isSafeInteger(rawSeat?.energyCounters) ? rawSeat.energyCounters : 0,
      radCounters: Number.isSafeInteger(rawSeat?.radCounters) ? rawSeat.radCounters : 0,
      experienceCounters: Number.isSafeInteger(rawSeat?.experienceCounters) ? rawSeat.experienceCounters : 0,
      ticketCounters: Number.isSafeInteger(rawSeat?.ticketCounters) ? rawSeat.ticketCounters : 0,
      speed: Number.isSafeInteger(rawSeat?.speed) ? rawSeat.speed : 0,
      hasCityBlessing: rawSeat?.hasCityBlessing === true,
      hasEnduringStory: rawSeat?.hasEnduringStory === true,
      manaCounters: normalizeManaPool(rawSeat?.manaCounters),
      snowManaCounters: normalizeManaPool(rawSeat?.snowManaCounters),
      restrictedManaCounters: rawSeat?.restrictedManaCounters
        ? cloneWithSymbols(rawSeat.restrictedManaCounters)
        : {},
      commanderDamage: rawSeat?.commanderDamage ? cloneWithSymbols(rawSeat.commanderDamage) : {},
      commanderDamageByCardId: rawSeat?.commanderDamageByCardId ? cloneWithSymbols(rawSeat.commanderDamageByCardId) : {},
      commanderCard: rawSeat?.commanderCard
        ? rehydrateKnownCardForEngine(rawSeat.commanderCard, seatId)
        : null,
      partnerCommanderCard: rawSeat?.partnerCommanderCard
        ? rehydrateKnownCardForEngine(rawSeat.partnerCommanderCard, seatId)
        : null,
      companionCard: rawSeat?.companionCard
        ? rehydrateKnownCardForEngine(rawSeat.companionCard, seatId)
        : null,
      companionHasBeenCast: rawSeat?.companionHasBeenCast === true,
      commanderCount: Number.isSafeInteger(rawSeat?.commanderCount) ? rawSeat.commanderCount : 0,
      partnerCount: Number.isSafeInteger(rawSeat?.partnerCount) ? rawSeat.partnerCount : 0,
      mainDeck,
      deckCount: mainDeck.length,
      handCards,
      handCount: handCards.length,
      battlefieldCards,
      graveyardCards,
      graveyardCount: graveyardCards.length,
      exileCards,
      exileCount: exileCards.length,
      sideboard: sideboardCards.map((c) => cloneWithSymbols(c)),
      sideboardCards,
      fetchableBasicLands: canViewPrivate && Array.isArray(rawSeat?.fetchableBasicLands)
        ? [...rawSeat.fetchableBasicLands]
        : [],
      pendingDiscover: canViewPrivate && rawSeat?.pendingDiscover
        ? cloneWithSymbols(rawSeat.pendingDiscover)
        : null,
      pendingCascade: canViewPrivate && rawSeat?.pendingCascade
        ? cloneWithSymbols(rawSeat.pendingCascade)
        : null,
      pendingMadness: canViewPrivate && rawSeat?.pendingMadness
        ? cloneWithSymbols(rawSeat.pendingMadness)
        : null,
      pendingLandcycling,
      pendingInspection,
      pendingInspectionCount,
      pendingRulesChoice,
    }
  })

  if (simTurnState.rulesEnabled && !simTurnState.gameOver) {
    refreshBattlefieldRuleEffects(simSeats, simTurnState)
  }

  return {
    seats: simSeats,
    turnState: simTurnState,
  }
}

export function redactAndDeterminizeAuthoritativeState(rawSeats, rawTurnState, viewerSeatId, options = {}) {
  const preparedSeats = (Array.isArray(rawSeats) ? rawSeats : []).map((rawSeat, idx) => {
    const seatId = Number.isSafeInteger(rawSeat?.id) ? rawSeat.id : idx + 1
    const defaults = createDefaultSeat(seatId)
    const cloned = fastCloneObjectGraph(rawSeat ?? {})
    const isOccupied = typeof cloned.occupied === 'boolean'
      ? cloned.occupied
      : Boolean(cloned.resumeToken)
    const handCards = Array.isArray(cloned.handCards) ? cloned.handCards : []
    const graveyardCards = Array.isArray(cloned.graveyardCards) ? cloned.graveyardCards : []
    const exileCards = Array.isArray(cloned.exileCards) ? cloned.exileCards : []
    const battlefieldCards = Array.isArray(cloned.battlefieldCards) ? cloned.battlefieldCards : []
    const mainDeck = Array.isArray(cloned.mainDeck) ? cloned.mainDeck : []

    return {
      ...defaults,
      ...cloned,
      id: seatId,
      occupied: isOccupied,
      resumeToken: isOccupied ? (cloned.resumeToken ?? `sim-auth-resume-${seatId}`) : null,
      ownerSocketId: isOccupied
        ? (typeof cloned.ownerSocketId === 'string' && cloned.ownerSocketId.length > 0
          ? cloned.ownerSocketId
          : `sim-auth-socket-${seatId}`)
        : null,
      mainDeck,
      handCards,
      handCount: handCards.length,
      graveyardCards,
      graveyardCount: graveyardCards.length,
      exileCards,
      exileCount: exileCards.length,
      battlefieldCards,
      manaCounters: normalizeManaPool(cloned.manaCounters),
    }
  })
  const preparedTurnState = fastCloneObjectGraph(rawTurnState ?? {})
  const viewerSeat = preparedSeats.find((seat) => seat.id === viewerSeatId)
  const viewerSocketId = viewerSeat?.ownerSocketId ?? null

  const redactedSeats = serializeSeats(preparedSeats, preparedTurnState, viewerSocketId)
  const redactedTurnState = serializeTurnStateForSocket(preparedSeats, preparedTurnState, viewerSocketId)
  return determinizeStateForSeat(redactedSeats, redactedTurnState, viewerSeatId, options)
}
