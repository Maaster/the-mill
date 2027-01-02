import { landHasRule, normalizeLand, normalizeTrigger } from '../engine/card-definition.mjs'
import {
  createTokensProgram,
  optionalManaPaymentProgram,
  sacrificeProgram,
  searchLibraryProgram,
} from '../engine/common-programs.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, getLandRulesDefinition, hasLostAllAbilities, isCreature } from '../rules-characteristics.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { controllerDrawInstruction, textTriggersOf } from './surfaces.mjs'

export function getArtifactMovementTriggers(card, controllerSeatId, sourceZone, events) {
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
    const matchingOptionalGreenPaymentDraw = optionalGreenPaymentDraw && cardIsLeaving && isGraveyardMovement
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
        ? [optionalManaPaymentProgram({
          seatId: 'controller',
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

export function collectLandAndEntryTriggers({
  abilities,
  card,
  definition,
  events,
  printedTriggers,
  seatId,
  seats,
  sourceZone,
  turnState,
}) {
  const landDef = normalizeLand(getLandRulesDefinition(card))
  const landAbilitiesRaw = landDef?.triggers ?? landDef?.triggeredAbilities ?? []
  if (sourceZone === 'graveyard'
    || (definition && !(landAbilitiesRaw.length > 0)
      && !textTriggersOf(card).artifactEnter)) {
    return
  }
  const landChars = sourceZone === undefined
    ? deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
    : null
  const landLostAbilities = sourceZone === undefined
    && (hasLostAllAbilities(card, seats, turnState) || landChars?.landsAbilitiesExceptManaRemoved === true)
  if (landLostAbilities) return
  const landTrigger = normalizeTrigger(landDef?.triggeredAbility)
  if (landTrigger
    && /\bLand\b/i.test(card.type_line ?? '')
    && events.some((event) =>
      event.type === landTrigger.event.type
      && event.cardId === card.id
      && (landTrigger.event.sourceZone === undefined || event.sourceZone === landTrigger.event.sourceZone)
      && (landTrigger.requires.untappedSource !== true
        || event.enteredTapped === false
        || event.enteredTapped === undefined && (card.rotation ?? 0) === 0)
      && (landTrigger.requires.tappedSource !== true || card.rotation === 90))) {
    const triggerControllerSeatId = landHasRule(landDef, 'rainbowValeEndStepTransfer')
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
  for (const landAbility of landAbilitiesRaw.map((trigger) => normalizeTrigger(trigger))) {
    const sourceIsCreature = landAbility.requires.creatureSource !== true
      || isCreature(card, landChars ?? deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState))
    if (!sourceIsCreature) continue
    // CR 603.8: "When Dark Depths has no ice counters on it..." is a state-triggered ability:
    // it triggers whenever the permanent is on the battlefield with 0 of that counter and no instance is already on the stack.
    if (sourceZone === undefined
      && landAbility.event.type === 'counter-removed'
      && landAbility.event.counterRemaining === 0
      && typeof landAbility.event.counterType === 'string') {
      if (getCounterAmount(card, landAbility.event.counterType) === 0) {
        abilities.push({
          ...landAbility,
          event: { type: 'state-check' },
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: seatId,
        })
      }
      continue
    }
    if (!events.some((event) => {
      if (event.type !== landAbility.event.type) return false
      if (landAbility.event.counterType
        && event.counterType?.toLocaleLowerCase('en')
          !== landAbility.event.counterType.toLocaleLowerCase('en')) return false
      if (landAbility.event.counterRemaining !== undefined
        && event.remaining !== landAbility.event.counterRemaining) return false
      if (landAbility.event.landEntry === true || typeof landAbility.event.landEntrySubtype === 'string') {
        const entrant = findBattlefieldCard(seats, event.cardId)?.card
          ?? (typeof event.typeLine === 'string'
            ? { type_line: event.typeLine, keywords: event.keywords ?? [] }
            : null)
        if (!entrant) return false
        const typeLine = deriveCardCharacteristics(entrant, turnState.continuousEffects ?? [], seats, turnState).typeLine
        const [cardTypes, subtypeLine = ''] = typeLine.split(/\s+[—-]\s+/, 2)
        if (!/\bLand\b/i.test(cardTypes)) return false
        if (typeof landAbility.event.landEntrySubtype === 'string'
          && !subtypeLine.split(/\s+/).some((subtype) =>
            subtype.toLocaleLowerCase('en') === landAbility.event.landEntrySubtype.toLocaleLowerCase('en'))) return false
      }
      if (landAbility.event.seatId === 'controller') {
        return event.seatId === seatId
          && (event.type === 'crime-committed'
            || landAbility.includeSourceCard === true || event.cardId !== card.id)
      }
      if (landAbility.event.sourceCardId === 'sourceCard') return event.sourceCardId === card.id
      if (landAbility.event.spellController === 'controller') {
        return event.seatId === seatId
          && (landAbility.event.spellColorless !== true || event.spellIsColorless === true)
          && (landAbility.event.spellManaValueAtLeast === undefined
            || Number.isSafeInteger(event.manaValue) && event.manaValue >= landAbility.event.spellManaValueAtLeast)
          && (landAbility.event.spellType !== 'instant-or-sorcery'
            ? landAbility.event.spellType !== 'planeswalker' || /\bPlaneswalker\b/i.test(event.spellType ?? '')
            : /\b(?:Instant|Sorcery)\b/i.test(event.spellType ?? ''))
      }
      if (landAbility.requires.combatDamageToController === true) {
        return event.combatDamage === true
          && event.targetSeatId === seatId
          && typeof event.targetCardId !== 'string'
          && (landAbility.requires.creatureDamageSource !== true || event.sourceIsCreature === true)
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
        ...(instruction.targetCardId === 'sourceCard' ? { targetCardId: card.id } : {}),
        ...(instruction.sourceCardId === 'sourceCard' ? { sourceCardId: card.id } : {}),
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
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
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
    Object.fromEntries(Object.entries(instruction).sort(([left], [right]) => left.localeCompare(right)))))
  const equivalentPrintedTrigger = genericTriggerInstructions
    && printedTriggers.some((ability) => ability.event?.type === 'permanent-entered'
      && instructionSignature(ability.effect) === instructionSignature(genericTriggerInstructions))
  if (equivalentPrintedTrigger) {
    const ability = printedTriggers.find((trigger) => trigger.event?.type === 'permanent-entered'
      && instructionSignature(trigger.effect) === instructionSignature(genericTriggerInstructions))
    if (ability && !ability.label) ability.label = `${card.name} enters`
  }
  const hasPrintedEquivalentPermanentTrigger = Boolean(equivalentPrintedTrigger)
  const compiledPermanentTrigger = hasPrintedEquivalentPermanentTrigger ? null : genericPermanentTrigger
  if (compiledPermanentTrigger) {
    abilities.push({
      eventType: 'permanent-entered',
      filterCardId: card.id,
      sourceCardId: card.id,
      sourceCardSnapshot: card,
      controllerSeatId: seatId,
      label: `${card.name} enters`,
      instructions: compiledPermanentTrigger.instructions,
      ...(compiledPermanentTrigger.targetKind ? { targetKind: compiledPermanentTrigger.targetKind } : {}),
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
