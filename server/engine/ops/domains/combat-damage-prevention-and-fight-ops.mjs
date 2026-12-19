// Comprehensive Rules domain effect operations: combat-damage-phase.

import { deriveCardCharacteristics, findBattlefieldCard, hasKeyword, isCreature } from '../../../rules-characteristics.mjs'
import { addManaForRules } from '../../../rules-mana/rules-mana-production.mjs'
import {
  canSacrificePermanentForRules,
  changeLifeTotalForRules,
  getRuntimeArray,
  sacrificePermanentForRules,
} from '../../../rules-state.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { destroyForRules } from '../../../rules-state/rules-destruction.mjs'
import { activatedAbility } from '../../ability-builders.mjs'
import { getDamageEventsThisTurn } from '../../damage-history.mjs'
import { getSorcerySpellsCastBySeatThisTurn } from '../../domains/casting-and-spells.mjs'
import { recordCustomDamage } from '../../domains/combat-runtime.mjs'
import { queueNextExtraCombatAttackerFilter } from '../../domains/combat-statics.mjs'
import { markAssignsNoCombatDamageThisTurn } from '../../domains/mana-rules.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, resolveObjects } from '../../refs.mjs'
import { runResumableDamageBatch } from '../../resumable-events.mjs'
import { arrayOf, boolean, integer, json, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  getEffectiveCardPower,
  getEffectiveCardToughness,
  getSourceExits,
  getSourceLki,
  isCreatureCard,
  slotCardId,
  slotSeatId,
  slotVal,
} from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import { putOntoBattlefieldClean } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function addCustomAssignment(list, encoded, amount) {
  if (!encoded || amount <= 0) return
  if (encoded.startsWith('card:')) {
    const cardId = encoded.slice(5)
    const existing = list.find((e) => e.cardId === cardId)
    if (existing) existing.amount += amount
    else list.push({ cardId, amount })
  } else if (encoded.startsWith('seat:')) {
    const seatId = Number(encoded.slice(5))
    const existing = list.find((e) => e.seatId === seatId)
    if (existing) existing.amount += amount
    else list.push({ seatId, amount })
  }
}

function askNextAlbatross(ctx, step, queue, index) {
  while (index < queue.length) {
    const item = queue[index]
    const seat = ctx.seats.find((s) => s.id === item.seatId && !s.isEliminated)
    const live = findBattlefieldCard(ctx.seats, item.cardId)
    if (!live || !seat) {
      index += 1
      continue
    }
    if ((seat.lifeTotal ?? seat.life ?? 0) < step.lifeCost) {
      destroyForRules(ctx.seats, ctx.turnState, live, { cantBeRegenerated: step.cantRegenerate !== false }, ctx.events)
      index += 1
      continue
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: seat.id,
        prompt: `Pay ${step.lifeCost} life to keep ${item.name} from being destroyed?`,
        options: [
          { value: 'pay', label: `Pay ${step.lifeCost} life` },
          { value: 'decline', label: `Decline (${item.name} is destroyed)` },
        ],
      },
      state: { queue, index },
    }
  }
  return undefined
}

function askNextWitchKingSacrifice(ctx, queue, index) {
  while (index < queue.length) {
    const entry = queue[index]
    const opp = ctx.seats.find((s) => s.id === entry.seatId && !s.isEliminated)
    const live = (opp?.battlefieldCards ?? []).filter((c) => entry.candidateIds.includes(c.id) && canSacrificePermanentForRules(ctx.seats, c.id))
    if (live.length === 0) {
      index += 1
      continue
    }
    if (live.length === 1) {
      const res = sacrificePermanentForRules(ctx.seats, ctx.turnState, live[0].id)
      if (res?.events) ctx.events.push(...res.events)
      index += 1
      continue
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: opp.id,
        prompt: 'Choose a creature that dealt combat damage this turn to sacrifice.',
        options: live.map((c) => ({ value: c.id, label: c.name })),
      },
      state: { queue, index },
    }
  }
  return undefined
}

