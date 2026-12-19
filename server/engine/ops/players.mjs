import { hasControlEffects, noteLastingControl, noteLinkedControl } from '../../rules-state/control-effects.mjs'
import { noteMonarchChange } from '../cycling-and-designations.mjs'
import { cantBecomeMonarch } from '../player-and-venture-rules.mjs'
import { randomUUID } from 'node:crypto'
import { applyDayNightToPermanents } from '../../faces/transform.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../rules-characteristics.mjs'
import { MAX_SPEED } from '../../rules-state.mjs'
import { cardHasRule, getPlayerStatics } from '../../card-rules.mjs'
import { moveCardToExile } from '../../table/card-movement.mjs'
import { addPlayerEffect } from '../../rules-state/player-effects.mjs'
import { replacedPlayerCounterAmount } from '../../rules-state/counter-replacements.mjs'
import { getRuntimeArray, untapPermanentForRules } from '../../rules-state.mjs'
import { OBJECT_FILTER } from '../filters.mjs'
import { CONDITION, QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { lastStepOfPhase, queueAdditionalSteps } from '../turn-step-scheduling.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, PLAYER_SET, liveSourceEntry, resolveObjects, resolvePlayer, resolvePlayers } from '../refs.mjs'
import { arrayOf, boolean, integer, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { removePermanentFromCombat } from '../combat-restrictions.mjs'
import { queueExtraCombatSpec } from '../domains/combat-runtime.mjs'
import { temptPlayerWithRing } from '../../rules-state/ring-tempts.mjs'
import { ringBearerOptions } from '../player-and-venture-rules.mjs'

// Player-level state: designations (monarch, initiative), speed, extra
// turns, and control of permanents.

const EXTRA_TURN_LIMIT = 10

// Timesifter repeatedly exiles one library card per active player until one
// player has revealed a strictly greater mana value than every other player.
export const resolveTimesifter = defineOp({
  op: 'resolveTimesifter',
  fields: {},
  execute(ctx) {
    const activeSeats = ctx.seats.filter((seat) => !seat.isEliminated)
    if (activeSeats.length < 2) return undefined
    let tiedSeats = activeSeats
    while (tiedSeats.length > 1) {
      const revealed = []
      for (const seat of tiedSeats) {
        if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.exileCards)) {
          return 'A Timesifter player library or exile is unavailable.'
        }
        const card = seat.mainDeck.at(-1)
        if (!card) continue
        card.ownerSeatId ??= seat.id
        const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'library',
          sourceSeatId: seat.id, targetSeatId: seat.id })
        if (!moved.ok) return moved.error ?? 'The revealed card could not be exiled.'
        ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: card.id,
          sourceCardId: ctx.stackObject.sourceCardId })
        revealed.push({ seat, manaValue: Number(card.cmc ?? card.mana_value ?? 0) })
      }
      if (revealed.length === 0) break
      const highest = Math.max(...revealed.map((entry) => entry.manaValue))
      tiedSeats = revealed.filter((entry) => entry.manaValue === highest).map((entry) => entry.seat)
    }
    if (tiedSeats.length === 1) {
      ctx.turnState.extraTurnSeatIds ??= []
      ctx.turnState.extraTurnSeatIds.push(tiedSeats[0].id)
      ctx.events.push({ type: 'extra-turn-scheduled', seatId: tiedSeats[0].id,
        sourceCardId: ctx.stackObject.sourceCardId })
    }
    return undefined
  },
  describe: () => 'resolve Timesifter',
})

// Prevent a player from casting spells from their hand until a chosen seat's
// next turn begins. The affected player and expiry seat may differ.
export const restrictCastingFromHandUntilSeatTurn = defineOp({
  op: 'restrictCastingFromHandUntilSeatTurn',
  fields: { player: PLAYER_REF, expiresAtSeat: PLAYER_REF, source: optional(string({ maxLength: 64 })) },
  execute(ctx, step) {
    const player = resolvePlayer(ctx, step.player)
    const expiresAt = resolvePlayer(ctx, step.expiresAtSeat)
    if (!player || !expiresAt) return undefined
    player.memoryVesselRestriction = {
      sourceCardId: step.source === 'source' ? ctx.stackObject.sourceCardId : step.source,
      controllerSeatId: expiresAt.id,
      activatedAtTurnNumber: ctx.turnState.turnNumber,
    }
    return undefined
  },
  describe: () => 'restrict casting from hand until a seat turn',
})

// The player becomes the monarch or takes the initiative. Taking the
// initiative reports an event, even when the player already has it.
export const playerDesignation = defineOp({
  op: 'playerDesignation',
  fields: {
    player: PLAYER_REF,
    designation: literal('monarch', 'initiative'),
    event: optional(literal('monarch-changed')),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat) return step.error ?? 'That player is no longer in the game.'
    if (step.designation === 'monarch') {
      // B20: becoming the monarch is an event ("whenever you become the monarch"); already being it is not (725).
      const previousSeatId = ctx.turnState.monarchSeatId
      if (previousSeatId === seat.id) return undefined
      // A13: "you can't become the monarch this turn".
      if (cantBecomeMonarch(ctx.turnState, seat.id)) return undefined
      noteMonarchChange(ctx.turnState)
      ctx.turnState.monarchSeatId = seat.id
      ctx.events.push({ type: 'monarch-changed', seatId: seat.id,
        ...(Number.isSafeInteger(previousSeatId) ? { previousSeatId } : {}) })
      return undefined
    }
    // RV43: a player who already has the initiative and takes it again still ventures (726.5).
    ctx.turnState.initiativeSeatId = seat.id
    ctx.events.push({ type: 'initiative-taken', seatId: seat.id })
    return undefined
  },
  describe: (step) => step.designation === 'monarch' ? 'become the monarch' : 'take the initiative',
})

// Start your engines! (speed becomes 1 if it is lower) or increase speed by
// one, at most once per turn and up to the maximum.
export const speed = defineOp({
  op: 'speed',
  fields: {
    players: PLAYER_SET,
    // O17: 'reduce' lowers speed by one, never below 1 ("this effect can't reduce their speed below 1").
    change: literal('start', 'advance', 'reduce'),
  },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      const current = Number.isSafeInteger(seat.speed) ? seat.speed : 0
      if (step.change === 'start') {
        if (current >= 1) continue
        seat.speed = 1
      } else if (step.change === 'reduce') {
        if (current <= 1) continue
        seat.speed = current - 1
      } else {
        const advanced = ctx.turnState.speedAdvancedSeatIdsThisTurn ??= []
        if (advanced.includes(seat.id)) continue
        advanced.push(seat.id)
        seat.speed = Math.min(MAX_SPEED, current + 1)
        if (seat.speed === current) continue
      }
      ctx.events.push({ type: 'speed-changed', seatId: seat.id, speed: seat.speed })
    }
    return undefined
  },
  describe: (step) => step.change === 'start' ? 'start your engines' : step.change === 'reduce' ? 'reduce speed' : 'increase speed',
})

