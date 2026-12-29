// Interpreter handlers for the decision steps beyond yes/no, objects, and
// modes: choosePlayer, chooseOption, chooseName, chooseNumber, orderObjects,
// distribute, and payCost.
//
// Each handler either binds a result and advances (`{ advance: true }`),
// pushes a branch (`{ branch: program }`), or asks for a decision
// (`{ decision }`). A submitted answer is checked again against the current
// state before it is used.

import { normalizeSpell, facesWithin } from './card-definition.mjs'
import { notedOnSource } from './counter-helpers.mjs'
import { ventureProhibited } from './player-and-venture-rules.mjs'
import { createHash } from 'node:crypto'
import { getManaPayment, spendManaPayment } from '../rules-mana.mjs'
import { manaPaymentWays, noteLibrarySearched, zoneCardEntries } from './decisions.mjs'
import { evaluateQuantity } from './quantities.mjs'
import { cardTypesOfObject, matchesObject } from './filters.mjs'
import { resolveObjects, resolvePlayer, resolvePlayers } from './refs.mjs'
import { manaCostOfObjects } from './activation-cost-helpers.mjs'
import { getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { getRoomDoorFaces, getUnlockedRoomDoors, isRoomCard } from '../faces/room-rules.mjs'
import { isLegalTarget } from '../rules-targeting.mjs'
import { noteTargetExits } from './target-groups.mjs'
import { cardHasRule, doesBattlefieldProhibitLifePaymentForCosts, getCardKeywordAbilitySummary, getCardSpellDefinition } from '../card-rules.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import { getExtraVoteCount, getVoteChooserSeatId } from './domains/combat-statics.mjs'
import { isFaceDownInExile } from './exile-and-escape-helpers.mjs'
import { STANDARD_DUNGEONS, createStandardDungeonCard, createUndercityDungeonCard, planDungeonVenture } from '../../shared/dungeon-rooms.ts'
import { getSeatSideboardCards } from './sideboard.mjs'
import { randomInt } from './random.mjs'
import { payableLife } from './spell-cast-helpers.mjs'

const COLOR_OPTIONS = [
  { value: 'W', label: 'White' },
  { value: 'U', label: 'Blue' },
  { value: 'B', label: 'Black' },
  { value: 'R', label: 'Red' },
  { value: 'G', label: 'Green' },
]

// The Decline option of a card choice; it binds null.
const DECLINE = 'decline'
const ZONES = ['battlefieldCards', 'handCards', 'graveyardCards', 'exileCards', 'mainDeck']
// Options for a chooseOption over the kinds of counters on an object.
function counterTypeOptions(ctx, objects) {
  const [entry] = resolveObjects(ctx, objects)
  return entry ? getPermanentCounterTypes(entry.card).filter((type) => typeof type === 'string' && type.length > 0)
    .slice(0, 26).map((type) => ({ value: type.slice(0, 80), label: type.slice(0, 600) })) : []
}

// A Decline option after the options, when there are options.
function withDecline(options, decline) {
  return decline && options.length > 0 ? [...options, { value: DECLINE, label: decline }] : options
}

function findSourcePermanent(ctx) {
  return ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === ctx.stackObject.sourceCardId)
}

// Options for a chooseOption over the doors of a Room.
function roomDoorOptions(ctx, objects) {
  const [entry] = resolveObjects(ctx, objects)
  if (!entry || !isRoomCard(entry.card)) return []
  const unlocked = new Set(getUnlockedRoomDoors(entry.card))
  return getRoomDoorFaces(entry.card).map((face, doorIndex) => ({ value: String(doorIndex),
    label: `${unlocked.has(doorIndex) ? 'Lock' : 'Unlock'} ${String(face.name ?? 'door').slice(0, 200)}` }))
}

// Options for redirecting an attacking creature: another player, or a
// planeswalker or battle it could attack instead, and Decline.
function attackRedirectOptions(ctx, objects, playersOnly = false) {
  const { seats, turnState } = ctx
  const [attacker] = resolveObjects(ctx, objects)
  const attack = attacker ? turnState.attackers?.find((item) => item.cardId === attacker.card.id) : undefined
  if (!attacker || !attack) return []
  const players = seats.filter((seat) => !seat.isEliminated && seat.id !== attacker.seat.id
    && (attack.defenderCardId || seat.id !== attack.defenderSeatId))
  const permanents = playersOnly ? [] : seats.flatMap((seat) => seat.isEliminated || seat.id === attacker.seat.id ? []
    : (seat.battlefieldCards ?? []).filter((card) => {
      if (card.id === attack.defenderCardId || typeof card.id !== 'string' || card.id.length > 80) return false
      if (/\bPlaneswalker\b/i.test(card.type_line ?? '')) return true
      return /\bBattle\b/i.test(card.type_line ?? '') && Number.isSafeInteger(card.battleProtectorSeatId)
        && card.battleProtectorSeatId !== attacker.seat.id
        && seats.some((protector) => protector.id === card.battleProtectorSeatId && !protector.isEliminated)
    }))
  if (players.length === 0 && permanents.length === 0) return []
  return [
    ...players.map((seat) => ({ value: `seat:${seat.id}`, label: `Attack ${seat.playerName?.trim() || seat.name?.trim() || `Player ${seat.id}`}` })),
    ...permanents.slice(0, 280).map((card) => ({ value: card.id,
      label: `Attack ${typeof card.name === 'string' ? card.name.slice(0, 2000) : 'a permanent'}` })),
    { value: 'decline', label: 'Decline' }]
}

