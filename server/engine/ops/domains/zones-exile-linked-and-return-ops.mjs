// Comprehensive Rules domain effect operations: zones-exile.

import { deriveCardCharacteristics, findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import {
  changeLifeTotalForRules,
  clearCardAttachments,
  countBattlefieldExit,
  exilePermanentForRules,
} from '../../../rules-state.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { exileUntilSourceLeavesForRules } from '../../../rules-state/rules-linked-exile.mjs'
import { clearBattlefieldState, moveCardToExile, moveCardToHand } from '../../../table/card-movement.mjs'
import { isExiledWithEarlierObject, linkExiledCard, noteExileEventOrigin, oneAmongPlayGroup } from '../../exile-and-escape-helpers.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, liveSourceEntry } from '../../refs.mjs'
import { boolean, integer, json, literal, optional, string } from '../../schema.mjs'
import { payableLife } from '../../spell-cast-helpers.mjs'
import { defineOp } from '../define.mjs'
import {
  getSourceExits,
  getSourceLki,
  isCreatureCard,
  selectedIdsFromAnswer,
  slotSeatId,
  slotVal,
  targetCardIdsOf,
} from './op-context-helpers.mjs'
import {
  createP65eTokens,
  findCardInZone,
  findExileCard,
  findGraveyardCard,
  putOntoBattlefieldClean,
  removeFromExile,
  removeFromLibrary,
  shuffleCardsCopy,
  syncCounts,
} from './op-zone-helpers.mjs'

function doExileReturnUnder(ctx, live, opp) {
  const card = live.card
  const ownerSeatId = card.ownerSeatId ?? live.seat.id
  const moved = moveCardToExile(ctx.seats, {
    id: card.id,
    sourceZone: 'battlefield',
    sourceSeatId: live.seat.id,
    targetSeatId: ownerSeatId,
  })
  if (!moved.ok) return undefined
  card.battlefieldExits = (card.battlefieldExits ?? 0) + 1
  ctx.events.push({ type: 'permanent-exiled', seatId: live.seat.id, cardId: card.id, cardName: card.name, ownerSeatId })
  const ex = findCardInZone(ctx.seats, card.id, 'exileCards')
  if (!ex) return undefined
  const [exiledCard] = ex.seat.exileCards.splice(ex.idx, 1)
  ex.seat.exileCount = ex.seat.exileCards.length
  putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, opp, exiledCard, ctx.events, 'exile')
  return undefined
}

function isExiledWithSource(ex, sourceCard) {
  return Boolean(ex && sourceCard && ex.exiledWithCardId === sourceCard.id
    && !isExiledWithEarlierObject(ex, sourceCard.id, sourceCard.battlefieldExits ?? 0))
}

const SOLDIER_TOKEN = {
  name: 'Soldier',
  typeLine: 'Token Creature — Soldier',
  power: 1,
  toughness: 1,
  colors: ['W'],
  keywords: [],
}

