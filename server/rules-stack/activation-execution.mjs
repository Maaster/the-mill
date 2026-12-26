import { recordDilemmaFaced, notePublicReveals } from '../engine/damage-history.mjs'
import { restoreSpellFaceCard } from '../faces/spell-faces.mjs'
import { noteCounterRemover } from '../engine/counter-helpers.mjs'
import { spendEffectKey } from '../engine/mana-ability-helpers.mjs'
import { startProcedure } from '../engine/index.mjs'
import { resolveTopOfStack } from '../rules-resolution.mjs'
import { isSacrificeEvent } from '../engine/trigger-events.mjs'
import { totalManaInPayment } from '../engine/domains/mana-rules.mjs'
import { payLifeWithReplacement } from '../engine/domains/combat-runtime.mjs'
import { incrementWitheringWispsUsedCount, recordActivatedAbilityFromGraveyard } from '../engine/domains/trigger-and-counter-statics.mjs'
import { recordFirstActivationReductions } from '../engine/activation-cost-helpers.mjs'
import { findBattlefieldCard } from '../rules-characteristics.mjs'
import { markSeatLostLifeThisTurn, performStateBasedActions } from '../rules-state.mjs'
import { getBattlefieldTriggeredAbilities } from '../card-rules.mjs'
import {
  isCreateTokensInstruction,
  isDealDamageToEachOpponentInstruction,
  isDestroyPermanentInstruction,
} from '../../shared/program-inspect.ts'
import { markFirstCreatureTargetActivationUsed } from '../engine/domains/zone-and-target-rules.mjs'
import { noteTapAdditions } from '../rules-mana/triggered-mana.mjs'
import { costEventsAlreadyQueued, queueTriggeredAbilities } from '../rules-triggers/queue.mjs'
import { commitActivationCosts } from './activation-cost-commit.mjs'

