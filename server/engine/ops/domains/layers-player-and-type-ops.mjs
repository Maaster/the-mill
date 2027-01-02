// Comprehensive Rules domain effect operations: layers-pt-type-color.

import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getCreatureTypes,
  hasEveryCreatureType,
  isCreature,
} from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import {
  canSacrificePermanentForRules,
  changeLifeTotalForRules,
  sacrificePermanentForRules,
} from '../../../rules-state.mjs'
import { returnCardToGraveyardUnmoved } from '../../../rules-state/graveyard-moves.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { discardFromHandForRules } from '../../../rules-state/rules-discard.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { notePublicReveals } from '../../damage-history.mjs'
import { cardsShareCardType, getCardTypesOfTypeLine } from '../../domains/combat-statics.mjs'
import { recordForageThisTurn } from '../../domains/zone-and-target-rules.mjs'
import { cardTypeLineInZone } from '../../object-characteristics.mjs'
import { randomInt } from '../../random.mjs'
import {
  BINDING_NAME,
  OBJECT_SET,
  PLAYER_REF,
  PLAYER_SET,
  resolveObjects,
  resolvePlayer,
  resolvePlayers,
} from '../../refs.mjs'
import { integer, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  apnapSeats,
  getEffectiveCardToughness,
  isCreatureCard,
  opponentsInTurnOrder,
  pickedIds,
  seatsInTurnOrder,
} from './op-context-helpers.mjs'
import {
  pushContinuous,
  putCardsOnLibraryBottomRandom,
  putOntoBattlefieldClean,
  removeFromGraveyard,
} from './op-zone-helpers.mjs'

// ============================================================================
// 11. Hypergenesis (#65): Repeat putting permanent from hand until full pass
// ============================================================================
const HYPERGENESIS_TYPES = /\b(?:Artifact|Creature|Enchantment|Land)\b/i

// ============================================================================
// 6. Piracy (#69) & Gather Specimens (#45): Player effects until end of turn
// ============================================================================
export const addP63fPlayerEffect = defineOp({
  op: 'addP63fPlayerEffect',
  fields: {
    kind: literal('tapOpponentLandsForMana', 'stealOpponentEnteringCreatures', 'lifeTotalCantChangeUntilYourNextTurn'),
    player: optional(PLAYER_REF),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return undefined
    if (step.kind === 'lifeTotalCantChangeUntilYourNextTurn') {
      addPlayerEffect(ctx.turnState, {
        kind: 'lifeTotalCantChange',
        seatId: seat.id,
        controllerSeatId: seat.id,
        expires: 'untilControllerNextTurn',
      })
      return undefined
    }
    addPlayerEffect(ctx.turnState, {
      kind: step.kind,
      seatId: seat.id,
      controllerSeatId: seat.id,
      expires: 'endOfTurn',
      expiresAtTurnNumber: ctx.turnState.turnNumber,
    })
    return undefined
  },
  describe: (step) => `add player effect ${step.kind}`,
})

// ---------------------------------------------------------------------------
// 4. Unified timed player permissions / restrictions (#23, #25, #29, #64, #65, #66, #69, #83)
// ---------------------------------------------------------------------------
export const addP64bPlayerEffect = defineOp({
  op: 'addP64bPlayerEffect',
  fields: {
    kind: literal(
      'castLimitRestOfTurn',
      'cantCastNonHand',
      'cantCastNamedSpell',
      'cantCastInstantOrSorceryNextTurn',
      'topLibraryPlayPayLife',
      'nextSpellPayLifeForManaValue',
      'copyNextNonManaAbility4PlusMana',
      'graveyardCreatureCastForageFinality',
    ),
    players: PLAYER_SET,
    duration: literal('endOfTurn', 'untilYourNextTurn', 'theirNextTurn'),
    remaining: optional(integer({ min: 0, max: 20 })),
    nameFrom: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const chosenName = step.nameFrom ? ctx.bindings[step.nameFrom]?.value : undefined
    const seats = resolvePlayers(ctx, step.players)
    for (const seat of seats) {
      const payload = {
        kind: step.kind,
        seatId: seat.id,
        sourceCardId: ctx.stackObject.sourceCardId ?? '',
        controllerSeatId,
        expires: step.duration === 'endOfTurn' ? 'endOfTurn'
          : step.duration === 'untilYourNextTurn' ? 'untilControllerNextTurn'
            : 'endOfSeatTurn',
        ...(step.duration === 'endOfTurn'
          ? { expiresAtTurnNumber: ctx.turnState.turnNumber }
          : step.duration === 'untilYourNextTurn'
            ? { expiresAtSeatNextTurn: controllerSeatId }
            : {}),
        ...(step.remaining !== undefined ? { remaining: step.remaining } : {}),
        ...(typeof chosenName === 'string' && chosenName ? { chosenName } : {}),
      }
      addPlayerEffect(ctx.turnState, payload)
    }
    return undefined
  },
  describe: (step) => `apply ${step.kind}`,
})

