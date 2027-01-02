// Extended exile and linked-exile effect operations.

import { cardHasRule, getCardRuleDefinition, isLibrarySearchProhibited } from '../../card-rules.mjs'
import { isTransformingCard, setTransformed } from '../../faces/transform.mjs'
import { abilityLoss, deriveCardCharacteristics, findBattlefieldCard } from '../../rules-characteristics.mjs'
import { attachEquipmentToTarget, canAuraEnchantCreature, putFaceDownCardOntoBattlefield } from '../../rules-permanents.mjs'
import { exilePermanentForRules } from '../../rules-state.mjs'
import { putCardIntoGraveyard } from '../../rules-state/graveyard-moves.mjs'
import { separateMergedCards } from '../../rules-state/lki-and-attachments.mjs'
import { returnExiledCardToBattlefield } from '../../rules-state/rules-linked-exile.mjs'
import { getExileGen } from '../zone-generation.mjs'
import { moveCardToExile, moveCardToHand, moveCardToLibrary } from '../../table/card-movement.mjs'
import { getOpponentSearchTopCardsLimit } from '../domains/zone-and-target-rules.mjs'
import {
  clearExileState,
  linkExiledCard,
  noteExiledCardMeta,
  noteExileEventOrigin,
  noteExileViewer,
  oneAmongPlayGroup,
  totalManaValue,
} from '../exile-and-escape-helpers.mjs'
import { OBJECT_FILTER } from '../filters.mjs'
import { opponentBecameMonarchSince } from '../player-and-venture-rules.mjs'
import { CONDITION, evaluateQuantity, QUANTITY } from '../quantities.mjs'
import { BINDING_NAME, liveSourceEntry, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../refs.mjs'
import { arrayOf, boolean, integer, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'

// Impulse draw: exile the top card of `library`'s library with a permission
// to play it (or only cast it if it is an instant or sorcery) for a
// duration. The permission and the exiled card belong to the library's
// owner, or with `forController` to the resolving object's controller.
export const exileTopForPlay = defineOp({
  op: 'exileTopForPlay',
  fields: {
    library: PLAYER_REF,
    // castNonland (IM2): cast nonland cards only ("you may cast nonland cards exiled this way").
    permission: literal('play', 'castInstantSorcery', 'castNonland', 'castNoncreature'),
    // untilYourNextEndStep (MP1): until the permission holder's next end step
    // begins (expiry: server/combat-rules.mjs, expireEndStepPlayPermissions).
    // B1: duringYourNextTurn (Galvanic Relay): usable only during the holder's next turn.
    duration: literal('game', 'endOfCurrentTurn', 'endOfNextTurn', 'duringYourNextTurn', 'beginningOfNextTurn',
      'untilAnotherCardExiledWithSource', 'untilYourNextEndStep', 'untilEndOfCombatOnYourNextTurn'),
    forController: optional(boolean()),
    permissionController: optional(PLAYER_REF),
    linkToSource: optional(boolean()),
    free: optional(boolean()),
    faceDown: optional(boolean()),
    fromBottom: optional(boolean()),
    anyColorMana: optional(boolean()),
    // V4: "you may spend mana as though it were mana of any type to cast it" (read by rules-casting as for grantPlayPermission).
    anyTypeMana: optional(boolean()),
    // B1: conditional play/cast permission ("During any turn you attacked with a Rogue / token / this creature"),
    // card filter ("cast an artifact spell from among them"), and granted affinity ("it has affinity for artifacts").
    condition: optional(CONDITION),
    cardFilter: optional(OBJECT_FILTER),
    grantAffinityFor: optional(literal('artifacts')),
    // How many cards (default one; at most 100).
    amount: optional(QUANTITY),
    clearPreviousLinkedPermission: optional(boolean()),
    // "you may cast a spell from among those cards": at most this many casts from the cards this step exiled (counted per step, `castGroup`).
    maxCasts: optional(integer({ min: 1, max: 99 })),
    // O7D: bind the exiled cards ([{ cardId, seatId }], none when nothing was exiled) for later steps ("when you exile a nonland card this way").
    bind: optional(BINDING_NAME),
    // B14A: "you may play one of those cards" (engine/exile-play-groups.mjs).
    oneAmong: optional(literal(true)),
    freeIf: optional(OBJECT_FILTER),
    // A15: "If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost" (rules-casting reads
    // `manaValueCost: 'life'` as for a B24 cast offer).
    payLifeForManaValue: optional(literal(true)),
  },
  execute(ctx, step) {
    if (step.bind) ctx.bindings[step.bind] = []
    const owner = resolvePlayer(ctx, step.library)
    const holder = step.forController ? resolvePlayer(ctx, 'you') : owner
    if (!owner || !holder || !Array.isArray(owner.mainDeck)) return undefined
    if (step.clearPreviousLinkedPermission === true) {
      for (const card of ctx.seats.flatMap((seat) => seat.exileCards ?? [])) {
        if (card.exiledWithCardId === ctx.stackObject.sourceCardId) delete card.landImpulsePermission
      }
    }
    const amount = Math.min(100, Math.max(0, step.amount === undefined ? 1 : evaluateQuantity(ctx, step.amount)))
    for (let index = 0; index < amount; index += 1) {
      const permissionController = step.permissionController === undefined
        ? holder : resolvePlayer(ctx, step.permissionController)
      if (!permissionController) return undefined
      const error = exileTopCardForPlay(ctx, step, owner, holder, permissionController,
        step.linkToSource === true)
      if (error) return error
    }
    return undefined
  },
  describe: () => 'exile the top card to play it',
})

// "Until your next end step": granted during that player's own end step (or
// cleanup), the permission lasts until the end step of their next turn.
export function endStepGrant(ctx, holderSeatId) {
  return ctx.turnState.activeSeatId === holderSeatId && ['endStep', 'cleanup'].includes(ctx.turnState.step)
    ? { grantedAfterEndStep: true } : {}
}

// Exile one top card with the play permission. Returns an error message, or undefined.
function exileTopCardForPlay(ctx, step, owner, holder, permissionController = holder, linkToSource = false) {
  const card = step.fromBottom === true ? owner.mainDeck[0] : owner.mainDeck.at(-1)
  if (!card) return undefined
  if (step.faceDown) {
    card.isHideawayFaceDown = true
    noteExileViewer(card, permissionController.id)
  }
  card.landImpulsePermission = {
    controllerSeatId: permissionController.id,
    sourceCardId: ctx.stackObject.sourceCardId ?? '',
    kind: step.permission,
    duration: step.duration,
    ...(step.free === true || step.payLifeForManaValue === true ? { free: true } : {}),
    ...(step.payLifeForManaValue === true ? { manaValueCost: 'life' } : {}),
    ...(step.duration === 'game' && step.anyColorMana === undefined && step.anyTypeMana !== true && step.free !== true ? { allowNormalMana: true } : {}),
    ...(step.anyColorMana !== undefined ? { anyColorMana: step.anyColorMana } : {}),
    ...(step.anyTypeMana === true ? { anyTypeMana: true } : {}),
    ...(step.condition !== undefined ? { condition: structuredClone(step.condition) } : {}),
    ...(step.cardFilter !== undefined ? { cardFilter: structuredClone(step.cardFilter) } : {}),
    ...(step.grantAffinityFor !== undefined ? { grantAffinityFor: step.grantAffinityFor } : {}),
    ...(step.maxCasts !== undefined ? { maxCasts: step.maxCasts, castGroup: `${ctx.stackObject.id ?? ctx.stackObject.sourceCardId}:${ctx.turnState.turnNumber}` } : {}),
    ...(step.oneAmong === true ? { oneAmongGroup: oneAmongPlayGroup(ctx) } : {}),
    ...(step.freeIf !== undefined ? { freeIf: structuredClone(step.freeIf) } : {}),
    grantedAtTurnNumber: ctx.turnState.turnNumber,
    ...(step.duration === 'untilYourNextEndStep' ? endStepGrant(ctx, permissionController.id) : {}),
  }
  if (linkToSource) linkExiledCard(card, ctx.stackObject)
  const moved = moveCardToExile(ctx.seats, {
    id: card.id, sourceZone: 'library', sourceSeatId: owner.id, targetSeatId: holder.id,
  })
  if (!moved.ok) return step.error ?? moved.error
  const impulseEvt = { type: 'land-impulse-card-exiled', seatId: holder.id, cardId: card.id, cardName: card.name }
  Object.defineProperty(impulseEvt, 'exiledBySeatId', { value: ctx.stackObject.controllerSeatId, enumerable: false, configurable: true })
  ctx.events.push(impulseEvt)
  if (step.bind) ctx.bindings[step.bind].push({ cardId: card.id, seatId: holder.id })
  return undefined
}

// Put the cards exiled with `source` into their owners' graveyards (face up,
// no longer linked).
export const moveLinkedExileToGraveyards = defineOp({
op: 'moveLinkedExileToGraveyards',
// `source`: a card id, or 'source' (the resolving object's source).
fields: { source: string({ maxLength: 64 }), reportMoves: optional(boolean()) },
execute(ctx, step) {
  const sourceId = step.source === 'source' ? ctx.stackObject.sourceCardId : step.source
  for (const exileSeat of ctx.seats) {
    for (const card of [...(exileSeat.exileCards ?? [])].filter((item) => item.exiledWithCardId === sourceId)) {
      exileSeat.exileCards.splice(exileSeat.exileCards.indexOf(card), 1)
      exileSeat.exileCount = exileSeat.exileCards.length
      const owner = ctx.seats.find((seat) => seat.id === (Number.isSafeInteger(card.ownerSeatId)
        ? card.ownerSeatId : exileSeat.id))
      if (!owner) continue
      putCardIntoGraveyard(owner, card, { from: 'exile', seats: ctx.seats, turnState: ctx.turnState })
      if (step.reportMoves === true) ctx.events.push({ type: 'card-moved', cardId: card.id,
        from: 'exile', to: 'graveyard', seatId: owner.id })
      delete card.exiledWithCardId
      delete card.faceDown
    }
  }
  return undefined
},
describe: () => 'put exiled cards into graveyards',
})

// W1: "the owner of each card exiled with this Saga puts that card on the bottom of their library": the cards exiled with `source` go to the bottom of
// their owners' libraries (no longer linked, so nothing returns them when the source leaves).
export const moveLinkedExileToLibraryBottom = defineOp({
  op: 'moveLinkedExileToLibraryBottom',
  fields: { source: string({ maxLength: 64 }) },
  execute(ctx, step) {
    const sourceId = step.source === 'source' ? ctx.stackObject.sourceCardId : step.source
    for (const exileSeat of ctx.seats) {
      for (const card of [...(exileSeat.exileCards ?? [])].filter((item) => item.exiledWithCardId === sourceId)) {
        const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exileSeat.id
        delete card.exiledWithCardId
        delete card.faceDown
        const moved = moveCardToLibrary(ctx.seats, { id: card.id, sourceZone: 'exile', sourceSeatId: exileSeat.id, targetSeatId: ownerSeatId, position: 'bottom' })
        if (!moved.ok) return step.error ?? moved.error
        ctx.events.push({ type: 'card-moved', cardId: card.id, from: 'exile', to: 'library', seatId: ownerSeatId })
      }
    }
    return undefined
  },
  describe: () => 'put exiled cards on the bottom of their owners\' libraries',
})

// Move one card linked to a source from exile to its owner's graveyard.
export const moveLinkedExileCardToGraveyard = defineOp({
  op: 'moveLinkedExileCardToGraveyard',
  fields: { card: string({ maxLength: 64 }), source: optional(string({ maxLength: 64 })) },
  execute(ctx, step) {
    const sourceId = step.source === 'source' ? ctx.stackObject.sourceCardId
      : step.source ?? ctx.stackObject.sourceCardId
    const entry = ctx.seats.flatMap((seat) => (seat.exileCards ?? []).map((card) => ({ seat, card })))
      .find(({ card }) => card.id === step.card && card.exiledWithCardId === sourceId)
    if (!entry) return undefined
    const owner = ctx.seats.find((seat) => seat.id === (entry.card.ownerSeatId ?? entry.seat.id))
    if (!owner) return undefined
    entry.seat.exileCards.splice(entry.seat.exileCards.indexOf(entry.card), 1)
    entry.seat.exileCount = entry.seat.exileCards.length
    const card = entry.card
    delete card.exiledWithCardId
    delete card.faceDown
    putCardIntoGraveyard(owner, card, { from: 'exile', seats: ctx.seats, turnState: ctx.turnState })
    ctx.events.push({ type: 'card-moved', cardId: card.id, from: 'exile', to: 'graveyard', seatId: owner.id })
    return undefined
  },
  describe: () => 'move a linked exiled card to its owner graveyard',
})

// Exile up to N cards with a chosen name from the listed zones, recording
// how many came from hand for a following draw operation.
export const exileCardsNamedFromZones = defineOp({
  op: 'exileCardsNamedFromZones',
  fields: {
    player: PLAYER_REF,
    name: optional(string({ maxLength: 120 })),
    nameFrom: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
    zones: arrayOf(literal('graveyard', 'hand', 'library'), { min: 1, max: 3 }),
    maximum: integer({ min: 1, max: 100 }),
    bindHandCount: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
    // DF4: only the cards chosen before ("up to four cards with that name").
    chosenFrom: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
    // B14: bind exiled cards and optionally link them to source (Kotose).
    bind: optional(BINDING_NAME),
    linkToSource: optional(boolean()),
  },
  execute(ctx, step) {
    if (step.bind) ctx.bindings[step.bind] = []
    const chosen = step.chosenFrom === undefined ? null
      : new Set([ctx.bindings[step.chosenFrom] ?? []].flat().map((entry) => entry?.cardId ?? entry?.value ?? entry))
    const target = resolvePlayer(ctx, step.player)
    const name = step.name ?? ctx.bindings[step.nameFrom]?.value
    if (!target || typeof name !== 'string' || name.length === 0) return undefined
    const zoneFields = { graveyard: 'graveyardCards', hand: 'handCards', library: 'mainDeck' }
    let handCount = 0
    let selected = 0
    for (const zone of step.zones) {
      if (zone === 'library') {
        if (isLibrarySearchProhibited(ctx.seats, ctx.turnState, ctx.stackObject?.controllerSeatId)) continue
        if (target.id === ctx.stackObject?.controllerSeatId && Array.isArray(ctx.events)) {
          ctx.events.push({ type: 'library-searched', seatId: target.id })
        }
      }
      const field = zoneFields[zone]
      const zoneLimit = zone === 'library'
        ? getOpponentSearchTopCardsLimit(ctx.seats, ctx.turnState, ctx.stackObject?.controllerSeatId, getCardRuleDefinition, abilityLoss)
        : null
      const zoneCards = zone === 'library' && Number.isSafeInteger(zoneLimit) && zoneLimit >= 1
        ? (target[field] ?? []).slice(-zoneLimit)
        : [...(target[field] ?? [])]
      for (const card of zoneCards) {
        if (card.name !== name || selected >= step.maximum || chosen && !chosen.has(card.id)) continue
        card.ownerSeatId ??= target.id
        noteExiledCardMeta(card, { exiledBySeatId: ctx.stackObject.controllerSeatId, exiledTurnNumber: ctx.turnState.turnNumber })
        if (step.linkToSource && typeof ctx.stackObject.sourceCardId === 'string') linkExiledCard(card, ctx.stackObject)
        const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: zone,
          sourceSeatId: target.id, targetSeatId: target.id })
        if (!moved.ok) return moved.error ?? 'The named card could not be exiled.'
        if (step.bind) ctx.bindings[step.bind].push({ cardId: card.id, seatId: target.id })
        ctx.events.push(noteExileEventOrigin({ type: 'card-exiled', seatId: target.id, cardId: card.id,
          sourceCardId: ctx.stackObject.sourceCardId, faceDown: false }, zone))
        selected += 1
        if (zone === 'hand') handCount += 1
      }
    }
    if (step.bindHandCount) ctx.bindings[step.bindHandCount] = { value: handCount }
    return undefined
  },
  describe: () => 'exile named cards from zones',
})

