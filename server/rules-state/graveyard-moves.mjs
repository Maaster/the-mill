// GE1: the one entry point for rules moves into a graveyard
// (docs/effect-engine-design.md, "Moves into a graveyard"). Every rules path
// that puts a card into a graveyard calls putCardsIntoGraveyard; a guard test
// (tests/graveyard-moves.test.ts) fails on any other `graveyardCards.push`.
// The table's manual moves and game setup (card-movement.mjs, seat-session.mjs)
// are not rules events and stay outside.
//
// Step 1 (GE1) changes no behaviour: every card goes to the graveyard the
// caller names. Step 2 (MV1) lets graveyardDestination apply the replacement
// effects of "if a card would be put into a graveyard ... instead" before the
// move (614.1), and callers report the destination they get back.

import { getBattlefieldReplacementEffects, getCardRuleDefinition, cardHasRule } from '../card-rules.mjs'
import { hasPulmonicSliverReplacement } from '../engine/domains/trigger-and-counter-statics.mjs'
import { deriveCardCharacteristics } from '../rules-characteristics.mjs'
import { adjustPermanentCounter } from './rules-counters.mjs'
import { bumpGraveyardGen, bumpExileGen, stripZoneChangeCounters } from '../engine/zone-generation.mjs'
import { clearExileState } from '../engine/exile-and-escape-helpers.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { shouldKeepCountersOnMove, unmeldCards } from '../engine/domains/layers-and-text.mjs'
import { recordPutIntoGraveyardThisCombat } from '../engine/domains/choices-and-players.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import { findPlayerEffects } from './player-effects.mjs'
import { randomUUID } from 'node:crypto'
import { randomInt } from '../engine/random.mjs'

function registerBattlefieldGraveyardExileReturn(turnState, card, ownerSeatId, sourceCardId) {
  if (!turnState || !card || card.isToken === true) return
  turnState.delayedTriggers ??= []
  if (turnState.delayedTriggers.length >= 200) return
  turnState.delayedTriggers.push({
    id: randomUUID(),
    controllerSeatId: ownerSeatId,
    sourceCardId: sourceCardId ?? null,
    sourceName: 'Battlefield exile return',
    label: `Return ${card.name ?? 'exiled card'} to the battlefield under its owner's control at the beginning of the next end step.`,
    when: { events: ['turn-end-step-begins'] },
    program: [{ op: 'returnExiledToBattlefield', cardFrom: 'exiledReturnCard', under: 'owner' }],
    bindings: { exiledReturnCard: [{ cardId: card.id, seatId: ownerSeatId }] },
    createdTurnNumber: turnState.turnNumber ?? 1,
  })
}

// The zones a card can come from.
export const GRAVEYARD_ORIGINS = new Set(['battlefield', 'hand', 'library', 'graveyard', 'stack', 'exile', 'command', 'outside'])

// MV1: the 'graveyard-entry' replacements that could apply to `card`: its own
// self-replacement ("if this would be put into a graveyard from anywhere"),
// first (616.1a), then those of permanents on the battlefield (Rest in Peace).
function graveyardEntryReplacements(card, seats, turnState, from) {
  const ownLost = turnState && seats.some((seat) => (seat.battlefieldCards ?? []).includes(card))
    && hasLostAllAbilities(card, seats, turnState)
  const own = ownLost ? [] : (getCardRuleDefinition(card)?.replacementEffects ?? [])
    .filter((effect) => effect.eventType === 'graveyard-entry' && effect.condition?.enteringIsSelf === true)
    .map((effect) => ({ ...effect, sourceCardId: card.id, controllerSeatId: card.ownerSeatId }))
  const others = getBattlefieldReplacementEffects(seats)
    .filter((effect) => effect.eventType === 'graveyard-entry' && effect.condition?.enteringIsSelf !== true
      && !(turnState && hasLostAllAbilities(seats.flatMap((seat) => seat.battlefieldCards ?? [])
        .find((permanent) => permanent.id === effect.sourceCardId) ?? {}, seats, turnState)))
  return [...own, ...playerEffectReplacements(card, turnState, seats, from), ...others]
}

