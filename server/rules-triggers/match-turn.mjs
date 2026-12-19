// Turn-step, life, counters, draw, scry, dice, coin, vote, clash, speed, dungeon,
// monarch, tap, attachment-host, and player-state trigger predicate matcher.
// Tier 1 module — imports no sibling with cycles under server/rules-triggers/.

import {
  getSeatLifeAtTurnStart,
  recordCreatureTapThisTurn,
  recordDiceRollOrdinalThisTurn,
} from '../engine/domains/turn-event-tracking.mjs'
import { counterRemoverSeatId } from '../engine/combat-and-notes.mjs'
import { matchesCounterPutting } from '../engine/counter-putting.mjs'
import {
  countLandsWithSubtype,
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasCreatureSubtype,
  isCreature,
} from '../rules-characteristics.mjs'
import { MAX_SPEED, matchesEnteringCard } from '../rules-state.mjs'
import { getCounterAmount, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'

export function matchTurnPredicates(matchCtx) {
  const {
    seats,
    turnState,
    events,
    event,
    definition,
    activeSeatId,
    drawNumberThisTurnByEvent,
    firstDrawStepDrawEvents,
    firstThisTurnEvents,
    firstAnyCounterEvents,
    leftTogetherCardIds,
    state,
  } = matchCtx
  if (Number.isSafeInteger(definition.requires.sourceCounterBelow)
    && getCounterAmount(
      findBattlefieldCard(seats, definition.sourceCardId)?.card,
      definition.requires.sourceCounterType,
    ) >= definition.requires.sourceCounterBelow) return false
  if (typeof definition.requires.sourceFlag === 'string') {
    const source = findBattlefieldCard(seats, definition.sourceCardId)?.card
    if (source?.[definition.requires.sourceFlag] !== turnState.turnNumber) return false
  }
  if (definition.requires.attachedSource === true
    && !findBattlefieldCard(seats, definition.sourceCardId)?.card.attachedToCardId) return false
  if (definition.requires.vorpalSwordAbilityTurnNumber === true
    && findBattlefieldCard(seats, definition.sourceCardId)?.card
      .vorpalSwordAbilityTurnNumber !== turnState.turnNumber) return false
  if (typeof definition.requires.attachedCreatureColor === 'string') {
    const source = findBattlefieldCard(seats, definition.sourceCardId)?.card
    const attached = source?.attachedToCardId
      ? findBattlefieldCard(seats, source.attachedToCardId)?.card
      : null
    const characteristics = attached
      ? deriveCardCharacteristics(
        attached,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      : null
    const colorCode = {
      white: 'W',
      blue: 'U',
      black: 'B',
      red: 'R',
      green: 'G',
    }[definition.requires.attachedCreatureColor.toLocaleLowerCase('en')]
    if (!colorCode || !characteristics?.colors.includes(colorCode)) return false
  }
  if (definition.requires.chosenOpponentUpkeep === true
    && findBattlefieldCard(seats, definition.sourceCardId)?.card.chosenOpponentSeatId
      !== event.seatId) return false
  if (definition.requires.eventLifeLoss === true
    && (event.type !== 'life-changed' || !Number.isSafeInteger(event.delta) || event.delta >= 0)) return false
  // A11J: "each lose exactly N life".
  if (Number.isSafeInteger(definition.requires.eventLifeLossExactly) && event.delta !== -definition.requires.eventLifeLossExactly) return false
  if (definition.requires.lifeLossByOwnSpellOrAbility === true
    && event.causedBySpellOrAbilityControllerSeatId !== definition.controllerSeatId) return false
  if (definition.requires.eventLifeGain === true
    && (event.type !== 'life-changed' || !Number.isSafeInteger(event.delta) || event.delta <= 0)) return false
  if (typeof definition.requires.eventSeatControlsArtifactNamed === 'string') {
    const eventSeat = seats.find((seat) => seat.id === event.seatId && !seat.isEliminated)
    if (!eventSeat?.battlefieldCards?.some((card) => card.name
      === definition.requires.eventSeatControlsArtifactNamed
      && /\bArtifact\b/i.test(deriveCardCharacteristics(
        card, turnState.continuousEffects ?? [], seats, turnState,
      ).typeLine.split(/\s+[—-]\s+/, 1)[0]))) return false
  }
  if (definition.requires.speedAdvanceAvailable === true
    && ((turnState.speedAdvancedSeatIdsThisTurn ?? []).includes(definition.controllerSeatId)
      || (seats.find((seat) => seat.id === definition.controllerSeatId)?.speed ?? 0) >= MAX_SPEED)) return false
  if (definition.requires.firstThisTurn === true && !firstThisTurnEvents.has(event)) return false
  if (definition.requires.firstAnyCounterThisTurn === true && !firstAnyCounterEvents.has(event)) return false
  if (definition.requires.secondCardDrawThisTurn === true
    && (drawNumberThisTurnByEvent.get(event) !== 2
      || event.seatId !== definition.controllerSeatId)) return false
  // SB5: the player's Nth card drawn this turn (the event's player; filters say whose).
  if (definition.requires.notFirstDrawStepDraw === true && firstDrawStepDrawEvents.has(event)) return false
  if (definition.requires.firstDrawStepDraw === true && !firstDrawStepDrawEvents.has(event)) return false
  if (Number.isSafeInteger(definition.requires.drawNumberThisTurn)
    && drawNumberThisTurnByEvent.get(event) !== definition.requires.drawNumberThisTurn) return false
  if (definition.requires.thirdCardDrawThisTurn === true
    && (drawNumberThisTurnByEvent.get(event) !== 3
      || event.seatId !== definition.controllerSeatId)) return false
  if (definition.requires.noMonarch === true
    && Number.isSafeInteger(turnState.monarchSeatId)) return false
  if (definition.requires.opponentCause === true
    && (!Number.isSafeInteger(event.causeControllerSeatId) || event.causeControllerSeatId === definition.controllerSeatId)) return false
  if (definition.event.dungeonRoomIndex !== undefined
    && definition.event.dungeonRoomIndex !== event.roomIndex) return false
  if (definition.event.roomDoorIndex !== undefined
    && definition.event.roomDoorIndex !== event.doorIndex) return false
  if (definition.requires.coinFlipWon === true && event.won !== true) return false
  if (definition.requires.coinFlipLost === true && event.won !== false) return false
  if (definition.requires.dieResultAtLeast !== undefined && !(event.result >= definition.requires.dieResultAtLeast)) return false
  // B3: a natural result ("whenever you roll a natural 20"): one of the dice rolled shows it.
  if (definition.requires.naturalDieResult !== undefined
    && !(Array.isArray(event.results) ? event.results : [event.result]).includes(definition.requires.naturalDieResult)) return false
  if (definition.requires.highestNaturalDie === true
    && !(Number.isSafeInteger(event.dieSides) && event.dieSides > 0
      && (Array.isArray(event.results) ? event.results : [event.result]).some((value) => value === event.dieSides))) return false
  if (definition.requires.untappedSource === true) {
    const source = findBattlefieldCard(seats, definition.sourceCardId)?.card
    if (!source || source.rotation === 90) return false
  }
  if (definition.requires.anotherCreatureOnBattlefield === true) {
    const hasCreature = seats.some((seat) => (seat.battlefieldCards ?? []).some((card) =>
      isCreature(card, deriveCardCharacteristics(
        card, turnState.continuousEffects ?? [], seats, turnState,
      ))))
    if (!hasCreature) return false
  }
  if (definition.requires.mindStoneHarnessed === true
    && findBattlefieldCard(seats, definition.sourceCardId)?.card.mindStoneHarnessed !== true) return false
  if (definition.requires.soulStoneHarnessed === true
    && findBattlefieldCard(seats, definition.sourceCardId)?.card.soulStoneHarnessed !== true) return false
  if (definition.requires.matchingVoteChoice === true) {
    const votes = Array.isArray(event.votes) ? event.votes : []
    const controllerVote = votes.find((vote) =>
      vote?.seatId === definition.controllerSeatId && typeof vote.choice === 'string')
    if (!controllerVote || !votes.some((vote) =>
      vote?.seatId !== definition.controllerSeatId
      && vote?.choice === controllerVote.choice)) return false
  }
  if (definition.requires.boobyTrapDrawMatch === true) {
    const source = findBattlefieldCard(seats, definition.sourceCardId)?.card
    if (!source || source.chosenOpponentSeatId !== event.seatId
      || typeof source.chosenCardName !== 'string'
      || source.chosenCardName.toLocaleLowerCase('en')
        !== event.cardName?.toLocaleLowerCase('en')) return false
  }
  // TV2: "Whenever a Forest an opponent controls becomes tapped": the tapped (untapped) permanent.
  if (definition.event.eventPermanent && !matchesEnteringCard(seats, turnState,
    { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId },
    definition.event.eventPermanent, event)) return false
  // P6.3C: Shinryu, Transcendent Rival — "When the chosen player loses the game".
  if (definition.event.chosenPlayerLoses === true) {
    const src = findBattlefieldCard(seats, definition.sourceCardId)?.card
    if (!src || !Number.isSafeInteger(src.chosenOpponentSeatId) || event.seatId !== src.chosenOpponentSeatId) return false
  }
  // P6.3F: Clash win filter (#10 Marvo).
  if (definition.event.clashWon === true && event.won !== true) return false
  // P6.3F: Construct a Cosmic Cube (#41) — when the seventh plan counter is put on this enchantment.
  if (Number.isSafeInteger(definition.event.reachesPlanCount)) {
    if (String(event.counterType ?? '').toLowerCase() !== 'plan') return false
    const src = findBattlefieldCard(seats, definition.sourceCardId)?.card
    const cur = Number.isSafeInteger(src?.counters?.plan) ? src.counters.plan : 0
    const added = Number.isSafeInteger(event.amount) ? event.amount : 1
    if (!(cur >= definition.event.reachesPlanCount && cur - added < definition.event.reachesPlanCount)) return false
  }
  const minDieResultVal = definition.event.minDieResult ?? definition.minDieResult
  const qualifyingDiceResults = Number.isSafeInteger(minDieResultVal)
    ? (Array.isArray(event.results) && event.results.length > 0 ? event.results : [event.result])
      .filter((r) => Number.isSafeInteger(r) && r >= minDieResultVal)
    : null
  if (qualifyingDiceResults !== null && qualifyingDiceResults.length === 0) return false
  state.qualifyingDiceResults = qualifyingDiceResults
  // PH1: "At the beginning of the upkeep of enchanted creature's controller" (or enchanted player, P6.4D Curse of Leeches).
  if (definition.event.attachedController === true) {
    const auraCard = findBattlefieldCard(seats, definition.sourceCardId)?.card
    if (Number.isSafeInteger(auraCard?.attachedToSeatId)) {
      if (event.seatId !== auraCard.attachedToSeatId) return false
    } else {
      const host = findBattlefieldCard(seats, auraCard?.attachedToCardId)
      if (!host || event.seatId !== host.seat.id) return false
    }
  }
  // AP1: the event's player ('seat'), the player attacked or dealt damage
  // ('targetSeat'), or the defending player of an attack on a player or
  // their planeswalker ('defender') is the player the source Aura enchants.
  if (['seat', 'targetSeat', 'defender'].includes(definition.event.enchantedPlayer)) {
    const enchanted = findBattlefieldCard(seats, definition.sourceCardId)?.card.attachedToSeatId
      ?? (leftTogetherCardIds.has(definition.sourceCardId) ? definition.sourceCardSnapshot?.attachedToSeatId : undefined)
    const player = definition.event.enchantedPlayer === 'seat' ? event.seatId
      : definition.event.enchantedPlayer === 'defender' ? event.defenderSeatId
      : typeof event.targetCardId === 'string' ? undefined : event.targetSeatId
    if (!Number.isSafeInteger(enchanted) || player !== enchanted) return false
  }
  // "Whenever a creature you control with flying attacks" (AT1): the attacker on the battlefield.
  if (definition.event.battlefieldCard && !matchesEnteringCard(seats, turnState,
    { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId },
    definition.event.battlefieldCard, event, definition.event.eventSourceAnyZone === true)) return false
  // BL1: the creature this blocks, or this is blocked by the event's creature.
  if (definition.event.targetBattlefieldCard && !matchesEnteringCard(seats, turnState,
    { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId },
    definition.event.targetBattlefieldCard, { cardId: event.targetCardId })) return false
  // CN1: "whenever you put one or more counters on ...": who put them, once for one putting.
  if (definition.event.counterPutting && !matchesCounterPutting(definition, event, events)) return false
  if ((event.type === 'counter-added' || event.type === 'energy-counters-added')
    && Number.isSafeInteger(event.amount) && event.amount <= 0) return false
  if (definition.event.counterType) {
    if (typeof event.counterType === 'string') {
      if (event.counterType?.toLocaleLowerCase('en')
        !== definition.event.counterType.toLocaleLowerCase('en')) return false
    } else if (!Number.isSafeInteger(event[`${definition.event.counterType}Counters`])
      || event[`${definition.event.counterType}Counters`] <= 0) return false
  }
  if (definition.requires.sourceCounterAtLeast !== undefined
    && getCounterAmount(
      findBattlefieldCard(seats, definition.sourceCardId)?.card,
      definition.requires.sourceCounterType ?? definition.event.counterType,
    ) < definition.requires.sourceCounterAtLeast) return false
  if (Number.isSafeInteger(definition.requires.controllerSpeedAtLeast)
    && (seats.find((seat) => seat.id === definition.controllerSeatId)?.speed ?? 0)
      < definition.requires.controllerSpeedAtLeast) return false
  if (definition.event.counterRemaining !== undefined) {
    const remaining = Number.isSafeInteger(event.remaining) ? event.remaining
      : getCounterAmount(findBattlefieldCard(seats, event.cardId ?? definition.sourceCardId)?.card,
        event.counterType ?? definition.event.counterType)
    if (remaining !== definition.event.counterRemaining) return false
  }
  // A11F: "When you remove the last ... counter": the removal was made by the trigger's controller.
  if (definition.event.counterRemovedBy === 'controller' && counterRemoverSeatId(event) !== definition.controllerSeatId) return false
  if (Number.isSafeInteger(definition.requires.controllerLifeGainAtLeast)
    && (turnState.lifeChangedBySeatThisTurn?.[definition.controllerSeatId] ?? 0)
      < definition.requires.controllerLifeGainAtLeast) return false
  if (Number.isSafeInteger(definition.requires.controllerLifeLossAtLeast)
    && -(turnState.lifeChangedBySeatThisTurn?.[definition.controllerSeatId] ?? 0)
      < definition.requires.controllerLifeLossAtLeast) return false
  // B20: "at the beginning of the monarch's end step" (the step's player is the monarch as it begins).
  if (definition.event.eventSeatIsMonarch === true && event.seatId !== turnState.monarchSeatId) return false
  if (definition.event.sourceCounterType
    && getCounterAmount(
      findBattlefieldCard(seats, definition.sourceCardId)?.card,
      definition.event.sourceCounterType,
    ) <= 0) return false
  if (Number.isSafeInteger(definition.event.sourceCounterMinimum)
    && getCounterAmount(
      findBattlefieldCard(seats, definition.sourceCardId)?.card,
      definition.event.sourceCounterType,
    ) < definition.event.sourceCounterMinimum) return false
  if (definition.event.sourceUntapped === true
    && (findBattlefieldCard(seats, definition.sourceCardId)?.card.rotation ?? 0) === 90) return false
  if (definition.event.chosenPlayer === true) {
    const src = findBattlefieldCard(seats, definition.sourceCardId)?.card
    if (!src || src.chosenOpponentSeatId !== event.seatId) return false
  }
  if (definition.event.youPutCounterOnCreature === true) {
    const putter = event.counterPutterSeatId ?? event.seatId
    if (putter !== definition.controllerSeatId) return false
    const targetFound = findBattlefieldCard(seats, event.cardId)
    if (!targetFound) return false
    const chars = deriveCardCharacteristics(targetFound.card, turnState.continuousEffects ?? [], seats, turnState)
    if (!isCreature(targetFound.card, chars)) return false
  }
  if (definition.event.putLoreCounterOnYourSaga === true || definition.filterPutLoreCounterOnYourSaga === true) {
    if (String(event.counterType ?? '').toLowerCase() !== 'lore') return false
    if (!Number.isSafeInteger(event.amount) || event.amount <= 0) return false
    const putter = event.putBySeatId ?? event.counterPutterSeatId ?? event.seatId
    if (putter !== definition.controllerSeatId) return false
    const sagaEntry = typeof event.cardId === 'string' ? findBattlefieldCard(seats, event.cardId) : null
    if (!sagaEntry || sagaEntry.seat.id !== definition.controllerSeatId) return false
    const chars = deriveCardCharacteristics(sagaEntry.card, turnState.continuousEffects ?? [], seats, turnState)
    if (!/\bSaga\b/i.test(String(chars?.typeLine ?? sagaEntry.card.type_line ?? ''))) return false
  }
  if (definition.event.attachedCreatureControllerUpkeep === true) {
    const auraEntry = findBattlefieldCard(seats, definition.sourceCardId)
    if (!auraEntry || typeof auraEntry.card.attachedToCardId !== 'string') return false
    const hostEntry = findBattlefieldCard(seats, auraEntry.card.attachedToCardId)
    const upkeepSeat = event.seatId ?? turnState?.activeSeatId
    if (!hostEntry || hostEntry.seat.id !== upkeepSeat) return false
  }
  if (definition.event.p65fWhiteInstantOrSorcery === true || definition.p65fWhiteInstantOrSorcery === true) {
    if ((event.delta ?? 0) <= 0 || event.p65fWhiteInstantOrSorcery !== true) return false
  }
  if (definition.event.p65fDuringYourUntapStep === true || definition.p65fDuringYourUntapStep === true) {
    if (event.duringUntapStep !== true || turnState.activeSeatId !== definition.controllerSeatId) return false
  }
  // A14: "Whenever you tap an untapped creature an opponent controls": an effect of the trigger's controller tapped it.
  if (definition.event.tappedByController === true && event.tapperSeatId !== definition.controllerSeatId) return false
  // The 22,000 review: `upkeep-begins` is sent once for each of the active
  // player's permanents with an upkeep ability; "your upkeep" without a card
  // filter is the source's own event, not every other permanent's.
  if (definition.event.type === 'upkeep-begins' && definition.event.eventController === 'controller'
    && definition.event.cardId === undefined && typeof event.cardId === 'string'
    && event.cardId !== definition.sourceCardId) return false
  if (definition.event.eventControllerControlsMostPermanents === true) {
    const eventController = seats.find((seat) =>
      seat.id === event.seatId && seat.resumeToken && !seat.isEliminated)
    const opponents = seats.filter((seat) =>
      seat.id !== event.seatId && seat.resumeToken && !seat.isEliminated)
    const eventPermanentCount = (eventController?.battlefieldCards ?? []).length
    if (!eventController || opponents.length === 0
      || !opponents.every((seat) =>
        eventPermanentCount > (seat.battlefieldCards ?? []).length)) return false
  }
  if (definition.requires.sourceCounters === true
    && getPermanentCounterTypes(
      findBattlefieldCard(seats, definition.sourceCardId)?.card,
    ).length === 0) return false
  if (definition.event.eventDuringUntapStep === true
    && event.duringUntapStep !== true) return false
  if (Number.isSafeInteger(definition.requires.eventControllerMoreLandsThanControllerByAtLeast)) {
    const entrantController = seats.find((seat) => seat.id === event.seatId && !seat.isEliminated)
    const sourceController = seats.find((seat) => seat.id === definition.controllerSeatId && !seat.isEliminated)
    const countLands = (seat) => (seat?.battlefieldCards ?? []).filter((permanent) =>
      /\bLand\b/i.test((permanent.type_line ?? '').split('—', 1)[0])).length
    if (countLands(entrantController) - countLands(sourceController)
      < definition.requires.eventControllerMoreLandsThanControllerByAtLeast) return false
  }
  if (definition.event.controllerControlsSubtype
    && !seats.find((seat) => seat.id === definition.controllerSeatId)
      ?.battlefieldCards?.some((card) => hasCreatureSubtype(
        card,
        definition.event.controllerControlsSubtype,
        deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState),
      ))) return false
  if (definition.requires.lifeLossEvent === true
    && (!Number.isSafeInteger(event.delta) || event.delta >= 0)) return false
  if (definition.requires.lifeGainEvent === true
    && (!Number.isSafeInteger(event.delta) || event.delta <= 0)) return false
  if (definition.requires.diceResultAtLeast !== undefined
    && (!Number.isSafeInteger(event.result)
      || event.result < definition.requires.diceResultAtLeast)) return false
  if (definition.requires.diceResultAtMost !== undefined
    && (!Number.isSafeInteger(event.result)
      || event.result > definition.requires.diceResultAtMost)) return false
  if (definition.requires.handSizeAtLeast !== undefined
    || definition.requires.handSizeAtMost !== undefined) {
    const seatId = definition.controllerSeatId ?? event.seatId ?? activeSeatId
    const seat = seats.find((item) => item.id === seatId && !item.isEliminated)
    const handSize = seat?.handCards?.length
    if (!Number.isSafeInteger(handSize)
      || definition.requires.handSizeAtLeast !== undefined
        && (!Number.isSafeInteger(definition.requires.handSizeAtLeast)
          || handSize < definition.requires.handSizeAtLeast)
      || definition.requires.handSizeAtMost !== undefined
        && (!Number.isSafeInteger(definition.requires.handSizeAtMost)
          || handSize > definition.requires.handSizeAtMost)) return false
  }
  if (definition.requires.eventSeatHandSizeAtLeast !== undefined
    || definition.requires.eventSeatHandSizeAtMost !== undefined) {
    const eventSeat = seats.find((item) => item.id === event.seatId && !item.isEliminated)
    const handSize = eventSeat?.handCards?.length
    if (!Number.isSafeInteger(handSize)
      || definition.requires.eventSeatHandSizeAtLeast !== undefined
        && handSize < definition.requires.eventSeatHandSizeAtLeast
      || definition.requires.eventSeatHandSizeAtMost !== undefined
        && handSize > definition.requires.eventSeatHandSizeAtMost) return false
  }
  if (definition.excludedEventSeatHandSizes !== undefined) {
    const eventSeat = seats.find((item) => item.id === event.seatId && !item.isEliminated)
    const handSize = eventSeat?.handCards?.length
    if (!Array.isArray(definition.excludedEventSeatHandSizes)
      || definition.excludedEventSeatHandSizes.some((size) =>
        !Number.isSafeInteger(size) || size < 0)
      || !Number.isSafeInteger(handSize)
      || definition.excludedEventSeatHandSizes.includes(handSize)) return false
  }
  if (definition.requires.eventSeatBasicLandTypeCountAtLeast !== undefined) {
    const eventSeat = seats.find((item) => item.id === event.seatId && !item.isEliminated)
    const basicLandTypeCount = eventSeat
      ? ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']
        .filter((subtype) => countLandsWithSubtype(
          seats,
          subtype,
          turnState,
          eventSeat.id,
        ) > 0).length
      : 0
    if (!eventSeat
      || !Number.isSafeInteger(definition.requires.eventSeatBasicLandTypeCountAtLeast)
      || basicLandTypeCount < definition.requires.eventSeatBasicLandTypeCountAtLeast) return false
  }
  if (definition.requires.eventSeatLifeAtMost !== undefined) {
    const eventSeat = seats.find((item) => item.id === event.seatId && !item.isEliminated)
    if (!eventSeat
      || !Number.isSafeInteger(definition.requires.eventSeatLifeAtMost)
      || eventSeat.lifeTotal > definition.requires.eventSeatLifeAtMost) return false
  }
  if (definition.requires.noUntappedLands === true) {
    const seatId = definition.controllerSeatId ?? event.seatId ?? activeSeatId
    const seat = seats.find((item) => item.id === seatId && !item.isEliminated)
    if (!seat || (seat.battlefieldCards ?? []).some((card) =>
      card.rotation !== 90
      && /\bLand\b/i.test(deriveCardCharacteristics(
        card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine))) return false
  }
  if (definition.requires.controlledSubtypeCountAtLeast !== undefined) {
    const requirement = definition.requires.controlledSubtypeCountAtLeast
    const conditionControllerSeatId =
      definition.controllerSeatId ?? event.seatId ?? activeSeatId
    if (!requirement || typeof requirement.subtype !== 'string'
      || !Number.isSafeInteger(requirement.minimum) || requirement.minimum < 1
      || countLandsWithSubtype(
        seats,
        requirement.subtype,
        turnState,
        conditionControllerSeatId,
        requirement.excludeEventCard === true ? event.cardId : undefined,
      ) < requirement.minimum) return false
  }
  if (definition.requires.controlledPermanentTypeCountAtLeast !== undefined) {
    const requirement = definition.requires.controlledPermanentTypeCountAtLeast
    const conditionControllerSeatId =
      definition.controllerSeatId ?? event.seatId ?? activeSeatId
    const controller = seats.find((seat) => seat.id === conditionControllerSeatId)
    const count = (controller?.battlefieldCards ?? []).filter((permanent) => {
      const typeLine = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine
      const [cardTypes = ''] = typeLine.split(/\s+[—-]\s+/, 2)
      return cardTypes.trim().split(/\s+/)
        .some((type) => type.toLocaleLowerCase('en') === requirement?.permanentType)
    }).length
    if (!requirement
      || !['artifact', 'creature', 'land'].includes(requirement.permanentType)
      || !Number.isSafeInteger(requirement.minimum)
      || requirement.minimum < 1
      || count < requirement.minimum) return false
  }
  if (definition.requires.distinctControlledLandNamesAtLeast !== undefined) {
    const minimum = definition.requires.distinctControlledLandNamesAtLeast
    const conditionControllerSeatId =
      definition.controllerSeatId ?? event.seatId ?? activeSeatId
    const controller = seats.find((seat) => seat.id === conditionControllerSeatId)
    const distinctLandNames = new Set((controller?.battlefieldCards ?? [])
      .filter((card) => /\bLand\b/i.test(deriveCardCharacteristics(
        card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine))
      .map((card) => card.name.toLocaleLowerCase('en')))
    if (!Number.isSafeInteger(minimum) || minimum < 1
      || distinctLandNames.size < minimum) return false
  }
  if (event.type === 'player-lost' && Number.isSafeInteger(event.seatId) && event.p64aLifeAtTurnStart === undefined) {
    event.p64aLifeAtTurnStart = getSeatLifeAtTurnStart(seats, turnState, event.seatId)
  }
  // Stateful per-turn tracking checks run last after all stateless predicates pass.
  if (definition.event.firstTimeCreatureTappedThisTurn === true) {
    const live = findBattlefieldCard(seats, event.cardId)
    const exits = live?.card?.battlefieldExits ?? 0
    if (event.p64aTapOrdinal === undefined) {
      event.p64aTapOrdinal = recordCreatureTapThisTurn(turnState, event.cardId, exits)
    }
    if (event.p64aTapOrdinal !== 1) return false
  }
  if (Number.isSafeInteger(definition.event.dieRollOrdinal)) {
    if (event.p64aDieRange === undefined) {
      const cnt = Array.isArray(event.results) && event.results.length > 0 ? event.results.length : 1
      event.p64aDieRange = recordDiceRollOrdinalThisTurn(turnState, event.seatId, cnt)
    }
    const { prev, next } = event.p64aDieRange
    if (!(prev < definition.event.dieRollOrdinal && next >= definition.event.dieRollOrdinal)) return false
  }
  return true
}
