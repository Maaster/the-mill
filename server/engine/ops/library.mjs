// Library inspection: scry, surveil, reordering the top cards, explore.
//
// These use the existing library-inspection choice (`seat.pendingInspection`
// and `turnState.pendingInspectionSeatId`) and its browser controls. While an
// inspection is open the program stops (`halt`); stack resolution continues
// with the next instruction once the inspection is resolved. Until inspection
// becomes an engine decision, `inspectLibrary` must be the last step of a
// program.

import { beginDiscover, beginInspection, shuffleCards, shuffleLibraryForEffect } from '../../table/library-actions.mjs'
import { findBattlefieldCard } from '../../rules-characteristics.mjs'
import { moveCardToExile, moveCardToGraveyard, moveCardToHand } from '../../table/card-movement.mjs'
import { canAuraEnchantCreature, putFaceDownCardOntoBattlefield, putPermanentCardOntoBattlefield } from '../../rules-permanents.mjs'
import { randomUUID } from 'node:crypto'
import { collectScryReplacements, surveilAddition } from '../draw-replacements.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, PLAYER_SET, resolveObjects, resolvePlayer, resolvePlayers } from '../refs.mjs'
import { arrayOf, boolean, integer, json, literal, object, optional, string, union } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { OBJECT_FILTER, isFaceDownObject, matchesObject, resolveFilterQuantities } from '../filters.mjs'
import { searchLibraryForRules } from '../../rules-stack/library-search.mjs'
import { recordGuessOrPileAction } from '../domains/zone-and-target-rules.mjs'
import { libraryCardOntoBattlefield } from './marks.mjs'
import { linkExiledCard, noteExileViewer } from '../exile-and-escape-helpers.mjs'
import { noteLandPlayedByEffect } from '../turn-history.mjs'
import { ENTRY_COUNTER_KINDS, placeEntryCounters } from '../divided-and-entry-counters.mjs'

const MODE = literal('scry', 'surveil', 'reorder', 'explore', 'fertileThicket', 'planarAtlas', 'chooseToHand')

// LR2: the card id of the exploring creature an object reference names: the
// permanent, or the card it named once it has left the battlefield.
function exploringCardId(ctx, ref) {
  const entry = resolveObjects(ctx, ref)[0]
  if (entry) return entry.card.id
  if (ref.source) return ctx.stackObject.sourceCardId
  if (ref.card) return ref.card
  const bound = ref.binding === undefined ? undefined : [ctx.bindings[ref.binding]].flat()[0]
  return bound?.cardId ?? bound?.value
}

export const inspectLibrary = defineOp({
  op: 'inspectLibrary',
  decides: true,
  fields: {
    player: PLAYER_REF,
    mode: MODE,
    count: optional(QUANTITY),
    // The exploring creature (explore only).
    creatureCardId: optional(string({ maxLength: 64 })),
    // LR2: or the exploring creature as an object reference (the source, a
    // binding, a declared target). One that has left the battlefield still
    // explores (701.44c: no counter).
    creature: optional(OBJECT_SET),
  },
  execute(ctx, step, resume = {}) {
    const creatureCardId = step.mode === 'explore'
      ? (step.creature === undefined ? step.creatureCardId : exploringCardId(ctx, step.creature))
      : undefined
    // A reference that names no card (an unbound binding) explores nothing.
    if (step.mode === 'explore' && step.creature !== undefined && typeof creatureCardId !== 'string') return undefined
    // CR 701.44a & CR 701.44c: the exploring permanent's current controller (or LKI controller if it left the battlefield) explores.
    const seat = step.mode === 'explore' && typeof creatureCardId === 'string'
      ? (() => {
        const liveCreature = findBattlefieldCard(ctx.seats, creatureCardId)
        if (liveCreature?.seat && !liveCreature.seat.isEliminated) return liveCreature.seat
        const lki = (ctx.turnState?.lastKnownInformation ?? []).findLast((entry) => entry?.cardId === creatureCardId)
        if (Number.isSafeInteger(lki?.controllerSeatId)) {
          const lkiSeat = ctx.seats.find((s) => s.id === lki.controllerSeatId && !s.isEliminated)
          if (lkiSeat) return lkiSeat
        }
        return resolvePlayer(ctx, step.player)
      })()
      : resolvePlayer(ctx, step.player)
    if (!seat) return step.error ?? 'The player performing this library action is no longer in the game.'
    if (resume.state?.scryReplacementOrder) {
      const { baseCount, addTotal } = resume.state
      const drawCount = resume.answer?.value === 'modifyFirst' ? Math.max(0, baseCount + addTotal) : baseCount
      if (drawCount <= 0) return undefined
      return { branch: [{ op: 'draw', players: { seat: seat.id }, amount: drawCount, ...(step.error !== undefined ? { error: step.error } : {}) }] }
    }
    const rawCount = step.mode === 'explore' ? 1 : evaluateQuantity(ctx, step.count ?? 1)
    // A counted look at zero cards ("scry X" with X = 0) does nothing (701.22b).
    if (step.mode !== 'explore' && step.count !== undefined && !Number.isSafeInteger(step.count) && rawCount <= 0) return undefined
    let count = rawCount
    // A8N: scry replacement effects (Kenessos +1, Eligeth draw instead; CR 616.1 order choice when both apply).
    if (step.mode === 'scry' && count > 0) {
      const { addTotal, hasDrawReplacement } = collectScryReplacements(ctx.seats, seat.id)
      if (hasDrawReplacement && addTotal !== 0) {
        const modifiedCount = Math.max(0, count + addTotal)
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seat.id,
            prompt: 'Choose the order of your scry replacement effects.',
            options: [
              { value: 'modifyFirst', label: `Modify scry first (draw ${modifiedCount})` },
              { value: 'drawFirst', label: `Replace scry with draw first (draw ${count})` },
            ],
          },
          state: { scryReplacementOrder: true, baseCount: count, addTotal },
        }
      }
      if (hasDrawReplacement) {
        return { branch: [{ op: 'draw', players: { seat: seat.id }, amount: count, ...(step.error !== undefined ? { error: step.error } : {}) }] }
      }
      if (addTotal !== 0) {
        count = Math.max(0, count + addTotal)
        if (count <= 0) return undefined
      }
    }
    // B24: "look at an additional two cards each time you surveil".
    if (step.mode === 'surveil' && count > 0) count = Math.max(0, count + surveilAddition(ctx.seats, seat.id))
    // Scrying or surveilling with an empty library does nothing (it is not an
    // error for a rules effect).
    if ((step.mode === 'scry' || step.mode === 'surveil') && Array.isArray(seat.mainDeck) && seat.mainDeck.length === 0) {
      return undefined
    }
    const topBeforeExplore = step.mode === 'explore' && Array.isArray(seat.mainDeck) && seat.mainDeck.length > 0
      ? seat.mainDeck[seat.mainDeck.length - 1]
      : null
    const exploredLand = step.mode === 'explore'
      ? (topBeforeExplore ? /\bLand\b/i.test(String(topBeforeExplore.type_line ?? '').split('//', 1)[0]) : null)
      : undefined
    // If an earlier explore inspection is still open (e.g. Hakbal exploring multiple Merfolk),
    // queue this explore so it runs right after the player resolves the current one.
    if (step.mode === 'explore' && seat.pendingInspection) {
      ctx.turnState.queuedExplores ??= []
      ctx.turnState.queuedExplores.push({ seatId: seat.id, creatureCardId })
      return undefined
    }
    const response = step.mode === 'explore'
      ? beginInspection(seat, 'explore', 1, creatureCardId)
      : beginInspection(seat, step.mode, count)
    if (!response.ok) return step.error ?? response.error
    if (step.mode === 'explore') {
      const exploreEvent = { type: 'creature-explored', cardId: creatureCardId, seatId: seat.id }
      if (exploredLand !== undefined) {
        Object.defineProperty(exploreEvent, 'exploredLand', { value: exploredLand, enumerable: false, configurable: true })
      }
      ctx.events.push(exploreEvent)
    }
    if (response.completed) return undefined
    const anyClaimed = (ctx.seats ?? []).some((s) => Boolean(s?.resumeToken))
    if (anyClaimed && !seat.resumeToken) {
      seat.pendingInspection = null
      seat.pendingInspectionCount = 0
      return undefined
    }
    ctx.turnState.pendingInspectionSeatId = seat.id
    ctx.events.push({
      type: `${step.mode}-choice-created`,
      seatId: seat.id,
      // A missing count defaults to 1 but, as before, is not reported.
      count: step.mode === 'explore' ? 1 : response.cards?.length ?? (step.count === undefined ? undefined : count),
    })
    return { halt: true }
  },
  describe: (step) => step.mode,
})

