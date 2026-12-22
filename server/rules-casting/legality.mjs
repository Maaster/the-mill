import { cardHasRule, getCardRuleDefinition, getCardSpell, getPlayerStatics } from '../card-rules.mjs'
import { countSpellsCastThisTurn } from '../engine/cast-history.mjs'
import { libraryTopGrant, freeCastStaticUsed } from '../engine/spell-cast-helpers.mjs'
import { alternativeCostAvailable } from '../engine/costs.mjs'
import { getGrantedAltKeywordCost, hasGrantedSpellKeywordMatch } from '../engine/domains/casting-and-spells.mjs'
import { getNullChamberBlockError, getSanctumPrelateBlockError, isSenTripletsLockedPlayer } from '../engine/domains/choices-and-players.mjs'
import { findNextSpellOfTypeFreeGrant, hasReadAheadGrantForSagas } from '../engine/domains/combat-statics.mjs'
import { checkLaviniaCastingRestriction, checkManaMazeCastingRestriction, withBiotransferenceTypeLine } from '../engine/domains/cost-and-static-modifiers.mjs'
import { getCastLimitRestOfTurnError, getP64bCastRestrictionError } from '../engine/domains/mana-rules.mjs'
import { withAddedPermanentSpellTypes } from '../engine/domains/multiface-and-rooms.mjs'
import { hasCircuCastProhibition, isCastOnlyDuringDeclareBlockersBlocked } from '../engine/domains/trigger-and-counter-statics.mjs'
import { isBlockedFromOwnGraveyardByShamansTrance, isCardLockedByFirestormPhoenix } from '../engine/domains/zone-and-target-rules.mjs'
import { cardTypesIn, matchesObject } from '../engine/filters.mjs'
import { typeLineHasSubtype } from '../rules-mana/mana-restrictions.mjs'
import { findPlayerEffects, playerEffectForbidsSpell } from '../rules-state/player-effects.mjs'
import { deriveCardCharacteristics, evaluateSourceCondition, findBattlefieldCard, hasKeyword,
  hasLostAllAbilities, isCreature } from '../rules-characteristics.mjs'
import { isValidRuleInstruction } from '../rules-instructions.mjs'
import { resolveInstructionTemplate } from '../rules-stack.mjs'
import { isLegalTarget } from '../rules-targeting.mjs'
import { manaValueOf } from '../faces/spell-faces.mjs'
import { ALT_COST_CASTABLE_ZONES, declaredTargetCardIds, getCardFaceTypeLine } from './shared.mjs'
import { declaredSpliceTarget, spliceTargetCandidates } from './splice-targets.mjs'

