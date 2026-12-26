import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../rules-characteristics.mjs'
import { markEnergyPaidOrLostThisTurn } from '../rules-state.mjs'
import { ENCORE_PROGRAM, embalmProgram, unearthProgram } from '../engine/spell-cast-helpers.mjs'
import { plusOneCountersProgram } from '../engine/common-programs.mjs'
import { getCardRuleDefinition, getCardSpell } from '../card-rules.mjs'
import {
  applyCommonKeywordCostModifiers,
  discardHandCardWithMadness,
  exileGraveyardCard,
  finalizeStackActivation,
  payableHybridCost,
  rejectUnexpectedTargetAndX,
  resolveManaPayment,
  validateBaseAbilityAccess,
  validateTargetProtections,
} from './shared.mjs'

function activateScavenge(ctx) {
  const { seats, turnState, actorSeatId, seat, card, keywordAbilities, targetCardId } = ctx
  const ability = keywordAbilities?.scavenge
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!Number.isSafeInteger(ability.amount) || ability.amount < 0 || ability.amount > 999) {
    return { ok: false, error: `${card.name} needs a structured ${ability.keyword} value.` }
  }
  if (!ability.manaCost) {
    return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  }
  const xErr = rejectUnexpectedTargetAndX(ctx, ability, { allowTarget: true })
  if (xErr) return xErr
  if (typeof targetCardId !== 'string' || targetCardId.length === 0 || targetCardId.length > 64) {
    return { ok: false, error: `Choose a creature to target with ${ability.keyword}.` }
  }
  const target = findBattlefieldCard(seats, targetCardId)
  const characteristics = target
    ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
    : null
  if (!target || !isCreature(target.card, characteristics)) {
    return { ok: false, error: 'The target must be a creature on the battlefield.' }
  }
  const protErr = validateTargetProtections(ctx, target, characteristics)
  if (protErr) return protErr
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  return finalizeStackActivation(ctx, ability, {
    targets: [{ cardId: targetCardId }],
    instructions: [plusOneCountersProgram(targetCardId, ability.amount, { toTarget: true })],
    payment,
    usedFirstReductions,
    onPlaced: (stackObject) => {
      exileGraveyardCard(seat, card)
      return {
        additionalCostMove: { source: 'graveyard', destination: 'exile' },
        events: [
          { type: 'keyword-ability-activated', keyword: ability.keyword ?? 'scavenge', cardId: card.id, seatId: actorSeatId, sourceZone: 'graveyard' },
          { type: 'ability-targeted', cardId: card.id, seatId: actorSeatId, targetCardId, stackObjectId: stackObject.id },
        ],
      }
    },
  })
}

function activateUnearth(ctx) {
  const { turnState, actorSeatId, seat, card, keywordAbilities } = ctx
  const ability = keywordAbilities?.unearth
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  const energyCost = ability.energyCost
  if (!ability.manaCost && !(Number.isSafeInteger(energyCost) && energyCost > 0)) {
    return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  }
  if (energyCost !== undefined
    && (!Number.isSafeInteger(energyCost) || energyCost < 1
      || !Number.isSafeInteger(seat.energyCounters) || seat.energyCounters < energyCost)) {
    return { ok: false, error: 'You do not have enough energy to pay this Equip cost.' }
  }
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability)
  if (extraErr) return extraErr
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost ?? {}))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  return finalizeStackActivation(ctx, ability, {
    instructions: [unearthProgram(card.id)],
    payment,
    usedFirstReductions,
    onPlaced: () => {
      if (Number.isSafeInteger(energyCost) && energyCost > 0) {
        seat.energyCounters -= energyCost
        markEnergyPaidOrLostThisTurn(turnState, seat.id, energyCost)
      }
      return {
        events: [{ type: 'keyword-ability-activated', keyword: ability.keyword ?? 'unearth', cardId: card.id, seatId: actorSeatId, sourceZone: 'graveyard' }],
      }
    },
  })
}

function activateExileGraveyardTokenKeyword(ctx) {
  const { seats, turnState, actorSeatId, seat, card, keywordAbilities, abilityName, discardCardId } = ctx
  const ability = keywordAbilities?.[abilityName]
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!/\bCreature\b/i.test(card.type_line ?? '')) {
    return { ok: false, error: `${ability.keyword} can only be activated for a creature card.` }
  }
  if (!ability.manaCost) {
    return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  }
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability)
  if (extraErr) return extraErr
  let eternalizeDiscardCard
  const eternalizeDiscardCount = getCardSpell(card)?.eternalizeDiscardCount ?? getCardRuleDefinition(card)?.eternalizeDiscardCount
  if (abilityName === 'eternalize' && Number.isSafeInteger(eternalizeDiscardCount) && eternalizeDiscardCount > 0) {
    eternalizeDiscardCard = seat.handCards?.find((candidate) => candidate.id === discardCardId)
    if (!eternalizeDiscardCard) {
      return { ok: false, error: 'Choose a card in your hand to discard for Eternalize.' }
    }
  }
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  const instructions = abilityName === 'encore'
    ? [structuredClone(ENCORE_PROGRAM)]
    : [embalmProgram(abilityName === 'eternalize')]
  return finalizeStackActivation(ctx, ability, {
    instructions,
    payment,
    usedFirstReductions,
    onPlaced: () => {
      let discardEvt = null
      if (eternalizeDiscardCard) {
        const hIdx = seat.handCards.findIndex((item) => item.id === eternalizeDiscardCard.id)
        if (hIdx >= 0) discardEvt = discardHandCardWithMadness(seats, turnState, seat, eternalizeDiscardCard).discardEvent
      }
      exileGraveyardCard(seat, card)
      return {
        additionalCostMove: { source: 'graveyard', destination: 'exile' },
        events: [
          ...(discardEvt ? [discardEvt] : []),
          {
            type: 'keyword-ability-activated',
            keyword: abilityName === 'eternalize' ? 'Eternalize' : abilityName === 'embalm' ? 'Embalm' : (ability.keyword ?? abilityName),
            cardId: card.id,
            seatId: actorSeatId,
            sourceZone: 'graveyard',
          },
        ],
      }
    },
  })
}

export const GRAVEYARD_KEYWORD_HANDLERS = {
  scavenge: activateScavenge,
  unearth: activateUnearth,
  encore: activateExileGraveyardTokenKeyword,
  embalm: activateExileGraveyardTokenKeyword,
  eternalize: activateExileGraveyardTokenKeyword,
}