// Return one exiled card to the battlefield under its owner's control,
// optionally tapped.
export const returnExiledToBattlefield = defineOp({
op: 'returnExiledToBattlefield',
fields: {
  card: optional(string({ maxLength: 64 })),
  // P1: a binding holding { cardId } (from chooseObjects or exileFromLibrary).
  cardFrom: optional(BINDING_NAME),
  source: optional(string({ maxLength: 64 })),
  under: optional(literal('owner', 'controller')),
  tapped: optional(boolean()),
  // FL2: "with a +1/+1 counter on it".
  plusOneCounters: optional(integer({ min: 1, max: 20 })),
  // B9: "with an additional +1/+1 counter on it if it's a creature and an additional loyalty counter on it if it's a planeswalker".
  plusOneIfCreature: optional(integer({ min: 1, max: 20 })),
  loyaltyIfPlaneswalker: optional(integer({ min: 1, max: 20 })),
  // B9D: return an Aura attached to this permanent (CR 303.4g: stays in exile if it can't legally enchant it; Flickerform).
  attachTo: optional(OBJECT_SET),
  // P6.2C: return transformed (Esper Origins) and/or with a finality counter.
  transformed: optional(literal(true)),
  finalityCounter: optional(literal(true)),
  // P6.3B: Noctis, Heir Apparent ("tapped and attacking at the beginning of that player's next declare attackers step").
  attacking: optional(literal(true)),
  expectedExileGen: optional(integer({ min: 0, max: 1000000000 })),
  bind: optional(BINDING_NAME),
},
execute(ctx, step) {
  const bound = step.cardFrom === undefined ? null : [ctx.bindings[step.cardFrom]].flat()[0]
  const cardId = step.cardFrom !== undefined ? (bound?.cardId ?? bound?.value)
    : step.card === 'targetCard' ? ctx.stackObject.targetCardId
      : step.card === 'source' ? ctx.stackObject.sourceCardId : step.card
  if (typeof cardId !== 'string') return undefined
  const exiledEntry = (ctx.seats ?? []).flatMap((s) => s.exileCards ?? []).find((c) => c.id === cardId)
  if (exiledEntry?.absolutelyRemovedForever === true) return undefined
  const expectedExileGen = Number.isSafeInteger(step.expectedExileGen)
    ? step.expectedExileGen
    : (Number.isSafeInteger(bound?.exileGen) ? bound.exileGen : undefined)
  if (exiledEntry && Number.isSafeInteger(expectedExileGen) && getExileGen(exiledEntry) !== expectedExileGen) {
    return undefined
  }
  const sourceId = step.source === 'source' ? ctx.stackObject.sourceCardId : step.source
  const exileSeat = ctx.seats.find((seat) => seat.exileCards?.some((card) => card.id === cardId))
  const card = exileSeat?.exileCards.find((item) => item.id === cardId)
  if (!exileSeat || !card || sourceId !== undefined && card.exiledWithCardId !== sourceId) return undefined
  const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exileSeat.id
  const destination = step.under === 'controller'
    ? ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId)
    : ctx.seats.find((seat) => seat.id === ownerSeatId)
  if (!destination) return step.error ?? `The owner of ${card.name} is no longer at the table.`
  const host = step.attachTo ? resolveObjects(ctx, step.attachTo)[0] : undefined
  if (step.attachTo) {
    if (!host) return undefined
    if (/\bAura\b/i.test(card.type_line ?? '') && !/\bEquipment\b/i.test(card.type_line ?? '')
      && !canAuraEnchantCreature(card, host, destination.id, ctx.seats, ctx.turnState)) {
      return undefined
    }
  }
  const error = returnExiledCardToBattlefield(ctx.seats, ctx.turnState, exileSeat, card, destination, step.tapped === true,
    ctx.events, step.plusOneCounters ?? 0, step.transformed === true, {
      ...(step.plusOneIfCreature ? { plusOneIfCreature: step.plusOneIfCreature } : {}),
      ...(step.loyaltyIfPlaneswalker ? { loyaltyIfPlaneswalker: step.loyaltyIfPlaneswalker } : {}),
    })
  if (!error && step.finalityCounter === true) {
    const returned = findBattlefieldCard(ctx.seats, card.id)
    if (returned) {
      returned.card.finalityCounters = (returned.card.finalityCounters ?? 0) + 1
      ctx.events.push({ type: 'counter-added', cardId: returned.card.id, seatId: destination.id, counterType: 'finality', amount: 1 })
    }
  }
  if (!error && host) {
    const returned = findBattlefieldCard(ctx.seats, card.id)
    if (returned) {
      attachEquipmentToTarget(ctx.seats, returned.card, host.card, ctx.events, ctx.turnState, ctx.stackObject,
        ctx.legacyInstruction ?? step)
      delete returned.card.invalidAuraAttachment
    }
  }
  if (!error && step.attacking === true) {
    const returned = findBattlefieldCard(ctx.seats, card.id)
    const opp = ctx.seats.find((s) => s.id !== destination.id && s.resumeToken && !s.isEliminated)
      ?? ctx.seats.find((s) => s.id !== destination.id && !s.isEliminated)
    if (returned && opp) {
      ctx.turnState.attackers ??= []
      if (!ctx.turnState.attackers.some((a) => a.cardId === returned.card.id)) {
        ctx.turnState.attackers.push({ cardId: returned.card.id, defenderSeatId: opp.id, blockerOrder: [] })
      }
    }
  }
  if (step.bind !== undefined) {
    const returned = !error ? findBattlefieldCard(ctx.seats, card.id) : null
    ctx.bindings[step.bind] = returned ? [{ cardId: returned.card.id, seatId: returned.seat.id }] : []
  }
  return error ? step.error ?? error : undefined
},
describe: () => 'return an exiled card to the battlefield',
})

