// Comprehensive Rules domain effect operations: library-search-dig.

import { findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { changeLifeTotalForRules } from '../../../rules-state.mjs'
import { putCardIntoGraveyard, putCardsIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { moveCardToExile, moveCardToHand } from '../../../table/card-movement.mjs'
import { shuffleCards, shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { cardTypeLineInZone } from '../../object-characteristics.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  defineAdaptedOp,
  getAllOpponents,
  normalizeP64fAnswer,
  readBoundCardIds,
  seatCanSearch,
  selectedIdsFromAnswer,
  typeHead,
} from './op-context-helpers.mjs'
import { cryptoShuffleLibrary, findExileCard, lookupCardAcrossZones, syncCounts } from './op-zone-helpers.mjs'

// ============================================================================
// #5 Burning-Rune Demon:
//    You may search your library for exactly two cards not named Burning-Rune Demon
//    that have different names. If you do, reveal those cards. An opponent chooses
//    one of them. Put the chosen card into your hand and the other into your graveyard,
//    then shuffle.
// ============================================================================
const p65eBurningRuneDemon = defineOp({
  op: 'p65eBurningRuneDemon',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    if (!resume?.state) {
      if (!seatCanSearch(ctx, you.id)) return undefined
      return {
        decision: {
          type: 'yesNo',
          chooserSeatId: you.id,
          prompt: 'Search your library for two cards not named Burning-Rune Demon with different names?',
          yesLabel: 'Search',
          noLabel: 'Decline',
        },
        state: { phase: 'may' },
      }
    }
    const phase = resume.state.phase
    if (phase === 'may') {
      if (resume.answer?.accepted !== true && resume.answer?.value !== true && resume.answer?.value !== 'yes') {
        return undefined
      }
      const eligible = (you.mainDeck ?? []).filter((c) => c.name !== 'Burning-Rune Demon')
      const distinctNames = new Set(eligible.map((c) => c.name))
      if (distinctNames.size < 2) {
        cryptoShuffleLibrary(you, ctx.events, true, you.id)
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: 'Search your library for exactly two cards not named Burning-Rune Demon with different names (or choose 0 to fail to find).',
          min: 0,
          max: 2,
          options: eligible.map((c) => ({ id: c.id, name: c.name, seatId: you.id })),
        },
        state: { phase: 'pick' },
      }
    }
    if (phase === 'pick') {
      const ids = selectedIdsFromAnswer(resume.answer)
      const picked = ids.map((id) => (you.mainDeck ?? []).find((c) => c.id === id && c.name !== 'Burning-Rune Demon')).filter(Boolean)
      if (picked.length !== 2 || picked[0].name === picked[1].name) {
        cryptoShuffleLibrary(you, ctx.events, true, you.id)
        return undefined
      }
      const opps = getAllOpponents(ctx, you.id)
      const chooser = opps[0]
      if (!chooser) {
        // No opponent: put first into hand, second into graveyard, shuffle.
        const idx0 = you.mainDeck.findIndex((c) => c.id === picked[0].id)
        if (idx0 >= 0) {
          const [c0] = you.mainDeck.splice(idx0, 1)
          you.handCards.push(c0)
        }
        const idx1 = you.mainDeck.findIndex((c) => c.id === picked[1].id)
        if (idx1 >= 0) {
          const [c1] = you.mainDeck.splice(idx1, 1)
          putCardIntoGraveyard(you, c1, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
        }
        syncCounts(you)
        cryptoShuffleLibrary(you, ctx.events, true, you.id)
        return undefined
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: chooser.id,
          prompt: 'Choose one of the revealed cards to put into its owner\'s hand (the other goes into their graveyard).',
          options: picked.map((c) => ({ value: c.id, label: c.name })),
        },
        state: { phase: 'oppChoose', cardIds: picked.map((c) => c.id) },
      }
    }
    if (phase === 'oppChoose') {
      const [idA, idB] = resume.state.cardIds
      const chosenId = resume.answer?.value === idB ? idB : idA
      const otherId = chosenId === idA ? idB : idA
      const idxChosen = (you.mainDeck ?? []).findIndex((c) => c.id === chosenId)
      if (idxChosen >= 0) {
        const [chosen] = you.mainDeck.splice(idxChosen, 1)
        you.handCards.push(chosen)
      }
      const idxOther = (you.mainDeck ?? []).findIndex((c) => c.id === otherId)
      if (idxOther >= 0) {
        const [other] = you.mainDeck.splice(idxOther, 1)
        putCardIntoGraveyard(you, other, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
      }
      syncCounts(you)
      cryptoShuffleLibrary(you, ctx.events, true, you.id)
      return undefined
    }
    return undefined
  },
  describe: () => 'Burning-Rune Demon search two differently named cards and split with opponent',
})

// ============================================================================
// #83 Doomsday:
//     Search your library and graveyard for five cards and exile the rest. Put
//     the chosen cards on top of your library in any order. You lose half your
//     life, rounded up.
// ============================================================================
const p65eDoomsday = defineOp({
  op: 'p65eDoomsday',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    if (!resume?.state) {
      const canSearchLib = seatCanSearch(ctx, you.id)
      const options = [
        ...(canSearchLib ? (you.mainDeck ?? []).map((c) => ({ id: c.id, name: `${c.name} (library)`, seatId: you.id })) : []),
        ...(you.graveyardCards ?? []).map((c) => ({ id: c.id, name: `${c.name} (graveyard)`, seatId: you.id })),
      ]
      const pickCount = Math.min(5, options.length)
      if (pickCount === 0) {
        // Still exile everything in library and graveyard, and lose half life rounded up!
        for (const c of [...(you.mainDeck ?? [])]) {
          moveCardToExile(ctx.seats, { id: c.id, sourceZone: 'library', sourceSeatId: you.id, targetSeatId: you.id })
        }
        for (const c of [...(you.graveyardCards ?? [])]) {
          moveCardToExile(ctx.seats, { id: c.id, sourceZone: 'graveyard', sourceSeatId: you.id, targetSeatId: you.id })
        }
        syncCounts(you)
        const loss = Math.ceil(Math.max(0, you.lifeTotal) / 2)
        if (loss > 0) changeLifeTotalForRules(ctx.seats, ctx.turnState, you.id, -loss, ctx.events, { reason: 'effect' })
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: `Doomsday: Choose ${pickCount} card(s) from your library and graveyard (in top-to-bottom order; the rest are exiled).`,
          min: pickCount,
          max: pickCount,
          options,
        },
        state: { pickCount },
      }
    }
    const chosenIds = selectedIdsFromAnswer(resume.answer).slice(0, 5)
    const chosenSet = new Set(chosenIds)
    const chosenCardsById = new Map()

    // Extract chosen cards & exile all unchosen cards from library and graveyard.
    const nextDeck = []
    for (const c of [...(you.mainDeck ?? [])]) {
      if (chosenSet.has(c.id)) {
        chosenCardsById.set(c.id, c)
      } else {
        moveCardToExile(ctx.seats, { id: c.id, sourceZone: 'library', sourceSeatId: you.id, targetSeatId: you.id })
        ctx.events.push({ type: 'card-exiled', seatId: you.id, cardId: c.id, fromZone: 'library' })
      }
    }
    for (const c of [...(you.graveyardCards ?? [])]) {
      if (chosenSet.has(c.id)) {
        chosenCardsById.set(c.id, c)
      } else {
        moveCardToExile(ctx.seats, { id: c.id, sourceZone: 'graveyard', sourceSeatId: you.id, targetSeatId: you.id })
        ctx.events.push({ type: 'card-exiled', seatId: you.id, cardId: c.id, fromZone: 'graveyard', from: 'graveyard' })
      }
    }
    // Remove chosen cards from graveyard/library and place on top of library in chosen order.
    you.graveyardCards = (you.graveyardCards ?? []).filter((c) => !chosenSet.has(c.id))
    for (const id of chosenIds) {
      const card = chosenCardsById.get(id)
      if (card) nextDeck.push(card)
    }
    you.mainDeck = nextDeck
    syncCounts(you)

    const loss = Math.ceil(Math.max(0, you.lifeTotal) / 2)
    if (loss > 0) {
      changeLifeTotalForRules(ctx.seats, ctx.turnState, you.id, -loss, ctx.events, { reason: 'effect' })
    }
    return undefined
  },
  describe: () => 'search library and graveyard for 5 cards, exile rest, stack on top, lose half life rounded up',
})

