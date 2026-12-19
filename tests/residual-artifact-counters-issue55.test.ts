// @vitest-environment jsdom

import { manaOf } from './support/compiled'
import { readFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'

const cohortNames = [
  'Jeweled Amulet', 'Kyren Toy', 'Lavabrink Floodgates', 'Lotus Blossom',
  'Luck Bobblehead', 'Midnight Clock', 'Necklace of Girion', 'Nyx Lotus',
  'Perception Bobblehead', 'Prismatic Geoscope', 'Pyramid of the Pantheon',
  'Red Mana Battery', 'Replicating Ring', 'Rotating Fireplace',
  'Shrine of Boundless Growth', "Shuri's Fabricator", 'Solar Transformer',
  'Spell Satchel', 'Strixhaven Stadium', 'Séance Board', 'Tablet of Compleation',
  'The Eternity Elevator', 'The Great Henge', 'Ticket Turbotubes',
  'Ventifact Bottle', 'Vexing Puzzlebox', 'Vulshok Factory', 'White Mana Battery',
  "Wickersmith's Tools",
]

type RulesCard = Record<string, any>

function createSeat(id = 1): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [] as RulesCard[],
    handCards: [] as RulesCard[],
    battlefieldCards: [] as RulesCard[],
    graveyardCards: [] as RulesCard[],
    exileCards: [] as RulesCard[],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    energyCounters: 0,
    ticketCounters: 0,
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
    stack: [] as RulesCard[],
    continuousEffects: [] as RulesCard[],
    replacementEffects: [] as RulesCard[],
  }
}

function addRules(card: RulesCard): RulesCard {
  return {
    ...card,
    ...getCardActivatedAbilityDefinition(card),
    rotation: card.rotation ?? 0,
  }
}

function activate(
  seats: RulesCard[],
  state: RulesCard,
  source: RulesCard,
  abilityIndex: number,
  options: RulesCard = {},
) {
  return activateLandAbility(
    seats,
    state,
    1,
    source.id,
    abilityIndex,
    options.targetCardId,
    options.xValue,
    options.targetSeatId,
    undefined,
    options.graveyardCardId,
    undefined,
    undefined,
    undefined,
    undefined,
    options.secondTargetCardId,
    options.targetStackObjectId,
    options.chosenManaColor,
    options.chosenManaColors,
    options.hybridManaPayments,
    options.targetCardIds,
  )
}

function queueEvents(seats: RulesCard[], state: RulesCard, events: RulesCard[]) {
  return queueTriggeredAbilities(
    seats,
    state,
    events,
    getBattlefieldTriggeredAbilities,
  )
}

function resolve(seats: RulesCard[], state: RulesCard) {
  return resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
}

