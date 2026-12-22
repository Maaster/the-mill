import { getChaosMoonModesThisTurn } from '../engine/domains/zone-and-target-rules.mjs'
import { deriveCardCharacteristics, getLandRulesDefinition, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { landHasRule } from '../engine/card-definition.mjs'
import { damageCausesNoLifeLoss } from '../engine/damage-replacements.mjs'
import { addTriggeredManaWhenTapped, additionsWhenTapped, isSnowSource } from './triggered-mana.mjs'
import { addPlayerEffect, hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { hasColoredManaToWhiteReplacement } from '../engine/domains/layers-and-text.mjs'
import { isBasicLandCard } from '../engine/domains/mana-rules.mjs'
import { getTapPermanentManaMultiplier } from '../engine/domains/tokens-and-counters.mjs'
import { manaActivation } from '../engine/mana-ability-helpers.mjs'
import {
  applyReplacementEffects,
  changeLifeTotalForRules,
  markEnergyPaidOrLostThisTurn,
  markSeatDamagedThisTurn,
  markSeatLostLifeThisTurn,
  performStateBasedActions,
  recordSourceDamageThisTurn,
  sacrificePermanentForRules,
} from '../rules-state.mjs'
import { cardHasRule, getPlayerStatics } from '../card-rules.mjs'
import { MANA_COLORS, hasSubtype, spendManaPayment } from './mana-payment.mjs'
import { beginRhysticCavePaymentIfNeeded, resolveRhysticCavePayment } from './rhystic-cave.mjs'
import { validateLandManaActivation } from './land-mana-validation.mjs'

export { resolveRhysticCavePayment }

export function tapBasicLandForMana(
  seats,
  turnState,
  actorSeatId,
  cardId,
  requestedManaColor,
  requestedManaOptionIndex,
  requestedManaAmount,
  tappedCreatureCardId,
  sacrificeCardId,
  graveyardCardIds,
  requestedManaColors,
  requestedCreatureType,
  options = {},
) {
  const checked = validateLandManaActivation(
    seats,
    turnState,
    actorSeatId,
    cardId,
    requestedManaColor,
    requestedManaOptionIndex,
    requestedManaAmount,
    tappedCreatureCardId,
    sacrificeCardId,
    graveyardCardIds,
    requestedManaColors,
    requestedCreatureType,
  )
  if (!checked.ok) return checked
  const {
    seat,
    card,
    tappedOpponentLandByPiracy,
    manaOption,
    manaColors,
    tappedCreature,
    sacrificeCostCandidate,
    graveyardExileCandidates,
    xSubtypeCandidates,
    depletionCounters,
    miningCounters,
    hatchlingCounters,
    lifeCost,
    energyCost,
    opponentsToGainLife,
    payment,
  } = checked

  seat.manaCounters ??= Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
  seat.snowManaCounters ??= Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
  const manaAdditions = Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
  for (const color of manaColors) manaAdditions[color] += 1
  const fromSnowSource = isSnowSource(seats, turnState, card)
  const tapAdditions = additionsWhenTapped(seats, turnState, card)
  for (const color of MANA_COLORS) {
    const addition = manaAdditions[color]
    const currentMana = seat.manaCounters[color] ?? 0
    const currentSnowMana = seat.snowManaCounters[color] ?? 0
    if (!Number.isSafeInteger(currentMana) || currentMana < 0
      || !Number.isSafeInteger(currentMana + addition)) {
      return { ok: false, error: 'That mana pool cannot accept another mana.' }
    }
    if (!Number.isSafeInteger(currentSnowMana) || currentSnowMana < 0 || currentSnowMana > currentMana
      || (addition > 0 && fromSnowSource && !Number.isSafeInteger(currentSnowMana + addition))) {
      return { ok: false, error: 'That snow mana pool cannot accept another mana.' }
    }
  }
  spendManaPayment(seat, payment)
  if (energyCost > 0) {
    seat.energyCounters -= energyCost
    markEnergyPaidOrLostThisTurn(turnState, seat.id, energyCost)
  }
  if (manaOption.removeChargeCounter === true) card.chargeCounters -= 1
  if (manaOption.addDepletionCounter === true) {
    card.depletionCounters = depletionCounters + 1
  }
  if (manaOption.skipNextUntap === true) card.doesNotUntapNextTurn = true
  if (landHasRule(getLandRulesDefinition(card), 'returnDuringNextUntap')) {
    card.returnAtNextUntap = true
  }
  const events = []
  if (manaOption.removeDepletionCounter === true) {
    card.depletionCounters = depletionCounters - 1
    if (card.depletionCounters === 0) delete card.depletionCounters
    events.push({
      type: 'counter-removed',
      cardId: card.id,
      seatId: actorSeatId,
      counterType: 'depletion',
      amount: 1,
    })
  }
  if (manaOption.removeMiningCounter === true) {
    card.miningCounters = miningCounters - 1
    if (card.miningCounters === 0) delete card.miningCounters
    events.push({
      type: 'counter-removed',
      cardId: card.id,
      seatId: actorSeatId,
      counterType: 'Mining',
      amount: 1,
    })
  }
  let sacrificedCost
  if (graveyardExileCandidates?.length) {
    seat.exileCards ??= []
    seat.exileCount ??= 0
    const exiledIds = new Set(graveyardExileCandidates.map((item) => item.id))
    const exiledCards = seat.graveyardCards.filter((item) => exiledIds.has(item.id))
    seat.graveyardCards = seat.graveyardCards.filter((item) => !exiledIds.has(item.id))
    seat.graveyardCount = Math.max(0, (seat.graveyardCount ?? 0) - exiledCards.length)
    seat.exileCards.push(...exiledCards)
    seat.exileCount += exiledCards.length
  }
  if (sacrificeCostCandidate) {
    sacrificedCost = sacrificePermanentForRules(seats, turnState, sacrificeCostCandidate.id)
    if (!sacrificedCost) {
      return { ok: false, error: 'The selected permanent could not be sacrificed for that mana ability.' }
    }
    events.push(sacrificedCost.event)
  }
  if (tappedCreature) {
    tappedCreature.rotation = 90
    events.push({
      type: 'permanent-became-tapped',
      cardId: tappedCreature.id,
      seatId: actorSeatId,
      ownerSeatId: Number.isSafeInteger(tappedCreature.ownerSeatId)
        ? tappedCreature.ownerSeatId
        : actorSeatId,
      name: tappedCreature.name,
      typeLine: tappedCreature.type_line,
      keywords: tappedCreature.keywords ?? [],
    })
  }
  if (manaOption.addDepletionCounter === true) {
    events.push({
      type: 'counter-added',
      cardId: card.id,
      seatId: actorSeatId,
      counterType: 'depletion',
      amount: 1,
    })
  }
  if (manaOption.addTimeCounter === true) {
    card.timeCounters = (Number.isSafeInteger(card.timeCounters) && card.timeCounters >= 0
      ? card.timeCounters
      : 0) + 1
    events.push({
      type: 'counter-added',
      cardId: card.id,
      seatId: actorSeatId,
      counterType: 'Time',
      amount: 1,
    })
  }
  if (manaOption.addHatchlingCounter === true) {
    card.hatchlingCounters = hatchlingCounters + 1
    events.push({
      type: 'counter-added',
      cardId: card.id,
      seatId: actorSeatId,
      counterType: 'hatchling',
      amount: 1,
    })
  }
  if (lifeCost > 0) {
    seat.lifeTotal -= lifeCost
    markSeatLostLifeThisTurn(turnState, actorSeatId, seats, lifeCost)
    events.push({ type: 'life-changed', seatId: actorSeatId, delta: -lifeCost })
  }
  if (manaOption.tapCost !== false) {
    card.rotation = 90
    if (manaOption.exertSource === true) card.doesNotUntapNextTurn = true
    if (landHasRule(getLandRulesDefinition(card), 'rainbowValeEndStepTransfer')) {
      card.rainbowValeControlTransferAtEndStep = true
      card.rainbowValeControlTransferControllerSeatId = actorSeatId
    }
    events.push({
      type: 'permanent-became-tapped',
      cardId: card.id,
      seatId: actorSeatId,
      ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : actorSeatId,
      name: card.name,
      typeLine: card.type_line,
      keywords: card.keywords ?? [],
    })
  }
  let sacrifice
  if (manaOption.sacrificeSource === true) {
    sacrifice = sacrificePermanentForRules(seats, turnState, card.id)
    if (!sacrifice) return { ok: false, error: 'That land could not be sacrificed to pay for its mana ability.' }
    events.push(sacrifice.event)
  }
  const xSacrificed = []
  for (const permanent of xSubtypeCandidates.slice(0, requestedManaAmount ?? 0)) {
    const result = sacrificePermanentForRules(seats, turnState, permanent.id)
    if (!result) return { ok: false, error: 'A chosen creature could not be sacrificed to pay X.' }
    xSacrificed.push(result)
    events.push(result.event)
  }
  if (manaOption.removeStorageCountersX === true) {
    card.storageCounters -= requestedManaAmount
    if (card.storageCounters === 0) delete card.storageCounters
  }
  const rhysticPending = beginRhysticCavePaymentIfNeeded(
    seats, turnState, actorSeatId, card, manaOption, manaColors, events,
  )
  if (rhysticPending) return rhysticPending

  const falseDawnWhite = hasColoredManaToWhiteReplacement(seats, turnState, actorSeatId, hasPlayerEffect)
  const derivedTypeLine = String(
    deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? card.type_line ?? '',
  )
  const chaosMoonEvenColorless = manaOption.tapCost !== false
    && getChaosMoonModesThisTurn(turnState).includes('even')
    && /\bMountain\b/i.test(derivedTypeLine)
  const tapManaMultiplier = manaOption.tapCost !== false
    ? getTapPermanentManaMultiplier(seats, turnState, actorSeatId, cardHasRule, hasLostAllAbilities)
    : 1
  const effectiveSpellRestriction = manaOption.spellRestriction ?? (tappedOpponentLandByPiracy ? 'spell' : undefined)
  for (const color of MANA_COLORS) {
    const addition = Math.min(999, (manaAdditions[color] ?? 0) * tapManaMultiplier)
    const targetColor = chaosMoonEvenColorless ? 'colorless'
      : (falseDawnWhite && color !== 'colorless' ? 'white' : color)
    if (effectiveSpellRestriction) {
      seat.restrictedManaCounters ??= {}
      seat.restrictedManaCounters[effectiveSpellRestriction] ??=
        Object.fromEntries(MANA_COLORS.map((manaColor) => [manaColor, 0]))
      seat.restrictedManaCounters[effectiveSpellRestriction][targetColor] =
        (seat.restrictedManaCounters[effectiveSpellRestriction][targetColor] ?? 0) + addition
    } else {
      seat.manaCounters[targetColor] = (seat.manaCounters[targetColor] ?? 0) + addition
    }
    if (fromSnowSource && !effectiveSpellRestriction) {
      seat.snowManaCounters[targetColor] = (seat.snowManaCounters[targetColor] ?? 0) + addition
    }
  }
  if (manaOption.nextBirdGetsCounter === true) {
    addPlayerEffect(turnState, {
      kind: 'nextSubtypeCreatureEntersWithCounter',
      seatId: actorSeatId,
      expires: 'endOfTurnOrUse',
      subtype: 'Bird',
    })
  }
  if (manaOption.sacrificeWhenNoDepletionCounters === true
    && !Number.isSafeInteger(card.depletionCounters)) {
    sacrifice = sacrificePermanentForRules(seats, turnState, card.id)
    if (!sacrifice) {
      return { ok: false, error: 'That land could not be sacrificed after its last depletion counter was removed.' }
    }
    events.push(sacrifice.event)
  }
  if (manaOption.sacrificeWhenNoMiningCounters === true
    && !Number.isSafeInteger(card.miningCounters)) {
    sacrifice = sacrificePermanentForRules(seats, turnState, card.id)
    if (!sacrifice) {
      return { ok: false, error: 'That land could not be sacrificed after its last mining counter was removed.' }
    }
    events.push(sacrifice.event)
  }
  const deferPostManaEffects = options.deferPostManaEffects === true
  const postManaEffects = []
  if (manaColors.length > 0) {
    events.push({
      type: 'mana-produced',
      cardId: card.id,
      sourceCardId: card.id,
      seatId: actorSeatId,
      manaColors: [...manaColors],
      typeLine: card.type_line ?? '',
      isBasicLand: /\bBasic\b/i.test((card.type_line ?? '').split('—', 1)[0]),
      isLandAbility: true,
      isPermanentTappedForMana: manaOption.tapCost !== false,
    })
    events.push({
      type: 'activated-ability-activated',
      cardId: card.id,
      sourceCardId: card.id,
      seatId: actorSeatId,
      sourceControllerSeatId: seat.id,
      isManaAbility: true,
      isLoyaltyAbility: false,
      hasTapCost: manaOption.tapCost !== false,
    })
    if (manaOption.tapCost !== false) {
      const deferredDamages = deferPostManaEffects ? [] : undefined
      events.push(...addTriggeredManaWhenTapped(
        seats, turnState, card, seat, manaColors, tapAdditions,
        deferredDamages ? { deferredDamages } : {},
      ))
      if (deferredDamages?.length) {
        for (const d of deferredDamages) {
          postManaEffects.push({
            kind: 'dealDamage',
            sourceCardId: d.sourceCardId,
            sourceControllerSeatId: d.sourceControllerSeatId,
            cardSnapshot: d.cardSnapshot,
            targetSeatId: d.targetSeatId,
            amount: d.amount,
          })
        }
      }
    }
  }
  const subtypePart = derivedTypeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''
  const isTreasureSource = /\bTreasure\b/i.test((card.type_line ?? '').split(/\s+[—-]\s+/, 2)[1] ?? '')
  const isCaveSource = /\bCave\b/i.test(subtypePart)
  const isDesertSource = /\bDesert\b/i.test(subtypePart)
  const isBasicLandSource = isBasicLandCard(card, derivedTypeLine)
  if (manaOption.spendEffect || isTreasureSource || isCaveSource || isDesertSource || isBasicLandSource) {
    seat.landManaProvenance ??= []
    const activation = manaOption.spendEffect ? manaActivation(seat, {}) : undefined
    for (const color of manaColors) {
      seat.landManaProvenance.push({
        color,
        sourceCardId: card.id,
        sourceCardName: card.name,
        sourceSeatId: actorSeatId,
        ...(isTreasureSource ? { fromTreasure: true } : {}),
        ...(isCaveSource ? { fromCave: true } : {}),
        ...(isDesertSource ? { fromDesert: true } : {}),
        ...(isBasicLandSource ? { fromBasicLand: true } : {}),
        ...(effectiveSpellRestriction ? { spellRestriction: effectiveSpellRestriction } : {}),
        ...(manaOption.spendEffect ? { effect: { ...manaOption.spendEffect }, activation } : {}),
      })
    }
  }

  const damageAmount = manaOption.damage ?? 0
  let damageDealtToActor = 0
  const damageConditionMet = !manaOption.damageIfNoSubtype
    || !(seat.battlefieldCards ?? []).some((permanent) =>
      hasSubtype(permanent, manaOption.damageIfNoSubtype, seats, turnState))
  if (deferPostManaEffects) {
    if (manaOption.lifeGainX === true && requestedManaAmount > 0) {
      postManaEffects.push({ kind: 'gainLife', seatId: actorSeatId, amount: requestedManaAmount })
    }
    for (const opponent of opponentsToGainLife) {
      postManaEffects.push({ kind: 'gainLife', seatId: opponent.id, amount: manaOption.opponentLifeGain })
    }
    if (damageAmount > 0 && damageConditionMet) {
      postManaEffects.push({
        kind: 'dealDamage',
        sourceCardId: card.id,
        sourceControllerSeatId: actorSeatId,
        cardSnapshot: structuredClone(card),
        targetSeatId: actorSeatId,
        amount: damageAmount,
      })
    }
    if (postManaEffects.length > 0) {
      return {
        ok: true,
        cardName: card.name,
        sourceCardId: card.id,
        ...(manaColors.length === 1 ? { manaColor: manaColors[0] } : { manaColors }),
        ...(lifeCost > 0 ? { lifePaid: lifeCost } : {}),
        ...(sacrifice ? { sacrificed: card.name, event: sacrifice.event } : {}),
        ...(xSacrificed.length > 0 ? { sacrificedCards: xSacrificed.map((result) => result.event.cardName) } : {}),
        ...(tappedCreature ? { tappedCreatureName: tappedCreature.name } : {}),
        ...(graveyardExileCandidates?.length ? { exiledGraveyardCards: graveyardExileCandidates.map((item) => item.name) } : {}),
        ...(sacrificedCost ? { sacrificedCards: [sacrificeCostCandidate.name] } : {}),
        ...(events.length > 0 ? { events } : {}),
        hasLifeCost: lifeCost > 0,
        postManaEffects,
      }
    }
  } else {
    if (manaOption.lifeGainX === true && requestedManaAmount > 0) {
      changeLifeTotalForRules(seats, turnState, actorSeatId, requestedManaAmount, events)
    }
    for (const opponent of opponentsToGainLife) {
      changeLifeTotalForRules(seats, turnState, opponent.id, manaOption.opponentLifeGain, events)
    }
    if (damageAmount > 0 && damageConditionMet) {
      const replaced = applyReplacementEffects(seats, turnState, {
        type: 'damage',
        sourceCardId: card.id,
        targetSeatId: actorSeatId,
        amount: damageAmount,
      })
      const actualDamage = replaced.event.amount ?? 0
      const damagedSeat = seats.find((item) => item.id === replaced.event.targetSeatId && !item.isEliminated)
      if (actualDamage > 0 && damagedSeat) {
        const lifeFloor = getPlayerStatics(seats, turnState, damagedSeat.id).damageLifeFloor
        const lifeLost = damageCausesNoLifeLoss(seats, turnState, damagedSeat.id) ? 0
          : Number.isSafeInteger(lifeFloor) && damagedSeat.lifeTotal - actualDamage < lifeFloor
            ? Math.max(0, damagedSeat.lifeTotal - lifeFloor) : actualDamage
        damagedSeat.lifeTotal -= lifeLost
        if (lifeLost > 0) markSeatLostLifeThisTurn(turnState, damagedSeat.id, seats, lifeLost)
        markSeatDamagedThisTurn(turnState, damagedSeat.id, actualDamage)
        recordSourceDamageThisTurn(turnState, replaced.event.sourceCardId, damagedSeat.id, actualDamage)
        if (actualDamage > 0 && turnState && Object.isExtensible(turnState)) {
          const prev = turnState.noncombatDamagedSeatsThisTurn
            && turnState.noncombatDamagedSeatsThisTurn.turnNumber === turnState.turnNumber
            ? (turnState.noncombatDamagedSeatsThisTurn.seatIds ?? []) : []
          turnState.noncombatDamagedSeatsThisTurn = {
            turnNumber: turnState.turnNumber,
            seatIds: prev.includes(damagedSeat.id) ? prev : [...prev, damagedSeat.id],
          }
        }
        if (damagedSeat.id === actorSeatId) damageDealtToActor = actualDamage
        events.push(
          { type: 'life-changed', seatId: damagedSeat.id, delta: -lifeLost },
          { ...replaced.event, type: 'damage-dealt', amount: actualDamage },
        )
      }
    }
  }
  const stateBasedActions = lifeCost > 0 || damageAmount > 0
    ? performStateBasedActions(seats, turnState)
    : undefined
  if (stateBasedActions) events.push(...stateBasedActions.events)
  if (!turnState.pendingKeywordChoice) turnState.passedPrioritySeatIds = []
  return {
    ok: true,
    cardName: card.name,
    ...(manaColors.length === 1 ? { manaColor: manaColors[0] } : { manaColors }),
    ...(lifeCost > 0 ? { lifePaid: lifeCost } : {}),
    ...(damageDealtToActor > 0 ? { damageAmount: damageDealtToActor } : {}),
    ...(sacrifice ? { sacrificed: card.name, event: sacrifice.event } : {}),
    ...(xSacrificed.length > 0 ? { sacrificedCards: xSacrificed.map((result) => result.event.cardName) } : {}),
    ...(manaOption.lifeGainX === true && requestedManaAmount > 0 ? { lifeGained: requestedManaAmount } : {}),
    ...(tappedCreature ? { tappedCreatureName: tappedCreature.name } : {}),
    ...(graveyardExileCandidates?.length ? { exiledGraveyardCards: graveyardExileCandidates.map((item) => item.name) } : {}),
    ...(sacrificedCost ? { sacrificedCards: [sacrificeCostCandidate.name] } : {}),
    ...(events.length > 0 ? { events } : {}),
    ...(stateBasedActions ? { stateBasedActions } : {}),
  }
}
