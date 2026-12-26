import { NONCREATURE_SUBTYPES } from '../object-characteristics.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../../rules-state/rules-counters.mjs'

// Complex One-Offs, Multi-Effect Spells & Final Feasible Remainder.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` stays 100% browser-bundle safe.
// All per-turn / cross-turn state uses enumerable Symbol.for keys on `turnState` so `{ ...turnState }`
// step transitions preserve them while JSON snapshots remain untouched (RV42).
// All battlefield scans called from `deriveCardCharacteristics` use O(1) fast-path guards first.


const P65F_STATE_SYM = Symbol.for('mtg.p65f.state')

function getP65fState(turnState, create = false) {
  if (!turnState || typeof turnState !== 'object') return null
  const existing = turnState[P65F_STATE_SYM]
  if (existing && typeof existing === 'object') return existing
  if (!create || !Object.isExtensible(turnState)) return null
  const fresh = {
    attackedSeatsByTurn: new Map(), // turnNumber -> Set<seatId>
    attackedCardsByTurn: new Map(), // turnNumber -> Set<`${cardId}\0${exits}`>
    nonZombieDiedTurn: -1,
    globalNoncreatureSpellCountByTurn: new Map(), // turnNumber -> number
    dragonWhelpCountsByTurn: new Map(), // turnNumber -> Map<`${cardId}\0${exits}`, number>
    islandSanctuaryShields: [], // Array<{ seatId, grantedTurnNumber, expiresOnSeatTurn: seatId }>
    ragingRiver: null, // { turnNumber, pilesBySeat: Map<seatId, { left: Set<string>, right: Set<string> }>, attackerChoice: Map<string, 'left'|'right'> }
    silhouetteShields: [], // Array<{ turnNumber, cardId, cardExits }>
    soulEchoShields: [], // Array<{ protectedSeatId, sourceCardId, sourceExits, grantedTurnNumber }>
    tauntEntries: [], // Array<{ targetSeatId, mustAttackSeatId, grantedTurnNumber, activeTurnNumber: number|null }>
    forcedNonWallAttackSets: [], // Array<{ turnNumber, activeSeatId, cardKeys: Set<string>, onlyControlledSinceTurnStart: boolean }>
    weftwalkingUsedTurnBySeat: new Map(), // seatId -> turnNumber
  }
  Object.defineProperty(turnState, P65F_STATE_SYM, {
    value: fresh,
    enumerable: true,
    configurable: true,
    writable: true,
  })
  return fresh
}

function activeRuleOnPerm(perm, key, seats, turnState, cardHasRuleFn, hasLostFn) {
  if (!perm || typeof cardHasRuleFn !== 'function') return false
  if (cardHasRuleFn(perm, key, seats, turnState) !== true) return false
  if (typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)) return false
  return true
}

function anyBattlefieldHasRule(seats, turnState, key, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return false
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (activeRuleOnPerm(perm, key, seats, turnState, cardHasRuleFn, hasLostFn)) return true
    }
  }
  return false
}

function seatBattlefieldHasRule(seats, turnState, seatId, key, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(seatId) || typeof cardHasRuleFn !== 'function') return false
  const seat = seats.find((s) => s.id === seatId && !s.isEliminated)
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((perm) =>
    activeRuleOnPerm(perm, key, seats, turnState, cardHasRuleFn, hasLostFn))
}

function opponentBattlefieldHasRule(seats, turnState, seatId, key, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(seatId) || typeof cardHasRuleFn !== 'function') return false
  for (const seat of seats) {
    if (seat.isEliminated || seat.id === seatId) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (activeRuleOnPerm(perm, key, seats, turnState, cardHasRuleFn, hasLostFn)) return true
    }
  }
  return false
}

function countBattlefieldWithRule(seats, turnState, key, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return 0
  let count = 0
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (activeRuleOnPerm(perm, key, seats, turnState, cardHasRuleFn, hasLostFn)) count += 1
    }
  }
  return count
}

function getControllerSeatOf(seats, cardId) {
  for (const seat of seats ?? []) {
    if ((seat.battlefieldCards ?? []).some((c) => c.id === cardId)) return seat
  }
  return null
}

function turnNum(turnState) {
  return Number.isSafeInteger(turnState?.turnNumber) ? turnState.turnNumber : 1
}

// ============================================================================
// 1. Turn-history recorders (attacked seats/cards, non-Zombie deaths, turn/upkeep expirations)
// ============================================================================

