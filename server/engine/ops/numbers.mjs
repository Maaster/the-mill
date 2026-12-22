import { OBJECT_FILTER, isFaceDownObject, matchesObject } from '../filters.mjs'
import { randomInt } from '../random.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../refs.mjs'
import { boolean, integer, literal, optional, string } from '../schema.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { defineOp } from './define.mjs'
import { findBattlefieldCard } from '../../rules-characteristics.mjs'

// Remembering a number for later steps.

// Evaluate `amount` now and bind { value } (read later with `boundNumber`
// or `manaValueAtMostBound`), for "the number of ... on it" amounts that
// must be counted before the effect changes them.
export const bindNumber = defineOp({
  op: 'bindNumber',
  fields: { bind: BINDING_NAME, amount: QUANTITY },
  execute(ctx, step) {
    const value = evaluateQuantity(ctx, step.amount)
    ctx.bindings[step.bind] = { value: Number.isSafeInteger(value) ? value : 0 }
    return undefined
  },
  describe: () => 'remember a number',
})

// DX4: bind a player as { seatId } (nobody: null), or with `append` add them
// to a list of players ("each player who discarded their hand this way"),
// read later as a player set ({ binding }) or a player filter (`inBinding`).
export const bindPlayer = defineOp({
  op: 'bindPlayer',
  fields: { player: PLAYER_REF, bind: BINDING_NAME, append: optional(boolean()) },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (step.append) {
      const list = Array.isArray(ctx.bindings[step.bind]) ? ctx.bindings[step.bind] : []
      if (seat && !list.some((entry) => entry?.seatId === seat.id)) list.push({ seatId: seat.id })
      ctx.bindings[step.bind] = list
    } else {
      ctx.bindings[step.bind] = seat ? { seatId: seat.id } : null
    }
    return undefined
  },
  describe: () => 'remember a player',
})

// Bind the cards in a player's zone that match `where` as [{ cardId, seatId }]
// (PL1: the hand cards an effect lets you cast, offered with offerCast).
export const bindCards = defineOp({
  op: 'bindCards',
  fields: { player: PLAYER_REF, zone: literal('hand', 'graveyard', 'exile', 'command'), where: optional(OBJECT_FILTER), bind: BINDING_NAME },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    const cards = step.zone === 'command'
      ? [seat?.commanderCard, seat?.partnerCommanderCard].filter(Boolean)
      : (seat?.[{ hand: 'handCards', graveyard: 'graveyardCards', exile: 'exileCards' }[step.zone]] ?? [])
    ctx.bindings[step.bind] = cards
      .filter((card) => typeof card.id === 'string' && (step.where === undefined || matchesObject(ctx, card, seat, step.where)))
      .slice(0, 100).map((card) => ({ cardId: card.id, seatId: seat.id }))
    return undefined
  },
  describe: () => 'remember cards in a zone',
})

// Pick a card at random from the player's hand and bind { cardId, seatId }
// (null when the hand is empty).
export const bindRandomHandCard = defineOp({
  op: 'bindRandomHandCard',
  // `zone`: 'hand' (the default) or 'graveyard'. ZC10: `where`, only cards
  // matching it; `count`, that many different cards (fewer if fewer match),
  // bound as a list ("return two creature cards at random").
  fields: { player: PLAYER_REF, bind: BINDING_NAME, zone: optional(literal('hand', 'graveyard', 'exile')),
    where: optional(OBJECT_FILTER), count: optional(integer({ min: 1, max: 10 })),
    // RV43: every player's exile ("a card at random exiled with <this>", whoever owns it).
    anyOwner: optional(literal(true)) },
  execute(ctx, step) {
    if (step.anyOwner === true) {
      const exiled = ctx.seats.flatMap((holder) => (holder.exileCards ?? []).filter((card) => typeof card.id === 'string'
        && (step.where === undefined || matchesObject(ctx, card, holder, step.where))).map((card) => ({ cardId: card.id, seatId: holder.id })))
      if (step.count !== undefined) {
        const pool = [...exiled]
        const picked = []
        while (picked.length < step.count && pool.length > 0) picked.push(pool.splice(randomInt(pool.length), 1)[0])
        ctx.bindings[step.bind] = picked
        return undefined
      }
      ctx.bindings[step.bind] = exiled.length > 0 ? exiled[randomInt(exiled.length)] : null
      return undefined
    }
    const seat = resolvePlayer(ctx, step.player)
    const hand = ((step.zone === 'graveyard' ? seat?.graveyardCards : step.zone === 'exile' ? seat?.exileCards : seat?.handCards) ?? []).filter((card) => typeof card.id === 'string'
      && (step.where === undefined || matchesObject(ctx, card, seat, step.where)))
    if (step.count !== undefined) {
      const pool = [...hand]
      const picked = []
      while (picked.length < step.count && pool.length > 0) picked.push(pool.splice(randomInt(pool.length), 1)[0])
      ctx.bindings[step.bind] = picked.map((card) => ({ cardId: card.id, seatId: seat.id }))
      return undefined
    }
    const card = hand.length > 0 ? hand[randomInt(hand.length)] : null
    ctx.bindings[step.bind] = card ? { cardId: card.id, seatId: seat.id } : null
    return undefined
  },
  describe: () => 'pick a random card from a hand',
})

