import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { ruleDefinitionWithStatics as getCardRuleDefinition } from './support/rule-view'
import { castSpell, playBasicLand } from '../server/rules-engine.mjs'

type Card = Record<string, any>
type Seat = Record<string, any>
type State = Record<string, any>

const cardNames = ['Crucible of Worlds', 'Darksteel Monolith', 'Forest', 'Island']
let cards = new Map<string, Card>()

async function loadCards() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cardNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`
    SELECT id, name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
      keyword_costs, oracle_text, produced_mana, card_faces, legalities
    FROM cards WHERE name IN (${escapedNames})
  `)[0]?.values ?? []
  const loaded = new Map<string, Card>()
  for (const row of rows) {
    const [
      id, name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
      keywordCosts, oracleText, producedMana, faceData, legalities,
    ] = row as Array<string | number | null>
    if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal') continue
    const cardName = String(name)
    if (loaded.has(cardName)) continue
    loaded.set(cardName, {
      id: String(id),
      name: cardName,
      type_line: String(typeLine ?? ''),
      cmc: Number(cmc ?? 0),
      mana_cost: String(manaCost ?? ''),
      colors: JSON.parse(String(colors ?? '[]')),
      keywords: JSON.parse(String(keywords ?? '[]')),
      keywordValues: JSON.parse(String(keywordValues ?? '{}')),
      keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
      oracle_text: String(oracleText ?? ''),
      produced_mana: JSON.parse(String(producedMana ?? '[]')),
      card_faces: JSON.parse(String(faceData ?? '[]')),
    })
  }
  database.close()
  return loaded
}

function createSeat(id = 1): Seat {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: {},
    restrictedManaCounters: {},
  }
}

function createState(overrides: State = {}): State {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    prioritySeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    landPlaysThisTurn: 0,
    ...overrides,
  }
}

function cardFromProfile(name: string, overrides: Card = {}): Card {
  const card = cards.get(name)
  if (!card) throw new Error(`Missing local card profile for ${name}`)
  return { ...structuredClone(card), ...overrides }
}

beforeAll(async () => {
  cards = await loadCards()
})

