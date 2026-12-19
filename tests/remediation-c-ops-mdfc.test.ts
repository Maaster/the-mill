import { afterEach, describe, expect, it } from 'vitest'
import { adaptP64fDecision } from '../server/engine/ops/domains/op-context-helpers.mjs'
import { applyTreasureConversionEffects } from '../server/engine/ops/domains/op-continuous-helpers.mjs'
import { putCardInHand, putOntoBattlefieldClean, syncCounts } from '../server/engine/ops/domains/op-zone-helpers.mjs'
import { flipCoinsCount } from '../server/engine/ops/domains/choices-votes-and-types-ops.mjs'
import { applyP64fEntryReplacements } from '../server/engine/domains/choices-and-players.mjs'
import { resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import {
  applyAsEntersCoinOrDice,
  createGraveyardCreatureCopyTokenForRules,
  moveResolvedCreatureToBattlefield,
} from '../server/rules-permanents.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  isCreature,
} from '../server/rules-characteristics.mjs'
import { cardHasRule } from '../server/card-rules.mjs'
import {
  compileOracleCardDefinition,
  diagnoseOracleCard,
} from '../server/card-scripts/oracle-compiler/index.mjs'
import {
  authoredFacesDefinition,
  emptyFrozenSurfaces,
  mergeCardSurfaces,
} from '../server/card-scripts/generated/merge.mjs'

function makeSeat(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    playerName: `Seat ${id}`,
    lifeTotal: 20,
    isEliminated: false,
    mainDeck: [],
    deckCount: 0,
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    manaPool: {},
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, unknown> = {}) {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    step: 'main1',
    nextEffectTimestamp: 1,
    continuousEffects: [],
    playerEffects: [],
    ...overrides,
  }
}

function makeCard(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name,
    type_line: 'Creature — Human',
    oracle_text: '',
    power: '2',
    toughness: '2',
    keywords: [],
    ownerSeatId: 1,
    battlefieldExits: 0,
    ...overrides,
  }
}

afterEach(() => {
  resetRandomIntForTests()
})

