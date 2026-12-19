import { findPlayerEffects } from '../../rules-state/player-effects.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../rules-characteristics.mjs'
import { activeRuleList } from '../card-definition.mjs'

// Additive general Planeswalker and emblem runtime helpers (#351).
// Pure helpers with minimal acyclic imports so card-rules.mjs, combat-rules.mjs,
// and ops/* can all import cleanly without ESM cycles.


// ============================================================================
// 1. Player Statics Hook (called at end of getPlayerStatics in card-rules.mjs)
// ============================================================================
export function applyP62aPlayerRules(turnState, seatId, result) {
  if (!turnState || !Number.isSafeInteger(seatId)) return
  for (const eff of findPlayerEffects(turnState, 'freeCastFromHand', seatId)) {
    result.freeCastStatics.push({
      fromZone: 'hand',
      ...(eff.spells ? { cards: structuredClone(eff.spells) } : { cards: {} }),
      controllerSeatId: eff.controllerSeatId ?? seatId,
      sourceCardId: eff.sourceCardId ?? `emblem-free-${eff.createdTurnNumber}`,
      sourceExits: eff.sourceExits ?? 0,
    })
  }
  for (const eff of findPlayerEffects(turnState, 'graveyardCast', seatId)) {
    result.graveyardCastPermissions.push({
      cards: eff.spells ? structuredClone(eff.spells) : { not: { types: ['Land'] } },
      unlimited: true,
      ...(eff.linkedToSource === true ? { exileInstead: true } : {}),
      controllerSeatId: eff.controllerSeatId ?? seatId,
      sourceCardId: eff.sourceCardId ?? `emblem-gy-${eff.createdTurnNumber}`,
    })
  }
  if (findPlayerEffects(turnState, 'playLandsFromGraveyard', seatId).length > 0) {
    result.playLandsFromGraveyard = true
  }
  if (findPlayerEffects(turnState, 'retraceInstantsSorceries', seatId).length > 0) {
    result.zoneKeywordGrants.push({
      zone: 'graveyard',
      keyword: 'retrace',
      cards: { anyTypes: ['Instant', 'Sorcery'] },
      controllerSeatId: seatId,
      sourceCardId: 'emblem-retrace',
    })
  }
  for (const eff of findPlayerEffects(turnState, 'uncounterableSpells', seatId)) {
    result.uncounterableSpellFilters.push({
      filter: eff.spells ? structuredClone(eff.spells) : {},
      controllerSeatId: eff.controllerSeatId ?? seatId,
      sourceCardId: eff.sourceCardId ?? '',
    })
  }
}

// ============================================================================
// 2. Static Helpers: own-effect search ban, opponent discard/sac shield,
//    self loyalty rules, loyalty inheritance, combat & untap hooks.
// ============================================================================
export function isOwnEffectLibrarySearchProhibited(seats, turnState, searcherSeatId, sourceControllerSeatId, getCardRuleDefinition) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(searcherSeatId) || !Number.isSafeInteger(sourceControllerSeatId)) return false
  if (searcherSeatId !== sourceControllerSeatId) return false
  for (const owner of seats) {
    if (owner.isEliminated || owner.id === sourceControllerSeatId) continue
    for (const permanent of owner.battlefieldCards ?? []) {
      const rules = activeRuleList(seats, turnState, permanent, 'opponentOwnEffectsCantSearch', getCardRuleDefinition)
      if (rules.some((v) => v === true)) return true
    }
  }
  return false
}

export function opponentsProhibitDiscardOrSacrifice(seats, turnState, affectedSeatId, sourceControllerSeatId, getCardRuleDefinition) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(affectedSeatId) || !Number.isSafeInteger(sourceControllerSeatId)) return false
  if (affectedSeatId === sourceControllerSeatId) return false
  const affectedSeat = seats.find((s) => s.id === affectedSeatId && !s.isEliminated)
  if (!affectedSeat) return false
  for (const permanent of affectedSeat.battlefieldCards ?? []) {
    const rules = activeRuleList(seats, turnState, permanent, 'opponentsCantCauseDiscardOrSacrifice', getCardRuleDefinition)
    if (rules.some((v) => v === true)) return true
  }
  return false
}

export function selfInstantSpeedLoyaltyAllowed(seats, turnState, card, getCardRuleDefinition) {
  if (!turnState || !card || typeof getCardRuleDefinition !== 'function') return false
  const rules = activeRuleList(seats, turnState, card, 'selfInstantSpeedLoyalty', getCardRuleDefinition)
  for (const mode of rules) {
    if (mode === true) return true
    if (mode === 'enteredThisTurn' && (card.enteredTurnNumber === turnState.turnNumber || card.enteredBattlefieldTurnNumber === turnState.turnNumber)) return true
  }
  return false
}

