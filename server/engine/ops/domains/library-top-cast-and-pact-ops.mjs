// Comprehensive Rules domain effect operations: library-draw-mill.

import { getCardRuleDefinition, getCardSpellDefinition } from '../../../card-rules.mjs'
import { findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { copySpellForRules, copyStackObjectForRules } from '../../../rules-stack/rules-stack-copies.mjs'
import { getRuntimeArray } from '../../../rules-state.mjs'
import { putCardsIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { isExiledWithEarlierObject } from '../../exile-and-escape-helpers.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { integer, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { cardManaValue, readBoundCardIds, readBoundNumber, slotSeatId } from './op-context-helpers.mjs'
import { randomUUID } from 'node:crypto'

// #9 Sanity Grinding: Chroma — reveal top 10, count {U} symbols in their mana costs, target opp mills that many, put revealed on bottom.
function countBlueManaSymbols(manaCost) {
  if (typeof manaCost !== 'string' || !manaCost) return 0
  const matches = manaCost.match(/\{[^}]+\}/g) ?? []
  let count = 0
  for (const sym of matches) {
    const inner = sym.slice(1, -1).toUpperCase()
    if (inner === 'U' || inner.split('/').includes('U')) count += 1
  }
  return count
}

// ---------------------------------------------------------------------------
// 16. #48 Tainted Pact: iterative exile top until duplicate name or taken to hand
// ---------------------------------------------------------------------------
const p65fTaintedPactExileStep = defineOp({
  op: 'p65fTaintedPactExileStep',
  fields: {
    bindCard: BINDING_NAME,
    bindCanTake: BINDING_NAME,
    bindDone: BINDING_NAME,
  },
  execute(ctx, step) {
    if (readBoundNumber(ctx, step.bindDone) === 1) {
      ctx.bindings[step.bindCanTake] = { value: 0 }
      return undefined
    }
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) {
      ctx.bindings[step.bindDone] = { value: 1 }
      ctx.bindings[step.bindCanTake] = { value: 0 }
      return undefined
    }
    const topCard = seat.mainDeck[seat.mainDeck.length - 1]
    const moved = moveCardToExile(ctx.seats, {
      id: topCard.id,
      sourceZone: 'library',
      sourceSeatId: seat.id,
      targetSeatId: seat.id,
    })
    if (!moved.ok) {
      ctx.bindings[step.bindDone] = { value: 1 }
      ctx.bindings[step.bindCanTake] = { value: 0 }
      return undefined
    }
    ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: topCard.id, cardName: topCard.name, reason: 'effect' })
    const seen = ctx.bindings.__taintedNames instanceof Set ? ctx.bindings.__taintedNames : new Set()
    ctx.bindings.__taintedNames = seen
    const nameKey = String(topCard.name ?? '').toLocaleLowerCase('en')
    const duplicate = nameKey.length > 0 && seen.has(nameKey)
    if (nameKey.length > 0) seen.add(nameKey)
    ctx.bindings[step.bindCard] = { cardId: topCard.id, seatId: seat.id }
    if (duplicate) {
      ctx.bindings[step.bindDone] = { value: 1 }
      ctx.bindings[step.bindCanTake] = { value: 0 }
    } else {
      ctx.bindings[step.bindCanTake] = { value: 1 }
    }
    return undefined
  },
  describe: () => 'exile top card for Tainted Pact and check for duplicate name',
})

