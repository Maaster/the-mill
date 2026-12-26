import { currentName, matchesObject } from './filters.mjs'
import { cantAttackOwnerError } from './player-and-venture-rules.mjs'
import { cantAttackOwnerOrOwnersPlaneswalkersError } from './domains/zone-and-target-rules.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { deriveCardCharacteristics, effectSourceEntry, hasLostAllAbilities, isCreature } from '../rules-characteristics.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { findPlayerEffects, hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { p62aAttackDeclarationError, p62aMustAttackPermanentError } from './domains/planeswalkers-and-loyalty.mjs'
import {
  blockDeclarationRestrictionError,
  blockRequirementExits,
  blockerFinalizationError,
  clearCombatRequirements,
  collectGlobalCombatRestrictions,
  currentBlockRequirements,
  extraBlockTaxAmount,
  keepCantBeBlocked,
  lastAttackOf,
  noteCombatantLeft,
  removePermanentFromCombat,
  removeReturnedCombatants,
  setsCantBeBlocked,
} from './combat-block-restrictions.mjs'

export {
  blockDeclarationRestrictionError,
  blockRequirementExits,
  blockerFinalizationError,
  clearCombatRequirements,
  collectGlobalCombatRestrictions,
  currentBlockRequirements,
  extraBlockTaxAmount,
  keepCantBeBlocked,
  lastAttackOf,
  noteCombatantLeft,
  removePermanentFromCombat,
  removeReturnedCombatants,
  setsCantBeBlocked,
}

// A9: Shared combat attack/block restriction, evasion, and goad primitives.
// Keeps combat restriction logic self-contained so server/combat-rules.mjs,
// server/combat-legality.mjs, and server/rules-characteristics.mjs only need
// small localized hooks.
// Snapshot-safe per-turn/last-turn history under Symbols (left out of the serialized state). On turnState the keys are
// enumerable: `{ ...turnState }` at each step change drops the others. The seat objects stay the same ones.
// so serialized turnState snapshots are never perturbed.
const ATTACKED_TARGETS_SYM = Symbol('a9.attackedTargetsThisTurn')
const SEAT_ATTACKED_THIS_TURN_SYM = Symbol('a9.seatAttackedThisTurn')
const SEAT_ATTACKED_LAST_TURN_SYM = Symbol('a9.seatAttackedLastTurn')
const SEAT_ACTION_THIS_TURN_SYM = Symbol('a9.seatActionThisTurn')
const SEAT_ACTION_LAST_TURN_SYM = Symbol('a9.seatActionLastTurn')
const TAPPED_COUNT_THIS_TURN_SYM = Symbol('a9.tappedCountThisTurn')

function getHidden(obj, sym, init, enumerable = false) {
  if (!obj || typeof obj !== 'object') return init()
  if (!obj[sym]) {
    Object.defineProperty(obj, sym, { value: init(), writable: true, enumerable, configurable: true })
  }
  return obj[sym]
}

export function recordAttackerTargetThisTurn(turnState, attackerCardId, defenderSeatId, attackerExits = 0) {
  if (!turnState || !attackerCardId || !Number.isSafeInteger(defenderSeatId)) return
  const map = getHidden(turnState, ATTACKED_TARGETS_SYM, () => ({ turnNumber: turnState.turnNumber, byCard: new Map() }), true)
  if (map.turnNumber !== turnState.turnNumber) {
    map.turnNumber = turnState.turnNumber
    map.byCard = new Map()
  }
  const key = `${attackerCardId}\0${attackerExits}`
  const set = map.byCard.get(key) ?? new Set()
  set.add(defenderSeatId)
  map.byCard.set(key, set)
}

export function hasAttackerAttackedPlayerThisTurn(turnState, attackerCardId, defenderSeatId, attackerExits = 0) {
  const map = turnState?.[ATTACKED_TARGETS_SYM]
  if (!map || map.turnNumber !== turnState.turnNumber) return false
  return Boolean(map.byCard.get(`${attackerCardId}\0${attackerExits}`)?.has(defenderSeatId))
}

export function recordSeatAttackedSeatThisTurn(seats, turnState, attackerSeatId, defenderSeatId) {
  if (!Number.isSafeInteger(attackerSeatId) || !Number.isSafeInteger(defenderSeatId)) return
  const seat = seats?.find((s) => s.id === attackerSeatId)
  if (!seat) return
  const rec = getHidden(seat, SEAT_ATTACKED_THIS_TURN_SYM, () => ({ turnNumber: turnState?.turnNumber ?? 0, targets: new Set() }))
  if (rec.turnNumber !== (turnState?.turnNumber ?? 0)) {
    rec.turnNumber = turnState?.turnNumber ?? 0
    rec.targets = new Set()
  }
  rec.targets.add(defenderSeatId)
}

export function recordSeatCastOrNontokenEntered(seats, turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return
  const seat = seats?.find((s) => s.id === seatId)
  if (!seat) return
  const rec = getHidden(seat, SEAT_ACTION_THIS_TURN_SYM, () => ({ turnNumber: -1, acted: false }))
  rec.turnNumber = turnState?.turnNumber ?? 0
  rec.acted = true
}

export function rollTurnCombatHistory(seats, turnState, endingSeatId) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(endingSeatId)) return
  const endingSeat = seats.find((s) => s.id === endingSeatId)
  if (!endingSeat) return
  const attackedThisTurn = endingSeat[SEAT_ATTACKED_THIS_TURN_SYM]
  const lastAttacked = attackedThisTurn && attackedThisTurn.turnNumber === turnState?.turnNumber
    ? new Set(attackedThisTurn.targets)
    : new Set()
  Object.defineProperty(endingSeat, SEAT_ATTACKED_LAST_TURN_SYM, {
    value: lastAttacked, writable: true, enumerable: false, configurable: true,
  })
  const actionThisTurn = endingSeat[SEAT_ACTION_THIS_TURN_SYM]
  const didAct = Boolean(
    (actionThisTurn && actionThisTurn.turnNumber === turnState?.turnNumber && actionThisTurn.acted)
    || (turnState?.spellCastSeatIdsThisTurn ?? []).includes(endingSeatId)
    || (turnState?.landPlayedSeatIdsThisTurn ?? []).includes(endingSeatId)
    || (endingSeat.battlefieldCards ?? []).some((c) => c.enteredTurnNumber === turnState?.turnNumber && c.isToken !== true),
  )
  Object.defineProperty(endingSeat, SEAT_ACTION_LAST_TURN_SYM, {
    value: didAct, writable: true, enumerable: false, configurable: true,
  })
  if (didAct) endingSeat.actedDuringLastTurn = true
  else delete endingSeat.actedDuringLastTurn
}