describe('artifact graveyard and recursion issue #301', () => {
  it('loads structured profiles for both assigned cards', () => {
    expect([...cards.keys()].sort()).toEqual([...cardNames].sort())
    const crucible = getCardRuleDefinition(cardFromProfile('Crucible of Worlds'))
    expect(crucible?.mayPlayLandsFromGraveyard).toBe(true)
    const monolith = getCardRuleDefinition(cardFromProfile('Darksteel Monolith'))
    expect(monolith?.mayCastColorlessSpellsFromHandWithoutManaOnceEachTurn).toBe(true)
    for (const name of cardNames.slice(0, 2)) {
      expect(getCardSpellDefinition(cardFromProfile(name)), name).toBeTruthy()
    }
  })

  it('allows one land play from its controller’s graveyard with a tapped Crucible', () => {
    const seat = createSeat()
    const crucible = cardFromProfile('Crucible of Worlds', { ownerSeatId: 1, rotation: 90 })
    const forest = cardFromProfile('Forest', { id: 'crucible-forest', ownerSeatId: 1 })
    const island = cardFromProfile('Island', { id: 'crucible-island', ownerSeatId: 1 })
    seat.battlefieldCards.push(crucible)
    seat.graveyardCards.push(forest, island)
    const seats = [seat]
    const turn = createState()

    expect(playBasicLand(seats, turn, 1, forest.id, { sourceZone: 'graveyard' }).ok).toBe(true)
    expect(seat.graveyardCards).toContain(island)
    expect(seat.battlefieldCards.some((card: Card) => card.id === forest.id)).toBe(true)
    expect(playBasicLand(seats, turn, 1, island.id, { sourceZone: 'graveyard' }).ok).toBe(false)
  })

  it('does not grant graveyard land plays without Crucible of Worlds', () => {
    const seat = createSeat()
    const forest = cardFromProfile('Forest', { id: 'no-crucible-forest', ownerSeatId: 1 })
    seat.graveyardCards.push(forest)
    expect(playBasicLand([seat], createState(), 1, forest.id, {
      sourceZone: 'graveyard',
    }).ok).toBe(false)
  })

  it('offers the free alternative cost once for each controlled Darksteel Monolith', () => {
    const seat = createSeat()
    const first = cardFromProfile('Darksteel Monolith', { id: 'monolith-one', ownerSeatId: 1 })
    const second = cardFromProfile('Darksteel Monolith', { id: 'monolith-two', ownerSeatId: 1 })
    const spell = (id: string): Card => ({
      id,
      name: `Colorless spell ${id}`,
      ownerSeatId: 1,
      type_line: 'Instant',
      cmc: 4,
      mana_cost: '{4}',
      colors: [],
      keywords: [],
    })
    const spellDefinition = {
      speed: 'instant',
      manaCost: { generic: 4 },
      instructions: [],
    }
    seat.battlefieldCards.push(first, second)
    const firstSpell = spell('monolith-spell-one')
    seat.handCards.push(firstSpell)
    const seats = [seat]
    const turn = createState()

    expect(castSpell(
      seats, turn, 1, firstSpell.id, spellDefinition, {}, [], {
        darksteelMonolithFreeCast: true,
      },
    ).ok).toBe(true)
    expect(first.darksteelMonolithFreeCastTurnNumber).toBe(1)
    expect(second.darksteelMonolithFreeCastTurnNumber).toBeUndefined()
    expect(seat.manaCounters.colorless).toBe(0)

    const secondSpell = spell('monolith-spell-two')
    seat.handCards.push(secondSpell)
    turn.prioritySeatId = 1
    expect(castSpell(
      seats, turn, 1, secondSpell.id, spellDefinition, {}, [], {
        darksteelMonolithFreeCast: true,
      },
    ).ok).toBe(true)
    expect(second.darksteelMonolithFreeCastTurnNumber).toBe(1)

    const thirdSpell = spell('monolith-spell-three')
    seat.handCards.push(thirdSpell)
    turn.prioritySeatId = 1
    expect(castSpell(
      seats, turn, 1, thirdSpell.id, spellDefinition, {}, [], {
        darksteelMonolithFreeCast: true,
      }).ok).toBe(false)
  })

  it('rejects the Darksteel Monolith alternative cost for a colored spell', () => {
    const seat = createSeat()
    const monolith = cardFromProfile('Darksteel Monolith', { ownerSeatId: 1 })
    const coloredSpell = {
      id: 'colored-spell',
      name: 'Colored spell',
      ownerSeatId: 1,
      type_line: 'Instant',
      cmc: 1,
      mana_cost: '{U}',
      colors: ['U'],
      keywords: [],
    }
    seat.battlefieldCards.push(monolith)
    seat.handCards.push(coloredSpell)
    expect(castSpell(
      [seat], createState(), 1, coloredSpell.id, {
        speed: 'instant',
        manaCost: { blue: 1 },
        instructions: [],
      }, {}, [], { darksteelMonolithFreeCast: true },
    ).ok).toBe(false)
    expect(monolith.darksteelMonolithFreeCastTurnNumber).toBeUndefined()
  })

  it('still applies spell-cost increases to Darksteel Monolith’s alternate cost', () => {
    const seat = createSeat()
    const monolith = cardFromProfile('Darksteel Monolith', { ownerSeatId: 1 })
    const thorn = {
      id: '008a3241-df86-4d80-88f9-912b0363d030',
      name: 'Thorn of Amethyst',
      ownerSeatId: 1,
      type_line: 'Artifact',
    }
    const spell = {
      id: 'taxed-colorless-spell',
      name: 'Taxed colorless spell',
      ownerSeatId: 1,
      type_line: 'Instant',
      cmc: 4,
      mana_cost: '{4}',
      colors: [],
      keywords: [],
    }
    seat.battlefieldCards.push(monolith, thorn)
    seat.handCards.push(spell)
    seat.manaCounters.colorless = 1

    expect(castSpell(
      [seat], createState(), 1, spell.id, {
        speed: 'instant',
        manaCost: { generic: 4 },
        instructions: [],
      }, {}, [], { darksteelMonolithFreeCast: true },
    ).ok).toBe(true)
    expect(seat.manaCounters.colorless).toBe(0)
    expect(monolith.darksteelMonolithFreeCastTurnNumber).toBe(1)
  })
})
