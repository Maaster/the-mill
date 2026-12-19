// Static registry of primitive operations. Contract tests derive from this
// registry; add each new primitive here.

import { assimilate } from './assimilate.mjs'
import { prepare, transform, flip, manifestExiled, turnExiledFaceUp, turnFaceDown, turnFaceUp } from './face-up.mjs'
import { animate } from './animate.mjs'
import { attach, unattach, attachToPlayer, auraFromGraveyardAttached } from './attach.mjs'
import {
  castCreatureFaceDown, discard, discardHand, draw, manifestTop, moveHandCards, putHandCreatureOntoBattlefield, putHandPermanent,
} from './cards.mjs'
import {
  addCounters, addPlayerCounters, chooseCounterKind, doubleCounters, grantEntryCounters, moveCounters, proliferate, putLastKnownCounters, removeCounters, removePlayerCounters,
} from './counters.mjs'
import { dealDamage, fight } from './damage.mjs'
import { addEnergy, addExperience, recordVote, tallyVotes, addRadCounters, addPoison, controlPlayerNextTurn, dayNight, endGame, exchangeAllZonesAndLife, exchangeControl, exchangeLife, extraTurn, gainControlWhileSource, giveControl, playerDesignation, restoreOwnerControl, resolveTimesifter, restrictCastingFromHandUntilSeatTurn, restrictPlayers, changeSpellCosts, castWithFlash, grantSpellKeywords, playerRuleForGame, grantLoyaltyRule, grantEmblemExilePlay, damageCantBePreventedThisTurn, setLife, speed, turnStructure, ringTempts } from './players.mjs'
import { moveExiledCardsToGraveyard, returnBoundGraveyardCardsToHand, exileUntilOpponentBecomesMonarch, blink, exileHandCard, exileFromLibrary, exilePermanent, exileTopForPlay, grantLinkedExilePlayPermission, grantPlayPermission, exileUntilSourceLeaves, moveLinkedExileCardToGraveyard, exileCardsNamedFromZones, grantCastingPermission, grantHideawayPlay, playExiledLand, moveLinkedExileToGraveyards, moveLinkedExileToLibraryBottom, returnExiledToBattlefield, returnLinkedExile, returnLinkedExileToHand, returnExiledCardToHand, collectEvidence, becomeForetold, grantEscape, bindPaidCostCards, exileSpellAsResolves } from './exile.mjs'
import { enterBlocking, enterAttacking, chooseUnblockedCombatDamage } from './combat.mjs'
// B28: secret numbers, the lowest mana value among chosen cards, vote counts.
import { appendBinding, bindLowestManaValue, countVotes, recordNumber, revealBound, revealNumbers, sumNumbers, markDiesExile, setGraveyardOrder } from './bindings-votes-and-graveyard.mjs'
import { landManaReplacementMark, landManaUntilEndOfTurn, stackSpellGainsKeywords, counter, exileSpellFromStack, returnSpellToHand, moveResolvingSpell, grantNextSpellCopy, grantNextSpellPermission, markSpellCountered, recordEntryChoice, setEventStackX, setSpellSunburst, putSpellIntoLibrary } from './stack.mjs'
// B31: a spell copy with set colors (Fork).
import { copySpellWithColors, payManaPlusX, removePlayerCountersUpTo } from './spell-copy-and-player-costs.mjs'
import { markLeaveBattlefieldExile, bindPermanents, addReplacement, grantActivated, grantTriggers, modify, protectPlayerFromEverything, orderReplacementEvents, collectEntry } from './effects.mjs'
import { libraryAuraAttached, discover, exileTopAndRecordNames, exileTopUntil, inspectLibrary, putTopOnBottom, clash, recordCardsRevealed, revealTopUntil, shuffle, shuffleGraveyard, shuffleGraveyardCardIntoLibrary, digResolve, putBottomCardIntoGraveyard, playLibraryLand } from './library.mjs'
import { flipCoin, grantNextDieDoubleD6, rollDie } from './dice.mjs'
import { bindCardName, bindCards, bindNumber, bindPlayer, bindRandomHandCard, useTurnLimit, recordEntryNumber } from './numbers.mjs'
import { exileGraveyard, exileGraveyardCard, exileGraveyardBottom, moveGraveyardCard, moveTopGraveyardCard, moveGraveyardCardToHand, returnCreatureFromGraveyard, returnGraveyardCardToHand, moveChosenGraveyardCard, returnPermanentFromGraveyard, moveAllCards, scheduleGraveyardReturn, grantGraveyardCast, grantFlashback } from './graveyard.mjs'
import { addMana, payMana } from './mana.mjs'
import {
  copyActivatedAbilitiesFromExiledCard, copyArtifactAsToken, copyLinkedSpell, copyRandomNonlandFromGraveyard,
  copySpellCard, copySpell, copyStackObject,
  createCardCopyToken, createGraveyardCopyToken, createLostPlayerCopies, createTokenCopy,
} from './copies.mjs'
import {
  becomeCopyUntilEndOfTurn,
  copyGrantingEquipment,
  millWithPlayPermission,
  putSourceFromHand,
  returnFromGraveyardToBattlefield,
} from './entries.mjs'
import { createKeywordCopyToken } from './keyword-copies.mjs'
import { changeTargets } from './change-targets.mjs'
import { becomeCopy } from './become-copy.mjs'
import { mark } from './marks.mjs'
import { mill } from './mill.mjs'
import { gainLife, loseLife } from './life.mjs'
import {
  combatRequirement,
  designate,
  gainClassLevel,
  destroy,
  gainControlUntilEndOfTurn,
  move,
  phaseOut,
  preventUntap,
  removeFromCombat,
  returnAttachedAuras,
  sacrifice,
  scheduleAtEndStep,
  suspect,
  tap,
  unlockDoor,
  untap,
} from './permanents.mjs'
import { searchLibrary } from './search.mjs'
import { addDamageReplacement, preventAllDamage, preventDamage, preventDamageThisTurn, redirectDamage, regenerate } from './shields.mjs'
import { emptyManaPool, setStackSpellColors, sweepStack } from './stack-and-mana-pool.mjs'
import { addEntryCounters, becomeBlocked, noteOnSource } from '../combat-and-notes.mjs'
import { createAttachedToken, createTokens, spendSourceCountersForTokens } from './tokens.mjs'
import { resolveLibraryCardPiles, selectOppositeCardPile, splitCardBindings } from './piles.mjs'
import { changeExiledTimeCounters, suspendExiledCard } from './time-counters.mjs'
import { chooseOutsideGame, grantOutsideGamePlay, learn, moveOutsideGameCards } from './sideboard.mjs'
import { addTickets, putSticker } from './stickers.mjs'
import { claimAttractionPrize, ferrisWheelPhaseOut, galleryOfLegendsToken, memoryTestExile, memoryTestVisit, myraImprintAttraction, openAttraction, pushYourLuckReveal, rollToVisitAttractions } from './attractions.mjs'
import { startSubgame } from './subgames.mjs'
import { assembleContraption, moveCrankCounter, reassembleContraption } from './contraptions.mjs'
import { augmentHost } from './augment.mjs'
import { chaosEnsues, planeswalk, poolsOfBecomingChaos, rollPlanarDie, setPlanarPlayerChoice, setPlanarRule } from './planechase.mjs'
import {
  achHansRunSearch,
  baronVonCountDecrement,
  burningCinderEndStep,
  burningCinderTap,
  checksAndBalancesTrigger,
  chooseMagicWord,
  decisionsDecisions,
  freeForAllUpkeep,
  freeRangeChickenCheck,
  gerrymanderLands,
  giantFanMoveCounter,
  goToJailUpkeep,
  ricochetTrigger,
  taintedMonkeyCheck,
  taintedMonkeyMill,
  urzasHotTubSearch,
  waterGunBalloonCast,
} from './unset-mechanics.mjs'
import {
  changeAnyStackTargets,
  counterSpellsByBoundNames,
  flipCoinsUntilBothHeads,
  linkExiledToTokens,
  meld,
  offerCastNotedCardCopy,
  putExiledCardOnLibraryBottom,
  putMagarPuppet,
  setNextEnteringAsCopy,
} from './meld-and-facedown.mjs'
import { DOMAIN_OPS } from './domains/index.mjs'

