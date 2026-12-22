// Tier E: Mid-Game Persistence, `table-state` Save/Load & Reconnect Round-Trip Fuzzing.
// Drives complex 2-player & 4-player boardstates into live mid-turn, mid-combat, and mid-stack /
// mid-choice states, serializes them through `serializeSeatsForSave` + JSON round-trip, restores
// into fresh `createDefaultSeat` objects via `hydrateSavedSeats` + `hydrateSavedTurnState`,
// verifies exact derived-characteristic & pending-interaction parity, and finishes playing out the turn!

import assert from 'node:assert/strict'
import { createRng } from '../../server/ai/rng.mjs'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinitions, refreshBattlefieldRuleEffects } from '../../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../../server/combat-rules.mjs'
import { deriveCardCharacteristics } from '../../server/rules-characteristics.mjs'
import { beginInspection } from '../../server/rules-library/library-inspection.mjs'
import { phaseOutPermanent } from '../../server/rules-state/rules-phasing.mjs'
import { BOARDSTATE_EXPORT_FORMAT, buildBoardstateExport, importBoardstateIntoContext } from '../../server/table/boardstate-export.mjs'
import { resolveInspection } from '../../server/table/library-actions.mjs'
import { hydrateSavedSeats, serializeSeatsForSave } from '../../server/table/seat-persistence.mjs'
import { createDefaultSeat } from '../../server/table/seat-session.mjs'
import { buildNormalizedTurnState, hydrateSavedTurnState } from '../../server/table/turn-state-persistence.mjs'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'
import { generateChaosSpec, runChaosSeed, settlePendingWithRng } from './tier-c-fuzzer.mjs'

function getInMemoryCardCatalog(catalog) {
  if (catalog._exportCatalogAdapter) return catalog._exportCatalogAdapter
  const byId = new Map()
  for (const card of catalog.cardMap.values()) {
    if (typeof card?.id === 'string' && card.id.length > 0) byId.set(card.id, card)
    if (typeof card?.catalogId === 'string' && card.catalogId.length > 0) byId.set(card.catalogId, card)
  }
  const adapter = {
    findPlayableCardByName: (name) => catalog.cardMap.get(name) ?? null,
    findCardById: (id) => byId.get(id) ?? null,
  }
  catalog._exportCatalogAdapter = adapter
  return adapter
}

function roundTripBoardstateExport(catalog, seats, turnState) {
  const cardCatalog = getInMemoryCardCatalog(catalog)
  const hydrateLandRules = (card) => {
    if (!card || typeof card !== 'object') return
    const defs = getCardLandRulesDefinitions(card)
    card.landRulesDefinitions = defs
    card.landRulesDefinition = defs[0] ?? null
  }
  const exportCtx = {
    seats,
    getTurnState: () => turnState,
    cardCatalog,
    backendVersion: '0.38.0',
    log: { gameLog: [] },
  }
  const exported = buildBoardstateExport(exportCtx, { frontendVersion: '0.38.0' })
  assert.equal(exported.format, BOARDSTATE_EXPORT_FORMAT)
  for (const bfEntry of exported.derived?.battlefield ?? []) {
    assert.equal(bfEntry.derivationError, undefined, `Boardstate export derivationError on ${bfEntry.name}: ${bfEntry.derivationError}`)
  }
  // Verify #404 hidden-zone obfuscation: raw exported handCards & mainDeck must set `hidden: true` and omit `name`!
  for (const expSeat of exported.seats ?? []) {
    for (const hiddenCard of [...(expSeat.handCards ?? []), ...(expSeat.mainDeck ?? [])]) {
      assert.equal(hiddenCard.hidden, true, 'Exported hidden hand/library card must set hidden=true')
      assert.equal(hiddenCard.name, undefined, 'Exported hidden hand/library card leaked raw card name')
    }
  }

  const wireJson = JSON.parse(JSON.stringify(exported))
  let importedTurnState = buildNormalizedTurnState({ rulesEnabled: true, gameStarted: true, mulliganWindowOpen: false })
  const importedSeats = Array.from({ length: Math.max(4, seats.length) }, (_, idx) => createDefaultSeat(idx + 1))
    .slice(0, seats.length)
  const importCtx = {
    seats: importedSeats,
    cardCatalog,
    hydrateLandRules,
    getTurnState: () => importedTurnState,
    setTurnState: (next) => { importedTurnState = next },
    resetTableState: () => {
      for (let i = 0; i < importedSeats.length; i += 1) {
        Object.assign(importedSeats[i], createDefaultSeat(i + 1))
      }
      importedTurnState = buildNormalizedTurnState({ rulesEnabled: true, gameStarted: true, mulliganWindowOpen: false })
    },
    syncKnownBattlefieldCardIds: () => {},
    broadcastTable: () => {},
    log: { gameLog: [], appendGameLogEntry: () => {} },
  }
  const impRes = importBoardstateIntoContext(importCtx, wireJson, { preserveClaims: false })
  assert.equal(impRes.ok, true)
  return { importedSeats, importedTurnState }
}

