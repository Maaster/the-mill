import { moveCardToExile, moveCardToHand } from '../../table/card-movement.mjs'
import { putCardIntoGraveyard } from '../../rules-state/graveyard-moves.mjs'
import { putFaceDownCardOntoBattlefield, returnArtifactFromGraveyardForRules, returnGraveyardCardTappedForRules } from '../../rules-permanents.mjs'
import { shuffleCards, shuffleLibraryForEffect } from '../../table/library-actions.mjs'
import { changeLifeTotalForRules } from '../../rules-state.mjs'
import { isBattlefieldEntryProhibitedFromZone } from '../../card-rules.mjs'
import { ENTRY_COUNTER_TYPES, moveChosenGraveyardCardForRules, returnCreatureFromGraveyardForRules, returnCreaturesFromGraveyardForRules, returnGraveyardCardToHandForRules, returnGraveyardPermanentToBattlefield } from '../../rules-state/rules-graveyard-returns.mjs'
import { moveGraveyardCardForRules } from '../../rules-state/rules-zone-moves.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, PLAYER_SET, bindEnteredPermanent, resolveObjects, resolvePlayer, resolvePlayers } from '../refs.mjs'
import { attachEnteredFromGraveyard, graveyardCardById, mayEnterAttachedFromGraveyard } from '../auras.mjs'
import { OBJECT_FILTER, matchesObject } from '../filters.mjs'
import { arrayOf, boolean, integer, literal, object, optional, string } from '../schema.mjs'
import { COMBAT_STEPS, attackTargetOptions, nextAttackChoice, recordChosenAttack } from './tokens.mjs'
import { defineOp } from './define.mjs'
import { recordLeftGraveyard } from '../zone-move-history.mjs'
import { noteExileEventOrigin, noteExiledCardMeta, linkExiledCard } from '../exile-and-escape-helpers.mjs'
import { sameGraveyardObject } from '../source-object.mjs'
import { pendingReplacementDecision, replacementOrderFromAnswer } from '../resumable-events.mjs'

// Moving cards out of graveyards: exile, returns to hand or the
// battlefield.

// B16: an Aura or Equipment card returned attached to a permanent.
// "You may cast target <card> from your graveyard this turn" (GP1 / B1): the
// controller may cast this card from its owner's graveyard this turn, paying
// its costs; with `exileInstead`, the spell is exiled instead of being put
// into a graveyard; with `costIncreaseUnlessTarget`, the spell costs extra mana
// unless it targets a permanent matching `filter` (Mavinda). The permission ends
// when the card leaves the graveyard.
export const grantGraveyardCast = defineOp({
  op: 'grantGraveyardCast',
  // `cardFrom`: a binding holding the chosen card ({ cardId }), "choose an instant or sorcery card in your graveyard. You may cast it this turn".
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    // B14: `source`: grant graveyard cast permission to the ability's own card (Skyclave Shade).
    source: optional(literal(true)),
    // P6.4B: `all`: grant permission to every bound card (Kethis, the Hidden Hand).
    all: optional(literal(true)),
    exileInstead: optional(boolean()),
    oneAmong: optional(literal(true)),
    // B14A: "without paying its mana cost" (rules-casting.mjs reads it for a spell cast with the permission).
    free: optional(literal(true)),
    // P6.2D: "until the end of your next turn", "as an Adventure", "play ... enters tapped" (Hildibrand, Mosswood Dreadknight, Kaldring).
    duration: optional(literal('endOfCurrentTurn', 'endOfNextTurn')),
    adventureOnly: optional(literal(true)),
    allowLandPlay: optional(literal(true)),
    entersTapped: optional(literal(true)),
    costIncreaseUnlessTarget: optional(object({
      filter: OBJECT_FILTER,
      mana: object({
        generic: optional(integer({ min: 0, max: 20 })),
        white: optional(integer({ min: 0, max: 20 })),
        blue: optional(integer({ min: 0, max: 20 })),
        black: optional(integer({ min: 0, max: 20 })),
        red: optional(integer({ min: 0, max: 20 })),
        green: optional(integer({ min: 0, max: 20 })),
        colorless: optional(integer({ min: 0, max: 20 })),
      }),
    })),
  },
  execute(ctx, step) {
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    // A7: `oneAmong`: every bound card, in any graveyard, may be cast this turn, but only one of them ("you may cast a spell
    // from among those cards"): casting one ends the others' permissions (rules-casting.mjs, `oneAmongGroup`).
    const cardIds = step.source === true
      ? [ctx.stackObject?.sourceCardId]
      : (step.oneAmong === true || step.all === true)
      ? (Array.isArray(bound) ? bound : bound ? [bound] : []).map((entry) => entry?.cardId)
      : [step.cardFrom === undefined ? step.card : (Array.isArray(bound) ? bound[0] : bound)?.cardId]
    const group = step.oneAmong === true ? `${ctx.stackObject.id ?? ctx.stackObject.sourceCardId ?? ''}:${ctx.turnState.turnNumber}` : null
    for (const cardId of cardIds) {
      const card = ctx.seats.flatMap((seat) => seat.graveyardCards ?? []).find((item) => item.id === cardId)
      if (!card) continue
      card.graveyardCastPermission = {
        controllerSeatId: ctx.stackObject.controllerSeatId,
        sourceCardId: ctx.stackObject.sourceCardId ?? '',
        grantedAtTurnNumber: ctx.turnState.turnNumber,
        ...(group ? { oneAmongGroup: group } : {}),
        ...(step.exileInstead === true ? { exileInstead: true } : {}),
        ...(step.free === true ? { free: true } : {}),
        ...(step.duration === 'endOfNextTurn' ? { duration: 'endOfNextTurn' } : {}),
        ...(step.adventureOnly === true ? { adventureOnly: true } : {}),
        ...(step.allowLandPlay === true ? { allowLandPlay: true } : {}),
        ...(step.entersTapped === true ? { entersTapped: true } : {}),
        ...(step.costIncreaseUnlessTarget !== undefined ? { costIncreaseUnlessTarget: structuredClone(step.costIncreaseUnlessTarget) } : {}),
      }
    }
    return undefined
  },
  describe: () => 'allow casting a card from a graveyard this turn',
})