// Each player takes an extra turn after this one (at most 10 queued).
export const extraTurn = defineOp({
  op: 'extraTurn',
  // `bind`: names the turn it schedules (a `{ value }` id), for a delayed trigger of "that turn" (`when.extraTurn`).
  // P6.3A: `damageCantBePrevented`: during that extra turn, damage can't be prevented (Alchemist's Gambit).
  fields: {
    players: PLAYER_SET,
    bind: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
    damageCantBePrevented: optional(literal(true)),
    // P6.3E: Savor the Moment ("Skip the untap step of that turn.")
    skipUntapStep: optional(literal(true)),
    // P6.4A: Kang the Conqueror ("During that turn, power-up abilities can't be activated.")
    noPowerUpAbilities: optional(literal(true)),
  },
  execute(ctx, step) {
    const queue = getRuntimeArray(ctx.turnState, 'extraTurnSeatIds')
    for (const seat of resolvePlayers(ctx, step.players)) {
      if (queue.length >= EXTRA_TURN_LIMIT) break
      if (step.bind || step.damageCantBePrevented === true || step.skipUntapStep === true || step.noPowerUpAbilities === true) {
        // A named turn: keep the ids aligned with the queue (a queue filled elsewhere has none).
        const ids = getRuntimeArray(ctx.turnState, 'extraTurnIds')
        while (ids.length < queue.length) ids.push(null)
        const id = randomUUID()
        ids.push(id)
        if (step.bind) ctx.bindings[step.bind] = [{ value: id }]
        if (step.damageCantBePrevented === true) {
          addPlayerEffect(ctx.turnState, { kind: 'damageCantBePrevented', seatId: seat.id,
            expires: 'game', createdTurnNumber: ctx.turnState.turnNumber, extraTurnId: id })
        }
        if (step.skipUntapStep === true) {
          addPlayerEffect(ctx.turnState, { kind: 'skipExtraTurnUntapStep', seatId: seat.id,
            expires: 'game', createdTurnNumber: ctx.turnState.turnNumber, extraTurnId: id })
        }
        if (step.noPowerUpAbilities === true) {
          addPlayerEffect(ctx.turnState, { kind: 'noPowerUpDuringExtraTurn', seatId: seat.id,
            expires: 'game', createdTurnNumber: ctx.turnState.turnNumber, extraTurnId: id })
        }
      } else if (ctx.turnState.extraTurnIds?.length) {
        while (ctx.turnState.extraTurnIds.length < queue.length) ctx.turnState.extraTurnIds.push(null)
        ctx.turnState.extraTurnIds.push(null)
      }
      queue.push(seat.id)
      ctx.events.push({ type: 'extra-turn-scheduled', seatId: seat.id })
    }
    return undefined
  },
  describe: () => 'take an extra turn',
})

// The player gains control of each permanent (moved to their battlefield).
// A permanent they already control is unchanged. With `untap`, a moved
// permanent untaps.
export const giveControl = defineOp({
  op: 'giveControl',
  fields: {
    objects: OBJECT_SET,
    to: PLAYER_REF,
    untap: optional(boolean()),
    // Kept for the stored definitions: a `permanent-control-changed` event is always reported now.
    reportChange: optional(boolean()),
  },
  execute(ctx, step) {
    const recipient = resolvePlayer(ctx, step.to)
    if (!recipient) return undefined
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      if (seat.id !== recipient.id
        && deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true) {
        continue
      }
      noteLastingControl(card, seat.id, recipient.id)
      if (seat.id === recipient.id) continue
      seat.battlefieldCards.splice(seat.battlefieldCards.indexOf(card), 1)
      seat.battlefieldCount = seat.battlefieldCards.length
      recipient.battlefieldCards ??= []
      recipient.battlefieldCards.push(card)
      recipient.battlefieldCount = recipient.battlefieldCards.length
      // SV3: a permanent that changes control is removed from combat (506.4).
      removePermanentFromCombat(ctx.turnState, card.id)
      if (step.untap) untapPermanentForRules(card, recipient.id, ctx.events)
      // RV36 (302.6): every real control change is recorded, so the permanent is "summoning sick" for its new controller.
      ctx.events.push({ type: 'permanent-control-changed', cardId: card.id, previousSeatId: seat.id,
        seatId: recipient.id })
    }
    return undefined
  },
  describe: () => 'give control',
})

// The controller gains control of each permanent for as long as they control the
// source (optionally only while it stays tapped): nothing happens if they don't
// control it already (611.2b), and the control ends when they lose control of the
// source or it leaves. `whileSourceOnBattlefield` (an Aura: "for as long as this Aura
// remains on the battlefield") ignores who controls the source.
// With `prohibitAttackAndBlock`, the permanent can't attack or block meanwhile.
export const gainControlWhileSource = defineOp({
  op: 'gainControlWhileSource',
  fields: {
    objects: OBJECT_SET,
    requireSourceTapped: optional(boolean()),
    prohibitAttackAndBlock: optional(boolean()),
    whileSourceOnBattlefield: optional(boolean()),
    // A14: "and that creature's power remains less than or equal to this creature's power" (engine/a14-additive.mjs ends it).
    whilePowerAtMostSource: optional(literal(true)),
  },
  execute(ctx, step) {
    const source = liveSourceEntry(ctx)
    const controller = resolvePlayer(ctx, 'you')
    if (!source || !controller || step.requireSourceTapped && source.card.rotation !== 90) return undefined
    if (step.whileSourceOnBattlefield !== true && source.seat.id !== controller.id) return undefined
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      if (seat.id !== controller.id
        && deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true) {
        continue
      }
      // RV44, RV45S: control the player already has through another effect with an end goes on for as long as the source remains.
      if (seat.id === controller.id && !hasControlEffects(card)) continue
      noteLinkedControl(card, seat.id, controller.id, source.card.id, { requiresSourceTapped: step.requireSourceTapped,
        powerAtMostSource: step.whilePowerAtMostSource, anyController: step.whileSourceOnBattlefield,
        prohibitAttackAndBlock: step.prohibitAttackAndBlock })
      if (seat.id === controller.id) continue
      seat.battlefieldCards.splice(seat.battlefieldCards.indexOf(card), 1)
      seat.battlefieldCount = seat.battlefieldCards.length
      controller.battlefieldCards ??= []
      controller.battlefieldCards.push(card)
      controller.battlefieldCount = controller.battlefieldCards.length
      // SV3: a permanent that changes control is removed from combat (506.4).
      removePermanentFromCombat(ctx.turnState, card.id)
      // RV36 (302.6): a control change is recorded, so the creature can't attack or tap for its new controller this turn.
      ctx.events.push({ type: 'permanent-control-changed', cardId: card.id, previousSeatId: seat.id, seatId: controller.id })
    }
    return undefined
  },
  describe: () => 'gain control while the source remains',
})

// The controller controls the player during that player's next turn
// (Mindslaver).
export const controlPlayerNextTurn = defineOp({
  op: 'controlPlayerNextTurn',
  fields: { player: PLAYER_REF, controller: optional(PLAYER_REF), phase: optional(literal('combat')), extraTurnAfter: optional(literal(true)) },
  execute(ctx, step) {
    const target = resolvePlayer(ctx, step.player)
    const controller = resolvePlayer(ctx, step.controller ?? 'you')
    if (!target?.resumeToken || !controller?.resumeToken) {
      return step.error ?? 'The targeted player or Mindslaver controller is no longer in the game.'
    }
    const pending = getRuntimeArray(ctx.turnState, 'pendingPlayerControlEffects')
    if (pending.length >= 100) return step.error ?? 'Too many player-control effects are pending.'
    pending.push({
      controllerSeatId: controller.id,
      targetSeatId: target.id,
      afterTurnNumber: ctx.turnState.turnNumber,
      ...(step.phase ? { phase: step.phase } : {}),
      ...(step.extraTurnAfter === true ? { extraTurnAfter: true } : {}),
    })
    return undefined
  },
  describe: () => 'control a player during their next turn',
})

