import { isPermanentActiveFaceUp } from '../../faces/face-down-identity.mjs'
import { isExiledWithEarlierObject } from '../exile-and-escape-helpers.mjs'

// Library Search Locks, Graveyard Order/Grants, Linked Exile, Draw/Cycling Replacements & Discard Provenance.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` stays browser-bundle safe.

export const SEARCH_EXEMPTION_SYMBOL = Symbol.for('p63eSearchExemptionsThisTurn')
const SURVEILLED_CARDS_KEY = Symbol.for('mtg.p64e.surveilledCardsThisTurn')
const FORAGED_THIS_TURN_KEY = Symbol.for('mtg.p64e.foragedThisTurn')

function ensureTurnBucket(turnState, key, init) {
  if (!turnState || !Object.isExtensible(turnState)) return null
  const existing = turnState[key]
  if (existing && existing.turnNumber === turnState.turnNumber) return existing
  const fresh = { turnNumber: turnState.turnNumber, ...init() }
  turnState[key] = fresh
  return fresh
}

// ---------------------------------------------------------------------------
// 1. Leonin Arbiter paid search exemption (CR 116.2e) & Opposition Agent
// ---------------------------------------------------------------------------

export function recordSearchExemptionPaid(turnState, seatId, sourceCardId) {
  if (!turnState || !Object.isExtensible(turnState) || !Number.isSafeInteger(seatId) || typeof sourceCardId !== 'string') return
  const cur = turnState[SEARCH_EXEMPTION_SYMBOL]?.turnNumber === turnState.turnNumber
    ? turnState[SEARCH_EXEMPTION_SYMBOL]
    : (turnState[SEARCH_EXEMPTION_SYMBOL] = { turnNumber: turnState.turnNumber, bySeat: {} })
  const set = (cur.bySeat[seatId] ??= [])
  if (!set.includes(sourceCardId)) set.push(sourceCardId)
}

export function unpaidSearchLockArbiters(seats, turnState, seatId, cardHasRuleFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(seatId)) return []
  const cur = turnState?.[SEARCH_EXEMPTION_SYMBOL]
  const paid = cur && cur.turnNumber === turnState?.turnNumber ? (cur.bySeat[seatId] ?? []) : []
  return seats.flatMap((controller) => (controller.battlefieldCards ?? [])
    .filter((card) => cardHasRuleFn(card, 'cantSearchLibrariesWithPaidExemption', seats, turnState) === true
      && !paid.includes(card.id))
    .map((card) => ({ card, seat: controller })))
}

export function findOpponentSearchController(seats, turnState, searchingSeatId, cardHasRuleFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(searchingSeatId)) return null
  for (const seat of seats) {
    if (seat.id === searchingSeatId || seat.isEliminated) continue
    const source = (seat.battlefieldCards ?? []).find((card) =>
      cardHasRuleFn(card, 'controlOpponentSearch', seats, turnState) === true)
    if (source) return { controllerSeat: seat, sourceCard: source }
  }
  return null
}

// ---------------------------------------------------------------------------
// 2. Graveyard order above & Volrath's Shapeshifter (Layer 1)
// ---------------------------------------------------------------------------

export function getCardsAboveInGraveyard(seats, cardId) {
  if (!Array.isArray(seats) || typeof cardId !== 'string') return null
  for (const seat of seats) {
    const gy = seat.graveyardCards ?? []
    const idx = gy.findIndex((card) => card.id === cardId)
    if (idx !== -1) {
      return { seat, index: idx, above: gy.slice(idx + 1), directlyAbove: gy[idx + 1] ?? null }
    }
  }
  return null
}

export function getTopGraveyardCreatureForShapeshifter(card, seats, fallbackControllerSeatId = null) {
  if (!card || !Array.isArray(seats)) return null
  const controller = seats.find((seat) => (seat.battlefieldCards ?? []).some((perm) => perm.id === card.id))
    ?? (Number.isSafeInteger(fallbackControllerSeatId) ? seats.find((seat) => seat.id === fallbackControllerSeatId) : null)
  if (!controller) return null
  const gy = controller.graveyardCards ?? []
  if (gy.length === 0) return null
  const top = gy[gy.length - 1]
  if (!top || !/\bCreature\b/i.test((top.type_line ?? '').split('//', 1)[0])) return null
  return top
}

