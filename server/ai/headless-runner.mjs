// Headless AI-vs-AI self-play runner against `server.mjs` over real Socket.IO.
// Exercises two bots using each seat's redacted `table-state` / `turn-state`,
// enforces loop/non-progress guards, and writes replayable bug bundles on failure.

import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createTableServer } from '../../server.mjs'
import { createRng, getCandidateActions } from './bot-core.mjs'
import { hasPendingInteraction } from '../rules-state/pending-interaction.mjs'
import {
  MANDATORY_ACTION_KINDS,
  buildStateFingerprint,
  connectBotSocket,
  emitAck,
  executeActionWithRetries,
  selectBotAction,
} from './socket-bot-driver.mjs'

async function waitForStateSync(clients, prevVersions = null, timeoutMs = 2000) {
  if (prevVersions) {
    await Promise.all(clients.map((c, idx) => {
      const targetSeq = (prevVersions[idx].stateSeq ?? 0) > 0 ? prevVersions[idx].stateSeq + 1 : 0
      return c.state.waitForUpdate(
        prevVersions[idx].seatsVersion,
        prevVersions[idx].turnVersion,
        1500,
        targetSeq,
      )
    }))
    const maxSeq = Math.max(0, ...clients.map((c) => c.state.stateSeq ?? 0))
    if (maxSeq > 0 && clients.some((c) => (c.state.stateSeq ?? 0) < maxSeq)) {
      await Promise.all(
        clients.map((c) => c.state.waitForUpdate(c.state.seatsVersion, c.state.turnVersion, 1500, maxSeq)),
      )
    }
    return true
  }
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (clients.every((c) => c.state.seats && c.state.turnState)) {
      await new Promise((r) => setImmediate(r))
      return true
    }
    await new Promise((r) => setTimeout(r, 5))
  }
  return false
}

function sanitizeDeckForSeed(deck) {
  return {
    name: deck.deckName,
    commanderCount: deck.commanderCards?.length ?? 0,
    mainDeckCount: deck.mainDeck?.length ?? 0,
    sideboardCount: deck.sideboard?.length ?? 0,
  }
}

export function buildReplayableSeedSnapshot(serverRef, fallbackSeats, fallbackTurnState) {
  // Prefer authoritative server seats/turnState if running in-process, otherwise client view
  const rawSeats = serverRef?.seats ?? fallbackSeats ?? []
  const rawTurnState = serverRef?.getTurnState ? serverRef.getTurnState() : (fallbackTurnState ?? {})
  return {
    reset: true,
    preserveClaims: true,
    seats: rawSeats.filter((s) => Boolean(s.resumeToken || s.occupied)).map((s) => ({
      id: s.id,
      occupied: true,
      playerName: s.playerName ?? `AI Seat ${s.id}`,
      lifeTotal: s.lifeTotal,
      poisonCounters: s.poisonCounters,
      energyCounters: s.energyCounters,
      speed: s.speed,
      isEliminated: s.isEliminated,
      hasCityBlessing: s.hasCityBlessing,
      openingHandLockedIn: s.openingHandLockedIn,
      commanderCount: s.commanderCount,
      partnerCount: s.partnerCount,
      manaCounters: s.manaCounters,
      commanderDamage: s.commanderDamage,
      commanderCard: s.commanderCard ?? null,
      partnerCommanderCard: s.partnerCommanderCard ?? null,
      mainDeck: (s.mainDeck ?? []).map((c) => c.name),
      handCards: (s.handCards ?? []).map((c) => c.name),
      battlefieldCards: (s.battlefieldCards ?? []).map((c) => ({
        name: c.name,
        rotation: c.rotation,
        counters: c.counters,
        isToken: c.isToken,
      })),
      graveyardCards: (s.graveyardCards ?? []).map((c) => c.name),
      exileCards: (s.exileCards ?? []).map((c) => c.name),
    })),
    turnState: rawTurnState,
  }
}

function writeBugBundle(artifactsDir, bundle) {
  if (!artifactsDir) return null
  mkdirSync(artifactsDir, { recursive: true })
  const safeSig = String(bundle.errorSignature ?? 'error')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .slice(0, 48)
  const fileName = `bug-seed${bundle.seed}-${safeSig}-${Date.now()}.json`
  const filePath = join(artifactsDir, fileName)
  writeFileSync(filePath, JSON.stringify(bundle, null, 2), 'utf8')
  return filePath
}

