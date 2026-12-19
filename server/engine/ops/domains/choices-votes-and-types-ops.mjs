// Comprehensive Rules domain effect operations: choices-votes-naming.

import { getCardSpellDefinition } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { adjustPermanentCounterForRules } from '../../../rules-state.mjs'
import { noteLastingControl } from '../../../rules-state/control-effects.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { adjustPermanentCounter } from '../../../rules-state/rules-counters.mjs'
import { flipCoinForPlayer } from '../../../rules-state/random-events.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { craftMaterialsOf } from '../../craft.mjs'
import { notePublicReveals } from '../../damage-history.mjs'
import { createReflexiveTrigger } from '../../delayed.mjs'
import {
  ALL_LAND_TYPES,
  BASIC_LAND_TYPES,
  cardHasAnyMatchingKeyword,
  getCardTypesOfTypeLine,
  ODRIC_KEYWORDS,
  setChooseAllVotesThisTurn,
} from '../../domains/combat-statics.mjs'
import { cardTypeLineInZone } from '../../object-characteristics.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { pickedIds, readBoundCardIds } from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import { findCardInZone, putCardInHand } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

const BASIC_LAND_OPTIONS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].map((v) => ({ value: v, label: v }))

const BASIC_MANA_COLOR = {
  Plains: 'white',
  Island: 'blue',
  Swamp: 'black',
  Mountain: 'red',
  Forest: 'green',
}

function putPoppedOnLibraryTop(seat, card) {
  seat.mainDeck ??= []
  seat.mainDeck.push(card)
  seat.deckCount = seat.mainDeck.length
}

export const chooseCreatureOrPlayer = defineOp({
  op: 'chooseCreatureOrPlayer',
  decides: true,
  fields: {
    chooser: PLAYER_REF,
    prompt: string({ minLength: 1, maxLength: 240 }),
    bindCard: BINDING_NAME,
    bindPlayer: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const chooser = resolvePlayer(ctx, step.chooser)
    if (!chooser) return undefined
    const options = []
    for (const seat of ctx.seats ?? []) {
      if (seat.isEliminated) continue
      options.push({ value: `seat:${seat.id}`, label: seat.name ?? `Player ${seat.id}` })
    }
    for (const seat of ctx.seats ?? []) {
      for (const card of seat.battlefieldCards ?? []) {
        const chars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(card, chars)) continue
        options.push({ value: `card:${card.id}`, label: card.name || 'Creature' })
      }
    }
    if (options.length === 0) return undefined
    if (!resume.answer) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: chooser.id,
          prompt: step.prompt,
          options,
        },
        state: {},
      }
    }
    const chosen = resume.answer?.value
    delete ctx.bindings[step.bindCard]
    delete ctx.bindings[step.bindPlayer]
    if (typeof chosen === 'string' && chosen.startsWith('card:')) {
      ctx.bindings[step.bindCard] = [{ cardId: chosen.slice(5) }]
    } else if (typeof chosen === 'string' && chosen.startsWith('seat:')) {
      const seatId = Number(chosen.slice(5))
      if (Number.isSafeInteger(seatId)) ctx.bindings[step.bindPlayer] = [{ seatId }]
    }
    return undefined
  },
  describe: () => 'choose a creature or player',
})

