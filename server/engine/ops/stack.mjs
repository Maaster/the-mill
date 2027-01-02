import { recordPlayerBend } from '../domains/mana-rules.mjs'
import { restoreSpellFaceCard, setSpellCardColors } from '../../faces/spell-faces.mjs'
import { addPlayerEffect, findPlayerEffects } from '../../rules-state/player-effects.mjs'
import { getCardSpell, getPlayerStatics, cardHasRule } from '../../card-rules.mjs'
import { findBattlefieldCard, hasLostAllAbilities } from '../../rules-characteristics.mjs'
import { createReflexiveTrigger } from '../delayed.mjs'
import { hasGuileCounterReplacement } from '../domains/cost-and-static-modifiers.mjs'
import { noteSpellCountered } from '../turn-history.mjs'
import { applyEntryCounterList, applyStaticEntryCounters } from '../entry-counters.mjs'
import { matchesObject } from '../filters.mjs'
import { randomUUID } from 'node:crypto'
import { adjustPermanentCounterForRules, getRuntimeArray, recordLastKnownSpell } from '../../rules-state.mjs'
import { moveResolvedSpellToGraveyard, moveResolvingSpellCard } from '../../rules-casting/rules-spell-zones.mjs'
import { moveCardToExile } from '../../table/card-movement.mjs'
import { putTimeCountersOnExiledCard, linkExiledCard } from '../exile-and-escape-helpers.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer, OBJECT_SET, resolveObjects } from '../refs.mjs'
import { arrayOf, boolean, integer, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { QUANTITY, evaluateCondition, evaluateQuantity } from '../quantities.mjs'
import { collectCombatStaticRules } from '../domains/combat-runtime.mjs'
import { isSpellUncounterableByColorSpellThisTurn } from '../domains/turn-event-tracking.mjs'
import { addLandManaUntilEndOfTurn, LAND_MANA_COLORS, markLandManaReplacement } from '../mana-and-layer-rules.mjs'

// Acting on objects on the stack.

// Counter a spell or ability (rule 701.6). A spell that can't be countered,
// or an object that is no longer on the stack, is unaffected. A countered
// copy ceases to exist. A countered activated or triggered ability is
// removed from the stack and does nothing (rule 701.6b); no card moves.
// Moved from the legacy `counterStackObject` executor.
const COUNTERABLE_ABILITY_KINDS = new Set(['activatedAbility', 'triggeredAbility'])

// RL4: "<Spells> [you control] can't be countered", a static of a permanent
// on the battlefield, matched against the spell's card and its controller.
function staticallyUncounterable(ctx, spell) {
  const seat = ctx.seats.find((candidate) => candidate.id === spell.controllerSeatId)
  if (!seat || !spell.cardSnapshot) return false
  if (spell.cardSnapshot.cantBeCounteredCondition !== undefined) {
    const condCtx = {
      seats: ctx.seats, turnState: ctx.turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: spell.controllerSeatId, sourceCardId: spell.sourceCardId, cardSnapshot: spell.cardSnapshot },
    }
    if (evaluateCondition(condCtx, spell.cardSnapshot.cantBeCounteredCondition) === true) return true
  }
  if (findPlayerEffects(ctx.turnState, 'otherSpellsCantBeCountered', seat.id).some((effect) => effect.sourceCardId !== spell.sourceCardId)) {
    return true
  }
  if (ctx.stackObject?.kind === 'spell') {
    const srcColors = ctx.stackObject.cardSnapshot?.colors ?? []
    if (isSpellUncounterableByColorSpellThisTurn(ctx.turnState, seat.id, srcColors)) return true
  }
  return getPlayerStatics(ctx.seats, ctx.turnState, seat.id).uncounterableSpellFilters
    .some(({ filter, controllerSeatId, sourceCardId }) => matchesObject({ seats: ctx.seats, turnState: ctx.turnState,
      bindings: {}, subject: null, stackObject: { controllerSeatId, sourceCardId } }, spell.cardSnapshot, seat, filter))
}
export const counter = defineOp({
  op: 'counter',
  fields: {
    stackObject: optional(string({ maxLength: 64 })),
    // B5: or the stack object a binding holds ({ cardId: <stack object id> }, a forEach entry over a list slot).
    stackObjectFrom: optional(BINDING_NAME),
    exileWithSource: optional(boolean()),
    destination: optional(literal('exile')),
    // RV4: bind what was countered as [{ cardId, seatId }]: a spell's card
    // (in the zone it went to, with its owner's seat; nothing for a copy) or
    // an ability's source (with its controller's seat); empty when nothing
    // was countered.
    bind: optional(BINDING_NAME),
    // RV37: bind the targeted stack object's source even if countering fails
    // (e.g., Interdict: "That permanent's activated abilities can't be activated this turn").
    bindTargetSource: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const fromBinding = step.stackObjectFrom === undefined ? undefined : ctx.bindings?.[step.stackObjectFrom]
    const stackObjectId = step.stackObjectFrom === undefined ? step.stackObject : (Array.isArray(fromBinding) ? fromBinding[0] : fromBinding)?.cardId
    if (step.bind !== undefined) ctx.bindings[step.bind] = []
    if (step.bindTargetSource !== undefined) ctx.bindings[step.bindTargetSource] = []
    if (typeof stackObjectId !== 'string') return undefined
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const abilityIndex = stack.findIndex((item) => item.id === stackObjectId
      && COUNTERABLE_ABILITY_KINDS.has(item.kind))
    if (abilityIndex >= 0) {
      const ability = stack[abilityIndex]
      const abilitySourceExits = ability.cardSnapshot?.id === ability.sourceCardId
        ? (ability.cardSnapshot.battlefieldExits ?? 0)
        : (findBattlefieldCard(ctx.seats, ability.sourceCardId)?.card.battlefieldExits ?? 0)
      if (step.bindTargetSource !== undefined && typeof ability.sourceCardId === 'string') {
        ctx.bindings[step.bindTargetSource] = [{ cardId: ability.sourceCardId, seatId: ability.controllerSeatId, exits: abilitySourceExits }]
      }
      if (ability.cantBeCountered === true
        || collectCombatStaticRules(ctx.seats, ctx.turnState).some(({ rule }) => rule.kind === 'abilitiesCantBeCountered')) return undefined
      stack.splice(abilityIndex, 1)
      recordLastKnownSpell(ctx.turnState, ability)
      ctx.events.push({
        type: 'ability-countered',
        stackObjectId: ability.id,
        sourceCardId: ability.sourceCardId,
        seatId: ability.controllerSeatId,
        abilityKind: ability.kind,
        cardName: ability.cardSnapshot?.name ?? ability.label,
      })
      if (step.bind !== undefined && typeof ability.sourceCardId === 'string') {
        ctx.bindings[step.bind] = [{ cardId: ability.sourceCardId, seatId: ability.controllerSeatId, exits: abilitySourceExits }]
      }
      return undefined
    }
    const index = stack.findIndex((item) => item.id === stackObjectId && item.kind === 'spell')
    if (index >= 0 && step.bindTargetSource !== undefined && stack[index].spellCopy !== true && typeof stack[index].cardSnapshot?.id === 'string') {
      ctx.bindings[step.bindTargetSource] = [{ cardId: stack[index].cardSnapshot.id, seatId: stack[index].ownerSeatId }]
    }
    if (index < 0 || stack[index].cardSnapshot?.cantBeCountered === true || staticallyUncounterable(ctx, stack[index])) return undefined
    const [countered] = stack.splice(index, 1)
    recordLastKnownSpell(ctx.turnState, countered)
    let destination
    let exiledEvent
    if (countered.spellCopy === true) {
      destination = 'ceases to exist'
    } else if (hasGuileCounterReplacement(ctx.seats, ctx.turnState, ctx.stackObject.controllerSeatId, cardHasRule, hasLostAllAbilities)) {
      // P6.5B (Guile): instead exile that spell and you may play that card without paying its mana cost.
      const owner = ctx.seats.find((seat) => seat.id === countered.ownerSeatId)
        ?? ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId)
      const exiledCard = restoreSpellFaceCard(structuredClone(countered.cardSnapshot))
      exiledCard.ownerSeatId ??= countered.ownerSeatId ?? owner?.id
      if (owner && !owner.isEliminated) {
        owner.exileCards ??= []
        owner.exileCards.push(exiledCard)
        owner.exileCount = owner.exileCards.length
        destination = 'exile'
        exiledEvent = { type: 'card-exiled', seatId: owner.id, cardId: exiledCard.id, sourceCardId: ctx.stackObject.sourceCardId }
        createReflexiveTrigger(ctx, {
          label: `Guile: You may play ${exiledCard.name} without paying its mana cost.`,
          program: [
            { do: 'chooseObjects', chooser: 'you', all: true, prompt: 'The card exiled by Guile.', bind: 'guileExiled',
              from: { cards: { zones: [{ zone: 'exile', where: { cardIds: [exiledCard.id] } }] } } },
            { do: 'offerCast', chooser: 'you', bind: 'guileCast', cardsFrom: 'guileExiled', cast: { free: true },
              prompt: `Guile: You may cast ${exiledCard.name} without paying its mana cost.` },
          ],
        })
      }
    } else if (step.exileWithSource === true) {
      const seatId = ctx.stackObject.controllerSeatId
      const seat = ctx.seats.find((item) => item.id === seatId)
      const card = restoreSpellFaceCard(structuredClone(countered.cardSnapshot))
      card.ownerSeatId ??= countered.ownerSeatId ?? seatId
      linkExiledCard(card, ctx.stackObject)
      if (seat) {
        seat.exileCards ??= []
        seat.exileCards.push(card)
        seat.exileCount = seat.exileCards.length
        exiledEvent = { type: 'card-exiled', seatId,
          cardId: card.id, sourceCardId: ctx.stackObject.sourceCardId }
      }
      destination = 'exile'
    } else if (step.destination === 'exile') {
      const owner = ctx.seats.find((seat) => seat.id === countered.ownerSeatId)
      if (owner && !owner.isEliminated && countered.cardSnapshot) {
        owner.exileCards ??= []
        owner.exileCards.push(restoreSpellFaceCard(countered.cardSnapshot))
        owner.exileCount = owner.exileCards.length
        destination = 'exile'
        exiledEvent = { type: 'card-exiled', seatId: owner.id,
          cardId: countered.cardSnapshot.id, sourceCardId: ctx.stackObject.sourceCardId }
      }
    } else {
      destination = moveResolvedSpellToGraveyard(ctx.seats, countered, false, false, ctx.turnState)
    }
    const counteredEvent = {
      type: 'spell-countered',
      stackObjectId: countered.id,
      sourceCardId: countered.sourceCardId,
      seatId: countered.ownerSeatId,
      cardName: countered.cardSnapshot?.name,
      destination,
    }
    Object.defineProperty(counteredEvent, 'controllerSeatId', {
      value: countered.controllerSeatId ?? countered.ownerSeatId, enumerable: false, configurable: true,
    })
    Object.defineProperty(counteredEvent, 'counteredBySeatId', {
      value: ctx.stackObject.controllerSeatId, enumerable: false, configurable: true,
    })
    Object.defineProperty(counteredEvent, 'spellCopy', {
      value: countered.spellCopy === true, enumerable: false, configurable: true,
    })
    noteSpellCountered(counteredEvent, {
      controllerSeatId: countered.controllerSeatId ?? countered.ownerSeatId,
      counteredBySeatId: ctx.stackObject.controllerSeatId,
      cardSnapshot: countered.cardSnapshot,
    })
    ctx.events.push(counteredEvent)
    if (exiledEvent) ctx.events.push(exiledEvent)
    if (step.bind !== undefined && countered.spellCopy !== true && typeof countered.cardSnapshot?.id === 'string') {
      ctx.bindings[step.bind] = [{ cardId: countered.cardSnapshot.id, seatId: countered.ownerSeatId }]
    }
    return undefined
  },
  describe: () => 'counter',
})

