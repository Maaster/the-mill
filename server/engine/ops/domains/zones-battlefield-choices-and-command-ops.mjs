// Comprehensive Rules domain effect operations: zones-battlefield.

import { getPlayerStatics } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import {
  canSacrificePermanentForRules,
  changeLifeTotalForRules,
  clearCardAttachments,
  countBattlefieldExit,
  destroyPermanentForRules,
  sacrificePermanentForRules,
} from '../../../rules-state.mjs'
import { shuffleCards } from '../../../table/library-actions.mjs'
import { incrementDragonWhelpActivation } from '../../domains/combat-and-damage-shields.mjs'
import { replaceTarget } from '../../new-targets.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, liveSourceEntry, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { integer, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  defineAdaptedOp,
  getEntryOrSourceCard,
  getSourceLki,
  liveSeatsInTurnOrder,
  normalizeP64fAnswer,
  readBoundCardIds,
  targetCardIdsOf,
} from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import {
  cleanCardForLibrary,
  destroyP65eCard,
  lookupCardAcrossZones,
  removeCardFromCommandZone,
} from './op-zone-helpers.mjs'

// ---------------------------------------------------------------------------
// 16. Manifold Insights (#64): reveal top 10, opponents choose distinct nonland cards
// ---------------------------------------------------------------------------
const p64fManifoldInsights = defineAdaptedOp({
  op: 'p64fManifoldInsights',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined

    let state = resume.state ? { ...resume.state, chosenIds: [...resume.state.chosenIds] } : null
    if (!state) {
      const deck = controller.mainDeck ?? []
      const count = Math.min(10, deck.length)
      const revealed = count > 0 ? deck.splice(deck.length - count, count).reverse() : []
      controller.deckCount = deck.length
      if (revealed.length === 0) return undefined
      ctx.events.push({
        type: 'cards-revealed',
        seatId: controller.id,
        cardIds: revealed.map((c) => c.id),
        cardNames: revealed.map((c) => c.name),
      })
      const opps = liveSeatsInTurnOrder(ctx.seats, ctx.turnState, controller.id).filter((s) => s.id !== controller.id)
      state = {
        revealed,
        oppIds: opps.map((s) => s.id),
        oppIdx: 0,
        chosenIds: [],
      }
    }

    if (resume.stage === 'oppPicked') {
      const pickedId = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds[0] : null
      if (typeof pickedId === 'string' && !state.chosenIds.includes(pickedId)) {
        state.chosenIds.push(pickedId)
      }
      state.oppIdx += 1
    }

    while (state.oppIdx < state.oppIds.length) {
      const oppId = state.oppIds[state.oppIdx]
      const eligible = state.revealed.filter((c) =>
        !state.chosenIds.includes(c.id) && !/\bLand\b/i.test(String(c.type_line ?? '').split('//', 1)[0]))
      if (eligible.length === 0) { state.oppIdx += 1; continue }
      return {
        suspend: {
          stage: 'oppPicked',
          state,
          decision: {
            kind: 'chooseCards',
            chooserSeatId: oppId,
            prompt: 'Manifold Insights: choose a nonland card from among the revealed cards.',
            min: 1,
            max: 1,
            cards: eligible.map((c) => ({ cardId: c.id, name: c.name, typeLine: c.type_line, zone: 'library', ownerSeatId: controller.id })),
          },
        },
      }
    }

    const chosenSet = new Set(state.chosenIds)
    const rest = []
    controller.handCards ??= []
    for (const card of state.revealed) {
      if (chosenSet.has(card.id)) {
        controller.handCards.push(card)
      } else {
        rest.push(card)
      }
    }
    controller.handCount = controller.handCards.length
    if (rest.length > 1) shuffleCards(rest)
    controller.mainDeck ??= []
    controller.mainDeck.unshift(...rest)
    controller.deckCount = controller.mainDeck.length
    return undefined
  },
  describe: () => 'Manifold Insights reveal top 10 and distinct opponent nonland picks',
})

// ---------------------------------------------------------------------------
// 7. Sigarda's Splendor (#62): note life total on entry & compare/draw/update on upkeep
// ---------------------------------------------------------------------------
const p64fNoteLifeTotal = defineAdaptedOp({
  op: 'p64fNoteLifeTotal',
  fields: {
    card: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId)
    const card = getEntryOrSourceCard(ctx, step.card)
    if (controller && card && Number.isSafeInteger(controller.lifeTotal)) {
      card.notedLifeTotal = controller.lifeTotal
    }
    return undefined
  },
  describe: () => 'note controller life total on permanent',
})

