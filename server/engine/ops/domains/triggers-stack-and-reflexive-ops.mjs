// Comprehensive Rules domain effect operations: triggers-events.

import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { createCopyToken } from '../../../rules-permanents.mjs'
import { getRuntimeArray, sacrificePermanentForRules } from '../../../rules-state.mjs'
import { triggeredAbility } from '../../ability-builders.mjs'
import { normalizeTrigger } from '../../card-definition.mjs'
import { createDelayedTrigger, createReflexiveTrigger } from '../../delayed.mjs'
import { recordTemporaryTapManaAddition } from '../../domains/multiface-and-rooms.mjs'
import { recordEnergyPaidOrLost } from '../../domains/zone-and-target-rules.mjs'
import { OBJECT_FILTER } from '../../filters.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, liveSourceEntry, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { arrayOf, integer, json, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  defineAdaptedOp,
  getSourceLki,
  liveSeatsInTurnOrder,
  normalizeP64fAnswer,
  seatTotalMana,
} from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import { lookupCardAcrossZones } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

// ---------------------------------------------------------------------------
// 8. Boreal Outrider (#76): add entry +1/+1 counter to triggering creature spell on stack
// ---------------------------------------------------------------------------
export const addEntryCounterToEventSpell = defineOp({
  op: 'addEntryCounterToEventSpell',
  fields: {
    amount: optional(integer({ min: 1, max: 20 })),
  },
  execute(ctx, step) {
    const targetId = ctx.stackObject.eventStackObjectId
    const stackObj = (ctx.turnState.stack ?? []).find((item) => item.id === targetId && item.kind === 'spell')
    if (!stackObj) return undefined
    const add = step.amount ?? 1
    stackObj.entryPlusOneCounters = Math.min(999, (Number.isSafeInteger(stackObj.entryPlusOneCounters) ? stackObj.entryPlusOneCounters : 0) + add)
    return undefined
  },
  describe: () => 'add entry +1/+1 counter to spell on stack',
})

// Op: `addTapManaUntilEndOfTurn` — "Until end of turn, whenever you tap a <filter> for mana, add an additional <mana>."
export const addTapManaUntilEndOfTurn = defineOp({
  op: 'addTapManaUntilEndOfTurn',
  fields: {
    player: optional(PLAYER_REF),
    where: OBJECT_FILTER,
    color: optional(literal('white', 'blue', 'black', 'red', 'green', 'colorless')),
    colors: optional(arrayOf(literal('white', 'blue', 'black', 'red', 'green', 'colorless'), { min: 1, max: 6 })),
    amount: optional(integer({ min: 1, max: 5 })),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return undefined
    const mana = {
      ...(step.color ? { color: step.color } : {}),
      ...(step.colors ? { colors: [...step.colors] } : {}),
      amount: step.amount ?? 1,
    }
    recordTemporaryTapManaAddition(ctx.turnState, seat.id, step.where, mana)
    return undefined
  },
  describe: () => 'add triggered mana when tapping matching permanents this turn',
})

// #32 Grishnákh, Brash Instigator: store bound creature's current power on turnState for reflexive trigger target cap.
export const bindSourcePowerCap = defineOp({
  op: 'bindSourcePowerCap',
  fields: {
    objects: OBJECT_SET,
    key: string({ maxLength: 40 }),
  },
  execute(ctx, step) {
    const [entry] = resolveObjects(ctx, step.objects)
    const power = entry
      ? deriveCardCharacteristics(entry.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).power ?? 0
      : 0
    if (ctx.turnState && Object.isExtensible(ctx.turnState)) {
      ctx.turnState[Symbol.for('p63eBoundPowerCap')] = { key: step.key, power }
    }
    return undefined
  },
  describe: () => 'record power cap for reflexive trigger target',
})