export function didSeatAttackSeatLastTurn(seats, attackerSeatId, defenderSeatId) {
  const seat = seats?.find((s) => s.id === attackerSeatId)
  return Boolean(seat?.[SEAT_ATTACKED_LAST_TURN_SYM]?.has(defenderSeatId))
}

export function didSeatActDuringLastTurn(seats, seatId) {
  const seat = seats?.find((s) => s.id === seatId)
  if (seat?.[SEAT_ACTION_LAST_TURN_SYM] !== undefined) return seat[SEAT_ACTION_LAST_TURN_SYM] === true
  return seat?.actedDuringLastTurn === true
}

export function recordPermanentTappedThisTurn(turnState, cardId) {
  if (!turnState || !cardId) return 1
  const map = getHidden(turnState, TAPPED_COUNT_THIS_TURN_SYM, () => ({ turnNumber: turnState.turnNumber, counts: new Map() }), true)
  if (map.turnNumber !== turnState.turnNumber) {
    map.turnNumber = turnState.turnNumber
    map.counts = new Map()
  }
  const next = (map.counts.get(cardId) ?? 0) + 1
  map.counts.set(cardId, next)
  return next
}

export function isFirstTapThisTurn(turnState, cardId) {
  const map = turnState?.[TAPPED_COUNT_THIS_TURN_SYM]
  if (!map || map.turnNumber !== turnState.turnNumber) return false
  return map.counts.get(cardId) === 1
}

function findBattlefield(seats, cardId) {
  for (const seat of seats ?? []) {
    const card = (seat.battlefieldCards ?? []).find((c) => c.id === cardId)
    if (card) return { seat, card }
  }
  return null
}

function derivedOf(card, seats, turnState) {
  return deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
}

// Unified goad lookup: temporary goad, rest-of-game goad, source-linked goad,
// static goad, equipment goad, and player-effect goad (Kardur / Maximum Carnage).
export function getExtendedGoadingSeatIds(card, seats, turnState) {
  const liveSeatIds = new Set((seats ?? [])
    .filter((seat) => seat.resumeToken && !seat.isEliminated)
    .map((seat) => seat.id))
  const derived = turnState ? derivedOf(card, seats, turnState) : {}
  const seatIds = new Set()
  for (const id of [...(card.goadedBySeatIds ?? []), ...(card.goadedForeverBySeatIds ?? []), ...(derived.goadedBySeatIds ?? [])]) {
    if (Number.isSafeInteger(id) && liveSeatIds.has(id)) seatIds.add(id)
  }
  for (const id of sameNameGoadingSeatIds(card, seats, turnState)) if (liveSeatIds.has(id)) seatIds.add(id)
  // A14: "goaded for as long as they control it".
  const currentControllerSeatId = (seats ?? []).find((seat) => (seat.battlefieldCards ?? []).some((entry) => entry.id === card.id))?.id
  for (const entry of card.goadedWhileControlledBy ?? []) {
    if (Number.isSafeInteger(entry?.seatId) && liveSeatIds.has(entry.seatId) && entry.controllerSeatId === currentControllerSeatId) seatIds.add(entry.seatId)
  }
  for (const entry of card.goadedWhileSourceOnBattlefield ?? []) {
    const src = effectSourceEntry(seats, entry)
    if (Number.isSafeInteger(entry?.seatId) && liveSeatIds.has(entry.seatId)
      && src && (entry.whileYouControlSource !== true || src.seat?.id === entry.seatId)) {
      seatIds.add(entry.seatId)
    }
  }
  for (const seat of seats ?? []) {
    if ((seat.battlefieldCards ?? []).some((permanent) =>
      permanent.attachedToCardId === card.id && permanent.attachedGrantsGoadToAttachedCreature === true)
      && liveSeatIds.has(seat.id)) {
      seatIds.add(seat.id)
    }
  }
  // Kardur, Doomscourge / Maximum Carnage: player effect forcing creatures controlled by a seat
  // to attack each combat if able and attack a player other than controllerSeatId if able.
  if (turnState) {
    const controller = (seats ?? []).find((s) => (s.battlefieldCards ?? []).some((c) => c.id === card.id))
    if (controller) {
      for (const eff of findPlayerEffects(turnState, 'creaturesMustAttackOtherThan', controller.id)) {
        if (Number.isSafeInteger(eff.controllerSeatId) && liveSeatIds.has(eff.controllerSeatId)) {
          seatIds.add(eff.controllerSeatId)
        }
      }
    }
  }
  return [...seatIds]
}