// B14A: "if a card would be put into your graveyard from anywhere this turn, exile that card instead" (a player effect,
// `graveyardEntryExile`, on the card's owner): cards only, not tokens.
function playerEffectReplacements(card, turnState, seats, from) {
  if (!turnState) return []
  const list = []
  if (from === 'battlefield') {
    const controllerSeatId = seats?.find((s) => (s.battlefieldCards ?? []).includes(card))?.id
      ?? (Number.isSafeInteger(card?.lastControllerSeatId) ? card.lastControllerSeatId : card?.ownerSeatId)
    if (Number.isSafeInteger(controllerSeatId)) {
      for (const effect of findPlayerEffects(turnState, 'battlefieldGraveyardExileReturn', controllerSeatId).slice(0, 1)) {
        list.push({
          eventType: 'graveyard-entry',
          operation: { type: 'moveInstead', to: 'exile', returnAtNextEndStep: true, sourceCardId: effect.sourceCardId ?? null },
          sourceCardId: effect.sourceCardId ?? null,
          controllerSeatId,
        })
      }
    }
  }
  if (card?.isToken !== true && Number.isSafeInteger(card?.ownerSeatId)) {
    for (const effect of findPlayerEffects(turnState, 'graveyardEntryExile', card.ownerSeatId).slice(0, 1)) {
      list.push({
        eventType: 'graveyard-entry', operation: { type: 'moveInstead', to: 'exile' },
        sourceCardId: effect.sourceCardId ?? null, controllerSeatId: card.ownerSeatId,
      })
    }
  }
  return list
}

// Where a card about to be put into a graveyard from `from` goes instead:
// 'graveyard', 'exile' or 'libraryShuffle' (MV1), or 'battlefield' (MV2, only
// for a caller that can put it there: `allowBattlefield`, with the `cause`
// { discardedByOpponent }). Without the game's seats no replacement can be
// seen, and the card goes to the graveyard. With two or more non-commuting
// replacements, resumable callers (destroy, sacrifice, mill, discard, SBA)
// ask the affected player (CR 616.1; #328) and hold the chosen replacement
// via `holdChosenGraveyardReplacements`; synchronous callers fall back to
// self-replacements first (616.1a), then battlefield order.
export function graveyardDestination(card, from, options = {}) {
  return graveyardReplacement(card, from, options)?.to ?? 'graveyard'
}

const DESTINATION_LABELS = {
  exile: 'exile',
  libraryBottom: 'bottom of library',
  libraryTop: 'top of library',
  libraryShuffle: 'shuffle into library',
  battlefield: 'battlefield',
  hand: 'hand',
}

export function formatReplacementDestination(to) {
  return DESTINATION_LABELS[to] ?? String(to ?? 'replace')
}

export function diesInfoFromGraveyardReplacement(replacement) {
  if (!replacement || !replacement.to || replacement.to === 'graveyard') return null
  const counters = replacement.counters ?? replacement.withCounters
  const hasDetail = replacement.returnAtNextEndStep === true || replacement.linkToSource === true || Boolean(counters)
  return {
    destination: replacement.to,
    ...(hasDetail
      ? {
        replacedBy: {
          ...(replacement.returnAtNextEndStep === true ? { returnAtNextEndStep: true } : {}),
          ...(replacement.linkToSource === true ? { linkToSource: true } : {}),
          ...(counters ? { counters: { ...counters } } : {}),
          sourceCardId: replacement.sourceCardId ?? null,
        },
      }
      : {}),
  }
}

function sourceNameForCardId(seats, card, sourceCardId, fallback = 'Graveyard replacement') {
  if (typeof sourceCardId !== 'string') return fallback
  if (card?.id === sourceCardId && typeof card.name === 'string' && card.name) return card.name
  for (const s of seats ?? []) {
    const found = (s.battlefieldCards ?? []).find((p) => p.id === sourceCardId)
    if (found?.name) return found.name
  }
  return fallback
}

function normalizeCandidateId(rawId, seenIds) {
  let id = String(rawId ?? 'repl').slice(0, 64)
  if (!seenIds.has(id)) {
    seenIds.add(id)
    return id
  }
  let suffix = 2
  while (seenIds.has(`${id.slice(0, 58)}:${suffix}`)) suffix += 1
  id = `${id.slice(0, 58)}:${suffix}`
  seenIds.add(id)
  return id
}

