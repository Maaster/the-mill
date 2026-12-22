// Comprehensive Rules domain effect operations: replacements-delayed.

import { getCardSpellDefinition } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { clearCardAttachments, countBattlefieldExit, exilePermanentForRules, getRuntimeArray } from '../../../rules-state.mjs'
import { shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { createDelayedTrigger } from '../../delayed.mjs'
import { registerSoulEchoShield } from '../../domains/combat-and-damage-shields.mjs'
import { sharesCardType } from '../../domains/zone-and-target-rules.mjs'
import { addLandManaUntilEndOfTurn } from '../../mana-and-layer-rules.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, liveSourceEntry } from '../../refs.mjs'
import { runResumableDamageBatch } from '../../resumable-events.mjs'
import { arrayOf, boolean, integer, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { isLandCard, MANA_COLORS, slotCardId, slotCardIds, slotVal, typeHead } from './op-context-helpers.mjs'
import { cleanCardForLibrary, removeFromExile, shuffleCardsCopy, syncCounts } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function revealUntilCreatureToBattlefield(ctx, seat) {
  if (!seat || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) return
  const revealed = []
  let foundCreature = null
  while (seat.mainDeck.length > 0) {
    const top = seat.mainDeck.pop()
    if (/\bCreature\b/i.test((top.type_line ?? '').split('//', 1)[0])) {
      foundCreature = top
      break
    }
    revealed.push(top)
  }
  seat.deckCount = seat.mainDeck.length
  const revealedCards = [...revealed, ...(foundCreature ? [foundCreature] : [])]
  if (revealedCards.length > 0) {
    ctx.events.push({
      type: 'cards-revealed',
      seatId: seat.id,
      cardIds: revealedCards.map((c) => c.id),
      cardNames: revealedCards.map((c) => c.name),
    })
  }
  if (foundCreature) {
    foundCreature.ownerSeatId = seat.id
    const beforeLen = ctx.events.length
    const placed = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, foundCreature, ctx.events, 'library')
    if (placed.ok && placed.entered) {
      const ev = ctx.events.slice(beforeLen).find((e) => e?.type === 'permanent-entered' && e.cardId === foundCreature.id)
      if (ev) { ev.wasCast = false; ev.enteredFromZone = 'library'; ev.enteredFromSeatId = seat.id }
    }
  }
  if (revealed.length > 0) {
    shuffleInPlace(revealed)
    seat.mainDeck.unshift(...revealed)
    seat.deckCount = seat.mainDeck.length
  }
}

function shuffleInPlace(array) {
  for (let i = array.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1)
    ;[array[i], array[j]] = [array[j], array[i]]
  }
}

// ============================================================================
// 5. Land Mana Replacement Until End of Turn (#24 Hall of Gemstone, #25 Pale Moon)
// ============================================================================
export const addGlobalLandManaReplacement = defineOp({
  op: 'addGlobalLandManaReplacement',
  fields: {
    color: optional(literal('white', 'blue', 'black', 'red', 'green', 'colorless')),
    colorFromBinding: optional(BINDING_NAME),
    coloredOnly: optional(literal(true)),
    nonbasicOnly: optional(literal(true)),
  },
  execute(ctx, step) {
    const color = step.colorFromBinding
      ? (ctx.bindings[step.colorFromBinding]?.value ?? ctx.bindings[step.colorFromBinding])
      : step.color
    if (!MANA_COLORS.includes(color)) return undefined
    addLandManaUntilEndOfTurn(ctx.turnState, null, {
      color,
      allPlayers: true,
      ...(step.coloredOnly ? { coloredOnly: true } : {}),
      ...(step.nonbasicOnly ? { nonbasicOnly: true } : {}),
    })
    return undefined
  },
  describe: () => 'replace mana produced by lands tapped for mana until end of turn',
})

