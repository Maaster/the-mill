import { randomUUID } from 'node:crypto'
import { attachEquipmentToTarget, canAuraEnchantCreature, putPermanentCardOntoBattlefield } from '../../rules-permanents.mjs'
import { deriveCardCharacteristics, hasKeyword } from '../../rules-characteristics.mjs'
import { isPermanentCantBeEquipped } from '../equip-and-crew-statics.mjs'
import { clearCardAttachments, getRuntimeArray } from '../../rules-state.mjs'
import { OBJECT_SET, resolveObjects, BINDING_NAME, PLAYER_REF, resolvePlayer } from '../refs.mjs'
import { arrayOf, boolean, string, optional } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { canAuraEnchantPlayer, attachAuraToPlayer } from '../auras.mjs'
import { returnCardToGraveyardUnmoved } from '../../rules-state/graveyard-moves.mjs'

// Attaching the source Equipment to a creature.

// Attaches one permanent; false when it can't be attached to the target.
function attachOne(ctx, step, equipment, target) {
  const characteristics = deriveCardCharacteristics(equipment.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
  // RV44S: an Equipment that is a creature can't be attached (301.5c), but for one with reconfigure, which stops being a creature (702.151b).
  if (/\bEquipment\b/i.test(characteristics.typeLine) && /\bCreature\b/i.test(characteristics.typeLine)
    && !hasKeyword(equipment.card, 'Reconfigure')) return false
  // SN2: an Aura moves only onto a creature it could enchant (303.4, 701.3b).
  if (/\bAura\b/i.test(equipment.card.type_line ?? '') && !/\bEquipment\b/i.test(equipment.card.type_line ?? '')
    && !canAuraEnchantCreature(equipment.card, target, equipment.seat?.id ?? ctx.stackObject.controllerSeatId, ctx.seats, ctx.turnState)) {
    return false
  }
  // B11: "This creature can't be equipped" (Goblin Brawler).
  if (/\bEquipment\b/i.test(characteristics.typeLine)
    && isPermanentCantBeEquipped(deriveCardCharacteristics(target.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState))) {
    return false
  }
  attachEquipmentToTarget(ctx.seats, equipment.card, target.card, ctx.events, ctx.turnState, ctx.stackObject,
    ctx.legacyInstruction ?? step)
  delete equipment.card.invalidAuraAttachment
  // ED8: a Role's timestamp, for the state-based action keeping a player's newest Role on a permanent (303.7c).
  if (/\bRole\b/.test(equipment.card.type_line ?? '') && equipment.card.attachedToCardId === target.card.id) {
    equipment.card.roleTimestamp = ctx.turnState.nextEffectTimestamp ?? 1
    ctx.turnState.nextEffectTimestamp = equipment.card.roleTimestamp + 1
  }
  return true
}

// Attach the permanents of `equipment` to the first of `to`: more than one when the token that is created "attached to" it is
// created twice (RV45S: Doubling Season, 614.1a). Riders
// apply only when the attachment happened: `grantKeywords` until end of turn
// and `mustBeBlockedThisTurn`. The equipment helper may open follow-up
// choices (protection color, name and type) that locate the executing
// instruction on the stack, so the legacy instruction is passed through.
export const attach = defineOp({
  op: 'attach',
  fields: {
    equipment: OBJECT_SET,
    to: OBJECT_SET,
    grantKeywords: optional(arrayOf(string({ maxLength: 64 }), { min: 1, max: 16 })),
    mustBeBlockedThisTurn: optional(boolean()),
  },
  execute(ctx, step) {
    const [target] = resolveObjects(ctx, step.to)
    if (!target) return undefined
    const attached = resolveObjects(ctx, step.equipment).filter(({ card }) => card !== target.card)
      .filter((equipment) => attachOne(ctx, step, equipment, target))
    if (attached.length === 0) return undefined
    if (step.grantKeywords) {
      getRuntimeArray(ctx.turnState, 'continuousEffects').push({
        targetCardId: target.card.id,
        duration: 'untilEndOfTurn',
        layer: 'ability',
        operation: { type: 'addKeywords', keywords: [...step.grantKeywords] },
        id: randomUUID(),
        timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
      })
      ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
    }
    if (step.mustBeBlockedThisTurn) target.card.mustBeBlockedThisTurnTurnNumber = ctx.turnState.turnNumber
    return undefined
  },
  describe: () => 'attach',
})

// T8: "unattach an Equipment from a creature": each Equipment of `equipment` that is attached becomes unattached (701.3d), and the
// creatures it was attached to are bound as `bind` ([{ cardId, seatId }]) for "tap that creature".
export const unattach = defineOp({
  op: 'unattach',
  fields: { equipment: OBJECT_SET, bind: optional(BINDING_NAME) },
  execute(ctx, step) {
    const freed = []
    for (const { card } of resolveObjects(ctx, step.equipment)) {
      const hostId = card.attachedToCardId
      if (typeof hostId !== 'string') continue
      const host = ctx.seats.flatMap((seat) => (seat.battlefieldCards ?? []).map((permanent) => ({ permanent, seat }))).find((entry) => entry.permanent.id === hostId)
      delete card.attachedToCardId
      delete card.attachedToSeatId
      if (host) freed.push({ cardId: host.permanent.id, seatId: host.seat.id })
    }
    if (step.bind) ctx.bindings[step.bind] = freed
    return undefined
  },
  describe: () => 'unattach',
})


// --- Merged from attach-player.mjs ---
// AP1: attach an Aura with "Enchant player" / "Enchant opponent" to a player
// (701.3a; "you may attach this Aura to that player", an Aura put onto the
// battlefield attached to a player, or one entering without being cast).

// The first permanent of `aura` (default: the source) is attached to `player`
// when it could enchant that player under its controller; otherwise nothing
// happens (701.3b). Attaching it to the player it already enchants does nothing.
export const attachToPlayer = defineOp({
  op: 'attachToPlayer',
  fields: { aura: OBJECT_SET, player: PLAYER_REF },
  execute(ctx, step) {
    const [aura] = resolveObjects(ctx, step.aura)
    const player = resolvePlayer(ctx, step.player)
    if (!aura || !player || aura.card.attachedToSeatId === player.id) return undefined
    if (!canAuraEnchantPlayer(ctx.seats, ctx.turnState, aura.card, player.id, aura.seat.id)) return undefined
    attachAuraToPlayer(aura.card, player.id)
    ctx.events.push({ type: 'aura-attached-to-player', cardId: aura.card.id, seatId: aura.seat.id, targetSeatId: player.id })
    return undefined
  },
  describe: () => 'attach to a player',
})


// --- Merged from aura-return.mjs ---
// EB3: an Aura returned from its controller's graveyard attached to a creature.

// EB3: the ability's own Aura card, in its controller's graveyard, is put
// onto the battlefield attached to the first object of `to` ("return this
// Aura from your graveyard to the battlefield attached to that creature").
// It isn't cast and doesn't target (303.4f); if it can't legally enchant that
// creature, or the creature is gone, it stays in the graveyard (303.4g).
export const auraFromGraveyardAttached = defineOp({
  op: 'auraFromGraveyardAttached',
  // V8: `card` (a target card id) or `cardFrom` (a binding): an Aura card in any player's graveyard ("put target Aura card from a graveyard onto the
  // battlefield under your control attached to this creature"); it enters under the ability's controller, and stays in its graveyard when it can't.
  fields: { to: OBJECT_SET, card: optional(string({ maxLength: 64 })), cardFrom: optional(BINDING_NAME) },
  execute(ctx, step) {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    const cardId = step.card ?? (Array.isArray(bound) ? bound[0] : bound)?.cardId ?? ctx.stackObject.sourceCardId
    const holder = step.card !== undefined || step.cardFrom !== undefined
      ? ctx.seats.find((seat) => (seat.graveyardCards ?? []).some((card) => card.id === cardId)) : controller
    const index = holder?.graveyardCards?.findIndex((card) => card.id === cardId) ?? -1
    const aura = index >= 0 ? holder.graveyardCards[index] : null
    const [target] = resolveObjects(ctx, step.to)
    if (!controller || !aura || !target || !canAuraEnchantCreature(aura, target, controller.id, ctx.seats, ctx.turnState)) return undefined
    holder.graveyardCards.splice(index, 1)
    holder.graveyardCount = holder.graveyardCards.length
    const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, aura, ctx.events, 'graveyard')
    if (!entered.ok) return step.error ?? entered.error
    if (!entered.entered) {
      returnCardToGraveyardUnmoved(holder, aura)
      return undefined
    }
    aura.attachedToCardId = target.card.id
    ctx.events.push({ type: 'aura-attached', cardId: aura.id, seatId: controller.id, targetCardId: target.card.id })
    return undefined
  },
  describe: () => 'put this Aura onto the battlefield attached to a creature',
})
