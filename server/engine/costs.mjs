import { paidCardTypes } from './object-characteristics.mjs'
// Casting costs beyond the mana cost (rules 601.2b, 601.2f-h), as cost parts
// shared by spells and imported activated abilities (602.2b). See
// docs/casting-costs-design.md.
//
// A cost part is one object:
//   { mana: { generic, white, ... } }         added to the spell's mana cost
//   { payLife: n }
//   { sacrifice: { filter, count } }          permanents you control
//   { tapUntapped: { filter, count } }        untapped permanents you control
//   { returnToHand: { filter, count } }       permanents you control, to their owner's hand
//   { discard: { filter?, count, random? } }  cards in your hand
//   { exileFromHand: { filter, count } }      cards in your hand
//   { exileFromGraveyard: { filter, count } } cards in your graveyard
//   { reveal: { filter, count } }            FD1: cards in your hand, revealed
//   { exilePermanent: { filter, count } }     B19: permanents you control, exiled
// B19: `all: true` (sacrifice, discard) in place of a count: every matching object ("sacrifice all
// creatures you control", "discard your hand"); `half: true` (sacrifice): half the matching
// permanents you control, rounded up ("sacrifice half the lands you control, rounded up").
//   { behold: { filter, count, exile? } }     EJ1: permanents you control or cards in your hand
//                                             (revealed); `exile`: "behold ... and exile it"
// XC1: `payLife: 'X'` and `count: 'X'` stand for the X announced for the spell or
// ability (costPartsForX gives the parts with that number).
// `filter` is an engine object filter. A part that needs objects is paid with
// `{ cardIds }` (a random discard picks its own).

import { randomInt } from './random.mjs'
import { payableLife } from './spell-cast-helpers.mjs'

import { getManaPayment, spendManaPayment } from '../rules-mana.mjs'
import { parsePrintedManaCost } from './domains/cost-and-static-modifiers.mjs'
import { cardHasRule, getCardRuleDefinition, getPlayerStatics } from '../card-rules.mjs'
import { hasLostAllAbilities, deriveCardCharacteristics, findBattlefieldCard, getCreatureTypes, hasEveryCreatureType } from '../rules-characteristics.mjs'
import { canPayLifeWithReplacement, payLifeWithReplacement, recordTappedForAbility } from './domains/combat-runtime.mjs'
import { isAngelOfJubilationCostProhibited, recordPlayerBend } from './domains/mana-rules.mjs'
import { recordLeftGraveyard } from './zone-move-history.mjs'

