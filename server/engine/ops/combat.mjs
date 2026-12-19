import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../rules-characteristics.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../refs.mjs'
import { optional, string, json } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { COMBAT_STEPS, attackTargetOptions, nextAttackChoice, recordChosenAttack } from './tokens.mjs'

// --- Merged from enter-blocking.mjs ---
// A14 (round 45): "put a creature card from your hand onto the battlefield blocking that creature" (Aetherplasm): the permanent
// a step just put onto the battlefield (`cardsFrom`, a binding of { cardId }) blocks the attacker bound as `attackerFrom`. It
// was never declared as a blocker ("whenever blocks" doesn't trigger for it, 509.1); outside combat after blockers are declared,
// or when the creature is no longer attacking, it just stays on the battlefield.
const BLOCKING_STEPS = new Set(['declareBlockers', 'firstStrikeDamage', 'combatDamage'])
const boundId = (ctx, name) => {
  const bound = [ctx.bindings?.[name]].flat()[0]
  return bound?.cardId ?? bound?.value
}

export const enterBlocking = defineOp({
  op: 'enterBlocking',
  fields: { cardsFrom: BINDING_NAME, attackerFrom: optional(BINDING_NAME), attackerCard: optional(string({ maxLength: 64 })) },
  execute(ctx, step) {
    const { turnState } = ctx
    const blockerId = boundId(ctx, step.cardsFrom)
    const attackerId = typeof step.attackerCard === 'string' ? step.attackerCard : boundId(ctx, step.attackerFrom)
    if (typeof blockerId !== 'string' || typeof attackerId !== 'string' || !BLOCKING_STEPS.has(turnState.step)) return undefined
    if (turnState.damageResolved === true && turnState.step === 'combatDamage') return undefined
    if (!(turnState.attackers ?? []).some((attack) => attack.cardId === attackerId)) return undefined
    const found = findBattlefieldCard(ctx.seats, blockerId)
    if (!found || found.seat.id !== ctx.stackObject.controllerSeatId
      || !isCreature(found.card, deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], ctx.seats, turnState))) return undefined
    turnState.blockers = [...(turnState.blockers ?? []).filter((entry) => !(entry.cardId === blockerId && entry.attackerId === attackerId)),
      { cardId: blockerId, attackerId }]
    return undefined
  },
  describe: () => 'enter blocking',
})


// --- Merged from entered-attacking.mjs ---
// A2B: "put onto the battlefield tapped and attacking" for permanents that did not come from a token step: after a step that moved the card (and, for
// "tapped", entered it tapped), this one has its controller choose what each creature attacks (508.4, as TK1 does for tokens). The creatures are named
// by a binding (`cardsFrom`: [{ cardId }], what a move or a reveal step bound) or an object set; a creature that is not on the battlefield under the
// controller's control, or is not a creature, is skipped. It was never declared as an attacker, so "whenever attacks" doesn't trigger for it; outside
// combat or on another player's turn (508.4b) the permanent stays on the battlefield and isn't attacking.
export const enterAttacking = defineOp({
  op: 'enterAttacking',
  decides: true,
  fields: {
    cardsFrom: optional(BINDING_NAME),
    objects: optional(OBJECT_SET),
    // "that player or a planeswalker they control": limits the choice to that player and what they protect.
    ofPlayer: optional(PLAYER_REF),
    // B23: "attacking that player": that player only (not a planeswalker or battle), so no choice is made.
    attackingPlayer: optional(PLAYER_REF),
  },
  execute(ctx, step, resume = {}) {
    if (resume.state?.attackChoices) {
      const state = resume.state.attackChoices
      const option = attackTargetOptions(ctx, state.controllerSeatId, state.onlySeatId).find((entry) => entry.value === resume.answer?.value)
      if (option) recordChosenAttack(ctx, state.tokenIds.shift(), option)
      return nextAttackChoice(ctx, state)
    }
    if ((step.cardsFrom === undefined) === (step.objects === undefined)) return step.error ?? 'Name the creatures with cardsFrom or objects.'
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const bound = step.cardsFrom === undefined ? [] : [ctx.bindings[step.cardsFrom]].flat().map((entry) => entry?.cardId ?? entry?.value)
    const ids = [...new Set(step.objects ? resolveObjects(ctx, step.objects).map(({ card }) => card.id) : bound)].filter((id) => typeof id === 'string')
    const tokenIds = []
    for (const id of ids) {
      const found = findBattlefieldCard(ctx.seats, id)
      if (!found || found.seat.id !== controllerSeatId
        || !isCreature(found.card, deriveCardCharacteristics(found.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState))) continue
      found.card.rotation = 90
      tokenIds.push(id)
    }
    if (ctx.turnState.activeSeatId !== controllerSeatId || !COMBAT_STEPS.has(ctx.turnState.step)) return undefined
    if (step.attackingPlayer !== undefined) {
      const defender = resolvePlayer(ctx, step.attackingPlayer)
      if (defender && defender.id !== controllerSeatId && defender.resumeToken && !defender.isEliminated) {
        for (const id of tokenIds) recordChosenAttack(ctx, id, { seatId: defender.id })
      }
      return undefined
    }
    const onlySeatId = step.ofPlayer !== undefined ? (resolvePlayer(ctx, step.ofPlayer)?.id ?? -1) : undefined
    return nextAttackChoice(ctx, { controllerSeatId, tokenIds, ...(onlySeatId !== undefined ? { onlySeatId } : {}) })
  },
  describe: () => 'the creatures enter attacking',
})


// --- Merged from unblocked-damage.mjs ---
// SC4: "You may have this creature assign its combat damage as though it
// weren't blocked" (510.1c). Asks each blocked attacker's controller, one
// creature at a time, and records the answers for this combat damage step in
// `turnState.unblockedCombatDamage` ({ turnNumber, step, decidedCardIds,
// cardIds }), which resolveCombatDamage (combat-rules.mjs) reads.
export const chooseUnblockedCombatDamage = defineOp({
  op: 'chooseUnblockedCombatDamage',
  decides: true,
  fields: { choices: json() },
  execute(ctx, step, resume = {}) {
    const choices = Array.isArray(step.choices) ? step.choices : []
    const state = resume.state ?? { index: 0, cardIds: [] }
    if (resume.state) {
      if (resume.answer?.value === 'yes' && choices[state.index]) state.cardIds.push(choices[state.index].cardId)
      state.index += 1
    }
    if (state.index >= choices.length) {
      const recorded = ctx.turnState.unblockedCombatDamage
      const same = recorded?.turnNumber === ctx.turnState.turnNumber && recorded?.step === ctx.turnState.step
      ctx.turnState.unblockedCombatDamage = { turnNumber: ctx.turnState.turnNumber, step: ctx.turnState.step,
        decidedCardIds: [...new Set([...(same ? recorded.decidedCardIds ?? [] : []), ...choices.map((choice) => choice.cardId)])],
        cardIds: [...new Set([...(same ? recorded.cardIds ?? [] : []), ...state.cardIds])] }
      return undefined
    }
    const current = choices[state.index]
    return {
      decision: { type: 'yesNo', chooserSeatId: current.seatId,
        prompt: `Have ${String(current.name ?? 'this creature').slice(0, 120)} assign its combat damage as though it weren't blocked?`,
        yesLabel: 'Assign as though unblocked', noLabel: 'Assign to blockers' },
      state,
    }
  },
  describe: () => 'choose combat damage as though unblocked',
})