// ---------------------------------------------------------------------------
// 28. Circling Vultures upkeep: sacrifice unless you exile the top creature card of your graveyard
// ---------------------------------------------------------------------------
export const circlingVulturesExileTopCreature = defineOp({
  op: 'circlingVulturesExileTopCreature',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const live = liveSourceEntry(ctx)
    if (!live) return undefined
    const gy = live.seat.graveyardCards ?? []
    let topCreature = null
    for (let i = gy.length - 1; i >= 0; i--) {
      if (/\bCreature\b/i.test(String(gy[i]?.type_line ?? '').split('—', 1)[0])) {
        topCreature = gy[i]
        break
      }
    }
    if (!resume.state) {
      if (!topCreature) {
        // Must sacrifice!
        const idx = live.seat.battlefieldCards.findIndex((c) => c.id === live.card.id)
        if (idx >= 0) {
          const [sacced] = live.seat.battlefieldCards.splice(idx, 1)
          const owner = ctx.seats.find((s) => s.id === (sacced.ownerSeatId ?? live.seat.id)) ?? live.seat
          putCardIntoGraveyard(owner, sacced, { from: 'battlefield', seats: ctx.seats, turnState: ctx.turnState, events: ctx.events })
          ctx.events.push({ type: 'permanent-sacrificed', seatId: live.seat.id, cardId: sacced.id, cardName: sacced.name })
          ctx.events.push({ type: 'creature-died', seatId: live.seat.id, ownerSeatId: owner.id, cardId: sacced.id, cardName: sacced.name, cardSnapshot: structuredClone(sacced) })
        }
        return undefined
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: live.seat.id,
          prompt: `Exile ${topCreature.name} (the top creature card of your graveyard) instead of sacrificing Circling Vultures?`,
          options: [
            { value: 'exile', label: `Exile ${topCreature.name}` },
            { value: 'sacrifice', label: 'Sacrifice Circling Vultures' },
          ],
        },
        state: { topCreatureId: topCreature.id },
      }
    }
    if (resume.answer?.value === 'exile') {
      const moved = moveCardToExile(ctx.seats, {
        id: resume.state.topCreatureId,
        sourceZone: 'graveyard',
        sourceSeatId: live.seat.id,
        targetSeatId: live.seat.id,
      })
      if (moved.ok) {
        ctx.events.push({ type: 'card-exiled', seatId: live.seat.id, cardId: resume.state.topCreatureId })
        return undefined
      }
    }
    const idx = live.seat.battlefieldCards.findIndex((c) => c.id === live.card.id)
    if (idx >= 0) {
      const [sacced] = live.seat.battlefieldCards.splice(idx, 1)
      const owner = ctx.seats.find((s) => s.id === (sacced.ownerSeatId ?? live.seat.id)) ?? live.seat
      putCardIntoGraveyard(owner, sacced, { from: 'battlefield', seats: ctx.seats, turnState: ctx.turnState, events: ctx.events })
      ctx.events.push({ type: 'permanent-sacrificed', seatId: live.seat.id, cardId: sacced.id, cardName: sacced.name })
      ctx.events.push({ type: 'creature-died', seatId: live.seat.id, ownerSeatId: owner.id, cardId: sacced.id, cardName: sacced.name, cardSnapshot: structuredClone(sacced) })
    }
    return undefined
  },
  describe: () => 'sacrifice Circling Vultures unless you exile the top creature card of your graveyard',
})

// ---------------------------------------------------------------------------
// 6. exileBattlefieldOrGraveyardCard (Aurelia's Vindicator)
// ---------------------------------------------------------------------------
export const exileBattlefieldOrGraveyardCard = defineOp({
  op: 'exileBattlefieldOrGraveyardCard',
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    linkToSource: optional(boolean()),
  },
  execute(ctx, step) {
    const bound = step.cardFrom ? ctx.bindings?.[step.cardFrom] : null
    const cardId = step.card ?? (Array.isArray(bound) ? bound[0] : bound)?.cardId
    if (typeof cardId !== 'string') return undefined

    // Case 1: Battlefield permanent
    const bf = findBattlefieldCard(ctx.seats, cardId)
    if (bf) {
      const { card, seat } = bf
      const idx = seat.battlefieldCards.findIndex((c) => c.id === card.id)
      if (idx < 0) return undefined
      clearCardAttachments(ctx.seats, card.id)
      countBattlefieldExit(card)
      seat.battlefieldCards.splice(idx, 1)
      seat.battlefieldCount = seat.battlefieldCards.length
      ctx.turnState.attackers = (ctx.turnState.attackers ?? []).filter((a) => a.cardId !== card.id)
      ctx.turnState.blockers = (ctx.turnState.blockers ?? []).filter((b) => b.cardId !== card.id && b.attackerId !== card.id)
      const owner = ctx.seats.find((s) => s.id === (card.ownerSeatId ?? seat.id)) ?? seat
      if (card.isToken !== true) {
        clearBattlefieldState(card)
        if (step.linkToSource === true) linkExiledCard(card, ctx.stackObject)
        owner.exileCards ??= []
        owner.exileCards.push(card)
        owner.exileCount = owner.exileCards.length
      }
      ctx.events.push(
        { type: 'permanent-exiled', cardId: card.id, seatId: seat.id, ownerSeatId: owner.id, cardName: card.name, typeLine: card.type_line ?? '', isToken: card.isToken === true },
        noteExileEventOrigin({ type: 'card-exiled', cardId: card.id, seatId: owner.id, controllerSeatId: seat.id, cardName: card.name, typeLine: card.type_line ?? '', isToken: card.isToken === true }, 'battlefield'),
      )
      return undefined
    }

    // Case 2: Graveyard card
    for (const seat of ctx.seats) {
      const idx = (seat.graveyardCards ?? []).findIndex((c) => c.id === cardId)
      if (idx < 0) continue
      const [card] = seat.graveyardCards.splice(idx, 1)
      seat.graveyardCount = seat.graveyardCards.length
      const owner = ctx.seats.find((s) => s.id === (card.ownerSeatId ?? seat.id)) ?? seat
      if (card.isToken !== true) {
        if (step.linkToSource === true) linkExiledCard(card, ctx.stackObject)
        owner.exileCards ??= []
        owner.exileCards.push(card)
        owner.exileCount = owner.exileCards.length
      }
      ctx.events.push(noteExileEventOrigin({
        type: 'card-exiled',
        cardId: card.id,
        seatId: owner.id,
        graveyardSeatId: seat.id,
        cardName: card.name,
        typeLine: card.type_line ?? '',
        isToken: card.isToken === true,
      }, 'graveyard'))
      return undefined
    }
    return undefined
  },
  describe: () => 'exile a creature from the battlefield or creature card from a graveyard',
})

