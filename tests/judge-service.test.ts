import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { io as createClientSocket, type Socket } from 'socket.io-client'
import '../server/engine/index.mjs'
import { getCardLandRulesDefinition, getCardLandRulesDefinitions, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createJudgeService } from '../server/judge/judge-service.mjs'
import { createTableServer } from '../server.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const NAMES = [
  'Mosswort Bridge',
  'Grizzly Bears',
  'Hill Giant',
  'Glorious Anthem',
  'Colossal Dreadmaw',
  "Sheoldred's Edict",
  'Divination',
]

let cards: Map<string, any>
let mockCatalog: any

beforeAll(async () => {
  cards = await loadCommanderCardMap(NAMES)
  mockCatalog = {
    getStatus: () => ({ ready: true, count: cards.size }),
    isImporting: () => false,
    getCreatureTypes: () => ['Bear', 'Giant', 'Dinosaur'],
    findPlayableCardByName: (name: string) => cards.get(name),
    findCardByName: (name: string) => cards.get(name),
    findCardsByNameFragment: (frag: string) =>
      Array.from(cards.values()).filter((c: any) => c.name.toLowerCase().includes(frag.toLowerCase())),
    findSupplementalCards: () => [],
  }
})

const withLand = (card: any) => Object.assign(
  card,
  card.card_faces?.length
    ? { landRulesDefinitions: getCardLandRulesDefinitions(card) }
    : { landRulesDefinition: getCardLandRulesDefinition(card) },
)

function jsonResponse(payload: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  }
}

