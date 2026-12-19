// Ninjutsu, unearth, linked-exile return, discard, graveyard, and escape marks.

import { noteLastingControl } from '../../../rules-state/control-effects.mjs'
import { copiableCharacteristics } from '../../copy-exceptions.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasCreatureSubtype, hasKeyword, isCreature, restoreAwakenedLandCharacteristics } from '../../../rules-characteristics.mjs'
import { adjustPermanentCounter, getCounterAmount, getPermanentCounterTypes } from '../../../rules-state/rules-counters.mjs'
import { applyShelteredValleyEntryReplacement, clearCardAttachments, countBattlefieldExit, destroyPermanentForRules, getRuntimeArray, markCardDiscardedThisTurn, sacrificePermanentForRules } from '../../../rules-state.mjs'
import { shuffleCards, shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { canBlockAttacker } from '../../../combat-rules/legality.mjs'
import { returnExiledCardToBattlefield } from '../../../rules-state/rules-linked-exile.mjs'
import { getCardRuleDefinition, isBattlefieldEntryProhibitedFromZone, isHistoricCard } from '../../../card-rules.mjs'
import { moveCardToBattlefield, moveCardToExile, moveCardToGraveyard, moveCardToHand } from '../../../table/card-movement.mjs'
import { applyEntryBloodthirst, attachEquipmentToTarget, bloodthirstCounterAmount, findAvailableBattlefieldPosition, putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { initializeKeywordCounters } from '../../../rules-state/rules-graveyard-returns.mjs'
import { randomUUID } from 'node:crypto'
import { crewedThisTurn } from '../../damage-history.mjs'
import { placePrintedEntryCounters } from '../../entry-counters.mjs'
import { evaluateQuantity } from '../../quantities.mjs'
import { resolvePlayer } from '../../refs.mjs'
import { string } from '../../schema.mjs'
import { loseGameProgram } from '../../common-programs.mjs'
import { INSTANT_OR_SORCERY, CREATURE_CARD, turn, sourceId, pushWhileAttachedCopy, libraryCardOntoBattlefield } from './shared.mjs'
import { linkExiledCard, noteExileViewer, clearExileState } from '../../exile-and-escape-helpers.mjs'
import { linkHiddenCard } from '../../hideaway.mjs'
import { sameGraveyardObject } from '../../source-object.mjs'

export const GRAVEYARD_AND_EXILE_MARKS = {
  // Ninjutsu: the creature card named by `card` (from hand, or the command
  // zone with data.fromCommander) enters tapped and attacking
  // data.defenderSeatId at data.x/data.y.
  ninjutsuCreatureEntered: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const data = step.data ?? {}
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    // RV45: it attacks what the returned creature attacked (702.49c); a player, planeswalker or battle that is gone isn't attacked, and
    // the creature enters without attacking (508.4a).
    const defender = seats.find((seat) => seat.id === data.defenderSeatId && seat.resumeToken && !seat.isEliminated)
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
  // Unearth: the creature card named by `card` returns from its graveyard
  // under the controller's control with haste; it is exiled at end of turn.
  unearthed: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const owner = seats.find((seat) => seat.graveyardCards?.some((card) => card.id === step.card))
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const card = owner?.graveyardCards.find((item) => item.id === step.card)
    // V5H: any permanent card ("each artifact card in your graveyard has unearth"), not only a creature card.
    if (!owner || !controller || !card || !/\b(Creature|Artifact|Enchantment|Land|Planeswalker|Battle)\b/i.test(String(card.type_line ?? '').split('//', 1)[0])
      || isBattlefieldEntryProhibitedFromZone(seats, card, 'graveyard')) return undefined
    const keywordCounterError = initializeKeywordCounters(card)
    if (keywordCounterError) return keywordCounterError
    owner.graveyardCards.splice(owner.graveyardCards.indexOf(card), 1)
    owner.graveyardCount = owner.graveyardCards.length
    card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : owner.id
    card.rotation = 0
    card.enteredTurnNumber = turnState.turnNumber
    card.unearthThisTurn = true
    card.unearthControllerSeatId = controller.id
    card.unearthTurnNumber = turnState.turnNumber
    const characteristics = () => deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    if (!hasKeyword(characteristics(), 'Haste')) {
      card.keywords = [...(card.keywords ?? []), 'Haste']
      card.unearthGrantedHaste = true
    }
    if (hasKeyword(characteristics(), 'Echo')) card.echoDue = true
    const position = findAvailableBattlefieldPosition(controller)
    delete card.powerUpUsed
    controller.battlefieldCards.push({ ...card, ...position, rotation: 0 })
    ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: controller.id, cardName: card.name,
      scryfallUri: card.scryfall_uri })
    return undefined
  },
  // Unearth's end-of-turn exile of the permanent named by `card`.
  unearthedExiled: (ctx, step) => {
    const { seats } = ctx
    const target = findBattlefieldCard(seats, step.card)
    if (!target || target.card.unearthThisTurn !== true) return undefined
    restoreAwakenedLandCharacteristics(target.card)
    clearCardAttachments(seats, target.card.id)
    target.seat.battlefieldCards.splice(target.seat.battlefieldCards.indexOf(target.card), 1)
    countBattlefieldExit(target.card)
    const ownerSeatId = Number.isSafeInteger(target.card.ownerSeatId) ? target.card.ownerSeatId : target.seat.id
    const owner = seats.find((seat) => seat.id === ownerSeatId) ?? target.seat
    if (target.card.unearthGrantedHaste) {
      target.card.keywords = target.card.keywords.filter((keyword) => keyword.toLocaleLowerCase('en') !== 'haste')
    }
    for (const field of ['unearthGrantedHaste', 'unearthThisTurn', 'unearthControllerSeatId', 'unearthTurnNumber',
      'blitzDeathDraw', 'blitzSacrificeTurnNumber', 'blitzHasteUntilTurnEnd', 'dashHasteUntilTurnEnd',
      'dashReturnTurnNumber', 'riotHasteUntilTurnEnd']) delete target.card[field]
    owner.exileCards ??= []
    owner.exileCards.push(target.card)
    owner.exileCount = owner.exileCards.length
    return undefined
  },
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
      .find((card) => card.exiledWithCardId === stackObject.sourceCardId && card.isToken !== true
        && isCreature(card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)))
    if (!equipment || !attached || !exiled) return undefined
    pushWhileAttachedCopy(turnState, equipment.card.id, attached.card.id,
      deriveCardCharacteristics(exiled, turnState.continuousEffects ?? [], seats, turnState))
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
    const creature = linked.find(({ card }) => /\bCreature\b/i.test(card.type_line ?? ''))
    if (!creature) return undefined
    const owner = seats.find((seat) => seat.id === creature.card.ownerSeatId) ?? creature.seat
    creature.seat.exileCards.splice(creature.seat.exileCards.indexOf(creature.card), 1)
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
      entry.seat.exileCards.splice(entry.seat.exileCards.indexOf(entry.card), 1)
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
    return undefined
  },
  // The nontoken nonland card named by `card` in the controller's graveyard
  // is exiled with two time counters and gains suspend.
  graveyardCardSuspendedWithTwoTimeCounters: (ctx, step) => {
    const graveyard = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId
      && seat.graveyardCards?.some((card) => card.id === step.card))
    const card = graveyard?.graveyardCards.find((item) => item.id === step.card)
    if (!graveyard || !card || card.isToken === true || /\bLand\b/i.test(card.type_line ?? '')) return undefined
    graveyard.graveyardCards.splice(graveyard.graveyardCards.indexOf(card), 1)
    graveyard.graveyardCount = graveyard.graveyardCards.length
    graveyard.exileCards ??= []
    card.timeCounters = 2
    card.suspendInExile = true
    card.suspendControllerSeatId = ctx.stackObject.controllerSeatId
    card.suspendReadyToCast = false
    card.suspendGrantedInExile = !(card.keywords ?? []).some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'suspend')
    graveyard.exileCards.push(card)
    ctx.events.push({ type: 'card-exiled', cardId: card.id, seatId: graveyard.id, sourceCardId: sourceId(ctx) },
      { type: 'suspend-applied', cardId: card.id, seatId: graveyard.id, timeCounters: 2 })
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
    const typesOf = (entry) => deriveCardCharacteristics(entry.card, turnState.continuousEffects ?? [], seats, turnState).typeLine
    const firstTypes = typesOf(first)
    const secondTypes = typesOf(second)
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
  // The card named by `card`, exiled with the source, returns to its
  // owner's hand (Bag of Devouring).
  linkedExileCardReturnedToHand: (ctx, step) => {
    const sourceCardId = step.data?.sourceCardId ?? sourceId(ctx)
    const exileSeat = ctx.seats.find((seat) => !seat.isEliminated && seat.exileCards?.some((card) =>
      card.id === step.card && card.exiledWithCardId === sourceCardId && card.isToken !== true))
    if (!exileSeat) return 'A selected card is no longer exiled with Bag of Devouring.'
    const card = exileSeat.exileCards.find((item) => item.id === step.card)
    const owner = ctx.seats.find((seat) => seat.id === card.ownerSeatId) ?? exileSeat
    const moved = moveCardToHand(ctx.seats, { id: card.id, targetSeatId: owner.id })
    if (!moved.ok) return moved.error
    delete card.exiledWithCardId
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
      .filter((card) => card.exiledWithCardId === stackObject.sourceCardId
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
    equipment.seat.battlefieldCards.splice(equipment.seat.battlefieldCards.findIndex((card) => card.id === equipment.card.id), 1)
    equipment.seat.battlefieldCount = equipment.seat.battlefieldCards.length
    target.seat.battlefieldCards.push(equipment.card)
    target.seat.battlefieldCount = target.seat.battlefieldCards.length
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
  // The graveyard card named by `card` goes on top of its graveyard
  // owner's library (Lodestone Bauble).
  graveyardCardPutOnLibraryTop: (ctx, step) => {
    const seat = ctx.seats.find((item) => item.graveyardCards?.some((card) => card.id === step.card))
    if (!seat) return undefined
    const card = seat.graveyardCards.find((item) => item.id === step.card)
    seat.graveyardCards.splice(seat.graveyardCards.indexOf(card), 1)
    seat.graveyardCount = seat.graveyardCards.length
    seat.mainDeck ??= []
    seat.mainDeck.push(card)
    seat.deckCount = seat.mainDeck.length
    return undefined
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
  // Undying and persist: the nontoken creature card named by `card` returns
  // from its graveyard to the battlefield under its owner's control with a
  // +1/+1 or -1/-1 counter (data.counterType: 'plusOne' or 'minusOne').
  returnedWithCounter: (ctx, step) => {
    const { seats, turnState } = ctx
    const counterType = step.data?.counterType
    const graveyard = seats.find((seat) => seat.graveyardCards?.some((card) => card.id === step.card))
    const card = graveyard?.graveyardCards.find((item) => item.id === step.card)
    if (!graveyard || !card || card.isToken === true || !CREATURE_CARD.test(card.type_line ?? '')
      || isBattlefieldEntryProhibitedFromZone(seats, card, 'graveyard')) return undefined
    const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : graveyard.id
    const owner = seats.find((seat) => seat.id === ownerSeatId && !seat.isEliminated)
    if (!owner) return undefined
    const bloodthirst = bloodthirstCounterAmount(card, owner.id, seats, turnState)
    if (!bloodthirst.ok) return bloodthirst.error
    graveyard.graveyardCards.splice(graveyard.graveyardCards.indexOf(card), 1)
    graveyard.graveyardCount = graveyard.graveyardCards.length
    owner.battlefieldCards ??= []
    const position = findAvailableBattlefieldPosition(owner)
    const returnedCard = {
      ...card, powerUpUsed: false, ownerSeatId, isFlipped: false, isTransformed: false, rotation: 0,
      x: position.x, y: position.y, enteredTurnNumber: turnState.turnNumber, damageMarked: 0,
      deathtouchDamageMarked: false,
      plusOneCounters: counterType === 'plusOne' ? 1 : 0,
      minusOneCounters: counterType === 'minusOne' ? 1 : 0,
      showPlusOneCounters: counterType === 'plusOne',
      isRenowned: false,
    }
    const keywordCounterError = initializeKeywordCounters(returnedCard)
    if (keywordCounterError) return keywordCounterError
    applyEntryBloodthirst(returnedCard, bloodthirst.amount, owner, ctx.events, ctx.seats, ctx.turnState)
    owner.battlefieldCards.push(returnedCard)
    ctx.events.push({ type: 'permanent-entered', cardId: returnedCard.id, seatId: owner.id, cardName: returnedCard.name,
      scryfallUri: returnedCard.scryfall_uri })
    ctx.events.push({ type: 'creature-returned', cardId: returnedCard.id, seatId: owner.id,
      counterType: counterType === 'plusOne' ? '+1/+1' : '-1/-1' })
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
  // The creature card named by `card` in any graveyard enters the battlefield
  // under the controller's control; when it dies, its owner loses the game
  // (The Deck of Many Things).
  graveyardCreatureStolenOwnerLosesOnDeath: (ctx, step) => {
    const chooser = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const owner = ctx.seats.find((seat) => seat.graveyardCards?.some((card) => card.id === step.card))
    const card = owner?.graveyardCards?.find((item) => item.id === step.card)
    if (!chooser || !card || !isCreature(card, deriveCardCharacteristics(
      card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState))
      || isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'graveyard')) {
      return 'That creature card cannot enter the battlefield from its graveyard.'
    }
    card.ownerSeatId ??= owner.id
    card.copiedTriggeredAbilities = [...(card.copiedTriggeredAbilities ?? []), {
      eventType: 'creature-died', triggerFromGraveyard: true,
      filterCardId: 'sourceCard', instructions: [loseGameProgram(owner.id)],
    }]
    const moved = moveCardToBattlefield(ctx.seats, { id: card.id, targetSeatId: chooser.id, sourceZone: 'graveyard',
      x: card.x ?? 0, y: card.y ?? 0 })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-moved', cardId: card.id, cardName: card.name, fromZone: 'graveyard',
      toZone: 'battlefield', fromSeatId: owner.id, seatId: chooser.id, sourceCardId: sourceId(ctx) })
    return undefined
  },
  // The card named by `card` is discarded if it is in a hand, or
  // sacrificed if it is a permanent (Possessed Portal).
  discardedOrSacrificed: (ctx, step) => {
    const hand = ctx.seats.find((seat) => seat.handCards?.some((entry) => entry.id === step.card))
    const handCard = hand?.handCards.find((entry) => entry.id === step.card)
    if (handCard) {
      const owner = ctx.seats.find((seat) => seat.id === handCard.ownerSeatId) ?? hand
      const moved = moveCardToGraveyard(ctx.seats, { id: handCard.id, targetSeatId: owner.id, sourceZone: 'hand' }, { turnState: ctx.turnState })
      if (!moved.ok) return moved.error ?? 'The card could not be discarded.'
      markCardDiscardedThisTurn(ctx.turnState, handCard.id)
      ctx.events.push({ type: 'card-discarded', seatId: hand.id, cardId: handCard.id, cardName: handCard.name,
        typeLine: handCard.type_line, causedByOpponent: hand.id !== ctx.stackObject.controllerSeatId })
      return undefined
    }
    if (!findBattlefieldCard(ctx.seats, step.card)) return undefined
    const sacrificed = sacrificePermanentForRules(ctx.seats, ctx.turnState, step.card)
    if (sacrificed) ctx.events.push(sacrificed.event)
    return undefined
  },
  // The graveyard card named by `card` (any graveyard).
  jumpStart: (ctx, step) => {
    const card = ctx.seats.flatMap((seat) => seat.graveyardCards ?? []).find((entry) => entry.id === step.card)
    if (!card || step.value === 'instantOrSorcery' && !INSTANT_OR_SORCERY.test(card.type_line ?? '')) return undefined
    card.jumpStartUntilTurnNumber = turn(ctx)
    ctx.events.push({ type: 'jump-start-granted', cardId: card.id, cardName: card.name })
    return undefined
  },
  // The graveyard card named by `card` returns to its owner's hand (Soulshift).
  returnedToHand: (ctx, step) => {
    const graveyard = ctx.seats.find((seat) => seat.graveyardCards?.some((entry) => entry.id === step.card))
    if (!graveyard) return undefined
    const moved = moveCardToHand(ctx.seats, { id: step.card, targetSeatId: graveyard.id })
    return moved.ok ? undefined : moved.error ?? 'The card could not be returned to hand.'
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
  // The graveyard card named by `card` is exiled by its owner (Recover,
  // Scrabbling Claws).
  exiledFromGraveyard: (ctx, step) => {
    const graveyard = ctx.seats.find((seat) => seat.graveyardCards?.some((entry) => entry.id === step.card))
    const card = graveyard?.graveyardCards.find((entry) => entry.id === step.card)
    if (!card) return undefined
    const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: graveyard.id,
      targetSeatId: graveyard.id })
    if (!moved.ok) return moved.error ?? 'The card could not be exiled.'
    ctx.events.push({ type: 'card-exiled', seatId: graveyard.id, cardId: card.id, cardName: card.name,
      sourceCardId: sourceId(ctx) })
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
      .find(({ card }) => card.id === step.card && card.exiledWithCardId === sourceId(ctx)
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
      .filter(({ card }) => card.exiledWithCardId === sourceId(ctx))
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
  // The nontoken creature card named by `card` is exiled from its owner's
  // graveyard (reported as creature-exiled).
  graveyardCreatureExiled: (ctx, step) => {
    const owner = ctx.seats.find((seat) => seat.graveyardCards?.some((entry) => entry.id === step.card))
    const card = owner?.graveyardCards.find((entry) => entry.id === step.card)
    if (!card || card.isToken === true || !CREATURE_CARD.test(card.type_line ?? '')) return undefined
    const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: owner.id,
      targetSeatId: owner.id })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'creature-exiled', cardId: card.id, cardName: card.name, seatId: owner.id,
      ownerSeatId: owner.id, sourceCardId: sourceId(ctx) })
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
  // The revealed card named by `card` is discarded from its holder's hand
  // (data.seatId); the discard is caused by an opponent unless that is you.
  // The holder is data.seatId, or else the player whose hand holds the card.
  revealedCardDiscarded: (ctx, step) => {
    const holder = ctx.seats.find((seat) => !seat.isEliminated && (step.data?.seatId !== undefined
      ? seat.id === step.data.seatId : (seat.handCards ?? []).some((card) => card.id === step.card)))
    const revealed = holder?.handCards?.find((card) => card.id === step.card)
    if (!revealed) return 'The revealed card is no longer in that player’s hand.'
    const owner = ctx.seats.find((seat) => seat.id === revealed.ownerSeatId) ?? holder
    const moved = moveCardToGraveyard(ctx.seats, { id: revealed.id, targetSeatId: owner.id }, { turnState: ctx.turnState })
    if (!moved.ok) return moved.error
    markCardDiscardedThisTurn(ctx.turnState, revealed.id)
    ctx.events.push({ type: 'card-discarded', seatId: holder.id, cardId: revealed.id, cardName: revealed.name,
      typeLine: revealed.type_line, sourceCardId: sourceId(ctx), causedByOpponent: holder.id !== ctx.stackObject.controllerSeatId })
    return undefined
  },
  // Urza's Tome: the chosen card is a card in your hand (discarded) or a
  // historic card in your graveyard (exiled).
  discardOrExileHistoric: (ctx, step) => {
    const chooser = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    if (!chooser) return undefined
    const graveyardCard = chooser.graveyardCards?.find((card) => card.id === step.card)
    if (graveyardCard) {
      if (!isHistoricCard(graveyardCard)) return 'Only a historic card in your graveyard can be exiled this way.'
      const moved = moveCardToExile(ctx.seats, { id: graveyardCard.id, sourceZone: 'graveyard', sourceSeatId: chooser.id,
        targetSeatId: chooser.id })
      if (!moved.ok) return moved.error
      ctx.events.push({ type: 'card-exiled', seatId: chooser.id, cardId: graveyardCard.id, cardName: graveyardCard.name,
        sourceCardId: sourceId(ctx), reason: 'Urza’s Tome' })
      return undefined
    }
    const handCard = chooser.handCards?.find((card) => card.id === step.card)
    if (!handCard) return undefined
    const owner = ctx.seats.find((seat) => seat.id === handCard.ownerSeatId) ?? chooser
    const moved = moveCardToGraveyard(ctx.seats, { id: handCard.id, targetSeatId: owner.id, sourceZone: 'hand' }, { turnState: ctx.turnState })
    if (!moved.ok) return moved.error
    markCardDiscardedThisTurn(ctx.turnState, handCard.id)
    ctx.events.push({ type: 'card-discarded', seatId: chooser.id, cardId: handCard.id, cardName: handCard.name,
      typeLine: handCard.type_line, sourceCardId: sourceId(ctx) })
    return undefined
  },
  // The nontoken creature card named by `card` in the controller's graveyard
  // returns to the battlefield under its owner's control (The Falcon).
  graveyardCreatureReturned: (ctx, step) => {
    const graveyard = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const card = graveyard?.graveyardCards?.find((entry) => entry.id === step.card)
    if (!card || card.isToken === true || !CREATURE_CARD.test(card.type_line ?? '')
      || isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'graveyard')) {
      return 'Choose a creature card still in your graveyard.'
    }
    const owner = ctx.seats.find((seat) => seat.id === card.ownerSeatId) ?? graveyard
    graveyard.graveyardCards.splice(graveyard.graveyardCards.indexOf(card), 1)
    graveyard.graveyardCount = graveyard.graveyardCards.length
    owner.battlefieldCards ??= []
    owner.battlefieldCards.push(card)
    owner.battlefieldCount = owner.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: owner.id, ownerSeatId: owner.id,
      cardName: card.name, typeLine: card.type_line, sourceZone: 'graveyard' })
    return undefined
  },
  // The graveyard card named by `card` returns to its owner's hand.
  // The named card, or with value 'source' the ability's source card.
  graveyardCardToHand: (ctx, step) => {
    const cardId = step.value === 'source' ? sourceId(ctx) : step.card
    if (step.value === 'source' && !sameGraveyardObject(ctx)) return undefined
    const owner = ctx.seats.find((seat) => (seat.graveyardCards ?? []).some((entry) => entry.id === cardId))
    if (!owner) return undefined
    const returned = owner.graveyardCards.find((entry) => entry.id === cardId)
    const moved = moveCardToHand(ctx.seats, { id: cardId, targetSeatId: owner.id })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-moved', cardId: returned.id, cardName: returned.name,
      ownerSeatId: owner.id, from: 'graveyard', to: 'hand' })
    return undefined
  },
  // Confession Dial: a nontoken legendary creature card in the controller's
  // graveyard gains escape.
  confessionDialEscape: (ctx, step) => {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const card = controller?.graveyardCards?.find((candidate) => candidate.id === step.card && candidate.isToken !== true)
    if (!card || !/\bLegendary\b/i.test(card.type_line ?? '') || !CREATURE_CARD.test(card.type_line ?? '')) {
      return step.error ?? 'Confession Dial needs a legendary creature card to grant Escape.'
    }
    card.confessionDialEscapePermission = true
    card.confessionDialEscapeGrantedTurnNumber = turn(ctx)
    return undefined
  },
  // Each nontoken creature card in the player's graveyard.
  grimCaptainEscape: (ctx, step) => {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return step.error ?? 'That player is no longer in the game.'
    for (const card of seat.graveyardCards ?? []) {
      if (card.isToken === true || !CREATURE_CARD.test(card.type_line ?? '')) continue
      card.grimCaptainEscapePermission = true
      card.grimCaptainEscapeGrantedTurnNumber = turn(ctx)
    }
    return undefined
  },
}
