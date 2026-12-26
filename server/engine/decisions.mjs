// Generic player decisions. Each decision type builds its options from the
// current game state and validates a submitted answer against them. Answers
// are validated again when the effect resumes, so a stale or forged answer
// cannot apply.

import { normalizeCreatureType } from '../rules-mana/mana-restrictions.mjs'
import { PLANESWALKER_SUBTYPES } from './object-characteristics.mjs'
import { collectBattlefield, isFaceDownObject, matchesObject } from './filters.mjs'
import { resolvePlayer } from './refs.mjs'
import { cardHasRule, getCardRuleDefinition, isLibrarySearchProhibited } from '../card-rules.mjs'
import { abilityLoss } from '../rules-characteristics.mjs'
import { getOpponentSearchTopCardsLimit } from './domains/zone-and-target-rules.mjs'
import { getSeatSideboardCards } from './sideboard.mjs'
import { evaluateQuantity } from './quantities.mjs'
import { isHiddenInExile } from './exile-and-escape-helpers.mjs'
import { arrayOf, boolean, integer, json, literal, object, optional, string, union } from './schema.mjs'
import { canDeclineCastOffer, canLegallyCastOfferOption } from './cast-offer-legality.mjs'

export { canDeclineCastOffer, canLegallyCastOfferOption }

export const CARD_OPTION = object({
  id: string({ maxLength: 64 }),
  name: string({ maxLength: 200 }),
  cardName: optional(string({ maxLength: 200 })),
  seatId: integer(),
  // O23B: the creature's power, for a choice limited by total power.
  power: optional(integer({ min: -999, max: 999 })),
  // RV44: its mana value, for a choice limited by total mana value.
  manaValue: optional(integer({ min: 0, max: 999 })),
})
const VALUE_OPTION = object({ value: string({ maxLength: 80 }), label: string({ maxLength: 300 }) })
const PROMPT = string({ maxLength: 300 })
const LABEL = string({ maxLength: 120 })
// A mana cost: { generic, white, blue, black, red, green, colorless }.
const HYBRID_CHOICE = literal('white', 'blue', 'black', 'red', 'green', 'colorless', 'generic2', 'life2')
const MANA_AMOUNTS = {
  generic: optional(integer({ min: 0, max: 99 })),
  white: optional(integer({ min: 0, max: 99 })),
  blue: optional(integer({ min: 0, max: 99 })),
  black: optional(integer({ min: 0, max: 99 })),
  red: optional(integer({ min: 0, max: 99 })),
  green: optional(integer({ min: 0, max: 99 })),
  colorless: optional(integer({ min: 0, max: 99 })),
}
export const MANA_COST = object(MANA_AMOUNTS)
// A cost paid through a payCost decision: a mana cost that may also have
// hybrid symbols, each one mana payable with either color.
export const PAYABLE_MANA_COST = object({
  ...MANA_AMOUNTS,
  // B16: {S} (one mana from a snow source; Glacial Plating's cumulative upkeep).
  snow: optional(integer({ min: 0, max: 99 })),
  hybrid: optional(arrayOf(arrayOf(HYBRID_CHOICE, { min: 2, max: 3 }), { min: 1, max: 5 })),
})
// A spell a resolving effect lets a player cast: the card, its owner and
// zone, and its snapshot with its spell definition for the cast dialog.
export const CAST_OFFER_OPTION = object({
  id: string({ maxLength: 64 }),
  name: string({ maxLength: 200 }),
  seatId: integer(),
  spellCard: json({ maxLength: 40000 }),
  // The zone of the owner's the card is in (not set for a copy).
  zone: optional(literal('hand', 'graveyard', 'exile', 'library', 'sideboard')),
  // A copy of a card: it is in no zone, so it stays offered.
  copy: optional(boolean()),
  // Cast without paying its mana cost.
  free: optional(boolean()),
  // Cast by paying this cost in place of its mana cost.
  manaCost: optional(MANA_COST),
  // RV44S: that cost also has an {X} the player chooses ("Suspend X": X can't be 0).
  manaCostX: optional(boolean()),
  xMultiplier: optional(integer({ min: 1, max: 4 })),
  allowZeroX: optional(boolean()),
  // B24: also pay this much life ("by paying life equal to its mana value rather than paying its mana cost", with `free`).
  lifeCost: optional(integer({ min: 1, max: 99 })),
  // B24: also pay this much energy ("by paying an amount of {E} equal to its mana value rather than paying its mana cost").
  energyCost: optional(integer({ min: 1, max: 99 })),
  // RV44S: the life or energy above is the mana value of the spell cast (202.3), which a back face, half or Adventure has of its own.
  manaValueCost: optional(literal('life', 'energy')),
  // RV42: the spell cast must have one of these card types.
  castTypes: optional(arrayOf(string({ maxLength: 20 }), { max: 10 })),
  // RV45: the spell cast must have this mana value or less (202.3).
  castMaxManaValue: optional(integer({ min: 0, max: 99 })),
  // RV45S: or at least this one ("with mana value 1 or 2").
  castMinManaValue: optional(integer({ min: 0, max: 99 })),
  // A11P: the spell costs this much generic mana less.
  genericReduction: optional(integer({ min: 1, max: 99 })),
  // Exiled instead of going to the graveyard when it resolves.
  exileOnResolve: optional(boolean()),
  // P6.4B: any-type/any-color mana & additional cost parts (Tinybones, Quistis, Cruelclaw).
  anyTypeMana: optional(boolean()),
  anyColorMana: optional(boolean()),
  costParts: optional(json({ maxLength: 1000 })),
  // A creature spell cast this way gains haste (suspend).
  haste: optional(boolean()),
  // Put on the bottom of its owner's library instead of into a graveyard.
  bottomOfLibraryOnResolve: optional(boolean()),
  // TF3 (round 29): cast transformed, its back face up (a defeated Siege, 310.11b; 712.11).
  transformed: optional(boolean()),
})