const isYasharnCostProhibited = (seats, turnState, kind, card = null, ch = null) => {
  if (isAngelOfJubilationCostProhibited(seats, turnState, kind, card, ch, cardHasRule, hasLostAllAbilities)) return true
  const active = seats.some((s) => (s.battlefieldCards ?? []).some((p) =>
    (getCardRuleDefinition(p)?.prohibitsLifeOrNonlandSacrificeCost === true
      || cardHasRule(p, 'prohibitsLifeOrNonlandSacrificeCost'))
    && !hasLostAllAbilities(p, seats, turnState)))
  if (!active) return false
  if (kind === 'payLife') return true
  return kind === 'sacrifice' && !/\bLand\b/i.test(ch?.typeLine ?? card?.type_line ?? '')
}
import { moveCardToExile, moveCardToLibrary } from '../table/card-movement.mjs'
import { putCardIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { millForRules } from '../rules-state/rules-mill.mjs'
import { movePermanentForRules } from '../rules-state/rules-zone-moves.mjs'
import { discardFromHandForRules } from '../rules-state/rules-discard.mjs'
import { getCounterAmount, getCounterProperty, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { adjustPermanentCounterForRules, canSacrificePermanentForRules, changeLifeTotalForRules, exilePermanentForRules, heldCharacteristics, holdCharacteristics, markSeatLostLifeThisTurn, sacrificePermanentForRules, untapPermanentForRules } from '../rules-state.mjs'
import { OBJECT_FILTER, matchesObject } from './filters.mjs'
import { notePublicReveals } from './damage-history.mjs'
import { CONDITION, QUANTITY, evaluateCondition, evaluateQuantity } from './quantities.mjs'
import { WATERBEND_HELPER_FILTER, waterbendPartError, waterbendPartsGenericMana } from './mana-ability-helpers.mjs'
import { engineSchemas } from '../rules-state/effect-schemas.mjs'

function startCostLifeGainReplacementOrder(seats, turnState, pending, label, events) {
  if (!engineSchemas.startProcedure) return { status: 'error', error: 'The effect engine is not loaded.' }
  const seatId = pending.event?.targetSeatId ?? pending.event?.seatId
  const amount = Math.max(0, pending.event?.amount ?? 0)
  return engineSchemas.startProcedure(seats, turnState, {
    kind: 'lifeGainReplacement',
    controllerSeatId: seatId,
    ...(typeof pending.sourceCardId === 'string' ? { sourceCardId: pending.sourceCardId } : {}),
    label,
    program: [{ op: 'gainLife', players: { seat: seatId }, amount, replacementOrder: pending }],
  }, events)
}

export const COST_PART_ZONES = Object.freeze({
  sacrifice: 'battlefield',
  tapUntapped: 'battlefield',
  returnToHand: 'battlefield',
  discard: 'hand',
  exileFromHand: 'hand',
  // O6N: "Put a card from your hand on top of your library".
  putOnLibraryFromHand: 'hand',
  // A4C: "Put N cards from your graveyard on the bottom of your library".
  putOnLibraryBottomFromGraveyard: 'graveyard',
  // A4C: "Put a card an opponent owns from exile into that player's graveyard" (Eldrazi Processors).
  putOpponentExiledIntoGraveyard: 'opponentExile',
  // B18: "Put a card exiled with this creature into its owner's graveyard" (Void Maw): a card in exile linked to the source.
  putLinkedExiledIntoGraveyard: 'linkedExile',
  // O6N: "Put a -1/-1 counter on a creature you control" (Blight): `{ putCounter: { filter, count, counterType } }`.
  putCounter: 'battlefield',
  // A6D: "Remove [a / N / X] [kind] counter(s) from [among] <permanents> you control".
  // Omit `counterType` for a counter of any kind; `among: true` allows splitting across/stacking on matching permanents.
  removeCounters: 'battlefield',
  exileFromGraveyard: 'graveyard',
  // EJ1: behold: choose a permanent you control or reveal a card from your hand.
  behold: 'battlefieldOrHand',
  // FD1: reveal cards from your hand ("Morph—Reveal a red card in your hand").
  reveal: 'hand',
  // B3: waterbend {N}: tap up to N untapped artifacts and/or creatures you control, each paying {1} (server/engine/waterbend.mjs).
  waterbend: 'battlefield',
  // B19: "Exile a creature you control" (Necrotic Fumes): permanents you control, exiled.
  exilePermanent: 'battlefield',
  // A14: "Untap two tapped blue creatures you control" (Crackleburr): tapped permanents you control, untapped.
  untapTapped: 'battlefield',
  // P6.4B: Forage (exile 3 cards from your graveyard or sacrifice a Food), unattach Equipment from source.
  forage: 'forage',
  unattachEquipmentFromSource: 'battlefield',
  // P6.5B: Nivmagus Elemental — exile an instant or sorcery spell you control from the stack.
  exileSpell: 'stack',
})
// O6N: 'mill' (`{ mill: N }`) mills N cards from your library as a cost; it can't be paid with fewer cards in the library.
// B19: 'opponentGainsLife' (`{ opponentGainsLife: N }`, paid with `{ seatId }` of the opponent you choose) and 'othersGainLife'
// (`{ othersGainLife: N }`): "have an opponent gain 3 life", "have each other player gain 6 life" (Invigorate, Reverent Silence).
export const COST_PART_KINDS = Object.freeze(['mana', 'payLife', 'payEnergy', 'mill', 'exileTopLibrary', 'rollDie', 'opponentGainsLife', 'othersGainLife', ...Object.keys(COST_PART_ZONES)])
const MANA_KEYS = ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless']

// The kind of a cost part, or null.
export function costPartKind(part) {
  if (!part || typeof part !== 'object' || Array.isArray(part)) return null
  const keys = Object.keys(part)
  return keys.length === 1 && COST_PART_KINDS.includes(keys[0]) ? keys[0] : null
}

// An error message for an invalid cost part, or null.
export function costPartError(part, path = 'cost') {
  const kind = costPartKind(part)
  if (!kind) return `${path}: unknown cost part`
  const value = part[kind]
  // O6N: 'half' is half your life total, rounded up.
  if (kind === 'mill' || kind === 'exileTopLibrary') return Number.isSafeInteger(value) && value >= 1 && value <= 99 ? null : `${path}.${kind}: expected 1-99`
  if (kind === 'payEnergy') return Number.isSafeInteger(value) && value >= 1 && value <= 99 ? null : `${path}.payEnergy: expected 1-99`
  if (kind === 'rollDie') return value && typeof value === 'object' && Number.isSafeInteger(value.sides) && value.sides >= 2 && value.sides <= 100 ? null : `${path}.rollDie: expected { sides: 2-100 }`
  if (kind === 'forage' || kind === 'unattachEquipmentFromSource') return value === true ? null : `${path}.${kind}: expected true`
  if (kind === 'opponentGainsLife' || kind === 'othersGainLife') return Number.isSafeInteger(value) && value >= 1 && value <= 99 ? null : `${path}.${kind}: expected 1-99`
  // B19: `{ perSourceCounter, each }`: "Pay 3 life for each velocity counter on this enchantment".
  if (kind === 'payLife' && value && typeof value === 'object') {
    return Object.keys(value).every((key) => ['perSourceCounter', 'each'].includes(key)) && getCounterProperty(value.perSourceCounter) !== null
      && Number.isSafeInteger(value.each) && value.each >= 1 && value.each <= 99 ? null : `${path}.payLife: expected { perSourceCounter, each }`
  }
  if (kind === 'payLife') return value === 'X' || value === 'half' || Number.isSafeInteger(value) && value >= 1 && value <= 99 ? null : `${path}.payLife: expected 1-99`
  if (kind === 'mana') {
    return value && typeof value === 'object' && Object.keys(value).length > 0 && Object.entries(value).every(([key, amount]) =>
      MANA_KEYS.includes(key) && Number.isSafeInteger(amount) && amount >= 0 && amount <= 20) ? null : `${path}.mana: invalid mana`
  }
  if (kind === 'waterbend') return waterbendPartError(value, path)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return `${path}.${kind}: expected an object`
  // PZ5: `anyNumber` ("you may sacrifice / exile / tap any number of ...")
  // instead of a count: zero or more objects.
  // B19: `all` / `half` take the place of a count.
  if (value.all !== undefined || value.half !== undefined) {
    const field = value.all !== undefined ? 'all' : 'half'
    if (value[field] !== true || value.all !== undefined && value.half !== undefined || !(field === 'all' ? ['sacrifice', 'discard'] : ['sacrifice']).includes(kind)
      || Object.keys(value).some((key) => ![field, 'filter'].includes(key))) return `${path}.${kind}.${field}: expected true (sacrifice${field === 'all' ? ' or discard' : ''}), with a filter only`
    return value.filter === undefined ? (kind === 'discard' ? null : `${path}.${kind}.filter: required`) : OBJECT_FILTER.check(value.filter, `${path}.${kind}.filter`)
  }
  // A16: `manaValueX` also on a sacrifice and a discard ("sacrifice an artifact or creature with mana value X", "discard a card with mana value X").
  const allowed = kind === 'discard' ? ['filter', 'count', 'random', 'differentNames', 'sameName', 'manaValueX'] : kind === 'sacrifice' ? ['filter', 'count', 'anyNumber', 'oneOrMore', 'atMost', 'manaValueX'] : kind === 'behold' ? ['filter', 'count', 'exile']
    : kind === 'putCounter' ? ['filter', 'count', 'counterType', 'amount'] : kind === 'removeCounters' ? ['filter', 'count', 'counterType', 'counterTypes', 'among', 'anyNumber', 'includeSuspendedExile', 'minX'] : kind === 'exileFromGraveyard' ? ['filter', 'count', 'anyNumber', 'top', 'totalAtLeast', 'link', 'anyGraveyard', 'sameGraveyard', 'oneOrMore', 'atMost', 'manaValueX', 'payExiledCardManaCost'] : kind === 'tapUntapped' ? ['filter', 'count', 'anyNumber', 'totalAtLeast', 'sharesCreatureType'] : ['filter', 'count', 'anyNumber', 'oneOrMore', 'atMost', ...(kind === 'exileFromHand' ? ['setsX'] : [])]
  if (Object.keys(value).some((key) => !allowed.includes(key))) return `${path}.${kind}: unknown field`
  if (value.anyNumber !== undefined) {
    if (value.anyNumber !== true || value.count !== undefined || !['sacrifice', 'tapUntapped', 'exileFromHand', 'exileFromGraveyard', 'removeCounters',
      // A14: "Reveal any number of creature cards with power 5 or greater from your hand".
      'reveal']
      .includes(kind)) return `${path}.${kind}.anyNumber: expected true, without a count`
  } else if (value.count !== 'X' && !(kind === 'exileFromGraveyard' && value.count === 'opponentCount') && (!Number.isSafeInteger(value.count) || value.count < 1 || value.count > 10)) return `${path}.${kind}.count: expected 1-10`
  if (kind === 'discard' && value.differentNames !== undefined && value.differentNames !== true) return `${path}.discard.differentNames: expected true`
  // B19: "Discard two nonland cards with the same name".
  if (kind === 'discard' && value.sameName !== undefined && (value.sameName !== true || value.differentNames !== undefined)) return `${path}.discard.sameName: expected true`
  // A14: "Tap two untapped creatures you control that share a creature type".
  if (value.sharesCreatureType !== undefined && (value.sharesCreatureType !== true || !Number.isSafeInteger(value.count) || value.count < 2)) return `${path}.${kind}.sharesCreatureType: expected true with a count of 2 or more`
  if (kind === 'putCounter' && !['-1/-1'].includes(value.counterType)) return `${path}.putCounter.counterType: expected -1/-1`
  if (kind === 'putCounter' && value.amount !== undefined && value.amount !== 'X' && (!Number.isSafeInteger(value.amount) || value.amount < 1 || value.amount > 10)) return `${path}.putCounter.amount: expected 1-10 or 'X'`
  if (kind === 'removeCounters' && value.counterType !== undefined && getCounterProperty(value.counterType) === null) return `${path}.removeCounters.counterType: invalid counter type`
  if (kind === 'removeCounters' && value.counterTypes !== undefined && (!Array.isArray(value.counterTypes) || value.counterTypes.length < 2 || value.counterTypes.length > 6 || value.counterTypes.some((type) => getCounterProperty(type) === null))) return `${path}.removeCounters.counterTypes: expected 2-6 valid counter types`
  if (kind === 'removeCounters' && value.among !== undefined && value.among !== true) return `${path}.removeCounters.among: expected true`
  if (kind === 'removeCounters' && value.includeSuspendedExile !== undefined && value.includeSuspendedExile !== true) return `${path}.removeCounters.includeSuspendedExile: expected true`
  if (kind === 'removeCounters' && value.minX !== undefined && (!Number.isSafeInteger(value.minX) || value.minX < 1 || value.minX > 10 || value.count !== 'X')) return `${path}.removeCounters.minX: expected 1-10 with count 'X'`
  // U2: `top`: only the top matching card of the graveyard may pay ("Exile the top creature card of your graveyard").
  // A8A: with a count of N, the N topmost matching cards ("exile the top three black cards of your graveyard").
  if (value.top !== undefined && (value.top !== true || !Number.isSafeInteger(value.count))) return `${path}.${kind}.top: expected true with a numeric count`
  // T8: `totalAtLeast: { stat: 'power' | 'manaValue', amount }` on an anyNumber part: the chosen objects' total must reach the amount ("Tap any number of untapped creatures you control with total power 10 or greater", "Collect evidence 4").
  if (value.totalAtLeast !== undefined && !(value.anyNumber === true && value.totalAtLeast !== null && typeof value.totalAtLeast === 'object'
    // A14: 'cardTypes': "with four or more card types among them" (Nethergoyf's escape).
    && ['power', 'manaValue', 'cardTypes'].includes(value.totalAtLeast.stat) && Number.isSafeInteger(value.totalAtLeast.amount) && value.totalAtLeast.amount >= 1
    && value.totalAtLeast.amount <= 99 && Object.keys(value.totalAtLeast).length === 2)) return `${path}.${kind}.totalAtLeast: expected { stat, amount } on an anyNumber part`
  // B19: "Exile one or more creature cards": an anyNumber part paid with at least one object.
  if (value.oneOrMore !== undefined && (value.oneOrMore !== true || value.anyNumber !== true)) return `${path}.${kind}.oneOrMore: expected true on an anyNumber part`
  // B19: "Sacrifice up to three permanents": an anyNumber part paid with at most that many objects.
  if (value.atMost !== undefined && (!Number.isSafeInteger(value.atMost) || value.atMost < 1 || value.atMost > 10 || value.anyNumber !== true)) return `${path}.${kind}.atMost: expected 1-10 on an anyNumber part`
  // B19: "Exile an artifact card with mana value X from your graveyard": the card's mana value is the announced X.
  if (value.manaValueX !== undefined && (value.manaValueX !== true || !['exileFromGraveyard', 'sacrifice', 'discard'].includes(kind) || value.anyNumber !== undefined || value.random !== undefined)) return `${path}.${kind}.manaValueX: expected true`
  if (value.payExiledCardManaCost !== undefined && (value.payExiledCardManaCost !== true || kind !== 'exileFromGraveyard')) return `${path}.${kind}.payExiledCardManaCost: expected true`
  // RV46S: the exiled card's mana value is the spell's X (engine/x-from-cost.mjs).
  if (value.setsX !== undefined && (value.setsX !== true || value.count !== 1)) return `${path}.${kind}.setsX: expected true with a count of 1`
  if (value.random !== undefined && value.random !== true) return `${path}.${kind}.random: expected true`
  if (value.exile !== undefined && value.exile !== true) return `${path}.${kind}.exile: expected true`
  if (value.link !== undefined && value.link !== true) return `${path}.${kind}.link: expected true`
  if (value.anyGraveyard !== undefined && (value.anyGraveyard !== true || value.top !== undefined)) return `${path}.${kind}.anyGraveyard: expected true (without top)`
  // B19: "Exile two creature cards from a single graveyard": every chosen card from one graveyard.
  if (value.sameGraveyard !== undefined && (value.sameGraveyard !== true || value.anyGraveyard !== true)) return `${path}.${kind}.sameGraveyard: expected true with anyGraveyard`
  if (value.filter === undefined) return ['discard', 'putOnLibraryBottomFromGraveyard', 'putOpponentExiledIntoGraveyard', 'putLinkedExiledIntoGraveyard'].includes(kind) ? null : `${path}.${kind}.filter: required`
  return OBJECT_FILTER.check(value.filter, `${path}.${kind}.filter`)
}

// XC1: whether a part's amount is the announced X.
export function costPartHasX(part) {
  const kind = costPartKind(part)
  return Boolean(kind) && (part[kind] === 'X' || part[kind]?.count === 'X' || part[kind]?.amount === 'X' || part[kind]?.manaValueX === true)
}

// XC1: the parts with the announced X in place of 'X'.
export function costPartsForX(parts, x) {
  const amount = Number.isSafeInteger(x) && x > 0 ? x : 0
  return parts.map((part) => {
    if (!costPartHasX(part)) return part
    const kind = costPartKind(part)
    // B19: `manaValueX`: the filter takes the announced X as the card's mana value.
    if (part[kind]?.manaValueX === true) {
      const { manaValueX: _x, ...rest } = part[kind]
      return { [kind]: { ...rest, filter: { ...(rest.filter ?? {}), manaValueIs: amount } } }
    }
    if (part[kind]?.amount === 'X') {
      return { [kind]: { ...part[kind], amount, count: amount > 0 ? (part[kind].count ?? 1) : 0 } }
    }
    return { [kind]: part[kind] === 'X' ? amount : { ...part[kind], count: amount } }
  })
}

// Whether the part is paid with chosen objects.
export function costPartNeedsChoice(part) {
  const kind = costPartKind(part)
  return Boolean(kind && COST_PART_ZONES[kind] && !(kind === 'discard' && part.discard.random === true) && part[kind].all !== true)
}

function filterContext(seats, turnState, seatId, sourceCardId) {
  return { seats, turnState, stackObject: { controllerSeatId: seatId, sourceCardId }, bindings: {}, subject: null }
}

// The objects that could pay the part: cards in the part's zone of `seatId`,
// matching its filter. The spell being cast (`sourceCardId`) never pays its
// own cost. An activated ability's permanent may pay one ("Sacrifice a
// Goblin" on a Goblin) unless its filter says another: `sourceMayPay(kind)`
// says for which parts.
export function costCandidates(seats, turnState, seatId, sourceCardId, part, { sourceMayPay = () => false } = {}) {
  const kind = costPartKind(part)
  const zone = COST_PART_ZONES[kind]
  const seat = seats.find((candidate) => candidate.id === seatId)
  if (!zone || !seat) return []
  const context = filterContext(seats, turnState, seatId, sourceCardId)
  // A4C: "Put a card an opponent owns from exile into that player's graveyard": any opponent's owned card in exile.
  if (zone === 'opponentExile') {
    const entries = seats.flatMap((holder) => (holder.exileCards ?? []).map((card) => ({ card, holder })))
    return entries.filter(({ card, holder }) => {
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : holder.id
      const ownerSeat = seats.find((candidate) => candidate.id === ownerSeatId)
      return card.id !== sourceCardId && ownerSeatId !== seatId && ownerSeat && !ownerSeat.isEliminated
        && (!part[kind].filter || matchesObject(context, card, ownerSeat, part[kind].filter))
    }).map(({ card }) => card)
  }
  // B18: a card exiled with the source, any owner.
  if (zone === 'linkedExile') {
    return seats.flatMap((holder) => (holder.exileCards ?? []).filter((card) => card.exiledWithCardId === sourceCardId
      && (!part[kind].filter || matchesObject(context, card, holder, part[kind].filter))))
  }
  // A11: "Exile a Fungus card from a graveyard": a card in any player's graveyard (Thelon of Havenwood).
  if (kind === 'exileFromGraveyard' && part.exileFromGraveyard.anyGraveyard === true) {
    return seats.filter((holder) => !holder.isEliminated).flatMap((holder) => (holder.graveyardCards ?? [])
      .filter((card) => card.id !== sourceCardId && (!part[kind].filter || matchesObject(context, card, holder, part[kind].filter))))
  }
  if (zone === 'forage') {
    const foods = (seat.battlefieldCards ?? []).filter((card) =>
      /\bFood\b/i.test(deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState).typeLine ?? '')
      && canSacrificePermanentForRules(seats, card.id)
      && !isYasharnCostProhibited(seats, turnState, 'sacrifice', card,
        deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)))
    const gy = (seat.graveyardCards ?? []).filter((card) => card.id !== sourceCardId)
    return [...foods, ...gy]
  }
  if (kind === 'unattachEquipmentFromSource') {
    return seats.flatMap((holder) => (holder.battlefieldCards ?? []).filter((card) =>
      card.attachedToCardId === sourceCardId
      && /\bEquipment\b/i.test(deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState).typeLine ?? '')))
  }
  // P6.4B: "Untap a tapped land an opponent controls" (Benthic Explorers).
  if (kind === 'untapTapped' && part.untapTapped?.filter?.controller === 'opponents') {
    return seats.filter((holder) => holder.id !== seatId && !holder.isEliminated)
      .flatMap((holder) => (holder.battlefieldCards ?? []).filter((card) =>
        (card.rotation ?? 0) !== 0
        && matchesObject(context, card, holder, part.untapTapped.filter)))
  }
  // P6.5B: Nivmagus Elemental — exile a spell you control on the stack.
  if (kind === 'exileSpell') {
    const stack = Array.isArray(turnState?.stack) ? turnState.stack : []
    return stack
      .filter((item) => item?.kind === 'spell' && item.controllerSeatId === seatId && item.cardSnapshot
        && (!part.exileSpell.filter || matchesObject(context, item.cardSnapshot, seat, part.exileSpell.filter)))
      .map((item) => ({ ...item.cardSnapshot, id: item.id, stackObjectId: item.id }))
  }
  const cards = zone === 'battlefieldOrHand' ? [...seat.battlefieldCards ?? [], ...seat.handCards ?? []]
    : zone === 'battlefield' ? seat.battlefieldCards ?? [] : zone === 'hand' ? seat.handCards ?? [] : seat.graveyardCards ?? []
  const candidates = cards.filter((card) => (card.id !== sourceCardId || sourceMayPay(kind))
    && (!['tapUntapped', 'waterbend'].includes(kind) || (card.rotation ?? 0) === 0)
    && (kind !== 'untapTapped' || (card.rotation ?? 0) !== 0)
    && (kind !== 'waterbend' || matchesObject(context, card, seat, WATERBEND_HELPER_FILTER))
    && (kind !== 'sacrifice' || (canSacrificePermanentForRules(seats, card.id)
      && !isYasharnCostProhibited(seats, turnState, 'sacrifice', card,
        deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState))))
    && (kind !== 'removeCounters' || (part.removeCounters.counterType !== undefined
      ? getCounterAmount(card, part.removeCounters.counterType) > 0
      : Array.isArray(part.removeCounters.counterTypes)
        ? part.removeCounters.counterTypes.some((type) => getCounterAmount(card, type) > 0)
        : getPermanentCounterTypes(card).length > 0))
    && (!part[kind].filter || matchesObject(context, card, seat, part[kind].filter)))
  // B13: Rift Elemental: also include suspended cards you own in exile with time counters.
  if (kind === 'removeCounters' && part.removeCounters.includeSuspendedExile === true) {
    for (const holder of seats) {
      for (const card of holder.exileCards ?? []) {
        const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : holder.id
        if (ownerSeatId !== seatId || card.isSuspended !== true) continue
        const type = part.removeCounters.counterType ?? 'time'
        if (getCounterAmount(card, type) > 0) candidates.push(card)
      }
    }
  }
  // U2: the top matching card of a graveyard is its last one.
  return part[kind].top === true ? candidates.slice(-part[kind].count) : candidates
}