// Exile each creature, then return it to the battlefield under the
// controller's control (a token stays exiled); with `underOwner`, under its
// owner's control ("exile target creature you control, then return that card
// to the battlefield under its owner's control"). Moved from the legacy
// `blinkTargetCreature` executor.
export const blink = defineOp({
  op: 'blink',
  fields: {
    objects: OBJECT_SET,
    underOwner: optional(boolean()),
    // RC1: "return it to the battlefield tapped" / "with a +1/+1 counter on it".
    tapped: optional(boolean()),
    plusOneCounters: optional(integer({ min: 1, max: 20 })),
    // TD3: "return it to the battlefield transformed".
    transformed: optional(literal(true)),
    // F3: bind each permanent that returned to the battlefield ([{ cardId, seatId }]): "If you do, ..."
    bind: optional(BINDING_NAME),
    // D1: "return it to the battlefield face down" (Shorecrasher Elemental).
    faceDown: optional(literal(true)),
  },
  execute(ctx, step) {
    if (step.bind) ctx.bindings[step.bind] = []
    const you = resolvePlayer(ctx, 'you')
    // T2-B5: exile all targets simultaneously first, then return all simultaneously (CR 603.6a / 614.12).
    // CR 731.3 / 731.3c: if an exiled permanent was a merged permanent, it separates into its individual component cards in exile
    // and each non-token component card returns to the battlefield as an independent permanent.
    const toReturn = []
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      const owner = ctx.seats.find((item) => item.id === ownerSeatId && !item.isEliminated)
      if (!owner) return step.error ?? 'The creature owner is no longer in the game.'
      const wasMerged = Array.isArray(card.mutateStack) && card.mutateStack.length > 0
      const componentSpecs = wasMerged
        ? card.mutateStack
          .filter((comp) => comp && comp.isToken !== true && typeof comp.id === 'string')
          .map((comp) => ({
            id: comp.id,
            ownerSeatId: Number.isSafeInteger(comp.ownerSeatId) ? comp.ownerSeatId : ownerSeatId,
          }))
        : [{ id: card.id, ownerSeatId }]
      const exiled = exilePermanentForRules(ctx.seats, ctx.turnState, card.id)
      if (!exiled) continue
      ctx.events.push(exiled.event)
      if (wasMerged) separateMergedCards(ctx.seats)
      for (const comp of componentSpecs) {
        const compOwner = ctx.seats.find((item) => item.id === comp.ownerSeatId && !item.isEliminated)
        if (!compOwner) continue
        const controller = step.underOwner === true ? compOwner : you
        if (!controller) return step.error ?? 'The controller returning the creature is no longer in the game.'
        const exiledCard = compOwner.exileCards?.find((item) => item.id === comp.id)
        if (!exiledCard || exiledCard.isToken === true) continue
        toReturn.push({ owner: compOwner, controller, exiledCard })
      }
    }
    for (const { owner, controller, exiledCard } of toReturn) {
      if (step.faceDown === true) {
        owner.exileCards.splice(owner.exileCards.indexOf(exiledCard), 1)
        owner.exileCount = owner.exileCards.length
        const permanent = putFaceDownCardOntoBattlefield(controller, exiledCard, 'morph', ctx.turnState)
        if (step.tapped === true) permanent.rotation = 90
        controller.battlefieldCount = controller.battlefieldCards.length
        ctx.events.push({ type: 'permanent-entered', cardId: permanent.id, seatId: controller.id,
          cardName: 'Face-down creature', typeLine: 'Creature' })
        continue
      }
      // 712.14a: a card that isn't transforming stays in exile.
      if (step.transformed && !isTransformingCard(exiledCard)) continue
      if (step.transformed) setTransformed(exiledCard, false)
      const error = returnExiledCardToBattlefield(ctx.seats, ctx.turnState, owner, exiledCard, controller, step.tapped === true,
        ctx.events, step.plusOneCounters ?? 0, step.transformed === true)
      if (error) return step.error ?? error
      if (step.bind) ctx.bindings[step.bind].push({ cardId: exiledCard.id, seatId: controller.id })
    }
    return undefined
  },
  describe: () => 'blink',
})