export const DECISION = union(
  object({
    type: literal('yesNo'),
    chooserSeatId: integer(),
    prompt: string({ maxLength: 300 }),
    yesLabel: string({ maxLength: 120 }),
    noLabel: string({ maxLength: 120 }),
  }),
  object({
    type: literal('chooseObjects'),
    chooserSeatId: integer(),
    prompt: string({ maxLength: 300 }),
    min: integer({ min: 0, max: 100 }),
    max: integer({ min: 1, max: 100 }),
    options: arrayOf(CARD_OPTION, { max: 500 }),
    // At most one chosen object per player (by the option's seatId), or all
    // of them from one player.
    distinctSeats: optional(boolean()),
    sameSeat: optional(boolean()),
    // O23B: the chosen objects' powers (the options' `power`) add up to at most this.
    maxTotalPower: optional(integer({ min: 0, max: 999 })),
    // RV44: their mana values (the options' `manaValue`) add up to at most this.
    maxTotalManaValue: optional(integer({ min: 0, max: 999 })),
    // P6.1B: choose either 0 or exactly `exactOrZero` objects, and/or distinct card names.
    exactOrZero: optional(integer({ min: 1, max: 20 })),
    differentNames: optional(boolean()),
    // P6.5B: Seasons Past — chosen objects must have different mana values.
    differentManaValues: optional(boolean()),
  }),
  object({
    type: literal('chooseMode'),
    chooserSeatId: integer(),
    prompt: string({ maxLength: 300 }),
    min: integer({ min: 1, max: 20 }),
    max: integer({ min: 1, max: 20 }),
    options: arrayOf(object({ value: string({ maxLength: 8 }), label: string({ maxLength: 300 }) }),
      { min: 1, max: 20 }),
  }),
  object({
    type: literal('choosePlayer'),
    chooserSeatId: integer(),
    prompt: PROMPT,
    optional: boolean(),
    options: arrayOf(object({ seatId: integer(), name: string({ maxLength: 120 }) }), { min: 1, max: 16 }),
  }),
  object({
    type: literal('chooseOption'),
    chooserSeatId: integer(),
    prompt: PROMPT,
    cardPreviewByName: optional(literal(true)),
    options: arrayOf(VALUE_OPTION, { min: 1, max: 300 }),
  }),
  object({
    type: literal('chooseNumber'),
    chooserSeatId: integer(),
    prompt: PROMPT,
    min: integer({ min: 0, max: 999 }),
    max: integer({ min: 0, max: 999 }),
  }),
  object({
    type: literal('orderObjects'),
    chooserSeatId: integer(),
    prompt: PROMPT,
    options: arrayOf(object({ id: string({ maxLength: 64 }), name: string({ maxLength: 200 }) }), { min: 2, max: 100 }),
  }),
  object({
    type: literal('distribute'),
    chooserSeatId: integer(),
    prompt: PROMPT,
    total: integer({ min: 1, max: 999 }),
    minEach: integer({ min: 0, max: 999 }),
    // RV45: "up to" the total: the shares may add up to less.
    upTo: optional(boolean()),
    options: arrayOf(VALUE_OPTION, { min: 1, max: 100 }),
  }),
  // Name a creature type or a card. `suggestions` are offered as buttons
  // (for example the cards in a looked-at hand); any valid name is allowed.
  // Look at these cards, then confirm.
  object({
    type: literal('look'),
    chooserSeatId: integer(),
    prompt: PROMPT,
    cards: arrayOf(object({ id: string({ maxLength: 64 }), name: string({ maxLength: 200 }), seatId: integer() }),
      { min: 1, max: 500 }),
  }),
  object({
    type: literal('chooseName'),
    chooserSeatId: integer(),
    prompt: PROMPT,
    // landName: the exact name of a land card in the local catalog.
    nameKind: literal('creatureType', 'planeswalkerType', 'cardName', 'landName'),
    excludeLandNames: boolean(),
    cardNameFilter: optional(literal('creature', 'artifact', 'noncreatureNonland', 'nonBasicLand', 'nonartifactNonland', 'nonbasicLandCard')),
    suggestions: arrayOf(string({ maxLength: 120 }), { max: 200 }),
    // U1: creature types that may not be named.
    excludeCreatureTypes: optional(arrayOf(string({ maxLength: 40 }), { max: 10 })),
  }),
  // Cast one of the offered spells with the cast action (source zone
  // `sourceZone`), or decline.
  object({
    type: literal('castOffer'),
    chooserSeatId: integer(),
    prompt: PROMPT,
    sourceZone: string({ maxLength: 40 }),
    options: arrayOf(CAST_OFFER_OPTION, { min: 1, max: 30 }),
    mustCast: optional(boolean()),
    canDeclineMustCast: optional(boolean()),
  }),
  object({
    type: literal('payCost'),
    chooserSeatId: integer(),
    prompt: PROMPT,
    mana: PAYABLE_MANA_COST,
    canPay: boolean(),
    payLabel: LABEL,
    declineLabel: LABEL,
    cumulativeUpkeep: optional(boolean()),
    // With hybrid mana: the payable ways to pay, one button each.
    ways: optional(arrayOf(object({ value: string({ maxLength: 80 }), label: LABEL }), { max: 32 })),
  }),
)

