// Comprehensive Rules domain effect operations: counters.

import { cardHasRule } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { clearCardAttachments, countBattlefieldExit, destroyPermanentForRules, getRuntimeArray } from '../../../rules-state.mjs'
import { replacedCounterAmount } from '../../../rules-state/counter-replacements.mjs'
import { adjustPermanentCounter, getCounterAmount, getPermanentCounterTypes } from '../../../rules-state/rules-counters.mjs'
import { exileUntilSourceLeavesForRules } from '../../../rules-state/rules-linked-exile.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { applyCounterPutMultiplier } from '../../domains/tokens-and-counters.mjs'
import { linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, liveSourceEntry, OBJECT_SET, resolveObjects } from '../../refs.mjs'
import { boolean, integer, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  isLostCheck,
  readBoundNumber,
  readBoundString,
  selectedIdsFromAnswer,
  targetCardIdsOf,
  typeHead,
} from './op-context-helpers.mjs'
import { addP65eCounter, cleanCardForLibrary, findExileCard, syncCounts } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

// ---------------------------------------------------------------------------
// 11. putCounterPerColor (Call the Spirit Dragons)
// ---------------------------------------------------------------------------
const FIVE_COLORS = [
  ['W', 'white'],
  ['U', 'blue'],
  ['B', 'black'],
  ['R', 'red'],
  ['G', 'green'],
]

function totalCountersOnPermanent(card) {
  if (!card) return 0
  let total = 0
  for (const counterType of getPermanentCounterTypes(card)) {
    total += Math.max(0, getCounterAmount(card, counterType))
  }
  return total
}

// ============================================================================
// #20 Kastral, the Windcrested (mode 1):
//     You may put a Bird creature card from your hand or graveyard onto the
//     battlefield with a finality counter on it.
// ============================================================================
const p65eKastralPutBird = defineOp({
  op: 'p65eKastralPutBird',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const isBirdCreature = (c) => /\bCreature\b/i.test(typeHead(c)) && /\bBird\b/i.test(String(c.type_line ?? ''))
    if (!resume?.state) {
      const candidates = [
        ...(you.handCards ?? []).filter(isBirdCreature).map((c) => ({ id: c.id, name: `${c.name} (hand)`, seatId: you.id })),
        ...(you.graveyardCards ?? []).filter(isBirdCreature).map((c) => ({ id: c.id, name: `${c.name} (graveyard)`, seatId: you.id })),
      ]
      if (candidates.length === 0) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: 'You may put a Bird creature card from your hand or graveyard onto the battlefield with a finality counter on it.',
          min: 0,
          max: 1,
          options: candidates,
        },
        state: { phase: 'pick' },
      }
    }
    const [pickedId] = selectedIdsFromAnswer(resume.answer)
    if (!pickedId) return undefined
    let card = null
    let fromZone = null
    const hIdx = (you.handCards ?? []).findIndex((c) => c.id === pickedId)
    if (hIdx >= 0) {
      ;[card] = you.handCards.splice(hIdx, 1)
      fromZone = 'hand'
    } else {
      const gIdx = (you.graveyardCards ?? []).findIndex((c) => c.id === pickedId)
      if (gIdx >= 0) {
        ;[card] = you.graveyardCards.splice(gIdx, 1)
        fromZone = 'graveyard'
      }
    }
    if (!card) return undefined
    syncCounts(you)
    putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, you, card, ctx.events, fromZone)
    const entered = findBattlefieldCard(ctx.seats, card.id)
    if (entered) {
      addP65eCounter(ctx, entered.card.id, 'finality', 1)
    }
    return undefined
  },
  describe: () => 'optionally put a Bird creature from hand or graveyard onto battlefield with finality counter',
})

