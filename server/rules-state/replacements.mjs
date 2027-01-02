import { applyEnduringAngelLifeReplacement } from '../engine/domains/combat-runtime.mjs'
import {
  isQuestingBeastCombatDamageUnpreventable,
  isRainOfGoreApplicable,
} from '../engine/domains/combat-and-damage-shields.mjs'
import { applyAssembleContraptionReplacements } from '../engine/domains/layers-and-text.mjs'
import { diesReplacementDetail, heldDiesReplacement, exilesInsteadOfDying } from '../engine/zone-replacements.mjs'
import {
  diesInfoFromGraveyardReplacement,
  getHeldChosenGraveyardReplacement,
  graveyardReplacement,
} from './graveyard-moves.mjs'
import { damageCantBePrevented } from './player-effects.mjs'
import { drawCard } from '../table/library-actions.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasLostAllAbilities,
  isCreature,
} from '../rules-characteristics.mjs'
import {
  cardHasRule,
  getBattlefieldTriggeredAbilities,
  getPlayerStatics,
} from '../card-rules.mjs'
import { getCounterAmount } from './rules-counters.mjs'
import { computeReplacedCounterAmount } from './counter-replacement-core.mjs'
import { applyExtendedDamageOperation } from '../engine/damage-replacements.mjs'
import { applyDrawProgramOperation, noteDrawReplacementUsed } from '../engine/draw-replacements.mjs'
import { engineSchemas, preventionPrograms, REPLACEMENT_OPERATION_TYPES, startProcedure } from './effect-schemas.mjs'
import {
  matchesReplacement,
  DAMAGE_PREVENTION_OPERATIONS,
  damageRedirectRecipient,
  preventsWithoutResult,
} from './event-matchers.mjs'
import { getRuntimeArray, markSeatLostLifeThisTurn, adjustPermanentCounterForRules } from './turn-tracking.mjs'
import {
  collectDyingCreatureReplacements,
  dyingCreatureReplacementChoice,
  findPendingReplacementDecision,
  applyDrawReplacementOperation,
  applyTokenReplacementOperation,
  applyStaticDamageReplacements,
} from './replacement-matchers.mjs'

export { collectDyingCreatureReplacements, dyingCreatureReplacementChoice }

