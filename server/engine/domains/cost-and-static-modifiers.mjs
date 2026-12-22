import { getLandProducibleManaTypes } from './mana-rules.mjs'

// Mana Value Conditions, Additional Costs, X Sources, Quantities & Static Filters.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` stays 100% browser-bundle safe.
// All battlefield scans called from deriveCardCharacteristics use O(1) fast-path guards first.


const ALL_COLORS = Object.freeze(['W', 'U', 'B', 'R', 'G'])

// Snapshot-safe per-turn/game trackers stored under enumerable Symbol.for keys on turnState
// so `{ ...turnState }` step transitions preserve them while JSON snapshots omit them (RV42).
const ATTACKED_LAST_TURN_SYM = Symbol.for('mtg.p65b.attackedLastTurn')
const NONCREATURE_DESTROYED_BY_OPP_SYM = Symbol.for('mtg.p65b.noncreatureDestroyedByOpp')

// ---------------------------------------------------------------------------
// 1. Mana symbol counting (Light from Within #12, Drought #5)
// ---------------------------------------------------------------------------

export const PRINTED_MANA_HYBRID_SYM = Symbol.for('mtg.printedManaHybridSpec')

/** Parse a printed mana cost string like "{2}{U}{U}", "{2/C}", "{C/P}", or "{1}{S}" into a rules-mana cost object. */
export function parsePrintedManaCost(manaStr) {
  const cost = { generic: 0, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  if (typeof manaStr !== 'string') return cost
  const map = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }
  const fixedBase = { generic: 0, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const hybrid = []
  for (const match of manaStr.matchAll(/\{([^}]+)\}/g)) {
    const sym = match[1].trim().toUpperCase()
    if (/^\d+$/.test(sym)) {
      const n = Number.parseInt(sym, 10)
      cost.generic += n
      fixedBase.generic += n
    } else if (map[sym]) {
      cost[map[sym]] += 1
      fixedBase[map[sym]] += 1
    } else if (sym === 'S') {
      cost.snow = (cost.snow ?? 0) + 1
      fixedBase.snow = (fixedBase.snow ?? 0) + 1
    } else if (sym === 'X' || sym === 'Y' || sym === 'Z') {
      /* X=0 for copy/printed mana cost */
    } else if (sym.includes('/')) {
      const parts = sym.split('/')
      if (parts.length === 2 && /^\d+$/.test(parts[0]) && map[parts[1]]) {
        // Twobrid: {2/W} .. {2/G} or {2/C} (CR 107.4e / 202.3f: mana value 2, payable with 1 colored/colorless or {2})
        const genericAmt = Number.parseInt(parts[0], 10)
        cost.generic += genericAmt
        hybrid.push([map[parts[1]], genericAmt === 2 ? 'generic2' : map[parts[1]]])
      } else if (parts.length === 2 && map[parts[0]] && parts[1] === 'P') {
        // Phyrexian: {W/P} .. {G/P} or {C/P} (CR 107.4f: payable with 1 mana of that type or 2 life)
        cost[map[parts[0]]] += 1
        hybrid.push([map[parts[0]], 'life2'])
      } else if (parts.length === 2 && map[parts[0]] && map[parts[1]]) {
        // Hybrid: {W/U}, {C/W}, {W/C}, etc.
        cost[map[parts[0]]] += 1
        hybrid.push([map[parts[0]], map[parts[1]]])
      } else if (parts.length === 3 && map[parts[0]] && map[parts[1]] && parts[2] === 'P') {
        // Hybrid Phyrexian: {G/U/P}, etc.
        cost[map[parts[0]]] += 1
        hybrid.push([map[parts[0]], map[parts[1]], 'life2'])
      } else {
        const col = parts.find((p) => map[p])
        if (col) {
          cost[map[col]] += 1
          fixedBase[map[col]] += 1
        } else if (/^\d+$/.test(parts[0])) {
          const n = Number.parseInt(parts[0], 10)
          cost.generic += n
          fixedBase.generic += n
        }
      }
    }
  }
  if (hybrid.length > 0) {
    Object.defineProperty(cost, PRINTED_MANA_HYBRID_SYM, {
      value: { fixed: fixedBase, hybrid },
      enumerable: false,
      configurable: true,
    })
  }
  return cost
}