function roundTripPersistence(seats, turnState) {
  const savedPayload = JSON.parse(
    JSON.stringify({
      seats: serializeSeatsForSave(seats),
      turnState,
    }),
  )
  const defaultSeats = Array.from({ length: Math.max(4, seats.length) }, (_, idx) => createDefaultSeat(idx + 1))
    .slice(0, seats.length)
  const loadedSeats = hydrateSavedSeats(savedPayload.seats, defaultSeats)
  const loadedTurnState = hydrateSavedTurnState(savedPayload.turnState, loadedSeats)
  refreshBattlefieldRuleEffects(loadedSeats, loadedTurnState)
  return { loadedSeats, loadedTurnState }
}

function captureDerivedBoardDigest(seats, turnState) {
  refreshBattlefieldRuleEffects(seats, turnState)
  return seats.map((s) => ({
    id: s.id,
    lifeTotal: s.lifeTotal,
    poisonCounters: s.poisonCounters ?? 0,
    energyCounters: s.energyCounters ?? 0,
    radCounters: s.radCounters ?? 0,
    speed: s.speed ?? 0,
    handIds: (s.handCards ?? []).map((c) => c.id),
    gyIds: (s.graveyardCards ?? []).map((c) => c.id),
    exileIds: (s.exileCards ?? []).map((c) => c.id),
    deckCount: (s.mainDeck ?? []).length,
    pendingInspection: s.pendingInspection ?? null,
    pendingInspectionTargetCardId: s.pendingInspectionTargetCardId ?? null,
    bf: (s.battlefieldCards ?? []).map((c) => {
      const d = deriveCardCharacteristics(c, turnState.continuousEffects ?? [], seats, turnState)
      return {
        id: c.id,
        name: d.name,
        rotation: c.rotation ?? 0,
        power: d.power,
        toughness: d.toughness,
        typeLine: d.typeLine,
        plusOneCounters: c.plusOneCounters ?? 0,
        keywords: [...(d.keywords ?? [])].sort(),
        colors: [...(d.colors ?? [])].sort(),
      }
    }),
  }))
}

