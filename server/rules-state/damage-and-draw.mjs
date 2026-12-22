import { damageToSeatAsThoughInfect } from '../engine/mana-and-layer-rules.mjs'
import { recordDamageMarkedBySource } from '../engine/domains/combat-runtime.mjs'
import { hasAllDamageWither } from '../engine/domains/combat-and-damage-shields.mjs'
import { getScionOfHalasterDrawReplacement } from '../engine/domains/ability-grants-and-emblems.mjs'
import { hasNecrobloomDredge } from '../engine/domains/trigger-and-counter-statics.mjs'
import { damageCausesNoLifeLoss } from '../engine/damage-replacements.mjs'
import { cappedDrawCount, drawIsProhibited, drawProgramRuns, findBatchDrawReplacement, isFirstDrawStepDraw, noteCardDrawn, noteDrawEvent, noteDrawReplacementUsed } from '../engine/draw-replacements.mjs'
import { hasPlayerEffect } from './player-effects.mjs'
import { getSeatSideboardCards } from '../engine/sideboard.mjs'
import { shouldDeificationKeepOneLoyalty } from '../engine/domains/choices-and-players.mjs'
import { drawCard } from '../table/library-actions.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  findEffectSource,
  getKeywordValue,
  hasLostAllAbilities,
  isCreature,
} from '../rules-characteristics.mjs'
import { cardHasRule, getPlayerStatics } from '../card-rules.mjs'
import { replacedPlayerCounterAmount } from './counter-replacements.mjs'
import { noteCounterPutter } from '../engine/counter-helpers.mjs'
import { markSeatDamagedThisTurn, adjustPermanentCounterForRules, markMiracleDraw } from './turn-tracking.mjs'
import { changeLifeTotalForRules, applyReplacementEffects } from './replacements.mjs'