/** Count mana symbols matching a color letter (e.g. 'W' or 'B') in a mana cost string or object. */
export function countManaSymbolsOfColor(manaCost, colorLetter) {
  const upper = String(colorLetter ?? '').toUpperCase()
  if (!upper) return 0
  if (typeof manaCost === 'string') {
    let count = 0
    for (const match of manaCost.matchAll(/\{([^}]+)\}/g)) {
      const sym = match[1].toUpperCase()
      // Each symbol containing the color letter (e.g. {B}, {B/R}, {2/B}, {B/P}) counts once per CR 107.4/202.2.
      if (sym.split('/').some((part) => part === upper)) count += 1
    }
    return count
  }
  if (manaCost && typeof manaCost === 'object') {
    const map = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }
    const key = map[upper]
    return key && Number.isSafeInteger(manaCost[key]) && manaCost[key] > 0 ? manaCost[key] : 0
  }
  return 0
}

export function countBlackSymbolsInAbilityCost(cost) {
  if (!cost || typeof cost !== 'object') return 0
  let count = countManaSymbolsOfColor(cost.manaCost, 'B')
  for (const h of cost.hybridMana ?? []) {
    if (typeof h === 'string' && h.toUpperCase().split('/').includes('B')) count += 1
    else if (Array.isArray(h) && h.some((c) => String(c).toLowerCase() === 'black' || String(c).toUpperCase() === 'B')) count += 1
  }
  for (const p of cost.phyrexianMana ?? []) {
    if (String(p).toLowerCase() === 'black' || String(p).toUpperCase() === 'B') count += 1
  }
  return count
}

/** Drought (#5): count total Swamp sacrifices required across all active Droughts on the battlefield. */
export function getDroughtSwampSacrificeCount(seats, turnState, blackSymbols, cardHasRuleFn, hasLostFn) {
  if (!Number.isSafeInteger(blackSymbols) || blackSymbols <= 0 || !Array.isArray(seats)) return 0
  let droughts = 0
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (typeof cardHasRuleFn === 'function'
        && cardHasRuleFn(perm, 'droughtBlackSymbolSwampTax', seats, turnState) === true
        && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState))) {
        droughts += 1
      }
    }
  }
  return droughts * blackSymbols
}

// ---------------------------------------------------------------------------
// 2. Call to Arms (#47): strictly most common color among nontoken permanents
// ---------------------------------------------------------------------------

export function isChosenColorStrictlyMostCommon(seats, turnState, chosenSeatId, chosenColor, deriveFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(chosenSeatId)) return false
  const targetColor = String(chosenColor ?? '').toUpperCase()
  const colorMap = { WHITE: 'W', BLUE: 'U', BLACK: 'B', RED: 'R', GREEN: 'G', W: 'W', U: 'U', B: 'B', R: 'R', G: 'G' }
  const letter = colorMap[targetColor]
  if (!letter) return false
  const seat = seats.find((s) => s.id === chosenSeatId && !s.isEliminated)
  if (!seat) return false
  const counts = { W: 0, U: 0, B: 0, R: 0, G: 0 }
  for (const perm of seat.battlefieldCards ?? []) {
    if (perm?.isToken === true) continue
    const ch = typeof deriveFn === 'function'
      ? deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState)
      : { colors: perm?.colors ?? [] }
    const seen = new Set()
    for (const c of ch?.colors ?? []) {
      const up = String(c).toUpperCase()
      if (ALL_COLORS.includes(up) && !seen.has(up)) {
        seen.add(up)
        counts[up] += 1
      }
    }
  }
  const myCount = counts[letter]
  if (myCount <= 0) return false
  return ALL_COLORS.every((c) => c === letter || myCount > counts[c])
}

// ---------------------------------------------------------------------------
// 3. Per-creature continuous statics (O(1)-guarded inside deriveCardCharacteristics)
//    Light from Within (#12), Clamavus (#68), Snowblind (#80), Call to Arms (#47)
// ---------------------------------------------------------------------------

function getControllerSeatOf(seats, cardId) {
  for (const seat of seats ?? []) {
    if ((seat.battlefieldCards ?? []).some((c) => c.id === cardId)) return seat
  }
  return null
}

function isSnowLandQuick(perm, seats, turnState) {
  const tl = String(perm?.type_line ?? '')
  return /\bSnow\b/i.test(tl) && /\bLand\b/i.test(tl)
}

/**
 * Apply P6.5B per-creature P/T modifiers in Layer 7c.
 * Uses O(1) checks on raw permanent properties/rule flags before inspecting rules.
 */