function creaturesThatDealtDamageToSourceThisTurn(ctx) {
  const srcId = ctx.stackObject?.sourceCardId
  if (typeof srcId !== 'string') return []
  const srcExits = getSourceExits(ctx)
  const events = getDamageEventsThisTurn(ctx.turnState)
  const seen = new Set()
  const out = []
  for (const ev of events) {
    if (ev.targetCardId !== srcId) continue
    if (Number.isSafeInteger(ev.targetExits) && ev.targetExits !== srcExits) continue
    if (typeof ev.sourceCardId !== 'string' || seen.has(ev.sourceCardId)) continue
    const live = findBattlefieldCard(ctx.seats, ev.sourceCardId)
    if (!live) continue
    if (Number.isSafeInteger(ev.sourceExits) && (live.card.battlefieldExits ?? 0) !== ev.sourceExits) continue
    const chars = deriveCardCharacteristics(live.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    if (!isCreature(live.card, chars)) continue
    seen.add(ev.sourceCardId)
    out.push(live)
  }
  return out
}

function slotSecondCardId(ctx) {
  const v = slotVal(ctx, 'secondTargetCardId') ?? slotVal(ctx, 'secondaryTargetCardId')
  return typeof v === 'string' && v !== 'secondTargetCard' ? v : undefined
}

// #60 Backdraft: Choose a player who cast a sorcery this turn; deal half the damage dealt by one of those sorceries, rounded down.
export const backdraftDamage = defineOp({
  op: 'backdraftDamage',
  decides: true,
  fields: {},
  execute(ctx, step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    if (!resume.state) {
      const eligible = (ctx.seats ?? []).filter((s) => !s.isEliminated && getSorcerySpellsCastBySeatThisTurn(ctx.turnState, s.id).castCount > 0)
      if (eligible.length === 0) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeatId,
          prompt: 'Choose a player who cast a sorcery spell this turn.',
          options: eligible.map((s) => ({ value: String(s.id), label: s.playerName || `Seat ${s.id}` })),
        },
        state: { stage: 'player' },
      }
    }
    if (resume.state.stage === 'player') {
      const seatId = Number(resume.answer?.value)
      const seat = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      if (!seat) return undefined
      const { damageEntries } = getSorcerySpellsCastBySeatThisTurn(ctx.turnState, seatId)
      if (damageEntries.length === 0) return undefined
      if (damageEntries.length === 1) {
        const half = Math.floor(damageEntries[0].damage / 2)
        if (half > 0) return { branch: [{ op: 'dealDamage', targetSeatId: seat.id, amount: half }] }
        return undefined
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeatId,
          prompt: 'Choose one of those sorcery spells.',
          options: damageEntries.map((e, idx) => ({ value: String(idx), label: `${e.name} (${e.damage} damage)` })),
        },
        state: { stage: 'spell', seatId, damageEntries },
      }
    }
    if (resume.state.stage === 'spell') {
      const seat = ctx.seats.find((s) => s.id === resume.state.seatId && !s.isEliminated)
      const chosen = resume.state.damageEntries[Number(resume.answer?.value)]
      if (!seat || !chosen) return undefined
      const half = Math.floor(chosen.damage / 2)
      if (half > 0) return { branch: [{ op: 'dealDamage', targetSeatId: seat.id, amount: half }] }
      return undefined
    }
    return undefined
  },
  describe: () => 'deal half a sorcery spell\'s damage this turn to a chosen player',
})

