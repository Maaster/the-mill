import { isExiledWithEarlierObject } from '../exile-and-escape-helpers.mjs'
import { NONCREATURE_SUBTYPES } from '../object-characteristics.mjs'
import { getCounterAmount } from '../../rules-state/rules-counters.mjs'

// Linked Exile, Graveyard/Other-Zone Statics, Targeting &
// Zone Manipulations helpers.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs`
// remains 100% browser-bundle safe.
// All per-turn tracking uses enumerable `Symbol.for(...)` keys on `turnState`
// so JSON snapshots stay clean and `{ ...turnState }` step changes preserve them.


function isExiledWithSource(ex, sourceCard) {
  return Boolean(ex && sourceCard && ex.exiledWithCardId === sourceCard.id
    && !isExiledWithEarlierObject(ex, sourceCard.id, sourceCard.battlefieldExits ?? 0))
}

const P65E_QUICKSILVER_GRANTS = Symbol.for('mtg.p65e.quicksilverGrants')
const P65E_ABEYANCE_LOCKS = Symbol.for('mtg.p65e.abeyanceLocks')
const P65E_FIGHT_OR_FLIGHT = Symbol.for('mtg.p65e.fightOrFlight')
const P65E_STAND_OR_FALL = Symbol.for('mtg.p65e.standOrFall')
const P65E_SOULFIRE_HAND = Symbol.for('mtg.p65e.soulfireHand')
const FIRST_SPELL_TYPE_CASTS = Symbol.for('mtg.turn.firstSpellTypeCasts')
const P65E_DIMENSIONAL_BREACH = Symbol.for('mtg.p65e.dimensionalBreach')

function ensureTurnBucket(turnState, key, init) {
  if (!turnState || !Object.isExtensible(turnState)) return null
  const existing = turnState[key]
  if (existing && existing.turnNumber === turnState.turnNumber) return existing
  const fresh = { turnNumber: turnState.turnNumber, ...init() }
  turnState[key] = fresh
  return fresh
}

function typeHead(card) {
  return String(card?.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
}

function typeSubtypes(typeLine) {
  const parts = String(typeLine ?? '').split(/\s+[—-]\s+/, 2)
  if (parts.length < 2) return []
  return parts[1].trim().split(/\s+/).filter(Boolean)
}

function parseNumericStat(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value.trim())
  return 0
}

function findBattlefieldCardLocal(seats, cardId) {
  if (typeof cardId !== 'string') return null
  for (const seat of seats ?? []) {
    const found = (seat.battlefieldCards ?? []).find((c) => c.id === cardId)
    if (found) return { seat, card: found }
  }
  return null
}

// ============================================================================
// 1. Quicksilver Elemental (#61): EOT copied activated abilities + blue mana as any color
// ============================================================================
export function recordQuicksilverAbilities(turnState, recipientCard, abilities) {
  if (!turnState || !recipientCard || !Array.isArray(abilities) || abilities.length === 0) return
  const bucket = ensureTurnBucket(turnState, P65E_QUICKSILVER_GRANTS, () => ({ entries: [] }))
  if (!bucket) return
  bucket.entries = [
    ...bucket.entries,
    {
      cardId: recipientCard.id,
      exits: recipientCard.battlefieldExits ?? 0,
      abilities: abilities.map((ab) => structuredClone(ab)),
    },
  ]
}

export function getQuicksilverAbilities(turnState, card) {
  if (!turnState || !card) return []
  const bucket = turnState[P65E_QUICKSILVER_GRANTS]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return []
  const exits = card.battlefieldExits ?? 0
  return bucket.entries
    .filter((entry) => entry.cardId === card.id && entry.exits === exits)
    .flatMap((entry) => entry.abilities.map((ab) => structuredClone(ab)))
}

export function hasSpendBlueAsAnyColorForOwnAbilities(card, seats, turnState, cardHasRuleFn, hasLostFn) {
  if (!card || typeof cardHasRuleFn !== 'function') return false
  if (hasLostFn?.(card, seats, turnState)) return false
  return cardHasRuleFn(card, 'spendBlueAsAnyColorForOwnAbilities', seats, turnState) === true
}

// ============================================================================
// 2. Abeyance (#49): target player can't cast instants/sorceries or activate non-mana abilities EOT
// ============================================================================
export function recordAbeyanceLock(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return
  const bucket = ensureTurnBucket(turnState, P65E_ABEYANCE_LOCKS, () => ({ seatIds: [] }))
  if (!bucket) return
  if (!bucket.seatIds.includes(seatId)) {
    bucket.seatIds = [...bucket.seatIds, seatId]
  }
}

