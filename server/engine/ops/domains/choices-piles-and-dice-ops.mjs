// Comprehensive Rules domain effect operations: choices-votes-naming.

import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { sacrificePermanentForRules } from '../../../rules-state.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { notePublicReveals } from '../../damage-history.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { integer, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  canPermanentBeSacrificed,
  cardsShareCreatureType,
  COLOR_NAME_OPTIONS,
  getAllOpponents,
  getSourceLki,
  getTargetCardsFromStack,
  getTempStash,
  isCreatureTypeLine,
  parseStat,
  readBoundCardIds,
  readBoundString,
  seatsInTurnOrder,
  selectedIdsFromAnswer,
  STOP_VALUE,
  TEMP_CARDS_SYM,
  typeHead,
} from './op-context-helpers.mjs'
import {
  createP65eTokens,
  findExileCard,
  findGraveyardCard,
  putCardInExile,
  putCardInHand,
  putCardsOnLibraryBottomRandom,
  syncCounts,
} from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function cardColorsOf(card) {
  if (Array.isArray(card?.colors) && card.colors.length > 0) return card.colors.map((c) => String(c).toUpperCase())
  const mc = String(card?.mana_cost ?? '')
  const out = []
  for (const code of ['W', 'U', 'B', 'R', 'G']) {
    if (mc.includes(code)) out.push(code)
  }
  return out
}

const COLOR_TO_CODE = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', W: 'W', U: 'U', B: 'B', R: 'R', G: 'G' }

const FAERIE_ROGUE_TOKEN = {
  name: 'Faerie Rogue',
  typeLine: 'Token Creature — Faerie Rogue',
  power: 1,
  toughness: 1,
  colors: ['U', 'B'],
  keywords: ['Flying'],
}

// ---------------------------------------------------------------------------
// 27. Orcish Librarian (#39): look at top 8, exile 4 at random, put rest on top in any order
// ---------------------------------------------------------------------------
const p65dOrcishLibrarian = defineOp({
  op: 'p65dOrcishLibrarian',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const stash = getTempStash(ctx.turnState)
    if (resume.state) {
      const { stashId } = resume.state
      const remaining = stash[stashId] ?? []
      delete stash[stashId]
      const orderedIds = Array.isArray(resume.answer?.orderedIds) ? resume.answer.orderedIds : remaining.map((c) => c.id)
      const ordered = []
      const byId = new Map(remaining.map((c) => [c.id, c]))
      for (const id of orderedIds) {
        const c = byId.get(id)
        if (c) {
          ordered.push(c)
          byId.delete(id)
        }
      }
      for (const c of byId.values()) ordered.push(c)
      controller.mainDeck ??= []
      for (let i = ordered.length - 1; i >= 0; i -= 1) {
        controller.mainDeck.push(ordered[i])
      }
      controller.deckCount = controller.mainDeck.length
      return undefined
    }
    const deck = controller.mainDeck ?? []
    const take = Math.min(8, deck.length)
    if (take === 0) return undefined
    const looked = deck.splice(deck.length - take, take).reverse()
    controller.deckCount = deck.length
    ctx.events.push({ type: 'cards-looked-at', seatId: controller.id, ownerSeatId: controller.id, cardIds: looked.map((c) => c.id) })
    const exileCount = Math.min(4, looked.length)
    const pool = [...looked]
    for (let i = 0; i < exileCount; i += 1) {
      const idx = randomInt(pool.length)
      const [exiled] = pool.splice(idx, 1)
      putCardInExile(controller, exiled)
    }
    if (pool.length === 0) return undefined
    if (pool.length === 1) {
      controller.mainDeck.push(pool[0])
      controller.deckCount = controller.mainDeck.length
      return undefined
    }
    const stashId = randomUUID()
    stash[stashId] = pool
    return {
      decision: {
        type: 'orderObjects',
        chooserSeatId: controller.id,
        prompt: 'Put the remaining cards on top of your library in any order (first is top).',
        options: pool.map((c) => ({ id: c.id, label: c.name })),
      },
      state: { stashId },
    }
  },
  describe: () => 'look at top 8, exile 4 at random, put rest on top in any order',
})