// Record a counter result on a spell so the normal resolution path can finish
// it, retaining the stack object until that path runs.
export const markSpellCountered = defineOp({
  op: 'markSpellCountered',
  fields: { stackObject: string({ maxLength: 64 }) },
  execute(ctx, step) {
    const spell = ctx.turnState.stack?.find((item) => item.id === step.stackObject)
    if (!spell || spell.kind === 'spell' && staticallyUncounterable(ctx, spell)) return undefined
    spell.countered = true
    const markedEvent = { type: 'spell-countered', sourceCardId: ctx.stackObject.sourceCardId,
      targetStackObjectId: spell.id, cardName: spell.cardSnapshot?.name ?? '' }
    Object.defineProperty(markedEvent, 'controllerSeatId', {
      value: spell.controllerSeatId ?? spell.ownerSeatId, enumerable: false, configurable: true,
    })
    Object.defineProperty(markedEvent, 'counteredBySeatId', {
      value: ctx.stackObject.controllerSeatId, enumerable: false, configurable: true,
    })
    ctx.events.push(markedEvent)
    return undefined
  },
  describe: () => 'mark a spell countered',
})

// The resolving spell puts its own card into exile, its owner's hand, or its
// owner's library, shuffled (S2): "Exile Restock", "Return Hanabi Blast to
// its owner's hand", "Shuffle Beacon of Destruction into its owner's library".
// SU1: "Exile Inspiring Refrain with three time counters on it" (`timeCounters`):
// the exiled card gets them and, having suspend, is suspended. A copy isn't moved.
export const moveResolvingSpell = defineOp({
  op: 'moveResolvingSpell',
  fields: { to: literal('exile', 'hand', 'libraryShuffled', 'libraryBottom', 'libraryTop'),
    libraryDepth: optional(integer({ min: 1, max: 99 })),
    timeCounters: optional(integer({ min: 1, max: 99 })),
    bind: optional(BINDING_NAME) },
  execute(ctx, step) {
    if (step.bind !== undefined) ctx.bindings[step.bind] = []
    if (step.timeCounters !== undefined && step.to !== 'exile') return step.error ?? 'Only an exiled spell gets time counters.'
    if (step.libraryDepth !== undefined && step.to !== 'libraryTop') return step.error ?? 'libraryDepth applies only to libraryTop.'
    const moved = moveResolvingSpellCard(ctx.seats, ctx.stackObject, step.to, step.libraryDepth)
    if (moved === 'exile') {
      const owner = ctx.seats.find((seat) => seat.id === ctx.stackObject.ownerSeatId)
      const card = owner?.exileCards?.findLast((item) => item.id === ctx.stackObject.cardSnapshot?.id)
      if (card && step.timeCounters !== undefined) putTimeCountersOnExiledCard(card, owner?.id, step.timeCounters)
      if (card && step.bind !== undefined) ctx.bindings[step.bind] = [{ cardId: card.id, seatId: owner.id }]
    }
    return undefined
  },
  describe: (step) => step.to === 'exile' ? 'exile this spell' : step.to === 'hand' ? "return this spell to its owner's hand"
    : step.to === 'libraryBottom' ? "put this spell on the bottom of its owner's library"
    : step.to === 'libraryTop' ? "put this spell into its owner's library" : "shuffle this spell into its owner's library",
})