// Collect all matching graveyard-entry replacement candidates for moving `card`
// from `from` to a graveyard. Returns [] when none apply.
export function collectGraveyardEntryCandidates(seats, turnState, card, from, { cause, allowBattlefield } = {}) {
  if (!Array.isArray(seats) || !card) return []
  const candidates = []
  const seenIds = new Set()
  const ownerSeat = seats.find((candidate) => candidate.id === card.ownerSeatId) ?? null
  const battlefieldSeat = from === 'battlefield'
    ? seats.find((candidate) => (candidate.battlefieldCards ?? []).includes(card)) ?? null
    : null
  const matchSeat = battlefieldSeat ?? ownerSeat
  const rawEffects = graveyardEntryReplacements(card, seats, turnState, from)
  for (let index = 0; index < rawEffects.length; index += 1) {
    const effect = rawEffects[index]
    if (effect.condition?.discardedByOpponent === true && cause?.discardedByOpponent !== true) continue
    if (effect.operation?.to === 'battlefield' && allowBattlefield !== true) continue
    if (effect.condition?.enteringFrom !== undefined && effect.condition.enteringFrom !== from) continue
    const entering = effect.condition?.entering
    if (entering !== undefined) {
      const ctx = {
        seats,
        turnState: turnState ?? {},
        bindings: {},
        subject: null,
        stackObject: { controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId },
      }
      if (!matchesObject(ctx, card, matchSeat, entering)) continue
    }
    const to = effect.operation?.to
    if (!['exile', 'libraryShuffle', 'battlefield', 'libraryBottom', 'libraryTop'].includes(to)) continue
    const replacement = {
      ...structuredClone(effect.operation),
      ...(effect.sourceCardId ? { sourceCardId: effect.sourceCardId } : {}),
      ...(Number.isSafeInteger(effect.sourceBattlefieldExits) ? { sourceExits: effect.sourceBattlefieldExits } : {}),
    }
    const sourceName = sourceNameForCardId(seats, card, effect.sourceCardId)
    const id = normalizeCandidateId(effect.id ?? `gy:${effect.sourceCardId ?? 'pe'}:${to}:${index}`, seenIds)
    const extraLabel = replacement.returnAtNextEndStep === true
      ? ' + return at end step'
      : (replacement.withCounters || replacement.counters)
        ? ' + counter'
        : ''
    candidates.push({
      id,
      kind: 'graveyard-entry',
      name: `${sourceName} (${formatReplacementDestination(to)}${extraLabel})`.slice(0, 200),
      selfReplacement: effect.selfReplacement === true,
      destination: to,
      replacement,
      diesInfo: diesInfoFromGraveyardReplacement(replacement),
    })
  }
  // P6.5A (Pulmonic Sliver): All Slivers have "If this permanent would be put into a graveyard, you may put it on top of its owner's library instead."
  if (from === 'battlefield' && card.p65aDeclinePulmonicSliver !== true
    && hasPulmonicSliverReplacement(seats, turnState, card, {
      cardHasRule,
      hasLostAllAbilities,
      deriveCharacteristics: deriveCardCharacteristics,
    })) {
    const replacement = { type: 'moveInstead', to: 'libraryTop' }
    candidates.push({
      id: normalizeCandidateId('gy:pulmonic-sliver', seenIds),
      kind: 'graveyard-entry',
      name: 'Pulmonic Sliver (top of library)',
      selfReplacement: false,
      destination: 'libraryTop',
      replacement,
      diesInfo: diesInfoFromGraveyardReplacement(replacement),
    })
  }
  // Abandoned Sarcophagus: cycling cards put into a graveyard are exiled instead.
  if ((card.keywords ?? []).some((k) => typeof k === 'string' && k.toLocaleLowerCase('en').startsWith('cycling'))) {
    for (const s of seats) {
      for (const perm of s.battlefieldCards ?? []) {
        if (cardHasRule(perm, 'exilesCyclingCardsPutIntoGraveyard') !== true) continue
        const replacement = { type: 'moveInstead', to: 'exile', sourceCardId: perm.id }
        candidates.push({
          id: normalizeCandidateId(`gy:sarcophagus:${perm.id}`, seenIds),
          kind: 'graveyard-entry',
          name: `${perm.name ?? 'Abandoned Sarcophagus'} (exile)`.slice(0, 200),
          selfReplacement: false,
          destination: 'exile',
          abandonedSarcophagus: true,
          replacement,
          diesInfo: { destination: 'exile' },
        })
      }
    }
  }
  // Legacy Weapon: shuffles into owner's library instead of entering graveyard.
  if (cardHasRule(card, 'shufflesIntoOwnerLibraryIfPutIntoGraveyard') === true) {
    const replacement = { type: 'moveInstead', to: 'libraryShuffle', sourceCardId: card.id }
    candidates.push({
      id: normalizeCandidateId(`gy:legacy-weapon:${card.id}`, seenIds),
      kind: 'graveyard-entry',
      name: `${card.name ?? 'Legacy Weapon'} (shuffle into library)`.slice(0, 200),
      selfReplacement: false,
      destination: 'libraryShuffle',
      legacyWeapon: true,
      replacement,
      diesInfo: { destination: 'libraryShuffle' },
    })
  }
  // Static rule exilesSelfAndGrantsExtraTurn.
  if (cardHasRule(card, 'exilesSelfAndGrantsExtraTurn') === true) {
    const replacement = { type: 'moveInstead', to: 'exile', sourceCardId: card.id }
    candidates.push({
      id: normalizeCandidateId(`gy:extra-turn:${card.id}`, seenIds),
      kind: 'graveyard-entry',
      name: `${card.name ?? 'Card'} (exile + extra turn)`.slice(0, 200),
      selfReplacement: false,
      destination: 'exile',
      nexusReplacement: true,
      extraTurn: true,
      replacement,
      diesInfo: { destination: 'exile' },
    })
  }
  return candidates
}

