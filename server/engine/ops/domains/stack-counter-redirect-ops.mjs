// Comprehensive Rules domain effect operations: stack-counter-redirect.

import { getCardRuleDefinition, getCardSpell } from '../../../card-rules.mjs'
import { isFaceDownPermanent } from '../../../faces/face-down-identity.mjs'
import { moveResolvedSpellToGraveyard } from '../../../rules-casting/rules-spell-zones.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { copyStackObjectForRules } from '../../../rules-stack/rules-stack-copies.mjs'
import { getRuntimeArray, recordLastKnownSpell } from '../../../rules-state.mjs'
import { noteLastingControl } from '../../../rules-state/control-effects.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../../../rules-state/rules-counters.mjs'
import { discardFromHandForRules } from '../../../rules-state/rules-discard.mjs'
import { isLegalTarget, sourceWithAnnouncedX } from '../../../rules-targeting.mjs'
import { triggeredAbility } from '../../ability-builders.mjs'
import { notePublicReveals } from '../../damage-history.mjs'
import { putTimeCountersOnExiledCard } from '../../exile-and-escape-helpers.mjs'
import { replaceTarget } from '../../new-targets.mjs'
import { BINDING_NAME } from '../../refs.mjs'
import { integer, literal, optional, string } from '../../schema.mjs'
import { noteSpellCountered } from '../../turn-history.mjs'
import { defineOp } from '../define.mjs'
import { movePermanentControl } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function targetStackObjectIdsOf(ctx) {
  if (Array.isArray(ctx.legacyInstruction?.targetStackObjectIds)) return ctx.legacyInstruction.targetStackObjectIds
  if (Array.isArray(ctx.stackObject?.targetStackObjectIds)) return ctx.stackObject.targetStackObjectIds
  return (ctx.stackObject?.targets ?? []).map((t) => t?.stackObjectId).filter(Boolean)
}

function isSpellUncounterable(ctx, stackObj) {
  if (!stackObj || stackObj.kind !== 'spell') return false
  if (stackObj.cardSnapshot?.cantBeCountered === true) return true
  const spell = getCardSpell(stackObj.cardSnapshot)
  if (spell?.cantBeCountered === true) return true
  const def = getCardRuleDefinition(stackObj.cardSnapshot)
  if (def?.cantBeCountered === true) return true
  return false
}