// The damage sources all players can see (Dark Sphere): permanents, other
// spells and abilities on the stack, face-up graveyard and exile cards. With
// `where` (CH1), only the sources matching it ("a red source of your choice").
function damageSourceOptions(ctx, where) {
  const sources = new Map()
  const add = (card, seatId) => {
    if (typeof card?.id !== 'string' || card.id.length > 64 || sources.has(card.id)) return
    const seat = ctx.seats.find((entry) => entry.id === seatId)
    if (where && (!seat || !matchesObject(ctx, card, seat, where))) return
    sources.set(card.id, { value: card.id, label: `${typeof card.name === 'string' ? card.name.slice(0, 2000) : 'Card'} (seat ${seatId})` })
  }
  for (const seat of ctx.seats) for (const card of seat.battlefieldCards ?? []) add(card, seat.id)
  for (const item of ctx.turnState.stack ?? []) {
    if (item.id !== ctx.stackObject.id) add(item.cardSnapshot, item.controllerSeatId)
  }
  for (const seat of ctx.seats) {
    for (const card of [...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])]) {
      if (!isFaceDownInExile(card)) add(card, seat.id)
    }
  }
  return [...sources.values()].slice(0, 300)
}

// Decline, then each number from 1 to the maximum (at most 100).
function numberOptions(ctx, from) {
  const max = Math.min(100, evaluateQuantity(ctx, from.max))
  return [{ value: DECLINE, label: from.decline },
    ...Array.from({ length: Math.max(0, max) }, (_, index) => ({ value: String(index + 1),
      label: from.label.split('{n}').join(String(index + 1)) }))]
}

// Up to two of the player's cards with total mana value at most the limit:
// each card alone, then each pair, then none.
function cardPairOptions(ctx, from) {
  const max = evaluateQuantity(ctx, from.totalManaValueAtMost)
  const manaValue = (card) => (Number.isSafeInteger(card.cmc) ? card.cmc : 0)
  const name = (card) => String(card.name ?? 'Card').slice(0, 600)
  const cards = zoneCardEntries(ctx, from).map(({ card }) => card)
    .filter((card) => typeof card.id === 'string' && manaValue(card) <= max)
  const options = cards.map((card) => ({ value: card.id, label: `${from.label} ${name(card)}` }))
  cards.forEach((first, index) => cards.slice(index + 1).forEach((second) => {
    if (manaValue(first) + manaValue(second) <= max) {
      options.push({ value: `${first.id},${second.id}`, label: `${from.label} ${name(first)} and ${name(second)}` })
    }
  }))
  if (options.length === 0) return []
  return [...options.filter((option) => option.value.length <= 80), { value: 'none', label: from.none }]
}

// Options for a chooseOption over the player's cards in some zones.
function cardOptions(ctx, from) {
  const options = zoneCardEntries(ctx, from).map(({ card, label, labelSuffix }) => ({ value: String(card.id).slice(0, 80),
    label: `${label ? `${label} ` : ''}${typeof card.name === 'string' ? card.name.slice(0, 2000) : 'Card'}${labelSuffix ? ` ${labelSuffix}` : ''}` }))
  if (options.length === 0 && !from.first) return options
  return [...(from.first ?? []), ...options, ...(from.decline ? [{ value: DECLINE, label: from.decline }] : [])]
}

function seatName(seat) {
  return typeof seat.playerName === 'string' && seat.playerName ? seat.playerName.slice(0, 120) : `Player ${seat.id}`
}

function cardName(ctx, cardId) {
  for (const seat of ctx.seats) {
    for (const zone of ZONES) {
      const card = (seat[zone] ?? []).find((entry) => entry.id === cardId)
      if (card) return typeof card.name === 'string' ? card.name.slice(0, 2000) : 'Card'
    }
  }
  return 'Card'
}

function entries(ctx, name) {
  const value = ctx.bindings[name]
  if (Array.isArray(value)) return value
  return value === undefined || value === null ? [] : [value]
}

// A stable key for a binding entry: 'card:<id>' or 'seat:<id>'.
function entryKey(entry) {
  if (typeof entry?.cardId === 'string') return `card:${entry.cardId}`
  if (Number.isSafeInteger(entry?.seatId)) return `seat:${entry.seatId}`
  return null
}

// RV45: an option about the cards of a binding ("the first pile") names them.
// RV46R: for hidden cards only their number (`countFrom`).
function withCardNames(ctx, { cardsFrom, countFrom, ...option }) {
  if (countFrom !== undefined) {
    const count = entries(ctx, countFrom).length
    return { ...option, label: `${option.label}: ${count === 0 ? 'no cards' : count === 1 ? '1 card' : `${count} cards`}`.slice(0, 2000) }
  }
  if (cardsFrom === undefined) return option
  const names = entries(ctx, cardsFrom).map((entry) => entryLabel(ctx, entry))
  return { ...option, label: `${option.label}: ${names.length > 0 ? names.join(', ') : 'no cards'}`.slice(0, 2000) }
}

function entryLabel(ctx, entry) {
  if (typeof entry.cardId === 'string') return cardName(ctx, entry.cardId)
  const seat = ctx.seats.find((candidate) => candidate.id === entry.seatId)
  return seat ? seatName(seat) : `Player ${entry.seatId}`
}

