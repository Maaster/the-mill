import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { createReadOnlyCardCatalog } from '../server/card-catalog.mjs'
import { parseFlexibleDecklist, resolveDeckFromCatalog } from '../server/ai/deck-loader.mjs'
import { runHeadlessBatch } from '../server/ai/headless-runner.mjs'
import { isValidKeywordValues } from '../server/rules-characteristics.mjs'
import { matchesObject } from '../server/engine/filters.mjs'
import { activateManaAbility, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'
import { STANDARD_DUNGEONS } from '../shared/dungeon-rooms.ts'
import { getSeatPlayPermissionView } from '../server/table-view.mjs'

describe('AI Phase 2: Deck-pool loader & headless self-play runner', () => {
  it('parses Moxfield/Archidekt/MTGA export formats with set codes, collector numbers, foil tags, and single-slash MDFCs', () => {
    const text = `
// Comment line
Commander
1 Umbris, Fear Manifest (VOC) 38 *F*

Deck
1 Bala Ged Recovery / Bala Ged Sanctuary (ZNR) 180
1 Changeling Outcast (PLST) MH1-82 [Evasion]
1 Ashiok, Wicked Manipulator (PWOE) 78p
4x Island (FDN) 274

Sideboard
2 Negate (MOM) 68
`
    const parsed = parseFlexibleDecklist(text)
    expect(parsed.commanders).toEqual([{ name: 'Umbris, Fear Manifest', quantity: 1 }])
    expect(parsed.main).toEqual([
      { name: 'Bala Ged Recovery / Bala Ged Sanctuary', quantity: 1 },
      { name: 'Changeling Outcast', quantity: 1 },
      { name: 'Ashiok, Wicked Manipulator', quantity: 1 },
      { name: 'Island', quantity: 4 },
    ])
    expect(parsed.sideboard).toEqual([{ name: 'Negate', quantity: 2 }])
  })

  it('completes headless AI-vs-AI games cleanly between two baseline decks without deadlocking', async () => {
    const catalog = await createReadOnlyCardCatalog(resolve('data/cards.sqlite'))
    try {
      const greenDeckText = `
Commander
1 Omnath, Locus of Mana

Deck
40 Forest
15 Llanowar Elves
24 Grizzly Bears
20 Leatherback Baloth
`
      const redDeckText = `
Commander
1 Krenko, Mob Boss

Deck
40 Mountain
24 Goblin Piker
15 Lightning Bolt
20 Shivan Dragon
`
      const deck1 = resolveDeckFromCatalog(parseFlexibleDecklist(greenDeckText), catalog, { deckName: 'Mono-Green Baseline' })
      const deck2 = resolveDeckFromCatalog(parseFlexibleDecklist(redDeckText), catalog, { deckName: 'Mono-Red Baseline' })
      expect(deck1.missingCards).toEqual([])
      expect(deck2.missingCards).toEqual([])

      const fastCatalog = {
        ...catalog,
        getStatus: () => ({ ready: true }),
        isImporting: () => false,
        getCreatureTypes: () => ['Elf', 'Druid', 'Bear', 'Beast', 'Goblin', 'Dragon', 'Warrior', 'Human'],
        findCardsByType: () => [],
      }

      const summary = await runHeadlessBatch({
        decks: [deck1, deck2],
        games: 1,
        seed: 101,
        maxTurns: 4,
        maxTotalActions: 90,
        cardCatalog: fastCatalog,
      })

      expect(summary.uniqueErrors).toEqual([])
      expect(summary.errors).toBe(0)
      expect(summary.games).toBe(1)
      expect(summary.completed + summary.turnLimitDraws + summary.actionLimitDraws).toBe(1)

      const pod4 = await runHeadlessBatch({
        decks: [deck1, deck2],
        games: 1,
        players: 4,
        seed: 404,
        maxTurns: 3,
        maxTotalActions: 90,
        cardCatalog: fastCatalog,
      })

      expect(pod4.uniqueErrors).toEqual([])
      expect(pod4.errors).toBe(0)
      expect(pod4.results[0]?.players).toBe(4)
    } finally {
      catalog.close()
    }
  }, 120000)

  it('regression: accepts catalog numeric keywords (Impending/Modular/Saddle/etc.) and null-seat opponent filters', () => {
    expect(isValidKeywordValues({ Impending: 5, Modular: 2, Saddle: 3, Fabricate: 1, Devour: 2, Amplify: 1, Hideaway: 4, Ripple: 4, Teamwork: 2 })).toBe(true)
    const ctx = { seats: [], turnState: { turnNumber: 1 }, stackObject: { controllerSeatId: 1 } }
    expect(() => matchesObject(ctx, { id: 'c1', name: 'Card', type_line: 'Creature' }, null, 1, { owner: 'opponents' })).not.toThrow()
  })

  it('regression (CR 701.49a): venturing with no Dungeon on battlefield prompts for a standard AFR Dungeon and enters room 0', () => {
    const seats = [
      {
        id: 1,
        occupied: true,
        resumeToken: 'p1',
        isEliminated: false,
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        handCards: [],
        battlefieldCards: [],
        battlefieldCount: 0,
        graveyardCards: [],
        exileCards: [],
        mainDeck: [],
      },
    ]
    const turnState: Record<string, any> = {
      rulesEnabled: true,
      gameStarted: true,
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      stack: [
        {
          id: 'stack-venture-1',
          kind: 'triggeredAbility',
          controllerSeatId: 1,
          sourceCardId: 'src-1',
          label: 'Venture trigger',
          targets: [],
          instructions: [{ type: 'effectProgram', program: [{ do: 'venture' }] }],
        },
      ],
    }

    const step1 = resolveTopOfStack(seats, turnState)
    expect(step1.ok).toBe(true)
    expect(turnState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(turnState.pendingKeywordChoice?.decision?.options?.map((o: any) => o.label)).toEqual(STANDARD_DUNGEONS)

    const step2 = resolvePendingKeywordChoice(seats, turnState, 1, { value: 'new:Lost Mine of Phandelver' })
    expect(step2.ok).toBe(true)
    const dungeon: any = seats[0].battlefieldCards.find((c: any) => c.name === 'Lost Mine of Phandelver')
    expect(dungeon).toBeDefined()
    expect(dungeon?.dungeonRoom).toBe(0)
    expect(turnState.pendingKeywordChoice).toBeFalsy()
  })

  it('regression (CR 605.3a): allows activating mana abilities during payCost even when prioritySeatId is null and refreshes canPay', () => {
    const seats = [
      {
        id: 1,
        occupied: true,
        resumeToken: 'p1',
        isEliminated: false,
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        handCards: [],
        battlefieldCards: [
          {
            id: 'plains-1',
            name: 'Plains',
            type_line: 'Basic Land — Plains',
            rotation: 0,
            basicLandManaColor: 'white',
            landManaOptions: ['white'],
          },
        ],
        graveyardCards: [],
        exileCards: [],
        mainDeck: [],
      },
    ]
    const turnState: Record<string, any> = {
      rulesEnabled: true,
      gameStarted: true,
      turnNumber: 2,
      activeSeatId: 1,
      prioritySeatId: null,
      step: 'upkeep',
      stack: [],
      pendingKeywordChoice: {
        kind: 'effect-decision',
        chooserSeatId: 1,
        decision: {
          type: 'payCost',
          chooserSeatId: 1,
          prompt: 'Pay {W}?',
          mana: { white: 1 },
          canPay: false,
          payLabel: 'Pay {W}',
          declineLabel: 'Decline',
        },
      },
    }

    const tapRes = activateManaAbility(seats, turnState, 1, 'plains-1')
    expect(tapRes.ok).toBe(true)
    expect(seats[0].manaCounters.white).toBe(1)
    expect(turnState.pendingKeywordChoice.decision.canPay).toBe(true)
  })

  it('regression: getSeatPlayPermissionView exposes static additionalLandPlays (Exploration) and unlimitedLandPlays (Fastbond)', async () => {
    const catalog = await createReadOnlyCardCatalog(resolve('data/cards.sqlite'))
    try {
      const exploration = catalog.findPlayableCardByName('Exploration')
      const fastbond = catalog.findPlayableCardByName('Fastbond')
      const seats = [
        {
          id: 1,
          battlefieldCards: [{ ...exploration, id: 'exp-1' }],
        },
        {
          id: 2,
          battlefieldCards: [{ ...fastbond, id: 'fb-1' }],
        },
      ]
      const ts = { rulesEnabled: true, turnNumber: 1, activeSeatId: 1 }
      expect(getSeatPlayPermissionView(seats, ts, seats[0])).toMatchObject({ additionalLandPlays: 1 })
      expect(getSeatPlayPermissionView(seats, ts, seats[1])).toMatchObject({ unlimitedLandPlays: true })
    } finally {
      catalog.close()
    }
  })
})