// Exile every card in each player's graveyard, optionally linked to a card
// (`linkTo`) and reporting a `card-exiled` event per card (`reportCards`).
export const exileGraveyard = defineOp({
  op: 'exileGraveyard',
  fields: {
    players: PLAYER_SET,
    linkTo: optional(string({ maxLength: 64 })),
    reportCards: optional(boolean()),
    cardTypes: optional(literal('creature')),
    maxManaValue: optional(integer({ min: 0, max: 999 })),
    // Only the cards matching this filter (their current characteristics).
    where: optional(OBJECT_FILTER),
    // RM3: bind the exiled cards ([{ cardId, seatId }]) for later steps.
    bind: optional(BINDING_NAME),
    // D1: exile the cards face down (Ghastly Conscription).
    faceDown: optional(boolean()),
    playPermission: optional(object({
      free: optional(boolean()),
      duration: literal('game'),
      creatureOnly: optional(boolean()),
    })),
  },
  execute(ctx, step) {
    const exiled = []
    if (step.bind) ctx.bindings[step.bind] = exiled
    for (const seat of resolvePlayers(ctx, step.players)) {
      for (const card of [...(seat.graveyardCards ?? [])].filter((item) =>
        (step.cardTypes !== 'creature' || /\bCreature\b/i.test(item.type_line ?? ''))
        && (step.maxManaValue === undefined
          || Number(item.cmc ?? item.mana_value ?? 0) <= step.maxManaValue)
        && (step.where === undefined || matchesObject(ctx, item, seat, step.where)))) {
        const linkTo = step.linkTo === 'source' ? ctx.stackObject.sourceCardId : step.linkTo
        if (linkTo) linkExiledCard(card, ctx.stackObject, linkTo)
        if (step.playPermission) {
          card.landImpulsePermission = {
            controllerSeatId: ctx.stackObject.controllerSeatId,
            sourceCardId: ctx.stackObject.sourceCardId ?? '',
            kind: 'play',
            duration: step.playPermission.duration,
            grantedAtTurnNumber: ctx.turnState.turnNumber,
            ...(step.playPermission.free === true ? { free: true } : {}),
            ...(step.playPermission.creatureOnly === true ? { creatureOnly: true } : {}),
          }
        }
        const moved = moveCardToExile(ctx.seats, {
          id: card.id, sourceZone: 'graveyard', sourceSeatId: seat.id, targetSeatId: seat.id,
        })
        if (!moved.ok) return step.error ?? moved.error
        if (step.faceDown === true) card.faceDown = true
        exiled.push({ cardId: card.id, seatId: seat.id })
        if (step.reportCards) ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: card.id })
      }
    }
    return undefined
  },
  describe: () => 'exile graveyards',
})

// Move one nontoken graveyard card to its owner's hand or library, or onto
// the battlefield under the controller's control.
const GRAVEYARD_CARD_TYPES = {
  creature: /\bCreature\b/i,
  instantOrSorcery: /\b(?:Instant|Sorcery)\b/i,
}

// Optional: `cardTypes` (the card must match, by its printed type line) and
// `skipIfOwnerGone` (do nothing, instead of failing, when the owner left the
// game).
export const moveGraveyardCard = defineOp({
  op: 'moveGraveyardCard',
  // `card`, or `cardFrom`: a binding holding { cardId } (a forEach entry), or
  // `source`: the ability's own card ("when this dies, put it on top of its
  // owner's library").
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    source: optional(literal(true)),
    // O14: 'libraryThirdFromTop': beneath the top two cards (at the bottom of a library of fewer than two).
    to: literal('hand', 'libraryTop', 'libraryBottom', 'libraryThirdFromTop', 'librarySecondFromTop', 'libraryFifthFromTop', 'battlefield'),
    cardTypes: optional(literal('creature', 'instantOrSorcery')),
    skipIfOwnerGone: optional(boolean()),
    // T4A: the card may be in an exile zone instead (a card put into exile from the battlefield).
    orExile: optional(boolean()),
    reportEvent: optional(boolean()),
    // ZC5: bind the moved card ([{ cardId, seatId }], or none when it didn't
    // move) for later steps ("if that card is a Goblin card").
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    if (step.bind) ctx.bindings[step.bind] = []
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    if (step.source && !sameGraveyardObject(ctx)) return undefined
    const cardId = step.source ? ctx.stackObject?.sourceCardId
      : step.cardFrom !== undefined ? (Array.isArray(bound) ? bound[0] : bound)?.cardId : step.card
    if (typeof cardId !== 'string') return undefined
    const graveyard = ctx.seats.find((seat) => seat.graveyardCards?.some((card) => card.id === cardId))
    const card = graveyard?.graveyardCards.find((item) => item.id === cardId)
    if (step.cardTypes && !GRAVEYARD_CARD_TYPES[step.cardTypes].test(card?.type_line ?? '')) return undefined
    if (card && step.skipIfOwnerGone) {
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : graveyard.id
      if (!ctx.seats.some((seat) => seat.id === ownerSeatId && !seat.isEliminated)) return undefined
    }
    const error = moveGraveyardCardForRules(ctx.seats, ctx.stackObject, cardId, step.to, ctx.events,
      { reportEvent: step.reportEvent, ...(step.orExile ? { orExile: true } : {}) })
    if (error) return step.error ?? error
    if (step.bind && card && !ctx.seats.some((seat) => seat.graveyardCards?.some((item) => item.id === cardId))) {
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : graveyard.id
      ctx.bindings[step.bind] = [{ cardId, seatId: ownerSeatId }]
    }
    return undefined
  },
  describe: (step) => `move a graveyard card to ${step.to}`,
})

