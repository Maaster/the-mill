import { hasNowhereToRunEffect } from '../engine/domains/combat-statics.mjs'
import { getActiveDimensionalBreachPools } from '../engine/domains/zone-statics-and-locks.mjs'
import {
  getP63dInheritedTriggeredAbilities,
  isBloodSunActive,
  isGraveyardAbilitiesRemoved,
} from '../engine/domains/ability-grants-and-emblems.mjs'
import { getTopGraveyardCreatureForShapeshifter } from '../engine/domains/zone-and-target-rules.mjs'
import { isTriggerTurnLimitReached } from '../engine/domains/turn-event-tracking.mjs'
import { sacrificedEventPatterns, copiedDamageTriggers, isDeathEvent, hostLeftAfterDamage, isDamageTrigger, leftAfterDamage, lastKnownGrantedLeaveTriggers } from '../engine/trigger-events.mjs'
import { isCreateTokensInstruction } from '../../shared/program-inspect.ts'
import {
  deriveCardCharacteristics,
  evaluateSourceCondition,
  findBattlefieldCard,
  hasLostAllAbilities,
  isCreature,
  withDerivationCache,
} from '../rules-characteristics.mjs'
import { getRoomDoorFaces } from '../faces/room-rules.mjs'
import { hasTappedAbilitySuppressor } from './card-rule-battlefield.mjs'
import { landHasRule, normalizeTrigger, triggersFromZone } from '../engine/card-definition.mjs'
import {
  createTokensProgram,
  noEffectProgram,
  optionalManaPaymentProgram,
  sacrificeProgram,
  searchLibraryProgram,
} from '../engine/common-programs.mjs'
import { builtTokenSpec, leftWithoutOwnAbilities, worksFromNewZone } from '../engine/object-characteristics.mjs'
import { getAbilityStickerSpecsForCard } from '../engine/stickers.mjs'
import { ringEmblemTriggers } from '../rules-state/ring-tempts.mjs'
import {
  cardHasRule,
  controllerDrawInstruction,
  getCardEquipAbility,
  getCardLandRulesDefinition,
  getCardRuleDefinition,
  getCardSpell,
  getCardTriggers,
  getCopiedTriggers,
  hasKeyword,
  loseLifeInstruction,
  storedSurfaces,
  textTriggersOf,
} from './surfaces.mjs'
import { oncePerTurnKey } from './keywords.mjs'
import { getBattlefieldContinuousEffects, grantedAbilitiesOf } from './statics.mjs'
import { tabernacleUpkeepInstruction } from './trigger-programs.mjs'
import { applyPermanentsEnterTapped } from './entry.mjs'
import { collectKeywordTriggers } from './keyword-triggers.mjs'

const CHAIN_VEIL_CARD_IDS = new Set([
  '0415cc0e-979e-42cc-a56d-88d13153a7de',
  '0df7a6c7-0c48-42e7-9e2d-7ac21855cdbb',
  '1ca66955-d900-45b6-9a40-38467689a68d',
])

function getArtifactMovementTriggers(card, controllerSeatId, sourceZone, events) {
  const kinds = textTriggersOf(card).movement ?? []
  if (kinds.length === 0) return []
  const [searchOnSacrifice, searchOnGraveyardMovement, isStatue, isRefinery, drawsOnGraveyard, optionalGreenPaymentDraw] =
    ['searchOnSacrifice', 'searchOnGraveyardMovement', 'isStatue', 'isRefinery', 'drawsOnGraveyard',
      'optionalGreenPaymentDraw'].map((kind) => kinds.includes(kind))
  return events.flatMap((event) => {
    const cardIsLeaving = event.cardId === card.id
    const isGraveyardMovement = ['permanent-sacrificed', 'permanent-destroyed', 'creature-died']
      .includes(event.type) && event.destination === 'graveyard'
    const isExileMovement = ['permanent-exiled', 'creature-exiled'].includes(event.type)
      && event.destination === 'exile'
    const matchingStatueMovement = isStatue && cardIsLeaving && isGraveyardMovement
    const matchingDrawMovement = drawsOnGraveyard && cardIsLeaving && isGraveyardMovement
    const matchingOptionalGreenPaymentDraw = optionalGreenPaymentDraw
      && cardIsLeaving && isGraveyardMovement
    const matchingSearchOnSacrifice = searchOnSacrifice && cardIsLeaving
      && event.type === 'permanent-sacrificed'
      && event.destination === 'graveyard'
    const matchingSearchOnGraveyardMovement = searchOnGraveyardMovement
      && cardIsLeaving && isGraveyardMovement
    const matchingRefineryMovement = isRefinery
      && (isGraveyardMovement || isExileMovement)
      && event.seatId === controllerSeatId
      && /\bArtifact\b/i.test(event.typeLine ?? '')
    if (!matchingStatueMovement && !matchingDrawMovement && !matchingOptionalGreenPaymentDraw
      && !matchingRefineryMovement && !matchingSearchOnSacrifice
      && !matchingSearchOnGraveyardMovement) return []
    if (!cardIsLeaving && sourceZone !== undefined) return []
    return [{
      eventType: event.type,
      filterCardId: event.cardId,
      filterSeatId: controllerSeatId,
      ...(event.destination ? { filterDestination: event.destination } : {}),
      ...(matchingRefineryMovement ? { filterTypeLineIncludes: 'Artifact' } : {}),
      sourceCardId: card.id,
      sourceZone: cardIsLeaving ? 'graveyard' : undefined,
      controllerSeatId,
      instructions: matchingOptionalGreenPaymentDraw
        ? [optionalManaPaymentProgram({ seatId: 'controller',
          amount: 1,
          color: 'green',
          paymentEffect: 'drawCard',
          sourceCardId: 'sourceCard',
        })]
        : matchingSearchOnSacrifice
        ? [searchLibraryProgram({
          seatId: 'controller',
          searchKind: 'basic-land',
          searchValue: 'Basic',
          searchLabel: 'basic land',
          keyword: card.name ?? 'artifact',
          destination: 'battlefieldTapped',
          optionalSearch: true,
        })]
        : matchingSearchOnGraveyardMovement
          ? [searchLibraryProgram({
            seatId: 'controller',
            searchKind: 'basic-land',
            searchValue: 'Basic',
            searchLabel: 'basic land',
            keyword: card.name ?? 'artifact',
            destination: 'hand',
            reveal: true,
            optionalSearch: true,
          })]
        : [matchingDrawMovement
          ? controllerDrawInstruction(1)
          : createTokensProgram({
            tokenName: matchingRefineryMovement ? 'Powerstone' : 'Treasure',
            count: 1,
            ...(matchingRefineryMovement ? { tapped: true } : {}),
            tokenDefinition: matchingRefineryMovement
              ? {
                typeLine: 'Token Artifact — Powerstone',
                colors: [],
                keywords: [],
                oracleText: '{T}: Add {C}. This mana can’t be spent to cast a nonartifact spell.',
              }
              : {
                typeLine: 'Token Artifact — Treasure',
                colors: [],
                keywords: [],
                oracleText: '{T}, Sacrifice this token: Add one mana of any color.',
              },
          })],
    }]
  })
}