// Restrictions on players (EF1): they can't cast spells or play lands this
// turn, or the lands they control don't untap during their next untap step.
// MZ5: or they skip their next untap step, draw step or combat phase (each
// effect skips one; 614.10).
// NC1: `spells` limits "can't cast spells" to the spells an object filter
// matches ("can't cast noncreature spells"); `duration` makes a "can't cast"
// or "can't play lands" restriction last until the controller's next turn or
// until the end of their next turn instead of this turn.
const SKIP_RESTRICTIONS = new Set(['skipNextUntapStep', 'skipNextDrawStep', 'skipNextCombatPhase'])
// O15L: `forTheGame` ('can't gain life for the rest of the game', only with cantGainLife).
const RESTRICTION_DURATIONS = {
  untilYourNextTurn: 'untilControllerNextTurn',
  untilEndOfYourNextTurn: 'endOfControllerNextTurn',
  untilEndOfSeatTurn: 'endOfSeatTurn',
  untilSeatNextTurn: 'untilSeatNextTurn',
  untilPlaneswalk: 'untilPlaneswalk',
  forTheGame: 'game',
  // B23: "skips their next combat phase this turn": used up, or gone at the end of the turn.
  thisTurnOrUse: 'endOfTurnOrUse',
}
const COMBAT_RESTRICTIONS = new Set([
  'creaturesCantBeBlocked', 'creaturesCantAttackThisCombat', 'maxBlockersThisCombat',
  'blockTax', 'attackTax', 'creaturesMustAttackOtherThan', 'cantAttackSeat',
  'creaturesMustAttackSeat', 'creaturesCantAttackExcept', 'attackingDoesntTapWhileSourceUntapped',
  // A11: "Creatures can't attack this turn" (Festival).
  'creaturesCantAttackThisTurn',
  // A13: "they can't attack you this combat" (Champions of Minas Tirith; cleared at end of combat).
  'cantAttackSeatThisCombat',
])
export const restrictPlayers = defineOp({
  op: 'restrictPlayers',
  fields: { players: PLAYER_SET, restriction: literal('cantCastSpells', 'cantPlayLands', 'landsDontUntapNextUntapStep',
    'creaturesDontUntapNextUntapStep', 'allCreaturesDontUntapNextUntapStep', 'creaturesMustAttackThisTurn', 'permanentsEnterTapped',
    'cantGainLife', 'cantLoseLife', 'lifeTotalCantChange', 'maximumHandSizeReducedBy', 'cantLoseGame', 'cantWinGame', 'damageCantReduceLifeBelowOne', 'noMaximumHandSize',
    'hexproof', 'shroud', 'hexproofFrom', 'protectionFrom', 'cantSearchLibraries',
    // B14A: turn rules of the Yawgmoth's Will cards (player-effects.mjs).
    'playFromGraveyard', 'graveyardEntryExile', 'battlefieldGraveyardExileReturn', 'castInstantSorceryFromAnyGraveyardExile', 'castCreatureFromGraveyardFinalityVampire', ...SKIP_RESTRICTIONS,
    // B23: "skips all combat phases of their next turn" (engine/b23-control-turns.mjs).
    'skipCombatPhasesNextTurn', ...COMBAT_RESTRICTIONS,
    // A13: "you can't become the monarch this turn" (engine/a13-additive.mjs).
    'cantBecomeMonarch',
    // P6.1D: "until end of turn, any time you could activate a mana ability, you may pay 1 life to add {C}" (engine/p6-1d-banned.mjs).
    'payLifeForColorlessMana',
    // P6.2D: cast spells (not lands) from graveyard, prevent loyalty activations, other spells can't be countered this turn.
    'castSpellsFromGraveyard', 'cantActivateLoyaltyAbilities', 'otherSpellsCantBeCountered',
    // P6.3B: creatures you control may assign combat damage as though unblocked this turn (Predatory Focus).
    'assignDamageAsUnblockedThisTurn',
    // P6.3C: Fatespinner ("skips each instance of the chosen step or phase this turn").
    'skipAllDrawStepsThisTurn', 'skipAllMainPhasesThisTurn', 'skipAllCombatPhasesThisTurn'), spells: optional(OBJECT_FILTER),
  condition: optional(CONDITION),
  amount: optional(QUANTITY),
  targetPlayer: optional(PLAYER_REF),
  permanents: optional(boolean()),
  planeswalkers: optional(boolean()),
  exceptObject: optional(OBJECT_SET),
  qualities: optional(arrayOf(string({ maxLength: 64 }), { min: 1, max: 8 })),
  colorFrom: optional(BINDING_NAME),
  duration: optional(literal(...Object.keys(RESTRICTION_DURATIONS))) },
  execute(ctx, step) {
    if (step.spells !== undefined && !['cantCastSpells', 'cantPlayLands', 'permanentsEnterTapped'].includes(step.restriction)) {
      return step.error ?? 'Only a spell, land, or entry-tapped restriction takes a filter.'
    }
    if (step.duration === 'thisTurnOrUse' ? step.restriction !== 'skipNextCombatPhase'
      : step.duration === 'forTheGame' || step.duration === 'untilPlaneswalk' ? !['cantGainLife', 'damageCantReduceLifeBelowOne', 'maximumHandSizeReducedBy', 'cantLoseGame', 'cantWinGame', 'cantCastSpells', 'noMaximumHandSize', ...COMBAT_RESTRICTIONS].includes(step.restriction)
      : step.duration !== undefined && !['cantCastSpells', 'cantPlayLands', 'permanentsEnterTapped', 'hexproof', 'shroud', 'hexproofFrom', 'protectionFrom', 'noMaximumHandSize', 'lifeTotalCantChange', ...COMBAT_RESTRICTIONS,
        // A11: "Until your next turn, creatures your opponents control attack each combat if able" (The Akroan War).
        'creaturesMustAttackThisTurn'].includes(step.restriction)) {
      return step.error ?? 'That restriction has no duration.'
    }
    const skip = SKIP_RESTRICTIONS.has(step.restriction)
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const amount = step.amount !== undefined ? Math.max(0, Math.min(100, evaluateQuantity(ctx, step.amount))) : undefined
    const targetSeatId = step.targetPlayer !== undefined ? resolvePlayer(ctx, step.targetPlayer)?.id : undefined
    const exceptCardId = step.exceptObject !== undefined ? resolveObjects(ctx, step.exceptObject)[0]?.card?.id : undefined
    const sourceCardId = exceptCardId ?? (typeof ctx.stackObject.sourceCardId === 'string' ? ctx.stackObject.sourceCardId : undefined)
    const rawFilter = step.spells !== undefined ? withChosenName(ctx, step.spells) : undefined
    const filter = rawFilter?.manaValueIsBound !== undefined
      ? (() => {
        const { manaValueIsBound, ...restFilter } = rawFilter
        const mv = ctx.bindings?.[manaValueIsBound]?.value
        return Number.isSafeInteger(mv) ? { ...restFilter, manaValueIs: mv } : restFilter
      })()
      : rawFilter
    const boundColor = step.colorFrom !== undefined
      ? ([ctx.bindings?.[step.colorFrom]].flat()[0]?.value ?? undefined) : undefined
    const protection = step.restriction === 'protectionFrom'
      ? (Number.isSafeInteger(targetSeatId) ? { kind: 'player', seatId: targetSeatId }
        : typeof boundColor === 'string' && boundColor ? boundColor.toLocaleLowerCase('en')
          : Array.isArray(step.qualities) && step.qualities[0] ? step.qualities[0] : undefined)
      : undefined
    const qualities = step.restriction === 'hexproofFrom'
      ? [...(step.qualities ?? []), ...(typeof boundColor === 'string' && boundColor ? [boundColor.toLocaleLowerCase('en')] : [])]
      : undefined
    for (const seat of resolvePlayers(ctx, step.players)) {
      addPlayerEffect(ctx.turnState, { kind: step.restriction, seatId: seat.id,
        expires: step.duration ? RESTRICTION_DURATIONS[step.duration]
          : step.restriction === 'landsDontUntapNextUntapStep' || step.restriction === 'creaturesDontUntapNextUntapStep' || step.restriction === 'allCreaturesDontUntapNextUntapStep' || skip
            || step.restriction === 'skipCombatPhasesNextTurn' ? 'untilUsed' : 'endOfTurn',
        ...(step.duration || COMBAT_RESTRICTIONS.has(step.restriction) ? { controllerSeatId } : {}),
        ...(filter !== undefined ? { spells: filter } : {}),
        ...(step.condition !== undefined ? { condition: structuredClone(step.condition) } : {}),
        ...(amount !== undefined ? { amount } : {}),
        ...(Number.isSafeInteger(targetSeatId) ? { targetSeatId } : {}),
        ...(step.permanents === true ? { permanents: true } : {}),
        ...(step.planeswalkers === true ? { planeswalkers: true } : {}),
        ...(protection !== undefined ? { protection } : {}),
        ...(qualities?.length ? { qualities } : {}),
        ...(sourceCardId !== undefined ? { sourceCardId } : {}) },
      { unique: !skip && !COMBAT_RESTRICTIONS.has(step.restriction) && step.restriction !== 'maximumHandSizeReducedBy' && filter === undefined && protection === undefined && !qualities?.length })
    }
    return undefined
  },
  describe: (step) => [step.restriction, step.spells ? 'filtered' : '', step.duration ?? ''].filter(Boolean).join(' '),
})

