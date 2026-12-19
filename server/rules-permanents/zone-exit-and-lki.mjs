import { isDynamicNonAura } from '../engine/domains/layers-and-text.mjs'
import { needsLandEquilibriumSacrifice } from '../engine/domains/mana-rules.mjs'
import { hasLostAllAbilities, deriveCardCharacteristics } from '../rules-characteristics.mjs'
import { placePrintedEntryCounters } from '../engine/entry-counters.mjs'
import { cardHasRule, getCardRuleDefinition, isBattlefieldEntryProhibitedFromZone, isHistoricCard } from '../card-rules.mjs'
import { getLandEntryTapped, hasSubtype } from '../rules-mana.mjs'
import { applyShelteredValleyEntryReplacement } from '../rules-state.mjs'
import { hasLandsCantEnterBattlefield } from '../engine/domains/combat-and-damage-shields.mjs'
import { auraHasNothingToEnchant } from './attachments-and-mutations.mjs'
import { applyAsEntersCoinOrDice, findAvailableBattlefieldPosition, resolveGatherSpecimensSeat } from './etb-counters-and-choices.mjs'

export function putSourceFromHandOntoBattlefieldForRules(seats, turnState, stackObject, instruction, events) {
  const controller = seats.find((seat) =>
    seat.id === stackObject.controllerSeatId && !seat.isEliminated)
  const handIndex = controller?.handCards?.findIndex((card) =>
    card.id === stackObject.sourceCardId) ?? -1
  const card = handIndex >= 0 ? controller.handCards[handIndex] : null
  if (!controller || !card || !/\bLand\b/i.test((card.type_line ?? '').split('—', 1)[0])) return
  const entersTapped = instruction.tapped === true
    || getLandEntryTapped(
      seats,
      controller.id,
      card,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      turnState,
    ) === true
  const entryReplacement = applyShelteredValleyEntryReplacement(
    seats,
    turnState,
    controller.id,
    card,
  )
  if (!entryReplacement.ok) return entryReplacement.error
  events.push(...entryReplacement.sacrifices.map((sacrifice) => sacrifice.event))
  controller.handCards.splice(handIndex, 1)
  controller.handCount = controller.handCards.length
  card.ownerSeatId ??= controller.id
  card.isFlipped = false
  card.isTransformed = false
  card.rotation = entersTapped ? 90 : 0
  card.enteredTurnNumber = turnState.turnNumber
  delete card.sagaGrantedLandAbilities
  const position = findAvailableBattlefieldPosition(controller)
  card.x = position.x
  card.y = position.y
  controller.battlefieldCards ??= []
  controller.battlefieldCards.push(card)
  controller.battlefieldCount = controller.battlefieldCards.length
  events.push({
    type: 'permanent-entered',
    cardId: card.id,
    seatId: controller.id,
    ownerSeatId: card.ownerSeatId,
    name: card.name,
    scryfallUri: card.scryfall_uri,
    typeLine: card.type_line,
    enteredTapped: entersTapped,
    keywords: card.keywords ?? [],
    tokens: card.tokens ?? [],
  })
}

// Return an artifact card from a graveyard to the battlefield, with a
// finality counter when `finality` is set. Moved unchanged from rules-instructions.mjs.
export function returnArtifactFromGraveyardForRules(seats, turnState, stackObject, instruction, events) {
  const owner = seats.find((seat) =>
    seat.graveyardCards?.some((card) => card.id === instruction.targetCardId))
  const index = owner?.graveyardCards?.findIndex((card) =>
    card.id === instruction.targetCardId) ?? -1
  const card = index >= 0 ? owner.graveyardCards[index] : null
  if (!owner || !card || !/\bArtifact\b/i.test((card.type_line ?? '').split('—', 1)[0])
    || isBattlefieldEntryProhibitedFromZone(seats, card, 'graveyard', turnState)) {
    return
  }
  owner.graveyardCards.splice(index, 1)
  owner.graveyardCount = owner.graveyardCards.length
  card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : owner.id
  card.rotation = 0
  card.enteredTurnNumber = turnState.turnNumber
  if (instruction.finality !== false) card.finalityCounters = 1
  owner.battlefieldCards ??= []
  owner.battlefieldCards.push(card)
  owner.battlefieldCount = owner.battlefieldCards.length
  events.push(
    {
      type: 'permanent-entered',
      cardId: card.id,
      seatId: owner.id,
      cardName: card.name,
      scryfallUri: card.scryfall_uri,
    },
    {
      type: 'counter-added',
      cardId: card.id,
      seatId: owner.id,
      counterType: 'finality',
      amount: 1,
      remaining: 1,
    },
  )
}