export function recordP65fAttackersDeclared(turnState, seatId, attackerCards) {
  const st = getP65fState(turnState, true)
  if (!st || !Number.isSafeInteger(seatId)) return
  const t = turnNum(turnState)
  if (!st.attackedSeatsByTurn.has(t)) st.attackedSeatsByTurn.set(t, new Set())
  st.attackedSeatsByTurn.get(t).add(seatId)
  if (!st.attackedCardsByTurn.has(t)) st.attackedCardsByTurn.set(t, new Set())
  const cardSet = st.attackedCardsByTurn.get(t)
  for (const card of attackerCards ?? []) {
    if (card?.id) cardSet.add(`${card.id}\0${card.battlefieldExits ?? 0}`)
  }
}

export function didSeatAttackThisTurnP65f(turnState, seatId) {
  const st = getP65fState(turnState, false)
  if (!st || !Number.isSafeInteger(seatId)) return false
  return st.attackedSeatsByTurn.get(turnNum(turnState))?.has(seatId) === true
}

export function didCreatureAttackThisTurnP65f(turnState, card) {
  const st = getP65fState(turnState, false)
  if (!st || !card?.id) return false
  const t = turnNum(turnState)
  return st.attackedCardsByTurn.get(t)?.has(`${card.id}\0${card.battlefieldExits ?? 0}`) === true
}

export function noteP65fCreatureDied(turnState, event) {
  if (!turnState || !event) return
  const typeLine = String(event.typeLine ?? event.card?.type_line ?? '')
  const sub = typeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''
  const isZombie = event.allCreatureTypes === true || /\bZombie\b/i.test(sub)
  if (!isZombie) {
    const st = getP65fState(turnState, true)
    if (st) st.nonZombieDiedTurn = turnNum(turnState)
  }
}

export function didNonZombieCreatureDieThisTurn(turnState) {
  const st = getP65fState(turnState, false)
  return Boolean(st && st.nonZombieDiedTurn === turnNum(turnState))
}

export function noteP65fTurnBegan(turnState, activeSeatId) {
  const st = getP65fState(turnState, false)
  if (!st || !Number.isSafeInteger(activeSeatId)) return
  const t = turnNum(turnState)
  // Expire Island Sanctuary shields at the beginning of that player's next turn.
  st.islandSanctuaryShields = st.islandSanctuaryShields.filter(
    (entry) => !(entry.seatId === activeSeatId && t > entry.grantedTurnNumber),
  )
  // Activate Taunt entries whose target player's next turn just began, and prune expired ones.
  const nextTaunt = []
  for (const entry of st.tauntEntries) {
    if (entry.activeTurnNumber !== null) {
      if (entry.activeTurnNumber === t) nextTaunt.push(entry)
      continue
    }
    if (entry.targetSeatId === activeSeatId && t > entry.grantedTurnNumber) {
      nextTaunt.push({ ...entry, activeTurnNumber: t })
    } else {
      nextTaunt.push(entry)
    }
  }
  st.tauntEntries = nextTaunt
}

export function noteP65fUpkeepBegan(turnState, activeSeatId) {
  const st = getP65fState(turnState, false)
  if (!st || !Number.isSafeInteger(activeSeatId)) return
  const t = turnNum(turnState)
  // Soul Echo damage-replacement shield lasts "until your next upkeep".
  st.soulEchoShields = st.soulEchoShields.filter(
    (entry) => !(entry.protectedSeatId === activeSeatId && t > entry.grantedTurnNumber),
  )
}

export function noteP65fCombatEnded(turnState) {
  const st = getP65fState(turnState, false)
  if (st) st.ragingRiver = null
}

// ============================================================================
// 2. #1 Angelic Arbiter
// ============================================================================

function hasSeatCastSpellThisTurn(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  if (Array.isArray(turnState.spellsCastThisTurn)) {
    return turnState.spellsCastThisTurn.some((e) => e?.seatId === seatId)
  }
  if (turnState.spellsCastThisTurn && typeof turnState.spellsCastThisTurn === 'object') {
    const count = turnState.spellsCastThisTurn[seatId] ?? turnState.spellsCastThisTurn[String(seatId)]
    if (Number.isSafeInteger(count) && count > 0) return true
  }
  if (turnState.spellsCastBySeatThisTurn && typeof turnState.spellsCastBySeatThisTurn === 'object') {
    const count = turnState.spellsCastBySeatThisTurn[seatId] ?? turnState.spellsCastBySeatThisTurn[String(seatId)]
    if (Number.isSafeInteger(count) && count > 0) return true
  }
  if (Array.isArray(turnState.spellsCastHistoryThisTurn)) {
    return turnState.spellsCastHistoryThisTurn.some((e) => e?.seatId === seatId)
  }
  return false
}

