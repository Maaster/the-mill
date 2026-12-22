// Shared domain-named test tables and helpers for rules/behavior test suites.
import { expect } from 'vitest'
import '../../server/engine/index.mjs'
import {
  getBattlefieldContinuousEffects,
  getBattlefieldTriggeredAbilities,
  getCardAdventureSpellDefinition,
  getCardSpellDefinition,
} from '../../server/card-rules.mjs'
import { declareAttacker, passPriority } from '../../server/combat-rules.mjs'
import { isPrepared } from '../../server/faces/prepared.mjs'
import { clientCastOptions, clientCastTargets, findCastCard } from '../../server/rules-casting/client-cast.mjs'
import { findBattlefieldCard } from '../../server/rules-characteristics.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
  deriveCardCharacteristics,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../../server/rules-engine.mjs'
import { playBasicLand } from '../../server/rules-mana.mjs'
import { queueTriggeredAbilities } from '../../server/rules-stack.mjs'
import { exilePermanentForRules, performStateBasedActions } from '../../server/rules-state.mjs'
import { destroyCreatureForRules } from '../../server/rules-state/rules-destruction.mjs'
import { returnExiledCardToBattlefield } from '../../server/rules-state/rules-linked-exile.mjs'
import { resolveInspection, resolveLandcycling } from '../../server/table/library-actions.mjs'
import { divideAmountText } from '../../src/features/spell-cast-choices.ts'
import { addTargetGroup, type TargetGroupChoice, type TargetGroupValue } from '../../src/features/target-group-prompt'
import type { DivideAmount } from '../../src/models.ts'
import { table as c3Table } from './c3-table'

function targetCountPrompt(cardName: string, count: { min: number; max: number }, labels: string[]): string {
  const amount = count.min === count.max ? `exactly ${count.min}` : count.min === 0 ? `up to ${count.max}`
    : `${count.min} to ${count.max}`
  return `Choose ${amount} target${count.max === 1 ? '' : 's'} for ${cardName} (comma-separated numbers${
    count.min === 0 ? ', or 0 for none' : ''}):\n${labels.map((label, index) => `${index + 1}. ${label}`).join('\n')}`
}

function parseTargetCountSelection(
  selection: string | null, count: { min: number; max: number }, optionCount: number,
): number[] | null | 'invalid' {
  if (selection === null) return null
  const text = selection.trim()
  const indexes = text === '' || text === '0' ? [] : text.split(',').map((value) => Number(value.trim()) - 1)
  return indexes.length >= count.min && indexes.length <= count.max && new Set(indexes).size === indexes.length
    && indexes.every((index) => Number.isSafeInteger(index) && index >= 0 && index < optionCount) ? indexes : 'invalid'
}

function divisionPrompt(cardName: string, amount: DivideAmount, labels: string[]): string {
  const note = amount === 'X' ? '; X is their total' : typeof amount === 'object' && 'x' in amount ? `; X is their total minus ${amount.plus}` : ''
  return `Divide ${divideAmountText(amount)} among the targets of ${cardName}, at least 1 each${note} (comma-separated, in this order):\n${
    labels.map((label, index) => `${index + 1}. ${label}`).join('\n')}`
}

function parseDivision(selection: string | null, amount: DivideAmount, count: number): number[] | null | 'invalid' {
  if (selection === null) return null
  const shares = selection.split(',').map((value) => Number(value.trim()))
  const total = shares.reduce((sum, share) => sum + share, 0)
  const fits = amount === 'X' || (typeof amount === 'number' ? total === amount : 'x' in amount ? total >= amount.plus : amount.oneOf.includes(total))
  return shares.length === count && shares.every((share) => Number.isSafeInteger(share) && share >= 1) && fits ? shares : 'invalid'
}

