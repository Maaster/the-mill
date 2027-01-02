import { findBattlefieldCard } from '../../rules-characteristics.mjs'
import { putFaceDownCardOntoBattlefield, putPermanentCardOntoBattlefield } from '../../rules-permanents.mjs'
import { exileUntilSourceLeavesForRules, returnLinkedExileCards, returnLinkedExileToHandForRules } from '../../rules-state/rules-linked-exile.mjs'
import { moveCardToExile, moveCardToHand } from '../../table/card-movement.mjs'
import {
  clearExileState,
  linkExiledCard,
  MAY_LOOK,
  noteExiledCardMeta,
  noteExileEventOrigin,
  noteExileViewer,
  oneAmongPlayGroup,
} from '../exile-and-escape-helpers.mjs'
import { OBJECT_FILTER } from '../filters.mjs'
import { hiddenCardsOf, hideawayConditionHolds, landFaces } from '../hideaway.mjs'
import { CONDITION, evaluateQuantity, QUANTITY } from '../quantities.mjs'
import { randomInt } from '../random.mjs'
import { BINDING_NAME, liveSourceEntry, PLAYER_REF, resolvePlayer } from '../refs.mjs'
import { boolean, integer, json, literal, optional, string, union } from '../schema.mjs'
import { noteLandPlayedByEffect } from '../turn-history.mjs'
import { defineOp } from './define.mjs'
import { sourceObjectFields } from './effects.mjs'

// Exiling cards linked to a source, returning them, and play/cast
// permissions for exiled cards and spells.

// Exile the top card of the player's library, optionally linked to a card
// and face down.
export const exileFromLibrary = defineOp({
  op: 'exileFromLibrary',
  fields: {
    player: PLAYER_REF,
    linkTo: optional(string({ maxLength: 64 })),
    // Link the exiled card to the ability's source.
    linkToSource: optional(boolean()),
    faceDown: optional(boolean()),
    // RV44S: "you may look at it" / "you may look at cards exiled with <this>": otherwise nobody may look at it face down (406.3).
    mayLook: optional(literal(...MAY_LOOK)),
    exiledBy: optional(PLAYER_REF),
    // Exile up to this many cards, preserving their library order (B14: supports QUANTITY, e.g. X).
    amount: optional(QUANTITY),
    // B14: put a named counter on each exiled card in exile (collection, etc.).
    counter: optional(string({ maxLength: 40 })),
    // ZN5: every card of the library ("exile all cards from your library").
    all: optional(literal(true)),
    // F3 / D1: leave N cards on the bottom of the library ("exile all but the bottom N cards").
    leaveBottom: optional(integer({ min: 1, max: 100 })),
    // The event's reason.
    reason: optional(string({ maxLength: 40 })),
    // Bind the exiled card as { cardId, seatId } (null when the library is empty).
    bind: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
    // O12: bind every exiled card as a list of { cardId, seatId } (an empty list when none) instead of the last one ("the total mana value of those exiled cards").
    bindAll: optional(literal(true)),
    // P6.4B: append to an existing binding list (e.g. across a forEach over all players).
    append: optional(literal(true)),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat || !Array.isArray(seat.mainDeck)) return step.error ?? 'The target player\'s library is unavailable.'
    if (step.bind) {
      if (step.append === true) {
        if (!Array.isArray(ctx.bindings[step.bind])) ctx.bindings[step.bind] = []
      } else {
        ctx.bindings[step.bind] = step.bindAll === true ? [] : null
      }
    }
    const count = step.amount === undefined ? 1 : Math.min(100, Math.max(0, evaluateQuantity(ctx, step.amount)))
    const cards = step.leaveBottom !== undefined ? seat.mainDeck.slice(step.leaveBottom)
      : step.all ? [...seat.mainDeck] : count > 0 ? seat.mainDeck.slice(Math.max(0, seat.mainDeck.length - count)) : []
    seat.exileCards ??= []
    const linkTo = step.linkTo ?? (step.linkToSource ? ctx.stackObject.sourceCardId : undefined)
    for (const card of cards) {
      const moved = moveCardToExile(ctx.seats, {
        id: card.id, sourceZone: 'library', sourceSeatId: seat.id, targetSeatId: seat.id,
      })
      if (!moved.ok) return step.error ?? moved.error
      card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      const exilerSeatId = step.exiledBy !== undefined ? (resolvePlayer(ctx, step.exiledBy)?.id ?? ctx.stackObject.controllerSeatId) : ctx.stackObject.controllerSeatId
      noteExiledCardMeta(card, { exiledBySeatId: exilerSeatId, exiledTurnNumber: ctx.turnState.turnNumber })
      if (typeof step.counter === 'string' && step.counter) {
        card.counters ??= {}
        card.counters[step.counter] = (card.counters[step.counter] ?? 0) + 1
      }
      if (step.bind && (step.bindAll === true || step.append === true)) ctx.bindings[step.bind].push({ cardId: card.id, seatId: seat.id })
      else if (step.bind) ctx.bindings[step.bind] = { cardId: card.id, seatId: seat.id }
      if (typeof linkTo === 'string') linkExiledCard(card, ctx.stackObject, linkTo)
      if (step.faceDown) card.faceDown = true
      if (step.mayLook) noteExileViewer(card, exilerSeatId, step.mayLook)
      const exileEvt = noteExileEventOrigin({ type: 'card-exiled', seatId: seat.id, cardId: card.id, cardName: card.name,
        ...(step.reason === 'artifact-zone-action' && typeof linkTo === 'string'
          ? { sourceCardId: linkTo } : {}),
        ...(step.reason === 'artifact-zone-action' ? { faceDown: step.faceDown === true } : {}),
        reason: step.reason ?? 'effect' }, 'library')
      Object.defineProperty(exileEvt, 'exiledBySeatId', { value: exilerSeatId, enumerable: false, configurable: true })
      ctx.events.push(exileEvt)
    }
    return undefined
  },
  describe: () => 'exile the top card of a library',
})

