import { randomUUID } from 'node:crypto'
import { putCardIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { getCardNameInOtherZones, hasCreatureSubtype } from '../rules-characteristics.mjs'
import { replacedCounterAmount } from '../rules-state/counter-replacements.mjs'
import { adjustPermanentCounter } from '../rules-state/rules-counters.mjs'
import { placePrintedEntryCounters } from '../engine/entry-counters.mjs'
import {
  applyShelteredValleyEntryReplacement,
  sacrificePermanentForRules,
} from '../rules-state.mjs'
import { cardHasRule, getCardRuleDefinition, getPlayerStatics } from '../card-rules.mjs'
import { OBJECT_FILTER, matchesObject } from '../engine/filters.mjs'

let recordLibraryEntryHistory = null
export function setLibraryEntryHistoryRecorder(fn) {
  recordLibraryEntryHistory = typeof fn === 'function' ? fn : null
}

export const BASIC_LAND_TYPES = ['Island', 'Forest', 'Swamp', 'Plains', 'Mountain']
export const FETCHABLE_BASIC_LANDS = [...BASIC_LAND_TYPES, 'Wastes']

export function isBasicLandOfType(card, landType) {
  return card.tags?.includes('Basic Land')
    && (card.tags.includes(landType) || (landType === 'Wastes' && /(?:^|\s)Wastes$/i.test(card.name ?? '')))
}

export function isLandCard(card) {
  const frontTypeLine = (card.type_line ?? '').split('//', 1)[0]
  return frontTypeLine.split('—', 1)[0].trim().split(/\s+/).includes('Land')
    || (!frontTypeLine && card.tags?.includes('Land'))
}

function isLibraryLandMadeBasic(card, seats) {
  if (!isLandCard(card) || !Array.isArray(seats)) return false
  const ownerSeat = seats.find((seat) =>
    (seat.mainDeck ?? []).includes(card)
    || (Number.isSafeInteger(card?.ownerSeatId) && seat.id === card.ownerSeatId))
  if (!ownerSeat) return false
  return (ownerSeat.battlefieldCards ?? []).some((permanent) =>
    getCardRuleDefinition(permanent)?.landsAndLibraryLandsAreBasic === true
    || cardHasRule(permanent, 'landsAndLibraryLandsAreBasic'))
}

function hasLandCardSubtype(card, landType) {
  if (!isLandCard(card) || typeof landType !== 'string') return false
  const subtypes = (card.type_line ?? '').split('//', 1)[0].split('—', 2)[1] ?? ''
  return subtypes.trim().split(/\s+/).some((subtype) =>
    subtype.toLocaleLowerCase('en') === landType.toLocaleLowerCase('en'))
}

export function hasLandSubtype(card, landType) {
  if (!BASIC_LAND_TYPES.includes(landType) || typeof card?.type_line !== 'string') return false
  const frontFace = card.type_line.split('//', 1)[0]
  const [cardTypes, subtypes = ''] = frontFace.split('—', 2)
  return cardTypes.trim().split(/\s+/).includes('Land')
    && subtypes.trim().split(/\s+/).some((subtype) =>
      subtype.toLocaleLowerCase('en') === landType.toLocaleLowerCase('en'))
}

export function matchesCyclingSearch(card, searchKind, searchValue, seats = [], sourceCardId = undefined) {
  if (typeof searchValue !== 'string') return false
  if (searchKind === 'any-card') return true
  // LS1: an engine object filter (JSON) over what a card in a library has.
  if (searchKind === 'filter') {
    let where
    try { where = JSON.parse(searchValue) } catch { return false }
    if (!where || typeof where !== 'object' || OBJECT_FILTER.check(where, 'where') !== null) return false
    const ownerSeatId = Number.isSafeInteger(card?.ownerSeatId) ? card.ownerSeatId : null
    const seat = seats.find((item) => item.id === ownerSeatId) ?? { id: ownerSeatId }
    return matchesObject({ seats, turnState: {}, bindings: {}, stackObject: { controllerSeatId: ownerSeatId, ...(sourceCardId ? { sourceCardId } : {}) } },
      card, seat, where)
  }
  if (searchKind === 'permanent') {
    return /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i
      .test((card?.type_line ?? '').split('//', 1)[0].split('—', 1)[0])
  }
  if (searchKind === 'legendary-creature') {
    const frontFace = (card?.type_line ?? '').split('//', 1)[0]
    return /\bCreature\b/i.test(frontFace) && /\bLegendary\b/i.test(frontFace.split('—', 1)[0])
  }
  if (searchKind === 'basic-sphere-locus-land') {
    const frontFace = (card?.type_line ?? '').split('//', 1)[0]
    const [types, subtypes = ''] = frontFace.split('—', 2)
    return /\bLand\b/i.test(types)
      && (/\bBasic\b/i.test(types) || isLibraryLandMadeBasic(card, seats) || /\b(?:Sphere|Locus)\b/i.test(subtypes))
  }
  if (searchKind === 'name') {
    return getCardNameInOtherZones(card, seats)?.toLocaleLowerCase('en')
      === searchValue.toLocaleLowerCase('en')
  }
  if (searchKind === 'artifact-with-mana-ability-or-basic-land') {
    const frontFace = (card?.type_line ?? '').split('//', 1)[0]
    return isBasicLandOfType(card, 'Plains') || /\bBasic\b/i.test(frontFace)
      && /\bLand\b/i.test(frontFace)
      || /\bArtifact\b/i.test(frontFace)
        && /:\s*Add\b[^.\n]*(?:mana|\{[WUBRGC]\})/i.test(card?.oracle_text ?? '')
  }
  if (searchKind === 'basic-land-or-gate') {
    return ((Array.isArray(card?.tags) && card.tags.includes('Basic Land'))
        || isLibraryLandMadeBasic(card, seats)
        || /\bBasic\b/i.test((card?.type_line ?? '').split('//', 1)[0].split('—', 1)[0])
          && /\bLand\b/i.test((card?.type_line ?? '').split('//', 1)[0].split('—', 1)[0]))
      || hasLandCardSubtype(card, 'Gate')
  }
  if (searchKind === 'creature-mana-value-at-most') {
    const maximum = Number(searchValue)
    return Number.isSafeInteger(maximum) && maximum >= 0
      && Number.isSafeInteger(card?.cmc) && card.cmc <= maximum
      && /\bCreature\b/i.test(card.type_line ?? '')
  }
  if (searchKind === 'creature-color-count') {
    const colorCount = Number(searchValue)
    return Number.isSafeInteger(colorCount) && colorCount >= 0 && colorCount <= 5
      && Array.isArray(card?.colors) && card.colors.length === colorCount
      && /\bCreature\b/i.test(card.type_line ?? '')
  }
  if (searchKind === 'shared-creature-subtype-mana-value') {
    const [subtypeList, manaValueText] = searchValue.split('#', 2)
    const manaValue = Number(manaValueText)
    return /\bCreature\b/i.test(card?.type_line ?? '')
      && Number.isSafeInteger(manaValue) && card.cmc === manaValue
      && subtypeList.split('|').some((subtype) => hasCreatureSubtype(card, subtype))
  }
  if (searchKind === 'mana-value' || searchKind === 'creature-mana-value'
    || searchKind === 'artifact-mana-value') {
    const manaValues = searchValue.split('|').map(Number)
    return manaValues.length > 0
      && manaValues.every(Number.isSafeInteger)
      && Number.isSafeInteger(card?.cmc)
      && manaValues.includes(card.cmc)
      && (searchKind !== 'creature-mana-value' || /\bCreature\b/i.test(card.type_line ?? ''))
      && (searchKind !== 'artifact-mana-value'
        || /\bArtifact\b/i.test((card.type_line ?? '').split('//', 1)[0]))
  }
  if (typeof card?.type_line !== 'string') return false
  if (searchKind === 'colorless-creature') {
    return /\bCreature\b/i.test(card.type_line.split('//', 1)[0])
      && Array.isArray(card.colors)
      && card.colors.length === 0
  }
  const frontFace = card.type_line.split('//', 1)[0]
  const [cardTypes, subtypes = ''] = frontFace.split('—', 2)
  const typeWords = cardTypes.trim().split(/\s+/)
  const subtypesList = subtypes.trim().split(/\s+/)
  const matchesWord = (words, value) => words.some((word) =>
    word.toLocaleLowerCase('en') === value.toLocaleLowerCase('en'))

  if (searchKind === 'land-subtype') return hasLandCardSubtype(card, searchValue)
  if (searchKind === 'land-subtypes') {
    return searchValue.split('|').some((landType) => hasLandCardSubtype(card, landType))
  }
  if (searchKind === 'basic-land-subtypes') {
    const isBasic = (Array.isArray(card.tags) && card.tags.includes('Basic Land'))
      || /\bBasic\b/i.test(cardTypes) || isLibraryLandMadeBasic(card, seats)
    return isBasic
      && searchValue.split('|').some((landType) => hasLandSubtype(card, landType))
  }
  if (searchKind === 'basic-land') {
    return (Array.isArray(card.tags) && card.tags.includes('Basic Land'))
      || isLibraryLandMadeBasic(card, seats)
      || (matchesWord(typeWords, 'Basic') && matchesWord(typeWords, 'Land'))
  }
  if (searchKind === 'card-type') return matchesWord(typeWords, searchValue)
  if (searchKind === 'card-types') {
    return searchValue.split('|').some((type) => matchesWord(typeWords, type))
  }
  if (searchKind === 'card-type-or-subtype') {
    return searchValue.split('|').some((value) =>
      matchesWord(typeWords, value) || matchesWord(subtypesList, value)
      || hasCreatureSubtype(card, value))
  }
  if (searchKind === 'subtypes') {
    return searchValue.split('|').some((subtype) =>
      matchesWord(subtypesList, subtype) || hasCreatureSubtype(card, subtype))
  }
  if (searchKind === 'subtype') {
    return matchesWord(subtypesList, searchValue) || hasCreatureSubtype(card, searchValue)
  }
  return false
}

export function shuffleCards(cards, random = Math.random) {
  for (let index = cards.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1))
    ;[cards[index], cards[swapIndex]] = [cards[swapIndex], cards[index]]
  }
}