// Dig (D1): of the top cards of the player's library a step bound (`looked`),
// the chosen ones (`chosen`) go to `to` and the rest to `rest`. `order`: a
// binding with the rest in the order the player chose; the first goes on the
// very bottom (`libraryBottom`) or on top (`libraryTop`). Without it the rest
// keeps its order. Cards that left the library are skipped.
const DIG_ZONES = ['hand', 'graveyard', 'exile', 'libraryTop', 'libraryBottom']
export const digResolve = defineOp({
  op: 'digResolve',
  fields: {
    player: PLAYER_REF,
    looked: BINDING_NAME,
    chosen: BINDING_NAME,
    chosenOrder: optional(BINDING_NAME),
    order: optional(BINDING_NAME),
    // `battlefield`: under the player's control, `tapped` (D2); `manifest`/`cloak` (D1).
    to: literal('hand', 'graveyard', 'exile', 'battlefield', 'libraryTop', 'libraryBottom', 'manifest', 'cloak'),
    tapped: optional(boolean()),
    // A2E: `battlefield` under the controller of the ability's control instead of the library's owner ("puts it onto the battlefield under your control").
    underYourControl: optional(boolean()),
    // B18: `battlefield` under this player's control ("put it onto the battlefield tapped under target player's control").
    underPlayer: optional(PLAYER_REF),
    rest: literal(...DIG_ZONES, 'libraryBottomRandom'),
    // RV43: where a chosen card goes that couldn't enter the battlefield ("if you don't, put it into your hand"); default `rest`.
    cantEnter: optional(literal('hand')),
    // Reveal the chosen cards ("reveal a creature card from among them").
    revealChosen: optional(boolean()),
    // RV37S: exile the chosen cards face down (Gonti, Thief of Sanity); D1: link exiled cards to source (Clone Shell).
    faceDown: optional(boolean()),
    linkToSource: optional(boolean()),
    // B14: bind the unchosen cards (`rest`) as [{ cardId, seatId }] for follow-up steps (Discerning Taste).
    bindRest: optional(BINDING_NAME),
    // B26: `battlefield` "with N <kind> counters on it" (engine/b26-loops-divided-choosers.mjs).
    counters: optional(arrayOf(object({ type: literal(...ENTRY_COUNTER_KINDS), amount: integer({ min: 1, max: 20 }) }), { min: 1, max: 4 })),
    // P6.2C: put a named counter on exiled chosen cards (The Dragon-Kami Reborn hatching counter).
    exileCounter: optional(string({ maxLength: 40 })),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat || !Array.isArray(seat.mainDeck)) return undefined
    const ids = (name) => {
      const value = ctx.bindings[name]
      return (Array.isArray(value) ? value : value ? [value] : []).map((entry) => entry?.cardId).filter((id) => typeof id === 'string')
    }
    const looked = new Set(ids(step.looked))
    const chosenIds = new Set(ids(step.chosen).filter((id) => looked.has(id)))
    // Top card first.
    const inLibrary = [...seat.mainDeck].reverse().filter((card) => looked.has(card.id))
    let chosen = inLibrary.filter((card) => chosenIds.has(card.id))
    const chosenOrder = step.chosenOrder ? ids(step.chosenOrder) : []
    if (chosenOrder.length) {
      chosen = [...chosenOrder.map((id) => chosen.find((card) => card.id === id)).filter(Boolean),
        ...chosen.filter((card) => !chosenOrder.includes(card.id))]
    }
    let rest = inLibrary.filter((card) => !chosenIds.has(card.id))
    if (step.bindRest) ctx.bindings[step.bindRest] = rest.map((card) => ({ cardId: card.id, seatId: seat.id }))
    const order = step.order ? ids(step.order) : []
    if (order.length) {
      rest = [...order.map((id) => rest.find((card) => card.id === id)).filter(Boolean),
        ...rest.filter((card) => !order.includes(card.id))]
    }
    if (step.revealChosen) {
      for (const card of chosen) {
        ctx.events.push({ type: 'card-revealed', seatId: seat.id, cardId: card.id, name: card.name, reason: 'Dig' })
      }
    }
    const notPut = []
    const place = (cards, zone) => {
      if (!cards.length) return undefined
      if (zone.startsWith('library')) {
        const moved = new Set(cards.map((card) => card.id))
        seat.mainDeck = seat.mainDeck.filter((card) => !moved.has(card.id))
        if (zone === 'libraryBottomRandom') {
          const shuffled = [...cards]
          shuffleCards(shuffled)
          seat.mainDeck.unshift(...shuffled)
        } else if (zone === 'libraryBottom') seat.mainDeck.unshift(...cards)
        else seat.mainDeck.push(...[...cards].reverse())
        seat.deckCount = seat.mainDeck.length
        return undefined
      }
      for (const card of cards) {
        if (zone === 'battlefield') {
          const controllerSeat = step.underPlayer !== undefined ? resolvePlayer(ctx, step.underPlayer)
            : step.underYourControl ? resolvePlayer(ctx, 'you') : seat
          if (!controllerSeat) return 'The controller is no longer in the game.'
          const error = libraryCardOntoBattlefield(ctx, seat, card.id, { tapped: step.tapped === true, controllerSeat })
          if (error) return error
          if (step.counters && controllerSeat.battlefieldCards?.includes(card)) placeEntryCounters(ctx.seats, ctx.turnState, controllerSeat, card, step.counters, ctx.events)
          // RV43: a card that couldn't enter (an Aura with nothing to enchant, 303.4g; Grafdigger's Cage) is one of the rest.
          if (seat.mainDeck.includes(card)) {
            notPut.push(card)
            if (step.bindRest && !step.cantEnter) ctx.bindings[step.bindRest].push({ cardId: card.id, seatId: seat.id })
          }
          continue
        }
        if (zone === 'manifest' || zone === 'cloak') {
          const controllerSeat = step.underYourControl ? resolvePlayer(ctx, 'you') : seat
          if (!controllerSeat) return 'The controller is no longer in the game.'
          const idx = seat.mainDeck.findIndex((item) => item.id === card.id)
          if (idx < 0) continue
          seat.mainDeck.splice(idx, 1)
          seat.deckCount = seat.mainDeck.length
          card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
          const permanent = putFaceDownCardOntoBattlefield(controllerSeat, card, zone, ctx.turnState)
          if (step.tapped === true) permanent.rotation = 90
          controllerSeat.battlefieldCount = controllerSeat.battlefieldCards.length
          ctx.events.push({ type: 'permanent-entered', cardId: permanent.id, seatId: controllerSeat.id,
            cardName: 'Face-down creature', typeLine: 'Creature' })
          continue
        }
        const payload = { id: card.id, targetSeatId: seat.id, sourceZone: 'library', sourceSeatId: seat.id }
        const moved = zone === 'hand' ? moveCardToHand(ctx.seats, payload)
          : zone === 'graveyard' ? moveCardToGraveyard(ctx.seats, payload, { turnState: ctx.turnState }) : moveCardToExile(ctx.seats, payload)
        if (!moved.ok) return moved.error
        // Its controller looked at the card and chose it.
        if (zone === 'exile' && step.faceDown === true) {
          card.faceDown = true
          noteExileViewer(card, ctx.stackObject.controllerSeatId)
        }
        if (zone === 'exile' && step.linkToSource === true && typeof ctx.stackObject.sourceCardId === 'string') {
          linkExiledCard(card, ctx.stackObject)
        }
        if (zone === 'exile' && typeof step.exileCounter === 'string' && step.exileCounter) {
          card.counters ??= {}
          card.counters[step.exileCounter] = (Number(card.counters[step.exileCounter] ?? 0) || 0) + 1
        }
        ctx.events.push({ type: 'card-moved', cardId: card.id, cardName: card.name, ownerSeatId: seat.id, from: 'library', to: zone })
      }
      return undefined
    }
    return place(chosen, step.to) ?? (step.cantEnter ? place(notPut, step.cantEnter) : undefined)
      ?? place(step.cantEnter ? rest : [...rest, ...notPut], step.rest)
  },
  describe: (step) => `put the chosen cards into ${step.to} and the rest into ${step.rest}`,
})

