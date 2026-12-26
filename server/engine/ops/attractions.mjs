// Effect-engine operations for Attractions (#385):
// - `openAttraction` (CR 701.51)
// - `rollToVisitAttractions` (CR 701.52)
// - `claimAttractionPrize` (CR 702.159b)
// - `ferrisWheelPhaseOut` (Ferris Wheel)
// - `myraImprintAttraction` (Myra the Magnificent)

import { findAvailableBattlefieldPosition } from '../../rules-permanents.mjs'
import { findBattlefieldCard } from '../../rules-characteristics.mjs'
import { triggeredAbility } from '../ability-builders.mjs'
import { randomInt } from '../random.mjs'
import { evaluateQuantity, QUANTITY } from '../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../refs.mjs'
import { optional } from '../schema.mjs'
import {
  ensureAttractionLights,
  ensureSeatAttractionDeck,
  getAttractionLights,
  isAttractionCard,
  recordAttractionVisited,
} from '../attractions.mjs'
import { defineOp } from './define.mjs'

// Shared helper used by both `rollToVisitAttractions` op and the CR 505.5
// precombat-main turn-based action in `server/combat-rules.mjs`.
export function performRollToVisitAttractions(seats, turnState, seat, events = []) {
  if (!seat || seat.isEliminated) return null
  const attractions = (seat.battlefieldCards ?? []).filter(isAttractionCard)
  const forced = Array.isArray(turnState?.forcedDieRolls) && turnState.forcedDieRolls.length > 0
    ? turnState.forcedDieRolls.shift()
    : null
  const result = Number.isSafeInteger(forced) && forced >= 1 && forced <= 6
    ? forced
    : randomInt(6) + 1

  events.push({
    type: 'dice-rolled',
    seatId: seat.id,
    sides: 6,
    result,
    results: [result],
    forAttractionVisit: true,
  })

  // Drop Tower: if any player rolls a 1, end any flying effect waiting on a 1.
  if (result === 1 && Array.isArray(turnState?.continuousEffects)) {
    turnState.continuousEffects = turnState.continuousEffects.filter(
      (eff) => eff?.expiresOnAnyRollOne !== true,
    )
  }

  // Ferris Wheel: if you roll 3 or less while rolling to visit your Attractions,
  // phase back in creatures phased out by your Ferris Wheel(s).
  if (result <= 3 && Array.isArray(seats)) {
    for (const s of seats) {
      if (!Array.isArray(s.phasedOutPermanentGroups) || s.phasedOutPermanentGroups.length === 0) continue
      const remainingGroups = []
      for (const group of s.phasedOutPermanentGroups) {
        if (group?.ferrisWheelSeatId === seat.id) {
          for (const phasedEntry of group.cards ?? []) {
            const phasedCard = phasedEntry?.card ?? phasedEntry
            if (!phasedCard || typeof phasedCard !== 'object') continue
            const targetSeat = Number.isSafeInteger(phasedEntry?.controllerSeatId)
              ? (seats.find((item) => item.id === phasedEntry.controllerSeatId && !item.isEliminated) ?? s)
              : s
            targetSeat.battlefieldCards ??= []
            const idx = Number.isSafeInteger(phasedEntry?.battlefieldIndex)
              ? Math.max(0, Math.min(targetSeat.battlefieldCards.length, phasedEntry.battlefieldIndex))
              : targetSeat.battlefieldCards.length
            targetSeat.battlefieldCards.splice(idx, 0, phasedCard)
            targetSeat.battlefieldCount = targetSeat.battlefieldCards.length
            events.push({ type: 'permanent-phased-in', cardId: phasedCard.id, seatId: targetSeat.id })
          }
        } else {
          remainingGroups.push(group)
        }
      }
      s.phasedOutPermanentGroups = remainingGroups
    }
  }

  const visitedCardIds = []
  for (const attr of attractions) {
    const lights = getAttractionLights(attr)
    if (!lights.includes(result)) continue
    visitedCardIds.push(attr.id)
    recordAttractionVisited(turnState, seat.id, attr.id)
    events.push({
      type: 'attraction-visited',
      seatId: seat.id,
      cardId: attr.id,
      cardName: attr.name,
      result,
    })
  }

  seat.lastAttractionRoll = {
    turnNumber: Number.isSafeInteger(turnState?.turnNumber) ? turnState.turnNumber : 0,
    result,
    visitedCardIds,
  }
  return { result, visitedCardIds }
}

