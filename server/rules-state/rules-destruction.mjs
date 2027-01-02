// Canonical destruction of a permanent by a rules effect: indestructible,
// Umbra Armor, regeneration, and the creature-died event. Moved unchanged from
// the legacy `destroyCreature` and `destroyPermanent` executors; target
// filtering now happens in the caller.

import { noteLastAttachments } from '../engine/source-object.mjs'
import { putDyingCreatureIntoHand } from '../engine/player-and-venture-rules.mjs'
import { applyDiesExileReplacement, clearLeaveBattlefieldExile, diesReplacementEventFields, exilesInsteadOfDying, leavesBattlefieldToExile, runDiesReplacementProgram } from '../engine/zone-replacements.mjs'
import { holdGraveyardReplacements, putCardIntoGraveyard, shuffleLibrary } from './graveyard-moves.mjs'
import { cardHasRule, getCardRuleDefinition } from '../card-rules.mjs'
import { shouldKeepCountersOnMove } from '../engine/domains/layers-and-text.mjs'
import { hasDyingAloneWatcher } from '../engine/domains/combat-statics.mjs'
import { setFirestormPhoenixPlayLock } from '../engine/domains/zone-and-target-rules.mjs'
import { noteDestroyEventMeta } from '../engine/domains/trigger-and-counter-statics.mjs'
import { recordNoncreatureDestroyedByOpponent } from '../engine/domains/cost-and-static-modifiers.mjs'
import { adjustPermanentCounter, getCounterAmount } from './rules-counters.mjs'
import { bumpExileGen, stripZoneChangeCounters } from '../engine/zone-generation.mjs'
import {
  deriveCardCharacteristics,
  hasKeyword,
  isCreature,
  restoreAwakenedLandCharacteristics,
} from '../rules-characteristics.mjs'
import {
  clearCardAttachments,
  consumeRegenerationShield,
  countBattlefieldExit,
  destroyPermanentForRules,
  destroyUmbraArmorAura,
  findUmbraArmorAura,
  heldCharacteristics,
  attachedCardIdsOf,
  lookBackEventFields,
  dyingCreatureReplacementInfo,
  recordLastKnownInformation,
  restoreControlLinkedPermanents,
  returnCardsLinkedToLeavingSource,
} from '../rules-state.mjs'

