import { cardHasRule } from '../card-rules.mjs'
import { declaredTargetsOf, optionalPairedTarget, pairedSlotRequired, pairedTargetDeclarations,
  spellTargetsOffered, targetsHaveDistinctControllers, targetsShareController, targetsTotalManaValue,
  withChosenControllers } from '../rules-stack/declared-targets.mjs'
import { bestowedSpellCard } from '../engine/spell-cast-helpers.mjs'
import { namesNoTarget, nextSpellTargetGroup, offerDeclaredTargets, offersSpellOrPermanent, singleTargetGroup } from '../engine/target-group-choice.mjs'

import { countedTargetLimit, resolveDivideAmount } from '../engine/quantities.mjs'
import { chooseTargetGroups, targetGroupDeclarations, targetsHaveDifferentManaValues, targetsHaveDifferentNames } from '../engine/target-groups.mjs'
import { validatePawprintModes } from '../engine/domains/ability-grants-and-emblems.mjs'
import { hasSplitSecondOnStack } from '../engine/domains/casting-and-spells.mjs'
import { flagbearerTargetingError } from '../engine/domains/combat-runtime.mjs'
import { hasNowhereToRunEffect, hasPerSeatShroudBypass } from '../engine/domains/combat-statics.mjs'
import { validateRepeatableCostCounts } from '../engine/domains/mana-rules.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { startProcedure } from '../engine/index.mjs'
import { entwinesModeTargets } from '../engine/keyword-action-costs.mjs'
import { spellOrPermanentTarget } from '../engine/modal-and-spell-targets.mjs'
import { targetsTotalPower } from '../engine/player-and-venture-rules.mjs'
import { deriveCardCharacteristics, evaluateSourceCondition, findBattlefieldCard, getCreatureTypes,
  hasCreatureSubtype, hasEveryCreatureType, hasKeyword, hasLostAllAbilities, isCreature, isProtectedFromCard,
  isTargetableCardFrom } from '../rules-characteristics.mjs'
import {
  isDestroyCreatureInstruction,
  isDestroyPermanentInstruction,
  isExileCreatureInstruction,
  isExilePermanentInstruction,
} from '../../shared/program-inspect.ts'
import { canIgnoreOpponentHexproofForTargeting, dividedShares, inferTargetsFromInstructions,
  isHexproofFromSource, isLegalTarget, restrictedTargetingSource, sourceWithAnnouncedX } from '../rules-targeting.mjs'
import { targetCostPaid, wardCostUnknown } from './cost-modifiers.mjs'

// PO1 / P6.3A: the declared target(s) of a spliced card's text: undefined without
// one, a single target or an array of 2 targets (spliceTwoTargets), or null when unsupported.
export function declaredSpliceTarget(definition) {
  const declared = inferTargetsFromInstructions(definition.effect).filter((target) => ['targetCard', 'secondTargetCard'].includes(target.cardId)
    || target.seatId === 'targetSeat' || target.stackObjectId !== undefined)
  const targets = [...new Map(declared.map((target) => [JSON.stringify(target), target])).values()]
  if (targets.length === 0) return undefined
  if (definition.traits?.spliceTwoTargets === true && targets.length === 2
    && targets.every((t) => t.stackObjectId === undefined && t.maxTargets === undefined && t.cardId !== undefined)) {
    return targets
  }
  const [target] = targets
  return targets.length > 1 || target.stackObjectId !== undefined || target.cardId === 'secondTargetCard' || target.maxTargets !== undefined ? null : target
}

export function spliceTargetCandidates(seats, turnState, target, controllerSeatId, card) {
  const { cardId, seatId, ...requirements } = target
  const legal = (chosen) => isLegalTarget(seats, turnState, { ...requirements, ...chosen }, controllerSeatId, card)
  const zone = requirements.zone === 'graveyard' ? 'graveyardCards' : 'battlefieldCards'
  return [
    ...(seatId !== undefined ? seats.filter((seat) => seat.resumeToken && !seat.isEliminated && legal({ seatId: seat.id }))
      .map((seat) => ({ value: `seat:${seat.id}`, label: `Seat ${seat.id}` })) : []),
    ...(cardId !== undefined ? seats.filter((seat) => !seat.isEliminated).flatMap((seat) => (seat[zone] ?? [])
      .filter((candidate) => legal({ cardId: candidate.id }))
      .map((candidate) => ({ value: candidate.id, label: `${String(candidate.name).slice(0, 150)} (Seat ${seat.id})` }))) : []),
  ].slice(0, 300)
}

