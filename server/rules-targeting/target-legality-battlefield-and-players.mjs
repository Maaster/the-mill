import {
  canIgnoreOpponentHexproofForTargeting,
  countLandsWithSubtype,
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasCreatureSubtype,
  hasLostAllAbilities,
  isCreature,
  isTargetableCardFrom,
} from '../rules-characteristics.mjs'
import { hasNowhereToRunEffect, hasTomikLandProtection } from '../engine/domains/combat-statics.mjs'
import { isWallOnlyTargetDeclaration } from '../engine/domains/combat-and-damage-shields.mjs'
import { isPeaceTalksBlockingTarget } from '../engine/domains/ability-grants-and-emblems.mjs'
import { hasCreaturesCantBeTargetedByColorSpellsThisTurn, hasPlayerHexproofFromColorsThisTurn } from '../engine/domains/turn-event-tracking.mjs'
import { didCreatureEnterSinceSeatLastTurnEnded } from '../engine/domains/trigger-and-counter-statics.mjs'
import { isProtectedPlayerFromSourceSeat } from '../engine/domains/choices-and-players.mjs'
import { getDefendingPlayerSeatIds } from '../engine/domains/zone-and-target-rules.mjs'
import { cardHasRule, getCardActivatedAbilities, getCardHexproofFromQualities, getPlayerStatics } from '../card-rules.mjs'
import { matchesObject, matchesPlayer } from '../engine/filters.mjs'
import { attackedThisTurn } from '../../shared/attacked-key.ts'
import { currentManaValue, isFaceDownPermanent } from '../engine/object-characteristics.mjs'
import { spellOrPermanentSide, spellOrPermanentTarget } from '../engine/modal-and-spell-targets.mjs'
import { getOpponentToYourLeft } from '../engine/domains/layers-and-text.mjs'
import {
  inferTargetingSourceKind,
  matchesHexproofFromQuality,
  matchesStructuredProtection,
  matchesTargetingRestriction,
} from '../engine/protection-helpers.mjs'
import { isLegalStackObjectTarget, isLegalZoneCardTarget, matchesTargetWhere, relatedController } from './target-legality-zones.mjs'

export function isHexproofFromSource(targetCard, sourceCard, sourceCharacteristics, targetCharacteristics = null, context = {}) {
  if (!sourceCard) return false
  // P6.4A (Veil of Summer / Autumn's Veil): player-scoped color hexproof & creature color-spell targeting shields.
  if (context.turnState && Array.isArray(context.seats)) {
    const holder = findBattlefieldCard(context.seats, targetCard?.id)
    if (holder) {
      const srcCols = sourceCharacteristics?.colors?.length ? sourceCharacteristics.colors : (sourceCard.colors ?? [])
      if (holder.seat.id !== context.sourceSeatId
        && hasPlayerHexproofFromColorsThisTurn(context.turnState, holder.seat.id, srcCols)) {
        return true
      }
      if (context.sourceKind === 'spell'
        && isCreature(holder.card, targetCharacteristics ?? deriveCardCharacteristics(holder.card, context.turnState.continuousEffects ?? [], context.seats, context.turnState))
        && hasCreaturesCantBeTargetedByColorSpellsThisTurn(context.turnState, holder.seat.id, srcCols)) {
        return true
      }
    }
  }
  if (targetCharacteristics?.hexproofFromRemoved === true) return false
  const qualities = [
    ...getCardHexproofFromQualities(targetCard),
    ...(Array.isArray(targetCharacteristics?.hexproofFrom) ? targetCharacteristics.hexproofFrom : []),
  ]
  if (qualities.length === 0) return false
  return qualities.some((quality) => matchesHexproofFromQuality(quality, sourceCard, sourceCharacteristics, context))
}