// #55 Chaos Mutation: exile each targeted creature, and for each exiled creature, its controller reveals until creature -> BF.
export const chaosMutationResolve = defineOp({
  op: 'chaosMutationResolve',
  fields: {
    targetCardIds: arrayOf(string({ maxLength: 64 }), { min: 0, max: 100 }),
  },
  execute(ctx, step) {
    const exiledControllers = []
    for (const cardId of step.targetCardIds ?? []) {
      const found = findBattlefieldCard(ctx.seats, cardId)
      if (!found) continue
      const controllerSeat = found.seat
      const exiled = exilePermanentForRules(ctx.seats, ctx.turnState, cardId, ctx.events)
      if (exiled) exiledControllers.push(controllerSeat)
    }
    for (const seat of exiledControllers) {
      revealUntilCreatureToBattlefield(ctx, seat)
    }
    return undefined
  },
  describe: () => 'exile target creatures and reveal replacements',
})

// #6 Collision of Realms: Each player shuffles all creatures they own into their library.
// Each player who shuffled a nontoken creature into their library this way reveals until a creature card -> BF, rest bottom random.
export const collisionOfRealmsResolve = defineOp({
  op: 'collisionOfRealmsResolve',
  fields: {},
  execute(ctx) {
    const activeSeats = ctx.seats.filter((s) => !s.isEliminated)
    const shuffledNontokenSeatIds = new Set()
    const shuffledAnySeatIds = new Set()
    for (const controller of activeSeats) {
      const bf = controller.battlefieldCards ?? []
      for (let i = bf.length - 1; i >= 0; i -= 1) {
        const card = bf[i]
        const chars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(card, chars)) continue
        const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : controller.id
        const owner = ctx.seats.find((s) => s.id === ownerSeatId && !s.isEliminated) ?? controller
        clearCardAttachments(ctx.seats, card.id)
        countBattlefieldExit(card)
        bf.splice(i, 1)
        controller.battlefieldCount = bf.length
        shuffledAnySeatIds.add(owner.id)
        if (card.isToken !== true) {
          owner.mainDeck ??= []
          owner.mainDeck.push(cleanCardForLibrary(card))
          owner.deckCount = owner.mainDeck.length
          shuffledNontokenSeatIds.add(owner.id)
        }
        ctx.events.push({
          type: 'permanent-left-battlefield',
          cardId: card.id,
          seatId: controller.id,
          ownerSeatId: owner.id,
          cardName: card.name,
          destination: 'library',
        })
      }
    }
    for (const seat of activeSeats) {
      if (shuffledAnySeatIds.has(seat.id)) {
        shuffleLibraryForEffect(seat, ctx.events)
      }
    }
    for (const seat of activeSeats) {
      if (shuffledNontokenSeatIds.has(seat.id)) {
        revealUntilCreatureToBattlefield(ctx, seat)
      }
    }
    return undefined
  },
  describe: () => 'shuffle all creatures into libraries and reveal replacements',
})

// ---------------------------------------------------------------------------
// 16. Zombie Boa (#42): Choose a color. Whenever this creature becomes blocked
//     by a creature of that color this turn, destroy that creature.
// ---------------------------------------------------------------------------
const p64dZombieBoa = defineOp({
  op: 'p64dZombieBoa',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (!resume.answer) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'Zombie Boa: Choose a color.',
          options: [
            { value: 'W', label: 'White' },
            { value: 'U', label: 'Blue' },
            { value: 'B', label: 'Black' },
            { value: 'R', label: 'Red' },
            { value: 'G', label: 'Green' },
          ],
        },
        state: {},
      }
    }
    const color = resume.answer.value
    const src = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!color || !src) return undefined
    createDelayedTrigger(ctx, {
      label: `Whenever ${src.card.name} becomes blocked by a creature of the chosen color this turn, destroy that creature.`,
      when: { events: ['creature-blocks-attacker'], card: { cardId: src.card.id }, p64dBlockerColor: color },
      repeat: 'thisTurn',
      expires: 'endOfTurn',
      eventBindings: { blocker: 'eventBlockerCard' },
      program: [{ op: 'destroy', objects: { binding: 'blocker' } }],
    })
    return undefined
  },
  describe: () => 'choose a color and create a delayed trigger destroying blockers of that color this turn',
})

