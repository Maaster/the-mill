import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  performStateBasedActions,
  playBasicLand,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { applyReplacementEffects, expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'

const cohortNames = [
  'Accursed Duneyard',
  'Balduvian Trading Post',
  'Desert',
  'Eiganjo Castle',
  'Elephant Graveyard',
  'Kor Haven',
  'Labyrinth of Skophos',
  'Maze of Ith',
  'Maze of Shadows',
  "Minamo, School at Water's Edge",
  'Prahv, Spires of Order',
  'Swarmyard',
  'Wirewood Lodge',
]

const expectedOracleText: Record<string, string> = {
  'Accursed Duneyard': '{T}: Add {C}.\n{2}, {T}: Regenerate target Shade, Skeleton, Specter, Spirit, Vampire, Wraith, or Zombie. (The next time it would be destroyed this turn, instead tap it, remove it from combat, and heal all damage on it.)',
  'Balduvian Trading Post': 'If this land would enter, sacrifice an untapped Mountain instead. If you do, put this land onto the battlefield. If you don\'t, put it into its owner\'s graveyard.\n{T}: Add {C}{R}.\n{1}, {T}: This land deals 1 damage to target attacking creature.',
  Desert: '{T}: Add {C}.\n{T}: This land deals 1 damage to target attacking creature. Activate only during the end of combat step.',
  'Eiganjo Castle': '{T}: Add {W}.\n{W}, {T}: Prevent the next 2 damage that would be dealt to target legendary creature this turn.',
  'Elephant Graveyard': '{T}: Add {C}.\n{T}: Regenerate target Elephant.',
  'Kor Haven': '{T}: Add {C}.\n{1}{W}, {T}: Prevent all combat damage that would be dealt by target attacking creature this turn.',
  'Labyrinth of Skophos': '{T}: Add {C}.\n{4}, {T}: Remove target attacking or blocking creature from combat.',
  'Maze of Ith': '{T}: Untap target attacking creature. Prevent all combat damage that would be dealt to and dealt by that creature this turn.',
  'Maze of Shadows': '{T}: Add {C}.\n{T}: Untap target attacking creature with shadow. Prevent all combat damage that would be dealt to and dealt by that creature this turn.',
  "Minamo, School at Water's Edge": '{T}: Add {U}.\n{U}, {T}: Untap target legendary permanent.',
  'Prahv, Spires of Order': '{T}: Add {C}.\n{4}{W}{U}, {T}: Prevent all damage a source of your choice would deal this turn.',
  Swarmyard: '{T}: Add {C}.\n{T}: Regenerate target Insect, Rat, Spider, or Squirrel. (The next time it would be destroyed this turn, instead tap it, remove it from combat, and heal all damage on it.)',
  'Wirewood Lodge': '{T}: Add {C}.\n{G}, {T}: Untap target Elf.',
}

const expectedCommanderPrintings: Record<string, number> = {
  'Accursed Duneyard': 2,
  'Balduvian Trading Post': 1,
  Desert: 7,
  'Eiganjo Castle': 3,
  'Elephant Graveyard': 1,
  'Kor Haven': 6,
  'Labyrinth of Skophos': 5,
  'Maze of Ith': 10,
  'Maze of Shadows': 1,
  "Minamo, School at Water's Edge": 6,
  'Prahv, Spires of Order': 1,
  Swarmyard: 10,
  'Wirewood Lodge': 4,
}

const expectedManaProductions: Record<string, string[][]> = {
  'Accursed Duneyard': [['C']],
  'Balduvian Trading Post': [['C', 'R']],
  Desert: [['C']],
  'Eiganjo Castle': [['W']],
  'Elephant Graveyard': [['C']],
  'Kor Haven': [['C']],
  'Labyrinth of Skophos': [['C']],
  'Maze of Ith': [],
  'Maze of Shadows': [['C']],
  "Minamo, School at Water's Edge": [['U']],
  'Prahv, Spires of Order': [['C']],
  Swarmyard: [['C']],
  'Wirewood Lodge': [['C']],
}

function createSeat(id: number): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [] as Array<Record<string, any>>,
    handCards: [] as Array<Record<string, any>>,
    handCount: 0,
    battlefieldCards: [] as Array<Record<string, any>>,
    battlefieldCount: 0,
    graveyardCards: [] as Array<Record<string, any>>,
    graveyardCount: 0,
    exileCards: [] as Array<Record<string, any>>,
    exileCount: 0,
  }
}