export const ANSWER = union(
  object({ type: literal('yesNo'), value: literal('yes', 'no') }),
  object({ type: literal('chooseObjects'), cardIds: arrayOf(string({ maxLength: 64 }), { max: 100 }) }),
  object({ type: literal('chooseMode'), modes: arrayOf(integer({ min: 0, max: 19 }), { min: 1, max: 20 }) }),
  object({ type: literal('choosePlayer'), seatId: union(integer(), literal(null)) }),
  object({ type: literal('chooseOption'), value: string({ maxLength: 80 }) }),
  object({ type: literal('chooseNumber'), value: integer({ min: 0, max: 999 }) }),
  object({ type: literal('orderObjects'), cardIds: arrayOf(string({ maxLength: 64 }), { min: 2, max: 100 }) }),
  object({
    type: literal('distribute'),
    amounts: arrayOf(object({ value: string({ maxLength: 80 }), amount: integer({ min: 0, max: 999 }) }),
      { min: 1, max: 100 }),
  }),
  object({ type: literal('payCost'), value: string({ maxLength: 80 }) }),
  object({ type: literal('castOffer'), cardId: union(string({ maxLength: 64 }), literal(null)) }),
  object({ type: literal('chooseName'), value: string({ maxLength: 120 }) }),
  object({ type: literal('look') }),
)

