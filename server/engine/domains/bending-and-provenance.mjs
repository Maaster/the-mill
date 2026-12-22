// Additive Costs, Mana Spend, Bending, Foretell, Provenance & Casting Restrictions.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` stays browser-bundle safe.

const BASIC_LAND_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']
const BASIC_LAND_MANA = Object.freeze({
  plains: 'white',
  island: 'blue',
  swamp: 'black',
  mountain: 'red',
  forest: 'green',
})
const COLOR_LETTER_TO_MANA = Object.freeze({
  W: 'white',
  U: 'blue',
  B: 'black',
  R: 'red',
  G: 'green',
  C: 'colorless',
})
const MANA_TO_COLOR_LETTER = Object.freeze({
  white: 'W',
  blue: 'U',
  black: 'B',
  red: 'R',
  green: 'G',
})
const ALL_MANA_KEYS = ['white', 'blue', 'black', 'red', 'green', 'colorless']
const COLORED_MANA_KEYS = ['white', 'blue', 'black', 'red', 'green']

// Snapshot-safe per-turn trackers (enumerable Symbol.for keys survive `{ ...turnState }` step transitions
// and remain invisible to JSON snapshots — RV42 compliant).
const FIRST_FORETELL_USED = Symbol.for('p64b.firstForetellUsed')
const BENDING_DONE_THIS_TURN = Symbol.for('p64b.bendingDoneThisTurn')

function getTurnMap(turnState, sym) {
  if (!turnState || !Object.isExtensible(turnState)) return null
  const cur = turnState[sym]
  if (cur && cur.turnNumber === turnState.turnNumber) return cur
  const fresh = { turnNumber: turnState.turnNumber, bySeat: {} }
  turnState[sym] = fresh
  return fresh
}

// ---------------------------------------------------------------------------
// 1. Bending tracker (#87 Avatar Aang // Aang, Master of Elements)
// ---------------------------------------------------------------------------
export const BEND_KINDS = Object.freeze(['waterbend', 'earthbend', 'firebend', 'airbend'])
let bendWatcherCheck = null
export function registerBendWatcherCheck(fn) {
  bendWatcherCheck = typeof fn === 'function' ? fn : null
}

export function recordPlayerBend(turnState, seatId, bendKind, events = null, seats = null) {
  if (!Number.isSafeInteger(seatId) || !BEND_KINDS.includes(bendKind)) return
  const bucket = getTurnMap(turnState, BENDING_DONE_THIS_TURN)
  if (bucket) {
    const prev = Array.isArray(bucket.bySeat[seatId]) ? bucket.bySeat[seatId] : []
    if (!prev.includes(bendKind)) bucket.bySeat[seatId] = [...prev, bendKind]
  }
  if (Array.isArray(events)) {
    const shouldEmit = !Array.isArray(seats) || !bendWatcherCheck || bendWatcherCheck(seats)
    if (shouldEmit) events.push({ type: 'player-bent', seatId, bendKind })
  }
}

export function hasDoneAllFourBendsThisTurn(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return false
  const bucket = turnState?.[BENDING_DONE_THIS_TURN]
  if (!bucket || bucket.turnNumber !== turnState?.turnNumber) return false
  const list = bucket.bySeat?.[seatId]
  return Array.isArray(list) && BEND_KINDS.every((k) => list.includes(k))
}

// ---------------------------------------------------------------------------
// 2. First foretell free (#53 Ranar the Ever-Watchful)
// ---------------------------------------------------------------------------
export function hasForetoldThisTurn(turnState, seatId) {
  const bucket = turnState?.[FIRST_FORETELL_USED]
  if (!bucket || bucket.turnNumber !== turnState?.turnNumber) return false
  return bucket.bySeat?.[seatId] === true
}

export function markForetoldThisTurn(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return
  const bucket = getTurnMap(turnState, FIRST_FORETELL_USED)
  if (bucket) bucket.bySeat[seatId] = true
}

export function isFirstForetellFree(seats, turnState, seatId, cardHasRuleFn, hasLostFn) {
  if (!Number.isSafeInteger(seatId) || hasForetoldThisTurn(turnState, seatId)) return false
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === seatId && !s.isEliminated) : null
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((perm) =>
    !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState))
    && typeof cardHasRuleFn === 'function' && cardHasRuleFn(perm, 'firstForetellFree', seats, turnState) === true)
}