// Exile one selected card from a player's hand, optionally linking it to the
// resolving source. The card's owner holds the resulting exile card.
export const exileHandCard = defineOp({
  op: 'exileHandCard',
  // `card`, or `cardFrom`: a binding holding { cardId } (a chosen card).
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    linkToSource: optional(boolean()),
    faceDown: optional(boolean()),
    mayLook: optional(literal(...MAY_LOOK)),
    imprintSource: optional(boolean()),
    recordTypeLine: optional(boolean()),
    reason: optional(string({ maxLength: 50 })),
    // EB2: "exile that card until <this> leaves the battlefield": linked to
    // the source, back to its owner's hand when the source leaves (610.3).
    // Nothing is exiled if the source has already left (610.3c).
    untilSourceLeaves: optional(boolean()),
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    if (step.bind) ctx.bindings[step.bind] = []
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    const cardId = step.cardFrom !== undefined ? (Array.isArray(bound) ? bound[0] : bound)?.cardId : step.card
    if (typeof cardId !== 'string') return undefined
    // 400.7: not a source that left and returned.
    const leavingSource = step.untilSourceLeaves === true ? liveSourceEntry(ctx) : null
    if (step.untilSourceLeaves === true && !leavingSource) return undefined
    const holder = ctx.seats.find((seat) => seat.handCards?.some((card) => card.id === cardId))
    const card = holder?.handCards.find((item) => item.id === cardId)
    if (!holder || !card) return undefined
    const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : holder.id
    const moved = moveCardToExile(ctx.seats, {
      id: card.id, sourceZone: 'hand', sourceSeatId: holder.id, targetSeatId: ownerSeatId,
    })
    if (!moved.ok) return step.error ?? moved.error
    noteExiledCardMeta(card, { exiledBySeatId: ctx.stackObject.controllerSeatId, exiledTurnNumber: ctx.turnState.turnNumber })
    if (step.bind) ctx.bindings[step.bind].push({ cardId: card.id, seatId: ownerSeatId })
    if (step.linkToSource && typeof ctx.stackObject.sourceCardId === 'string') {
      linkExiledCard(card, ctx.stackObject)
    }
    if (leavingSource) {
      card.exiledWithCardId = leavingSource.card.id
      card.linkedExileReturnZone = 'hand'
      leavingSource.card.returnLinkedExileOnLeave = true
    }
    if (step.faceDown === true) card.faceDown = true
    if (step.mayLook) noteExileViewer(card, ctx.stackObject.controllerSeatId, step.mayLook)
    if (step.imprintSource === true) {
      const source = ctx.seats.flatMap((seat) => seat.battlefieldCards ?? [])
        .find((item) => item.id === ctx.stackObject.sourceCardId)
      if (source) source.imprintedCardId = card.id
      if (source && step.recordTypeLine === true) source.imprintedCardTypeLine = card.type_line ?? ''
    }
    ctx.events.push(noteExileEventOrigin({ type: 'card-exiled', seatId: holder.id, cardId: card.id, cardName: card.name,
      ...(step.reason ? { sourceCardId: ctx.stackObject.sourceCardId, faceDown: false, reason: step.reason } : {}) }, 'hand'))
    return undefined
  },
  describe: () => 'exile a hand card',
})