// Shuffle each player's library. If the resolving object has a choice open,
// priority stays cleared until it is answered (moved from the legacy
// `shuffleLibrary` executor).
export const shuffle = defineOp({
  op: 'shuffle',
  fields: { players: PLAYER_SET },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      if (!Array.isArray(seat.mainDeck)) return step.error ?? 'The library to shuffle is unavailable.'
      shuffleLibraryForEffect(seat, ctx.events, Math.random, false, ctx.stackObject?.controllerSeatId)
    }
    if (ctx.turnState.pendingKeywordChoice?.stackObjectId === ctx.stackObject.id) {
      ctx.turnState.prioritySeatId = null
      ctx.turnState.passedPrioritySeatIds = []
    }
    return undefined
  },
  describe: () => 'shuffle',
})

// Shuffle the player's graveyard (or only its nonland cards) into their
// library. With `gainLifePerCard`, they gain 1 life per card shuffled.
export const shuffleGraveyard = defineOp({
  op: 'shuffleGraveyard',
  fields: {
    player: PLAYER_REF,
    nonlandOnly: optional(boolean()),
    gainLifePerCard: optional(boolean()),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat || !Array.isArray(seat.mainDeck) || !Array.isArray(seat.graveyardCards)) {
      return step.error ?? 'The player cannot shuffle their graveyard into their library.'
    }
    const shuffled = seat.graveyardCards.filter((card) => !step.nonlandOnly
      || !/\bLand\b/i.test((card.type_line ?? '').split('//', 1)[0].split('—', 1)[0]))
    if (shuffled.length === 0) return undefined
    seat.graveyardCards = seat.graveyardCards.filter((card) => !shuffled.includes(card))
    seat.graveyardCount = seat.graveyardCards.length
    seat.mainDeck.push(...shuffled)
    shuffleLibraryForEffect(seat, ctx.events)
    seat.deckCount = seat.mainDeck.length
    if (step.gainLifePerCard) {
      return { branch: [{ op: 'gainLife', players: { seat: seat.id }, amount: shuffled.length, failSilently: true }] }
    }
    return undefined
  },
  describe: () => 'shuffle a graveyard into a library',
})