// V5U: a stored cost filter is read later, without this effect's bindings: a card name a step bound ("spells with the chosen name")
// is written into the filter as the effect begins (`nameFrom` becomes `names`: the name and its front face).
function withChosenName(ctx, spells) {
  const copy = structuredClone(spells)
  if (copy.nameFrom === undefined) return copy
  const value = [ctx.bindings?.[copy.nameFrom]].flat()[0]?.value
  delete copy.nameFrom
  copy.names = typeof value === 'string' && value ? [...new Set([value, value.split(' // ')[0]])] : ['']
  return copy
}
// DC1: "<spells> <players> cast this turn cost {N} less / more", "the next
// <spell> you cast this turn costs {N} less" (`next`), "until your next turn,
// spells your opponents cast cost {1} more" (`duration`). The amount is fixed
// as the effect begins ("where X is ... as this ability resolves").
export const changeSpellCosts = defineOp({
  op: 'changeSpellCosts',
  fields: { players: PLAYER_SET, change: literal('reduce', 'increase'), amount: QUANTITY, spells: optional(OBJECT_FILTER),
    next: optional(boolean()), duration: optional(literal('untilYourNextTurn', 'forTheGame')) },
  execute(ctx, step) {
    const amount = evaluateQuantity(ctx, step.amount)
    if (!Number.isSafeInteger(amount) || amount < 0) return step.error ?? 'The cost change amount is invalid.'
    if (amount === 0) return undefined
    for (const seat of resolvePlayers(ctx, step.players)) {
      addPlayerEffect(ctx.turnState, { kind: step.change === 'reduce' ? 'spellCostReduction' : 'spellCostIncrease',
        seatId: seat.id, amount: Math.min(amount, 100),
        expires: step.duration === 'forTheGame' ? 'game' : step.duration ? 'untilControllerNextTurn' : 'endOfTurn',
        ...(step.duration === 'untilYourNextTurn' ? { controllerSeatId: ctx.stackObject.controllerSeatId } : {}),
        ...(step.spells !== undefined ? { spells: withChosenName(ctx, step.spells) } : {}),
        ...(step.next ? { next: true } : {}),
        ...(typeof ctx.stackObject.sourceCardId === 'string' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}) })
    }
    return undefined
  },
  describe: (step) => `spells cost ${step.change === 'reduce' ? 'less' : 'more'}`,
})

// AF1: "you may cast <spells> this turn as though they had flash" and "the
// next <spell> you cast this turn can be cast as though it had flash" (`next`).
export const castWithFlash = defineOp({
  op: 'castWithFlash',
  fields: { players: PLAYER_SET, spells: optional(OBJECT_FILTER), next: optional(boolean()), duration: optional(literal('untilEndOfTurn', 'untilYourNextTurn')) },
  execute(ctx, step) {
    const expires = step.duration === 'untilYourNextTurn' ? 'untilControllerNextTurn' : 'endOfTurn'
    for (const seat of resolvePlayers(ctx, step.players)) {
      addPlayerEffect(ctx.turnState, { kind: 'castWithFlash', seatId: seat.id, expires,
        ...(expires === 'untilControllerNextTurn' ? { controllerSeatId: ctx.stackObject.controllerSeatId } : {}),
        ...(step.spells !== undefined ? { spells: structuredClone(step.spells) } : {}),
        ...(step.next ? { next: true } : {}),
        ...(typeof ctx.stackObject.sourceCardId === 'string' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}) })
    }
    return undefined
  },
  describe: () => 'cast spells as though they had flash',
})

// SK1: "<spells> you cast [from your hand] this turn have <keyword>" (Storm,
// Cascade, Convoke), read as each spell is cast; `next`: "the next <spell> you
// cast this turn has <keyword>" (used up by that spell).
export const grantSpellKeywords = defineOp({
  op: 'grantSpellKeywords',
  fields: { players: PLAYER_SET, spells: OBJECT_FILTER, keywords: arrayOf(literal('Storm', 'Cascade', 'Convoke', 'Undaunted'), { min: 1, max: 4 }),
    fromHand: optional(boolean()), next: optional(boolean()), duration: optional(literal('endOfTurn', 'game')) },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      addPlayerEffect(ctx.turnState, { kind: 'spellKeywords', seatId: seat.id, expires: step.duration ?? 'endOfTurn',
        spells: structuredClone(step.spells), keywords: [...step.keywords], ...(step.fromHand ? { fromHand: true } : {}),
        ...(step.next ? { next: true } : {}),
        ...(typeof ctx.stackObject.sourceCardId === 'string' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}) })
    }
    return undefined
  },
  describe: (step) => `spells have ${step.keywords.join(', ')} ${step.duration === 'game' ? 'for the rest of the game' : 'this turn'}`,
})

// EM1: "You have no maximum hand size for the rest of the game".
export const playerRuleForGame = defineOp({
  op: 'playerRuleForGame',
  fields: { players: PLAYER_SET, rule: literal('noMaximumHandSize') },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      addPlayerEffect(ctx.turnState, { kind: step.rule, seatId: seat.id, expires: 'game' }, { unique: true })
    }
    return undefined
  },
  describe: () => 'no maximum hand size for the rest of the game',
})