// A1D: bind the name of a card as { value } ("cards with the same name as that spell / permanent / card"), read later as `nameFrom`
// (`exileCardsNamedFromZones`, an object filter). A spell is given as `stackObject` (the name is its snapshot's, read before it is countered);
// a card as `card`, wherever it is (the battlefield, a graveyard, exile, a hand, a library).
export const bindCardName = defineOp({
  op: 'bindCardName',
  // V8A: `cardFrom` is a card chosen or bound earlier ("exile a card from a graveyard, then search for cards with that name").
  fields: { bind: BINDING_NAME, card: optional(string({ maxLength: 64 })), cardFrom: optional(BINDING_NAME), stackObject: optional(string({ maxLength: 64 })) },
  execute(ctx, step) {
    const boundEntry = step.cardFrom === undefined ? undefined : [ctx.bindings?.[step.cardFrom]].flat()[0]
    const cardId = step.cardFrom === undefined ? step.card : boundEntry?.cardId ?? boundEntry?.value
    const stacked = step.stackObject === undefined ? undefined : (ctx.turnState?.stack ?? []).find((item) => item.id === step.stackObject)
    const card = stacked ? stacked.cardSnapshot
      : ctx.seats.flatMap((seat) => ['battlefieldCards', 'handCards', 'graveyardCards', 'exileCards', 'mainDeck'].flatMap((zone) => seat[zone] ?? []))
        .find((item) => item.id === cardId)
    // RV42: a face-down spell or permanent has no name (708.2a).
    const faceDown = isFaceDownObject(card) || stacked?.morphCast === true || stacked?.disguiseCast === true
    ctx.bindings[step.bind] = typeof card?.name === 'string' && card.name.length > 0 && !faceDown ? { value: card.name } : null
    return undefined
  },
  describe: () => 'remember a card name',
})

// TV6: uses up the source permanent's "only once each turn" (a `may` step with
// `oncePerTurn: 'check'`), once the thing was really done (a spell cast).
export const useTurnLimit = defineOp({
  op: 'useTurnLimit',
  fields: {},
  execute(ctx) {
    const source = ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === ctx.stackObject?.sourceCardId)
    if (source) source.resolvedLimitTurnNumber = ctx.turnState.turnNumber
    return undefined
  },
  describe: () => 'use up the once-each-turn limit',
})


// --- Merged from entry-numbers.mjs ---
// B22 (round 44): copies, tokens and base power and toughness.
//
// - `recordEntryNumber` (op): in a permanent spell's `entryProgram` ("As this creature enters, pay any amount of life"), the number
//   chosen is recorded on the entering permanent under `field`, read by the quantity `{ recordedOnSource: <field> }` ("power and
//   toughness are each equal to the life paid as it entered"). As the spell resolves it is written on the spell's card (the
//   permanent it becomes); for a permanent that entered without being cast, rules-stack's as-enters program names the card
//   (`card`). A permanent that enters again records its own number (400.7).
export const ENTRY_NUMBER_FIELDS = ['entryLifePaid', 'processorLifePaid', 'entryPower', 'entryToughness', 'entrySacrificedPower', 'entrySacrificedToughness']

export const recordEntryNumber = defineOp({
  op: 'recordEntryNumber',
  fields: { field: literal(...ENTRY_NUMBER_FIELDS), amount: QUANTITY, card: optional(string({ maxLength: 64 })) },
  execute(ctx, step) {
    const value = Math.max(0, Math.min(999999, evaluateQuantity(ctx, step.amount)))
    if (typeof step.card === 'string') {
      const found = findBattlefieldCard(ctx.seats, step.card)
      if (found) found.card[step.field] = value
      return undefined
    }
    if (ctx.stackObject?.kind === 'spell' && ctx.stackObject.cardSnapshot) {
      ctx.stackObject.cardSnapshot[step.field] = value
      return undefined
    }
    const sourceCard = ctx.stackObject?.sourceCardId ? findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card : null
    if (sourceCard) sourceCard[step.field] = value
    return undefined
  },
  describe: () => 'record a number as the permanent enters',
})