// Put the top card of the player's library on the bottom.
export const putTopOnBottom = defineOp({
  op: 'putTopOnBottom',
  fields: { player: PLAYER_REF },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat || !Array.isArray(seat.mainDeck)) return step.error ?? 'The library is unavailable.'
    const card = seat.mainDeck.pop()
    if (card) seat.mainDeck.unshift(card)
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  describe: () => 'put the top card on the bottom',
})

// Shuffle a card from a graveyard into its owner's library. `ownerFallback`
// names the owner when the card does not record one.
export const shuffleGraveyardCardIntoLibrary = defineOp({
  op: 'shuffleGraveyardCardIntoLibrary',
  // `card`, or `source`: the ability's source card.
  fields: { card: optional(string({ maxLength: 64 })), source: optional(literal(true)), ownerFallback: optional(PLAYER_REF) },
  execute(ctx, step) {
    const cardId = step.source ? ctx.stackObject.sourceCardId : step.card
    const source = ctx.seats.flatMap((item) => item.graveyardCards ?? []).find((candidate) => candidate.id === cardId)
    if (!source) return undefined
    const ownerSeatId = source.ownerSeatId ?? (step.ownerFallback ? resolvePlayer(ctx, step.ownerFallback)?.id : undefined)
    const owner = ctx.seats.find((item) => item.id === ownerSeatId && !item.isEliminated)
    if (!owner || !Array.isArray(owner.mainDeck)) return step.error ?? "The card owner's library is unavailable."
    const index = (owner.graveyardCards ?? []).findIndex((candidate) => candidate.id === cardId)
    if (index < 0) return undefined
    const [card] = owner.graveyardCards.splice(index, 1)
    owner.graveyardCount = owner.graveyardCards.length
    owner.mainDeck.push(card)
    owner.deckCount = owner.mainDeck.length
    shuffleLibraryForEffect(owner, ctx.events)
    return undefined
  },
  describe: () => 'shuffle a graveyard card into its library',
})

// Discover N (rule 701.57): exile cards from the top of the library until a
// nonland card with mana value N or less, which the player may cast without
// paying its mana cost or put into their hand. Starts the library choice.
// A card in a library has only its front face's characteristics (712.8a,
// 715.4): an "Instant // Land" card is nonland, an adventurer creature is not
// a sorcery (CQ2).
const frontTypeLine = (card) => (card.type_line ?? '').split('//', 1)[0]
const UNTIL_MATCHES = {
  // V11: `any`, the top card itself ("exile the top card of that player's library", with the bind and the exile owner of this op).
  any: () => true,
  nonland: (card) => !/\bLand\b/i.test(frontTypeLine(card).split('—', 1)[0]),
  instantOrSorcery: (card) => /\b(?:Instant|Sorcery)\b/i.test(frontTypeLine(card).split('—', 1)[0]),
  legendary: (card) => /\bLegendary\b/i.test(frontTypeLine(card).split('—', 1)[0]),
  manaValueOneAboveCostSpell: (card, ctx) => Number(card.cmc ?? card.mana_value ?? 0)
    === Number(ctx.stackObject.costSpellSnapshot?.cmc ?? ctx.stackObject.costSpellSnapshot?.mana_value ?? 0) + 1,
}