// "This spell costs {N} less (or more) to cast [for each ...] [if ...]": a
// change of the generic mana, `{ amount: quantity, condition?, ifTarget? }`.
// `ifTarget` (CR1): "if it targets a <permanent>", an object filter one of the
// chosen permanent targets matches. An error message for an invalid one, or null.
// PZ1: `mana` (a reduction only) is the mana each unit of `amount` takes off,
// with colored symbols ("costs {1}{U} less", "costs {U}{U}{U} less"); without
// it, a unit is {1}. Colored reductions take off that color's requirement
// (601.2f).
export function costChangeError(change, path = 'costChange') {
  if (!change || typeof change !== 'object' || Array.isArray(change)) return `${path}: expected an object`
  if (Object.keys(change).some((key) => !['amount', 'condition', 'ifTarget', 'mana', 'flashbackOnly', 'max', 'life', 'perTarget'].includes(key))) return `${path}: unknown field`
  // A16: "This spell costs N life more to cast for each target" (`life` and `perTarget`, an increase only; engine/a16-additive.mjs).
  if (change.life !== undefined && (change.life !== true || change.perTarget !== true || !Number.isSafeInteger(change.amount))) return `${path}.life: expected true with perTarget and a number amount`
  if (change.perTarget !== undefined && change.life !== true) return `${path}.perTarget: expected with life`
  if (change.flashbackOnly !== undefined && change.flashbackOnly !== true) return `${path}.flashbackOnly: expected true`
  if (change.max !== undefined && (!Number.isSafeInteger(change.max) || change.max < 1 || change.max > 20)) return `${path}.max: expected 1-20`
  if (change.mana !== undefined && (!change.mana || typeof change.mana !== 'object' || Array.isArray(change.mana)
    || !Object.keys(change.mana).length || Object.entries(change.mana).some(([key, amount]) =>
    !MANA_KEYS.includes(key) || !Number.isSafeInteger(amount) || amount < 1 || amount > 20))) return `${path}.mana: invalid mana`
  if (Number.isSafeInteger(change.amount) && (change.amount < 1 || change.amount > 20)) return `${path}.amount: expected 1-20`
  return QUANTITY.check(change.amount, `${path}.amount`)
    ?? (change.condition === undefined ? null : CONDITION.check(change.condition, `${path}.condition`))
    ?? (change.ifTarget === undefined ? null : OBJECT_FILTER.check(change.ifTarget, `${path}.ifTarget`))
}

