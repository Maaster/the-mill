import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { legacy, manaOf } from './support/compiled'
import {
  activateLandAbility,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { castSpell } from '../server/rules-casting.mjs'

const cohortNames = [
  'Hithlain Rope', 'The Mind Stone', 'The Soul Stone', 'Thought Vessel', 'Thran Dynamo',
  'Thran Turbine', 'Throne of Eldraine', 'Thunder Totem', 'Ticket Turbotubes',
  'Tigereye Cameo', 'Timeless Lotus', 'Tome of the Guildpact', 'Troll-Horn Cameo',
  "Ur-Golem's Eye", 'Veinfire Borderpost', 'Vessel of Endless Rest',
  'Victory Chimes', 'Visage of Bolas', 'Wand of the Worldsoul', 'Warden of the Wall',
  'Weatherseed Totem', 'White Auracite', 'Wildfield Borderpost', 'Worn Powerstone',
  'Zagoth Crystal',
]

const compiledManaNames = cohortNames.filter((name) =>
  !['Hithlain Rope', 'Thran Turbine', 'Throne of Eldraine', 'Victory Chimes'].includes(name))

function createSeat(id = 1): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    battlefieldCards: [] as Array<Record<string, any>>,
    graveyardCards: [] as Array<Record<string, any>>,
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  }
}