export const openAttraction = defineOp({
  op: 'openAttraction',
  fields: {
    player: optional(PLAYER_REF),
    count: optional(QUANTITY),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return undefined
    const count = step.count !== undefined ? Math.max(0, evaluateQuantity(ctx, step.count)) : 1
    if (count <= 0) return undefined
    const deck = ensureSeatAttractionDeck(seat)
    for (let i = 0; i < count; i += 1) {
      if (!Array.isArray(deck) || deck.length === 0) break
      const card = deck.pop()
      ensureAttractionLights(card)
      card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      card.controllerSeatId = seat.id
      card.enteredBattlefieldTurnNumber = ctx.turnState?.turnNumber ?? 0
      card.rotation = 0
      const pos = findAvailableBattlefieldPosition(seat)
      card.x = pos.x
      card.y = pos.y
      seat.battlefieldCards ??= []
      seat.battlefieldCards.push(card)
      ctx.events.push({
        type: 'permanent-entered',
        cardId: card.id,
        cardName: card.name,
        seatId: seat.id,
        sourceCardId: ctx.stackObject?.sourceCardId,
      })
      ctx.events.push({
        type: 'attraction-opened',
        seatId: seat.id,
        cardId: card.id,
        cardName: card.name,
        lights: getAttractionLights(card),
      })
    }
    return undefined
  },
  describe: () => 'open an Attraction',
})

export const rollToVisitAttractions = defineOp({
  op: 'rollToVisitAttractions',
  fields: {
    player: optional(PLAYER_REF),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return undefined
    performRollToVisitAttractions(ctx.seats, ctx.turnState, seat, ctx.events)
    return undefined
  },
  describe: () => 'roll to visit your Attractions',
})

export const claimAttractionPrize = defineOp({
  op: 'claimAttractionPrize',
  fields: {
    objects: optional(OBJECT_SET),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, 'you')
    if (!seat) return undefined
    const resolved = step.objects ? resolveObjects(ctx, step.objects) : []
    const card = resolved[0]?.card ?? null
    ctx.events.push({
      type: 'attraction-prize-claimed',
      seatId: seat.id,
      cardId: card?.id ?? ctx.stackObject?.sourceCardId ?? null,
      cardName: card?.name ?? 'Attraction',
    })
    return undefined
  },
  describe: () => 'claim the prize of an Attraction',
})

export const ferrisWheelPhaseOut = defineOp({
  op: 'ferrisWheelPhaseOut',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, 'you')
    if (!seat) return undefined
    const resolved = resolveObjects(ctx, step.objects)
    const entry = resolved[0]
    if (!entry?.card || !entry.seat) return undefined
    const idx = (entry.seat.battlefieldCards ?? []).findIndex((c) => c.id === entry.card.id)
    if (idx < 0) return undefined
    const [removed] = entry.seat.battlefieldCards.splice(idx, 1)
    entry.seat.battlefieldCount = entry.seat.battlefieldCards.length
    const sourcePerm = ctx.stackObject?.sourceCardId
      ? findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
      : null
    if (sourcePerm) {
      sourcePerm.ferrisWheelPhasedCardIds = [...new Set([...(sourcePerm.ferrisWheelPhasedCardIds ?? []), removed.id])]
    }
    entry.seat.phasedOutPermanentGroups ??= []
    entry.seat.phasedOutPermanentGroups.push({
      id: removed.id,
      ferrisWheelSeatId: seat.id,
      sourceCardId: ctx.stackObject?.sourceCardId ?? null,
      cards: [{
        controllerSeatId: entry.seat.id,
        battlefieldIndex: idx,
        card: removed,
      }],
    })
    ctx.events.push({
      type: 'permanent-phased-out',
      cardId: removed.id,
      seatId: entry.seat.id,
    })
    return undefined
  },
  describe: () => 'phase out creature with Ferris Wheel',
})