// Move the current top card of a player's graveyard. Used for effects whose
// selected card is determined only when they resolve.
export const moveTopGraveyardCard = defineOp({
  op: 'moveTopGraveyardCard',
  fields: { player: optional(PLAYER_REF), to: literal('libraryBottom') },
  execute(ctx, step) {
    const player = resolvePlayer(ctx, step.player ?? 'you')
    if (!player || player.isEliminated || !Array.isArray(player.graveyardCards)) {
      return 'The player’s graveyard is unavailable.'
    }
    const card = player.graveyardCards.at(-1)
    if (!card) return undefined
    const error = moveGraveyardCardForRules(ctx.seats, ctx.stackObject, card.id, step.to, ctx.events)
    return error || undefined
  },
  describe: () => 'move the top graveyard card to the bottom of its owner library',
})

// Move a selected card from any graveyard to a named player's hand.
export const moveGraveyardCardToHand = defineOp({
  op: 'moveGraveyardCardToHand',
  fields: { card: string({ maxLength: 64 }), player: optional(PLAYER_REF) },
  execute(ctx, step) {
    const graveyard = ctx.seats.find((seat) => seat.graveyardCards?.some((item) => item.id === step.card))
    if (!graveyard) return undefined
    const card = graveyard.graveyardCards.find((item) => item.id === step.card)
    const player = step.player ? resolvePlayer(ctx, step.player) : null
    const target = player ?? ctx.seats.find((seat) => seat.id === (card.ownerSeatId ?? graveyard.id))
    if (!target) return undefined
    const moved = moveCardToHand(ctx.seats, { id: card.id, sourceZone: 'graveyard',
      sourceSeatId: graveyard.id, targetSeatId: target.id })
    return moved.ok ? undefined : step.error ?? moved.error
  },
  describe: () => 'move a graveyard card to a player hand',
})