// Legal targets for a chooseTarget template: battlefield permanents, or
// graveyard cards when the template names the graveyard zone.
function targetOptions(ctx, template) {
  const zone = template?.zone === 'graveyard' ? 'graveyardCards' : 'battlefieldCards'
  const cardOpts = ctx.seats.filter((seat) => !seat.isEliminated).flatMap((seat) => (seat[zone] ?? [])
    .filter((card) => typeof card.id === 'string' && card.id.length <= 64
      && !(template?.excludeSourceCard === true && card.id === ctx.stackObject.sourceCardId)
      && isLegalTarget(ctx.seats, ctx.turnState, { ...template, cardId: card.id }, ctx.stackObject.controllerSeatId,
        ctx.stackObject.cardSnapshot))
    .map((card) => ({ value: card.id, label: typeof card.name === 'string' ? card.name.slice(0, 2000) : 'Card', seatId: seat.id })))
  const playerOpts = template?.requireAnyDamageTarget === true
    ? ctx.seats.filter((seat) => !seat.isEliminated
      && isLegalTarget(ctx.seats, ctx.turnState, { seatId: seat.id, requirePlayer: true }, ctx.stackObject.controllerSeatId,
        ctx.stackObject.cardSnapshot))
      .map((seat) => ({ value: String(seat.id), label: seatName(seat), seatId: seat.id, isPlayer: true }))
    : []
  return [...playerOpts, ...cardOpts].slice(0, 300)
}

function recordTarget(ctx, step, option) {
  if (option.isPlayer === true) {
    ctx.bindings[step.bind] = { seatId: option.seatId }
    const target = { ...step.target, seatId: option.seatId }
    ctx.stackObject.targets = step.addTarget ? [...(ctx.stackObject.targets ?? []), target] : [target]
    noteTargetExits(ctx.seats, ctx.stackObject)
    return
  }
  ctx.bindings[step.bind] = { cardId: option.value, seatId: option.seatId }
  const target = { ...step.target, cardId: option.value }
  ctx.stackObject.targets = step.addTarget ? [...(ctx.stackObject.targets ?? []), target] : [target]
  noteTargetExits(ctx.seats, ctx.stackObject)
}

const OFFER_ZONE_FIELDS = { hand: 'handCards', graveyard: 'graveyardCards', exile: 'exileCards', library: 'mainDeck' }
function commandZoneCards(seat) {
  return [seat?.commanderCard, seat?.partnerCommanderCard].filter(Boolean)
}