export const chooseCustomCombatDamage = defineOp({
  op: 'chooseCustomCombatDamage',
  decides: true,
  fields: { choices: json() },
  execute(ctx, step, resume = {}) {
    const choices = Array.isArray(step.choices) ? step.choices : []
    const state = resume.state
      ? structuredClone(resume.state)
      : { index: 0, phase: 'start', remaining: 0, pickedRecipient: null, assignments: [] }

    if (resume.state) {
      const current = choices[state.index]
      if (!current) return undefined
      if (current.kind === 'cunningGiant') {
        const val = String(resume.answer?.value ?? '__default__')
        if (val.startsWith('card:')) {
          recordCustomDamage(ctx.turnState, current.attackerCardId, [{ cardId: val.slice(5), amount: current.power }])
        } else {
          recordCustomDamage(ctx.turnState, current.attackerCardId, null)
        }
        state.index += 1
        state.phase = 'start'
      } else if (state.phase === 'confirmCustom') {
        if (resume.answer?.value === 'yes') {
          state.phase = 'pickRecipient'
          state.remaining = current.power
          state.assignments = []
        } else {
          recordCustomDamage(ctx.turnState, current.attackerCardId, null)
          state.index += 1
          state.phase = 'start'
        }
      } else if (state.phase === 'pickRecipient') {
        state.pickedRecipient = String(resume.answer?.value ?? '')
        if (state.remaining <= 1 || current.recipients.length === 1) {
          addCustomAssignment(state.assignments, state.pickedRecipient, state.remaining)
          state.remaining = 0
          recordCustomDamage(ctx.turnState, current.attackerCardId, state.assignments)
          state.index += 1
          state.phase = 'start'
        } else {
          state.phase = 'pickAmount'
        }
      } else if (state.phase === 'pickAmount') {
        const amt = Math.min(state.remaining, Math.max(1, Number(resume.answer?.number ?? resume.answer?.value ?? state.remaining)))
        addCustomAssignment(state.assignments, state.pickedRecipient, amt)
        state.remaining -= amt
        state.pickedRecipient = null
        if (state.remaining <= 0) {
          recordCustomDamage(ctx.turnState, current.attackerCardId, state.assignments)
          state.index += 1
          state.phase = 'start'
        } else {
          state.phase = 'pickRecipient'
        }
      }
    }

    while (state.index < choices.length) {
      const current = choices[state.index]
      if (current.kind === 'cunningGiant') {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: current.chooserSeatId,
            prompt: `${current.attackerName}: Assign ${current.power} combat damage to defending player or a creature they control.`,
            options: current.recipients,
          },
          state,
        }
      }
      if (state.phase === 'start') {
        if (current.kind === 'butcherOrgg') {
          state.phase = 'confirmCustom'
          return {
            decision: {
              type: 'yesNo',
              chooserSeatId: current.chooserSeatId,
              prompt: `Divide ${current.attackerName}'s ${current.power} combat damage among defending player and/or their creatures?`,
              yesLabel: 'Divide custom combat damage',
              noLabel: 'Use default assignment',
            },
            state,
          }
        }
        state.phase = 'pickRecipient'
        state.remaining = current.power
        state.assignments = []
      }
      if (state.phase === 'pickRecipient') {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: current.chooserSeatId,
            prompt: `Assign combat damage from ${current.attackerName} (${state.remaining} remaining): choose recipient.`,
            options: current.recipients,
          },
          state,
        }
      }
      if (state.phase === 'pickAmount') {
        const label = current.recipients.find((r) => r.value === state.pickedRecipient)?.label ?? 'recipient'
        return {
          decision: {
            type: 'chooseNumber',
            chooserSeatId: current.chooserSeatId,
            prompt: `How much of ${current.attackerName}'s remaining ${state.remaining} combat damage to assign to ${label}?`,
            min: 1,
            max: state.remaining,
          },
          state,
        }
      }
    }
    return undefined
  },
  describe: () => 'choose custom combat damage assignment',
})

// #46 Fireball: deals X damage divided evenly, rounded down, among any number of targets.
export const fireballDividedDamage = defineOp({
  op: 'fireballDividedDamage',
  fields: {
    amount: QUANTITY,
    targetCardIds: optional(arrayOf(string({ maxLength: 64 }), { min: 0, max: 100 })),
    targetSeatIds: optional(arrayOf(integer(), { min: 0, max: 100 })),
  },
  execute(ctx, step) {
    const x = Math.max(0, evaluateQuantity(ctx, step.amount))
    const cardIds = step.targetCardIds ?? []
    const seatIds = step.targetSeatIds ?? []
    const originalCount = Math.max(ctx.stackObject?.targets?.length ?? 0, cardIds.length + seatIds.length)
    if (originalCount <= 0 || x <= 0) return undefined
    const share = Math.floor(x / originalCount)
    if (share <= 0) return undefined
    const source = ctx.stackObject.cardSnapshot
    const steps = []
    for (const cardId of cardIds) {
      const found = findBattlefieldCard(ctx.seats, cardId)
      if (!found) continue
      steps.push({
        op: 'dealDamage',
        ...(typeof ctx.stackObject.sourceCardId === 'string' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}),
        ...(source ? { sourceCardSnapshot: source } : {}),
        sourceControllerSeatId: ctx.stackObject.controllerSeatId,
        targetCardId: cardId,
        amount: share,
      })
    }
    for (const seatId of seatIds) {
      const targetSeat = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      if (!targetSeat) continue
      steps.push({
        op: 'dealDamage',
        ...(typeof ctx.stackObject.sourceCardId === 'string' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}),
        ...(source ? { sourceCardSnapshot: source } : {}),
        sourceControllerSeatId: ctx.stackObject.controllerSeatId,
        targetSeatId: seatId,
        amount: share,
      })
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
  describe: () => 'deal X damage divided evenly rounded down among targets',
})

