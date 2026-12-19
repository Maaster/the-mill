import { randomInt } from '../engine/random.mjs'
import { withManaAbility } from '../engine/mana-ability-helpers.mjs'
import { normalizeActivated } from '../engine/card-definition.mjs'
import { activatedAbility } from '../engine/ability-builders.mjs'
import { isCostPaymentProhibited } from '../engine/domains/casting-and-spells.mjs'
import { emblemAsCardSnapshot, findSeatEmblem, getLoyaltyCostDelta, isGraveyardAbilitiesRemoved, isP63dAbilityActivationProhibited } from '../engine/domains/ability-grants-and-emblems.mjs'
import { getEnchantedPermanentControllerSeatId, getWitheringWispsMaxActivations, getWitheringWispsUsedCount } from '../engine/domains/trigger-and-counter-statics.mjs'
import { hasEnchantedTapAbilityLock, isSenTripletsLockedPlayer } from '../engine/domains/choices-and-players.mjs'
import { hasCantActivateGraveyardAbilities, isAbeyanceLocked } from '../engine/domains/zone-statics-and-locks.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, getLandRulesDefinition, hasCreatureSubtype, isCreature, isNonManaAbilityProhibitedByChosenLandName, getStaticAbilityActivationRestriction, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { cardHasRule, getCardRuleDefinition, getCardSpell, getCardActivatedAbilities, getCardActivatedAbilityDefinition, getCardLandRulesDefinition } from '../card-rules.mjs'
import { getCounterAmount, getCounterProperty } from '../rules-state/rules-counters.mjs'
import { activationRestrictionFailure } from '../engine/activation-restrictions.mjs'
import { canActivateLoyaltyAtInstantSpeed, maxLoyaltyActivationsPerTurn } from '../engine/domains/planeswalkers-and-loyalty.mjs'
import { hasPlayerEffect } from '../rules-state/player-effects.mjs'

export function matchesLandGraveyardFilter(card, filter) {
  if (!card || card.isToken === true) return false
  const typeLine = card.type_line ?? ''
  const [typeLineTypes, subtypeLine = ''] = typeLine.split(/\s+[—-]\s+/, 2)
  const types = new Set(typeLineTypes.trim().split(/\s+/).map((type) =>
    type.toLocaleLowerCase('en')))
  const subtypes = new Set(subtypeLine.trim().split(/\s+/).map((subtype) =>
    subtype.toLocaleLowerCase('en')))
  if (filter === 'any') return true
  if (filter === 'nonland') return !types.has('land')
  if (filter === 'sorcery') return types.has('sorcery')
  if (filter === 'instantOrSorcery') return types.has('instant') || types.has('sorcery')
  if (filter === 'artifact') return types.has('artifact')
  if (filter === 'artifactCreature') return types.has('artifact') && types.has('creature')
  if (filter === 'noncreatureArtifact') return types.has('artifact') && !types.has('creature')
  if (filter === 'creature') return types.has('creature')
  if (filter === 'legendaryCreature') return types.has('creature') && /\bLegendary\b/i.test(typeLineTypes)
  if (filter === 'creatureOrArtifact') return types.has('creature') || types.has('artifact')
  if (filter === 'enchantment') return types.has('enchantment')
  if (filter === 'land') return types.has('land')
  if (filter === 'permanent') {
    return ['artifact', 'battle', 'creature', 'enchantment', 'land', 'planeswalker']
      .some((type) => types.has(type))
  }
  if (filter === 'nonlandPermanent') {
    return !types.has('land')
      && ['artifact', 'battle', 'creature', 'enchantment', 'planeswalker']
        .some((type) => types.has(type))
  }
  if (filter === 'dragonOrUgin') {
    return types.has('creature') && subtypes.has('dragon')
      || types.has('planeswalker') && subtypes.has('ugin')
  }
  if (filter === 'myr') return subtypes.has('myr')
  if (filter === 'historic') {
    return types.has('artifact') || types.has('saga')
      || /\bLegendary\b/i.test(typeLineTypes)
  }
  if (filter === 'adventure') {
    return /Adventure/i.test(card.oracle_text ?? '')
      || card.card_faces?.some((face) => /Adventure/i.test(face.type_line ?? ''))
  }
  if (filter === 'batLizardRatSquirrel') {
    return ['bat', 'lizard', 'rat', 'squirrel'].some((subtype) => subtypes.has(subtype))
  }
  if (filter === 'zombie') return subtypes.has('zombie')
  return false
}

function findAbilityActivationSource(seats, seat, cardId, abilityIndex, turnState) {
  let card = seat.battlefieldCards.find((item) => item.id === cardId
    && (!item.isFlipped || getCardActivatedAbilities(item, seats, turnState).length > 0))
  let sourceZone = 'battlefield'
  if (!card) {
    card = seat.graveyardCards?.find((item) => item.id === cardId && item.isToken !== true)
    if (card) {
      if (isGraveyardAbilitiesRemoved(seats, turnState, { cardHasRule, hasLostAllAbilities })
        || hasCantActivateGraveyardAbilities(seats, turnState, { cardHasRule, hasLostAllAbilities })) {
        return null
      }
      sourceZone = 'graveyard'
    } else {
      card = seat.exileCards?.find((item) => item.id === cardId && item.isToken !== true)
      if (card) {
        sourceZone = 'exile'
      } else {
        card = seat.handCards?.find((item) => item.id === cardId && item.isToken !== true)
        if (card) {
          sourceZone = 'hand'
        } else {
          // P6.3E: Derevi — activated ability from the command zone.
          const cmd = [seat.commanderCard, seat.partnerCommanderCard, ...(seat.commandZoneCards ?? [])]
            .find((item) => item && item.id === cardId && item.isToken !== true)
          if (cmd) {
            card = cmd
            sourceZone = 'command'
          }
        }
      }
    }
  }
  if (!card) {
    // P6.3D: Command-zone emblem with activated abilities (Karn, Living Legacy; Ob Nixilis of the Black Oath).
    const foundEmblem = findSeatEmblem(seats, seat.id, cardId)
    if (foundEmblem && Array.isArray(foundEmblem.emblem.activatedAbilities) && foundEmblem.emblem.activatedAbilities.length > 0) {
      return { card: emblemAsCardSnapshot(foundEmblem.emblem, seat.id), sourceZone: 'command', emblem: foundEmblem.emblem }
    }
    // P6.3D: Stack-source activated ability any player may activate while spell is on stack (Lightning Storm).
    const stackSpell = (turnState?.stack ?? []).find((item) => item.kind === 'spell'
      && (item.id === cardId || item.sourceCardId === cardId || item.cardSnapshot?.id === cardId)
      && (getCardSpell(item.cardSnapshot)?.stackActivatedAbility ?? getCardRuleDefinition(item.cardSnapshot)?.stackActivatedAbility))
    if (stackSpell) {
      return { card: stackSpell.cardSnapshot, sourceZone: 'stack', stackSpell }
    }
    const sharedSource = findBattlefieldCard(seats, cardId)?.card
    const sharedAbility = sharedSource ? getCardActivatedAbilities(sharedSource, seats, turnState)[abilityIndex] : null
    if (sharedAbility?.restrictions.anyPlayer === true || sharedAbility?.restrictions.opponentsOnly === true
      || (sharedAbility?.restrictions.onlyEnchantedCreatureController === true
        && getEnchantedPermanentControllerSeatId(seats, sharedSource) === seat.id)) {
      card = sharedSource
      sourceZone = 'battlefield'
    }
  }
  return card ? { card, sourceZone } : null
}

