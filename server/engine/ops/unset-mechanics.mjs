// Digitally feasible Silver-bordered / Acorn / Un-set domain operations (#408).

import { getPlayerStatics } from '../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../../rules-characteristics.mjs'
import { isLegalTarget } from '../../rules-targeting.mjs'
import { putPermanentCardOntoBattlefield } from '../../rules-permanents.mjs'
import { clearCardAttachments } from '../../rules-state.mjs'
import { discardFromHandForRules } from '../../rules-state/rules-discard.mjs'
import { adjustPermanentCounter, getCounterAmount, getPermanentCounterTypes } from '../../rules-state/rules-counters.mjs'
import { removePermanentFromCombat } from '../combat-restrictions.mjs'
import { clearExileState } from '../exile-and-escape-helpers.mjs'
import { randomInt } from '../random.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../refs.mjs'
import { integer, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'

const CORE_MAGIC_WORDS = [
  'ability', 'activate', 'add', 'all', 'angel', 'another', 'artifact', 'attack', 'attacks',
  'battlefield', 'bear', 'beginning', 'bird', 'black', 'block', 'blocks', 'blue',
  'card', 'cards', 'cast', 'choose', 'chosen', 'color', 'colorless', 'combat', 'control', 'controls',
  'copy', 'counter', 'counters', 'create', 'creature', 'creatures',
  'damage', 'deals', 'deathtouch', 'destroy', 'dies', 'discard', 'double', 'dragon', 'draw',
  'each', 'elf', 'enchantment', 'end', 'enters', 'exile',
  'first', 'five', 'flying', 'four', 'gain', 'gains', 'goblin', 'graveyard', 'green',
  'hand', 'haste', 'hexproof', 'human',
  'indestructible', 'instant', 'land', 'lands', 'library', 'life', 'lifelink', 'lose', 'loses',
  'mana', 'may', 'menace', 'mill',
  'nonland', 'one', 'opponent', 'opponents', 'other', 'owner',
  'pay', 'permanent', 'permanents', 'planeswalker', 'player', 'players', 'power', 'put',
  'reach', 'red', 'remove', 'return', 'reveal',
  'sacrifice', 'scry', 'search', 'shuffle', 'six', 'sorcery', 'spell', 'spells', 'squirrel', 'step', 'strike',
  'tap', 'tapped', 'target', 'three', 'token', 'tokens', 'top', 'toughness', 'trample', 'triggered', 'turn', 'two',
  'untap', 'upkeep', 'vigilance', 'ward', 'white', 'win', 'wizard', 'you', 'your', 'zombie',
]

const CONSONANTS_WITH_Y = ['B', 'C', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'M', 'N', 'P', 'Q', 'R', 'S', 'T', 'V', 'W', 'X', 'Y', 'Z']

const COUNTER_STOPWORDS = new Set([
  'a', 'an', 'all', 'any', 'each', 'more', 'no', 'one', 'other', 'that', 'the', 'their', 'these', 'those',
  'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'many', 'additional', 'fewer',
  'extra', 'kind', 'kinds', 'type', 'types', 'of', 'with', 'without', 'for', 'from', 'its', 'your',
])

function extractWordsFromCard(card, minLength, into) {
  if (!card || typeof card !== 'object') return
  const texts = [
    String(card.name ?? ''),
    String(card.type_line ?? ''),
    String(card.oracle_text ?? '').replace(/\([^)]*\)/g, ' '),
  ]
  for (const text of texts) {
    for (const token of text.split(/[^A-Za-z]+/)) {
      const lower = token.trim().toLocaleLowerCase('en')
      if (lower.length >= minLength) into.add(lower)
    }
  }
}

function buildSelectableWords(ctx, chooserSeatId, minLength = 1) {
  const dynamicWords = new Set()
  for (const seat of ctx.seats ?? []) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) extractWordsFromCard(perm, minLength, dynamicWords)
    for (const gy of seat.graveyardCards ?? []) extractWordsFromCard(gy, minLength, dynamicWords)
    for (const cmd of [seat.commanderCard, seat.partnerCommanderCard].filter(Boolean)) extractWordsFromCard(cmd, minLength, dynamicWords)
    for (const ex of seat.exileCards ?? []) {
      if (!ex?.faceDown && !ex?.isExiledFaceDown) extractWordsFromCard(ex, minLength, dynamicWords)
    }
    if (seat.id === chooserSeatId) {
      for (const hc of seat.handCards ?? []) extractWordsFromCard(hc, minLength, dynamicWords)
    }
  }
  for (const item of ctx.turnState?.stack ?? []) {
    extractWordsFromCard(item?.cardSnapshot, minLength, dynamicWords)
  }
  const combined = [...dynamicWords]
  for (const core of CORE_MAGIC_WORDS) {
    if (core.length >= minLength && !dynamicWords.has(core)) combined.push(core)
  }
  return combined.slice(0, 250).sort((a, b) => a.localeCompare(b, 'en'))
}