// ---------------------------------------------------------------------------
// 3. Haunt: exile the card from graveyard haunting target creature (CR 702.55a)
// ---------------------------------------------------------------------------
export const exileHauntingTarget = defineOp({
  op: 'exileHauntingTarget',
  fields: {
    cardId: string({ maxLength: 64 }),
    targetCardId: json({ maxLength: 200 }),
  },
  execute(ctx, step) {
    const targetId = typeof step.targetCardId === 'string'
      ? step.targetCardId
      : step.targetCardId?.slot ? ctx.stackObject?.[step.targetCardId.slot] : null
    const target = typeof targetId === 'string' ? findBattlefieldCard(ctx.seats, targetId) : null
    if (!target) return undefined
    const owner = ctx.seats.find((s) => (s.graveyardCards ?? []).some((c) => c.id === step.cardId))
    const card = owner?.graveyardCards?.find((c) => c.id === step.cardId)
    if (!owner || !card) return undefined
    card.hauntsCardId = target.card.id
    card.hauntsCardExits = target.card.battlefieldExits ?? 0
    card.hauntControllerSeatId = ctx.stackObject.controllerSeatId
    const moved = moveCardToExile(ctx.seats, {
      id: card.id,
      sourceZone: 'graveyard',
      sourceSeatId: owner.id,
      targetSeatId: owner.id,
    })
    if (!moved.ok) return moved.error ?? 'The card could not be exiled.'
    ctx.events.push({
      type: 'card-exiled',
      seatId: owner.id,
      cardId: card.id,
      cardName: card.name,
      reason: 'haunt',
    })
    return undefined
  },
  describe: () => 'exile this card haunting target creature',
})

// ---------------------------------------------------------------------------
// 13. Zuko, Conflicted (#38): Exile self, then return to battlefield under an opponent's control.
// ---------------------------------------------------------------------------
const p64aExileAndReturnUnderOpponent = defineOp({
  op: 'p64aExileAndReturnUnderOpponent',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    if (resume?.state) {
      const seatId = Number.parseInt(resume.answer?.value ?? resume.answer?.selectedValues?.[0], 10)
      const opp = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      const live = findBattlefieldCard(ctx.seats, resume.state.cardId)
      if (!opp || !live) return undefined
      return doExileReturnUnder(ctx, live, opp)
    }
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!controller || !live) return undefined
    const opponents = ctx.seats.filter((s) => s.id !== controller.id && !s.isEliminated)
    if (opponents.length === 0) return undefined
    if (opponents.length === 1) {
      return doExileReturnUnder(ctx, live, opponents[0])
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: `Choose an opponent to return ${live.card.name} under their control.`,
        options: opponents.map((s) => ({ value: String(s.id), label: s.playerName?.trim() || s.name?.trim() || `Player ${s.id}` })),
      },
      state: { cardId: live.card.id },
    }
  },
})