// ============================================================================
// #56 Equinox: Counter target spell if it would destroy a land you control.
// ============================================================================
function spellWouldDestroyControlledLand(ctx, spellObj, controllerSeatId) {
  const seat = ctx.seats.find((s) => s.id === controllerSeatId)
  if (!seat || !spellObj) return false
  const myLands = (seat.battlefieldCards ?? []).filter((p) => {
    const chars = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    if (!/\bLand\b/i.test(String(chars?.typeLine ?? p.type_line ?? '').split('—', 1)[0])) return false
    const kws = (chars?.keywords ?? p.keywords ?? []).map((k) => String(k).toLowerCase())
    if (kws.includes('indestructible')) return false
    return true
  })
  if (myLands.length === 0) return false
  const myLandIds = new Set(myLands.map((l) => l.id))
  const text = JSON.stringify(spellObj.instructions ?? [])
  const hasDestroyOp = /"op":"destroy"|"type":"destroyPermanent"|"type":"destroyCreature"|"destroyAll"/i.test(text)
    || /\bdestroy\b/i.test(String(spellObj.cardSnapshot?.oracle_text ?? ''))
  if (!hasDestroyOp) return false

  // Case 1: targets one of your lands directly.
  const targetIds = new Set()
  if (typeof spellObj.targetCardId === 'string') targetIds.add(spellObj.targetCardId)
  if (Array.isArray(spellObj.targetCardIds)) for (const id of spellObj.targetCardIds) targetIds.add(id)
  if (Array.isArray(spellObj.targets)) for (const t of spellObj.targets) if (typeof t?.cardId === 'string') targetIds.add(t.cardId)
  for (const id of targetIds) if (myLandIds.has(id)) return true

  // Case 2: untargeted mass destruction (e.g. Armageddon / Jokulhaups / Planar Cleansing) that destroys lands or all permanents.
  if (targetIds.size === 0) {
    const oracle = String(spellObj.cardSnapshot?.oracle_text ?? '')
    if (/destroy all (?:lands|permanents|nonland)/i.test(oracle) && !/destroy all nonland/i.test(oracle)) return true
    if (/"types":\["Land"\]|"all":\{\}/i.test(text)) return true
  }
  return false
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
    if (!isCreature(found.card, ch) || ch.cantChangeControl === true) return undefined
    const spellControllerId = spellObj.controllerSeatId
    const creatureControllerId = found.seat.id
    if (spellControllerId === creatureControllerId) return undefined
    const spellControllerSeat = ctx.seats.find((s) => s.id === spellControllerId && !s.isEliminated)
    if (!spellControllerSeat) return undefined
    noteLastingControl(found.card, creatureControllerId, spellControllerId)
    if (!movePermanentControl(found.seat, spellControllerSeat, found.card, ctx)) return undefined
    spellObj.controlHistory = [...(spellObj.controlHistory ?? []), spellControllerId]
    spellObj.controllerSeatId = creatureControllerId
    ctx.events.push({
      type: 'spell-control-changed',
      stackObjectId: spellObj.id,
      cardId: spellObj.sourceCardId,
      previousSeatId: spellControllerId,
      seatId: creatureControllerId,
    })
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

export const tickErtaiDelay = defineOp({
  op: 'tickErtaiDelay',
  fields: {
    cardId: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const owner = ctx.seats.find((s) => (s.exileCards ?? []).some((c) => c.id === step.cardId))
    if (!owner) return undefined
    const card = owner.exileCards.find((c) => c.id === step.cardId)
    if (!card || !card.ertaisMeddlingDelay) return undefined
    const before = getCounterAmount(card, 'delay')
    if (before <= 0) return undefined
    adjustPermanentCounter(card, 'delay', -1)
    const remaining = getCounterAmount(card, 'delay')
    ctx.events.push({ type: 'counter-removed', seatId: owner.id, cardId: card.id, counterType: 'delay', amount: 1 })
    if (remaining > 0) {
      // Re-arm for next upkeep of that player.
      getRuntimeArray(ctx.turnState, 'delayedTriggers').push({
        id: randomUUID(),
        controllerSeatId: card.ertaisMeddlingDelay.controllerSeatId,
        sourceCardId: card.id,
        sourceName: card.name ?? "Ertai's Meddling",
        label: `At the beginning of your upkeep, remove a delay counter from ${card.name ?? 'the exiled card'}.`,
        when: { events: ['turn-upkeep-begins'], seatId: card.ertaisMeddlingDelay.controllerSeatId },
        createdTurnNumber: ctx.turnState.turnNumber,
        program: [{ op: 'tickErtaiDelay', cardId: card.id }],
        bindings: {},
      })
      return undefined
    }
    // 0 delay counters: put onto the stack as a copy of the original spell.
    const meta = card.ertaisMeddlingDelay
    delete card.ertaisMeddlingDelay
    const idx = owner.exileCards.indexOf(card)
    if (idx >= 0) {
      owner.exileCards.splice(idx, 1)
      owner.exileCount = owner.exileCards.length
    }
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const restored = {
      id: randomUUID(),
      kind: 'spell',
      spellCopy: true,
      controllerSeatId: meta.controllerSeatId,
      ownerSeatId: meta.ownerSeatId,
      sourceCardId: card.id,
      cardSnapshot: structuredClone(card),
      label: meta.originalSpell.label ?? card.name,
      ...(meta.originalSpell.permanentType ? { permanentType: meta.originalSpell.permanentType } : {}),
      ...(meta.originalSpell.xValue !== undefined ? { xValue: meta.originalSpell.xValue } : {}),
      ...(meta.originalSpell.modeIndices ? { modeIndices: [...meta.originalSpell.modeIndices] } : {}),
      targets: structuredClone(meta.originalSpell.targets ?? []),
      instructions: structuredClone(meta.originalSpell.instructions ?? []),
    }
    stack.push(restored)
    ctx.events.push({ type: 'spell-copied', stackObjectId: restored.id, sourceCardId: card.id, seatId: meta.controllerSeatId })
    return undefined
  },
  describe: () => 'remove a delay counter and recast the delayed spell copy when 0 remain',
})

// ============================================================================
// #60 Glen Elendra's Answer & #69 Swift Silence: Counter all matching stack
//     objects and bind the count of countered objects.
// ============================================================================
const p65aCounterStackObjects = defineOp({
  op: 'p65aCounterStackObjects',
  fields: {
    scope: literal('opponentsSpellsAndAbilities', 'allOtherSpells'),
    bind: BINDING_NAME,
  },
  execute(ctx, step) {
    const stack = ctx.turnState.stack ?? []
    const youSeatId = ctx.stackObject.controllerSeatId
    const selfId = ctx.stackObject.id
    let count = 0
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      const item = stack[i]
      if (!item || item.id === selfId) continue
      if (step.scope === 'allOtherSpells') {
        if (item.kind !== 'spell') continue
      } else if (step.scope === 'opponentsSpellsAndAbilities') {
        if (item.controllerSeatId === youSeatId) continue
        if (!['spell', 'activatedAbility', 'triggeredAbility'].includes(item.kind)) continue
      }
      if (item.kind === 'spell' && isSpellUncounterable(ctx, item)) continue
      stack.splice(i, 1)
      count += 1
      if (item.kind === 'spell') {
        recordLastKnownSpell(ctx.turnState, item)
        const destination = item.spellCopy === true
          ? 'ceases to exist'
          : moveResolvedSpellToGraveyard(ctx.seats, item, false, false, ctx.turnState)
        const ev = {
          type: 'spell-countered',
          stackObjectId: item.id,
          sourceCardId: item.sourceCardId,
          seatId: item.ownerSeatId,
          cardName: item.cardSnapshot?.name,
          destination,
        }
        noteSpellCountered(ev, {
          controllerSeatId: item.controllerSeatId ?? item.ownerSeatId,
          counteredBySeatId: youSeatId,
          cardSnapshot: item.cardSnapshot,
        })
        ctx.events.push(ev)
      } else {
        ctx.events.push({
          type: 'ability-countered',
          stackObjectId: item.id,
          sourceCardId: item.sourceCardId,
          seatId: item.controllerSeatId,
          counteredBySeatId: youSeatId,
        })
      }
    }
    ctx.bindings[step.bind] = { value: count }
    return undefined
  },
})

