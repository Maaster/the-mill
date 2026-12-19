// Comprehensive Rules domain effect operations: counters.

import { restoreSpellFaceCard } from '../../../faces/spell-faces.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasCreatureSubtype } from '../../../rules-characteristics.mjs'
import { attachEquipmentToTarget } from '../../../rules-permanents.mjs'
import {
  adjustPermanentCounterForRules,
  canSacrificePermanentForRules,
  getRuntimeArray,
  recordLastKnownSpell,
  sacrificePermanentForRules,
} from '../../../rules-state.mjs'
import { replacedCounterAmount } from '../../../rules-state/counter-replacements.mjs'
import { adjustPermanentCounter, getCounterAmount, getPermanentCounterTypes } from '../../../rules-state/rules-counters.mjs'
import { destroyForRules } from '../../../rules-state/rules-destruction.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { triggeredAbility } from '../../ability-builders.mjs'
import { wasBlockedByThisTurn } from '../../domains/choices-and-players.mjs'
import { linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { runResumableDrawBatch } from '../../resumable-events.mjs'
import { arrayOf, boolean, integer, json, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { changeExiledCardTimeCounters } from '../time-counters.mjs'
import {
  adaptP64fDecision,
  apnapSeats,
  defineAdaptedOp,
  normalizeP64fAnswer,
  pickedIds,
  readBoundString,
  readFirstCardId,
} from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import { lookupCardAcrossZones } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function counterKindsOnTarget(found) {
  if (!found) return []
  if (found.zone === 'battlefield') {
    return getPermanentCounterTypes(found.card).filter((t) => getCounterAmount(found.card, t) > 0)
  }
  const kinds = []
  if (Number.isSafeInteger(found.card.timeCounters) && found.card.timeCounters > 0) kinds.push('time')
  for (const [k, v] of Object.entries(found.card.counters ?? {})) {
    if (Number.isSafeInteger(v) && v > 0 && !kinds.includes(k)) kinds.push(k)
  }
  return kinds
}

// ---------------------------------------------------------------------------
// 9. Clockspinning (#20) & Jhoira's Timebug (#21): choose counter on permanent or suspended card and add/remove 1
// ---------------------------------------------------------------------------
function findPermanentOrSuspended(seats, cardId) {
  if (typeof cardId !== 'string') return null
  const perm = findBattlefieldCard(seats, cardId)
  if (perm) return { zone: 'battlefield', card: perm.card, seat: perm.seat }
  for (const seat of seats ?? []) {
    const exiled = (seat.exileCards ?? []).find((c) => c.id === cardId && (c.suspendInExile === true || c.isSuspended === true))
    if (exiled) return { zone: 'exile', card: exiled, seat }
  }
  return null
}

// ---------------------------------------------------------------------------
// 30. Rex, Cyber-Hound: put a counter on an exiled card (by id or binding)
// ---------------------------------------------------------------------------
export const addCounterToExiled = defineOp({
  op: 'addCounterToExiled',
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    counterType: string({ maxLength: 32 }),
    amount: integer({ min: 1, max: 20 }),
  },
  execute(ctx, step) {
    const cardId = typeof step.card === 'string' ? step.card : (step.cardFrom ? readFirstCardId(ctx, step.cardFrom) : null)
    if (!cardId) return undefined
    for (const s of ctx.seats) {
      const card = (s.exileCards ?? []).find((c) => c.id === cardId)
      if (card) {
        adjustPermanentCounter(card, step.counterType, step.amount)
        ctx.events.push({ type: 'counter-added', cardId: card.id, seatId: s.id, counterType: step.counterType, amount: step.amount })
        break
      }
    }
    return undefined
  },
  describe: () => 'put counter(s) on an exiled card',
})

// Frankenstein's Monster: add 1 entry counter of the bound counter type ('+2/+0', '+1/+1', '+0/+2').
export const addEntryCounterChoice = defineOp({
  op: 'addEntryCounterChoice',
  fields: {
    counterTypeFrom: BINDING_NAME,
    card: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const counterType = readBoundString(ctx, step.counterTypeFrom)
    if (!counterType) return undefined
    if (step.card) {
      const found = findBattlefieldCard(ctx.seats, step.card)
      if (found) adjustPermanentCounter(found.card, counterType, 1)
      return undefined
    }
    if (ctx.stackObject) {
      ctx.stackObject.selfCastEntryCounters ??= []
      ctx.stackObject.selfCastEntryCounters.push({ counterType, amount: 1 })
    }
    return undefined
  },
  describe: () => 'enter with chosen counter',
})

// ---------------------------------------------------------------------------
// 21. addOneOfEachCounterKindPut (Aragorn, Company Leader)
// ---------------------------------------------------------------------------
export const addOneOfEachCounterKindPut = defineOp({
  op: 'addOneOfEachCounterKindPut',
  fields: {
    objects: OBJECT_SET,
    kindsFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const raw = ctx.bindings?.[step.kindsFrom]
    const list = Array.isArray(raw) ? raw : []
    const kinds = [...new Set(list.map((e) => (typeof e === 'string' ? e : e?.value ?? e?.counterType ?? e?.type)).filter((k) => typeof k === 'string' && k.length > 0))]
    if (kinds.length === 0) return undefined
    const putter = ctx.stackObject?.controllerSeatId
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      for (const counterType of kinds) {
        const placed = replacedCounterAmount(ctx.seats, ctx.turnState, seat, card, counterType, 1, { putterSeatId: putter }).amount
        if (placed > 0) {
          const added = adjustPermanentCounter(card, counterType, placed)
          if (added > 0) {
            ctx.events.push({ type: 'counter-added', cardId: card.id, seatId: seat.id, counterType, amount: added })
          }
        }
      }
    }
    return undefined
  },
  describe: () => 'put one counter of each kind that was put on the source onto target permanent',
})

