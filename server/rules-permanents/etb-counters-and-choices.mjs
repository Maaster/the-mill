import { flipCoinForPlayer } from '../engine/ops/dice.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceQuantity,
  findBattlefieldCard,
  getKeywordValue,
  hasCreatureSubtype,
  hasKeyword,
  isCreature,
} from '../rules-characteristics.mjs'
import { counterAddedEvent, applyRemoveAllBattlefieldCountersOnEntry, applyTurnEntryCounterGrants } from '../engine/counter-helpers.mjs'
import { getTopGraveyardCreatureForShapeshifter } from '../engine/domains/zone-and-target-rules.mjs'
import { deriveEnteringCardCharacteristics, enteringPermanentLostEntryAbilities } from '../engine/entering-characteristics.mjs'
import { applyStaticEntryCounters } from '../engine/entry-counters.mjs'
import { getDevourSpec, isValidDevourSacrifice } from '../engine/domains/combat-runtime.mjs'
import { entersTappedByPlayerEffect, entersUntappedByStatic } from '../engine/land-entries.mjs'
import { manaSpentAmount, rememberManaSpent } from '../rules-mana/mana-restrictions.mjs'
import { adjustPermanentCounter } from '../rules-state/rules-counters.mjs'
import {
  cardHasRule,
  controllerAttackedThisTurn,
  doesOrbOfDreamsApply,
  entersTappedByStatic,
  getCardSpell,
  getCardSpellDefinition,
  keywordEntryAmount,
} from '../card-rules.mjs'
import { getAdditionalPlusOneCounters, replacedCounterAmount } from '../rules-state/counter-replacements.mjs'
import { randomUUID } from 'node:crypto'
import { sacrificePermanentForRules } from '../rules-state.mjs'
import { attachAuraToPlayer } from '../engine/auras.mjs'
import { createTokensForRules, replaceTokenCreation } from '../rules-state/rules-tokens.mjs'
import { hasNumberlessVanishing, initializeKeywordCounters } from '../rules-state/rules-graveyard-returns.mjs'
import { attachEquipmentToTarget } from './attachments-and-mutations.mjs'

export function findAvailableBattlefieldPosition(seat) {
  const positions = [
    { x: 50, y: 50 },
    { x: 28, y: 50 },
    { x: 72, y: 50 },
    { x: 50, y: 26 },
    { x: 50, y: 74 },
    { x: 28, y: 26 },
    { x: 72, y: 26 },
    { x: 28, y: 74 },
    { x: 72, y: 74 },
  ]
  return positions.find(({ x, y }) => !seat.battlefieldCards.some((card) =>
    Number.isFinite(card.x) && Number.isFinite(card.y)
      && Math.abs(card.x - x) < 8 && Math.abs(card.y - y) < 8))
    ?? positions[seat.battlefieldCards.length % positions.length]
}

export function bloodthirstCounterAmount(card, controllerSeatId, seats, turnState) {
  const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
  if (!hasKeyword(characteristics, 'Bloodthirst')) return { ok: true, amount: 0 }
  const amount = getKeywordValue(card, 'Bloodthirst')
  // O15I: "Bloodthirst X" (X is the damage dealt to your opponents this turn).
  if (amount === null && /^Bloodthirst X\b/im.test(card.oracle_text ?? '')) {
    const damaged = new Set(turnState.damagedSeatIdsThisTurn ?? [])
    const dealt = seats.filter((seat) => seat.id !== controllerSeatId).reduce((sum, seat) => {
      const recorded = turnState.damageDealtToSeatsThisTurn?.[seat.id]
      return sum + (Number.isSafeInteger(recorded) && recorded > 0 ? recorded : damaged.has(seat.id) ? 1 : 0)
    }, 0)
    return { ok: true, amount: dealt }
  }
  if (amount === null) {
    return {
      ok: false,
      error: `${card.name} needs a structured Bloodthirst value to enter the battlefield.`,
    }
  }
  const damagedOpponents = new Set(turnState.damagedSeatIdsThisTurn ?? [])
  return {
    ok: true,
    amount: seats.some((seat) => seat.id !== controllerSeatId && damagedOpponents.has(seat.id))
      ? amount
      : 0,
  }
}

// RV42: with the game (`seats`, `turnState`), every counter replacement applies ("one or more +1/+1 counters ... that many plus one").
export function applyEntryBloodthirst(card, amount, seat, events, seats = null, turnState = null) {
  if (amount <= 0) return
  const counterAmount = Math.min(999 - (Number.isSafeInteger(card.plusOneCounters)
    ? card.plusOneCounters : 0), amount + getAdditionalPlusOneCounters(seat, card, amount, seats, turnState))
  if (counterAmount <= 0) return
  card.plusOneCounters = Math.min(999, (Number.isSafeInteger(card.plusOneCounters)
    ? card.plusOneCounters
    : 0) + counterAmount)
  card.showPlusOneCounters = true
  events.push(counterAddedEvent({
    cardId: card.id,
    seatId: seat.id,
    counterType: '+1/+1',
    amount: counterAmount,
  }, seat.id))
}