export const hypergenesisLoop = defineOp({
  op: 'hypergenesisLoop',
  decides: true,
  fields: {},
  execute(ctx, step, resume = {}) {
    const activeSeats = (ctx.seats ?? [])
      .filter((s) => s.resumeToken && !s.isEliminated)
      .sort((a, b) => a.id - b.id)
    if (activeSeats.length === 0) return undefined
    const startIdx = Math.max(0, activeSeats.findIndex((s) => s.id === ctx.stackObject.controllerSeatId))
    const order = [...activeSeats.slice(startIdx), ...activeSeats.slice(0, startIdx)].map((s) => s.id)

    let state = resume.state
    if (!state) {
      state = { order, index: 0, putThisRound: false, rounds: 0 }
    } else if (state.askingSeatId !== undefined) {
      const seat = ctx.seats.find((s) => s.id === state.askingSeatId && !s.isEliminated)
      const picked = resume.answer?.value
      let didPut = false
      if (seat && typeof picked === 'string' && picked !== 'decline') {
        const idx = (seat.handCards ?? []).findIndex((c) => c.id === picked)
        if (idx >= 0) {
          const [card] = seat.handCards.splice(idx, 1)
          seat.handCount = seat.handCards.length
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'hand')
          didPut = true
        }
      }
      state = {
        ...state,
        index: state.index + 1,
        putThisRound: state.putThisRound || didPut,
        askingSeatId: undefined,
      }
    }

    // Advance until we find a player with eligible cards or finish a round with nobody putting
    let guard = 0
    while (guard < 200) {
      guard += 1
      if (state.index >= state.order.length) {
        if (!state.putThisRound || state.rounds >= 50) return undefined
        state = { ...state, index: 0, putThisRound: false, rounds: state.rounds + 1 }
      }
      const seatId = state.order[state.index]
      const seat = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      const eligible = (seat?.handCards ?? []).filter((c) => HYPERGENESIS_TYPES.test(cardTypeLineInZone(c)))
      if (eligible.length === 0) {
        state = { ...state, index: state.index + 1 }
        continue
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: 'Hypergenesis: you may put an artifact, creature, enchantment, or land card from your hand onto the battlefield.',
          options: [
            ...eligible.slice(0, 100).map((c) => ({ value: c.id, label: String(c.name ?? 'Card').slice(0, 200) })),
            { value: 'decline', label: 'Decline' },
          ],
        },
        state: { ...state, askingSeatId: seat.id },
      }
    }
    return undefined
  },
  describe: () => 'repeat letting each player put a permanent card from hand onto the battlefield',
})

