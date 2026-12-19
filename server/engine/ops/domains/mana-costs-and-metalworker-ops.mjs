// Comprehensive Rules domain effect operations: mana-and-costs.

import { getCardRuleDefinition } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { moveCardToHand } from '../../../table/card-movement.mjs'
import { parsePrintedManaCost } from '../../domains/cost-and-static-modifiers.mjs'
import { recordPlayerBend } from '../../domains/mana-rules.mjs'
import { isExiledWithObject } from '../../exile-and-escape-helpers.mjs'
import { matchesObject } from '../../filters.mjs'
import { WATERBEND_HELPER_FILTER } from '../../mana-ability-helpers.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { CARD_TYPES, cardManaValue, readBoundCardIds, typeHead } from './op-context-helpers.mjs'
import { findExileCard, findGraveyardCard, syncCounts } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function cardTypesOf(card) {
  const head = typeHead(card)
  return CARD_TYPES.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(head))
}

// ============================================================================
// #40 Holistic Wisdom:
//     Return target card from your graveyard to your hand if it shares a card
//     type with the card exiled from your hand as part of the activation cost.
// ============================================================================
const p65eHolisticWisdom = defineOp({
  op: 'p65eHolisticWisdom',
  fields: { card: string({ maxLength: 80 }) },
  execute(ctx, step) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const gyFound = findGraveyardCard(ctx.seats, step.card)
    if (!gyFound || gyFound.seat.id !== you.id) return undefined
    const paidCards = [
      ...(Array.isArray(ctx.stackObject.paidCosts)
        ? ctx.stackObject.paidCosts.flatMap((entry) => (Array.isArray(entry?.cards) ? entry.cards : []))
        : []),
      ...(Array.isArray(ctx.stackObject.paidCostCards) ? ctx.stackObject.paidCostCards : []),
    ]
    const paidTypes = new Set()
    for (const e of paidCards) {
      if (typeof e === 'string') {
        const ex = findExileCard(ctx.seats, e)?.card
        if (ex) for (const t of cardTypesOf(ex)) paidTypes.add(t)
      } else if (e && typeof e === 'object') {
        if (typeof e.type_line === 'string') {
          for (const t of cardTypesOf(e)) paidTypes.add(t)
        }
        const id = e.cardId ?? e.id
        if (typeof id === 'string') {
          const ex = findExileCard(ctx.seats, id)?.card
          if (ex) for (const t of cardTypesOf(ex)) paidTypes.add(t)
        }
      }
    }
    const targetTypes = cardTypesOf(gyFound.card)
    if (!targetTypes.some((t) => paidTypes.has(t))) return undefined
    moveCardToHand(ctx.seats, { id: gyFound.card.id, sourceZone: 'graveyard', sourceSeatId: you.id, targetSeatId: you.id })
    ctx.events.push({ type: 'card-returned-to-hand', seatId: you.id, cardId: gyFound.card.id })
    return undefined
  },
  describe: () => 'return target graveyard card if it shares a card type with exiled hand cost card',
})

const p65fCheckCreatureManaCost = defineOp({
  op: 'p65fCheckCreatureManaCost',
  fields: {
    player: PLAYER_REF,
    cardFrom: BINDING_NAME,
    bindCanPay: BINDING_NAME,
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    const [cardId] = readBoundCardIds(ctx, step.cardFrom)
    const found = cardId ? findBattlefieldCard(ctx.seats, cardId) : null
    if (!seat || !found) { ctx.bindings[step.bindCanPay] = { value: 0 }; return undefined }
    const cost = parsePrintedManaCost(found.card.mana_cost ?? found.card.card_faces?.[0]?.mana_cost ?? '')
    const payment = getManaPayment(seat, cost, null, false, false, ctx.seats)
    ctx.bindings[step.bindCanPay] = { value: payment ? 1 : 0 }
    return undefined
  },
  describe: () => "check whether player can pay creature's mana cost",
})

const p65fPayCreatureManaCost = defineOp({
  op: 'p65fPayCreatureManaCost',
  fields: {
    player: PLAYER_REF,
    cardFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    const [cardId] = readBoundCardIds(ctx, step.cardFrom)
    const found = cardId ? findBattlefieldCard(ctx.seats, cardId) : null
    if (!seat || !found) return undefined
    const cost = parsePrintedManaCost(found.card.mana_cost ?? found.card.card_faces?.[0]?.mana_cost ?? '')
    const payment = getManaPayment(seat, cost, null, false, false, ctx.seats)
    if (payment) spendManaPayment(seat, payment)
    return undefined
  },
  describe: () => "pay creature's mana cost",
})

