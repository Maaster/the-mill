import { triggersFromZone } from '../engine/card-definition.mjs'
import { isGraveyardAbilitiesRemoved } from '../engine/domains/ability-grants-and-emblems.mjs'
import { copiedDamageTriggers, isDeathEvent } from '../engine/trigger-events.mjs'
import { isFaceDownPermanent } from '../faces/face-down-identity.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import { hasTappedAbilitySuppressor } from './card-rule-battlefield.mjs'
import { getArtifactMovementTriggers } from './land-and-entry-triggers.mjs'
import { grantedAbilitiesOf } from './statics.mjs'
import {
  cardHasRule,
  getCardTriggers,
  getCopiedTriggers,
  hasKeyword,
  storedSurfaces,
} from './surfaces.mjs'

const TRIGGER_SNAPSHOT_EVENT_TYPES = new Set([
  'creature-died', 'permanent-put-into-command-zone', 'permanent-entered', 'permanent-became-tapped',
  'permanent-became-untapped', 'permanent-became-attached', 'host-augmented', 'life-changed',
  'activated-ability-activated', 'beginning-of-combat', 'card-drawn', 'cards-milled', 'permanent-sacrificed',
  'permanent-destroyed', 'creature-exiled', 'permanent-exiled', 'tabernacle-upkeep-begins', 'mount-saddled',
  'creature-mutated', 'vehicle-crewed', 'creature-attacks', 'creature-attacks-alone', 'damage-dealt',
  'spell-cast', 'spell-copied', 'spell-targeted', 'ability-targeted', 'dice-rolled', 'random-target-selected',
  'mode-chosen-at-random', 'counter-added', 'saga-chapter', 'saga-final-chapter-triggered',
  'player-investigated', 'land-played', 'day-night-changed', 'library-shuffled', 'cards-left-graveyard',
  'creature-card-entered-graveyard', 'card-discarded', 'scry-completed', 'surveil-completed', 'scry-bottomed',
  'first-main-phase-begins', 'draw-step-begins', 'turn-upkeep-begins', 'end-step-begins',
  'turn-end-step-begins', 'mana-produced', 'upkeep-begins', 'crime-committed', 'attacker-unblocked',
  'creature-mentored', 'creature-explored', 'creature-blocks', 'creature-exploited', 'creature-connived',
  'creature-evolved', 'creature-enlisted', 'creature-blocks-or-becomes-blocked', 'creature-becomes-blocked',
  'equipment-became-unattached', 'mobilize-triggered', 'permanent-turned-face-up', 'rainbow-vale-end-step',
  'rebound-upkeep-begins', 'suspend-upkeep-begins', 'suspend-last-counter-removed', 'decayed-end-of-combat',
  'warp-expires', 'case-check', 'counter-removed', 'dungeon-room-entered', 'room-door-unlocked',
  'mystifying-maze-return', 'vote-finished', 'card-cycled', 'permanent-returned',
  'permanent-left-battlefield', 'aura-put-into-graveyard', 'end-of-combat-begins', 'end-of-combat-step',
  'proliferate-resolved', 'class-level-gained', 'energy-counters-added', 'library-searched',
  'permanent-phased-out', 'permanent-phased-in', 'haunt-spell-resolved', 'mana-ability-resolved',
  'alaundo-last-counter-removed', 'triggered-ability-queued', 'target-chosen', 'card-returned-from-graveyard',
  'dredge-replaced-draw', 'card-moved', 'case-solved', 'token-created', 'permanent-returned-to-hand',
  'top-of-library-played', 'chaos-ensues', 'planeswalked-to', 'planeswalked-away', 'planar-die-rolled',
  'planar-die-rolled-blank', 'phenomenon-encountered',
])

// TD1: a card that left the battlefield transformed, in this batch of events,
// as it last existed: its back face's leave triggers look back (603.10a).
function lastFaceView(card, events) {
  return events.some((event) => event.cardId === card.id && event.leftBattlefield === true
    && event.cardSnapshot?.isTransformed === true && event.cardSnapshot.transformFront)
    ? { ...card, isTransformed: true } : card
}