// Exile each permanent (the canonical exile from the battlefield).
export const exilePermanent = defineOp({
  op: 'exilePermanent',
  // O21E: `bind`: the exiled cards ([{ cardId, seatId }], the owner's seat), for a later step ("its owner may cast it").
  // `untilSourceLeaves`: "exile ... until this leaves the battlefield" (610.3c): nothing is exiled when the source has already left.
  fields: { objects: OBJECT_SET, linkToSource: optional(boolean()), untilSourceLeaves: optional(boolean()),
    returnOnLeave: optional(boolean()), faceDown: optional(boolean()), absolutelyRemovedForever: optional(boolean()), bind: optional(BINDING_NAME) },
  execute(ctx, step) {
    if (step.bind !== undefined) ctx.bindings[step.bind] = []
    if (step.untilSourceLeaves && !liveSourceEntry(ctx)) return undefined
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      // P6.3C: The Master, Multiplied — triggered abilities you control can't cause you to exile creature tokens you control.
      if (ctx.stackObject?.kind === 'triggeredAbility'
        && seat?.id === ctx.stackObject.controllerSeatId
        && card.isToken === true
        && /\bCreature\b/i.test(deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).typeLine)
        && (seat.battlefieldCards ?? []).some((p) =>
          cardHasRule(p, 'triggeredAbilitiesCantSacrificeOrExileCreatureTokens', ctx.seats, ctx.turnState) === true)) {
        continue
      }
      const exiled = exilePermanentForRules(ctx.seats, ctx.turnState, card.id)
      if (exiled) {
        if (step.bind !== undefined && card.isToken !== true) {
          ctx.bindings[step.bind].push({ cardId: card.id, seatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exiled.event?.seatId })
        }
        if (step.faceDown === true && card.isToken !== true) {
          const exiledCard = ctx.seats.flatMap((seat) => seat.exileCards ?? []).find((item) => item.id === card.id)
          if (exiledCard) exiledCard.faceDown = true
        }
        if (step.absolutelyRemovedForever === true && card.isToken !== true) {
          const exiledCard = ctx.seats.flatMap((seat) => seat.exileCards ?? []).find((item) => item.id === card.id)
          if (exiledCard) exiledCard.absolutelyRemovedForever = true
        }
        if (step.linkToSource && card.isToken !== true && typeof ctx.stackObject.sourceCardId === 'string') {
          const exiledCard = ctx.seats.flatMap((seat) => seat.exileCards ?? [])
            .find((item) => item.id === card.id)
          if (exiledCard) linkExiledCard(exiledCard, ctx.stackObject)
          if (step.returnOnLeave !== false) {
            const source = liveSourceEntry(ctx)?.card
            if (source) source.returnLinkedExileOnLeave = true
          }
        }
        ctx.events.push(exiled.event)
      }
    }
    return undefined
  },
  describe: () => 'exile',
})

