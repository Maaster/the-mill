import { getGrantedBeamMeUp } from '../engine/damage-history.mjs'
import { normalizeSpell } from '../engine/card-definition.mjs'
import {
  getGrantedHarmonizeCost,
  getGrantedReplicateCostP65a,
} from '../engine/domains/trigger-and-counter-statics.mjs'
import { spellFaceKind, spellFaceView } from '../faces/spell-faces.mjs'
import { isModalPermanentBack, modalBackCost, modalBackView } from '../faces/transform.mjs'
import { describeCostPart, spellLifeCostOffers } from '../engine/cost-labels.mjs'
import {
  isDestroyCreatureInstruction,
  isDestroyPermanentInstruction,
  isExileCreatureInstruction,
  isExilePermanentInstruction,
} from '../../shared/program-inspect.ts'
import { offersSpellOrPermanent, targetGroupDeclarations } from '../engine/target-groups.mjs'
import {
  combinedClientTargetKind,
  declaredStackKinds,
  declaredTargetClientKind,
  declaredTargetsOf,
  modeTargetsOffered,
  pairedTargetDeclarations,
  spellTargetsOffered,
} from '../rules-stack/declared-targets.mjs'
import { deriveCardCharacteristics, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { graveyardCastStatic, graveyardKeywordGrants } from '../rules-casting/graveyard-cast-statics.mjs'
import { clientDivideAmount } from '../rules-targeting/target-inference.mjs'
import {
  cardHasRule,
  getCardAdventureSpellDefinition,
  getCardRuleDefinition,
  getCardSpell,
} from './surfaces.mjs'
import { getBattlefieldContinuousEffects } from './statics.mjs'

// The client's summary of a card's spell. A split card's summary is its
// first half's, plus `splitFaces`: each half's own summary, which the cast
// dialog switches to once the caster picks a half (choices.splitFaceIndex).
export function getCardSpellSummary(card, seats = [], turnState = {}, controllerSeatId) {
  const summary = spellSummaryFor(card, seats, turnState, controllerSeatId, 0)
  const spellFace = summary ? normalizeSpell(getCardAdventureSpellDefinition(card, 1)) : null
  const faceKind = spellFace ? spellFaceKind(card, 1) : null
  if (spellFace && (faceKind || card.prepareCopy)) {
    const view = spellFaceView(card, 1, spellFace)
    const faceSummary = spellSummaryFor(view, seats, turnState, controllerSeatId, 0, spellFace)
    return {
      ...summary,
      ...(faceKind === 'vengeance' && spellFace.cost?.mana ? { vengeanceCost: { ...spellFace.cost.mana } } : {}),
      spellFaces: [null, {
        name: view.name,
        manaCostText: view.mana_cost,
        ...(faceKind === 'vengeance' ? { vengeance: true } : {}),
        ...faceSummary,
      }],
    }
  }
  if (summary && isModalPermanentBack(card) && modalBackCost(card)) {
    const view = modalBackView(card)
    const backSpell = getCardSpell(view)
    const frontSpell = getCardSpell(card, 0)
    const mergedBack = backSpell ? { ...backSpell, castOptions: { ...backSpell.castOptions, ...frontSpell?.castOptions } } : null
    const backSummary = spellSummaryFor(view, seats, turnState, controllerSeatId, 0, mergedBack)
    if (backSummary) {
      return { ...summary, modalBackFace: { name: card.card_faces?.[1]?.name ?? view.name, manaCostText: view.mana_cost, ...backSummary } }
    }
  }
  if (!summary || getCardSpell(card, 0)?.face.split !== true) return summary
  const splitFaces = [0, 1].map((index) => ({
    name: card.card_faces?.[index]?.name ?? `Half ${index + 1}`,
    ...spellSummaryFor(card, seats, turnState, controllerSeatId, index),
  }))
  const aftermathCost = splitFaces[1]?.aftermathCost
  return { ...summary, ...(aftermathCost ? { aftermathCost } : {}), splitFaces }
}

function spellSummaryFor(card, seats, turnState, controllerSeatId, faceIndex, faceSpell = null) {
  const spell = faceSpell ?? getCardSpell(card, faceIndex)
  if (!spell) return null
  const ruleDefinition = getCardRuleDefinition(card)
  const ownerSeatId = Number.isSafeInteger(controllerSeatId)
    ? controllerSeatId
    : Number.isSafeInteger(card?.ownerSeatId)
      ? card.ownerSeatId
      : seats.find((seat) => [seat.handCards, seat.graveyardCards, seat.exileCards, seat.mainDeck]
        .some((zone) => zone?.some((item) => item.id === card?.id)))?.id
  const casterHasStatuary = seats.find((seat) => seat.id === ownerSeatId)?.battlefieldCards
    ?.some((permanent) =>
      cardHasRule(permanent, 'grantsImproviseToNonartifactSpells') === true) === true
  const hasGrantedImprovise = casterHasStatuary
    && !/\bArtifact\b/i.test(deriveCardCharacteristics(
      card,
      getBattlefieldContinuousEffects(seats),
      seats,
      turnState,
    ).typeLine.split(/\s+[—-]/, 1)[0])
  const payer = seats.find((seat) => seat.id === ownerSeatId)
  const lifeCostOffers = (payer?.battlefieldCards ?? []).some((permanent) => getCardRuleDefinition(permanent)?.spellLifeCosts)
    ? spellLifeCostOffers(seats, ownerSeatId, deriveCardCharacteristics(card, getBattlefieldContinuousEffects(seats), seats, turnState),
      (permanent) => hasLostAllAbilities(permanent, seats, turnState) ? null : getCardRuleDefinition(permanent))
      .map((offer) => ({ ...offer, sourceName: payer.battlefieldCards.find((permanent) => permanent.id === offer.sourceCardId)?.name ?? '' }))
    : []
  const hasFlash = spell.permanent.type === 'creature'
    && Array.isArray(card?.keywords)
    && card.keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'flash')
  const targetPermanentFilter = spell.effect
    ?.find((instruction) =>
      isDestroyPermanentInstruction(instruction) || isExilePermanentInstruction(instruction))?.targetFilter
    ?? spell.target.permanentFilter
  const targetCreatureFilter = spell.effect
    ?.find((instruction) =>
      isDestroyCreatureInstruction(instruction) || isExileCreatureInstruction(instruction))?.targetFilter
  const targetCreaturePower = spell.effect
    ?.find((instruction) =>
      isDestroyCreatureInstruction(instruction) || isExileCreatureInstruction(instruction))?.targetPower
  const modeTargetKinds = Array.isArray(spell.modes)
    ? spell.modes.map((mode) => combinedClientTargetKind(declaredTargetsOf(mode.instructions).map((target) =>
      spell.modeCount && target.zone === 'graveyard' ? 'graveyardCard' : declaredTargetClientKind(target))))
    : []
  const declaredClientKind = spell.target.kind !== undefined || spell.modeCount ? undefined
    : combinedClientTargetKind([...declaredTargetsOf(spell.effect).map(declaredTargetClientKind),
      ...modeTargetKinds.filter((kind) => kind !== undefined)])
  const targetStackKinds = declaredClientKind === 'spell' ? declaredStackKinds(declaredTargetsOf(spell.effect)) : undefined
  const declared = declaredTargetsOf(spell.effect)
  const targetGroups = spell.target.kind === undefined && !spell.modeCount && (targetGroupDeclarations(declared) !== null
    || offersSpellOrPermanent([declared, ...(spell.modes ?? []).map((mode) => declaredTargetsOf(mode.instructions))])) || spellTargetsOffered(spell)
  const pairedDeclarations = !targetGroups && spell.target.kind === undefined && !spell.modeCount ? pairedTargetDeclarations(declared) : null
  const modeHasGroups = (mode) => offersSpellOrPermanent([declaredTargetsOf(mode.instructions)])
    || Boolean(spell.modeCount) && (modeTargetsOffered(mode) || targetGroupDeclarations(declaredTargetsOf(mode.instructions)) !== null)
  const countedTarget = pairedDeclarations || targetGroups ? undefined
    : declaredTargetsOf(spell.effect).find((target) => Number.isSafeInteger(target.maxTargets))
  const divideAmount = clientDivideAmount(seats, turnState, controllerSeatId, card, countedTarget)
  const pairedTargetRequirements = pairedDeclarations
    ? pairedDeclarations.map((target) => ({
      ...Object.fromEntries(Object.entries(target).filter(([key]) => key.startsWith('require') || key === 'where')),
      ...(target.seatId !== undefined ? { allowPlayers: true } : {}),
      ...(target.cardId === undefined && target.stackObjectId === undefined ? { playersOnly: true } : {}),
      ...(target.minTargets === 0 ? { optional: true } : {}),
      ...(target.kickedTargets === 1 ? { optional: true, onlyIfKicked: true } : {}),
      ...(target.kickedTargets === 0 ? { optional: true, unlessKicked: true } : {}),
      ...(target.zone === 'graveyard' ? { graveyard: true } : {}),
      ...(target.stackObjectId !== undefined ? { stackSpell: true } : {}),
    }))
    : null
  return {
    speed: spell.speed,
    targetKind: targetGroups ? undefined : countedTarget?.zone === 'graveyard' ? 'graveyardCard'
      : spell.target.kind ?? declaredClientKind ?? (pairedTargetRequirements ? 'creatureOrPlayer' : undefined),
    ...(spell.cost.additional?.length ? { additionalCosts: spell.cost.additional.map(describeCostPart) } : {}),
    ...(spell.castOptions.flashbackParts?.length ? { flashbackCosts: spell.castOptions.flashbackParts.map(describeCostPart) } : {}),
    ...(spell.cost.additionalChoice?.length
      ? { additionalCostChoices: spell.cost.additionalChoice.map((choice) => choice.map(describeCostPart)) } : {}),
    ...(spell.cost.alternatives?.length
      ? { alternativeCosts: spell.cost.alternatives.map((alternative) => alternative.parts.map(describeCostPart)) } : {}),
    ...(spell.cost.optional?.length
      ? { optionalCosts: spell.cost.optional.map((cost) => ({ id: cost.id, parts: cost.parts.map(describeCostPart) })) } : {}),
    ...(countedTarget ? {
      targetCount: { min: divideAmount === 0 || divideAmount === 'X' ? 0 : Math.min(countedTarget.minTargets, countedTarget.kickedMinTargets ?? countedTarget.minTargets), max: divideAmount === 0 ? 0 : Math.max(countedTarget.maxTargets, countedTarget.kickedTargets ?? 0) },
      targetRequirements: Object.fromEntries(Object.entries(countedTarget)
        .filter(([key]) => key.startsWith('require') || key === 'where')),
      ...(countedTarget.seatId === 'targetSeat' ? { targetCountPlayers: true } : {}),
      ...(countedTarget.xTargets ? { targetCountX: countedTarget.xTargets } : {}),
      ...(divideAmount !== undefined ? { targetDivideAmount: divideAmount } : {}),
      ...(Number.isSafeInteger(countedTarget.maxTotalManaValue) ? { targetMaxTotalManaValue: countedTarget.maxTotalManaValue } : {}),
    } : {}),
    ...(targetStackKinds ? { targetStackKinds } : {}),
    ...(pairedTargetRequirements ? { pairedTargetRequirements } : {}),
    ...(targetGroups ? { targetGroups: true } : {}),
    ...(!countedTarget && !targetGroups && declaredTargetsOf(spell.effect)[0]?.where && spell.traits?.kickerWidensStackTarget !== true
      ? { targetWhere: structuredClone(declaredTargetsOf(spell.effect)[0].where) } : {}),
    ...(spell.target.permanentWhere ? { targetWhere: structuredClone(spell.target.permanentWhere) } : {}),
    ...(targetPermanentFilter && targetPermanentFilter !== 'nonlandPermanent' ? { targetPermanentFilter } : {}),
    ...(targetCreatureFilter ? { targetCreatureFilter } : {}),
    ...(Number.isSafeInteger(targetCreaturePower) ? { targetCreaturePower } : {}),
    ...(spell.target.aftermathKind !== undefined ? { aftermathTargetKind: spell.target.aftermathKind } : {}),
    ...(spell.target.controller ? { targetController: spell.target.controller } : {}),
    ...(spell.permanent.aura === true ? { aura: true } : {}),
    ...(spell.permanent.livingWeapon ? { livingWeapon: true } : {}),
    ...(spell.castOptions.offspring ? { offspringCost: spell.castOptions.offspring } : {}),
    ...(spell.castOptions.mayhem ? { mayhemCost: spell.castOptions.mayhem } : {}),
    ...(spell.castOptions.freerunning ? { freerunningCost: spell.castOptions.freerunning } : {}),
    ...(spell.castOptions.prowl ? { prowlCost: spell.castOptions.prowl } : {}),
    ...(spell.castOptions.miracle ? { miracleCost: spell.castOptions.miracle } : {}),
    ...(spell.castOptions.sneak ? { sneakCost: spell.castOptions.sneak } : {}),
    ...(spell.readAhead === true ? { readAhead: true } : {}),
    ...(spell.castOptions.impending
      ? { impendingCost: spell.castOptions.impending, impendingAmount: spell.castOptions.impendingAmount }
      : {}),
    ...(spell.castOptions.webSlinging ? { webSlingingCost: spell.castOptions.webSlinging } : {}),
    ...(spell.cost.compleated === true ? { compleated: true } : {}),
    ...(spell.cipher === true ? { cipher: true } : {}),
    ...(spell.cost.phyrexianMana ? { phyrexianManaSymbols: spell.cost.phyrexianMana } : {}),
    ...(spell.readAheadFinalChapter ? { readAheadFinalChapter: spell.readAheadFinalChapter } : {}),
    ...(spell.offering ? { offering: true } : {}),
    ...(spell.offeringSubtype ? { offeringSubtype: spell.offeringSubtype } : {}),
    ...(spell.prowlSubtype ? { prowlSubtype: spell.prowlSubtype } : {}),
    ...(spell.prowlSubtypes ? { prowlSubtypes: spell.prowlSubtypes } : {}),
    ...(spell.castOptions.prototype ? { prototypeCost: spell.castOptions.prototype } : {}),
    ...(spell.castOptions.mutate ?? card?.keywordCosts?.Mutate
      ? { mutateCost: spell.castOptions.mutate ?? card.keywordCosts.Mutate }
      : {}),
    ...(spell.castOptions.morph ? { morphCost: spell.castOptions.morph } : {}),
    ...(spell.castOptions.bestow ? { bestowCost: spell.castOptions.bestow } : {}),
    ...(spell.castOptions.harmonize || getGrantedHarmonizeCost(card, turnState, getCardSpell)
      ? { harmonizeCost: spell.castOptions.harmonize ?? getGrantedHarmonizeCost(card, turnState, getCardSpell) } : {}),
    ...(() => {
      const granted = !spell.castOptions.beamMeUp
        ? getGrantedBeamMeUp(seats, turnState, ownerSeatId, card, { getCardSpell, cardHasRule, hasLostAllAbilities })
        : null
      const cost = spell.castOptions.beamMeUp ?? granted?.manaCost
      if (!cost) return {}
      const ownerSeat = Array.isArray(seats) && Number.isSafeInteger(ownerSeatId)
        ? seats.find((entry) => entry.id === ownerSeatId)
        : null
      const prohibitedIds = ownerSeat && turnState
        ? (ownerSeat.battlefieldCards ?? [])
          .filter((perm) => deriveCardCharacteristics(perm, turnState.continuousEffects ?? [], seats, turnState)?.cantBeBeamedUp === true)
          .map((perm) => perm.id)
        : []
      const excludeCardIds = [...new Set([...(granted?.excludeCardIds ?? []), ...prohibitedIds])]
      return {
        beamMeUpCost: cost,
        ...(excludeCardIds.length ? { beamMeUpExcludeCardIds: excludeCardIds } : {}),
      }
    })(),
    ...(() => {
      const granted = getGrantedReplicateCostP65a(seats, turnState, controllerSeatId, card, { cardHasRule, hasLostAllAbilities, getCardSpell, getCardRuleDefinition })
      return granted ? { replicateCost: granted } : {}
    })(),
    ...(spell.castOptions.squad ? { squadCost: spell.castOptions.squad } : {}),
    ...(spell.castOptions.disturb ? { disturbCost: spell.castOptions.disturb, disturb: true } : {}),
    ...(spell.castOptions.moreThanMeetsTheEye
      ? {
        moreThanMeetsTheEyeCost: spell.castOptions.moreThanMeetsTheEye,
        moreThanMeetsTheEye: true,
      }
      : {}),
    ...(spell.castOptions.recover ? { recoverCost: spell.castOptions.recover } : {}),
    ...(spell.spree ? { spree: true } : {}),
    ...(spell.tiered ? { tiered: true } : {}),
    ...(Number.isSafeInteger(spell.teamwork) ? { teamwork: spell.teamwork } : {}),
    ...(spell.permanent.sunburst ? { sunburst: true } : {}),
    ...(spell.castOptions.disguise ? { disguiseCost: spell.castOptions.disguise } : {}),
    ...(spell.demonstrate ? { demonstrate: true } : {}),
    ...(spell.epic ? { epic: true } : {}),
    ...(spell.paradigm ? { paradigm: true } : {}),
    ...(spell.castOptions.awaken ? { awakenCost: spell.castOptions.awaken } : {}),
    ...(spell.castOptions.awakenAmount !== undefined ? { awakenAmount: spell.castOptions.awakenAmount } : {}),
    ...(spell.casualty !== undefined ? { casualty: spell.casualty } : {}),
    ...(spell.conspire ? { conspire: true } : {}),
    ...(spell.castOptions.gift ? { gift: structuredClone(spell.castOptions.gift) } : {}),
    ...(spell.castOptions.overload ? { overloadCost: spell.castOptions.overload } : {}),
    ...(spell.castOptions.foretell ? { foretellCost: spell.castOptions.foretell } : {}),
    ...(spell.castOptions.strive ? { striveCost: spell.castOptions.strive } : {}),
    ...(spell.castOptions.splice ? { splice: structuredClone(spell.castOptions.splice) } : {}),
    ...(spell.cost.noMana === true ? { noManaCost: true } : {}),
    ...(spell.cost.x ? { variableManaCost: true } : {}),
    ...(spell.traits?.kickerX ? { kickerX: true } : {}),
    ...(lifeCostOffers.length ? { lifeCostOffers } : {}),
    ...(hasFlash ? { flash: true } : {}),
    ...(spell.traits?.flashCost ? { flashCost: structuredClone(spell.traits.flashCost) } : {}),
    ...(spell.castOptions.kicker ? { kickerCost: spell.castOptions.kicker } : {}),
    ...(spell.castOptions.buyback ? { buybackCost: spell.castOptions.buyback } : {}),
    ...(spell.castOptions.blitz ? { blitzCost: spell.castOptions.blitz } : {}),
    ...(spell.castOptions.blitzLifePayment ? { blitzLifePayment: spell.castOptions.blitzLifePayment } : {}),
    ...(spell.castOptions.dash ? { dashCost: spell.castOptions.dash } : {}),
    ...(spell.castOptions.spectacle ? { spectacleCost: spell.castOptions.spectacle } : {}),
    ...(spell.castOptions.surge ? { surgeCost: spell.castOptions.surge } : {}),
    ...(spell.modeCount ? { modeCount: { ...spell.modeCount } } : {}),
    ...(Array.isArray(spell.modes)
      ? {
        modes: spell.modes.map((mode, index) => ({
          label: mode.label,
          ...(modeHasGroups(mode) ? { targetGroups: true } : {}),
          ...(modeTargetKinds[index] && !modeHasGroups(mode) ? { targetKind: modeTargetKinds[index] } : {}),
          ...(spell.modeCount && !modeHasGroups(mode) && declaredTargetsOf(mode.instructions)[0] ? {
            targetRequirements: Object.fromEntries(Object.entries(declaredTargetsOf(mode.instructions)[0])
              .filter(([key]) => key.startsWith('require') || key === 'where')),
            ...(Number.isSafeInteger(declaredTargetsOf(mode.instructions)[0].maxTargets) ? {
              targetCount: { min: declaredTargetsOf(mode.instructions)[0].minTargets,
                max: declaredTargetsOf(mode.instructions)[0].maxTargets },
              ...(declaredTargetsOf(mode.instructions)[0].sameController === true ? { targetSameController: true } : {}),
            } : {}),
          } : {}),
          ...(mode.cost ? { cost: structuredClone(mode.cost) } : {}),
        })),
      }
      : {}),
    ...(spell.castOptions.aftermath ? { aftermathCost: spell.castOptions.aftermath } : {}),
    ...(spell.castOptions.entwine ? { entwineCost: spell.castOptions.entwine } : {}),
    ...(spell.castOptions.escalate ? { escalateCost: spell.castOptions.escalate } : {}),
    ...(spell.castOptions.fuse ? { fuseCost: spell.castOptions.fuse } : {}),
    ...(spell.castOptions.cleave ? { cleaveCost: spell.castOptions.cleave } : {}),
    ...(spell.traits.cantBeCountered ? { cantBeCountered: true } : {}),
    ...(spell.traits.rebound ? { rebound: true } : {}),
    ...(spell.permanent.riot ? { riot: true } : {}),
    ...(spell.permanent.backup ? { backup: spell.permanent.backup } : {}),
    ...(spell.permanent.amplify ? { amplify: spell.permanent.amplify } : {}),
    ...(Array.isArray(spell.cost.hybridMana)
      ? { hybridManaSymbols: structuredClone(spell.cost.hybridMana) }
      : {}),
    ...(spell.castOptions.evoke ? { evokeCost: spell.castOptions.evoke } : {}),
    ...(spell.castOptions.emerge ? { emergeCost: spell.castOptions.emerge } : {}),
    ...(spell.castOptions.escape ? { escapeCost: spell.castOptions.escape } : {}),
    ...(spell.castOptions.escapeExileCount ? { escapeExileCount: spell.castOptions.escapeExileCount } : {}),
    ...(!spell.castOptions.escape && graveyardKeywordGrants(seats, turnState, card, 'escape').length
      ? { escapeCost: { ...(spell.cost.mana ?? { generic: 0 }) }, escapeExileCount: 3 } : {}),
    ...(spell.castOptions.confessionDialEscape
      ? { confessionDialEscapeCost: spell.castOptions.confessionDialEscape,
        confessionDialEscapeExileCount: spell.castOptions.confessionDialEscapeExileCount } : {}),
    ...(spell.castOptions.grimCaptainEscape
      ? { grimCaptainEscapeCost: spell.castOptions.grimCaptainEscape,
        grimCaptainEscapeExileCount: spell.castOptions.grimCaptainEscapeExileCount } : {}),
    ...(spell.castOptions.jumpStart || graveyardKeywordGrants(seats, turnState, card, 'jumpStart').length ? { jumpStart: true } : {}),
    ...(spell.castOptions.retrace || graveyardKeywordGrants(seats, turnState, card, 'retrace').length ? { retrace: true } : {}),
    ...(spell.castOptions.warp ? { warp: true, warpCost: spell.castOptions.warp } : {}),
    ...(spell.castOptions.madnessX ? { madnessX: true } : {}),
    ...(spell.castOptions.madnessLifePayment ? { madnessLifePayment: spell.castOptions.madnessLifePayment } : {}),
    ...(spell.castOptions.cleaveX ? { cleaveX: true } : {}),
    ...(spell.castOptions.freerunningX ? { freerunningX: true } : {}),
    ...(spell.castOptions.freerunningParts?.length ? { freerunningCosts: spell.castOptions.freerunningParts.map(describeCostPart) } : {}),
    ...(spell.castOptions.spliceParts?.length ? { spliceCosts: spell.castOptions.spliceParts.map(describeCostPart) } : {}),
    ...(spell.traits?.treasureOnlyAlternativeMana ? { treasureOnlyAlternativeMana: spell.traits.treasureOnlyAlternativeMana } : {}),
    ...(card?.keywords?.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'bargain')
      ? { bargain: true }
      : {}),
    ...(spell.cost.affinityFor ? { affinityFor: spell.cost.affinityFor } : {}),
    ...(card?.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'devoid')
      ? { devoid: true }
      : {}),
    ...(card?.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'convoke')
      ? { convoke: true }
      : {}),
    ...(card?.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'delve')
      ? { delve: true }
      : {}),
    ...(hasGrantedImprovise
      || card?.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'improvise')
      ? { improvise: true }
      : {}),
    ...(graveyardCastStatic(seats, turnState, card, controllerSeatId) ? { graveyardCastPermitted: true } : {}),
    ...(ruleDefinition?.flashbackCost || graveyardKeywordGrants(seats, turnState, card, 'flashback').length
      ? { flashback: true } : {}),
    ...(ruleDefinition?.madnessCost ? { madness: true } : {}),
  }
}
