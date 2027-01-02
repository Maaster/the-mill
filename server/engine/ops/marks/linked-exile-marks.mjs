// Linked-exile, hideaway, champion, haunt, and suspend marks.

import { getCardRuleDefinition } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { findAvailableBattlefieldPosition } from '../../../rules-permanents.mjs'
import { countBattlefieldExit } from '../../../rules-state.mjs'
import {
  adjustPermanentCounter,
  getCounterAmount,
  getPermanentCounterTypes,
} from '../../../rules-state/rules-counters.mjs'
import { returnExiledCardToBattlefield } from '../../../rules-state/rules-linked-exile.mjs'
import { moveCardToExile, moveCardToHand } from '../../../table/card-movement.mjs'
import { shuffleCards } from '../../../table/library-actions.mjs'
import { copiableCharacteristics } from '../../copy-exceptions.mjs'
import { clearExileState, linkExiledCard, noteExileViewer } from '../../exile-and-escape-helpers.mjs'
import { linkHiddenCard } from '../../hideaway.mjs'
import { evaluateQuantity } from '../../quantities.mjs'
import { string } from '../../schema.mjs'
import {
  CREATURE_CARD,
  isLinkedToSourceExile,
  pushWhileAttachedCopy,
  sourceId,
  turn,
  unlinkExiledCard,
} from './shared.mjs'