const p64fSacrificeChosenPermanent = defineAdaptedOp({
  op: 'p64fSacrificeChosenPermanent',
  fields: {},
  execute(ctx) {
    const liveSource = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card
    const lki = getSourceLki(ctx)
    const chosenId = lki?.card?.chosenPermanentCardId ?? liveSource?.chosenPermanentCardId ?? ctx.stackObject?.cardSnapshot?.chosenPermanentCardId
    const chosenExits = lki?.card?.chosenPermanentExits ?? liveSource?.chosenPermanentExits ?? ctx.stackObject?.cardSnapshot?.chosenPermanentExits
    if (typeof chosenId !== 'string') return undefined
    const found = findBattlefieldCard(ctx.seats, chosenId)
    if (!found) return undefined
    if (Number.isSafeInteger(chosenExits) && (found.card.battlefieldExits ?? 0) !== chosenExits) return undefined
    // CR 701.17a: only controller of the chosen permanent (which is you if still controlled) can sacrifice it.
    if (found.seat.id !== ctx.stackObject.controllerSeatId) return undefined
    const sacrificed = sacrificePermanentForRules(ctx.seats, ctx.turnState, found.card.id)
    if (sacrificed?.event) ctx.events.push(sacrificed.event)
    return undefined
  },
  describe: () => 'sacrifice the permanent chosen for this source (LKI-safe)',
})

// ---------------------------------------------------------------------------
// 4. Shapeshifter (#38): record chosen number 0..7 on entering or live source
// ---------------------------------------------------------------------------
const p64fSetChosenNumber = defineAdaptedOp({
  op: 'p64fSetChosenNumber',
  fields: {
    from: BINDING_NAME,
    card: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const val = evaluateQuantity(ctx, { boundNumber: step.from })
    const clamped = Math.max(0, Math.min(999, Number.isSafeInteger(val) ? val : 0))
    const card = getEntryOrSourceCard(ctx, step.card)
    if (card) card.chosenNumber = clamped
    return undefined
  },
  describe: () => 'set chosenNumber on entering or live source permanent',
})

// ---------------------------------------------------------------------------
// 6. Tyrannical Pitlord (#47): record chosen permanent on entry & sacrifice on leave (LKI/400.7)
// ---------------------------------------------------------------------------
const p64fSetEntryChosenPermanent = defineAdaptedOp({
  op: 'p64fSetEntryChosenPermanent',
  fields: {
    from: BINDING_NAME,
    card: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const sourceCard = getEntryOrSourceCard(ctx, step.card)
    if (!sourceCard) return undefined
    const ids = readBoundCardIds(ctx, step.from)
    const targetId = ids[0]
    if (!targetId) return undefined
    const target = findBattlefieldCard(ctx.seats, targetId)?.card
    sourceCard.chosenPermanentCardId = targetId
    sourceCard.chosenPermanentExits = Number.isSafeInteger(target?.battlefieldExits) ? target.battlefieldExits : 0
    return undefined
  },
  describe: () => 'record chosen permanent on entering or live source',
})