// ---------------------------------------------------------------------------
// 17. #54 Threats Undetected: iterative different-power creature search & split
// ---------------------------------------------------------------------------
const p65fThreatsBindNext = defineOp({
  op: 'p65fThreatsBindNext',
  fields: {
    foundFrom: BINDING_NAME,
    bindCandidates: BINDING_NAME,
  },
  execute(ctx, step) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) { ctx.bindings[step.bindCandidates] = []; return undefined }
    const foundIds = new Set(readBoundCardIds(ctx, step.foundFrom))
    const usedPowers = new Set()
    for (const card of seat.mainDeck ?? []) {
      if (foundIds.has(card.id)) {
        const p = Number.parseInt(String(card.power ?? card.card_faces?.[0]?.power ?? '0'), 10)
        usedPowers.add(Number.isFinite(p) ? p : 0)
      }
    }
    const candidates = []
    for (const card of seat.mainDeck ?? []) {
      if (foundIds.has(card.id)) continue
      const front = String(card.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
      if (!/\bCreature\b/i.test(front)) continue
      const p = Number.parseInt(String(card.power ?? card.card_faces?.[0]?.power ?? '0'), 10)
      const normP = Number.isFinite(p) ? p : 0
      if (usedPowers.has(normP)) continue
      candidates.push({ cardId: card.id, seatId: seat.id })
    }
    ctx.bindings[step.bindCandidates] = candidates
    return undefined
  },
  describe: () => 'find library creature cards with unused powers',
})

// ---------------------------------------------------------------------------
// 27. #81 Triple Triad: each player exiles top card; grant free play until EOT
//     on controller's own card and every other card with lesser MV
// ---------------------------------------------------------------------------
const p65fTripleTriadUpkeep = defineOp({
  op: 'p65fTripleTriadUpkeep',
  fields: {},
  execute(ctx) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const exiled = []
    let ownCard = null
    for (const seat of ctx.seats) {
      if (seat.isEliminated || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) continue
      const top = seat.mainDeck[seat.mainDeck.length - 1]
      const moved = moveCardToExile(ctx.seats, {
        id: top.id,
        sourceZone: 'library',
        sourceSeatId: seat.id,
        targetSeatId: seat.id,
      })
      if (!moved.ok) continue
      top.ownerSeatId = Number.isSafeInteger(top.ownerSeatId) ? top.ownerSeatId : seat.id
      ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: top.id, cardName: top.name, reason: 'effect' })
      exiled.push({ card: top, seat })
      if (top.ownerSeatId === controllerSeatId) ownCard = top
    }
    if (!ownCard) return undefined
    const ownMv = cardManaValue(ownCard)
    for (const { card } of exiled) {
      if (card.id === ownCard.id || cardManaValue(card) < ownMv) {
        card.landImpulsePermission = {
          controllerSeatId,
          sourceCardId: ctx.stackObject.sourceCardId,
          kind: 'play',
          duration: 'endOfCurrentTurn',
          grantedAtTurnNumber: ctx.turnState.turnNumber,
          free: true,
        }
      }
    }
    return undefined
  },
  describe: () => 'exile top card of each library and grant free play for own and lesser-MV cards',
})

// ---------------------------------------------------------------------------
// 35. #66 Ziatora's Envoy: cast top card from library without paying mana cost
// ---------------------------------------------------------------------------
const p65fZiatoraCastTopFree = defineOp({
  op: 'p65fZiatoraCastTopFree',
  fields: { cardFrom: BINDING_NAME },
  execute(ctx, step) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const [cardId] = readBoundCardIds(ctx, step.cardFrom)
    if (!seat || !cardId) return undefined
    const card = (seat.mainDeck ?? []).find((c) => c.id === cardId)
    if (!card) return undefined
    // Grant free cast offer from library top on this turn (handled by castSpell sourceZone: 'effect' or 'libraryTop')
    card.landImpulsePermission = {
      controllerSeatId: seat.id,
      sourceCardId: ctx.stackObject.sourceCardId,
      kind: 'castNonland',
      duration: 'endOfCurrentTurn',
      grantedAtTurnNumber: ctx.turnState.turnNumber,
      free: true,
    }
    const list = getRuntimeArray(ctx.turnState, 'effectCastOffers')
    list.push({
      seatId: seat.id,
      controllerSeatId: seat.id,
      zone: 'library',
      cardId: card.id,
      free: true,
      sourceCardId: ctx.stackObject.sourceCardId,
      turnNumber: ctx.turnState.turnNumber,
    })
    return undefined
  },
  describe: () => 'allow casting top card of library without paying its mana cost',
})