// ---------------------------------------------------------------------------
// 8. noteCreatureTypeOnPermanent (Volo, Itinerant Scholar / Volo's Journal)
// ---------------------------------------------------------------------------
export const noteCreatureTypeOnPermanent = defineOp({
  op: 'noteCreatureTypeOnPermanent',
  decides: true,
  fields: {
    objects: optional(OBJECT_SET),
    typesFromEventSpell: optional(literal(true)),
  },
  execute(ctx, step, resume = {}) {
    const [entry] = resolveObjects(ctx, step.objects ?? { source: true })
    if (!entry) return undefined
    const noted = Array.isArray(entry.card.notedCreatureTypes) ? entry.card.notedCreatureTypes : []
    const notedLower = new Set(noted.map((t) => t.toLowerCase()))

    if (resume.answer) {
      const chosen = resume.answer.value
      if (typeof chosen === 'string' && chosen.length > 0 && !notedLower.has(chosen.toLowerCase())) {
        entry.card.notedCreatureTypes = [...noted, chosen]
        ctx.events.push({ type: 'creature-type-noted', cardId: entry.card.id, creatureType: chosen })
      }
      return undefined
    }

    const spellSnap = ctx.stackObject?.triggerEventCardSnapshot ?? ctx.stackObject?.eventCardSnapshot
    const typeLine = String(spellSnap?.type_line ?? '').split('//', 1)[0]
    const [, subtypePart = ''] = typeLine.split(/\s+[—-]\s+/, 2)
    const subtypes = subtypePart.split(/\s+/).filter(Boolean)
      .filter((t) => !['Artifact', 'Creature', 'Enchantment', 'Land', 'Instant', 'Sorcery', 'Planeswalker', 'Battle',
        'Aura', 'Equipment', 'Vehicle', 'Food', 'Treasure', 'Clue', 'Blood', 'Saga', 'Class', 'Room', 'Curse',
        'Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(t))
    const unnoted = [...new Set(subtypes)].filter((t) => !notedLower.has(t.toLowerCase()))
    if (unnoted.length === 0) return undefined
    if (unnoted.length === 1) {
      entry.card.notedCreatureTypes = [...noted, unnoted[0]]
      ctx.events.push({ type: 'creature-type-noted', cardId: entry.card.id, creatureType: unnoted[0] })
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: ctx.stackObject.controllerSeatId,
        prompt: "Choose a creature type to note for Volo's Journal.",
        options: unnoted.map((t) => ({ value: t, label: t })),
      },
      state: { unnoted },
    }
  },
  describe: () => 'note an unnoted creature type on a permanent',
})

// ---------------------------------------------------------------------------
// 11. Cankerous Thirst (#33): If {B} was spent, may give target 1 -3/-3 until EOT.
//     If {G} was spent, may give target 2 +3/+3 until EOT.
// ---------------------------------------------------------------------------
const p64dCankerousThirst = defineOp({
  op: 'p64dCankerousThirst',
  decides: true,
  fields: {
    firstTarget: OBJECT_SET,
    secondTarget: OBJECT_SET,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const castSpent = ctx.stackObject?.castManaSpent
    const spentRaw = ctx.stackObject?.manaColorsSpent ?? ctx.stackObject?.spentManaColors ?? []
    const spent = new Set(spentRaw.map((c) => String(c).toUpperCase()))
    const spentBlack = (Number(castSpent?.black ?? 0) > 0) || spent.has('B') || spent.has('BLACK')
    const spentGreen = (Number(castSpent?.green ?? 0) > 0) || spent.has('G') || spent.has('GREEN')
    const phase = resume.state?.phase ?? 'black'

    if (phase === 'black') {
      const [t1] = resolveObjects(ctx, step.firstTarget)
      if (spentBlack && t1) {
        if (!resume.answer) {
          return {
            decision: {
              type: 'yesNo',
              chooserSeatId: controller.id,
              prompt: `Cankerous Thirst: Give ${t1.card.name} -3/-3 until end of turn?`,
              yesLabel: 'Yes (-3/-3)',
              noLabel: 'No',
            },
            state: { phase: 'black' },
          }
        }
        if (resume.answer.accepted === true || resume.answer.value === true || resume.answer.value === 'yes') {
          pushContinuous(ctx, {
            targetCardId: t1.card.id,
            sourceCardId: ctx.stackObject.sourceCardId,
            duration: 'untilEndOfTurn',
            layer: 'powerToughnessModify',
            operation: { type: 'modifyPowerToughness', power: -3, toughness: -3 },
          })
        }
      }
      return p64dCankerousThirst.execute(ctx, step, { state: { phase: 'green' } })
    }

    const [t2] = resolveObjects(ctx, step.secondTarget)
    if (spentGreen && t2) {
      if (!resume.answer) {
        return {
          decision: {
            type: 'yesNo',
            chooserSeatId: controller.id,
            prompt: `Cankerous Thirst: Give ${t2.card.name} +3/+3 until end of turn?`,
            yesLabel: 'Yes (+3/+3)',
            noLabel: 'No',
          },
          state: { phase: 'green' },
        }
      }
      if (resume.answer.accepted === true || resume.answer.value === true || resume.answer.value === 'yes') {
        pushContinuous(ctx, {
          targetCardId: t2.card.id,
          sourceCardId: ctx.stackObject.sourceCardId,
          duration: 'untilEndOfTurn',
          layer: 'powerToughnessModify',
          operation: { type: 'modifyPowerToughness', power: 3, toughness: 3 },
        })
      }
    }
    return undefined
  },
  describe: () => 'apply -3/-3 if {B} was spent and +3/+3 if {G} was spent',
})

// ---------------------------------------------------------------------------
// 12. Creeping Dread (#34): Each player chooses and simultaneously discards a card.
//     Each opponent who discarded a card sharing a card type with your discarded card loses 3 life.
// ---------------------------------------------------------------------------
const p64dCreepingDread = defineOp({
  op: 'p64dCreepingDread',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const players = seatsInTurnOrder(ctx, controllerSeatId, { liveOnly: true })
    const picks = resume.state?.picks ? [...resume.state.picks] : []
    let index = resume.state?.index ?? 0

    if (resume.answer && players[index]) {
      const cardId = pickedIds(resume.answer)[0] ?? null
      if (typeof cardId === 'string') picks.push({ seatId: players[index].id, cardId })
      index += 1
    }

    while (index < players.length) {
      const seat = players[index]
      const hand = seat.handCards ?? []
      if (hand.length === 0) { index += 1; continue }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: seat.id,
          prompt: 'Creeping Dread: Choose a card to discard.',
          min: 1,
          max: 1,
          options: hand.map((c) => ({ id: c.id, name: c.name, seatId: seat.id })),
        },
        state: { picks, index },
      }
    }

    // Simultaneously discard all chosen cards and record their card types.
    const discardedBySeat = new Map()
    for (const { seatId, cardId } of picks) {
      const seat = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      const card = seat?.handCards?.find((c) => c.id === cardId)
      if (!seat || !card) continue
      const typeLine = card.card_faces?.[0]?.type_line ?? card.type_line ?? ''
      discardedBySeat.set(seatId, typeLine)
      const res = discardFromHandForRules(ctx.seats, ctx.turnState, ctx.stackObject, seat, card.id, false, {}, ctx.events)
      if (res?.ok && Array.isArray(res.events)) ctx.events.push(...res.events)
    }
    const controllerTypeLine = discardedBySeat.get(controllerSeatId)
    if (controllerTypeLine) {
      for (const [seatId, typeLine] of discardedBySeat.entries()) {
        if (seatId === controllerSeatId) continue
        if (cardsShareCardType(controllerTypeLine, typeLine)) {
          const opp = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
          if (opp) changeLifeTotalForRules(ctx.seats, ctx.turnState, opp.id, -3, ctx.events)
        }
      }
    }
    return undefined
  },
  describe: () => 'each player discards a card; each opponent sharing a card type with your card loses 3 life',
})

