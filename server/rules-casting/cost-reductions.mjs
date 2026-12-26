import { cardHasRule, getCardLandRulesDefinition, getCardRuleDefinition } from '../card-rules.mjs'
import {
  applyColoredOrGenericReduction,
  parsePrintedManaCost as offeringSacrificedCostOf,
  sharedCardTypesWithExiledCount,
} from '../engine/activation-cost-helpers.mjs'
import { activeRuleList } from '../engine/card-definition.mjs'
import { countSpellsCastThisTurn } from '../engine/cast-history.mjs'
import { genericCostChange, manaCostReductions, spellLifeCostOffers, validateCostPayment } from '../engine/costs.mjs'
import { getEminenceCostReductions } from '../engine/domains/combat-statics.mjs'
import { getDoranCostReduction, getNotOfThisWorldReduction } from '../engine/domains/cost-and-static-modifiers.mjs'
import { getPerTargetedCreatureCostReduction, reduceManaCostUnusedColoredToGeneric } from '../engine/domains/mana-rules.mjs'
import { getEnergyPaidOrLostThisTurn, getMythUnboundCommanderReduction } from '../engine/domains/zone-and-target-rules.mjs'
import { getMonkClassSecondSpellReduction } from '../engine/domains/zone-statics-and-locks.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { evaluateCondition } from '../engine/quantities.mjs'
import { findPlayerEffects, hasPlayerEffect, spellCostChanges } from '../rules-state/player-effects.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceQuantity,
  findBattlefieldCard,
  hasCreatureSubtype,
  hasLostAllAbilities,
  isCreature,
  isSeatCommanderCard,
  sharesCreatureType,
} from '../rules-characteristics.mjs'
import { isFaceDownPermanent } from '../faces/face-down-identity.mjs'
import { declaredTargetCardIds, declaredTargetSeatIds, spellTargetsMatch } from './shared.mjs'