function hasDistinctReplacementSideEffect(candidate) {
  const rep = candidate?.replacement ?? {}
  const rb = candidate?.diesInfo?.replacedBy ?? {}
  return Boolean(
    rep.withCounters || rep.counters || rb.counters
    || rep.linkToSource === true || rb.linkToSource === true
    || rep.returnAtNextEndStep === true || rb.returnAtNextEndStep === true
    || rep.program || rb.hasProgram === true
    || rb.firestormPhoenix === true
    || candidate?.darknessCrystal === true || Number.isSafeInteger(rb.darknessCrystalSeatId)
    || candidate?.extraTurn === true || candidate?.nexusReplacement === true
    || rep.shuffleToLibrary === true,
  )
}

// Two graveyard/dies replacement candidates commute iff they send the card to the
// exact same destination and neither carries distinct side effects or metadata.
export function graveyardReplacementsCommute(first, second) {
  if (!first || !second) return true
  if (first.destination !== second.destination) return false
  if (hasDistinctReplacementSideEffect(first) || hasDistinctReplacementSideEffect(second)) return false
  return true
}

// Given collected candidates for `card` moving from `from`, return a pending
// CR 616.1 choice `{ chooserSeatId, cardId, cardName, options, candidates }`,
// or null on the fast path when fewer than 2 non-commuting candidates apply.
export function buildGraveyardReplacementChoice(seats, card, from, candidates, { seat } = {}) {
  if (!Array.isArray(candidates) || candidates.length < 2) return null
  // CR 616.1a: self-replacements must be applied before other replacements.
  const selfCandidates = candidates.filter((candidate) => candidate.selfReplacement === true)
  const pool = selfCandidates.length > 0 ? selfCandidates : candidates
  if (pool.length < 2) return null
  let needsChoice = false
  for (let i = 0; i < pool.length && !needsChoice; i += 1) {
    for (let j = i + 1; j < pool.length; j += 1) {
      if (!graveyardReplacementsCommute(pool[i], pool[j])) {
        needsChoice = true
        break
      }
    }
  }
  if (!needsChoice) return null
  // CR 616.1: controller for a permanent on the battlefield, owner otherwise.
  const rawChooserSeatId = from === 'battlefield'
    ? (seat?.id ?? seats.find((s) => (s.battlefieldCards ?? []).includes(card))?.id ?? card.ownerSeatId)
    : (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat?.id)
  const chooser = seats.find((candidate) => candidate.id === rawChooserSeatId && !candidate.isEliminated)
  if (!chooser) return null
  return {
    chooserSeatId: chooser.id,
    cardId: card.id,
    cardName: String(card.name ?? 'card').slice(0, 200),
    options: pool.slice(0, 100).map((candidate) => ({
      id: candidate.id,
      name: candidate.name,
    })),
    candidates: pool,
  }
}