// ---------------------------------------------------------------------------
// 14. chooseFromPlayerToLeft (Grenzo's Rebuttal)
// ---------------------------------------------------------------------------
export const chooseFromPlayerToLeft = defineOp({
  op: 'chooseFromPlayerToLeft',
  decides: true,
  fields: {
    bind: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const activeSeats = ctx.seats.filter((s) => s && !s.isEliminated)
    if (activeSeats.length < 2) {
      ctx.bindings[step.bind] = []
      return undefined
    }
    const startIdx = activeSeats.findIndex((s) => s.id === ctx.stackObject.controllerSeatId)
    const order = startIdx < 0
      ? activeSeats
      : [...activeSeats.slice(startIdx), ...activeSeats.slice(0, startIdx)]
    const kinds = ['Artifact', 'Creature', 'Land']

    const chosen = Array.isArray(resume.state?.chosen) ? [...resume.state.chosen] : []
    let playerIdx = Number.isSafeInteger(resume.state?.playerIdx) ? resume.state.playerIdx : 0
    let kindIdx = Number.isSafeInteger(resume.state?.kindIdx) ? resume.state.kindIdx : 0

    if (resume.answer) {
      for (const id of resume.answer.cardIds ?? []) {
        const entry = findBattlefieldCard(ctx.seats, id)
        if (entry && !chosen.some((c) => c.cardId === id)) {
          chosen.push({ cardId: id, seatId: entry.seat.id })
        }
      }
      kindIdx += 1
      if (kindIdx >= kinds.length) {
        kindIdx = 0
        playerIdx += 1
      }
    }

    while (playerIdx < order.length) {
      const chooser = order[playerIdx]
      const leftSeat = order[(playerIdx + 1) % order.length]
      while (kindIdx < kinds.length) {
        const cardType = kinds[kindIdx]
        const candidates = (leftSeat.battlefieldCards ?? []).filter((card) => {
          const chars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
          return new RegExp(`\\b${cardType}\\b`, 'i').test(chars.typeLine)
        })
        if (candidates.length > 0) {
          return {
            decision: {
              type: 'chooseObjects',
              chooserSeatId: chooser.id,
              prompt: `Choose a ${cardType.toLowerCase()} controlled by the player to your left.`,
              min: 1,
              max: 1,
              options: candidates.map((c) => ({ id: c.id, name: c.name, seatId: leftSeat.id })),
            },
            state: { playerIdx, kindIdx, chosen },
          }
        }
        kindIdx += 1
      }
      kindIdx = 0
      playerIdx += 1
    }

    ctx.bindings[step.bind] = chosen
    return undefined
  },
  describe: () => 'each player chooses an artifact, creature, and land from the player to their left',
})

// ---------------------------------------------------------------------------
// 1. Choose two basic land types (#2 Illusionary Terrain)
// ---------------------------------------------------------------------------
export const chooseTwoBasicLandTypes = defineOp({
  op: 'chooseTwoBasicLandTypes',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card ?? ctx.stackObject.cardSnapshot
    if (!source) return undefined
    const state = resume.state?.twoBasicLandTypes ?? { step: 1, first: null }
    if (resume.state) {
      const val = resume.answer?.value
      if (typeof val !== 'string' || !BASIC_LAND_OPTIONS.some((o) => o.value === val)) return undefined
      if (state.step === 1) {
        state.first = val
        state.step = 2
      } else {
        source.chosenBasicLandType = state.first
        source.chosenSecondBasicLandType = val
        return undefined
      }
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: ctx.stackObject.controllerSeatId,
        prompt: state.step === 1
          ? 'Choose the first basic land type.'
          : 'Choose the second basic land type.',
        options: BASIC_LAND_OPTIONS,
      },
      state: { twoBasicLandTypes: state },
    }
  },
  describe: () => 'choose two basic land types',
})

// ---------------------------------------------------------------------------
// 30b. Karplusan Minotaur: flip N coins, emitting coin-flipped for each
// ---------------------------------------------------------------------------
export const flipCoinsCount = defineOp({
  op: 'flipCoinsCount',
  fields: {
    player: PLAYER_REF,
    count: QUANTITY,
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat) return undefined
    const count = Math.max(0, Math.min(50, evaluateQuantity(ctx, step.count)))
    for (let i = 0; i < count; i += 1) {
      const flip = flipCoinForPlayer(ctx.seats, seat.id, ctx.turnState)
      const won = flip.won === true
      ctx.events.push({ type: 'coin-flipped', seatId: seat.id, won, flips: flip.flips, result: won ? 'heads' : 'tails', called: 'heads' })
    }
    return undefined
  },
  describe: () => 'flip N coins for a player',
})

