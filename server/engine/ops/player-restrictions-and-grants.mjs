// Player restrictions, spell-cost modifiers, flash/keyword grants, loyalty rules, and emblem permissions.

import { findBattlefieldCard } from '../../rules-characteristics.mjs'
import { addPlayerEffect } from '../../rules-state/player-effects.mjs'
import { OBJECT_FILTER } from '../filters.mjs'
import { CONDITION, QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, PLAYER_SET, resolveObjects, resolvePlayer, resolvePlayers } from '../refs.mjs'
import { arrayOf, boolean, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'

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