export function graveyardMoveReplacementChoice(seats, turnState, card, from, options = {}) {
  const candidates = collectGraveyardEntryCandidates(seats, turnState, card, from, options)
  return buildGraveyardReplacementChoice(seats, card, from, candidates, options)
}

// CR 616.1: hold player-chosen graveyard/dies replacements across the move.
// Keyed by `turnState` (and `seats` as fallback when callers omit `turnState`).
const chosenGraveyardReplacements = new WeakMap()
const chosenGraveyardReplacementsBySeats = new WeakMap()

export function holdChosenGraveyardReplacements(turnState, map, seats = null) {
  if (!(map instanceof Map) || map.size === 0) return () => {}
  const prevTurn = turnState && typeof turnState === 'object' ? chosenGraveyardReplacements.get(turnState) : undefined
  const prevSeats = Array.isArray(seats) ? chosenGraveyardReplacementsBySeats.get(seats) : undefined
  if (turnState && typeof turnState === 'object') {
    const merged = prevTurn ? new Map([...prevTurn, ...map]) : new Map(map)
    chosenGraveyardReplacements.set(turnState, merged)
  }
  if (Array.isArray(seats)) {
    const merged = prevSeats ? new Map([...prevSeats, ...map]) : new Map(map)
    chosenGraveyardReplacementsBySeats.set(seats, merged)
  }
  return () => {
    if (turnState && typeof turnState === 'object') {
      if (prevTurn) chosenGraveyardReplacements.set(turnState, prevTurn)
      else chosenGraveyardReplacements.delete(turnState)
    }
    if (Array.isArray(seats)) {
      if (prevSeats) chosenGraveyardReplacementsBySeats.set(seats, prevSeats)
      else chosenGraveyardReplacementsBySeats.delete(seats)
    }
  }
}

export function getHeldChosenGraveyardReplacement(turnState, cardId, seats = null) {
  if (typeof cardId !== 'string') return undefined
  if (turnState && typeof turnState === 'object') {
    const map = chosenGraveyardReplacements.get(turnState)
    if (map?.has(cardId)) return map.get(cardId)
  }
  if (Array.isArray(seats)) {
    const map = chosenGraveyardReplacementsBySeats.get(seats)
    if (map?.has(cardId)) return map.get(cardId)
  }
  return undefined
}

