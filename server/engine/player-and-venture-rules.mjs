import { isFaceDownObject, publicCardName } from './filters.mjs'
// A13 (round 44): the Round 43 noted additive pieces.
import { clearBattlefieldState } from '../table/card-movement.mjs'
import { getCardRuleDefinition } from '../card-rules.mjs'
import { findPlayerEffects } from '../rules-state/player-effects.mjs'
import { returnExiledCardToBattlefield } from '../rules-state/rules-linked-exile.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasLostAllAbilities, isCreature } from '../rules-characteristics.mjs'
import { inEntryBatch } from './damage-history.mjs'
import { noteEnteredTogether } from './entry-counters.mjs'

// The rule definition of a permanent that still has its abilities.
export const activeRuleOf = (seats, turnState) => (permanent) => (hasLostAllAbilities(permanent, seats, turnState) ? null : getCardRuleDefinition(permanent))
//
// Typecycling of two types ("Artifact landcycling {2}", 702.29e): the catalog lists the keyword as "Landcycling", so the
// hand search reads the printed wording and searches for a card with both types (a library search with a `filter`).
const TWO_TYPE_CYCLING = /^(Artifact|Creature|Enchantment) landcycling (?:\{[0-9WUBRGC]\})+/m

export function twoTypeCyclingSearch(card) {
  const match = TWO_TYPE_CYCLING.exec(String(card?.oracle_text ?? ''))
  if (!match) return null
  return { searchKind: 'filter', searchValue: JSON.stringify({ types: [match[1], 'Land'] }), searchLabel: `${match[1].toLocaleLowerCase('en')} land` }
}

// ---- Player and permanent rules (a static's `playerAndPermanentRule`, the rule definition's `playerAndPermanentRules`).
// `ruleOf(permanent)`: the permanent's rule definition (null when it has lost all abilities).
export function playerAndPermanentRuleEntries(seats, ruleOf, kind) {
  return (seats ?? []).filter((seat) => !seat.isEliminated).flatMap((seat) => (seat.battlefieldCards ?? []).flatMap((permanent) =>
    (ruleOf(permanent)?.playerAndPermanentRules ?? []).filter((rule) => rule?.[kind] !== undefined).map((rule) => ({ rule, permanent, seat }))))
}

// "Each opponent can't venture into the dungeon more than once each turn" (Keen-Eared Sentry): the ventures of each player this
// turn, under an enumerable Symbol key of turnState (kept across steps, not shown in snapshots).
const VENTURED_THIS_TURN = Symbol('a13VenturedThisTurn')

export function noteVenture(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return
  const record = turnState[VENTURED_THIS_TURN]?.turnNumber === turnState.turnNumber ? turnState[VENTURED_THIS_TURN]
    : (turnState[VENTURED_THIS_TURN] = { turnNumber: turnState.turnNumber, bySeat: {} })
  record.bySeat[seatId] = (record.bySeat[seatId] ?? 0) + 1
}

export function venturesThisTurn(turnState, seatId) {
  const record = turnState?.[VENTURED_THIS_TURN]
  return record?.turnNumber === turnState?.turnNumber ? record.bySeat[seatId] ?? 0 : 0
}

// Whether `seatId` can't venture now (an opponent controls a once-per-turn limit and the player has ventured this turn).
export function ventureProhibited(seats, turnState, seatId, ruleOf = activeRuleOf(seats, turnState)) {
  if (venturesThisTurn(turnState, seatId) < 1) return false
  return playerAndPermanentRuleEntries(seats, ruleOf, 'ventureOncePerTurn').some(({ seat }) => seat.id !== seatId)
}

// "Destroy up to one target artifact or enchantment with mana value X" on a cycle trigger (Webstrike Elite): a triggered ability's
// targets are chosen as it is put on the stack (and checked again as it resolves) without a stack X of its own, so the event's X
// (the X of the cycling cost) replaces the `stackX` quantities of its target filters as it is put on the stack.
function withX(value, x) {
  if (Array.isArray(value)) return value.map((entry) => withX(entry, x))
  if (!value || typeof value !== 'object') return value
  if (value.stackX && typeof value.stackX === 'object' && Object.keys(value).length === 1) {
    return Math.max(0, Math.min(Number.isSafeInteger(value.stackX.max) ? value.stackX.max : 999, x))
  }
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withX(entry, x)]))
}