// ---------------------------------------------------------------------------
// 30. Descendants' Fury (#76): May sacrifice one of the creatures in the combat
//     damage batch; if you do, reveal from top of library until you reveal a
//     creature card sharing a creature type with it, put onto battlefield, rest on bottom randomly.
// ---------------------------------------------------------------------------
const p64dDescendantsFury = defineOp({
  op: 'p64dDescendantsFury',
  decides: true,
  fields: { batchBinding: BINDING_NAME },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const rawBatch = [ctx.bindings[step.batchBinding]].flat().filter(Boolean)
    const eligible = []
    for (const entry of rawBatch) {
      const id = typeof entry === 'string' ? entry : entry.cardId
      const found = findBattlefieldCard(ctx.seats, id)
      if (!found || found.seat.id !== controller.id) continue
      if (!canSacrificePermanentForRules(ctx.seats, found.card.id)) continue
      eligible.push(found)
    }
    if (eligible.length === 0) return undefined
    if (!resume.answer) {
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: "Descendants' Fury: You may sacrifice one of those creatures.",
          min: 0,
          max: 1,
          options: eligible.map((f) => ({ id: f.card.id, name: f.card.name, seatId: controller.id })),
        },
        state: {},
      }
    }
    const sacId = pickedIds(resume.answer)[0] ?? null
    if (!sacId) return undefined
    const target = eligible.find((f) => f.card.id === sacId)
    if (!target) return undefined
    const sacChars = deriveCardCharacteristics(target.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    const sacHasAll = hasEveryCreatureType(target.card, sacChars)
    const sacTypes = new Set(getCreatureTypes(target.card, sacChars).map((t) => String(t).toLowerCase()))
    const sacRes = sacrificePermanentForRules(ctx.seats, ctx.turnState, target.card.id)
    if (sacRes && sacRes.ok === false) return undefined
    if (sacRes?.event) ctx.events.push(sacRes.event); else if (Array.isArray(sacRes?.events)) ctx.events.push(...sacRes.events)

    const deck = controller.mainDeck ?? []
    const revealed = []
    let hitCard = null
    while (deck.length > 0) {
      const top = deck.pop()
      revealed.push(top)
      const tl = top.card_faces?.[0]?.type_line ?? top.type_line ?? ''
      if (/\bCreature\b/i.test(tl)) {
        const topHasAll = hasEveryCreatureType(top)
        const topTypes = getCreatureTypes(top).map((t) => String(t).toLowerCase())
        const shares = (sacHasAll && (topHasAll || topTypes.length > 0))
          || (topHasAll && sacTypes.size > 0)
          || topTypes.some((t) => sacTypes.has(t))
        if (shares) {
          hitCard = top
          break
        }
      }
    }
    controller.libraryCount = deck.length
    if (revealed.length > 0) notePublicReveals(ctx.turnState, controller.id, revealed, ctx.events)
    const rest = revealed.filter((c) => c !== hitCard)
    if (hitCard) {
      const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, hitCard, ctx.events, 'library')
      if (!entered.ok || !entered.entered) rest.push(hitCard)
    }
    putCardsOnLibraryBottomRandom(controller, rest)
    return undefined
  },
  describe: () => 'optionally sacrifice one creature from the batch to reveal until a creature sharing a creature type enters',
})