// Synchronous test harness equivalent of chooseTargetGroupAsync.
export function chooseTargetGroup(
  choice: TargetGroupChoice,
  spellName: string,
  seatName: (seatId: number) => string,
  ask: (text: string, preset: string) => string | null,
): TargetGroupValue | 'cancelled' | 'invalid' {
  const { candidates, min, max, listKey } = choice
  const labels = candidates.map(({ value, name, seatId }) => value.seatId !== undefined ? seatName(seatId) : `${name} — ${seatName(seatId)}`)
  const title = `${spellName}${choice.modeLabel ? `: ${choice.modeLabel}` : ''}${choice.total > 1 ? ` (choice ${choice.index + 1} of ${choice.total})` : ''}`
  const selection = max === 0 ? [] : parseTargetCountSelection(ask(targetCountPrompt(title, { min, max }, labels), min === 0 ? '0' : ''),
    { min, max }, candidates.length)
  if (selection === null) return 'cancelled'
  if (selection === 'invalid') return 'invalid'
  if (listKey === undefined) return selection.length > 0 ? candidates[selection[0]].value : null
  const chosen = [...selection].sort((left, right) => Number(candidates[left].value.seatId !== undefined) - Number(candidates[right].value.seatId !== undefined))
  const listed = (key: 'cardId' | 'seatId' | 'stackObjectId') => chosen.flatMap((index) => candidates[index].value[key] ?? [])
  const seatIds = listed('seatId')
  const value = { [listKey]: listed(listKey === 'cardIds' ? 'cardId' : listKey === 'seatIds' ? 'seatId' : 'stackObjectId'),
    ...(listKey === 'cardIds' && seatIds.length > 0 ? { seatIds } : {}) }
  if (choice.divideAmount === undefined || chosen.length < 2) return value as TargetGroupValue
  const shares = parseDivision(ask(divisionPrompt(spellName, choice.divideAmount, chosen.map((index) => labels[index])), ''), choice.divideAmount, chosen.length)
  if (shares === null) return 'cancelled'
  return shares === 'invalid' ? 'invalid' : { ...value, divisions: shares } as TargetGroupValue
}

// Answer an engine Proliferate: choose the permanents, then say yes to each listed player and no to the others.
export function answerProliferate(
  seats: any[],
  state: any,
  chooserSeatId: number,
  cardIds: string[],
  seatIds: number[],
): boolean {
  if (!resolvePendingKeywordChoice(seats, state, chooserSeatId, { values: cardIds }).ok) return false
  while (state.pendingKeywordChoice?.decision?.type === 'yesNo') {
    const seatId = Number(/Seat (\d+)/.exec(state.pendingKeywordChoice.decision.prompt)?.[1])
    const value = seatIds.includes(seatId) ? 'yes' : 'no'
    if (!resolvePendingKeywordChoice(seats, state, chooserSeatId, { value }).ok) return false
  }
  return true
}

// ---------------------------------------------------------------------------
// Mana pool helpers
// ---------------------------------------------------------------------------

export const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
export const pool = (mana: Partial<typeof EMPTY>) => ({ ...EMPTY, ...mana })

// ---------------------------------------------------------------------------
// Battlefield / zone / seat / stack helpers
// ---------------------------------------------------------------------------

export const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
export const lifeOf = (game: any, seatId: number) => game.seats[seatId - 1].lifeTotal
export const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)
export const names = (game: any, seat = 0) => game.seats[seat].battlefieldCards.map((card: any) => card.name)
export const untapAll = (game: any) => game.seats.forEach((seat: any) => seat.battlefieldCards.forEach((card: any) => { card.rotation = 0 }))

export const kill = (game: any, id: string) => {
  const events: any[] = []
  destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
  game.trigger(events)
}

export const castAndResolve = (game: any, name: string, id: string, choices: any = undefined, seatId = 1) => {
  const cast = game.cast(seatId, name, id, {}, choices)
  expect(cast.ok, cast.error).toBe(true)
  game.resolve()
}

// Exile a permanent and return it under its owner's control (a flicker outside any card's ability); its triggers queued.
export function blinkPermanentForTest(game: any, cardId: string) {
  const events: any[] = []
  const exiled: any = exilePermanentForRules(game.seats, game.state, cardId)
  events.push(exiled.event)
  const owner = game.seats.find((seat: any) => (seat.exileCards ?? []).some((card: any) => card.id === cardId))
  const card = owner.exileCards.find((item: any) => item.id === cardId)
  returnExiledCardToBattlefield(game.seats, game.state, owner, card, owner, false, events, 0, false)
  game.trigger(events)
}