function completeNameWords(name) {
  return String(name ?? '')
    .split(/\s+/)
    .map((w) => w.replace(/^[^A-Za-z0-9'-]+|[^A-Za-z0-9'-]+$/g, '').toLocaleLowerCase('en'))
    .filter(Boolean)
}

function rollSingleD6ForSeat(ctx, seatId, sourceCardId) {
  const statics = getPlayerStatics(ctx.seats, ctx.turnState, seatId)
  const extra = Math.min(20, statics?.rollsExtraDice ?? 0)
  const rolled = Array.from({ length: 1 + extra }, () => randomInt(6) + 1)
  for (let i = 0; i < extra; i += 1) rolled.splice(rolled.indexOf(Math.min(...rolled)), 1)
  const dieBonus = Number.isSafeInteger(statics?.dieRollBonus) ? statics.dieRollBonus : 0
  const result = Math.max(1, rolled[0] + dieBonus)
  ctx.events?.push({
    type: 'dice-rolled',
    seatId,
    sourceCardId,
    dieSides: 6,
    results: [result],
    result,
  })
  return result
}

export const chooseMagicWord = defineOp({
  op: 'chooseMagicWord',
  decides: true,
  fields: {
    minLength: optional(integer({ min: 1, max: 20 })),
    bind: BINDING_NAME,
    prompt: optional(string({ maxLength: 200 })),
  },
  execute(ctx, step, resume = {}) {
    const chooserSeatId = ctx.stackObject?.controllerSeatId
    const minLen = step.minLength ?? 1
    if (!resume.state) {
      const words = buildSelectableWords(ctx, chooserSeatId, minLen)
      const labelSuffix = minLen >= 5 ? ' with five or more letters' : minLen >= 4 ? ' with four or more letters' : ''
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId,
          prompt: step.prompt ?? `Choose a word${labelSuffix}.`,
          options: words.map((w) => ({ value: w, label: w })),
        },
        state: { words },
      }
    }
    const chosen = String(resume.answer?.value ?? '')
    const valid = resume.state.words.includes(chosen) ? chosen : (resume.state.words[0] ?? 'creature')
    ctx.bindings[step.bind] = { value: valid }
    return undefined
  },
  describe: () => 'choose a word',
})

export const achHansRunSearch = defineOp({
  op: 'achHansRunSearch',
  decides: true,
  fields: { nameFrom: BINDING_NAME },
  execute(ctx, step, resume = {}) {
    const seat = resolvePlayer(ctx, 'you')
    if (!seat) return undefined
    const chosenName = String(ctx.bindings?.[step.nameFrom]?.value ?? '').trim()
    if (!chosenName) return { branch: [{ op: 'shuffle', players: 'you' }] }
    if (!resume.state) {
      const lower = chosenName.toLocaleLowerCase('en')
      const matches = (seat.mainDeck ?? []).filter((c) => {
        const name = String(c?.name ?? '').toLocaleLowerCase('en')
        const front = name.split('//', 1)[0].trim()
        return (name === lower || front === lower) && /\bCreature\b/i.test(String(c?.type_line ?? '').split('//', 1)[0])
      })
      if (matches.length === 0) {
        return { branch: [{ op: 'shuffle', players: 'you' }] }
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: `"Ach! Hans, Run!": Put a card named ${chosenName} onto the battlefield?`,
          options: [
            ...matches.slice(0, 50).map((c) => ({ value: c.id, label: c.name })),
            { value: 'fail', label: 'Fail to find' },
          ],
        },
        state: { chosenName },
      }
    }
    const pickedId = String(resume.answer?.value ?? 'fail')
    if (pickedId === 'fail') return { branch: [{ op: 'shuffle', players: 'you' }] }
    const idx = (seat.mainDeck ?? []).findIndex((c) => c?.id === pickedId)
    if (idx < 0) return { branch: [{ op: 'shuffle', players: 'you' }] }
    const [card] = seat.mainDeck.splice(idx, 1)
    seat.deckCount = seat.mainDeck.length
    const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'library')
    const branch = [{ op: 'shuffle', players: 'you' }]
    if (entered?.ok && entered.entered) {
      branch.push(
        { op: 'modify', objects: { card: card.id }, addKeywords: ['Haste'], duration: 'permanent' },
        { op: 'scheduleAtEndStep', objects: { card: card.id }, action: 'exile' },
      )
    }
    return { branch }
  },
  describe: () => 'search your library for the named creature card, put it onto the battlefield with haste, and exile it at the next end step',
})