// B24: collect evidence N as an effect (701.59a, "you may collect evidence 4"):
// the cards bound by `cardsFrom` (chosen from your graveyard) are exiled only if
// their total mana value is N or greater; otherwise nothing is exiled (the
// player didn't collect evidence). Binds the exiled cards (empty when none) and
// reports `evidence-collected` ("whenever you collect evidence").
export const collectEvidence = defineOp({
  op: 'collectEvidence',
  // `player`: who collects evidence (default you; "Ward—Collect evidence 4": the player who must pay).
  fields: { cardsFrom: BINDING_NAME, amount: QUANTITY, bind: optional(BINDING_NAME), player: optional(PLAYER_REF) },
  execute(ctx, step) {
    if (step.bind !== undefined) ctx.bindings[step.bind] = []
    const seat = step.player === undefined ? ctx.seats.find((candidate) => candidate.id === ctx.stackObject.controllerSeatId)
      : resolvePlayer(ctx, step.player)
    const bound = ctx.bindings[step.cardsFrom]
    const ids = new Set((Array.isArray(bound) ? bound : [bound]).map((entry) => entry?.cardId).filter((id) => typeof id === 'string'))
    const cards = (seat?.graveyardCards ?? []).filter((card) => ids.has(card.id))
    const amount = evaluateQuantity(ctx, step.amount)
    if (!seat || !cards.length || totalManaValue(cards) < Math.max(0, amount)) return undefined
    const exiled = []
    for (const card of cards) {
      const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: seat.id, targetSeatId: seat.id })
      if (moved.ok) exiled.push({ cardId: card.id, seatId: seat.id })
    }
    if (!exiled.length) return undefined
    if (step.bind !== undefined) ctx.bindings[step.bind] = exiled
    ctx.events.push({ type: 'evidence-collected', seatId: seat.id, amount, cardIds: exiled.map((entry) => entry.cardId) })
    return undefined
  },
  describe: () => 'collect evidence',
})