describe('Item 6a: P2 Domain-Op Helpers', () => {
  it('putOntoBattlefieldClean passes fromZone string so Grafdigger\'s Cage blocks graveyard & library entry', () => {
    const cage = makeCard('cage-1', "Grafdigger's Cage", {
      type_line: 'Artifact',
      oracle_text: "Creature cards in graveyards and libraries can't enter the battlefield.\nPlayers can't cast spells from graveyards or libraries.",
    })
    const bearFromGy = makeCard('bear-gy', 'Grizzly Bears', { type_line: 'Creature — Bear' })
    const bearFromLib = makeCard('bear-lib', 'Runeclaw Bear', { type_line: 'Creature — Bear' })
    const seat = makeSeat(1, { battlefieldCards: [cage], battlefieldCount: 1 })
    const turnState = makeTurnState()
    const events: unknown[] = []
    const ctx = { seats: [seat], turnState, events }

    const resGy = putOntoBattlefieldClean(ctx, bearFromGy, seat, 'graveyard')
    expect(resGy).toBeNull()
    expect(seat.battlefieldCards.some((c: any) => c.id === 'bear-gy')).toBe(false)

    const resLib = putOntoBattlefieldClean(ctx, bearFromLib, seat, { fromZone: 'library' })
    expect(resLib).toBeNull()
    expect(seat.battlefieldCards.some((c: any) => c.id === 'bear-lib')).toBe(false)
    expect(events).toHaveLength(0)
  })

  it('putOntoBattlefieldClean emits non-cast permanent-entered so Containment Priest exiles entering creature', () => {
    const priest = makeCard('priest-1', 'Containment Priest', {
      type_line: 'Creature — Human Cleric',
      oracle_text: "Flash\nIf a nontoken creature would enter and it wasn't cast, exile it instead.",
    })
    const bear = makeCard('bear-1', 'Grizzly Bears', { type_line: 'Creature — Bear' })
    const seat = makeSeat(1, { battlefieldCards: [priest], battlefieldCount: 1 })
    const turnState = makeTurnState()
    const events: any[] = []
    const ctx = { seats: [seat], turnState, events }

    const entered = putOntoBattlefieldClean(ctx, bear, seat, 'graveyard')
    expect(entered).toBe(bear)
    expect(events.some((e) => e.type === 'permanent-entered' && e.cardId === 'bear-1' && e.wasCast !== true)).toBe(true)

    applyP64fEntryReplacements([seat], turnState, events, {
      findBattlefieldCard,
      deriveCardCharacteristics,
      isCreature,
      cardHasRule,
      shuffleCards: (cards: unknown[]) => cards,
    })

    expect(seat.battlefieldCards.some((c: any) => c.id === 'bear-1')).toBe(false)
    expect(seat.exileCards.some((c: any) => c.id === 'bear-1')).toBe(true)
  })

  it('syncCounts updates seat.deckCount from mainDeck.length', () => {
    const seat = makeSeat(1, {
      mainDeck: [makeCard('d1', 'Forest'), makeCard('d2', 'Mountain')],
      deckCount: 0,
      handCards: [makeCard('h1', 'Island')],
      handCount: 0,
    })
    syncCounts(seat)
    expect(seat.deckCount).toBe(2)
    expect((seat as any).mainDeckCount).toBeUndefined()
    expect(seat.handCount).toBe(1)
  })

  it('putCardInHand updates seat.handCount', () => {
    const seat = makeSeat(1)
    putCardInHand(seat, makeCard('c1', 'Plains'))
    expect(seat.handCards).toHaveLength(1)
    expect(seat.handCount).toBe(1)
  })

  it('adaptP64fDecision returns null when chooseCards / chooseObjects has empty options', () => {
    const ctx = { seats: [makeSeat(1)], stackObject: { controllerSeatId: 1 } }
    expect(adaptP64fDecision(ctx, { kind: 'chooseCards', cards: [] })).toBeNull()
    expect(adaptP64fDecision(ctx, { kind: 'chooseObjects', options: [] })).toBeNull()
    expect(adaptP64fDecision(ctx, { kind: 'chooseCards', cardIds: [] })).toBeNull()
  })

  it('applyTreasureConversionEffects uses sourceExits and lockedObjects so LKI resets stop conversion', () => {
    const source = makeCard('src-1', 'Kitesail Larcenist', { battlefieldExits: 1 })
    const target = makeCard('tgt-1', 'Grizzly Bears', { battlefieldExits: 2 })
    const seat = makeSeat(1, { battlefieldCards: [source, target], battlefieldCount: 2 })
    const turnState = makeTurnState()
    const ctx = {
      seats: [seat],
      turnState,
      stackObject: { sourceCardId: source.id, controllerSeatId: 1 },
    }

    applyTreasureConversionEffects(ctx, target, 'whileSourceOnBattlefield', true)
    expect(turnState.continuousEffects.length).toBeGreaterThanOrEqual(3)
    for (const eff of turnState.continuousEffects as any[]) {
      expect(eff.sourceExits).toBe(1)
      expect(eff.lockedObjects).toEqual([{ cardId: 'tgt-1', exits: 2 }])
      expect(eff.sourceBattlefieldExits).toBeUndefined()
      expect(eff.targetBattlefieldExits).toBeUndefined()
    }

    // Active while source and target have matching exits
    let derived = deriveCardCharacteristics(target, turnState.continuousEffects, [seat], turnState)
    expect(derived.typeLine).toMatch(/Artifact/i)
    expect(derived.typeLine).toMatch(/Treasure/i)
    expect(derived.typeLine).not.toMatch(/Creature/i)

    // Target leaves and returns (battlefieldExits increments): lockedObjects no longer matches
    target.battlefieldExits = 3
    derived = deriveCardCharacteristics(target, turnState.continuousEffects, [seat], turnState)
    expect(derived.typeLine).toMatch(/Creature/i)

    // Restore target exits, increment source exits: whileSourceOnBattlefield no longer matches
    target.battlefieldExits = 2
    source.battlefieldExits = 2
    derived = deriveCardCharacteristics(target, turnState.continuousEffects, [seat], turnState)
    expect(derived.typeLine).toMatch(/Creature/i)
  })

  it('flipCoinsCount uses flipCoinForPlayer and respects Krark\'s Thumb', () => {
    const thumb = makeCard('thumb-1', "Krark's Thumb", {
      type_line: 'Legendary Artifact',
      oracle_text: 'If you would flip a coin, instead flip two coins and ignore one.',
    })
    const seat = makeSeat(1, { battlefieldCards: [thumb], battlefieldCount: 1 })
    const turnState = makeTurnState()
    const events: any[] = []
    const ctx = {
      seats: [seat],
      turnState,
      events,
      stackObject: { controllerSeatId: 1 },
    }

    // First coin tails (0), second coin heads (1) -> Thumb wins!
    let calls = 0
    setRandomIntForTests(() => (calls++ % 2 === 0 ? 0 : 1))

    flipCoinsCount.execute(ctx, { op: 'flipCoinsCount', player: 'you', count: 2 })
    expect(events).toHaveLength(2)
    for (const ev of events) {
      expect(ev.type).toBe('coin-flipped')
      expect(ev.won).toBe(true)
      expect(ev.result).toBe('heads')
      expect(ev.flips).toEqual([false, true])
    }
  })
})

