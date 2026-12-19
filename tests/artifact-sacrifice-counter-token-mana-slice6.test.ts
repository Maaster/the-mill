import { flatBattlefieldTriggers } from './support/trigger-view'
import { manaOf } from './support/compiled'
import { isCreateTokensInstruction } from '../shared/program-inspect.ts'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  advanceCombatStep,
} from '../server/combat-rules.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getManaPayment } from '../server/rules-mana.mjs'
import { markSeatLostLifeThisTurn } from '../server/rules-state.mjs'

const cohortNames = [
  'Mimic', 'Mind Stone', 'Mossfire Egg', 'Mox Tantalite', "Noble's Purse",
  'Nuka-Cola Vending Machine', 'Omni-Cheese Pizza', 'Orazca Relic', 'Orb of Dragonkind',
  'Orzhov Cluestone', 'Orzhov Locket', 'Phyrexian Altar', 'Phyrexian Totem',
  'Pictures of Spider-Man', 'Prized Statue', 'Rakdos Cluestone', 'Rakdos Locket',
  'Selesnya Cluestone', 'Selesnya Locket', 'Shadowblood Egg', 'Simic Cluestone',
  'Simic Locket', 'Skull of Ramos', 'Skycloud Egg', 'Slagstone Refinery',
  'Sol Talisman', 'Spell Satchel', 'Sphere of the Suns', 'Starting Column',
  'Strixhaven Stadium',
]
type Card = Record<string, any>
type Seat = Record<string, any>
type State = Record<string, any>

let cards = new Map<string, Card>()

function createSeat(): Seat {
  return {
    id: 1,
    resumeToken: 'seat-one',
    lifeTotal: 40,
    mainDeck: Array.from({ length: 12 }, (_, index) => ({
      id: `library-${index}`,
      name: `Library card ${index + 1}`,
      type_line: 'Sorcery',
      cmc: 1,
    })),
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 12, blue: 12, black: 12, red: 12, green: 12, colorless: 20 },
  }
}

function createState(): State {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
  }
}

function cardOnBattlefield(name: string, overrides: Card = {}): Card {
  const card = cards.get(name)
  if (!card) throw new Error(`Missing local Commander-legal profile for ${name}`)
  return { ...structuredClone(card), ownerSeatId: 1, rotation: 0, ...overrides }
}

function activate(
  seats: Seat[],
  state: State,
  source: Card,
  abilityIndex = 0,
  options: {
    additionalPermanentCostCardIds?: string[]
    manaColor?: string
    manaColors?: string[]
    hybridManaPayments?: string[]
  } = {},
) {
  return activateLandAbility(
    seats,
    state,
    1,
    source.id,
    abilityIndex,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.additionalPermanentCostCardIds,
    undefined,
    undefined,
    options.manaColor,
    options.manaColors,
    options.hybridManaPayments,
  )
}

