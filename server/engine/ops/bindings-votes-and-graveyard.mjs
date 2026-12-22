// B28 (round 46): secret numbers, the lowest mana value among chosen cards and vote counts per object or player.

import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../refs.mjs'
import { OBJECT_FILTER, isFaceDownObject, matchesObject } from '../filters.mjs'
import { literal, optional } from '../schema.mjs'
import { defineOp } from './define.mjs'

// "Each player secretly chooses a number": after a player's chooseNumber (bound as { value } in `from`), append
// { seatId, value } for `player` to the list `into`. The list is kept in the program's bindings, which only the
// server sees (server/table-view.mjs), so no player learns another's number before they are revealed.
export const recordNumber = defineOp({
  op: 'recordNumber',
  fields: { from: BINDING_NAME, player: PLAYER_REF, into: BINDING_NAME },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    const value = ctx.bindings[step.from]?.value
    const list = Array.isArray(ctx.bindings[step.into]) ? ctx.bindings[step.into] : []
    if (seat && Number.isSafeInteger(value)) list.push({ seatId: seat.id, value })
    ctx.bindings[step.into] = list
    return undefined
  },
  describe: () => 'record the chosen number',
})

// "Then those numbers are revealed": the numbers of `numbers` ([{ seatId, value }]) are announced (an event every
// player sees), and the highest and lowest are bound as { value } (`highest`, `lowest`); `highestPlayers` /
// `lowestPlayers` / `notLowestPlayers` bind the players ([{ seatId }]) who chose the highest / the lowest / another number.
export const revealNumbers = defineOp({
  op: 'revealNumbers',
  fields: {
    numbers: BINDING_NAME,
    highest: optional(BINDING_NAME), lowest: optional(BINDING_NAME),
    highestPlayers: optional(BINDING_NAME), lowestPlayers: optional(BINDING_NAME), notLowestPlayers: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const numbers = (Array.isArray(ctx.bindings[step.numbers]) ? ctx.bindings[step.numbers] : [])
      .filter((entry) => Number.isSafeInteger(entry?.seatId) && Number.isSafeInteger(entry?.value))
    const values = numbers.map((entry) => entry.value)
    const high = values.length ? Math.max(...values) : 0
    const low = values.length ? Math.min(...values) : 0
    if (step.highest) ctx.bindings[step.highest] = { value: high }
    if (step.lowest) ctx.bindings[step.lowest] = { value: low }
    const players = (keep) => numbers.filter(keep).map((entry) => ({ seatId: entry.seatId }))
    if (step.highestPlayers) ctx.bindings[step.highestPlayers] = values.length ? players((entry) => entry.value === high) : []
    if (step.lowestPlayers) ctx.bindings[step.lowestPlayers] = values.length ? players((entry) => entry.value === low) : []
    if (step.notLowestPlayers) ctx.bindings[step.notLowestPlayers] = players((entry) => entry.value !== low)
    ctx.events.push({ type: 'numbers-revealed', numbers: numbers.map((entry) => ({ seatId: entry.seatId, value: entry.value })),
      sourceCardId: ctx.stackObject.sourceCardId })
    return undefined
  },
  describe: () => 'reveal the chosen numbers',
})

// The chosen cards of `cards` ([{ cardId, seatId }], in hands, graveyards, exile or on the battlefield) that match
// `where` and have the lowest mana value among those that match ("each creature card revealed this way with the
// lowest mana value"), bound as `bind`.
const ZONES = ['handCards', 'graveyardCards', 'exileCards', 'battlefieldCards']
export const bindLowestManaValue = defineOp({
  op: 'bindLowestManaValue',
  fields: { cards: BINDING_NAME, where: optional(OBJECT_FILTER), bind: BINDING_NAME },
  execute(ctx, step) {
    const found = []
    for (const entry of [ctx.bindings[step.cards]].flat().filter(Boolean)) {
      for (const seat of ctx.seats) {
        let foundZone = null
        let card = null
        for (const zone of ZONES) {
          const match = (seat[zone] ?? []).find((item) => item.id === entry.cardId)
          if (match) {
            card = match
            foundZone = zone
            break
          }
        }
        if (!card) continue
        if (step.where === undefined || matchesObject(ctx, card, seat, step.where)) found.push({ card, seat, zone: foundZone })
        break
      }
    }
    // CR 708.2a: a face-down permanent on the battlefield has no mana cost (mana value 0).
    const manaValue = ({ card, zone }) => (zone === 'battlefieldCards' && isFaceDownObject(card))
      ? 0
      : (Number.isSafeInteger(card.cmc) ? card.cmc : 0)
    const low = found.length ? Math.min(...found.map(manaValue)) : 0
    ctx.bindings[step.bind] = found.filter((item) => manaValue(item) === low).map(({ card, seat }) => ({ cardId: card.id, seatId: seat.id }))
    return undefined
  },
  describe: () => 'find the lowest mana value among the chosen cards',
})

