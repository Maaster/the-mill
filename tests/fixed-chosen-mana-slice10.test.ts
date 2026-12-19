import { manaOf } from './support/compiled'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  castSpell,
  cycleCard,
  deriveCardCharacteristics,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardKeywordAbilityCount,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'

const cohortNames = [
  'Grim Monolith', 'Gruul Keyrune', 'Gruul Signet', 'Guardian Idol', 'Haunted Screen',
  'Heraldic Banner', 'Herd Heirloom', "Hierophant's Chalice", 'Honor-Worn Shaku',
  'Honored Heirloom', 'Ichor Elixir', 'Indatha Crystal', 'Inherited Envelope',
  'Interdimensional Web Watch', 'Izzet Keyrune', 'Izzet Signet', 'Jade Orb of Dragonkind',
  'Ketria Crystal', 'Khalni Gem', 'Kolaghan Monument', 'Lantern of Revealing',
  'Laser Screwdriver', 'Liquimetal Torque', "Loki's Scepter", "Machine God's Effigy",
  'Mana Cylix', 'Mana Geode', 'Mana Prism', 'Mana Vault', 'Manalith',
]

const fullySupportedNames = [
  'Gruul Signet', 'Izzet Signet', 'Indatha Crystal', 'Ketria Crystal',
  'Mana Cylix', 'Mana Prism', 'Manalith',
]

function createSeat(): any {
  return {
    id: 1,
    resumeToken: 'seat-one',
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    battlefieldCards: [] as Array<Record<string, any>>,
    graveyardCards: [] as Array<Record<string, any>>,
    exileCards: [] as Array<Record<string, any>>,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {} as Record<string, Record<string, number>>,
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
    stack: [] as Array<Record<string, any>>,
    continuousEffects: [],
    replacementEffects: [],
  }
}