// B24: "It becomes foretold" (702.143): each bound card, already exiled face down, becomes foretold by its owner on this turn
// (cast on a later turn: rules-casting sourceZone 'foretell'). `costReduction`: "its foretell cost is its mana cost reduced by
// {N}" (the generic part goes down; a card without foretell may be cast this way); otherwise its own foretell cost.
export const becomeForetold = defineOp({
  op: 'becomeForetold',
  fields: { cardsFrom: BINDING_NAME, costReduction: optional(integer({ min: 0, max: 20 })) },
  execute(ctx, step) {
    const bound = ctx.bindings[step.cardsFrom]
    const ids = new Set((Array.isArray(bound) ? bound : [bound]).map((entry) => entry?.cardId).filter((id) => typeof id === 'string'))
    for (const seat of ctx.seats) {
      for (const card of seat.exileCards ?? []) {
        if (!ids.has(card.id) || card.isToken === true) continue
        card.faceDown = true
        card.isForetoldFaceDown = true
        card.foretoldTurnNumber = ctx.turnState.turnNumber
        card.foretoldBySeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
        if (step.costReduction !== undefined) card.foretoldCostReduction = step.costReduction
        else delete card.foretoldCostReduction
        // Not the foretell special action: no "whenever you foretell a card" (`card-became-foretold`).
        ctx.events.push({ type: 'card-became-foretold', cardId: card.id, seatId: card.foretoldBySeatId })
      }
    }
    return undefined
  },
  describe: () => 'it becomes foretold',
})