// #83 Arachne, Psionic Weaver: "As Arachne enters, look at an opponent's hand, then choose a card type other than creature."
export const lookOpponentHandChooseCardType = defineOp({
  op: 'lookOpponentHandChooseCardType',
  decides: true,
  fields: {
    excludeCreature: optional(literal(true)),
  },
  execute(ctx, step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const sourceCard = ctx.stackObject.kind === 'spell'
      ? ctx.stackObject.cardSnapshot
      : findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (!sourceCard) return undefined
    const types = step.excludeCreature
      ? ['Artifact', 'Battle', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']
      : ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']
    if (!resume.state) {
      const opponents = (ctx.seats ?? []).filter((s) => s.id !== controllerSeatId && s.resumeToken && !s.isEliminated)
      const opp = opponents[0]
      if (opp) {
        ctx.events.push({ type: 'hand-looked-at', seatId: controllerSeatId, targetSeatId: opp.id, count: (opp.handCards ?? []).length })
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeatId,
          prompt: 'Choose a card type other than creature.',
          options: types.map((t) => ({ value: t, label: t })),
        },
        state: { asked: true },
      }
    }
    if (types.includes(resume.answer?.value)) {
      sourceCard.chosenOption = resume.answer.value
      sourceCard.chosenCardType = resume.answer.value
    }
    return undefined
  },
  describe: () => 'look at an opponent\'s hand and choose a card type',
})

// ============================================================================
// 16. Mysterious Stranger (#66): Exile target instant/sorcery from each GY, random copy if >=2
// ============================================================================
export const mysteriousStrangerResolve = defineOp({
  op: 'mysteriousStrangerResolve',
  decides: true,
  fields: {},
  execute(ctx, step, resume = {}) {
    if (resume.state?.offered) return undefined
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const targets = ctx.stackObject.targets ?? []
    const exiled = []
    for (const t of targets) {
      if (typeof t.cardId !== 'string') continue
      for (const seat of ctx.seats ?? []) {
        const card = (seat.graveyardCards ?? []).find((c) => c.id === t.cardId)
        if (!card) continue
        if (!/\b(?:Instant|Sorcery)\b/i.test(cardTypeLineInZone(card))) continue
        const moved = moveCardToExile(ctx.seats, {
          id: card.id,
          sourceZone: 'graveyard',
          sourceSeatId: seat.id,
          targetSeatId: card.ownerSeatId ?? seat.id,
        })
        if (moved.ok) {
          exiled.push({ card, ownerSeatId: card.ownerSeatId ?? seat.id })
          ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: card.id, sourceCardId: ctx.stackObject.sourceCardId, from: 'graveyard' })
        }
        break
      }
    }
    if (exiled.length < 2) return undefined
    const chosen = exiled[randomInt(exiled.length)]
    const def = getCardSpellDefinition(chosen.card)
    const copyId = `ms-copy-${randomUUID().slice(0, 16)}`
    return {
      decision: {
        type: 'castOffer',
        chooserSeatId: controllerSeatId,
        sourceZone: 'effect',
        prompt: `Mysterious Stranger: you may cast a copy of ${chosen.card.name} without paying its mana cost.`,
        options: [{
          id: copyId,
          name: String(chosen.card.name ?? 'Card').slice(0, 200),
          seatId: controllerSeatId,
          copy: true,
          free: true,
          spellCard: { ...structuredClone(chosen.card), id: copyId, ownerSeatId: controllerSeatId, ...(def ? { rulesSpell: def } : {}) },
        }],
      },
      state: { offered: true },
    }
  },
  describe: () => 'exile targeted graveyard instants/sorceries and offer random free copy if two or more exiled',
})

