// Ninjutsu, hand/library battlefield entry, discard, and control-exchange marks.

import { getCardRuleDefinition, isBattlefieldEntryProhibitedFromZone } from '../../../card-rules.mjs'
import { canBlockAttacker } from '../../../combat-rules/legality.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasCreatureSubtype,
  isCreature,
} from '../../../rules-characteristics.mjs'
import {
  attachEquipmentToTarget,
  findAvailableBattlefieldPosition,
  putPermanentCardOntoBattlefield,
} from '../../../rules-permanents.mjs'
import {
  applyShelteredValleyEntryReplacement,
  destroyPermanentForRules,
  getRuntimeArray,
  markCardDiscardedThisTurn,
} from '../../../rules-state.mjs'
import { noteLastingControl } from '../../../rules-state/control-effects.mjs'
import { initializeKeywordCounters } from '../../../rules-state/rules-graveyard-returns.mjs'
import { moveCardToExile, moveCardToGraveyard, moveCardToHand } from '../../../table/card-movement.mjs'
import { shuffleCards, shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { removePermanentFromCombat } from '../../combat-restrictions.mjs'
import { copiableCharacteristics } from '../../copy-exceptions.mjs'
import { crewedThisTurn } from '../../damage-history.mjs'
import { opponentsProhibitDiscardOrSacrifice } from '../../domains/planeswalkers-and-loyalty.mjs'
import { placePrintedEntryCounters } from '../../entry-counters.mjs'
import { resolvePlayer } from '../../refs.mjs'
import { string } from '../../schema.mjs'
import { libraryCardOntoBattlefield, sourceId } from './shared.mjs'
import { randomUUID } from 'node:crypto'

export const HAND_AND_ENTRY_MARKS = {
  // Ninjutsu: the creature card named by `card` (from hand, or the command
  // zone with data.fromCommander) enters tapped and attacking
  // data.defenderSeatId at data.x/data.y.
  ninjutsuCreatureEntered: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const data = step.data ?? {}
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    // RV45: it attacks what the returned creature attacked (702.49c); a player, planeswalker or battle that is gone isn't attacked, and
    // the creature enters without attacking (508.4a).
    const anyClaimed = seats.some((seat) => Boolean(seat?.resumeToken))
    const defender = seats.find((seat) => seat.id === data.defenderSeatId && !seat.isEliminated && (!anyClaimed || Boolean(seat.resumeToken)))
    const attacks = defender && (data.defenderCardId === undefined || findBattlefieldCard(seats, data.defenderCardId))
    const isPartnerCommander = data.fromCommander === true && controller?.partnerCommanderCard?.id === step.card
    const card = data.fromCommander === true
      ? (controller?.commanderCard?.id === step.card
        ? controller.commanderCard
        : (isPartnerCommander ? controller.partnerCommanderCard : null))
      : controller?.handCards?.find((item) => item.id === step.card)
    if (!controller || !card || !/\bCreature\b/i.test(card.type_line ?? '')) return undefined
    const keywordCounterError = initializeKeywordCounters(card)
    if (keywordCounterError) return keywordCounterError
    if (data.fromCommander === true) {
      if (isPartnerCommander) controller.partnerCommanderCard = null
      else controller.commanderCard = null
    } else {
      controller.handCards.splice(controller.handCards.indexOf(card), 1)
      controller.handCount = controller.handCards.length
    }
    card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : controller.id
    card.rotation = 90
    card.enteredTurnNumber = turnState.turnNumber
    card.isFlipped = false
    delete card.powerUpUsed
    controller.battlefieldCards.push({ ...card, x: data.x, y: data.y })
    if (attacks) {
      turnState.attackers ??= []
      turnState.attackers.push({ cardId: card.id, defenderSeatId: data.defenderSeatId,
        ...(data.defenderCardId !== undefined ? { defenderCardId: data.defenderCardId } : {}) })
    }
    // B27: the zone it entered from ("when this creature enters from your hand").
    ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: controller.id, cardName: card.name,
      scryfallUri: card.scryfall_uri, sourceZone: data.fromCommander === true ? 'command' : 'hand' })
    return undefined
  },
  // Two blocking creatures (data.firstCardId, data.secondCardId) of one
  // defending player switch the attackers they block, if each could block
  // the other's attackers.
  blockAssignmentsSwitched: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const firstId = step.data?.firstCardId
    const secondId = step.data?.secondCardId
    const first = findBattlefieldCard(seats, firstId)
    const second = findBattlefieldCard(seats, secondId)
    const blockers = turnState.blockers ?? []
    const firstAssignments = blockers.filter((entry) => entry.cardId === firstId)
    const secondAssignments = blockers.filter((entry) => entry.cardId === secondId)
    if (!first || !second || first.seat.id !== second.seat.id || first.seat.id === stackObject.controllerSeatId
      || firstAssignments.length === 0 || secondAssignments.length === 0) return undefined
    const attackerById = new Map((turnState.attackers ?? []).map((attack) => [attack.cardId, attack]))
    const canSwitch = (blocker, assignments) => assignments.every((assignment) => {
      const attack = attackerById.get(assignment.attackerId)
      const attacker = attack && findBattlefieldCard(seats, attack.cardId)
      const defendingSeat = attack && seats.find((seat) => seat.id === attack.defenderSeatId)
      return Boolean(attacker && defendingSeat && canBlockAttacker(seats, turnState, blocker.card, attacker.card, defendingSeat))
    })
    if (!canSwitch(first, secondAssignments) || !canSwitch(second, firstAssignments)) return undefined
    for (const assignment of blockers) {
      if (assignment.cardId === firstId) assignment.cardId = secondId
      else if (assignment.cardId === secondId) assignment.cardId = firstId
    }
    for (const attack of turnState.attackers ?? []) {
      if (!Array.isArray(attack.blockerOrder)) continue
      attack.blockerOrder = attack.blockerOrder.map((cardId) =>
        cardId === firstId ? secondId : cardId === secondId ? firstId : cardId)
    }
    return undefined
  },
  // Exchange control of the controller's data.firstCardId and an opponent's
  // data.secondCardId when they share artifact, creature, or land; then
  // destroy the Auras attached to either.
  controlExchangedAndAttachedAurasDestroyed: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const first = findBattlefieldCard(seats, step.data?.firstCardId)
    const second = findBattlefieldCard(seats, step.data?.secondCardId)
    if (!first || !second || first.card.id === second.card.id
      || first.seat.id !== stackObject.controllerSeatId || second.seat.id === stackObject.controllerSeatId) return undefined
    const firstChars = deriveCardCharacteristics(first.card, turnState.continuousEffects ?? [], seats, turnState)
    const secondChars = deriveCardCharacteristics(second.card, turnState.continuousEffects ?? [], seats, turnState)
    if (firstChars.cantChangeControl === true || secondChars.cantChangeControl === true) return undefined
    const firstTypes = firstChars.typeLine
    const secondTypes = secondChars.typeLine
    if (!['Artifact', 'Creature', 'Land'].some((type) => new RegExp(`\\b${type}\\b`, 'i').test(firstTypes)
      && new RegExp(`\\b${type}\\b`, 'i').test(secondTypes))) return undefined
    const firstSeat = first.seat
    const secondSeat = second.seat
    noteLastingControl(first.card, firstSeat.id, secondSeat.id)
    noteLastingControl(second.card, secondSeat.id, firstSeat.id)
    firstSeat.battlefieldCards.splice(firstSeat.battlefieldCards.indexOf(first.card), 1)
    secondSeat.battlefieldCards.splice(secondSeat.battlefieldCards.indexOf(second.card), 1)
    secondSeat.battlefieldCards.push(first.card)
    firstSeat.battlefieldCards.push(second.card)
    firstSeat.battlefieldCount = firstSeat.battlefieldCards.length
    secondSeat.battlefieldCount = secondSeat.battlefieldCards.length
    removePermanentFromCombat(turnState, first.card.id)
    removePermanentFromCombat(turnState, second.card.id)
    ctx.events.push({ type: 'permanent-control-changed', cardId: first.card.id, previousSeatId: firstSeat.id, seatId: secondSeat.id })
    ctx.events.push({ type: 'permanent-control-changed', cardId: second.card.id, previousSeatId: secondSeat.id, seatId: firstSeat.id })
    for (const seat of seats) {
      for (const aura of [...(seat.battlefieldCards ?? [])]) {
        if (!/\bAura\b/i.test(aura.type_line ?? '') || ![first.card.id, second.card.id].includes(aura.attachedToCardId)) continue
        const destroyed = destroyPermanentForRules(seats, turnState, aura.id)
        if (destroyed?.event) ctx.events.push(destroyed.event)
      }
    }
    return undefined
  },
  // The card named by `card` in the controller's hand, graveyard, or
  // library enters the battlefield; the library is shuffled if it came from
  // there (Gate to the Afterlife).
  ownCardOntoBattlefield: (ctx, step) => {
    const seat = ctx.seats.find((item) => item.id === ctx.stackObject.controllerSeatId && !item.isEliminated)
    if (!seat) return undefined
    const zoneField = ['mainDeck', 'handCards', 'graveyardCards']
      .find((field) => seat[field]?.some((card) => card.id === step.card))
    if (!zoneField) return undefined
    const zone = seat[zoneField]
    const [card] = zone.splice(zone.findIndex((item) => item.id === step.card), 1)
    if (zoneField === 'mainDeck') {
      seat.deckCount = seat.mainDeck.length
      shuffleLibraryForEffect(seat, ctx.events)
    } else if (zoneField === 'handCards') {
      seat.handCount = seat.handCards.length
    } else {
      seat.graveyardCount = seat.graveyardCards.length
    }
    card.ownerSeatId ??= seat.id
    card.isFlipped = false
    card.isMonstrous = false
    card.rotation = 0
    const position = findAvailableBattlefieldPosition(seat)
    card.x = position.x
    card.y = position.y
    seat.battlefieldCards ??= []
    seat.battlefieldCards.push(card)
    seat.battlefieldCount = seat.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: seat.id, ownerSeatId: card.ownerSeatId,
      name: card.name, typeLine: card.type_line, keywords: card.keywords ?? [], tokens: card.tokens ?? [] })
    return undefined
  },
  // The Equipment data.equipmentCardId moves to the control of the player who
  // controls data.targetCardId, unless the source has creature type
  // data.unlessSubtype.
  equipmentToTargetControllerUnlessSourceSubtype: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const data = step.data ?? {}
    const equipment = findBattlefieldCard(seats, data.equipmentCardId)
    const target = findBattlefieldCard(seats, data.targetCardId)
    const sourceCharacteristics = stackObject.cardSnapshot
      ? deriveCardCharacteristics(stackObject.cardSnapshot, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!equipment || !target || equipment.seat.id === target.seat.id
      || hasCreatureSubtype(stackObject.cardSnapshot ?? {}, data.unlessSubtype, sourceCharacteristics)) return undefined
    if (deriveCardCharacteristics(equipment.card, turnState.continuousEffects ?? [], seats, turnState).cantChangeControl === true) {
      return undefined
    }
    const previousSeatId = equipment.seat.id
    const nextSeatId = target.seat.id
    noteLastingControl(equipment.card, previousSeatId, nextSeatId)
    equipment.seat.battlefieldCards.splice(equipment.seat.battlefieldCards.findIndex((card) => card.id === equipment.card.id), 1)
    equipment.seat.battlefieldCount = equipment.seat.battlefieldCards.length
    target.seat.battlefieldCards ??= []
    target.seat.battlefieldCards.push(equipment.card)
    target.seat.battlefieldCount = target.seat.battlefieldCards.length
    removePermanentFromCombat(turnState, equipment.card.id)
    ctx.events.push({ type: 'permanent-control-changed', cardId: equipment.card.id, previousSeatId, seatId: nextSeatId })
    return undefined
  },
  // The library card named by `card` enters the battlefield under its
  // library's player's control (Druidic Satchel's land).
  libraryCardOntoBattlefield: (ctx, step) => {
    const seat = ctx.seats.find((item) => item.mainDeck?.some((card) => card.id === step.card))
    if (!seat) return undefined
    const card = seat.mainDeck.find((item) => item.id === step.card)
    seat.mainDeck.splice(seat.mainDeck.indexOf(card), 1)
    seat.deckCount = seat.mainDeck.length
    const result = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'library')
    if (!result.ok || !result.entered) {
      seat.mainDeck.push(card)
      seat.deckCount = seat.mainDeck.length
      return result.ok ? undefined : result.error
    }
    return undefined
  },
  // The permanent named by `card` returns to its owner's hand; a token
  // returned this way ceases to exist.
  permanentReturnedToOwnersHand: (ctx, step) => {
    const target = findBattlefieldCard(ctx.seats, step.card)
    if (!target) return undefined
    const ownerSeatId = Number.isSafeInteger(target.card.ownerSeatId) ? target.card.ownerSeatId : target.seat.id
    const owner = ctx.seats.find((seat) => seat.id === ownerSeatId)
    if (!owner || !Array.isArray(owner.handCards)) return "The permanent's owner's hand is unavailable."
    const moved = moveCardToHand(ctx.seats, { id: target.card.id, targetSeatId: owner.id })
    if (!moved.ok) return moved.error
    if (target.card.isToken === true) {
      const tokenIndex = owner.handCards.findIndex((card) => card.id === target.card.id)
      if (tokenIndex >= 0) owner.handCards.splice(tokenIndex, 1)
      owner.handCount = owner.handCards.length
    }
    return undefined
  },
  // The library card named by `card` moves to the bottom of its library.
  libraryCardToBottom: (ctx, step) => {
    const seat = ctx.seats.find((item) => item.mainDeck?.some((card) => card.id === step.card))
    if (!seat) return undefined
    const card = seat.mainDeck.find((item) => item.id === step.card)
    seat.mainDeck.splice(seat.mainDeck.indexOf(card), 1)
    seat.mainDeck.unshift(card)
    return undefined
  },
  // The hand card named by `card` goes on top of its holder's library
  // (Jester's Mask).
  handCardPutOnLibraryTop: (ctx, step) => {
    const seat = ctx.seats.find((item) => item.handCards?.some((card) => card.id === step.card))
    if (!seat) return undefined
    const card = seat.handCards.find((item) => item.id === step.card)
    seat.handCards.splice(seat.handCards.indexOf(card), 1)
    seat.handCount = seat.handCards.length
    seat.mainDeck ??= []
    seat.mainDeck.push(card)
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  // The library card named by `card` goes to player data.seatId's hand
  // (Jester's Mask).
  // To data.seatId's hand, or else its library holder's.
  libraryCardToHand: (ctx, step) => {
    const seatId = step.data?.seatId ?? ctx.seats.find((seat) => (seat.mainDeck ?? []).some((card) => card.id === step.card))?.id
    const moved = moveCardToHand(ctx.seats, { id: step.card, targetSeatId: seatId })
    return moved.ok ? undefined : moved.error
  },
  // The land card named by `card` in player data.seatId's hand enters the
  // battlefield under that player's control (tapped with data.tapped). A
  // 'decline' value does nothing. (Horizon lands, Pendant of Prosperity.)
  handLandPutOntoBattlefield: (ctx, step) => {
    const { seats, turnState } = ctx
    const data = step.data ?? {}
    if (step.card === 'decline') return undefined
    const controller = Number.isSafeInteger(data.seatId)
      ? seats.find((seat) => seat.id === data.seatId && !seat.isEliminated)
      : resolvePlayer(ctx, data.player === 'sourceOwner' ? 'sourceOwner' : 'you')
    const handIndex = controller?.handCards?.findIndex((card) => card.id === step.card) ?? -1
    const card = handIndex >= 0 ? controller.handCards[handIndex] : null
    const frontType = (card?.type_line ?? '').split('—', 1)[0]
    if (!card || !/\bLand\b/i.test(frontType) || data.basicLandOnly === true && !/\bBasic\b/i.test(frontType)) {
      return 'The chosen land is no longer in your hand.'
    }
    const entryReplacement = applyShelteredValleyEntryReplacement(seats, turnState, controller.id, card)
    if (!entryReplacement.ok) return entryReplacement.error
    ctx.events.push(...entryReplacement.sacrifices.map((sacrifice) => sacrifice.event))
    controller.handCards.splice(handIndex, 1)
    controller.handCount = controller.handCards.length
    card.ownerSeatId ??= controller.id
    card.isFlipped = false
    card.isTransformed = false
    card.rotation = data.tapped === true ? 90 : 0
    card.enteredTurnNumber = turnState.turnNumber
    delete card.sagaGrantedLandAbilities
    const chapter = placePrintedEntryCounters(seats, turnState, controller, card)
    const position = findAvailableBattlefieldPosition(controller)
    card.x = position.x
    card.y = position.y
    controller.battlefieldCards ??= []
    controller.battlefieldCards.push(card)
    controller.battlefieldCount = controller.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: controller.id, ownerSeatId: card.ownerSeatId,
      name: card.name, scryfallUri: card.scryfall_uri, typeLine: card.type_line,
      ...chapter, keywords: card.keywords ?? [], keywordValues: card.keywordValues,
      tokens: card.tokens ?? [] })
    return undefined
  },
  // The creature card named by `card` in the controller's hand enters the
  // battlefield; the source Equipment attaches to it unless data.attachSource
  // is false. With data.entersTappedAndAttackingIfEnchantment, an enchantment
  // creature enters tapped and attacking data.defendingSeatId (or
  // data.defendingCardId). (Deathrender, Deconstruction Hammer.)
  handCreaturePutOntoBattlefield: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const data = step.data ?? {}
    const equipment = findBattlefieldCard(seats, stackObject.sourceCardId)
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    if (!equipment || !controller || equipment.seat.id !== controller.id) return undefined
    const candidate = controller.handCards?.find((card) => card.id === step.card)
    if (!candidate || !isCreature(candidate, deriveCardCharacteristics(
      candidate, turnState.continuousEffects ?? [], seats, turnState))) return undefined
    controller.handCards.splice(controller.handCards.indexOf(candidate), 1)
    controller.handCount = controller.handCards.length
    candidate.ownerSeatId = Number.isSafeInteger(candidate.ownerSeatId) ? candidate.ownerSeatId : controller.id
    const isEnchantmentCreature = data.entersTappedAndAttackingIfEnchantment === true
      && /\bEnchantment\b/i.test(candidate.type_line ?? '')
    candidate.rotation = isEnchantmentCreature ? 90 : 0
    const position = findAvailableBattlefieldPosition(controller)
    candidate.x = position.x
    candidate.y = position.y
    candidate.enteredTurnNumber = turnState.turnNumber
    controller.battlefieldCards.push(candidate)
    if (data.attachSource !== false) {
      attachEquipmentToTarget(seats, equipment.card, candidate, ctx.events, turnState, stackObject)
    }
    ctx.events.push({ type: 'permanent-entered', cardId: candidate.id, seatId: controller.id,
      cardName: candidate.name, typeLine: candidate.type_line })
    if (isEnchantmentCreature) {
      turnState.attackers ??= []
      turnState.attackers.push({ cardId: candidate.id, defenderSeatId: data.defendingSeatId ?? stackObject.controllerSeatId,
        ...(typeof data.defendingCardId === 'string' ? { defenderCardId: data.defendingCardId } : {}) })
    }
    return undefined
  },
  // The source becomes a copy of the creature named by `card` until end of
  // turn. data: power/toughness overrides, additionalKeywords, addArtifactType,
  // addVehicleSubtype, legendRuleException, targetMustBeNonlegendary,
  // targetMustBeCrewedBySource (Mindlink Mech, copy-a-creature lands).
  sourceCopiesCreature: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const data = step.data ?? {}
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)
    const target = findBattlefieldCard(seats, step.card)
    const current = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const characteristics = target ? copiableCharacteristics(seats, turnState, target.card) : null
    if (!source || !target || !current
      || !/\bCreature\b/i.test(current.typeLine)
      || data.targetMustBeNonlegendary === true && /\bLegendary\b/i.test(current.typeLine)
      || data.targetMustBeCrewedBySource === true
        && !crewedThisTurn(source.card, target.card.id, target.card.battlefieldExits ?? 0)) return undefined
    const [copiedTypePart, copiedSubtypePart = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
    const copiedTypes = new Set(copiedTypePart.trim().split(/\s+/).filter(Boolean))
    const copiedSubtypes = new Set(copiedSubtypePart.trim().split(/\s+/).filter(Boolean))
    if (data.addArtifactType === true) copiedTypes.add('Artifact')
    if (data.addVehicleSubtype === true) copiedSubtypes.add('Vehicle')
    getRuntimeArray(turnState, 'continuousEffects').push({
      id: randomUUID(),
      targetCardId: source.card.id,
      duration: 'untilEndOfTurn',
      layer: 'copy',
      operation: {
        type: 'copyCharacteristics',
        typeLine: `${[...copiedTypes].join(' ')}${copiedSubtypes.size > 0
          ? ` — ${[...copiedSubtypes].join(' ')}` : ''}`,
        power: data.power ?? characteristics.power ?? 0,
        toughness: data.toughness ?? characteristics.toughness ?? 0,
        colors: characteristics.colors ?? [],
        keywords: [...new Set([...(characteristics.keywords ?? []), ...(data.additionalKeywords ?? [])])],
        allCreatureTypes: characteristics.allCreatureTypes === true,
      },
      timestamp: turnState.nextEffectTimestamp ?? 1,
    })
    turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
    if (data.legendRuleException === true) {
      const exceptions = getRuntimeArray(turnState, 'legendRuleExceptionControllerSeatIds')
      if (!exceptions.includes(stackObject.controllerSeatId)) exceptions.push(stackObject.controllerSeatId)
    }
    ctx.events.push({ type: 'permanent-copied', cardId: source.card.id, targetCardId: target.card.id,
      seatId: source.seat.id, cardName: source.card.name })
    return undefined
  },
  // Smelting Vat: of the inspected library cards (data.libraryCardIds), the
  // ones named by `card` (comma-separated, or 'none') enter the battlefield
  // if they are still noncreature artifacts within data.maxManaValue in total;
  // the rest go to the bottom of the library in a random order.
  libraryArtifactsOntoBattlefield: (ctx, step) => {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const library = controller?.mainDeck
    if (!controller || !Array.isArray(library)) return 'The library is unavailable.'
    const inspectedIds = new Set(step.data?.libraryCardIds ?? step.data?.cardIds ?? [])
    const inspected = library.filter((card) => inspectedIds.has(card.id))
    const selectedIds = new Set(step.card && step.card !== 'none' ? String(step.card).split(',') : [])
    const selected = inspected.filter((card) => selectedIds.has(card.id))
    if (selected.length !== selectedIds.size || selected.length > 2 || selected.reduce((total, card) =>
      total + (Number.isSafeInteger(card.cmc) ? card.cmc : 0), 0) > (step.data?.maxManaValue ?? 0)
      || selected.some((card) => {
        const types = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).typeLine
        return !/\bArtifact\b/i.test(types) || /\bCreature\b/i.test(types)
          || isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'library')
      })) return 'The selected cards are no longer eligible for Smelting Vat.'
    for (const card of inspected) {
      const index = library.findIndex((item) => item.id === card.id)
      if (index >= 0) library.splice(index, 1)
    }
    const unselected = inspected.filter((card) => !selectedIds.has(card.id))
    shuffleCards(unselected)
    library.unshift(...unselected)
    controller.deckCount = library.length
    controller.battlefieldCards ??= []
    controller.battlefieldCards.push(...selected)
    controller.battlefieldCount = controller.battlefieldCards.length
    for (const card of selected) ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: controller.id,
      ownerSeatId: card.ownerSeatId ?? controller.id, name: card.name, typeLine: card.type_line })
    return undefined
  },
  // The controller's commander named by `card`, still in the command
  // zone, is put into their hand (Command Beacon).
  commanderToHand: (ctx, step) => {
    const seat = ctx.seats.find((entry) => entry.id === ctx.stackObject.controllerSeatId && !entry.isEliminated)
    if (!seat || (seat.commanderCard?.id !== step.card && seat.partnerCommanderCard?.id !== step.card)) {
      return 'Choose a commander card still in your command zone.'
    }
    const moved = moveCardToHand(ctx.seats, { id: step.card, targetSeatId: seat.id })
    return moved.ok ? undefined : moved.error ?? 'The commander could not be put into your hand.'
  },
  // The hand card named by `card` is discarded (Mox Diamond).
  discardedFromHand: (ctx, step) => {
    const hand = ctx.seats.find((seat) => seat.handCards?.some((entry) => entry.id === step.card))
    const card = hand?.handCards.find((entry) => entry.id === step.card)
    if (!card) return undefined
    const moved = moveCardToGraveyard(ctx.seats, { id: card.id, targetSeatId: hand.id, sourceZone: 'hand' }, { turnState: ctx.turnState })
    if (!moved.ok) return moved.error ?? 'The card could not be discarded.'
    markCardDiscardedThisTurn(ctx.turnState, card.id)
    ctx.events.push({ type: 'card-discarded', seatId: hand.id, cardId: card.id, cardName: card.name,
      typeLine: card.type_line, sourceCardId: sourceId(ctx) })
    return undefined
  },
  // The hand card named by `card` is exiled by its owner (The Forsaken City).
  exiledFromHand: (ctx, step) => {
    const hand = ctx.seats.find((seat) => seat.handCards?.some((entry) => entry.id === step.card))
    if (!hand) return undefined
    const moved = moveCardToExile(ctx.seats, { id: step.card, sourceZone: 'hand', sourceSeatId: hand.id,
      targetSeatId: hand.id })
    return moved.ok ? undefined : moved.error ?? 'The card could not be exiled.'
  },
  // The revealed card named by `card` is discarded from its holder's hand
  // (data.seatId); the discard is caused by an opponent unless that is you.
  // The holder is data.seatId, or else the player whose hand holds the card.
  revealedCardDiscarded: (ctx, step) => {
    const holder = ctx.seats.find((seat) => !seat.isEliminated && (step.data?.seatId !== undefined
      ? seat.id === step.data.seatId : (seat.handCards ?? []).some((card) => card.id === step.card)))
    const revealed = holder?.handCards?.find((card) => card.id === step.card)
    if (!revealed) return 'The revealed card is no longer in that player’s hand.'
    if (opponentsProhibitDiscardOrSacrifice(ctx.seats, ctx.turnState, holder.id, ctx.stackObject.controllerSeatId, getCardRuleDefinition)) {
      return undefined
    }
    const owner = ctx.seats.find((seat) => seat.id === revealed.ownerSeatId) ?? holder
    const moved = moveCardToGraveyard(ctx.seats, { id: revealed.id, targetSeatId: owner.id }, { turnState: ctx.turnState })
    if (!moved.ok) return moved.error
    markCardDiscardedThisTurn(ctx.turnState, revealed.id)
    ctx.events.push({ type: 'card-discarded', seatId: holder.id, cardId: revealed.id, cardName: revealed.name,
      typeLine: revealed.type_line, sourceCardId: sourceId(ctx), causedByOpponent: holder.id !== ctx.stackObject.controllerSeatId })
    return undefined
  },
}
