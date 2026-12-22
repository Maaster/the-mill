// Pure-Node (Vitest-free) in-memory boardstate harness, catalog loader, and invariant checker
// for high-throughput parallel mass testing on Google Colab (`scripts/mass-test/`).

import assert from 'node:assert/strict'
import '../../server/engine/index.mjs'
import { buildUntapKeepTappedCardIds } from '../../server/ai/candidate-actions.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinition,
  getCardLandRulesDefinitions,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../../server/card-rules.mjs'
import {
  advanceCombatStep,
  declareAttacker,
  declareBlocker,
  passPriority,
  resolveCombatDamage,
} from '../../server/combat-rules.mjs'
import { findBattlefieldCard, withDerivationCache } from '../../server/rules-characteristics.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
  deriveCardCharacteristics,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../../server/rules-engine.mjs'
import { attachEquipmentToTarget } from '../../server/rules-permanents/attachments-and-mutations.mjs'
import { exilePermanentForRules, performStateBasedActions } from '../../server/rules-state.mjs'
import { destroyCreatureForRules } from '../../server/rules-state/rules-destruction.mjs'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureCardCatalogSync, openReadOnlySqlite } from '../../server/sqlite-compat.mjs'
import { resolveInspection, resolveLandcycling } from '../../server/table/library-actions.mjs'
import { fullNames, loadStoredDefinitions } from '../cards/cards.mjs'
import { loadCatalogCards } from '../load-catalog-cards.mjs'

const projectRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const sqliteCatalogPath = resolve(projectRoot, 'data', 'cards.sqlite')

let cachedMassCatalog = null

/**
 * Computes an AST complexity score for a stored card definition so the fuzzer
 * and cohort miners can prioritize rules-dense, multi-system cards.
 */
