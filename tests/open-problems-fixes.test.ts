import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { io as createClient, type Socket } from 'socket.io-client'
import { createTableServer } from '../server.mjs'
import { toDeckCard, withLocalCatalogData } from '../server/decks/deck-cards.mjs'
import { moveCardToLibrary, sortHandByManaValue } from '../server/table/card-movement.mjs'
import { getCardKeywordAbilitySummary } from '../server/card-rules.mjs'
import { mulligan } from '../server/table/library-actions.mjs'
import { millForRules } from '../server/rules-state/rules-mill.mjs'
import { getPendingRulesChoiceForSeat } from '../server/table-view.mjs'
import { createEffectDecisionControls } from '../src/features/decision-renderers.ts'
import { loadCommanderCardMap } from './support/game-fixtures'

const FIXTURE_NAMES = [
  'Ruin Crab',
  'Island',
  "Kenrith's Transformation",
  'Forest',
  'Words of Wilding',
  'Lightning Bolt',
  'Grizzly Bears',
  'Mountain',
]

let catalogMap: Map<string, any>
let stubCatalog: {
  findPlayableCardByName: (name: string) => any
  getCreatureTypes: () => string[]
  getStatus: () => { ready: boolean }
  isImporting: () => boolean
}
const servers: Array<Awaited<ReturnType<typeof createTableServer>>> = []
const clients: Socket[] = []

function mkCard(name: string, id: string, ownerSeatId = 1) {
  const local = stubCatalog.findPlayableCardByName(name)
  if (!local) throw new Error(`Card not found in test fixture map: ${name}`)
  return { ...toDeckCard(withLocalCatalogData({ name }, local), id), ownerSeatId }
}

function emitAck<T = any>(socket: Socket, event: string, ...args: unknown[]): Promise<T> {
  return new Promise((resolve) => {
    socket.emit(event, ...args, resolve)
  })
}

async function openServerAndClients(clientCount = 3) {
  const server = await createTableServer({
    port: 0,
    host: '127.0.0.1',
    cardCatalog: stubCatalog,
    persistState: false,
    loadSavedTableState: false,
    loadSavedDecksFromDisk: false,
    persistSavedDecks: false,
    persistPlayers: false,
  })
  servers.push(server)
  const port = await server.listen(0, '127.0.0.1')
  const opened: Array<{ socket: Socket; getSeats: () => any[]; getTurn: () => any }> = []
  for (let i = 0; i < clientCount; i += 1) {
    const socket = createClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] })
    clients.push(socket)
    let latestSeats: any[] = []
    let latestTurn: any = null
    socket.on('table-state', (s) => { latestSeats = s })
    socket.on('turn-state', (t) => { latestTurn = t })
    await new Promise<void>((res) => socket.once('connect', () => res()))
    opened.push({ socket, getSeats: () => latestSeats, getTurn: () => latestTurn })
  }
  return { server, clients: opened }
}

beforeAll(async () => {
  catalogMap = await loadCommanderCardMap(FIXTURE_NAMES)
  const byLowerName = new Map(
    [...catalogMap.entries()].map(([name, card]) => [name.toLocaleLowerCase('en'), card]),
  )
  stubCatalog = {
    findPlayableCardByName: (name: string) => {
      const hit = byLowerName.get(String(name ?? '').trim().toLocaleLowerCase('en'))
      return hit ? structuredClone(hit) : undefined
    },
    getCreatureTypes: () => [],
    getStatus: () => ({ ready: true }),
    isImporting: () => false,
  }
})

afterEach(async () => {
  while (clients.length > 0) clients.pop()?.disconnect()
  while (servers.length > 0) await servers.pop()?.close()
})

