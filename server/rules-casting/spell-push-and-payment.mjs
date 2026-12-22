import { cardHasRule, CIPHER_ENCODE_PROGRAM, keywordEntryAmount } from '../card-rules.mjs'
import { withChosenControllers } from '../rules-stack/declared-targets.mjs'
import { triggeredAbility } from '../engine/ability-builders.mjs'
import { splitPerTargetInstruction, untargetedRemainder } from '../engine/common-programs.mjs'
import { payCostParts } from '../engine/costs.mjs'
import { cardHasEffectiveMadness, controlsArtifactManaSplitSecond, snapshotConvokingCreature } from '../engine/domains/casting-and-spells.mjs'
import { isModifiedPermanentForSeat, markAuguryCardTypeUsed } from '../engine/domains/choices-and-players.mjs'
import { getDevourSpec } from '../engine/domains/combat-runtime.mjs'
import { nextCastSpellOrderThisTurn } from '../engine/domains/trigger-and-counter-statics.mjs'
import { consumeSoulfireNextSpellToHand } from '../engine/domains/zone-statics-and-locks.mjs'
import { evidenceCollectedEvents } from '../engine/exile-and-escape-helpers.mjs'
import { awakenInstruction, giftInstruction, isAwakenInstruction, isGiftInstruction } from '../engine/spell-cast-helpers.mjs'
import { endEffectsUntilCastFromExile } from '../engine/mana-ability-helpers.mjs'
import { isFaceDownPermanent } from '../engine/object-characteristics.mjs'
import { evaluateCondition } from '../engine/quantities.mjs'
import { removeSeatSideboardCard } from '../engine/sideboard.mjs'
import { fillTargetGroupSlots } from '../engine/target-groups.mjs'
import { useGraveyardCastStatic } from './graveyard-cast-statics.mjs'
import { isPermanentCard } from '../rules-state/graveyard-entries.mjs'
import { putCardIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { shuffleCards } from '../table/library-actions.mjs'
import { manaSpentRecord, recordProvenanceManaSpent } from '../rules-mana/mana-spent.mjs'
import { modalBackView } from '../faces/modal-faces.mjs'
import { consumePlayerEffects } from '../rules-state/player-effects.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasLostAllAbilities,
  isCreature,
  isSeatCommanderCard,
} from '../rules-characteristics.mjs'
import { isValidRuleInstruction } from '../rules-instructions.mjs'
import { spendManaPayment } from '../rules-mana.mjs'
import { putObjectOnStack, resolveInstructionTemplate } from '../rules-stack.mjs'
import {
  countBattlefieldExit,
  markCardDiscardedThisTurn,
  markSeatLostLifeThisTurn,
  sacrificePermanentForRules,
} from '../rules-state.mjs'
import {
  isDestroyCreatureInstruction,
  isDestroyPermanentInstruction,
  isExileCreatureInstruction,
  isExilePermanentInstruction,
} from '../../shared/program-inspect.ts'
import { movePermanentForRules } from '../rules-state/rules-zone-moves.mjs'
import { isTransformingCard, transformedView } from '../faces/transform.mjs'
import { OFFER_ZONE_COUNT_FIELDS } from './shared.mjs'
import { consumeCastPermissionsAndRecordSpellCast } from './cast-permissions.mjs'