// Exile a creature (or artifact, with `allowArtifact`; any permanent, with
// `anyPermanent`) until the source leaves the battlefield. With
// `returnOthers`, cards already exiled with the source return. Nothing is
// exiled if the source has already left.
export const exileUntilSourceLeaves = defineOp({
  op: 'exileUntilSourceLeaves',
  fields: {
    card: optional(string({ maxLength: 64 })),
    // U1: `cardFrom`: a binding holding { cardId } ("exile that creature": the creature a forEach is on, a chosen card).
    cardFrom: optional(BINDING_NAME),
    allowArtifact: optional(boolean()),
    anyPermanent: optional(boolean()),
    returnOthers: optional(boolean()),
    fromHand: optional(literal(true)),
    // P6.2A: exile until a target permanent other than the source leaves (Calix, Destiny's Hand).
    untilCard: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const bound = step.cardFrom === undefined ? undefined : [ctx.bindings[step.cardFrom]].flat()[0]
    const targetCardId = step.cardFrom === undefined ? step.card : bound?.cardId
    if (typeof targetCardId !== 'string') return step.cardFrom === undefined ? 'Say which card to exile.' : undefined
    if (step.fromHand === true) {
      const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
      if (!source) return undefined
      const holder = ctx.seats.find((seat) => (seat.handCards ?? []).some((c) => c.id === targetCardId))
      const card = holder?.handCards?.find((c) => c.id === targetCardId)
      if (!holder || !card) return undefined
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : holder.id
      card.ownerSeatId = ownerSeatId
      source.returnLinkedExileOnLeave = true
      card.linkedExileReturnZone = 'hand'
      linkExiledCard(card, ctx.stackObject)
      const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'hand', sourceSeatId: holder.id, targetSeatId: ownerSeatId })
      if (!moved.ok) return step.error ?? moved.error
      ctx.events.push({ type: 'card-exiled', seatId: holder.id, cardId: card.id, sourceCardId: source.id })
      return undefined
    }
    const error = exileUntilSourceLeavesForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
      targetCardId,
      ...(step.untilCard ? { untilCardId: step.untilCard } : {}),
      ...(step.allowArtifact ? { allowArtifact: true } : {}),
      ...(step.anyPermanent ? { anyPermanent: true } : {}),
      ...(step.returnOthers ? { returnOtherLinkedExileCardsWhenSuccessful: true } : {}),
    }, ctx.events)
    return error ? step.error ?? error : undefined
  },
  describe: () => 'exile until the source leaves',
})

// Return the first card (or every card, with `all`) exiled with `source` to
// its owner's hand.
export const returnLinkedExileToHand = defineOp({
  op: 'returnLinkedExileToHand',
  fields: {
    source: string({ maxLength: 64 }),
    all: optional(boolean()),
    card: optional(string({ maxLength: 64 })),
    // V2B: the card exiled face down by the source's Hideaway ("put the exiled card into its owner's hand" when a Hideaway permanent leaves).
    hideaway: optional(literal(true)),
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const eventsBefore = ctx.events.length
    const finishBind = () => {
      if (step.bind !== undefined) {
        ctx.bindings[step.bind] = ctx.events.slice(eventsBefore)
          .filter((event) => event?.type === 'card-returned-to-hand' && typeof event.cardId === 'string')
          .map((event) => ({ cardId: event.cardId, seatId: event.seatId }))
      }
    }
    if (step.hideaway) {
      for (const { seat, card } of hiddenCardsOf(ctx)) {
        const owner = ctx.seats.find((candidate) => candidate.id === (card.ownerSeatId ?? seat.id)) ?? seat
        const moved = moveCardToHand(ctx.seats, { id: card.id, targetSeatId: owner.id, sourceZone: 'exile', sourceSeatId: seat.id })
        if (!moved.ok) return step.error ?? moved.error
        clearExileState(card)
        ctx.events.push({ type: 'card-returned-to-hand', seatId: owner.id, cardId: card.id })
      }
      return undefined
    }
    if (step.card !== undefined) {
      const sourceId = step.source === 'source' ? ctx.stackObject.sourceCardId : step.source
      const cardId = step.card === 'targetCard' ? ctx.stackObject.targetCardId
    : step.card === 'source' ? ctx.stackObject.sourceCardId : step.card
      const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId
        && !seat.isEliminated)
      const entry = ctx.seats.flatMap((seat) => (seat.exileCards ?? [])
        .map((card) => ({ seat, card })))
        .find(({ card }) => card.id === cardId && card.exiledWithCardId === sourceId)
      if (!controller || !entry || (entry.card.ownerSeatId ?? entry.seat.id) !== controller.id) return undefined
      const moved = moveCardToHand(ctx.seats, { id: entry.card.id, targetSeatId: controller.id })
      if (!moved.ok) return step.error ?? moved.error
      delete entry.card.exiledWithCardId
      delete entry.card.airbendCastPermission
      delete entry.card.faceDown
      ctx.events.push({ type: 'card-returned-to-hand', seatId: controller.id, cardId: entry.card.id })
      return undefined
    }
    const sourceId = step.source === 'source' ? ctx.stackObject.sourceCardId : step.source
    const error = returnLinkedExileToHandForRules(ctx.seats, sourceId, step.all === true, ctx.events, ctx.stackObject)
    finishBind()
    return error ? step.error ?? error : undefined
  },
  describe: () => 'return exiled cards to hand',
})