// Take cards from the top of `library`'s library until one matches `until`
// and exile that card into `exileTo`'s exile (default: the library's
// owner), linked to the ability's source. The cards before it are exiled
// too (`exileOthers`), or go to the bottom in a random order. Binds the
// exiled match as { cardId, seatId } (null when none was found).
export const exileTopUntil = defineOp({
  op: 'exileTopUntil',
  fields: {
    library: PLAYER_REF,
    until: optional(literal('any', 'nonland', 'instantOrSorcery', 'legendary', 'manaValueOneAboveCostSpell', 'totalManaValue')),
    where: optional(OBJECT_FILTER),
    totalManaValue: optional(integer({ min: 1, max: 99 })),
    exileTo: optional(PLAYER_REF),
    exileOthers: optional(boolean()),
    bind: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }),
    bindAll: optional(BINDING_NAME),
    append: optional(boolean()),
    shuffleAfter: optional(boolean()),
    reportEvent: optional(boolean()),
    linkToSource: optional(boolean()),
    // B14: bind the unchosen cards (`rest`) as [{ cardId, seatId }] for follow-up steps (Discerning Taste).
    bindRest: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    if ((step.until === undefined) === (step.where === undefined)) return step.error ?? 'Exile until needs either until or where.'
    const owner = resolvePlayer(ctx, step.library)
    const holder = step.exileTo === undefined ? owner : resolvePlayer(ctx, step.exileTo)
    if (step.append !== true) ctx.bindings[step.bind] = []
    else if (!Array.isArray(ctx.bindings[step.bind])) ctx.bindings[step.bind] = ctx.bindings[step.bind] ? [ctx.bindings[step.bind]] : []
    if (step.bindAll !== undefined) {
      if (step.append !== true) ctx.bindings[step.bindAll] = []
      else if (!Array.isArray(ctx.bindings[step.bindAll])) ctx.bindings[step.bindAll] = ctx.bindings[step.bindAll] ? [ctx.bindings[step.bindAll]] : []
    }
    // Without an exiled cost spell there is no mana value to look for.
    if (step.until === 'manaValueOneAboveCostSpell' && !ctx.stackObject.costSpellSnapshot) return undefined
    if (!owner || !holder || !Array.isArray(owner.mainDeck)) return step.error ?? 'The library is unavailable.'
    const exile = (card) => {
      if (typeof card.id !== 'string' || !card.id) card.id = randomUUID()
      card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : owner.id
      if (step.linkToSource !== false && typeof ctx.stackObject.sourceCardId === 'string') {
        linkExiledCard(card, ctx.stackObject)
      }
      const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'library', sourceSeatId: owner.id,
        targetSeatId: holder.id })
      return moved.ok ? undefined : moved.error ?? 'The card could not be exiled.'
    }
    const revealed = []
    let matchedCard = null
    let runningTotalMv = 0
    while (owner.mainDeck.length > 0) {
      const card = owner.mainDeck.at(-1)
      if (step.until === 'totalManaValue') {
        const error = exile(card)
        if (error) return error
        matchedCard = card
        const entry = { cardId: card.id, seatId: holder.id }
        ctx.bindings[step.bind].push(entry)
        runningTotalMv += Number.isFinite(Number(card.cmc ?? card.mana_value)) ? Number(card.cmc ?? card.mana_value) : 0
        if (runningTotalMv >= (step.totalManaValue ?? 1)) break
        continue
      }
      if (step.where !== undefined ? matchesObject(ctx, card, owner, step.where) : UNTIL_MATCHES[step.until](card, ctx)) {
        const error = exile(card)
        if (error) return error
        matchedCard = card
        const entry = { cardId: card.id, seatId: holder.id }
        if (step.append === true) ctx.bindings[step.bind].push(entry)
        else ctx.bindings[step.bind] = entry
        if (step.bindAll !== undefined) ctx.bindings[step.bindAll].push(entry)
        break
      }
      if (step.exileOthers) {
        const error = exile(card)
        if (error) return error
        if (step.bindAll !== undefined) ctx.bindings[step.bindAll].push({ cardId: card.id, seatId: holder.id })
      } else {
        revealed.push(owner.mainDeck.pop())
      }
    }
    if (revealed.length > 0) {
      shuffleCards(revealed)
      owner.mainDeck.unshift(...revealed)
    }
    owner.deckCount = owner.mainDeck.length
    if (step.shuffleAfter === true) shuffleLibraryForEffect(owner, ctx.events)
    if (matchedCard && step.reportEvent === true) ctx.events.push({ type: 'card-exiled', seatId: owner.id,
      cardId: matchedCard.id, sourceCardId: ctx.stackObject.sourceCardId })
    return undefined
  },
  describe: (step) => `exile from the top until ${step.until}`,
})

// CJ1: "Clash with an opponent" (701.30): you and `opponent` each reveal the
// top card of your libraries. You win if you revealed a card with a greater
// mana value than the opponent's (or the opponent revealed none). Binds
// { value: 'won' } or { value: 'lost' }; each clashing player then chooses
// top or bottom for their card (program steps after this one). Emits
// `cards-revealed` for each card and `clashed` for each player.
export const clash = defineOp({
  op: 'clash',
  fields: { opponent: PLAYER_REF, bind: BINDING_NAME },
  execute(ctx, step) {
    const you = resolvePlayer(ctx, 'you')
    const opponent = resolvePlayer(ctx, step.opponent)
    const top = (seat) => (Array.isArray(seat?.mainDeck) ? seat.mainDeck.at(-1) : undefined) ?? null
    const manaValue = (card) => (Number.isSafeInteger(card?.cmc) ? card.cmc : 0)
    const [mine, theirs] = [top(you), top(opponent)]
    const won = Boolean(mine) && (!theirs || manaValue(mine) > manaValue(theirs))
    const lost = Boolean(theirs) && (!mine || manaValue(theirs) > manaValue(mine))
    for (const [seat, card] of [[you, mine], [opponent, theirs]]) {
      if (seat && card) {
        ctx.events.push({ type: 'cards-revealed', seatId: seat.id, sourceCardId: ctx.stackObject.sourceCardId, cardIds: [card.id] })
      }
    }
    if (you) ctx.events.push({ type: 'clashed', seatId: you.id, won })
    if (opponent && opponent !== you) ctx.events.push({ type: 'clashed', seatId: opponent.id, won: lost })
    ctx.bindings[step.bind] = { value: won ? 'won' : 'lost' }
    return undefined
  },
  describe: () => 'clash with an opponent',
})