// The net change of a spell's generic mana from its own cost increases and
// reductions (601.2f), evaluated for `seatId` casting `sourceCardId` with these
// chosen permanent targets.
// PZ5: `paidCostObjectCount` is how many objects pay the "any number" cost
// parts (quantity `{ paidCostObjectCount: true }`).
// SN8: `paidOptionalCosts` lists the optional costs being paid ('kicker',
// 'bargain'), for a costPaid condition ("costs {2} less if it's bargained").
export function genericCostChange(seats, turnState, seatId, sourceCardId, { increases = [], reductions = [], targetCardIds = [], targetStackObjectIds = [],
  paidCostObjectCount = 0, paidOptionalCosts = [], isFlashback = false } = {}) {
  const ctx = filterContext(seats, turnState, seatId, sourceCardId)
  ctx.stackObject.paidCostObjectCount = paidCostObjectCount
  ctx.stackObject.paidOptionalCosts = [...paidOptionalCosts]
  // A permanent target, or a card target in a graveyard ("a creature card with mana value 3 or less").
  // S2: a spell on the stack as the target ("if it targets a creature spell"), matched by the spell's card as cast.
  const targetsMatch = (filter) => targetCardIds.some((cardId) => {
    const found = findBattlefieldCard(seats, cardId)
      ?? seats.flatMap((seat) => (seat.graveyardCards ?? []).filter((card) => card.id === cardId).map((card) => ({ card, seat })))[0]
    return Boolean(found && matchesObject(ctx, found.card, found.seat, filter))
  }) || targetStackObjectIds.some((stackObjectId) => {
    const item = (turnState.stack ?? []).find((entry) => entry.id === stackObjectId && entry.kind === 'spell')
    const seat = seats.find((entry) => entry.id === item?.controllerSeatId)
    return Boolean(item?.cardSnapshot && seat && matchesObject(ctx, item.cardSnapshot, seat, filter))
  })
  const total = (changes) => changes.reduce((sum, change) =>
    change.mana !== undefined || change.life === true ? sum
      : change.flashbackOnly === true && !isFlashback ? sum
        : change.condition !== undefined && evaluateCondition(ctx, change.condition) !== true ? sum
          : change.ifTarget !== undefined && !targetsMatch(change.ifTarget) ? sum
            : sum + Math.min(change.max ?? Number.POSITIVE_INFINITY, Math.max(0, Number(evaluateQuantity(ctx, change.amount)) || 0)), 0)
  return total(increases) - total(reductions)
}

// PZ1: the mana a spell's own reductions with `mana` take off, by mana key
// (`generic`, `blue`, ...), evaluated as genericCostChange does.
export function manaCostReductions(seats, turnState, seatId, sourceCardId, { reductions = [], targetCardIds = [], targetStackObjectIds = [],
  paidCostObjectCount = 0, paidOptionalCosts = [] } = {}) {
  const ctx = filterContext(seats, turnState, seatId, sourceCardId)
  ctx.stackObject.paidCostObjectCount = paidCostObjectCount
  ctx.stackObject.paidOptionalCosts = [...paidOptionalCosts]
  // S2: a spell on the stack as the target ("if it targets a creature spell"), matched by the spell's card as cast.
  const targetsMatch = (filter) => targetCardIds.some((cardId) => {
    const found = findBattlefieldCard(seats, cardId)
      ?? seats.flatMap((seat) => (seat.graveyardCards ?? []).filter((card) => card.id === cardId).map((card) => ({ card, seat })))[0]
    return Boolean(found && matchesObject(ctx, found.card, found.seat, filter))
  }) || targetStackObjectIds.some((stackObjectId) => {
    const item = (turnState.stack ?? []).find((entry) => entry.id === stackObjectId && entry.kind === 'spell')
    const seat = seats.find((entry) => entry.id === item?.controllerSeatId)
    return Boolean(item?.cardSnapshot && seat && matchesObject(ctx, item.cardSnapshot, seat, filter))
  })
  const result = {}
  for (const change of reductions) {
    if (change.mana === undefined) continue
    if (change.condition !== undefined && evaluateCondition(ctx, change.condition) !== true) continue
    if (change.ifTarget !== undefined && !targetsMatch(change.ifTarget)) continue
    const units = Math.max(0, Number(evaluateQuantity(ctx, change.amount)) || 0)
    for (const [key, amount] of Object.entries(change.mana)) result[key] = (result[key] ?? 0) + units * amount
  }
  return result
}

// "You may pay ... rather than pay this spell's mana cost" (118.9):
// `{ parts, condition? }`. An error message for an invalid one, or null.
export function alternativeCostError(alternative, path = 'alternativeCost') {
  if (!alternative || typeof alternative !== 'object' || Array.isArray(alternative)) return `${path}: expected an object`
  if (Object.keys(alternative).some((key) => !['id', 'parts', 'condition'].includes(key))) return `${path}: unknown field`
  // NK1: a named one ("evoke") counts as paid for the costPaid condition.
  if (alternative.id !== undefined && !/^[a-z][A-Za-z]{0,30}$/.test(alternative.id)) return `${path}.id: expected a name`
  if (!Array.isArray(alternative.parts) || alternative.parts.length < 1 || alternative.parts.length > 4) return `${path}.parts: expected 1-4 parts`
  for (const [index, part] of alternative.parts.entries()) {
    const error = costPartError(part, `${path}.parts[${index}]`)
    if (error) return error
  }
  return alternative.condition === undefined ? null : CONDITION.check(alternative.condition, `${path}.condition`)
}

// "Kicker {2}{R}": an optional cost `{ id, parts }`, whose id the costPaid
// condition names. An error message for an invalid one, or null.
export function optionalCostError(cost, path = 'optionalCost') {
  if (!cost || typeof cost !== 'object' || Array.isArray(cost)) return `${path}: expected an object`
  if (Object.keys(cost).some((key) => !['id', 'parts'].includes(key))) return `${path}: unknown field`
  if (typeof cost.id !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(cost.id)) return `${path}.id: expected a name`
  if (!Array.isArray(cost.parts) || cost.parts.length < 1 || cost.parts.length > 4) return `${path}.parts: expected 1-4 parts`
  for (const [index, part] of cost.parts.entries()) {
    const error = costPartError(part, `${path}.parts[${index}]`)
    if (error) return error
  }
  return null
}

// B1: a card's own permission to cast itself from a graveyard or exile:
// `{ zones, condition?, additionalCostParts?, additionalCostIncreases?,
//    alternativeCost?, exileInstead?, entryCounters? }`.
const SELF_CAST_ZONES = new Set(['graveyard', 'exile'])
// A16: `only: true` ("You may cast this card from your graveyard, but not from anywhere else"): the card can't be cast from any
// other zone (rules-casting reads it with the card's zone).
const SELF_CAST_FIELDS = new Set(['zones', 'condition', 'additionalCostParts', 'additionalCostIncreases', 'alternativeCost', 'exileInstead', 'entryCounters', 'only', 'mutateOnly'])
export function castFromZonePermissionError(permission, path = 'castFromZones') {
  if (!permission || typeof permission !== 'object' || Array.isArray(permission)) return `${path}: expected an object`
  for (const key of Object.keys(permission)) {
    if (!SELF_CAST_FIELDS.has(key)) return `${path}.${key}: unknown field`
  }
  if (!Array.isArray(permission.zones) || permission.zones.length < 1 || permission.zones.length > 2
    || new Set(permission.zones).size !== permission.zones.length
    || permission.zones.some((zone) => !SELF_CAST_ZONES.has(zone))) {
    return `${path}.zones: expected 1-2 unique zones ('graveyard', 'exile')`
  }
  if (permission.only !== undefined && permission.only !== true) return `${path}.only: expected true`
  if (permission.mutateOnly !== undefined && permission.mutateOnly !== true) return `${path}.mutateOnly: expected true`
  if (permission.condition !== undefined) {
    const error = CONDITION.check(permission.condition, `${path}.condition`)
    if (error) return error
  }
  if (permission.additionalCostParts !== undefined) {
    if (!Array.isArray(permission.additionalCostParts) || permission.additionalCostParts.length < 1 || permission.additionalCostParts.length > 4) {
      return `${path}.additionalCostParts: expected 1-4 parts`
    }
    for (const [index, part] of permission.additionalCostParts.entries()) {
      const error = costPartError(part, `${path}.additionalCostParts[${index}]`)
      if (error) return error
    }
  }
  if (permission.additionalCostIncreases !== undefined) {
    if (!Array.isArray(permission.additionalCostIncreases) || permission.additionalCostIncreases.length < 1 || permission.additionalCostIncreases.length > 2) {
      return `${path}.additionalCostIncreases: expected 1-2 increases`
    }
    for (const [index, change] of permission.additionalCostIncreases.entries()) {
      const error = costChangeError(change, `${path}.additionalCostIncreases[${index}]`)
      if (error) return error
    }
  }
  if (permission.alternativeCost !== undefined) {
    const alt = permission.alternativeCost
    if (!alt || typeof alt !== 'object' || Array.isArray(alt)
      || Object.keys(alt).some((key) => !['mana', 'parts'].includes(key))
      || (alt.mana === undefined && alt.parts === undefined)) {
      return `${path}.alternativeCost: expected { mana?, parts? }`
    }
    if (alt.mana !== undefined) {
      const error = costPartError({ mana: alt.mana }, `${path}.alternativeCost`)
      if (error) return error
    }
    if (alt.parts !== undefined) {
      if (!Array.isArray(alt.parts) || alt.parts.length < 1 || alt.parts.length > 4) return `${path}.alternativeCost.parts: expected 1-4 parts`
      for (const [index, part] of alt.parts.entries()) {
        const error = part?.mana !== undefined ? `${path}.alternativeCost.parts[${index}]: mana belongs in alternativeCost.mana`
          : costPartError(part, `${path}.alternativeCost.parts[${index}]`)
        if (error) return error
      }
    }
  }
  if (permission.exileInstead !== undefined && permission.exileInstead !== true) return `${path}.exileInstead: expected true`
  if (permission.entryCounters !== undefined) {
    if (!Array.isArray(permission.entryCounters) || permission.entryCounters.length < 1 || permission.entryCounters.length > 4) {
      return `${path}.entryCounters: expected 1-4 counter specs`
    }
    for (const [index, entry] of permission.entryCounters.entries()) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)
        || Object.keys(entry).some((key) => !['counterType', 'amount'].includes(key))
        || typeof entry.counterType !== 'string' || !/^(?:\+1\/\+1|-1\/-1|[a-z][a-z -]{0,30})$/.test(entry.counterType)
        || !Number.isSafeInteger(entry.amount) || entry.amount < 1 || entry.amount > 20) {
        return `${path}.entryCounters[${index}]: expected { counterType, amount }`
      }
    }
  }
  return null
}