// ---------------------------------------------------------------------------
// 1. Alaundo the Seer: exile from hand with MV time counters, grant cast
//    trigger on last time counter removed, remove a time counter from each
//    other card you own in exile.
// ---------------------------------------------------------------------------
export const alaundoExileAndTick = defineOp({
  op: 'alaundoExileAndTick',
  fields: {
    cardFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const cardId = readFirstCardId(ctx, step.cardFrom)
    let newlyExiledId = null
    if (cardId) {
      const inHand = (controller.handCards ?? []).find((c) => c.id === cardId)
      if (inHand) {
        const ownerSeatId = inHand.ownerSeatId ?? controller.id
        const moved = moveCardToExile(ctx.seats, {
          id: inHand.id,
          sourceZone: 'hand',
          sourceSeatId: controller.id,
          targetSeatId: ownerSeatId,
        })
        if (moved.ok) {
          newlyExiledId = inHand.id
          const mv = Number.isSafeInteger(inHand.cmc) && inHand.cmc > 0 ? Math.min(999, inHand.cmc) : 0
          if (mv > 0) {
            inHand.timeCounters = (Number.isSafeInteger(inHand.timeCounters) ? inHand.timeCounters : 0) + mv
            ctx.events.push({
              type: 'counter-added',
              cardId: inHand.id,
              seatId: ownerSeatId,
              counterType: 'time',
              amount: mv,
              inExile: true,
            })
          }
          // Grant: "When the last time counter is removed from this card, if it's exiled,
          // you may cast it without paying its mana cost. If you cast a creature spell this way,
          // it gains haste until end of turn."
          inHand.alaundoCastTriggerControllerSeatId = controller.id
          ctx.events.push({
            type: 'card-exiled',
            seatId: ownerSeatId,
            cardId: inHand.id,
            cardName: inHand.name,
          })
        }
      }
    }
    // Remove a time counter from each OTHER card you own in exile.
    for (const seat of ctx.seats) {
      for (const card of seat.exileCards ?? []) {
        if (card.id === newlyExiledId) continue
        if ((card.ownerSeatId ?? seat.id) !== controller.id) continue
        const current = Number.isSafeInteger(card.timeCounters) ? card.timeCounters : 0
        if (current <= 0) continue
        card.timeCounters = current - 1
        ctx.events.push({
          type: 'counter-removed',
          cardId: card.id,
          seatId: controller.id,
          counterType: 'time',
          amount: 1,
          remaining: card.timeCounters,
          inExile: true,
          removedBySeatId: controller.id,
        })
        if (card.timeCounters === 0) {
          if (card.suspendInExile === true) {
            card.suspendReadyToCast = true
            ctx.events.push({
              type: 'suspend-last-counter-removed',
              cardId: card.id,
              seatId: card.suspendControllerSeatId ?? controller.id,
              name: card.name,
              typeLine: card.type_line,
              scryfallUri: card.scryfall_uri,
              keywords: card.keywords ?? [],
              timeCounters: 0,
              suspendInExile: true,
              suspendControllerSeatId: card.suspendControllerSeatId ?? controller.id,
            })
          }
          if (Number.isSafeInteger(card.alaundoCastTriggerControllerSeatId)) {
            card.alaundoReadyToCast = true
            ctx.events.push({
              type: 'alaundo-last-counter-removed',
              cardId: card.id,
              seatId: card.alaundoCastTriggerControllerSeatId,
              name: card.name,
              typeLine: card.type_line,
              scryfallUri: card.scryfall_uri,
              keywords: card.keywords ?? [],
            })
          }
        }
      }
    }
    return undefined
  },
  describe: () => 'exile a card from hand with time counters and remove a time counter from each other exiled card you own',
})

