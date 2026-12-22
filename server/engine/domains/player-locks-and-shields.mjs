// Player Locks, Combat Graveyard/Attack Trackers, Damage Shields & Delayed Next-Spell State.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` stays browser-bundle safe.

export const NONBASIC_LAND_SUBTYPES = Object.freeze([
  'Cave', 'Cloud', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Planet',
  'Power-Plant', 'Sphere', 'Tower', 'Town', "Urza's",
])

const GY_THIS_COMBAT_SYM = Symbol.for('mtg.p65d.gyThisCombat')
const SEN_TRIPLETS_SYM = Symbol.for('mtg.p65d.senTriplets')
const ZEVLOR_NEXT_SPELL_SYM = Symbol.for('mtg.p65d.zevlorNextSpell')
const SHADOWBANE_SHIELDS_SYM = Symbol.for('mtg.p65d.shadowbaneShields')
const FALLEN_DAMAGED_SYM = Symbol.for('mtg.p65d.fallenDamaged')

// ---------------------------------------------------------------------------
// 1. Sen Triplets (#69): opponent locked out of spells/abilities + controller may play/cast from their hand
// ---------------------------------------------------------------------------

export function addSenTripletsLock(turnState, controllerSeatId, targetSeatId) {
  if (!turnState || !Number.isSafeInteger(controllerSeatId) || !Number.isSafeInteger(targetSeatId)) return
  const list = Array.isArray(turnState[SEN_TRIPLETS_SYM]) ? [...turnState[SEN_TRIPLETS_SYM]] : []
  list.push({
    controllerSeatId,
    targetSeatId,
    turnNumber: turnState.turnNumber ?? 1,
  })
  turnState[SEN_TRIPLETS_SYM] = list
}

export function getActiveSenTripletsEntries(turnState) {
  const list = turnState?.[SEN_TRIPLETS_SYM]
  if (!Array.isArray(list) || list.length === 0) return []
  const turn = turnState.turnNumber ?? 1
  return list.filter((e) => e && e.turnNumber === turn)
}

export function isSenTripletsLockedPlayer(seatId, turnState) {
  if (!Number.isSafeInteger(seatId)) return false
  return getActiveSenTripletsEntries(turnState).some((e) => e.targetSeatId === seatId)
}

export function canPlayFromSenTripletsHand(actorSeatId, ownerSeatId, turnState) {
  if (!Number.isSafeInteger(actorSeatId) || !Number.isSafeInteger(ownerSeatId)) return false
  return getActiveSenTripletsEntries(turnState).some((e) => e.controllerSeatId === actorSeatId && e.targetSeatId === ownerSeatId)
}

// ---------------------------------------------------------------------------
// 2. Storrev, Devkarin Lich (#66): track cards put into graveyard during this combat
// ---------------------------------------------------------------------------

const COMBAT_STEP_SET = new Set([
  'beginningofcombat', 'declareattackers', 'declareblockers', 'firststrikedamage', 'combatdamage', 'endofcombat',
  'beginning_of_combat', 'declare_attackers', 'declare_blockers', 'first_strike_damage', 'combat_damage', 'end_of_combat',
])

export function isInCombatPhase(turnState) {
  return COMBAT_STEP_SET.has(String(turnState?.step ?? '').toLowerCase())
}

export function recordPutIntoGraveyardThisCombat(turnState, cardId) {
  if (!turnState || typeof cardId !== 'string' || !isInCombatPhase(turnState)) return
  const set = turnState[GY_THIS_COMBAT_SYM] instanceof Set ? new Set(turnState[GY_THIS_COMBAT_SYM]) : new Set()
  set.add(cardId)
  turnState[GY_THIS_COMBAT_SYM] = set
}

export function wasPutIntoGraveyardThisCombat(turnState, cardId) {
  if (!turnState || typeof cardId !== 'string') return false
  const set = turnState[GY_THIS_COMBAT_SYM]
  return set instanceof Set && set.has(cardId)
}