// RV46R (701.24): `bySearch`: the shuffle of a library search. The search always shuffles, so when a card has a shuffle step of its
// own for that search, or searches again before "then shuffle", its library is reported shuffled only once (`events`: what
// happened so far in this resolution).
export function shuffleLibraryForEffect(seat, events, random = Math.random, bySearch = false, sourceControllerSeatId = undefined) {
  if (!Array.isArray(seat?.mainDeck)) return false
  shuffleCards(seat.mainDeck, random)
  delete seat.temporalAperturePermission
  if (!events.some((event) => event?.type === 'library-shuffled' && event.seatId === seat.id && event.bySearch === true)) {
    const ev = {
      type: 'library-shuffled',
      seatId: seat.id,
      ...(bySearch ? { bySearch: true } : {}),
    }
    if (Number.isSafeInteger(sourceControllerSeatId)) {
      Object.defineProperty(ev, 'sourceControllerSeatId', { value: sourceControllerSeatId, enumerable: false, configurable: true })
    }
    events.push(ev)
  }
  return true
}

export function drawCard(seat, direction = 'top') {
  if (direction !== 'top' && direction !== 'bottom') return { ok: false, error: 'Choose the top or bottom card.' }
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingLandcycling) return { ok: false, error: 'Resolve your current library choice first.' }
  if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.handCards)) return { ok: false, error: 'Your library or hand is unavailable.' }
  if (seat.mainDeck.length === 0) return { ok: false, error: 'Your library is empty.' }

  const card = direction === 'bottom' ? seat.mainDeck.shift() : seat.mainDeck.pop()
  if (seat.temporalAperturePermission?.cardId === card.id) {
    delete seat.temporalAperturePermission
  }
  seat.handCards.push({ ...card, id: typeof card?.id === 'string' && card.id ? card.id : randomUUID() })
  seat.deckCount = seat.mainDeck.length
  seat.handCount = seat.handCards.length
  return { ok: true }
}

