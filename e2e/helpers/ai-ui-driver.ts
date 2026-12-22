// Hybrid Playwright UI driver for AI-vs-AI browser self-play (#358).
// Uses the Phase 1 AI brain (`chooseAction` / `getCandidateActions`) on each seat's
// read-only `window.__MTG_TEST_STATE__()` snapshot, executes every move through real
// browser UI interactions, and captures traces + screenshots + replayable state
// snapshots on any console/page/socket error or UI deadlock.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test'
import { chooseAction, createRng, getCandidateActions } from '../../server/ai/bot-core.mjs'
import { buildStateFingerprint } from '../../server/ai/socket-bot-driver.mjs'
import { executeActionViaUi, MANDATORY_UI_KINDS, tapManaViaUi } from './ai-ui-actions.ts'
import { attachNativeDialogHandler } from './ai-ui-dialogs.ts'
import { interceptExternalAssets, resetTable, seedTable } from './table-fixture.ts'

export { executeActionViaUi, MANDATORY_UI_KINDS, tapManaViaUi }

export interface AiDeckSpec {
  deckName: string
  commanderCards: Array<Record<string, unknown>>
  mainDeck: Array<Record<string, unknown>>
  sideboard?: Array<Record<string, unknown>>
}

export interface SeatBridgeState {
  seatId: number | null
  seats: any[]
  turnState: any
  lastNotice: string
  lastNoticeState: string
}

export interface PageErrorLog {
  pageErrors: string[]
  consoleErrors: string[]
  failedRequests: string[]
}

export interface UiSelfPlayResult {
  ok: boolean
  outcome: 'completed' | 'turn-limit-draw' | 'action-limit-draw' | 'error'
  seed: number
  players: number
  deckNames: string[]
  deck1Name: string
  deck2Name: string
  turnNumber: number
  totalActions: number
  durationMs: number
  winnerSeatId?: number | null
  errorKind?: string
  error?: string
  artifactDir?: string
}

function attachErrorListeners(page: Page): PageErrorLog {
  const log: PageErrorLog = {
    pageErrors: [],
    consoleErrors: [],
    failedRequests: [],
  }
  page.on('pageerror', (err) => {
    log.pageErrors.push(`${err.message}\n${err.stack ?? ''}`)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text()
      // Ignore expected blocked external font errors from offline asset interception
      if (/fonts\.googleapis\.com|fonts\.gstatic\.com|ERR_FAILED/i.test(text)) return
      log.consoleErrors.push(text)
    }
  })
  page.on('requestfailed', (req) => {
    const url = req.url()
    if (/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(url)) return
    log.failedRequests.push(`${req.method()} ${url} (${req.failure()?.errorText ?? 'failed'})`)
  })
  return log
}

async function readBridgeState(page: Page): Promise<SeatBridgeState | null> {
  return page.evaluate(() => {
    const fn = (window as Window & { __MTG_TEST_STATE__?: () => SeatBridgeState }).__MTG_TEST_STATE__
    return typeof fn === 'function' ? fn() : null
  })
}

async function waitForBridgeReady(page: Page, seatId: number, timeoutMs = 8000): Promise<SeatBridgeState> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const state = await readBridgeState(page)
    if (state && state.seatId === seatId && Array.isArray(state.seats) && state.turnState) {
      return state
    }
    await page.waitForTimeout(50)
  }
  throw new Error(`TEST_MODE bridge (__MTG_TEST_STATE__) not ready for seat ${seatId} within ${timeoutMs}ms`)
}