// Cast-offer options for the cards bound to step.cardsFrom (in exile, a
// hand, a graveyard or a library). `cast` flags: free, exileOnResolve,
// haste, bottomOfLibraryOnResolve, copy, and excludeNoManaCost (skip cards
// without a mana cost).
function boundCastOptions(ctx, step) {
  const bound = ctx.bindings[step.cardsFrom]
  const entries = Array.isArray(bound) ? bound : bound ? [bound] : []
  const how = step.cast && typeof step.cast === 'object' ? step.cast : {}
  return entries.flatMap((entry) => {
    // An entry without a seat (a target card id, PL1): the seat whose zones hold it.
    const seat = ctx.seats.find((item) => item.id === entry?.seatId)
      ?? (entry?.seatId === undefined ? ctx.seats.find((item) =>
        Object.values(OFFER_ZONE_FIELDS).some((field) => (item[field] ?? []).some((card) => card.id === entry?.cardId))
        || getSeatSideboardCards(item).some((card) => card.id === entry?.cardId)
        || commandZoneCards(item).some((card) => card.id === entry?.cardId)) : undefined)
    // The bound card in exile, hand, library, sideboard, command zone, or graveyard.
    const zone = (seat?.exileCards ?? []).some((item) => item.id === entry?.cardId) ? 'exile'
      : (seat?.handCards ?? []).some((item) => item.id === entry?.cardId) ? 'hand'
      : (seat?.mainDeck ?? []).some((item) => item.id === entry?.cardId) ? 'library'
      : getSeatSideboardCards(seat).some((item) => item.id === entry?.cardId) ? 'sideboard'
      : commandZoneCards(seat).some((item) => item.id === entry?.cardId) ? 'command' : 'graveyard'
    const card = (zone === 'command' ? commandZoneCards(seat)
      : zone === 'sideboard' ? getSeatSideboardCards(seat)
        : (seat?.[OFFER_ZONE_FIELDS[zone]] ?? []))
      .find((item) => item.id === entry?.cardId)
    const definition = card && getCardSpellDefinition(card)
    if (!definition || (how.excludeNoManaCost === true && normalizeSpell(definition).cost.noMana === true)) return []
    // B24: "cast a spell with suspend from your hand ... pay its suspend cost rather than its mana cost" ("Suspend X": X is chosen as the spell is cast).
    const suspendCost = how.suspendCost === true ? getCardKeywordAbilitySummary(card, ctx.seats)?.suspend : null
    if (how.suspendCost === true && (!suspendCost || !suspendCost.manaCost)) return []
    // RV45: "a sorcery spell with mana value 3 or less": one of the faces must be both; the cast checks the face chosen.
    // RV45S: also "with mana value 1 or 2" (`minManaValue`).
    const faceLimits = {
      ...(Array.isArray(how.types) ? { castTypes: how.types } : {}),
      ...Object.fromEntries([['minManaValue', 'castMinManaValue'], ['maxManaValue', 'castMaxManaValue']].filter(([key]) => how[key] !== undefined)
        .map(([key, field]) => [field, Math.max(0, Math.min(99, evaluateQuantity(ctx, how[key])))])),
    }
    if (Object.keys(faceLimits).length > 0 && facesWithin(card, faceLimits).length === 0) return []
    const name = typeof card.name === 'string' ? card.name.slice(0, 200) : 'Card'
    if (how.copy === true) {
      // A copy of the card, cast by the resolving object's controller.
      // Permanent card copies are allowed when `allowPermanent: true` (CR 707.12: resolves as a token).
      if (normalizeSpell(definition).permanent.type && how.allowPermanent !== true) return []
      const id = createHash('sha256').update(`${ctx.stackObject.id}:${card.id}`).digest('hex').slice(0, 32)
      const controllerSeatId = ctx.stackObject.controllerSeatId
      return [{ id, name, seatId: controllerSeatId, copy: true,
        spellCard: { ...structuredClone(card), id, ownerSeatId: controllerSeatId, rulesSpell: definition },
        ...(how.free === true ? { free: true } : {}),
        ...(how.manaCost && typeof how.manaCost === 'object' ? { manaCost: how.manaCost } : {}),
        // A11P: "That copy costs {2} less to cast": off the generic part of the total cost (601.2f), {X} and additional costs included.
        ...(Number.isSafeInteger(how.genericReduction) && how.genericReduction > 0 ? { genericReduction: how.genericReduction } : {}) }]
    }
    return [{ id: card.id, name, seatId: seat.id,
      // `variableManaCost`: the cast dialog asks for the X of Suspend X.
      zone, spellCard: { ...structuredClone(card), rulesSpell: suspendCost?.amountX === true ? { ...definition, variableManaCost: true } : definition },
      // RV42: "a spell that shares a card type with it": the face cast must (Counterlash).
      ...(typeof how.sharesCardTypeWith === 'string' ? { castTypes: cardTypesOfObject(ctx, how.sharesCardTypeWith) } : {}),
      ...(how.free === true ? { free: true } : {}),
      // RV44S: "you may cast an artifact spell": of the faces the card may be cast with, only one of these types.
      ...faceLimits,
      ...(suspendCost ? { manaCost: { ...suspendCost.manaCost }, ...(suspendCost.amountX === true ? { manaCostX: true } : {}) } : {}),
      ...(how.manaCost && typeof how.manaCost === 'object' ? { manaCost: structuredClone(how.manaCost) } : {}),
      ...(how.payEnergyForManaValue === true ? { free: true, manaValueCost: 'energy', ...(Number.isSafeInteger(card.cmc) && card.cmc > 0 ? { energyCost: Math.min(99, card.cmc) } : {}) } : {}),
      ...(how.payLifeForManaValue === true ? { free: true, manaValueCost: 'life', ...(Number.isSafeInteger(card.cmc) && card.cmc > 0 ? { lifeCost: Math.min(99, card.cmc) } : {}) } : {}),
      ...(how.additionalManaCost && typeof how.additionalManaCost === 'object' ? { additionalManaCost: structuredClone(how.additionalManaCost) } : {}),
      ...(how.exileOnResolve === true ? { exileOnResolve: true } : {}),
      ...(how.anyTypeMana === true ? { anyTypeMana: true } : {}),
      ...(how.anyColorMana === true ? { anyColorMana: true } : {}),
      ...(Array.isArray(how.costParts) ? { costParts: structuredClone(how.costParts) } : {}),
      ...(how.haste === true ? { haste: true } : {}),
      ...(how.bottomOfLibraryOnResolve === true ? { bottomOfLibraryOnResolve: true } : {}),
      ...(how.transformed === true ? { transformed: true } : {}),
      ...(Number.isSafeInteger(how.genericReduction) && how.genericReduction > 0 ? { genericReduction: how.genericReduction } : {}) }]
  }).slice(0, 30)
}

// Whether an offered card is still in the zone the offer lists.
function cardIsInZone(ctx, option) {
  const seat = ctx.seats.find((item) => item.id === option.seatId)
  if (option.zone === 'command') return commandZoneCards(seat).some((card) => card.id === option.id)
  if (option.zone === 'sideboard') return getSeatSideboardCards(seat).some((card) => card.id === option.id)
  return (seat?.[OFFER_ZONE_FIELDS[option.zone]] ?? []).some((card) => card.id === option.id)
}

// The players who vote, starting with the resolving object's controller and
// going in seat order.
function votersInOrder(ctx) {
  const anyClaimed = ctx.seats.some((seat) => Boolean(seat?.resumeToken))
  const voters = ctx.seats
    .filter((seat) => !seat.isEliminated && (!anyClaimed || Boolean(seat.resumeToken)))
    .sort((first, second) => first.id - second.id)
  if (ctx.turnState?.turnOrderReversed === true) voters.reverse()
  const start = voters.findIndex((seat) => seat.id === ctx.stackObject.controllerSeatId)
  return start > 0 ? [...voters.slice(start), ...voters.slice(0, start)] : voters
}

// A mana cost paid `times` times (at least 0, at most 99 of each mana).
function scaleManaCost(mana, times) {
  const factor = Number.isSafeInteger(times) && times > 0 ? times : 0
  const scaled = {}
  for (const [key, value] of Object.entries(mana)) {
    if (key === 'hybrid') {
      const symbols = Array.from({ length: Math.min(5, value.length * factor) }, (_, index) => value[index % value.length])
      if (symbols.length > 0) scaled.hybrid = symbols
    } else if (Number.isSafeInteger(value)) {
      scaled[key] = Math.min(99, value * factor)
    }
  }
  return scaled
}