export function applySpellCostReductions({
  seats,
  turnState,
  actorSeatId,
  card,
  sourceZone,
  landImpulsePermission,
  cardGraveyardCastPermission,
  targets,
  targetCardId,
  emerged,
  emergeSacrifice,
  harmonizeTapped,
  offeringSacrifice,
  manaCost,
}) {
  if (sourceZone === 'landImpulse' && Number.isSafeInteger(landImpulsePermission?.genericCostReduction)
    && landImpulsePermission.genericCostReduction > 0) {
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - landImpulsePermission.genericCostReduction)
  }
  const monkClassReduction = getMonkClassSecondSpellReduction(
    seats, turnState, actorSeatId,
    (turnState.spellsCastThisTurn ?? []).filter((e) => e.seatId === actorSeatId).length,
    { cardHasRule, hasLostAllAbilities },
  )
  if (monkClassReduction > 0) {
    manaCost.generic = (manaCost.generic ?? 0) - monkClassReduction
  }
  if (sourceZone === 'landImpulse' && landImpulsePermission?.grantUndaunted === true) {
    const opponentsCount = seats.filter((s) => s.id !== actorSeatId && !s.isEliminated && s.occupied !== false).length
    manaCost.generic = (manaCost.generic ?? 0) - opponentsCount
  }
  if (sourceZone === 'graveyardPermission' && cardGraveyardCastPermission && card.graveyardCastPermission?.costIncreaseUnlessTarget) {
    const { filter: reqFilter, mana: extraMana } = card.graveyardCastPermission.costIncreaseUnlessTarget
    const chosenTargetIds = [targetCardId, targets.secondTargetCardId, targets.thirdTargetCardId,
      ...(Array.isArray(targets.targetCardIds) ? targets.targetCardIds : [])].filter((id) => typeof id === 'string')
    const hasMatchingTarget = chosenTargetIds.some((id) => {
      const found = findBattlefieldCard(seats, id)
      return Boolean(found && matchesObject({ seats, turnState, bindings: {}, subject: null,
        stackObject: { controllerSeatId: actorSeatId, sourceCardId: card.id } }, found.card, found.seat, reqFilter))
    })
    if (!hasMatchingTarget) {
      for (const [color, amount] of Object.entries(extraMana ?? {})) {
        if (Number.isSafeInteger(amount) && amount > 0) manaCost[color] = (manaCost[color] ?? 0) + amount
      }
    }
  }
  if (emerged) {
    const sacrificedManaValue = isFaceDownPermanent(emergeSacrifice.card)
      ? 0
      : emergeSacrifice.card.cmc ?? (emergeSacrifice.card.isToken === true ? 0 : undefined)
    if (!Number.isSafeInteger(sacrificedManaValue) || sacrificedManaValue < 0) {
      return { ok: false, error: 'The sacrificed creature needs a numeric mana value for Emerge.' }
    }
    manaCost.generic = (manaCost.generic ?? 0) - sacrificedManaValue
  }
  if (harmonizeTapped) {
    const power = deriveCardCharacteristics(harmonizeTapped.card, turnState.continuousEffects ?? [], seats, turnState).power
    manaCost.generic = (manaCost.generic ?? 0) - Math.max(0, Number.isSafeInteger(power) ? power : 0)
  }
  const offeringSacrificedManaCost = (sacrificed) => (typeof sacrificed.mana_cost === 'string' && sacrificed.mana_cost.trim() !== ''
    ? offeringSacrificedCostOf(sacrificed.mana_cost) : null)
  if (offeringSacrifice) {
    const sacrificedManaValue = offeringSacrifice.card.cmc ?? (offeringSacrifice.card.isToken === true ? 0 : undefined)
    if (!Number.isSafeInteger(sacrificedManaValue) || sacrificedManaValue < 0) {
      return { ok: false, error: 'The sacrificed creature needs a numeric mana value for Offering.' }
    }
    const sacrificedCost = offeringSacrificedManaCost(offeringSacrifice.card)
    if (sacrificedCost) {
      let genericReduction = (sacrificedCost.generic ?? 0) + (sacrificedCost.hybrid?.length ?? 0)
      for (const color of ['white', 'blue', 'black', 'red', 'green', 'colorless']) {
        const amount = sacrificedCost[color] ?? 0
        const reduced = Math.min(manaCost[color] ?? 0, amount)
        if (reduced > 0) manaCost[color] -= reduced
        genericReduction += amount - reduced
      }
      manaCost.generic = (manaCost.generic ?? 0) - genericReduction
    } else manaCost.generic = (manaCost.generic ?? 0) - sacrificedManaValue
  }
  return { ok: true }
}

const CARD_TYPES = Object.freeze({ artifacts: 'Artifact', enchantments: 'Enchantment', planeswalkers: 'Planeswalker' })
const OUTLAW_TYPES = Object.freeze(['Assassin', 'Mercenary', 'Pirate', 'Rogue', 'Warlock'])
export const AFFINITY_NONCREATURE_SUBTYPES = Object.freeze(['Equipment', 'Food', 'Gate', 'Town', 'Plains', 'Island',
  'Swamp', 'Mountain', 'Forest'])

export function isSupportedAffinity(affinityFor) {
  return typeof affinityFor === 'string'
    && (Object.hasOwn(CARD_TYPES, affinityFor) || ['creatures', 'slivers', 'outlaws', 'historic', 'artifactCreatures'].includes(affinityFor)
      || /^[A-Z][a-z]+$/.test(affinityFor))
}