// ============================================================================
// #21 Lagrella, the Magpie:
//     Exile any number of other target creatures controlled by different players
//     until Lagrella leaves the battlefield. When an exiled card enters under
//     your control this way, put two +1/+1 counters on it.
// ============================================================================
const p65eLagrellaExile = defineOp({
  op: 'p65eLagrellaExile',
  fields: {},
  execute(ctx) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (!source) return undefined
    const targetIds = targetCardIdsOf(ctx)
    for (const id of targetIds) {
      if (id === source.id) continue
      const entry = findBattlefieldCard(ctx.seats, id)
      if (!entry) continue
      const err = exileUntilSourceLeavesForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        targetCardId: entry.card.id,
        anyPermanent: true,
      }, ctx.events)
      if (!err) {
        const exiled = findExileCard(ctx.seats, entry.card.id)
        if (exiled) {
          exiled.card.p65eLagrellaReturnControllerSeatId = ctx.stackObject.controllerSeatId
        }
      }
    }
    return undefined
  },
  describe: () => 'exile target creatures until Lagrella leaves with +1/+1 counter return mark',
})

const p65fAddCounterIfCastFromGraveyard = defineOp({
  op: 'p65fAddCounterIfCastFromGraveyard',
  fields: { counterType: string({ maxLength: 40 }), amount: integer({ min: 1, max: 20 }) },
  execute(ctx, step) {
    const live = liveSourceEntry(ctx)
    const targetCard = live?.card ?? (ctx.stackObject?.kind === 'spell' ? ctx.stackObject.cardSnapshot : null)
    if (!targetCard) return undefined
    const fromGy = ctx.stackObject?.sourceZone === 'graveyard'
      || ctx.stackObject?.castFromZone === 'graveyard'
      || ctx.stackObject?.castOriginZone === 'graveyard'
      || targetCard?.castFromZone === 'graveyard'
    if (!fromGy) return undefined
    if (live) {
      adjustPermanentCounter(live.card, step.counterType, step.amount)
      ctx.events.push({
        type: 'counter-added',
        cardId: live.card.id,
        seatId: live.seat.id,
        counterType: step.counterType,
        amount: step.amount,
      })
    } else if (step.counterType === '+1/+1') {
      ctx.stackObject.entryPlusOneCounters = Math.min(999, (ctx.stackObject.entryPlusOneCounters ?? 0) + step.amount)
    } else {
      ctx.stackObject.selfCastEntryCounters = [
        ...(ctx.stackObject.selfCastEntryCounters ?? []),
        { counterType: step.counterType, amount: step.amount },
      ]
    }
    return undefined
  },
  describe: () => 'add counter if cast from graveyard',
})

// ---------------------------------------------------------------------------
// 6. #12 Etched Host Doombringer: battle defense counter mode
// ---------------------------------------------------------------------------
const p65fEtchedHostBattle = defineOp({
  op: 'p65fEtchedHostBattle',
  fields: {
    targetCardId: string({ maxLength: 64 }),
    amount: integer({ min: 1, max: 20 }),
  },
  execute(ctx, step) {
    const found = findBattlefieldCard(ctx.seats, step.targetCardId)
    if (!found) return undefined
    const card = found.card
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const protector = Number.isSafeInteger(card.battleProtectorSeatId)
      ? card.battleProtectorSeatId
      : found.seat.id
    const current = Number.isSafeInteger(card.defenseCounters)
      ? card.defenseCounters
      : Number.parseInt(String(card.defense ?? card.card_faces?.[0]?.defense ?? '0'), 10) || 0
    if (protector !== controllerSeatId) {
      const next = Math.max(0, current - step.amount)
      const removed = current - next
      card.defenseCounters = next
      card.showDefenseCounters = true
      if (removed > 0) {
        ctx.events.push({
          type: 'counter-removed',
          cardId: card.id,
          seatId: found.seat.id,
          counterType: 'defense',
          amount: removed,
          remaining: next,
        })
      }
    } else {
      const next = current + step.amount
      card.defenseCounters = next
      card.showDefenseCounters = true
      ctx.events.push({
        type: 'counter-added',
        cardId: card.id,
        seatId: found.seat.id,
        counterType: 'defense',
        amount: step.amount,
      })
    }
    return undefined
  },
  describe: () => 'remove or add defense counters based on battle protector',
})

