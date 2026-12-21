// Comprehensive Rules domain effect operations: stack-counter-redirect.

import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { isLegalTarget, sourceWithAnnouncedX } from '../../../rules-targeting.mjs'
import { replaceTarget } from '../../new-targets.mjs'
import { BINDING_NAME } from '../../refs.mjs'
import { string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'

function targetStackObjectIdsOf(ctx) {
  if (Array.isArray(ctx.instruction?.targetStackObjectIds)) return ctx.instruction.targetStackObjectIds
  if (Array.isArray(ctx.stackObject?.targetStackObjectIds)) return ctx.stackObject.targetStackObjectIds
  return (ctx.stackObject?.targets ?? []).map((t) => t?.stackObjectId).filter(Boolean)
}

// #45 Sudden Substitution: Exchange control of target noncreature spell and target creature.
export const exchangeSpellAndCreatureControl = defineOp({
  op: 'exchangeSpellAndCreatureControl',
  fields: {
    stackObject: string({ maxLength: 64 }),
    creatureCard: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const spellObj = (ctx.turnState.stack ?? []).find((item) => item.id === step.stackObject && item.kind === 'spell')
    const found = findBattlefieldCard(ctx.seats, step.creatureCard)
    if (!spellObj || !found) return undefined
    const ch = deriveCardCharacteristics(found.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    if (!isCreature(found.card, ch)) return undefined
    const spellControllerId = spellObj.controllerSeatId
    const creatureControllerId = found.seat.id
    if (spellControllerId === creatureControllerId) return undefined
    const spellControllerSeat = ctx.seats.find((s) => s.id === spellControllerId && !s.isEliminated)
    if (!spellControllerSeat) return undefined
    spellObj.controlHistory = [...(spellObj.controlHistory ?? []), spellControllerId]
    spellObj.controllerSeatId = creatureControllerId
    const idx = found.seat.battlefieldCards.findIndex((c) => c.id === found.card.id)
    if (idx >= 0) {
      const [moved] = found.seat.battlefieldCards.splice(idx, 1)
      spellControllerSeat.battlefieldCards.push(moved)
      ctx.events.push({
        type: 'permanent-control-changed',
        cardId: moved.id,
        fromSeatId: creatureControllerId,
        toSeatId: spellControllerId,
      })
    }
    return undefined
  },
  describe: () => 'exchange control of a spell on the stack and a creature',
})

// ============================================================================
// 1. Gain control of target spell (#21 Aethersnatch, #22 Commandeer, #23 Invert Polarity)
// ============================================================================
export const gainControlOfSpell = defineOp({
  op: 'gainControlOfSpell',
  fields: {
    stackObject: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const stack = ctx.turnState.stack ?? []
    const spellObj = stack.find((item) => item.id === step.stackObject && item.kind === 'spell')
    if (!spellObj) return undefined
    const previousSeatId = spellObj.controllerSeatId
    if (previousSeatId !== ctx.stackObject.controllerSeatId) {
      spellObj.controlHistory = [...(spellObj.controlHistory ?? []), previousSeatId]
    }
    spellObj.controllerSeatId = ctx.stackObject.controllerSeatId
    ctx.events.push({
      type: 'spell-control-changed',
      stackObjectId: spellObj.id,
      cardId: spellObj.sourceCardId,
      previousSeatId,
      seatId: ctx.stackObject.controllerSeatId,
    })
    return undefined
  },
  describe: () => 'gain control of a spell on the stack',
})

const p64aGrantStackSpellHaste = defineOp({
  op: 'p64aGrantStackSpellHaste',
  fields: { stackObjectFrom: BINDING_NAME },
  execute(ctx, step) {
    const raw = ctx.bindings?.[step.stackObjectFrom]
    const stackId = typeof raw === 'string' ? raw : raw?.stackObjectId ?? raw?.id ?? null
    if (!stackId) return undefined
    const item = (ctx.turnState.stack ?? []).find((entry) => entry.id === stackId && entry.kind === 'spell')
    if (item) item.landManaGrantedHasteUntilEndOfTurn = true
    return undefined
  },
  describe: () => 'grant haste until end of turn to a stack creature spell',
})

const p64dChangeTargetToEnchanted = defineOp({
  op: 'p64dChangeTargetToEnchanted',
  fields: { spellBinding: BINDING_NAME },
  execute(ctx, step) {
    const aura = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const hostId = aura?.card?.attachedToCardId ?? ctx.stackObject?.cardSnapshot?.attachedToCardId
    if (typeof hostId !== 'string') return undefined
    const host = findBattlefieldCard(ctx.seats, hostId)
    if (!host) return undefined
    const spellInfo = ctx.bindings[step.spellBinding]
    const stackId = spellInfo?.stackObjectId ?? spellInfo?.value
    const spellObj = (ctx.turnState?.stack ?? []).find((s) => s.id === stackId)
    if (!spellObj || !Array.isArray(spellObj.targets) || spellObj.targets.length !== 1) return undefined
    const curTarget = spellObj.targets[0]
    if (curTarget?.cardId === host.card.id) return undefined
    const { seatId: _s, stackObjectId: _so, cardId: _c, ...reqs } = curTarget ?? {}
    const nextTarget = { ...reqs, cardId: host.card.id }
    const spellCard = spellObj.cardSnapshot ? sourceWithAnnouncedX(spellObj.cardSnapshot, spellObj.xValue) : null
    if (!isLegalTarget(ctx.seats, ctx.turnState, nextTarget, spellObj.controllerSeatId, spellCard, 'spell')) return undefined
    replaceTarget(ctx.seats, spellObj, 0, nextTarget)
    ctx.events.push({
      type: 'spell-targeted',
      stackObjectId: spellObj.id,
      seatId: spellObj.controllerSeatId,
      targetCardId: host.card.id,
      cardId: host.card.id,
    })
    return undefined
  },
  describe: () => 'change the single target of that spell to enchanted creature if able',
})

const p65eMindbreakExileSpells = defineOp({
  op: 'p65eMindbreakExileSpells',
  fields: {},
  execute(ctx) {
    const targetStackIds = targetStackObjectIdsOf(ctx)
    const stack = ctx.turnState.stack ?? []
    for (const stId of targetStackIds) {
      const idx = stack.findIndex((item) => item.id === stId && item.kind === 'spell')
      if (idx < 0) continue
      const [spellObj] = stack.splice(idx, 1)
      if (spellObj.spellCopy !== true && spellObj.cardSnapshot) {
        const ownerId = Number.isSafeInteger(spellObj.ownerSeatId) ? spellObj.ownerSeatId : spellObj.controllerSeatId
        const owner = ctx.seats.find((s) => s.id === ownerId)
        if (owner) {
          owner.exileCards ??= []
          owner.exileCards.push(structuredClone(spellObj.cardSnapshot))
          owner.exileCount = owner.exileCards.length
        }
      }
      ctx.events.push({ type: 'spell-exiled-from-stack', cardId: spellObj.cardSnapshot?.id, seatId: spellObj.ownerSeatId, destination: 'exile' })
    }
    return undefined
  },
  describe: () => 'exile targeted spells from the stack',
})

// Frankenstein's Monster: redirect entering permanent to its owner's graveyard instead of onto the battlefield.
export const redirectEntryToGraveyard = defineOp({
  op: 'redirectEntryToGraveyard',
  fields: {},
  execute(ctx) {
    if (ctx.stackObject) ctx.stackObject.entryRedirectToGraveyard = true
    return undefined
  },
  describe: () => 'put entering permanent into graveyard instead',
})

export const STACK_COUNTER_REDIRECT_OPS = [
  exchangeSpellAndCreatureControl,
  gainControlOfSpell,
  p64aGrantStackSpellHaste,
  p64dChangeTargetToEnchanted,
  p65eMindbreakExileSpells,
  redirectEntryToGraveyard,
]
