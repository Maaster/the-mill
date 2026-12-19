import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { advanceCombatStep, advanceTurnWithCombat, passPriority } from '../server/combat-rules.mjs'
import { getCardLandRulesDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'

const landNames = [
  'Cori Mountain Monastery',
  'Hidden Cataract',
  'Hidden Courtyard',
  'Hidden Necropolis',
  'Hidden Nursery',
  'Hidden Volcano',
  'Nivix, Aerie of the Firemind',
]

const hiddenColors: Record<string, 'blue' | 'white' | 'black' | 'green' | 'red'> = {
  'Hidden Cataract': 'blue',
  'Hidden Courtyard': 'white',
  'Hidden Necropolis': 'black',
  'Hidden Nursery': 'green',
  'Hidden Volcano': 'red',
}

function createSeat(id = 1): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    mainDeck: [] as ReturnType<typeof createCard>[],
    deckCount: 0,
    handCards: [] as ReturnType<typeof createCard>[],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [] as ReturnType<typeof createCard>[],
    graveyardCards: [] as ReturnType<typeof createCard>[],
    graveyardCount: 0,
    exileCards: [] as ReturnType<typeof createCard>[],
    exileCount: 0,
  }
}

function createTurnState(): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as Record<string, unknown>[],
    continuousEffects: [],
    replacementEffects: [],
    landPlayUsedThisTurn: false,
  }
}

function createCard(
  id: string,
  name: string,
  type_line: string,
  oracle_text = '',
  cmc = 0,
  mana_cost = '',
  produced_mana: string[] = [],
): any {
  const card = {
    id,
    ownerSeatId: 1,
    name,
    type_line,
    mana_cost,
    cmc,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana,
    oracle_text,
    card_faces: [],
    tokens: [],
    scryfall_uri: `local:${name}`,
    imageUrl: '',
    rotation: 0,
    x: 50,
    y: 50,
  }
  return {
    ...card,
    ...(getCardLandRulesDefinition(card)
      ? { landRulesDefinition: getCardLandRulesDefinition(card) }
      : {}),
  }
}

const discoverText = '{T}: Add {R}.\n{4}{R}, {T}, Sacrifice this land: Discover 4. Activate only as a sorcery. (Exile cards from the top of your library until you exile a nonland card with mana value 4 or less. Cast it without paying its mana cost or put it into your hand. Put the rest on the bottom in a random order.)'
const coriText = 'This land enters tapped unless you control a Plains or an Island.\n{T}: Add {R}.\n{3}{R}, {T}: Exile the top card of your library. Until the end of your next turn, you may play that card.'
const nivixText = '{T}: Add {C}.\n{2}{U}{R}, {T}: Exile the top card of your library. Until your next turn, you may cast it if it\'s an instant or sorcery spell.'