function validateActivationEligibility(seats, turnState, actorSeatId, card, ability) {
  // P6.5D (Sen Triplets): locked opponent can't activate abilities this turn.
  if (isSenTripletsLockedPlayer(actorSeatId, turnState)) {
    return { error: "Sen Triplets prevents you from activating abilities this turn." }
  }
  // P6.5D (Serra Bestiary): enchanted creature's activated abilities with {T} in their cost can't be activated.
  if (ability?.cost?.tap === true && hasEnchantedTapAbilityLock(card, seats, turnState, cardHasRule, hasLostAllAbilities)) {
    return { error: "This creature's activated abilities with {T} in their costs can't be activated." }
  }
  if (Number.isSafeInteger(card.activatedAbilitiesDisabledTurnNumber)
    && card.activatedAbilitiesDisabledTurnNumber === turnState.turnNumber) {
    return { error: 'That permanent cannot activate abilities this turn.' }
  }
  if ((card.abilitiesSuppressedWhileSourceTappedCardIds ?? []).some((sourceCardId) =>
    findBattlefieldCard(seats, sourceCardId)?.card.rotation === 90)) {
    return { error: 'That permanent has no abilities while its suppressor remains tapped.' }
  }
  const isStaticGranted = typeof ability?.grantedByStaticCardId === 'string'
  if (!isStaticGranted && findBattlefieldCard(seats, card.id) && hasLostAllAbilities(card, seats, turnState)) {
    return { error: 'That permanent has lost all its abilities.' }
  }
  const untilNextTurn = card.activatedAbilitiesDisabledUntilNextTurn
  if (untilNextTurn && turnState.turnNumber > untilNextTurn.turnNumber
    && turnState.activeSeatId === untilNextTurn.controllerSeatId) {
    // The expired restriction is ignored here and cleared only after activation succeeds.
  } else if (untilNextTurn) {
    return { error: 'That permanent cannot activate abilities until its controller’s next turn.' }
  }
  const minimumSourceCounterCount = ability?.restrictions.minimumSourceCounters
  if (minimumSourceCounterCount
    && getCounterAmount(card, minimumSourceCounterCount.counterType)
      < minimumSourceCounterCount.amount) {
    return {
      error: `That ability requires at least ${minimumSourceCounterCount.amount} ${minimumSourceCounterCount.counterType} counters.`,
    }
  }
  if (ability?.restrictions.noSpellCastThisTurn === true
    && (turnState.spellCastCountsBySeatThisTurn?.[actorSeatId] ?? 0) > 0) {
    return { error: 'You cannot activate this ability after casting a spell this turn.' }
  }
  if (ability?.restrictions.onlyEnchantedCreatureController === true) {
    const enchantedCtrl = getEnchantedPermanentControllerSeatId(seats, card)
    if (enchantedCtrl !== actorSeatId) {
      return { error: 'Only the controller of the enchanted creature may activate this ability.' }
    }
  }
  if (ability?.restrictions.witheringWispsSnowSwampLimit === true) {
    const limit = getWitheringWispsMaxActivations(seats, turnState, actorSeatId, {
      deriveCharacteristics: deriveCardCharacteristics,
    })
    if (getWitheringWispsUsedCount(turnState, card) >= limit) {
      return { error: 'Activate no more times each turn than the number of snow Swamps you control.' }
    }
  }
  const namedAbilityLock = seats.some((owner) => (owner.battlefieldCards ?? []).some((permanent) => {
    return cardHasRule(permanent, 'prohibitsActivatedAbilitiesOfChosenName', seats, turnState)
      && permanent.chosenCardName?.toLocaleLowerCase('en') === card.name?.toLocaleLowerCase('en')
      && ability?.mana.ability !== true
  }))
  if (namedAbilityLock) {
    return { error: 'A named-card restriction prevents activating this ability.' }
  }
  const isManaAbility = ability?.mana.ability === true
    || ability?.effect?.length > 0
      && ability.effect.every((instruction) => instruction.mana !== undefined)
  const staticActivationRestriction = getStaticAbilityActivationRestriction(
    seats, card, isManaAbility, turnState, actorSeatId, { skipAbilityLoss: isStaticGranted, isLoyaltyAbility: ability?.cost?.loyalty !== undefined },
  )
  if (staticActivationRestriction) return { error: staticActivationRestriction }
  const p63dProhibition = isP63dAbilityActivationProhibited(card, { ...ability, manaAbility: isManaAbility }, actorSeatId, seats, turnState, {
    cardHasRule,
    hasLostAllAbilities,
    deriveCharacteristics: deriveCardCharacteristics,
  })
  if (p63dProhibition) return { error: p63dProhibition }
  const activationTargetSubtype = ability?.target.subtype === 'sourceChosenCreatureType'
    ? card.chosenCreatureType : ability?.target.subtype
  const combatSteps = new Set(['beginningOfCombat', 'declareAttackers', 'declareBlockers',
    'firstStrikeDamage', 'combatDamage', 'endOfCombat'])
  if (ability?.restrictions.combatOnly === true && !combatSteps.has(turnState.step)) {
    return { error: 'That ability can only be activated during combat.' }
  }
  if (ability?.restrictions.defendingPlayerControlsSnowLand === true) {
    const defendingSeatIds = new Set((turnState.attackers ?? [])
      .map((attacker) => attacker.defenderSeatId).filter(Number.isSafeInteger))
    const defendingPlayerControlsSnowLand = seats.some((defender) =>
      defendingSeatIds.has(defender.id) && (defender.battlefieldCards ?? [])
        .some((permanent) => /\bLand\b/i.test(permanent.type_line ?? '')
          && /\bSnow\b/i.test(permanent.type_line ?? '')))
    if (!combatSteps.has(turnState.step) || !defendingPlayerControlsSnowLand) {
      return {
        error: 'That ability requires combat while a defending player controls a snow land.',
      }
    }
  }
  if (ability?.restrictions.beforeBlockers === true
    && !['untap', 'upkeep', 'draw', 'precombatMain', 'beginningOfCombat', 'declareAttackers']
      .includes(turnState.step)) {
    return { error: 'That ability can only be activated before blockers are declared.' }
  }
  return { isManaAbility, activationTargetSubtype }
}