// Whether the alternative cost's condition holds for `seatId` casting `sourceCardId`.
export function alternativeCostAvailable(seats, turnState, seatId, sourceCardId, alternative) {
  return alternative.condition === undefined
    || evaluateCondition(filterContext(seats, turnState, seatId, sourceCardId), alternative.condition) === true
}

// The mana the parts add to the spell's cost (paid with the mana cost).
// B3: with `payments`, a waterbend part adds the generic mana its tapped helpers don't pay.
export function costPartsMana(parts, payments = []) {
  const total = {}
  const waterbendMana = waterbendPartsGenericMana(parts, payments)
  if (waterbendMana > 0) total.generic = waterbendMana
  for (const part of parts) {
    if (costPartKind(part) !== 'mana') continue
    for (const [key, amount] of Object.entries(part.mana)) total[key] = (total[key] ?? 0) + amount
  }
  return total
}

// An error message if `payments` can't pay `parts` for `seatId`, or null. Each
// object pays at most one part.
export function validateCostPayment(seats, turnState, seatId, sourceCardId, parts, payments = [], options = {}) {
  const seat = seats.find((candidate) => candidate.id === seatId)
  if (!seat) return 'Take a seat before paying costs.'
  if (!Array.isArray(payments) || payments.length > parts.length) return 'Choose what pays each cost.'
  const used = new Set()
  for (const [index, part] of parts.entries()) {
    const kind = costPartKind(part)
    if (kind === 'mana') continue
    if (kind === 'mill') {
      if (!Array.isArray(seat.mainDeck) || seat.mainDeck.length < part.mill) return `You can't mill ${part.mill} cards: your library is too small.`
      continue
    }
    if (kind === 'payEnergy') {
      const energy = Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0
      if (energy < part.payEnergy) return `You need at least ${part.payEnergy} energy counters to pay this cost.`
      continue
    }
    if (kind === 'exileTopLibrary') {
      if (!Array.isArray(seat.mainDeck) || seat.mainDeck.length < part.exileTopLibrary) return 'You don\'t have enough cards in your library to exile.'
      continue
    }
    if (kind === 'rollDie') continue
    if (kind === 'forage') {
      const payment = payments[index] ?? {}
      const ids = Array.isArray(payment.cardIds) ? payment.cardIds : []
      const mode = payment.mode ?? (ids.length === 1 ? 'sacrifice' : 'exile')
      if (mode === 'sacrifice') {
        if (ids.length !== 1 || used.has(ids[0])) return 'Choose a Food you control to sacrifice to forage.'
        const food = (seat.battlefieldCards ?? []).find((c) => c.id === ids[0])
        const ch = food ? deriveCardCharacteristics(food, turnState?.continuousEffects ?? [], seats, turnState) : null
        if (!food || !/\bFood\b/i.test(ch?.typeLine ?? '')
          || !canSacrificePermanentForRules(seats, food.id)
          || isYasharnCostProhibited(seats, turnState, 'sacrifice', food, ch)) {
          return 'Choose a Food you control that can be sacrificed to forage.'
        }
        used.add(ids[0])
      } else {
        if (ids.length !== 3 || new Set(ids).size !== 3
          || ids.some((id) => typeof id !== 'string' || id === sourceCardId || used.has(id)
            || !(seat.graveyardCards ?? []).some((c) => c.id === id))) {
          return 'Choose three cards from your graveyard to exile or a Food to sacrifice to forage.'
        }
        for (const id of ids) used.add(id)
      }
      continue
    }
    if (kind === 'unattachEquipmentFromSource') {
      const ids = payments[index]?.cardIds ?? []
      const equips = costCandidates(seats, turnState, seatId, sourceCardId, part, options)
      if (!Array.isArray(ids) || ids.length !== 1 || used.has(ids[0]) || !equips.some((e) => e.id === ids[0])) {
        return 'Choose an Equipment attached to this permanent to unattach.'
      }
      used.add(ids[0])
      continue
    }
    if (kind === 'opponentGainsLife') {
      if (!lifeGainOpponent(seats, seatId, payments[index]?.seatId, turnState)) return 'Choose an opponent who can gain life.'
      continue
    }
    if (kind === 'othersGainLife') {
      // RV43 (119.7): a cost that has a player gain life can't be paid if that player can't gain life.
      if (seats.some((candidate) => candidate.id !== seatId && !candidate.isEliminated && isSeated(seats, candidate)
        && getPlayerStatics(seats, turnState, candidate.id).cantGainLife)) return 'Another player can\'t gain life, so this cost can\'t be paid.'
      continue
    }
    if (kind === 'payLife') {
      if (isYasharnCostProhibited(seats, turnState, 'payLife')) return 'Players can\'t pay life to cast spells or activate abilities.'
      // A player can pay life only up to their life total, and none when they can't lose life (119.4, 119.8),
      // unless a life-payment replacement applies (P6.3B: Ashiok, Wicked Manipulator).
      const amount = lifePaymentAmount(seats, seat, sourceCardId, part.payLife)
      if (!Number.isSafeInteger(seat.lifeTotal) || !canPayLifeWithReplacement(seats, turnState, seat, amount)) return `You can't pay ${amount} life.`
      continue
    }
    const candidates = costCandidates(seats, turnState, seatId, sourceCardId, part, options)
    // B19: "all": every matching object pays it (none is fine).
    if (part[kind].all === true) continue
    if (!costPartNeedsChoice(part)) {
      if (candidates.length < part[kind].count) return 'You don\'t have enough cards to discard.'
      continue
    }
    const cardIds = part[kind].anyNumber === true || part[kind].count === 0 || kind === 'waterbend' ? payments[index]?.cardIds ?? [] : payments[index]?.cardIds
    // B3: waterbend {N}: up to N helpers (the rest is paid with mana).
    if (kind === 'waterbend') {
      if (!Array.isArray(cardIds) || cardIds.length > part.waterbend.count || new Set(cardIds).size !== cardIds.length
        || cardIds.some((id) => typeof id !== 'string' || used.has(id) || !candidates.some((card) => card.id === id))) {
        return `Choose up to ${part.waterbend.count} untapped artifacts and/or creatures you control to help pay the waterbend cost.`
      }
      for (const id of cardIds) used.add(id)
      continue
    }
    if (kind === 'removeCounters') {
      const spec = part.removeCounters
      const payment = payments[index] ?? {}
      const allowRepeats = spec.among === true || spec.anyNumber === true
      if (!Array.isArray(cardIds) || (spec.anyNumber !== true && cardIds.length !== spec.count)
        || (!allowRepeats && new Set(cardIds).size !== cardIds.length)
        || cardIds.some((id) => typeof id !== 'string' || used.has(id) || !candidates.some((card) => card.id === id))) {
        return `Choose ${spec.anyNumber === true ? 'any number of' : spec.count} ${costPartNoun(part)} to pay ${options.payer ?? 'this spell'}'s costs.`
      }
      const needed = new Map()
      for (let i = 0; i < cardIds.length; i += 1) {
        const card = candidates.find((candidate) => candidate.id === cardIds[i])
        const allowedTypes = Array.isArray(spec.counterTypes) ? spec.counterTypes : null
        const counterType = spec.counterType
          ?? (Array.isArray(payment.counterTypes) ? payment.counterTypes[i] : payment.counterType)
          ?? (allowedTypes ? allowedTypes.find((type) => getCounterAmount(card, type) > 0) : getPermanentCounterTypes(card)[0])
        if (typeof counterType !== 'string' || !getCounterProperty(counterType)
          || (allowedTypes && !allowedTypes.some((type) => type.toLocaleLowerCase('en') === counterType.toLocaleLowerCase('en')))) {
          return 'Choose a counter to remove to pay this cost.'
        }
        const key = `${card.id}\0${counterType.trim().toLocaleLowerCase('en')}`
        const countNeeded = (needed.get(key) ?? 0) + 1
        if (getCounterAmount(card, counterType) < countNeeded) {
          return `That permanent does not have enough ${counterType} counters to pay this cost.`
        }
        needed.set(key, countNeeded)
      }
      for (const id of cardIds) used.add(id)
      continue
    }
    // B19: "half ..., rounded up": exactly that many. P6.3D: "equal to the number of opponents you have" (Araumi).
    const required = part[kind].half === true ? Math.ceil(candidates.length / 2)
      : part[kind].count === 'opponentCount' ? seats.filter((s) => s.id !== seatId && !s.isEliminated && isSeated(seats, s)).length
        : part[kind].count
    if (!Array.isArray(cardIds) || part[kind].anyNumber !== true && cardIds.length !== required
      || cardIds.some((id) => typeof id !== 'string' || used.has(id) || !candidates.some((card) => card.id === id))
      || new Set(cardIds).size !== cardIds.length) {
      return `Choose ${part[kind].anyNumber === true ? 'any number of' : required} ${costPartNoun(part)} to pay ${options.payer ?? 'this spell'}'s costs.`
    }
    if (part[kind].totalAtLeast !== undefined) {
      const { stat, amount } = part[kind].totalAtLeast
      const total = stat === 'cardTypes' ? new Set(cardIds.flatMap((id) => paidCardTypes(candidates.find((candidate) => candidate.id === id)))).size : cardIds.reduce((sum, id) => {
        const card = candidates.find((candidate) => candidate.id === id)
        const value = stat === 'power' ? Number(deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).power) : Number(card.cmc)
        return sum + (Number.isFinite(value) ? Math.max(0, value) : 0)
      }, 0)
      if (total < amount) return stat === 'cardTypes' ? `Choose ${costPartNoun(part)} with ${amount} or more card types among them.`
        : `Choose ${costPartNoun(part)} with total ${stat === 'power' ? 'power' : 'mana value'} ${amount} or greater.`
    }
    if (part[kind].atMost !== undefined && cardIds.length > part[kind].atMost) return `Choose up to ${part[kind].atMost} ${costPartNoun(part)} to pay ${options.payer ?? 'this spell'}'s costs.`
    if (part[kind].oneOrMore === true && cardIds.length < 1) return `Choose one or more ${costPartNoun(part)} to pay ${options.payer ?? 'this spell'}'s costs.`
    if (part[kind].sameGraveyard === true && new Set(cardIds.map((id) => seats.find((holder) => (holder.graveyardCards ?? [])
      .some((card) => card.id === id))?.id)).size > 1) return `Choose ${costPartNoun(part)} from a single graveyard.`
    // A14: "that share a creature type": one creature type every chosen creature has (changelings have them all).
    if (part[kind].sharesCreatureType === true) {
      const typeSets = cardIds.map((id) => {
        const card = candidates.find((candidate) => candidate.id === id)
        const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
        return { card, characteristics }
      })
      // RV45: creature types only (an animated Forest has none of its own, 205.3d); an effect may give every creature type.
      const fixed = typeSets.filter(({ card, characteristics }) => !hasEveryCreatureType(card, characteristics))
      const types = ({ card, characteristics }) => getCreatureTypes(card, characteristics)
      const shared = fixed.length === 0 ? typeSets.length > 0
        : types(fixed[0]).some((type) => fixed.every((entry) => types(entry).includes(type)))
      if (!shared) return `Choose ${costPartNoun(part)} that share a creature type.`
    }
    // A11G: "Discard three cards with different names": no two chosen cards share a name.
    if (part[kind].sameName === true) {
      const names = cardIds.map((id) => candidates.find((candidate) => candidate.id === id)?.name)
      if (new Set(names).size > 1) return `Choose ${costPartNoun(part)} with the same name.`
    }
    if (part[kind].differentNames === true) {
      const names = cardIds.map((id) => candidates.find((candidate) => candidate.id === id)?.name)
      if (new Set(names).size !== names.length) return `Choose ${costPartNoun(part)} with different names.`
    }
    // P6.5B: Back from the Brink — "Exile a creature card from your graveyard and pay its mana cost".
    if (kind === 'exileFromGraveyard' && part.exileFromGraveyard.payExiledCardManaCost === true) {
      for (const id of cardIds) {
        const card = candidates.find((c) => c.id === id)
        const mc = card ? parsePrintedManaCost(card.mana_cost ?? card.card_faces?.[0]?.mana_cost ?? '') : null
        if (!mc || !getManaPayment(seat, mc)) {
          return `You don't have enough mana to pay ${card?.name ?? 'that card'}'s mana cost.`
        }
      }
    }
    for (const id of cardIds) used.add(id)
  }
  return null
}

