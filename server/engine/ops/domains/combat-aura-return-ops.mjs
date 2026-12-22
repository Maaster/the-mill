// Comprehensive Rules domain effect operations: combat-aura-attach.

import {
  getCardActivatedAbilityDefinition,
  getCardLandRulesDefinitions,
  getCardRuleDefinition,
  getCardRuleStatics,
} from '../../../card-rules.mjs'
import {
  applyCopyExceptions,
  getSculptingSteelOriginalCharacteristics,
  SCULPTING_STEEL_COPY_FIELDS,
} from '../../../card-rules/card-copy.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isProtectedFromCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { returnCardToGraveyardUnmoved } from '../../../rules-state/graveyard-moves.mjs'
import { activatedAbility, triggeredAbility } from '../../ability-builders.mjs'
import { upFaceValues } from '../../copy-exceptions.mjs'
import { lowerGrantedManaInstructions } from '../../mana-ability-helpers.mjs'
import { BINDING_NAME, liveSourceEntry, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { json, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { pushContinuous } from './op-zone-helpers.mjs'

export const returnAsNonAura = defineOp({
  op: 'returnAsNonAura',
  fields: {
    card: optional(string({ maxLength: 64 })),
    grantAbilities: optional(json({ maxLength: 20000 })),
    notedPlayerFrom: optional(PLAYER_REF),
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const cardId = step.card ?? ctx.stackObject.sourceCardId
    const holder = ctx.seats.find((seat) => (seat.graveyardCards ?? []).some((c) => c.id === cardId))
    const index = holder?.graveyardCards?.findIndex((c) => c.id === cardId) ?? -1
    if (!controller || index < 0) return undefined
    const card = holder.graveyardCards[index]
    const preExits = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
    card.dynamicNonAura = { exits: preExits }
    holder.graveyardCards.splice(index, 1)
    holder.graveyardCount = holder.graveyardCards.length
    const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'graveyard')
    if (!entered.ok) {
      delete card.dynamicNonAura
      return step.error ?? entered.error
    }
    if (!entered.entered) {
      delete card.dynamicNonAura
      returnCardToGraveyardUnmoved(holder, card)
      return undefined
    }
    const exits = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
    card.dynamicNonAura = { exits }
    delete card.attachedToCardId
    delete card.attachedToSeatId
    delete card.invalidAuraAttachment
    if (step.notedPlayerFrom !== undefined) {
      const noted = resolvePlayer(ctx, step.notedPlayerFrom)
      if (noted) {
        card.chosenOpponentSeatId = noted.id
        card.chosenPlayerSeatIds = [noted.id]
      }
    }
    pushContinuous(ctx, {
      targetCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: controller.id,
      duration: 'permanent',
      layer: 'type',
      operation: { type: 'replaceCardTypes', cardTypes: ['Enchantment'], subtypes: [], keepFittingSubtypes: false },
    })
    pushContinuous(ctx, {
      targetCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: controller.id,
      duration: 'permanent',
      layer: 'ability',
      operation: { type: 'removeAllAbilities' },
    })
    if (Array.isArray(step.grantAbilities) && step.grantAbilities.length > 0) {
      pushContinuous(ctx, {
        targetCardId: card.id,
        sourceCardId: card.id,
        controllerSeatId: controller.id,
        duration: 'permanent',
        layer: 'ability',
        operation: {
          type: 'grantAbilities',
          activatedAbilities: step.grantAbilities.filter((g) => g.kind === 'activated').map((g) => lowerGrantedManaInstructions(activatedAbility(g))),
          triggeredAbilities: step.grantAbilities.filter((g) => g.kind === 'triggered').flatMap(triggeredAbility),
        },
      })
    }
    return undefined
  },
  describe: () => 'return Aura card as a non-Aura enchantment',
})

// ---------------------------------------------------------------------------
// 10. returnAttachedFromLastKnown (Cass, Hand of Vengeance)
// ---------------------------------------------------------------------------
export const returnAttachedFromLastKnown = defineOp({
  op: 'returnAttachedFromLastKnown',
  decides: true,
  fields: {
    to: OBJECT_SET,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const [target] = resolveObjects(ctx, step.to)
    if (!controller || !target) return undefined

    const stage = resume.state?.stage ?? 'auras'
    const attachedIds = Array.isArray(ctx.stackObject?.eventAttachedCardIds)
      ? ctx.stackObject.eventAttachedCardIds
      : []

    if (stage === 'auras' && !resume.answer) {
      const auraCandidates = (controller.graveyardCards ?? []).filter((c) =>
        attachedIds.includes(c.id) && /\bAura\b/i.test(c.type_line ?? ''))
      if (auraCandidates.length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: 'Choose any number of Aura cards that were attached to the dying creature to return attached to the target creature.',
            min: 0,
            max: auraCandidates.length,
            options: auraCandidates.map((c) => ({ id: c.id, name: c.name, seatId: controller.id })),
          },
          state: { stage: 'aurasDone' },
        }
      }
      // Skip directly to equipment stage
      const equipCandidates = ctx.seats.flatMap((s) => s.battlefieldCards ?? [])
        .filter((c) => attachedIds.includes(c.id) && /\bEquipment\b/i.test(c.type_line ?? ''))
      if (equipCandidates.length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: 'Choose any number of Equipment that were attached to the dying creature to attach to the target creature.',
            min: 0,
            max: equipCandidates.length,
            options: equipCandidates.map((c) => ({ id: c.id, name: c.name, seatId: controller.id })),
          },
          state: { stage: 'equipDone' },
        }
      }
      return undefined
    }

    if (stage === 'aurasDone' && resume.answer) {
      for (const auraId of resume.answer.cardIds ?? []) {
        const idx = (controller.graveyardCards ?? []).findIndex((c) => c.id === auraId)
        if (idx < 0) continue
        const aura = controller.graveyardCards[idx]
        const targetChars = deriveCardCharacteristics(target.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        const auraChars = deriveCardCharacteristics(aura, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (isProtectedFromCard(targetChars, aura, auraChars)) continue
        controller.graveyardCards.splice(idx, 1)
        controller.graveyardCount = controller.graveyardCards.length
        const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, aura, ctx.events, 'graveyard')
        if (!entered.ok || !entered.entered) {
          returnCardToGraveyardUnmoved(controller, aura)
          continue
        }
        aura.attachedToCardId = target.card.id
        ctx.events.push({ type: 'aura-attached', cardId: aura.id, seatId: controller.id, targetCardId: target.card.id })
      }
      const equipCandidates = ctx.seats.flatMap((s) => s.battlefieldCards ?? [])
        .filter((c) => attachedIds.includes(c.id) && /\bEquipment\b/i.test(c.type_line ?? ''))
      if (equipCandidates.length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: 'Choose any number of Equipment that were attached to the dying creature to attach to the target creature.',
            min: 0,
            max: equipCandidates.length,
            options: equipCandidates.map((c) => ({ id: c.id, name: c.name, seatId: controller.id })),
          },
          state: { stage: 'equipDone' },
        }
      }
      return undefined
    }

    if (stage === 'equipDone' && resume.answer) {
      for (const equipId of resume.answer.cardIds ?? []) {
        const eq = findBattlefieldCard(ctx.seats, equipId)?.card
        if (!eq) continue
        const targetChars = deriveCardCharacteristics(target.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        const eqChars = deriveCardCharacteristics(eq, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (isProtectedFromCard(targetChars, eq, eqChars)) continue
        eq.attachedToCardId = target.card.id
        ctx.events.push({ type: 'equipment-attached', cardId: eq.id, seatId: controller.id, targetCardId: target.card.id })
      }
    }
    return undefined
  },
  describe: () => 'return attached Auras and reattach Equipment from dying creature',
})