export function isAbeyanceLocked(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  const bucket = turnState[P65E_ABEYANCE_LOCKS]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  return bucket.seatIds.includes(seatId)
}

// ============================================================================
// 3. Fight or Flight (#71) & Stand or Fall (#78): Pile-based attack / block restrictions
// ============================================================================
export function recordFightOrFlightAllowedAttackers(turnState, seatId, allowedCardIds) {
  if (!Number.isSafeInteger(seatId) || !Array.isArray(allowedCardIds)) return
  const bucket = ensureTurnBucket(turnState, P65E_FIGHT_OR_FLIGHT, () => ({ bySeat: {} }))
  if (!bucket) return
  const prev = bucket.bySeat[seatId]
  const nextSet = new Set(allowedCardIds)
  // Multiple Fight or Flight effects intersect allowed sets.
  const combined = Array.isArray(prev) ? prev.filter((id) => nextSet.has(id)) : [...nextSet]
  bucket.bySeat = { ...bucket.bySeat, [seatId]: combined }
}

export function isBlockedByFightOrFlight(turnState, seatId, cardId) {
  if (!turnState || !Number.isSafeInteger(seatId) || typeof cardId !== 'string') return false
  const bucket = turnState[P65E_FIGHT_OR_FLIGHT]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  const allowed = bucket.bySeat?.[seatId]
  if (!Array.isArray(allowed)) return false
  return !allowed.includes(cardId)
}

export function recordStandOrFallAllowedBlockers(turnState, seatId, allowedCardIds) {
  if (!Number.isSafeInteger(seatId) || !Array.isArray(allowedCardIds)) return
  const bucket = ensureTurnBucket(turnState, P65E_STAND_OR_FALL, () => ({ bySeat: {} }))
  if (!bucket) return
  const prev = bucket.bySeat[seatId]
  const nextSet = new Set(allowedCardIds)
  const combined = Array.isArray(prev) ? prev.filter((id) => nextSet.has(id)) : [...nextSet]
  bucket.bySeat = { ...bucket.bySeat, [seatId]: combined }
}

export function isBlockedByStandOrFall(turnState, seatId, cardId) {
  if (!turnState || !Number.isSafeInteger(seatId) || typeof cardId !== 'string') return false
  const bucket = turnState[P65E_STAND_OR_FALL]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  const allowed = bucket.bySeat?.[seatId]
  if (!Array.isArray(allowed)) return false
  return !allowed.includes(cardId)
}

// ============================================================================
// 4. Camouflage (#67): Replace declare blockers with random pile assignment
// ============================================================================
export function activateCamouflageThisTurn(turnState) {
  if (!turnState || !Object.isExtensible(turnState)) return
  turnState.camouflageActiveThisTurn = true
  turnState.camouflageSubmittedDefenderSeatIds = []
}

export function isCamouflageActiveThisTurn(turnState) {
  if (!turnState) return false
  return turnState.camouflageActiveThisTurn === true && turnState.blockersFinalized !== true
}

export function getCamouflagePendingDefenderSeatIds(turnState) {
  if (!isCamouflageActiveThisTurn(turnState) || turnState.step !== 'declareBlockers') return []
  const submitted = new Set(Array.isArray(turnState.camouflageSubmittedDefenderSeatIds)
    ? turnState.camouflageSubmittedDefenderSeatIds
    : [])
  return [...new Set(
    (turnState.attackers ?? [])
      .map((attack) => attack?.defenderSeatId)
      .filter((seatId) => Number.isSafeInteger(seatId) && !submitted.has(seatId)),
  )]
}

export function markCamouflageDefenderSubmitted(turnState, defenderSeatId) {
  if (!turnState || !Number.isSafeInteger(defenderSeatId)) return
  const prev = Array.isArray(turnState.camouflageSubmittedDefenderSeatIds)
    ? turnState.camouflageSubmittedDefenderSeatIds
    : []
  if (!prev.includes(defenderSeatId)) {
    turnState.camouflageSubmittedDefenderSeatIds = [...prev, defenderSeatId]
  }
}

export function clearCamouflageThisTurn(turnState) {
  if (!turnState) return
  delete turnState.camouflageActiveThisTurn
  delete turnState.camouflageSubmittedDefenderSeatIds
}