// ---------------------------------------------------------------------------
// 5. Pay variable energy (#18 Localized Destruction, #19 Vault 112, #46 Wheel of Potential)
// ---------------------------------------------------------------------------
export const payVariableEnergy = defineOp({
  op: 'payVariableEnergy',
  decides: true,
  fields: {
    min: optional(integer({ min: 0, max: 1 })),
    optional: optional(boolean()),
    prompt: string({ maxLength: 200 }),
    bind: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) {
      ctx.bindings[step.bind] = { value: 0 }
      return undefined
    }
    const have = Math.max(0, Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0)
    const minChoice = step.optional === true ? 0 : (step.min ?? 0)
    if (have < (step.min ?? 0) || have === 0) {
      ctx.bindings[step.bind] = { value: 0 }
      return undefined
    }
    if (resume.state) {
      const raw = Number(resume.answer?.value ?? 0)
      const paid = Number.isSafeInteger(raw) ? Math.max(0, Math.min(have, raw)) : 0
      if (paid > 0) {
        seat.energyCounters = have - paid
        ctx.events.push({ type: 'counter-removed', seatId: seat.id, counterType: 'energy', amount: paid })
      }
      ctx.bindings[step.bind] = { value: paid }
      return undefined
    }
    return {
      decision: {
        type: 'chooseNumber',
        chooserSeatId: seat.id,
        prompt: step.prompt,
        min: minChoice,
        max: have,
      },
      state: { payVariableEnergy: true },
    }
  },
  describe: () => 'pay variable energy',
})

// ---------------------------------------------------------------------------
// 20. Phyrexian Devourer: exile top card of library & put MV +1/+1 counters on source
// ---------------------------------------------------------------------------
export const phyrexianDevourerExileTop = defineOp({
  op: 'phyrexianDevourerExileTop',
  fields: {},
  execute(ctx) {
    const live = liveSourceEntry(ctx)
    const exiledMv = ctx.stackObject?.exiledTopLibraryManaValue
    if (!live || !Number.isSafeInteger(exiledMv) || exiledMv <= 0) return undefined
    adjustPermanentCounter(live.card, '+1/+1', exiledMv)
    ctx.events.push({
      type: 'counter-added',
      cardId: live.card.id,
      seatId: live.seat.id,
      counterType: '+1/+1',
      amount: exiledMv,
    })
    return undefined
  },
  describe: () => 'put +1/+1 counters equal to exiled card mana value on source',
})

// ---------------------------------------------------------------------------
// 23. proliferateXTimes (Tam, the Possibility)
// ---------------------------------------------------------------------------
export const proliferateXTimes = defineOp({
  op: 'proliferateXTimes',
  decides: true,
  fields: {
    times: QUANTITY,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    let remaining = resume.state?.remaining ?? Math.max(0, Math.min(50, evaluateQuantity(ctx, step.times)))
    if (resume.state?.stage === 'chosen' && resume.answer) {
      const putter = controller.id
      const chosenIds = new Set(resume.answer.cardIds ?? [])
      for (const seat of ctx.seats) {
        for (const card of seat.battlefieldCards ?? []) {
          if (!chosenIds.has(card.id)) continue
          for (const counterType of getPermanentCounterTypes(card)) {
            const added = adjustPermanentCounter(card, counterType, replacedCounterAmount(ctx.seats, ctx.turnState, seat, card, counterType, 1, { putterSeatId: putter }).amount)
            if (added > 0) ctx.events.push({ type: 'counter-added', cardId: card.id, seatId: seat.id, counterType, amount: added })
          }
        }
      }
      ctx.events.push({ type: 'proliferate-resolved', seatId: controller.id })
      remaining -= 1
    }
    if (remaining <= 0) return undefined
    const candidates = ctx.seats.flatMap((s) => (s.battlefieldCards ?? [])
      .filter((c) => getPermanentCounterTypes(c).length > 0)
      .map((c) => ({ id: c.id, name: c.name, seatId: s.id })))
    if (candidates.length === 0) {
      for (let i = 0; i < remaining; i += 1) {
        ctx.events.push({ type: 'proliferate-resolved', seatId: controller.id })
      }
      return undefined
    }
    return {
      decision: {
        type: 'chooseObjects',
        chooserSeatId: controller.id,
        prompt: `Proliferate (${remaining} remaining): choose any number of permanents with counters on them.`,
        min: 0,
        max: candidates.length,
        options: candidates,
      },
      state: { stage: 'chosen', remaining },
    }
  },
  describe: () => 'proliferate X times',
})

