// Effect-engine operation for Unstable Host & Augment (CR 702.128, #386/#407):
// `augmentHost` moves the Augment card onto a Host creature you control,
// applies its P/T bonus & granted keywords, and combines/replaces the Host's
// "When this creature enters" ability with the Augment's trigger or activated cost.

import { randomUUID } from 'node:crypto'
import { getStoredCardSurfaces } from '../../card-scripts/generated/index.mjs'
import { getRuntimeArray } from '../../rules-state.mjs'
import { activatedAbility, triggeredAbility } from '../ability-builders.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../refs.mjs'
import { arrayOf, integer, json, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'

function extractCardFromZone(seat, cardId, preferredZone = null) {
  if (!seat || typeof cardId !== 'string') return null
  const zones = preferredZone
    ? [[`${preferredZone}Cards`, `${preferredZone}Count`], ['handCards', 'handCount'], ['graveyardCards', 'graveyardCount'], ['exileCards', 'exileCount'], ['mainDeck', 'deckCount']]
    : [['handCards', 'handCount'], ['graveyardCards', 'graveyardCount'], ['exileCards', 'exileCount'], ['mainDeck', 'deckCount']]
  const seen = new Set()
  for (const [listKey, countKey] of zones) {
    if (seen.has(listKey)) continue
    seen.add(listKey)
    const list = seat[listKey]
    if (!Array.isArray(list)) continue
    const idx = list.findIndex((c) => c?.id === cardId)
    if (idx >= 0) {
      const [removed] = list.splice(idx, 1)
      if (countKey && Object.prototype.hasOwnProperty.call(seat, countKey)) {
        seat[countKey] = list.length
      }
      return removed
    }
  }
  return null
}

function getHostEtbEffect(hostCard) {
  const surfaces = getStoredCardSurfaces(hostCard)
  const triggers = surfaces?.rule?.triggeredAbilities ?? []
  const etb = triggers.find((t) =>
    t?.eventType === 'permanent-entered'
    && (t.filterCardId === 'source' || t.filterCardId === 'sourceCard' || t.trigger === 'selfEnters')
    && Array.isArray(t.instructions) && t.instructions.length > 0,
  )
  return etb ? structuredClone(etb.instructions) : null
}

export const augmentHost = defineOp({
  op: 'augmentHost',
  fields: {
    player: optional(PLAYER_REF),
    host: OBJECT_SET,
    powerBonus: optional(integer({ min: -20, max: 20 })),
    toughnessBonus: optional(integer({ min: -20, max: 20 })),
    addKeywords: optional(arrayOf(string({ maxLength: 64 }), { min: 1, max: 8 })),
    augmentTrigger: optional(json({ maxLength: 8000 })),
    augmentActivatedCost: optional(json({ maxLength: 4000 })),
    fromZone: optional(literal('hand', 'graveyard', 'exile', 'library')),
    augmentCardFrom: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return undefined
    const target = resolveObjects(ctx, step.host)[0]?.card
    if (!target) return undefined

    // Locate and physically move the Augment card onto the Host permanent (CR 702.128)
    let augmentCardId = ctx.stackObject?.sourceCardId ?? null
    if (step.augmentCardFrom && ctx.bindings?.[step.augmentCardFrom]) {
      const bound = ctx.bindings[step.augmentCardFrom]
      const first = Array.isArray(bound) ? bound[0] : bound
      augmentCardId = first?.cardId ?? first?.id ?? augmentCardId
    }
    const physicalCard = augmentCardId
      ? extractCardFromZone(seat, augmentCardId, step.fromZone === 'library' ? 'mainDeck' : step.fromZone)
      : null
    const augmentRecord = physicalCard ?? (ctx.stackObject?.cardSnapshot ? structuredClone(ctx.stackObject.cardSnapshot) : null)
    const sourceName = augmentRecord?.name ?? ctx.stackObject?.cardSnapshot?.name ?? 'Augment'

    if (augmentRecord) {
      target.augmentedCards = [...(target.augmentedCards ?? []), augmentRecord]
    }
    target.augmentedByNames = [...(target.augmentedByNames ?? []), sourceName]

    const dp = step.powerBonus ?? 0
    const dt = step.toughnessBonus ?? 0
    if (dp !== 0 || dt !== 0) {
      const ts = ctx.turnState.nextEffectTimestamp ?? 1
      ctx.turnState.nextEffectTimestamp = ts + 1
      getRuntimeArray(ctx.turnState, 'continuousEffects').push({
        id: randomUUID(),
        sourceCardId: target.id,
        targetCardId: target.id,
        layer: 'powerToughnessModify',
        duration: 'permanent',
        timestamp: ts,
        operation: { type: 'modifyPowerToughness', power: dp, toughness: dt },
      })
    }
    if (Array.isArray(step.addKeywords) && step.addKeywords.length > 0) {
      const ts = ctx.turnState.nextEffectTimestamp ?? 1
      ctx.turnState.nextEffectTimestamp = ts + 1
      getRuntimeArray(ctx.turnState, 'continuousEffects').push({
        id: randomUUID(),
        sourceCardId: target.id,
        targetCardId: target.id,
        layer: 'ability',
        duration: 'permanent',
        timestamp: ts,
        operation: { type: 'addKeywords', keywords: [...step.addKeywords] },
      })
    }

    // CR 702.128c: Combine the Host's ETB effect with the Augment card's trigger or activated cost.
    const hostEtbEffect = getHostEtbEffect(target)
    const exitsAtGrant = Number.isSafeInteger(target.battlefieldExits) ? target.battlefieldExits : 0
    if (hostEtbEffect && step.augmentTrigger && typeof step.augmentTrigger === 'object') {
      try {
        const combinedTriggers = triggeredAbility({
          kind: 'triggered',
          ...structuredClone(step.augmentTrigger),
          effect: hostEtbEffect,
        })
        target.copiedTriggeredAbilities = [
          ...(target.copiedTriggeredAbilities ?? []),
          ...combinedTriggers.map((trigger) => {
            const ts = ctx.turnState.nextEffectTimestamp ?? 1
            ctx.turnState.nextEffectTimestamp = ts + 1
            return {
              ...structuredClone(trigger),
              granted: true,
              fromAugment: sourceName,
              exitsAtGrant,
              grantedAtTimestamp: ts,
            }
          }),
        ]
      } catch {
        // Ignore malformed trigger specs in tests
      }
    }
    if (hostEtbEffect && step.augmentActivatedCost && typeof step.augmentActivatedCost === 'object') {
      try {
        const compiled = activatedAbility({
          kind: 'activated',
          cost: structuredClone(step.augmentActivatedCost),
          effect: hostEtbEffect,
        })
        const combinedActivated = Array.isArray(compiled) ? compiled : (compiled ? [compiled] : [])
        target.temporaryActivatedAbilities = [
          ...(target.temporaryActivatedAbilities ?? []),
          ...combinedActivated.map((ability) => ({
            grantedAtTurnNumber: ctx.turnState?.turnNumber ?? 0,
            permanentFromAugment: true,
            fromAugment: sourceName,
            exitsAtGrant,
            ability: structuredClone(ability),
          })),
        ]
      } catch {
        // Ignore malformed activated specs in tests
      }
    }

    ctx.events.push({
      type: 'host-augmented',
      seatId: seat.id,
      controllerSeatId: seat.id,
      cardId: target.id,
      cardName: target.name,
      augmentName: sourceName,
    })
    return undefined
  },
  describe: () => 'combine an Augment card with a Host creature',
})