const p65aEquinoxCounter = defineOp({
  op: 'p65aEquinoxCounter',
  fields: { stackObject: string({ maxLength: 64 }) },
  execute(ctx, step) {
    const stack = ctx.turnState.stack ?? []
    const idx = stack.findIndex((item) => item.id === step.stackObject && item.kind === 'spell')
    if (idx < 0) return undefined
    const targetSpell = stack[idx]
    if (!spellWouldDestroyControlledLand(ctx, targetSpell, ctx.stackObject.controllerSeatId)) return undefined
    if (isSpellUncounterable(ctx, targetSpell)) return undefined
    const [countered] = stack.splice(idx, 1)
    recordLastKnownSpell(ctx.turnState, countered)
    const destination = countered.spellCopy === true
      ? 'ceases to exist'
      : moveResolvedSpellToGraveyard(ctx.seats, countered, false, false, ctx.turnState)
    const ev = {
      type: 'spell-countered',
      stackObjectId: countered.id,
      sourceCardId: countered.sourceCardId,
      seatId: countered.ownerSeatId,
      cardName: countered.cardSnapshot?.name,
      destination,
    }
    noteSpellCountered(ev, {
      controllerSeatId: countered.controllerSeatId ?? countered.ownerSeatId,
      counteredBySeatId: ctx.stackObject.controllerSeatId,
      cardSnapshot: countered.cardSnapshot,
    })
    ctx.events.push(ev)
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 12. Minamo's Meddling (#56): reveal target spell's controller's hand,
//     discard each card with the same name as a card spliced onto that spell
// ---------------------------------------------------------------------------
const p65bMinamosMeddling = defineOp({
  op: 'p65bMinamosMeddling',
  fields: {
    stackObjectId: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const id = step.stackObjectId
    const spell = (ctx.turnState.stack ?? []).find((s) => s.id === id)
      ?? (ctx.turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === id)?.stackObject
    if (!spell) return undefined
    const controller = ctx.seats.find((s) => s.id === spell.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const hand = [...(controller.handCards ?? [])]
    if (hand.length > 0) {
      notePublicReveals(ctx.turnState, hand.map((c) => ({ seatId: controller.id, cardId: c.id, name: c.name, typeLine: c.type_line ?? '' })))
    }
    const splicedNames = new Set()
    for (const inst of spell.instructions ?? []) {
      if (typeof inst?.splicedFrom === 'string' && inst.splicedFrom.length > 0) {
        splicedNames.add(inst.splicedFrom.toLowerCase())
      }
    }
    for (const name of spell.splicedCardNames ?? []) {
      if (typeof name === 'string' && name.length > 0) splicedNames.add(name.toLowerCase())
    }
    if (splicedNames.size === 0) return undefined
    const toDiscard = hand.filter((c) => splicedNames.has(String(c.name ?? '').toLowerCase()))
    for (const card of toDiscard) {
      if ((controller.handCards ?? []).some((c) => c.id === card.id)) {
        const res = discardFromHandForRules(ctx.seats, ctx.turnState, ctx.stackObject, controller, card.id, false, {}, ctx.events)
        if (res?.ok && Array.isArray(res.events)) ctx.events.push(...res.events)
      }
    }
    return undefined
  },
  describe: () => 'reveal countered spell controller\'s hand and discard cards matching spliced card names',
})

// ============================================================================
// 8. p65cExileSpellAndSuspend — Gandalf of the Secret Fire, Taigam, Rory Williams
// ============================================================================
const p65cExileSpellAndSuspend = defineOp({
  op: 'p65cExileSpellAndSuspend',
  fields: {
    mode: literal('markResolveSuspend', 'copyThenExileSuspend', 'exileSelfSuspend'),
    stackObjectId: optional(string({ maxLength: 64 })),
    timeCounters: integer({ min: 1, max: 20 }),
  },
  execute(ctx, step) {
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const targetId = step.mode === 'exileSelfSuspend'
      ? (step.stackObjectId ?? ctx.stackObject?.eventStackObjectId ?? ctx.stackObject?.sourceStackObjectId)
      : (step.stackObjectId ?? ctx.stackObject?.eventStackObjectId)
    const spell = stack.find((item) => item.id === targetId && item.kind === 'spell')
      ?? (step.mode === 'exileSelfSuspend'
        ? stack.find((item) => item.kind === 'spell' && item.sourceCardId === ctx.stackObject?.sourceCardId)
        : null)
    if (!spell) return undefined

    if (step.mode === 'markResolveSuspend') {
      if (spell.spellCopy === true || !spell.cardSnapshot) return undefined
      spell.exileAsResolves = { ...(spell.exileAsResolves ?? {}), suspendTimeCounters: step.timeCounters }
      return undefined
    }

    if (step.mode === 'copyThenExileSuspend') {
      copyStackObjectForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        sourceStackObjectSnapshot: structuredClone(spell),
        mayChooseNewTargets: true,
      }, ctx.events)
    }

    // Exile the spell from the stack with time counters & suspend
    const idx = stack.findIndex((item) => item.id === spell.id)
    if (idx < 0) return undefined
    stack.splice(idx, 1)
    if (spell.spellCopy === true || !spell.cardSnapshot) return undefined
    const ownerSeatId = spell.cardSnapshot.ownerSeatId ?? spell.ownerSeatId ?? spell.controllerSeatId
    const owner = ctx.seats.find((s) => s.id === ownerSeatId) ?? ctx.seats.find((s) => s.id === spell.controllerSeatId)
    if (!owner) return undefined
    owner.exileCards ??= []
    owner.exileCards.push(spell.cardSnapshot)
    owner.exileCount = owner.exileCards.length
    putTimeCountersOnExiledCard(spell.cardSnapshot, owner.id, step.timeCounters, { gainsSuspend: true })
    ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: spell.cardSnapshot.id, cardName: spell.cardSnapshot.name })
    ctx.events.push({ type: 'suspend-applied', cardId: spell.cardSnapshot.id, seatId: owner.id, timeCounters: spell.cardSnapshot.timeCounters })
    return undefined
  },
  describe: () => 'exile a spell with time counters and suspend',
})