// ---------------------------------------------------------------------------
// 25. Copy a triggered ability currently on the stack (Aboleth Spawn, Firebender Ascension)
// ---------------------------------------------------------------------------
export const copyTriggeredAbilityOnStack = defineOp({
  op: 'copyTriggeredAbilityOnStack',
  decides: true,
  fields: {
    stackObjectIdFrom: optional(BINDING_NAME),
  },
  execute(ctx, step, resume = {}) {
    const raw = step.stackObjectIdFrom ? ctx.bindings?.[step.stackObjectIdFrom] : null
    const entry = Array.isArray(raw) ? raw[0] : raw
    const targetId = entry?.stackObjectId ?? entry?.value ?? ctx.stackObject?.eventTriggeredStackObjectId
    const stack = ctx.turnState?.stack ?? []
    const original = stack.find((s) => s.id === targetId)
    if (!resume.state) {
      if (!original) return undefined
      const copy = structuredClone(original)
      copy.id = randomUUID()
      copy.controllerSeatId = ctx.stackObject.controllerSeatId
      copy.isAbilityCopy = true
      // Rewrite controller references in instructions if any
      for (const inst of copy.instructions ?? []) {
        if (inst.seatId === original.controllerSeatId) inst.seatId = ctx.stackObject.controllerSeatId
      }
      stack.push(copy)
      // If the copied ability has a single target, offer optional new target choice
      if (copy.targetCardId !== undefined || copy.targetSeatId !== undefined) {
        const options = [{ value: '__keep__', label: 'Keep current target' }]
        for (const s of ctx.seats) {
          if (!s.isEliminated && copy.targetSeatId !== undefined) {
            options.push({ value: `seat:${s.id}`, label: `Player ${s.id}` })
          }
          for (const p of s.battlefieldCards ?? []) {
            if (copy.targetCardId !== undefined || copy.targetSeatId !== undefined) {
              options.push({ value: `card:${p.id}`, label: p.name })
            }
          }
        }
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: ctx.stackObject.controllerSeatId,
            prompt: 'You may choose new targets for the copied ability.',
            options,
          },
          state: { copyId: copy.id },
        }
      }
      return undefined
    }
    const answer = resume.answer?.value
    if (typeof answer !== 'string' || answer === '__keep__') return undefined
    const copy = stack.find((s) => s.id === resume.state.copyId)
    if (!copy) return undefined
    if (answer.startsWith('card:')) {
      const newId = answer.slice(5)
      copy.targetCardId = newId
      delete copy.targetSeatId
      for (const inst of copy.instructions ?? []) {
        if (inst.targetCardId !== undefined || inst.targetSeatId !== undefined) {
          inst.targetCardId = newId
          delete inst.targetSeatId
        }
      }
    } else if (answer.startsWith('seat:')) {
      const newSeat = Number(answer.slice(5))
      copy.targetSeatId = newSeat
      delete copy.targetCardId
      for (const inst of copy.instructions ?? []) {
        if (inst.targetCardId !== undefined || inst.targetSeatId !== undefined) {
          inst.targetSeatId = newSeat
          delete inst.targetCardId
        }
      }
    }
    return undefined
  },
  describe: () => 'copy a triggered ability on the stack with optional new targets',
})

// ---------------------------------------------------------------------------
// 10. Grant a triggered ability to a permanent spell on the stack (CR 400.7a)
//     (Galea, Kindler of Hope; Thief of Existence)
// ---------------------------------------------------------------------------
export const grantStackSpellTrigger = defineOp({
  op: 'grantStackSpellTrigger',
  fields: {
    targetSpell: literal('source', 'binding'),
    binding: optional(BINDING_NAME),
    triggers: arrayOf(json({ maxLength: 8000 }), { min: 1, max: 4 }),
  },
  execute(ctx, step) {
    const stack = ctx.turnState?.stack ?? []
    let spellItem = null
    if (step.targetSpell === 'source') {
      spellItem = stack.find((item) => item.kind === 'spell' && item.sourceCardId === ctx.stackObject.sourceCardId)
    } else if (step.binding) {
      const raw = ctx.bindings?.[step.binding]
      const entry = Array.isArray(raw) ? raw[0] : raw
      const id = entry?.stackObjectId ?? entry?.cardId ?? entry?.value
      spellItem = stack.find((item) => item.kind === 'spell' && (item.id === id || item.sourceCardId === id || item.cardSnapshot?.id === id))
    }
    if (!spellItem) return undefined
    const compiled = step.triggers.filter((t) => t?.kind === 'triggered').flatMap((t) => triggeredAbility(t))
    if (compiled.length === 0) return undefined
    spellItem.p63dGrantedPermanentTriggers = [
      ...(spellItem.p63dGrantedPermanentTriggers ?? []),
      ...structuredClone(compiled),
    ]
    return undefined
  },
  describe: () => 'grant a triggered ability to a permanent spell on the stack',
})