const p65dRerollStoredDice = defineOp({
  op: 'p65dRerollStoredDice',
  decides: true,
  fields: {
    sides: integer({ min: 2, max: 100 }),
  },
  execute(ctx, step, resume = {}) {
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (!live || !Array.isArray(live.storedDieResults) || live.storedDieResults.length === 0) return undefined
    if (resume.state) {
      const indices = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds : []
      for (const raw of indices) {
        const idx = Number.parseInt(String(raw).replace(/^die:/, ''), 10)
        if (Number.isSafeInteger(idx) && idx >= 0 && idx < live.storedDieResults.length) {
          const roll = randomInt(step.sides) + 1
          live.storedDieResults[idx] = roll
          ctx.events.push({
            type: 'die-rolled',
            seatId: ctx.stackObject.controllerSeatId,
            sourceCardId: live.id,
            sides: step.sides,
            result: roll,
          })
        }
      }
      return undefined
    }
    return {
      decision: {
        type: 'chooseObjects',
        chooserSeatId: ctx.stackObject.controllerSeatId,
        prompt: 'Choose any number of stored die results to reroll.',
        min: 0,
        max: live.storedDieResults.length,
        options: live.storedDieResults.map((val, idx) => ({
          id: `die:${idx}`,
          name: `Die #${idx + 1}: ${val}`,
          seatId: ctx.stackObject.controllerSeatId,
        })),
      },
      state: { phase: 'reroll' },
    }
  },
  describe: () => 'choose any number of stored die results to reroll',
})

// ---------------------------------------------------------------------------
// 33. Centaur of Attention (#51): roll 5 d6 and store; reroll any number at beginning of combat
// ---------------------------------------------------------------------------
const p65dRollAndStoreDice = defineOp({
  op: 'p65dRollAndStoreDice',
  fields: {
    count: integer({ min: 1, max: 20 }),
    sides: integer({ min: 2, max: 100 }),
  },
  execute(ctx, step) {
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (!live) return undefined
    const results = []
    for (let i = 0; i < step.count; i += 1) {
      const roll = randomInt(step.sides) + 1
      results.push(roll)
      ctx.events.push({
        type: 'die-rolled',
        seatId: ctx.stackObject.controllerSeatId,
        sourceCardId: live.id,
        sides: step.sides,
        result: roll,
      })
    }
    live.storedDieResults = results
    return undefined
  },
  describe: (step) => `roll ${step.count} d${step.sides} and store results on source`,
})

// ---------------------------------------------------------------------------
// 21. Tajuru Paragon (#32): reveal top 6, put up to 1 sharing creature type with source into hand, rest bottom random
// ---------------------------------------------------------------------------
const p65dTajuruParagonReveal = defineOp({
  op: 'p65dTajuruParagonReveal',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const stash = getTempStash(ctx.turnState)
    if (resume.state) {
      const { stashId } = resume.state
      const cards = stash[stashId] ?? []
      delete stash[stashId]
      const chosenId = resume.answer?.value
      const rest = []
      for (const c of cards) {
        if (typeof chosenId === 'string' && chosenId !== STOP_VALUE && c.id === chosenId) {
          putCardInHand(controller, c)
        } else {
          rest.push(c)
        }
      }
      putCardsOnLibraryBottomRandom(controller, rest)
      return undefined
    }
    const deck = controller.mainDeck ?? []
    const take = Math.min(6, deck.length)
    if (take === 0) return undefined
    const revealed = deck.splice(deck.length - take, take).reverse()
    controller.deckCount = deck.length
    notePublicReveals(ctx.turnState, controller.id, revealed)
    ctx.events.push({ type: 'cards-revealed', seatId: controller.id, cardIds: revealed.map((c) => c.id) })

    const liveSource = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    const lki = getSourceLki(ctx)
    const srcCard = liveSource ?? lki?.card ?? ctx.stackObject.cardSnapshot
    const srcCh = liveSource
      ? deriveCardCharacteristics(liveSource, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      : (lki?.characteristics ?? null)

    const matching = revealed.filter((c) => {
      const ch = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      return srcCard && cardsShareCreatureType(srcCard, srcCh, c, ch)
    })
    if (matching.length === 0) {
      putCardsOnLibraryBottomRandom(controller, revealed)
      return undefined
    }
    const stashId = randomUUID()
    stash[stashId] = revealed
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: 'Put a card sharing a creature type with Tajuru Paragon into your hand (or decline).',
        options: [
          ...matching.map((c) => ({ value: c.id, label: c.name })),
          { value: STOP_VALUE, label: 'Decline' },
        ],
      },
      state: { stashId },
    }
  },
  describe: () => 'reveal top 6, put up to 1 card sharing a creature type with source into hand, rest bottom random',
})

