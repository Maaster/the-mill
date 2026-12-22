// Comprehensive Rules domain effect operations: zones-bounce-blink.

import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { putFaceDownCardOntoBattlefield, putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { adjustPermanentCounter } from '../../../rules-state/rules-counters.mjs'
import { phaseOutPermanent } from '../../../rules-state/rules-phasing.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { arrayOf, boolean, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { defineAdaptedOp, isLandCard, readBoundCardIds, slotCardIds } from './op-context-helpers.mjs'
import { findCardInZone, pushContinuous } from './op-zone-helpers.mjs'

// ---------------------------------------------------------------------------
// 11. General Return-To-Battlefield Op (Rinoa #31, Otherworldly Escort #32, Nine-Lives Familiar #71, Senu #87).
// ---------------------------------------------------------------------------
const p64aReturnCardToBattlefield = defineOp({
  op: 'p64aReturnCardToBattlefield',
  fields: {
    fromZone: literal('graveyard', 'exile'),
    cardId: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    selfSource: optional(boolean()),
    tapped: optional(boolean()),
    attacking: optional(boolean()),
    underOwner: optional(boolean()),
    counterType: optional(string({ maxLength: 40 })),
    counterAmount: optional(QUANTITY),
    replaceCreatureSubtypes: optional(arrayOf(string({ maxLength: 40 }), { min: 1, max: 4 })),
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    let targetId = step.cardId
    if (!targetId && step.selfSource === true) targetId = ctx.stackObject.sourceCardId
    if (!targetId && step.cardFrom) targetId = readBoundCardIds(ctx, step.cardFrom)[0]
    if (typeof targetId !== 'string') return undefined
    const zoneKey = step.fromZone === 'exile' ? 'exileCards' : 'graveyardCards'
    const found = findCardInZone(ctx.seats, targetId, zoneKey)
    if (!found) return undefined
    const controller = step.underOwner === true
      ? ctx.seats.find((s) => s.id === (found.card.ownerSeatId ?? found.seat.id) && !s.isEliminated)
      : ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const [card] = found.seat[zoneKey].splice(found.idx, 1)
    if (zoneKey === 'exileCards') found.seat.exileCount = found.seat.exileCards.length
    else found.seat.graveyardCount = found.seat.graveyardCards.length
    // CR 400.7: a card entering the battlefield from another zone is a new object with no old counters.
    delete card.counters
    for (const key of Object.keys(card)) {
      if (/Counters$/.test(key) && Number.isSafeInteger(card[key])) delete card[key]
    }
    const count = step.counterType && step.counterAmount !== undefined ? evaluateQuantity(ctx, step.counterAmount) : 0
    if (step.tapped === true) card.rotation = 90
    putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, step.fromZone)
    const placed = findBattlefieldCard(ctx.seats, card.id)
    if (!placed) return undefined
    if (step.tapped === true) placed.card.rotation = 90
    if (step.counterType && count > 0) {
      adjustPermanentCounter(placed.card, step.counterType, count)
      ctx.events.push({ type: 'counter-added', cardId: placed.card.id, seatId: controller.id, counterType: step.counterType, amount: count })
    }
    if (Array.isArray(step.replaceCreatureSubtypes) && step.replaceCreatureSubtypes.length > 0) {
      pushContinuous(ctx, {
        targetCardId: placed.card.id,
        targetExits: placed.card.battlefieldExits ?? 0,
        duration: 'permanent',
        layer: 'type',
        operation: { type: 'replaceCreatureSubtypes', subtypes: [...step.replaceCreatureSubtypes] },
      })
    }
    if (step.attacking === true) {
      const defender = ctx.seats.find((s) => s.id !== controller.id && !s.isEliminated)
      if (defender) {
        ctx.turnState.attackers ??= []
        if (!ctx.turnState.attackers.some((a) => (typeof a === 'string' ? a : a.cardId) === placed.card.id)) {
          ctx.turnState.attackers.push({ cardId: placed.card.id, seatId: controller.id, defenderSeatId: defender.id })
        }
        ctx.events.push({
          type: 'permanent-entered',
          cardId: placed.card.id,
          seatId: controller.id,
          enteredAttacking: true,
          defenderSeatId: defender.id,
        })
      }
    }
    if (step.bind) ctx.bindings[step.bind] = [{ cardId: placed.card.id, seatId: controller.id }]
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 6. Change of Plans (#9): Each of X target creatures you control connive.
//    You may have any number of them phase out.
// ---------------------------------------------------------------------------
const p64eChangeOfPlans = defineOp({
  op: 'p64eChangeOfPlans',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const state = resume?.state ?? {
      phase: 'connive',
      remainingIds: [...slotCardIds(ctx)],
      allTargetIds: [...slotCardIds(ctx)],
      awaitingDiscardFor: null,
    }
    if (state.phase === 'connive') {
      if (state.awaitingDiscardFor) {
        const chosenId = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0] ?? resume.answer?.value
        const idx = (controller.handCards ?? []).findIndex((c) => c.id === chosenId)
        if (idx >= 0) {
          const [discarded] = controller.handCards.splice(idx, 1)
          controller.handCount = controller.handCards.length
          putCardIntoGraveyard(controller, discarded, { from: 'hand', seats: ctx.seats, turnState: ctx.turnState })
          ctx.events.push({
            type: 'card-discarded',
            seatId: controller.id,
            cardId: discarded.id,
            cardName: discarded.name,
            sourceControllerSeatId: controller.id,
          })
          if (!isLandCard(discarded)) {
            const live = findBattlefieldCard(ctx.seats, state.awaitingDiscardFor)
            if (live) {
              adjustPermanentCounter(live.card, '+1/+1', 1)
              ctx.events.push({ type: 'counter-added', seatId: controller.id, cardId: live.card.id, counterType: '+1/+1', amount: 1 })
            }
          }
        }
        ctx.events.push({ type: 'creature-connived', cardId: state.awaitingDiscardFor, seatId: controller.id })
        state.awaitingDiscardFor = null
      }
      while (state.remainingIds.length > 0) {
        const nextId = state.remainingIds.shift()
        const live = findBattlefieldCard(ctx.seats, nextId)
        if (!live || live.seat.id !== controller.id) continue
        // Draw 1
        if ((controller.mainDeck ?? []).length > 0) {
          const drawn = controller.mainDeck.pop()
          controller.deckCount = controller.mainDeck.length
          controller.handCards.push(drawn)
          controller.handCount = controller.handCards.length
          ctx.events.push({ type: 'card-drawn', seatId: controller.id, cardId: drawn.id })
        }
        // Discard 1
        if ((controller.handCards ?? []).length > 0) {
          return {
            decision: {
              type: 'chooseObjects',
              chooserSeatId: controller.id,
              prompt: `Connive (${live.card.name}): discard a card.`,
              min: 1,
              max: 1,
              options: controller.handCards.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
            },
            state: { ...state, awaitingDiscardFor: nextId },
          }
        }
        ctx.events.push({ type: 'creature-connived', cardId: nextId, seatId: controller.id })
      }
      // After all connive, choose any number of the still-live target creatures to phase out
      const liveTargets = state.allTargetIds
        .map((id) => findBattlefieldCard(ctx.seats, id))
        .filter((e) => e && e.seat.id === controller.id)
      if (liveTargets.length === 0) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'Change of Plans: choose any number of those creatures to phase out.',
          min: 0,
          max: liveTargets.length,
          options: liveTargets.map((e) => ({ id: e.card.id, name: String(e.card.name ?? 'Card').slice(0, 200), seatId: e.card.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
        },
        state: { phase: 'phaseOut', allTargetIds: state.allTargetIds },
      }
    }
    const chosenIds = resume.answer?.selectedValues ?? resume.answer?.cardIds ?? []
    for (const id of chosenIds) {
      if (state.allTargetIds.includes(id)) {
        ctx.events.push(...phaseOutPermanent(ctx.seats, id))
      }
    }
    return undefined
  },
  describe: () => 'each target creature connives, then phase out any number of them',
})

// ---------------------------------------------------------------------------
// 8. #19 Hellcat, #33 Princess Yue, #56 Tom, Bert, and William:
//    return source from graveyard to battlefield with permanent characteristic overrides
// ---------------------------------------------------------------------------
const p65fReturnSelfTransformed = defineOp({
  op: 'p65fReturnSelfTransformed',
  fields: {
    variant: literal('hellcat', 'princessYue', 'tomBertWilliam'),
    under: optional(literal('you', 'owner')),
    tapped: optional(boolean()),
  },
  execute(ctx, step) {
    const cardId = ctx.stackObject.sourceCardId
    if (typeof cardId !== 'string') return undefined
    let holder = null
    let card = null
    for (const seat of ctx.seats) {
      const found = (seat.graveyardCards ?? []).find((c) => c.id === cardId)
      if (found) { holder = seat; card = found; break }
    }
    if (!holder || !card) return undefined
    // Check LKI type before dying for Princess Yue (nonland creature) and Tom, Bert, and William (creature).
    const lki = (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry?.cardId === cardId)
    const lkiTypeLine = String(lki?.characteristics?.typeLine ?? lki?.card?.type_line ?? card.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
    if (step.variant === 'princessYue') {
      if (!/\bCreature\b/i.test(lkiTypeLine) || /\bLand\b/i.test(lkiTypeLine)) return undefined
    } else if (step.variant === 'tomBertWilliam') {
      if (!/\bCreature\b/i.test(lkiTypeLine)) return undefined
    }
    const owner = ctx.seats.find((s) => s.id === (card.ownerSeatId ?? holder.id)) ?? holder
    const targetSeat = step.under === 'you'
      ? (ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated) ?? owner)
      : owner
    // Remove from graveyard and put onto battlefield
    holder.graveyardCards = holder.graveyardCards.filter((c) => c.id !== card.id)
    holder.graveyardCount = holder.graveyardCards.length
    const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, targetSeat, card, ctx.events, 'graveyard')
    if (!entered) {
      putCardIntoGraveyard(holder, card, { from: 'graveyard', seats: ctx.seats, turnState: ctx.turnState })
      return undefined
    }
    if (step.tapped === true) {
      card.rotation = 90
      card.tapped = true
    }
    const exits = card.battlefieldExits ?? 0
    if (step.variant === 'hellcat') {
      adjustPermanentCounter(card, '+1/+1', 1)
      ctx.events.push({ type: 'counter-added', cardId: card.id, seatId: targetSeat.id, counterType: '+1/+1', amount: 1 })
      pushContinuous(ctx, {
        targetCardId: card.id,
        targetBattlefieldExits: exits,
        sourceCardId: card.id,
        controllerSeatId: targetSeat.id,
        duration: 'permanent',
        layer: 'ability',
        operation: { type: 'removeAllAbilities' },
      })
      pushContinuous(ctx, {
        targetCardId: card.id,
        targetBattlefieldExits: exits,
        sourceCardId: card.id,
        controllerSeatId: targetSeat.id,
        duration: 'permanent',
        layer: 'ability',
        operation: { type: 'addKeywords', keywords: ['Haste'] },
      })
    } else if (step.variant === 'princessYue') {
      // "She's a land named Moon. She gains '{T}: Add {C}.' (She's still legendary.)"
      pushContinuous(ctx, {
        targetCardId: card.id,
        targetBattlefieldExits: exits,
        sourceCardId: card.id,
        controllerSeatId: targetSeat.id,
        duration: 'permanent',
        layer: 'type',
        operation: { type: 'setTypeLine', typeLine: 'Legendary Land' },
      })
      pushContinuous(ctx, {
        targetCardId: card.id,
        targetBattlefieldExits: exits,
        sourceCardId: card.id,
        controllerSeatId: targetSeat.id,
        duration: 'permanent',
        layer: 'text',
        operation: { type: 'setName', name: 'Moon' },
      })
      card.copiedActivatedAbilities = [
        ...(Array.isArray(card.copiedActivatedAbilities) ? card.copiedActivatedAbilities : []),
        {
          kind: 'ruleSequence',
          manaCost: { generic: 0 },
          tapCost: true,
          manaAbility: true,
          sacrificeSource: false,
          instructions: [{ type: 'addMana', seatId: 'controller', color: 'colorless', amount: 1 }],
        },
      ]
    } else if (step.variant === 'tomBertWilliam') {
      // "They're an artifact. (They're no longer a creature.)"
      pushContinuous(ctx, {
        targetCardId: card.id,
        targetBattlefieldExits: exits,
        sourceCardId: card.id,
        controllerSeatId: targetSeat.id,
        duration: 'permanent',
        layer: 'type',
        operation: { type: 'setTypeLine', typeLine: 'Legendary Artifact' },
      })
    }
    return undefined
  },
  describe: (step) => `return source to battlefield (${step.variant})`,
})

// ---------------------------------------------------------------------------
// 18. #55 Time and Tide: simultaneously phase in all phased-out creatures and
//     phase out all creatures with phasing
// ---------------------------------------------------------------------------
const p65fTimeAndTide = defineOp({
  op: 'p65fTimeAndTide',
  fields: {},
  execute(ctx) {
    // Snapshot both sets BEFORE mutating anything so they happen simultaneously!
    const toPhaseOut = []
    for (const seat of ctx.seats) {
      if (seat.isEliminated) continue
      for (const perm of seat.battlefieldCards ?? []) {
        const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(perm, ch)) continue
        const hasPhasing = (ch.keywords ?? []).some((k) => String(k).toLocaleLowerCase('en') === 'phasing')
        if (hasPhasing) toPhaseOut.push(perm.id)
      }
    }
    const groupsToPhaseIn = []
    for (const seat of ctx.seats) {
      if (seat.isEliminated) continue
      const remaining = []
      for (const group of seat.phasedOutPermanentGroups ?? []) {
        const firstEntry = group?.cards?.[0]
        const host = firstEntry?.card ?? firstEntry ?? group?.card
        const isHostCreature = host && /\bCreature\b/i.test(String(host.type_line ?? '').split(/\s+[—-]\s+/, 1)[0])
        if (isHostCreature) {
          groupsToPhaseIn.push({ seat, group })
        } else {
          remaining.push(group)
        }
      }
      seat.phasedOutPermanentGroups = remaining
    }
    // Phase out creatures with phasing
    for (const cardId of toPhaseOut) {
      const phased = phaseOutPermanent(ctx.seats, cardId, null, ctx.stackObject.controllerSeatId, null, false, null)
      ctx.events.push(...phased)
    }
    // Phase in previously phased-out creatures (and their attached cards)
    for (const { seat, group } of groupsToPhaseIn) {
      const rawCards = Array.isArray(group.cards) ? group.cards : (group.card ? [group.card] : [])
      for (const entry of rawCards) {
        const card = entry?.card ?? entry
        if (!card) continue
        delete card.phasedOut
        const destSeatId = entry?.controllerSeatId ?? card.controllerSeatId ?? seat.id
        const destSeat = ctx.seats.find((s) => s.id === destSeatId) ?? seat
        if (!destSeat.battlefieldCards.some((c) => c.id === card.id)) {
          destSeat.battlefieldCards.push(card)
        }
        ctx.events.push({ type: 'permanent-phased-in', cardId: card.id, seatId: destSeat.id })
      }
    }
    return undefined
  },
  describe: () => 'simultaneously phase in all phased-out creatures and phase out creatures with phasing',
})

export const putHandFaceDown = defineOp({
  op: 'putHandFaceDown',
  fields: {
    player: optional(PLAYER_REF),
    cardsFrom: BINDING_NAME,
    artifactCreature55: optional(literal(true)),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return undefined
    const bound = ctx.bindings?.[step.cardsFrom]
    const list = Array.isArray(bound) ? bound : bound ? [bound] : []
    const ids = list.map((e) => e?.cardId ?? e?.value).filter((id) => typeof id === 'string')
    for (const cardId of ids) {
      const idx = (seat.handCards ?? []).findIndex((c) => c.id === cardId)
      if (idx < 0) continue
      const [card] = seat.handCards.splice(idx, 1)
      seat.handCount = seat.handCards.length
      putFaceDownCardOntoBattlefield(seat, card, 'morph', ctx.turnState)
      if (step.artifactCreature55 === true) {
        delete card.isMorphedFaceDown
        card.isArtifactCreature55FaceDown = true
        card.isFaceDown = true
      }
      ctx.events.push({
        type: 'permanent-entered',
        seatId: seat.id,
        ownerSeatId: card.ownerSeatId ?? seat.id,
        cardId: card.id,
        cardName: '',
        typeLine: step.artifactCreature55 === true ? 'Artifact Creature' : 'Creature',
      })
    }
    return undefined
  },
  describe: () => 'put hand cards onto the battlefield face down',
})

// ---------------------------------------------------------------------------
// 20. Pair o' Dice Lost (#35): return any number of graveyard cards with total MV <= X
// ---------------------------------------------------------------------------
const p64fReturnGraveyardTotalMv = defineAdaptedOp({
  op: 'p64fReturnGraveyardTotalMv',
  decides: true,
  fields: {
    maxMv: QUANTITY,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined

    let state = resume.state ? { ...resume.state, chosenIds: [...resume.state.chosenIds] } : null
    if (!state) {
      const budget = Math.max(0, evaluateQuantity(ctx, step.maxMv))
      state = { budget, spent: 0, chosenIds: [], done: false }
    } else if (resume.stage === 'pickCard') {
      const pickedIds = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds : []
      if (pickedIds.length === 0) {
        state.done = true
      } else {
        const picked = (controller.graveyardCards ?? []).find((c) => c.id === pickedIds[0])
        if (picked && !state.chosenIds.includes(picked.id)) {
          const mv = Number.isSafeInteger(picked.cmc) ? Math.max(0, picked.cmc) : 0
          if (state.spent + mv <= state.budget) {
            state.chosenIds.push(picked.id)
            state.spent += mv
          }
        }
      }
    }

    if (!state.done) {
      const remainingBudget = state.budget - state.spent
      const eligible = (controller.graveyardCards ?? []).filter((c) => {
        if (state.chosenIds.includes(c.id)) return false
        const mv = Number.isSafeInteger(c.cmc) ? Math.max(0, c.cmc) : 0
        return mv <= remainingBudget
      })
      if (eligible.length > 0) {
        return {
          suspend: {
            stage: 'pickCard',
            state,
            decision: {
              kind: 'chooseCards',
              chooserSeatId: controller.id,
              prompt: `Pair o' Dice Lost: choose a graveyard card to return to hand (remaining mana value budget: ${remainingBudget}, or decline to stop).`,
              min: 0,
              max: 1,
              cards: eligible.map((c) => ({ cardId: c.id, name: c.name, typeLine: c.type_line, zone: 'graveyard', ownerSeatId: controller.id })),
              optional: true,
            },
          },
        }
      }
    }

    controller.handCards ??= []
    for (const id of state.chosenIds) {
      const idx = (controller.graveyardCards ?? []).findIndex((c) => c.id === id)
      if (idx === -1) continue
      const [card] = controller.graveyardCards.splice(idx, 1)
      controller.handCards.push(card)
      ctx.events.push({ type: 'card-returned-from-graveyard', cardId: card.id, seatId: controller.id, destination: 'hand' })
    }
    controller.graveyardCount = (controller.graveyardCards ?? []).length
    controller.handCount = controller.handCards.length
    return undefined
  },
  describe: () => 'return any number of graveyard cards with total mana value <= X to hand',
})

export const ZONES_BOUNCE_BLINK_OPS = [
  p64aReturnCardToBattlefield,
  p64eChangeOfPlans,
  p64fReturnGraveyardTotalMv,
  p65fReturnSelfTransformed,
  p65fTimeAndTide,
  putHandFaceDown,
]