// ============================================================================
// #10 Druid of the Emerald Grove:
//     Search library for up to two basic land cards, reveal them, roll d20:
//     1-9: hand; 10-19: one tapped to battlefield, other to hand; 20+: both tapped.
// ============================================================================
const p65eDruidOfEmeraldGrove = defineOp({
  op: 'p65eDruidOfEmeraldGrove',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const isBasicLand = (c) => /\bBasic\b/i.test(typeHead(c)) && /\bLand\b/i.test(typeHead(c))
    if (!resume?.state) {
      if (!seatCanSearch(ctx, you.id)) {
        const roll = randomInt(1, 21)
        ctx.events.push({ type: 'die-rolled', seatId: you.id, sides: 20, result: roll })
        return undefined
      }
      const basics = (you.mainDeck ?? []).filter(isBasicLand)
      if (basics.length === 0) {
        const roll = randomInt(1, 21)
        ctx.events.push({ type: 'die-rolled', seatId: you.id, sides: 20, result: roll })
        cryptoShuffleLibrary(you, ctx.events, true, you.id)
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: 'Search your library for up to two basic land cards.',
          min: 0,
          max: Math.min(2, basics.length),
          options: basics.map((c) => ({ id: c.id, name: c.name, seatId: you.id })),
        },
        state: { phase: 'search' },
      }
    }
    const putTappedOntoBf = (cardId) => {
      const idx = (you.mainDeck ?? []).findIndex((c) => c.id === cardId)
      if (idx < 0) return
      const [c] = you.mainDeck.splice(idx, 1)
      syncCounts(you)
      putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, you, c, ctx.events, 'library')
      const entered = findBattlefieldCard(ctx.seats, c.id)
      if (entered) {
        entered.card.rotation = 90
        entered.card.tapped = true
      }
    }
    const putIntoHand = (cardId) => {
      const idx = (you.mainDeck ?? []).findIndex((c) => c.id === cardId)
      if (idx < 0) return
      const [c] = you.mainDeck.splice(idx, 1)
      you.handCards.push(c)
      syncCounts(you)
    }
    if (resume.state.phase === 'search') {
      const chosenIds = selectedIdsFromAnswer(resume.answer).slice(0, 2)
      const roll = randomInt(1, 21)
      ctx.events.push({ type: 'die-rolled', seatId: you.id, sides: 20, result: roll })
      if (chosenIds.length === 0) {
        cryptoShuffleLibrary(you, ctx.events, true, you.id)
        return undefined
      }
      if (roll <= 9) {
        for (const id of chosenIds) putIntoHand(id)
        cryptoShuffleLibrary(you, ctx.events, true, you.id)
        return undefined
      }
      if (roll >= 20) {
        for (const id of chosenIds) putTappedOntoBf(id)
        cryptoShuffleLibrary(you, ctx.events, true, you.id)
        return undefined
      }
      // 10-19
      if (chosenIds.length === 1) {
        putTappedOntoBf(chosenIds[0])
        cryptoShuffleLibrary(you, ctx.events, true, you.id)
        return undefined
      }
      const cardA = (you.mainDeck ?? []).find((c) => c.id === chosenIds[0])
      const cardB = (you.mainDeck ?? []).find((c) => c.id === chosenIds[1])
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: you.id,
          prompt: `Rolled ${roll} (10-19): Choose which basic land to put onto the battlefield tapped (the other goes to your hand).`,
          options: [
            { value: chosenIds[0], label: cardA?.name ?? chosenIds[0] },
            { value: chosenIds[1], label: cardB?.name ?? chosenIds[1] },
          ],
        },
        state: { phase: 'pickTapped', chosenIds },
      }
    }
    if (resume.state.phase === 'pickTapped') {
      const [idA, idB] = resume.state.chosenIds
      const bfId = resume.answer?.value === idB ? idB : idA
      const handId = bfId === idA ? idB : idA
      putTappedOntoBf(bfId)
      putIntoHand(handId)
      cryptoShuffleLibrary(you, ctx.events, true, you.id)
      return undefined
    }
    return undefined
  },
  describe: () => 'search up to two basic lands and roll d20 for destination',
})

