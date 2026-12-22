// Candidate resolution, cost reduction/increase evaluation, and cost-payment
// validation for non-mana and additional/alternative casting & activation costs.

import { paidCardTypes } from './object-characteristics.mjs'
import { payableLife } from './spell-cast-helpers.mjs'
import { manaPaymentWays } from './decisions.mjs'
import { getManaPayment } from '../rules-mana.mjs'
import { PRINTED_MANA_HYBRID_SYM, parsePrintedManaCost } from './domains/cost-and-static-modifiers.mjs'
import { cardHasRule, doesBattlefieldProhibitLifePaymentForCosts, getCardRuleDefinition, getPlayerStatics } from '../card-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getCreatureTypes,
  hasEveryCreatureType,
  hasLostAllAbilities,
} from '../rules-characteristics.mjs'
import { canPayLifeWithReplacement } from './domains/combat-runtime.mjs'
import { isAngelOfJubilationCostProhibited } from './domains/mana-rules.mjs'
import { getCounterAmount, getCounterProperty, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { canSacrificePermanentForRules } from '../rules-state.mjs'
import { matchesObject } from './filters.mjs'
import { evaluateCondition, evaluateQuantity } from './quantities.mjs'
import { WATERBEND_HELPER_FILTER } from './mana-ability-helpers.mjs'
import { COST_PART_ZONES, costPartKind, costPartNeedsChoice } from './cost-schema.mjs'

export function isYasharnCostProhibited(seats, turnState, kind, card = null, ch = null) {
  if (isAngelOfJubilationCostProhibited(seats, turnState, kind, card, ch, cardHasRule, hasLostAllAbilities)) return true
  const active = seats.some((s) => (s.battlefieldCards ?? []).some((p) =>
    (getCardRuleDefinition(p)?.prohibitsLifeOrNonlandSacrificeCost === true
      || cardHasRule(p, 'prohibitsLifeOrNonlandSacrificeCost'))
    && !hasLostAllAbilities(p, seats, turnState)))
  if (!active) return false
  if (kind === 'payLife') return true
  return kind === 'sacrifice' && !/\bLand\b/i.test(ch?.typeLine ?? card?.type_line ?? '')
}

export function filterContext(seats, turnState, seatId, sourceCardId) {
  return { seats, turnState, stackObject: { controllerSeatId: seatId, sourceCardId }, bindings: {}, subject: null }
}

export const isSeated = (seats, seat) => Boolean(seat.resumeToken) || !seats.some((candidate) => candidate.resumeToken)

export function lifeGainOpponent(seats, seatId, chosenSeatId, turnState) {
  const opponents = seats.filter((candidate) => candidate.id !== seatId && !candidate.isEliminated && isSeated(seats, candidate)
    && !getPlayerStatics(seats, turnState, candidate.id).cantGainLife)
  return chosenSeatId === undefined ? opponents[0] ?? null : opponents.find((candidate) => candidate.id === chosenSeatId) ?? null
}

export function lifePaymentAmount(seats, seat, sourceCardId, value) {
  if (value === 'half') return Math.ceil(Math.max(0, seat.lifeTotal) / 2)
  if (value && typeof value === 'object') {
    const source = findBattlefieldCard(seats, sourceCardId)?.card
    return source ? value.each * getCounterAmount(source, value.perSourceCounter) : 0
  }
  return value
}

export function resolvePrintedCostPayment(seats, turnState, seat, mc) {
  if (!mc || !seat) return null
  const hybridSpec = mc[PRINTED_MANA_HYBRID_SYM]
  if (!hybridSpec) {
    const payment = getManaPayment(seat, mc, undefined, false, false, seats)
    return payment ? { payment, life: 0 } : null
  }
  const canPayLife = !isYasharnCostProhibited(seats, turnState, 'payLife') && !doesBattlefieldProhibitLifePaymentForCosts(seats)
  const maxLife = canPayLife ? payableLife(seats, turnState, seat) : 0
  let best = null
  manaPaymentWays({ ...hybridSpec.fixed, hybrid: hybridSpec.hybrid }, (mana, life = 0) => {
    if (life > 0 && (!canPayLife || (seat.lifeTotal ?? 0) < life || maxLife < life)) return false
    const payment = getManaPayment(seat, mana, undefined, false, false, seats)
    if (payment && (!best || life < best.life)) best = { payment, life }
    return Boolean(payment)
  })
  return best
}

export function costCandidates(seats, turnState, seatId, sourceCardId, part, { sourceMayPay = () => false } = {}) {
  const kind = costPartKind(part)
  const zone = COST_PART_ZONES[kind]
  const seat = seats.find((candidate) => candidate.id === seatId)
  if (!zone || !seat) return []
  const context = filterContext(seats, turnState, seatId, sourceCardId)
  if (zone === 'opponentExile') {
    const entries = seats.flatMap((holder) => (holder.exileCards ?? []).map((card) => ({ card, holder })))
    return entries.filter(({ card, holder }) => {
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : holder.id
      const ownerSeat = seats.find((candidate) => candidate.id === ownerSeatId)
      return card.id !== sourceCardId && ownerSeatId !== seatId && ownerSeat && !ownerSeat.isEliminated
        && (!part[kind].filter || matchesObject(context, card, ownerSeat, part[kind].filter))
    }).map(({ card }) => card)
  }
  if (zone === 'linkedExile') {
    return seats.flatMap((holder) => (holder.exileCards ?? []).filter((card) => card.exiledWithCardId === sourceCardId
      && (!part[kind].filter || matchesObject(context, card, holder, part[kind].filter))))
  }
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
  if (kind === 'untapTapped' && part.untapTapped?.filter?.controller === 'opponents') {
    return seats.filter((holder) => holder.id !== seatId && !holder.isEliminated)
      .flatMap((holder) => (holder.battlefieldCards ?? []).filter((card) =>
        (card.rotation ?? 0) !== 0
        && matchesObject(context, card, holder, part.untapTapped.filter)))
  }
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
  return part[kind].top === true ? candidates.slice(-part[kind].count) : candidates
}

export function genericCostChange(seats, turnState, seatId, sourceCardId, { increases = [], reductions = [], targetCardIds = [], targetStackObjectIds = [],
  paidCostObjectCount = 0, paidOptionalCosts = [], isFlashback = false } = {}) {
  const ctx = filterContext(seats, turnState, seatId, sourceCardId)
  ctx.stackObject.paidCostObjectCount = paidCostObjectCount
  ctx.stackObject.paidOptionalCosts = [...paidOptionalCosts]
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

export function manaCostReductions(seats, turnState, seatId, sourceCardId, { reductions = [], targetCardIds = [], targetStackObjectIds = [],
  paidCostObjectCount = 0, paidOptionalCosts = [] } = {}) {
  const ctx = filterContext(seats, turnState, seatId, sourceCardId)
  ctx.stackObject.paidCostObjectCount = paidCostObjectCount
  ctx.stackObject.paidOptionalCosts = [...paidOptionalCosts]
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

export function alternativeCostAvailable(seats, turnState, seatId, sourceCardId, alternative) {
  return alternative.condition === undefined
    || evaluateCondition(filterContext(seats, turnState, seatId, sourceCardId), alternative.condition) === true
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
      if (seats.some((candidate) => candidate.id !== seatId && !candidate.isEliminated && isSeated(seats, candidate)
        && getPlayerStatics(seats, turnState, candidate.id).cantGainLife)) return 'Another player can\'t gain life, so this cost can\'t be paid.'
      continue
    }
    if (kind === 'payLife') {
      if (isYasharnCostProhibited(seats, turnState, 'payLife')) return 'Players can\'t pay life to cast spells or activate abilities.'
      const amount = lifePaymentAmount(seats, seat, sourceCardId, part.payLife)
      if (!Number.isSafeInteger(seat.lifeTotal) || !canPayLifeWithReplacement(seats, turnState, seat, amount)) return `You can't pay ${amount} life.`
      continue
    }
    const candidates = costCandidates(seats, turnState, seatId, sourceCardId, part, options)
    if (part[kind].all === true) continue
    if (!costPartNeedsChoice(part)) {
      if (candidates.length < part[kind].count) return 'You don\'t have enough cards to discard.'
      continue
    }
    const cardIds = part[kind].anyNumber === true || part[kind].count === 0 || kind === 'waterbend' ? payments[index]?.cardIds ?? [] : payments[index]?.cardIds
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
    if (part[kind].sharesCreatureType === true) {
      const typeSets = cardIds.map((id) => {
        const card = candidates.find((candidate) => candidate.id === id)
        const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
        return { card, characteristics }
      })
      const fixed = typeSets.filter(({ card, characteristics }) => !hasEveryCreatureType(card, characteristics))
      const types = ({ card, characteristics }) => getCreatureTypes(card, characteristics)
      const shared = fixed.length === 0 ? typeSets.length > 0
        : types(fixed[0]).some((type) => fixed.every((entry) => types(entry).includes(type)))
      if (!shared) return `Choose ${costPartNoun(part)} that share a creature type.`
    }
    if (part[kind].sameName === true) {
      const names = cardIds.map((id) => candidates.find((candidate) => candidate.id === id)?.name)
      if (new Set(names).size > 1) return `Choose ${costPartNoun(part)} with the same name.`
    }
    if (part[kind].differentNames === true) {
      const names = cardIds.map((id) => candidates.find((candidate) => candidate.id === id)?.name)
      if (new Set(names).size !== names.length) return `Choose ${costPartNoun(part)} with different names.`
    }
    if (kind === 'exileFromGraveyard' && part.exileFromGraveyard.payExiledCardManaCost === true) {
      for (const id of cardIds) {
        const card = candidates.find((c) => c.id === id)
        const mc = card ? parsePrintedManaCost(card.mana_cost ?? card.card_faces?.[0]?.mana_cost ?? '') : null
        if (!resolvePrintedCostPayment(seats, turnState, seat, mc)) {
          return `You don't have enough mana to pay ${card?.name ?? 'that card'}'s mana cost.`
        }
      }
    }
    for (const id of cardIds) used.add(id)
  }
  return null
}