// Destroy a creature. `target` is a battlefield entry ({ card, seat }).
// options: { cantBeRegenerated }
export function destroyCreatureForRules(seats, turnState, target, options, events) {
  // RV43S: where it goes is read while it is still on the battlefield (614.12).
  const release = holdGraveyardReplacements(seats, turnState, [target.card])
  try { return destroyHeldCreature(seats, turnState, target, options, events) } finally { release() }
}
function destroyHeldCreature(seats, turnState, target, options, events) {
  const characteristics = heldCharacteristics(turnState, target.card.id)
    ?? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
  if (!isCreature(target.card, characteristics) || hasKeyword(characteristics, 'Indestructible')) return undefined
  // CR 122.1c: a shield counter on a permanent replaces destruction as the result of an effect by removing one shield counter.
  const shieldCount = getCounterAmount(target.card, 'shield')
  if (shieldCount > 0) {
    adjustPermanentCounter(target.card, 'shield', -1)
    events.push({
      type: 'counter-removed',
      cardId: target.card.id,
      seatId: target.seat.id,
      counterType: 'shield',
      amount: 1,
      remaining: shieldCount - 1,
    })
    return undefined
  }
  if (characteristics.replaceDestroyRemovePlusOneAndHeal === true
    && Number.isSafeInteger(target.card.plusOneCounters) && target.card.plusOneCounters > 0) {
    const removed = target.card.plusOneCounters
    target.card.plusOneCounters = 0
    if (target.card.damageMarked > 0) {
      target.card.nonMarkedDamageThisTurn = (target.card.nonMarkedDamageTurnNumber === turnState.turnNumber
        ? (target.card.nonMarkedDamageThisTurn ?? 0) : 0) + target.card.damageMarked
      target.card.nonMarkedDamageTurnNumber = turnState.turnNumber
    }
    target.card.damageMarked = 0
    target.card.deathtouchDamageMarked = false
    events.push({ type: 'counter-removed', cardId: target.card.id, seatId: target.seat.id, counterType: '+1/+1', amount: removed })
    return undefined
  }
  const umbraArmor = findUmbraArmorAura(seats, turnState, target.card.id)
  if (umbraArmor) {
    if (target.card.damageMarked > 0) {
      target.card.nonMarkedDamageThisTurn = (target.card.nonMarkedDamageTurnNumber === turnState.turnNumber
        ? (target.card.nonMarkedDamageThisTurn ?? 0) : 0) + target.card.damageMarked
      target.card.nonMarkedDamageTurnNumber = turnState.turnNumber
    }
    target.card.damageMarked = 0
    target.card.deathtouchDamageMarked = false
    destroyUmbraArmorAura(seats, turnState, umbraArmor.id, events)
    return undefined
  }
  if (options.cantBeRegenerated !== true
    && consumeRegenerationShield(target.card, turnState, seats, events)) return undefined
  // RM1: "if <it> would die, exile it [put it on top of its owner's library]
  // instead", asked while it and the replacement's source are on the battlefield.
  // B18: "if it would leave the battlefield, exile it instead of putting it anywhere else" (as Unearth).
  // "If that creature would die this turn, exile it instead": destroying it would make it die too (700.4).
  const leaveExile = target.card.unearthThisTurn === true || leavesBattlefieldToExile(target.card, seats, turnState)
    || Number.isSafeInteger(target.card.exileIfWouldDieUntilTurn) && target.card.exileIfWouldDieUntilTurn === turnState.turnNumber
    // B28: a granted "if this creature would die, exile it instead" (read before the marks are cleared).
    || exilesInsteadOfDying(target.card, seats, turnState)
  delete target.card.exileIfWouldDieUntilTurn
  clearLeaveBattlefieldExile(target.card)
  const diesInsteadInfo = leaveExile ? null
    : dyingCreatureReplacementInfo(seats, turnState, target.card, target.seat)
  const diesInstead = diesInsteadInfo?.destination ?? null
  const attachedCardIds = attachedCardIdsOf(seats, target.card.id)
  // P6.4D (Hateful Eidolon): count attached Auras per Aura controller seat before detaching.
  const attachedAuraCountsBySeat = {}
  for (const s of seats) {
    for (const perm of s.battlefieldCards ?? []) {
      if (perm.attachedToCardId === target.card.id && /\bAura\b/i.test(perm.type_line ?? '')) {
        attachedAuraCountsBySeat[s.id] = (attachedAuraCountsBySeat[s.id] ?? 0) + 1
      }
    }
  }
  // P6.4D (Thijarian Witness): check if dying creature was attacking or blocking alone.
  const dyingAtkList = Array.isArray(turnState?.attackers) ? turnState.attackers : []
  const dyingBlkList = Array.isArray(turnState?.blockers) ? turnState.blockers : []
  const wasAttackingOrBlockingAlone = (dyingAtkList.length === 1 && dyingAtkList[0]?.cardId === target.card.id)
    || (dyingBlkList.length === 1 && dyingBlkList[0]?.cardId === target.card.id)
  clearCardAttachments(seats, target.card.id)
  target.seat.battlefieldCards.splice(target.seat.battlefieldCards.indexOf(target.card), 1)
  // U1: a creature that dies ends "for as long as you control this creature" control effects it was the source of (as movePermanentFromBattlefield does).
  restoreControlLinkedPermanents(seats, target.card.id, true, { turnState, events })
  recordLastKnownInformation(turnState, target.card.id, characteristics, target.card, target.seat.id)
  noteLastAttachments(seats, turnState, target.card.id, attachedCardIds)
  // (The snapshot is the object as it last existed, before its exit is counted.)
  const lookBack = lookBackEventFields(target.card, characteristics)
  countBattlefieldExit(target.card)
  const wasUnearthed = leaveExile
  const death = {
    type: wasUnearthed || diesInstead === 'exile' ? 'creature-exiled'
      : ['libraryTop', 'libraryShuffle', 'libraryBottom', 'hand'].includes(diesInstead) ? 'permanent-left-battlefield' : 'creature-died',
    ...(diesInstead === 'exile' ? { destination: 'exile' }
      : ['libraryTop', 'libraryShuffle', 'libraryBottom'].includes(diesInstead) ? { destination: 'library' }
        // A13: "return it to its owner's hand instead".
        : diesInstead === 'hand' ? { destination: 'hand' }
          // RV46: as the other deaths are reported ("is put into a graveyard" of a delayed or granted trigger).
          : wasUnearthed ? {} : { destination: 'graveyard' }),
    seatId: target.seat.id,
    cardId: target.card.id,
    name: target.card.name,
    scryfallUri: target.card.scryfall_uri,
    typeLine: target.card.type_line,
    keywords: target.card.keywords ?? [],
    keywordValues: target.card.keywordValues,
    // KL1: the card's tokens, as every other death event carries them (Afterlife's Spirit).
    tokens: target.card.tokens ?? [],
    isRenowned: target.card.isRenowned === true,
    ownerSeatId: target.card.ownerSeatId ?? target.seat.id,
    plusOneCounters: Number.isSafeInteger(target.card.plusOneCounters) ? target.card.plusOneCounters : 0,
    minusOneCounters: Number.isSafeInteger(target.card.minusOneCounters) ? target.card.minusOneCounters : 0,
    isToken: target.card.isToken === true,
    blitzDeathDraw: target.card.blitzDeathDraw === true,
    ...(Number.isSafeInteger(target.card.diesExileAndGainLife) && target.card.diesExileAndGainLife > 0
      ? { diesExileAndGainLife: target.card.diesExileAndGainLife } : {}),
    ...(target.card.earthbendReturnPending === true ? { earthbendReturn: true } : {}),
    reason: 'destroyed',
    ...diesReplacementEventFields(diesInsteadInfo),
    ...lookBack,
    ...attachedCardIds,
    ...(Object.keys(attachedAuraCountsBySeat).length > 0 ? { attachedAuraCountsBySeat } : {}),
    ...(wasAttackingOrBlockingAlone && hasDyingAloneWatcher(seats, getCardRuleDefinition) ? { wasAttackingOrBlockingAlone: true } : {}),
  }
  // EB2: cards exiled until this creature leaves the battlefield return (610.3).
  const returnedPermanentEntries = returnCardsLinkedToLeavingSource(seats, target.card)
  if (returnedPermanentEntries.length > 0) death.returnedPermanentEntries = returnedPermanentEntries
  if (!target.card.isToken && (['libraryTop', 'libraryShuffle', 'libraryBottom'].includes(diesInstead))) {
    const owner = seats.find((seat) => seat.id === death.ownerSeatId) ?? target.seat
    target.card.ownerSeatId = owner.id
    target.card.plusOneCounters = 0
    target.card.minusOneCounters = 0
    target.card.damageMarked = 0
    owner.mainDeck ??= []
    if (diesInstead === 'libraryBottom') owner.mainDeck.unshift(target.card)
    else owner.mainDeck.push(target.card)
    owner.deckCount = owner.mainDeck.length
    // MV1: "shuffle it into its owner's library instead".
    if (diesInstead === 'libraryShuffle') shuffleLibrary(owner)
  } else if (diesInstead === 'hand') {
    putDyingCreatureIntoHand(seats, target.seat, target.card, death.ownerSeatId)
    if (diesInsteadInfo?.replacedBy?.firestormPhoenix === true) {
      target.card.revealedInHand = true
      setFirestormPhoenixPlayLock(turnState, target.card.id, death.ownerSeatId)
    }
  } else if (!target.card.isToken && !leaveExile && diesInstead !== 'exile') {
    if (!shouldKeepCountersOnMove(target.card, 'graveyard', cardHasRule)) {
      target.card.plusOneCounters = 0
      target.card.minusOneCounters = 0
      target.card.chargeCounters = 0
      delete target.card.miningCounters
      delete target.card.hatchlingCounters
      target.card.showPlusOneCounters = false
    }
    delete target.card.earthbendReturnPending
    delete target.card.diesExileAndGainLife
    delete target.card.chosenLandName
    target.card.isCaseSolved = false
    delete target.card.warpExileTurnNumber
    target.card.isRenowned = false
    target.card.isMonstrous = false
    target.card.ownerSeatId = death.ownerSeatId
    const owner = seats.find((seat) => seat.id === death.ownerSeatId) ?? target.seat
    putCardIntoGraveyard(owner, target.card, { from: 'battlefield', seats, turnState })
    restoreAwakenedLandCharacteristics(target.card)
  } else if (!target.card.isToken) {
    delete target.card.earthbendReturnPending
    delete target.card.diesExileAndGainLife
    bumpExileGen(target.card)
    const owner = seats.find((seat) => seat.id === death.ownerSeatId) ?? target.seat
    owner.exileCards ??= []
    owner.exileCards.push(target.card)
    owner.exileCount = owner.exileCards.length
    if (diesInstead === 'exile') applyDiesExileReplacement(target.card, diesInsteadInfo.replacedBy, turnState, owner.id)
  }
  if (target.card.unearthGrantedHaste) {
    target.card.keywords = target.card.keywords.filter((keyword) =>
      keyword.toLocaleLowerCase('en') !== 'haste')
  }
  delete target.card.unearthGrantedHaste
  delete target.card.unearthThisTurn
  delete target.card.unearthControllerSeatId
  delete target.card.unearthTurnNumber
  delete target.card.blitzDeathDraw
  delete target.card.blitzSacrificeTurnNumber
  delete target.card.blitzHasteUntilTurnEnd
  delete target.card.dashHasteUntilTurnEnd
  delete target.card.dashReturnTurnNumber
  delete target.card.riotHasteUntilTurnEnd
  turnState.continuousEffects = (turnState.continuousEffects ?? [])
    .filter((effect) => effect.targetCardId !== target.card.id)
  turnState.replacementEffects = (turnState.replacementEffects ?? [])
    .filter((effect) => effect.targetCardId !== target.card.id)
  events.push(death)
  // B18: "instead exile it and <program>" runs as part of the replacement (after the card is exiled).
  if (diesInstead === 'exile') runDiesReplacementProgram(seats, turnState, diesInsteadInfo.replacedBy, target.card, characteristics?.power, events)
  return undefined
}