// ============================================================================
// 20. Close Encounter (#40): Deal damage equal to power of chosen creature / warped card
// ============================================================================
export const closeEncounterDamage = defineOp({
  op: 'closeEncounterDamage',
  fields: {
    targetCardId: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const power = Math.max(0, Number.isSafeInteger(ctx.stackObject.chosenAdditionalCostPower) ? ctx.stackObject.chosenAdditionalCostPower : 0)
    if (power <= 0) return undefined
    return { branch: [{ op: 'dealDamage', targetCardId: step.targetCardId, amount: power }] }
  },
  describe: () => 'deal damage equal to the power of the chosen creature or warped card',
})

// ---------------------------------------------------------------------------
// 7. exileSpellWithDelayCounters (Ertai's Meddling)
// ---------------------------------------------------------------------------
export const exileSpellWithDelayCounters = defineOp({
  op: 'exileSpellWithDelayCounters',
  fields: {
    stackObject: string({ maxLength: 64 }),
    amount: QUANTITY,
  },
  execute(ctx, step) {
    const amount = evaluateQuantity(ctx, step.amount)
    if (!Number.isSafeInteger(amount) || amount <= 0) return undefined
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const idx = stack.findIndex((item) => item.id === step.stackObject && item.kind === 'spell')
    if (idx < 0) return undefined
    const [spell] = stack.splice(idx, 1)
    recordLastKnownSpell(ctx.turnState, spell)
    if (spell.spellCopy === true) {
      ctx.events.push({ type: 'card-exiled', seatId: spell.ownerSeatId, copy: true, sourceCardId: ctx.stackObject.sourceCardId })
      return undefined
    }
    const owner = ctx.seats.find((s) => s.id === spell.ownerSeatId)
    if (!owner || !spell.cardSnapshot) return undefined
    const exiled = restoreSpellFaceCard(structuredClone(spell.cardSnapshot))
    adjustPermanentCounter(exiled, 'delay', amount)
    exiled.ertaisMeddlingDelay = {
      controllerSeatId: spell.controllerSeatId ?? spell.ownerSeatId,
      ownerSeatId: spell.ownerSeatId,
      originalSpell: {
        label: spell.label,
        permanentType: spell.permanentType,
        xValue: spell.xValue,
        modeIndices: Array.isArray(spell.modeIndices) ? [...spell.modeIndices] : undefined,
        targets: Array.isArray(spell.targets) ? structuredClone(spell.targets) : [],
        instructions: Array.isArray(spell.instructions) ? structuredClone(spell.instructions) : [],
      },
    }
    owner.exileCards ??= []
    owner.exileCards.push(exiled)
    owner.exileCount = owner.exileCards.length
    // Schedule repeating upkeep delayed trigger for the spell's controller.
    const delayedList = getRuntimeArray(ctx.turnState, 'delayedTriggers')
    const controllerSeatId = spell.controllerSeatId ?? spell.ownerSeatId
    delayedList.push({
      id: randomUUID(),
      controllerSeatId,
      sourceCardId: exiled.id,
      sourceName: exiled.name ?? "Ertai's Meddling",
      label: `At the beginning of your upkeep, remove a delay counter from ${exiled.name ?? 'the exiled card'}.`,
      when: { events: ['turn-upkeep-begins'], seatId: controllerSeatId },
      createdTurnNumber: ctx.turnState.turnNumber,
      program: [{ op: 'tickErtaiDelay', cardId: exiled.id }],
      bindings: {},
    })
    ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: exiled.id, sourceCardId: ctx.stackObject.sourceCardId })
    return undefined
  },
  describe: () => 'exile target spell with delay counters',
})