export function markCamouflageResolvedThisTurn(turnState) {
  clearCamouflageThisTurn(turnState)
}

// ============================================================================
// 5. Soulfire Grand Master (#30): Next instant/sorcery cast from hand returns to hand on resolve
// ============================================================================
export function grantSoulfireNextSpellToHand(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return
  const bucket = ensureTurnBucket(turnState, P65E_SOULFIRE_HAND, () => ({ bySeat: {} }))
  if (!bucket) return
  bucket.bySeat = { ...bucket.bySeat, [seatId]: (bucket.bySeat[seatId] ?? 0) + 1 }
}

export function consumeSoulfireNextSpellToHand(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  const bucket = turnState[P65E_SOULFIRE_HAND]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  const remaining = bucket.bySeat?.[seatId] ?? 0
  if (remaining <= 0) return false
  bucket.bySeat = { ...bucket.bySeat, [seatId]: remaining - 1 }
  return true
}

export function hasSoulfireInstantSorceryLifelink(seats, turnState, controllerSeatId, cardHasRuleFn, hasLostFn) {
  if (!Number.isSafeInteger(controllerSeatId) || typeof cardHasRuleFn !== 'function') return false
  const seat = (seats ?? []).find((s) => s.id === controllerSeatId && !s.isEliminated)
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((perm) =>
    perm.isPhasedOut !== true
    && cardHasRuleFn(perm, 'instantAndSorcerySpellsHaveLifelink', seats, turnState) === true
    && !hasLostFn?.(perm, seats, turnState))
}

// ============================================================================
// 6. Per-turn first Instant, first Sorcery, or first other Otter spell cast tracker
// ============================================================================
export function recordAndCheckFirstSpellTypeCast(turnState, seatId, spellCard, sourceCardId) {
  if (!turnState || !Number.isSafeInteger(seatId) || !spellCard) return { matched: false }
  const bucket = ensureTurnBucket(turnState, FIRST_SPELL_TYPE_CASTS, () => ({ bySeat: {}, seenStackIds: [] }))
  if (!bucket) return { matched: false }
  const tl = String(spellCard.type_line ?? '')
  const isInstant = /\bInstant\b/i.test(tl)
  const isSorcery = /\bSorcery\b/i.test(tl)
  const isOtter = /\bOtter\b/i.test(tl)
  const entry = bucket.bySeat[seatId] ?? { instant: 0, sorcery: 0, otter: 0, otterIds: [] }
  const firstInstant = isInstant && entry.instant === 0
  const firstSorcery = isSorcery && entry.sorcery === 0
  const isOtherOtter = isOtter && spellCard.id !== sourceCardId
  const firstOtherOtter = isOtherOtter && entry.otter === 0
  return { matched: firstInstant || firstSorcery || firstOtherOtter, isInstant, isSorcery, isOtter }
}

export function noteFirstSpellTypeCastThisTurn(turnState, seatId, spellCard, stackObjectId) {
  if (!turnState || !Number.isSafeInteger(seatId) || !spellCard) return { firstInstant: false, firstSorcery: false, firstOtter: false }
  const bucket = ensureTurnBucket(turnState, FIRST_SPELL_TYPE_CASTS, () => ({ bySeat: {}, byStack: {} }))
  if (!bucket) return { firstInstant: false, firstSorcery: false, firstOtter: false }
  if (typeof stackObjectId === 'string' && bucket.byStack[stackObjectId]) {
    return bucket.byStack[stackObjectId]
  }
  const tl = String(spellCard.type_line ?? '')
  const isInstant = /\bInstant\b/i.test(tl)
  const isSorcery = /\bSorcery\b/i.test(tl)
  const isOtter = /\bOtter\b/i.test(tl)
  const prev = bucket.bySeat[seatId] ?? { instant: 0, sorcery: 0, otter: 0 }
  const result = {
    firstInstant: isInstant && prev.instant === 0,
    firstSorcery: isSorcery && prev.sorcery === 0,
    firstOtter: isOtter && prev.otter === 0,
  }
  bucket.bySeat = {
    ...bucket.bySeat,
    [seatId]: {
      instant: prev.instant + (isInstant ? 1 : 0),
      sorcery: prev.sorcery + (isSorcery ? 1 : 0),
      otter: prev.otter + (isOtter ? 1 : 0),
    },
  }
  if (typeof stackObjectId === 'string') {
    bucket.byStack = { ...bucket.byStack, [stackObjectId]: result }
  }
  return result
}