// ---------------------------------------------------------------------------
// 2. Neriv (#6), Summon: Brynhildr (#8), Boros Strike-Captain (#64):
//    Exile top N cards of your library; lasting play permission conditioned on a turn fact.
// ---------------------------------------------------------------------------
const p64aExileTopWithCondition = defineOp({
  op: 'p64aExileTopWithCondition',
  fields: {
    amount: QUANTITY,
    conditionKind: literal('attackedWithCommander', 'attackedWithThreeCreatures', 'loreCounterPutOnSource'),
  },
  execute(ctx, step) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) return undefined
    const count = Math.max(0, Math.min(seat.mainDeck.length, evaluateQuantity(ctx, step.amount)))
    if (count <= 0) return undefined
    const srcExits = getSourceExits(ctx)
    for (let i = 0; i < count; i += 1) {
      const card = seat.mainDeck.pop()
      if (!card) break
      seat.libraryCount = seat.mainDeck.length
      const ownerSeatId = card.ownerSeatId ?? seat.id
      const ownerSeat = ctx.seats.find((s) => s.id === ownerSeatId) ?? seat
      ownerSeat.exileCards ??= []
      ownerSeat.exileCards.push(card)
      ownerSeat.exileCount = ownerSeat.exileCards.length
      if (typeof ctx.stackObject.sourceCardId === 'string') {
        linkExiledCard(card, ctx.stackObject.sourceCardId, srcExits)
      }
      card.p64aExilePlayCondition = {
        kind: step.conditionKind,
        controllerSeatId: seat.id,
        sourceCardId: ctx.stackObject.sourceCardId,
        sourceExits: srcExits,
      }
      ctx.events.push({
        type: 'card-exiled',
        seatId: ownerSeat.id,
        cardId: card.id,
        cardName: card.name,
        from: 'library',
      })
    }
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 15. Dubious Challenge (#22): Look top 10, exile up to 2 creature cards,
//     shuffle; target opponent may choose one exiled -> BF under their control;
//     put rest -> BF under your control.
// ---------------------------------------------------------------------------
const p64eDubiousChallenge = defineOp({
  op: 'p64eDubiousChallenge',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const opp = ctx.seats.find((s) => s.id === slotSeatId(ctx) && !s.isEliminated)
    if (!controller || !opp) return undefined
    const phase = resume?.state?.phase ?? 'look'
    if (phase === 'look') {
      const top10 = (controller.mainDeck ?? []).slice(-10).reverse()
      const creatures = top10.filter(isCreatureCard)
      if (creatures.length === 0) {
        controller.mainDeck = shuffleCardsCopy(controller.mainDeck)
        controller.deckCount = controller.mainDeck.length
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'Dubious Challenge: exile up to two creature cards from among the top ten cards of your library.',
          min: 0,
          max: Math.min(2, creatures.length),
          options: creatures.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
        },
        state: { phase: 'exiled', topIds: top10.map((c) => c.id) },
      }
    }
    if (phase === 'exiled') {
      const chosenIds = (resume.answer?.selectedValues ?? resume.answer?.cardIds ?? []).slice(0, 2)
      const exiledCards = []
      for (const id of chosenIds) {
        const card = removeFromLibrary(controller, id)
        if (card) {
          controller.exileCards.push(card)
          controller.exileCount = controller.exileCards.length
          exiledCards.push(card)
        }
      }
      controller.mainDeck = shuffleCardsCopy(controller.mainDeck)
      controller.deckCount = controller.mainDeck.length
      if (exiledCards.length === 0) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: opp.id,
          prompt: 'Dubious Challenge: you may choose one of the exiled creature cards to put onto the battlefield under your control.',
          min: 0,
          max: 1,
          options: exiledCards.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
        },
        state: { phase: 'oppChoice', exiledIds: exiledCards.map((c) => c.id) },
      }
    }
    const oppPickedId = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0] ?? null
    for (const id of resume.state.exiledIds ?? []) {
      const card = removeFromExile(controller, id)
      if (!card) continue
      card.ownerSeatId = controller.id
      if (oppPickedId && id === oppPickedId) {
        if (!putOntoBattlefieldClean(ctx, card, opp, 'exile')) {
          controller.exileCards.push(card)
          controller.exileCount = controller.exileCards.length
        }
      } else if (!putOntoBattlefieldClean(ctx, card, controller, 'exile')) {
        controller.exileCards.push(card)
        controller.exileCount = controller.exileCards.length
      }
    }
    return undefined
  },
  describe: () => 'Dubious Challenge look 10, exile up to 2 creatures, opponent picks 1, you get rest',
})