export const myraImprintAttraction = defineOp({
  op: 'myraImprintAttraction',
  fields: {
    spell: OBJECT_SET,
    attraction: OBJECT_SET,
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, 'you')
    if (!seat) return undefined
    const attr = resolveObjects(ctx, step.attraction)[0]?.card
    if (!attr || !isAttractionCard(attr)) return undefined
    const spellCardId = resolveObjects(ctx, step.spell)[0]?.card?.id
      ?? ctx.bindings?.[step.spell?.binding]?.[0]?.cardId
      ?? (typeof step.spell?.card === 'string' ? step.spell.card : null)
      ?? (typeof step.spell?.card?.slot === 'string' ? ctx.stackObject?.[step.spell.card.slot] : null)
    if (typeof spellCardId !== 'string') return undefined
    const gyIdx = (seat.graveyardCards ?? []).findIndex((c) => c.id === spellCardId)
    if (gyIdx < 0) return undefined
    const [exiledCard] = seat.graveyardCards.splice(gyIdx, 1)
    seat.graveyardCount = seat.graveyardCards.length
    exiledCard.exiledWithCardId = attr.id
    seat.exileCards ??= []
    seat.exileCards.push(exiledCard)
    seat.exileCount = seat.exileCards.length
    attr.counters = { ...(attr.counters ?? {}), midway: (attr.counters?.midway ?? 0) + 1 }
    attr.myraImprintedCardId = exiledCard.id
    attr.myraImprintedCardName = exiledCard.name
    // #405: For as long as that Attraction is on the battlefield, whenever you visit it,
    // copy the exiled card and you may cast the copy without paying its mana cost.
    const myraVisitTriggers = triggeredAbility({
      kind: 'triggered',
      trigger: 'selfVisited',
      effect: [{
        type: 'effectProgram',
        label: `Myra the Magnificent: copy ${exiledCard.name} and you may cast the copy without paying its mana cost.`,
        program: [{
          do: 'offerCast',
          chooser: 'you',
          cast: { copy: true, free: true },
          prompt: `Cast a copy of ${exiledCard.name} without paying its mana cost?`,
          from: { cards: { player: 'you', zones: [{ zone: 'exile', where: { cardIds: [exiledCard.id] } }] } },
        }],
      }],
    })
    const exitsAtGrant = Number.isSafeInteger(attr.battlefieldExits) ? attr.battlefieldExits : 0
    attr.copiedTriggeredAbilities = [
      ...(attr.copiedTriggeredAbilities ?? []),
      ...myraVisitTriggers.map((trigger) => ({
        ...structuredClone(trigger),
        granted: true,
        exitsAtGrant,
        grantedAtTimestamp: ctx.turnState?.nextEffectTimestamp ?? 1,
      })),
    ]
    ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: exiledCard.id, cardName: exiledCard.name })
    ctx.events.push({ type: 'counter-added', cardId: attr.id, counterType: 'midway', amount: 1 })
    return undefined
  },
  describe: () => 'imprint an instant or sorcery onto an Attraction with a midway counter',
})

function shuffleInPlace(cards) {
  for (let i = cards.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1)
    ;[cards[i], cards[j]] = [cards[j], cards[i]]
  }
}

// #407 (Memory Test ETB): Target opponent exiles cards from the bottom of their library
// until they exile five nonland cards, then turns those nonland cards face down.
export const memoryTestExile = defineOp({
  op: 'memoryTestExile',
  fields: {
    player: PLAYER_REF,
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat || !Array.isArray(seat.mainDeck)) return undefined
    const sourceId = ctx.stackObject?.sourceCardId ?? null
    seat.exileCards ??= []
    let nonlandCount = 0
    while (seat.mainDeck.length > 0 && nonlandCount < 5) {
      const card = seat.mainDeck.shift()
      seat.mainDeckCount = seat.mainDeck.length
      if (!Number.isSafeInteger(card.ownerSeatId)) card.ownerSeatId = seat.id
      const isLand = /\bLand\b/i.test(card.type_line ?? '')
      if (!isLand) {
        nonlandCount += 1
        card.faceDown = true
        if (sourceId) card.exiledWithCardId = sourceId
      }
      seat.exileCards.push(card)
      seat.exileCount = seat.exileCards.length
      ctx.events.push({
        type: 'card-exiled',
        seatId: seat.id,
        cardId: card.id,
        cardName: card.faceDown ? 'Face-down card' : card.name,
      })
    }
    return undefined
  },
  describe: () => 'exile cards from the bottom of a library until five nonland cards are exiled face down',
})