// ---------------------------------------------------------------------------
// 28. #66 Ziatora's Envoy: look at top card, check land play or free spell <= damage, or put to hand
// ---------------------------------------------------------------------------
const p65fZiatoraInspectTop = defineOp({
  op: 'p65fZiatoraInspectTop',
  fields: {
    damageAmount: QUANTITY,
    bindTop: BINDING_NAME,
    bindMode: BINDING_NAME, // 'none' | 'land' | 'spell' | 'handOnly'
  },
  execute(ctx, step) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) {
      ctx.bindings[step.bindMode] = { value: 'none' }
      return undefined
    }
    const top = seat.mainDeck[seat.mainDeck.length - 1]
    ctx.bindings[step.bindTop] = { cardId: top.id, seatId: seat.id }
    const front = String(top.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
    const isLand = /\bLand\b/i.test(front)
    if (isLand) {
      const isActiveTurn = ctx.turnState.activeSeatId === seat.id
      const landsPlayed = ctx.turnState.landsPlayedThisTurnBySeatId?.[seat.id] ?? 0
      const landLimit = 1 + (ctx.turnState.extraLandPlaysThisTurnBySeatId?.[seat.id] ?? 0)
      ctx.bindings[step.bindMode] = { value: isActiveTurn && landsPlayed < landLimit ? 'land' : 'handOnly' }
      return undefined
    }
    const dmg = evaluateQuantity(ctx, step.damageAmount)
    const mv = cardManaValue(top)
    ctx.bindings[step.bindMode] = { value: mv <= dmg ? 'spell' : 'handOnly' }
    return undefined
  },
  describe: () => 'look at top card of library for Ziatora\'s Envoy',
})

const p65fZiatoraPlayTopLand = defineOp({
  op: 'p65fZiatoraPlayTopLand',
  fields: { cardFrom: BINDING_NAME },
  execute(ctx, step) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const [cardId] = readBoundCardIds(ctx, step.cardFrom)
    if (!seat || !cardId) return undefined
    const idx = (seat.mainDeck ?? []).findIndex((c) => c.id === cardId)
    if (idx < 0) return undefined
    const [card] = seat.mainDeck.splice(idx, 1)
    seat.libraryCount = seat.mainDeck.length
    seat.deckCount = seat.mainDeck.length
    putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'library')
    ctx.turnState.landsPlayedThisTurnBySeatId ??= {}
    ctx.turnState.landsPlayedThisTurnBySeatId[seat.id] = (ctx.turnState.landsPlayedThisTurnBySeatId[seat.id] ?? 0) + 1
    ctx.events.push({ type: 'land-played', seatId: seat.id, cardId: card.id, cardName: card.name })
    return undefined
  },
  describe: () => 'play top land from library',
})

// ---------------------------------------------------------------------------
// 17. returnTwoLinkedExileRestBottom (Vault 13 Chapter III)
// ---------------------------------------------------------------------------
export const returnTwoLinkedExileRestBottom = defineOp({
  op: 'returnTwoLinkedExileRestBottom',
  decides: true,
  fields: {
    count: integer({ min: 1, max: 10 }),
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const sourceId = ctx.stackObject.sourceCardId
    const linked = []
    for (const seat of ctx.seats) {
      for (const card of seat.exileCards ?? []) {
        if (card.exiledWithCardId === sourceId) linked.push({ card, seat })
      }
    }
    if (linked.length === 0) return undefined

    let returnIds = null
    if (resume.answer) {
      returnIds = new Set(resume.answer.cardIds ?? [])
    } else if (linked.length <= step.count) {
      returnIds = new Set(linked.map((e) => e.card.id))
    } else {
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: `Choose ${step.count} cards exiled with this Saga to return to the battlefield under their owners' control.`,
          min: step.count,
          max: step.count,
          options: linked.map(({ card, seat }) => ({ id: card.id, name: card.name, seatId: seat.id })),
        },
        state: {},
      }
    }

    for (const { card, seat } of linked) {
      const idx = (seat.exileCards ?? []).indexOf(card)
      if (idx < 0) continue
      seat.exileCards.splice(idx, 1)
      seat.exileCount = seat.exileCards.length
      delete card.exiledWithCardId
      delete card.exiledWithSourceExits
      const owner = ctx.seats.find((s) => s.id === (card.ownerSeatId ?? seat.id)) ?? seat
      if (returnIds.has(card.id)) {
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, owner, card, ctx.events, 'exile')
      } else {
        owner.mainDeck ??= []
        owner.mainDeck.unshift(card)
        owner.deckCount = owner.mainDeck.length
      }
    }
    return undefined
  },
  describe: () => 'return chosen linked exiled cards to the battlefield and put the rest on bottom of libraries',
})

