// Activated keyword abilities (equip, crew, saddle, unearth, encore, cycling-adjacent,
// ninjutsu, foretell, plot, suspend, embalm, eternalize, outlast, boast, exhaust,
// power-up, forecast, specialize, etc.) — registry dispatcher.

import { findBattlefieldCard, hasLostAllAbilities } from './rules-characteristics.mjs'
import { cardHasRule, getCardKeywordAbilitySummary, getPlayerStatics } from './card-rules.mjs'
import { plotLibraryTopCard } from './engine/exile-and-escape-helpers.mjs'
import { hasSplitSecondOnStack } from './engine/domains/casting-and-spells.mjs'
import { hasCantActivateGraveyardAbilities, isAbeyanceLocked } from './engine/domains/zone-statics-and-locks.mjs'
import { isGraveyardAbilitiesRemoved } from './engine/domains/ability-grants-and-emblems.mjs'
import { BATTLEFIELD_COUNTER_AND_FORM_HANDLERS } from './rules-keyword-activations/battlefield-counter-and-form.mjs'
import { ATTACHMENT_AND_CREW_HANDLERS } from './rules-keyword-activations/attachment-and-crew.mjs'
import { GRAVEYARD_KEYWORD_HANDLERS } from './rules-keyword-activations/graveyard-keywords.mjs'
import { HAND_AND_COMMAND_KEYWORD_HANDLERS } from './rules-keyword-activations/hand-and-command-keywords.mjs'
import { resetMandatoryLoopTracker } from './engine/mandatory-loop-detector.mjs'

export const KEYWORD_ABILITY_SOURCE_ZONES = Object.freeze({
  adapt: 'battlefield',
  monstrosity: 'battlefield',
  outlast: 'battlefield',
  equip: 'battlefield',
  auraSwap: 'battlefield',
  reconfigure: 'battlefield',
  crew: 'battlefield',
  saddle: 'battlefield',
  craft: 'battlefield',
  clue: 'battlefield',
  blood: 'battlefield',
  scavenge: 'graveyard',
  reinforce: 'hand',
  unearth: 'graveyard',
  encore: 'graveyard',
  regenerate: 'battlefield',
  boast: 'battlefield',
  fortify: 'battlefield',
  transfigure: 'battlefield',
  transmute: 'hand',
  channel: 'hand',
  embalm: 'graveyard',
  eternalize: 'graveyard',
  morph: 'battlefield',
  disguise: 'battlefield',
  turnFaceUp: 'battlefield',
  exhaust: 'battlefield',
  ninjutsu: 'hand',
  commanderNinjutsu: 'commander',
  foretell: 'hand',
  plot: 'hand',
  suspend: 'hand',
  station: 'battlefield',
  levelUp: 'battlefield',
  powerUp: 'battlefield',
  augment: 'hand',
  forecast: 'hand',
  specialize: 'battlefield',
})

export const KEYWORD_ACTIVATION_HANDLERS = Object.freeze({
  ...BATTLEFIELD_COUNTER_AND_FORM_HANDLERS,
  ...ATTACHMENT_AND_CREW_HANDLERS,
  ...GRAVEYARD_KEYWORD_HANDLERS,
  ...HAND_AND_COMMAND_KEYWORD_HANDLERS,
})