async function readLegalProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, type_line, mana_cost, cmc, colors, keywords, keyword_values,
      keyword_costs, oracle_text, produced_mana, card_faces, legalities
    FROM cards WHERE name IN (${escapedNames})
  `)
  const profiles = new Map<string, any>()
  const oracleProfiles = new Map<string, Set<string>>()
  try {
    for (const row of result[0]?.values ?? []) {
      const [
        id, name, typeLine, manaCost, cmc, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, cardFaces, legalities,
      ] = row
      if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
      const faces = JSON.parse(String(cardFaces || '[]'))
      const profile = String(oracleText || faces.map((face: { oracle_text?: string }) =>
        face.oracle_text ?? '').join(' // '))
      oracleProfiles.set(String(name), oracleProfiles.get(String(name)) ?? new Set())
      oracleProfiles.get(String(name))?.add(profile)
      profiles.set(String(name), profiles.get(String(name)) ?? {
        id,
        name,
        type_line: typeLine,
        mana_cost: manaCost,
        cmc,
        colors: JSON.parse(String(colors || '[]')),
        keywords: JSON.parse(String(keywords || '[]')),
        keywordValues: JSON.parse(String(keywordValues || '{}')),
        keywordCosts: JSON.parse(String(keywordCosts || '{}')),
        oracle_text: oracleText,
        produced_mana: JSON.parse(String(producedMana || '[]')),
        card_faces: faces,
      })
    }
  } finally {
    database.close()
  }
  return { profiles, oracleProfiles }
}

function chooseManaOptions(ability: Record<string, any>): Record<string, any> {
  if (ability.manaChoice === 'manaBundle') {
    return { chosenManaColors: Array(ability.manaChoiceCount).fill('red') }
  }
  if (ability.manaChoice === 'color' || ability.manaChoice === 'commanderColor'
    || ability.manaChoice === 'graveyardColor' || ability.manaChoice === 'opponentLandColor') {
    return { chosenManaColor: ability.manaChoiceColors?.[0] ?? 'green' }
  }
  if (ability.manaChoice === 'colors') {
    return { chosenManaColor: ability.manaChoiceColors?.[0] ?? 'red' }
  }
  return {}
}

function manaTotal(seat: ReturnType<typeof createSeat>) {
  const unrestricted = Object.values(seat.manaCounters).reduce((total: number, count: any) => total + Number(count), 0)
  const restricted = Object.values(seat.restrictedManaCounters)
    .flatMap((mana: any) => Object.values(mana))
    .reduce((total: number, count: any) => total + Number(count), 0)
  return unrestricted + restricted
}

function fixedManaCostTotal(ability: Record<string, any>) {
  return Object.values(ability.manaCost ?? {}).reduce<number>(
    (total, amount) => total + (typeof amount === 'number' ? amount : 0),
    0,
  )
}

function fixedManaOutputTotal(ability: Record<string, any>) {
  if (ability.manaChoice === 'manaBundle') return ability.manaChoiceCount
  return ability.instructions
    .map(manaOf).filter(Boolean)
    .reduce((total: number, instruction: Record<string, any>) =>
      total + (typeof instruction.amount === 'number' ? instruction.amount : 0), 0)
}

function expectedManaOutput(ability: Record<string, any>, choice: Record<string, any>) {
  const instructions = ability.instructions
    .map(manaOf).filter(Boolean)
  if (ability.manaChoice === 'sourceChosenColor') {
    return {
      [choice.expectedManaColor]: instructions.reduce((total: number, instruction: Record<string, any>) =>
        total + (typeof instruction.amount === 'number' ? instruction.amount : 0), 0),
    }
  }
  if (ability.manaChoice === 'manaBundle' || ability.manaChoice === 'colorBundle') {
    return choice.chosenManaColors.reduce((output: Record<string, number>, color: string) => {
      output[color] = (output[color] ?? 0) + 1
      return output
    }, {})
  }
  if (['color', 'colors', 'commanderColor', 'graveyardColor', 'opponentLandColor']
    .includes(ability.manaChoice)) {
    return {
      [choice.chosenManaColor]: instructions.reduce((total: number, instruction: Record<string, any>) =>
        total + (typeof instruction.amount === 'number' ? instruction.amount : 0), 0),
    }
  }
  return instructions.reduce((output: Record<string, number>, instruction: Record<string, any>) => {
    output[instruction.color] = (output[instruction.color] ?? 0) + instruction.amount
    return output
  }, {})
}

describe('fixed and chosen artifact mana slice 10', () => {
  it('audits the 30 local Commander-legal Oracle profiles and their mana abilities', async () => {
    const { profiles, oracleProfiles } = await readLegalProfiles()
    expect([...oracleProfiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(oracleProfiles.get(name), name).toHaveProperty('size', 1)
      const card = profiles.get(name)
      const abilities = getCardActivatedAbilityDefinition(card)?.activatedAbilities ?? []
      expect(abilities.some((ability: Record<string, any>) => ability.manaAbility === true), name)
        .toBe(true)
    }
  })

  it('fully compiles the simple artifacts and both cycling crystals', async () => {
    const { profiles } = await readLegalProfiles()
    for (const name of fullySupportedNames) {
      expect(getCardSpellDefinition(profiles.get(name)), name).not.toBeNull()
    }
    for (const name of ['Indatha Crystal', 'Ketria Crystal']) {
      expect(getCardKeywordAbilityCount(profiles.get(name), 'Cycling'), name).toBe(1)
    }
  })

  it('casts every full-cohort artifact using its local spell definition', async () => {
    const { profiles } = await readLegalProfiles()
    for (const name of fullySupportedNames) {
      const seat = createSeat()
      const state = createTurnState()
      const card = profiles.get(name)
      seat.handCards.push(card)
      seat.manaCounters.colorless = 20

      expect(castSpell(
        [seat], state, seat.id, card.id, getCardSpellDefinition(card)!,
      ).ok, name).toBe(true)
      expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok, name).toBe(true)
      expect(seat.battlefieldCards.some((permanent) => permanent.id === card.id), name).toBe(true)
    }
  })

  it('resolves Inherited Envelope by tempting the Ring and selecting a creature bearer', async () => {
    const { profiles } = await readLegalProfiles()
    const seat = createSeat()
    const state = createTurnState()
    const envelope = {
      ...profiles.get('Inherited Envelope'),
      ownerSeatId: seat.id,
      rotation: 0,
    }
    const creature = {
      id: 'ring-bearer',
      name: 'Bearer',
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
      keywords: [],
      rotation: 0,
    }
    seat.handCards.push(envelope)
    seat.battlefieldCards.push(creature)
    seat.manaCounters.colorless = 3

    expect(getCardSpellDefinition(envelope)).not.toBeNull()
    expect(castSpell(
      [seat], state, seat.id, envelope.id, getCardSpellDefinition(envelope)!,
    ).ok).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    // The only creature becomes the Ring-bearer without a prompt.
    expect(state.pendingKeywordChoice ?? null).toBeNull()
    expect(state.ringLevelsBySeatId[seat.id]).toBe(1)
    expect(state.ringBearerCardIdsBySeatId[seat.id]).toBe(creature.id)
    expect(deriveCardCharacteristics(creature, [], [seat], state)).toMatchObject({
      typeLine: 'Legendary Creature — Human',
      keywords: ['Ring-bearer'],
    })
  })

  it('cycles each crystal by paying {2}, discarding it as a cost, and drawing on resolution', async () => {
    const { profiles } = await readLegalProfiles()
    for (const name of ['Indatha Crystal', 'Ketria Crystal']) {
      const seat = createSeat()
      const state = createTurnState()
      const crystal = profiles.get(name)
      seat.handCards.push(crystal)
      seat.mainDeck = [{ id: `${crystal.id}-draw`, name: 'Drawn card', type_line: 'Sorcery' }]
      seat.manaCounters.colorless = 2

      expect(cycleCard([seat], state, seat.id, crystal.id, getBattlefieldTriggeredAbilities).ok)
        .toBe(true)
      expect(seat.handCards).toHaveLength(0)
      expect(seat.graveyardCards).toEqual([crystal])
      expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seat.handCards.map((card) => card.id)).toEqual([`${crystal.id}-draw`])
    }
  })

  it('activates every cohort mana ability with its printed color choice, cost, and output', async () => {
    const { profiles } = await readLegalProfiles()
    for (const name of cohortNames) {
      const profile = profiles.get(name)
      const abilities = getCardActivatedAbilityDefinition(profile)?.activatedAbilities ?? []
      const abilityIndex = abilities.findIndex((ability: Record<string, any>) =>
        ability.manaAbility === true)
      const ability = abilities[abilityIndex]
      const seat = createSeat()
      const state = createTurnState()
      const card = {
        ...profile,
        ownerSeatId: seat.id,
        rotation: 0,
        ...getCardActivatedAbilityDefinition(profile),
      }
      if (ability.manaChoice === 'sourceChosenColor') card.chosenManaColor = 'green'
      seat.battlefieldCards.push(card)
      seat.manaCounters.colorless = 10
      const expectedMana = 10 - fixedManaCostTotal(ability) + fixedManaOutputTotal(ability)
      const choice = chooseManaOptions(ability)
      if (ability.manaChoice === 'sourceChosenColor') {
        choice.expectedManaColor = card.chosenManaColor
      }
      const result = activateLandAbility(
        [seat], state, seat.id, card.id, abilityIndex,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined,
        choice.chosenManaColor, choice.chosenManaColors,
      )
      expect(result.ok, name).toBe(true)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(manaTotal(seat), name).toBe(expectedMana)
      const output = ability.spellRestriction
        ? seat.restrictedManaCounters[ability.spellRestriction]
        : seat.manaCounters
      for (const [color, amount] of Object.entries(expectedManaOutput(ability, choice))) {
        const startingPool = ability.spellRestriction
          ? 0
          : color === 'colorless' ? 10 - fixedManaCostTotal(ability) : 0
        expect(output[color], `${name} produces ${color}`).toBe(startingPool + Number(amount))
      }
      if (ability.lifeCost) expect(seat.lifeTotal, name).toBe(40 - ability.lifeCost)
      if (ability.spellRestriction) {
        expect(seat.restrictedManaCounters?.[ability.spellRestriction], name).toBeDefined()
      }
    }
  })

  it('enforces the chosen color, bundle size, life payment, and mana-spend restrictions', async () => {
    const { profiles } = await readLegalProfiles()
    const createManaSource = (name: string) => {
      const card = {
        ...profiles.get(name),
        ownerSeatId: 1,
        rotation: 0,
        ...getCardActivatedAbilityDefinition(profiles.get(name)),
      }
      const seat = createSeat()
      const state = createTurnState()
      seat.battlefieldCards.push(card)
      seat.manaCounters.colorless = 10
      return { card, seat, state }
    }

    const { card: keyrune, seat: keyruneSeat, state: keyruneState } =
      createManaSource('Gruul Keyrune')
    expect(activateLandAbility(
      [keyruneSeat], keyruneState, 1, keyrune.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, 'black',
    ).ok).toBe(false)

    const { card: banner, seat: bannerSeat, state: bannerState } =
      createManaSource('Heraldic Banner')
    expect(activateLandAbility(
      [bannerSeat], bannerState, 1, banner.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined,
    ).ok).toBe(false)
    banner.chosenManaColor = 'red'
    expect(activateLandAbility(
      [bannerSeat], bannerState, 1, banner.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined,
    ).ok).toBe(true)
    expect(bannerState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(bannerSeat.manaCounters.red).toBe(1)

    const { card: webWatch, seat: webSeat, state: webState } =
      createManaSource('Interdimensional Web Watch')
    expect(activateLandAbility(
      [webSeat], webState, 1, webWatch.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, ['red'],
    ).ok).toBe(false)
    expect(activateLandAbility(
      [webSeat], webState, 1, webWatch.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, ['red', 'red'],
    ).ok).toBe(true)
    expect(webState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(webSeat.restrictedManaCounters?.exile?.red).toBe(2)
    webSeat.manaCounters.colorless = 0
    const exileOnlySpell = {
      id: 'exile-only-spell',
      name: 'Exile-only spell',
      type_line: 'Sorcery',
      mana_cost: '{1}',
      cmc: 1,
      colors: [],
      keywords: [],
      oracle_text: '',
    }
    const spellDefinition = { speed: 'sorcery', manaCost: { generic: 1 }, instructions: [] }
    webSeat.handCards.push(exileOnlySpell)
    expect(castSpell([webSeat], webState, 1, exileOnlySpell.id, spellDefinition).ok).toBe(false)
    webSeat.handCards.pop()
    webSeat.exileCards.push({
      ...exileOnlySpell,
      landImpulsePermission: {
        controllerSeatId: 1,
        kind: 'play',
        duration: 'endOfCurrentTurn',
        grantedAtTurnNumber: 1,
      },
    })
    expect(castSpell(
      [webSeat], webState, 1, exileOnlySpell.id, spellDefinition, [], [],
      { sourceZone: 'landImpulse' },
    ).ok).toBe(true)

    const { card: screen, seat: screenSeat, state: screenState } =
      createManaSource('Haunted Screen')
    screenSeat.lifeTotal = 1
    expect(activateLandAbility(
      [screenSeat], screenState, 1, screen.id, 1,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, 'green',
    ).ok).toBe(true)
    expect(screenSeat.lifeTotal).toBe(0)

    const failedLifePayment = createManaSource('Haunted Screen')
    failedLifePayment.seat.lifeTotal = 0
    expect(activateLandAbility(
      [failedLifePayment.seat], failedLifePayment.state, 1, failedLifePayment.card.id, 1,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, 'green',
    ).ok).toBe(false)

    const noncreature = { id: 'not-a-creature', name: 'Test instant', type_line: 'Instant' }
    const { card: heirloom, seat: heirloomSeat, state: heirloomState } =
      createManaSource('Herd Heirloom')
    expect(manaOf(heirloom.activatedAbilities[0].instructions[0]).spellRestriction).toBe('creature')
    expect(activateLandAbility(
      [heirloomSeat], heirloomState, 1, heirloom.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, 'green',
    ).ok).toBe(true)
    expect(heirloomState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    heirloomSeat.manaCounters.colorless = 0
    heirloomSeat.handCards.push(noncreature)
    expect(castSpell(
      [heirloomSeat], heirloomState, 1, noncreature.id,
      { speed: 'instant', manaCost: { generic: 1 }, instructions: [] },
    ).ok).toBe(false)
  })
})