export function executeActivationPhase(seats, turnState, request, ctx, response) {
  const {
    actorSeatId,
    targetSeatId,
    damageTargetSeatId,
  } = request
  const {
    seat,
    activationSource,
    card,
    sourceZone,
    ability,
    grantedEquipment,
    revealedHandCostCards,
    selectedTargetSeatIds,
    target,
    costStackObject,
    graveyardTarget,
    targetSeat,
    oppChoiceFilter,
    opponentChoiceChooserSeat,
    activationCostChangeResult,
    targetedCreatureSeatIds,
    payment,
    lifeCost,
    additionalSacrificeSnapshots,
  } = ctx

  if (grantedEquipment?.card?.id) {
    response.stackObject.grantingAuraCardId = grantedEquipment.card.id
  }
  recordFirstActivationReductions(turnState, activationCostChangeResult.usedFirstReductions)
  if (targetedCreatureSeatIds.includes(actorSeatId) && turnState.activeSeatId === actorSeatId) {
    markFirstCreatureTargetActivationUsed(turnState, actorSeatId)
  }
  if (sourceZone === 'hand' && ability.revealSource === true) {
    card.revealedInHand = true
  }
  noteTapAdditions(seats, turnState, response.stackObject, card)
  if (additionalSacrificeSnapshots.length) {
    response.stackObject.paidCosts = [{ kind: 'sacrifice', cards: additionalSacrificeSnapshots }]
  }
  if (ability.restrictions.condition?.type === 'attractionVisitAvailable') {
    card.attractionVisitedTurnNumber = turnState.turnNumber
  }
  const events = []
  if (revealedHandCostCards.length === 2) events.push({
    type: 'cards-revealed', seatId: actorSeatId,
    cardIds: revealedHandCostCards.map((revealed) => revealed.id),
    cardNames: revealedHandCostCards.map((revealed) => revealed.name),
    sourceCardId: card.id,
  })
  notePublicReveals(turnState, seats, events)

  const committed = commitActivationCosts(seats, turnState, request, ctx, response, events)
  if (!committed.ok) return committed
  const {
    graveyardDepartureCardIds,
    loyaltyCountersRemoved,
    sacrifice,
    spentLandMana,
    treasureManaSpent,
  } = committed

  const copyProvenance = spentLandMana.filter((source) =>
    source.effect?.type === 'copySpellOrAbility')
  const copyTriggers = []
  const copyTriggerDefinitions = []
  const seenCopySources = new Set()
  for (const source of copyProvenance) {
    if (seenCopySources.has(spendEffectKey(source))) continue
    seenCopySources.add(spendEffectKey(source))
    if (!copyTriggers.some((event) => event.sourceCardId === source.sourceCardId)) copyTriggers.push({
      type: 'land-mana-spent',
      cardId: card.id,
      seatId: actorSeatId,
      sourceCardId: source.sourceCardId,
      stackObjectId: response.stackObject.id,
    })
    copyTriggerDefinitions.push({
      eventType: 'land-mana-spent',
      filterSourceCardId: source.sourceCardId,
      controllerSeatId: actorSeatId,
      sourceCardSnapshot: {
        id: source.sourceCardId,
        name: source.sourceCardName,
        type_line: 'Land',
      },
      label: `${source.sourceCardName}'s mana ability`,
      instructions: [{ type: 'effectProgram', program: [{ op: 'copyStackObject', mayChooseNewTargets: true,
        source: structuredClone(response.stackObject) }] }],
    })
  }
  if (ability.mana?.ability !== true && totalManaInPayment(payment) >= 4) {
    const dynaheirEff = (turnState.playerEffects ?? []).find((e) =>
      e?.kind === 'copyNextNonManaAbility4PlusMana'
      && e.seatId === actorSeatId
      && e.used !== true
      && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState.turnNumber ?? 0)))
    if (dynaheirEff) {
      dynaheirEff.used = true
      const dynaId = dynaheirEff.sourceCardId || card.id
      copyTriggers.push({
        type: 'land-mana-spent',
        cardId: card.id,
        seatId: actorSeatId,
        sourceCardId: dynaId,
        stackObjectId: response.stackObject.id,
      })
      copyTriggerDefinitions.push({
        eventType: 'land-mana-spent',
        filterSourceCardId: dynaId,
        controllerSeatId: actorSeatId,
        sourceCardSnapshot: { id: dynaId, name: 'Dynaheir, Invoker Adept', type_line: 'Creature' },
        label: 'Copy activated ability (4+ mana spent)',
        instructions: [{ type: 'effectProgram', program: [{ op: 'copyStackObject', mayChooseNewTargets: true,
          source: structuredClone(response.stackObject) }] }],
      })
    }
  }
  if (targetSeat && targetSeat.id !== actorSeatId
    || target && target.seat.id !== actorSeatId
    || graveyardTarget && seats.some((item) => item.id !== actorSeatId
      && item.graveyardCards?.includes(graveyardTarget))) {
    events.push({
      type: 'crime-committed',
      seatId: actorSeatId,
      targetSeatId: targetSeat?.id ?? target?.seat.id
        ?? seats.find((item) => item.graveyardCards?.includes(graveyardTarget))?.id,
      targetCardId: target?.card.id ?? graveyardTarget?.id,
    })
  }
  const tapEvents = events.filter((event) => event.type === 'permanent-became-tapped')
  if (ability.mana.ability === true && tapEvents.length > 0) {
    response.stackObject.pendingResolutionEvents ??= []
    response.stackObject.pendingResolutionEvents.push(...tapEvents)
  }
  const untapEvents = events.filter((event) => event.type === 'permanent-became-untapped')
  const activationTapEvents = ability.mana.ability === true
    ? []
    : [...tapEvents, ...untapEvents]
  const stackPutEvents = ability.mana.ability !== true && Array.isArray(response.stackObject?.targets) && response.stackObject.targets.length === 1
    ? [{ type: 'stack-object-put-on-stack', stackObjectId: response.stackObject.id, seatId: actorSeatId }]
    : []
  const psychicBattleTargetEvents = ability.mana.ability !== true && (
    target || targetSeat || (Array.isArray(response.stackObject?.targets) && response.stackObject.targets.length > 0)
  ) ? [{ type: 'target-chosen', stackObjectId: response.stackObject.id, seatId: actorSeatId }] : []
  if (ability.cost.loyalty !== undefined && response.stackObject) {
    response.stackObject.isLoyaltyAbility = true
  }
  if (ability.restrictions.witheringWispsSnowSwampLimit === true) {
    incrementWitheringWispsUsedCount(turnState, card)
  }
  if (sourceZone === 'graveyard') {
    recordActivatedAbilityFromGraveyard(turnState, actorSeatId)
  }
  if (ability.restrictions.cantBeCopied === true && response.stackObject) {
    response.stackObject.cantBeCopied = true
  }
  const sacrificedPermanentForActivation = ability.cost.sacrificeSource === true
    || Boolean(ability.cost.additionalPermanentCost?.kind === 'sacrifice')
    || ability.cost.sacrificeCreature === true
    || ability.cost.sacrificeArtifact === true
    || ability.cost.sacrificeNonlandPermanent === true
    || (response.stackObject?.paidCosts ?? []).some((e) => e?.kind === 'sacrifice' && (e.cards?.length ?? 0) > 0)
  const activationEvents = [...stackPutEvents, ...psychicBattleTargetEvents, {
    type: 'activated-ability-activated',
    cardId: card.id,
    sourceCardId: card.id,
    seatId: actorSeatId,
    sourceZone,
    sourceControllerSeatId: findBattlefieldCard(seats, card.id)?.seat.id ?? actorSeatId,
    isManaAbility: ability.mana.ability === true,
    isLoyaltyAbility: ability.cost.loyalty !== undefined,
    ...(sacrificedPermanentForActivation ? { sacrificedPermanent: true } : {}),
    ...(ability.restrictions.exhaust === true ? { isExhaust: true } : {}),
    ...(ability.cost.manaX === true || ability.cost.energyX === true || ability.cost.loyaltyX === true ? { hasXInCost: true } : {}),
    ...(loyaltyCountersRemoved > 0 ? { loyaltyCountersRemoved } : {}),
    hasTapCost: ability.cost.tap === true,
    ...(lifeCost > 0 ? { lifePaid: lifeCost } : {}),
    ...(treasureManaSpent > 0 ? { treasureManaSpent: true } : {}),
    stackObjectId: response.stackObject.id,
    stackObjectSnapshot: structuredClone(response.stackObject),
  }]
  if (ability?.chooseModeOnActivation === true) {
    recordDilemmaFaced(turnState, actorSeatId, card.id, activationEvents)
  }
  const activationTargetSeatIds = [...new Set([
    ...(Number.isSafeInteger(targetSeatId) ? [targetSeatId] : []),
    ...(Array.isArray(selectedTargetSeatIds) ? selectedTargetSeatIds : []),
    ...(ability.target.additionalDamage === true && Number.isSafeInteger(damageTargetSeatId)
      ? [damageTargetSeatId] : []),
  ])]
  const activationTargetEvents = [
    ...(request?.randomTargetSelected === true ? [{ type: 'random-target-selected', seatId: actorSeatId, cardId: card.id }] : []),
    ...(target ? [{
      type: 'ability-targeted',
      cardId: card.id,
      seatId: actorSeatId,
      targetCardId: target.card.id,
      stackObjectId: response.stackObject.id,
    }] : []),
    ...activationTargetSeatIds.map((tSeatId) => ({
      type: 'ability-targeted',
      cardId: card.id,
      seatId: actorSeatId,
      targetSeatId: tSeatId,
      stackObjectId: response.stackObject.id,
    })),
  ]
  if (graveyardDepartureCardIds.length > 0) {
    events.push({
      type: 'cards-left-graveyard',
      seatId: actorSeatId,
      cardIds: [...new Set(graveyardDepartureCardIds)],
    })
  }
  const graveyardTriggerEvents = events.filter((event) => event.type === 'cards-left-graveyard')
  const discardCostEvents = events.filter((event) => event.type === 'card-discarded')
  const sacrificeCostEvents = events.filter((event) => event.type === 'creature-died' || isSacrificeEvent(event))
  const counterCostEvents = events.filter((event) => ['counter-added', 'counter-removed'].includes(event.type))
  for (const event of counterCostEvents) if (event.type === 'counter-removed') noteCounterRemover(event, actorSeatId)
  const exileCostEvents = [
    ...events.filter((event) => event && ['permanent-exiled', 'creature-exiled'].includes(event.type) && !isSacrificeEvent(event)),
  ]
  if (Number.isSafeInteger(ability.cost.exileTopCards)) {
    const exiledCards = []
    for (let index = 0; index < ability.cost.exileTopCards; index += 1) {
      const [exiled] = seat.mainDeck.splice(-1, 1)
      exiled.ownerSeatId ??= seat.id
      seat.exileCards ??= []
      seat.exileCards.push(exiled)
      exiledCards.push(exiled)
      events.push({ type: 'card-exiled', seatId: seat.id, cardId: exiled.id, sourceCardId: card.id })
      exileCostEvents.push(events.at(-1))
    }
    seat.deckCount = seat.mainDeck.length
    seat.exileCount = seat.exileCards.length
    if (exiledCards.length > 0 && response.stackObject) {
      response.stackObject.exiledTopLibraryManaValue = Number.isSafeInteger(exiledCards[0]?.cmc) ? exiledCards[0].cmc : 0
    }
    events.push({ type: 'cards-exiled-as-cost', seatId: seat.id,
      sourceCardId: card.id, cardIds: exiledCards.map((item) => item.id) })
  }
  if (activationSource.stackSpell && response.stackObject) {
    response.stackObject.sourceStackObjectId = activationSource.stackSpell.id
  }
  if (costStackObject) {
    const spellIndex = turnState.stack.indexOf(costStackObject)
    if (spellIndex >= 0) turnState.stack.splice(spellIndex, 1)
    if (costStackObject.spellCopy !== true && costStackObject.cardSnapshot) {
      const spellOwnerId = costStackObject.ownerSeatId
        ?? costStackObject.cardSnapshot.ownerSeatId
        ?? actorSeatId
      const spellOwner = seats.find((item) => item.id === spellOwnerId) ?? seat
      const exiledSpell = restoreSpellFaceCard(structuredClone(costStackObject.cardSnapshot))
      exiledSpell.ownerSeatId ??= spellOwner.id
      spellOwner.exileCards ??= []
      spellOwner.exileCards.push(exiledSpell)
      spellOwner.exileCount = spellOwner.exileCards.length
      events.push({ type: 'card-exiled', seatId: spellOwner.id,
        cardId: exiledSpell.id, sourceCardId: card.id,
        exiledAsCostForStackObjectId: response.stackObject.id })
      exileCostEvents.push(events.at(-1))
    }
  }
  const activationTriggerEvents = [
    ...copyTriggers,
    ...activationTapEvents,
    ...activationEvents,
    ...activationTargetEvents,
    ...graveyardTriggerEvents,
    ...discardCostEvents,
    ...sacrificeCostEvents,
    ...counterCostEvents,
    ...exileCostEvents,
  ]
  const queuedTriggerCount = ability.mana.ability === true ? 0 : queueTriggeredAbilities(
    seats,
    turnState,
    activationTriggerEvents,
    [
      ...getBattlefieldTriggeredAbilities(
        seats, [...activationTapEvents, ...activationEvents, ...activationTargetEvents,
          ...graveyardTriggerEvents, ...discardCostEvents, ...sacrificeCostEvents, ...counterCostEvents,
          ...exileCostEvents], turnState,
      ),
      ...copyTriggerDefinitions,
    ],
  )
  if (lifeCost > 0) {
    const lifePayEvents = []
    payLifeWithReplacement(seats, turnState, seat, lifeCost, lifePayEvents, markSeatLostLifeThisTurn)
    events.push(...lifePayEvents)
    if (ability.mana.ability !== true && lifePayEvents.length > 0) {
      queueTriggeredAbilities(seats, turnState, lifePayEvents, getBattlefieldTriggeredAbilities(seats, lifePayEvents, turnState))
      for (const event of lifePayEvents) costEventsAlreadyQueued.add(event)
    }
    if (ability.mana.ability !== true) events.push(...performStateBasedActions(seats, turnState).events)
  }
  if (ability.mana.ability !== true) for (const event of activationTriggerEvents) costEventsAlreadyQueued.add(event)
  if (ability.target.opponentChoosesCreature === true || ability.target.opponentChooses === true) {
    const instructionIndex = response.stackObject.instructions.findIndex((instruction) =>
      ability.target.opponentChooses === true ? instruction.secondTargetCardId === 'opponentChoiceCard'
        : instruction.targetCardId === 'opponentChoiceCard')
    const chooserId = opponentChoiceChooserSeat?.id ?? targetSeat?.id
    const targetSpec = oppChoiceFilter === 'anyDamageTarget'
      ? { requirePermanent: true, requireAnyDamageTarget: true, requirePlayer: true }
      : oppChoiceFilter === 'anyCreature'
        ? { requireCreature: true }
        : { requireCreature: true, requireOpponentControlled: true, requireControllerSeatId: chooserId }
    const promptText = oppChoiceFilter === 'anyDamageTarget'
      ? `${card.name.slice(0, 200)}: choose any target.`
      : oppChoiceFilter === 'anyCreature'
        ? `${card.name.slice(0, 200)}: choose target creature.`
        : `${card.name.slice(0, 200)}: choose target creature you control.`
    const started = startProcedure(seats, turnState, { kind: 'activationTarget', controllerSeatId: actorSeatId,
      stackObjectId: response.stackObject.id, sourceCardId: card.id, label: card.name, program: [
        { do: 'chooseTarget', chooser: { seat: chooserId }, addTarget: true, bind: 'opponentChoice',
          prompt: promptText, target: targetSpec },
        { op: 'mark', mark: 'instructionCardChosen', cardFrom: 'opponentChoice', data: { instructionIndex } },
      ] }, events)
    if (started.status === 'error') return { ok: false, error: started.error }
  } else if (ability.target.opponentChoosesRedirect === true) {
    const instructionIndex = response.stackObject.instructions.findIndex((instruction) =>
      instruction.targetCardId === 'opponentChoiceCard')
    const started = startProcedure(seats, turnState, { kind: 'activationTarget', controllerSeatId: actorSeatId,
      stackObjectId: response.stackObject.id, sourceCardId: card.id, label: card.name, program: [
        { do: 'chooseTarget', chooser: { seat: targetSeat.id }, addTarget: true, bind: 'opponentChoice',
          prompt: `${card.name.slice(0, 200)}: choose a creature you control to receive the next damage from the chosen source.`,
          target: { requireCreature: true, requireOpponentControlled: true, requireControllerSeatId: targetSeat.id } },
        { op: 'mark', mark: 'instructionCardChosen', cardFrom: 'opponentChoice', data: { instructionIndex } },
      ] }, events)
    if (started.status === 'error') return { ok: false, error: started.error }
  }
  const untilNextTurn = card.activatedAbilitiesDisabledUntilNextTurn
  if (untilNextTurn && turnState.turnNumber > untilNextTurn.turnNumber
    && turnState.activeSeatId === untilNextTurn.controllerSeatId) {
    delete card.activatedAbilitiesDisabledUntilNextTurn
  }
  turnState.passedPrioritySeatIds = []
  const manaResolution = ability.mana.ability === true
    ? resolveManaAbility(seats, turnState, response.stackObject, [...new Set([...events, ...activationTriggerEvents])]) : null
  if (manaResolution && !manaResolution.ok) return manaResolution
  return {
    ok: true,
    cardName: card.name,
    ability: ability.effect.some((instruction) => instruction.program?.some((step) => step.op === 'fight'))
      ? 'fight creatures'
      : ability.effect.some((instruction) =>
        instruction.program?.[1]?.objects?.all?.manaValueIsBound === 'manaValue'
        || isDestroyPermanentInstruction(instruction))
        ? 'destroy a permanent'
        : ability.effect.some((instruction) => instruction.program?.[1]?.objects?.all?.notBound === 'saved')
          ? 'destroy creatures'
          : ability.effect.some((instruction) => isDealDamageToEachOpponentInstruction(instruction))
            ? 'deal damage to each opponent'
            : ability.effect.some((instruction) => isCreateTokensInstruction(instruction))
              ? 'create creature tokens'
              : (() => {
                const rawLabel = typeof ability.label === 'string' && ability.label.trim()
                  ? ability.label.trim()
                  : ability.effect.find((ins) => typeof ins?.label === 'string' && ins.label.trim())?.label?.trim()
                const loyaltyPrefix = ability.loyaltyCostX === true
                  ? '[−X] '
                  : typeof ability.loyaltyCost === 'number' && Number.isSafeInteger(ability.loyaltyCost)
                    ? `[${ability.loyaltyCost > 0 ? `+${ability.loyaltyCost}` : ability.loyaltyCost < 0 ? `−${Math.abs(ability.loyaltyCost)}` : '0'}] `
                    : ''
                return rawLabel ? `${loyaltyPrefix}${rawLabel}` : `resolve ${card.name}'s ability`
              })(),
    ...(ability.target.opponentChoosesRedirect === true || ((ability.target.opponentChoosesCreature === true
      || ability.target.opponentChooses === true) && turnState.pendingKeywordChoice)
      ? { waitingForChoice: true } : {}),
    ...(lifeCost > 0 ? { lifePaid: lifeCost } : {}),
    ...(manaResolution ? { manaAbilityResolved: true, ...(manaResolution.waitingForChoice ? { waitingForChoice: true } : {}) } : {}),
    ...(queuedTriggerCount + (manaResolution?.queuedTriggerCount ?? 0) > 0
      ? { queuedTriggerCount: queuedTriggerCount + (manaResolution?.queuedTriggerCount ?? 0) } : {}),
    ...((manaResolution?.events ?? events).length > 0 ? { events: manaResolution?.events ?? events } : {}),
    ...(sacrifice ? {
      event: sacrifice.event,
      source: sacrifice.source,
      destination: sacrifice.destination,
    } : {}),
  }
}