export const putCounterPerColor = defineOp({
  op: 'putCounterPerColor',
  decides: true,
  fields: {
    subtype: string({ maxLength: 40 }),
    winIfDistinctCount: optional(integer({ min: 1, max: 10 })),
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined

    let colorIndex = resume.state?.colorIndex ?? 0
    const chosenIds = new Set(resume.state?.chosenIds ?? [])

    const placeCounter = (cardId) => {
      const entry = findBattlefieldCard(ctx.seats, cardId)
      if (!entry) return
      const amount = applyCounterPutMultiplier(ctx.seats, ctx.turnState, controller.id, 1, cardHasRule, isLostCheck)
      if (amount > 0) {
        adjustPermanentCounter(entry.card, '+1/+1', amount)
        ctx.events.push({ type: 'counter-added', cardId: entry.card.id, seatId: entry.seat.id, counterType: '+1/+1', amount })
        chosenIds.add(entry.card.id)
      }
    }

    if (resume.answer) {
      const picked = resume.answer.cardIds?.[0] ?? resume.answer.value
      if (typeof picked === 'string') placeCounter(picked)
      colorIndex += 1
    }

    while (colorIndex < FIVE_COLORS.length) {
      const [code, colorName] = FIVE_COLORS[colorIndex]
      const matching = (controller.battlefieldCards ?? []).filter((card) => {
        const chars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        const hasSubtype = new RegExp(`\\b${step.subtype}\\b`, 'i').test(chars.typeLine ?? '')
        const hasColor = (chars.colors ?? []).includes(code)
        return hasSubtype && hasColor
      })
      if (matching.length === 0) {
        colorIndex += 1
        continue
      }
      if (matching.length === 1) {
        placeCounter(matching[0].id)
        colorIndex += 1
        continue
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: `Choose a ${colorName} ${step.subtype} you control to put a +1/+1 counter on.`,
          min: 1,
          max: 1,
          options: matching.map((c) => ({ id: c.id, name: c.name, seatId: controller.id })),
        },
        state: { colorIndex, chosenIds: [...chosenIds] },
      }
    }

    if (Number.isSafeInteger(step.winIfDistinctCount) && chosenIds.size >= step.winIfDistinctCount) {
      ctx.turnState.winnerSeatId = controller.id
      ctx.events.push({ type: 'player-won-game', seatId: controller.id, reason: ctx.stackObject.cardSnapshot?.name ?? 'Effect' })
    }
    return undefined
  },
  describe: () => 'put a +1/+1 counter on a matching permanent of each color',
})

// ---------------------------------------------------------------------------
// 16. removeAllCountersOfKindGlobal (Corrosion LTB)
// ---------------------------------------------------------------------------
export const removeAllCountersOfKindGlobal = defineOp({
  op: 'removeAllCountersOfKindGlobal',
  fields: {
    counterType: string({ maxLength: 40 }),
  },
  execute(ctx, step) {
    for (const seat of ctx.seats) {
      for (const card of seat.battlefieldCards ?? []) {
        const cur = getCounterAmount(card, step.counterType)
        if (cur > 0) {
          adjustPermanentCounter(card, step.counterType, -cur)
          ctx.events.push({ type: 'counter-removed', cardId: card.id, seatId: seat.id, counterType: step.counterType, amount: cur })
        }
      }
    }
    return undefined
  },
  describe: (step) => `remove all ${step.counterType} counters from all permanents`,
})