function costPartNoun(part) {
  const kind = costPartKind(part)
  return { sacrifice: 'permanents to sacrifice', tapUntapped: 'untapped permanents to tap', waterbend: 'untapped artifacts and creatures to tap', discard: 'cards to discard',
    exileFromHand: 'cards in your hand to exile', exileSpell: 'spells you control to exile', putOnLibraryFromHand: 'cards in your hand to put on top of your library',
    putOnLibraryBottomFromGraveyard: 'cards in your graveyard to put on the bottom of your library',
    putOpponentExiledIntoGraveyard: "exiled cards an opponent owns to put into that player's graveyard",
    putLinkedExiledIntoGraveyard: "cards exiled with this permanent to put into their owners' graveyards",
    removeCounters: 'permanents with counters to remove',
    exileFromGraveyard: 'cards in your graveyard to exile', exilePermanent: 'permanents you control to exile',
    behold: 'permanents you control or cards in your hand to behold', reveal: 'cards in your hand to reveal',
    untapTapped: 'tapped permanents to untap' }[kind] ?? 'objects'
}

// Pay the parts (validated first). Returns { events, moves, paid }, where
// `paid` lists each part with the objects that paid it (for effects that
// refer to them).
export function payCostParts(seats, turnState, seatId, sourceCardId, parts, payments = [], options = {}) {
  const seat = seats.find((candidate) => candidate.id === seatId)
  const events = []
  const moves = []
  const paid = []
  const stackObject = { controllerSeatId: seatId, sourceCardId }
  for (const [index, part] of parts.entries()) {
    const kind = costPartKind(part)
    if (kind === 'mana') {
      paid.push({ kind })
      continue
    }
    if (kind === 'mill') {
      const milled = millForRules(seats, seat, part.mill, events)
      paid.push({ kind, amount: part.mill, cards: (milled.milledCards ?? []).map((card) => structuredClone(card)) })
      continue
    }
    if (kind === 'payEnergy') {
      seat.energyCounters = Math.max(0, (Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0) - part.payEnergy)
      events.push({ type: 'counter-removed', seatId: seat.id, counterType: 'energy', amount: part.payEnergy, remaining: seat.energyCounters })
      paid.push({ kind, amount: part.payEnergy })
      continue
    }
    if (kind === 'exileTopLibrary') {
      const exiledSnaps = []
      for (let i = 0; i < part.exileTopLibrary; i += 1) {
        const topCard = seat.mainDeck?.[seat.mainDeck.length - 1]
        if (!topCard) break
        exiledSnaps.push(structuredClone(topCard))
        const moved = moveCardToExile(seats, { id: topCard.id, sourceZone: 'library', sourceSeatId: seat.id, targetSeatId: seat.id })
        if (moved.ok) {
          moves.push({ cardName: topCard.name, source: 'library', destination: 'exile' })
          events.push({ type: 'card-exiled', seatId: seat.id, cardId: topCard.id, cardName: topCard.name, from: 'library' })
        }
      }
      paid.push({ kind, amount: exiledSnaps.length, cards: exiledSnaps })
      continue
    }
    if (kind === 'rollDie') {
      const sides = part.rollDie.sides
      const result = randomInt(sides) + 1
      events.push({ type: 'dice-rolled', seatId: seat.id, dieSides: sides, results: [result], result, sourceCardId })
      paid.push({ kind, sides, result })
      continue
    }
    if (kind === 'forage') {
      const payment = payments[index] ?? {}
      const ids = Array.isArray(payment.cardIds) ? payment.cardIds : []
      const mode = payment.mode ?? (ids.length === 1 ? 'sacrifice' : 'exile')
      const snapshots = []
      if (mode === 'sacrifice') {
        const food = (seat.battlefieldCards ?? []).find((c) => c.id === ids[0])
        if (food) {
          snapshots.push(structuredClone(food))
          const sacrificed = sacrificePermanentForRules(seats, turnState, food.id)
          if (sacrificed) {
            events.push(sacrificed.event)
            moves.push(sacrificed)
          }
        }
      } else {
        for (const cardId of ids) {
          const card = (seat.graveyardCards ?? []).find((c) => c.id === cardId)
          if (card) {
            snapshots.push(structuredClone(card))
            const moved = moveCardToExile(seats, { id: cardId, sourceZone: 'graveyard', sourceSeatId: seat.id, targetSeatId: seat.id })
            if (moved.ok) {
              recordLeftGraveyard(turnState, seat.id, card)
              moves.push({ cardName: card.name, source: 'graveyard', destination: 'exile' })
              events.push({ type: 'card-exiled', seatId: seat.id, cardId, cardName: card.name, from: 'graveyard' })
            }
          }
        }
      }
      events.push({ type: 'foraged', seatId: seat.id, mode })
      paid.push({ kind, mode, cards: snapshots })
      continue
    }
    if (kind === 'unattachEquipmentFromSource') {
      const ids = payments[index]?.cardIds ?? []
      const snapshots = []
      for (const cardId of ids) {
        const found = findBattlefieldCard(seats, cardId)
        if (!found) continue
        snapshots.push(structuredClone(found.card))
        delete found.card.attachedToCardId
        events.push({ type: 'equipment-unattached', cardId: found.card.id, fromCardId: sourceCardId, seatId: found.seat.id })
      }
      paid.push({ kind, cards: snapshots })
      continue
    }
    // B19: another player gains life to pay it.
    if (kind === 'opponentGainsLife' || kind === 'othersGainLife') {
      const gainers = kind === 'opponentGainsLife' ? [lifeGainOpponent(seats, seatId, payments[index]?.seatId, turnState)].filter(Boolean)
        : seats.filter((candidate) => candidate.id !== seatId && !candidate.isEliminated)
      for (const gainer of gainers) {
        const allowDecision = !turnState.pendingKeywordChoice
        const res = changeLifeTotalForRules(seats, turnState, gainer.id, part[kind], events, {},
          allowDecision ? { allowDecision: true } : {})
        if (res?.pendingReplacementOrder) {
          const started = startCostLifeGainReplacementOrder(seats, turnState, res.pendingReplacementOrder, 'Cost life gain', events)
          if (started?.status === 'error') {
            changeLifeTotalForRules(seats, turnState, gainer.id, part[kind], events)
          }
        }
      }
      paid.push({ kind, amount: part[kind], seatIds: gainers.map((gainer) => gainer.id) })
      continue
    }
    if (kind === 'payLife') {
      // XC1: X may be 0 (no life is lost).
      const lifePaid = lifePaymentAmount(seats, seat, sourceCardId, part.payLife)
      if (lifePaid === 0) {
        paid.push({ kind, amount: 0 })
        continue
      }
      const outcome = payLifeWithReplacement(seats, turnState, seat, lifePaid, events, markSeatLostLifeThisTurn)
      paid.push({ kind, amount: outcome.paid, ...(outcome.replaced ? { replacedByExile: true } : {}) })
      continue
    }
    let cardIds = payments[index]?.cardIds ?? []
    if (part[kind].all === true) {
      cardIds = costCandidates(seats, turnState, seatId, sourceCardId, part, options).map((card) => card.id)
    } else if (!costPartNeedsChoice(part)) {
      const pool = costCandidates(seats, turnState, seatId, sourceCardId, part, options).map((card) => card.id)
      cardIds = []
      while (cardIds.length < part[kind].count && pool.length) cardIds.push(...pool.splice(randomInt(pool.length), 1))
    }
    const snapshots = []
    // RV43S: what one cost sacrifices or exiles leaves at the same time: each is read as it was before any of them left (608.2h).
    const release = ['sacrifice', 'exilePermanent'].includes(kind) ? holdCharacteristics(seats, turnState,
      cardIds.map((cardId) => findBattlefieldCard(seats, cardId)?.card).filter(Boolean)) : () => {}
    for (const cardId of cardIds) {
      if (kind === 'reveal') {
        const card = seat.handCards.find((candidate) => candidate.id === cardId)
        // RV45: with the power and toughness it has in the hand (a characteristic-defining ability works in every zone, 604.3).
        if (card) {
          const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
          snapshots.push({ ...structuredClone(card), power: characteristics.power, toughness: characteristics.toughness })
        }
        if (card) events.push({ type: 'cards-revealed', seatId: seat.id, sourceCardId, cardIds: [cardId] })
      } else if (kind === 'behold') {
        payBehold(seats, turnState, seat, sourceCardId, cardId, part.behold.exile === true, events, moves, snapshots)
      } else if (kind === 'sacrifice') {
        const found = findBattlefieldCard(seats, cardId)
        // Its power, toughness, and creature-type LKI as it last existed on the battlefield (SP1, CR 608.2h).
        if (found) {
          const characteristics = heldCharacteristics(turnState, cardId)
            ?? deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
          snapshots.push({ ...structuredClone(found.card), type_line: characteristics.typeLine ?? found.card.type_line,
            power: characteristics.power, toughness: characteristics.toughness,
            // B19: its colors and type/keyword LKI as it last existed.
            ...(Array.isArray(characteristics.colors) ? { colors: [...characteristics.colors] } : {}),
            ...(Array.isArray(characteristics.keywords) ? { keywords: [...characteristics.keywords] } : {}),
            ...(characteristics.allCreatureTypes === true ? { allCreatureTypes: true } : {}),
            ...(characteristics.creatureTypesReplaced === true ? { creatureTypesReplaced: true } : {}) })
        }
        const sacrificed = sacrificePermanentForRules(seats, turnState, cardId)
        if (sacrificed) {
          events.push(sacrificed.event)
          moves.push(sacrificed)
        }
      } else if (kind === 'exilePermanent') {
        // B19: exiled from the battlefield, with its power, toughness, and creature-type LKI as it last existed there.
        const found = findBattlefieldCard(seats, cardId)
        if (!found) continue
        const characteristics = heldCharacteristics(turnState, cardId)
          ?? deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
        snapshots.push({ ...structuredClone(found.card), type_line: characteristics.typeLine ?? found.card.type_line,
          power: characteristics.power, toughness: characteristics.toughness,
          ...(Array.isArray(characteristics.colors) ? { colors: [...characteristics.colors] } : {}),
          ...(Array.isArray(characteristics.keywords) ? { keywords: [...characteristics.keywords] } : {}),
          ...(characteristics.allCreatureTypes === true ? { allCreatureTypes: true } : {}),
          ...(characteristics.creatureTypesReplaced === true ? { creatureTypesReplaced: true } : {}) })
        const exiled = exilePermanentForRules(seats, turnState, cardId)
        if (exiled) {
          events.push(exiled.event)
          moves.push(exiled)
        }
      } else if (kind === 'returnToHand') {
        const found = findBattlefieldCard(seats, cardId)
        if (!found) continue
        const characteristics = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
        snapshots.push({ ...structuredClone(found.card), type_line: characteristics.typeLine ?? found.card.type_line })
        movePermanentForRules(seats, turnState, stackObject, found, characteristics, 'returnPermanent', {}, events)
        moves.push({ cardName: found.card.name, source: 'battlefield', destination: 'hand' })
      } else if (kind === 'tapUntapped' || kind === 'waterbend') {
        const found = findBattlefieldCard(seats, cardId)
        if (!found) continue
        // A14: "the power of the creature tapped this way": its power as it was tapped, not the printed one.
        const tappedCharacteristics = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
        found.card.rotation = 90
        if (kind === 'tapUntapped' && typeof sourceCardId === 'string') {
          recordTappedForAbility(turnState, seats, sourceCardId, found.card)
        }
        snapshots.push({ ...structuredClone(found.card), power: tappedCharacteristics.power, toughness: tappedCharacteristics.toughness })
        events.push({ type: 'permanent-became-tapped', cardId, seatId: found.seat.id, name: found.card.name,
          typeLine: found.card.type_line })
      } else if (kind === 'untapTapped') {
        // A14: untapped as a cost (the {Q} family's "Untap two tapped blue creatures you control").
        const found = findBattlefieldCard(seats, cardId)
        if (!found) continue
        // RV45: the cost is paid even if a stun counter is removed instead (122.1d, 118.11).
        untapPermanentForRules(found.card, found.seat.id, events)
        snapshots.push(structuredClone(found.card))
      } else if (kind === 'discard') {
        const card = seat.handCards.find((candidate) => candidate.id === cardId)
        if (card) snapshots.push(structuredClone(card))
        const discarded = discardFromHandForRules(seats, turnState, stackObject, seat, cardId, false, {}, [])
        if (discarded.ok) {
          events.push(...(discarded.events ?? []))
          moves.push({ cardName: card?.name, source: 'hand', destination: 'graveyard' })
        }
      } else if (kind === 'putCounter') {
        const found = findBattlefieldCard(seats, cardId)
        if (!found) continue
        snapshots.push(structuredClone(found.card))
        const counterAmount = Number.isSafeInteger(part.putCounter.amount) ? part.putCounter.amount : 1
        if (counterAmount > 0) {
          adjustPermanentCounterForRules(found.seat, found.card, part.putCounter.counterType, counterAmount, events)
        }
      } else if (kind === 'removeCounters') {
        const found = findBattlefieldCard(seats, cardId)
        const exileHolder = !found && part.removeCounters.includeSuspendedExile === true
          ? seats.find((candidate) => (candidate.exileCards ?? []).some((item) => item.id === cardId))
          : null
        const targetCard = found?.card ?? exileHolder?.exileCards?.find((item) => item.id === cardId)
        const targetSeat = found?.seat ?? exileHolder
        if (!targetCard || !targetSeat) continue
        const payment = payments[index] ?? {}
        const counterIndex = snapshots.length
        const allowedTypes = Array.isArray(part.removeCounters.counterTypes) ? part.removeCounters.counterTypes : null
        const counterType = part.removeCounters.counterType
          ?? (Array.isArray(payment.counterTypes) ? payment.counterTypes[counterIndex] : payment.counterType)
          ?? (allowedTypes ? allowedTypes.find((type) => getCounterAmount(targetCard, type) > 0) : getPermanentCounterTypes(targetCard)[0])
        snapshots.push(structuredClone(targetCard))
        if (typeof counterType === 'string' && counterType.length > 0) {
          adjustPermanentCounterForRules(targetSeat, targetCard, counterType, -1, events)
        }
      } else if (kind === 'putOnLibraryFromHand') {
        const card = seat.handCards.find((candidate) => candidate.id === cardId)
        if (card) snapshots.push(structuredClone(card))
        const moved = moveCardToLibrary(seats, { id: cardId, sourceZone: 'hand', sourceSeatId: seat.id, targetSeatId: seat.id, position: 'top' })
        if (moved.ok) moves.push({ cardName: card?.name, source: 'hand', destination: 'library' })
      } else if (kind === 'putOnLibraryBottomFromGraveyard') {
        const card = (seat.graveyardCards ?? []).find((candidate) => candidate.id === cardId)
        if (card) snapshots.push(structuredClone(card))
        const moved = moveCardToLibrary(seats, { id: cardId, sourceZone: 'graveyard', sourceSeatId: seat.id, targetSeatId: seat.id, position: 'bottom' })
        if (moved.ok) moves.push({ cardName: card?.name, source: 'graveyard', destination: 'library' })
      } else if (kind === 'putOpponentExiledIntoGraveyard' || kind === 'putLinkedExiledIntoGraveyard') {
        const holder = seats.find((candidate) => (candidate.exileCards ?? []).some((item) => item.id === cardId))
        const card = holder?.exileCards?.find((item) => item.id === cardId)
        if (card) snapshots.push(structuredClone(card))
        const ownerSeatId = Number.isSafeInteger(card?.ownerSeatId) ? card.ownerSeatId : holder?.id
        const owner = seats.find((candidate) => candidate.id === ownerSeatId)
        if (holder && card && owner) {
          holder.exileCards.splice(holder.exileCards.indexOf(card), 1)
          holder.exileCount = holder.exileCards.length
          delete card.exiledWithCardId
          delete card.faceDown
          putCardIntoGraveyard(owner, card, { from: 'exile', seats, turnState })
          moves.push({ cardName: card.name, source: 'exile', destination: 'graveyard' })
          events.push({ type: 'card-moved', cardId, from: 'exile', to: 'graveyard', seatId: owner.id })
        }
      } else if (kind === 'exileSpell') {
        const stack = Array.isArray(turnState?.stack) ? turnState.stack : []
        const sIdx = stack.findIndex((item) => item?.id === cardId && item.kind === 'spell' && item.controllerSeatId === seatId)
        if (sIdx < 0) continue
        const [spellItem] = stack.splice(sIdx, 1)
        snapshots.push(structuredClone(spellItem.cardSnapshot ?? {}))
        if (spellItem.spellCopy !== true && spellItem.cardSnapshot) {
          const owner = seats.find((candidate) => candidate.id === (spellItem.ownerSeatId ?? seat.id)) ?? seat
          owner.exileCards ??= []
          owner.exileCards.push(structuredClone(spellItem.cardSnapshot))
          owner.exileCount = owner.exileCards.length
          events.push({ type: 'card-exiled', seatId: owner.id, cardId: spellItem.cardSnapshot.id, from: 'stack' })
        }
        moves.push({ cardName: spellItem.cardSnapshot?.name ?? spellItem.label, source: 'stack', destination: 'exile' })
      } else {
        const zone = kind === 'exileFromHand' ? 'hand' : 'graveyard'
        // A11: `anyGraveyard`: the card's own graveyard (it goes to its owner's exile).
        const holder = zone === 'graveyard' && part[kind].anyGraveyard === true
          ? seats.find((candidate) => (candidate.graveyardCards ?? []).some((item) => item.id === cardId)) ?? seat : seat
        const card = (zone === 'hand' ? holder.handCards : holder.graveyardCards)?.find((candidate) => candidate.id === cardId)
        if (card) snapshots.push(structuredClone(card))
        if (kind === 'exileFromGraveyard' && part.exileFromGraveyard.payExiledCardManaCost === true && card) {
          const mc = parsePrintedManaCost(card.mana_cost ?? card.card_faces?.[0]?.mana_cost ?? '')
          const payment = mc ? getManaPayment(seat, mc) : null
          if (payment) spendManaPayment(seat, payment)
        }
        const moved = moveCardToExile(seats, { id: cardId, sourceZone: zone, sourceSeatId: holder.id, targetSeatId: holder.id })
        if (moved.ok) {
          if (zone === 'graveyard' && card) recordLeftGraveyard(turnState, holder.id, card)
          moves.push({ cardName: card?.name, source: zone, destination: 'exile' })
          if (part[kind].link === true && typeof sourceCardId === 'string') {
            const inExile = seats.flatMap((candidate) => candidate.exileCards ?? []).find((entry) => entry.id === cardId)
            if (inExile) inExile.exiledWithCardId = sourceCardId
          }
        }
      }
    }
    release()
    if (kind === 'waterbend') recordPlayerBend(turnState, seatId, 'waterbend', events, seats)
    if (['reveal', 'behold'].includes(kind)) notePublicReveals(turnState, seats, events.filter((event) => event.type === 'cards-revealed' && cardIds.includes(event.cardIds[0])))
    paid.push({ kind, cards: snapshots })
  }
  return { events, moves, paid }
}