export function getFirstSpellTypeCastFlags(turnState, stackObjectId) {
  if (!turnState || typeof stackObjectId !== 'string') return null
  const bucket = turnState[FIRST_SPELL_TYPE_CASTS]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return null
  return bucket.byStack?.[stackObjectId] ?? null
}

// ============================================================================
// 7. Dimensional Breach (#68): Global linked-exile upkeep return tracker
// ============================================================================
export function registerDimensionalBreachPool(turnState, exiledCardIds, sourceCardName = 'Dimensional Breach') {
  if (!turnState || !Object.isExtensible(turnState) || !Array.isArray(exiledCardIds) || exiledCardIds.length === 0) return
  const prev = Array.isArray(turnState[P65E_DIMENSIONAL_BREACH]) ? turnState[P65E_DIMENSIONAL_BREACH] : []
  turnState[P65E_DIMENSIONAL_BREACH] = [
    ...prev,
    {
      id: `db-${prev.length + 1}-${turnState.turnNumber ?? 1}`,
      sourceCardName,
      cardIds: [...exiledCardIds],
    },
  ]
}

export function getActiveDimensionalBreachPools(seats, turnState) {
  const pools = turnState?.[P65E_DIMENSIONAL_BREACH]
  if (!Array.isArray(pools) || pools.length === 0) return []
  const exiledSet = new Set()
  for (const seat of seats ?? []) {
    for (const card of seat.exileCards ?? []) {
      exiledSet.add(card.id)
    }
  }
  return pools.filter((pool) => pool.cardIds.some((id) => exiledSet.has(id)))
}

export function getDimensionalBreachPoolById(turnState, poolId) {
  const pools = turnState?.[P65E_DIMENSIONAL_BREACH]
  if (!Array.isArray(pools)) return null
  return pools.find((p) => p.id === poolId) ?? null
}

// ============================================================================
// 8. Immortal Obligation (#18): Duty counter goad + cant attack/block obligor
// ============================================================================
export function getImmortalObligationSeatId(card) {
  if (!card || !Number.isSafeInteger(card.p65eImmortalObligationSeatId)) return null
  if (getCounterAmount(card, 'duty') <= 0) return null
  return card.p65eImmortalObligationSeatId
}

// ============================================================================
// 9. Static battlefield queries (O(1) / fast-path guarded)
// ============================================================================
export function hasCamelDesertDamagePrevention(seats, turnState, targetCard, sourceCard, sourceCharacteristics, deps) {
  if (!targetCard || !sourceCard || !turnState) return false
  const sourceType = String(sourceCharacteristics?.typeLine ?? sourceCard.type_line ?? '')
  if (!/\bDesert\b/i.test(sourceType)) return false
  const attackers = Array.isArray(turnState.attackers) ? turnState.attackers : []
  if (attackers.length === 0) return false
  const targetAttack = attackers.find((a) => a.cardId === targetCard.id)
  if (!targetAttack) return false
  const { cardHasRule, hasLostAllAbilities } = deps ?? {}
  if (typeof cardHasRule !== 'function') return false
  if (cardHasRule(targetCard, 'camelDesertDamagePrevention', seats, turnState) === true
    && !hasLostAllAbilities?.(targetCard, seats, turnState)) {
    return true
  }
  if (!targetAttack.bandId) return false
  for (const mate of attackers) {
    if (mate.cardId === targetCard.id || mate.bandId !== targetAttack.bandId) continue
    const mateEntry = findBattlefieldCardLocal(seats, mate.cardId)
    if (mateEntry && cardHasRule(mateEntry.card, 'camelDesertDamagePrevention', seats, turnState) === true
      && !hasLostAllAbilities?.(mateEntry.card, seats, turnState)) {
      return true
    }
  }
  return false
}

export function hasCantActivateGraveyardAbilities(seats, turnState, deps) {
  const { cardHasRule, hasLostAllAbilities } = deps ?? {}
  if (typeof cardHasRule !== 'function') return false
  for (const seat of seats ?? []) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (perm.isPhasedOut === true) continue
      if (cardHasRule(perm, 'cantActivateGraveyardAbilities', seats, turnState) === true
        && !hasLostAllAbilities?.(perm, seats, turnState)) {
        return true
      }
    }
  }
  return false
}

