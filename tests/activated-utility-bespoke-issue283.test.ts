import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import {
  activateLandAbility,
  castSpell,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { compiled, onStack } from './support/compiled'

const cardNames = [
  'Avarice Totem',
  "Belbe's Armor",
  'Doubling Cube',
  'Floodwater Dam',
  "Ghoulcaller's Bell",
  'Golgothian Sylex',
  "Joven's Tools",
  'Millstone',
  "Mishra's Helix",
  'North Star',
  'Onyx Goblet',
  'Reflecting Mirror',
  'Sands of Delirium',
  'Soul Conduit',
  'Temple Bell',
  'Tower of Coireall',
  'Tower of Murmurs',
  'Whetstone',
]

type CatalogCard = {
  name: string
  type_line: string
  cmc: number
  mana_cost: string
  colors: string[]
  keywords: string[]
  keywordValues: Record<string, unknown>
  keywordCosts: Record<string, unknown>
  oracle_text: string
  produced_mana: string[]
  card_faces: unknown[]
}

const catalogCards = new Map<string, CatalogCard>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cardNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  try {
    const rows = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces
      FROM cards
      WHERE name IN (${escapedNames})
    `)[0]?.values ?? []
    for (const row of rows) {
      const [
        name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, cardFaces,
      ] = row as [string, string, number, string, string, string, string, string, string, string, string]
      if (catalogCards.has(name)) continue
      catalogCards.set(name, {
        name,
        type_line: typeLine,
        cmc,
        mana_cost: manaCost,
        colors: JSON.parse(colors || '[]') as string[],
        keywords: JSON.parse(keywords || '[]') as string[],
        keywordValues: JSON.parse(keywordValues || '{}') as Record<string, unknown>,
        keywordCosts: JSON.parse(keywordCosts || '{}') as Record<string, unknown>,
        oracle_text: oracleText,
        produced_mana: JSON.parse(producedMana || '[]') as string[],
        card_faces: JSON.parse(cardFaces || '[]') as unknown[],
      })
    }
  } finally {
    database.close()
  }
})

function createSeat(id = 1) {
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
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {} as Record<string, Record<string, number>>,
    battlefieldCards: [] as ReturnType<typeof createCard>[],
    battlefieldCount: 0,
    graveyardCards: [] as ReturnType<typeof createCard>[],
    graveyardCount: 0,
    exileCards: [] as ReturnType<typeof createCard>[],
    exileCount: 0,
  }
}

function createTurnState() {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [] as number[],
    stack: [] as Record<string, unknown>[],
    continuousEffects: [] as Record<string, unknown>[],
    replacementEffects: [] as Record<string, unknown>[],
    nextSpellAnyTypeManaPermissions: [] as {
      controllerSeatId: number
      sourceCardId: string
      grantedAtTurnNumber: number
    }[],
  }
}

function createCard(
  id: string,
  name: string,
  type_line: string,
  cmc = 0,
  options: Record<string, unknown> = {},
) {
  return {
    id,
    ownerSeatId: 1,
    name,
    type_line,
    mana_cost: '',
    cmc,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: '',
    scryfall_uri: `local:${name}`,
    card_faces: [],
    tokens: [],
    rotation: 0,
    x: 50,
    y: 50,
    ...options,
  }
}

function catalogCard(name: string, id = `source-${name}`, ownerSeatId = 1) {
  const data = catalogCards.get(name)
  if (!data) throw new Error(`Local catalog is missing ${name}.`)
  return createCard(id, name, data.type_line, data.cmc, {
    ...structuredClone(data),
    id,
    ownerSeatId,
    scryfall_uri: `local:${name}`,
  })
}

function activate(
  seats: ReturnType<typeof createSeat>[],
  state: ReturnType<typeof createTurnState>,
  source: ReturnType<typeof createCard>,
  options: {
    targetCardId?: string
    targetCardIds?: string[]
    targetSeatId?: number
    targetSeatIds?: number[]
    targetStackObjectId?: string
    xValue?: number
  } = {},
) {
  return activateLandAbility(
    seats,
    state,
    source.ownerSeatId as number,
    source.id,
    0,
    options.targetCardId,
    options.xValue,
    options.targetSeatId,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.targetStackObjectId,
    undefined,
    undefined,
    undefined,
    options.targetCardIds,
    options.targetSeatIds,
  )
}

function addDeck(seat: ReturnType<typeof createSeat>, prefix: string, count: number) {
  seat.mainDeck = Array.from({ length: count }, (_, index) =>
    createCard(`${prefix}-${index}`, `${prefix} ${index}`, 'Sorcery'))
  seat.deckCount = seat.mainDeck.length
}

describe('issue #283 other activated utility and bespoke effects', () => {
  it('has a validated activated profile for every assigned card', () => {
    expect([...catalogCards.keys()].sort()).toEqual([...cardNames].sort())
    for (const name of cardNames) {
      const card = catalogCard(name)
      expect(card.oracle_text).not.toBe('')
      const abilities = getCardActivatedAbilityDefinition(card)?.activatedAbilities ?? []
      expect(abilities.length, name).toBeGreaterThan(0)
      expect(abilities.every((ability) => ability.sacrificeSource === false), name).toBe(true)
      expect(abilities.every((ability) => ability.instructions.length > 0), name).toBe(true)
      for (const instruction of abilities.flatMap((ability) => ability.instructions)) {
        if (instruction.type !== 'targetPowerToughnessEffect') {
          expect(isValidRuleInstruction(instruction), `${name}: ${instruction.type}`).toBe(true)
        }
      }
    }
  })

  it('exchanges control with Avarice Totem and applies Belbe’s Armor’s X modifier', () => {
    const controller = createSeat()
    const opponent = createSeat(2)
    const seats = [controller, opponent]
    const totemState = createTurnState()
    const totem = catalogCard('Avarice Totem')
    const target = createCard('target-artifact', 'Target Artifact', 'Artifact', 2, {
      ownerSeatId: opponent.id,
    })
    controller.battlefieldCards.push(totem)
    opponent.battlefieldCards.push(target)
    controller.manaCounters.colorless = 5

    expect(activate(seats, totemState, totem, { targetCardId: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, totemState).ok).toBe(true)
    expect(controller.battlefieldCards).toContainEqual(expect.objectContaining({ id: target.id }))
    expect(opponent.battlefieldCards).toContainEqual(expect.objectContaining({ id: totem.id }))

    const armorState = createTurnState()
    const armor = catalogCard("Belbe's Armor", 'belbes-armor')
    const creature = createCard('armored-creature', 'Armored Creature', 'Creature — Bear', 2, {
      power: 3,
      toughness: 4,
    })
    controller.battlefieldCards.push(armor, creature)
    controller.manaCounters.colorless = 2
    expect(activate(seats, armorState, armor, {
      targetCardId: creature.id,
      xValue: 2,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, armorState).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, armorState.continuousEffects, seats, armorState))
      .toMatchObject({ power: 1, toughness: 6 })
  })

  it('doubles normal, snow, and restricted mana and lets North Star pay a colorless symbol', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    const cube = catalogCard('Doubling Cube')
    seat.battlefieldCards.push(cube)
    seat.manaCounters = { white: 1, blue: 2, black: 1, red: 0, green: 0, colorless: 3 }
    seat.snowManaCounters.blue = 1
    seat.restrictedManaCounters['issue-283'] = {
      white: 0,
      blue: 0,
      black: 1,
      red: 0,
      green: 0,
      colorless: 0,
    }
    expect(activate(seats, state, cube).ok).toBe(true)
    // RV46R: Doubling Cube's ability is a mana ability (605.1a), which doesn't use the stack (605.3b).
    expect(state.stack ?? []).toEqual([])
    expect(seat.manaCounters).toMatchObject({ white: 2, blue: 4, black: 2, colorless: 0 })
    expect(seat.snowManaCounters.blue).toBe(2)
    expect(seat.restrictedManaCounters['issue-283'].black).toBe(2)

    const northStar = catalogCard('North Star')
    seat.battlefieldCards.push(northStar)
    seat.manaCounters.colorless = 4
    seat.manaCounters.blue = 2
    const northStarState = createTurnState()
    const northStarActivation = activate(seats, northStarState, northStar)
    expect(northStarActivation.ok, JSON.stringify(northStarActivation)).toBe(true)
    expect(resolveTopOfStack(seats, northStarState).ok).toBe(true)

    const colorlessSpell = createCard('colorless-spell', 'Colorless Spell', 'Creature — Eldrazi', 4, {
      mana_cost: '{3}{C}',
    })
    seat.handCards.push(colorlessSpell)
    const cast = castSpell(seats, northStarState, seat.id, colorlessSpell.id, {
      manaCost: { generic: 3, colorless: 1 },
      speed: 'sorcery',
      permanentType: 'creature',
      instructions: [],
    })
    expect(cast.ok, JSON.stringify(cast)).toBe(true)
    expect(northStarState.nextSpellAnyTypeManaPermissions).toHaveLength(0)
    expect(seat.manaCounters.blue).toBe(0)
  })

  it('taps exactly X lands with Floodwater Dam and Mishra’s Helix', () => {
    const controller = createSeat()
    const opponent = createSeat(2)
    const seats = [controller, opponent]
    const lands = ['land-a', 'land-b'].map((id) =>
      createCard(id, id, 'Land', 0, { ownerSeatId: opponent.id }))
    opponent.battlefieldCards.push(...lands)
    const dam = catalogCard('Floodwater Dam')
    controller.battlefieldCards.push(dam)
    controller.manaCounters.colorless = 5
    const damState = createTurnState()
    expect(activate(seats, damState, dam, {
      xValue: 2,
      targetCardIds: lands.map((land) => land.id),
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, damState).ok).toBe(true)
    expect(lands.map((land) => land.rotation)).toEqual([90, 90])

    lands.forEach((land) => { land.rotation = 0 })
    const helix = catalogCard("Mishra's Helix")
    controller.battlefieldCards.push(helix)
    controller.manaCounters.colorless = 2
    const helixState = createTurnState()
    expect(activate(seats, helixState, helix, {
      xValue: 2,
      targetCardIds: lands.map((land) => land.id),
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, helixState).ok).toBe(true)
    expect(lands.map((land) => land.rotation)).toEqual([90, 90])
  })

  it('mills with each utility artifact and draws for every player with Temple Bell', () => {
    const controller = createSeat()
    const opponent = createSeat(2)
    const seats = [controller, opponent]
    for (const seat of seats) addDeck(seat, `deck-${seat.id}`, 10)

    const bell = catalogCard("Ghoulcaller's Bell")
    controller.battlefieldCards.push(bell)
    const bellState = createTurnState()
    expect(activate(seats, bellState, bell).ok).toBe(true)
    expect(resolveTopOfStack(seats, bellState).ok).toBe(true)
    expect(seats.map((seat) => seat.graveyardCards)).toHaveLength(2)
    expect(seats.map((seat) => seat.graveyardCards.length)).toEqual([1, 1])

    const whetstone = catalogCard('Whetstone')
    controller.battlefieldCards.push(whetstone)
    controller.manaCounters.colorless = 3
    const whetstoneState = createTurnState()
    expect(activate(seats, whetstoneState, whetstone).ok).toBe(true)
    expect(resolveTopOfStack(seats, whetstoneState).ok).toBe(true)
    expect(seats.map((seat) => seat.graveyardCards.length)).toEqual([3, 3])

    const millstone = catalogCard('Millstone')
    controller.battlefieldCards.push(millstone)
    controller.manaCounters.colorless = 2
    const millstoneState = createTurnState()
    expect(activate(seats, millstoneState, millstone, { targetSeatId: opponent.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, millstoneState).ok).toBe(true)
    expect(opponent.graveyardCards).toHaveLength(5)

    const sands = catalogCard('Sands of Delirium')
    controller.battlefieldCards.push(sands)
    controller.manaCounters.colorless = 2
    const sandsState = createTurnState()
    const sandsActivation = activate(seats, sandsState, sands, {
      xValue: 2,
      targetSeatId: opponent.id,
    })
    expect(sandsActivation.ok, JSON.stringify(sandsActivation)).toBe(true)
    expect(resolveTopOfStack(seats, sandsState).ok).toBe(true)
    expect(opponent.graveyardCards).toHaveLength(7)

    const tower = catalogCard('Tower of Murmurs')
    controller.battlefieldCards.push(tower)
    controller.manaCounters.colorless = 8
    const towerState = createTurnState()
    expect(activate(seats, towerState, tower, { targetSeatId: opponent.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, towerState).ok).toBe(true)
    expect(opponent.graveyardCards).toHaveLength(10)

    const templeBell = catalogCard('Temple Bell')
    controller.battlefieldCards.push(templeBell)
    for (const seat of seats) addDeck(seat, `temple-${seat.id}`, 1)
    const templeState = createTurnState()
    expect(activate(seats, templeState, templeBell).ok).toBe(true)
    expect(resolveTopOfStack(seats, templeState).ok).toBe(true)
    expect(seats.map((seat) => seat.handCards.length)).toEqual([1, 1])
  })

  it('destroys nontoken Antiquities permanents and applies the Walls restrictions', () => {
    const controller = createSeat()
    const opponent = createSeat(2)
    const seats = [controller, opponent]
    const sylex = catalogCard('Golgothian Sylex')
    const millstone = catalogCard('Millstone', 'antiquities-millstone')
    const modernArtifact = catalogCard('Temple Bell', 'modern-temple-bell')
    const millstoneToken = createCard('millstone-token', 'Millstone', 'Artifact', 0, {
      isToken: true,
    })
    controller.battlefieldCards.push(sylex, millstone, millstoneToken)
    opponent.battlefieldCards.push(modernArtifact)
    controller.manaCounters.colorless = 1
    const sylexState = createTurnState()
    expect(activate(seats, sylexState, sylex).ok).toBe(true)
    expect(resolveTopOfStack(seats, sylexState).ok).toBe(true)
    expect(controller.battlefieldCards).toContainEqual(expect.objectContaining({ id: millstoneToken.id }))
    expect(controller.graveyardCards.map((card) => card.id)).toEqual(
      expect.arrayContaining([sylex.id, millstone.id]),
    )
    expect(opponent.battlefieldCards).toContainEqual(expect.objectContaining({ id: modernArtifact.id }))

    const attacker = createCard('attacker', 'Attacker', 'Creature — Bear', 2, {
      power: 2,
      toughness: 2,
    })
    controller.battlefieldCards.push(attacker)
    controller.manaCounters.colorless = 4
    const tools = catalogCard("Joven's Tools")
    controller.battlefieldCards.push(tools)
    const toolsState = createTurnState()
    expect(activate(seats, toolsState, tools, { targetCardId: attacker.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, toolsState).ok).toBe(true)
    const wall = createCard('wall', 'Wall', 'Creature — Wall', 0, {
      ownerSeatId: opponent.id,
      power: 0,
      toughness: 4,
    })
    const elf = createCard('elf', 'Elf', 'Creature — Elf', 0, {
      ownerSeatId: opponent.id,
      power: 1,
      toughness: 1,
    })
    expect(canBlockAttacker(seats, toolsState, wall, attacker, controller)).toBe(true)
    expect(canBlockAttacker(seats, toolsState, elf, attacker, controller)).toBe(false)

    const tower = catalogCard('Tower of Coireall')
    controller.battlefieldCards.push(tower)
    const towerState = createTurnState()
    expect(activate(seats, towerState, tower, { targetCardId: attacker.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, towerState).ok).toBe(true)
    expect(canBlockAttacker(seats, towerState, wall, attacker, controller)).toBe(false)
    expect(canBlockAttacker(seats, towerState, elf, attacker, controller)).toBe(true)
  })

  it('applies Onyx Goblet life loss and exchanges life totals with Soul Conduit', () => {
    const controller = createSeat()
    const opponent = createSeat(2)
    const seats = [controller, opponent]
    opponent.lifeTotal = 23

    const goblet = catalogCard('Onyx Goblet')
    controller.battlefieldCards.push(goblet)
    const gobletState = createTurnState()
    expect(activate(seats, gobletState, goblet, { targetSeatId: opponent.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, gobletState).ok).toBe(true)
    expect(opponent.lifeTotal).toBe(22)

    const conduit = catalogCard('Soul Conduit')
    controller.battlefieldCards.push(conduit)
    controller.manaCounters.colorless = 6
    const conduitState = createTurnState()
    expect(activate(seats, conduitState, conduit, {
      targetSeatIds: [controller.id],
    })).toMatchObject({
      ok: false,
      error: 'Choose exactly two distinct legal players for that ability.',
    })
    const conduitActivation = activate(seats, conduitState, conduit, {
      targetSeatIds: [controller.id, opponent.id],
    })
    expect(conduitActivation.ok, JSON.stringify(conduitActivation)).toBe(true)
    expect(resolveTopOfStack(seats, conduitState).ok).toBe(true)
    expect([controller.lifeTotal, opponent.lifeTotal]).toEqual([22, 40])
  })

  it('redirects Reflecting Mirror’s targeted spell after choosing a legal new player', () => {
    const controller = createSeat()
    const spellController = createSeat(2)
    const newTarget = createSeat(3)
    const seats = [controller, spellController, newTarget]
    const mirror = catalogCard('Reflecting Mirror')
    controller.battlefieldCards.push(mirror)
    controller.manaCounters.colorless = 4
    const spellCard = createCard('target-spell-card', 'Target Spell', 'Instant', 2)
    const spell = {
      id: 'target-spell',
      kind: 'spell',
      controllerSeatId: spellController.id,
      cardSnapshot: spellCard,
      xValue: 1,
      targets: [{ seatId: controller.id }],
      instructions: [onStack({ type: 'loseLife', targetSeatId: 'targetSeat', amount: 3 }, { targetSeatId: controller.id })],
    }
    const state = createTurnState()
    state.stack.push(spell)

    expect(activate(seats, state, mirror, {
      xValue: 4,
      targetStackObjectId: spell.id,
    })).toMatchObject({
      ok: false,
      error: 'X must match the configured multiple of the targeted spell’s mana value.',
    })
    controller.manaCounters.colorless = 6
    expect(activate(seats, state, mirror, {
      xValue: 6,
      targetStackObjectId: spell.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
      turnState: { pendingKeywordChoice: { kind: 'effect-decision', decision: { type: 'choosePlayer' } } },
    })
    expect(resolvePendingKeywordChoice(seats, state, controller.id, {
      seatId: newTarget.id,
    }).ok).toBe(true)
    expect(spell.targets).toEqual([{ seatId: newTarget.id }])
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(controller.lifeTotal).toBe(40)
    expect(newTarget.lifeTotal).toBe(37)
  })
})
