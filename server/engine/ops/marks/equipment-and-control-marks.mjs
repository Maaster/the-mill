// Equipment, aura attachment, linked-exile control, and tap-control marks.

import { isBattlefieldEntryProhibitedFromZone } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import {
  canAuraEnchantCreature,
  clearAttachedEquipmentModifiers,
  findAvailableBattlefieldPosition,
} from '../../../rules-permanents.mjs'
import { grantCantBeCountered } from '../../../rules-stack/rules-stack-copies.mjs'
import { exilePermanentForRules, sacrificePermanentForRules } from '../../../rules-state.mjs'
import { noteLastingControl } from '../../../rules-state/control-effects.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { adjustPermanentCounter, getCounterAmount, getCounterProperty } from '../../../rules-state/rules-counters.mjs'
import { returnExiledCardToBattlefield, returnLinkedExileCards } from '../../../rules-state/rules-linked-exile.mjs'
import { moveCardToGraveyard } from '../../../table/card-movement.mjs'
import { shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { removePermanentFromCombat } from '../../combat-restrictions.mjs'
import { tapControlProgram } from '../../common-programs.mjs'
import { builtTokenSpec } from '../../object-characteristics.mjs'
import { string } from '../../schema.mjs'
import { isLinkedToSourceExile, unlinkExiledCard } from './shared.mjs'
import { randomUUID } from 'node:crypto'

export const EQUIPMENT_AND_CONTROL_MARKS = {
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
    if (exiledCard && exiledCard.isToken !== true) {
      exiledCard.exiledWithCardId = source.card.id
      exiledCard.exiledWithSourceExits = source.card.battlefieldExits ?? 0
    }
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
      .find(({ card }) => card.id === step.card && isLinkedToSourceExile(ctx, card, sourceCardId))
    if (!linked) return 'Choose a card still exiled with Foreboding Steamboat.'
    const owner = ctx.seats.find((seat) => seat.id === linked.card.ownerSeatId) ?? linked.seat
    const moved = moveCardToGraveyard(ctx.seats, { id: linked.card.id, targetSeatId: owner.id }, { turnState: ctx.turnState })
    if (!moved.ok) return moved.error
    unlinkExiledCard(linked.card)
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
      if (deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState).cantChangeControl === true) {
        return undefined
      }
      noteLastingControl(target.card, target.seat.id, controller.id)
      target.seat.battlefieldCards.splice(target.seat.battlefieldCards.indexOf(target.card), 1)
      target.seat.battlefieldCount = target.seat.battlefieldCards.length
      controller.battlefieldCards ??= []
      controller.battlefieldCards.push(target.card)
      controller.battlefieldCount = controller.battlefieldCards.length
      removePermanentFromCombat(turnState, target.card.id)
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
}