export function applyP65bCreatureModifiers(card, derived, seats, turnState, cardHasRuleFn, hasLostFn) {
  if (!card || !derived || !Array.isArray(seats) || derived.power === null || derived.toughness === null) return
  if (!/\bCreature\b/i.test(String(derived.typeLine ?? ''))) return
  const controllerSeat = getControllerSeatOf(seats, card.id)
  if (!controllerSeat) return

  // (a) Light from Within (#12) & Clamavus (#68) — controller's battlefield only (O(1) self guards before scanning).
  const manaStr = card.mana_cost ?? card.card_faces?.[0]?.mana_cost ?? ''
  const wSyms = countManaSymbolsOfColor(manaStr, 'W')
  const plusOne = Number.isSafeInteger(card.plusOneCounters) ? card.plusOneCounters
    : Number.isSafeInteger(card.counters?.['+1/+1']) ? card.counters['+1/+1'] : 0
  if ((wSyms > 0 || plusOne > 0) && typeof cardHasRuleFn === 'function') {
    let lightCount = 0
    let clamavusCount = 0
    for (const perm of controllerSeat.battlefieldCards ?? []) {
      if (wSyms > 0 && /\bEnchantment\b/i.test(perm.type_line ?? '')
        && cardHasRuleFn(perm, 'chromaWhitePowerToughness', seats, turnState) === true
        && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState))) {
        lightCount += 1
      }
      if (plusOne > 0
        && cardHasRuleFn(perm, 'plusOnePerPlusOneCounter', seats, turnState) === true
        && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState))) {
        clamavusCount += 1
      }
    }
    if (lightCount > 0) {
      derived.power += wSyms * lightCount
      derived.toughness += wSyms * lightCount
    }
    if (clamavusCount > 0) {
      derived.power += plusOne * clamavusCount
      derived.toughness += plusOne * clamavusCount
    }
  }

  // (b) Call to Arms (#47): White creatures get +1/+1 while chosen color is strictly most common for chosen opponent
  if (Array.isArray(derived.colors) && derived.colors.includes('W')) {
    for (const s of seats) {
      if (s.isEliminated) continue
      for (const perm of s.battlefieldCards ?? []) {
        // O(1) guard: only permanents with both chosenColor and chosenPlayerSeatId
        if (typeof perm.chosenColor !== 'string' || !Number.isSafeInteger(perm.chosenPlayerSeatId)) continue
        if (typeof cardHasRuleFn !== 'function'
          || cardHasRuleFn(perm, 'callToArmsStatic', seats, turnState) !== true) continue
        if (typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)) continue
        // Avoid recursion: inspect raw/non-recursive colors of chosen player's nontoken permanents
        if (isChosenColorStrictlyMostCommon(seats, turnState, perm.chosenPlayerSeatId, perm.chosenColor, null)) {
          derived.power += 1
          derived.toughness += 1
        }
      }
    }
  }

  // (c) Snowblind (#80): Enchanted creature gets -X/-Y (O(1) guard: perm.attachedToCardId === card.id)
  for (const s of seats) {
    if (s.isEliminated) continue
    for (const perm of s.battlefieldCards ?? []) {
      if (perm.attachedToCardId !== card.id) continue
      if (typeof cardHasRuleFn !== 'function'
        || cardHasRuleFn(perm, 'snowblindModifier', seats, turnState) !== true) continue
      if (typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)) continue
      const attackEntry = (turnState?.attackers ?? []).find((a) => a.cardId === card.id)
      let targetSeat = controllerSeat
      if (attackEntry) {
        let defSeatId = attackEntry.defenderSeatId
        if (!Number.isSafeInteger(defSeatId) && typeof attackEntry.defenderCardId === 'string') {
          defSeatId = getControllerSeatOf(seats, attackEntry.defenderCardId)?.id
        }
        const defSeat = seats.find((cand) => cand.id === defSeatId && !cand.isEliminated)
        if (defSeat) targetSeat = defSeat
      }
      const x = (targetSeat.battlefieldCards ?? []).filter((p) => isSnowLandQuick(p, seats, turnState)).length
      const y = Math.min(x, Math.max(0, derived.toughness - 1))
      derived.power -= x
      derived.toughness -= y
    }
  }
}

// ---------------------------------------------------------------------------
// 4. Biotransference (#25): creature spells & off-battlefield creature cards are Artifacts
// ---------------------------------------------------------------------------

