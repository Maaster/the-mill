// Tier C: In-Process "Turn-5 Chaos Commander" Complex Boardstate Fuzzer.
// Seeds deterministic 2-player and 4-player mid-game boardstates loaded with the highest-AST-complexity
// cards in the 31,980-card catalog, drives casts, activations, combat, stack resolution, choices, and SBAs
// directly in memory (zero HTTP/Socket.IO overhead), and checks engine invariants after every step.

import assert from 'node:assert/strict'
import { createRng } from '../../server/ai/rng.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../../server/card-rules.mjs'
import { declareAttacker, declareBlocker, resolveCombatDamage } from '../../server/combat-rules.mjs'
import { castSpell } from '../../server/rules-engine.mjs'
import { resolveInspection, resolveLandcycling } from '../../server/table/library-actions.mjs'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'

function isSafeMidgameBattlefieldSeed(card) {
  const tl = String(card.type_line ?? '').split('//')[0]
  if (!/\b(Creature|Enchantment|Artifact)\b/i.test(tl)) return false
  if (/\b(Aura|Room|Battle|Saga|Class|Case|Contraption|Attraction|Plane|Phenomenon|Scheme|Conspiracy|Vanguard)\b/i.test(tl)) return false
  if (/\bCreature\b/i.test(tl)) {
    const t = Number(card.toughness)
    if (!Number.isFinite(t) || t <= 0) return false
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
  if (!/\b(Creature|Instant|Sorcery|Enchantment|Artifact|Planeswalker)\b/i.test(tl)) return false
  if (/\b(Contraption|Attraction|Plane|Phenomenon|Scheme|Conspiracy|Vanguard)\b/i.test(tl)) return false
  if (/\{X\}/i.test(card.mana_cost ?? '')) return false
  if (/\bsubgame\b/i.test(card.oracle_text ?? '')) return false
  return true
}

let cachedPools = null
function getComplexFuzzPools(catalog) {
  if (cachedPools) return cachedPools
  const topPool = catalog.complexCards.slice(0, 3000).map((e) => e.card)
  const permanents = topPool.filter(isSafeMidgameBattlefieldSeed)
  const handPool = topPool.filter(isSafeFuzzHandCard)
  cachedPools = { permanents, handPool }
  return cachedPools
}

function settlePendingWithRng(game, rng, maxGuard = 60) {
  let guard = 0
  while (
    guard < maxGuard
    && (game.state.pendingKeywordChoice
      || game.seats.some((s) => s.pendingLandcycling || s.pendingInspection))
  ) {
    guard += 1
    for (const s of game.seats) {
      if (s.pendingLandcycling && !game.state.pendingKeywordChoice) {
        const cands = s.pendingLandcycling.candidateCardIds ?? []
        const pick = cands.length > 0 ? rng.pick(cands) : null
        const res = resolveLandcycling(s, pick, () => rng.next(), false, game.state, game.seats)
        assert.equal(res.ok, true, res.error ?? 'Fuzzer resolveLandcycling failed')
      }
      if (s.pendingInspection) {
        const count = s.pendingInspectionCount ?? 1
        const placements = Array.from({ length: count }, () => (rng.next() < 0.5 ? 'top' : 'bottom'))
        const order = Array.from({ length: count }, (_, idx) => idx)
        const res = resolveInspection(s, placements, order)
        assert.equal(res.ok, true, res.error ?? 'Fuzzer resolveInspection failed')
        delete game.state.pendingInspectionSeatId
      }
    }

    const ch = game.state.pendingKeywordChoice
    if (!ch) continue
    const decision = ch.decision ?? {}
    const options = decision.options ?? ch.options ?? []

    let payload
    if (decision.type === 'castOffer') {
      payload = { value: 'decline' }
    } else if (decision.type === 'orderObjects') {
      const vals = options.map((o) => o.value ?? o.id)
      // Randomly reverse order 50% of the time to exercise both replacement/library orderings!
      if (rng.next() < 0.5) vals.reverse()
      payload = { values: vals, cardIds: vals }
    } else if (decision.type === 'chooseObjects') {
      const min = Math.max(0, Number(decision.min ?? 0))
      const max = Math.min(options.length, Number.isFinite(Number(decision.max)) ? Number(decision.max) : options.length)
      const count = max >= min ? min + Math.floor(rng.next() * Math.min(2, max - min + 1)) : 0
      const picked = options.slice(0, count).map((o) => o.value ?? o.id)
      payload = { values: picked, cardIds: picked }
    } else if (decision.type === 'choosePlayer') {
      const pickedOpt = options.length > 0 ? rng.pick(options) : null
      const seatPick = Number(pickedOpt?.value ?? pickedOpt?.id ?? ch.chooserSeatId)
      payload = { seatId: seatPick, value: String(seatPick) }
    } else if (decision.type === 'chooseNumber') {
      const min = Number.isFinite(Number(decision.min)) ? Number(decision.min) : 0
      const max = Number.isFinite(Number(decision.max)) ? Math.min(Number(decision.max), min + 3) : min + 1
      const num = min + Math.floor(rng.next() * Math.max(1, max - min + 1))
      payload = { value: num, number: num }
    } else {
      const pickedOpt = options.length > 0 ? rng.pick(options) : null
      const val = pickedOpt?.value ?? pickedOpt?.id ?? 'yes'
      payload = { value: val }
    }

    const ans = game.answer(ch.chooserSeatId, payload)
    assert.equal(ans.ok, true, ans.error ?? 'Fuzzer choice answer failed')
  }
  assert.ok(guard < maxGuard, `Fuzzer choice resolution exceeded ${maxGuard} steps (stuck pending choice loop).`)
}

function tryRandomCast(game, seatId, rng) {
  const s = game.seat(seatId)
  if (!s || s.handCards.length === 0) return false
  const candidates = [...s.handCards]
  // Shuffle up to 3 candidates
  for (let attempt = 0; attempt < Math.min(3, candidates.length); attempt += 1) {
    const idx = Math.floor(rng.next() * candidates.length)
    const [card] = candidates.splice(idx, 1)
    const allBf = game.seats.flatMap((st) => st.battlefieldCards)
    const oppSeats = game.seats.filter((st) => st.id !== seatId && !st.isEliminated)
    const oppBf = oppSeats.flatMap((st) => st.battlefieldCards)
    const targetPool = oppBf.length > 0 && rng.next() < 0.7 ? oppBf : allBf
    const targetSeat = oppSeats.length > 0 ? rng.pick(oppSeats).id : seatId

    // Try untargeted first, then creature/permanent target, then player target
    const targetAttempts = [
      {},
      ...(targetPool.length > 0 ? [{ targetCardId: rng.pick(targetPool).id }] : []),
      { targetSeatId: targetSeat },
    ]

    for (const targets of targetAttempts) {
      game.refresh()
      game.state.prioritySeatId = seatId
      const res = castSpell(
        game.seats,
        game.state,
        seatId,
        card.id,
        getCardSpellDefinition(card),
        targets,
        getBattlefieldTriggeredAbilities,
      )
      if (res?.ok) {
        if (res.events?.length) game.trigger(res.events)
        return true
      }
    }
  }
  return false
}

export function generateChaosSpec(catalog, seed) {
  const rng = createRng(seed)
  const { permanents, handPool } = getComplexFuzzPools(catalog)
  const numSeats = seed % 2 === 0 ? 4 : 2
  const fillerLand = catalog.cardMap.has('Command Tower') ? 'Command Tower' : 'Island'

  const seats = []
  for (let sId = 1; sId <= numSeats; sId += 1) {
    const bf = [
      { name: fillerLand, id: `land-s${sId}-1` },
      { name: fillerLand, id: `land-s${sId}-2` },
    ]
    for (let i = 1; i <= 4; i += 1) {
      bf.push({ name: rng.pick(permanents).name, id: `perm-s${sId}-${i}` })
    }
    const hand = []
    for (let i = 1; i <= 4; i += 1) {
      hand.push({ name: rng.pick(handPool).name, id: `h-s${sId}-${i}` })
    }
    const graveyard = [
      { name: rng.pick(permanents).name, id: `gy-s${sId}-1` },
      { name: rng.pick(handPool).name, id: `gy-s${sId}-2` },
    ]
    seats.push({
      id: sId,
      life: numSeats === 4 ? 40 : 20,
      battlefield: bf,
      hand,
      graveyard,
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

export function runChaosSeed(catalog, seed, maxActions = 80) {
  const rng = createRng(seed ^ 0x9e3779b9)
  const spec = generateChaosSpec(catalog, seed)
  const game = createMassBoardstate(catalog.cardMap, spec)

  game.sba()
  settlePendingWithRng(game, rng)
  assertBoardInvariants(game, `seed-${seed}:init`)

  for (let stepIdx = 0; stepIdx < maxActions; stepIdx += 1) {
    if (game.state.gameOver) break
    const aliveSeats = game.seats.filter((s) => !s.isEliminated && s.lifeTotal > 0)
    if (aliveSeats.length <= 1) break

    settlePendingWithRng(game, rng)
    if (game.state.gameOver) break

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

    if ((step === 'precombatMain' || step === 'postcombatMain') && rng.next() < 0.7) {
      game.refillMana()
      if (tryRandomCast(game, activeId, rng)) {
        game.sba()
        settlePendingWithRng(game, rng)
        assertBoardInvariants(game, `seed-${seed}:cast-${stepIdx}`)
        continue
      }
    }

    if (step === 'declareAttackers' && !game.state.attackersFinalized) {
      const activeSeat = game.seat(activeId)
      const defenders = game.seats.filter((s) => s.id !== activeId && !s.isEliminated && s.lifeTotal > 0)
      if (activeSeat && defenders.length > 0) {
        for (const c of activeSeat.battlefieldCards) {
          if (rng.next() < 0.5) {
            const def = rng.pick(defenders)
            declareAttacker(game.seats, game.state, activeId, c.id, def.id)
          }
        }
      }
      game.state.attackersFinalized = true
    }

    if (step === 'declareBlockers' && !game.state.blockersFinalized && (game.state.attackers?.length ?? 0) > 0) {
      for (const atk of game.state.attackers) {
        const defSeat = game.seat(atk.defenderSeatId)
        if (!defSeat) continue
        for (const blk of defSeat.battlefieldCards) {
          if (rng.next() < 0.35) {
            declareBlocker(game.seats, game.state, defSeat.id, blk.id, atk.cardId)
          }
        }
      }
      game.state.blockersFinalized = true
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
}

export function buildTierCTasks(catalog, { fuzzSeeds = 400, fuzzActions = 80, seedOffset = 1 } = {}) {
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
      getReproSpec: () => generateChaosSpec(catalog, seed),
      run: () => runChaosSeed(catalog, seed, fuzzActions),
    })
  }
  return tasks
}