// ---------------------------------------------------------------------------
// 24. Tranquil Frillback (#70): Pay {G} up to 3 times; if >= 1 paid, reflexive modal trigger choosing up to that many.
// ---------------------------------------------------------------------------
const p64aTranquilFrillback = defineOp({
  op: 'p64aTranquilFrillback',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (resume?.state?.phase === 'chooseModes') {
      const chosen = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds
        : Array.isArray(resume.answer?.values) ? resume.answer.values
        : Array.isArray(resume.answer?.selectedValues) ? resume.answer.selectedValues
        : typeof resume.answer?.value === 'string' ? [resume.answer.value] : []
      const hasDestroy = chosen.includes('destroy')
      const hasExileGy = chosen.includes('exileGy')
      const hasLife = chosen.includes('life')
      if (!hasDestroy && !hasExileGy && !hasLife) return undefined
      const targets = []
      const program = []
      if (hasDestroy) {
        targets.push({ cardId: 'targetCard', requirePermanent: true, requireArtifactOrEnchantment: true })
        program.push({ op: 'destroy', objects: { card: { slot: 'targetCardId' } } })
      }
      if (hasExileGy) {
        targets.push({ seatId: 'targetSeat', requirePlayer: true })
        program.push({ op: 'exileGraveyard', player: { seat: { slot: 'targetSeatId' } } })
      }
      if (hasLife) {
        program.push({ op: 'gainLife', players: 'you', amount: 4 })
      }
      createReflexiveTrigger(ctx, {
        label: 'Tranquil Frillback reflexive trigger.',
        ...(hasDestroy && !hasExileGy ? { targetKind: 'permanent', targets, targetCardId: 'targetCard' } : {}),
        ...(hasExileGy && !hasDestroy ? { targetKind: 'player', targets, targetSeatId: 'targetSeat' } : {}),
        ...(hasDestroy && hasExileGy ? { targetKind: 'pairedTargets', targets, targetCardId: 'targetCard', targetSeatId: 'targetSeat' } : {}),
        program,
      })
      return undefined
    }
    if (resume?.state?.phase === 'pay') {
      const n = Number.parseInt(resume.answer?.value ?? resume.answer?.selectedValues?.[0] ?? '0', 10)
      if (!Number.isSafeInteger(n) || n <= 0) return undefined
      const payment = getManaPayment(controller, { generic: 0, green: n }, {})
      if (!payment) return undefined
      spendManaPayment(controller, payment)
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          min: 0,
          max: n,
          prompt: `Tranquil Frillback: Choose up to ${n} mode(s).`,
          options: [
            { id: 'destroy', label: 'Destroy target artifact or enchantment.' },
            { id: 'exileGy', label: "Exile target player's graveyard." },
            { id: 'life', label: 'You gain 4 life.' },
          ],
        },
        state: { phase: 'chooseModes', maxModes: n },
      }
    }
    const greenAvail = Number.isSafeInteger(controller.manaCounters?.green) ? Math.max(0, controller.manaCounters.green) : 0
    const maxPay = Math.min(3, greenAvail)
    if (maxPay === 0) return undefined
    const options = [{ value: '0', label: 'Pay 0 times (decline)' }]
    for (let n = 1; n <= maxPay; n += 1) {
      options.push({ value: String(n), label: `Pay ${'{G}'.repeat(n)} (choose up to ${n})` })
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: 'Tranquil Frillback: You may pay {G} up to three times.',
        options,
      },
      state: { phase: 'pay' },
    }
  },
})

// ---------------------------------------------------------------------------
// 1. Illusion of Choice (#2): You choose how each player votes this turn.
// ---------------------------------------------------------------------------
const p64dChooseAllVotesThisTurn = defineOp({
  op: 'p64dChooseAllVotesThisTurn',
  fields: {},
  execute(ctx) {
    setChooseAllVotesThisTurn(ctx.turnState, ctx.stackObject.controllerSeatId)
    return undefined
  },
  describe: () => 'you choose how each player votes this turn',
})

// ---------------------------------------------------------------------------
// 35. Mangara's Equity (#48), Apex Observatory (#37), Curse of Leeches (#6)
//     entry / transform choices.
// ---------------------------------------------------------------------------
const p64dChooseColorFromList = defineOp({
  op: 'p64dChooseColorFromList',
  decides: true,
  fields: { card: optional(string({ maxLength: 64 })), first: string({ maxLength: 16 }), second: string({ maxLength: 16 }) },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const cardId = step.card ?? ctx.stackObject.sourceCardId
    const perm = findBattlefieldCard(ctx.seats, cardId)
    if (!controller || !perm) return undefined
    if (!resume.answer) {
      const cap = (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: `${perm.card.name}: Choose ${step.first} or ${step.second}.`,
          options: [
            { value: step.first.toLowerCase(), label: cap(step.first) },
            { value: step.second.toLowerCase(), label: cap(step.second) },
          ],
        },
        state: {},
      }
    }
    perm.card.chosenColor = resume.answer.value
    return undefined
  },
  describe: () => 'choose a color from the listed colors as this enters',
})

