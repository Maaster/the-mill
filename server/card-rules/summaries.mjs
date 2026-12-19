import { getGrantedBeamMeUp } from '../engine/damage-history.mjs'
import { printedManaCost } from '../engine/object-characteristics.mjs'

import { ruleOfActive, normalizeSpell } from '../engine/card-definition.mjs'
import {
  getGrantedEncoreSummary,
  parseKeywordManaFallback,
} from '../engine/domains/ability-grants-and-emblems.mjs'
import {
  getGrantedEncoreP65a,
  getGrantedHarmonizeCost,
  getGrantedReplicateCostP65a,
} from '../engine/domains/trigger-and-counter-statics.mjs'
import { exhaustReusable, grantedNinjutsu, powerUpAvailable } from '../engine/keyword-action-costs.mjs'
import { spellFaceKind, spellFaceView } from '../faces/spell-faces.mjs'
import { isModalPermanentBack, modalBackCost, modalBackView } from '../faces/modal-faces.mjs'
import { twoTypeCyclingSearch } from '../engine/player-and-venture-rules.mjs'
import { describeCostPart, spellLifeCostOffers } from '../engine/cost-labels.mjs'
import {
  isCreateTokensInstruction,
  isDealDamageToEachOpponentInstruction,
  isDestroyCreatureInstruction,
  isDestroyPermanentInstruction,
  isExileCreatureInstruction,
  isExilePermanentInstruction,
} from '../../shared/program-inspect.ts'
import { targetGroupDeclarations } from '../engine/target-groups.mjs'
import { offersSpellOrPermanent } from '../engine/target-group-choice.mjs'
import {
  combinedClientTargetKind,
  declaredStackKinds,
  declaredTargetClientKind,
  declaredTargetsOf,
  modeTargetsOffered,
  pairedTargetDeclarations,
  spellTargetsOffered,
} from '../rules-stack/declared-targets.mjs'
import { matchesObject } from '../engine/filters.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceCondition,
  findBattlefieldCard,
  getCardIntensity,
  getKeywordValue,
  hasCreatureSubtype,
  hasLostAllAbilities,
  isValidKeywordCosts,
} from '../rules-characteristics.mjs'
import { craftKeywordAbility } from '../engine/craft.mjs'
import { graveyardKeywordGrants } from '../rules-casting/graveyard-cast-statics.mjs'
import { graveyardCastStatic } from '../rules-casting/graveyard-cast-statics.mjs'
import { clientDivideAmount } from '../rules-targeting/target-inference.mjs'
import {
  cardHasRule,
  getCardAdventureSpellDefinition,
  getCardLandRulesDefinition,
  getCardRuleDefinition,
  getCardSpell,
  hasKeyword,
  parseFixedManaCost,
  textFactsOf,
} from './surfaces.mjs'
import { getBattlefieldContinuousEffects } from './statics.mjs'