// O13R: "return target exiled card ... you own to your hand": a card in exile, found by id (a target slot), goes to its owner's hand
// when the resolving object's controller owns it. A card that is no longer in exile does nothing.
export const returnExiledCardToHand = defineOp({
  op: 'returnExiledCardToHand',
  fields: { card: optional(string({ maxLength: 64 })), cardsFrom: optional(BINDING_NAME) },
  execute(ctx, step) {
    if (step.cardsFrom !== undefined) {
      for (const entry of [ctx.bindings[step.cardsFrom] ?? []].flat()) {
        const cardId = entry?.cardId ?? entry?.value
        if (typeof cardId !== 'string') continue
        const holder = ctx.seats.find((seat) => (seat.exileCards ?? []).some((card) => card.id === cardId))
        const card = holder?.exileCards.find((item) => item.id === cardId)
        if (!holder || !card) continue
        const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : holder.id
        delete card.faceDown
        delete card.exiledWithCardId
        const moved = moveCardToHand(ctx.seats, { id: cardId, targetSeatId: ownerSeatId, sourceZone: 'exile', sourceSeatId: holder.id })
        if (!moved.ok) return step.error ?? moved.error
        ctx.events.push({ type: 'card-returned-to-hand', seatId: ownerSeatId, cardId })
      }
      return undefined
    }
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const owner = ctx.seats.find((seat) => (seat.exileCards ?? []).some((card) => card.id === step.card))
    if (!owner || owner.id !== controllerSeatId) return undefined
    const moved = moveCardToHand(ctx.seats, { id: step.card, targetSeatId: owner.id, sourceZone: 'exile', sourceSeatId: owner.id })
    if (!moved.ok) return step.error ?? moved.error
    ctx.events.push({ type: 'card-returned-to-hand', seatId: owner.id, cardId: step.card })
    return undefined
  },
  describe: () => 'return an exiled card to hand',
})

// RV45: "you may play the exiled card without paying its mana cost" of a Hideaway permanent (engine/hideaway.mjs): its controller plays
// the card now, while the ability resolves (608.2g). `castOnly`: "you may cast the exiled card". `bind`: the cards that were played.
// (The frozen definitions have the fields `source` and `duration` of the permission this once granted; only 'source' is meant.)
export const grantHideawayPlay = defineOp({
  op: 'grantHideawayPlay',
  fields: {
    source: string({ maxLength: 64 }),
    duration: optional(literal('endOfCurrentTurn')),
    castOnly: optional(literal(true)),
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const bind = step.bind ?? 'hiddenPlayed'
    ctx.bindings[bind] = []
    if (!hideawayConditionHolds(ctx)) return undefined
    const branch = hiddenCardsOf(ctx).flatMap(({ seat, card }, index) => {
      const faces = step.castOnly === true ? [] : landFaces(card)
      const entry = `hidden${index}`
      ctx.bindings[entry] = [{ cardId: card.id, seatId: seat.id }]
      return [
        ...faces.map((face) => ({ do: 'if', condition: { all: [{ fact: 'canPlayLand' }, { cardIn: { card: card.id, zone: 'exile' } }] }, then: [
          { do: 'may', chooser: 'you', prompt: 'Play the exiled card as a land?', yesLabel: 'Play it', noLabel: 'Decline',
            then: [{ op: 'playExiledLand', cardFrom: entry, bind, ...(face === undefined ? {} : { faceIndex: face }) }] }] })),
        { do: 'offerCast', chooser: 'you', cardsFrom: entry, cast: { free: true }, bind,
          prompt: 'You may cast the exiled card without paying its mana cost.' },
      ]
    })
    return branch.length > 0 ? { branch } : undefined
  },
  describe: () => 'play the hidden card',
})