// ---------------------------------------------------------------------------
// 39. Whims of the Fates (#61): each player separates permanents into 3 piles; sacrifice 1 pile at random
// ---------------------------------------------------------------------------
const p65dWhimsOfTheFates = defineOp({
  op: 'p65dWhimsOfTheFates',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const ordered = seatsInTurnOrder(ctx, ctx.stackObject.controllerSeatId)
    const st = resume.state ? structuredClone(resume.state) : {
      seatIds: ordered.map((s) => s.id),
      seatIdx: 0,
      cardIds: null,
      cardIdx: 0,
      pilesBySeat: {},
    }
    if (resume.state) {
      const sid = st.seatIds[st.seatIdx]
      const cid = st.cardIds[st.cardIdx]
      const pileNum = ['0', '1', '2'].includes(String(resume.answer?.value)) ? Number(resume.answer.value) : 0
      st.pilesBySeat[sid] ??= [[], [], []]
      st.pilesBySeat[sid][pileNum].push(cid)
      st.cardIdx += 1
    }
    while (st.seatIdx < st.seatIds.length) {
      const sid = st.seatIds[st.seatIdx]
      const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
      if (!st.cardIds) {
        st.cardIds = (seat?.battlefieldCards ?? []).map((c) => c.id)
        st.cardIdx = 0
        st.pilesBySeat[sid] = [[], [], []]
      }
      if (st.cardIdx < st.cardIds.length) {
        const card = (seat?.battlefieldCards ?? []).find((c) => c.id === st.cardIds[st.cardIdx])
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: sid,
            prompt: `Assign ${card?.name ?? 'permanent'} to Pile 1, Pile 2, or Pile 3.`,
            options: [
              { value: '0', label: 'Pile 1' },
              { value: '1', label: 'Pile 2' },
              { value: '2', label: 'Pile 3' },
            ],
          },
          state: st,
        }
      }
      st.seatIdx += 1
      st.cardIds = null
    }
    for (const sid of st.seatIds) {
      const piles = st.pilesBySeat[sid] ?? [[], [], []]
      const chosenPile = piles[randomInt(3)]
      for (const cid of chosenPile) {
        const found = findBattlefieldCard(ctx.seats, cid)
        if (!found || found.seat.id !== sid) continue
        if (!canPermanentBeSacrificed(found.card, ctx.seats, ctx.turnState)) continue
        const res = sacrificePermanentForRules(ctx.seats, ctx.turnState, found.card.id)
        if (res?.event) ctx.events.push(res.event)
      }
    }
    return undefined
  },
  describe: () => 'each player separates permanents into 3 piles and sacrifices 1 pile at random',
})