// The client's summary of a card's spell. A split card's summary is its
// first half's, plus `splitFaces`: each half's own summary, which the cast
// dialog switches to once the caster picks a half (choices.splitFaceIndex).
export function getCardSpellSummary(card, seats = [], turnState = {}, controllerSeatId) {
  const summary = spellSummaryFor(card, seats, turnState, controllerSeatId, 0)
  // MF1: an Adventure's, Omen's, or Vengeance's spell face, cast instead of the permanent
  // (choices.adventureFaceIndex). Vengeance faces are cast only from the graveyard.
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
  // T2: a modal double-faced card's nonland permanent back face (choices.modalBackFace).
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
  // EK4: an Aftermath half is cast from the graveyard ("Cast with Aftermath").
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
  // RV43: the Defilers' optional life payments, with the name of the permanent that offers each.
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
    // SN5: an Aura's "Enchant artifact [or creature]".
    ?? spell.target.permanentFilter
  const targetCreatureFilter = spell.effect
    ?.find((instruction) =>
      isDestroyCreatureInstruction(instruction) || isExileCreatureInstruction(instruction))?.targetFilter
  const targetCreaturePower = spell.effect
    ?.find((instruction) =>
      isDestroyCreatureInstruction(instruction) || isExileCreatureInstruction(instruction))?.targetPower
  // A spell whose effect programs declare its target (imported and authored
  // definitions) has no legacy targetKind; the client picks by a derived one.
  const modeTargetKinds = Array.isArray(spell.modes)
    ? spell.modes.map((mode) => combinedClientTargetKind(declaredTargetsOf(mode.instructions).map((target) =>
      spell.modeCount && target.zone === 'graveyard' ? 'graveyardCard' : declaredTargetClientKind(target))))
    : []
  const declaredClientKind = spell.target.kind !== undefined || spell.modeCount ? undefined
    : combinedClientTargetKind([...declaredTargetsOf(spell.effect).map(declaredTargetClientKind),
      ...modeTargetKinds.filter((kind) => kind !== undefined)])
  const targetStackKinds = declaredClientKind === 'spell' ? declaredStackKinds(declaredTargetsOf(spell.effect)) : undefined
  // "Up to N targets": the client asks for the cards as a list.
  // TT1: a first and a second card target, each with its own requirements.
  const declared = declaredTargetsOf(spell.effect)
  // Target groups (engine/target-groups.mjs): the server offers each one as the spell is cast (engine/target-group-choice.mjs).
  // So is a spell-or-permanent target, also a mode's.
  const targetGroups = spell.target.kind === undefined && !spell.modeCount && (targetGroupDeclarations(declared) !== null
    || offersSpellOrPermanent([declared, ...(spell.modes ?? []).map((mode) => declaredTargetsOf(mode.instructions))])) || spellTargetsOffered(spell)
  const pairedDeclarations = !targetGroups && spell.target.kind === undefined && !spell.modeCount ? pairedTargetDeclarations(declared) : null
  // TQ1: an optional second paired target isn't a counted target.
  const modeHasGroups = (mode) => offersSpellOrPermanent([declaredTargetsOf(mode.instructions)])
    || Boolean(spell.modeCount) && (modeTargetsOffered(mode) || targetGroupDeclarations(declaredTargetsOf(mode.instructions)) !== null)
  const countedTarget = pairedDeclarations || targetGroups ? undefined
    : declaredTargetsOf(spell.effect).find((target) => Number.isSafeInteger(target.maxTargets))
  const divideAmount = clientDivideAmount(seats, turnState, controllerSeatId, card, countedTarget)
  const pairedTargetRequirements = pairedDeclarations
    ? pairedDeclarations.map((target) => ({
      ...Object.fromEntries(Object.entries(target).filter(([key]) => key.startsWith('require') || key === 'where')),
      // ST1: a target that may also be a player ("target player or
      // planeswalker", "any target"): the client lists the players too;
      // ST3: a player only ("target player"), only the players.
      ...(target.seatId !== undefined ? { allowPlayers: true } : {}),
      ...(target.cardId === undefined && target.stackObjectId === undefined ? { playersOnly: true } : {}),
      // TQ1: "up to one target ...": the client offers to choose none.
      ...(target.minTargets === 0 ? { optional: true } : {}),
      // SV2: a target chosen only with (or only without) the kicker paid: the
      // client offers to choose none, and the server checks which applies.
      ...(target.kickedTargets === 1 ? { optional: true, onlyIfKicked: true } : {}),
      ...(target.kickedTargets === 0 ? { optional: true, unlessKicked: true } : {}),
      // GT1: a card in a graveyard: the client lists the graveyards' cards.
      ...(target.zone === 'graveyard' ? { graveyard: true } : {}),
      // SV6: a spell on the stack: the client lists the spells.
      ...(target.stackObjectId !== undefined ? { stackSpell: true } : {}),
    }))
    : null
  return {
    speed: spell.speed,
    targetKind: targetGroups ? undefined : countedTarget?.zone === 'graveyard' ? 'graveyardCard'
      // ST3: two paired targets the client asks for one by one, whatever kinds they are.
      : spell.target.kind ?? declaredClientKind ?? (pairedTargetRequirements ? 'creatureOrPlayer' : undefined),
    // Casting costs beyond the mana cost, for the cast dialog.
    ...(spell.cost.additional?.length ? { additionalCosts: spell.cost.additional.map(describeCostPart) } : {}),
    // NK1: paid beside the flashback cost's mana.
    ...(spell.castOptions.flashbackParts?.length ? { flashbackCosts: spell.castOptions.flashbackParts.map(describeCostPart) } : {}),
    ...(spell.cost.additionalChoice?.length
      ? { additionalCostChoices: spell.cost.additionalChoice.map((choice) => choice.map(describeCostPart)) } : {}),
    // "You may pay ... rather than pay this spell's mana cost": each alternative's
    // parts (whether its condition holds is checked when casting).
    ...(spell.cost.alternatives?.length
      ? { alternativeCosts: spell.cost.alternatives.map((alternative) => alternative.parts.map(describeCostPart)) } : {}),
    // Optional costs ("Kicker {2}{R}"), each with its name.
    ...(spell.cost.optional?.length
      ? { optionalCosts: spell.cost.optional.map((cost) => ({ id: cost.id, parts: cost.parts.map(describeCostPart) })) } : {}),
    ...(countedTarget ? {
      // GT5: with the kicker paid, a larger count (the server checks which applies).
      // RV45: an amount of 0 (or an X that may be 0) is divided among no targets.
      targetCount: { min: divideAmount === 0 || divideAmount === 'X' ? 0 : Math.min(countedTarget.minTargets, countedTarget.kickedMinTargets ?? countedTarget.minTargets), max: divideAmount === 0 ? 0 : Math.max(countedTarget.maxTargets, countedTarget.kickedTargets ?? 0) },
      targetRequirements: Object.fromEntries(Object.entries(countedTarget)
        .filter(([key]) => key.startsWith('require') || key === 'where')),
      ...(countedTarget.seatId === 'targetSeat' ? { targetCountPlayers: true } : {}),
      // "X target ..." / "up to X target ...": the count is limited by X (XT1).
      ...(countedTarget.xTargets ? { targetCountX: countedTarget.xTargets } : {}),
      ...(divideAmount !== undefined ? { targetDivideAmount: divideAmount } : {}),
      // GT3: "with total mana value 3 or less".
      ...(Number.isSafeInteger(countedTarget.maxTotalManaValue) ? { targetMaxTotalManaValue: countedTarget.maxTotalManaValue } : {}),
    } : {}),
    ...(targetStackKinds ? { targetStackKinds } : {}),
    ...(pairedTargetRequirements ? { pairedTargetRequirements } : {}),
    // A single declared target's filter ("target nonland permanent with mana
    // value 3 or less"), for the client's target list.
    ...(targetGroups ? { targetGroups: true } : {}),
    ...(!countedTarget && !targetGroups && declaredTargetsOf(spell.effect)[0]?.where && spell.traits?.kickerWidensStackTarget !== true
      ? { targetWhere: structuredClone(declaredTargetsOf(spell.effect)[0].where) } : {}),
    ...(spell.target.permanentWhere ? { targetWhere: structuredClone(spell.target.permanentWhere) } : {}),
    ...(targetPermanentFilter && targetPermanentFilter !== 'nonlandPermanent'
      ? { targetPermanentFilter }
      : {}),
    ...(targetCreatureFilter ? { targetCreatureFilter } : {}),
    ...(Number.isSafeInteger(targetCreaturePower) ? { targetCreaturePower } : {}),
    ...(spell.target.aftermathKind !== undefined
      ? { aftermathTargetKind: spell.target.aftermathKind }
      : {}),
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
    ...(spell.readAheadFinalChapter
      ? { readAheadFinalChapter: spell.readAheadFinalChapter }
      : {}),
    ...(spell.offering ? { offering: true } : {}),
    ...(spell.offeringSubtype ? { offeringSubtype: spell.offeringSubtype } : {}),
    ...(spell.prowlSubtype ? { prowlSubtype: spell.prowlSubtype } : {}),
    ...(spell.prowlSubtypes ? { prowlSubtypes: spell.prowlSubtypes } : {}),
    ...(spell.castOptions.prototype ? { prototypeCost: spell.castOptions.prototype } : {}),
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
    // PO1: the cost for each target beyond the first; what the card may be spliced onto.
    ...(spell.castOptions.strive ? { striveCost: spell.castOptions.strive } : {}),
    ...(spell.castOptions.splice ? { splice: structuredClone(spell.castOptions.splice) } : {}),
    ...(spell.cost.noMana === true ? { noManaCost: true } : {}),
    ...(spell.cost.x ? { variableManaCost: true } : {}),
    // RV43: "Kicker {X}": the cast dialog asks X while the kicker is checked.
    ...(spell.traits?.kickerX ? { kickerX: true } : {}),
    // RV43: the Defilers' life payments this spell may take, for the cast dialog.
    ...(lifeCostOffers.length ? { lifeCostOffers } : {}),
    ...(hasFlash ? { flash: true } : {}),
    // KC5: castable at instant speed for {N} more.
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
            // EB1: "up to two target ..." in a mode: the client asks for a list.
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
    ...(spell.castOptions.buyback ? { buybackCost: spell.castOptions.buyback } : {}),
    ...(spell.castOptions.blitz ? { blitzCost: spell.castOptions.blitz } : {}),
    ...(spell.castOptions.blitzLifePayment ? { blitzLifePayment: spell.castOptions.blitzLifePayment } : {}),
    ...(spell.castOptions.evoke ? { evokeCost: spell.castOptions.evoke } : {}),
    ...(spell.castOptions.emerge ? { emergeCost: spell.castOptions.emerge } : {}),
    ...(spell.castOptions.escape ? { escapeCost: spell.castOptions.escape } : {}),
    ...(spell.castOptions.escapeExileCount ? { escapeExileCount: spell.castOptions.escapeExileCount } : {}),
    // PZ2: escape a permanent grants: the card's mana cost and three other cards.
    ...(!spell.castOptions.escape && graveyardKeywordGrants(seats, turnState, card, 'escape').length
      ? { escapeCost: { ...(spell.cost.mana ?? { generic: 0 }) }, escapeExileCount: 3 } : {}),
    ...(spell.castOptions.confessionDialEscape
      ? { confessionDialEscapeCost: spell.castOptions.confessionDialEscape,
        confessionDialEscapeExileCount: spell.castOptions.confessionDialEscapeExileCount } : {}),
    ...(spell.castOptions.grimCaptainEscape
      ? { grimCaptainEscapeCost: spell.castOptions.grimCaptainEscape,
        grimCaptainEscapeExileCount: spell.castOptions.grimCaptainEscapeExileCount } : {}),
    ...(spell.castOptions.jumpStart || graveyardKeywordGrants(seats, turnState, card, 'jumpStart').length ? { jumpStart: true } : {}),
    // PZ2: also retrace a permanent grants to the card in your graveyard.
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
    // PZ3: a permanent's permission to cast it from your graveyard this turn.
    ...(graveyardCastStatic(seats, turnState, card, controllerSeatId) ? { graveyardCastPermitted: true } : {}),
    // PZ2: flashback a permanent grants to the card in your graveyard.
    ...(ruleDefinition?.flashbackCost || graveyardKeywordGrants(seats, turnState, card, 'flashback').length
      ? { flashback: true } : {}),
    ...(ruleDefinition?.madnessCost ? { madness: true } : {}),
  }
}