// ---------------------------------------------------------------------------
// 3. grantCumulativeUpkeep (Balduvian Shaman)
// ---------------------------------------------------------------------------
export const grantCumulativeUpkeep = defineOp({
  op: 'grantCumulativeUpkeep',
  fields: {
    objects: OBJECT_SET,
    cost: json({ maxLength: 200 }),
  },
  execute(ctx, step) {
    for (const { card } of resolveObjects(ctx, step.objects)) {
      card.keywordCosts = { ...(card.keywordCosts ?? {}), 'Cumulative upkeep': structuredClone(step.cost) }
      pushContinuous(ctx, {
        targetCardId: card.id,
        sourceCardId: ctx.stackObject.sourceCardId,
        controllerSeatId: ctx.stackObject.controllerSeatId,
        duration: 'permanent',
        layer: 'ability',
        operation: { type: 'addKeywords', keywords: ['Cumulative upkeep'] },
      })
    }
    return undefined
  },
  describe: () => 'grant cumulative upkeep to a permanent',
})

export const modifyCounterOnPermanentOrSuspended = defineOp({
  op: 'modifyCounterOnPermanentOrSuspended',
  decides: true,
  fields: {
    card: string({ maxLength: 64 }),
    onlyCounterType: optional(string({ maxLength: 40 })),
    optional: optional(boolean()),
  },
  execute(ctx, step, resume = {}) {
    const found = findPermanentOrSuspended(ctx.seats, step.card)
    if (!found) return undefined
    const kinds = counterKindsOnTarget(found).filter((k) => !step.onlyCounterType || k === step.onlyCounterType)
    if (kinds.length === 0) return undefined

    const state = resume.state?.modCounter ?? { phase: kinds.length === 1 ? 'action' : 'kind', kind: kinds.length === 1 ? kinds[0] : null }
    if (resume.state) {
      if (state.phase === 'kind') {
        const chosen = resume.answer?.value
        if (!kinds.includes(chosen)) return undefined
        state.kind = chosen
        state.phase = 'action'
      } else {
        const action = resume.answer?.value
        if (action !== 'add' && action !== 'remove') return undefined
        const kind = state.kind
        if (found.zone === 'exile' && kind === 'time') {
          changeExiledCardTimeCounters(ctx, found.card, found.card.ownerSeatId ?? found.seat.id, action, 1)
        } else if (found.zone === 'exile') {
          found.card.counters ??= {}
          const cur = Number.isSafeInteger(found.card.counters[kind]) ? found.card.counters[kind] : 0
          const next = Math.max(0, cur + (action === 'add' ? 1 : -1))
          found.card.counters[kind] = next
          ctx.events.push({ type: action === 'add' ? 'counter-added' : 'counter-removed', cardId: found.card.id, seatId: found.seat.id, counterType: kind, amount: 1, inExile: true })
        } else {
          adjustPermanentCounter(found.card, kind, action === 'add' ? 1 : -1)
          ctx.events.push({ type: action === 'add' ? 'counter-added' : 'counter-removed', cardId: found.card.id, seatId: found.seat.id, counterType: kind, amount: 1 })
        }
        return undefined
      }
    }

    if (state.phase === 'kind') {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: ctx.stackObject.controllerSeatId,
          prompt: 'Choose a kind of counter on that permanent or suspended card.',
          options: kinds.map((k) => ({ value: k, label: `${k} counter` })),
        },
        state: { modCounter: state },
      }
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: ctx.stackObject.controllerSeatId,
        prompt: `Add or remove a ${state.kind} counter?`,
        options: [
          { value: 'remove', label: `Remove a ${state.kind} counter` },
          { value: 'add', label: `Put another ${state.kind} counter on it` },
          ...(step.optional === true ? [{ value: 'decline', label: 'Do nothing' }] : []),
        ],
      },
      state: { modCounter: state },
    }
  },
  describe: () => 'add or remove a counter on a permanent or suspended card',
})

