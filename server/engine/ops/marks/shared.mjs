// Shared helpers for mark handlers under server/engine/ops/marks/.

import { deriveCardCharacteristics, findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { applyShelteredValleyEntryReplacement } from '../../../rules-state.mjs'
import { getCardRuleStatics, getCardActivatedAbilityDefinition, getCardLandRulesDefinitions, getCardRuleDefinition, isBattlefieldEntryProhibitedFromZone } from '../../../card-rules.mjs'
import { applyCopyExceptions, getSculptingSteelOriginalCharacteristics } from '../../../card-rules/card-copy.mjs'
import { activatedAbility, triggeredAbility } from '../../ability-builders.mjs'
import { copiableCharacteristics, faceDownCopyValues, faceDownPermanent } from '../../copy-exceptions.mjs'
import { auraHasNothingToEnchant, findAvailableBattlefieldPosition } from '../../../rules-permanents.mjs'
import { randomUUID } from 'node:crypto'
import { placePrintedEntryCounters } from '../../entry-counters.mjs'
import { isExiledWithObject } from '../../exile-and-escape-helpers.mjs'
import { getCounterAmount, getPermanentCounterTypes } from '../../../rules-state/rules-counters.mjs'
import { string } from '../../schema.mjs'

export const LAND_CARD = /\bLand\b/i
export const INSTANT_OR_SORCERY = /\b(?:Instant|Sorcery)\b/i
export const CREATURE_CARD = /\bCreature\b/i
export const turn = (ctx) => ctx.turnState.turnNumber
export const sourceId = (ctx) => ctx.stackObject.sourceCardId

export function isLinkedToSourceExile(ctx, card, targetSourceId = sourceId(ctx), explicitSourceCard = null) {
  if (typeof targetSourceId !== 'string' || card?.exiledWithCardId !== targetSourceId) return false
  if (!isExiledWithObject(card, ctx.stackObject, targetSourceId)) return false
  if (Number.isSafeInteger(card.exiledWithSourceExits)) {
    const snapshot = ctx.stackObject?.cardSnapshot
    const sourceCard = (snapshot?.id === targetSourceId && Number.isSafeInteger(snapshot.battlefieldExits))
      ? snapshot
      : (explicitSourceCard ?? findBattlefieldCard(ctx.seats, targetSourceId)?.card ?? (snapshot?.id === targetSourceId ? snapshot : null))
    if (sourceCard) {
      const expectedExits = Number.isSafeInteger(sourceCard.battlefieldExits) ? sourceCard.battlefieldExits : 0
      if (card.exiledWithSourceExits !== expectedExits) return false
    }
  }
  return true
}

export function unlinkExiledCard(card) {
  if (!card || typeof card !== 'object') return
  delete card.exiledWithCardId
  delete card.exiledWithSourceExits
  delete card.exiledWithLink
}

export function addToList(card, field, value, { ignoreCase = false } = {}) {
  card[field] ??= []
  const same = (entry) => ignoreCase
    ? entry.toLocaleLowerCase('en') === value.toLocaleLowerCase('en')
    : entry === value
  if (!card[field].some(same)) card[field].push(value)
}


// CL2 / DF1: the permanent an entering copy copies (step.card), on the
// battlefield or, for Body Double, in a graveyard.
export function enteringCopyTarget(seats, step) {
  return findBattlefieldCard(seats, step.card) ?? (step.data?.graveyards === true
    ? seats.flatMap((seat) => (seat.graveyardCards ?? []).map((card) => ({ card, seat }))).find(({ card }) => card.id === step.card)
    // A14: a card in exile (`exileWithCounter`).
    : typeof step.data?.exileWithCounter === 'string'
      ? seats.flatMap((seat) => (seat.exileCards ?? []).map((card) => ({ card, seat }))).find(({ card }) => card.id === step.card) : null)
}


// CL2 / DF1: `copy` (a resolving spell's snapshot or a permanent that just
// entered) takes the copiable values of `target` with the exceptions in `data`.
export function becomeEnteringCopy(ctx, copy, target, data, controllerSeatId, xValue) {
  const { seats, turnState } = ctx
  const faceDown = faceDownPermanent(target.card)
  const sourceCard = faceDown ? faceDownCopyValues(target.card) : target.card
  const characteristics = copiableCharacteristics(seats, turnState, target.card)
  const faceIndex = Number.isSafeInteger(sourceCard.specializeFaceIndex) ? sourceCard.specializeFaceIndex
    : sourceCard.isTransformed === true ? 1 : 0
  const face = sourceCard.card_faces?.[faceIndex]
  const copiedAbilities = faceDown ? [] : getCardActivatedAbilityDefinition(sourceCard, seats, { includeSuppressed: true })?.activatedAbilities ?? []
  const copiedRuleDefinition = faceDown ? null : getCardRuleDefinition(sourceCard)
  const ownRuleStatics = data?.keepOwnRuleStatics === true ? getCardRuleStatics(copy) : []
  const ownPower = copy.power
  const ownToughness = copy.toughness
  copy.sculptingSteelOriginalCharacteristics ??= getSculptingSteelOriginalCharacteristics(copy)
  copy.name = faceDown ? 'Face-down creature' : (face?.name ?? sourceCard.name)
  if (faceDown || sourceCard.hasNoName === true) copy.hasNoName = true
  else delete copy.hasNoName
  copy.type_line = characteristics.typeLine
  copy.mana_cost = faceDown ? undefined : (face?.mana_cost ?? sourceCard.mana_cost)
  copy.cmc = faceDown ? 0 : sourceCard.cmc
  copy.colors = structuredClone(characteristics.colors ?? [])
  copy.keywords = structuredClone(characteristics.keywords ?? [])
  copy.keywordValues = faceDown ? {} : structuredClone(sourceCard.keywordValues ?? {})
  copy.keywordCosts = faceDown ? {} : structuredClone(sourceCard.keywordCosts ?? {})
  copy.power = characteristics.power
  copy.toughness = characteristics.toughness
  copy.loyalty = faceDown ? undefined : (face?.loyalty ?? sourceCard.loyalty)
  copy.defense = faceDown ? undefined : (face?.defense ?? sourceCard.defense)
  copy.oracle_text = faceDown ? '' : (face?.oracle_text ?? sourceCard.oracle_text ?? '')
  copy.produced_mana = faceDown ? [] : structuredClone(sourceCard.produced_mana ?? [])
  copy.color_indicator = faceDown ? [] : structuredClone(sourceCard.color_indicator ?? [])
  copy.copiedActivatedAbilities = structuredClone(copiedAbilities)
  if (copiedRuleDefinition) copy.copiedCardRuleDefinition = structuredClone(copiedRuleDefinition)
  else delete copy.copiedCardRuleDefinition
  copy.copiedCardRuleStatics = faceDown ? [...ownRuleStatics] : [...new Set([...getCardRuleStatics(sourceCard), ...ownRuleStatics])]
  if (!faceDown && /\bLand\b/i.test(characteristics.typeLine)) copy.copiedCardLandRulesDefinitions = getCardLandRulesDefinitions(sourceCard)
  else delete copy.copiedCardLandRulesDefinitions
  copy.sculptingSteelCopied = true
  if (!faceDown && sourceCard.copyDefinedStats) copy.copyDefinedStats = structuredClone(sourceCard.copyDefinedStats)
  else delete copy.copyDefinedStats
  if (!faceDown && Array.isArray(sourceCard.tokens)) copy.tokens = structuredClone(sourceCard.tokens)
  else delete copy.tokens
  // CL2: the copy effect's exceptions (707.9b: "except it's an artifact in
  // addition to its other types", "except it's 7/7", "except it isn't
  // legendary"); they become part of its copiable values (707.9c).
  const effectiveExceptions = copy.isEmbalmedToken === true && data?.ifEmbalmed
    ? { ...data, ...data.ifEmbalmed }
    : data
  applyCopyExceptions(copy, effectiveExceptions)
  // P6.4C: Hulking Metamorph (keep own P/T), Flesh Duplicate (vanishing 3 if lacks vanishing), Callidus Assassin (enters tapped).
  if (data?.keepOwnPowerToughness === true) {
    copy.power = ownPower
    copy.toughness = ownToughness
  }
  if (Number.isSafeInteger(data?.vanishingIfLacks) && data.vanishingIfLacks > 0) {
    const hasVanishing = (copy.keywords ?? []).some((k) => typeof k === 'string' && k.toLocaleLowerCase('en') === 'vanishing')
      || Number.isSafeInteger(copy.keywordValues?.Vanishing)
    if (!hasVanishing) {
      copy.keywords = [...new Set([...(copy.keywords ?? []), 'Vanishing'])]
      copy.keywordValues = { ...(copy.keywordValues ?? {}), Vanishing: data.vanishingIfLacks }
    }
  }
  if (data?.entersTapped === true) {
    copy.rotation = 90
    copy.entersTapped = true
  }
  // A14: the added "Other creatures with the same name as this creature are goaded." (Mocking Doppelganger; a copiable value).
  if (data?.goadsOthersWithSameName === true || target.card.goadsOthersWithSameName === true) copy.goadsOthersWithSameName = true
  else delete copy.goadsOthersWithSameName
  // A14: "if it's a creature, it ... has changeling" (Moritte of the Frost).
  if (data?.addKeywordsIfType && new RegExp(`\\b${data.addKeywordsIfType.type}\\b`).test(copy.type_line ?? '')) {
    copy.keywords = [...new Set([...(copy.keywords ?? []), ...data.addKeywordsIfType.keywords])]
  }
  // BC1: "except its name is ..." and "except it has '...'" (imported abilities).
  if (typeof data?.name === 'string') {
    copy.copiedDefinitionName = target.card.copiedDefinitionName ?? copy.name
    copy.name = data.name
    delete copy.hasNoName
  }
  // BC1: "except it enters with ... counters on it" (rules-instructions reads the kinds as it enters).
  const extraCounters = (data?.entryCounters ?? []).flatMap((entry) =>
    entry.ifType && !new RegExp(`\\b${entry.ifType}\\b`).test(copy.type_line) || entry.ifYouControl && target.seat?.id !== controllerSeatId
      ? [] : Array.from({ length: entry.x ? Math.min(99, xValue) : 1 }, () => entry.counterType))
  if (extraCounters.length > 0) copy.entryCounterKinds = extraCounters.join(',')
  // TRK P02: "enters with additional counters on it equal to the same number and kinds of counters the copied permanent has on it".
  if (data?.copyTargetCounters === true) {
    const targetEntries = getPermanentCounterTypes(target.card)
      .map((counterType) => ({ counterType, amount: getCounterAmount(target.card, counterType) }))
      .filter((entry) => entry.amount > 0)
    if (targetEntries.length > 0) copy.entryCounterEntries = targetEntries
  }
  // TRK P02: copy exception granting a P/T CDA ("except it has 'This creature's power and toughness are each equal to ...'").
  if (data?.cdaPower !== undefined || data?.cdaToughness !== undefined) {
    copy.copiedCardRuleDefinition = structuredClone(copy.copiedCardRuleDefinition ?? {})
    const keptEffects = (copy.copiedCardRuleDefinition.continuousEffects ?? []).filter((eff) => eff?.layer !== 'powerToughnessCda')
    copy.copiedCardRuleDefinition.continuousEffects = [
      ...keptEffects,
      {
        targetSelector: 'sourcePermanent',
        layer: 'powerToughnessCda',
        operation: {
          type: 'setPowerToughnessBy',
          ...(data.cdaPower !== undefined ? { power: structuredClone(data.cdaPower) } : {}),
          ...(data.cdaToughness !== undefined ? { toughness: structuredClone(data.cdaToughness) } : {}),
        },
      },
    ]
  }
  const addedTriggers = (data?.addTriggers ?? []).flatMap((ability) => triggeredAbility(ability))
  const kept = faceDown ? [] : (target.card.copiedTriggeredAbilities ?? []).filter((trigger) => trigger.granted !== true)
  if (addedTriggers.length > 0 || kept.length > 0) copy.copiedTriggeredAbilities = structuredClone([...kept, ...addedTriggers])
  const addedActivated = (data?.addActivated ?? []).flatMap((ability) => activatedAbility(ability))
  if (addedActivated.length > 0) copy.copiedActivatedAbilities = [...copy.copiedActivatedAbilities, ...addedActivated]
  delete copy.card_faces
  delete copy.transformFront
  delete copy.specializeFaceIndex
  delete copy.isTransformed
}

export function pushWhileAttachedCopy(turnState, equipmentCardId, attachedCardId, characteristics) {
  turnState.continuousEffects ??= []
  turnState.continuousEffects.push({
    id: randomUUID(), sourceCardId: equipmentCardId, targetCardId: attachedCardId,
    duration: 'whileSourceAttachedToTarget', layer: 'copy',
    operation: { type: 'copyCharacteristics', typeLine: characteristics.typeLine,
      power: characteristics.power ?? 0, toughness: characteristics.toughness ?? 0,
      colors: [...(characteristics.colors ?? [])], keywords: [...(characteristics.keywords ?? [])],
      allCreatureTypes: characteristics.allCreatureTypes === true },
    timestamp: turnState.nextEffectTimestamp ?? 1,
  })
  turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
}


// A card from the player's library enters the battlefield under their
// control (tapped or untapped), applying entry prohibitions and Sheltered
// Valley. Shared by the library-to-battlefield mark and `digResolve` (D2).
// A2E: `controllerSeat`: it enters under that player's control instead ("put it onto the battlefield under your control" from another player's library).
export function libraryCardOntoBattlefield(ctx, seat, cardId, { tapped = false, controllerSeat = seat } = {}) {
  const { seats, turnState } = ctx
  const cardIndex = seat?.mainDeck?.findIndex((item) => item.id === cardId) ?? -1
  if (!seat || cardIndex < 0) return 'The chosen library card is no longer available.'
  const card = seat.mainDeck[cardIndex]
  if (isBattlefieldEntryProhibitedFromZone(seats, card, 'library') || auraHasNothingToEnchant(seats, turnState, card, controllerSeat.id)) return undefined
  const entryReplacement = applyShelteredValleyEntryReplacement(seats, turnState, controllerSeat.id, card)
  if (!entryReplacement.ok) return entryReplacement.error
  ctx.events.push(...entryReplacement.sacrifices.map((sacrifice) => sacrifice.event))
  seat.mainDeck.splice(cardIndex, 1)
  seat.deckCount = seat.mainDeck.length
  card.ownerSeatId ??= seat.id
  card.rotation = tapped ? 90 : 0
  card.isFlipped = false
  card.isTransformed = false
  card.enteredTurnNumber = turnState.turnNumber
  const entryTs = Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1
  card.battlefieldTimestamp = entryTs
  turnState.nextEffectTimestamp = entryTs + 1
  delete card.sagaGrantedLandAbilities
  const chapter = placePrintedEntryCounters(seats, turnState, controllerSeat, card)
  const position = findAvailableBattlefieldPosition(controllerSeat)
  card.x = position.x
  card.y = position.y
  controllerSeat.battlefieldCards ??= []
  controllerSeat.battlefieldCards.push(card)
  controllerSeat.battlefieldCount = controllerSeat.battlefieldCards.length
  ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: controllerSeat.id, ownerSeatId: card.ownerSeatId,
    name: card.name, scryfallUri: card.scryfall_uri, typeLine: card.type_line, ...chapter,
    keywords: card.keywords ?? [], keywordValues: card.keywordValues, tokens: card.tokens ?? [] })
  return undefined
}