// #407 (Memory Test Visit): Name the exiled face-down cards, then look at them.
// If named correctly, turn them face up and bind { value: 1 }; otherwise bind { value: 0 }.
export const memoryTestVisit = defineOp({
  op: 'memoryTestVisit',
  decides: true,
  fields: {
    bind: BINDING_NAME,
  },
  execute(ctx, step, { state, answer } = {}) {
    const seat = resolvePlayer(ctx, 'you')
    const sourceId = ctx.stackObject?.sourceCardId ?? null
    if (!seat || !sourceId) {
      ctx.bindings[step.bind] = { value: 0 }
      return undefined
    }
    const faceDownExiled = (ctx.seats ?? []).flatMap((s) => (s.exileCards ?? [])
      .filter((c) => c.exiledWithCardId === sourceId && c.faceDown === true))
    if (faceDownExiled.length === 0) {
      ctx.bindings[step.bind] = { value: 0 }
      return undefined
    }
    const named = Array.isArray(state?.named) ? [...state.named] : []
    if (state) {
      if (!answer || answer.type !== 'chooseName' || typeof answer.value !== 'string' || !answer.value.trim()) {
        return 'Choose a card name for Memory Test.'
      }
      named.push(answer.value.trim().toLocaleLowerCase('en'))
    }
    if (named.length < faceDownExiled.length) {
      return {
        decision: {
          type: 'chooseName',
          chooserSeatId: seat.id,
          nameKind: 'cardName',
          excludeLandNames: false,
          suggestions: [],
          prompt: `Memory Test: Name face-down exiled card ${named.length + 1} of ${faceDownExiled.length}.`,
        },
        state: { named },
      }
    }
    const actual = faceDownExiled.map((c) => String(c.name ?? '').trim().toLocaleLowerCase('en')).sort()
    const guessed = [...named].sort()
    const matched = actual.length === guessed.length && actual.every((name, idx) => name === guessed[idx])
    if (matched) {
      for (const card of faceDownExiled) delete card.faceDown
    }
    ctx.bindings[step.bind] = { value: matched ? 1 : 0 }
    return undefined
  },
  describe: () => 'name the exiled face-down cards for Memory Test',
})

// #407 (Push Your Luck Visit): Reveal cards from the top of your library until you decide to stop,
// shuffle the revealed cards back into your library, and bind their total mana value.
export const pushYourLuckReveal = defineOp({
  op: 'pushYourLuckReveal',
  decides: true,
  fields: {
    bind: BINDING_NAME,
  },
  execute(ctx, step, { state, answer } = {}) {
    const seat = resolvePlayer(ctx, 'you')
    if (!seat || !Array.isArray(seat.mainDeck)) {
      ctx.bindings[step.bind] = { value: 0 }
      return undefined
    }
    const revealedIds = Array.isArray(state?.revealedIds) ? [...state.revealedIds] : []
    const revealedNames = Array.isArray(state?.revealedNames) ? [...state.revealedNames] : []
    let totalMv = Number.isSafeInteger(state?.totalMv) ? state.totalMv : 0
    const revealedCards = Array.isArray(state?.revealedCards) ? [...state.revealedCards] : []

    if (state) {
      if (!answer || answer.type !== 'chooseOption' || !['reveal', 'stop'].includes(answer.value)) {
        return 'Choose whether to reveal another card or stop.'
      }
      if (answer.value === 'stop') {
        if (revealedCards.length > 0) {
          seat.mainDeck.push(...revealedCards)
          shuffleInPlace(seat.mainDeck)
          seat.mainDeckCount = seat.mainDeck.length
          ctx.events.push({ type: 'library-shuffled', seatId: seat.id })
        }
        ctx.bindings[step.bind] = { value: totalMv }
        return undefined
      }
      if (seat.mainDeck.length > 0) {
        const card = seat.mainDeck.pop()
        seat.mainDeckCount = seat.mainDeck.length
        const mv = Number.isSafeInteger(card.cmc) ? card.cmc : Number.isSafeInteger(card.mana_value) ? card.mana_value : 0
        totalMv += mv
        revealedCards.push(card)
        revealedIds.push(card.id)
        revealedNames.push(card.name ?? 'Card')
        ctx.events.push({ type: 'card-revealed', seatId: seat.id, cardId: card.id, cardName: card.name })
      }
    }

    if (seat.mainDeck.length === 0) {
      if (revealedCards.length > 0) {
        seat.mainDeck.push(...revealedCards)
        shuffleInPlace(seat.mainDeck)
        seat.mainDeckCount = seat.mainDeck.length
        ctx.events.push({ type: 'library-shuffled', seatId: seat.id })
      }
      ctx.bindings[step.bind] = { value: totalMv }
      return undefined
    }

    const summary = revealedNames.length > 0 ? `Revealed (${revealedNames.length}, total MV ${totalMv}): ${revealedNames.slice(-4).join(', ')}. ` : ''
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: seat.id,
        prompt: `Push Your Luck — ${summary}Reveal the top card of your library or stop?`.slice(0, 300),
        options: [
          { value: 'reveal', label: 'Reveal top card' },
          { value: 'stop', label: `Stop (total MV: ${totalMv})` },
        ],
      },
      state: { revealedIds, revealedNames, totalMv, revealedCards },
    }
  },
  describe: () => 'reveal cards from top of library until you stop for Push Your Luck',
})