// B24: "<target card in your graveyard> gains escape until end of turn. The escape cost is equal to its mana cost plus exile
// N other cards from your graveyard" (rules-casting reads `graveyardEscapeGrant` this turn, engine/b24-exile-keywords.mjs).
export const grantEscape = defineOp({
  op: 'grantEscape',
  fields: { card: optional(string({ maxLength: 64 })), cardFrom: optional(BINDING_NAME), exileCount: integer({ min: 0, max: 20 }) },
  execute(ctx, step) {
    const bound = step.cardFrom === undefined ? null : [ctx.bindings[step.cardFrom]].flat()[0]
    const cardId = step.cardFrom === undefined ? step.card : bound?.cardId
    const card = ctx.seats.flatMap((seat) => seat.graveyardCards ?? []).find((entry) => entry.id === cardId)
    if (!card || card.isToken === true) return undefined
    card.graveyardEscapeGrant = { grantedAtTurnNumber: ctx.turnState.turnNumber, exileCount: step.exileCount }
    return undefined
  },
  describe: () => 'it gains escape until end of turn',
})

// B24: the cards that paid a cost part of this kind ("Exile a nonland card from your hand: Put four time counters on the
// exiled card"), as [{ cardId, seatId }] where each card is now (a card that has since left that zone is a new object, 400.7).
export const bindPaidCostCards = defineOp({
  op: 'bindPaidCostCards',
  fields: { kind: literal('exileFromHand', 'exileFromGraveyard', 'exilePermanent', 'sacrifice'), bind: BINDING_NAME },
  execute(ctx, step) {
    const paidIds = (ctx.stackObject?.paidCosts ?? []).filter((entry) => entry?.kind === step.kind)
      .flatMap((entry) => entry.cards ?? []).map((card) => card?.id).filter((id) => typeof id === 'string')
    const zoneField = step.kind === 'sacrifice' ? 'graveyardCards' : 'exileCards'
    ctx.bindings[step.bind] = paidIds.flatMap((cardId) => {
      const holder = ctx.seats.find((seat) => (seat[zoneField] ?? []).some((card) => card.id === cardId))
      const card = holder?.[zoneField]?.find((item) => item.id === cardId)
      return holder && card
        ? [{ cardId, seatId: holder.id, ...(step.kind === 'sacrifice' ? { exits: Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0 } : {}) }]
        : []
    })
    return undefined
  },
  describe: () => 'remember the cards paid for the cost',
})