// ---------------------------------------------------------------------------
// 50. Desert Warfare (#51): Schedule returning event card from graveyard to
//     battlefield under your control at the beginning of your next end step.
// ---------------------------------------------------------------------------
const p64eDesertWarfareDelayedReturn = defineOp({
  op: 'p64eDesertWarfareDelayedReturn',
  fields: { cardFrom: optional(BINDING_NAME) },
  execute(ctx, step) {
    const bound = step.cardFrom ? ctx.bindings?.[step.cardFrom] : null
    const cardId = (Array.isArray(bound) ? bound[0] : bound)?.cardId ?? ctx.stackObject.triggerEventCardId
    if (typeof cardId !== 'string') return undefined
    createDelayedTrigger(ctx, {
      when: { events: ['turn-end-step-begins'], seat: 'you' },
      label: 'Desert Warfare: put Desert card onto the battlefield under your control.',
      program: [{ op: 'p64eReturnCardFromGraveyardUnderYourControl', cardId }],
    })
    return undefined
  },
  describe: () => 'schedule Desert card return from graveyard at your next end step',
})

// ---------------------------------------------------------------------------
// 8. Ghired's Belligerence (#13): Deal X divided damage among target creatures;
//    whenever a creature dealt damage this way dies this turn, populate.
// ---------------------------------------------------------------------------
const p64eGhiredBelligerence = defineOp({
  op: 'p64eGhiredBelligerence',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    let res
    if (resume.state?.__replDamage) {
      res = runResumableDamageBatch(ctx, [], resume)
    } else {
      const targetIds = slotCardIds(ctx)
      const divArr = slotVal(ctx, 'divisions')
      const divMap = slotVal(ctx, 'targetDamageDivisions') ?? slotVal(ctx, 'damageDivisions')
        ?? (Array.isArray(divArr) ? Object.fromEntries(targetIds.map((id, i) => [id, divArr[i] ?? 0])) : {})
      const totalX = Number.isSafeInteger(slotVal(ctx, 'xValue')) ? slotVal(ctx, 'xValue') : 0
      const items = []
      for (let i = 0; i < targetIds.length; i += 1) {
        const id = targetIds[i]
        const live = findBattlefieldCard(ctx.seats, id)
        if (!live) continue
        const amt = Number.isSafeInteger(divMap[id]) ? divMap[id]
          : (Array.isArray(divMap) && Number.isSafeInteger(divMap[i]) ? divMap[i]
            : (targetIds.length === 1 ? totalX : 1))
        if (amt <= 0) continue
        items.push({ targetCardId: id, amount: amt })
      }
      res = runResumableDamageBatch(ctx, items, {})
    }
    if (res.decision) return res
    const seen = new Set()
    for (const entry of res.dealt ?? []) {
      if (typeof entry.targetCardId !== 'string' || !(entry.amount > 0) || seen.has(entry.targetCardId)) continue
      seen.add(entry.targetCardId)
      createDelayedTrigger(ctx, {
        when: { events: ['creature-died'], card: { cardId: entry.targetCardId } },
        expires: 'endOfTurn',
        label: "Ghired's Belligerence: populate.",
        program: [
          {
            do: 'chooseObjects',
            chooser: 'you',
            min: 1,
            max: 1,
            bind: 'popToken',
            prompt: "Ghired's Belligerence: choose a creature token you control to populate.",
            from: { controller: 'you', types: ['Creature'], token: true },
          },
          { op: 'createTokenCopy', of: 'creature', objects: { binding: 'popToken' } },
        ],
      })
    }
    return undefined
  },
  describe: () => "Ghired's Belligerence divided damage and dies-populate delayed triggers",
})

