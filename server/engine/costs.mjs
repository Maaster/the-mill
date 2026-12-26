// Casting costs beyond the mana cost (rules 601.2b, 601.2f-h), as cost parts
// shared by spells and imported activated abilities (602.2b).

import { randomInt } from './random.mjs'
import { spendManaPayment } from '../rules-mana.mjs'
import { parsePrintedManaCost } from './domains/cost-and-static-modifiers.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../rules-characteristics.mjs'
import { payLifeWithReplacement, recordTappedForAbility } from './domains/combat-runtime.mjs'
import { recordPlayerBend } from './domains/mana-rules.mjs'
import { recordLeftGraveyard } from './zone-move-history.mjs'
import { moveCardToExile, moveCardToLibrary } from '../table/card-movement.mjs'
import { putCardIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { millForRules } from '../rules-state/rules-mill.mjs'
import { movePermanentForRules } from '../rules-state/rules-zone-moves.mjs'
import { discardFromHandForRules } from '../rules-state/rules-discard.mjs'
import { getCounterAmount, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import {
  adjustPermanentCounterForRules,
  changeLifeTotalForRules,
  exilePermanentForRules,
  heldCharacteristics,
  holdCharacteristics,
  markSeatLostLifeThisTurn,
  sacrificePermanentForRules,
  untapPermanentForRules,
} from '../rules-state.mjs'
import { notePublicReveals } from './damage-history.mjs'
import { waterbendPartsGenericMana } from './mana-ability-helpers.mjs'
import { engineSchemas } from '../rules-state/effect-schemas.mjs'
import {
  COST_PART_KINDS,
  COST_PART_ZONES,
  alternativeCostError,
  castFromZonePermissionError,
  costChangeError,
  costPartError,
  costPartHasX,
  costPartKind,
  costPartNeedsChoice,
  costPartsForX,
  optionalCostError,
} from './cost-schema.mjs'
import {
  alternativeCostAvailable,
  costCandidates,
  genericCostChange,
  lifeGainOpponent,
  lifePaymentAmount,
  manaCostReductions,
  resolvePrintedCostPayment,
  validateCostPayment,
} from './cost-validation.mjs'

export {
  COST_PART_KINDS,
  COST_PART_ZONES,
  alternativeCostAvailable,
  alternativeCostError,
  castFromZonePermissionError,
  costCandidates,
  costChangeError,
  costPartError,
  costPartHasX,
  costPartKind,
  costPartNeedsChoice,
  costPartsForX,
  genericCostChange,
  manaCostReductions,
  optionalCostError,
  validateCostPayment,
}

export { spellLifeCostOffers } from './cost-labels.mjs'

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
    const release = ['sacrifice', 'exilePermanent'].includes(kind) ? holdCharacteristics(seats, turnState,
      cardIds.map((cardId) => findBattlefieldCard(seats, cardId)?.card).filter(Boolean)) : () => {}
    for (const cardId of cardIds) {
      if (kind === 'reveal') {
        const card = seat.handCards.find((candidate) => candidate.id === cardId)
        if (card) {
          const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
          snapshots.push({ ...structuredClone(card), power: characteristics.power, toughness: characteristics.toughness })
        }
        if (card) events.push({ type: 'cards-revealed', seatId: seat.id, sourceCardId, cardIds: [cardId] })
      } else if (kind === 'behold') {
        payBehold(seats, turnState, seat, sourceCardId, cardId, part.behold.exile === true, events, moves, snapshots)
      } else if (kind === 'sacrifice') {
        const found = findBattlefieldCard(seats, cardId)
        if (found) {
          const characteristics = heldCharacteristics(turnState, cardId)
            ?? deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
          snapshots.push({ ...structuredClone(found.card), type_line: characteristics.typeLine ?? found.card.type_line,
            power: characteristics.power, toughness: characteristics.toughness,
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
        const tappedCharacteristics = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
        found.card.rotation = 90
        if (kind === 'tapUntapped' && typeof sourceCardId === 'string') {
          recordTappedForAbility(turnState, seats, sourceCardId, found.card)
        }
        snapshots.push({ ...structuredClone(found.card), power: tappedCharacteristics.power, toughness: tappedCharacteristics.toughness })
        events.push({ type: 'permanent-became-tapped', cardId, seatId: found.seat.id, name: found.card.name,
          typeLine: found.card.type_line })
      } else if (kind === 'untapTapped') {
        const found = findBattlefieldCard(seats, cardId)
        if (!found) continue
        untapPermanentForRules(found.card, found.seat.id, events)
        snapshots.push(structuredClone(found.card))
      } else if (kind === 'discard') {
        const card = seat.handCards.find((candidate) => candidate.id === cardId)
        if (card) snapshots.push(structuredClone(card))
        const discarded = discardFromHandForRules(seats, turnState, stackObject, seat, cardId, false, {}, [])
        if (discarded.ok) {
          events.push(...(discarded.events ?? []))
          moves.push({ cardName: card?.name, source: 'hand', destination: discarded.madnessExiled ? 'exile' : 'graveyard' })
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
        const holder = zone === 'graveyard' && part[kind].anyGraveyard === true
          ? seats.find((candidate) => (candidate.graveyardCards ?? []).some((item) => item.id === cardId)) ?? seat : seat
        const card = (zone === 'hand' ? holder.handCards : holder.graveyardCards)?.find((candidate) => candidate.id === cardId)
        if (card) snapshots.push(structuredClone(card))
        if (kind === 'exileFromGraveyard' && part.exileFromGraveyard.payExiledCardManaCost === true && card) {
          const mc = parsePrintedManaCost(card.mana_cost ?? card.card_faces?.[0]?.mana_cost ?? '')
          const resolved = resolvePrintedCostPayment(seats, turnState, seat, mc)
          if (resolved?.payment) spendManaPayment(seat, resolved.payment)
          if (resolved?.life > 0) payLifeWithReplacement(seats, turnState, seat, resolved.life, events, markSeatLostLifeThisTurn)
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

export function anyNumberCostObjectCount(parts, payments = []) {
  return parts.reduce((total, part, index) => {
    const kind = costPartKind(part)
    if (!kind || part[kind]?.anyNumber !== true || !Array.isArray(payments[index]?.cardIds)) return total
    return total + (kind === 'removeCounters' ? payments[index].cardIds.length : new Set(payments[index].cardIds).size)
  }, 0)
}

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