export function getAngelicArbiterAttackError(seats, turnState, attackerSeatId, cardHasRuleFn, hasLostFn) {
  if (!hasSeatCastSpellThisTurn(turnState, attackerSeatId)) {
    return null
  }
  if (!opponentBattlefieldHasRule(seats, turnState, attackerSeatId, 'angelicArbiterRule', cardHasRuleFn, hasLostFn)) {
    return null
  }
  return "Angelic Arbiter prevents you from attacking with creatures because you cast a spell this turn."
}

export function getAngelicArbiterCastError(seats, turnState, casterSeatId, cardHasRuleFn, hasLostFn) {
  if (!didSeatAttackThisTurnP65f(turnState, casterSeatId)) {
    return null
  }
  if (!opponentBattlefieldHasRule(seats, turnState, casterSeatId, 'angelicArbiterRule', cardHasRuleFn, hasLostFn)) {
    return null
  }
  return "Angelic Arbiter prevents you from casting spells because you attacked with a creature this turn."
}

// ============================================================================
// 3. #9 Diligent Zookeeper & #68 Zinnia, Valley's Voice (O(1)-guarded Layer 7c)
// ============================================================================

function countDistinctCreatureTypes(typeLine) {
  const subPart = String(typeLine ?? '').split(/\s+[—-]\s+/, 2)[1] ?? ''
  if (!subPart.trim()) return 0
  const seen = new Set()
  for (const raw of subPart.trim().split(/\s+/)) {
    if (!raw) continue
    if (NONCREATURE_SUBTYPES.has(raw)) continue
    seen.add(raw.toLocaleLowerCase('en'))
  }
  return seen.size
}

function getBasePowerOfCreature(card, turnState) {
  if (!card) return null
  // Check Layer 7b continuous effects setting basePower on this card.
  let base = null
  const effects = turnState?.continuousEffects ?? []
  const exits = card.battlefieldExits ?? 0
  let bestTs = -Infinity
  for (const eff of effects) {
    if (!eff || eff.targetCardId !== card.id) continue
    if (eff.targetBattlefieldExits !== undefined && eff.targetBattlefieldExits !== exits) continue
    const op = eff.operation
    if ((op?.type === 'setBasePowerToughness' || op?.type === 'setPowerToughness') && Number.isSafeInteger(op.power)) {
      const ts = eff.timestamp ?? 0
      if (ts >= bestTs) {
        bestTs = ts
        base = op.power
      }
    } else if (op?.type === 'setBasePower' && Number.isSafeInteger(op.power)) {
      const ts = eff.timestamp ?? 0
      if (ts >= bestTs) {
        bestTs = ts
        base = op.power
      }
    }
  }
  if (base !== null) return base
  const raw = card.power ?? card.card_faces?.[card.isTransformed ? 1 : 0]?.power
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && /^-?\d+$/.test(raw.trim())) return Number.parseInt(raw.trim(), 10)
  return null
}