export function validateCastOptions(ctx) {
  const { actorSeatId, card, castZone, choices, definition, effectCastOffer, fromExileZone,
    grantedGraveyardSneak, graveyardBestowPermission, graveyardWarpPermission, seat, seats,
    selfCastZonePermission, sourceZone, spellCastOrigin, targets, turnState } = ctx
  if (choices.overload !== undefined && typeof choices.overload !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this spell with Overload.' }
  }
  if (choices.darksteelMonolithFreeCast !== undefined
    && typeof choices.darksteelMonolithFreeCast !== 'boolean') {
    return { ok: false, error: 'Choose whether to use Darksteel Monolith’s free-cast ability.' }
  }
  if (choices.fistOfSunsAlternativeCost !== undefined
    && typeof choices.fistOfSunsAlternativeCost !== 'boolean') {
    return { ok: false, error: 'Choose whether to use Fist of Suns’s alternative cost.' }
  }
  const controllerPermanents = seat.battlefieldCards ?? []
  const fistOfSunsAlternativeCost = choices.fistOfSunsAlternativeCost === true
  const fistOfSunsSource = fistOfSunsAlternativeCost
    ? controllerPermanents.find((permanent) =>
      cardHasRule(permanent, 'allowsAlternativeCostOfWubrg', seats, turnState) === true)
    : null
  if (fistOfSunsAlternativeCost && (sourceZone !== 'hand' || !fistOfSunsSource)) {
    return { ok: false, error: 'Fist of Suns can only cast a spell from your hand for {W}{U}{B}{R}{G}.' }
  }
  const spellCharacteristics = deriveCardCharacteristics(
    card,
    turnState.continuousEffects ?? [],
    seats,
    turnState,
  )
  const grantsImprovise = !/\bArtifact\b/i.test(spellCharacteristics.typeLine.split(/\s+[—-]/, 1)[0])
    && controllerPermanents.some((permanent) =>
      cardHasRule(permanent, 'grantsImproviseToNonartifactSpells', seats, turnState) === true)
  // SK1: keywords resolved effects give the spells this player casts this turn.
  const isCastFromExile = castZone === 'exile' || spellCastOrigin?.zone === 'exile'
  const effectSpellKeywordEffects = findPlayerEffects(turnState, 'spellKeywords', actorSeatId)
    .filter((effect) => (effect.fromHand !== true || castZone === 'hand')
      && (effect.fromExile !== true || isCastFromExile)
      && matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: actorSeatId } },
        card, seats.find((item) => item.id === actorSeatId), effect.spells))
  const effectSpellKeywords = effectSpellKeywordEffects.flatMap((effect) => effect.keywords)
  const cardHasKeyword = (keyword) => card.keywords?.some((candidate) =>
    typeof candidate === 'string' && candidate.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))
    || effectSpellKeywords.includes(keyword)
    || keyword.toLocaleLowerCase('en') === 'improvise' && grantsImprovise
    // EK4: an imported split card's Fuse (its first half's definition).
    || keyword === 'Fuse' && definition.face?.split === true && definition.castOptions?.fuse !== undefined
  const hasThreefoldSignal = controllerPermanents.some((permanent) =>
    cardHasRule(permanent, 'grantsReplicateToThreeColorSpells', seats, turnState) === true)
  const spellColors = spellCharacteristics.colors ?? []
  const hasGrantedReplicate = hasThreefoldSignal && new Set(spellColors).size === 3
  const hasGrantedRipple = controllerPermanents.some((permanent) =>
    cardHasRule(permanent, 'grantsRippleFourToSpells', seats, turnState) === true)
  const hasEffectiveKeyword = (keyword) => cardHasKeyword(keyword)
    || keyword === 'Replicate' && hasGrantedReplicate
    || keyword === 'Ripple' && hasGrantedRipple
  const effectiveRippleValue = card.keywordValues?.Ripple ?? (hasGrantedRipple ? 4 : undefined)
  if (hasEffectiveKeyword('Ripple')
    && (!Number.isSafeInteger(effectiveRippleValue)
      || effectiveRippleValue < 1 || effectiveRippleValue > 200)) {
    return { ok: false, error: `${card.name} needs a structured Ripple value.` }
  }
  if (choices.giftPromised !== undefined && typeof choices.giftPromised !== 'boolean') {
    return { ok: false, error: 'Choose whether to promise a Gift.' }
  }
  const giftPromised = choices.giftPromised === true
  const giftTargetSeatId = choices.giftTargetSeatId
  if (giftPromised && (!definition.castOptions.gift || !cardHasKeyword('Gift'))) {
    return { ok: false, error: 'This spell has no supported Gift ability.' }
  }
  if (giftPromised && (!Number.isSafeInteger(giftTargetSeatId)
    || !seats.some((item) => item.id === giftTargetSeatId
      && item.id !== actorSeatId && item.resumeToken && !item.isEliminated))) {
    return { ok: false, error: 'Choose an opponent who is still in the game to receive the Gift.' }
  }
  if (!giftPromised && giftTargetSeatId !== undefined) {
    return { ok: false, error: 'A Gift recipient can only be chosen when promising a Gift.' }
  }
  if (choices.awaken !== undefined && typeof choices.awaken !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this spell for its Awaken cost.' }
  }
  if (choices.impending !== undefined && typeof choices.impending !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this spell for its Impending cost.' }
  }
  if (choices.webSlinging !== undefined && typeof choices.webSlinging !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this spell for its Web-slinging cost.' }
  }
  const impendingPaid = choices.impending === true
  if (impendingPaid && (sourceZone !== 'hand'
    || !cardHasKeyword('Impending')
    || !definition.castOptions.impending
    || !Number.isSafeInteger(definition.castOptions.impendingAmount)
    || definition.permanent.type !== 'creature')) {
    return { ok: false, error: 'This creature has no supported Impending cost.' }
  }
  const awakened = choices.awaken === true
  // ED2: a spell with targets of its own takes its Awaken land as a separate
  // target (`choices.awakenTargetCardId`, "target land you control"), after its
  // own; one without takes the land as its target (`targets.targetCardId`).
  const spellHasOwnTargets = definition.target.kind !== undefined
    || (definition.effect ?? []).some((instruction) => instruction?.type === 'effectProgram'
      && Array.isArray(instruction.targets) && instruction.targets.length > 0)
  const awakenTargetCardId = awakened && spellHasOwnTargets ? choices.awakenTargetCardId : undefined
  if (awakened && (sourceZone !== 'hand'
    || !cardHasKeyword('Awaken')
    || !definition.castOptions.awaken
    || !Number.isSafeInteger(definition.castOptions.awakenAmount)
    || definition.castOptions.awakenAmount < 1
    || definition.modeCount)) {
    return { ok: false, error: 'This spell has no supported Awaken cost and target.' }
  }
  if (awakened && spellHasOwnTargets && (typeof awakenTargetCardId !== 'string' || awakenTargetCardId.length === 0
    || !isLegalTarget(seats, turnState, { cardId: awakenTargetCardId, requireLand: true, requireController: true }, actorSeatId, card))) {
    return { ok: false, error: 'Choose a land you control as the Awaken target.' }
  }
  const awakenTarget = awakenTargetCardId === undefined ? null
    : { cardId: awakenTargetCardId, requireLand: true, requireController: true }
  if (awakened && !spellHasOwnTargets && (typeof targets.targetCardId !== 'string'
    || !isLegalTarget(seats, turnState, { cardId: targets.targetCardId, requireLand: true, requireController: true }, actorSeatId, card))) {
    return { ok: false, error: 'Choose a land you control as the Awaken target.' }
  }
  const casualtySacrificeCardId = choices.casualtySacrificeCardId
  if (casualtySacrificeCardId !== undefined
    && (typeof casualtySacrificeCardId !== 'string'
      || casualtySacrificeCardId.length === 0
      || casualtySacrificeCardId.length > 64)) {
    return { ok: false, error: 'Choose a valid creature to sacrifice for Casualty.' }
  }
  const grantedCasualty = getGrantedAltKeywordCost(seats, turnState, actorSeatId, card, 'casualty', { zone: castZone, spell: definition })
  const effectiveCasualty = definition.casualty ?? grantedCasualty?.value
  if (casualtySacrificeCardId !== undefined
    && ((!cardHasKeyword('Casualty') && !grantedCasualty)
      || (effectiveCasualty !== 'X'
        && (!Number.isSafeInteger(effectiveCasualty)
          || effectiveCasualty < 1
          || effectiveCasualty > 999)))) {
    return { ok: false, error: 'This spell has no supported Casualty value.' }
  }
  const conspireCardIds = choices.conspireCardIds ?? []
  if (!Array.isArray(conspireCardIds)
    || (conspireCardIds.length !== 0 && conspireCardIds.length !== 2)
    || new Set(conspireCardIds).size !== conspireCardIds.length
    || conspireCardIds.some((id) => typeof id !== 'string' || id.length === 0 || id.length > 64)) {
    return { ok: false, error: 'Choose exactly two distinct creatures for Conspire.' }
  }
  const grantedConspire = hasGrantedSpellKeywordMatch(seats, turnState, actorSeatId, card, 'Conspire', {
    castZone, isCastFromExile: fromExileZone,
  })
  if (conspireCardIds.length > 0 && ((!cardHasKeyword('Conspire') || definition.conspire !== true) && !grantedConspire)) {
    return { ok: false, error: 'This spell has no supported Conspire ability.' }
  }
  const spliceCardIds = choices.spliceCardIds ?? []
  if (!Array.isArray(spliceCardIds)
    || spliceCardIds.length > 20
    || new Set(spliceCardIds).size !== spliceCardIds.length
    || spliceCardIds.some((id) => typeof id !== 'string' || id.length === 0 || id.length > 64)) {
    return { ok: false, error: 'Choose valid, distinct cards to Splice onto Arcane.' }
  }
  const spliceCards = []
  if (spliceCardIds.length > 0) {
    const mainTypeLine = card.type_line ?? ''
    const isArcane = /\bArcane\b/i.test(mainTypeLine)
    const ontoThis = (id) => {
      const splice = getCardSpell(seat.handCards.find((handCard) => handCard.id === id))?.castOptions.splice
      return splice?.onto === 'instantOrSorcery' ? /\b(?:Instant|Sorcery)\b/i.test(mainTypeLine) : isArcane
    }
    if (sourceZone !== 'hand' || !spliceCardIds.every(ontoThis)) {
      return { ok: false, error: 'Splice onto Arcane can only be used while casting an Arcane spell from your hand.' }
    }
    for (const spliceCardId of spliceCardIds) {
      const spliceCard = seat.handCards.find((handCard) => handCard.id === spliceCardId)
      const spliceDefinition = spliceCard && getCardSpell(spliceCard)
      // PO1 / P6.3A: the splice cost (or non-mana spliceParts) of the card's definition.
      const spliceParts = Array.isArray(spliceDefinition?.castOptions?.spliceParts) ? spliceDefinition.castOptions.spliceParts : []
      const spliceCost = spliceDefinition?.castOptions.splice?.cost ?? spliceCard?.keywordCosts?.['Splice onto Arcane']
        ?? (spliceParts.length > 0 ? { generic: 0 } : null)
      if (!spliceCard
        || spliceCard.id === card.id
        || !(hasKeyword(spliceCard, 'Splice') || hasKeyword(spliceCard, 'Splice onto Arcane'))
        || !/\b(?:Instant|Sorcery)\b/i.test(spliceCard.type_line ?? '')
        || !spliceCost
        || !Object.entries(spliceCost).every(([color, amount]) =>
          ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless'].includes(color)
          && Number.isSafeInteger(amount) && amount >= 0 && amount <= 999)
        || !Array.isArray(spliceDefinition?.effect)
        || !spliceDefinition.effect.every(isValidRuleInstruction)) {
        return { ok: false, error: 'Each Splice card needs a supported Arcane spell definition and Splice cost.' }
      }
      // PO1 / P6.3A: a spliced card's own target(s) are chosen right after the cast; must have legal targets (702.47b).
      const spliceTarget = (spliceDefinition.castOptions.splice || spliceParts.length > 0) ? declaredSpliceTarget(spliceDefinition) : undefined
      const spliceTargetList = Array.isArray(spliceTarget) ? spliceTarget : (spliceTarget ? [spliceTarget] : [])
      const minNeeded = spliceTargetList.length > 1 ? 2 : spliceTargetList.length
      if (spliceTarget === null || (spliceTargetList.length > 0
        && spliceTargetList.some((t) => spliceTargetCandidates(seats, turnState, t, actorSeatId, card).length < minNeeded))) {
        return { ok: false, error: `${spliceCard.name} has no legal target to be spliced with.` }
      }
      spliceCards.push({ card: spliceCard, definition: spliceDefinition, cost: spliceCost, parts: spliceParts, target: spliceTarget })
    }
  }
  const grantedFreerunning = getGrantedAltKeywordCost(seats, turnState, actorSeatId, card, 'freerunning', { zone: castZone, spell: definition })
  const effectiveFreerunningCost = definition?.castOptions.freerunning
    ?? (definition?.castOptions.freerunningParts?.length ? { generic: 0 } : null)
    ?? grantedFreerunning?.manaCost
  const grantedProwl = getGrantedAltKeywordCost(seats, turnState, actorSeatId, card, 'prowl', { zone: castZone, spell: definition })
  const effectiveProwlCost = definition?.castOptions.prowl ?? grantedProwl?.manaCost
  const effectiveSneakCost = definition?.castOptions.sneak ?? grantedGraveyardSneak?.manaCost
  for (const [choice, keyword, cost, granted, allowGraveyard] of [
    ['freerunning', 'Freerunning', effectiveFreerunningCost, Boolean(grantedFreerunning), false],
    ['prowl', 'Prowl', effectiveProwlCost, Boolean(grantedProwl), false],
    ['sneak', 'Sneak', effectiveSneakCost, Boolean(grantedGraveyardSneak), Boolean(grantedGraveyardSneak)],
  ]) {
    if (choices[choice] !== undefined && typeof choices[choice] !== 'boolean') {
      return { ok: false, error: `Choose whether to pay the ${keyword} cost.` }
    }
    if (choices[choice] === true
      && ((sourceZone !== 'hand' && !(allowGraveyard && sourceZone === 'graveyard')) || (!cardHasKeyword(keyword) && !granted) || !cost)) {
      return { ok: false, error: `This spell has no supported ${keyword} cost.` }
    }
  }
  const freerunning = choices.freerunning === true
  const prowled = choices.prowl === true
  const sneaked = choices.sneak === true
  const webSlinging = choices.webSlinging === true
  const printedSubtypesForProwl = (String(card.type_line ?? '').split(/\s+[—-]\s+/)[1] ?? '').split(/\s+/).filter(Boolean)
  const prowlSubtypes = Array.isArray(definition.prowlSubtypes)
    ? definition.prowlSubtypes
    : (definition.prowlSubtype ? [definition.prowlSubtype] : (grantedProwl ? printedSubtypesForProwl : []))
  // ED6: 702.173a: a player was dealt combat damage this turn by a source that, at the
  // time, was under your control and was an Assassin or a commander.
  if (freerunning && !(turnState.prowlDamageThisTurn ?? []).some((damage) => damage.seatId === actorSeatId
    && (damage.commander === true || damage.changeling === true || damage.subtypes?.includes('assassin')))) {
    return { ok: false, error: 'Freerunning is available only after an Assassin or commander you controlled dealt combat damage to a player this turn.' }
  }
  if (prowled && (!prowlSubtypes.some((subtype) => typeof subtype === 'string' && subtype.length > 0)
    || !(turnState.prowlDamageThisTurn ?? []).some((damage) =>
      damage.seatId === actorSeatId
      && (damage.changeling || prowlSubtypes.some((subtype) =>
        typeof subtype === 'string'
        && damage.subtypes?.includes(subtype.toLocaleLowerCase('en'))))))) {
    return { ok: false, error: 'Prowl is available only after a creature of the required type deals combat damage to a player this turn.' }
  }
  // ED6: Sneak (702.190): cast during the declare blockers step, returning an
  // unblocked attacking creature you control to its owner's hand as part of the
  // cost; a permanent spell cast this way enters tapped and attacking what that
  // creature was attacking (702.190b).
  const sneakReturnCardId = choices.sneakReturnCardId
  const sneakAttack = sneaked ? (turnState.attackers ?? []).find((item) => item.cardId === sneakReturnCardId) : null
  if (sneaked && (turnState.step !== 'declareBlockers' || turnState.blockersFinalized !== true
    || typeof sneakReturnCardId !== 'string' || !sneakAttack || sneakAttack.remainsBlocked === true
    || (turnState.blockers ?? []).some((item) => item.attackerId === sneakReturnCardId)
    || findBattlefieldCard(seats, sneakReturnCardId)?.seat.id !== actorSeatId)) {
    return { ok: false, error: 'Sneak needs an unblocked attacking creature you control, during the declare blockers step.' }
  }
  if (webSlinging && (sourceZone !== 'hand'
    || !cardHasKeyword('Web-slinging')
    || !definition.castOptions.webSlinging
    || !(turnState.damagedSeatIdsThisTurn ?? []).some((seatId) =>
      seatId !== actorSeatId && seats.some((item) =>
        item.id === seatId && item.resumeToken && !item.isEliminated)))) {
    return { ok: false, error: 'Web-slinging is available only after an opponent has been dealt damage this turn.' }
  }
  const grantedReadAhead = /\bSaga\b/i.test(String(card.type_line ?? '').split(/\s+\/\/\s+/, 1)[0])
    && hasReadAheadGrantForSagas(seats, turnState, actorSeatId, cardHasRule, hasLostAllAbilities)
  const effectiveReadAhead = definition.readAhead === true || grantedReadAhead
  const effectiveReadAheadFinal = definition.readAheadFinalChapter
    ?? (grantedReadAhead ? (getCardRuleDefinition(card)?.sagaFinalChapter ?? 3) : undefined)
  if (choices.readAheadChapter !== undefined
    && (!Number.isSafeInteger(choices.readAheadChapter)
      || !effectiveReadAhead
      || choices.readAheadChapter < 1
      || choices.readAheadChapter > effectiveReadAheadFinal)) {
    return { ok: false, error: 'Choose a valid Read Ahead chapter.' }
  }
  const readAheadChapter = effectiveReadAhead
    ? choices.readAheadChapter ?? 1
    : undefined
  if (choices.warp !== undefined && typeof choices.warp !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this permanent for its Warp cost.' }
  }
  const canUseAltCostZone = ALT_COST_CASTABLE_ZONES.has(sourceZone)
    && choices.castWithoutPayingManaCost !== true && effectCastOffer?.free !== true
  const grantedWarp = sourceZone === 'hand' ? getGrantedAltKeywordCost(seats, turnState, actorSeatId, card, 'warp', { zone: 'hand', spell: definition }) : null
  const effectiveWarpCost = definition?.castOptions.warp ?? grantedWarp?.manaCost
  const warped = choices.warp === true
  if (warped && (!(canUseAltCostZone || graveyardWarpPermission)
    || (!cardHasKeyword('Warp') && !grantedWarp)
    || !effectiveWarpCost
    || !definition.permanent.type
    || !['creature', 'artifact', 'enchantment', 'planeswalker'].includes(definition.permanent.type))) {
    return { ok: false, error: 'This permanent has no supported Warp cost.' }
  }
  const overloaded = choices.overload === true
  if (overloaded && (!cardHasKeyword('Overload')
    || !definition?.castOptions.overload
    || !Array.isArray(definition.effects.overload))) {
    return { ok: false, error: 'This spell has no supported Overload cost.' }
  }
  const bestowing = choices.bestow === true
  if (choices.bestow !== undefined && typeof choices.bestow !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this spell with Bestow.' }
  }
  const mutating = choices.mutate === true
  if (choices.mutate !== undefined && typeof choices.mutate !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this creature for its Mutate cost.' }
  }
  if (choices.mutateTop !== undefined && typeof choices.mutateTop !== 'boolean') {
    return { ok: false, error: 'Choose whether the Mutate creature goes on top of the merged permanent.' }
  }
  if (mutating && (!(canUseAltCostZone || selfCastZonePermission?.mutateOnly === true)
    || !cardHasKeyword('Mutate')
    || !(definition.castOptions?.mutate ?? card.keywordCosts?.Mutate)
    || definition.permanent.type !== 'creature'
    || choices.mutateTop === undefined)) {
    return { ok: false, error: 'This creature has no supported Mutate cost or valid merge choice.' }
  }
  if (!mutating && choices.mutateTop !== undefined) {
    return { ok: false, error: 'A Mutate merge choice requires casting for its Mutate cost.' }
  }
  if (bestowing && (!(canUseAltCostZone || graveyardBestowPermission)
    || !cardHasKeyword('Bestow')
    || !definition.castOptions.bestow
    || !/\bCreature\b/i.test(card.type_line ?? '')
    || !/\bEnchantment\b/i.test(card.type_line ?? ''))) {
    return { ok: false, error: 'This card has no supported Bestow cost.' }
  }
  // P6.3F (#73 Winter's Chill): "Cast this spell only during combat before blockers are declared."
  if (definition.traits?.castOnlyCombatBeforeBlockers === true
    && !['beginningOfCombat', 'declareAttackers'].includes(turnState.step)) {
    return { ok: false, error: 'This spell can only be cast during combat before blockers are declared.' }
  }
  // P6.3F (#37 Selective Snare): Cast-time creature type choice validated on all X targets.
  const castTimeCreatureType = definition.traits?.castTimeCreatureType === true
    ? (typeof choices.chosenCreatureType === 'string' && choices.chosenCreatureType.trim().length > 0
      ? choices.chosenCreatureType.trim() : null)
    : undefined
  if (definition.traits?.castTimeCreatureType === true && !castTimeCreatureType) {
    return { ok: false, error: 'Choose a creature type as you cast this spell.' }
  }
  // P6.3F (#40 Close Encounter): As an additional cost, choose a creature you control or a warped creature card you own in exile.
  let chosenAdditionalCostPower = null
  if (definition.traits?.chooseObjectAsAdditionalCost) {
    const pickId = choices.additionalCostCardId
    if (typeof pickId !== 'string' || !pickId) {
      return { ok: false, error: 'Choose a creature you control or a warped creature card you own in exile as an additional cost.' }
    }
    const bf = (seat.battlefieldCards ?? []).find((c) => c.id === pickId)
    const ex = !bf ? (seat.exileCards ?? []).find((c) => c.id === pickId && (c.warpedCastPermission === true || c.warped === true || c.warpExiled === true)) : null
    if (bf) {
      const ch = deriveCardCharacteristics(bf, turnState.continuousEffects ?? [], seats, turnState)
      if (!isCreature(bf, ch)) return { ok: false, error: 'The chosen permanent must be a creature you control.' }
      chosenAdditionalCostPower = Number.isSafeInteger(ch.power) ? ch.power : Number(bf.power ?? 0)
    } else if (ex) {
      if (!/\bCreature\b/i.test((ex.type_line ?? '').split('//', 1)[0])) {
        return { ok: false, error: 'The chosen warped card in exile must be a creature card.' }
      }
      chosenAdditionalCostPower = Number(ex.power ?? 0)
    } else {
      return { ok: false, error: 'Choose a valid creature you control or warped creature card you own in exile.' }
    }
  }
  Object.assign(ctx, { awakenTarget, awakened, bestowing, canUseAltCostZone, cardHasKeyword,
    castTimeCreatureType, casualtySacrificeCardId, chosenAdditionalCostPower, conspireCardIds,
    controllerPermanents, effectSpellKeywordEffects, effectSpellKeywords, effectiveCasualty,
    effectiveFreerunningCost, effectiveProwlCost, effectiveRippleValue, effectiveSneakCost,
    effectiveWarpCost, fistOfSunsAlternativeCost, freerunning, giftPromised, giftTargetSeatId, grantedWarp,
    hasEffectiveKeyword, hasGrantedReplicate, impendingPaid, isCastFromExile, mutating, overloaded, prowled,
    readAheadChapter, sneakAttack, sneakReturnCardId, sneaked, spellCharacteristics, spellColors,
    spliceCards, warped, webSlinging })
}