export const baronVonCountDecrement = defineOp({
  op: 'baronVonCountDecrement',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    if (!resume.state) {
      const source = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)
      if (!source) return undefined
      const doom = getCounterAmount(source.card, 'doom')
      if (doom <= 0) return undefined
      adjustPermanentCounter(source.card, 'doom', -1)
      ctx.events?.push({ type: 'counter-removed', cardId: source.card.id, seatId: source.seat.id, counterType: 'doom', amount: 1 })
      if (doom > 1) return undefined
      adjustPermanentCounter(source.card, 'doom', 5)
      ctx.events?.push({ type: 'counter-added', cardId: source.card.id, seatId: source.seat.id, counterType: 'doom', amount: 5 })
      const candidates = (ctx.seats ?? []).filter((s) => !s.isEliminated)
      if (candidates.length === 0) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: ctx.stackObject.controllerSeatId,
          prompt: 'Baron Von Count: Choose target player to destroy.',
          options: candidates.map((s) => ({ value: String(s.id), label: s.playerName ?? `Player ${s.id}` })),
        },
        state: { candidateSeatIds: candidates.map((s) => s.id) },
      }
    }
    const targetId = Number(resume.answer?.value)
    const chosenId = resume.state.candidateSeatIds.includes(targetId) ? targetId : resume.state.candidateSeatIds[0]
    if (!Number.isSafeInteger(chosenId)) return undefined
    return { branch: [{ op: 'endGame', result: 'lose', player: { seat: chosenId } }] }
  },
  describe: () => 'move the doom counter on Baron Von Count and destroy target player when it moves from 1',
})

export const burningCinderTap = defineOp({
  op: 'burningCinderTap',
  decides: true,
  fields: { tappedFrom: BINDING_NAME, tapperFrom: BINDING_NAME },
  execute(ctx, step, resume = {}) {
    const tappedRaw = ctx.bindings?.[step.tappedFrom]
    const tappedEntry = Array.isArray(tappedRaw) ? tappedRaw[0] : tappedRaw
    const tappedCardId = tappedEntry?.cardId ?? (typeof tappedEntry === 'string' ? tappedEntry : null)
    const tapper = resolvePlayer(ctx, { binding: step.tapperFrom })
    if (!tappedCardId || !tapper) return undefined
    const opponents = (ctx.seats ?? []).filter((s) => !s.isEliminated && s.id !== tapper.id)
    if (opponents.length === 0) return undefined
    let chosenSeatId = opponents.length === 1 ? opponents[0].id : null
    if (chosenSeatId === null) {
      if (!resume.state) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: tapper.id,
            prompt: 'Burning Cinder Fury of Crimson Chaos Fire: Choose an opponent to gain control of that permanent at the beginning of the next end step.',
            options: opponents.map((s) => ({ value: String(s.id), label: s.playerName ?? `Player ${s.id}` })),
          },
          state: { oppIds: opponents.map((s) => s.id) },
        }
      }
      const picked = Number(resume.answer?.value)
      chosenSeatId = resume.state.oppIds.includes(picked) ? picked : resume.state.oppIds[0]
    }
    ctx.turnState.delayedTriggers ??= []
    ctx.turnState.delayedTriggers.push({
      id: `burning-cinder-${tappedCardId}-${ctx.turnState.turnNumber ?? 1}-${randomInt(1_000_000)}`,
      controllerSeatId: ctx.stackObject?.controllerSeatId ?? tapper.id,
      sourceCardId: ctx.stackObject?.sourceCardId ?? tappedCardId,
      when: { events: ['turn-end-step-begins'] },
      label: 'The chosen opponent gains control of that permanent.',
      oneShot: true,
      program: [{ op: 'giveControl', objects: { card: tappedCardId }, to: { seat: chosenSeatId } }],
    })
    return undefined
  },
  describe: () => 'choose an opponent to gain control of the tapped permanent at the next end step',
})

export const burningCinderEndStep = defineOp({
  op: 'burningCinderEndStep',
  fields: { player: PLAYER_REF },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat) return undefined
    const turnNum = ctx.turnState?.turnNumber ?? 1
    if (ctx.turnState?.tappedNonlandSeatTurnBySeatId?.[seat.id] === turnNum) return undefined
    return { branch: [{ op: 'dealDamage', amount: 3, targetSeatId: seat.id }] }
  },
  describe: () => 'deal 3 damage to that player if they did not tap any nonland permanents this turn',
})

