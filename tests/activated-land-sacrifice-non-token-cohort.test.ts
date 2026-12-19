import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'
import {
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
  deriveCardCharacteristics,
  getLandManaAbilityOptions,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { advanceCombatStep, resolveCombatDamage } from '../server/combat-rules.mjs'

const landNames = [
  'Ally Encampment',
  'Blighted Fen',
  'Blighted Gorge',
  'Blighted Steppe',
  'Command Beacon',
  'Emergence Zone',
  'Immersturm Skullcairn',
  'Quicksand',
  'Throne of the High City',
  'Wintermoon Mesa',
]

type Card = ReturnType<typeof createCard>

function createCard(
  id: string,
  name: string,
  type_line = 'Land',
  oracle_text = '',
  options: Record<string, unknown> = {},
) {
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
    produced_mana: ['C'],
    oracle_text,
    card_faces: [],
    tokens: [],
    rotation: 0,
    ...options,
  }
}

function createLand(name: string, oracleText: string, producedMana: string[] = ['C']) {
  const card = createCard(name.toLocaleLowerCase('en'), name, 'Land', oracleText, {
    produced_mana: producedMana,
  })
  const definition = getCardLandRulesDefinition(card)
  if (!definition) throw new Error(`${name} did not compile`)
  return { ...card, landRulesDefinition: definition }
}

function createSeat(id: number) {
  return {
    id,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {} as Record<string, Record<string, number>>,
    mainDeck: [] as Card[],
    handCards: [] as Card[],
    handCount: 0,
    battlefieldCards: [] as Card[],
    graveyardCards: [] as Card[],
    graveyardCount: 0,
    exileCards: [] as Card[],
    commanderCard: null as Card | null,
    partnerCommanderCard: null as Card | null,
  }
}

function createSeats() {
  return [createSeat(1), createSeat(2), createSeat(3)]
}

function createState() {
  return {
    ...createRulesRuntimeState(),
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    attackers: [] as Array<{ cardId: string; defenderSeatId: number }>,
    blockers: [],
  }
}

function activate(
  seats: ReturnType<typeof createSeats>,
  state: ReturnType<typeof createState>,
  land: Card,
  options: {
    abilityIndex?: number
    targetCardId?: string
    secondTargetCardId?: string
    targetSeatId?: number
  } = {},
) {
  return activateLandAbility(
    seats,
    state,
    1,
    land.id,
    options.abilityIndex ?? 0,
    options.targetCardId,
    undefined,
    options.targetSeatId,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.secondTargetCardId,
  )
}