// O19: "Return target spell to its owner's hand": the spell leaves the stack without being countered (no spell-countered event; a copy
// of a spell ceases to exist).
export const returnSpellToHand = defineOp({
  op: 'returnSpellToHand',
  fields: { stackObject: string({ maxLength: 64 }) },
  execute(ctx, step) {
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const index = stack.findIndex((item) => item.id === step.stackObject && item.kind === 'spell')
    if (index < 0) return undefined
    const [spell] = stack.splice(index, 1)
    recordLastKnownSpell(ctx.turnState, spell)
    moveResolvingSpellCard(ctx.seats, spell, 'hand')
    return undefined
  },
  describe: () => "return a spell to its owner's hand",
})

// Exile a spell on the stack and link it to this ability's source. Unlike
// counter, this does not emit a spell-countered event. With `stackObject`,
// matches that stack item in any zone; with `card`, matches one cast from hand.
export const exileSpellFromStack = defineOp({
  op: 'exileSpellFromStack',
  fields: {
    card: optional(string({ maxLength: 64 })),
    stackObject: optional(string({ maxLength: 64 })),
    airbend: optional(boolean()),
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    if (step.bind !== undefined) ctx.bindings[step.bind] = []
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const index = stack.findIndex((item) => item.kind === 'spell'
      && (step.stackObject !== undefined
        ? item.id === step.stackObject
        : item.cardSnapshot?.id === step.card && item.sourceZone === 'hand'))
    if (index < 0) return undefined
    const [spell] = stack.splice(index, 1)
    recordLastKnownSpell(ctx.turnState, spell)
    if (spell.spellCopy === true) return undefined
    const ownerSeatId = spell.ownerSeatId ?? spell.controllerSeatId
    const owner = ctx.seats.find((seat) => seat.id === ownerSeatId)
    if (!owner) return undefined
    const card = restoreSpellFaceCard(structuredClone(spell.cardSnapshot))
    card.ownerSeatId ??= owner.id
    linkExiledCard(card, ctx.stackObject)
    if (step.airbend === true) {
      card.airbendCastPermission = true
      recordPlayerBend(ctx.turnState, ctx.stackObject?.controllerSeatId, 'airbend', ctx.events, ctx.seats)
    }
    owner.exileCards ??= []
    owner.exileCards.push(card)
    owner.exileCount = owner.exileCards.length
    if (step.bind !== undefined) ctx.bindings[step.bind] = [{ cardId: card.id, seatId: owner.id }]
    ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: card.id,
      cardName: card.name, sourceCardId: ctx.stackObject.sourceCardId, reason: step.airbend === true ? 'airbend' : 'knowledge-pool' })
    return undefined
  },
  describe: () => 'exile a spell from the stack',
})