const SYMBOLS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', colorless: 'C' }

// The concrete ways to pay a mana cost with hybrid symbols: each resolves
// every hybrid symbol to one of its colors. `value` names the colors chosen
// in order (`white`, `white+black`); without hybrid symbols there is one way,
// `pay`. Only ways the payer can afford are returned when `payable` is given.
export function manaPaymentWays(mana, payable = null) {
  const { hybrid = [], ...fixed } = mana ?? {}
  let ways = [{ colors: [], mana: { ...fixed } }]
  for (const pair of hybrid) {
    // RV42: 'life2' (a Phyrexian symbol paid with 2 life) and 'generic2' (the {2} of {2/C}).
    ways = ways.flatMap((way) => pair.map((color) => ({ colors: [...way.colors, color], ...(way.life || color === 'life2' ? { life: (way.life ?? 0) + (color === 'life2' ? 2 : 0) } : {}),
      mana: color === 'life2' ? way.mana : color === 'generic2' ? { ...way.mana, generic: (way.mana.generic ?? 0) + 2 }
        : { ...way.mana, [color]: (way.mana[color] ?? 0) + 1 } })))
  }
  return ways
    .map((way) => ({
      value: way.colors.length > 0 ? way.colors.join('+') : 'pay',
      label: `Pay ${[manaSymbols(way.mana), way.life ? `${way.life} life` : ''].filter(Boolean).join(' and ')}`,
      mana: way.mana,
      ...(way.life ? { life: way.life } : {}),
    }))
    .filter((way, index, all) => all.findIndex((other) => other.value === way.value) === index)
    .filter((way) => !payable || payable(way.mana, way.life ?? 0))
}

function manaSymbols(mana) {
  const generic = Number.isSafeInteger(mana.generic) && mana.generic > 0 ? `{${mana.generic}}` : ''
  return generic + Object.entries(SYMBOLS).map(([color, symbol]) => `{${symbol}}`.repeat(mana[color] ?? 0)).join('')
}

const ZONE_FIELDS = { hand: 'handCards', graveyard: 'graveyardCards', exile: 'exileCards', battlefield: 'battlefieldCards',
  sideboard: 'sideboard' }

// RV42: a choice among all the cards of a library (`top: { librarySize }`, or 500 cards and more) is a library search (701.23): a player who can't search
// finds nothing there, and one who did has searched (the `library-searched` event; the interpreter's chooseObjects, chooseOption).
// (Not one among cards found before: `where.bound`.)
const isWholeLibrary = ({ zone, top, where }) => zone === 'library' && where?.bound === undefined
  && (Number.isSafeInteger(top) ? top >= 500 : typeof top === 'object' && top !== null && top.librarySize !== undefined)
export const isLibrarySearch = (from) => Array.isArray(from?.zones) && from.zones.some(isWholeLibrary)

export function noteLibrarySearched(ctx, from, chooser) {
  if (!chooser || !Array.isArray(ctx.events) || !isLibrarySearch(from)
    || isLibrarySearchProhibited(ctx.seats, ctx.turnState, chooser.id)) return
  const owners = from.player === undefined
    ? ctx.seats.filter((seat) => !seat.isEliminated)
    : [resolvePlayer(ctx, from.player)].filter(Boolean)
  if (!owners.some((seat) => seat.id === chooser.id)) return
  ctx.events.push({ type: 'library-searched', seatId: chooser.id })
}