const p64eExileBattlefieldCardIfSameObject = defineOp({
  op: 'p64eExileBattlefieldCardIfSameObject',
  fields: { cardId: string({ maxLength: 80 }), expectedExits: integer({ min: 0, max: 999 }) },
  execute(ctx, step) {
    const live = findBattlefieldCard(ctx.seats, step.cardId)
    if (!live || (live.card.battlefieldExits ?? 0) !== step.expectedExits) return undefined
    moveCardToExile(ctx.seats, {
      id: live.card.id,
      sourceZone: 'battlefield',
      sourceSeatId: live.seat.id,
      targetSeatId: live.card.ownerSeatId ?? live.seat.id,
    })
    return undefined
  },
  describe: () => 'exile permanent if it is still the same object (CR 400.7)',
})

const p64eExileCardFromGraveyardIfPresent = defineOp({
  op: 'p64eExileCardFromGraveyardIfPresent',
  fields: { cardId: string({ maxLength: 80 }) },
  execute(ctx, step) {
    for (const seat of ctx.seats) {
      if ((seat.graveyardCards ?? []).some((c) => c.id === step.cardId)) {
        moveCardToExile(ctx.seats, { id: step.cardId, sourceZone: 'graveyard', sourceSeatId: seat.id, targetSeatId: seat.id })
        break
      }
    }
    return undefined
  },
  describe: () => 'exile card from graveyard if present',
})

const p64ePriorityBoardingExileAndPlay = defineOp({
  op: 'p64ePriorityBoardingExileAndPlay',
  decides: true,
  fields: { cardId: string({ maxLength: 80 }) },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (!resume?.state) {
      const top = controller.mainDeck?.at(-1)
      if (!top || top.id !== step.cardId) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: `Priority Boarding: exile ${top.name} to play it this turn?`,
          options: [
            { value: 'exile', label: `Exile ${top.name}` },
            { value: 'decline', label: 'Leave on top' },
          ],
        },
        state: { cardId: top.id },
      }
    }
    const choice = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
    if (choice !== 'exile') return undefined
    const top = controller.mainDeck?.at(-1)
    if (!top || top.id !== resume.state.cardId) return undefined
    controller.mainDeck.pop()
    controller.deckCount = controller.mainDeck.length
    top.impulsePlayable = {
      controllerSeatId: controller.id,
      untilTurnNumber: ctx.turnState.turnNumber,
      allowLandPlay: true,
    }
    controller.exileCards.push(top)
    controller.exileCount = controller.exileCards.length
    return undefined
  },
  describe: () => 'Priority Boarding optional exile top and play this turn',
})

// ============================================================================
// #64 March of Reckless Joy: Exile the top X cards of your library. You may
//     play up to two of those cards until the end of your next turn.
// ============================================================================
const p65aMarchOfRecklessJoy = defineOp({
  op: 'p65aMarchOfRecklessJoy',
  fields: { amount: QUANTITY },
  execute(ctx, step) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) return undefined
    const count = Math.max(0, Math.min(seat.mainDeck.length, evaluateQuantity(ctx, step.amount)))
    if (count <= 0) return undefined
    const groupId = oneAmongPlayGroup(ctx)
    const expiresTurn = (ctx.turnState.turnNumber ?? 1) + 1
    for (let i = 0; i < count; i += 1) {
      const card = seat.mainDeck.pop()
      if (!card) break
      seat.libraryCount = seat.mainDeck.length
      card.ownerSeatId = card.ownerSeatId ?? seat.id
      seat.exileCards ??= []
      seat.exileCards.push(card)
      seat.exileCount = seat.exileCards.length
      card.landImpulsePermission = {
        kind: 'play',
        controllerSeatId: seat.id,
        untilEndOfNextTurn: true,
        expiresAfterSeatId: seat.id,
        createdTurnNumber: ctx.turnState.turnNumber ?? 1,
        expiresTurnNumber: expiresTurn,
        allowLandPlay: true,
        allowCast: true,
        oneAmongGroup: groupId,
        remainingPlays: 2,
      }
      ctx.events.push({
        type: 'card-exiled',
        seatId: seat.id,
        cardId: card.id,
        cardName: card.name,
        from: 'library',
      })
    }
    return undefined
  },
})

