import { restoreAwakenedLandCharacteristics } from '../rules-characteristics.mjs'
import { clearExileState } from '../engine/exile-and-escape-helpers.mjs'
import { restoreSculptingSteelCopy } from '../card-rules/card-copy.mjs'
import { clearRulesFaceDownFlags } from '../faces/face-down-identity.mjs'
import { clearCardAttachments, countBattlefieldExit } from '../rules-state.mjs'

export function revealMorphedCard(card) {
  clearRulesFaceDownFlags(card)
}

export function clearBattlefieldCountersAndMarks(card) {
  if (card.damageMarked !== undefined) card.damageMarked = 0
  if (card.deathtouchDamageMarked !== undefined) card.deathtouchDamageMarked = false
  if (card.plusOneCounters !== undefined) card.plusOneCounters = 0
  if (card.minusOneCounters !== undefined) card.minusOneCounters = 0
  if (card.showPlusOneCounters !== undefined) card.showPlusOneCounters = false
  if (card.numberCounter !== undefined) card.numberCounter = 0
  if (card.showNumberCounter !== undefined) card.showNumberCounter = false
  if (card.chargeCounters !== undefined) card.chargeCounters = 0
  if (card.isMonstrous !== undefined) card.isMonstrous = false
  if (card.isRenowned !== undefined) card.isRenowned = false
  delete card.counters
  delete card.loreCounters
  delete card.sagaChapterUnqueued
  delete card.timeCounters
  delete card.fadeCounters
  delete card.ageCounters
  delete card.floodCounters
  delete card.mireCounters
  delete card.isTransformed
  delete card.battlefieldTimestamp
  delete card.entryPower
  delete card.entryToughness
  // RV44: escape granted until end of turn to the card while it was in the graveyard (400.7).
  delete card.graveyardEscapeGrant
}

// A permanent that goes to a hand: its own card again (CL1: a copy; 400.7), without what it had on the battlefield.
export function clearBattlefieldState(card) {
  restoreSculptingSteelCopy(card)
  restoreAwakenedLandCharacteristics(card)
  revealMorphedCard(card)
  clearBattlefieldCountersAndMarks(card)
  delete card.miningCounters
  delete card.depletionCounters
  delete card.luckCounters
  delete card.chosenLandName
  delete card.goadedBySeatIds
  // TF3 (round 29): a battle's protector and defense, and a Siege's defeat (400.7).
  for (const field of ['battleProtectorSeatId', 'defenseCounters', 'showDefenseCounters', 'siegeDefeated', 'siegeDefeatTriggerOnStack']) delete card[field]
  delete card.staticControlEffects
  delete card.staticControlBaseSeatId
}

export function removeBattlefieldCard(seats, seat, cardIndex) {
  const cardId = seat.battlefieldCards[cardIndex]?.id
  if (cardIndex < 0 || !cardId) return null
  clearCardAttachments(seats, cardId)
  const [card] = seat.battlefieldCards.splice(cardIndex, 1)
  seat.battlefieldCount = seat.battlefieldCards.length
  // EK1: every move from the battlefield makes a new object (400.7).
  countBattlefieldExit(card)
  restoreSculptingSteelCopy(card)
  restoreAwakenedLandCharacteristics(card)
  revealMorphedCard(card)
  clearBattlefieldCountersAndMarks(card)
  delete card.exhaustUsedAbilityIndexes
  delete card.damagedTurnNumber
  delete card.noncombatDamagedTurnNumber
  delete card.hasDealtDamage
  delete card.shieldCounters
  delete card.shadowCounters
  delete card.indestructibleCounters
  delete card.permanentSubtypes
  delete card.landGrantedFirebendingUntilEndOfTurn
  delete card.cantPhaseOutLocks
  delete card.landGrantedTreasureTriggerTurnNumber
  delete card.miningCounters
  delete card.depletionCounters
  delete card.luckCounters
  delete card.chosenLandName
  delete card.sagaGrantedLandAbilities
  return card
}

export function removeCardFromSeat(seats, seat, cardId) {
  const libraryIndex = seat.mainDeck.findIndex((card) => card.id === cardId)
  if (libraryIndex >= 0) {
    const [card] = seat.mainDeck.splice(libraryIndex, 1)
    seat.deckCount = seat.mainDeck.length
    return card
  }

  const battlefieldIndex = seat.battlefieldCards.findIndex((card) => card.id === cardId)
  if (battlefieldIndex >= 0) return removeBattlefieldCard(seats, seat, battlefieldIndex)

  const handIndex = seat.handCards.findIndex((card) => card.id === cardId)
  if (handIndex >= 0) {
    seat.handCount = Math.max(0, seat.handCount - 1)
    return seat.handCards.splice(handIndex, 1)[0]
  }

  const graveyardIndex = seat.graveyardCards.findIndex((card) => card.id === cardId)
  if (graveyardIndex >= 0) {
    seat.graveyardCount = Math.max(0, seat.graveyardCount - 1)
    return seat.graveyardCards.splice(graveyardIndex, 1)[0]
  }

  const exileIndex = seat.exileCards.findIndex((card) => card.id === cardId)
  if (exileIndex >= 0) {
    seat.exileCount = Math.max(0, seat.exileCount - 1)
    const [card] = seat.exileCards.splice(exileIndex, 1)
    clearExileState(card)
    return card
  }

  for (const slot of ['commanderCard', 'partnerCommanderCard', 'companionCard']) {
    if (seat[slot]?.id === cardId) {
      const card = seat[slot]
      seat[slot] = null
      return card
    }
  }
  return null
}