// RV45: the resolving object's controller plays a land card from exile (the first card bound by `cardFrom`), whoever's exile it is in;
// with `faceIndex`, that face of a modal double-faced card (712.8b).
export const playExiledLand = defineOp({
  op: 'playExiledLand',
  fields: { cardFrom: BINDING_NAME, faceIndex: optional(integer({ min: 0, max: 1 })), bind: optional(BINDING_NAME) },
  execute(ctx, step) {
    const player = resolvePlayer(ctx, 'you')
    const cardId = [ctx.bindings[step.cardFrom]].flat()[0]?.cardId
    const holder = ctx.seats.find((seat) => (seat.exileCards ?? []).some((card) => card.id === cardId))
    if (!player || !holder) return undefined
    const index = holder.exileCards.findIndex((card) => card.id === cardId)
    const card = holder.exileCards[index]
    holder.exileCards.splice(index, 1)
    card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : holder.id
    const events = []
    const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, player, card, events, 'exile')
    if (!entered.ok) return step.error ?? entered.error
    if (!entered.entered) {
      holder.exileCards.splice(index, 0, card)
      return undefined
    }
    holder.exileCount = holder.exileCards.length
    clearExileState(card)
    if (step.faceIndex === 1) {
      card.isTransformed = true
      for (const event of events) {
        if (event.type === 'permanent-entered') Object.assign(event, { name: card.card_faces[1].name, typeLine: card.card_faces[1].type_line })
      }
    }
    ctx.events.push(...events)
    noteLandPlayedByEffect(ctx, player, card, 'exile')
    if (step.bind !== undefined) ctx.bindings[step.bind] = [...(ctx.bindings[step.bind] ?? []), { cardId, seatId: player.id }]
    return undefined
  },
  describe: () => 'play a land card from exile',
})

// Grant the resolving source's controller permission to play one linked
// exiled card for the current turn.
export const grantLinkedExilePlayPermission = defineOp({
  op: 'grantLinkedExilePlayPermission',
  fields: {
    card: optional(string({ maxLength: 64 })), cardFrom: optional(string({ maxLength: 40 })),
    source: string({ maxLength: 64 }),
    player: optional(PLAYER_REF), holder: optional(PLAYER_REF),
    linked: optional(boolean()),
    random: optional(boolean()),
    all: optional(boolean()), creatureOnly: optional(boolean()), maxCasts: optional(integer({ min: 1, max: 99 })),
    filterCreatures: optional(boolean()),
    duration: optional(literal('endOfCurrentTurn', 'game', 'beginningOfNextTurn')),
    expiresAtTurnSeat: optional(PLAYER_REF), free: optional(boolean()),
    // B1: permission kind ('play' default, or 'castNonland'/'castNoncreature') and anyColorMana (King Narfi's Betrayal).
    permission: optional(literal('play', 'castNonland', 'castNoncreature')),
    anyColorMana: optional(boolean()),
    recordCardPermission: optional(json({ maxLength: 1000 })),
    ownedByControllerOnly: optional(boolean()),
  },
  execute(ctx, step) {
    const sourceId = step.source === 'source' ? ctx.stackObject.sourceCardId : step.source
    const permissionController = step.player === undefined ? null : resolvePlayer(ctx, step.player)
    const holder = step.holder === undefined ? null : resolvePlayer(ctx, step.holder)
    if (step.player !== undefined && !permissionController || step.holder !== undefined && !holder) return undefined
    const binding = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    const cardId = step.cardFrom === undefined ? step.card : (Array.isArray(binding) ? binding[0] : binding)?.cardId
    let cards = ctx.seats.flatMap((seat) => seat.exileCards ?? [])
      .filter((item) => (step.linked === false || item.exiledWithCardId === sourceId)
        && (step.all === true || step.random === true || item.id === cardId)
        && (!holder || (item.ownerSeatId ?? ctx.seats.find((seat) => seat.exileCards?.includes(item))?.id) === holder.id)
        && (step.creatureOnly !== true && step.filterCreatures !== true
          || /\bCreature\b/i.test(item.type_line ?? ''))
        && (step.ownedByControllerOnly !== true
          || (item.ownerSeatId ?? ctx.seats.find((seat) => seat.exileCards?.includes(item))?.id)
            === ctx.stackObject.controllerSeatId))
    if (step.random === true && cards.length > 0) cards = [cards[randomInt(cards.length)]]
    else cards = cards.slice(0, step.all === true ? 100 : 1)
    for (const card of cards) {
      const exileOwner = ctx.seats.find((seat) => seat.exileCards?.includes(card))
      const permissionControllerId = permissionController?.id ?? ctx.stackObject.controllerSeatId
      card.landImpulsePermission = {
      controllerSeatId: permissionControllerId,
      sourceCardId: sourceId, kind: step.permission ?? 'play', duration: step.duration ?? 'endOfCurrentTurn',
      grantedAtTurnNumber: ctx.turnState.turnNumber,
      ...(step.expiresAtTurnSeat !== undefined
        ? { expiresAtTurnSeatId: resolvePlayer(ctx, step.expiresAtTurnSeat)?.id } : {}),
      ...(step.creatureOnly ? { creatureOnly: true } : {}),
      ...(step.maxCasts ? { maxCasts: step.maxCasts, castGroup: `${ctx.stackObject.id ?? sourceId}:${ctx.turnState.turnNumber}` } : {}),
      ...(step.free ? { free: true } : {}),
      ...(step.anyColorMana === true ? { anyColorMana: true } : {}),
      }
      if (step.recordCardPermission && exileOwner) {
        card[step.recordCardPermission.field] = {
          controllerSeatId: step.recordCardPermission.controller === 'owner'
            ? (card.ownerSeatId ?? exileOwner.id) : permissionControllerId,
          sourceCardId: sourceId,
          duration: step.recordCardPermission.duration,
          turnNumber: step.recordCardPermission.currentTurn === true ? ctx.turnState.turnNumber : undefined,
        }
      }
    }
    return undefined
  },
  describe: () => 'grant permission to play a linked exiled card',
})