async function loadCommanderLegalProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
      keyword_costs, oracle_text, produced_mana, card_faces, legalities
    FROM cards WHERE name IN (${escapedNames})
  `)
  const profiles = new Map<string, Set<string>>()
  const printings = new Set<string>()
  const profileCards = new Map<string, Card>()
  try {
    for (const row of result[0]?.values ?? []) {
      const [
        id, name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, faceData, legalities,
      ] = row as Array<string | number | null>
      if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal') continue
      const faces = JSON.parse(String(faceData ?? '[]'))
      const profile = String(oracleText ?? faces.map((face: Card) =>
        face.oracle_text ?? '').join(' // '))
      const cardName = String(name)
      profiles.set(cardName, profiles.get(cardName) ?? new Set())
      profiles.get(cardName)?.add(profile)
      printings.add(cardName)
      if (!profileCards.has(cardName)) {
        profileCards.set(cardName, {
          id: String(id),
          scryfall_uri: `local-card:${String(id)}`,
          name: cardName,
          type_line: String(typeLine ?? ''),
          cmc: Number(cmc ?? 0),
          mana_cost: String(manaCost ?? ''),
          colors: JSON.parse(String(colors ?? '[]')),
          keywords: JSON.parse(String(keywords ?? '[]')),
          keywordValues: JSON.parse(String(keywordValues ?? '{}')),
          keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
          oracle_text: profile,
          produced_mana: JSON.parse(String(producedMana ?? '[]')),
          card_faces: faces,
        })
      }
    }
  } finally {
    database.close()
  }
  return { profiles, printings, profileCards }
}

describe('sacrifice-, counter-, and token-funded artifact mana slice 6', () => {
  it('audits each requested Commander-legal profile and artifact spell cost locally', async () => {
    const catalog = await loadCommanderLegalProfiles()
    cards = catalog.profileCards
    expect([...cards.keys()].sort()).toEqual([...cohortNames].sort())
    expect([...catalog.printings].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(catalog.profiles.get(name), name).toHaveProperty('size', 1)
      const card = cards.get(name)!
      if (card.mana_cost) {
        const spell = getCardSpellDefinition(card)
        expect(spell?.permanentType, name).toBe('artifact')
      } else {
        expect(['Mox Tantalite', 'Sol Talisman']).toContain(name)
      }
    }
  })

  it('produces both printed colors, draws, and sacrifices each Egg only when fully paid', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    for (const [name, first, second] of [
      ['Mossfire Egg', 'red', 'green'],
      ['Shadowblood Egg', 'black', 'red'],
      ['Skycloud Egg', 'white', 'blue'],
    ] as Array<[string, string, string]>) {
      const seats = [createSeat()]
      const state = createState()
      const egg = cardOnBattlefield(name)
      seats[0].battlefieldCards.push(egg)
      const ability = getCardActivatedAbilityDefinition(egg)?.activatedAbilities?.[0]
      expect(ability?.instructions?.map((instruction: Card) => manaOf(instruction) ? 'addMana' : instruction.type), name)
        .toEqual(['addMana', 'addMana', 'effectProgram'])
      expect(activate(seats, state, egg).ok, name).toBe(true)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(seats[0].manaCounters[first]).toBe(13)
      expect(seats[0].manaCounters[second]).toBe(13)
      expect(seats[0].handCards).toHaveLength(1)
      expect(seats[0].battlefieldCards.some((card: Card) => card.id === egg.id)).toBe(false)
    }
  })

  it('suspends both no-mana-cost Talismans and casts them after their third upkeep', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    for (const name of ['Mox Tantalite', 'Sol Talisman']) {
      const seats = [createSeat(), { ...createSeat(), id: 2, resumeToken: 'seat-two' }]
      const card = cardOnBattlefield(name)
      seats[0].handCards.push(card)
      const definition = getCardSpellDefinition(card)
      expect(definition?.noManaCost, name).toBe(true)
      const suspendActivation = activateKeywordAbility(seats, createState(), 1, card.id, 'suspend')
      expect(suspendActivation.ok, `${name}: ${suspendActivation.error}`).toBe(true)
      expect(seats[0].exileCards[0]).toMatchObject({ suspendInExile: true, timeCounters: 3 })

      let state = createState()
      for (let turnNumber = 2; turnNumber <= 4; turnNumber += 1) {
        state = {
          ...state,
          turnNumber,
          activeSeatId: 1,
          prioritySeatId: 1,
          step: 'untap',
          stack: [],
        }
        const upkeep = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
        expect(upkeep.ok, name).toBe(true)
        state = upkeep.turnState
        expect(state.stack).toHaveLength(1)
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok, name)
          .toBe(true)
        if (turnNumber < 4) {
          expect(seats[0].exileCards[0]?.timeCounters, name).toBe(4 - turnNumber)
          expect(state.stack).toHaveLength(0)
        } else {
          expect(seats[0].exileCards[0]?.timeCounters, name).toBe(0)
          expect(state.stack).toHaveLength(1)
          expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok, name)
            .toBe(true)
          // The suspended card is offered as a free cast from exile.
          const cast = castSpell(seats, state, 1, card.id, definition, {}, getBattlefieldTriggeredAbilities,
            { sourceZone: 'effect' })
          expect(cast.ok, `${name}: ${cast.error}`).toBe(true)
          expect(state.stack.some((item: Card) =>
            item.kind === 'spell' && item.sourceCardId === card.id), name).toBe(true)
          expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok, name)
            .toBe(true)
          expect(seats[0].battlefieldCards.some((permanent: Card) => permanent.id === card.id), name)
            .toBe(true)
        }
      }
      const talisman = seats[0].battlefieldCards.find((permanent: Card) => permanent.id === card.id)
      const chosenColor = name === 'Mox Tantalite' ? 'green' : undefined
      const manaColor = chosenColor ?? 'colorless'
      const beforeMana = seats[0].manaCounters[manaColor]
      expect(activate(seats, state, talisman, 0, { manaColor: chosenColor }).ok, name)
        .toBe(true)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(seats[0].manaCounters[manaColor]).toBe(beforeMana + (chosenColor ? 1 : 2))
    }
  })

  it('produces a chosen color with Mimic’s sacrifice mode', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat()]
    const state = createState()
    const mimic = cardOnBattlefield('Mimic')
    seats[0].battlefieldCards.push(mimic)
    expect(activate(seats, state, mimic, 0, { manaColor: 'blue' }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.blue).toBe(13)
    expect(seats[0].battlefieldCards.some((card: Card) => card.id === mimic.id)).toBe(false)
  })

  it('supports Nuka-Cola Food creation and its sacrifice trigger', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat()]
    const state = createState()
    const machine = cardOnBattlefield('Nuka-Cola Vending Machine')
    seats[0].battlefieldCards.push(machine)
    expect(activate(seats, state, machine).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const food = seats[0].battlefieldCards.find((card: Card) => card.name === 'Food')
    expect(food).toBeTruthy()
    const foodActivation = activate(seats, state, food)
    expect(foodActivation.ok).toBe(true)
    expect(foodActivation.queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: Card) => card.name === 'Treasure'))
      .toHaveLength(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(43)
  })

  it('draws on Omni-Cheese Pizza entry and supports both sacrifice modes', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat()]
    const state = createState()
    const pizza = cardOnBattlefield('Omni-Cheese Pizza')
    seats[0].handCards.push(pizza)
    const spell = getCardSpellDefinition(pizza)
    expect(castSpell(seats, state, 1, pizza.id, spell).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
    const enteredPizza = seats[0].battlefieldCards.find((card: Card) => card.id === pizza.id)
    expect(activate(seats, state, enteredPizza, 0, { manaColor: 'red' }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.red).toBe(13)
    expect(seats[0].battlefieldCards.some((card: Card) => card.id === pizza.id)).toBe(false)

    const lifePizza = cardOnBattlefield('Omni-Cheese Pizza')
    seats[0].battlefieldCards.push(lifePizza)
    expect(activate(seats, state, lifePizza, 1).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(43)
  })

  it('restricts Cluestone and Locket mana choices and costs to their guild colors', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const cases = [
      ['Orzhov Cluestone', ['white', 'black'], 1],
      ['Rakdos Cluestone', ['black', 'red'], 1],
      ['Selesnya Cluestone', ['green', 'white'], 1],
      ['Simic Cluestone', ['green', 'blue'], 1],
      ['Orzhov Locket', ['white', 'black'], 2],
      ['Rakdos Locket', ['black', 'red'], 2],
      ['Selesnya Locket', ['green', 'white'], 2],
      ['Simic Locket', ['green', 'blue'], 2],
    ] as Array<[string, string[], number]>
    for (const [name, colors, draws] of cases) {
      const seats = [createSeat()]
      const state = createState()
      const artifact = cardOnBattlefield(name)
      seats[0].battlefieldCards.push(artifact)
      const invalidColor = ['white', 'blue', 'black', 'red', 'green']
        .find((color) => !colors.includes(color))!
      expect(activate(seats, state, artifact, 0, { manaColor: invalidColor }).ok, name)
        .toBe(false)
      expect(activate(seats, state, artifact, 0, { manaColor: colors[0] }).ok, name)
        .toBe(true)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(seats[0].manaCounters[colors[0]]).toBe(13)

      if (draws === 2) {
        artifact.rotation = 0
        const invalidHybridColor = ['white', 'blue', 'black', 'red', 'green']
          .find((color) => !colors.includes(color))!
        expect(activate(seats, state, artifact, 1, {
          hybridManaPayments: Array.from({ length: 4 }, () => invalidHybridColor),
        }).ok, name).toBe(false)
        expect(activate(seats, state, artifact, 1, {
          hybridManaPayments: Array.from({ length: 4 }, () => colors[0]),
        }).ok, name).toBe(true)
      } else {
        artifact.rotation = 0
        expect(activate(seats, state, artifact, 1).ok, name).toBe(true)
      }
      expect(resolveTopOfStack(seats, state).ok, name).toBe(true)
      expect(seats[0].handCards).toHaveLength(draws)
      expect(seats[0].battlefieldCards.some((card: Card) => card.id === artifact.id), name)
        .toBe(false)
    }
  })

  it('requires a creature for Phyrexian Altar and rejects unprinted colors', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat()]
    const state = createState()
    const altar = cardOnBattlefield('Phyrexian Altar')
    const creature = {
      id: 'altar-creature',
      ownerSeatId: 1,
      name: 'Bear',
      type_line: 'Creature — Bear',
      colors: [],
      keywords: [],
      rotation: 0,
    }
    seats[0].battlefieldCards.push(altar, creature)
    expect(activate(seats, state, altar).ok).toBe(false)
    expect(activate(seats, state, altar, 0, {
      additionalPermanentCostCardIds: [creature.id],
      manaColor: 'colorless',
    }).ok).toBe(false)
    expect(activate(seats, state, altar, 0, {
      additionalPermanentCostCardIds: [creature.id],
      manaColor: 'green',
    }).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card: Card) => card.id === creature.id)).toBe(false)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.green).toBe(13)
  })

  it('handles Mind Stone and Skull of Ramos sacrifice abilities', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const mindSeat = createSeat()
    const mindState = createState()
    const mindStone = cardOnBattlefield('Mind Stone')
    mindSeat.battlefieldCards.push(mindStone)
    expect(activate([mindSeat], mindState, mindStone, 0).ok).toBe(true)
    expect(mindState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(mindSeat.manaCounters.colorless).toBe(21)
    mindStone.rotation = 0
    expect(activate([mindSeat], mindState, mindStone, 1).ok).toBe(true)
    expect(resolveTopOfStack([mindSeat], mindState).ok).toBe(true)
    expect(mindSeat.handCards).toHaveLength(1)
    expect(mindSeat.battlefieldCards.some((card: Card) => card.id === mindStone.id)).toBe(false)

    const skullSeat = createSeat()
    const skullState = createState()
    const skull = cardOnBattlefield('Skull of Ramos')
    skullSeat.battlefieldCards.push(skull)
    expect(activate([skullSeat], skullState, skull, 1).ok).toBe(true)
    expect(skullState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(skullSeat.manaCounters.black).toBe(13)
    expect(skullSeat.battlefieldCards.some((card: Card) => card.id === skull.id)).toBe(false)
  })

  it('requires the city blessing for Orazca Relic’s sacrifice mode', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat()]
    const state = createState()
    const relic = cardOnBattlefield('Orazca Relic')
    seats[0].battlefieldCards.push(relic)
    expect(getCardActivatedAbilityDefinition(relic)?.activatedAbilities).toHaveLength(2)
    expect(activate(seats, state, relic, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.colorless).toBe(21)
    relic.rotation = 0
    expect(activate(seats, state, relic, 1).ok).toBe(false)
    seats[0].hasCityBlessing = true
    expect(activate(seats, state, relic, 1).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(43)
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[0].battlefieldCards.some((card: Card) => card.id === relic.id)).toBe(false)
  })

  it('adds a point counter as Strixhaven Stadium produces colorless mana', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat()]
    const state = createState()
    const stadium = cardOnBattlefield('Strixhaven Stadium')
    seats[0].battlefieldCards.push(stadium)
    const ability = getCardActivatedAbilityDefinition(stadium)?.activatedAbilities?.[0]
    expect(ability?.instructions?.map((instruction: Card) => manaOf(instruction) ? 'addMana' : instruction.type))
      .toEqual(['addMana', 'effectProgram'])
    expect(activate(seats, state, stadium).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.colorless).toBe(21)
    expect(stadium.pointCounters).toBe(1)
  })

  it('starts and advances Starting Column’s speed once per turn and gates its max-speed cost', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat(), { ...createSeat(), id: 2, resumeToken: 'seat-two' }]
    const state = createState()
    const column = cardOnBattlefield('Starting Column')
    seats[0].handCards.push(column)
    const spell = getCardSpellDefinition(column)
    expect(castSpell(seats, state, 1, column.id, spell).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const entered = seats[0].battlefieldCards.find((card: Card) => card.id === column.id)
    expect(seats[0].speed).toBe(1)
    expect(activate(seats, state, entered, 0, { manaColor: 'blue' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].manaCounters.blue).toBe(13)
    entered.rotation = 0
    markSeatLostLifeThisTurn(state, 2, seats)
    expect(seats[0].speed).toBe(2)
    markSeatLostLifeThisTurn(state, 2, seats)
    expect(seats[0].speed).toBe(2)
    seats[0].speed = 3
    expect(activate(seats, state, entered, 1).ok).toBe(false)
    seats[0].speed = 4
    expect(activate(seats, state, entered, 1).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card: Card) => card.id === column.id)).toBe(false)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    const discarded = seats[0].handCards[0]
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: discarded.id }).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[0].graveyardCards.some((card: Card) => card.id === discarded.id)).toBe(true)
  })

  it('spends Noble’s Purse coin counters as costs and creates a Treasure', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat()]
    const state = createState()
    const purse = cardOnBattlefield("Noble's Purse", { coinCounters: 1 })
    seats[0].battlefieldCards.push(purse)
    expect(activate(seats, state, purse).ok).toBe(true)
    expect(purse.coinCounters).toBeUndefined()
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: Card) => card.name === 'Treasure')).toHaveLength(1)
    purse.rotation = 0
    expect(activate(seats, state, purse).ok).toBe(false)
  })

  it('enters Noble’s Purse tapped with three coins and Sphere of the Suns with three charges', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    for (const [name, counterType] of [
      ["Noble's Purse", 'coinCounters'],
      ['Sphere of the Suns', 'chargeCounters'],
    ] as Array<[string, string]>) {
      const seats = [createSeat()]
      const state = createState()
      const artifact = cardOnBattlefield(name)
      seats[0].handCards.push(artifact)
      const spell = getCardSpellDefinition(artifact)
      expect(spell).toBeTruthy()
      expect(castSpell(seats, state, 1, artifact.id, spell).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      const entered = seats[0].battlefieldCards.find((card: Card) => card.id === artifact.id)
      expect(entered?.rotation).toBe(90)
      expect(entered?.[counterType]).toBe(3)
      entered.rotation = 0
      if (name === 'Sphere of the Suns') {
        expect(activate(seats, state, entered, 0, { manaColor: 'blue' }).ok).toBe(true)
        expect(entered.chargeCounters).toBe(2)
      }
    }
  })

  it('creates a tapped Treasure only when its controller sacrifices a Food', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat()]
    const state = createState()
    const machine = cardOnBattlefield('Nuka-Cola Vending Machine')
    seats[0].battlefieldCards.push(machine)
    const foodSacrifice = {
      type: 'permanent-sacrificed',
      seatId: 1,
      cardId: 'sacrificed-food',
      typeLine: 'Token Artifact — Food',
      destination: 'ceases to exist',
      // RV46R: the fields of the engine's own event that the trigger family reads.
      leftBattlefield: true, reason: 'sacrifice', isToken: true,
      cardSnapshot: { id: 'sacrificed-food', name: 'Food', type_line: 'Token Artifact — Food', isToken: true },
    }
    const trigger = flatBattlefieldTriggers(seats, [foodSacrifice], state)
    expect(trigger.some((ability: Card) =>
      ability.eventType === 'permanent-sacrificed'
      && ability.instructions?.some((instruction: Card) =>
        isCreateTokensInstruction(instruction) && instruction.tapped === true))).toBe(true)
    expect(queueTriggeredAbilities(seats, state, [foodSacrifice], getBattlefieldTriggeredAbilities))
      .toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const treasures = seats[0].battlefieldCards.filter((card: Card) => card.name === 'Treasure')
    expect(treasures).toHaveLength(1)
    expect(treasures[0].rotation).toBe(90)
    expect(queueTriggeredAbilities(seats, state, [{
      ...foodSacrifice,
      seatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(0)
  })

  it('creates Statue Treasures and tapped Powerstones for artifact graveyard events', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat()]
    const state = createState()
    const statue = cardOnBattlefield('Prized Statue')
    const refinery = cardOnBattlefield('Slagstone Refinery')
    seats[0].battlefieldCards.push(statue, refinery)

    const entry = {
      type: 'permanent-entered',
      seatId: 1,
      cardId: statue.id,
      scryfallUri: 'local-card',
    }
    expect(queueTriggeredAbilities(seats, state, [entry], getBattlefieldTriggeredAbilities))
      .toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: Card) => card.name === 'Treasure'))
      .toHaveLength(1)
    seats[0].battlefieldCards = seats[0].battlefieldCards
      .filter((card: Card) => card.id !== statue.id)

    const statueDeath = {
      type: 'permanent-sacrificed',
      seatId: 1,
      cardId: statue.id,
      name: statue.name,
      typeLine: statue.type_line,
      oracleText: statue.oracle_text,
      scryfallUri: 'local-card',
      destination: 'graveyard',
    }
    expect(queueTriggeredAbilities(seats, state, [statueDeath], getBattlefieldTriggeredAbilities))
      .toBe(2)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)

    const artifactDeath = {
      type: 'permanent-destroyed',
      seatId: 1,
      cardId: 'other-artifact',
      typeLine: 'Artifact',
      destination: 'graveyard',
    }
    expect(queueTriggeredAbilities(seats, state, [artifactDeath], getBattlefieldTriggeredAbilities))
      .toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const powerstones = seats[0].battlefieldCards.filter((card: Card) => card.name === 'Powerstone')
    expect(powerstones).toHaveLength(2)
    expect(powerstones[0].rotation).toBe(90)
    const powerstone = powerstones[0]
    powerstone.rotation = 0
    seats[0].manaCounters = {
      white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
    }
    expect(activate(seats, state, powerstone).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(getManaPayment(seats[0], { colorless: 1 })).toBeNull()
    expect(getManaPayment(seats[0], { colorless: 1 }, ['artifact', 'powerstone'])).toBeTruthy()
    expect(getManaPayment(seats[0], { colorless: 1 }, 'powerstone')).toBeTruthy()

    const exileEvent = {
      type: 'permanent-exiled',
      seatId: 1,
      cardId: 'exiled-artifact',
      typeLine: 'Artifact',
      destination: 'exile',
    }
    expect(queueTriggeredAbilities(seats, state, [exileEvent], getBattlefieldTriggeredAbilities))
      .toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: Card) => card.name === 'Powerstone'))
      .toHaveLength(3)
  })

  it('allows Orb of Dragonkind to choose the same color twice, not colorless', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat()]
    const state = createState()
    const orb = cardOnBattlefield('Orb of Dragonkind')
    seats[0].battlefieldCards.push(orb)
    const ability = getCardActivatedAbilityDefinition(orb)?.activatedAbilities?.[0]
    expect(ability?.manaChoice).toBe('anyColorPair')
    expect(activate(seats, state, orb, 0, { manaColors: ['red', 'red'] }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].restrictedManaCounters?.['dragon-spell-or-ability']?.red).toBe(2)
    seats[0].manaCounters = {
      white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
    }
    expect(getManaPayment(seats[0], { red: 1 })).toBeNull()
    expect(getManaPayment(seats[0], { red: 1 }, 'dragon-spell-or-ability')).toBeTruthy()
    orb.rotation = 0
    expect(activate(seats, state, orb, 0, { manaColors: ['red', 'colorless'] }).ok).toBe(false)
  })

  it('pays Spell Satchel book-counter costs exactly for mana and card draw', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat()]
    const state = createState()
    const satchel = cardOnBattlefield('Spell Satchel', { bookCounters: 3 })
    seats[0].battlefieldCards.push(satchel)
    expect(getCardActivatedAbilityDefinition(satchel)?.activatedAbilities).toHaveLength(2)
    expect(activate(seats, state, satchel, 0).ok).toBe(true)
    expect(satchel.bookCounters).toBe(2)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.colorless).toBe(21)
    satchel.rotation = 0
    expect(activate(seats, state, satchel, 1).ok).toBe(false)
    satchel.bookCounters = 3
    const drawActivation = activate(seats, state, satchel, 1)
    expect(drawActivation.ok, drawActivation.error).toBe(true)
    expect(satchel.bookCounters).toBeUndefined()
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
  })
})