export function targetsWithEventX(instructions, eventXValue) {
  if (!Array.isArray(instructions) || !Number.isSafeInteger(eventXValue) || eventXValue < 0) return instructions
  return instructions.map((instruction) => Array.isArray(instruction?.targets) && instruction.targets.some((target) => target?.where)
    ? { ...instruction, targets: instruction.targets.map((target) => target?.where ? { ...target, where: withX(target.where, eventXValue) } : target) }
    : instruction)
}

// "If a creature you control that's enchanted would die, return it to its owner's hand instead" (Necromancer's Magemark): a 'dies'
// replacement `moveInstead` 'hand' (614.6). The creature doesn't die (no dies triggers); it leaves the battlefield for its owner's
// hand as a new object (400.7), without counters or damage. A token goes there and ceases to exist.
export function putDyingCreatureIntoHand(seats, fallbackSeat, card, ownerSeatId) {
  if (!card || card.isToken === true) return
  const owner = seats.find((seat) => seat.id === ownerSeatId) ?? fallbackSeat
  card.ownerSeatId = owner.id
  // RV44 (400.7): its own characteristics again (a copy, a transformed or face-down card), without what it had on the battlefield.
  clearBattlefieldState(card)
  delete card.mutateStack
  delete card.augmentStack
  owner.handCards ??= []
  owner.handCards.push(card)
  owner.handCount = owner.handCards.length
}

// "Any number of target creature cards with total power 10 or less" (Reunion of the House; a counted target's `maxTotalPower`,
// checked as the targets are chosen, as `maxTotalManaValue` is): a permanent's power now, a card's printed power elsewhere.
export function targetsTotalPower(seats, turnState, cardIds) {
  let total = 0
  for (const cardId of cardIds ?? []) {
    const permanent = findBattlefieldCard(seats, cardId)
    const card = permanent?.card ?? seats.flatMap((seat) => [...(seat.graveyardCards ?? []), ...(seat.exileCards ?? []), ...(seat.handCards ?? [])])
      .find((item) => item.id === cardId)
    if (!card) continue
    // RV44: a power defined by an ability is defined in every zone (604.3); a negative power lowers the total.
    const printed = Number(card.power)
    const power = permanent || !Number.isFinite(printed)
      ? Number(deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState).power) : printed
    total += Number.isFinite(power) ? power : 0
  }
  return total
}

// "As this enters" choices of a permanent that wasn't cast (rules-stack's entry procedure): the choice's steps with their bindings
// renamed (`rename` + name) at every depth — a choice made by each player is a `forEach` over the players — and each
// `recordEntryChoice` aimed at the entered card.
export function renamedEntryChoiceSteps(steps, rename, cardId) {
  const names = new Set()
  const collect = (value) => {
    if (Array.isArray(value)) { value.forEach(collect); return }
    if (!value || typeof value !== 'object') return
    if (typeof value.bind === 'string') names.add(value.bind)
    Object.values(value).forEach(collect)
  }
  collect(steps)
  const renamed = (name) => (typeof name === 'string' && names.has(name) ? rename + name : name)
  const walk = (value) => {
    if (Array.isArray(value)) return value.map(walk)
    if (!value || typeof value !== 'object') return value
    const next = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key,
      key === 'bind' || key === 'seatFrom' || key === 'cardFrom' || key === 'bound' || key === 'binding' || key === 'inBinding' || key === 'notInBinding' ? renamed(entry)
        : key === 'from' && typeof entry === 'string' && value.op === 'recordEntryChoice' ? renamed(entry) : walk(entry)]))
    return next.op === 'recordEntryChoice' ? { ...next, card: cardId } : next
  }
  return walk(steps)
}

// The `recordEntryChoice` steps of an entry choice's program, at any depth.
export function entryChoiceRecordSteps(program) {
  const found = []
  const walk = (value) => {
    if (Array.isArray(value)) { value.forEach(walk); return }
    if (!value || typeof value !== 'object') return
    if (value.op === 'recordEntryChoice') found.push(value)
    Object.values(value).forEach(walk)
  }
  walk(program)
  return found
}

// "You can't become the monarch this turn" (Jared Carthalion, True Heir): a player restriction `cantBecomeMonarch` (restrictPlayers,
// until end of turn). A player who can't become the monarch doesn't take the crown from an effect or from combat damage; the
// monarch stays the monarch.
export function cantBecomeMonarch(turnState, seatId) {
  return Number.isSafeInteger(seatId) && findPlayerEffects(turnState, 'cantBecomeMonarch', seatId).length > 0
}