export const checksAndBalancesTrigger = defineOp({
  op: 'checksAndBalancesTrigger',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const spellId = ctx.stackObject?.eventStackObjectId
    const stackObj = (ctx.turnState?.stack ?? []).find((s) => s.id === spellId)
    if (!stackObj) return undefined
    let state = resume.state
    if (!state) {
      const casterId = stackObj.controllerSeatId
      const queue = (ctx.seats ?? [])
        .filter((s) => !s.isEliminated && s.id !== casterId && (s.handCards?.length ?? 0) >= 1)
        .map((s) => s.id)
      state = { queue, anyDiscarded: false }
    } else {
      const responderId = state.currentSeatId
      const val = String(resume.answer?.value ?? 'decline')
      if (val.startsWith('discard:')) {
        const cardId = val.slice('discard:'.length)
        const responder = (ctx.seats ?? []).find((s) => s.id === responderId && !s.isEliminated)
        if (responder && (responder.handCards ?? []).some((c) => c?.id === cardId)) {
          const eventsOut = ctx.events ?? []
          const discarded = discardFromHandForRules(ctx.seats, ctx.turnState, ctx.stackObject, responder, cardId, false, {}, eventsOut)
          if (discarded?.ok !== false) {
            state = { ...state, anyDiscarded: true }
          }
        }
      }
    }
    while (state.queue.length > 0) {
      const nextSeatId = state.queue[0]
      const restQueue = state.queue.slice(1)
      const opp = (ctx.seats ?? []).find((s) => s.id === nextSeatId && !s.isEliminated)
      if (!opp || (opp.handCards?.length ?? 0) === 0) {
        state = { ...state, queue: restQueue }
        continue
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: opp.id,
          prompt: `Checks and Balances: Discard a card to counter ${stackObj.label ?? stackObj.cardSnapshot?.name ?? 'that spell'}?`,
          options: [
            ...opp.handCards.slice(0, 100).map((c) => ({ value: `discard:${c.id}`, label: `Discard ${c.name}` })),
            { value: 'decline', label: 'Do not discard' },
          ],
        },
        state: { ...state, currentSeatId: opp.id, queue: restQueue },
      }
    }
    if (state.anyDiscarded && (ctx.turnState?.stack ?? []).some((s) => s.id === spellId)) {
      return { branch: [{ op: 'counter', stackObject: spellId }] }
    }
    return undefined
  },
  describe: () => "each of that player's opponents may discard a card; if any do, counter that spell",
})

export const decisionsDecisions = defineOp({
  op: 'decisionsDecisions',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = resolvePlayer(ctx, 'you')
    if (!seat || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) return undefined
    if (!resume.state) {
      const count = Math.min(3, seat.mainDeck.length)
      const topCards = []
      for (let i = 0; i < count; i += 1) {
        const c = seat.mainDeck[seat.mainDeck.length - 1 - i]
        if (c) {
          topCards.push(c)
          ctx.events?.push({ type: 'card-revealed', seatId: seat.id, cardId: c.id, cardName: c.name, fromZone: 'library' })
        }
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: `Decisions, Decisions: Choose a consonant (revealed: ${topCards.map((c) => c.name).join(', ')}).`,
          options: CONSONANTS_WITH_Y.map((c) => ({ value: c, label: c })),
        },
        state: { topCardIds: topCards.map((c) => c.id) },
      }
    }
    const raw = String(resume.answer?.value ?? 'B').toUpperCase()
    const consonant = (CONSONANTS_WITH_Y.includes(raw) ? raw : 'B').toLowerCase()
    const matching = []
    const rest = []
    for (const id of resume.state.topCardIds) {
      const idx = seat.mainDeck.findIndex((c) => c?.id === id)
      if (idx < 0) continue
      const [card] = seat.mainDeck.splice(idx, 1)
      const firstWord = String(card?.name ?? '').trim().split(/\s+/)[0]?.toLocaleLowerCase('en') ?? ''
      if (firstWord.includes(consonant)) matching.push(card)
      else rest.push(card)
    }
    seat.handCards ??= []
    for (const card of matching) {
      seat.handCards.push(card)
      ctx.events?.push({ type: 'card-moved', seatId: seat.id, cardId: card.id, fromZone: 'library', toZone: 'hand' })
    }
    if (rest.length > 0) {
      seat.mainDeck.unshift(...rest)
    }
    seat.handCount = seat.handCards.length
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  describe: () => 'reveal top three cards, choose a consonant, put first-word matches into hand and the rest on the bottom',
})

export const freeForAllUpkeep = defineOp({
  op: 'freeForAllUpkeep',
  fields: { player: PLAYER_REF },
  execute(ctx, step) {
    const activeSeat = resolvePlayer(ctx, step.player)
    const sourceId = ctx.stackObject?.sourceCardId
    if (!activeSeat || activeSeat.isEliminated || typeof sourceId !== 'string') return undefined
    const pool = []
    for (const seat of ctx.seats ?? []) {
      for (const card of seat.exileCards ?? []) {
        if (card?.exiledWithCardId === sourceId) pool.push({ holder: seat, card })
      }
    }
    if (pool.length === 0) return undefined
    const chosen = pool[randomInt(pool.length)]
    const idx = chosen.holder.exileCards.indexOf(chosen.card)
    if (idx < 0) return undefined
    chosen.holder.exileCards.splice(idx, 1)
    chosen.holder.exileCount = chosen.holder.exileCards.length
    clearExileState(chosen.card)
    delete chosen.card.faceDown
    delete chosen.card.isExiledFaceDown
    putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, activeSeat, chosen.card, ctx.events, 'exile')
    return undefined
  },
  describe: () => 'choose a card exiled with Free-for-All at random and put it onto the battlefield under that player’s control',
})