// EJ1: behold one object: a permanent you control is chosen, a card in your
// hand is revealed ("cards-revealed"). With `exile` ("behold a Kithkin and
// exile it"), it is exiled from there, linked to the spell being cast
// (`exiledWithCardId`), so "the exiled card" of the permanent it becomes
// finds it.
function payBehold(seats, turnState, seat, sourceCardId, cardId, exile, events, moves, snapshots) {
  const permanent = (seat.battlefieldCards ?? []).find((candidate) => candidate.id === cardId)
  const inHand = permanent ? null : (seat.handCards ?? []).find((candidate) => candidate.id === cardId)
  if (!permanent && !inHand) return
  const permCh = permanent ? deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState) : null
  const snap = structuredClone(permanent ?? inHand)
  snap.beheldFromZone = permanent ? 'battlefield' : 'hand'
  snap.beheldExits = permanent ? (permanent.battlefieldExits ?? 0) : 0
  if (permCh && Number.isFinite(Number(permCh.power))) snap.power = Number(permCh.power)
  snapshots.push(snap)
  if (!exile) {
    if (inHand) events.push({ type: 'cards-revealed', seatId: seat.id, sourceCardId, cardIds: [cardId] })
    return
  }
  if (permanent) {
    const exiled = exilePermanentForRules(seats, turnState, cardId)
    if (!exiled) return
    events.push(exiled.event)
    moves.push(exiled)
  } else {
    const moved = moveCardToExile(seats, { id: cardId, sourceZone: 'hand', sourceSeatId: seat.id, targetSeatId: seat.id })
    if (!moved.ok) return
    moves.push({ cardName: inHand.name, source: 'hand', destination: 'exile' })
  }
  const inExile = seats.flatMap((candidate) => candidate.exileCards ?? []).find((card) => card.id === cardId)
  if (inExile) inExile.exiledWithCardId = sourceCardId
}