// The cards in a player's zones that a { player, zones } spec names, as
// { card, seat } entries. Library entries are the top cards, top card first.
export function zoneCardEntries(ctx, from) {
  const searcherSeatId = ctx.stackObject?.controllerSeatId
  const searchProhibited = isLibrarySearch(from) && isLibrarySearchProhibited(ctx.seats, ctx.turnState, searcherSeatId)
  const searchTopLimit = isLibrarySearch(from)
    ? getOpponentSearchTopCardsLimit(ctx.seats, ctx.turnState, searcherSeatId, getCardRuleDefinition, abilityLoss)
    : null
  const seats = from.player === undefined
    ? ctx.seats.filter((seat) => !seat.isEliminated)
    : [resolvePlayer(ctx, from.player)].filter(Boolean)
  const count = (top) => {
    const value = Number.isSafeInteger(top) ? top : evaluateQuantity(ctx, top)
    return Number.isSafeInteger(value) ? Math.min(value, 500) : 0
  }
  const topCards = (cards, top) => count(top) > 0 ? (cards ?? []).slice(-count(top)).reverse() : []
  const commandCards = (seat) => {
    const offCommand = new Set()
    for (const other of ctx.seats) {
      for (const zoneCards of [other.battlefieldCards, other.handCards, other.graveyardCards, other.exileCards, other.mainDeck]) {
        for (const item of zoneCards ?? []) if (typeof item?.id === 'string') offCommand.add(item.id)
      }
    }
    for (const item of ctx.turnState?.stack ?? []) {
      if (item.kind === 'spell' && typeof item.sourceCardId === 'string') offCommand.add(item.sourceCardId)
    }
    return [seat.commanderCard, seat.partnerCommanderCard].filter((card) => typeof card?.id === 'string' && !offCommand.has(card.id))
  }
  return seats.flatMap((seat) => from.zones.flatMap(({ zone, top, where, label, labelSuffix }) => (zone === 'library' && searchProhibited && isWholeLibrary({ zone, top, where })
    ? []
    : zone === 'library' && Number.isSafeInteger(searchTopLimit) && isWholeLibrary({ zone, top, where })
      ? topCards(seat.mainDeck, searchTopLimit)
      : zone === 'library'
        ? topCards(seat.mainDeck, top ?? 1)
    : zone === 'graveyard' && top !== undefined ? topCards(seat.graveyardCards, top)
      : zone === 'command' ? commandCards(seat)
        : zone === 'sideboard' ? getSeatSideboardCards(seat)
          : seat[ZONE_FIELDS[zone]] ?? [])
    .filter((card) => matchesObject(ctx, card, seat, where))
    .map((card) => ({ card, seat, label, labelSuffix }))))
}

// RV43S: a card exiled face down isn't shown to a player who may not look at it (406.3): as server.mjs hides it.
function hiddenObject(ctx, card, seat) {
  // Nor a permanent that is face down (708.5).
  if ((seat.battlefieldCards ?? []).includes(card)) return isFaceDownObject(card)
  if (!(seat.exileCards ?? []).some((item) => item.id === card.id)) return false
  return isHiddenInExile(ctx.seats, card, [ctx.stackObject?.controllerSeatId])
}