// ---------------------------------------------------------------------------
// 11. Inferno of the Star Mounts: +1/+0 until EOT; when power becomes 20 this way,
//     queue reflexive trigger dealing 20 damage to any target.
// ---------------------------------------------------------------------------
export const infernoPumpCheck = defineOp({
  op: 'infernoPumpCheck',
  fields: {},
  execute(ctx) {
    const live = liveSourceEntry(ctx)
    if (!live) return undefined
    const before = deriveCardCharacteristics(live.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).power
    pushContinuous(ctx, {
      sourceCardId: live.card.id,
      targetCardId: live.card.id,
      duration: 'untilEndOfTurn',
      layer: 'powerToughnessModify',
      operation: { type: 'modifyPowerToughness', power: 1 },
    })
    const after = deriveCardCharacteristics(live.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).power
    if (Number(before) !== 20 && Number(after) === 20) {
      createReflexiveTrigger(ctx, {
        label: 'When Inferno of the Star Mounts\'s power becomes 20 this way, it deals 20 damage to any target.',
        targetKind: 'anyDamageTarget',
        targets: [{ cardId: 'targetCard', seatId: 'targetSeat', requirePermanent: true, requireAnyDamageTarget: true }],
        program: [{ op: 'dealDamage', amount: 20, targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' } }],
      })
    }
    return undefined
  },
  describe: () => 'pump +1/+0 until end of turn and trigger when power becomes 20',
})

// ============================================================================
// 7. Feather, the Redeemed (#38): Mark spell to exile on resolve + return at next end step
// ============================================================================
export const markSpellExileAndReturnAtEndStep = defineOp({
  op: 'markSpellExileAndReturnAtEndStep',
  fields: {
    stackObject: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const spellObj = (ctx.turnState.stack ?? []).find((item) => item.id === step.stackObject && item.kind === 'spell')
    if (!spellObj || spellObj.spellCopy === true) return undefined
    spellObj.exileAsResolves = true
    spellObj.featherReturnToHandSeatId = ctx.stackObject.controllerSeatId
    return undefined
  },
  describe: () => 'exile spell as it resolves and return it to hand at next end step',
})

// ---------------------------------------------------------------------------
// 18. Mythos of Illuna: create token copy of target permanent; if {R}{G} spent,
//     add ETB fight trigger ("if it's a creature, it fights up to one target creature you don't control").
// ---------------------------------------------------------------------------
export const mythosOfIllunaCopy = defineOp({
  op: 'mythosOfIllunaCopy',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    const [target] = resolveObjects(ctx, step.objects)
    if (!target) return undefined
    const spent = ctx.stackObject?.manaColorsSpent ?? ctx.stackObject?.spentManaColors ?? []
    const castSpent = ctx.stackObject?.castManaSpent ?? ctx.stackObject?.manaPaid ?? {}
    const spentRG = (Array.isArray(spent) && spent.includes('red') && spent.includes('green'))
      || ((castSpent.red ?? 0) > 0 && (castSpent.green ?? 0) > 0)
    const eventsBefore = ctx.events.length
    createCopyToken(ctx.seats, ctx.turnState, ctx.stackObject, target.card.id, 'any', false, 0, ctx.events, 'any')
    if (spentRG) {
      const fightTarget = [{ cardId: 'targetCard', requireCreature: true, requireOpponentControlled: true, minTargets: 0, maxTargets: 1 }]
      const fightTrigger = triggeredAbility({
        kind: 'triggered',
        trigger: 'selfEnters',
        condition: { objects: { source: true }, match: { types: ['Creature'] } },
        targets: fightTarget,
        effect: [{
          type: 'effectProgram',
          label: 'When this token enters, if it\'s a creature, it fights up to one target creature you don\'t control.',
          targets: fightTarget,
          targetCardId: 'targetCard',
          program: [{
            do: 'if',
            condition: { objects: { source: true }, match: { types: ['Creature'] } },
            then: [{
              do: 'if',
              condition: { objects: { card: { slot: 'targetCardId' } }, match: { types: ['Creature'] } },
              then: [{ op: 'fight', first: { source: true }, second: { card: { slot: 'targetCardId' } } }],
            }],
          }],
        }],
      })
      for (const ev of ctx.events.slice(eventsBefore)) {
        if (ev.type !== 'token-created' || typeof ev.cardId !== 'string') continue
        const created = findBattlefieldCard(ctx.seats, ev.cardId)?.card
        if (created) {
          created.copiedTriggeredAbilities = [...(created.copiedTriggeredAbilities ?? []), ...fightTrigger.map((t) => normalizeTrigger(structuredClone(t)))]
        }
      }
    }
    return undefined
  },
  describe: () => 'create token copy of target permanent, adding ETB fight trigger if {R}{G} was spent',
})

// ---------------------------------------------------------------------------
// 9. Love on the Battlefield (#26): Combat-scoped delayed trigger on bound attackers.
// ---------------------------------------------------------------------------
const p64aLoveOnTheBattlefieldCombatTrigger = defineOp({
  op: 'p64aLoveOnTheBattlefieldCombatTrigger',
  fields: {
    attackers: BINDING_NAME,
  },
  execute(ctx, step) {
    const list = Array.isArray(ctx.bindings?.[step.attackers]) ? ctx.bindings[step.attackers] : []
    for (const entry of list) {
      if (typeof entry?.cardId !== 'string') continue
      const live = findBattlefieldCard(ctx.seats, entry.cardId)
      const exits = Number.isSafeInteger(entry.exits) ? entry.exits : (live?.card?.battlefieldExits ?? 0)
      createDelayedTrigger(ctx, {
        label: 'Love on the Battlefield: put a +1/+1 counter on that creature.',
        expires: 'endOfCombat',
        repeat: 'thisTurn',
        when: {
          events: ['damage-dealt'],
          combat: true,
          toPlayer: true,
          sourceCard: { cardId: entry.cardId },
        },
        program: [
          { op: 'addCounters', objects: { card: entry.cardId }, counterType: '+1/+1', amount: 1 },
        ],
      })
    }
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 1. Blaster Hulk (#2): Get {E}{E}, then may pay {E}x8; when you do, reflexive
//    trigger deals 8 damage divided among up to 8 targets.
// ---------------------------------------------------------------------------
const p64eBlasterHulkAttack = defineOp({
  op: 'p64eBlasterHulkAttack',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (!resume?.state) {
      controller.energyCounters = Math.min(999, (controller.energyCounters ?? 0) + 2)
      ctx.events.push({ type: 'counter-added', seatId: controller.id, counterType: 'energy', amount: 2 })
      if ((controller.energyCounters ?? 0) < 8) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'Blaster Hulk: pay eight {E} to deal 8 damage divided as you choose among up to eight targets?',
          options: [
            { value: 'pay', label: 'Pay {E}{E}{E}{E}{E}{E}{E}{E}' },
            { value: 'decline', label: 'Decline' },
          ],
        },
        state: { asked: true },
      }
    }
    const chosen = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
    if (chosen !== 'pay' || (controller.energyCounters ?? 0) < 8) return undefined
    controller.energyCounters -= 8
    recordEnergyPaidOrLost(ctx.turnState, controller.id, 8)
    createReflexiveTrigger(ctx, {
      label: 'Blaster Hulk deals 8 damage divided as you choose among up to eight targets.',
      program: [{ op: 'p64eBlasterHulkReflexiveDamage' }],
    })
    return undefined
  },
  describe: () => 'Blaster Hulk attack trigger',
})

// ---------------------------------------------------------------------------
// 21. Hawkeye, Master Marksman (#43): May pay {1} up to three times; when you
//     do, choose up to that many modes (Net / Explosive / Boomerang).
// ---------------------------------------------------------------------------
const p64eHawkeyeTrickArrows = defineOp({
  op: 'p64eHawkeyeTrickArrows',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const phase = resume?.state?.phase ?? 'payCount'
    if (phase === 'payCount') {
      const maxPay = Math.min(3, seatTotalMana(controller))
      if (maxPay <= 0) return undefined
      const options = Array.from({ length: maxPay + 1 }, (_, n) => ({
        value: String(n),
        label: n === 0 ? 'Pay nothing' : `Pay {${n}}`,
      }))
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'Hawkeye (Trick Arrows): pay {1} up to three times?',
          options,
        },
        state: { phase: 'chooseModes' },
      }
    }
    if (phase === 'chooseModes') {
      const paidCount = Number.parseInt(resume.answer?.value ?? resume.answer?.selectedValues?.[0] ?? '0', 10)
      if (!Number.isSafeInteger(paidCount) || paidCount <= 0) return undefined
      const pay = getManaPayment(controller, { generic: paidCount })
      if (!pay) return undefined
      spendManaPayment(controller, pay)
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: `Trick Arrows: choose up to ${paidCount} mode(s).`,
          min: 0,
          max: paidCount,
          options: [
            { id: 'net', name: "Net — Target creature can't block this turn.", seatId: controller.id },
            { id: 'explosive', name: 'Explosive — Hawkeye deals 2 damage to target player.', seatId: controller.id },
            { id: 'boomerang', name: 'Boomerang — Discard a card, then draw a card.', seatId: controller.id },
          ],
        },
        state: { phase: 'queueReflexive', paidCount },
      }
    }
    const modes = (resume.answer?.cardIds ?? resume.answer?.selectedValues ?? []).filter((m) => ['net', 'explosive', 'boomerang'].includes(m))
    if (modes.length === 0) return undefined
    createReflexiveTrigger(ctx, {
      label: `Trick Arrows (${modes.join(', ')})`,
      program: [{ op: 'p64eHawkeyeResolveModes', modes }],
    })
    return undefined
  },
  describe: () => 'Hawkeye pay {1} up to 3 times and reflexive modal trigger',
})