export function applyRulesDamageToTarget(
  seats,
  turnState,
  {
    amount,
    sourceCard,
    sourceCharacteristics,
    targetCard,
    targetSeat,
    targetCharacteristics,
    events,
  },
) {
  if (!Number.isSafeInteger(amount) || amount < 0) return null
  if (targetCard) {
    const targetIsCreature = isCreature(targetCard.card, targetCharacteristics)
    const targetIsPlaneswalker = /\bPlaneswalker\b/i.test(targetCharacteristics?.typeLine ?? '')
      && !targetIsCreature
    if (targetIsPlaneswalker) {
      const printedLoyalty = typeof targetCard.card.loyalty === 'string'
        && /^\d+$/.test(targetCard.card.loyalty)
        ? Number(targetCard.card.loyalty)
        : undefined
      const loyalty = Number.isSafeInteger(targetCard.card.numberCounter)
        ? targetCard.card.numberCounter
        : printedLoyalty
      if (!Number.isSafeInteger(loyalty) || loyalty < 0) {
        return { error: 'The targeted planeswalker has no valid loyalty counter.' }
      }
      let nextLoyalty = Math.max(0, loyalty - amount)
      if (loyalty > 0 && nextLoyalty === 0
        && shouldDeificationKeepOneLoyalty(targetCard.card, targetCard.seat, seats, turnState, cardHasRule, hasLostAllAbilities, deriveCardCharacteristics, targetCharacteristics?.typeLine)) {
        nextLoyalty = 1
      }
      const removedLoyalty = loyalty - nextLoyalty
      targetCard.card.numberCounter = nextLoyalty
      targetCard.card.showNumberCounter = true
      if (removedLoyalty > 0 && Array.isArray(events)) {
        events.push({
          type: 'counter-removed',
          cardId: targetCard.card.id,
          seatId: targetCard.seat.id,
          counterType: 'loyalty',
          amount: removedLoyalty,
          remaining: nextLoyalty,
        })
      }
    } else if (!targetIsCreature && /\bBattle\b/i.test(targetCharacteristics?.typeLine ?? '')) {
      // RV36S: damage dealt to a battle removes that many defense counters (120.3h), as combat damage does.
      const printedDefenseText = targetCard.card.defense ?? targetCard.card.card_faces?.[0]?.defense
      const printedDefense = typeof printedDefenseText === 'string' && /^\d+$/.test(printedDefenseText)
        ? Number(printedDefenseText) : undefined
      const defense = Number.isSafeInteger(targetCard.card.defenseCounters) ? targetCard.card.defenseCounters : printedDefense
      if (!Number.isSafeInteger(defense) || defense < 0) return { error: 'The targeted battle has no valid defense counter.' }
      const nextDefense = Math.max(0, defense - amount)
      const removedDefense = defense - nextDefense
      targetCard.card.defenseCounters = nextDefense
      targetCard.card.showDefenseCounters = true
      if (removedDefense > 0 && Array.isArray(events)) {
        events.push({
          type: 'counter-removed',
          cardId: targetCard.card.id,
          seatId: targetCard.seat.id,
          counterType: 'defense',
          amount: removedDefense,
          remaining: nextDefense,
        })
      }
    } else if (targetIsCreature
      && (sourceCharacteristics?.keywords.some((keyword) =>
        ['wither', 'infect'].includes(keyword.toLocaleLowerCase('en')))
        || hasAllDamageWither(seats, turnState, cardHasRule, hasLostAllAbilities))) {
      // DF3: the counters are put by the source's controller (120.3d, 120.3f).
      if (adjustPermanentCounterForRules(targetCard.seat, targetCard.card, '-1/-1', amount, events) > 0 && Array.isArray(events)) {
        const putter = seats.find((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === sourceCard?.id))?.id
          ?? sourceCard?.controllerSeatId
        noteCounterPutter(events.at(-1), putter)
      }
      if (amount > 0) {
        targetCard.card.nonMarkedDamageThisTurn = (targetCard.card.nonMarkedDamageTurnNumber === turnState.turnNumber
          ? (targetCard.card.nonMarkedDamageThisTurn ?? 0) : 0) + amount
        targetCard.card.nonMarkedDamageTurnNumber = turnState.turnNumber
      }
    } else if (targetIsCreature) {
      targetCard.card.damageMarked = (targetCard.card.damageMarked ?? 0) + amount
      if (sourceCard?.runeswordEffectTurnNumber === turnState.turnNumber) {
        targetCard.card.runeswordPreventRegenerationUntilTurnNumber = turnState.turnNumber
        targetCard.card.runeswordExileIfDiesUntilTurnNumber = turnState.turnNumber
      }
      const sourceHasDeathtouch = sourceCharacteristics?.keywords.some((keyword) =>
        keyword.toLocaleLowerCase('en') === 'deathtouch') === true
      if (sourceHasDeathtouch) {
        targetCard.card.deathtouchDamageMarked = true
      }
      if (typeof sourceCard?.id === 'string') {
        recordDamageMarkedBySource(targetCard.card, sourceCard.id, amount, sourceHasDeathtouch)
      }
    } else {
      return null
    }
    // "A creature that was dealt damage this turn" (object filter dealtDamageThisTurn),
    // and noncombat damage specifically (dealtNoncombatDamageThisTurn, A6F).
    if (amount > 0) {
      targetCard.card.damagedTurnNumber = turnState.turnNumber
      targetCard.card.noncombatDamagedTurnNumber = turnState.turnNumber
      const liveSource = typeof sourceCard?.id === 'string' ? findBattlefieldCard(seats, sourceCard.id)?.card : null
      if (liveSource) liveSource.hasDealtDamage = true
    }
    // O10C: who dealt it, recorded as the damage is marked: a creature that dies from this damage is checked
    // ("dealt damage by this creature this turn would die") before the turn history reads the events.
    if (amount > 0 && targetIsCreature && typeof sourceCard?.id === 'string') {
      turnState.damageSourceCardIdsByCardThisTurn ??= {}
      const damagedBy = turnState.damageSourceCardIdsByCardThisTurn
      damagedBy[targetCard.card.id] = [...new Set([...(damagedBy[targetCard.card.id] ?? []), sourceCard.id])].slice(-100)
    }
    return { targetIsCreature }
  }
  if (!targetSeat || targetSeat.isEliminated) return null
  if (sourceCharacteristics?.keywords.some((keyword) =>
    keyword.toLocaleLowerCase('en') === 'infect')
    // B29: "as long as you have 0 or less life, all damage is dealt to you as though its source had infect" (engine/b29-mana-layers-keywords.mjs).
    || damageToSeatAsThoughInfect(seats, turnState, targetSeat)) {
    const sourceSeatId = seats.find((owner) => (owner.battlefieldCards ?? []).some((item) => item.id === sourceCard?.id))?.id
    const poisonAmount = replacedPlayerCounterAmount(seats, turnState, targetSeat, 'poison', amount, { putterSeatId: sourceSeatId })
    targetSeat.poisonCounters = (Number.isSafeInteger(targetSeat.poisonCounters)
      ? targetSeat.poisonCounters
      : 0) + poisonAmount
    events.push({ type: 'poison-changed', seatId: targetSeat.id, delta: poisonAmount })
  } else if (amount > 0 && damageCausesNoLifeLoss(seats, turnState, targetSeat.id)) {
    // A16: "damage doesn't cause you to lose life" (Archon of Coronation): the damage is dealt, no life is lost.
  } else if (amount > 0 && Number.isSafeInteger(getPlayerStatics(seats, turnState, targetSeat.id).damageLifeFloor)
    && Number.isSafeInteger(targetSeat.lifeTotal)
    && targetSeat.lifeTotal - amount < getPlayerStatics(seats, turnState, targetSeat.id).damageLifeFloor) {
    // O23G / A6H / A6I: the damage is dealt, but it reduces the life total only to floor (a total already below floor doesn't change).
    const floor = getPlayerStatics(seats, turnState, targetSeat.id).damageLifeFloor
    const reduced = Math.max(0, targetSeat.lifeTotal - floor)
    if (reduced > 0 && changeLifeTotalForRules(seats, turnState, targetSeat.id, -reduced, events, {}, { fromDamage: true }) === null) return null
  } else if (changeLifeTotalForRules(
    seats, turnState, targetSeat.id, -amount, events, {}, { fromDamage: true },
  ) === null) {
    return null
  }
  markSeatDamagedThisTurn(turnState, targetSeat.id, amount)
  if (amount > 0 && typeof sourceCard?.id === 'string') {
    const liveSource = findBattlefieldCard(seats, sourceCard.id)?.card
    if (liveSource) liveSource.hasDealtDamage = true
  }
  if (amount > 0 && typeof sourceCard?.id === 'string' && turnState && Object.isExtensible(turnState)) {
    turnState.damageSourceCardIdsBySeatThisTurn ??= {}
    const bySeat = turnState.damageSourceCardIdsBySeatThisTurn
    bySeat[targetSeat.id] = [...new Set([...(bySeat[targetSeat.id] ?? []), sourceCard.id])].slice(-1000)
  }
  if (amount > 0 && turnState && Object.isExtensible(turnState)) {
    const prev = turnState.noncombatDamagedSeatsThisTurn
      && turnState.noncombatDamagedSeatsThisTurn.turnNumber === turnState.turnNumber
      ? (turnState.noncombatDamagedSeatsThisTurn.seatIds ?? []) : []
    turnState.noncombatDamagedSeatsThisTurn = { turnNumber: turnState.turnNumber,
      seatIds: prev.includes(targetSeat.id) ? prev : [...prev, targetSeat.id] }
  }
  return { targetIsCreature: false }
}