function createState(): any {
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

async function readProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const names = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, type_line, mana_cost, cmc, oracle_text, keywords, card_faces, legalities
    FROM cards WHERE name IN (${names})
  `)
  const profiles = new Map<string, any>()
  const legalOracleProfiles = new Map<string, Set<string>>()
  try {
    for (const row of result[0]?.values ?? []) {
      const [id, name, typeLine, manaCost, cmc, oracleText, keywords, cardFaces, legalities] = row
      if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
      const faces = JSON.parse(String(cardFaces || '[]'))
      const oracleProfile = String(oracleText || faces.map((face: { oracle_text?: string }) =>
        face.oracle_text ?? '').join(' // '))
      const cardName = String(name)
      legalOracleProfiles.set(cardName, legalOracleProfiles.get(cardName) ?? new Set())
      legalOracleProfiles.get(cardName)?.add(oracleProfile)
      profiles.set(cardName, profiles.get(cardName) ?? {
        id,
        name: cardName,
        type_line: typeLine,
        mana_cost: manaCost,
        cmc,
        oracle_text: oracleText || oracleProfile,
        keywords: JSON.parse(String(keywords || '[]')),
        card_faces: faces,
      })
    }
  } finally {
    database.close()
  }
  return { profiles, legalOracleProfiles }
}

function activate(seats: ReturnType<typeof createSeat>[], state: ReturnType<typeof createState>,
  card: Record<string, any>, abilityIndex = 0, chosenManaColor?: string) {
  return activateLandAbility(
    seats, state, seats[0].id, card.id, abilityIndex,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, chosenManaColor,
  )
}

describe('fixed and chosen artifact mana slice 14', () => {
  it('audits every Commander-legal local Oracle profile for all 24 requested cards', async () => {
    const { profiles, legalOracleProfiles } = await readProfiles()
    expect([...legalOracleProfiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(legalOracleProfiles.get(name), name).toHaveProperty('size', 1)
      expect(profiles.get(name), name).toBeDefined()
    }
  })

  it('resolves each supported fixed or chosen mana ability and rejects invalid color choices', async () => {
    const { profiles } = await readProfiles()
    for (const name of compiledManaNames) {
      const definition = getCardActivatedAbilityDefinition(profiles.get(name)!)
      const manaAbility = definition?.activatedAbilities?.find(
        (ability: Record<string, any>) => ability.manaAbility === true,
      )
      expect(manaAbility, name).toBeDefined()
      expect(manaAbility.instructions, name).toContainEqual(legacy({
        type: 'addMana',
      }))

      const seat = createSeat()
      const state = createState()
      const card = { ...profiles.get(name)!, ownerSeatId: seat.id, rotation: 0, ...definition }
      seat.battlefieldCards.push(card)
      const chosenColor = manaAbility.manaChoice === 'colors'
        ? manaAbility.manaChoiceColors[0]
        : manaAbility.manaChoice === 'color' ? 'blue' : undefined
      expect(activate([seat], state, card, definition.activatedAbilities.indexOf(manaAbility),
        'color').ok, `${name} rejects an invalid color`).toBe(false)
      expect(activate([seat], state, card, definition.activatedAbilities.indexOf(manaAbility),
        chosenColor).ok, name).toBe(true)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      const expectedOutput: Record<string, number> = {}
      if (manaAbility.manaChoice === 'colors' || manaAbility.manaChoice === 'color') {
        expectedOutput[chosenColor!] = manaAbility.instructions.map(manaOf)
          .reduce((total: number, instruction: Record<string, any>) =>
            total + (instruction.amount ?? 1), 0)
      } else {
        for (const instruction of manaAbility.instructions.map(manaOf)) {
          expectedOutput[instruction.color] = (expectedOutput[instruction.color] ?? 0)
            + (instruction.amount ?? 1)
        }
      }
      for (const [color, amount] of Object.entries(expectedOutput)) {
        expect(seat.manaCounters[color], `${name} produces ${color}`).toBe(amount)
      }
    }
  })

  it('gates The Soul Stone upkeep return behind its harness activation', async () => {
    const { profiles } = await readProfiles()
    const soulStone = profiles.get('The Soul Stone')!
    const spellDefinition = getCardSpellDefinition(soulStone)
    expect(spellDefinition?.permanentType).toBe('artifact')
    const activatedAbilities = getCardActivatedAbilityDefinition(soulStone)?.activatedAbilities ?? []
    const harnessAbilityIndex = activatedAbilities.findIndex(
      (ability: Record<string, any>) => ability.instructions?.some(
        // The harness program marks the Soul Stone harnessed.
        (instruction: Record<string, any>) => JSON.stringify(instruction).includes('"soulStoneHarnessed"'),
      ),
    )
    expect(harnessAbilityIndex).toBeGreaterThanOrEqual(0)
    expect(activatedAbilities[harnessAbilityIndex]).toMatchObject({
      manaCost: { generic: 6, black: 1 },
      additionalPermanentCost: { action: 'exile', filter: 'creature', count: 1 },
    })

    const seat = createSeat()
    const state = createState()
    const card = { ...soulStone, ownerSeatId: seat.id, rotation: 0 }
    const creature = {
      id: 'harness-cost-creature',
      name: 'Harness Cost',
      type_line: 'Creature — Human',
      ownerSeatId: seat.id,
      keywords: [],
    }
    const returnedCreature = {
      id: 'soul-stone-return',
      name: 'Returned Creature',
      type_line: 'Creature — Spirit',
      ownerSeatId: seat.id,
      keywords: [],
    }
    seat.battlefieldCards.push(card, creature)
    seat.graveyardCards.push(returnedCreature)
    seat.manaCounters.colorless = 6
    seat.manaCounters.black = 1

    const upkeepEvent = [{ type: 'upkeep-begins', seatId: seat.id }]
    expect(queueTriggeredAbilities(
      [seat], state, upkeepEvent, getBattlefieldTriggeredAbilities,
    )).toBe(0)
    expect(activateLandAbility(
      [seat], state, seat.id, card.id, harnessAbilityIndex,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [creature.id],
    ).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(card.soulStoneHarnessed).toBe(true)
    expect(seat.exileCards).toContainEqual(expect.objectContaining({ id: creature.id }))

    expect(queueTriggeredAbilities(
      [seat], state, upkeepEvent, getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'graveyardCreature',
      candidateCards: [expect.objectContaining({ id: returnedCreature.id })],
    })
    expect(resolvePendingKeywordChoice(
      [seat], state, seat.id, { value: returnedCreature.id },
    ).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.graveyardCards).toHaveLength(0)
    expect(seat.battlefieldCards).toContainEqual(expect.objectContaining({
      id: returnedCreature.id,
    }))
  })

  it.each(['library', 'graveyard'] as const)(
    'lets Visage of Bolas find Nicol Bolas, the Deceiver in the %s',
    async (zone) => {
      const { profiles } = await readProfiles()
      const visage = profiles.get('Visage of Bolas')!
      expect(getCardSpellDefinition(visage)?.permanentType).toBe('artifact')
      const seat = createSeat()
      const state = createState()
      const source = { ...visage, ownerSeatId: seat.id, rotation: 0 }
      const libraryCard = {
        id: 'bolas-library',
        name: 'Nicol Bolas, the Deceiver',
        type_line: 'Legendary Planeswalker — Bolas',
        ownerSeatId: seat.id,
      }
      const graveyardCard = {
        ...libraryCard,
        id: 'bolas-graveyard',
      }
      seat.battlefieldCards.push(source)
      seat.mainDeck.push(libraryCard)
      seat.graveyardCards.push(graveyardCard)
      seat.deckCount = seat.mainDeck.length
      seat.graveyardCount = seat.graveyardCards.length

      expect(queueTriggeredAbilities([seat], state, [{
        type: 'permanent-entered',
        cardId: source.id,
        seatId: seat.id,
        scryfallUri: source.scryfall_uri,
      }], getBattlefieldTriggeredAbilities)).toBe(1)
      expect(resolveTopOfStack([seat], state).ok).toBe(true)
      expect(state.pendingKeywordChoice).toMatchObject({
        kind: 'effect-decision',
        decision: { type: 'chooseOption', options: [
          expect.objectContaining({ value: libraryCard.id, label: expect.stringContaining('(library)') }),
          expect.objectContaining({ value: graveyardCard.id, label: expect.stringContaining('(graveyard)') }),
          { value: 'decline', label: 'Decline' },
        ] },
      })
      const selectedCard = zone === 'library' ? libraryCard : graveyardCard
      const choiceResult = resolvePendingKeywordChoice(
        [seat], state, seat.id, { value: selectedCard.id },
      )
      expect(choiceResult.ok).toBe(true)
      expect(state.stack).toHaveLength(0)
      expect(seat.handCards).toContainEqual(expect.objectContaining({ id: selectedCard.id }))
      expect(seat.handCount).toBe(seat.handCards.length)
      expect(seat.graveyardCount).toBe(seat.graveyardCards.length)
      expect(seat.deckCount).toBe(seat.mainDeck.length)
      expect(seat.mainDeck.some((card) => card.id === libraryCard.id)).toBe(zone !== 'library')
      expect(seat.graveyardCards.some((card) => card.id === graveyardCard.id))
        .toBe(zone !== 'graveyard')
    },
  )

  it('resolves Hithlain Rope control transfers to the player on the controller right', async () => {
    const { profiles } = await readProfiles()
    const rope = profiles.get('Hithlain Rope')!
    expect(getCardSpellDefinition(rope)?.permanentType).toBe('artifact')
    const seats = [createSeat(1), createSeat(2), createSeat(3)]
    const state = createState()
    const source = { ...rope, ownerSeatId: 1, rotation: 0 }
    const forest = {
      id: 'rope-forest',
      name: 'Forest',
      type_line: 'Basic Land — Forest',
      ownerSeatId: 1,
      cmc: 0,
    }
    seats[0].battlefieldCards.push(source)
    seats[0].mainDeck.push(forest)
    seats[0].manaCounters.colorless = 1
    seats[2].mainDeck.push({
      id: 'rope-drawn-card',
      name: 'Drawn Card',
      type_line: 'Sorcery',
    })

    expect(activateLandAbility(seats, state, 1, source.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toContain(forest.id)
    expect(resolveLandcycling(seats[0], forest.id, Math.random, false, state, seats).ok).toBe(true)
    const suspendedSearch = state.stack?.find((item) => item.pendingLibrarySearchSeatId === seats[0].id)
    if (suspendedSearch) delete suspendedSearch.pendingLibrarySearchSeatId
    if (state.stack?.length) expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[2].battlefieldCards).toContainEqual(expect.objectContaining({
      id: source.id,
      rotation: 90,
    }))
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: forest.id,
      rotation: 90,
    }))

    source.rotation = 0
    seats[2].manaCounters.colorless = 2
    state.prioritySeatId = 3
    expect(activateLandAbility(seats, state, 3, source.id, 1).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[2].handCards).toContainEqual(expect.objectContaining({ id: 'rope-drawn-card' }))
    expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({
      id: source.id,
      rotation: 90,
    }))
    expect(sacrificePermanentForRules(seats, state, source.id)).toBeNull()
    expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({ id: source.id }))
  })

  it('casts and enters the mana-only artifacts with their printed costs and tapped state', async () => {
    const { profiles } = await readProfiles()
    for (const [name, expectedCost, entersTapped] of [
      ['Thran Dynamo', { generic: 4 }, false],
      ['Tigereye Cameo', { generic: 3 }, false],
      ['Troll-Horn Cameo', { generic: 3 }, false],
      ["Ur-Golem's Eye", { generic: 4 }, false],
      ['Worn Powerstone', { generic: 3 }, true],
    ] as const) {
      const cardProfile = profiles.get(name)!
      const definition = getCardSpellDefinition(cardProfile)
      expect(definition?.manaCost, name).toEqual(expectedCost)
      expect(definition?.entersTapped === true, name).toBe(entersTapped)

      const seat = createSeat()
      const state = createState()
      seat.manaCounters.colorless = expectedCost.generic
      const card = { ...cardProfile, ownerSeatId: seat.id }
      seat.handCards.push(card)
      expect(castSpell([seat], state, seat.id, card.id, definition).ok, name).toBe(true)
      expect(resolveTopOfStack([seat], state).ok, name).toBe(true)
      expect(seat.battlefieldCards.find((permanent) => permanent.id === card.id)?.rotation,
        name).toBe(entersTapped ? 90 : 0)
    }
  })

  it('keeps unsupported trigger, entry-choice, and player-recipient mana patterns visible', async () => {
    const { profiles } = await readProfiles()
    for (const name of ['Thran Turbine', 'Throne of Eldraine']) {
      const abilities = getCardActivatedAbilityDefinition(profiles.get(name)!)
        ?.activatedAbilities ?? []
      expect(abilities.some((ability: Record<string, any>) =>
        ability.manaAbility === true), name).toBe(false)
    }
    const chimesProfile = profiles.get('Victory Chimes')!
    const chimesAbility = getCardActivatedAbilityDefinition(chimesProfile)
      ?.activatedAbilities?.find((ability: Record<string, any>) => ability.manaAbility === true)
    expect(chimesAbility?.targetKind).toBe('playerChoice')
    expect(chimesAbility?.instructions).toEqual([legacy({
      type: 'addMana',
      seatId: 'targetSeat',
      color: 'colorless',
      amount: 1,
    })])
    expect(getCardSpellDefinition(chimesProfile)).not.toBeNull()

    expect(getCardActivatedAbilityDefinition({
      id: 'mana-output-near-miss',
      name: 'Mana output near miss',
      type_line: 'Artifact',
      oracle_text: '{T}: Add one mana of any color, then draw a card.',
      keywords: [],
    })).toBeNull()
  })

  it("untaps Victory Chimes during each other player's untap step", async () => {
    const { profiles } = await readProfiles()
    const firstSeat = createSeat(1)
    const secondSeat = createSeat(2)
    const chimes = {
      ...profiles.get('Victory Chimes')!,
      ownerSeatId: firstSeat.id,
      rotation: 90,
    }
    firstSeat.battlefieldCards.push(chimes)
    const nextState = advanceTurnWithCombat([firstSeat, secondSeat], {
      ...createState(),
      activeSeatId: firstSeat.id,
    })

    expect(nextState.activeSeatId).toBe(secondSeat.id)
    expect(chimes.rotation).toBe(0)
  })

  it('lets Victory Chimes choose any active player to receive colorless mana', async () => {
    const { profiles } = await readProfiles()
    const firstSeat = createSeat(1)
    const secondSeat = createSeat(2)
    const chimes = {
      ...profiles.get('Victory Chimes')!,
      ownerSeatId: firstSeat.id,
      rotation: 0,
    }
    firstSeat.battlefieldCards.push(chimes)
    const state = createState()
    const activation = activateLandAbility(
      [firstSeat, secondSeat],
      state,
      firstSeat.id,
      chimes.id,
      0,
      undefined,
      undefined,
      secondSeat.id,
    )
    expect(activation.ok).toBe(true)
    expect(chimes.rotation).toBe(90)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(secondSeat.manaCounters.colorless).toBe(1)
  })
})