// P6.2B: grant a loyalty activation rule (instant-speed or twice-per-turn, EOT or for the game).
export const grantLoyaltyRule = defineOp({
  op: 'grantLoyaltyRule',
  fields: {
    players: PLAYER_SET,
    rule: literal('instantSpeed', 'twicePerTurn'),
    subtype: optional(string({ maxLength: 40 })),
    duration: optional(literal('untilEndOfTurn', 'forTheGame')),
  },
  execute(ctx, step) {
    const expires = step.duration === 'forTheGame' ? 'game' : 'endOfTurn'
    const kind = step.rule === 'instantSpeed' ? 'instantLoyaltyActivation' : 'loyaltyActivationsPerTurn'
    for (const seat of resolvePlayers(ctx, step.players)) {
      addPlayerEffect(ctx.turnState, {
        kind,
        seatId: seat.id,
        expires,
        ...(step.rule === 'twicePerTurn' ? { amount: 2 } : {}),
        ...(typeof step.subtype === 'string' && step.subtype.length > 0 ? { subtype: step.subtype } : {}),
        ...(typeof ctx.stackObject?.sourceCardId === 'string' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}),
      })
    }
    return undefined
  },
  describe: (step) => step.rule === 'instantSpeed'
    ? 'activate loyalty abilities at instant speed'
    : 'activate loyalty abilities twice each turn',
})

// P6.2B: grant a for-the-game emblem play permission for cards exiled with the source (Tibalt, Cosmic Impostor).
export const grantEmblemExilePlay = defineOp({
  op: 'grantEmblemExilePlay',
  fields: {
    players: PLAYER_SET,
    card: optional(string({ maxLength: 100 })),
    linkedToSource: optional(literal(true)),
    allowLandPlay: optional(literal(true)),
    anyColorMana: optional(literal(true)),
  },
  execute(ctx, step) {
    const sourceCardId = step.card ?? ctx.stackObject?.sourceCardId ?? ctx.stackObject?.cardSnapshot?.id ?? ''
    const live = sourceCardId ? findBattlefieldCard(ctx.seats, sourceCardId)?.card : null
    const sourceExits = Number.isSafeInteger(live?.battlefieldExits)
      ? live.battlefieldExits
      : Number.isSafeInteger(ctx.stackObject?.cardSnapshot?.battlefieldExits)
        ? ctx.stackObject.cardSnapshot.battlefieldExits
        : 0
    for (const seat of resolvePlayers(ctx, step.players)) {
      addPlayerEffect(ctx.turnState, {
        kind: 'exilePlayPermission',
        seatId: seat.id,
        controllerSeatId: seat.id,
        expires: 'game',
        sourceCardId,
        sourceExits,
        linkedToSource: step.linkedToSource === true,
        allowLandPlay: step.allowLandPlay === true,
        anyColorMana: step.anyColorMana === true,
      })
    }
    return undefined
  },
  describe: () => 'get an emblem allowing play of cards exiled with source',
})

// DP1: "Damage can't be prevented this turn" (615.12): prevention effects
// still apply but prevent nothing, and prevention shields aren't used up.
// `playersCantGainLife`: "players can't gain life this turn" as well.
export const damageCantBePreventedThisTurn = defineOp({
  op: 'damageCantBePreventedThisTurn',
  fields: { playersCantGainLife: optional(boolean()) },
  execute(ctx, step) {
    addPlayerEffect(ctx.turnState, { kind: 'damageCantBePrevented', seatId: ctx.stackObject.controllerSeatId,
      expires: 'endOfTurn' }, { unique: true })
    if (step.playersCantGainLife) {
      for (const seat of ctx.seats.filter((item) => !item.isEliminated)) {
        addPlayerEffect(ctx.turnState, { kind: 'cantGainLife', seatId: seat.id, expires: 'endOfTurn' }, { unique: true })
      }
    }
    return undefined
  },
  describe: (step) => step.playersCantGainLife ? "players can't gain life and damage can't be prevented this turn"
    : "damage can't be prevented this turn",
})

// Changes to the turn structure for the controller: one more land play this
// turn, one more combat phase, skipping their next turn, or ending the turn.
export const turnStructure = defineOp({
  op: 'turnStructure',
  // B23: 'additionalUpkeepSteps' / 'additionalEndSteps' (`amount`, default 1) after this step, or (`after: 'thisPhase'`) after this phase.
  fields: { change: literal('extraLandPlay', 'extraCombat', 'extraCombatAndMain', 'extraCombatAndMainAfterSecondMain', 'skipNextTurn', 'endTurn', 'additionalUpkeepSteps', 'additionalEndSteps',
    'additionalBeginningPhase'),
    player: optional(PLAYER_REF), amount: optional(QUANTITY), after: optional(literal('thisStep', 'thisPhase')),
    bind: optional(BINDING_NAME),
    onlyObjects: optional(OBJECT_SET),
    mustAttackObjects: optional(OBJECT_SET),
    cantAttackYou: optional(literal(true)) },
  execute(ctx, step) {
    const { turnState, stackObject } = ctx
    if (step.change === 'extraLandPlay') {
      const plays = turnState.additionalLandPlaysThisTurn ?? 0
      const add = step.amount === undefined ? 1 : evaluateQuantity(ctx, step.amount)
      if (!Number.isSafeInteger(plays) || plays < 0 || !Number.isSafeInteger(add) || add < 0 || plays + add > 100) {
        return step.error ?? 'The additional land-play allowance is invalid.'
      }
      turnState.additionalLandPlaysThisTurn = plays + add
    } else if (step.change === 'extraCombat' || step.change === 'extraCombatAndMain' || step.change === 'extraCombatAndMainAfterSecondMain') {
      const pending = turnState.additionalCombatPhasesPending ?? 0
      if (!Number.isSafeInteger(pending) || pending >= 20) {
        return step.error ?? 'The game already has the maximum number of additional combat phases queued.'
      }
      if (step.change === 'extraCombatAndMainAfterSecondMain') {
        const afterSecondMainOk = ['untap', 'upkeep', 'draw', 'precombatMain', 'beginningOfCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat', 'postcombatMain'].includes(turnState.step)
        if (!afterSecondMainOk) {
          if (step.bind) ctx.bindings[step.bind] = { value: '__none__' }
          return undefined
        }
      }
      turnState.additionalCombatPhasesPending = pending + 1
      if (step.change === 'extraCombatAndMain' || step.change === 'extraCombatAndMainAfterSecondMain') {
        turnState.additionalMainPhasesPending = Math.min(20, (turnState.additionalMainPhasesPending ?? 0) + 1)
      }
      const onlyCardIds = step.onlyObjects ? resolveObjects(ctx, step.onlyObjects).map(({ card }) => card.id) : undefined
      const mustAttackCardIds = step.mustAttackObjects ? resolveObjects(ctx, step.mustAttackObjects).map(({ card }) => card.id) : undefined
      const id = queueExtraCombatSpec(turnState, {
        afterSecondMain: step.change === 'extraCombatAndMainAfterSecondMain',
        ...(onlyCardIds ? { onlyCardIds } : {}),
        ...(mustAttackCardIds ? { mustAttackCardIds } : {}),
        ...(step.cantAttackYou === true ? { cantAttackSeatIds: [stackObject.controllerSeatId] } : {}),
      })
      if (step.bind && id) ctx.bindings[step.bind] = { value: id }
    } else if (step.change === 'additionalUpkeepSteps' || step.change === 'additionalEndSteps' || step.change === 'additionalBeginningPhase') {
      const count = step.amount === undefined ? 1 : evaluateQuantity(ctx, step.amount)
      // An additional phase always follows this phase.
      queueAdditionalSteps(turnState, step.after === 'thisPhase' || step.change === 'additionalBeginningPhase' ? lastStepOfPhase(turnState.step) : turnState.step,
        step.change === 'additionalUpkeepSteps' ? 'upkeep' : step.change === 'additionalEndSteps' ? 'endStep' : ['untap', 'upkeep', 'draw'], count)
    } else if (step.change === 'endTurn') {
      turnState.endTurnRequested = true
    } else {
      const targetSeatId = step.player === undefined ? stackObject.controllerSeatId : resolvePlayer(ctx, step.player)?.id
      if (!Number.isSafeInteger(targetSeatId)) return undefined
      const queue = getRuntimeArray(turnState, 'skippedTurnSeatIds')
      if (queue.length < 20) queue.push(targetSeatId)
    }
    return undefined
  },
  describe: (step) => step.change,
})