// The controller's next instant or sorcery spell this turn is copied
// (AF1: `copies` times, "copy that spell twice").
export const grantNextSpellCopy = defineOp({
  op: 'grantNextSpellCopy',
  // V2: `copies` may be a quantity read as the ability resolves ("copy that spell X times": X copies, none for 0).
  // A12: `anySpell`: "copy the next spell you cast this turn when you cast it" (a permanent spell's copy becomes a token).
  fields: { copies: optional(QUANTITY), anySpell: optional(literal(true)) },
  execute(ctx, step) {
    const copies = step.copies === undefined ? undefined : Math.max(0, Math.min(20, evaluateQuantity(ctx, step.copies)))
    if (copies === 0) return undefined
    ctx.turnState.nextInstantSorcerySpellCopyPermissions ??= []
    ctx.turnState.nextInstantSorcerySpellCopyPermissions.push({
      controllerSeatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId ?? '',
      sourceCardSnapshot: ctx.stackObject.cardSnapshot,
      grantedAtTurnNumber: ctx.turnState.turnNumber,
      ...(copies >= 2 ? { copies } : {}),
      ...(step.anySpell === true ? { anySpell: true } : {}),
    })
    return undefined
  },
  describe: () => 'copy the next instant or sorcery',
})

// Where each next-spell permission is stored.
const NEXT_SPELL_PERMISSIONS = {
  convoke: 'nextSpellConvokePermissions',
  improvise: 'nextSpellImprovisePermissions',
  uncounterable: 'nextSpellUncounterablePermissions',
  cascade: 'nextSpellCascadePermissions',
  anyTypeMana: 'nextSpellAnyTypeManaPermissions',
  affinityForArtifacts: 'nextSpellAffinityPermissions',
}