export function chooseObjectOptions(ctx, from) {
  if (from.listed) return from.listed.map((option) => ({ ...option }))
  if (from.binding) {
    const bound = ctx.bindings[from.binding]
    const entries = Array.isArray(bound) ? bound : bound ? [bound] : []
    return entries.flatMap((entry) => {
      if (from.in === 'sideboard') {
        const seat = ctx.seats.find((item) => item.id === entry?.seatId)
          ?? ctx.seats.find((item) => getSeatSideboardCards(item).some((card) => card.id === entry?.cardId))
        const card = seat ? getSeatSideboardCards(seat).find((item) => item.id === entry?.cardId) : null
        return card ? [{ id: card.id, name: card.name ?? 'Card', seatId: seat.id }] : []
      }
      if (from.in === 'any') {
        for (const seat of ctx.seats) {
          const allCards = [
            ...(seat.mainDeck ?? []),
            ...getSeatSideboardCards(seat),
            ...(seat.handCards ?? []),
            ...(seat.graveyardCards ?? []),
            ...(seat.exileCards ?? []),
            ...(seat.battlefieldCards ?? []),
          ]
          const card = allCards.find((item) => item?.id === entry?.cardId)
          if (card) {
            return [{ id: card.id, name: hiddenObject(ctx, card, seat) ? 'Face-down card' : card.name ?? 'Card', seatId: seat.id }]
          }
        }
        return []
      }
      const zone = from.in === undefined || from.in === 'library' ? 'mainDeck' : ZONE_FIELDS[from.in]
      // A bound card that moved to another zone is found in that zone's owner's seat.
      const seat = from.in === undefined || from.in === 'library' ? ctx.seats.find((item) => item.id === entry?.seatId)
        : ctx.seats.find((item) => (item[zone] ?? []).some((card) => card.id === entry?.cardId))
      const card = seat?.[zone]?.find((item) => item.id === entry?.cardId)
      return card ? [{ id: card.id, name: hiddenObject(ctx, card, seat) ? 'Face-down card' : card.name ?? 'Card', seatId: seat.id }] : []
    })
  }
  const entries = from.cards ? zoneCardEntries(ctx, from.cards) : collectBattlefield(ctx, from)
  return entries.map(({ card, seat }) => ({
    id: card.id,
    name: hiddenObject(ctx, card, seat) ? 'Face-down card' : typeof card.name === 'string' ? card.name.slice(0, 200) : 'Card',
    seatId: seat.id,
  }))
}

function uniqueStrings(values) {
  return Array.isArray(values) && new Set(values).size === values.length
}