// Op: `removeCounterFromExiled` — remove N counters of a type from a bound exiled card (e.g. Uvilda refine counters).
export const removeCounterFromExiled = defineOp({
  op: 'removeCounterFromExiled',
  fields: {
    cardFrom: BINDING_NAME,
    counterType: string({ maxLength: 40 }),
    amount: optional(integer({ min: 1, max: 20 })),
    bindRemaining: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const raw = ctx.bindings?.[step.cardFrom]
    const entry = Array.isArray(raw) ? raw[0] : raw
    const cardId = typeof entry === 'string' ? entry : entry?.cardId
    const removeAmt = step.amount ?? 1
    let remaining = -1
    for (const seat of ctx.seats ?? []) {
      const card = (seat.exileCards ?? []).find((item) => item.id === cardId)
      if (!card) continue
      const current = Number.isSafeInteger(card.counters?.[step.counterType]) ? card.counters[step.counterType] : 0
      const removed = Math.min(current, removeAmt)
      remaining = Math.max(0, current - removed)
      if (removed > 0) {
        card.counters = { ...(card.counters ?? {}) }
        if (remaining === 0) delete card.counters[step.counterType]
        else card.counters[step.counterType] = remaining
        ctx.events.push({ type: 'counter-removed', cardId: card.id, seatId: seat.id, counterType: step.counterType, amount: removed, inExile: true })
      }
      break
    }
    if (step.bindRemaining !== undefined) {
      ctx.bindings[step.bindRemaining] = { value: remaining }
    }
    return undefined
  },
  describe: (step) => `remove ${step.counterType} counter from exiled card`,
})

// ---------------------------------------------------------------------------
// 12. removeCounterFromExiledCard (Mari, the Killing Quill & Darigaaz Reincarnated)
// ---------------------------------------------------------------------------
export const removeCounterFromExiledCard = defineOp({
  op: 'removeCounterFromExiledCard',
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    fromSource: optional(boolean()),
    counterType: string({ maxLength: 40 }),
    amount: optional(QUANTITY),
    bindRemoved: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const bound = step.cardFrom ? ctx.bindings?.[step.cardFrom] : null
    const first = Array.isArray(bound) ? bound[0] : bound
    const cardId = step.fromSource === true
      ? ctx.stackObject?.sourceCardId
      : (step.card ?? (typeof first === 'string' ? first : first?.cardId ?? first?.value))
    if (typeof cardId !== 'string') return undefined
    const amount = step.amount !== undefined ? Math.max(0, evaluateQuantity(ctx, step.amount)) : 1
    if (amount <= 0) return undefined
    for (const seat of ctx.seats) {
      const card = (seat.exileCards ?? []).find((c) => c.id === cardId)
      if (!card) continue
      const cur = getCounterAmount(card, step.counterType)
      const removed = Math.min(cur, amount)
      if (removed > 0) {
        adjustPermanentCounter(card, step.counterType, -removed)
        ctx.events.push({
          type: 'counter-removed',
          cardId: card.id,
          seatId: seat.id,
          zone: 'exile',
          counterType: step.counterType,
          amount: removed,
          remaining: getCounterAmount(card, step.counterType),
        })
      }
      if (step.bindRemoved) ctx.bindings[step.bindRemoved] = { amount: removed }
      return undefined
    }
    if (step.bindRemoved) ctx.bindings[step.bindRemoved] = { amount: 0 }
    return undefined
  },
  describe: (step) => `remove ${step.counterType} counter(s) from an exiled card`,
})