// ============================================================================
// ============================================================================
// #17 Grim Reminder:
//     Search your library for a nonland card and reveal it. Each opponent who
//     cast a spell this turn with the same name as that card loses 6 life. Then shuffle.
// ============================================================================
const p65eGrimReminderSearch = defineOp({
  op: 'p65eGrimReminderSearch',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    if (!resume?.state) {
      if (!seatCanSearch(ctx, you.id)) return undefined
      const nonlands = (you.mainDeck ?? []).filter((c) => !/\bLand\b/i.test(typeHead(c)))
      if (nonlands.length === 0) {
        cryptoShuffleLibrary(you, ctx.events, true, you.id)
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: 'Search your library for a nonland card and reveal it (or choose 0 to fail to find).',
          min: 0,
          max: 1,
          options: nonlands.map((c) => ({ id: c.id, name: c.name, seatId: you.id })),
        },
        state: { phase: 'search' },
      }
    }
    const [pickedId] = selectedIdsFromAnswer(resume.answer)
    const picked = pickedId ? (you.mainDeck ?? []).find((c) => c.id === pickedId && !/\bLand\b/i.test(typeHead(c))) : null
    if (picked) {
      const history = ctx.turnState.spellsCastThisTurn ?? []
      for (const opp of getAllOpponents(ctx, you.id)) {
        const oppCastSameName = history.some((entry) => entry.seatId === opp.id && entry.name === picked.name)
        if (oppCastSameName) {
          changeLifeTotalForRules(ctx.seats, ctx.turnState, opp.id, -6, ctx.events, { reason: 'effect' })
        }
      }
    }
    cryptoShuffleLibrary(you, ctx.events, true, you.id)
    return undefined
  },
  describe: () => 'search library for nonland card; opponents who cast same name lose 6 life',
})