export const sanityGrindingResolve = defineOp({
  op: 'sanityGrindingResolve',
  fields: {
    targetOpponent: PLAYER_REF,
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const opp = resolvePlayer(ctx, step.targetOpponent)
    if (!controller || !Array.isArray(controller.mainDeck)) return undefined
    const deck = controller.mainDeck
    const count = Math.min(10, deck.length)
    const revealed = deck.splice(deck.length - count, count).reverse()
    controller.deckCount = deck.length
    if (revealed.length > 0) {
      ctx.events.push({
        type: 'cards-revealed',
        seatId: controller.id,
        cardIds: revealed.map((c) => c.id),
        cardNames: revealed.map((c) => c.name),
      })
    }
    const blueSymbols = revealed.reduce((sum, card) => sum + countBlueManaSymbols(card.mana_cost), 0)
    if (opp && blueSymbols > 0 && Array.isArray(opp.mainDeck)) {
      const millCount = Math.min(blueSymbols, opp.mainDeck.length)
      if (millCount > 0) {
        const milled = opp.mainDeck.splice(opp.mainDeck.length - millCount, millCount).reverse()
        opp.deckCount = opp.mainDeck.length
        putCardsIntoGraveyard(opp, milled, { from: 'library', turnState: ctx.turnState, seats: ctx.seats, events: ctx.events })
        ctx.events.push({
          type: 'cards-milled',
          seatId: opp.id,
          amount: milled.length,
          cardIds: milled.map((c) => c.id),
          cardNames: milled.map((c) => c.name),
        })
      }
    }
    if (revealed.length > 0) {
      deck.unshift(...revealed.reverse())
      controller.deckCount = deck.length
    }
    return undefined
  },
  describe: () => 'reveal top 10, mill for blue chroma, put on bottom',
})

// ---------------------------------------------------------------------------
// 46. Rakdos, the Muscle (#23): Exile top N cards of target player's library;
//     until your next end step you may play them and spend mana of any type.
// ---------------------------------------------------------------------------
const p64eRakdosExileTopPlay = defineOp({
  op: 'p64eRakdosExileTopPlay',
  fields: { amount: QUANTITY },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const targetSeat = ctx.seats.find((s) => s.id === slotSeatId(ctx) && !s.isEliminated)
    if (!controller || !targetSeat) return undefined
    const count = Math.max(0, Math.min(99, evaluateQuantity(ctx, step.amount)))
    for (let i = 0; i < count && (targetSeat.mainDeck ?? []).length > 0; i += 1) {
      const card = targetSeat.mainDeck.pop()
      targetSeat.deckCount = targetSeat.mainDeck.length
      card.impulsePlayable = {
        controllerSeatId: controller.id,
        untilControllerNextEndStep: true,
        createdTurnNumber: ctx.turnState.turnNumber ?? 1,
        createdStep: ctx.turnState.step,
        allowLandPlay: true,
        anyTypeMana: true,
      }
      targetSeat.exileCards.push(card)
      targetSeat.exileCount = targetSeat.exileCards.length
    }
    return undefined
  },
  describe: () => 'Rakdos exile top N cards playable until your next end step with any type mana',
})