// ---------------------------------------------------------------------------
// 54. Winnowing (#85): for each player choose a creature they control; each sacrifices others not sharing a type
// ---------------------------------------------------------------------------
const p65dWinnowing = defineOp({
  op: 'p65dWinnowing',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const ordered = seatsInTurnOrder(ctx, controllerSeatId)
    const st = resume.state ? structuredClone(resume.state) : { seatIds: ordered.map((s) => s.id), idx: 0, chosenBySeat: {} }
    if (resume.state) {
      const sid = st.seatIds[st.idx]
      const val = resume.answer?.value
      if (typeof val === 'string') st.chosenBySeat[sid] = val
      st.idx += 1
    }
    while (st.idx < st.seatIds.length) {
      const sid = st.seatIds[st.idx]
      const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
      const creatures = (seat?.battlefieldCards ?? []).filter((p) => {
        const ch = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return isCreature(p, ch)
      })
      if (creatures.length === 0) {
        st.idx += 1
        continue
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeatId,
          prompt: `Choose a creature controlled by ${seat.name ?? `Player ${seat.id}`} for Winnowing.`,
          options: creatures.map((c) => ({ value: c.id, label: c.name })),
        },
        state: st,
      }
    }
    for (const sid of st.seatIds) {
      const chosenId = st.chosenBySeat[sid]
      if (!chosenId) continue
      const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
      const chosenCard = (seat?.battlefieldCards ?? []).find((p) => p.id === chosenId)
      if (!chosenCard) continue
      const chosenCh = deriveCardCharacteristics(chosenCard, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const toSac = (seat.battlefieldCards ?? []).filter((p) => {
        if (p.id === chosenCard.id) return false
        if (!canPermanentBeSacrificed(p, ctx.seats, ctx.turnState)) return false
        const ch = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(p, ch)) return false
        return !cardsShareCreatureType(p, ch, chosenCard, chosenCh)
      }).map((p) => p.id)
      for (const cid of toSac) {
        const res = sacrificePermanentForRules(ctx.seats, ctx.turnState, cid)
        if (res?.event) ctx.events.push(res.event)
      }
    }
    return undefined
  },
  describe: () => 'for each player choose a creature; each player sacrifices all other creatures not sharing a type with it',
})

// ============================================================================
// #9 Death or Glory:
//    Separate all creature cards in your graveyard into two piles. Exile the
//    pile of an opponent's choice and return the other to the battlefield.
// ============================================================================
const p65eDeathOrGlory = defineOp({
  op: 'p65eDeathOrGlory',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const creatures = (you.graveyardCards ?? []).filter((c) => /\bCreature\b/i.test(typeHead(c)))
    if (!resume?.state) {
      if (creatures.length === 0) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: 'Separate all creature cards in your graveyard into two piles. Choose the cards for Pile 1 (the rest form Pile 2).',
          min: 0,
          max: creatures.length,
          options: creatures.map((c) => ({ id: c.id, name: c.name, seatId: you.id })),
        },
        state: { phase: 'split', allIds: creatures.map((c) => c.id) },
      }
    }
    if (resume.state.phase === 'split') {
      const pile1Set = new Set(selectedIdsFromAnswer(resume.answer))
      const pile1 = resume.state.allIds.filter((id) => pile1Set.has(id))
      const pile2 = resume.state.allIds.filter((id) => !pile1Set.has(id))
      const opps = getAllOpponents(ctx, you.id)
      const chooser = opps[0] ?? you
      const namesOf = (ids) => ids.map((id) => (you.graveyardCards ?? []).find((c) => c.id === id)?.name ?? id).join(', ') || '(empty)'
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: chooser.id,
          prompt: 'Choose a pile to exile (the other pile returns to the battlefield).',
          options: [
            { value: 'pile1', label: `Pile 1: ${namesOf(pile1)}` },
            { value: 'pile2', label: `Pile 2: ${namesOf(pile2)}` },
          ],
        },
        state: { phase: 'choosePile', pile1, pile2 },
      }
    }
    if (resume.state.phase === 'choosePile') {
      const exileIds = resume.answer?.value === 'pile2' ? resume.state.pile2 : resume.state.pile1
      const returnIds = resume.answer?.value === 'pile2' ? resume.state.pile1 : resume.state.pile2
      for (const id of exileIds) {
        const idx = (you.graveyardCards ?? []).findIndex((c) => c.id === id)
        if (idx < 0) continue
        const card = you.graveyardCards[idx]
        const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: you.id, targetSeatId: you.id })
        if (moved.ok) {
          ctx.events.push({ type: 'card-exiled', seatId: you.id, cardId: card.id, fromZone: 'graveyard', from: 'graveyard' })
        }
      }
      for (const id of returnIds) {
        const idx = (you.graveyardCards ?? []).findIndex((c) => c.id === id)
        if (idx < 0) continue
        const [card] = you.graveyardCards.splice(idx, 1)
        syncCounts(you)
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, you, card, ctx.events, 'graveyard')
      }
      syncCounts(you)
      return undefined
    }
    return undefined
  },
  describe: () => 'separate graveyard creature cards into two piles, exile opponent choice, return other',
})