export function validateCastTimingAndRestrictions(ctx) {
  const { activeInstructions, actorSeatId, adventureFace, battlefieldArtifacts, borderpostAlternate, card,
    cardGraveyardCastPermission, cardId, castTransformedFace, castZone, choices, definition, effectCastOffer,
    freeLandPermissionCast, graveyardOwner, libraryTopPermissions, modalBackFace, noManaCostError,
    paidForPermission, seat, seats, selfCastZonePermission, sneaked, sourceZone, staticExilePlay,
    targetCardId, targetSeatId, targets, turnState, wishingWellFreeCast } = ctx
  // Casting costs beyond the mana cost (engine/costs.mjs): the parts always
  // paid, then the chosen "X or Y" parts, paid with `choices.costs.payments`
  // in that order (601.2b, 601.2h).
  const costChoices = choices.costs ?? {}
  const additionalCostChoices = definition?.cost?.additionalChoice
  if (Array.isArray(additionalCostChoices)
    ? !Number.isSafeInteger(costChoices.additionalChoice) || !additionalCostChoices[costChoices.additionalChoice]
    : costChoices.additionalChoice !== undefined) {
    return { ok: false, error: 'Choose which additional cost to pay.' }
  }
  // "You may pay ... rather than pay this spell's mana cost": its mana replaces
  // the mana cost (below), and its other parts are paid with the additional costs.
  const chosenAlternativeCost = costChoices.alternative === undefined ? undefined
    : definition?.cost?.alternatives?.[costChoices.alternative]
  if (costChoices.alternative !== undefined && (!chosenAlternativeCost
    || !alternativeCostAvailable(seats, turnState, actorSeatId, cardId, chosenAlternativeCost))) {
    return { ok: false, error: 'That alternative cost is not available.' }
  }
  // Optional costs the caster chose to pay ("Kicker {2}{R}"), in printed order;
  // the spell remembers them (`paidOptionalCosts`, the costPaid condition).
  const optionalCostIds = costChoices.optional ?? []
  if (!Array.isArray(optionalCostIds) || new Set(optionalCostIds).size !== optionalCostIds.length
    || optionalCostIds.some((id) => !(definition?.cost?.optional ?? []).some((cost) => cost.id === id))) {
    return { ok: false, error: 'Choose only optional costs this spell has.' }
  }
  const paidOptionalCosts = (definition?.cost?.optional ?? []).filter((cost) => optionalCostIds.includes(cost.id))
  if (!definition || !['instant', 'sorcery'].includes(definition.speed)
    || (definition.permanent.type !== undefined
      && !['creature', 'artifact', 'enchantment', 'planeswalker', 'battle'].includes(definition.permanent.type))
    || !Array.isArray(activeInstructions)
    || !activeInstructions.every((instruction) => {
      const resolved = resolveInstructionTemplate(
        instruction,
        actorSeatId,
        targets.stackObjectId,
        {},
        targetCardId,
        targetSeatId,
      )
      return isValidRuleInstruction(resolved)
    })) {
    return { ok: false, error: 'This card has no valid spell definition.' }
  }
  // TF1A: a split card's half has its own type line (709.3; Start // Finish is an instant and a sorcery).
  const frontTypeLine = getCardFaceTypeLine(card, definition.face.split === true ? definition.face.splitIndex : 0)
  const transformedTypeLine = getCardFaceTypeLine(card, 1)
  const transformedPermanentType = /\bCreature\b/i.test(transformedTypeLine)
    ? 'creature'
    : /\bArtifact\b/i.test(transformedTypeLine)
      ? 'artifact'
      : /\bEnchantment\b/i.test(transformedTypeLine)
        ? 'enchantment'
        : /\bPlaneswalker\b/i.test(transformedTypeLine)
          ? 'planeswalker'
        : undefined
  // P6.2F/P6.2B: a Siege whose back face is an Instant/Sorcery (Invasion of Kylem, Invasion of Alara) is cast transformed as a non-permanent spell.
  const transformedSpell = /\b(?:Instant|Sorcery)\b/i.test(transformedTypeLine) && !transformedPermanentType
  if (castTransformedFace && !transformedSpell && (!transformedPermanentType || definition.speed !== 'sorcery')) {
    return { ok: false, error: 'This alternate face is not a supported permanent spell.' }
  }
  const spellPermanentType = castTransformedFace ? transformedPermanentType : definition.permanent.type
  const hasSpellType = definition.face.adventure === true
    ? true
    : castTransformedFace
    ? true
    : choices.disguise === true && definition.castOptions.castOnlyFaceDown === true
      ? true
    : definition.permanent.type === 'creature'
    ? /\bCreature\b/i.test(frontTypeLine)
    : definition.permanent.type === 'artifact'
      ? /\bArtifact\b/i.test(frontTypeLine)
      : definition.permanent.type === 'enchantment'
        ? /\bEnchantment\b/i.test(frontTypeLine)
        : definition.permanent.type === 'planeswalker'
          ? /\bPlaneswalker\b/i.test(frontTypeLine)
        // TF3 (round 29): a battle spell (310.1).
        : definition.permanent.type === 'battle'
          ? /\bBattle\b/i.test(frontTypeLine)
      : definition.speed === 'instant'
      ? /\bInstant\b/i.test(frontTypeLine)
      : /\bSorcery\b/i.test(frontTypeLine)
  if (!hasSpellType) return { ok: false, error: 'The rules definition does not match this card type.' }
  if (Array.isArray(effectCastOffer?.castTypes)
    && !cardTypesIn(definition.face.adventure === true ? adventureFace?.type_line ?? card.type_line
      : castTransformedFace ? card.card_faces?.[1]?.type_line ?? card.type_line : frontTypeLine)
      .some((type) => effectCastOffer.castTypes.includes(type))) {
    return { ok: false, error: 'That spell shares no card type with those this effect lets you cast.' }
  }
  // "<Players> can't cast <spells>" and "can't cast more than one spell each
  // turn" (CC1), from the statics on the battlefield.
  // RV37S: include announced X (202.3e) and cast-face mana value (adventure/split/back face)
  // when checking spell-casting restrictions like Void Winnower.
  const castFace = definition.face.split === true
    ? card.card_faces?.[definition.face.splitIndex]
    : definition.face.room === true
      ? card.card_faces?.[definition.face.roomDoor]
      : castTransformedFace ? card.card_faces?.[1] : null
  const castManaCostText = definition.face.adventure === true
    ? (adventureFace?.mana_cost ?? '')
    : (castFace?.mana_cost ?? card.mana_cost ?? '')
  const castXSymbols = String(castManaCostText).match(/\{X\}/g)?.length ?? 0
  const announcedXForRestriction = Number.isSafeInteger(choices.xValue) && choices.xValue >= 0 ? choices.xValue : 0
  const baseCastCmc = definition.face.adventure === true && Number.isFinite(definition.face.adventureManaValue)
    ? definition.face.adventureManaValue
    // RV45 / T2-B6 (709.3b, 709.5b): a half of a split card or Room door has its own mana value as a spell.
    : modalBackFace || (definition.face.split === true || definition.face.room === true) && choices.fuse !== true ? manaValueOf(castFace?.mana_cost) : Number.isFinite(castFace?.cmc) ? castFace.cmc
    : Number.isFinite(card.cmc) ? card.cmc : 0
  // RV46R / T2-B6 (709.3b, 709.5b, 202.3d): the mana value of the cast half/door as a spell (both halves when fused), else null.
  const splitHalfManaValue = (definition.face.split === true || definition.face.room === true) && choices.fuse !== true && Number.isSafeInteger(card.cmc) && castFace?.mana_cost
    ? manaValueOf(castFace.mana_cost) : null
  const manaValueAsCast = splitHalfManaValue === null ? card : { ...card, cmc: splitHalfManaValue }
  const castingStatics = getPlayerStatics(seats, turnState, actorSeatId)
  const castingSeat = seats.find((seat) => seat.id === actorSeatId)
  const rawCastSpellView = {
    ...card,
    cmc: baseCastCmc + announcedXForRestriction * castXSymbols,
    ...(definition.face.adventure === true && adventureFace?.type_line ? { type_line: adventureFace.type_line }
      : castFace?.type_line ? { type_line: castFace.type_line } : {}),
  }
  const castSpellViewBase = castingStatics.permanentSpellsAddTypes?.length > 0 && definition.face.adventure !== true
    ? withAddedPermanentSpellTypes(rawCastSpellView, castingStatics.permanentSpellsAddTypes)
    : rawCastSpellView
  const bioCastTypeLine = definition.face.adventure !== true
    ? withBiotransferenceTypeLine(castSpellViewBase.type_line, actorSeatId, seats, turnState, cardHasRule, hasLostAllAbilities)
    : castSpellViewBase.type_line
  const castSpellView = bioCastTypeLine !== castSpellViewBase.type_line
    ? { ...castSpellViewBase, type_line: bioCastTypeLine }
    : castSpellViewBase
  if (Number.isSafeInteger(effectCastOffer?.castMaxManaValue) && castSpellView.cmc > effectCastOffer.castMaxManaValue) {
    return { ok: false, error: `That spell's mana value is more than ${effectCastOffer.castMaxManaValue}.` }
  }
  if (Number.isSafeInteger(effectCastOffer?.castMinManaValue) && castSpellView.cmc < effectCastOffer.castMinManaValue) {
    return { ok: false, error: `That spell's mana value is less than ${effectCastOffer.castMinManaValue}.` }
  }
  const forbidden = castingStatics.cantCastFilters.find(({ filter, controllerSeatId, sourceCardId }) =>
    matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId, sourceCardId } },
      castSpellView, castingSeat, filter))
  if (forbidden) return { ok: false, error: `${forbidden.name} prevents you from casting that spell.` }
  if (castingStatics.cantCastSharedTypeWithTopOfLibrary === true) {
    const spellTypes = cardTypesIn(castSpellView.type_line ?? castSpellView.typeLine ?? '')
    const sharedTop = seats.some((seat) => {
      if (seat.isEliminated) return false
      const topCard = seat.mainDeck?.at(-1)
      if (!topCard) return false
      const topTypes = cardTypesIn(topCard.type_line ?? topCard.typeLine ?? '')
      return spellTypes.some((t) => topTypes.includes(t))
    })
    if (sharedTop) return { ok: false, error: 'Spells that share a card type with the top card of a library can\'t be cast.' }
  }
  // NC1: "<players> can't cast <spells> this turn / until your next turn", from a resolved effect.
  const forbiddingEffect = findPlayerEffects(turnState, 'cantCastSpells', actorSeatId).find((effect) =>
    playerEffectForbidsSpell(effect, (filter) => matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: effect.controllerSeatId ?? actorSeatId, sourceCardId: effect.sourceCardId } },
    castSpellView, castingSeat, filter)))
  if (forbiddingEffect) return { ok: false, error: 'An effect prevents you from casting that spell.' }
  // P6.4B: Irencrag Feat, Avatar's Wrath, Academic Probation, Azor cast limits & restrictions.
  const castLimitErr = getCastLimitRestOfTurnError(turnState, actorSeatId)
  if (castLimitErr) return { ok: false, error: castLimitErr }
  const p64bCastErr = getP64bCastRestrictionError(turnState, actorSeatId, card, sourceZone, castSpellView)
  if (p64bCastErr) return { ok: false, error: p64bCastErr }
  const circuErr = hasCircuCastProhibition(seats, turnState, actorSeatId, card, { cardHasRule, hasLostAllAbilities })
  if (circuErr) return { ok: false, error: circuErr }
  if (isCastOnlyDuringDeclareBlockersBlocked(turnState, definition.traits)) {
    return { ok: false, error: 'This spell can only be cast during the declare blockers step.' }
  }
  if (definition.traits?.castOnlyDuringCombat === true
    && !['beginningOfCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(turnState.step)) {
    return { ok: false, error: 'This spell can only be cast during combat.' }
  }
  if (definition.traits?.castOnlyDuringYourDeclareAttackers === true
    && (turnState.step !== 'declareAttackers' || turnState.activeSeatId !== actorSeatId)) {
    return { ok: false, error: 'This spell can only be cast during your declare attackers step.' }
  }
  if (isCardLockedByFirestormPhoenix(turnState, card.id)) {
    return { ok: false, error: `${card.name} can't be played until your next turn.` }
  }
  // P6.5B: Lavinia, Azorius Renegade & Mana Maze static casting restrictions.
  const laviniaErr = checkLaviniaCastingRestriction(seats, turnState, actorSeatId, castSpellView.type_line, castSpellView.cmc, cardHasRule, hasLostAllAbilities)
  if (laviniaErr) return { ok: false, error: laviniaErr }
  // P6.5D (Sen Triplets, Null Chamber, Sanctum Prelate): static and player-level cast locks.
  if (isSenTripletsLockedPlayer(actorSeatId, turnState)) {
    return { ok: false, error: "Sen Triplets prevents you from casting spells this turn." }
  }
  const nullChamberSpellErr = getNullChamberBlockError(card.name, seats, turnState, cardHasRule, hasLostAllAbilities)
  if (nullChamberSpellErr) return { ok: false, error: nullChamberSpellErr }
  const sanctumPrelateErr = getSanctumPrelateBlockError(castSpellView.type_line, castSpellView.cmc, seats, turnState, cardHasRule, hasLostAllAbilities)
  if (sanctumPrelateErr) return { ok: false, error: sanctumPrelateErr }
  const castColorsForMaze = deriveCardCharacteristics(castSpellView, turnState.continuousEffects ?? [], seats, turnState)?.colors ?? castSpellView.colors ?? []
  const manaMazeErr = checkManaMazeCastingRestriction(seats, turnState, castColorsForMaze, cardHasRule, hasLostAllAbilities)
  if (manaMazeErr) return { ok: false, error: manaMazeErr }
  // P6.5B: Caller of the Hunt (choose a creature type as additional cost) & Liquid Fire (choose 0-5 as additional cost).
  if (definition.permanent?.additionalChooseCreatureTypeCost === true) {
    if (typeof choices.chosenCreatureType !== 'string' || !choices.chosenCreatureType.trim()) {
      return { ok: false, error: 'Choose a creature type as an additional cost to cast this spell.' }
    }
  }
  if (definition.traits?.additionalChooseNumberCost) {
    const { min, max } = definition.traits.additionalChooseNumberCost
    if (!Number.isSafeInteger(choices.chosenCostNumber) || choices.chosenCostNumber < min || choices.chosenCostNumber > max) {
      return { ok: false, error: `Choose a number between ${min} and ${max} as an additional cost to cast this spell.` }
    }
  }
  if ((sourceZone === 'graveyard' || sourceZone === 'graveyardPermission')
    && graveyardOwner?.id === actorSeatId
    && isBlockedFromOwnGraveyardByShamansTrance(turnState, actorSeatId)) {
    return { ok: false, error: "You can't cast spells from your graveyard this turn." }
  }
  // SC3: "can't cast more than one noncreature spell each turn".
  if (castingStatics.noncreatureSpellsEachTurnLimit !== null
    && !/\bCreature\b/i.test((card.type_line ?? '').split(/\s+[—-]/, 1)[0])
    && (turnState.noncreatureSpellCastCountsBySeatThisTurn?.[actorSeatId] ?? 0) >= castingStatics.noncreatureSpellsEachTurnLimit) {
    return { ok: false, error: `You can't cast more than ${castingStatics.noncreatureSpellsEachTurnLimit === 1 ? 'one noncreature spell'
      : `${castingStatics.noncreatureSpellsEachTurnLimit} noncreature spells`} each turn.` }
  }
  // PZ4: "each player who has cast a nonartifact spell this turn can't cast
  // additional nonartifact spells": the caster's spells of that kind this turn,
  // as they were cast (engine/cast-history.mjs).
  const kindLimit = castingStatics.kindSpellLimits.find(({ cards, limit, controllerSeatId, sourceCardId }) => {
    const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId, sourceCardId } }
    return matchesObject(ctx, card, castingSeat, cards)
      && countSpellsCastThisTurn(ctx, { players: { seat: actorSeatId }, where: cards }) >= limit
  })
  if (kindLimit) return { ok: false, error: `${kindLimit.name} prevents you from casting more spells of that kind this turn.` }
  // SC1: "Cast this spell only if ...", checked for the caster.
  if (definition.traits.castCondition
    && !evaluateSourceCondition(definition.traits.castCondition, seats, turnState, actorSeatId, cardId)) {
    return { ok: false, error: 'That spell can be cast only when its casting condition is met.' }
  }
  if (castingStatics.spellsEachTurnLimit !== null
    && (turnState.spellCastCountsBySeatThisTurn?.[actorSeatId] ?? 0) >= castingStatics.spellsEachTurnLimit) {
    return { ok: false, error: `You can't cast more than ${castingStatics.spellsEachTurnLimit === 1 ? 'one spell'
      : `${castingStatics.spellsEachTurnLimit} spells`} each turn.` }
  }
  const nextSpellFlashPermission = (turnState.nextSpellFlashPermissions ?? []).find((permission) =>
    permission.controllerSeatId === actorSeatId
    && permission.grantedAtTurnNumber === turnState.turnNumber
    && typeLineHasSubtype(frontTypeLine, permission.creatureType))
  // AF1: "you may cast <spells> this turn as though they had flash", from resolved effects.
  const flashEffects = findPlayerEffects(turnState, 'castWithFlash', actorSeatId).filter((effect) =>
    effect.spells === undefined || matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: actorSeatId } }, card, castingSeat, effect.spells))
  // B1: static "you [or any player] may cast <cards> [from your hand] without paying their mana costs [once each turn] [as though they had flash]".
  // RV44 (118.9a): one alternative cost only. A spell already cast for another one (flashback, foretell, plot, "without paying its
  // mana cost", a chosen evoke, ...) is not also cast for the static's, nor (RV45S) for the spell's own "rather than pay" cost.
  const castForZoneOrKeywordCost = Boolean(selfCastZonePermission?.alternativeCost)
    || choices.castWithoutPayingManaCost === true || choices.darksteelMonolithFreeCast === true || choices.fistOfSunsAlternativeCost === true
    || effectCastOffer?.free === true || Boolean(effectCastOffer?.manaCost) || wishingWellFreeCast
    || sourceZone === 'landImpulse' && freeLandPermissionCast
    || sourceZone === 'graveyardPermission' && Boolean(cardGraveyardCastPermission) && card.graveyardCastPermission?.free === true
    || sourceZone === 'graveyard' && !selfCastZonePermission && definition.castOptions.flashback !== undefined
    || ['foretell', 'escape', 'madness', 'harmonize', 'beamMeUp', 'disturb', 'aftermath', 'mayhem', 'airbend', 'cascade', 'discover'].includes(sourceZone)
    || borderpostAlternate || typeof choices.emergeSacrificeCardId === 'string'
    || ['awaken', 'warp', 'cleave', 'overload', 'morph', 'disguise', 'impending', 'evoke', 'blitz', 'dash', 'spectacle', 'surge',
      'freerunning', 'prowl', 'sneak', 'webSlinging', 'bestow', 'mutate', 'moreThanMeetsTheEye'].some((option) => choices[option] === true)
  const normalizedCastZone = ['landImpulse', 'adventure', 'foretell', 'plot', 'airbend', 'warp', 'exilePlay', 'exile'].includes(castZone)
    ? 'exile'
    : ['graveyard', 'graveyardPermission', 'escape', 'aftermath', 'disturb', 'harmonize', 'beamMeUp', 'mayhem', 'explorationBroodship'].includes(castZone)
      ? 'graveyard'
      : castZone
  const matchingFreeCastStatics = choices.useFreeCastStatic === false || chosenAlternativeCost || castForZoneOrKeywordCost
    ? []
    : (castingStatics.freeCastStatics ?? []).filter((entry) =>
      // RV44: the static the player chose, by its permanent.
      (typeof choices.useFreeCastStatic !== 'string' || entry.sourceCardId === choices.useFreeCastStatic) &&
      (!entry.fromHand || castZone === 'hand')
      && (!Array.isArray(entry.fromZones) || entry.fromZones.includes(castZone) || entry.fromZones.includes(normalizedCastZone))
      && (!entry.oncePerTurn || !freeCastStaticUsed(turnState, entry))
      && !(entry.yourTurnOnly === true && turnState.activeSeatId !== actorSeatId)
      // B24: "by paying {E} rather than paying their mana costs": only with that much energy.
      && (!Number.isSafeInteger(entry.energy) || (Number.isSafeInteger(castingSeat?.energyCounters) ? castingSeat.energyCounters : 0) >= entry.energy)
      && matchesObject({ seats, turnState, bindings: {}, subject: null,
        stackObject: { controllerSeatId: entry.controllerSeatId, sourceCardId: entry.sourceCardId } },
      castSpellView, castingSeat, entry.cards))
  const apexObservatoryFreeGrant = choices.useFreeCastStatic === false || chosenAlternativeCost || castForZoneOrKeywordCost
    ? null : findNextSpellOfTypeFreeGrant(turnState, actorSeatId, frontTypeLine)
  const activeFreeCastStatic = matchingFreeCastStatics.find((entry) => entry.asThoughFlash === true)
    ?? matchingFreeCastStatics.find((entry) => !entry.manaCost && !entry.costParts?.length && !Number.isSafeInteger(entry.energy))
    ?? matchingFreeCastStatics.find((entry) => !entry.manaCost) ?? matchingFreeCastStatics[0]
    ?? (apexObservatoryFreeGrant ? { p64dApexObservatoryGrant: true } : null)
  if (typeof choices.useFreeCastStatic === 'string' && !activeFreeCastStatic) {
    return { ok: false, error: 'You cannot cast this spell for that alternative cost right now.' }
  }
  // P6.4B: Asmoranomardicadaistinaculdacar (conditional hybrid alt cost on a no-mana-cost card).
  const conditionalHybridSpec = definition.traits?.conditionalHybridAltCost
  const conditionalHybridAvailable = Boolean(conditionalHybridSpec
    && (!conditionalHybridSpec.condition
      || evaluateSourceCondition(conditionalHybridSpec.condition, seats, turnState, actorSeatId, cardId)))
  const usesConditionalHybridAlt = Boolean(conditionalHybridSpec
    && (choices.conditionalHybridAltCost === true || (definition.cost.noMana === true && choices.conditionalHybridAltCost !== false))
    && conditionalHybridAvailable)
  if (choices.conditionalHybridAltCost === true && !usesConditionalHybridAlt) {
    return { ok: false, error: 'That alternative hybrid cost is not available right now.' }
  }
  if (noManaCostError && !activeFreeCastStatic && !usesConditionalHybridAlt) return { ok: false, error: noManaCostError }
  const hasOwnFlash = !['instant', 'sorcery', 'land'].includes(spellPermanentType)
    && Array.isArray(card.keywords)
    && card.keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'flash')
    || Boolean(nextSpellFlashPermission)
    || flashEffects.length > 0
    || Boolean(activeFreeCastStatic?.asThoughFlash === true)
    || Boolean(staticExilePlay?.flash === true)
    || Boolean(definition.traits?.flashIfTeamwork === true && Array.isArray(choices.teamworkCardIds) && choices.teamworkCardIds.length > 0)
    || battlefieldArtifacts.some((permanent) =>
      cardHasRule(permanent, 'grantsFlashToSpells', seats, turnState) === true)
    // P6.4D (The Blue Spirit): "You may cast the first creature spell you cast each turn as though it had flash."
    || (spellPermanentType === 'creature'
      && !(turnState.spellsCastThisTurn ?? []).some((item) => item.seatId === actorSeatId && /\bCreature\b/i.test(item.typeLine ?? item.type_line ?? ''))
      && (seat.battlefieldCards ?? []).some((permanent) => cardHasRule(permanent, 'firstCreatureSpellEachTurnFlash', seats, turnState) === true && !hasLostAllAbilities(permanent, seats, turnState)))
    // "You may cast <spells> as though they had flash" (FL3), read from the
    // static's controller.
    || castingStatics.flashSpellFilters.some(({ filter, controllerSeatId, sourceCardId }) =>
      matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId, sourceCardId } },
        card, castingSeat, filter))
    // SC1: "You may cast this spell as though it had flash if ...".
    || Boolean(definition.traits.flashCondition
      // B30: the announced X as the binding `announcedX` ("as though it had flash if X is 3 or less").
      && evaluateSourceCondition(definition.traits.flashCondition, seats, turnState, actorSeatId, cardId,
        { announcedX: { value: Number.isSafeInteger(choices.xValue) ? choices.xValue : 0 } }))
    // B17: "... as though it had flash if it targets <a permanent>": one of the declared permanent targets matches.
    || Boolean(definition.traits.flashIfTargets && [...declaredTargetCardIds(targets)].some((targetId) => {
      const found = findBattlefieldCard(seats, targetId)
      return found && matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: actorSeatId, sourceCardId: cardId } },
        found.card, found.seat, definition.traits.flashIfTargets)
    }))
  const landFlashPermission = (turnState.spellCastingPermissions ?? []).some((permission) =>
    permission.controllerSeatId === actorSeatId
    && (permission.duration === 'game'
      || permission.duration === 'endOfCurrentTurn'
        && permission.grantedAtTurnNumber === turnState.turnNumber)
    && !/\bLand\b/i.test(frontTypeLine)
    && spellPermanentType !== 'land'
    && (permission.scope === 'allNonlandSpells'
      || permission.scope === 'creatureSpells'
        && spellPermanentType === 'creature'))
  // A spell an effect lets you cast while it resolves ignores timing (608.2g); a permission for a while, also a free one, doesn't (601.3).
  const castDuringPermission = Boolean(effectCastOffer) || sourceZone === 'madness' || sourceZone === 'cascade'
    || sourceZone === 'discover'
    || choices.offeringSacrificeCardId !== undefined || sneaked || landFlashPermission
  const forcedSorcery = castingStatics.castOnlyAsSorcery === true
  const inSorceryTimingWindow = turnState.activeSeatId === actorSeatId
    && ['precombatMain', 'postcombatMain'].includes(turnState.step)
    && (turnState.stack ?? []).length === 0
  if (forcedSorcery && !choices.ignoreTiming && !inSorceryTimingWindow) {
    return { ok: false, error: 'You can cast spells only any time you could cast a sorcery.' }
  }
  const needsFlash = !choices.ignoreTiming && !castDuringPermission && definition.speed === 'sorcery' && !hasOwnFlash
    && !inSorceryTimingWindow
  const topOfLibraryCastGrant = libraryTopPermissions
    ? libraryTopGrant(libraryTopPermissions, { paid: paidForPermission, needsFlash }) : null
  const outsideSorceryTiming = needsFlash && topOfLibraryCastGrant?.asThoughFlash !== true
  // KC5 / B1: "You may cast this spell as though it had flash if you pay {N} more / by <cost parts>", or flash with cleanup sacrifice.
  const paysFlashCost = outsideSorceryTiming && Boolean(definition.traits.flashCost)
  const paysFlashCostParts = outsideSorceryTiming && Array.isArray(definition.traits.flashCostParts) && definition.traits.flashCostParts.length > 0
  const paysFlashCleanupSacrifice = outsideSorceryTiming && definition.traits.flashSacrificeAtCleanup === true
  if (outsideSorceryTiming && !paysFlashCost && !paysFlashCostParts && !paysFlashCleanupSacrifice) {
    return { ok: false, error: 'Sorcery-speed spells require your main phase and an empty stack.' }
  }
  Object.assign(ctx, { activeFreeCastStatic, additionalCostChoices, castFace, castForZoneOrKeywordCost,
    castManaCostText, castSpellView, castingSeat, castingStatics, chosenAlternativeCost,
    conditionalHybridSpec, costChoices, flashEffects, frontTypeLine, manaValueAsCast,
    nextSpellFlashPermission, normalizedCastZone, paidOptionalCosts, paysFlashCleanupSacrifice,
    paysFlashCost, paysFlashCostParts, spellPermanentType, splitHalfManaValue, topOfLibraryCastGrant,
    usesConditionalHybridAlt })
}