describe('Item 6b: ETB Coin Flips & scryfallUri', () => {
  it('applyAsEntersCoinOrDice respects flip.won === true with Krark\'s Thumb', () => {
    const thumb = makeCard('thumb-1', "Krark's Thumb", {
      type_line: 'Legendary Artifact',
      oracle_text: 'If you would flip a coin, instead flip two coins and ignore one.',
    })
    const sentry = makeCard('sentry-1', 'Molten Sentry', {
      type_line: 'Creature — Elemental',
      oracle_text: 'As this creature enters, flip a coin. If the coin comes up heads, this creature enters as a 5/2 creature with haste. If it comes up tails, this creature enters as a 2/5 creature with defender.',
      power: '*',
      toughness: '*',
    })
    const seat = makeSeat(1, { battlefieldCards: [thumb], battlefieldCount: 1 })
    const turnState = makeTurnState()
    const events: any[] = []

    // First flip tails (0), second flip heads (1): flip.flips[0] is false, but flip.won is true!
    let calls = 0
    setRandomIntForTests(() => (calls++ === 0 ? 0 : 1))

    applyAsEntersCoinOrDice([seat], turnState, seat, sentry, events)
    expect(sentry.power).toBe('5')
    expect(sentry.toughness).toBe('2')
    expect(sentry.keywords).toContain('Haste')
    expect(events[0]?.won).toBe(true)
  })

  it('moveResolvedCreatureToBattlefield skips applyAsEntersCoinOrDice for morphCast and disguiseCast spells', () => {
    for (const flag of ['morphCast', 'disguiseCast'] as const) {
      const kw = flag === 'morphCast' ? 'Morph' : 'Disguise'
      const sentry = makeCard(`sentry-${flag}`, 'Molten Sentry', {
        type_line: 'Creature — Elemental',
        oracle_text: 'As this creature enters, flip a coin. If the coin comes up heads, this creature enters as a 5/2 creature with haste. If it comes up tails, this creature enters as a 2/5 creature with defender.',
        power: '*',
        toughness: '*',
        keywords: [kw],
      })
      const seat = makeSeat(1)
      const turnState = makeTurnState()
      const events: any[] = []
      const res = moveResolvedCreatureToBattlefield([seat], {
        id: `stack-${flag}`,
        kind: 'spell',
        controllerSeatId: 1,
        ownerSeatId: 1,
        permanentType: 'creature',
        [flag]: true,
        cardSnapshot: sentry,
      }, turnState, events)

      expect(res.ok).toBe(true)
      expect(events.some((e) => e.type === 'coin-flipped')).toBe(false)
      const entered: any = seat.battlefieldCards.find((c: any) => c.id === sentry.id)
      expect(entered).toBeTruthy()
      expect(entered!.power).toBe('*')
      expect(entered!.toughness).toBe('*')
    }
  })

  it('createGraveyardCreatureCopyTokenForRules emits scryfallUri (not scryUri) on permanent-entered', () => {
    const gyCard = makeCard('gy-1', 'Grizzly Bears', {
      type_line: 'Creature — Bear',
      cmc: 2,
      scryfall_uri: 'https://scryfall.com/card/test/1',
    })
    const seat = makeSeat(1, { graveyardCards: [gyCard], graveyardCount: 1 })
    const turnState = makeTurnState()
    const events: any[] = []
    createGraveyardCreatureCopyTokenForRules(
      [seat],
      turnState,
      { controllerSeatId: 1, ownerSeatId: 1 },
      { targetCardId: 'gy-1', manaValue: 2 },
      events,
    )
    const entered = events.find((e) => e.type === 'permanent-entered')
    expect(entered).toBeTruthy()
    expect(entered.scryfallUri).toBe('https://scryfall.com/card/test/1')
    expect('scryUri' in entered).toBe(false)
  })
})