// Return a nontoken card from a graveyard to the battlefield tapped under
// its owner's control. Moved unchanged from rules-instructions.mjs.
export function returnGraveyardCardTappedForRules(seats, turnState, stackObject, instruction, events) {
  const owner = seats.find((seat) =>
    seat.graveyardCards?.some((card) => card.id === instruction.targetCardId))
  const card = owner?.graveyardCards.find((item) => item.id === instruction.targetCardId)
  if (!owner || !card || card.isToken === true
    || isBattlefieldEntryProhibitedFromZone(seats, card, 'graveyard', turnState) || auraHasNothingToEnchant(seats, turnState, card, owner.id)) return
  owner.graveyardCards.splice(owner.graveyardCards.indexOf(card), 1)
  owner.graveyardCount = owner.graveyardCards.length
  owner.battlefieldCards ??= []
  const position = findAvailableBattlefieldPosition(owner)
  owner.battlefieldCards.push({
    ...card,
    isFlipped: false,
    isTransformed: false,
    rotation: 90,
    x: position.x,
    y: position.y,
    enteredTurnNumber: turnState.turnNumber,
  })
  events.push({
    type: 'permanent-entered',
    cardId: card.id,
    seatId: owner.id,
    cardName: card.name,
    scryfallUri: card.scryfall_uri,
  })
}

// Putting a card from hand onto the battlefield (face up, applying entry
// replacements, or face down). Moved unchanged from rules-instructions.mjs.

export function putFaceDownCardOntoBattlefield(seat, card, kind, turnState) {
  const position = findAvailableBattlefieldPosition(seat)
  card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
  card.isFlipped = true
  delete card.isMorphedFaceDown
  delete card.isDisguisedFaceDown
  delete card.isCloakedFaceDown
  delete card.isManifestedFaceDown
  delete card.isMegamorphFaceDown
  if (kind === 'cloak') card.isCloakedFaceDown = true
  else if (kind === 'morph') {
    card.isMorphedFaceDown = true
    if ((card.keywords ?? []).some((kw) => typeof kw === 'string' && kw.toLocaleLowerCase('en') === 'megamorph')) {
      card.isMegamorphFaceDown = true
    }
  } else card.isManifestedFaceDown = true
  card.rotation = 0
  card.x = position.x
  card.y = position.y
  card.enteredTurnNumber = turnState.turnNumber
  const entryTs = Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1
  card.battlefieldTimestamp = entryTs
  turnState.nextEffectTimestamp = entryTs + 1
  seat.battlefieldCards.push(card)
  seat.deckCount = seat.mainDeck.length
  return card
}

export function matchesHandPermanentFilter(card, filter, chosenCreatureType) {
  const typeLine = card.type_line ?? ''
  const types = typeLine.split('—', 1)[0]
  const subtypes = typeLine.split('—', 2)[1] ?? ''
  const permanent = /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(types)
  const creature = /\bCreature\b/i.test(types)
  const hasSubtype = (subtype) => typeof subtype === 'string'
    && (` ${subtypes.toLocaleLowerCase('en')} `)
      .includes(` ${subtype.toLocaleLowerCase('en')} `)
  if (filter === 'any') return true
  if (filter === 'creature') return creature
  if (filter === 'multicoloredCreature') {
    return creature && Array.isArray(card.colors) && card.colors.length > 1
  }
  if (filter === 'chosenCreatureType') {
    return creature && hasSubtype(chosenCreatureType)
  }
  if (filter === 'minotaurPermanent') return permanent && hasSubtype('Minotaur')
  if (filter === 'historicPermanent') return permanent && isHistoricCard(card)
  return false
}