// "For each creature with one or more votes, ... that many": the objects of `votes` (one entry per vote), each once,
// with its number of votes as `amount` ([{ cardId, seatId, amount }], in the order first voted for). `kind` 'players'
// counts votes for players (entries { seatId }) instead.
export const countVotes = defineOp({
  op: 'countVotes',
  fields: { votes: BINDING_NAME, bind: BINDING_NAME, kind: optional(literal('objects', 'players')) },
  execute(ctx, step) {
    const counts = new Map()
    for (const vote of [ctx.bindings[step.votes]].flat().filter(Boolean)) {
      const key = step.kind === 'players' ? vote.seatId : vote.cardId
      if (key === undefined) continue
      const entry = counts.get(key) ?? (step.kind === 'players' ? { seatId: vote.seatId, amount: 0 } : { cardId: vote.cardId, seatId: vote.seatId, amount: 0 })
      entry.amount += 1
      counts.set(key, entry)
    }
    ctx.bindings[step.bind] = [...counts.values()]
    return undefined
  },
  describe: () => 'count the votes',
})

// "Then each player reveals their chosen card" / "Then those choices are revealed": the cards (or permanents) of
// `cards` ([{ cardId, seatId }]) are shown to every player (a 'cards-revealed' event for each player whose choices
// they were, server/engine/public-reveals.mjs).
export const revealBound = defineOp({
  op: 'revealBound',
  fields: { cards: BINDING_NAME },
  execute(ctx, step) {
    const bySeat = new Map()
    for (const entry of [ctx.bindings[step.cards]].flat().filter(Boolean)) {
      if (typeof entry.cardId !== 'string' || !Number.isSafeInteger(entry.seatId)) continue
      bySeat.set(entry.seatId, [...bySeat.get(entry.seatId) ?? [], entry.cardId])
    }
    for (const [seatId, cardIds] of bySeat) ctx.events.push({ type: 'cards-revealed', seatId, cardIds })
    return undefined
  },
  describe: () => 'reveal the chosen cards',
})

// "... cards exiled this way" gathered one step at a time: the entries of `from` added to the list `into`.
export const appendBinding = defineOp({
  op: 'appendBinding',
  fields: { from: BINDING_NAME, into: BINDING_NAME },
  execute(ctx, step) {
    const list = Array.isArray(ctx.bindings[step.into]) ? ctx.bindings[step.into] : []
    ctx.bindings[step.into] = [...list, ...[ctx.bindings[step.from]].flat().filter(Boolean)]
    return undefined
  },
  describe: () => 'gather the bound cards',
})

// "... for each 1 life they paid this way": the numbers of `numbers` ([{ seatId, value }]) added up for each player,
// bound as [{ seatId, amount }] (players with nothing recorded are left out).
export const sumNumbers = defineOp({
  op: 'sumNumbers',
  fields: { numbers: BINDING_NAME, bind: BINDING_NAME },
  execute(ctx, step) {
    const totals = new Map()
    for (const entry of [ctx.bindings[step.numbers]].flat().filter(Boolean)) {
      if (!Number.isSafeInteger(entry.seatId) || !Number.isSafeInteger(entry.value)) continue
      totals.set(entry.seatId, (totals.get(entry.seatId) ?? 0) + entry.value)
    }
    ctx.bindings[step.bind] = [...totals].map(([seatId, amount]) => ({ seatId, amount }))
    return undefined
  },
  describe: () => 'add up the chosen numbers',
})

// "It gains 'If this creature would die, exile it instead.'": each permanent of `objects` is marked while it stays on the
// battlefield (server/engine/zone-replacements.mjs exilesInsteadOfDying; cleared as it leaves, 400.7).
export const markDiesExile = defineOp({
  op: 'markDiesExile',
  fields: { objects: OBJECT_SET },
  execute(ctx, step) {
    for (const { card } of resolveObjects(ctx, step.objects)) card.diesExileAsAbility = true
    return undefined
  },
  describe: () => 'exile it if it would die',
})

// "Reorder your graveyard as you choose": the player's graveyard takes the order of `cards` ([{ cardId }], first = bottom,
// the order a graveyard is kept in); cards it doesn't name keep their places below them.
export const setGraveyardOrder = defineOp({
  op: 'setGraveyardOrder',
  fields: { player: PLAYER_REF, cards: BINDING_NAME },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat || !Array.isArray(seat.graveyardCards)) return undefined
    const order = [ctx.bindings[step.cards]].flat().filter(Boolean).map((entry) => entry.cardId)
    const named = order.map((cardId) => seat.graveyardCards.find((card) => card.id === cardId)).filter(Boolean)
    const rest = seat.graveyardCards.filter((card) => !order.includes(card.id))
    seat.graveyardCards = [...rest, ...named]
    return undefined
  },
  describe: () => 'reorder the graveyard',
})