export function resolveActivationSetup(seats, turnState, request) {
  const { actorSeatId, cardId, abilityIndex, modeChoiceId } = request
  if (!turnState.rulesEnabled || turnState.gameOver) {
    return { ok: false, error: 'Land abilities are unavailable while the rules engine is disabled.' }
  }
  if (seats.some((item) => item.pendingDiscover)) {
    return { ok: false, error: 'Resolve the pending Discover choice before taking another action.' }
  }
  if (turnState.prioritySeatId !== actorSeatId) {
    return { ok: false, error: 'Only the player with priority can activate a land ability.' }
  }
  const seat = seats.find((item) => item.id === actorSeatId && item.resumeToken && !item.isEliminated)
  if (!seat) return { ok: false, error: 'Only a player still in the game can activate a land ability.' }
  const activationSource = findAbilityActivationSource(seats, seat, cardId, abilityIndex, turnState)
  if (!activationSource) return { ok: false, error: 'That land is not in a supported zone.' }
  let { card, sourceZone } = activationSource
  if (!Number.isSafeInteger(abilityIndex) || abilityIndex < 0) {
    return { ok: false, error: 'Choose a supported ability of that land.' }
  }
  if (card.landRulesDefinition && !/\bLand\b/i.test(card.type_line ?? '')) {
    return { ok: false, error: 'That card is not a land.' }
  }
  const landDefinition = activationSource.emblem || activationSource.stackSpell ? null : (getLandRulesDefinition(card) ?? getCardLandRulesDefinition(card))
  const cardDefinition = activationSource.emblem
    ? { activatedAbilities: activationSource.emblem.activatedAbilities }
    : activationSource.stackSpell
      ? (() => {
        const raw = getCardSpell(card)?.stackActivatedAbility ?? getCardRuleDefinition(card)?.stackActivatedAbility
        const compiled = raw?.kind === 'activated' ? activatedAbility(raw) : raw
        return { activatedAbilities: compiled ? [compiled] : [] }
      })()
      : getCardActivatedAbilityDefinition(card, seats, { turnState })
  const definition = landDefinition ?? cardDefinition
  const activatedAbilities = [
    ...(landDefinition?.activatedAbilities ?? []),
    ...(cardDefinition?.activatedAbilities ?? []),
  ]
  let ability = withManaAbility(normalizeActivated(activatedAbilities[abilityIndex]))
  if (ability?.chooseModeOnActivation === true) {
    const selectedMode = ability.activationModes?.find((choice, idx) =>
      choice.id === modeChoiceId || (Number.isSafeInteger(modeChoiceId) && idx === modeChoiceId))
    if (!selectedMode) {
      return { ok: false, error: 'Choose one of the listed modes before activating that ability.' }
    }
    const targetedInstruction = selectedMode.instructions.find((instruction) =>
      instruction.targetCardId === 'targetCard'
      || instruction.effect?.targetCardId === 'targetCard')
    ability = {
      ...ability,
      chosenKeyword: selectedMode.keyword,
      effect: [...(ability.effect ?? []), ...selectedMode.instructions],
      target: {
        ...ability.target,
        kind: targetedInstruction && !Array.isArray(targetedInstruction.targets)
          ? targetedInstruction.targetFilter === 'creature' ? 'creature'
            : targetedInstruction.targetFilter ? 'permanent' : ability.target.kind
          : selectedMode.targetKind ?? ability.target.kind,
        filter: targetedInstruction?.targetFilter ?? ability.target.filter,
        controller: targetedInstruction?.targetController ?? ability.target.controller,
        keyword: selectedMode.keyword ?? ability.target.keyword,
      },
    }
  } else if (modeChoiceId !== undefined) {
    return { ok: false, error: 'That ability does not choose a mode during activation.' }
  }
  return { ok: true, seat, activationSource, card, sourceZone, ability }
}