// ---------------------------------------------------------------------------
// 29. Lightning Storm damage: deals 3 + chargeCounters on stack spell to any target
// ---------------------------------------------------------------------------
export const lightningStormDamage = defineOp({
  op: 'lightningStormDamage',
  fields: {},
  execute(ctx) {
    const amount = 3 + (Number.isSafeInteger(ctx.stackObject?.chargeCounters) ? ctx.stackObject.chargeCounters : 0)
    const firstTarget = ctx.stackObject?.targets?.[0]
    const rawCardId = ctx.stackObject?.targetCardId ?? ctx.legacyInstruction?.targetCardId ?? firstTarget?.cardId
    const targetCardId = typeof rawCardId === 'string' && rawCardId !== 'targetCard' ? rawCardId : undefined
    const rawSeatId = ctx.stackObject?.targetSeatId ?? ctx.legacyInstruction?.targetSeatId ?? firstTarget?.seatId
    const targetSeatId = Number.isSafeInteger(rawSeatId) ? rawSeatId : undefined
    if (typeof targetCardId === 'string') {
      return { branch: [{ op: 'dealDamage', targetCardId, amount }] }
    } else if (Number.isSafeInteger(targetSeatId)) {
      return { branch: [{ op: 'dealDamage', targetSeatId, amount }] }
    }
    return undefined
  },
  describe: () => 'deal 3 plus charge counters on Lightning Storm damage to its target',
})