// ---------------------------------------------------------------------------
// 3. Illusionary Terrain (#2): O(1)-guarded basic land type replacement (CR 305.7)
// ---------------------------------------------------------------------------
export function applyIllusionaryTerrainToLand(card, derived, seats, turnState, hasLostFn = null) {
  if (!card || !derived || !Array.isArray(seats)) return
  const tl = String(derived.typeLine ?? '')
  const [frontTypes = ''] = tl.split(/\s+[—-]\s+/, 2)
  if (!/\bBasic\b/i.test(frontTypes) || !/\bLand\b/i.test(frontTypes)) return
  const terrainSources = []
  for (const s of seats) {
    for (const perm of s.battlefieldCards ?? []) {
      if (typeof perm.chosenBasicLandType !== 'string' || typeof perm.chosenSecondBasicLandType !== 'string') continue
      if (typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)) continue
      terrainSources.push(perm)
    }
  }
  if (terrainSources.length === 0) return
  terrainSources.sort((a, b) => (a.enteredTimestamp ?? 0) - (b.enteredTimestamp ?? 0))
  for (const src of terrainSources) {
    const first = src.chosenBasicLandType
    const second = src.chosenSecondBasicLandType
    if (!BASIC_LAND_TYPES.includes(first) || !BASIC_LAND_TYPES.includes(second)) continue
    const [curFront = '', curSub = ''] = String(derived.typeLine ?? '').split(/\s+[—-]\s+/, 2)
    const subs = curSub.split(/\s+/).filter(Boolean)
    if (!subs.some((sub) => sub.toLocaleLowerCase('en') === first.toLocaleLowerCase('en'))) continue
    const basicSet = new Set(BASIC_LAND_TYPES.map((t) => t.toLocaleLowerCase('en')))
    const kept = subs.filter((sub) => !basicSet.has(sub.toLocaleLowerCase('en')))
    kept.push(second)
    derived.typeLine = `${curFront} — ${[...new Set(kept)].join(' ')}`
    derived.keywords = []
    derived.rulesTextAbilitiesRemoved = true
  }
}

// ---------------------------------------------------------------------------
// 4. Land-producible mana types (#59 Incubation Druid, #85 Benthic Explorers)
// ---------------------------------------------------------------------------
export function getLandProducibleManaTypes(landCard, derivedTypeLine = null, rulesTextAbilitiesRemoved = false) {
  if (!landCard) return []
  const types = new Set()
  const tl = String(derivedTypeLine ?? landCard.type_line ?? '').split('//', 1)[0]
  const [, subLine = ''] = tl.split(/\s+[—-]\s+/, 2)
  for (const sub of subLine.split(/\s+/)) {
    const mapped = BASIC_LAND_MANA[sub.toLocaleLowerCase('en')]
    if (mapped) types.add(mapped)
  }
  if (!rulesTextAbilitiesRemoved) {
    if (Array.isArray(landCard.produced_mana)) {
      for (const sym of landCard.produced_mana) {
        const mapped = COLOR_LETTER_TO_MANA[String(sym).toUpperCase()]
        if (mapped) types.add(mapped)
      }
    }
    const text = String(landCard.oracle_text ?? landCard.oracleText ?? '')
    if (/Add (?:one|two|three|four|five|X|\d+) mana of any color/i.test(text)
      || /Add (?:one|two|three) mana of any type/i.test(text)) {
      for (const c of COLORED_MANA_KEYS) types.add(c)
    }
    for (const match of text.matchAll(/Add [^.\n]*?(\{[WUBRGC]\}(?:\s*(?:or|,)\s*\{[WUBRGC]\})*)/gi)) {
      for (const sym of match[1].matchAll(/\{([WUBRGC])\}/g)) {
        const mapped = COLOR_LETTER_TO_MANA[sym[1].toUpperCase()]
        if (mapped) types.add(mapped)
      }
    }
  }
  return ALL_MANA_KEYS.filter((k) => types.has(k))
}

export function getControlledLandsProducibleManaTypes(seat, seats, turnState, deriveFn) {
  const types = new Set()
  if (!seat) return []
  for (const perm of seat.battlefieldCards ?? []) {
    const ch = typeof deriveFn === 'function'
      ? deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState)
      : { typeLine: perm.type_line ?? '' }
    if (!/\bLand\b/i.test(ch.typeLine ?? '')) continue
    for (const t of getLandProducibleManaTypes(perm, ch.typeLine, ch.rulesTextAbilitiesRemoved === true)) {
      types.add(t)
    }
  }
  return ALL_MANA_KEYS.filter((k) => types.has(k))
}

// ---------------------------------------------------------------------------
// 5. Activation & spell mana spend helpers (#10, #11, #41, #66, #67, #76, #79)
// ---------------------------------------------------------------------------
export function extractManaColorsFromPayment(payment) {
  if (!payment || typeof payment !== 'object') return []
  const out = []
  for (const key of COLORED_MANA_KEYS) {
    if (Number.isSafeInteger(payment[key]) && payment[key] > 0) {
      out.push(MANA_TO_COLOR_LETTER[key])
    }
  }
  return out
}