describe('Phase 2 — Judge Service (LLM orchestrator, tools, fallback, privacy)', () => {
  it('runs pre-grounding + multi-round tool calls (lookup_card_oracle + lookup_cr) with verified CR citations', async () => {
    const game = familyTable(cards) as any
    game.put(1, "Sheoldred's Edict", 'p1-edict', 'handCards')
    game.put(2, 'Colossal Dreadmaw', 'p2-secret', 'handCards')
    const p2Creature = game.put(2, 'Grizzly Bears', 'p2-bears')
    p2Creature.keywords = ['Shroud']
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const capturedBodies: any[] = []
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body)
      capturedBodies.push(body)
      if (capturedBodies.length === 1) {
        return jsonResponse({
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                { id: 'tc1', type: 'function', function: { name: 'lookup_card_oracle', arguments: JSON.stringify({ name: "Sheoldred's Edict" }) } },
                { id: 'tc2', type: 'function', function: { name: 'lookup_cr', arguments: JSON.stringify({ ruleId: '702.18a' }) } },
              ],
            },
          }],
        })
      }
      return jsonResponse({
        choices: [{
          message: {
            role: 'assistant',
            content: "Yes — Sheoldred's Edict makes each opponent choose a creature to sacrifice and does not target the creature, so Shroud (CR 702.18a) does not stop it.",
          },
        }],
      })
    })

    const service = createJudgeService({
      getSeats: () => game.seats,
      getTurnState: () => game.state,
      cardCatalog: mockCatalog,
      fetchImpl: fetchMock as any,
      config: { apiKey: 'test-key', model: 'gemini-2.5-flash' },
    })

    const result = await service.ask({
      callerSeat: game.seats[0],
      scope: 'private',
      question: "If I cast Sheoldred's Edict, does my opponent have to sacrifice their only creature even if it has shroud?",
      focusCardId: 'p1-edict',
    })

    expect(result.ok).toBe(true)
    expect(result.mode).toBe('llm')
    expect(result.scope).toBe('private')
    expect(result.answer).toContain('CR 702.18a')
    expect(result.citations.some((c: any) => c.id === '702.18a')).toBe(true)
    expect(result.toolsUsed).toEqual(expect.arrayContaining(['get_board_summary', 'inspect_card', 'probe_action', 'lookup_card_oracle', 'lookup_cr']))

    // Anti-cheat: opponent's secret hand card must NEVER appear in any payload sent to the LLM
    expect(JSON.stringify(capturedBodies)).not.toContain('Colossal Dreadmaw')
    // Caller's own hand card IS visible in Private mode
    expect(JSON.stringify(capturedBodies[0])).toContain("Sheoldred's Edict")
  })

  it('falls back cleanly to deterministic Engine Diagnostics mode when JUDGE_API_KEY is unset', async () => {
    const game = familyTable(cards) as any
    const bridge = withLand(game.put(1, 'Mosswort Bridge', 'bridge'))
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Hill Giant', 'giant')
    game.put(1, 'Glorious Anthem', 'anthem')
    const hidden = game.put(1, 'Divination', 'hidden', 'exileCards')
    Object.assign(hidden, { isHideawayFaceDown: true, hideawaySourceCardId: bridge.id })
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const service = createJudgeService({
      getSeats: () => game.seats,
      getTurnState: () => game.state,
      cardCatalog: mockCatalog,
      config: { apiKey: '' },
    })

    expect(service.getStatus()).toMatchObject({ configured: false, mode: 'diagnostics-only' })

    const result = await service.ask({
      callerSeat: game.seats[0],
      scope: 'private',
      question: 'Why can I not use my hideaway ability?',
      focusCardId: bridge.id,
    })

    expect(result.ok).toBe(true)
    expect(result.mode).toBe('diagnostics-only')
    expect(result.answer).toContain('7 / 10')
    expect(result.answer).toContain('CR 702.75a')
    expect(result.citations.some((c: any) => c.id === '702.75a')).toBe(true)
  })

  it('rejects attaching a private hand card in Public mode and redacts all hands from Public prompts', async () => {
    const game = familyTable(cards) as any
    game.put(1, "Sheoldred's Edict", 'p1-hand', 'handCards')
    game.put(2, 'Colossal Dreadmaw', 'p2-hand', 'handCards')
    const bridge = withLand(game.put(1, 'Mosswort Bridge', 'bridge'))

    const sentPayloads: string[] = []
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      sentPayloads.push(init.body)
      return jsonResponse({
        choices: [{ message: { role: 'assistant', content: 'Public ruling complete (CR 702.75a).' } }],
      })
    })

    const service = createJudgeService({
      getSeats: () => game.seats,
      getTurnState: () => game.state,
      cardCatalog: mockCatalog,
      fetchImpl: fetchMock as any,
      config: { apiKey: 'test-key' },
    })

    // Attaching a hand card to a Public call must be rejected before calling the LLM
    const rejected = await service.ask({
      callerSeat: game.seats[0],
      scope: 'public',
      question: 'Can I cast this?',
      focusCardId: 'p1-hand',
    })
    expect(rejected.ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()

    // Asking publicly about a public battlefield card succeeds and leaks ZERO hands
    const allowed = await service.ask({
      callerSeat: game.seats[0],
      scope: 'public',
      question: 'How does Mosswort Bridge work?',
      focusCardId: bridge.id,
    })
    expect(allowed.ok).toBe(true)
    expect(allowed.scope).toBe('public')
    expect(sentPayloads[0]).not.toContain("Sheoldred's Edict")
    expect(sentPayloads[0]).not.toContain('Colossal Dreadmaw')
  })

  it('enforces rate limiting and handles LLM HTTP errors cleanly', async () => {
    const game = familyTable(cards) as any
    const fetchMock = vi.fn(async () => jsonResponse({ error: { message: 'Quota exceeded' } }, 429))

    const service = createJudgeService({
      getSeats: () => game.seats,
      getTurnState: () => game.state,
      cardCatalog: mockCatalog,
      fetchImpl: fetchMock as any,
      config: { apiKey: 'test-key' },
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
    })

    const r1 = await service.ask({ callerSeat: game.seats[0], question: 'Q1' })
    expect(r1.ok).toBe(false)
    expect(r1.error).toContain('Quota exceeded')

    await service.ask({ callerSeat: game.seats[0], question: 'Q2' })
    const r3 = await service.ask({ callerSeat: game.seats[0], question: 'Q3' })
    expect(r3.ok).toBe(false)
    expect(r3.error).toMatch(/rate limit/i)
  })
})