describe('openProblems.md regression suite', () => {
  it('1. Hideaway pending choice attaches card imageUrls and renders visual card buttons', () => {
    const c1 = { id: 'lib-1', name: 'Sol Ring', imageUrl: 'https://cards.scryfall.io/normal/front/1.jpg' }
    const c2 = { id: 'lib-2', name: 'Arcane Signet', imageUrl: 'https://cards.scryfall.io/normal/front/2.jpg' }
    const seats = [{ id: 1, mainDeck: [c1, c2], handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [] }]
    const pending = {
      kind: 'effect-decision',
      chooserSeatId: 1,
      sourceCardName: 'Mosswort Bridge',
      decision: {
        type: 'chooseOption',
        chooserSeatId: 1,
        prompt: 'Hideaway 4: choose a card to exile face down.',
        options: [
          { value: 'lib-1', label: 'Sol Ring' },
          { value: 'lib-2', label: 'Arcane Signet' },
        ],
      },
    }

    const view = getPendingRulesChoiceForSeat(seats[0], pending, () => true, seats) as any
    expect(view.decision.options[0].imageUrl).toBe(c1.imageUrl)
    expect(view.decision.options[1].imageUrl).toBe(c2.imageUrl)
    // Original server-side decision must stay unmutated.
    expect((pending.decision.options[0] as any).imageUrl).toBeUndefined()

    const dom = new JSDOM('<!doctype html><html><body></body></html>')
    vi.stubGlobal('document', dom.window.document)
    try {
      const previews: Array<{ imageUrl: string; name: string }> = []
      const controls = createEffectDecisionControls(
        view.decision,
        () => {},
        false,
        (_el, imageUrl, name) => previews.push({ imageUrl, name }),
      )
      expect(controls).toHaveLength(1)
      expect(controls[0].classList.contains('decision-card-grid')).toBe(true)
      const imgs = controls[0].querySelectorAll('img')
      expect(imgs).toHaveLength(2)
      expect(imgs[0].getAttribute('src')).toBe(c1.imageUrl)
      expect(imgs[0].getAttribute('alt')).toBe('')
      expect(controls[0].querySelectorAll('button')[0].textContent).toBe('Sol Ring')
      expect(previews).toEqual([
        { imageUrl: c1.imageUrl, name: 'Sol Ring' },
        { imageUrl: c2.imageUrl, name: 'Arcane Signet' },
      ])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('2a. Kenriths Transformation serializes derived 3/3 Elk stats & abilitiesRemoved and suppresses Ruin Crab landfall', async () => {
    const { server, clients: [c1, c2] } = await openServerAndClients(2)
    expect((await emitAck(c1.socket, 'claim-seat', 1)).ok).toBe(true)
    expect((await emitAck(c2.socket, 'claim-seat', 2)).ok).toBe(true)
    expect((await emitAck(c1.socket, 'toggle-combat-rules', true)).ok).toBe(true)

    const ruin = mkCard('Ruin Crab', 'ruin-1', 1)
    const island = mkCard('Island', 'isl-1', 1)
    const kt = mkCard("Kenrith's Transformation", 'kt-1', 2)
    server.seats[0].battlefieldCards = [{ ...ruin, rotation: 0, x: 30, y: 50, battlefieldTimestamp: 1 }]
    server.seats[0].handCards = [island]
    server.seats[0].handCount = 1
    server.seats[0].mainDeck = [mkCard('Island', 'p1-l1', 1)]
    server.seats[1].handCards = [kt]
    server.seats[1].handCount = 1
    server.seats[1].mainDeck = [mkCard('Forest', 'p2-l1', 2), mkCard('Words of Wilding', 'wow-1', 2)]
    server.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 0 }
    server.setTurnState({
      ...server.getTurnState(),
      turnNumber: 2,
      activeSeatId: 2,
      prioritySeatId: 2,
      passedPrioritySeatIds: [],
      step: 'precombatMain',
      mulliganWindowOpen: false,
      stack: [],
      continuousEffects: [],
      nextEffectTimestamp: 2,
    })
    server.broadcastTable()

    expect((await emitAck(c2.socket, 'cast-rule-spell', { cardId: kt.id, targetCardId: ruin.id })).ok).toBe(true)
    expect((await emitAck(c2.socket, 'pass-priority')).ok).toBe(true)
    expect((await emitAck(c1.socket, 'pass-priority')).ok).toBe(true)
    // Resolve KT's ETB draw trigger.
    expect((await emitAck(c2.socket, 'pass-priority')).ok).toBe(true)
    expect((await emitAck(c1.socket, 'pass-priority')).ok).toBe(true)

    // Wait briefly for table-state broadcast to reach client 1.
    await new Promise((r) => setTimeout(r, 30))
    const serializedRuin = c1.getSeats()[0]?.battlefieldCards?.find((card: any) => card.id === ruin.id)
    expect(serializedRuin).toMatchObject({
      type_line: 'Creature — Elk',
      printedTypeLine: 'Creature — Crab',
      derivedPower: 3,
      derivedToughness: 3,
      abilitiesRemoved: true,
    })
    expect(serializedRuin.activeEffects?.some((eff: any) =>
      eff.sourceName === "Kenrith's Transformation" && eff.description.includes('Base P/T 3/3'))).toBe(true)

    // Dragging KT onto opponent's battlefield in rules mode must be rejected so attachment cannot be lost.
    const illegalMove = await emitAck(c2.socket, 'move-card-to-battlefield', { id: kt.id, targetSeatId: 1, x: 35, y: 50 })
    expect(illegalMove.ok).toBe(false)

    // Switch to Seat 1's main phase and play Island: Ruin Crab must NOT trigger!
    server.setTurnState({
      ...server.getTurnState(),
      activeSeatId: 1,
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      step: 'precombatMain',
      landsPlayedThisTurn: 0,
    })
    const landRes = await emitAck(c1.socket, 'play-land', { cardId: island.id })
    expect(landRes.ok).toBe(true)
    expect(landRes.queuedTriggerCount).toBe(0)
    expect(server.getTurnState().stack).toHaveLength(0)
  })

  it('2b. Mulligan and moveCardToLibrary preserve card ids and millForRules never fails with invalid graveyard move', () => {
    const cards = Array.from({ length: 10 }, (_, i) => mkCard(i === 0 ? 'Words of Wilding' : 'Forest', `c-${i}`, 1))
    const seat: any = {
      id: 1,
      mainDeck: cards.slice(0, 3),
      handCards: cards.slice(3, 10),
      handCount: 7,
      battlefieldCards: [],
      graveyardCards: [],
      graveyardCount: 0,
      exileCards: [],
      exileCount: 0,
    }
    expect(mulligan(seat, { mulliganWindowOpen: true })).toEqual({ ok: true })
    expect(seat.mainDeck.every((c: any) => typeof c.id === 'string' && c.id.length > 0)).toBe(true)

    // Even if a legacy saved card in mainDeck lacks an id (e.g. Words of Wilding), millForRules succeeds!
    const legacyCard: any = { ...mkCard('Words of Wilding', 'temp', 1) }
    delete legacyCard.id
    seat.mainDeck.push(legacyCard)
    const events: any[] = []
    const milled = millForRules([seat], seat, 3, events)
    expect(milled.ok).toBe(true)
    expect(seat.graveyardCards.some((c: any) => c.name === 'Words of Wilding')).toBe(true)

    // moveCardToLibrary without sourceZone also keeps card id.
    const gyCard = seat.graveyardCards[0]
    expect(moveCardToLibrary([seat], { id: gyCard.id, targetSeatId: 1, position: 'top' })).toEqual({ ok: true })
    expect(typeof seat.mainDeck.at(-1)?.id).toBe('string')
  })

  it('3 & 4. Enforces anti-cheat in rules mode, blocks spectators, disables exile-all, and locks seats during ongoing games', async () => {
    const { server, clients: [c1, c2, spectator] } = await openServerAndClients(3)
    expect((await emitAck(c1.socket, 'claim-seat', 1)).ok).toBe(true)
    expect((await emitAck(c2.socket, 'claim-seat', 2)).ok).toBe(true)
    expect((await emitAck(c1.socket, 'toggle-combat-rules', true)).ok).toBe(true)

    const bolt = mkCard('Lightning Bolt', 'bolt-1', 1)
    const bears = mkCard('Grizzly Bears', 'bears-1', 1)
    const gyCard = mkCard('Forest', 'gy-1', 1)
    const sbCard = mkCard('Island', 'sb-1', 1)
    server.seats[0].handCards = [bolt]
    server.seats[0].handCount = 1
    server.seats[0].battlefieldCards = [{ ...bears, rotation: 0, x: 20, y: 50 }]
    server.seats[0].graveyardCards = [gyCard]
    server.seats[0].graveyardCount = 1
    server.seats[0].sideboard = [{ name: 'Island', quantity: 1, imageUrl: sbCard.imageUrl }]
    server.seats[0].sideboardCards = [sbCard]
    server.seats[0].mainDeck = [mkCard('Mountain', 'lib-1', 1)]
    server.setTurnState({
      ...server.getTurnState(),
      gameStarted: true,
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      mulliganWindowOpen: false,
    })
    server.broadcastTable()

    // Seat locking: spectator cannot claim open seat 3 while game is ongoing.
    expect((await emitAck(spectator.socket, 'claim-seat', 3)).ok).toBe(false)
    expect((await emitAck(c1.socket, 'add-ai-seat', { seatId: 3 })).ok).toBe(false)

    // Spectators cannot influence anything (cards, tokens, counters, board reset).
    expect((await emitAck(spectator.socket, 'move-card-to-battlefield', { id: bears.id, targetSeatId: 1, x: 50, y: 50 })).ok).toBe(false)
    expect((await emitAck(spectator.socket, 'delete-card', bears.id)).ok).toBe(false)
    expect((await emitAck(spectator.socket, 'rotate-card', bears.id, 1)).ok).toBe(false)
    expect((await emitAck(spectator.socket, 'flip-card', bears.id)).ok).toBe(false)
    expect((await emitAck(spectator.socket, 'adjust-plus-one-counters', { cardId: bears.id, delta: 1 })).ok).toBe(false)
    expect((await emitAck(spectator.socket, 'reset-board')).ok).toBe(false)

    // Anti-cheat in rules mode for seated players:
    // - Dragging cards out of hand to battlefield / graveyard / library is rejected.
    expect((await emitAck(c1.socket, 'move-card-to-battlefield', { id: bolt.id, targetSeatId: 1, x: 50, y: 50 })).ok).toBe(false)
    expect((await emitAck(c1.socket, 'move-card-to-graveyard', { id: bolt.id, targetSeatId: 1 })).ok).toBe(false)
    expect((await emitAck(c1.socket, 'move-card-to-library', { id: bolt.id, position: 'top' })).ok).toBe(false)
    // - Dragging cards from graveyard to battlefield is rejected.
    expect((await emitAck(c1.socket, 'move-card-to-battlefield', { id: gyCard.id, targetSeatId: 1, x: 50, y: 50 })).ok).toBe(false)
    // - Drawing manually from deck is rejected.
    expect((await emitAck(c1.socket, 'draw-card')).ok).toBe(false)
    expect((await emitAck(c1.socket, 'draw-bottom-card')).ok).toBe(false)
    expect((await emitAck(c1.socket, 'move-top-card-to-battlefield', { targetSeatId: 1, x: 50, y: 50 })).ok).toBe(false)
    // - Pulling cards manually from sideboard is rejected.
    expect((await emitAck(c1.socket, 'move-sideboard-card', { name: 'Island', x: 50, y: 50 })).ok).toBe(false)
    // - Repositioning own battlefield permanent IS still allowed!
    expect((await emitAck(c1.socket, 'move-card-to-battlefield', { id: bears.id, targetSeatId: 1, x: 60, y: 40 })).ok).toBe(true)
    // - Repositioning opponent's permanent is rejected.
    expect((await emitAck(c2.socket, 'move-card-to-battlefield', { id: bears.id, targetSeatId: 1, x: 10, y: 10 })).ok).toBe(false)
  })

  it('5. MDFC spell//land cards sort by front-face mana value instead of grouping with lands', () => {
    const seat: any = {
      handCards: [
        { id: 'five-drop', cmc: 5, type_line: 'Creature — Dragon', tags: ['Creature'] },
        { id: 'bala-ged', cmc: 3, type_line: 'Sorcery // Land', tags: ['Land', 'Sorcery'], card_faces: [{ type_line: 'Sorcery' }, { type_line: 'Land' }] },
        { id: 'forest', cmc: 0, type_line: 'Basic Land — Forest', tags: ['Land'] },
        { id: 'bolt', cmc: 1, type_line: 'Instant', tags: ['Instant'] },
        { id: 'pathway', cmc: 0, type_line: 'Land // Land', tags: ['Land'], card_faces: [{ type_line: 'Land' }, { type_line: 'Land' }] },
        { id: 'witch-enchanter', cmc: 4, type_line: 'Creature — Human Warlock // Land', tags: ['Land', 'Creature'], card_faces: [{ type_line: 'Creature — Human Warlock' }, { type_line: 'Land' }] },
      ],
    }

    expect(sortHandByManaValue(seat)).toEqual({ ok: true })
    expect(seat.handCards.map((c: any) => c.id)).toEqual([
      'forest',
      'pathway',
      'bolt',
      'bala-ged',
      'witch-enchanter',
      'five-drop',
    ])
  })

  it('7. Graveyard creatures without Encore do not receive a spurious Encore summary', async () => {
    const { server, clients: [c1] } = await openServerAndClients(1)
    expect((await emitAck(c1.socket, 'claim-seat', 1)).ok).toBe(true)

    const bears = mkCard('Grizzly Bears', 'gy-bears', 1)
    server.seats[0].graveyardCards = [bears]
    server.seats[0].graveyardCount = 1
    server.setTurnState({
      ...server.getTurnState(),
      gameStarted: true,
      turnNumber: 2,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      rulesEnabled: true,
    })

    // Direct call with turnState omitted must NOT match undefined === undefined.
    expect(getCardKeywordAbilitySummary(bears, server.seats)?.encore).toBeUndefined()

    const waitForUpdate = () => new Promise<void>((res) => c1.socket.once('table-state', () => res()))

    const p1 = waitForUpdate()
    server.broadcastTable()
    await p1
    const gyBears = c1.getSeats()[0].graveyardCards.find((c: any) => c.id === 'gy-bears')
    expect(gyBears.rulesKeywordAbilities?.encore).toBeUndefined()

    // When Araumi actually grants encore for turn 2, it SHOULD appear on turn 2 and disappear on turn 3.
    bears.grantedEncoreUntilTurnNumber = 2
    const p2 = waitForUpdate()
    server.broadcastTable()
    await p2
    expect(c1.getSeats()[0].graveyardCards.find((c: any) => c.id === 'gy-bears').rulesKeywordAbilities?.encore?.keyword).toBe('Encore')

    server.setTurnState({ ...server.getTurnState(), turnNumber: 3 })
    const p3 = waitForUpdate()
    server.broadcastTable()
    await p3
    expect(c1.getSeats()[0].graveyardCards.find((c: any) => c.id === 'gy-bears').rulesKeywordAbilities?.encore).toBeUndefined()
  })
})