// A14: "Other creatures with the same name as this creature are goaded.": the controllers of the permanents that goad `card` this
// way, while they have their abilities. A face-down creature has neither a name nor that ability (708.2a).
export function sameNameGoadingSeatIds(card, seats, turnState) {
  let name
  const seatIds = new Set()
  for (const holder of seats ?? []) {
    for (const permanent of holder.battlefieldCards ?? []) {
      if (permanent.goadsOthersWithSameName !== true || permanent.id === card.id) continue
      name ??= currentName(card)
      if (name === null) return []
      if (currentName(permanent) !== name || turnState && hasLostAllAbilities(permanent, seats, turnState)) continue
      seatIds.add(holder.id)
    }
  }
  return [...seatIds]
}

export function isCreatureGoaded(card, seats, turnState) {
  return getExtendedGoadingSeatIds(card, seats, turnState).length > 0
}

// Clear per-permanent A9 combat restriction state when a permanent leaves the battlefield (CR 400.7).
export function clearCardCombatRestrictions(card) {
  delete card.goadedWhileControlledBy
  delete card.goadedForeverBySeatIds
  delete card.goadedWhileSourceOnBattlefield
  delete card.mustAttackNextCombat
  delete card.cantAttackSeatWhileCounter
  delete card.mustBlockAllAttackersTurnNumber
  delete card.cantBeSacrificedTurnNumber
}

// Clear combat-scoped effects at end of combat.
export function clearCombatScopedEffects(seats, turnState) {
  if (!turnState) return
  if (Array.isArray(turnState.playerEffects)) {
    turnState.playerEffects = turnState.playerEffects.filter((eff) =>
      eff.kind !== 'creaturesCantAttackThisCombat'
      // A13: "can't attack you this combat".
      && eff.kind !== 'cantAttackSeatThisCombat'
      && eff.kind !== 'maxBlockersThisCombat'
      && eff.kind !== 'attackingDoesntTapWhileSourceUntapped')
  }
  for (const seat of seats ?? []) {
    for (const card of seat?.battlefieldCards ?? []) {
      if (seat.id === turnState.activeSeatId && card.mustAttackNextCombat === true) delete card.mustAttackNextCombat
      if (card.mustAttackCombat === true) delete card.mustAttackCombat
      if (card.mustBlockCombat === true) delete card.mustBlockCombat
    }
  }
}

// Nearest opponent in chosen direction ('left' = next live seat clockwise / increasing id;
// 'right' = previous live seat counter-clockwise / decreasing id).
function nearestOpponentInDirection(seats, attackerSeatId, direction) {
  const live = (seats ?? []).filter((s) => s.resumeToken && !s.isEliminated).sort((a, b) => a.id - b.id)
  if (live.length < 2) return null
  const idx = live.findIndex((s) => s.id === attackerSeatId)
  if (idx === -1) return null
  const nextIdx = direction === 'right'
    ? (idx - 1 + live.length) % live.length
    : (idx + 1) % live.length
  return live[nextIdx].id
}