export function applyP65fCreatureModifiers(card, derived, seats, turnState, cardHasRuleFn, hasLostFn) {
  if (!card || !derived || !Array.isArray(seats) || derived.power === null || derived.toughness === null) return
  if (!/\bCreature\b/i.test(String(derived.typeLine ?? ''))) return
  const controllerSeat = getControllerSeatOf(seats, card.id)
  if (!controllerSeat) return

  // (a) Diligent Zookeeper (#9): Each non-Human creature you control gets +1/+1 for each of its creature types, max 10.
  const subPart = String(derived.typeLine ?? '').split(/\s+[—-]\s+/, 2)[1] ?? ''
  const isHuman = derived.allCreatureTypes === true || /\bHuman\b/i.test(subPart)
  if (!isHuman) {
    let zooCount = 0
    for (const perm of controllerSeat.battlefieldCards ?? []) {
      if (!perm.copiedCard && !perm.isTransformed && !/creature types/i.test(perm.oracle_text ?? '')) continue
      if (activeRuleOnPerm(perm, 'diligentZookeeperStatic', seats, turnState, cardHasRuleFn, hasLostFn)) {
        zooCount += 1
      }
    }
    if (zooCount > 0) {
      const bonus = Math.min(10, countDistinctCreatureTypes(derived.typeLine))
      if (bonus > 0) {
        derived.power += bonus * zooCount
        derived.toughness += bonus * zooCount
      }
    }
  }

  // (b) Zinnia, Valley's Voice (#68): +X/+0 where X is number of other creatures you control with base power 1.
  if (activeRuleOnPerm(card, 'zinniaBasePowerOneBonus', seats, turnState, cardHasRuleFn, hasLostFn)) {
    let baseOneCount = 0
    for (const perm of controllerSeat.battlefieldCards ?? []) {
      if (!perm || perm.id === card.id) continue
      const front = String(perm.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
      // Check if perm is a creature (either printed or animated via continuousEffects)
      const isAnimatedCreature = (turnState?.continuousEffects ?? []).some(
        (e) => e?.targetCardId === perm.id
          && (e.operation?.type === 'addTypes' || e.operation?.type === 'setTypes' || e.operation?.type === 'animate')
          && (Array.isArray(e.operation?.types) ? e.operation.types.includes('Creature') : e.operation?.type === 'animate'),
      )
      if (!/\bCreature\b/i.test(front) && !isAnimatedCreature) continue
      if (getBasePowerOfCreature(perm, turnState) === 1) {
        baseOneCount += 1
      }
    }
    if (baseOneCount > 0) {
      derived.power += baseOneCount
    }
  }
}

// ============================================================================
// 4. #13 Everlasting Torment, #14 Firesong and Sunspeaker, #16 Ghostly Flame,
//    #34 Questing Beast, #40 Silhouette, #43 Soul Echo, #62 Wall of Shadows, #69 Bitter Feud
// ============================================================================

export function hasAllDamageWither(seats, turnState, cardHasRuleFn, hasLostFn) {
  return anyBattlefieldHasRule(seats, turnState, 'allDamageWither', cardHasRuleFn, hasLostFn)
}

export function isGhostlyFlameColorlessDamageSource(seats, turnState, sourceCard, sourceChars, cardHasRuleFn, hasLostFn) {
  if (!sourceCard) return false
  const colors = sourceChars?.colors ?? sourceCard?.colors ?? []
  if (!colors.some((c) => c === 'B' || c === 'R' || String(c).toLowerCase() === 'black' || String(c).toLowerCase() === 'red')) {
    return false
  }
  return anyBattlefieldHasRule(seats, turnState, 'ghostlyFlameColorlessDamage', cardHasRuleFn, hasLostFn)
}

export function hasRedInstantSorceryLifelink(seats, turnState, controllerSeatId, sourceCard, sourceChars, cardHasRuleFn, hasLostFn) {
  if (!sourceCard || !Number.isSafeInteger(controllerSeatId)) return false
  const tl = String(sourceChars?.typeLine ?? sourceCard.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
  if (!/\b(?:Instant|Sorcery)\b/i.test(tl)) return false
  const colors = sourceChars?.colors ?? sourceCard.colors ?? []
  const isRed = colors.some((c) => c === 'R' || String(c).toLowerCase() === 'red')
  if (!isRed) return false
  return seatBattlefieldHasRule(seats, turnState, controllerSeatId, 'redInstantSorceryLifelink', cardHasRuleFn, hasLostFn)
}

export function isQuestingBeastCombatDamageUnpreventable(seats, turnState, damageEvent, cardHasRuleFn, hasLostFn) {
  if (!damageEvent || damageEvent.combatDamage !== true || damageEvent.sourceIsCreature !== true) return false
  const srcSeatId = damageEvent.sourceControllerSeatId
  if (!Number.isSafeInteger(srcSeatId)) return false
  return seatBattlefieldHasRule(seats, turnState, srcSeatId, 'combatDamageByYourCreaturesCantBePrevented', cardHasRuleFn, hasLostFn)
}

export function registerSilhouetteShield(turnState, card) {
  const st = getP65fState(turnState, true)
  if (!st || !card?.id) return
  st.silhouetteShields.push({
    turnNumber: turnNum(turnState),
    cardId: card.id,
    cardExits: card.battlefieldExits ?? 0,
  })
}

export function isDamagePreventedBySilhouette(seats, turnState, damageEvent, stackObject) {
  if (!damageEvent || damageEvent.combatDamage === true) return false
  if (typeof damageEvent.targetCardId !== 'string') return false
  const st = getP65fState(turnState, false)
  if (!st || st.silhouetteShields.length === 0) return false
  const t = turnNum(turnState)
  if (!st.silhouetteShields.some((s) => s.turnNumber === t && s.cardId === damageEvent.targetCardId)) {
    return false
  }
  // Check if the resolving spell or ability targets that creature
  const activeStack = stackObject ?? turnState?.resolvingStackObject ?? (turnState?.stack ?? []).at(-1)
  if (!activeStack) return false
  const targets = Array.isArray(activeStack.targets) ? activeStack.targets : []
  const targetsCreature = targets.some((tgt) => tgt?.cardId === damageEvent.targetCardId)
    || activeStack.targetCardId === damageEvent.targetCardId
  if (!targetsCreature) return false
  let targetCard = null
  for (const s of seats ?? []) {
    const found = (s.battlefieldCards ?? []).find((c) => c.id === damageEvent.targetCardId)
    if (found) { targetCard = found; break }
  }
  const exits = targetCard?.battlefieldExits ?? 0
  return st.silhouetteShields.some(
    (s) => s.turnNumber === t && s.cardId === damageEvent.targetCardId && s.cardExits === exits,
  )
}

export function registerSoulEchoShield(turnState, protectedSeatId, sourceCard) {
  const st = getP65fState(turnState, true)
  if (!st || !Number.isSafeInteger(protectedSeatId) || !sourceCard?.id) return
  st.soulEchoShields.push({
    protectedSeatId,
    sourceCardId: sourceCard.id,
    sourceExits: sourceCard.battlefieldExits ?? 0,
    grantedTurnNumber: turnNum(turnState),
  })
}

export function applySoulEchoDamageReplacement(seats, turnState, damageEvent, events) {
  if (!damageEvent || !Number.isSafeInteger(damageEvent.targetSeatId) || (damageEvent.amount ?? 0) <= 0) {
    return 0
  }
  const st = getP65fState(turnState, false)
  if (!st || st.soulEchoShields.length === 0) return 0
  let totalPrevented = 0
  let remaining = damageEvent.amount
  for (const shield of st.soulEchoShields) {
    if (remaining <= 0) break
    if (shield.protectedSeatId !== damageEvent.targetSeatId) continue
    let sourceCard = null
    let sourceSeat = null
    for (const s of seats ?? []) {
      const found = (s.battlefieldCards ?? []).find(
        (c) => c.id === shield.sourceCardId && (c.battlefieldExits ?? 0) === shield.sourceExits,
      )
      if (found) {
        sourceCard = found
        sourceSeat = s
        break
      }
    }
    if (!sourceCard) continue
    const echoCount = getCounterAmount(sourceCard, 'echo')
    if (echoCount <= 0) continue
    const removed = Math.min(remaining, echoCount)
    adjustPermanentCounter(sourceCard, 'echo', -removed)
    const left = getCounterAmount(sourceCard, 'echo')
    if (Array.isArray(events)) {
      events.push({
        type: 'counter-removed',
        cardId: sourceCard.id,
        seatId: sourceSeat.id,
        counterType: 'echo',
        amount: removed,
        remaining: left,
      })
    }
    remaining -= removed
    totalPrevented += removed
  }
  return totalPrevented
}

export function getBitterFeudMultiplier(seats, turnState, damageEvent, cardHasRuleFn, hasLostFn) {
  if (!damageEvent || !Array.isArray(seats)) return 1
  const srcSeatId = damageEvent.sourceControllerSeatId
  if (!Number.isSafeInteger(srcSeatId)) return 1
  let dstSeatId = Number.isSafeInteger(damageEvent.targetSeatId) ? damageEvent.targetSeatId : null
  if (dstSeatId === null && typeof damageEvent.targetCardId === 'string') {
    dstSeatId = getControllerSeatOf(seats, damageEvent.targetCardId)?.id ?? null
  }
  if (!Number.isSafeInteger(dstSeatId) || srcSeatId === dstSeatId) return 1
  let mult = 1
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (!Number.isSafeInteger(perm.chosenPlayerSeatId) || !Number.isSafeInteger(perm.secondChosenPlayerSeatId)) continue
      if (!activeRuleOnPerm(perm, 'bitterFeudStatic', seats, turnState, cardHasRuleFn, hasLostFn)) continue
      const a = perm.chosenPlayerSeatId
      const b = perm.secondChosenPlayerSeatId
      if ((srcSeatId === a && dstSeatId === b) || (srcSeatId === b && dstSeatId === a)) {
        mult = Math.min(64, mult * 2)
      }
    }
  }
  return mult
}

