// Comprehensive Rules domain effect operations: combat-damage-phase.

import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { getRuntimeArray } from '../../../rules-state.mjs'
import { getCounterAmount } from '../../../rules-state/rules-counters.mjs'
import { destroyForRules } from '../../../rules-state/rules-destruction.mjs'
import { shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { notePublicReveals, playerWasDealtDamageBySpecThisTurn } from '../../damage-history.mjs'
import { recordFightOrFlightAllowedAttackers } from '../../domains/zone-statics-and-locks.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { runResumableDamageBatch, runResumableDrawBatch } from '../../resumable-events.mjs'
import { integer, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  defineAdaptedOp,
  liveSeatsInTurnOrder,
  normalizeP64fAnswer,
  selectedIdsFromAnswer,
} from './op-context-helpers.mjs'
import { lookupCardAcrossZones } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

// ---------------------------------------------------------------------------
// 40. Builder's Bane (#2): deal damage to each player = artifacts they controlled put into GY this way
// ---------------------------------------------------------------------------
const p64fBuildersBaneDamage = defineAdaptedOp({
  op: 'p64fBuildersBaneDamage',
  fields: {
    destroyedFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const raw = ctx.bindings?.[step.destroyedFrom]
    const entries = Array.isArray(raw) ? raw : []
    const countsBySeat = new Map()
    for (const e of entries) {
      if (Number.isSafeInteger(e?.seatId)) {
        countsBySeat.set(e.seatId, (countsBySeat.get(e.seatId) ?? 0) + 1)
      }
    }
    const steps = []
    for (const seat of liveSeatsInTurnOrder(ctx.seats, ctx.turnState, ctx.stackObject.controllerSeatId)) {
      const amt = countsBySeat.get(seat.id) ?? 0
      if (amt > 0) {
        steps.push({ op: 'dealDamage', targetSeatId: seat.id, amount: amt })
      }
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
  describe: () => "Builder's Bane per-player damage for destroyed artifacts put into graveyard",
})

// ---------------------------------------------------------------------------
// 36. Joyful Stormsculptor (#42): deal 1 damage to each opponent and each battle they protect
// ---------------------------------------------------------------------------
const p64fDamageOpponentsAndTheirBattles = defineAdaptedOp({
  op: 'p64fDamageOpponentsAndTheirBattles',
  fields: {
    amount: integer({ min: 1, max: 20 }),
  },
  execute(ctx, step) {
    const controllerId = ctx.stackObject.controllerSeatId
    const opps = (ctx.seats ?? []).filter((s) => s && !s.isEliminated && s.id !== controllerId)
    const oppIds = new Set(opps.map((s) => s.id))
    const steps = []
    for (const opp of opps) {
      steps.push({ op: 'dealDamage', targetSeatId: opp.id, amount: step.amount })
    }
    for (const seat of ctx.seats ?? []) {
      for (const perm of [...(seat.battlefieldCards ?? [])]) {
        const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!/\bBattle\b/i.test(String(chars.typeLine ?? perm.type_line ?? ''))) continue
        const protector = perm.battleProtectorSeatId ?? perm.protectorSeatId
        if (Number.isSafeInteger(protector) && oppIds.has(protector)) {
          steps.push({ op: 'dealDamage', targetCardId: perm.id, amount: step.amount })
        }
      }
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
  describe: () => 'deal damage to each opponent and each battle they protect',
})

// ---------------------------------------------------------------------------
// 55. Steel Hellkite (#71): destroy each nonland permanent with MV X whose controller was dealt combat damage by source this turn
// ---------------------------------------------------------------------------
const p64fSteelHellkiteDestroy = defineAdaptedOp({
  op: 'p64fSteelHellkiteDestroy',
  fields: {},
  execute(ctx) {
    const xVal = Number.isSafeInteger(ctx.stackObject.xValue) ? ctx.stackObject.xValue : 0
    const srcId = ctx.stackObject.sourceCardId
    const damagedSeatIds = new Set()
    for (const seat of ctx.seats ?? []) {
      if (seat.isEliminated) continue
      if (playerWasDealtDamageBySpecThisTurn(ctx.turnState, seat.id, { sourceCardId: srcId, combatOnly: true })) {
        damagedSeatIds.add(seat.id)
      }
    }
    if (damagedSeatIds.size === 0) return undefined
    for (const seat of ctx.seats ?? []) {
      if (!damagedSeatIds.has(seat.id)) continue
      for (const perm of [...(seat.battlefieldCards ?? [])]) {
        const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (/\bLand\b/i.test(String(chars.typeLine ?? perm.type_line ?? '').split(/\s+[—-]/, 1)[0])) continue
        const mv = Number.isSafeInteger(perm.cmc) ? perm.cmc : 0
        if (mv !== xVal) continue
        destroyForRules(ctx.seats, ctx.turnState, { card: perm, seat }, {}, ctx.events)
      }
    }
    return undefined
  },
  describe: () => 'destroy each nonland permanent with mana value X controlled by players dealt combat damage by source this turn',
})

// ============================================================================
// #52 Archery Training: Enchanted creature deals X damage to target attacking
//     or blocking creature, where X = arrow counters on Archery Training.
// ============================================================================
const p65aArcheryTrainingDamage = defineOp({
  op: 'p65aArcheryTrainingDamage',
  fields: {
    auraCardId: string({ maxLength: 64 }),
    auraExits: optional(integer({ min: 0, max: 9999 })),
    target: OBJECT_SET,
  },
  execute(ctx, step) {
    let arrowCount = 0
    const auraLive = findBattlefieldCard(ctx.seats, step.auraCardId)
    if (auraLive && (step.auraExits === undefined || (auraLive.card.battlefieldExits ?? 0) === step.auraExits)) {
      arrowCount = getCounterAmount(auraLive.card, 'arrow')
    } else {
      const lki = (ctx.turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === step.auraCardId)
      if (lki?.card) arrowCount = getCounterAmount(lki.card, 'arrow')
    }
    if (arrowCount <= 0) return undefined
    const sourceEntry = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const sourceCard = sourceEntry?.card ?? ctx.stackObject.cardSnapshot
    const targets = resolveObjects(ctx, step.target)
    if (targets.length === 0) return undefined
    return {
      branch: targets.map((t) => ({
        op: 'dealDamage',
        targetCardId: t.card.id,
        ...(sourceCard ? { sourceCardSnapshot: sourceCard } : {}),
        ...(sourceEntry ? { sourceControllerSeatId: sourceEntry.seat.id } : {}),
        amount: arrowCount,
      })),
    }
  },
})

// ============================================================================
// #63 Malignant Growth: At the beginning of each opponent's draw step, that
//     player draws an additional card for each growth counter on this
//     enchantment, then this enchantment deals damage to the player equal to
//     the number of cards they drew this way.
// ============================================================================
const p65aMalignantGrowthDrawDamage = defineOp({
  op: 'p65aMalignantGrowthDrawDamage',
  decides: true,
  fields: { player: PLAYER_REF },
  execute(ctx, step, resume = {}) {
    const targetSeat = resolvePlayer(ctx, step.player)
    if (!targetSeat || targetSeat.isEliminated) return undefined
    if (resume.state?.__replDraw) {
      const res = runResumableDrawBatch(ctx, [], resume)
      if (res.decision) return res
      if (res.drawnCount > 0) {
        return { branch: [{ op: 'dealDamage', targetSeatId: targetSeat.id, amount: res.drawnCount }] }
      }
      return undefined
    }
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const srcCard = live?.card ?? (ctx.turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === ctx.stackObject.sourceCardId)?.card
    const growth = getCounterAmount(srcCard, 'growth')
    if (growth <= 0) return undefined
    const res = runResumableDrawBatch(ctx, [{ seatId: targetSeat.id, amount: growth }], {})
    if (res.decision) return res
    if (res.drawnCount > 0) {
      return { branch: [{ op: 'dealDamage', targetSeatId: targetSeat.id, amount: res.drawnCount }] }
    }
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 18. Dwarven Catapult (#71): deal X divided evenly, rounded down, among all creatures target opponent controls
// ---------------------------------------------------------------------------
const p65bDwarvenCatapult = defineOp({
  op: 'p65bDwarvenCatapult',
  fields: {
    player: PLAYER_REF,
    amount: QUANTITY,
  },
  execute(ctx, step) {
    const opp = resolvePlayer(ctx, step.player)
    if (!opp) return undefined
    const x = Math.max(0, evaluateQuantity(ctx, step.amount))
    const creatures = (opp.battlefieldCards ?? []).filter((perm) => {
      const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      return isCreature(perm, ch)
    })
    if (creatures.length === 0 || x <= 0) return undefined
    const each = Math.floor(x / creatures.length)
    if (each <= 0) return undefined
    return { branch: creatures.map((c) => ({ op: 'dealDamage', targetCardId: c.id, amount: each })) }
  },
  describe: () => 'deal X damage divided evenly rounded down among all creatures target opponent controls',
})

// ============================================================================
// 27. p65cScheduleSurgeToVictory — Surge to Victory: delayed trigger whenever
//     a creature you control deals combat damage to a player this turn, copy
//     the exiled card and may cast it without paying its mana cost
// ============================================================================
const p65cScheduleSurgeToVictory = defineOp({
  op: 'p65cScheduleSurgeToVictory',
  fields: { cardFrom: BINDING_NAME },
  execute(ctx, step) {
    const bound = [ctx.bindings?.[step.cardFrom]].flat().filter((e) => typeof e?.cardId === 'string')
    if (bound.length === 0) return undefined
    ctx.turnState.delayedTriggers ??= []
    ctx.turnState.delayedTriggers.push({
      id: randomUUID(),
      controllerSeatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId,
      sourceName: 'Surge to Victory',
      label: 'Copy the exiled card. You may cast the copy without paying its mana cost.',
      when: {
        events: ['damage-dealt'],
        combat: true,
        source: { types: ['Creature'], controller: 'you' },
        toPlayer: true,
      },
      repeat: 'thisTurn',
      expires: 'endOfTurn',
      bindings: { surgeExiled: bound },
      program: [{ op: 'p65cCastCardCopies', mode: 'fromBinding', cardsFrom: 'surgeExiled', free: true }],
      createdTurnNumber: ctx.turnState.turnNumber ?? 1,
    })
    return undefined
  },
  describe: () => 'schedule copying and casting the exiled spell whenever a creature you control deals combat damage to a player this turn',
})

// ---------------------------------------------------------------------------
// 43. Captain's Maneuver (#68): redirect next X damage from target 1 to target 2 this turn
// ---------------------------------------------------------------------------
const p65dCaptainsManeuver = defineOp({
  op: 'p65dCaptainsManeuver',
  fields: { amount: QUANTITY },
  execute(ctx, step) {
    const xVal = Math.max(0, Math.min(999, evaluateQuantity(ctx, step.amount) || 0))
    if (xVal <= 0) return undefined
    const targets = ctx.stackObject?.targets ?? []
    const fromTarget = targets[0]
    const toTarget = targets[1]
    if (!fromTarget || !toTarget) return undefined
    const fromMatch = typeof fromTarget.cardId === 'string'
      ? (findBattlefieldCard(ctx.seats, fromTarget.cardId) ? { targetCardId: fromTarget.cardId } : null)
      : Number.isSafeInteger(fromTarget.seatId)
        ? { targetSeatId: fromTarget.seatId } : null
    const toOp = typeof toTarget.cardId === 'string'
      ? (findBattlefieldCard(ctx.seats, toTarget.cardId) ? { type: 'redirectCard', cardId: toTarget.cardId } : null)
      : Number.isSafeInteger(toTarget.seatId)
        ? { type: 'redirectSeat', seatId: toTarget.seatId } : null
    if (!fromMatch || !toOp) return undefined
    const ts = ctx.turnState.nextEffectTimestamp ?? 1
    ctx.turnState.nextEffectTimestamp = ts + 1
    getRuntimeArray(ctx.turnState, 'replacementEffects').push({
      id: randomUUID(),
      sourceCardId: ctx.stackObject.sourceCardId,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      ...fromMatch,
      eventType: 'damage',
      duration: 'untilEndOfTurn',
      remainingAmount: xVal,
      operation: toOp,
      timestamp: ts,
    })
    return undefined
  },
  describe: () => 'redirect next X damage from first target to second target this turn',
})

// ---------------------------------------------------------------------------
// 36. Dragon's Fire (#54) & Monstrous Emergence (#56): deal beheld creature/card power (or fallback)
// ---------------------------------------------------------------------------
const p65dDealBeheldPowerDamage = defineOp({
  op: 'p65dDealBeheldPowerDamage',
  fields: {
    fallbackAmount: optional(integer({ min: 0, max: 99 })),
    target: OBJECT_SET,
  },
  execute(ctx, step) {
    const beheldEntry = (ctx.stackObject?.paidCosts ?? []).find((e) => e?.kind === 'behold' && Array.isArray(e.cards) && e.cards.length > 0)
    const beheldCard = beheldEntry?.cards?.[0]
    let amount = step.fallbackAmount ?? 0
    if (beheldCard && typeof beheldCard === 'object') {
      if (beheldCard.beheldFromZone === 'battlefield' && typeof beheldCard.id === 'string') {
        const live = findBattlefieldCard(ctx.seats, beheldCard.id)
        if (live && (live.card.battlefieldExits ?? 0) === (beheldCard.beheldExits ?? 0)) {
          const ch = deriveCardCharacteristics(live.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
          amount = Number.isFinite(Number(ch?.power)) ? Math.max(0, Number(ch.power)) : 0
        } else {
          const lki = (ctx.turnState?.lastKnownInformation ?? []).findLast((e) => e?.cardId === beheldCard.id)
          const p = lki?.characteristics?.power ?? beheldCard.power
          amount = Number.isFinite(Number(p)) ? Math.max(0, Number(p)) : 0
        }
      } else {
        amount = Number.isFinite(Number(beheldCard.power)) ? Math.max(0, Number(beheldCard.power)) : 0
      }
    }
    if (amount <= 0) return undefined
    const targets = resolveObjects(ctx, step.target)
    if (targets.length === 0) return undefined
    return {
      branch: targets.map((entry) => ({
        op: 'dealDamage',
        targetCardId: entry.card.id,
        amount,
      })),
    }
  },
  describe: () => 'deal damage equal to beheld creature/card power (or fallback) to target',
})

// ---------------------------------------------------------------------------
// 13. Mindblaze (#20): reveal target player's library; if exact count of named card, deal 8, then shuffle
// ---------------------------------------------------------------------------
const p65dMindblaze = defineOp({
  op: 'p65dMindblaze',
  decides: true,
  fields: {
    targetPlayer: PLAYER_REF,
    nameFrom: BINDING_NAME,
    numberFrom: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const target = resolvePlayer(ctx, step.targetPlayer)
    if (!target) return undefined
    if (resume.state?.__replDamage) {
      const res = runResumableDamageBatch(ctx, [], resume)
      if (res.decision) return res
      shuffleLibraryForEffect(target, ctx.events)
      return undefined
    }
    const rawName = ctx.bindings?.[step.nameFrom]?.value ?? ctx.bindings?.[step.nameFrom]
    const chosenName = typeof rawName === 'string' ? rawName.trim().toLowerCase() : ''
    const rawNum = ctx.bindings?.[step.numberFrom]?.value ?? ctx.bindings?.[step.numberFrom]
    const chosenNum = Number.isSafeInteger(rawNum) ? rawNum : 0
    const lib = target.mainDeck ?? []
    notePublicReveals(ctx.turnState, target.id, lib)
    ctx.events.push({ type: 'cards-revealed', seatId: target.id, cardIds: lib.map((c) => c.id) })
    let matches = 0
    for (const c of lib) {
      if (chosenName && String(c.name ?? '').trim().toLowerCase() === chosenName) matches += 1
    }
    if (chosenNum > 0 && matches === chosenNum) {
      const res = runResumableDamageBatch(ctx, [{ targetSeatId: target.id, amount: 8 }], {})
      if (res.decision) return res
    }
    shuffleLibraryForEffect(target, ctx.events)
    return undefined
  },
  describe: () => 'reveal library, deal 8 damage if exact count matches chosen name, then shuffle',
})

// ============================================================================
// #23 Mandate of Peace: End the combat phase (CR 724.2).
// ============================================================================
const p65eEndCombatPhase = defineOp({
  op: 'p65eEndCombatPhase',
  fields: {},
  execute(ctx) {
    const combatSteps = new Set(['beginningOfCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'])
    if (combatSteps.has(ctx.turnState.step)) {
      ctx.turnState.endCombatRequested = true
    }
    return undefined
  },
  describe: () => 'end the combat phase',
})

// ============================================================================
// #71 Fight or Flight:
//     At beginning of combat on each opponent's turn, separate all creatures
//     that player controls into two piles. Only creatures in the pile of their
//     choice can attack this turn.
// ============================================================================
const p65eFightOrFlight = defineOp({
  op: 'p65eFightOrFlight',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const active = ctx.seats.find((s) => s.id === ctx.turnState.activeSeatId && !s.isEliminated)
    if (!you || !active || active.id === you.id) return undefined
    const creatures = (active.battlefieldCards ?? []).filter((c) => {
      if (c.isPhasedOut === true) return false
      const ch = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      return isCreature(c, ch)
    })
    if (!resume?.state) {
      if (creatures.length === 0) {
        recordFightOrFlightAllowedAttackers(ctx.turnState, active.id, [])
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: 'Fight or Flight: Separate all creatures the active opponent controls into two piles. Choose the cards for Pile 1.',
          min: 0,
          max: creatures.length,
          options: creatures.map((c) => ({ id: c.id, name: c.name, seatId: active.id })),
        },
        state: { phase: 'split', activeSeatId: active.id, allIds: creatures.map((c) => c.id) },
      }
    }
    if (resume.state.phase === 'split') {
      const p1Set = new Set(selectedIdsFromAnswer(resume.answer))
      const pile1 = resume.state.allIds.filter((id) => p1Set.has(id))
      const pile2 = resume.state.allIds.filter((id) => !p1Set.has(id))
      const namesOf = (ids) => ids.map((id) => (active.battlefieldCards ?? []).find((c) => c.id === id)?.name ?? id).join(', ') || '(empty)'
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: active.id,
          prompt: 'Fight or Flight: Choose which pile of creatures can attack this turn.',
          options: [
            { value: 'pile1', label: `Pile 1: ${namesOf(pile1)}` },
            { value: 'pile2', label: `Pile 2: ${namesOf(pile2)}` },
          ],
        },
        state: { phase: 'choose', activeSeatId: active.id, pile1, pile2 },
      }
    }
    const chosen = resume.answer?.value === 'pile2' ? resume.state.pile2 : resume.state.pile1
    recordFightOrFlightAllowedAttackers(ctx.turnState, resume.state.activeSeatId, chosen)
    return undefined
  },
  describe: () => 'separate opponent creatures into two piles; only chosen pile can attack this turn',
})

// ============================================================================
// #62 Quicksmith Rebel:
//     Target artifact you control gains "{T}: This artifact deals 2 damage to
//     any target" for as long as you control this creature.
// ============================================================================
const p65eQuicksmithRebelGrant = defineOp({
  op: 'p65eQuicksmithRebelGrant',
  fields: { objects: OBJECT_SET },
  execute(ctx, step) {
    const youSeatId = ctx.stackObject.controllerSeatId
    const grantor = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!grantor || grantor.seat.id !== youSeatId) return undefined
    for (const entry of resolveObjects(ctx, step.objects)) {
      entry.card.p65eWhileYouControlGrantedActivated ??= []
      entry.card.p65eWhileYouControlGrantedActivated.push({
        grantorCardId: grantor.card.id,
        grantorExits: grantor.card.battlefieldExits ?? 0,
        grantorSeatId: youSeatId,
        targetExits: entry.card.battlefieldExits ?? 0,
        ability: {
          kind: 'ruleSequence',
          manaCost: { generic: 0 },
          tapCost: true,
          sacrificeSource: false,
          instructions: [{
            type: 'effectProgram',
            label: 'This artifact deals 2 damage to any target.',
            targets: [{ cardId: 'targetCard', seatId: 'targetSeat', requireAnyDamageTarget: true }],
            targetCardId: 'targetCard',
            targetSeatId: 'targetSeat',
            program: [{ op: 'dealDamage', amount: 2, targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' } }],
          }],
        },
      })
    }
    return undefined
  },
  describe: () => 'grant "{T}: Deal 2 damage to any target" while you control source',
})

// #61 Prisoner's Dilemma: Each opponent secretly chooses silence or snitch, then reveal and deal damage.
export const prisonersDilemma = defineOp({
  op: 'prisonersDilemma',
  decides: true,
  fields: {},
  execute(ctx, step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const opponents = (ctx.seats ?? []).filter((s) => s.id !== controllerSeatId && s.resumeToken && !s.isEliminated)
    if (opponents.length === 0) return undefined

    let state = resume.state
    if (!state) {
      state = { opponentIds: opponents.map((s) => s.id), choices: {} }
    } else if (state.askingSeatId !== undefined) {
      const val = resume.answer?.value === 'snitch' ? 'snitch' : 'silence'
      state = { ...state, choices: { ...state.choices, [state.askingSeatId]: val }, askingSeatId: undefined }
    }

    const nextId = state.opponentIds.find((id) => state.choices[id] === undefined)
    if (nextId !== undefined) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: nextId,
          prompt: 'Prisoner\'s Dilemma: secretly choose silence or snitch.',
          options: [
            { value: 'silence', label: 'Silence' },
            { value: 'snitch', label: 'Snitch' },
          ],
        },
        state: { ...state, askingSeatId: nextId },
      }
    }

    const allSilence = state.opponentIds.every((id) => state.choices[id] === 'silence')
    const allSnitch = state.opponentIds.every((id) => state.choices[id] === 'snitch')
    const steps = []
    for (const id of state.opponentIds) {
      const targetSeat = ctx.seats.find((s) => s.id === id && !s.isEliminated)
      if (!targetSeat) continue
      const amount = allSilence ? 4 : allSnitch ? 8 : (state.choices[id] === 'silence' ? 12 : 0)
      if (amount > 0) {
        steps.push({ op: 'dealDamage', targetSeatId: targetSeat.id, amount })
      }
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
  describe: () => 'each opponent secretly chooses silence or snitch and takes damage',
})

// ---------------------------------------------------------------------------
// 18. scheduleQuenchableFireUpkeep (Quenchable Fire)
// ---------------------------------------------------------------------------
export const scheduleQuenchableFireUpkeep = defineOp({
  op: 'scheduleQuenchableFireUpkeep',
  fields: {
    targetSeatId: optional(integer({ min: 1, max: 16 })),
    targetCardId: optional(string({ maxLength: 64 })),
    amount: integer({ min: 1, max: 99 }),
  },
  execute(ctx, step) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const payerSeatId = Number.isSafeInteger(step.targetSeatId)
      ? step.targetSeatId
      : findBattlefieldCard(ctx.seats, step.targetCardId)?.seat.id
    if (!Number.isSafeInteger(payerSeatId)) return undefined
    const id = randomUUID()
    // Register a special action / payment option before controller's next upkeep step.
    const pendingPayments = getRuntimeArray(ctx.turnState, 'pendingPayBeforeStepEffects')
    pendingPayments.push({
      id,
      controllerSeatId,
      payerSeatId,
      manaCost: { blue: 1 },
      paid: false,
      label: 'Quenchable Fire: Pay {U} before upkeep to prevent 3 additional damage.',
    })
    getRuntimeArray(ctx.turnState, 'delayedTriggers').push({
      id: randomUUID(),
      controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId,
      sourceName: ctx.stackObject.cardSnapshot?.name ?? 'Quenchable Fire',
      label: 'At the beginning of your next upkeep step, deal 3 damage unless {U} was paid before that step.',
      when: { events: ['turn-upkeep-begins'], seatId: controllerSeatId },
      createdTurnNumber: ctx.turnState.turnNumber,
      program: [{
        op: 'resolveQuenchableFireUpkeep',
        paymentId: id,
        amount: step.amount,
        ...(Number.isSafeInteger(step.targetSeatId) ? { targetSeatId: step.targetSeatId } : {}),
        ...(typeof step.targetCardId === 'string' ? { targetCardId: step.targetCardId } : {}),
      }],
      bindings: {},
    })
    return undefined
  },
  describe: () => 'schedule additional damage at next upkeep unless {U} is paid before that step',
})

// ============================================================================
// 15. Soul Burn (#74): Deal X damage and gain life capped by blackSpentOnX and pre-damage stat
// ============================================================================
export const soulBurnResolve = defineOp({
  op: 'soulBurnResolve',
  decides: true,
  fields: {
    targetCardId: optional(string({ maxLength: 64 })),
    targetSeatId: optional(integer({ min: 0, max: 99 })),
  },
  execute(ctx, step, resume = {}) {
    let blackOnX
    let preCap
    let items = []
    if (resume.state) {
      blackOnX = resume.state.blackOnX
      preCap = resume.state.preCap
    } else {
      const xVal = Math.max(0, Number.isSafeInteger(ctx.stackObject.xValue)
        ? ctx.stackObject.xValue
        : Number.isSafeInteger(ctx.stackObject.cardSnapshot?.spellXValue)
          ? ctx.stackObject.cardSnapshot.spellXValue
          : 0)
      blackOnX = Math.max(0, Number.isSafeInteger(ctx.stackObject.soulBurnBlackSpentOnX) ? ctx.stackObject.soulBurnBlackSpentOnX : 0)
      if (xVal <= 0) return undefined
      if (typeof step.targetCardId === 'string') {
        const found = findBattlefieldCard(ctx.seats, step.targetCardId)
        if (!found) return undefined
        const ch = deriveCardCharacteristics(found.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (/\bPlaneswalker\b/i.test(ch.typeLine ?? found.card.type_line ?? '')) {
          preCap = Math.max(0, Number.isSafeInteger(found.card.numberCounter) ? found.card.numberCounter : (Number(found.card.loyalty ?? 0) || 0))
        } else {
          preCap = Math.max(0, Number(ch.toughness ?? found.card.toughness ?? 0) || 0)
        }
        items = [{ targetCardId: step.targetCardId, amount: xVal }]
      } else if (Number.isSafeInteger(step.targetSeatId)) {
        const seat = ctx.seats.find((s) => s.id === step.targetSeatId && !s.isEliminated)
        if (!seat) return undefined
        preCap = Math.max(0, seat.lifeTotal ?? 0)
        items = [{ targetSeatId: step.targetSeatId, amount: xVal }]
      } else {
        return undefined
      }
    }
    const dmgRes = runResumableDamageBatch(ctx, items, resume, {
      outerState: { blackOnX, preCap },
    })
    if (dmgRes.decision) return dmgRes
    const dealt = (dmgRes.dealt ?? []).reduce((sum, e) => sum + e.amount, 0)
    const gain = Math.max(0, Math.min(dealt, blackOnX, preCap))
    if (gain > 0) {
      const ctrl = resolvePlayer(ctx, 'you')
      if (ctrl) {
        return { branch: [{ op: 'gainLife', players: { seat: ctrl.id }, amount: gain, failSilently: true }] }
      }
    }
    return undefined
  },
  describe: () => 'deal X damage and gain capped life for Soul Burn',
})

export const COMBAT_DAMAGE_TRIGGERS_AND_END_OPS = [
  p64fBuildersBaneDamage,
  p64fDamageOpponentsAndTheirBattles,
  p64fSteelHellkiteDestroy,
  p65aArcheryTrainingDamage,
  p65aMalignantGrowthDrawDamage,
  p65bDwarvenCatapult,
  p65cScheduleSurgeToVictory,
  p65dCaptainsManeuver,
  p65dDealBeheldPowerDamage,
  p65dMindblaze,
  p65eEndCombatPhase,
  p65eFightOrFlight,
  p65eQuicksmithRebelGrant,
  prisonersDilemma,
  scheduleQuenchableFireUpkeep,
  soulBurnResolve,
]