// The controller wins the game, or a player loses it (the loss is applied
// with state-based actions).
export const endGame = defineOp({
  op: 'endGame',
  fields: {
    result: literal('win', 'lose', 'draw'),
    player: optional(PLAYER_REF),
  },
  execute(ctx, step) {
    const { turnState, stackObject } = ctx
    // A11F: "The game is a draw" (104.4a): the game ends with no winner.
    if (step.result === 'draw') {
      turnState.gameOver = true
      turnState.winnerSeatId = null
      turnState.gameDrawn = true
      for (const seat of ctx.seats) delete seat.pendingLossReason
      Object.assign(turnState, { activeSeatId: null, step: null, prioritySeatId: null, passedPrioritySeatIds: [], stack: [] })
      ctx.events.push({ type: 'game-drawn' })
      return undefined
    }
    if (step.result === 'lose') {
      const seat = step.player ? resolvePlayer(ctx, step.player) : null
      if (seat) seat.pendingLossReason = 'effect'
      return undefined
    }
    // RL2: "Your opponents can't win the game": the effect does nothing.
    if (getPlayerStatics(ctx.seats, turnState, stackObject.controllerSeatId).cantWinGame) return undefined
    turnState.gameOver = true
    turnState.winnerSeatId = stackObject.controllerSeatId
    for (const seat of ctx.seats) delete seat.pendingLossReason
    turnState.activeSeatId = null
    turnState.step = null
    turnState.prioritySeatId = null
    turnState.passedPrioritySeatIds = []
    turnState.stack = []
    ctx.events.push({ type: 'game-won', seatId: stackObject.controllerSeatId })
    return undefined
  },
  describe: (step) => `${step.result} the game`,
})

// Two players exchange life totals (rule 701.12). A player who loses life by
// the exchange counts as having lost life this turn. Moved from the legacy
// executor.
export const exchangeLife = defineOp({
  op: 'exchangeLife',
  // Two players: `first` and `second`, or `players` (a set that must hold
  // exactly two players, such as "two target players").
  fields: { first: optional(PLAYER_REF), second: optional(PLAYER_REF), players: optional(PLAYER_SET) },
  execute(ctx, step) {
    const pair = step.players ? resolvePlayers(ctx, step.players) : []
    if (step.players && pair.length !== 2) return undefined
    const first = step.players ? pair[0] : resolvePlayer(ctx, step.first)
    const second = step.players ? pair[1] : resolvePlayer(ctx, step.second)
    if (!first || !second || first.id === second.id) return undefined
    // RV46R (701.12c): each player gains or loses the difference, both fixed before either is applied. If the one can't gain or the other
    // can't lose life (B15: or a life total can't change), nothing happens (119.7, 119.8, 701.12a); with equal totals nothing changes.
    const firstDelta = second.lifeTotal - first.lifeTotal
    if (firstDelta === 0) return undefined
    const [gaining, losing] = firstDelta > 0 ? [first, second] : [second, first]
    if (getPlayerStatics(ctx.seats, ctx.turnState, gaining.id).cantGainLife
      || getPlayerStatics(ctx.seats, ctx.turnState, losing.id).cantLoseLife) return undefined
    return {
      branch: [
        { op: firstDelta > 0 ? 'gainLife' : 'loseLife', players: { seat: first.id }, amount: Math.abs(firstDelta), failSilently: true },
        { op: firstDelta > 0 ? 'loseLife' : 'gainLife', players: { seat: second.id }, amount: Math.abs(firstDelta), failSilently: true },
      ],
    }
  },
  describe: () => 'exchange life totals',
})

// Each player gets `amount` poison counters (at most 999 in total).
export const addPoison = defineOp({
  op: 'addPoison',
  fields: { players: PLAYER_SET, amount: QUANTITY },
  execute(ctx, step) {
    const raw = Math.max(0, Math.min(999, evaluateQuantity(ctx, step.amount)))
    for (const seat of resolvePlayers(ctx, step.players)) {
      const amount = replacedPlayerCounterAmount(ctx.seats, ctx.turnState, seat, 'poison', raw, { putterSeatId: ctx.stackObject?.controllerSeatId })
      seat.poisonCounters = Math.min(999, (Number.isSafeInteger(seat.poisonCounters) ? seat.poisonCounters : 0) + amount)
      if (amount > 0) ctx.events.push({ type: 'poison-changed', seatId: seat.id, delta: amount })
    }
    return undefined
  },
  describe: () => 'poison',
})