export function hasBiotransferenceForSeat(seats, turnState, ownerSeatId, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(ownerSeatId) || typeof cardHasRuleFn !== 'function') return false
  const seat = seats.find((s) => s.id === ownerSeatId && !s.isEliminated)
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((perm) =>
    /\bEnchantment\b/i.test(perm.type_line ?? '')
    && cardHasRuleFn(perm, 'creaturesAndCreatureCardsAreArtifacts', seats, turnState) === true
    && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)))
}

export function withBiotransferenceTypeLine(typeLine, ownerSeatId, seats, turnState, cardHasRuleFn, hasLostFn) {
  const tl = String(typeLine ?? '')
  if (!/\bCreature\b/i.test(tl) || /\bArtifact\b/i.test(tl)) return tl
  if (!hasBiotransferenceForSeat(seats, turnState, ownerSeatId, cardHasRuleFn, hasLostFn)) return tl
  const [front, sub] = tl.split(/\s+[—-]\s+/, 2)
  const nextFront = front.replace(/\bCreature\b/, 'Artifact Creature')
  return sub ? `${nextFront} — ${sub}` : nextFront
}

// ---------------------------------------------------------------------------
// 5. Land could produce {C} (#26 Break the Ice, #39 Obsidian Charmaw)
// ---------------------------------------------------------------------------

export function landCouldProduceColorless(card, derivedTypeLine = null, rulesTextAbilitiesRemoved = false) {
  if (!card) return false
  const tl = String(derivedTypeLine ?? card.type_line ?? '').split('//', 1)[0]
  if (!/\bLand\b/i.test(tl)) return false
  if (rulesTextAbilitiesRemoved === true) return false
  const types = getLandProducibleManaTypes(card, tl, false)
  if (types.includes('colorless')) return true
  const text = String(card.oracle_text ?? card.oracleText ?? '')
  return /Add\b[^.\n]*\{C\}/i.test(text)
}

// ---------------------------------------------------------------------------
// 6. Lavinia, Azorius Renegade (#11) & Mana Maze (#89) casting restrictions
// ---------------------------------------------------------------------------

export function checkLaviniaCastingRestriction(seats, turnState, actorSeatId, spellTypeLine, spellCmc, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(actorSeatId) || typeof cardHasRuleFn !== 'function') return null
  if (/\bCreature\b/i.test(String(spellTypeLine ?? ''))) return null
  const actorSeat = seats.find((s) => s.id === actorSeatId && !s.isEliminated)
  if (!actorSeat) return null
  const oppHasLavinia = seats.some((s) => s.id !== actorSeatId && !s.isEliminated
    && (s.battlefieldCards ?? []).some((perm) =>
      cardHasRuleFn(perm, 'laviniaNoncreatureMvRestriction', seats, turnState) === true
      && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState))))
  if (!oppHasLavinia) return null
  const landCount = (actorSeat.battlefieldCards ?? []).filter((p) => /\bLand\b/i.test(String(p.type_line ?? ''))).length
  const mv = Number.isFinite(spellCmc) ? spellCmc : 0
  if (mv > landCount) {
    return `You can't cast noncreature spells with mana value greater than the number of lands you control (${landCount}).`
  }
  return null
}

export function checkManaMazeCastingRestriction(seats, turnState, spellColors, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return null
  const history = turnState?.spellsCastThisTurn
  if (!Array.isArray(history) || history.length === 0) return null
  const lastColors = history[history.length - 1]?.colors
  if (!Array.isArray(lastColors) || lastColors.length === 0) return null
  const curColors = Array.isArray(spellColors) ? spellColors : []
  if (curColors.length === 0) return null
  const shares = curColors.some((c) => lastColors.includes(c))
  if (!shares) return null
  const active = seats.some((s) => !s.isEliminated
    && (s.battlefieldCards ?? []).some((perm) =>
      cardHasRuleFn(perm, 'manaMazeRestriction', seats, turnState) === true
      && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState))))
  return active ? "Players can't cast spells that share a color with the spell most recently cast this turn." : null
}

// ---------------------------------------------------------------------------
// 7. Avenge (#46): track whether any player attacked seatId during their last turn
// ---------------------------------------------------------------------------