// `cardIds`, or `cardsFrom`: a binding holding the revealed cards.
export const recordCardsRevealed = defineOp({
  op: 'recordCardsRevealed',
  fields: { player: PLAYER_REF, cardIds: optional(arrayOf(string({ maxLength: 64 }), { max: 100 })),
    cardsFrom: optional(BINDING_NAME) },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat) return undefined
    const bound = step.cardsFrom === undefined ? [] : ctx.bindings[step.cardsFrom]
    const cardIds = step.cardIds ?? (Array.isArray(bound) ? bound : [bound]).map((entry) => entry?.cardId)
      .filter((id) => typeof id === 'string')
    ctx.events.push({ type: 'cards-revealed', seatId: seat.id,
      sourceCardId: ctx.stackObject.sourceCardId, cardIds: [...cardIds] })
    return undefined
  },
  describe: () => 'record revealed cards',
})

// Reveal cards from the top of the player's library until one matches
// `until` (or the card filter `where`); nothing moves. Binds the revealed
// cards, top first, the match included (the whole library when nothing
// matches). DU1: `count` keeps revealing until that many cards matched
// ("until you reveal two land cards"), and `found` binds the matching cards.
const REVEAL_UNTIL = { land: (card) => /\bLand\b/i.test((card.type_line ?? '').split(/\s+[—-]/, 1)[0]) }
export const revealTopUntil = defineOp({
  op: 'revealTopUntil',
  fields: { player: PLAYER_REF, until: optional(literal('land')), where: optional(OBJECT_FILTER),
    // U1: `count` may be a quantity ("until you reveal X creature cards of the chosen type"); none are revealed for 0.
    count: optional(QUANTITY), bind: BINDING_NAME, found: optional(BINDING_NAME) },
  execute(ctx, step) {
    if ((step.until === undefined) === (step.where === undefined)) return step.error ?? 'Reveal until needs one card kind.'
    const seat = resolvePlayer(ctx, step.player)
    const revealed = []
    const found = []
    const library = seat?.mainDeck ?? []
    const wanted = step.count === undefined ? 1 : Math.min(library.length, Math.max(0, evaluateQuantity(ctx, step.count)))
    const matches = (card) => step.until !== undefined ? REVEAL_UNTIL[step.until](card) : matchesObject(ctx, card, seat, step.where)
    for (let index = library.length - 1; index >= 0 && wanted > 0; index -= 1) {
      const entry = { cardId: library[index].id, seatId: seat.id }
      revealed.push(entry)
      if (matches(library[index])) {
        found.push(entry)
        if (found.length >= wanted) break
      }
    }
    ctx.bindings[step.bind] = revealed
    if (step.found !== undefined) ctx.bindings[step.found] = found
    return undefined
  },
  describe: (step) => `reveal from the top until a ${step.until ?? 'matching card'}`,
})

// Exile the top N cards face down, linked to this source, and record their
// names on the source for a later effect that checks those names.
export const exileTopAndRecordNames = defineOp({
  op: 'exileTopAndRecordNames',
  fields: {
    player: PLAYER_REF,
    amount: integer({ min: 0, max: 100 }),
    recordNamesOnSource: optional(string({ maxLength: 64, pattern: /^[A-Za-z][A-Za-z0-9_]*$/ })),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    const source = ctx.seats.flatMap((item) => item.battlefieldCards ?? [])
      .find((card) => card.id === ctx.stackObject.sourceCardId)
    if (!seat || !Array.isArray(seat.mainDeck)) return 'The target player library is unavailable.'
    const cards = seat.mainDeck.slice(Math.max(0, seat.mainDeck.length - step.amount))
    const names = []
    for (const card of cards) {
      const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'library',
        sourceSeatId: seat.id, targetSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id })
      if (!moved.ok) return moved.error ?? 'A library card could not be exiled.'
      card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      linkExiledCard(card, ctx.stackObject)
      card.faceDown = true
      noteExileViewer(card, ctx.stackObject.controllerSeatId)
      names.push(card.name)
      ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: card.id,
        cardName: card.name, sourceCardId: ctx.stackObject.sourceCardId,
        faceDown: true, reason: 'artifact-zone-action' })
    }
    if (source) {
      // Not enumerable: the table state sent to the players must not name face-down cards (406.3).
      if (step.recordNamesOnSource) Object.defineProperty(source, step.recordNamesOnSource, { value: names, enumerable: false, configurable: true, writable: true })
    }
    return undefined
  },
  describe: () => 'exile top cards and record their names',
})

export const discover = defineOp({
  op: 'discover',
  // LR3: the mana value may be a quantity ("discover X, where X is its mana value").
  // P6.3A: optional `bind` binds the discovered card (Hit the Mother Lode), and emits `player-discovered` (Curator of Sun's Creation).
  fields: { player: PLAYER_REF, manaValue: union(integer({ min: 0, max: 1000 }), QUANTITY), bind: optional(BINDING_NAME) },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat) return step.error ?? 'The Discover player is no longer in the game.'
    const manaValue = Number.isSafeInteger(step.manaValue) ? step.manaValue
      : Math.max(0, Math.min(1000, evaluateQuantity(ctx, step.manaValue)))
    const response = beginDiscover(seat, manaValue)
    if (!response.ok) return response.error
    if (step.bind) {
      ctx.bindings[step.bind] = response.found && response.pendingDiscover?.card
        ? [{ cardId: response.pendingDiscover.card.id, seatId: seat.id, manaValue: response.pendingDiscover.card.cmc ?? 0 }]
        : []
    }
    if (response.found) {
      ctx.events.push({ type: 'discover-choice-created', seatId: seat.id, manaValue,
        exiledCount: response.pendingDiscover.exiledCount })
    } else {
      // CR 701.57b: a player has "discovered" even if no card was found.
      ctx.events.push({ type: 'player-discovered', seatId: seat.id, manaValue })
    }
    return undefined
  },
  describe: (step) => `discover ${Number.isSafeInteger(step.manaValue) ? step.manaValue : 'X'}`,
})