function creatureEntryChoicePrograms(definition, card) {
  const programs = []
  // Devour and Amplify N: the definition's, or the catalog keyword's (KV1); P6.3B: Devour [quality] / Devour X.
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

export function placeSpellOnStackAndPayCosts(ctx) {
  const { activeFreeCastStatic, activeInstructions, actorSeatId, additionalSacrifice,
    additionalSacrificeCardId, adventureFaceIndex, altCostXValue, anyKickerPaid, artifactSpellCostReductions,
    assistContributions, auguryAvailableTypes, auguryGroupId, awakenTarget, awakened, bargainSacrifice,
    bargainSacrificeCardId, beamMeUpReturnCardId, beamMeUpReturned, bestowing, blitzed,
    bolasCitadelLifePayment, borderpostLand, boughtBack, card, cardGraveyardCastPermission, cardHasKeyword,
    cardId, castFaceTypeLine, castTimeCreatureType, castTransformedFace, castZone, castsPrepareCopy,
    casualtySacrifice, casualtySacrificeCardId, chainerGraveyardEffect, choices, chorusExtraMana,
    chosenAdditionalCostPower, chosenAlternativeCost, chosenModeIndexes, cleaved, conspireCreatures,
    convokeTappedCards, costChoices, costParts, countedSecondCardTargets, countedSecondSeatTarget,
    countedTarget, countedTargetIds, countedTargetList, countedTargetSeatIds, courtFreeExilePlay,
    darksteelMonolithSource, dashed, declaredStackTarget, definition, delveCardIds, discardCardId, disguised,
    division, dreamHallsDiscardCard, effectCastOffer, effectCostIncreases, effectCostReductions,
    effectSpellKeywordEffects, emergeSacrifice, emergeSacrificeCardId, emergeSacrificedToughness, emerged,
    escapeCardIds, evoked, exileIndex, explorationBroodshipLand, explorationBroodshipSacrificeLandCardId,
    explorationBroodshipSource, flashEffects, foretellXValue, freerunning, frontTypeLine, fused,
    giftPromised, giftTargetSeatId, grantedWarp, graveyardCastZones, graveyardIndex, graveyardOwner,
    handIndex, handOwner, harmonizeTapped, impendingPaid, indomitableGraveyardCastPermission,
    isGraveyardCast, isPanglacialCast, kicked, kickerXValue, landImpulseCastCount, landImpulseCastCountKey,
    landImpulseExileLocation, landImpulsePermission, libraryTopIndex, lifeCostParts, manaValueAsCast,
    modalBackFace, modalSpellFace, modeTargetList, modeTargets, modes, morphed, multikickerCount, mutating,
    nextSpellAffinityPermission, nextSpellAnyTypeManaPermission, nextSpellConvokePermission,
    nextSpellFlashPermission, nextSpellImprovisePermission, nextSpellUncounterablePermission,
    offerEnergyCost, offerIsCommand, offerOwner, offerZoneCards, offerZoneIndex, offeringSacrifice,
    offeringSacrificeCardId, offspringPaid, opponentLibraryTopOwner, opponentModeChooserSeatId,
    osteomancerGraveyardCast, paidCostObjectCount, paidOptionalCosts, pairedTargetList, payment,
    paysFlashCleanupSacrifice, phyrexianLifePayment, phyrexianLifeSymbolsPaid, prototyped, prowled,
    ravenousXValue, readAheadChapter, repeatableCheck, seat, seats, selfCastZonePermission,
    sideboardPlayerEffect, sneakAttack, sneakReturnCardId, sneaked, solarArraySunburst,
    soulBurnBlackSpentOnX, sourceZone, spectacled, spellCast, spellCastCharacteristics, spellCastOrigin,
    spellPermanentType, spellXValue, spliceCards, splitHalfManaValue, squadCount, staticExilePlay,
    staticGrantedSpellKeywords, staticGraveyardCast, staticSideboardCast, surged, tappedCards, targetCardId,
    targetGroupList, targetKind, targetSeatId, targets, taxLifePayment, teamworkTappedCards,
    topOfLibraryCastGrant, turnState, useModeTargets, vengeanceSpellFace, warped, webSlinging, zoneCard } = ctx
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
    // B5: a mode's target groups fill its programs' slots.
    if (modeTargets[position]?.groups) {
      return instructions.map((instruction) => fillTargetGroupSlots(resolveInstructionTemplate(instruction, actorSeatId), modeTargets[position].groups))
    }
    const target = modeTargets[position]?.target
    const counted = modeTargets[position]?.counted
    // EB1: a counted target in a mode: its instruction once per chosen target.
    if (counted) {
      return instructions.flatMap((instruction) => {
        if (instruction?.type !== 'effectProgram' || !instruction.targets?.some((declared) => declared.maxTargets !== undefined)) {
          return [resolveInstructionTemplate(instruction, actorSeatId, undefined,
            Number.isSafeInteger(opponentModeChooserSeatId) ? { seatId: opponentModeChooserSeatId } : {},
            undefined, opponentModeChooserSeatId)]
        }
        const single = { ...instruction, targets: instruction.targets
          .map(({ minTargets: _min, maxTargets: _max, divideAmount: _amount, xTargets: _x, onePerController: _onePer, sameController: _same, ...declared }) => declared) }
        return counted.map((chosen) => resolveInstructionTemplate(single, actorSeatId, undefined, {}, chosen.cardId, undefined))
      })
    }
    const second = modeTargets[position]?.second
    return instructions.map((instruction) => {
      const resolved = resolveInstructionTemplate(instruction, actorSeatId, target?.stackObjectId, {}, target?.cardId, target?.seatId)
      // V1: the second target of a two-target mode fills its own slot.
      if (second && resolved?.type === 'effectProgram' && resolved.secondTargetCardId === 'secondTargetCard') resolved.secondTargetCardId = second.cardId
      // B5: a player as the second target: its seat slot, each target checked on its own as the spell resolves (608.2b).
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
    // Mox Diamond: you may discard a land card; if you don't, it goes to the graveyard.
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
    // A cipher spell represented by a card (not a copy) may be encoded (702.99a).
    ...(definition.cipher === true && castZone !== 'copy'
      ? [{ type: 'effectProgram', program: structuredClone(CIPHER_ENCODE_PROGRAM) }]
      : []),
  ]
  const spellInstructions = spellInstructionTemplates
    .flatMap((instruction) => {
      // PO1: a spliced instruction's target is chosen after the cast.
      if (instruction?.splicedFrom !== undefined) return [resolveInstructionTemplate(instruction, actorSeatId, undefined, {}, undefined, undefined)]
      // B5: each target group fills its own slot or list slot.
      if (targetGroupList && instruction?.type === 'effectProgram' && Array.isArray(instruction.targets) && instruction.targets.length > 0) {
        return [fillTargetGroupSlots(resolveInstructionTemplate(instruction, actorSeatId), targetGroupList)]
      }
      if (countedTarget && instruction?.type === 'effectProgram'
        && instruction.secondTargetCardIds !== 'secondTargetCards'
        && instruction.targets?.some((target) => target.maxTargets !== undefined)) {
        const single = { ...instruction, targets: instruction.targets
          .map(({ minTargets: _min, maxTargets: _max, divideAmount: _amount, xTargets: _x, onePerController: _onePer, sameController: _same, maxTotalManaValue: _total, maxTotalPower: _totalPower, kickedTargets: _kicked, kickedMinTargets: _kickedMin, ...target }) => target) }
        // A5: an instruction that explicitly takes the whole list of chosen targets (`targetCardIds: 'targetCards'`).
        if (single.targetCardIds === 'targetCards') {
          return [{
            ...resolveInstructionTemplate(single, actorSeatId),
            targetCardIds: [...countedTargetIds],
            ...(single.targetSeatIds === 'targetSeats' ? { targetSeatIds: [...countedTargetSeatIds] } : {}),
            ...(division.length ? { divisions: [...division] } : {}),
          }]
        }
        // Once per target; a divided amount gives each its share. DF2: the
        // steps without a target happen once, also with no target.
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
      // TT1: the second target fills its own slot; ST1: a chosen player
      // fills the seat slot of an instruction about the second target.
      if (pairedTargetList && resolved?.type === 'effectProgram') {
        const [first, second, third] = pairedTargetList
        // SV1: an instruction about the third target holds it in its own
        // target fields (`targetCardId: 'thirdTargetCard'` or `targetSeatId:
        // 'thirdTargetSeat'`); with no optional third target chosen it does nothing.
        if (resolved.targetCardId === 'thirdTargetCard' || resolved.targetSeatId === 'thirdTargetSeat') {
          if (!third) return []
          if (resolved.targetCardId === 'thirdTargetCard') delete resolved.targetCardId
          if (resolved.targetSeatId === 'thirdTargetSeat') delete resolved.targetSeatId
          if (third.cardId !== undefined) resolved.targetCardId = third.cardId
          else resolved.targetSeatId = third.seatId
          return [resolved]
        }
        // GT1: no optional first target was chosen: its parts do nothing.
        if (!first && (instruction.targetCardId === 'targetCard' || instruction.targetSeatId === 'targetSeat'
          || instruction.secondTargetCardId === 'targetCard')) return []
        // TQ1: no optional second target was chosen: its parts do nothing.
        if (!second && (resolved.secondTargetCardId === 'secondTargetCard' || resolved.targetCardId === 'secondTargetCard'
          || resolved.targetSeatId === 'secondTargetSeat' || resolved.secondTargetSeatId === 'secondTargetSeat')) return []
        // U2: a program that reads both target players holds the second in `secondTargetSeatId`.
        if (resolved.secondTargetSeatId === 'secondTargetSeat' && second.seatId !== undefined) resolved.secondTargetSeatId = second.seatId
        if (resolved.secondTargetCardId === 'secondTargetCard' && second.cardId !== undefined) {
          resolved.secondTargetCardId = second.cardId
        }
        // TG8: a bite to any target ("deals damage equal to its power to any
        // target"): the first target keeps the card slot; the second is a
        // card (`secondTargetCardId`) or a player (`targetSeatId`).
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
    // SN5: an Aura's "Enchant artifact [or creature]", checked again as it resolves (608.3c).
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

  const response = putObjectOnStack(seats, turnState, actorSeatId, {
    kind: 'spell',
    ...(isPanglacialCast ? { allowPendingLandcycling: true } : {}),
    sourceZone: effectCastOffer ? castZone : sourceZone,
    // EF4: the zone it was cast from, for "if this spell was cast from your
    // hand / a graveyard" (quantities.mjs castFrom); none for a copy.
    ...(castZone === 'copy' ? {} : { castFromZone: castZone === 'hand' ? 'hand'
      : castZone === 'graveyard' || graveyardCastZones.has(castZone) ? 'graveyard' : 'other' }),
    ...(castZone === 'library' || sourceZone === 'libraryTop' ? { castFromLibrary: true } : {}),
    ...(castZone === 'hand' && /\b(?:Instant|Sorcery)\b/i.test((card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0])
      && consumeSoulfireNextSpellToHand(turnState, actorSeatId) ? { returnToHandOnResolve: true } : {}),
    // P6.5F: Steer Clear ("if you controlled a Mount as you cast this spell").
    ...(definition.traits?.asCastMountCheck === true || /controlled a Mount as you cast/i.test(card.oracle_text ?? '')
      ? {
        asCastMount: (seat.battlefieldCards ?? []).some((perm) => {
          const ch = deriveCardCharacteristics(perm, turnState.continuousEffects ?? [], seats, turnState)
          const sub = String(ch.typeLine ?? perm.type_line ?? '').split(/\s+[—-]\s+/, 2)[1] ?? ''
          return ch.allCreatureTypes === true || /\bMount\b/i.test(sub)
        }),
      }
      : {}),
    ...(spellCastOrigin ? { castOriginZone: spellCastOrigin.zone, castOriginSeatId: spellCastOrigin.seatId } : {}),
    controllerSeatId: actorSeatId,
    sourceCardId: card.id,
    ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : actorSeatId,
    cardSnapshot: {
      ...(modalBackFace ? modalBackView(card) : castTransformedFace && isTransformingCard(card) ? transformedView(card) : structuredClone(card)),
      ...(splitHalfManaValue !== null ? { cmc: splitHalfManaValue, printedSpellManaValue: card.cmc } : {}),
      ...(evoked ? { evokePaid: true } : {}),
      ...(offspringPaid ? { offspringPaid: true } : {}),
      ...(kicked ? { kickerPaid: true } : {}),
      // A12: "This spell can't be copied" (rules-stack-copies.mjs).
      ...(definition.traits.cantBeCopied ? { cantBeCopied: true } : {}),
      // RV42: a kicker paid as an optional cost (`costs.optional`): a kicked spell for "whenever you cast a kicked spell".
      ...((choices.costs?.optional ?? []).some((id) => typeof id === 'string' && /^kicker/i.test(id)) ? { isKicked: true } : {}),
      ...(prototyped ? {
        prototypePaid: true,
        prototypeOriginalCharacteristics: {
          power: card.power,
          toughness: card.toughness,
          colors: Array.isArray(card.colors) ? [...card.colors] : card.colors,
          cmc: card.cmc,
        },
        power: String(definition.permanent.prototypePower),
        toughness: String(definition.permanent.prototypeToughness),
        colors: definition.permanent.prototypeColors ?? card.colors,
        cmc: Object.values(definition.castOptions.prototype).reduce((total, amount) => total + amount, 0),
      } : {}),
      ...(Number.isSafeInteger(ravenousXValue) ? { ravenousXValue } : {}),
      ...(Number.isSafeInteger(spellXValue) ? { spellXValue } : {}),
      ...(Number.isSafeInteger(kickerXValue) ? { spellXValue: kickerXValue } : {}),
      ...(Number.isSafeInteger(foretellXValue) ? { spellXValue: foretellXValue } : {}),
      ...(Number.isSafeInteger(altCostXValue) ? { spellXValue: altCostXValue } : {}),
      ...(warped && grantedWarp ? { warpedGranted: true } : {}),
      ...(multikickerCount > 0 ? { multikickerCount } : {}),
      ...(Number.isSafeInteger(readAheadChapter) ? { readAheadChapter } : {}),
      ...(giftPromised ? { giftPromised: true, giftTargetSeatId } : {}),
      ...(awakened ? { awakenPaid: true } : {}),
      ...(impendingPaid ? { impendingPaid: true, impendingAmount: definition.castOptions.impendingAmount } : {}),
      ...(morphed && cardHasKeyword('Megamorph') ? { megamorphCast: true } : {}),
      ...(bestowing ? { bestowPaid: true } : {}),
      ...(mutating ? { mutatePaid: true, mutateTop: choices.mutateTop, mutateTargetCardId: targetCardId } : {}),
      ...(sourceZone === 'harmonize' ? { harmonizePaid: true } : {}),
      ...(castTransformedFace ? { isTransformed: true } : {}),
      // B2: a modal double-faced card's instant or sorcery face isn't an Adventure.
      ...(definition.face.adventure === true ? { ...(modalSpellFace ? {} : { adventureSpell: true }),
        adventureFaceIndex } : {}),
      ...(squadCount > 0 ? { squadCount } : {}),
      ...(teamworkTappedCards.length > 0 ? { teamworkPaid: true } : {}),
      ...(blitzed ? { blitzPaid: true } : {}),
      ...(dashed ? { dashPaid: true } : {}),
      ...(morphed ? { morphCast: true } : {}),
      ...(disguised ? { disguiseCast: true } : {}),
      ...(definition.traits.cantBeCountered || nextSpellUncounterablePermission
        ? { cantBeCountered: true }
        // RV43: a mark from an earlier cast of the card (Delighted Halfling's mana) isn't about this spell.
        : { cantBeCountered: undefined }),
      // RV43S: given to this spell by an effect, so a copy of it doesn't have it.
      cantBeCounteredByEffect: !definition.traits.cantBeCountered && nextSpellUncounterablePermission ? true : undefined,
      ...(definition.traits.cantBeCounteredCondition !== undefined
        ? { cantBeCounteredCondition: structuredClone(definition.traits.cantBeCounteredCondition) }
        : {}),
      ...(definition.traits.castCheck !== undefined
        && evaluateCondition({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: actorSeatId, sourceCardId: card.id } },
          { exists: { controller: 'you', ...definition.traits.castCheck } })
        ? { castCheckMet: true }
        : {}),
      ...(sourceZone === 'bosiumStrip' ? { bosiumStripCast: true } : {}),
    },
    greatestPowerAtCast: Math.max(0, ...(seat.battlefieldCards ?? []).map((permanent) => {
      const ch = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      return isCreature(permanent, ch) && Number.isSafeInteger(ch.power) ? ch.power : 0
    })),
    castOrderThisTurn: nextCastSpellOrderThisTurn(turnState),
    ...(definition.traits?.snapshotModifiedCreaturesAtCast === true ? {
      p65aModifiedAtCast: (seat.battlefieldCards ?? []).filter((permanent) => {
        const ch = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
        if (!isCreature(permanent, ch)) return false
        const hasCounter = Object.values(permanent.counters ?? {}).some((n) => Number.isSafeInteger(n) && n > 0)
          || ['plusOneCounters', 'minusOneCounters', 'loyaltyCounters'].some((f) => Number.isSafeInteger(permanent[f]) && permanent[f] > 0)
        if (hasCounter) return true
        return seats.some((s) => (s.battlefieldCards ?? []).some((att) =>
          att.attachedToCardId === permanent.id
          && (/\bEquipment\b/i.test(String(att.type_line ?? ''))
            || (s.id === seat.id && /\bAura\b/i.test(String(att.type_line ?? ''))))))
      }).length,
    } : {}),
    ...(blitzed ? { blitzPaid: true } : {}),
    ...(dashed ? { dashPaid: true } : {}),
    // P6.3D: Celestial Reunion chosen creature type when optional behold-2 additional cost was paid.
    ...(definition.chooseCreatureTypeBeholdTwo === true && typeof choices.celestialReunionType === 'string' && choices.celestialReunionType.length > 0
      ? { celestialReunionChosenType: choices.celestialReunionType } : {}),
    // P6.3D: Galea, Kindler of Hope — Equipment cast from top of library gains ETB attach trigger.
    ...(sourceZone === 'libraryTop' && /\bEquipment\b/i.test(card.type_line ?? '')
      && (seat.battlefieldCards ?? []).some((p) => !hasLostAllAbilities(p, seats, turnState) && cardHasRule(p, 'galeaLibraryTopAuraEquipment', seats, turnState) === true)
      ? {
        p63dGrantedPermanentTriggers: triggeredAbility({
          kind: 'triggered',
          trigger: 'selfEnters',
          targets: [{ cardId: 'targetCard', requireCreature: true, requireController: true }],
          effect: [{
            type: 'effectProgram',
            label: 'When this Equipment enters, attach it to target creature you control.',
            targets: [{ cardId: 'targetCard', requireCreature: true, requireController: true }],
            targetCardId: 'targetCard',
            program: [{ op: 'attach', equipment: { source: true }, to: { card: { slot: 'targetCardId' } } }],
          }],
        }),
      } : {}),
    // P6.3D: The Eighth Doctor — permanent spell cast from graveyard via Eighth Doctor gains leave-battlefield exile replacement.
    ...(staticGraveyardCast?.sourceCardId
      && cardHasRule(findBattlefieldCard(seats, staticGraveyardCast.sourceCardId)?.card, 'eighthDoctorGraveyardPlay', seats, turnState) === true
      ? { leaveBattlefieldExileAsAbility: true } : {}),
    ...(sneakAttack ? { sneakAttack: { defenderSeatId: sneakAttack.defenderSeatId,
      ...(sneakAttack.defenderCardId ? { defenderCardId: sneakAttack.defenderCardId } : {}) } } : {}),
    ...(morphed ? { morphCast: true } : {}),
    ...(disguised ? { disguiseCast: true } : {}),
    ...(boughtBack ? { buybackPaid: true } : {}),
    ...(effectCastOffer?.haste === true || topOfLibraryCastGrant?.grantHasteUntilEndOfTurn === true ? { castWithHaste: true } : {}),
    ...(selfCastZonePermission?.entryCounters?.length ? { selfCastEntryCounters: structuredClone(selfCastZonePermission.entryCounters) } : {}),
    // A7: a graveyard-cast static's entry counters ("that creature enters with a finality counter on it").
    ...(sourceZone === 'graveyardPermission' && staticGraveyardCast?.entryCounters?.length ? { selfCastEntryCounters: structuredClone(staticGraveyardCast.entryCounters) } : {}),
    ...(osteomancerGraveyardCast ? { selfCastEntryCounters: [{ counterType: 'finality', amount: 1 }] } : {}),
    ...(sourceZone === 'escape' ? { escaped: true } : {}),
    ...(repeatableCheck.totalTimes > 0 ? { repeatableCostCounts: { ...repeatableCheck.normalized } } : {}),
    ...(sourceZone === 'graveyardPermission' && Array.isArray(staticGraveyardCast?.addSubtypes) && staticGraveyardCast.addSubtypes.length > 0
      ? { selfCastAddedSubtypes: [...staticGraveyardCast.addSubtypes] } : {}),
    ...(sourceZone === 'graveyardPermission' && (staticGraveyardCast?.entersTapped === true || (cardGraveyardCastPermission && card.graveyardCastPermission?.entersTapped === true)) ? { entersTapped: true } : {}),
    ...(sourceZone === 'landImpulse' && staticExilePlay?.entersWithFinalityCounter === true ? { selfCastEntryCounters: [{ counterType: 'finality', amount: 1 }] } : {}),
    ...(sourceZone === 'libraryTop' && topOfLibraryCastGrant?.entryCounters?.length ? { selfCastEntryCounters: structuredClone(topOfLibraryCastGrant.entryCounters) } : {}),
    ...(paysFlashCleanupSacrifice ? { sacrificeAtNextCleanup: true } : {}),
    ...(Number.isSafeInteger(staticGraveyardCast?.grantDiesExileAndGainLife) && staticGraveyardCast.grantDiesExileAndGainLife > 0
      ? { diesExileAndGainLife: staticGraveyardCast.grantDiesExileAndGainLife } : {}),
    ...(castZone === 'hand' && (definition.traits.rebound === true && cardHasKeyword('Rebound') || staticGrantedSpellKeywords.includes('Rebound'))
      ? { reboundOnResolve: true }
      : {}),
    ...(impendingPaid ? { impendingPaid: true, impendingAmount: definition.castOptions.impendingAmount } : {}),
    ...(definition.cost.compleated && phyrexianLifeSymbolsPaid > 0
      ? { compleatedLifeSymbolsPaid: phyrexianLifeSymbolsPaid }
      : {}),
    ...(warped ? { warpPaid: true } : {}),
    permanentType: bestowing
      ? 'enchantment'
      : morphed || disguised ? 'creature' : spellPermanentType,
    ...(definition.face.room === true ? { roomDoorIndex: definition.face.roomDoor } : {}),
    ...(definition.face.split === true ? { splitFaceIndex: definition.face.splitIndex } : {}),
    ...(definition.face.adventure === true ? { ...(modalSpellFace ? {} : { adventureSpell: true }), adventureFaceIndex } : {}),
    ...(definition.cost.compleated && phyrexianLifeSymbolsPaid > 0
      ? { compleatedLifeSymbolsPaid: phyrexianLifeSymbolsPaid }
      : {}),
    // PZ2: an escaped spell is not exiled (702.138; only "escapes with"
    // permanents have a replacement of their own); it goes to the graveyard.
    ...((['aftermath', 'jumpStart', 'harmonize', 'beamMeUp'].includes(sourceZone)
      || vengeanceSpellFace
      || sourceZone === 'graveyard' && !selfCastZonePermission && !indomitableGraveyardCastPermission)
      ? { exileOnResolve: true, exileIfLeavesStack: true }
      : {}),
    ...(sourceZone === 'wishingWell' || effectCastOffer?.exileOnResolve === true
      || sourceZone === 'graveyardPermission' && card.graveyardCastPermission?.exileInstead === true
      || sourceZone === 'landImpulse' && card.landImpulsePermission?.exileInstead === true
      || staticGraveyardCast?.exileInstead === true
      || selfCastZonePermission?.exileInstead === true
      ? { exileIfWouldEnterGraveyard: true } : {}),
    // A12: a play permission's "if that spell would be put into a graveyard, put it on the bottom of its owner's library instead".
    ...(sourceZone === 'landImpulse' && card.landImpulsePermission?.libraryBottomInstead === true ? { libraryBottomIfWouldEnterGraveyard: true } : {}),
    ...(sourceZone === 'disturb' || effectCastOffer?.exileOnResolve === true ? { exileOnResolve: true } : {}),
    castManaSpent: manaSpentRecord(payment),
    ...((definition.permanent.sunburst === true || cardHasKeyword('Sunburst')) || solarArraySunburst
      ? { sunburstColors: ['white', 'blue', 'black', 'red', 'green']
        .filter((color) => payment[color] > 0).length }
      : {}),
    ...(convokeTappedCards.length > 0 ? {
      convokeTappedCardIds: convokeTappedCards.map((item) => item.id),
      convokeTappedSnapshots: convokeTappedCards.map((item) =>
        snapshotConvokingCreature(item, deriveCardCharacteristics(item, turnState.continuousEffects ?? [], seats, turnState))),
    } : {}),
    ...(Number.isSafeInteger(emergeSacrificedToughness) ? { emergeSacrificedToughness } : {}),
    ...(anyKickerPaid && definition.traits?.kickedSplitSecond === true ? { splitSecond: true } : {}),
    ...(Number.isSafeInteger(altCostXValue) ? { xValue: altCostXValue } : {}),
    label: definition.label ?? card.name,
    // ED2: the separate Awaken land target follows the spell's own targets.
    targets: [...(countedTarget ? [...withChosenControllers(seats, countedTarget, countedTargetList.map((chosen) => {
      const { minTargets: _min, maxTargets: _max, divideAmount: _amount, xTargets: _x, onePerController: _onePer, sameController: _same,
        maxTotalManaValue: _total, maxTotalPower: _totalPower, kickedTargets: _kicked, kickedMinTargets: _kickedMin, cardId: _card, seatId: _seat,
        ...requirements } = countedTarget
      return { ...requirements, ...chosen }
    })), ...(countedSecondSeatTarget ? [countedSecondSeatTarget] : []), ...countedSecondCardTargets] : targetGroupList ? targetGroupList.flatMap((group) => group.targets)
      : pairedTargetList ? pairedTargetList.filter(Boolean) : useModeTargets ? modeTargetList : declaredStackTarget ? [declaredStackTarget] : [
      ...(targets.stackObjectId ? [{ stackObjectId: targets.stackObjectId }] : []),
      ...(targetCardId ? [{
        cardId: targetCardId,
        // TA4: or an Aura with "Enchant land".
        // ED2: Awaken's "target land you control" (702.113a).
        ...(targetKind === 'land' ? { requireLand: true, ...(awakened ? { requireController: true } : {}) } : {}),
        ...(targetKind === 'permanent' || targetKind === 'nonlandPermanent'
          ? {
            requirePermanent: true,
            ...(targetKind === 'nonlandPermanent' ? { requireNonlandPermanent: true } : {}),
            ...(definition.permanent?.aura === true && definition.target.permanentWhere ? { where: structuredClone(definition.target.permanentWhere) } : {}),
            ...(permanentTargetFilter === 'artifact' ? { requireArtifact: true } : {}),
            ...(permanentTargetFilter === 'artifactOrCreature' ? { requireArtifactOrCreature: true } : {}),
            ...(permanentTargetFilter === 'enchantment' ? { requireEnchantment: true } : {}),
            ...(permanentTargetFilter === 'artifactOrEnchantment'
              ? { requireArtifactOrEnchantment: true }
              : {}),
            ...(permanentTargetFilter === 'land' ? { requireLand: true } : {}),
            ...(permanentTargetFilter === 'creatureOrPlaneswalker'
              ? { requireCreatureOrPlaneswalker: true }
              : {}),
            ...(permanentTargetFilter === 'creatureOrEnchantment'
              ? { requireCreatureOrEnchantment: true }
              : {}),
            ...(permanentTargetFilter === 'artifactOrLand' ? { requireArtifactOrLand: true } : {}),
            ...(permanentTargetFilter === 'nonlandPermanent' ? { requireNonlandPermanent: true } : {}),
          }
          : targetKind === 'creature'
            ? {
              // TA6: checked again as the spell resolves (608.2b).
              ...(definition.target.controller === 'controller' ? { requireController: true } : {}),
              ...(creatureTargetFilter === 'tapped' ? { requireTapped: true } : {}),
              ...(creatureTargetFilter === 'nonblack' ? { requireNonblack: true } : {}),
              ...(creatureTargetFilter === 'attacking' ? { requireAttacking: true } : {}),
              ...(creatureTargetFilter === 'powerAtLeast'
                ? { requirePowerAtLeast: creatureTargetPower }
                : {}),
              ...(creatureTargetFilter === 'powerAtMost'
                ? { requirePowerAtMost: creatureTargetPower }
                : {}),
            }
          : targetKind === 'graveyardCard'
            ? {
              zone: 'graveyard',
              ...(definition.target?.permanentWhere ? { where: definition.target.permanentWhere } : {}),
            }
          : {}),
      }] : []),
      ...(Number.isSafeInteger(targetSeatId) ? [{ seatId: targetSeatId,
        // AP1: "Enchant opponent", checked again as the Aura spell resolves (608.2b).
        ...(targetKind === 'player' && definition.target.controller === 'opponent' ? { requireOpponent: true } : {}) }] : []),
    ]), ...(awakenTarget ? [awakenTarget] : [])],
    instructions: spellInstructions,
    ...(definition.demonstrate === true
      ? {
        copyInstructionTemplates: structuredClone(spellInstructionTemplates
          .filter((instruction) =>
            !isGiftInstruction(instruction) && !isAwakenInstruction(instruction))),
      }
      : {}),
    ...(castZone === 'copy' || castsPrepareCopy ? { spellCopy: true } : {}),
  }, sourceZone === 'madness', sourceZone === 'cascade',
  Boolean(effectCastOffer),
  sourceZone === 'discover')
  if (!response.ok) return response
  const {
    exiledWithCardIdBeforeCast,
    exiledWithLinkBeforeCast,
    priorSpellCastCount,
  } = consumeCastPermissionsAndRecordSpellCast(ctx, response)
  const additionalCostEvents = []
  const additionalCostMoves = []
  if (effectCastOffer) {
    if (offerIsCommand && offerOwner) {
      card.isCommander = true
      if (offerOwner.commanderCard?.id === card.id) offerOwner.commanderCard = null
      else if (offerOwner.partnerCommanderCard?.id === card.id) offerOwner.partnerCommanderCard = null
      offerOwner.commanderIds = [...new Set([...(offerOwner.commanderIds ?? []), card.id])]
      if (response.stackObject?.cardSnapshot) response.stackObject.cardSnapshot.isCommander = true
    } else if (effectCastOffer.zone === 'sideboard' && offerOwner) {
      removeSeatSideboardCard(offerOwner, card.id)
    } else if (offerZoneIndex >= 0) {
      offerZoneCards.splice(offerZoneIndex, 1)
      const countField = OFFER_ZONE_COUNT_FIELDS[effectCastOffer.zone]
      if (countField) offerOwner[countField] = offerZoneCards.length
    }
  } else if (sourceZone === 'sideboard') {
    removeSeatSideboardCard(seat, card.id)
    if (sideboardPlayerEffect) consumePlayerEffects(turnState, 'playFromOutsideGame', actorSeatId, 1)
    else if (staticSideboardCast) useGraveyardCastStatic(turnState, staticSideboardCast)
  } else if (sourceZone === 'hand') {
    handOwner.handCards.splice(handIndex, 1)
    handOwner.handCount = handOwner.handCards.length
  } else if (sourceZone === 'commander') {
    card.isCommander = true
    if (seat.commanderCard?.id === card.id) seat.commanderCard = null
    else if (seat.partnerCommanderCard?.id === card.id) seat.partnerCommanderCard = null
    seat.commanderIds = [...new Set([...(seat.commanderIds ?? []), card.id])]
    if (response.stackObject?.cardSnapshot) response.stackObject.cardSnapshot.isCommander = true
  } else if (isGraveyardCast) {
    graveyardOwner.graveyardCards.splice(graveyardIndex, 1)
    graveyardOwner.graveyardCount = graveyardOwner.graveyardCards.length
  } else if (sourceZone === 'exile') {
    seat.exileCards.splice(exileIndex, 1)
    seat.exileCount = seat.exileCards.length
  } else if (sourceZone === 'foretell') {
    seat.exileCards.splice(exileIndex, 1)
    seat.exileCount = seat.exileCards.length
  } else if (sourceZone === 'warp') {
    seat.exileCards.splice(exileIndex, 1)
    seat.exileCount = seat.exileCards.length
    delete card.warpReadyTurnNumber
    delete response.stackObject.cardSnapshot.warpReadyTurnNumber
  } else if (sourceZone === 'ubaMask') {
    seat.exileCards.splice(exileIndex, 1)
    seat.exileCount = seat.exileCards.length
    delete card.ubaMaskPermissionTurnNumber
    delete response.stackObject.cardSnapshot.ubaMaskPermissionTurnNumber
    delete card.faceUp
    delete response.stackObject.cardSnapshot.faceUp
  } else if (sourceZone === 'landImpulse') {
    const exileOwner = landImpulseExileLocation?.owner ?? seat
    const cardIndex = landImpulseExileLocation?.index ?? exileIndex
    exileOwner.exileCards.splice(cardIndex, 1)
    exileOwner.exileCount = exileOwner.exileCards.length
  } else if (sourceZone === 'airbend') {
    seat.exileCards.splice(exileIndex, 1)
    seat.exileCount = seat.exileCards.length
    delete card.airbendCastPermission
    delete response.stackObject.cardSnapshot.airbendCastPermission
  } else if (sourceZone === 'libraryTop' || isPanglacialCast) {
    if (opponentLibraryTopOwner) {
      opponentLibraryTopOwner.mainDeck.pop()
      opponentLibraryTopOwner.deckCount = opponentLibraryTopOwner.mainDeck.length
    } else {
      seat.mainDeck.splice(libraryTopIndex, 1)
      seat.deckCount = seat.mainDeck.length
    }
    if (seat.planetariumTopCardPermission?.cardId === card.id) {
      delete seat.planetariumTopCardPermission
    }
    if (seat.temporalAperturePermission?.cardId === card.id) {
      delete seat.temporalAperturePermission
    }
  } else if (sourceZone === 'madness') {
    const additionalCards = seat.pendingMadness?.additionalCards ?? []
    seat.pendingMadness = additionalCards.length > 0
      ? { card: additionalCards[0], additionalCards: additionalCards.slice(1) }
      : null
  } else if (sourceZone === 'discover') {
    seat.pendingDiscover = null
  } else if (sourceZone === 'cascade') {
    const pending = seat.pendingCascade
    const nextMatchIndex = pending.keywordRipple
      ? pending.exiledCards.findIndex((revealedCard) =>
        revealedCard.name?.toLocaleLowerCase('en') === pending.card.name?.toLocaleLowerCase('en'))
      : -1
    if (nextMatchIndex >= 0) {
      const [nextCard] = pending.exiledCards.splice(nextMatchIndex, 1)
      pending.card = nextCard
      pending.exiledCount -= 1
    } else {
      seat.pendingCascade = null
      shuffleCards(pending.exiledCards)
      seat.mainDeck.unshift(...pending.exiledCards)
      seat.deckCount = seat.mainDeck.length
    }
  }
  let delveInstantSorceryCount = 0
  for (const delveCardId of delveCardIds) {
    const exiledIndex = seat.graveyardCards.findIndex((graveyardCard) => graveyardCard.id === delveCardId)
    const [exiledCard] = seat.graveyardCards.splice(exiledIndex, 1)
    if (/\b(?:Instant|Sorcery)\b/i.test(String(exiledCard?.type_line ?? ''))) delveInstantSorceryCount += 1
    if (definition.traits?.delveLinked === true) {
      exiledCard.exiledWithCardId = card.id
      exiledCard.exiledWithLink = { cardId: card.id, exits: card.battlefieldExits ?? 0 }
      exiledCard.delveExiled = true
    }
    seat.exileCards ??= []
    seat.exileCards.push(exiledCard)
  }
  if (delveInstantSorceryCount > 0 && (definition.permanent?.delveInstantSorceryCounters === true || definition.delveInstantSorceryCounters === true || definition.traits?.delveInstantSorceryCounters === true)) {
    response.stackObject.selfCastEntryCounters = [
      ...(response.stackObject.selfCastEntryCounters ?? []),
      { counterType: '+1/+1', amount: delveInstantSorceryCount },
    ]
  }
  const entryCountersIfCast = definition.permanent?.entryCountersIfCast ?? definition.entryCountersIfCast ?? definition.traits?.entryCountersIfCast
  if (entryCountersIfCast && typeof entryCountersIfCast.type === 'string'
    && Number.isSafeInteger(entryCountersIfCast.amount) && entryCountersIfCast.amount > 0) {
    response.stackObject.selfCastEntryCounters = [
      ...(response.stackObject.selfCastEntryCounters ?? []),
      { counterType: entryCountersIfCast.type, amount: entryCountersIfCast.amount },
    ]
  }
  if (delveCardIds.length > 0) {
    additionalCostMoves.push(...delveCardIds.map((id) => ({
      cardName: seat.exileCards.find((item) => item.id === id)?.name,
      source: 'graveyard',
      destination: 'exile',
    })))
  }
  for (const escapedCardId of escapeCardIds) {
    const escapedIndex = seat.graveyardCards.findIndex((graveyardCard) => graveyardCard.id === escapedCardId)
    const [escapedCard] = seat.graveyardCards.splice(escapedIndex, 1)
    if (definition.traits?.escapeLinkedExile === true) {
      escapedCard.exiledWithCardId = card.id
      escapedCard.exiledWithLink = { cardId: card.id, exits: card.battlefieldExits ?? 0 }
    }
    seat.exileCards ??= []
    seat.exileCards.push(escapedCard)
    additionalCostMoves.push({
      cardName: escapedCard.name,
      source: 'graveyard',
      destination: 'exile',
    })
  }
  if (delveCardIds.length > 0 || escapeCardIds.length > 0) {
    seat.graveyardCount = seat.graveyardCards.length
    seat.exileCount = seat.exileCards.length
  }
  if (blitzed && (definition.castOptions.blitzLifePayment ?? 0) > 0) {
    seat.lifeTotal -= definition.castOptions.blitzLifePayment
    markSeatLostLifeThisTurn(turnState, actorSeatId, seats, definition.castOptions.blitzLifePayment)
  }
  // ED6: Sneak's returned creature, part of the cost (paid with the mana).
  if (sneakAttack) {
    const returned = findBattlefieldCard(seats, sneakReturnCardId)
    if (returned) {
      const error = movePermanentForRules(seats, turnState, { controllerSeatId: actorSeatId, sourceCardId: card.id }, returned,
        deriveCardCharacteristics(returned.card, turnState.continuousEffects ?? [], seats, turnState), 'returnCreature', {},
        additionalCostEvents)
      if (error) return { ok: false, error }
      // It left the battlefield, so it's removed from combat (506.4).
      turnState.attackers = (turnState.attackers ?? []).filter((attack) => attack.cardId !== sneakReturnCardId)
    }
  }
  // TRK (CR 702.196): Beam me up returns the chosen creature to its owner's hand as part of paying the cost.
  if (sourceZone === 'beamMeUp' && beamMeUpReturned) {
    const error = movePermanentForRules(seats, turnState, { controllerSeatId: actorSeatId, sourceCardId: card.id }, beamMeUpReturned,
      deriveCardCharacteristics(beamMeUpReturned.card, turnState.continuousEffects ?? [], seats, turnState), 'returnCreature', {},
      additionalCostEvents)
    if (error) return { ok: false, error }
    turnState.attackers = (turnState.attackers ?? []).filter((attack) => attack.cardId !== beamMeUpReturnCardId)
  }
  if (emerged && emergeSacrifice) {
    const sacrificed = sacrificePermanentForRules(seats, turnState, emergeSacrificeCardId)
    if (sacrificed) {
      additionalCostEvents.push(sacrificed.event)
      additionalCostEvents.push({
        type: 'sacrificed-for-emerge',
        cardId: emergeSacrificeCardId,
        seatId: actorSeatId,
        cardSnapshot: sacrificed.event?.cardSnapshot,
      })
      additionalCostMoves.push(sacrificed)
    }
  }
  if (bargainSacrifice) {
    const sacrificed = sacrificePermanentForRules(seats, turnState, bargainSacrificeCardId)
    if (sacrificed) {
      additionalCostEvents.push(sacrificed.event)
      additionalCostMoves.push(sacrificed)
    }
  }
  if (additionalSacrifice) {
    const sacrificed = sacrificePermanentForRules(seats, turnState, additionalSacrificeCardId)
    if (sacrificed) {
      additionalCostEvents.push(sacrificed.event)
      additionalCostMoves.push(sacrificed)
    }
  }
  if (offeringSacrifice) {
    const sacrificed = sacrificePermanentForRules(seats, turnState, offeringSacrificeCardId)
    if (sacrificed) {
      additionalCostEvents.push(sacrificed.event)
      additionalCostMoves.push(sacrificed)
    }
  }
  if (casualtySacrifice) {
    const sacrificed = sacrificePermanentForRules(seats, turnState, casualtySacrificeCardId)
    if (sacrificed) {
      additionalCostEvents.push(sacrificed.event)
      additionalCostMoves.push(sacrificed)
    }
  }
  if (explorationBroodshipLand) {
    const sacrificed = sacrificePermanentForRules(
      seats,
      turnState,
      explorationBroodshipSacrificeLandCardId,
    )
    if (sacrificed) {
      additionalCostEvents.push(sacrificed.event)
      additionalCostMoves.push(sacrificed)
      explorationBroodshipSource.explorationBroodshipCastTurnNumber = turnState.turnNumber
    }
  }
  if (sourceZone === 'jumpStart' || sourceZone === 'retrace') {
    const discardIndex = seat.handCards.findIndex((handCard) => handCard.id === discardCardId)
    const [discardedCard] = seat.handCards.splice(discardIndex, 1)
    markCardDiscardedThisTurn(turnState, discardedCard.id)
    seat.handCount = seat.handCards.length
    const discardedForMadness = sourceZone === 'jumpStart' && cardHasEffectiveMadness(seats, turnState, seat, discardedCard)
    if (discardedForMadness) {
      seat.pendingMadness = { card: discardedCard }
    } else {
      putCardIntoGraveyard(seat, discardedCard, { from: 'hand', seats, turnState })
    }
    additionalCostMoves.push({
      cardName: discardedCard.name,
      source: 'hand',
      destination: discardedForMadness ? 'exile' : 'graveyard',
    })
  }
  if (response.stackObject) {
    // Always set or cleared, so a card cast again doesn't keep an old record.
    for (const holder of [response.stackObject, response.stackObject.cardSnapshot].filter(Boolean)) {
      // NK1: an alternative cost with a name ("evoke") counts as paid too.
      // KW2: bargained, the gift promised, and cast using teamwork, for the costPaid condition.
      const paidIds = [...paidOptionalCosts.map((cost) => cost.id), ...(chosenAlternativeCost?.id ? [chosenAlternativeCost.id] : []),
        ...(bargainSacrifice ? ['bargain'] : []), ...(giftPromised ? ['gift'] : []), ...(teamworkTappedCards.length ? ['teamwork'] : []),
        // R1F: "if its surge (prowl, madness) cost was paid": on the spell and, for a permanent spell, on the card the
        // permanent is made from; an instant or sorcery put into a graveyard keeps no record of it.
        ...(holder === response.stackObject || isPermanentCard(card) ? [...(surged ? ['surge'] : []), ...(prowled ? ['prowl'] : []), ...(spectacled ? ['spectacle'] : []),
          ...(sourceZone === 'madness' ? ['madness'] : []), ...(emerged ? ['emerge'] : []), ...(sneaked ? ['sneak'] : []), ...(freerunning ? ['freerunning'] : []), ...(cleaved ? ['cleave'] : [])] : [])]
      // CC1: "Kicker {R} and/or {W}" (kickerA, kickerB): with either paid, it was kicked.
      if (paidIds.some((id) => /^kicker[A-Z]$/.test(id))) paidIds.push('kicker')
      if (paidIds.length) holder.paidOptionalCosts = paidIds
      else delete holder.paidOptionalCosts
    }
    // P6.4E: Dralnu's Pet — record mana value of creature card discarded for kicker cost on stackObject.
    if (definition.permanent?.entryFlyingAndCountersFromDiscardedKickerMv === true && anyKickerPaid) {
      const discardedId = (costChoices.payments ?? []).flatMap((p) => Array.isArray(p?.cardIds) ? p.cardIds : (typeof p?.cardId === 'string' ? [p.cardId] : []))[0]
      const discardedCard = discardedId
        ? ((seat.handCards ?? []).find((c) => c.id === discardedId) ?? (seat.graveyardCards ?? []).find((c) => c.id === discardedId))
        : null
      if (discardedCard && Number.isFinite(discardedCard.cmc)) {
        response.stackObject.kickerDiscardedMv = Math.max(0, Math.floor(discardedCard.cmc))
      }
    }
    // U1: the quantity `paidCostObjectCount` ("three times the number of creatures tapped this way") is read as the spell resolves.
    if (paidCostObjectCount > 0) response.stackObject.paidCostObjectCount = paidCostObjectCount
    if (webSlinging === true || chosenAlternativeCost?.id === 'webSlinging') response.stackObject.webSlinging = true
    if (chainerGraveyardEffect) chainerGraveyardEffect.remaining = Math.max(0, (chainerGraveyardEffect.remaining ?? 1) - 1)
    if (definition.permanent?.additionalChooseCreatureTypeCost === true && typeof choices.chosenCreatureType === 'string') {
      const chosenType = choices.chosenCreatureType.trim()
      response.stackObject.chosenCreatureType = chosenType
      if (response.stackObject.cardSnapshot) response.stackObject.cardSnapshot.chosenCreatureType = chosenType
    }
    if (definition.traits?.additionalChooseNumberCost && Number.isSafeInteger(choices.chosenCostNumber)) {
      response.stackObject.chosenCostNumber = choices.chosenCostNumber
    }
  }
  // B19: the Defilers' life payments, paid with the other costs.
  if (lifeCostParts.length) additionalCostEvents.push(...payCostParts(seats, turnState, actorSeatId, cardId, lifeCostParts).events)
  if (auguryGroupId && auguryAvailableTypes?.length) {
    const pickedType = typeof choices.auguryCardType === 'string' && auguryAvailableTypes.includes(choices.auguryCardType)
      ? choices.auguryCardType : auguryAvailableTypes[0]
    markAuguryCardTypeUsed(turnState, auguryGroupId, pickedType)
  }
  if (costParts.length) {
    // P6.4F (Lethal Throwdown): capture LKI modified status of sacrificed creatures before they leave the battlefield.
    let sacrificedModified = false
    for (let pi = 0; pi < costParts.length; pi += 1) {
      if (!costParts[pi]?.sacrifice) continue
      const pEntry = (costChoices.payments ?? [])[pi]
      const pIds = Array.isArray(pEntry?.cardIds) ? pEntry.cardIds : (typeof pEntry?.cardId === 'string' ? [pEntry.cardId] : [])
      for (const cid of pIds) {
        const foundSac = findBattlefieldCard(seats, cid)
        if (foundSac && isModifiedPermanentForSeat(seats, foundSac.card, actorSeatId)) {
          sacrificedModified = true
        }
      }
    }
    const costPayment = payCostParts(seats, turnState, actorSeatId, cardId, costParts, costChoices.payments ?? [])
    if (sacrificedModified && response.stackObject) {
      response.stackObject.sacrificedModifiedCreature = true
    }
    additionalCostEvents.push(...costPayment.events)
    // B24: "whenever you collect evidence" (a collect-evidence additional cost).
    additionalCostEvents.push(...evidenceCollectedEvents(costParts, costPayment.paid, actorSeatId))
    additionalCostMoves.push(...costPayment.moves)
    // What paid the costs, for effects that refer to it ("the sacrificed creature").
    if (response.stackObject) {
      response.stackObject.paidCosts = costPayment.paid.map((entry) => ({ kind: entry.kind,
        ...(entry.amount !== undefined ? { amount: entry.amount } : {}),
        ...(entry.cards ? { cards: entry.cards.map((paidCard) => ({ id: paidCard.id, name: paidCard.name,
          power: paidCard.power, toughness: paidCard.toughness, manaValue: isFaceDownPermanent(paidCard) ? 0 : paidCard.cmc,
          // B19: its colors and type/keyword LKI as it last existed (sharesColorWithPaidCost, CR 608.2h).
          ...(Array.isArray(paidCard.colors) ? { colors: [...paidCard.colors] } : {}),
          ...(typeof paidCard.type_line === 'string' ? { type_line: paidCard.type_line } : {}),
          ...(Array.isArray(paidCard.keywords) ? { keywords: [...paidCard.keywords] } : {}),
          ...(typeof paidCard.oracle_text === 'string' ? { oracle_text: paidCard.oracle_text } : {}),
          ...(paidCard.allCreatureTypes === true ? { allCreatureTypes: true } : {}),
          ...(paidCard.creatureTypesReplaced === true ? { creatureTypesReplaced: true } : {}) })) } : {}) }))
    }
  }
  for (const card of [...tappedCards, ...conspireCreatures, ...teamworkTappedCards.map((item) => item.card),
    ...(harmonizeTapped ? [harmonizeTapped.card] : [])]) {
    card.rotation = 90
    // RV47: tapped to pay (convoke, improvise, conspire, teamwork, harmonize): it becomes tapped, not tapped for mana.
    additionalCostEvents.push({ type: 'permanent-became-tapped', cardId: card.id, seatId: actorSeatId, name: card.name, typeLine: card.type_line })
  }
  for (const item of teamworkTappedCards) {
    additionalCostEvents.push({ type: 'tapped-for-teamwork', cardId: item.card.id, seatId: actorSeatId, name: item.card.name })
  }
  seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const spentLandMana = spendManaPayment(seat, payment)
  turnState.spellCastNamesBySeatThisTurn ??= {}
  turnState.spellCastNamesBySeatThisTurn[actorSeatId] ??= []
  if (typeof card.name === 'string') {
    turnState.spellCastNamesBySeatThisTurn[actorSeatId].push(card.name)
    turnState.spellCastNamesBySeatThisTurn[actorSeatId] =
      turnState.spellCastNamesBySeatThisTurn[actorSeatId].slice(-100)
  }
  // B19: "until this card is cast from exile": casting it from exile ends those effects of its own.
  if ((castZone === 'exile' || sourceZone === 'exile' || sourceZone === 'landImpulse') && Array.isArray(turnState.continuousEffects)) {
    endEffectsUntilCastFromExile(turnState, cardId)
  }
  // A4F: record playing/casting a card from exile this turn (Visions of Phyrexia).
  if ((castZone === 'exile' || sourceZone === 'exile' || sourceZone === 'foretell' || sourceZone === 'warp' || sourceZone === 'landImpulse' || sourceZone === 'ubaMask')
    && Object.isExtensible(turnState)) {
    const prev = turnState.playedFromExileThisTurn
      && turnState.playedFromExileThisTurn.turnNumber === turnState.turnNumber
      ? (turnState.playedFromExileThisTurn.seatIds ?? []) : []
    turnState.playedFromExileThisTurn = { turnNumber: turnState.turnNumber, seatIds: prev.includes(actorSeatId) ? prev : [...prev, actorSeatId] }
  }
  if (darksteelMonolithSource) {
    darksteelMonolithSource.darksteelMonolithFreeCastTurnNumber = turnState.turnNumber
  }
  if (bolasCitadelLifePayment > 0) {
    seat.lifeTotal -= bolasCitadelLifePayment
    markSeatLostLifeThisTurn(turnState, actorSeatId, seats, bolasCitadelLifePayment)
  }
  const forgerFoundryMana = spentLandMana.find((source) =>
    source.effect?.type === 'forgerFoundryReplacement')
  if (choices.forgerFoundryExile === true && forgerFoundryMana
    && response.stackObject?.cardSnapshot
    && /\b(?:Instant|Sorcery)\b/i.test(spellCast.type_line ?? '')
    && !/\bLand\b/i.test(spellCast.type_line ?? '')
    && Number.isFinite(spellCast.cmc) && spellCast.cmc <= 3) {
    response.stackObject.exileOnResolve = true
    response.stackObject.cardSnapshot.exiledWithCardId = forgerFoundryMana.sourceCardId
  }
  if (solarArraySunburst) {
    consumePlayerEffects(turnState, 'nextArtifactSunburst', actorSeatId)
  }
  for (const contribution of assistContributions) {
    spentLandMana.push(...spendManaPayment(contribution.seat, contribution.payment))
  }
  const assistSeatIds = assistContributions
    .filter((c) => Object.values(c.payment ?? {}).some((v) => Number.isSafeInteger(v) && v > 0))
    .map((c) => c.seat.id)
  if (assistSeatIds.length > 0 && response.stackObject) {
    response.stackObject.assistSeatIds = assistSeatIds
    response.stackObject.assistSeatId = assistSeatIds[0]
  }
  const artifactManaSpent = spentLandMana.filter((source) =>
    source.manaSourceType === 'artifact').length
  const treasureManaSpent = spentLandMana.filter((source) =>
    source.fromTreasure === true).length
  const jadeOrbDragonManaSpent = spentLandMana.some((source) =>
    source.artifactManaEffect === 'jadeOrbDragon')
  if (treasureManaSpent > 0) {
    const cappedTreasure = Math.min(999, treasureManaSpent)
    if (response.stackObject) {
      response.stackObject.castManaSpent = { ...(response.stackObject.castManaSpent ?? {}), treasure: cappedTreasure }
    }
    const castHistoryEntry = (turnState.spellsCastThisTurn ?? []).findLast((entry) => entry.cardId === card.id)
    if (castHistoryEntry) {
      castHistoryEntry.manaSpent = { ...(castHistoryEntry.manaSpent ?? {}), treasure: cappedTreasure }
    }
  }
  // B4: mana from a Cave spent (mana-spent.mjs).
  recordProvenanceManaSpent(response.stackObject, (turnState.spellsCastThisTurn ?? []).findLast((entry) => entry.cardId === card.id), spentLandMana)
  if (response.stackObject?.cardSnapshot) {
    if (artifactManaSpent > 0) {
      response.stackObject.cardSnapshot.artifactManaSpent = artifactManaSpent
      if (controlsArtifactManaSplitSecond(seats, turnState, actorSeatId)) {
        response.stackObject.splitSecond = true
      }
    }
    if (jadeOrbDragonManaSpent) {
      response.stackObject.cardSnapshot.jadeOrbDragonManaSpent = true
    }
  }
  if (borderpostLand) {
    const landIndex = borderpostLand.seat.battlefieldCards
      .findIndex((permanent) => permanent.id === borderpostLand.card.id)
    if (landIndex < 0) {
      return { ok: false, error: 'The chosen basic land is no longer on the battlefield.' }
    }
    borderpostLand.seat.battlefieldCards.splice(landIndex, 1)
    countBattlefieldExit(borderpostLand.card)
    borderpostLand.seat.battlefieldCount = borderpostLand.seat.battlefieldCards.length
    const owner = seats.find((item) => item.id === borderpostLand.card.ownerSeatId) ?? seat
    owner.handCards ??= []
    owner.handCards.push(borderpostLand.card)
    owner.handCount = owner.handCards.length
    additionalCostMoves.push({
      cardName: borderpostLand.card.name,
      source: 'battlefield',
      destination: 'hand',
    })
  }
  if ((sourceZone === 'commander' || effectCastOffer?.zone === 'command') && isSeatCommanderCard(seat, card)) {
    seat.commanderCastCounts ??= {}
    seat.commanderCastCounts[card.id] = Math.min(999, (seat.commanderCastCounts[card.id] ?? 0) + 1)
  }
  if (phyrexianLifePayment > 0) {
    seat.lifeTotal -= phyrexianLifePayment
    markSeatLostLifeThisTurn(turnState, actorSeatId, seats, phyrexianLifePayment)
    additionalCostEvents.push({
      type: 'life-lost',
      seatId: actorSeatId,
      amount: phyrexianLifePayment,
      sourceCardId: card.id,
      reason: 'phyrexian-mana',
    })
  }
  if (taxLifePayment > 0) {
    seat.lifeTotal -= taxLifePayment
    markSeatLostLifeThisTurn(turnState, actorSeatId, seats, taxLifePayment)
    additionalCostEvents.push({
      type: 'life-lost',
      seatId: actorSeatId,
      amount: taxLifePayment,
      sourceCardId: card.id,
      reason: 'additional-cost',
    })
  }
  Object.assign(ctx, { additionalCostEvents, additionalCostMoves, artifactManaSpent, assistSeatIds,
    exiledWithCardIdBeforeCast, exiledWithLinkBeforeCast, priorSpellCastCount, response, spentLandMana,
    treasureManaSpent })
}