// ---------------------------------------------------------------------------
// 3. Surveil & Forage turn watchers
// ---------------------------------------------------------------------------

export function recordSurveilledCards(turnState, seatId, cardIds = []) {
  if (!Number.isSafeInteger(seatId)) return
  const bucket = ensureTurnBucket(turnState, SURVEILLED_CARDS_KEY, () => ({ seats: [], bySeat: {} }))
  if (!bucket) return
  if (!bucket.seats.includes(seatId)) bucket.seats = [...bucket.seats, seatId]
  const prev = bucket.bySeat[seatId] ?? []
  const merged = [...new Set([...prev, ...(cardIds ?? []).filter((id) => typeof id === 'string')])].slice(-200)
  bucket.bySeat = { ...bucket.bySeat, [seatId]: merged }
}

export function didSeatSurveilThisTurn(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  const bucket = turnState[SURVEILLED_CARDS_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  return bucket.seats.includes(seatId)
}

export function wasCardSurveilledBySeatThisTurn(turnState, seatId, cardId) {
  if (!turnState || !Number.isSafeInteger(seatId) || typeof cardId !== 'string') return false
  const bucket = turnState[SURVEILLED_CARDS_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  return (bucket.bySeat?.[seatId] ?? []).includes(cardId)
}

export function recordForageThisTurn(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return
  const bucket = ensureTurnBucket(turnState, FORAGED_THIS_TURN_KEY, () => ({ bySeat: {} }))
  if (!bucket) return
  bucket.bySeat = { ...bucket.bySeat, [seatId]: (bucket.bySeat[seatId] ?? 0) + 1 }
}

// ---------------------------------------------------------------------------
// 4. Library search top-N limit (Aven Mindcensor) & mill multiplier (Bruvac)
// ---------------------------------------------------------------------------

export function getOpponentSearchTopCardsLimit(seats, turnState, searcherSeatId, getRuleDefFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(searcherSeatId) || typeof getRuleDefFn !== 'function') return null
  let minLimit = null
  for (const seat of seats) {
    if (seat.isEliminated || seat.id === searcherSeatId) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (!isPermanentActiveFaceUp(perm)) continue
      const ruleDef = getRuleDefFn(perm)
      const limit = ruleDef?.opponentSearchTopCardsLimit
      if (Number.isSafeInteger(limit) && limit >= 1 && !hasLostFn?.(perm, seats, turnState)) {
        minLimit = minLimit === null ? limit : Math.min(minLimit, limit)
      }
    }
  }
  return minLimit
}

export function getOpponentMillMultiplier(seats, turnState, millingSeatId, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(millingSeatId) || typeof cardHasRuleFn !== 'function') return 1
  let doublers = 0
  for (const seat of seats) {
    if (seat.isEliminated || seat.id === millingSeatId) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (cardHasRuleFn(perm, 'opponentMillDouble', seats, turnState) === true
        && !hasLostFn?.(perm, seats, turnState)) {
        doublers += 1
      }
    }
  }
  return doublers > 0 ? Math.min(1024, 2 ** Math.min(doublers, 10)) : 1
}

// ---------------------------------------------------------------------------
// 5. Graveyard & linked exile permissions (Pardic Firecat, Share the Spoils,
//    Shaman's Trance, Eye of Duskmantle, Myr Welder)
// ---------------------------------------------------------------------------

export function matchesGraveyardNameAlias(card, expectedName, resolvingSpellName, getRuleDefFn) {
  if (!card || typeof expectedName !== 'string' || typeof resolvingSpellName !== 'string') return false
  if (typeof getRuleDefFn !== 'function') return false
  const alias = getRuleDefFn(card)?.graveyardNameAliasForSpell
  if (!alias || typeof alias !== 'object') return false
  const norm = (s) => String(s ?? '').trim().toLocaleLowerCase('en')
  return norm(alias.forSpellName) === norm(resolvingSpellName)
    && norm(alias.asName) === norm(expectedName)
}