// ============================================================================
// #19 Rocco, Street Chef: At the beginning of your end step, each player exiles
//     the top card of their library. Until your next end step, each player may
//     play the card they exiled this way.
// ============================================================================
const p65aRoccoEndStepExile = defineOp({
  op: 'p65aRoccoEndStepExile',
  fields: {},
  execute(ctx) {
    const roccoSeatId = ctx.stackObject.controllerSeatId
    const srcExits = getSourceExits(ctx)
    for (const seat of ctx.seats) {
      if (seat.isEliminated || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) continue
      const card = seat.mainDeck.pop()
      if (!card) continue
      seat.libraryCount = seat.mainDeck.length
      card.ownerSeatId = card.ownerSeatId ?? seat.id
      seat.exileCards ??= []
      seat.exileCards.push(card)
      seat.exileCount = seat.exileCards.length
      if (typeof ctx.stackObject.sourceCardId === 'string') {
        linkExiledCard(card, ctx.stackObject)
      }
      card.landImpulsePermission = {
        kind: 'play',
        controllerSeatId: seat.id,
        expiresOnEndStepSeatId: roccoSeatId,
        createdTurnNumber: ctx.turnState.turnNumber ?? 1,
        untilYourNextEndStep: true,
        allowLandPlay: true,
        allowCast: true,
      }
      ctx.events.push({
        type: 'card-exiled',
        seatId: seat.id,
        cardId: card.id,
        cardName: card.name,
        from: 'library',
      })
    }
    return undefined
  },
})

const p65aSoulgorgerLeave = defineOp({
  op: 'p65aSoulgorgerLeave',
  fields: {},
  execute(ctx) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const lki = (ctx.turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === ctx.stackObject.sourceCardId)
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    const snap = ctx.stackObject.cardSnapshot
    const rec = lki?.card?.p65aSoulgorgerLifeLost ?? live?.p65aSoulgorgerLifeLost ?? snap?.p65aSoulgorgerLifeLost
    const amount = Number.isSafeInteger(rec?.amount) && rec.amount > 0 ? rec.amount : 0
    if (amount > 0) {
      return { branch: [{ op: 'gainLife', players: { seat: seat.id }, amount, failSilently: true }] }
    }
    return undefined
  },
})

// ============================================================================
// #66 Abdel Adrian, Gorion's Ward:
//     Exile any number of other nonland permanents you control until Abdel Adrian
//     leaves the battlefield. Create a 1/1 white Soldier creature token for each
//     permanent exiled this way.
// ============================================================================
const p65eAbdelAdrianExile = defineOp({
  op: 'p65eAbdelAdrianExile',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const sourceEntry = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!you) return undefined
    if (!resume?.state) {
      if (!sourceEntry) return undefined
      const eligible = (you.battlefieldCards ?? []).filter((c) => {
        if (c.id === sourceEntry.card.id || c.isPhasedOut === true) return false
        const ch = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return !/\bLand\b/i.test(ch.typeLine ?? '')
      })
      if (eligible.length === 0) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: 'Abdel Adrian: Choose any number of other nonland permanents you control to exile until Abdel Adrian leaves the battlefield.',
          min: 0,
          max: eligible.length,
          options: eligible.map((c) => ({ id: c.id, name: c.name, seatId: you.id })),
        },
        state: { phase: 'pick' },
      }
    }
    if (!sourceEntry) return undefined
    const chosenIds = selectedIdsFromAnswer(resume.answer)
    let exiledCount = 0
    for (const id of chosenIds) {
      if (id === sourceEntry.card.id) continue
      const err = exileUntilSourceLeavesForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        targetCardId: id,
        anyPermanent: true,
      }, ctx.events)
      if (!err) exiledCount += 1
    }
    if (exiledCount > 0) {
      createP65eTokens(ctx, you.id, SOLDIER_TOKEN, exiledCount)
    }
    return undefined
  },
  describe: () => 'exile any number of other nonland permanents you control until source leaves and create Soldiers',
})