export const freeRangeChickenCheck = defineOp({
  op: 'freeRangeChickenCheck',
  fields: { first: BINDING_NAME, second: BINDING_NAME },
  execute(ctx, step) {
    const r1 = Number(ctx.bindings?.[step.first]?.value ?? 0)
    const r2 = Number(ctx.bindings?.[step.second]?.value ?? 0)
    const total = r1 + r2
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)
    const turnNum = ctx.turnState?.turnNumber ?? 1
    let duplicate = false
    if (source?.card) {
      if (source.card.freeRangeTurnNumber !== turnNum || !Array.isArray(source.card.freeRangeTotals)) {
        source.card.freeRangeTurnNumber = turnNum
        source.card.freeRangeTotals = []
      }
      duplicate = source.card.freeRangeTotals.includes(total)
      source.card.freeRangeTotals.push(total)
    }
    const branch = []
    if (r1 > 0 && r1 === r2) {
      branch.push({ op: 'modify', objects: { source: true }, power: r1, toughness: r1, duration: 'untilEndOfTurn' })
    }
    if (duplicate) {
      branch.push({ op: 'sacrifice', objects: { source: true } })
    }
    return branch.length > 0 ? { branch } : undefined
  },
  describe: () => 'apply Free-Range Chicken doubles bonus and sacrifice if total repeats this turn',
})

export const gerrymanderLands = defineOp({
  op: 'gerrymanderLands',
  fields: {},
  execute(ctx) {
    const activeSeats = (ctx.seats ?? []).filter((s) => !s.isEliminated)
    const countsBySeat = new Map()
    const exiledPool = []
    for (const seat of activeSeats) {
      const lands = (seat.battlefieldCards ?? []).filter((perm) => {
        const ch = deriveCardCharacteristics(perm, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return /\bLand\b/i.test(ch?.typeLine ?? perm?.type_line ?? '')
      })
      countsBySeat.set(seat.id, lands.length)
      for (const land of lands) {
        clearCardAttachments(ctx.seats, land.id)
        removePermanentFromCombat(ctx.turnState, land.id)
        land.battlefieldExits = (Number.isSafeInteger(land.battlefieldExits) ? land.battlefieldExits : 0) + 1
        const idx = seat.battlefieldCards.indexOf(land)
        if (idx >= 0) seat.battlefieldCards.splice(idx, 1)
        seat.battlefieldCount = seat.battlefieldCards.length
        if (land.isToken === true) continue
        const owner = (ctx.seats ?? []).find((s) => s.id === land.ownerSeatId && !s.isEliminated) ?? seat
        owner.exileCards ??= []
        owner.exileCards.push(land)
        owner.exileCount = owner.exileCards.length
        ctx.events?.push({ type: 'card-exiled', seatId: owner.id, cardId: land.id, cardName: land.name, fromZone: 'battlefield' })
        exiledPool.push({ holder: owner, card: land })
      }
    }
    for (let i = exiledPool.length - 1; i > 0; i -= 1) {
      const j = randomInt(i + 1)
      const tmp = exiledPool[i]
      exiledPool[i] = exiledPool[j]
      exiledPool[j] = tmp
    }
    let cursor = 0
    for (const seat of activeSeats) {
      const share = countsBySeat.get(seat.id) ?? 0
      for (let k = 0; k < share && cursor < exiledPool.length; k += 1) {
        const entry = exiledPool[cursor]
        cursor += 1
        const idx = entry.holder.exileCards.indexOf(entry.card)
        if (idx >= 0) {
          entry.holder.exileCards.splice(idx, 1)
          entry.holder.exileCount = entry.holder.exileCards.length
        }
        clearExileState(entry.card)
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, entry.card, ctx.events, 'exile')
      }
    }
    return undefined
  },
  describe: () => 'exile all lands and randomly redistribute the same count of lands back to each player',
})