// ---------------------------------------------------------------------------
// 17. Sword-Point Diplomacy (#66): reveal top 3, put into hand unless any opponent pays 3 life, exile rest
// ---------------------------------------------------------------------------
const p64fSwordPointDiplomacy = defineAdaptedOp({
  op: 'p64fSwordPointDiplomacy',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined

    let state = resume.state ? { ...resume.state, deniedIds: [...resume.state.deniedIds] } : null
    if (!state) {
      const deck = controller.mainDeck ?? []
      const count = Math.min(3, deck.length)
      const revealed = count > 0 ? deck.splice(deck.length - count, count).reverse() : []
      controller.deckCount = deck.length
      if (revealed.length === 0) return undefined
      ctx.events.push({
        type: 'cards-revealed',
        seatId: controller.id,
        cardIds: revealed.map((c) => c.id),
        cardNames: revealed.map((c) => c.name),
      })
      const opps = liveSeatsInTurnOrder(ctx.seats, ctx.turnState, controller.id).filter((s) => s.id !== controller.id)
      state = { revealed, oppIds: opps.map((s) => s.id), cardIdx: 0, oppIdx: 0, deniedIds: [] }
    }

    if (resume.stage === 'oppDecided') {
      const card = state.revealed[state.cardIdx]
      const oppId = state.oppIds[state.oppIdx]
      if (resume.answer?.choice === true || resume.answer?.value === 'yes') {
        const opp = ctx.seats.find((s) => s.id === oppId && !s.isEliminated)
        if (opp && opp.lifeTotal >= 3 && getPlayerStatics(ctx.seats, ctx.turnState, opp.id).cantLoseLife !== true) {
          changeLifeTotalForRules(ctx.seats, ctx.turnState, opp.id, -3, ctx.events, { sourceCardId: ctx.stackObject.sourceCardId, paidLife: true })
          state.deniedIds.push(card.id)
          state.cardIdx += 1
          state.oppIdx = 0
        } else {
          state.oppIdx += 1
        }
      } else {
        state.oppIdx += 1
      }
      if (state.oppIdx >= state.oppIds.length && state.cardIdx < state.revealed.length && !state.deniedIds.includes(state.revealed[state.cardIdx].id)) {
        state.cardIdx += 1
        state.oppIdx = 0
      }
    }

    while (state.cardIdx < state.revealed.length) {
      const card = state.revealed[state.cardIdx]
      while (state.oppIdx < state.oppIds.length) {
        const opp = ctx.seats.find((s) => s.id === state.oppIds[state.oppIdx] && !s.isEliminated)
        const canPay = Boolean(opp && opp.lifeTotal >= 3 && getPlayerStatics(ctx.seats, ctx.turnState, opp.id).cantLoseLife !== true)
        if (!canPay) { state.oppIdx += 1; continue }
        return {
          suspend: {
            stage: 'oppDecided',
            state,
            decision: {
              kind: 'may',
              chooserSeatId: opp.id,
              prompt: `Sword-Point Diplomacy: pay 3 life to prevent ${card.name} from going to ${controller.playerName ?? `Player ${controller.id}`}'s hand?`,
              yesLabel: 'Pay 3 life (exile it)',
              noLabel: 'Decline',
            },
          },
        }
      }
      state.cardIdx += 1
      state.oppIdx = 0
    }

    const deniedSet = new Set(state.deniedIds)
    controller.handCards ??= []
    controller.exileCards ??= []
    for (const card of state.revealed) {
      if (deniedSet.has(card.id)) {
        card.exiledFaceDown = false
        controller.exileCards.push(card)
        ctx.events.push({ type: 'card-exiled', cardId: card.id, seatId: controller.id, cardName: card.name, fromZone: 'library' })
      } else {
        controller.handCards.push(card)
      }
    }
    controller.handCount = controller.handCards.length
    return undefined
  },
  describe: () => 'Sword-Point Diplomacy reveal top 3 with per-card 3-life denial',
})

// ============================================================================
// #33 Hold for Ransom: Hold for Ransom's controller sacrifices it and draws a card.
// ============================================================================
const p65aHoldForRansomSacrifice = defineOp({
  op: 'p65aHoldForRansomSacrifice',
  fields: {
    auraCardId: string({ maxLength: 64 }),
    auraExits: optional(integer({ min: 0, max: 9999 })),
  },
  execute(ctx, step) {
    const auraEntry = findBattlefieldCard(ctx.seats, step.auraCardId)
    if (!auraEntry) return undefined
    if (step.auraExits !== undefined && (auraEntry.card.battlefieldExits ?? 0) !== step.auraExits) return undefined
    const auraController = auraEntry.seat
    if (canSacrificePermanentForRules(ctx.seats, auraEntry.card.id, ctx.turnState)) {
      const res = sacrificePermanentForRules(ctx.seats, ctx.turnState, auraEntry.card.id)
      if (res?.events) ctx.events.push(...res.events)
    }
    if (!auraController.isEliminated) {
      return { branch: [{ op: 'draw', players: { seat: auraController.id }, amount: 1 }] }
    }
    return undefined
  },
})