// MP1: "You may play that card / those cards <duration>" for cards an earlier
// step of the same ability exiled and bound (`cardsFrom`). Only cards still in
// exile get the permission; it belongs to the resolving object's controller.
// `castNonland`: "you may cast it" for a card that may be a land; `free`:
// "without paying its mana cost".
// MP2: `duration` 'game' ("for as long as it remains exiled": the permission
// is on the card and leaves with it) and 'whileYouControlSource' ("for as long
// as you control <source>"); `anyColorMana` / `anyTypeMana`: "you may spend
// mana as though it were mana of any color / type to cast it".
export const grantPlayPermission = defineOp({
  op: 'grantPlayPermission',
  fields: {
    cardsFrom: optional(BINDING_NAME),
    // A12: or one card by id (a target slot: "choose target card exiled with this ... you may cast that card this turn").
    card: optional(string({ maxLength: 64 })),
    permission: literal('play', 'castNonland', 'castNoncreature'),
    duration: literal('endOfCurrentTurn', 'endOfNextTurn', 'duringYourNextTurn', 'untilYourNextEndStep', 'game', 'whileYouControlSource', 'whileSourceOnBattlefield'),
    free: optional(boolean()),
    anyColorMana: optional(boolean()),
    anyTypeMana: optional(boolean()),
    colorlessAsAnyColor: optional(boolean()),
    // T4A: "if that spell would be put into a graveyard, exile it instead" (rules-casting.mjs reads it for a spell cast with the permission).
    exileInstead: optional(boolean()),
    // A12: "if that spell would be put into a graveyard, put it on the bottom of its owner's library instead".
    libraryBottomInstead: optional(literal(true)),
    // O21E / B1: the player who may cast the cards ("its owner may cast it"), instead of the ability's controller.
    // 'cardOwner': each exiled card's own owner (Extraordinary Journey).
    permissionController: optional(union(PLAYER_REF, literal('cardOwner'))),
    // B1: condition checked when attempting to play/cast the card (Null Summoner threshold, etc.).
    condition: optional(CONDITION),
    // V11: "it becomes plotted" (702.170): a free cast as a sorcery on a later turn (rules-casting.mjs reads `plotted`).
    plotted: optional(literal(true)),
    // B14A: "you may play one of those cards": playing one ends the others' permissions (engine/exile-play-groups.mjs).
    oneAmong: optional(literal(true)),
    // B14: additional generic cost for spells cast this way (Lightstall Inquisitor), lands played this way enter tapped,
    // conditional free cast (`freeIf`, Nahiri), undaunted cost reduction (Durnan).
    additionalGenericCost: optional(integer({ min: 1, max: 20 })),
    genericCostReduction: optional(integer({ min: 1, max: 20 })),
    landEntersTapped: optional(literal(true)),
    freeIf: optional(OBJECT_FILTER),
    grantUndaunted: optional(literal(true)),
    // P6.3E: Hama, the Bloodbender — cast by waterbending {X} where X is mana value instead of mana cost.
    waterbendManaValueCost: optional(literal(true)),
    // P6.4B: Nashi, Moon Sage's Scion — cast paying life equal to mana value instead of mana cost.
    payLifeEqualToManaValue: optional(literal(true)),
  },
  execute(ctx, step) {
    const bound = step.cardsFrom === undefined ? [] : ctx.bindings[step.cardsFrom]
    const ids = new Set([...(Array.isArray(bound) ? bound : [bound]).map((entry) => entry?.cardId), step.card].filter((id) => typeof id === 'string'))
    const perCardOwner = step.permissionController === 'cardOwner'
    const holder = step.permissionController === undefined || perCardOwner ? null : resolvePlayer(ctx, step.permissionController)
    if (step.permissionController !== undefined && !perCardOwner && !holder) return undefined
    for (const seat of ctx.seats) {
      for (const card of seat.exileCards ?? []) {
        if (!ids.has(card.id)) continue
        const controllerSeatId = perCardOwner
          ? (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id)
          : (holder?.id ?? ctx.stackObject.controllerSeatId)
        card.landImpulsePermission = {
          controllerSeatId,
          sourceCardId: ctx.stackObject.sourceCardId ?? '',
          kind: step.permission,
          duration: step.duration,
          ...sourceObjectFields(ctx, { duration: step.duration, sourceCardId: ctx.stackObject.sourceCardId }),
          ...(step.free === true ? { free: true } : {}),
          // MP2: normal mana pays for a lasting permission (rules-casting's unbounded check).
          ...(step.duration === 'game' ? { allowNormalMana: true } : {}),
          ...(step.anyColorMana === true ? { anyColorMana: true } : {}),
          ...(step.anyTypeMana === true ? { anyTypeMana: true } : {}),
          ...(step.colorlessAsAnyColor === true ? { colorlessAsAnyColor: true } : {}),
          ...(step.exileInstead === true ? { exileInstead: true } : {}),
          ...(step.libraryBottomInstead === true ? { libraryBottomInstead: true } : {}),
          ...(step.condition !== undefined ? { condition: structuredClone(step.condition) } : {}),
          ...(step.plotted === true ? { plotted: true } : {}),
          ...(step.oneAmong === true ? { oneAmongGroup: oneAmongPlayGroup(ctx) } : {}),
          ...(step.additionalGenericCost !== undefined ? { additionalGenericCost: step.additionalGenericCost } : {}),
          ...(step.genericCostReduction !== undefined ? { genericCostReduction: step.genericCostReduction } : {}),
          ...(step.landEntersTapped === true ? { landEntersTapped: true } : {}),
          ...(step.freeIf !== undefined ? { freeIf: structuredClone(step.freeIf) } : {}),
          ...(step.grantUndaunted === true ? { grantUndaunted: true } : {}),
          ...(step.waterbendManaValueCost === true ? { waterbendManaValueCost: true, allowNormalMana: true } : {}),
          ...(step.payLifeEqualToManaValue === true ? { payLifeEqualToManaValue: true, free: true } : {}),
          grantedAtTurnNumber: ctx.turnState.turnNumber,
          ...(step.duration === 'untilYourNextEndStep' ? endStepGrant(ctx, controllerSeatId) : {}),
        }
        // B24: "when this card becomes plotted".
        if (step.plotted === true) ctx.events.push({ type: 'card-plotted', cardId: card.id, seatId: controllerSeatId })
      }
    }
    return undefined
  },
  describe: (step) => ['castNonland', 'castNoncreature'].includes(step.permission)
    ? 'you may cast the exiled cards' : 'you may play the exiled cards',
})

