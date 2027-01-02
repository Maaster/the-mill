import { hasNowhereToRunEffect } from '../engine/domains/combat-statics.mjs'
import { getActiveDimensionalBreachPools } from '../engine/domains/zone-statics-and-locks.mjs'
import {
  getP63dInheritedTriggeredAbilities,
  isBloodSunActive,
} from '../engine/domains/ability-grants-and-emblems.mjs'
import { getTopGraveyardCreatureForShapeshifter } from '../engine/domains/zone-and-target-rules.mjs'
import { isTriggerTurnLimitReached } from '../engine/domains/turn-event-tracking.mjs'
import {
  sacrificedEventPatterns,
  hostLeftAfterDamage,
  isDamageTrigger,
  leftAfterDamage,
  lastKnownGrantedLeaveTriggers,
} from '../engine/trigger-events.mjs'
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
import { landHasRule, normalizeTrigger, triggersFromZone } from '../engine/card-definition.mjs'
import { createTokensProgram, noEffectProgram } from '../engine/common-programs.mjs'
import { builtTokenSpec, leftWithoutOwnAbilities, worksFromNewZone } from '../engine/object-characteristics.mjs'
import { getAbilityStickerSpecsForCard } from '../engine/stickers.mjs'
import { ringEmblemTriggers } from '../rules-state/ring-tempts.mjs'
import {
  cardHasRule,
  controllerDrawInstruction,
  getCardEquipAbility,
  getCardLandRulesDefinition,
  getCardTriggers,
  getCopiedTriggers,
  loseLifeInstruction,
  storedSurfaces,
  textTriggersOf,
} from './surfaces.mjs'
import { oncePerTurnKey } from './keywords.mjs'
import { getBattlefieldContinuousEffects, grantedAbilitiesOf } from './statics.mjs'
import { tabernacleUpkeepInstruction } from './trigger-programs.mjs'
import { applyPermanentsEnterTapped } from './entry.mjs'
import { collectKeywordTriggers } from './combat-keyword-triggers.mjs'
import { appendWardTriggers } from './spell-keyword-triggers.mjs'
import { collectLandAndEntryTriggers, getArtifactMovementTriggers } from './land-and-entry-triggers.mjs'
import { collectTriggerSources } from './trigger-sources.mjs'

