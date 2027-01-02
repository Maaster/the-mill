// Extended procedure-mark handlers.

import { getCardLandRulesDefinition, getCardTriggers, isBattlefieldEntryProhibitedFromZone } from '../../../card-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getCardIntensity,
  hasCreatureSubtype,
  isCreature,
} from '../../../rules-characteristics.mjs'
import { canAuraEnchantCreature, findAvailableBattlefieldPosition } from '../../../rules-permanents.mjs'
import {
  changeLifeTotalForRules,
  clearCardAttachments,
  countBattlefieldExit,
  getRuntimeArray,
  markCardDiscardedThisTurn,
  sacrificePermanentForRules,
} from '../../../rules-state.mjs'
import { getAdditionalPlusOneCounters } from '../../../rules-state/counter-replacements.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../../../rules-state/rules-counters.mjs'
import { returnGraveyardPermanentToBattlefield } from '../../../rules-state/rules-graveyard-returns.mjs'
import { returnExiledCardToBattlefield } from '../../../rules-state/rules-linked-exile.mjs'
import { moveCardToGraveyard, moveCardToHand } from '../../../table/card-movement.mjs'
import { shuffleCards, shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { crewedThisTurn, noteCrewedBy, noteSaddledBy } from '../../damage-history.mjs'
import { recordPlayerBend } from '../../domains/mana-rules.mjs'
import { evaluateQuantity } from '../../quantities.mjs'
import { randomInt } from '../../random.mjs'
import { liveSourceEntry } from '../../refs.mjs'
import { sourceMatchesSnapshot } from '../../source-object.mjs'
import { getGraveyardGen } from '../../zone-generation.mjs'
import { payableLife } from '../../spell-cast-helpers.mjs'
import { isLinkedToSourceExile, unlinkExiledCard } from './shared.mjs'
import { randomUUID } from 'node:crypto'

export const PROCEDURE_CLONE_AND_CAST_MARKS = {
  // Intensify: each card named data.cardName owned by player data.ownerSeatId,
  // in any zone or on the stack, gets one more intensity.
  cardsIntensified: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const { cardName, ownerSeatId } = step.data ?? {}
    if (typeof cardName !== 'string') return undefined
    const cards = []
    for (const seat of seats) {
      for (const candidate of [...(seat.mainDeck ?? []), ...(seat.handCards ?? []), ...(seat.battlefieldCards ?? []),
        ...(seat.graveyardCards ?? []), ...(seat.exileCards ?? []), ...(seat.commanderCard ? [seat.commanderCard] : []),
        ...(seat.pendingMadness?.card ? [seat.pendingMadness.card] : [])]) {
        cards.push({ card: candidate, ownerSeatId: candidate.ownerSeatId ?? seat.id })
      }
    }
    for (const item of turnState.stack ?? []) {
      if (item.cardSnapshot) cards.push({ card: item.cardSnapshot, ownerSeatId: item.cardSnapshot.ownerSeatId ?? item.ownerSeatId })
    }
    if (stackObject.cardSnapshot) {
      cards.push({ card: stackObject.cardSnapshot, ownerSeatId: stackObject.cardSnapshot.ownerSeatId ?? stackObject.ownerSeatId })
    }
    const seenCardIds = new Set()
    for (const { card: candidate, ownerSeatId: candidateOwnerSeatId } of cards) {
      if (candidate.name !== cardName || candidateOwnerSeatId !== ownerSeatId || typeof candidate.id !== 'string'
        || seenCardIds.has(candidate.id)) continue
      seenCardIds.add(candidate.id)
      const intensity = getCardIntensity(candidate)
      if (intensity >= Number.MAX_SAFE_INTEGER) continue
      candidate.intensity = intensity + 1
      ctx.events.push({ type: 'intensity-changed', cardId: candidate.id, seatId: ownerSeatId, cardName: candidate.name,
        intensity: candidate.intensity })
    }
    return undefined
  },
  // Player data.seatId puts the cards of their hand on the bottom of their
  // library in the chosen order (data.selectedCardIds, the first at the very
  // bottom).
  handPutOnLibraryBottomInOrder: (ctx, step) => {
    const seat = ctx.seats.find((item) => item.id === step.data?.seatId && !item.isEliminated)
    if (!seat) return undefined
    const order = step.data?.selectedCardIds ?? []
    const hand = seat.handCards ?? []
    const ordered = [...order.map((id) => hand.find((card) => card.id === id)).filter(Boolean),
      ...hand.filter((card) => !order.includes(card.id))]
    seat.handCards = []
    seat.handCount = 0
    seat.mainDeck ??= []
    seat.mainDeck.unshift(...ordered)
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  // Remove data.amount data.counterType counters from the source (tapping it
  // first with data.tap) and report the removal.
  sourceCountersRemovedReported: (ctx, step) => {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const rawAmount = step.data?.amount
    const amount = Number.isSafeInteger(rawAmount)
      ? rawAmount
      : (rawAmount && typeof rawAmount === 'object' ? Math.max(0, evaluateQuantity(ctx, rawAmount)) : 0)
    if (!source || amount <= 0) return undefined
    if (step.data?.tap === true) source.card.rotation = 90
    adjustPermanentCounter(source.card, step.data.counterType, -amount)
    ctx.events.push({ type: 'counter-removed', cardId: source.card.id, seatId: source.seat.id,
      counterType: step.data.counterType, amount, remaining: getCounterAmount(source.card, step.data.counterType) })
    return undefined
  },
  // Strixhaven Stadium: put a point counter on the source; at ten or more,
  // remove them all and player data.seatId loses the game.
  pointCounterAddedLoseAtTen: (ctx, step) => {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const opponent = ctx.seats.find((item) => item.id === step.data?.seatId && !item.isEliminated)
    if (!source || !opponent || opponent.id === ctx.stackObject.controllerSeatId) return undefined
    const added = adjustPermanentCounter(source.card, 'point', 1)
    if (added <= 0) return undefined
    const points = getCounterAmount(source.card, 'point')
    ctx.events.push({ type: 'counter-added', cardId: source.card.id, seatId: source.seat.id, counterType: 'point',
      amount: added, remaining: points })
    if (points >= 10) {
      adjustPermanentCounter(source.card, 'point', -points)
      ctx.events.push({ type: 'counter-removed', cardId: source.card.id, seatId: source.seat.id, counterType: 'point',
        amount: points, remaining: 0 })
      opponent.pendingLossReason = 'effect'
    }
    return undefined
  },
  // Doors of Durin: the controller's top library card, still the creature
  // card named by `card`, is revealed and enters tapped and attacking
  // (like the source); it gains trample with a Dwarf and hexproof with an Elf
  // until the controller's next turn.
  topCreatureEntersTappedAttacking: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const seat = seats.find((item) => item.id === stackObject.controllerSeatId && !item.isEliminated)
    if (!seat || seat.mainDeck?.at(-1)?.id !== step.card) return undefined
    const [creature] = seat.mainDeck.splice(seat.mainDeck.length - 1, 1)
    creature.ownerSeatId ??= seat.id
    creature.rotation = 90
    creature.isFlipped = false
    creature.isTransformed = false
    creature.enteredTurnNumber = turnState.turnNumber
    const position = findAvailableBattlefieldPosition(seat)
    creature.x = position.x
    creature.y = position.y
    seat.battlefieldCards ??= []
    seat.battlefieldCards.push(creature)
    seat.battlefieldCount = seat.battlefieldCards.length
    seat.deckCount = seat.mainDeck.length
    ctx.events.push({ type: 'card-revealed', seatId: seat.id, cardId: creature.id, name: creature.name, reason: 'Doors of Durin' },
      { type: 'permanent-entered', cardId: creature.id, seatId: seat.id, ownerSeatId: creature.ownerSeatId,
        name: creature.name, typeLine: creature.type_line, keywords: creature.keywords ?? [],
        keywordValues: creature.keywordValues, tokens: creature.tokens ?? [] })
    const sourceAttack = (turnState.attackers ?? []).find((attacker) => attacker.cardId === stackObject.sourceCardId)
    if (sourceAttack) {
      const attack = { cardId: creature.id,
        ...(sourceAttack.defenderSeatId !== undefined ? { defenderSeatId: sourceAttack.defenderSeatId } : {}),
        ...(sourceAttack.defenderCardId !== undefined ? { defenderCardId: sourceAttack.defenderCardId } : {}) }
      turnState.attackers.push(attack)
    }
    const controlsSubtype = (subtype) => (seat.battlefieldCards ?? []).some((permanent) =>
      hasCreatureSubtype(permanent, subtype, deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)))
    for (const [subtype, keyword] of [['Dwarf', 'Trample'], ['Elf', 'Hexproof']]) {
      if (controlsSubtype(subtype)) {
        const timestamp = Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1
        turnState.nextEffectTimestamp = timestamp + 1
        getRuntimeArray(turnState, 'continuousEffects').push({
          id: randomUUID(),
          timestamp,
          targetCardId: creature.id,
          controllerSeatId: seat.id,
          duration: 'untilControllerNextTurn',
          layer: 'ability',
          operation: { type: 'addKeyword', keyword },
        })
      }
    }
    return undefined
  },
  // Treasure Chest's 20: the library card named by `card` goes to the
  // controller's hand, or onto the battlefield when it is an artifact and
  // binding data.destination chose 'battlefield'; then the library is
  // shuffled.
  searchedCardToHandOrBattlefield: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const seat = seats.find((item) => item.id === stackObject.controllerSeatId && !item.isEliminated)
    const card = seat?.mainDeck?.find((item) => item.id === step.card)
    if (!seat || !card) return 'Choose a card still in your library for Treasure Chest.'
    const toBattlefield = ctx.bindings?.[step.data?.destination]?.value === 'battlefield'
      && /\bArtifact\b/i.test((card.type_line ?? '').split('//', 1)[0])
    if (toBattlefield && isBattlefieldEntryProhibitedFromZone(seats, card, 'library')) {
      return 'That artifact card cannot enter the battlefield from the library.'
    }
    card.ownerSeatId ??= seat.id
    if (!toBattlefield) {
      const moved = moveCardToHand(seats, { id: card.id, targetSeatId: seat.id })
      if (!moved.ok) return moved.error
    } else {
      seat.mainDeck.splice(seat.mainDeck.indexOf(card), 1)
      card.isFlipped = false
      card.isMonstrous = false
      card.rotation = 0
      const position = findAvailableBattlefieldPosition(seat)
      card.x = position.x
      card.y = position.y
      seat.battlefieldCards.push(card)
      ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: seat.id, ownerSeatId: card.ownerSeatId,
        name: card.name, scryfallUri: card.scryfall_uri, typeLine: card.type_line, keywords: card.keywords ?? [],
        keywordValues: card.keywordValues, tokens: card.tokens ?? [] })
    }
    seat.deckCount = seat.mainDeck.length
    shuffleLibraryForEffect(seat, ctx.events)
    return undefined
  },
  // The nontoken card named by `card` in player data.seatId's graveyard is
  // exiled with the source.
  graveyardCardExiledWithSource: (ctx, step) => {
    const discarder = ctx.seats.find((seat) => seat.id === step.data?.seatId && !seat.isEliminated)
    const discarded = discarder?.graveyardCards?.find((card) => card.id === step.card)
    const source = liveSourceEntry(ctx) ?? findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!discarder || !discarded || discarded.isToken === true || !source) return undefined
    const expectedGyGen = ctx.stackObject?.eventCardGyGen
    if (Number.isSafeInteger(expectedGyGen) && getGraveyardGen(discarded) !== expectedGyGen) return undefined
    discarder.graveyardCards.splice(discarder.graveyardCards.indexOf(discarded), 1)
    discarder.graveyardCount = discarder.graveyardCards.length
    const owner = ctx.seats.find((seat) => seat.id === (discarded.ownerSeatId ?? discarder.id)) ?? discarder
    discarded.exiledWithCardId = source.card.id
    discarded.exiledWithSourceExits = source.card.battlefieldExits ?? 0
    owner.exileCards ??= []
    owner.exileCards.push(discarded)
    owner.exileCount = owner.exileCards.length
    ctx.events.push({ type: 'cards-left-graveyard', seatId: discarder.id, cardIds: [discarded.id] })
    return undefined
  },
  // The card named by `card`, exiled with the source, goes to its owner's
  // graveyard (no event, as the legacy Currency Converter did).
  linkedExileCardToOwnerGraveyard: (ctx, step) => {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!source) return undefined
    const exileOwner = ctx.seats.find((seat) => seat.exileCards?.some((card) => card.id === step.card
      && isLinkedToSourceExile(ctx, card, source.card.id, source.card)))
    const selected = exileOwner?.exileCards?.find((card) => card.id === step.card)
    if (!exileOwner || !selected) return undefined
    exileOwner.exileCards.splice(exileOwner.exileCards.indexOf(selected), 1)
    exileOwner.exileCount = exileOwner.exileCards.length
    unlinkExiledCard(selected)
    const owner = ctx.seats.find((seat) => seat.id === (selected.ownerSeatId ?? exileOwner.id)) ?? exileOwner
    putCardIntoGraveyard(owner, selected, { from: 'exile', seats: ctx.seats, turnState: ctx.turnState })
    return undefined
  },
  // Polygraph Orb enters: of the inspected cards (data.cardIds), the chosen
  // ones (data.selectedCardIds) go to the controller's hand and the rest to
  // the graveyard; the controller loses 2 life.
  inspectedCardsToHandRestToGraveyard: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    if (!controller) return 'Polygraph Orb cannot inspect its controller’s library.'
    const inspected = (step.data?.cardIds ?? []).map((id) => controller.mainDeck?.find((card) => card.id === id))
    if (inspected.some((card) => !card)) return 'Polygraph Orb’s inspected cards are no longer in your library.'
    const selected = new Set(step.data?.selectedCardIds ?? [])
    for (const card of inspected) {
      const moved = selected.has(card.id)
        ? moveCardToHand(seats, { id: card.id, targetSeatId: controller.id })
        : moveCardToGraveyard(seats, { id: card.id, targetSeatId: controller.id }, { turnState: turnState })
      if (!moved.ok) return moved.error
    }
    ctx.events.push(...inspected.map((card) => ({
      type: selected.has(card.id) ? 'card-revealed-into-hand' : 'card-moved', seatId: controller.id, cardId: card.id,
      cardName: card.name, ...(selected.has(card.id) ? { sourceCardId: stackObject.sourceCardId }
        : { fromZone: 'library', toZone: 'graveyard', sourceCardId: stackObject.sourceCardId }),
    })))
    changeLifeTotalForRules(seats, turnState, controller.id, -2, ctx.events, { reason: 'Polygraph Orb' })
    return undefined
  },
  // Player data.seatId discards the hand card named by `card` (straight
  // to its owner's graveyard) or sacrifices it if it is a creature they
  // control.
  // The player is data.seatId, or else the one holding or controlling the card.
  chosenCardDiscardedOrSacrificed: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const opponent = seats.find((item) => !item.isEliminated && (step.data?.seatId !== undefined ? item.id === step.data.seatId
      : (item.handCards ?? []).some((card) => card.id === step.card) || (item.battlefieldCards ?? []).some((card) => card.id === step.card)))
    if (!opponent) return undefined
    const handCard = opponent.handCards?.find((card) => card.id === step.card)
    const permanent = findBattlefieldCard(seats, step.card)
    if (handCard) {
      opponent.handCards.splice(opponent.handCards.indexOf(handCard), 1)
      opponent.handCount = opponent.handCards.length
      const owner = seats.find((item) => item.id === handCard.ownerSeatId) ?? opponent
      putCardIntoGraveyard(owner, handCard, { from: 'hand', seats, turnState })
      markCardDiscardedThisTurn(turnState, handCard.id)
      ctx.events.push({ type: 'card-discarded', seatId: opponent.id, cardId: handCard.id, cardName: handCard.name,
        sourceCardId: stackObject.sourceCardId })
      return undefined
    }
    if (permanent?.seat.id === opponent.id
      && isCreature(permanent.card, deriveCardCharacteristics(permanent.card, turnState.continuousEffects ?? [], seats, turnState))) {
      const sacrificed = sacrificePermanentForRules(seats, turnState, step.card)
      if (sacrificed) ctx.events.push(sacrificed.event)
      return undefined
    }
    return 'The chosen card can no longer be discarded or sacrificed.'
  },
  // The inspected top cards (data.cardIds) of the controller's library: the
  // card chosen in binding data.choice (unless 'decline') enters the
  // battlefield, and the rest go to the bottom in a random order.
  inspectedCardEntersRestBottom: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const controller = seats.find((item) => item.id === stackObject.controllerSeatId && !item.isEliminated)
    const library = controller?.mainDeck
    if (!controller || !Array.isArray(library)) return 'Vivien’s Arkbow cannot inspect its controller’s library.'
    const ids = new Set(step.data?.cardIds ?? [])
    const inspected = library.filter((card) => ids.has(card.id))
    const chosenId = ctx.bindings?.[step.data?.choice]?.value
    const selected = chosenId && chosenId !== 'decline'
      && !isBattlefieldEntryProhibitedFromZone(seats, inspected.find((card) => card.id === chosenId), 'library')
      ? inspected.find((card) => card.id === chosenId) : undefined
    controller.mainDeck = library.filter((card) => !ids.has(card.id))
    const rest = inspected.filter((card) => card.id !== selected?.id)
    shuffleCards(rest)
    controller.mainDeck.unshift(...rest)
    controller.deckCount = controller.mainDeck.length
    if (selected) {
      selected.ownerSeatId ??= controller.id
      selected.rotation = 0
      selected.isFlipped = false
      selected.isTransformed = false
      selected.enteredTurnNumber = turnState.turnNumber
      const position = findAvailableBattlefieldPosition(controller)
      selected.x = position.x
      selected.y = position.y
      controller.battlefieldCards ??= []
      controller.battlefieldCards.push(selected)
      controller.battlefieldCount = controller.battlefieldCards.length
      ctx.events.push({ type: 'permanent-entered', cardId: selected.id, seatId: controller.id, ownerSeatId: selected.ownerSeatId,
        name: selected.name, typeLine: selected.type_line, keywords: selected.keywords ?? [],
        keywordValues: selected.keywordValues, tokens: selected.tokens ?? [] })
    }
    return undefined
  },
  // Wand of Denial: the controller pays 2 life and the top card of player
  // data.seatId's library, still the card named by `card`, goes to its
  // owner's graveyard.
  lifePaidToMillTopCard: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const target = seats.find((item) => item.id === step.data?.seatId && !item.isEliminated)
    const controller = seats.find((item) => item.id === stackObject.controllerSeatId && !item.isEliminated)
    if (!target || target.mainDeck?.at(-1)?.id !== step.card || !controller || payableLife(seats, turnState, controller) < 2) return undefined
    changeLifeTotalForRules(seats, turnState, controller.id, -2, ctx.events, { reason: step.data?.reason })
    const [card] = target.mainDeck.splice(target.mainDeck.length - 1, 1)
    target.deckCount = target.mainDeck.length
    const owner = seats.find((item) => item.id === card.ownerSeatId) ?? target
    putCardIntoGraveyard(owner, card, { from: 'library', seats, turnState })
    ctx.events.push({ type: 'card-moved', cardId: card.id, fromZone: 'library', toZone: 'graveyard', seatId: owner.id,
      sourceCardId: stackObject.sourceCardId })
    return undefined
  },
  // The library card named by `card` (player data.seatId's library) goes to
  // its owner's graveyard.
  libraryCardToOwnerGraveyard: (ctx, step) => {
    // data.seatId: the library's seat, or 'controller'.
    const seatId = step.data?.seatId === 'controller' ? ctx.stackObject.controllerSeatId : step.data?.seatId
    const seat = ctx.seats.find((item) => item.id === seatId && !item.isEliminated)
    const library = seat?.mainDeck
    const index = library?.findIndex((card) => card.id === step.card) ?? -1
    if (index < 0) return 'The selected card is no longer among the top three cards of the library.'
    const [selected] = library.splice(index, 1)
    selected.ownerSeatId ??= seat.id
    const owner = ctx.seats.find((item) => item.id === selected.ownerSeatId) ?? seat
    putCardIntoGraveyard(owner, selected, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
    seat.deckCount = library.length
    ctx.events.push({ type: 'card-moved', cardId: selected.id, fromZone: 'library', toZone: 'graveyard', seatId: owner.id,
      sourceCardId: ctx.stackObject.sourceCardId, reason: step.data?.reason })
    return undefined
  },
  // Soul Separator: exile the creature card named by `card` from a
  // graveyard; create a 1/1 flying Spirit copy of it and a black Zombie with
  // its power and toughness.
  soulSeparatorTokensCreated: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const graveyard = seats.find((seat) => seat.graveyardCards?.some((card) => card.id === step.card))
    const card = graveyard?.graveyardCards.find((item) => item.id === step.card)
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    if (!graveyard || !card || !controller || card.isToken === true || !/\bCreature\b/i.test(card.type_line ?? '')) return undefined
    const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    graveyard.graveyardCards.splice(graveyard.graveyardCards.indexOf(card), 1)
    graveyard.graveyardCount = graveyard.graveyardCards.length
    graveyard.exileCards ??= []
    graveyard.exileCards.push(card)
    graveyard.exileCount = graveyard.exileCards.length
    const position = findAvailableBattlefieldPosition(controller)
    const [types, subtypes = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
    const tokens = [
      { ...card, id: randomUUID(), ownerSeatId: controller.id,
        type_line: `Token ${types.replace(/\bLegendary\b/g, '').trim()} — ${[...new Set([...subtypes.split(/\s+/).filter(Boolean), 'Spirit'])].join(' ')}`,
        power: 1, toughness: 1, colors: characteristics.colors ?? [],
        keywords: [...new Set([...(characteristics.keywords ?? []), 'Flying'])] },
      { id: randomUUID(), ownerSeatId: controller.id, name: 'Zombie', type_line: 'Token Creature — Zombie',
        power: characteristics.power ?? 0, toughness: characteristics.toughness ?? 0, colors: ['B'], keywords: [],
        oracle_text: '', isToken: true, rotation: 0, damageMarked: 0 },
    ]
    controller.battlefieldCards ??= []
    tokens.forEach((token, index) => {
      token.isToken = true
      token.isFlipped = false
      token.isTransformed = false
      token.rotation = 0
      token.damageMarked = 0
      token.x = position.x + index * 30
      token.y = position.y
      token.enteredTurnNumber = turnState.turnNumber
      controller.battlefieldCards.push(token)
      ctx.events.push({ type: 'permanent-entered', cardId: token.id, seatId: controller.id, typeLine: token.type_line,
        cardName: token.name },
      { type: 'token-created', cardId: token.id, seatId: controller.id, typeLine: token.type_line, tokenName: token.name })
    })
    return undefined
  },
  // The source land becomes a copy of the land named by `card` and keeps
  // its copy ability.
  sourceCopiedLand: (ctx, step) => {
    const { seats, stackObject } = ctx
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)
    const target = findBattlefieldCard(seats, step.card)
    const stageAbility = getCardLandRulesDefinition(stackObject.cardSnapshot)
      ?.activatedAbilities?.find((ability) => ability.instructions?.some((inst) =>
        inst.program?.some?.((s) => s.op === 'mark' && s.mark === 'sourceCopiedLand')))
    const targetDefinition = target ? target.card.landRulesDefinition ?? getCardLandRulesDefinition(target.card) : null
    if (!source || !target || !/\bLand\b/i.test(target.card.type_line ?? '') || !stageAbility || !targetDefinition) return undefined
    const copiedCard = target.card
    const originalName = source.card.copiedLandOriginalName ?? source.card.name
    for (const field of ['type_line', 'mana_cost', 'oracle_text', 'produced_mana', 'keywords', 'keywordValues',
      'keywordCosts', 'power', 'toughness', 'colors', 'tokens']) {
      if (copiedCard[field] === undefined) delete source.card[field]
      else source.card[field] = structuredClone(copiedCard[field])
    }
    source.card.name = copiedCard.name
    source.card.copiedLandOriginalName = originalName
    source.card.landRulesDefinition = { ...structuredClone(targetDefinition),
      activatedAbilities: [...(targetDefinition.activatedAbilities ?? []), structuredClone(stageAbility)] }
    delete source.card.landRulesDefinitions
    ctx.events.push({ type: 'permanent-copied', cardId: source.card.id, targetCardId: copiedCard.id, seatId: source.seat.id,
      cardName: source.card.name })
    return undefined
  },
  // The source becomes a copy of the nontoken artifact named by `card` that
  // you control with mana value data.manaValue.
  sourceCopiedArtifact: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)
    const target = findBattlefieldCard(seats, step.card)
    const targetCharacteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState) : null
    if (!source || !target || target.card.isToken === true || target.seat.id !== stackObject.controllerSeatId
      || !/\bArtifact\b/i.test(targetCharacteristics?.typeLine ?? '') || target.card.cmc !== step.data?.manaValue) return undefined
    const copiedCard = target.card
    const targetDefinition = copiedCard.landRulesDefinition ?? getCardLandRulesDefinition(copiedCard)
    for (const field of ['type_line', 'mana_cost', 'cmc', 'oracle_text', 'produced_mana', 'keywords', 'keywordValues',
      'keywordCosts', 'power', 'toughness', 'colors', 'loyalty', 'tokens', 'card_faces', 'startingIntensity',
      'rulesKeywordAbilities']) {
      if (copiedCard[field] === undefined) delete source.card[field]
      else source.card[field] = structuredClone(copiedCard[field])
    }
    source.card.name = copiedCard.name
    if (targetDefinition) source.card.landRulesDefinition = structuredClone(targetDefinition)
    else delete source.card.landRulesDefinition
    delete source.card.landRulesDefinitions
    delete source.card.copiedLandOriginalName
    ctx.events.push({ type: 'permanent-copied', cardId: source.card.id, targetCardId: copiedCard.id, seatId: source.seat.id,
      cardName: source.card.name })
    return undefined
  },
  // The source becomes a copy of the permanent card named by `card` in a
  // graveyard until end of turn (also a land).
  sourceCopiedGraveyardPermanentAsLand: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)
    const target = seats.flatMap((seat) => seat.graveyardCards ?? []).find((item) => item.id === step.card)
    if (!source || !target || target.isToken === true
      || !/\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(target.type_line ?? '')) return undefined
    const characteristics = deriveCardCharacteristics(target, turnState.continuousEffects ?? [], seats, turnState)
    const [copiedTypes, copiedSubtypes = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
    const typeLine = /\bLand\b/i.test(copiedTypes) ? characteristics.typeLine
      : `${copiedTypes} Land${copiedSubtypes ? ` — ${copiedSubtypes}` : ''}`
    getRuntimeArray(turnState, 'continuousEffects').push({
      id: randomUUID(), targetCardId: source.card.id, duration: 'untilEndOfTurn', layer: 'copy',
      operation: { type: 'copyCharacteristics', typeLine, power: characteristics.power ?? 0,
        toughness: characteristics.toughness ?? 0, colors: characteristics.colors ?? [],
        keywords: characteristics.keywords ?? [], allCreatureTypes: characteristics.allCreatureTypes === true },
      timestamp: turnState.nextEffectTimestamp ?? 1,
    })
    turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
    ctx.events.push({ type: 'permanent-copied', cardId: source.card.id, targetCardId: target.id, seatId: source.seat.id,
      cardName: source.card.name })
    return undefined
  },
  // The source becomes a copy of its imprinted creature card until end of
  // turn, also an artifact Vehicle.
  imprintedCreatureCopiedUntilEndOfTurn: (ctx) => {
    const { seats, turnState, stackObject } = ctx
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)
    const target = seats.flatMap((seat) => seat.exileCards ?? []).find((item) => item.id === source?.card.imprintedCardId)
    if (!source || !target || !/\bCreature\b/i.test(target.type_line ?? '')) return undefined
    const characteristics = deriveCardCharacteristics(target, turnState.continuousEffects ?? [], seats, turnState)
    const [copiedTypes, copiedSubtypes = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
    const typeSet = new Set(`${copiedTypes} Artifact`.split(/\s+/))
    typeSet.add('Creature')
    const subtypeSet = new Set([...copiedSubtypes.split(/\s+/).filter(Boolean), 'Vehicle'])
    getRuntimeArray(turnState, 'continuousEffects').push({
      id: randomUUID(), targetCardId: source.card.id, duration: 'untilEndOfTurn', layer: 'copy',
      operation: { type: 'copyCharacteristics', typeLine: `${[...typeSet].join(' ')} — ${[...subtypeSet].join(' ')}`,
        power: characteristics.power ?? 0, toughness: characteristics.toughness ?? 0, colors: characteristics.colors ?? [],
        keywords: characteristics.keywords ?? [], allCreatureTypes: characteristics.allCreatureTypes === true },
      timestamp: turnState.nextEffectTimestamp ?? 1,
    })
    turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
    ctx.events.push({ type: 'permanent-copied', cardId: source.card.id, targetCardId: target.id, seatId: source.seat.id,
      cardName: source.card.name })
    return undefined
  },
  // Book of Vile Darkness: with Eye of Vecna and Hand of Vecna exiled with
  // the source, create Vecna, an 8/8 indestructible token with their
  // triggered abilities.
  exiledVecnaPiecesBecomeToken: (ctx) => {
    const { seats, turnState, stackObject } = ctx
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const exiled = seats.flatMap((seat) => seat.exileCards ?? [])
      .filter((card) => isLinkedToSourceExile(ctx, card, stackObject.sourceCardId) && ['Eye of Vecna', 'Hand of Vecna'].includes(card.name))
    if (!controller || new Set(exiled.map((card) => card.name)).size !== 2) return undefined
    const token = { id: randomUUID(), name: 'Vecna', type_line: 'Token Legendary Creature — Zombie God',
      colors: ['B'], power: 8, toughness: 8, keywords: ['Indestructible'], isToken: true, ownerSeatId: controller.id,
      copiedTriggeredAbilities: exiled.flatMap((card) => getCardTriggers(card)),
      rotation: 0, damageMarked: 0, enteredTurnNumber: turnState.turnNumber }
    const position = findAvailableBattlefieldPosition(controller)
    token.x = position.x
    token.y = position.y
    controller.battlefieldCards ??= []
    controller.battlefieldCards.push(token)
    ctx.events.push({ type: 'permanent-entered', cardId: token.id, seatId: controller.id, typeLine: token.type_line,
      cardName: token.name },
    { type: 'token-created', cardId: token.id, seatId: controller.id, typeLine: token.type_line, tokenName: token.name })
    return undefined
  },
  // Getaway Barrel: reveal the top data.count cards of the controller's
  // library, put a creature card from among them at random onto the
  // battlefield, and the rest on the bottom in a random order.
  topCardsRevealedRandomCreatureEnters: (ctx, step) => {
    const { seats, turnState } = ctx
    const seat = seats.find((item) => item.id === ctx.stackObject.controllerSeatId && !item.isEliminated)
    if (!seat || !Array.isArray(seat.mainDeck)) return 'The library is unavailable.'
    const count = Math.min(step.data?.count ?? 0, seat.mainDeck.length)
    const topCards = seat.mainDeck.splice(seat.mainDeck.length - count, count)
    for (const card of topCards) {
      ctx.events.push({ type: 'card-revealed', seatId: seat.id, cardId: card.id, name: card.name, reason: step.data?.reason })
    }
    const creatureIndexes = topCards.flatMap((card, index) => /\bCreature\b/i.test((card.type_line ?? '').split('//', 1)[0])
      && !isBattlefieldEntryProhibitedFromZone(seats, card, 'library') ? [index] : [])
    const chosenIndex = creatureIndexes.length > 0 ? creatureIndexes[randomInt(creatureIndexes.length)] : -1
    if (chosenIndex >= 0 && !isBattlefieldEntryProhibitedFromZone(seats, topCards[chosenIndex], 'library')) {
      const [creature] = topCards.splice(chosenIndex, 1)
      creature.ownerSeatId ??= seat.id
      creature.rotation = 0
      creature.isFlipped = false
      creature.isTransformed = false
      creature.enteredTurnNumber = turnState.turnNumber
      const position = findAvailableBattlefieldPosition(seat)
      creature.x = position.x
      creature.y = position.y
      seat.battlefieldCards ??= []
      seat.battlefieldCards.push(creature)
      seat.battlefieldCount = seat.battlefieldCards.length
      ctx.events.push({ type: 'permanent-entered', cardId: creature.id, seatId: seat.id, ownerSeatId: creature.ownerSeatId,
        name: creature.name, typeLine: creature.type_line, keywords: creature.keywords ?? [],
        keywordValues: creature.keywordValues, tokens: creature.tokens ?? [] })
    }
    shuffleCards(topCards)
    seat.mainDeck.unshift(...topCards)
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  // Awaken / earthbend: the land named by `card` becomes a 0/0 creature
  // with haste (an Elemental for awaken) and gets data.amount +1/+1 counters.
  // data.kind is 'awaken' or 'earthbend'; the original characteristics are
  // kept for when the effect ends.
  landAnimatedWithCounters: (ctx, step) => {
    const { seats, turnState } = ctx
    const target = findBattlefieldCard(seats, step.card)
    const characteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState) : null
    if (!target || !/\bLand\b/i.test(characteristics?.typeLine ?? '')) return undefined
    const awaken = step.data?.kind === 'awaken'
    // ED2: Awaken's target is a land you control, checked again as the spell resolves (608.2b).
    if (awaken && ctx.stackObject?.controllerSeatId !== undefined && target.seat.id !== ctx.stackObject.controllerSeatId) return undefined
    const rawAmount = step.data?.amount
    const amount = Number.isSafeInteger(rawAmount)
      ? rawAmount
      : (rawAmount && typeof rawAmount === 'object' ? Math.max(0, evaluateQuantity(ctx, rawAmount)) : 0)
    const addCounters = () => {
      const previousCounters = Number.isSafeInteger(target.card.plusOneCounters) ? target.card.plusOneCounters : 0
      // MY6: counter-placement replacements (Solid Ground's own earthbend).
      const placed = amount > 0 ? amount + getAdditionalPlusOneCounters(target.seat, target.card, amount, seats, turnState) : amount
      const countersAdded = Math.min(placed, 999 - previousCounters)
      if (awaken && countersAdded <= 0) return
      target.card.plusOneCounters = previousCounters + countersAdded
      target.card.showPlusOneCounters = true
      if (!awaken) {
        target.card.earthbendReturnPending = true
        recordPlayerBend(turnState, ctx.stackObject?.controllerSeatId ?? target.seat.id, 'earthbend', ctx.events, ctx.seats)
      }
      if (countersAdded > 0) {
        ctx.events.push({ type: 'counter-added', cardId: target.card.id, seatId: target.seat.id, counterType: '+1/+1',
          amount: countersAdded })
      }
    }
    if (awaken) addCounters()
    const originalField = awaken ? 'awakenedLandOriginal' : 'earthbentOriginal'
    const hasHaste = () => target.card.keywords?.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'haste')
    if (!target.card[originalField]) {
      target.card[originalField] = { typeLine: target.card.type_line, power: target.card.power,
        toughness: target.card.toughness, showPowerToughness: target.card.showPowerToughness, addedHaste: !hasHaste() }
    }
    const [cardTypes, subtypeLine = ''] = target.card.type_line.split(/\s+[—-]\s+/, 2)
    const types = cardTypes.includes('Creature') ? cardTypes : `${cardTypes} Creature`
    if (awaken) {
      const subtypes = subtypeLine.split(/\s+/).filter(Boolean)
      if (!subtypes.some((subtype) => subtype.toLocaleLowerCase('en') === 'elemental')) subtypes.push('Elemental')
      target.card.type_line = `${types} — ${subtypes.join(' ')}`
    } else {
      target.card.type_line = `${types}${subtypeLine ? ` — ${subtypeLine}` : ''}`
    }
    target.card.power = '0'
    target.card.toughness = '0'
    target.card.showPowerToughness = true
    target.card.keywords ??= []
    if (!hasHaste()) target.card.keywords.push('Haste')
    if (!awaken) addCounters()
    return undefined
  },
  // Aura Swap: the Aura named by `card` returns to its owner's hand and
  // the Aura card data.handCardId enters attached to the same object.
  auraSwapped: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const source = findBattlefieldCard(seats, step.card)
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const attachment = source?.card.attachedToCardId ? findBattlefieldCard(seats, source.card.attachedToCardId) : null
    const handIndex = controller?.handCards?.findIndex((card) => card.id === step.data?.handCardId) ?? -1
    if (!source || source.seat.id !== controller?.id || !controller || !attachment || handIndex < 0
      || !/\bAura\b/i.test(source.card.type_line ?? '')
      || !/\bAura\b/i.test(controller.handCards[handIndex].type_line ?? '')) return undefined
    const incomingAura = controller.handCards[handIndex]
    // RV46 (702.65b): nothing happens if either half of the exchange can't be completed: the Aura is another object now (400.7), or
    // the one in hand can't enchant that permanent.
    if (!sourceMatchesSnapshot(ctx, source) || !canAuraEnchantCreature(incomingAura, attachment, controller.id, seats, turnState)) return undefined
    const ownerSeatId = Number.isSafeInteger(source.card.ownerSeatId) ? source.card.ownerSeatId : source.seat.id
    const owner = seats.find((seat) => seat.id === ownerSeatId) ?? source.seat
    clearCardAttachments(seats, source.card.id)
    source.seat.battlefieldCards.splice(source.seat.battlefieldCards.indexOf(source.card), 1)
    countBattlefieldExit(source.card)
    turnState.continuousEffects = (turnState.continuousEffects ?? [])
      .filter((effect) => effect.sourceCardId !== source.card.id && effect.targetCardId !== source.card.id)
    turnState.replacementEffects = (turnState.replacementEffects ?? [])
      .filter((effect) => effect.sourceCardId !== source.card.id && effect.targetCardId !== source.card.id)
    owner.handCards ??= []
    owner.handCards.push(source.card)
    owner.handCount = owner.handCards.length
    controller.handCards.splice(handIndex, 1)
    controller.handCount = controller.handCards.length
    incomingAura.attachedToCardId = attachment.card.id
    incomingAura.ownerSeatId = Number.isSafeInteger(incomingAura.ownerSeatId) ? incomingAura.ownerSeatId : controller.id
    incomingAura.x = source.card.x
    incomingAura.y = source.card.y
    incomingAura.rotation = 0
    incomingAura.enteredTurnNumber = turnState.turnNumber
    controller.battlefieldCards.push(incomingAura)
    ctx.events.push({ type: 'permanent-entered', cardId: incomingAura.id, seatId: controller.id,
      cardName: incomingAura.name, scryfallUri: incomingAura.scryfall_uri })
    return undefined
  },
  // Crew: the Vehicle named by `card` (controlled by the ability's
  // controller) becomes crewed by data.crewCardIds.
  vehicleCrewed: (ctx, step) => {
    if (step.card === ctx.stackObject?.sourceCardId && !liveSourceEntry(ctx)) return undefined
    const vehicle = findBattlefieldCard(ctx.seats, step.card)
    if (!vehicle || vehicle.seat.id !== ctx.stackObject.controllerSeatId) return undefined
    const vChars = deriveCardCharacteristics(vehicle.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    const vTypeLine = vChars?.typeLine ?? vehicle.card.type_line ?? ''
    if (!/\bArtifact\b/i.test(vTypeLine) || !/\bVehicle\b/i.test(vTypeLine)) return undefined
    const crewCardIds = Array.isArray(step.data?.crewCardIds) ? step.data.crewCardIds : []
    const firstCrewThisTurn = vehicle.card.isCrewedThisTurn !== true
    vehicle.card.isCrewedThisTurn = true
    if (step.data?.crewedByAssassin === true) vehicle.card.crewedByAssassinTurnNumber = ctx.turnState.turnNumber
    for (const crewCardId of crewCardIds) noteCrewedBy(vehicle.card, findBattlefieldCard(ctx.seats, crewCardId)?.card ?? { id: crewCardId })
    ctx.events.push({ type: 'vehicle-crewed', cardId: vehicle.card.id, seatId: vehicle.seat.id,
      crewCount: step.data?.crewCount ?? 0, crewCardIds: [...crewCardIds], firstCrewThisTurn })
    return undefined
  },
  // Saddle: the Mount named by `card` becomes saddled this turn (the
  // event is reported the first time each turn).
  mountSaddled: (ctx, step) => {
    if (step.card === ctx.stackObject?.sourceCardId && !liveSourceEntry(ctx)) return undefined
    const mount = findBattlefieldCard(ctx.seats, step.card)
    if (!mount) return undefined
    if (mount.card.saddledTurnNumber !== ctx.turnState.turnNumber) {
      ctx.events.push({ type: 'mount-saddled', cardId: mount.card.id, seatId: mount.seat.id,
        scryfallUri: mount.card.scryfall_uri })
    }
    mount.card.saddledTurnNumber = ctx.turnState.turnNumber
    // KW1: the creatures that saddled it this turn.
    const saddlers = noteSaddledBy(mount.card, step.data)
    // O22: every resolved saddle ability ("whenever this creature saddles a Mount"), the first of the turn or not.
    if (saddlers.length > 0) ctx.events.push({ type: 'saddle-resolved', cardId: mount.card.id, seatId: mount.seat.id, saddledByCardIds: [...saddlers] })
    return undefined
  },
  // Golden Argosy: the creatures that crewed the source this turn are exiled
  // until the next end step.
  crewedCreaturesExiledUntilEndStep: (ctx) => {
    const { seats, turnState, stackObject } = ctx
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)
    if (!source) return undefined
    for (const cardId of [...new Set(source.card.crewedByCardIdsThisTurn ?? [])]) {
      const crewed = findBattlefieldCard(seats, cardId)
      if (!crewed || !crewedThisTurn(source.card, cardId, crewed.card.battlefieldExits ?? 0) || !isCreature(crewed.card, deriveCardCharacteristics(crewed.card, turnState.continuousEffects ?? [],
        seats, turnState))) continue
      const owner = seats.find((seat) => seat.id === (Number.isSafeInteger(crewed.card.ownerSeatId)
        ? crewed.card.ownerSeatId : crewed.seat.id) && !seat.isEliminated)
      if (!owner) continue
      crewed.seat.battlefieldCards.splice(crewed.seat.battlefieldCards.indexOf(crewed.card), 1)
      countBattlefieldExit(crewed.card)
      crewed.seat.battlefieldCount = crewed.seat.battlefieldCards.length
      clearCardAttachments(seats, crewed.card.id)
      owner.exileCards ??= []
      crewed.card.goldenArgosyReturnAtNextEndStep = true
      crewed.card.goldenArgosyReturnControllerSeatId = stackObject.controllerSeatId
      crewed.card.goldenArgosySourceCardId = source.card.id
      crewed.card.goldenArgosySourceName = source.card.name
      owner.exileCards.push(crewed.card)
      owner.exileCount = owner.exileCards.length
      ctx.events.push({ type: 'creature-exiled', cardId: crewed.card.id, seatId: owner.id, ownerSeatId: owner.id,
        sourceCardId: source.card.id })
    }
    return undefined
  },
  // Golden Argosy's end-step return: the creatures it exiled return tapped
  // under their owners' control.
  crewedCreaturesReturnedTapped: (ctx) => {
    const { seats, turnState, stackObject } = ctx
    const dueCards = seats.flatMap((seat) => (seat.exileCards ?? []).map((card) => ({ seat, card })))
      .filter(({ card }) => card.goldenArgosyReturnAtNextEndStep === true && card.goldenArgosySourceCardId === stackObject.sourceCardId)
    for (const { seat: exileSeat, card } of dueCards) {
      const owner = seats.find((seat) => seat.id === (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exileSeat.id)
        && !seat.isEliminated)
      if (!owner) continue
      delete card.goldenArgosyReturnAtNextEndStep
      delete card.goldenArgosyReturnControllerSeatId
      delete card.goldenArgosySourceCardId
      const error = returnExiledCardToBattlefield(seats, turnState, exileSeat, card, owner, true, ctx.events)
      if (error) return error
    }
    return undefined
  },
  // The nontoken land card named by `card`, still in a graveyard, enters
  // the battlefield tapped under the controller's control.
  graveyardLandReturnedTapped: (ctx, step) => {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    if (!controller) return 'The Vehicle controller is no longer in the game.'
    const inGraveyard = ctx.seats.some((seat) => (seat.graveyardCards ?? []).some((card) => card.id === step.card
      && card.isToken !== true && /\bLand\b/i.test(card.type_line ?? '')))
    if (!inGraveyard) return undefined
    const error = returnGraveyardPermanentToBattlefield(ctx.seats, ctx.turnState, step.card, controller, ctx.events)
    if (error) return error
    const returned = controller.battlefieldCards.find((candidate) => candidate.id === step.card)
    if (returned) returned.rotation = 90
    return undefined
  },
}