export function findShareTheSpoilsGrants(seats, turnState, card, actorSeatId, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !turnState || !card || turnState.activeSeatId !== actorSeatId) return []
  if (typeof cardHasRuleFn !== 'function') return []
  const grants = []
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (card.exiledWithCardId !== perm.id) continue
      if (isExiledWithEarlierObject(card, perm.id, perm.battlefieldExits ?? 0)) continue
      if (cardHasRuleFn(perm, 'shareTheSpoilsExilePlay', seats, turnState) === true
        && !hasLostFn?.(perm, seats, turnState)) {
        grants.push({
          controllerSeatId: actorSeatId,
          sourceCardId: perm.id,
          sourceExits: perm.battlefieldExits ?? 0,
          allowLandPlay: true,
          anyColorMana: true,
          shareTheSpoilsSourceId: perm.id,
        })
      }
    }
  }
  return grants
}

export function hasShamansTrancePermission(turnState, actorSeatId) {
  return Boolean((turnState?.playerEffects ?? []).some((e) => e.kind === 'shamansTrancePlayOtherGraveyards'
    && e.seatId === actorSeatId && e.turnNumber === turnState.turnNumber))
}

export function isBlockedFromOwnGraveyardByShamansTrance(turnState, actorSeatId) {
  return Boolean((turnState?.playerEffects ?? []).some((e) => e.kind === 'shamansTranceBlockOwnGraveyard'
    && e.seatId === actorSeatId && e.turnNumber === turnState.turnNumber))
}

export function findEyeOfDuskmantleGrant(seats, turnState, card, actorSeatId, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !turnState || !card || typeof cardHasRuleFn !== 'function') return null
  if (!wasCardSurveilledBySeatThisTurn(turnState, actorSeatId, card.id)) return null
  const actorSeat = seats.find((s) => s.id === actorSeatId && !s.isEliminated)
  if (!actorSeat || !(actorSeat.graveyardCards ?? []).some((c) => c.id === card.id)) return null
  for (const perm of actorSeat.battlefieldCards ?? []) {
    if (cardHasRuleFn(perm, 'playSurveilledFromGraveyardForLife', seats, turnState) === true
      && !hasLostFn?.(perm, seats, turnState)) {
      return {
        controllerSeatId: actorSeatId,
        sourceCardId: perm.id,
        sourceExits: perm.battlefieldExits ?? 0,
        allowLandPlay: true,
        free: true,
        payLifeEqualToManaValue: true,
        unlimited: true,
      }
    }
  }
  return null
}