const waitingSearchObject = (seat, turnState) => [...(turnState?.stack ?? [])].reverse().find((item) => item.pendingLibrarySearchSeatId === seat.id)

// RV46R: the shuffle that ends the search of `resolveLandcycling`. What triggers on it waits until the spell or ability that searched
// has resolved (603.3), so it is reported with that stack object's events; the ones to report at once (no such object) are returned.
function shuffleAfterSearch(seat, turnState, random) {
  const events = []
  const waiting = waitingSearchObject(seat, turnState)
  if (waiting) waiting.pendingResolutionEvents ??= []
  shuffleLibraryForEffect(seat, waiting?.pendingResolutionEvents ?? events, random, true)
  return events
}

function getBasicLandSubtypes(card) {
  const typeLine = typeof card?.type_line === 'string' ? card.type_line.split('//', 1)[0] : ''
  const [types, subtypeLine = ''] = typeLine.split('—', 2)
  if (!(Array.isArray(card?.tags) && card.tags.includes('Basic Land'))
    && !/\bBasic\b/i.test(types)) return []
  return ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].filter((subtype) =>
    subtypeLine.split(/\s+/).some((word) =>
      word.toLocaleLowerCase('en') === subtype.toLocaleLowerCase('en')))
}

function queueFollowupLandSearch(pending, seats) {
  if (!Number.isSafeInteger(pending.followupSearchSeatId) || !Array.isArray(seats)) return false
  const followupSeat = seats.find((item) =>
    item.id === pending.followupSearchSeatId && !item.isEliminated)
  if (!followupSeat || !followupSeat.resumeToken
    || !Array.isArray(followupSeat.mainDeck) || followupSeat.pendingLandcycling) {
    return false
  }
  const seenIds = new Set()
  for (const card of followupSeat.mainDeck) {
    if (typeof card.id !== 'string' || !card.id || seenIds.has(card.id)) card.id = randomUUID()
    seenIds.add(card.id)
  }
  followupSeat.pendingLandcycling = {
    landType: 'basic land',
    keyword: 'land ability',
    searchKind: 'basic-land',
    searchValue: 'Basic',
    destination: 'battlefield',
    sourceCardName: pending.sourceCardName,
    optionalSearch: pending.optionalSearch ?? true,
    candidateCardIds: followupSeat.mainDeck.filter((card) =>
      matchesCyclingSearch(card, 'basic-land', 'Basic', seats)).map((card) => card.id),
  }
  return true
}