export function isWallOfShadowsBlockingDamagePrevented(seats, turnState, damageEvent, cardHasRuleFn, hasLostFn) {
  if (!damageEvent || typeof damageEvent.targetCardId !== 'string' || typeof damageEvent.sourceCardId !== 'string') {
    return false
  }
  // Check if targetCard is currently blocking sourceCardId in combat first (O(1) when not in combat).
  const isBlocking = (turnState?.blockers ?? []).some(
    (b) => b.cardId === damageEvent.targetCardId && b.attackerId === damageEvent.sourceCardId,
  )
  if (!isBlocking) return false
  let targetCard = null
  for (const s of seats ?? []) {
    const found = (s.battlefieldCards ?? []).find((c) => c.id === damageEvent.targetCardId)
    if (found) { targetCard = found; break }
  }
  return Boolean(targetCard && activeRuleOnPerm(targetCard, 'preventDamageFromBlockedCreatures', seats, turnState, cardHasRuleFn, hasLostFn))
}

export function isWallOnlyTargetDeclaration(targetDecl) {
  if (!targetDecl || typeof targetDecl !== 'object') return false
  // Must target a permanent/creature specifically restricted to subtype 'Wall'
  if (typeof targetDecl.requireSubtype === 'string' && targetDecl.requireSubtype.toLowerCase() === 'wall') {
    return true
  }
  const where = targetDecl.where
  if (where && typeof where === 'object') {
    if (typeof where.subtype === 'string' && where.subtype.toLowerCase() === 'wall') return true
    if (Array.isArray(where.allOf) && where.allOf.some((w) => typeof w?.subtype === 'string' && w.subtype.toLowerCase() === 'wall')) {
      return true
    }
  }
  return false
}