// The player's next spell gets a permission: Convoke, Improvise, can't be
// countered, Cascade (optionally only for an Instant or a Sorcery), or
// spending mana as though it were any type (North Star). `artifactSunburst`
// gives their next artifact spell Sunburst.
export const grantNextSpellPermission = defineOp({
  op: 'grantNextSpellPermission',
  fields: {
    kind: literal('convoke', 'improvise', 'uncounterable', 'cascade', 'anyTypeMana', 'artifactSunburst', 'affinityForArtifacts'),
    player: optional(PLAYER_REF),
    // V3: 'Creature' is for `uncounterable` only (the next creature spell).
    // A12: 'InstantOrSorcery' for `uncounterable` too ("the next instant or sorcery spell you cast this turn can't be countered").
    spellType: optional(literal('Instant', 'Sorcery', 'Creature', 'Noncreature', 'InstantOrSorcery')),
  },
  execute(ctx, step) {
    const { turnState, stackObject } = ctx
    if (['Creature', 'InstantOrSorcery'].includes(step.spellType) && step.kind !== 'uncounterable') return step.error ?? 'Only a can\'t-be-countered permission is for creature spells.'
    if (step.kind === 'artifactSunburst' || step.kind === 'anyTypeMana') {
      const seat = resolvePlayer(ctx, step.player ?? 'you')
      if (!seat) return step.error ?? 'That player is no longer in the game.'
      if (step.kind === 'artifactSunburst') {
        addPlayerEffect(turnState, { kind: 'nextArtifactSunburst', seatId: seat.id, expires: 'endOfTurnOrUse' },
          { unique: true })
        return undefined
      }
      ;(turnState.nextSpellAnyTypeManaPermissions ??= []).push({ controllerSeatId: seat.id,
        sourceCardId: stackObject.sourceCardId, grantedAtTurnNumber: turnState.turnNumber })
      return undefined
    }
    const controllerSeatId = step.player?.seat ?? stackObject.controllerSeatId
    ;(turnState[NEXT_SPELL_PERMISSIONS[step.kind]] ??= []).push({
      controllerSeatId,
      sourceCardId: stackObject.sourceCardId ?? '',
      ...(step.kind === 'cascade' ? { spellType: step.spellType ?? null } : {}),
      ...(step.kind === 'uncounterable' && ['Creature', 'InstantOrSorcery'].includes(step.spellType) ? { spellType: step.spellType } : {}),
      ...(step.kind === 'affinityForArtifacts' ? { affinityFor: 'artifacts', spellType: step.spellType ?? null } : {}),
      grantedAtTurnNumber: turnState.turnNumber,
    })
    return undefined
  },
  describe: (step) => `next spell: ${step.kind}`,
})