// The applying replacement's modification ({ to, withCounters? }), or null.
export function graveyardReplacement(card, from, { seats, turnState, cause, allowBattlefield } = {}) {
  if (!Array.isArray(seats) || !card) return null
  const chosen = getHeldChosenGraveyardReplacement(turnState, card.id, seats)
  if (chosen !== undefined) {
    if (chosen?.replacement) return structuredClone(chosen.replacement)
    if (chosen?.destination && chosen.destination !== 'graveyard') return { type: 'moveInstead', to: chosen.destination }
    return null
  }
  const held = from === 'battlefield' && turnState ? heldReplacements.get(turnState) : undefined
  if (held?.has(card.id)) return structuredClone(held.get(card.id))
  for (const effect of graveyardEntryReplacements(card, seats, turnState, from)) {
    if (effect.condition?.discardedByOpponent === true && cause?.discardedByOpponent !== true) continue
    if (effect.operation?.to === 'battlefield' && allowBattlefield !== true) continue
    if (effect.condition?.enteringFrom !== undefined && effect.condition.enteringFrom !== from) continue
    const entering = effect.condition?.entering
    if (entering !== undefined) {
      const ownerSeat = seats.find((candidate) => candidate.id === card.ownerSeatId) ?? null
      const seat = from === 'battlefield'
        ? (seats.find((candidate) => (candidate.battlefieldCards ?? []).includes(card)) ?? ownerSeat)
        : ownerSeat
      const ctx = { seats, turnState: turnState ?? {}, bindings: {}, subject: null,
        stackObject: { controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId } }
      if (!matchesObject(ctx, card, seat, entering)) continue
    }
    const to = effect.operation?.to
    if (['exile', 'libraryShuffle', 'battlefield', 'libraryBottom', 'libraryTop'].includes(to)) {
      return {
        ...structuredClone(effect.operation),
        ...(effect.sourceCardId ? { sourceCardId: effect.sourceCardId } : {}),
        ...(Number.isSafeInteger(effect.sourceBattlefieldExits) ? { sourceExits: effect.sourceBattlefieldExits } : {}),
      }
    }
  }
  // P6.5A (Pulmonic Sliver): All Slivers have "If this permanent would be put into a graveyard, you may put it on top of its owner's library instead."
  if (from === 'battlefield' && card.p65aDeclinePulmonicSliver !== true
    && hasPulmonicSliverReplacement(seats, turnState, card, {
      cardHasRule,
      hasLostAllAbilities,
      deriveCharacteristics: deriveCardCharacteristics,
    })) {
    return { type: 'moveInstead', to: 'libraryTop' }
  }
  return null
}

// RV43S (614.12): permanents that leave the battlefield together, and a replacement's own source: where each would go is read while
// all of them are still there. Without a battlefield replacement nothing is held.
const heldReplacements = new WeakMap()
export function holdGraveyardReplacements(seats, turnState, cards) {
  if (!turnState || !Array.isArray(seats) || !cards.length || heldReplacements.has(turnState)
    || !getBattlefieldReplacementEffects(seats).some((effect) => effect.eventType === 'graveyard-entry')) return () => {}
  const held = new Map(cards.map((card) => [card.id, graveyardReplacement(card, 'battlefield', { seats, turnState })]))
  heldReplacements.set(turnState, held)
  return () => heldReplacements.delete(turnState)
}

// Put a card where a graveyard replacement sent it: its owner's (`seat`'s)
// exile, or shuffled into that library.
function placeInstead(seat, card, destination) {
  if (destination === 'exile') {
    seat.exileCards ??= []
    seat.exileCards.push(card)
    seat.exileCount = seat.exileCards.length
    return
  }
  seat.mainDeck ??= []
  // A12: "put on the bottom of that player's library" (the bottom is the start of the deck array).
  if (destination === 'libraryBottom') {
    seat.mainDeck.unshift(card)
    seat.deckCount = seat.mainDeck.length
    return
  }
  if (destination === 'libraryTop') {
    seat.mainDeck.push(card)
    seat.deckCount = seat.mainDeck.length
    return
  }
  seat.mainDeck.push(card)
  shuffleLibrary(seat)
}

// Shuffle a seat's library (MV1: "shuffle it into its owner's library instead").
export function shuffleLibrary(seat) {
  seat.mainDeck ??= []
  for (let index = seat.mainDeck.length - 1; index > 0; index -= 1) {
    const swap = randomInt(index + 1)
    ;[seat.mainDeck[index], seat.mainDeck[swap]] = [seat.mainDeck[swap], seat.mainDeck[index]]
  }
  seat.deckCount = seat.mainDeck.length
}

