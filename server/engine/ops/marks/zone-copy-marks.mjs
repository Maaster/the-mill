// Library inspection, hand/exile imprint, clone/copy, and equipment/aura/token marks.

import { noteLastingControl } from '../../../rules-state/control-effects.mjs'
import { putCardIntoGraveyard, putCardsIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { builtTokenSpec } from '../../object-characteristics.mjs'

import { copiableCharacteristics } from '../../copy-exceptions.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasCreatureSubtype, isCreature, restoreAwakenedLandCharacteristics } from '../../../rules-characteristics.mjs'
import { adjustPermanentCounter, getCounterAmount, getCounterProperty } from '../../../rules-state/rules-counters.mjs'
import { clearCardAttachments, countBattlefieldExit, changeLifeTotalForRules, exilePermanentForRules, getRuntimeArray, markCardDiscardedThisTurn, sacrificePermanentForRules } from '../../../rules-state.mjs'
import { shuffleCards, shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { getAdditionalPlusOneCounters } from '../../../rules-state/counter-replacements.mjs'
import { returnExiledCardToBattlefield, returnLinkedExileCards } from '../../../rules-state/rules-linked-exile.mjs'
import { canReplaceDiscardWithLibraryTop, discardFromHandForRules } from '../../../rules-state/rules-discard.mjs'
import { getCardTriggers, isBattlefieldEntryProhibitedFromZone } from '../../../card-rules.mjs'
import { moveCardToBattlefield, moveCardToExile, moveCardToGraveyard, moveCardToHand } from '../../../table/card-movement.mjs'
import { applyEntryBloodthirst, attachEquipmentToTarget, bloodthirstCounterAmount, clearAttachedEquipmentModifiers, canAuraEnchantCreature, createKeywordCopyToken, findAvailableBattlefieldPosition, putFaceDownCardOntoBattlefield, returnAugmentCardToHand } from '../../../rules-permanents.mjs'
import { randomUUID } from 'node:crypto'
import { amass } from '../../divided-and-entry-counters.mjs'
import { string } from '../../schema.mjs'
import { grantCantBeCountered } from '../../../rules-stack/rules-stack-copies.mjs'
import { tapControlProgram } from '../../common-programs.mjs'
import { turn, sourceId, libraryCardOntoBattlefield } from './shared.mjs'
import { linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { recordExploitPairThisTurn } from '../../domains/turn-event-tracking.mjs'

export const ZONE_AND_COPY_MARKS = {
  // Look at the top cards: the inspected cards (data.cardIds) of player
  // data.seatId leave the library; the chosen card (data.selectedCardIds) goes
  // back on top (data.placeSelectedOnTop) or into the hand, and the rest are
  // exiled (data.exileUnselected) or put on the bottom, shuffled unless
  // data.shuffleRemainder is false.
  lookAtTopCardsResolved: (ctx, step) => {
    const { seats, stackObject } = ctx
    const firstId = step.data?.cardIds?.[0]
    const seat = seats.find((item) => !item.isEliminated && (step.data?.seatId !== undefined
      ? item.id === step.data.seatId : (item.mainDeck ?? []).some((card) => card.id === firstId)))
    const library = seat?.mainDeck
    if (!seat || !Array.isArray(library)) return 'The library is unavailable.'
    const inspectedIds = new Set(step.data?.cardIds ?? [])
    const topCards = library.filter((card) => inspectedIds.has(card.id))
    const selectedId = step.data?.selectedCardIds?.[0]
    const selectedIndex = topCards.findIndex((card) => card.id === selectedId)
    const [selected] = selectedIndex < 0 ? [null] : topCards.splice(selectedIndex, 1)
    if (step.data?.placeSelectedOnTop === true && !selected) return 'Choose a card to put on top of the library.'
    seat.mainDeck = library.filter((card) => !inspectedIds.has(card.id))
    const exile = (withTypeLine) => {
      seat.exileCards ??= []
      for (const card of topCards) {
        card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
        seat.exileCards.push(card)
        ctx.events.push({ type: 'card-exiled', cardId: card.id, seatId: seat.id, sourceCardId: stackObject.sourceCardId,
          ...(withTypeLine ? { typeLine: card.type_line } : {}) })
      }
      seat.exileCount = seat.exileCards.length
    }
    if (step.data?.placeSelectedOnTop === true) {
      seat.mainDeck.push(selected)
      exile(false)
    } else if (step.data?.exileUnselected === true) {
      exile(true)
    } else {
      if (step.data?.shuffleRemainder !== false) shuffleCards(topCards)
      seat.mainDeck.unshift(...topCards)
    }
    seat.deckCount = seat.mainDeck.length
    if (selected && step.data?.placeSelectedOnTop !== true) {
      seat.handCards ??= []
      seat.handCards.push(selected)
      seat.handCount = seat.handCards.length
      ctx.events.push({ type: 'card-revealed-into-hand', seatId: seat.id, cardId: selected.id, cardName: selected.name,
        sourceCardId: stackObject.sourceCardId })
    }
    return undefined
  },
  // Library selection: the chosen library cards (data.selectedCardIds) of
  // player data.seatId (default: the controller) go to data.destination ('hand', 'exile', or
  // 'libraryTop', where they stay) and are revealed.
  librarySelectedCardsMoved: (ctx, step) => {
    const seatId = step.data?.seatId ?? ctx.stackObject.controllerSeatId
    const seat = ctx.seats.find((item) => item.id === seatId && !item.isEliminated)
    if (!seat) return undefined
    const destination = step.data?.destination ?? 'hand'
    for (const cardId of step.data?.selectedCardIds ?? []) {
      const card = seat.mainDeck?.find((item) => item.id === cardId)
      if (!card) continue
      if (destination === 'exile') {
        if (step.data?.freeCastPermission === true) {
          card.landImpulsePermission = { controllerSeatId: seat.id, sourceCardId: ctx.stackObject.sourceCardId ?? '',
            kind: 'play', duration: 'endOfCurrentTurn', grantedAtTurnNumber: ctx.turnState.turnNumber, free: true }
        }
        const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'library', sourceSeatId: seat.id, targetSeatId: seat.id })
        if (!moved.ok) return moved.error
      } else if (destination === 'hand') {
        const moved = moveCardToHand(ctx.seats, { id: card.id, targetSeatId: seat.id })
        if (!moved.ok) return moved.error
      }
      ctx.events.push({ type: 'card-revealed', seatId: seat.id, cardName: card.name, destination })
    }
    return undefined
  },
  // Library selection: the inspected cards (data.cardIds) still in player
  // data.seatId's (default: the controller's) library, other than the cards bound to data.keep, go to the
  // graveyard (data.remainingDestination) or the bottom of the library: in
  // the chosen order (data.selectedCardIds, bottom first) when data.ordered,
  // otherwise in a random order.
  libraryInspectedRemainder: (ctx, step) => {
    const seatId = step.data?.seatId ?? ctx.stackObject.controllerSeatId
    const seat = ctx.seats.find((item) => item.id === seatId && !item.isEliminated)
    if (!seat || !Array.isArray(seat.mainDeck)) return undefined
    const kept = ctx.bindings?.[step.data?.keep]
    const keptIds = new Set((Array.isArray(kept) ? kept : kept ? [kept] : []).map((entry) => entry?.cardId))
    const inspected = new Set((step.data?.cardIds ?? []).filter((id) => !keptIds.has(id)))
    const remaining = seat.mainDeck.filter((card) => inspected.has(card.id))
    if (remaining.length === 0) return undefined
    seat.mainDeck = seat.mainDeck.filter((card) => !inspected.has(card.id))
    if (step.data?.remainingDestination === 'graveyard') {
      putCardsIntoGraveyard(seat, remaining, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
    } else if (step.data?.ordered === true) {
      const order = step.data?.selectedCardIds ?? []
      const ordered = [...order.map((id) => remaining.find((card) => card.id === id)).filter(Boolean),
        ...remaining.filter((card) => !order.includes(card.id))]
      seat.mainDeck.unshift(...ordered)
    } else {
      shuffleCards(remaining)
      seat.mainDeck.unshift(...remaining)
    }
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  // The library card named by `card` (player data.seatId's library) enters the
  // battlefield tapped under that player's control.
  // The library is data.seatId's, or else the one holding the card.
  libraryCardOntoBattlefieldTapped: (ctx, step) => {
    const seat = ctx.seats.find((item) => !item.isEliminated && (step.data?.seatId !== undefined ? item.id === step.data.seatId
      : (item.mainDeck ?? []).some((card) => card.id === step.card)))
    return libraryCardOntoBattlefield(ctx, seat, step.card, { tapped: true })
  },
  // The top card of player data.librarySeatId's library is exiled under the
  // controller (Mishra's Research Desk).
  libraryTopExiledToController: (ctx, step) => {
    const { seats, stackObject } = ctx
    // data.librarySeatId: a seat id, or 'controller' (the resolving object's controller).
    const librarySeatId = step.data?.librarySeatId === 'controller' ? stackObject.controllerSeatId : step.data?.librarySeatId
    const libraryOwner = seats.find((seat) => seat.id === librarySeatId && !seat.isEliminated)
    const card = libraryOwner?.mainDeck?.at(-1)
    if (!card) return undefined
    card.ownerSeatId ??= libraryOwner.id
    const moved = moveCardToExile(seats, { id: card.id, sourceZone: 'library', sourceSeatId: libraryOwner.id,
      targetSeatId: stackObject.controllerSeatId })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-exiled', seatId: stackObject.controllerSeatId, cardId: card.id, cardName: card.name,
      sourceCardId: stackObject.sourceCardId })
    return undefined
  },
  // The controller may play the exiled card named by `card` until the end of
  // their next turn.
  playableUntilEndOfNextTurn: (ctx, step) => {
    const card = ctx.seats.flatMap((seat) => seat.exileCards ?? []).find((item) => item.id === step.card)
    if (!card) return undefined
    card.landImpulsePermission = { controllerSeatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId ?? '', kind: 'play', duration: 'endOfNextTurn',
      grantedAtTurnNumber: ctx.turnState.turnNumber }
    return undefined
  },
  // Coalition Relic: all charge counters are removed from the permanent named
  // by `card` (the count is set to 0).
  // `card`: a permanent id, or 'source'.
  chargeCountersCleared: (ctx, step) => {
    const source = findBattlefieldCard(ctx.seats, step.card === 'source' ? ctx.stackObject.sourceCardId : step.card)
    const amount = source ? getCounterAmount(source.card, 'charge') : 0
    if (!source || amount <= 0) return undefined
    source.card[getCounterProperty('charge')] = 0
    source.card.showChargeCounters = false
    ctx.events.push({ type: 'counter-removed', cardId: source.card.id, seatId: source.seat.id, counterType: 'charge', amount })
    return undefined
  },
  // The creature named by `card` is exiled, linked to the source, which
  // returns its linked cards when it leaves (Foreboding Steamboat).
  creatureExiledUntilSourceLeaves: (ctx, step) => {
    const { seats, stackObject } = ctx
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)
    const creature = findBattlefieldCard(seats, step.card)
    if (!source || !creature) return undefined
    // The common battlefield exile (counters, attachments, tokens, events).
    const exiled = exilePermanentForRules(seats, ctx.turnState, creature.card.id)
    if (!exiled) return undefined
    const exiledCard = seats.flatMap((seat) => seat.exileCards ?? []).find((item) => item.id === creature.card.id)
    if (exiledCard && exiledCard.isToken !== true) exiledCard.exiledWithCardId = source.card.id
    source.card.returnLinkedExileOnLeave = true
    ctx.events.push({ ...exiled.event, sourceCardId: source.card.id })
    return undefined
  },
  // A card exiled with data.sourceCardId, named by `card`, goes to its
  // owner's graveyard.
  // `data.sourceCardId`: a card id, or 'source'.
  linkedExileCardToGraveyard: (ctx, step) => {
    const sourceCardId = step.data?.sourceCardId === 'source' ? ctx.stackObject.sourceCardId : step.data?.sourceCardId
    const linked = ctx.seats.flatMap((seat) => (seat.exileCards ?? []).map((card) => ({ seat, card })))
      .find(({ card }) => card.id === step.card && card.exiledWithCardId === sourceCardId)
    if (!linked) return 'Choose a card still exiled with Foreboding Steamboat.'
    const owner = ctx.seats.find((seat) => seat.id === linked.card.ownerSeatId) ?? linked.seat
    const moved = moveCardToGraveyard(ctx.seats, { id: linked.card.id, targetSeatId: owner.id }, { turnState: ctx.turnState })
    if (!moved.ok) return moved.error
    delete linked.card.exiledWithCardId
    return undefined
  },
  // The attacker data.attackerId now attacks the choice named by `card`:
  // 'seat:N' for a player, otherwise a planeswalker or Battle id. 'decline'
  // keeps the attack as it is.
  attackRedirected: (ctx, step) => {
    const { seats, turnState } = ctx
    if (step.card === 'decline') return undefined
    const attackerId = step.data?.attackerId === 'source' ? ctx.stackObject.sourceCardId : step.data?.attackerId
    const attack = turnState.attackers?.find((item) => item.cardId === attackerId)
    if (!attack) return undefined
    if (step.card.startsWith('seat:')) {
      const seat = seats.find((item) => item.id === Number(step.card.slice('seat:'.length)) && !item.isEliminated)
      if (!seat) return undefined
      attack.defenderSeatId = seat.id
      delete attack.defenderCardId
      return undefined
    }
    const permanent = findBattlefieldCard(seats, step.card)
    if (!permanent) return undefined
    attack.defenderSeatId = /\bBattle\b/i.test(permanent.card.type_line ?? '')
      ? permanent.card.battleProtectorSeatId : permanent.seat.id
    attack.defenderCardId = permanent.card.id
    return undefined
  },
  // Machine God's Effigy: the spell's card becomes a copy of the creature
  // named by `card` (not a creature, an artifact, with "{T}: Add {U}.").
  effigyCopiedCreature: (ctx, step) => {
    if (step.card === 'decline') return undefined
    const target = findBattlefieldCard(ctx.seats, step.card)
    const copy = ctx.stackObject.cardSnapshot
    if (!target || !copy) return undefined
    const faceIndex = Number.isSafeInteger(target.card.specializeFaceIndex) ? target.card.specializeFaceIndex
      : target.card.isTransformed === true ? 1 : 0
    const face = target.card.card_faces?.[faceIndex]
    const [cardTypes, subtypeLine = ''] = (face?.type_line ?? target.card.type_line ?? '').split(/\s+[—-]\s+/, 2)
    const types = cardTypes.split(/\s+/).filter((type) => type.toLocaleLowerCase('en') !== 'creature')
    if (!types.some((type) => type.toLocaleLowerCase('en') === 'artifact')) types.push('Artifact')
    const oracle = face?.oracle_text ?? target.card.oracle_text ?? ''
    copy.name = face?.name ?? target.card.name
    copy.type_line = `${types.join(' ')}${subtypeLine ? ` — ${subtypeLine}` : ''}`
    copy.mana_cost = face?.mana_cost ?? target.card.mana_cost
    copy.cmc = target.card.cmc
    copy.colors = structuredClone(face?.colors ?? target.card.colors ?? [])
    copy.keywords = structuredClone(face?.keywords ?? target.card.keywords ?? [])
    copy.keywordValues = structuredClone(target.card.keywordValues ?? {})
    copy.keywordCosts = structuredClone(target.card.keywordCosts ?? {})
    copy.power = face?.power ?? target.card.power
    copy.toughness = face?.toughness ?? target.card.toughness
    copy.oracle_text = `${oracle}${oracle ? '\n' : ''}{T}: Add {U}.`
    if (Array.isArray(target.card.tokens)) copy.tokens = structuredClone(target.card.tokens)
    else delete copy.tokens
    copy.machineGodEffigyCopied = true
    for (const field of ['card_faces', 'specializeFaceIndex', 'isTransformed']) delete copy[field]
    return undefined
  },
  // Imposter Mech: the spell's card becomes a copy of the opponent's creature
  // named by `card`, as an artifact Vehicle with "Crew 3".
  imposterMechCopiedCreature: (ctx, step) => {
    if (step.card === 'decline') return undefined
    const target = findBattlefieldCard(ctx.seats, step.card)
    const copy = ctx.stackObject.cardSnapshot
    if (!target || !copy) return undefined
    const faceIndex = Number.isSafeInteger(target.card.specializeFaceIndex) ? target.card.specializeFaceIndex
      : target.card.isTransformed === true ? 1 : 0
    const face = target.card.card_faces?.[faceIndex]
    const [types] = (face?.type_line ?? target.card.type_line ?? '').split(/\s+[—-]\s+/, 2)
    const artifactTypes = types.split(/\s+/).filter((type) => type.toLocaleLowerCase('en') === 'artifact')
    if (artifactTypes.length === 0) artifactTypes.push('Artifact')
    const oracle = face?.oracle_text ?? target.card.oracle_text ?? ''
    copy.name = face?.name ?? target.card.name
    copy.type_line = `${artifactTypes.join(' ')} Vehicle`
    copy.mana_cost = face?.mana_cost ?? target.card.mana_cost
    copy.cmc = target.card.cmc
    copy.colors = structuredClone(face?.colors ?? target.card.colors ?? [])
    copy.keywords = structuredClone(face?.keywords ?? target.card.keywords ?? [])
    copy.keywordValues = structuredClone(target.card.keywordValues ?? {})
    copy.keywordCosts = structuredClone(target.card.keywordCosts ?? {})
    copy.power = face?.power ?? target.card.power
    copy.toughness = face?.toughness ?? target.card.toughness
    copy.oracle_text = `${oracle}${oracle ? '\n' : ''}Crew 3`
    copy.imposterMechCopied = true
    for (const field of ['card_faces', 'specializeFaceIndex', 'isTransformed']) delete copy[field]
    return undefined
  },
  // Cursed Mirror: it becomes a copy of the creature named by `card`, with
  // haste, until end of turn.
  cursedMirrorCopiedCreature: (ctx, step) => {
    if (step.card === 'decline') return undefined
    const { seats, turnState, stackObject } = ctx
    const target = findBattlefieldCard(seats, step.card)
    if (!target) return undefined
    const characteristics = deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
    if (!isCreature(target.card, characteristics)) return undefined
    const copiable = copiableCharacteristics(seats, turnState, target.card)
    getRuntimeArray(turnState, 'continuousEffects').push({ id: randomUUID(), targetCardId: stackObject.sourceCardId,
      duration: 'untilEndOfTurn', layer: 'copy',
      operation: { type: 'copyCharacteristics', typeLine: copiable.typeLine, power: copiable.power ?? 0,
        toughness: copiable.toughness ?? 0, colors: copiable.colors ?? [],
        keywords: [...new Set([...(copiable.keywords ?? []), 'Haste'])],
        allCreatureTypes: copiable.allCreatureTypes === true },
      timestamp: turnState.nextEffectTimestamp ?? 1 })
    turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
    return undefined
  },
  // Connive: if the card discarded (data.selectedCardIds, from a discard
  // binding) is a nonland card that was not put on a library instead, the
  // conniving creature data.targetCardId gets a +1/+1 counter.
  conniveCounterIfNonland: (ctx, step) => {
    const { seats, turnState } = ctx
    const rawTarget = step.data?.targetCardId
    const boundTarget = rawTarget && typeof rawTarget === 'object' && typeof rawTarget.binding === 'string'
      ? (Array.isArray(ctx.bindings?.[rawTarget.binding]) ? ctx.bindings[rawTarget.binding][0] : ctx.bindings?.[rawTarget.binding])?.cardId
      : rawTarget
    const conniverId = boundTarget === 'source' ? ctx.stackObject.sourceCardId : boundTarget
    const conniverEntry = findBattlefieldCard(seats, conniverId)
    // RV43S: a creature that has left still connived (701.50b, 701.50c), as it last existed.
    const lastKnownConniver = conniverEntry ? null
      : (turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === conniverId)
    for (const cardId of step.data?.selectedCardIds ?? []) {
      if (seats.some((seat) => seat.mainDeck?.some((card) => card.id === cardId))) continue
      const card = seats.flatMap((seat) => [...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])])
        .find((item) => item.id === cardId)
        ?? seats.map((seat) => seat.pendingMadness?.card).find((item) => item?.id === cardId)
      if (!card || /\bLand\b/i.test(card.type_line ?? '')) continue
      const conniving = conniverEntry
      const characteristics = conniving
        ? deriveCardCharacteristics(conniving.card, turnState.continuousEffects ?? [], seats, turnState) : null
      if (!conniving || !isCreature(conniving.card, characteristics)) continue
      const current = Number.isSafeInteger(conniving.card.plusOneCounters) ? conniving.card.plusOneCounters : 0
      if (current >= 999) continue
      conniving.card.plusOneCounters = Math.min(999, current + 1 + getAdditionalPlusOneCounters(conniving.seat, conniving.card, 1, seats, turnState))
      conniving.card.showPlusOneCounters = true
    }
    if (conniverEntry) {
      ctx.events.push({ type: 'creature-connived', cardId: conniverEntry.card.id, sourceCardId: conniverEntry.card.id, seatId: conniverEntry.seat.id })
    } else if (Number.isSafeInteger(lastKnownConniver?.controllerSeatId)) {
      ctx.events.push({ type: 'creature-connived', cardId: conniverId, sourceCardId: conniverId, seatId: lastKnownConniver.controllerSeatId })
    }
    return undefined
  },
  // A5E: report exploit & evolve keyword events ("whenever a creature you control exploits...", "whenever this creature evolves").
  creatureExploited: (ctx, step) => {
    const [exploitedId] = step.data?.selectedCardIds ?? []
    const lastKnown = typeof exploitedId === 'string'
      ? (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === exploitedId) : null
    const exploitedIsToken = lastKnown?.card?.isToken === true
    const exploitedTypeLine = String(lastKnown?.characteristics?.typeLine ?? lastKnown?.card?.type_line ?? '')
    const exploitedIsHuman = /\bHuman\b/i.test(exploitedTypeLine)
      || (lastKnown?.characteristics?.keywords ?? lastKnown?.card?.keywords ?? []).some((k) => typeof k === 'string' && k.toLowerCase() === 'changeling')
    const exploitedPower = Number.isFinite(lastKnown?.characteristics?.power)
      ? lastKnown.characteristics.power
      : (Number.isFinite(Number(lastKnown?.card?.power)) ? Number(lastKnown.card.power) : 0)
    const exploiter = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (typeof exploitedId === 'string' && typeof ctx.stackObject.sourceCardId === 'string') {
      recordExploitPairThisTurn(ctx.turnState, exploitedId, ctx.stackObject.sourceCardId, exploiter?.card?.battlefieldExits ?? 0)
    }
    const sourceSnapshot = ctx.stackObject.cardSnapshot
    ctx.events.push({
      type: 'creature-exploited',
      cardId: ctx.stackObject.sourceCardId,
      sourceCardId: ctx.stackObject.sourceCardId,
      seatId: ctx.stackObject.controllerSeatId,
      ...(typeof exploitedId === 'string' ? { exploitedCardId: exploitedId } : {}),
      exploitedIsToken,
      exploitedIsHuman,
      exploitedPower,
      // RV37: include source metadata so a creature exploiting itself (CR 702.110a/b)
      // still triggers its own "whenever a creature you control exploits..." ability.
      ...(sourceSnapshot ? {
        name: sourceSnapshot.name,
        typeLine: sourceSnapshot.type_line,
        oracleText: sourceSnapshot.oracle_text,
        scryfallUri: sourceSnapshot.scryfall_uri,
        keywords: sourceSnapshot.keywords,
        keywordValues: sourceSnapshot.keywordValues,
        tokens: sourceSnapshot.tokens,
      } : {}),
    })
    return undefined
  },
  creatureEvolved: (ctx, step) => {
    const cardId = step.card ?? ctx.stackObject.sourceCardId
    ctx.events.push({ type: 'creature-evolved', cardId, sourceCardId: cardId, seatId: ctx.stackObject.controllerSeatId })
    return undefined
  },
  // Pact Weapon: reveal the drawn card named by `card`; the creature
  // data.targetCardId gets +X/+X until end of turn and the controller loses X
  // life, where X is the card's mana value.
  drawnCardRevealedForPump: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const seat = seats.find((item) => item.id === stackObject.controllerSeatId && !item.isEliminated)
    const card = seat?.handCards?.find((item) => item.id === step.card)
    if (!card) return undefined
    const amount = Number.isSafeInteger(card.cmc) && card.cmc > 0 ? card.cmc : 0
    ctx.events.push({ type: 'card-revealed', cardId: card.id, seatId: seat.id, name: card.name, reason: 'Pact Weapon' })
    if (amount === 0) return undefined
    getRuntimeArray(turnState, 'continuousEffects').push({ id: randomUUID(), targetCardId: step.data?.targetCardId,
      duration: 'untilEndOfTurn', layer: 'powerToughnessModify',
      operation: { type: 'modifyPowerToughness', power: amount, toughness: amount },
      timestamp: turnState.nextEffectTimestamp ?? 1 })
    turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
    changeLifeTotalForRules(seats, turnState, seat.id, -amount, ctx.events, { reason: 'Pact Weapon' })
    return undefined
  },
  // Manifest dread: of this player's (data.seatId, or else the player whose
  // library holds `card`) top two library cards, the one named by `card` is
  // manifested and the other goes to the graveyard.
  manifestDreaded: (ctx, step) => {
    const seat = ctx.seats.find((item) => !item.isEliminated && (step.data?.seatId !== undefined
      ? item.id === step.data.seatId : (item.mainDeck ?? []).slice(-2).some((card) => card.id === step.card)))
    if (!seat || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) return undefined
    const topCards = seat.mainDeck.slice(-2)
    const selectedCard = topCards.find((card) => card.id === step.card)
    if (!selectedCard) return undefined
    const entryProhibited = isBattlefieldEntryProhibitedFromZone(ctx.seats, selectedCard, 'library')
    const graveyardCardIds = []
    for (const card of topCards) {
      if (card.id === selectedCard.id && entryProhibited) continue
      seat.mainDeck.splice(seat.mainDeck.indexOf(card), 1)
      if (card.id !== selectedCard.id) {
        const res = putCardIntoGraveyard(seat, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
        if (res?.destination === 'graveyard') graveyardCardIds.push(card.id)
      }
    }
    seat.deckCount = seat.mainDeck.length
    seat.graveyardCount = seat.graveyardCards?.length ?? 0
    if (entryProhibited) return undefined
    const permanent = putFaceDownCardOntoBattlefield(seat, selectedCard, 'manifest', ctx.turnState)
    ctx.events.push({ type: 'permanent-entered', cardId: permanent.id, seatId: seat.id, cardName: 'Face-down creature',
      typeLine: 'Creature' })
    const watchesManifestDread = ctx.seats.some((s) => (s.battlefieldCards ?? []).some((c) =>
      getCardTriggers(c).some((t) => t.event?.type === 'manifest-dread')))
    if (watchesManifestDread) {
      ctx.events.push({ type: 'manifest-dread', seatId: seat.id, cardId: permanent.id,
        ...(graveyardCardIds.length > 0 ? { graveyardCardIds, targetCardId: graveyardCardIds[0] } : {}) })
    }
    if (typeof step.data?.bind === 'string') {
      const entry = { cardId: permanent.id, seatId: seat.id }
      ctx.bindings[step.data.bind] = step.data.append === true
        ? [...(Array.isArray(ctx.bindings[step.data.bind]) ? ctx.bindings[step.data.bind] : []), entry]
        : [entry]
    }
    return undefined
  },
  // The controller's graveyard card named by `card` returns to their hand
  // (Leyline Dowser).
  ownGraveyardCardReturnedToHand: (ctx, step) => {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    if (!controller?.graveyardCards?.some((card) => card.id === step.card)) return undefined
    const moved = moveCardToHand(ctx.seats, { id: step.card, targetSeatId: controller.id })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-returned-to-hand', cardId: step.card, seatId: controller.id, sourceCardId: sourceId(ctx) })
    return undefined
  },
  // Realmbreaker: the land card named by `card` in a graveyard enters
  // tapped under the controller's control; it is exiled when it would leave.
  graveyardLandTakenTapped: (ctx, step) => {
    const { seats, stackObject } = ctx
    const target = seats.find((seat) => seat.graveyardCards?.some((card) => card.id === step.card) && !seat.isEliminated)
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const land = target?.graveyardCards.find((card) => card.id === step.card)
    if (!target || !controller || !land || !/\bLand\b/i.test((land.type_line ?? '').split('//', 1)[0])
      || isBattlefieldEntryProhibitedFromZone(seats, land, 'graveyard')) return undefined
    land.ownerSeatId ??= target.id
    land.rotation = 90
    land.realmbreakerLeaveExile = true
    const moved = moveCardToBattlefield(seats, { id: land.id, targetSeatId: controller.id, sourceZone: 'graveyard',
      x: land.x ?? 0, y: land.y ?? 0 })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-moved', cardId: land.id, cardName: land.name, seatId: controller.id, fromZone: 'graveyard',
      toZone: 'battlefield', sourceSeatId: target.id, sourceCardId: stackObject.sourceCardId, tapped: true })
    ctx.events.push({ type: 'permanent-entered', cardId: land.id, seatId: controller.id, ownerSeatId: land.ownerSeatId,
      cardName: land.name, typeLine: land.type_line, sourceZone: 'graveyard', keywords: land.keywords ?? [] })
    return undefined
  },
  // Amass (engine/amass.mjs): data.amount +1/+1 counters on the Army named by `card`, or on a new Army token.
  amassed: amass,
  // The source Equipment's attached bonuses (data.power, data.toughness).
  equipmentBonusesSet: (ctx, step) => {
    const equipment = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!equipment) return undefined
    equipment.card.attachedPowerBonus = step.data?.power ?? 0
    equipment.card.attachedToughnessBonus = step.data?.toughness ?? 0
    return undefined
  },
  // A land's "when that mana is spent" rider (data.effectType) on the spell
  // data.stackObjectId: uncounterable, haste, +1/+1 counters, an experience
  // counter, a counter on the land (data.sourceCardId), or a Deep Dish Pizza.
  landManaSpendRider: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const data = step.data ?? {}
    const effectType = data.effectType
    const targetSpell = (turnState.stack ?? []).find((item) => item.id === data.stackObjectId && item.kind === 'spell')
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const addEntryCounters = (amount) => {
      targetSpell.entryPlusOneCounters = Math.min(999,
        (Number.isSafeInteger(targetSpell.entryPlusOneCounters) ? targetSpell.entryPlusOneCounters : 0) + amount)
    }
    if (effectType === 'uncounterable' && targetSpell?.cardSnapshot) {
      grantCantBeCountered(targetSpell)
    } else if (effectType === 'hasteSpellCreature' && targetSpell) {
      targetSpell.landManaGrantedHaste = true
    } else if (effectType === 'hasteSpellCreatureUntilEndOfTurn' && targetSpell) {
      targetSpell.landManaGrantedHasteUntilEndOfTurn = true
    } else if (effectType === 'hasteControlledCreaturesUntilEndOfTurn') {
      addPlayerEffect(turnState, { kind: 'controlledCreaturesHaveHaste', seatId: stackObject.controllerSeatId,
        expires: 'endOfTurn' }, { unique: true })
      if (targetSpell?.permanentType === 'creature') targetSpell.landManaGrantedHasteUntilEndOfTurn = true
    } else if (effectType === 'plusOneCounterOnCreature' && targetSpell) {
      addEntryCounters(data.amount ?? 1)
    } else if (effectType === 'commanderCastCounters' && targetSpell) {
      addEntryCounters(data.amount ?? 0)
    } else if (effectType === 'experienceCounter' && controller) {
      controller.experienceCounters = Math.min(999999, (controller.experienceCounters ?? 0) + 1)
      ctx.events.push({ type: 'counter-added', seatId: controller.id, counterType: 'experience', amount: 1 })
    } else if (effectType === 'landCounter') {
      const land = findBattlefieldCard(seats, data.sourceCardId)
      if (land) {
        const amount = Math.min(999 - (land.card.plusOneCounters ?? 0), 1)
        land.card.plusOneCounters = (land.card.plusOneCounters ?? 0) + amount
        land.card.showPlusOneCounters = true
        ctx.events.push({ type: 'counter-added', cardId: land.card.id, seatId: land.seat.id, counterType: '+1/+1', amount })
      }
    } else if (effectType === 'createDeepDishPizza' && controller && targetSpell) {
      const position = findAvailableBattlefieldPosition(controller)
      const pizza = builtTokenSpec('Deep Dish Pizza')
      const token = { id: randomUUID(), ownerSeatId: controller.id, name: 'Deep Dish Pizza', type_line: pizza.typeLine,
        scryfall_uri: 'manual:Second City Deep Dish Pizza token', imageUrl: '/card-back.webp', colors: pizza.colors,
        keywords: pizza.keywords, oracle_text: pizza.oracleText, isToken: true, isFlipped: false,
        rotation: 0, x: position.x, y: position.y }
      controller.battlefieldCards.push(token)
      ctx.events.push({ type: 'token-created', cardId: token.id, tokenName: token.name, seatId: controller.id })
    }
    return undefined
  },
  // Tap and control effects on the permanent named by `card`, chosen by
  // data.effect (lock while the source is tapped, prevent untap, attack/block
  // restrictions, disabled abilities, control with a named set
  // (data.requiredPermanentNames), the counter-doubling grant, and doubling).
  tapControlEffectApplied: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const effect = step.data?.effect
    const target = findBattlefieldCard(seats, step.value === 'source' ? stackObject.sourceCardId : step.card)
    if (!target) return undefined
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)
    const addSourceId = (property, sourceCardId) => {
      if (typeof sourceCardId !== 'string') return
      target.card[property] = [...new Set([...(target.card[property] ?? []), sourceCardId])]
    }
    if (effect === 'tapAndLockWhileSourceTapped') {
      if ((target.card.rotation ?? 0) === 0) {
        target.card.rotation = 90
        ctx.events.push({ type: 'permanent-became-tapped', cardId: target.card.id, seatId: target.seat.id,
          ownerSeatId: Number.isSafeInteger(target.card.ownerSeatId) ? target.card.ownerSeatId : target.seat.id,
          name: target.card.name, typeLine: target.card.type_line })
      }
      addSourceId('doesNotUntapWhileSourceTappedCardIds', stackObject.sourceCardId)
    } else if (effect === 'preventUntapNextTurn') {
      target.card.doesNotUntapNextTurn = true
    } else if (effect === 'cantAttackThisTurn') {
      target.card.cantAttackTurnNumber = turnState.turnNumber
    } else if (effect === 'cantBlockThisTurn') {
      target.card.cantBlockTurnNumber = turnState.turnNumber
    } else if (effect === 'cantAttackOrBlockThisTurn') {
      target.card.cantAttackTurnNumber = turnState.turnNumber
      target.card.cantBlockTurnNumber = turnState.turnNumber
    } else if (effect === 'cantAttackBlockAndActivateUntilNextTurn') {
      const restriction = { controllerSeatId: stackObject.controllerSeatId, turnNumber: turnState.turnNumber }
      target.card.cantAttackBlockUntilNextTurn = restriction
      target.card.activatedAbilitiesDisabledUntilNextTurn = restriction
    } else if (effect === 'disableActivatedAbilitiesThisTurn') {
      target.card.activatedAbilitiesDisabledTurnNumber = turnState.turnNumber
    } else if (effect === 'removeAbilitiesAndCombatWhileSourceTapped') {
      addSourceId('abilitiesSuppressedWhileSourceTappedCardIds', stackObject.sourceCardId)
      addSourceId('cantAttackBlockWhileSourceTappedCardIds', stackObject.sourceCardId)
    } else if (effect === 'gainControlIfEmpiresSet') {
      const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId)
      const required = step.data?.requiredPermanentNames ?? []
      const controlsSet = required.length > 0 && required.every((name) =>
        controller?.battlefieldCards?.some((card) => card.name === name) === true)
      if (!source || !controller || !controlsSet || target.seat.id === controller.id) return undefined
      noteLastingControl(target.card, target.seat.id, controller.id)
      target.seat.battlefieldCards.splice(target.seat.battlefieldCards.indexOf(target.card), 1)
      target.seat.battlefieldCount = target.seat.battlefieldCards.length
      controller.battlefieldCards.push(target.card)
      controller.battlefieldCount = controller.battlefieldCards.length
      ctx.events.push({ type: 'permanent-control-changed', cardId: target.card.id, previousSeatId: target.seat.id,
        seatId: controller.id })
    } else if (effect === 'grantCounterDoublingAbility') {
      if (!isCreature(target.card, deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState))) {
        return undefined
      }
      target.card.temporaryActivatedAbilities ??= []
      target.card.temporaryActivatedAbilities.push({ grantedAtTurnNumber: turnState.turnNumber,
        grantedByCardId: stackObject.sourceCardId,
        ability: { kind: 'ruleSequence', manaCost: { generic: 2, green: 1, blue: 1 }, tapCost: false, sacrificeSource: false,
          instructions: [tapControlProgram('doublePlusOneCounters', { target: 'source' })] } })
    } else if (effect === 'doublePlusOneCounters') {
      const count = getCounterAmount(source?.card, '+1/+1')
      if (source && count > 0) adjustPermanentCounter(source.card, '+1/+1', count)
    }
    return undefined
  },
  // The nontoken graveyard card named by `card` is exiled. data:
  // exileAllSameNameIfCreature, exiledWithCardId (the linking card),
  // fromSource (the instruction named the source), imprint (record it on the
  // source), linkExiledCard.
  // `data.exiledWithCardId`: a card id, or 'source'.
  graveyardCardExiledByChoice: (ctx, step) => {
    const { seats } = ctx
    const data = step.data?.exiledWithCardId === 'source'
      ? { ...step.data, exiledWithCardId: ctx.stackObject.sourceCardId } : step.data ?? {}
    const owner = seats.find((seat) => seat.graveyardCards?.some((item) => item.id === step.card))
    const card = owner?.graveyardCards.find((item) => item.id === step.card)
    if (!owner || !card || card.isToken === true) return undefined
    const moved = moveCardToExile(seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: owner.id, targetSeatId: owner.id })
    if (!moved.ok) return moved.error
    if (data.exileAllSameNameIfCreature === true && /\bCreature\b/i.test(card.type_line ?? '')) {
      for (const matchingCard of owner.graveyardCards.filter((item) => item.name === card.name && item.isToken !== true)) {
        const matchingMove = moveCardToExile(seats, { id: matchingCard.id, sourceZone: 'graveyard', sourceSeatId: owner.id,
          targetSeatId: owner.id })
        if (!matchingMove.ok) return matchingMove.error
        ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: matchingCard.id })
      }
    }
    if (typeof data.exiledWithCardId === 'string') {
      const source = findBattlefieldCard(seats, data.exiledWithCardId)?.card
      if (source && (data.fromSource === true || data.imprint === true)) source.imprintedCardId = card.id
      if (!source || data.linkExiledCard === true || data.fromSource !== true) card.exiledWithCardId = data.exiledWithCardId
    }
    ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: card.id })
    return undefined
  },
  // Nexus of Becoming: exile the artifact or creature card named by `card`
  // from hand and create a 3/3 Golem artifact creature token copy of it.
  nexusCopyCreated: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const handIndex = controller?.handCards?.findIndex((card) => card.id === step.card) ?? -1
    const sourceCard = handIndex >= 0 ? controller.handCards[handIndex] : null
    if (!controller || !sourceCard) return undefined
    const characteristics = deriveCardCharacteristics(sourceCard, turnState.continuousEffects ?? [], seats, turnState)
    const baseTypeLine = characteristics.typeLine
    const [baseTypes, baseSubtypes = ''] = baseTypeLine.split(/\s+[—-]\s+/, 2)
    if (!/\b(?:Artifact|Creature)\b/i.test(baseTypes)) return undefined
    sourceCard.ownerSeatId ??= controller.id
    const moved = moveCardToExile(seats, {
      id: sourceCard.id,
      sourceZone: 'hand',
      sourceSeatId: controller.id,
      targetSeatId: controller.id,
    })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-exiled', seatId: controller.id, cardId: sourceCard.id,
      cardName: sourceCard.name, sourceCardId: stackObject.sourceCardId })
    const typeNames = new Set(baseTypes.trim().split(/\s+/))
    typeNames.add('Artifact')
    typeNames.add('Creature')
    const subtypes = new Set(baseSubtypes.trim().split(/\s+/).filter(Boolean))
    subtypes.add('Golem')
    const position = findAvailableBattlefieldPosition(controller)
    const token = { ...structuredClone(sourceCard), id: randomUUID(), ownerSeatId: controller.id,
      type_line: `Token ${[...typeNames].join(' ')} — ${[...subtypes].join(' ')}`,
      power: 3, toughness: 3, colors: [], isToken: true, isFlipped: false,
      isTransformed: false, isMorphedFaceDown: false, isDisguisedFaceDown: false,
      isCloakedFaceDown: false, isManifestedFaceDown: false, isRenowned: false,
      isMonstrous: false, rotation: 0, damageMarked: 0, deathtouchDamageMarked: false,
      enteredTurnNumber: turnState.turnNumber, x: position.x, y: position.y }
    for (const field of Object.keys(token)) {
      if (/Counters$/.test(field) && Number.isSafeInteger(token[field])) delete token[field]
    }
    for (const field of ['plusOneCounters', 'minusOneCounters', 'counters', 'attachedToCardId',
      'attachedToSeatId', 'attacking', 'blocking', 'faceDown', 'isFaceDown']) delete token[field]
    controller.battlefieldCards ??= []
    controller.battlefieldCards.push(token)
    controller.battlefieldCount = controller.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: token.id, seatId: controller.id,
      cardName: token.name, typeLine: token.type_line, scryfallUri: token.scryfall_uri },
    { type: 'token-created', cardId: token.id, seatId: controller.id, cardName: token.name })
    return undefined
  },
  // Prototype Portal: exile the artifact card named by `card` from hand,
  // imprinted on the source.
  prototypePortalImprinted: (ctx, step) => {
    const { seats, stackObject } = ctx
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)?.card
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const handIndex = controller?.handCards?.findIndex((card) => card.id === step.card) ?? -1
    const selected = handIndex >= 0 ? controller.handCards[handIndex] : null
    if (!source || !controller || !selected
      || !/\bArtifact\b/i.test((selected.type_line ?? '').split('//', 1)[0])) return undefined
    selected.ownerSeatId ??= controller.id
    selected.exiledWithCardId = source.id
    const moved = moveCardToExile(seats, {
      id: selected.id,
      sourceZone: 'hand',
      sourceSeatId: controller.id,
      targetSeatId: controller.id,
    })
    if (!moved.ok) return moved.error
    source.imprintedCardId = selected.id
    ctx.events.push({ type: 'card-exiled', seatId: controller.id, cardId: selected.id,
      cardName: selected.name, sourceCardId: source.id })
    return undefined
  },
  // Safe Haven: sacrifice the source, then return each card exiled with it
  // to the battlefield under its owner's control.
  sourceSacrificedReturningLinkedExile: (ctx) => {
    const { seats, turnState, stackObject } = ctx
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)
    if (!source || source.seat.id !== stackObject.controllerSeatId) {
      return 'Safe Haven is no longer under your control to sacrifice.'
    }
    const sacrificed = sacrificePermanentForRules(seats, turnState, source.card.id)
    if (!sacrificed) return 'Safe Haven could not be sacrificed.'
    ctx.events.push(sacrificed.event)
    return returnLinkedExileCards(seats, turnState, source.card.id, stackObject.controllerSeatId, ctx.events, undefined, true)
      || undefined
  },
  // Augment: the spell's card joins the Host named by `card`; if that is no
  // longer a Host creature you control, the card returns to its owner's hand.
  augmentedHost: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const target = findBattlefieldCard(seats, step.card)
    const characteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState) : null
    if (!target || target.seat.id !== stackObject.controllerSeatId || !isCreature(target.card, characteristics)
      || !hasCreatureSubtype(target.card, 'Host', characteristics)) {
      returnAugmentCardToHand(seats, stackObject)
      return undefined
    }
    const component = structuredClone(stackObject.cardSnapshot)
    component.ownerSeatId = Number.isSafeInteger(component.ownerSeatId) ? component.ownerSeatId : stackObject.ownerSeatId
    delete component.augmentStack
    target.card.augmentStack ??= []
    target.card.augmentStack.push(component)
    delete stackObject.augmentFromHand
    ctx.events.push({ type: 'permanent-augmented', cardId: target.card.id, seatId: target.seat.id,
      componentCardId: component.id, componentCardName: component.name })
    return undefined
  },
  // Specialize: the permanent named by `card` takes face data.faceIndex.
  specialized: (ctx, step) => {
    const data = step.data ?? {}
    const source = findBattlefieldCard(ctx.seats, step.card)
    if (!source || source.card.specializePending !== true || source.seat.id !== ctx.stackObject.controllerSeatId
      || data.faceIndex >= (source.card.card_faces?.length ?? 0)) return undefined
    source.card.specializeFaceIndex = data.faceIndex
    delete source.card.specializePending
    const face = source.card.card_faces[data.faceIndex]
    for (const key of ['name', 'type_line', 'oracle_text', 'power', 'toughness']) {
      if (typeof face[key] === 'string') source.card[key] = face[key]
    }
    if (Array.isArray(face.colors)) source.card.colors = [...face.colors]
    if (Array.isArray(face.keywords)) source.card.keywords = [...face.keywords]
    if (face.keywordValues && typeof face.keywordValues === 'object') source.card.keywordValues = structuredClone(face.keywordValues)
    if (face.keywordCosts && typeof face.keywordCosts === 'object') source.card.keywordCosts = structuredClone(face.keywordCosts)
    const faceImageUrl = face.image_uris?.grid ?? face.image_uris?.normal ?? face.image_uris?.jpeg
    if (typeof faceImageUrl === 'string') source.card.imageUrl = faceImageUrl
    ctx.events.push({ type: 'permanent-specialized', cardId: source.card.id, seatId: source.seat.id, color: data.color,
      faceIndex: data.faceIndex })
    return undefined
  },
  // Craft: the permanent named by `card` transforms.
  crafted: (ctx, step) => {
    const source = findBattlefieldCard(ctx.seats, step.card)
    if (!source || (source.card.card_faces?.length ?? 0) < 2) return undefined
    source.card.isTransformed = true
    ctx.events.push({ type: 'permanent-transformed', cardId: source.card.id, seatId: source.seat.id, cardName: source.card.name })
    return undefined
  },
  // B2: Craft (702.167a): the card named by `card`, exiled as the cost, returns to the
  // battlefield transformed under its owner's control (a new object); the materials
  // still in exile (data.materialIds) are the exiled cards used to craft it (702.167c).
  craftReturned: (ctx, step) => {
    const { seats, turnState } = ctx
    const exileSeat = seats.find((seat) => seat.exileCards?.some((card) => card.id === step.card))
    const card = exileSeat?.exileCards.find((item) => item.id === step.card)
    if (!exileSeat || !card || (card.card_faces?.length ?? 0) < 2) return undefined
    const owner = seats.find((seat) => seat.id === (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exileSeat.id))
    if (!owner || owner.isEliminated) return undefined
    const error = returnExiledCardToBattlefield(seats, turnState, exileSeat, card, owner, false, ctx.events, 0, true)
    if (error) return error
    const returned = owner.battlefieldCards.find((item) => item.id === card.id)
    if (!returned) return undefined
    returned.craftedExits = returned.battlefieldExits ?? 0
    const materialIds = new Set(Array.isArray(step.data?.materialIds) ? step.data.materialIds : [])
    for (const seat of seats) {
      for (const material of seat.exileCards ?? []) {
        if (!materialIds.has(material.id)) continue
        material.craftedIntoCardId = returned.id
        material.craftedIntoExits = returned.craftedExits
      }
    }
    return undefined
  },
  // Mystifying Maze: the card named by `card`, exiled this turn, returns
  // tapped under its owner's control.
  mazeExiledCardReturned: (ctx, step) => {
    const { seats, turnState } = ctx
    const exileSeat = seats.find((seat) => seat.exileCards?.some((card) => card.id === step.card))
    const card = exileSeat?.exileCards.find((item) => item.id === step.card)
    if (!exileSeat || !card || card.mystifyingMazeReturnTurnNumber !== turnState.turnNumber) return undefined
    const owner = seats.find((seat) => seat.id === (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exileSeat.id))
    if (!owner) return `The owner of ${card.name} is no longer at the table.`
    return returnExiledCardToBattlefield(seats, turnState, exileSeat, card, owner, true, ctx.events) || undefined
  },
  // Warp: the warped permanent named by `card` is exiled at end of turn and
  // may be cast from exile on a later turn.
  warpedPermanentExiled: (ctx, step) => {
    const { seats, turnState } = ctx
    const target = findBattlefieldCard(seats, step.card)
    if (!target || target.card.warpExileTurnNumber !== turnState.turnNumber) return undefined
    restoreAwakenedLandCharacteristics(target.card)
    clearCardAttachments(seats, target.card.id)
    target.seat.battlefieldCards.splice(target.seat.battlefieldCards.indexOf(target.card), 1)
    countBattlefieldExit(target.card)
    delete target.card.sagaGrantedLandAbilities
    turnState.continuousEffects = (turnState.continuousEffects ?? []).filter((effect) => effect.targetCardId !== target.card.id)
    turnState.replacementEffects = (turnState.replacementEffects ?? []).filter((effect) => effect.targetCardId !== target.card.id && effect.boundCardId !== target.card.id)
    const ownerSeatId = Number.isSafeInteger(target.card.ownerSeatId) ? target.card.ownerSeatId : target.seat.id
    const owner = seats.find((item) => item.id === ownerSeatId) ?? target.seat
    target.card.chargeCounters = 0
    delete target.card.miningCounters
    delete target.card.chosenLandName
    target.card.plusOneCounters = 0
    target.card.minusOneCounters = 0
    target.card.damageMarked = 0
    target.card.rotation = 0
    target.card.isCaseSolved = false
    target.card.warpReadyTurnNumber = turnState.turnNumber + 1
    delete target.card.warpExileTurnNumber
    owner.exileCards ??= []
    owner.exileCards.push(target.card)
    owner.exileCount = owner.exileCards.length
    ctx.events.push({ type: 'card-exiled', cardId: target.card.id, seatId: owner.id, cardName: target.card.name, reason: 'warp' })
    return undefined
  },
  // Earthbend: the land named by `card` returns tapped from player
  // data.ownerSeatId's graveyard or exile.
  earthbentLandReturned: (ctx, step) => {
    const { seats, turnState } = ctx
    const owner = seats.find((seat) => seat.id === step.data?.ownerSeatId)
    const source = owner?.graveyardCards?.find((card) => card.id === step.card)
      ?? owner?.exileCards?.find((card) => card.id === step.card)
    if (!owner || !source) return undefined
    const graveyardIndex = owner.graveyardCards?.findIndex((card) => card.id === source.id) ?? -1
    if (graveyardIndex >= 0) {
      if (isBattlefieldEntryProhibitedFromZone(seats, source, 'graveyard')) return undefined
      owner.graveyardCards.splice(graveyardIndex, 1)
      owner.graveyardCount = owner.graveyardCards.length
    } else {
      owner.exileCards.splice(owner.exileCards.findIndex((card) => card.id === source.id), 1)
      owner.exileCount = owner.exileCards.length
    }
    delete source.airbendCastPermission
    delete source.earthbendReturnPending
    delete source.earthbentOriginal
    source.rotation = 90
    source.enteredTurnNumber = turnState.turnNumber
    source.ownerSeatId = owner.id
    owner.battlefieldCards.push(source)
    owner.battlefieldCount = owner.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: source.id, seatId: owner.id, ownerSeatId: owner.id,
      name: source.name, typeLine: source.type_line, scryfallUri: source.scryfall_uri, keywords: source.keywords ?? [] })
    return undefined
  },
  // The Equipment named by `card` unattaches and becomes an artifact
  // creature (data: power, toughness, subtype, keywords, keywordValues).
  equipmentBecameCreature: (ctx, step) => {
    const data = step.data ?? {}
    const target = findBattlefieldCard(ctx.seats, step.card)
    if (!target || !/\bEquipment\b/i.test(target.card.type_line ?? '')) return undefined
    clearAttachedEquipmentModifiers(ctx.seats, target.card)
    for (const field of ['attachedToCardId', 'attachedPowerBonus', 'attachedToughnessBonus', 'attachedGrantedKeywords',
      'attachedGrantedKeywordValues']) delete target.card[field]
    target.card.type_line = `Artifact Creature — ${data.subtype}`
    target.card.power = String(data.power)
    target.card.toughness = String(data.toughness)
    target.card.keywords = [...new Set([...(target.card.keywords ?? []), ...(data.keywords ?? [])])]
    target.card.keywordValues = { ...(target.card.keywordValues ?? {}), ...(data.keywordValues ?? {}) }
    return undefined
  },
  // The Aura named by `card` in the controller's hand enters attached to
  // data.targetCardId.
  auraFromHandAttached: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const target = findBattlefieldCard(seats, step.data?.targetCardId)
    const handIndex = controller?.handCards?.findIndex((card) => card.id === step.card) ?? -1
    const aura = handIndex >= 0 ? controller.handCards[handIndex] : null
    if (!controller || !target || !aura || !canAuraEnchantCreature(aura, target, controller.id, seats, turnState)) return undefined
    controller.handCards.splice(handIndex, 1)
    controller.handCount = controller.handCards.length
    const position = findAvailableBattlefieldPosition(controller)
    aura.attachedToCardId = target.card.id
    aura.rotation = 0
    aura.x = position.x
    aura.y = position.y
    aura.enteredTurnNumber = turnState.turnNumber
    controller.battlefieldCards.push(aura)
    controller.battlefieldCount = controller.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: aura.id, seatId: controller.id, cardName: aura.name,
      typeLine: aura.type_line, scryfallUri: aura.scryfall_uri })
    return undefined
  },
  // Memory Jar's delayed trigger: each player discards their hand, then each
  // card exiled with data.sourceCardId returns to its owner's hand.
  memoryJarResolved: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const sourceCardId = step.data?.sourceCardId
    for (const seat of seats.filter((item) => !item.isEliminated)) {
      const discarded = seat.handCards?.splice(0) ?? []
      seat.handCount = seat.handCards?.length ?? 0
      putCardsIntoGraveyard(seat, discarded, { from: 'hand', seats, turnState })
      for (const card of discarded) {
        markCardDiscardedThisTurn(turnState, card.id)
        ctx.events.push({ type: 'card-discarded', seatId: seat.id, cardId: card.id, cardName: card.name,
          causedByOpponent: stackObject.controllerSeatId !== seat.id })
      }
    }
    for (const exileSeat of seats) {
      const due = (exileSeat.exileCards ?? []).filter((card) => card.memoryJarReturnAtNextEndStep === true
        && card.memoryJarSourceCardId === sourceCardId)
      for (const card of due) {
        const owner = seats.find((seat) => seat.id === (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exileSeat.id))
        if (!owner) continue
        const moved = moveCardToHand(seats, { id: card.id, sourceZone: 'exile', sourceSeatId: exileSeat.id, targetSeatId: owner.id })
        if (!moved.ok) return moved.error
        for (const field of ['exiledWithCardId', 'memoryJarSourceCardId', 'memoryJarControllerSeatId', 'memoryJarSourceName',
          'memoryJarReturnAtNextEndStep', 'faceDown']) delete card[field]
      }
    }
    return undefined
  },
  // Mobilize: data.count 1/1 red Warrior tokens enter tapped and attacking
  // data.defenderSeatId; they are sacrificed at the next end step.
  mobilizeTokensCreated: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const data = step.data ?? {}
    const seat = seats.find((item) => item.id === stackObject.controllerSeatId && !item.isEliminated)
    const defender = seats.find((item) => item.id === data.defenderSeatId && !item.isEliminated)
    if (!seat || !Array.isArray(seat.battlefieldCards) || !defender || defender.id === seat.id) {
      return 'Mobilize cannot create attacking tokens for that player.'
    }
    const bloodthirst = bloodthirstCounterAmount({ type_line: 'Token Creature — Warrior', keywords: [] }, seat.id, seats, turnState)
    if (!bloodthirst.ok) return bloodthirst.error
    turnState.attackers ??= []
    for (let index = 0; index < data.count; index += 1) {
      const position = findAvailableBattlefieldPosition(seat)
      const token = { id: randomUUID(), ownerSeatId: seat.id, name: 'Warrior', type_line: 'Token Creature — Warrior',
        scryfall_uri: 'https://scryfall.com/search?q=t%3Awarrior+t%3Atoken', imageUrl: '/card-back.webp',
        power: '1', toughness: '1', colors: ['R'], keywords: [], isToken: true, isRenowned: false, isMonstrous: false,
        rotation: 90, x: position.x, y: position.y, enteredTurnNumber: turnState.turnNumber,
        mobilizeToken: true, mobilizeSacrificeTurnNumber: turnState.turnNumber }
      applyEntryBloodthirst(token, bloodthirst.amount, seat, ctx.events, ctx.seats, ctx.turnState)
      seat.battlefieldCards.push(token)
      turnState.attackers.push({ cardId: token.id, defenderSeatId: defender.id })
      ctx.events.push({ type: 'permanent-entered', cardId: token.id, seatId: seat.id, cardName: token.name,
        scryfallUri: token.scryfall_uri }, { type: 'token-created', seatId: seat.id, cardId: token.id, cardName: token.name })
    }
    return undefined
  },
  // Job select: a 1/1 colorless Hero token enters and the Equipment named by
  // `card` attaches to it.
  jobSelectHeroCreated: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const equipment = findBattlefieldCard(seats, step.card)
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    if (!equipment || !controller || equipment.seat.id !== controller.id
      || !/\bEquipment\b/i.test(equipment.card.type_line ?? '')) return undefined
    const position = findAvailableBattlefieldPosition(controller)
    const hero = { id: randomUUID(), ownerSeatId: controller.id, name: 'Hero', type_line: 'Token Creature — Hero',
      scryfall_uri: 'https://scryfall.com/search?q=t%3Ahero+t%3Atoken', imageUrl: '/card-back.webp',
      power: '1', toughness: '1', colors: [], keywords: [], isToken: true, rotation: 0, x: position.x, y: position.y,
      enteredTurnNumber: turnState.turnNumber }
    controller.battlefieldCards.push(hero)
    attachEquipmentToTarget(seats, equipment.card, hero, ctx.events, turnState, stackObject)
    ctx.events.push({ type: 'permanent-entered', cardId: hero.id, seatId: controller.id, cardName: hero.name,
      scryfallUri: hero.scryfall_uri }, { type: 'token-created', seatId: controller.id, cardId: hero.id, cardName: hero.name })
    return undefined
  },
  // A named token (data.tokenName, data.tokenDefinition) enters, and the
  // controller's Equipment named in data.requiredPermanentNames attach to it.
  namedTokenCreatedWithAttachments: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const data = step.data ?? {}
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const required = (data.requiredPermanentNames ?? []).map((name) => controller?.battlefieldCards
      .find((card) => card.name === name && /\bEquipment\b/i.test(card.type_line ?? '')))
    if (!controller || required.some((card) => !card)) return undefined
    const definition = data.tokenDefinition
    const position = findAvailableBattlefieldPosition(controller)
    const token = { id: randomUUID(), ownerSeatId: controller.id, name: data.tokenName, type_line: definition.typeLine,
      power: String(definition.power), toughness: String(definition.toughness), colors: [...definition.colors],
      keywords: [...definition.keywords], isToken: true, rotation: 0, x: position.x, y: position.y,
      enteredTurnNumber: turnState.turnNumber }
    controller.battlefieldCards.push(token)
    controller.battlefieldCount = controller.battlefieldCards.length
    for (const permanent of required) permanent.attachedToCardId = token.id
    ctx.events.push({ type: 'permanent-entered', cardId: token.id, seatId: controller.id, cardName: token.name,
      typeLine: token.type_line }, { type: 'token-created', seatId: controller.id, cardId: token.id, cardName: token.name })
    return undefined
  },
  // Extraplanar Lens: the controller's land named by `card` is exiled,
  // linked to the source, which records the land's name.
  landImprintedFromBattlefield: (ctx, step) => {
    const { seats, stackObject } = ctx
    const target = findBattlefieldCard(seats, step.card)
    if (!target || target.seat.id !== stackObject.controllerSeatId || !/\bLand\b/i.test(target.card.type_line ?? '')) {
      return undefined
    }
    const owner = seats.find((seat) => seat.id === (Number.isSafeInteger(target.card.ownerSeatId)
      ? target.card.ownerSeatId : target.seat.id) && !seat.isEliminated)
    if (!owner) return 'The owner of the land to imprint is no longer at the table.'
    const landName = target.card.name
    // The common battlefield exile (counters, attachments, tokens, events).
    const exiled = exilePermanentForRules(seats, ctx.turnState, target.card.id)
    if (!exiled) return undefined
    const exiledCard = seats.flatMap((seat) => seat.exileCards ?? []).find((item) => item.id === target.card.id)
    if (exiledCard && exiledCard.isToken !== true) linkExiledCard(exiledCard, stackObject)
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)?.card
    if (source) source.extraplanarLensImprintedLandName = landName
    ctx.events.push({ ...exiled.event, sourceCardId: stackObject.sourceCardId })
    return undefined
  },
  // Exile each artifact and creature with mana value 2 or less (tokens count
  // as 0), linked to the source; they return when it leaves.
  smallArtifactsAndCreaturesExiledWithSource: (ctx) => {
    const { seats, turnState, stackObject } = ctx
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)
    if (!source) return undefined
    const sourceCardId = source.card.id
    const permanents = seats.flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => ({ seat, card })))
    for (const { card } of permanents) {
      const current = findBattlefieldCard(seats, card.id)
      if (!current) continue
      const types = deriveCardCharacteristics(current.card, turnState.continuousEffects ?? [], seats, turnState)
        .typeLine.split(/\s+[—-]/, 1)[0]
      const manaValue = current.card.isToken === true ? 0 : current.card.cmc
      if (!/\b(?:Artifact|Creature)\b/i.test(types) || !Number.isSafeInteger(manaValue) || manaValue > 2) continue
      const exiled = exilePermanentForRules(seats, turnState, current.card.id)
      if (!exiled) continue
      ctx.events.push(exiled.event)
      const exileCard = seats.flatMap((seat) => seat.exileCards ?? []).find((item) => item.id === current.card.id)
      if (exileCard && exileCard.isToken !== true) exileCard.exiledWithCardId = sourceCardId
    }
    if (seats.some((seat) => (seat.exileCards ?? []).some((card) => card.exiledWithCardId === sourceCardId))) {
      source.card.returnLinkedExileOnLeave = true
    }
    return undefined
  },
  // Double team: the attacking creature named by `card` makes a
  // nonlegendary token copy that is tapped and attacking data.defendingSeatId.
  doubleTeamed: (ctx, step) => {
    const { seats, turnState } = ctx
    const attacker = findBattlefieldCard(seats, step.card)
    const defendingSeat = seats.find((item) => item.id === step.data?.defendingSeatId && item.resumeToken && !item.isEliminated)
    if (!attacker || attacker.card.doubleTeamed === true
      || !isCreature(attacker.card, deriveCardCharacteristics(attacker.card, turnState.continuousEffects ?? [], seats, turnState))
      || !defendingSeat || defendingSeat.id === attacker.seat.id) return undefined
    const result = createKeywordCopyToken(seats, attacker.seat, attacker.card, turnState, ctx.events, { notLegendary: true })
    if (!result.ok) return result.error
    attacker.card.doubleTeamed = true
    result.token.rotation = 90
    turnState.attackers ??= []
    turnState.attackers.push({ cardId: result.token.id, defenderSeatId: defendingSeat.id })
    return undefined
  },
  // A loyalty counter is added to the planeswalker named by `card`.
  loyaltyCounterAdded: (ctx, step) => {
    const target = findBattlefieldCard(ctx.seats, step.card)
    if (!target) return undefined
    const loyalty = Number.isSafeInteger(target.card.numberCounter)
      ? target.card.numberCounter : Number.parseInt(target.card.loyalty ?? '', 10)
    if (!Number.isSafeInteger(loyalty) || loyalty < 0 || loyalty >= 999) return undefined
    target.card.numberCounter = loyalty + 1
    target.card.showNumberCounter = true
    ctx.events.push({ type: 'counter-added', cardId: target.card.id, seatId: target.seat.id, counterType: 'Loyalty', amount: 1 })
    return undefined
  },
  // A tapped creature token (data: tokenName, power, toughness, color) enters
  // attacking data.defendingSeatId.
  attackingTokenCreated: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const data = step.data ?? {}
    const seat = seats.find((item) => item.id === stackObject.controllerSeatId && !item.isEliminated)
    if (!seat || !Number.isSafeInteger(data.defendingSeatId)) {
      return 'The attacking token cannot be created without a legal defending player.'
    }
    const position = findAvailableBattlefieldPosition(seat)
    const token = { id: randomUUID(), ownerSeatId: seat.id, name: data.tokenName,
      type_line: `Creature — ${data.tokenName}`, power: String(data.power), toughness: String(data.toughness),
      colors: [data.color], keywords: [], isToken: true, rotation: 90, x: position.x, y: position.y,
      enteredTurnNumber: turnState.turnNumber }
    seat.battlefieldCards.push(token)
    seat.battlefieldCount = seat.battlefieldCards.length
    turnState.attackers = [...(turnState.attackers ?? []), { cardId: token.id, defenderSeatId: data.defendingSeatId }]
    ctx.events.push({ type: 'token-created', seatId: seat.id, cardName: token.name })
    ctx.events.push({ type: 'permanent-entered', cardId: token.id, seatId: seat.id, cardName: token.name })
    return undefined
  },
  // The controller sacrifices the permanent named by `card`.
  permanentSacrificed: (ctx, step) => {
    const sacrificed = sacrificePermanentForRules(ctx.seats, ctx.turnState, step.card)
    if (!sacrificed) return 'The chosen permanent could not be sacrificed.'
    ctx.events.push(sacrificed.event)
    return undefined
  },
  // Runed Crown: the Rune card named by `card` (from the controller's
  // library, hand, or graveyard) enters attached to the source Equipment.
  runeAttachedToSource: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const seat = seats.find((item) => item.id === stackObject.controllerSeatId && !item.isEliminated)
    const equipment = findBattlefieldCard(seats, stackObject.sourceCardId)
    if (!seat || !equipment || equipment.seat.id !== seat.id) return undefined
    const zones = { library: 'mainDeck', hand: 'handCards', graveyard: 'graveyardCards' }
    const zone = Object.keys(zones).find((name) => seat[zones[name]]?.some((card) => card.id === step.card))
    if (!zone) return 'Choose a Rune card still in your library, hand, or graveyard.'
    const zoneCards = seat[zones[zone]]
    const card = zoneCards.find((item) => item.id === step.card)
    if (zone !== 'hand' && isBattlefieldEntryProhibitedFromZone(seats, card, zone)) {
      return 'That Rune card cannot enter the battlefield from that zone.'
    }
    zoneCards.splice(zoneCards.indexOf(card), 1)
    if (zone === 'library') {
      shuffleLibraryForEffect(seat, ctx.events)
      seat.deckCount = seat.mainDeck.length
    } else if (zone === 'hand') {
      seat.handCount = seat.handCards.length
    } else {
      seat.graveyardCount = seat.graveyardCards.length
      ctx.events.push({ type: 'cards-left-graveyard', seatId: seat.id, cardIds: [card.id] })
    }
    const position = findAvailableBattlefieldPosition(seat)
    const returnedCard = { ...card, ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id,
      rotation: 0, x: position.x, y: position.y, enteredTurnNumber: turnState.turnNumber, damageMarked: 0,
      attachedToCardId: equipment.card.id }
    seat.battlefieldCards ??= []
    seat.battlefieldCards.push(returnedCard)
    seat.battlefieldCount = seat.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: returnedCard.id, seatId: seat.id,
      ownerSeatId: returnedCard.ownerSeatId, cardName: returnedCard.name, typeLine: returnedCard.type_line,
      sourceZone: zone })
    return undefined
  },
  // Imprint: the hand card named by `card` is exiled, linked to the source.
  // With data.recordOnSource, the source records the imprinted card and its
  // colors. 'decline' does nothing.
  cardImprintedFromHand: (ctx, step) => {
    if (step.card === 'decline') return undefined
    const { seats, stackObject } = ctx
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const card = controller?.handCards?.find((item) => item.id === step.card)
    if (!card) return 'The chosen card is no longer in your hand.'
    const owner = seats.find((seat) => seat.id === (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : controller.id))
    if (!owner) return 'The chosen card owner is no longer at the table.'
    const moved = moveCardToExile(seats, { id: card.id, sourceZone: 'hand', sourceSeatId: controller.id, targetSeatId: owner.id })
    if (!moved.ok) return moved.error
    linkExiledCard(card, stackObject)
    if (step.data?.recordOnSource === true) {
      const source = findBattlefieldCard(seats, stackObject.sourceCardId)?.card
        ?? (stackObject.cardSnapshot?.id === stackObject.sourceCardId ? stackObject.cardSnapshot : null)
      if (source) {
        source.imprintedCardId = card.id
        source.imprintedCardColors = [...(card.colors ?? [])]
      }
    }
    ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: card.id, sourceCardId: stackObject.sourceCardId })
    return undefined
  },
}