export function getCardKeywordAbilitySummary(card, seats = [], turnState = undefined) {
  const ruleDefinition = getCardRuleDefinition(card)
  if (card?.isMorphedFaceDown === true || card?.isDisguisedFaceDown === true
    || card?.isCloakedFaceDown === true || card?.isManifestedFaceDown === true) {
    const summary = {}
    const spellDefinition = getCardSpell(card)
    const morphCost = spellDefinition?.castOptions?.morph
    const isMegamorph = hasKeyword(card, 'Megamorph')
    if (morphCost && card.keywords?.some((keyword) => typeof keyword === 'string'
      && ['morph', 'megamorph'].includes(keyword.toLocaleLowerCase('en')))) {
      summary.morph = {
        keyword: isMegamorph ? 'Megamorph' : 'Morph',
        sourceZone: 'battlefield',
        manaCost: morphCost,
        ...(isMegamorph ? { megamorph: true } : {}),
        ...(spellDefinition?.castOptions?.morphX ? { x: true } : {}),
        ...(spellDefinition?.castOptions?.morphXMultiplier !== undefined ? { xMultiplier: spellDefinition.castOptions.morphXMultiplier } : {}),
        ...(spellDefinition?.castOptions?.morphCostParts ? { costParts: structuredClone(spellDefinition.castOptions.morphCostParts) } : {}),
      }
    }
    if (card.isCloakedFaceDown === true || card.isManifestedFaceDown === true) {
      const typeLine = card.card_faces?.[0]?.type_line ?? card.type_line?.split('//')[0] ?? ''
      const manaCost = parseFixedManaCost(card.mana_cost)
      if (/\bCreature\b/i.test(typeLine) && manaCost) {
        summary.disguise = { keyword: 'Turn face up', sourceZone: 'battlefield', manaCost }
      }
    }
    if (!summary.disguise) {
      const definedDisguiseCost = spellDefinition?.castOptions?.disguise
      const disguiseCost = (Array.isArray(definedDisguiseCost?.hybrid) ? definedDisguiseCost : null)
        ?? card.keywordCosts?.Disguise
        ?? definedDisguiseCost
        ?? getCardLandRulesDefinition(card)?.disguiseCost
      if (disguiseCost && (card.isDisguisedFaceDown === true || hasKeyword(card, 'Disguise'))) {
        summary.disguise = {
          keyword: 'Disguise',
          sourceZone: 'battlefield',
          manaCost: disguiseCost,
          ...(spellDefinition?.castOptions?.disguiseX === true ? { x: true, xMultiplier: spellDefinition.castOptions.disguiseXMultiplier ?? 1 } : {}),
          ...(spellDefinition?.castOptions?.disguiseCostReduction !== undefined
            ? { costReduction: structuredClone(spellDefinition.castOptions.disguiseCostReduction) } : {}),
        }
      }
    }
    return Object.keys(summary).length > 0 ? summary : null
  }
  const definitions = ruleDefinition?.keywordAbilities ?? {}
  const hasSlivercyclingGrant = seats.some((seat) =>
    seat.battlefieldCards?.some((battlefieldCard) => battlefieldCard.isFlipped !== true
      && cardHasRule(battlefieldCard, 'grantsSlivercycling')))
  const hasSliverSubtype = hasCreatureSubtype(card, 'Sliver')
  const grantDefinition = {
    keyword: 'Slivercycling',
    sourceZone: 'hand',
    manaCost: { generic: 3 },
    searchKind: 'subtype',
    searchValue: 'Sliver',
    searchLabel: 'Sliver',
  }
  const summary = {}
  if (hasKeyword(card, 'Intensity')) {
    summary.intensity = {
      keyword: 'Intensity',
      sourceZone: 'battlefield',
      amount: getCardIntensity(card),
    }
  }
  for (const [ability, definition] of Object.entries(definitions)) {
    if (ability === 'exhaust') continue
    if (!['equip', 'crew'].includes(ability)
      && !card?.keywords?.some((keyword) =>
        typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === definition.keyword.toLocaleLowerCase('en'))) {
      continue
    }
    if (definition.requiresSlivercyclingGrant && !hasSlivercyclingGrant) continue
    const amount = ability === 'scavenge'
      ? typeof card.power === 'string' && /^-?\d+$/.test(card.power) ? Number(card.power) : null
      : Number.isSafeInteger(definition.amount)
        ? definition.amount
        : getKeywordValue(card, definition.keyword)
    summary[ability] = {
      ...definition,
      ...(Number.isSafeInteger(amount) && amount >= 0 ? { amount } : {}),
    }
  }
  if (card?.isFlipped !== true && /\bArtifact\b/i.test((card?.type_line ?? '').split('—', 1)[0])
    && /\bVehicle\b/i.test(card?.type_line ?? '')) {
    const crew = textFactsOf(card).crew
      ?? (Number.isSafeInteger(getKeywordValue(card, 'Crew')) ? { amount: getKeywordValue(card, 'Crew') } : null)
    if (crew) {
      summary.crew = {
        ...(summary.crew ?? {}),
        keyword: 'Crew',
        sourceZone: 'battlefield',
        amount: crew.amount,
        manaCost: {},
        ...(crew.oncePerTurn ? { oncePerTurn: true } : {}),
      }
    }
  }
  // "Can be activated an additional time" (Wonder Man): used only when no activation is left.
  if (summary.powerUp) summary.powerUp.used = !powerUpAvailable(seats, findBattlefieldCard(seats, card?.id)?.seat.id, card, ruleOfActive(seats, turnState, 'keywordActionCostRules'), turnState)
  // B27: ninjutsu granted to the creature cards in a player's hand (Satoru Umezawa).
  const granted = grantedNinjutsu(seats, card, ruleOfActive(seats, turnState, 'keywordActionCostRules'))
  if (granted && !summary.ninjutsu) summary.ninjutsu = granted
  else if (granted) {
    const total = (cost) => Object.values(cost).reduce((sum, amount) => sum + (Number(amount) || 0), 0)
    const [first, other] = [summary.ninjutsu.manaCost, granted.manaCost].sort((left, right) => total(left) - total(right))
    summary.ninjutsu = { ...summary.ninjutsu, manaCost: first, otherManaCosts: [other] }
  }
  if (!summary.equip && Array.isArray(seats) && seats.length > 0 && card
    && /\bArtifact\b/i.test(card.type_line ?? '') && !/\bEquipment\b/i.test(card.type_line ?? '')) {
    const derivedForEquip = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
    if (Number.isSafeInteger(derivedForEquip?.bludgeonBrawlEquipCost)) {
      summary.equip = {
        keyword: 'Equip',
        sourceZone: 'battlefield',
        sorcerySpeed: true,
        manaCost: { generic: derivedForEquip.bludgeonBrawlEquipCost },
      }
    }
  }
  const printedSaddle = hasKeyword(card, 'Saddle') ? getKeywordValue(card, 'Saddle') : null
  const saddleOwnerSeat = seats.find((candidate) => (candidate.battlefieldCards ?? []).some((item) => item.id === card?.id))
  const grantedSaddles = []
  if (saddleOwnerSeat && turnState) {
    for (const perm of saddleOwnerSeat.battlefieldCards ?? []) {
      if (hasLostAllAbilities(perm, seats, turnState)) continue
      for (const entry of getCardRuleDefinition(perm)?.grantSaddles ?? []) {
        const ctx = { seats, turnState, events: [], bindings: {}, subject: null, stackObject: { controllerSeatId: saddleOwnerSeat.id, sourceCardId: perm.id } }
        if (entry.condition !== undefined && evaluateSourceCondition(entry.condition, seats, turnState, saddleOwnerSeat.id, perm.id) !== true) continue
        if (entry.filter !== undefined && !matchesObject(ctx, card, saddleOwnerSeat, entry.filter)) continue
        if (Number.isSafeInteger(entry.amount) && entry.amount >= 1) grantedSaddles.push(entry.amount)
      }
    }
  }
  const saddleCandidates = [
    ...(Number.isSafeInteger(printedSaddle) && printedSaddle > 0 ? [printedSaddle] : []),
    ...grantedSaddles,
  ]
  if (saddleCandidates.length > 0) {
    summary.saddle = {
      keyword: 'Saddle',
      sourceZone: 'battlefield',
      amount: Math.min(...saddleCandidates),
      sorcerySpeed: true,
    }
  }
  for (const [ability, keyword] of [
    ['auraSwap', 'Aura Swap'],
    ['reconfigure', 'Reconfigure'],
  ]) {
    const manaCost = card?.keywordCosts?.[keyword]
    if (hasKeyword(card, keyword) && manaCost && !Array.isArray(manaCost)) {
      summary[ability] = {
        keyword,
        sourceZone: 'battlefield',
        manaCost: { ...manaCost },
        ...(ability === 'reconfigure' ? { sorcerySpeed: true } : {}),
      }
    }
  }
  if (hasKeyword(card, 'Transmute')) {
    const manaCost = card.keywordCosts?.Transmute
    if (manaCost && !Array.isArray(manaCost) && isValidKeywordCosts({ Transmute: manaCost })) {
      summary.transmute = {
        keyword: 'Transmute',
        sourceZone: 'hand',
        manaCost: { ...manaCost },
        sorcerySpeed: true,
      }
    }
  }
  // Foretell (702.143a): a card with Foretell may be exiled from its owner's
  // hand face down for {2}; its spell definition carries the cost it is
  // later cast for (an imported `foretellCost`, for example).
  if (!summary.foretell && hasKeyword(card, 'Foretell') && getCardSpell(card)?.castOptions.foretell) {
    summary.foretell = { keyword: 'Foretell', sourceZone: 'hand', manaCost: { generic: 2 } }
  }
  // PO1: Plot (702.170a): exiled face up from its owner's hand for its plot cost.
  if (!summary.plot && hasKeyword(card, 'Plot') && getCardSpell(card)?.castOptions.plot) {
    summary.plot = { keyword: 'Plot', sourceZone: 'hand', manaCost: { ...getCardSpell(card).castOptions.plot }, sorcerySpeed: true }
  }
  if (hasKeyword(card, 'Augment')) {
    const manaCost = card.keywordCosts?.Augment
    summary.augment = {
      keyword: 'Augment',
      sourceZone: 'hand',
      ...(manaCost && !Array.isArray(manaCost) ? { manaCost: { ...manaCost } } : {}),
      sorcerySpeed: true,
    }
  }
  const forecast = ruleDefinition?.forecast
  // B27: an authored Forecast (keywordAbilities.forecast, with its cost) comes before the legacy one.
  if (hasKeyword(card, 'Forecast') && Array.isArray(forecast?.instructions) && !(summary.forecast && definitions.forecast)) {
    summary.forecast = {
      keyword: 'Forecast',
      sourceZone: 'hand',
      manaCost: card.keywordCosts?.Forecast,
      instructions: structuredClone(forecast.instructions),
      ...(forecast.targetKind ? { targetKind: forecast.targetKind } : {}),
      ...(forecast.requiresUntappedTarget === true ? { requiresUntappedTarget: true } : {}),
    }
  }
  if (hasKeyword(card, 'Specialize')) {
    const manaCost = card.keywordCosts?.Specialize
    const specializeFaceIndexes = getCardRuleDefinition(card)?.specializeFaceIndexes
    summary.specialize = {
      keyword: 'Specialize',
      sourceZone: 'battlefield',
      ...(manaCost && !Array.isArray(manaCost) ? { manaCost: { ...manaCost } } : {}),
      ...(specializeFaceIndexes ? { specializeFaceIndexes } : {}),
      used: Number.isSafeInteger(card.specializeFaceIndex) || card.specializePending === true,
      sorcerySpeed: true,
    }
  }
  const cyclingSearches = new Map([
    ['affinitycycling', ['affinitycycling', 'card-type', 'Artifact', 'artifact']],
    ['basic landcycling', ['basiclandcycling', 'basic-land', 'Basic Land', 'basic land']],
    ['landcycling', ['landcycling', 'card-type', 'Land', 'land']],
    ['plainscycling', ['plainscycling', 'land-subtype', 'Plains', 'Plains']],
    ['islandcycling', ['islandcycling', 'land-subtype', 'Island', 'Island']],
    ['swampcycling', ['swampcycling', 'land-subtype', 'Swamp', 'Swamp']],
    ['mountaincycling', ['mountaincycling', 'land-subtype', 'Mountain', 'Mountain']],
    ['forestcycling', ['forestcycling', 'land-subtype', 'Forest', 'Forest']],
    ['wizardcycling', ['wizardcycling', 'subtype', 'Wizard', 'Wizard']],
    ['slivercycling', ['slivercycling', 'subtype', 'Sliver', 'Sliver']],
    ['halflingcycling', ['halflingcycling', 'subtype', 'Halfling', 'Halfling']],
  ])
  for (const keyword of card?.keywords ?? []) {
    if (typeof keyword !== 'string') continue
    const cyclingSearch = cyclingSearches.get(keyword.toLocaleLowerCase('en'))
    if (!cyclingSearch) continue
    const ability0 = cyclingSearch[0]
    // A13: "Artifact landcycling" (the catalog keyword is "Landcycling"): a search for a card with both types.
    const [ability, searchKind, searchValue, searchLabel] = ability0 === 'landcycling' && twoTypeCyclingSearch(card)
      ? [ability0, ...Object.values(twoTypeCyclingSearch(card))] : cyclingSearch
    if (summary[ability]) continue
    const manaCost = card.keywordCosts?.[keyword]
    if (!manaCost || typeof manaCost !== 'object') continue
    summary[ability] = {
      keyword,
      sourceZone: 'hand',
      manaCost: { ...manaCost },
      searchKind,
      searchValue,
      searchLabel,
    }
  }
  if (card?.ghostArkUnearthGrantedThisTurn === true || card?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'unearth')) {
    const unearthEnergy = getCardSpell(card)?.traits?.unearthEnergyCost ?? getCardSpell(card)?.permanent?.unearthEnergyCost
    summary.unearth = {
      keyword: 'Unearth',
      sourceZone: 'graveyard',
      manaCost: Number.isSafeInteger(unearthEnergy) && unearthEnergy > 0
        ? { generic: 0 }
        : card.ghostArkUnearthGrantedThisTurn === true
          ? { generic: 3 } : card.keywordCosts?.Unearth,
      ...(Number.isSafeInteger(unearthEnergy) && unearthEnergy > 0 ? { energyCost: unearthEnergy } : {}),
      sorcerySpeed: true,
    }
  }
  if (card?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'encore')) {
    summary.encore = {
      keyword: 'Encore',
      sourceZone: 'graveyard',
      manaCost: card.keywordCosts?.Encore,
      sorcerySpeed: true,
    }
  } else if (Array.isArray(seats) && seats.length > 0 && card?.id) {
    const gyOwner = seats.find((s) => (s.graveyardCards ?? []).some((c) => c.id === card.id))
    if (gyOwner) {
      const grantedEncore = getGrantedEncoreSummary(card, gyOwner.id, seats, turnState, {
        cardHasRule,
        hasLostAllAbilities,
        getCardSpell,
      }) ?? getGrantedEncoreP65a(card, gyOwner.id, seats, turnState, {
        cardHasRule,
        hasLostAllAbilities,
        getCardSpell,
      })
      if (grantedEncore) summary.encore = grantedEncore
    }
  }
  if (card?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'regenerate')) {
    const regenerateCosts = card.keywordCosts?.Regenerate
    const manaCosts = Array.isArray(regenerateCosts) ? regenerateCosts : undefined
    summary.regenerate = {
      keyword: 'Regenerate',
      sourceZone: 'battlefield',
      ...(manaCosts ? { manaCosts } : { manaCost: regenerateCosts }),
    }
  }
  const exhaustDefinitions = Array.isArray(definitions.exhaust)
    ? definitions.exhaust
    : definitions.exhaust ? [definitions.exhaust] : []
  const exhaustCosts = Array.isArray(card?.keywordCosts?.Exhaust)
    ? card.keywordCosts.Exhaust
    : card?.keywordCosts?.Exhaust ? [card.keywordCosts.Exhaust] : []
  if (exhaustDefinitions.length > 0 && card?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'exhaust')) {
    const usedIndexes = Array.isArray(card.exhaustUsedAbilityIndexes)
      ? card.exhaustUsedAbilityIndexes
      : []
    // RV46R: "you may activate exhaust abilities as though they haven't been activated" (Elvish Refueler): offered again while that holds.
    const reusable = usedIndexes.length > 0 && turnState !== undefined
      && exhaustReusable(seats, turnState, findBattlefieldCard(seats, card.id)?.seat.id, ruleOfActive(seats, turnState, 'keywordActionCostRules'))
    summary.exhaust = exhaustDefinitions.flatMap((definition, abilityIndex) => {
      const manaCost = exhaustCosts[abilityIndex] ?? definition.manaCost
      if (!manaCost || !Array.isArray(definition.instructions)) return []
      return [{
        ...definition,
        keyword: 'Exhaust',
        sourceZone: 'battlefield',
        manaCost,
        abilityIndex,
        used: !reusable && usedIndexes.includes(abilityIndex),
      }]
    })
  }
  for (const [ability, keyword] of [['embalm', 'Embalm'], ['eternalize', 'Eternalize']]) {
    if (!card?.keywords?.some((item) =>
      typeof item === 'string' && item.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))) {
      continue
    }
    summary[ability] = {
      keyword,
      sourceZone: 'graveyard',
      manaCost: card.keywordCosts?.[keyword] ?? parseKeywordManaFallback(card.oracle_text, keyword),
      sorcerySpeed: true,
    }
  }
  if (card?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'affinitycycling')) {
    summary.affinitycycling = {
      keyword: 'Affinitycycling',
      sourceZone: 'hand',
      manaCost: card.keywordCosts?.Affinitycycling ?? { generic: 1 },
      searchKind: 'card-type',
      searchValue: 'Artifact',
      searchLabel: 'artifact',
    }
  }
  if (card?.isToken === true && /\bArtifact\b/i.test(card.type_line ?? '')
    && /\bClue\b/i.test(card.type_line ?? '')) {
    summary.clue = {
      keyword: 'Clue',
      sourceZone: 'battlefield',
      manaCost: { generic: 2 },
      sacrificeSource: true,
    }
  }
  if (card?.isToken === true && /\bArtifact\b/i.test(card.type_line ?? '')
    && /\bBlood\b/i.test(card.type_line ?? '')) {
    summary.blood = {
      keyword: 'Blood',
      sourceZone: 'battlefield',
      manaCost: { generic: 1 },
      tapSource: true,
      sacrificeSource: true,
      discardCardCount: 1,
    }
  }
  if (card?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'station')) {
    summary.station = {
      keyword: 'Station',
      sourceZone: 'battlefield',
      amount: getKeywordValue(card, 'Station'),
      sorcerySpeed: true,
    }
  }
  if (hasKeyword(card, 'Commander ninjutsu') && card.keywordCosts?.['Commander ninjutsu']) {
    summary.commanderNinjutsu = {
      keyword: 'Commander ninjutsu',
      sourceZone: 'commander',
      manaCost: { ...card.keywordCosts['Commander ninjutsu'] },
    }
  }
  if (hasKeyword(card, 'Level Up')) {
    const manaCost = card.keywordCosts?.['Level up'] ?? card.keywordCosts?.['Level Up']
    if (manaCost && !Array.isArray(manaCost)) {
      summary.levelUp = {
        keyword: 'Level Up',
        sourceZone: 'battlefield',
        manaCost: { ...manaCost },
        sorcerySpeed: true,
      }
    }
  }
  if (hasKeyword(card, 'Suspend')) {
    const printed = textFactsOf(card).suspend
    // KW6: the whole cost of the Oracle line "Suspend N—{1}{R}" (the stored
    // text facts kept only its first symbol).
    const line = /(?:^|\n)Suspend (\d+)—((?:\{[^}]+\})+)/.exec(String(card.oracle_text ?? ''))
    const lineCost = line ? parseFixedManaCost(line[2]) : null
    const manaCost = card.keywordCosts?.Suspend ?? lineCost ?? printed?.manaCost
    const amount = getKeywordValue(card, 'Suspend') ?? printed?.amount ?? (line ? Number(line[1]) : null)
    // SU1: "Suspend X—{X}{3}{U}. X can't be 0." (702.62a): the card is exiled
    // with X time counters; X (at least 1) is added to the cost.
    const xLine = /(?:^|\n)Suspend X—\{X\}((?:\{[^}]+\})+)\. X can't be 0\./.exec(String(card.oracle_text ?? ''))
    const xCost = xLine ? parseFixedManaCost(xLine[1]) : null
    if (xCost) {
      summary.suspend = { keyword: 'Suspend', sourceZone: 'hand', manaCost: { ...xCost }, amountX: true,
        sorcerySpeed: !/\bInstant\b/i.test(String(card.type_line ?? '').split('//', 1)[0]) && !hasKeyword(card, 'Flash') }
    } else if (manaCost && Number.isSafeInteger(amount) && amount > 0) {
      summary.suspend = {
        keyword: 'Suspend',
        sourceZone: 'hand',
        manaCost: { ...manaCost },
        amount,
        // SU1: whenever you could begin to cast it (702.62a): an instant or a
        // card with flash is suspended at instant speed.
        sorcerySpeed: !/\bInstant\b/i.test(String(card.type_line ?? '').split('//', 1)[0]) && !hasKeyword(card, 'Flash'),
      }
    }
  }
  if (hasKeyword(card, 'Craft') && card.keywordCosts?.Craft
    && !Array.isArray(card.keywordCosts.Craft)) {
    const craft = textFactsOf(card).craft
    if (craft) {
      summary.craft = {
        keyword: 'Craft',
        sourceZone: 'battlefield',
        manaCost: { ...card.keywordCosts.Craft },
        sorcerySpeed: true,
        ...craft,
      }
    }
  }
  // B2: Craft as printed on an authored two-faced card (engine/craft.mjs).
  const craftAbility = summary.craft ? null : craftKeywordAbility(card, textFactsOf(card).craft)
  if (craftAbility) summary.craft = craftAbility
  if (hasSlivercyclingGrant && hasSliverSubtype) summary.slivercycling = grantDefinition
  // PZ2: "each <kind> card in your graveyard has unearth {N}".
  if (!summary.unearth) {
    const [grant] = graveyardKeywordGrants(seats, {}, card, 'unearth')
    if (grant) summary.unearth = { keyword: 'Unearth', sourceZone: 'graveyard', manaCost: { ...grant.manaCost }, sorcerySpeed: true }
  }
  // P6.4D (Varolz, the Scar-Striped): "Each creature card in your graveyard has scavenge. The scavenge cost is equal to its mana cost."
  if (!summary.scavenge) {
    const [grant] = graveyardKeywordGrants(seats, turnState ?? {}, card, 'scavenge')
    if (grant) {
      const mc = printedManaCost(card)
      const amount = typeof card.power === 'string' && /^-?\d+$/.test(card.power) ? Number(card.power) : (Number.isSafeInteger(card.power) ? card.power : 0)
      if (mc) summary.scavenge = { keyword: 'Scavenge', sourceZone: 'graveyard', manaCost: { ...mc }, sorcerySpeed: true, amount: Math.max(0, amount) }
    }
  }
  // P6.4D (Zareth San, the Trickster): hand activation returning an unblocked attacking Rogue.
  if (!summary.ninjutsu && ruleDefinition?.rogueNinjutsuCost) {
    summary.ninjutsu = {
      keyword: 'Ninjutsu',
      sourceZone: 'hand',
      manaCost: { ...ruleDefinition.rogueNinjutsuCost },
      returnSubtype: 'Rogue',
    }
  }
  return Object.keys(summary).length > 0 ? summary : null
}