export function getDragonstormEntryCounterCount(seats, turnState, card, controllerSeatId) {
  const characteristics = deriveCardCharacteristics(
    card,
    turnState.continuousEffects ?? [],
    seats,
    turnState,
  )
  if (!isCreature(card, characteristics)
    || !hasCreatureSubtype(card, 'Dragon', characteristics)) return 0
  const controller = seats.find((seat) => seat.id === controllerSeatId)
  return (controller?.battlefieldCards ?? []).filter((permanent) =>
    cardHasRule(permanent, 'dragonsEnterWithAdditionalPlusOneCounter', seats, turnState) === true).length
}


export function resolveGatherSpecimensSeat(seats, turnState, intendedSeat, isCreatureEntering) {
  if (!isCreatureEntering || !intendedSeat || !Array.isArray(turnState?.playerEffects)) return intendedSeat
  const effect = turnState.playerEffects.findLast((e) =>
    e?.kind === 'stealOpponentEnteringCreatures'
    && e.seatId !== intendedSeat.id
    && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState.turnNumber ?? 0)))
  if (!effect) return intendedSeat
  return seats.find((s) => s.id === effect.seatId && !s.isEliminated) ?? intendedSeat
}

// P6.3F: Entry coin flip (#14 Molten Sentry) and entry d6 roll (#19 Vedalken Squirrel-Whacker).
export function applyAsEntersCoinOrDice(seats, turnState, controllerSeat, card, events) {
  if (!card || !controllerSeat) return
  if (card.isMorphedFaceDown === true || card.isDisguisedFaceDown === true
    || card.isCloakedFaceDown === true || card.isManifestedFaceDown === true) return
  const def = getCardSpell(card)
  if (def?.permanent?.asEntersCoinFlip === true
    || /As this creature enters, flip a coin\. If the coin comes up heads, this creature enters as a 5\/2 creature with haste/i.test(card.oracle_text ?? '')) {
    const flip = flipCoinForPlayer(seats, controllerSeat.id, turnState)
    const heads = flip.won === true
    events?.push({ type: 'coin-flipped', seatId: controllerSeat.id, won: flip.won, flips: flip.flips })
    if (heads) {
      card.power = '5'
      card.toughness = '2'
      card.keywords = [...new Set([...(card.keywords ?? []), 'Haste'])]
    } else {
      card.power = '2'
      card.toughness = '5'
      card.keywords = [...new Set([...(card.keywords ?? []), 'Defender'])]
    }
  }
  if (def?.permanent?.asEntersRollD6TwiceForPT === true
    || /As this creature enters, roll a six-sided die twice\. Its base power becomes the first result/i.test(card.oracle_text ?? '')) {
    const r1 = Math.floor(Math.random() * 6) + 1
    const r2 = Math.floor(Math.random() * 6) + 1
    card.power = String(r1)
    card.toughness = String(r2)
    events?.push(
      { type: 'dice-rolled', seatId: controllerSeat.id, sourceCardId: card.id, dieSides: 6, results: [r1], result: r1 },
      { type: 'dice-rolled', seatId: controllerSeat.id, sourceCardId: card.id, dieSides: 6, results: [r2], result: r2 },
    )
  }
}