// Palace Jailer's duration ends (610.3c): for each `monarch-changed` event naming an opponent of the player the duration runs for,
// the cards exiled `untilOpponentOfSeatBecomesMonarch` that player return to the battlefield under their owners' control. Returns
// the events of their return (put with the batch, so their enter triggers see them).
// The players who became the monarch while an object was on the stack, under a Symbol key of it: "until an opponent becomes the monarch"
// has ended before such an ability resolves, and nothing is exiled (610.3a).
const MONARCHS_SINCE = Symbol('a13MonarchsSince')
export const opponentBecameMonarchSince = (stackObject) =>
  (stackObject?.[MONARCHS_SINCE] ?? []).some((seatId) => seatId !== stackObject.controllerSeatId)

export function returnExiledUntilOpponentBecomesMonarch(seats, turnState, events) {
  const returned = []
  for (const event of events ?? []) {
    if (event?.type !== 'monarch-changed' || !Number.isSafeInteger(event.seatId)) continue
    for (const item of turnState.stack ?? []) item[MONARCHS_SINCE] = [...(item[MONARCHS_SINCE] ?? []), event.seatId]
    for (const exileSeat of seats) {
      for (const card of [...(exileSeat.exileCards ?? [])]) {
        const forSeatId = card.untilOpponentOfSeatBecomesMonarch?.seatId
        if (!Number.isSafeInteger(forSeatId) || forSeatId === event.seatId) continue
        // RV44 (400.7): a card that left exile and was exiled again by something else is a new object; it stays.
        if (card.untilOpponentOfSeatBecomesMonarch.exits !== (card.battlefieldExits ?? 0)) { delete card.untilOpponentOfSeatBecomesMonarch; continue }
        delete card.untilOpponentOfSeatBecomesMonarch
        const owner = seats.find((seat) => seat.id === card.ownerSeatId && !seat.isEliminated)
        if (owner) inEntryBatch(turnState, returned, 0, () => returnExiledCardToBattlefield(seats, turnState, exileSeat, card, owner, false, returned))
      }
    }
  }
  noteEnteredTogether(returned)
  return returned
}

// "Enchanted creature can't be blocked unless defending player pays {3} for each creature they control that's blocking it"
// (Awesome Presence; an Aura's `playerAndPermanentRule: { enchantedBlockTaxPerBlocker }`): the tax a blocker pays as it is declared blocking
// that attacker (509.1d), for each such Aura on it.
export function enchantedAttackerBlockTax(seats, turnState, attackerId) {
  return playerAndPermanentRuleEntries(seats, activeRuleOf(seats, turnState), 'enchantedBlockTaxPerBlocker')
    .filter(({ permanent }) => permanent.attachedToCardId === attackerId)
    .reduce((total, { rule }) => total + rule.enchantedBlockTaxPerBlocker, 0)
}

// "<This> can't be sacrificed" and "can't attack its owner" (Alexios, Deimos of Kosmos): the permanent's own `playerAndPermanentRule`s.
function ownRule(seats, card, kind) {
  const rule = getCardRuleDefinition(card)
  return Boolean(rule && !hasLostAllAbilities(card, seats, undefined) && (rule.playerAndPermanentRules ?? []).some((entry) => entry?.[kind] !== undefined))
}

export function cantBeSacrificedByOwnRule(seats, card) {
  return ownRule(seats, card, 'cantBeSacrificed')
}

export function cantAttackOwnerError(seats, attacker, defender, defendingPermanent, attackerChars = null) {
  if (defendingPermanent) return null
  if (!ownRule(seats, attacker?.card, 'cantAttackOwner') && attackerChars?.cantAttackOwner !== true) return null
  const ownerSeatId = Number.isSafeInteger(attacker.card.ownerSeatId) ? attacker.card.ownerSeatId : attacker.seat?.id
  return defender?.id === ownerSeatId ? `${attacker.card.name ?? 'That creature'} can't attack its owner.` : null
}

// --- Merged from ring-bearer-choice.mjs ---
// RV45S (701.54a): as the Ring tempts a player, they choose a creature they control as their Ring-bearer; mandatory if they control one.
// The only creature needs no prompt. The options of the choice: [{ id, name, seatId }].
export function ringBearerOptions(ctx, seat) {
  return (seat.battlefieldCards ?? []).filter((card) => isCreature(card,
    deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
    .map((card) => ({ id: card.id, name: isFaceDownObject(card) ? 'Face-down card' : card.name, seatId: seat.id }))
}