// ---------------------------------------------------------------------------
// 7. Unpredictable Cyclone (#12): Exile from top until sharing card type with
//    cycled card; may cast free; put uncast exiled cards on bottom random order.
// ---------------------------------------------------------------------------
const p64eUnpredictableCyclone = defineOp({
  op: 'p64eUnpredictableCyclone',
  decides: true,
  fields: { cycledTypeLine: optional(string({ maxLength: 200 })) },
  execute(ctx, step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    if (resume?.state) {
      const restIds = resume.state.exiledIds ?? []
      const stillInExile = []
      for (const id of restIds) {
        const card = removeFromExile(seat, id)
        if (card) stillInExile.push(card)
      }
      if (stillInExile.length > 0) {
        const shuffled = shuffleCardsCopy(stillInExile)
        seat.mainDeck.unshift(...shuffled)
        seat.deckCount = seat.mainDeck.length
      }
      return undefined
    }
    const cycledTypeLine = step.cycledTypeLine ?? ctx.stackObject.cycledCardTypeLine ?? ''
    const exiled = []
    let hit = null
    while ((seat.mainDeck ?? []).length > 0) {
      const top = seat.mainDeck.pop()
      seat.deckCount = seat.mainDeck.length
      seat.exileCards.push(top)
      seat.exileCount = seat.exileCards.length
      exiled.push(top)
      if (sharesCardType(top.type_line, cycledTypeLine)) {
        hit = top
        break
      }
    }
    if (!hit || isLandCard(hit)) {
      const stillInExile = []
      for (const c of exiled) {
        const removed = removeFromExile(seat, c.id)
        if (removed) stillInExile.push(removed)
      }
      if (stillInExile.length > 0) {
        seat.mainDeck.unshift(...shuffleCardsCopy(stillInExile))
        seat.deckCount = seat.mainDeck.length
      }
      return undefined
    }
    const hitDef = getCardSpellDefinition(hit)
    return {
      decision: {
        type: 'castOffer',
        chooserSeatId: seat.id,
        sourceZone: 'effect',
        prompt: `Unpredictable Cyclone: you may cast ${hit.name} without paying its mana cost.`,
        options: [{
          id: hit.id,
          name: String(hit.name ?? 'Card').slice(0, 200),
          seatId: seat.id,
          zone: 'exile',
          free: true,
          spellCard: { ...structuredClone(hit), ...(hitDef ? { rulesSpell: hitDef } : {}) },
        }],
      },
      state: { exiledIds: exiled.map((c) => c.id) },
    }
  },
  describe: () => 'Unpredictable Cyclone cycling draw replacement',
})

// ============================================================================
// #59 Forbidden Crypt: If you would draw a card, return a card from your
//     graveyard to your hand instead. If you can't, you lose the game.
// ============================================================================
const p65aForbiddenCryptDrawReplacement = defineOp({
  op: 'p65aForbiddenCryptDrawReplacement',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    if (resume?.state) {
      const chosenId = resume.answer?.cardIds?.[0] ?? resume.answer?.selectedCardIds?.[0] ?? resume.answer?.value
      const idx = (seat.graveyardCards ?? []).findIndex((c) => c.id === chosenId)
      if (idx >= 0) {
        const [card] = seat.graveyardCards.splice(idx, 1)
        seat.graveyardCount = seat.graveyardCards.length
        seat.handCards ??= []
        seat.handCards.push(card)
        seat.handCount = seat.handCards.length
        ctx.events.push({ type: 'card-moved', seatId: seat.id, cardId: card.id, cardName: card.name, from: 'graveyard', to: 'hand' })
      }
      return undefined
    }
    const gy = seat.graveyardCards ?? []
    if (gy.length === 0) {
      seat.pendingLossReason = 'effect'
      return undefined
    }
    if (gy.length === 1) {
      const [card] = seat.graveyardCards.splice(0, 1)
      seat.graveyardCount = seat.graveyardCards.length
      seat.handCards ??= []
      seat.handCards.push(card)
      seat.handCount = seat.handCards.length
      ctx.events.push({ type: 'card-moved', seatId: seat.id, cardId: card.id, cardName: card.name, from: 'graveyard', to: 'hand' })
      return undefined
    }
    return {
      decision: {
        type: 'chooseObjects',
        chooserSeatId: seat.id,
        prompt: 'Forbidden Crypt: Choose a card from your graveyard to return to your hand.',
        min: 1,
        max: 1,
        options: gy.map((c) => ({ id: c.id, name: c.name, seatId: seat.id })),
      },
      state: { seatId: seat.id },
    }
  },
})