export function scoreDefinitionComplexity(definition) {
  if (!definition || typeof definition !== 'object') return 0
  const json = JSON.stringify(definition)
  let score = 0
  const countMatches = (re, weight) => {
    const m = json.match(re)
    if (m) score += m.length * weight
  }
  countMatches(/"kind":"static"/g, 4)
  countMatches(/"kind":"replacement"/g, 5)
  countMatches(/"kind":"triggered"/g, 3)
  countMatches(/"kind":"activated"/g, 2)
  countMatches(/"additionalTriggers"/g, 6)
  countMatches(/"layer":/g, 4)
  countMatches(/"do":"choose/g, 2)
  countMatches(/"do":"delayedTrigger"/g, 4)
  countMatches(/"op":"modify"/g, 2)
  countMatches(/"op":"createToken/g, 2)
  countMatches(/"op":"addCounters"/g, 2)
  countMatches(/"op":"dealDamage"/g, 1)
  return score
}

/**
 * Returns the set of card names that have at least one printing in `setCodes` (case-insensitive).
 */
export async function loadCardNamesForSets(setCodes = []) {
  const normalized = [...new Set(
    (setCodes ?? [])
      .map((s) => String(s ?? '').trim().toLowerCase())
      .filter(Boolean),
  )]
  if (normalized.length === 0) return null
  ensureCardCatalogSync(sqliteCatalogPath)
  if (!existsSync(sqliteCatalogPath)) return new Set()
  const db = await openReadOnlySqlite(sqliteCatalogPath)
  try {
    const placeholders = normalized.map(() => '?').join(', ')
    const rows = db
      .prepare(`SELECT DISTINCT name FROM cards WHERE LOWER(set_code) IN (${placeholders})`)
      .all(...normalized)
    return new Set(rows.map((r) => String(r.name)))
  } finally {
    db.close()
  }
}

/**
 * Loads the full normalized card catalog + stored definitions once per worker thread.
 */
export async function loadMassCatalog() {
  if (cachedMassCatalog) return cachedMassCatalog
  const fullSet = fullNames()
  const definitions = loadStoredDefinitions()
  const allCards = await loadCatalogCards({ distinctByName: true })
  const cardMap = new Map()
  const fullCards = []
  const complexCards = []

  for (const card of allCards) {
    cardMap.set(card.name, card)
    if (!fullSet.has(card.name)) continue
    const defs = definitions.get(card.name) ?? []
    const primaryDef = defs[0] ?? null
    const complexity = scoreDefinitionComplexity(primaryDef)
    const entry = { card, definition: primaryDef, complexity }
    fullCards.push(entry)
    if (complexity >= 6) {
      complexCards.push(entry)
    }
  }

  complexCards.sort((a, b) => b.complexity - a.complexity || a.card.name.localeCompare(b.card.name))

  let planarCards = []
  ensureCardCatalogSync(sqliteCatalogPath)
  if (existsSync(sqliteCatalogPath)) {
    const db = await openReadOnlySqlite(sqliteCatalogPath)
    try {
      const rows = db
        .prepare("SELECT id, name, type_line, oracle_text, scryfall_uri FROM cards WHERE type_line LIKE 'Plane %' OR type_line = 'Plane' OR type_line = 'Phenomenon' ORDER BY name")
        .all()
      const seenPlanar = new Set()
      for (const r of rows) {
        const key = String(r.name).toLowerCase()
        if (seenPlanar.has(key)) continue
        seenPlanar.add(key)
        planarCards.push({
          id: String(r.id),
          name: String(r.name),
          type_line: String(r.type_line ?? ''),
          oracle_text: String(r.oracle_text ?? ''),
          scryfall_uri: String(r.scryfall_uri ?? ''),
        })
      }
    } finally {
      db.close()
    }
  }

  cachedMassCatalog = { cardMap, fullSet, definitions, fullCards, complexCards, planarCards }
  return cachedMassCatalog
}

const DEFAULT_MANA = { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 }

function normalizeSpec(entry, fallbackId) {
  return typeof entry === 'string' ? { name: entry, id: fallbackId } : { id: fallbackId, ...entry }
}

const landRulesCache = new Map()

function hydrateLandIfNeeded(card) {
  if (/\bLand\b/i.test(card.type_line ?? '')) {
    let cached = landRulesCache.get(card.name)
    if (!cached) {
      cached = card.card_faces?.length
        ? { multi: true, defs: getCardLandRulesDefinitions(card) }
        : { multi: false, def: getCardLandRulesDefinition(card) }
      landRulesCache.set(card.name, cached)
    }
    if (cached.multi) {
      card.landRulesDefinitions = structuredClone(cached.defs)
    } else {
      card.landRulesDefinition = structuredClone(cached.def)
    }
  }
  return card
}

/**
 * Pure-Node declarative multi-seat boardstate constructor matching `tests/support/boardstate-builder.ts`.
 */
export function createMassBoardstate(cardMap, spec) {
  let autoId = 0
  const nextId = (prefix) => `${prefix}-${++autoId}`

  const makeCopy = (name, id, ownerSeatId) => {
    const profile = cardMap.get(name)
    assert.ok(profile, `Card "${name}" not found in local card catalog.`)
    return hydrateLandIfNeeded({
      ...structuredClone(profile),
      id,
      ownerSeatId,
      rotation: 0,
      damageMarked: 0,
      x: 0,
      y: 0,
      enteredTurnNumber: 0,
    })
  }

  const seats = []
  for (const seatSpec of spec.seats) {
    const seatId = seatSpec.id
    const seat = {
      id: seatId,
      resumeToken: `seat-${seatId}`,
      lifeTotal: seatSpec.life ?? 20,
      occupied: true,
      handCards: [],
      battlefieldCards: [],
      graveyardCards: [],
      exileCards: [],
      mainDeck: [],
      manaCounters: seatSpec.mana
        ? { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...seatSpec.mana }
        : { ...DEFAULT_MANA },
    }

    const populateZone = (entries, zoneName, prefix) => {
      for (const entry of entries ?? []) {
        const s = normalizeSpec(entry, nextId(`${prefix}-s${seatId}`))
        const card = makeCopy(s.name, s.id, seatId)
        if (s.tapped) card.rotation = 90
        if (typeof s.plusOneCounters === 'number') card.plusOneCounters = s.plusOneCounters
        if (typeof s.minusOneCounters === 'number') card.minusOneCounters = s.minusOneCounters
        if (s.counters) card.counters = { ...(card.counters ?? {}), ...s.counters }
        if (typeof s.loyalty === 'number') {
          card.loyalty = String(s.loyalty)
          card.numberCounter = s.loyalty
          card.showNumberCounter = true
        } else if (/\bPlaneswalker\b/i.test(card.type_line ?? '') && zoneName === 'battlefieldCards') {
          const parsedLoyalty = Number.parseInt(card.loyalty ?? card.card_faces?.[0]?.loyalty ?? '', 10)
          if (Number.isSafeInteger(parsedLoyalty)) {
            card.numberCounter = parsedLoyalty
            card.showNumberCounter = true
          }
        }
        if (typeof s.defenseCounters === 'number') {
          card.defenseCounters = s.defenseCounters
          card.showDefenseCounters = true
        } else if (/\bBattle\b/i.test(card.type_line ?? '') && zoneName === 'battlefieldCards') {
          const parsedDefense = Number.parseInt(card.defense ?? card.card_faces?.[0]?.defense ?? '', 10)
          if (Number.isSafeInteger(parsedDefense)) {
            card.defenseCounters = parsedDefense
            card.showDefenseCounters = true
          }
        }
        if (typeof s.battleProtectorSeatId === 'number') {
          card.battleProtectorSeatId = s.battleProtectorSeatId
        }
        if (s.attachedTo) card.attachedToCardId = s.attachedTo
        if (s.namedCard) card.namedCard = s.namedCard
        if (typeof s.enteredTurnNumber === 'number') card.enteredTurnNumber = s.enteredTurnNumber
        if (typeof s.enteredTimestamp === 'number') card.enteredTimestamp = s.enteredTimestamp
        if (s.extra) Object.assign(card, s.extra)
        seat[zoneName].push(card)
      }
    }

    populateZone(seatSpec.battlefield, 'battlefieldCards', 'bf')
    populateZone(seatSpec.hand, 'handCards', 'hand')
    populateZone(seatSpec.graveyard, 'graveyardCards', 'gy')
    populateZone(seatSpec.exile, 'exileCards', 'ex')

    if (seatSpec.library) {
      populateZone(seatSpec.library, 'mainDeck', 'lib')
    } else {
      const filler = cardMap.has('Island') ? 'Island' : cardMap.keys().next().value
      for (let i = 1; i <= 8; i += 1) {
        seat.mainDeck.push(makeCopy(filler, `deck-${seatId}-${i}`, seatId))
      }
    }

    if (seatSpec.commander) {
      const s = normalizeSpec(seatSpec.commander, nextId(`cmd-s${seatId}`))
      seat.commanderCard = { ...makeCopy(s.name, s.id, seatId), isCommander: true, ...(s.extra ?? {}) }
    }

    seats.push(seat)
  }

  const state = {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    turnNumber: 2,
    step: 'precombatMain',
    activeSeatId: 1,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    ...(spec.turnState ?? {}),
  }

  const find = (id) => seats.flatMap((s) => s.battlefieldCards).find((c) => c.id === id)
  const seat = (seatId) => seats.find((s) => s.id === seatId)
  const lifeOf = (seatId) => seat(seatId)?.lifeTotal

  // Apply equipment/aura attachment profiles for pre-attached battlefield permanents.
  for (const s of seats) {
    for (const card of s.battlefieldCards) {
      if (typeof card.attachedToCardId === 'string') {
        const target = find(card.attachedToCardId)
        if (target) attachEquipmentToTarget(seats, card, target, [], state)
      }
    }
  }

  const refresh = () => refreshBattlefieldRuleEffects(seats, state)
  refresh()

  const trigger = (events) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)

  const resolve = () => {
    refresh()
    const resolved = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    assert.equal(resolved.ok, true, resolved.error ?? 'resolveTopOfStack failed')
    return resolved
  }

  const answer = (seatId, choicePayload) => {
    const answered = resolvePendingKeywordChoice(seats, state, seatId, choicePayload, getBattlefieldTriggeredAbilities)
    assert.equal(answered.ok, true, answered.error ?? 'resolvePendingKeywordChoice failed')
    return answered
  }

  const drain = (answers = [], maxSteps = 100) => {
    const queue = [...answers]
    const settleLibrary = () => {
      for (const s of seats) {
        let lcGuard = 0
        while (s.pendingLandcycling && lcGuard < 12) {
          lcGuard += 1
          const next = queue[0]
          if (Array.isArray(next)) {
            if (next.length <= 1) queue.shift()
            else queue[0] = next.slice(1)
          } else {
            queue.shift()
          }
          const found = Array.isArray(next) ? next[0] : (next ?? s.pendingLandcycling.candidateCardIds?.[0] ?? null)
          const done = resolveLandcycling(s, found ?? null, Math.random, false, state, seats)
          assert.equal(done.ok, true, done.error ?? 'resolveLandcycling failed')
        }
        if (s.pendingInspection) {
          const count = s.pendingInspectionCount ?? 1
          const done = resolveInspection(
            s,
            Array.from({ length: count }, () => 'top'),
            Array.from({ length: count }, (_, idx) => idx),
          )
          assert.equal(done.ok, true, done.error ?? 'resolveInspection failed')
          delete state.pendingInspectionSeatId
        }
      }
    }

    let guard = 0
    while (
      guard < maxSteps
      && (state.stack.length > 0
        || state.pendingKeywordChoice
        || seats.some((s) => s.pendingLandcycling || s.pendingInspection))
    ) {
      guard += 1
      settleLibrary()
      const choice = state.pendingKeywordChoice
      if (!choice && state.stack.length === 0) continue
      if (!choice) {
        resolve()
        continue
      }
      const decision = choice.decision ?? {}
      const options = decision.options ?? choice.options ?? []
      const next = queue.shift()
      if (decision.type === 'castOffer' && next === undefined) {
        answer(choice.chooserSeatId, { value: 'decline' })
        continue
      }
      const first = options[0]?.value ?? options[0]?.id
      if (Array.isArray(next)) {
        answer(choice.chooserSeatId, { values: next, cardIds: next })
      } else if (next === undefined && decision.type === 'orderObjects') {
        const listed = options.map((o) => o.value ?? o.id)
        answer(choice.chooserSeatId, { values: listed, cardIds: listed })
      } else if (next === undefined && decision.type === 'chooseObjects') {
        const min = Math.max(0, Number(decision.min ?? 0))
        const picked = options.slice(0, Math.max(min, min === 0 && options.length > 0 ? 1 : 0)).map((o) => o.value ?? o.id)
        answer(choice.chooserSeatId, { values: picked, cardIds: picked })
      } else if (decision.type === 'choosePlayer') {
        const seatPick = Number(next ?? first ?? choice.chooserSeatId)
        answer(choice.chooserSeatId, { seatId: seatPick, value: String(seatPick) })
      } else if (decision.type === 'chooseNumber') {
        const num = Number(next ?? decision.min ?? 0)
        answer(choice.chooserSeatId, { value: num, number: num })
      } else {
        answer(choice.chooserSeatId, { value: next ?? first ?? 'yes' })
      }
    }
    assert.ok(guard < maxSteps, `Stack/choice drain exceeded ${maxSteps} steps (possible infinite loop).`)
  }

  const refillMana = () => {
    for (const s of seats) {
      for (const color of Object.keys(DEFAULT_MANA)) s.manaCounters[color] = 20
    }
  }

  const put = (seatId, name, id = nextId(`put-s${seatId}`), zone = 'battlefieldCards') => {
    const card = makeCopy(name, id, seatId)
    seat(seatId)[zone].push(card)
    if (zone === 'battlefieldCards') refresh()
    return card
  }

  const enter = (seatId, name, id = nextId(`enter-s${seatId}`), extraEvent = {}) => {
    const card = makeCopy(name, id, seatId)
    card.enteredTurnNumber = state.turnNumber
    seat(seatId).battlefieldCards.push(card)
    refresh()
    trigger([{
      type: 'permanent-entered',
      cardId: id,
      seatId,
      ownerSeatId: seatId,
      cardName: name,
      name,
      typeLine: card.type_line,
      sourceZone: 'hand',
      ...extraEvent,
    }])
    return card
  }

  const castNew = (seatId, name, targets = {}, choices = undefined) => {
    const id = nextId(`spell-s${seatId}`)
    const card = put(seatId, name, id, 'handCards')
    refresh()
    state.prioritySeatId = seatId
    return castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices)
  }

  const castFromHand = (seatId, cardId, targets = {}, choices = undefined) => {
    refresh()
    state.prioritySeatId = seatId
    const s = seat(seatId)
    const card = s.handCards.find((c) => c.id === cardId)
    assert.ok(card, `Card "${cardId}" not in seat ${seatId} hand.`)
    return castSpell(seats, state, seatId, cardId, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices)
  }

  const activate = (cardId, options = {}) => {
    return activateLandAbility(
      seats,
      state,
      options.seatId ?? 1,
      cardId,
      options.index ?? 0,
      options.targetCardId,
      options.xValue,
      options.targetSeatId,
      options.discardCardId,
      options.graveyardCardId,
      undefined,
      undefined,
      undefined,
      options.additionalPermanentCostCardIds,
      undefined,
      options.targetStackObjectId,
      options.color,
      options.colors,
      options.hybrid,
      options.targetCardIds,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      options.costPayments,
    )
  }

  const kill = (cardId) => {
    const target = findBattlefieldCard(seats, cardId)
    assert.ok(target, `Cannot destroy "${cardId}": not on battlefield.`)
    const events = []
    destroyCreatureForRules(seats, state, target, {}, events)
    if (events.length) trigger(events)
    refresh()
    return events
  }

  const exilePermanent = (cardId) => {
    const res = exilePermanentForRules(seats, state, cardId)
    if (res?.event) trigger([res.event])
    refresh()
    return res
  }

  // Cleanly move a permanent to graveyard and refresh continuous effects (for A -> B -> C removal tests).
  const removeFromBattlefield = (cardId) => {
    for (const s of seats) {
      const idx = s.battlefieldCards.findIndex((c) => c.id === cardId)
      if (idx >= 0) {
        const [removed] = s.battlefieldCards.splice(idx, 1)
        s.graveyardCards.push(removed)
        state.continuousEffects = (state.continuousEffects ?? []).filter(
          (ef) => ef.sourceCardId !== cardId || ef.duration === 'untilEndOfTurn',
        )
        refresh()
        return removed
      }
    }
    return null
  }

  const sba = () => {
    const res = performStateBasedActions(seats, state)
    const events = res?.events ?? []
    if (events.length) trigger(events)
    refresh()
    return events
  }

  const view = (cardOrId) => {
    refresh()
    const card = typeof cardOrId === 'string' ? find(cardOrId) : cardOrId
    assert.ok(card, `Card "${String(cardOrId)}" not found on battlefield.`)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  }

  const replaceState = (next) => {
    if (next && next !== state) {
      for (const k of Object.keys(state)) delete state[k]
      Object.assign(state, next)
    }
  }

  const pass = (seatId) => {
    const res = passPriority(seats, state, seatId, getBattlefieldTriggeredAbilities)
    assert.equal(res.ok, true, res.error ?? 'passPriority failed')
    replaceState(res.turnState)
    return res
  }

  const computeUntapKeepTappedIds = (targetSeatId) => {
    const targetSeat = seats.find((s) => s.id === targetSeatId)
    if (!targetSeat || (state.untapRestrictions?.length ?? 0) === 0) return []
    const projectedSeat = {
      ...targetSeat,
      battlefieldCards: (targetSeat.battlefieldCards ?? []).map((c) => {
        const d = deriveCardCharacteristics(c, state.continuousEffects ?? [], seats, state)
        return {
          ...c,
          type_line: d.typeLine,
          ...(typeof d.power === 'number' && Number.isFinite(d.power) ? { derivedPower: d.power } : {}),
        }
      }),
    }
    return buildUntapKeepTappedCardIds(projectedSeat, state)
  }

  const advance = (fromStep, activeSeatId = 1) => {
    state.step = fromStep
    state.activeSeatId = activeSeatId
    state.prioritySeatId = activeSeatId
    refresh()
    const keepTappedCardIds = fromStep === 'untap' ? computeUntapKeepTappedIds(activeSeatId) : []
    const next = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities, keepTappedCardIds)
    assert.equal(next.ok, true, next.error ?? 'advanceCombatStep failed')
    replaceState(next.turnState)
    return next
  }

  const attack = (attackerIds, activeSeatId = 1, defenderSeatId = 2, defenderCardId = undefined) => {
    advance('beginningOfCombat', activeSeatId)
    assert.equal(state.step, 'declareAttackers')
    state.attackers = []
    state.blockers = []
    for (const id of attackerIds) {
      const res = declareAttacker(seats, state, activeSeatId, id, defenderSeatId, undefined, undefined, defenderCardId)
      assert.equal(res.ok, true, res.error ?? `declareAttacker failed for ${id}`)
      replaceState(res.turnState)
    }
    pass(activeSeatId)
    pass(defenderSeatId)
  }

  const runTo = (targetStep) => {
    for (let guard = 0; guard < 60 && state.step !== targetStep; guard += 1) {
      if (state.pendingKeywordChoice || state.stack.length > 0) return
      if (['combatDamage', 'firstStrikeDamage'].includes(state.step) && !state.damageResolved) {
        const dmg = resolveCombatDamage(seats, state, getBattlefieldTriggeredAbilities)
        assert.equal(dmg.ok, true, dmg.error ?? 'resolveCombatDamage failed')
        Object.assign(state, { damageResolved: true, prioritySeatId: state.activeSeatId, passedPrioritySeatIds: [] })
      } else if (state.step === 'untap') {
        advance('untap', state.activeSeatId)
      } else {
        pass(state.prioritySeatId)
      }
    }
  }

  const block = (blockerId, attackerId, defenderSeatId = 2) => {
    const res = declareBlocker(seats, state, defenderSeatId, blockerId, attackerId)
    assert.equal(res.ok, true, res.error ?? `declareBlocker failed for ${blockerId}`)
    return res
  }

  const settleBlocks = (answers = []) => {
    for (let guard = 0; guard < 30 && state.step === 'declareBlockers'; guard += 1) {
      if (state.stack.length > 0 || state.pendingKeywordChoice) drain(answers)
      else pass(state.prioritySeatId)
    }
    drain(answers)
  }

  const dealCombatDamage = (stepName = 'combatDamage') => {
    runTo(stepName)
    assert.equal(state.step, stepName)
    const dmg = resolveCombatDamage(seats, state, getBattlefieldTriggeredAbilities)
    assert.equal(dmg.ok, true, dmg.error ?? 'resolveCombatDamage failed')
    Object.assign(state, { damageResolved: true, prioritySeatId: state.activeSeatId, passedPrioritySeatIds: [] })
  }

  return {
    seats,
    state,
    seat,
    find,
    lifeOf,
    view,
    refresh,
    refillMana,
    put,
    enter,
    castNew,
    castFromHand,
    activate,
    activateKeyword: (seatId, cardId, keyword, extra) =>
      activateKeywordAbility(
        seats,
        state,
        seatId,
        cardId,
        keyword,
        typeof extra === 'string' ? extra : extra?.targetCardId,
        getBattlefieldTriggeredAbilities,
        extra?.crewCardIds,
      ),
    trigger,
    resolve,
    answer,
    drain,
    kill,
    exilePermanent,
    removeFromBattlefield,
    sba,
    pass,
    advance,
    attack,
    runTo,
    block,
    settleBlocks,
    dealCombatDamage,
  }
}