const p65eEndBlazeDies = defineOp({
  op: 'p65eEndBlazeDies',
  decides: true,
  fields: { watchedCardId: string({ maxLength: 80 }) },
  execute(ctx, step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    if (!resume?.state) {
      const lki = ctx.turnState.lastKnownInformation?.[step.watchedCardId]
      const fallbackCard = findGraveyardCard(ctx.seats, step.watchedCardId)?.card
        ?? findExileCard(ctx.seats, step.watchedCardId)?.card
      const rawPower = ctx.stackObject.triggerEvent?.lastKnownPower ?? lki?.power ?? fallbackCard?.power ?? 0
      const count = Math.max(0, Number.isFinite(rawPower) ? rawPower : parseStat(rawPower))
      if (count <= 0) return undefined
      const exiledIds = []
      for (let i = 0; i < count; i += 1) {
        const top = you.mainDeck?.[0]
        if (!top) break
        const moved = moveCardToExile(ctx.seats, { id: top.id, sourceZone: 'library', sourceSeatId: you.id, targetSeatId: you.id })
        if (moved.ok) {
          exiledIds.push(top.id)
          ctx.events.push({ type: 'card-exiled', seatId: you.id, cardId: top.id, fromZone: 'library' })
        }
      }
      syncCounts(you)
      if (exiledIds.length === 0) return undefined
      if (exiledIds.length === 1) {
        const exCard = (you.exileCards ?? []).find((c) => c.id === exiledIds[0])
        if (exCard) {
          exCard.landImpulsePermission = {
            controllerSeatId: you.id,
            sourceCardId: ctx.stackObject.sourceCardId,
            kind: 'play',
            duration: 'endOfNextTurn',
            grantedAtTurnNumber: ctx.turnState.turnNumber,
            expiresAtTurnSeatId: you.id,
          }
        }
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: 'Choose a card exiled with End-Blaze Epiphany. Until the end of your next turn, you may play that card.',
          min: 1,
          max: 1,
          options: exiledIds.map((id) => {
            const c = (you.exileCards ?? []).find((x) => x.id === id)
            return { id, name: c?.name ?? id, seatId: you.id }
          }),
        },
        state: { exiledIds },
      }
    }
    const [pickedId] = selectedIdsFromAnswer(resume.answer)
    const chosenId = resume.state.exiledIds.includes(pickedId) ? pickedId : resume.state.exiledIds[0]
    const exCard = (you.exileCards ?? []).find((c) => c.id === chosenId)
    if (exCard) {
      exCard.landImpulsePermission = {
        controllerSeatId: you.id,
        sourceCardId: ctx.stackObject.sourceCardId,
        kind: 'play',
        duration: 'endOfNextTurn',
        grantedAtTurnNumber: ctx.turnState.turnNumber,
        expiresAtTurnSeatId: you.id,
      }
    }
    return undefined
  },
  describe: () => 'exile top power cards and choose one to play until end of next turn',
})