export function totalManaInPayment(payment) {
  if (!payment || typeof payment !== 'object') return 0
  return ALL_MANA_KEYS.reduce((sum, key) => sum + (Number.isSafeInteger(payment[key]) ? payment[key] : 0), 0)
}

export function snapshotManaPayment(payment) {
  if (!payment || typeof payment !== 'object') return {}
  const snap = {}
  for (const key of ALL_MANA_KEYS) {
    if (Number.isSafeInteger(payment[key]) && payment[key] > 0) snap[key] = payment[key]
  }
  return snap
}

export function paidSnowManaMatchingSpellColors(payment, spellColors) {
  const snowByColor = payment?.snowManaByColor
  if (!snowByColor || !Array.isArray(spellColors) || spellColors.length === 0) return false
  for (const c of spellColors) {
    const key = COLOR_LETTER_TO_MANA[String(c).toUpperCase()]
    if (key && Number.isSafeInteger(snowByColor[key]) && snowByColor[key] > 0) return true
  }
  return false
}

export function getCreatureOnlyManaPayment(seat, manaCost) {
  if (!seat || !manaCost || typeof manaCost !== 'object') return null
  const provenance = Array.isArray(seat.landManaProvenance) ? seat.landManaProvenance : []
  const available = Object.fromEntries(ALL_MANA_KEYS.map((k) => [k, 0]))
  for (const entry of provenance) {
    if (entry?.sourceIsCreature === true && ALL_MANA_KEYS.includes(entry.color)) {
      available[entry.color] += 1
    }
  }
  const payment = Object.fromEntries(ALL_MANA_KEYS.map((k) => [k, 0]))
  for (const key of ALL_MANA_KEYS) {
    const need = Number.isSafeInteger(manaCost[key]) ? manaCost[key] : 0
    if (need > available[key]) return null
    payment[key] = need
    available[key] -= need
  }
  let generic = Number.isSafeInteger(manaCost.generic) ? manaCost.generic : 0
  for (const key of ['colorless', ...COLORED_MANA_KEYS]) {
    if (generic <= 0) break
    const use = Math.min(generic, available[key])
    payment[key] += use
    available[key] -= use
    generic -= use
  }
  if (generic > 0) return null
  return payment
}

export function countCreatureManaInProvenance(spentProvenance) {
  if (!Array.isArray(spentProvenance)) return 0
  return spentProvenance.filter((entry) => entry?.sourceIsCreature === true).length
}

// ---------------------------------------------------------------------------
// 6. Angel of Jubilation (#36): Players can't pay life or sacrifice creatures
// ---------------------------------------------------------------------------
export function isAngelOfJubilationCostProhibited(seats, turnState, kind, card = null, ch = null, cardHasRuleFn = null, hasLostFn = null) {
  if (!Array.isArray(seats)) return false
  const active = seats.some((s) => (s.battlefieldCards ?? []).some((p) => {
    if (typeof hasLostFn === 'function' && hasLostFn(p, seats, turnState)) return false
    return typeof cardHasRuleFn === 'function'
      && cardHasRuleFn(p, 'prohibitsLifeOrCreatureSacrificeCost', seats, turnState) === true
  }))
  if (!active) return false
  if (kind === 'payLife') return true
  if (kind === 'sacrifice') {
    const tl = String(ch?.typeLine ?? card?.type_line ?? '')
    return /\bCreature\b/i.test(tl)
  }
  return false
}

// ---------------------------------------------------------------------------
// 7. Casting restrictions, permissions & cost helpers (#25, #29, #64, #65, #69, #71, #78, #83, #87)
// ---------------------------------------------------------------------------
export function getCastLimitRestOfTurnError(turnState, actorSeatId) {
  const effects = turnState?.playerEffects ?? []
  const hit = effects.find((e) => e?.kind === 'castLimitRestOfTurn'
    && e.seatId === actorSeatId
    && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState?.turnNumber ?? 0))
    && (e.remaining ?? 0) <= 0)
  return hit ? 'You cannot cast any more spells this turn.' : null
}

export function consumeCastLimitRestOfTurn(turnState, actorSeatId) {
  for (const e of turnState?.playerEffects ?? []) {
    if (e?.kind === 'castLimitRestOfTurn'
      && e.seatId === actorSeatId
      && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState?.turnNumber ?? 0))
      && Number.isSafeInteger(e.remaining) && e.remaining > 0) {
      e.remaining -= 1
    }
  }
}