// Sunburst for a spell on the stack: the number of different colors of mana
// spent to cast it.
export const setSpellSunburst = defineOp({
  op: 'setSpellSunburst',
  // `colors`, or `colorsFrom`: a binding holding { colors } (the mana spent).
  fields: {
    stackObject: string({ maxLength: 64 }),
    colors: optional(arrayOf(string({ maxLength: 10 }), { max: 6 })),
    colorsFrom: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const spell = ctx.turnState.stack?.find((item) => item.id === step.stackObject && item.kind === 'spell')
    if (!spell) return undefined
    const colors = step.colorsFrom === undefined ? step.colors ?? [] : ctx.bindings[step.colorsFrom]?.colors ?? []
    spell.sunburstColors = new Set(colors.filter((color) => typeof color === 'string')
      .filter((color) => ['W', 'U', 'B', 'R', 'G'].includes(color.toUpperCase()))
      .map((color) => color.toUpperCase())).size
    return undefined
  },
  describe: () => 'sunburst',
})

const COLOR_NAMES = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' }

// "As this enters, choose ...": store the choice from a binding on the
// entering card. A resolving spell stores it on its card, so the permanent
// enters with it; a triggered ability stores it on its source permanent.
// A fixed `value` can be given instead of a binding; `append` adds it to a
// list (two-color choices, one mode per color). `setColor` also makes the
// permanent the chosen color.
export const recordEntryChoice = defineOp({
  op: 'recordEntryChoice',
  fields: {
    field: literal('chosenManaColor', 'chosenColors', 'chosenCreatureType', 'chosenCardName', 'chosenOpponentSeatId',
      'chosenSpellType', 'chosenLandName', 'entryCounterKinds', 'chosenOption', 'battleProtectorSeatId', 'chosenOptionsBySeat', 'chosenPlayerSeatIds', 'chosenNumber'),
    from: optional(BINDING_NAME),
    value: optional(string({ maxLength: 120 })),
    append: optional(boolean()),
    setColor: optional(boolean()),
    // DF2: the permanent that entered (a choice of a permanent that wasn't cast).
    card: optional(string({ maxLength: 64 })),
    // A13: the player whose choice it is (`chosenOptionsBySeat`).
    seatFrom: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const bound = step.from === undefined ? { value: step.value } : ctx.bindings[step.from]
    if (bound === undefined || bound === null) return undefined
    const value = step.field === 'chosenOpponentSeatId' || step.field === 'battleProtectorSeatId' || step.field === 'chosenPlayerSeatIds' ? bound.seatId
      : step.field === 'chosenManaColor' ? COLOR_NAMES[bound.value] ?? bound.value
      : bound.value
    if (value === undefined || value === null) return undefined
    const { stackObject } = ctx
    const target = typeof step.card === 'string'
      ? findBattlefieldCard(ctx.seats, step.card)?.card
      : stackObject.kind === 'spell' ? stackObject.cardSnapshot
        : findBattlefieldCard(ctx.seats, stackObject.sourceCardId)?.card
    if (!target) return undefined
    if (step.field === 'entryCounterKinds' && (typeof step.card === 'string' || stackObject.kind !== 'spell')) {
      const seat = findBattlefieldCard(ctx.seats, target.id).seat
      for (const counterType of String(value).split(',')) adjustPermanentCounterForRules(seat, target, counterType, 1, ctx.events)
      return undefined
    }
    // A13: each player's choice ("each player chooses war or peace"), by the seat of the player bound by `seatFrom`.
    if (step.field === 'chosenOptionsBySeat') {
      const seatId = ctx.bindings[step.seatFrom]?.seatId
      if (!Number.isSafeInteger(seatId)) return undefined
      target.chosenOptionsBySeat = { ...(target.chosenOptionsBySeat && typeof target.chosenOptionsBySeat === 'object' ? target.chosenOptionsBySeat : {}), [seatId]: value }
    } else if (step.field === 'chosenPlayerSeatIds' && !step.append) target.chosenPlayerSeatIds = [value]
    else if (step.append) target[step.field] = [...(Array.isArray(target[step.field]) ? target[step.field] : []), value]
    else target[step.field] = value
    // RV36: the counters it enters with were waiting for this choice (a permanent that wasn't cast).
    if (stackObject.kind !== 'spell' && target.entryCountersAfterChoice) {
      const { enteringWithIds } = target.entryCountersAfterChoice
      delete target.entryCountersAfterChoice
      const found = findBattlefieldCard(ctx.seats, target.id)
      const entryCounters = getCardSpell(target)?.permanent.entryCounters
      if (found && Array.isArray(entryCounters)) applyEntryCounterList(ctx.seats, ctx.turnState, found.seat, target, entryCounters, enteringWithIds)
    }
    // CR 614.12a: re-evaluate static entry counters (e.g. Giada, Font of Hope + Metallic Mimic choosing Angel on non-cast entry).
    if (stackObject.kind !== 'spell' && step.field === 'chosenCreatureType') {
      const found = findBattlefieldCard(ctx.seats, target.id)
      if (found) {
        ctx.events.push(...applyStaticEntryCounters(ctx.seats, ctx.turnState, found.seat, target))
      }
    }
    if (step.setColor && stackObject.kind !== 'spell' && typeof value === 'string') {
      getRuntimeArray(ctx.turnState, 'continuousEffects').push({ id: randomUUID(),
        targetCardId: target.id, duration: 'permanent', layer: 'color',
        operation: { type: 'setColors', colors: [value] }, timestamp: ctx.turnState.nextEffectTimestamp ?? 1 })
      ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
    }
    return undefined
  },
  describe: (step) => `record ${step.field}`,
})

