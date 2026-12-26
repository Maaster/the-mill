import { findBattlefieldSlot } from '../../table/battlefield-layout.mjs'
import {
  cardHasRule,
  getBattlefieldTriggeredAbilities,
  getCardAdventureSpellDefinition,
  getCardRuleDefinition,
  getCardSpellDefinition,
} from '../../card-rules.mjs'
import { castSourceLabel, clientCastOptions, clientCastTargets, findCastCard, findKeywordAbilityCard } from '../../rules-casting/client-cast.mjs'
import { assignCamouflagePiles } from '../../combat-rules.mjs'
import { getSeatSideboardCards } from '../../engine/sideboard.mjs'
import { getRoomDoorFaces } from '../../faces/room-rules.mjs'
import {
  activateGuardianAngelAction,
  activateKeywordAbility,
  activateLandAbility,
  activateManaAbility,
  castCompanion,
  castSpell,
  cycleCard,
  discardCirclingVultures,
  discardMadnessCard,
  getEffectCastOfferZone,
  payQuenchableFireUpkeep,
  paySearchLockExemption,
  performStateBasedActions,
  playBasicLand,
  queueTriggeredAbilities,
} from '../../rules-engine.mjs'
import { withTriggeredManaChoice } from '../../rules-mana/triggered-mana.mjs'
import { respond } from './session-and-deck-handlers.mjs'