// The controller may cast spells of `scope` with an extra permission (from a
// player's graveyard, or spending mana as though it were any color).
export const grantCastingPermission = defineOp({
  op: 'grantCastingPermission',
  fields: {
    scope: literal('allNonlandSpells', 'creatureSpells'),
    duration: literal('endOfCurrentTurn', 'game'),
    graveyardSeatId: optional(integer()),
    anyColorMana: optional(boolean()),
  },
  execute(ctx, step) {
    ctx.turnState.spellCastingPermissions ??= []
    ctx.turnState.spellCastingPermissions.push({
      controllerSeatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId ?? '',
      scope: step.scope,
      duration: step.duration,
      grantedAtTurnNumber: ctx.turnState.turnNumber,
      ...(step.graveyardSeatId !== undefined ? { graveyardSeatId: step.graveyardSeatId } : {}),
      ...(step.anyColorMana ? { anyColorMana: true } : {}),
    })
    return undefined
  },
  describe: () => 'grant a casting permission',
})

// Return the cards exiled with `source` to the battlefield, under their
// owners' control or the controller's, optionally only creature cards and
// tapped. Uses the canonical linked-exile return.
export const returnLinkedExile = defineOp({
  op: 'returnLinkedExile',
  fields: {
    source: string({ maxLength: 64 }),
    under: literal('owner', 'controller'),
    markSourceForLinkedExile: optional(boolean()),
    creaturesOnly: optional(boolean()),
    tapped: optional(boolean()),
    faceDown: optional(literal(true)),
    cyberman: optional(literal(true)),
    tokenLinked: optional(literal(true)),
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    // `source`: a card id, or 'source' (the resolving object's source).
    const sourceId = step.source === 'source' ? ctx.stackObject.sourceCardId : step.source
    if (step.tokenLinked === true) {
      const source = findBattlefieldCard(ctx.seats, sourceId)?.card
        ?? (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === sourceId)?.card
      const linkedIds = Array.isArray(source?.linkedExiledCardIds) ? source.linkedExiledCardIds : []
      if (linkedIds.length === 0) return undefined
      const controller = resolvePlayer(ctx, 'you')
      for (const cardId of linkedIds) {
        const holder = ctx.seats.find((seat) => (seat.exileCards ?? []).some((c) => c.id === cardId))
        const card = holder?.exileCards?.find((c) => c.id === cardId)
        if (!holder || !card) continue
        const targetSeat = step.under === 'owner'
          ? (ctx.seats.find((s) => s.id === (card.ownerSeatId ?? holder.id)) ?? controller)
          : controller
        if (!targetSeat || targetSeat.isEliminated) continue
        holder.exileCards.splice(holder.exileCards.indexOf(card), 1)
        holder.exileCount = holder.exileCards.length
        clearExileState(card)
        const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, targetSeat, card, ctx.events, 'exile')
        if (entered.ok && entered.entered && step.tapped === true) card.rotation = 90
      }
      return undefined
    }
    if (step.faceDown === true) {
      const controller = resolvePlayer(ctx, 'you')
      if (!controller || controller.isEliminated) return undefined
      const matching = []
      for (const seat of ctx.seats) {
        for (const card of [...(seat.exileCards ?? [])]) {
          if (card.exiledWithCardId !== sourceId) continue
          if (step.creaturesOnly === true && !/\bCreature\b/i.test((card.type_line ?? '').split('//', 1)[0])) continue
          matching.push({ holder: seat, card })
        }
      }
      const entered = []
      for (const { holder, card } of matching) {
        const idx = holder.exileCards.indexOf(card)
        if (idx < 0) continue
        holder.exileCards.splice(idx, 1)
        holder.exileCount = holder.exileCards.length
        clearExileState(card)
        const permanent = putFaceDownCardOntoBattlefield(controller, card, 'morph', ctx.turnState)
        if (step.cyberman === true) permanent.isCybershipCybermanFaceDown = true
        if (step.tapped === true) permanent.rotation = 90
        controller.battlefieldCount = controller.battlefieldCards.length
        ctx.events.push({ type: 'permanent-entered', cardId: permanent.id, seatId: controller.id,
          cardName: step.cyberman === true ? 'Face-down Cyberman' : 'Face-down creature',
          typeLine: step.cyberman === true ? 'Artifact Creature — Cyberman' : 'Creature', enteredFaceDown: true })
        entered.push({ cardId: permanent.id, seatId: controller.id })
      }
      if (step.bind !== undefined) ctx.bindings[step.bind] = entered
      return undefined
    }
    if (step.markSourceForLinkedExile) {
      const source = ctx.seats.flatMap((seat) => seat.battlefieldCards ?? [])
        .find((card) => card.id === sourceId)
      if (source) source.returnLinkedExileOnLeave = true
    }
    const eventsBefore = ctx.events.length
    const error = returnLinkedExileCards(ctx.seats, ctx.turnState, sourceId, ctx.stackObject.controllerSeatId,
      ctx.events, undefined, step.under === 'owner', step.creaturesOnly === true, false, step.tapped === true,
      undefined, step.under === 'controller', ctx.stackObject)
    if (step.bind) {
      ctx.bindings[step.bind] = ctx.events.slice(eventsBefore)
        .filter((event) => event?.type === 'permanent-entered' && typeof event.cardId === 'string')
        .map((event) => {
          const entry = findBattlefieldCard(ctx.seats, event.cardId)
          return { cardId: event.cardId, seatId: entry?.seat.id ?? event.seatId, exits: entry?.card.battlefieldExits ?? 0 }
        })
    }
    return error ? step.error ?? error : undefined
  },
  describe: () => 'return exiled cards to the battlefield',
})

export * from './exile-impulse-and-play.mjs'
