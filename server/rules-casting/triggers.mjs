import { cardHasRule, getCardKeywordAbilityCount } from '../card-rules.mjs'
import { scryProgram } from '../engine/common-programs.mjs'
import { controlsAvernaCascadeLand, countGrantedSpellKeywordMatches, recordP63aSpellCastCategories } from '../engine/domains/casting-and-spells.mjs'
import { consumeMatchingZevlorTriggers, getSwirlTheMistsColorChanges } from '../engine/domains/choices-and-players.mjs'
import { applyTextChangesToDefinition } from '../engine/domains/layers-and-text.mjs'
import { consumeCastLimitRestOfTurn, countCreatureManaInProvenance, paidSnowManaMatchingSpellColors } from '../engine/domains/mana-rules.mjs'
import { recordInstantOrSorceryCastThisTurn } from '../engine/domains/zone-and-target-rules.mjs'
import { startProcedure } from '../engine/index.mjs'
import { firstTreasureSpellCascadeCount } from '../engine/mana-and-layer-rules.mjs'
import { applySpendRider, isSpendRider, SPELL_PROGRAM, spellProgramInstructions, spendEffectKey } from '../engine/mana-ability-helpers.mjs'
import { evaluateCondition } from '../engine/quantities.mjs'
import { recordDilemmaFaced } from '../engine/damage-history.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, getSeatCommanders, hasCreatureSubtype,
  hasLostAllAbilities, isCreature, isSeatCommanderCard, sharesCreatureType } from '../rules-characteristics.mjs'
import { targetsAreCrime } from '../rules-targeting/target-inference.mjs'
import { grantCantBeCountered } from '../rules-stack/rules-stack-copies.mjs'
import { putObjectOnStack, queueTriggeredAbilities } from '../rules-stack.mjs'
import { startSpliceTargetChoice } from './splice-targets.mjs'

// A land's "when that mana is spent on a spell" rider, applied to the spell
// (the stackObjectId slot, filled from 'targetSpell').
function landManaSpendProgram(effectType, extra = {}) {
  return { type: 'effectProgram', stackObjectId: 'targetSpell', program: [{ op: 'mark', mark: 'landManaSpendRider',
    data: { effectType, stackObjectId: { slot: 'stackObjectId' }, ...extra } }] }
}