// #25 Shivan Sand-Mage, #26 Timecrafting, #34 Fury Charm:
// Add or remove `amount` time counters on a permanent on the battlefield OR a suspended card in exile.
export const modifyTimeCountersOnPermanentOrSuspended = defineOp({
  op: 'modifyTimeCountersOnPermanentOrSuspended',
  fields: {
    card: string({ maxLength: 64 }),
    mode: literal('add', 'remove'),
    amount: QUANTITY,
  },
  execute(ctx, step) {
    const n = Math.max(0, Math.min(999, evaluateQuantity(ctx, step.amount)))
    if (n === 0) return undefined
    const bf = findBattlefieldCard(ctx.seats, step.card)
    if (bf) {
      const cur = getCounterAmount(bf.card, 'time')
      const delta = step.mode === 'add' ? n : -Math.min(cur, n)
      if (delta !== 0) {
        adjustPermanentCounter(bf.card, 'time', delta)
        ctx.events.push({
          type: delta > 0 ? 'counter-added' : 'counter-removed',
          cardId: bf.card.id,
          seatId: bf.seat.id,
          counterType: 'time',
          amount: Math.abs(delta),
          remaining: getCounterAmount(bf.card, 'time'),
        })
      }
      return undefined
    }
    for (const seat of ctx.seats) {
      const card = (seat.exileCards ?? []).find((c) => c.id === step.card)
      if (!card) continue
      const cur = getCounterAmount(card, 'time')
      const delta = step.mode === 'add' ? n : -Math.min(cur, n)
      if (delta !== 0) {
        adjustPermanentCounter(card, 'time', delta)
        const remaining = getCounterAmount(card, 'time')
        ctx.events.push({
          type: delta > 0 ? 'counter-added' : 'counter-removed',
          cardId: card.id,
          seatId: seat.id,
          zone: 'exile',
          counterType: 'time',
          amount: Math.abs(delta),
          remaining,
        })
        if (delta < 0 && card.isSuspended === true && remaining === 0) {
          ctx.events.push({
            type: 'time-counter-removed',
            cardId: card.id,
            seatId: seat.id,
            remaining: 0,
            wasSuspended: true,
          })
        }
      }
      return undefined
    }
    return undefined
  },
  describe: (step) => `${step.mode} time counters on permanent or suspended card`,
})

// ---------------------------------------------------------------------------
// 19. Heliod's Punishment (#56): Remove a task counter from the granting Aura;
//     then if it has no task counters on it, destroy it.
// ---------------------------------------------------------------------------
const p64dHeliodsPunishmentTask = defineOp({
  op: 'p64dHeliodsPunishmentTask',
  fields: {},
  execute(ctx) {
    const auraId = ctx.stackObject?.grantingAuraCardId ?? ctx.stackObject?.grantingSourceCardId ?? ctx.bindings?.grantingSource?.cardId
    if (typeof auraId !== 'string') return undefined
    const aura = findBattlefieldCard(ctx.seats, auraId)
    if (!aura) return undefined
    if (getCounterAmount(aura.card, 'task') > 0) {
      adjustPermanentCounterForRules(aura.seat, aura.card, 'task', -1, ctx.events, ctx.turnState)
    }
    if (getCounterAmount(aura.card, 'task') === 0) {
      destroyForRules(ctx.seats, ctx.turnState, aura, {}, ctx.events)
    }
    return undefined
  },
  describe: () => "remove a task counter from Heliod's Punishment and destroy it if it has none",
})