export function countsForAffinity(affinityFor, permanent, characteristics) {
  const typeLine = String(characteristics?.typeLine ?? permanent?.type_line ?? '')
  if (Object.hasOwn(CARD_TYPES, affinityFor)) return new RegExp(`\\b${CARD_TYPES[affinityFor]}\\b`, 'i').test(typeLine)
  if (affinityFor === 'creatures') return isCreature(permanent, characteristics)
  if (affinityFor === 'outlaws') return isCreature(permanent, characteristics)
    && OUTLAW_TYPES.some((type) => hasCreatureSubtype(permanent, type, characteristics))
  if (affinityFor === 'historic') return /\bArtifact\b/i.test(typeLine) || /\bLegendary\b/i.test(typeLine) || /\bSaga\b/i.test(typeLine)
  if (affinityFor === 'artifactCreatures') return /\bArtifact\b/i.test(typeLine) && isCreature(permanent, characteristics)
  if (affinityFor === 'slivers') return isCreature(permanent, characteristics) && hasCreatureSubtype(permanent, 'Sliver', characteristics)
  if (AFFINITY_NONCREATURE_SUBTYPES.includes(affinityFor)) {
    const subtypes = typeLine.split(/\s+[—-]\s+/).slice(1).join(' ').split(/\s+/)
    return subtypes.includes(affinityFor)
  }
  return hasCreatureSubtype(permanent, affinityFor, characteristics)
}