// Return a nontoken creature card from a graveyard to the battlefield under
// the controller's control. Optional riders: an added creature subtype, a
// finality counter, and attaching the source Equipment.
export const returnCreatureFromGraveyard = defineOp({
  op: 'returnCreatureFromGraveyard',
  decides: true,
  fields: {
    // The card, or a binding holding it (for example a creature that was
    // just sacrificed). Exactly one is given.
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    // `source`: the ability's own card ("return this card from your graveyard").
    source: optional(literal(true)),
    subtype: optional(string({ maxLength: 40 })),
    finality: optional(boolean()),
    // ZC9: it enters with this many +1/+1 counters.
    plusOneCounters: optional(integer({ min: 1, max: 20 })),
    // ZN2: it enters with these other counters on it ("with a -1/-1 counter
    // on it", "with a lifelink counter on it", 122.6).
    counters: optional(arrayOf(object({ type: literal(...ENTRY_COUNTER_TYPES), amount: integer({ min: 1, max: 20 }) }),
      { min: 1, max: 4 })),
    attachSource: optional(boolean()),
    tapped: optional(boolean()),
    // GT3: under its owner's control instead of the controller's.
    underOwner: optional(boolean()),
    // RC2: bind the returned creature for later steps.
    bind: optional(BINDING_NAME),
    // L9: "the top creature card of your graveyard" (the last creature card of it, chosen as the step resolves); none: nothing happens.
    topOfYourGraveyard: optional(literal(true)),
    // A4F: "the top creature card of defending player's graveyard" (Bone Dancer).
    topOfPlayerGraveyard: optional(PLAYER_REF),
    // B9D: "tapped and attacking" (Jocasta, Automaton Avenger; Nemesis Phoenix).
    attacking: optional(literal(true)),
    // RV47S: return every card in the `cardFrom` binding simultaneously (CR 603.6a / 614.12).
    all: optional(literal(true)),
  },
  execute(ctx, step, resume = {}) {
    if (resume.state?.attackChoices) {
      const state = resume.state.attackChoices
      const option = attackTargetOptions(ctx, state.controllerSeatId, state.onlySeatId).find((entry) => entry.value === resume.answer?.value)
      if (option) recordChosenAttack(ctx, state.tokenIds.shift(), option)
      return nextAttackChoice(ctx, state)
    }
    if (step.source && !sameGraveyardObject(ctx)) {
      if (step.bind) ctx.bindings[step.bind] = []
      return undefined
    }
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    if (step.all === true && step.cardFrom !== undefined) {
      const cardIds = (Array.isArray(bound) ? bound : bound ? [bound] : [])
        .map((entry) => entry?.cardId).filter((id) => typeof id === 'string')
      if (step.bind) ctx.bindings[step.bind] = []
      if (cardIds.length === 0) return undefined
      const spec = {
        type: 'returnCreatureCardFromGraveyard',
        ...(step.subtype ? { subtype: step.subtype } : {}),
        ...(step.finality ? { finality: true } : {}),
        ...(step.plusOneCounters ? { plusOneCounters: step.plusOneCounters } : {}),
        ...(step.counters ? { counters: step.counters } : {}),
        ...(step.attachSource ? { attachSource: true } : {}),
        ...(step.tapped ? { tapped: true } : {}),
        ...(step.underOwner ? { underOwner: true } : {}),
      }
      const eventsBefore = ctx.events.length
      const error = returnCreaturesFromGraveyardForRules(ctx.seats, ctx.turnState, ctx.stackObject, cardIds, spec, ctx.events,
        ctx.legacyInstruction ?? spec)
      if (error) return step.error ?? error
      const enteredNow = new Set(ctx.events.slice(eventsBefore)
        .filter((e) => e?.type === 'permanent-entered' && typeof e.cardId === 'string')
        .map((e) => e.cardId))
      for (const id of cardIds) if (enteredNow.has(id)) bindEnteredPermanent(ctx, step.bind, id)
      return undefined
    }
    const topPlayer = step.topOfPlayerGraveyard !== undefined ? resolvePlayer(ctx, step.topOfPlayerGraveyard)
      : step.topOfYourGraveyard ? resolvePlayers(ctx, 'you')[0] : null
    const topCreatureId = topPlayer !== null
      ? [...(topPlayer?.graveyardCards ?? [])].reverse()
        .find((card) => card.isToken !== true && /\bCreature\b/.test(String(card.type_line ?? '').split('//', 1)[0]))?.id ?? null
      : undefined
    const cardId = (step.topOfYourGraveyard || step.topOfPlayerGraveyard !== undefined) ? topCreatureId : step.source ? ctx.stackObject?.sourceCardId : step.cardFrom !== undefined
      ? (Array.isArray(bound) ? bound[0] : bound)?.cardId
      : typeof step.card === 'string' ? step.card
        : ctx.stackObject?.[step.card?.slot]
          ?? (step.card?.slot === 'targetCardId' ? ctx.stackObject?.targets?.[0]?.cardId : undefined)
    if (step.bind) ctx.bindings[step.bind] = []
    if (typeof cardId !== 'string') return undefined
    const spec = {
      type: 'returnCreatureCardFromGraveyard',
      targetCardId: cardId,
      ...(step.subtype ? { subtype: step.subtype } : {}),
      ...(step.finality ? { finality: true } : {}),
      ...(step.plusOneCounters ? { plusOneCounters: step.plusOneCounters } : {}),
      ...(step.counters ? { counters: step.counters } : {}),
      ...(step.attachSource ? { attachSource: true } : {}),
      ...(step.tapped ? { tapped: true } : {}),
      ...(step.underOwner ? { underOwner: true } : {}),
    }
    const eventsBefore = ctx.events.length
    const error = returnCreatureFromGraveyardForRules(ctx.seats, ctx.turnState, ctx.stackObject, spec, ctx.events,
      ctx.legacyInstruction ?? spec)
    if (error) return step.error ?? error
    const actuallyEntered = ctx.events.slice(eventsBefore)
      .some((e) => e?.type === 'permanent-entered' && e.cardId === cardId)
    if (actuallyEntered) bindEnteredPermanent(ctx, step.bind, cardId)
    if (actuallyEntered && step.attacking === true && ctx.turnState.activeSeatId === ctx.stackObject.controllerSeatId
      && COMBAT_STEPS.has(ctx.turnState.step)) {
      return nextAttackChoice(ctx, { controllerSeatId: ctx.stackObject.controllerSeatId, tokenIds: [cardId] })
    }
    return undefined
  },
  describe: () => 'return a creature card to the battlefield',
})