// Turn a client payload ({ value } or { values }) into a typed answer, or
// return an error message. `boardContext` ({ seats, turnState }) lets
// `castOffer` with `mustCast: true` validate declines against live board legality.
export function parseAnswer(decision, choice, boardContext = null) {
  if (decision.type === 'yesNo') {
    return ['yes', 'no'].includes(choice?.value)
      ? { answer: { type: 'yesNo', value: choice.value } }
      : { error: 'Choose yes or no.' }
  }
  if (decision.type === 'chooseObjects') {
    // "decline" chooses nothing when nothing is a legal choice.
    const cardIds = Array.isArray(choice?.values)
      ? choice.values
      : Array.isArray(choice?.cardIds) ? choice.cardIds
      : decision.min === 0 && choice?.value === 'decline' ? []
        : typeof choice?.value === 'string' && choice.value.length > 0 ? [choice.value] : []
    const optionIds = new Set(decision.options.map((option) => option.id))
    if (!uniqueStrings(cardIds) || cardIds.some((id) => typeof id !== 'string' || !optionIds.has(id))
      || cardIds.length < decision.min || cardIds.length > decision.max) {
      return { error: decision.min === decision.max
        ? `Choose exactly ${decision.min} of the listed objects.`
        : `Choose ${decision.min}-${decision.max} of the listed objects.` }
    }
    const seatIds = cardIds.map((id) => decision.options.find((option) => option.id === id).seatId)
    if (decision.distinctSeats && new Set(seatIds).size !== seatIds.length) {
      return { error: 'Choose no more than one object per player.' }
    }
    if (decision.sameSeat && new Set(seatIds).size > 1) return { error: "Choose objects from one player's cards." }
    if (decision.maxTotalPower !== undefined
      && cardIds.reduce((sum, id) => sum + Math.max(0, decision.options.find((option) => option.id === id).power ?? 0), 0) > decision.maxTotalPower) {
      return { error: `Choose objects with a total power of ${decision.maxTotalPower} or less.` }
    }
    if (decision.maxTotalManaValue !== undefined
      && cardIds.reduce((sum, id) => sum + (decision.options.find((option) => option.id === id).manaValue ?? 0), 0) > decision.maxTotalManaValue) {
      return { error: `Choose objects with a total mana value of ${decision.maxTotalManaValue} or less.` }
    }
    if (decision.exactOrZero !== undefined && cardIds.length !== 0 && cardIds.length !== decision.exactOrZero) {
      return { error: `Choose either 0 or exactly ${decision.exactOrZero} of the listed objects.` }
    }
    if (decision.differentNames === true) {
      const names = cardIds.map((id) => {
        const option = decision.options.find((entry) => entry.id === id)
        return String(option?.cardName ?? option?.name ?? '').toLocaleLowerCase('en')
      })
      if (new Set(names).size !== names.length) {
        return { error: 'Choose cards with different names.' }
      }
    }
    if (decision.differentManaValues === true) {
      const mvs = cardIds.map((id) => {
        const option = decision.options.find((entry) => entry.id === id)
        return Number.isSafeInteger(option?.manaValue) ? option.manaValue : 0
      })
      if (new Set(mvs).size !== mvs.length) {
        return { error: 'Choose cards with different mana values.' }
      }
    }
    return { answer: { type: 'chooseObjects', cardIds } }
  }
  if (decision.type === 'chooseMode') {
    const raw = Array.isArray(choice?.values) ? choice.values : [choice?.value]
    const modes = raw.map((value) => Number(value))
    if (!modes.every((mode) => Number.isSafeInteger(mode) && mode >= 0 && mode < decision.options.length)
      || new Set(modes).size !== modes.length
      || modes.length < decision.min || modes.length > decision.max) {
      return { error: `Choose ${decision.min === decision.max ? decision.min : `${decision.min}-${decision.max}`} mode${decision.max === 1 ? '' : 's'}.` }
    }
    return { answer: { type: 'chooseMode', modes: [...modes].sort((a, b) => a - b) } }
  }
  if (decision.type === 'choosePlayer') {
    if (decision.optional && (choice?.value === 'none' || choice?.value === 'decline')) {
      return { answer: { type: 'choosePlayer', seatId: null } }
    }
    const seatId = Number.isSafeInteger(choice?.seatId) ? choice.seatId : Number(choice?.value)
    return decision.options.some((option) => option.seatId === seatId)
      ? { answer: { type: 'choosePlayer', seatId } }
      : { error: 'Choose one of the listed players.' }
  }
  if (decision.type === 'look') {
    return choice?.value === 'done' ? { answer: { type: 'look' } } : { error: 'Confirm when you are done looking.' }
  }
  if (decision.type === 'castOffer') {
    // A cast answers the offer through the cast action; a choice can only
    // decline. A spell that must be cast if able can only be declined when NO
    // offered option is legally castable on the current board.
    if (choice?.value !== 'decline') return { error: 'Cast one of the offered spells, or decline.' }
    if (decision.mustCast) {
      if (Array.isArray(boardContext?.seats) && boardContext?.turnState) {
        if (!canDeclineCastOffer(boardContext.seats, boardContext.turnState, decision)) {
          return { error: 'You must cast this spell.' }
        }
      } else if (typeof decision.canDeclineMustCast === 'boolean') {
        if (!decision.canDeclineMustCast) {
          return { error: 'You must cast this spell.' }
        }
      } else {
        // Fallback for synthetic unit tests calling parseAnswer without board state.
        const spellSummaryMayBeUnplayable = (spell) => {
          if (!spell) return true
          if (spell.targetKind || spell.targetGroups || (spell.pairedTargetRequirements?.length ?? 0) > 0) return true
          if (Array.isArray(spell.modes) && spell.modes.some((mode) => Boolean(mode?.targetKind || mode?.targetGroups))) return true
          if ((spell.additionalCosts?.length ?? 0) > 0 || (spell.additionalCostChoices?.length ?? 0) > 0) return true
          if (Array.isArray(spell.splitFaces) && spell.splitFaces.some((face) => spellSummaryMayBeUnplayable(face))) return true
          if (Array.isArray(spell.spellFaces) && spell.spellFaces.some((face) => Boolean(face) && spellSummaryMayBeUnplayable(face))) return true
          if (spell.modalBackFace && spellSummaryMayBeUnplayable(spell.modalBackFace)) return true
          return false
        }
        if (decision.options.some((option) =>
          option.free !== false && !spellSummaryMayBeUnplayable(option.spellCard?.rulesSpell))) {
          return { error: 'You must cast this spell.' }
        }
      }
    }
    return { answer: { type: 'castOffer', cardId: null } }
  }
  if (decision.type === 'chooseOption') {
    // A player option may also be answered as { seatId } or a numeric value.
    const value = typeof choice?.value === 'string' ? choice.value
      : Number.isSafeInteger(choice?.value) ? String(choice.value)
      : Number.isSafeInteger(choice?.seatId) ? String(choice.seatId) : undefined
    return decision.options.some((option) => option.value === value)
      ? { answer: { type: 'chooseOption', value } }
      : { error: 'Choose one of the listed options.' }
  }
  if (decision.type === 'chooseNumber') {
    const value = Number(choice?.value)
    return Number.isSafeInteger(value) && value >= decision.min && value <= decision.max
      ? { answer: { type: 'chooseNumber', value } }
      : { error: `Choose a number from ${decision.min} to ${decision.max}.` }
  }
  if (decision.type === 'orderObjects') {
    const cardIds = choice?.values
    const expected = decision.options.map((option) => option.id)
    return uniqueStrings(cardIds) && cardIds.length === expected.length
      && cardIds.every((id) => expected.includes(id))
      ? { answer: { type: 'orderObjects', cardIds: [...cardIds] } }
      : { error: 'Put every listed card in an order.' }
  }
  if (decision.type === 'distribute') {
    const distribution = choice?.distribution
    if (!distribution || typeof distribution !== 'object' || Array.isArray(distribution)) {
      return { error: `Divide ${decision.total} among the listed choices.` }
    }
    const amounts = decision.options.map((option) => ({ value: option.value, amount: Number(distribution[option.value] ?? 0) }))
    const extraKeys = Object.keys(distribution).some((key) => !decision.options.some((option) => option.value === key))
    const shared = amounts.reduce((total, { amount }) => total + amount, 0)
    if (extraKeys || amounts.some(({ amount }) => !Number.isSafeInteger(amount) || amount < decision.minEach)
      || (decision.upTo === true ? shared > decision.total : shared !== decision.total)) {
      return { error: `Divide ${decision.upTo === true ? 'up to' : 'exactly'} ${decision.total}, giving each choice at least ${decision.minEach}.` }
    }
    return { answer: { type: 'distribute', amounts } }
  }
  // `canPay` is only a hint from when the decision opened: the player may add
  // mana before answering. Whether "pay" is affordable is checked against
  // the current mana by answerEffectDecision.
  if (decision.type === 'chooseName') {
    const value = typeof choice?.value === 'string' ? choice.value.trim().replace(/\s+/g, ' ') : ''
    if (decision.nameKind === 'creatureType') {
      const excluded = (decision.excludeCreatureTypes ?? []).map((type) => type.toLocaleLowerCase('en'))
      if (value && excluded.includes(value.toLocaleLowerCase('en'))) return { error: `Choose a creature type other than ${decision.excludeCreatureTypes.join(' or ')}.` }
      return value && normalizeCreatureType(value)
        ? { answer: { type: 'chooseName', value } }
        : { error: 'Choose a valid creature type.' }
    }
    if (decision.nameKind === 'planeswalkerType') {
      const match = [...PLANESWALKER_SUBTYPES].find((type) => type.toLocaleLowerCase('en') === value.toLocaleLowerCase('en'))
      return match ? { answer: { type: 'chooseName', value: match } } : { error: 'Choose a valid planeswalker type.' }
    }
    return value.length > 0 && value.length <= 120
      ? { answer: { type: 'chooseName', value } }
      : { error: 'Choose a card name.' }
  }
  if (decision.type === 'payCost') {
    if (choice?.value === 'decline') return { answer: { type: 'payCost', value: 'decline' } }
    if (choice?.value === 'pay') return { answer: { type: 'payCost', value: 'pay' } }
    if ((decision.ways ?? []).some((way) => way.value === choice?.value)) {
      return { answer: { type: 'payCost', value: choice.value } }
    }
    return { error: 'Choose whether to pay.' }
  }
  return { error: 'Unsupported decision.' }
}