// ---------------------------------------------------------------------------
// 24. Lightning Storm: add 2 charge counters to Lightning Storm on stack and
//     optionally change its target.
// ---------------------------------------------------------------------------
export const lightningStormRetarget = defineOp({
  op: 'lightningStormRetarget',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const stormId = ctx.stackObject?.sourceStackObjectId ?? ctx.stackObject?.sourceCardId
    const storm = (ctx.turnState?.stack ?? []).find((s) => s.kind === 'spell' && (s.id === stormId || s.sourceCardId === stormId || s.cardSnapshot?.id === stormId))
    if (!storm) return undefined
    if (!resume.state) {
      storm.chargeCounters = (Number.isSafeInteger(storm.chargeCounters) ? storm.chargeCounters : 0) + 2
      if (storm.cardSnapshot) storm.cardSnapshot.chargeCounters = storm.chargeCounters
      const options = [{ value: '__keep__', label: 'Keep current target' }]
      const stormController = storm.controllerSeatId
      const stormSource = storm.cardSnapshot ?? null
      for (const s of ctx.seats) {
        if (!s.isEliminated && isLegalTarget(ctx.seats, ctx.turnState, { seatId: s.id }, stormController, stormSource, 'spell')) {
          options.push({ value: `seat:${s.id}`, label: `Player ${s.id}` })
        }
        for (const p of s.battlefieldCards ?? []) {
          const chars = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
          if ((isCreature(p, chars) || /\b(?:Planeswalker|Battle)\b/i.test(chars.typeLine ?? p.type_line ?? ''))
            && isLegalTarget(ctx.seats, ctx.turnState, { cardId: p.id, requirePermanent: true, requireAnyDamageTarget: true }, stormController, stormSource, 'spell')) {
            options.push({ value: `card:${p.id}`, label: isFaceDownPermanent(p) ? 'Face-down creature' : (chars.name || p.name) })
          }
        }
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: ctx.stackObject.controllerSeatId,
          prompt: 'Lightning Storm: choose a new target, or keep the current target.',
          options,
        },
        state: { stormStackId: storm.id },
      }
    }
    const answer = resume.answer?.value
    if (typeof answer !== 'string' || answer === '__keep__') return undefined
    const liveStorm = (ctx.turnState?.stack ?? []).find((s) => s.id === resume.state.stormStackId)
    if (!liveStorm) return undefined
    if (answer.startsWith('card:')) {
      const newCardId = answer.slice(5)
      if (Array.isArray(liveStorm.targets) && liveStorm.targets.length > 0) {
        const old = liveStorm.targets[0]
        const { seatId: _s, ...rest } = old
        replaceTarget(ctx.seats, liveStorm, 0, { ...rest, cardId: newCardId })
      }
      liveStorm.targetCardId = newCardId
      delete liveStorm.targetSeatId
      for (const inst of liveStorm.instructions ?? []) {
        if (inst.targetCardId !== undefined || inst.targetSeatId !== undefined) {
          inst.targetCardId = newCardId
          delete inst.targetSeatId
        }
      }
    } else if (answer.startsWith('seat:')) {
      const newSeatId = Number(answer.slice(5))
      if (Array.isArray(liveStorm.targets) && liveStorm.targets.length > 0) {
        const old = liveStorm.targets[0]
        const { cardId: _c, ...rest } = old
        replaceTarget(ctx.seats, liveStorm, 0, { ...rest, seatId: newSeatId })
      }
      liveStorm.targetSeatId = newSeatId
      delete liveStorm.targetCardId
      for (const inst of liveStorm.instructions ?? []) {
        if (inst.targetCardId !== undefined || inst.targetSeatId !== undefined) {
          inst.targetSeatId = newSeatId
          delete inst.targetCardId
        }
      }
    }
    return undefined
  },
  describe: () => 'add two charge counters to Lightning Storm and optionally change its target',
})