// B6: "Put the bottom card of your library into your graveyard" (not a mill: 701.17
// mills from the top). Binds the card as [{ cardId, seatId }] (empty with an empty library).
export const putBottomCardIntoGraveyard = defineOp({
  op: 'putBottomCardIntoGraveyard',
  fields: { player: PLAYER_REF, bind: optional(BINDING_NAME) },
  execute(ctx, step) {
    if (step.bind) ctx.bindings[step.bind] = []
    const seat = resolvePlayer(ctx, step.player)
    const card = seat?.mainDeck?.[0]
    if (!card) return undefined
    const moved = moveCardToGraveyard(ctx.seats, { id: card.id, targetSeatId: seat.id, sourceZone: 'library', sourceSeatId: seat.id },
      { turnState: ctx.turnState })
    if (!moved.ok) return step.error ?? moved.error
    ctx.events.push({ type: 'card-moved', cardId: card.id, cardName: card.name, ownerSeatId: seat.id, from: 'library', to: 'graveyard' })
    if (step.bind) ctx.bindings[step.bind] = [{ cardId: card.id, seatId: seat.id }]
    return undefined
  },
  describe: () => 'put the bottom card of a library into its graveyard',
})

// A8F: play a revealed land card from a player's library (uses a land play; Djinn of Wishes).
export const playLibraryLand = defineOp({
  op: 'playLibraryLand',
  fields: { player: PLAYER_REF, cardFrom: BINDING_NAME, bind: optional(BINDING_NAME) },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    const bound = ctx.bindings[step.cardFrom]
    const cardId = (Array.isArray(bound) ? bound[0] : bound)?.cardId
    if (!seat || typeof cardId !== 'string') return undefined
    const error = libraryCardOntoBattlefield(ctx, seat, cardId, { tapped: false, controllerSeat: seat })
    if (error) return step.error ?? error
    const land = seat.battlefieldCards.find((card) => card.id === cardId)
    if (!land) return undefined
    noteLandPlayedByEffect(ctx, seat, land, 'library')
    if (step.bind !== undefined) ctx.bindings[step.bind] = [{ cardId, seatId: seat.id }]
    return undefined
  },
  describe: () => 'play a land card from your library',
})

// B18: "search your library for an Aura card that could enchant <it> ... put it onto the battlefield attached to <it>": the
// Aura card bound by `cardFrom` (from a chooseObjects over the controller's library) enters under the controller's control
// attached to the first object of `to`. It isn't cast and doesn't target (303.4f); if it can't legally enchant that object,
// or the object is gone, it stays in the library (303.4g).
export const libraryAuraAttached = defineOp({
  op: 'libraryAuraAttached',
  fields: { cardFrom: BINDING_NAME, to: OBJECT_SET },
  execute(ctx, step) {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const bound = ctx.bindings[step.cardFrom]
    const cardId = (Array.isArray(bound) ? bound[0] : bound)?.cardId
    const index = controller?.mainDeck?.findIndex((card) => card.id === cardId) ?? -1
    const aura = index >= 0 ? controller.mainDeck[index] : null
    const [target] = resolveObjects(ctx, step.to)
    if (!controller || !aura || !target || !canAuraEnchantCreature(aura, target, controller.id, ctx.seats, ctx.turnState)) return undefined
    controller.mainDeck.splice(index, 1)
    controller.deckCount = controller.mainDeck.length
    const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, aura, ctx.events, 'library')
    if (!entered.ok) return step.error ?? entered.error
    if (!entered.entered) {
      controller.mainDeck.splice(index, 0, aura)
      controller.deckCount = controller.mainDeck.length
      return undefined
    }
    aura.attachedToCardId = target.card.id
    ctx.events.push({ type: 'aura-attached', cardId: aura.id, seatId: controller.id, targetCardId: target.card.id })
    return undefined
  },
  describe: () => 'put an Aura card from the library onto the battlefield attached to a permanent',
})

// Library piles and canonical library search.
const PILE_CARD = object({ id: string({ maxLength: 64 }), name: optional(string({ maxLength: 200 })),
  seatId: integer({ min: 1 }) })

export const splitCardBindings = defineOp({
  op: 'splitCardBindings',
  // `cards`, or `cardsFrom`: a binding holding the whole set.
  fields: { cards: optional(arrayOf(PILE_CARD, { min: 2, max: 10 })), cardsFrom: optional(BINDING_NAME),
    selected: BINDING_NAME, bind: BINDING_NAME },
  execute(ctx, step) {
    const selected = ctx.bindings[step.selected] ?? []
    const ids = new Set((Array.isArray(selected) ? selected : [selected]).map((entry) => entry.cardId))
    const bound = step.cardsFrom === undefined ? null : ctx.bindings[step.cardsFrom]
    const all = step.cards ?? (Array.isArray(bound) ? bound : bound ? [bound] : [])
      .map((entry) => ({ id: entry.cardId, seatId: entry.seatId }))
    ctx.bindings[step.bind] = all.filter((card) => !ids.has(card.id))
      .map((card) => ({ cardId: card.id, seatId: card.seatId }))
    return undefined
  },
  describe: () => 'record the other library pile',
})