// Check A9 restrictions during declareAttacker. Returns error string or null.
export function attackDeclarationRestrictionError(
  seats, turnState, actorSeatId, attacker, defender, defendingPermanent, attackerCharacteristics, attackers,
) {
  // 1. Overencumbered: "creatures can't attack this combat"
  if (hasPlayerEffect(turnState, 'creaturesCantAttackThisCombat', actorSeatId)) {
    return 'Creatures cannot attack this combat.'
  }
  // A11: Festival: "Creatures can't attack this turn"
  if (hasPlayerEffect(turnState, 'creaturesCantAttackThisTurn', actorSeatId)) {
    return 'Creatures cannot attack this turn.'
  }
  // 2. Intimidation Bolt: "Other creatures can't attack this turn"
  const exceptEffects = findPlayerEffects(turnState, 'creaturesCantAttackExcept', actorSeatId)
  if (exceptEffects.some((eff) => eff.sourceCardId && eff.sourceCardId !== attacker.card.id)) {
    return 'Other creatures cannot attack this turn.'
  }
  // 3. Call for Aid / Willie Lumpkin / Orzhov Advokist: "You can't attack that player [or planeswalkers/permanents they control]"
  for (const eff of findPlayerEffects(turnState, 'cantAttackSeat', actorSeatId)) {
    const isPlaneswalker = defendingPermanent && /\bPlaneswalker\b/i.test(String(defendingPermanent.card.type_line ?? ''))
    if (eff.targetSeatId === defender.id && (!defendingPermanent || eff.permanents === true || (eff.planeswalkers === true && isPlaneswalker))) {
      return `You cannot attack ${defender.name ?? 'that player'} this turn.`
    }
  }
  // A13 / P6.4D: "can't attack its owner" (Alexios, Deimos of Kosmos; Elrond of the White Council).
  const ownerError = cantAttackOwnerError(seats, attacker, defender, defendingPermanent, derivedOf(attacker.card, seats, turnState))
  if (ownerError) return ownerError
  const ownerPwError = cantAttackOwnerOrOwnersPlaneswalkersError(seats, attacker, defender, defendingPermanent, cardHasRule)
  if (ownerPwError) return ownerPwError
  // A13: "If they don't, they can't attack you this combat" (Champions of Minas Tirith): the player only, this combat.
  if (!defendingPermanent && findPlayerEffects(turnState, 'cantAttackSeatThisCombat', actorSeatId).some((eff) => eff.targetSeatId === defender.id)) {
    return `You cannot attack ${defender.name ?? 'that player'} this combat.`
  }
  // 4. Promise of Loyalty: "can't attack you or planeswalkers you control for as long as it has a vow counter on it"
  const counterLocks = Array.isArray(attacker.card.cantAttackSeatWhileCounter) ? attacker.card.cantAttackSeatWhileCounter : []
  for (const lock of counterLocks) {
    const count = getCounterAmount(attacker.card, lock.counterType)
    if (count > 0 && lock.seatId === defender.id) {
      const isPlaneswalker = defendingPermanent && /\bPlaneswalker\b/i.test(String(defendingPermanent.card.type_line ?? ''))
      if (!defendingPermanent || isPlaneswalker) {
        return `${attacker.card.name} cannot attack that player or planeswalkers they control while it has a ${lock.counterType} counter on it.`
      }
    }
  }
  // 5. Bloodthirster / Port Razer: "can't attack a player it has already attacked this turn"
  const selfRules = attackerCharacteristics.combatRestrictions ?? []
  if (selfRules.some((r) => r.kind === 'cantAttackPlayerAlreadyAttackedThisTurn')
    && !defendingPermanent
    && hasAttackerAttackedPlayerThisTurn(turnState, attacker.card.id, defender.id, attacker.card.battlefieldExits ?? 0)) {
    return `${attacker.card.name} cannot attack a player it has already attacked this turn.`
  }

  const globalRules = collectGlobalCombatRestrictions(seats, turnState)
  // 6. Caverns of Despair / Dueling Grounds / Silent Arbiter: "No more than N creatures can attack each combat"
  for (const r of globalRules) {
    if (r.kind === 'maxAttackersGlobal' && attackers.length >= r.max) {
      return `No more than ${r.max} creature${r.max === 1 ? '' : 's'} can attack each combat.`
    }
    // 7. Mirri, Weatherlight Duelist: "No more than N creatures can attack you each combat"
    if (r.kind === 'maxAttackersOnController' && r.controllerSeatId === defender.id && !defendingPermanent) {
      const attackingDefender = attackers.filter((a) => a.defenderSeatId === defender.id && !a.defenderCardId).length
      if (attackingDefender >= r.max) {
        return `No more than ${r.max} creature${r.max === 1 ? '' : 's'} can attack that player each combat.`
      }
    }
    // 8. Arboria: "Creatures can't attack a player unless that player cast a spell or put a nontoken permanent onto the battlefield during their last turn"
    if (r.kind === 'attackRequiresDefenderActionLastTurn' && !defendingPermanent) {
      if (!didSeatActDuringLastTurn(seats, defender.id)) {
        return `Creatures cannot attack ${defender.name ?? 'that player'} because they did not cast a spell or put a nontoken permanent onto the battlefield during their last turn.`
      }
    }
    // 9. Mystic Barrier / Pramikon: "Each player may attack only the nearest opponent in the chosen direction and planeswalkers controlled by that opponent"
    if (r.kind === 'attackOnlyNearestInChosenDirection') {
      const dir = r.ownerCard?.chosenDirection ?? (typeof r.ownerCard?.chosenOption === 'string' ? r.ownerCard.chosenOption.toLocaleLowerCase('en') : null)
      if (dir === 'left' || dir === 'right') {
        if (defendingPermanent) {
          const defType = derivedOf(defendingPermanent.card, seats, turnState).typeLine ?? defendingPermanent.card.type_line ?? ''
          if (!/\bPlaneswalker\b/i.test(defType)) {
            return `Each player may attack only the nearest opponent to the ${dir} and planeswalkers they control.`
          }
        }
        const allowedSeatId = nearestOpponentInDirection(seats, actorSeatId, dir)
        if (allowedSeatId !== null && defender.id !== allowedSeatId) {
          return `Each player may attack only the nearest opponent to the ${dir} and planeswalkers they control.`
        }
      }
    }
  }
  // 10. Tomik, Orzhov Lawmage: "No more than N creatures can attack this planeswalker each combat"
  if (defendingPermanent) {
    const pwDerived = derivedOf(defendingPermanent.card, seats, turnState)
    for (const r of pwDerived.combatRestrictions ?? []) {
      if (r.kind === 'maxAttackersOnPermanent') {
        const attackingPw = attackers.filter((a) => a.defenderCardId === defendingPermanent.card.id).length
        if (attackingPw >= r.max) {
          return `No more than ${r.max} creature${r.max === 1 ? '' : 's'} can attack ${defendingPermanent.card.name} each combat.`
        }
      }
    }
  }
  const p62aErr = p62aAttackDeclarationError(seats, turnState, actorSeatId, defender, defendingPermanent, nearestOpponentInDirection)
  if (p62aErr) return p62aErr
  return null
}

