import { registerTestResetHook } from '../util/test-reset-registry.mjs'
import {
  consumeShadowbaneShield,
  isProtectedPlayerFromSourceSeat,
  isSanwellDamagePrevented,
  recordFallenDamagedRecipient,
  shouldDeificationKeepOneLoyalty,
} from '../engine/domains/choices-and-players.mjs'
import {
  hasCreatureSubtype,
  hasLostAllAbilities,
  isCreature,
  isProtectedFromCard,
  isSeatCommanderCard,
} from '../rules-characteristics.mjs'
import { damageToSeatAsThoughInfect } from '../engine/mana-and-layer-rules.mjs'
import { noteMonarchChange } from '../engine/cycling-and-designations.mjs'
import { cantBecomeMonarch } from '../engine/player-and-venture-rules.mjs'
import { noteCombatDamageDealtToPlayer } from '../engine/domains/planeswalkers-and-loyalty.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { matchesStructuredProtection } from '../engine/protection-helpers.mjs'
import { damageCantBePrevented, hasPlayerEffect } from '../rules-state/player-effects.mjs'
import {
  applySoulEchoDamageReplacement,
  getBitterFeudMultiplier,
  hasAllDamageWither,
  isGhostlyFlameColorlessDamageSource,
  isQuestingBeastCombatDamageUnpreventable,
  isWallOfShadowsBlockingDamagePrevented,
} from '../engine/domains/combat-and-damage-shields.mjs'
import {
  applyEnduringAngelLifeReplacement,
  collectCustomCombatDamageChoices,
  customCombatDamageAssignments,
  recordCombatDamagedSeatOnPermanent,
  recordDamageMarkedBySource,
} from '../engine/domains/combat-runtime.mjs'
import { startProcedure } from '../engine/index.mjs'
import { replacedCounterAmount, replacedPlayerCounterAmount } from '../rules-state/counter-replacements.mjs'
import { cardHasRule, getPlayerStatics } from '../card-rules.mjs'
import {
  applyReplacementEffects,
  deriveCardCharacteristics,
  getKeywordValue,
  markSeatDamagedThisTurn,
  markSeatDealtCombatDamageThisTurn,
  markSeatLostLifeThisTurn,
  performStateBasedActions,
  queueTriggeredAbilities,
} from '../rules-engine.mjs'
import {
  adjustPermanentCounterForRules,
  changeLifeTotalForRules,
  recordSourceDamageThisTurn,
  turnIllusionaryMaskFaceUp,
} from '../rules-state.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../rules-state/rules-counters.mjs'
import { noteCounterPutter } from '../engine/counter-helpers.mjs'
import { recordDamageEvent } from '../engine/damage-history.mjs'
import { damageCausesNoLifeLoss } from '../engine/damage-replacements.mjs'
import {
  canDealCombatDamageThisStep,
  findBattlefieldCard,
  getAttackers,
  getBlockers,
  getBlockersForAttack,
  getCharacteristics,
  getCombatDamagePower,
  hasKeyword,
  isCreatureWithEffects,
  validateCombatKeywordValues,
} from './shared.mjs'

// RV36: one id for each combat damage resolution (a probe runs on a copy, so its ids never reach the real state).
let combatDamageBatchSequence = 0

export function resetCombatDamageBatchSequenceForTests() {
  combatDamageBatchSequence = 0
}

registerTestResetHook(resetCombatDamageBatchSequenceForTests)

