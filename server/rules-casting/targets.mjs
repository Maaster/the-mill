import { cardHasRule } from '../card-rules.mjs'
import {
  declaredTargetsOf,
  optionalPairedTarget,
  pairedSlotRequired,
  pairedTargetDeclarations,
  spellTargetsOffered,
  targetsHaveDistinctControllers,
  targetsShareController,
  targetsTotalManaValue,
} from '../rules-stack/declared-targets.mjs'
import { bestowedSpellCard } from '../engine/spell-cast-helpers.mjs'
import { namesNoTarget, nextSpellTargetGroup, offerDeclaredTargets, offersSpellOrPermanent, singleTargetGroup } from '../engine/target-group-choice.mjs'
import { countedTargetLimit, resolveDivideAmount } from '../engine/quantities.mjs'
import { chooseTargetGroups, targetGroupDeclarations, targetsHaveDifferentManaValues, targetsHaveDifferentNames } from '../engine/target-groups.mjs'
import { hasSplitSecondOnStack } from '../engine/domains/casting-and-spells.mjs'
import { flagbearerTargetingError } from '../engine/domains/combat-runtime.mjs'
import { hasNowhereToRunEffect, hasPerSeatShroudBypass } from '../engine/domains/combat-statics.mjs'
import { validateRepeatableCostCounts } from '../engine/domains/mana-rules.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { entwinesModeTargets } from '../engine/keyword-action-costs.mjs'
import { targetsTotalPower } from '../engine/player-and-venture-rules.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceCondition,
  findBattlefieldCard,
  getCreatureTypes,
  hasCreatureSubtype,
  hasEveryCreatureType,
  hasKeyword,
  hasLostAllAbilities,
  isCreature,
  isProtectedFromCard,
} from '../rules-characteristics.mjs'
import {
  isDestroyCreatureInstruction,
  isDestroyPermanentInstruction,
  isExileCreatureInstruction,
  isExilePermanentInstruction,
} from '../../shared/program-inspect.ts'
import {
  canIgnoreOpponentHexproofForTargeting,
  dividedShares,
  isHexproofFromSource,
  isLegalTarget,
  sourceWithAnnouncedX,
} from '../rules-targeting.mjs'
import { targetCostPaid, wardCostUnknown } from './additional-cost-parts.mjs'

function illegalPermanentTargetError(target, characteristics, actorSeatId, sourceCard, seats, turnState, noun = 'permanent') {
  if (hasKeyword(characteristics, 'Shroud') && !hasPerSeatShroudBypass(turnState, target.card, actorSeatId)) {
    return `You can't target a ${noun} with shroud.`
  }
  const targetIsCreature = isCreature(target.card, characteristics)
  const ignoreHexproof = canIgnoreOpponentHexproofForTargeting(turnState, actorSeatId, target.seat.id, targetIsCreature)
    || hasNowhereToRunEffect(seats, turnState, target.seat.id, targetIsCreature, cardHasRule, hasLostAllAbilities)
  if (target.seat.id !== actorSeatId && hasKeyword(characteristics, 'Hexproof') && !ignoreHexproof) {
    return `You can't target an opponent's ${noun} with hexproof.`
  }
  const sourceChars = deriveCardCharacteristics(sourceCard, turnState.continuousEffects ?? [], seats, turnState)
  if (isProtectedFromCard(characteristics, sourceCard, sourceChars, {
    seats,
    turnState,
    sourceSeatId: actorSeatId,
    targetSeatId: target.seat.id,
    sourceKind: 'spell',
  })) {
    return `You can't target a ${noun} with protection from that card.`
  }
  if (target.seat.id !== actorSeatId && !ignoreHexproof
    && isHexproofFromSource(target.card, sourceCard, sourceChars, characteristics, {
      seats,
      turnState,
      sourceSeatId: actorSeatId,
      sourceKind: 'spell',
    })) {
    return `You can't target an opponent's ${noun} with hexproof from that source.`
  }
  return "You can't target that permanent."
}