/**
 * Universal rules-engine invariant checks run after complex interactions & fuzzer steps.
 */
export function assertBoardInvariants(game, label = 'invariant-check') {
  const seenCardIds = new Map()
  const bfIds = new Set()

  for (const s of game.seats) {
    assert.ok(Number.isFinite(s.lifeTotal), `[${label}] Seat ${s.id} lifeTotal is non-finite: ${s.lifeTotal}`)
    for (const [color, amount] of Object.entries(s.manaCounters ?? {})) {
      assert.ok(Number.isFinite(amount) && amount >= 0, `[${label}] Seat ${s.id} mana ${color} invalid: ${amount}`)
    }
    for (const c of s.battlefieldCards ?? []) bfIds.add(c.id)
  }

  const zones = ['battlefieldCards', 'handCards', 'graveyardCards', 'exileCards', 'mainDeck']
  withDerivationCache(game.seats, game.state, () => {
    for (const s of game.seats) {
      for (const zone of zones) {
        for (const c of s[zone] ?? []) {
          assert.ok(typeof c.id === 'string' && c.id.length > 0, `[${label}] Card missing id in seat ${s.id}.${zone}`)
          const prev = seenCardIds.get(c.id)
          assert.ok(!prev, `[${label}] Duplicate card id "${c.id}" (${c.name}) in ${prev} and seat ${s.id}.${zone}`)
          seenCardIds.set(c.id, `seat ${s.id}.${zone}`)
        }
      }

      for (const c of s.battlefieldCards ?? []) {
        if (c.plusOneCounters !== undefined) {
          assert.ok(Number.isFinite(c.plusOneCounters) && c.plusOneCounters >= 0, `[${label}] Invalid +1/+1 counters on ${c.name}`)
        }
        if (c.minusOneCounters !== undefined) {
          assert.ok(Number.isFinite(c.minusOneCounters) && c.minusOneCounters >= 0, `[${label}] Invalid -1/-1 counters on ${c.name}`)
        }
        if (c.damageMarked !== undefined) {
          assert.ok(Number.isFinite(c.damageMarked) && c.damageMarked >= 0, `[${label}] Invalid damageMarked on ${c.name}`)
        }
        const derived = deriveCardCharacteristics(c, game.state.continuousEffects, game.seats, game.state)
        if (/\bCreature\b/i.test(derived.typeLine ?? '')) {
          assert.ok(Number.isFinite(derived.power), `[${label}] Non-finite derived power on creature ${c.name}: ${derived.power}`)
          assert.ok(Number.isFinite(derived.toughness), `[${label}] Non-finite derived toughness on creature ${c.name}: ${derived.toughness}`)
        }
      }
    }
  })

  if (game.state.pendingKeywordChoice) {
    const chooser = game.state.pendingKeywordChoice.chooserSeatId
    assert.ok(
      game.seats.some((s) => s.id === chooser),
      `[${label}] pendingKeywordChoice has invalid chooserSeatId: ${chooser}`,
    )
  }
}