export function changeLifeTotalForRules(seats, turnState, seatId, delta, events, eventDetails = {}, options = {}) {
  const seat = seats.find((item) => item.id === seatId && !item.isEliminated)
  if (!seat || !Number.isSafeInteger(delta) || !Number.isSafeInteger(seat.lifeTotal)) return null
  let actualDelta = delta
  // "Players can't gain life" (PS1): the life gain doesn't happen.
  if (delta > 0 && getPlayerStatics(seats, turnState, seat.id).cantGainLife) return 0
  // A5B: "Players can't lose life this turn" (119.8): life loss doesn't happen.
  if (delta < 0 && getPlayerStatics(seats, turnState, seat.id).cantLoseLife) return 0
  if (delta > 0) {
    const doublesLifeGain = seat.lifeTotal <= 5
      && (seat.battlefieldCards ?? []).some((card) =>
        (card.oracle_text ?? '').includes(
          'If you would gain life while you have 5 or less life, you gain twice that much life instead.',
        ))
    const replacement = applyReplacementEffects(seats, turnState, {
      type: 'life-gain',
      targetSeatId: seat.id,
      amount: delta,
    }, options)
    if (replacement.pendingReplacementOrder) return { pendingReplacementOrder: replacement.pendingReplacementOrder }
    actualDelta = replacement.event.amount * (doublesLifeGain ? 2 : 1)
    // B28: a gain replaced by that much life loss (a loss, not a gain: "players can't lose life" still stops it).
    if (Number.isSafeInteger(replacement.event.lifeLossInstead) && replacement.event.lifeLossInstead > 0) {
      if (getPlayerStatics(seats, turnState, seat.id).cantLoseLife) return 0
      actualDelta = -replacement.event.lifeLossInstead
    } else if (actualDelta > 0 && options?.p65fLifeSource && isRainOfGoreApplicable(seats, turnState, {
      type: 'life-gain',
      targetSeatId: seat.id,
      sourceControllerSeatId: options.p65fLifeSource.controllerSeatId,
      fromLifelink: options.p65fLifeSource.fromLifelink === true,
      fromCombatLifelink: options.p65fLifeSource.fromCombatLifelink === true,
    }, cardHasRule, hasLostAllAbilities)) {
      if (getPlayerStatics(seats, turnState, seat.id).cantLoseLife) return 0
      actualDelta = -actualDelta
    }
  }
  if (actualDelta < 0) {
    // P6.4F (Bloodletter of Aclazotz): If an opponent would lose life during your turn, they lose twice that much life instead.
    if (turnState && Number.isSafeInteger(turnState.activeSeatId) && turnState.activeSeatId !== seat.id) {
      const activeSeat = seats.find((s) => s.id === turnState.activeSeatId && !s.isEliminated)
      if (activeSeat) {
        for (const perm of activeSeat.battlefieldCards ?? []) {
          if (cardHasRule(perm, 'opponentLifeLossDoubleYourTurn', seats, turnState) === true) {
            actualDelta *= 2
          }
        }
      }
    }
    // MBC (Selenia's Curse): If enchanted player would lose life, they lose twice that much life instead.
    for (const s of seats) {
      if (s.isEliminated) continue
      for (const perm of s.battlefieldCards ?? []) {
        if (perm.attachedToSeatId === seat.id
          && cardHasRule(perm, 'enchantedPlayerLifeLossDouble', seats, turnState) === true) {
          actualDelta *= 2
        }
      }
    }
  }
  if (!Number.isSafeInteger(actualDelta)
    || !Number.isSafeInteger(seat.lifeTotal + actualDelta)) return null
  if (actualDelta < 0 && seat.lifeTotal + actualDelta <= 0) {
    const enduring = applyEnduringAngelLifeReplacement(seats, turnState, seat, seat.lifeTotal + actualDelta, events)
    if (enduring?.replaced) return enduring.delta
  }
  seat.lifeTotal += actualDelta
  if (actualDelta < 0) {
    markSeatLostLifeThisTurn(turnState, seat.id, seats, -actualDelta)
  } else if (actualDelta > 0 && turnState && Object.isExtensible(turnState)) {
    const sym = Symbol.for('mtg.pendingLifeGainBySeat')
    const cur = turnState[sym] ?? (turnState[sym] = {})
    cur[seat.id] = (cur[seat.id] ?? 0) + actualDelta
  }
  if (Array.isArray(events)) {
    const lifeEvt = { ...eventDetails, type: 'life-changed', seatId: seat.id, delta: actualDelta }
    if (actualDelta > 0 && options?.p65fLifeSource?.stackKind === 'spell') {
      const snap = options.p65fLifeSource.cardSnapshot
      const front = String(snap?.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
      if (/\b(?:Instant|Sorcery)\b/i.test(front) && (snap?.colors ?? []).includes('W')) {
        Object.defineProperty(lifeEvt, 'p65fWhiteInstantOrSorcery', { value: true, enumerable: false, configurable: true })
      }
    }
    if (actualDelta < 0 && options?.fromDamage !== true
      && Number.isSafeInteger(options?.p65fLifeSource?.controllerSeatId)) {
      Object.defineProperty(lifeEvt, 'causedBySpellOrAbilityControllerSeatId', {
        value: options.p65fLifeSource.controllerSeatId,
        enumerable: false,
        configurable: true,
      })
    }
    events.push(lifeEvt)
  }
  return actualDelta
}

// RM1: where a creature that would die goes instead ('exile', 'libraryTop'),
// or null when it dies. Ask before it leaves the battlefield: the replacement's
// source must still be there ("if this creature would die"). With two or more
// non-commuting replacements, resumable callers (destroy, sacrifice, SBA) ask
// the creature's controller (CR 616.1; #328) and hold the chosen replacement;
// synchronous callers fall back to store order.
export function dyingCreatureReplacement(seats, turnState, card, seat) {
  return dyingCreatureReplacementInfo(seats, turnState, card, seat)?.destination ?? null
}

// B18: the same, with the replacement that applied (`replacedBy`: its source, `linkToSource`, `counters`).
export function dyingCreatureReplacementInfo(seats, turnState, card, seat) {
  const chosen = getHeldChosenGraveyardReplacement(turnState, card.id, seats)
  if (chosen !== undefined) {
    if (!chosen) return null
    return chosen.diesInfo ? structuredClone(chosen.diesInfo) : diesInfoFromGraveyardReplacement(chosen.replacement)
  }
  // 122.1h: a permanent with a finality counter on it is exiled instead of going to a graveyard.
  if (getCounterAmount(card, 'finality') > 0) return { destination: 'exile' }
  // B28: a granted "if this creature would die, exile it instead".
  if (exilesInsteadOfDying(card, seats, turnState)) return { destination: 'exile' }
  // P6.4E: Firestorm Phoenix — if this creature would die, return it to owner's hand instead & lock until owner's next turn.
  if (cardHasRule(card, 'firestormPhoenixDiesReplacement', seats, turnState) === true && !hasLostAllAbilities(card, seats, turnState)) {
    return { destination: 'hand', replacedBy: { firestormPhoenix: true } }
  }
  const held = heldDiesReplacement(turnState, card.id)
  if (held !== undefined) return held
  if ((turnState?.replacementEffects ?? []).some((effect) => effect.eventType === 'dies')) {
    const result = applyReplacementEffects(seats, turnState, { type: 'dies', targetCardId: card.id, targetSeatId: seat.id,
      object: { card, seat } })
    if (result.event.type === 'dies-replaced' && result.event.destination) {
      return { destination: result.event.destination, ...(result.event.replacedBy ? { replacedBy: result.event.replacedBy } : {}) }
    }
  }
  // The Darkness Crystal: exile nontoken opponent creature instead of dying and gain 2 life.
  if (card.isToken !== true && seat) {
    for (const candidate of seats) {
      if (candidate.id === seat.id) continue
      const crystal = (candidate.battlefieldCards ?? []).find((permanent) =>
        cardHasRule(permanent, 'exilesOpponentNontokenCreaturesWithLifeGain') === true)
      if (crystal) {
        return {
          destination: 'exile',
          replacedBy: { linkToSource: true, sourceCardId: crystal.id, darknessCrystalSeatId: candidate.id },
        }
      }
    }
  }
  // Stone of Erech: exile opponent creature instead of dying.
  if (seat && seats.some((stoneController) => stoneController.id !== seat.id
    && (stoneController.battlefieldCards ?? []).some((permanent) =>
      cardHasRule(permanent, 'exilesOpponentCreaturesInsteadOfDying', seats, turnState) === true))) {
    return { destination: 'exile' }
  }
  // MV1: "if a card would be put into a graveyard from anywhere, exile it [shuffle
  // it into its owner's library] instead" ('exile', 'libraryShuffle').
  const replacement = graveyardReplacement(card, 'battlefield', { seats, turnState })
  return diesInfoFromGraveyardReplacement(replacement)
}

function exileTopLibraryCardsForDamage(seats, transformed) {
  if (transformed.type !== 'damage' || !Number.isSafeInteger(transformed.targetSeatId)) return false
  const targetSeat = seats.find((seat) =>
    seat.id === transformed.targetSeatId && !seat.isEliminated)
  if (!targetSeat || !Array.isArray(targetSeat.mainDeck)) return false
  const amount = Math.max(0, transformed.amount ?? 0)
  for (let index = 0; index < amount && targetSeat.mainDeck.length > 0; index += 1) {
    const [card] = targetSeat.mainDeck.splice(targetSeat.mainDeck.length - 1, 1)
    card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : targetSeat.id
    targetSeat.exileCards ??= []
    targetSeat.exileCards.push(card)
  }
  targetSeat.exileCards ??= []
  targetSeat.deckCount = targetSeat.mainDeck.length
  targetSeat.exileCount = targetSeat.exileCards.length
  transformed.amount = 0
  return true
}

export function applyReplacementEffects(seats, turnState, event, options = {}) {
  if (event?.type === 'assemble-contraption') {
    const updated = applyAssembleContraptionReplacements(seats, turnState, event, cardHasRule, hasLostAllAbilities, deriveCardCharacteristics)
    return { event: updated, appliedEffectIds: [], sideEffectEvents: [], splitEvents: [] }
  }
  // DR1: effects that already applied to the event a redirected part split from (614.5).
  const excluded = new Set(options.excludeEffectIds ?? [])
  const effects = getRuntimeArray(turnState, 'replacementEffects')
    .filter((effect) => !excluded.has(effect.id))
    .sort((first, second) => (second.selfReplacement === true) - (first.selfReplacement === true)
      || (options.replacementOrder?.indexOf(first.id) ?? -1) - (options.replacementOrder?.indexOf(second.id) ?? -1)
      || (first.timestamp ?? 0) - (second.timestamp ?? 0))
  const transformed = { ...event }
  const appliedEffectIds = []
  const sideEffectEvents = []
  // DR1: parts of the damage redirected by "the next N damage ... is dealt to
  // <recipient> instead"; the caller deals each as damage of its own.
  const splitEvents = []
  // DP1: damage that can't be prevented (615.12). Prevention effects prevent
  // nothing, and prevention shields aren't used up; a shield counter is still
  // removed, but the damage is dealt.
  // DX3: or this damage alone ("the damage can't be prevented": event.cantBePrevented).
  const unpreventable = event.type === 'damage' && (event.cantBePrevented === true
    || damageCantBePrevented(turnState, event)
    || isQuestingBeastCombatDamageUnpreventable(seats, turnState, event, cardHasRule, hasLostAllAbilities))

  const applicable = effects.filter((effect) =>
    matchesReplacement(effect, transformed, seats, turnState, options.damageBatchId)
    && !(unpreventable && preventsWithoutResult(effect.operation)))
  const pendingReplacementOrder = findPendingReplacementDecision(seats, turnState, event, transformed, applicable, options)
  if (pendingReplacementOrder) {
    return { event: transformed, appliedEffectIds, sideEffectEvents, pendingReplacementOrder }
  }

  for (const effect of effects) {
    if (!matchesReplacement(effect, transformed, seats, turnState, options.damageBatchId)) continue
    const operation = effect.operation
    if (!operation || !REPLACEMENT_OPERATION_TYPES.has(operation.type)) continue
    if (unpreventable && preventsWithoutResult(operation)) continue
    const amountBeforeOperation = transformed.type === 'damage' ? Math.max(0, transformed.amount ?? 0) : 0
    if (operation.type === 'insteadProgram') {
      if (!applyDrawProgramOperation(effect, transformed, findBattlefieldCard(seats, effect.sourceCardId)?.card.name
        ?? effect.sourceCardSnapshot?.name)) continue
      noteDrawReplacementUsed(turnState, effect)
    } else if (operation.type === 'cantDrawMoreThanOne') {
      continue
    } else if (operation.type === 'ubaMaskDraw' || operation.type === 'drawFromMangaraTome' || operation.type === 'doubleDrawExceptFirstDrawStep') {
      if (!applyDrawReplacementOperation(seats, turnState, effect, operation, transformed, sideEffectEvents)) continue
    } else if (operation.type === 'exileCardsForDamage' || operation.type === 'preventAndExilePreventedDamage') {
      if (!exileTopLibraryCardsForDamage(seats, transformed)) continue
    } else if (operation.type === 'prevent') {
      transformed.amount = 0
    } else if (operation.type === 'preventAndGainLife' || operation.type === 'preventAndPutCounters') {
      // PV1: the damage is prevented; what follows uses the amount prevented.
      if (transformed.type !== 'damage') continue
      const prevented = Math.max(0, transformed.amount ?? 0)
      transformed.amount = 0
      if (prevented > 0 && operation.type === 'preventAndGainLife') {
        const canOrder = options.allowDecision === true && Boolean(engineSchemas.startProcedure) && !turnState?.pendingKeywordChoice
        const lifeResult = changeLifeTotalForRules(
          seats, turnState, operation.seatId, prevented, sideEffectEvents, {},
          { allowDecision: canOrder },
        )
        if (lifeResult?.pendingReplacementOrder && engineSchemas.startProcedure && !turnState?.pendingKeywordChoice) {
          const pending = lifeResult.pendingReplacementOrder
          const seatId = pending.event?.targetSeatId ?? pending.event?.seatId ?? operation.seatId
          startProcedure(seats, turnState, {
            kind: 'lifeGainReplacement',
            controllerSeatId: seatId,
            ...(typeof effect.sourceCardId === 'string' ? { sourceCardId: effect.sourceCardId } : {}),
            label: 'Life gain replacement',
            program: [{ op: 'gainLife', players: { seat: seatId }, amount: Math.max(0, pending.event?.amount ?? prevented), replacementOrder: pending }],
          }, sideEffectEvents)
        }
      } else if (prevented > 0) {
        const target = typeof transformed.targetCardId === 'string' ? findBattlefieldCard(seats, transformed.targetCardId) : null
        const placed = target ? computeReplacedCounterAmount(seats, turnState, target.seat, target.card, '+1/+1', prevented, {}, applyReplacementEffects).amount : 0
        if (placed > 0) adjustPermanentCounterForRules(target.seat, target.card, '+1/+1', placed, sideEffectEvents)
      }
    } else if (operation.type === 'preventAndRemoveCounters') {
      // PV2: the counters are removed even when the damage can't be prevented
      // (the cards' rulings); "that many" is the damage that would be dealt.
      if (transformed.type !== 'damage' || typeof transformed.targetCardId !== 'string') continue
      const wouldBeDealt = Math.max(0, transformed.amount ?? 0)
      // B24: "while it has a +1/+1 counter on it": without one the damage is dealt.
      // RV44: combat damage is dealt at once: all of it is prevented when there was one before it.
      if (operation.whileHasCounter === true) {
        const guarded = findBattlefieldCard(seats, transformed.targetCardId)?.card
        const damageStep = transformed.combatDamage === true ? `${turnState.turnNumber}:${turnState.step}:${turnState.combatPhaseNumber ?? 0}` : null
        if (getCounterAmount(guarded, '+1/+1') <= 0 && (!damageStep || guarded?.counterGuardedCombatStep !== damageStep)) continue
        if (guarded && damageStep) guarded.counterGuardedCombatStep = damageStep
      }
      if (!unpreventable) transformed.amount = 0
      const target = findBattlefieldCard(seats, transformed.targetCardId)
      // Combat damage is dealt at once: "remove a +1/+1 counter" happens once
      // for all the creature's combat damage of this step (the cards' rulings;
      // as shield counters, 122.1c).
      const combatStep = transformed.combatDamage === true ? `${turnState.turnNumber}:${turnState.step}:${turnState.combatPhaseNumber ?? 0}` : null
      if (target && operation.amount === 1 && combatStep && target.card.counterRemovalCombatStep === combatStep) continue
      if (target && operation.amount === 1 && combatStep) target.card.counterRemovalCombatStep = combatStep
      const count = operation.amount === 1 ? 1 : wouldBeDealt
      const beforeCounters = target ? getCounterAmount(target.card, '+1/+1') : 0
      if (target && count > 0) adjustPermanentCounterForRules(target.seat, target.card, '+1/+1', -count, sideEffectEvents)
      const actualRemoved = target ? Math.max(0, beforeCounters - getCounterAmount(target.card, '+1/+1')) : 0
      if (actualRemoved > 0 && operation.program) {
        preventionPrograms.run?.(seats, turnState, effect, { ...transformed, prevented: actualRemoved }, sideEffectEvents)
      }
    } else if (operation.type === 'optionalRedirectSeat') {
      if (transformed.type !== 'damage' || (transformed.amount ?? 0) <= 0 || transformed.cantBeRedirected === true) continue
      const order = options.replacementOrder ?? []
      if (order.includes(`__decline__:${effect.id}`)) continue
      if (options.allowDecision === true && !order.includes(effect.id)) continue
      const destSeat = seats.find((seat) => seat.id === operation.seatId && !seat.isEliminated)
      if (!destSeat) continue
      transformed.targetCardId = undefined
      transformed.targetSeatId = destSeat.id
    } else if (operation.type === 'optionalPreventBySubtypeCount') {
      if (transformed.type !== 'damage' || (transformed.amount ?? 0) <= 0) continue
      const order = options.replacementOrder ?? []
      if (order.includes(`__decline__:${effect.id}`)) continue
      if (options.allowDecision === true && !order.includes(effect.id)) continue
      const controllerSeat = seats.find((seat) => seat.id === effect.controllerSeatId && !seat.isEliminated)
      const count = (controllerSeat?.battlefieldCards ?? []).filter((card) => {
        if (card.isPhasedOut === true) return false
        const typeLine = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? ''
        return new RegExp(`\\b${operation.subtype}\\b`, 'i').test(typeLine)
      }).length
      if (count > 0) transformed.amount = Math.max(0, (transformed.amount ?? 0) - count)
    } else if (operation.type === 'preventAmount') {
      if (transformed.type !== 'damage') continue
      transformed.amount = Math.max(0, (transformed.amount ?? 0) - operation.amount)
    } else if (operation.type === 'preventThen' || operation.type === 'insteadThen' || operation.type === 'alsoThen') {
      // SH1: what follows uses the amount prevented (replaced); P6.3B `alsoThen` keeps original damage and also runs the program (Eye for an Eye).
      if (transformed.type !== 'damage' || !(transformed.amount > 0)) continue
      const prevented = transformed.amount
      if (operation.type !== 'alsoThen' && (!unpreventable || operation.type === 'insteadThen')) transformed.amount = 0
      preventionPrograms.run?.(seats, turnState, effect, { ...transformed, prevented }, sideEffectEvents)
    } else if (operation.type === 'setMinAmountToSourcePower') {
      if (transformed.type !== 'damage' || !(transformed.amount > 0)) continue
      const src = typeof effect.sourceCardId === 'string' ? findBattlefieldCard(seats, effect.sourceCardId)?.card : null
      const srcPower = src ? deriveCardCharacteristics(src, turnState.continuousEffects ?? [], seats, turnState).power : null
      if (Number.isSafeInteger(srcPower) && srcPower > transformed.amount) {
        transformed.amount = srcPower
      }
    } else if (operation.type === 'preventToOne') {
      if (transformed.type !== 'damage') continue
      transformed.amount = Math.min(1, Math.max(0, transformed.amount ?? 0))
    } else if (operation.type === 'preventOne') {
      if (transformed.type !== 'damage' || (transformed.amount ?? 0) <= 0) continue
      transformed.amount = Math.max(0, transformed.amount - 1)
    } else if (operation.type === 'preventUpToAmount') {
      const remaining = effect.remainingAmount ?? operation.amount
      const prevented = Math.min(Math.max(0, transformed.amount ?? 0), remaining)
      transformed.amount = Math.max(0, (transformed.amount ?? 0) - prevented)
      effect.remainingAmount = remaining - prevented
      if (prevented > 0 && operation.program) preventionPrograms.run?.(seats, turnState, effect, { ...transformed, prevented }, sideEffectEvents)
    } else if (operation.type === 'setAmount' && Number.isSafeInteger(operation.amount)) {
      transformed.amount = Math.max(0, operation.amount)
    } else if (operation.type === 'modifyAmount' && Number.isSafeInteger(operation.amount)) {
      // RV37 (CR 120.8 / 614.7): 0 damage is not damage dealt and 0 life is not life gained, so "+N" replacements can't modify it.
      if ((transformed.type === 'damage' || transformed.type === 'life-gain') && (transformed.amount ?? 0) <= 0) continue
      transformed.amount = Math.max(0, (transformed.amount ?? 0) + operation.amount)
    } else if (operation.type === 'multiplyAmount' && Number.isSafeInteger(operation.amount)) {
      transformed.amount = Math.max(0, (transformed.amount ?? 0) * operation.amount)
    } else if (operation.type === 'halve') {
      // Damage, "half that many tokens, rounded down" (RE2), and "half that many counters, rounded down" (Vorinclex, P6.4C).
      if (transformed.type !== 'damage' && transformed.type !== 'token-creation' && transformed.type !== 'counter-placement') continue
      transformed.amount = Math.floor(Math.max(0, transformed.amount ?? 0) / 2)
    } else if (operation.type === 'replaceToken' || operation.type === 'addBonusToken' || operation.type === 'oneOfEachToken') {
      if (!applyTokenReplacementOperation(effect, operation, transformed)) continue
    } else if (['redirectSeat', 'redirectCard', 'redirectToSourceController', 'redirectToDamageSource', 'redirectToSource', 'redirectToAttached', 'redirectToTargetController']
      .includes(operation.type)) {
      if (transformed.type !== 'damage' || transformed.cantBeRedirected === true) continue
      const recipient = damageRedirectRecipient(seats, turnState, operation, transformed, effect)
      if (!recipient) continue
      // DR1: "the next N damage": only up to the remaining amount is
      // redirected; the rest stays with the original recipient.
      if (effect.remainingAmount !== undefined) {
        const amount = Math.max(0, transformed.amount ?? 0)
        if (amount <= 0) continue
        const moved = Math.min(amount, effect.remainingAmount)
        effect.remainingAmount -= moved
        if (moved < amount) {
          const { targetCardId: _card, targetSeatId: _seat, ...rest } = transformed
          splitEvents.push({ event: { ...rest, ...recipient, amount: moved },
            excludeEffectIds: [...excluded, ...appliedEffectIds, effect.id] })
          transformed.amount = amount - moved
          appliedEffectIds.push(effect.id)
          continue
        }
      }
      delete transformed.targetCardId
      delete transformed.targetSeatId
      Object.assign(transformed, recipient)
    } else if (operation.type === 'redirectToFirstCreature') {
      if (transformed.type !== 'damage' || transformed.cantBeRedirected === true
        || !Number.isSafeInteger(effect.redirectCreatureControllerSeatId)) continue
      const owner = seats.find((seat) =>
        seat.id === effect.redirectCreatureControllerSeatId && !seat.isEliminated)
      const target = owner?.battlefieldCards.find((card) =>
        isCreature(card, deriveCardCharacteristics(
          card, turnState.continuousEffects ?? [], seats, turnState,
        )))
      if (!target) continue
      transformed.targetCardId = target.id
      delete transformed.targetSeatId
    } else if (operation.type === 'lifeGainToLoss') {
      // B28: "that player loses that much life instead" (the gain is replaced; changeLifeTotalForRules applies the loss).
      if (transformed.type !== 'life-gain' || transformed.lifeLossInstead !== undefined || (transformed.amount ?? 0) <= 0) continue
      transformed.lifeLossInstead = Math.max(0, transformed.amount ?? 0)
      transformed.amount = 0
      // No longer a life gain: other life-gain replacements don't apply to it.
      transformed.type = 'life-gain-replaced-by-loss'
    } else if (operation.type === 'doubleLifeGain') {
      if (transformed.type !== 'life-gain') continue
      transformed.amount = (transformed.amount ?? 0) * 2
    } else if (operation.type === 'lifeGainToDraw') {
      if (transformed.type !== 'life-gain' || !Number.isSafeInteger(transformed.targetSeatId)) continue
      const targetSeat = seats.find((seat) => seat.id === transformed.targetSeatId && !seat.isEliminated)
      const count = Math.min(100, Math.max(0, transformed.amount ?? 0))
      if (targetSeat && count > 0) {
        for (let index = 0; index < count; index += 1) {
          const draw = drawCard(targetSeat)
          if (!draw.ok) {
            if (draw.error === 'Your library is empty.') targetSeat.pendingLossReason = 'draw'
            break
          }
          sideEffectEvents.push({ type: 'card-drawn', seatId: targetSeat.id })
        }
      }
      transformed.amount = 0
    } else if (operation.type === 'immortalCoilDamagePrevention') {
      if (transformed.type !== 'damage' || (transformed.amount ?? 0) <= 0
        || !Number.isSafeInteger(transformed.targetSeatId)) continue
      const targetSeat = seats.find((seat) => seat.id === transformed.targetSeatId && !seat.isEliminated)
      if (!targetSeat) continue
      const prevented = Math.max(0, transformed.amount ?? 0)
      const exiledIds = []
      for (let index = 0; index < prevented && (targetSeat.graveyardCards ?? []).length > 0; index += 1) {
        const [card] = targetSeat.graveyardCards.splice(targetSeat.graveyardCards.length - 1, 1)
        targetSeat.graveyardCount = targetSeat.graveyardCards.length
        const owner = seats.find((seat) => seat.id === card.ownerSeatId && !seat.isEliminated) ?? targetSeat
        owner.exileCards ??= []
        owner.exileCards.push(card)
        owner.exileCount = owner.exileCards.length
        exiledIds.push(card.id)
      }
      if (exiledIds.length > 0) sideEffectEvents.push({ type: 'cards-left-graveyard',
        seatId: targetSeat.id, cardIds: exiledIds })
      transformed.amount = 0
      if (targetSeat.graveyardCards.length === 0) targetSeat.pendingLossReason = 'effect'
    } else if (operation.type === 'moveInstead') {
      // RM1: "if <it> would die, exile it [put it on top of its owner's
      // library] instead". The creature doesn't die, so no other "would die"
      // replacement applies to it any more (614.6).
      if (transformed.type !== 'dies') continue
      transformed.destination = operation.to
      transformed.type = 'dies-replaced'
      // B18: the replacement's source ("When you do", "exiled with"), and counters the exiled card gets.
      transformed.replacedBy = diesReplacementDetail(effect)
    } else if (applyExtendedDamageOperation(seats, turnState, effect, transformed, unpreventable, sideEffectEvents,
      { findBattlefieldCard, getCounterAmount, adjustPermanentCounterForRules, deriveCardCharacteristics })) {
      // Handled by B10 extended damage replacement operations.
    } else {
      continue
    }

    if (transformed.type === 'damage' && (DAMAGE_PREVENTION_OPERATIONS.has(operation.type)
      || operation.type === 'preventEachOneRemoveCounter' || operation.type === 'preventAndRemoveCounters')) {
      const preventedDelta = amountBeforeOperation - Math.max(0, transformed.amount ?? 0)
      if (preventedDelta > 0 && (effect.emitPreventedEvent === true
        || getBattlefieldTriggeredAbilities(seats, [], turnState).some((a) => a.event?.type === 'damage-prevented'))) {
        sideEffectEvents.push({
          type: 'damage-prevented',
          seatId: transformed.targetSeatId,
          targetCardId: transformed.targetCardId,
          targetSeatId: transformed.targetSeatId,
          amount: preventedDelta,
          sourceCardId: transformed.sourceCardId,
          sourceControllerSeatId: transformed.sourceControllerSeatId,
          sourceIsCreature: transformed.sourceIsCreature === true,
          combatDamage: transformed.combatDamage === true,
          ...(effect.emitPreventedEvent === true ? { shieldId: effect.id } : {}),
        })
      }
    }

    appliedEffectIds.push(effect.id)
    if (Number.isSafeInteger(effect.remainingUses) && !(options.damageBatchId !== undefined && effect.usedInDamageBatch === options.damageBatchId)) {
      effect.remainingUses = Math.max(0, effect.remainingUses - 1)
      if (options.damageBatchId !== undefined) effect.usedInDamageBatch = options.damageBatchId
    }
  }
  applyStaticDamageReplacements(seats, turnState, event, transformed, options, unpreventable, applyReplacementEffects)
  return { event: transformed, appliedEffectIds, sideEffectEvents, ...(splitEvents.length ? { splitEvents } : {}) }
}