// Hashes all seats' private bridge views (`statesBySeat.get(seatId)`) via `buildStateFingerprint`
// (including per-permanent `rotation`, `counters`, `attachedToCardId`, and `pendingRulesChoice.procedureId`)
// so Seat 2–4 pending decisions and tap/counter actions update immediately without false 600ms poll stalls.
export function stateFingerprint(
  statesInput: Map<number, SeatBridgeState | null> | SeatBridgeState | null,
): string {
  if (!statesInput) return ''
  if (!(statesInput instanceof Map)) {
    if (!statesInput.turnState || !Array.isArray(statesInput.seats)) return ''
    return buildStateFingerprint(statesInput.seats, statesInput.turnState, null)
  }
  const entries = [...statesInput.entries()].sort(([a], [b]) => a - b)
  const parts: string[] = []
  for (const [seatId, st] of entries) {
    if (!st?.turnState || !Array.isArray(st.seats)) {
      parts.push(`${seatId}:null`)
      continue
    }
    const selfSeat = st.seats.find((s: any) => s.id === seatId)
    const promptBit = selfSeat?.pendingRulesChoice?.decision?.prompt ?? ''
    parts.push(`${seatId}>${buildStateFingerprint(st.seats, st.turnState, null)}@${promptBit}`)
  }
  return parts.join('||')
}