// Drives a browser-style cast request (`askTargetGroups`), answering each offered target group from `answers`
// (or its first options), rebuilding the request through `server/rules-casting/client-cast.mjs`.
export function browserCast(g: any, seatId: number, cardId: string, sourceZone: string, extra: any = {}, answers: string[] = []) {
  let targets: any = {}; let options: any = extra
  for (let guard = 0; guard < 8; guard += 1) {
    const payload = { cardId, ...targets, ...options, askTargetGroups: true }
    g.state.prioritySeatId = seatId
    const seat = g.seats.find((item: any) => item.id === seatId)
    const card = findCastCard(g.seats, g.state, seat, sourceZone, cardId)
    if (!card) return { ok: false, error: 'no such card' } as any
    const response: any = castSpell(g.seats, g.state, seatId, cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone } as any)
    if (!response.targetGroupChoice) return response
    const value: any = chooseTargetGroup(response.targetGroupChoice, 'the spell', (id) => `Player ${id}`, () =>
      answers.length > 0 ? answers.shift()! : Array.from({ length: Math.max(1, response.targetGroupChoice.min) }, (_, index) => index + 1).join(','))
    if (value === 'cancelled' || value === 'invalid') return { ok: false, error: value } as any
    ;[targets, options] = addTargetGroup(targets, options, response.targetGroupChoice, value)
  }
  throw new Error('The cast never finished.')
}

// An activation with its target groups (`engine/target-groups.mjs`).
export const activateGroups = (game: any, seatId: number, cardId: string, index: number, targetGroups: any[]) => activateLandAbility(game.seats, game.state, seatId, cardId,
  index, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
  undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, targetGroups) as any

// A third (or additional) player at the table (an opponent of seat 1 and seat 2).
export function addSeat(game: any, cards: Map<string, any>, id = 3) {
  const seat = { id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => ({ ...structuredClone(cards.get('Island')), id: `deck-${id}-${index}`, ownerSeatId: id, rotation: 0 })),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }
  game.seats.push(seat)
  return seat
}

// An activation with any number of target players (`selectedTargetSeatIdsInput`) and cost payments.
export const activatePlayers = (game: any, seatId: number, cardId: string, index: number, targetSeatIds: number[], costPayments?: any[]) => activateLandAbility(game.seats,
  game.state, seatId, cardId, index, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
  undefined, undefined, undefined, undefined, targetSeatIds, undefined, undefined, undefined, undefined, undefined, undefined, undefined, costPayments) as any

// Resolves the stack, answering pending library searches and pending choices with `answers` in order
// (an object answer, a value string, a comma list for several cards, '' for none, or the first option)
// and queueing any triggers produced by answered choices.
export function drainStack(game: any, answers: any[] = []) {
  const queue = [...answers]
  for (let guard = 0; guard < 80 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
    const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
    if (searching && !game.state.pendingKeywordChoice) {
      const wanted = queue.shift()
      const found = resolveLandcycling(searching, wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
      expect(found.ok, found.error).toBe(true)
      continue
    }
    const choice = game.state.pendingKeywordChoice
    if (choice) {
      const options = choice.decision?.options ?? choice.options ?? []
      const wanted = queue.shift()
      let answer: any
      if (wanted !== undefined && typeof wanted === 'object') {
        answer = wanted
      } else {
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const multiple = (choice.decision?.type === 'chooseObjects' && pick !== 'decline') || (typeof wanted === 'string' && wanted.includes(','))
        const values = pick === '' ? [] : String(pick).split(',')
        answer = multiple ? { values } : choice.decision?.type === 'choosePlayer' ? { seatId: Number(pick) } : { value: pick }
      }
      const answered = game.answer(choice.chooserSeatId, answer)
      if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
    } else game.resolve()
  }
}

// Resolves the stack, answering pending choices (raw answer objects), pending library searches (`picks`),
// and pending scry/surveil inspections (`placement`, default `'top'`).
export const drainWithInspection = (game: any, answers: any[] = [], picks: string[] = [], placement = 'top') => {
  for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)
    || Number.isSafeInteger(game.state.pendingInspectionSeatId)); guard += 1) {
    if (Number.isSafeInteger(game.state.pendingInspectionSeatId)) {
      const seat = game.seats.find((candidate: any) => candidate.pendingInspection)
      const count = seat.pendingInspectionCount ?? 1
      const done: any = resolveInspection(seat, Array(count).fill(placement), [...Array(count).keys()])
      expect(done.ok, done.error).toBe(true)
      delete game.state.pendingInspectionSeatId
      delete game.state.pendingInspectionStackObjectId
      if (game.state.stack.length) game.resolve()
      continue
    }
    const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
    if (searching) {
      const found: any = resolveLandcycling(searching, picks.shift(), undefined, false, game.state, game.seats)
      expect(found.ok, found.error).toBe(true)
      continue
    }
    const choice = game.state.pendingKeywordChoice
    if (choice) {
      if (choice.decision?.type === 'orderObjects' && !answers.length) {
        game.answer(choice.chooserSeatId, { values: (choice.decision.options ?? []).map((option: any) => option.id) })
        continue
      }
      const options = (choice.decision?.options ?? []).map((option: any) => option.value)
      const fallback = options.includes('yes') || options.length === 0 ? 'yes' : options[0]
      game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: fallback })
    } else game.resolve()
  }
}