export function getLinkedExiledActivatedAbilities(card, seats, getCardRuleDefinitionFn) {
  if (!card || !Array.isArray(seats) || typeof getCardRuleDefinitionFn !== 'function') return []
  const out = []
  const exits = card.battlefieldExits ?? 0
  for (const seat of seats) {
    for (const exiled of seat.exileCards ?? []) {
      if (exiled.exiledWithCardId !== card.id) continue
      if (isExiledWithEarlierObject(exiled, card.id, exits)) continue
      const def = getCardRuleDefinitionFn(exiled)
      const acts = def?.activatedAbilities ?? []
      if (acts.length > 0) {
        out.push(...structuredClone(acts))
      }
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// 6. Fasting & Unpredictable Cyclone draw/cycling replacements
// ---------------------------------------------------------------------------

export function findOptionalSkipDrawStepSources(seats, turnState, activeSeatId, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(activeSeatId) || typeof cardHasRuleFn !== 'function') return []
  const seat = seats.find((s) => s.id === activeSeatId && !s.isEliminated)
  if (!seat) return []
  const out = []
  for (const perm of seat.battlefieldCards ?? []) {
    if (cardHasRuleFn(perm, 'optionalSkipDrawStepGainTwoLife', seats, turnState) === true
      && !hasLostFn?.(perm, seats, turnState)) {
      out.push(perm)
    }
  }
  return out
}

export function hasUnpredictableCycloneReplacement(seats, turnState, cyclerSeatId, cycledCardId, cycledCardTypeLine, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(cyclerSeatId) || typeof cardHasRuleFn !== 'function') return null
  if (/\bLand\b/i.test(String(cycledCardTypeLine ?? ''))) return null
  const seat = seats.find((s) => s.id === cyclerSeatId && !s.isEliminated)
  if (!seat) return null
  for (const perm of seat.battlefieldCards ?? []) {
    if (perm.id === cycledCardId) continue
    if (cardHasRuleFn(perm, 'cyclingDrawReplacementExileCast', seats, turnState) === true
      && !hasLostFn?.(perm, seats, turnState)) {
      return perm
    }
  }
  return null
}

export function sharesCardType(typeLineA, typeLineB) {
  const CARD_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']
  const frontA = String(typeLineA ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  const frontB = String(typeLineB ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  return CARD_TYPES.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(frontA) && new RegExp(`\\b${t}\\b`, 'i').test(frontB))
}

// ---------------------------------------------------------------------------
// 7. Non-intrusive scoped tag for discard event source controller (Psychic Purge)
//    — survives event shallow-copying in withObjectExits without leaking across games.
// ---------------------------------------------------------------------------

const DISCARD_CONTROLLER_BY_EVENT = new WeakMap()
const DISCARD_CONTROLLER_TURN_SYM = Symbol.for('p64eDiscardControllerByCardId')
let activeDiscardLookupTurnState = null

function ensureDiscardTurnMap(turnState) {
  if (!turnState || typeof turnState !== 'object' || !Object.isExtensible(turnState)) return null
  const turn = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 0
  let bucket = turnState[DISCARD_CONTROLLER_TURN_SYM]
  if (!bucket || bucket.turnNumber !== turn) {
    bucket = { turnNumber: turn, byCardId: Object.create(null) }
    Object.defineProperty(turnState, DISCARD_CONTROLLER_TURN_SYM, {
      value: bucket,
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  return bucket.byCardId
}

export function tagDiscardEventSourceController(event, controllerSeatId, turnState = null) {
  if (event && typeof event === 'object' && typeof event.cardId === 'string' && Number.isSafeInteger(controllerSeatId)) {
    DISCARD_CONTROLLER_BY_EVENT.set(event, controllerSeatId)
    const map = ensureDiscardTurnMap(turnState ?? activeDiscardLookupTurnState)
    if (map) map[event.cardId] = controllerSeatId
  }
  return event
}

export function syncDiscardEventControllers(turnState, events) {
  if (!turnState || !Array.isArray(events)) return
  for (const event of events) {
    if (!event || typeof event !== 'object' || event.type !== 'card-discarded' || typeof event.cardId !== 'string') continue
    const controllerSeatId = DISCARD_CONTROLLER_BY_EVENT.get(event)
    if (Number.isSafeInteger(controllerSeatId)) {
      const map = ensureDiscardTurnMap(turnState)
      if (map) map[event.cardId] = controllerSeatId
    }
  }
}

export function withDiscardLookupTurnState(turnState, fn) {
  const prev = activeDiscardLookupTurnState
  activeDiscardLookupTurnState = turnState ?? prev
  try {
    return fn()
  } finally {
    activeDiscardLookupTurnState = prev
  }
}

export function getDiscardEventSourceController(event, turnState = null) {
  if (event?.type !== 'card-discarded' || typeof event.cardId !== 'string') return undefined
  const direct = DISCARD_CONTROLLER_BY_EVENT.get(event)
  if (Number.isSafeInteger(direct)) return direct
  const state = turnState ?? activeDiscardLookupTurnState
  const turn = Number.isSafeInteger(state?.turnNumber) ? state.turnNumber : 0
  const bucket = state?.[DISCARD_CONTROLLER_TURN_SYM]
  return bucket?.turnNumber === turn ? bucket.byCardId?.[event.cardId] : undefined
}