const p64dChooseCraftSharedCardType = defineOp({
  op: 'p64dChooseCraftSharedCardType',
  decides: true,
  fields: { card: optional(string({ maxLength: 64 })) },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const cardId = step.card ?? ctx.stackObject.sourceCardId
    const perm = findBattlefieldCard(ctx.seats, cardId)
    if (!controller || !perm) return undefined
    const materials = craftMaterialsOf(ctx.seats, perm.card)
    if (materials.length < 2) return undefined
    // Card types shared among at least two exiled cards used to craft it.
    const counts = new Map()
    for (const mat of materials) {
      for (const t of new Set(getCardTypesOfTypeLine(mat.card_faces?.[0]?.type_line ?? mat.type_line ?? ''))) {
        counts.set(t, (counts.get(t) ?? 0) + 1)
      }
    }
    const sharedTypes = [...counts.entries()].filter(([, c]) => c >= 2).map(([t]) => t)
    if (sharedTypes.length === 0) return undefined
    if (!resume.answer) {
      if (sharedTypes.length === 1) {
        perm.card.chosenCardType = sharedTypes[0]
        return undefined
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: `${perm.card.name}: Choose a card type shared among the exiled cards used to craft it.`,
          options: sharedTypes.map((t) => ({ value: t, label: t })),
        },
        state: {},
      }
    }
    if (sharedTypes.includes(resume.answer.value)) {
      perm.card.chosenCardType = resume.answer.value
    }
    return undefined
  },
  describe: () => 'choose a card type shared among two exiled cards used to craft this permanent',
})

// ---------------------------------------------------------------------------
// 21. Elrond of the White Council (#58): Process fellowship & aid votes.
//     For each fellowship vote, the voter chooses a creature they control; you gain
//     control of each chosen creature and they gain "This creature can't attack its owner."
//     Then for each aid vote, put a +1/+1 counter on each creature you control.
// ---------------------------------------------------------------------------
const p64dElrondResolveVotes = defineOp({
  op: 'p64dElrondResolveVotes',
  decides: true,
  fields: { votesBinding: BINDING_NAME },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const rawVotes = Array.isArray(ctx.bindings[step.votesBinding]?.votes) ? ctx.bindings[step.votesBinding].votes : []
    const fellowshipVoters = resume.state?.fellowshipVoters ?? rawVotes.filter((v) => v.choice === 'fellowship').map((v) => v.seatId)
    const aidCount = resume.state?.aidCount ?? rawVotes.filter((v) => v.choice === 'aid').length
    const chosenCardIds = resume.state?.chosenCardIds ? [...resume.state.chosenCardIds] : []
    let index = resume.state?.index ?? 0

    if (resume.answer && index < fellowshipVoters.length) {
      const picked = pickedIds(resume.answer)[0] ?? null
      if (typeof picked === 'string' && !chosenCardIds.includes(picked)) chosenCardIds.push(picked)
      index += 1
    }

    while (index < fellowshipVoters.length) {
      const voterSeat = ctx.seats.find((s) => s.id === fellowshipVoters[index] && !s.isEliminated)
      if (!voterSeat) { index += 1; continue }
      const creatures = (voterSeat.battlefieldCards ?? []).filter((perm) => {
        if (chosenCardIds.includes(perm.id)) return false
        const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return isCreature(perm, chars)
      })
      if (creatures.length === 0) { index += 1; continue }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: voterSeat.id,
          prompt: 'Elrond of the White Council: Choose a creature you control for Elrond\'s controller to gain control of.',
          min: 1,
          max: 1,
          options: creatures.map((c) => ({ id: c.id, name: c.name, seatId: voterSeat.id })),
        },
        state: { fellowshipVoters, aidCount, chosenCardIds, index },
      }
    }

    // Gain control of all chosen creatures and grant "This creature can't attack its owner."
    for (const cardId of chosenCardIds) {
      const found = findBattlefieldCard(ctx.seats, cardId)
      if (!found) continue
      if (found.seat.id !== controller.id) {
        const idx = found.seat.battlefieldCards.findIndex((c) => c.id === cardId)
        if (idx >= 0) {
          found.seat.battlefieldCards.splice(idx, 1)
          controller.battlefieldCards.push(found.card)
          noteLastingControl(found.card, found.seat.id, controller.id)
          ctx.events.push({ type: 'control-changed', cardId: found.card.id, fromSeatId: found.seat.id, toSeatId: controller.id })
        }
      }
      pushContinuous(ctx, {
        targetCardId: found.card.id,
        sourceCardId: ctx.stackObject.sourceCardId,
        duration: 'permanent',
        layer: 'ability',
        operation: { type: 'cantAttackOwner' },
      })
    }

    // Then for each aid vote, put a +1/+1 counter on each creature you control.
    if (aidCount > 0) {
      for (const perm of controller.battlefieldCards ?? []) {
        const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (isCreature(perm, chars)) {
          adjustPermanentCounterForRules(controller, perm, '+1/+1', aidCount, ctx.events, ctx.turnState)
        }
      }
    }
    return undefined
  },
  describe: () => 'resolve Elrond fellowship and aid votes',
})