export function collectTriggerSources(seats, events, turnState) {
  const sources = seats.flatMap((seat) => seat.battlefieldCards
    .filter((card) => !hasTappedAbilitySuppressor(card, seats))
    .flatMap((card) => {
      if (isFaceDownPermanent(card)) {
        // Face-down permanents have no printed abilities (CR 708.2a), but still keep
        // triggered abilities granted to them (e.g. Magar of the Magic Strings puppets, or static grants)
        // and Ward {2} from Disguise/Cloak (CR 702.168a / 701.58a).
        const hasGranted = getCopiedTriggers(card, seats, turnState).length > 0
          || grantedAbilitiesOf(card, seats, turnState).some((grant) => grant.triggeredAbilities?.length > 0)
        const hasFaceDownWard = (card.isDisguisedFaceDown === true || card.isCloakedFaceDown === true)
          && !hasLostAllAbilities(card, seats, turnState)
        return (hasGranted || hasFaceDownWard) ? [{ seatId: seat.id, card, onlyGrantedTriggers: true }] : []
      }
      // RV46R (613.7): one that lost its abilities still has the triggered abilities an effect gave it later.
      return !hasLostAllAbilities(card, seats, turnState) ? [{ seatId: seat.id, card }]
        : getCopiedTriggers(card, seats, turnState).length > 0 || grantedAbilitiesOf(card, seats, turnState).some((grant) => grant.triggeredAbilities?.length > 0)
          ? [{ seatId: seat.id, card, onlyGrantedTriggers: true }] : []
    }))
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
  sources.push(...seats.flatMap((seat) => [seat.commanderCard, seat.partnerCommanderCard]
    .filter((card) => card && typeof card.id === 'string' && getCardTriggers(card).some((ability) => triggersFromZone(ability, 'command')))
    .map((card) => ({ seatId: seat.id, card, sourceZone: 'command' }))))
  sources.push(...seats.flatMap((seat) => (seat.handCards ?? [])
    .filter((card) => getCardTriggers(card).some((ability) => triggersFromZone(ability, 'hand')))
    .map((card) => ({ seatId: seat.id, card, sourceZone: 'hand' }))))
  if (turnState?.planechaseEnabled === true && Array.isArray(turnState.activePlanes) && turnState.activePlanes.length > 0) {
    const planarSeatId = Number.isSafeInteger(turnState.planarControllerSeatId)
      ? turnState.planarControllerSeatId
      : (turnState.activeSeatId ?? seats[0]?.id ?? null)
    if (planarSeatId !== null) {
      sources.push(...turnState.activePlanes
        .filter((card) => card && typeof card.id === 'string')
        .map((card) => ({ seatId: planarSeatId, card, sourceZone: 'plane' })))
    }
  }
  sources.push(...(turnState?.stack ?? [])
    .filter((item) => item.kind === 'spell' && item.cardSnapshot && typeof item.cardSnapshot.id === 'string'
      && getCardTriggers(item.cardSnapshot).some((ability) => triggersFromZone(ability, 'stack')))
    .map((item) => ({ seatId: item.controllerSeatId, card: item.cardSnapshot, sourceZone: 'stack' })))
  for (const event of events) {
    if (event.type === 'storied-end-step') continue
    if (!TRIGGER_SNAPSHOT_EVENT_TYPES.has(event.type)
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
          ...(event.landRulesDefinition ? { landRulesDefinition: event.landRulesDefinition } : {}),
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
        chosenOpponentSeatId: event.cardSnapshot?.chosenOpponentSeatId,
        ...(Number.isSafeInteger(event.cardSnapshot?.attachedToSeatId)
          ? { attachedToSeatId: event.cardSnapshot.attachedToSeatId } : {}),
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
        ...(event.isToken === true ? { isToken: true } : {}),
        ...(event.leftBattlefield === true && Array.isArray(event.cardSnapshot?.card_faces) && event.cardSnapshot.card_faces.length > 1
          ? { card_faces: event.cardSnapshot.card_faces, isTransformed: event.cardSnapshot.isTransformed === true } : {}),
      },
      eventSnapshot: true,
      ...(['planeswalked-away', 'planeswalked-to', 'phenomenon-encountered'].includes(event.type) ? { sourceZone: 'plane' } : {}),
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
  return sources
}