// The source and a target permanent exchange controllers.
export const exchangeControl = defineOp({
  op: 'exchangeControl',
  // MY2: `with`: the objects are exchanged with that object ("exchange
  // control of two target creatures"), not with the source; with either gone,
  // nothing is exchanged (701.12b).
  fields: { objects: OBJECT_SET, with: optional(OBJECT_SET) },
  execute(ctx, step) {
    // B23 (400.7): the source is the object that made the ability, not a new one after it left and returned.
    const source = step.with ? resolveObjects(ctx, step.with)[0] : liveSourceEntry(ctx)
    const [target] = resolveObjects(ctx, step.objects)
    if (!source || !target || source.card.id === target.card.id) return undefined
    const sourceSeat = source.seat
    const targetSeat = target.seat
    // 701.12a: both controlled by the same player: nothing is exchanged.
    if (sourceSeat.id === targetSeat.id) return undefined
    // P6.3C: Guardian Beast — if either permanent can't change control, the exchange can't happen (CR 701.12a).
    if (deriveCardCharacteristics(source.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true
      || deriveCardCharacteristics(target.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true) {
      return undefined
    }
    noteLastingControl(source.card, sourceSeat.id, targetSeat.id)
    noteLastingControl(target.card, targetSeat.id, sourceSeat.id)
    sourceSeat.battlefieldCards.splice(sourceSeat.battlefieldCards.indexOf(source.card), 1)
    targetSeat.battlefieldCards.splice(targetSeat.battlefieldCards.indexOf(target.card), 1)
    sourceSeat.battlefieldCards.push(target.card)
    targetSeat.battlefieldCards.push(source.card)
    sourceSeat.battlefieldCount = sourceSeat.battlefieldCards.length
    targetSeat.battlefieldCount = targetSeat.battlefieldCards.length
    // SV3: permanents that change control are removed from combat (506.4).
    removePermanentFromCombat(ctx.turnState, source.card.id)
    removePermanentFromCombat(ctx.turnState, target.card.id)
    // LR4: reported like any control change, so each new controller hasn't
    // controlled it since their turn began (302.6).
    ctx.events.push({ type: 'permanent-control-changed', cardId: target.card.id, previousSeatId: targetSeat.id, seatId: sourceSeat.id },
      { type: 'permanent-control-changed', cardId: source.card.id, previousSeatId: sourceSeat.id, seatId: targetSeat.id })
    return undefined
  },
  describe: () => 'exchange control',
})

// Each player's life total becomes half their starting life total, rounded
// up (`to`), or (TA3) `amount`, evaluated for each player (`subject`): the
// player gains or loses the difference (119.5), so life-gain replacements,
// "can't gain life" and life-loss bookkeeping apply.
export const setLife = defineOp({
  op: 'setLife',
  fields: { players: PLAYER_SET, to: optional(literal('halfStarting')), amount: optional(QUANTITY) },
  execute(ctx, step) {
    if ((step.to === undefined) === (step.amount === undefined)) return 'The life total to set is missing.'
    const steps = []
    for (const seat of resolvePlayers(ctx, step.players)) {
      const amount = step.to === 'halfStarting' ? Math.ceil((seat.startingLifeTotal ?? 40) / 2) : evaluateQuantity({ ...ctx, subject: seat }, step.amount)
      if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(seat.lifeTotal)) continue
      const delta = amount - seat.lifeTotal
      if (delta !== 0) {
        steps.push({ op: delta > 0 ? 'gainLife' : 'loseLife', players: { seat: seat.id }, amount: Math.abs(delta), failSilently: true })
      }
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
  describe: () => 'set life',
})

// Day and night: make it day if it is neither, or switch between them.
export const dayNight = defineOp({
  op: 'dayNight',
  // L9: 'becomeNight' ("it becomes night", 726.2a: day or night is set to night).
  fields: { change: literal('setDayIfUnset', 'toggle', 'becomeNight') },
  execute(ctx, step) {
    const { seats, turnState } = ctx
    if (step.change === 'setDayIfUnset') {
      if (turnState.dayNight !== 'day' && turnState.dayNight !== 'night') {
        turnState.dayNight = 'day'
        ctx.events.push(...applyDayNightToPermanents(seats, 'day', undefined, turnState))
      }
      return undefined
    }
    const previousDayNight = turnState.dayNight
    const next = step.change === 'becomeNight' ? 'night' : previousDayNight === 'night' ? 'day' : 'night'
    turnState.dayNight = next
    const transformed = applyDayNightToPermanents(seats, next, undefined, turnState)
    if (previousDayNight !== next) ctx.events.push({ type: 'day-night-changed', previousDayNight, dayNight: next })
    ctx.events.push(...transformed)
    return undefined
  },
  describe: (step) => step.change,
})

// Each player gains control of every creature they own.
export const restoreOwnerControl = defineOp({
  op: 'restoreOwnerControl',
  // TA5: or 'nontokenPermanent' ("all nontoken permanents they own"); F3: 'permanent' ("all permanents they own").
  fields: { cardTypes: literal('creature', 'nontokenPermanent', 'permanent') },
  execute(ctx, step) {
    const { seats, turnState } = ctx
    const controlled = seats.flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => ({ seat, card })))
    for (const entry of controlled) {
      if (step.cardTypes === 'nontokenPermanent' ? entry.card.isToken === true
        : step.cardTypes === 'creature' && !isCreature(entry.card, deriveCardCharacteristics(entry.card, turnState.continuousEffects ?? [], seats, turnState))) continue
      const ownerSeatId = Number.isSafeInteger(entry.card.ownerSeatId) ? entry.card.ownerSeatId : entry.seat.id
      const owner = seats.find((seat) => seat.id === ownerSeatId && !seat.isEliminated)
      if (!owner) continue
      noteLastingControl(entry.card, entry.seat.id, owner.id)
      if (owner.id === entry.seat.id) continue
      entry.seat.battlefieldCards.splice(entry.seat.battlefieldCards.indexOf(entry.card), 1)
      entry.seat.battlefieldCount = entry.seat.battlefieldCards.length
      owner.battlefieldCards ??= []
      owner.battlefieldCards.push(entry.card)
      owner.battlefieldCount = owner.battlefieldCards.length
      // RV44: like every control change: out of combat (506.4) and reported (302.6).
      removePermanentFromCombat(turnState, entry.card.id)
      ctx.events.push({ type: 'permanent-control-changed', cardId: entry.card.id, previousSeatId: entry.seat.id, seatId: owner.id })
    }
    return undefined
  },
  describe: () => 'restore control to owners',
})


// --- Merged from energy.mjs ---
// Giving players energy counters.

const ENERGY_LIMIT = 999

// Replacement effects on getting energy: Izzet Generatorium adds one per
// copy, then Aether Refinery doubles per copy. Moved unchanged from the
// legacy `addEnergyCounters` executor.
// TODO(phase 3): replace with native replacement definitions on those cards.
export function energyGainAfterReplacement(seat, amount, seats = null, turnState = null) {
  if (!Number.isSafeInteger(amount) || amount <= 0) return amount
  const generatoriumCount = (seat.battlefieldCards ?? [])
    .filter((card) => cardHasRule(card, 'addsOneAdditionalEnergy', seats, turnState) === true).length
  const refineryCount = (seat.battlefieldCards ?? [])
    .filter((card) => cardHasRule(card, 'doublesEnergyGain', seats, turnState) === true).length
  amount = Math.min(ENERGY_LIMIT, amount + generatoriumCount)
  if (refineryCount === 0) return amount
  const multiplier = 2 ** Math.min(refineryCount, 10)
  return amount * multiplier
}

// Each player gets `amount` energy counters (evaluated per player; `subject`
// is that player), after replacements. A total above 999 fails.
export const addEnergy = defineOp({
  op: 'addEnergy',
  fields: {
    players: PLAYER_SET,
    amount: QUANTITY,
    event: optional(literal('counter-added', 'energy-counters-added')),
  },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      const current = Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0
      const base = energyGainAfterReplacement(seat, evaluateQuantity({ ...ctx, subject: seat }, step.amount))
      const amount = replacedPlayerCounterAmount(ctx.seats, ctx.turnState, seat, 'energy', base, { putterSeatId: ctx.stackObject?.controllerSeatId })
      if (!Number.isSafeInteger(amount) || amount < 0 || current + amount > ENERGY_LIMIT) {
        return step.error ?? 'The energy counter total is invalid.'
      }
      seat.energyCounters = current + amount
      if (amount > 0) {
        ctx.events.push(step.event === 'energy-counters-added'
          ? { type: 'energy-counters-added', seatId: seat.id, amount }
          : { type: 'counter-added', seatId: seat.id, counterType: 'energy', amount })
      }
    }
    return undefined
  },
  describe: () => 'get energy',
})


// --- Merged from experience.mjs ---
// Giving players experience counters ("you get an experience counter").

const EXPERIENCE_LIMIT = 999999