export function hasCantPlayLandsOrCastFromHand(seats, turnState, actorSeatId, deps) {
  const { cardHasRule, hasLostAllAbilities } = deps ?? {}
  if (!Number.isSafeInteger(actorSeatId) || typeof cardHasRule !== 'function') return false
  const seat = (seats ?? []).find((s) => s.id === actorSeatId && !s.isEliminated)
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((perm) =>
    perm.isPhasedOut !== true
    && cardHasRule(perm, 'cantPlayLandsOrCastFromHand', seats, turnState) === true
    && !hasLostAllAbilities?.(perm, seats, turnState))
}

export function hasPlayForestsFromGraveyard(seats, turnState, actorSeatId, deps) {
  const { cardHasRule, hasLostAllAbilities } = deps ?? {}
  if (!Number.isSafeInteger(actorSeatId) || typeof cardHasRule !== 'function') return false
  const seat = (seats ?? []).find((s) => s.id === actorSeatId && !s.isEliminated)
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((perm) =>
    perm.isPhasedOut !== true
    && cardHasRule(perm, 'playForestsFromGraveyard', seats, turnState) === true
    && !hasLostAllAbilities?.(perm, seats, turnState))
}

export function getMonkClassSecondSpellReduction(seats, turnState, actorSeatId, spellsCastAlreadyThisTurn, deps) {
  if (spellsCastAlreadyThisTurn !== 1) return 0
  const { cardHasRule, hasLostAllAbilities } = deps ?? {}
  if (!Number.isSafeInteger(actorSeatId) || typeof cardHasRule !== 'function') return 0
  const seat = (seats ?? []).find((s) => s.id === actorSeatId && !s.isEliminated)
  if (!seat) return 0
  let reduction = 0
  for (const perm of seat.battlefieldCards ?? []) {
    if (perm.isPhasedOut === true) continue
    if (cardHasRule(perm, 'secondSpellEachTurnCostsOneLess', seats, turnState) === true
      && !hasLostAllAbilities?.(perm, seats, turnState)) {
      reduction += 1
    }
  }
  return reduction
}

// ============================================================================
// 10. Characteristic-layer modifiers (browser-bundle safe, O(1) fast-path guarded)
//     Covers: Saproling Burst token CDA (#77), Duplicant (#69), Living Lore (#73),
//     Sutured Ghoul (#80), Loot the Anomaly (#22), Coalition Flag (#53).
// ============================================================================
const P65E_CHAR_RULES_CACHE_HINT = new WeakSet()

function isAbilityLost(hasLostAllAbilities, perm, seats, turnState) {
  const res = hasLostAllAbilities?.(perm, seats, turnState)
  return res === true || res === 'all'
}