// `spell`: the card as the spell it was cast as (engine/spell-as-cast.mjs).
function queueLandManaSpendTriggers(seats, turnState, card, spell, stackObjectId, spentMana) {
  const events = []
  const definitions = []
  const seen = new Set()
  for (const source of spentMana) {
    const effect = source.effect
    const sourceSeat = seats.find((seat) => seat.id === source.sourceSeatId)
    if (!sourceSeat || !effect) continue
    const castTypeLine = spell.type_line ?? ''
    const isCreatureSpell = /\bCreature\b/i.test(castTypeLine)
    const isInstantOrSorcery = /\b(?:Instant|Sorcery)\b/i.test(castTypeLine)
    const isCommander = isSeatCommanderCard(sourceSeat, card)
    // RV46R: one for all the mana of an activation; a rider that isn't a trigger is the spell's at once (engine/mana-spend-programs.mjs).
    const key = spendEffectKey(source)
    if (seen.has(key)) continue
    if (isSpendRider(effect)) {
      seen.add(key)
      applySpendRider(seats, turnState, source, spell, turnState.stack?.find((item) => item.id === stackObjectId),
        { isCreatureSpell, isCommander, commanderCasts: sourceSeat.commanderCastCounts?.[card.id] ?? 0 })
      continue
    }
    let instructions
    // A12: spellType 'any': the mana's own spending restriction chose the spell (Delighted Halfling's legendary spells).
    if (effect.type === 'uncounterable'
      && (effect.spellType === 'any' || (effect.spellType === 'creature-chosen-type'
        ? isCreatureSpell
        : isInstantOrSorcery))) {
      const spell = (turnState.stack ?? []).find((item) =>
        item.id === stackObjectId && item.kind === 'spell')
      grantCantBeCountered(spell)
      continue
    }
    if (effect.type === 'hasteControlledCreaturesUntilEndOfTurn' && isCreatureSpell) {
      instructions = [landManaSpendProgram('hasteControlledCreaturesUntilEndOfTurn')]
    } else if (effect.type === 'creatureSpellScry'
      && isCreatureSpell
      && (effect.spellType === 'dragon'
        ? hasCreatureSubtype(spell, 'Dragon')
        : (isCommander && sharesCreatureType(spell, spell))
          || getSeatCommanders(sourceSeat, seats)
            .some((commander) => commander && sharesCreatureType(spell, commander)))) {
      instructions = [scryProgram(sourceSeat.id, effect.count ?? 1)]
    } else if (effect.type === 'copyRedInstantSorcery'
      && isInstantOrSorcery
      && spell.colors?.some((color) =>
        typeof color === 'string'
        && ['r', 'red'].includes(color.toLocaleLowerCase('en')))) {
      const sourceStackObject = turnState.stack?.find((item) =>
        item.id === stackObjectId)
      if (sourceStackObject) {
        instructions = [{ type: 'effectProgram', program: [{ op: 'copyStackObject', mayChooseNewTargets: true,
          source: structuredClone(sourceStackObject) }] }]
      }
    } else if (effect.type === 'commanderCastScry' && isCommander) {
      const count = sourceSeat.commanderCastCounts?.[card.id] ?? 0
      if (count > 0) instructions = [scryProgram(sourceSeat.id, count)]
    } else if (effect.type === 'experienceCounter'
      && /\bGoblin\b/i.test(castTypeLine)) {
      instructions = [landManaSpendProgram('experienceCounter')]
    } else if (effect.type === 'landCounter' && /\bLegendary\b/i.test(castTypeLine)) {
      instructions = [landManaSpendProgram('landCounter', { sourceCardId: source.sourceCardId })]
    } else if (effect.type === 'createDeepDishPizza'
      && (turnState.spellCastCountsBySeatThisTurn?.[source.sourceSeatId] ?? 0) === 2) {
      instructions = [landManaSpendProgram('createDeepDishPizza')]
    } else if (effect.type === 'copySpellOrAbility') {
      const sourceStackObject = turnState.stack?.find((item) => item.id === stackObjectId)
      if (sourceStackObject) {
        instructions = [{ type: 'effectProgram', program: [{ op: 'copyStackObject', mayChooseNewTargets: true,
          source: structuredClone(sourceStackObject) }] }]
      }
    }
    // B4: a spend effect with its own program (engine/mana-spend-programs.mjs).
    if (effect.type === SPELL_PROGRAM) instructions = spellProgramInstructions(seats, turnState, effect, spell, source.sourceSeatId, source.sourceCardId)
    if (!instructions) continue
    seen.add(key)
    const sourceLand = (sourceSeat.battlefieldCards ?? []).find((item) => item.id === source.sourceCardId)
    const sourceCardSnapshot = {
      id: source.sourceCardId,
      name: source.sourceCardName,
      type_line: sourceLand?.type_line ?? 'Land',
      ...(sourceLand?.imageUrl ? { imageUrl: sourceLand.imageUrl } : {}),
      ...(sourceLand?.scryfall_uri ? { scryfall_uri: sourceLand.scryfall_uri } : {}),
    }
    // (One event for a source, which each of its triggers matches once.)
    if (!events.some((event) => event.sourceCardId === source.sourceCardId)) events.push({
      type: 'land-mana-spent',
      cardId: card.id,
      seatId: source.sourceSeatId,
      sourceCardId: source.sourceCardId,
      spellType: castTypeLine,
      stackObjectId,
    })
    definitions.push({
      eventType: 'land-mana-spent',
      filterSourceCardId: source.sourceCardId,
      controllerSeatId: source.sourceSeatId,
      sourceCardSnapshot,
      label: `${source.sourceCardName}'s mana ability`,
      instructions,
    })
  }
  return queueTriggeredAbilities(seats, turnState, events, definitions)
}