// B6: where a found card goes "on top" (the end of mainDeck), or beneath `libraryTopDepth` cards ("third from the top": 2).
function libraryTopIndex(library, pending) {
  return Math.max(0, library.length - (pending.libraryTopDepth ?? 0))
}

function checkMazeEndWin(seats, seat, pending, turnState) {
  if (!pending.winIfTenDifferentGates || !turnState) return {}
  // RL2: "Your opponents can't win the game."
  if (Array.isArray(seats) && getPlayerStatics(seats, turnState, seat.id).cantWinGame) return {}
  const gates = new Set((seat.battlefieldCards ?? [])
    .filter((card) => /\bGate\b/i.test((card.type_line ?? '').split('—', 2)[1] ?? ''))
    .map((card) => (card.name ?? '').toLocaleLowerCase('en')))
  if (gates.size < 10) return {}
  turnState.gameOver = true
  turnState.winnerSeatId = seat.id
  turnState.activeSeatId = null
  turnState.step = null
  turnState.prioritySeatId = null
  turnState.passedPrioritySeatIds = []
  turnState.stack = []
  return { wonGame: true }
}

// ZC14: a search with `bindFound` (engine/ops/search.mjs) waited for its
// choice; the stack object's remaining instructions (the rest of a halted
// program, resumeAfterHalt in engine/index.mjs, and the instructions after
// it) run once the choice is made. Bind the cards found in each remaining
// program instruction's starting bindings, as [{ cardId, seatId }] (empty when
// nothing was found).
function bindFoundCards(pending, seat, turnState) {
  if (typeof pending?.bindFoundAs !== 'string') return
  const waiting = waitingSearchObject(seat, turnState)
  const found = (pending.foundCardIds ?? []).map((cardId) => ({ cardId, seatId: seat.id }))
  for (const instruction of waiting?.instructions ?? []) {
    if (instruction?.type !== 'effectProgram') continue
    instruction.bindings = { ...(instruction.bindings && typeof instruction.bindings === 'object' ? instruction.bindings : {}),
      [pending.bindFoundAs]: structuredClone(found) }
    if (instruction.effectContinuation) instruction.effectContinuation.bindings[pending.bindFoundAs] = structuredClone(found)
  }
  if (!waiting && turnState?.pendingProcedure?.halted && turnState.pendingProcedure.continuation) {
    turnState.pendingProcedure.continuation.bindings[pending.bindFoundAs] = structuredClone(found)
  }
}

