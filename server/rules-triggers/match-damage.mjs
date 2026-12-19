// Damage-dealt and damage-tracking trigger predicate matcher.
// Tier 1 module — imports only ./shared.mjs within server/rules-triggers/.

import { batchDamageTotal } from './shared.mjs'
import { didSeatAttackSeatLastTurn } from '../engine/combat-restrictions.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasCreatureSubtype, isCreature } from '../rules-characteristics.mjs'
import { matchesDamageConditions } from '../rules-state.mjs'

export function matchDamagePredicates(matchCtx) {
  const { seats, turnState, events, event, definition } = matchCtx
  // P6.3D: Imodane, the Pyrohammer ("instant or sorcery spell you control that targets only a single creature deals damage to that creature")
  if (definition.requires.imodaneSingleCreatureDamage === true
    && (event.imodaneSingleCreatureDamage !== true || event.sourceControllerSeatId !== definition.controllerSeatId)) return false
  if (definition.requires.damageToSourceCard === true
    && event.targetCardId !== definition.sourceCardId) return false
  if (definition.requires.positiveDamage === true
    && (!Number.isSafeInteger(event.amount) || event.amount <= 0)) return false
  if (definition.requires.damageToController === true
    && event.targetSeatId !== definition.controllerSeatId) return false
  if (definition.requires.damageSourceControlledByController === true
    && event.sourceControllerSeatId !== definition.controllerSeatId) return false
  if (definition.requires.damageSourceDifferentFromSource === true
    && event.sourceCardId === definition.sourceCardId) return false
  if (definition.requires.damageToOpponent === true
    && (event.targetSeatId === definition.controllerSeatId
      || event.targetControllerSeatId === definition.controllerSeatId
      || !Number.isSafeInteger(event.targetSeatId)
        && !Number.isSafeInteger(event.targetControllerSeatId))) return false
  if (definition.requires.attachedCreatureDealtDamageToDyingCreatureThisTurn === true) {
    if (event.type !== 'creature-died'
      || !turnState.damageEquipmentCardIdsByTargetCardIdThisTurn?.[event.cardId]
        ?.includes(definition.sourceCardId)) return false
  }
  if (definition.requires.attachedCreatureDidNotDealCombatDamageToCreatureThisTurn === true) {
    const attachedCreatureId =
      findBattlefieldCard(seats, definition.sourceCardId)?.card.attachedToCardId
    if (typeof attachedCreatureId !== 'string'
      || turnState.combatDamageCreatureSourceCardIdsThisTurn?.includes(attachedCreatureId)) return false
  }
  if (definition.requires.combatDamageToPlayer === true
    && (event.combatDamage !== true
      || !Number.isSafeInteger(event.targetSeatId)
      || typeof event.targetCardId === 'string')) return false
  if (definition.requires.combatDamageToPlayerOrBattle === true) {
    const battleTarget = typeof event.targetCardId === 'string'
      ? findBattlefieldCard(seats, event.targetCardId)
      : null
    if (event.combatDamage !== true
      || !(Number.isSafeInteger(event.targetSeatId)
        || battleTarget
          && /\bBattle\b/i.test(deriveCardCharacteristics(
            battleTarget.card,
            turnState.continuousEffects ?? [],
            seats,
            turnState,
          ).typeLine))) return false
  }
  if (definition.requires.combatDamageToPlayerOrPlaneswalker === true) {
    const planeswalkerTarget = typeof event.targetCardId === 'string'
      ? findBattlefieldCard(seats, event.targetCardId)
      : null
    if (event.combatDamage !== true
      || !(Number.isSafeInteger(event.targetSeatId)
        || planeswalkerTarget
          && /\bPlaneswalker\b/i.test(deriveCardCharacteristics(
            planeswalkerTarget.card,
            turnState.continuousEffects ?? [],
            seats,
            turnState,
          ).typeLine))) return false
  }
  if (definition.requires.combatDamageToController === true
    && (event.targetSeatId !== definition.controllerSeatId
      || event.combatDamage !== true
      || typeof event.targetCardId === 'string')) return false
  if (definition.requires.combatDamageToOpponent === true
    && (event.combatDamage !== true
      || !Number.isSafeInteger(event.targetSeatId)
      || event.targetSeatId === definition.controllerSeatId
      || typeof event.targetCardId === 'string')) return false
  if (definition.requires.creatureDamageSource === true
    && event.sourceIsCreature !== true) return false
  if (definition.requires.acidicDaggerDamageTrigger === true
    || definition.requires.acidicDaggerTargetLeaves === true) {
    const source = findBattlefieldCard(seats, definition.sourceCardId)?.card
    if (!source || source.acidicDaggerTargetCreatureTurnNumber !== turnState.turnNumber
      || definition.requires.acidicDaggerDamageTrigger === true
        && (event.combatDamage !== true
          || source.acidicDaggerTargetCreatureId !== event.sourceCardId
          || !(() => {
            const target = findBattlefieldCard(seats, event.targetCardId)?.card
            const characteristics = target
              ? deriveCardCharacteristics(target, turnState.continuousEffects ?? [], seats, turnState)
              : null
            return target && characteristics && isCreature(target, characteristics)
              && !hasCreatureSubtype(target, 'Wall', characteristics)
          })())
      || definition.requires.acidicDaggerTargetLeaves === true
        && source.acidicDaggerTargetCreatureId !== event.cardId) return false
  }
  if (definition.event.p64dDamagedPlayerAttackedYouLastTurn === true) {
    if (!Number.isSafeInteger(event.targetSeatId)
      || !didSeatAttackSeatLastTurn(seats, event.targetSeatId, definition.controllerSeatId)) return false
  }
  if (definition.event.p64dChosenColorToYouOrWhiteCreature === true) {
    const srcAura = findBattlefieldCard(seats, definition.sourceCardId)?.card
    const chosen = String(srcAura?.chosenColors?.[0] ?? srcAura?.chosenColor ?? '').toLowerCase()
    const letter = chosen === 'white' ? 'W' : chosen === 'blue' ? 'U' : chosen === 'black' ? 'B' : chosen === 'red' ? 'R' : chosen === 'green' ? 'G' : chosen.toUpperCase()
    if (!letter) return false
    const dmgSrc = findBattlefieldCard(seats, event.sourceCardId)
    const dmgColors = dmgSrc
      ? (deriveCardCharacteristics(dmgSrc.card, turnState.continuousEffects ?? [], seats, turnState).colors ?? [])
      : (event.sourceColors ?? [])
    if (!dmgColors.includes(letter)) return false
    const toYou = typeof event.targetCardId !== 'string' && event.targetSeatId === definition.controllerSeatId
    let toWhiteCreature = false
    if (typeof event.targetCardId === 'string') {
      const tgt = findBattlefieldCard(seats, event.targetCardId)
      if (tgt && tgt.seat.id === definition.controllerSeatId) {
        const tCh = deriveCardCharacteristics(tgt.card, turnState.continuousEffects ?? [], seats, turnState)
        toWhiteCreature = isCreature(tgt.card, tCh) && (tCh.colors ?? []).includes('W')
      }
    }
    if (!toYou && !toWhiteCreature) return false
  }
  if (definition.event.p65dDamagedPlayerOrPlaneswalker === true || definition.p65dDamagedPlayerOrPlaneswalker === true) {
    const hitPlayer = Number.isSafeInteger(event.targetSeatId)
    const hitPw = typeof event.targetCardId === 'string' && (() => {
      const t = findBattlefieldCard(seats, event.targetCardId)
      const ch = t ? deriveCardCharacteristics(t.card, turnState.continuousEffects ?? [], seats, turnState) : null
      const tl = String(ch?.typeLine ?? t?.card?.type_line ?? event.targetTypeLine ?? '')
      return /\bPlaneswalker\b/i.test(tl)
    })()
    if (!hitPlayer && !hitPw) return false
  }
  if (definition.event.p65fOtherYourSourceExactOne === true || definition.p65fOtherYourSourceExactOne === true) {
    if (event.amount !== 1) return false
    if (event.sourceControllerSeatId !== definition.controllerSeatId) return false
    if (event.sourceCardId === definition.sourceCardId) return false
  }
  if (definition.event.p64eTokenYouControlSource === true || definition.p64eTokenYouControlSource === true) {
    const src = typeof event.sourceCardId === 'string' ? findBattlefieldCard(seats, event.sourceCardId) : null
    const isTokenSrc = event.sourceIsToken === true || src?.card?.isToken === true
    const srcSeatId = event.sourceControllerSeatId ?? src?.seat?.id
    if (!isTokenSrc || srcSeatId !== definition.controllerSeatId) return false
  }
  if (definition.requires.combatDamage === true && event.combatDamage !== true) return false
  if (Number.isSafeInteger(definition.requires.damageToControllerThisTurnAtLeast)
    && (turnState.damageDealtToSeatsThisTurn?.[definition.controllerSeatId] ?? 0)
      < definition.requires.damageToControllerThisTurnAtLeast) return false
  if (definition.requires.combatDamageToCreature === true) {
    const damagedCreature = typeof event.targetCardId === 'string'
      ? findBattlefieldCard(seats, event.targetCardId)
      : null
    const characteristics = damagedCreature
      ? deriveCardCharacteristics(
        damagedCreature.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      : null
    if (event.combatDamage !== true
      || event.targetIsCreature !== true
        && (!damagedCreature || !isCreature(damagedCreature.card, characteristics))) return false
  }
  if (definition.event.playerDamage
    && (!Number.isSafeInteger(event.targetSeatId) || typeof event.targetCardId === 'string')) return false
  if (definition.event.combatDamage && event.combatDamage !== true) return false
  // "Whenever a <source> deals damage to <recipient>" (T2): the shared damage conditions.
  // PRE40: when `oncePerBatch: true` checks a damage `amount` threshold, compare against the batch total (Innocent Bystander).
  const damageCheckEvent = definition.event.oncePerBatch === true
    && definition.event.damageConditions?.amount !== undefined && event.type === 'damage-dealt'
    ? { ...event, amount: batchDamageTotal(events, definition, event, seats, turnState) }
    : event
  if (definition.event.damageConditions && !matchesDamageConditions(seats, turnState,
    { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId },
    definition.event.damageConditions, damageCheckEvent)) return false
  if (definition.event.damageSourceCreature === true) {
    const damageSource = findBattlefieldCard(seats, event.sourceCardId)
    const damageSourceCharacteristics = damageSource
      ? deriveCardCharacteristics(
        damageSource.card, turnState.continuousEffects ?? [], seats, turnState,
      )
      : null
    if (!damageSource || !isCreature(damageSource.card, damageSourceCharacteristics)) return false
    if (definition.event.damageSourceController === 'controller'
      && damageSource.seat.id !== definition.controllerSeatId) return false
  }
  if (typeof definition.event.damageSourceCardType === 'string') {
    const damageSource = findBattlefieldCard(seats, event.sourceCardId)
    const characteristics = damageSource
      ? deriveCardCharacteristics(damageSource.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!characteristics || !new RegExp(`\\b${definition.event.damageSourceCardType}\\b`, 'i')
      .test(characteristics.typeLine.split(/\s+[—-]\s+/, 1)[0])) return false
  }
  if (definition.event.sourceSubtype) {
    const source = findBattlefieldCard(seats, event.sourceCardId)
    const characteristics = source
      ? deriveCardCharacteristics(source.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!source || !characteristics
      || !characteristics.typeLine.split(/\s+[—-]\s+/, 2)[1]
        ?.split(/\s+/).includes(definition.event.sourceSubtype)) return false
  }
  if (definition.requires.excessNoncombatDamageToOpponentCreature === true
    && (event.type !== 'damage-dealt'
      || event.combatDamage === true
      || event.targetIsCreature !== true
      || !Number.isSafeInteger(event.excessDamage) || event.excessDamage <= 0
      || event.targetControllerSeatId === definition.controllerSeatId)) return false
  if (definition.event.creatureDamageTarget && event.targetIsCreature !== true) {
    const target = findBattlefieldCard(seats, event.targetCardId)
    const characteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!target || !isCreature(target.card, characteristics)) return false
  }
  if (definition.event.damageTargetController === 'controller'
    && event.targetControllerSeatId !== definition.controllerSeatId) return false
  if (definition.event.damageTargetController === 'opponent'
    && (!Number.isSafeInteger(event.targetControllerSeatId)
      || event.targetControllerSeatId === definition.controllerSeatId)) return false
  if (definition.event.oncePerBatch === true && event.type === 'damage-dealt' && event.isCombatDamage === true && Number.isSafeInteger(event.targetSeatId)) {
    event.p64dDamageBatchSourceIds = events
      .filter((e) => e?.type === 'damage-dealt' && e.isCombatDamage === true && e.targetSeatId === event.targetSeatId && e.sourceControllerSeatId === definition.controllerSeatId && typeof e.sourceCardId === 'string')
      .map((e) => e.sourceCardId)
  }
  return true
}