export const DECISION_STEP_HANDLERS = {
  vote(ctx, step, answer) {
    const voters = votersInOrder(ctx)
    // P6.4D: Ballot Broker / The Valeyard / Tivit ("While voting, you may vote an additional time")
    // & Illusion of Choice ("You choose how each player votes this turn").
    const slots = []
    for (const voter of voters) {
      slots.push({ voterSeatId: voter.id, optional: false })
      const extra = getExtraVoteCount(ctx.seats, ctx.turnState, voter.id, cardHasRule, hasLostAllAbilities)
      for (let i = 0; i < extra; i += 1) slots.push({ voterSeatId: voter.id, optional: true })
    }
    const existing = ctx.bindings[step.bind]
    const votes = Array.isArray(existing?.votes) ? [...existing.votes] : []
    let slotIndex = Number.isSafeInteger(existing?.slotIndex) ? existing.slotIndex : votes.length
    if (answer && slots[slotIndex]) {
      if (answer.value !== '__decline__') {
        votes.push({ seatId: slots[slotIndex].voterSeatId, choice: answer.value })
      }
      slotIndex += 1
    }
    ctx.bindings[step.bind] = { votes, slotIndex }
    const next = slots[slotIndex]
    if (!next) return { advance: true }
    const chooserSeatId = getVoteChooserSeatId(ctx.turnState, next.voterSeatId)
    const options = [
      ...step.choices.map((choice) => ({ ...choice })),
      ...(next.optional ? [{ value: '__decline__', label: 'Decline additional vote' }] : []),
    ]
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId,
        prompt: next.optional ? `${step.prompt} (Additional vote)` : step.prompt,
        options,
      },
    }
  },

  look(ctx, step, answer) {
    if (answer) return { advance: true }
    const chooser = resolvePlayer(ctx, step.chooser)
    const cards = zoneCardEntries(ctx, step.cards).slice(0, 500).map(({ card, seat }) => ({
      id: typeof card.id === 'string' ? card.id.slice(0, 64) : '',
      name: typeof card.name === 'string' ? card.name.slice(0, 2000) : 'Card', seatId: seat.id }))
    if (!chooser || cards.length === 0) return { advance: true }
    return { decision: { type: 'look', chooserSeatId: chooser.id, prompt: step.prompt, cards } }
  },

  offerCast(ctx, rawStep, answer) {
    const step = rawStep.cardsFrom === undefined ? rawStep : { ...rawStep, options: boundCastOptions(ctx, rawStep) }
    const cast = Array.isArray(ctx.bindings[step.bind]) ? ctx.bindings[step.bind] : []
    if (answer) {
      if (answer.cardId === null) {
        ctx.bindings[step.bind] = cast
        return { advance: true }
      }
      // A bound card that was just cast has left its zone, so it is no longer
      // among the recomputed options; it is still the card that was cast.
      const boundEntries = rawStep.cardsFrom === undefined ? [] : [ctx.bindings[rawStep.cardsFrom]].flat().filter(Boolean)
      const boundEntry = boundEntries.find((entry) => entry?.cardId === answer.cardId)
      const option = step.options.find((item) => item.id === answer.cardId)
        ?? (boundEntry ? { id: boundEntry.cardId, seatId: boundEntry.seatId, manaValue: boundEntry.manaValue } : undefined)
      const castMv = option && Number.isSafeInteger(option.spellCard?.cmc)
        ? option.spellCard.cmc
        : (Number.isSafeInteger(option?.manaValue) ? option.manaValue : 0)
      ctx.bindings[step.bind] = [...cast, ...(option ? [{ cardId: option.id, seatId: option.seatId, manaValue: castMv }] : [])]
      if (!step.repeat) return { advance: true }
    }
    if (step.options.length === 0) return { advance: true }
    const castIds = new Set((ctx.bindings[step.bind] ?? []).map((entry) => entry.cardId))
    if (step.maxCount !== undefined && castIds.size >= step.maxCount) return { advance: true }
    const manaValue = (option) => (Number.isSafeInteger(option.spellCard?.cmc) ? option.spellCard.cmc : 0)
    const budget = step.maxTotalManaValue === undefined ? undefined : evaluateQuantity(ctx, step.maxTotalManaValue)
    const spent = (ctx.bindings[step.bind] ?? []).reduce((total, entry) => {
      if (Number.isSafeInteger(entry.manaValue)) return total + entry.manaValue
      const match = step.options.find((option) => option.id === entry.cardId)
      return total + (match ? manaValue(match) : 0)
    }, 0)
    const within = (option) => (budget === undefined ? {} : { castMaxManaValue: Math.max(0, Math.min(option.castMaxManaValue ?? 99, budget - spent)) })
    const options = step.options.filter((option) => !castIds.has(option.id)
      && (option.copy === true || cardIsInZone(ctx, option))
      // RV45S (709.3b, 715.3b): the mana value of the face that is cast counts; the cast checks the face chosen.
      && (budget === undefined || budget >= spent && facesWithin(option.spellCard, { ...option, ...within(option) }).length > 0))
    const chooser = resolvePlayer(ctx, step.chooser)
    if (!chooser || options.length === 0) {
      ctx.bindings[step.bind] = ctx.bindings[step.bind] ?? []
      return { advance: true }
    }
    ctx.bindings[step.bind] = ctx.bindings[step.bind] ?? []
    const prompt = step.number === undefined ? step.prompt
      : step.prompt.split('{n}').join(String(evaluateQuantity(ctx, step.number)))
    return { decision: { type: 'castOffer', chooserSeatId: chooser.id, prompt, sourceZone: 'effect',
      ...(step.mustCast ? { mustCast: true } : {}),
      options: options.map((option) => ({ ...structuredClone(option), ...within(option) })) } }
  },

  venture(ctx, step, answer) {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    if (!controller) return { error: 'The player venturing into the Dungeon is no longer in the game.' }
    // A13: "can't venture into the dungeon more than once each turn" (the venture does nothing).
    if (ventureProhibited(ctx.seats, ctx.turnState, controller.id)) return { advance: true }
    let dungeonCardId = step.dungeonCardId
    if (step.undercity === true && dungeonCardId === undefined) {
      const undercity = controller.battlefieldCards.find((card) => card.isSystemDungeon === true && card.name === 'Undercity')
      if (!undercity) {
        const created = createUndercityDungeonCard(controller.id)
        controller.battlefieldCards.push(created)
        controller.battlefieldCount = controller.battlefieldCards.length
        dungeonCardId = created.id
      }
    }
    const plan = planDungeonVenture(controller, { dungeonCardId, roomIndex: step.roomIndex })
    if (plan.error) {
      // CR 701.49a: if the player owns no dungeon in the command zone/battlefield yet,
      // let them choose one of the three standard Dungeons from outside the game.
      if (step.undercity !== true && dungeonCardId === undefined
        && plan.error === 'Add a Dungeon to your battlefield before venturing into it.') {
        const standardOptions = STANDARD_DUNGEONS.map((name) => ({ value: `new:${name}`, label: name }))
        const chosenNew = answer && standardOptions.find((option) => option.value === answer.value)
        if (!chosenNew) {
          return {
            decision: {
              type: 'chooseOption',
              chooserSeatId: controller.id,
              options: standardOptions,
              prompt: 'Choose a Dungeon to venture into.',
            },
          }
        }
        const created = createStandardDungeonCard(controller.id, chosenNew.label)
        controller.battlefieldCards.push(created)
        controller.battlefieldCount = controller.battlefieldCards.length
        return { advance: true, branch: [{ do: 'venture', dungeonCardId: created.id, roomIndex: 0 }] }
      }
      return { error: plan.error }
    }
    const ventured = (data) => ({ advance: true, branch: [{ op: 'mark', mark: 'dungeonVentured', data }] })
    const asks = plan.choiceMode === 'room' || plan.choiceMode === 'dungeon' && step.dungeonCardId === undefined
    if (!asks) {
      return ventured({ dungeonCardId: plan.dungeon?.id ?? plan.completeDungeon?.id,
        ...(plan.dungeon ? { roomIndex: plan.roomIndex } : {}) })
    }
    const options = (plan.candidateCards ?? []).slice(0, 100)
      .map((card) => ({ value: String(card.id), label: String(card.name ?? 'Dungeon').slice(0, 200) }))
    const chosen = options.length === 1 ? options[0] : answer && options.find((option) => option.value === answer.value)
    if (!chosen) {
      return { decision: { type: 'chooseOption', chooserSeatId: controller.id, options,
        prompt: plan.choiceMode === 'room' ? 'Choose the next room in your current Dungeon.' : 'Choose a Dungeon to venture into.' } }
    }
    if (plan.choiceMode === 'room') return ventured({ dungeonCardId: plan.dungeonCardId, roomIndex: Number(chosen.value) })
    // A dungeon was chosen: venture into it (from its first room when it is
    // new or completed).
    const dungeon = controller.battlefieldCards.find((card) => card.id === chosen.value)
    const starts = dungeon?.dungeonCompleted === true || !Number.isSafeInteger(dungeon?.dungeonRoom)
    return { advance: true, branch: [{ do: 'venture', dungeonCardId: chosen.value, ...(starts ? { roomIndex: 0 } : {}) }] }
  },

  chooseTarget(ctx, step, answer) {
    const chooser = resolvePlayer(ctx, step.chooser)
    const options = targetOptions(ctx, step.target)
    // A target that is no longer legal is not chosen: the choice is asked again.
    const chosen = answer ? options.find((option) => option.value === answer.value) : null
    if (chosen) {
      recordTarget(ctx, step, chosen)
      return { advance: true }
    }
    if (!chooser) return { error: 'Nobody can choose a target for this effect.' }
    if (options.length === 0) {
      ctx.bindings[step.bind] = null
      return { advance: true }
    }
    if (options.length === 1) {
      recordTarget(ctx, step, options[0])
      return { advance: true }
    }
    return { decision: { type: 'chooseOption', chooserSeatId: chooser.id, prompt: step.prompt,
      options: options.map(({ value, label }) => ({ value, label })) } }
  },

  chooseName(ctx, step, answer) {
    if (answer) {
      const previous = ctx.bindings[step.bind]
      ctx.bindings[step.bind] = step.append
        ? [...(Array.isArray(previous) ? previous : []), { value: answer.value, seatId: resolvePlayer(ctx, step.chooser)?.id }]
        : { value: answer.value }
      return { advance: true }
    }
    const chooser = resolvePlayer(ctx, step.chooser)
    if (!chooser) return { error: 'Nobody can make this choice.' }
    let suggestions = step.suggestions ?? []
    if (step.suggestionsFromHandOf !== undefined) {
      const holder = resolvePlayer(ctx, step.suggestionsFromHandOf)
      if (!holder) return { error: 'Choose an opponent before looking at their hand.' }
      suggestions = [...new Set([...suggestions, ...(holder.handCards ?? []).map((card) => card.name)
        .filter((name) => typeof name === 'string' && name.length <= 120)])].slice(0, 200)
    }
    const excluded = [...(step.excludeCreatureTypes ?? []), ...(step.excludeNotedOnSource === true ? notedOnSource(findSourcePermanent(ctx)) : [])]
    return { decision: { type: 'chooseName', chooserSeatId: chooser.id, prompt: step.prompt,
      nameKind: step.nameKind, excludeLandNames: step.excludeLandNames === true, suggestions,
      ...(step.cardNameFilter ? { cardNameFilter: step.cardNameFilter } : {}),
      ...(excluded.length ? { excludeCreatureTypes: excluded.slice(0, 10) } : {}) } }
  },

  choosePlayer(ctx, step, answer) {
    const chooser = resolvePlayer(ctx, step.chooser)
    const options = resolvePlayers(ctx, step.from).map((seat) => ({ seatId: seat.id, name: seatName(seat) }))
    if (answer) {
      const legal = options.some((option) => option.seatId === answer.seatId)
      ctx.bindings[step.bind] = legal ? { seatId: answer.seatId } : null
      return { advance: true }
    }
    if (!chooser || options.length === 0) {
      ctx.bindings[step.bind] = null
      return { advance: true }
    }
    if (options.length === 1 && !step.optional) {
      ctx.bindings[step.bind] = { seatId: options[0].seatId }
      return { advance: true }
    }
    if (step.random === true) {
      ctx.bindings[step.bind] = { seatId: options[randomInt(options.length)].seatId }
      return { advance: true }
    }
    return { decision: { type: 'choosePlayer', chooserSeatId: chooser.id, prompt: step.prompt,
      optional: step.optional === true, options } }
  },

  chooseOption(ctx, step, answer) {
    const chooser = resolvePlayer(ctx, step.chooser)
    const source = step.from.excludeRecordedOnSource !== undefined || step.from.excludeModesChosenThisTurn
      ? findSourcePermanent(ctx) : null
    const recorded = step.from.excludeRecordedOnSource !== undefined ? source?.[step.from.excludeRecordedOnSource] ?? []
      : step.from.excludeModesChosenThisTurn && source?.uniqueModesTurnNumber === ctx.turnState.turnNumber
        ? source.uniqueModesChosenThisTurn ?? [] : []
    const options = step.from === 'color' ? COLOR_OPTIONS
      : step.from.values?.filter((option) => !(Array.isArray(recorded) && recorded.includes(option.value))).map((option) => withCardNames(ctx, option))
      ?? (step.from.counterTypesOn ? withDecline(counterTypeOptions(ctx, step.from.counterTypesOn), step.from.decline)
        : step.from.roomDoorsOf ? roomDoorOptions(ctx, step.from.roomDoorsOf)
          : step.from.attackRedirectsFor ? attackRedirectOptions(ctx, step.from.attackRedirectsFor, step.from.playersOnly === true)
            : step.from.damageSources ? damageSourceOptions(ctx, step.from.where)
              : step.from.numbers ? numberOptions(ctx, step.from.numbers)
              : step.from.cardPairs ? cardPairOptions(ctx, step.from.cardPairs)
                : cardOptions(ctx, step.from.cards))
    // A card that is no longer among the options (it changed zones or no
    // longer qualifies) is not chosen: the choice is asked again.
    const stale = answer && step.from.cards && answer.value !== DECLINE
      && !options.some((option) => option.value === answer.value)
    if (answer && !stale && step.from.numbers) {
      const chosen = options.some((option) => option.value === answer.value) && answer.value !== DECLINE
      ctx.bindings[step.bind] = chosen ? { value: Number(answer.value) } : null
      return { advance: true }
    }
    if (answer && !stale) {
      noteLibrarySearched(ctx, step.from.cards, chooser)
      ctx.bindings[step.bind] = options.some((option) => option.value === answer.value)
        && !((step.from.cards?.decline || step.from.decline) && answer.value === DECLINE)
        ? { value: answer.value } : null
      return { advance: true }
    }
    // PM1: nobody to choose (the player left the game, or an event player
    // isn't bound): nothing is chosen, as with `may` and chooseObjects.
    if (!chooser || options.length === 0) {
      noteLibrarySearched(ctx, step.from.cards, chooser)
      ctx.bindings[step.bind] = null
      return { advance: true }
    }
    if (options.length === 1 && !step.alwaysAsk) {
      noteLibrarySearched(ctx, step.from.cards, chooser)
      ctx.bindings[step.bind] = step.from.numbers ? null : { value: options[0].value }
      return { advance: true }
    }
    const shown = step.number === undefined ? null : String(evaluateQuantity(ctx, step.number))
    const fill = (text) => shown === null ? text : text.split('{n}').join(shown)
    return { decision: { type: 'chooseOption', chooserSeatId: chooser.id, prompt: fill(step.prompt),
      options: options.map((option) => ({ ...option, label: fill(option.label) })) } }
  },

  chooseNumber(ctx, step, answer) {
    const chooser = resolvePlayer(ctx, step.chooser)
    const min = Math.max(0, evaluateQuantity(ctx, step.min))
    // RV46: a maximum below the minimum leaves only the minimum (the game goes on).
    const max = Math.max(min, Math.min(999, evaluateQuantity(ctx, step.max)))
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max)) {
      return { error: 'There is no number to choose.' }
    }
    if (answer) {
      ctx.bindings[step.bind] = { value: Math.min(max, Math.max(min, answer.value)) }
      return { advance: true }
    }
    if (!chooser) return { error: 'Nobody can make this choice.' }
    if (min === max) {
      ctx.bindings[step.bind] = { value: min }
      return { advance: true }
    }
    return { decision: { type: 'chooseNumber', chooserSeatId: chooser.id, prompt: step.prompt, min, max } }
  },

  orderObjects(ctx, step, answer) {
    const chooser = resolvePlayer(ctx, step.chooser)
    const cards = entries(ctx, step.objects).filter((entry) => typeof entry?.cardId === 'string')
    if (answer) {
      const byId = new Map(cards.map((entry) => [entry.cardId, entry]))
      const ordered = answer.cardIds.filter((id) => byId.has(id)).map((id) => byId.get(id))
      ctx.bindings[step.bind] = [...ordered, ...cards.filter((entry) => !answer.cardIds.includes(entry.cardId))]
      return { advance: true }
    }
    if (!chooser || cards.length < 2) {
      ctx.bindings[step.bind] = cards
      return { advance: true }
    }
    return { decision: { type: 'orderObjects', chooserSeatId: chooser.id, prompt: step.prompt,
      options: cards.map((entry) => ({ id: entry.cardId, name: cardName(ctx, entry.cardId) })) } }
  },

  distribute(ctx, step, answer) {
    const chooser = resolvePlayer(ctx, step.chooser)
    const recipients = entries(ctx, step.among).filter((entry) => entryKey(entry) !== null)
    const total = evaluateQuantity(ctx, step.amount)
    const minEach = step.minEach ?? 1
    if (!Number.isSafeInteger(total) || total < 0) return { error: 'The amount to divide is invalid.' }
    if (answer) {
      const amounts = new Map(answer.amounts.map((entry) => [entry.value, entry.amount]))
      ctx.bindings[step.bind] = recipients.map((entry) => ({ ...entry, amount: amounts.get(entryKey(entry)) ?? 0 }))
      return { advance: true }
    }
    if (recipients.length === 0 || total === 0) {
      ctx.bindings[step.bind] = []
      return { advance: true }
    }
    if (recipients.length === 1 && step.upTo !== true) {
      ctx.bindings[step.bind] = [{ ...recipients[0], amount: total }]
      return { advance: true }
    }
    if (!chooser) return { error: 'Nobody can divide this amount.' }
    if (total < minEach * recipients.length) return { error: 'The amount cannot be divided among the targets.' }
    return { decision: { type: 'distribute', chooserSeatId: chooser.id, prompt: step.prompt, total, minEach, ...(step.upTo === true ? { upTo: true } : {}),
      options: recipients.map((entry) => ({ value: entryKey(entry), label: entryLabel(ctx, entry) })) } }
  },

  payCost(ctx, step, answer) {
    const payer = resolvePlayer(ctx, step.payer)
    const payRestrictions = step.cumulativeUpkeep === true ? 'cumulative-upkeep' : undefined
    const canPayPhyrexianLife = (life) => life <= 0 || (
      Number.isSafeInteger(payer?.lifeTotal)
      && payer.lifeTotal >= life
      && !doesBattlefieldProhibitLifePaymentForCosts(ctx.seats)
      && payableLife(ctx.seats, ctx.turnState, payer) >= life
    )
    const affordable = (mana, life = 0) => Boolean(payer && canPayPhyrexianLife(life) && getManaPayment(payer, mana, payRestrictions, false, false, ctx.seats))
    const rawPrinted = step.manaCostOf !== undefined ? manaCostOfObjects(ctx, step.manaCostOf) : step.mana
    if (!rawPrinted) return { branch: step.else ?? [] }
    const printed = step.reduceGeneric > 0
      ? (() => {
        const reduced = { ...rawPrinted, generic: Math.max(0, (rawPrinted.generic ?? 0) - step.reduceGeneric) }
        if (reduced.generic === 0 && Object.keys(reduced).length > 1) delete reduced.generic
        return reduced
      })()
      : rawPrinted
    const mana = step.times === undefined ? printed : scaleManaCost(printed, evaluateQuantity(ctx, step.times))
    // Every way to pay (hybrid symbols resolved) that the payer can afford.
    const ways = payer ? manaPaymentWays(mana, affordable) : []
    if (answer) {
      const way = answer.value === 'pay' ? ways[0] : ways.find((entry) => entry.value === answer.value)
      if (answer.value !== 'decline' && way) {
        const payment = getManaPayment(payer, way.mana, payRestrictions, false, false, ctx.seats)
        spendManaPayment(payer, payment)
        ctx.bindings[Symbol.for('p64b.lastPayCostMana')] = payment ? { ...payment } : {}
        if (way.life) return { branch: [{ op: 'loseLife', players: { seat: payer.id }, amount: way.life }, ...step.then] }
        return { branch: step.then }
      }
      return { branch: step.else ?? [] }
    }
    if (!payer) return { branch: step.else ?? [] }
    // CU1: with `times`, a generic {X} in the prompt and label is shown as the amount.
    const shown = (text) => step.times !== undefined && typeof text === 'string'
      && Object.keys(mana).every((symbol) => symbol === 'generic')
      ? text.replaceAll('{X}', `{${mana.generic ?? 0}}`) : text
    return { decision: { type: 'payCost', chooserSeatId: payer.id, prompt: shown(step.prompt), mana: structuredClone(mana),
      canPay: ways.length > 0, payLabel: shown(step.payLabel ?? 'Pay'), declineLabel: step.declineLabel ?? 'Decline',
      ...(step.cumulativeUpkeep === true ? { cumulativeUpkeep: true } : {}),
      ...(mana.hybrid ? { ways: ways.map(({ value, label }) => ({ value, label })) } : {}) } }
  },
}