function extractReferencedCounterTypes(card, ctx) {
  const ch = deriveCardCharacteristics(card, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState)
  const text = String(ch?.oracleText ?? card?.oracle_text ?? '').replace(/\([^)]*\)/g, ' ')
  const found = []
  const seen = new Set()
  const re = /([+-]\d+\/[+-]\d+|[A-Za-z][A-Za-z'-]*)\s+counters?\b/g
  for (const m of text.matchAll(re)) {
    const raw = m[1]
    const norm = /^[+-]\d+\/[+-]\d+$/.test(raw) ? raw : raw.toLocaleLowerCase('en')
    if (COUNTER_STOPWORDS.has(norm) || seen.has(norm)) continue
    seen.add(norm)
    found.push(norm)
  }
  return found
}

export const giantFanMoveCounter = defineOp({
  op: 'giantFanMoveCounter',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const chooserSeatId = ctx.stackObject?.controllerSeatId
    const allPerms = (ctx.seats ?? []).filter((s) => !s.isEliminated)
      .flatMap((s) => (s.battlefieldCards ?? []).map((card) => ({ card, seat: s })))
    if (allPerms.length < 2) return undefined
    let state = resume.state
    if (!state) {
      const sources = allPerms.filter(({ card }) => getPermanentCounterTypes(card).length > 0)
      if (sources.length === 0) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId,
          prompt: 'Giant Fan: Choose a permanent to move a counter from.',
          options: sources.map(({ card }) => ({ value: card.id, label: card.name })),
        },
        state: { stage: 'pickFrom' },
      }
    }
    if (state.stage === 'pickFrom') {
      const fromId = String(resume.answer?.value ?? '')
      const fromEntry = findBattlefieldCard(ctx.seats, fromId)
      if (!fromEntry) return undefined
      const types = getPermanentCounterTypes(fromEntry.card)
      if (types.length === 0) return undefined
      if (types.length > 1) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId,
            prompt: `Giant Fan: Choose which counter to remove from ${fromEntry.card.name}.`,
            options: types.map((t) => ({ value: t, label: `${t} counter` })),
          },
          state: { stage: 'pickRemovedType', fromId },
        }
      }
      state = { stage: 'needTo', fromId, removedType: types[0] }
    } else if (state.stage === 'pickRemovedType') {
      const fromEntry = findBattlefieldCard(ctx.seats, state.fromId)
      if (!fromEntry) return undefined
      const types = getPermanentCounterTypes(fromEntry.card)
      const picked = String(resume.answer?.value ?? '')
      const removedType = types.includes(picked) ? picked : types[0]
      if (!removedType) return undefined
      state = { stage: 'needTo', fromId: state.fromId, removedType }
    }
    if (state.stage === 'needTo') {
      const targets = allPerms.filter(({ card }) => card.id !== state.fromId)
      if (targets.length === 0) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId,
          prompt: 'Giant Fan: Choose another permanent to put the counter onto.',
          options: targets.map(({ card }) => ({ value: card.id, label: card.name })),
        },
        state: { stage: 'pickTo', fromId: state.fromId, removedType: state.removedType },
      }
    }
    if (state.stage === 'pickTo') {
      const toId = String(resume.answer?.value ?? '')
      const fromEntry = findBattlefieldCard(ctx.seats, state.fromId)
      const toEntry = toId !== state.fromId ? findBattlefieldCard(ctx.seats, toId) : null
      if (!fromEntry || !toEntry || getCounterAmount(fromEntry.card, state.removedType) <= 0) return undefined
      const refTypes = extractReferencedCounterTypes(toEntry.card, ctx)
      if (refTypes.length > 1) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId,
            prompt: `Giant Fan: Choose which counter referenced on ${toEntry.card.name} the moved counter becomes.`,
            options: refTypes.map((t) => ({ value: t, label: `${t} counter` })),
          },
          state: { stage: 'pickDestType', fromId: state.fromId, toId, removedType: state.removedType, refTypes },
        }
      }
      const destType = refTypes[0] ?? '+1/+1'
      adjustPermanentCounter(fromEntry.card, state.removedType, -1)
      ctx.events?.push({ type: 'counter-removed', cardId: fromEntry.card.id, seatId: fromEntry.seat.id, counterType: state.removedType, amount: 1 })
      return { branch: [{ op: 'addCounters', objects: { card: toEntry.card.id }, counterType: destType, amount: 1 }] }
    }
    if (state.stage === 'pickDestType') {
      const fromEntry = findBattlefieldCard(ctx.seats, state.fromId)
      const toEntry = findBattlefieldCard(ctx.seats, state.toId)
      if (!fromEntry || !toEntry || getCounterAmount(fromEntry.card, state.removedType) <= 0) return undefined
      const picked = String(resume.answer?.value ?? '')
      const destType = state.refTypes.includes(picked) ? picked : (state.refTypes[0] ?? '+1/+1')
      adjustPermanentCounter(fromEntry.card, state.removedType, -1)
      ctx.events?.push({ type: 'counter-removed', cardId: fromEntry.card.id, seatId: fromEntry.seat.id, counterType: state.removedType, amount: 1 })
      return { branch: [{ op: 'addCounters', objects: { card: toEntry.card.id }, counterType: destType, amount: 1 }] }
    }
    return undefined
  },
  describe: () => 'move a counter onto another permanent, converting it to a counter that permanent refers to or +1/+1',
})