async function readProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, scryfall_uri, type_line, mana_cost, cmc, oracle_text, colors, keywords,
      keyword_values, keyword_costs, produced_mana, card_faces, legalities
    FROM cards WHERE name IN (${escapedNames})
  `)
  const profiles = new Map<string, RulesCard>()
  const oracleProfiles = new Map<string, Set<string>>()
  try {
    for (const row of result[0]?.values ?? []) {
      const [id, name, scryfallUri, typeLine, manaCost, cmc, oracleText, colors, keywords,
        keywordValues, keywordCosts, producedMana, cardFaces, legalities] = row
      if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
      const faces = JSON.parse(String(cardFaces || '[]'))
      const profile = String(oracleText || faces.map((face: RulesCard) =>
        face.oracle_text ?? '').join(' // '))
      const cardName = String(name)
      oracleProfiles.set(cardName, oracleProfiles.get(cardName) ?? new Set())
      oracleProfiles.get(cardName)?.add(profile)
      if (!profiles.has(cardName)) {
        profiles.set(cardName, {
          id,
          name: cardName,
          scryfall_uri: scryfallUri,
          type_line: typeLine,
          mana_cost: manaCost,
          cmc,
          oracle_text: oracleText || profile,
          colors: JSON.parse(String(colors || '[]')),
          keywords: JSON.parse(String(keywords || '[]')),
          keywordValues: JSON.parse(String(keywordValues || '{}')),
          keywordCosts: JSON.parse(String(keywordCosts || '{}')),
          produced_mana: JSON.parse(String(producedMana || '[]')),
          card_faces: faces,
        })
      }
    }
  } finally {
    database.close()
  }
  return { profiles, oracleProfiles }
}

describe('residual artifact counters and scaling issue 55', () => {
  it('audits all 29 Commander-legal Oracle profiles and compiles their abilities', async () => {
    const { profiles, oracleProfiles } = await readProfiles()
    expect([...oracleProfiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(oracleProfiles.get(name)).toHaveProperty('size', 1)
      const card = profiles.get(name)!
      expect(getCardActivatedAbilityDefinition(card)?.activatedAbilities?.length)
        .toBeGreaterThan(0)
      expect(getCardSpellDefinition(card)).not.toBeNull()
    }
  })

  it('records Jeweled Amulet mana and resolves charge placement and counter-scaled outputs', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const amulet = addRules(profiles.get('Jeweled Amulet')!)
    seat.battlefieldCards.push(amulet)
    seat.manaCounters.red = 1

    expect(activate([seat], state, amulet, 0).ok).toBe(true)
    expect(amulet.lastNotedManaType).toBe('red')
    expect(resolve([seat], state).ok).toBe(true)
    expect(amulet.chargeCounters).toBe(1)
    amulet.rotation = 0
    expect(activate([seat], state, amulet, 1).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.red).toBe(1)
    expect(amulet.chargeCounters ?? 0).toBe(0)

    const toy = addRules(profiles.get('Kyren Toy')!)
    seat.battlefieldCards.push(toy)
    seat.manaCounters.colorless = 1
    expect(activate([seat], state, toy, 1).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    expect(toy.chargeCounters).toBe(1)
    toy.chargeCounters = 3
    toy.rotation = 0
    expect(activate([seat], state, toy, 0, { xValue: 2 }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(toy.chargeCounters).toBe(1)
    expect(seat.manaCounters.colorless).toBe(3)
  })

  it('resolves Lotus Blossom and Lavabrink Floodgates upkeep choices', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const blossom = addRules(profiles.get('Lotus Blossom')!)
    seat.battlefieldCards.push(blossom)
    expect(queueEvents([seat], state, [{ type: 'upkeep-begins', seatId: seat.id }])).toBe(1)
    expect(resolve([seat], state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(
      [seat],
      state,
      seat.id,
      { value: 'yes' },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(blossom.petalCounters).toBe(1)
    expect(activate([seat], state, blossom, 0, { chosenManaColor: 'blue' }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.blue).toBe(1)
    expect(seat.battlefieldCards).not.toContain(blossom)

    const floodgates = addRules({
      ...profiles.get('Lavabrink Floodgates')!,
      doomCounters: 2,
    })
    const firstCreature: any = { id: 'floodgates-first', name: 'First', type_line: 'Creature — Giant', toughness: '8' }
    const secondCreature: any = { id: 'floodgates-second', name: 'Second', type_line: 'Creature — Giant', toughness: '8' }
    seat.battlefieldCards.push(floodgates, firstCreature, secondCreature)
    expect(queueEvents([seat], state, [{ type: 'upkeep-begins', seatId: seat.id }])).toBe(1)
    expect(resolve([seat], state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(
      [seat],
      state,
      seat.id,
      { value: 'add' },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seat.battlefieldCards).not.toContain(floodgates)
    expect(firstCreature.damageMarked).toBe(6)
    expect(secondCreature.damageMarked).toBe(6)

    const removeSeat = createSeat()
    const removeState = createState()
    const removeFloodgates = addRules({
      ...profiles.get('Lavabrink Floodgates')!,
      doomCounters: 1,
    })
    removeSeat.battlefieldCards.push(removeFloodgates)
    expect(queueEvents([removeSeat], removeState, [{
      type: 'upkeep-begins',
      seatId: removeSeat.id,
    }])).toBe(1)
    expect(resolve([removeSeat], removeState).ok).toBe(true)
    expect(resolvePendingKeywordChoice(
      [removeSeat],
      removeState,
      removeSeat.id,
      { value: 'remove' },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(removeState.stack).toHaveLength(0)
    expect(removeFloodgates.doomCounters ?? 0).toBe(0)
    expect(removeSeat.battlefieldCards).toContain(removeFloodgates)
  })

  it('resolves Midnight Clock, Replicating Ring, Séance Board, and Ventifact Bottle triggers', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const clock = addRules({
      ...profiles.get('Midnight Clock')!,
      hourCounters: 12,
    })
    seat.battlefieldCards.push(clock)
    seat.handCards.push({ id: 'clock-hand', name: 'Hand card', type_line: 'Sorcery' })
    seat.graveyardCards.push({ id: 'clock-graveyard', name: 'Graveyard card', type_line: 'Sorcery' })
    seat.mainDeck.push(...Array.from({ length: 7 }, (_, index) => ({
      id: `clock-library-${index}`,
      name: `Library ${index}`,
      type_line: 'Sorcery',
    })))
    expect(queueEvents([seat], state, [{
      type: 'counter-added',
      cardId: clock.id,
      seatId: seat.id,
      counterType: 'hour',
      amount: 1,
      remaining: 12,
    }])).toBe(1)
    expect(resolve([seat], state).ok).toBe(true)
    expect(seat.exileCards).toContainEqual(expect.objectContaining({ id: clock.id }))
    expect(seat.graveyardCards).toHaveLength(0)
    expect(seat.handCards).toHaveLength(7)

    const upkeepClock = addRules({
      ...profiles.get('Midnight Clock')!,
      id: 'upkeep-clock',
      hourCounters: 0,
    })
    seat.battlefieldCards.push(upkeepClock)
    seat.manaCounters.blue = 1
    seat.manaCounters.colorless = 2
    expect(activate([seat], state, upkeepClock, 1).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    expect(upkeepClock.hourCounters).toBe(1)
    expect(queueEvents([seat], state, [{
      type: 'upkeep-begins',
      seatId: seat.id,
    }])).toBe(1)
    expect(resolve([seat], state).ok).toBe(true)
    expect(upkeepClock.hourCounters).toBe(2)

    const ring = addRules({
      ...profiles.get('Replicating Ring')!,
      nightCounters: 7,
    })
    seat.battlefieldCards.push(ring)
    expect(queueEvents([seat], state, [{ type: 'upkeep-begins', seatId: seat.id }])).toBe(2)
    expect(resolve([seat], state).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards.filter((card) => card.name === 'Replicated Ring'))
      .toHaveLength(8)
    expect(ring.nightCounters ?? 0).toBe(0)

    const board = addRules(profiles.get('Séance Board')!)
    seat.battlefieldCards.push(board)
    state.creaturesDiedThisTurn = 1
    expect(queueEvents([seat], state, [{ type: 'end-step-begins', seatId: seat.id }])).toBe(1)
    const resolution = resolve([seat], state)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(board.soulCounters).toBe(1)

    const bottle = addRules({
      ...profiles.get('Ventifact Bottle')!,
      chargeCounters: 3,
    })
    bottle.rotation = 0
    seat.battlefieldCards.push(bottle)
    expect(queueEvents([seat], state, [{
      type: 'first-main-phase-begins',
      seatId: seat.id,
    }])).toBe(1)
    expect(resolve([seat], state).ok).toBe(true)
    expect(bottle.chargeCounters ?? 0).toBe(0)
    expect(bottle.rotation).toBe(90)
    expect(seat.manaCounters.colorless).toBe(3)
  })

  it('resolves Shuri and Solar Transformer entry triggers and the tapped-entry profiles', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const fabricator = addRules(profiles.get("Shuri's Fabricator")!)
    const transformer = addRules(profiles.get('Solar Transformer')!)
    seat.battlefieldCards.push(fabricator, transformer)

    expect(queueEvents([seat], state, [{
      type: 'permanent-entered',
      cardId: fabricator.id,
      seatId: seat.id,
      scryfallUri: fabricator.scryfall_uri,
    }])).toBe(1)
    expect(resolve([seat], state).ok).toBe(true)
    const vibranium = seat.battlefieldCards.filter((card) => card.name === 'Vibranium')
    expect(vibranium).toHaveLength(2)
    expect(vibranium.every((card) => card.rotation === 90)).toBe(true)
    expect(getCardActivatedAbilityDefinition(vibranium[0])?.activatedAbilities?.[0]
      ?.instructions?.map(manaOf)?.[0]?.spellRestriction).toBe('artifact-spell')
    vibranium[0].rotation = 0
    expect(activate([seat], state, vibranium[0], 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    const restrictedArtifact = {
      id: 'vibranium-allowed-artifact',
      name: 'Allowed Artifact',
      type_line: 'Artifact',
      mana_cost: '{1}',
      cmc: 1,
      oracle_text: '',
      colors: [],
      keywords: [],
      card_faces: [],
    }
    const restrictedInstant = {
      ...restrictedArtifact,
      id: 'vibranium-blocked-instant',
      name: 'Blocked Instant',
      type_line: 'Instant',
      oracle_text: 'Draw a card.',
    }
    seat.handCards.push(restrictedInstant, restrictedArtifact)
    expect(castSpell(
      [seat],
      state,
      seat.id,
      restrictedInstant.id,
      getCardSpellDefinition(restrictedInstant)!,
      {},
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(false)
    expect(seat.restrictedManaCounters['artifact-spell'].colorless).toBe(1)
    expect(castSpell(
      [seat],
      state,
      seat.id,
      restrictedArtifact.id,
      getCardSpellDefinition(restrictedArtifact)!,
      {},
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(seat.restrictedManaCounters['artifact-spell'].colorless).toBe(0)

    expect(queueEvents([seat], state, [{
      type: 'permanent-entered',
      cardId: transformer.id,
      seatId: seat.id,
      scryfallUri: transformer.scryfall_uri,
    }])).toBe(1)
    expect(resolve([seat], state).ok).toBe(true)
    expect(seat.energyCounters).toBe(3)
    transformer.rotation = 0
    expect(activate([seat], state, transformer, 1, {
      chosenManaColor: 'red',
    }).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    expect(seat.energyCounters).toBe(2)
    expect(seat.manaCounters.red).toBe(1)

    for (const name of ['Nyx Lotus', 'Prismatic Geoscope', 'Solar Transformer']) {
      expect(getCardSpellDefinition(profiles.get(name)!)).toMatchObject({ entersTapped: true })
    }
  })

  it('applies the Great Henge, Spell Satchel, Vexing Puzzlebox, and Wickersmith triggers', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const henge = addRules(profiles.get('The Great Henge')!)
    const satchel = addRules(profiles.get('Spell Satchel')!)
    const puzzlebox = addRules(profiles.get('Vexing Puzzlebox')!)
    const tools = addRules(profiles.get("Wickersmith's Tools")!)
    const creature: any = {
      id: 'henge-creature',
      name: 'Nontoken Creature',
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
      rotation: 0,
    }
    seat.battlefieldCards.push(henge, satchel, puzzlebox, tools, creature)
    seat.mainDeck.push({ id: 'henge-draw', name: 'Draw', type_line: 'Sorcery' })

    expect(queueEvents([seat], state, [{
      type: 'permanent-entered',
      cardId: creature.id,
      seatId: seat.id,
      scryfallUri: 'manual:henge-creature',
      typeLine: creature.type_line,
      isToken: false,
    }])).toBe(1)
    expect(resolve([seat], state).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(1)
    expect(seat.handCards).toContainEqual(expect.objectContaining({ id: 'henge-draw' }))

    expect(queueEvents([seat], state, [{
      type: 'spell-copied',
      seatId: seat.id,
      spellType: 'Instant',
      sourceCardId: 'copied-instant',
    }])).toBe(1)
    expect(resolve([seat], state).ok).toBe(true)
    expect(satchel.bookCounters).toBe(1)
    expect(activate([seat], state, satchel, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(satchel.bookCounters ?? 0).toBe(0)
    expect(seat.manaCounters.colorless).toBe(1)
    satchel.bookCounters = 3
    satchel.rotation = 0
    seat.manaCounters.colorless = 3
    seat.mainDeck.push({ id: 'satchel-draw', name: 'Satchel Draw', type_line: 'Sorcery' })
    expect(activate([seat], state, satchel, 1).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    expect(satchel.bookCounters ?? 0).toBe(0)
    expect(seat.handCards).toContainEqual(expect.objectContaining({ id: 'satchel-draw' }))

    expect(queueEvents([seat], state, [{
      type: 'dice-rolled',
      seatId: seat.id,
      sourceCardId: 'other-die',
      dieSides: 20,
      results: [5],
      result: 5,
    }])).toBe(1)
    expect(resolve([seat], state).ok).toBe(true)
    expect(puzzlebox.chargeCounters).toBe(5)

    expect(queueEvents([seat], state, [{
      type: 'counter-added',
      cardId: creature.id,
      seatId: seat.id,
      counterType: '-1/-1',
      amount: 1,
      remaining: 1,
    }])).toBe(1)
    expect(resolve([seat], state).ok).toBe(true)
    expect(tools.chargeCounters).toBe(1)
  })

  it('resolves Ticket Turbotubes tickets, Station, and Vulshok Factory scaled tokens', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const tubes = addRules(profiles.get('Ticket Turbotubes')!)
    seat.battlefieldCards.push(tubes)
    seat.manaCounters.colorless = 3
    expect(activate([seat], state, tubes, 1).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    expect(seat.ticketCounters).toBe(1)

    const elevator = addRules(profiles.get('The Eternity Elevator')!)
    const crew = {
      id: 'elevator-stationer',
      name: 'Stationer',
      type_line: 'Creature — Human',
      power: '4',
      toughness: '4',
      rotation: 0,
    }
    seat.battlefieldCards.push(elevator, crew)
    state.step = 'precombatMain'
    expect(activateKeywordAbility(
      [seat],
      state,
      seat.id,
      elevator.id,
      'station',
      crew.id,
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    expect(elevator.chargeCounters).toBe(4)
    expect(crew.rotation).toBe(90)

    const factory = addRules(profiles.get('Vulshok Factory')!)
    seat.battlefieldCards.push(factory)
    seat.manaCounters.colorless = 2
    seat.manaCounters.red = 1
    expect(activate([seat], state, factory, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(factory.chargeCounters).toBe(1)
    expect(seat.manaCounters.red).toBe(2)
    factory.chargeCounters = 3
    factory.rotation = 0
    expect(activate([seat], state, factory, 1).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    const golem = seat.battlefieldCards.find((card) => card.name === 'Golem')
    expect(golem).toMatchObject({ power: 3, toughness: 3, rotation: 0 })
  })

  it('rolls Luck Bobblehead dice and applies the exact seven-sixes win condition', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const luck = addRules(profiles.get('Luck Bobblehead')!)
    seat.battlefieldCards.push(
      luck,
      ...Array.from({ length: 6 }, (_, index) => ({
        id: `bobblehead-${index}`,
        name: `Bobblehead ${index}`,
        type_line: 'Artifact — Bobblehead',
      })),
    )
    seat.manaCounters.colorless = 1

    expect(activate([seat], state, luck, 1).ok).toBe(true)
    const result = resolve([seat], state)
    expect(result.ok).toBe(true)
    const roll = result.events?.find((event) => event.type === 'dice-rolled')
    expect(roll?.results).toHaveLength(7)
    expect(roll?.results.every((value) => value >= 1 && value <= 6)).toBe(true)
    expect(seat.battlefieldCards.filter((card) => card.name === 'Treasure')).toHaveLength(
      roll?.results.filter((value) => value % 2 === 0).length,
    )
    const allSevenSixes = Array.isArray(roll?.results)
      && roll.results.length === 7
      && roll.results.every((result) => result === 6)
    expect(Boolean(state.gameOver)).toBe(allSevenSixes)
    if (state.gameOver) expect(state.winnerSeatId).toBe(seat.id)
  })

  it('targets Necklace of Girion counters and honors Tablet of Compleation thresholds', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const necklace = addRules(profiles.get('Necklace of Girion')!)
    const creature: any = {
      id: 'necklace-target',
      name: 'Target Creature',
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
      rotation: 0,
    }
    seat.battlefieldCards.push(necklace, creature)
    expect(queueEvents([seat], state, [{
      type: 'spell-cast',
      seatId: seat.id,
      spellType: 'Instant',
      spellColors: ['green'],
    }])).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(
      [seat],
      state,
      seat.id,
      { value: creature.id },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(1)
    const forest = {
      id: 'necklace-forest',
      name: 'Forest',
      type_line: 'Land — Forest',
    }
    seat.battlefieldCards.push(forest)
    expect(queueEvents([seat], state, [{
      type: 'permanent-entered',
      cardId: forest.id,
      seatId: seat.id,
      typeLine: forest.type_line,
    }])).toBe(1)
    expect(resolvePendingKeywordChoice(
      [seat],
      state,
      seat.id,
      { value: creature.id },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(2)

    const tablet = addRules({
      ...profiles.get('Tablet of Compleation')!,
      oilCounters: 1,
    })
    seat.battlefieldCards.push(tablet)
    expect(activate([seat], state, tablet, 1).ok).toBe(false)
    tablet.oilCounters = 2
    expect(activate([seat], state, tablet, 1).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.colorless).toBe(1)
    tablet.rotation = 0
    tablet.oilCounters = 4
    seat.manaCounters.colorless = 0
    expect(activate([seat], state, tablet, 2).ok).toBe(false)
    tablet.oilCounters = 5
    seat.manaCounters.colorless = 1
    seat.mainDeck.push({ id: 'tablet-draw', name: 'Draw', type_line: 'Sorcery' })
    expect(activate([seat], state, tablet, 2).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    expect(seat.handCards).toContainEqual(expect.objectContaining({ id: 'tablet-draw' }))
  })

  it('adds and spends Pyramid and mana-battery counters at their printed thresholds', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const pyramid = addRules({
      ...profiles.get('Pyramid of the Pantheon')!,
      brickCounters: 2,
    })
    seat.battlefieldCards.push(pyramid)
    seat.manaCounters.colorless = 2
    expect(activate([seat], state, pyramid, 0, { chosenManaColor: 'green' }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(pyramid.brickCounters).toBe(3)
    expect(seat.manaCounters.green).toBe(1)
    pyramid.rotation = 0
    expect(activate([seat], state, pyramid, 1, { chosenManaColor: 'blue' }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.blue).toBe(3)
    pyramid.rotation = 0
    pyramid.brickCounters = 2
    expect(activate([seat], state, pyramid, 1, { chosenManaColor: 'blue' }).ok).toBe(false)
    expect(pyramid.rotation).toBe(0)

    for (const [name, color] of [['Red Mana Battery', 'red'], ['White Mana Battery', 'white']]) {
      const battery = addRules(profiles.get(name)!)
      seat.battlefieldCards.push(battery)
      seat.manaCounters.colorless = 2
      expect(activate([seat], state, battery, 1).ok).toBe(true)
      expect(resolve([seat], state).ok).toBe(true)
      expect(battery.chargeCounters).toBe(1)
      battery.rotation = 0
      expect(activate([seat], state, battery, 0, { xValue: 1 }).ok).toBe(true)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(battery.chargeCounters ?? 0).toBe(0)
      expect(seat.manaCounters[color]).toBe(2)
    }
  })

  it('casts The Great Henge using greatest-power reduction and resolves its entry trigger', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const henge = addRules(profiles.get('The Great Henge')!)
    const nearMissSeat = createSeat()
    const nearMissHenge = profiles.get('The Great Henge')!
    nearMissSeat.handCards.push(nearMissHenge)
    nearMissSeat.manaCounters.green = 2
    nearMissSeat.manaCounters.colorless = 2
    expect(castSpell(
      [nearMissSeat],
      createState(),
      nearMissSeat.id,
      nearMissHenge.id,
      getCardSpellDefinition(nearMissHenge)!,
      {},
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(false)
    const largeCreature = {
      id: 'henge-large-creature',
      name: 'Large Creature',
      type_line: 'Creature — Beast',
      power: '5',
      toughness: '5',
    }
    seat.battlefieldCards.push(largeCreature)
    seat.handCards.push(henge)
    seat.manaCounters.green = 2
    seat.manaCounters.colorless = 2
    expect(castSpell(
      [seat],
      state,
      seat.id,
      henge.id,
      getCardSpellDefinition(henge)!,
      {},
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    const resolution = resolve([seat], state)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(seat.battlefieldCards).toContainEqual(expect.objectContaining({ id: henge.id }))
  })

  it('searches for an artifact with Vexing Puzzlebox and applies Shuri finality', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const puzzlebox = addRules({
      ...profiles.get('Vexing Puzzlebox')!,
      chargeCounters: 100,
    })
    const artifact = { id: 'puzzlebox-artifact', name: 'Artifact', type_line: 'Artifact' }
    const nonartifact = { id: 'puzzlebox-nonartifact', name: 'Creature', type_line: 'Creature — Human' }
    seat.battlefieldCards.push(puzzlebox)
    seat.mainDeck.push(artifact, nonartifact)
    expect(activate([seat], state, puzzlebox, 1).ok).toBe(true)
    expect(puzzlebox.chargeCounters ?? 0).toBe(0)
    expect(resolve([seat], state).ok).toBe(true)
    expect(seat.pendingLandcycling?.candidateCardIds).toContain(artifact.id)
    expect(resolveLandcycling(seat, artifact.id, Math.random, false, state, [seat]).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    state.prioritySeatId = seat.id

    expect(seat.battlefieldCards).toContainEqual(expect.objectContaining({ id: artifact.id }))
    expect(seat.mainDeck).toContainEqual(expect.objectContaining({ id: nonartifact.id }))

    const fabricator = addRules(profiles.get("Shuri's Fabricator")!)
    const returnedArtifact: any = {
      id: 'finality-artifact',
      name: 'Returned Artifact',
      type_line: 'Artifact',
    }
    seat.battlefieldCards.push(fabricator)
    seat.graveyardCards.push(returnedArtifact)
    seat.manaCounters.colorless = 6
    const fabricatorActivation = activate([seat], state, fabricator, 0, {
      graveyardCardId: returnedArtifact.id,
    })
    expect(fabricatorActivation.error).toBeUndefined()
    expect(resolve([seat], state).ok).toBe(true)
    expect(returnedArtifact.finalityCounters).toBe(1)
    const destroyed = destroyPermanentForRules([seat], state, returnedArtifact.id)
    expect(destroyed?.destination).toBe('exile')
    expect(seat.exileCards).toContainEqual(expect.objectContaining({ id: returnedArtifact.id }))
    expect(seat.graveyardCards).not.toContainEqual(expect.objectContaining({ id: returnedArtifact.id }))
  })

  it('tracks Stadium combat points and eliminates the opponent at ten', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat(1)
    const opponent = createSeat(2)
    const state = createState()
    const stadium = addRules({
      ...profiles.get('Strixhaven Stadium')!,
      pointCounters: 8,
    })
    const creature: any = {
      id: 'stadium-attacker',
      name: 'Attacker',
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
    }
    const opponentCreature = {
      id: 'stadium-opponent-creature',
      name: 'Opponent Attacker',
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
    }
    seat.battlefieldCards.push(stadium, creature)
    opponent.battlefieldCards.push(opponentCreature)
    expect(activate([seat, opponent], state, stadium, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(stadium.pointCounters).toBe(9)
    expect(seat.manaCounters.colorless).toBe(1)
    expect(queueEvents([seat, opponent], state, [{
      type: 'damage-dealt',
      seatId: opponent.id,
      sourceCardId: opponentCreature.id,
      sourceIsCreature: true,
      targetSeatId: seat.id,
      combatDamage: true,
    }])).toBe(1)
    expect(resolve([seat, opponent], state).ok).toBe(true)
    expect(stadium.pointCounters ?? 0).toBe(8)
    expect(queueEvents([seat, opponent], state, [{
      type: 'damage-dealt',
      seatId: seat.id,
      sourceCardId: creature.id,
      sourceIsCreature: true,
      targetSeatId: opponent.id,
      combatDamage: true,
    }])).toBe(1)
    expect(resolve([seat, opponent], state).ok).toBe(true)
    expect(stadium.pointCounters).toBe(9)
    expect(queueEvents([seat, opponent], state, [{
      type: 'damage-dealt',
      seatId: seat.id,
      sourceCardId: creature.id,
      sourceIsCreature: true,
      targetSeatId: opponent.id,
      combatDamage: true,
    }])).toBe(1)
    expect(resolve([seat, opponent], state).ok).toBe(true)
    expect(stadium.pointCounters ?? 0).toBe(0)
    expect(opponent.isEliminated).toBe(true)
  })

  it('time travels counters and casts the tapped-entry artifacts tapped', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const fireplace = addRules({
      ...profiles.get('Rotating Fireplace')!,
      timeCounters: 2,
    })
    const suspendedSpell = {
      id: 'time-travel-spell',
      name: 'Suspended Spell',
      type_line: 'Sorcery',
      ownerSeatId: seat.id,
      suspendInExile: true,
      timeCounters: 1,
    }
    seat.battlefieldCards.push(fireplace)
    seat.exileCards.push(suspendedSpell)
    seat.manaCounters.colorless = 4
    expect(activate([seat], state, fireplace, 1).ok).toBe(true)
    expect(resolve([seat], state).ok).toBe(true)
    // One time travel choice per card with a time counter.
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice([seat], state, seat.id, { value: 'add' },
      getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolvePendingKeywordChoice([seat], state, seat.id, { value: 'remove' },
      getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(fireplace.timeCounters).toBe(3)
    expect(suspendedSpell.timeCounters).toBe(0)

    for (const [name, manaCost] of [
      ['Nyx Lotus', 4],
      ['Prismatic Geoscope', 5],
      ['Rotating Fireplace', 3],
      ['Solar Transformer', 2],
    ] as const) {
      const artifact = { ...profiles.get(name)!, id: `entry-${name}` }
      seat.handCards.push(artifact)
      seat.manaCounters.colorless = manaCost
      expect(castSpell(
        [seat],
        state,
        seat.id,
        artifact.id,
        getCardSpellDefinition(artifact)!,
        {},
        getBattlefieldTriggeredAbilities,
      ).ok).toBe(true)
      const entryResolution = resolve([seat], state)
      expect(entryResolution.error).toBeUndefined()
      expect(entryResolution.ok, name).toBe(true)
      expect(seat.battlefieldCards.find((card) => card.id === artifact.id)?.rotation).toBe(90)
      if (name === 'Rotating Fireplace') {
        expect(seat.battlefieldCards.find((card) => card.id === artifact.id)?.timeCounters).toBe(1)
      }
      if (name === 'Solar Transformer') expect(resolve([seat], state).ok).toBe(true)
    }
  })

  it('adds Shrine of Boundless Growth counters from upkeep and green spells', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const shrine = addRules(profiles.get('Shrine of Boundless Growth')!)
    seat.battlefieldCards.push(shrine)
    expect(queueEvents([seat], state, [{
      type: 'upkeep-begins',
      seatId: seat.id,
    }])).toBe(1)
    expect(resolve([seat], state).ok).toBe(true)
    expect(queueEvents([seat], state, [{
      type: 'spell-cast',
      seatId: seat.id,
      spellType: 'Sorcery',
      spellColors: ['green'],
    }])).toBe(1)
    expect(resolve([seat], state).ok).toBe(true)
    expect(shrine.chargeCounters).toBe(2)
    expect(activate([seat], state, shrine, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(shrine.chargeCounters ?? 0).toBe(0)
    expect(seat.manaCounters.colorless).toBe(2)
    expect(seat.battlefieldCards).not.toContain(shrine)
  })
})