// ============================================================================
// #80 Pure Intentions: Whenever a spell or ability an opponent controls causes
//     you to discard cards this turn, return those cards from your graveyard to
//     your hand.
// ============================================================================
const p65aPureIntentionsDelay = defineOp({
  op: 'p65aPureIntentionsDelay',
  fields: {},
  execute(ctx) {
    createDelayedTrigger(ctx, {
      label: 'Pure Intentions: Return cards discarded by an opponent this turn from your graveyard to your hand.',
      when: {
        events: ['card-discarded'],
        seat: 'you',
      },
      repeat: 'thisTurn',
      expires: 'endOfTurn',
      eventBindings: {
        discardedCards: 'eventCard',
        discardCause: 'eventSourceController',
      },
      program: [
        {
          do: 'if',
          condition: {
            playerMatches: {
              player: { binding: 'discardCause' },
              where: { relation: 'opponent' },
            },
          },
          then: [{ op: 'returnBoundGraveyardCardsToHand', cards: 'discardedCards' }],
        },
      ],
    })
    return undefined
  },
})

// ============================================================================
// 26. p65cScheduleDelayedSpellCopy — Sea Gate Stormcaller: copy next instant or
//     sorcery spell with MV <= 2 you cast this turn (once, or twice if kicked)
// ============================================================================
const p65cScheduleDelayedSpellCopy = defineOp({
  op: 'p65cScheduleDelayedSpellCopy',
  fields: {
    maxManaValue: integer({ min: 0, max: 20 }),
    copies: integer({ min: 1, max: 5 }),
  },
  execute(ctx, step) {
    ctx.turnState.delayedTriggers ??= []
    ctx.turnState.delayedTriggers.push({
      id: randomUUID(),
      controllerSeatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId,
      sourceName: ctx.stackObject.cardSnapshot?.name ?? 'Sea Gate Stormcaller',
      label: `Copy the next instant or sorcery spell with mana value ${step.maxManaValue} or less you cast this turn${step.copies > 1 ? ` ${step.copies} times` : ''}.`,
      when: {
        events: ['spell-cast'],
        seatId: ctx.stackObject.controllerSeatId,
        where: { anyTypes: ['Instant', 'Sorcery'], statCompare: { stat: 'manaValue', compare: 'lte', to: step.maxManaValue } },
      },
      expires: 'endOfTurn',
      bindings: {},
      program: [{ op: 'p65cCopyCastSpellWithExceptions', stackObjectId: 'eventStackObject', count: step.copies, mayChooseNewTargets: true }],
      createdTurnNumber: ctx.turnState.turnNumber ?? 1,
    })
    return undefined
  },
  describe: () => 'schedule copying the next qualifying instant or sorcery spell you cast this turn',
})

// ============================================================================
// #82 Abundance:
//     Choose land or nonland and reveal cards from the top of your library
//     until you reveal a card of the chosen kind. Put that card into your hand
//     and put all other cards revealed this way on the bottom of your library
//     in any order.
// ============================================================================
const p65eAbundanceDraw = defineOp({
  op: 'p65eAbundanceDraw',
  decides: true,
  fields: {
    randomOrder: optional(boolean()),
    prompt: optional(string({ maxLength: 200 })),
  },
  execute(ctx, step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    if (!resume?.state) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: you.id,
          prompt: step.prompt ?? 'Abundance: Choose land or nonland.',
          options: [
            { value: 'land', label: 'Land' },
            { value: 'nonland', label: 'Nonland' },
          ],
        },
        state: { phase: 'kind' },
      }
    }
    const wantLand = resume.answer?.value === 'land'
    const deck = you.mainDeck ?? []
    const revealed = []
    let matched = null
    const fromEnd = step.randomOrder === true
    while (deck.length > 0) {
      const top = fromEnd ? deck.pop() : deck.shift()
      const isLand = /\bLand\b/i.test(typeHead(top))
      if (isLand === wantLand) {
        matched = top
        break
      }
      revealed.push(top)
    }
    if (matched) {
      you.handCards.push(matched)
    }
    if (fromEnd) {
      for (let i = revealed.length - 1; i > 0; i -= 1) {
        const j = randomInt(i + 1)
        ;[revealed[i], revealed[j]] = [revealed[j], revealed[i]]
      }
      deck.unshift(...revealed)
    } else {
      for (const c of revealed) {
        deck.push(c)
      }
    }
    syncCounts(you)
    return undefined
  },
  describe: () => 'Abundance draw replacement: reveal until land or nonland, put in hand, rest on bottom',
})