// Phase 6.6 Layer-system fix (CR 613.4a / 613.4b / 613.1d):
// Build synthetic layered effects for Saproling Burst token CDA (7a), Living Lore CDA (7a),
// Sutured Ghoul CDA (7a), Duplicant imprint subtypes (4) & base P/T (7b), and Coalition Flag
// subtype replacement (4) so Layer 7c (+1/+1 counters, Giant Growth, anthems) and Layer 7d
// (P/T switching) compose properly on top of them, and noncreature subtypes (Food, Forest, etc.)
// are excluded from Duplicant's copied creature types.
export function buildP65eLayeredEffects(card, seats, turnState, deps = {}) {
  if (!card) return []
  const { cardHasRule, hasLostAllAbilities, isOnBattlefield = false } = deps
  const effects = []

  // O(1) fast-path: Saproling Burst token CDA (Layer 7a).
  if (typeof card.p65eSaprolingBurstSourceId === 'string') {
    const burstEntry = findBattlefieldCardLocal(seats, card.p65eSaprolingBurstSourceId)
    const exitsMatch = burstEntry
      && (card.p65eSaprolingBurstSourceExits === undefined
        || (burstEntry.card.battlefieldExits ?? 0) === card.p65eSaprolingBurstSourceExits)
    const fadeCount = exitsMatch ? getCounterAmount(burstEntry.card, 'fade') : 0
    effects.push({
      __syntheticP65e: true,
      layer: 'powerToughnessCda',
      timestamp: 0,
      operation: { type: 'setPowerToughness', power: fadeCount, toughness: fadeCount },
    })
  }

  // O(1) fast-path: Coalition Flag attached to this permanent sets its creature type to Flagbearer (Layer 4, CR 205.1a).
  if (isOnBattlefield && typeof cardHasRule === 'function') {
    let flagPerm = null
    for (const s of seats ?? []) {
      for (const perm of s.battlefieldCards ?? []) {
        if (perm.attachedToCardId === card.id
          && perm.isPhasedOut !== true
          && cardHasRule(perm, 'coalitionFlagSubtypeAndRule', seats, turnState) === true
          && !isAbilityLost(hasLostAllAbilities, perm, seats, turnState)) {
          flagPerm = perm
          break
        }
      }
      if (flagPerm) break
    }
    if (flagPerm) {
      effects.push({
        __syntheticP65e: true,
        layer: 'type',
        timestamp: flagPerm.battlefieldTimestamp ?? 0,
        operation: { type: 'replaceCreatureSubtypes', subtypes: ['Flagbearer'] },
      })
    }
  }

  if (typeof cardHasRule !== 'function') return effects

  // #73 Living Lore: CDA P/T equal to exiled card's mana value (Layer 7a).
  if (cardHasRule(card, 'livingLoreCda', seats, turnState) === true) {
    const exiled = findAllExiledWithSource(seats, card)
    const latest = exiled.at(-1)
    const mv = latest && Number.isFinite(latest.cmc) ? latest.cmc : 0
    effects.push({
      __syntheticP65e: true,
      layer: 'powerToughnessCda',
      timestamp: 0,
      operation: { type: 'setPowerToughness', power: mv, toughness: mv },
    })
  }

  // #80 Sutured Ghoul: CDA power = total power of exiled creature cards, toughness = total toughness (Layer 7a).
  if (cardHasRule(card, 'suturedGhoulCda', seats, turnState) === true) {
    const exiledCreatures = findAllExiledWithSource(seats, card).filter((c) => /\bCreature\b/i.test(typeHead(c)))
    let totalP = 0
    let totalT = 0
    for (const c of exiledCreatures) {
      totalP += parseNumericStat(c.power)
      totalT += parseNumericStat(c.toughness)
    }
    effects.push({
      __syntheticP65e: true,
      layer: 'powerToughnessCda',
      timestamp: 0,
      operation: { type: 'setPowerToughness', power: totalP, toughness: totalT },
    })
  }

  // #69 Duplicant: Layer 4 creature types (excluding noncreature subtypes like Food/Forest, keeping Shapeshifter)
  // and Layer 7b base P/T of the last creature card exiled with it.
  if (isOnBattlefield && cardHasRule(card, 'duplicantImprintStatic', seats, turnState) === true
    && !isAbilityLost(hasLostAllAbilities, card, seats, turnState)) {
    const exiledCreatures = findAllExiledWithSource(seats, card).filter((c) => /\bCreature\b/i.test(typeHead(c)))
    if (exiledCreatures.length > 0) {
      const last = exiledCreatures.at(-1)
      const copiedCreatureSubtypes = typeSubtypes(last.type_line).filter((st) => !NONCREATURE_SUBTYPES.has(st))
      const mergedSubtypes = copiedCreatureSubtypes.some((st) => st.toLowerCase() === 'shapeshifter')
        ? copiedCreatureSubtypes
        : [...copiedCreatureSubtypes, 'Shapeshifter']
      effects.push({
        __syntheticP65e: true,
        layer: 'type',
        timestamp: card.battlefieldTimestamp ?? 0,
        operation: { type: 'replaceCreatureSubtypes', subtypes: mergedSubtypes },
      })
      effects.push({
        __syntheticP65e: true,
        layer: 'powerToughnessSet',
        timestamp: card.battlefieldTimestamp ?? 0,
        operation: {
          type: 'setPowerToughness',
          power: parseNumericStat(last.power),
          toughness: parseNumericStat(last.toughness),
        },
      })
    }
  }

  return effects
}

export function applyP65eCharacteristics(card, derived, seats, turnState, deps = {}) {
  if (!card || !derived) return
  const { cardHasRule, hasLostAllAbilities } = deps
  if (typeof cardHasRule !== 'function') return

  // Coalition Flag attached to this creature also marks the Flagbearer targeting rule flag.
  if (card.p65eCoalitionFlagAttached === true || /\bCreature\b/i.test(derived.typeLine ?? '')) {
    const hasCoalitionFlag = (seats ?? []).some((s) =>
      (s.battlefieldCards ?? []).some((perm) =>
        perm.attachedToCardId === card.id
        && perm.isPhasedOut !== true
        && cardHasRule(perm, 'coalitionFlagSubtypeAndRule', seats, turnState) === true
        && !isAbilityLost(hasLostAllAbilities, perm, seats, turnState)))
    if (hasCoalitionFlag) {
      derived.combatStaticRules = [...(derived.combatStaticRules ?? []), { kind: 'flagbearer' }]
    }
  }

  const lostAll = isAbilityLost(hasLostAllAbilities, card, seats, turnState)

  if (!lostAll && cardHasRule(card, 'coalitionFlagSubtypeAndRule', seats, turnState) === true) {
    derived.combatStaticRules = [...(derived.combatStaticRules ?? []), { kind: 'flagbearer' }]
  }

  // #22 Loot, the Anomaly: assigns combat damage as though negative power were positive.
  if (!lostAll && cardHasRule(card, 'assignsCombatDamageAsPositivePower', seats, turnState) === true) {
    derived.assignsCombatDamageAsPositivePower = true
  }
}