const resolveMadnessTrigger = defineOp({
  op: 'resolveMadnessTrigger',
  fields: {
    cardId: string({ maxLength: 64 }),
    exileToken: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller || !Array.isArray(controller.exileCards)) return undefined
    const idx = controller.exileCards.findIndex((c) => c.id === step.cardId
      && c.madnessExiled === true
      && (!step.exileToken || c.madnessExileToken === step.exileToken))
    if (idx < 0) return undefined
    const [card] = controller.exileCards.splice(idx, 1)
    delete card.madnessExiled
    delete card.madnessExileToken
    controller.exileCount = controller.exileCards.length
    controller.pendingMadness = controller.pendingMadness
      ? { ...controller.pendingMadness, additionalCards: [...(controller.pendingMadness.additionalCards ?? []), card] }
      : { card }
    return undefined
  },
  describe: () => 'resolve madness triggered ability',
})

export const STACK_COUNTER_REDIRECT_OPS = [
  exchangeSpellAndCreatureControl,
  gainControlOfSpell,
  lightningStormDamage,
  lightningStormRetarget,
  p64aGrantStackSpellHaste,
  p64dChangeTargetToEnchanted,
  p65aCounterStackObjects,
  p65aEquinoxCounter,
  p65bMinamosMeddling,
  p65cExileSpellAndSuspend,
  p65eMindbreakExileSpells,
  redirectEntryToGraveyard,
  resolveMadnessTrigger,
  tickErtaiDelay,
]