export function applyCalculatedSpellCostReductions(ctx, { allTargetedCardIds, combinedCostIncreases, effectSpellMatches, spellTypeLine }) {
  const { actorSeatId, bargainSacrifice, boughtBack, card, cardHasKeyword, cardId, castZone, choices,
    costChoices, definition, disguised, effectCastOffer, effectSpellKeywords, fromExileZone,
    fromGraveyardZone, graveyardCastZones, kicked, landImpulsePermission, manaCost, manaValueAsCast,
    morphed, multikickerCount, nextSpellAffinityPermission, normalizedCastZone, paidCostObjectCount,
    paidOptionalCosts, seat, seats, selfCastZonePermission, sourceZone, spellCharacteristics, targetCardId,
    targets, turnState } = ctx

  const effectiveAffinity = definition.cost.affinityFor
    ?? (sourceZone === 'landImpulse' ? landImpulsePermission?.grantAffinityFor : undefined)
    ?? nextSpellAffinityPermission?.affinityFor
  if (effectiveAffinity) {
    if ((definition.cost.affinityFor && !cardHasKeyword('Affinity')) || !isSupportedAffinity(effectiveAffinity)) {
      return { ok: false, error: 'This spell has an unsupported Affinity cost definition.' }
    }
    const artifactCount = seat.battlefieldCards.filter((permanent) => countsForAffinity(effectiveAffinity,
      permanent, deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState))).length
    manaCost.generic = (manaCost.generic ?? 0) - artifactCount
  }
  if (definition.cost.reductions?.length || combinedCostIncreases.length) {
    const paidCostIds = [...paidOptionalCosts.map((cost) => cost.id), ...(bargainSacrifice ? ['bargain'] : [])]
    const isFlashback = !selfCastZonePermission && sourceZone === 'graveyard' && definition.castOptions?.flashback !== undefined
    const targetCardList = [targetCardId, targets.secondTargetCardId, targets.thirdTargetCardId,
      ...(Array.isArray(targets.targetCardIds) ? targets.targetCardIds : [])].filter((id) => typeof id === 'string')
    const targetStackList = [targets.stackObjectId].filter((id) => typeof id === 'string')
    manaCost.generic = (manaCost.generic ?? 0) + genericCostChange(seats, turnState, actorSeatId, cardId, {
      reductions: definition.cost.reductions,
      increases: combinedCostIncreases,
      paidCostObjectCount,
      paidOptionalCosts: paidCostIds,
      isFlashback,
      targetCardIds: targetCardList,
      targetStackObjectIds: targetStackList,
    })
    for (const [key, amount] of Object.entries(manaCostReductions(seats, turnState, actorSeatId, cardId, {
      reductions: definition.cost.reductions,
      paidCostObjectCount,
      paidOptionalCosts: paidCostIds,
      targetCardIds: targetCardList,
      targetStackObjectIds: targetStackList,
    }))) {
      if (manaCost[key] !== undefined) manaCost[key] = key === 'generic' ? manaCost[key] - amount : Math.max(0, manaCost[key] - amount)
    }
  }
  const chosenLifeCosts = Array.isArray(costChoices.lifeCosts) ? costChoices.lifeCosts : []
  const lifeCostOffers = chosenLifeCosts.length
    ? spellLifeCostOffers(seats, actorSeatId, spellCharacteristics,
      (permanent) => hasLostAllAbilities(permanent, seats, turnState) ? null : getCardRuleDefinition(permanent))
      .filter((offer) => chosenLifeCosts.includes(offer.sourceCardId))
    : []
  if (chosenLifeCosts.length !== lifeCostOffers.length || new Set(chosenLifeCosts).size !== chosenLifeCosts.length) {
    return { ok: false, error: 'That life payment is not available for this spell.' }
  }
  const lifeCostParts = lifeCostOffers.map((offer) => ({ payLife: offer.life }))
  if (lifeCostParts.length) {
    const lifeError = validateCostPayment(seats, turnState, actorSeatId, cardId, [{ payLife: lifeCostParts.reduce((sum, part) => sum + part.payLife, 0) }])
    if (lifeError) return { ok: false, error: lifeError }
    for (const offer of lifeCostOffers) if (manaCost[offer.color] !== undefined) manaCost[offer.color] = Math.max(0, manaCost[offer.color] - 1)
  }
  const undauntedInstances = (card.keywords?.filter((candidate) =>
    typeof candidate === 'string' && candidate.toLocaleLowerCase('en') === 'undaunted').length ?? 0)
    + effectSpellKeywords.filter((keyword) => keyword.toLocaleLowerCase('en') === 'undaunted').length
  if (undauntedInstances > 0) {
    const opponentCount = seats.filter((opponent) =>
      opponent.id !== actorSeatId && opponent.resumeToken && !opponent.isEliminated).length
    manaCost.generic = (manaCost.generic ?? 0) - opponentCount * undauntedInstances
  }
  if (cardHasRule(card, 'costReducedByGreatestCreaturePower') === true) {
    const greatestCreaturePower = Math.max(0, ...(seat.battlefieldCards ?? []).flatMap((permanent) => {
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      return isCreature(permanent, characteristics) && Number.isSafeInteger(characteristics.power)
        ? [characteristics.power]
        : []
    }))
    manaCost.generic = (manaCost.generic ?? 0) - greatestCreaturePower
  }
  if (definition.cost.reductionPerAttackingCreature !== undefined) {
    const reduction = definition.cost.reductionPerAttackingCreature
    if (!Number.isSafeInteger(reduction) || reduction < 0 || reduction > 999) {
      return { ok: false, error: 'The spell has an invalid attacking-creature cost reduction.' }
    }
    const attackingCreatureCount = (turnState.attackers ?? []).filter((attacker) => {
      const found = findBattlefieldCard(seats, attacker.cardId)
      return found?.seat.id === actorSeatId && isCreature(
        found.card,
        deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState),
      )
    }).length
    manaCost.generic = (manaCost.generic ?? 0) - reduction * attackingCreatureCount
  }
  if (definition.cost.reductionByHistoricPermanentManaValue === true) {
    const historicManaValue = (seat.battlefieldCards ?? []).reduce((total, permanent) => {
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      if (!/\b(?:Artifact|Legendary|Saga)\b/i.test(characteristics.typeLine)) return total
      return total + (Number.isSafeInteger(permanent.cmc) && permanent.cmc > 0 ? permanent.cmc : 0)
    }, 0)
    manaCost.generic = (manaCost.generic ?? 0) - historicManaValue
  }
  if (Number.isSafeInteger(effectCastOffer?.genericReduction)) {
    manaCost.generic = (manaCost.generic ?? 0) - effectCastOffer.genericReduction
  }
  const solarArraySunburst = /\bArtifact\b/i.test(spellTypeLine)
    && hasPlayerEffect(turnState, 'nextArtifactSunburst', actorSeatId)
  const subtypeLine = spellTypeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''
  if (spellCharacteristics.colors.length === 0 && /\bEldrazi\b/i.test(subtypeLine)) {
    const genericReduction = seat.battlefieldCards.reduce((total, permanent) => {
      const landRules = permanent.landRulesDefinition ?? getCardLandRulesDefinition(permanent)
      return total + (landRules?.spellCostReduction?.spellType === 'colorlessEldrazi'
        ? landRules.spellCostReduction.generic
        : 0)
    }, 0)
    manaCost.generic = (manaCost.generic ?? 0) - genericReduction
  }
  const artifactSpell = !morphed && !disguised
    && /\bArtifact\b/i.test(spellTypeLine.split(/\s+[—-]\s+/, 1)[0])
  const eminenceReduction = getEminenceCostReductions(seats, actorSeatId, card, spellTypeLine, getCardRuleDefinition)
  if (eminenceReduction > 0) manaCost.generic = (manaCost.generic ?? 0) - eminenceReduction
  const doranReduction = getDoranCostReduction(seats, turnState, actorSeatId, card, spellTypeLine, cardHasRule, hasLostAllAbilities)
  if (doranReduction > 0) manaCost.generic = (manaCost.generic ?? 0) - doranReduction
  if (definition.traits?.notOfThisWorldReduction === true && typeof targets.stackObjectId === 'string') {
    const targetObj = (turnState.stack ?? []).find((s) => s.id === targets.stackObjectId)
    const notOfThisWorldRed = getNotOfThisWorldReduction(targetObj, actorSeatId, seats, turnState, deriveCardCharacteristics)
    if (notOfThisWorldRed > 0) manaCost.generic = (manaCost.generic ?? 0) - notOfThisWorldRed
  }
  {
    const typeLineHead = spellTypeLine.split(/\s+[—-]\s+/, 1)[0]
    const spellSubtypes = spellTypeLine.split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/) ?? []
    const creatureSpell = /\bCreature\b/i.test(typeLineHead)
    const instantOrSorcery = /\b(?:Instant|Sorcery)\b/i.test(typeLineHead)
    const planarCostSources = turnState?.planechaseEnabled === true && Array.isArray(turnState.activePlanes)
      ? turnState.activePlanes
        .filter((plane) => plane && typeof plane.id === 'string')
        .map((plane) => ({
          id: Number.isSafeInteger(turnState.planarControllerSeatId)
            ? turnState.planarControllerSeatId
            : (turnState.activeSeatId ?? seats[0]?.id ?? 0),
          card: plane,
        }))
      : []
    const staticReductionEntries = [
      ...seats.flatMap((owner) => (owner.battlefieldCards ?? []).map((permanent) => ({ id: owner.id, card: permanent }))),
      ...planarCostSources,
    ].flatMap(({ id: ownerId, card: permanent }) =>
      activeRuleList(seats, turnState, permanent, 'spellCostReductions')
        .filter((reduction) => reduction.scope === 'all'
          || reduction.scope === 'opponents' && ownerId !== actorSeatId
          || reduction.scope === undefined && ownerId === actorSeatId)
        .filter((reduction) => reduction.targetsSource !== true || declaredTargetCardIds(targets).has(permanent.id))
        .filter((reduction) => reduction.targetsAttached !== true
          || (typeof permanent.attachedToCardId === 'string' && declaredTargetCardIds(targets).has(permanent.attachedToCardId))
          || (Number.isSafeInteger(permanent.attachedToSeatId) && declaredTargetSeatIds(targets).has(permanent.attachedToSeatId)))
        .filter((reduction) => spellTargetsMatch(reduction, ownerId, targets, seats, turnState))
        .filter((reduction) => reduction.duringOtherTurns !== true || turnState.activeSeatId !== ownerId)
        .filter((reduction) => reduction.condition === undefined || evaluateCondition({ seats, turnState, events: [], bindings: {}, subject: null,
          stackObject: { controllerSeatId: ownerId, sourceCardId: permanent.id } }, reduction.condition) === true)
        .filter((reduction) => reduction.duringYourTurn !== true || turnState.activeSeatId === ownerId)
        .map((reduction) => ({ ...reduction, sourcePermanent: permanent, controllerSeatId: ownerId })))
      .filter((reduction) => (reduction.spellType === 'any'
          || reduction.spellType === 'creature' && creatureSpell
            && (reduction.creatureSubtype !== 'chosen'
              || typeof reduction.sourcePermanent?.chosenCreatureType === 'string'
                && hasCreatureSubtype(card, reduction.sourcePermanent.chosenCreatureType, spellCharacteristics))
          || reduction.spellType === 'instantOrSorcery' && instantOrSorcery
          || reduction.spellType === 'arcane'
            && spellSubtypes.some((subtype) => subtype.toLowerCase() === 'arcane')
          || reduction.spellType === 'instantOrEnchantment'
            && (/\bInstant\b/i.test(typeLineHead) || /\bEnchantment\b/i.test(typeLineHead))
          || reduction.spellType === 'instant' && /\bInstant\b/i.test(typeLineHead)
          || reduction.spellType === 'sorcery' && /\bSorcery\b/i.test(typeLineHead)
          || reduction.spellType === 'enchantment' && /\bEnchantment\b/i.test(typeLineHead)
          || reduction.spellType === 'artifact' && /\bArtifact\b/i.test(typeLineHead)
          || reduction.spellType === 'blue' && spellCharacteristics.colors.includes('U')
          || reduction.spellType === 'black' && spellCharacteristics.colors.includes('B')
          || reduction.spellType === 'matchingImprintedCardType'
            && typeof reduction.sourcePermanent?.imprintedCardTypeLine === 'string'
            && reduction.sourcePermanent.imprintedCardTypeLine
              .split(/\s+[—-]/, 1)[0].split(/\s+/)
              .some((type) => typeLineHead.split(/\s+/).includes(type))
          || reduction.spellType === 'multicolored' && spellCharacteristics.colors.length > 1
          || reduction.spellType === 'chosenSpellType'
            && typeLineHead.toLowerCase().split(/\s+/).some((type) =>
              type === reduction.sourcePermanent?.chosenSpellType)
          || reduction.spellType === 'faceDownCreature' && (morphed || disguised))
        && (reduction.color === undefined
          || spellCharacteristics.colors.includes(({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })[reduction.color]))
        && (reduction.spellFilter === undefined || matchesObject({ seats, turnState, bindings: {}, subject: null,
          stackObject: { controllerSeatId: reduction.controllerSeatId, sourceCardId: reduction.sourcePermanent?.id },
          characteristicsOverride: { cardId: card.id, characteristics: spellCharacteristics } },
        { ...manaValueAsCast,
          ...((kicked || multikickerCount > 0 || (choices.costs?.optional ?? []).some((id) => /^kicker/i.test(id))) ? { isKicked: true } : {}),
          ...((morphed || disguised) ? { faceDown: true } : {}) }, seat, reduction.spellFilter))
        && (reduction.firstThisTurn !== true || countSpellsCastThisTurn({ seats, turnState, bindings: {}, subject: null,
          stackObject: { controllerSeatId: reduction.controllerSeatId, sourceCardId: reduction.sourcePermanent?.id } },
        { players: { seat: reduction.controllerSeatId }, where: reduction.spellFilter }) === 0)
        && (reduction.castFrom === undefined
          || (reduction.castFrom === 'graveyard'
            ? (castZone === 'graveyard' || graveyardCastZones.has(castZone))
            : reduction.castFrom === 'graveyardOrExile' ? fromGraveyardZone || fromExileZone
            : castZone !== 'hand' && castZone !== 'copy'))
        && (reduction.minimumSpeed === undefined || (seat.speed ?? 0) >= reduction.minimumSpeed)
        && (reduction.spellNumberThisTurn === undefined
          || (turnState.spellsCastThisTurn ?? []).filter((item) => item.seatId === actorSeatId).length + 1 === reduction.spellNumberThisTurn)
        && (reduction.requiredSourceChosenCreatureType !== true
          || typeof reduction.sourcePermanent?.chosenCreatureType === 'string'
            && sharesCreatureType(card, {
              type_line: `Creature — ${reduction.sourcePermanent.chosenCreatureType}`,
            }))
        && (Number.isSafeInteger(reduction.generic) && reduction.generic > 0
          || Array.isArray(reduction.coloredLess) && reduction.coloredLess.length > 0
          || reduction.coloredOrGenericCount !== undefined
          || reduction.genericPerSharedCardTypeWithExiled === true
          || reduction.genericCount !== undefined
          || Number.isSafeInteger(reduction.genericPerInstantSorceryInGraveyard)
            && reduction.genericPerInstantSorceryInGraveyard > 0
          || Number.isSafeInteger(reduction.genericPerCreatureCardInGraveyard)
            && reduction.genericPerCreatureCardInGraveyard > 0
          || Number.isSafeInteger(reduction.genericPerSameNameInGraveyard)
            && reduction.genericPerSameNameInGraveyard > 0
          || Number.isSafeInteger(reduction.genericPerChosenColor)
            && reduction.genericPerChosenColor > 0
          || reduction.genericPerCreatureSubtype?.amount > 0))
    const staticReductions = staticReductionEntries
      .reduce((total, reduction) => total + (reduction.generic ?? 0)
        + (reduction.genericCount !== undefined ? evaluateSourceQuantity(reduction.genericCount, seats, turnState,
          reduction.controllerSeatId, reduction.sourcePermanent?.id) : 0)
        + (reduction.genericPerSharedCardTypeWithExiled === true
          ? sharedCardTypesWithExiledCount(seats, reduction.sourcePermanent, spellCharacteristics) : 0)
        + (reduction.genericPerInstantSorceryInGraveyard ?? 0)
          * seat.graveyardCards.filter((graveyardCard) =>
            /\b(?:Instant|Sorcery)\b/i.test((graveyardCard.type_line ?? '').split(/\s+[—-]/, 1)[0])).length
        + (reduction.genericPerCreatureCardInGraveyard ?? 0)
          * seat.graveyardCards.filter((graveyardCard) =>
            /\bCreature\b/i.test((graveyardCard.type_line ?? '').split(/\s+[—-]/, 1)[0])).length
        + (reduction.genericPerSameNameInGraveyard ?? 0)
          * seat.graveyardCards.filter((graveyardCard) => graveyardCard.name === card.name).length
        + (reduction.genericPerChosenColor ?? 0)
          * (reduction.sourcePermanent?.chosenColors ?? []).filter((color) =>
            spellCharacteristics.colors.includes(({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })[color])
            || spellCharacteristics.colors.includes(color)).length
        + (reduction.genericPerCreatureSubtype?.amount ?? 0)
          * (reduction.genericPerCreatureSubtype?.amount > 0
            ? seat.battlefieldCards.filter((permanent) => {
              const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
              return isCreature(permanent, characteristics)
                && hasCreatureSubtype(permanent, reduction.genericPerCreatureSubtype.subtype, characteristics)
            }).length
            : 0), 0)
    for (const reduction of staticReductionEntries) {
      for (const color of Array.isArray(reduction.coloredLess) ? reduction.coloredLess : []) manaCost[color] = Math.max(0, (manaCost[color] ?? 0) - 1)
      if (reduction.coloredOrGenericCount !== undefined) {
        const count = evaluateSourceQuantity(reduction.coloredOrGenericCount.count, seats, turnState,
          reduction.controllerSeatId, reduction.sourcePermanent?.id)
        applyColoredOrGenericReduction(manaCost, reduction.coloredOrGenericCount.color, count)
      }
    }
    manaCost.generic = (manaCost.generic ?? 0) - staticReductions
  }
  const panopticDiscount = (morphed || disguised)
    ? turnState.nextFaceDownCreatureSpellCostReductions?.[actorSeatId]
    : null
  if (panopticDiscount?.turnNumber === turnState.turnNumber) {
    manaCost.generic = (manaCost.generic ?? 0) - panopticDiscount.amount
  }
  const artifactSpellCostReductions = artifactSpell
    ? (turnState.artifactSpellCostReductionsThisTurn ?? []).filter((reduction) =>
      reduction.controllerSeatId === actorSeatId
      && reduction.grantedAtTurnNumber === turnState.turnNumber
      && Number.isSafeInteger(reduction.amount)
      && reduction.amount > 0)
    : []
  const artifactCostReduction = artifactSpellCostReductions.reduce((total, reduction) => total + reduction.amount, 0)
  manaCost.generic = (manaCost.generic ?? 0) - artifactCostReduction
  const effectCostReductions = spellCostChanges(turnState, 'spellCostReduction', actorSeatId, effectSpellMatches)
  manaCost.generic = (manaCost.generic ?? 0) - effectCostReductions.amount
  const alternateCostType = sourceZone === 'graveyard' && definition.castOptions.flashback !== undefined
    ? 'flashback'
    : boughtBack ? 'buyback' : null
  if (alternateCostType) {
    const alternateReduction = seat.battlefieldCards.reduce((total, permanent) =>
      total + activeRuleList(seats, turnState, permanent, 'alternateCostReductions')
        .filter((reduction) => reduction.costType === alternateCostType)
        .reduce((amount, reduction) => amount + (reduction.generic ?? 0), 0), 0)
    manaCost.generic = (manaCost.generic ?? 0) - alternateReduction
  }
  if (normalizedCastZone === 'exile') {
    const exileReduction = findPlayerEffects(turnState, 'exileCastCostReduction', actorSeatId)
      .reduce((sum, eff) => sum + (Number.isSafeInteger(eff.amount) ? Math.max(0, eff.amount) : 0), 0)
    if (exileReduction > 0) manaCost.generic = (manaCost.generic ?? 0) - exileReduction
  }
  // CR 601.2f: Battlefield Thaumaturge, Myth Unbound, Blaster Hulk, and Aang reductions apply before Trinisphere & Delve.
  const targetedCreatureCount = allTargetedCardIds.filter((id) => {
    const f = findBattlefieldCard(seats, id)
    return f && isCreature(f.card, deriveCardCharacteristics(f.card, turnState.continuousEffects ?? [], seats, turnState))
  }).length
  const thaumaturgeReduction = getPerTargetedCreatureCostReduction(
    seats, turnState, actorSeatId, spellTypeLine, targetedCreatureCount, cardHasRule, hasLostAllAbilities,
  )
  if (thaumaturgeReduction > 0) {
    manaCost.generic = (manaCost.generic ?? 0) - thaumaturgeReduction
  }
  const mythUnboundReduction = getMythUnboundCommanderReduction(
    seats, turnState, actorSeatId, card, isSeatCommanderCard, cardHasRule, hasLostAllAbilities,
  )
  if (mythUnboundReduction > 0) {
    manaCost.generic = (manaCost.generic ?? 0) - mythUnboundReduction
  }
  if (definition.permanent?.reduceGenericByEnergyPaidOrLostThisTurn === true) {
    const energyLost = Math.max(
      getEnergyPaidOrLostThisTurn(turnState, actorSeatId),
      Number(turnState.energyPaidOrLostBySeatIdThisTurn?.[actorSeatId] ?? 0),
    )
    if (energyLost > 0) manaCost.generic = (manaCost.generic ?? 0) - energyLost
  }
  const aangSources = (seat.battlefieldCards ?? []).filter((p) =>
    cardHasRule(p, 'reduceUnusedColoredToGeneric', seats, turnState) === true && !hasLostAllAbilities(p, seats, turnState)).length
  if (aangSources > 0) {
    manaCost.generic = Math.max(0, manaCost.generic ?? 0)
    for (let i = 0; i < aangSources; i += 1) {
      const reduced = reduceManaCostUnusedColoredToGeneric(manaCost, { white: 1, blue: 1, black: 1, red: 1, green: 1 })
      for (const [k, v] of Object.entries(reduced)) manaCost[k] = v
    }
  }
  return {
    ok: true,
    artifactSpellCostReductions,
    effectCostReductions,
    lifeCostParts,
    solarArraySunburst,
  }
}
