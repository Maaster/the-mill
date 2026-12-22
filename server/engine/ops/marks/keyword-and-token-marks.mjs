// Keyword action, earthbend, warp, and token-creation marks.

import { isBattlefieldEntryProhibitedFromZone } from '../../../card-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  isCreature,
  restoreAwakenedLandCharacteristics,
} from '../../../rules-characteristics.mjs'
import {
  applyEntryBloodthirst,
  attachEquipmentToTarget,
  bloodthirstCounterAmount,
  createKeywordCopyToken,
  findAvailableBattlefieldPosition,
} from '../../../rules-permanents.mjs'
import { clearCardAttachments, countBattlefieldExit, sacrificePermanentForRules } from '../../../rules-state.mjs'
import { getAdditionalPlusOneCounters } from '../../../rules-state/counter-replacements.mjs'
import { recordExploitPairThisTurn } from '../../domains/turn-event-tracking.mjs'
import { string } from '../../schema.mjs'
import { randomUUID } from 'node:crypto'

export const KEYWORD_AND_TOKEN_MARKS = {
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
}