export function resolveLandcycling(
  seat,
  cardId,
  random = Math.random,
  declineSearch = false,
  turnState,
  seats = [seat],
) {
  const pending = seat?.pendingLandcycling
  const searchKind = pending?.searchKind ?? 'land-subtype'
  const searchValue = pending?.searchValue ?? pending?.landType
  const landType = typeof pending?.landType === 'string' ? pending.landType : searchValue
  if (!pending || typeof landType !== 'string'
    || !['land-subtype', 'land-subtypes', 'basic-land', 'basic-land-subtypes', 'card-type', 'card-types', 'card-type-or-subtype', 'subtype', 'subtypes', 'mana-value', 'creature-mana-value', 'creature-mana-value-at-most', 'creature-color-count', 'shared-creature-subtype-mana-value', 'artifact-mana-value', 'colorless-creature', 'name', 'any-card', 'permanent', 'legendary-creature', 'basic-sphere-locus-land', 'artifact-with-mana-ability-or-basic-land', 'basic-land-or-gate', 'filter'].includes(searchKind)
    || typeof searchValue !== 'string'
    || !Array.isArray(pending.candidateCardIds)) {
    return { ok: false, error: 'There is no library search choice to resolve.' }
  }
  if (pending.choiceKind === 'behold') {
    if (cardId !== null && !pending.candidateCardIds.includes(cardId)) {
      return { ok: false, error: 'Choose an Elf you control or reveal an Elf from your hand.' }
    }
    const revealedElf = seat.handCards?.find((card) => card.id === cardId)
    const controlledElf = seat.battlefieldCards?.find((card) => card.id === cardId)
    if (cardId !== null) {
      if ((!revealedElf && !controlledElf)
        || !hasCreatureSubtype(revealedElf ?? controlledElf, pending.optionalBeholdSubtype)) {
        return { ok: false, error: 'That card is no longer an Elf you can behold.' }
      }
      const searchedLand = seat.battlefieldCards?.find((card) => card.id === pending.beholdLandCardId)
      if (searchedLand) searchedLand.rotation = 0
    }
    seat.pendingLandcycling = null
    return {
      ok: true,
      found: false,
      ...(cardId !== null ? {
        beholded: true,
        ...(revealedElf ? { revealedCardName: revealedElf.name } : {}),
        ...(!revealedElf ? { controlledCardName: controlledElf.name } : {}),
      } : {}),
      ...(cardId === null ? { declinedBehold: true } : {}),
    }
  }
  if (cardId !== null && typeof cardId !== 'string') {
    return { ok: false, error: 'Choose one of the matching cards, or fail to find.' }
  }
  if (declineSearch && (pending.optionalSearch !== true || cardId !== null)) {
    return { ok: false, error: 'This library choice cannot be declined.' }
  }
  if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.handCards)
    || (['battlefield', 'battlefieldTapped'].includes(pending.destination)
      && !Array.isArray(seat.battlefieldCards))) {
    return { ok: false, error: 'Your library, hand, or battlefield is unavailable.' }
  }
  if (pending.destination === 'exileLinked'
    && (!Array.isArray(seats) || typeof pending.sourceCardId !== 'string')) {
    return { ok: false, error: 'The linked exile choice is missing its source Equipment.' }
  }
  if (declineSearch) {
    seat.pendingLandcycling = null
    let shuffleEvents = []
    // RV37S: declining further cards after already finding one or more cards in a
    // multi-card optional search still shuffles and returns held libraryTopCards.
    if (pending.hasFoundCards === true || (pending.libraryTopCards?.length ?? 0) > 0) {
      shuffleEvents = shuffleAfterSearch(seat, turnState, random)
      if (pending.destination === 'libraryTop' && !Number.isSafeInteger(pending.oppositionAgentControllerSeatId)) {
        for (const card of pending.libraryTopCards ?? []) seat.mainDeck.splice(libraryTopIndex(seat.mainDeck, pending), 0, card)
        seat.deckCount = seat.mainDeck.length
      }
      // RV46R: the cards found before declining a further one are the cards found ("the rest into your hand").
      bindFoundCards(pending, seat, turnState)
    }
    if (pending.optionalBeholdSubtype && turnState) {
      const gateWin = checkMazeEndWin(seats, seat, pending, turnState)
      queueFollowupLandSearch(pending, seats)
      return { ok: true, found: false, declined: true, ...(shuffleEvents.length > 0 ? { events: shuffleEvents } : {}), ...gateWin }
    }
    queueFollowupLandSearch(pending, seats)
    return { ok: true, found: false, declined: true, ...(shuffleEvents.length > 0 ? { events: shuffleEvents } : {}) }
  }

  let selectedCard
  let selectedDestination = pending.destination
  let revealEvents = []
  let sacrificeEvent
  let entryReplacementEvents = []
  let permanentEntryEvents = []
  if (cardId !== null) {
    if (!pending.candidateCardIds.includes(cardId)) {
      return { ok: false, error: 'That card was not one of the library search choices.' }
    }
    const cardIndex = seat.mainDeck.findIndex((card) => card.id === cardId)
    if (cardIndex < 0
      || !matchesCyclingSearch(seat.mainDeck[cardIndex], searchKind, searchValue, seats, pending.sourceCardId)) {
      return { ok: false, error: 'That library search choice is no longer available.' }
    }
    if (pending.destinationIfManaValueAtMost !== undefined) {
      const manaValue = seat.mainDeck[cardIndex].cmc
      pending.destination = Number.isFinite(manaValue)
        && manaValue <= pending.manaValueThreshold
        ? pending.destinationIfManaValueAtMost
        : pending.destination ?? 'hand'
    }
    if (pending.destinationIfNamed !== undefined) {
      const targetName = String(pending.destinationIfNamed.name ?? '').trim().toLocaleLowerCase('en')
      pending.destination = String(seat.mainDeck[cardIndex].name ?? '').trim().toLocaleLowerCase('en') === targetName
        ? pending.destinationIfNamed.destination
        : pending.destination ?? 'hand'
    }
    if (Array.isArray(pending.searchDestinations)) {
      pending.destination = pending.searchDestinations[Math.min(pending.searchDestinationIndex ?? 0, pending.searchDestinations.length - 1)]
    }
    selectedDestination = pending.destination
    let exileOwner
    if (pending.destination === 'exileLinked') {
      const cardOwnerSeatId = Number.isSafeInteger(seat.mainDeck[cardIndex].ownerSeatId)
        ? seat.mainDeck[cardIndex].ownerSeatId
        : seat.id
      exileOwner = seats.find((candidateSeat) => candidateSeat.id === cardOwnerSeatId)
      if (!exileOwner || typeof seat.mainDeck[cardIndex].name !== 'string') {
        return { ok: false, error: 'The chosen card owner or name is unavailable for imprinting.' }
      }
    }
    if (['battlefield', 'battlefieldTapped'].includes(pending.destination)) {
      const entryReplacement = applyShelteredValleyEntryReplacement(
        seats,
        turnState ?? {},
        seat.id,
        seat.mainDeck[cardIndex],
      )
      if (!entryReplacement.ok) return entryReplacement
      entryReplacementEvents = entryReplacement.sacrifices.map((sacrifice) => sacrifice.event)
    }
    if (pending.sacrificeSourceOnSearch === true) {
      const sacrificed = sacrificePermanentForRules(seats ?? [], turnState ?? {}, pending.sourceCardId)
      if (!sacrificed) return { ok: false, error: 'The source land can no longer be sacrificed.' }
      sacrificeEvent = sacrificed.event
      sacrificeEvent.landSearchTriggerSacrifice = true
    }
    ;[selectedCard] = seat.mainDeck.splice(cardIndex, 1)
    if (Number.isSafeInteger(pending.oppositionAgentControllerSeatId)) {
      selectedCard.ownerSeatId ??= seat.id
      selectedCard.exiledFaceDown = false
      selectedCard.landImpulsePermission = {
        controllerSeatId: pending.oppositionAgentControllerSeatId,
        sourceCardId: pending.oppositionAgentSourceCardId ?? '',
        kind: 'play',
        duration: 'game',
        allowNormalMana: true,
        anyColorMana: true,
        grantedAtTurnNumber: turnState?.turnNumber ?? 1,
      }
      seat.exileCards ??= []
      seat.exileCards.push(selectedCard)
      seat.exileCount = seat.exileCards.length
    } else if (pending.destination === 'battlefield' || pending.destination === 'battlefieldTapped') {
      selectedCard.ownerSeatId ??= seat.id
      selectedCard.rotation = pending.destination === 'battlefieldTapped' ? 90 : 0
      delete selectedCard.sagaGrantedLandAbilities
      const chapter = placePrintedEntryCounters(seats, turnState, seat, selectedCard)
      permanentEntryEvents.push({
        type: 'permanent-entered',
        cardId: selectedCard.id,
        seatId: seat.id,
        ownerSeatId: selectedCard.ownerSeatId,
        name: selectedCard.name,
        scryfallUri: selectedCard.scryfall_uri,
        typeLine: selectedCard.type_line,
        ...chapter,
        // V7: a card found in the library enters from the library ("enters from anywhere other than your hand").
        enteredFromZone: 'library',
        enteredFromSeatId: seat.id,
        keywords: selectedCard.keywords ?? [],
        keywordValues: selectedCard.keywordValues,
        tokens: selectedCard.tokens ?? [],
      })
      // A12: it enters with counters ("tapped with a stun counter on it", 122.6).
      if (pending.entryCounters && typeof pending.entryCounters.type === 'string' && Number.isSafeInteger(pending.entryCounters.amount)) {
        // RV43: counters it enters with are put on it: Doubling Season and Solemnity apply (122.6, 614.1).
        const { amount } = replacedCounterAmount(seats, turnState, seat, selectedCard, pending.entryCounters.type, pending.entryCounters.amount)
        if (amount > 0) adjustPermanentCounter(selectedCard, pending.entryCounters.type, amount)
      }
      seat.battlefieldCards.push(selectedCard)
      seat.battlefieldCount = seat.battlefieldCards.length
      if (recordLibraryEntryHistory && Array.isArray(seats) && turnState) recordLibraryEntryHistory(seats, turnState, permanentEntryEvents)
      if (pending.untapIfLandCount) {
        const controlledLands = seat.battlefieldCards.filter((card) =>
          /\bLand\b/i.test(card.type_line ?? '')).length
        if (controlledLands >= pending.untapIfLandCount) selectedCard.rotation = 0
      }
    } else if (pending.destination === 'exileLinked') {
      selectedCard.ownerSeatId ??= seat.id
      selectedCard.exiledWithCardId = pending.sourceCardId
      if (pending.faceDown === true) selectedCard.faceDown = true
      exileOwner.exileCards ??= []
      exileOwner.exileCards.push(selectedCard)
      exileOwner.exileCount = exileOwner.exileCards.length
      const source = seats.flatMap((candidateSeat) => candidateSeat.battlefieldCards ?? [])
        .find((candidateCard) => candidateCard.id === pending.sourceCardId)
      if (source) {
        source.mangaraTomeExilePileCardIds ??= []
        source.mangaraTomeExilePileCardIds.push(selectedCard.id)
        source.imprintedCardId = selectedCard.id
        source.imprintedCardName = selectedCard.name
        source.imprintedCardColors = [...(selectedCard.colors ?? [])]
      }
    } else if (pending.destination === 'graveyard') {
      // LT1: "put one into your hand and the other into your graveyard"
      // (searchDestinations): the card goes from the library to the graveyard.
      delete selectedCard.airbendCastPermission
      putCardIntoGraveyard(seat, selectedCard, { from: 'library', seats, turnState })
      permanentEntryEvents.push({ type: 'card-moved', cardId: selectedCard.id, cardName: selectedCard.name,
        ownerSeatId: seat.id, from: 'library', to: 'graveyard' })
    } else if (pending.destination !== 'libraryTop') {
      seat.handCards.push(selectedCard)
      seat.handCount = seat.handCards.length
    } else {
      // O11H: "search for up to three cards ... shuffle and put those cards on top": the cards found so far wait outside the library until the last one is found.
      pending.libraryTopCards = [...(pending.libraryTopCards ?? []), selectedCard]
    }
    pending.hasFoundCards = true
    // ZC14: the cards found, bound for the steps after the search.
    // B18: on top too ("search ... and reveal them. Target opponent chooses two of those cards": they wait on top).
    if (typeof pending.bindFoundAs === 'string') {
      pending.foundCardIds = [...(pending.foundCardIds ?? []), selectedCard.id]
    }
    // GT4: "cards with different names": the names found so far.
    if (pending.differentNames === true && typeof selectedCard.name === 'string') {
      pending.searchedNames = [...(pending.searchedNames ?? []), selectedCard.name]
    }
    if (pending.uniqueSearchTypes === true
      && ['card-types', 'subtypes'].includes(searchKind)) {
      const typeLine = (selectedCard.type_line ?? '').split('//', 1)[0]
      const [cardTypeLine, subtypeLine = ''] = typeLine.split('—', 2)
      const selectedTypes = searchValue.split('|').filter((type) =>
        (searchKind === 'card-types' ? cardTypeLine : subtypeLine)
          .trim().split(/\s+/).some((word) =>
            word.toLocaleLowerCase('en') === type.toLocaleLowerCase('en')))
      pending.searchedCardTypes = [
        ...(pending.searchedCardTypes ?? []),
        ...selectedTypes,
      ]
    }

    const searchRemaining = (pending.searchRemaining ?? 1) - 1
    if (Array.isArray(pending.searchDestinations)) {
      pending.searchDestinationIndex = Math.min((pending.searchDestinationIndex ?? 0) + 1, pending.searchDestinations.length - 1)
    }
    revealEvents = pending.reveal === true
      ? [{
        type: 'card-revealed',
        seatId: seat.id,
        cardId: selectedCard.id,
        cardName: selectedCard.name,
        destination: selectedDestination ?? 'hand',
      }]
      : []
    const nextSearch = pending.searchSteps?.[0]
      ?? (searchRemaining > 0
        ? {
          searchKind: pending.searchKind,
          searchValue: pending.searchValue,
          searchLabel: pending.landType,
        }
        : null)
    if (nextSearch) {
      pending.searchSteps = pending.searchSteps?.slice(1) ?? []
      pending.searchRemaining = searchRemaining
      pending.searchKind = nextSearch.searchKind
      pending.searchValue = nextSearch.searchValue
      pending.landType = nextSearch.searchLabel
      if (Array.isArray(pending.searchDestinations)
        && pending.searchDestinationIndex < pending.searchDestinations.length) {
        pending.destination = pending.searchDestinations[pending.searchDestinationIndex]
      }
      if (pending.sharedLandType === true) {
        pending.sharedSubtypes ??= getBasicLandSubtypes(selectedCard)
      }
      const remaining = seat.mainDeck.filter((card) =>
        matchesCyclingSearch(card, pending.searchKind, pending.searchValue, seats, pending.sourceCardId)
        && !(pending.uniqueSearchTypes === true
          && ['card-types', 'subtypes'].includes(pending.searchKind)
          && pending.searchedCardTypes?.some((type) =>
            (card.type_line ?? '').split('//', 1)[0]
              .split('—', 2)[pending.searchKind === 'card-types' ? 0 : 1]?.trim()
              .split(/\s+/).some((word) =>
                word.toLocaleLowerCase('en') === type.toLocaleLowerCase('en'))))
        && (!pending.sharedSubtypes
          || pending.sharedSubtypes.some((subtype) =>
            getBasicLandSubtypes(card).includes(subtype)))
        && !(pending.differentNames === true && pending.searchedNames?.includes(card.name)))
      if (remaining.length > 0) {
        pending.candidateCardIds = remaining.map((card) => card.id)
        return {
          ok: true,
          landType: pending.landType,
          ...(selectedDestination ? { destination: selectedDestination } : {}),
          found: true,
          cardName: selectedCard.name,
          moreChoices: true,
          ...(revealEvents.length + permanentEntryEvents.length > 0
            ? { events: [...revealEvents, ...permanentEntryEvents] }
            : {}),
        }
      }
    }
  }

  if (cardId === null && !declineSearch && pending.sacrificeSourceOnSearch === true) {
    const sacrificed = sacrificePermanentForRules(seats ?? [], turnState ?? {}, pending.sourceCardId)
    if (!sacrificed) return { ok: false, error: 'The source land can no longer be sacrificed.' }
    sacrificeEvent = sacrificed.event
    sacrificeEvent.landSearchTriggerSacrifice = true
  }
  const shuffleEvents = shuffleAfterSearch(seat, turnState, random)
  if (pending.destination === 'libraryTop' && !Number.isSafeInteger(pending.oppositionAgentControllerSeatId)) {
    // The cards found (after the shuffle), the first found lowest, the last found on top.
    for (const card of pending.libraryTopCards ?? (selectedCard ? [selectedCard] : [])) seat.mainDeck.splice(libraryTopIndex(seat.mainDeck, pending), 0, card)
    seat.deckCount = seat.mainDeck.length
  }
  const bonusTokenEvents = []
  if (selectedCard && pending.createTreasureIfLegendary === true
    && /\bLegendary\b/i.test((selectedCard.type_line ?? '').split('//', 1)[0])) {
    const token = {
      id: randomUUID(),
      ownerSeatId: seat.id,
      name: 'Treasure',
      type_line: 'Token Artifact — Treasure',
      oracle_text: '{T}, Sacrifice this token: Add one mana of any color.',
      tokens: [],
      colors: [],
      keywords: [],
      isToken: true,
      rotation: 0,
      enteredTurnNumber: turnState?.turnNumber,
    }
    seat.battlefieldCards ??= []
    seat.battlefieldCards.push(token)
    bonusTokenEvents.push(
      { type: 'permanent-entered', cardId: token.id, seatId: seat.id,
        cardName: token.name, typeLine: token.type_line },
      { type: 'token-created', seatId: seat.id, cardId: token.id, cardName: token.name },
    )
  }
  if (pending.sacrificeSourceAfterSearch === true
    && typeof pending.sourceCardId === 'string') {
    const sacrificed = sacrificePermanentForRules(
      seats ?? [],
      turnState ?? {},
      pending.sourceCardId,
    )
    if (sacrificed) sacrificeEvent = sacrificed.event
  }
  if (selectedCard && pending.optionalBeholdSubtype
    && ['battlefield', 'battlefieldTapped'].includes(pending.destination)) {
    const beholdChoices = [
      ...(seat.handCards ?? []),
      ...(seat.battlefieldCards ?? []),
    ].filter((card) => hasCreatureSubtype(card, pending.optionalBeholdSubtype))
    if (beholdChoices.length > 0) {
      pending.choiceKind = 'behold'
      pending.beholdLandCardId = selectedCard.id
      pending.landType = pending.optionalBeholdSubtype
      pending.candidateCardIds = beholdChoices.map((card) => card.id)
      pending.optionalSearch = true
      return {
        ok: true,
        landType: pending.landType,
        destination: selectedDestination,
        found: true,
        cardName: selectedCard.name,
        moreChoices: true,
        ...([...entryReplacementEvents, ...permanentEntryEvents, ...shuffleEvents, ...(sacrificeEvent ? [sacrificeEvent] : [])].length > 0
          ? { events: [...entryReplacementEvents, ...permanentEntryEvents, ...shuffleEvents, ...(sacrificeEvent ? [sacrificeEvent] : [])] }
          : {}),
      }
    }
  }
  seat.pendingLandcycling = null
  bindFoundCards(pending, seat, turnState)
  queueFollowupLandSearch(pending, seats)
  const result = {
    ok: true,
    landType: pending.landType,
    ...(selectedDestination ? { destination: selectedDestination } : {}),
    found: Boolean(selectedCard),
    ...(selectedCard ? { cardName: selectedCard.name } : {}),
    ...(selectedCard && pending.reveal === true
      ? { revealedCardName: selectedCard.name }
      : {}),
    events: [...revealEvents, ...entryReplacementEvents, ...permanentEntryEvents,
      ...bonusTokenEvents, ...(sacrificeEvent ? [sacrificeEvent] : []), ...shuffleEvents, { type: 'library-searched', seatId: seat.id }],
  }
  if (pending.winIfTenDifferentGates && turnState) {
    Object.assign(result, checkMazeEndWin(seats, seat, pending, turnState))
  }
  return result
}