export function moveResolvedCreatureToBattlefield(seats, stackObject, turnState, events = []) {
  const targetControllerSeatId = Number.isSafeInteger(stackObject.enterUnderSeatId)
    ? stackObject.enterUnderSeatId
    : stackObject.controllerSeatId
  let controller = seats.find((seat) => seat.id === targetControllerSeatId && !seat.isEliminated)
  const isCreaturePermanent = stackObject.permanentType === 'creature'
  const matchesPermanentType = isCreaturePermanent
    ? (/\bCreature\b/i.test(stackObject.cardSnapshot?.type_line ?? '')
      || (stackObject.morphCast === true
        && stackObject.cardSnapshot?.keywords?.some((keyword) =>
          typeof keyword === 'string'
          && ['morph', 'megamorph'].includes(keyword.toLocaleLowerCase('en'))))
      || (stackObject.disguiseCast === true
        && stackObject.cardSnapshot?.keywords?.some((keyword) =>
          typeof keyword === 'string'
          && keyword.toLocaleLowerCase('en') === 'disguise')))
    : stackObject.permanentType === 'artifact'
      ? /\bArtifact\b/i.test(stackObject.cardSnapshot?.type_line ?? '')
      : stackObject.permanentType === 'enchantment'
        ? /\bEnchantment\b/i.test(stackObject.cardSnapshot?.type_line ?? '')
        : stackObject.permanentType === 'planeswalker'
          ? /\bPlaneswalker\b/i.test(stackObject.cardSnapshot?.type_line ?? '')
          // RV44: a spell that enters as a copy of a land that is a creature for now.
          : stackObject.permanentType === 'land'
            ? /\bLand\b/i.test(stackObject.cardSnapshot?.type_line ?? '')
          : stackObject.permanentType === 'battle'
            && /\bBattle\b/i.test(stackObject.cardSnapshot?.type_line ?? '')
  if (!controller || !stackObject.cardSnapshot || !matchesPermanentType) {
    return { ok: false, error: 'The permanent spell cannot enter the battlefield.' }
  }
  controller = resolveGatherSpecimensSeat(seats, turnState, controller, isCreaturePermanent)
  controller.battlefieldCards ??= []
  if (controller.battlefieldCards.some((card) => card.id === stackObject.cardSnapshot.id)) {
    return { ok: false, error: 'That permanent is already on the battlefield.' }
  }
  const entryRules = getCardSpell(stackObject.cardSnapshot)
  const selfEntryLost = stackObject.morphCast !== true
    && stackObject.disguiseCast !== true
    && enteringPermanentLostEntryAbilities(seats, turnState, stackObject.cardSnapshot, controller.id)

  const bloodthirst = isCreaturePermanent && !selfEntryLost
    ? bloodthirstCounterAmount(stackObject.cardSnapshot, controller.id, seats, turnState)
    : { ok: true, amount: 0 }
  if (!bloodthirst.ok) return bloodthirst
  for (const keyword of ['Fading', 'Vanishing']) {
    if (stackObject.cardSnapshot.keywords?.some((value) =>
      value.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))
      && getKeywordValue(stackObject.cardSnapshot, keyword) === null
      // SU1: a numberless Vanishing has no entry counters (702.63b).
      && !(keyword === 'Vanishing' && hasNumberlessVanishing(stackObject.cardSnapshot))) {
      return { ok: false, error: `${stackObject.cardSnapshot.name} needs a structured ${keyword} value.` }
    }
  }
  const devouredCardIds = isCreaturePermanent ? stackObject.cardSnapshot.devouredCardIds ?? [] : []
  const devourSpec = isCreaturePermanent ? getDevourSpec(stackObject.cardSnapshot) : null
  const devouredCards = []
  if (!Array.isArray(devouredCardIds) || new Set(devouredCardIds).size !== devouredCardIds.length) {
    return { ok: false, error: 'The Devour selection is invalid.' }
  }
  for (const cardId of devouredCardIds) {
    const found = findBattlefieldCard(seats, cardId)
    if (!found || !isValidDevourSacrifice(seats, turnState, controller.id, found, devourSpec)) {
      return { ok: false, error: 'A selected Devour permanent is no longer available to sacrifice.' }
    }
    devouredCards.push(found.card)
  }
  for (const card of devouredCards) {
    const sacrificed = sacrificePermanentForRules(seats, turnState, card.id)
    if (!sacrificed || !sacrificed.event) {
      return { ok: false, error: 'A selected Devour permanent is no longer available to sacrifice.' }
    }
    events.push(sacrificed.event)
  }
  const position = findAvailableBattlefieldPosition(controller)
  const card = {
    ...structuredClone(stackObject.cardSnapshot),
    ...(stackObject.spellCopy === true ? { id: randomUUID(), isToken: true } : {}),
    ownerSeatId: Number.isSafeInteger(stackObject.cardSnapshot.ownerSeatId)
      ? stackObject.cardSnapshot.ownerSeatId
      : stackObject.ownerSeatId,
    isFlipped: false,
    // FD1: a face-down spell has no text (708.2), and CR 614.12 suppresses self-ETB tapped under Humility / Dress Down.
    rotation: !selfEntryLost && entryRules?.permanent.entersTapped === true && stackObject.morphCast !== true && stackObject.disguiseCast !== true
      || stackObject.cardSnapshot?.entersTapped === true
      || doesOrbOfDreamsApply(seats, stackObject.cardSnapshot.id)
      || isCreaturePermanent && seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) =>
        cardHasRule(permanent, 'creaturesEnterTapped') === true))
      || isCreaturePermanent && /\bLegendary\b/i.test(stackObject.cardSnapshot.type_line ?? '')
        && seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) =>
          getCardSpell(permanent)?.statics.entersLegendaryCreaturesTapped === true))
      ? 90 : 0,
    x: position.x,
    y: position.y,
    enteredTurnNumber: turnState.turnNumber,
    battlefieldTimestamp: (() => {
      const ts = Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1
      turnState.nextEffectTimestamp = ts + 1
      return ts
    })(),
    // L8: the creatures this one devoured, as their type lines ("draw a card for each creature it devoured").
    ...(devouredCards.length ? { devouredTypeLines: devouredCards.map((devoured) => devoured.type_line ?? '') } : {}),
    chargeCounters: !selfEntryLost && entryRules?.permanent.chargeCountersFromX === true
      ? Math.min(999, Math.max(0, stackObject.xValue ?? stackObject.cardSnapshot.spellXValue ?? 0))
      : !selfEntryLost && entryRules?.permanent.chargeCountersFromLifeTotal === true
        ? Math.min(999, Math.max(0, controller.lifeTotal))
        : 0,
    isCaseSolved: false,
    isRenowned: false,
    isMonstrous: false,
  }
  if (Number.isSafeInteger(stackObject.xValue) && stackObject.xValue >= 0) {
    card.resolvedXValue = Math.min(999, stackObject.xValue)
  }
  // P6.3F: As-enters coin flip (Molten Sentry) and d6 roll (Vedalken Squirrel-Whacker).
  if (stackObject.morphCast !== true && stackObject.disguiseCast !== true) {
    applyAsEntersCoinOrDice(seats, turnState, controller, card, events)
  }
  // RV43: "if it's a permanent spell, the copy gains haste" (also one that isn't a creature now).
  if ((isCreaturePermanent || stackObject.spellCopy === true) && stackObject.landManaGrantedHaste) {
    card.keywords = [...new Set([...(card.keywords ?? []), 'Haste'])]
  }
  // A12: a copy of a permanent spell that has "At the beginning of the end step, sacrifice this token" (as Electroduplicate's token).
  if (stackObject.copySacrificeAtEndStep === true) {
    card.sacrificeAtNextEndStepTurnNumber = turnState.turnNumber + (turnState.step === 'endStep' ? 1 : 0)
    card.sacrificeAtNextEndStepAsAbility = true
  }
  // P6.5A (The Tarrasque): remember that this permanent was cast (not a copy).
  if (stackObject.kind === 'spell' && stackObject.spellCopy !== true && cardHasRule(card, 'sourceWasCastHasteWard10')) {
    card.wasCast = true
  }
  // P6.5A (Mizzix, Replica Rider): permanent spell copy gains haste & end-step sacrifice trigger.
  if (stackObject.p65aGrantedPermanentHaste === true) {
    card.keywords = [...new Set([...(card.keywords ?? []), 'Haste'])]
  }
  if (Number.isSafeInteger(stackObject.p65aGrantedEndStepSacrificeSeatId)) {
    card.sacrificeAtNextEndStepTurnNumber = turnState.turnNumber + (turnState.step === 'endStep' ? 1 : 0)
    card.sacrificeAtNextEndStepAsAbility = true
  }
  // P6.5A (Rivaz of the Claw): Dragon cast from graveyard keeps "When this creature dies, exile it."
  if (stackObject.p65aGrantedDiesExile === true) {
    card.copiedTriggeredAbilities ??= []
    card.copiedTriggeredAbilities.push({
      eventType: 'creature-died',
      filterCardId: 'sourceCard',
      label: 'When this creature dies, exile it.',
      instructions: [{
        type: 'effectProgram',
        sourceCardId: 'sourceCard',
        label: 'Exile this card from your graveyard.',
        program: [{ op: 'exileGraveyardCard', card: { slot: 'sourceCardId' } }],
      }],
    })
  }
  if (isCreaturePermanent && stackObject.landManaGrantedHasteUntilEndOfTurn) {
    card.landManaGrantedHasteUntilEndOfTurn = true
  }
  if (stackObject.permanentType === 'planeswalker'
    && ((typeof card.loyalty === 'string' && /^\d+$/.test(card.loyalty))
      || (Number.isSafeInteger(card.loyalty) && card.loyalty >= 0))) {
    const printedLoyalty = Number(card.printedLoyalty ?? card.loyalty)
    card.printedLoyalty ??= String(printedLoyalty)
    const compleatedReduction = stackObject.cardSnapshot.keywords?.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'compleated')
      ? 2 * (stackObject.compleatedLifeSymbolsPaid ?? 0)
      : 0
    const startingLoyalty = Math.max(0, printedLoyalty - compleatedReduction)
    const placedLoyalty = startingLoyalty > 0
      ? replacedCounterAmount(seats, turnState, controller, card, 'loyalty', startingLoyalty).amount
      : 0
    card.loyalty = String(placedLoyalty)
    card.numberCounter = placedLoyalty
    card.showNumberCounter = true
    if (placedLoyalty > 0) {
      events.push(counterAddedEvent({
        cardId: card.id,
        seatId: controller.id,
        counterType: 'loyalty',
        amount: placedLoyalty,
      }, controller.id))
    }
  }
  const printedDefense = card.defense ?? card.card_faces?.[0]?.defense
  if (stackObject.permanentType === 'battle' && /^\d+$/.test(String(printedDefense ?? ''))) {
    const baseDefense = Number(printedDefense)
    const placedDefense = baseDefense > 0
      ? replacedCounterAmount(seats, turnState, controller, card, 'defense', baseDefense).amount
      : 0
    card.defenseCounters = placedDefense
    if (placedDefense > 0) {
      events.push(counterAddedEvent({
        cardId: card.id,
        seatId: controller.id,
        counterType: 'defense',
        amount: placedDefense,
      }, controller.id))
    }
  }
  if (stackObject.morphCast === true) {
    card.isFlipped = true
    card.isMorphedFaceDown = true
  }
  if (stackObject.disguiseCast === true) {
    card.isFlipped = true
    card.isDisguisedFaceDown = true
  }
  delete card.morphCast
  delete card.disguiseCast
  const riotCounterRequested = stackObject.cardSnapshot?.riotChoice === 'counter'
  if (stackObject.cardSnapshot?.riotChoice === 'haste') card.riotHasteUntilTurnEnd = true
  delete card.riotChoice
  if (stackObject.blitzPaid) {
    card.blitzDeathDraw = true
    card.blitzHasteUntilTurnEnd = true
    card.blitzSacrificeTurnNumber = turnState.turnNumber
      + (turnState.step === 'endStep' ? 1 : 0)
  }
  if (stackObject.dashPaid) {
    card.dashHasteUntilTurnEnd = true
    card.dashReturnTurnNumber = turnState.turnNumber
      + (turnState.step === 'endStep' ? 1 : 0)
  }
  // ED6: Sneak (702.190b): enters tapped and attacking what the returned creature
  // was attacking, if combat is still on and that player is still in the game.
  if (isCreaturePermanent && stackObject.sneakAttack && ['declareBlockers', 'firstStrikeDamage', 'combatDamage'].includes(turnState.step)
    && seats.some((seat) => seat.id === stackObject.sneakAttack.defenderSeatId && !seat.isEliminated)) {
    card.rotation = 90
    const defenderCardId = stackObject.sneakAttack.defenderCardId
    turnState.attackers ??= []
    turnState.attackers.push({ cardId: card.id, defenderSeatId: stackObject.sneakAttack.defenderSeatId,
      ...(defenderCardId && seats.some((seat) => seat.battlefieldCards?.some((permanent) => permanent.id === defenderCardId))
        ? { defenderCardId } : {}) })
  }
  delete card.blitzPaid
  delete card.dashPaid
  delete card.amplifyChoiceMade
  if (card.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'echo')
    || Boolean(getCardSpellDefinition(card)?.echoProgram)) {
    card.echoDue = true
  }
  const keywordCounterError = initializeKeywordCounters(card)
  if (keywordCounterError) return { ok: false, error: keywordCounterError }
  if (stackObject.impendingPaid === true) {
    card.timeCounters = stackObject.impendingAmount
    card.impendingUntilCounterless = true
    delete card.impendingPaid
    delete card.impendingAmount
  }
  const entryCounterAmount = isCreaturePermanent && Number.isSafeInteger(stackObject.entryPlusOneCounters)
    ? Math.min(999, Math.max(0, stackObject.entryPlusOneCounters)
      + (entryRules?.permanent.amplify ?? keywordEntryAmount(stackObject.cardSnapshot, 'Amplify'))
        * (stackObject.cardSnapshot.amplifyCardIds?.length ?? 0))
    : 0
  const dragonstormEntryCounters = getDragonstormEntryCounterCount(
    seats,
    turnState,
    card,
    controller.id,
  )
  const coinOfMasteryEntryCounters = isCreaturePermanent
    && Number.isSafeInteger(stackObject.cardSnapshot.artifactManaSpent)
    ? Math.max(0, stackObject.cardSnapshot.artifactManaSpent)
      * (controller.battlefieldCards ?? []).filter((permanent) =>
        cardHasRule(permanent, 'creaturesEnterWithCountersPerArtifactManaSpent', seats, turnState) === true).length
    : 0
  const enteringDerived = deriveEnteringCardCharacteristics(seats, turnState, card, controller.id)
  const rawJadeOrbCount = Number.isSafeInteger(stackObject.cardSnapshot.jadeOrbDragonManaCount)
    ? stackObject.cardSnapshot.jadeOrbDragonManaCount
    : (stackObject.cardSnapshot.jadeOrbDragonManaSpent === true ? 1 : 0)
  const jadeOrbDragonEntryCounter = isCreaturePermanent
    && rawJadeOrbCount > 0
    && hasCreatureSubtype(card, 'Dragon', enteringDerived)
    ? rawJadeOrbCount
    : 0
  const chorusEntryCounters = Number.isSafeInteger(stackObject.chorusAdditionalCounters) && stackObject.chorusAdditionalCounters > 0
    ? stackObject.chorusAdditionalCounters
    : 0
  const entryPlusOneCounterTotal = entryCounterAmount + dragonstormEntryCounters
    + coinOfMasteryEntryCounters + jadeOrbDragonEntryCounter + chorusEntryCounters
  const totalEntryCounterAmount = Math.min(999,
    entryPlusOneCounterTotal + (entryPlusOneCounterTotal > 0
      ? getAdditionalPlusOneCounters(controller, card, entryPlusOneCounterTotal, seats, turnState) : 0))
  if (riotCounterRequested && totalEntryCounterAmount <= 0) {
    card.riotHasteUntilTurnEnd = true
  }
  if (totalEntryCounterAmount > 0) {
    card.plusOneCounters = totalEntryCounterAmount
    card.showPlusOneCounters = true
    events.push(counterAddedEvent({
      cardId: card.id,
      seatId: controller.id,
      counterType: '+1/+1',
      amount: totalEntryCounterAmount,
    }, controller.id))
  }
  if (jadeOrbDragonEntryCounter > 0) {
    turnState.continuousEffects ??= []
    turnState.continuousEffects.push({
      id: `jade-orb:${card.id}:${turnState.turnNumber}`,
      targetCardId: card.id,
      layer: 'ability',
      duration: 'untilControllerNextTurn',
      expiresForSeatId: controller.id,
      grantedAtTurnNumber: turnState.turnNumber,
      operation: { type: 'addKeyword', keyword: 'Hexproof' },
    })
  }
  if (!isCreaturePermanent && Number.isSafeInteger(stackObject.sunburstColors)
    && stackObject.sunburstColors > 0) {
    card.chargeCounters = Math.min(999, stackObject.sunburstColors)
    events.push(counterAddedEvent({
      cardId: card.id,
      seatId: controller.id,
      counterType: 'Charge',
      amount: card.chargeCounters,
    }, controller.id))
  }
  const shapeshifterTopCreature = !selfEntryLost
    && cardHasRule(card, 'copiesTopGraveyardCreatureText')
    ? getTopGraveyardCreatureForShapeshifter(card, seats, controller.id)
    : null
  const shapeshifterEntryCounters = shapeshifterTopCreature
    ? (getCardSpell(shapeshifterTopCreature)?.permanent.entryCounters ?? [])
    : []
  const entryCounters = selfEntryLost ? [] : [
    ...(Array.isArray(entryRules?.permanent.entryCounters) ? entryRules.permanent.entryCounters : []),
    ...shapeshifterEntryCounters,
    ...(entryRules?.permanent.entryCounterFromChosenTypeCreatureCount
      && typeof card.chosenCreatureType === 'string'
      ? [{
        counterType: entryRules.permanent.entryCounterFromChosenTypeCreatureCount.counterType,
        amount: (controller.battlefieldCards ?? []).filter((permanent) => {
          const characteristics = deriveCardCharacteristics(
            permanent,
            turnState.continuousEffects ?? [],
            seats,
            turnState,
          )
          return isCreature(permanent, characteristics)
            && hasCreatureSubtype(permanent, card.chosenCreatureType, characteristics)
        }).length,
      }]
      : []),
    ...(entryRules?.permanent.entryCounterFromGreatestCreatureCount
      ? [{ counterType: entryRules.permanent.entryCounterFromGreatestCreatureCount.counterType,
        amount: Math.max(0, ...seats.map((seat) => (seat.battlefieldCards ?? []).filter((permanent) =>
          isCreature(permanent, deriveCardCharacteristics(
            permanent, turnState.continuousEffects ?? [], seats, turnState,
          ))).length)) }]
      : []),
    ...(entryRules?.permanent.entryCounterFromX && Number.isSafeInteger(stackObject.cardSnapshot.spellXValue)
      ? [{
        counterType: entryRules.permanent.entryCounterFromX.counterType,
        amount: stackObject.cardSnapshot.spellXValue,
      }]
      : []),
    ...(entryRules?.permanent.entryCounterPerMultikicker
      && Number.isSafeInteger(stackObject.cardSnapshot.multikickerCount)
      ? [{
        counterType: entryRules.permanent.entryCounterPerMultikicker.counterType,
        amount: stackObject.cardSnapshot.multikickerCount,
      }]
      : []),
  ]
  // FD1: a face-down spell has no text (708.2): its printed entry counters don't apply.
  if (stackObject.morphCast === true || stackObject.disguiseCast === true) entryCounters.length = 0
  // EW1: the counters chosen as it enters.
  if (typeof card.entryCounterKinds === 'string') {
    entryCounters.push(...card.entryCounterKinds.split(',').map((counterType) => ({ counterType, amount: 1 })))
    delete card.entryCounterKinds
  }
  if (Array.isArray(card.entryCounterEntries)) {
    entryCounters.push(...card.entryCounterEntries)
    delete card.entryCounterEntries
  }
  rememberManaSpent(card, stackObject)
  // A14: the permanent spell's cast-time check ("controlled a Dragon as you cast this spell"), for its enter trigger.
  // Stamped with its battlefield exits: a later object (400.7) doesn't have it.
  if (stackObject.cardSnapshot?.castCheckMet === true && stackObject.spellCopy !== true) card.castCheckMet = card.battlefieldExits ?? 0
  else delete card.castCheckMet
  if (Array.isArray(stackObject.convokeTappedCardIds) && stackObject.convokeTappedCardIds.length > 0) {
    card.castConvokeCount = stackObject.convokeTappedCardIds.length
  } else delete card.castConvokeCount
  // KA6: "If this was kicked, it enters with ..." (an entry with ifCostPaid).
  const paidOptionalCosts = stackObject.paidOptionalCosts ?? stackObject.cardSnapshot?.paidOptionalCosts ?? []
  for (const listed of entryCounters) {
    // KW5: a counted entry counter's number, as it enters.
    const entryCounter = listed.count === undefined ? listed : { counterType: listed.counterType,
      ...(listed.ifCostPaid === undefined ? {} : { ifCostPaid: listed.ifCostPaid }),
      amount: Math.min(999, evaluateSourceQuantity(listed.count, seats, turnState, controller.id, card.id, card)) }
    if (!Number.isSafeInteger(entryCounter.amount) || entryCounter.amount <= 0) continue
    // A14: `orCastCheck`: "if you revealed a Dragon card or controlled a Dragon as you cast this spell".
    if (entryCounter.ifCostPaid !== undefined && !paidOptionalCosts.includes(entryCounter.ifCostPaid)
      && !(listed.orCastCheck === true && stackObject.spellCopy !== true && stackObject.cardSnapshot?.castCheckMet === true)) continue
    // KC3: raid, "if you attacked this turn" (its controller as it enters).
    // EW1 / B13: "if you cast it from your hand", "if you didn't cast it from your hand", "escapes with".
    const castFromYourHand = stackObject.castFromZone === 'hand'
      && stackObject.spellCopy !== true
      && (!Number.isSafeInteger(stackObject.castOriginSeatId) || stackObject.castOriginSeatId === stackObject.controllerSeatId)
    if (entryCounter.ifCastFrom === 'hand' && !castFromYourHand
      || entryCounter.ifCastFrom === 'notHand' && castFromYourHand
      || entryCounter.ifCastFrom === 'escape' && stackObject.sourceZone !== 'escape'
      // B24: "It escapes with N counters instead" (the other counters only when it didn't escape).
      || entryCounter.ifCastFrom === 'notEscape' && stackObject.sourceZone === 'escape'
      // B24: "if it wasn't cast or no mana was spent to cast it".
      || entryCounter.ifCastFrom === 'noManaSpent' && stackObject.spellCopy !== true && manaSpentAmount(stackObject.castManaSpent ?? null, 'total') > 0) continue
    if (entryCounter.ifAttackedThisTurn === true && !controllerAttackedThisTurn(turnState, controller.id)) continue
    // V9A: "unless you've cast another <color> spell this turn": this spell itself doesn't count.
    if (entryCounter.unlessCastOtherSpellColor !== undefined && (turnState.spellsCastThisTurn ?? []).some((spell) => spell.seatId === controller.id
      && spell.cardId !== card.id && (spell.colors ?? []).includes(entryCounter.unlessCastOtherSpellColor))) continue
    // MY6: counter-placement replacements apply to the counters it enters
    // with (122.6), in timestamp order.
    const amount = adjustPermanentCounter(card, entryCounter.counterType,
      replacedCounterAmount(seats, turnState, controller, card, entryCounter.counterType, entryCounter.amount).amount)
    if (amount > 0) {
      events.push(counterAddedEvent({
        cardId: card.id,
        seatId: controller.id,
        counterType: entryCounter.counterType,
        amount,
      }, controller.id))
    }
  }
  applyEntryBloodthirst(card, bloodthirst.amount, controller, events, seats, turnState)
  delete card.amplifyCardIds
  if (entryRules?.permanent.aura === true) {
    const auraTarget = stackObject.targets?.find((target) => typeof target.cardId === 'string')
    if (auraTarget) {
      if (entryRules.permanent.enchantGraveyardCard) {
        card.attachedToGraveyardCardId = auraTarget.cardId
      } else {
        card.attachedToCardId = auraTarget.cardId
      }
      events.push({ type: 'permanent-became-attached', cardId: card.id, sourceCardId: card.id, targetCardId: auraTarget.cardId })
    }
    // AP1: an Aura spell that targets a player enchants that player.
    const playerTarget = entryRules.target?.kind === 'player'
      ? stackObject.targets?.find((target) => Number.isSafeInteger(target.seatId)) : undefined
    if (playerTarget) attachAuraToPlayer(card, playerTarget.seatId)
  }
  if (stackObject.cardSnapshot.bestowPaid === true && card.attachedToCardId) card.isBestowed = true
  if (stackObject.cardSnapshot.megamorphCast === true) card.isMegamorphFaceDown = true
  delete card.bestowPaid
  delete card.megamorphCast
  if (stackObject.warpPaid === true) card.warpExileTurnNumber = turnState.turnNumber
  else delete card.warpExileTurnNumber
  // A12: "if that creature was cast for its warp cost": this object (its exit count, 400.7) was a spell cast for its warp cost.
  if (stackObject.warpPaid === true) card.castForWarpExits = card.battlefieldExits ?? 0
  else delete card.castForWarpExits
  if (stackObject.cardSnapshot.mutatePaid === true) {
    const target = findBattlefieldCard(seats, stackObject.cardSnapshot.mutateTargetCardId)
    const targetCharacteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (target && target.seat.id === controller.id && isCreature(target.card, targetCharacteristics)
      && !/\bHuman\b/i.test(targetCharacteristics.typeLine)) {
      const component = structuredClone(card)
      delete component.mutatePaid
      delete component.mutateTop
      delete component.mutateTargetCardId
      const components = Array.isArray(target.card.mutateStack)
        ? target.card.mutateStack
        : [structuredClone(target.card)]
      components.push(component)
      target.card.mutateStack = components
      // MU1: the merged permanent has the abilities of every component (702.140e).
      target.card.keywords = [...new Set(components.flatMap((entry) => entry.keywords ?? []))]
      for (const key of ['keywordValues', 'keywordCosts']) {
        const merged = Object.assign({}, ...components.map((entry) => entry[key] ?? {}))
        if (Object.keys(merged).length) target.card[key] = merged
      }
      target.card.mutatedCount = (target.card.mutatedCount ?? 0) + 1
      if (stackObject.cardSnapshot.mutateTop === true) {
        for (const key of ['name', 'type_line', 'oracle_text', 'power', 'toughness', 'colors', 'mana_cost', 'cmc', 'imageUrl', 'backImageUrl', 'card_faces']) {
          if (component[key] !== undefined) target.card[key] = structuredClone(component[key])
        }
      }
      delete target.card.mutatePaid
      delete target.card.mutateTop
      delete target.card.mutateTargetCardId
      return { ok: true, seat: target.seat, card: target.card, mutated: true }
    }
  }
  delete card.powerUpUsed
  controller.battlefieldCards.push(card)
  // "Permanents enter untapped" (B9) / "Creatures your opponents control enter tapped" (ET1).
  if (entersUntappedByStatic(seats, turnState, card)) {
    card.rotation = 0
  } else if (card.rotation !== 90 && (entersTappedByStatic(seats, turnState, card)
    || entersTappedByPlayerEffect(seats, turnState, card) || stackObject.entersTapped === true)) {
    card.rotation = 90
  }
  // EW1 / B13: "<creatures> enter with an additional +1/+1 counter on them" & turn-scoped / remove-all entry counters.
  if (stackObject.kind === 'spell') {
    events.push(...applyStaticEntryCounters(seats, turnState, controller, card, undefined, stackObject))
    events.push(...applyTurnEntryCounterGrants(seats, turnState, controller, card, stackObject))
    if (!selfEntryLost && entryRules?.permanent.entryRemoveAllCounters?.counterType) {
      events.push(...applyRemoveAllBattlefieldCountersOnEntry(seats, turnState, controller, card,
        entryRules.permanent.entryRemoveAllCounters.counterType))
    }
  }
  // RV44: token doublers and "plus a Food token" apply to the Germ or Rebel too (614.1a); the Equipment is attached to one of them.
  const attachedTokenCount = entryRules?.permanent.livingWeapon || entryRules?.permanent.forMirrodin
    ? replaceTokenCreation(seats, turnState, stackObject, { seatId: controller.id, amount: 1,
      typeLine: entryRules.permanent.livingWeapon ? 'Token Creature — Germ' : 'Token Creature — Rebel' }, events) : 0
  if (attachedTokenCount > 1) {
    const [name, size, color] = entryRules.permanent.livingWeapon ? ['Germ', 0, 'B'] : ['Rebel', 2, 'R']
    createTokensForRules(seats, turnState, stackObject, { tokenName: name, count: attachedTokenCount - 1, targetSeatId: controller.id,
      skipTokenReplacements: true, tokenDefinition: { name, typeLine: `Token Creature — ${name}`, power: size, toughness: size, colors: [color], keywords: [] } },
    events, () => ({ baseCount: attachedTokenCount - 1, count: attachedTokenCount - 1 }))
  }
  if (attachedTokenCount > 0) {
    const tokenPosition = findAvailableBattlefieldPosition(controller)
    const token = entryRules.permanent.livingWeapon
      ? {
        id: randomUUID(),
        ownerSeatId: controller.id,
        name: 'Germ',
        type_line: 'Token Creature — Germ',
        scryfall_uri: 'https://scryfall.com/search?q=t%3Agerm+t%3Atoken',
        imageUrl: '/card-back.webp',
        power: '0',
        toughness: '0',
        colors: ['B'],
        keywords: [],
        isToken: true,
        rotation: 0,
        x: tokenPosition.x,
        y: tokenPosition.y,
        enteredTurnNumber: turnState.turnNumber,
        battlefieldTimestamp: (() => {
          const ts = Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1
          turnState.nextEffectTimestamp = ts + 1
          return ts
        })(),
      }
      : {
        id: randomUUID(),
        ownerSeatId: controller.id,
        name: 'Rebel',
        type_line: 'Token Creature — Rebel',
        scryfall_uri: 'https://scryfall.com/search?q=t%3Arebel+t%3Atoken',
        imageUrl: '/card-back.webp',
        power: '2',
        toughness: '2',
        colors: ['R'],
        keywords: [],
        isToken: true,
        rotation: 0,
        x: tokenPosition.x,
        y: tokenPosition.y,
        enteredTurnNumber: turnState.turnNumber,
        battlefieldTimestamp: (() => {
          const ts = Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1
          turnState.nextEffectTimestamp = ts + 1
          return ts
        })(),
      }
    if (entryRules.permanent.livingWeapon) {
      card.attachedPowerBonus = entryRules.permanent.livingWeapon.powerBonus
      card.attachedToughnessBonus = entryRules.permanent.livingWeapon.toughnessBonus
    }
    attachEquipmentToTarget(seats, card, token, events, turnState, stackObject, undefined)
    controller.battlefieldCards.push(token)
    events.push(
      {
        type: 'permanent-entered',
        cardId: token.id,
        seatId: controller.id,
        cardName: token.name,
        scryfallUri: token.scryfall_uri,
      },
      { type: 'token-created', seatId: controller.id, cardId: token.id, cardName: token.name },
    )
  }
  return { ok: true, seat: controller, card }
}