export const goToJailUpkeep = defineOp({
  op: 'goToJailUpkeep',
  fields: { player: PLAYER_REF },
  execute(ctx, step) {
    const upkeepSeat = resolvePlayer(ctx, step.player)
    const sourceId = ctx.stackObject?.sourceCardId
    if (!upkeepSeat || typeof sourceId !== 'string') return undefined
    let exiledOwnerSeatId = null
    for (const seat of ctx.seats ?? []) {
      const found = (seat.exileCards ?? []).find((c) => c?.exiledWithCardId === sourceId)
      if (found) {
        exiledOwnerSeatId = Number.isSafeInteger(found.ownerSeatId) ? found.ownerSeatId : seat.id
        break
      }
    }
    if (exiledOwnerSeatId === null || upkeepSeat.id !== exiledOwnerSeatId) return undefined
    const d1 = rollSingleD6ForSeat(ctx, upkeepSeat.id, sourceId)
    const d2 = rollSingleD6ForSeat(ctx, upkeepSeat.id, sourceId)
    if (d1 === d2) {
      return { branch: [{ op: 'sacrifice', objects: { source: true } }] }
    }
    return undefined
  },
  describe: () => 'the exiled card’s owner rolls two six-sided dice; on doubles, sacrifice GO TO JAIL',
})

export const ricochetTrigger = defineOp({
  op: 'ricochetTrigger',
  fields: {},
  execute(ctx) {
    const spellId = ctx.stackObject?.eventStackObjectId
    const stackObj = (ctx.turnState?.stack ?? []).find((s) => s.id === spellId)
    if (!stackObj) return undefined
    const targets = Array.isArray(stackObj.targets) ? stackObj.targets : []
    const singleSeatFromTargets = targets.length === 1
      && Number.isSafeInteger(targets[0]?.seatId)
      && typeof targets[0]?.cardId !== 'string'
      && typeof targets[0]?.stackObjectId !== 'string'
    const singleSeatFromTop = targets.length === 0
      && Number.isSafeInteger(stackObj.targetSeatId)
      && typeof stackObj.targetCardId !== 'string'
    if (!singleSeatFromTargets && !singleSeatFromTop) return undefined

    let contenders = (ctx.seats ?? []).filter((s) => !s.isEliminated)
    if (contenders.length === 0) return undefined
    const sourceId = ctx.stackObject?.sourceCardId
    let rounds = 0
    while (contenders.length > 1 && rounds < 20) {
      rounds += 1
      const rolls = contenders.map((s) => ({ seat: s, roll: rollSingleD6ForSeat(ctx, s.id, sourceId) }))
      const lowest = Math.min(...rolls.map((r) => r.roll))
      contenders = rolls.filter((r) => r.roll === lowest).map((r) => r.seat)
    }
    const winner = contenders[randomInt(contenders.length)]
    if (!winner) return undefined

    const template = stackObj.instructions?.[0]?.targets?.[0] ?? targets[0] ?? {}
    if (!isLegalTarget(ctx.seats, ctx.turnState, { ...template, seatId: winner.id }, stackObj.controllerSeatId, stackObj.sourceCard ?? stackObj.cardSnapshot ?? stackObj, stackObj.kind)) {
      return undefined
    }
    const prevSeatId = singleSeatFromTargets ? targets[0].seatId : stackObj.targetSeatId
    stackObj.targetSeatId = winner.id
    if (Array.isArray(stackObj.targets) && stackObj.targets.length === 1) {
      stackObj.targets = [{ ...stackObj.targets[0], seatId: winner.id }]
    } else {
      stackObj.targets = [{ seatId: winner.id }]
    }
    for (const instr of stackObj.instructions ?? []) {
      if (instr && typeof instr === 'object' && instr.targetSeatId === prevSeatId) {
        instr.targetSeatId = winner.id
      }
    }
    return undefined
  },
  describe: () => 'each player rolls a d6 (rerolling ties) and changes the spell’s single player target to the lowest roller',
})

export const taintedMonkeyMill = defineOp({
  op: 'taintedMonkeyMill',
  decides: true,
  fields: { target: PLAYER_REF },
  execute(ctx, step, resume = {}) {
    const chooserSeatId = ctx.stackObject?.controllerSeatId
    const targetSeat = resolvePlayer(ctx, step.target)
    if (!targetSeat) return undefined
    if (!resume.state) {
      const words = buildSelectableWords(ctx, chooserSeatId, 1)
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId,
          prompt: 'Tainted Monkey: Choose a word.',
          options: words.map((w) => ({ value: w, label: w })),
        },
        state: { words },
      }
    }
    const raw = String(resume.answer?.value ?? '')
    const word = resume.state.words.includes(raw) ? raw : (resume.state.words[0] ?? 'creature')
    return {
      branch: [
        { op: 'mill', players: { seat: targetSeat.id }, amount: 1, bind: '__tmMilled' },
        { op: 'taintedMonkeyCheck', target: { seat: targetSeat.id }, word, milledFrom: '__tmMilled' },
      ],
    }
  },
  describe: () => 'choose a word, target player mills a card, and loses 3 life if that word is in its text box',
})