// ---------------------------------------------------------------------------
// 22. Mindbender Spores (#59): Put 4 fungus counters on blocked attacker, grant
//     "doesn't untap during your untap step if it has a fungus counter on it"
//     and "At the beginning of your upkeep, remove a fungus counter from this creature."
// ---------------------------------------------------------------------------
const p64dMindbenderSpores = defineOp({
  op: 'p64dMindbenderSpores',
  fields: { target: OBJECT_SET },
  execute(ctx, step) {
    const [attacker] = resolveObjects(ctx, step.target)
    if (!attacker) return undefined
    adjustPermanentCounterForRules(attacker.seat, attacker.card, 'fungus', 4, ctx.events, ctx.turnState)
    pushContinuous(ctx, {
      targetCardId: attacker.card.id,
      sourceCardId: ctx.stackObject.sourceCardId,
      duration: 'permanent',
      layer: 'ability',
      operation: { type: 'doesNotUntapIfHasCounter', counterType: 'fungus' },
    })
    const compiled = triggeredAbility({
      kind: 'triggered',
      trigger: 'yourUpkeep',
      effect: [{
        type: 'effectProgram',
        label: 'At the beginning of your upkeep, remove a fungus counter from this creature.',
        program: [{ op: 'removeCounters', objects: { source: true }, counterType: 'fungus', amount: 1 }],
      }],
    })
    const exitsAtGrant = Number.isSafeInteger(attacker.card.battlefieldExits) ? attacker.card.battlefieldExits : 0
    attacker.card.copiedTriggeredAbilities = [
      ...(attacker.card.copiedTriggeredAbilities ?? []),
      ...compiled.map((t) => ({
        ...structuredClone(t),
        granted: true,
        exitsAtGrant,
        grantedAtTimestamp: ctx.turnState.nextEffectTimestamp ?? 1,
      })),
    ]
    return undefined
  },
  describe: () => 'put four fungus counters on blocked creature and grant conditional no-untap and upkeep removal',
})

// ---------------------------------------------------------------------------
// 20. Nettlevine Blight (#57): Sacrifice this permanent and attach the granting
//     Aura (Nettlevine Blight) to a creature or land you control.
// ---------------------------------------------------------------------------
const p64dNettlevineBlight = defineOp({
  op: 'p64dNettlevineBlight',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const auraId = resume.state?.auraId ?? ctx.stackObject?.grantingAuraCardId ?? ctx.stackObject?.grantingSourceCardId ?? ctx.bindings?.grantingSource?.cardId
    if (!resume.state) {
      const host = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
      if (host && canSacrificePermanentForRules(ctx.seats, host.card.id)) {
        const sacRes = sacrificePermanentForRules(ctx.seats, ctx.turnState, host.card.id)
        if (Array.isArray(sacRes?.events)) ctx.events.push(...sacRes.events)
      }
    }
    if (typeof auraId !== 'string') return undefined
    const aura = findBattlefieldCard(ctx.seats, auraId)
    if (!aura) return undefined

    const legalTargets = (controller.battlefieldCards ?? []).filter((perm) => {
      if (perm.id === aura.card.id) return false
      const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      return /\bCreature\b|\bLand\b/i.test(chars?.typeLine ?? perm.type_line ?? '')
    })
    if (legalTargets.length === 0) return undefined
    let chosenId = pickedIds(resume.answer)[0] ?? null
    if (!chosenId) {
      if (legalTargets.length === 1) {
        chosenId = legalTargets[0].id
      } else {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: 'Nettlevine Blight: Choose a creature or land you control to attach Nettlevine Blight to.',
            min: 1,
            max: 1,
            options: legalTargets.map((c) => ({ id: c.id, name: c.name, seatId: controller.id })),
          },
          state: { auraId },
        }
      }
    }
    const nextHost = findBattlefieldCard(ctx.seats, chosenId)
    if (nextHost) {
      attachEquipmentToTarget(ctx.seats, aura.card, nextHost.card, ctx.events, ctx.turnState, ctx.stackObject, {})
      delete aura.card.invalidAuraAttachment
    }
    return undefined
  },
  describe: () => 'sacrifice this permanent and attach Nettlevine Blight to a creature or land you control',
})

