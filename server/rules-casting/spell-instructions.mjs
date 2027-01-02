import { CIPHER_ENCODE_PROGRAM, keywordEntryAmount } from '../card-rules.mjs'
import { splitPerTargetInstruction, untargetedRemainder } from '../engine/common-programs.mjs'
import { getDevourSpec } from '../engine/domains/combat-runtime.mjs'
import { awakenInstruction, giftInstruction } from '../engine/spell-cast-helpers.mjs'
import { fillTargetGroupSlots } from '../engine/target-groups.mjs'
import { isValidRuleInstruction } from '../rules-instructions.mjs'
import { resolveInstructionTemplate } from '../rules-stack.mjs'
import {
  isDestroyCreatureInstruction,
  isDestroyPermanentInstruction,
  isExileCreatureInstruction,
  isExilePermanentInstruction,
} from '../../shared/program-inspect.ts'

function creatureEntryChoicePrograms(definition, card) {
  const programs = []
  const devourSpec = getDevourSpec(card, definition)
  const amplify = definition.permanent.amplify ?? keywordEntryAmount(card, 'Amplify')
  if (devourSpec) {
    programs.push({ type: 'effectProgram', label: 'Devour', program: [
      { do: 'chooseObjects', chooser: 'you', from: { ...devourSpec.filter, controller: 'you', canBeSacrificed: true }, min: 0, max: 100,
        bind: 'devoured', prompt: `Devour ${devourSpec.x ? 'X' : devourSpec.amount}: sacrifice any number of permanents.` },
      { op: 'mark', mark: 'devourChosen', cardsFrom: 'devoured' },
    ] })
  }
  if (Number.isSafeInteger(definition.permanent.tribute) && definition.permanent.tribute > 0) {
    const paid = (value) => ({ op: 'mark', mark: 'tributeDecided', data: { paid: value } })
    programs.push({ type: 'effectProgram', label: 'Tribute', program: [
      { do: 'if', condition: { playerExists: 'opponents' },
        then: [
          { do: 'choosePlayer', chooser: 'you', from: 'opponents', bind: 'tributeChooser',
            prompt: 'Choose an opponent for Tribute.' },
          { do: 'may', chooser: { binding: 'tributeChooser' },
            prompt: `Tribute ${definition.permanent.tribute}: put ${definition.permanent.tribute} +1/+1 counter${definition.permanent.tribute === 1 ? '' : 's'} on the entering creature?`,
            yesLabel: 'Put the counters', noLabel: 'Decline', then: [paid(true)], else: [paid(false)] },
        ],
        else: [paid(false)] },
    ] })
  }
  if (Number.isSafeInteger(amplify) && amplify > 0) {
    programs.push({ type: 'effectProgram', label: 'Amplify', program: [
      { do: 'chooseObjects', chooser: 'you', min: 0, max: 100, bind: 'revealed',
        from: { cards: { player: 'you', zones: [{ zone: 'hand',
          where: { types: ['Creature'], sharesCreatureTypeWithSource: true } }] } },
        prompt: `Amplify ${amplify}: reveal any number of creature cards that share a creature type with it.` },
      { op: 'mark', mark: 'amplifyChosen', cardsFrom: 'revealed' },
    ] })
  }
  if (definition.permanent.riot === true) {
    programs.push({ type: 'effectProgram', label: 'Riot', program: [
      { do: 'chooseOption', chooser: 'you', bind: 'riot', prompt: 'Riot: choose a +1/+1 counter or haste.',
        from: { values: [{ value: 'counter', label: 'A +1/+1 counter' }, { value: 'haste', label: 'Haste' }] } },
      { do: 'if', condition: { chosen: 'riot', value: 'counter' },
        then: [{ op: 'mark', mark: 'riotChosen', data: { choice: 'counter' } }],
        else: [{ op: 'mark', mark: 'riotChosen', data: { choice: 'haste' } }] },
    ] })
  }
  return programs
}