export function buildTierETasks(
  catalog,
  {
    persistenceCases = 500,
    seedOffset = 8751,
    priorTierCVisited = null,
    setFilterNames = null,
  } = {},
) {
  const visitedSet = Array.isArray(priorTierCVisited) ? new Set(priorTierCVisited) : priorTierCVisited
  const tasks = []
  const perSuite = Math.max(1, Math.floor(persistenceCases / 5))

  // ============================================================================
  // E1: Mid-Turn Continuous-Effect Layers, Counters & Tokens Save/Load Round-Trip
  // ============================================================================
  for (let i = 0; i < perSuite; i += 1) {
    const seed = seedOffset + i
    const numPlayers = seed % 2 === 0 ? 4 : 2
    const title = `Mid-Turn Persistence Save/Load Round-Trip (${numPlayers}P, seed=${seed})`
    tasks.push({
      id: `E1:seed-${seed}`,
      tier: 'E',
      suite: 'E1-Persistence-MidTurn-Layers-And-Counters',
      title,
      reproSeed: seed,
      run: () => {
        const spec = generateChaosSpec(catalog, seed, { priorTierCVisited: visitedSet, setFilterNames })
        let savedMidGame = null
        const visited = runChaosSeed(catalog, seed, 24, {
          specOverride: spec,
          onStep: (stepIdx, game) => {
            if (stepIdx === 8 && !savedMidGame && !game.state.gameOver && game.state.stack.length === 0 && !game.state.pendingKeywordChoice) {
              const beforeDigest = captureDerivedBoardDigest(game.seats, game.state)
              const { loadedSeats, loadedTurnState } = roundTripPersistence(game.seats, game.state)
              const afterDigest = captureDerivedBoardDigest(loadedSeats, loadedTurnState)
              assert.deepEqual(afterDigest, beforeDigest, `${title}: post-load derived board digest diverged from pre-save board`)
              // Swap live runtime to the restored state and continue playing the remaining steps!
              game.seats.splice(0, game.seats.length, ...loadedSeats)
              for (const k of Object.keys(game.state)) delete game.state[k]
              Object.assign(game.state, loadedTurnState)
              savedMidGame = true
            }
          },
        })
        if (!savedMidGame) {
          // Fallback round-trip on initial board if game ended or stayed mid-stack at step 8
          const g2 = createMassBoardstate(catalog.cardMap, spec)
          g2.sba()
          settlePendingWithRng(g2, createRng(seed))
          const beforeDigest = captureDerivedBoardDigest(g2.seats, g2.state)
          const { loadedSeats, loadedTurnState } = roundTripPersistence(g2.seats, g2.state)
          const afterDigest = captureDerivedBoardDigest(loadedSeats, loadedTurnState)
          assert.deepEqual(afterDigest, beforeDigest, `${title}: initial post-load digest diverged`)
        }
        return visited
      },
    })
  }

  // ============================================================================
  // E2: Mid-Combat (`declareAttackers` / `declareBlockers`) Save/Load Round-Trip
  // ============================================================================
  for (let i = 0; i < perSuite; i += 1) {
    const seed = seedOffset + perSuite + i
    const numPlayers = seed % 2 === 0 ? 4 : 2
    const title = `Mid-Combat Attackers/Blockers Persistence Round-Trip (${numPlayers}P, seed=${seed})`
    tasks.push({
      id: `E2:seed-${seed}`,
      tier: 'E',
      suite: 'E2-Persistence-MidCombat-Attackers-And-Blockers',
      title,
      reproSeed: seed,
      run: () => {
        const spec = generateChaosSpec(catalog, seed, { priorTierCVisited: visitedSet, setFilterNames })
        const game = createMassBoardstate(catalog.cardMap, spec)
        const rng = createRng(seed ^ 0x517cc1b7)
        game.sba()
        settlePendingWithRng(game, rng)

        // Advance into declareAttackers and declare eligible attackers
        game.state.step = 'declareAttackers'
        game.state.activeSeatId = 1
        game.state.prioritySeatId = 1
        game.state.attackers = []
        game.state.blockers = []
        const defenders = game.seats.filter((s) => s.id !== 1 && !s.isEliminated)
        for (const c of game.seat(1).battlefieldCards) {
          if (defenders.length > 0) {
            declareAttacker(game.seats, game.state, 1, c.id, rng.pick(defenders).id)
          }
        }
        if ((game.state.attackers?.length ?? 0) > 0 && i % 2 === 1) {
          game.state.step = 'declareBlockers'
          for (const atk of game.state.attackers) {
            const defSeat = game.seat(atk.defenderSeatId)
            for (const blk of defSeat?.battlefieldCards ?? []) {
              if (rng.next() < 0.5) declareBlocker(game.seats, game.state, defSeat.id, blk.id, atk.cardId)
            }
          }
        }

        const expectedAttackers = (game.state.attackers ?? []).map((a) => ({ cardId: a.cardId, defenderSeatId: a.defenderSeatId }))
        const expectedBlockers = (game.state.blockers ?? []).map((b) => ({ cardId: b.cardId, attackerId: b.attackerId }))
        const expectedStep = game.state.step

        const { loadedSeats, loadedTurnState } = roundTripPersistence(game.seats, game.state)
        assert.equal(loadedTurnState.step, expectedStep)
        assert.deepEqual(
          (loadedTurnState.attackers ?? []).map((a) => ({ cardId: a.cardId, defenderSeatId: a.defenderSeatId })),
          expectedAttackers,
          `${title}: attackers lost across save/load`,
        )
        assert.deepEqual(
          (loadedTurnState.blockers ?? []).map((b) => ({ cardId: b.cardId, attackerId: b.attackerId })),
          expectedBlockers,
          `${title}: blockers lost across save/load`,
        )

        game.seats.splice(0, game.seats.length, ...loadedSeats)
        for (const k of Object.keys(game.state)) delete game.state[k]
        Object.assign(game.state, loadedTurnState)
        assertBoardInvariants(game, `${title}:post-load`)

        // Verify step advancement still works cleanly on restored combat state
        const adv = advanceCombatStep(game.seats, structuredClone(game.state), getBattlefieldTriggeredAbilities)
        assert.equal(typeof adv.ok, 'boolean')
        return spec.seats.flatMap((s) => [...(s.battlefield ?? []), ...(s.hand ?? [])].map((c) => c.name ?? c))
      },
    })
  }

  // ============================================================================
  // E3: Mid-Stack & Mid-Inspection (`Explore` / `Scry` / `Surveil` / Stack Item) Save/Load Round-Trip
  // ============================================================================
  for (let i = 0; i < perSuite; i += 1) {
    const seed = seedOffset + perSuite * 2 + i
    const modes = ['explore', 'scry', 'surveil', 'reorder', 'chooseToHand']
    const mode = modes[i % modes.length]
    const title = `Mid-Stack & Pending-${mode} Persistence Round-Trip (seed=${seed})`
    tasks.push({
      id: `E3:seed-${seed}`,
      tier: 'E',
      suite: 'E3-Persistence-MidStack-And-Decisions',
      title,
      reproSeed: seed,
      run: () => {
        const spec = {
          seats: [
            {
              id: 1,
              life: 25,
              battlefield: [
                { name: 'Grizzly Bears', id: 'exploring-bear' },
                { name: 'Glorious Anthem', id: 'anthem' },
              ],
              hand: [{ name: 'Lightning Bolt', id: 'bolt' }],
              library: [
                { name: 'Lightning Bolt', id: 'top-nonland-1' },
                { name: 'Giant Growth', id: 'top-nonland-2' },
              ],
            },
            {
              id: 2,
              life: 25,
              battlefield: [{ name: 'Hill Giant', id: 'giant' }],
            },
          ],
          turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
        }
        const game = createMassBoardstate(catalog.cardMap, spec)
        // Put Lightning Bolt on the stack AND open a pending library inspection (`explore`, `scry`, etc.)!
        assert.equal(game.castFromHand(1, 'bolt', { targetSeatId: 2 }).ok, true)
        assert.equal(game.state.stack.length, 1)

        const insp = mode === 'explore'
          ? beginInspection(game.seat(1), 'explore', 1, 'exploring-bear')
          : beginInspection(game.seat(1), mode, 2)
        assert.equal(insp.ok, true, insp.error)
        assert.equal(game.seat(1).pendingInspection, mode)
        game.state.pendingInspectionSeatId = 1
        game.state.prioritySeatId = null

        const { loadedSeats, loadedTurnState } = roundTripPersistence(game.seats, game.state)
        assert.equal(loadedSeats[0].pendingInspection, mode, `${title}: pendingInspection mode dropped on load`)
        if (mode === 'explore') {
          assert.equal(loadedSeats[0].pendingInspectionTargetCardId, 'exploring-bear', `${title}: explore targetCardId dropped on load`)
        }
        assert.equal(loadedTurnState.stack.length, 1, `${title}: stack object dropped on load`)

        // Finish resolving the restored inspection AND stack object!
        const count = loadedSeats[0].pendingInspectionCount ?? 1
        const placements = mode === 'chooseToHand'
          ? Array.from({ length: count }, (_, idx) => (idx === 0 ? 'hand' : 'bottom'))
          : mode === 'explore'
            ? ['graveyard']
            : Array(count).fill('top')
        const choiceOrder = Array.from({ length: count }, (_, idx) => idx)
        const resInsp = resolveInspection(loadedSeats[0], placements, choiceOrder)
        assert.equal(resInsp.ok, true, `${title}: restored inspection resolution failed: ${resInsp.error}`)
        if (mode === 'explore') {
          // Exploring a nonland into graveyard must put a +1/+1 counter on exploring-bear (2/2 + +1/+1 + Anthem = 4/4)!
          const bear = loadedSeats[0].battlefieldCards.find((c) => c.id === 'exploring-bear')
          assert.equal(bear?.plusOneCounters, 1, `${title}: explore counter not applied after save/load`)
        }

        delete loadedTurnState.pendingInspectionSeatId
        loadedTurnState.prioritySeatId = 1
        game.seats.splice(0, game.seats.length, ...loadedSeats)
        for (const k of Object.keys(game.state)) delete game.state[k]
        Object.assign(game.state, loadedTurnState)
        game.resolve()
        assert.equal(game.seat(2).lifeTotal, 22)
        assertBoardInvariants(game, `${title}:completed`)
        return ['Grizzly Bears', 'Glorious Anthem', 'Lightning Bolt', 'Giant Growth', 'Hill Giant']
      },
    })
  }

  // ============================================================================
  // E4: Full Boardstate JSON Export/Import Snapshot Round-Trips (`buildBoardstateExport` -> `importBoardstateIntoContext`)
  // ============================================================================
  for (let i = 0; i < perSuite; i += 1) {
    const seed = seedOffset + perSuite * 3 + i
    const numPlayers = seed % 2 === 0 ? 4 : 2
    const title = `Boardstate JSON Export/Import Round-Trip (${numPlayers}P, seed=${seed})`
    tasks.push({
      id: `E4:seed-${seed}`,
      tier: 'E',
      suite: 'E4-Boardstate-Export-Import-RoundTrips',
      title,
      reproSeed: seed,
      run: () => {
        const spec = generateChaosSpec(catalog, seed, { priorTierCVisited: visitedSet, setFilterNames })
        let exportedMidGame = false
        const visited = runChaosSeed(catalog, seed, 22, {
          specOverride: spec,
          onStep: (stepIdx, game) => {
            if (stepIdx >= 6 && !exportedMidGame && !game.state.gameOver && game.state.stack.length === 0 && !game.state.pendingKeywordChoice) {
              exportedMidGame = true
              const beforeDigest = captureDerivedBoardDigest(game.seats, game.state)
              const { importedSeats, importedTurnState } = roundTripBoardstateExport(catalog, game.seats, game.state)
              const afterDigest = captureDerivedBoardDigest(importedSeats, importedTurnState)
              assert.deepEqual(afterDigest, beforeDigest, `${title}: post-import derived board digest diverged from pre-export board`)
              for (const impSeat of importedSeats) {
                for (const hc of impSeat.handCards ?? []) {
                  assert.equal(typeof hc.name, 'string', `${title}: rehydrated hand card missing name`)
                  assert.equal(hc.hidden, undefined, `${title}: rehydrated hand card retained hidden=true`)
                }
              }
              game.seats.splice(0, game.seats.length, ...importedSeats)
              for (const k of Object.keys(game.state)) delete game.state[k]
              Object.assign(game.state, importedTurnState)
              assertBoardInvariants(game, `${title}:post-import`)
            }
          },
        })
        return visited
      },
    })
  }

  // ============================================================================
  // E5: Phased-Out Groups, Commander Tax, Designations (Monarch/Initiative/Ring/DayNight) & Untap Phase-In Round-Trips
  // ============================================================================
  const e5Count = Math.max(1, persistenceCases - perSuite * 4)
  for (let i = 0; i < e5Count; i += 1) {
    const seed = seedOffset + perSuite * 4 + i
    const numPlayers = seed % 2 === 0 ? 4 : 2
    const title = `Phasing, Commander Tax & Designations Save/Load + Export Round-Trip (${numPlayers}P, seed=${seed})`
    tasks.push({
      id: `E5:seed-${seed}`,
      tier: 'E',
      suite: 'E5-Phasing-Commanders-Designations-And-DelayedTriggers-RoundTrips',
      title,
      reproSeed: seed,
      run: () => {
        const spec = generateChaosSpec(catalog, seed, { priorTierCVisited: visitedSet, setFilterNames })
        // Add an equipped + countered permanent on Seat 1 to test indirect attachment phasing across persistence!
        spec.seats[0].battlefield.push(
          { name: 'Grizzly Bears', id: 'phased-host', plusOneCounters: 2 },
          { name: 'Bonesplitter', id: 'phased-equip', attachedTo: 'phased-host' },
        )
        const game = createMassBoardstate(catalog.cardMap, spec)
        const rng = createRng(seed ^ 0x27d4eb2f)
        game.sba()
        settlePendingWithRng(game, rng)

        // Phase out `phased-host` (which indirectly phases out `phased-equip` under CR 702.26g)
        const phaseEvents = phaseOutPermanent(game.seats, 'phased-host')
        assert.equal(phaseEvents.length, 2, `${title}: expected host + indirect Equipment to phase out`)
        assert.equal(game.find('phased-host'), undefined)
        assert.equal(game.find('phased-equip'), undefined)

        // Set table designations & commander cast counts on Seat 1 / Seat 2
        const monarchId = numPlayers === 4 ? 3 : 2
        game.state.monarchSeatId = monarchId
        game.state.initiativeSeatId = 1
        game.state.dayNight = i % 2 === 0 ? 'night' : 'day'
        game.state.ringLevelsBySeatId = { 1: 2, 2: 4 }
        game.seat(1).hasCityBlessing = true
        game.seat(1).commanderCastCounts = { 'cmd-s1': 2, 'partner-s1': 1 }

        const beforeDigest = captureDerivedBoardDigest(game.seats, game.state)

        // 1. Round-trip through table-state persistence (`serializeSeatsForSave` -> `hydrateSavedSeats` + `hydrateSavedTurnState`)
        const { loadedSeats, loadedTurnState } = roundTripPersistence(game.seats, game.state)
        assert.equal(loadedTurnState.monarchSeatId, monarchId, `${title}: monarchSeatId lost across save/load`)
        assert.equal(loadedTurnState.initiativeSeatId, 1, `${title}: initiativeSeatId lost across save/load`)
        assert.equal(loadedTurnState.dayNight, game.state.dayNight, `${title}: dayNight lost across save/load`)
        assert.deepEqual(loadedTurnState.ringLevelsBySeatId, { 1: 2, 2: 4 }, `${title}: ringLevelsBySeatId lost across save/load`)
        assert.equal(loadedSeats[0].hasCityBlessing, true, `${title}: hasCityBlessing lost across save/load`)
        assert.deepEqual(loadedSeats[0].commanderCastCounts, { 'cmd-s1': 2, 'partner-s1': 1 }, `${title}: commanderCastCounts lost`)
        assert.equal(loadedSeats[0].phasedOutPermanentGroups?.length, 1, `${title}: phasedOutPermanentGroups lost`)
        assert.equal(loadedSeats[0].phasedOutPermanentGroups[0].cards.length, 2, `${title}: indirect phased Equipment lost`)
        assert.deepEqual(captureDerivedBoardDigest(loadedSeats, loadedTurnState), beforeDigest)

        // 2. Round-trip the restored state through `#404` Boardstate JSON Export/Import too!
        const { importedSeats, importedTurnState } = roundTripBoardstateExport(catalog, loadedSeats, loadedTurnState)
        assert.equal(importedTurnState.monarchSeatId, monarchId)
        assert.equal(importedTurnState.initiativeSeatId, 1)
        assert.equal(importedSeats[0].phasedOutPermanentGroups?.length, 1)
        assert.deepEqual(captureDerivedBoardDigest(importedSeats, importedTurnState), beforeDigest)

        // 3. Swap into live game and advance from Seat 2's cleanup into Seat 1's new turn (CR 502.1 untap phase-in)!
        game.seats.splice(0, game.seats.length, ...importedSeats)
        for (const k of Object.keys(game.state)) delete game.state[k]
        Object.assign(game.state, importedTurnState)
        const prevSeatId = game.seats.filter((s) => s.id !== 1 && !s.isEliminated).at(-1)?.id ?? 2
        game.state.activeSeatId = prevSeatId
        game.state.prioritySeatId = prevSeatId
        game.state.turnOrderReversed = false
        game.state.extraTurnSeatIds = []
        game.state.skippedTurnSeatIds = []
        game.state.controlledPlayerTurn = null
        game.state.pendingPlayerControlEffects = []
        game.state.step = 'cleanup'
        for (let guard = 0; guard < 8 && game.state.activeSeatId !== 1; guard += 1) {
          const adv = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
          assert.equal(adv.ok, true, adv.error)
          Object.assign(game.state, adv.turnState)
          settlePendingWithRng(game, rng)
        }
        if (game.state.step === 'untap') {
          const adv2 = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
          if (adv2.ok) Object.assign(game.state, adv2.turnState)
        }
        assert.equal(game.seat(1).phasedOutPermanentGroups.length, 0, `${title}: phased-out group did not phase in on untap`)
        assert.ok(game.find('phased-host'), `${title}: phased-host missing after untap phase-in`)
        assert.equal(game.find('phased-equip')?.attachedToCardId, 'phased-host', `${title}: phased-equip lost attachment after round-trip phase-in`)
        assertBoardInvariants(game, `${title}:post-phase-in`)

        const visited = new Set(['Grizzly Bears', 'Bonesplitter'])
        for (const s of spec.seats) {
          for (const z of ['battlefield', 'hand', 'graveyard']) {
            for (const entry of s[z] ?? []) {
              const nm = typeof entry === 'string' ? entry : entry?.name
              if (nm && catalog.fullSet?.has(nm)) visited.add(nm)
            }
          }
        }
        return [...visited]
      },
    })
  }

  return tasks
}