// ---------------------------------------------------------------------------
// 15. transformBecomeCopyFromExile (Olag, Ludevic's Hubris)
// ---------------------------------------------------------------------------
export const transformBecomeCopyFromExile = defineOp({
  op: 'transformBecomeCopyFromExile',
  fields: {
    cardFrom: BINDING_NAME,
    name: string({ maxLength: 100 }),
    exceptions: optional(json({ maxLength: 2000 })),
  },
  execute(ctx, step) {
    const sourceEntry = liveSourceEntry(ctx)
    if (!sourceEntry) return undefined
    const bound = ctx.bindings?.[step.cardFrom]
    const cardId = (Array.isArray(bound) ? bound[0] : bound)?.cardId
    if (typeof cardId !== 'string') return undefined
    const original = ctx.seats.flatMap((s) => s.exileCards ?? []).find((c) => c.id === cardId)
    if (!original) return undefined
    const card = sourceEntry.card
    const up = upFaceValues(original)
    const rule = getCardRuleDefinition(original)
    const statics = getCardRuleStatics(original)
    const activated = getCardActivatedAbilityDefinition(original, ctx.seats, { includeSuppressed: true })?.activatedAbilities ?? []
    const land = getCardLandRulesDefinitions(original)

    if (card.sculptingSteelCopied !== true || !card.sculptingSteelOriginalCharacteristics) {
      card.sculptingSteelOriginalCharacteristics = getSculptingSteelOriginalCharacteristics(card)
      card.becameCopyOriginalTriggers = Object.hasOwn(card, 'copiedTriggeredAbilities')
        ? structuredClone(card.copiedTriggeredAbilities) : null
    }
    for (const field of SCULPTING_STEEL_COPY_FIELDS) {
      if (Object.hasOwn(up, field)) card[field] = structuredClone(up[field])
      else delete card[field]
    }
    card.copiedActivatedAbilities = structuredClone(activated)
    if (rule) card.copiedCardRuleDefinition = structuredClone(rule)
    else delete card.copiedCardRuleDefinition
    card.copiedCardRuleStatics = statics
    if (Array.isArray(land) && land.some(Boolean)) card.copiedCardLandRulesDefinitions = land
    else delete card.copiedCardLandRulesDefinitions
    applyCopyExceptions(card, step.exceptions)
    card.name = step.name
    card.sculptingSteelCopied = true
    ctx.events.push({ type: 'permanent-copied', cardId: card.id, targetCardId: original.id, seatId: sourceEntry.seat.id, cardName: card.name })
    return undefined
  },
  describe: () => 'become a copy of an exiled creature card as it transforms',
})

export const COMBAT_AURA_RETURN_OPS = [
  returnAsNonAura,
  returnAttachedFromLastKnown,
  transformBecomeCopyFromExile,
]