function findProgramStep(instructions, op) {
  const visit = (value) => {
    if (Array.isArray(value)) {
      for (const entry of value) {
        const found = visit(entry)
        if (found) return found
      }
      return null
    }
    if (!value || typeof value !== 'object') return null
    if (value.op === op) return value
    return visit(Object.values(value))
  }
  for (const instruction of instructions ?? []) {
    if (instruction?.type !== 'effectProgram') continue
    const found = visit(instruction.program)
    if (found) return found
  }
  return null
}

function firstInstructionLabel(ability) {
  if (!Array.isArray(ability?.instructions)) return undefined
  for (const instruction of ability.instructions) {
    if (typeof instruction?.label === 'string' && instruction.label !== '') {
      return instruction.label
    }
  }
  return undefined
}

export function describeActivatedAbilityLabel(ability) {
  if (typeof ability?.label === 'string' && ability.label.trim().length > 0) return ability.label
  if (findProgramStep(ability?.instructions, 'createTokens')?.token?.name === 'Clue') {
    return 'Investigate'
  }
  if (findProgramStep(ability?.instructions, 'fight')) return 'Fight creatures'
  if (findProgramStep(ability?.instructions, 'destroy')?.objects?.all?.manaValueIsBound === 'manaValue') {
    return 'Destroy nonland permanents by mana value'
  }
  if (findProgramStep(ability?.instructions, 'destroy')?.objects?.all?.notBound === 'saved') {
    return 'Destroy all but two creatures'
  }
  if (ability?.instructions?.some((instruction) => isDealDamageToEachOpponentInstruction(instruction))) {
    return 'Damage each opponent'
  }
  if (findProgramStep(ability?.instructions, 'proliferate')) return 'Proliferate'
  if (findProgramStep(ability?.instructions, 'removeCounters')?.counterTypeFrom === 'movedCounter') {
    return 'Move a counter'
  }
  if (findProgramStep(ability?.instructions, 'extraTurn')) return 'Take an extra turn'
  if (ability?.removeCounterCost?.counterType === 'any') {
    return `Remove ${ability.removeCounterCost.amount === 1 ? 'a counter' : `${ability.removeCounterCost.amount} counters`}`
  }
  if (ability?.removeCounterCost) {
    const removesX = ability.removeCounterCost.amount === 'x' && ability.removeCounterCost.counterType !== 'any'
    return `Remove ${removesX ? 'X' : ability.removeCounterCost.amount} ${ability.removeCounterCost.counterType} counter${ability.removeCounterCost.amount === 1 ? '' : 's'}`
  }
  const counterStep = findProgramStep(ability?.instructions, 'addCounters')
  if (counterStep) return `Add a ${String(counterStep.counterType ?? '')} counter`
  if (findProgramStep(ability?.instructions, 'addEnergy')) return 'Get an energy counter'
  if (findProgramStep(ability?.instructions, 'designate')?.designation === 'prepared') {
    return 'Prepare a target creature'
  }
  if (findProgramStep(ability?.instructions, 'regenerate')) return 'Regenerate a target creature'
  if (ability?.instructions?.some((instruction) =>
    instruction?.type === 'effectProgram' && Array.isArray(instruction.program)
    && instruction.program.some((step) => step?.op === 'removeFromCombat'))) {
    return 'Remove an attacking or blocking creature from combat'
  }
  if (findProgramStep(ability?.instructions, 'preventDamage')) {
    return 'Prevent damage to a legendary creature'
  }
  const replacementEffect = findProgramStep(ability?.instructions, 'addReplacement')?.effect
  if (replacementEffect?.combatDamageOnly === true && replacementEffect.damageSourceCardId !== undefined) {
    return 'Prevent an attacker’s combat damage'
  }
  if (replacementEffect?.damageToOrByCardId !== undefined) return 'Untap and protect an attacking creature'
  if (replacementEffect?.damageSourceCardId === 'sourceCard') return 'Prevent damage from this artifact'
  if (replacementEffect?.damageSourceCardId !== undefined) return 'Prevent all damage from a chosen source'
  if (JSON.stringify(ability?.instructions ?? []).includes('"bind":"landType"')) {
    return 'Choose a basic land type for a target land'
  }
  if (findProgramStep(ability?.instructions, 'untap')) {
    return ability.targetFilter === 'permanent' ? 'Untap a legendary permanent' : `Untap a target ${ability.targetSubtype ?? 'creature'}`
  }
  if (ability?.instructions?.some((instruction) => isCreateTokensInstruction(instruction))) {
    const instruction = ability.instructions.find((item) => isCreateTokensInstruction(item))
    return `Create ${instruction?.count === 3 ? 'three ' : 'a '}${instruction?.tokenName ?? 'token'} token${instruction?.count === 3 ? 's' : ''}`
  }
  if (findProgramStep(ability?.instructions, 'exileTopForPlay') !== null) {
    return 'Use a Junk token'
  }
  return firstInstructionLabel(ability) ?? 'Activate ability'
}