const LEGENDARY_CREATURES_BY_MV = Object.freeze({
  0: [
    { name: 'Rograkh, Son of Rohgahh', type_line: 'Legendary Creature — Kobold Warrior', power: '0', toughness: '1', colors: ['R'], keywords: ['First strike', 'Menace', 'Trample'] },
    { name: 'Asmoranomardicadaistinaculdacar', type_line: 'Legendary Creature — Human Wizard', power: '3', toughness: '3', colors: ['B', 'R'], keywords: [] },
  ],
  1: [
    { name: 'Isamaru, Hound of Konda', type_line: 'Legendary Creature — Dog', power: '2', toughness: '2', colors: ['W'], keywords: [] },
    { name: 'Ragavan, Nimble Pilferer', type_line: 'Legendary Creature — Monkey Pirate', power: '2', toughness: '1', colors: ['R'], keywords: [] },
  ],
  2: [
    { name: 'Thalia, Guardian of Thraben', type_line: 'Legendary Creature — Human Soldier', power: '2', toughness: '1', colors: ['W'], keywords: ['First strike'] },
    { name: 'Gaddock Teeg', type_line: 'Legendary Creature — Kithkin Advisor', power: '2', toughness: '2', colors: ['G', 'W'], keywords: [] },
  ],
  3: [
    { name: 'Krenko, Tin Street Kingpin', type_line: 'Legendary Creature — Goblin', power: '1', toughness: '2', colors: ['R'], keywords: [] },
    { name: 'Adeline, Resplendent Cathar', type_line: 'Legendary Creature — Human Knight', power: '3', toughness: '4', colors: ['W'], keywords: ['Vigilance'] },
  ],
  4: [
    { name: 'Sheoldred, the Apocalypse', type_line: 'Legendary Creature — Phyrexian Praetor', power: '4', toughness: '5', colors: ['B'], keywords: ['Deathtouch'] },
    { name: "Atraxa, Praetors' Voice", type_line: 'Legendary Creature — Phyrexian Angel Horror', power: '4', toughness: '4', colors: ['W', 'U', 'B', 'G'], keywords: ['Flying', 'Vigilance', 'Deathtouch', 'Lifelink'] },
  ],
  5: [
    { name: 'Lyra Dawnbringer', type_line: 'Legendary Creature — Angel', power: '5', toughness: '5', colors: ['W'], keywords: ['Flying', 'First strike', 'Lifelink'] },
    { name: 'Kenrith, the Returned King', type_line: 'Legendary Creature — Human Noble', power: '5', toughness: '5', colors: ['W'], keywords: [] },
  ],
  6: [
    { name: 'Etali, Primal Storm', type_line: 'Legendary Creature — Elder Dinosaur', power: '6', toughness: '6', colors: ['R'], keywords: [] },
    { name: 'Niv-Mizzet, Parun', type_line: 'Legendary Creature — Dragon Wizard', power: '5', toughness: '5', colors: ['U', 'R'], keywords: ['Flying'] },
  ],
  7: [
    { name: 'Elesh Norn, Grand Cenobite', type_line: 'Legendary Creature — Phyrexian Praetor', power: '4', toughness: '7', colors: ['W'], keywords: ['Vigilance'] },
    { name: 'Atraxa, Grand Unifier', type_line: 'Legendary Creature — Phyrexian Angel', power: '7', toughness: '7', colors: ['W', 'U', 'B', 'G'], keywords: ['Flying', 'Vigilance', 'Deathtouch', 'Lifelink'] },
  ],
  8: [
    { name: 'Avacyn, Angel of Hope', type_line: 'Legendary Creature — Angel', power: '8', toughness: '8', colors: ['W'], keywords: ['Flying', 'Vigilance', 'Indestructible'] },
    { name: 'Griselbrand', type_line: 'Legendary Creature — Demon', power: '7', toughness: '7', colors: ['B'], keywords: ['Flying', 'Lifelink'] },
  ],
  9: [
    { name: 'Zacama, Primal Calamity', type_line: 'Legendary Creature — Elder Dinosaur', power: '9', toughness: '9', colors: ['R', 'G', 'W'], keywords: ['Vigilance', 'Reach', 'Trample'] },
  ],
  10: [
    { name: 'Ulamog, the Ceaseless Hunger', type_line: 'Legendary Creature — Eldrazi', power: '10', toughness: '10', colors: [], keywords: ['Indestructible'] },
  ],
  11: [
    { name: 'Kozilek, Butcher of Truth', type_line: 'Legendary Creature — Eldrazi', power: '12', toughness: '12', colors: [], keywords: [] },
  ],
  12: [
    { name: 'Ghalta, Primal Hunger', type_line: 'Legendary Creature — Elder Dinosaur', power: '12', toughness: '12', colors: ['G'], keywords: ['Trample'] },
  ],
})