// B24: "exile that spell instead of putting it into your graveyard as it resolves" (a spell on the stack, not a copy): only if it
// resolves (a countered spell goes to its graveyard). `plotted`: "if you do, it becomes plotted"; `counter`: "with a dream counter
// on it". Read by rules-spell-zones (engine/b24-exile-keywords.mjs applyExileAsResolves).
export const exileSpellAsResolves = defineOp({
  op: 'exileSpellAsResolves',
  fields: { stackObject: string({ maxLength: 64 }), plotted: optional(literal(true)), counter: optional(string({ maxLength: 40 })) },
  execute(ctx, step) {
    const spell = (ctx.turnState.stack ?? []).find((item) => item.id === step.stackObject && item.kind === 'spell')
    if (!spell || spell.spellCopy === true || !spell.cardSnapshot) return undefined
    // RV44: on the spell, not its card: the note ends if the spell is countered or leaves the stack another way (400.7).
    spell.exileAsResolves = { ...(step.plotted === true ? { plotted: true } : {}), ...(step.counter ? { counter: step.counter } : {}) }
    return undefined
  },
  describe: () => 'exile that spell as it resolves',
})

// --- Merged from exile-until-monarch.mjs ---
// A13 (round 44): "Exile target creature an opponent controls until an opponent becomes the monarch" (Palace Jailer): the
// permanents are exiled (the common battlefield exile and its event) and remember the player for whom the duration runs
// (`untilOpponentOfSeatBecomesMonarch`); engine/a13-additive.mjs returns them to the battlefield under their owners' control the
// moment one of that player's opponents becomes the monarch (610.3c: the end of a duration, not a triggered ability).
export const exileUntilOpponentBecomesMonarch = defineOp({
  op: 'exileUntilOpponentBecomesMonarch',
  fields: { objects: OBJECT_SET },
  execute(ctx, step) {
    if (opponentBecameMonarchSince(ctx.stackObject)) return undefined
    const controllerSeatId = ctx.stackObject.controllerSeatId
    for (const { card } of resolveObjects(ctx, step.objects)) {
      const exiled = exilePermanentForRules(ctx.seats, ctx.turnState, card.id)
      if (!exiled) continue
      ctx.events.push({ ...exiled.event, ...(typeof ctx.stackObject.sourceCardId === 'string' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}) })
      if (card.isToken === true) continue
      const inExile = ctx.seats.flatMap((seat) => seat.exileCards ?? []).find((entry) => entry.id === card.id)
      if (inExile) inExile.untilOpponentOfSeatBecomesMonarch = { seatId: controllerSeatId, exits: inExile.battlefieldExits ?? 0 }
    }
    return undefined
  },
  describe: () => 'exile until an opponent becomes the monarch',
})

// --- Merged from exiled-to-graveyard.mjs ---
// Moving bound cards: exiled cards into their owners' graveyards ("put a card an opponent owns from exile into that player's graveyard") and
// graveyard cards into their owners' hands ("return each card with the most votes to your hand").

// Each card bound by `cards` ([{ cardId, seatId }], from a chooseObjects step) that is still in exile goes into its owner's graveyard;
// `bind` keeps the cards that moved, so a later "if you do" can read them.
export const moveExiledCardsToGraveyard = defineOp({
  op: 'moveExiledCardsToGraveyard',
  fields: { cards: BINDING_NAME, bind: BINDING_NAME },
  execute(ctx, step) {
    const moved = []
    for (const { cardId } of Array.isArray(ctx.bindings[step.cards]) ? ctx.bindings[step.cards] : []) {
      const holder = ctx.seats.find((seat) => (seat.exileCards ?? []).some((card) => card.id === cardId))
      const card = holder?.exileCards.find((item) => item.id === cardId)
      if (!holder || !card) continue
      const owner = ctx.seats.find((seat) => seat.id === (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : holder.id))
      if (!owner) continue
      holder.exileCards.splice(holder.exileCards.indexOf(card), 1)
      holder.exileCount = holder.exileCards.length
      clearExileState(card)
      putCardIntoGraveyard(owner, card, { from: 'exile', seats: ctx.seats, turnState: ctx.turnState })
      ctx.events.push({ type: 'card-moved', cardId, from: 'exile', to: 'graveyard', seatId: owner.id })
      moved.push({ cardId, seatId: owner.id })
    }
    ctx.bindings[step.bind] = moved
    return undefined
  },
  describe: () => 'put exiled cards into their owners graveyards',
})

// Each card bound by `cards` that is still in a graveyard goes to its owner's hand.
export const returnBoundGraveyardCardsToHand = defineOp({
  op: 'returnBoundGraveyardCardsToHand',
  fields: { cards: BINDING_NAME },
  execute(ctx, step) {
    const raw = ctx.bindings[step.cards]
    const list = Array.isArray(raw) ? raw : (raw && typeof raw.cardId === 'string' ? [raw] : [])
    for (const { cardId } of list) {
      const holder = ctx.seats.find((seat) => (seat.graveyardCards ?? []).some((card) => card.id === cardId))
      const card = holder?.graveyardCards.find((item) => item.id === cardId)
      if (!holder || !card) continue
      const owner = ctx.seats.find((seat) => seat.id === (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : holder.id)) ?? holder
      const moved = moveCardToHand(ctx.seats, { id: cardId, sourceZone: 'graveyard', sourceSeatId: holder.id, targetSeatId: owner.id })
      if (!moved.ok) return step.error ?? moved.error
    }
    return undefined
  },
  describe: () => 'return bound graveyard cards to their owners hands',
})