// ---------------------------------------------------------------------------
// 31. Martyr's Bond (#77): Each opponent sacrifices a permanent of their choice
//     that shares a card type with the triggering permanent.
// ---------------------------------------------------------------------------
const p64dMartyrsBond = defineOp({
  op: 'p64dMartyrsBond',
  decides: true,
  fields: { dyingTypeLineBinding: BINDING_NAME },
  execute(ctx, step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const rawInfo = ctx.bindings[step.dyingTypeLineBinding]
    const dyingTypeLine = typeof rawInfo === 'string' ? rawInfo : (rawInfo?.typeLine ?? ctx.stackObject?.eventCardTypeLine ?? '')
    const dyingTypes = getCardTypesOfTypeLine(dyingTypeLine)
    if (dyingTypes.length === 0) return undefined
    const opponents = opponentsInTurnOrder(ctx, controllerSeatId)
    let index = resume.state?.index ?? 0

    if (resume.answer && index < opponents.length) {
      const opp = opponents[index]
      const sacId = pickedIds(resume.answer)[0] ?? null
      if (typeof sacId === 'string') {
        const found = findBattlefieldCard([opp], sacId)
        if (found && canSacrificePermanentForRules(ctx.seats, found.card.id)) {
          const sacRes = sacrificePermanentForRules(ctx.seats, ctx.turnState, found.card.id)
          if (sacRes?.event) ctx.events.push(sacRes.event); else if (Array.isArray(sacRes?.events)) ctx.events.push(...sacRes.events)
        }
      }
      index += 1
    }

    while (index < opponents.length) {
      const opp = opponents[index]
      const matching = (opp.battlefieldCards ?? []).filter((perm) => {
        if (!canSacrificePermanentForRules(ctx.seats, perm.id)) return false
        const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return cardsShareCardType(dyingTypeLine, chars?.typeLine ?? perm.type_line ?? '')
      })
      if (matching.length === 0) { index += 1; continue }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: opp.id,
          prompt: "Martyr's Bond: Choose a permanent you control that shares a card type to sacrifice.",
          min: 1,
          max: 1,
          options: matching.map((c) => ({ id: c.id, name: c.name, seatId: opp.id })),
        },
        state: { index },
      }
    }
    return undefined
  },
  describe: () => 'each opponent sacrifices a permanent sharing a card type with the dying permanent',
})