// ============================================================================
// 5. #21 Island Sanctuary, #30 Okk, #35 Raging River, #50 Taunt, #61 Viashino Bey, #73 Floodtide Serpent
// ============================================================================

export function registerIslandSanctuaryShield(turnState, seatId) {
  const st = getP65fState(turnState, true)
  if (!st || !Number.isSafeInteger(seatId)) return
  st.islandSanctuaryShields.push({
    seatId,
    grantedTurnNumber: turnNum(turnState),
  })
}

export function hasIslandSanctuaryActive(turnState, defenderSeatId) {
  const st = getP65fState(turnState, false)
  if (!st || !Number.isSafeInteger(defenderSeatId)) return false
  return st.islandSanctuaryShields.some((entry) => entry.seatId === defenderSeatId)
}

export function getIslandSanctuaryAttackError(turnState, attackerChars, defenderSeatId, defenderCardId) {
  // Island Sanctuary protects the player, not planeswalkers or battles (CR 508.1d).
  if (typeof defenderCardId === 'string' && defenderCardId.length > 0) return null
  if (!hasIslandSanctuaryActive(turnState, defenderSeatId)) return null
  const kws = (attackerChars?.keywords ?? []).map((k) => String(k).toLocaleLowerCase('en'))
  if (kws.includes('flying') || kws.includes('islandwalk')) return null
  return 'Island Sanctuary prevents creatures without flying or islandwalk from attacking that player.'
}

export function setRagingRiverCombat(turnState, pilesBySeat, attackerChoice) {
  const st = getP65fState(turnState, true)
  if (!st) return
  const currentTurn = turnNum(turnState)
  const existing = Array.isArray(st.ragingRivers)
    ? st.ragingRivers.filter((entry) => entry.turnNumber === currentTurn)
    : []
  existing.push({
    turnNumber: currentTurn,
    pilesBySeat, // Map<seatId, { left: Set<string>, right: Set<string> }>
    attackerChoice, // Map<cardId, 'left' | 'right'>
  })
  st.ragingRivers = existing
}

export function canBlockUnderRagingRiver(turnState, blocker, blockerChars, attacker, defendingSeatId) {
  const st = getP65fState(turnState, false)
  const currentTurn = turnNum(turnState)
  const rivers = Array.isArray(st?.ragingRivers)
    ? st.ragingRivers.filter((entry) => entry.turnNumber === currentTurn)
    : []
  if (rivers.length === 0) return true
  const blockerHasFlying = (blockerChars?.keywords ?? []).some(
    (k) => String(k).toLocaleLowerCase('en') === 'flying',
  )
  if (blockerHasFlying) return true
  for (const rr of rivers) {
    const chosenLabel = rr.attackerChoice?.get(attacker?.id)
    if (!chosenLabel) continue
    const seatPiles = rr.pilesBySeat?.get(defendingSeatId)
    if (!seatPiles || seatPiles[chosenLabel]?.has(blocker?.id) !== true) return false
  }
  return true
}

export function registerTauntForNextTurn(turnState, targetSeatId, mustAttackSeatId) {
  const st = getP65fState(turnState, true)
  if (!st || !Number.isSafeInteger(targetSeatId) || !Number.isSafeInteger(mustAttackSeatId)) return
  st.tauntEntries.push({
    targetSeatId,
    mustAttackSeatId,
    grantedTurnNumber: turnNum(turnState),
    activeTurnNumber: null,
  })
}

export function getActiveTauntTargetSeats(turnState, activeSeatId) {
  const st = getP65fState(turnState, false)
  if (!st || !Number.isSafeInteger(activeSeatId)) return []
  const t = turnNum(turnState)
  return st.tauntEntries
    .filter((e) => e.targetSeatId === activeSeatId && e.activeTurnNumber === t)
    .map((e) => e.mustAttackSeatId)
}