export function getP64bCastRestrictionError(turnState, actorSeatId, card, sourceZone, characteristics) {
  const effects = turnState?.playerEffects ?? []
  for (const e of effects) {
    if (!e || e.seatId !== actorSeatId) continue
    if (e.expiresAtTurnNumber !== undefined && e.expiresAtTurnNumber < (turnState?.turnNumber ?? 0)) continue
    if (e.kind === 'cantCastNonHand' && sourceZone !== 'hand') {
      return 'You cannot cast spells from anywhere other than your hand.'
    }
    if (e.kind === 'cantCastNamedSpell' && typeof e.chosenName === 'string' && e.chosenName.length > 0) {
      const cardName = String(characteristics?.name ?? card?.name ?? '')
      if (cardName.toLocaleLowerCase('en') === e.chosenName.toLocaleLowerCase('en')) {
        return `You cannot cast spells named ${e.chosenName}.`
      }
    }
    if (e.kind === 'cantCastInstantOrSorceryNextTurn' && e.activeOnTurnNumber === turnState?.turnNumber) {
      const tl = String(characteristics?.typeLine ?? card?.type_line ?? '').split('//', 1)[0]
      if (/\b(?:Instant|Sorcery)\b/i.test(tl)) {
        return 'You cannot cast instant or sorcery spells during this turn.'
      }
    }
  }
  return null
}

export function activateScheduledNextTurnRestrictions(turnState, activeSeatId) {
  if (!turnState || !Number.isSafeInteger(activeSeatId)) return
  const effects = turnState.playerEffects ?? []
  for (const e of effects) {
    if (e?.kind === 'cantCastInstantOrSorceryNextTurn' && e.seatId === activeSeatId && e.activeOnTurnNumber === undefined) {
      e.activeOnTurnNumber = turnState.turnNumber
      e.expiresAtTurnNumber = turnState.turnNumber
    }
  }
}

export function hasTopLibraryPlayPayLifeEffect(turnState, seatId) {
  return (turnState?.playerEffects ?? []).some((e) =>
    e?.kind === 'topLibraryPlayPayLife'
    && e.seatId === seatId
    && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState?.turnNumber ?? 0)))
}

export function findNextSpellPayLifeForManaValue(turnState, seatId) {
  return (turnState?.playerEffects ?? []).find((e) =>
    e?.kind === 'nextSpellPayLifeForManaValue'
    && e.seatId === seatId
    && (e.used !== true)
    && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState?.turnNumber ?? 0))) ?? null
}

export function controlsRuleFlag(seats, turnState, seatId, ruleName, cardHasRuleFn, hasLostFn) {
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === seatId && !s.isEliminated) : null
  if (!seat || typeof cardHasRuleFn !== 'function') return false
  return (seat.battlefieldCards ?? []).some((p) =>
    !(typeof hasLostFn === 'function' && hasLostFn(p, seats, turnState))
    && cardHasRuleFn(p, ruleName, seats, turnState) === true)
}

export function controlsActivateOtherCreatureAbilitiesAsHaste(seats, turnState, seatId, sourceCardId, cardHasRuleFn, hasLostFn) {
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === seatId && !s.isEliminated) : null
  if (!seat || typeof cardHasRuleFn !== 'function') return false
  return (seat.battlefieldCards ?? []).some((p) =>
    p.id !== sourceCardId
    && !(typeof hasLostFn === 'function' && hasLostFn(p, seats, turnState))
    && cardHasRuleFn(p, 'activateOtherCreatureAbilitiesWithHaste', seats, turnState) === true)
}

export function getPerTargetedCreatureCostReduction(seats, turnState, actorSeatId, spellTypeLine, targetedCreatureCount, cardHasRuleFn, hasLostFn) {
  if (!targetedCreatureCount || targetedCreatureCount <= 0) return 0
  if (!/\b(?:Instant|Sorcery)\b/i.test(String(spellTypeLine ?? ''))) return 0
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === actorSeatId && !s.isEliminated) : null
  if (!seat || typeof cardHasRuleFn !== 'function') return 0
  let sources = 0
  for (const p of seat.battlefieldCards ?? []) {
    if (typeof hasLostFn === 'function' && hasLostFn(p, seats, turnState)) continue
    if (cardHasRuleFn(p, 'instantSorceryCostsOneLessPerTargetedCreature', seats, turnState) === true) sources += 1
  }
  return sources * targetedCreatureCount
}