// Frenzied Saddlebrute: "All creatures can attack your opponents and planeswalkers your opponents control as though those creatures had haste."
export function canIgnoreSummoningSicknessForAttack(seats, turnState, defenderSeatId, attackerCard = null) {
  // A11: Instill Energy: "Enchanted creature can attack as though it had haste" (that creature only; no {T} abilities).
  if (attackerCard && (derivedOf(attackerCard, seats, turnState).combatRestrictions ?? []).some((r) => r.kind === 'attacksAsThoughHaste')) {
    return true
  }
  for (const r of collectGlobalCombatRestrictions(seats, turnState)) {
    if (r.kind === 'attacksAsThoughHasteAgainstOpponents' && r.controllerSeatId !== defenderSeatId) {
      return true
    }
  }
  return false
}

// Weathered Sentinels: "This creature can attack players who attacked you during their last turn as though it didn't have defender."
export function canAttackWithDefenderAgainst(seats, turnState, attacker, attackerCharacteristics, defenderSeatId, defendingPermanent) {
  if (defendingPermanent) return false
  const rules = attackerCharacteristics?.combatRestrictions ?? []
  if (!rules.some((r) => r.kind === 'canAttackWithDefenderIfAttackedYouLastTurn')) return false
  return didSeatAttackSeatLastTurn(seats, defenderSeatId, attacker.seat.id)
}

// Johan: "Attacking doesn't cause creatures you control to tap this combat if Johan is untapped."
export function attackingDoesntTapCreature(seats, turnState, actorSeatId) {
  for (const eff of findPlayerEffects(turnState, 'attackingDoesntTapWhileSourceUntapped', actorSeatId)) {
    const found = eff.sourceCardId ? findBattlefield(seats, eff.sourceCardId) : null
    if (found && (found.card.rotation ?? 0) === 0) return true
  }
  return false
}

// Extra attack taxes from playerEffects (Summon: Yojimbo, Forbidding Spirit).
export function extraAttackTaxesFromPlayerEffects(turnState, defenderSeatId, isDefendingPermanent, isDefendingPlaneswalker = false) {
  if (!turnState) return []
  return findPlayerEffects(turnState, 'attackTax', defenderSeatId)
    .filter((eff) => Number.isSafeInteger(eff.amount) && eff.amount > 0
      && (!isDefendingPermanent || (eff.planeswalkers === true && isDefendingPlaneswalker) || eff.permanents === true))
    .map((eff) => ({ amount: eff.amount, name: 'attack tax' }))
}

function copyOwnSymbols(source, target) {
  if (!source || typeof source !== 'object' || !target || typeof target !== 'object') return target
  for (const sym of Object.getOwnPropertySymbols(source)) {
    const desc = Object.getOwnPropertyDescriptor(source, sym)
    if (!desc || !('value' in desc) || desc.value === undefined) continue
    let clonedValue = desc.value
    if (clonedValue && typeof clonedValue === 'object') {
      try {
        clonedValue = structuredClone(clonedValue)
      } catch {
        // Preserve reference if non-cloneable
      }
    }
    Object.defineProperty(target, sym, {
      value: clonedValue,
      writable: desc.writable !== false,
      enumerable: desc.enumerable === true,
      configurable: desc.configurable !== false,
    })
  }
  return target
}