// ============================================================================
// #22 Soulgorger Orgg: When enters, lose all but 1 life (remember lost amount).
//     When leaves the battlefield, gain life equal to the life lost when entered.
// ============================================================================
const p65aSoulgorgerEnter = defineOp({
  op: 'p65aSoulgorgerEnter',
  fields: {},
  execute(ctx) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const life = Number.isSafeInteger(seat.lifeTotal) ? seat.lifeTotal : (Number.isSafeInteger(seat.life) ? seat.life : 0)
    const loss = Math.max(0, life - 1)
    let actualLost = 0
    if (loss > 0) {
      const before = seat.lifeTotal ?? seat.life ?? 0
      changeLifeTotalForRules(ctx.seats, ctx.turnState, seat.id, -loss, ctx.events, { reason: 'effect' })
      const after = seat.lifeTotal ?? seat.life ?? 0
      actualLost = Math.max(0, before - after)
    }
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (live) {
      live.card.p65aSoulgorgerLifeLost = { exits: live.card.battlefieldExits ?? 0, amount: actualLost }
    } else {
      const lki = (ctx.turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === ctx.stackObject.sourceCardId)
      if (lki?.card) {
        lki.card.p65aSoulgorgerLifeLost = { exits: lki.card.battlefieldExits ?? 0, amount: actualLost }
      }
    }
    return undefined
  },
})

// ============================================================================
// #25 Worldsoul's Rage: Put up to X land cards from your hand and/or graveyard
//     onto the battlefield tapped.
// ============================================================================
const p65aWorldsoulsRageLands = defineOp({
  op: 'p65aWorldsoulsRageLands',
  decides: true,
  fields: { amount: QUANTITY },
  execute(ctx, step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    if (resume?.state) {
      const selectedIds = Array.isArray(resume.answer?.cardIds)
        ? resume.answer.cardIds
        : Array.isArray(resume.answer?.selectedCardIds)
          ? resume.answer.selectedCardIds
        : (typeof resume.answer?.value === 'string' && resume.answer.value ? [resume.answer.value] : [])
      const maxPick = resume.state.maxPick ?? 0
      for (const id of selectedIds.slice(0, maxPick)) {
        let card = null
        let fromZone = null
        const hIdx = (seat.handCards ?? []).findIndex((c) => c.id === id)
        if (hIdx >= 0) {
          ;[card] = seat.handCards.splice(hIdx, 1)
          seat.handCount = seat.handCards.length
          fromZone = 'hand'
        } else {
          const gIdx = (seat.graveyardCards ?? []).findIndex((c) => c.id === id)
          if (gIdx >= 0) {
            ;[card] = seat.graveyardCards.splice(gIdx, 1)
            seat.graveyardCount = seat.graveyardCards.length
            fromZone = 'graveyard'
          }
        }
        if (card) {
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, fromZone)
          const entered = findBattlefieldCard(ctx.seats, card.id)
          if (entered) entered.card.tapped = true
        }
      }
      return undefined
    }
    const maxPick = Math.max(0, evaluateQuantity(ctx, step.amount))
    if (maxPick <= 0) return undefined
    const isLandCard = (c) => /\bLand\b/i.test(String(c?.type_line ?? '').split('—', 1)[0])
    const candidates = [
      ...(seat.handCards ?? []).filter(isLandCard).map((c) => ({ id: c.id, name: `${c.name} (hand)`, seatId: seat.id })),
      ...(seat.graveyardCards ?? []).filter(isLandCard).map((c) => ({ id: c.id, name: `${c.name} (graveyard)`, seatId: seat.id })),
    ]
    if (candidates.length === 0) return undefined
    return {
      decision: {
        type: 'chooseObjects',
        chooserSeatId: seat.id,
        prompt: `Put up to ${maxPick} land card(s) from your hand and/or graveyard onto the battlefield tapped.`,
        min: 0,
        max: Math.min(maxPick, candidates.length),
        options: candidates,
      },
      state: { maxPick },
    }
  },
})

