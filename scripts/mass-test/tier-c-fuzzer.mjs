// Tier C: In-Process "Turn-5 Chaos Commander" Complex Boardstate Fuzzer.
// Seeds deterministic 2-player and 4-player mid-game boardstates loaded with the highest-AST-complexity
// cards in the 31,980-card catalog, drives casts, activations, combat, stack resolution, choices, and SBAs
// directly in memory (zero HTTP/Socket.IO overhead), and checks engine invariants after every step.

import assert from 'node:assert/strict'
import { createRng } from '../../server/ai/rng.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardAdventureSpellDefinition,
  getCardSpell,
  getCardSpellDefinition,
} from '../../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../../server/combat-rules.mjs'
import { castSpell, playBasicLand, resolveMadness, resolvePendingKeywordChoice, resolveWardPayment } from '../../server/rules-engine.mjs'
import { hasPlayableLandBack } from '../../server/faces/face-facts.mjs'
import { resolveCascade, resolveDiscover } from '../../server/rules-library/cascade-discover.mjs'
import { resolveInspection, resolveLandcycling } from '../../server/table/library-actions.mjs'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'

function isSafeMidgameBattlefieldSeed(card) {
  const tl = String(card.type_line ?? '').split('//')[0]
  if (!/\b(Creature|Enchantment|Artifact|Planeswalker)\b/i.test(tl)) return false
  if (/\b(Aura|Room|Battle|Saga|Class|Case|Contraption|Attraction|Plane|Phenomenon|Scheme|Conspiracy|Vanguard)\b/i.test(tl)) return false
  if (/\bCreature\b/i.test(tl)) {
    const t = Number(card.toughness)
    if (!Number.isFinite(t) || t <= 0) return false
  }
  if (/\bPlaneswalker\b/i.test(tl)) {
    const l = Number(card.loyalty ?? card.card_faces?.[0]?.loyalty)
    if (!Number.isFinite(l) || l <= 0) return false
  }
  const oracle = String(card.oracle_text ?? '')
  // Avoid cards requiring pre-existing "as ~ enters, choose..." state when dropped raw onto battlefield without entering
  if (/\bas (?:this|[\w', -]+) enters\b/i.test(oracle)) return false
  // Avoid cards that immediately win/lose or start subgames unconditionally
  if (/\bsubgame\b/i.test(oracle)) return false
  return true
}

function isSafeFuzzHandCard(card) {
  const tl = String(card.type_line ?? '').split('//')[0]
  if (!/\b(Creature|Instant|Sorcery|Enchantment|Artifact|Planeswalker|Battle)\b/i.test(tl)) return false
  if (/\b(Contraption|Attraction|Plane|Phenomenon|Scheme|Conspiracy|Vanguard)\b/i.test(tl)) return false
  if (/\bsubgame\b/i.test(card.oracle_text ?? '')) return false
  return true
}

function isSafeMidgameLandSeed(card) {
  const tl = String(card.type_line ?? '').split('//')[0]
  if (!/\bLand\b/i.test(tl) || /\bBasic\b/i.test(tl)) return false
  if (/\b(Contraption|Attraction|Plane|Phenomenon|Scheme|Conspiracy|Vanguard)\b/i.test(tl)) return false
  const oracle = String(card.oracle_text ?? '')
  // Avoid raw-dropped lands requiring "as ~ enters, choose..." state; those are played live from hand via playBasicLand!
  if (/\bas (?:this|[\w', -]+) enters\b/i.test(oracle)) return false
  if (/\bsubgame\b/i.test(oracle)) return false
  return true
}

function isSafeHandLandCard(card) {
  const tl = String(card.type_line ?? '').split('//')[0]
  if (!/\bLand\b/i.test(tl) && !hasPlayableLandBack(card)) return false
  if (/\bsubgame\b/i.test(card.oracle_text ?? '')) return false
  return true
}

const poolBuckets = new Map()
function getComplexFuzzPools(catalog, priorTierCVisited = null, setFilterNames = null) {
  const visitedSet = priorTierCVisited instanceof Set
    ? priorTierCVisited
    : Array.isArray(priorTierCVisited)
      ? new Set(priorTierCVisited)
      : new Set()
  const focusSet = setFilterNames instanceof Set && setFilterNames.size > 0 ? setFilterNames : null
  const firstVisited = visitedSet.size > 0 ? visitedSet.values().next().value : ''
  const poolKey = `${catalog.fullCards.length}:${visitedSet.size}:${firstVisited}:${focusSet ? focusSet.size : 0}`
  if (poolBuckets.has(poolKey)) return poolBuckets.get(poolKey)

  // High-complexity pool: all cards with AST complexity >= 6 (~11,000 multi-system cards)
  const highPool = catalog.complexCards.map((e) => e.card)
  const highPermanents = highPool.filter(isSafeMidgameBattlefieldSeed)
  const highHands = highPool.filter(isSafeFuzzHandCard)

  // Coverage-guided full-catalog pool: target-set cards first (if --set active), then unvisited cards, then by complexity
  const orderedFull = [...catalog.fullCards]
    .sort((a, b) => {
      if (focusSet) {
        const aInSet = focusSet.has(a.card.name) ? 0 : 1
        const bInSet = focusSet.has(b.card.name) ? 0 : 1
        if (aInSet !== bInSet) return aInSet - bInSet
      }
      const aUnvis = visitedSet.has(a.card.name) ? 1 : 0
      const bUnvis = visitedSet.has(b.card.name) ? 1 : 0
      if (aUnvis !== bUnvis) return aUnvis - bUnvis
      return b.complexity - a.complexity || a.card.name.localeCompare(b.card.name)
    })
    .map((e) => e.card)

  const allPermanents = orderedFull.filter(isSafeMidgameBattlefieldSeed)
  const allHands = orderedFull.filter(isSafeFuzzHandCard)
  const allBfLands = orderedFull.filter(isSafeMidgameLandSeed)
  const allHandLands = orderedFull.filter(isSafeHandLandCard)

  const built = {
    highPermanents: highPermanents.length > 0 ? highPermanents : allPermanents,
    highHands: highHands.length > 0 ? highHands : allHands,
    allPermanents,
    allHands,
    allBfLands,
    allHandLands,
  }
  if (poolBuckets.size >= 8) poolBuckets.clear()
  poolBuckets.set(poolKey, built)
  return built
}

function buildFuzzerCastChoices(card, targets = {}, rng = null) {
  const normalized = getCardSpell(card)
  const spellDef = getCardSpellDefinition(card)
  const choices = {}
  if (spellDef?.cost?.x === true) {
    choices.xValue = rng ? 1 + Math.floor(rng.next() * 4) : 2
  }
  const hybrid = normalized?.cost?.hybridMana
  if (Array.isArray(hybrid) && hybrid.length > 0) {
    choices.hybridManaPayments = hybrid.map((sym) => sym?.options?.[0] ?? 'white')
  }
  const modes = normalized?.modes
  if (Array.isArray(modes) && modes.length > 0) {
    const min = Math.max(1, Number(normalized?.modeCount?.min ?? 1))
    const count = Math.min(modes.length, Number.isSafeInteger(normalized?.traits?.pawprintBudget) ? 1 : min)
    choices.modeIndexes = Array.from({ length: count }, (_, idx) => idx)
    if (Object.keys(targets).length > 0) {
      const mt = {}
      for (const idx of choices.modeIndexes) mt[idx] = { ...targets }
      choices.modeTargets = mt
    }
  }
  return Object.keys(choices).length > 0 ? choices : undefined
}

function buildChooseObjectsSelection(decision, options, rng) {
  const min = Math.max(0, Number(decision.min ?? 0))
  const max = Math.min(options.length, Number.isFinite(Number(decision.max)) ? Number(decision.max) : options.length)
  if (min === 0 && (decision.exactOrZero !== undefined || decision.maxTotalPower !== undefined
    || decision.maxTotalManaValue !== undefined || decision.distinctSeats || decision.sameSeat
    || decision.differentNames || decision.differentManaValues)) {
    return []
  }
  const targetCount = decision.exactOrZero !== undefined
    ? (options.length >= decision.exactOrZero ? decision.exactOrZero : 0)
    : (max >= min ? min + Math.floor(rng.next() * Math.min(2, max - min + 1)) : 0)
  if (targetCount <= 0) return []

  const picked = []
  const usedSeats = new Set()
  const usedNames = new Set()
  const usedMvs = new Set()
  let lockedSeat = null
  let powerSum = 0
  let mvSum = 0

  for (const opt of options) {
    if (picked.length >= targetCount) break
    const id = opt.value ?? opt.id
    if (typeof id !== 'string') continue
    if (decision.distinctSeats && usedSeats.has(opt.seatId)) continue
    if (decision.sameSeat && lockedSeat !== null && opt.seatId !== lockedSeat) continue
    const nm = String(opt.cardName ?? opt.name ?? '').toLocaleLowerCase('en')
    if (decision.differentNames && usedNames.has(nm)) continue
    const mv = Number.isSafeInteger(opt.manaValue) ? opt.manaValue : 0
    if (decision.differentManaValues && usedMvs.has(mv)) continue
    const pwr = Math.max(0, opt.power ?? 0)
    if (decision.maxTotalPower !== undefined && powerSum + pwr > decision.maxTotalPower) continue
    if (decision.maxTotalManaValue !== undefined && mvSum + mv > decision.maxTotalManaValue) continue

    picked.push(id)
    usedSeats.add(opt.seatId)
    usedNames.add(nm)
    usedMvs.add(mv)
    if (lockedSeat === null) lockedSeat = opt.seatId
    powerSum += pwr
    mvSum += mv
  }

  if (decision.exactOrZero !== undefined && picked.length !== decision.exactOrZero) return []
  return picked
}

function pickValidNameForDecision(decision) {
  if (decision.nameKind === 'creatureType') {
    const excluded = new Set((decision.excludeCreatureTypes ?? []).map((t) => String(t).toLocaleLowerCase('en')))
    for (const candidate of ['Human', 'Goblin', 'Elf', 'Wizard', 'Zombie', 'Dragon', 'Soldier']) {
      if (!excluded.has(candidate.toLocaleLowerCase('en'))) return candidate
    }
    return 'Human'
  }
  if (decision.nameKind === 'planeswalkerType') return 'Jace'
  if (decision.nameKind === 'landName') return 'Command Tower'
  switch (decision.cardNameFilter) {
    case 'creature':
      return 'Grizzly Bears'
    case 'artifact':
      return 'Sol Ring'
    case 'noncreatureNonland':
    case 'nonartifactNonland':
    case 'nonBasicLand':
      return 'Lightning Bolt'
    case 'nonbasicLandCard':
      return 'Command Tower'
    default:
      if (Array.isArray(decision.suggestions) && decision.suggestions.length > 0) {
        return decision.suggestions[0]
      }
      return decision.excludeLandNames ? 'Lightning Bolt' : 'Command Tower'
  }
}

function tryFulfillMustCastOffer(game, ch, decision, rng) {
  const allBf = game.seats.flatMap((st) => st.battlefieldCards)
  const oppSeats = game.seats.filter((st) => st.id !== ch.chooserSeatId && !st.isEliminated)
  const targetAttempts = [
    {},
    ...allBf.slice(0, 4).map((c) => ({ targetCardId: c.id })),
    ...oppSeats.map((s) => ({ targetSeatId: s.id })),
    { targetSeatId: ch.chooserSeatId },
  ]
  for (const opt of decision.options ?? []) {
    const spellDef = getCardSpellDefinition(opt.spellCard ?? opt)
    const sourceZone = decision.sourceZone ?? opt.zone ?? 'exile'
    for (const targets of targetAttempts) {
      const res = castSpell(
        game.seats,
        game.state,
        ch.chooserSeatId,
        opt.id,
        spellDef,
        targets,
        getBattlefieldTriggeredAbilities,
        { sourceZone },
      )
      if (res?.ok) {
        if (res.events?.length) game.trigger(res.events)
        return true
      }
    }
  }
  void rng
  return false
}

export function settlePendingWithRng(game, rng, maxGuard = 240) {
  let guard = 0
  while (
    guard < maxGuard
    && (game.state.pendingKeywordChoice
      || game.state.pendingWardPayment
      || game.seats.some((s) =>
        s.pendingLandcycling || s.pendingInspection || s.pendingDiscover || s.pendingCascade || s.pendingMadness))
  ) {
    guard += 1
    const converging = guard > 16
    if (game.state.pendingWardPayment) {
      const payerId = game.state.pendingWardPayment.payerSeatId ?? 1
      const payRes = resolveWardPayment(game.seats, game.state, payerId, rng.next() < 0.5)
      if (!payRes?.ok) {
        resolveWardPayment(game.seats, game.state, payerId, false)
      }
      continue
    }
    for (const s of game.seats) {
      if (s.pendingDiscover) {
        const res = resolveDiscover(s, 'hand')
        assert.equal(res.ok, true, res.error ?? 'Fuzzer resolveDiscover failed')
      }
      if (s.pendingCascade) {
        const res = resolveCascade(s, 'bottom', () => rng.next())
        assert.equal(res.ok, true, res.error ?? 'Fuzzer resolveCascade failed')
      }
      if (s.pendingMadness && !game.state.pendingKeywordChoice) {
        const res = resolveMadness(game.seats, game.state, s.id, false)
        if (!res?.ok) s.pendingMadness = null
      }
      if (s.pendingLandcycling && !game.state.pendingKeywordChoice) {
        const cands = s.pendingLandcycling.candidateCardIds ?? []
        const pick = cands.length > 0 ? rng.pick(cands) : null
        const res = resolveLandcycling(s, pick, () => rng.next(), false, game.state, game.seats)
        assert.equal(res.ok, true, res.error ?? 'Fuzzer resolveLandcycling failed')
      }
      if (s.pendingInspection) {
        const mode = s.pendingInspection
        const count = s.pendingInspectionCount ?? 1
        let placements
        if (mode === 'reorder') {
          placements = Array.from({ length: count }, () => 'top')
        } else if (mode === 'chooseToHand') {
          placements = Array.from({ length: count }, (_, idx) => (idx === 0 ? 'hand' : 'bottom'))
        } else if (mode === 'aladdinsLamp') {
          placements = Array.from({ length: count }, (_, idx) => (idx === 0 ? 'top' : 'bottom'))
        } else if (mode === 'fertileThicket' || mode === 'planarAtlas') {
          placements = Array.from({ length: count }, () => 'bottom')
        } else {
          const altDest = mode === 'surveil' ? 'graveyard' : 'bottom'
          placements = Array.from({ length: count }, () => (rng.next() < 0.5 ? 'top' : altDest))
        }
        const order = Array.from({ length: count }, (_, idx) => idx)
        const res = resolveInspection(s, placements, order)
        assert.equal(res.ok, true, res.error ?? `Fuzzer resolveInspection(${mode}) failed`)
        delete game.state.pendingInspectionSeatId
      }
    }

    const ch = game.state.pendingKeywordChoice
    if (!ch) continue
    if (ch.rhysticCavePayment) {
      const res = resolvePendingKeywordChoice(game.seats, game.state, ch.chooserSeatId, { value: 'decline' }, getBattlefieldTriggeredAbilities)
      if (!res?.ok) break
      continue
    }
    const decision = ch.decision ?? {}
    const options = decision.options ?? ch.options ?? []

    let candidates = []
    if (decision.type === 'look') {
      candidates = [{ value: 'done' }]
    } else if (decision.type === 'chooseName') {
      candidates = [{ value: pickValidNameForDecision(decision) }]
    } else if (decision.type === 'distribute') {
      const minEach = Math.max(0, Number(decision.minEach ?? 0))
      const total = Math.max(0, Number(decision.total ?? 1))
      const distribution = {}
      let remaining = total
      for (let i = 0; i < options.length; i += 1) {
        const key = options[i].value ?? options[i].id
        const give = i === options.length - 1 ? Math.max(minEach, remaining) : Math.min(remaining, minEach)
        distribution[key] = give
        remaining = Math.max(0, remaining - give)
      }
      candidates = [{ distribution }]
    } else if (decision.type === 'chooseMode') {
      const min = Math.max(1, Number(decision.min ?? 1))
      const vals = options.slice(0, min).map((o) => o.value ?? o.id)
      candidates = [{ values: vals }, ...(vals.length === 1 ? [{ value: vals[0] }] : [])]
    } else if (decision.type === 'payCost') {
      const firstWay = decision.ways?.[0]?.value ?? 'pay'
      candidates = converging || rng.next() < 0.5
        ? [{ value: 'decline' }, { value: firstWay }]
        : [{ value: firstWay }, { value: 'decline' }]
    } else if (decision.type === 'castOffer') {
      candidates = [{ value: 'decline' }]
    } else if (decision.type === 'orderObjects') {
      const vals = options.map((o) => o.value ?? o.id)
      if (rng.next() < 0.5) vals.reverse()
      candidates = [{ values: vals, cardIds: vals }]
    } else if (decision.type === 'chooseObjects') {
      const picked = buildChooseObjectsSelection(decision, options, rng)
      const emptyOpts = Number(decision.min ?? 0) === 0 ? [{ values: [], cardIds: [] }, { value: 'decline' }] : []
      candidates = converging && emptyOpts.length > 0
        ? [...emptyOpts, { values: picked, cardIds: picked }]
        : [{ values: picked, cardIds: picked }, ...emptyOpts]
    } else if (decision.type === 'choosePlayer' || ch.kind === 'player') {
      const pickedOpt = options.length > 0 ? rng.pick(options) : null
      const raw = pickedOpt?.seatId ?? pickedOpt?.value ?? pickedOpt?.id
      const parsed = Number(String(raw ?? '').replace(/\D+/g, ''))
      const seatPick = Number.isSafeInteger(parsed) && parsed > 0 ? parsed : ch.chooserSeatId
      const optVal = pickedOpt?.value ?? pickedOpt?.id ?? String(seatPick)
      const declineOpts = decision.optional ? [{ value: 'decline' }] : []
      candidates = converging && declineOpts.length > 0
        ? [...declineOpts, { seatId: seatPick, value: optVal }, { seatId: seatPick, value: String(seatPick) }]
        : [{ seatId: seatPick, value: optVal }, { seatId: seatPick, value: String(seatPick) }, ...declineOpts]
    } else if (decision.type === 'chooseNumber') {
      const min = Number.isFinite(Number(decision.min)) ? Number(decision.min) : 0
      const max = Number.isFinite(Number(decision.max)) ? Math.min(Number(decision.max), min + 3) : min + 1
      const num = converging ? min : min + Math.floor(rng.next() * Math.max(1, max - min + 1))
      candidates = [{ value: num, number: num }, { value: min, number: min }]
    } else if (decision.type === 'yesNo') {
      candidates = converging || rng.next() >= 0.5
        ? [{ value: 'no' }, { value: 'yes' }]
        : [{ value: 'yes' }, { value: 'no' }]
    } else {
      const pickedOpt = options.length > 0 ? rng.pick(options) : null
      const val = pickedOpt?.value ?? pickedOpt?.id
      const declineFirst = [{ pay: false, accept: false, value: 'no' }, { value: 'decline' }]
      candidates = converging
        ? [
          ...declineFirst,
          ...(val !== undefined ? [{ value: val }] : []),
          ...(options[0]?.value !== undefined ? [{ value: options[0].value }] : []),
          { pay: true, accept: true, value: 'yes' },
        ]
        : [
          ...(val !== undefined ? [{ value: val }] : []),
          ...(options[0]?.value !== undefined ? [{ value: options[0].value }] : []),
          ...declineFirst,
          { pay: true, accept: true, value: 'yes' },
        ]
    }

    let resolvedChoice = false
    for (const payload of candidates) {
      const ans = resolvePendingKeywordChoice(game.seats, game.state, ch.chooserSeatId, payload, getBattlefieldTriggeredAbilities)
      if (ans?.ok) {
        resolvedChoice = true
        break
      }
    }
    if (!resolvedChoice && decision.type === 'castOffer' && decision.mustCast) {
      resolvedChoice = tryFulfillMustCastOffer(game, ch, decision, rng)
    }
    if (!resolvedChoice) {
      // If a complex multi-target mustCast offer cannot be auto-targeted by the random probe, stop fuzzing this seed cleanly.
      break
    }
  }
  assert.ok(guard < maxGuard, `Fuzzer choice resolution exceeded ${maxGuard} steps (stuck pending choice loop).`)
}

function tryRandomCast(game, seatId, rng) {
  const s = game.seat(seatId)
  if (!s || s.handCards.length === 0) return false
  const card = rng.pick(s.handCards)
  const allBf = game.seats.flatMap((st) => st.battlefieldCards)
  const oppSeats = game.seats.filter((st) => st.id !== seatId && !st.isEliminated)
  const oppBf = oppSeats.flatMap((st) => st.battlefieldCards)
  const targetPool = oppBf.length > 0 && rng.next() < 0.7 ? oppBf : allBf
  const targetSeat = oppSeats.length > 0 ? rng.pick(oppSeats).id : seatId

  const isSplitLike = String(card.name ?? '').includes(' // ') && Array.isArray(card.card_faces) && card.card_faces.length >= 2
  const hasFuse = (card.keywords ?? []).some((k) => String(k).toLowerCase() === 'fuse')
  const hasMorph = (card.keywords ?? []).some((k) => ['morph', 'megamorph'].includes(String(k).toLowerCase()))
  const hasDisguise = (card.keywords ?? []).some((k) => String(k).toLowerCase() === 'disguise')
  const hasPrototype = (card.keywords ?? []).some((k) => String(k).toLowerCase() === 'prototype')
  const targetAttempts = [
    {},
    ...(targetPool.length > 0 ? [{ targetCardId: rng.pick(targetPool).id }] : []),
    { targetSeatId: targetSeat },
    ...(hasFuse && targetPool.length > 0
      ? [
        { targetCardId: rng.pick(targetPool).id, secondTargetCardId: rng.pick(targetPool).id },
        { targetCardId: rng.pick(targetPool).id, secondTargetSeatId: targetSeat },
        { targetSeatId: targetSeat, secondTargetCardId: rng.pick(targetPool).id },
      ]
      : []),
  ]

  game.refresh()
  const faceAttempts = isSplitLike
    ? [
      ...(hasFuse ? [{ half: 0, extra: { splitFaceIndex: 0, fuse: true } }] : []),
      ...(rng.next() < 0.5
        ? [{ half: 0, extra: { splitFaceIndex: 0 } }, { half: 1, extra: { splitFaceIndex: 1 } }]
        : [{ half: 1, extra: { splitFaceIndex: 1 } }, { half: 0, extra: { splitFaceIndex: 0 } }]),
      { half: undefined, extra: {} },
    ]
    : [
      ...(hasMorph && rng.next() < 0.5 ? [{ half: undefined, extra: { morph: true } }] : []),
      ...(hasDisguise && rng.next() < 0.5 ? [{ half: undefined, extra: { disguise: true } }] : []),
      ...(hasPrototype && rng.next() < 0.5 ? [{ half: undefined, extra: { prototype: true } }] : []),
      { half: undefined, extra: {} },
    ]
  const normalized = getCardSpell(card)
  const optCosts = Array.isArray(normalized?.cost?.optional) ? normalized.cost.optional : []
  for (const fa of faceAttempts) {
    const spellDef = fa.half !== undefined ? getCardSpellDefinition(card, fa.half) : getCardSpellDefinition(card)
    if (!spellDef) continue
    for (const targets of targetAttempts) {
      const baseChoices = { ...(buildFuzzerCastChoices(card, targets, rng) ?? {}), ...fa.extra }
      const choiceVariants = optCosts.length > 0 && typeof optCosts[0]?.id === 'string' && rng.next() < 0.5
        ? [{ ...baseChoices, costs: { optional: [optCosts[0].id] } }, baseChoices]
        : [baseChoices]
      for (const castChoices of choiceVariants) {
        game.state.prioritySeatId = seatId
        const res = castSpell(
          game.seats,
          game.state,
          seatId,
          card.id,
          spellDef,
          targets,
          getBattlefieldTriggeredAbilities,
          Object.keys(castChoices).length > 0 ? castChoices : undefined,
        )
        if (res?.ok) {
          if (res.events?.length) game.trigger(res.events)
          return true
        }
      }
    }
  }
  return false
}

function tryRandomBattlefieldActivation(game, seatId, rng) {
  const s = game.seat(seatId)
  if (!s) return false
  const candidates = s.battlefieldCards.filter((c) => !/\bLand\b/i.test(c.type_line ?? ''))
  if (candidates.length === 0) return false
  const perm = rng.pick(candidates)

  game.refresh()

  // 1a. Face-down Morph / Disguise / Manifest / Cloak turn-face-up special action
  if (perm.isMorphedFaceDown || perm.isMegamorphFaceDown || perm.isDisguisedFaceDown || perm.isManifestedFaceDown || perm.isCloakedFaceDown) {
    for (const kw of ['morph', 'disguise']) {
      const upRes = game.activateKeyword(seatId, perm.id, kw)
      if (upRes?.ok) {
        if (upRes.events?.length) game.trigger(upRes.events)
        return true
      }
    }
  }

  // 1b. Level Up sorcery-speed progression
  if ((perm.keywords ?? []).some((k) => String(k).toLowerCase() === 'level up') && (perm.levelCounters ?? 0) < 8) {
    const lvRes = game.activateKeyword(seatId, perm.id, 'levelUp')
    if (lvRes?.ok) {
      if (lvRes.events?.length) game.trigger(lvRes.events)
      return true
    }
  }

  // 1c. Equipment Equip keyword activation onto a controlled creature
  if (/\bEquipment\b/i.test(perm.type_line ?? '')) {
    const creatures = s.battlefieldCards.filter((c) => c.id !== perm.id && /\bCreature\b/i.test(c.type_line ?? ''))
    if (creatures.length > 0) {
      const host = rng.pick(creatures)
      const eqRes = game.activateKeyword(seatId, perm.id, 'equip', { targetCardId: host.id })
      if (eqRes?.ok) {
        if (eqRes.events?.length) game.trigger(eqRes.events)
        return true
      }
    }
  }

  // 2. Activated or Planeswalker loyalty ability (skip permanents with 0 activated abilities)
  const abilities = getCardActivatedAbilities(perm, game.seats, { turnState: game.state })
  if (!Array.isArray(abilities) || abilities.length === 0) return false

  const allBf = game.seats.flatMap((st) => st.battlefieldCards)
  const oppSeats = game.seats.filter((st) => st.id !== seatId && !st.isEliminated)
  const targetCardId = allBf.length > 0 ? rng.pick(allBf).id : undefined
  const targetSeatId = oppSeats.length > 0 ? rng.pick(oppSeats).id : seatId
  const indices = abilities.length > 1
    ? (rng.next() < 0.7 ? [0, 1] : [1, 0])
    : [0]

  for (const index of indices) {
    for (const extra of [{}, { targetCardId }, { targetSeatId }]) {
      const res = game.activate(perm.id, { seatId, index, ...extra })
      if (res?.ok) {
        if (res.events?.length) game.trigger(res.events)
        return true
      }
    }
  }
  return false
}

function tryRandomGraveyardAction(game, seatId, rng) {
  const s = game.seat(seatId)
  if (!s || s.graveyardCards.length === 0) return false
  const card = rng.pick(s.graveyardCards)

  game.refresh()
  game.state.prioritySeatId = seatId

  // 1. Try graveyard keyword activations (Unearth, Embalm, Eternalize, Encore)
  for (const kw of ['unearth', 'embalm', 'eternalize', 'encore']) {
    if ((card.keywords ?? []).some((k) => String(k).toLowerCase() === kw)) {
      const kwRes = game.activateKeyword(seatId, card.id, kw)
      if (kwRes?.ok) {
        if (kwRes.events?.length) game.trigger(kwRes.events)
        return true
      }
    }
  }

  // 2. Try graveyard spell cast (Aftermath second half, Flashback, Escape, Disturb, Mayhem, or static graveyard permission)
  const allBf = game.seats.flatMap((st) => st.battlefieldCards)
  const oppSeats = game.seats.filter((st) => st.id !== seatId && !st.isEliminated)
  const targetAttempts = [
    {},
    ...(allBf.length > 0 ? [{ targetCardId: rng.pick(allBf).id }] : []),
    ...(oppSeats.length > 0 ? [{ targetSeatId: rng.pick(oppSeats).id }] : []),
  ]
  const hasAftermath = (card.keywords ?? []).some((k) => String(k).toLowerCase() === 'aftermath')
    || /aftermath/i.test(card.oracle_text ?? '')
  if (hasAftermath) {
    const afterDef = getCardSpellDefinition(card, 1)
    if (afterDef) {
      for (const targets of targetAttempts) {
        game.state.prioritySeatId = seatId
        const res = castSpell(
          game.seats,
          game.state,
          seatId,
          card.id,
          afterDef,
          targets,
          getBattlefieldTriggeredAbilities,
          { splitFaceIndex: 1, sourceZone: 'aftermath' },
        )
        if (res?.ok) {
          if (res.events?.length) game.trigger(res.events)
          return true
        }
      }
    }
  }
  const spellDef = getCardSpellDefinition(card)
  if (!spellDef) return false
  for (const targets of targetAttempts) {
    game.state.prioritySeatId = seatId
    const extraChoices = buildFuzzerCastChoices(card, targets, rng) ?? {}
    const res = castSpell(
      game.seats,
      game.state,
      seatId,
      card.id,
      spellDef,
      targets,
      getBattlefieldTriggeredAbilities,
      { ...extraChoices, sourceZone: 'graveyard' },
    )
    if (res?.ok) {
      if (res.events?.length) game.trigger(res.events)
      return true
    }
  }
  return false
}

function tryRandomMultiZoneOrAdventureAction(game, seatId, rng) {
  const s = game.seat(seatId)
  if (!s) return false
  const allBf = game.seats.flatMap((st) => st.battlefieldCards)
  const oppSeats = game.seats.filter((st) => st.id !== seatId && !st.isEliminated)
  const targetAttempts = [
    {},
    ...(allBf.length > 0 ? [{ targetCardId: rng.pick(allBf).id }] : []),
    ...(oppSeats.length > 0 ? [{ targetSeatId: rng.pick(oppSeats).id }] : []),
  ]

  // 1. Try casting an exiled card (Adventure creature half, Plotted, Foretold, or Impulse exile)
  if ((s.exileCards?.length ?? 0) > 0) {
    const exCard = rng.pick(s.exileCards)
    const exDef = getCardSpellDefinition(exCard)
    if (exDef) {
      const sz = exCard.isForetoldFaceDown === true ? 'foretell' : 'landImpulse'
      for (const targets of targetAttempts) {
        game.state.prioritySeatId = seatId
        const extra = buildFuzzerCastChoices(exCard, targets, rng) ?? {}
        const res = castSpell(
          game.seats,
          game.state,
          seatId,
          exCard.id,
          exDef,
          targets,
          getBattlefieldTriggeredAbilities,
          { ...extra, sourceZone: sz },
        )
        if (res?.ok) {
          if (res.events?.length) game.trigger(res.events)
          return true
        }
      }
    }
  }

  // 2. Try Foretell, Plot, Cycling, Hand-Activated Abilities (Channel / Reinforce / Transmute), or Adventure face cast from hand
  if ((s.handCards?.length ?? 0) > 0) {
    const hCard = rng.pick(s.handCards)
    for (const kw of ['plot', 'foretell', 'cycling']) {
      if ((hCard.keywords ?? []).some((k) => String(k).toLowerCase() === kw)) {
        game.state.prioritySeatId = seatId
        const kwRes = game.activateKeyword(seatId, hCard.id, kw)
        if (kwRes?.ok) {
          if (kwRes.events?.length) game.trigger(kwRes.events)
          return true
        }
      }
    }
    const handActs = getCardActivatedAbilities(hCard, game.seats, { turnState: game.state })
    if (Array.isArray(handActs) && handActs.length > 0) {
      for (let idx = 0; idx < handActs.length; idx += 1) {
        const ab = handActs[idx]
        if (ab?.restrictions?.zone !== 'hand' && ab?.zone !== 'hand') continue
        for (const extra of targetAttempts) {
          game.state.prioritySeatId = seatId
          const actRes = game.activate(hCard.id, { seatId, index: idx, ...extra })
          if (actRes?.ok) {
            if (actRes.events?.length) game.trigger(actRes.events)
            return true
          }
        }
      }
    }
    const advDef = getCardAdventureSpellDefinition(hCard, 1)
    if (advDef) {
      for (const targets of targetAttempts) {
        game.state.prioritySeatId = seatId
        const res = castSpell(
          game.seats,
          game.state,
          seatId,
          hCard.id,
          advDef,
          targets,
          getBattlefieldTriggeredAbilities,
          { adventureFaceIndex: 1 },
        )
        if (res?.ok) {
          if (res.events?.length) game.trigger(res.events)
          return true
        }
      }
    }
  }

  return false
}

function tryRandomLandPlay(game, seatId, rng) {
  const s = game.seat(seatId)
  if (!s || !s.handCards.length) return false
  const landCandidates = rng.shuffle(
    s.handCards.filter((c) => /\bLand\b/i.test(String(c.type_line ?? '').split('//')[0]) || hasPlayableLandBack(c)),
  )
  const posAttempts = [
    { x: 25, y: 70 },
    { x: 25, y: 70, chosenManaColor: 'green' },
    { x: 25, y: 70, chosenBasicLandType: 'Forest' },
    { x: 25, y: 70, chosenCreatureType: 'Human' },
    { x: 25, y: 70, payLifeForUntapped: false },
    { x: 25, y: 70, faceIndex: 1 },
  ]
  for (const lCard of landCandidates) {
    const frontIsLand = /\bLand\b/i.test(String(lCard.type_line ?? '').split('//')[0])
    for (const pos of posAttempts) {
      if (pos.faceIndex === 1 && frontIsLand) continue
      if (pos.faceIndex === undefined && !frontIsLand) continue
      game.state.prioritySeatId = seatId
      const res = playBasicLand(game.seats, game.state, seatId, lCard.id, pos, getBattlefieldTriggeredAbilities)
      if (res?.ok) {
        if (res.events?.length) game.trigger(res.events)
        return true
      }
    }
  }
  return false
}

export function generateChaosSpec(
  catalog,
  seed,
  { priorTierCVisited = null, setFilterNames = null, cursorIndex = null, guidedCoverageMode = false } = {},
) {
  const rng = createRng(seed)
  const { highPermanents, highHands, allPermanents, allHands, allBfLands, allHandLands } = getComplexFuzzPools(catalog, priorTierCVisited, setFilterNames)
  const numSeats = seed % 2 === 0 ? 4 : 2
  const fillerLand = catalog.cardMap.has('Command Tower') ? 'Command Tower' : 'Island'

  // Deterministic coverage-guided stride cursor sweeps linearly from index 0 across unvisited / full-catalog cards
  const baseIdx = Number.isSafeInteger(cursorIndex) && cursorIndex >= 0 ? cursorIndex : seed - 1
  const permStride = guidedCoverageMode ? 18 : 9
  const handStride = guidedCoverageMode ? 16 : 9
  let permCursor = (baseIdx * permStride) % Math.max(1, allPermanents.length)
  let handCursor = (baseIdx * handStride) % Math.max(1, allHands.length)
  let bfLandCursor = (baseIdx * 6) % Math.max(1, allBfLands.length)
  let handLandCursor = (baseIdx * 3) % Math.max(1, allHandLands.length)
  const nextCoveragePerm = () => {
    const c = allPermanents[permCursor % allPermanents.length]
    permCursor += 1
    return c
  }
  const nextCoverageHand = () => {
    const c = allHands[handCursor % allHands.length]
    handCursor += 1
    return c
  }
  const nextBfLandName = () => {
    if (!allBfLands.length) return fillerLand
    const c = allBfLands[bfLandCursor % allBfLands.length]
    bfLandCursor += 1
    return c.name
  }
  const nextHandLandName = () => {
    if (!allHandLands.length) return fillerLand
    const c = allHandLands[handLandCursor % allHandLands.length]
    handLandCursor += 1
    return c.name
  }

  const seats = []
  for (let sId = 1; sId <= numSeats; sId += 1) {
    const bf = [
      { name: fillerLand, id: `land-s${sId}-1` },
      { name: nextBfLandName(), id: `land-s${sId}-2` },
      { name: nextBfLandName(), id: `land-s${sId}-3` },
      // Mix coverage-guided unvisited permanents + high-AST-complexity (>=6) engine permanents per seat
      { name: nextCoveragePerm().name, id: `perm-s${sId}-1` },
      { name: nextCoveragePerm().name, id: `perm-s${sId}-2` },
      { name: guidedCoverageMode ? nextCoveragePerm().name : rng.pick(highPermanents).name, id: `perm-s${sId}-3` },
      { name: rng.pick(highPermanents).name, id: `perm-s${sId}-4` },
    ]
    const hand = [
      { name: nextCoverageHand().name, id: `h-s${sId}-1` },
      { name: nextCoverageHand().name, id: `h-s${sId}-2` },
      { name: guidedCoverageMode ? nextCoverageHand().name : rng.pick(highHands).name, id: `h-s${sId}-3` },
      { name: rng.pick(highHands).name, id: `h-s${sId}-4` },
      { name: nextHandLandName(), id: `hland-s${sId}-1` },
    ]
    const graveyard = [
      { name: nextCoveragePerm().name, id: `gy-s${sId}-1` },
      { name: guidedCoverageMode ? nextCoverageHand().name : rng.pick(highHands).name, id: `gy-s${sId}-2` },
    ]
    const extraGuidedZones = guidedCoverageMode
      ? {
        exile: [
          { name: nextCoveragePerm().name, id: `ex-s${sId}-1` },
          { name: nextCoverageHand().name, id: `ex-s${sId}-2` },
        ],
        library: [
          nextCoveragePerm().name,
          nextCoverageHand().name,
          nextBfLandName(),
          fillerLand,
          fillerLand,
          fillerLand,
          fillerLand,
          fillerLand,
        ],
      }
      : {}
    seats.push({
      id: sId,
      life: numSeats === 4 ? 40 : 20,
      battlefield: bf,
      hand,
      graveyard,
      ...extraGuidedZones,
    })
  }

  return {
    seats,
    turnState: {
      turnNumber: 5,
      step: 'precombatMain',
      activeSeatId: 1,
      prioritySeatId: 1,
    },
  }
}

function cloneTurnStatePreservingSymbols(turnState) {
  const cloned = structuredClone(turnState)
  for (const sym of Object.getOwnPropertySymbols(turnState)) {
    const desc = Object.getOwnPropertyDescriptor(turnState, sym)
    if (!desc || !('value' in desc) || desc.value === undefined) continue
    let val = desc.value
    if (val && typeof val === 'object') {
      try {
        val = structuredClone(val)
      } catch {
        // Keep reference if non-cloneable
      }
    }
    Object.defineProperty(cloned, sym, {
      value: val,
      writable: desc.writable !== false,
      enumerable: desc.enumerable === true,
      configurable: desc.configurable !== false,
    })
  }
  return cloned
}

export function runChaosSeed(catalog, seed, maxActions = 80, options = {}) {
  const rng = createRng(seed ^ 0x9e3779b9)
  const spec = options.specOverride ?? generateChaosSpec(catalog, seed, options)
  const game = createMassBoardstate(catalog.cardMap, spec)

  game.sba()
  settlePendingWithRng(game, rng)
  assertBoardInvariants(game, `seed-${seed}:init`)

  const blockerSolveAttemptsByCombat = new Map()

  for (let stepIdx = 0; stepIdx < maxActions; stepIdx += 1) {
    if (options.onStep) options.onStep(stepIdx, game)
    if (game.state.gameOver) break
    const aliveSeats = game.seats.filter((s) => !s.isEliminated && s.lifeTotal > 0)
    if (aliveSeats.length <= 1) break

    settlePendingWithRng(game, rng)
    if (game.state.gameOver) break
    if (game.state.pendingKeywordChoice?.decision?.type === 'castOffer' && game.state.pendingKeywordChoice?.decision?.mustCast) {
      // Complex multi-target mustCast offer where random probe could not assemble target groups; end seed cleanly
      break
    }

    // Resolve stack items cleanly
    if (game.state.stack.length > 0) {
      game.resolve()
      game.sba()
      settlePendingWithRng(game, rng)
      assertBoardInvariants(game, `seed-${seed}:resolve-${stepIdx}`)
      continue
    }

    const activeId = game.state.activeSeatId ?? 1
    const step = game.state.step

    if (
      (step === 'precombatMain' || step === 'postcombatMain')
      && (game.state.prioritySeatId ?? activeId) === activeId
      && (game.state.passedPrioritySeatIds?.length ?? 0) === 0
    ) {
      const roll = rng.next()
      if (roll < 0.55) {
        game.refillMana()
        if (tryRandomCast(game, activeId, rng)) {
          game.sba()
          settlePendingWithRng(game, rng)
          assertBoardInvariants(game, `seed-${seed}:cast-${stepIdx}`)
          continue
        }
      } else if (roll < 0.78) {
        game.refillMana()
        if (tryRandomBattlefieldActivation(game, activeId, rng)) {
          game.sba()
          settlePendingWithRng(game, rng)
          assertBoardInvariants(game, `seed-${seed}:activate-${stepIdx}`)
          continue
        }
      } else if (roll < 0.88) {
        game.refillMana()
        if (tryRandomGraveyardAction(game, activeId, rng)) {
          game.sba()
          settlePendingWithRng(game, rng)
          assertBoardInvariants(game, `seed-${seed}:gy-${stepIdx}`)
          continue
        }
      } else if (roll < 0.94) {
        game.refillMana()
        if (tryRandomMultiZoneOrAdventureAction(game, activeId, rng)) {
          game.sba()
          settlePendingWithRng(game, rng)
          assertBoardInvariants(game, `seed-${seed}:multizone-${stepIdx}`)
          continue
        }
      } else {
        if (tryRandomLandPlay(game, activeId, rng)) {
          game.sba()
          settlePendingWithRng(game, rng)
          assertBoardInvariants(game, `seed-${seed}:landplay-${stepIdx}`)
          continue
        }
      }
    }

    if (step === 'declareAttackers' && !game.state.attackersFinalized) {
      const activeSeat = game.seat(activeId)
      const defenders = game.seats.filter((s) => s.id !== activeId && !s.isEliminated && s.lifeTotal > 0)
      if (activeSeat && defenders.length > 0) {
        if ((game.state.attackers?.length ?? 0) === 0) {
          for (const c of activeSeat.battlefieldCards) {
            if (rng.next() < 0.5) {
              const def = rng.pick(defenders)
              declareAttacker(game.seats, game.state, activeId, c.id, def.id)
            }
          }
        }
        // Validate against must-attack / goad / can't-attack-alone restrictions via advanceCombatStep probe!
        const probe1 = advanceCombatStep(game.seats, cloneTurnStatePreservingSymbols(game.state), getBattlefieldTriggeredAbilities)
        if (!probe1.ok) {
          // Try declaring ALL eligible attackers across every living defender (satisfies must-attack, goad & can't-attack-alone)
          for (const c of activeSeat.battlefieldCards) {
            if (!game.state.attackers?.some((a) => a.cardId === c.id)) {
              for (const def of defenders) {
                if (declareAttacker(game.seats, game.state, activeId, c.id, def.id)?.ok) break
              }
            }
          }
          const probe2 = advanceCombatStep(game.seats, cloneTurnStatePreservingSymbols(game.state), getBattlefieldTriggeredAbilities)
          if (!probe2.ok) {
            // Reset and greedily add only creatures required by "must attack" errors across any legal defender
            game.state.attackers = []
            for (let attempt = 0; attempt < activeSeat.battlefieldCards.length + 4; attempt += 1) {
              const p = advanceCombatStep(game.seats, cloneTurnStatePreservingSymbols(game.state), getBattlefieldTriggeredAbilities)
              if (p.ok) break
              const errText = String(p.error ?? '')
              const mustCard = activeSeat.battlefieldCards.find(
                (c) => !game.state.attackers?.some((a) => a.cardId === c.id) && errText.includes(c.name),
              ) ?? activeSeat.battlefieldCards.find((c) => !game.state.attackers?.some((a) => a.cardId === c.id))
              if (!mustCard) break
              let added = false
              for (const def of defenders) {
                if (declareAttacker(game.seats, game.state, activeId, mustCard.id, def.id)?.ok) {
                  added = true
                  break
                }
              }
              if (!added) break
            }
          }
        }
      }
    }

    if (
      step === 'declareBlockers'
      && !game.state.blockersFinalized
      && ((game.state.blockers?.length ?? 0) === 0 || game.state.blockerCorrectionRequired)
      && (game.state.attackers?.length ?? 0) > 0
    ) {
      const combatKey = `${game.state.turnNumber}:${game.state.combatPhaseNumber ?? 0}`
      const solveAttempts = (blockerSolveAttemptsByCombat.get(combatKey) ?? 0) + 1
      blockerSolveAttemptsByCombat.set(combatKey, solveAttempts)
      if (solveAttempts > 2) {
        break
      }
      if (game.state.blockerCorrectionRequired) {
        game.state.blockers = []
        game.state.blockerCorrectionRequired = false
      }
      // 1. Satisfy explicit Provoke requirements first (CR 702.39)
      for (const req of game.state.provokeBlockRequirements ?? []) {
        if (req?.defendingSeatId && req?.blockerCardId && req?.attackerCardId) {
          declareBlocker(game.seats, game.state, req.defendingSeatId, req.blockerCardId, req.attackerCardId)
        }
      }
      // 2. Randomly declare additional blockers
      for (const atk of game.state.attackers) {
        const defSeat = game.seat(atk.defenderSeatId)
        if (!defSeat) continue
        for (const blk of defSeat.battlefieldCards) {
          if (rng.next() < 0.35) {
            declareBlocker(game.seats, game.state, defSeat.id, blk.id, atk.cardId)
          }
        }
      }
      // 3. Probe advanceCombatStep to satisfy Lure / "must block if able" / Menace restrictions!
      const blkProbe1 = advanceCombatStep(game.seats, cloneTurnStatePreservingSymbols(game.state), getBattlefieldTriggeredAbilities)
      if (!blkProbe1.ok) {
        // Reset and greedily satisfy exact blocker-to-attacker requirements first (Lure / "must block <attacker>" / "must be blocked")
        game.state.blockers = []
        for (const req of game.state.provokeBlockRequirements ?? []) {
          if (req?.defendingSeatId && req?.blockerCardId && req?.attackerCardId) {
            declareBlocker(game.seats, game.state, req.defendingSeatId, req.blockerCardId, req.attackerCardId)
          }
        }
        const allBfById = new Map(game.seats.flatMap((st) => st.battlefieldCards.map((c) => [c.id, c])))
        for (let attempt = 0; attempt < 28; attempt += 1) {
          const p = advanceCombatStep(game.seats, cloneTurnStatePreservingSymbols(game.state), getBattlefieldTriggeredAbilities)
          if (p.ok) break
          const errText = String(p.error ?? '')
          if (/menace|can't block alone|cannot be blocked unless/i.test(errText)) {
            // If Menace is underblocked ("must be blocked by two or more" vs illegal single block), try adding a second blocker first; otherwise clear non-provoked singletons
            const provokedPairs = new Set(
              (game.state.provokeBlockRequirements ?? []).map((r) => `${r.blockerCardId}:${r.attackerCardId}`),
            )
            game.state.blockers = (game.state.blockers ?? []).filter((b) => provokedPairs.has(`${b.cardId}:${b.attackerId}`))
            break
          }
          const namedAttacks = (game.state.attackers ?? []).filter((atk) => {
            const atkCard = allBfById.get(atk.cardId)
            return atkCard && errText.includes(atkCard.name)
          })
          const candidateAttacks = namedAttacks.length > 0 ? namedAttacks : (game.state.attackers ?? [])
          let matched = false
          for (const atk of candidateAttacks) {
            const defSeat = game.seat(atk.defenderSeatId)
            if (!defSeat) continue
            const unassignedOnDefender = defSeat.battlefieldCards.filter(
              (c) => !game.state.blockers?.some((b) => b.cardId === c.id && b.attackerId === atk.cardId),
            )
            const namedBlockers = unassignedOnDefender.filter((c) => errText.includes(c.name))
            const candidateBlockers = namedBlockers.length > 0
              ? namedBlockers
              : (namedAttacks.length > 0 ? unassignedOnDefender : [])
            for (const blk of candidateBlockers) {
              if (declareBlocker(game.seats, game.state, defSeat.id, blk.id, atk.cardId)?.ok) {
                matched = true
                break
              }
            }
            if (matched) break
          }
          if (!matched) {
            // Fallback: try assigning every eligible defender creature across attackers
            for (const atk of candidateAttacks) {
              const defSeat = game.seat(atk.defenderSeatId)
              if (!defSeat) continue
              for (const blk of defSeat.battlefieldCards) {
                if (declareBlocker(game.seats, game.state, defSeat.id, blk.id, atk.cardId)?.ok) {
                  matched = true
                  break
                }
              }
              if (matched) break
            }
          }
          if (!matched) break
        }
      }
    }

    if ((step === 'firstStrikeDamage' || step === 'combatDamage') && !game.state.damageResolved) {
      const dmg = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      if (dmg.ok) {
        Object.assign(game.state, {
          damageResolved: true,
          prioritySeatId: activeId,
          passedPrioritySeatIds: [],
        })
      }
      game.sba()
      settlePendingWithRng(game, rng)
      assertBoardInvariants(game, `seed-${seed}:combatDmg-${stepIdx}`)
      continue
    }

    // Advance step / pass priority
    const prioSeat = game.state.prioritySeatId ?? activeId
    try {
      game.pass(prioSeat)
    } catch {
      game.advance(step, activeId)
    }
    game.sba()
    settlePendingWithRng(game, rng)
    assertBoardInvariants(game, `seed-${seed}:step-${stepIdx}`)
  }
  const visited = new Set()
  for (const s of spec.seats) {
    for (const z of ['battlefield', 'hand', 'graveyard']) {
      for (const entry of s[z] ?? []) {
        const nm = typeof entry === 'string' ? entry : entry?.name
        if (nm && catalog.fullSet?.has(nm)) visited.add(nm)
      }
    }
  }
  return [...visited]
}

export function buildTierCTasks(catalog, { fuzzSeeds = 400, fuzzActions = 80, seedOffset = 1, priorTierCVisited = null, setFilterNames = null } = {}) {
  const visitedSet = Array.isArray(priorTierCVisited) ? new Set(priorTierCVisited) : priorTierCVisited
  const tasks = []
  for (let i = 0; i < fuzzSeeds; i += 1) {
    const seed = seedOffset + i
    const numPlayers = seed % 2 === 0 ? 4 : 2
    tasks.push({
      id: `C:seed-${seed}`,
      tier: 'C',
      suite: `C-Chaos-Turn5-${numPlayers}P`,
      title: `Turn-5 Chaos Commander Fuzzer (${numPlayers}P, seed=${seed}, maxActions=${fuzzActions})`,
      reproSeed: seed,
      getReproSpec: () => generateChaosSpec(catalog, seed, { priorTierCVisited: visitedSet, setFilterNames }),
      run: () => runChaosSeed(catalog, seed, fuzzActions, { priorTierCVisited: visitedSet, setFilterNames }),
    })
  }
  return tasks
}