function findAllExiledWithSource(seats, sourceCard) {
  if (!sourceCard || typeof sourceCard.id !== 'string') return []
  const matches = []
  for (const seat of seats ?? []) {
    for (const ex of seat.exileCards ?? []) {
      if (isExiledWithSource(ex, sourceCard)) matches.push(ex)
    }
  }
  return matches
}

// ============================================================================
// 11. Inherited & Granted Activated Abilities (wired in server/card-rules.mjs)
//     Covers: Dark Impostor (#34), Patchwork Crawler (#43), Thranduil (#46),
//     Trazyn (#48), Steward of the Harvest (#79), Quicksilver Elemental (#61),
//     Quicksmith Rebel (#62), Bigger on the Inside (#3).
// ============================================================================
function extractCardActivatedAbilities(donorCard, opts) {
  const { getStoredActivated, getLandRules, normalizeLand, addManaInstruction } = opts
  const out = []
  if (typeof getStoredActivated === 'function') {
    for (const ab of getStoredActivated(donorCard) ?? []) {
      const z = ab?.restrictions?.zone ?? ab?.activationZone
      if (z && z !== 'battlefield') continue
      out.push(structuredClone(ab))
    }
  }
  if (typeof getLandRules === 'function' && typeof normalizeLand === 'function' && typeof addManaInstruction === 'function') {
    const landDef = getLandRules(donorCard)
    if (landDef) {
      const normalized = normalizeLand(landDef)
      for (const manaAb of normalized?.manaAbilities ?? []) {
        out.push({
          kind: 'ruleSequence',
          manaCost: manaAb.manaCost ? structuredClone(manaAb.manaCost) : { generic: 0 },
          tapCost: manaAb.tapCost !== false,
          sacrificeSource: manaAb.sacrificeSource === true,
          manaAbility: true,
          ...(manaAb.manaChoice ? { manaChoice: manaAb.manaChoice } : {}),
          ...(manaAb.manaChoiceColors ? { manaChoiceColors: [...manaAb.manaChoiceColors] } : {}),
          instructions: [addManaInstruction(manaAb)],
        })
      }
    }
  }
  // CR 305.6: Intrinsic mana abilities of basic land subtypes (Plains/Island/Swamp/Mountain/Forest).
  const tl = String(donorCard?.type_line ?? '')
  if (/\bLand\b/i.test(tl) && typeof addManaInstruction === 'function') {
    const basicMap = [
      ['Plains', 'white'], ['Island', 'blue'], ['Swamp', 'black'], ['Mountain', 'red'], ['Forest', 'green'],
    ]
    for (const [sub, color] of basicMap) {
      if (new RegExp(`\\b${sub}\\b`, 'i').test(tl)) {
        out.push({
          kind: 'ruleSequence',
          manaCost: { generic: 0 },
          tapCost: true,
          sacrificeSource: false,
          manaAbility: true,
          instructions: [addManaInstruction({ produces: { [color]: 1 } })],
        })
      }
    }
  }
  return out
}