function resolveManaAbility(seats, turnState, stackObject, events) {
  stackObject.pendingResolutionEvents = [...new Set([...(stackObject.pendingResolutionEvents ?? []), ...events])]
  const resolution = resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities, { resolvingManaAbility: true })
  if (!resolution.ok) {
    const index = turnState.stack.indexOf(stackObject)
    if (index >= 0) turnState.stack.splice(index, 1)
    return resolution
  }
  for (const event of resolution.events ?? []) costEventsAlreadyQueued.add(event)
  for (const event of events) costEventsAlreadyQueued.add(event)
  const totalManaProduced = (resolution.events ?? [])
    .filter((ev) => ev?.type === 'mana-produced' && ev.sourceCardId === stackObject.sourceCardId && Number.isSafeInteger(ev.amount) && ev.amount > 0)
    .reduce((sum, ev) => sum + ev.amount, 0)
  let extraQueued = 0
  if (totalManaProduced > 0 && typeof stackObject.sourceCardId === 'string') {
    const resolvedEvent = {
      type: 'mana-ability-resolved',
      sourceCardId: stackObject.sourceCardId,
      cardId: stackObject.sourceCardId,
      seatId: stackObject.controllerSeatId,
      amount: totalManaProduced,
    }
    extraQueued = queueTriggeredAbilities(
      seats,
      turnState,
      [resolvedEvent],
      getBattlefieldTriggeredAbilities(seats, [resolvedEvent], turnState),
    )
  }
  return { ok: true, events: resolution.events ?? events, queuedTriggerCount: (resolution.queuedTriggerCount ?? 0) + extraQueued,
    waitingForChoice: resolution.pendingKeywordChoice === true || resolution.waitingForChoice === true }
}