// The life a payLife part asks: half your life rounded up, N for each counter of a kind on the source (B19), or a number.
function lifePaymentAmount(seats, seat, sourceCardId, value) {
  if (value === 'half') return Math.ceil(Math.max(0, seat.lifeTotal) / 2)
  if (value && typeof value === 'object') {
    const source = findBattlefieldCard(seats, sourceCardId)?.card
    return source ? value.each * getCounterAmount(source, value.perSourceCounter) : 0
  }
  return value
}

// RV43: an empty seat isn't a player (a table whose seats carry no tokens at all is a test's).
const isSeated = (seats, seat) => Boolean(seat.resumeToken) || !seats.some((candidate) => candidate.resumeToken)

// B19: the opponent who gains life for an 'opponentGainsLife' part: the one chosen (`seatId`), else the first one seated.
function lifeGainOpponent(seats, seatId, chosenSeatId, turnState) {
  const opponents = seats.filter((candidate) => candidate.id !== seatId && !candidate.isEliminated && isSeated(seats, candidate)
    && !getPlayerStatics(seats, turnState, candidate.id).cantGainLife)
  return chosenSeatId === undefined ? opponents[0] ?? null : opponents.find((candidate) => candidate.id === chosenSeatId) ?? null
}

// PZ5: how many objects the payments give the "any number" parts.
// B13: for `removeCounters` with `anyNumber`, each entry in `cardIds` is one counter removed (same permanent may repeat).
export function anyNumberCostObjectCount(parts, payments = []) {
  return parts.reduce((total, part, index) => {
    const kind = costPartKind(part)
    if (!kind || part[kind]?.anyNumber !== true || !Array.isArray(payments[index]?.cardIds)) return total
    return total + (kind === 'removeCounters' ? payments[index].cardIds.length : new Set(payments[index].cardIds).size)
  }, 0)
}

// B19: the Defilers' optional life payments (in the import-free cost-labels.mjs, so card-rules can read it too).
export { spellLifeCostOffers } from './cost-labels.mjs'

// --- Merged from morph-cost-parts.mjs ---
// FD1: "Morph—<a cost that isn't mana>" (702.37a): "Return two Islands you control to their owner's hand", "Sacrifice two
// Mountains", "Reveal a red card in your hand". The parts are cost parts of costs.mjs, paid as the permanent is turned face up
// (a special action, 116.2b), with the cards the player chose (`costCardIds`, in the parts' order). Without a choice, a part
// whose candidates are exactly as many as it needs is paid with them; otherwise the player must choose.
// { error } or { pay(): events }, or null when there are no parts.
export function morphCostPartsPayment(seats, turnState, seatId, card, parts, costCardIds = []) {
  if (!Array.isArray(parts) || parts.length === 0) return null
  const chosen = Array.isArray(costCardIds) ? [...costCardIds] : []
  const payments = parts.map((part) => {
    const kind = costPartKind(part)
    if (kind === 'payLife' || kind === 'mill') return {}
    const count = part[kind]?.count
    if (chosen.length > 0) return { cardIds: chosen.splice(0, count) }
    const candidates = costCandidates(seats, turnState, seatId, card.id, part)
    return { cardIds: candidates.length === count ? candidates.map((candidate) => candidate.id) : [] }
  })
  if (chosen.length > 0) return { error: `Choose only the cards that pay ${card.name}'s morph cost.` }
  const error = validateCostPayment(seats, turnState, seatId, card.id, parts, payments, { payer: card.name })
  if (error) return { error }
  return { pay: () => payCostParts(seats, turnState, seatId, card.id, parts, payments).events }
}