export function reduceManaCostUnusedColoredToGeneric(manaCost, reduction) {
  const result = { ...manaCost }
  let leftover = 0
  for (const key of COLORED_MANA_KEYS) {
    const red = Number.isSafeInteger(reduction?.[key]) ? reduction[key] : 0
    if (red <= 0) continue
    const have = Number.isSafeInteger(result[key]) ? result[key] : 0
    const used = Math.min(have, red)
    if (used > 0) result[key] = have - used
    leftover += red - used
  }
  const genRed = (Number.isSafeInteger(reduction?.generic) ? reduction.generic : 0) + leftover
  if (genRed > 0) {
    result.generic = Math.max(0, (Number.isSafeInteger(result.generic) ? result.generic : 0) - genRed)
  }
  return result
}

// ---------------------------------------------------------------------------
// 8. Repeatable additional mana costs (#4 Primitive Justice, #5 Taste of Paradise)
// ---------------------------------------------------------------------------
export function validateRepeatableCostCounts(specs, counts) {
  if (!Array.isArray(specs) || specs.length === 0) return { ok: true, normalized: {}, totalTimes: 0 }
  if (counts === undefined) return { ok: true, normalized: {}, totalTimes: 0 }
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) {
    return { ok: false, error: 'Invalid repeatable additional cost counts.' }
  }
  const allowed = new Set(specs.map((s) => s.key))
  const normalized = {}
  let totalTimes = 0
  for (const [key, val] of Object.entries(counts)) {
    if (!allowed.has(key)) return { ok: false, error: `Unknown additional cost key: ${key}.` }
    if (!Number.isSafeInteger(val) || val < 0 || val > 20) {
      return { ok: false, error: 'Repeatable additional cost count must be an integer between 0 and 20.' }
    }
    normalized[key] = val
    totalTimes += val
  }
  return { ok: true, normalized, totalTimes }
}

export function addRepeatableManaCosts(manaCost, specs, normalizedCounts) {
  const next = { ...manaCost }
  for (const spec of specs ?? []) {
    const n = normalizedCounts?.[spec.key] ?? 0
    if (n <= 0 || !spec.manaCost) continue
    for (const [k, v] of Object.entries(spec.manaCost)) {
      if (Number.isSafeInteger(v) && v > 0) next[k] = (next[k] ?? 0) + v * n
    }
  }
  return next
}

// ---------------------------------------------------------------------------
// 9. Stack target / graveyard / combat helpers (#38, #56, #70, #80, #81)
// ---------------------------------------------------------------------------
export function countDistinctManaCosts(cards) {
  const seen = new Set()
  for (const card of cards ?? []) {
    const raw = String(card?.mana_cost ?? '').trim()
    if (!raw) continue
    seen.add(raw)
  }
  return seen.size
}

export function isSpellNotCastFromOwnersHand(stackObject) {
  if (!stackObject || stackObject.kind !== 'spell') return false
  if (stackObject.spellCopy === true || stackObject.wasNotCast === true) return true
  const fromZone = stackObject.castFromZone ?? stackObject.sourceZone
  return fromZone !== 'hand'
}

export function isSpellNotCast(stackObject) {
  if (!stackObject || stackObject.kind !== 'spell') return false
  return stackObject.spellCopy === true || stackObject.wasNotCast === true
}

export function getPerCounterAttackTax(seats, turnState, attackerCard, defenderSeatId, defenderCardId, cardHasRuleFn, hasLostFn, getTotalCountersFn = null) {
  if (!attackerCard || !Array.isArray(seats)) return 0
  const totalCounters = typeof getTotalCountersFn === 'function'
    ? getTotalCountersFn(attackerCard)
    : Object.values(attackerCard.counters ?? {}).reduce((s, n) => s + (Number.isSafeInteger(n) && n > 0 ? n : 0), 0)
  if (totalCounters <= 0) return 0
  const defSeat = seats.find((s) => s.id === defenderSeatId && !s.isEliminated)
  if (!defSeat || typeof cardHasRuleFn !== 'function') return 0
  let defendingPlayerOrPw = true
  if (typeof defenderCardId === 'string') {
    const pw = (defSeat.battlefieldCards ?? []).find((c) => c.id === defenderCardId)
    defendingPlayerOrPw = Boolean(pw && /\bPlaneswalker\b/i.test(pw.type_line ?? ''))
  }
  if (!defendingPlayerOrPw) return 0
  let sources = 0
  for (const p of defSeat.battlefieldCards ?? []) {
    if (typeof hasLostFn === 'function' && hasLostFn(p, seats, turnState)) continue
    if (cardHasRuleFn(p, 'attackTaxPerCounterOnAttacker', seats, turnState) === true) sources += 1
  }
  return sources * totalCounters
}