export function validateActivationPhase1And2(seats, turnState, request, setup) {
  const {
    actorSeatId,
    abilityIndex,
    discardCardId,
    sacrificeCreatureCardId,
    sacrificeLandCardId,
    additionalPermanentCostCardIds,
    damageTargetSeatId,
    discardCardIdsInput,
    xValue,
  } = request
  const { seat, activationSource, card, sourceZone, ability } = setup
  const activationEligibility = validateActivationEligibility(
    seats, turnState, actorSeatId, card, ability,
  )
  if (activationEligibility.error) {
    return { ok: false, error: activationEligibility.error }
  }
  const { isManaAbility, activationTargetSubtype } = activationEligibility
  const grantedEquipmentId = typeof ability?.grantedByEquipmentCardId === 'string'
    ? ability.grantedByEquipmentCardId
    : typeof ability?.grantedByStaticCardId === 'string'
      ? ability.grantedByStaticCardId
      : null
  const grantedEquipment = grantedEquipmentId
    ? findBattlefieldCard(seats, grantedEquipmentId)
    : null
  const grantedEquipmentCounterCost = ability?.removeAllCountersFromGrantedEquipment
    ? getCounterAmount(grantedEquipment?.card, ability.removeAllCountersFromGrantedEquipment)
    : 0
  if (ability?.removeAllCountersFromGrantedEquipment !== undefined
    && (!grantedEquipment || grantedEquipment.card.attachedToCardId !== card.id
      || grantedEquipmentCounterCost <= 0)) {
    return { ok: false, error: 'That ability requires aim counters on the attached Equipment.' }
  }
  if (damageTargetSeatId !== undefined && ability?.target.additionalDamage !== true) {
    return { ok: false, error: 'That ability does not use a separate damage player target.' }
  }
  if (!ability || ability.kind !== 'ruleSequence') {
    return { ok: false, error: 'That land does not have that supported activated ability.' }
  }
  if (ability.cost.millTopCard === true
    && (!Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0)) {
    return { ok: false, error: 'You cannot pay the mill cost without a card in your library.' }
  }
  const allowedZone = ability.restrictions.zone ?? 'battlefield'
  if (allowedZone === 'graveyardOrExile' ? !['graveyard', 'exile'].includes(sourceZone)
    : (activationSource.emblem ? !['battlefield', 'command', 'emblem'].includes(allowedZone)
      : (activationSource.stackSpell ? !['battlefield', 'stack'].includes(allowedZone) : sourceZone !== allowedZone))) {
    return { ok: false, error: 'That land ability cannot be activated from this zone.' }
  }
  if (ability.restrictions.opponentsOnly === true && sourceZone === 'battlefield'
    && findBattlefieldCard(seats, card.id)?.seat.id === actorSeatId) {
    return { ok: false, error: 'Only your opponents may activate that ability.' }
  }
  if (sourceZone === 'hand'
    && Number.isSafeInteger(card.ownerSeatId) && card.ownerSeatId !== actorSeatId) {
    return { ok: false, error: 'That ability can only be activated from your own card in hand.' }
  }
  if (sourceZone === 'graveyard' && !['graveyard', 'graveyardOrExile'].includes(ability.restrictions.zone)) {
    return { ok: false, error: 'That card does not have an activated ability in its graveyard.' }
  }
  if (sourceZone === 'exile' && !['exile', 'graveyardOrExile'].includes(ability.restrictions.zone)) {
    return { ok: false, error: 'That card does not have an activated ability in exile.' }
  }
  // P6.5E (Greater Gargadon): Activate only if this card is suspended.
  if (ability.restrictions.requireSuspended === true
    && (sourceZone !== 'exile' || card.suspendInExile !== true || !((card.timeCounters ?? 0) > 0))) {
    return { ok: false, error: 'That ability can only be activated while this card is suspended.' }
  }
  // P6.5E (Abeyance): target player can't activate non-mana abilities this turn.
  if (!isManaAbility && isAbeyanceLocked(turnState, actorSeatId)) {
    return { ok: false, error: 'Abeyance prevents you from activating abilities that aren\'t mana abilities this turn.' }
  }
  if (sourceZone === 'command' && !activationSource.emblem && ability.restrictions.zone !== 'command') {
    return { ok: false, error: 'That card does not have an activated ability in the command zone.' }
  }
  if (!isManaAbility && isNonManaAbilityProhibitedByChosenLandName(seats, card)) {
    return { ok: false, error: 'Non-mana activated abilities of sources with the chosen land name cannot be activated.' }
  }
  if (ability.cost.discardCount !== undefined
    && (!Number.isSafeInteger(ability.cost.discardCount)
      || ability.cost.discardCount < 1 || ability.cost.discardCount > 10)) {
    return { ok: false, error: 'That land ability has an unsupported discard cost.' }
  }
  if (ability.cost.revealTwoSameColor !== undefined
    && typeof ability.cost.revealTwoSameColor !== 'boolean') {
    return { ok: false, error: 'That land ability has an invalid hand-reveal cost.' }
  }
  if (ability.cost.revealTwoSameColor === true
    && (ability.cost.discardCount !== undefined || ability.cost.randomDiscardCount !== undefined
      || ability.cost.discardHand === true || ability.cost.discardSource === true)) {
    return { ok: false, error: 'That land ability has conflicting hand costs.' }
  }
  if (ability.cost.randomDiscardCount !== undefined
    && (!Number.isSafeInteger(ability.cost.randomDiscardCount) || ability.cost.randomDiscardCount !== 1)) {
    return { ok: false, error: 'That land ability has an unsupported random discard cost.' }
  }
  if (ability.cost.discardLastDrawn !== undefined
    && typeof ability.cost.discardLastDrawn !== 'boolean') {
    return { ok: false, error: 'That land ability has an invalid last-drawn-card cost.' }
  }
  if (ability.cost.discardLastDrawn === true
    && (ability.cost.discardCount !== undefined || ability.cost.randomDiscardCount !== undefined
      || ability.cost.discardHand === true || ability.cost.discardSource === true)) {
    return { ok: false, error: 'That land ability has conflicting discard costs.' }
  }
  if (ability.cost.discardHand === true
    && (ability.cost.discardCount !== undefined || ability.cost.randomDiscardCount !== undefined)
    || ability.cost.discardCount !== undefined && ability.cost.randomDiscardCount !== undefined) {
    return { ok: false, error: 'That land ability has conflicting discard costs.' }
  }
  if (ability.cost.discardFilter !== undefined
    && (!['mountainOrRed', 'matchingLegendaryPermanent', 'legendary', 'spiritOrArcane'].includes(ability.cost.discardFilter)
      || ability.cost.discardCount !== 1)) {
    return { ok: false, error: 'That land ability has an unsupported filtered discard cost.' }
  }
  if ((ability.cost.discardCount > 1
      && (!Array.isArray(discardCardIdsInput)
        || discardCardIdsInput.length !== ability.cost.discardCount
        || new Set(discardCardIdsInput).size !== discardCardIdsInput.length
        || discardCardIdsInput.some((id) => typeof id !== 'string' || id.length === 0 || id.length > 64)
        || discardCardId !== undefined))
    || (discardCardIdsInput !== undefined
      && (!Number.isSafeInteger(ability.cost.discardCount) || ability.cost.discardCount <= 1)
      && ability.cost.revealTwoSameColor !== true)) {
    return { ok: false, error: 'Choose the required number of distinct cards to discard.' }
  }
  if (ability.cost.discardSource === true
    && (sourceZone !== 'hand'
      || discardCardId !== undefined && discardCardId !== card.id
      || ability.cost.discardCount !== undefined
      || ability.cost.randomDiscardCount !== undefined
      || ability.cost.discardHand === true)) {
    return { ok: false, error: 'That card cannot be discarded to pay this ability cost.' }
  }
  const discardCostCards = ability.cost.discardSource === true
    ? [card]
    : ability.cost.discardCount > 1
      ? (discardCardIdsInput ?? []).map((id) => seat.handCards.find((handCard) => handCard.id === id))
      : ability.cost.discardCount === 1 || ability.cost.discardLastDrawn === true
        ? [seat.handCards.find((handCard) => handCard.id === discardCardId)].filter(Boolean)
        : ability.cost.randomDiscardCount === 1
          ? seat.handCards.length > 0 ? [seat.handCards[randomInt(seat.handCards.length)]] : []
          : []
  const revealedHandCostCards = ability.cost.revealTwoSameColor === true
    ? (discardCardIdsInput ?? []).map((id) => seat.handCards.find((handCard) => handCard.id === id))
    : []
  if (ability.cost.revealTwoSameColor === true) {
    const colors = (revealedHandCostCards[0]?.colors ?? []).map((color) => String(color).toLocaleLowerCase('en'))
    if (revealedHandCostCards.length !== 2 || revealedHandCostCards.some((item) => !item)
      || !colors.some((color) => (revealedHandCostCards[1]?.colors ?? [])
        .some((other) => String(other).toLocaleLowerCase('en') === color))) {
      return { ok: false, error: 'Reveal two cards from your hand that share a color to pay that ability cost.' }
    }
  }
  const discardCostCard = discardCostCards[0]
  if (ability.cost.discardCount > 1
    && (discardCostCards.length !== ability.cost.discardCount
      || discardCostCards.some((handCard) => !handCard))) {
    return { ok: false, error: 'Choose the required number of distinct cards from your hand.' }
  }
  if (ability.cost.discardLastDrawn === true) {
    const lastDraw = turnState.lastCardDrawnThisTurnBySeatId?.[actorSeatId]
    if (lastDraw?.turnNumber !== turnState.turnNumber || lastDraw.cardId !== discardCardId) {
      return { ok: false, error: 'Discard the last card you drew this turn to pay that ability cost.' }
    }
  }
  if ((ability.cost.discardCount === 1 || ability.cost.discardLastDrawn === true
    || ability.cost.randomDiscardCount === 1
    || ability.cost.discardSource === true) && !discardCostCard) {
    return { ok: false, error: 'Choose a card in your hand to discard for that land ability.' }
  }
  if (discardCostCard && ability.cost.discardFilter === 'mountainOrRed'
    && !/\bMountain\b/i.test(discardCostCard.type_line ?? '')
    && !discardCostCard.colors?.includes('R')) {
    return { ok: false, error: 'Discard a Mountain card or a red card to pay that ability cost.' }
  }
  if (discardCostCard && ability.cost.discardFilter === 'matchingLegendaryPermanent'
    && (!/\bLegendary\b/i.test(discardCostCard.type_line ?? '')
      || !seat.battlefieldCards.some((permanent) => permanent.name === discardCostCard.name
        && /\bLegendary\b/i.test(permanent.type_line ?? '')))) {
    return { ok: false, error: 'Discard a legendary card with the same name as a legendary permanent you control.' }
  }
  if (discardCostCard && ability.cost.discardFilter === 'legendary'
    && !/\bLegendary\b/i.test(discardCostCard.type_line ?? '')) {
    return { ok: false, error: 'Discard a legendary card to pay that ability cost.' }
  }
  if (discardCostCard && ability.cost.discardFilter === 'spiritOrArcane'
    && !/\bSpirit\b/i.test(discardCostCard.type_line ?? '')
    && !/\bArcane\b/i.test(discardCostCard.type_line ?? '')) {
    return { ok: false, error: 'Discard a Spirit or Arcane card to pay that ability cost.' }
  }
  if (ability.cost.discardCount === undefined && ability.cost.discardLastDrawn !== true
    && ability.cost.randomDiscardCount !== 1
    && discardCardId !== undefined) {
    return { ok: false, error: 'That land ability does not have a discard cost.' }
  }
  if (ability.cost.discardHand !== true && ability.cost.discardHand !== undefined) {
    return { ok: false, error: 'That land ability has an unsupported discard cost.' }
  }
  let sacrificedCreature
  let sacrificedCreaturePower
  if (ability.sacrificeCreaturePowerDraw === true) {
    sacrificedCreature = typeof sacrificeCreatureCardId === 'string'
      ? findBattlefieldCard(seats, sacrificeCreatureCardId)
      : null
    const characteristics = sacrificedCreature
      ? deriveCardCharacteristics(
        sacrificedCreature.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      : null
    if (!sacrificedCreature || sacrificedCreature.seat.id !== actorSeatId
      || sacrificedCreature.card.id === card.id
      || !isCreature(sacrificedCreature.card, characteristics)
      || !Number.isSafeInteger(characteristics.power)
      || characteristics.power < 0 || characteristics.power > 999) {
      return {
        ok: false,
        error: 'Choose a creature you control with known power to sacrifice for that land ability.',
      }
    }
    sacrificedCreaturePower = characteristics.power
  } else if (sacrificeCreatureCardId !== undefined) {
    return { ok: false, error: 'That land ability does not have a creature sacrifice cost.' }
  }
  let additionalPermanentCostCards = []
  if (ability.cost.additionalPermanent) {
    const { action, filter } = ability.cost.additionalPermanent
    const cardNames = ability.cost.additionalPermanent.cardNames
    const count = ability.cost.additionalPermanent.count === 'any'
      ? (additionalPermanentCostCardIds ?? []).length
      : ability.cost.additionalPermanent.count === 'waterbend'
      ? (additionalPermanentCostCardIds ?? []).length
      : ability.cost.additionalPermanent.count === 'allUntapped'
      ? (seat.battlefieldCards ?? []).filter((permanent) =>
        permanent.rotation !== 90
        && (ability.cost.allowSourceAsAdditional === true || permanent.id !== card.id)
        && /\bLand\b/i.test(deriveCardCharacteristics(
          permanent,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        ).typeLine)).length
      : ability.cost.additionalPermanent.count === 'x'
      ? xValue
      : ability.cost.additionalPermanent.count
    if (!['tap', 'untap', 'sacrifice', 'exile', 'returnToHand', 'removeCounters'].includes(action)
      || !['creature', 'bird', 'cleric', 'token', 'artifact', 'artifactToken', 'land', 'permanent',
        'artifactOrCreature', 'artifactCreatureOrVehicle', 'mountOrVehicle', 'gate', 'subtype', 'legendaryPermanent', 'nonlandPermanent', 'treasure'].includes(filter)
      || ability.cost.additionalPermanent.count === 'allUntapped'
        && (action !== 'tap' || filter !== 'land')
      || action === 'removeCounters'
        && (getCounterProperty(ability.cost.additionalPermanent.counterType) === null
          || !Number.isSafeInteger(ability.cost.additionalPermanent.amount)
          || ability.cost.additionalPermanent.amount < 1
          || ability.cost.additionalPermanent.amount > 999)
      || ability.cost.additionalPermanent.cardName !== undefined
        && (!((action === 'sacrifice' && filter === 'creature')
          || (action === 'tap' && filter === 'artifact'))
          || typeof ability.cost.additionalPermanent.cardName !== 'string'
          || ability.cost.additionalPermanent.cardName.trim().length === 0
          || ability.cost.additionalPermanent.cardName.length > 100)
      || cardNames !== undefined
        && (action !== 'exile' || filter !== 'artifact' || !Array.isArray(cardNames)
          || cardNames.length !== count || cardNames.some((name) => typeof name !== 'string'
            || name.trim().length === 0 || name.length > 100))
      || filter === 'subtype' && (typeof ability.cost.additionalPermanent.subtype !== 'string'
        || ability.cost.additionalPermanent.subtype.length > 40)
      || ability.cost.additionalPermanent.nontokenOnly === true
        && filter !== 'artifact'
      || !Number.isSafeInteger(count)
      || count < (ability.cost.additionalPermanent.minimumCount ?? 0)
      || count > (ability.cost.additionalPermanent.count === 'waterbend'
        ? ability.cost.waterbendDiscount ?? 0
        : ability.cost.additionalPermanent.count === 'allUntapped'
          ? 999
        : ability.cost.additionalPermanent.maximumCount ?? 10)
      || !Array.isArray(additionalPermanentCostCardIds)
        && count !== 0
      || (additionalPermanentCostCardIds ?? []).length !== count
      || new Set(additionalPermanentCostCardIds ?? []).size !== count) {
      return { ok: false, error: 'Choose the required permanents to pay for that land ability.' }
    }
    additionalPermanentCostCards = (additionalPermanentCostCardIds ?? []).map((id) =>
      typeof id === 'string' ? findBattlefieldCard(seats, id) : null)
    if (ability.cost.additionalPermanent.action === 'sacrifice' && additionalPermanentCostCards.some((permanent) => permanent
      && isCostPaymentProhibited(seats, turnState, 'sacrifice', permanent.card,
        deriveCardCharacteristics(permanent.card, turnState.continuousEffects ?? [], seats, turnState)))) {
      return { ok: false, error: 'Players cannot sacrifice nonland permanents to activate abilities (Yasharn).' }
    }
    if (additionalPermanentCostCards.some((permanent) => {
      if (!permanent || permanent.seat.id !== actorSeatId
        || permanent.card.id === card.id && ability.cost.allowSourceAsAdditional !== true) return true
      const characteristics = deriveCardCharacteristics(
        permanent.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      const eligible = filter === 'creature' || filter === 'bird'
        || filter === 'cleric'
        ? isCreature(permanent.card, characteristics)
        : filter === 'land'
          ? /\bLand\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0])
          : filter === 'permanent'
            ? /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i
              .test(characteristics.typeLine)
          : filter === 'treasure'
            ? (() => {
              const [types, subtypes = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
              return /\bArtifact\b/i.test(types) && /\bTreasure\b/i.test(subtypes)
            })()
          : filter === 'artifactToken'
            ? permanent.card.isToken === true
              && /\bArtifact\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0])
              && (ability.cost.additionalPermanent.subtype === undefined
                || characteristics.typeLine.split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/)
                  .some((subtype) => subtype.toLocaleLowerCase('en')
                    === ability.cost.additionalPermanent.subtype.toLocaleLowerCase('en')) === true)
          : filter === 'token'
          ? permanent.card.isToken === true
          : filter === 'gate'
            ? (() => {
              const [types, subtypes = ''] =
                characteristics.typeLine.split(/\s+[—-]\s+/, 2)
              return /\bLand\b/i.test(types) && /\bGate\b/i.test(subtypes)
            })()
          : filter === 'artifactOrCreature'
            ? /\bArtifact\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0])
              || isCreature(permanent.card, characteristics)
          : filter === 'artifactCreatureOrVehicle'
            ? /\bArtifact\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0])
              && (/\bCreature\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0])
                || /\bVehicle\b/i.test(characteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''))
          : filter === 'mountOrVehicle'
            ? /\bVehicle\b/i.test(characteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
              || /\bCreature\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0])
                && /\bMount\b/i.test(characteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
          : filter === 'subtype'
            ? characteristics.typeLine.split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/)
              .some((subtype) => subtype.toLocaleLowerCase('en')
                === (ability.cost.additionalPermanent.subtype === 'chosen'
                  ? card.chosenCreatureType
                  : ability.cost.additionalPermanent.subtype)?.toLocaleLowerCase('en')) === true
          : filter === 'legendaryPermanent'
            ? /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i
              .test(characteristics.typeLine)
              && /\bLegendary\b/i.test(characteristics.typeLine.split('—', 1)[0])
          : filter === 'nonlandPermanent'
            ? /\b(?:Artifact|Battle|Creature|Enchantment|Planeswalker)\b/i
              .test(characteristics.typeLine.split(/\s+[—-]/, 1)[0])
          : /\bArtifact\b/i.test(characteristics.typeLine)
      return !eligible
        || ability.cost.additionalPermanent.nontokenOnly === true && permanent.card.isToken === true
        || ability.cost.additionalPermanent.snow === true
          && !/\bSnow\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0])
        || ability.cost.additionalPermanent.cardName !== undefined
          && permanent.card.name !== ability.cost.additionalPermanent.cardName
        || cardNames !== undefined && !cardNames.includes(permanent.card.name)
        || ability.cost.additionalPermanent.legendary === true
          && !/\bLegendary\b/i.test(characteristics.typeLine.split('—', 1)[0])
        || filter === 'bird' && !hasCreatureSubtype(permanent.card, 'Bird', characteristics)
        || filter === 'cleric' && !hasCreatureSubtype(permanent.card, 'Cleric', characteristics)
        || action === 'tap' && (permanent.card.rotation ?? 0) !== 0
        || action === 'untap' && (permanent.card.rotation ?? 0) !== 90
        || action === 'removeCounters'
          && getCounterAmount(permanent.card, ability.cost.additionalPermanent.counterType) <= 0
        || ability.cost.additionalPermanent.requireTapped === true
          && (permanent.card.rotation ?? 0) !== 90
    })) {
      return { ok: false, error: 'The chosen permanents cannot pay that land ability cost.' }
    }
    if (ability.cost.additionalPermanent.differentNames === true
      && new Set(additionalPermanentCostCards.map((permanent) => permanent.card.name)).size
        !== additionalPermanentCostCards.length) {
      return { ok: false, error: 'Choose artifact tokens with different names to pay this cost.' }
    }
    if (action === 'removeCounters'
      && additionalPermanentCostCards.reduce((total, permanent) =>
        total + getCounterAmount(permanent.card, ability.cost.additionalPermanent.counterType), 0)
        < ability.cost.additionalPermanent.amount) {
      return { ok: false, error: `Choose permanents with at least ${ability.cost.additionalPermanent.amount} ${ability.cost.additionalPermanent.counterType} counters.` }
    }
  } else if (additionalPermanentCostCardIds !== undefined) {
    return { ok: false, error: 'That land ability has no additional permanent cost.' }
  }
  let sacrificedCreatureStat
  if (ability.sacrificedCreatureStat !== undefined) {
    const sacrificedCreature = additionalPermanentCostCards[0]
    const characteristics = sacrificedCreature
      ? deriveCardCharacteristics(
        sacrificedCreature.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      : null
    const stat = characteristics?.[ability.sacrificedCreatureStat]
    if (!Number.isSafeInteger(stat) || stat > 999) {
      return {
        ok: false,
        error: `Choose a creature with known ${ability.sacrificedCreatureStat} to sacrifice.`,
      }
    }
    sacrificedCreatureStat = Math.max(0, stat)
  }
  let sacrificedLand
  if (ability.cost.sacrificeLand === true || ability.cost.sacrificeDesert === true
    || ability.cost.sacrificeBasicLand === true) {
    sacrificedLand = typeof sacrificeLandCardId === 'string'
      ? findBattlefieldCard(seats, sacrificeLandCardId)
      : null
    const characteristics = sacrificedLand
      ? deriveCardCharacteristics(
        sacrificedLand.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      : null
    if (!sacrificedLand || sacrificedLand.seat.id !== actorSeatId
      || !/\bLand\b/i.test(characteristics?.typeLine ?? '')
      || ability.cost.sacrificeBasicLand === true
        && !/\bBasic\b/i.test((characteristics?.typeLine ?? '').split(/\s+[—-]\s+/, 1)[0])) {
      return { ok: false, error: 'Choose a land you control to sacrifice for that land ability.' }
    }
  } else if (sacrificeLandCardId !== undefined) {
    return { ok: false, error: 'That land ability does not have a land sacrifice cost.' }
  }
  if (ability.restrictions.sagaGrant
    && !card.sagaGrantedLandAbilities?.includes(ability.restrictions.sagaGrant)) {
    return { ok: false, error: 'That Saga chapter has not granted this ability yet.' }
  }
  if (ability.restrictions.sorcerySpeed === true
    && !(ability.cost.loyalty !== undefined && canActivateLoyaltyAtInstantSpeed(seats, turnState, actorSeatId, card, getCardRuleDefinition))
    && (turnState.activeSeatId !== actorSeatId
      || !['precombatMain', 'postcombatMain'].includes(turnState.step)
      || (turnState.stack ?? []).length > 0)) {
    return { ok: false, error: 'That land ability can only be activated as a sorcery.' }
  }
  if (ability.restrictions.condition?.type === 'drawStep'
    && turnState.step !== 'drawStep') {
    return { ok: false, error: 'That ability can only be activated during a draw step.' }
  }
  if (ability.restrictions.condition?.type === 'beforeAttackersDeclared'
    && ['declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage',
      'endOfCombat', 'postcombatMain', 'endStep', 'cleanup'].includes(turnState.step)) {
    return { ok: false, error: 'That ability can only be activated before attackers are declared.' }
  }
  if (ability.cost.loyalty !== undefined) {
    if (hasPlayerEffect(turnState, 'cantActivateLoyaltyAbilities', actorSeatId)) {
      return { ok: false, error: 'You cannot activate planeswalker loyalty abilities this turn.' }
    }
    if (seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) =>
      cardHasRule(permanent, 'prohibitsPlaneswalkerLoyaltyAbilities', seats, turnState) === true))) {
      return { ok: false, error: 'Planeswalker loyalty abilities cannot be activated while The Immortal Sun is on the battlefield.' }
    }
    if (!Number.isSafeInteger(ability.cost.loyalty)
      || Math.abs(ability.cost.loyalty) > 999
      || ability.restrictions.sorcerySpeed !== true) {
      return { ok: false, error: 'That loyalty ability has an invalid cost or source.' }
    }
    const maxActivations = maxLoyaltyActivationsPerTurn(seats, turnState, actorSeatId, card, getCardRuleDefinition)
    const loyaltyActivationsThisTurn = card.loyaltyAbilityActivationTurnNumber
        === turnState.turnNumber
      ? Number.isSafeInteger(card.loyaltyAbilityActivationsThisTurn)
        ? card.loyaltyAbilityActivationsThisTurn
        : card.loyaltyAbilityTurnNumber === turnState.turnNumber ? 1 : 0
      : card.loyaltyAbilityTurnNumber === turnState.turnNumber ? 1 : 0
    if (loyaltyActivationsThisTurn >= maxActivations) {
      return { ok: false, error: 'A loyalty ability of that permanent has already been activated this turn.' }
    }
    const loyalty = Number.isSafeInteger(card.numberCounter)
      ? card.numberCounter
      : getCounterAmount(card, 'loyalty')
    const loyaltyDelta = getLoyaltyCostDelta(seats, turnState, actorSeatId, { cardHasRule, hasLostAllAbilities })
    const effectiveLoyaltyCost = ability.cost.loyalty + loyaltyDelta
    if (effectiveLoyaltyCost < 0 && loyalty < -effectiveLoyaltyCost) {
      return { ok: false, error: `That ability requires ${-effectiveLoyaltyCost} loyalty counters.` }
    }
  }
  if (ability.restrictions.yourTurnOnly === true && turnState.activeSeatId !== actorSeatId) {
    return { ok: false, error: 'That land ability can only be activated during your turn.' }
  }
  const restrictionFailure = activationRestrictionFailure(seats, turnState, actorSeatId, card, abilityIndex,
    ability.restrictions.activation)
  if (restrictionFailure) return { ok: false, error: restrictionFailure }
  if (ability.restrictions.controllerTurn === true && turnState.activeSeatId !== actorSeatId) {
    return { ok: false, error: 'That ability can only be activated during your turn.' }
  }
  if (ability.sourceControlledSinceTurnStart === true
    && (turnState.cardsEnteredOrChangedControlThisTurn ?? []).includes(card.id)) {
    return { ok: false, error: 'That ability requires you to have controlled its source continuously since the beginning of the turn.' }
  }
  if (ability.restrictions.controlledSinceTurnStart === true
    && (turnState.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId?.[actorSeatId] ?? [])
      .includes(card.id)) {
    return { ok: false, error: 'That ability requires you to have controlled its source continuously since the beginning of your most recent turn.' }
  }
  if (ability.restrictions.noncreatureSpellCastThisTurn === true
    && !turnState.noncreatureSpellCastSeatIdsThisTurn?.includes(actorSeatId)) {
    return { ok: false, error: 'That ability requires you to have cast a noncreature spell this turn.' }
  }
  if (ability.restrictions.condition?.type === 'notYourTurn'
    && turnState.activeSeatId === actorSeatId) {
    return { ok: false, error: 'That land ability can only be activated during another player’s turn.' }
  }
  if (ability.restrictions.condition?.type === 'sourceIsCreature'
    && !isCreature(card, deriveCardCharacteristics(
      card, turnState.continuousEffects ?? [], seats, turnState,
    ))) {
    return { ok: false, error: 'That ability can only be activated while its source is a creature.' }
  }
  if (ability.restrictions.condition?.type === 'controlledCreatureFoughtThisTurn'
    && !seat.battlefieldCards.some((permanent) =>
      permanent.foughtTurnNumber === turnState.turnNumber
        && isCreature(permanent, deriveCardCharacteristics(
          permanent, turnState.continuousEffects ?? [], seats, turnState,
        )))) {
    return { ok: false, error: 'You need to control a creature that fought this turn.' }
  }
  if (ability.restrictions.condition?.type === 'sacrificedArtifactThisTurn'
    && turnState.artifactsSacrificedThisTurnBySeatId?.[actorSeatId] !== turnState.turnNumber) {
    return { ok: false, error: 'You need to have sacrificed an artifact this turn.' }
  }
  if (ability.restrictions.condition?.type === 'oilCounterChangedThisTurn'
    && turnState.oilCounterChangedThisTurn !== turnState.turnNumber) {
    return { ok: false, error: 'An oil counter must have been removed, or a permanent with an oil counter put into a graveyard, this turn.' }
  }
  if (ability.restrictions.condition?.type === 'cardLeftOwnGraveyardThisTurn'
    && turnState.cardLeftOwnGraveyardThisTurnBySeatId?.[actorSeatId] !== turnState.turnNumber) {
    return { ok: false, error: 'A card must have left your graveyard this turn.' }
  }
  if (ability.restrictions.condition?.type === 'tokenCreatedThisTurn'
    && turnState.tokensCreatedThisTurnBySeatId?.[actorSeatId] !== turnState.turnNumber) {
    return { ok: false, error: 'You must have created a token this turn.' }
  }
  if (ability.restrictions.condition?.type === 'creatureCardsInGraveyardAtLeast'
    && (seat.graveyardCards ?? []).filter((item) => item.isToken !== true
      && /\bCreature\b/i.test((item.type_line ?? '').split('//', 1)[0])).length
      < ability.restrictions.condition.minimum) {
    return { ok: false, error: 'You need six or more creature cards in your graveyard.' }
  }
  if (ability.restrictions.upkeepOnly === true && turnState.step !== 'upkeep') {
    return { ok: false, error: 'That land ability can only be activated during an upkeep step.' }
  }
  if (ability.endOfCombatOnly === true && turnState.step !== 'endOfCombat') {
    return { ok: false, error: 'That land ability can only be activated during the end of combat step.' }
  }
  return {
    ok: true,
    isManaAbility,
    activationTargetSubtype,
    grantedEquipment,
    grantedEquipmentCounterCost,
    discardCostCards,
    revealedHandCostCards,
    discardCostCard,
    sacrificedCreature,
    sacrificedCreaturePower,
    additionalPermanentCostCards,
    sacrificedCreatureStat,
    sacrificedLand,
  }
}