export function getP65eInheritedActivatedAbilities(card, seats, turnState, opts = {}) {
  if (!card || !Array.isArray(seats) || seats.length === 0) return []
  const { cardHasRule, hasLostAllAbilities } = opts
  if (typeof cardHasRule !== 'function') return []
  const ownerEntry = findBattlefieldCardLocal(seats, card.id)
  if (!ownerEntry) return []
  const controllerSeat = ownerEntry.seat
  const lostAll = isAbilityLost(hasLostAllAbilities, card, seats, turnState)
  const out = []

  // #62 Quicksmith Rebel: granted "{T}: This artifact deals 2 damage to any target" while controller controls grantor.
  if (Array.isArray(card.p65eWhileYouControlGrantedActivated) && card.p65eWhileYouControlGrantedActivated.length > 0) {
    const currentExits = card.battlefieldExits ?? 0
    for (const entry of card.p65eWhileYouControlGrantedActivated) {
      if (entry.targetExits !== currentExits) continue
      const grantor = findBattlefieldCardLocal(seats, entry.grantorCardId)
      if (!grantor || grantor.seat.id !== entry.grantorSeatId) continue
      if ((grantor.card.battlefieldExits ?? 0) !== entry.grantorExits) continue
      out.push({ ...structuredClone(entry.ability), grantedByStaticCardId: entry.grantorCardId })
    }
  }

  // #3 Bigger on the Inside: attached Aura grants "{T}: Target player adds two mana of any one color. The next spell they cast this turn has cascade."
  for (const s of seats) {
    for (const perm of s.battlefieldCards ?? []) {
      if (perm.attachedToCardId !== card.id || perm.isPhasedOut === true) continue
      if (cardHasRule(perm, 'biggerOnTheInsideGrant', seats, turnState) === true
        && !hasLostAllAbilities?.(perm, seats, turnState)) {
        out.push({
          kind: 'ruleSequence',
          manaCost: { generic: 0 },
          tapCost: true,
          sacrificeSource: false,
          grantedByStaticCardId: perm.id,
          instructions: [{
            type: 'effectProgram',
            label: 'Target player adds two mana of any one color. The next spell they cast this turn has cascade.',
            targets: [{ seatId: 'targetSeat', requirePlayer: true }],
            targetSeatId: 'targetSeat',
            program: [{ op: 'p65eBiggerOnTheInsideEffect', player: { seat: { slot: 'targetSeatId' } } }],
          }],
        })
      }
    }
  }

  // #61 Quicksilver Elemental: EOT copied activated abilities.
  if (!lostAll) {
    for (const ab of getQuicksilverAbilities(turnState, card)) {
      out.push(ab)
    }
  }

  // #34 Dark Impostor & #43 Patchwork Crawler: all activated abilities of creature cards exiled with this creature.
  if (!lostAll && cardHasRule(card, 'hasActivatedAbilitiesOfExiledCreatures', seats, turnState) === true) {
    for (const ex of findAllExiledWithSource(seats, card)) {
      if (!/\bCreature\b/i.test(typeHead(ex))) continue
      for (const ab of extractCardActivatedAbilities(ex, opts)) {
        out.push({ ...ab, inheritedFromCardId: ex.id })
      }
    }
  }

  // #46 Thranduil, the Elvenking: all activated abilities of all Elf cards in your graveyard.
  if (!lostAll && cardHasRule(card, 'hasActivatedAbilitiesOfYourGraveyardElves', seats, turnState) === true) {
    for (const gy of controllerSeat.graveyardCards ?? []) {
      if (!/\bElf\b/i.test(String(gy.type_line ?? ''))) continue
      for (const ab of extractCardActivatedAbilities(gy, opts)) {
        out.push({ ...ab, inheritedFromCardId: gy.id })
      }
    }
  }

  // #48 Trazyn the Infinite: all activated abilities of all artifact cards in your graveyard.
  if (!lostAll && cardHasRule(card, 'hasActivatedAbilitiesOfYourGraveyardArtifacts', seats, turnState) === true) {
    for (const gy of controllerSeat.graveyardCards ?? []) {
      if (!/\bArtifact\b/i.test(typeHead(gy))) continue
      for (const ab of extractCardActivatedAbilities(gy, opts)) {
        out.push({ ...ab, inheritedFromCardId: gy.id })
      }
    }
  }

  // #79 Steward of the Harvest: Creatures you control have all activated abilities of all land cards exiled with this creature.
  if (!lostAll && /\bCreature\b/i.test(typeHead(card))) {
    for (const perm of controllerSeat.battlefieldCards ?? []) {
      if (perm.isPhasedOut === true) continue
      if (cardHasRule(perm, 'creaturesYouControlHaveExiledLandAbilities', seats, turnState) !== true) continue
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      for (const ex of findAllExiledWithSource(seats, perm)) {
        if (!/\bLand\b/i.test(typeHead(ex))) continue
        for (const ab of extractCardActivatedAbilities(ex, opts)) {
          out.push({ ...ab, inheritedFromCardId: ex.id, grantedByStaticCardId: perm.id })
        }
      }
    }
  }

  return out
}

// Re-export cache hint symbol if needed
export { P65E_CHAR_RULES_CACHE_HINT }