export function selfLoyaltyActivationsPerTurnLimit(seats, turnState, card, getCardRuleDefinition) {
  if (!card || typeof getCardRuleDefinition !== 'function') return 1
  const rules = activeRuleList(seats, turnState, card, 'selfLoyaltyActivationsPerTurn', getCardRuleDefinition)
  let limit = 1
  for (const v of rules) {
    if (Number.isSafeInteger(v) && v > limit) limit = v
  }
  return limit
}

export function collectInheritedLoyaltyAbilities(card, seats, turnState, getCardRuleDefinition, getOwnAbilities) {
  if (!card || !Array.isArray(seats) || typeof getCardRuleDefinition !== 'function') return []
  const hostLoc = findBattlefieldCard(seats, card.id)
  if (!hostLoc) return []
  const hostChars = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
  if (!/\bPlaneswalker\b/i.test(hostChars?.typeLine ?? card.type_line ?? '')) return []
  const extra = []
  const hostHasInheritAll = activeRuleList(seats, turnState, card, 'inheritAllOtherPlaneswalkerLoyaltyAbilities', getCardRuleDefinition)
    .some((v) => v === true)
  const seenSources = new Set()
  for (const owner of seats) {
    for (const other of owner.battlefieldCards ?? []) {
      if (other.id === card.id || seenSources.has(other.id)) continue
      const shareToOwn = owner.id === hostLoc.seat.id
        && activeRuleList(seats, turnState, other, 'shareLoyaltyAbilitiesWithOwnPlaneswalkers', getCardRuleDefinition)
          .some((v) => v === true)
      const otherIsPw = hostHasInheritAll && /\bPlaneswalker\b/i.test(
        deriveCardCharacteristics(other, turnState?.continuousEffects ?? [], seats, turnState)?.typeLine ?? other.type_line ?? '',
      )
      if (!shareToOwn && !otherIsPw) continue
      seenSources.add(other.id)
      const own = getOwnAbilities(other) ?? []
      for (const ability of own) {
        if (ability?.loyaltyCost === undefined && ability?.cost?.loyalty === undefined && ability?.loyaltyCostX !== true && ability?.cost?.loyaltyX !== true) continue
        extra.push({ ...structuredClone(ability), grantedByStaticCardId: other.id })
      }
    }
  }
  return extra
}

export function extraUntapRestrictionsFromPlayerEffects(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return []
  return findPlayerEffects(turnState, 'untapPermanentLimit', seatId)
    .filter((eff) => Number.isSafeInteger(eff.amount) && eff.amount >= 0)
    .map((eff) => ({ type: 'permanent', maximum: eff.amount }))
}

export function extraLifeAttackTaxFromPlayerEffects(turnState, defenderSeatId, isDefendingPermanent, isDefendingPlaneswalker = false) {
  if (!turnState || !Number.isSafeInteger(defenderSeatId)) return 0
  return findPlayerEffects(turnState, 'lifeAttackTax', defenderSeatId)
    .filter((eff) => Number.isSafeInteger(eff.amount) && eff.amount > 0
      && (!isDefendingPermanent || (eff.planeswalkers === true && isDefendingPlaneswalker)))
    .reduce((sum, eff) => sum + eff.amount, 0)
}