// Destroy a noncreature permanent.
function destroyNoncreatureForRules(seats, turnState, target, options, characteristics, events) {
  if (hasKeyword(characteristics, 'Indestructible')) return undefined
  const umbraArmor = findUmbraArmorAura(seats, turnState, target.card.id)
  if (umbraArmor) {
    destroyUmbraArmorAura(seats, turnState, umbraArmor.id, events)
    return undefined
  }
  if (options.cantBeRegenerated !== true
    && consumeRegenerationShield(target.card, turnState, seats, events)) return undefined
  const destroyed = destroyPermanentForRules(seats, turnState, target.card.id)
  if (destroyed) {
    if (Number.isSafeInteger(options?.destroyerSeatId) || options?.bySpellOrAbility === true) {
      noteDestroyEventMeta(destroyed.event, {
        ...(Number.isSafeInteger(options?.destroyerSeatId) ? { destroyerSeatId: options.destroyerSeatId } : {}),
        ...(options?.bySpellOrAbility === true ? { bySpellOrAbility: true } : {}),
      })
    }
    if (Number.isSafeInteger(options?.controllerSeatId) && options.controllerSeatId !== target.seat.id) {
      recordNoncreatureDestroyedByOpponent(turnState, target.seat.id)
    }
    events.push(destroyed.event)
  }
  return undefined
}

// Destroy any permanent: creatures use the creature path.
export function destroyForRules(seats, turnState, target, options, events) {
  const characteristics = heldCharacteristics(turnState, target.card.id)
    ?? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
  if (isCreature(target.card, characteristics)) {
    return destroyCreatureForRules(seats, turnState, target, options, events)
  }
  return destroyNoncreatureForRules(seats, turnState, target, options, characteristics, events)
}