export function emitPostCastTriggersAndCopies(ctx) {
  const { actorSeatId, additionalCostEvents, additionalCostMoves, adventureFace, artifactManaSpent,
    assistSeatIds, card, cardHasKeyword, castSpellView, castZone, casualtySacrifice, casualtyXPower, choices,
    chosenModeIndexes, conspireCreatures, convokeTappedCards, countedTargetSeatIds, definition, delveCardIds,
    disguised, effectCastOffer, effectSpellKeywords, effectiveRippleValue, escapeCardIds,
    exiledWithCardIdBeforeCast, exiledWithLinkBeforeCast, hasEffectiveKeyword, isCastFromExile,
    isGraveyardCast, landImpulsePermission, modeTargetList, morphed, nextSpellLifeEff,
    opponentModeChooserSeatId, pairedTargetList, payment, pendingOpponentSpellTarget, priorSpellCastCount,
    replicateCount, response, revealHandFreeCast, seat, seats, sourceZone, spellCast, spellCastOrigin,
    spellColors, spellXValue, spentLandMana, spliceCards, splitHalfManaValue, staticGrantedSpellKeywords,
    targetCardId, targetGroupList, targetSeatId, targets, teamworkTappedCards, topOfLibraryCastGrant,
    treasureManaSpent, triggerDefinitions, turnState } = ctx
  const castSpellTypeLine = definition.face.adventure === true
    ? adventureFace.type_line : card.type_line ?? ''
  if (turnState.instantSorcerySpellCountTurnNumber !== turnState.turnNumber) {
    turnState.instantSorcerySpellCountTurnNumber = turnState.turnNumber
    turnState.instantSorcerySpellCountThisTurn = 0
  }
  const isInstantOrSorcerySpell =
    /\b(?:Instant|Sorcery)\b/i.test(castSpellTypeLine.split(/\s+[—-]\s+/, 1)[0])
  const instantSorcerySpellNumberThisTurn = isInstantOrSorcerySpell
    ? (turnState.instantSorcerySpellCountThisTurn ?? 0) + 1
    : undefined
  const instantSorceryCastCountForSeat = isInstantOrSorcerySpell
    ? recordInstantOrSorceryCastThisTurn(turnState, actorSeatId)
    : undefined
  if (Array.isArray(definition.modes) && definition.modes.length > 0 && (chosenModeIndexes.length > 0 || choices.entwine === true)) {
    const dilemmaSeatId = Number.isSafeInteger(opponentModeChooserSeatId) ? opponentModeChooserSeatId : actorSeatId
    recordDilemmaFaced(turnState, dilemmaSeatId, card.id, additionalCostEvents)
  }
  const spellCastEvent = {
    type: 'spell-cast',
    cardId: card.id,
    sourceZone: effectCastOffer ? castZone : sourceZone,
    cardName: card.name,
    typeLine: castSpellTypeLine,
    manaValue: Number.isFinite(spellCast.cmc) ? spellCast.cmc : 0,
    ...(Number.isSafeInteger(instantSorceryCastCountForSeat) ? { instantSorceryCastNumberForSeat: instantSorceryCastCountForSeat } : {}),
    oracleText: definition.face.adventure === true ? adventureFace.oracle_text : card.oracle_text ?? '',
    scryfallUri: card.scryfall_uri,
    keywords: Array.isArray(card.keywords) ? [...card.keywords] : [],
    seatId: actorSeatId,
    spellNumberThisTurn: turnState.spellCastCountsBySeatThisTurn?.[actorSeatId] ?? 1,
    ...(spellCastOrigin ? { castOriginZone: spellCastOrigin.zone,
      ...(Number.isSafeInteger(spellCastOrigin.seatId) ? { castOriginSeatId: spellCastOrigin.seatId } : {}) } : {}),
    ...(sourceZone === 'landImpulse' && typeof landImpulsePermission?.sourceCardId === 'string' && landImpulsePermission.sourceCardId
      ? { castPermissionSourceCardId: landImpulsePermission.sourceCardId } : {}),
    ...(exiledWithCardIdBeforeCast ? { exiledWithCardId: exiledWithCardIdBeforeCast } : {}),
    ...(exiledWithLinkBeforeCast ? { exiledWithLink: exiledWithLinkBeforeCast } : {}),
    ...(isGraveyardCast ? { sourceZone, leftGraveyard: true } : {}),
    ...(castZone === 'graveyard' && effectCastOffer ? { leftGraveyard: true } : {}),
    ...(isGraveyardCast || castZone === 'graveyard' || delveCardIds.length > 0 || escapeCardIds.length > 0
      ? {
        leftGraveyardCardIds: [
          ...(isGraveyardCast || castZone === 'graveyard' ? [card.id] : []),
          ...delveCardIds,
          ...escapeCardIds,
        ],
      }
      : {}),
    spellType: definition.face.adventure === true ? adventureFace.type_line : castSpellView.type_line ?? card.type_line ?? '',
    ...(definition.face.adventure === true && /\bAdventure\b/.test(adventureFace.type_line ?? '') ? { isAdventureSpell: true } : {}),
    spellColors: definition.face.adventure === true
      ? [...definition.face.adventureColors]
      : [...spellColors],
    spellHasXCost: definition.cost.x === true && definition.cost.xMultiplier !== 0,
    ...(definition.cost.x === true ? { xValue: spellXValue } : {}),
    manaValue: Number.isSafeInteger(definition.face.adventureManaValue)
      ? definition.face.adventureManaValue
      : Number.isSafeInteger(card.cmc)
      ? Math.min(999, (splitHalfManaValue ?? card.cmc) + (Number.isSafeInteger(spellXValue)
        ? spellXValue * (definition.cost.xMultiplier ?? 1) : 0))
      : 0,
    ...(Number.isSafeInteger(instantSorcerySpellNumberThisTurn)
      ? { instantSorcerySpellNumberThisTurn }
      : {}),
    spellIsColorless: definition.face.adventure === true
      ? definition.face.adventureColors.length === 0
      : spellColors.length === 0,
    ...(card.prepareCopy ? { isPreparedSpell: true } : {}),
    ...(Array.isArray(definition.modes) && definition.modes.length > 0 ? {
      isModalSpell: true,
      chosenModeCount: Array.isArray(choices.modeIndexes) && choices.modeIndexes.length > 0
        ? choices.modeIndexes.length
        : choices.entwine === true ? definition.modes.length : 1,
    } : {}),
    stackObjectId: response.stackObject.id,
    stackObjectSnapshot: structuredClone(response.stackObject),
    targetCardId,
    manaSpent: Object.values(payment).reduce((total, amount) => total + amount, 0),
    ...(assistSeatIds.length > 0 ? { assistSeatIds, assistSeatId: assistSeatIds[0] } : {}),
    manaSourceCardIds: [...new Set((spentLandMana ?? []).map((s) => s?.sourceCardId).filter((id) => typeof id === 'string'))],
    manaColors: ['white', 'blue', 'black', 'red', 'green']
      .filter((color) => (payment[color] ?? 0) > 0)
      .map((color) => ({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })[color]),
    coloredManaSpent: ['white', 'blue', 'black', 'red', 'green']
      .reduce((total, color) => total + (payment[color] ?? 0), 0),
    artifactManaSpent,
    treasureManaSpent,
    ...(teamworkTappedCards.length > 0 ? { teamworkPaid: true } : {}),
    creatureManaSpent: countCreatureManaInProvenance(spentLandMana),
    ...(paidSnowManaMatchingSpellColors(payment, spellColors) ? { snowManaMatchesSpellColors: true } : {}),
    ...(effectCastOffer?.copy === true ? { castFromCopy: true } : {}),
  }
  consumeCastLimitRestOfTurn(turnState, actorSeatId)
  if (nextSpellLifeEff) nextSpellLifeEff.used = true
  if (revealHandFreeCast) {
    const handIds = (seat.handCards ?? []).map((c) => c.id)
    if (handIds.length > 0) {
      additionalCostEvents.push({ type: 'cards-revealed', seatId: actorSeatId, sourceCardId: card.id, cardIds: handIds })
    }
  }
  if (isInstantOrSorcerySpell) {
    turnState.instantSorcerySpellCountThisTurn = instantSorcerySpellNumberThisTurn
  }
  // EK3: expend (Bloomburrow): the caster's total mana spent to cast spells
  // this turn; one `mana-expended` event for each total the spell reaches.
  const spellMana = turnState.spellManaSpentThisTurn?.turnNumber === turnState.turnNumber
    && turnState.spellManaSpentThisTurn.bySeat && typeof turnState.spellManaSpentThisTurn.bySeat === 'object'
    ? turnState.spellManaSpentThisTurn : { turnNumber: turnState.turnNumber, bySeat: {} }
  const manaSpentBefore = Number.isSafeInteger(spellMana.bySeat[actorSeatId]) ? spellMana.bySeat[actorSeatId] : 0
  const manaSpentAfter = Math.min(10000, manaSpentBefore + spellCastEvent.manaSpent)
  spellMana.bySeat[actorSeatId] = manaSpentAfter
  turnState.spellManaSpentThisTurn = spellMana
  const expendEvents = Array.from({ length: Math.max(0, Math.min(manaSpentAfter, 20) - manaSpentBefore) },
    (_, index) => ({ type: 'mana-expended', seatId: actorSeatId, amount: manaSpentBefore + index + 1 }))
  const spellTargetCardIds = [...new Set([
    ...(Array.isArray(targets.targetCardIds) ? targets.targetCardIds : []),
    ...(typeof targetCardId === 'string' ? [targetCardId] : []),
    ...modeTargetList.map((target) => target.cardId),
    // ST1: the second of two paired targets becomes a target too.
    ...(pairedTargetList ? [pairedTargetList[1]?.cardId, pairedTargetList[2]?.cardId] : []),
    ...(targetGroupList ? targetGroupList.flatMap((group) => group.targets.map((target) => target.cardId)) : []),
  ].filter((cardId) => typeof cardId === 'string' && cardId.length > 0))]
  // TG5: the cards the spell targets, for "whenever you cast a spell that targets a creature".
  if (spellTargetCardIds.length) spellCastEvent.spellTargetCardIds = [...spellTargetCardIds]
  const spellTargetEvents = spellTargetCardIds.map((targetId) => ({
    type: 'spell-targeted',
    cardId: targetId,
    targetCardId: targetId,
    seatId: actorSeatId,
    spellCardId: card.id,
    spellType: card.type_line ?? '',
    stackObjectId: response.stackObject.id,
    // DF6: reported as the spell is cast ("whenever you cast a spell that targets ~");
    // copies and changed targets don't carry it.
    whileCasting: true,
  }))
  const spellTargetSeatEvents = [...new Set([
    ...(Number.isSafeInteger(targetSeatId) ? [targetSeatId] : []),
    ...countedTargetSeatIds,
    ...modeTargetList.map((target) => target.seatId).filter(Number.isSafeInteger),
    ...(pairedTargetList ? [pairedTargetList[1]?.seatId, pairedTargetList[2]?.seatId].filter(Number.isSafeInteger) : []),
    ...(targetGroupList ? targetGroupList.flatMap((group) => group.targets.map((target) => target.seatId)).filter(Number.isSafeInteger) : []),
  ])].map((targetedSeatId) => ({
    type: 'spell-targeted',
    seatId: actorSeatId,
    targetSeatId: targetedSeatId,
    spellCardId: card.id,
    spellType: card.type_line ?? '',
    stackObjectId: response.stackObject.id,
    // DF6: reported as the spell is cast ("whenever you cast a spell that targets ~");
    // copies and changed targets don't carry it.
    whileCasting: true,
  }))
  // L3B: the permanents and players the spell targets as it is cast ("whenever you cast a spell that targets ...").
  const spellTargetPermanentIds = spellTargetCardIds.filter((cardId) => findBattlefieldCard(seats, cardId))
  if (spellTargetPermanentIds.length) spellCastEvent.spellTargetPermanentIds = spellTargetPermanentIds
  if (spellTargetSeatEvents.length) spellCastEvent.spellTargetSeatIds = spellTargetSeatEvents.map((event) => event.targetSeatId)
  // A5D / RV37: total targets chosen for the spell (CR 115.3 / 115.9a: counts
  // each target instance, not deduplicated objects), for "with one or more targets, draw that many".
  spellCastEvent.targetCount = Array.isArray(response.stackObject.targets) ? response.stackObject.targets.length : 0
  // P6.5D (Swirl the Mists): apply global color-word text changes to the spell on the stack.
  const swirlChangesOnSpell = getSwirlTheMistsColorChanges(seats, turnState, cardHasRule, hasLostAllAbilities)
  if (swirlChangesOnSpell.length > 0 && response.stackObject) {
    if (Array.isArray(response.stackObject.instructions)) {
      response.stackObject.instructions = applyTextChangesToDefinition(response.stackObject.instructions, swirlChangesOnSpell)
    }
    if (Array.isArray(response.stackObject.targets)) {
      response.stackObject.targets = applyTextChangesToDefinition(response.stackObject.targets, swirlChangesOnSpell)
    }
  }
  // P6.5D (Zevlor, Elturel Exile): next instant/sorcery targeting only a single opponent or single opponent's permanent.
  if (isInstantOrSorcerySpell && Array.isArray(response.stackObject?.targets) && response.stackObject.targets.length === 1) {
    const onlyTarget = response.stackObject.targets[0]
    let zevlorOppSeatId = null
    if (Number.isSafeInteger(onlyTarget?.seatId) && onlyTarget.seatId !== actorSeatId && !onlyTarget.cardId) {
      zevlorOppSeatId = onlyTarget.seatId
    } else if (typeof onlyTarget?.cardId === 'string' && !Number.isSafeInteger(onlyTarget.seatId)) {
      const targetPerm = findBattlefieldCard(seats, onlyTarget.cardId)
      if (targetPerm && targetPerm.seat.id !== actorSeatId) {
        zevlorOppSeatId = targetPerm.seat.id
      }
    }
    if (Number.isSafeInteger(zevlorOppSeatId)) {
      const zevTriggers = consumeMatchingZevlorTriggers(turnState, actorSeatId)
      for (const zt of zevTriggers) {
        putObjectOnStack(seats, turnState, actorSeatId, {
          kind: 'triggeredAbility',
          controllerSeatId: actorSeatId,
          ownerSeatId: actorSeatId,
          sourceCardId: zt.sourceCardId,
          label: `${zt.sourceName} copy trigger`,
          zevlorSpellStackObjectId: response.stackObject.id,
          zevlorOriginalOpponentSeatId: zevlorOppSeatId,
          instructions: [{ type: 'effectProgram', label: 'Zevlor copy for each other opponent', program: [{ op: 'p65dZevlorResolve' }] }],
        })
      }
    }
  }
  const spellTargetStackObjectIds = [...new Set([
    targets.stackObjectId,
    ...modeTargetList.map((target) => target.stackObjectId),
    ...(targetGroupList ? targetGroupList.flatMap((group) => group.targets.map((target) => target.stackObjectId)) : []),
  ].filter((id) => typeof id === 'string' && id.length > 0))]
  const spellTargetStackEvents = spellTargetStackObjectIds.flatMap((targetStackId) => {
    const targetedSpell = (turnState.stack ?? []).find((item) => item.id === targetStackId && item.kind === 'spell')
    if (!targetedSpell) return []
    const isCreatureSpell = /\bCreature\b/i.test((targetedSpell.cardSnapshot?.type_line ?? '').split('//', 1)[0])
    return [{
      type: 'spell-targeted',
      seatId: actorSeatId,
      targetStackObjectId: targetedSpell.id,
      targetSpellControllerSeatId: targetedSpell.controllerSeatId,
      targetSpellIsCreature: isCreatureSpell,
      spellCardId: card.id,
      spellType: card.type_line ?? '',
      stackObjectId: response.stackObject.id,
      whileCasting: true,
    }]
  })
  // TN3: every target, graveyard cards and multiple targets included.
  const crimeWasCommitted = targetsAreCrime(seats, turnState, actorSeatId, {
    cardIds: spellTargetCardIds,
    seatIds: [...(Number.isSafeInteger(targetSeatId) ? [targetSeatId] : []), ...countedTargetSeatIds,
      ...modeTargetList.map((target) => target.seatId), ...(pairedTargetList ? [pairedTargetList[1]?.seatId, pairedTargetList[2]?.seatId] : []),
      ...(targetGroupList ? targetGroupList.flatMap((group) => group.targets.map((target) => target.seatId)) : [])],
    stackObjectIds: spellTargetStackObjectIds,
  })
  const crimeEvents = crimeWasCommitted
    ? [{ type: 'crime-committed', seatId: actorSeatId, targetCardId, targetSeatId }]
    : []
  let queuedTriggerCount = queueTriggeredAbilities(seats, turnState, [
    spellCastEvent,
    ...spellTargetEvents,
    ...spellTargetSeatEvents,
    ...spellTargetStackEvents,
    ...crimeEvents,
    ...expendEvents,
    ...additionalCostEvents,
    ...(sourceZone === 'libraryTop' && topOfLibraryCastGrant?.sourceCardId
      ? [{ type: 'top-of-library-played', cardId: topOfLibraryCastGrant.sourceCardId,
        sourceCardId: topOfLibraryCastGrant.sourceCardId, seatId: actorSeatId }]
      : []),
    ...(definition.permanent.type === 'creature' ? [] : [{
      ...spellCastEvent,
      type: 'noncreature-spell-cast',
    }]),
  ], triggerDefinitions)
  queuedTriggerCount += queueLandManaSpendTriggers(
    seats,
    turnState,
    card,
    spellCast,
    response.stackObject.id,
    spentLandMana,
  )
  let keywordCopyTriggerCount = 0
  const copyTriggers = [
    // ED4 / P6.4D: Storm (printed or granted by Prismari), Gravestorm and Replicate.
    ...((cardHasKeyword('Storm') || staticGrantedSpellKeywords.includes('Storm')) && priorSpellCastCount > 0
      ? [{ keyword: 'Storm', count: priorSpellCastCount, chooseNewTargets: true }]
      : []),
    ...(cardHasKeyword('Gravestorm') && (turnState.permanentsDiedThisTurn ?? 0) > 0
      ? [{ keyword: 'Gravestorm', count: turnState.permanentsDiedThisTurn, chooseNewTargets: true }]
      : []),
    ...(replicateCount > 0 ? [{ keyword: 'Replicate', count: replicateCount, chooseNewTargets: true }] : []),
    // EK5: "You may choose new targets for the copy" (702.153a, 702.78a).
    ...(casualtySacrifice ? [{
      keyword: 'Casualty',
      count: 1,
      chooseNewTargets: true,
      ...(definition.casualty === 'X' ? { nonlegendary: true, startingLoyalty: casualtyXPower ?? 0 } : {}),
    }] : []),
    ...(conspireCreatures.length > 0 ? [{ keyword: 'Conspire', count: 1, chooseNewTargets: true }] : []),
  ]
  for (const copyTrigger of copyTriggers) {
    keywordCopyTriggerCount += queueTriggeredAbilities(seats, turnState, [{
      type: 'keyword-copy-triggered',
      cardId: card.id,
      seatId: actorSeatId,
      stackObjectId: response.stackObject.id,
    }], [{
      eventType: 'keyword-copy-triggered',
      filterCardId: card.id,
      controllerSeatId: actorSeatId,
      sourceCardId: card.id,
      label: `${card.name}'s ${copyTrigger.keyword}`,
      instructions: [{ type: 'effectProgram',
        program: [{ op: 'copySpell', stackObjectId: response.stackObject.id, count: copyTrigger.count,
          ...(copyTrigger.chooseNewTargets ? { chooseNewTargets: true } : {}),
          ...(copyTrigger.nonlegendary ? { nonlegendary: true } : {}),
          ...(Number.isSafeInteger(copyTrigger.startingLoyalty) ? { startingLoyalty: copyTrigger.startingLoyalty } : {}) }] }],
    }])
  }
  let cascadeTriggerCount = 0
  const spellType = /\bInstant\b/i.test(card.type_line ?? '') ? 'Instant'
    : /\bSorcery\b/i.test(card.type_line ?? '') ? 'Sorcery' : null
  const cascadePermissions = (turnState.nextSpellCascadePermissions ?? [])
    .filter((permission) => permission.grantedAtTurnNumber === turnState.turnNumber)
  turnState.nextSpellCascadePermissions = cascadePermissions
  const grantedCascadePermission = cascadePermissions.find((permission) =>
    permission.controllerSeatId === actorSeatId
    && (permission.spellType === null || permission.spellType === spellType)
    && permission.grantedAtTurnNumber === turnState.turnNumber)
  if (grantedCascadePermission) {
    turnState.nextSpellCascadePermissions = cascadePermissions.filter((permission) =>
      permission !== grantedCascadePermission)
  }
  // "<Spells> you cast [from your hand] have cascade" (SZ1, P6.3A): read as the spell
  // becomes cast, after its costs are paid, from the statics affecting its caster,
  // on the spell's characteristics: its mana value with X, an Adventure's face.
  const grantMatchedSpell = { ...card, cmc: spellCastEvent.manaValue,
    ...(definition.face.adventure === true ? { type_line: adventureFace.type_line, card_faces: undefined,
      colors: [...definition.face.adventureColors] } : {}) }
  const castTypeLine = grantMatchedSpell.type_line ?? ''
  recordP63aSpellCastCategories(turnState, actorSeatId, {
    isFromExile: isCastFromExile,
    isNotFromHand: castZone !== 'hand',
    isInstantOrSorcery: /\b(?:Instant|Sorcery)\b/i.test(castTypeLine),
    isNonlegendaryArtifact: /\bArtifact\b/i.test(castTypeLine) && !/\bLegendary\b/i.test(castTypeLine),
    isNonlegendaryCreature: /\bCreature\b/i.test(castTypeLine) && !/\bLegendary\b/i.test(castTypeLine),
  })
  const grantedCascadeCount = Number.isSafeInteger(card.cmc) && card.cmc >= 0
    ? countGrantedSpellKeywordMatches(seats, turnState, actorSeatId, grantMatchedSpell, 'Cascade', {
      castZone,
      isCastFromExile,
      spellNumberThisTurn: spellCastEvent.spellNumberThisTurn,
      alreadyRecorded: true,
      manaValue: spellCastEvent.manaValue,
    }) : 0
  const selfConditionalCascade = definition.traits?.conditionalCascade !== undefined
    && evaluateCondition({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: actorSeatId, sourceCardId: card.id } }, definition.traits.conditionalCascade) === true
    ? 1 : 0
  const cascadeCount = getCardKeywordAbilityCount(card, 'Cascade')
    + selfConditionalCascade
    + (grantedCascadePermission ? 1 : 0)
    + grantedCascadeCount
    // SK1: each resolved effect giving cascade is one more instance (702.85c).
    + effectSpellKeywords.filter((keyword) => keyword === 'Cascade').length
    // B29: "the first spell you cast each turn that mana from a Treasure was spent to cast has cascade" (engine/b29-mana-layers-keywords.mjs).
    + (Number.isSafeInteger(card.cmc) && card.cmc >= 0 ? firstTreasureSpellCascadeCount(seats, turnState, actorSeatId, card.id) : 0)
  if (cascadeCount > 0) {
    cascadeTriggerCount = queueTriggeredAbilities(seats, turnState, [{
      type: 'cascade-triggered',
      cardId: card.id,
      seatId: actorSeatId,
      manaValue: spellCastEvent.manaValue,
    }], Array.from({ length: cascadeCount }, () => ({
      eventType: 'cascade-triggered',
      filterCardId: card.id,
      controllerSeatId: actorSeatId,
      sourceCardId: card.id,
      label: `${card.name}'s cascade`,
      instructions: [{ type: 'effectProgram', program: [
        { do: 'require', condition: { playerExists: 'you' }, error: 'The Cascade player is no longer in the game.' },
        { op: 'mark', mark: 'cascadeBegun', player: 'you', data: { manaValue: spellCastEvent.manaValue } },
        ...(controlsAvernaCascadeLand(seats, turnState, actorSeatId) ? [{ op: 'avernaCascadeLandChoice' }] : []),
      ] }],
    })))
  }
  let rippleTriggerCount = 0
  if (hasEffectiveKeyword('Ripple')) {
    rippleTriggerCount = queueTriggeredAbilities(seats, turnState, [{
      type: 'ripple-triggered',
      cardId: card.id,
      seatId: actorSeatId,
      amount: effectiveRippleValue,
    }], [{
      eventType: 'ripple-triggered',
      filterCardId: card.id,
      controllerSeatId: actorSeatId,
      sourceCardId: card.id,
      label: `${card.name}'s Ripple ${effectiveRippleValue}`,
      instructions: [{ type: 'effectProgram', program: [
        { do: 'require', condition: { playerExists: 'you' }, error: 'The Ripple player is no longer in the game.' },
        // KT2: "you may reveal the top N cards of your library" (702.60a).
        { do: 'may', chooser: 'you', prompt: `Ripple ${effectiveRippleValue}: reveal the top ${effectiveRippleValue} cards of your library?`,
          yesLabel: 'Reveal', noLabel: "Don't reveal", then: [
            { op: 'mark', mark: 'rippleBegun', player: 'you', data: { amount: effectiveRippleValue, cardName: card.name } }] }] }],
    }])
  }
  if (definition.traits.convokeCounterTrigger && convokeTappedCards.length > 0) {
    response.stackObject.convokeTappedCardIds = convokeTappedCards.map((item) => item.id)
  }
  let demonstrateTriggerCount = 0
  const grantedDemonstrateCount = countGrantedSpellKeywordMatches(seats, turnState, actorSeatId, grantMatchedSpell, 'Demonstrate', {
    castZone,
    isCastFromExile,
    spellNumberThisTurn: spellCastEvent.spellNumberThisTurn,
    alreadyRecorded: true,
    manaValue: spellCastEvent.manaValue,
  })
  const totalDemonstrateCount = (definition.demonstrate === true ? 1 : 0) + grantedDemonstrateCount
  if (totalDemonstrateCount > 0) {
    // When you cast this spell, you may copy it. If you do, choose an
    // opponent to also copy it.
    const spellId = response.stackObject.id
    demonstrateTriggerCount = queueTriggeredAbilities(seats, turnState, [{
      type: 'demonstrate-triggered', cardId: card.id, seatId: actorSeatId,
    }], Array.from({ length: totalDemonstrateCount }, () => ({
      eventType: 'demonstrate-triggered',
      filterCardId: card.id,
      controllerSeatId: actorSeatId,
      sourceCardId: card.id,
      label: `${card.name}'s Demonstrate`,
      instructions: [{ type: 'effectProgram', program: [{
        do: 'may', chooser: 'you', prompt: `Demonstrate: copy ${card.name.slice(0, 200)}?`,
        yesLabel: 'Copy it', noLabel: "Don't copy", then: [
          // KT2: "Players may choose new targets for their copies" (702.144a).
          { op: 'copySpell', stackObjectId: spellId, count: 1, chooseNewTargets: true },
          { do: 'choosePlayer', chooser: 'you', from: { set: 'opponents', seatedOnly: true }, bind: 'demonstrateOpponent',
            prompt: 'Demonstrate: choose an opponent to also copy the spell.' },
          { op: 'copySpell', stackObjectId: spellId, count: 1, for: { binding: 'demonstrateOpponent' }, chooseNewTargets: true },
        ],
      }] }],
    })))
  }
  // P6.3D: Imodane, the Pyrohammer — record if an instant/sorcery spell targets ONLY a single creature.
  if (isInstantOrSorcerySpell && Array.isArray(response.stackObject.targets) && response.stackObject.targets.length === 1) {
    const onlyTarget = response.stackObject.targets[0]
    if (typeof onlyTarget?.cardId === 'string' && !Number.isSafeInteger(onlyTarget?.seatId)) {
      const targetPerm = findBattlefieldCard(seats, onlyTarget.cardId)
      if (targetPerm && isCreature(targetPerm.card, deriveCardCharacteristics(targetPerm.card, turnState.continuousEffects ?? [], seats, turnState))) {
        response.stackObject.singleTargetedCreatureCardId = targetPerm.card.id
      }
    }
  }
  // P6.3A: Grip of Chaos — trigger whenever a spell with a single target is put onto the stack.
  let stackEntryTriggerCount = 0
  if (Array.isArray(response.stackObject.targets) && response.stackObject.targets.length === 1) {
    stackEntryTriggerCount = queueTriggeredAbilities(seats, turnState, [{
      type: 'stack-object-put-on-stack',
      stackObjectId: response.stackObject.id,
      seatId: actorSeatId,
    }], triggerDefinitions)
  }
  // P6.3D: Psychic Battle — whenever a player chooses one or more targets.
  if (Array.isArray(response.stackObject.targets) && response.stackObject.targets.length >= 1) {
    stackEntryTriggerCount += queueTriggeredAbilities(seats, turnState, [{
      type: 'target-chosen',
      stackObjectId: response.stackObject.id,
      seatId: actorSeatId,
    }], triggerDefinitions)
  }
  if (spliceCards.some(({ target }) => target)) {
    startSpliceTargetChoice(seats, turnState, response.stackObject, spliceCards.filter(({ target }) => target))
  }
  if (pendingOpponentSpellTarget) {
    const { requirements, opponentSeatIds } = pendingOpponentSpellTarget
    const instructionIndex = (response.stackObject.instructions ?? []).findIndex((inst) => inst?.targetCardId === 'opponentChoiceCard')
    const program = opponentSeatIds.length === 1
      ? [
        {
          do: 'chooseTarget',
          chooser: { seat: opponentSeatIds[0] },
          addTarget: true,
          bind: 'opponentChoice',
          prompt: `${card.name.slice(0, 200)}: choose a target permanent you control.`,
          target: { ...requirements, requireControllerSeatId: opponentSeatIds[0] },
        },
        { op: 'mark', mark: 'instructionCardChosen', cardFrom: 'opponentChoice', data: { instructionIndex: Math.max(0, instructionIndex), slot: 'targetCardId' } },
      ]
      : [
        { do: 'choosePlayer', chooser: 'you', from: 'opponents', bind: 'oppChooser', prompt: `${card.name.slice(0, 200)}: choose an opponent to choose a target.` },
        {
          do: 'chooseTarget',
          chooser: { binding: 'oppChooser' },
          addTarget: true,
          bind: 'opponentChoice',
          prompt: `${card.name.slice(0, 200)}: choose a target permanent you control.`,
          target: { ...requirements },
        },
        { op: 'mark', mark: 'instructionCardChosen', cardFrom: 'opponentChoice', data: { instructionIndex: Math.max(0, instructionIndex), slot: 'targetCardId' } },
      ]
    startProcedure(seats, turnState, {
      kind: 'spellTarget',
      controllerSeatId: actorSeatId,
      stackObjectId: response.stackObject.id,
      sourceCardId: card.id,
      label: card.name,
      program,
    }, [])
  }
  return {
    ok: true,
    stackObject: response.stackObject,
    cardName: card.name,
    sourceZone,
    queuedTriggerCount: queuedTriggerCount + cascadeTriggerCount + rippleTriggerCount + keywordCopyTriggerCount + demonstrateTriggerCount + stackEntryTriggerCount,
    additionalCostMoves,
    ...(seat.pendingMadness ? { pendingMadness: seat.pendingMadness } : {}),
    ...(morphed || disguised ? { faceDownCast: true } : {}),
  }
}