// ============================================================================
// #25 Morality Shift:
//     Exchange your graveyard and library. Then shuffle your library.
// ============================================================================
const p65eMoralityShift = defineOp({
  op: 'p65eMoralityShift',
  fields: {},
  execute(ctx) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const oldLibrary = [...(you.mainDeck ?? [])]
    const oldGraveyard = [...(you.graveyardCards ?? [])]
    you.mainDeck = oldGraveyard
    you.graveyardCards = []
    you.graveyardCount = 0
    if (oldLibrary.length > 0) {
      putCardsIntoGraveyard(you, oldLibrary, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
    }
    syncCounts(you)
    cryptoShuffleLibrary(you, ctx.events, false, you.id)
    return undefined
  },
  describe: () => 'exchange graveyard and library, then shuffle',
})

// ============================================================================
// #29 Signal the Clans:
//     Search your library for three creature cards and reveal them. If you reveal
//     three cards with different names, choose one of them at random and put that
//     card into your hand. Shuffle the rest into your library.
// ============================================================================
const p65eSignalTheClans = defineOp({
  op: 'p65eSignalTheClans',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    if (!resume?.state) {
      if (!seatCanSearch(ctx, you.id)) return undefined
      const creatures = (you.mainDeck ?? []).filter((c) => /\bCreature\b/i.test(typeHead(c)))
      if (creatures.length === 0) {
        cryptoShuffleLibrary(you, ctx.events, true, you.id)
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: 'Search your library for three creature cards with different names (or fewer to fail to find).',
          min: 0,
          max: Math.min(3, creatures.length),
          options: creatures.map((c) => ({ id: c.id, name: c.name, seatId: you.id })),
        },
        state: { phase: 'search' },
      }
    }
    const ids = selectedIdsFromAnswer(resume.answer).slice(0, 3)
    const picked = ids.map((id) => (you.mainDeck ?? []).find((c) => c.id === id && /\bCreature\b/i.test(typeHead(c)))).filter(Boolean)
    const distinctNames = new Set(picked.map((c) => c.name))
    if (picked.length === 3 && distinctNames.size === 3) {
      const chosen = picked[randomInt(3)]
      const idx = (you.mainDeck ?? []).findIndex((c) => c.id === chosen.id)
      if (idx >= 0) {
        const [card] = you.mainDeck.splice(idx, 1)
        you.handCards.push(card)
        syncCounts(you)
      }
    }
    cryptoShuffleLibrary(you, ctx.events, true, you.id)
    return undefined
  },
  describe: () => 'search 3 differently named creatures, put 1 at random into hand, shuffle rest',
})

