// B18: zone-change replacements kept on the permanent itself.
//
// "If it would leave the battlefield, exile it instead of putting it anywhere
// else" (614.1a, as Unearth's 702.84a): the permanent carries
// `leaveBattlefieldExile` while it is on the battlefield. Every way it leaves
// the battlefield for a zone other than exile reads `leavesBattlefieldToExile`;
// the mark is cleared as it leaves (400.7: the new object has no memory of it).
// Realmbreaker's older mark (`realmbreakerLeaveExile`) is the same rule.

import { randomUUID } from 'node:crypto'
import { deriveCardCharacteristics } from '../rules-characteristics.mjs'

export function leavesBattlefieldToExile(card, seats, turnState) {
  if (card?.leaveBattlefieldExile === true || card?.realmbreakerLeaveExile === true) return true
  if (card?.leaveBattlefieldExileAsAbility === true
    || (Number.isSafeInteger(card?.leaveBattlefieldExileAsAbilityUntilTurnNumber)
      && card.leaveBattlefieldExileAsAbilityUntilTurnNumber === turnState?.turnNumber)) {
    if (!seats || !turnState) return true
    return deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).abilitiesRemoved !== true
  }
  return false
}

// B28: "It gains 'If this creature would die, exile it instead.'" (Can't Stay Away): the creature carries `diesExileAsAbility`
// while it is on the battlefield; it is an ability it has (not while it has lost its abilities), and only a creature dies.
export function exilesInsteadOfDying(card, seats, turnState) {
  if (card?.diesExileAsAbility !== true) return false
  if (!seats || !turnState) return true
  const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
  return characteristics.abilitiesRemoved !== true && /\bCreature\b/i.test(characteristics.typeLine ?? card.type_line ?? '')
}

export function clearLeaveBattlefieldExile(card) {
  if (!card) return
  delete card.diesExileAsAbility
  delete card.leaveBattlefieldExile
  delete card.leaveBattlefieldExileAsAbility
  delete card.leaveBattlefieldExileAsAbilityUntilTurnNumber
  delete card.realmbreakerLeaveExile
}

// "If a creature ... would die, exile it instead" (`moveInstead` on 'dies', 614.6): what the replacement that applied
// adds. `linkToSource`: the card is exiled with the replacement's source ("cards exiled with this creature", 607.2a);
// `counters`: { type, amount } put on the card as it is exiled ("exile that card with an ice counter on it").
export function diesReplacementDetail(effect) {
  const operation = effect?.operation ?? {}
  const counters = operation.counters ?? operation.withCounters
  return {
    ...(typeof effect?.sourceCardId === 'string' ? { sourceCardId: effect.sourceCardId } : {}),
    ...(operation.linkToSource === true ? { linkToSource: true } : {}),
    ...(counters ? { counters: { ...counters } } : {}),
    ...(Array.isArray(operation.program) ? { hasProgram: true, effectId: effect.id } : {}),
  }
}

// "If a creature an opponent controls would die, instead exile it and <program>" (Kalitas, Ravenous Slime): the
// replacement's program runs as part of the replacement, after the card is exiled, with the exiled card bound as
// `exiledCard` and the creature's last known power as the number `diedPower`. Set by server/engine/index.mjs.
export const diesReplacementPrograms = {}

export function runDiesReplacementProgram(seats, turnState, replacedBy, exiledCard, power, events) {
  if (replacedBy?.hasProgram !== true || !exiledCard) return
  const effect = (turnState?.replacementEffects ?? []).find((item) => item.id === replacedBy.effectId)
  if (!effect || !Array.isArray(effect.operation?.program)) return
  diesReplacementPrograms.run?.(seats, turnState, effect, exiledCard, Number.isSafeInteger(power) ? power : 0, events)
}

export function applyDiesExileReplacement(card, replacedBy, turnState, ownerSeatId) {
  if (!card || !replacedBy) return
  if (replacedBy.linkToSource === true && typeof replacedBy.sourceCardId === 'string') card.exiledWithCardId = replacedBy.sourceCardId
  if (replacedBy.counters && Number.isSafeInteger(replacedBy.counters.amount)) {
    card.counters = { ...(card.counters && typeof card.counters === 'object' ? card.counters : {}),
      [replacedBy.counters.type]: (Number.isSafeInteger(card.counters?.[replacedBy.counters.type]) ? card.counters[replacedBy.counters.type] : 0)
        + replacedBy.counters.amount }
  }
  if (replacedBy.returnAtNextEndStep === true && turnState && card.isToken !== true) {
    turnState.delayedTriggers ??= []
    if (turnState.delayedTriggers.length < 200) {
      const ownerId = Number.isSafeInteger(ownerSeatId) ? ownerSeatId : card.ownerSeatId
      turnState.delayedTriggers.push({
        id: randomUUID(),
        controllerSeatId: ownerId,
        sourceCardId: replacedBy.sourceCardId ?? null,
        sourceName: 'Battlefield exile return',
        label: `Return ${card.name ?? 'exiled card'} to the battlefield under its owner's control at the beginning of the next end step.`,
        when: { events: ['turn-end-step-begins'] },
        program: [{ op: 'returnExiledToBattlefield', cardFrom: 'exiledReturnCard', under: 'owner' }],
        bindings: { exiledReturnCard: [{ cardId: card.id, seatId: ownerId }] },
        createdTurnNumber: turnState.turnNumber ?? 1,
      })
    }
  }
}

// RV42: creatures that die at the same time (a destroy effect for several, one check of state-based actions): the
// replacements are read for all of them before any of them leaves (603.10a, 614.12), so a replacement whose source
// dies too still applies, whatever the order the game handles them in.
const HELD_DIES_SYM = Symbol('rv42.heldDiesReplacements')

export function holdDiesReplacements(turnState, entries, read) {
  if (!turnState || !Object.isExtensible(turnState) || turnState[HELD_DIES_SYM] || entries.length < 2
    || !(turnState.replacementEffects ?? []).some((effect) => effect.eventType === 'dies')) return () => {}
  const map = new Map(entries.map(({ card, seat }) => [card.id, read(card, seat)]))
  Object.defineProperty(turnState, HELD_DIES_SYM, {
    value: map,
    enumerable: true,
    configurable: true,
    writable: true,
  })
  return () => {
    if (turnState[HELD_DIES_SYM] === map) delete turnState[HELD_DIES_SYM]
  }
}

export function hasHeldDiesReplacements(turnState) {
  return Boolean(turnState?.[HELD_DIES_SYM])
}

export function clearHeldDiesReplacements(turnState) {
  if (turnState && HELD_DIES_SYM in turnState) delete turnState[HELD_DIES_SYM]
}

// The replacement read before the creatures left, or undefined without one held.
export function heldDiesReplacement(turnState, cardId) {
  return turnState ? turnState[HELD_DIES_SYM]?.get(cardId) : undefined
}

// The leave event names the replacement's source: a "When you do" reflexive trigger of that source
// (trigger family `diesReplacedBySelf`) reads it.
export function diesReplacementEventFields(info) {
  return typeof info?.replacedBy?.sourceCardId === 'string' ? { diesReplacedBySourceCardId: info.replacedBy.sourceCardId } : {}
}