const p65fRegisterSoulEcho = defineOp({
  op: 'p65fRegisterSoulEcho',
  fields: {},
  execute(ctx) {
    const source = liveSourceEntry(ctx)
    if (!source) return undefined
    registerSoulEchoShield(ctx.turnState, ctx.stackObject.controllerSeatId, source.card)
    return undefined
  },
  describe: () => 'activate Soul Echo damage-to-counter replacement until next upkeep',
})

// ---------------------------------------------------------------------------
// 20. scheduleNextActivationOrXCopy (Pit Automaton & Magus Lucea Kane)
// ---------------------------------------------------------------------------
export const scheduleNextActivationOrXCopy = defineOp({
  op: 'scheduleNextActivationOrXCopy',
  fields: {
    mode: literal('exhaustNonMana', 'xSpellOrAbility'),
  },
  execute(ctx, step) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const delayed = getRuntimeArray(ctx.turnState, 'delayedTriggers')
    if (step.mode === 'exhaustNonMana') {
      delayed.push({
        id: randomUUID(),
        controllerSeatId,
        sourceCardId: ctx.stackObject.sourceCardId,
        sourceName: ctx.stackObject.cardSnapshot?.name ?? 'Pit Automaton',
        label: 'When you next activate an exhaust ability that isn\'t a mana ability this turn, copy it.',
        when: { events: ['activated-ability-activated'], seatId: controllerSeatId, exhaustNonMana: true },
        expires: 'endOfTurn',
        createdTurnNumber: ctx.turnState.turnNumber,
        program: [{ op: 'copyStackObject', stackObjectId: { slot: 'targetStackObjectId' }, source: { slot: 'sourceStackObjectSnapshot' }, mayChooseNewTargets: true }],
        bindings: {},
      })
    } else {
      delayed.push({
        id: randomUUID(),
        controllerSeatId,
        sourceCardId: ctx.stackObject.sourceCardId,
        sourceName: ctx.stackObject.cardSnapshot?.name ?? 'Magus Lucea Kane',
        label: 'When you next cast a spell with {X} in its mana cost or activate an ability with {X} in its activation cost this turn, copy it.',
        when: { events: ['spell-cast', 'activated-ability-activated'], seatId: controllerSeatId, hasXInCost: true },
        expires: 'endOfTurn',
        createdTurnNumber: ctx.turnState.turnNumber,
        program: [{ op: 'copyStackObject', stackObjectId: { slot: 'targetStackObjectId' }, source: { slot: 'sourceStackObjectSnapshot' }, mayChooseNewTargets: true }],
        bindings: {},
      })
    }
    return undefined
  },
  describe: (step) => `schedule next ${step.mode} copy delayed trigger`,
})

export const REPLACEMENTS_DELAYED_OPS = [
  addGlobalLandManaReplacement,
  chaosMutationResolve,
  collisionOfRealmsResolve,
  p64dZombieBoa,
  p64eDesertWarfareDelayedReturn,
  p64eGhiredBelligerence,
  p64eUnpredictableCyclone,
  p65aForbiddenCryptDrawReplacement,
  p65aPureIntentionsDelay,
  p65cScheduleDelayedSpellCopy,
  p65eAbundanceDraw,
  p65fRegisterSoulEcho,
  scheduleNextActivationOrXCopy,
]