export function resolveCombatDamage(seats, turnState, triggerDefinitions = [], options = {}) {
  if (!turnState.rulesEnabled || turnState.step !== 'combatDamage') {
    if (!turnState.rulesEnabled || turnState.step !== 'firstStrikeDamage') {
      return { ok: false, error: 'Combat damage can only be resolved during a combat damage step.' }
    }
  }
  if (turnState.damageResolved) return { ok: false, error: 'Combat damage has already been resolved for this step.' }
  const keywordValueError = validateCombatKeywordValues(seats, turnState)
  if (keywordValueError) return { ok: false, error: keywordValueError }

  // SC4: "you may have it assign its combat damage as though it weren't
  // blocked" (510.1c): each blocked attacker's controller chooses first.
  if (!options.probe) {
    const recorded = turnState.unblockedCombatDamage
    const decided = recorded?.turnNumber === turnState.turnNumber && recorded?.step === turnState.step
      ? new Set(recorded.decidedCardIds ?? []) : new Set()
    const choices = getAttackers(turnState).flatMap((attack) => {
      const attacker = findBattlefieldCard(seats, attack.cardId)
      if (!attacker || decided.has(attack.cardId) || getBlockersForAttack(turnState, attack).length === 0
        || !canDealCombatDamageThisStep(attacker.card, seats, turnState)
        || (getCharacteristics(attacker.card, seats, turnState).mayAssignCombatDamageAsUnblocked !== true
          && !hasPlayerEffect(turnState, 'assignDamageAsUnblockedThisTurn', attacker.seat.id))) return []
      return [{ cardId: attacker.card.id, seatId: attacker.seat.id, name: attacker.card.name }]
    })
    if (choices.length) {
      const started = startProcedure(seats, turnState, { kind: 'combatDamage', controllerSeatId: choices[0].seatId,
        label: 'Combat damage as though unblocked', program: [{ op: 'chooseUnblockedCombatDamage', choices }] })
      if (started.status === 'error') return { ok: false, error: started.error }
      if (started.status === 'waiting') return { ok: true, pendingKeywordChoice: true, turnState }
      return resolveCombatDamage(seats, turnState, triggerDefinitions, options)
    }
    const customChoices = collectCustomCombatDamageChoices(
      seats, turnState, getCombatDamagePower, canDealCombatDamageThisStep, getBlockersForAttack,
    )
    if (customChoices.length) {
      const started = startProcedure(seats, turnState, { kind: 'combatDamage', controllerSeatId: customChoices[0].chooserSeatId,
        label: 'Custom combat damage assignment', program: [{ op: 'chooseCustomCombatDamage', choices: customChoices }] })
      if (started.status === 'error') return { ok: false, error: started.error }
      if (started.status === 'waiting') return { ok: true, pendingKeywordChoice: true, turnState }
      return resolveCombatDamage(seats, turnState, triggerDefinitions, options)
    }
  }
  if (!options.probe && !options.replacementOrders) {
    const probeSeats = structuredClone(seats)
    const probeTurnState = structuredClone(turnState)
    const probe = resolveCombatDamage(probeSeats, probeTurnState, [], {
      probe: true,
      ...(options.damageOrders ? { damageOrders: options.damageOrders } : {}),
    })
    if (probe.pendingReplacementOrders?.length) {
      const started = startProcedure(seats, turnState, {
        kind: 'combatDamage',
        controllerSeatId: probe.pendingReplacementOrders[0].chooserSeatId,
        label: probe.phase === 'lifelink' ? 'Combat lifelink replacement order' : 'Combat damage replacement order',
        program: [{
          op: 'orderReplacementEvents',
          choices: probe.pendingReplacementOrders,
          context: {
            phase: probe.phase,
            ...(options.damageOrders ? { damageOrders: options.damageOrders } : {}),
          },
        }],
      })
      if (started.status === 'error') return { ok: false, error: started.error }
      return { ok: true, pendingKeywordChoice: started.status === 'waiting', turnState }
    }
  }
  const effectiveReplacementOrders = options.replacementOrders ?? options.damageOrders

  const damageByCard = new Map()
  const minusOneCountersByCard = new Map()
  const planeswalkerDamageByCard = new Map()
  const battleDamageByCard = new Map()
  const deathtouchDamage = new Set()
  const lifeChanges = new Map()
  // RV42: each lifelink source's gain is a life gain of its own (702.15b, 119.9), with its replacements and triggers.
  const lifelinkGains = []
  // O23G: the combat damage each player is dealt this step (the life floor of "damage that would reduce your life total to less than 1").
  const combatDamageToSeats = new Map()
  const poisonChanges = new Map()
  const monarchDamageControllerSeatIds = []
  const initiativeDamageControllerSeatIds = []
  const ruleEvents = []
  const pendingReplacementOrders = []
  let damageEventIndex = 0
  // RV36: the combat damage of this step is dealt at once: "the next time that source would deal damage" is used up by all of it (614.1, 120.2).
  const damageBatchId = `combat-${combatDamageBatchSequence += 1}`
  const shieldedCardIds = new Set()
  const canDealDamageThisStep = (card) => {
    return canDealCombatDamageThisStep(card, seats, turnState)
  }
  const hasAttackingDeathtouch = (seat, card) => hasKeyword(card, 'Deathtouch', seats, turnState)
    || getAttackers(turnState).some((attack) => attack.cardId === card.id)
      && (seat.battlefieldCards ?? []).some((permanent) =>
        cardHasRule(permanent, 'grantsDeathtouchToAttackingCreatures') === true)
  const addCreatureDamage = (cardId, amount, deathtouch, wither, putterSeatId) => {
    if (wither) {
      let byPutter = minusOneCountersByCard.get(cardId)
      if (!byPutter) {
        byPutter = new Map()
        minusOneCountersByCard.set(cardId, byPutter)
      }
      byPutter.set(putterSeatId, (byPutter.get(putterSeatId) ?? 0) + amount)
    } else {
      damageByCard.set(cardId, (damageByCard.get(cardId) ?? 0) + amount)
    }
    if (deathtouch && amount > 0) deathtouchDamage.add(cardId)
  }
  const addLifeChange = (seatId, amount) => {
    // Lifelink can't gain life for a player who can't gain life (PS1).
    if (amount > 0 && getPlayerStatics(seats, turnState, seatId).cantGainLife) return
    if (amount > 0) {
      lifelinkGains.push({ seatId, amount })
      return
    }
    lifeChanges.set(seatId, (lifeChanges.get(seatId) ?? 0) + amount)
  }
  const addPoisonChange = (seatId, amount) => {
    poisonChanges.set(seatId, (poisonChanges.get(seatId) ?? 0) + amount)
  }
  const dealDamage = (sourceSeat, sourceCard, targetCard, targetSeat, amount, excludeEffectIds) => {
    if (amount <= 0) return
    const eventIndex = damageEventIndex++
    turnIllusionaryMaskFaceUp(sourceCard, sourceSeat.id, ruleEvents)
    const damageEvent = {
      type: 'damage',
      sourceCardId: sourceCard.id,
      sourceControllerSeatId: sourceSeat.id,
      sourceIsCreature: isCreatureWithEffects(sourceCard, seats, turnState),
      targetCardId: targetCard?.id,
      targetSeatId: targetSeat?.id,
      amount,
      combatDamage: true,
    }
    const bitterMult = getBitterFeudMultiplier(seats, turnState, damageEvent, cardHasRule, hasLostAllAbilities)
    if (bitterMult > 1 && damageEvent.amount > 0) damageEvent.amount = Math.min(100000, damageEvent.amount * bitterMult)
    // Combat damage is dealt at once: a shield counter removed for one event
    // of this step replaces the permanent's other combat damage too (122.1c).
    // DP1: when damage can't be prevented, the counter is removed once and
    // all the damage is dealt.
    const unpreventable = damageCantBePrevented(turnState, damageEvent)
      || isQuestingBeastCombatDamageUnpreventable(seats, turnState, damageEvent, cardHasRule, hasLostAllAbilities)
    const shieldUsed = targetCard && shieldedCardIds.has(targetCard.id)
    if (shieldUsed && !unpreventable) return
    const shieldsBefore = targetCard ? getCounterAmount(targetCard, 'shield') : 0
    if (options.probe) {
      const preview = applyReplacementEffects(seats, turnState, damageEvent, {
        allowDecision: true,
        damageBatchId,
        ...(effectiveReplacementOrders?.[String(eventIndex)]
          ? { replacementOrder: effectiveReplacementOrders[String(eventIndex)] }
          : {}),
        ...(excludeEffectIds ? { excludeEffectIds } : {}),
      })
      if (preview.pendingReplacementOrder) pendingReplacementOrders.push({ eventIndex,
        chooserSeatId: preview.pendingReplacementOrder.chooserSeatId,
        options: preview.pendingReplacementOrder.options,
        ...(preview.pendingReplacementOrder.decision ? { decision: preview.pendingReplacementOrder.decision } : {}),
        ...(preview.pendingReplacementOrder.optionalEffectId ? { optionalEffectId: preview.pendingReplacementOrder.optionalEffectId } : {}) })
    }
    const replaced = applyReplacementEffects(seats, turnState, damageEvent,
      { replacementOrder: effectiveReplacementOrders?.[String(eventIndex)], damageBatchId, ...(shieldUsed ? { shieldCounterUsed: true } : {}),
        ...(excludeEffectIds ? { excludeEffectIds } : {}) })
    if (targetCard && getCounterAmount(targetCard, 'shield') < shieldsBefore) shieldedCardIds.add(targetCard.id)
    if (replaced.sideEffectEvents?.length) ruleEvents.push(...replaced.sideEffectEvents)
    // DR1: a part of the damage redirected elsewhere ("the next 1 damage") is
    // combat damage the same source deals to the new recipient.
    for (const split of replaced.splitEvents ?? []) {
      dealDamage(sourceSeat, sourceCard,
        typeof split.event.targetCardId === 'string' ? findBattlefieldCard(seats, split.event.targetCardId)?.card ?? null : null,
        Number.isSafeInteger(split.event.targetSeatId) ? seats.find((seat) => seat.id === split.event.targetSeatId) ?? null : null,
        split.event.amount, split.excludeEffectIds)
    }
    let actualAmount = replaced.event.amount ?? 0
    if (actualAmount <= 0) return
    const actualTargetCard = typeof replaced.event.targetCardId === 'string'
      ? findBattlefieldCard(seats, replaced.event.targetCardId)?.card ?? null
      : null
    const actualTargetSeat = Number.isSafeInteger(replaced.event.targetSeatId)
      ? seats.find((seat) => seat.id === replaced.event.targetSeatId && !seat.isEliminated)
      : null
    const rawCombatSrcChars = getCharacteristics(sourceCard, seats, turnState)
    const combatSrcCharsForProt = isGhostlyFlameColorlessDamageSource(seats, turnState, sourceCard, rawCombatSrcChars, cardHasRule, hasLostAllAbilities)
      ? { ...rawCombatSrcChars, colors: [] }
      : rawCombatSrcChars
    if (actualTargetCard) {
      turnIllusionaryMaskFaceUp(
        actualTargetCard,
        findBattlefieldCard(seats, actualTargetCard.id)?.seat.id,
        ruleEvents,
      )
      const targetHolder = findBattlefieldCard(seats, actualTargetCard.id)
      if (!unpreventable && isSanwellDamagePrevented(actualTargetCard, targetHolder?.seat, seats, turnState, cardHasRule, hasLostAllAbilities, deriveCardCharacteristics)) return
      if (!unpreventable && sourceCard) {
        const srcChars = getCharacteristics(sourceCard, seats, turnState)
        const sb = consumeShadowbaneShield(turnState, {
          damageSourceCardId: sourceCard.id,
          damageSourceExits: sourceCard.battlefieldExits ?? 0,
          damageSourceColors: srcChars?.colors ?? sourceCard.colors ?? [],
          targetPermanentControllerSeatId: targetHolder?.seat?.id,
          targetIsCreature: isCreatureWithEffects(actualTargetCard, seats, turnState),
        })
        if (sb) {
          if (sb.gainLife && actualAmount > 0 && Number.isSafeInteger(sb.controllerSeatId)) {
            addLifeChange(sb.controllerSeatId, actualAmount)
          }
          return
        }
      }
      if (!unpreventable && isWallOfShadowsBlockingDamagePrevented(seats, turnState, replaced.event, cardHasRule, hasLostAllAbilities)) return
      if (!unpreventable && isProtectedFromCard(
        getCharacteristics(actualTargetCard, seats, turnState),
        sourceCard,
        combatSrcCharsForProt,
        { seats, turnState, sourceSeatId: sourceSeat?.id },
      )) return
      actualTargetCard.damagedTurnNumber = turnState.turnNumber
      if (actualAmount > 0 && sourceCard) {
        sourceCard.hasDealtDamage = true
        sourceCard.hasDealtCombatDamage = true
      }
      // O10C: who dealt it, recorded as the damage is marked (a creature that dies from it is checked before the turn history is read).
      if (actualAmount > 0 && typeof sourceCard?.id === 'string') {
        turnState.damageSourceCardIdsByCardThisTurn ??= {}
        const damagedBy = turnState.damageSourceCardIdsByCardThisTurn
        damagedBy[actualTargetCard.id] = [...new Set([...(damagedBy[actualTargetCard.id] ?? []), sourceCard.id])].slice(-100)
      }
      const targetTypeLine = getCharacteristics(actualTargetCard, seats, turnState).typeLine
      if (/\bBattle\b/i.test(targetTypeLine)) {
        battleDamageByCard.set(
          actualTargetCard.id,
          (battleDamageByCard.get(actualTargetCard.id) ?? 0) + actualAmount,
        )
      } else if (/\bPlaneswalker\b/i.test(targetTypeLine)) {
        planeswalkerDamageByCard.set(
          actualTargetCard.id,
          (planeswalkerDamageByCard.get(actualTargetCard.id) ?? 0) + actualAmount,
        )
      } else {
        const combatWither = hasKeyword(sourceCard, 'Wither', seats, turnState)
          || hasKeyword(sourceCard, 'Infect', seats, turnState)
          || hasAllDamageWither(seats, turnState, cardHasRule, hasLostAllAbilities)
        addCreatureDamage(
          actualTargetCard.id,
          actualAmount,
          hasAttackingDeathtouch(sourceSeat, sourceCard),
          combatWither,
          sourceSeat?.id,
        )
        if (actualAmount > 0 && sourceCard?.id && !combatWither) {
          recordDamageMarkedBySource(actualTargetCard, sourceCard.id, actualAmount, hasAttackingDeathtouch(sourceSeat, sourceCard))
        }
        if (sourceCard.runeswordEffectTurnNumber === turnState.turnNumber) {
          actualTargetCard.runeswordPreventRegenerationUntilTurnNumber = turnState.turnNumber
          actualTargetCard.runeswordExileIfDiesUntilTurnNumber = turnState.turnNumber
        }
      }
    } else {
      if (!actualTargetSeat || actualTargetSeat.isEliminated) return
      if (!unpreventable && isProtectedPlayerFromSourceSeat(actualTargetSeat.id, sourceSeat?.id, seats, turnState, cardHasRule, hasLostAllAbilities)) return
      if (!unpreventable && sourceCard) {
        const srcChars = getCharacteristics(sourceCard, seats, turnState)
        const sb = consumeShadowbaneShield(turnState, {
          damageSourceCardId: sourceCard.id,
          damageSourceExits: sourceCard.battlefieldExits ?? 0,
          damageSourceColors: srcChars?.colors ?? sourceCard.colors ?? [],
          targetSeatId: actualTargetSeat.id,
        })
        if (sb) {
          if (sb.gainLife && actualAmount > 0 && Number.isSafeInteger(sb.controllerSeatId)) {
            addLifeChange(sb.controllerSeatId, actualAmount)
          }
          return
        }
      }
      if (!unpreventable && sourceCard) {
        const defenderProtections = getPlayerStatics(seats, turnState, actualTargetSeat.id).protections ?? []
        if (defenderProtections.some((entry) => matchesStructuredProtection(
          entry,
          sourceCard,
          combatSrcCharsForProt,
          { seats, turnState, sourceSeatId: sourceSeat?.id, targetSeatId: actualTargetSeat.id },
          { isCreature, hasCreatureSubtype, matchesObject },
        ))) return
      }
      if (actualAmount > 0) {
        const soulPrevented = applySoulEchoDamageReplacement(seats, turnState, { targetSeatId: actualTargetSeat.id, amount: actualAmount }, ruleEvents)
        if (soulPrevented > 0) {
          actualAmount = Math.max(0, actualAmount - soulPrevented)
          if (actualAmount <= 0) return
        }
      }
      if (actualAmount > 0 && sourceCard) {
        sourceCard.hasDealtDamage = true
        sourceCard.hasDealtCombatDamage = true
        recordCombatDamagedSeatOnPermanent(sourceCard, actualTargetSeat.id)
      }
      if (hasKeyword(sourceCard, 'Infect', seats, turnState) || damageToSeatAsThoughInfect(seats, turnState, actualTargetSeat)) {
        addPoisonChange(actualTargetSeat.id, actualAmount)
      } else {
        combatDamageToSeats.set(actualTargetSeat.id, (combatDamageToSeats.get(actualTargetSeat.id) ?? 0) + actualAmount)
        if (!getPlayerStatics(seats, turnState, actualTargetSeat.id).cantLoseLife) {
          addLifeChange(actualTargetSeat.id, -actualAmount)
        }
      }
      markSeatDamagedThisTurn(turnState, actualTargetSeat.id, actualAmount, true)
      if (actualTargetSeat.id === turnState.monarchSeatId) {
        monarchDamageControllerSeatIds.push(sourceSeat.id)
      }
      if (actualAmount > 0 && actualTargetSeat.id === turnState.initiativeSeatId) initiativeDamageControllerSeatIds.push(sourceSeat.id)
      if (actualAmount > 0 && !actualTargetCard) {
        const commanderOwnerSeat = seats.find((seat) => isSeatCommanderCard(seat, sourceCard))
        markSeatDealtCombatDamageThisTurn(turnState, sourceSeat.id, sourceCard, Boolean(commanderOwnerSeat))
        // CR 704.6c / CR 903.10a: Track combat damage dealt to a player by each commander permanent.
        if (commanderOwnerSeat && typeof sourceCard?.id === 'string') {
          actualTargetSeat.commanderDamageByCardId ??= {}
          const prevByCard = Number.isSafeInteger(actualTargetSeat.commanderDamageByCardId[sourceCard.id])
            ? actualTargetSeat.commanderDamageByCardId[sourceCard.id]
            : 0
          actualTargetSeat.commanderDamageByCardId[sourceCard.id] = prevByCard + actualAmount
          if (commanderOwnerSeat.id !== actualTargetSeat.id) {
            const isPartnerSlot = commanderOwnerSeat.partnerCommanderCard?.id === sourceCard.id
              || (commanderOwnerSeat.commanderCard?.id !== sourceCard.id
                && Array.isArray(commanderOwnerSeat.commanderIds)
                && commanderOwnerSeat.commanderIds[1] === sourceCard.id)
            const slotKey = isPartnerSlot ? 'partner' : 'commander'
            actualTargetSeat.commanderDamage ??= {}
            const sourceEntry = actualTargetSeat.commanderDamage[commanderOwnerSeat.id] ?? { commander: 0, partner: 0 }
            const prevSlot = Number.isSafeInteger(sourceEntry[slotKey]) ? sourceEntry[slotKey] : 0
            sourceEntry[slotKey] = prevSlot + actualAmount
            actualTargetSeat.commanderDamage[commanderOwnerSeat.id] = sourceEntry
          }
        }
      }
      if (hasKeyword(sourceCard, 'Toxic', seats, turnState)) {
        addPoisonChange(actualTargetSeat.id, getKeywordValue(sourceCard, 'Toxic', seats, turnState))
      }
    }
    if (hasKeyword(sourceCard, 'Lifelink', seats, turnState)) addLifeChange(sourceSeat.id, actualAmount)
    let combatExcessDamage = 0
    if (actualTargetCard) {
      const targetChars = getCharacteristics(actualTargetCard, seats, turnState)
      if (isCreatureWithEffects(actualTargetCard, seats, turnState) && Number.isSafeInteger(targetChars.toughness)) {
        const priorMarked = Math.max(0, Number.isSafeInteger(actualTargetCard.damageMarked) ? actualTargetCard.damageMarked : 0)
        const pendingBefore = Math.max(0, (damageByCard.get(actualTargetCard.id) ?? actualAmount) - actualAmount)
        const baseExcess = Math.max(0, actualAmount - Math.max(0, targetChars.toughness - priorMarked - pendingBefore))
        combatExcessDamage = hasAttackingDeathtouch(sourceSeat, sourceCard) && actualAmount > 1
          ? Math.max(baseExcess, actualAmount - 1) : baseExcess
      } else if (/\bPlaneswalker\b/i.test(targetChars.typeLine ?? '')) {
        const priorLoyalty = Math.max(0, getCounterAmount(actualTargetCard, 'loyalty')
          - Math.max(0, (planeswalkerDamageByCard.get(actualTargetCard.id) ?? actualAmount) - actualAmount))
        combatExcessDamage = Math.max(0, actualAmount - priorLoyalty)
      }
    }
    const sourceChars = getCharacteristics(sourceCard, seats, turnState)
    const targetControllerSeatId = actualTargetCard
      ? findBattlefieldCard(seats, actualTargetCard.id)?.seat.id : undefined
    recordSourceDamageThisTurn(turnState, sourceCard.id, actualTargetCard ? undefined : replaced.event.targetSeatId, actualAmount)
    recordDamageEvent(turnState, {
      sourceCardId: sourceCard.id,
      sourceExits: sourceCard.battlefieldExits ?? 0,
      sourceName: sourceCard.name ?? '',
      sourceControllerSeatId: sourceSeat.id,
      sourceTypeLine: sourceChars?.typeLine ?? sourceCard.type_line ?? '',
      sourceColors: sourceChars?.colors ?? sourceCard.colors ?? [],
      sourceIsCreature: isCreatureWithEffects(sourceCard, seats, turnState),
      sourceIsSpell: false,
      targetCardId: actualTargetCard?.id,
      ...(actualTargetCard ? { targetExits: actualTargetCard.battlefieldExits ?? 0 } : {}),
      targetSeatId: actualTargetCard ? undefined : replaced.event.targetSeatId,
      targetControllerSeatId,
      amount: actualAmount,
      combatDamage: true,
      excessDamage: combatExcessDamage,
      targetIsCreatureOrPlaneswalker: Boolean(actualTargetCard && (isCreatureWithEffects(actualTargetCard, seats, turnState)
        || /\bPlaneswalker\b/i.test(String(getCharacteristics(actualTargetCard, seats, turnState)?.typeLine ?? actualTargetCard.type_line ?? '')))),
    })
    if (actualAmount > 0) {
      if (!actualTargetCard && Number.isSafeInteger(replaced.event.targetSeatId)) {
        noteCombatDamageDealtToPlayer(turnState, replaced.event.targetSeatId)
        recordFallenDamagedRecipient(turnState, sourceCard, replaced.event.targetSeatId, null, '')
      } else if (actualTargetCard) {
        const targetTl = String(getCharacteristics(actualTargetCard, seats, turnState)?.typeLine ?? actualTargetCard.type_line ?? '')
        recordFallenDamagedRecipient(turnState, sourceCard, null, actualTargetCard, targetTl)
      }
    }
    ruleEvents.push({
      type: 'damage-dealt',
      sourceCardId: sourceCard.id,
      sourceControllerSeatId: sourceSeat.id,
      sourceIsCreature: isCreatureWithEffects(sourceCard, seats, turnState),
      targetCardId: actualTargetCard?.id,
      targetIsCreature: Boolean(actualTargetCard
        && isCreatureWithEffects(actualTargetCard, seats, turnState)),
      ...(actualTargetCard && (turnState.blockers ?? []).some((entry) => entry.cardId === actualTargetCard.id)
        ? { targetWasBlocking: true } : {}),
      targetControllerSeatId,
      targetSeatId: actualTargetCard
        ? undefined : replaced.event.targetSeatId,
      // A13: the player was the monarch as the damage was dealt ("while you're the monarch").
      ...(!actualTargetCard && Number.isSafeInteger(replaced.event.targetSeatId) && replaced.event.targetSeatId === turnState.monarchSeatId
        ? { recipientWasMonarch: true } : {}),
      amount: actualAmount,
      combatDamage: true,
      ...(combatExcessDamage > 0 ? { excessDamage: combatExcessDamage } : {}),
    })
  }

  for (const attack of getAttackers(turnState)) {
    const attacker = findBattlefieldCard(seats, attack.cardId)
    if (!attacker || !canDealDamageThisStep(attacker.card)) continue
    turnIllusionaryMaskFaceUp(attacker.card, attacker.seat.id, ruleEvents)
    const power = getCombatDamagePower(attacker.card, seats, turnState)
    if (power === null) return { ok: false, error: `${attacker.card.name} needs numeric power to deal combat damage.` }

    const customAssignments = customCombatDamageAssignments(turnState, attack.cardId)
    if (Array.isArray(customAssignments) && customAssignments.length > 0) {
      for (const entry of customAssignments) {
        if (entry.cardId) {
          const target = findBattlefieldCard(seats, entry.cardId)
          if (target) dealDamage(attacker.seat, attacker.card, target.card, null, entry.amount)
        } else if (Number.isSafeInteger(entry.seatId)) {
          const targetSeat = seats.find((s) => s.id === entry.seatId)
          if (targetSeat) dealDamage(attacker.seat, attacker.card, null, targetSeat, entry.amount)
        }
      }
      continue
    }

    const asUnblocked = turnState.unblockedCombatDamage?.turnNumber === turnState.turnNumber
      && turnState.unblockedCombatDamage?.step === turnState.step
      && (turnState.unblockedCombatDamage.cardIds ?? []).includes(attack.cardId)
    // SC4: a blocked attacker assigning its damage as though it weren't blocked.
    const blockerAssignments = asUnblocked ? [] : getBlockersForAttack(turnState, attack)
    // CW2: blocked, though each creature blocking it was removed from combat
    // (509.1h): no damage, or all of it to the player with trample (702.19e).
    if (blockerAssignments.length === 0 && (asUnblocked || attack.remainsBlocked !== true)) {
      if (attacker.card.delifsCubeTurnNumber === turnState.turnNumber) {
        const source = findBattlefieldCard(seats, attacker.card.delifsCubeSourceCardId)
        if (source && getCounterAmount(source.card, 'cube') < 999) {
          adjustPermanentCounter(source.card, 'cube', 1)
          ruleEvents.push({
            type: 'counter-added',
            cardId: source.card.id,
            seatId: source.seat.id,
            counterType: 'cube',
            amount: 1,
          })
        }
        delete attacker.card.delifsCubeSourceCardId
        delete attacker.card.delifsCubeTurnNumber
        continue
      }
      if (attack.defenderCardId) {
        const target = findBattlefieldCard(seats, attack.defenderCardId)
        if (target) dealDamage(attacker.seat, attacker.card, target.card, null, power)
      } else {
        dealDamage(attacker.seat, attacker.card, null, seats.find((seat) => seat.id === attack.defenderSeatId), power)
      }
      continue
    }

    const byId = new Map(blockerAssignments.map((entry) => [entry.cardId, entry]))
    const orderedBlockers = [
      ...(attack.blockerOrder ?? []).filter((id) => byId.has(id)),
      ...blockerAssignments.map((entry) => entry.cardId).filter((id) => !(attack.blockerOrder ?? []).includes(id)),
    ]
    let remainingPower = power
    let lastPresentBlocker = null
    for (const blockerId of orderedBlockers) {
      const blocker = findBattlefieldCard(seats, blockerId)
      if (!blocker) continue
      turnIllusionaryMaskFaceUp(blocker.card, blocker.seat.id, ruleEvents)
      lastPresentBlocker = blocker
      const toughness = getCharacteristics(blocker.card, seats, turnState).toughness
      const marked = (Number.isSafeInteger(blocker.card.damageMarked) ? blocker.card.damageMarked : 0)
        + (damageByCard.get(blocker.card.id) ?? 0)
      const hasDeathtouchMarked = blocker.card.deathtouchDamageMarked === true
        || deathtouchDamage.has(blocker.card.id)
      const lethalDamage = hasAttackingDeathtouch(attacker.seat, attacker.card)
        ? ((toughness !== null && marked >= toughness) || hasDeathtouchMarked ? 0 : 1)
        : toughness === null ? null : Math.max(0, toughness - marked)
      if (lethalDamage === null) return { ok: false, error: `${blocker.card.name} needs numeric toughness for combat damage assignment.` }
      const assignedDamage = Math.min(remainingPower, lethalDamage)
      dealDamage(attacker.seat, attacker.card, blocker.card, null, assignedDamage)
      remainingPower -= assignedDamage
      if (remainingPower === 0) break
    }
    if (remainingPower > 0) {
      if (hasKeyword(attacker.card, 'Trample', seats, turnState)) {
        if (attack.defenderCardId) {
          const target = findBattlefieldCard(seats, attack.defenderCardId)
          if (target) dealDamage(attacker.seat, attacker.card, target.card, null, remainingPower)
        } else {
          dealDamage(attacker.seat, attacker.card, null, seats.find((seat) => seat.id === attack.defenderSeatId), remainingPower)
        }
      } else if (lastPresentBlocker) {
        dealDamage(attacker.seat, attacker.card, lastPresentBlocker.card, null, remainingPower)
      }
    }
  }

  for (const blockerAssignment of getBlockers(turnState)) {
    const blocker = findBattlefieldCard(seats, blockerAssignment.cardId)
    const attacker = findBattlefieldCard(seats, blockerAssignment.attackerId)
    // CW2: an attacker removed from combat isn't dealt the blocker's damage (510.1c).
    if (!blocker || !attacker || !canDealDamageThisStep(blocker.card)
      || !getAttackers(turnState).some((attack) => attack.cardId === blockerAssignment.attackerId)) continue
    turnIllusionaryMaskFaceUp(blocker.card, blocker.seat.id, ruleEvents)
    const power = getCombatDamagePower(blocker.card, seats, turnState)
    if (power === null) return { ok: false, error: `${blocker.card.name} needs numeric power to deal combat damage.` }
    dealDamage(blocker.seat, blocker.card, attacker.card, null, power)
  }

  if (options.probe) {
    if (pendingReplacementOrders.length > 0) {
      return { ok: true, pendingReplacementOrders, phase: 'damage' }
    }
    // CR 702.15b / 119.9 / 616.1g: once combat damage orders are known, apply life loss
    // on the probe clone so life-total-dependent replacements see post-damage totals,
    // then probe each lifelink life-gain event for non-commuting replacements.
    for (const [seatId, delta] of lifeChanges) {
      const seat = seats.find((item) => item.id === seatId)
      if (!seat) continue
      const lifeFloor = getPlayerStatics(seats, turnState, seatId).damageLifeFloor
      const floored = delta < 0 && (combatDamageToSeats.get(seatId) ?? 0) > 0
        && Number.isSafeInteger(lifeFloor) && seat.lifeTotal + delta < lifeFloor
      const noLoss = delta < 0 && (combatDamageToSeats.get(seatId) ?? 0) > 0 && damageCausesNoLifeLoss(seats, turnState, seatId)
      const actualDelta = noLoss ? 0 : floored ? Math.min(0, Math.max(delta, lifeFloor - seat.lifeTotal)) : delta
      if (actualDelta < 0) {
        const enduring = applyEnduringAngelLifeReplacement(seats, turnState, seat, seat.lifeTotal + actualDelta, ruleEvents)
        if (enduring?.replaced) continue
      }
      seat.lifeTotal += actualDelta
    }
    for (let i = 0; i < lifelinkGains.length; i += 1) {
      const { seatId, amount } = lifelinkGains[i]
      const preview = changeLifeTotalForRules(seats, turnState, seatId, amount, ruleEvents, {}, { allowDecision: true })
      if (preview?.pendingReplacementOrder) {
        pendingReplacementOrders.push({
          eventIndex: `lifelink:${i}`,
          chooserSeatId: preview.pendingReplacementOrder.chooserSeatId,
          options: preview.pendingReplacementOrder.options,
          ...(preview.pendingReplacementOrder.decision ? { decision: preview.pendingReplacementOrder.decision } : {}),
          ...(preview.pendingReplacementOrder.optionalEffectId ? { optionalEffectId: preview.pendingReplacementOrder.optionalEffectId } : {}),
        })
        changeLifeTotalForRules(seats, turnState, seatId, amount, ruleEvents)
      }
    }
    return { ok: true, pendingReplacementOrders, phase: 'lifelink' }
  }

  for (const [seatId, delta] of lifeChanges) {
    const seat = seats.find((item) => item.id === seatId)
    if (!seat) continue
    // O23G / A6H / A6I: damage that would reduce the life total to less than floor (1 or N) reduces it to floor instead.
    const lifeFloor = getPlayerStatics(seats, turnState, seatId).damageLifeFloor
    const floored = delta < 0 && (combatDamageToSeats.get(seatId) ?? 0) > 0
      && Number.isSafeInteger(lifeFloor) && seat.lifeTotal + delta < lifeFloor
    // A16: "damage doesn't cause you to lose life" (Archon of Coronation): combat damage is dealt, no life is lost.
    const noLoss = delta < 0 && (combatDamageToSeats.get(seatId) ?? 0) > 0 && damageCausesNoLifeLoss(seats, turnState, seatId)
    const actualDelta = noLoss ? 0 : floored ? Math.min(0, Math.max(delta, lifeFloor - seat.lifeTotal)) : delta
    if (actualDelta < 0) {
      const enduring = applyEnduringAngelLifeReplacement(seats, turnState, seat, seat.lifeTotal + actualDelta, ruleEvents)
      if (enduring?.replaced) {
        lifeChanges.set(seatId, enduring.delta)
        if (enduring.delta < 0) markSeatLostLifeThisTurn(turnState, seatId, seats, -enduring.delta)
        continue
      }
    }
    seat.lifeTotal += actualDelta
    lifeChanges.set(seatId, actualDelta)
    // RV42: one life loss for the combat damage dealt to the player at once ("whenever a player loses life").
    if (actualDelta < 0) {
      ruleEvents.push({ type: 'life-changed', seatId, delta: actualDelta })
      // RV47: the life really lost: none under "damage doesn't cause you to lose life", less under a life floor (119.3, 120.3a).
      markSeatLostLifeThisTurn(turnState, seatId, seats, -actualDelta)
    }
  }
  for (let i = 0; i < lifelinkGains.length; i += 1) {
    const { seatId, amount } = lifelinkGains[i]
    const replacementOrder = effectiveReplacementOrders?.[`lifelink:${i}`]
    const gained = changeLifeTotalForRules(seats, turnState, seatId, amount, ruleEvents, {},
      replacementOrder ? { replacementOrder } : {})
    if (Number.isSafeInteger(gained)) lifeChanges.set(seatId, (lifeChanges.get(seatId) ?? 0) + gained)
  }
  for (const [seatId, delta] of poisonChanges) {
    const seat = seats.find((item) => item.id === seatId)
    if (!seat) continue
    const actualDelta = delta > 0 ? replacedPlayerCounterAmount(seats, turnState, seat, 'poison', delta) : delta
    if (actualDelta <= 0) continue
    seat.poisonCounters = (Number.isSafeInteger(seat.poisonCounters) ? seat.poisonCounters : 0) + actualDelta
    ruleEvents.push({ type: 'poison-changed', seatId, delta: actualDelta })
  }

  for (const [cardId, amount] of damageByCard) {
    const found = findBattlefieldCard(seats, cardId)
    if (found) {
      found.card.damageMarked = (found.card.damageMarked ?? 0) + amount
      if (deathtouchDamage.has(cardId)) found.card.deathtouchDamageMarked = true
    }
  }
  for (const [cardId, byPutter] of minusOneCountersByCard) {
    const found = findBattlefieldCard(seats, cardId)
    if (found) {
      let totalRawAmount = 0
      for (const [putterSeatId, amount] of byPutter) {
        totalRawAmount += amount
        const actualAmount = amount > 0
          ? replacedCounterAmount(seats, turnState, found.seat, found.card, '-1/-1', amount, { putterSeatId }).amount
          : amount
        if (actualAmount > 0) {
          const added = adjustPermanentCounterForRules(found.seat, found.card, '-1/-1', actualAmount, ruleEvents, turnState)
          if (added > 0) noteCounterPutter(ruleEvents.at(-1), putterSeatId)
        }
      }
      if (totalRawAmount > 0) {
        found.card.nonMarkedDamageThisTurn = (found.card.nonMarkedDamageTurnNumber === turnState.turnNumber
          ? (found.card.nonMarkedDamageThisTurn ?? 0) : 0) + totalRawAmount
        found.card.nonMarkedDamageTurnNumber = turnState.turnNumber
      }
    }
  }
  for (const [cardId, amount] of planeswalkerDamageByCard) {
    const found = findBattlefieldCard(seats, cardId)
    if (!found) continue
    const loyalty = Number.isSafeInteger(found.card.numberCounter)
      ? found.card.numberCounter
      : Number.parseInt(found.card.loyalty ?? '', 10)
    if (!Number.isSafeInteger(loyalty) || loyalty < 0) continue
    const targetChars = getCharacteristics(found.card, seats, turnState)
    let nextLoyalty = Math.max(0, loyalty - amount)
    if (loyalty > 0 && nextLoyalty === 0
      && shouldDeificationKeepOneLoyalty(found.card, found.seat, seats, turnState, cardHasRule, hasLostAllAbilities, deriveCardCharacteristics, targetChars?.typeLine)) {
      nextLoyalty = 1
    }
    const actualRemoved = loyalty - nextLoyalty
    found.card.numberCounter = nextLoyalty
    found.card.showNumberCounter = true
    if (actualRemoved > 0) {
      ruleEvents.push({
        type: 'counter-removed',
        cardId: found.card.id,
        seatId: found.seat.id,
        counterType: 'loyalty',
        amount: actualRemoved,
        remaining: nextLoyalty,
      })
    }
  }
  for (const [cardId, amount] of battleDamageByCard) {
    const found = findBattlefieldCard(seats, cardId)
    if (!found) continue
    const printedDefenseText = found.card.defense ?? found.card.card_faces?.[0]?.defense
    const printedDefense = typeof printedDefenseText === 'string'
      && /^\d+$/.test(printedDefenseText)
      ? Number(printedDefenseText)
      : undefined
    const defense = Number.isSafeInteger(found.card.defenseCounters)
      ? found.card.defenseCounters
      : printedDefense
    if (!Number.isSafeInteger(defense) || defense < 0) continue
    const nextDefense = Math.max(0, defense - amount)
    const actualRemoved = defense - nextDefense
    found.card.defenseCounters = nextDefense
    found.card.showDefenseCounters = true
    if (actualRemoved > 0) {
      ruleEvents.push({
        type: 'counter-removed',
        cardId: found.card.id,
        seatId: found.seat.id,
        counterType: 'defense',
        amount: actualRemoved,
        remaining: nextDefense,
      })
    }
  }

  const monarchSeatIdBeforeStateBasedActions = turnState.monarchSeatId
  const initiativeSeatIdBeforeStateBasedActions = turnState.initiativeSeatId
  const stateBasedActions = performStateBasedActions(seats, turnState)
  if (monarchDamageControllerSeatIds.length > 0
    && !stateBasedActions.eliminatedSeatIds.includes(monarchSeatIdBeforeStateBasedActions)) {
    const newMonarchSeatId = [...monarchDamageControllerSeatIds].reverse().find((seatId) =>
      seats.some((seat) => seat.id === seatId && !seat.isEliminated) && !cantBecomeMonarch(turnState, seatId))
    if (newMonarchSeatId !== undefined && newMonarchSeatId !== turnState.monarchSeatId) {
      // B20: the player who takes the crown becomes the monarch (725.2; "whenever you become the monarch").
      noteMonarchChange(turnState)
      ruleEvents.push({ type: 'monarch-changed', seatId: newMonarchSeatId,
        ...(Number.isSafeInteger(turnState.monarchSeatId) ? { previousSeatId: turnState.monarchSeatId } : {}) })
      turnState.monarchSeatId = newMonarchSeatId
    }
  }
  // RV43: combat damage to the player who has the initiative: the creatures' controller takes it (726.2).
  if (initiativeDamageControllerSeatIds.length > 0
    && !stateBasedActions.eliminatedSeatIds.includes(initiativeSeatIdBeforeStateBasedActions)) {
    const taker = [...initiativeDamageControllerSeatIds].reverse().find((seatId) => seats.some((seat) => seat.id === seatId && !seat.isEliminated))
    if (taker !== undefined) {
      turnState.initiativeSeatId = taker
      ruleEvents.push({ type: 'initiative-taken', seatId: taker })
    }
  }
  ruleEvents.push(...stateBasedActions.events)
  const queuedTriggerCount = queueTriggeredAbilities(seats, turnState, ruleEvents, triggerDefinitions)
  const turnEnded = stateBasedActions.eliminatedSeatIds.includes(turnState.activeSeatId) && !stateBasedActions.gameOver

  return {
    ok: true,
    lifeChanges: [...lifeChanges].map(([seatId, delta]) => ({ seatId, delta })),
    destroyedCards: stateBasedActions.destroyedCards,
    eliminatedSeatIds: stateBasedActions.eliminatedSeatIds,
    gameOver: stateBasedActions.gameOver,
    winnerSeatId: stateBasedActions.winnerSeatId,
    turnEnded,
    queuedTriggerCount,
  }
}