// Helper to probe whether a creature can legally attack a given defender (or any defender).
function canProbeAttack(seats, turnState, actorSeatId, cardId, defenderSeatId, declareAttackerFn, defenderCardId = undefined) {
  const probeSeats = structuredClone(seats)
  const probeState = copyOwnSymbols(turnState, {
    ...structuredClone(turnState),
    attackersFinalized: false,
    prioritySeatId: actorSeatId,
    passedPrioritySeatIds: [],
    attackers: (turnState.attackers ?? []).filter((a) => a.cardId !== cardId).map((a) => ({ ...a })),
  })
  for (const [index, seat] of seats.entries()) {
    copyOwnSymbols(seat, probeSeats[index])
    for (const [cardIdx, card] of (seat.battlefieldCards ?? []).entries()) {
      copyOwnSymbols(card, probeSeats[index]?.battlefieldCards?.[cardIdx])
    }
  }
  const existing = (turnState.attackers ?? []).find((a) => a.cardId === cardId)
  if (existing) {
    const probeCard = probeSeats.find((s) => s.id === actorSeatId)?.battlefieldCards?.find((c) => c.id === cardId)
    if (probeCard) probeCard.rotation = 0
  }
  return declareAttackerFn(probeSeats, probeState, actorSeatId, cardId, defenderSeatId, undefined, undefined, defenderCardId).ok === true
}

export function canProbeAttackAnyOpponent(seats, turnState, actorSeatId, cardId, declareAttackerFn) {
  return couldAttackAnyOpponent(seats, turnState, actorSeatId, cardId, declareAttackerFn)
    && enoughCoAttackers(seats, turnState, actorSeatId, cardId, declareAttackerFn)
}

// RV43S (508.1d): "can't attack unless at least N other creatures attack" / "... unless a <filter> creature also attacks": no
// requirement can be met without enough others that attack or could.
function enoughCoAttackers(seats, turnState, actorSeatId, cardId, declareAttackerFn) {
  const seat = seats.find((item) => item.id === actorSeatId)
  const card = (seat?.battlefieldCards ?? []).find((item) => item.id === cardId)
  if (!card) return true
  const restrictions = (derivedOf(card, seats, turnState).combatRestrictions ?? [])
    .filter((item) => ['attackRequiresOtherAttackers', 'attackRequiresCoAttacker'].includes(item.kind))
  if (!restrictions.length) return true
  const others = seat.battlefieldCards.filter((other) => other.id !== cardId
    && ((turnState.attackers ?? []).some((attack) => attack.cardId === other.id)
      || couldAttackAnyOpponent(seats, turnState, actorSeatId, other.id, declareAttackerFn)))
  const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: actorSeatId, sourceCardId: cardId } }
  return restrictions.every((item) => item.kind === 'attackRequiresOtherAttackers' ? others.length >= item.min
    : others.some((other) => matchesObject(ctx, other, seat, item.filter)))
}

function couldAttackAnyOpponent(seats, turnState, actorSeatId, cardId, declareAttackerFn) {
  return seats.some((s) => s.id !== actorSeatId && s.resumeToken && !s.isEliminated
    && (canProbeAttack(seats, turnState, actorSeatId, cardId, s.id, declareAttackerFn)
      || (s.battlefieldCards ?? []).some((permanent) => /\bPlaneswalker\b/i.test(String(permanent.type_line ?? ''))
        && canProbeAttack(seats, turnState, actorSeatId, cardId, s.id, declareAttackerFn, permanent.id))))
}

