import { beforeAll, describe, expect, it } from 'vitest'
import { io as createClientSocket } from 'socket.io-client'
import '../server/engine/index.mjs'
import { getCardSpellDefinition, getPlayerStatics, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { probeJudgeAction } from '../server/judge/action-probe.mjs'
import { deriveCardCharacteristics, withDerivationCache } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-engine.mjs'
import { createTableServer } from '../server.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const NAMES = [
  'Humility',
  'Opalescence',
  'Blood Moon',
  'Urborg, Tomb of Yawgmoth',
  "Painter's Servant",
  'Glorious Anthem',
  'Grizzly Bears',
  'Rule of Law',
  'Giant Growth',
  'Forest',
]

let cards: Map<string, any>
let mockCatalog: any

beforeAll(async () => {
  cards = await loadCommanderCardMap(NAMES)
  mockCatalog = {
    getStatus: () => ({ ready: true, count: cards.size }),
    isImporting: () => false,
    getCreatureTypes: () => ['Bear'],
    findPlayableCardByName: (name: string) => cards.get(name),
    findCardByName: (name: string) => cards.get(name),
    findCardsByNameFragment: () => [],
    findSupplementalCards: () => [],
  }
})

describe('Scoped derivation cache, Rule of Law sync, and turn-state/table-state ordering', () => {
  it('withDerivationCache returns identical derived characteristics, appliedEffects, and player statics', () => {
    const game = familyTable(cards) as any
    const painter = game.put(1, "Painter's Servant", 'painter')
    painter.chosenColor = 'U'
    game.put(1, 'Humility', 'humility')
    game.put(1, 'Opalescence', 'opalescence')
    game.put(1, 'Glorious Anthem', 'anthem')
    game.put(1, 'Urborg, Tomb of Yawgmoth', 'urborg')
    game.put(2, 'Blood Moon', 'blood-moon')
    game.put(2, 'Rule of Law', 'rol')
    game.put(1, 'Grizzly Bears', 'bears')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const allCards = [...game.seats[0].battlefieldCards, ...game.seats[1].battlefieldCards]

    const uncached = allCards.map((c: any) => {
      const applied: any[] = []
      const derived = deriveCardCharacteristics(c, game.state.continuousEffects, game.seats, game.state, { collectAppliedEffects: applied })
      return { id: c.id, derived, appliedCount: applied.length }
    })
    const uncachedStatics = getPlayerStatics(game.seats, game.state, 1)

    const cached = withDerivationCache(game.seats, game.state, () => {
      // First pass populates cache (without collectAppliedEffects), second pass reads from cache WITH collectAppliedEffects
      for (const c of allCards) {
        deriveCardCharacteristics(c, game.state.continuousEffects, game.seats, game.state)
      }
      const secondPass = allCards.map((c: any) => {
        const applied: any[] = []
        const derived = deriveCardCharacteristics(c, game.state.continuousEffects, game.seats, game.state, { collectAppliedEffects: applied })
        return { id: c.id, derived, appliedCount: applied.length }
      })
      const statics1 = getPlayerStatics(game.seats, game.state, 1)
      const statics2 = getPlayerStatics(game.seats, game.state, 1)
      expect(statics2).toBe(statics1)
      return { secondPass, statics: statics1 }
    })

    expect(cached.secondPass).toEqual(uncached)
    expect(cached.statics).toEqual(uncachedStatics)
  })

  it('Rule of Law spell limit uses spellCastCountsBySeatThisTurn in both castSpell and probeJudgeAction', () => {
    const game = familyTable(cards) as any
    game.put(2, 'Rule of Law', 'rol')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const growth = game.put(1, 'Giant Growth', 'growth', 'handCards')
    game.state.spellCastCountsBySeatThisTurn = { 1: 1 }
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const castRes = castSpell(
      game.seats,
      game.state,
      1,
      growth.id,
      getCardSpellDefinition(growth),
      { targetCardId: bears.id },
      [],
      {},
    ) as any
    expect(castRes.ok).toBe(false)
    expect(castRes.error).toMatch(/more than one spell/i)

    const probeRes = probeJudgeAction({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: 1,
      cardId: growth.id,
      actionType: 'cast',
    })
    expect(probeRes.blockers.some((b: any) => b.code === 'spell_limit_reached' && b.sourceName === 'Rule of Law')).toBe(true)
  })

  it('emits turn-state before table-state on connect and broadcastTable so rulesEnabled overlays render immediately', async () => {
    const server = await createTableServer({
      testMode: true,
      port: 0,
      host: '127.0.0.1',
      cardCatalog: mockCatalog,
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      loadSavedPlayersFromDisk: false,
    })
    const port = await server.listen(0, '127.0.0.1')
    const events: string[] = []
    const client = createClientSocket(`http://127.0.0.1:${port}`, { transports: ['websocket'] })
    client.on('turn-state', () => events.push('turn-state'))
    client.on('table-state', () => events.push('table-state'))

    try {
      await new Promise<void>((resolve) => {
        const check = () => { if (events.length >= 2) resolve() }
        client.on('turn-state', check)
        client.on('table-state', check)
      })
      expect(events.slice(0, 2)).toEqual(['turn-state', 'table-state'])

      events.length = 0
      server.broadcastTable()
      await new Promise<void>((resolve) => {
        const check = () => { if (events.length >= 2) resolve() }
        client.on('turn-state', check)
        client.on('table-state', check)
      })
      expect(events.slice(0, 2)).toEqual(['turn-state', 'table-state'])
    } finally {
      client.disconnect()
      await server.close()
    }
  })

  it('withDerivationCache battlefieldIndex preserves overlaid ruleStatics and attachment modifiers', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const copiedPainter = game.put(1, 'Grizzly Bears', 'copied-painter')
    copiedPainter.sculptingSteelCopied = true
    copiedPainter.copiedCardRuleStatics = ['paintersServantAllZonesColor']
    copiedPainter.chosenColor = 'R'
    const equip = game.put(1, 'Forest', 'equip-mock')
    equip.attachedToCardId = bears.id
    equip.attachedBasePower = 5
    equip.attachedBaseToughness = 5

    const uncachedBears = deriveCardCharacteristics(bears, game.state.continuousEffects, game.seats, game.state)
    const cachedBears = withDerivationCache(game.seats, game.state, () =>
      deriveCardCharacteristics(bears, game.state.continuousEffects, game.seats, game.state))

    expect(cachedBears).toEqual(uncachedBears)
    expect(cachedBears.power).toBe(5)
    expect(cachedBears.toughness).toBe(5)
    expect(cachedBears.colors).toContain('R')
  })
})