describe('sacrifice lands and other permanents for non-token effects cohort', () => {
  it('compiles every Commander-legal local-catalog profile in the ten-name cohort', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = landNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const rows = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards
      WHERE name IN (${escapedNames})
    `)[0]?.values ?? []
    const profiles = new Map<string, number>()
    const failures: string[] = []
    try {
      for (const row of rows) {
        const [
          name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
          keywordCosts, oracleText, producedMana, cardFaces, legalities,
        ] = row as [string, string, number, string, string, string, string, string, string, string, string, string]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        profiles.set(name, (profiles.get(name) ?? 0) + 1)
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
        if (!definition?.activatedAbilities?.length) {
          failures.push(`${name}: ${JSON.stringify(card)}`)
        }
      }
    } finally {
      database.close()
    }
    expect([...profiles.keys()].sort()).toEqual([...landNames].sort())
    expect(failures).toEqual([])
    expect(profiles.get('Ally Encampment')).toBeGreaterThan(1)
  })

  it('returns a controlled Ally and restricts Ally Encampment mana to Ally spells', () => {
    const seats = createSeats()
    const state = createState()
    const seat = seats[0]
    const land = createLand(
      'Ally Encampment',
      '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast an Ally spell.\n{1}, {T}, Sacrifice this land: Return target Ally you control to its owner\'s hand.',
      ['B', 'C', 'G', 'R', 'U', 'W'],
    )
    const manaLand = { ...land, id: 'ally-mana-land' }
    const ally = createCard('ally', 'Ally', 'Creature — Ally', '', { ownerSeatId: 1 })
    seat.battlefieldCards.push(land, manaLand, ally)
    seat.manaCounters.colorless = 1

    const manaOptions = getLandManaAbilityOptions(manaLand, seats, state)
    const restrictedOption = manaOptions.findIndex((option) =>
      option.spellRestriction === 'subtype-spell:ally' && option.colors.includes('red'))
    expect(restrictedOption).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(seats, state, 1, manaLand.id, 'red', restrictedOption).ok).toBe(true)
    expect(seat.restrictedManaCounters['subtype-spell:ally']?.red).toBe(1)

    expect(activate(seats, state, land, { targetCardId: ally.id }).ok).toBe(true)
    expect(seat.battlefieldCards).not.toContain(land)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.handCards).toContain(ally)

    const allySpell = createCard('ally-spell', 'Ally Spell', 'Creature — Ally', '', {
      mana_cost: '{R}',
    })
    seat.handCards.push(allySpell)
    expect(castSpell(seats, state, 1, allySpell.id, {
      manaCost: { red: 1 },
      speed: 'sorcery',
      permanentType: 'creature',
      instructions: [],
    }).ok).toBe(true)
    expect(seat.restrictedManaCounters['subtype-spell:ally']?.red).toBe(0)

    const nonAllySeats = createSeats()
    const nonAllyState = createState()
    const nonAlly = createCard('non-ally-spell', 'Non-Ally', 'Creature — Human', '', {
      mana_cost: '{R}',
    })
    nonAllySeats[0].handCards.push(nonAlly)
    nonAllySeats[0].restrictedManaCounters['subtype-spell:ally'] = { red: 1 }
    expect(castSpell(nonAllySeats, nonAllyState, 1, nonAlly.id, {
      manaCost: { red: 1 },
      speed: 'sorcery',
      permanentType: 'creature',
      instructions: [],
    }).ok).toBe(false)
  })

  it('lets the targeted opponent choose a creature to sacrifice for Blighted Fen', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand(
      'Blighted Fen',
      '{T}: Add {C}.\n{4}{B}, {T}, Sacrifice this land: Target opponent sacrifices a creature of their choice.',
    )
    const opponentCreature = createCard('opponent-creature', 'Creature', 'Creature — Beast', '', {
      ownerSeatId: 2,
    })
    seats[0].battlefieldCards.push(land)
    seats[1].battlefieldCards.push(opponentCreature)
    seats[0].manaCounters.colorless = 4
    seats[0].manaCounters.black = 1

    expect(activate(seats, state, land, { targetSeatId: 2 }).ok).toBe(true)
    seats[1].battlefieldCards.push(createCard('opponent-creature-2', 'Creature', 'Creature — Beast', '', {
      ownerSeatId: 2,
    }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: 2,
      decision: { type: 'chooseObjects' },
    })
    expect(resolvePendingKeywordChoice(seats, state, 2, { values: [opponentCreature.id] }).ok).toBe(true)
    expect(seats[1].graveyardCards).toContain(opponentCreature)
  })

  it('deals Blighted Gorge damage to a chosen player target', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand(
      'Blighted Gorge',
      '{T}: Add {C}.\n{4}{R}, {T}, Sacrifice this land: It deals 2 damage to any target.',
    )
    seats[0].battlefieldCards.push(land)
    seats[0].manaCounters.colorless = 4
    seats[0].manaCounters.red = 1

    expect(activate(seats, state, land, { targetSeatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(38)

    const creatureSeats = createSeats()
    const creatureState = createState()
    const creatureLand = createLand(
      'Blighted Gorge',
      '{T}: Add {C}.\n{4}{R}, {T}, Sacrifice this land: It deals 2 damage to any target.',
    )
    const targetCreature = createCard('target-creature', 'Target', 'Creature', '', {
      ownerSeatId: 2,
      power: '2',
      toughness: '2',
    })
    creatureSeats[0].battlefieldCards.push(creatureLand)
    creatureSeats[1].battlefieldCards.push(targetCreature)
    creatureSeats[0].manaCounters.colorless = 4
    creatureSeats[0].manaCounters.red = 1
    expect(activate(creatureSeats, creatureState, creatureLand, {
      targetCardId: targetCreature.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(creatureSeats, creatureState).ok).toBe(true)
    expect(creatureSeats[1].graveyardCards).toContainEqual(targetCreature)
  })

  it('gains Blighted Steppe life from the controller’s creature count', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand(
      'Blighted Steppe',
      '{T}: Add {C}.\n{3}{W}, {T}, Sacrifice this land: You gain 2 life for each creature you control.',
    )
    seats[0].battlefieldCards.push(
      land,
      createCard('creature-1', 'Creature 1', 'Creature'),
      createCard('creature-2', 'Creature 2', 'Creature'),
    )
    seats[0].manaCounters.colorless = 3
    seats[0].manaCounters.white = 1

    expect(activate(seats, state, land).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(44)
  })

  it('moves a selected commander from the command zone to its owner’s hand for Command Beacon', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand(
      'Command Beacon',
      '{T}: Add {C}.\n{T}, Sacrifice this land: Put your commander into your hand from the command zone.',
    )
    const commander = createCard('commander', 'Commander', 'Legendary Creature', '', {
      ownerSeatId: 1,
    })
    const partnerCommander = createCard('partner-commander', 'Partner', 'Legendary Creature', '', {
      ownerSeatId: 1,
    })
    seats[0].battlefieldCards.push(land)
    seats[0].commanderCard = commander
    seats[0].partnerCommanderCard = partnerCommander

    expect(activate(seats, state, land).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption',
      options: [{ value: commander.id }, { value: partnerCommander.id }] })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: partnerCommander.id }).ok).toBe(true)
    expect(seats[0].commanderCard).toBe(commander)
    expect(seats[0].partnerCommanderCard).toBeNull()
    expect(seats[0].handCards).toContain(partnerCommander)
    expect(seats[0].handCount).toBe(seats[0].handCards.length)
  })

  it('grants Emergence Zone spell timing only until the current turn ends', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand(
      'Emergence Zone',
      '{T}: Add {C}.\n{1}, {T}, Sacrifice this land: You may cast spells this turn as though they had flash.',
    )
    seats[0].battlefieldCards.push(land)
    seats[0].manaCounters.colorless = 1

    expect(activate(seats, state, land).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.spellCastingPermissions).toMatchObject([{
      controllerSeatId: 1,
      scope: 'allNonlandSpells',
      duration: 'endOfCurrentTurn',
      grantedAtTurnNumber: 1,
    }])
  })

  it('deals Immersturm Skullcairn damage and lets the targeted player discard', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand(
      'Immersturm Skullcairn',
      'This land enters tapped.\n{T}: Add {B}.\n{1}{B}{R}{R}, {T}, Sacrifice this land: It deals 3 damage to target player. That player discards a card. Activate only as a sorcery.',
      ['B'],
    )
    const discarded = createCard('discarded', 'Discarded', 'Sorcery')
    seats[0].battlefieldCards.push(land)
    seats[0].manaCounters.colorless = 1
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.red = 2
    seats[1].handCards.push(discarded)

    expect(activate(seats, state, land, { targetSeatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(37)
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: 2,
      decision: { type: 'chooseOption' },
    })
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: discarded.id }).ok).toBe(true)
    expect(seats[1].graveyardCards).toContain(discarded)

    const emptyHandSeats = createSeats()
    const emptyHandState = createState()
    const emptyHandLand = createLand(
      'Immersturm Skullcairn',
      'This land enters tapped.\n{T}: Add {B}.\n{1}{B}{R}{R}, {T}, Sacrifice this land: It deals 3 damage to target player. That player discards a card. Activate only as a sorcery.',
      ['B'],
    )
    emptyHandSeats[0].battlefieldCards.push(emptyHandLand)
    emptyHandSeats[0].manaCounters.colorless = 1
    emptyHandSeats[0].manaCounters.black = 1
    emptyHandSeats[0].manaCounters.red = 2
    expect(activate(emptyHandSeats, emptyHandState, emptyHandLand, {
      targetSeatId: 2,
    }).ok).toBe(true)
    expect(resolveTopOfStack(emptyHandSeats, emptyHandState).ok).toBe(true)
    expect(emptyHandSeats[1].lifeTotal).toBe(37)
    expect(emptyHandState.pendingKeywordChoice).toBeNull()
  })

  it('uses Quicksand only on a nonflying attacking creature', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand(
      'Quicksand',
      '{T}: Add {C}.\n{T}, Sacrifice this land: Target attacking creature without flying gets -1/-2 until end of turn.',
    )
    const attacker = createCard('attacker', 'Attacker', 'Creature', '', {
      ownerSeatId: 2,
      power: '3',
      toughness: '3',
    })
    seats[0].battlefieldCards.push(land)
    seats[1].battlefieldCards.push(attacker)
    state.attackers = [{ cardId: attacker.id, defenderSeatId: 1 }]

    expect(activate(seats, state, land, { targetCardId: attacker.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(
      attacker,
      state.continuousEffects,
      seats,
      state,
    )
    expect(characteristics).toMatchObject({ power: 2, toughness: 1 })
  })

  it('makes the Throne of the High City activator monarch and draws for the monarch at end step', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand(
      'Throne of the High City',
      '{T}: Add {C}.\n{4}, {T}, Sacrifice this land: You become the monarch.',
    )
    const cardToDraw = createCard('monarch-draw', 'Drawn')
    seats[0].battlefieldCards.push(land)
    seats[0].manaCounters.colorless = 4

    expect(activate(seats, state, land).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.monarchSeatId).toBe(1)

    seats[0].mainDeck.push(cardToDraw)
    state.step = 'postcombatMain'
    const endStep = advanceCombatStep(seats, state)
    expect(endStep.ok).toBe(true)
    expect(endStep.turnState.step).toBe('endStep')
    expect(seats[0].handCards).toContainEqual(cardToDraw)
  })

  it('transfers the monarchy when a creature deals combat damage to the monarch', () => {
    const seats = createSeats()
    const state = createState()
    const attacker = createCard('attacker', 'Attacker', 'Creature', '', {
      ownerSeatId: 1,
      power: '2',
      toughness: '2',
    })
    seats[0].battlefieldCards.push(attacker)
    state.step = 'combatDamage'
    state.monarchSeatId = 2
    state.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]

    const result = resolveCombatDamage(seats, state)
    expect(result.ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(38)
    expect(state.monarchSeatId).toBe(1)
  })

  it('does not apply Quicksand if its attacker becomes illegal before resolution', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand(
      'Quicksand',
      '{T}: Add {C}.\n{T}, Sacrifice this land: Target attacking creature without flying gets -1/-2 until end of turn.',
    )
    const attacker = createCard('attacker', 'Attacker', 'Creature', '', {
      ownerSeatId: 2,
      power: '3',
      toughness: '3',
    })
    seats[0].battlefieldCards.push(land)
    seats[1].battlefieldCards.push(attacker)
    state.attackers = [{ cardId: attacker.id, defenderSeatId: 1 }]

    expect(activate(seats, state, land, { targetCardId: attacker.id }).ok).toBe(true)
    state.attackers = []
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(attacker, state.continuousEffects, seats, state))
      .toMatchObject({ power: 3, toughness: 3 })
  })

  it('taps two selected lands for Wintermoon Mesa and rejects duplicate targets', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand(
      'Wintermoon Mesa',
      'This land enters tapped.\n{T}: Add {C}.\n{2}, {T}, Sacrifice this land: Tap two target lands.',
    )
    const firstTarget = createCard('first-land', 'First land')
    const secondTarget = createCard('second-land', 'Second land', 'Land', '', {
      ownerSeatId: 2,
    })
    seats[0].battlefieldCards.push(land, firstTarget)
    seats[1].battlefieldCards.push(secondTarget)
    seats[0].manaCounters.colorless = 2

    expect(activate(seats, state, land, {
      targetCardId: firstTarget.id,
      secondTargetCardId: firstTarget.id,
    }).ok).toBe(false)
    expect(activate(seats, state, land, {
      targetCardId: firstTarget.id,
      secondTargetCardId: secondTarget.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(firstTarget.rotation).toBe(90)
    expect(secondTarget.rotation).toBe(90)
  })

  it('rejects invalid Ally, opponent, Quicksand, and sorcery-speed targets or timings', () => {
    const allySeats = createSeats()
    const allyState = createState()
    const allyLand = createLand(
      'Ally Encampment',
      '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast an Ally spell.\n{1}, {T}, Sacrifice this land: Return target Ally you control to its owner\'s hand.',
      ['B', 'C', 'G', 'R', 'U', 'W'],
    )
    const nonAlly = createCard('non-ally', 'Not an Ally', 'Creature — Human')
    allySeats[0].battlefieldCards.push(allyLand, nonAlly)
    allySeats[0].manaCounters.colorless = 1
    expect(activate(allySeats, allyState, allyLand, { targetCardId: nonAlly.id }).ok).toBe(false)

    const fenSeats = createSeats()
    const fenState = createState()
    const fen = createLand(
      'Blighted Fen',
      '{T}: Add {C}.\n{4}{B}, {T}, Sacrifice this land: Target opponent sacrifices a creature of their choice.',
    )
    fenSeats[0].battlefieldCards.push(fen)
    fenSeats[0].manaCounters.colorless = 4
    fenSeats[0].manaCounters.black = 1
    expect(activate(fenSeats, fenState, fen, { targetSeatId: 1 }).ok).toBe(false)

    const quicksandSeats = createSeats()
    const quicksandState = createState()
    const quicksand = createLand(
      'Quicksand',
      '{T}: Add {C}.\n{T}, Sacrifice this land: Target attacking creature without flying gets -1/-2 until end of turn.',
    )
    const flyer = createCard('flyer', 'Flying Attacker', 'Creature', '', {
      ownerSeatId: 2,
      keywords: ['Flying'],
    })
    quicksandSeats[0].battlefieldCards.push(quicksand)
    quicksandSeats[1].battlefieldCards.push(flyer)
    quicksandState.attackers = [{ cardId: flyer.id, defenderSeatId: 1 }]
    expect(activate(quicksandSeats, quicksandState, quicksand, {
      targetCardId: flyer.id,
    }).ok).toBe(false)
    const groundAttacker = createCard('ground-attacker', 'Ground Attacker', 'Creature', '', {
      ownerSeatId: 2,
    })
    const secondQuicksand = createLand(
      'Quicksand',
      '{T}: Add {C}.\n{T}, Sacrifice this land: Target attacking creature without flying gets -1/-2 until end of turn.',
    )
    quicksandSeats[0].battlefieldCards.push(secondQuicksand)
    quicksandSeats[1].battlefieldCards.push(groundAttacker)
    expect(activate(quicksandSeats, quicksandState, secondQuicksand, {
      targetCardId: groundAttacker.id,
    }).ok).toBe(false)

    const skullcairnSeats = createSeats()
    const skullcairnState = createState()
    const skullcairn = createLand(
      'Immersturm Skullcairn',
      'This land enters tapped.\n{T}: Add {B}.\n{1}{B}{R}{R}, {T}, Sacrifice this land: It deals 3 damage to target player. That player discards a card. Activate only as a sorcery.',
      ['B'],
    )
    skullcairnSeats[0].battlefieldCards.push(skullcairn)
    skullcairnSeats[0].manaCounters.colorless = 1
    skullcairnSeats[0].manaCounters.black = 1
    skullcairnSeats[0].manaCounters.red = 2
    skullcairnState.activeSeatId = 2
    expect(activate(skullcairnSeats, skullcairnState, skullcairn, {
      targetSeatId: 2,
    }).ok).toBe(false)
  })
})