// ============================================================================
// #19 Invoke Calamity:
//     You may cast up to two instant and/or sorcery spells with total mana value
//     6 or less from your graveyard and/or hand without paying their mana costs.
//     If those spells would be put into your graveyard, exile them instead.
// ============================================================================
const p65eInvokeCalamity = defineOp({
  op: 'p65eInvokeCalamity',
  decides: true,
  fields: { bindFirst: optional(BINDING_NAME), bindSecond: optional(BINDING_NAME) },
  execute(ctx, step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const isInstOrSorc = (c) => /\b(?:Instant|Sorcery)\b/i.test(typeHead(c))
    const mvOf = (c) => (Number.isFinite(c?.cmc) ? c.cmc : 0)
    if (!resume?.state) {
      const candidates = [
        ...(you.handCards ?? []).filter((c) => isInstOrSorc(c) && mvOf(c) <= 6)
          .map((c) => ({ id: c.id, name: `${c.name} (hand, MV ${mvOf(c)})`, seatId: you.id })),
        ...(you.graveyardCards ?? []).filter((c) => isInstOrSorc(c) && mvOf(c) <= 6)
          .map((c) => ({ id: c.id, name: `${c.name} (graveyard, MV ${mvOf(c)})`, seatId: you.id })),
      ]
      if (candidates.length === 0) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: 'Choose up to two instant and/or sorcery cards with total mana value 6 or less from your graveyard and/or hand to cast without paying their mana costs.',
          min: 0,
          max: Math.min(2, candidates.length),
          options: candidates,
        },
        state: { phase: 'pick' },
      }
    }
    const ids = selectedIdsFromAnswer(resume.answer).slice(0, 2)
    const findCard = (id) => (you.handCards ?? []).find((c) => c.id === id)
      ?? (you.graveyardCards ?? []).find((c) => c.id === id)
    const chosen = ids.map(findCard).filter((c) => c && isInstOrSorc(c))
    const totalMv = chosen.reduce((sum, c) => sum + mvOf(c), 0)
    const valid = totalMv <= 6 ? chosen : chosen.slice(0, 1).filter((c) => mvOf(c) <= 6)
    if (step.bindFirst && valid[0]) ctx.bindings[step.bindFirst] = { cardId: valid[0].id }
    if (step.bindSecond && valid[1]) ctx.bindings[step.bindSecond] = { cardId: valid[1].id }
    ctx.stackObject.exileIfWouldEnterGraveyard = true
    return undefined
  },
  describe: () => 'choose up to two instant/sorcery cards from hand/graveyard with total MV <= 6',
})

const p65fRagingRiverSavePiles = defineOp({
  op: 'p65fRagingRiverSavePiles',
  fields: {
    defender: PLAYER_REF,
    leftFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.defender)
    if (!seat) return undefined
    const leftArr = readBoundCardIds(ctx, step.leftFrom)
    const leftSet = new Set(leftArr)
    const rightArr = []
    for (const perm of seat.battlefieldCards ?? []) {
      const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (!isCreature(perm, ch)) continue
      const hasFlying = (ch.keywords ?? []).some((k) => String(k).toLocaleLowerCase('en') === 'flying')
      if (hasFlying) continue
      if (!leftSet.has(perm.id)) rightArr.push(perm.id)
    }
    if (!ctx.bindings.rrPiles || typeof ctx.bindings.rrPiles !== 'object') ctx.bindings.rrPiles = {}
    ctx.bindings.rrPiles[String(seat.id)] = { left: leftArr, right: rightArr }
    return undefined
  },
  describe: () => 'record left and right piles for defending player',
})

// Abby, Merciless Soldier / Xantcha, Sleeper Agent:
// Set the seat under whose control this entering permanent enters the battlefield.
export const setEnterController = defineOp({
  op: 'setEnterController',
  fields: {
    player: PLAYER_REF,
    card: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat) return undefined
    // Cast spell resolving: tell moveResolvedCreatureToBattlefield who receives it.
    if (ctx.stackObject?.kind === 'spell' && !step.card) {
      ctx.stackObject.enterUnderSeatId = seat.id
      return undefined
    }
    // Non-cast permanent already placed on battlefield during entry choice: move to chosen opponent.
    const cardId = step.card ?? ctx.stackObject?.sourceCardId
    const found = typeof cardId === 'string' ? findBattlefieldCard(ctx.seats, cardId) : null
    if (!found || found.seat.id === seat.id) return undefined
    const idx = found.seat.battlefieldCards.findIndex((c) => c.id === found.card.id)
    if (idx !== -1) {
      const [moved] = found.seat.battlefieldCards.splice(idx, 1)
      found.seat.battlefieldCount = found.seat.battlefieldCards.length
      seat.battlefieldCards ??= []
      seat.battlefieldCards.push(moved)
      seat.battlefieldCount = seat.battlefieldCards.length
    }
    return undefined
  },
  describe: () => 'enter under chosen player control',
})

export const CHOICES_PILES_AND_DICE_OPS = [
  p65dOrcishLibrarian,
  p65dRerollStoredDice,
  p65dRollAndStoreDice,
  p65dTajuruParagonReveal,
  p65dWhimsOfTheFates,
  p65dWinnowing,
  p65eDeathOrGlory,
  p65eEndBlazeDies,
  p65eInvokeCalamity,
  p65fRagingRiverSavePiles,
  setEnterController,
]