describe('Phase 2 — Server HTTP (/api/judge/status, /api/cr/:id) & Socket.IO Private vs Public', () => {
  let server: any
  let baseUrl: string
  let socket1: Socket
  let socket2: Socket

  beforeAll(async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body)
      const userContent = String(body.messages?.[body.messages.length - 1]?.content ?? '')
      const isPublic = userContent.includes('Public ruling')
      return jsonResponse({
        choices: [{
          message: {
            role: 'assistant',
            content: isPublic
              ? 'Public table ruling confirmed under CR 702.75a.'
              : 'Private planning answer confirmed under CR 702.18a.',
          },
        }],
      })
    })

    server = await createTableServer({
      testMode: true,
      port: 0,
      host: '127.0.0.1',
      cardCatalog: mockCatalog,
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      loadSavedPlayersFromDisk: false,
      judgeFetchImpl: fetchMock as any,
      judgeConfig: { apiKey: 'test-key', model: 'gemini-2.5-flash' },
    })
    const port = await server.listen(0, '127.0.0.1')
    baseUrl = `http://127.0.0.1:${port}`

    socket1 = createClientSocket(baseUrl, { transports: ['websocket'] })
    socket2 = createClientSocket(baseUrl, { transports: ['websocket'] })
    await Promise.all([
      new Promise<void>((resolve) => socket1.once('connect', () => resolve())),
      new Promise<void>((resolve) => socket2.once('connect', () => resolve())),
    ])

    await new Promise<void>((resolve) => {
      socket1.emit('claim-seat', { seatId: 1, playerName: 'Alice' }, () => resolve())
    })
    await new Promise<void>((resolve) => {
      socket2.emit('claim-seat', { seatId: 2, playerName: 'Bob' }, () => resolve())
    })
  })

  afterAll(async () => {
    socket1?.disconnect()
    socket2?.disconnect()
    await server?.close()
  })

  it('serves /api/judge/status and /api/cr/:ruleId', async () => {
    const statusRes = await fetch(`${baseUrl}/api/judge/status`)
    expect(statusRes.status).toBe(200)
    const statusJson = await statusRes.json()
    expect(statusJson).toMatchObject({ configured: true, mode: 'llm', model: 'gemini-2.5-flash', compRulesAvailable: true })

    const crRes = await fetch(`${baseUrl}/api/cr/702.75a`)
    expect(crRes.status).toBe(200)
    const crJson = await crRes.json()
    expect(crJson.id).toBe('702.75a')
    expect(crJson.text).toMatch(/Hideaway/i)

    const missingRes = await fetch(`${baseUrl}/api/cr/999.99z`)
    expect(missingRes.status).toBe(404)
  })

  it('keeps Private Judge calls hidden from opponents and broadcasts Public Judge calls to all sockets', async () => {
    const bobPublicEvents: any[] = []
    socket2.on('judge-public-message', (entry) => bobPublicEvents.push(entry))

    // 1. Alice asks a Private question (also attempts to pass seatId: 2 — must be ignored)
    const privAck: any = await new Promise((resolve) => {
      socket1.emit('ask-judge', {
        question: 'Private planning question',
        scope: 'private',
        seatId: 2,
      }, resolve)
    })
    expect(privAck.ok).toBe(true)
    expect(privAck.scope).toBe('private')
    expect(privAck.entry.seatId).toBe(1)
    expect(privAck.entry.askedByName).toBe('Alice')
    expect(privAck.citations.some((c: any) => c.id === '702.18a')).toBe(true)

    // Small tick to confirm nothing was broadcast to Bob
    await new Promise((r) => setTimeout(r, 40))
    expect(bobPublicEvents).toHaveLength(0)

    // 2. Alice asks a Public question -> broadcast to both Alice and Bob
    const pubBroadcastPromise = new Promise<any>((resolve) => {
      socket2.once('judge-public-message', resolve)
    })
    const pubAck: any = await new Promise((resolve) => {
      socket1.emit('ask-judge', {
        question: 'Public rules question about hideaway',
        scope: 'public',
      }, resolve)
    })
    const broadcastToBob = await pubBroadcastPromise

    expect(pubAck.ok).toBe(true)
    expect(pubAck.scope).toBe('public')
    expect(broadcastToBob.id).toBe(pubAck.entry.id)
    expect(broadcastToBob.askedByName).toBe('Alice')
    expect(broadcastToBob.citations.some((c: any) => c.id === '702.75a')).toBe(true)
  })
})