export function p62aAttackDeclarationError(seats, turnState, actorSeatId, defender, defendingPermanent, nearestOpponentFn) {
  if (!turnState) return null
  for (const eff of (turnState.playerEffects ?? []).filter((e) => e.kind === 'attackOnlyNearestDirection' && e.seatId === actorSeatId)) {
    const dir = eff.subtype
    if (dir === 'left' || dir === 'right') {
      const allowedSeatId = nearestOpponentFn(seats, actorSeatId, dir)
      if (allowedSeatId !== null && defender.id !== allowedSeatId) {
        return `Each player may attack only the nearest opponent to the ${dir} and planeswalkers they control.`
      }
    }
  }
  if (defendingPermanent) {
    const pwChars = deriveCardCharacteristics(defendingPermanent.card, turnState.continuousEffects ?? [], seats, turnState)
    const subtypeLine = (pwChars?.typeLine ?? defendingPermanent.card.type_line ?? '').split(/\s+[—-]\s+/, 2)[1] ?? ''
    for (const eff of findPlayerEffects(turnState, 'cantAttackPlaneswalkerSubtype', actorSeatId)) {
      if (eff.controllerSeatId !== defendingPermanent.seat.id) continue
      if (typeof eff.subtype === 'string' && new RegExp(`\\b${eff.subtype.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(subtypeLine)) {
        return `Creatures you control cannot attack ${eff.subtype} planeswalkers that player controls this turn.`
      }
    }
  }
  return null
}

export function p62aMustAttackPermanentError(seats, turnState, activeSeat, attackers, canProbeAttackFn, declareAttackerFn) {
  if (!turnState || !activeSeat) return null
  const effects = findPlayerEffects(turnState, 'creaturesMustAttackPermanentNextTurn', activeSeat.id)
    .filter((eff) => turnState.turnNumber > eff.createdTurnNumber)
  if (effects.length === 0) return null
  for (const eff of effects) {
    const targetPw = findBattlefieldCard(seats, eff.sourceCardId)
    if (!targetPw || targetPw.seat.id === activeSeat.id) continue
    if (Number.isSafeInteger(eff.sourceExits) && (targetPw.card.battlefieldExits ?? 0) !== eff.sourceExits) continue
    for (const card of activeSeat.battlefieldCards ?? []) {
      const derived = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
      if (!isCreature(card, derived)) continue
      const existing = attackers.find((a) => a.cardId === card.id)
      if (existing && existing.defenderCardId === targetPw.card.id) continue
      if (canProbeAttackFn(seats, turnState, activeSeat.id, card.id, targetPw.seat.id, declareAttackerFn, targetPw.card.id)) {
        return { ok: false, error: `${card.name} must attack ${targetPw.card.name} if able.` }
      }
    }
  }
  return null
}

// Shared loyalty-activation, planeswalker, battle, and state-trigger engine hooks.
// loyalty activation, twice-per-turn loyalty activation, non-planeswalker loyalty activation,
// loyalty cost increases, zero-loyalty survival, state triggers, and emblem exile-play).


const ACTIVATED_PERMANENTS_SYMBOL = Symbol.for('mtg.p62b.activatedPermanentsThisTurn')
const COMBAT_DAMAGE_SINCE_LAST_TURN_SYMBOL = Symbol.for('mtg.p62b.combatDamageSinceLastTurn')

function permanentKey(card) {
  return `${card?.id ?? ''}\0${Number.isSafeInteger(card?.battlefieldExits) ? card.battlefieldExits : 0}`
}

// Track every permanent whose activated ability (loyalty or non-loyalty) was activated
// this turn (CR 602.1, CR 400.7; e.g. Cut Short). Stored under an enumerable Symbol on
// `turnState` so it survives `{ ...turnState }` step transitions without altering snapshots.
export function recordPermanentActivatedThisTurn(turnState, card) {
  if (!turnState || typeof turnState !== 'object' || !card?.id) return
  const turn = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 0
  let bucket = turnState[ACTIVATED_PERMANENTS_SYMBOL]
  if (!bucket || bucket.turnNumber !== turn) {
    bucket = { turnNumber: turn, keys: new Set() }
    Object.defineProperty(turnState, ACTIVATED_PERMANENTS_SYMBOL, {
      value: bucket,
      writable: true,
      enumerable: true,
      configurable: true,
    })
  }
  bucket.keys.add(permanentKey(card))
}

export function wasPermanentActivatedThisTurn(turnState, card) {
  if (!turnState || !card?.id) return false
  const bucket = turnState[ACTIVATED_PERMANENTS_SYMBOL]
  if (!bucket || bucket.turnNumber !== (Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 0)) {
    return false
  }
  return bucket.keys.has(permanentKey(card))
}

// Track whether a player has been dealt combat damage since their last turn ended
// (e.g. Marchesa, Resolute Monarch). Cleared for `endingSeatId` when their turn ends.
export function noteCombatDamageDealtToPlayer(turnState, seatId) {
  if (!turnState || typeof turnState !== 'object' || !Number.isSafeInteger(seatId)) return
  let set = turnState[COMBAT_DAMAGE_SINCE_LAST_TURN_SYMBOL]
  if (!(set instanceof Set)) {
    set = new Set()
    Object.defineProperty(turnState, COMBAT_DAMAGE_SINCE_LAST_TURN_SYMBOL, {
      value: set,
      writable: true,
      enumerable: true,
      configurable: true,
    })
  }
  set.add(seatId)
}

export function clearCombatDamageSinceLastTurnForSeat(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return
  const set = turnState[COMBAT_DAMAGE_SINCE_LAST_TURN_SYMBOL]
  if (set instanceof Set) set.delete(seatId)
}

export function wasPlayerDealtCombatDamageSinceLastTurn(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  const set = turnState[COMBAT_DAMAGE_SINCE_LAST_TURN_SYMBOL]
  return set instanceof Set && set.has(seatId)
}

// CR 606.3 + Oath of Teferi / Urza Assembles the Titans Ch. III / The Chain Veil:
// Base per-turn loyalty activation limit is max(1, static limits, player-effect limits)
// ("twice each turn rather than only once" does not stack additively with itself), plus
// any additive extra activations granted on the permanent (The Chain Veil).
export function maxLoyaltyActivationsPerTurn(seats, turnState, actorSeatId, card, getCardRuleDefinition) {
  let baseLimit = 1
  const seat = (seats ?? []).find((candidate) => candidate.id === actorSeatId)
  if (seat && typeof getCardRuleDefinition === 'function') {
    for (const permanent of seat.battlefieldCards ?? []) {
      const limits = activeRuleList(seats, turnState, permanent, 'loyaltyActivationsPerTurn', getCardRuleDefinition)
      for (const limit of limits) {
        if (Number.isSafeInteger(limit) && limit > baseLimit) baseLimit = limit
      }
    }
  }
  for (const effect of findPlayerEffects(turnState, 'loyaltyActivationsPerTurn', actorSeatId)) {
    if (Number.isSafeInteger(effect.amount) && effect.amount > baseLimit) baseLimit = effect.amount
  }
  const selfLimit = selfLoyaltyActivationsPerTurnLimit(seats, turnState, card, getCardRuleDefinition)
  if (selfLimit > baseLimit) baseLimit = selfLimit
  const minLimit = card?.loyaltyAbilityMinLimitTurnNumber === turnState?.turnNumber
    && Number.isSafeInteger(card?.loyaltyAbilityMinLimitThisTurn)
    ? card.loyaltyAbilityMinLimitThisTurn
    : 1
  if (minLimit > baseLimit) baseLimit = minLimit
  const additional = card?.loyaltyAbilityExtraActivationTurnNumber === turnState?.turnNumber
    && Number.isSafeInteger(card?.loyaltyAbilityExtraActivationsThisTurn)
    ? card.loyaltyAbilityExtraActivationsThisTurn
    : 0
  return baseLimit + additional
}

// Instant-speed loyalty activation (Teferi's Talent emblem, Jace's Machinations,
// Teferi, Temporal Archmage emblem). When `effect.subtype` is set, only planeswalkers
// with that subtype (derived characteristics) qualify.
export function canActivateLoyaltyAtInstantSpeed(seats, turnState, actorSeatId, card, getCardRuleDefinition = null) {
  if (!turnState || !card || !Number.isSafeInteger(actorSeatId)) return false
  if (selfInstantSpeedLoyaltyAllowed(seats, turnState, card, getCardRuleDefinition)) return true
  const effects = findPlayerEffects(turnState, 'instantLoyaltyActivation', actorSeatId)
  if (effects.length === 0) return false
  let subtypeLine = null
  for (const effect of effects) {
    if (typeof effect.subtype !== 'string' || effect.subtype.length === 0) return true
    if (subtypeLine === null) {
      const derived = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats ?? [], turnState)
      const fullTypeLine = derived.typeLine ?? card.type_line ?? ''
      subtypeLine = fullTypeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''
    }
    const escaped = effect.subtype.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(subtypeLine)) return true
  }
  return false
}

// CR 704.5i exception (Sanctum Lurker: "Planeswalkers you control aren't put into
// their owners' graveyards for having 0 loyalty.").
export function planeswalkerSurvivesZeroLoyalty(seats, turnState, seat, card, getCardRuleDefinition) {
  if (!seat || !card || typeof getCardRuleDefinition !== 'function') return false
  for (const permanent of seat.battlefieldCards ?? []) {
    const rules = activeRuleList(seats, turnState, permanent, 'planeswalkersSurviveZeroLoyalty', getCardRuleDefinition)
    if (rules.some((value) => value === true)) return true
  }
  return false
}

// Emblem-backed exile play permissions (e.g. Tibalt, Cosmic Impostor emblem):
// persists for the rest of the game even after the planeswalker leaves the battlefield.
export function emblemExilePlayPermissions(turnState, actorSeatId) {
  if (!turnState || !Number.isSafeInteger(actorSeatId)) return []
  return findPlayerEffects(turnState, 'exilePlayPermission', actorSeatId).map((effect) => ({
    controllerSeatId: effect.controllerSeatId ?? actorSeatId,
    sourceCardId: effect.sourceCardId ?? '',
    sourceExits: Number.isSafeInteger(effect.sourceExits) ? effect.sourceExits : 0,
    linkedToSource: effect.linkedToSource === true,
    allowLandPlay: effect.allowLandPlay === true,
    anyColorMana: effect.anyColorMana === true,
    ...(effect.anyTypeMana === true ? { anyTypeMana: true } : {}),
  }))
}