// ---------------------------------------------------------------------------
// 22. #71 Dragon Whelp: pump +1/+0 until EOT; if 4+ activations this turn, schedule sacrifice
// ---------------------------------------------------------------------------
const p65fDragonWhelpPump = defineOp({
  op: 'p65fDragonWhelpPump',
  fields: {},
  execute(ctx) {
    const source = liveSourceEntry(ctx)
    if (!source) return undefined
    pushContinuous(ctx, {
      targetCardId: source.card.id,
      targetBattlefieldExits: source.card.battlefieldExits ?? 0,
      sourceCardId: source.card.id,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      duration: 'untilEndOfTurn',
      untilTurnNumber: ctx.turnState.turnNumber,
      layer: 'pt',
      operation: { type: 'modifyPowerToughness', power: 1, toughness: 0 },
    })
    const count = incrementDragonWhelpActivation(ctx.turnState, source.card)
    if (count >= 4) {
      const turnNumber = ctx.turnState.turnNumber + (ctx.turnState.step === 'endStep' ? 1 : 0)
      source.card.sacrificeAtNextEndStepTurnNumber = turnNumber
      source.card.sacrificeAtNextEndStepControllerSeatId = ctx.stackObject.controllerSeatId
    }
    return undefined
  },
  describe: () => 'pump +1/+0 and schedule sacrifice if activated 4+ times this turn',
})