function getAttackedHistory(turnState, create = false) {
  if (!turnState || !Object.isExtensible(turnState)) return null
  let rec = turnState[ATTACKED_LAST_TURN_SYM]
  if (!rec && create) {
    rec = { byAttacker: {} }
    Object.defineProperty(turnState, ATTACKED_LAST_TURN_SYM, {
      value: rec, enumerable: true, writable: true, configurable: true,
    })
  }
  return rec ?? null
}

export function recordPlayerTurnStartedForAvenge(turnState, activeSeatId) {
  if (!Number.isSafeInteger(activeSeatId)) return
  const rec = getAttackedHistory(turnState, true)
  if (!rec) return
  const tn = turnState.turnNumber ?? 0
  const prev = rec.byAttacker[activeSeatId]
  if (!prev) {
    rec.byAttacker[activeSeatId] = { prevTurn: -1, prevSeats: [], curTurn: tn, curSeats: [] }
  } else if (prev.curTurn !== tn) {
    rec.byAttacker[activeSeatId] = {
      prevTurn: prev.curTurn,
      prevSeats: [...prev.curSeats],
      curTurn: tn,
      curSeats: [],
    }
  }
}

export function recordAttackedSeatsForAvenge(turnState, attackerSeatId, defenderSeatIds) {
  if (!Number.isSafeInteger(attackerSeatId) || !Array.isArray(defenderSeatIds)) return
  const rec = getAttackedHistory(turnState, true)
  if (!rec) return
  const tn = turnState.turnNumber ?? 0
  let entry = rec.byAttacker[attackerSeatId]
  if (!entry) {
    entry = { prevTurn: -1, prevSeats: [], curTurn: tn, curSeats: [] }
    rec.byAttacker[attackerSeatId] = entry
  } else if (entry.curTurn !== tn) {
    entry = { prevTurn: entry.curTurn, prevSeats: [...entry.curSeats], curTurn: tn, curSeats: [] }
    rec.byAttacker[attackerSeatId] = entry
  }
  for (const defId of defenderSeatIds) {
    if (Number.isSafeInteger(defId) && !entry.curSeats.includes(defId)) {
      entry.curSeats.push(defId)
    }
  }
}

/**
 * True if any player attacked `seatId` during that player's most recent completed turn
 * (or during their previous turn if it's currently their turn; or their last turn if another player's turn).
 */
export function didAnyPlayerAttackSeatDuringTheirLastTurn(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return false
  const rec = getAttackedHistory(turnState, false)
  if (!rec) return false
  const tn = turnState.turnNumber ?? 0
  const activeSeatId = turnState.activeSeatId
  for (const [atkKey, entry] of Object.entries(rec.byAttacker ?? {})) {
    const atkSeatId = Number(atkKey)
    if (atkSeatId === seatId) continue
    // If this attacker is currently taking their turn, "their last turn" is their previous turn (prevSeats).
    // Otherwise, their most recent turn is curSeats (if curTurn < tn) or prevSeats.
    const relevant = atkSeatId === activeSeatId && entry.curTurn === tn
      ? entry.prevSeats
      : entry.curSeats
    if (Array.isArray(relevant) && relevant.includes(seatId)) return true
  }
  return false
}

// ---------------------------------------------------------------------------
// 8. Cobra Trap (#50): noncreature permanent destroyed by opponent's spell/ability this turn
// ---------------------------------------------------------------------------

export function recordNoncreatureDestroyedByOpponent(turnState, victimSeatId) {
  if (!turnState || !Object.isExtensible(turnState) || !Number.isSafeInteger(victimSeatId)) return
  const tn = turnState.turnNumber ?? 0
  const cur = turnState[NONCREATURE_DESTROYED_BY_OPP_SYM]
  const seats = cur && cur.turnNumber === tn ? new Set(cur.seats) : new Set()
  seats.add(victimSeatId)
  Object.defineProperty(turnState, NONCREATURE_DESTROYED_BY_OPP_SYM, {
    value: { turnNumber: tn, seats }, enumerable: true, writable: true, configurable: true,
  })
}

export function wasNoncreatureDestroyedByOpponentThisTurn(turnState, seatId) {
  const cur = turnState?.[NONCREATURE_DESTROYED_BY_OPP_SYM]
  if (!cur || cur.turnNumber !== (turnState?.turnNumber ?? 0)) return false
  return cur.seats instanceof Set && cur.seats.has(seatId)
}

// ---------------------------------------------------------------------------
// 9. Doran, Besieged by Time (#52) & Not of This World (#59) cost reductions
// ---------------------------------------------------------------------------