export const taintedMonkeyCheck = defineOp({
  op: 'taintedMonkeyCheck',
  fields: { target: PLAYER_REF, word: string({ maxLength: 60 }), milledFrom: BINDING_NAME },
  execute(ctx, step) {
    const targetSeat = resolvePlayer(ctx, step.target)
    if (!targetSeat) return undefined
    const entries = [ctx.bindings?.[step.milledFrom]].flat().filter(Boolean)
    if (entries.length === 0) return undefined
    const escaped = step.word.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (!escaped) return undefined
    const re = new RegExp(`\\b${escaped}\\b`, 'i')
    const matched = entries.some((entry) => {
      const cardId = entry?.cardId ?? entry?.id
      const card = (targetSeat.graveyardCards ?? []).find((c) => c.id === cardId)
        ?? (ctx.seats ?? []).flatMap((s) => [...(s.graveyardCards ?? []), ...(s.exileCards ?? [])]).find((c) => c.id === cardId)
        ?? entry?.card
      const text = String(card?.oracle_text ?? '')
      return re.test(text)
    })
    return matched ? { branch: [{ op: 'loseLife', players: { seat: targetSeat.id }, amount: 3 }] } : undefined
  },
  describe: () => 'check if the milled card contains the chosen word in its text box',
})

export const urzasHotTubSearch = defineOp({
  op: 'urzasHotTubSearch',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = resolvePlayer(ctx, 'you')
    if (!seat) return undefined
    if (!resume.state) {
      const discardedCards = (ctx.stackObject?.paidCosts ?? [])
        .filter((entry) => entry?.kind === 'discard')
        .flatMap((entry) => entry?.cards ?? [])
      const discardedWords = new Set(discardedCards.flatMap((c) => completeNameWords(c?.name)))
      const matches = discardedWords.size === 0
        ? []
        : (seat.mainDeck ?? []).filter((c) => completeNameWords(c?.name).some((w) => discardedWords.has(w)))
      if (matches.length === 0) {
        return { branch: [{ op: 'shuffle', players: 'you' }] }
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: "Urza's Hot Tub: Search your library for a card sharing a complete word in its name with the discarded card.",
          options: [
            ...matches.slice(0, 100).map((c) => ({ value: c.id, label: c.name })),
            { value: 'fail', label: 'Fail to find' },
          ],
        },
        state: { matchIds: matches.map((c) => c.id) },
      }
    }
    const pickedId = String(resume.answer?.value ?? 'fail')
    if (pickedId !== 'fail' && resume.state.matchIds.includes(pickedId)) {
      const idx = (seat.mainDeck ?? []).findIndex((c) => c?.id === pickedId)
      if (idx >= 0) {
        const [card] = seat.mainDeck.splice(idx, 1)
        seat.deckCount = seat.mainDeck.length
        seat.handCards ??= []
        seat.handCards.push(card)
        seat.handCount = seat.handCards.length
        ctx.events?.push({ type: 'card-revealed', seatId: seat.id, cardId: card.id, cardName: card.name, fromZone: 'library' })
        ctx.events?.push({ type: 'card-moved', seatId: seat.id, cardId: card.id, fromZone: 'library', toZone: 'hand' })
      }
    }
    return { branch: [{ op: 'shuffle', players: 'you' }] }
  },
  describe: () => 'search your library for a card sharing a complete word in its name with the discarded card, reveal it, put it into hand, then shuffle',
})

export const waterGunBalloonCast = defineOp({
  op: 'waterGunBalloonCast',
  fields: {},
  execute(ctx) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)
    if (!source?.card) return undefined
    const stackObj = (ctx.turnState?.stack ?? []).find((s) => s.id === ctx.stackObject?.eventStackObjectId)
    const casterSeatId = stackObj?.controllerSeatId ?? ctx.stackObject?.eventSeatId
    if (!Number.isSafeInteger(casterSeatId)) return undefined
    source.card.popCountersBySeat ??= {}
    const next = (source.card.popCountersBySeat[casterSeatId] ?? 0) + 1
    source.card.popCountersBySeat[casterSeatId] = next
    if (next < 5) return undefined
    source.card.popCountersBySeat = {}
    return {
      branch: [{
        op: 'createTokens',
        for: { seat: casterSeatId },
        amount: 1,
        token: {
          name: 'Giant Teddy Bear',
          typeLine: 'Token Creature — Giant Teddy Bear',
          power: 5,
          toughness: 5,
          colors: ['R', 'W'],
          keywords: [],
        },
      }],
    }
  },
  describe: () => "advance that player's pop! counter; at 5, create a 5/5 Giant Teddy Bear token and reset all pop! counters to 0",
})