export function registerCastingAndAbilityHandlers(socket, ctx) {
  const { seats, log } = ctx

  const applySpecialActionSba = (turnState) => {
    const sba = performStateBasedActions(seats, turnState)
    if (sba?.gameOver) {
      turnState.gameOver = true
      turnState.winnerSeatId = sba.winnerSeatId
      turnState.step = null
      turnState.activeSeatId = null
      turnState.prioritySeatId = null
      turnState.stack = []
    }
    for (const seatId of sba?.eliminatedSeatIds ?? []) {
      const eliminated = seats.find((item) => item.id === seatId)
      log.appendGameLogEntry(`${log.getGameLogPlayerName(eliminated)} lost the game.`, 'card')
    }
    return sba
  }

  const handleTapLandForMana = (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'activating a mana ability')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    const undoSnapshot = ctx.captureUndoSnapshot?.(seat, 'Tap land')
    const response = withTriggeredManaChoice(turnState, payload?.triggeredManaColors, () => activateManaAbility(
      seats,
      turnState,
      seat.id,
      payload?.cardId,
      payload?.manaColor,
      payload?.manaOptionIndex,
      payload?.manaAmount,
      payload?.tappedCreatureCardId,
      payload?.sacrificeCardId,
      payload?.graveyardCardIds,
      payload?.manaColors,
      payload?.creatureType,
    ))
    if (!response.ok) return respond(acknowledge, response)
    // Its damage or life-gain effect needs a replacement choice (rule 616.1).
    if (response.pendingReplacementOrder) {
      log.appendGameLogEntry(`${log.getGameLogPlayerName(seat)} tapped ${response.cardName} for mana; choose how to apply the replacement effects.`, 'card')
      ctx.commitUndoSnapshot?.(undoSnapshot)
      ctx.broadcastTable()
      return respond(acknowledge, response)
    }
    const events = response.events ?? []
    response.queuedTriggerCount = events.length > 0
      ? queueTriggeredAbilities(
        seats,
        turnState,
        events,
        getBattlefieldTriggeredAbilities(seats, events, turnState),
      )
      : 0
    for (const seatId of response.stateBasedActions?.eliminatedSeatIds ?? []) {
      const eliminated = seats.find((item) => item.id === seatId)
      log.appendGameLogEntry(`${log.getGameLogPlayerName(eliminated)} lost the game.`, 'card')
    }
    if (response.pendingPayment) {
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seat)} activated ${response.cardName}; players may pay {1} to prevent its mana.`,
        'card',
      )
    } else {
      const manaColors = response.manaColors ?? (response.manaColor ? [response.manaColor] : [])
      const colorLabels = manaColors.map((color) => color[0].toUpperCase() + color.slice(1))
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seat)} tapped ${response.cardName} for ${colorLabels.join(' and ')} mana${response.lifePaid ? `, paying ${response.lifePaid} life` : ''}${response.damageAmount ? ` and taking ${response.damageAmount} damage` : ''}.`,
        'card',
      )
    }
    ctx.commitUndoSnapshot?.(undoSnapshot)
    ctx.broadcastTable()
    respond(acknowledge, response)
  }
  socket.on('tap-land-for-mana', handleTapLandForMana)

  socket.on('activate-land-ability', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'activating a land ability')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    const undoSnapshot = ctx.captureUndoSnapshot?.(seat, 'Activate land ability')
    const response = withTriggeredManaChoice(turnState, payload?.triggeredManaColors, () => activateLandAbility(
      seats,
      turnState,
      seat.id,
      payload?.cardId,
      payload?.abilityIndex,
      payload?.targetCardId,
      payload?.xValue,
      payload?.targetSeatId,
      payload?.discardCardId,
      payload?.graveyardCardId,
      payload?.sacrificeCreatureCardId,
      payload?.sacrificeLandCardId,
      payload?.graveyardCostCardIds,
      payload?.additionalPermanentCostCardIds,
      payload?.secondTargetCardId,
      payload?.targetStackObjectId,
      payload?.manaColor,
      payload?.manaColors,
      payload?.hybridManaPayments,
      payload?.targetCardIds,
      payload?.selectedTargetSeatIds,
      payload?.damageTargetSeatId,
      payload?.discardCardIds,
      payload?.chosenCardName,
      payload?.chosenDamageSourceCardId,
      payload?.secondTargetCounterRemovals,
      payload?.modeChoiceId,
      payload?.targetDivisions,
      payload?.costPayments,
      payload?.sourceCounterRemovals,
      payload?.targetGroups,
      payload?.askTargetGroups,
    ))
    if (!response.ok) return respond(acknowledge, response)
    const events = [
      ...(response.events ?? []),
      ...(response.event ? [response.event] : []),
    ]
    response.queuedTriggerCount = queueTriggeredAbilities(
      seats,
      turnState,
      events,
      getBattlefieldTriggeredAbilities(seats, events, turnState),
    )
    if (response.destination) {
      log.recordCardMove(seat, response.cardName, 'battlefield', response.destination)
    }
    seat.priorityPassTarget = null
    log.appendGameLogEntry(
      response.destination
        ? `${log.getGameLogPlayerName(seat)} sacrificed ${response.cardName} to ${response.ability}.`
        : `${log.getGameLogPlayerName(seat)} activated ${response.cardName}'s ${response.ability}.`,
      'card',
    )
    ctx.commitUndoSnapshot?.(undoSnapshot)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  const handlePlayLand = (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'playing a land')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    if (payload?.sourceZone !== undefined
      && !['hand', 'graveyard', 'mayhem', 'landImpulse', 'ubaMask', 'tabletDiscovery', 'libraryTop', 'sideboard'].includes(payload.sourceZone)) {
      return respond(acknowledge, { ok: false, error: 'That land cannot be played from the selected zone.' })
    }
    const sourceZone = payload?.sourceZone === 'mayhem'
      ? 'graveyard'
      : payload?.sourceZone ?? 'hand'
    const sourceCards = sourceZone === 'graveyard' || sourceZone === 'tabletDiscovery'
      ? seat.graveyardCards
      : sourceZone === 'landImpulse'
        ? [seat, ...seats.filter((other) => other !== seat)].flatMap((owner) => owner.exileCards ?? [])
        : sourceZone === 'ubaMask'
          ? seat.exileCards
          : sourceZone === 'libraryTop'
            ? seat.mainDeck
            : sourceZone === 'sideboard'
              ? getSeatSideboardCards(seat)
              : seat.handCards
    const card = sourceCards.find((item) => item.id === payload?.cardId)
    const creatureTypeChoiceError = card && ctx.getCreatureTypeChoiceError(card, payload)
    if (creatureTypeChoiceError) {
      return respond(acknowledge, { ok: false, error: creatureTypeChoiceError })
    }
    const defaultPos = (typeof payload?.x !== 'number' || typeof payload?.y !== 'number') && card
      ? findBattlefieldSlot(seat, card)
      : null
    const undoSnapshot = ctx.captureUndoSnapshot?.(seat, card?.name ? `Play ${card.name}` : 'Play land')
    const response = playBasicLand(seats, ctx.getTurnState(), seat.id, payload?.cardId, {
      ...payload,
      ...(defaultPos ? { x: defaultPos.x, y: defaultPos.y } : {}),
      sourceZone,
    })
    if (!response.ok) return respond(acknowledge, response)
    response.queuedTriggerCount = response.destination === 'graveyard'
      ? 0
      : ctx.queueLandEntryTriggers(
        seat,
        response.cardId,
        response.events ?? [],
        response.sourceZone ?? 'hand',
      )
    log.recordCardMove(
      seat,
      response.cardName,
      response.sourceZone === 'tabletDiscovery' ? 'graveyard' : response.sourceZone ?? 'hand',
      response.destination === 'graveyard' ? 'graveyard' : 'battlefield',
    )
    if (response.exiledCardName) {
      log.recordCardMove(seat, response.exiledCardName, 'hand', 'exile')
    }
    seat.priorityPassTarget = null
    log.appendGameLogEntry(response.enteredWithLuckCounter
      ? `${log.getGameLogPlayerName(seat)} began the game with ${response.cardName} and exiled ${response.exiledCardName}.`
      : response.destination === 'graveyard'
        ? `${log.getGameLogPlayerName(seat)} attempted to play ${response.cardName}, which was put into their graveyard.`
        : `${log.getGameLogPlayerName(seat)} played ${response.cardName}${response.revealedCardName
          ? `, revealing ${response.revealedCardName}`
          : ''}${response.sacrificedCards?.length
          ? `, sacrificing ${response.sacrificedCards.join(' and ')}`
          : ''}.`,
    'card')
    ctx.commitUndoSnapshot?.(undoSnapshot)
    ctx.broadcastTable()
    respond(acknowledge, response)
  }
  socket.on('play-land', handlePlayLand)

  socket.on('cast-rule-spell', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'casting a spell')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    const sourceZone = payload?.sourceZone ?? 'hand'
    // A card an effect offers is cast from wherever the offer lists it.
    const offeredZone = getEffectCastOfferZone(turnState, seat.id, sourceZone, payload?.cardId)
    const card = findCastCard(seats, turnState, seat, sourceZone, payload?.cardId)
    if (!card || card.id !== payload?.cardId) {
      return respond(acknowledge, { ok: false, error: 'That card is not available to cast from the selected zone.' })
    }
    const roomFaces = getRoomDoorFaces(card)
    const roomDoorIndex = payload?.roomDoorIndex
    if (roomFaces && (!Number.isSafeInteger(roomDoorIndex)
      || roomDoorIndex < 0 || roomDoorIndex >= roomFaces.length)) {
      return respond(acknowledge, {
        ok: false,
        error: 'Choose one of the Room doors before casting this card.',
      })
    }
    const adventureFaceIndex = payload?.adventureFaceIndex
    // A split card: the half to cast (castSpell checks it against the card).
    const splitFaceIndex = payload?.splitFaceIndex === 0 || payload?.splitFaceIndex === 1 ? payload.splitFaceIndex : undefined
    const definition = adventureFaceIndex === undefined
      ? getCardSpellDefinition(card, roomFaces ? roomDoorIndex : splitFaceIndex)
      : getCardAdventureSpellDefinition(card, adventureFaceIndex)
    if (!definition) return respond(acknowledge, { ok: false, error: 'This card does not have a rules definition yet.' })

    const undoSnapshot = ctx.captureUndoSnapshot?.(seat, card.name ? `Cast ${card.name}` : 'Cast spell')
    const response = castSpell(
      seats,
      turnState,
      seat.id,
      card.id,
      definition,
      clientCastTargets(payload),
      getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone, roomDoorIndex, adventureFaceIndex, splitFaceIndex },
    )
    if (!response.ok) return respond(acknowledge, response)
    const sourceLabel = sourceZone === 'effect' ? offeredZone : castSourceLabel(sourceZone)
    log.recordCardMove(seat, response.faceDownCast ? 'Face-down card' : card.name, sourceLabel, 'stack')
    for (const move of response.additionalCostMoves ?? []) {
      log.recordCardMove(seat, move.cardName, move.source, move.destination)
    }
    seat.priorityPassTarget = null
    log.appendGameLogEntry(
      response.faceDownCast
        ? `${log.getGameLogPlayerName(seat)} cast a face-down creature spell.`
        : `${log.getGameLogPlayerName(seat)} cast ${card.name}.`,
      'card',
    )
    ctx.commitUndoSnapshot?.(undoSnapshot)
    ctx.broadcastTable()
    respond(acknowledge, {
      ok: true,
      stackObject: {
        id: response.stackObject.id,
        kind: response.stackObject.kind,
        label: response.stackObject.label,
      },
      queuedTriggerCount: response.queuedTriggerCount,
    })
  })

  socket.on('cast-companion', (_payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'casting your Companion')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const undoSnapshot = ctx.captureUndoSnapshot?.(seat, 'Cast companion')
    const response = castCompanion(seats, ctx.getTurnState(), seat.id)
    if (!response.ok) return respond(acknowledge, response)
    log.recordCardMove(seat, response.cardName, 'companion', 'hand')
    log.appendGameLogEntry(`${log.getGameLogPlayerName(seat)} put ${response.cardName} into their hand with Companion.`, 'card')
    ctx.commitUndoSnapshot?.(undoSnapshot)
    ctx.broadcastTable()
    respond(acknowledge, { ok: true, cardName: response.cardName, ability: response.ability })
  })

  socket.on('activate-keyword-ability', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'activating an ability')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    const abilityName = payload?.abilityName
    const { zone: sourceZone, card } = findKeywordAbilityCard(seats, turnState, seat, abilityName, payload?.cardId)
    if (!card || card.id !== payload?.cardId) {
      return respond(acknowledge, { ok: false, error: `That card is not in your ${sourceZone}.` })
    }
    const undoSnapshot = ctx.captureUndoSnapshot?.(seat, `Activate ${abilityName || 'ability'}`)
    const response = activateKeywordAbility(
      seats,
      turnState,
      seat.id,
      card.id,
      abilityName,
      payload?.targetCardId,
      getBattlefieldTriggeredAbilities,
      payload?.crewCardIds,
      payload?.exhaustAbilityIndex,
      payload?.costCardIds,
      payload?.discardCardId,
      payload?.specializeColor,
      payload?.keywordCostIndex,
      payload?.equipCounterType,
      payload?.exhaustXValue,
      payload?.targetSeatId,
      payload?.targetSeatIds,
      payload?.targetGroups,
      payload?.askTargetGroups === true,
    )
    if (!response.ok) return respond(acknowledge, response)
    const additionalCostMoves = response.additionalCostMoves
      ?? (response.additionalCostMove ? [response.additionalCostMove] : [])
    for (const move of additionalCostMoves) {
      log.recordCardMove(
        seat,
        move.cardName ?? card.name,
        move.source,
        move.destination,
        abilityName === 'foretell',
      )
    }
    seat.priorityPassTarget = null
    log.appendGameLogEntry(
      abilityName === 'morph' || abilityName === 'disguise' || abilityName === 'turnFaceUp'
        ? `${log.getGameLogPlayerName(seat)} activated an ability of a face-down creature.`
        : abilityName === 'ninjutsu'
          ? `${log.getGameLogPlayerName(seat)} activated a Ninjutsu ability.`
          : abilityName === 'foretell'
            ? `${log.getGameLogPlayerName(seat)} exiled a card face down with Foretell.`
            : `${log.getGameLogPlayerName(seat)} activated ${card.name}'s ${response.ability}.`,
      'card',
    )
    ctx.commitUndoSnapshot?.(undoSnapshot)
    ctx.broadcastTable()
    respond(acknowledge, {
      ok: true,
      cardName: response.cardName,
      ability: response.ability,
      queuedTriggerCount: response.queuedTriggerCount,
    })
  })

  socket.on('cycle-card', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'cycling a card')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const undoSnapshot = ctx.captureUndoSnapshot?.(seat, 'Cycle card')
    const response = cycleCard(
      seats,
      ctx.getTurnState(),
      seat.id,
      payload?.cardId,
      getBattlefieldTriggeredAbilities,
      payload?.abilityName,
      payload?.xValue,
      typeof payload?.sacrificeCardId === 'string' ? { sacrificeCardId: payload.sacrificeCardId } : {},
    )
    if (!response.ok) return respond(acknowledge, response)
    log.recordCardMove(seat, response.cardName, 'hand', response.exiledForMadness || response.pendingMadness ? 'exile' : 'graveyard')
    log.appendGameLogEntry(`${log.getGameLogPlayerName(seat)} activated ${response.cardName}'s ${response.ability} ability.`, 'card')
    ctx.commitUndoSnapshot?.(undoSnapshot)
    ctx.broadcastTable()
    respond(acknowledge, {
      ok: true,
      cardName: response.cardName,
      ability: response.ability,
      stackObject: {
        id: response.stackObject.id,
        kind: response.stackObject.kind,
        label: response.stackObject.label,
      },
      queuedTriggerCount: response.queuedTriggerCount,
    })
  })

  socket.on('take-special-action', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'taking a special action')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    const kind = payload?.kind
    const undoSnapshot = ctx.captureUndoSnapshot?.(seat, 'Special action')
    if (kind === 'leonin-arbiter') {
      const response = paySearchLockExemption(
        seats,
        turnState,
        seat.id,
        payload?.cardId ?? payload?.arbiterCardId ?? null,
      )
      if (!response.ok) return respond(acknowledge, response)
      const events = response.events ?? []
      if (events.length > 0) {
        response.queuedTriggerCount = queueTriggeredAbilities(
          seats,
          turnState,
          events,
          getBattlefieldTriggeredAbilities(seats, events, turnState),
        )
      }
      applySpecialActionSba(turnState)
      seat.priorityPassTarget = null
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seat)} paid {2} to ignore ${response.cardName ?? 'Leonin Arbiter'}'s library-search lock until end of turn.`,
        'card',
      )
      ctx.commitUndoSnapshot?.(undoSnapshot)
      ctx.broadcastTable()
      return respond(acknowledge, { ...response, kind })
    }
    if (kind === 'circling-vultures') {
      const response = discardCirclingVultures(seats, turnState, seat.id, payload?.cardId)
      if (!response.ok) return respond(acknowledge, response)
      applySpecialActionSba(turnState)
      seat.priorityPassTarget = null
      log.recordCardMove(seat, response.cardName, 'hand', response.destination ?? 'graveyard')
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seat)} discarded ${response.cardName ?? 'Circling Vultures'} as a special action.`,
        'card',
      )
      ctx.commitUndoSnapshot?.(undoSnapshot)
      ctx.broadcastTable()
      return respond(acknowledge, { ...response, kind })
    }
    if (kind === 'quenchable-fire') {
      const response = payQuenchableFireUpkeep(seats, turnState, seat.id, payload?.entryId ?? null)
      if (!response.ok) return respond(acknowledge, response)
      applySpecialActionSba(turnState)
      seat.priorityPassTarget = null
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seat)} paid {U} for Quenchable Fire.`,
        'card',
      )
      ctx.commitUndoSnapshot?.(undoSnapshot)
      ctx.broadcastTable()
      return respond(acknowledge, { ...response, kind })
    }
    if (kind === 'guardian-angel') {
      const response = activateGuardianAngelAction(seats, turnState, seat.id, payload?.actionId)
      if (!response.ok) return respond(acknowledge, response)
      applySpecialActionSba(turnState)
      seat.priorityPassTarget = null
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seat)} paid {1} for Guardian Angel to prevent the next 1 damage.`,
        'card',
      )
      ctx.commitUndoSnapshot?.(undoSnapshot)
      ctx.broadcastTable()
      return respond(acknowledge, { ...response, kind })
    }
    if (kind === 'camouflage') {
      const response = assignCamouflagePiles(seats, turnState, seat.id, payload?.piles)
      if (!response.ok) return respond(acknowledge, response)
      applySpecialActionSba(turnState)
      seat.priorityPassTarget = null
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seat)} assigned Camouflage blocker piles (${response.assigned?.length ?? 0} blocker(s) assigned).`,
        'card',
      )
      ctx.commitUndoSnapshot?.(undoSnapshot)
      ctx.broadcastTable()
      return respond(acknowledge, { ...response, kind })
    }
    return respond(acknowledge, { ok: false, error: 'Unknown special action.' })
  })

  socket.on('discard-card', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'discarding a card')
    if (!auth.ok) return respond(acknowledge, auth)
    const { seat } = auth
    const turnState = ctx.getTurnState()
    const undoSnapshot = ctx.captureUndoSnapshot?.(seat, 'Discard card')
    const handCard = (seat.handCards ?? []).find((item) => item.id === payload?.cardId)
    const isCirclingVultures = Boolean(
      turnState?.rulesEnabled
      && handCard
      && (cardHasRule(handCard, 'circlingVulturesDiscardSpecialAction', seats, turnState) === true
        || getCardRuleDefinition(handCard)?.circlingVulturesDiscardSpecialAction === true),
    )
    if (isCirclingVultures) {
      const response = discardCirclingVultures(seats, turnState, seat.id, payload?.cardId)
      if (!response.ok) return respond(acknowledge, response)
      applySpecialActionSba(turnState)
      seat.priorityPassTarget = null
      log.recordCardMove(seat, response.cardName, 'hand', response.destination ?? 'graveyard')
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seat)} discarded ${response.cardName ?? 'Circling Vultures'} as a special action.`,
        'card',
      )
      ctx.commitUndoSnapshot?.(undoSnapshot)
      ctx.broadcastTable()
      return respond(acknowledge, response)
    }
    const response = discardMadnessCard(seat, payload?.cardId, turnState)
    if (!response.ok) return respond(acknowledge, response)
    log.recordCardMove(seat, response.cardName, 'hand', response.exiledForMadness || response.pendingMadness ? 'exile' : 'graveyard')
    log.appendGameLogEntry(
      `${log.getGameLogPlayerName(seat)} discarded ${response.cardName}${response.pendingMadness
        ? '; Madness is pending.'
        : '.'}`,
      'card',
    )
    ctx.commitUndoSnapshot?.(undoSnapshot)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })
}
