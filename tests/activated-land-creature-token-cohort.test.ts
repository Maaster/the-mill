import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { isCreateTokensInstruction } from '../shared/program-inspect.ts'
import {
  getCardLandRulesDefinition,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  advanceCombatStep,
  declareAttacker,
  passPriority,
} from '../server/combat-rules.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import {
  getLandManaAbilityOptions,
  deriveCardCharacteristics,
} from '../server/rules-characteristics.mjs'
import { getManaPayment, playBasicLand, tapBasicLandForMana } from '../server/rules-mana.mjs'

const landNames = [
  'Abundant Countryside',
  'Argoth, Sanctum of Nature',
  'Big Apple, 3 a.m.',
  'Castle Ardenvale',
  'Castle Doom',
  'Chocobo Camp',
  'Country Roads',
  'Cradle of the Accursed',
  'Dalkovan Encampment',
  'Foul Roads',
  'Foundry of the Consuls',
  'Gargoyle Castle',
  'Great Hall of Starnheim',
  'Grove of the Guardian',
  'Jasmine Dragon Tea Shop',
  'Kher Keep',
  'Kjeldoran Outpost',
  'Memorial to Glory',
  'Mirrex',
  'Realm of Koh',
  'Reef Roads',
  'Rocky Roads',
  'Sliver Hive',
  'Spawning Bed',
  'The Lonely Mountain',
  'Tomb of Urami',
  'Vitu-Ghazi, the City-Tree',
  'Wild Roads',
]

type Card = Record<string, any>

function jsonValue(value: unknown, fallback: unknown) {
  return typeof value === 'string' ? JSON.parse(value) : fallback
}

function createCard(id: string, name: string, type_line: string, options: Record<string, unknown> = {}): any {
  return {
    id,
    ownerSeatId: 1,
    name,
    type_line,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: '',
    card_faces: [],
    tokens: [],
    scryfall_uri: `local:${name}`,
    imageUrl: '',
    rotation: 0,
    power: '1',
    toughness: '1',
    x: 50,
    y: 50,
    ...options,
  }
}

function createSeat(id: number): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    mainDeck: [] as Card[],
    deckCount: 0,
    handCards: [] as Card[],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {} as Record<string, Record<string, number>>,
    battlefieldCards: [] as Card[],
    graveyardCards: [] as Card[],
    graveyardCount: 0,
    exileCards: [] as Card[],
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
    stack: [] as Record<string, any>[],
    continuousEffects: [] as Record<string, any>[],
    replacementEffects: [],
    landPlayUsedThisTurn: false,
    attackedCardIdsThisTurn: [] as string[],
    attackers: [] as Array<{ cardId: string; defenderSeatId: number }>,
  }
}

async function loadLandProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const namesSql = landNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const columns = `
    id, name, type_line, scryfall_uri, image_url, cmc, mana_cost, colors, keywords,
    keyword_values, keyword_costs, loyalty, oracle_text, power, toughness, produced_mana,
    card_faces, all_parts, legalities
  `
  const cardRows = database.exec(`SELECT ${columns} FROM cards WHERE name IN (${namesSql})`)[0]?.values ?? []
  const tokenIds = [...new Set(cardRows.flatMap((row) =>
    (jsonValue(row[17], []) as Array<{ component?: string; id?: string }>)
      .filter((part) => part.component === 'token' && typeof part.id === 'string')
      .map((part) => part.id!)))]
  const tokenSql = tokenIds.map((id) => `'${id.replaceAll("'", "''")}'`).join(', ')
  const tokenRows = tokenSql
    ? database.exec(`SELECT ${columns} FROM cards WHERE id IN (${tokenSql})`)[0]?.values ?? []
    : []
  const tokenCards = new Map(tokenRows.map((row) => [row[0], row]))
  const parseCard = (row: unknown[]) => {
    const [
      id, name, typeLine, scryfallUri, imageUrl, cmc, manaCost, colors, keywords,
      keywordValues, keywordCosts, loyalty, oracleText, power, toughness, producedMana,
      cardFaces, allParts, legalities,
    ] = row as [string, string, string, string, string, number, string, string, string, string, string, string, string, string, string, string, string, string, string]
    return {
      id,
      name,
      type_line: typeLine,
      scryfall_uri: scryfallUri,
      imageUrl,
      cmc,
      mana_cost: manaCost,
      colors: jsonValue(colors, []),
      keywords: jsonValue(keywords, []),
      keywordValues: jsonValue(keywordValues, {}),
      keywordCosts: jsonValue(keywordCosts, {}),
      loyalty,
      oracle_text: oracleText,
      power,
      toughness,
      produced_mana: jsonValue(producedMana, []),
      card_faces: jsonValue(cardFaces, []),
      legalities: jsonValue(legalities, {}),
      tokens: [] as any[],
    }
  }
  try {
    return cardRows.flatMap((row) => {
      const profile = parseCard(row)
      if (profile.legalities.commander !== 'legal') return []
      profile.tokens = (jsonValue(row[17], []) as Array<{ component?: string; id?: string }>)
        .filter((part) => part.component === 'token' && typeof part.id === 'string')
        .map((part) => tokenCards.get(part.id!))
        .filter((tokenRow): tokenRow is unknown[] => Boolean(tokenRow))
        .map((tokenRow) => parseCard(tokenRow))
      return [profile]
    })
  } finally {
    database.close()
  }
}