export function getDoranCostReduction(seats, turnState, actorSeatId, spellCard, spellTypeLine, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(actorSeatId) || typeof cardHasRuleFn !== 'function') return 0
  if (!/\bCreature\b/i.test(String(spellTypeLine ?? ''))) return 0
  const power = Number.parseInt(String(spellCard?.power ?? ''), 10)
  const toughness = Number.parseInt(String(spellCard?.toughness ?? ''), 10)
  if (!Number.isFinite(power) || !Number.isFinite(toughness) || !(toughness > power)) return 0
  const seat = seats.find((s) => s.id === actorSeatId && !s.isEliminated)
  if (!seat) return 0
  let count = 0
  for (const perm of seat.battlefieldCards ?? []) {
    if (cardHasRuleFn(perm, 'doranToughnessOverPowerReduction', seats, turnState) === true
      && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState))) {
      count += 1
    }
  }
  return count
}

export function getNotOfThisWorldReduction(targetStackObject, actorSeatId, seats, turnState, deriveFn) {
  if (!targetStackObject || !Number.isSafeInteger(actorSeatId) || !Array.isArray(seats)) return 0
  const actorSeat = seats.find((s) => s.id === actorSeatId && !s.isEliminated)
  if (!actorSeat) return 0
  const candidateIds = new Set()
  const collectIds = (val) => {
    if (typeof val === 'string') candidateIds.add(val)
    else if (Array.isArray(val)) for (const x of val) collectIds(x)
    else if (val && typeof val === 'object' && typeof val.cardId === 'string') candidateIds.add(val.cardId)
  }
  collectIds(targetStackObject.targetCardId)
  collectIds(targetStackObject.targetCardIds)
  collectIds(targetStackObject.secondTargetCardId)
  collectIds(targetStackObject.thirdTargetCardId)
  for (const t of targetStackObject.declaredTargets ?? []) collectIds(t)
  for (const inst of targetStackObject.instructions ?? []) {
    collectIds(inst?.targetCardId)
    collectIds(inst?.targetCardIds)
    collectIds(inst?.secondTargetCardId)
    for (const t of inst?.declaredTargets ?? []) collectIds(t)
  }
  for (const cardId of candidateIds) {
    const perm = (actorSeat.battlefieldCards ?? []).find((c) => c.id === cardId)
    if (!perm) continue
    const ch = typeof deriveFn === 'function'
      ? deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState)
      : { typeLine: perm.type_line ?? '', power: Number.parseInt(String(perm.power ?? ''), 10) }
    if (/\bCreature\b/i.test(String(ch?.typeLine ?? '')) && Number.isFinite(ch?.power) && ch.power >= 7) {
      return 7
    }
  }
  return 0
}

// ---------------------------------------------------------------------------
// 10. Fisher's Talent (#53) token creation replacement (Fish -> Shark -> Octopus)
// ---------------------------------------------------------------------------

const SHARK_TOKEN = Object.freeze({
  name: 'Shark',
  typeLine: 'Token Creature — Shark',
  power: 3,
  toughness: 3,
  colors: ['U'],
  keywords: [],
})

const OCTOPUS_TOKEN = Object.freeze({
  name: 'Octopus',
  typeLine: 'Token Creature — Octopus',
  power: 8,
  toughness: 8,
  colors: ['U'],
  keywords: [],
})

export function applyFishersTalentTokenReplacement(seats, turnState, seatId, token, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(seatId) || !token || typeof cardHasRuleFn !== 'function') return token
  const seat = seats.find((s) => s.id === seatId && !s.isEliminated)
  if (!seat) return token
  let result = token
  const applied = new Set()
  // CR 614.5: apply each replacement effect at most once; Fish -> Shark -> Octopus at Level 3!
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = false
    const tl = String(result.typeLine ?? result.type_line ?? '')
    for (const perm of seat.battlefieldCards ?? []) {
      if (typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)) continue
      const rawLevel = perm.classLevel && typeof perm.classLevel === 'object' ? perm.classLevel.level : perm.classLevel
      const level = Number.isSafeInteger(rawLevel) ? rawLevel : 1
      if (!applied.has(`${perm.id}:l2`) && level >= 2 && /\bFish\b/i.test(tl)
        && cardHasRuleFn(perm, 'replaceFishTokenWithShark', seats, turnState) === true) {
        applied.add(`${perm.id}:l2`)
        result = { ...SHARK_TOKEN }
        changed = true
        break
      }
      if (!applied.has(`${perm.id}:l3`) && level >= 3 && /\bShark\b/i.test(tl)
        && cardHasRuleFn(perm, 'replaceSharkTokenWithOctopus', seats, turnState) === true) {
        applied.add(`${perm.id}:l3`)
        result = { ...OCTOPUS_TOKEN }
        changed = true
        break
      }
    }
    if (!changed) break
  }
  return result
}