// Return a nontoken permanent card from a graveyard to the battlefield under
// the controller's control.
export const returnPermanentFromGraveyard = defineOp({
  op: 'returnPermanentFromGraveyard',
  // `underOwner`: the card returns under its owner's control (the player
  // whose graveyard holds it, as a nontoken card) instead of yours.
  // XR1: `tapped`: it enters tapped.
  // A2N: `cardFrom` instead of `card`: a binding holding the chosen card ({ cardId }, the first of a list).
  // F1 / D1: `source`, `transformed`, `attachToSeat`, `counters`, `faceDown`, `bind`.
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    source: optional(literal(true)),
    underOwner: optional(boolean()),
    // B21: under this player's control ("that player puts this card ... onto the battlefield under their control").
    underPlayer: optional(PLAYER_REF),
    tapped: optional(literal(true)),
    transformed: optional(literal(true)),
    attachToSeat: optional(PLAYER_REF),
    counters: optional(arrayOf(object({ type: literal(...ENTRY_COUNTER_TYPES), amount: integer({ min: 1, max: 20 }) }),
      { min: 1, max: 4 })),
    faceDown: optional(literal(true)),
    cyberman: optional(literal(true)),
    forestLand: optional(literal(true)),
    bind: optional(BINDING_NAME),
    appendBind: optional(literal(true)),
    // B16: "... to the battlefield attached to <permanent>" (server/engine/aura-filters.mjs): an Aura that can't enchant it stays.
    attachTo: optional(OBJECT_SET),
  },
  execute(ctx, step) {
    if (step.bind && !step.appendBind) ctx.bindings[step.bind] = []
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    const firstBound = Array.isArray(bound) ? bound[0] : bound
    if (step.source && !sameGraveyardObject(ctx)) return undefined
    const cardId = step.source ? ctx.stackObject?.sourceCardId : step.card ?? firstBound?.cardId
    if (typeof cardId !== 'string') return step.cardFrom === undefined && !step.source ? 'The card is missing.' : undefined
    const graveyardOwner = ctx.seats.find((seat) => !seat.isEliminated
      && (seat.graveyardCards ?? []).some((card) => card.id === cardId && card.isToken !== true))
    const gyCard = graveyardOwner?.graveyardCards?.find((card) => card.id === cardId && card.isToken !== true)
    if (gyCard && Number.isSafeInteger(firstBound?.exits) && (gyCard.battlefieldExits ?? 0) !== firstBound.exits) return undefined
    const controller = step.underPlayer !== undefined ? resolvePlayer(ctx, step.underPlayer)
      : step.underOwner ? graveyardOwner : resolvePlayers(ctx, 'you')[0]
    if (!controller || controller.isEliminated || !graveyardOwner) return undefined
    if (step.faceDown === true) {
      const card = graveyardOwner.graveyardCards.find((entry) => entry.id === cardId && entry.isToken !== true)
      if (!card || !/\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test((card.type_line ?? '').split('//', 1)[0])
        || isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'graveyard', ctx.turnState)) return undefined
      graveyardOwner.graveyardCards.splice(graveyardOwner.graveyardCards.indexOf(card), 1)
      graveyardOwner.graveyardCount = graveyardOwner.graveyardCards.length
      card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : graveyardOwner.id
      const permanent = putFaceDownCardOntoBattlefield(controller, card, 'morph', ctx.turnState)
      if (step.cyberman === true) permanent.isCybershipCybermanFaceDown = true
      if (step.forestLand === true) permanent.isForestLandFaceDown = true
      if (step.tapped) permanent.rotation = 90
      controller.battlefieldCount = controller.battlefieldCards.length
      ctx.events.push({ type: 'permanent-entered', cardId: permanent.id, seatId: controller.id,
        cardName: step.cyberman === true ? 'Face-down Cyberman' : step.forestLand === true ? 'Face-down Forest' : 'Face-down creature',
        typeLine: step.cyberman === true ? 'Artifact Creature — Cyberman' : step.forestLand === true ? 'Land — Forest' : 'Creature',
        enteredFaceDown: true })
      bindEnteredPermanent(ctx, step.bind, permanent.id)
      return undefined
    }
    const attachSeat = step.attachToSeat !== undefined ? resolvePlayer(ctx, step.attachToSeat) : null
    if (step.attachToSeat !== undefined && (!attachSeat || attachSeat.isEliminated)) return undefined
    const host = step.attachTo !== undefined ? resolveObjects(ctx, step.attachTo)[0] : undefined
    if (step.attachTo !== undefined && /\bAura\b/i.test(graveyardCardById(ctx, cardId)?.type_line ?? '')
      && !mayEnterAttachedFromGraveyard(ctx, graveyardCardById(ctx, cardId), host, controller.id)) return undefined
    const error = returnGraveyardPermanentToBattlefield(ctx.seats, ctx.turnState, cardId, controller, ctx.events, {
      ...(step.transformed ? { transformed: true } : {}),
      ...(attachSeat ? { attachToSeatId: attachSeat.id } : {}),
      ...(step.counters ? { counters: step.counters } : {}),
    })
    const entered = (controller.battlefieldCards ?? []).find((card) => card.id === cardId)
    if (step.tapped && entered) entered.rotation = 90
    if (!error && entered) bindEnteredPermanent(ctx, step.bind, entered.id)
    if (!error && entered && host) attachEnteredFromGraveyard(ctx, entered.id, host, step)
    return error ? step.error ?? error : undefined
  },
  describe: () => 'return a permanent card to the battlefield',
})

// Return a nontoken graveyard card to its owner's hand when it matches the
// card-type group and mana value limit.
export const returnGraveyardCardToHand = defineOp({
  op: 'returnGraveyardCardToHand',
  fields: {
    card: string({ maxLength: 64 }),
    cardTypes: optional(literal('creature', 'artifact', 'enchantment', 'instantOrSorcery', 'creatureOrVehicle')),
    manaValueAtMost: optional(integer({ min: 0, max: 999 })),
  },
  execute(ctx, step) {
    const error = returnGraveyardCardToHandForRules(ctx.seats, {
      targetCardId: step.card,
      ...(step.cardTypes ? { targetFilter: step.cardTypes } : {}),
      ...(step.manaValueAtMost !== undefined ? { targetManaValueAtMost: step.manaValueAtMost } : {}),
    })
    return error ? step.error ?? error : undefined
  },
  describe: () => 'return a graveyard card to hand',
})

// Exile the bottom card of the player's graveyard (not a token).
export const exileGraveyardBottom = defineOp({
  op: 'exileGraveyardBottom',
  fields: { player: PLAYER_REF },
  execute(ctx, step) {
    const owner = resolvePlayer(ctx, step.player)
    const card = owner?.graveyardCards?.[0]
    if (!owner || !card || card.isToken === true) return undefined
    const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: owner.id,
      targetSeatId: owner.id })
    if (!moved.ok) return step.error ?? moved.error
    ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: card.id })
    return undefined
  },
  describe: () => 'exile the bottom card of a graveyard',
})

