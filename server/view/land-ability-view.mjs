import {
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
} from '../card-rules.mjs'
import { describeActivatedAbilityLabel } from '../card-rules/summaries.mjs'
import { exilePlaySeatIds } from '../rules-casting/client-cast.mjs'
import { describeCostPart } from '../engine/cost-labels.mjs'
import { enteringPermanentLostEntryAbilities } from '../engine/entering-characteristics.mjs'
import { withClientDivideAmounts } from '../rules-targeting/target-inference.mjs'
import { getManaPayment } from '../rules-mana.mjs'
import { withTaxedManaAbilityCosts } from '../engine/activation-cost-helpers.mjs'
import {
  abilityHasTargetGroups,
  getBasicLandManaColor,
  getLandManaAbilityOptions,
  getLandManaOptions,
  getLandRulesDefinition,
  isTransformingDoubleFacedCard,
} from '../rules-engine.mjs'

export function getSupportedLandManaOptions(card, seats, turnState, options = getLandManaOptions) {
  if (!getLandRulesDefinition(card) && !getBasicLandManaColor(card)) return []
  return options(card, seats, turnState)
}

export function getSupportedLandManaAbilityOptions(card, seats, turnState, options = getLandManaAbilityOptions) {
  if (!getLandRulesDefinition(card) && !getBasicLandManaColor(card)) return []
  return options(card, seats, turnState)
}

export function getSupportedLandRulesMetadata(card, turnState, zone = 'battlefield', seats = []) {
  const canPlayLandBack = (zone === 'hand'
    || zone === 'landImpulse' && (card?.landImpulsePermission?.kind === 'play'
      || !card?.landImpulsePermission && exilePlaySeatIds(seats, turnState, card, [true]).length > 0))
    && card?.isTransformed !== true
    && card?.card_faces?.length === 2
    && !isTransformingDoubleFacedCard(card)
    && /\bLand\b/i.test(card.card_faces[1]?.type_line ?? '')
  const landRulesCard = canPlayLandBack ? { ...card, isTransformed: true } : card
  const definition = getLandRulesDefinition(landRulesCard)
  const activatedCardDefinition = getCardActivatedAbilityDefinition(card, seats, { turnState })
  const basicLandManaColor = getBasicLandManaColor(card)
  if (!definition && !basicLandManaColor && !activatedCardDefinition) return {}
  const ownerSeatId = Number.isSafeInteger(card?.ownerSeatId)
    ? card.ownerSeatId
    : seats.find((seat) =>
      (seat.handCards ?? []).some((c) => c.id === card?.id)
      || (seat.graveyardCards ?? []).some((c) => c.id === card?.id)
      || (seat.exileCards ?? []).some((c) => c.id === card?.id)
      || (seat.battlefieldCards ?? []).some((c) => c.id === card?.id))?.id ?? null
  const entrySuppressed = zone !== 'battlefield'
    && turnState
    && Array.isArray(seats)
    && seats.length > 0
    && Number.isSafeInteger(ownerSeatId)
    && enteringPermanentLostEntryAbilities(seats, turnState, landRulesCard, ownerSeatId)
  const landEntryChoice = entrySuppressed ? undefined
    : definition?.entry?.kind === 'payLifeOrTapped'
    && definition.chooseBasicLandTypeOnEntry === true
    ? { kind: 'chooseBasicLandTypePayLife', payLife: definition.entry.amount }
    : definition?.entry?.kind === 'payLifeOrTapped'
      ? { kind: 'payLifeOrTapped', payLife: definition.entry.amount }
      : definition?.entry?.kind === 'revealOrTapped'
        ? {
          kind: 'revealOrTapped',
          subtypes: definition.entry.subtypes,
          ...(definition.entry.controlSubtype
            ? { controlSubtype: definition.entry.controlSubtype }
            : {}),
          ...(definition.chooseColorOnEntry === true ? { chooseColor: true } : {}),
          ...(definition.chooseColorExcluding
            ? { excludedColor: definition.chooseColorExcluding }
            : {}),
        }
        : definition?.chooseColorOnEntry === true
          ? {
            kind: 'chooseColor',
            ...(definition.chooseColorExcluding
              ? { excludedColor: definition.chooseColorExcluding }
              : {}),
          }
          : definition?.chooseBasicLandTypeOnEntry === true
            ? { kind: 'chooseBasicLandType' }
            : definition?.entry?.kind === 'mayEnterTappedForRadCounters'
              ? {
                kind: 'mayEnterTappedForRadCounters',
                amount: definition.entry.amount,
              }
              : definition?.chooseCreatureTypeOnEntry === true
                ? {
                  kind: 'chooseCreatureType',
                  ...(definition.chooseCreatureTypeOptions
                    ? { options: definition.chooseCreatureTypeOptions }
                    : {}),
                }
                : definition?.sacrificeTwoUntappedLandsOnEntry === true
                  ? { kind: 'sacrificeTwoLands' }
                  : definition?.sacrificeSwampOnEntry === true
                    ? { kind: 'sacrificeSwamp' }
                    : definition?.sacrificeForestOnEntry === true
                      ? { kind: 'sacrificeForest' }
                      : definition?.sacrificeUntappedMountainOnEntry === true
                        ? { kind: 'sacrificeMountain' }
                        : definition?.entry?.kind === 'copyLandFromGraveyard'
                          ? { kind: 'copyLandFromGraveyard' }
                          : definition?.entry?.kind === 'copyLandFromBattlefield'
                            ? { kind: 'copyLandFromBattlefield' }
                            : definition?.openingHandLuckCounterEntry === true
                              ? { kind: 'gemstoneCavernsOpeningHand' }
                              : undefined
  const landActivatedAbilities = withClientDivideAmounts(withTaxedManaAbilityCosts(card, [
    ...(definition?.activatedAbilities ?? []),
    ...(activatedCardDefinition?.activatedAbilities ?? []),
  ], seats, turnState, getCardRuleDefinition, getManaPayment), seats, turnState, card)
    // Shared cost parts, described for the activation prompts.
    .map((ability) => Array.isArray(ability.costParts)
      ? { ...ability, costPartDescriptions: ability.costParts.map(describeCostPart) } : ability)
    // Several targets: the server offers them one group at a time as the ability is activated.
    .map((ability) => abilityHasTargetGroups(ability) ? { ...ability, targetGroups: true } : ability)
    ?.filter((ability) => ability.kind === 'ruleSequence'
      && (zone === 'graveyard'
        ? ability.activationZone === 'graveyard'
        : ability.activationZone !== 'graveyard')
      && (!ability.requiresSagaGrant
        || card.sagaGrantedLandAbilities?.includes(ability.requiresSagaGrant))
      && (ability.activationCondition?.type !== 'chargeCountersAtLeast'
        || (Number.isSafeInteger(card.chargeCounters) ? card.chargeCounters : 0)
          >= ability.activationCondition.minimum))
    .map((ability) => (typeof ability.label === 'string' && ability.label.trim().length > 0
      ? ability
      : { ...ability, label: describeActivatedAbilityLabel(ability, card) }))
  return {
    ...(definition || basicLandManaColor ? { landRulesSupported: true } : {}),
    ...(canPlayLandBack && definition ? { landFaceIndex: 1 } : {}),
    ...(definition?.mayhemLandPlay === true ? { mayhemLandPlay: true } : {}),
    ...(landEntryChoice ? { landEntryChoice } : {}),
    ...(landActivatedAbilities?.length ? { landActivatedAbilities } : {}),
  }
}