// ---------------------------------------------------------------------------
// 30. Danse Macabre (#58): Each player sacrifices a nontoken creature; roll
//     d20 + toughness of creature you sacrificed; 1-14 return 1 creature put
//     into GY this way under your control; 15+ return up to 2.
// ---------------------------------------------------------------------------
const p64eDanseMacabre = defineOp({
  op: 'p64eDanseMacabre',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const state = resume?.state ?? {
      phase: 'sacrifice',
      order: apnapSeats(ctx).map((s) => s.id),
      index: 0,
      chosenSacIds: [],
      controllerSacToughness: 0,
      putInGyIds: [],
    }
    if (state.phase === 'sacrifice') {
      if (resume?.state) {
        const seatId = state.order[state.index]
        const pickedId = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0]
        if (pickedId) state.chosenSacIds.push({ seatId, cardId: pickedId })
        state.index += 1
      }
      while (state.index < state.order.length) {
        const seat = ctx.seats.find((s) => s.id === state.order[state.index] && !s.isEliminated)
        const candidates = (seat?.battlefieldCards ?? []).filter((p) =>
          p.isToken !== true
          && isCreature(p, deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState))
          && canSacrificePermanentForRules(ctx.seats, p.id))
        if (seat && candidates.length > 0) {
          return {
            decision: {
              type: 'chooseObjects',
              chooserSeatId: seat.id,
              prompt: 'Danse Macabre: sacrifice a nontoken creature.',
              min: 1,
              max: 1,
              options: candidates.map((p) => ({ id: p.id, name: String(p.name ?? 'Card').slice(0, 200), seatId: p.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
            },
            state,
          }
        }
        state.index += 1
      }
      // Simultaneously sacrifice all chosen creatures
      for (const { seatId, cardId } of state.chosenSacIds) {
        const live = findBattlefieldCard(ctx.seats, cardId)
        if (!live) continue
        if (seatId === controller.id) {
          state.controllerSacToughness = Math.max(0, getEffectiveCardToughness(ctx, live.card))
        }
        const sac = sacrificePermanentForRules(ctx.seats, ctx.turnState, cardId)
        if (sac?.event) ctx.events.push(sac.event)
        const inGy = ctx.seats.some((s) => (s.graveyardCards ?? []).some((c) => c.id === cardId))
        if (inGy) state.putInGyIds.push(cardId)
      }
      const rawRoll = randomInt(1, 21)
      const total = rawRoll + state.controllerSacToughness
      ctx.events.push({ type: 'die-rolled', seatId: controller.id, sides: 20, result: rawRoll, modifier: state.controllerSacToughness })
      const gyCards = state.putInGyIds
        .map((id) => ctx.seats.flatMap((s) => s.graveyardCards ?? []).find((c) => c.id === id))
        .filter((c) => c && isCreatureCard(c))
      if (gyCards.length === 0) return undefined
      const isHigh = total >= 15
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: isHigh
            ? `Danse Macabre (rolled ${rawRoll} + ${state.controllerSacToughness} = ${total}): return up to two creature cards.`
            : `Danse Macabre (rolled ${rawRoll} + ${state.controllerSacToughness} = ${total}): return a creature card.`,
          min: isHigh ? 0 : 1,
          max: isHigh ? Math.min(2, gyCards.length) : 1,
          options: gyCards.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
        },
        state: { phase: 'return', putInGyIds: state.putInGyIds },
      }
    }
    const pickedIds = resume.answer?.selectedValues ?? resume.answer?.cardIds ?? []
    for (const id of pickedIds) {
      for (const owner of ctx.seats) {
        const card = removeFromGraveyard(owner, id)
        if (card) {
          card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : owner.id
          if (!putOntoBattlefieldClean(ctx, card, controller, 'graveyard')) {
            returnCardToGraveyardUnmoved(owner, card)
          }
          break
        }
      }
    }
    return undefined
  },
  describe: () => 'Danse Macabre each player sacrifices, roll d20 + toughness, return creatures',
})