function createSeats(): any {
  return [createSeat(1), createSeat(2)]
}

function createTurnState(): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as Array<Record<string, any>>,
    attackers: [] as Array<Record<string, any>>,
    blockers: [] as Array<Record<string, any>>,
    continuousEffects: [] as Array<Record<string, any>>,
    replacementEffects: [] as Array<Record<string, any>>,
  }
}

function createLand(name: string, typeLine = 'Land'): any {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    ownerSeatId: 1,
    type_line: typeLine,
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
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createCreature(id: string, typeLine = 'Creature — Human', power = '2', toughness = '2'): any {
  return {
    id,
    name: id,
    ownerSeatId: 1,
    type_line: typeLine,
    mana_cost: '',
    cmc: 1,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    power,
    toughness,
    damageMarked: 0,
    plusOneCounters: 0,
    rotation: 0,
  }
}

function addAttacker(state: ReturnType<typeof createTurnState>, attackerId: string) {
  state.attackers.push({ cardId: attackerId, defenderSeatId: 2 })
}

describe('combat-protection activated land cohort', () => {
  it('matches every Commander-legal local Oracle profile in the 13-card cohort', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const names = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards
      WHERE name IN (${names})
    `)
    const foundNames = new Set<string>()
    const unsupportedProfiles: string[] = []
    const printingCountByName = new Map<string, number>()
    const profilesByName = new Map<string, Set<string>>()
    let commanderProfileCount = 0
    try {
      for (const row of result[0]?.values ?? []) {
        const [
          name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
          keywordCosts, oracleText, producedMana, cardFaces, legalities,
        ] = row as [
          string, string, number, string, string, string, string, string, string, string, string, string,
        ]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        commanderProfileCount += 1
        foundNames.add(name)
        printingCountByName.set(name, (printingCountByName.get(name) ?? 0) + 1)
        const profiles = profilesByName.get(name) ?? new Set<string>()
        profiles.add(oracleText)
        profilesByName.set(name, profiles)
        if (oracleText !== expectedOracleText[name]) {
          unsupportedProfiles.push(`${name}: local Oracle profile differs from the eligible profile.`)
        }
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
        const definition = getCardLandRulesDefinition(card)
        if (!definition?.activatedAbilities?.length
          || JSON.stringify(definition.manaProductions) !== JSON.stringify(expectedManaProductions[name])
          || !oracleText.includes('{T}: Add') && name !== 'Maze of Ith'
          || (name === 'Balduvian Trading Post'
            && !definition.sacrificeUntappedMountainOnEntry)
          || (name === 'Desert' && !oracleText.includes('end of combat step'))
          || (name === 'Maze of Ith' && !oracleText.includes('to and dealt by'))
          || (name === 'Prahv, Spires of Order'
            && !definition.activatedAbilities[0].chooseDamageSource)) {
          unsupportedProfiles.push(`${name}: ${oracleText}`)
        }
      }
    } finally {
      database.close()
    }
    expect([...foundNames].sort()).toEqual([...cohortNames].sort())
    expect(commanderProfileCount).toBeGreaterThanOrEqual(57)
    for (const [name, minCount] of Object.entries(expectedCommanderPrintings)) {
      expect(printingCountByName.get(name) ?? 0).toBeGreaterThanOrEqual(minCount)
    }
    expect([...profilesByName.values()].every((profiles) => profiles.size === 1)).toBe(true)
    expect(unsupportedProfiles).toEqual([])
  })

  it('enforces subtype regeneration targets and uses one-turn regeneration shields', () => {
    const seats = createSeats()
    const state = createTurnState()
    const land = createLand('Swarmyard')
    const rat = createCreature('rat', 'Creature — Rat')
    const elf = createCreature('elf', 'Creature — Elf')
    addAttacker(state, rat.id)
    seats[0].battlefieldCards.push(land, rat, elf)

    expect(activateLandAbility(seats, state, 1, land.id, 0, elf.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, land.id, 0, rat.id)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(rat.regenerationShields).toBe(1)

    rat.damageMarked = 2
    const result = performStateBasedActions(seats, state)
    expect(result.destroyedCards).toEqual([])
    expect(rat.rotation).toBe(90)
    expect(rat.damageMarked).toBe(0)
    expect(state.attackers).toEqual([])

    rat.regenerationShields = 1
    rat.regenerationShieldTurnNumber = state.turnNumber
    state.turnNumber += 1
    state.continuousEffects = []
    state.replacementEffects = []
    expireEndOfTurnEffects(state, seats)
    expect(rat.regenerationShields).toBeUndefined()
  })

  it('checks all subtype regeneration target sets and mana costs', () => {
    const seats = createSeats()
    const state = createTurnState()
    const duneyard = createLand('Accursed Duneyard')
    const elephantGraveyard = createLand('Elephant Graveyard')
    const spirit = createCreature('spirit', 'Creature — Spirit')
    const rat = createCreature('rat', 'Creature — Rat')
    const elephant = createCreature('elephant', 'Creature — Elephant')
    seats[0].battlefieldCards.push(duneyard, elephantGraveyard, spirit, rat, elephant)
    seats[0].manaCounters.colorless = 1
    expect(activateLandAbility(seats, state, 1, duneyard.id, 0, spirit.id).ok).toBe(false)
    seats[0].manaCounters.colorless = 2
    expect(activateLandAbility(seats, state, 1, duneyard.id, 0, rat.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, duneyard.id, 0, spirit.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(spirit.regenerationShields).toBe(1)
    expect(activateLandAbility(seats, state, 1, elephantGraveyard.id, 0, spirit.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, elephantGraveyard.id, 0, elephant.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(elephant.regenerationShields).toBe(1)
  })

  it('keeps Eiganjo Castle prevention separate from unlimited source prevention', () => {
    const seats = createSeats()
    const state = createTurnState()
    const castle = createLand('Eiganjo Castle')
    const legendary = createCreature('legendary', 'Legendary Creature — Human')
    const ordinary = createCreature('ordinary')
    seats[0].manaCounters.white = 1
    seats[0].battlefieldCards.push(castle, legendary, ordinary)

    expect(activateLandAbility(seats, state, 1, castle.id, 0, ordinary.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, castle.id, 0, legendary.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    for (let index = 0; index < 3; index += 1) {
      const replaced = applyReplacementEffects(seats, state, {
        type: 'damage',
        sourceCardId: 'source',
        targetCardId: legendary.id,
        amount: 1,
      })
      expect(replaced.event.amount).toBe(index < 2 ? 0 : 1)
    }
  })

  it('applies attacker-only and bilateral combat prevention during real combat damage', () => {
    const seats = createSeats()
    const state = createTurnState()
    const haven = createLand('Kor Haven')
    const attacker = createCreature('attacker', 'Creature — Warrior', '3', '3')
    const blocker = createCreature('blocker', 'Creature — Soldier', '2', '2')
    const maze = createLand('Maze of Ith')
    attacker.rotation = 90
    state.step = 'declareBlockers'
    addAttacker(state, attacker.id)
    state.blockers.push({ cardId: blocker.id, attackerId: attacker.id })
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 1
    seats[0].battlefieldCards.push(haven, attacker, blocker)

    expect(activateLandAbility(seats, state, 1, haven.id, 0, blocker.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, haven.id, 0, attacker.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    state.step = 'combatDamage'
    expect(resolveCombatDamage(seats, state).ok).toBe(true)
    expect(blocker.damageMarked).toBe(0)
    expect(attacker.damageMarked).toBe(2)
    expect(seats[1].lifeTotal).toBe(40)

    const secondState = createTurnState()
    secondState.step = 'declareBlockers'
    const secondAttacker = createCreature('second-attacker', 'Creature — Warrior', '3', '3')
    const secondBlocker = createCreature('second-blocker', 'Creature — Soldier', '2', '2')
    secondAttacker.rotation = 90
    secondState.attackers.push({ cardId: secondAttacker.id, defenderSeatId: 2 })
    secondState.blockers.push({ cardId: secondBlocker.id, attackerId: secondAttacker.id })
    const mazeCard = createLand('Maze of Ith')
    seats[0].battlefieldCards.push(mazeCard, secondAttacker, secondBlocker)
    expect(activateLandAbility(seats, secondState, 1, mazeCard.id, 0, secondAttacker.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, secondState).ok).toBe(true)
    expect(secondAttacker.rotation).toBe(0)
    expect(applyReplacementEffects(seats, secondState, {
      type: 'damage',
      sourceCardId: secondAttacker.id,
      targetCardId: secondAttacker.id,
      amount: 1,
    }).event.amount).toBe(1)
    secondState.step = 'combatDamage'
    expect(resolveCombatDamage(seats, secondState).ok).toBe(true)
    expect(secondAttacker.damageMarked).toBe(0)
    expect(secondBlocker.damageMarked).toBe(0)
  })

  it('removes only an attacking or blocking target from combat', () => {
    const seats = createSeats()
    const state = createTurnState()
    const labyrinth = createLand('Labyrinth of Skophos')
    const attacker = createCreature('attacker')
    const blocker = createCreature('blocker')
    state.step = 'declareBlockers'
    state.attackers.push({ cardId: attacker.id, defenderSeatId: 2 })
    state.blockers.push({ cardId: blocker.id, attackerId: attacker.id })
    seats[0].manaCounters.colorless = 4
    seats[0].battlefieldCards.push(labyrinth, attacker, blocker)

    expect(activateLandAbility(seats, state, 1, labyrinth.id, 0, createCreature('not-combat').id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, labyrinth.id, 0, blocker.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.attackers.map((item) => item.cardId)).toEqual([attacker.id])
    expect(state.blockers).toEqual([])
  })

  it('limits Desert to end of combat and validates shadow and legendary untap targets', () => {
    const seats = createSeats()
    const state = createTurnState()
    const desert = createLand('Desert')
    const attacker = createCreature('attacker')
    attacker.rotation = 90
    state.attackers.push({ cardId: attacker.id, defenderSeatId: 2 })
    seats[0].battlefieldCards.push(desert, attacker)
    expect(activateLandAbility(seats, state, 1, desert.id, 0, attacker.id).ok).toBe(false)
    state.step = 'endOfCombat'
    expect(activateLandAbility(seats, state, 1, desert.id, 0, attacker.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(attacker.damageMarked).toBe(1)

    const shadowMaze = createLand('Maze of Shadows')
    const ordinary = createCreature('ordinary')
    const shadow = createCreature('shadow', 'Creature — Faerie')
    shadow.keywords = ['Shadow']
    shadow.rotation = 90
    state.step = 'declareBlockers'
    state.attackers = [{ cardId: shadow.id, defenderSeatId: 2 }, { cardId: ordinary.id, defenderSeatId: 2 }]
    seats[0].battlefieldCards.push(shadowMaze, ordinary, shadow)
    expect(activateLandAbility(seats, state, 1, shadowMaze.id, 0, ordinary.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, shadowMaze.id, 0, shadow.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(shadow.rotation).toBe(0)
  })

  it('prevents all damage from Prahv’s selected source without making it a target', () => {
    const seats = createSeats()
    const state = createTurnState()
    const prahv = createLand('Prahv, Spires of Order')
    const source = createCreature('source')
    const otherSource = createCreature('other-source')
    seats[0].manaCounters.colorless = 4
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.blue = 1
    seats[0].battlefieldCards.push(prahv, source, otherSource)

    expect(activateLandAbility(seats, state, 1, prahv.id, 0).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, prahv.id, 0, otherSource.id).ok).toBe(true)
    expect(state.stack[0].targets).toEqual([])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage', sourceCardId: otherSource.id, targetSeatId: 2, amount: 5,
    }).event.amount).toBe(0)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage', sourceCardId: source.id, targetSeatId: 2, amount: 5,
    }).event.amount).toBe(5)
  })

  it('requires and applies Balduvian Trading Post’s untapped-Mountain entry replacement', () => {
    const seats = createSeats()
    const state = createTurnState()
    const post = {
      ...createLand('Balduvian Trading Post'),
      id: 'post-hand',
    }
    const tappedMountain = { ...createLand('mountain', 'Basic Land — Mountain'), id: 'tapped-mountain', rotation: 90 }
    seats[0].handCards.push(post)
    seats[0].battlefieldCards.push(tappedMountain)
    seats[0].handCount = 1

    const failedEntry = playBasicLand(seats, state, 1, post.id)
    expect(failedEntry, failedEntry.error).toMatchObject({ ok: true, destination: 'graveyard' })
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(post.id)

    const secondPost = { ...post, id: 'post-hand-2' }
    const mountain = { ...tappedMountain, id: 'mountain-untapped', rotation: 0 }
    seats[0].handCards.push(secondPost)
    seats[0].battlefieldCards.push(mountain)
    state.landPlayUsedThisTurn = false
    state.landPlaysThisTurn = 0
    expect(playBasicLand(seats, state, 1, secondPost.id, { sacrificeLandCardIds: ['tapped-mountain'] }).ok).toBe(false)
    const entry = playBasicLand(seats, state, 1, secondPost.id, { sacrificeLandCardIds: [mountain.id] })
    expect(entry, entry.error).toMatchObject({ ok: true })
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(mountain.id)
    expect(seats[0].battlefieldCards.map((card) => card.id)).toContain(secondPost.id)
    expect(tapBasicLandForMana(seats, state, 1, secondPost.id)).toMatchObject({ ok: true })
    expect(seats[0].manaCounters.colorless).toBe(1)
    expect(seats[0].manaCounters.red).toBe(1)

    const thirdPost = { ...post, id: 'post-hand-3' }
    const declinedMountain = { ...tappedMountain, id: 'declined-mountain', rotation: 0 }
    seats[0].handCards.push(thirdPost)
    seats[0].battlefieldCards.push(declinedMountain)
    state.landPlayUsedThisTurn = false
    state.landPlaysThisTurn = 0
    expect(playBasicLand(seats, state, 1, thirdPost.id, { sacrificeLandCardIds: [] }).ok).toBe(false)
    declinedMountain.rotation = 90
    const noEligibleEntry = playBasicLand(seats, state, 1, thirdPost.id, { sacrificeLandCardIds: [] })
    expect(noEligibleEntry).toMatchObject({ ok: true, destination: 'graveyard' })
    expect(seats[0].battlefieldCards.map((card) => card.id)).toContain(declinedMountain.id)

    const abilitySeats = createSeats()
    const abilityState = createTurnState()
    const abilityPost = createLand('Balduvian Trading Post')
    const attacking = createCreature('attacking')
    const notAttacking = createCreature('not-attacking')
    attacking.rotation = 90
    abilityState.attackers.push({ cardId: attacking.id, defenderSeatId: 2 })
    abilitySeats[0].battlefieldCards.push(abilityPost, attacking, notAttacking)
    expect(activateLandAbility(abilitySeats, abilityState, 1, abilityPost.id, 0, attacking.id).ok).toBe(false)
    abilitySeats[0].manaCounters.colorless = 1
    expect(activateLandAbility(abilitySeats, abilityState, 1, abilityPost.id, 0, notAttacking.id).ok).toBe(false)
    expect(activateLandAbility(abilitySeats, abilityState, 1, abilityPost.id, 0, attacking.id).ok).toBe(true)
    expect(resolveTopOfStack(abilitySeats, abilityState).ok).toBe(true)
    expect(attacking.damageMarked).toBe(1)
  })

  it('untaps only a legendary permanent with Minamo and untaps an Elf with Wirewood Lodge', () => {
    const seats = createSeats()
    const state = createTurnState()
    const minamo = createLand("Minamo, School at Water's Edge", 'Legendary Land')
    const wirewood = createLand('Wirewood Lodge')
    const legendary = createCreature('legendary', 'Legendary Artifact')
    const ordinary = createCreature('ordinary')
    const elf = createCreature('elf', 'Creature — Elf')
    legendary.rotation = 90
    ordinary.rotation = 90
    elf.rotation = 90
    seats[0].manaCounters.blue = 0
    seats[0].manaCounters.green = 0
    seats[0].battlefieldCards.push(minamo, wirewood, legendary, ordinary, elf)

    expect(activateLandAbility(seats, state, 1, minamo.id, 0, ordinary.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, minamo.id, 0, legendary.id).ok).toBe(false)
    seats[0].manaCounters.blue = 1
    expect(activateLandAbility(seats, state, 1, minamo.id, 0, legendary.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(legendary.rotation).toBe(0)

    expect(activateLandAbility(seats, state, 1, wirewood.id, 0, ordinary.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, wirewood.id, 0, elf.id).ok).toBe(false)
    seats[0].manaCounters.green = 1
    expect(activateLandAbility(seats, state, 1, wirewood.id, 0, elf.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(elf.rotation).toBe(0)
  })
})