export function buildCastSpellInstructions(ctx) {
  const { activeInstructions, actorSeatId, awakenTarget, awakened, bargainSacrifice, card, cardHasKeyword,
    castZone, chosenModeIndexes, cleaved, countedSecondCardTargets, countedSecondSeatTarget, countedTarget,
    countedTargetIds, countedTargetList, countedTargetSeatIds, definition, disguised, division, fused,
    giftPromised, giftTargetSeatId, modeTargets, modes, morphed, multikickerCount, opponentModeChooserSeatId,
    pairedTargetList, spellPermanentType, spliceCards, targetCardId, targetGroupList, targetSeatId, targets,
    useModeTargets, anyKickerPaid } = ctx
  const kickerInstructions = anyKickerPaid && definition.traits?.kickedAnyTarget !== true ? definition.effects.kicker ?? [] : []
  if (!Array.isArray(kickerInstructions)) {
    return { ok: false, error: 'This spell has an invalid Kicker effect definition.' }
  }
  const bargainInstructions = bargainSacrifice
    ? definition.effects.bargain ?? activeInstructions
    : activeInstructions
  if (!Array.isArray(bargainInstructions)) {
    return { ok: false, error: 'This spell has an invalid Bargain effect definition.' }
  }
  const chosenModeInstructions = chosenModeIndexes.flatMap((index, position) => {
    const instructions = Array.isArray(modes[index]?.instructions) ? modes[index].instructions : []
    if (!useModeTargets) return instructions
    if (modeTargets[position]?.groups) {
      return instructions.map((instruction) => fillTargetGroupSlots(resolveInstructionTemplate(instruction, actorSeatId), modeTargets[position].groups))
    }
    const target = modeTargets[position]?.target
    const counted = modeTargets[position]?.counted
    if (counted) {
      return instructions.flatMap((instruction) => {
        if (instruction?.type !== 'effectProgram' || !instruction.targets?.some((declared) => declared.maxTargets !== undefined)) {
          return [resolveInstructionTemplate(instruction, actorSeatId, undefined,
            Number.isSafeInteger(opponentModeChooserSeatId) ? { seatId: opponentModeChooserSeatId } : {},
            undefined, opponentModeChooserSeatId)]
        }
        const single = { ...instruction, targets: instruction.targets
          .map(({ minTargets: _min, maxTargets: _max, divideAmount: _amount, xTargets: _x, onePerController: _onePer, sameController: _same, ...declared }) => declared) }
        const modalBatchId = counted.length > 1 ? `modal-counted-${position}-${Math.random().toString(36).slice(2, 8)}` : undefined
        return counted.map((chosen) => ({
          ...resolveInstructionTemplate(single, actorSeatId, undefined, {}, chosen.cardId, undefined),
          ...(modalBatchId ? { simultaneousBatchId: modalBatchId } : {}),
        }))
      })
    }
    const second = modeTargets[position]?.second
    return instructions.map((instruction) => {
      const resolved = resolveInstructionTemplate(instruction, actorSeatId, target?.stackObjectId, {}, target?.cardId, target?.seatId)
      if (second && resolved?.type === 'effectProgram' && resolved.secondTargetCardId === 'secondTargetCard') resolved.secondTargetCardId = second.cardId
      if (second && Number.isSafeInteger(second.seatId) && resolved?.type === 'effectProgram') {
        if (resolved.secondTargetCardId === 'secondTargetCard') delete resolved.secondTargetCardId
        if (resolved.secondTargetSeatId === 'secondTargetSeat' || resolved.secondTargetSeatId === undefined) resolved.secondTargetSeatId = second.seatId
        resolved.targetGroups = true
      }
      return resolved
    })
  })
  const giftInstructions = giftPromised && definition.castOptions.gift.timing === 'beforeEffects'
    ? [giftInstruction(definition.castOptions.gift.kind, giftTargetSeatId, definition.castOptions.gift.tokenName, definition.castOptions.gift.tapped)]
    : []
  const awakenInstructions = awakened
    ? [awakenInstruction(awakenTarget?.cardId ?? targetCardId, definition.castOptions.awakenAmount)]
    : []
  const spellInstructionTemplates = (morphed || disguised) ? [] : [
    ...(spellPermanentType === 'creature' ? creatureEntryChoicePrograms(definition, card) : []),
    ...(definition.permanent.moxDiamondEntryReplacement
      ? [{ type: 'effectProgram', program: [
        { do: 'chooseOption', chooser: 'you', bind: 'discardedLand', prompt: 'Mox Diamond: you may discard a land card.',
          from: { cards: { player: 'you', zones: [{ zone: 'hand', where: { typeLineHas: 'Land' } }], decline: 'Decline' } } },
        { do: 'if', condition: { bound: 'discardedLand' },
          then: [{ op: 'mark', mark: 'discardedFromHand', cardFrom: 'discardedLand' },
            { op: 'mark', mark: 'moxDiamondEntry', value: 'kept' }],
          else: [{ op: 'mark', mark: 'moxDiamondEntry', value: 'declined' }] }] }]
      : []),
    ...giftInstructions,
    ...(modes.length > 0 ? chosenModeInstructions : cleaved ? definition.effects.cleave : bargainInstructions),
    ...awakenInstructions,
    ...(fused ? definition.effects.fuse : []),
    ...kickerInstructions,
    ...Array.from({ length: multikickerCount }, () => definition.effects.multikicker ?? []).flat(),
    ...spliceCards.flatMap(({ definition: spliceDefinition, target, card: spliceCard }) => target
      ? spliceDefinition.effect.map((instruction) => ({ ...instruction, splicedFrom: spliceCard.name })) : spliceDefinition.effect),
    ...(definition.cipher === true && castZone !== 'copy'
      ? [{ type: 'effectProgram', program: structuredClone(CIPHER_ENCODE_PROGRAM) }]
      : []),
  ]
  const spellInstructions = spellInstructionTemplates
    .flatMap((instruction) => {
      if (instruction?.splicedFrom !== undefined) return [resolveInstructionTemplate(instruction, actorSeatId, undefined, {}, undefined, undefined)]
      if (targetGroupList && instruction?.type === 'effectProgram' && Array.isArray(instruction.targets) && instruction.targets.length > 0) {
        return [fillTargetGroupSlots(resolveInstructionTemplate(instruction, actorSeatId), targetGroupList)]
      }
      if (countedTarget && instruction?.type === 'effectProgram'
        && instruction.secondTargetCardIds !== 'secondTargetCards'
        && instruction.targets?.some((target) => target.maxTargets !== undefined)) {
        const single = { ...instruction, targets: instruction.targets
          .map(({ minTargets: _min, maxTargets: _max, divideAmount: _amount, xTargets: _x, onePerController: _onePer, sameController: _same, maxTotalManaValue: _total, maxTotalPower: _totalPower, kickedTargets: _kicked, kickedMinTargets: _kickedMin, ...target }) => target) }
        if (single.targetCardIds === 'targetCards') {
          return [{
            ...resolveInstructionTemplate(single, actorSeatId),
            targetCardIds: [...countedTargetIds],
            ...(single.targetSeatIds === 'targetSeats' ? { targetSeatIds: [...countedTargetSeatIds] } : {}),
            ...(division.length ? { divisions: [...division] } : {}),
          }]
        }
        if (countedTargetList.length === 0) return [resolveInstructionTemplate(untargetedRemainder(single), actorSeatId)]
        const split = countedTargetList.length > 1 ? splitPerTargetInstruction(single) : { before: [], each: single, after: [] }
        const untargeted = (parts) => parts.map((part) => resolveInstructionTemplate(part, actorSeatId))
        return [...untargeted(split.before), ...countedTargetList.map((chosen, index) => ({
          ...resolveInstructionTemplate(split.each, actorSeatId, targets.stackObjectId, {}, chosen.cardId, chosen.seatId),
          ...(division.length ? { dividedAmount: division[index] } : {}),
        })), ...untargeted(split.after)]
      }
      const resolved = resolveInstructionTemplate(
        instruction,
        actorSeatId,
        targets.stackObjectId,
        {},
        targetCardId,
        targetSeatId,
      )
      if (countedSecondSeatTarget && resolved?.type === 'effectProgram' && resolved.secondTargetSeatId === 'secondTargetSeat') {
        return [{ ...resolved, secondTargetSeatId: countedSecondSeatTarget.seatId }]
      }
      if (countedSecondCardTargets.length > 0 && resolved?.type === 'effectProgram' && resolved.secondTargetCardIds === 'secondTargetCards') {
        return [{ ...resolved, secondTargetCardIds: countedSecondCardTargets.map((t) => t.cardId) }]
      }
      if (pairedTargetList && resolved?.type === 'effectProgram') {
        const [first, second, third] = pairedTargetList
        if (resolved.targetCardId === 'thirdTargetCard' || resolved.targetSeatId === 'thirdTargetSeat') {
          if (!third) return []
          if (resolved.targetCardId === 'thirdTargetCard') delete resolved.targetCardId
          if (resolved.targetSeatId === 'thirdTargetSeat') delete resolved.targetSeatId
          if (third.cardId !== undefined) resolved.targetCardId = third.cardId
          else resolved.targetSeatId = third.seatId
          return [resolved]
        }
        if (!first && (instruction.targetCardId === 'targetCard' || instruction.targetSeatId === 'targetSeat'
          || instruction.secondTargetCardId === 'targetCard')) return []
        if (!second && (resolved.secondTargetCardId === 'secondTargetCard' || resolved.targetCardId === 'secondTargetCard'
          || resolved.targetSeatId === 'secondTargetSeat' || resolved.secondTargetSeatId === 'secondTargetSeat')) return []
        if (resolved.secondTargetSeatId === 'secondTargetSeat' && second.seatId !== undefined) resolved.secondTargetSeatId = second.seatId
        if (resolved.secondTargetCardId === 'secondTargetCard' && second.cardId !== undefined) {
          resolved.secondTargetCardId = second.cardId
        }
        if (resolved.secondTargetCardId !== undefined && resolved.targetSeatId === 'secondTargetSeat') {
          delete resolved.targetSeatId
          if (second.seatId !== undefined) {
            resolved.targetSeatId = second.seatId
            delete resolved.secondTargetCardId
          }
        } else if (resolved.targetCardId === 'secondTargetCard' || resolved.targetSeatId === 'secondTargetSeat') {
          if (resolved.targetCardId === 'secondTargetCard') delete resolved.targetCardId
          if (resolved.targetSeatId === 'secondTargetSeat') delete resolved.targetSeatId
          if (second.cardId !== undefined) resolved.targetCardId = second.cardId
          else resolved.targetSeatId = second.seatId
        }
      }
      return [resolved]
    })
  const permanentTargetFilter = spellInstructions
    .find((instruction) =>
      isDestroyPermanentInstruction(instruction) || isExilePermanentInstruction(instruction))?.targetFilter
    ?? (definition.permanent?.aura === true ? definition.target.permanentFilter : undefined)
  const creatureTargetInstruction = spellInstructions.find((instruction) =>
    isDestroyCreatureInstruction(instruction) || isExileCreatureInstruction(instruction))
  const creatureTargetFilter = creatureTargetInstruction?.targetFilter
  const creatureTargetPower = creatureTargetInstruction?.targetPower
  if (!spellInstructions.every(isValidRuleInstruction)) {
    return { ok: false, error: 'This spell has an invalid optional-cost effect.' }
  }
  if (cardHasKeyword('Cascade') && (!Number.isSafeInteger(card.cmc) || card.cmc < 0)) {
    return { ok: false, error: `${card.name} needs a numeric mana value for Cascade.` }
  }
  return {
    ok: true,
    spellInstructionTemplates,
    spellInstructions,
    permanentTargetFilter,
    creatureTargetFilter,
    creatureTargetPower,
  }
}