// ---------------------------------------------------------------------------
// 30. Bloodthirsty Adversary (#1): pay {2}{R} any number of times, reflexive counters + exile/copy/free-cast
// ---------------------------------------------------------------------------
const p64fBloodthirstyAdversaryPay = defineAdaptedOp({
  op: 'p64fBloodthirstyAdversaryPay',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const state = resume.state ? { ...resume.state } : { paidCount: 0, done: false }

    if (resume.stage === 'payChoice') {
      if (resume.answer?.choice === true || resume.answer?.value === 'yes') {
        const pay = getManaPayment(controller, { generic: 2, red: 1 }, ctx.seats, ctx.turnState)
        if (pay) {
          spendManaPayment(controller, pay, ctx.events, ctx.seats, ctx.turnState)
          state.paidCount += 1
        } else {
          state.done = true
        }
      } else {
        state.done = true
      }
    }

    if (!state.done) {
      const canPay = getManaPayment(controller, { generic: 2, red: 1 }, ctx.seats, ctx.turnState)
      if (canPay) {
        return {
          suspend: {
            stage: 'payChoice',
            state,
            decision: {
              kind: 'may',
              chooserSeatId: controller.id,
              prompt: `Bloodthirsty Adversary: pay {2}{R} (paid ${state.paidCount} time${state.paidCount === 1 ? '' : 's'} so far)?`,
              yesLabel: 'Pay {2}{R}',
              noLabel: 'Stop paying',
            },
          },
        }
      }
    }

    if (state.paidCount >= 1) {
      const k = state.paidCount
      const targets = [{
        cardId: 'targetCard',
        zone: 'graveyard',
        requireController: true,
        minTargets: 0,
        maxTargets: k,
        where: { anyTypes: ['Instant', 'Sorcery'], manaValue: { lte: 3 } },
      }]
      createReflexiveTrigger(ctx, {
        label: `Put ${k} +1/+1 counters on Bloodthirsty Adversary, then exile up to ${k} target instant/sorcery cards (MV <= 3) from graveyard, copy them, and may cast copies free.`,
        targetKind: 'graveyardCard',
        targets,
        targetCardIds: 'targetCards',
        program: [
          { op: 'p64fBloodthirstyAdversaryResolve', count: k, targetIds: { slot: 'targetCardIds' }, bind: 'adversaryCopies' },
          {
            do: 'if',
            condition: { bound: 'adversaryCopies' },
            then: [
              {
                do: 'offerCast',
                chooser: 'you',
                cardsFrom: 'adversaryCopies',
                cast: { free: true, copy: true },
                repeat: true,
                bind: 'adversaryCasted',
                prompt: 'Bloodthirsty Adversary: you may cast any number of the copies without paying their mana costs.',
              },
            ],
          },
        ],
      })
    }
    return undefined
  },
  describe: () => 'Bloodthirsty Adversary repeatable {2}{R} payment and reflexive trigger',
})