// #45 Graceful Takedown: each creature in group1 + optional group2 deals damage equal to its power to target creature.
export const gracefulTakedownDamage = defineOp({
  op: 'gracefulTakedownDamage',
  fields: {
    group1CardIds: optional(arrayOf(string({ maxLength: 64 }), { min: 0, max: 100 })),
    group2CardId: optional(string({ maxLength: 64 })),
    defenderCardId: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const defender = findBattlefieldCard(ctx.seats, step.defenderCardId)
    if (!defender) return undefined
    const attackerIds = [
      ...(step.group1CardIds ?? []),
      ...(typeof step.group2CardId === 'string' && step.group2CardId !== 'illegal-target' ? [step.group2CardId] : []),
    ]
    const steps = []
    for (const attackerId of [...new Set(attackerIds)]) {
      const attacker = findBattlefieldCard(ctx.seats, attackerId)
      if (!attacker) continue
      const chars = deriveCardCharacteristics(attacker.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const power = Number.isSafeInteger(chars.power) ? chars.power : 0
      if (power <= 0) continue
      steps.push({
        op: 'dealDamage',
        sourceCardId: attacker.card.id,
        sourceCardSnapshot: attacker.card,
        sourceControllerSeatId: attacker.seat.id,
        targetCardId: defender.card.id,
        amount: power,
      })
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
  describe: () => 'each targeted creature deals damage equal to its power to target opponent creature',
})

// ---------------------------------------------------------------------------
// 14. Martyrdom: grant activated damage-redirect ability only controller may activate
// ---------------------------------------------------------------------------
export const grantMartyrdomAbility = defineOp({
  op: 'grantMartyrdomAbility',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    const granterSeatId = ctx.stackObject.controllerSeatId
    const anyTarget = [{ cardId: 'targetCard', seatId: 'targetSeat', requirePermanent: true, requireAnyDamageTarget: true }]
    const redirectAbility = activatedAbility({
      kind: 'activated',
      cost: { manaCost: { generic: 0 } },
      targets: anyTarget,
      effect: [{
        type: 'effectProgram',
        label: 'The next 1 damage that would be dealt to target creature, planeswalker, or player this turn is dealt to this creature instead.',
        targets: anyTarget,
        targetCardId: 'targetCard',
        targetSeatId: 'targetSeat',
        program: [{
          op: 'addReplacement',
          effect: {
            eventType: 'damage',
            targetCardId: { slot: 'targetCardId' },
            targetSeatId: { slot: 'targetSeatId' },
            duration: 'untilEndOfTurn',
            operation: { type: 'redirect', cardId: 'sourceCard', amount: 1 },
          },
        }],
      }],
    })
    for (const { card } of resolveObjects(ctx, step.objects)) {
      card.p63dInheritedActivated ??= []
      card.p63dInheritedActivated.push({
        exitsAtGrant: card.battlefieldExits ?? 0,
        untilTurnNumber: ctx.turnState.turnNumber,
        onlyActivatorSeatId: granterSeatId,
        abilities: [{ ...structuredClone(redirectAbility), onlyActivatorSeatId: granterSeatId }],
      })
    }
    return undefined
  },
  describe: () => 'grant controller-only damage redirection activated ability until end of turn',
})

// ============================================================================
// 4. Mark creature assigns no combat damage this turn (#28 Pygmy Hippo)
// ============================================================================
export const markNoCombatDamageThisTurn = defineOp({
  op: 'markNoCombatDamageThisTurn',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    for (const { card } of resolveObjects(ctx, step.objects)) {
      markAssignsNoCombatDamageThisTurn(ctx.turnState, card)
    }
    return undefined
  },
  describe: () => 'creature assigns no combat damage this turn',
})

// ---------------------------------------------------------------------------
// 4. Giant Albatross (#10): Destroy each creature that dealt damage to source this turn
//    unless its controller pays N life (can't be regenerated).
// ---------------------------------------------------------------------------
const p64aDestroyDamageDealersUnlessPayLife = defineOp({
  op: 'p64aDestroyDamageDealersUnlessPayLife',
  decides: true,
  fields: {
    lifeCost: integer({ min: 1, max: 20 }),
    cantRegenerate: optional(boolean()),
  },
  execute(ctx, step, resume = {}) {
    if (resume?.state) {
      const state = resume.state
      const answer = resume.answer
      const item = state.queue[state.index]
      const seat = ctx.seats.find((s) => s.id === item.seatId && !s.isEliminated)
      const paid = (answer?.value ?? answer?.selectedValues?.[0]) === 'pay'
      const seatLife = seat?.lifeTotal ?? seat?.life ?? 0
      if (paid && seat && seatLife >= step.lifeCost) {
        changeLifeTotalForRules(ctx.seats, ctx.turnState, seat.id, -step.lifeCost, ctx.events, { reason: 'lifeCost' })
        ctx.events.push({ type: 'life-paid', seatId: seat.id, amount: step.lifeCost })
      } else {
        const live = findBattlefieldCard(ctx.seats, item.cardId)
        if (live) {
          destroyForRules(ctx.seats, ctx.turnState, live, { cantBeRegenerated: step.cantRegenerate !== false }, ctx.events)
        }
      }
      return askNextAlbatross(ctx, step, state.queue, state.index + 1)
    }
    const dealers = creaturesThatDealtDamageToSourceThisTurn(ctx)
    if (dealers.length === 0) return undefined
    const queue = dealers.map((d) => ({ cardId: d.card.id, seatId: d.seat.id, name: d.card.name }))
    return askNextAlbatross(ctx, step, queue, 0)
  },
})

const p64aGrantSpellEnterFight = defineOp({
  op: 'p64aGrantSpellEnterFight',
  fields: {
    stackObjectFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const bound = ctx.bindings?.[step.stackObjectFrom]
    const stackId = typeof bound === 'string' ? bound : (bound?.stackObjectId ?? bound?.value)
    if (typeof stackId !== 'string') return undefined
    const item = (ctx.turnState.stack ?? []).find((s) => s.id === stackId && s.kind === 'spell')
    if (!item) return undefined
    item.grantedEnterTriggers ??= []
    item.grantedEnterTriggers.push({
      eventType: 'permanent-entered',
      filterCardId: 'sourceCard',
      targetKind: 'creature',
      instructions: [{
        type: 'effectProgram',
        label: 'When this creature enters, you may have it fight another target creature.',
        targets: [{ cardId: 'targetCard', requireCreature: true, excludeSourceCard: true }],
        targetCardId: 'targetCard',
        program: [{
          do: 'may',
          chooser: 'you',
          prompt: 'Have this creature fight that creature?',
          yesLabel: 'Fight',
          noLabel: 'Decline',
          then: [{
            do: 'forEach',
            objects: { source: true },
            bind: 'selfFighter',
            body: [{ op: 'fight', first: { binding: 'selfFighter' }, second: { slot: 'targetCardId' } }],
          }],
        }],
      }],
    })
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 5. Witch-king of Angmar (#11): Each opponent sacrifices a creature of their choice
//    that dealt combat damage to you this turn.
// ---------------------------------------------------------------------------
const p64aOpponentsSacrificeCombatDamager = defineOp({
  op: 'p64aOpponentsSacrificeCombatDamager',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    if (resume?.state) {
      const chosenId = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
      if (typeof chosenId === 'string' && canSacrificePermanentForRules(ctx.seats, chosenId)) {
        const res = sacrificePermanentForRules(ctx.seats, ctx.turnState, chosenId)
        if (res?.events) ctx.events.push(...res.events)
      }
      return askNextWitchKingSacrifice(ctx, resume.state.queue, resume.state.index + 1)
    }
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const damageEvents = getDamageEventsThisTurn(ctx.turnState)
    const damagerIds = new Set()
    for (const ev of damageEvents) {
      if (ev.combatDamage === true && ev.targetSeatId === controllerSeatId && typeof ev.sourceCardId === 'string') {
        damagerIds.add(ev.sourceCardId)
      }
    }
    const opponents = ctx.seats.filter((s) => s.id !== controllerSeatId && !s.isEliminated)
    const queue = []
    for (const opp of opponents) {
      const candidates = (opp.battlefieldCards ?? []).filter((c) => {
        if (!damagerIds.has(c.id)) return false
        const chars = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return isCreature(c, chars) && canSacrificePermanentForRules(ctx.seats, c.id)
      })
      if (candidates.length === 1) {
        const res = sacrificePermanentForRules(ctx.seats, ctx.turnState, candidates[0].id)
        if (res?.events) ctx.events.push(...res.events)
      } else if (candidates.length > 1) {
        queue.push({ seatId: opp.id, candidateIds: candidates.map((c) => c.id) })
      }
    }
    return askNextWitchKingSacrifice(ctx, queue, 0)
  },
})

const p64aRankleDamagePlusTwo = defineOp({
  op: 'p64aRankleDamagePlusTwo',
  fields: {},
  execute(ctx) {
    getRuntimeArray(ctx.turnState, 'replacementEffects').push({
      id: randomUUID(),
      controllerSeatId: ctx.stackObject.controllerSeatId,
      eventType: 'damage',
      damageRecipient: { players: 'any', permanents: { types: ['Battle'] } },
      duration: 'untilEndOfTurn',
      createdTurnNumber: ctx.turnState.turnNumber ?? 1,
      operation: { type: 'modifyAmount', amount: 2 },
    })
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 3. Brine Hag (#9): Permanent 0/2 base P/T to each creature that dealt damage to source this turn.
// ---------------------------------------------------------------------------
const p64aSetBasePtOfDamageDealers = defineOp({
  op: 'p64aSetBasePtOfDamageDealers',
  fields: {
    power: integer({ min: 0, max: 99 }),
    toughness: integer({ min: 0, max: 99 }),
  },
  execute(ctx, step) {
    const dealers = creaturesThatDealtDamageToSourceThisTurn(ctx)
    for (const entry of dealers) {
      pushContinuous(ctx, {
        targetCardId: entry.card.id,
        targetExits: entry.card.battlefieldExits ?? 0,
        duration: 'permanent',
        layer: 'powerToughnessSet',
        operation: { type: 'setPowerToughness', power: step.power, toughness: step.toughness },
      })
    }
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 17. Bumi, Unleashed (#50): Untap all lands you control, add an extra combat
//     phase where only land creatures can attack.
// ---------------------------------------------------------------------------
const p64dBumiExtraCombat = defineOp({
  op: 'p64dBumiExtraCombat',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    for (const perm of controller.battlefieldCards ?? []) {
      const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (/\bLand\b/i.test(chars?.typeLine ?? perm.type_line ?? '') && (perm.rotation ?? 0) !== 0) {
        perm.rotation = 0
        ctx.events.push({ type: 'permanent-untapped', cardId: perm.id, seatId: controller.id })
      }
    }
    ctx.turnState.additionalCombatPhasesPending = Math.min(20, (ctx.turnState.additionalCombatPhasesPending ?? 0) + 1)
    queueNextExtraCombatAttackerFilter(ctx.turnState, { types: ['Land', 'Creature'] })
    return undefined
  },
  describe: () => 'untap all lands you control and add an additional combat phase in which only land creatures can attack',
})

const p64eBlasterHulkReflexiveDamage = defineOp({
  op: 'p64eBlasterHulkReflexiveDamage',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (!resume?.state) {
      const options = []
      for (const s of ctx.seats) {
        if (s.isEliminated) continue
        options.push({ value: `seat:${s.id}`, label: `Player ${s.id}` })
        for (const p of s.battlefieldCards ?? []) {
          const ch = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
          const tl = String(ch?.typeLine ?? p.type_line ?? '')
          if (/\b(Creature|Planeswalker|Battle)\b/i.test(tl)) {
            options.push({ value: `card:${p.id}`, label: String(p.name ?? 'Permanent').slice(0, 200) })
          }
        }
      }
      if (options.length === 0) return undefined
      return {
        decision: {
          type: 'distribute',
          chooserSeatId: controller.id,
          prompt: 'Blaster Hulk: divide 8 damage among up to eight targets.',
          total: 8,
          minEach: 0,
          options,
        },
        state: { distributed: true },
      }
    }
    const amounts = Array.isArray(resume.answer?.amounts) ? resume.answer.amounts : []
    const steps = []
    for (const entry of amounts) {
      if (!entry || !Number.isSafeInteger(entry.amount) || entry.amount <= 0) continue
      if (String(entry.value).startsWith('seat:')) {
        const sid = Number.parseInt(String(entry.value).slice(5), 10)
        if (Number.isSafeInteger(sid)) {
          steps.push({ op: 'dealDamage', targetSeatId: sid, amount: entry.amount })
        }
      } else if (String(entry.value).startsWith('card:')) {
        const cid = String(entry.value).slice(5)
        steps.push({ op: 'dealDamage', targetCardId: cid, amount: entry.amount })
      }
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
  describe: () => 'Blaster Hulk reflexive 8 divided damage among up to eight targets',
})

// ---------------------------------------------------------------------------
// 37. Guild Feud (#75): Target opponent reveals top 3, may put a creature -> BF,
//     rest -> GY; you do same; if 2 creatures entered this way, they fight.
// ---------------------------------------------------------------------------
const p64eGuildFeud = defineOp({
  op: 'p64eGuildFeud',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const opp = ctx.seats.find((s) => s.id === slotSeatId(ctx) && !s.isEliminated)
    if (!controller || !opp) return undefined
    const phase = resume?.state?.phase ?? 'oppReveal'
    const revealTop3 = (seat) => {
      const cards = []
      for (let i = 0; i < 3 && (seat.mainDeck ?? []).length > 0; i += 1) {
        cards.push(seat.mainDeck.pop())
      }
      seat.deckCount = seat.mainDeck.length
      return cards
    }
    const finishSeat = (seat, cards, pickedId) => {
      let enteredId = null
      for (const c of cards) {
        if (pickedId && c.id === pickedId && isCreatureCard(c) && putOntoBattlefieldClean(ctx, c, seat, 'library')) {
          enteredId = c.id
        } else {
          putCardIntoGraveyard(seat, c, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
        }
      }
      return enteredId
    }
    if (phase === 'oppReveal') {
      const oppCards = revealTop3(opp)
      const oppCreatures = oppCards.filter(isCreatureCard)
      if (oppCreatures.length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: opp.id,
            prompt: 'Guild Feud: you may put a creature card from among the revealed cards onto the battlefield.',
            min: 0,
            max: 1,
            options: oppCreatures.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
          },
          state: { phase: 'oppPicked', oppCards },
        }
      }
      finishSeat(opp, oppCards, null)
      const myCards = revealTop3(controller)
      const myCreatures = myCards.filter(isCreatureCard)
      if (myCreatures.length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: 'Guild Feud: you may put a creature card from among the revealed cards onto the battlefield.',
            min: 0,
            max: 1,
            options: myCreatures.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
          },
          state: { phase: 'myPicked', myCards, oppEnteredId: null },
        }
      }
      finishSeat(controller, myCards, null)
      return undefined
    }
    if (phase === 'oppPicked') {
      const oppPickedId = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0] ?? null
      const oppEnteredId = finishSeat(opp, resume.state.oppCards, oppPickedId)
      const myCards = revealTop3(controller)
      const myCreatures = myCards.filter(isCreatureCard)
      if (myCreatures.length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: 'Guild Feud: you may put a creature card from among the revealed cards onto the battlefield.',
            min: 0,
            max: 1,
            options: myCreatures.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
          },
          state: { phase: 'myPicked', myCards, oppEnteredId },
        }
      }
      finishSeat(controller, myCards, null)
      return undefined
    }
    const myPickedId = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0] ?? null
    const myEnteredId = finishSeat(controller, resume.state.myCards, myPickedId)
    const oppEnteredId = resume.state.oppEnteredId
    if (oppEnteredId && myEnteredId) {
      const a = findBattlefieldCard(ctx.seats, oppEnteredId)
      const b = findBattlefieldCard(ctx.seats, myEnteredId)
      if (a && b) {
        const pA = Math.max(0, getEffectiveCardPower(ctx, a.card))
        const pB = Math.max(0, getEffectiveCardPower(ctx, b.card))
        const steps = []
        if (pA > 0) steps.push({ op: 'dealDamage', sourceCardId: a.card.id, sourceControllerSeatId: a.seat.id, targetCardId: b.card.id, amount: pA })
        if (pB > 0) steps.push({ op: 'dealDamage', sourceCardId: b.card.id, sourceControllerSeatId: b.seat.id, targetCardId: a.card.id, amount: pB })
        if (steps.length > 0) return { branch: steps }
      }
    }
    return undefined
  },
  describe: () => 'Guild Feud two-player reveal top 3, put creature, fight',
})

// ---------------------------------------------------------------------------
// 13. The Last Agni Kai (#20): Target creature you control fights target
//     creature opponent controls; excess damage to opp's creature adds {R};
//     until EOT don't lose unspent red mana.
// ---------------------------------------------------------------------------
const p64eLastAgniKai = defineOp({
  op: 'p64eLastAgniKai',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    let fightOutcome = null
    let oppCardId = null
    let lethalNeeded = 0
    if (resume.state?.__replDamage) {
      oppCardId = resume.state.oppCardId
      lethalNeeded = resume.state.lethalNeeded
      fightOutcome = runResumableDamageBatch(ctx, [], resume, { outerState: { oppCardId, lethalNeeded } })
      if (fightOutcome.decision) return fightOutcome
    } else {
      const mineId = slotCardId(ctx)
      const oppId = slotSecondCardId(ctx)
      const mine = findBattlefieldCard(ctx.seats, mineId)
      const opp = findBattlefieldCard(ctx.seats, oppId)
      if (mine && opp) {
        const minePower = Math.max(0, getEffectiveCardPower(ctx, mine.card))
        const oppPower = Math.max(0, getEffectiveCardPower(ctx, opp.card))
        const oppToughness = getEffectiveCardToughness(ctx, opp.card)
        const oppDamageBefore = Number(opp.card.damageMarked ?? 0)
        const mineHasDeathtouch = hasKeyword(mine.card, 'Deathtouch', ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        oppCardId = opp.card.id
        lethalNeeded = mineHasDeathtouch ? 1 : Math.max(0, oppToughness - oppDamageBefore)
        const items = []
        if (minePower > 0) {
          items.push({
            sourceCardId: mine.card.id,
            sourceControllerSeatId: mine.seat.id,
            targetCardId: opp.card.id,
            amount: minePower,
          })
        }
        if (oppPower > 0) {
          items.push({
            sourceCardId: opp.card.id,
            sourceControllerSeatId: opp.seat.id,
            targetCardId: mine.card.id,
            amount: oppPower,
          })
        }
        fightOutcome = runResumableDamageBatch(ctx, items, {}, { outerState: { oppCardId, lethalNeeded } })
        if (fightOutcome.decision) return fightOutcome
      }
    }
    if (fightOutcome && typeof oppCardId === 'string') {
      const actualDealtToOpp = (fightOutcome.dealt ?? [])
        .filter((ev) => ev.targetCardId === oppCardId)
        .reduce((sum, ev) => sum + Math.max(0, ev.amount ?? 0), 0)
      const excess = Math.max(0, actualDealtToOpp - lethalNeeded)
      if (excess > 0) {
        addManaForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
          seatId: controller.id,
          color: 'red',
        }, ctx.events, () => excess)
      }
    }
    addPlayerEffect(ctx.turnState, {
      kind: 'keepUnspentRedManaThisTurn',
      seatId: controller.id,
      turnNumber: ctx.turnState.turnNumber,
      sourceCardId: ctx.stackObject.sourceCardId,
    })
    return undefined
  },
  describe: () => 'The Last Agni Kai fight, add excess {R}, keep unspent red mana this turn',
})

export const COMBAT_DAMAGE_PREVENTION_AND_FIGHT_OPS = [
  backdraftDamage,
  chooseCustomCombatDamage,
  fireballDividedDamage,
  gracefulTakedownDamage,
  grantMartyrdomAbility,
  markNoCombatDamageThisTurn,
  p64aDestroyDamageDealersUnlessPayLife,
  p64aGrantSpellEnterFight,
  p64aOpponentsSacrificeCombatDamager,
  p64aRankleDamagePlusTwo,
  p64aSetBasePtOfDamageDealers,
  p64dBumiExtraCombat,
  p64eBlasterHulkReflexiveDamage,
  p64eGuildFeud,
  p64eLastAgniKai,
]