// #27 Venser's Diffusion: Return target nonland permanent or suspended card to its owner's hand.
export const returnPermanentOrSuspendedToHand = defineOp({
  op: 'returnPermanentOrSuspendedToHand',
  fields: {
    card: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const bf = findBattlefieldCard(ctx.seats, step.card)
    if (bf) {
      const { card, seat } = bf
      const idx = seat.battlefieldCards.findIndex((c) => c.id === card.id)
      if (idx !== -1) {
        clearCardAttachments(ctx.seats, card.id)
        countBattlefieldExit(card)
        seat.battlefieldCards.splice(idx, 1)
        seat.battlefieldCount = seat.battlefieldCards.length
        const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
        const owner = ctx.seats.find((s) => s.id === ownerSeatId) ?? seat
        if (card.isToken !== true) {
          owner.handCards ??= []
          owner.handCards.push(cleanCardForLibrary(card))
          owner.handCount = owner.handCards.length
        }
        ctx.events.push({
          type: 'permanent-returned',
          cardId: card.id,
          seatId: seat.id,
          ownerSeatId: owner.id,
          cardName: card.name,
        })
      }
      return undefined
    }
    for (const seat of ctx.seats) {
      const idx = (seat.exileCards ?? []).findIndex((c) => c.id === step.card)
      if (idx === -1) continue
      const [card] = seat.exileCards.splice(idx, 1)
      seat.exileCount = seat.exileCards.length
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      const owner = ctx.seats.find((s) => s.id === ownerSeatId) ?? seat
      const cleaned = cleanCardForLibrary(card)
      delete cleaned.exiledFaceDown
      delete cleaned.exiledWithCardId
      delete cleaned.isSuspended
      delete cleaned.landImpulsePermission
      owner.handCards ??= []
      owner.handCards.push(cleaned)
      owner.handCount = owner.handCards.length
      return undefined
    }
    return undefined
  },
  describe: () => "return permanent or suspended card to owner's hand",
})

// ---------------------------------------------------------------------------
// 26. sinEntryRemoveCounters (Sin, Unending Cataclysm)
// ---------------------------------------------------------------------------
export const sinEntryRemoveCounters = defineOp({
  op: 'sinEntryRemoveCounters',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (resume.answer) {
      const chosenIds = new Set(resume.answer.cardIds ?? [])
      let removedTotal = 0
      for (const seat of ctx.seats) {
        for (const card of seat.battlefieldCards ?? []) {
          if (!chosenIds.has(card.id)) continue
          for (const counterType of [...getPermanentCounterTypes(card)]) {
            const cur = getCounterAmount(card, counterType)
            if (cur > 0) {
              adjustPermanentCounter(card, counterType, -cur)
              removedTotal += cur
              ctx.events.push({ type: 'counter-removed', cardId: card.id, seatId: seat.id, counterType, amount: cur })
            }
          }
        }
      }
      if (removedTotal > 0) {
        ctx.stackObject.entryPlusOneCounters = (ctx.stackObject.entryPlusOneCounters ?? 0) + removedTotal * 2
      }
      return undefined
    }
    const candidates = ctx.seats.flatMap((s) => (s.battlefieldCards ?? [])
      .filter((c) => {
        const tl = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).typeLine ?? c.type_line ?? ''
        return /\b(?:Artifact|Creature|Enchantment)\b/i.test(tl) && getPermanentCounterTypes(c).length > 0
      })
      .map((c) => ({ id: c.id, name: c.name, seatId: s.id })))
    if (candidates.length === 0) return undefined
    return {
      decision: {
        type: 'chooseObjects',
        chooserSeatId: controller.id,
        prompt: 'Choose any number of artifacts, creatures, and enchantments to remove all counters from.',
        min: 0,
        max: candidates.length,
        options: candidates,
      },
      state: {},
    }
  },
  describe: () => 'remove all counters from chosen artifacts, creatures, and enchantments as enters',
})

export const COUNTERS_PROLIFERATE_AND_ENERGY_OPS = [
  p65eKastralPutBird,
  p65eLagrellaExile,
  p65fAddCounterIfCastFromGraveyard,
  p65fEtchedHostBattle,
  payVariableEnergy,
  phyrexianDevourerExileTop,
  proliferateXTimes,
  putCounterPerColor,
  removeAllCountersOfKindGlobal,
  removeCounterFromExiled,
  removeCounterFromExiledCard,
  returnPermanentOrSuspendedToHand,
  sinEntryRemoveCounters,
]
