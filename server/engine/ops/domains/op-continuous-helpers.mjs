// Shared continuous-effect helpers for CR-domain effect operations.

import { findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { getRuntimeArray } from '../../../rules-state.mjs'
import { randomUUID } from 'node:crypto'

export function applyTreasureConversionEffects(ctx, card, duration, loseAllAbilities) {
  const effects = getRuntimeArray(ctx.turnState, 'continuousEffects')
  const baseTs = Number.isSafeInteger(ctx.turnState.nextEffectTimestamp) ? ctx.turnState.nextEffectTimestamp : 1
  ctx.turnState.nextEffectTimestamp = baseTs + 4
  const exits = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
  const sourceCard = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card
  const base = {
    sourceCardId: ctx.stackObject?.sourceCardId,
    sourceExits: Number.isSafeInteger(sourceCard?.battlefieldExits) ? sourceCard.battlefieldExits : 0,
    controllerSeatId: ctx.stackObject.controllerSeatId,
    lockedObjects: [{ cardId: card.id, exits }],
    duration,
  }
  effects.push({
    ...base,
    id: randomUUID(),
    layer: 'type',
    timestamp: baseTs,
    operation: { type: 'replaceCardTypes', cardTypes: ['Artifact'], subtypes: ['Treasure'] },
  })
  if (loseAllAbilities) {
    effects.push({
      ...base,
      id: randomUUID(),
      layer: 'ability',
      timestamp: baseTs + 1,
      operation: { type: 'removeAllAbilities' },
    })
  }
  effects.push({
    ...base,
    id: randomUUID(),
    layer: 'ability',
    timestamp: baseTs + 2,
    operation: {
      type: 'grantAbilities',
      activatedAbilities: [{
        kind: 'ruleSequence',
        manaAbility: true,
        cost: { tap: true, sacrificeSource: true, manaCost: {} },
        effect: [{ type: 'effectProgram', label: 'Add one mana of any color.', program: [{ op: 'addMana', player: 'you', anyColor: 1 }] }],
      }],
      triggeredAbilities: [],
    },
  })
}

export function pushContinuous(ctx, effect) {
  const ids = Array.isArray(effect.affectedCardIds) ? effect.affectedCardIds : null
  const base = { ...effect }
  delete base.affectedCardIds
  if (ids && ids.length > 0 && !base.targetCardId) {
    for (const id of ids) {
      const timestamp = ctx.turnState.nextEffectTimestamp ?? 1
      ctx.turnState.nextEffectTimestamp = timestamp + 1
      getRuntimeArray(ctx.turnState, 'continuousEffects').push({
        ...base,
        targetCardId: id,
        id: randomUUID(),
        timestamp,
      })
    }
    return
  }
  const timestamp = ctx.turnState.nextEffectTimestamp ?? 1
  ctx.turnState.nextEffectTimestamp = timestamp + 1
  getRuntimeArray(ctx.turnState, 'continuousEffects').push({
    ...base,
    id: randomUUID(),
    timestamp,
  })
}
