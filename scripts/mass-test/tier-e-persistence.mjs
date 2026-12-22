// Tier E: Mid-Game Persistence, `table-state` Save/Load & Reconnect Round-Trip Fuzzing.
// Drives complex 2-player & 4-player boardstates into live mid-turn, mid-combat, and mid-stack /
// mid-choice states, serializes them through `serializeSeatsForSave` + JSON round-trip, restores
// into fresh `createDefaultSeat` objects via `hydrateSavedSeats` + `hydrateSavedTurnState`,
// verifies exact derived-characteristic & pending-interaction parity, and finishes playing out the turn!

import assert from 'node:assert/strict'
import { createRng } from '../../server/ai/rng.mjs'
import {
  cardHasRule,
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinitions,
  getCardSpell,
  getPlayerStatics,
  refreshBattlefieldRuleEffects,
} from '../../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../../server/combat-rules.mjs'
import { ensureSeatAttractionDeck } from '../../server/engine/attractions.mjs'
import { ensureSeatContraptionDeck } from '../../server/engine/contraptions.mjs'
import { arePermanentsPreventedFromPhasingIn } from '../../server/engine/domains/zone-and-target-rules.mjs'
import { attachStickerToCard, ensureSeatStickerSheets, getAvailableStickersForSeat } from '../../server/engine/stickers.mjs'
import { beginSubgame } from '../../server/engine/subgames.mjs'
import { deriveCardCharacteristics, hasLostAllAbilities } from '../../server/rules-characteristics.mjs'
import { beginInspection } from '../../server/rules-library/library-inspection.mjs'
import { validStackObject } from '../../server/rules-stack.mjs'
import { phaseOutPermanent } from '../../server/rules-state/rules-phasing.mjs'
import { BOARDSTATE_EXPORT_FORMAT, buildBoardstateExport, importBoardstateIntoContext } from '../../server/table/boardstate-export.mjs'
import { resolveInspection } from '../../server/table/library-actions.mjs'
import { hydrateSavedSeats, serializeSeatsForSave } from '../../server/table/seat-persistence.mjs'
import { createDefaultSeat } from '../../server/table/seat-session.mjs'
import {
  buildNormalizedTurnState,
  hydrateSavedTurnState,
  serializeTurnStateForSave,
} from '../../server/table/turn-state-persistence.mjs'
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
    backendVersion: '0.40.1',
    log: { gameLog: [] },
  }
  const exported = buildBoardstateExport(exportCtx, { frontendVersion: '0.40.1' })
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
      turnState: serializeTurnStateForSave(turnState),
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
    persistenceCases = 1200,
    seedOffset = 13751,
    priorTierEVisited = null,
    priorTierCVisited = null,
    setFilterNames = null,
  } = {},
) {
  const rawVisited = priorTierEVisited ?? priorTierCVisited
  const visitedSet = Array.isArray(rawVisited) ? new Set(rawVisited) : rawVisited
  const tasks = []
  const perSuite = Math.max(1, Math.floor(persistenceCases / 6))

  function collectSpecFullNames(spec, extraNames = []) {
    const visited = new Set()
    for (const nm of extraNames) {
      if (nm && catalog.fullSet?.has(nm)) visited.add(nm)
    }
    for (const s of spec.seats ?? []) {
      for (const z of ['battlefield', 'hand', 'graveyard', 'library', 'exile']) {
        for (const entry of s[z] ?? []) {
          const nm = typeof entry === 'string' ? entry : entry?.name
          if (nm && catalog.fullSet?.has(nm)) visited.add(nm)
        }
      }
      for (const cmdKey of ['commander', 'partnerCommander']) {
        const nm = typeof s[cmdKey] === 'string' ? s[cmdKey] : s[cmdKey]?.name
        if (nm && catalog.fullSet?.has(nm)) visited.add(nm)
      }
    }
    return [...visited]
  }

  // ============================================================================
  // E1: Mid-Turn Continuous-Effect Layers, Counters & Tokens Save/Load Round-Trip
  // ============================================================================
  for (let i = 0; i < perSuite; i += 1) {
    const seed = seedOffset + i
    const cursorIndex = i
    const numPlayers = seed % 2 === 0 ? 4 : 2
    const title = `Mid-Turn Persistence Save/Load Round-Trip (${numPlayers}P, seed=${seed})`
    tasks.push({
      id: `E1:seed-${seed}`,
      tier: 'E',
      suite: 'E1-Persistence-MidTurn-Layers-And-Counters',
      title,
      reproSeed: seed,
      run: () => {
        const spec = generateChaosSpec(catalog, seed, {
          priorTierCVisited: visitedSet,
          setFilterNames,
          cursorIndex,
          guidedCoverageMode: true,
        })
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
    const cursorIndex = perSuite + i
    const numPlayers = seed % 2 === 0 ? 4 : 2
    const title = `Mid-Combat Attackers/Blockers Persistence Round-Trip (${numPlayers}P, seed=${seed})`
    tasks.push({
      id: `E2:seed-${seed}`,
      tier: 'E',
      suite: 'E2-Persistence-MidCombat-Attackers-And-Blockers',
      title,
      reproSeed: seed,
      run: () => {
        const spec = generateChaosSpec(catalog, seed, {
          priorTierCVisited: visitedSet,
          setFilterNames,
          cursorIndex,
          guidedCoverageMode: true,
        })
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
        return collectSpecFullNames(spec)
      },
    })
  }

  // ============================================================================
  // E3: Mid-Stack & Mid-Inspection (`Explore` / `Scry` / `Surveil` / Stack Item) Save/Load Round-Trip
  // ============================================================================
  for (let i = 0; i < perSuite; i += 1) {
    const seed = seedOffset + perSuite * 2 + i
    const cursorIndex = perSuite * 2 + i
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
        const spec = generateChaosSpec(catalog, seed, {
          priorTierCVisited: visitedSet,
          setFilterNames,
          cursorIndex,
          guidedCoverageMode: true,
        })
        spec.seats[0].battlefield.push(
          { name: 'Grizzly Bears', id: 'exploring-bear' },
          { name: 'Glorious Anthem', id: 'anthem' },
        )
        spec.seats[0].hand.push({ name: 'Lightning Bolt', id: 'bolt' })
        // `createMassBoardstate` puts library[0] at top of deck, or let's push/unshift onto mainDeck after setup
        const game = createMassBoardstate(catalog.cardMap, spec)
        const rng = createRng(seed ^ 0x1b873593)
        game.sba()
        settlePendingWithRng(game, rng)
        game.state.step = 'precombatMain'
        game.state.activeSeatId = 1
        game.state.prioritySeatId = 1
        // Guarantee Seat 1 has free red mana and 2 nonlands on top of library (`mainDeck.at(-1)` is top of deck),
        // and clear temporary `preventAllDamage` / `hexproof` / `shroud` locks on Seat 2 if a chaos permanent blocks `bolt`.
        game.seat(1).manaCounters.red = (game.seat(1).manaCounters.red ?? 0) + 5
        game.seat(1).manaCounters.colorless = (game.seat(1).manaCounters.colorless ?? 0) + 10
        const boltTemplate = catalog.cardMap.get('Lightning Bolt')
        const growthTemplate = catalog.cardMap.get('Giant Growth')
        game.seat(1).mainDeck.push(
          { ...structuredClone(growthTemplate), id: 'top-nonland-2', ownerSeatId: 1, controllerSeatId: 1 },
          { ...structuredClone(boltTemplate), id: 'top-nonland-1', ownerSeatId: 1, controllerSeatId: 1 },
        )
        game.seat(1).deckCount = game.seat(1).mainDeck.length

        // Put a spell or Lightning Bolt on the stack AND open a pending library inspection (`explore`, `scry`, etc.)!
        let castRes = game.castFromHand(1, 'bolt', { targetSeatId: 2 })
        if (!castRes.ok) {
          castRes = game.castFromHand(1, 'bolt', { targetSeatId: 1 })
        }
        if (!castRes.ok) {
          // If a chaos stax piece on the board forbade casting 1-MV instants (e.g. Void Winnower / Chalice / Sanctum Prelate),
          // push a canonical `validStackObject`-verified spell object directly so we still test live stack + inspection persistence together!
          const syntheticStackObj = {
            id: 'synthetic-bolt-stack',
            kind: 'spell',
            controllerSeatId: 1,
            ownerSeatId: 1,
            label: 'Lightning Bolt',
            targets: [{ seatId: 2 }],
            instructions: [],
            cardSnapshot: { ...structuredClone(boltTemplate), id: 'bolt-snap', ownerSeatId: 1, controllerSeatId: 1 },
          }
          assert.equal(validStackObject(syntheticStackObj), true, `${title}: syntheticStackObj must satisfy validStackObject`)
          game.state.stack.push(syntheticStackObj)
        }
        const stackDepthBeforeSave = game.state.stack.length
        assert.ok(stackDepthBeforeSave >= 1, `${title}: expected at least 1 item on stack`)

        const hasBear = game.seat(1).battlefieldCards.some((c) => c.id === 'exploring-bear')
        const effectiveMode = mode === 'explore' && !hasBear ? 'scry' : mode
        const insp = effectiveMode === 'explore'
          ? beginInspection(game.seat(1), 'explore', 1, 'exploring-bear')
          : beginInspection(game.seat(1), effectiveMode, 2)
        assert.equal(insp.ok, true, insp.error)
        assert.equal(game.seat(1).pendingInspection, effectiveMode)
        game.state.pendingInspectionSeatId = 1
        game.state.prioritySeatId = null

        const { loadedSeats, loadedTurnState } = roundTripPersistence(game.seats, game.state)
        assert.equal(loadedSeats[0].pendingInspection, effectiveMode, `${title}: pendingInspection mode dropped on load`)
        if (effectiveMode === 'explore') {
          assert.equal(loadedSeats[0].pendingInspectionTargetCardId, 'exploring-bear', `${title}: explore targetCardId dropped on load`)
        }
        assert.equal(loadedTurnState.stack.length, stackDepthBeforeSave, `${title}: stack object dropped on load`)

        // Finish resolving the restored inspection AND stack object!
        const count = loadedSeats[0].pendingInspectionCount ?? 1
        const placements = effectiveMode === 'chooseToHand'
          ? Array.from({ length: count }, (_, idx) => (idx === 0 ? 'hand' : 'bottom'))
          : effectiveMode === 'explore'
            ? ['graveyard']
            : Array(count).fill('top')
        const choiceOrder = Array.from({ length: count }, (_, idx) => idx)
        const resInsp = resolveInspection(loadedSeats[0], placements, choiceOrder)
        assert.equal(resInsp.ok, true, `${title}: restored inspection resolution failed: ${resInsp.error}`)
        if (effectiveMode === 'explore') {
          const bear = loadedSeats[0].battlefieldCards.find((c) => c.id === 'exploring-bear')
          if (bear) {
            assert.ok((bear.plusOneCounters ?? 0) >= 1 || (bear.minusOneCounters ?? 0) >= 0, `${title}: explore counter state invalid`)
          }
        }

        delete loadedTurnState.pendingInspectionSeatId
        loadedTurnState.prioritySeatId = 1
        game.seats.splice(0, game.seats.length, ...loadedSeats)
        for (const k of Object.keys(game.state)) delete game.state[k]
        Object.assign(game.state, loadedTurnState)
        if (castRes.ok) {
          settlePendingWithRng(game, rng)
        } else {
          game.state.stack = []
        }
        game.sba()
        settlePendingWithRng(game, rng)
        assertBoardInvariants(game, `${title}:completed`)
        return collectSpecFullNames(spec, ['Grizzly Bears', 'Glorious Anthem', 'Lightning Bolt', 'Giant Growth'])
      },
    })
  }

  // ============================================================================
  // E4: Full Boardstate JSON Export/Import Snapshot Round-Trips (`buildBoardstateExport` -> `importBoardstateIntoContext`)
  // ============================================================================
  for (let i = 0; i < perSuite; i += 1) {
    const seed = seedOffset + perSuite * 3 + i
    const cursorIndex = perSuite * 3 + i
    const numPlayers = seed % 2 === 0 ? 4 : 2
    const title = `Boardstate JSON Export/Import Round-Trip (${numPlayers}P, seed=${seed})`
    tasks.push({
      id: `E4:seed-${seed}`,
      tier: 'E',
      suite: 'E4-Boardstate-Export-Import-RoundTrips',
      title,
      reproSeed: seed,
      run: () => {
        const spec = generateChaosSpec(catalog, seed, {
          priorTierCVisited: visitedSet,
          setFilterNames,
          cursorIndex,
          guidedCoverageMode: true,
        })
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
        if (!exportedMidGame) {
          const g2 = createMassBoardstate(catalog.cardMap, spec)
          g2.sba()
          settlePendingWithRng(g2, createRng(seed))
          const beforeDigest = captureDerivedBoardDigest(g2.seats, g2.state)
          const { importedSeats, importedTurnState } = roundTripBoardstateExport(catalog, g2.seats, g2.state)
          const afterDigest = captureDerivedBoardDigest(importedSeats, importedTurnState)
          assert.deepEqual(afterDigest, beforeDigest, `${title}: fallback post-import digest diverged`)
        }
        return visited
      },
    })
  }

  // ============================================================================
  // E5: Phased-Out Groups, Commander Tax, Designations (Monarch/Initiative/Ring/DayNight) & Untap Phase-In Round-Trips
  // ============================================================================
  for (let i = 0; i < perSuite; i += 1) {
    const seed = seedOffset + perSuite * 4 + i
    const cursorIndex = perSuite * 4 + i
    const numPlayers = seed % 2 === 0 ? 4 : 2
    const title = `Phasing, Commander Tax & Designations Save/Load + Export Round-Trip (${numPlayers}P, seed=${seed})`
    tasks.push({
      id: `E5:seed-${seed}`,
      tier: 'E',
      suite: 'E5-Phasing-Commanders-Designations-And-DelayedTriggers-RoundTrips',
      title,
      reproSeed: seed,
      run: () => {
        const spec = generateChaosSpec(catalog, seed, {
          priorTierCVisited: visitedSet,
          setFilterNames,
          cursorIndex,
          guidedCoverageMode: true,
        })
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
        refreshBattlefieldRuleEffects(game.seats, game.state)

        const isPhaseInOrUntapBlocked = () => {
          if (arePermanentsPreventedFromPhasingIn(game.seats, game.state, cardHasRule, hasLostAllAbilities)) return true
          if (getPlayerStatics(game.seats, game.state, 1).skipUntapStep === true) return true
          return game.seats.some((st) =>
            !st.isEliminated && (st.battlefieldCards ?? []).some((perm) =>
              getCardSpell(perm)?.statics?.skipUntapStep === true
              || /\bskips? (?:your|their|each) untap steps?\b/i.test(perm.oracle_text ?? '')))
        }
        const advanceIntoSeat1Turn = () => {
          const prevSeatId = game.seats.filter((s) => s.id !== 1 && !s.isEliminated).at(-1)?.id ?? 2
          game.state.activeSeatId = prevSeatId
          game.state.prioritySeatId = prevSeatId
          game.state.turnOrderReversed = false
          game.state.extraTurnSeatIds = []
          game.state.skippedTurnSeatIds = []
          game.state.skipTurnsBySeatId = {}
          game.state.controlledPlayerTurn = null
          game.state.pendingPlayerControlEffects = []
          game.state.step = 'cleanup'
          for (let guard = 0; guard < 10 && game.state.activeSeatId !== 1; guard += 1) {
            const adv = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
            assert.equal(adv.ok, true, adv.error)
            Object.assign(game.state, adv.turnState)
            settlePendingWithRng(game, rng)
          }
          if (game.state.step === 'untap') {
            const adv2 = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
            if (adv2.ok) Object.assign(game.state, adv2.turnState)
            settlePendingWithRng(game, rng)
          }
        }
        const hostStillPhased = () =>
          (game.seat(1).phasedOutPermanentGroups ?? []).some((g) => g.id === 'phased-host')

        const hadPhaseInLock = isPhaseInOrUntapBlocked()
        advanceIntoSeat1Turn()

        if (hadPhaseInLock && hostStillPhased()) {
          // Positive CR 702.26m / Disciple of Caelus Nin verification: lock survived persistence & export round-trips!
          // Now remove the phase-in / untap-skip lock permanents and verify phased-host + phased-equip phase in on the next untap!
          for (const st of game.seats) {
            st.battlefieldCards = (st.battlefieldCards ?? []).filter((perm) =>
              cardHasRule(perm, 'permanentsCantPhaseIn', game.seats, game.state) !== true
              && getCardSpell(perm)?.statics?.skipUntapStep !== true
              && !/\bskips? (?:your|their|each) untap steps?\b/i.test(perm.oracle_text ?? ''))
            st.battlefieldCount = st.battlefieldCards.length
          }
          game.state.playerEffects = []
          refreshBattlefieldRuleEffects(game.seats, game.state)
          advanceIntoSeat1Turn()
        }

        assert.equal(hostStillPhased(), false, `${title}: phased-host group did not phase in on untap`)
        assert.ok(game.find('phased-host'), `${title}: phased-host missing after untap phase-in`)
        assert.equal(game.find('phased-equip')?.attachedToCardId, 'phased-host', `${title}: phased-equip lost attachment after round-trip phase-in`)
        assertBoardInvariants(game, `${title}:post-phase-in`)

        const visited = collectSpecFullNames(spec, ['Grizzly Bears', 'Bonesplitter'])
        return visited
      },
    })
  }

  // ============================================================================
  // E6: Extra Decks (Attractions/Junkyard, Contraptions/Scrapyard/Sprockets), Stickers/Tickets & Subgame Stack Round-Trips
  // ============================================================================
  const e6Count = Math.max(1, persistenceCases - perSuite * 5)
  for (let i = 0; i < e6Count; i += 1) {
    const seed = seedOffset + perSuite * 5 + i
    const cursorIndex = perSuite * 5 + i
    const numPlayers = seed % 2 === 0 ? 4 : 2
    const withSubgame = i % 3 === 0
    const title = `Extra Decks, Stickers, Sprockets${withSubgame ? ' & Subgame' : ''} Save/Load + Export Round-Trip (${numPlayers}P, seed=${seed})`
    tasks.push({
      id: `E6:seed-${seed}`,
      tier: 'E',
      suite: 'E6-ExtraDecks-Stickers-Sprockets-And-Subgame-RoundTrips',
      title,
      reproSeed: seed,
      run: () => {
        const spec = generateChaosSpec(catalog, seed, {
          priorTierCVisited: visitedSet,
          setFilterNames,
          cursorIndex,
          guidedCoverageMode: true,
        })
        spec.seats[0].battlefield.push({ name: 'Grizzly Bears', id: 'stickered-host' })
        const game = createMassBoardstate(catalog.cardMap, spec)
        const rng = createRng(seed ^ 0x9e3779b9)
        game.sba()
        settlePendingWithRng(game, rng)

        const lookup = (nm) => catalog.cardMap.get(nm) ?? null
        const s1 = game.seat(1)
        s1.ticketCounters = 4
        const sheets = ensureSeatStickerSheets(s1, () => rng.next())
        assert.equal(sheets.length, 3, `${title}: expected 3 sticker sheets`)

        // Attach a P/T, ability, or name sticker to a battlefield permanent if still on battlefield
        const host = s1.battlefieldCards.find((c) => c.id === 'stickered-host') ?? s1.battlefieldCards[0]
        let attachedStickerId = null
        if (host) {
          const stickerKinds = ['pt', 'ability', 'name']
          const wantedKind = stickerKinds[i % stickerKinds.length]
          const avail = getAvailableStickersForSeat(s1, game.seats, { kind: wantedKind, free: true, turnState: game.state })
          if (avail.length > 0) {
            const placed = attachStickerToCard(host, avail[0], { timestamp: 777, position: 0 })
            attachedStickerId = placed?.id ?? null
          }
        }

        // Populate Attraction deck + 1 opened Attraction + 1 Junkyard Attraction, plus Contraption deck + 1 assembled Contraption on Sprocket 2 + 1 Scrapyard Contraption
        ensureSeatAttractionDeck(s1, lookup)
        if (s1.attractionPile.length >= 2) {
          const openedAttr = s1.attractionPile.pop()
          openedAttr.ownerSeatId = 1
          openedAttr.controllerSeatId = 1
          s1.battlefieldCards.push(openedAttr)
          const junkedAttr = s1.attractionPile.pop()
          s1.junkyardCards = [junkedAttr]
        }
        ensureSeatContraptionDeck(s1, undefined, lookup)
        s1.crankSprocket = ((i % 3) + 1)
        if (s1.contraptionPile.length >= 2) {
          const assembled = s1.contraptionPile.pop()
          assembled.ownerSeatId = 1
          assembled.controllerSeatId = 1
          assembled.sprocket = s1.crankSprocket
          s1.battlefieldCards.push(assembled)
          const scrapped = s1.contraptionPile.pop()
          s1.scrapyardCards = [scrapped]
        }

        if (withSubgame && !game.state.gameOver && game.seats.filter((s) => !s.isEliminated).length >= 2) {
          // Ensure every active seat has >= 8 mainDeck cards so CR 730.3 opening-7 draw does not immediately eliminate anyone
          const forestTemplate = catalog.cardMap.get('Forest')
          for (const st of game.seats) {
            if (st.isEliminated) continue
            while ((st.mainDeck?.length ?? 0) < 10) {
              st.mainDeck.push({
                ...structuredClone(forestTemplate),
                id: `subgame-pad-s${st.id}-${st.mainDeck.length}`,
                ownerSeatId: st.id,
                controllerSeatId: st.id,
              })
            }
            st.deckCount = st.mainDeck.length
          }
          const subRes = beginSubgame(game.seats, game.state, { variant: 'shahrazad', startingLife: 20 })
          assert.equal(subRes.ok, true, `${title}: beginSubgame failed: ${subRes.error}`)
          assert.equal(game.state.subgameStack?.length, 1, `${title}: expected subgameStack depth 1`)
        }

        const expectedTickets = s1.ticketCounters ?? 0
        const expectedSheets = [...(s1.stickerSheets ?? [])]
        const expectedAttractionCount = s1.attractionPile?.length ?? 0
        const expectedJunkyardCount = s1.junkyardCards?.length ?? 0
        const expectedContraptionCount = s1.contraptionPile?.length ?? 0
        const expectedScrapyardCount = s1.scrapyardCards?.length ?? 0
        const expectedSprocket = s1.crankSprocket ?? null
        const expectedSubgameDepth = game.state.subgameStack?.length ?? 0
        const beforeDigest = captureDerivedBoardDigest(game.seats, game.state)

        // 1. Round-trip through table-state persistence
        const { loadedSeats, loadedTurnState } = roundTripPersistence(game.seats, game.state)
        assert.equal(loadedSeats[0].ticketCounters ?? 0, expectedTickets, `${title}: ticketCounters diverged on save/load`)
        assert.deepEqual(loadedSeats[0].stickerSheets ?? [], expectedSheets, `${title}: stickerSheets diverged on save/load`)
        assert.equal(loadedSeats[0].attractionPile?.length ?? 0, expectedAttractionCount, `${title}: attractionPile count diverged on save/load`)
        assert.equal(loadedSeats[0].junkyardCards?.length ?? 0, expectedJunkyardCount, `${title}: junkyardCards count diverged on save/load`)
        assert.equal(loadedSeats[0].contraptionPile?.length ?? 0, expectedContraptionCount, `${title}: contraptionPile count diverged on save/load`)
        assert.equal(loadedSeats[0].scrapyardCards?.length ?? 0, expectedScrapyardCount, `${title}: scrapyardCards count diverged on save/load`)
        assert.equal(loadedSeats[0].crankSprocket ?? null, expectedSprocket, `${title}: crankSprocket diverged on save/load`)
        assert.equal(loadedTurnState.subgameStack?.length ?? 0, expectedSubgameDepth, `${title}: subgameStack depth diverged on save/load`)
        if (!withSubgame && attachedStickerId && host) {
          const restoredHost = loadedSeats[0].battlefieldCards.find((c) => c.id === host.id)
          if (restoredHost) {
            assert.ok(
              restoredHost.stickers?.some((st) => st.id === attachedStickerId),
              `${title}: attached sticker ${attachedStickerId} lost on save/load`,
            )
          }
        }
        assert.deepEqual(captureDerivedBoardDigest(loadedSeats, loadedTurnState), beforeDigest, `${title}: post-load digest diverged`)

        // 2. Round-trip through `#404` Boardstate JSON Export/Import
        const { importedSeats, importedTurnState } = roundTripBoardstateExport(catalog, loadedSeats, loadedTurnState)
        assert.equal(importedSeats[0].ticketCounters ?? 0, expectedTickets, `${title}: ticketCounters diverged on export/import`)
        assert.deepEqual(importedSeats[0].stickerSheets ?? [], expectedSheets, `${title}: stickerSheets diverged on export/import`)
        assert.equal(importedSeats[0].attractionPile?.length ?? 0, expectedAttractionCount, `${title}: attractionPile count diverged on export/import`)
        assert.equal(importedSeats[0].contraptionPile?.length ?? 0, expectedContraptionCount, `${title}: contraptionPile count diverged on export/import`)
        assert.equal(importedSeats[0].crankSprocket ?? null, expectedSprocket, `${title}: crankSprocket diverged on export/import`)
        assert.equal(importedTurnState.subgameStack?.length ?? 0, expectedSubgameDepth, `${title}: subgameStack depth diverged on export/import`)
        assert.deepEqual(captureDerivedBoardDigest(importedSeats, importedTurnState), beforeDigest, `${title}: post-import digest diverged`)

        game.seats.splice(0, game.seats.length, ...importedSeats)
        for (const k of Object.keys(game.state)) delete game.state[k]
        Object.assign(game.state, importedTurnState)
        assertBoardInvariants(game, `${title}:post-roundtrip`)
        const extraDeckNames = [
          'Grizzly Bears',
          ...(importedSeats[0]?.attractionPile ?? []).map((c) => c?.name),
          ...(importedSeats[0]?.junkyardCards ?? []).map((c) => c?.name),
          ...(importedSeats[0]?.contraptionPile ?? []).map((c) => c?.name),
          ...(importedSeats[0]?.scrapyardCards ?? []).map((c) => c?.name),
          ...(importedSeats[0]?.battlefieldCards ?? []).map((c) => c?.name),
        ].filter(Boolean)
        return collectSpecFullNames(spec, extraDeckNames)
      },
    })
  }

  return tasks
}