// ---------------------------------------------------------------------------
// 24. Selective Adaptation (#65): Reveal top 7; choose one card for each of the
//     12 listed keywords in order; put 1 chosen onto battlefield, other chosen
//     into hand, rest into graveyard.
// ---------------------------------------------------------------------------
const p64dSelectiveAdaptation = defineOp({
  op: 'p64dSelectiveAdaptation',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined

    let revealed = resume.state?.revealed
    let chosenIds = resume.state?.chosenIds ? [...resume.state.chosenIds] : []
    let kwIndex = resume.state?.kwIndex ?? 0
    const phase = resume.state?.phase ?? 'chooseKeywords'

    if (!revealed) {
      const deck = controller.mainDeck ?? []
      const count = Math.min(7, deck.length)
      if (count === 0) return undefined
      revealed = []
      for (let i = 0; i < count; i += 1) revealed.push(deck.pop())
      controller.libraryCount = deck.length
      notePublicReveals(ctx.turnState, controller.id, revealed, ctx.events)
    }

    if (phase === 'chooseKeywords') {
      if (resume.answer && kwIndex < ODRIC_KEYWORDS.length) {
        const picked = pickedIds(resume.answer)[0] ?? null
        if (typeof picked === 'string' && !chosenIds.includes(picked)) chosenIds.push(picked)
        kwIndex += 1
      }
      while (kwIndex < ODRIC_KEYWORDS.length) {
        const kw = ODRIC_KEYWORDS[kwIndex]
        const candidates = revealed.filter((c) => !chosenIds.includes(c.id) && cardHasAnyMatchingKeyword(c, null, kw))
        if (candidates.length === 0) { kwIndex += 1; continue }
        if (candidates.length === 1) {
          chosenIds.push(candidates[0].id)
          kwIndex += 1
          continue
        }
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: `Selective Adaptation: Choose a revealed card with ${kw}.`,
            min: 1,
            max: 1,
            options: candidates.map((c) => ({ id: c.id, name: c.name, seatId: controller.id })),
          },
          state: { phase: 'chooseKeywords', revealed, chosenIds, kwIndex },
        }
      }

      if (chosenIds.length === 0) {
        for (const card of revealed) putCardIntoGraveyard(controller, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
        return undefined
      }

      const chosenCards = revealed.filter((c) => chosenIds.includes(c.id))
      if (chosenCards.length === 1) {
        return p64dSelectiveAdaptation.execute(ctx, _step, {
          state: { phase: 'chooseBattlefield', revealed, chosenIds },
          answer: { cardIds: [chosenCards[0].id] },
        })
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'Selective Adaptation: Choose one of the chosen cards to put onto the battlefield.',
          min: 1,
          max: 1,
          options: chosenCards.map((c) => ({ id: c.id, name: c.name, seatId: controller.id })),
        },
        state: { phase: 'chooseBattlefield', revealed, chosenIds },
      }
    }

    // phase === 'chooseBattlefield'
    const bfId = pickedIds(resume.answer)[0] ?? chosenIds[0]
    const chosenSet = new Set(chosenIds)
    for (const card of revealed) {
      if (card.id === bfId) {
        const tl = card.card_faces?.[0]?.type_line ?? card.type_line ?? ''
        if (!/\b(?:Instant|Sorcery)\b/i.test(tl)) {
          const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'library')
          if (!entered.ok || !entered.entered) putCardInHand(controller, card)
        } else {
          // CR 304.4 / 307.4: instant/sorcery can't enter battlefield, stays in library
          putPoppedOnLibraryTop(controller, card)
        }
      } else if (chosenSet.has(card.id)) {
        putCardInHand(controller, card)
      } else {
        putCardIntoGraveyard(controller, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
      }
    }
    return undefined
  },
  describe: () => 'reveal top 7, choose cards per keyword, put 1 onto battlefield, other chosen into hand, rest into graveyard',
})