export function clearPutIntoGraveyardThisCombat(turnState) {
  if (!turnState) return
  if (turnState[GY_THIS_COMBAT_SYM]) delete turnState[GY_THIS_COMBAT_SYM]
}

// ---------------------------------------------------------------------------
// 3. Territorial Hellkite (#46): track last combat's attacked opponent per creature
// ---------------------------------------------------------------------------

export function recordLastCombatAttackedOpponent(turnState, card, defenderSeatId) {
  if (!card || !Number.isSafeInteger(defenderSeatId)) return
  card.lastCombatAttacked = {
    seatId: defenderSeatId,
    turnNumber: turnState?.turnNumber ?? 1,
    exits: card.battlefieldExits ?? 0,
  }
}

export function clearLastCombatAttackedOnUnattacked(seat, turnState, attackedIds) {
  if (!seat) return
  for (const card of seat.battlefieldCards ?? []) {
    if (!attackedIds.has(card.id) && card.lastCombatAttacked) {
      delete card.lastCombatAttacked
    }
  }
}

export function getLastCombatAttackedSeatId(card) {
  if (!card?.lastCombatAttacked) return null
  if (card.lastCombatAttacked.exits !== (card.battlefieldExits ?? 0)) return null
  return Number.isSafeInteger(card.lastCombatAttacked.seatId) ? card.lastCombatAttacked.seatId : null
}

// ---------------------------------------------------------------------------
// 4. The Fallen (#33): track opponents & planeswalkers this permanent dealt damage to this game
// ---------------------------------------------------------------------------

export function recordFallenDamagedRecipient(turnState, sourceCard, targetSeatId, targetCard, targetTypeLine) {
  if (!turnState || !sourceCard?.id) return
  const hasPlayer = Number.isSafeInteger(targetSeatId)
  const isPw = Boolean(targetCard && /\bPlaneswalker\b/i.test(String(targetTypeLine ?? targetCard.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]))
  if (!hasPlayer && !isPw) return
  const exits = sourceCard.battlefieldExits ?? 0
  const key = `${sourceCard.id}:${exits}`
  const prev = turnState[FALLEN_DAMAGED_SYM]
  const map = prev && typeof prev === 'object' ? { ...prev } : {}
  const cur = map[key]
    ? { exits, seatIds: [...map[key].seatIds], planeswalkers: [...map[key].planeswalkers] }
    : { exits, seatIds: [], planeswalkers: [] }
  if (hasPlayer && !cur.seatIds.includes(targetSeatId)) {
    cur.seatIds.push(targetSeatId)
  }
  if (isPw) {
    const pwExits = targetCard.battlefieldExits ?? 0
    if (!cur.planeswalkers.some((p) => p.cardId === targetCard.id && p.exits === pwExits)) {
      cur.planeswalkers.push({ cardId: targetCard.id, exits: pwExits })
    }
  }
  map[key] = cur
  turnState[FALLEN_DAMAGED_SYM] = map
}

export function getFallenDamagedRecord(turnState, sourceCard) {
  if (!turnState || !sourceCard?.id) return null
  const exits = sourceCard.battlefieldExits ?? 0
  return turnState[FALLEN_DAMAGED_SYM]?.[`${sourceCard.id}:${exits}`] ?? null
}

// ---------------------------------------------------------------------------
// 5. Shadowbane (#28): one-shot chosen-source damage prevention shield with black-source life gain
// ---------------------------------------------------------------------------

export function addShadowbaneShield(turnState, { controllerSeatId, sourceCardId, sourceName, chosenSourceCardId, chosenSourceExits }) {
  if (!turnState || !Number.isSafeInteger(controllerSeatId) || typeof chosenSourceCardId !== 'string') return
  const list = Array.isArray(turnState[SHADOWBANE_SHIELDS_SYM]) ? [...turnState[SHADOWBANE_SHIELDS_SYM]] : []
  list.push({
    controllerSeatId,
    sourceCardId,
    sourceName,
    chosenSourceCardId,
    chosenSourceExits,
    turnNumber: turnState.turnNumber ?? 1,
    used: false,
  })
  turnState[SHADOWBANE_SHIELDS_SYM] = list
}