// RV43 (303.4g): whether an Aura card put onto the battlefield without being cast has nothing it can legally enchant: it stays
// in its current zone.

export function putPermanentCardOntoBattlefield(seats, turnState, seat, card, events, fromZone) {
  if (/\bLand\b/i.test(String(card?.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0])
    && hasLandsCantEnterBattlefield(seats, turnState, cardHasRule, hasLostAllAbilities)) {
    return { ok: true, entered: false }
  }
  if (isBattlefieldEntryProhibitedFromZone(seats, card, fromZone, turnState)
    || (!isDynamicNonAura(card) && auraHasNothingToEnchant(seats, turnState, card, seat.id))) {
    return { ok: true, entered: false }
  }
  const isCreatureCard = /\bCreature\b/i.test((card.type_line ?? '').split('//', 1)[0])
  seat = resolveGatherSpecimensSeat(seats, turnState, seat, isCreatureCard)
  const landEqTriggered = needsLandEquilibriumSacrifice(seats, turnState, seat.id, card, deriveCardCharacteristics, hasLostAllAbilities, getCardRuleDefinition)
  const replacement = applyShelteredValleyEntryReplacement(seats, turnState, seat.id, card)
  if (!replacement.ok) return { ok: false, error: replacement.error }
  events.push(...replacement.sacrifices.map((sacrifice) => sacrifice.event))
  applyAsEntersCoinOrDice(seats, turnState, seat, card, events)
  const position = findAvailableBattlefieldPosition(seat)
  card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
  card.isFlipped = false
  card.isTransformed = false
  if (fromZone === 'library') card[Symbol.for('mtg.p65e.enteredFromLibrary')] = true
  delete card.faceDown
  delete card.isFaceDown
  delete card.isMorphedFaceDown
  delete card.isDisguisedFaceDown
  delete card.isCloakedFaceDown
  delete card.isManifestedFaceDown
  delete card.isMegamorphFaceDown
  delete card.isIllusionaryMaskFaceDown
  delete card.isArtifactCreature55FaceDown
  // How a land enters (tapped, with counters) is applied from its entry event (engine/land-entries.mjs).
  card.rotation = 0
  card.enteredTurnNumber = turnState.turnNumber
  const entryTs = Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1
  card.battlefieldTimestamp = entryTs
  turnState.nextEffectTimestamp = entryTs + 1
  delete card.sagaGrantedLandAbilities
  const chapter = placePrintedEntryCounters(seats, turnState, seat, card)
  card.x = position.x
  card.y = position.y
  seat.battlefieldCards ??= []
  seat.battlefieldCards.push(card)
  seat.battlefieldCount = seat.battlefieldCards.length
  events.push({
    type: 'permanent-entered',
    cardId: card.id,
    seatId: seat.id,
    ownerSeatId: card.ownerSeatId,
    name: card.name,
    scryfallUri: card.scryfall_uri,
    typeLine: card.type_line,
    ...(fromZone === 'exile' ? { enteredFromZone: 'exile' } : {}),
    ...chapter,
    keywords: card.keywords ?? [],
    keywordValues: card.keywordValues,
    tokens: card.tokens ?? [],
  })
  if (landEqTriggered) events.push({ type: 'land-equilibrium-sacrifice', seatId: seat.id })
  return { ok: true, entered: true }
}

// Fields describing a card's state in a zone, which a token copy doesn't keep.