// Each player gets `amount` experience counters (evaluated per player; `subject` is that player).
export const addExperience = defineOp({
  op: 'addExperience',
  fields: { players: PLAYER_SET, amount: QUANTITY },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      const current = Number.isSafeInteger(seat.experienceCounters) ? seat.experienceCounters : 0
      const base = evaluateQuantity({ ...ctx, subject: seat }, step.amount)
      const amount = replacedPlayerCounterAmount(ctx.seats, ctx.turnState, seat, 'experience', base, { putterSeatId: ctx.stackObject?.controllerSeatId })
      if (!Number.isSafeInteger(amount) || amount < 0) return step.error ?? 'The experience counter amount is invalid.'
      seat.experienceCounters = Math.min(EXPERIENCE_LIMIT, current + amount)
      if (amount > 0) ctx.events.push({ type: 'counter-added', seatId: seat.id, counterType: 'experience', amount })
    }
    return undefined
  },
  describe: () => 'get experience counters',
})


// --- Merged from rad.mjs ---
// Players get rad counters (rule 727).

// Each player gets `amount` rad counters (a quantity, evaluated per player; at most 100000 in total).
export const addRadCounters = defineOp({
  op: 'addRadCounters',
  fields: { players: PLAYER_SET, amount: QUANTITY },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      const base = evaluateQuantity({ ...ctx, subject: seat }, step.amount)
      const amount = replacedPlayerCounterAmount(ctx.seats, ctx.turnState, seat, 'rad', base, { putterSeatId: ctx.stackObject?.controllerSeatId })
      if (!Number.isSafeInteger(amount) || amount <= 0) continue
      seat.radCounters = Math.min(100000, (Number.isSafeInteger(seat.radCounters) ? seat.radCounters : 0) + amount)
      ctx.events.push({ type: 'counter-added', seatId: seat.id, counterType: 'rad', amount })
    }
    return undefined
  },
  describe: () => 'rad counters',
})


// --- Merged from ring.mjs ---
// RG1: the Ring tempts a player (701.54; the state and The Ring emblem are in
// server/ring-tempts.mjs). The player chooses a creature they control as their
// Ring-bearer, they get the emblem if they have none, and it gains its next
// ability. With no creature, the Ring still tempts them. Reports `ring-tempted`.
// `bearer`: the creature an earlier `chooseObjects` bound (imported cards);
// without it, or if it names no creature of theirs, this step asks (engine/ring-bearer-choice.mjs).
export const ringTempts = defineOp({
  op: 'ringTempts',
  decides: true,
  fields: { player: PLAYER_REF, bearer: optional(OBJECT_SET) },
  execute(ctx, step, resume = {}) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat) return undefined
    const bound = step.bearer === undefined || resume.answer ? undefined : resolveObjects(ctx, step.bearer)
      .find((entry) => entry.seat.id === seat.id && isCreature(entry.card,
        deriveCardCharacteristics(entry.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
    if (bound) {
      temptPlayerWithRing(ctx.turnState, seat.id, bound.card.id, ctx.events)
      return undefined
    }
    const options = ringBearerOptions(ctx, seat)
    const chosen = resume.answer ? options.find((option) => option.id === resume.answer.cardIds?.[0]) : undefined
    if (options.length > 1 && !chosen) {
      return { decision: { type: 'chooseObjects', chooserSeatId: seat.id, prompt: 'Choose your Ring-bearer.', min: 1, max: 1, options },
        state: { asked: true } }
    }
    temptPlayerWithRing(ctx.turnState, seat.id, (chosen ?? options[0])?.id ?? null, ctx.events)
    return undefined
  },
  describe: () => 'the Ring tempts you',
})


// --- Merged from votes.mjs ---
// Counting votes for objects ("each player votes for a nonland permanent ... each with the most votes or tied for most votes").

// `votes`: the bound list [{ cardId, seatId }] of the votes cast, one entry per vote (each voter's chooseObjects step appends with `append`);
// `bind` gets each object with the most votes, or tied for the most, once ([{ cardId, seatId }], in the order first voted for).
export const tallyVotes = defineOp({
  op: 'tallyVotes',
  fields: { votes: BINDING_NAME, bind: BINDING_NAME },
  execute(ctx, step) {
    const cast = Array.isArray(ctx.bindings[step.votes]) ? ctx.bindings[step.votes] : []
    const counts = new Map()
    for (const vote of cast) counts.set(vote.cardId, { entry: counts.get(vote.cardId)?.entry ?? vote, count: (counts.get(vote.cardId)?.count ?? 0) + 1 })
    const most = Math.max(0, ...[...counts.values()].map(({ count }) => count))
    ctx.bindings[step.bind] = most === 0 ? [] : [...counts.values()].filter(({ count }) => count === most).map(({ entry }) => ({ cardId: entry.cardId, seatId: entry.seatId }))
    return undefined
  },
  describe: () => 'count the votes for objects',
})

// RV46R (701.38): a vote cast with a choice step (chooseObjects, choosePlayer) rather than the `vote` step: what `player` added to the
// list `from` since the last vote is recorded in `into` as the `vote` step records its votes ({ votes: [{ seatId, choice }] }, the choice
// being the card's id or the player's), so that the mark `votesFinished` can say who voted for what. A player who chose nothing didn't vote.
export const recordVote = defineOp({
  op: 'recordVote',
  fields: { from: BINDING_NAME, player: PLAYER_REF, into: BINDING_NAME },
  execute(ctx, step) {
    const voter = resolvePlayer(ctx, step.player)
    const votes = ctx.bindings[step.into]?.votes ?? []
    const cast = [ctx.bindings[step.from]].flat().filter(Boolean).slice(votes.length)
    ctx.bindings[step.into] = { votes: [...votes, ...(voter ? cast : []).map((entry) => ({ seatId: voter.id, choice: String(entry.cardId ?? entry.seatId) }))] }
    return undefined
  },
  describe: () => 'record the vote',
})

// #408: Everythingamajig / Mirror Mirror — exchange life totals, permanents, hands, libraries, and graveyards between two players.
export const exchangeAllZonesAndLife = defineOp({
  op: 'exchangeAllZonesAndLife',
  fields: { first: PLAYER_REF, second: PLAYER_REF },
  execute(ctx, step) {
    const a = resolvePlayer(ctx, step.first)
    const b = resolvePlayer(ctx, step.second)
    if (!a || !b || a.id === b.id) return undefined
    const tmpLife = a.lifeTotal
    a.lifeTotal = b.lifeTotal
    b.lifeTotal = tmpLife
    for (const [arrKey, countKey] of [
      ['battlefieldCards', 'battlefieldCount'],
      ['handCards', 'handCount'],
      ['mainDeck', 'deckCount'],
      ['graveyardCards', 'graveyardCount'],
    ]) {
      const tmp = a[arrKey] ?? []
      a[arrKey] = b[arrKey] ?? []
      b[arrKey] = tmp
      if (countKey) {
        a[countKey] = a[arrKey].length
        b[countKey] = b[arrKey].length
      }
    }
    if ('mainDeckCount' in a || 'mainDeckCount' in b) {
      a.mainDeckCount = a.mainDeck.length
      b.mainDeckCount = b.mainDeck.length
    }
    for (const c of a.battlefieldCards ?? []) c.controllerSeatId = a.id
    for (const c of b.battlefieldCards ?? []) c.controllerSeatId = b.id
    return undefined
  },
  describe: () => 'exchange life totals, permanents, hands, libraries, and graveyards',
})