export function startSpliceTargetChoice(seats, turnState, stackObject, spliced) {
  const program = spliced.flatMap(({ card, target }, index) => {
    const list = Array.isArray(target) ? target : [target]
    return list.flatMap((entry, subIndex) => {
      const { cardId, seatId: _seat, ...requirements } = entry
      const bindName = list.length > 1 ? `splice${index}_${subIndex}` : `splice${index}`
      return [
        { do: 'chooseOption', chooser: 'you', bind: bindName, alwaysAsk: true,
          prompt: `Choose ${list.length > 1 ? `target ${subIndex + 1}` : 'a target'} for ${card.name} (spliced).`,
          from: { values: spliceTargetCandidates(seats, turnState, entry, stackObject.controllerSeatId, stackObject.cardSnapshot) } },
        { op: 'mark', mark: 'spliceTargetChosen', data: { name: card.name, binding: bindName, requirements, ...(cardId === 'secondTargetCard' ? { slot: 'secondTargetCardId' } : {}) } },
      ]
    })
  })
  startProcedure(seats, turnState, { kind: 'spliceTarget', controllerSeatId: stackObject.controllerSeatId, stackObjectId: stackObject.id,
    label: 'Splice', program })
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
  // A definition without a legacy targetKind whose effect program declares
  // one target (imported and authored spells): the chosen object must be a
  // legal target for that declaration.
  // For a modal spell, the chosen modes' declarations (validated further
  // below with the mode choice itself).
  const chosenModeTemplates = Array.isArray(definition?.modes) && Array.isArray(choices.modeIndexes)
    ? choices.modeIndexes.flatMap((index) => definition.modes[index]?.instructions ?? [])
    : []
  // With a mode count each chosen mode has its own target (choices.modeTargets).
  // XR1: X is announced before targets are chosen.
  // RV46: cast bestowed, it is an Aura spell (702.103b).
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
  // RV45: a spell-or-permanent target, or another mode's of the same spell, has its own offer (`singleTargetGroup`, below).
  const asksSpellOrPermanent = declaredTargets.length === 1 && declaredTargets[0].maxTargets === undefined
    && offersSpellOrPermanent([declaredTargets, ...(definition?.modes ?? []).map((mode) => declaredTargetsOf(mode.instructions))])
  // RV45: targets the client has no picker for (declared-targets.mjs) are offered to it one at a time; the chosen ones fill the request's fields.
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
  // "Up to two target creatures": one declared target with a range. The player
  // names the cards in `targets.targetCardIds`, and the effect happens once for
  // each, so each target is checked on its own as the spell resolves (608.2b).
  // A12: a counted spell target ("any number of target spells") is a target group of its own (engine/target-groups.mjs).
  // B25: or a counted card target marked `targetGroup` (its program runs once over all the targets, engine/target-groups.mjs).
  // P6.3F (Fiery Justice): a divided counted target paired with a second player target (`secondTargetSeat`).
  const countedWithSecondSeat = declaredTargets.length === 2
    && Number.isSafeInteger(declaredTargets[0].maxTargets)
    && declaredTargets[0].divideAmount !== undefined
    && declaredTargets[0].stackObjectId === undefined
    && declaredTargets[0].targetGroup !== true
    && declaredTargets[1].seatId === 'secondTargetSeat'
    && declaredTargets[1].cardId === undefined
  // P6.5C (Magma Opus): a divided counted target paired with a second counted card target (`secondTargetCard`).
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
  // "Target creature you control fights target creature you don't control"
  // (TT1): two card targets, each with its own requirements, chosen as
  // `targets.targetCardId` and `targets.secondTargetCardId`.
  // ST1: either may also be a player ("target player or planeswalker", "any
  // target"), and ST3: one may be a player only ("target player mills three
  // cards"), chosen as `targets.targetSeatId` / `targets.secondTargetSeatId`.
  // B5: a target group (engine/target-groups.mjs): a counted target beside other targets, or a target tied to another.
  const groupDeclarations = targetKind === undefined && !countedTarget ? targetGroupDeclarations(declaredTargets) : null
  let targetGroupList = null
  // RV45: a spell-or-permanent target, offered as the client asks (engine/target-group-choice.mjs). (Each mode's, for a modal spell.)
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
  // "Any target" counts players too (`targets.targetSeatIds`).
  const countedTargetSeatIds = countedTarget?.seatId === 'targetSeat' && Array.isArray(targets.targetSeatIds)
    ? targets.targetSeatIds : []
  if ((targets.targetCardIds !== undefined || targets.targetSeatIds !== undefined) && !countedTarget) {
    return { ok: false, error: 'This spell does not use multiple targets.' }
  }
  // The chosen targets in order: the cards, then the players.
  const countedTargetList = [...countedTargetIds.map((cardId) => ({ cardId })),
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
  // "N damage divided as you choose among ...": each target's share, chosen
  // as the spell is cast (601.2d). When dynamic X / divideAmount = 0, 0 targets must be chosen.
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
      if (hasKeyword(characteristics, 'Shroud') && !hasPerSeatShroudBypass(turnState, target.card, actorSeatId)) {
        return { ok: false, error: "You can't target a creature with shroud." }
      }
      const nowhereBypass1 = hasNowhereToRunEffect(seats, turnState, target.seat.id, true, cardHasRule, hasLostAllAbilities)
      if (hasKeyword(characteristics, 'Ward') && !nowhereBypass1 && wardCostUnknown(target.card)) {
        return { ok: false, error: `${target.card.name} needs a structured Ward value.` }
      }
      if (target.seat.id !== actorSeatId && hasKeyword(characteristics, 'Hexproof')
        && !canIgnoreOpponentHexproofForTargeting(turnState, actorSeatId, target.seat.id, true)
        && !nowhereBypass1) {
        return { ok: false, error: "You can't target an opponent's creature with hexproof." }
      }
      const sourceChars = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
      if (isProtectedFromCard(characteristics, card, sourceChars, { seats, turnState, sourceSeatId: actorSeatId, targetSeatId: target.seat.id, sourceKind: 'spell' })) {
        return { ok: false, error: "You can't target a creature with protection from that card." }
      }
      if (target.seat.id !== actorSeatId
        && !canIgnoreOpponentHexproofForTargeting(turnState, actorSeatId, target.seat.id, true)
        && !nowhereBypass1
        && isHexproofFromSource(target.card, card, sourceChars, characteristics, { seats, turnState, sourceSeatId: actorSeatId, sourceKind: 'spell' })) {
        return { ok: false, error: "You can't target an opponent's creature with hexproof from that source." }
      }
      // "Can't be the target of <color> spells or abilities ..." (ST4 / B12).
      if (restrictedTargetingSource(seats, turnState, characteristics, actorSeatId, card, 'spell')) {
        return { ok: false, error: "You can't target that permanent." }
      }
      const flagErr = flagbearerTargetingError(
        seats, turnState, actorSeatId, [target.card.id],
        (fbId) => isLegalTarget(seats, turnState, { cardId: fbId, requireCreature: true }, actorSeatId, card),
      )
      if (flagErr) return { ok: false, error: flagErr }
    } else if (!seats.some((item) => item.id === targetSeatId && item.resumeToken && !item.isEliminated)) {
      return { ok: false, error: 'The target player is not in the game.' }
      // SH1: a player with hexproof, shroud or protection.
    } else if (!isLegalTarget(seats, turnState, { seatId: targetSeatId }, actorSeatId, card)) {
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
      // MU1: a creature you own (702.140a).
      || Number.isSafeInteger(target.card.ownerSeatId) && target.card.ownerSeatId !== actorSeatId
      || /\bHuman\b/i.test(characteristics.typeLine))) {
      return { ok: false, error: 'Mutate must target a non-Human creature you control.' }
    }
    if (definition.target.controller === 'opponent' && target.seat.id === actorSeatId) {
      return { ok: false, error: 'This spell must target a creature controlled by an opponent.' }
    }
    // TA6: "Enchant creature you control".
    if (definition.target.controller === 'controller' && target.seat.id !== actorSeatId) {
      return { ok: false, error: 'This spell must target a creature you control.' }
    }
    if (hasKeyword(characteristics, 'Shroud') && !hasPerSeatShroudBypass(turnState, target.card, actorSeatId)) {
      return { ok: false, error: "You can't target a creature with shroud." }
    }
    const nowhereBypass2 = hasNowhereToRunEffect(seats, turnState, target.seat.id, true, cardHasRule, hasLostAllAbilities)
    if (hasKeyword(characteristics, 'Ward') && !nowhereBypass2 && wardCostUnknown(target.card)) {
      return { ok: false, error: `${target.card.name} needs a structured Ward value.` }
    }
    if (target.seat.id !== actorSeatId && hasKeyword(characteristics, 'Hexproof')
      && !canIgnoreOpponentHexproofForTargeting(turnState, actorSeatId, target.seat.id, true)
      && !nowhereBypass2) {
      return { ok: false, error: "You can't target an opponent's creature with hexproof." }
    }
    const sourceChars = deriveCardCharacteristics(spellSource, turnState.continuousEffects ?? [], seats, turnState)
    if ((definition.permanent?.aura === true || bestowing)
      && ((characteristics.cantBeEnchantedByOtherAuras === true
        && !(characteristics.cantBeEnchantedByOtherAurasSourceIds ?? []).includes(card.id))
        || characteristics.cantBeEnchantedKeepExisting === true)) {
      return { ok: false, error: "That creature can't be enchanted." }
    }
    // P6.4B: Enthralling Hold / Dream Leash — cast-only target restriction on Aura creature targets.
    if (definition.traits?.auraCastTargetFilter !== undefined) {
      const auraCtx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: actorSeatId, sourceCardId: cardId } }
      if (!matchesObject(auraCtx, target.card, target.seat, definition.traits.auraCastTargetFilter)) {
        return { ok: false, error: "That creature cannot be chosen as this Aura spell's target as you cast it." }
      }
    }
    if (isProtectedFromCard(characteristics, spellSource, sourceChars, { seats, turnState, sourceSeatId: actorSeatId, targetSeatId: target.seat.id, sourceKind: 'spell' })) {
      return { ok: false, error: "You can't target a creature with protection from that card." }
    }
    if (target.seat.id !== actorSeatId
      && !canIgnoreOpponentHexproofForTargeting(turnState, actorSeatId, target.seat.id, true)
      && !nowhereBypass2
      && isHexproofFromSource(target.card, spellSource, sourceChars, characteristics, { seats, turnState, sourceSeatId: actorSeatId, sourceKind: 'spell' })) {
      return { ok: false, error: "You can't target an opponent's creature with hexproof from that source." }
    }
    // "Can't be the target of <color> spells or abilities ..." (ST4 / B12).
    if (restrictedTargetingSource(seats, turnState, characteristics, actorSeatId, spellSource, 'spell')) {
      return { ok: false, error: "You can't target that permanent." }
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
    if (hasKeyword(characteristics, 'Shroud')) {
      return { ok: false, error: "You can't target a land with shroud." }
    }
    if (hasKeyword(characteristics, 'Ward') && wardCostUnknown(target.card)) {
      return { ok: false, error: `${target.card.name} needs a structured Ward value.` }
    }
    const ignoreHexproof = isCreature(target.card, characteristics)
      && canIgnoreOpponentHexproofForTargeting(turnState, actorSeatId, target.seat.id, true)
    if (target.seat.id !== actorSeatId && hasKeyword(characteristics, 'Hexproof')
      && !ignoreHexproof) {
      return { ok: false, error: "You can't target an opponent's land with hexproof." }
    }
    const sourceChars = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    if (definition.permanent?.aura === true
      && ((characteristics.cantBeEnchantedByOtherAuras === true
        && !(characteristics.cantBeEnchantedByOtherAurasSourceIds ?? []).includes(card.id))
        || characteristics.cantBeEnchantedKeepExisting === true)) {
      return { ok: false, error: "That land can't be enchanted." }
    }
    if (isProtectedFromCard(characteristics, card, sourceChars, { seats, turnState, sourceSeatId: actorSeatId, targetSeatId: target.seat.id, sourceKind: 'spell' })) {
      return { ok: false, error: "You can't target a land with protection from that card." }
    }
    if (target.seat.id !== actorSeatId && !ignoreHexproof
      && isHexproofFromSource(target.card, card, sourceChars, characteristics, { seats, turnState, sourceSeatId: actorSeatId, sourceKind: 'spell' })) {
      return { ok: false, error: "You can't target an opponent's land with hexproof from that source." }
    }
    // "Can't be the target of <color> spells or abilities ..." (ST4 / B12).
    if (restrictedTargetingSource(seats, turnState, characteristics, actorSeatId, card, 'spell')) {
      return { ok: false, error: "You can't target that permanent." }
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
      // SN5: an Aura's "Enchant artifact [or creature]".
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
    // AU1: an Aura's "Enchant <permanent>".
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
    const sourceCharacteristics = deriveCardCharacteristics(
      card,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    )
    const ignoreHexproof = canIgnoreOpponentHexproofForTargeting(
      turnState,
      actorSeatId,
      target.seat.id,
      isCreature(target.card, characteristics),
    )
    if (!isTargetableCardFrom(
      target, actorSeatId, characteristics, card, sourceCharacteristics, ignoreHexproof,
      { seats, turnState, sourceSeatId: actorSeatId, sourceKind: 'spell' },
    )) {
      return { ok: false, error: "You can't target that permanent." }
    }
    if (definition.permanent?.aura === true
      && ((characteristics.cantBeEnchantedByOtherAuras === true
        && !(characteristics.cantBeEnchantedByOtherAurasSourceIds ?? []).includes(card.id))
        || characteristics.cantBeEnchantedKeepExisting === true)) {
      return { ok: false, error: "That permanent can't be enchanted." }
    }
    // P6.4B: Dream Leash / Enthralling Hold — cast-only target restriction (e.g. can't choose untapped as target on cast).
    if (definition.traits?.auraCastTargetFilter !== undefined) {
      const auraCtx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: actorSeatId, sourceCardId: cardId } }
      if (!matchesObject(auraCtx, target.card, target.seat, definition.traits.auraCastTargetFilter)) {
        return { ok: false, error: 'That permanent cannot be chosen as this Aura spell\'s target as you cast it.' }
      }
    }
    if (hasKeyword(characteristics, 'Ward') && wardCostUnknown(target.card)) {
      return { ok: false, error: `${target.card.name} needs a structured Ward value.` }
    }
    if (target.seat.id !== actorSeatId && !ignoreHexproof
      && isHexproofFromSource(target.card, card, sourceCharacteristics, characteristics, { seats, turnState, sourceSeatId: actorSeatId, sourceKind: 'spell' })) {
      return { ok: false, error: "You can't target an opponent's permanent with hexproof from that source." }
    }
    // "Can't be the target of <color> spells or abilities ..." (ST4 / B12).
    if (restrictedTargetingSource(seats, turnState, characteristics, actorSeatId, card, 'spell')) {
      return { ok: false, error: "You can't target that permanent." }
    }
  } else if (targetKind === 'player') {
    // AP1: an Aura with "Enchant player" / "Enchant opponent" targets the player it will enchant.
    if (!Number.isSafeInteger(targetSeatId) || targetCardId !== undefined || targets.stackObjectId !== undefined) {
      return { ok: false, error: 'Choose a player as the target.' }
    }
    if (!seats.some((item) => item.id === targetSeatId && item.resumeToken && !item.isEliminated)) {
      return { ok: false, error: 'The target player is not in the game.' }
    }
    if (definition.target.controller === 'opponent' && targetSeatId === actorSeatId) {
      return { ok: false, error: 'The target must be an opponent.' }
    }
    if (!isLegalTarget(seats, turnState, { seatId: targetSeatId }, actorSeatId, card)) {
      return { ok: false, error: "You can't target that player." }
    }
  } else if (targetKind === 'graveyardCard') {
    // P6.3E: an Aura with "Enchant instant card in a graveyard" (Spellweaver Volute).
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
    // "X target creatures" / "up to X target creatures": X is announced
    // before targets are chosen (601.2b-c), so the count is checked against it.
    const announcedX = Number.isSafeInteger(choices.xValue) && choices.xValue >= 0 ? choices.xValue : 0
    if (requireManaValueAtMostX === true) requirements.requireManaValueAtMost = announcedX
    // P6.4B: Primitive Justice — target count is 1 + total repeatable additional costs paid.
    const repeatableTargetCheck = definition.traits?.targetCountFromRepeatableCosts === true
      ? validateRepeatableCostCounts(definition.traits?.additionalRepeatableCosts, choices.repeatableCostCounts)
      : null
    if (repeatableTargetCheck && !repeatableTargetCheck.ok) return repeatableTargetCheck
    const repeatableExactTargets = repeatableTargetCheck ? 1 + repeatableTargetCheck.totalTimes : null
    // GT5: "If this spell was kicked, instead return two target creature
    // cards": with the kicker paid (chosen before targets, 601.2b), exactly
    // that many targets.
    const kicked = Number.isSafeInteger(kickedTargets) && targetCostPaid(definition, choices)
    // CC1 / A6C / B1: "instead any number of target creatures": a range when paid; dynamic divideAmount = 0 takes 0 targets.
    const baseMinTargets = repeatableExactTargets !== null ? repeatableExactTargets
      : kicked ? kickedMinTargets ?? kickedTargets : xTargets === 'exactly' ? announcedX : countedTarget.minTargets
    const minTargets = resolvedDivideAmount === 0 ? 0
      : resolvedDivideAmount !== undefined && countedTarget.divideAmongUpTo !== true ? Math.max(1, baseMinTargets) : baseMinTargets
    // UX1: "up to X target ...", X a count as the spell is cast.
    const maxTargets = repeatableExactTargets !== null ? repeatableExactTargets
      : Math.min(kicked ? kickedTargets : xTargets ? Math.min(countedTarget.maxTargets, announcedX) : countedTarget.maxTargets,
      resolvedDivideAmount !== undefined ? resolvedDivideAmount : Number.POSITIVE_INFINITY,
      maxTargetsCount === undefined ? Number.POSITIVE_INFINITY : countedTargetLimit(seats, turnState, spellTargetContext, {}, countedTarget))
    // O20B: "another target for each time this spell was kicked": exactly the counted number of targets.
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
    // "For each opponent, (up to) one target permanent that player controls".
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
    // "Up to three target cards from a single graveyard" (ZP2).
    if (sameController === true && !targetsShareController(seats, countedTargetIds)) {
      return { ok: false, error: "Choose targets from a single player's cards." }
    }
    // B5: "up to six target creature cards with different names" (engine/target-groups.mjs).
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
    // GT3: "with total mana value 3 or less".
    if (Number.isSafeInteger(maxTotalManaValue) && targetsTotalManaValue(seats, countedTargetIds) > maxTotalManaValue) {
      return { ok: false, error: `Choose targets with total mana value ${maxTotalManaValue} or less.` }
    }
    // A13: "with total power 10 or less" (engine/a13-additive.mjs).
    if (Number.isSafeInteger(maxTotalPower) && targetsTotalPower(seats, turnState, countedTargetIds) > maxTotalPower) {
      return { ok: false, error: `Choose targets with total power ${maxTotalPower} or less.` }
    }
    // P6.5D (Aphetto Dredging): chosen targets must all share the chosen creature type (or share at least one creature type).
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
    // A client is offered the groups one at a time (engine/target-group-choice.mjs).
    const nextGroup = choices.askTargetGroups !== true ? null : nextSpellTargetGroup(seats, turnState, groupDeclarations, targets.targetGroups ?? [],
      (target) => isLegalTarget(seats, turnState, target, actorSeatId, targetingCard), { xValue: choices.xValue })
    if (nextGroup) return { ok: false, error: nextGroup.error ?? 'Choose the targets of this spell.', ...(nextGroup.choice ? { targetGroupChoice: nextGroup.choice } : {}) }
    const chosenGroups = chooseTargetGroups(seats, groupDeclarations, targets.targetGroups ?? [],
      (target) => isLegalTarget(seats, turnState, target, actorSeatId, targetingCard), { xValue: choices.xValue, turnState })
    if (chosenGroups.error) return { ok: false, error: chosenGroups.error }
    targetGroupList = chosenGroups.groups
    // P6.5B (Reap): second group (graveyard cards) may have at most X targets, where X is the
    // number of black permanents the targeted opponent (first group) controls as cast.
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
    // Each slot: one permanent, or (when its declaration allows players) one player.
    // TQ1: an optional second target ("up to one target creature") may be
    // left unchosen (601.2c); the parts about it then do nothing.
    // GT1: so may both ("up to one target instant card and up to one target
    // sorcery card"): an unchosen slot is left out (undefined).
    // SV1: a third slot (`targets.thirdTargetCardId` / `thirdTargetSeatId`).
    const slotValues = [[targetCardId, targetSeatId], [targets.secondTargetCardId, targets.secondTargetSeatId],
      [targets.thirdTargetCardId, targets.thirdTargetSeatId]]
    // SV6: a spell as the first target (`targets.stackObjectId`), or P6.5C spell-or-permanent (`orSpell`).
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
    if (slotValues.slice(pairedTargets.length).some(([cardId, seatId]) => cardId !== undefined || seatId !== undefined)) {
      return { ok: false, error: 'This spell does not have that many targets.' }
    }
    // SV2: a slot that exists only with (or only without) the kicker paid
    // (chosen before targets, 601.2b-c) is required then and absent otherwise.
    const kickerPaid = targetCostPaid(definition, choices)
    const kickedSlot = (declared) => Number.isSafeInteger(declared.kickedTargets)
    if (pairedTargets.some((declared, index) => kickedSlot(declared) && !pairedSlotRequired(declared, kickerPaid)
      && (slotValues[index][0] !== undefined || slotValues[index][1] !== undefined))) {
      return { ok: false, error: kickerPaid ? 'That target is chosen only if the cost is not paid.'
        : 'That target is chosen only if the cost is paid.' }
    }
    const slotChosen = slotValues.slice(0, pairedTargets.length)
      .map(([cardId, seatId], index) => kickedSlot(pairedTargets[index]) ? pairedSlotRequired(pairedTargets[index], kickerPaid)
        : !optionalPairedTarget(pairedTargets[index]) || cardId !== undefined || seatId !== undefined)
    const chosen = slotValues.slice(0, pairedTargets.length)
      .map(([cardId, seatId], index) => {
        if (!slotChosen[index]) return undefined
        if (index === 0 && stackFirst) return { stackObjectId: targets.stackObjectId }
        const isCard = typeof cardId === 'string' && cardId.length > 0 && cardId.length <= 64
          && pairedTargets[index].cardId !== undefined
        const isSeat = Number.isSafeInteger(seatId) && pairedTargets[index].seatId !== undefined
        if (isCard === isSeat || (cardId !== undefined && !isCard) || (seatId !== undefined && !isSeat)) return null
        return isCard ? { cardId } : { seatId }
      })
    if (targets.stackObjectId !== undefined && !stackFirst || chosen.includes(null)) {
      return { ok: false, error: 'Choose a target for each of this spell\'s targets.' }
    }
    // "Another target creature" (TP1), "any other target" (ST2): the second
    // target isn't the same object or player as the first (115.3).
    // SV1: "a third target" differs from both earlier ones.
    if (pairedTargets.some((declared, index) => declared.requireDifferentTarget === true && chosen[index]
      && chosen.slice(0, index).some((earlier) => earlier && earlier.cardId === chosen[index].cardId
        && earlier.seatId === chosen[index].seatId))) {
      return { ok: false, error: pairedTargets.length === 2 ? 'Choose two different targets.' : 'Choose different targets.' }
    }
    // [first, second]; an unchosen optional slot stays undefined.
    pairedTargetList = pairedTargets.map(({ cardId: _slot, seatId: _seatSlot, stackObjectId: _stackSlot,
      requireDifferentTarget: _different, minTargets: _min, maxTargets: _max, kickedTargets: _kicked, kickedMinTargets: _kickedMin,
      ...requirements }, index) => chosen[index] && ({ ...requirements, ...(_different === true ? { requireDistinctTarget: true } : {}),
      // V9A: "two target permanents that share a card type": the second target's `sharesCardTypeWith` slot is the first target.
      ...(index > 0 && requirements.where?.sharesCardTypeWith?.slot === 'targetCardId' && chosen[0]?.cardId !== undefined
        ? { where: { ...requirements.where, sharesCardTypeWith: chosen[0].cardId } } : {}),
      ...(index > 0 && requirements.where?.sharesPermanentTypeWith?.slot === 'targetCardId' && chosen[0]?.cardId !== undefined
        ? { where: { ...requirements.where, sharesPermanentTypeWith: chosen[0].cardId } } : {}),
      // A5B: "two target creature cards that share a creature type": fill the second target's slot with the first target.
      ...(index > 0 && requirements.where?.sharesCreatureTypeWith?.slot === 'targetCardId' && chosen[0]?.cardId !== undefined
        ? { where: { ...requirements.where, sharesCreatureTypeWith: chosen[0].cardId } } : {}),
      // P6.4D (Legerdemain): second target shares artifact or creature with first target.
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
      // P6.4B: Long River's Pull (Gift widens creature spell target to any spell) & Wash Away (Cleave drops non-hand restriction).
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

export function resolveModeTargets(ctx) {
  const { actorSeatId, card, cardHasKeyword, cardId, choices, definition, effectCastOffer, entwined,
    hasSpree, hasTiered, modes, seats, teamworkCardIds, turnState, usesPawprintModeTargets } = ctx
  const modeIndexes = choices.modeIndexes ?? []
  // CM2: "You may choose the same mode more than once" (700.2d). P6.3D/F: Pawprint modes (CR 700.2h) & X modes.
  const isPawprintSpell = Number.isSafeInteger(definition.pawprintBudget) || Number.isSafeInteger(definition.traits?.pawprintBudget)
  const repeatableModes = definition.modeCount?.repeat === true
    || definition.traits?.modeCountEqualsX === true
    || isPawprintSpell
  if (!Array.isArray(modeIndexes) || modeIndexes.length > 10
    || !repeatableModes && new Set(modeIndexes).size !== modeIndexes.length
    || modeIndexes.some((index) => !Number.isSafeInteger(index) || index < 0 || index >= modes.length)) {
    return { ok: false, error: 'Choose valid, distinct spell modes.' }
  }
  if (isPawprintSpell) {
    const pawCheck = validatePawprintModes(modes, modeIndexes, definition.pawprintBudget)
    if (!pawCheck.ok) return { ok: false, error: pawCheck.error }
  }
  if (choices.modeIndexes !== undefined && modes.length === 0) {
    return { ok: false, error: 'This spell has no supported modes.' }
  }
  if (cardHasKeyword('Spree') && (!hasSpree || modes.length === 0
    || modes.some((mode) => !mode.cost
      || !Object.entries(mode.cost).every(([color, amount]) =>
        ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless'].includes(color)
        && Number.isSafeInteger(amount) && amount >= 0 && amount <= 999)))) {
    return { ok: false, error: 'This Spree spell needs a supported cost for each mode.' }
  }
  if (cardHasKeyword('Tiered') && (!hasTiered || modes.length === 0
    || modes.some((mode) => !mode.cost
      || !Object.entries(mode.cost).every(([color, amount]) =>
        ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless'].includes(color)
        && Number.isSafeInteger(amount) && amount >= 0 && amount <= 999)))) {
    return { ok: false, error: 'This Tiered spell needs a supported additional cost for each mode.' }
  }
  if (entwined && (!cardHasKeyword('Entwine') || !definition.castOptions.entwine || modes.length < 2)) {
    return { ok: false, error: 'This spell has no supported Entwine modes and cost.' }
  }
  // "Choose two": the chosen modes happen in the order printed (700.2d).
  const modeCount = definition.modeCount
  const hasPawprintBudget = Number.isSafeInteger(definition.traits?.pawprintBudget)
  const hasModeCountEqualsX = definition.traits?.modeCountEqualsX === true
  const chosenModeIndexes = entwined ? modes.map((_, index) => index)
    : (modeCount || isPawprintSpell || hasModeCountEqualsX) ? [...modeIndexes].sort((left, right) => left - right) : modeIndexes
  if (hasModeCountEqualsX) {
    const wantX = effectCastOffer?.free === true ? 0 : (choices.xValue ?? 0)
    if (chosenModeIndexes.length !== wantX) {
      return { ok: false, error: `Choose exactly ${wantX} mode(s) for X = ${wantX}.` }
    }
  }
  if (hasPawprintBudget) {
    const budget = definition.traits.pawprintBudget
    const spentPawprints = chosenModeIndexes.reduce((sum, idx) => sum + (modes[idx]?.pawprintCost ?? modes[idx]?.pawprints ?? 1), 0)
    if (chosenModeIndexes.length === 0 || spentPawprints > budget) {
      return { ok: false, error: `Choose modes totaling at least 1 and at most ${budget} {P}.` }
    }
  }
  // Each chosen mode with its target, in order; a repeated mode (CM2) once
  // per time it was chosen, each time with its own target.
  const modeTargets = []
  const entwineModeTargets = entwinesModeTargets(definition, choices)
  const pawprintModeTargets = usesPawprintModeTargets
  const useModeTargets = Boolean(modeCount || entwineModeTargets || pawprintModeTargets)
  let opponentModeChooserSeatId
  if (definition.traits?.opponentChoosesMode === true || definition.opponentChoosesMode === true) {
    const chosenOpp = Number.isSafeInteger(choices.modeChooserSeatId)
      ? seats.find((s) => s.id === choices.modeChooserSeatId && s.id !== actorSeatId && s.resumeToken && !s.isEliminated)
      : seats.find((s) => s.id !== actorSeatId && s.resumeToken && !s.isEliminated)
    if (!chosenOpp) return { ok: false, error: 'Choose an opponent to choose the mode for this spell.' }
    opponentModeChooserSeatId = chosenOpp.id
  }
  if (useModeTargets) {
    // CC1: more modes when a condition holds as the spell is cast ("if you control a commander").
    // KW2: "if this spell was cast using teamwork, choose both instead" reads the costs chosen for it.
    const paidNow = modeCount?.moreIf?.condition.costPaid
    const moreModes = Boolean(modeCount?.moreIf
      && (paidNow !== undefined ? paidNow === 'teamwork' && teamworkCardIds.length > 0 || paidNow === 'bargain' && choices.bargainSacrificeCardId !== undefined
        || Array.isArray(choices.costs?.optional) && choices.costs.optional.includes(paidNow)
        : evaluateSourceCondition(modeCount.moreIf.condition, seats, turnState, actorSeatId, cardId)))
    // B27: entwined, every mode ("Choose two — ... Entwine {3} (Choose all if you pay the entwine cost.)").
    const maxModes = !modeCount || entwined ? modes.length : moreModes ? modeCount.moreIf.max : modeCount.max
    // B5: "choose both instead" raises the least number too.
    const minModes = !modeCount || entwined ? modes.length : moreModes ? modeCount.moreIf.min ?? modeCount.min : modeCount.min
    if (!pawprintModeTargets && (chosenModeIndexes.length < minModes || chosenModeIndexes.length > maxModes)) {
      return { ok: false, error: `Choose ${minModes === maxModes ? minModes
        : `${minModes} to ${maxModes}`} modes.` }
    }
    const timesChosen = new Map()
    for (const index of chosenModeIndexes) {
      const declared = (modes[index].instructions ?? []).filter((instruction) => instruction?.type === 'effectProgram')
        .flatMap((instruction) => instruction.targets ?? [])[0]
      // A mode chosen more than once names its targets as a list, in order.
      const count = chosenModeIndexes.filter((chosen) => chosen === index).length
      const time = timesChosen.get(index) ?? 0
      timesChosen.set(index, time + 1)
      const listed = choices.modeTargets?.[index]
      if (count > 1 && listed !== undefined && (!Array.isArray(listed) || listed.length !== count)) {
        return { ok: false, error: 'Choose one target for each time a mode is chosen.' }
      }
      if (count === 1 && Array.isArray(listed)) return { ok: false, error: 'Choose one target of the right kind for each chosen mode.' }
      let given = count > 1 ? listed?.[time] : listed
      // RV45: a mode's spell-or-permanent target, offered as the client asks.
      if (count === 1 && spellOrPermanentTarget(declared) && (given?.targetGroups !== undefined || given === undefined && choices.askTargetGroups === true)) {
        const asked = singleTargetGroup(seats, turnState, declared, given?.targetGroups ?? [],
          (target) => isLegalTarget(seats, turnState, target, actorSeatId, sourceWithAnnouncedX(card, choices.xValue)))
        if (!asked.target) return { ok: false, error: asked.error ?? 'Choose the target of this mode.',
          ...(asked.choice ? { targetGroupChoice: { ...asked.choice, modeIndex: index, modeLabel: modes[index].label } } : {}) }
        given = asked.target.cardId !== undefined ? { targetCardId: asked.target.cardId } : { stackObjectId: asked.target.stackObjectId }
      }
      // B5: a mode whose targets are target groups ("Target player shuffles up to three target cards from their graveyard"):
      // named as `modeTargets[index].targetGroups` (engine/target-groups.mjs).
      const modeGroupDeclarations = count === 1 ? targetGroupDeclarations((modes[index].instructions ?? [])
        .filter((instruction) => instruction?.type === 'effectProgram').flatMap((instruction) => instruction.targets ?? [])) : null
      if (modeGroupDeclarations) {
        if (given !== undefined && (typeof given !== 'object' || given === null || Object.keys(given).some((key) => key !== 'targetGroups'))) {
          return { ok: false, error: 'Choose the targets of this mode as target groups.' }
        }
        const nextGroup = choices.askTargetGroups !== true ? null : nextSpellTargetGroup(seats, turnState, modeGroupDeclarations, given?.targetGroups ?? [],
          (target) => isLegalTarget(seats, turnState, target, actorSeatId, sourceWithAnnouncedX(card, choices.xValue)), { xValue: choices.xValue })
        if (nextGroup) return { ok: false, error: nextGroup.error ?? 'Choose the targets of this mode.',
          ...(nextGroup.choice ? { targetGroupChoice: { ...nextGroup.choice, modeIndex: index, modeLabel: modes[index].label } } : {}) }
        const modeGroups = chooseTargetGroups(seats, modeGroupDeclarations, given?.targetGroups ?? [],
          (target) => isLegalTarget(seats, turnState, target, actorSeatId, sourceWithAnnouncedX(card, choices.xValue)), { xValue: choices.xValue })
        if (modeGroups.error) return { ok: false, error: modeGroups.error }
        modeTargets.push({ index, groups: modeGroups.groups })
        continue
      }
      // RV45: a mode whose target the client didn't choose (an entwined spell, a mode of two targets) is offered the same way.
      if (declared && count === 1 && (given?.targetGroups !== undefined || given === undefined && choices.askTargetGroups === true)) {
        const modeX = Number.isSafeInteger(choices.xValue) && choices.xValue >= 0 ? choices.xValue : 0
        const offered = offerDeclaredTargets(seats, turnState, declaredTargetsOf(modes[index].instructions).map((d) =>
            Number.isSafeInteger(opponentModeChooserSeatId) ? { ...d, requireControllerSeatId: opponentModeChooserSeatId } : d), given?.targetGroups ?? [],
          (target) => isLegalTarget(seats, turnState, target, actorSeatId, sourceWithAnnouncedX(card, choices.xValue)), { xValue: choices.xValue,
            countLimit: (declaration) => countedTargetLimit(seats, turnState, { kind: 'spell', controllerSeatId: actorSeatId, sourceCardId: card.id,
              cardSnapshot: { ...card, spellXValue: modeX }, xValue: modeX }, {}, declaration) })
        if (!offered.targets) return { ok: false, error: offered.error ?? 'Choose the targets of this mode.',
          ...(offered.choice ? { targetGroupChoice: { ...offered.choice, modeIndex: index, modeLabel: modes[index].label } } : {}) }
        given = offered.targets
      }
      if (!declared) {
        if (listed !== undefined) return { ok: false, error: 'That mode does not accept a target.' }
        modeTargets.push({ index })
        continue
      }
      // EB1: "up to two target creatures" in a mode: a counted card target,
      // named as a list (`targetCardIds`); the mode's effect happens once for
      // each, and each is checked on its own as the spell resolves (608.2b).
      if (Number.isSafeInteger(declared.maxTargets)) {
        const { cardId: _slot, seatId: countedSeat, minTargets: printedMin, maxTargets: printedMax, divideAmount, xTargets, onePerController,
          sameController, maxTargetsCount, ...countedRequirements } = declared
        // UX1: "up to X target ..." in a mode: the announced X, or a count as the spell is cast.
        const modeX = Number.isSafeInteger(choices.xValue) && choices.xValue >= 0 ? choices.xValue : 0
        const minTargets = xTargets === 'exactly' ? modeX : printedMin
        const maxTargets = Math.min(xTargets ? Math.min(printedMax, modeX) : printedMax, maxTargetsCount === undefined ? Number.POSITIVE_INFINITY
          : countedTargetLimit(seats, turnState, { kind: 'spell', controllerSeatId: actorSeatId, sourceCardId: card.id,
            cardSnapshot: { ...card, spellXValue: modeX }, xValue: modeX }, {}, declared))
        if (countedSeat === 'targetSeat' && _slot === undefined) {
          const seatIds = given?.targetSeatIds
          if (divideAmount !== undefined || xTargets === 'exactly' && modeX > printedMax
            || given !== undefined && (typeof given !== 'object' || given === null || !Array.isArray(seatIds)
              || Object.keys(given).some((key) => key !== 'targetSeatIds'))) {
            return { ok: false, error: 'Choose the targets of each chosen mode as a list.' }
          }
          const chosenSeatIds = seatIds ?? []
          if (!chosenSeatIds.every((id) => Number.isSafeInteger(id) && id > 0)
            || new Set(chosenSeatIds).size !== chosenSeatIds.length) {
            return { ok: false, error: 'Choose different players as this spell\'s targets.' }
          }
          if (chosenSeatIds.length < minTargets || chosenSeatIds.length > maxTargets) {
            return { ok: false, error: `This mode needs ${minTargets === maxTargets ? minTargets
              : `${minTargets} to ${maxTargets}`} targets.` }
          }
          const countedSeats = chosenSeatIds.map((seatId) => ({ ...countedRequirements, seatId }))
          if (!countedSeats.every((target) => isLegalTarget(seats, turnState, target, actorSeatId, sourceWithAnnouncedX(card, choices.xValue)))) {
            return { ok: false, error: 'That is not a legal target for this spell.' }
          }
          modeTargets.push({ index, counted: countedSeats })
          continue
        }
        const ids = given?.targetCardIds
        if (countedSeat !== undefined || divideAmount !== undefined || xTargets === 'exactly' && modeX > printedMax
          || given !== undefined && (typeof given !== 'object' || given === null || !Array.isArray(ids)
            || Object.keys(given).some((key) => key !== 'targetCardIds'))) {
          return { ok: false, error: 'Choose the targets of each chosen mode as a list.' }
        }
        const chosenIds = ids ?? []
        if (!chosenIds.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 64)
          || new Set(chosenIds).size !== chosenIds.length) {
          return { ok: false, error: 'Choose different objects as this spell\'s targets.' }
        }
        if (chosenIds.length < minTargets || chosenIds.length > maxTargets) {
          return { ok: false, error: `This mode needs ${minTargets === maxTargets ? minTargets
            : `${minTargets} to ${maxTargets}`} targets.` }
        }
        const counted = chosenIds.map((cardId) => ({
          ...countedRequirements,
          ...(Number.isSafeInteger(opponentModeChooserSeatId) ? { requireControllerSeatId: opponentModeChooserSeatId } : {}),
          cardId,
        }))
        if (!counted.every((target) => isLegalTarget(seats, turnState, target, actorSeatId, sourceWithAnnouncedX(card, choices.xValue)))) {
          return { ok: false, error: 'That is not a legal target for this spell.' }
        }
        if (onePerController === true && !targetsHaveDistinctControllers(seats, chosenIds)) {
          return { ok: false, error: 'Choose no more than one target per player.' }
        }
        if (sameController === true && !targetsShareController(seats, chosenIds)) {
          return { ok: false, error: "Choose targets from a single player's cards." }
        }
        modeTargets.push({ index, counted: withChosenControllers(seats, declared, counted) })
        continue
      }
      const { cardId: declaredCard, seatId: declaredSeat, stackObjectId: declaredStack, ...requirements } = declared
      const named = [typeof given?.stackObjectId === 'string', typeof given?.targetCardId === 'string',
        Number.isSafeInteger(given?.targetSeatId)].filter(Boolean).length
      const target = named !== 1 ? null
        : typeof given.stackObjectId === 'string' && declaredStack === 'targetStackObjectId'
          ? { ...requirements, stackObjectId: given.stackObjectId }
          : typeof given.targetCardId === 'string' && declaredCard === 'targetCard'
            ? { ...requirements, cardId: given.targetCardId }
            : Number.isSafeInteger(given.targetSeatId) && declaredSeat === 'targetSeat'
              ? { ...requirements, seatId: given.targetSeatId } : null
      if (!target) return { ok: false, error: 'Choose one target of the right kind for each chosen mode.' }
      if (!isLegalTarget(seats, turnState, target, actorSeatId, sourceWithAnnouncedX(card, choices.xValue))) {
        return { ok: false, error: 'That is not a legal target for this spell.' }
      }
      // V1: a mode of two card targets (`targetCard` and `secondTargetCard`, as a mode of a spell without a mode count): the second is named
      // beside the first (`modeTargets[index].secondTargetCardId`) and must be a different legal card.
      const declaredSecond = (modes[index].instructions ?? []).filter((instruction) => instruction?.type === 'effectProgram')
        .flatMap((instruction) => instruction.targets ?? [])[1]
      if (declaredSecond?.cardId === 'secondTargetCard' || declaredSecond?.seatId === 'secondTargetSeat') {
        const { cardId: _secondSlot, seatId: _secondSeat, ...secondRequirements } = declaredSecond
        // B5: or a player (`modeTargets[index].secondTargetSeatId`): "Target player gains 3 life", "any other target".
        const second = declaredSecond.cardId === 'secondTargetCard' && typeof given?.secondTargetCardId === 'string' && given.secondTargetCardId !== target.cardId
          ? { ...secondRequirements, cardId: given.secondTargetCardId }
          : declaredSecond.seatId === 'secondTargetSeat' && Number.isSafeInteger(given?.secondTargetSeatId)
            && !(secondRequirements.requireDifferentTarget === true && given.secondTargetSeatId === target.seatId)
            ? { ...secondRequirements, seatId: given.secondTargetSeatId } : null
        if (!second || !isLegalTarget(seats, turnState, second, actorSeatId, sourceWithAnnouncedX(card, choices.xValue))) {
          return { ok: false, error: 'Choose a different legal second target for this mode.' }
        }
        modeTargets.push({ index, target, second })
        continue
      }
      modeTargets.push({ index, target })
    }
  }
  const modeTargetList = modeTargets.flatMap(({ target, counted, second, groups }) => groups ? groups.flatMap((group) => group.targets)
    : counted ?? (target ? (second ? [target, second] : [target]) : []))
  Object.assign(ctx, { chosenModeIndexes, hasModeCountEqualsX, isPawprintSpell, modeCount, modeTargetList,
    modeTargets, opponentModeChooserSeatId, useModeTargets })
}