// ---------------------------------------------------------------------------
// 7. Portent Tracker (#26): Choose target battle. If an opponent protects it,
//    remove a defense counter from it. Otherwise, put a defense counter on it.
// ---------------------------------------------------------------------------
const p64dPortentTrackerBattle = defineOp({
  op: 'p64dPortentTrackerBattle',
  fields: { target: OBJECT_SET },
  execute(ctx, step) {
    const [battle] = resolveObjects(ctx, step.target)
    if (!battle) return undefined
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const protectorSeatId = battle.card.battleProtectorSeatId
    const opponentProtects = Number.isSafeInteger(protectorSeatId) && protectorSeatId !== controllerSeatId
    if (opponentProtects) {
      if (getCounterAmount(battle.card, 'defense') > 0) {
        adjustPermanentCounterForRules(battle.seat, battle.card, 'defense', -1, ctx.events, ctx.turnState)
      }
    } else {
      adjustPermanentCounterForRules(battle.seat, battle.card, 'defense', 1, ctx.events, ctx.turnState)
    }
    return undefined
  },
  describe: () => 'remove a defense counter if an opponent protects target battle, otherwise put one on it',
})

// ---------------------------------------------------------------------------
// 43. Glyph of Delusion (#8): put X = power glyph counters on blocked creature & lock untap
// ---------------------------------------------------------------------------
const p64fGlyphOfDelusion = defineAdaptedOp({
  op: 'p64fGlyphOfDelusion',
  fields: {},
  execute(ctx) {
    const blockedId = ctx.stackObject?.targetCardId ?? ctx.stackObject?.targets?.[0]?.cardId
    const wallId = ctx.stackObject?.secondTargetCardId ?? ctx.stackObject?.targets?.[1]?.cardId
    if (!blockedId || !wallId) return undefined
    const blocked = findBattlefieldCard(ctx.seats, blockedId)
    if (!blocked) return undefined
    const wall = findBattlefieldCard(ctx.seats, wallId)
    if (wall) {
      const wallChars = deriveCardCharacteristics(wall.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (!hasCreatureSubtype(wall.card, 'Wall', wallChars)) return undefined
    }
    if (!wasBlockedByThisTurn(ctx.turnState, blocked.card.id, wallId)) return undefined
    const blockedChars = deriveCardCharacteristics(blocked.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    const power = Math.max(0, Number.isSafeInteger(blockedChars.power) ? blockedChars.power : 0)
    if (power > 0) {
      adjustPermanentCounterForRules(blocked.seat, blocked.card, 'glyph', power, ctx.events, ctx.turnState)
    }
    blocked.card.glyphDelusionDontUntap = true
    blocked.card.glyphDelusionExits = blocked.card.battlefieldExits ?? 0
    return undefined
  },
  describe: () => 'Glyph of Delusion glyph counters and untap lock',
})

// ---------------------------------------------------------------------------
// 48. Biomancer's Familiar (#27): next time target creature adapts this turn, treat as no +1/+1 counters
// ---------------------------------------------------------------------------
const p64fGrantAdaptOverride = defineAdaptedOp({
  op: 'p64fGrantAdaptOverride',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    for (const { card } of resolveObjects(ctx, step.objects)) {
      const prev = card.adaptAsNoPlusOneTurnNumber === ctx.turnState.turnNumber ? (card.adaptAsNoPlusOneUses ?? 0) : 0
      card.adaptAsNoPlusOneUses = prev + 1
      card.adaptAsNoPlusOneTurnNumber = ctx.turnState.turnNumber
    }
    return undefined
  },
  describe: () => 'next time target creature adapts this turn, it adapts as though it had no +1/+1 counters',
})

// ---------------------------------------------------------------------------
// 44. Kinetic Ooze (#11): ETB destroy MV<=X, X>=5 draw, X>=10 double +1/+1 on other target creatures
// ---------------------------------------------------------------------------
const p64fKineticOozeEtb = defineAdaptedOp({
  op: 'p64fKineticOozeEtb',
  decides: true,
  fields: {
    firstTarget: optional(string({ maxLength: 64 })),
    firstTargets: optional(arrayOf(string({ maxLength: 64 }))),
    secondTargets: optional(arrayOf(string({ maxLength: 64 }))),
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const allTargets = Array.isArray(ctx.stackObject.targets) ? ctx.stackObject.targets : []
    let xVal
    if (resume.state && Number.isSafeInteger(resume.state.xVal)) {
      xVal = resume.state.xVal
    } else {
      const liveSrc = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
      xVal = Number.isSafeInteger(ctx.stackObject.eventXValue)
        ? ctx.stackObject.eventXValue
        : Number.isSafeInteger(liveSrc?.enteredXValue)
          ? liveSrc.enteredXValue
          : (liveSrc ? getCounterAmount(liveSrc, '+1/+1') : 0)

      const firstCardId = (typeof step.firstTarget === 'string' && step.firstTarget !== 'targetCard' ? step.firstTarget : null)
        ?? (Array.isArray(step.firstTargets) ? step.firstTargets[0] : null)
        ?? (Array.isArray(ctx.stackObject.targetCardIds) ? ctx.stackObject.targetCardIds[0] : null)
        ?? ctx.stackObject.targetCardId
        ?? allTargets.find((t) => t?.targetGroup === 0 || t?.slot === 'targetCard')?.cardId
        ?? null
      if (firstCardId) {
        const found = findBattlefieldCard(ctx.seats, firstCardId)
        if (found) {
          const chars = deriveCardCharacteristics(found.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
          const mv = Number.isSafeInteger(found.card.cmc) ? found.card.cmc : 0
          if (/\b(?:Artifact|Enchantment)\b/i.test(String(chars.typeLine ?? found.card.type_line ?? '')) && mv <= xVal) {
            destroyForRules(ctx.seats, ctx.turnState, found, {}, ctx.events)
          }
        }
      }
    }

    if (xVal >= 5) {
      const drawRes = runResumableDrawBatch(ctx, [{ seatId: controller.id, amount: 1 }], resume, {
        outerState: { xVal },
      })
      if (drawRes.decision) return drawRes
    }

    if (xVal >= 10) {
      const secondIds = Array.isArray(step.secondTargets)
        ? step.secondTargets
        : Array.isArray(ctx.stackObject.secondTargetCardIds)
          ? ctx.stackObject.secondTargetCardIds
          : allTargets.filter((t) => t?.targetGroup === 1 || t?.slot === 'secondTargetCard').map((t) => t?.cardId)
      for (const cid of secondIds) {
        if (!cid || cid === ctx.stackObject.sourceCardId) continue
        const found = findBattlefieldCard(ctx.seats, cid)
        if (!found) continue
        const cur = getCounterAmount(found.card, '+1/+1')
        if (cur > 0) {
          adjustPermanentCounterForRules(found.seat, found.card, '+1/+1', cur, ctx.events, ctx.turnState)
        }
      }
    }
    return undefined
  },
  describe: () => 'Kinetic Ooze ETB destroy MV<=X, draw if X>=5, double +1/+1 counters if X>=10',
})

export const COUNTERS_SUSPEND_AND_ENTRY_OPS = [
  addCounterToExiled,
  addEntryCounterChoice,
  addOneOfEachCounterKindPut,
  alaundoExileAndTick,
  closeEncounterDamage,
  exileSpellWithDelayCounters,
  grantCumulativeUpkeep,
  modifyCounterOnPermanentOrSuspended,
  modifyTimeCountersOnPermanentOrSuspended,
  p64dHeliodsPunishmentTask,
  p64dMindbenderSpores,
  p64dNettlevineBlight,
  p64dPortentTrackerBattle,
  p64fGlyphOfDelusion,
  p64fGrantAdaptOverride,
  p64fKineticOozeEtb,
]