// Put `cards` into `seat`'s graveyard (the caller chose whose: the owner's,
// 404.2), in order, the last one on top, coming from the zone `from`. A card
// a replacement sends elsewhere goes to that seat's exile or library instead.
// Returns the destination of each card, in order: { card, destination, seat }.
// MV2: with `allowBattlefield`, a card a replacement puts onto the battlefield
// is not placed: the caller puts it there ({ destination: 'battlefield', withCounters }).
export function putCardsIntoGraveyard(seat, cards, { from, seats, turnState, cause, allowBattlefield, skipTurnHistory } = {}) {
  if (!GRAVEYARD_ORIGINS.has(from)) throw new Error(`putCardsIntoGraveyard: unknown origin ${from}`)
  seat.graveyardCards ??= []
  const placed = []
  for (const card of cards) {
    // RV43: a permission to play it from the zone it left was about that object (400.7).
    delete card.landImpulsePermission
    if (from === 'exile') clearExileState(card)
    const replacement = graveyardReplacement(card, from, { seats, turnState, cause, allowBattlefield })
    const destination = replacement?.to ?? 'graveyard'
    // CR 712.21 / 712.21d: a melded permanent leaving the battlefield separates into
    // both physical cards in the destination zone (one replacement applies to both).
    const cardsToPlace = unmeldCards(card) ?? [card]
    if (destination === 'graveyard') {
      for (const entryCard of cardsToPlace) {
        bumpGraveyardGen(entryCard)
        seat.graveyardCards.push(entryCard)
        if (turnState && entryCard.isToken !== true) {
          recordPutIntoGraveyardThisCombat(turnState, entryCard.id)
        }
        if (turnState && !skipTurnHistory && Object.isExtensible(turnState) && entryCard.isToken !== true) {
          const current = turnState.turnHistory?.turnNumber === turnState.turnNumber && Array.isArray(turnState.turnHistory?.entries)
            ? turnState.turnHistory.entries : []
          const entry = {
            event: 'putIntoGraveyard', seatId: seat.id, cardId: String(entryCard.id ?? '').slice(0, 64),
            name: String(entryCard.name ?? '').slice(0, 200), typeLine: String(entryCard.type_line ?? '').slice(0, 300),
            colors: (entryCard.colors ?? []).map((c) => String(c).toUpperCase()).filter((c) => /^[WUBRG]$/.test(c)),
            isToken: false, ...(Number.isSafeInteger(entryCard.ownerSeatId) ? { ownerSeatId: entryCard.ownerSeatId } : {}),
            ...(Number.isSafeInteger(entryCard.cmc) ? { manaValue: entryCard.cmc } : {}),
          }
          Object.defineProperty(entry, 'from', { value: from, enumerable: false, configurable: true })
          turnState.turnHistory = { turnNumber: turnState.turnNumber, entries: [...current, entry].slice(0, 1000) }
        }
      }
    }
    else if (destination !== 'battlefield') {
      for (const entryCard of cardsToPlace) {
        if (destination === 'exile') {
          if (entryCard.damageMarked) entryCard.damageMarked = 0
          if (entryCard.deathtouchDamageMarked) entryCard.deathtouchDamageMarked = false
          bumpExileGen(entryCard)
        }
        placeInstead(seat, entryCard, destination)
        if (destination === 'exile' && replacement?.withCounters && entryCard.isToken !== true) {
          const counterType = replacement.withCounters.type ?? replacement.withCounters.counterType
          const amount = replacement.withCounters.amount ?? 1
          if (typeof counterType === 'string' && Number.isSafeInteger(amount) && amount > 0) {
            adjustPermanentCounter(entryCard, counterType, amount)
          }
        }
        if (destination === 'exile' && replacement?.returnAtNextEndStep === true) {
          registerBattlefieldGraveyardExileReturn(turnState, entryCard, seat.id, replacement.sourceCardId)
        }
        if (destination === 'exile' && replacement?.linkToSource === true && typeof replacement.sourceCardId === 'string' && entryCard.isToken !== true) {
          entryCard.exiledWithCardId = replacement.sourceCardId
          if (Number.isSafeInteger(replacement.sourceExits)) entryCard.exiledWithSourceExits = replacement.sourceExits
        }
      }
    }
    placed.push({ card, destination, seat, ...(replacement?.withCounters ? { withCounters: replacement.withCounters } : {}) })
  }
  seat.graveyardCount = seat.graveyardCards.length
  return placed
}

// One card; returns its { card, destination, seat }.
export function putCardIntoGraveyard(seat, card, options = {}) {
  return putCardsIntoGraveyard(seat, [card], options)[0]
}

// A card taken out of a graveyard for a move that didn't happen (it couldn't
// enter the battlefield) goes back where it was: no zone change, so no
// replacement applies.
export function returnCardToGraveyardUnmoved(seat, card) {
  seat.graveyardCards ??= []
  seat.graveyardCards.push(card)
  seat.graveyardCount = seat.graveyardCards.length
}