// Draw `count` cards for a player. Each card is its own draw event (rule
// 121.2): replacement effects, Dredge, Ring of Ma'rûf, and Aladdin's Lamp
// apply to each card separately. A choice stops the draw; the result's
// `pendingDredgeChoice.count` (or the Lamp's remaining count) includes the
// replaced card and the cards still to draw. `skipDredge` and
// `skipRingReplacement` apply to the first card only (the player chose to
// draw it normally).
export function performDrawEvent(seats, turnState, seatId, count, sourceCardId = null,
  skipDredge = false, skipRingReplacement = false, options = {}) {
  if (!Number.isSafeInteger(count) || count < 0) {
    return { ok: false, error: 'The draw count is invalid.' }
  }
  if (!seats.some((item) => item.id === seatId && !item.isEliminated)) {
    return { ok: false, error: 'The target player cannot draw cards right now.' }
  }
  count = cappedDrawCount(seats.find((item) => item.id === seatId), count)
  const events = []
  let drawnCount = 0
  let replacementCount = 0
  let replacedAny = false
  // B15 / RV41: batch draw replacement ("If an opponent would draw two or more cards, instead ...") applies before splitting into single draws (CR 121.2 / 614.11),
  // unless drawing is already prohibited ("can't" takes precedence over replacement effects, CR 101.2 / 614.17c).
  const drawProhibited = drawIsProhibited(turnState, seatId, (effect) => Boolean(findEffectSource(seats, effect)))
  const batchEffect = count >= 2 && !drawProhibited
    ? findBatchDrawReplacement(seats, turnState, seatId, count, (effect) => Boolean(findEffectSource(seats, effect)), options.excludeEffectIds)
    : null
  if (batchEffect) {
    noteDrawReplacementUsed(turnState, batchEffect)
    const sourceName = findBattlefieldCard(seats, batchEffect.sourceCardId)?.card.name ?? batchEffect.sourceCardSnapshot?.name ?? 'Draw replacement'
    const pending = {
      effectId: batchEffect.id,
      controllerSeatId: batchEffect.controllerSeatId,
      ...(typeof batchEffect.sourceCardId === 'string' ? { replacementSourceCardId: batchEffect.sourceCardId } : {}),
      label: String(batchEffect.operation.label ?? sourceName).slice(0, 200),
      sourceName: String(sourceName).slice(0, 120),
      program: batchEffect.operation.program,
      seatId,
      count: 0,
      ...(typeof sourceCardId === 'string' ? { sourceCardId } : {}),
      excludeEffectIds: [...(options.excludeEffectIds ?? [])],
    }
    const batchEvents = [{ type: 'draw-replaced', seatId, requestedCount: count, replacementCount: 0 }]
    if (options.resumable === true || options.programStop === true) {
      return { ok: true, drawnCount: 0, events: batchEvents, replaced: true, pendingDrawProgram: pending }
    }
    drawProgramRuns.run?.(seats, turnState, pending, batchEvents)
    return { ok: true, drawnCount: 0, events: batchEvents, replaced: true }
  }
  for (let index = 0; index < count; index += 1) {
    const remaining = count - index
    const single = drawOneCard(seats, turnState, seatId, sourceCardId, remaining,
      index === 0 && skipDredge, index === 0 && skipRingReplacement,
      index === 0 ? { ...options, drawBatchCount: count } : {
        // B15: every card of the draw may stop for a replacement's program; the cards a replacement program draws are all the replaced event.
        ...(options.resumable === true || options.programStop === true ? { programStop: true } : {}),
        ...(options.excludeEffectIds ? { excludeEffectIds: options.excludeEffectIds } : {}),
      })
    if (!single.ok) return single
    events.push(...single.events)
    drawnCount += single.drawnCount
    replacementCount += single.replacementCount
    if (single.replaced) replacedAny = true
    if (single.stop) {
      // A choice (or a lost draw) ends this draw; earlier cards stay drawn.
      return { ...single.stop, ok: true, drawnCount, events: [...events, ...(single.stop.events ?? [])],
        replaced: replacedAny || single.stop.replaced === true }
    }
    if (single.drawFailed) break
  }
  if (replacedAny) {
    const seat = seats.find((item) => item.id === seatId)
    events.push({ type: 'draw-replaced', seatId: seat?.id ?? seatId, requestedCount: count, replacementCount })
  }
  return { ok: true, drawnCount, events, replaced: replacedAny }
}