// ---------------------------------------------------------------------------
// 22. Baron Helmut Zemo: copy exiled cards and cast up to N copies for free
// ---------------------------------------------------------------------------
export const copyAndCastUpToFree = defineOp({
  op: 'copyAndCastUpToFree',
  decides: true,
  fields: {
    maxCasts: integer({ min: 1, max: 10 }),
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const state = resume.state ?? {
      remainingIds: [...(ctx.stackObject?.boastExiledCardIds ?? [])],
      castCount: 0,
    }
    if (resume.state && resume.answer?.value && resume.answer.value !== '__done__') {
      const pickedId = resume.answer.value
      state.remainingIds = state.remainingIds.filter((id) => id !== pickedId)
      const exiled = (controller.exileCards ?? []).find((c) => c.id === pickedId)
      if (exiled) {
        state.castCount += 1
        const copySnap = { ...structuredClone(exiled), id: randomUUID(), isToken: /\b(?:Creature|Artifact|Enchantment|Planeswalker|Battle)\b/i.test(exiled.type_line ?? '') }
        const tl = String(exiled.type_line ?? '').split('—', 1)[0]
        const permType = /\bCreature\b/i.test(tl) ? 'creature'
          : /\bPlaneswalker\b/i.test(tl) ? 'planeswalker'
            : /\bArtifact\b/i.test(tl) ? 'artifact'
              : /\bEnchantment\b/i.test(tl) ? 'enchantment'
                : /\bBattle\b/i.test(tl) ? 'battle' : undefined
        const spellDef = getCardRuleDefinition(exiled)
        const rawSpell = spellDef?.spell ?? spellDef?.permanentSpell
        const instructions = Array.isArray(rawSpell?.instructions) ? structuredClone(rawSpell.instructions) : []
        const stackItem = {
          id: randomUUID(),
          kind: 'spell',
          spellCopy: true,
          controllerSeatId: controller.id,
          ownerSeatId: controller.id,
          sourceCardId: copySnap.id,
          sourceZone: 'exile',
          cardSnapshot: copySnap,
          freeCast: true,
          ...(permType ? { permanentType: permType } : {}),
          instructions,
        }
        ctx.turnState.stack ??= []
        ctx.turnState.stack.push(stackItem)
        ctx.events.push({
          type: 'spell-cast',
          seatId: controller.id,
          cardId: copySnap.id,
          cardName: copySnap.name,
          typeLine: copySnap.type_line ?? '',
          fromZone: 'exile',
          stackObjectId: stackItem.id,
          spellCopy: true,
        })
      }
    } else if (resume.answer?.value === '__done__') {
      return undefined
    }
    if (state.castCount >= step.maxCasts) return undefined
    const available = state.remainingIds
      .map((id) => (controller.exileCards ?? []).find((c) => c.id === id))
      .filter((c) => c && !/\bLand\b/i.test((c.type_line ?? '').split('—', 1)[0]))
    if (available.length === 0) return undefined
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: `Cast up to ${step.maxCasts - state.castCount} more copy(ies) without paying mana costs.`,
        options: [
          ...available.map((c) => ({ value: c.id, label: c.name })),
          { value: '__done__', label: 'Done' },
        ],
      },
      state: { remainingIds: available.map((c) => c.id), castCount: state.castCount },
    }
  },
  describe: () => 'copy exiled cards and cast up to N copies without paying their mana costs',
})