// #407: Gallery of Legends — choose a legendary creature card name with the same mana value
// as the bound exiled card, create a hasty token copy of it, and exile it at next end step.
export const galleryOfLegendsToken = defineOp({
  op: 'galleryOfLegendsToken',
  decides: true,
  fields: {
    cardFrom: BINDING_NAME,
  },
  execute(ctx, step, { state, answer } = {}) {
    const seat = resolvePlayer(ctx, 'you')
    if (!seat) return undefined

    if (!state) {
      const bound = ctx.bindings?.[step.cardFrom]
      const entry = Array.isArray(bound) ? bound[0] : bound
      const cardId = entry?.cardId ?? entry?.value
      const exiledCard = (ctx.seats ?? []).flatMap((s) => s.exileCards ?? []).find((c) => c.id === cardId)
        ?? (ctx.seats ?? []).flatMap((s) => s.battlefieldCards ?? []).find((c) => c.id === cardId)
      const mv = Number.isSafeInteger(exiledCard?.cmc) ? exiledCard.cmc : Number.isSafeInteger(exiledCard?.mana_value) ? exiledCard.mana_value : 0
      const candidates = LEGENDARY_CREATURES_BY_MV[mv] ?? [
        { name: `Legendary Champion (MV ${mv})`, type_line: 'Legendary Creature — Avatar', power: String(Math.max(1, mv)), toughness: String(Math.max(1, mv)), colors: [], keywords: [] },
      ]
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: `Gallery of Legends: choose a legendary creature with mana value ${mv} to create as a hasty token.`,
          options: candidates.map((c, idx) => ({
            value: String(idx),
            label: `${c.name} (${c.power}/${c.toughness})`,
          })),
        },
        state: { mv, candidates },
      }
    }

    const idx = Number(answer?.value)
    const chosen = state.candidates[Number.isSafeInteger(idx) && idx >= 0 && idx < state.candidates.length ? idx : 0]
    if (!chosen) return undefined
    const pos = findAvailableBattlefieldPosition(seat)
    const tokenId = `gallery-token-${Date.now()}-${Math.floor(Math.random() * 1e6)}`
    const token = {
      id: tokenId,
      name: chosen.name,
      type_line: chosen.type_line,
      power: chosen.power,
      toughness: chosen.toughness,
      cmc: state.mv,
      colors: [...chosen.colors],
      keywords: [...new Set([...chosen.keywords, 'Haste'])],
      isToken: true,
      ownerSeatId: seat.id,
      controllerSeatId: seat.id,
      rotation: 0,
      summoningSick: false,
      enteredTurnNumber: ctx.turnState?.turnNumber ?? 1,
      x: pos.x,
      y: pos.y,
    }
    seat.battlefieldCards ??= []
    seat.battlefieldCards.push(token)
    seat.battlefieldCount = seat.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', seatId: seat.id, cardId: token.id, cardName: token.name, isToken: true })
    ctx.turnState.delayedTriggers ??= []
    ctx.turnState.delayedTriggers.push({
      id: `gallery-exile-${token.id}`,
      controllerSeatId: seat.id,
      sourceCardId: ctx.stackObject?.sourceCardId ?? token.id,
      when: { events: ['turn-end-step-begins'] },
      label: `Exile ${token.name} at the beginning of the next end step.`,
      oneShot: true,
      program: [{ op: 'exilePermanent', objects: { card: token.id } }],
    })
    return undefined
  },
  describe: () => 'choose a legendary creature with matching mana value and create a hasty token copy exiled at next end step',
})