// #10 Ecological Appreciation: Search library and graveyard for up to 4 creature cards with different names
// and MV <= X; opponent chooses 2 to shuffle into library; put rest onto battlefield.
export const searchLibraryAndGraveyardSplit = defineOp({
  op: 'searchLibraryAndGraveyardSplit',
  decides: true,
  fields: {
    player: PLAYER_REF,
    maxManaValue: QUANTITY,
  },
  execute(ctx, step, resume = {}) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat) return undefined
    const maxMv = Math.max(0, evaluateQuantity(ctx, step.maxManaValue))

    if (!resume.state) {
      const candidates = [
        ...(seat.mainDeck ?? []).map((c) => ({ card: c, zone: 'library' })),
        ...(seat.graveyardCards ?? []).map((c) => ({ card: c, zone: 'graveyard' })),
      ].filter(({ card }) => /\bCreature\b/i.test(cardTypeLineInZone(card)) && (card.cmc ?? 0) <= maxMv)
      if (candidates.length === 0) {
        shuffleCards(seat.mainDeck ?? [])
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: seat.id,
          min: 0,
          max: Math.min(4, candidates.length),
          differentNames: true,
          prompt: `Choose up to four creature cards with different names and mana value ${maxMv} or less.`,
          options: candidates.map(({ card, zone }) => ({
            id: card.id,
            seatId: seat.id,
            name: String(card.name ?? 'Card').slice(0, 200),
            label: `${card.name} (${zone})`,
          })),
        },
        state: { stage: 'search', maxMv },
      }
    }

    if (resume.state.stage === 'search') {
      const ids = Array.isArray(resume.answer?.cardIds) ? [...new Set(resume.answer.cardIds)].slice(0, 4) : []
      const picked = []
      const seenNames = new Set()
      for (const id of ids) {
        const libCard = (seat.mainDeck ?? []).find((c) => c.id === id)
        const gyCard = !libCard ? (seat.graveyardCards ?? []).find((c) => c.id === id) : null
        const c = libCard ?? gyCard
        if (!c || !/\bCreature\b/i.test(cardTypeLineInZone(c)) || (c.cmc ?? 0) > resume.state.maxMv) continue
        if (seenNames.has(c.name)) continue
        seenNames.add(c.name)
        picked.push({ id: c.id, name: c.name, zone: libCard ? 'library' : 'graveyard' })
      }
      if (picked.length === 0) {
        shuffleCards(seat.mainDeck ?? [])
        return undefined
      }
      const opponents = (ctx.seats ?? []).filter((s) => s.id !== seat.id && s.resumeToken && !s.isEliminated)
      const opponent = opponents[0]
      if (!opponent || picked.length <= 2) {
        for (const p of picked) {
          if (p.zone === 'graveyard') {
            const idx = seat.graveyardCards.findIndex((c) => c.id === p.id)
            if (idx >= 0) {
              const [moved] = seat.graveyardCards.splice(idx, 1)
              seat.mainDeck.push(moved)
            }
          }
        }
        seat.graveyardCount = seat.graveyardCards.length
        shuffleCards(seat.mainDeck)
        seat.deckCount = seat.mainDeck.length
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: opponent.id,
          min: 2,
          max: 2,
          prompt: 'Choose two of those cards to shuffle into their owner\'s library (the rest enter the battlefield).',
          options: picked.map((p) => ({ id: p.id, seatId: seat.id, name: p.name })),
        },
        state: { stage: 'split', picked },
      }
    }

    if (resume.state.stage === 'split') {
      const picked = resume.state.picked ?? []
      const chosenIds = new Set((resume.answer?.cardIds ?? []).slice(0, 2))
      for (const p of picked) {
        if (chosenIds.has(p.id) && p.zone === 'graveyard') {
          const idx = seat.graveyardCards.findIndex((c) => c.id === p.id)
          if (idx >= 0) {
            const [moved] = seat.graveyardCards.splice(idx, 1)
            seat.mainDeck.push(moved)
          }
        }
      }
      for (const p of picked) {
        if (chosenIds.has(p.id)) continue
        const list = p.zone === 'library' ? seat.mainDeck : seat.graveyardCards
        const idx = list.findIndex((c) => c.id === p.id)
        if (idx < 0) continue
        const [card] = list.splice(idx, 1)
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, p.zone)
      }
      seat.graveyardCount = seat.graveyardCards.length
      shuffleCards(seat.mainDeck)
      seat.deckCount = seat.mainDeck.length
      return undefined
    }
    return undefined
  },
  describe: () => 'search library and graveyard for up to four creature cards with different names and opponent splits two',
})

// ---------------------------------------------------------------------------
// 2. Don't Blink (#6): shuffle creatures entering from exile / cast from exile this turn
// ---------------------------------------------------------------------------
export const shuffleExileEnteringCreaturesThisTurn = defineAdaptedOp({
  op: 'shuffleExileEnteringCreaturesThisTurn',
  fields: {},
  execute(ctx) {
    addPlayerEffect(ctx.turnState, {
      kind: 'shuffleExileEnteringCreatures',
      seatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId,
      createdTurnNumber: ctx.turnState.turnNumber,
    })
    return undefined
  },
  describe: () => 'shuffle creatures entering from exile into library this turn',
})

export const LIBRARY_DOOMSDAY_AND_SPLIT_OPS = [
  p65eBurningRuneDemon,
  p65eDoomsday,
  p65eDruidOfEmeraldGrove,
  p65eGrimReminderSearch,
  p65eMoralityShift,
  p65eSignalTheClans,
  searchLibraryAndGraveyardSplit,
  shuffleExileEnteringCreaturesThisTurn,
]
