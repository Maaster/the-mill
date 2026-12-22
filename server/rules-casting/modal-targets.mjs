import {
  declaredTargetsOf,
  targetsHaveDistinctControllers,
  targetsShareController,
  withChosenControllers,
} from '../rules-stack/declared-targets.mjs'
import { nextSpellTargetGroup, offerDeclaredTargets, singleTargetGroup } from '../engine/target-group-choice.mjs'
import { countedTargetLimit } from '../engine/quantities.mjs'
import { chooseTargetGroups, targetGroupDeclarations } from '../engine/target-groups.mjs'
import { validatePawprintModes } from '../engine/domains/ability-grants-and-emblems.mjs'
import { entwinesModeTargets } from '../engine/keyword-action-costs.mjs'
import { spellOrPermanentTarget } from '../engine/modal-and-spell-targets.mjs'
import { evaluateSourceCondition } from '../rules-characteristics.mjs'
import { isLegalTarget, sourceWithAnnouncedX } from '../rules-targeting.mjs'

export function resolveModeTargets(ctx) {
  const { actorSeatId, card, cardHasKeyword, cardId, choices, definition, effectCastOffer, entwined,
    hasSpree, hasTiered, modes, seats, teamworkCardIds, turnState, usesPawprintModeTargets } = ctx
  const modeIndexes = choices.modeIndexes ?? []
  // CM2: "You may choose the same mode more than once" (700.2d). P6.3D/F: Pawprint modes (CR 700.2h) & X modes.
  const pawprintBudget = definition.traits?.pawprintBudget ?? definition.pawprintBudget
  const isPawprintSpell = Number.isSafeInteger(pawprintBudget)
  const repeatableModes = definition.modeCount?.repeat === true
    || definition.traits?.modeCountEqualsX === true
    || isPawprintSpell
  if (!Array.isArray(modeIndexes) || modeIndexes.length > 10
    || !repeatableModes && new Set(modeIndexes).size !== modeIndexes.length
    || modeIndexes.some((index) => !Number.isSafeInteger(index) || index < 0 || index >= modes.length)) {
    return { ok: false, error: 'Choose valid, distinct spell modes.' }
  }
  if (isPawprintSpell) {
    const pawCheck = validatePawprintModes(modes, modeIndexes, pawprintBudget)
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
  const hasModeCountEqualsX = definition.traits?.modeCountEqualsX === true
  const chosenModeIndexes = entwined ? modes.map((_, index) => index)
    : (modeCount || isPawprintSpell || hasModeCountEqualsX) ? [...modeIndexes].sort((left, right) => left - right) : modeIndexes
  if (hasModeCountEqualsX) {
    const wantX = effectCastOffer?.free === true ? 0 : (choices.xValue ?? 0)
    if (chosenModeIndexes.length !== wantX) {
      return { ok: false, error: `Choose exactly ${wantX} mode(s) for X = ${wantX}.` }
    }
  }
  if (isPawprintSpell) {
    const spentPawprints = chosenModeIndexes.reduce((sum, idx) => sum + (modes[idx]?.pawprintCost ?? modes[idx]?.pawprints ?? 1), 0)
    if (chosenModeIndexes.length === 0 || spentPawprints > pawprintBudget) {
      return { ok: false, error: `Choose modes totaling at least 1 and at most ${pawprintBudget} {P}.` }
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