export function getOkkAttackError(seats, turnState, declaredAttackers, cardHasRuleFn, hasLostFn, getCharsFn) {
  // declaredAttackers: Array<{ card, seat, chars }>
  for (const att of declaredAttackers) {
    if (!activeRuleOnPerm(att.card, 'okkAttackBlockRule', seats, turnState, cardHasRuleFn, hasLostFn)) continue
    const myPower = att.chars?.power
    if (!Number.isSafeInteger(myPower)) return `${att.card.name} can't attack without a creature with greater power also attacking.`
    const hasGreater = declaredAttackers.some(
      (other) => other.card.id !== att.card.id && Number.isSafeInteger(other.chars?.power) && other.chars.power > myPower,
    )
    if (!hasGreater) {
      return `${att.card.name} can't attack unless a creature with greater power also attacks.`
    }
  }
  return null
}

export function getOkkBlockError(seats, turnState, declaredBlockers, cardHasRuleFn, hasLostFn, getCharsFn) {
  // declaredBlockers: Array<{ card, seat, chars }>
  for (const blk of declaredBlockers) {
    if (!activeRuleOnPerm(blk.card, 'okkAttackBlockRule', seats, turnState, cardHasRuleFn, hasLostFn)) continue
    const myPower = blk.chars?.power
    if (!Number.isSafeInteger(myPower)) return `${blk.card.name} can't block without a creature with greater power also blocking.`
    const hasGreater = declaredBlockers.some(
      (other) => other.card.id !== blk.card.id && Number.isSafeInteger(other.chars?.power) && other.chars.power > myPower,
    )
    if (!hasGreater) {
      return `${blk.card.name} can't block unless a creature with greater power also blocks.`
    }
  }
  return null
}

export function hasViashinoBeyAttacking(seats, turnState, declaredAttackers, cardHasRuleFn, hasLostFn) {
  return declaredAttackers.some((att) =>
    activeRuleOnPerm(att.card, 'viashinoBeyRule', seats, turnState, cardHasRuleFn, hasLostFn))
}

export function needsFloodtideSerpentReturnCost(seats, turnState, card, cardHasRuleFn, hasLostFn) {
  return activeRuleOnPerm(card, 'attackCostReturnEnchantment', seats, turnState, cardHasRuleFn, hasLostFn)
}

// ============================================================================
// 6. #37 Rain of Gore, #49 Tajuru Preserver, #64 Worms of the Earth,
//    #65 Yurlok, #67 Zilortha, #68 Zinnia, #70 Callaphe, #71 Dragon Whelp,
//    #29 Nullstone Gargoyle, #63 Weftwalking, #77 Timeline Culler, #83 Undead Sprinter
// ============================================================================

export function hasRainOfGoreActive(seats, turnState, cardHasRuleFn, hasLostFn) {
  return anyBattlefieldHasRule(seats, turnState, 'rainOfGoreStatic', cardHasRuleFn, hasLostFn)
}

export function isRainOfGoreApplicable(seats, turnState, lifeGainEvent, cardHasRuleFn, hasLostFn) {
  if (!lifeGainEvent || lifeGainEvent.type !== 'life-gain') return false
  // Rain of Gore applies ONLY when a spell or ability causes its controller to gain life (NOT combat lifelink).
  if (lifeGainEvent.fromCombatLifelink === true || lifeGainEvent.fromLifelink === true) return false
  if (!Number.isSafeInteger(lifeGainEvent.sourceControllerSeatId)) return false
  if (lifeGainEvent.sourceControllerSeatId !== lifeGainEvent.targetSeatId) return false
  return hasRainOfGoreActive(seats, turnState, cardHasRuleFn, hasLostFn)
}

export function hasOpponentsCantForceSacrifice(seats, turnState, victimSeatId, sourceControllerSeatId, cardHasRuleFn, hasLostFn) {
  if (!Number.isSafeInteger(victimSeatId) || !Number.isSafeInteger(sourceControllerSeatId)) return false
  if (victimSeatId === sourceControllerSeatId) return false
  return seatBattlefieldHasRule(seats, turnState, victimSeatId, 'opponentsCantForceSacrifice', cardHasRuleFn, hasLostFn)
}

export function hasLandsCantEnterBattlefield(seats, turnState, cardHasRuleFn, hasLostFn) {
  return anyBattlefieldHasRule(seats, turnState, 'landsCantEnterBattlefield', cardHasRuleFn, hasLostFn)
}

export function countYurlokUnspentManaLifeLoss(seats, turnState, cardHasRuleFn, hasLostFn) {
  return countBattlefieldWithRule(seats, turnState, 'unspentManaCausesLifeLoss', cardHasRuleFn, hasLostFn)
}