// ---------------------------------------------------------------------------
// 41. Corpseberry Cultivator (#79): Optional forage (exile 3 from GY or sac a Food).
// ---------------------------------------------------------------------------
const p64eOptionalForage = defineOp({
  op: 'p64eOptionalForage',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const foods = (controller.battlefieldCards ?? []).filter((p) => {
      const ch = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      return /\bFood\b/i.test(String(ch?.typeLine ?? p.type_line ?? ''))
        && canSacrificePermanentForRules(ctx.seats, p.id)
    })
    const gyCards = controller.graveyardCards ?? []
    const canExile3 = gyCards.length >= 3
    const phase = resume?.state?.phase ?? 'ask'
    if (phase === 'ask') {
      if (!canExile3 && foods.length === 0) return undefined
      const options = [{ value: 'decline', label: 'Decline' }]
      if (foods.length > 0) options.unshift({ value: 'food', label: 'Forage (Sacrifice a Food)' })
      if (canExile3) options.unshift({ value: 'exile', label: 'Forage (Exile three cards from graveyard)' })
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'You may forage (exile three cards from your graveyard or sacrifice a Food).',
          options,
        },
        state: { phase: 'method' },
      }
    }
    if (phase === 'method') {
      const method = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
      if (method === 'food' && foods.length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: 'Forage: choose a Food to sacrifice.',
            min: 1,
            max: 1,
            options: foods.map((p) => ({ id: p.id, name: String(p.name ?? 'Card').slice(0, 200), seatId: p.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
          },
          state: { phase: 'doFood' },
        }
      }
      if (method === 'exile' && canExile3) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: 'Forage: choose three cards from your graveyard to exile.',
            min: 3,
            max: 3,
            options: gyCards.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
          },
          state: { phase: 'doExile' },
        }
      }
      return undefined
    }
    if (phase === 'doFood') {
      const id = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0]
      if (!id) return undefined
      const sac = sacrificePermanentForRules(ctx.seats, ctx.turnState, id)
      if (sac?.event) ctx.events.push(sac.event)
      recordForageThisTurn(ctx.turnState, controller.id)
      ctx.events.push({ type: 'foraged', seatId: controller.id })
      return undefined
    }
    if (phase === 'doExile') {
      const ids = (resume.answer?.selectedValues ?? resume.answer?.cardIds ?? []).slice(0, 3)
      if (ids.length < 3) return undefined
      for (const id of ids) {
        moveCardToExile(ctx.seats, { id, sourceZone: 'graveyard', sourceSeatId: controller.id, targetSeatId: controller.id })
      }
      recordForageThisTurn(ctx.turnState, controller.id)
      ctx.events.push({ type: 'foraged', seatId: controller.id })
    }
    return undefined
  },
  describe: () => 'optional forage (exile 3 from graveyard or sacrifice a Food)',
})

export const LAYERS_PLAYER_AND_TYPE_OPS = [
  addP63fPlayerEffect,
  addP64bPlayerEffect,
  hypergenesisLoop,
  noteCreatureTypeOnPermanent,
  p64dCankerousThirst,
  p64dCreepingDread,
  p64dDescendantsFury,
  p64dMartyrsBond,
  p64eDanseMacabre,
  p64eOptionalForage,
]