export const LINKED_EXILE_MARKS = {
  // The creature the source Equipment is attached to becomes a copy of the
  // creature named by `card` (one the controller controls) while attached.
  attachedCreatureCopiesControlledCreature: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const equipment = findBattlefieldCard(seats, stackObject.sourceCardId)
    const attached = equipment?.card.attachedToCardId ? findBattlefieldCard(seats, equipment.card.attachedToCardId) : null
    const copied = findBattlefieldCard(seats, step.card)
    const copiedCharacteristics = copied
      ? deriveCardCharacteristics(copied.card, turnState.continuousEffects ?? [], seats, turnState) : null
    if (!equipment || !attached || !copied || copied.seat.id !== stackObject.controllerSeatId
      || copied.card.id === attached.card.id || !isCreature(copied.card, copiedCharacteristics)) return undefined
    pushWhileAttachedCopy(turnState, equipment.card.id, attached.card.id, copiableCharacteristics(seats, turnState, copied.card))
    ctx.events.push({ type: 'permanent-copied', cardId: attached.card.id, targetCardId: copied.card.id,
      seatId: attached.seat.id, cardName: copied.card.name })
    return undefined
  },
  // The creature the source Equipment is attached to becomes a copy of the
  // creature card exiled with the source while attached.
  attachedCreatureCopiesLinkedExile: (ctx) => {
    const { seats, turnState, stackObject } = ctx
    const equipment = findBattlefieldCard(seats, stackObject.sourceCardId)
    const attached = equipment?.card.attachedToCardId ? findBattlefieldCard(seats, equipment.card.attachedToCardId) : null
    const exiled = seats.flatMap((seat) => seat.exileCards ?? [])
      .find((card) => isLinkedToSourceExile(ctx, card, stackObject.sourceCardId, equipment?.card) && card.isToken !== true
        && isCreature(card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)))
    if (!equipment || !attached || !exiled) return undefined
    pushWhileAttachedCopy(turnState, equipment.card.id, attached.card.id,
      deriveCardCharacteristics(exiled, turnState.continuousEffects ?? [], seats, turnState))
    return undefined
  },
  // Tawnos's Coffin: exile the target creature with its counters noted and
  // the Auras attached to it, linked to the source.
  creatureAndAurasExiledWithCounters: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const target = findBattlefieldCard(seats, step.card)
    const coffin = findBattlefieldCard(seats, stackObject.sourceCardId)
    if (!target || !coffin || !isCreature(target.card,
      deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState))) return undefined
    const auras = seats.flatMap((seat) => (seat.battlefieldCards ?? [])
      .filter((card) => card.attachedToCardId === target.card.id && /\bAura\b/i.test(card.type_line ?? ''))
      .map((card) => ({ seat, card })))
    const counters = Object.fromEntries(getPermanentCounterTypes(target.card)
      .map((counterType) => [counterType, getCounterAmount(target.card, counterType)]))
    for (const counterType of Object.keys(counters)) {
      adjustPermanentCounter(target.card, counterType, -getCounterAmount(target.card, counterType))
    }
    target.card.tawnosCoffinCounters = counters
    target.card.tawnosCoffinAuraCardIds = auras.map(({ card }) => card.id)
    for (const entry of [{ seat: target.seat, card: target.card }, ...auras]) {
      entry.seat.battlefieldCards.splice(entry.seat.battlefieldCards.indexOf(entry.card), 1)
      countBattlefieldExit(entry.card)
      entry.seat.battlefieldCount = entry.seat.battlefieldCards.length
      const owner = seats.find((seat) => seat.id === entry.card.ownerSeatId) ?? entry.seat
      owner.exileCards ??= []
      entry.card.exiledWithCardId = coffin.card.id
      owner.exileCards.push(entry.card)
      owner.exileCount = owner.exileCards.length
      ctx.events.push({ type: 'permanent-exiled', cardId: entry.card.id, seatId: owner.id, ownerSeatId: owner.id,
        sourceCardId: coffin.card.id })
    }
    return undefined
  },
  // Tawnos's Coffin: the exiled creature returns tapped with its noted
  // counters, and its exiled Auras return attached to it.
  creatureAndAurasReturnedWithCounters: (ctx) => {
    const { seats, stackObject } = ctx
    const coffin = findBattlefieldCard(seats, stackObject.sourceCardId)
    if (!coffin) return undefined
    const linked = seats.flatMap((seat) => (seat.exileCards ?? [])
      .filter((card) => card.exiledWithCardId === coffin.card.id).map((card) => ({ seat, card })))
    const creatures = linked.filter(({ card }) => /\bCreature\b/i.test(card.type_line ?? ''))
    for (const creature of creatures) {
      const owner = seats.find((seat) => seat.id === creature.card.ownerSeatId) ?? creature.seat
      const cIdx = creature.seat.exileCards.indexOf(creature.card)
      if (cIdx >= 0) creature.seat.exileCards.splice(cIdx, 1)
      creature.seat.exileCount = creature.seat.exileCards.length
      clearExileState(creature.card)
      creature.card.rotation = 90
      creature.card.counters ??= {}
      for (const [counterType, amount] of Object.entries(creature.card.tawnosCoffinCounters ?? {})) {
        adjustPermanentCounter(creature.card, counterType, amount)
      }
      delete creature.card.tawnosCoffinCounters
      const auraIds = new Set(creature.card.tawnosCoffinAuraCardIds ?? [])
      delete creature.card.tawnosCoffinAuraCardIds
      owner.battlefieldCards ??= []
      owner.battlefieldCards.push(creature.card)
      owner.battlefieldCount = owner.battlefieldCards.length
      ctx.events.push({ type: 'permanent-entered', cardId: creature.card.id, seatId: owner.id, ownerSeatId: owner.id,
        cardName: creature.card.name })
      for (const entry of linked) {
        if (!auraIds.has(entry.card.id)) continue
        const aIdx = entry.seat.exileCards.indexOf(entry.card)
        if (aIdx >= 0) entry.seat.exileCards.splice(aIdx, 1)
        entry.seat.exileCount = entry.seat.exileCards.length
        clearExileState(entry.card)
        entry.card.attachedToCardId = creature.card.id
        const auraOwner = seats.find((seat) => seat.id === entry.card.ownerSeatId) ?? entry.seat
        auraOwner.battlefieldCards ??= []
        auraOwner.battlefieldCards.push(entry.card)
        auraOwner.battlefieldCount = auraOwner.battlefieldCards.length
        ctx.events.push({ type: 'permanent-entered', cardId: entry.card.id, seatId: auraOwner.id, ownerSeatId: auraOwner.id,
          cardName: entry.card.name })
      }
    }
    return undefined
  },
  // The card named by `card`, exiled with the source, returns to its
  // owner's hand (Bag of Devouring).
  linkedExileCardReturnedToHand: (ctx, step) => {
    const sourceCardId = step.data?.sourceCardId ?? sourceId(ctx)
    const exileSeat = ctx.seats.find((seat) => !seat.isEliminated && seat.exileCards?.some((card) =>
      card.id === step.card && isLinkedToSourceExile(ctx, card, sourceCardId) && card.isToken !== true))
    if (!exileSeat) return 'A selected card is no longer exiled with Bag of Devouring.'
    const card = exileSeat.exileCards.find((item) => item.id === step.card)
    const owner = ctx.seats.find((seat) => seat.id === card.ownerSeatId) ?? exileSeat
    const moved = moveCardToHand(ctx.seats, { id: card.id, targetSeatId: owner.id })
    if (!moved.ok) return moved.error
    unlinkExiledCard(card)
    ctx.events.push({ type: 'card-returned-to-hand', cardId: card.id, seatId: owner.id, sourceCardId })
    return undefined
  },
  // Ghost Vacuum: each creature card exiled with the source returns under the
  // controller's control as a 1/1 Spirit with a flying counter.
  linkedExiledCreaturesReturnedAsSpirits: (ctx) => {
    const { seats, turnState, stackObject } = ctx
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    if (!controller) return 'The Ghost Vacuum controller is no longer in the game.'
    const linkedCreatures = seats.flatMap((seat) => (seat.exileCards ?? [])
      .filter((card) => isLinkedToSourceExile(ctx, card, stackObject.sourceCardId)
        && card.isToken !== true && /\bCreature\b/i.test(card.type_line ?? ''))
      .map((card) => ({ seat, card })))
    for (const { seat: exileSeat, card } of linkedCreatures) {
      const error = returnExiledCardToBattlefield(seats, turnState, exileSeat, card, controller, false, ctx.events)
      if (error) return error
      const returned = controller.battlefieldCards.find((permanent) => permanent.id === card.id)
      if (!returned) continue
      const typeParts = (returned.type_line ?? '').split(/\s+[—-]\s+/, 2)
      if (typeParts.length === 2) {
        const subtypes = new Set(typeParts[1].split(/\s+/).filter(Boolean))
        subtypes.add('Spirit')
        returned.type_line = `${typeParts[0]} — ${[...subtypes].join(' ')}`
      } else {
        returned.type_line = `${returned.type_line ?? 'Creature'} — Spirit`
      }
      returned.power = '1'
      returned.toughness = '1'
      returned.flyingCounters = Math.max(1, Number.isSafeInteger(returned.flyingCounters) ? returned.flyingCounters : 0)
      returned.keywords = [...new Set([...(returned.keywords ?? []), 'Flying'])]
    }
    return undefined
  },
  // Grinning Totem: the library card named by `card` is exiled under the
  // controller's control, who may play it until the Totem's delayed trigger.
  grinningTotemExiled: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const owner = seats.find((seat) => seat.mainDeck?.some((card) => card.id === step.card))
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const selected = owner?.mainDeck.find((card) => card.id === step.card)
    if (!selected || !controller) return 'That card is no longer in the library.'
    selected.ownerSeatId = Number.isSafeInteger(selected.ownerSeatId) ? selected.ownerSeatId : owner.id
    selected.grinningTotemControllerSeatId = controller.id
    selected.landImpulsePermission = { controllerSeatId: controller.id, kind: 'play',
      duration: 'grinningTotemDelayedTrigger', grantedAtTurnNumber: turnState.turnNumber }
    const moved = moveCardToExile(seats, { id: selected.id, sourceZone: 'library', sourceSeatId: owner.id,
      targetSeatId: controller.id })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-exiled', seatId: controller.id, ownerSeatId: selected.ownerSeatId,
      cardId: selected.id, cardName: selected.name, reason: 'grinning-totem', controllerSeatId: controller.id })
    return undefined
  },
  // The library card named by `card` is exiled (data.reason labels the
  // event; Jester's Cap).
  libraryCardExiled: (ctx, step) => {
    const seat = ctx.seats.find((item) => item.mainDeck?.some((card) => card.id === step.card))
    const card = seat?.mainDeck.find((item) => item.id === step.card)
    if (!card) return 'That card is no longer in the library.'
    const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'library', sourceSeatId: seat.id,
      targetSeatId: seat.id })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: card.id, cardName: card.name,
      ...(typeof step.data?.reason === 'string' ? { reason: step.data.reason } : {}) })
    return undefined
  },
  // Hideaway: the library card named by `card` (among the top `amount`) is
  // exiled face down for the source; the rest go to the bottom in a random
  // order.
  hiddenAway: (ctx, step) => {
    const seat = ctx.seats.find((entry) => entry.id === ctx.stackObject.controllerSeatId)
    const library = seat?.mainDeck
    if (!Array.isArray(library)) return 'The Hideaway library is unavailable.'
    const count = Math.min(evaluateQuantity(ctx, step.amount ?? 1), library.length)
    const topCards = library.slice(-count)
    const selectedIndex = topCards.findIndex((card) => card.id === step.card)
    if (selectedIndex < 0) return 'The selected Hideaway card is no longer among the inspected cards.'
    library.splice(library.length - count, count)
    const [exiledCard] = topCards.splice(selectedIndex, 1)
    noteExileViewer(exiledCard, seat.id)
    // `value`: the Hideaway permanent (default: the ability's source).
    const sourceId = step.value ?? ctx.stackObject.sourceCardId
    linkHiddenCard(exiledCard, ctx.stackObject, sourceId)
    seat.exileCards ??= []
    seat.exileCards.push(exiledCard)
    seat.exileCount = seat.exileCards.length
    shuffleCards(topCards)
    library.unshift(...topCards)
    seat.deckCount = library.length
    const source = findBattlefieldCard(ctx.seats, sourceId)
    if (source) source.card.hideawayCardId = exiledCard.id
    ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: exiledCard.id, cardName: exiledCard.name,
      reason: 'hideaway' })
    return undefined
  },
  // Champion: the creature in data.selectedCardIds, now in exile, is linked to
  // the champion named by `card`.
  championExiled: (ctx, step) => {
    const exiledId = step.data?.selectedCardIds?.[0]
    const exiled = ctx.seats.flatMap((seat) => seat.exileCards ?? []).find((card) => card.id === exiledId)
    if (!exiled) return undefined
    exiled.championedByCardId = step.card
    const source = findBattlefieldCard(ctx.seats, step.card)
    if (source) {
      source.card.championedCardId = exiled.id
      const triggers = getCardRuleDefinition(source.card)?.triggeredAbilities ?? []
      if (triggers.some((t) => t?.eventType === 'card-championed')) {
        ctx.events.push({ type: 'card-championed', cardId: step.card, championedCardId: exiled.id, seatId: source.seat.id })
      }
    }
    return undefined
  },
  // Haunt: the graveyard card named by `card` is exiled haunting the creature
  // in data.selectedCardIds.
  haunting: (ctx, step) => {
    const target = findBattlefieldCard(ctx.seats, step.data?.selectedCardIds?.[0])
    const owner = ctx.seats.find((seat) => seat.graveyardCards?.some((entry) => entry.id === step.card))
    const card = owner?.graveyardCards.find((entry) => entry.id === step.card)
    if (!target || !card) return undefined
    card.hauntsCardId = target.card.id
    const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: owner.id,
      targetSeatId: owner.id })
    if (!moved.ok) return moved.error ?? 'The card could not be exiled.'
    ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: card.id, cardName: card.name, reason: 'haunt' })
    return undefined
  },
  // The creature card named by `card`, exiled with the source, enters
  // under the ability's controller with a finality counter.
  linkedCreatureReturnedWithFinality: (ctx, step) => {
    const entry = ctx.seats.flatMap((seat) => (seat.exileCards ?? []).map((card) => ({ seat, card })))
      .find(({ card }) => card.id === step.card && isLinkedToSourceExile(ctx, card)
        && CREATURE_CARD.test(card.type_line ?? ''))
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    if (!entry || !controller) return undefined
    entry.seat.exileCards.splice(entry.seat.exileCards.indexOf(entry.card), 1)
    entry.seat.exileCount = entry.seat.exileCards.length
    clearExileState(entry.card)
    const position = findAvailableBattlefieldPosition(controller)
    entry.card.rotation = 0
    entry.card.x = position.x
    entry.card.y = position.y
    entry.card.enteredTurnNumber = turn(ctx)
    adjustPermanentCounter(entry.card, 'finality', 1)
    controller.battlefieldCards ??= []
    controller.battlefieldCards.push(entry.card)
    controller.battlefieldCount = controller.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: entry.card.id, seatId: controller.id,
      ownerSeatId: entry.card.ownerSeatId, cardName: entry.card.name, typeLine: entry.card.type_line, sourceZone: 'exile' })
    return undefined
  },
  // Colfenor's Urn: every card exiled with the source returns to the
  // battlefield under its owner's control.
  linkedExileReturnedToBattlefield: (ctx) => {
    const linked = ctx.seats.flatMap((seat) => (seat.exileCards ?? []).map((card) => ({ seat, card })))
      .filter(({ card }) => isLinkedToSourceExile(ctx, card))
    for (const entry of linked) {
      const owner = ctx.seats.find((seat) => seat.id === (Number.isSafeInteger(entry.card.ownerSeatId)
        ? entry.card.ownerSeatId : entry.seat.id) && !seat.isEliminated)
      if (!owner || !entry.seat.exileCards.includes(entry.card)) continue
      entry.seat.exileCards.splice(entry.seat.exileCards.indexOf(entry.card), 1)
      entry.seat.exileCount = entry.seat.exileCards.length
      clearExileState(entry.card)
      const position = findAvailableBattlefieldPosition(owner)
      entry.card.rotation = 0
      entry.card.x = position.x
      entry.card.y = position.y
      entry.card.enteredTurnNumber = turn(ctx)
      owner.battlefieldCards ??= []
      owner.battlefieldCards.push(entry.card)
      owner.battlefieldCount = owner.battlefieldCards.length
      ctx.events.push({ type: 'permanent-entered', cardId: entry.card.id, seatId: owner.id, ownerSeatId: owner.id,
        cardName: entry.card.name, typeLine: entry.card.type_line, sourceZone: 'exile' })
    }
    return undefined
  },
  // The nontoken graveyard card named by `card` is exiled with the source,
  // under the ability's controller.
  exiledWithSource: (ctx, step) => {
    const graveyard = ctx.seats.find((seat) => seat.graveyardCards?.some((entry) => entry.id === step.card))
    const card = graveyard?.graveyardCards.find((entry) => entry.id === step.card)
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    if (!graveyard || !card || !controller || card.isToken === true) return undefined
    card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : graveyard.id
    linkExiledCard(card, ctx.stackObject)
    const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: graveyard.id,
      targetSeatId: controller.id })
    if (!moved.ok) return moved.error ?? 'The card could not be exiled.'
    ctx.events.push({ type: 'card-exiled', cardId: card.id, seatId: controller.id, sourceCardId: sourceId(ctx),
      typeLine: card.type_line })
    return undefined
  },
  // A time counter comes off the suspended card in exile named by `card`.
  suspendCounterRemoved: (ctx, step) => {
    const card = ctx.seats.flatMap((seat) => seat.exileCards ?? []).find((entry) => entry.id === step.card)
    if (!card || card.suspendInExile !== true || !Number.isSafeInteger(card.timeCounters) || card.timeCounters <= 0) {
      return undefined
    }
    card.timeCounters -= 1
    // SU1: "whenever a time counter is removed from this card while it's exiled".
    ctx.events.push({ type: 'counter-removed', cardId: card.id, seatId: card.ownerSeatId ?? card.suspendControllerSeatId,
      counterType: 'time', amount: 1, remaining: card.timeCounters, inExile: true,
      removedBySeatId: ctx.stackObject.controllerSeatId })
    if (card.timeCounters === 0) {
      card.suspendReadyToCast = true
      ctx.events.push({ type: 'suspend-last-counter-removed', cardId: card.id, seatId: card.suspendControllerSeatId,
        name: card.name, typeLine: card.type_line, scryfallUri: card.scryfall_uri, keywords: card.keywords ?? [],
        timeCounters: 0, suspendInExile: true, suspendControllerSeatId: card.suspendControllerSeatId })
    }
    return undefined
  },
  // The discarded card named by `card` moves from data.seatId's graveyard to
  // exile, linked to the source.
  discardExiledWithSource: (ctx, step) => {
    const seat = ctx.seats.find((item) => item.id === step.data?.seatId)
    const card = seat?.graveyardCards?.find((entry) => entry.id === step.card)
    if (!seat || !card) return undefined
    seat.graveyardCards.splice(seat.graveyardCards.indexOf(card), 1)
    seat.graveyardCount = seat.graveyardCards.length
    seat.exileCards ??= []
    linkExiledCard(card, ctx.stackObject)
    seat.exileCards.push(card)
    seat.exileCount = seat.exileCards.length
    ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: card.id, cardName: card.name,
      sourceCardId: sourceId(ctx), reason: 'discard' })
    return undefined
  },
}