const OPERATIONS = [
  turnFaceUp, turnFaceDown, turnExiledFaceUp, manifestExiled,
  changeAnyStackTargets, counterSpellsByBoundNames, linkExiledToTokens, offerCastNotedCardCopy, putMagarPuppet, setNextEnteringAsCopy,
  meld, flipCoinsUntilBothHeads, putExiledCardOnLibraryBottom,
  addCounters, addPlayerCounters, assimilate, flipCoin, addEnergy, addExperience, addMana, addPoison, addRadCounters, payMana, addReplacement, grantActivated, grantTriggers, protectPlayerFromEverything,
  animate, attach, unattach, attachToPlayer, auraFromGraveyardAttached, becomeCopy, becomeCopyUntilEndOfTurn, changeTargets,
  blink, castCreatureFaceDown, combatRequirement, controlPlayerNextTurn, copyArtifactAsToken, copyGrantingEquipment,
  copyLinkedSpell, copyRandomNonlandFromGraveyard, copySpellCard, copySpell,
  copyStackObject, counter, exileSpellFromStack, returnSpellToHand, moveResolvingSpell, createAttachedToken, createCardCopyToken, createGraveyardCopyToken,
  resolveLibraryCardPiles, selectOppositeCardPile, splitCardBindings,
  copyActivatedAbilitiesFromExiledCard,
  createKeywordCopyToken,
  createTokenCopy, createLostPlayerCopies, createTokens, spendSourceCountersForTokens, recordEntryNumber, dayNight, dealDamage, designate, gainClassLevel, destroy, discard, discardHand, discover,
  doubleCounters, draw, endGame, exchangeAllZonesAndLife, exchangeControl, exchangeLife, exileHandCard, exileFromLibrary, exileTopAndRecordNames, exileGraveyard,
  exileCardsNamedFromZones, exileGraveyardCard, exileGraveyardBottom, exilePermanent, exileTopForPlay, exileTopUntil, exileUntilSourceLeaves, extraTurn, fight,
  moveLinkedExileCardToGraveyard,
  gainControlUntilEndOfTurn, gainControlWhileSource, gainLife, giveControl, grantCastingPermission,
  grantLinkedExilePlayPermission, grantPlayPermission,
  grantHideawayPlay, playExiledLand, grantNextSpellCopy, grantNextSpellPermission, inspectLibrary, loseLife, mark,
  mill, millWithPlayPermission, modify, move, moveChosenGraveyardCard, grantGraveyardCast, grantFlashback, moveGraveyardCard, moveTopGraveyardCard,
  moveGraveyardCardToHand,
  moveLinkedExileToGraveyards, moveLinkedExileToLibraryBottom, phaseOut, playerDesignation, preventAllDamage, preventDamage, preventDamageThisTurn, redirectDamage, addDamageReplacement, preventUntap, proliferate,
  manifestTop, moveHandCards, putHandCreatureOntoBattlefield, putHandPermanent, putSourceFromHand, putTopOnBottom, putBottomCardIntoGraveyard, playLibraryLand, clash, recordEntryChoice,
  recordCardsRevealed, regenerate, removeCounters, moveCounters, putLastKnownCounters, chooseCounterKind, grantEntryCounters, removeFromCombat, removePlayerCounters, restoreOwnerControl, resolveTimesifter,
  restrictCastingFromHandUntilSeatTurn, restrictPlayers, changeSpellCosts, castWithFlash, grantSpellKeywords, playerRuleForGame, damageCantBePreventedThisTurn, returnAttachedAuras, returnCreatureFromGraveyard, returnExiledToBattlefield,
  returnFromGraveyardToBattlefield, returnGraveyardCardToHand, returnLinkedExile, returnLinkedExileToHand, returnExiledCardToHand,
  returnPermanentFromGraveyard, moveAllCards, rollDie, grantNextDieDoubleD6, rollPlanarDie, planeswalk, chaosEnsues, poolsOfBecomingChaos, setPlanarRule, setPlanarPlayerChoice, sacrifice, scheduleAtEndStep, scheduleGraveyardReturn, searchLibrary,
  setEventStackX, setLife, setSpellSunburst, markSpellCountered, shuffle, shuffleGraveyard, shuffleGraveyardCardIntoLibrary, digResolve, speed, tap,
  turnStructure, unlockDoor, untap, orderReplacementEvents, chooseUnblockedCombatDamage, bindNumber, collectEntry, bindPlayer, bindRandomHandCard, bindCards, bindCardName, bindPermanents, useTurnLimit, revealTopUntil,
  ringTempts, suspect, prepare, transform, flip, enterAttacking,
  // O19: exiled cards into graveyards; the tally of votes for objects.
  moveExiledCardsToGraveyard, returnBoundGraveyardCardsToHand, tallyVotes, recordVote,
  // SU1: time counters on a card in exile.
  changeExiledTimeCounters, suspendExiledCard,
  // A13: exile until an opponent becomes the monarch.
  exileUntilOpponentBecomesMonarch,
  enterBlocking,
  recordNumber, revealNumbers, revealBound, bindLowestManaValue, countVotes, appendBinding, sumNumbers, markDiesExile, setGraveyardOrder,
  landManaUntilEndOfTurn, stackSpellGainsKeywords, landManaReplacementMark,
  copySpellWithColors, removePlayerCountersUpTo, payManaPlusX,
  // A10: stack sweeps, stack spell color changes, and emptying mana pools.
  emptyManaPool, sweepStack, setStackSpellColors,
  // B25: a spell on its owner's choice of the top or bottom of their library.
  putSpellIntoLibrary,
  // B18: the permanent is exiled if it would leave the battlefield.
  markLeaveBattlefieldExile,
  // B18: an Aura card from the library onto the battlefield attached to a permanent.
  libraryAuraAttached,
  becomeBlocked, addEntryCounters, noteOnSource,
  // B24: collect evidence as an effect; a card becomes foretold.
  collectEvidence, becomeForetold, grantEscape, bindPaidCostCards, exileSpellAsResolves,
  // Sideboard / outside-the-game wishes and Learn.
  chooseOutsideGame, moveOutsideGameCards, grantOutsideGamePlay, learn,
  // Tickets (#384) and Stickers (#383).
  addTickets, putSticker,
  // Attractions (#385, #407).
  openAttraction, rollToVisitAttractions, claimAttractionPrize, ferrisWheelPhaseOut, myraImprintAttraction,
  memoryTestExile, memoryTestVisit, pushYourLuckReveal, galleryOfLegendsToken,
  // Subgames (#387).
  startSubgame,
  // Silver-bordered / Acorn: Contraptions & Host/Augment (#386).
  assembleContraption, moveCrankCounter, reassembleContraption, augmentHost,
  // Silver-bordered / Acorn: Word, letter, numeral, die, and zone Un-set operations (#408).
  chooseMagicWord, achHansRunSearch, baronVonCountDecrement, burningCinderTap, burningCinderEndStep,
  checksAndBalancesTrigger, decisionsDecisions, freeForAllUpkeep, freeRangeChickenCheck, gerrymanderLands,
  giantFanMoveCounter, goToJailUpkeep, ricochetTrigger, taintedMonkeyMill, taintedMonkeyCheck,
  urzasHotTubSearch, waterGunBalloonCast,
  // Loyalty activation rules & emblem exile-play permissions.
  grantLoyaltyRule, grantEmblemExilePlay,
  // Domain-organized effect operations (combat, zones, layers, choices, mana, triggers, tokens, stack).
  ...DOMAIN_OPS,
]

export const OPERATION_REGISTRY = new Map()
for (const operation of OPERATIONS) {
  if (OPERATION_REGISTRY.has(operation.op)) {
    throw new Error(`Duplicate effect operation registration: ${operation.op}`)
  }
  OPERATION_REGISTRY.set(operation.op, operation)
}
