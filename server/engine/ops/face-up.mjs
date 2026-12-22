import { getCardSpell } from '../../card-rules.mjs'
import { deriveCardCharacteristics } from '../../rules-characteristics.mjs'
import { putFaceDownCardOntoBattlefield } from '../../rules-permanents.mjs'
import { isTransformingCard, transformPermanent } from '../../faces/transform.mjs'
import { applyTurnedFaceUpCounters } from '../divided-and-entry-counters.mjs'
import { randomInt } from '../random.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../refs.mjs'
import { arrayOf, boolean, literal, optional, string, union } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { clearExileState } from '../exile-and-escape-helpers.mjs'
import { clearCustomFaceDownFlags, expireFaceDownCopyLayers } from '../domains/facedown-runtime.mjs'
import { flipPermanent } from '../../faces/face-transitions.mjs'
import { setPrepared } from '../../faces/prepared.mjs'

// FD1 / D1: effects that turn face-down permanents face up (`turnFaceUp`), turn permanents face down (`turnFaceDown`),
// or turn face-down exiled cards face up (`turnExiledFaceUp`).
const FACE_DOWN_FLAGS = ['isMorphedFaceDown', 'isDisguisedFaceDown', 'isCloakedFaceDown', 'isManifestedFaceDown', 'isMegamorphFaceDown']

export const turnFaceUp = defineOp({
  op: 'turnFaceUp',
  fields: {
    objects: OBJECT_SET,
    ifCreatureCard: optional(literal(true)),
    // Binds the permanents turned face up this way ([{ cardId, seatId }]).
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const turned = []
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      if (card.isFlipped !== true || !FACE_DOWN_FLAGS.some((flag) => card[flag] === true)) continue
      if (deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantTurnFaceUp === true) continue
      const typeLine = String(card.card_faces?.[0]?.type_line ?? card.type_line ?? '')
      if (/\b(?:Instant|Sorcery)\b/i.test(typeLine) || step.ifCreatureCard && !/\bCreature\b/i.test(typeLine)) continue
      card.isFlipped = false
      for (const flag of FACE_DOWN_FLAGS) delete card[flag]
      clearCustomFaceDownFlags(card)
      delete card.isHorrorFaceDown
      card.turnedFaceUpTurnNumber = ctx.turnState.turnNumber
      const actor = ctx.stackObject?.controllerSeatId ?? seat.id
      ctx.events.push({ type: 'permanent-turned-face-up', cardId: card.id, seatId: seat.id, actorSeatId: actor, cardName: card.name, typeLine: card.type_line },
        ...applyTurnedFaceUpCounters(ctx.seats, ctx.turnState, seat, card, getCardSpell(card)?.permanent?.turnedFaceUpCounters))
      turned.push({ cardId: card.id, seatId: seat.id })
    }
    if (step.bind !== undefined) ctx.bindings[step.bind] = turned
    return undefined
  },
  describe: () => 'turn face up',
})

// D1: turn face-up nontoken single-faced permanents face down (CR 708.2, 111.11, 712.16).
export const turnFaceDown = defineOp({
  op: 'turnFaceDown',
  fields: {
    objects: OBJECT_SET,
    cyberman: optional(literal(true)),
    horror: optional(literal(true)),
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const turned = []
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      if (card.isToken === true || isTransformingCard(card)) continue
      if (card.isFlipped === true && FACE_DOWN_FLAGS.some((flag) => card[flag] === true)) continue
      for (const flag of FACE_DOWN_FLAGS) delete card[flag]
      clearCustomFaceDownFlags(card)
      delete card.isHorrorFaceDown
      expireFaceDownCopyLayers(card)
      card.isFlipped = true
      card.isMorphedFaceDown = true
      if (step.cyberman === true) card.isCybershipCybermanFaceDown = true
      if (step.horror === true) card.isHorrorFaceDown = true
      if ((card.keywords ?? []).some((kw) => typeof kw === 'string' && kw.toLocaleLowerCase('en') === 'megamorph')) {
        card.isMegamorphFaceDown = true
      }
      ctx.events.push({ type: 'permanent-turned-face-down', cardId: card.id, seatId: seat.id })
      turned.push({ cardId: card.id, seatId: seat.id })
    }
    if (step.bind !== undefined) ctx.bindings[step.bind] = turned
    return undefined
  },
  describe: () => 'turn face down',
})

// D1: turn face-down exiled cards (linked to `source` or listed in `cardsFrom`) face up in exile (CR 406.3).
export const turnExiledFaceUp = defineOp({
  op: 'turnExiledFaceUp',
  fields: {
    source: optional(string({ maxLength: 64 })),
    cardsFrom: optional(BINDING_NAME),
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const turned = []
    const sourceId = step.source === 'source' ? ctx.stackObject.sourceCardId : step.source
    const boundIds = step.cardsFrom === undefined ? null
      : new Set([ctx.bindings[step.cardsFrom] ?? []].flat().map((entry) => entry?.cardId).filter((id) => typeof id === 'string'))
    for (const seat of ctx.seats) {
      for (const card of seat.exileCards ?? []) {
        if (sourceId !== undefined && card.exiledWithCardId !== sourceId) continue
        if (boundIds !== null && !boundIds.has(card.id)) continue
        if (card.faceDown !== true && card.isHideawayFaceDown !== true) continue
        delete card.faceDown
        delete card.isHideawayFaceDown
        turned.push({ cardId: card.id, seatId: seat.id })
      }
    }
    if (step.bind !== undefined) ctx.bindings[step.bind] = turned
    return undefined
  },
  describe: () => 'turn exiled cards face up',
})