// ---------------------------------------------------------------------------
// 52. Nihiloor (#67): for each opponent tap up to 1 untapped creature, reflexive steal <= tapped power
// ---------------------------------------------------------------------------
const p64fNihiloorEtb = defineAdaptedOp({
  op: 'p64fNihiloorEtb',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const opps = liveSeatsInTurnOrder(ctx.seats, ctx.turnState, controller.id).filter((s) => s.id !== controller.id)
    const state = resume.state ? { ...resume.state } : { oppIds: opps.map((s) => s.id), idx: 0 }

    if (resume.stage === 'tapped') {
      const oppId = state.oppIds[state.idx]
      const pickedId = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds[0] : null
      const found = pickedId ? findBattlefieldCard(ctx.seats, pickedId) : null
      if (found && found.seat.id === controller.id && found.card.rotation !== 90) {
        found.card.rotation = 90
        ctx.events.push({ type: 'permanent-became-tapped', cardId: found.card.id, seatId: controller.id })
        const tappedChars = deriveCardCharacteristics(found.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        const maxPower = Number.isSafeInteger(tappedChars.power) ? tappedChars.power : 0
        ctx.bindings.nihiloorOpp = { seatId: oppId }
        const targets = [{
          cardId: 'targetCard',
          requireCreature: true,
          requireControllerSeatId: 'nihiloorOpp',
          where: { power: { lte: maxPower } },
        }]
        createReflexiveTrigger(ctx, {
          label: `Nihiloor: gain control of target creature with power ${maxPower} or less for as long as you control Nihiloor.`,
          targetKind: 'permanent',
          targets,
          targetCardId: 'targetCard',
          program: [{ op: 'gainControlWhileSource', objects: { card: { slot: 'targetCardId' } } }],
        })
      }
      state.idx += 1
    }

    while (state.idx < state.oppIds.length) {
      const oppId = state.oppIds[state.idx]
      const untapped = (controller.battlefieldCards ?? []).filter((c) =>
        c.rotation !== 90 && isCreature(c, deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
      if (untapped.length === 0) break
      const opp = ctx.seats.find((s) => s.id === oppId)
      return {
        suspend: {
          stage: 'tapped',
          state,
          decision: {
            kind: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: `Nihiloor: tap up to one untapped creature you control for ${opp?.playerName ?? `Player ${oppId}`}.`,
            min: 0,
            max: 1,
            cardIds: untapped.map((c) => c.id),
          },
        },
      }
    }
    return undefined
  },
  describe: () => 'Nihiloor per-opponent tap creature and queue reflexive control trigger',
})

const p64fSearchTheCityTrigger = defineAdaptedOp({
  op: 'p64fSearchTheCityTrigger',
  decides: true,
  fields: {
    playedName: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const srcFound = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!controller) return undefined
    const srcId = ctx.stackObject.sourceCardId
    const srcExits = srcFound?.card?.battlefieldExits ?? getSourceLki(ctx)?.card?.battlefieldExits ?? 0
    const nameStr = String(ctx.bindings?.[step.playedName]?.value ?? '').toLocaleLowerCase('en')

    const findLinked = () => ctx.seats.flatMap((s) => (s.exileCards ?? []).map((c) => ({ seat: s, card: c })))
      .filter(({ card }) => card.exiledWithCardId === srcId
        && (card.exiledWithCardExits === undefined || card.exiledWithCardExits === srcExits))

    const matching = nameStr
      ? findLinked().filter(({ card }) => String(card.name ?? '').toLocaleLowerCase('en') === nameStr)
      : []

    if (matching.length > 0 && resume.stage !== 'decided') {
      return {
        suspend: {
          stage: 'decided',
          decision: {
            kind: 'may',
            chooserSeatId: controller.id,
            prompt: `Search the City: put one exiled card named ${matching[0].card.name} into its owner's hand?`,
            yesLabel: 'Put into hand',
            noLabel: 'Decline',
          },
        },
      }
    }

    if (matching.length > 0 && (resume.answer?.choice === true || resume.answer?.value === 'yes')) {
      const { seat: exSeat, card: moved } = matching[0]
      const idx = (exSeat.exileCards ?? []).findIndex((c) => c.id === moved.id)
      if (idx !== -1) {
        exSeat.exileCards.splice(idx, 1)
        delete moved.exiledWithCardId
        delete moved.exiledWithCardExits
        const owner = ctx.seats.find((s) => s.id === (moved.ownerSeatId ?? exSeat.id)) ?? exSeat
        owner.handCards ??= []
        owner.handCards.push(moved)
        owner.handCount = owner.handCards.length
      }
    }

    // Then if there are no cards exiled with this enchantment, sacrifice it. If you do, take an extra turn.
    if (findLinked().length === 0 && srcFound) {
      const sacrificed = sacrificePermanentForRules(ctx.seats, ctx.turnState, srcFound.card.id)
      if (sacrificed) {
        if (sacrificed.event) ctx.events.push(sacrificed.event)
        getRuntimeArray(ctx.turnState, 'extraTurnSeatIds').push(controller.id)
        ctx.events.push({ type: 'extra-turn-scheduled', seatId: controller.id })
      }
    }
    return undefined
  },
  describe: () => 'Search the City optional take exiled match into hand, then sacrifice for extra turn if empty',
})

// ---------------------------------------------------------------------------
// 21. Strax, Sontaran Nurse (#37): choose player at random, reflexive fight another creature they control
// ---------------------------------------------------------------------------
const p64fStraxRandomPlayerFight = defineAdaptedOp({
  op: 'p64fStraxRandomPlayerFight',
  fields: {},
  execute(ctx) {
    const live = (ctx.seats ?? []).filter((s) => s && !s.isEliminated && s.resumeToken)
    if (live.length === 0) return undefined
    const chosen = live[randomInt(live.length)]
    ctx.events.push({
      type: 'random-player-chosen',
      seatId: ctx.stackObject.controllerSeatId,
      chosenSeatId: chosen.id,
      cardId: ctx.stackObject.sourceCardId,
    })
    const targets = [{
      cardId: 'targetCard',
      requireCreature: true,
      requireControllerSeatId: chosen.id,
      ...(typeof ctx.stackObject.sourceCardId === 'string' ? { requireNotCardId: ctx.stackObject.sourceCardId } : {}),
    }]
    createReflexiveTrigger(ctx, {
      label: `${ctx.stackObject.cardSnapshot?.name ?? 'Strax'} fights another target creature controlled by ${chosen.playerName ?? `Player ${chosen.id}`}`,
      targets,
      targetCardId: 'targetCard',
      program: [
        { op: 'fight', first: { source: true }, second: { card: { slot: 'targetCardId' } } },
      ],
    })
    return undefined
  },
  describe: () => 'choose a player at random and queue reflexive fight trigger',
})

export const TRIGGERS_STACK_AND_REFLEXIVE_OPS = [
  addEntryCounterToEventSpell,
  addTapManaUntilEndOfTurn,
  bindSourcePowerCap,
  copyTriggeredAbilityOnStack,
  grantStackSpellTrigger,
  infernoPumpCheck,
  markSpellExileAndReturnAtEndStep,
  mythosOfIllunaCopy,
  p64aLoveOnTheBattlefieldCombatTrigger,
  p64eBlasterHulkAttack,
  p64eHawkeyeTrickArrows,
  p64fBloodthirstyAdversaryPay,
  p64fNihiloorEtb,
  p64fSearchTheCityTrigger,
  p64fStraxRandomPlayerFight,
]