export function computeLatencyStats(samplesMs = []) {
  if (!Array.isArray(samplesMs) || samplesMs.length === 0) {
    return { count: 0, totalMs: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 }
  }
  const sorted = [...samplesMs].map((v) => Math.max(0, Number(v) || 0)).sort((a, b) => a - b)
  const count = sorted.length
  const totalMs = sorted.reduce((sum, v) => sum + v, 0)
  const percentile = (p) => {
    const idx = Math.min(count - 1, Math.max(0, Math.ceil(p * count) - 1))
    return Number(sorted[idx].toFixed(3))
  }
  return {
    count,
    totalMs: Number(totalMs.toFixed(3)),
    avgMs: Number((totalMs / count).toFixed(3)),
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    maxMs: Number(sorted[count - 1].toFixed(3)),
  }
}

function formatPolicyLabel(p) {
  if (typeof p === 'function') return p.name || 'custom'
  return String(p ?? 'v1')
}

export async function runHeadlessGame({
  serverUrl,
  serverRef = null,
  decks = null,
  deck1 = null,
  deck2 = null,
  seed = 1,
  policy = 'v1',
  policies = null,
  seatPolicies = null,
  startingSeatId: requestedStartingSeatId = null,
  maxTurns = 35,
  maxActionsPerTurn = 120,
  maxTotalActions = 1500,
  stepTimeoutMs = 5000,
  planechase = false,
  artifactsDir = null,
  verbose = false,
}) {
  const seatDecks = Array.isArray(decks) && decks.length >= 2
    ? decks.slice(0, 4)
    : [deck1, deck2].filter(Boolean)
  if (seatDecks.length < 2 || seatDecks.length > 4) {
    throw new Error(`runHeadlessGame requires 2 to 4 decks (received ${seatDecks.length}).`)
  }
  const deckNames = seatDecks.map((d) => d.deckName)
  const rawSeatPolicies = Array.isArray(policies)
    ? policies
    : Array.isArray(seatPolicies)
      ? seatPolicies
      : null
  const resolvedSeatPolicies = seatDecks.map((_, idx) =>
    rawSeatPolicies && rawSeatPolicies[idx] !== undefined && rawSeatPolicies[idx] !== null
      ? rawSeatPolicies[idx]
      : policy)
  const policyLabels = resolvedSeatPolicies.map(formatPolicyLabel)
  const decisionTimesMsBySeat = Object.fromEntries(seatDecks.map((_, idx) => [idx + 1, []]))
  const buildDecisionLatencyBySeat = () =>
    Object.fromEntries(
      Object.entries(decisionTimesMsBySeat).map(([sid, samples]) => [sid, computeLatencyStats(samples)]),
    )

  const rng = createRng(seed)
  const startedAt = Date.now()
  const actionHistory = []
  const rejectedActions = []
  const clients = []

  const firstState = () => clients.find((c) => c.state.turnState)?.state ?? clients[0]?.state ?? null

  const makeFailure = (kind, errorMessage, extra = {}) => {
    const cardName = extra.cardName ?? extra.action?.cardName ?? null
    const errorSignature = `${kind}:${cardName ? `${cardName}:` : ''}${String(errorMessage).slice(0, 100)}`
    const st = firstState()
    const snapshot = buildReplayableSeedSnapshot(serverRef, st?.seats, st?.turnState)
    const decksSummary = Object.fromEntries(
      seatDecks.map((d, idx) => [`seat${idx + 1}`, sanitizeDeckForSeed(d)]),
    )
    const bundle = {
      seed,
      players: seatDecks.length,
      kind,
      errorSignature,
      error: errorMessage,
      cardName,
      decks: decksSummary,
      turnNumber: st?.turnState?.turnNumber ?? null,
      step: st?.turnState?.step ?? null,
      totalActions: actionHistory.length,
      lastAction: extra.action ?? actionHistory[actionHistory.length - 1] ?? null,
      actionHistory: actionHistory.slice(-100),
      rejectedActions: rejectedActions.slice(-30),
      seedStatePayload: snapshot,
      createdAt: new Date().toISOString(),
    }
    const artifactPath = writeBugBundle(artifactsDir, bundle)
    return {
      ok: false,
      outcome: 'error',
      seed,
      players: seatDecks.length,
      policies: policyLabels,
      deckNames,
      deck1Name: deckNames[0],
      deck2Name: deckNames[1],
      turnNumber: bundle.turnNumber,
      totalActions: actionHistory.length,
      durationMs: Date.now() - startedAt,
      decisionLatencyBySeat: buildDecisionLatencyBySeat(),
      decisionTimesMsBySeat,
      errorKind: kind,
      errorSignature,
      error: errorMessage,
      cardName,
      artifactPath,
      rejectedCount: rejectedActions.length,
    }
  }

  try {
    // Reset table cleanly
    const resetRes = await fetch(`${serverUrl}/api/test/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preserveClaims: false }),
    })
    if (!resetRes.ok) {
      return makeFailure('reset-failed', `POST /api/test/reset returned ${resetRes.status}`)
    }

    for (let i = 0; i < seatDecks.length; i += 1) {
      const conn = await connectBotSocket(serverUrl, { timeoutMs: stepTimeoutMs })
      clients.push({ seatId: i + 1, deck: seatDecks[i], policy: resolvedSeatPolicies[i], ...conn })
    }

    // Claim seats 1..N
    for (const client of clients) {
      const claim = await emitAck(client.socket, 'claim-seat', client.seatId, stepTimeoutMs)
      if (!claim?.ok) return makeFailure('claim-seat-failed', `Seat ${client.seatId}: ${claim?.error ?? 'Unable to claim seat'}`)
    }

    // Import all N decks (allow extra headroom for 100-card SQLite hydration under heavy parallel CPU load)
    const setupTimeoutMs = Math.max(stepTimeoutMs, 15_000)
    for (const client of clients) {
      const imp = await emitAck(client.socket, 'import-deck', {
        deckName: client.deck.deckName,
        mainDeck: client.deck.mainDeck,
        commanderCards: client.deck.commanderCards ?? [],
        sideboard: client.deck.sideboard ?? [],
        ...(client.deck.attraction === true ? { attraction: true } : {}),
        ...(client.deck.contraption === true ? { contraption: true } : {}),
      }, setupTimeoutMs)
      if (!imp?.ok) return makeFailure('import-deck-failed', `Seat ${client.seatId} (${client.deck.deckName}): ${imp?.error}`)
    }

    // Optional Planechase casual variant mode before start-game
    if (planechase === true) {
      const pcRes = await emitAck(clients[0].socket, 'toggle-planechase', { enabled: true, sharedDeck: true }, setupTimeoutMs)
      if (!pcRes?.ok) return makeFailure('toggle-planechase-failed', pcRes?.error ?? 'Unable to enable Planechase')
    }

    // Start rules-enabled game
    const startingSeatId = Number.isInteger(requestedStartingSeatId)
      && clients.some((c) => c.seatId === requestedStartingSeatId)
      ? requestedStartingSeatId
      : rng.pick(clients.map((c) => c.seatId))
    const startRes = await emitAck(clients[0].socket, 'start-game', { startingSeatId }, setupTimeoutMs)
    if (!startRes?.ok) return makeFailure('start-game-failed', startRes?.error ?? 'Unable to start game')

    await waitForStateSync(clients)

    let totalActions = 0
    let lastTurnNumber = -1
    let actionsThisTurn = 0
    let lastFp = ''
    let sameFpCount = 0
    const activationCounts = new Map()
    const payCostAttempts = new Map()
    const failedActionKeys = new Set()
    const mulligansTaken = Object.fromEntries(clients.map((c) => [c.seatId, 0]))

    while (totalActions < maxTotalActions) {
      const st = firstState()
      const ts = st?.turnState
      if (!ts) return makeFailure('missing-turn-state', 'Client never received turn-state')
      if (ts.gameOver) {
        const winnerSeatId = ts.winnerSeatId ?? null
        return {
          ok: true,
          outcome: 'completed',
          seed,
          players: seatDecks.length,
          startingSeatId,
          policies: policyLabels,
          deckNames,
          deck1Name: deckNames[0],
          deck2Name: deckNames[1],
          winnerSeatId,
          winnerPolicy: winnerSeatId ? (policyLabels[winnerSeatId - 1] ?? null) : null,
          turnNumber: ts.turnNumber ?? 0,
          totalActions,
          durationMs: Date.now() - startedAt,
          rejectedCount: rejectedActions.length,
          decisionLatencyBySeat: buildDecisionLatencyBySeat(),
          decisionTimesMsBySeat,
        }
      }
      if ((ts.turnNumber ?? 0) > maxTurns) {
        return {
          ok: true,
          outcome: 'turn-limit-draw',
          seed,
          players: seatDecks.length,
          startingSeatId,
          policies: policyLabels,
          deckNames,
          deck1Name: deckNames[0],
          deck2Name: deckNames[1],
          winnerSeatId: null,
          winnerPolicy: null,
          turnNumber: ts.turnNumber ?? 0,
          totalActions,
          durationMs: Date.now() - startedAt,
          rejectedCount: rejectedActions.length,
          decisionLatencyBySeat: buildDecisionLatencyBySeat(),
          decisionTimesMsBySeat,
        }
      }

      if ((ts.turnNumber ?? 0) !== lastTurnNumber) {
        lastTurnNumber = ts.turnNumber ?? 0
        actionsThisTurn = 0
        activationCounts.clear()
        payCostAttempts.clear()
      }

      const fp = buildStateFingerprint(st.seats, ts)
      if (fp !== lastFp) {
        lastFp = fp
        sameFpCount = 0
        failedActionKeys.clear()
      } else {
        sameFpCount += 1
        if (sameFpCount > 25) {
          return makeFailure('state-stall', `State fingerprint did not advance after ${sameFpCount} attempts (turn ${ts.turnNumber}, step ${ts.step})`)
        }
      }

      // If actionsThisTurn exceeds cap, force pass-priority / mandatory only to break benign loops
      const forcePass = actionsThisTurn >= maxActionsPerTurn

      // Prioritize pending choices across ALL seats before normal priority actions
      // (a seat cannot see another seat's redacted pendingRulesChoice, so checking
      // pending-choice seats first avoids racing a landcycling/pass against a choice).
      const orderedClients = [...clients].sort((a, b) => {
        const aSeat = a.state.seats?.find((s) => s.id === a.seatId)
        const bSeat = b.state.seats?.find((s) => s.id === b.seatId)
        const rank = (s) => (s?.pendingRulesChoice ? 0
          : hasPendingInteraction(null, s ? [s] : []) ? 1
          : 2)
        return rank(aSeat) - rank(bSeat)
      })

      let chosenEntry = null
      for (const client of orderedClients) {
        const selectStart = performance.now()
        const action = selectBotAction({
          seats: client.state.seats,
          turnState: client.state.turnState,
          seatId: client.seatId,
          rng,
          policy: client.policy,
          failedActionKeys,
          activationCounts,
          payCostAttempts,
          mulligansTaken: mulligansTaken[client.seatId],
          forcePass,
        })
        const selectElapsedMs = performance.now() - selectStart
        if (action) {
          decisionTimesMsBySeat[client.seatId]?.push(Number(selectElapsedMs.toFixed(3)))
          chosenEntry = { client, action }
          break
        }
      }

      if (!chosenEntry) {
        // Under heavy multi-worker load, wait up to 1.5s for in-flight per-seat broadcasts to converge
        let retryFound = false
        for (let retry = 0; retry < 15 && !retryFound; retry += 1) {
          await new Promise((r) => setTimeout(r, 100))
          for (const client of clients) {
            const seatCandidates = getCandidateActions(client.state.seats, client.state.turnState, client.seatId, {
              rng,
              failedActionKeys,
              activationCounts,
              payCostAttempts,
              mulligansTaken: mulligansTaken[client.seatId],
            })
            if (seatCandidates.length > 0) {
              retryFound = true
              break
            }
          }
        }
        if (retryFound) continue
        const serverTs = serverRef?.getTurnState ? serverRef.getTurnState() : null
        const serverSeats = Array.isArray(serverRef?.seats) ? serverRef.seats : []
        const sideChannelFlags = serverSeats
          .flatMap((s) => [
            s.pendingDiscover ? `S${s.id}:discover` : null,
            s.pendingCascade ? `S${s.id}:cascade` : null,
            s.pendingMadness ? `S${s.id}:madness` : null,
            s.pendingLandcycling ? `S${s.id}:landcycling` : null,
            s.pendingInspection ? `S${s.id}:inspect(${s.pendingInspection})` : null,
          ].filter(Boolean))
          .join('+') || 'none'
        const serverDiag = serverTs
          ? `, serverPrio=${serverTs.prioritySeatId}, serverChoice=${serverTs.pendingKeywordChoice?.kind ?? 'none'}, chooser=${serverTs.pendingKeywordChoice?.chooserSeatId ?? 'none'}, decisionType=${serverTs.pendingKeywordChoice?.decision?.type ?? 'none'}, ward=${serverTs.pendingWardPayment?.payerSeatId ?? 'none'}, inspectSeat=${serverTs.pendingInspectionSeatId ?? 'none'}, seatPending=${sideChannelFlags}, controlled=${JSON.stringify(serverTs.controlledPlayerTurn ?? null)}`
          : ''
        return makeFailure(
          'deadlock-no-legal-actions',
          `Neither seat had a legal action (turn ${ts.turnNumber}, step ${ts.step}, priority=${ts.prioritySeatId}, active=${ts.activeSeatId}, stack=${ts.stack?.length ?? 0}${serverDiag})`,
        )
      }

      const { client, action } = chosenEntry
      totalActions += 1
      actionsThisTurn += 1

      if (action.kind === 'mulligan') mulligansTaken[client.seatId] += 1
      if (action.capKey) {
        activationCounts.set(action.capKey, (activationCounts.get(action.capKey) ?? 0) + 1)
      }

      const prevVersions = clients.map((c) => ({
        stateSeq: c.state.stateSeq ?? 0,
        seatsVersion: c.state.seatsVersion,
        turnVersion: c.state.turnVersion,
      }))

      const execRes = await executeActionWithRetries({
        socket: client.socket,
        clientState: client.state,
        seatId: client.seatId,
        action,
        rng,
        timeoutMs: stepTimeoutMs,
      })

      if (action.payCostDecisionId && (!execRes.ok || !execRes.pendingReplacementOrder)) {
        payCostAttempts.set(
          action.payCostDecisionId,
          (payCostAttempts.get(action.payCostDecisionId) ?? 0) + 1,
        )
      }

      if (execRes.ok) {
        await waitForStateSync(clients, prevVersions)
      }

      actionHistory.push({
        step: totalActions,
        turn: ts.turnNumber,
        phase: ts.step,
        seatId: client.seatId,
        kind: action.kind,
        event: action.event,
        label: action.label,
        cardName: action.cardName ?? null,
        ok: execRes.ok,
        ...(execRes.ok ? {} : { error: execRes.error }),
      })

      if (verbose) {
        console.log(`  [T${ts.turnNumber} ${ts.step ?? 'pre'} S${client.seatId}] ${action.label} -> ${execRes.ok ? 'OK' : `ERR: ${execRes.error}`}`)
      }

      if (!execRes.ok) {
        rejectedActions.push({
          turn: ts.turnNumber,
          phase: ts.step,
          seatId: client.seatId,
          kind: action.kind,
          cardName: action.cardName ?? null,
          label: action.label,
          error: execRes.error,
        })

        if (execRes.response?.timedOut) {
          return makeFailure('socket-timeout', execRes.error, { action })
        }

        // If pass-priority was rejected during declareAttackers/declareBlockers because a creature must attack/block
        // (or can't attack/block alone), mark pass-priority as blocked for this state so the bot declares required attackers/blockers!
        if (
          action.kind === 'pass-priority'
          && (ts.step === 'declareAttackers' || ts.step === 'declareBlockers')
          && /\b(must attack|attack alone|must block|blocked by)\b/i.test(String(execRes.error ?? ''))
        ) {
          failedActionKeys.add('pass-priority:combat-decl')
          continue
        }

        // If a payCost payment attempt failed (e.g. after tapping mana), fall back cleanly to 'decline' on next step
        if (action.payCostDecisionId && !action.isPayCostDecline) {
          if (action.actionKey) failedActionKeys.add(action.actionKey)
          continue
        }

        // Mandatory action failure (e.g. pending choice rejected or pass-priority rejected) is a real protocol/rules bug
        if (MANDATORY_ACTION_KINDS.has(action.kind)) {
          return makeFailure('mandatory-action-rejected', `${action.kind} (${action.label}): ${execRes.error}`, { action })
        }

        // Heuristic action rejection: remember key so we don't retry it in the same state
        if (action.actionKey) failedActionKeys.add(action.actionKey)
      }
    }

    return {
      ok: true,
      outcome: 'action-limit-draw',
      seed,
      players: seatDecks.length,
      startingSeatId,
      policies: policyLabels,
      deckNames,
      deck1Name: deckNames[0],
      deck2Name: deckNames[1],
      winnerSeatId: null,
      winnerPolicy: null,
      turnNumber: firstState()?.turnState?.turnNumber ?? 0,
      totalActions,
      durationMs: Date.now() - startedAt,
      rejectedCount: rejectedActions.length,
      decisionLatencyBySeat: buildDecisionLatencyBySeat(),
      decisionTimesMsBySeat,
    }
  } catch (error) {
    return makeFailure('unhandled-exception', error instanceof Error ? `${error.message}\n${error.stack}` : String(error))
  } finally {
    for (const client of clients) {
      client?.socket?.disconnect()
    }
  }
}

function pickSeatDecks(pool, playerCount, rng) {
  const chosen = []
  let available = rng.shuffle(pool)
  for (let i = 0; i < playerCount; i += 1) {
    if (available.length === 0) available = rng.shuffle(pool)
    chosen.push(available.pop())
  }
  return chosen
}

export async function runHeadlessBatch({
  decks,
  games = 10,
  players = 2,
  policy = 'v1',
  policies = null,
  seatPolicies = null,
  seed = 1,
  maxTurns = 35,
  maxActionsPerTurn = 120,
  maxTotalActions = 1500,
  stepTimeoutMs = 5000,
  planechase = false,
  artifactsDir = null,
  cardCatalog = null,
  cardDatabasePath = resolve('data/cards.sqlite'),
  verbose = false,
  onGameComplete = null,
}) {
  if (!Array.isArray(decks) || decks.length === 0) {
    throw new Error('Deck pool is empty — supply at least one valid deck.')
  }
  const playerCount = Math.max(2, Math.min(4, Number(players) || 2))

  const batchRng = createRng(seed)
  const tempDir = join(tmpdir(), `the-mill-ai-selfplay-${process.pid}-${randomUUID().slice(0, 8)}`)
  mkdirSync(tempDir, { recursive: true })
  const tempSavedDecksPath = join(tempDir, 'saved-decks.json')
  const tempTableStatePath = join(tempDir, 'table-state.json')

  const server = await createTableServer({
    port: 0,
    host: '127.0.0.1',
    testMode: true,
    persistState: false,
    loadSavedTableState: false,
    loadSavedDecksFromDisk: false,
    savedDecksPath: tempSavedDecksPath,
    tableStatePath: tempTableStatePath,
    cardDatabasePath,
    ...(cardCatalog ? { cardCatalog } : {}),
  })

  const port = await server.listen(0, '127.0.0.1')
  const serverUrl = `http://127.0.0.1:${port}`
  const results = []

  try {
    for (let i = 0; i < games; i += 1) {
      const gameSeed = batchRng.int(1, 2_000_000_000)
      const seatDecks = pickSeatDecks(decks, playerCount, batchRng)

      const res = await runHeadlessGame({
        serverUrl,
        serverRef: server,
        decks: seatDecks,
        seed: gameSeed,
        policy,
        policies,
        seatPolicies,
        maxTurns,
        maxActionsPerTurn,
        maxTotalActions,
        stepTimeoutMs,
        planechase,
        artifactsDir,
        verbose,
      })
      results.push(res)
      if (onGameComplete) onGameComplete(res, i, games)
    }
  } finally {
    await server.close()
    try {
      rmSync(tempDir, { recursive: true, force: true })
    } catch {
      // Ignore temp cleanup races on Windows
    }
  }

  // Deduplicate error signatures
  const errorsBySignature = new Map()
  for (const r of results) {
    if (r.ok) continue
    const sig = r.errorSignature ?? 'unknown'
    const entry = errorsBySignature.get(sig) ?? {
      signature: sig,
      count: 0,
      cardName: r.cardName ?? null,
      sampleError: r.error,
      sampleSeed: r.seed,
      sampleArtifact: r.artifactPath ?? null,
    }
    entry.count += 1
    errorsBySignature.set(sig, entry)
  }

  const allDecisionSamples = results.flatMap((r) =>
    Object.values(r.decisionTimesMsBySeat ?? {}).flat())

  const summary = {
    games: results.length,
    completed: results.filter((r) => r.outcome === 'completed').length,
    turnLimitDraws: results.filter((r) => r.outcome === 'turn-limit-draw').length,
    actionLimitDraws: results.filter((r) => r.outcome === 'action-limit-draw').length,
    errors: results.filter((r) => !r.ok).length,
    uniqueErrors: [...errorsBySignature.values()].sort((a, b) => b.count - a.count),
    decisionLatency: computeLatencyStats(allDecisionSamples),
    results,
  }
  return summary
}