export async function runUiSelfPlayGame({
  browser,
  request,
  decks,
  deck1,
  deck2,
  seed = 1,
  maxTurns = 12,
  maxTotalActions = 350,
  uiTimeoutMs = 5000,
  artifactsRoot = 'test-results/ai-ui-selfplay',
}: {
  browser: Browser
  request: APIRequestContext
  decks?: AiDeckSpec[]
  deck1?: AiDeckSpec
  deck2?: AiDeckSpec
  seed?: number
  maxTurns?: number
  maxTotalActions?: number
  uiTimeoutMs?: number
  artifactsRoot?: string
}): Promise<UiSelfPlayResult> {
  const seatDecks: AiDeckSpec[] = Array.isArray(decks) && decks.length >= 2
    ? decks.slice(0, 4)
    : ([deck1, deck2].filter(Boolean) as AiDeckSpec[])
  if (seatDecks.length < 2 || seatDecks.length > 4) {
    throw new Error(`runUiSelfPlayGame requires 2 to 4 decks (received ${seatDecks.length}).`)
  }
  const deckNames = seatDecks.map((d) => d.deckName)

  const rng = createRng(seed)
  const startedAt = Date.now()
  const actionHistory: Array<Record<string, unknown>> = []

  interface SeatSession {
    seatId: number
    deck: AiDeckSpec
    ctx: BrowserContext
    page: Page
    errors: PageErrorLog
    startedTracing: boolean
    hint: Record<string, any> | null
  }

  const sessions: SeatSession[] = []

  const readAllSeatStates = async (): Promise<Map<number, SeatBridgeState | null>> => {
    const pairs = await Promise.all(
      sessions.map(async (s) => [s.seatId, await readBridgeState(s.page)] as const),
    )
    return new Map<number, SeatBridgeState | null>(pairs)
  }

  const stopAllTraces = async (dir?: string): Promise<void> => {
    for (const s of sessions) {
      if (!s.startedTracing) continue
      const pathOpt = dir ? { path: join(dir, `trace-seat${s.seatId}.zip`) } : undefined
      await s.ctx.tracing.stop(pathOpt).catch(() => {})
    }
  }

  const saveFailureBundle = async (
    errorKind: string,
    errorMsg: string,
    statesBySeat: Map<number, SeatBridgeState | null>,
  ): Promise<string> => {
    const dir = join(artifactsRoot, `ui-fail-${seatDecks.length}p-seed${seed}-${errorKind}-${Date.now()}`)
    mkdirSync(dir, { recursive: true })
    await stopAllTraces(dir)
    for (const s of sessions) {
      await s.page.screenshot({ path: join(dir, `seat${s.seatId}.png`), fullPage: true }).catch(() => {})
    }

    const firstValid = [...statesBySeat.values()].find((st) => st?.turnState) ?? null
    const seats = firstValid?.seats ?? []
    const turnState = firstValid?.turnState ?? {}
    const seatErrors = Object.fromEntries(sessions.map((s) => [`seat${s.seatId}`, s.errors]))
    const bundle = {
      seed,
      players: seatDecks.length,
      errorKind,
      error: errorMsg,
      decks: deckNames,
      turnNumber: turnState?.turnNumber ?? 0,
      step: turnState?.step ?? null,
      seatErrors,
      actionHistory: actionHistory.slice(-100),
      seedStatePayload: {
        reset: true,
        preserveClaims: true,
        seats: seats.filter((s: any) => s.occupied).map((s: any) => ({
          id: s.id,
          occupied: true,
          playerName: s.playerName,
          lifeTotal: s.lifeTotal,
          manaCounters: s.manaCounters,
          openingHandLockedIn: s.openingHandLockedIn,
          commanderCard: s.commanderCard ?? null,
          handCards: (s.handCards ?? []).map((c: any) => c.name),
          battlefieldCards: (s.battlefieldCards ?? []).map((c: any) => ({ name: c.name, rotation: c.rotation })),
          graveyardCards: (s.graveyardCards ?? []).map((c: any) => c.name),
          exileCards: (s.exileCards ?? []).map((c: any) => c.name),
        })),
        turnState,
      },
      createdAt: new Date().toISOString(),
    }
    writeFileSync(join(dir, 'bundle.json'), JSON.stringify(bundle, null, 2), 'utf8')
    return dir
  }

  try {
    await resetTable(request, false)

    for (let i = 0; i < seatDecks.length; i += 1) {
      const seatId = i + 1
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      let startedTracing = false
      try {
        await ctx.tracing.start({ screenshots: true, snapshots: true })
        startedTracing = true
      } catch {
        // Playwright's test runner already owns tracing for this context; do not nest/stop its chunks.
      }
      const page = await ctx.newPage()
      await interceptExternalAssets(page)
      const errors = attachErrorListeners(page)
      const session: SeatSession = {
        seatId,
        deck: seatDecks[i],
        ctx,
        page,
        errors,
        startedTracing,
        hint: null,
      }
      attachNativeDialogHandler(page, () => session.hint)
      sessions.push(session)
    }

    await Promise.all(sessions.map((s) => s.page.goto('/table/default')))

    for (const s of sessions) {
      await s.page.locator(`[data-testid="take-seat-${s.seatId}"]`).click()
      await s.page.locator('[data-testid="seat-name-dialog"]').waitFor({ state: 'visible', timeout: 5000 })
      await s.page.locator('[data-testid="seat-name-submit"]').click()
      await s.page
        .locator(`[data-testid="player-panel-${s.seatId}"][data-view-role="self"]`)
        .waitFor({ state: 'visible', timeout: 8000 })
    }

    // Seed all N decks cleanly via /api/test/seed-state while preserving browser seat claims
    await seedTable(request, {
      reset: true,
      preserveClaims: true,
      seats: sessions.map((s) => ({
        id: s.seatId,
        occupied: true,
        playerName: `AI ${s.seatId} (${s.deck.deckName})`,
        lifeTotal: 40,
        commanderCard: s.deck.commanderCards[0]?.name ?? null,
        mainDeck: s.deck.mainDeck.map((c) => c.name),
        sideboardCards: (s.deck.sideboard ?? []).flatMap((c: any) => Array(c.quantity ?? 1).fill(c.name)),
      })),
      turnState: {
        rulesEnabled: true,
        gameStarted: false,
        mulliganWindowOpen: false,
        turnNumber: 0,
        activeSeatId: 1,
        prioritySeatId: null,
        step: null,
      },
    })

    for (const s of sessions) {
      await waitForBridgeReady(s.page, s.seatId)
    }

    // Start the game via the real Start Game button!
    const primaryPage = sessions[0].page
    const startBtn = primaryPage.locator('[data-testid="btn-start-game"]')
    await startBtn.waitFor({ state: 'visible', timeout: uiTimeoutMs })
    await startBtn.click()

    // Wait for mulligan window to open
    await primaryPage.waitForFunction(
      () => (window as any).__MTG_TEST_STATE__?.()?.turnState?.mulliganWindowOpen === true,
      undefined,
      { timeout: uiTimeoutMs },
    )

    let totalActions = 0
    let lastTurnNumber = -1
    let lastFp = ''
    let sameFpCount = 0
    const failedActionKeys = new Set<string>()
    const activationCounts = new Map<string, number>()
    const mulligansTaken: Record<number, number> = Object.fromEntries(sessions.map((s) => [s.seatId, 0]))

    while (totalActions < maxTotalActions) {
      const statesBySeat = await readAllSeatStates()

      // Check for any browser console / uncaught page errors across ALL N browser contexts
      const runtimeErrors: string[] = []
      for (const s of sessions) {
        for (const e of s.errors.pageErrors) runtimeErrors.push(`S${s.seatId} pageerror: ${e}`)
        for (const e of s.errors.consoleErrors) runtimeErrors.push(`S${s.seatId} console.error: ${e}`)
      }
      const primaryState = statesBySeat.get(1) ?? [...statesBySeat.values()].find(Boolean) ?? null
      if (runtimeErrors.length > 0) {
        const artifactDir = await saveFailureBundle('browser-runtime-error', runtimeErrors[0], statesBySeat)
        return {
          ok: false,
          outcome: 'error',
          seed,
          players: seatDecks.length,
          deckNames,
          deck1Name: deckNames[0],
          deck2Name: deckNames[1],
          turnNumber: primaryState?.turnState?.turnNumber ?? 0,
          totalActions,
          durationMs: Date.now() - startedAt,
          errorKind: 'browser-runtime-error',
          error: runtimeErrors[0],
          artifactDir,
        }
      }

      const ts = primaryState?.turnState
      if (!ts) {
        await primaryPage.waitForTimeout(50)
        continue
      }

      if (ts.gameOver) {
        await stopAllTraces()
        return {
          ok: true,
          outcome: 'completed',
          seed,
          players: seatDecks.length,
          deckNames,
          deck1Name: deckNames[0],
          deck2Name: deckNames[1],
          winnerSeatId: ts.winnerSeatId ?? null,
          turnNumber: ts.turnNumber ?? 0,
          totalActions,
          durationMs: Date.now() - startedAt,
        }
      }

      if ((ts.turnNumber ?? 0) > maxTurns) {
        await stopAllTraces()
        return {
          ok: true,
          outcome: 'turn-limit-draw',
          seed,
          players: seatDecks.length,
          deckNames,
          deck1Name: deckNames[0],
          deck2Name: deckNames[1],
          winnerSeatId: null,
          turnNumber: ts.turnNumber ?? 0,
          totalActions,
          durationMs: Date.now() - startedAt,
        }
      }

      if ((ts.turnNumber ?? 0) !== lastTurnNumber) {
        lastTurnNumber = ts.turnNumber ?? 0
        activationCounts.clear()
      }

      const fp = stateFingerprint(statesBySeat)
      if (fp !== lastFp) {
        lastFp = fp
        sameFpCount = 0
        failedActionKeys.clear()
      } else {
        sameFpCount += 1
        if (sameFpCount > 15) {
          const artifactDir = await saveFailureBundle(
            'ui-state-stall',
            `UI state did not advance after ${sameFpCount} actions (T${ts.turnNumber} ${ts.step})`,
            statesBySeat,
          )
          return {
            ok: false,
            outcome: 'error',
            seed,
            players: seatDecks.length,
            deckNames,
            deck1Name: deckNames[0],
            deck2Name: deckNames[1],
            turnNumber: ts.turnNumber ?? 0,
            totalActions,
            durationMs: Date.now() - startedAt,
            errorKind: 'ui-state-stall',
            error: `UI state did not advance after ${sameFpCount} actions`,
            artifactDir,
          }
        }
      }

      const orderedSessions = [...sessions].sort((a, b) => {
        const sa = statesBySeat.get(a.seatId)?.seats?.find((s: any) => s.id === a.seatId)
        const sb = statesBySeat.get(b.seatId)?.seats?.find((s: any) => s.id === b.seatId)
        const rank = (s: any) => (s?.pendingRulesChoice ? 0
          : (s?.pendingLandcycling || s?.pendingDiscover || s?.pendingCascade || s?.pendingMadness || s?.pendingInspection) ? 1
          : 2)
        return rank(sa) - rank(sb)
      })

      let chosen: { session: SeatSession; state: SeatBridgeState; action: any } | null = null
      for (const session of orderedSessions) {
        const st = statesBySeat.get(session.seatId)
        if (!st) continue
        const candidates = getCandidateActions(st.seats, st.turnState, session.seatId, {
          rng,
          failedActionKeys,
          activationCounts,
          mulligansTaken: mulligansTaken[session.seatId],
        })
        if (candidates.length === 0) continue
        const action = chooseAction(st.seats, st.turnState, session.seatId, { rng, candidates })
        if (action) {
          chosen = { session, state: st, action }
          break
        }
      }

      if (!chosen) {
        await primaryPage.waitForTimeout(80)
        continue
      }

      const { session, state, action } = chosen
      totalActions += 1
      if (action.kind === 'mulligan') mulligansTaken[session.seatId] += 1
      if (action.capKey) activationCounts.set(action.capKey, (activationCounts.get(action.capKey) ?? 0) + 1)

      session.hint = action.payload ?? null
      const beforeFp = fp
      const res = await executeActionViaUi(session.page, session.seatId, state, action, uiTimeoutMs)
      session.hint = null

      actionHistory.push({
        step: totalActions,
        turn: ts.turnNumber,
        phase: ts.step,
        seatId: session.seatId,
        kind: action.kind,
        label: action.label,
        ok: res.ok,
        ...(res.error ? { error: res.error } : {}),
      })

      if (!res.ok) {
        if (res.deadlock || MANDATORY_UI_KINDS.has(action.kind)) {
          const afterStates = await readAllSeatStates()
          const artifactDir = await saveFailureBundle(
            'ui-deadlock',
            res.error ?? 'UI deadlock',
            afterStates,
          )
          return {
            ok: false,
            outcome: 'error',
            seed,
            players: seatDecks.length,
            deckNames,
            deck1Name: deckNames[0],
            deck2Name: deckNames[1],
            turnNumber: ts.turnNumber ?? 0,
            totalActions,
            durationMs: Date.now() - startedAt,
            errorKind: 'ui-deadlock',
            error: res.error ?? 'UI deadlock',
            artifactDir,
          }
        }
        if (action.actionKey) failedActionKeys.add(action.actionKey)
      } else {
        let nextStates = await readAllSeatStates()
        const waitStart = Date.now()
        while (Date.now() - waitStart < 600 && stateFingerprint(nextStates) === beforeFp) {
          await primaryPage.waitForTimeout(25)
          nextStates = await readAllSeatStates()
        }
        if (stateFingerprint(nextStates) === beforeFp && action.actionKey && !MANDATORY_UI_KINDS.has(action.kind)) {
          failedActionKeys.add(action.actionKey)
        }
      }
    }

    await stopAllTraces()
    return {
      ok: true,
      outcome: 'action-limit-draw',
      seed,
      players: seatDecks.length,
      deckNames,
      deck1Name: deckNames[0],
      deck2Name: deckNames[1],
      winnerSeatId: null,
      turnNumber: (await readBridgeState(primaryPage))?.turnState?.turnNumber ?? 0,
      totalActions,
      durationMs: Date.now() - startedAt,
    }
  } finally {
    for (const s of sessions) {
      await s.ctx.close().catch(() => {})
    }
  }
}