function getBattlefieldTriggeredAbilitiesLegacy(seats, events = [], turnState = {}) {
  events = events.flatMap((event) => [
    event,
    ...(Array.isArray(event.returnedPermanentEntries) ? event.returnedPermanentEntries : []),
  ])
  applyPermanentsEnterTapped(seats, events, turnState)
  const collected = withDerivationCache(seats, turnState, () => {
    const sources = collectTriggerSources(seats, events, turnState)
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
          .map(() => ({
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
    const lastControllerSeatIds = new Map(events.filter((event) => event.leftBattlefield === true && Number.isSafeInteger(event.seatId))
      .map((event) => [event.cardId, event.seatId]))
    const enteredControllerSeatIds = new Map(events.filter((event) => event.type === 'permanent-entered' && Number.isSafeInteger(event.seatId))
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
      const seatId = leavingSeatId
      const definition = storedSurfaces(card).rule
      const attachedCreature = typeof card.attachedToCardId === 'string'
        ? findBattlefieldCard(seats, card.attachedToCardId)
        : null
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
      const staticGrantedTriggers = sourceZone === undefined && hasAnyGrantAbilitiesEffect
        ? grantedAbilitiesOf(card, seats, turnState, battlefieldRuleEffects).flatMap((grant) =>
          grant.triggeredAbilities.map((trigger) => ({
            ...normalizeTrigger(structuredClone(trigger)),
            ...(grant.sourceCardId ? { grantSourceKey: `${grant.sourceCardId}:${grant.sourceExits ?? 0}` } : {}),
          })))
        : []
      if (sourceZone === undefined) {
        const p63dInheritedTriggers = getP63dInheritedTriggeredAbilities(card, seats, turnState, {
          cardHasRule,
          hasLostAllAbilities,
          getStoredTriggers: (srcCard) => getCardTriggers(srcCard),
        })
        for (const trig of p63dInheritedTriggers) {
          staticGrantedTriggers.push(normalizeTrigger(trig))
        }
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
      const bloodSunSuppressesLand = sourceZone === undefined
        && bloodSunActive
        && /\bLand\b/i.test((card.type_line ?? '').split('—', 1)[0])
      if (!battlefieldCardIds.has(card.id)) {
        staticGrantedTriggers.push(...lastKnownGrantedLeaveTriggers(card, events, turnState, { normalize: normalizeTrigger,
          hasOwnCopied: Array.isArray(card.copiedTriggeredAbilities) }))
      }
      const effectGrantedTriggers = (card.copiedTriggeredAbilities ?? []).some((trigger) => trigger.granted === true)
        ? getCopiedTriggers({ ...card, copiedTriggeredAbilities: card.copiedTriggeredAbilities.filter((trigger) => trigger.granted === true) }, seats, turnState) : []
      const copiedTriggers = effectGrantedTriggers.length > 0 || (card.copiedTriggeredAbilities ?? []).some((trigger) => trigger.granted === true)
        ? getCopiedTriggers({ ...card, copiedTriggeredAbilities: card.copiedTriggeredAbilities.filter((trigger) => trigger.granted !== true) }, seats, turnState)
        : getCopiedTriggers(card, seats, turnState)
      const shapeshifterCopiedTriggers = sourceZone === undefined
        && cardHasRule(card, 'copiesTopGraveyardCreatureText', seats, turnState)
        && !hasLostAllAbilities(card, seats, turnState)
        ? (() => {
          const topCreature = getTopGraveyardCreatureForShapeshifter(card, seats)
          return topCreature ? getCardTriggers(topCreature) : []
        })()
        : []
      const grantedTriggers = new Set([...effectGrantedTriggers, ...staticGrantedTriggers])
      const isCurrentBattlefieldObject = sourceZone === undefined && battlefieldCardIds.has(card.id)
      const ownAbilitiesLost = (!isCurrentBattlefieldObject && leftWithoutOwnAbilities(card, events, turnState))
        || bloodSunSuppressesLand
      const printedTriggers = Array.isArray(definition?.triggeredAbilities) || Array.isArray(card.copiedTriggeredAbilities)
        || staticGrantedTriggers.length > 0 || shapeshifterCopiedTriggers.length > 0
        ? [...[...getCardTriggers(card), ...copiedTriggers, ...shapeshifterCopiedTriggers].filter((ability) => {
          if (ownAbilitiesLost && !worksFromNewZone(ability)) return false
          if (isCurrentBattlefieldObject
            && ability.event?.type !== 'permanent-entered'
            && leftWithoutOwnAbilities(card, events, turnState)
            && !worksFromNewZone(ability)) return false
          return true
        }),
          ...effectGrantedTriggers, ...staticGrantedTriggers]
          .filter((ability) => ability.wardTrigger !== true
            || !(sourceZone === undefined
              && isCreature(card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState))
              && hasNowhereToRunEffect(seats, turnState, seatId, true, cardHasRule, hasLostAllAbilities)))
          .filter((ability) => ability.requires?.untappedSource !== true || (card.rotation ?? 0) === 0)
          .filter((ability) => ability.requires?.tappedSource !== true || (card.rotation ?? 0) !== 0)
          .filter((ability) => ability.requires?.creatureSource !== true
            || isCreature(card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)))
          .filter((ability) => sourceZone === undefined || sourceZone === 'plane' || sourceZone === 'stack' || triggersFromZone(ability, 'graveyard')
            || ability.event?.type === 'permanent-entered' && events.some((event) => event?.type === 'permanent-entered' && event.cardId === card.id)
            || Boolean(deathEvent) && ability.event?.type === 'damage-dealt'
              && (ability.event?.damageConditions?.recipientIsSelf === true || ability.requires?.damageToSourceCard === true)
            || (sourceZone === 'graveyard' || Boolean(deathEvent)) && isDamageTrigger(ability) && leftAfterDamage(events, card.id)
            || sourceZone === 'suspend' && triggersFromZone(ability, 'exile')
            || sourceZone === 'exile' && ability.requires?.sourceInExile === true && triggersFromZone(ability, 'exile')
            || sourceZone === 'command' && triggersFromZone(ability, 'command')
            || sourceZone === 'hand' && triggersFromZone(ability, 'hand'))
          .filter((ability) => ability.requires?.sourceInCommandZone !== true || sourceZone === 'command')
          .filter((ability) => sourceZone !== 'suspend' || triggersFromZone(ability, 'exile'))
          .filter((ability) => ability.requires?.sourceInGraveyard !== true || sourceZone === 'graveyard')
          .filter((ability) => ability.requires?.sourceInExile !== true || sourceZone === 'suspend' || sourceZone === 'exile')
          .filter((ability) => sourceZone !== 'stack' || triggersFromZone(ability, 'stack'))
          .filter((ability) => sourceZone !== 'exile' || triggersFromZone(ability, 'exile'))
          .filter((ability) => sourceZone !== 'hand' || triggersFromZone(ability, 'hand'))
          .filter((ability) => !castSnapshot || triggersFromZone(ability, 'stack')
            || (ability.event?.cardId ?? ability.filterCardId) === 'sourceCard')
          .filter((ability) => !isTriggerTurnLimitReached(card, ability, turnState.turnNumber, oncePerTurnKey(ability),
            findBattlefieldCard(seats, card.id) === null))
          .filter((ability) => ability.condition === undefined
            || evaluateSourceCondition(ability.condition, seats, turnState, seatId, card.id))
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
      const uniqueTriggeredAbilities = [...new Map(triggeredAbilities.filter((ability) => !onlyGrantedTriggers || grantedTriggers.has(ability)).map((ability) => [ability, normalizeTrigger(ability)])
        .map(([given, ability], index) => [grantedTriggers.has(given) ? `grant ${index}` : JSON.stringify(ability), ability])).values()]
      const abilities = uniqueTriggeredAbilities.length > 0
        ? uniqueTriggeredAbilities.map((ability) => {
          const abilitySeatId = ability.event?.cardId === 'sourceCard'
            ? (ability.event?.type === 'permanent-entered'
              ? (enteredControllerSeatIds.get(card.id) ?? zoneSeatId)
              : leavingSeatId)
            : zoneSeatId
          const usesSourceTokens = ability.effect?.some((instruction) =>
            isCreateTokensInstruction(instruction) && instruction.count === 'hatchlingCounters') === true
          const createsTokens = ability.effect?.some((instruction) =>
            isCreateTokensInstruction(instruction)) === true
          const fillTriggerInstruction = (instruction) =>
            instruction.targetCardId === 'sourceCard'
              ? { ...instruction, targetCardId: card.id }
              : instruction.targetCardId === 'attachedCreature' && attachedCreature
                ? { ...instruction, targetCardId: attachedCreature.card.id }
              : instruction.effect?.targetCardId === 'attachedCreature' && attachedCreature
                ? { ...instruction, effect: { ...instruction.effect, targetCardId: attachedCreature.card.id } }
              : instruction.sourceCardId === 'sourceCard'
                ? { ...instruction, sourceCardId: card.id }
              : instruction.color === 'sourceChosenColor' && typeof card.chosenManaColor === 'string'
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
                        : abilitySeatId,
                    }
                    : {}),
                  ...(ability.event.manaColor === 'sourceChosenColor' && typeof card.chosenManaColor === 'string'
                    ? { manaColor: card.chosenManaColor }
                    : {}),
                  ...(ability.event.spellColor === 'sourceChosenColor' && typeof card.chosenManaColor === 'string'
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
              : abilitySeatId,
            ...(sourceZone ? { sourceZone } : {}),
            ...(createsTokens || eventSnapshot || sourceZone === 'plane' ? { sourceCardSnapshot: card } : {}),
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
      if (onlyGrantedTriggers) {
        if (sourceZone === undefined && (card.isDisguisedFaceDown === true || card.isCloakedFaceDown === true)) {
          appendWardTriggers({
            abilities,
            battlefieldDerived: deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState),
            card,
            events,
            hasKeyword: () => false,
            seatId,
            seats,
            sourceZone,
            turnState,
          })
        }
        return abilities
      }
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
      collectLandAndEntryTriggers({
        abilities,
        card,
        definition,
        events,
        printedTriggers,
        seatId,
        seats,
        sourceZone,
        turnState,
      })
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