function supportedLand(card: Card): Card {
  const definition = getCardLandRulesDefinition(card)
  return { ...card, ...(definition ? { landRulesDefinition: definition } : {}) }
}

describe('creature-token land cohort', () => {
  it('compiles every Commander-legal catalog profile and links each created token', async () => {
    const profiles = await loadLandProfiles()
    const observedNames = new Set<string>()
    const failures: string[] = []

    for (const card of profiles) {
      observedNames.add(card.name)
      const definition = getCardLandRulesDefinition(card)
      const creationInstructions = definition?.activatedAbilities?.flatMap((ability: Card) =>
        ability.instructions ?? []).filter((instruction: Card) =>
        (isCreateTokensInstruction(instruction) || JSON.stringify(instruction).includes('"do":"delayedTrigger"'))) ?? []
      if (!definition || creationInstructions.length === 0) {
        failures.push(`${card.name}: missing compiled token-creation ability`)
        continue
      }
      for (const instruction of creationInstructions) {
        if (instruction.tokenDefinition || instruction.type === 'effectProgram') continue
        if (!card.tokens.some((token: Card) => token.name === instruction.tokenName)) {
          failures.push(`${card.name}: missing local token profile ${instruction.tokenName}`)
        }
      }
    }

    expect([...observedNames].sort()).toEqual([...landNames].sort())
    expect(profiles.length).toBeGreaterThan(landNames.length)
    expect(failures).toEqual([])
  })

  it('activates and resolves each profile token ability with its catalog costs', async () => {
    const profiles = await loadLandProfiles()
    const failures: string[] = []

    for (const profile of profiles) {
      const land = supportedLand(profile)
      const abilityIndex = land.landRulesDefinition.activatedAbilities.findIndex((ability: Card) =>
        ability.instructions?.some((instruction: Card) =>
          (isCreateTokensInstruction(instruction) || JSON.stringify(instruction).includes('"do":"delayedTrigger"'))))
      if (abilityIndex < 0) {
        failures.push(`${land.name}: no token ability index`)
        continue
      }

      const seats = [createSeat(1), createSeat(2), createSeat(3)]
      const state = createTurnState()
      const ability = land.landRulesDefinition.activatedAbilities[abilityIndex]
      const cost = ability.additionalPermanentCost
      const additionalCostCards: string[] = []
      if (cost) {
        const count = cost.count === 'x' ? 1 : cost.count
        for (let index = 0; index < count; index += 1) {
          const id = `${land.id}-cost-${index}`
          const types = cost.filter === 'artifact'
            ? 'Artifact'
            : cost.filter === 'bird'
              ? 'Creature — Bird'
              : cost.filter === 'token'
                ? 'Creature — Human'
                : cost.filter === 'cleric'
                  ? 'Creature — Cleric'
                  : cost.filter === 'creature'
                    ? `Creature — ${cost.legendary ? 'Legendary ' : ''}Human`
                    : 'Creature — Human'
          const permanent = createCard(id, `Cost ${index}`, types, {
            enteredTurnNumber: 0,
          })
          seats[0].battlefieldCards.push(permanent)
          additionalCostCards.push(id)
        }
      }
      if (ability.activationCondition?.type === 'controlledCreatureSubtype') {
        seats[0].battlefieldCards.push(createCard(
          `${land.id}-condition`,
          'Condition Creature',
          `Creature — ${ability.activationCondition.subtype}`,
        ))
      }
      seats[0].manaCounters = {
        white: 100,
        blue: 100,
        black: 100,
        red: 100,
        green: 100,
        colorless: 100,
      }
      seats[0].battlefieldCards.push(land)

      const activated = activateLandAbility(
        seats,
        state,
        1,
        land.id,
        abilityIndex,
        undefined,
        ability.manaCostX === true || ability.energyCostX === true ? 1 : undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        additionalCostCards.length > 0 ? additionalCostCards : undefined,
      )
      if (!activated.ok) {
        failures.push(`${land.name}: activation failed: ${activated.error}`)
        continue
      }
      if (ability.instructions.some((instruction: Card) =>
        JSON.stringify(instruction).includes('"do":"delayedTrigger"'))) {
        if (!resolveTopOfStack(seats, state).ok
          || state.delayedTriggers?.length !== 1) {
          failures.push(`${land.name}: delayed token trigger did not resolve`)
        }
        continue
      }
      const resolved = resolveTopOfStack(seats, state)
      if (!resolved.ok) {
        failures.push(`${land.name}: resolution failed: ${resolved.error}`)
        continue
      }
      const tokenName = ability.instructions.find((instruction: Card) =>
        isCreateTokensInstruction(instruction))?.tokenName
        ?? ability.instructions.find((instruction: Card) =>
          isCreateTokensInstruction(instruction))?.tokenDefinition?.name
      if (!seats[0].battlefieldCards.some((permanent) =>
        permanent.isToken === true
          && (permanent.name === tokenName || ability.instructions.some((instruction: Card) =>
            isCreateTokensInstruction(instruction)
            && instruction.tokenDefinition?.typeLine
            && permanent.type_line === instruction.tokenDefinition.typeLine)))) {
        failures.push(`${land.name}: resolution created no catalog token`)
      }
    }

    expect(failures).toEqual([])
  })

  it('pays Grove of the Guardian costs and creates its catalog Elemental token', async () => {
    const profiles = await loadLandProfiles()
    const grove = supportedLand(profiles.find((card) => card.name === 'Grove of the Guardian')!)
    const seat = createSeat(1)
    const state = createTurnState()
    const firstCreature = createCard('first-creature', 'First Creature', 'Creature — Human')
    const secondCreature = createCard('second-creature', 'Second Creature', 'Creature — Elf')
    seat.manaCounters.green = 1
    seat.manaCounters.white = 1
    seat.manaCounters.colorless = 3
    seat.battlefieldCards.push(grove, firstCreature, secondCreature)

    expect(activateLandAbility(
      [seat], state, seat.id, grove.id, 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined,
      [firstCreature.id, secondCreature.id],
    ).ok).toBe(true)
    expect(seat.battlefieldCards).not.toContain(grove)
    expect(firstCreature.rotation).toBe(90)
    expect(secondCreature.rotation).toBe(90)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)

    const elemental = seat.battlefieldCards.find((card) => card.name === 'Elemental')
    expect(elemental).toMatchObject({
      type_line: 'Token Creature — Elemental',
      power: '8',
      toughness: '8',
      colors: ['G', 'W'],
      keywords: ['Vigilance'],
    })
  })

  it('enforces Sliver Hive activation conditions and Equipment cost reduction', async () => {
    const profiles = await loadLandProfiles()
    const hive = supportedLand(profiles.find((card) => card.name === 'Sliver Hive')!)
    const mountain = supportedLand(profiles.find((card) => card.name === 'The Lonely Mountain')!)
    const seat = createSeat(1)
    const state = createTurnState()
    seat.manaCounters.colorless = 5
    seat.manaCounters.red = 1
    seat.battlefieldCards.push(hive, mountain)

    expect(activateLandAbility([seat], state, seat.id, hive.id, 0).ok).toBe(false)
    seat.battlefieldCards.push(createCard('sliver', 'Sliver', 'Creature — Sliver'))
    expect(activateLandAbility([seat], state, seat.id, hive.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)

    const equipment = Array.from({ length: 4 }, (_, index) =>
      createCard(`equipment-${index}`, `Equipment ${index}`, 'Artifact — Equipment'))
    seat.battlefieldCards.push(mountain, ...equipment)
    mountain.rotation = 0
    expect(activateLandAbility([seat], state, seat.id, mountain.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards.some((card) => card.name === 'Dwarf')).toBe(true)
  })

  it('uses local Mite token characteristics and preserves its ability text', async () => {
    const profiles = await loadLandProfiles()
    const mirrex = supportedLand(profiles.find((card) => card.name === 'Mirrex')!)
    const seat = createSeat(1)
    const state = createTurnState()
    seat.manaCounters.colorless = 3
    seat.battlefieldCards.push(mirrex)

    expect(activateLandAbility([seat], state, seat.id, mirrex.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    const mite = seat.battlefieldCards.find((card) => card.name === 'Phyrexian Mite')
    expect(mite).toMatchObject({
      type_line: 'Token Artifact Creature — Phyrexian Mite',
      power: '1',
      toughness: '1',
      keywordValues: { Toxic: 1 },
    })
    expect(mite.oracle_text).toContain('This creature can\'t block.')
    expect(deriveCardCharacteristics(mite, state.continuousEffects, [seat], state).colors)
      .toEqual([])
  })

  it('mills after Argoth creates a Bear token', async () => {
    const profiles = await loadLandProfiles()
    const argoth = supportedLand(profiles.find((card) =>
      card.name === 'Argoth, Sanctum of Nature')!)
    const seat = createSeat(1)
    const state = createTurnState()
    seat.manaCounters.green = 2
    seat.manaCounters.colorless = 2
    seat.mainDeck = Array.from({ length: 4 }, (_, index) =>
      createCard(`deck-${index}`, `Deck Card ${index}`, 'Sorcery'))
    seat.deckCount = seat.mainDeck.length
    seat.battlefieldCards.push(argoth)

    expect(activateLandAbility([seat], state, seat.id, argoth.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.graveyardCards).toHaveLength(3)
    expect(seat.battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Bear',
      power: '2',
      toughness: '2',
    }))
  })

  it('uses Chocobo Camp mana to put a counter on the next Bird spell', async () => {
    const profiles = await loadLandProfiles()
    const camp = supportedLand(profiles.find((card) => card.name === 'Chocobo Camp')!)
    const seat = createSeat(1)
    const state = createTurnState()
    seat.battlefieldCards.push(camp)
    const options = getLandManaAbilityOptions(camp, [seat], state)
    const campOption = options.findIndex((option) => option.nextBirdGetsCounter === true)
    expect(campOption).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(
      [seat], state, seat.id, camp.id, 'green', campOption,
    ).ok).toBe(true)

    const bird = createCard('bird-spell', 'Bird Spell', 'Creature — Bird', {
      mana_cost: '{1}',
      cmc: 1,
      colors: ['G'],
      power: '1',
      toughness: '1',
    })
    seat.handCards.push(bird)
    seat.handCount = 1
    seat.manaCounters.colorless = 1
    const definition = getCardSpellDefinition(bird)
    expect(definition).not.toBeNull()
    expect(castSpell([seat], state, seat.id, bird.id, definition).ok).toBe(true)
    expect(state.stack.at(-1)?.chocoboBirdEntryCounters).toBe(1)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards.find((card) => card.id === bird.id)?.plusOneCounters).toBe(1)
  })

  it('lets Tomb of Urami avoid its damage while an Ogre is controlled', async () => {
    const profiles = await loadLandProfiles()
    const tomb = supportedLand(profiles.find((card) => card.name === 'Tomb of Urami')!)
    const seat = createSeat(1)
    const state = createTurnState()
    seat.battlefieldCards.push(tomb)
    const manaOption = getLandManaAbilityOptions(tomb, [seat], state)
      .findIndex((option) => option.damageIfNoSubtype === 'Ogre')
    expect(manaOption).toBeGreaterThanOrEqual(0)
    seat.battlefieldCards.push(createCard('ogre', 'Ogre', 'Creature — Ogre'))
    expect(tapBasicLandForMana([seat], state, seat.id, tomb.id, 'black', manaOption).ok).toBe(true)
    expect(seat.lifeTotal).toBe(40)
  })

  it('sacrifices a Plains for Kjeldoran Outpost and creates a Soldier token', async () => {
    const profiles = await loadLandProfiles()
    const outpost = supportedLand(profiles.find((card) => card.name === 'Kjeldoran Outpost')!)
    const seat = createSeat(1)
    const state = createTurnState()
    const plains = createCard('plains', 'Plains', 'Basic Land — Plains', {
      produced_mana: ['W'],
    })
    seat.battlefieldCards.push(plains)
    seat.handCards.push(outpost)
    seat.handCount = 1

    expect(playBasicLand([seat], state, seat.id, outpost.id)).toMatchObject({ ok: false })
    expect(playBasicLand([seat], state, seat.id, outpost.id, {
      sacrificeLandCardIds: [plains.id],
    }).ok).toBe(true)
    expect(seat.battlefieldCards).toContainEqual(expect.objectContaining({ name: outpost.name }))

    const battlefieldOutpost = seat.battlefieldCards.find((card) =>
      card.name === 'Kjeldoran Outpost')!
    seat.manaCounters.white = 1
    seat.manaCounters.colorless = 1
    expect(activateLandAbility([seat], state, seat.id, battlefieldOutpost.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Soldier',
      type_line: 'Token Creature — Soldier',
    }))
  })

  it('fires Dalkovan Encampment attack and delayed end-step triggers', async () => {
    const profiles = await loadLandProfiles()
    const encampment = supportedLand(profiles.find((card) =>
      card.name === 'Dalkovan Encampment')!)
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const attacker = createCard('attacker', 'Attacker', 'Creature — Human', {
      enteredTurnNumber: 0,
    })
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 2
    seats[0].battlefieldCards.push(encampment, attacker)

    expect(activateLandAbility(seats, state, 1, encampment.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    state.step = 'declareAttackers'
    expect(declareAttacker(seats, state, 1, attacker.id, 2).ok).toBe(true)
    const firstPass = passPriority(seats, state, 1)
    const finalized = passPriority(seats, firstPass.turnState, 2)
    expect(finalized.queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(seats, finalized.turnState).ok).toBe(true)

    const warriors = seats[0].battlefieldCards.filter((card) => card.name === 'Warrior')
    expect(warriors).toHaveLength(2)
    expect(warriors.every((card) => card.rotation === 90)).toBe(true)
    expect(finalized.turnState.attackers.filter((attack) =>
      warriors.some((card) => card.id === attack.cardId))).toHaveLength(2)

    const endStep = advanceCombatStep(seats, {
      ...finalized.turnState,
      step: 'postcombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
    })
    expect(endStep.queuedTriggerCount).toBe(2)
    resolveTopOfStack(seats, endStep.turnState)
    resolveTopOfStack(seats, endStep.turnState)
    expect(seats[0].battlefieldCards.some((card) => card.name === 'Warrior')).toBe(false)
  })

  it('creates an Eldrazi Scion whose sacrifice ability adds colorless mana', async () => {
    const profiles = await loadLandProfiles()
    const bed = supportedLand(profiles.find((card) => card.name === 'Spawning Bed')!)
    const seat = createSeat(1)
    const state = createTurnState()
    seat.manaCounters.colorless = 6
    seat.battlefieldCards.push(bed)

    expect(activateLandAbility([seat], state, seat.id, bed.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    const scion = seat.battlefieldCards.find((card) => card.name === 'Eldrazi Scion')!
    expect(getCardActivatedAbilityDefinition(scion)).not.toBeNull()
    expect(activateLandAbility([seat], state, seat.id, scion.id).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.battlefieldCards).not.toContain(scion)
    expect(seat.manaCounters.colorless).toBe(1)
  })

  it('restricts Jasmine Dragon Tea Shop mana to Ally spells and Ally abilities', async () => {
    const profiles = await loadLandProfiles()
    const teaShop = supportedLand(profiles.find((card) =>
      card.name === 'Jasmine Dragon Tea Shop')!)
    const seat = createSeat(1)
    const state = createTurnState()
    seat.battlefieldCards.push(teaShop)
    const options = getLandManaAbilityOptions(teaShop, [seat], state)
    const allyOption = options.findIndex((option) =>
      option.spellRestriction === 'subtype-spell:ally')
    expect(allyOption).toBeGreaterThanOrEqual(0)
    const color = options[allyOption].colors[0]
    expect(tapBasicLandForMana([seat], state, seat.id, teaShop.id, color, allyOption).ok).toBe(true)
    expect(getManaPayment(seat, { generic: 1 })).toBeNull()
    expect(getManaPayment(seat, { generic: 1 }, 'subtype-spell:ally')).not.toBeNull()
  })
})