// ---------------------------------------------------------------------------
// 6. Pay Waterbend {N} in resolution (#86 The Unagi of Kyoshi Island — Ward—Waterbend {4})
// ---------------------------------------------------------------------------
export const payWaterbend = defineOp({
  op: 'payWaterbend',
  decides: true,
  fields: {
    payer: PLAYER_REF,
    amount: QUANTITY,
    prompt: string({ maxLength: 200 }),
    bind: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const payer = resolvePlayer(ctx, step.payer)
    ctx.bindings[step.bind] = { value: 0 }
    if (!payer) return undefined
    const amount = Math.max(0, Math.min(20, evaluateQuantity(ctx, step.amount)))
    const helpers = (payer.battlefieldCards ?? []).filter((card) =>
      (card.rotation ?? 0) === 0
      && matchesObject(ctx, card, payer, WATERBEND_HELPER_FILTER))
    const canPayWith = (count) => {
      const rem = Math.max(0, amount - count)
      return rem === 0 || Boolean(getManaPayment(payer, { generic: rem }, undefined, false, false, ctx.seats))
    }
    const maxHelpers = Math.min(amount, helpers.length)
    const canPayAtAll = canPayWith(maxHelpers)
    const state = resume.state?.payWaterbend ?? { phase: 'chooseHelpers', helperIds: [] }

    if (resume.state) {
      if (state.phase === 'chooseHelpers') {
        if (resume.answer?.value === 'decline' || (Array.isArray(resume.answer?.cardIds) && resume.answer.declined === true)) {
          ctx.bindings[step.bind] = { value: 0 }
          return undefined
        }
        const chosenIds = Array.isArray(resume.answer?.cardIds)
          ? [...new Set(resume.answer.cardIds)].filter((id) => helpers.some((h) => h.id === id)).slice(0, amount)
          : []
        const rem = Math.max(0, amount - chosenIds.length)
        const payment = rem === 0 ? {} : getManaPayment(payer, { generic: rem }, undefined, false, false, ctx.seats)
        if (!payment) {
          ctx.bindings[step.bind] = { value: 0 }
          return undefined
        }
        if (rem > 0) spendManaPayment(payer, payment)
        for (const id of chosenIds) {
          const card = helpers.find((h) => h.id === id)
          if (card) {
            card.rotation = 90
            ctx.events.push({ type: 'permanent-tapped', cardId: card.id, seatId: payer.id })
          }
        }
        recordPlayerBend(ctx.turnState, payer.id, 'waterbend', ctx.events)
        ctx.bindings[step.bind] = { value: 1 }
        return undefined
      }
      if (state.phase === 'payOnly') {
        if (resume.answer?.value === 'pay' && canPayWith(0)) {
          const payment = amount === 0 ? {} : getManaPayment(payer, { generic: amount }, undefined, false, false, ctx.seats)
          if (payment) {
            if (amount > 0) spendManaPayment(payer, payment)
            recordPlayerBend(ctx.turnState, payer.id, 'waterbend', ctx.events)
            ctx.bindings[step.bind] = { value: 1 }
          }
        }
        return undefined
      }
    }

    if (!canPayAtAll) {
      return {
        decision: {
          type: 'payCost',
          chooserSeatId: payer.id,
          prompt: step.prompt,
          mana: { generic: amount },
          canPay: false,
          payLabel: `Waterbend {${amount}}`,
          declineLabel: 'Decline',
        },
        state: { payWaterbend: { phase: 'payOnly', helperIds: [] } },
      }
    }
    if (helpers.length === 0) {
      return {
        decision: {
          type: 'payCost',
          chooserSeatId: payer.id,
          prompt: step.prompt,
          mana: { generic: amount },
          canPay: true,
          payLabel: `Waterbend {${amount}}`,
          declineLabel: 'Decline',
        },
        state: { payWaterbend: { phase: 'payOnly', helperIds: [] } },
      }
    }
    return {
      decision: {
        type: 'chooseObjects',
        chooserSeatId: payer.id,
        prompt: step.prompt,
        min: 0,
        max: maxHelpers,
        optional: true,
        options: helpers.map((card) => ({ id: card.id, name: String(card.name ?? 'Permanent').slice(0, 200), seatId: payer.id })),
      },
      state: { payWaterbend: { phase: 'chooseHelpers', helperIds: [] } },
    }
  },
  describe: () => 'pay waterbend cost',
})