// ---------------------------------------------------------------------------
// 25. Vision Charm (#66): Choose a land type and a basic land type. Each land
//     of the first chosen type becomes the second chosen type until end of turn.
// ---------------------------------------------------------------------------
const p64dVisionCharmLandType = defineOp({
  op: 'p64dVisionCharmLandType',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const phase = resume.state?.phase ?? 'firstType'
    if (phase === 'firstType' && !resume.answer) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'Vision Charm: Choose a land type.',
          options: ALL_LAND_TYPES.map((t) => ({ value: t, label: t })),
        },
        state: { phase: 'firstType' },
      }
    }
    if (phase === 'firstType') {
      const fromType = resume.answer.value
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: `Vision Charm: Choose a basic land type for all ${fromType} lands to become.`,
          options: BASIC_LAND_TYPES.map((t) => ({ value: t, label: t })),
        },
        state: { phase: 'secondType', fromType },
      }
    }
    const fromType = resume.state.fromType
    const toType = resume.answer?.value
    if (!fromType || !BASIC_LAND_TYPES.includes(toType)) return undefined
    const fromRe = new RegExp(`\\b${fromType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
    for (const seat of ctx.seats ?? []) {
      for (const perm of seat.battlefieldCards ?? []) {
        const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        const tl = String(chars?.typeLine ?? perm.type_line ?? '')
        if (!/\bLand\b/i.test(tl)) continue
        const subPart = tl.split(/\s+[—-]\s+/, 2)[1] ?? ''
        if (!fromRe.test(subPart)) continue
        pushContinuous(ctx, {
          targetCardId: perm.id,
          sourceCardId: ctx.stackObject.sourceCardId,
          duration: 'untilEndOfTurn',
          layer: 'type',
          operation: { type: 'setBasicLandType', landType: toType, manaColor: BASIC_MANA_COLOR[toType] },
        })
      }
    }
    return undefined
  },
  describe: () => 'choose a land type and a basic land type; each land of the first becomes the second until end of turn',
})

export const CHOICES_VOTES_AND_TYPES_OPS = [
  chooseCreatureOrPlayer,
  chooseFromPlayerToLeft,
  chooseTwoBasicLandTypes,
  flipCoinsCount,
  lookOpponentHandChooseCardType,
  mysteriousStrangerResolve,
  p64aTranquilFrillback,
  p64dChooseAllVotesThisTurn,
  p64dChooseColorFromList,
  p64dChooseCraftSharedCardType,
  p64dElrondResolveVotes,
  p64dSelectiveAdaptation,
  p64dVisionCharmLandType,
]