// ---------------------------------------------------------------------------
// 11. Kraven the Hunter (#72): dying creature had greatest power among controller's creatures
// ---------------------------------------------------------------------------

export function wasDyingCreatureGreatestPowerForController(seats, turnState, event, batchEvents, deriveFn) {
  if (!event || !Number.isSafeInteger(event.seatId)) return false
  const lki = (turnState?.lastKnownInformation ?? []).findLast((e) => e.cardId === event.cardId)
  const dyingPower = Number.isFinite(lki?.characteristics?.power) ? lki.characteristics.power
    : Number.isFinite(event.power) ? event.power
      : Number.parseInt(String(event.cardSnapshot?.power ?? ''), 10)
  if (!Number.isFinite(dyingPower)) return false
  const controllerSeat = seats.find((s) => s.id === event.seatId)
  let maxPower = dyingPower
  // Check remaining creatures that player controls on the battlefield
  for (const perm of controllerSeat?.battlefieldCards ?? []) {
    if (perm.id === event.cardId) continue
    const ch = typeof deriveFn === 'function'
      ? deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState)
      : { typeLine: perm.type_line ?? '', power: Number.parseInt(String(perm.power ?? ''), 10) }
    if (/\bCreature\b/i.test(String(ch?.typeLine ?? '')) && Number.isFinite(ch?.power)) {
      if (ch.power > maxPower) maxPower = ch.power
    }
  }
  // Also check other creatures that same player controlled that died in the same simultaneous batch (LKI)
  for (const other of batchEvents ?? []) {
    if (!other || other === event || other.type !== 'creature-died' || other.seatId !== event.seatId) continue
    const oLki = (turnState?.lastKnownInformation ?? []).findLast((e) => e.cardId === other.cardId)
    const oPower = Number.isFinite(oLki?.characteristics?.power) ? oLki.characteristics.power
      : Number.isFinite(other.power) ? other.power
        : Number.parseInt(String(other.cardSnapshot?.power ?? ''), 10)
    if (Number.isFinite(oPower) && oPower > maxPower) maxPower = oPower
  }
  return dyingPower >= maxPower
}

// ---------------------------------------------------------------------------
// 12. Akroma, Vision of Ixidor (#64) keyword list (14 keywords per CR / Oracle)
// ---------------------------------------------------------------------------

export const AKROMA_VISION_KEYWORDS = Object.freeze([
  'flying', 'first strike', 'double strike', 'deathtouch', 'haste', 'hexproof',
  'indestructible', 'lifelink', 'menace', 'protection', 'reach', 'trample',
  'vigilance', 'partner',
])

export function countAkromaKeywords(keywords) {
  if (!Array.isArray(keywords) || keywords.length === 0) return 0
  const lower = keywords.map((k) => String(k).trim().toLowerCase())
  let count = 0
  for (const kw of AKROMA_VISION_KEYWORDS) {
    if (kw === 'protection') {
      if (lower.some((k) => k === 'protection' || k.startsWith('protection from '))) count += 1
    } else if (kw === 'hexproof') {
      if (lower.some((k) => k === 'hexproof' || k.startsWith('hexproof from '))) count += 1
    } else if (kw === 'partner') {
      if (lower.some((k) => k === 'partner' || k.startsWith('partner with ') || k === 'friends forever' || k === "doctor's companion")) count += 1
    } else if (lower.includes(kw)) {
      count += 1
    }
  }
  return count
}

// ---------------------------------------------------------------------------
// 13. Guile (#31): check if controller has Guile counter-spell replacement
// ---------------------------------------------------------------------------

export function hasGuileCounterReplacement(seats, turnState, controllerSeatId, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(controllerSeatId) || typeof cardHasRuleFn !== 'function') return false
  const seat = seats.find((s) => s.id === controllerSeatId && !s.isEliminated)
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((perm) =>
    cardHasRuleFn(perm, 'guileCounterExileAndPlay', seats, turnState) === true
    && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)))
}