export function consumeShadowbaneShield(turnState, { damageSourceCardId, damageSourceExits, damageSourceColors, targetSeatId, targetPermanentControllerSeatId, targetIsCreature }) {
  const list = turnState?.[SHADOWBANE_SHIELDS_SYM]
  if (!Array.isArray(list) || list.length === 0 || typeof damageSourceCardId !== 'string') return null
  const turn = turnState.turnNumber ?? 1
  for (const shield of list) {
    if (!shield || shield.used || shield.turnNumber !== turn) continue
    if (shield.chosenSourceCardId !== damageSourceCardId) continue
    if (Number.isSafeInteger(shield.chosenSourceExits) && Number.isSafeInteger(damageSourceExits) && shield.chosenSourceExits !== damageSourceExits) continue
    const matchesRecipient = targetSeatId === shield.controllerSeatId
      || (targetIsCreature && targetPermanentControllerSeatId === shield.controllerSeatId)
    if (!matchesRecipient) continue
    shield.used = true
    const isBlack = Array.isArray(damageSourceColors) && damageSourceColors.some((c) => String(c).toUpperCase() === 'B')
    return { controllerSeatId: shield.controllerSeatId, gainLife: isBlack }
  }
  return null
}

// ---------------------------------------------------------------------------
// 6. Wonderscape Sage (#81): check whether a land has a nonbasic land type
// ---------------------------------------------------------------------------

export function hasNonbasicLandType(card, characteristics) {
  const typeLine = String(characteristics?.typeLine ?? card?.type_line ?? '')
  const parts = typeLine.split('//', 1)[0].split(/\s+[—-]\s+/)
  if (parts.length < 2) return false
  const subPart = parts.slice(1).join(' ')
  return NONBASIC_LAND_SUBTYPES.some((st) => {
    const esc = st.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`\\b${esc}\\b`, 'i').test(subPart)
  })
}

// ---------------------------------------------------------------------------
// 7. Zevlor, Elturel Exile (#87): delayed next-spell trigger storage
// ---------------------------------------------------------------------------

export function registerZevlorNextSpell(turnState, { controllerSeatId, sourceCardId, sourceName }) {
  if (!turnState || !Number.isSafeInteger(controllerSeatId)) return
  const list = Array.isArray(turnState[ZEVLOR_NEXT_SPELL_SYM]) ? [...turnState[ZEVLOR_NEXT_SPELL_SYM]] : []
  list.push({
    controllerSeatId,
    sourceCardId,
    sourceName: sourceName ?? 'Zevlor, Elturel Exile',
    turnNumber: turnState.turnNumber ?? 1,
    consumed: false,
  })
  turnState[ZEVLOR_NEXT_SPELL_SYM] = list
}

export function consumeMatchingZevlorTriggers(turnState, controllerSeatId) {
  const list = turnState?.[ZEVLOR_NEXT_SPELL_SYM]
  if (!Array.isArray(list) || list.length === 0) return []
  const turn = turnState.turnNumber ?? 1
  const matched = []
  for (const entry of list) {
    if (!entry || entry.consumed || entry.turnNumber !== turn || entry.controllerSeatId !== controllerSeatId) continue
    entry.consumed = true
    matched.push(entry)
  }
  return matched
}

// ---------------------------------------------------------------------------
// 8. Tazri, Stalwart Survivor (#80): check if controller has Tazri static
// ---------------------------------------------------------------------------

export function seatHasTazriManaGrant(seat, seats, turnState, cardHasRuleFn, hasLostFn) {
  if (!seat || typeof cardHasRuleFn !== 'function') return false
  return (seat.battlefieldCards ?? []).some((perm) =>
    cardHasRuleFn(perm, 'tazriGrantCreatureAbilityMana', seats, turnState) === true
    && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)))
}