// ---------------------------------------------------------------------------
// 7. Finale of Promise (#30): copy each spell cast from bound offerCast results
// ---------------------------------------------------------------------------
export const copyCastSpellsFromBinding = defineOp({
  op: 'copyCastSpellsFromBinding',
  fields: {
    cardsFrom: BINDING_NAME,
    count: integer({ min: 1, max: 10 }),
    chooseNewTargets: optional(literal(true)),
  },
  execute(ctx, step) {
    const entries = [ctx.bindings[step.cardsFrom]].flat().filter(Boolean)
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    for (const entry of entries) {
      const stackObj = [...stack].reverse().find((item) => item.kind === 'spell' && item.sourceCardId === entry.cardId)
      if (!stackObj) continue
      const err = copySpellForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        sourceStackObjectId: stackObj.id,
        count: step.count,
        ...(step.chooseNewTargets === true ? { chooseNewTargets: true } : {}),
      }, ctx.events)
      if (err) return err
    }
    return undefined
  },
  describe: () => 'copy spells cast by an effect',
})

// ---------------------------------------------------------------------------
// 24. copySpellAndBothGainWither (Spinerock Tyrant)
// ---------------------------------------------------------------------------
export const copySpellAndBothGainWither = defineOp({
  op: 'copySpellAndBothGainWither',
  fields: {
    stackObject: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const stack = ctx.turnState.stack ?? []
    const orig = stack.find((item) => item.id === step.stackObject && item.kind === 'spell')
    if (!orig) return undefined
    orig.gainedKeywords = [...new Set([...(orig.gainedKeywords ?? []), 'Wither'])]
    const beforeIds = new Set(stack.map((item) => item.id))
    const err = copyStackObjectForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
      sourceStackObjectSnapshot: structuredClone(orig),
      mayChooseNewTargets: true,
    }, ctx.events)
    if (typeof err === 'string') return err
    for (const item of ctx.turnState.stack ?? []) {
      if (!beforeIds.has(item.id)) {
        item.gainedKeywords = [...new Set([...(item.gainedKeywords ?? []), 'Wither'])]
      }
    }
    return undefined
  },
  describe: () => 'copy a spell and grant wither to both the original and the copy',
})

// ---------------------------------------------------------------------------
// 3. Elite Arcanist (#4): Copy linked exiled instant card, may cast free.
// ---------------------------------------------------------------------------
const p64eEliteArcanistCopyCast = defineOp({
  op: 'p64eEliteArcanistCopyCast',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    if (resume?.state) return undefined
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const srcId = ctx.stackObject.sourceCardId
    const srcLive = findBattlefieldCard(ctx.seats, srcId)
    const exits = srcLive?.card?.battlefieldExits ?? ctx.stackObject.cardSnapshot?.battlefieldExits ?? 0
    const exiled = ctx.seats.flatMap((s) => s.exileCards ?? []).find((c) =>
      c.exiledWithCardId === srcId && !isExiledWithEarlierObject(c, srcId, exits))
    if (!exiled) return undefined
    const copyCard = { ...structuredClone(exiled), id: randomUUID(), ownerSeatId: controller.id }
    const copyDef = getCardSpellDefinition(copyCard)
    return {
      decision: {
        type: 'castOffer',
        chooserSeatId: controller.id,
        sourceZone: 'effect',
        prompt: `Elite Arcanist: you may cast the copy of ${exiled.name} without paying its mana cost.`,
        options: [{
          id: copyCard.id,
          name: String(exiled.name ?? 'Card').slice(0, 200),
          seatId: controller.id,
          copy: true,
          free: true,
          spellCard: { ...copyCard, ...(copyDef ? { rulesSpell: copyDef } : {}) },
        }],
      },
      state: { done: true },
    }
  },
  describe: () => 'Elite Arcanist copy exiled instant and offer free cast',
})

export const LIBRARY_TOP_CAST_AND_PACT_OPS = [
  copyAndCastUpToFree,
  copyCastSpellsFromBinding,
  copySpellAndBothGainWither,
  p64eEliteArcanistCopyCast,
  p64eRakdosExileTopPlay,
  p65fTaintedPactExileStep,
  p65fThreatsBindNext,
  p65fTripleTriadUpkeep,
  p65fZiatoraCastTopFree,
  p65fZiatoraInspectTop,
  p65fZiatoraPlayTopLand,
  returnTwoLinkedExileRestBottom,
  sanityGrindingResolve,
]