export function resolvePrimarySpellTargets(ctx) {
  const { actorSeatId, awakenTarget, awakened, bestowing, card, cardId, castSpell, castTimeCreatureType,
    choices, definition, giftPromised, mutating, overloaded, seats, sourceZone, triggerDefinitions,
    turnState, vengeanceSpellFace } = ctx
  let { targets } = ctx
  const targetKind = (choices.morph === true || choices.disguise === true)
    ? undefined
    : awakened && !awakenTarget
    ? 'land'
    : bestowing
      ? 'creature'
    : mutating
      ? 'creature'
    : overloaded
    ? undefined
    : sourceZone === 'aftermath' && !vengeanceSpellFace && definition?.target.aftermathKind !== undefined
      ? definition.target.aftermathKind ?? undefined
      : definition?.target.kind
  const activeInstructions = sourceZone === 'aftermath' && !vengeanceSpellFace
    ? definition?.effects.aftermath
    : overloaded ? definition.effects.overload
      : ((choices.kicker === true || (Array.isArray(choices.costs?.optional) && choices.costs.optional.includes('kicker')))
        && definition?.traits?.kickedAnyTarget === true && Array.isArray(definition?.effects?.kicker)
        ? definition.effects.kicker
        : definition?.effect)
  if (hasSplitSecondOnStack(seats, turnState)) {
    return { ok: false, error: 'A spell cannot be cast while a spell with split second is on the stack.' }
  }
  let targetCardId = targets.targetCardId
  let targetSeatId = targets.targetSeatId
  const chosenModeTemplates = Array.isArray(definition?.modes) && Array.isArray(choices.modeIndexes)
    ? choices.modeIndexes.flatMap((index) => definition.modes[index]?.instructions ?? [])
    : []
  // XR1: X is announced before targets are chosen. RV46: cast bestowed, it is an Aura spell (702.103b).
  const spellSource = bestowing ? bestowedSpellCard({ ...card, bestowPaid: true }) : card
  const targetingCard = sourceWithAnnouncedX(spellSource, choices.xValue)
  const usesPawprintModeTargets = (Number.isSafeInteger(definition?.pawprintBudget) || Number.isSafeInteger(definition?.traits?.pawprintBudget))
    && Array.isArray(definition?.modes) && Array.isArray(choices.modeIndexes)
    && (choices.modeTargets !== undefined || choices.modeIndexes.filter((idx) => (definition.modes[idx]?.instructions ?? [])
      .some((instruction) => instruction?.type === 'effectProgram' && (instruction.targets ?? []).length > 0)).length > 1)
  // B27: an entwined spell whose modes each have a target names them for each mode (`choices.modeTargets`).
  const declaredTargets = targetKind === undefined && !definition?.modeCount && !entwinesModeTargets(definition, choices) && !usesPawprintModeTargets
    // TF1B: a fused split spell also declares its second half's targets (702.102d).
    ? [...(activeInstructions ?? []), ...chosenModeTemplates, ...(choices.fuse === true ? definition?.effects?.fuse ?? [] : [])]
      .filter((instruction) => instruction?.type === 'effectProgram')
      .flatMap((instruction) => instruction.targets ?? [])
    : []
  const spellTargetContext = {
    kind: 'spell',
    sourceZone,
    controllerSeatId: actorSeatId,
    sourceCardId: card.id,
    cardSnapshot: {
      ...card,
      ...(Number.isSafeInteger(choices.xValue) ? { spellXValue: choices.xValue } : {}),
      ...(Number.isSafeInteger(choices.multikickerCount) ? { multikickerCount: choices.multikickerCount } : {}),
    },
    ...(Number.isSafeInteger(choices.xValue) ? { xValue: choices.xValue } : {}),
    ...(Array.isArray(choices.costs?.optional) ? { paidOptionalCosts: [...choices.costs.optional] } : {}),
  }
  const asksSpellOrPermanent = declaredTargets.length === 1 && declaredTargets[0].maxTargets === undefined
    && offersSpellOrPermanent([declaredTargets, ...(definition?.modes ?? []).map((mode) => declaredTargetsOf(mode.instructions))])
  if (targetKind === undefined && declaredTargets.length > 0 && (choices.askTargetGroups === true || targets.targetGroups !== undefined)
    && !asksSpellOrPermanent && namesNoTarget(targets) && spellTargetsOffered(definition) && !targetGroupDeclarations(declaredTargets)) {
    const offered = offerDeclaredTargets(seats, turnState, declaredTargets, targets.targetGroups ?? [],
      (target) => isLegalTarget(seats, turnState, target, actorSeatId, targetingCard), { xValue: choices.xValue,
        costPaid: targetCostPaid(definition, choices),
        countLimit: (declaration) => countedTargetLimit(seats, turnState, spellTargetContext, {}, declaration),
        ...(declaredTargets.length === 1 && declaredTargets[0].divideAmount !== undefined
          ? { divideAmount: resolveDivideAmount(seats, turnState, spellTargetContext, {}, declaredTargets[0]) } : {}) })
    if (!offered.targets) return { ok: false, error: offered.error ?? 'Choose the targets of this spell.', ...(offered.choice ? { targetGroupChoice: offered.choice } : {}) }
    const { targetGroups: _offered, ...rest } = targets
    targets = { ...rest, ...offered.targets }
    targetCardId = targets.targetCardId
    targetSeatId = targets.targetSeatId
  }
  const countedWithSecondSeat = declaredTargets.length === 2
    && Number.isSafeInteger(declaredTargets[0].maxTargets)
    && declaredTargets[0].divideAmount !== undefined
    && declaredTargets[0].stackObjectId === undefined
    && declaredTargets[0].targetGroup !== true
    && declaredTargets[1].seatId === 'secondTargetSeat'
    && declaredTargets[1].cardId === undefined
  const countedWithSecondCards = declaredTargets.length === 2
    && Number.isSafeInteger(declaredTargets[0].maxTargets)
    && declaredTargets[0].divideAmount !== undefined
    && declaredTargets[0].stackObjectId === undefined
    && declaredTargets[0].targetGroup !== true
    && declaredTargets[1].cardId === 'secondTargetCard'
    && Number.isSafeInteger(declaredTargets[1].maxTargets)
  const countedTarget = (declaredTargets.length === 1 || countedWithSecondSeat || countedWithSecondCards) && Number.isSafeInteger(declaredTargets[0].maxTargets)
    && declaredTargets[0].stackObjectId === undefined && declaredTargets[0].targetGroup !== true ? declaredTargets[0] : null
  const countedSecondSeatDecl = countedWithSecondSeat ? declaredTargets[1] : null
  let countedSecondSeatTarget = null
  const countedSecondCardsDecl = countedWithSecondCards ? declaredTargets[1] : null
  let countedSecondCardTargets = []
  const groupDeclarations = targetKind === undefined && !countedTarget ? targetGroupDeclarations(declaredTargets) : null
  let targetGroupList = null
  if (!groupDeclarations && declaredTargets.length === 1 && declaredTargets[0].maxTargets === undefined
    && targetCardId === undefined && targetSeatId === undefined && targets.stackObjectId === undefined
    && (targets.targetGroups !== undefined || choices.askTargetGroups === true)
    && offersSpellOrPermanent([declaredTargets, ...(definition?.modes ?? []).map((mode) => declaredTargetsOf(mode.instructions))])) {
    const asked = singleTargetGroup(seats, turnState, declaredTargets[0], targets.targetGroups ?? [],
      (target) => isLegalTarget(seats, turnState, target, actorSeatId, targetingCard))
    if (!asked.target) return { ok: false, error: asked.error ?? 'Choose the target of this spell.', ...(asked.choice ? { targetGroupChoice: asked.choice } : {}) }
    const { targetGroups: _groups, ...rest } = targets
    const { cardId: askedCard, seatId: askedSeat, stackObjectId: askedStack } = asked.target
    return castSpell(seats, turnState, actorSeatId, cardId, definition, { ...rest, ...(askedCard !== undefined ? { targetCardId: askedCard } : {}),
      ...(askedSeat !== undefined ? { targetSeatId: askedSeat } : {}), ...(askedStack !== undefined ? { stackObjectId: askedStack } : {}) },
    triggerDefinitions, { ...choices, askTargetGroups: undefined })
  }
  if (targets.targetGroups !== undefined && !groupDeclarations) return { ok: false, error: 'This spell does not use target groups.' }
  const pairedTargets = groupDeclarations ? null : pairedTargetDeclarations(declaredTargets)
  let pairedTargetList = null
  const countedTargetIds = countedTarget && Array.isArray(targets.targetCardIds) ? targets.targetCardIds : []
  const countedTargetSeatIds = countedTarget?.seatId === 'targetSeat' && Array.isArray(targets.targetSeatIds)
    ? targets.targetSeatIds : []
  if ((targets.targetCardIds !== undefined || targets.targetSeatIds !== undefined) && !countedTarget) {
    return { ok: false, error: 'This spell does not use multiple targets.' }
  }
  const countedTargetList = [...countedTargetIds.map((id) => ({ cardId: id })),
    ...countedTargetSeatIds.map((seatId) => ({ seatId }))]
  if (castTimeCreatureType) {
    for (const tid of countedTargetIds) {
      const found = findBattlefieldCard(seats, tid)
      if (!found) return { ok: false, error: 'All targets must be creatures of the chosen creature type.' }
      const ch = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
      if (!isCreature(found.card, ch) || !hasCreatureSubtype(found.card, castTimeCreatureType, ch)) {
        return { ok: false, error: `All targets must be ${castTimeCreatureType} creatures.` }
      }
    }
  }
  const resolvedDivideAmount = countedTarget?.divideAmount !== undefined
    ? resolveDivideAmount(seats, turnState, spellTargetContext, {}, countedTarget)
    : undefined
  const division = resolvedDivideAmount !== undefined
    ? (resolvedDivideAmount === 0
      ? (countedTargetList.length === 0 && (targets.divisions === undefined || (Array.isArray(targets.divisions) && targets.divisions.length === 0)) ? [] : null)
      : dividedShares(resolvedDivideAmount, countedTargetList.length, targets.divisions))
    : targets.divisions === undefined ? [] : null
  if (division === null) {
    return { ok: false, error: `Divide ${resolvedDivideAmount ?? 'nothing'} among the targets, at least 1 each.` }
  }
  let declaredStackTarget = null
  let pendingOpponentSpellTarget = null
  if (targetKind === 'spell') {
    const target = (turnState.stack ?? []).find((item) =>
      item.id === targets.stackObjectId && item.kind === 'spell')
    if (!target || targetCardId !== undefined || targetSeatId !== undefined) {
      return { ok: false, error: 'Choose a spell on the stack as the target.' }
    }
  } else if (targetKind === 'creatureOrPlayer') {
    const hasCardTarget = typeof targetCardId === 'string'
    const hasSeatTarget = Number.isSafeInteger(targetSeatId)
    if (hasCardTarget === hasSeatTarget || targets.stackObjectId !== undefined) {
      return { ok: false, error: 'Choose exactly one creature or player as the target.' }
    }
    if (hasCardTarget) {
      const target = findBattlefieldCard(seats, targetCardId)
      const characteristics = target
        ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
        : null
      if (!target || !isCreature(target.card, characteristics)) {
        return { ok: false, error: 'The target must be a creature on the battlefield.' }
      }
      const nowhereBypass = hasNowhereToRunEffect(seats, turnState, target.seat.id, true, cardHasRule, hasLostAllAbilities)
      if (hasKeyword(characteristics, 'Ward') && !nowhereBypass && wardCostUnknown(target.card)) {
        return { ok: false, error: `${target.card.name} needs a structured Ward value.` }
      }
      if (!isLegalTarget(seats, turnState, { cardId: targetCardId, requireCreature: true }, actorSeatId, card, 'spell')) {
        return { ok: false, error: illegalPermanentTargetError(target, characteristics, actorSeatId, card, seats, turnState, 'creature') }
      }
      const flagErr = flagbearerTargetingError(
        seats, turnState, actorSeatId, [target.card.id],
        (fbId) => isLegalTarget(seats, turnState, { cardId: fbId, requireCreature: true }, actorSeatId, card),
      )
      if (flagErr) return { ok: false, error: flagErr }
    } else if (!seats.some((item) => item.id === targetSeatId && item.resumeToken && !item.isEliminated)) {
      return { ok: false, error: 'The target player is not in the game.' }
    } else if (!isLegalTarget(seats, turnState, { seatId: targetSeatId }, actorSeatId, card, 'spell')) {
      return { ok: false, error: "You can't target that player." }
    } else {
      const flagErr = flagbearerTargetingError(
        seats, turnState, actorSeatId, [],
        (fbId) => isLegalTarget(seats, turnState, { cardId: fbId, requireCreature: true }, actorSeatId, card),
      )
      if (flagErr) return { ok: false, error: flagErr }
    }
  } else if (targetKind === 'creature') {
    if (typeof targetCardId !== 'string' || targetSeatId !== undefined || targets.stackObjectId !== undefined) {
      return { ok: false, error: 'Choose a creature as the target.' }
    }
    const target = findBattlefieldCard(seats, targetCardId)
    const characteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!target || !isCreature(target.card, characteristics)) {
      return { ok: false, error: 'The target must be a creature on the battlefield.' }
    }
    const creatureTargetInstruction = activeInstructions.find((instruction) =>
      isDestroyCreatureInstruction(instruction) || isExileCreatureInstruction(instruction))
    const creatureTargetFilter = creatureTargetInstruction?.targetFilter
    if (creatureTargetFilter === 'tapped' && (target.card.rotation ?? 0) === 0) {
      return { ok: false, error: 'The target must be a tapped creature.' }
    }
    if (creatureTargetFilter === 'nonblack' && characteristics.colors.includes('B')) {
      return { ok: false, error: 'The target must be a nonblack creature.' }
    }
    if (creatureTargetFilter === 'attacking'
      && !(turnState.attackers ?? []).some((attacker) => attacker.cardId === target.card.id)) {
      return { ok: false, error: 'The target must be an attacking creature.' }
    }
    const creatureTargetPower = creatureTargetInstruction?.targetPower
    if (creatureTargetFilter === 'powerAtLeast'
      && (!Number.isSafeInteger(characteristics.power)
        || characteristics.power < creatureTargetPower)) {
      return { ok: false, error: `The target must have power ${creatureTargetPower} or greater.` }
    }
    if (creatureTargetFilter === 'powerAtMost'
      && (!Number.isSafeInteger(characteristics.power)
        || characteristics.power > creatureTargetPower)) {
      return { ok: false, error: `The target must have power ${creatureTargetPower} or less.` }
    }
    if (mutating && (target.seat.id !== actorSeatId
      || Number.isSafeInteger(target.card.ownerSeatId) && target.card.ownerSeatId !== actorSeatId
      || /\bHuman\b/i.test(characteristics.typeLine))) {
      return { ok: false, error: 'Mutate must target a non-Human creature you control.' }
    }
    if (definition.target.controller === 'opponent' && target.seat.id === actorSeatId) {
      return { ok: false, error: 'This spell must target a creature controlled by an opponent.' }
    }
    if (definition.target.controller === 'controller' && target.seat.id !== actorSeatId) {
      return { ok: false, error: 'This spell must target a creature you control.' }
    }
    const nowhereBypass = hasNowhereToRunEffect(seats, turnState, target.seat.id, true, cardHasRule, hasLostAllAbilities)
    if (hasKeyword(characteristics, 'Ward') && !nowhereBypass && wardCostUnknown(target.card)) {
      return { ok: false, error: `${target.card.name} needs a structured Ward value.` }
    }
    if ((definition.permanent?.aura === true || bestowing)
      && ((characteristics.cantBeEnchantedByOtherAuras === true
        && !(characteristics.cantBeEnchantedByOtherAurasSourceIds ?? []).includes(card.id))
        || characteristics.cantBeEnchantedKeepExisting === true)) {
      return { ok: false, error: "That creature can't be enchanted." }
    }
    if (definition.traits?.auraCastTargetFilter !== undefined) {
      const auraCtx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: actorSeatId, sourceCardId: cardId } }
      if (!matchesObject(auraCtx, target.card, target.seat, definition.traits.auraCastTargetFilter)) {
        return { ok: false, error: "That creature cannot be chosen as this Aura spell's target as you cast it." }
      }
    }
    if (!isLegalTarget(seats, turnState, { cardId: targetCardId, requireCreature: true }, actorSeatId, spellSource, 'spell')) {
      return { ok: false, error: illegalPermanentTargetError(target, characteristics, actorSeatId, spellSource, seats, turnState, 'creature') }
    }
    const creatureFlagErr = flagbearerTargetingError(
      seats, turnState, actorSeatId, [target.card.id],
      (fbId) => isLegalTarget(seats, turnState, { cardId: fbId, requireCreature: true }, actorSeatId, spellSource),
    )
    if (creatureFlagErr) return { ok: false, error: creatureFlagErr }
  } else if (targetKind === 'land') {
    if (typeof targetCardId !== 'string' || targetSeatId !== undefined || targets.stackObjectId !== undefined) {
      return { ok: false, error: 'Choose a land as the target.' }
    }
    const target = findBattlefieldCard(seats, targetCardId)
    const characteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!target || !/\bLand\b/i.test(characteristics.typeLine)) {
      return { ok: false, error: 'The target must be a land on the battlefield.' }
    }
    const nowhereBypass = isCreature(target.card, characteristics)
      && hasNowhereToRunEffect(seats, turnState, target.seat.id, true, cardHasRule, hasLostAllAbilities)
    if (hasKeyword(characteristics, 'Ward') && !nowhereBypass && wardCostUnknown(target.card)) {
      return { ok: false, error: `${target.card.name} needs a structured Ward value.` }
    }
    if (definition.permanent?.aura === true
      && ((characteristics.cantBeEnchantedByOtherAuras === true
        && !(characteristics.cantBeEnchantedByOtherAurasSourceIds ?? []).includes(card.id))
        || characteristics.cantBeEnchantedKeepExisting === true)) {
      return { ok: false, error: "That land can't be enchanted." }
    }
    if (!isLegalTarget(seats, turnState, { cardId: targetCardId, requireLand: true }, actorSeatId, card, 'spell')) {
      return { ok: false, error: illegalPermanentTargetError(target, characteristics, actorSeatId, card, seats, turnState, 'land') }
    }
  } else if (targetKind === 'permanent' || targetKind === 'nonlandPermanent') {
    if (typeof targetCardId !== 'string' || targetSeatId !== undefined || targets.stackObjectId !== undefined) {
      return { ok: false, error: 'Choose a permanent as the target.' }
    }
    const target = findBattlefieldCard(seats, targetCardId)
    const characteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const isPermanent = characteristics
      && /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(characteristics.typeLine)
    const permanentTargetFilter = activeInstructions.find((instruction) =>
      isDestroyPermanentInstruction(instruction) || isExilePermanentInstruction(instruction))?.targetFilter
      ?? (definition.permanent?.aura === true ? definition.target.permanentFilter : undefined)
    const matchesPermanentTargetFilter = permanentTargetFilter === undefined
      || (permanentTargetFilter === 'artifact' && /\bArtifact\b/i.test(characteristics?.typeLine ?? ''))
      || (permanentTargetFilter === 'artifactOrCreature' && (/\bArtifact\b/i.test(characteristics?.typeLine ?? '')
        || Boolean(target && isCreature(target.card, characteristics))))
      || (permanentTargetFilter === 'enchantment' && /\bEnchantment\b/i.test(characteristics?.typeLine ?? ''))
      || (permanentTargetFilter === 'artifactOrEnchantment'
        && /\b(?:Artifact|Enchantment)\b/i.test(characteristics?.typeLine ?? ''))
      || (permanentTargetFilter === 'land' && /\bLand\b/i.test(characteristics?.typeLine ?? ''))
      || (permanentTargetFilter === 'creatureOrPlaneswalker'
        && /\b(?:Creature|Planeswalker)\b/i.test(characteristics?.typeLine ?? ''))
      || (permanentTargetFilter === 'creatureOrEnchantment'
        && /\b(?:Creature|Enchantment)\b/i.test(characteristics?.typeLine ?? ''))
      || (permanentTargetFilter === 'artifactOrLand'
        && /\b(?:Artifact|Land)\b/i.test(characteristics?.typeLine ?? ''))
      || (permanentTargetFilter === 'nonlandPermanent'
        && /\b(?:Artifact|Battle|Creature|Enchantment|Planeswalker)\b/i.test(characteristics?.typeLine ?? '')
        && !/\bLand\b/i.test(characteristics?.typeLine ?? ''))
    const enchants = definition.permanent?.aura === true ? definition.target.permanentWhere : undefined
    if (!target || !isPermanent
      || enchants && !evaluateSourceCondition({ objects: { card: target.card.id }, match: enchants }, seats, turnState, actorSeatId, cardId)
      || (targetKind === 'nonlandPermanent' && /\bLand\b/i.test(characteristics.typeLine))
      || !matchesPermanentTargetFilter) {
      return {
        ok: false,
        error: permanentTargetFilter
          ? 'The target must match the permanent type required by this spell.'
          : targetKind === 'nonlandPermanent'
          ? 'The target must be a nonland permanent on the battlefield.'
          : 'The target must be a permanent on the battlefield.',
      }
    }
    if (definition.permanent?.aura === true
      && ((characteristics.cantBeEnchantedByOtherAuras === true
        && !(characteristics.cantBeEnchantedByOtherAurasSourceIds ?? []).includes(card.id))
        || characteristics.cantBeEnchantedKeepExisting === true)) {
      return { ok: false, error: "That permanent can't be enchanted." }
    }
    if (definition.traits?.auraCastTargetFilter !== undefined) {
      const auraCtx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: actorSeatId, sourceCardId: cardId } }
      if (!matchesObject(auraCtx, target.card, target.seat, definition.traits.auraCastTargetFilter)) {
        return { ok: false, error: "That permanent cannot be chosen as this Aura spell's target as you cast it." }
      }
    }
    const nowhereBypass = isCreature(target.card, characteristics)
      && hasNowhereToRunEffect(seats, turnState, target.seat.id, true, cardHasRule, hasLostAllAbilities)
    if (hasKeyword(characteristics, 'Ward') && !nowhereBypass && wardCostUnknown(target.card)) {
      return { ok: false, error: `${target.card.name} needs a structured Ward value.` }
    }
    if (!isLegalTarget(seats, turnState, {
      cardId: targetCardId,
      requirePermanent: true,
      ...(targetKind === 'nonlandPermanent' ? { requireNonlandPermanent: true } : {}),
    }, actorSeatId, card, 'spell')) {
      return { ok: false, error: illegalPermanentTargetError(target, characteristics, actorSeatId, card, seats, turnState, 'permanent') }
    }
  } else if (targetKind === 'player') {
    if (!Number.isSafeInteger(targetSeatId) || targetCardId !== undefined || targets.stackObjectId !== undefined) {
      return { ok: false, error: 'Choose a player as the target.' }
    }
    if (!seats.some((item) => item.id === targetSeatId && item.resumeToken && !item.isEliminated)) {
      return { ok: false, error: 'The target player is not in the game.' }
    }
    if (definition.target.controller === 'opponent' && targetSeatId === actorSeatId) {
      return { ok: false, error: 'The target must be an opponent.' }
    }
    if (!isLegalTarget(seats, turnState, {
      seatId: targetSeatId,
      ...(definition.target.controller === 'opponent' ? { requireOpponent: true } : {}),
    }, actorSeatId, card, 'spell')) {
      return { ok: false, error: "You can't target that player." }
    }
  } else if (targetKind === 'graveyardCard') {
    if (typeof targetCardId !== 'string' || targetSeatId !== undefined || targets.stackObjectId !== undefined) {
      return { ok: false, error: 'Choose a card in a graveyard as the target.' }
    }
    const gyTarget = {
      cardId: targetCardId,
      zone: 'graveyard',
      ...(definition.target?.permanentWhere ? { where: definition.target.permanentWhere } : {}),
    }
    if (!isLegalTarget(seats, turnState, gyTarget, actorSeatId, card)) {
      return { ok: false, error: 'That is not a legal graveyard card target for this Aura.' }
    }
  } else if (targetKind !== undefined) {
    return { ok: false, error: 'This spell has an unsupported target type.' }
  } else if (countedTarget) {
    const { cardId: _slot, seatId: _seatSlot, divideAmount: _amount, xTargets, onePerController, sameController, maxTotalManaValue,
      maxTotalPower, kickedTargets, kickedMinTargets, maxTargetsCount, exactTargetsCount, differentNames: _dn, differentManaValues: _dmv, requireManaValueAtMostX, ...requirements } = countedTarget
    delete requirements.minTargets
    delete requirements.maxTargets
    const announcedX = Number.isSafeInteger(choices.xValue) && choices.xValue >= 0 ? choices.xValue : 0
    if (requireManaValueAtMostX === true) requirements.requireManaValueAtMost = announcedX
    const repeatableTargetCheck = definition.traits?.targetCountFromRepeatableCosts === true
      ? validateRepeatableCostCounts(definition.traits?.additionalRepeatableCosts, choices.repeatableCostCounts)
      : null
    if (repeatableTargetCheck && !repeatableTargetCheck.ok) return repeatableTargetCheck
    const repeatableExactTargets = repeatableTargetCheck ? 1 + repeatableTargetCheck.totalTimes : null
    const kicked = Number.isSafeInteger(kickedTargets) && targetCostPaid(definition, choices)
    const baseMinTargets = repeatableExactTargets !== null ? repeatableExactTargets
      : kicked ? kickedMinTargets ?? kickedTargets : xTargets === 'exactly' ? announcedX : countedTarget.minTargets
    const minTargets = resolvedDivideAmount === 0 ? 0
      : resolvedDivideAmount !== undefined && countedTarget.divideAmongUpTo !== true ? Math.max(1, baseMinTargets) : baseMinTargets
    const maxTargets = repeatableExactTargets !== null ? repeatableExactTargets
      : Math.min(kicked ? kickedTargets : xTargets ? Math.min(countedTarget.maxTargets, announcedX) : countedTarget.maxTargets,
      resolvedDivideAmount !== undefined ? resolvedDivideAmount : Number.POSITIVE_INFINITY,
      maxTargetsCount === undefined ? Number.POSITIVE_INFINITY : countedTargetLimit(seats, turnState, spellTargetContext, {}, countedTarget))
    if (exactTargetsCount === true && maxTargetsCount !== undefined && countedTargetList.length !== maxTargets) {
      return { ok: false, error: `This spell needs ${maxTargets} targets.` }
    }
    if (xTargets === 'exactly' && announcedX < countedTarget.minTargets) {
      return { ok: false, error: `X must be at least ${countedTarget.minTargets} for this spell.` }
    }
    if (xTargets === 'exactly' && announcedX > countedTarget.maxTargets) {
      return { ok: false, error: `X can be at most ${countedTarget.maxTargets} for this spell.` }
    }
    if (targets.stackObjectId !== undefined || targetCardId !== undefined || targetSeatId !== undefined
      || (targets.targetCardIds !== undefined && !Array.isArray(targets.targetCardIds))
      || (targets.targetSeatIds !== undefined && (!Array.isArray(targets.targetSeatIds) || countedTarget.seatId !== 'targetSeat'))
      || !countedTargetIds.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 64)
      || !countedTargetSeatIds.every(Number.isSafeInteger)
      || new Set(countedTargetIds).size !== countedTargetIds.length
      || new Set(countedTargetSeatIds).size !== countedTargetSeatIds.length) {
      return { ok: false, error: 'Choose different objects as this spell\'s targets.' }
    }
    if (countedTargetList.length < minTargets || countedTargetList.length > maxTargets) {
      return { ok: false, error: `This spell needs ${minTargets === maxTargets ? minTargets
        : `${minTargets} to ${maxTargets}`} targets.` }
    }
    if (!countedTargetList.every((chosen) => isLegalTarget(seats, turnState, { ...requirements, ...chosen }, actorSeatId, targetingCard))) {
      return { ok: false, error: 'That is not a legal target for this spell.' }
    }
    if (countedSecondSeatDecl) {
      const secondSeatId = targets.secondTargetSeatId
      if (!Number.isSafeInteger(secondSeatId)) {
        return { ok: false, error: 'Choose a target opponent for this spell.' }
      }
      const { seatId: _sSlot, ...secondReqs } = countedSecondSeatDecl
      countedSecondSeatTarget = { ...secondReqs, seatId: secondSeatId }
      if (!isLegalTarget(seats, turnState, countedSecondSeatTarget, actorSeatId, targetingCard)) {
        return { ok: false, error: 'That is not a legal target for this spell.' }
      }
    }
    if (countedSecondCardsDecl) {
      const secondIds = Array.isArray(targets.secondTargetCardIds) ? targets.secondTargetCardIds : []
      const min2 = countedSecondCardsDecl.minTargets ?? 0
      const max2 = countedSecondCardsDecl.maxTargets
      if (secondIds.length < min2 || secondIds.length > max2
        || new Set(secondIds).size !== secondIds.length
        || !secondIds.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 64)) {
        return { ok: false, error: `Choose ${min2 === max2 ? min2 : `${min2} to ${max2}`} distinct targets for the second target group.` }
      }
      const { cardId: _cSlot, minTargets: _min2, maxTargets: _max2, ...secondReqs } = countedSecondCardsDecl
      countedSecondCardTargets = secondIds.map((cid) => ({ ...secondReqs, cardId: cid }))
      if (!countedSecondCardTargets.every((t) => isLegalTarget(seats, turnState, t, actorSeatId, targetingCard))) {
        return { ok: false, error: 'That is not a legal target for this spell.' }
      }
    }
    if ((onePerController === true || onePerController === 'each') && !targetsHaveDistinctControllers(seats, countedTargetIds)) {
      return { ok: false, error: 'Choose no more than one target per player.' }
    }
    if (onePerController === 'each') {
      const eligibleOpponents = seats.filter((s) => s.id !== actorSeatId && !s.isEliminated
        && (s.battlefieldCards ?? []).some((perm) =>
          isLegalTarget(seats, turnState, { ...requirements, cardId: perm.id }, actorSeatId, targetingCard)))
      const chosenControllers = new Set(countedTargetIds.map((id) => findBattlefieldCard(seats, id)?.seat.id).filter(Number.isSafeInteger))
      if (eligibleOpponents.some((opp) => !chosenControllers.has(opp.id))) {
        return { ok: false, error: 'Choose one target for each opponent who controls a legal target.' }
      }
    }
    if (sameController === true && !targetsShareController(seats, countedTargetIds)) {
      return { ok: false, error: "Choose targets from a single player's cards." }
    }
    if (countedTarget.differentNames === true && !targetsHaveDifferentNames(seats, countedTargetIds)) {
      return { ok: false, error: 'Choose targets with different names.' }
    }
    if (countedTarget.differentManaValues === true && !targetsHaveDifferentManaValues(seats, countedTargetIds)) {
      return { ok: false, error: 'Choose targets with different mana values.' }
    }
    if (countedTarget.equalToughness === true && countedTargetIds.length > 1) {
      const toughnesses = countedTargetIds.map((id) => {
        const entry = findBattlefieldCard(seats, id)
        if (!entry) return null
        return deriveCardCharacteristics(entry.card, turnState.continuousEffects ?? [], seats, turnState).toughness
      })
      if (toughnesses.some((t) => !Number.isSafeInteger(t)) || new Set(toughnesses).size > 1) {
        return { ok: false, error: 'Choose target creatures with equal toughness.' }
      }
    }
    if (Number.isSafeInteger(maxTotalManaValue) && targetsTotalManaValue(seats, countedTargetIds) > maxTotalManaValue) {
      return { ok: false, error: `Choose targets with total mana value ${maxTotalManaValue} or less.` }
    }
    if (Number.isSafeInteger(maxTotalPower) && targetsTotalPower(seats, turnState, countedTargetIds) > maxTotalPower) {
      return { ok: false, error: `Choose targets with total power ${maxTotalPower} or less.` }
    }
    if (definition.traits?.chooseCreatureTypeForTargets === true && countedTargetIds.length > 0) {
      const targetCards = countedTargetIds.map((id) =>
        seats.flatMap((s) => [...(s.graveyardCards ?? []), ...(s.battlefieldCards ?? [])]).find((c) => c.id === id),
      ).filter(Boolean)
      const explicitType = typeof choices.chosenCreatureType === 'string' && choices.chosenCreatureType.trim()
        ? choices.chosenCreatureType.trim().toLowerCase() : null
      if (explicitType) {
        const allMatch = targetCards.every((c) => hasEveryCreatureType(c, null) || getCreatureTypes(c, null).some((t) => t.toLowerCase() === explicitType))
        if (!allMatch) return { ok: false, error: `All targeted creature cards must be of the chosen creature type (${choices.chosenCreatureType}).` }
      } else if (targetCards.length > 1) {
        let common = null
        for (const c of targetCards) {
          if (hasEveryCreatureType(c, null)) continue
          const types = new Set(getCreatureTypes(c, null).map((t) => t.toLowerCase()))
          if (types.size === 0) { common = new Set(); break }
          if (common === null) common = types
          else {
            for (const t of [...common]) if (!types.has(t)) common.delete(t)
          }
        }
        if (common !== null && common.size === 0) {
          return { ok: false, error: 'All targeted creature cards must share a creature type.' }
        }
      }
    }
  } else if (groupDeclarations) {
    if (targets.stackObjectId !== undefined || targetCardId !== undefined || targetSeatId !== undefined
      || targets.secondTargetCardId !== undefined || targets.secondTargetSeatId !== undefined) {
      return { ok: false, error: 'Choose the targets of this spell as target groups.' }
    }
    const nextGroup = choices.askTargetGroups !== true ? null : nextSpellTargetGroup(seats, turnState, groupDeclarations, targets.targetGroups ?? [],
      (target) => isLegalTarget(seats, turnState, target, actorSeatId, targetingCard), { xValue: choices.xValue })
    if (nextGroup) return { ok: false, error: nextGroup.error ?? 'Choose the targets of this spell.', ...(nextGroup.choice ? { targetGroupChoice: nextGroup.choice } : {}) }
    const chosenGroups = chooseTargetGroups(seats, groupDeclarations, targets.targetGroups ?? [],
      (target) => isLegalTarget(seats, turnState, target, actorSeatId, targetingCard), { xValue: choices.xValue, turnState })
    if (chosenGroups.error) return { ok: false, error: chosenGroups.error }
    targetGroupList = chosenGroups.groups
    if (definition.traits?.reapBlackPermanentTargets === true && targetGroupList.length >= 2) {
      const oppSeatId = targetGroupList[0]?.targets?.[0]?.seatId
      const oppSeat = seats.find((s) => s.id === oppSeatId && !s.isEliminated)
      const blackCount = oppSeat
        ? (oppSeat.battlefieldCards ?? []).filter((perm) =>
          (deriveCardCharacteristics(perm, turnState.continuousEffects ?? [], seats, turnState)?.colors ?? []).includes('B')).length
        : 0
      const gyCount = targetGroupList[1]?.targets?.length ?? 0
      if (gyCount > blackCount) {
        return { ok: false, error: `You may target at most ${blackCount} card(s) in your graveyard (target opponent controls ${blackCount} black permanent(s)).` }
      }
    }
  } else if (pairedTargets) {
    const slotValues = [[targetCardId, targetSeatId], [targets.secondTargetCardId, targets.secondTargetSeatId],
      [targets.thirdTargetCardId, targets.thirdTargetSeatId]]
    const stackOnlyFirst = pairedTargets[0].stackObjectId === 'targetStackObjectId' && pairedTargets[0].cardId === undefined
    const stackOrCardFirst = pairedTargets[0].stackObjectId === 'targetStackObjectId' && pairedTargets[0].cardId === 'targetCard'
    const stackFirst = stackOnlyFirst || (stackOrCardFirst && typeof targets.stackObjectId === 'string')
    if (stackOnlyFirst && (targetCardId !== undefined || targetSeatId !== undefined
      || !(turnState.stack ?? []).some((item) => item.id === targets.stackObjectId))) {
      return { ok: false, error: 'Choose a spell on the stack as the first target.' }
    }
    if (stackOrCardFirst && typeof targets.stackObjectId === 'string' && (targetCardId !== undefined || targetSeatId !== undefined
      || !(turnState.stack ?? []).some((item) => item.id === targets.stackObjectId))) {
      return { ok: false, error: 'Choose a spell on the stack or a permanent as the first target.' }
    }
    if (slotValues.slice(pairedTargets.length).some(([cid, sid]) => cid !== undefined || sid !== undefined)) {
      return { ok: false, error: 'This spell does not have that many targets.' }
    }
    const kickerPaid = targetCostPaid(definition, choices)
    const kickedSlot = (declared) => Number.isSafeInteger(declared.kickedTargets)
    if (pairedTargets.some((declared, index) => kickedSlot(declared) && !pairedSlotRequired(declared, kickerPaid)
      && (slotValues[index][0] !== undefined || slotValues[index][1] !== undefined))) {
      return { ok: false, error: kickerPaid ? 'That target is chosen only if the cost is not paid.'
        : 'That target is chosen only if the cost is paid.' }
    }
    const slotChosen = slotValues.slice(0, pairedTargets.length)
      .map(([cid, sid], index) => kickedSlot(pairedTargets[index]) ? pairedSlotRequired(pairedTargets[index], kickerPaid)
        : !optionalPairedTarget(pairedTargets[index]) || cid !== undefined || sid !== undefined)
    const chosen = slotValues.slice(0, pairedTargets.length)
      .map(([cid, sid], index) => {
        if (!slotChosen[index]) return undefined
        if (index === 0 && stackFirst) return { stackObjectId: targets.stackObjectId }
        const isCard = typeof cid === 'string' && cid.length > 0 && cid.length <= 64
          && pairedTargets[index].cardId !== undefined
        const isSeat = Number.isSafeInteger(sid) && pairedTargets[index].seatId !== undefined
        if (isCard === isSeat || (cid !== undefined && !isCard) || (sid !== undefined && !isSeat)) return null
        return isCard ? { cardId: cid } : { seatId: sid }
      })
    if (targets.stackObjectId !== undefined && !stackFirst || chosen.includes(null)) {
      return { ok: false, error: 'Choose a target for each of this spell\'s targets.' }
    }
    if (pairedTargets.some((declared, index) => declared.requireDifferentTarget === true && chosen[index]
      && chosen.slice(0, index).some((earlier) => earlier && earlier.cardId === chosen[index].cardId
        && earlier.seatId === chosen[index].seatId))) {
      return { ok: false, error: pairedTargets.length === 2 ? 'Choose two different targets.' : 'Choose different targets.' }
    }
    pairedTargetList = pairedTargets.map(({ cardId: _slot, seatId: _seatSlot, stackObjectId: _stackSlot,
      requireDifferentTarget: _different, minTargets: _min, maxTargets: _max, kickedTargets: _kicked, kickedMinTargets: _kickedMin,
      ...requirements }, index) => chosen[index] && ({ ...requirements, ...(_different === true ? { requireDistinctTarget: true } : {}),
      ...(index > 0 && requirements.where?.sharesCardTypeWith?.slot === 'targetCardId' && chosen[0]?.cardId !== undefined
        ? { where: { ...requirements.where, sharesCardTypeWith: chosen[0].cardId } } : {}),
      ...(index > 0 && requirements.where?.sharesPermanentTypeWith?.slot === 'targetCardId' && chosen[0]?.cardId !== undefined
        ? { where: { ...requirements.where, sharesPermanentTypeWith: chosen[0].cardId } } : {}),
      ...(index > 0 && requirements.where?.sharesCreatureTypeWith?.slot === 'targetCardId' && chosen[0]?.cardId !== undefined
        ? { where: { ...requirements.where, sharesCreatureTypeWith: chosen[0].cardId } } : {}),
      ...(index > 0 && requirements.where?.sharesArtifactOrCreatureWith?.slot === 'targetCardId' && chosen[0]?.cardId !== undefined
        ? { where: { ...requirements.where, sharesArtifactOrCreatureWith: chosen[0].cardId } } : {}),
      ...chosen[index] }))
    if (!pairedTargetList.filter(Boolean).every((target) => isLegalTarget(seats, turnState, target, actorSeatId, targetingCard))) {
      return { ok: false, error: 'That is not a legal target for this spell.' }
    }
  } else if (declaredTargets.length > 1) {
    return { ok: false, error: 'This spell has more targets than casting supports.' }
  } else if (declaredTargets.length === 1) {
    const { cardId: declaredCard, seatId: declaredSeat, stackObjectId: declaredStack, opponentChooses, ...requirements } = declaredTargets[0]
    const chosen = [typeof targets.stackObjectId === 'string', typeof targetCardId === 'string',
      Number.isSafeInteger(targetSeatId)].filter(Boolean).length
    if (opponentChooses === true && chosen === 0 && declaredCard === 'targetCard') {
      const legalOpponentSeatIds = seats
        .filter((s) => s.id !== actorSeatId && !s.isEliminated && (s.battlefieldCards ?? []).some((perm) =>
          isLegalTarget(seats, turnState, { ...requirements, cardId: perm.id }, actorSeatId, targetingCard)))
        .map((s) => s.id)
      if (legalOpponentSeatIds.length === 0) {
        return { ok: false, error: 'No opponent controls a legal target for this spell.' }
      }
      pendingOpponentSpellTarget = { requirements, opponentSeatIds: legalOpponentSeatIds }
      targetCardId = 'opponentChoiceCard'
    } else {
      const effectiveReqs = { ...requirements }
      if (effectiveReqs.requireManaValueAtMostX === true && Number.isSafeInteger(choices.xValue)) {
        effectiveReqs.requireManaValueAtMost = choices.xValue
        delete effectiveReqs.requireManaValueAtMostX
      }
      if (definition.traits?.giftWidensStackTarget === true && giftPromised) {
        delete effectiveReqs.requireCreatureSpell
      }
      if (definition.traits?.cleaveRemovesStackTargetCondition === true && (choices.cleave === true || choices.alternativeCostId === 'cleave')) {
        delete effectiveReqs.requireNotCastFromOwnersHand
      }
      if (definition.traits?.kickerWidensStackTarget === true && (targetCostPaid(definition, choices) || choices.kicker === true)) {
        delete effectiveReqs.where
        delete effectiveReqs.requireManaValueAtMost
      }
      declaredStackTarget = chosen !== 1 ? null
        : typeof targets.stackObjectId === 'string' && declaredStack === 'targetStackObjectId'
          ? { ...effectiveReqs, stackObjectId: targets.stackObjectId }
          : typeof targetCardId === 'string' && declaredCard === 'targetCard' ? { ...effectiveReqs, cardId: targetCardId }
            : Number.isSafeInteger(targetSeatId) && declaredSeat === 'targetSeat' ? { ...effectiveReqs, seatId: targetSeatId }
              : null
      if (!declaredStackTarget) return { ok: false, error: 'Choose one target of the kind this spell requires.' }
      if (!isLegalTarget(seats, turnState, declaredStackTarget, actorSeatId, targetingCard)) {
        return { ok: false, error: 'That is not a legal target for this spell.' }
      }
      if (declaredCard === 'targetCard') {
        const flagErr = flagbearerTargetingError(
          seats, turnState, actorSeatId,
          typeof declaredStackTarget.cardId === 'string' ? [declaredStackTarget.cardId] : [],
          (fbId) => isLegalTarget(seats, turnState, { ...requirements, cardId: fbId }, actorSeatId, targetingCard),
        )
        if (flagErr) return { ok: false, error: flagErr }
      }
    }
  } else if (targets.stackObjectId !== undefined || targetCardId !== undefined || targetSeatId !== undefined) {
    return { ok: false, error: 'This spell does not accept a target.' }
  }
  Object.assign(ctx, { activeInstructions, countedSecondCardTargets, countedSecondSeatTarget, countedTarget,
    countedTargetIds, countedTargetList, countedTargetSeatIds, declaredStackTarget, division,
    pairedTargetList, pendingOpponentSpellTarget, targetCardId, targetGroupList, targetKind, targetSeatId,
    targets, usesPawprintModeTargets })
}