// One card of a draw. Returns { ok, events, drawnCount, replacementCount,
// replaced, drawFailed?, stop? } where `stop` is the result to return when a
// choice interrupts the draw (`remaining` cards, this one included).
function drawOneCard(seats, turnState, seatId, sourceCardId, remaining, skipDredge, skipRingReplacement, options = {}) {
  const ringSeat = seats.find((item) => item.id === seatId && !item.isEliminated)
  // B15: a player who can't draw ("can't draw more than one card each turn") doesn't, and nothing replaces the draw.
  if (ringSeat && drawIsProhibited(turnState, seatId, (effect) => Boolean(findEffectSource(seats, effect)))) {
    return { ok: true, events: [], drawnCount: 0, replacementCount: 0, replaced: false }
  }
  // P6.3D: Scion of Halaster Background — first time you would draw a card each turn, instead look at top 2,
  // put one into graveyard and the other back on top, then draw a card (checked AFTER drawIsProhibited per CR 101.2 / 614.17c).
  const scionSym = Symbol.for('p63dScionDrawUsedTurn')
  const scionBucket = turnState && turnState[scionSym]?.turnNumber === turnState.turnNumber ? turnState[scionSym] : null
  const scionAlreadyUsed = scionBucket?.seats?.[seatId] === true
  const scionReplacement = !scionAlreadyUsed && !(options.excludeEffectIds ?? []).includes('scion-of-halaster')
    ? getScionOfHalasterDrawReplacement(seats, turnState, seatId, { cardHasRule, hasLostAllAbilities })
    : null
  if (scionReplacement && ringSeat && (ringSeat.mainDeck?.length ?? 0) > 0) {
    if (turnState && Object.isExtensible(turnState)) {
      const bucket = scionBucket ?? (turnState[scionSym] = { turnNumber: turnState.turnNumber, seats: {} })
      bucket.seats[seatId] = true
    }
    const scionProgram = [
      { do: 'chooseObjects', chooser: 'you', all: true, bind: 'scionTopTwo', prompt: 'Scion of Halaster: top two cards of your library.',
        from: { cards: { player: 'you', zones: [{ zone: 'library', top: 2 }] } } },
      { do: 'if', condition: { bound: 'scionTopTwo' }, then: [
        { do: 'chooseObjects', chooser: 'you', min: 1, max: 1, bind: 'scionToGy',
          prompt: 'Scion of Halaster: choose one card to put into your graveyard (the other goes back on top).',
          from: { cards: { player: 'you', zones: [{ zone: 'library', top: 2, where: { bound: 'scionTopTwo' } }] } } },
        { op: 'digResolve', player: 'you', looked: 'scionTopTwo', chosen: 'scionToGy', to: 'graveyard', rest: 'libraryTop' },
      ] },
      { op: 'draw', players: 'you', amount: 1 },
    ]
    const pending = {
      effectId: 'scion-of-halaster',
      controllerSeatId: seatId,
      replacementSourceCardId: scionReplacement.sourceCardId,
      label: 'Scion of Halaster: look at top two, bin one, keep one on top, then draw.',
      sourceName: 'Scion of Halaster',
      program: scionProgram,
      seatId,
      count: remaining - 1,
      ...(typeof sourceCardId === 'string' ? { sourceCardId } : {}),
      excludeEffectIds: [...(options.excludeEffectIds ?? []), 'scion-of-halaster'],
    }
    const scionEvents = [{ type: 'draw-replaced', seatId, requestedCount: remaining, replacementCount: pending.count }]
    if (options.resumable === true || options.programStop === true) {
      return { ok: true, events: [], drawnCount: 0, replacementCount: 0, replaced: true,
        stop: { pendingDrawProgram: pending, events: scionEvents, replaced: true } }
    }
    drawProgramRuns.run?.(seats, turnState, { ...pending, count: 0 }, scionEvents)
    return { ok: true, events: scionEvents, drawnCount: 0, replacementCount: 0, replaced: true }
  }
  const ringCandidates = getSeatSideboardCards(ringSeat).filter((card) => card.isToken !== true
    && (card.ownerSeatId === undefined || card.ownerSeatId === ringSeat.id))
    .map((card) => ({ id: card.id, name: card.name, seatId: ringSeat.id }))
  if (!skipRingReplacement && ringCandidates.length > 0
    && hasPlayerEffect(turnState, 'drawFromOutsideGame', seatId)) {
    return { ok: true, events: [], drawnCount: 0, replacementCount: 0, replaced: true, stop: {
      events: [{ type: 'draw-replaced', seatId, requestedCount: remaining,
        replacementCount: remaining - 1, sourceCardId }],
      pendingDredgeChoice: { seatId, count: remaining, sourceCardId,
        candidates: ringCandidates, replacementKind: 'ring-of-maruf' },
      replaced: true,
    } }
  }
  const replaced = applyReplacementEffects(seats, turnState, {
    type: 'draw',
    sourceCardId,
    targetSeatId: seatId,
    amount: 1,
    ...(Number.isSafeInteger(options.drawBatchCount) ? { drawBatchCount: options.drawBatchCount } : {}),
    ...(isFirstDrawStepDraw(turnState, seatId, options.drawStepDraw === true) ? { firstDrawStepDraw: true } : {}),
  }, { allowDecision: options.resumable === true, replacementOrder: options.replacementOrder,
    ...(options.excludeEffectIds ? { excludeEffectIds: options.excludeEffectIds } : {}) })
  if (replaced.pendingReplacementOrder) {
    return { ok: true, events: [], drawnCount: 0, replacementCount: 0, replaced: false,
      stop: { pendingReplacementOrder: { ...replaced.pendingReplacementOrder,
        count: remaining, sourceCardId } } }
  }
  noteDrawEvent(turnState, seatId, options.drawStepDraw === true)
  // B15: a replacement's program replaces this card; the rest of the draw waits for it.
  if (replaced.event.drawProgram) {
    const pending = { ...replaced.event.drawProgram, seatId, count: remaining - 1 + Math.max(0, replaced.event.amount ?? 0),
      ...(typeof sourceCardId === 'string' ? { sourceCardId } : {}),
      excludeEffectIds: [...(options.excludeEffectIds ?? [])] }
    const events = [...(replaced.sideEffectEvents ?? []),
      { type: 'draw-replaced', seatId, requestedCount: remaining, replacementCount: pending.count }]
    if (options.resumable === true || options.programStop === true) {
      return { ok: true, events: [], drawnCount: 0, replacementCount: 0, replaced: true,
        stop: { pendingDrawProgram: pending, events, replaced: true } }
    }
    drawProgramRuns.run?.(seats, turnState, { ...pending, count: 0 }, events)
    return { ok: true, events, drawnCount: 0, replacementCount: 0, replaced: true }
  }
  const seat = seats.find((item) => item.id === replaced.event.targetSeatId && !item.isEliminated)
  if (!seat || !Array.isArray(seat.mainDeck) || !Array.isArray(seat.handCards)) {
    return { ok: false, error: 'The replacement effect selected an invalid draw target.' }
  }
  const amount = replaced.event.amount ?? 0
  const events = [...(replaced.sideEffectEvents ?? [])]
  if (!skipDredge && amount > 0) {
    const candidates = (seat.graveyardCards ?? []).filter((card) =>
      (card.keywords?.some((keyword) =>
        typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'dredge')
      && Number.isSafeInteger(getKeywordValue(card, 'Dredge'))
      && getKeywordValue(card, 'Dredge') >= 0)
      || hasNecrobloomDredge(seats, turnState, seat.id, card, { cardHasRule, hasLostAllAbilities }))
    if (candidates.length > 0) {
      // The cards still to draw: this one, as replaced, and the rest.
      const pendingCount = amount + remaining - 1
      return { ok: true, events, drawnCount: 0, replacementCount: 0, replaced: false, stop: {
        pendingDredgeChoice: {
          seatId: seat.id,
          count: pendingCount,
          sourceCardId,
          candidates: candidates.map((card) => ({ id: card.id, name: card.name, seatId: seat.id })),
        },
        events: pendingCount !== remaining
          ? [{ type: 'draw-replaced', seatId: seat.id, requestedCount: remaining, replacementCount: pendingCount }]
          : [],
        replaced: false,
      } }
    }
  }
  const lampReplacements = seat.aladdinsLampDrawReplacements ?? []
  const lampIndex = lampReplacements.findIndex((item) =>
    item.turnNumber === turnState.turnNumber && item.amount >= 1)
  if (lampIndex >= 0 && amount > 0) {
    const [lampReplacement] = lampReplacements.splice(lampIndex, 1)
    seat.aladdinsLampDrawReplacements = lampReplacements
    const inspectedCount = Math.min(lampReplacement.amount, seat.mainDeck.length)
    const rest = amount - 1 + remaining - 1
    if (inspectedCount === 0) {
      seat.pendingLossReason = 'draw'
      return { ok: true, events, drawnCount: 0, replacementCount: 0, replaced: true, stop: {
        events: [{ type: 'draw-replaced', seatId: seat.id, requestedCount: remaining, replacementCount: rest,
          sourceCardId: lampReplacement.sourceCardId },
        { type: 'draw-attempted', seatId: seat.id, succeeded: false }], replaced: true } }
    }
    seat.pendingInspection = 'aladdinsLamp'
    seat.pendingInspectionCount = inspectedCount
    seat.pendingAladdinsLampDraw = {
      turnNumber: turnState.turnNumber,
      remainingDrawCount: rest,
      sourceCardId,
      replacementSourceCardId: lampReplacement.sourceCardId,
    }
    turnState.pendingInspectionSeatId = seat.id
    return { ok: true, events, drawnCount: 0, replacementCount: 0, replaced: true, stop: {
      pendingInspectionChoice: true,
      events: [{ type: 'draw-replaced', seatId: seat.id, requestedCount: remaining, replacementCount: rest,
        sourceCardId: lampReplacement.sourceCardId }], replaced: true } }
  }
  let drawnCount = 0
  let replacedThis = amount !== 1 || seat.id !== seatId
  let drawFailed = false
  for (let index = 0; index < amount && !drawFailed; index += 1) {
    const drawsForEvent = seat.handCards.length === 0
      && (seat.battlefieldCards ?? []).some((card) =>
        (card.oracle_text ?? '').includes(
          'If you would draw a card while you have no cards in hand, draw two cards instead.',
        ))
      ? 2
      : 1
    if (drawsForEvent === 2) replacedThis = true
    for (let drawIndex = 0; drawIndex < drawsForEvent; drawIndex += 1) {
      const drawDir = getPlayerStatics(seats, turnState, seat.id).drawFromBottom ? 'bottom' : 'top'
      const response = drawCard(seat, drawDir)
      if (!response.ok) {
        if (response.error === 'Your library is empty.') {
          seat.pendingLossReason = 'draw'
          events.push({ type: 'draw-attempted', seatId: seat.id, succeeded: false })
          drawFailed = true
          break
        }
        return { ok: false, error: response.error }
      }
      drawnCount += 1
      noteCardDrawn(turnState, seat.id)
      const drawnCard = seat.handCards.at(-1)
      events.push({ type: 'card-drawn', seatId: seat.id, cardId: drawnCard?.id, cardName: drawnCard?.name })
      markMiracleDraw(turnState, seat, drawnCard, seats)
    }
  }
  return { ok: true, events, drawnCount, replacementCount: replacedThis ? drawnCount : amount,
    replaced: replacedThis, drawFailed }
}