// D1: manifest or cloak a pile of exiled cards (optionally shuffled and/or entering tapped), e.g. Ghastly Conscription, Become Anonymous.
export const manifestExiled = defineOp({
  op: 'manifestExiled',
  fields: {
    cardsFrom: union(BINDING_NAME, arrayOf(BINDING_NAME, { min: 1, max: 4 })),
    cloak: optional(literal(true)),
    cyberman: optional(literal(true)),
    tapped: optional(literal(true)),
    shuffle: optional(boolean()),
    controller: optional(PLAYER_REF),
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const controller = step.controller === undefined ? resolvePlayer(ctx, 'you') : resolvePlayer(ctx, step.controller)
    if (!controller) return undefined
    const names = Array.isArray(step.cardsFrom) ? step.cardsFrom : [step.cardsFrom]
    const seen = new Set()
    const entries = []
    for (const name of names) {
      for (const entry of [ctx.bindings[name] ?? []].flat()) {
        const cardId = entry?.cardId ?? entry?.value
        if (typeof cardId !== 'string' || seen.has(cardId)) continue
        const holder = ctx.seats.find((seat) => (seat.exileCards ?? []).some((card) => card.id === cardId))
        const card = holder?.exileCards.find((item) => item.id === cardId)
        if (!holder || !card) continue
        seen.add(cardId)
        entries.push({ holder, card })
      }
    }
    if (step.shuffle === true && entries.length > 1) {
      for (let i = entries.length - 1; i > 0; i -= 1) {
        const j = randomInt(i + 1)
        ;[entries[i], entries[j]] = [entries[j], entries[i]]
      }
    }
    const entered = []
    const kind = step.cloak === true ? 'cloak' : 'manifest'
    for (const { holder, card } of entries) {
      const idx = holder.exileCards.indexOf(card)
      if (idx < 0) continue
      holder.exileCards.splice(idx, 1)
      holder.exileCount = holder.exileCards.length
      clearExileState(card)
      const permanent = putFaceDownCardOntoBattlefield(controller, card, step.cyberman === true ? 'morph' : kind, ctx.turnState)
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
  },
  describe: (step) => step.cloak ? 'cloak exiled cards' : 'manifest exiled cards',
})


// --- Merged from flip.mjs ---
// TF2C: "flip <permanent>" (710, server/flip.mjs). Reports
// `permanent-flipped` (not `permanent-transformed`: flipping isn't transforming).

export const flip = defineOp({
  op: 'flip',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      if (!flipPermanent(card)) continue
      ctx.events.push({ type: 'permanent-flipped', cardId: card.id, seatId: seat.id, cardName: card.name })
    }
    return undefined
  },
  describe: () => 'flip',
})


// --- Merged from transform.mjs ---
// TD1: "transform <permanent>" (701.27; server/transform.mjs). Reports
// `permanent-transformed` ("when this creature transforms into ...").

export const transform = defineOp({
  op: 'transform',
  fields: {
    objects: OBJECT_SET,
    // P6.2C: optional binding for "transform/convert it. If you do, ..." (701.27f / 701.28e).
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const { stackObject } = ctx
    const transformed = []
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      // 701.27f / 701.28e: an ability of a permanent that transforms/converts it does so only if it
      // hasn't transformed since the ability was put onto the stack.
      if (card.id === stackObject?.sourceCardId && stackObject.cardSnapshot?.id === card.id
        && (stackObject.cardSnapshot.timesTransformed ?? 0) !== (card.timesTransformed ?? 0)) continue
      if (!transformPermanent(card, ctx.seats, ctx.turnState)) continue
      transformed.push({ cardId: card.id, seatId: seat.id })
      ctx.events.push({ type: 'permanent-transformed', cardId: card.id, seatId: seat.id, cardName: card.name })
    }
    if (step.bind) ctx.bindings[step.bind] = transformed
    return undefined
  },
  describe: () => 'transform',
})


// --- Merged from prepare.mjs ---
// MF3: "<permanent> becomes prepared" / "becomes unprepared" (server/prepared.mjs).

export const prepare = defineOp({
  op: 'prepare',
  fields: {
    objects: OBJECT_SET,
    end: optional(literal(true)),
  },
  execute(ctx, step) {
    for (const { card } of resolveObjects(ctx, step.objects)) {
      setPrepared(ctx.turnState, card, step.end !== true, ctx.stackObject?.sourceCardId)
    }
    return undefined
  },
  describe: (step) => step.end ? 'becomes unprepared' : 'becomes prepared',
})