// ---------------------------------------------------------------------------
// 32. #76 Tandem Takedown: pump up to two creatures +1/+0, then each deals power damage to target
// ---------------------------------------------------------------------------
const p65fTandemTakedown = defineOp({
  op: 'p65fTandemTakedown',
  fields: {
    attackersFrom: BINDING_NAME,
    victimCardId: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const attackerIds = readBoundCardIds(ctx, step.attackersFrom)
    const pumped = []
    for (const id of attackerIds) {
      const found = findBattlefieldCard(ctx.seats, id)
      if (!found) continue
      pushContinuous(ctx, {
        targetCardId: found.card.id,
        targetBattlefieldExits: found.card.battlefieldExits ?? 0,
        sourceCardId: ctx.stackObject.sourceCardId,
        controllerSeatId: ctx.stackObject.controllerSeatId,
        duration: 'untilEndOfTurn',
        untilTurnNumber: ctx.turnState.turnNumber,
        layer: 'pt',
        operation: { type: 'modifyPowerToughness', power: 1, toughness: 0 },
      })
      pumped.push(found)
    }
    if (typeof step.victimCardId !== 'string' || !step.victimCardId) return undefined
    const victim = findBattlefieldCard(ctx.seats, step.victimCardId)
    if (!victim) return undefined
    const steps = []
    for (const att of pumped) {
      const ch = deriveCardCharacteristics(att.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const pwr = Number.isSafeInteger(ch.power) ? ch.power : 0
      if (pwr <= 0) continue
      steps.push({
        op: 'dealDamage',
        sourceCardId: att.card.id,
        sourceControllerSeatId: att.seat.id,
        targetCardId: victim.card.id,
        amount: pwr,
      })
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
  describe: () => 'pump up to two creatures +1/+0 and have each bite another target permanent',
})

// ---------------------------------------------------------------------------
// 23. Psychic Battle: each player reveals top of library; unique highest MV
//     winner may change targets of the triggering stack object (no re-trigger).
// ---------------------------------------------------------------------------
export const psychicBattleResolve = defineOp({
  op: 'psychicBattleResolve',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const stackObjectId = ctx.stackObject?.eventStackObjectId
    const targetItem = (ctx.turnState?.stack ?? []).find((s) => s.id === stackObjectId)
    if (!resume.state) {
      const reveals = []
      for (const seat of ctx.seats) {
        if (seat.isEliminated) continue
        const top = seat.mainDeck?.at(-1)
        const mv = top ? (Number.isSafeInteger(top.cmc) ? top.cmc : 0) : -1
        reveals.push({ seatId: seat.id, card: top ?? null, mv })
        if (top) {
          ctx.events.push({ type: 'card-revealed', seatId: seat.id, cardId: top.id, cardName: top.name })
        }
      }
      const valid = reveals.filter((r) => r.mv >= 0)
      if (valid.length === 0 || !targetItem) return undefined
      const maxMv = Math.max(...valid.map((r) => r.mv))
      const winners = valid.filter((r) => r.mv === maxMv)
      if (winners.length !== 1) return undefined // Tied -> targets remain unchanged!
      const winnerSeatId = winners[0].seatId
      // Offer all legal replacement targets (permanents + players) plus Keep unchanged
      const options = [{ value: '__keep__', label: 'Keep targets unchanged' }]
      for (const s of ctx.seats) {
        if (!s.isEliminated) options.push({ value: `seat:${s.id}`, label: `Player ${s.id}` })
        for (const p of s.battlefieldCards ?? []) {
          options.push({ value: `card:${p.id}`, label: p.name })
        }
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: winnerSeatId,
          prompt: `Psychic Battle: you revealed the highest mana value (${maxMv}). Choose a new target or keep unchanged.`,
          options,
        },
        state: { targetItemId: targetItem.id },
      }
    }
    const answer = resume.answer?.value
    if (typeof answer !== 'string' || answer === '__keep__') return undefined
    const liveItem = (ctx.turnState?.stack ?? []).find((s) => s.id === resume.state.targetItemId)
    if (!liveItem) return undefined
    if (answer.startsWith('card:')) {
      const newCardId = answer.slice(5)
      if (Array.isArray(liveItem.targets) && liveItem.targets.length > 0) {
        const old = liveItem.targets[0]
        const { seatId: _s, ...rest } = old
        replaceTarget(ctx.seats, liveItem, 0, { ...rest, cardId: newCardId })
      }
      liveItem.targetCardId = newCardId
      delete liveItem.targetSeatId
      for (const inst of liveItem.instructions ?? []) {
        if (inst.targetCardId !== undefined || inst.targetSeatId !== undefined) {
          inst.targetCardId = newCardId
          delete inst.targetSeatId
        }
      }
    } else if (answer.startsWith('seat:')) {
      const newSeatId = Number(answer.slice(5))
      if (Array.isArray(liveItem.targets) && liveItem.targets.length > 0) {
        const old = liveItem.targets[0]
        const { cardId: _c, ...rest } = old
        replaceTarget(ctx.seats, liveItem, 0, { ...rest, seatId: newSeatId })
      }
      liveItem.targetSeatId = newSeatId
      delete liveItem.targetCardId
      for (const inst of liveItem.instructions ?? []) {
        if (inst.targetCardId !== undefined || inst.targetSeatId !== undefined) {
          inst.targetSeatId = newSeatId
          delete inst.targetCardId
        }
      }
    }
    // Changing targets this way does NOT trigger Psychic Battle (no target-chosen event emitted!).
    return undefined
  },
  describe: () => 'resolve Psychic Battle reveal and optional target change',
})

// Show and Tell: put all bound hand cards from multiple players onto the battlefield simultaneously.
export const putBoundHandCardsOntoBattlefieldSimultaneously = defineOp({
  op: 'putBoundHandCardsOntoBattlefieldSimultaneously',
  fields: {
    cardsFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const raw = ctx.bindings?.[step.cardsFrom]
    const entries = Array.isArray(raw) ? raw : raw ? [raw] : []
    const toPlace = []
    for (const entry of entries) {
      const cardId = entry?.cardId
      if (typeof cardId !== 'string') continue
      const owner = ctx.seats.find((s) => !s.isEliminated && (s.handCards ?? []).some((c) => c.id === cardId))
      if (!owner) continue
      const idx = owner.handCards.findIndex((c) => c.id === cardId)
      if (idx === -1) continue
      const [card] = owner.handCards.splice(idx, 1)
      owner.handCount = owner.handCards.length
      toPlace.push({ owner, card })
    }
    if (toPlace.length === 0) return undefined
    const enteredIds = toPlace.map(({ card }) => card.id)
    for (const { owner, card } of toPlace) {
      card.ownerSeatId = owner.id
      const beforeLen = ctx.events.length
      const placed = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, owner, card, ctx.events, 'hand')
      if (!placed.ok || !placed.entered) continue
      const event = ctx.events.slice(beforeLen).find((e) => e?.type === 'permanent-entered' && e.cardId === card.id)
      if (event) {
        event.wasCast = false
        event.enteredFromZone = 'hand'
        event.enteredFromSeatId = owner.id
        if (enteredIds.length > 1) {
          Object.defineProperty(event, 'enteredWith', {
            value: enteredIds.filter((id) => id !== card.id),
            enumerable: false,
            configurable: true,
          })
        }
      }
    }
    return undefined
  },
  describe: () => 'put chosen hand cards onto the battlefield simultaneously',
})