// MBC (Glava, Five-Advents Mage): set the value of X on the triggering stack spell or activated ability.
export const setEventStackX = defineOp({
  op: 'setEventStackX',
  fields: { amount: QUANTITY },
  execute(ctx, step) {
    const targetStackId = ctx.stackObject?.eventStackObjectId
    if (typeof targetStackId !== 'string') return undefined
    const item = (ctx.turnState.stack ?? []).find((s) => s.id === targetStackId)
    if (!item) return undefined
    const nextX = Math.max(0, Math.min(999, evaluateQuantity(ctx, step.amount)))
    item.xValue = nextX
    if (item.cardSnapshot) item.cardSnapshot.spellXValue = nextX
    return undefined
  },
  describe: () => 'set the value of X on the triggering spell or ability',
})


// --- Merged from put-spell-into-library.mjs ---
// B25: "Its owner puts it on their choice of the top or bottom of their library" for a spell on the stack (Aether Gust):
// the spell leaves the stack without being countered (no spell-countered event); a copy of a spell ceases to exist.
export const putSpellIntoLibrary = defineOp({
  op: 'putSpellIntoLibrary',
  fields: { stackObject: string({ maxLength: 64 }), position: literal('top', 'bottom') },
  execute(ctx, step) {
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const index = stack.findIndex((item) => item.id === step.stackObject && item.kind === 'spell')
    if (index < 0) return undefined
    const [spell] = stack.splice(index, 1)
    recordLastKnownSpell(ctx.turnState, spell)
    moveResolvingSpellCard(ctx.seats, spell, step.position === 'top' ? 'libraryTop' : 'libraryBottom')
    return undefined
  },
  describe: (step) => `put a spell on the ${step.position} of its owner's library`,
})


// --- Merged from land-mana-and-stack-keywords.mjs ---
// B29 (round 46): "Until end of turn, if you tap a land [you control] for mana, it produces {U} instead of any other type" (Deep Water),
// "... it produces one mana of a color of your choice instead of any other type and amount" (Harvest Mage): for the lands the
// ability's controller controls, until end of turn (engine/b29-mana-layers-keywords.mjs).
export const landManaUntilEndOfTurn = defineOp({
  op: 'landManaUntilEndOfTurn',
  fields: { color: optional(literal(...LAND_MANA_COLORS)), oneMana: optional(boolean()), chosenColor: optional(boolean()) },
  execute(ctx, step) {
    if ((step.color === undefined) === (step.chosenColor !== true)) return 'Name one mana type or a chosen color.'
    addLandManaUntilEndOfTurn(ctx.turnState, ctx.stackObject.controllerSeatId, step.chosenColor === true
      ? { chosenColor: true } : { color: step.color, oneMana: step.oneMana === true })
    return undefined
  },
})

