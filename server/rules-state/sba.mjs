import { syncPreparedCopies } from '../faces/prepared.mjs'
import { syncTransformedFaces } from '../faces/transform.mjs'
import { applyStaticControlEffects } from './control-effects.mjs'
import { returnCardsLinkedToDepartedSources } from './lki-and-attachments.mjs'
import { collectGraveyardEntryCandidates, holdChosenGraveyardReplacements } from './graveyard-moves.mjs'
import { checkAndFinishSubgameIfOver } from '../engine/subgames.mjs'
import { recordEliminationWave } from '../engine/player-stats.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../rules-characteristics.mjs'
import { collectDyingCreatureReplacements } from './replacements.mjs'
import { checkPermanentStateBasedActions } from './sba-permanents.mjs'
import { checkAttachmentAndRoleStateBasedActions, cleanupNonBattlefieldZonesAndCopies } from './sba-attachments-and-roles.mjs'
import { checkPlayerLossStateBasedActions, checkPostLoopDesignationsAndLegendRule } from './sba-designations-and-counters.mjs'

export function completeSbaDiesReplacement(seats, turnState, bindings = {}) {
  const orders = bindings.replacementOrders ?? {}
  const cardIds = Array.isArray(bindings.replacementContext?.cardIds)
    ? bindings.replacementContext.cardIds
    : Object.keys(orders)
  const chosenMap = new Map()
  for (const cardId of cardIds) {
    const found = findBattlefieldCard(seats, cardId)
    if (!found) continue
    const characteristics = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
    const candidates = isCreature(found.card, characteristics)
      ? collectDyingCreatureReplacements(seats, turnState, found.card, found.seat)
      : collectGraveyardEntryCandidates(seats, turnState, found.card, 'battlefield')
    if (candidates.length === 0) continue
    const chosenId = Array.isArray(orders[String(cardId)]) ? orders[String(cardId)][0] : undefined
    const selected = candidates.find((candidate) => candidate.id === chosenId) ?? candidates[0]
    chosenMap.set(cardId, selected)
  }
  const release = holdChosenGraveyardReplacements(turnState, chosenMap, seats)
  try {
    return performStateBasedActions(seats, turnState)
  } finally {
    release()
  }
}

export function performStateBasedActions(seats, turnState) {
  const events = []
  cleanupNonBattlefieldZonesAndCopies(seats, turnState, events)
  const destroyedCards = []
  const eliminatedSeatIds = []
  const umbraArmorAuraIds = new Set()
  const maxPasses = seats.reduce((total, seat) => total + seat.battlefieldCards.length, seats.length) + 1
  let changed = true
  let passes = 0

  // SC2: "you control enchanted creature", applied as the state is checked.
  events.push(...applyStaticControlEffects(seats, turnState))
  syncPreparedCopies(seats, turnState)
  syncTransformedFaces(seats)
  sbaLoop: while (changed && passes < maxPasses) {
    changed = false
    passes += 1
    events.push(...returnCardsLinkedToDepartedSources(seats))
    const permResult = checkPermanentStateBasedActions({
      seats,
      turnState,
      events,
      destroyedCards,
      umbraArmorAuraIds,
    })
    if (permResult.changed) changed = true
    if (permResult.breakLoop) break sbaLoop

    const attachmentResult = checkAttachmentAndRoleStateBasedActions({
      seats,
      turnState,
      events,
      destroyedCards,
      umbraArmorAuraIds,
    })
    if (attachmentResult.changed) changed = true

    const lossResult = checkPlayerLossStateBasedActions({
      seats,
      turnState,
      events,
      eliminatedSeatIds,
    })
    if (lossResult.changed) changed = true
    if (lossResult.breakLoop) break sbaLoop

    const controlEvents = applyStaticControlEffects(seats, turnState)
    if (controlEvents.length > 0) {
      events.push(...controlEvents)
      changed = true
    }
  }

  events.push(...applyStaticControlEffects(seats, turnState))

  checkPostLoopDesignationsAndLegendRule({
    seats,
    turnState,
    events,
    eliminatedSeatIds,
  })
  // CR 730.5: If an active subgame has ended (<= 1 participant left), restore
  // the parent game and apply the subgame's main-game outcome instead of ending the match.
  if (checkAndFinishSubgameIfOver(seats, turnState, events)) {
    return {
      destroyedCards,
      eliminatedSeatIds,
      events,
      gameOver: false,
      winnerSeatId: null,
    }
  }
  if (eliminatedSeatIds.length > 0) {
    recordEliminationWave(turnState, eliminatedSeatIds)
  }
  const remainingPlayers = seats.filter((seat) => seat.resumeToken && !seat.isEliminated)
  const hasEliminatedPlayer = seats.some((seat) => seat.isEliminated)
  const gameOver = hasEliminatedPlayer && remainingPlayers.length <= 1
  return {
    destroyedCards,
    eliminatedSeatIds,
    events,
    gameOver,
    winnerSeatId: gameOver && remainingPlayers.length === 1 ? remainingPlayers[0].id : null,
  }
}