// Check A9 attacker finalization rules (Scarred Puma, Trench Behemoth, Public Enemy,
// Brothers' War, Silver Surfer, Galactus, War's Toll, Ekundu Cyclops, Trove of Temptation, Seeker of Slaanesh).
export function attackerFinalizationError(seats, turnState, declareAttackerFn) {
  const activeSeat = (seats ?? []).find((s) => s.id === turnState.activeSeatId)
  if (!activeSeat || activeSeat.isEliminated) return null
  const attackers = Array.isArray(turnState.attackers) ? turnState.attackers : []
  const attackerIds = new Set(attackers.map((a) => a.cardId))
  const liveOpponents = seats.filter((s) => s.id !== activeSeat.id && s.resumeToken && !s.isEliminated)
  if (liveOpponents.length === 0) return null

  // 1. Scarred Puma: "This creature can't attack unless a <filter> creature also attacks"
  for (const attack of attackers) {
    const found = findBattlefield(seats, attack.cardId)
    if (!found) continue
    const derived = derivedOf(found.card, seats, turnState)
    for (const r of derived.combatRestrictions ?? []) {
      if (r.kind !== 'attackRequiresCoAttacker') continue
      const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: found.seat.id, sourceCardId: found.card.id } }
      const hasCoAttacker = attackers.some((other) => {
        if (other.cardId === found.card.id) return false
        const otherFound = findBattlefield(seats, other.cardId)
        return otherFound && matchesObject(ctx, otherFound.card, otherFound.seat, r.filter)
      })
      if (!hasCoAttacker) {
        return { ok: false, error: `${found.card.name} cannot attack unless another matching creature also attacks.` }
      }
    }
  }

  // A12: "can't attack unless at least N other creatures attack" (Orcish Conscripts).
  for (const attack of attackers) {
    const found = findBattlefield(seats, attack.cardId)
    if (!found) continue
    for (const r of derivedOf(found.card, seats, turnState).combatRestrictions ?? []) {
      if (r.kind !== 'attackRequiresOtherAttackers') continue
      const others = new Set(attackers.filter((other) => other.cardId !== found.card.id).map((other) => other.cardId)).size
      if (others < r.min) return { ok: false, error: `${found.card.name} cannot attack unless at least ${r.min} other creatures attack.` }
    }
  }

  // 2. Trench Behemoth: mustAttackNextCombat
  for (const card of activeSeat.battlefieldCards ?? []) {
    if (card.mustAttackNextCombat === true && !attackerIds.has(card.id)) {
      if (canProbeAttackAnyOpponent(seats, turnState, activeSeat.id, card.id, declareAttackerFn)) {
        return { ok: false, error: `${card.name} must attack during its controller's next combat phase if able.` }
      }
    }
  }

  // 3. Directed attack requirements:
  // - Silver Surfer: card.mustAttackPlayer with untilEndOfYourNextTurn (if expiresControllerSeatId)
  // - Public Enemy: static mustAttackAttachedController
  // - The Brothers' War: playerEffect creaturesMustAttackSeat
  const seatMustAttackTargets = findPlayerEffects(turnState, 'creaturesMustAttackSeat', activeSeat.id)
    .map((eff) => eff.targetSeatId)
    .filter((id) => Number.isSafeInteger(id) && id !== activeSeat.id && liveOpponents.some((o) => o.id === id))

  for (const card of activeSeat.battlefieldCards ?? []) {
    const derived = derivedOf(card, seats, turnState)
    if (!isCreature(card, derived)) continue
    if (getExtendedGoadingSeatIds(card, seats, turnState).length > 0) continue

    const requiredTargets = [...seatMustAttackTargets]
    // Silver Surfer lasting mustAttackPlayer
    if (card.mustAttackPlayer && card.mustAttackPlayer.untilEndOfControllerNextTurn === true
      && Number.isSafeInteger(card.mustAttackPlayer.seatId)
      && card.mustAttackPlayer.seatId !== activeSeat.id
      && liveOpponents.some((o) => o.id === card.mustAttackPlayer.seatId)) {
      requiredTargets.push(card.mustAttackPlayer.seatId)
    }
    // Public Enemy: static mustAttackAttachedController
    for (const r of derived.combatRestrictions ?? []) {
      if (r.kind === 'mustAttackAttachedController' && r.sourceCardId) {
        const aura = findBattlefield(seats, r.sourceCardId)
        const enchanted = aura?.card.attachedToCardId ? findBattlefield(seats, aura.card.attachedToCardId) : null
        if (enchanted && enchanted.seat.id !== activeSeat.id && liveOpponents.some((o) => o.id === enchanted.seat.id)) {
          requiredTargets.push(enchanted.seat.id)
        }
      }
    }
    for (const targetSeatId of new Set(requiredTargets)) {
      const attack = attackers.find((a) => a.cardId === card.id)
      if (attack && attack.defenderSeatId === targetSeatId && !attack.defenderCardId) continue
      if (canProbeAttack(seats, turnState, activeSeat.id, card.id, targetSeatId, declareAttackerFn)) {
        const targetSeat = liveOpponents.find((o) => o.id === targetSeatId)
        return { ok: false, error: `${card.name} must attack ${targetSeat?.name ?? 'that player'} if able.` }
      }
    }

    // P6.2B: Gideon, Battle-Forged — must attack a specific permanent (planeswalker/battle) during controller's next turn if able (CR 400.7).
    if (card.mustAttackPermanent && card.mustAttackPermanent.untilEndOfControllerNextTurn === true
      && typeof card.mustAttackPermanent.cardId === 'string') {
      const targetEntry = findBattlefield(seats, card.mustAttackPermanent.cardId)
      const sameObject = targetEntry && (targetEntry.card.battlefieldExits ?? 0) === (card.mustAttackPermanent.exits ?? 0)
      if (sameObject && targetEntry.seat.id !== activeSeat.id && liveOpponents.some((o) => o.id === targetEntry.seat.id)) {
        const attack = attackers.find((a) => a.cardId === card.id)
        if (!attack || attack.defenderCardId !== targetEntry.card.id) {
          if (canProbeAttack(seats, turnState, activeSeat.id, card.id, targetEntry.seat.id, declareAttackerFn, targetEntry.card.id)) {
            return { ok: false, error: `${card.name} must attack ${targetEntry.card.name} if able.` }
          }
        }
      }
    }
    // 4. Galactus, Devourer of Worlds: mustAttackOpponentWithMostLife
    for (const r of derived.combatRestrictions ?? []) {
      if (r.kind !== 'mustAttackOpponentWithMostLife') continue
      if (r.unlessYouControlName && (activeSeat.battlefieldCards ?? []).some((c) => c.name === r.unlessYouControlName)) continue
      const maxLife = Math.max(...liveOpponents.map((o) => o.lifeTotal ?? 0))
      const topOpponents = liveOpponents.filter((o) => (o.lifeTotal ?? 0) === maxLife)
      const attack = attackers.find((a) => a.cardId === card.id)
      if (attack && !attack.defenderCardId && topOpponents.some((o) => o.id === attack.defenderSeatId)) continue
      if (topOpponents.some((o) => canProbeAttack(seats, turnState, activeSeat.id, card.id, o.id, declareAttackerFn))) {
        return { ok: false, error: `${card.name} must attack an opponent with the most life among your opponents if able.` }
      }
    }
  }

  const p62aMustErr = p62aMustAttackPermanentError(seats, turnState, activeSeat, attackers, canProbeAttack, declareAttackerFn)
  if (p62aMustErr) return p62aMustErr

  // 5. War's Toll & Ekundu Cyclops: "If a creature attacks, all/this creature attacks if able"
  if (attackers.length > 0) {
    const globalRules = collectGlobalCombatRestrictions(seats, turnState)
    const allMustAttack = globalRules.some((r) =>
      r.kind === 'ifOneAttacksAllAttack' && r.scope === 'opponents' && r.controllerSeatId !== activeSeat.id)
    for (const card of activeSeat.battlefieldCards ?? []) {
      if (attackerIds.has(card.id)) continue
      const derived = derivedOf(card, seats, turnState)
      const selfMustAttack = (derived.combatRestrictions ?? []).some((r) =>
        r.kind === 'ifOneAttacksAllAttack' && r.scope === 'self')
      if (!allMustAttack && !selfMustAttack) continue
      if (canProbeAttackAnyOpponent(seats, turnState, activeSeat.id, card.id, declareAttackerFn)) {
        return { ok: false, error: `${card.name} must attack this combat if able.` }
      }
    }
  }

  // 6. Trove of Temptation & Seeker of Slaanesh: "Each opponent must attack [you or a planeswalker you control] with at least one creature each combat if able."
  for (const r of collectGlobalCombatRestrictions(seats, turnState)) {
    if (r.kind !== 'eachOpponentMustAttackWithAtLeastOne') continue
    if (r.controllerSeatId === activeSeat.id) continue
    if (r.target === 'controllerOrPlaneswalker') {
      const controllerSeat = seats.find((s) => s.id === r.controllerSeatId && !s.isEliminated)
      if (!controllerSeat) continue
      const alreadyAttackingTarget = attackers.some((a) => a.defenderSeatId === controllerSeat.id)
      if (alreadyAttackingTarget) continue
      const pws = (controllerSeat.battlefieldCards ?? []).filter((c) => /\bPlaneswalker\b/i.test(String(c.type_line ?? '')))
      const canAttackTarget = (activeSeat.battlefieldCards ?? []).some((card) =>
        !attackerIds.has(card.id)
        && (canProbeAttack(seats, turnState, activeSeat.id, card.id, controllerSeat.id, declareAttackerFn)
          || pws.some((pw) => canProbeAttack(seats, turnState, activeSeat.id, card.id, controllerSeat.id, declareAttackerFn, pw.id))))
      if (canAttackTarget) {
        return { ok: false, error: `You must attack ${controllerSeat.name ?? 'that player'} or a planeswalker they control with at least one creature each combat if able.` }
      }
    } else {
      if (attackers.length > 0) continue
      const canAttackAny = (activeSeat.battlefieldCards ?? []).some((card) =>
        canProbeAttackAnyOpponent(seats, turnState, activeSeat.id, card.id, declareAttackerFn))
      if (canAttackAny) {
        return { ok: false, error: 'You must attack with at least one creature each combat if able.' }
      }
    }
  }

  return null
}

// Expire Silver Surfer's untilEndOfControllerNextTurn mustAttackPlayer at end of turn.
export function expireLastingMustAttackPlayer(seats, turnState, endingSeatId) {
  for (const seat of seats ?? []) {
    for (const card of seat.battlefieldCards ?? []) {
      const nextTurn = card.cantAttackDuringControllerNextTurn
      if (nextTurn && nextTurn.controllerSeatId === endingSeatId && turnState.turnNumber > nextTurn.createdTurnNumber) {
        delete card.cantAttackDuringControllerNextTurn
      }
      const req = card.mustAttackPlayer
      if (req?.untilEndOfControllerNextTurn && req.controllerSeatId === endingSeatId && turnState.turnNumber > req.createdTurnNumber) {
        delete card.mustAttackPlayer
      }
      const permReq = card.mustAttackPermanent
      if (permReq?.untilEndOfControllerNextTurn && permReq.controllerSeatId === endingSeatId && turnState.turnNumber > permReq.createdTurnNumber) {
        delete card.mustAttackPermanent
      }
    }
  }
}