// TD1: a card that left the battlefield transformed, in this batch of events,
// as it last existed: its back face's leave triggers look back (603.10a).
function lastFaceView(card, events) {
  return events.some((event) => event.cardId === card.id && event.leftBattlefield === true
    && event.cardSnapshot?.isTransformed === true && event.cardSnapshot.transformFront)
    ? { ...card, isTransformed: true } : card
}

function getBattlefieldTriggeredAbilitiesLegacy(seats, events = [], turnState = {}) {
  events = events.flatMap((event) => [
    event,
    ...(Array.isArray(event.returnedPermanentEntries) ? event.returnedPermanentEntries : []),
  ])
  applyPermanentsEnterTapped(seats, events, turnState)
  const collected = withDerivationCache(seats, turnState, () => {
  const sources = seats.flatMap((seat) => seat.battlefieldCards
    .filter((card) => card.isMorphedFaceDown !== true
      && card.isDisguisedFaceDown !== true
      && card.isCloakedFaceDown !== true
      && card.isManifestedFaceDown !== true
      && !hasTappedAbilitySuppressor(card, seats))
    // RV46R (613.7): one that lost its abilities still has the triggered abilities an effect gave it later.
    .flatMap((card) => !hasLostAllAbilities(card, seats, turnState) ? [{ seatId: seat.id, card }]
      : getCopiedTriggers(card, seats, turnState).length > 0 || grantedAbilitiesOf(card, seats, turnState).some((grant) => grant.triggeredAbilities?.length > 0)
        ? [{ seatId: seat.id, card, onlyGrantedTriggers: true }] : []))
  const yixlidRemovesGraveyardAbilities = isGraveyardAbilitiesRemoved(seats, turnState, { cardHasRule, hasLostAllAbilities })
  sources.push(...seats.flatMap((seat) => (seat.graveyardCards ?? [])
    .map((card) => lastFaceView(card, events))
    .filter((card) => {
      if (yixlidRemovesGraveyardAbilities) return false
      const rawSurfaces = storedSurfaces(card)
      const rawSpell = rawSurfaces.spell
      return Boolean(rawSpell?.recoverCost || rawSpell?.castOptions?.recover)
        || hasKeyword(card, 'Soulshift')
        || getCopiedTriggers(card, seats, turnState).some((ability) => triggersFromZone(ability, 'graveyard'))
        || (Array.isArray(rawSurfaces.rule?.triggeredAbilities)
          && getCardTriggers(card).some((ability) => triggersFromZone(ability, 'graveyard')))
        || getArtifactMovementTriggers(card, seat.id, 'graveyard', events).length > 0
        || Boolean(rawSpell?.hauntTrigger ?? rawSurfaces.rule?.hauntTrigger)
    })
    .map((card) => ({ seatId: seat.id, card, sourceZone: 'graveyard' }))))
  sources.push(...seats.flatMap((seat) => (seat.exileCards ?? [])
    .filter((card) => card.suspendInExile === true
      || Number.isSafeInteger(card.alaundoCastTriggerControllerSeatId)
      || typeof card.hauntsCardId === 'string'
      || Number.isSafeInteger(card.mystifyingMazeReturnTurnNumber)
      || Number.isSafeInteger(card.grinningTotemControllerSeatId)
      || getCardTriggers(card).some((ability) => triggersFromZone(ability, 'exile')))
    .map((card) => ({
      seatId: card.grinningTotemControllerSeatId
        ?? card.suspendControllerSeatId
        ?? card.alaundoCastTriggerControllerSeatId
        ?? card.hauntControllerSeatId
        ?? card.mystifyingMazeControllerSeatId
        ?? seat.id,
      card,
      sourceZone: Number.isSafeInteger(card.grinningTotemControllerSeatId)
        ? 'grinning-totem'
        : card.suspendInExile === true
        ? 'suspend'
        : Number.isSafeInteger(card.mystifyingMazeReturnTurnNumber)
          ? 'mystifying-maze'
          : 'exile',
    }))))
  // B28: a commander in the command zone with an ability that works there (eminence; 'if this is in the command zone').
  sources.push(...seats.flatMap((seat) => [seat.commanderCard, seat.partnerCommanderCard]
    .filter((card) => card && typeof card.id === 'string' && getCardTriggers(card).some((ability) => triggersFromZone(ability, 'command')))
    .map((card) => ({ seatId: seat.id, card, sourceZone: 'command' }))))
  sources.push(...seats.flatMap((seat) => (seat.handCards ?? [])
    .filter((card) => getCardTriggers(card).some((ability) => triggersFromZone(ability, 'hand')))
    .map((card) => ({ seatId: seat.id, card, sourceZone: 'hand' }))))
  // #401: Face-up Plane and Phenomenon cards in the command zone (CR 901.7).
  if (turnState?.planechaseEnabled === true && Array.isArray(turnState.activePlanes) && turnState.activePlanes.length > 0) {
    const planarSeatId = Number.isSafeInteger(turnState.planarControllerSeatId)
      ? turnState.planarControllerSeatId
      : (turnState.activeSeatId ?? seats[0]?.id ?? null)
    if (planarSeatId !== null) {
      sources.push(...turnState.activePlanes
        .filter((card) => card && typeof card.id === 'string')
        .map((card) => ({ seatId: planarSeatId, card })))
    }
  }
  // A spell on the stack with a "when you cast this spell" trigger (CT1).
  sources.push(...(turnState?.stack ?? [])
    .filter((item) => item.kind === 'spell' && item.cardSnapshot && typeof item.cardSnapshot.id === 'string'
      && getCardTriggers(item.cardSnapshot).some((ability) => triggersFromZone(ability, 'stack')))
    .map((item) => ({ seatId: item.controllerSeatId, card: item.cardSnapshot, sourceZone: 'stack' })))
  for (const event of events) {
    if (event.type === 'storied-end-step') continue
    if (!['creature-died', 'permanent-put-into-command-zone', 'permanent-entered', 'permanent-became-tapped', 'permanent-became-untapped', 'permanent-became-attached', 'host-augmented', 'life-changed', 'activated-ability-activated', 'beginning-of-combat', 'card-drawn', 'cards-milled', 'permanent-sacrificed', 'permanent-destroyed', 'creature-exiled', 'permanent-exiled', 'tabernacle-upkeep-begins', 'mount-saddled', 'creature-mutated', 'vehicle-crewed', 'creature-attacks', 'creature-attacks-alone', 'damage-dealt', 'spell-cast', 'spell-copied', 'spell-targeted', 'ability-targeted', 'dice-rolled', 'random-target-selected', 'mode-chosen-at-random', 'counter-added', 'saga-chapter', 'saga-final-chapter-triggered', 'player-investigated', 'land-played', 'day-night-changed',
      'library-shuffled', 'cards-left-graveyard', 'creature-card-entered-graveyard', 'card-discarded',
      'scry-completed', 'surveil-completed', 'scry-bottomed',
      'first-main-phase-begins', 'draw-step-begins', 'turn-upkeep-begins',
      'end-step-begins', 'turn-end-step-begins', 'mana-produced', 'upkeep-begins', 'crime-committed',
      'attacker-unblocked', 'creature-mentored', 'creature-explored', 'creature-blocks',
      'creature-exploited', 'creature-connived', 'creature-evolved', 'creature-enlisted',
      'creature-blocks-or-becomes-blocked', 'creature-becomes-blocked', 'equipment-became-unattached',
      'mobilize-triggered',
      'permanent-turned-face-up', 'rainbow-vale-end-step',
      'rebound-upkeep-begins', 'suspend-upkeep-begins',
      'suspend-last-counter-removed', 'decayed-end-of-combat', 'warp-expires', 'case-check',
      'counter-removed', 'dungeon-room-entered', 'room-door-unlocked',
      'mystifying-maze-return', 'vote-finished',
      'storied-end-step', 'card-cycled', 'permanent-returned', 'permanent-left-battlefield',
      'aura-put-into-graveyard',
      'end-of-combat-begins', 'end-of-combat-step',
      // TT5: "whenever you proliferate".
      'proliferate-resolved',
      // R45: "when this Class becomes level N".
      'class-level-gained',
      // A4E: energy counter event and library-searched event.
      'energy-counters-added', 'library-searched',
      // B3: phasing (a phased-out permanent's own "whenever this phases out" looks back at it).
      'permanent-phased-out', 'permanent-phased-in',
      // P6.3D: haunt spell resolution, mana-ability-resolved, Alaundo last time counter, triggered-ability-queued, target-chosen.
      'haunt-spell-resolved', 'mana-ability-resolved', 'alaundo-last-counter-removed', 'triggered-ability-queued', 'target-chosen',
      // P6.4A: graveyard-to-hand, dredge, case-solved, token-created, return-to-hand, card-moved, top-of-library-played.
      'card-returned-from-graveyard', 'dredge-replaced-draw', 'card-moved', 'case-solved', 'token-created', 'permanent-returned-to-hand', 'top-of-library-played',
      // #401: Planechase events (CR 901 / CR 311 / CR 312).
      'chaos-ensues', 'planeswalked-to', 'planeswalked-away', 'planar-die-rolled', 'planar-die-rolled-blank', 'phenomenon-encountered'].includes(event.type)
      // A permanent that left the battlefield any way (LB1: bounced included).
      && event.leftBattlefield !== true
      || (['permanent-entered', 'rebound-upkeep-begins'].includes(event.type)
        && typeof event.scryfallUri !== 'string')
    ) continue
    if (event.type === 'creature-died' || (event.type === 'permanent-left-battlefield' && event.destination === 'graveyard')) {
      for (const src of sources) {
        if (src.sourceZone === 'exile' && src.card.hauntsCardId === event.cardId) {
          const leftExits = event.cardSnapshot?.battlefieldExits
          if (src.card.hauntsCardExits === undefined || leftExits === undefined || src.card.hauntsCardExits === leftExits) {
            src.hauntEvent = event
          }
        }
      }
    }
    const existingSource = sources.find(({ card }) => card.id === event.cardId)
    if (existingSource) {
      if (existingSource.eventSnapshot === true) {
        Object.assign(existingSource.card, {
          ...(typeof event.name === 'string' ? { name: event.name } : {}),
          ...(typeof event.typeLine === 'string' ? { type_line: event.typeLine } : {}),
          ...(typeof event.oracleText === 'string' ? { oracle_text: event.oracleText } : {}),
          ...(typeof event.scryfallUri === 'string' ? { scryfall_uri: event.scryfallUri } : {}),
          ...(Array.isArray(event.keywords) ? { keywords: event.keywords } : {}),
          ...(event.keywordValues ? { keywordValues: event.keywordValues } : {}),
          ...(Array.isArray(event.tokens) ? { tokens: event.tokens } : {}),
          ...(event.landRulesDefinition
            ? { landRulesDefinition: event.landRulesDefinition }
            : {}),
        })
      }
      if (event.type === 'dungeon-room-entered') {
        existingSource.dungeonRoomEvents ??= []
        existingSource.dungeonRoomEvents.push(event)
      } else if (event.type === 'room-door-unlocked') {
        existingSource.roomDoorEvents ??= []
        existingSource.roomDoorEvents.push(event)
      }
      if (isDeathEvent(event) && existingSource.sourceZone === 'graveyard') {
        existingSource.deathEvent = event
      }
      if ((event.type === 'creature-died'
        || ['permanent-destroyed', 'permanent-sacrificed', 'permanent-left-battlefield', 'aura-put-into-graveyard'].includes(event.type)
          && event.destination === 'graveyard')
        && Number.isSafeInteger(event.diesExileAndGainLife) && event.diesExileAndGainLife > 0) {
        existingSource.graveyardExitEvent = event
      }
      if (['suspend-upkeep-begins', 'suspend-last-counter-removed'].includes(event.type)) {
        existingSource.suspendEvent = event
      }
      continue
    }
    sources.push({
      seatId: event.seatId,
      card: {
        id: event.cardId,
        name: event.name ?? event.cardName,
        type_line: event.typeLine,
        oracle_text: event.oracleText,
        cyclopeanTombTrackedLandIds: event.cardSnapshot?.cyclopeanTombTrackedLandIds,
        // A1M: the player an enter trigger recorded on the source ("that player" in its leave trigger).
        chosenOpponentSeatId: event.cardSnapshot?.chosenOpponentSeatId,
        // A6A: the player an Aura enchanted as it left the battlefield (e.g., when that player lost the game).
        ...(Number.isSafeInteger(event.cardSnapshot?.attachedToSeatId)
          ? { attachedToSeatId: event.cardSnapshot.attachedToSeatId } : {}),
        // RV47: a copy that died in the damage it watches ("it has 'Whenever this creature or ...'", Pirated Copy) had its copied triggers.
        ...copiedDamageTriggers(event),
        ...(Array.isArray(event.cardSnapshot?.copiedTriggeredAbilities)
          && event.cardSnapshot.copiedTriggeredAbilities.some((trigger) => trigger?.granted !== true)
          ? { copiedTriggeredAbilities: event.cardSnapshot.copiedTriggeredAbilities.filter((trigger) => trigger?.granted !== true) } : {}),
        scryfall_uri: event.scryfallUri,
        keywords: event.keywords ?? [],
        keywordValues: event.keywordValues,
        tokens: event.tokens ?? [],
        hatchlingCounters: event.hatchlingCounters,
        isRenowned: event.isRenowned === true,
        ravenousXValue: event.ravenousXValue,
        myriadTokenTurnNumber: event.myriadTokenTurnNumber,
        offspringPaid: event.offspringPaid === true,
        reboundDue: event.reboundDue === true,
        reboundControllerSeatId: event.reboundControllerSeatId,
        suspendInExile: event.suspendInExile === true,
        suspendControllerSeatId: event.suspendControllerSeatId,
        timeCounters: event.timeCounters,
        blitzDeathDraw: event.blitzDeathDraw === true,
        landRulesDefinition: event.landRulesDefinition,
        // TX1: a token that left the battlefield reads its stored token
        // definition (its own "when this token dies" trigger).
        ...(event.isToken === true ? { isToken: true } : {}),
        // TD1: a multi-face card's definition is found by its faces, and a
        // permanent that left transformed had its back face's abilities.
        ...(event.leftBattlefield === true && Array.isArray(event.cardSnapshot?.card_faces) && event.cardSnapshot.card_faces.length > 1
          ? { card_faces: event.cardSnapshot.card_faces, isTransformed: event.cardSnapshot.isTransformed === true } : {}),
      },
      eventSnapshot: true,
      // A spell being cast or copied is on the stack: only its "when you cast
      // this spell" abilities trigger, not "whenever you cast a creature
      // spell" (Beast Whisperer's own cast; 113.6).
      ...(['spell-cast', 'spell-copied'].includes(event.type) ? { castSnapshot: true } : {}),
      ...(isDeathEvent(event) ? { deathEvent: event } : {}),
      ...((event.type === 'creature-died'
        || ['permanent-destroyed', 'permanent-sacrificed', 'permanent-left-battlefield', 'aura-put-into-graveyard'].includes(event.type)
          && event.destination === 'graveyard')
        && Number.isSafeInteger(event.diesExileAndGainLife) && event.diesExileAndGainLife > 0
        ? { graveyardExitEvent: event } : {}),
      ...(event.type === 'rebound-upkeep-begins' ? { reboundEvent: event } : {}),
      ...(['suspend-upkeep-begins', 'suspend-last-counter-removed'].includes(event.type)
        ? { suspendEvent: event }
        : {}),
    })
  }
  const storiedTriggerSeatIds = new Set()
  const earthbendReturnTriggers = events.flatMap((event) =>
    event.earthbendReturn === true && Number.isSafeInteger(event.ownerSeatId)
      ? [{
        eventType: event.type,
        filterCardId: event.cardId,
        sourceCardId: event.cardId,
        sourceCardSnapshot: {
          id: event.cardId,
          name: event.cardName ?? event.name ?? 'Earthbent land',
          type_line: event.typeLine ?? 'Land Creature',
        },
        controllerSeatId: event.controllerSeatId ?? event.seatId,
        label: `${event.cardName ?? event.name ?? 'Earthbent land'} return`,
        instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'earthbentLandReturned', card: String(event.cardId ?? ''),
            data: { ownerSeatId: event.ownerSeatId } }] }],
      }]
      : [])
  const tabernacleTriggers = events.flatMap((event) =>
    event.type === 'tabernacle-upkeep-begins'
      ? sources
        .filter(({ sourceZone, card }) => sourceZone === undefined
          && landHasRule(getCardLandRulesDefinition(card), 'grantsTabernacleUpkeep'))
        .map(({ card }) => ({
          eventType: event.type,
          filterCardId: event.cardId,
          sourceCardId: event.cardId,
          sourceCardSnapshot: {
            id: event.cardId,
            name: event.name ?? 'Creature',
            type_line: event.typeLine ?? 'Creature',
          },
          controllerSeatId: event.seatId,
          label: `${event.name ?? 'Creature'} Tabernacle upkeep`,
          instructions: [tabernacleUpkeepInstruction(event.cardId, event.name ?? 'Creature')],
        }))
      : [])
  // GA1: the battlefield's card-rule effects, once, for the triggers statics grant.
  const hasTriggeredGrant = (effect) =>
    effect?.operation?.type === 'grantAbilities'
    && Array.isArray(effect.operation.triggeredAbilities)
    && effect.operation.triggeredAbilities.length > 0
  const battlefieldRuleEffects = getBattlefieldContinuousEffects(seats, turnState)
  const hasAnyGrantAbilitiesEffect = battlefieldRuleEffects.some(hasTriggeredGrant)
    || (turnState.continuousEffects ?? []).some(hasTriggeredGrant)
  const bloodSunActive = isBloodSunActive(seats, turnState, { cardHasRule, hasLostAllAbilities })
  const battlefieldCardIds = new Set()
  for (const seat of seats) {
    for (const permanent of seat.battlefieldCards ?? []) battlefieldCardIds.add(permanent.id)
  }
  // RV43 (603.3a, 603.10a): a permanent's own leave trigger is controlled by the player who controlled it as it left, also when
  // the card lies in another player's graveyard now (a creature you took, then lost).
  const lastControllerSeatIds = new Map(events.filter((event) => event.leftBattlefield === true && Number.isSafeInteger(event.seatId))
    .map((event) => [event.cardId, event.seatId]))
  const sourceTriggers = sources.flatMap(({
    seatId: zoneSeatId,
    card,
    eventSnapshot = false,
    deathEvent,
    graveyardExitEvent,
    reboundEvent,
    suspendEvent,
    hauntEvent,
    sourceZone,
    castSnapshot = false,
    onlyGrantedTriggers = false,
    dungeonRoomEvents = [],
    roomDoorEvents = [],
  }) => {
    const leavingSeatId = sourceZone === 'graveyard' ? lastControllerSeatIds.get(card.id) ?? zoneSeatId : zoneSeatId
    // The keyword abilities below (undying, soulshift, haunt ...) are about the card itself; recover isn't.
    const seatId = leavingSeatId
    const definition = storedSurfaces(card).rule
    const attachedCreature = typeof card.attachedToCardId === 'string'
      ? findBattlefieldCard(seats, card.attachedToCardId)
      : null
    // RV47: a creature that dealt or was dealt damage and left in the same batch still had what this grants it.
    const leftHost = attachedCreature ? null : hostLeftAfterDamage(events, card.id)
    const grantedTriggeredAbilities = sourceZone === undefined
      && (attachedCreature || leftHost)
      && Array.isArray(getCardEquipAbility(card)?.attached.grantedTriggeredAbilities)
      ? getCardEquipAbility(card).attached.grantedTriggeredAbilities.filter((ability) => attachedCreature || isDamageTrigger(ability)).map((ability) => ({
        ...ability,
        grantedToAttachedCreature: true,
        attachedCreatureControllerSeatId: attachedCreature?.seat.id ?? leftHost.seatId,
      }))
      : []
    // GA1: triggered abilities statics grant this permanent ("this creature" is it).
    const staticGrantedTriggers = sourceZone === undefined && hasAnyGrantAbilitiesEffect
      ? grantedAbilitiesOf(card, seats, turnState, battlefieldRuleEffects).flatMap((grant) =>
        grant.triggeredAbilities.map((trigger) => ({
          ...normalizeTrigger(structuredClone(trigger)),
          ...(grant.sourceCardId ? { grantSourceKey: `${grant.sourceCardId}:${grant.sourceExits ?? 0}` } : {}),
        })))
      : []
    // P6.3D: dynamically inherited triggers (Idris, Soul of the TARDIS; Koh, the Face Stealer).
    if (sourceZone === undefined) {
      const p63dInheritedTriggers = getP63dInheritedTriggeredAbilities(card, seats, turnState, {
        cardHasRule,
        hasLostAllAbilities,
        getStoredTriggers: (srcCard) => getCardTriggers(srcCard),
      })
      for (const trig of p63dInheritedTriggers) {
        staticGrantedTriggers.push(normalizeTrigger(trig))
      }
      // Stickers (#383): triggered abilities from ability stickers on this permanent (or Pin Collection / Clandestine Chameleon).
      for (const entry of getAbilityStickerSpecsForCard(card, seats, {
        includeSharedSources: true,
        cardHasRule: (perm, rule) => cardHasRule(perm, rule, seats, turnState),
      })) {
        if (Array.isArray(entry.spec?.triggered)) {
          for (const trig of entry.spec.triggered) {
            staticGrantedTriggers.push(normalizeTrigger(structuredClone(trig)))
          }
        }
      }
    }
    // P6.3D: Blood Sun removes non-mana triggers from lands on the battlefield.
    const bloodSunSuppressesLand = sourceZone === undefined
      && bloodSunActive
      && /\bLand\b/i.test((card.type_line ?? '').split('—', 1)[0])
    // GT4 (B21): granted leave triggers of a permanent that just left, from its last known information (603.10a).
    if (!battlefieldCardIds.has(card.id)) {
      staticGrantedTriggers.push(...lastKnownGrantedLeaveTriggers(card, events, turnState, { normalize: normalizeTrigger,
        hasOwnCopied: Array.isArray(card.copiedTriggeredAbilities) }))
    }
    // GT2: a permanent without printed triggers may have copied or granted ones.
    const effectGrantedTriggers = (card.copiedTriggeredAbilities ?? []).some((trigger) => trigger.granted === true)
      ? getCopiedTriggers({ ...card, copiedTriggeredAbilities: card.copiedTriggeredAbilities.filter((trigger) => trigger.granted === true) }, seats, turnState) : []
    const copiedTriggers = effectGrantedTriggers.length > 0 || (card.copiedTriggeredAbilities ?? []).some((trigger) => trigger.granted === true)
      ? getCopiedTriggers({ ...card, copiedTriggeredAbilities: card.copiedTriggeredAbilities.filter((trigger) => trigger.granted !== true) }, seats, turnState)
      : getCopiedTriggers(card, seats, turnState)
    // P6.3E (Volrath's Shapeshifter): also gains triggered abilities of the top creature card of controller's graveyard.
    const shapeshifterCopiedTriggers = sourceZone === undefined
      && cardHasRule(card, 'copiesTopGraveyardCreatureText', seats, turnState)
      && !hasLostAllAbilities(card, seats, turnState)
      ? (() => {
        const topCreature = getTopGraveyardCreatureForShapeshifter(card, seats)
        return topCreature ? getCardTriggers(topCreature) : []
      })()
      : []
    const grantedTriggers = new Set([...effectGrantedTriggers, ...staticGrantedTriggers])
    // RV46R: a permanent that left after it had lost its abilities had only those an effect gave it since (603.10a).
    const ownAbilitiesLost = leftWithoutOwnAbilities(card, events, turnState) || bloodSunSuppressesLand
    const printedTriggers = Array.isArray(definition?.triggeredAbilities) || Array.isArray(card.copiedTriggeredAbilities)
      || staticGrantedTriggers.length > 0 || shapeshifterCopiedTriggers.length > 0
      ? [...[...getCardTriggers(card), ...copiedTriggers, ...shapeshifterCopiedTriggers].filter((ability) => !ownAbilitiesLost || worksFromNewZone(ability)),
        ...effectGrantedTriggers, ...staticGrantedTriggers]
        .filter((ability) => ability.wardTrigger !== true
          || !(sourceZone === undefined
            && isCreature(card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState))
            && hasNowhereToRunEffect(seats, turnState, seatId, true, cardHasRule, hasLostAllAbilities)))
        .filter((ability) => ability.requires?.untappedSource !== true
          || (card.rotation ?? 0) === 0)
        .filter((ability) => ability.requires?.tappedSource !== true
          || (card.rotation ?? 0) !== 0)
        .filter((ability) => ability.requires?.creatureSource !== true
          || isCreature(card, deriveCardCharacteristics(
            card,
            turnState.continuousEffects ?? [],
            seats,
            turnState,
          )))
        .filter((ability) => sourceZone === undefined || sourceZone === 'stack' || triggersFromZone(ability, 'graveyard')
          // CR 603.6a: a permanent that entered and left in the same batch (e.g. Flash) still triggers its ETB abilities.
          || ability.event?.type === 'permanent-entered' && events.some((event) => event?.type === 'permanent-entered' && event.cardId === card.id)
          // CR 603.2 / 704.3: a creature dealt lethal damage was on the battlefield when damaged before SBAs moved it to the graveyard.
          || Boolean(deathEvent) && ability.event?.type === 'damage-dealt'
            && (ability.event?.damageConditions?.recipientIsSelf === true || ability.requires?.damageToSourceCard === true)
          // RV47: so was one that dealt damage, or saw it dealt (combat damage dealt at once: Pirated Copy), and the Aura that went with it.
          || (sourceZone === 'graveyard' || Boolean(deathEvent)) && isDamageTrigger(ability) && leftAfterDamage(events, card.id)
          // SU1: a suspended card's abilities that work in exile.
          || sourceZone === 'suspend' && triggersFromZone(ability, 'exile')
          // B24: an ability that works only while its card is exiled ("when this card becomes plotted").
          || sourceZone === 'exile' && ability.requires?.sourceInExile === true && triggersFromZone(ability, 'exile')
          // B28: a commander's ability that works from the command zone.
          || sourceZone === 'command' && triggersFromZone(ability, 'command')
          // P6.4A: a card's ability that triggers from hand (e.g. Golgari Brownscale).
          || sourceZone === 'hand' && triggersFromZone(ability, 'hand'))
        .filter((ability) => ability.requires?.sourceInCommandZone !== true || sourceZone === 'command')
        .filter((ability) => sourceZone !== 'suspend' || triggersFromZone(ability, 'exile'))
        // An ability that works only while its card is in a graveyard (113.6k).
        .filter((ability) => ability.requires?.sourceInGraveyard !== true || sourceZone === 'graveyard')
        // SU1: ... or only while it is exiled ("while it's exiled", "if this card is suspended").
        .filter((ability) => ability.requires?.sourceInExile !== true || sourceZone === 'suspend' || sourceZone === 'exile')
        .filter((ability) => sourceZone !== 'stack' || triggersFromZone(ability, 'stack'))
        .filter((ability) => sourceZone !== 'exile' || triggersFromZone(ability, 'exile'))
        .filter((ability) => sourceZone !== 'hand' || triggersFromZone(ability, 'hand'))
        // The spell being cast: its stack abilities and "when you cast this spell".
        .filter((ability) => !castSnapshot || triggersFromZone(ability, 'stack')
          || (ability.event?.cardId ?? ability.filterCardId) === 'sourceCard')
        .filter((ability) => !isTriggerTurnLimitReached(card, ability, turnState.turnNumber, oncePerTurnKey(ability),
          findBattlefieldCard(seats, card.id) === null))
        // An engine "if" condition (603.4), checked as the ability triggers.
        .filter((ability) => ability.condition === undefined
          || evaluateSourceCondition(ability.condition, seats, turnState, seatId, card.id))
        // A trigger an Aura or Equipment grants the creature it is attached to
        // belongs to that creature's controller (GT1); none while unattached.
        .flatMap((ability) => ability.grantedToAttachedCreature !== true
          || Number.isSafeInteger(ability.attachedCreatureControllerSeatId) ? [ability]
          : attachedCreature && sourceZone === undefined
            ? [{ ...ability, attachedCreatureControllerSeatId: attachedCreature.seat.id }]
            : leftHost && isDamageTrigger(ability) ? [{ ...ability, attachedCreatureControllerSeatId: leftHost.seatId }] : [])
      : []
    if (sourceZone === undefined
      && card.requiemMonolithDamageTriggerTurnNumber === turnState.turnNumber) {
      printedTriggers.push({ eventType: 'damage-dealt', requiresDamageToSourceCard: true,
        requiresPositiveDamage: true, label: 'Requiem Monolith granted damage trigger',
        instructions: [controllerDrawInstruction('eventDamageAmount'), loseLifeInstruction('eventDamageAmount')] })
    }
    const triggeredAbilities = [
        ...printedTriggers,
        ...grantedTriggeredAbilities,
        ...getArtifactMovementTriggers(card, seatId, sourceZone, events),
        ...(sourceZone === undefined && CHAIN_VEIL_CARD_IDS.has(card.id)
          ? events.flatMap((event) =>
            event.type === 'turn-end-step-begins'
              && event.seatId === seatId
              && turnState.loyaltyAbilityActivatedTurnNumbersBySeatId?.[seatId]
                !== turnState.turnNumber
              ? [{
                eventType: event.type,
                instructions: [loseLifeInstruction(2)],
              }]
              : [])
          : []),
        ...(sourceZone === 'grinning-totem'
          ? [{ eventType: 'upkeep-begins', filterEventController: 'controller',
            instructions: [{
              type: 'effectProgram',
              program: [{ op: 'mark', mark: 'grinningTotemExileExpired', player: 'you' }],
            }] }]
          : []),
        ...dungeonRoomEvents.flatMap((event) => {
          const compiled = textTriggersOf(card).dungeonRooms?.[event.roomIndex]
          return compiled
            ? [{
              eventType: 'dungeon-room-entered',
              filterCardId: card.id,
              filterDungeonRoomIndex: event.roomIndex,
              sourceCardSnapshot: card,
              label: `${card.name}: ${event.roomName}`,
              // B20: the last room reports the completed dungeon as its ability resolves (309.7).
              instructions: event.completesDungeon === true ? [...compiled.instructions, { type: 'effectProgram', program: [
                { op: 'mark', mark: 'dungeonCompletionReported', data: { dungeonCardId: card.id, dungeonName: card.name } }] }]
                : compiled.instructions,
              ...(compiled.targetKind ? { targetKind: compiled.targetKind } : {}),
            }]
            : []
        }),
        ...roomDoorEvents.flatMap((event) => {
          const compiled = textTriggersOf(card).roomDoors?.[event.doorIndex]
          return compiled
            ? [{
              eventType: 'room-door-unlocked',
              filterCardId: card.id,
              filterRoomDoorIndex: event.doorIndex,
              sourceCardSnapshot: card,
              label: `${card.name}: ${getRoomDoorFaces(card)?.[event.doorIndex]?.name ?? 'Room door'}`,
              instructions: compiled.instructions,
              ...(compiled.targetKind ? { targetKind: compiled.targetKind } : {}),
            }]
            : []
        }),
        ...(textTriggersOf(card).sacrificeFoodTreasure === true
          // RV46R: any Food (a card too), also one that a replacement exiles instead (701.21a).
          ? sacrificedEventPatterns({ where: { subtype: 'Food', controller: 'you' } }).map((event) => ({
            ...event,
            instructions: [createTokensProgram({ tokenName: 'Treasure', count: 1, tapped: true,
              tokenDefinition: builtTokenSpec('Treasure') })],
          }))
          : []),
        ...(card.landGrantedTreasureTriggerTurnNumber === turnState.turnNumber
          ? [{
            eventType: 'damage-dealt',
            filterSourceCardId: card.id,
            requiresCombatDamageToPlayer: true,
            instructions: [createTokensProgram({ tokenName: 'Treasure', count: 1,
              tokenDefinition: builtTokenSpec('Treasure') })],
          }]
          : []),
        ...(card.herdHeirloomCombatDrawUntilTurnNumber === turnState.turnNumber
          ? [{
            eventType: 'damage-dealt',
            filterSourceCardId: card.id,
            filterPlayerDamage: true,
            filterCombatDamage: true,
            instructions: [controllerDrawInstruction(card.herdHeirloomCombatDrawCount ?? 1)],
          }]
          : []),
      ]
    // RV43: an identical ability from two producers is one ability, but every grant is an ability of its own (113.2c): two
    // Endless Whispers give a creature two of them.
    const uniqueTriggeredAbilities = [...new Map(triggeredAbilities.filter((ability) => !onlyGrantedTriggers || grantedTriggers.has(ability)).map((ability) => [ability, normalizeTrigger(ability)])
      .map(([given, ability], index) => [grantedTriggers.has(given) ? `grant ${index}` : JSON.stringify(ability), ability])).values()]
    const abilities = uniqueTriggeredAbilities.length > 0
      ? uniqueTriggeredAbilities.map((ability) => {
        // Any other ability of a card in a graveyard is its owner's.
        const seatId = ability.event?.cardId === 'sourceCard' ? leavingSeatId : zoneSeatId
        const usesSourceTokens = ability.effect?.some((instruction) =>
          isCreateTokensInstruction(instruction) && instruction.count === 'hatchlingCounters') === true
        const createsTokens = ability.effect?.some((instruction) =>
          isCreateTokensInstruction(instruction)) === true
        // The source's placeholders in one instruction (or in an "Add {mana}"
        // program's mana description).
        const fillTriggerInstruction = (instruction) =>
          instruction.targetCardId === 'sourceCard'
            ? { ...instruction, targetCardId: card.id }
            : instruction.targetCardId === 'attachedCreature' && attachedCreature
              ? { ...instruction, targetCardId: attachedCreature.card.id }
            : instruction.effect?.targetCardId === 'attachedCreature' && attachedCreature
              ? {
                ...instruction,
                effect: {
                  ...instruction.effect,
                  targetCardId: attachedCreature.card.id,
                },
              }
            : instruction.sourceCardId === 'sourceCard'
              ? { ...instruction, sourceCardId: card.id }
            : instruction.color === 'sourceChosenColor'
              && typeof card.chosenManaColor === 'string'
              ? { ...instruction, color: card.chosenManaColor }
              : instruction
          return {
            ...ability,
            ...(ability.event
              ? {
                event: {
                  ...ability.event,
                  ...(ability.event.seatId === 'controller'
                    ? {
                      seatId: ability.grantedToAttachedCreature === true
                        && Number.isSafeInteger(ability.attachedCreatureControllerSeatId)
                        ? ability.attachedCreatureControllerSeatId
                        : seatId,
                    }
                    : {}),
                  ...(ability.event.manaColor === 'sourceChosenColor'
                    && typeof card.chosenManaColor === 'string'
                    ? { manaColor: card.chosenManaColor }
                    : {}),
                  ...(ability.event.spellColor === 'sourceChosenColor'
                    && typeof card.chosenManaColor === 'string'
                    ? { spellColor: card.chosenManaColor }
                    : {}),
                  ...(ability.event.cardId === 'sourceCard' ? { cardId: card.id } : {}),
                  ...(ability.event.sourceCardId === 'sourceCard' ? { sourceCardId: card.id } : {}),
                  ...(ability.event.targetCardId === 'sourceCard' ? { targetCardId: card.id } : {}),
                },
              }
              : {}),
            sourceCardId: card.id,
            controllerSeatId: ability.grantedToAttachedCreature === true
              && Number.isSafeInteger(ability.attachedCreatureControllerSeatId)
              ? ability.attachedCreatureControllerSeatId
              : seatId,
            ...(sourceZone ? { sourceZone } : {}),
            ...(createsTokens || eventSnapshot ? { sourceCardSnapshot: card } : {}),
            ...(ability.effect
              ? {
                effect: ability.effect.map((entry) => entry.mana
                  ? { ...entry, mana: fillTriggerInstruction(entry.mana) } : fillTriggerInstruction(entry)),
              }
              : {}),
          ...(usesSourceTokens
            ? {
              effect: ability.effect.map((instruction) =>
                isCreateTokensInstruction(instruction) && instruction.count === 'hatchlingCounters'
                  ? Number.isSafeInteger(card.hatchlingCounters) && card.hatchlingCounters > 0
                    ? { ...instruction, count: card.hatchlingCounters }
                    : noEffectProgram()
                  : instruction),
            }
            : {}),
        }
      })
      : []
    if (onlyGrantedTriggers) return abilities
    if (sourceZone === 'mystifying-maze'
      && events.some((event) =>
        event.type === 'mystifying-maze-return' && event.cardId === card.id
        && event.turnNumber === turnState.turnNumber)) {
      abilities.push({
        eventType: 'mystifying-maze-return',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: card.mystifyingMazeControllerSeatId ?? seatId,
        label: `${card.name}'s Mystifying Maze return`,
        instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'mazeExiledCardReturned', card: card.id }] }],
      })
    }
    if (sourceZone !== 'graveyard'
      && (!definition || card.landRulesDefinition?.triggeredAbilities?.length > 0
        || textTriggersOf(card).artifactEnter)) {
      const landTrigger = normalizeTrigger(card.landRulesDefinition?.triggeredAbility)
      if (landTrigger
        && /\bLand\b/i.test(card.type_line ?? '')
        && events.some((event) =>
          event.type === landTrigger.event.type
          && event.cardId === card.id
          && (landTrigger.event.sourceZone === undefined
            || event.sourceZone === landTrigger.event.sourceZone)
          && (landTrigger.requires.untappedSource !== true
            || event.enteredTapped === false
            || event.enteredTapped === undefined && (card.rotation ?? 0) === 0)
          && (landTrigger.requires.tappedSource !== true || card.rotation === 90))) {
        const triggerControllerSeatId = landHasRule(card.landRulesDefinition, 'rainbowValeEndStepTransfer')
          && Number.isSafeInteger(card.rainbowValeControlTransferControllerSeatId)
          ? card.rainbowValeControlTransferControllerSeatId
          : seatId
        abilities.push({
          ...landTrigger,
          event: { ...landTrigger.event, cardId: card.id },
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: triggerControllerSeatId,
          effect: landTrigger.effect.map((instruction) =>
            instruction.targetCardId === 'sourceCard'
              ? { ...instruction, targetCardId: card.id }
              : instruction),
        })
      }
      for (const landAbility of (card.landRulesDefinition?.triggeredAbilities ?? []).map((trigger) => normalizeTrigger(trigger))) {
        const sourceIsCreature = landAbility.requires.creatureSource !== true
          || isCreature(card, deriveCardCharacteristics(
            card,
            turnState.continuousEffects ?? [],
            seats,
            turnState,
          ))
        if (!sourceIsCreature || !events.some((event) => {
          if (event.type !== landAbility.event.type) return false
          if (landAbility.event.counterType
            && event.counterType?.toLocaleLowerCase('en')
              !== landAbility.event.counterType.toLocaleLowerCase('en')) return false
          if (landAbility.event.counterRemaining !== undefined
            && event.remaining !== landAbility.event.counterRemaining) return false
          if (landAbility.event.landEntry === true
            || typeof landAbility.event.landEntrySubtype === 'string') {
            const entrant = findBattlefieldCard(seats, event.cardId)?.card
              ?? (typeof event.typeLine === 'string'
                  ? { type_line: event.typeLine, keywords: event.keywords ?? [] }
                  : null)
            if (!entrant) return false
            const typeLine = deriveCardCharacteristics(
              entrant,
              turnState.continuousEffects ?? [],
              seats,
              turnState,
            ).typeLine
            const [cardTypes, subtypeLine = ''] = typeLine.split(/\s+[—-]\s+/, 2)
            if (!/\bLand\b/i.test(cardTypes)) return false
            if (typeof landAbility.event.landEntrySubtype === 'string'
              && !subtypeLine.split(/\s+/).some((subtype) =>
                subtype.toLocaleLowerCase('en')
                  === landAbility.event.landEntrySubtype.toLocaleLowerCase('en'))) return false
          }
          if (landAbility.event.seatId === 'controller') {
            return event.seatId === seatId
              && (event.type === 'crime-committed'
                || landAbility.includeSourceCard === true || event.cardId !== card.id)
          }
          if (landAbility.event.sourceCardId === 'sourceCard') return event.sourceCardId === card.id
          if (landAbility.event.spellController === 'controller') {
            return event.seatId === seatId
              && (landAbility.event.spellColorless !== true
                || event.spellIsColorless === true)
              && (landAbility.event.spellManaValueAtLeast === undefined
                || Number.isSafeInteger(event.manaValue)
                  && event.manaValue >= landAbility.event.spellManaValueAtLeast)
              && (landAbility.event.spellType !== 'instant-or-sorcery'
                ? landAbility.event.spellType !== 'planeswalker'
                  || /\bPlaneswalker\b/i.test(event.spellType ?? '')
                : /\b(?:Instant|Sorcery)\b/i.test(event.spellType ?? ''))
          }
          if (landAbility.requires.combatDamageToController === true) {
            return event.combatDamage === true
              && event.targetSeatId === seatId
              && typeof event.targetCardId !== 'string'
              && (landAbility.requires.creatureDamageSource !== true
                || event.sourceIsCreature === true)
          }
          return event.cardId === card.id
        })) continue
        abilities.push({
          ...landAbility,
          event: {
            ...landAbility.event,
            ...(landAbility.event.seatId === 'controller' ? { seatId } : {}),
            ...(landAbility.event.cardId === 'sourceCard' ? { cardId: card.id } : {}),
            ...(landAbility.event.sourceCardId === 'sourceCard' ? { sourceCardId: card.id } : {}),
          },
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: seatId,
          effect: landAbility.effect.map((instruction) => ({
            ...instruction,
            ...(instruction.targetCardId === 'sourceCard'
              ? { targetCardId: card.id }
              : {}),
            ...(instruction.sourceCardId === 'sourceCard'
              ? { sourceCardId: card.id }
              : {}),
            ...(instruction.effect?.targetCardId === 'sourceCard'
              ? { effect: { ...instruction.effect, targetCardId: card.id } }
              : {}),
          })),
        })
      }
      const endStepSacrificeCondition = card.landRulesDefinition?.endStepSacrificeCondition
      if (endStepSacrificeCondition
        && events.some((event) =>
          event.type === 'end-step-begins' && event.cardId === card.id && event.seatId === seatId)) {
        const controlledPermanents = seats.find((item) => item.id === seatId)?.battlefieldCards ?? []
        const hasRequiredPermanent = controlledPermanents.some((permanent) => {
          const characteristics = deriveCardCharacteristics(
            permanent,
            turnState.continuousEffects ?? [],
            seats,
            turnState,
          )
          return endStepSacrificeCondition === 'noArtifacts'
            ? /\bArtifact\b/i.test(characteristics.typeLine)
            : isCreature(permanent, characteristics)
        })
        if (!hasRequiredPermanent) {
          abilities.push({
            eventType: 'end-step-begins',
            filterCardId: card.id,
            sourceCardId: card.id,
            controllerSeatId: seatId,
            label: `${card.name} sacrifice`,
            instructions: [sacrificeProgram({ targetCardId: card.id })],
          })
        }
      }
      const genericPermanentTrigger = textTriggersOf(card).enter ?? null
      const simpleArtifactEnterTrigger = genericPermanentTrigger
        ? null : textTriggersOf(card).artifactEnter?.instructions ?? null
      const genericTriggerInstructions = genericPermanentTrigger?.instructions ?? simpleArtifactEnterTrigger
      const instructionSignature = (instructions) => JSON.stringify((instructions ?? []).map((instruction) =>
        Object.fromEntries(Object.entries(instruction).sort(([left], [right]) =>
          left.localeCompare(right)))) )
      const equivalentPrintedTrigger = genericTriggerInstructions
        && printedTriggers.some((ability) => ability.event?.type === 'permanent-entered'
          && instructionSignature(ability.effect) === instructionSignature(genericTriggerInstructions))
      if (equivalentPrintedTrigger) {
        const ability = printedTriggers.find((trigger) => trigger.event?.type === 'permanent-entered'
          && instructionSignature(trigger.effect) === instructionSignature(genericTriggerInstructions))
        if (ability && !ability.label) ability.label = `${card.name} enters`
      }
      const hasPrintedEquivalentPermanentTrigger = Boolean(equivalentPrintedTrigger)
      const compiledPermanentTrigger = hasPrintedEquivalentPermanentTrigger
        ? null : genericPermanentTrigger
      if (compiledPermanentTrigger) {
        abilities.push({
          eventType: 'permanent-entered',
          filterCardId: card.id,
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: seatId,
          label: `${card.name} enters`,
          instructions: compiledPermanentTrigger.instructions,
          ...(compiledPermanentTrigger.targetKind
            ? { targetKind: compiledPermanentTrigger.targetKind }
            : {}),
        })
      }
      const hasPrintedSelfEnterTrigger = printedTriggers.some((ability) =>
        ability.event?.type === 'permanent-entered'
        && ability.event?.cardId === 'sourceCard'
        && !(ability.effect ?? []).every((eff) =>
          eff?.type === 'effectProgram' && Array.isArray(eff.program)
          && eff.program.some((step) => step?.op === 'speed')))
      const artifactEnterTrigger = hasPrintedEquivalentPermanentTrigger || compiledPermanentTrigger || hasPrintedSelfEnterTrigger
        ? null
        : simpleArtifactEnterTrigger
      const artifactEnterTargetKind = textTriggersOf(card).artifactEnter?.targetKind ?? null
      if (artifactEnterTrigger) {
        abilities.push({
          eventType: 'permanent-entered',
          filterCardId: card.id,
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: seatId,
          label: `${card.name} enters`,
          instructions: artifactEnterTrigger,
          ...(artifactEnterTargetKind ? { targetKind: artifactEnterTargetKind } : {}),
        })
      }
    }
    abilities.push(...collectKeywordTriggers({
      seats,
      events,
      turnState,
      storiedTriggerSeatIds,
      card,
      seatId,
      zoneSeatId,
      sourceZone,
      definition,
      deathEvent,
      graveyardExitEvent,
      reboundEvent,
      suspendEvent,
      hauntEvent,
      ownAbilitiesLost,
    }))
    return abilities
  })
  const phaseInTriggers = events.flatMap((event) => {
    if (!['permanent-became-untapped', 'permanent-left-battlefield', 'permanent-sacrificed',
      'permanent-destroyed', 'permanent-exiled', 'permanent-returned'].includes(event.type)) return []
    return seats.flatMap((groupSeat) => (groupSeat.phasedOutPermanentGroups ?? [])
      .filter((group) => group.phaseInOnlyWhenSourceUntappedCardId === event.cardId)
      .map((group) => ({
        eventType: event.type,
        filterCardId: event.cardId,
        sourceCardId: group.phaseInOnlyWhenSourceUntappedCardId,
        controllerSeatId: group.phaseInControllerSeatId ?? event.seatId,
        label: "The Pandorica's phase-in trigger",
        instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'phaseInGroup',
          player: { seat: groupSeat.id }, data: { groupId: group.id } }] }],
      })))
  })
  const dimensionalBreachTriggers = events.flatMap((event) => {
    if (event.type !== 'turn-upkeep-begins' && event.type !== 'upkeep-begins') return []
    const upkeepSeatId = event.seatId ?? turnState?.activeSeatId
    if (!Number.isSafeInteger(upkeepSeatId)) return []
    return getActiveDimensionalBreachPools(seats, turnState).map((pool) => ({
      eventType: event.type,
      filterSeatId: upkeepSeatId,
      sourceCardId: null,
      sourceKind: 'emblem',
      controllerSeatId: upkeepSeatId,
      label: `${pool.sourceCardName}: Return one exiled card you own to the battlefield.`,
      instructions: [{
        type: 'effectProgram',
        label: 'Return one of the exiled cards you own to the battlefield.',
        program: [{ op: 'p65eDimensionalBreachUpkeep', poolId: pool.id, player: 'you' }],
      }],
    }))
  })
  return [...sourceTriggers, ...earthbendReturnTriggers, ...tabernacleTriggers, ...phaseInTriggers,
    ...dimensionalBreachTriggers]
  })
  return [...collected, ...ringEmblemTriggers(seats, events, turnState)]
    .map((trigger) => normalizeTrigger(trigger))
}

export function getBattlefieldTriggeredAbilities(...args) {
  return getBattlefieldTriggeredAbilitiesLegacy(...args)
}