// #19 Derevi, Empyrial Tactician: Put this card onto the battlefield from the command zone.
export const putSelfFromCommandZoneToBattlefield = defineOp({
  op: 'putSelfFromCommandZoneToBattlefield',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const cardId = ctx.stackObject?.sourceCardId
    if (!controller || typeof cardId !== 'string') return undefined
    const card = removeCardFromCommandZone(controller, cardId)
    if (!card) return undefined
    card.ownerSeatId = controller.id
    const beforeLen = ctx.events.length
    const placed = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'command')
    if (placed.ok && placed.entered) {
      const ev = ctx.events.slice(beforeLen).find((e) => e?.type === 'permanent-entered' && e.cardId === card.id)
      if (ev) { ev.wasCast = false; ev.enteredFromZone = 'command'; ev.enteredFromSeatId = controller.id }
    }
    return undefined
  },
  describe: () => 'put this card onto the battlefield from the command zone',
})

// Return permanent(s) to their owner's command zone (Hellkite Courser delayed return; also emits permanent-put-into-command-zone for Reyhan).
export const returnPermanentToCommandZone = defineOp({
  op: 'returnPermanentToCommandZone',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      const idx = (seat.battlefieldCards ?? []).findIndex((c) => c.id === card.id)
      if (idx === -1) continue
      const snapshot = structuredClone(card)
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      const owner = ctx.seats.find((s) => s.id === ownerSeatId) ?? seat
      clearCardAttachments(ctx.seats, card.id)
      countBattlefieldExit(card)
      seat.battlefieldCards.splice(idx, 1)
      seat.battlefieldCount = seat.battlefieldCards.length
      const cleaned = cleanCardForLibrary(card)
      if (!owner.commanderCard) owner.commanderCard = cleaned
      else if (!owner.partnerCommanderCard) owner.partnerCommanderCard = cleaned
      else {
        owner.commandZoneCards ??= []
        owner.commandZoneCards.push(cleaned)
        owner.commandZoneCount = owner.commandZoneCards.length
      }
      ctx.events.push({
        type: 'permanent-put-into-command-zone',
        cardId: card.id,
        seatId: seat.id,
        ownerSeatId: owner.id,
        cardName: card.name,
        typeLine: card.type_line,
        cardSnapshot: snapshot,
      })
      ctx.events.push({
        type: 'permanent-left-battlefield',
        cardId: card.id,
        seatId: seat.id,
        ownerSeatId: owner.id,
        cardName: card.name,
        destination: 'command',
        cardSnapshot: snapshot,
      })
    }
    return undefined
  },
  describe: () => 'return permanent to the command zone',
})

// ---------------------------------------------------------------------------
// 9. setChosenPermanent & setChosenOpponent (Zenos yae Galvus // Shinryu)
// ---------------------------------------------------------------------------
export const setChosenPermanent = defineOp({
  op: 'setChosenPermanent',
  fields: {
    from: BINDING_NAME,
  },
  execute(ctx, step) {
    const sourceEntry = liveSourceEntry(ctx)
    if (!sourceEntry) return undefined
    const bound = ctx.bindings?.[step.from]
    const entry = Array.isArray(bound) ? bound[0] : bound
    if (!entry?.cardId) return undefined
    const target = findBattlefieldCard(ctx.seats, entry.cardId)?.card
    sourceEntry.card.chosenPermanentCardId = entry.cardId
    sourceEntry.card.chosenPermanentExits = Number.isSafeInteger(target?.battlefieldExits) ? target.battlefieldExits : 0
    return undefined
  },
  describe: () => 'record the chosen permanent on the source',
})

export const ZONES_BATTLEFIELD_CHOICES_AND_COMMAND_OPS = [
  p64fManifoldInsights,
  p64fNoteLifeTotal,
  p64fSacrificeChosenPermanent,
  p64fSetChosenNumber,
  p64fSetEntryChosenPermanent,
  p64fSwordPointDiplomacy,
  p65aHoldForRansomSacrifice,
  p65aSoulgorgerEnter,
  p65aWorldsoulsRageLands,
  p65fDragonWhelpPump,
  p65fTandemTakedown,
  psychicBattleResolve,
  putBoundHandCardsOntoBattlefieldSimultaneously,
  putSelfFromCommandZoneToBattlefield,
  returnPermanentToCommandZone,
  setChosenPermanent,
]