// ---------------------------------------------------------------------------
// 21. Brilliant Ultimatum: interactive play/cast from chosen exiled pile during resolution
// ---------------------------------------------------------------------------
export const playFromExiledPile = defineOp({
  op: 'playFromExiledPile',
  decides: true,
  fields: {
    pileFrom: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const state = resume.state ?? {
      remainingIds: (Array.isArray(ctx.bindings?.[step.pileFrom]) ? ctx.bindings[step.pileFrom] : [])
        .map((e) => e?.cardId ?? e?.value).filter((id) => typeof id === 'string'),
    }
    if (resume.state && resume.answer?.value && resume.answer.value !== '__done__') {
      const pickedId = resume.answer.value
      state.remainingIds = state.remainingIds.filter((id) => id !== pickedId)
      const exIdx = (controller.exileCards ?? []).findIndex((c) => c.id === pickedId)
      if (exIdx >= 0) {
        const card = controller.exileCards[exIdx]
        if (/\bLand\b/i.test((card.type_line ?? '').split('—', 1)[0])) {
          const played = controller.landsPlayedThisTurn ?? 0
          const maxLands = controller.maxLandPlaysThisTurn ?? 1
          if (played < maxLands) {
            controller.exileCards.splice(exIdx, 1)
            controller.exileCount = controller.exileCards.length
            controller.landsPlayedThisTurn = played + 1
            putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events)
            ctx.events.push({ type: 'land-played', seatId: controller.id, cardId: card.id, cardName: card.name })
          }
        } else {
          // Cast free spell onto stack (will resolve after Brilliant Ultimatum finishes!)
          controller.exileCards.splice(exIdx, 1)
          controller.exileCount = controller.exileCards.length
          const tl = String(card.type_line ?? '').split('—', 1)[0]
          const permType = /\bCreature\b/i.test(tl) ? 'creature'
            : /\bPlaneswalker\b/i.test(tl) ? 'planeswalker'
              : /\bArtifact\b/i.test(tl) ? 'artifact'
                : /\bEnchantment\b/i.test(tl) ? 'enchantment'
                  : /\bBattle\b/i.test(tl) ? 'battle' : undefined
          const spellDef = getCardRuleDefinition(card)
          const rawSpell = spellDef?.spell ?? spellDef?.permanentSpell
          const instructions = Array.isArray(rawSpell?.instructions) ? structuredClone(rawSpell.instructions) : []
          const stackItem = {
            id: randomUUID(),
            kind: 'spell',
            controllerSeatId: controller.id,
            ownerSeatId: card.ownerSeatId ?? controller.id,
            sourceCardId: card.id,
            sourceZone: 'exile',
            cardSnapshot: structuredClone(card),
            freeCast: true,
            ...(permType ? { permanentType: permType } : {}),
            instructions,
          }
          ctx.turnState.stack ??= []
          ctx.turnState.stack.push(stackItem)
          ctx.events.push({
            type: 'spell-cast',
            seatId: controller.id,
            cardId: card.id,
            cardName: card.name,
            typeLine: card.type_line ?? '',
            fromZone: 'exile',
            stackObjectId: stackItem.id,
          })
        }
      }
    } else if (resume.answer?.value === '__done__') {
      return undefined
    }
    // Filter remaining to cards still in exile
    const available = state.remainingIds
      .map((id) => (controller.exileCards ?? []).find((c) => c.id === id))
      .filter(Boolean)
      .filter((c) => {
        if (/\bLand\b/i.test((c.type_line ?? '').split('—', 1)[0])) {
          return (controller.landsPlayedThisTurn ?? 0) < (controller.maxLandPlaysThisTurn ?? 1)
        }
        return true
      })
    if (available.length === 0) return undefined
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: 'Choose a card from the pile to play or cast without paying its mana cost, or finish.',
        options: [
          ...available.map((c) => ({ value: c.id, label: c.name })),
          { value: '__done__', label: 'Done' },
        ],
      },
      state: { remainingIds: available.map((c) => c.id) },
    }
  },
  describe: () => 'play lands and cast spells without paying mana costs from the chosen exiled pile',
})

export const MANA_COSTS_AND_METALWORKER_OPS = [
  p65eHolisticWisdom,
  p65fCheckCreatureManaCost,
  p65fPayCreatureManaCost,
  payWaterbend,
  playFromExiledPile,
]