// B29: "that spell gains rebound" (Taigam: exiled as it resolves, only when cast from a hand, 702.88a), "that spell gains
// deathtouch and lifelink" (read where the spell deals damage, rules-damage): keywords the spell on the stack gains.
export const stackSpellGainsKeywords = defineOp({
  op: 'stackSpellGainsKeywords',
  fields: { stackObject: string({ maxLength: 64 }), keywords: arrayOf(literal('Rebound', 'Deathtouch', 'Lifelink', 'HasteUntilEndOfTurn', 'Wither', 'Bloodthirst3'), { min: 1, max: 3 }) },
  execute(ctx, step) {
    const item = (ctx.turnState.stack ?? []).find((entry) => entry.id === step.stackObject && entry.kind === 'spell')
    if (!item) return undefined
    for (const keyword of step.keywords) {
      if (keyword === 'Rebound') {
        if (item.castFromZone === 'hand'
          && (!Number.isSafeInteger(item.castOriginSeatId) || item.castOriginSeatId === item.controllerSeatId)) {
          item.reboundOnResolve = true
        }
      } else if (keyword === 'HasteUntilEndOfTurn') {
        item.landManaGrantedHasteUntilEndOfTurn = true
      } else if (keyword === 'Bloodthirst3') {
        item.gainedKeywords = [...new Set([...(item.gainedKeywords ?? []), 'Bloodthirst'])]
        item.grantedBloodthirstAmount = (item.grantedBloodthirstAmount ?? 0) + 3
      } else item.gainedKeywords = [...new Set([...(item.gainedKeywords ?? []), keyword])]
    }
    return undefined
  },
})

// B29: "If target Plains is tapped for mana, it produces colorless mana instead of white mana. (This effect lasts indefinitely.)":
// the land (as long as it stays the same object) makes `color` in place of `from` (engine/b29-mana-layers-keywords.mjs).
export const landManaReplacementMark = defineOp({
  op: 'landManaReplacementMark',
  fields: { objects: OBJECT_SET, from: literal(...LAND_MANA_COLORS), color: literal(...LAND_MANA_COLORS) },
  execute(ctx, step) {
    for (const { card } of resolveObjects(ctx, step.objects)) markLandManaReplacement(card, step.from, step.color)
    return undefined
  },
})

const ABILITY_KINDS = new Set(['activatedAbility', 'triggeredAbility'])
export const sweepStack = defineOp({
  op: 'sweepStack',
  fields: {
    action: literal('counter', 'exile'),
    kind: literal('spells', 'abilities', 'spellsAndAbilities'),
    controller: optional(literal('all', 'opponents', 'you')),
    excludeSelf: optional(literal(true)),
  },
  execute(ctx, step) {
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const controllerFilter = step.controller ?? 'all'
    const selfId = ctx.stackObject?.id
    const selfController = ctx.stackObject?.controllerSeatId
    const matching = [...stack].filter((item) => {
      if (step.excludeSelf === true && item.id === selfId) return false
      const isSpell = item.kind === 'spell'
      const isAbility = ABILITY_KINDS.has(item.kind)
      if (step.kind === 'spells' && !isSpell) return false
      if (step.kind === 'abilities' && !isAbility) return false
      if (step.kind === 'spellsAndAbilities' && !isSpell && !isAbility) return false
      if (controllerFilter === 'opponents' && item.controllerSeatId === selfController) return false
      if (controllerFilter === 'you' && item.controllerSeatId !== selfController) return false
      return true
    })
    for (const item of matching) {
      if (step.action === 'counter') {
        counter.execute(ctx, { stackObject: item.id })
      } else if (item.kind === 'spell') {
        exileSpellFromStack.execute(ctx, { stackObject: item.id })
      } else {
        // Abilities cannot be exiled; remove them only if countering.
        counter.execute(ctx, { stackObject: item.id })
      }
    }
    return undefined
  },
  describe: (step) => `${step.action} all ${step.kind} on the stack`,
})

export const setStackSpellColors = defineOp({
  op: 'setStackSpellColors',
  fields: {
    stackObject: string({ maxLength: 64 }),
    colors: arrayOf(literal('W', 'U', 'B', 'R', 'G'), { min: 0, max: 5 }),
    // B25: "until end of turn" (400.7a: the permanent the spell becomes keeps the color that long).
    duration: optional(literal('untilEndOfTurn')),
  },
  execute(ctx, step) {
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const item = stack.find((entry) => entry.id === step.stackObject && entry.kind === 'spell')
    if (!item) return undefined
    const nextColors = [...step.colors]
    item.colorOverride = nextColors
    if (step.duration) item.colorOverrideDuration = step.duration
    else delete item.colorOverrideDuration
    // B25, RV45S: the card keeps its own colors, for the permanent it becomes (its color then comes from the effect, 400.7a).
    if (item.cardSnapshot && typeof item.cardSnapshot === 'object') item.cardSnapshot = setSpellCardColors(item.cardSnapshot, nextColors)
    ctx.events.push({ type: 'spell-colors-changed', stackObjectId: item.id, colors: nextColors })
    return undefined
  },
  describe: (step) => `set stack spell colors to [${step.colors.join(', ')}]`,
})