// ============================================================================
// Multi-target & utility ops for P6.5E cards
// ============================================================================
const p65eExileTargetCards = defineOp({
  op: 'p65eExileTargetCards',
  fields: { linkToSource: optional(boolean()) },
  execute(ctx, step) {
    const targetIds = targetCardIdsOf(ctx)
    for (const id of targetIds) {
      const bf = findBattlefieldCard(ctx.seats, id)
      if (bf) {
        const res = exilePermanentForRules(ctx.seats, ctx.turnState, id)
        if (res) {
          if (step.linkToSource === true) {
            const ex = findExileCard(ctx.seats, id)?.card
            if (ex) linkExiledCard(ex, ctx.stackObject)
          }
          ctx.events.push({ type: 'creature-exiled', seatId: bf.seat.id, cardId: id })
        }
        continue
      }
      const gy = findGraveyardCard(ctx.seats, id)
      if (gy) {
        const ownerId = Number.isSafeInteger(gy.card.ownerSeatId) ? gy.card.ownerSeatId : gy.seat.id
        const moved = moveCardToExile(ctx.seats, { id, sourceZone: 'graveyard', sourceSeatId: gy.seat.id, targetSeatId: ownerId })
        if (moved.ok) {
          if (step.linkToSource === true) {
            const ex = findExileCard(ctx.seats, id)?.card
            if (ex) linkExiledCard(ex, ctx.stackObject)
          }
          ctx.events.push({ type: 'card-exiled', seatId: gy.seat.id, cardId: id, fromZone: 'graveyard', from: 'graveyard' })
        }
      }
    }
    return undefined
  },
  describe: () => 'exile targeted cards from battlefield and/or graveyards',
})

// ============================================================================
// #87 Garza's Assassin:
//     Recover—Pay half your life, rounded up.
// ============================================================================
const p65eGarzasAssassinRecover = defineOp({
  op: 'p65eGarzasAssassinRecover',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const cardId = ctx.stackObject.sourceCardId
    const gyFound = (you.graveyardCards ?? []).find((c) => c.id === cardId)
    if (!gyFound) return undefined
    const halfLife = Math.ceil(Math.max(0, you.lifeTotal) / 2)
    if (!resume?.state) {
      if (payableLife(ctx.seats, ctx.turnState, you) < halfLife) {
        moveCardToExile(ctx.seats, { id: gyFound.id, sourceZone: 'graveyard', sourceSeatId: you.id, targetSeatId: you.id })
        ctx.events.push({ type: 'card-exiled', seatId: you.id, cardId: gyFound.id, fromZone: 'graveyard', from: 'graveyard' })
        return undefined
      }
      return {
        decision: {
          type: 'yesNo',
          chooserSeatId: you.id,
          prompt: `Recover: Pay ${halfLife} life (half your life, rounded up) to return Garza's Assassin to your hand? Otherwise exile it.`,
          yesLabel: `Pay ${halfLife} life`,
          noLabel: 'Exile it',
        },
        state: { halfLife },
      }
    }
    const accepted = resume.answer?.accepted === true || resume.answer?.value === true || resume.answer?.value === 'yes'
    if (accepted && payableLife(ctx.seats, ctx.turnState, you) >= resume.state.halfLife) {
      if (resume.state.halfLife > 0) {
        changeLifeTotalForRules(ctx.seats, ctx.turnState, you.id, -resume.state.halfLife, ctx.events, { reason: 'cost' })
        ctx.events.push({ type: 'life-paid', seatId: you.id, amount: resume.state.halfLife })
      }
      moveCardToHand(ctx.seats, { id: gyFound.id, sourceZone: 'graveyard', sourceSeatId: you.id, targetSeatId: you.id })
      ctx.events.push({ type: 'card-returned-to-hand', seatId: you.id, cardId: gyFound.id })
    } else {
      moveCardToExile(ctx.seats, { id: gyFound.id, sourceZone: 'graveyard', sourceSeatId: you.id, targetSeatId: you.id })
      ctx.events.push({ type: 'card-exiled', seatId: you.id, cardId: gyFound.id, fromZone: 'graveyard', from: 'graveyard' })
    }
    syncCounts(you)
    return undefined
  },
  describe: () => 'Garza\'s Assassin recover: pay half life rounded up to return to hand, else exile',
})

export const ZONES_EXILE_LINKED_AND_RETURN_OPS = [
  circlingVulturesExileTopCreature,
  exileBattlefieldOrGraveyardCard,
  exileHauntingTarget,
  p64aExileAndReturnUnderOpponent,
  p64aExileTopWithCondition,
  p64eDubiousChallenge,
  p64eExileBattlefieldCardIfSameObject,
  p64eExileCardFromGraveyardIfPresent,
  p64ePriorityBoardingExileAndPlay,
  p65aMarchOfRecklessJoy,
  p65aRoccoEndStepExile,
  p65aSoulgorgerLeave,
  p65eAbdelAdrianExile,
  p65eExileTargetCards,
  p65eGarzasAssassinRecover,
]