// Exile a selected graveyard card. Some effects also gain life when the
// exiled card is a creature, using the resolving object's controller.
export const exileGraveyardCard = defineOp({
  op: 'exileGraveyardCard',
  decides: true,
  // `card`, or `cardFrom`: a binding holding { cardId } (a chosen card), or
  // `source`: the ability's own card ("when this dies, exile it").
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    source: optional(literal(true)),
    // V5R: "the top creature card of your graveyard" (the last creature card of the controller's graveyard); none: nothing happens.
    topCreatureOfYourGraveyard: optional(literal(true)),
    gainLifeForCreature: optional(integer({ min: 0, max: 999 })),
    linkToSource: optional(boolean()),
    imprintSource: optional(boolean()),
    reportEvent: optional(boolean()),
    reason: optional(string({ maxLength: 50 })),
    // Bind the exiled card ({ cardId, seatId }; none when nothing moved) (RM2).
    bind: optional(BINDING_NAME),
    // B14: put a named counter on the exiled card in exile (discovery, stash, croak, etc.).
    counter: optional(string({ maxLength: 40 })),
    faceDown: optional(boolean()),
  },
  execute(ctx, step, resume = {}) {
    if (resume.state?.gainLifeSeatId !== undefined) {
      const replacementOrder = replacementOrderFromAnswer(resume.state, resume.answer)
      const result = changeLifeTotalForRules(ctx.seats, ctx.turnState, resume.state.gainLifeSeatId,
        resume.state.gainLifeAmount, undefined, {}, { allowDecision: true, replacementOrder })
      if (result?.pendingReplacementOrder) {
        const pending = result.pendingReplacementOrder
        return {
          decision: pendingReplacementDecision(pending),
          state: {
            gainLifeSeatId: resume.state.gainLifeSeatId,
            gainLifeAmount: resume.state.gainLifeAmount,
            ...(Array.isArray(replacementOrder) && replacementOrder.length > 0 ? { decidedIds: replacementOrder } : {}),
            ...(pending.optionalEffectId ? { optionalEffectId: pending.optionalEffectId } : {}),
          },
        }
      }
      ctx.events.push({ type: 'life-gained', seatId: resume.state.gainLifeSeatId,
        amount: Number.isSafeInteger(result) && result > 0 ? result : resume.state.gainLifeAmount })
      return undefined
    }
    if (step.bind) ctx.bindings[step.bind] = []
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    const cardId = step.topCreatureOfYourGraveyard
      ? [...(resolvePlayers(ctx, 'you')[0]?.graveyardCards ?? [])].reverse()
        .find((card) => card.isToken !== true && /\bCreature\b/.test(String(card.type_line ?? '').split('//', 1)[0]))?.id
      : step.source ? ctx.stackObject?.sourceCardId
        // A14: or a chooseOption of cards (`{ value }`, the card's id).
        : step.cardFrom !== undefined ? (Array.isArray(bound) ? bound[0] : bound)?.cardId ?? (Array.isArray(bound) ? bound[0] : bound)?.value : step.card
    if (typeof cardId !== 'string') return undefined
    // RV45S: "when this dies, exile it" doesn't exile a card that has been on the battlefield again since.
    if (step.source && !sameGraveyardObject(ctx)) return undefined
    const graveyard = ctx.seats.find((seat) => seat.graveyardCards?.some((card) => card.id === cardId))
    const card = graveyard?.graveyardCards.find((item) => item.id === cardId)
    if (!graveyard || !card) return undefined
    if (step.linkToSource && typeof ctx.stackObject.sourceCardId === 'string') {
      linkExiledCard(card, ctx.stackObject)
    }
    if (step.imprintSource === true) {
      const source = ctx.seats.flatMap((seat) => seat.battlefieldCards ?? [])
        .find((item) => item.id === ctx.stackObject.sourceCardId)
      if (source) source.imprintedCardId = card.id
    }
    const owner = ctx.seats.find((seat) => seat.id === (card.ownerSeatId ?? graveyard.id)) ?? graveyard
    const moved = moveCardToExile(ctx.seats, {
      id: card.id, sourceZone: 'graveyard', sourceSeatId: graveyard.id, targetSeatId: owner.id,
    })
    if (!moved.ok) return moved.error
    recordLeftGraveyard(ctx.turnState, graveyard.id, card)
    noteExiledCardMeta(card, { exiledBySeatId: ctx.stackObject.controllerSeatId, exiledTurnNumber: ctx.turnState.turnNumber })
    if (typeof step.counter === 'string' && step.counter) {
      card.counters ??= {}
      card.counters[step.counter] = (card.counters[step.counter] ?? 0) + 1
    }
    if (step.faceDown === true) card.faceDown = true
    if (step.bind) ctx.bindings[step.bind].push({ cardId: card.id, seatId: owner.id })
    if (step.reportEvent !== false) ctx.events.push(noteExileEventOrigin({ type: 'card-exiled', seatId: graveyard.id,
      cardId: card.id, cardName: card.name, fromZone: 'graveyard',
      ...(step.reason ? { sourceCardId: ctx.stackObject.sourceCardId, faceDown: false, reason: step.reason } : {}) }, 'graveyard'))
    if (step.gainLifeForCreature && /\bCreature\b/i.test(card.type_line ?? '')) {
      const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId)
      if (controller) {
        const result = changeLifeTotalForRules(ctx.seats, ctx.turnState, controller.id,
          step.gainLifeForCreature, undefined, {}, { allowDecision: true })
        if (result?.pendingReplacementOrder) {
          const pending = result.pendingReplacementOrder
          return {
            decision: pendingReplacementDecision(pending),
            state: {
              gainLifeSeatId: controller.id,
              gainLifeAmount: step.gainLifeForCreature,
              ...(pending.optionalEffectId ? { optionalEffectId: pending.optionalEffectId } : {}),
            },
          }
        }
        ctx.events.push({ type: 'life-gained', seatId: controller.id,
          amount: Number.isSafeInteger(result) && result > 0 ? result : step.gainLifeForCreature })
      }
    }
    return undefined
  },
  describe: () => 'exile a graveyard card',
})