describe('Item 6c: MDFC Land Pipeline', () => {
  it('oracle-compiler fails closed when a non-transforming DFC back-face land has uncompiled Oracle text', () => {
    const mdfcCard = {
      name: 'Test Bolt // Test Peak',
      type_line: 'Instant // Land',
      oracle_text: '',
      card_faces: [
        {
          name: 'Test Bolt',
          type_line: 'Instant',
          mana_cost: '{R}',
          oracle_text: 'Test Bolt deals 3 damage to any target.',
        },
        {
          name: 'Test Peak',
          type_line: 'Land',
          mana_cost: '',
          oracle_text: 'This land enters tapped.\n{T}: Add {R}.',
        },
      ],
    }

    expect(compileOracleCardDefinition(mdfcCard)).toBeNull()
    const diag = diagnoseOracleCard(mdfcCard)
    expect(diag.definition).toBeNull()
    expect(diag.reason).toBe('land-back-uncompiled')
    expect(diag.unparsed).toEqual(['This land enters tapped.', '{T}: Add {R}.'])
  })

  it('merge.mjs allows authored.land on spell-front MDFCs in allowsLandField', () => {
    const mdfcCard = {
      name: 'Test Bolt // Test Peak',
      type_line: 'Instant // Land',
      oracle_text: '',
      card_faces: [
        {
          name: 'Test Bolt',
          type_line: 'Instant',
          mana_cost: '{R}',
          oracle_text: 'Test Bolt deals 3 damage to any target.',
        },
        {
          name: 'Test Peak',
          type_line: 'Land',
          mana_cost: '',
          oracle_text: 'This land enters tapped.\n{T}: Add {R}.',
        },
      ],
    }
    const authored = {
      name: mdfcCard.name,
      faces: [
        {
          abilities: [
            {
              kind: 'spell',
              manaCost: { generic: 0, red: 1 },
              effect: [
                {
                  type: 'effectProgram',
                  label: 'Draw a card.',
                  program: [{ op: 'draw', players: 'you', amount: 1 }],
                },
              ],
            },
          ],
        },
        { abilities: [] },
      ],
      land: [null, { entry: { kind: 'tapped' }, productions: [{ produces: ['R'] }] }],
    }

    const def = authoredFacesDefinition(mdfcCard, authored)
    expect(def).toBeTruthy()
    expect(def.authoredLand).toEqual(authored.land)
  })

  it('merge.mjs checks /\\bLand\\b/i (not strict === "Land") when verifying stored land definitions', () => {
    // A non-transforming DFC with back face "Land — Mountain" and empty oracle text compiles in oracle-compiler,
    // and mergeCardSurfaces must reject it when surfaces.land[1] is missing (matching /\bLand\b/i, not only === 'Land').
    const mdfcSubtypeLand = {
      name: 'Test Shock // Test Mountain',
      type_line: 'Instant // Land — Mountain',
      oracle_text: '',
      card_faces: [
        {
          name: 'Test Shock',
          type_line: 'Instant',
          mana_cost: '{R}',
          oracle_text: 'Test Shock deals 2 damage to any target.',
        },
        {
          name: 'Test Mountain',
          type_line: 'Land — Mountain',
          mana_cost: '',
          oracle_text: '',
        },
      ],
    }

    expect(() => mergeCardSurfaces(mdfcSubtypeLand, emptyFrozenSurfaces(mdfcSubtypeLand)))
      .toThrow(/its land face has no stored land definition/i)
  })
})