// "<Permanents> can't be the targets of <color> spells or abilities from
// <color> sources / of spells or abilities your opponents control" (ST4 / B12): the
// restrictions the target's statics put on the targeting spell or ability.
// Its source is the spell itself or the ability's source; a source on the
// battlefield is matched with its controller, any other with the spell's or
// ability's controller. The filter is read from the static's side ("your
// opponents" are its controller's).
export function restrictedTargetingSource(seats, turnState, characteristics, controllerSeatId, sourceCard, sourceKind) {
  const effectiveKind = inferTargetingSourceKind(seats, turnState, sourceCard, sourceKind)
  return (characteristics.cantBeTargetedBy ?? []).some((restriction) =>
    matchesTargetingRestriction(restriction, seats, turnState, controllerSeatId, sourceCard, effectiveKind, {
      findBattlefieldCard,
      matchesObject,
    }))
}


export function isLegalTarget(seats, turnState, target, controllerSeatId, sourceCard = null, sourceKind = null) {
  if (!target || typeof target !== 'object') return false
  // B25: a spell-or-permanent target is checked against the side of the object chosen.
  if (spellOrPermanentTarget(target)) return isLegalTarget(seats, turnState, spellOrPermanentSide(target), controllerSeatId, sourceCard, sourceKind)
  if (typeof target.stackObjectId === 'string') {
    return isLegalStackObjectTarget(seats, turnState, target, controllerSeatId, sourceCard, sourceKind, isLegalTarget)
  }
  if (typeof target.cardId === 'string') {
    const zoneResult = isLegalZoneCardTarget(seats, turnState, target, controllerSeatId, sourceCard, sourceKind, isLegalTarget)
    if (zoneResult !== null) return zoneResult
    const found = findBattlefieldCard(seats, target.cardId)
    if (!found) return false
    // P6.3D: Peace Talks — permanents can't be the targets of spells or activated abilities (triggered abilities still legal).
    if (isPeaceTalksBlockingTarget(turnState, inferTargetingSourceKind(seats, turnState, sourceCard, sourceKind))) return false
    // CR 400.7: a permanent that left the battlefield and returned is a new object,
    // so spells and abilities targeting the previous object no longer find a legal target.
    if (Number.isSafeInteger(target.targetBattlefieldExits)
      && (found.card.battlefieldExits ?? 0) !== target.targetBattlefieldExits) return false
    if (!matchesTargetWhere(seats, turnState, target, controllerSeatId, sourceCard, found.card, found.seat)) return false
    const characteristics = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
    const targetTypeLegal = (target.requireLand === true || target.requireNonbasicLand === true)
      ? /\bLand\b/i.test(characteristics.typeLine)
        && (target.requireNonbasicLand !== true
          || !/\bBasic\b/i.test(characteristics.typeLine.split('—', 1)[0]))
        // The tapped, snow and basic requirements apply to land targets too
        // (they were only checked on the creature path).
        && (target.requireUntapped !== true || (found.card.rotation ?? 0) === 0)
        && (target.requireTapped !== true || (found.card.rotation ?? 0) !== 0)
        && (target.requireSnow !== true
          || /\bSnow\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0]))
        && (target.requireNonSnow !== true
          || !/\bSnow\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0]))
        && (target.requireBasic !== true
          || /\bBasic\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0]))
      : target.requirePermanent === true
        ? /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(characteristics.typeLine)
        && (target.requireAuraAttachedToCreature !== true
          || /\bAura\b/i.test(characteristics.typeLine)
            && typeof found.card.attachedToCardId === 'string'
            && (() => {
              const attached = findBattlefieldCard(seats, found.card.attachedToCardId)
              return attached && isCreature(attached.card, deriveCardCharacteristics(
                attached.card, turnState.continuousEffects ?? [], seats, turnState,
              ))
            })())
        && (target.requireAuraAttachedToLand !== true
          || /\bAura\b/i.test(characteristics.typeLine)
            && typeof found.card.attachedToCardId === 'string'
            && (() => {
              const attached = findBattlefieldCard(seats, found.card.attachedToCardId)
              return attached && /\bLand\b/i.test(deriveCardCharacteristics(
                attached.card, turnState.continuousEffects ?? [], seats, turnState,
              ).typeLine)
            })())
        && (target.requireCreature !== true || isCreature(found.card, characteristics))
        // SU1: a creature as it is now (an Impending permanent with time counters isn't one).
        && (target.requireAnyDamageTarget !== true || isCreature(found.card, characteristics)
          // 115.4: any target is a creature, player, planeswalker or battle.
          || /\b(?:Planeswalker|Battle)\b/i.test(characteristics.typeLine))
          && (target.requireNonlandPermanent !== true || !/\bLand\b/i.test(characteristics.typeLine))
        && (target.requireNonlegendary !== true
          || !/\bLegendary\b/i.test(characteristics.typeLine.split(/\s+[—-]\s+/, 1)[0]))
          && (target.requireNoncreature !== true || !isCreature(found.card, characteristics))
          && (target.requireArtifact !== true || /\bArtifact\b/i.test(characteristics.typeLine))
          && (target.requireArtifactOrLand !== true
            || /\b(?:Artifact|Land)\b/i.test(characteristics.typeLine))
          && (target.requireEquipment !== true || /\bEquipment\b/i.test(characteristics.typeLine))
          && (target.requireNonToken !== true || found.card.isToken !== true)
          && (target.requireManaValue === undefined
            || (isFaceDownPermanent(found.card) ? 0 : found.card.cmc) === target.requireManaValue)
          && (target.requireManaValueAtLeast === undefined
            || Number.isFinite(found.card.cmc)
              && currentManaValue(found.card) >= target.requireManaValueAtLeast)
          && (target.requireManaValueAtMost === undefined
            || Number.isFinite(found.card.cmc)
              && currentManaValue(found.card) <= target.requireManaValueAtMost)
          && (target.requireBlockingOrBlockedBySource !== true
            || (typeof sourceCard?.id === 'string' && (turnState?.blockers ?? []).some((b) =>
              (b.cardId === found.card.id && b.attackerId === sourceCard.id)
              || (b.cardId === sourceCard.id && b.attackerId === found.card.id))))
          && (target.requireVehicle !== true || /\bVehicle\b/i.test(characteristics.typeLine))
          && (target.requireCreatureOrVehicle !== true
            || /\b(?:Creature|Vehicle)\b/i.test(characteristics.typeLine))
          && (target.requireMountOrVehicle !== true
            || /\bVehicle\b/i.test(characteristics.typeLine)
            || /\bMount\b/i.test(characteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''))
          && (target.requireEnchantment !== true || /\bEnchantment\b/i.test(characteristics.typeLine))
          && (target.requireArtifactOrEnchantment !== true
            || /\b(?:Artifact|Enchantment)\b/i.test(characteristics.typeLine))
          && (target.requireArtifactOrEnchantmentOrNonbasicLand !== true
            || /\b(?:Artifact|Enchantment)\b/i.test(characteristics.typeLine)
            || (/\bLand\b/i.test(characteristics.typeLine)
              && !/\bBasic\b/i.test(characteristics.typeLine.split('—', 1)[0])))
          && (target.requireArtifactCreatureEnchantmentPlaneswalker !== true
            || /\b(?:Artifact|Creature|Enchantment|Planeswalker)\b/i.test(characteristics.typeLine))
          && (target.requireArtifactCreatureOrPlaneswalker !== true
            || /\b(?:Artifact|Creature|Planeswalker)\b/i.test(characteristics.typeLine))
          && (target.requireLand !== true || /\bLand\b/i.test(characteristics.typeLine))
          && (target.requireCreatureOrPlaneswalker !== true
            || /\b(?:Creature|Planeswalker)\b/i.test(characteristics.typeLine))
          && (target.requirePlaneswalker !== true
            || /\bPlaneswalker\b/i.test(characteristics.typeLine))
          && (target.requireBattle !== true
            || /\bBattle\b/i.test(characteristics.typeLine))
          && (target.requireCreatureOrEnchantment !== true
            || /\b(?:Creature|Enchantment)\b/i.test(characteristics.typeLine))
          && (target.requireArtifactOrLand !== true
            || /\b(?:Artifact|Land)\b/i.test(characteristics.typeLine))
          && (target.requireArtifactOrCreature !== true
            || /\b(?:Artifact|Creature)\b/i.test(characteristics.typeLine))
          && (target.requireArtifactCreatureOrLand !== true
            || /\b(?:Artifact|Creature|Land)\b/i.test(characteristics.typeLine))
          && (target.requireCreatureOrLand !== true
            || /\b(?:Creature|Land)\b/i.test(characteristics.typeLine))
          && (target.requireArtifactEnchantmentOrLand !== true
            || /\b(?:Artifact|Enchantment|Land)\b/i.test(characteristics.typeLine))
        : isCreature(found.card, characteristics)
          && (target.requireToken !== true || found.card.isToken === true)
          && (target.requireHost !== true || hasCreatureSubtype(found.card, 'Host', characteristics))
        && (target.requireUntapped !== true || (found.card.rotation ?? 0) === 0)
        && (target.requireTapped !== true || (found.card.rotation ?? 0) !== 0)
        && (target.requireNonblack !== true || !characteristics.colors.includes('B'))
        && (target.requireColorless !== true || characteristics.colors.length === 0)
        && (target.requireSnow !== true
          || /\bSnow\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0]))
        && (target.requireNonSnow !== true
          || !/\bSnow\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0]))
        && (target.requireBasic !== true
          || /\bBasic\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0]))
        && (target.requireNonartifact !== true || !/\bArtifact\b/i.test(characteristics.typeLine))
        && (target.requireNoncreature !== true || !isCreature(found.card, characteristics))
        && (target.requireAttacking !== true
          || (turnState.attackers ?? []).some((attacker) => attacker.cardId === target.cardId))
        && (target.requireAttackingByDefenderSeat === undefined
          || (turnState.attackers ?? []).some((attacker) =>
            attacker.cardId === target.cardId
            && attacker.defenderSeatId === target.requireAttackingByDefenderSeat))
        && (target.requireBlocking !== true
          || (turnState.blockers ?? []).some((blocker) => blocker.cardId === target.cardId))
        && (target.requireBlockingAttackerCardId === undefined
          || (turnState.blockers ?? []).some((blocker) =>
            blocker.cardId === target.cardId
            && (blocker.attackerId ?? blocker.attackerCardId) === target.requireBlockingAttackerCardId))
        && (target.requireAttackingOrBlocking !== true
          || (turnState.attackers ?? []).some((attacker) => attacker.cardId === target.cardId)
          || (turnState.blockers ?? []).some((blocker) => blocker.cardId === target.cardId))
        && (target.requirePowerAtLeast === undefined
          || Number.isSafeInteger(characteristics.power)
            && characteristics.power >= target.requirePowerAtLeast)
        && (target.requirePowerAtMost === undefined
          || Number.isSafeInteger(characteristics.power)
            && characteristics.power <= target.requirePowerAtMost)
        && (target.requirePowerAtMostBound === undefined || (() => {
          const capEntry = turnState?.[Symbol.for('p63eBoundPowerCap')]
          const cap = capEntry && capEntry.key === target.requirePowerAtMostBound ? capEntry.power : null
          return Number.isSafeInteger(cap) && Number.isSafeInteger(characteristics.power) && characteristics.power <= cap
        })())
        && (target.requireToughnessAtLeast === undefined
          || Number.isSafeInteger(characteristics.toughness)
            && characteristics.toughness >= target.requireToughnessAtLeast)
        && (target.requireToughnessAtMost === undefined
          || Number.isSafeInteger(characteristics.toughness)
            && characteristics.toughness <= target.requireToughnessAtMost)
    const ignoreHexproof = canIgnoreOpponentHexproofForTargeting(
      turnState,
      controllerSeatId,
      found.seat.id,
      isCreature(found.card, characteristics),
    ) || hasNowhereToRunEffect(seats, turnState, found.seat.id, isCreature(found.card, characteristics), cardHasRule, hasLostAllAbilities)
    const generallyLegal = targetTypeLegal
      && (target.requireManaValue === undefined
        || currentManaValue(found.card) === target.requireManaValue)
      && (target.requireManaValueAtLeast === undefined
        || currentManaValue(found.card) >= target.requireManaValueAtLeast)
      && (target.requireManaValueAtMost === undefined
        || currentManaValue(found.card) <= target.requireManaValueAtMost)
      && target.cardId !== target.excludeCardId
      // "Another target ...": not the source (as for graveyard targets above).
      && (target.excludeSourceCard !== true || found.card.id !== sourceCard?.id)
      && (target.requireLeftOpponentControlled !== true
        || getOpponentToYourLeft(seats, controllerSeatId)?.id === found.seat.id)
      // "Target green creature" / "target nonwhite creature" (color letters).
      && (typeof target.requireColor !== 'string' || characteristics.colors.includes(target.requireColor))
      && (typeof target.requireNotColor !== 'string' || !characteristics.colors.includes(target.requireNotColor))
      && (target.requirePowerAtMostIslandCount !== true
        || Number.isSafeInteger(characteristics.power)
          && characteristics.power <= countLandsWithSubtype(
            seats, 'Island', turnState, controllerSeatId,
          ))
      && (target.requireActivatedAbilityWithTapCost !== true
        || getCardActivatedAbilities(found.card, seats, { includeSuppressed: true })
          .some((ability) => ability.cost.tap === true))
      && (target.requireAttacking !== true
        || (turnState.attackers ?? []).some((attacker) => attacker.cardId === target.cardId))
      && (target.requireUnblocked !== true
        || ((turnState.attackers ?? []).some((attacker) => attacker.cardId === target.cardId && attacker.blocked !== true && attacker.isBlocked !== true)
          && !(turnState.blockers ?? []).some((b) => (b.attackerId ?? b.attackerCardId) === target.cardId)
          && !(turnState.blockedAttackerIds ?? []).includes(target.cardId)))
      && (target.requireEnteredSinceLastTurnEnded !== true
        || didCreatureEnterSinceSeatLastTurnEnded(turnState, found.card, controllerSeatId))
      && (target.requireManaValueAtMostTotalCountersYouControl !== true
        || (() => {
          const ctrlSeat = seats.find((s) => s.id === controllerSeatId)
          let totalCounters = 0
          for (const perm of ctrlSeat?.battlefieldCards ?? []) {
            if (perm.isPhasedOut === true) continue
            for (const [k, v] of Object.entries(perm)) {
              if (/Counters$/.test(k) && Number.isSafeInteger(v) && v > 0) totalCounters += v
            }
            for (const v of Object.values(perm.counters ?? {})) {
              if (Number.isSafeInteger(v) && v > 0) totalCounters += v
            }
          }
          const mv = Number.isFinite(found.card.cmc) ? found.card.cmc : 0
          return mv <= totalCounters
        })())
      && (target.requireAttackingByDefenderSeat === undefined
        || (turnState.attackers ?? []).some((attacker) =>
          attacker.cardId === target.cardId
          && attacker.defenderSeatId === target.requireAttackingByDefenderSeat))
      && (target.requireBlocking !== true
        || (turnState.blockers ?? []).some((blocker) => blocker.cardId === target.cardId))
      && (target.requireBlockingAttackerCardId === undefined
        || (turnState.blockers ?? []).some((blocker) =>
          blocker.cardId === target.cardId
          && (blocker.attackerId ?? blocker.attackerCardId) === target.requireBlockingAttackerCardId))
      && (target.requireAttackingOrBlocking !== true
        || (turnState.attackers ?? []).some((attacker) => attacker.cardId === target.cardId)
        || (turnState.blockers ?? []).some((blocker) => blocker.cardId === target.cardId))
      && (target.requireAttackedThisTurn !== true
        || attackedThisTurn(turnState, found.card))
      && (target.requirePreparedKeyword !== true
        || characteristics.keywords.some((keyword) =>
          keyword.toLocaleLowerCase('en') === 'prepared'))
      && ((target.requireAnyCounter !== true && target.requireHasCounter !== true)
        || Object.entries(found.card).some(([key, value]) =>
          /Counters$/.test(key) && Number.isSafeInteger(value) && value > 0)
        || Object.values(found.card.counters ?? {}).some((value) =>
          Number.isSafeInteger(value) && value > 0))
      && (target.requireDefendingPlayerControlled !== true
        || getDefendingPlayerSeatIds(seats, turnState).includes(found.seat.id))
      && (target.requireLegendary !== true
        || /\bLegendary\b/i.test(characteristics.typeLine.split('—', 1)[0]))
      && (target.requireEquipWorthy !== true
        || (/\bLegendary\b/i.test(characteristics.typeLine.split('—', 1)[0])
          && !/\bVillain\b/i.test(characteristics.typeLine.split('—', 2)[1] ?? '')
          && characteristics.colors.some((color) => color === 'R' || color === 'W')))
      && (target.requireCommander !== true
        || seats.some((seat) =>
          [seat.commanderCard, seat.partnerCommanderCard]
            .some((commander) => commander?.id === found.card.id)))
      && (target.requireController !== true || found.seat.id === controllerSeatId)
      && (target.requireControllerSeatId === undefined
        || found.seat.id === target.requireControllerSeatId)
      && (target.requirePlaneswalkerOrProtectedBattleSeatId === undefined
        || (/\bPlaneswalker\b/i.test(characteristics.typeLine)
          && found.seat.id === target.requirePlaneswalkerOrProtectedBattleSeatId)
        || (/\bBattle\b/i.test(characteristics.typeLine)
          && found.card.battleProtectorSeatId === target.requirePlaneswalkerOrProtectedBattleSeatId))
      && (target.requireControllerOfCardId === undefined
        || relatedController(seats, turnState, target.requireControllerOfCardId, target) === found.seat.id)
      && (target.requireOtherControllerOfCardId === undefined
        || (() => {
          const otherSeat = relatedController(seats, turnState, target.requireOtherControllerOfCardId, target)
          return Number.isSafeInteger(otherSeat) && found.seat.id !== otherSeat
        })())
      && (target.requireDifferentControllerFrom === undefined || !target.requireDifferentControllerFrom.some((cardId) =>
        findBattlefieldCard(seats, cardId)?.seat.id === found.seat.id))
      && (target.requireOpponentControlled !== true || found.seat.id !== controllerSeatId)
      && (target.requireOwner !== true
        || (Number.isSafeInteger(found.card.ownerSeatId)
          ? found.card.ownerSeatId
          : found.seat.id) === controllerSeatId)
      && (!target.requireSubtype
        || new RegExp(`\\b${target.requireSubtype}\\b`, 'i').test(
          characteristics.typeLine.split('—', 2)[1] ?? '',
        )
        || (isCreature(found.card, characteristics)
          && hasCreatureSubtype(found.card, target.requireSubtype, characteristics)))
      && (!Array.isArray(target.requireAnySubtype)
        || target.requireAnySubtype.some((subtype) =>
          new RegExp(`\\b${subtype}\\b`, 'i').test(
            characteristics.typeLine.split('—', 2)[1] ?? '',
          )))
      && (!target.requireNotSubtype
        || !new RegExp(`\\b${target.requireNotSubtype}\\b`, 'i').test(
          characteristics.typeLine.split('—', 2)[1] ?? '',
        ))
      && (target.requireEnteredThisTurn !== true
        || found.card.enteredTurnNumber === turnState.turnNumber)
      && (target.requireFlying !== true
        || characteristics.keywords.some((keyword) =>
          keyword.toLocaleLowerCase('en') === 'flying'))
      && (target.requireNonFlying !== true
        || !characteristics.keywords.some((keyword) =>
          keyword.toLocaleLowerCase('en') === 'flying'))
      && (typeof target.requireKeyword !== 'string'
        || characteristics.keywords.some((keyword) =>
          keyword.toLocaleLowerCase('en') === target.requireKeyword.toLocaleLowerCase('en')))
      && (!target.requireArtifactCreature || /\bArtifact\b/i.test(characteristics.typeLine))
      && (!Number.isSafeInteger(target.requireAttackingDefenderSeatId)
        || (turnState.attackers ?? turnState.combat?.attackers ?? []).some((att) =>
          (typeof att === 'object' ? att.cardId : att) === found.card.id
          && (att.defenderSeatId ?? att.targetSeatId) === target.requireAttackingDefenderSeatId
          && !att.targetCardId))
      && isTargetableCardFrom(
        found,
        controllerSeatId,
        characteristics,
        sourceCard,
        sourceCard ? deriveCardCharacteristics(sourceCard, turnState.continuousEffects ?? [], seats, turnState) : null,
        ignoreHexproof,
        { seats, turnState, sourceSeatId: controllerSeatId, sourceKind: inferTargetingSourceKind(seats, turnState, sourceCard, sourceKind) },
      )
      && (ignoreHexproof || found.seat.id === controllerSeatId || !isHexproofFromSource(
        found.card,
        sourceCard,
        sourceCard ? deriveCardCharacteristics(sourceCard, turnState.continuousEffects ?? [], seats, turnState) : null,
        characteristics,
        { seats, turnState, sourceSeatId: controllerSeatId, sourceKind: inferTargetingSourceKind(seats, turnState, sourceCard, sourceKind) },
      ))
      && !restrictedTargetingSource(seats, turnState, characteristics, controllerSeatId, sourceCard, sourceKind)
      && !(cardHasRule(found.card, 'cantBeTargetedByWallOnly', seats, turnState) === true
        && !hasLostAllAbilities(found.card, seats, turnState)
        && isWallOnlyTargetDeclaration(target))
      && !hasTomikLandProtection(seats, turnState, controllerSeatId, found.card, characteristics.typeLine, cardHasRule, hasLostAllAbilities)
      && !(sourceCard && !ignoreHexproof && found.seat.id !== controllerSeatId
        && (() => {
          const sc = deriveCardCharacteristics(sourceCard, turnState.continuousEffects ?? [], seats, turnState)
          const cols = sc?.colors?.length ? sc.colors : (sourceCard.colors ?? [])
          return hasPlayerHexproofFromColorsThisTurn(turnState, found.seat.id, cols)
        })())
      && !(sourceCard && isCreature(found.card, characteristics)
        && inferTargetingSourceKind(seats, turnState, sourceCard, sourceKind) === 'spell'
        && (() => {
          const sc = deriveCardCharacteristics(sourceCard, turnState.continuousEffects ?? [], seats, turnState)
          const cols = sc?.colors?.length ? sc.colors : (sourceCard.colors ?? [])
          return hasCreaturesCantBeTargetedByColorSpellsThisTurn(turnState, found.seat.id, cols)
        })())
    if (!generallyLegal) return false
    if (target.requireMentorTarget !== true) return true
    if (!(turnState.attackers ?? []).some((attacker) => attacker.cardId === target.cardId)) return false
    const mentor = findBattlefieldCard(seats, target.mentorSourceCardId)
    const mentorPower = mentor
      ? deriveCardCharacteristics(mentor.card, turnState.continuousEffects ?? [], seats, turnState).power
      : target.sourcePowerAtTrigger
    return Number.isSafeInteger(characteristics.power)
      && Number.isSafeInteger(mentorPower)
      && characteristics.power < mentorPower
  }
  if (Number.isSafeInteger(target.seatId)) {
    const targetSeat = seats.find((seat) => seat.id === target.seatId
      && seat.resumeToken && !seat.isEliminated)
    if (!targetSeat) return false
    if (target.requireOpponent === true && targetSeat.id === controllerSeatId) return false
    if (target.requireActiveOpponent === true && (targetSeat.id === controllerSeatId || turnState?.activeSeatId !== targetSeat.id)) return false
    if (Number.isSafeInteger(target.excludeSeatId) && targetSeat.id === target.excludeSeatId) return false
    if (target.excludeEnchantedPlayer === true && Number.isSafeInteger(sourceCard?.attachedToSeatId)
      && targetSeat.id === sourceCard.attachedToSeatId) return false
    if (target.requirePlayerAttackedThisTurn === true) {
      const attacked = (turnState?.attackedCreatureEntriesThisTurn ?? []).some((e) => e?.seatId === targetSeat.id)
        || (turnState?.attackedOpponentsThisTurn?.turnNumber === turnState?.turnNumber
          && Array.isArray(turnState?.attackedOpponentsThisTurn?.bySeat?.[targetSeat.id])
          && turnState.attackedOpponentsThisTurn.bySeat[targetSeat.id].length > 0)
      if (!attacked) return false
    }
    if (target.playerWhere && !matchesPlayer({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId, sourceCardId: sourceCard?.id, cardSnapshot: sourceCard } },
    targetSeat, target.playerWhere)) return false
    if (targetSeat.protectionFromEverything
      && turnState.turnNumber >= targetSeat.protectionFromEverything.activeFromTurnNumber) return false
    // P6.5D (Absolute Virtue): player has protection from each of their opponents.
    if (isProtectedPlayerFromSourceSeat(targetSeat.id, controllerSeatId, seats, turnState, cardHasRule, hasLostAllAbilities)) return false
    // "You have shroud / hexproof / protection / hexproof from" (PS1 / B12).
    const playerStatics = getPlayerStatics(seats, turnState, targetSeat.id)
    if (playerStatics.shroud) return false
    const sourceChars = sourceCard
      ? deriveCardCharacteristics(sourceCard, turnState.continuousEffects ?? [], seats, turnState) : null
    const effectiveKind = inferTargetingSourceKind(seats, turnState, sourceCard, sourceKind)
    // P6.3D: Peace Talks — players can't be the targets of spells or activated abilities (triggered abilities still legal).
    if (isPeaceTalksBlockingTarget(turnState, effectiveKind)) return false
    const context = { seats, turnState, sourceSeatId: controllerSeatId, targetSeatId: targetSeat.id, sourceKind: effectiveKind }
    if (sourceCard && (playerStatics.protections ?? []).some((entry) =>
      matchesStructuredProtection(entry, sourceCard, sourceChars, context, { isCreature, hasCreatureSubtype, matchesObject }))) {
      return false
    }
    const ignorePlayerHexproof = canIgnoreOpponentHexproofForTargeting(turnState, controllerSeatId, targetSeat.id, false, true)
    if (sourceCard && targetSeat.id !== controllerSeatId && !ignorePlayerHexproof
      && ((playerStatics.hexproofFrom ?? []).some((quality) =>
        matchesHexproofFromQuality(quality, sourceCard, sourceChars, context))
        || hasPlayerHexproofFromColorsThisTurn(turnState, targetSeat.id, sourceChars?.colors ?? sourceCard.colors ?? []))) {
      return false
    }
    const hasHexproof = playerStatics.hexproof || (targetSeat.battlefieldCards ?? []).some((permanent) =>
      cardHasRule(permanent, 'grantsHexproofToController', seats, turnState) === true)
    return !hasHexproof || targetSeat.id === controllerSeatId || ignorePlayerHexproof
  }
  return false
}