// Return a creature card from a graveyard to the battlefield at the beginning
// of the next end step.
export const scheduleGraveyardReturn = defineOp({
  op: 'scheduleGraveyardReturn',
  fields: { card: string({ maxLength: 64 }) },
  execute(ctx, step) {
    const { stackObject } = ctx
    const target = ctx.seats.flatMap((seat) => seat.graveyardCards ?? []).find((card) => card.id === step.card)
    if (!target || !/\bCreature\b/i.test(target.type_line ?? '')) return undefined
    target.returnToBattlefieldAtNextEndStep = true
    target.returnToBattlefieldAtNextEndStepControllerSeatId = stackObject.controllerSeatId
    target.returnToBattlefieldAtNextEndStepSourceCardId = stackObject.sourceCardId
    return undefined
  },
  describe: () => 'return at the next end step',
})

// Move a card chosen from a graveyard (from a binding: { value } from chooseOption, or { cardId }; a player may have chosen it
// from their own graveyard as another player's spell resolves, RV46). Nothing happens if it left the
// graveyard, or if it can't enter the battlefield from a graveyard.
export const moveChosenGraveyardCard = defineOp({
  op: 'moveChosenGraveyardCard',
  fields: { cardFrom: BINDING_NAME, to: literal('hand', 'libraryTop', 'battlefield', 'battlefieldTapped') },
  execute(ctx, step) {
    const bound = ctx.bindings[step.cardFrom]
    const cardId = bound?.cardId ?? bound?.value
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const graveyard = controller && ctx.seats.find((seat) => !seat.isEliminated && seat.graveyardCards?.some((item) => item.id === cardId))
    const card = graveyard?.graveyardCards.find((item) => item.id === cardId)
    if (!card) return undefined
    if (step.to.startsWith('battlefield') && isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'graveyard', ctx.turnState)) {
      return undefined
    }
    const error = moveChosenGraveyardCardForRules(ctx.seats, ctx.turnState, controller, card, step.to, ctx.events, graveyard)
    return error ? step.error ?? error : undefined
  },
  describe: (step) => `move a chosen graveyard card to ${step.to}`,
})

// Every card matching `where` in the graveyards and/or hands (`zones`) of the
// players (ZA2) moves to its owner's library (shuffled afterwards), its
// owner's hand, its owner's exile, or the battlefield (from a graveyard, a
// permanent card only; `tapped`; under its owner's control, or yours with
// `underYourControl`). "Each player shuffles their hand and graveyard into
// their library", "Return all creature cards from all graveyards to their
// owners' hands", "Return all artifact and enchantment cards from all
// graveyards to the battlefield under their owners' control".
const PERMANENT_TYPE = /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i
export const moveAllCards = defineOp({
  op: 'moveAllCards',
  fields: {
    players: PLAYER_SET,
    // ZC2: 'exile' only to a hand ("from among the milled cards", which a
    // replacement may have exiled).
    zones: arrayOf(literal('graveyard', 'hand', 'exile'), { min: 1, max: 3 }),
    where: optional(OBJECT_FILTER),
    to: literal('libraryShuffled', 'libraryBottomRandom', 'libraryTopRandom', 'hand', 'exile', 'battlefield', 'graveyard'),
    tapped: optional(boolean()),
    underYourControl: optional(boolean()),
    // RC3: bind the cards moved ([{ cardId, seatId }]) for later steps ("draw that many cards").
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const you = resolvePlayers(ctx, 'you')[0]
    const moved = []
    if (step.bind) ctx.bindings[step.bind] = moved
    if (step.zones.includes('exile') && step.to !== 'hand' && step.to !== 'libraryBottomRandom' && step.to !== 'libraryTopRandom' && step.to !== 'graveyard') return step.error ?? 'Cards move from exile only to a hand, graveyard, or library bottom here.'
    const moving = []
    for (const seat of resolvePlayers(ctx, step.players)) {
      for (const zone of step.zones) {
        const cards = zone === 'graveyard' ? seat.graveyardCards ?? [] : zone === 'exile' ? seat.exileCards ?? [] : seat.handCards ?? []
        for (const card of cards) {
          if (step.where !== undefined && !matchesObject(ctx, card, seat, step.where)) continue
          if (step.to === 'battlefield' && (zone !== 'graveyard' || card.isToken === true
            || !PERMANENT_TYPE.test(String(card.type_line ?? '').split('//', 1)[0]))) continue
          moving.push({ seat, zone, card })
        }
      }
    }
    const shuffled = new Set()
    const bottomByOwner = new Map()
    const topByOwner = new Map()
    for (const { seat, zone, card } of moving) {
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      const owner = ctx.seats.find((item) => item.id === ownerSeatId) ?? seat
      if (step.to === 'battlefield') {
        const controller = step.underYourControl ? you : owner
        if (!controller || controller.isEliminated) continue
        const error = returnGraveyardPermanentToBattlefield(ctx.seats, ctx.turnState, card.id, controller, ctx.events)
        if (error) return step.error ?? error
        const entered = controller.battlefieldCards?.find((item) => item.id === card.id)
        if (entered && step.tapped) entered.rotation = 90
        if (entered) moved.push({ cardId: card.id, seatId: controller.id })
        continue
      }
      const payload = { id: card.id, sourceZone: zone, sourceSeatId: seat.id, targetSeatId: owner.id }
      if (step.to === 'libraryShuffled' || step.to === 'libraryBottomRandom' || step.to === 'libraryTopRandom') {
        const from = zone === 'graveyard' ? seat.graveyardCards : zone === 'exile' ? seat.exileCards : seat.handCards
        const index = from.findIndex((item) => item.id === card.id)
        if (index < 0) continue
        from.splice(index, 1)
        if (zone === 'graveyard') seat.graveyardCount = from.length
        else if (zone === 'exile') {
          seat.exileCount = from.length
          delete card.faceDown
        }
        else seat.handCount = from.length
        owner.mainDeck ??= []
        if (step.to === 'libraryBottomRandom') {
          let list = bottomByOwner.get(owner)
          if (!list) { list = []; bottomByOwner.set(owner, list) }
          list.push(card)
        } else if (step.to === 'libraryTopRandom') {
          let list = topByOwner.get(owner)
          if (!list) { list = []; topByOwner.set(owner, list) }
          list.push(card)
        } else {
          owner.mainDeck.push(card)
          owner.deckCount = owner.mainDeck.length
          shuffled.add(owner)
        }
        moved.push({ cardId: card.id, seatId: owner.id })
        continue
      }
      if (step.to === 'graveyard') {
        const from = zone === 'graveyard' ? seat.graveyardCards : zone === 'exile' ? seat.exileCards : seat.handCards
        const index = from.findIndex((item) => item.id === card.id)
        if (index < 0) continue
        from.splice(index, 1)
        if (zone === 'graveyard') seat.graveyardCount = from.length
        else if (zone === 'exile') seat.exileCount = from.length
        else seat.handCount = from.length
        putCardIntoGraveyard(owner, card, { from: zone, seats: ctx.seats, turnState: ctx.turnState })
        moved.push({ cardId: card.id, seatId: owner.id })
        ctx.events.push({ type: 'card-moved', cardId: card.id, cardName: card.name, ownerSeatId: owner.id, from: zone, to: 'graveyard' })
        continue
      }
      const result = step.to === 'hand' ? moveCardToHand(ctx.seats, payload) : moveCardToExile(ctx.seats, payload)
      if (!result.ok) return step.error ?? result.error
      moved.push({ cardId: card.id, seatId: owner.id })
      ctx.events.push({ type: 'card-moved', cardId: card.id, cardName: card.name, ownerSeatId: owner.id, from: zone, to: step.to })
    }
    for (const [owner, cards] of bottomByOwner) {
      shuffleCards(cards)
      owner.mainDeck.unshift(...cards)
      owner.deckCount = owner.mainDeck.length
    }
    for (const [owner, cards] of topByOwner) {
      shuffleCards(cards)
      owner.mainDeck.push(...cards)
      owner.deckCount = owner.mainDeck.length
    }
    for (const seat of shuffled) shuffleLibraryForEffect(seat, ctx.events)
    return undefined
  },
  describe: (step) => `move all matching cards to ${step.to}`,
})