export function hasZilorthaPowerAsLethal(seats, turnState, seatId, cardHasRuleFn, hasLostFn) {
  return seatBattlefieldHasRule(seats, turnState, seatId, 'lethalDamageUsesPower', cardHasRuleFn, hasLostFn)
}

export function getZinniaGrantedOffspringCost(seats, turnState, actorSeatId, spellTypeLine, cardHasRuleFn, hasLostFn) {
  if (!Number.isSafeInteger(actorSeatId)) return null
  const front = String(spellTypeLine ?? '').split(/\s+[—-]\s+/, 1)[0]
  if (!/\bCreature\b/i.test(front)) return null
  if (!seatBattlefieldHasRule(seats, turnState, actorSeatId, 'grantCreatureSpellsOffspringTwo', cardHasRuleFn, hasLostFn)) {
    return null
  }
  return { generic: 2 }
}

export function getCallapheOpponentTargetingTax(seats, turnState, casterSeatId, targetCardIds, cardHasRuleFn, hasLostFn, deriveFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(casterSeatId) || !Array.isArray(targetCardIds) || targetCardIds.length === 0) {
    return 0
  }
  const uniqueIds = new Set(targetCardIds.filter((id) => typeof id === 'string' && id.length > 0))
  let totalTax = 0
  for (const seat of seats) {
    if (seat.isEliminated || seat.id === casterSeatId) continue
    const targetedPerms = (seat.battlefieldCards ?? []).filter((perm) => uniqueIds.has(perm.id))
    if (targetedPerms.length === 0) continue
    let callapheCount = 0
    for (const perm of seat.battlefieldCards ?? []) {
      if (activeRuleOnPerm(perm, 'callapheOpponentTargetingTax', seats, turnState, cardHasRuleFn, hasLostFn)) {
        callapheCount += 1
      }
    }
    if (callapheCount === 0) continue
    for (const perm of targetedPerms) {
      const ch = typeof deriveFn === 'function'
        ? deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState)
        : { typeLine: perm.type_line }
      const front = String(ch?.typeLine ?? perm.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
      if (/\b(?:Creature|Enchantment)\b/i.test(front)) {
        totalTax += callapheCount
      }
    }
  }
  return totalTax
}

export function incrementDragonWhelpActivation(turnState, card) {
  const st = getP65fState(turnState, true)
  if (!st || !card?.id) return 1
  const t = turnNum(turnState)
  if (!st.dragonWhelpCountsByTurn.has(t)) st.dragonWhelpCountsByTurn.set(t, new Map())
  const map = st.dragonWhelpCountsByTurn.get(t)
  const key = `${card.id}\0${card.battlefieldExits ?? 0}`
  const next = (map.get(key) ?? 0) + 1
  map.set(key, next)
  return next
}

export function noteGlobalNoncreatureSpellCast(turnState, isCreatureSpell) {
  if (isCreatureSpell) return 0
  const st = getP65fState(turnState, true)
  if (!st) return 0
  const t = turnNum(turnState)
  const next = (st.globalNoncreatureSpellCountByTurn.get(t) ?? 0) + 1
  st.globalNoncreatureSpellCountByTurn.set(t, next)
  return next
}

export function getGlobalNoncreatureSpellsCastThisTurn(turnState) {
  const st = getP65fState(turnState, false)
  if (!st) return 0
  return st.globalNoncreatureSpellCountByTurn.get(turnNum(turnState)) ?? 0
}

export function hasWeftwalkingFreeFirstSpell(seats, turnState, actorSeatId, cardHasRuleFn, hasLostFn) {
  if (!turnState || !Number.isSafeInteger(actorSeatId)) return false
  if (turnState.activeSeatId !== actorSeatId) return false
  // Must be the first spell this player casts during their turn.
  if (hasSeatCastSpellThisTurn(turnState, actorSeatId)) return false
  return anyBattlefieldHasRule(seats, turnState, 'weftwalkingFirstSpellFree', cardHasRuleFn, hasLostFn)
}

export function canCastUndeadSprinterFromGraveyard(turnState, card, cardHasRuleFn) {
  if (!card || !turnState || !didNonZombieCreatureDieThisTurn(turnState)) return false
  if (typeof cardHasRuleFn === 'function' && cardHasRuleFn(card, 'castFromGraveyardIfNonZombieDied') !== true) {
    return false
  }
  return true
}

export function hasTimelineCullerWarpFromGraveyard(card, cardHasRuleFn) {
  if (!card || typeof cardHasRuleFn !== 'function') return false
  return cardHasRuleFn(card, 'warpFromGraveyard') === true
}
