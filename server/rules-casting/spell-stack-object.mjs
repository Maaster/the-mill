import { cardHasRule } from '../card-rules.mjs'
import { withChosenControllers } from '../rules-stack/declared-targets.mjs'
import { triggeredAbility } from '../engine/ability-builders.mjs'
import { snapshotConvokingCreature } from '../engine/domains/casting-and-spells.mjs'
import { nextCastSpellOrderThisTurn } from '../engine/domains/trigger-and-counter-statics.mjs'
import { consumeSoulfireNextSpellToHand } from '../engine/domains/zone-statics-and-locks.mjs'
import { isAwakenInstruction, isGiftInstruction } from '../engine/spell-cast-helpers.mjs'
import { evaluateCondition } from '../engine/quantities.mjs'
import { manaSpentRecord } from '../rules-mana/mana-restrictions.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasLostAllAbilities, isCreature } from '../rules-characteristics.mjs'
import { isTransformingCard, modalBackView, transformedView } from '../faces/transform.mjs'

export function buildCastSpellStackRequest(ctx, builtInstructions) {
  const { actorSeatId, adventureFaceIndex, altCostXValue, anyKickerPaid, awakenTarget, awakened, bestowing,
    blitzed, boughtBack, card, cardGraveyardCastPermission, cardHasKeyword, castTransformedFace, castZone,
    castsPrepareCopy, choices, convokeTappedCards, countedSecondCardTargets, countedSecondSeatTarget,
    countedTarget, countedTargetList, dashed, declaredStackTarget, definition, disguised, effectCastOffer,
    emergeSacrificedToughness, evoked, foretellXValue, giftPromised, giftTargetSeatId, grantedWarp,
    graveyardCastZones, impendingPaid, indomitableGraveyardCastPermission, isPanglacialCast, kicked,
    kickerXValue, modalBackFace, modalSpellFace, modeTargetList, morphed, multikickerCount, mutating,
    nextSpellUncounterablePermission, offspringPaid, osteomancerGraveyardCast, pairedTargetList, payment,
    paysFlashCleanupSacrifice, phyrexianLifeSymbolsPaid, prototyped, ravenousXValue, readAheadChapter,
    repeatableCheck, seat, seats, selfCastZonePermission, sneakAttack, solarArraySunburst, sourceZone,
    spellCastOrigin, spellPermanentType, spellXValue, splitHalfManaValue, squadCount, staticExilePlay,
    staticGrantedSpellKeywords, staticGraveyardCast, targetCardId, targetGroupList, targetKind, targetSeatId,
    targets, teamworkTappedCards, topOfLibraryCastGrant, turnState, useModeTargets, vengeanceSpellFace,
    warped } = ctx
  const {
    spellInstructionTemplates,
    spellInstructions,
    permanentTargetFilter,
    creatureTargetFilter,
    creatureTargetPower,
  } = builtInstructions

  return {
    kind: 'spell',
    ...(isPanglacialCast ? { allowPendingLandcycling: true } : {}),
    sourceZone: effectCastOffer ? castZone : sourceZone,
    ...(castZone === 'copy' ? {} : { castFromZone: castZone === 'hand' ? 'hand'
      : castZone === 'graveyard' || graveyardCastZones.has(castZone) ? 'graveyard' : 'other' }),
    ...(castZone === 'library' || sourceZone === 'libraryTop' ? { castFromLibrary: true } : {}),
    ...(castZone === 'hand' && /\b(?:Instant|Sorcery)\b/i.test((card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0])
      && consumeSoulfireNextSpellToHand(turnState, actorSeatId) ? { returnToHandOnResolve: true } : {}),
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
    ownerSeatId: Number.isSafeInteger(card.ownerSeatId)
      ? card.ownerSeatId
      : (Number.isSafeInteger(spellCastOrigin?.seatId) ? spellCastOrigin.seatId : actorSeatId),
    cardSnapshot: {
      ...(modalBackFace ? modalBackView(card) : castTransformedFace && isTransformingCard(card) ? transformedView(card) : structuredClone(card)),
      ...(!Number.isSafeInteger(card.ownerSeatId) && Number.isSafeInteger(spellCastOrigin?.seatId) && spellCastOrigin.seatId !== actorSeatId
        ? { ownerSeatId: spellCastOrigin.seatId }
        : {}),
      ...(splitHalfManaValue !== null ? { cmc: splitHalfManaValue, printedSpellManaValue: card.cmc } : {}),
      ...(evoked ? { evokePaid: true } : {}),
      ...(offspringPaid ? { offspringPaid: true } : {}),
      ...(kicked ? { kickerPaid: true } : {}),
      ...(definition.traits.cantBeCopied ? { cantBeCopied: true } : {}),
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
        : { cantBeCountered: undefined }),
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
    ...(definition.chooseCreatureTypeBeholdTwo === true && typeof choices.celestialReunionType === 'string' && choices.celestialReunionType.length > 0
      ? { celestialReunionChosenType: choices.celestialReunionType } : {}),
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
    ...(castZone === 'hand'
      && (!Number.isSafeInteger(spellCastOrigin?.seatId) || spellCastOrigin.seatId === actorSeatId)
      && (definition.traits.rebound === true && cardHasKeyword('Rebound') || staticGrantedSpellKeywords.includes('Rebound'))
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
    ...(Number.isSafeInteger(spellXValue) ? { xValue: spellXValue }
      : Number.isSafeInteger(kickerXValue) ? { xValue: kickerXValue }
      : Number.isSafeInteger(foretellXValue) ? { xValue: foretellXValue }
      : Number.isSafeInteger(altCostXValue) ? { xValue: altCostXValue } : {}),
    label: definition.label ?? card.name,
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
        ...(targetKind === 'land' ? { requireLand: true, ...(awakened ? { requireController: true } : {}) } : {}),
        ...(targetKind === 'permanent' || targetKind === 'nonlandPermanent'
          ? {
            requirePermanent: true,
            ...(targetKind === 'nonlandPermanent' ? { requireNonlandPermanent: true } : {}),
            ...(definition.permanent?.aura === true && definition.target.permanentWhere ? { where: structuredClone(definition.target.permanentWhere) } : {}),
            ...(permanentTargetFilter === 'artifact' ? { requireArtifact: true } : {}),
            ...(permanentTargetFilter === 'artifactOrCreature' ? { requireArtifactOrCreature: true } : {}),
            ...(permanentTargetFilter === 'enchantment' ? { requireEnchantment: true } : {}),
            ...(permanentTargetFilter === 'artifactOrEnchantment' ? { requireArtifactOrEnchantment: true } : {}),
            ...(permanentTargetFilter === 'land' ? { requireLand: true } : {}),
            ...(permanentTargetFilter === 'creatureOrPlaneswalker' ? { requireCreatureOrPlaneswalker: true } : {}),
            ...(permanentTargetFilter === 'creatureOrEnchantment' ? { requireCreatureOrEnchantment: true } : {}),
            ...(permanentTargetFilter === 'artifactOrLand' ? { requireArtifactOrLand: true } : {}),
            ...(permanentTargetFilter === 'nonlandPermanent' ? { requireNonlandPermanent: true } : {}),
          }
          : targetKind === 'creature'
            ? {
              ...(definition.target.controller === 'controller' ? { requireController: true } : {}),
              ...(creatureTargetFilter === 'tapped' ? { requireTapped: true } : {}),
              ...(creatureTargetFilter === 'nonblack' ? { requireNonblack: true } : {}),
              ...(creatureTargetFilter === 'attacking' ? { requireAttacking: true } : {}),
              ...(creatureTargetFilter === 'powerAtLeast' ? { requirePowerAtLeast: creatureTargetPower } : {}),
              ...(creatureTargetFilter === 'powerAtMost' ? { requirePowerAtMost: creatureTargetPower } : {}),
            }
          : targetKind === 'graveyardCard'
            ? {
              zone: 'graveyard',
              ...(definition.target?.permanentWhere ? { where: definition.target.permanentWhere } : {}),
            }
          : {}),
      }] : []),
      ...(Number.isSafeInteger(targetSeatId) ? [{ seatId: targetSeatId,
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
  }
}