// --- Merged from graveyard-flashback.mjs ---
// PZ6: "target instant or sorcery card in your graveyard gains flashback until
// end of turn. The flashback cost is equal to its mana cost." The card gets
// `graveyardFlashbackGrant` ({ grantedAtTurnNumber }), which
// server/zone-keyword-grants.mjs reads as flashback this turn while the card is
// in its owner's graveyard (like GP1's grantGraveyardCast, the mark is on the
// card object).

const MANA_COST = object({
  generic: optional(integer({ min: 0, max: 20 })),
  white: optional(integer({ min: 0, max: 20 })),
  blue: optional(integer({ min: 0, max: 20 })),
  black: optional(integer({ min: 0, max: 20 })),
  red: optional(integer({ min: 0, max: 20 })),
  green: optional(integer({ min: 0, max: 20 })),
  colorless: optional(integer({ min: 0, max: 20 })),
})

export const grantFlashback = defineOp({
  op: 'grantFlashback',
  // S2: `cardFrom`, a binding of cards ([{ cardId }], e.g. bindCards): each of them gains it ("each instant and sorcery card in your graveyard").
  // B1: `manaCost`, an explicit flashback cost (e.g. `{ generic: 0 }` or `{ generic: 2, red: 1, green: 1 }`) instead of the card's mana cost.
  fields: { card: optional(string({ maxLength: 64 })), cardFrom: optional(BINDING_NAME), manaCost: optional(MANA_COST) },
  execute(ctx, step) {
    const ids = step.cardFrom === undefined ? [step.card] : [ctx.bindings[step.cardFrom]].flat().filter(Boolean).map((entry) => entry.cardId)
    for (const cardId of ids) {
      const card = ctx.seats.flatMap((seat) => seat.graveyardCards ?? []).find((item) => item.id === cardId)
      if (card) {
        card.graveyardFlashbackGrant = {
          grantedAtTurnNumber: ctx.turnState.turnNumber,
          ...(step.manaCost !== undefined ? { manaCost: structuredClone(step.manaCost) } : {}),
        }
      }
    }
    return undefined
  },
  describe: () => 'give a card in a graveyard flashback until end of turn',
})

function runGyHelper(helper, ctx, step, instruction) {
  const error = helper(ctx.seats, ctx.turnState, ctx.stackObject, instruction, ctx.events)
  return error ? step.error ?? error : undefined
}

export const returnFromGraveyardToBattlefield = defineOp({
  op: 'returnFromGraveyardToBattlefield',
  fields: { card: optional(string({ maxLength: 64 })), source: optional(literal(true)),
    kind: literal('artifact', 'tapped'), finality: optional(boolean()) },
  execute: (ctx, step) => {
    const cardId = step.source ? ctx.stackObject.sourceCardId : step.card
    if (typeof cardId !== 'string') return 'The card to return is missing.'
    if (step.source && !sameGraveyardObject(ctx)) return undefined
    return step.kind === 'artifact'
      ? runGyHelper(returnArtifactFromGraveyardForRules, ctx, step,
        { targetCardId: cardId, ...(step.finality !== undefined ? { finality: step.finality } : {}) })
      : runGyHelper(returnGraveyardCardTappedForRules, ctx, step, { targetCardId: cardId })
  },
  describe: () => 'return a card from a graveyard to the battlefield',
})