export const selectOppositeCardPile = defineOp({
  op: 'selectOppositeCardPile',
  fields: { choice: BINDING_NAME, pileOne: BINDING_NAME, pileTwo: BINDING_NAME,
    exile: BINDING_NAME, search: BINDING_NAME },
  execute(ctx, step) {
    const value = ctx.bindings[step.choice]?.value
    if (value !== 'pile-one' && value !== 'pile-two') return 'Choose one of the two library piles.'
    const first = ctx.bindings[step.pileOne] ?? []
    const second = ctx.bindings[step.pileTwo] ?? []
    ctx.bindings[step.exile] = value === 'pile-one' ? first : second
    ctx.bindings[step.search] = value === 'pile-one' ? second : first
    return undefined
  },
  describe: () => 'select which card pile to exile',
})

export const resolveLibraryCardPiles = defineOp({
  op: 'resolveLibraryCardPiles',
  fields: { search: BINDING_NAME, exile: BINDING_NAME },
  execute(ctx, step) {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const selected = ctx.bindings[step.search]
    const chosenId = (Array.isArray(selected) ? selected[0] : selected)?.cardId
    const chosen = controller?.mainDeck?.find((card) => card.id === chosenId)
    if (!controller || !chosen) return 'The selected library card is no longer available.'
    const owner = ctx.seats.find((seat) => seat.id === (chosen.ownerSeatId ?? controller.id) && !seat.isEliminated)
    if (!owner) return 'The selected card owner is unavailable.'
    const movedToHand = moveCardToHand(ctx.seats, { id: chosen.id, sourceZone: 'library',
      sourceSeatId: controller.id, targetSeatId: owner.id })
    if (!movedToHand.ok) return movedToHand.error
    const exileEntries = ctx.bindings[step.exile] ?? []
    for (const entry of exileEntries) {
      const card = controller.mainDeck?.find((item) => item.id === entry.cardId)
      if (!card || card.id === chosen.id) return 'A card in the pile chosen for exile is unavailable.'
      linkExiledCard(card, ctx.stackObject)
      const cardOwner = ctx.seats.find((seat) => seat.id === (card.ownerSeatId ?? controller.id)) ?? controller
      const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'library',
        sourceSeatId: controller.id, targetSeatId: cardOwner.id })
      if (!moved.ok) return moved.error
    }
    ctx.events.push({ type: 'phyrexian-portal-search', seatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId, chosenCardId: chosen.id, cardName: chosen.name })
    recordGuessOrPileAction(ctx.turnState, ctx.stackObject?.id)
    shuffleLibraryForEffect(controller, ctx.events)
    return undefined
  },
  describe: () => 'put the searched card into hand and exile the other pile',
})

export const searchLibrary = defineOp({
  op: 'searchLibrary',
  fields: { fromInstruction: optional(literal(true)), spec: optional(json({ maxLength: 4000 })),
    player: optional(PLAYER_REF), nameFrom: optional(BINDING_NAME), value: optional(QUANTITY), count: optional(QUANTITY),
    bindFound: optional(BINDING_NAME) },
  execute(ctx, step) {
    let spec = step.spec ?? ctx.legacyInstruction
    if (!spec) return step.error ?? 'The search description is missing.'
    if (spec.searchKind === 'filter' && typeof spec.searchValue === 'string' && spec.searchValue.includes('"statCompare"')) {
      spec = { ...spec, searchValue: JSON.stringify(resolveFilterQuantities(ctx, JSON.parse(spec.searchValue))) }
    }
    if (step.bindFound !== undefined) {
      ctx.bindings[step.bindFound] = []
      spec = { ...spec, bindFoundAs: step.bindFound }
    }
    if (step.nameFrom !== undefined) {
      const entry = [ctx.bindings?.[step.nameFrom]].flat()[0]
      const cardId = entry?.cardId ?? entry?.value
      const card = ctx.seats.flatMap((seat) => [...(seat.handCards ?? []), ...(seat.battlefieldCards ?? []),
        ...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])]).find((item) => item.id === cardId)
      if (typeof card?.name !== 'string' || isFaceDownObject(card)) return undefined
      spec = spec.searchKind === 'filter'
        ? { ...spec, searchValue: JSON.stringify({ ...JSON.parse(spec.searchValue), name: card.name }), searchLabel: `${spec.searchLabel ?? 'card'} named ${card.name}` }
        : { ...spec, searchValue: card.name, searchLabel: `card named ${card.name}` }
    }
    if (step.value !== undefined) {
      const value = String(Math.max(0, evaluateQuantity(ctx, step.value) || 0))
      spec = { ...spec, searchValue: value,
        ...(typeof spec.searchLabel === 'string' ? { searchLabel: spec.searchLabel.replaceAll('{value}', value) } : {}) }
    }
    if (step.player !== undefined) {
      const seat = resolvePlayer(ctx, step.player)
      if (!seat) return step.error ?? 'The searching player is no longer in the game.'
      spec = { ...spec, seatId: seat.id }
    }
    if (step.count !== undefined) {
      const count = Math.min(100, Math.max(0, evaluateQuantity(ctx, step.count) || 0))
      if (count < 1) {
        const seat = ctx.seats.find((item) => item.id === spec.seatId)
        if (!seat) return step.error ?? 'The searching player is no longer in the game.'
        shuffleLibraryForEffect(seat, ctx.events, Math.random, true)
        return undefined
      }
      spec = { ...spec, searchCount: count }
    }
    const error = searchLibraryForRules(ctx.seats, ctx.turnState, ctx.stackObject, spec, ctx.events)
    if (error) return step.error ?? error
    const searching = ctx.seats.find((seat) => seat.id === spec.seatId)?.pendingLandcycling
    return searching ? { halt: true } : undefined
  },
  describe: () => 'search a library',
})