describe('library access, Discover, and impulse lands', () => {
  it('compiles every Commander-legal Oracle profile in the seven-name cohort', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = landNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const rows = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards
      WHERE name IN (${escapedNames})
    `)[0]?.values ?? []
    const supportedNames = new Set<string>()
    const failures: string[] = []
    let profileCount = 0
    try {
      for (const row of rows) {
        const [
          name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
          keywordCosts, oracleText, producedMana, cardFaces, legalities,
        ] = row as [string, string, number, string, string, string, string, string, string, string, string, string]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        supportedNames.add(name)
        const card = {
          name,
          type_line: typeLine,
          cmc,
          mana_cost: manaCost,
          colors: JSON.parse(colors || '[]'),
          keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'),
          keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text: oracleText,
          produced_mana: JSON.parse(producedMana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]'),
        }
        profileCount += 1
        const definition = getCardLandRulesDefinition(card)
        const ability = definition?.activatedAbilities?.[0]
        if (!definition || !ability) {
          failures.push(`${name}: ${oracleText}`)
          continue
        }
        if (name in hiddenColors) {
          if (definition.entry?.kind !== 'tapped'
            || ability.kind !== 'ruleSequence'
            || ability.sorcerySpeed !== true
            || ability.sacrificeSource !== true
            || ability.manaCost.generic !== 4
            || ability.manaCost[hiddenColors[name]] !== 1
            || ability.instructions?.[0]?.program?.[0]?.op !== 'discover') {
            failures.push(`${name}: incorrect Discover definition`)
          }
        } else if (name === 'Cori Mountain Monastery') {
          if (definition.entry?.kind !== 'tappedUnless'
            || ability.instructions?.[0]?.program?.at(-1)?.op !== 'exileTopForPlay'
            || ability.instructions[0].program.at(-1).permission !== 'play'
            || ability.instructions[0].program.at(-1).duration !== 'endOfNextTurn') {
            failures.push(`${name}: incorrect entry or play permission definition`)
          }
        } else if (name === 'Nivix, Aerie of the Firemind') {
          if (ability.instructions?.[0]?.program?.at(-1)?.op !== 'exileTopForPlay'
            || ability.instructions[0].program.at(-1).permission !== 'castInstantSorcery'
            || ability.instructions[0].program.at(-1).duration !== 'beginningOfNextTurn') {
            failures.push(`${name}: incorrect cast permission definition`)
          }
        }
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual([...landNames].sort())
    expect(profileCount).toBeGreaterThan(landNames.length)
    expect(failures).toEqual([])
  })

  it('lets Hidden Volcano Discover and cast the qualifying spell for free', () => {
    const seat = createSeat()
    const state = createTurnState()
    const seats = [seat]
    seat.manaCounters.colorless = 4
    seat.manaCounters.red = 1
    const hidden = createCard('hidden', 'Hidden Volcano', 'Land — Cave', discoverText, 0, '', ['R'])
    const miss = createCard('miss', 'Expensive Spell', 'Sorcery', 'Draw a card.', 5, '{4}{R}')
    const discovered = createCard('discovered', 'Discovered Spell', 'Sorcery', 'Draw a card.', 2, '{1}{R}')
    seat.battlefieldCards.push(hidden)
    seat.mainDeck = [miss, discovered]
    seat.deckCount = seat.mainDeck.length

    expect(activateLandAbility(seats, state, seat.id, hidden.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
    expect(seat.pendingDiscover?.card.id).toBe(discovered.id)
    expect(seat.mainDeck.map((card) => card.id)).toEqual([miss.id])
    expect(passPriority(seats, state, seat.id)).toMatchObject({
      ok: false,
      error: 'Resolve the pending Discover choice before passing priority.',
    })
    expect(advanceCombatStep(seats, state)).toMatchObject({
      ok: false,
      error: 'Resolve the pending Discover choice before advancing the turn.',
    })
    expect(activateLandAbility(seats, state, seat.id, hidden.id, 0)).toMatchObject({
      ok: false,
      error: 'Resolve the pending Discover choice before taking another action.',
    })

    const manaAfterActivation = { ...seat.manaCounters }
    const spellDefinition = getCardSpellDefinition(discovered)
    expect(spellDefinition).not.toBeNull()
    expect(castSpell(seats, state, seat.id, discovered.id, spellDefinition, {}, [], {
      sourceZone: 'discover',
    })).toMatchObject({ ok: true })
    expect(seat.pendingDiscover).toBeNull()
    expect(seat.manaCounters).toEqual(manaAfterActivation)
    expect(state.stack.at(-1)?.cardSnapshot).toMatchObject({ id: discovered.id, name: discovered.name })
  })

  it('exiles a card with Cori Mountain Monastery permission, casts it normally, then expires the permission after the next turn', () => {
    const firstSeat = createSeat(1)
    const secondSeat = createSeat(2)
    const state = createTurnState()
    const seats = [firstSeat, secondSeat]
    firstSeat.manaCounters.colorless = 3
    firstSeat.manaCounters.red = 1
    const cori = createCard('cori', 'Cori Mountain Monastery', 'Land', coriText, 0, '', ['R'])
    const spell = createCard('impulse-spell', 'Impulse Spell', 'Sorcery', 'Draw a card.', 2, '{1}{R}')
    firstSeat.battlefieldCards.push(cori)
    firstSeat.mainDeck.push(spell)
    firstSeat.deckCount = 1

    expect(activateLandAbility(seats, state, firstSeat.id, cori.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
    expect(firstSeat.exileCards[0]).toMatchObject({
      id: spell.id,
      landImpulsePermission: {
        controllerSeatId: firstSeat.id,
        kind: 'play',
        duration: 'endOfNextTurn',
      },
    })
    expect(firstSeat.deckCount).toBe(firstSeat.mainDeck.length)
    expect(firstSeat.exileCount).toBe(firstSeat.exileCards.length)

    firstSeat.manaCounters.colorless = 1
    firstSeat.manaCounters.red = 1
    expect(castSpell(seats, state, firstSeat.id, spell.id, getCardSpellDefinition(spell), {}, [], {
      sourceZone: 'landImpulse',
    })).toMatchObject({ ok: true })
    expect(firstSeat.exileCards).toHaveLength(0)
    expect(firstSeat.manaCounters.colorless).toBe(0)
    expect(firstSeat.manaCounters.red).toBe(0)

    state.stack = []
    const land = createCard('exiled-land', 'Exiled Plains', 'Land — Plains', '{T}: Add {W}.', 0, '', ['W'])
    firstSeat.exileCards.push({
      ...land,
      landImpulsePermission: {
        controllerSeatId: firstSeat.id,
        sourceCardId: cori.id,
        kind: 'play',
        duration: 'endOfNextTurn',
        grantedAtTurnNumber: state.turnNumber,
      },
    })
    expect(playBasicLand(seats, state, firstSeat.id, land.id, {
      sourceZone: 'landImpulse',
      x: 20,
      y: 20,
    })).toMatchObject({ ok: true, sourceZone: 'landImpulse' })
    expect(firstSeat.battlefieldCards.at(-1)).toMatchObject({ id: land.id })

    firstSeat.exileCards.push({
      ...spell,
      id: 'expiring-card',
      landImpulsePermission: {
        controllerSeatId: firstSeat.id,
        sourceCardId: cori.id,
        kind: 'play',
        duration: 'endOfNextTurn',
        grantedAtTurnNumber: state.turnNumber,
      },
    })
    state.stack = []
    const afterFirst = advanceTurnWithCombat(seats, state)
    const nextOwnTurn = advanceTurnWithCombat(seats, afterFirst)
    expect(firstSeat.exileCards.at(-1)?.landImpulsePermission).toBeDefined()
    advanceTurnWithCombat(seats, nextOwnTurn)
    expect(firstSeat.exileCards.at(-1)?.landImpulsePermission).toBeUndefined()
  })

  it('limits Nivix permission to instants and sorceries and removes it at the start of its controller’s next turn', () => {
    const firstSeat = createSeat(1)
    const secondSeat = createSeat(2)
    const state = createTurnState()
    const seats = [firstSeat, secondSeat]
    firstSeat.manaCounters.colorless = 2
    firstSeat.manaCounters.blue = 1
    firstSeat.manaCounters.red = 1
    const nivix = createCard('nivix', 'Nivix, Aerie of the Firemind', 'Land', nivixText, 0, '', ['C'])
    const creature = createCard('creature', 'Creature Card', 'Creature — Bear', '', 1, '{1}')
    firstSeat.battlefieldCards.push(nivix)
    firstSeat.mainDeck.push(creature)
    firstSeat.deckCount = 1

    expect(activateLandAbility(seats, state, firstSeat.id, nivix.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
    expect(firstSeat.exileCards[0]?.landImpulsePermission).toMatchObject({
      kind: 'castInstantSorcery',
      duration: 'beginningOfNextTurn',
    })
    expect(firstSeat.deckCount).toBe(firstSeat.mainDeck.length)
    expect(firstSeat.exileCount).toBe(firstSeat.exileCards.length)
    const creatureDefinition = getCardSpellDefinition(creature) ?? {
      manaCost: { generic: 1 },
      speed: 'sorcery',
      permanentType: 'creature',
      instructions: [],
    }
    expect(castSpell(seats, state, firstSeat.id, creature.id, creatureDefinition, {}, [], {
      sourceZone: 'landImpulse',
    })).toMatchObject({ ok: false })

    state.stack = []
    const afterFirst = advanceTurnWithCombat(seats, state)
    const nextOwnTurn = advanceTurnWithCombat(seats, afterFirst)
    expect(firstSeat.exileCards[0]?.landImpulsePermission).toBeUndefined()
  })
})