export function activateKeywordAbility(
  seats,
  turnState,
  actorSeatId,
  cardId,
  abilityName,
  targetCardId,
  triggerDefinitions = [],
  crewCardIds = [],
  exhaustAbilityIndex,
  costCardIds = [],
  discardCardId,
  specializeColor,
  keywordCostIndex,
  equipCounterType,
  exhaustXValue,
  targetSeatId,
  targetSeatIds,
  targetGroups,
  askTargetGroups,
) {
  if (!turnState.rulesEnabled || turnState.gameOver) {
    return { ok: false, error: 'Keyword abilities cannot be activated right now.' }
  }
  if (turnState.pendingKeywordChoice) return { ok: false, error: 'Resolve the pending keyword choice first.' }
  if (seats.some((item) => item.pendingLandcycling)) {
    return { ok: false, error: 'Resolve the pending typecycling choice before taking another action.' }
  }
  if (!Object.hasOwn(KEYWORD_ABILITY_SOURCE_ZONES, abilityName)) {
    return { ok: false, error: 'That keyword ability is not supported.' }
  }
  if (turnState.prioritySeatId !== actorSeatId) {
    return { ok: false, error: 'Only the player with priority can activate an ability.' }
  }
  const seat = seats.find((item) => item.id === actorSeatId && item.resumeToken && !item.isEliminated)
  if (!seat) return { ok: false, error: 'Only a player still in the game can activate an ability.' }
  if (turnState.pendingWardPayment
    || seats.some((item) => item.pendingMadness)
    || seats.some((item) => item.pendingCascade?.keywordCascade)) {
    return { ok: false, error: 'Resolve the pending choice before activating an ability.' }
  }
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade) {
    return { ok: false, error: 'Resolve your current library choice before activating an ability.' }
  }
  // Foretelling and turning a permanent face up are special actions, which split second allows (702.61b, 116.2).
  if (!['morph', 'disguise', 'turnFaceUp', 'foretell'].includes(abilityName) && hasSplitSecondOnStack(seats, turnState)) {
    return { ok: false, error: 'An ability cannot be activated while a spell with split second is on the stack.' }
  }
  const sourceZone = KEYWORD_ABILITY_SOURCE_ZONES[abilityName]
  const source = sourceZone === 'battlefield'
    ? findBattlefieldCard(seats, cardId)
    : null
  const card = sourceZone === 'battlefield'
    ? source?.card
    : sourceZone === 'graveyard'
      ? seat.graveyardCards?.find((item) => item.id === cardId)
      : sourceZone === 'commander'
        ? (seat.commanderCard?.id === cardId
          ? seat.commanderCard
          : (seat.partnerCommanderCard?.id === cardId ? seat.partnerCommanderCard : null))
      : seat.handCards?.find((item) => item.id === cardId)
        // B24: "You may plot nonland cards from the top of your library" (`playerEffect.plotFromLibraryTop`).
        ?? (abilityName === 'plot' ? plotLibraryTopCard(getPlayerStatics(seats, turnState, actorSeatId), seat, cardId) : null)
  if (!card || (source && source.seat.id !== actorSeatId)) {
    return { ok: false, error: `That card is not available in your ${sourceZone}.` }
  }
  if (source && Number.isSafeInteger(card.activatedAbilitiesDisabledTurnNumber)
    && card.activatedAbilitiesDisabledTurnNumber === turnState.turnNumber) {
    return { ok: false, error: 'That permanent cannot activate abilities this turn.' }
  }
  if (source && (card.abilitiesSuppressedWhileSourceTappedCardIds ?? []).some((sourceCardId) =>
    findBattlefieldCard(seats, sourceCardId)?.card.rotation === 90)) {
    return { ok: false, error: 'That permanent has no abilities while its suppressor remains tapped.' }
  }
  if (source && hasLostAllAbilities(card, seats, turnState)) {
    return { ok: false, error: 'That permanent has lost all its abilities.' }
  }
  // P6.3D / P6.5E: Yixlid Jailer / Ashes of the Abhorrent.
  if (sourceZone === 'graveyard' && (isGraveyardAbilitiesRemoved(seats, turnState, { cardHasRule, hasLostAllAbilities })
    || hasCantActivateGraveyardAbilities(seats, turnState, { cardHasRule, hasLostAllAbilities }))) {
    return { ok: false, error: 'Abilities of cards in graveyards cannot be activated.' }
  }
  // P6.5E (Abeyance): target player can't activate non-mana abilities this turn.
  if (isAbeyanceLocked(turnState, actorSeatId)) {
    return { ok: false, error: 'Abeyance prevents you from activating abilities that aren\'t mana abilities this turn.' }
  }
  const disabledUntilNextTurn = source && card.activatedAbilitiesDisabledUntilNextTurn
  if (disabledUntilNextTurn
    && turnState.turnNumber > disabledUntilNextTurn.turnNumber
    && turnState.activeSeatId === disabledUntilNextTurn.controllerSeatId) {
    delete card.activatedAbilitiesDisabledUntilNextTurn
  } else if (disabledUntilNextTurn) {
    return { ok: false, error: 'That permanent cannot activate abilities until its controller’s next turn.' }
  }
  const keywordAbilities = getCardKeywordAbilitySummary(card, seats, turnState)
  const handler = KEYWORD_ACTIVATION_HANDLERS[abilityName]
  if (!handler) return { ok: false, error: 'That keyword ability is not supported.' }
  const res = handler({
    seats,
    turnState,
    actorSeatId,
    seat,
    cardId,
    abilityName,
    sourceZone,
    source,
    card,
    keywordAbilities,
    targetCardId,
    triggerDefinitions,
    crewCardIds,
    exhaustAbilityIndex,
    costCardIds,
    discardCardId,
    specializeColor,
    keywordCostIndex,
    equipCounterType,
    exhaustXValue,
    targetSeatId,
    targetSeatIds,
    targetGroups,
    askTargetGroups,
  })
  if (res?.ok) resetMandatoryLoopTracker(turnState)
  return res
}