// ---------------------------------------------------------------------------
// Specialized test table fixtures
// ---------------------------------------------------------------------------

// Two-seat table (seat 1 active, precombat main, 9 of each mana) with callback-scripted `resolveAll`,
// `playLand`, `activate`, `attack`, `sync`, `chars`, `find`, and `where`.
export function scriptedTable(cards: Map<string, any>, deckName = 'Island') {
  const copy = (name: string, id: string, ownerSeatId = 1, extra: any = {}) => {
    const source = cards.get(name)
    if (!source) throw new Error(`card not loaded: ${name}`)
    return { ...structuredClone(source), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra }
  }
  const seats: any[] = [1, 2].map((id) => ({
    id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 8 }, (_, i) => copy(deckName, `deck-${id}-${i}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
  }))
  const state: any = {
    ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
    attackers: [], blockers: [],
  }
  const sync = () => { state.continuousEffects = getBattlefieldContinuousEffects(seats) }
  const cast = (seatId: number, card: any, targets: any = {}, choices: any = {}) => {
    state.prioritySeatId = seatId
    return castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
  }
  const resolveAll = (answer?: (d: any) => any) => {
    for (let guard = 0; (state.stack.length > 0 || state.pendingKeywordChoice || Number.isSafeInteger(state.pendingInspectionSeatId)
      || seats.some((seat) => seat.pendingLandcycling)) && guard < 60; guard += 1) {
      const searching = seats.find((seat) => seat.pendingLandcycling)
      if (searching && !state.pendingKeywordChoice) {
        const picked = answer?.({ type: 'librarySearch', candidateCardIds: searching.pendingLandcycling.candidateCardIds })
        const found = resolveLandcycling(searching, picked?.cardId ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, state, seats) as any
        expect(found.ok, found.error).toBe(true)
        continue
      }
      if (Number.isSafeInteger(state.pendingInspectionSeatId)) {
        const seat = seats.find((candidate) => candidate.id === state.pendingInspectionSeatId)
        const count = seat.pendingInspectionCount ?? 1
        const kept = resolveInspection(seat, Array(count).fill('top'), [...Array(count).keys()].reverse()) as any
        expect(kept.ok, kept.error).toBe(true)
        state.pendingInspectionSeatId = null
        if (kept.ruleEvents?.length) queueTriggeredAbilities(seats, state, kept.ruleEvents, getBattlefieldTriggeredAbilities(seats, kept.ruleEvents, state))
        continue
      }
      if (state.pendingKeywordChoice) {
        const p = state.pendingKeywordChoice
        const d = p.decision ?? p
        let a = answer ? answer(d) : undefined
        if (a === undefined) {
          const options = d.options ?? []
          if (d.type === 'chooseObjects') a = { cardIds: options.length ? [String(options[0].cardId ?? options[0].id)] : [] }
          else if (d.type === 'yesNo') a = { value: 'no' }
          else if (d.type === 'orderObjects') a = { values: options.map((o: any) => String(o.cardId ?? o.id ?? o.value)) }
          else a = { value: options.some((o: any) => o.value === 'decline') ? 'decline' : options[0]?.value }
        }
        const r: any = resolvePendingKeywordChoice(seats, state, p.chooserSeatId, a, getBattlefieldTriggeredAbilities)
        if (!r.ok) throw new Error(`${r.error} (decision=${JSON.stringify({ type: d.type, prompt: d.prompt, options: d.options }).slice(0, 500)})`)
        continue
      }
      const r: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      if (!r.ok) throw new Error(r.error)
    }
  }
  const activate = (seatId: number, cardId: string, index = 0, targetCardId?: string, targetSeatId?: number, hybridManaPayments?: string[]) => {
    state.prioritySeatId = seatId
    return activateLandAbility(seats, state, seatId, cardId, index, targetCardId, undefined, targetSeatId,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, hybridManaPayments) as any
  }
  const attack = (...attackerIds: string[]) => {
    state.step = 'declareAttackers'
    state.prioritySeatId = 1
    for (const id of attackerIds) {
      const declared: any = declareAttacker(seats, state, 1, id, 2)
      expect(declared.ok, declared.error).toBe(true)
    }
    const p1: any = passPriority(seats, state, 1, getBattlefieldTriggeredAbilities)
    expect(p1.ok, p1.error).toBe(true)
    const p2: any = passPriority(seats, p1.turnState, 2, getBattlefieldTriggeredAbilities)
    expect(p2.ok, p2.error).toBe(true)
    Object.assign(state, p2.turnState)
  }
  const playLand = (cardId: string, position: any = {}) => {
    const played: any = playBasicLand(seats, state, 1, cardId, position)
    expect(played.ok, played.error).toBe(true)
    const card = seats[0].battlefieldCards.find((entry: any) => entry.id === cardId)
    const events = [{ type: 'permanent-entered', cardId, seatId: 1, ownerSeatId: card?.ownerSeatId ?? 1, name: card?.name,
      typeLine: card?.type_line, keywords: card?.keywords, enteredTapped: played.entersTapped === true }]
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    return played
  }
  const chars = (c: any) => deriveCardCharacteristics(c, state.continuousEffects, seats, state)
  const findCard = (id: string) => seats.flatMap((s) => [...s.battlefieldCards, ...s.graveyardCards, ...s.handCards, ...s.exileCards, ...s.mainDeck]).find((c) => c.id === id)
  const where = (id: string) => {
    for (const s of seats) {
      for (const zone of ['battlefieldCards', 'graveyardCards', 'handCards', 'exileCards', 'mainDeck']) {
        if (s[zone].some((c: any) => c.id === id)) return `${s.id}:${zone}`
      }
    }
    return 'none'
  }
  return { seats, state, copy, sync, cast, resolveAll, activate, attack, playLand, chars, find: findCard, where }
}

// Two-seat table built on c3-table with Craft activations, exact mana pool checks (`castFrom`, `craftPaid`),
// and inspection/landcycling/choice draining.
export function craftTable(cards: Map<string, any>) {
  const game: any = c3Table(cards)
  game.drain = (answers: string[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 60; guard += 1) {
      const inspecting = game.seats.find((seat: any) => seat.pendingInspection)
      if (inspecting) {
        const count = inspecting.pendingInspectionCount ?? 1
        const next = queue.shift() ?? 'top'
        const kept: any = resolveInspection(inspecting, Array(count).fill(next), [...Array(count).keys()])
        expect(kept.ok, kept.error).toBe(true)
        game.state.pendingInspectionSeatId = null
        continue
      }
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const found: any = resolveLandcycling(searching, queue.shift() ?? searching.pendingLandcycling.candidateCardIds?.[0], Math.random, false, game.state, game.seats)
        if (found?.events?.length) game.trigger(found.events)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((o: any) => String(o.value ?? o.id ?? o.cardId))
        const next = queue.shift()
        const answered = choice.decision?.type === 'chooseObjects'
          ? game.answer(choice.chooserSeatId, { values: next === undefined ? options.slice(0, 1) : next === '' ? [] : next.split(',') })
          : game.answer(choice.chooserSeatId, { value: next ?? options[0] ?? 'yes' })
        if (answered?.events?.length) game.trigger(answered.events)
        continue
      }
      if (!game.state.stack.length) break
      game.resolve()
    }
  }
  game.craft = (id: string, materials: string[], seatId = 1) => {
    game.state.prioritySeatId = seatId
    return activateKeywordAbility(game.seats, game.state, seatId, id, 'craft', undefined, [], [], undefined, materials) as any
  }
  game.act = (id: string, index = 0, targetCardId?: string, costPayments?: any[]) => {
    game.state.prioritySeatId = 1
    return activateLandAbility(game.seats, game.state, 1, id, index, targetCardId, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, costPayments) as any
  }
  game.exile = (seatId = 1) => game.seats[seatId - 1].exileCards.map((card: any) => card.id)
  game.castFrom = (name: string, id: string, mana: Partial<typeof EMPTY>, targets: any = {}) => {
    game.seats[0].manaCounters = pool(mana)
    const cast = game.cast(1, name, id, targets)
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    return cast
  }
  game.craftPaid = (id: string, materials: string[], mana: Partial<typeof EMPTY>) => {
    const short = { ...mana } as any
    const key = Object.keys(short).find((color) => short[color] > 0)!
    short[key] -= 1
    game.seats[0].manaCounters = pool(short)
    expect(game.craft(id, materials).ok).toBe(false)
    game.seats[0].manaCounters = pool(mana)
    const crafted = game.craft(id, materials)
    expect(crafted.ok, crafted.error).toBe(true)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    expect(game.onBattlefield(1, id)).toBeUndefined()
    expect(game.exile()).toContain(id)
    game.drain()
    const back = game.onBattlefield(1, id)
    expect(back?.isTransformed).toBe(true)
    return back
  }
  return game
}

// Pre-populated two-seat spell fixture table: each seat controls Grizzly Bears (MV 2), Hill Giant (4),
// Jace Beleren (4), Forest, and Sol Ring (1); seat 2 also controls Bonesplitter and Pacifism on its Hill Giant.
export function spellFixtureTable(cards: Map<string, any>, extra: (copy: any, seats: any[]) => void = () => {}) {
  const copy = (name: string, id: string, ownerSeatId: number, more: Record<string, unknown> = {}) => ({
    ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0,
    enteredTurnNumber: 0, ...more })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id), copy('Hill Giant', `giant-${id}`, id),
      copy('Jace Beleren', `jace-${id}`, id, { counters: { loyalty: 3 } }), copy('Forest', `forest-${id}`, id), copy('Sol Ring', `ring-${id}`, id)],
    graveyardCards: [copy('Island', `grave-${id}`, id)], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[1].battlefieldCards.push(copy('Bonesplitter', 'splitter-2', 2, { attachedToCardId: 'giant-2' }),
    copy('Pacifism', 'pacifism-2', 2, { attachedToCardId: 'giant-2' }))
  extra(copy, seats)
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targets: Record<string, unknown> = {}, options: Record<string, unknown> = {}) => {
    const card = copy(name, `${name}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, options) as any
  }
  const castAs = (seatId: number, name: string, targets: Record<string, unknown> = {}) => {
    const card = copy(name, `${name}-card-${seatId}`, seatId)
    seats[seatId - 1].handCards.push(card)
    const before = [state.prioritySeatId, state.activeSeatId]
    state.prioritySeatId = seatId
    state.activeSeatId = seatId
    const result = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
    ;[state.prioritySeatId, state.activeSeatId] = before
    return result
  }
  const resolve = (pick: string[] = []) => {
    const picks = [...pick]
    for (let guard = 0; guard < 30 && (state.stack.length || state.pendingKeywordChoice || seats.some((seat) => seat.pendingLandcycling) || Number.isSafeInteger(state.pendingInspectionSeatId)); guard += 1) {
      if (Number.isSafeInteger(state.pendingInspectionSeatId)) {
        const seat = seats.find((candidate) => candidate.id === state.pendingInspectionSeatId)
        const count = seat.pendingInspectionCount ?? 1
        const kept = resolveInspection(seat, Array(count).fill('top'), [...Array(count).keys()].reverse()) as any
        expect(kept.ok, kept.error).toBe(true)
        state.pendingInspectionSeatId = null
        continue
      }
      const searching = seats.find((seat) => seat.pendingLandcycling)
      if (searching && !state.pendingKeywordChoice) {
        const found = resolveLandcycling(searching, picks.shift() ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, state, seats) as any
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = state.pendingKeywordChoice
      if (choice) {
        const listed = (choice.decision?.options ?? choice.options ?? []).map((option: any) => String(option.cardId ?? option.id ?? option.value))
        const wantsCards = choice.decision?.type === 'chooseObjects' || /chooseObjects|object/i.test(String(choice.kind ?? choice.decision?.type ?? ''))
        const next = picks.shift()
        const answer = choice.decision?.type === 'orderObjects' ? { values: listed } : wantsCards ? { cardIds: (next ?? listed[0]).split(',') } : { value: next ?? (listed.includes('decline') ? 'decline' : listed[0]) }
        const answered = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId, answer) as any
        expect(answered.ok, `${answered.error} ${JSON.stringify(choice).slice(0, 400)}`).toBe(true)
        continue
      }
      const resolved = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const ids = (seat: number, zone = 'battlefieldCards') => seats[seat - 1][zone].map((card: any) => card.id).sort()
  return { seats, state, cast, castAs, resolve, ids, copy }
}

// Two-seat table built on c3-table for multi-face cards (split halves, fuse, aftermath, Adventure, Omen, Prepare).
export function twoFacedTable(cards: Map<string, any>) {
  const game: any = c3Table(cards)
  game.resolve = () => {
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    return resolved
  }
  const zoneOf = (seatId: number, id: string) => ['handCards', 'graveyardCards', 'exileCards', 'battlefieldCards']
    .map((zone) => game.seats[seatId - 1][zone].find((card: any) => card.id === id)).find(Boolean)
  game.castFront = (seatId: number, id: string, targets: any = {}, choices: any = {}) => {
    game.state.prioritySeatId = seatId
    const card = zoneOf(seatId, id)
    return castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
  }
  game.castFace = (seatId: number, id: string, targets: any = {}, choices: any = {}) => {
    game.state.prioritySeatId = seatId
    const card = zoneOf(seatId, id)
    return castSpell(game.seats, game.state, seatId, id, getCardAdventureSpellDefinition(card, 1), targets, getBattlefieldTriggeredAbilities,
      { adventureFaceIndex: 1, ...choices }) as any
  }
  game.castHalf = (seatId: number, id: string, half: number, targets: any = {}, choices: any = {}) => {
    game.state.prioritySeatId = seatId
    const card = zoneOf(seatId, id)
    return castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(card, half), targets, getBattlefieldTriggeredAbilities,
      { splitFaceIndex: half, ...choices }) as any
  }
  game.ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  game.drain = (answers: string[] = []) => drainStack(game, answers)
  game.zoneOf = zoneOf
  game.isPrepared = (id: string) => isPrepared(game.state, id)
  game.prepared = (seatId = 1) => { performStateBasedActions(game.seats, game.state); return game.seats[seatId - 1].exileCards.filter((card: any) => card.prepareCopy) }
  game.castCopy = (seatId: number, targets: any = {}, choices: any = {}) => {
    const [copy] = game.prepared(seatId)
    game.state.prioritySeatId = seatId
    return castSpell(game.seats, game.state, seatId, copy.id, getCardAdventureSpellDefinition(copy, 1), targets, getBattlefieldTriggeredAbilities,
      { sourceZone: 'landImpulse', adventureFaceIndex: 1, ...choices }) as any
  }
  game.stackLibrary = (seatId: number, entries: [string, string][]) => {
    game.seats[seatId - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 }))
  }
  return game
}
