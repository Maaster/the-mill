import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openReadOnlySqlite } from '../server/sqlite-compat.mjs'
import {
  activateLandAbility,
  playBasicLand,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'

const cohortNames = [
  'Arch of Orazca',
  'Baxter Building',
  'Blighted Cataract',
  "Bonders' Enclave",
  'Botanical Plaza',
  'Castle Locthwain',
  'Cryptic Caves',
  'Fountainport',
  'Gates of Istfell',
  'Grim Backwoods',
  'Horizon of Progress',
  'Mariposa Military Base',
  'Memorial to Genius',
  'Minas Tirith',
  "Racers' Ring",
  'Roadside Reliquary',
  'Scene of the Crime',
  'Sea Gate Wreckage',
  'Seaside Haven',
  'Skybridge Towers',
  'Stardew Valley',
  'The Autonomous Furnace',
  'The Dross Pits',
  'The Fair Basilica',
  'The Gold Saucer',
  'The Great Mound',
  'The Hunter Maze',
  'The Surgical Bay',
  'Tramway Station',
  'War Room',
  'Waterfront District',
]

function createSeat(id = 1): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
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
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
  }
}

function createLand(name: string, oracleText: string, producedMana: string[] = []): any {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    type_line: 'Land',
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: /\bAscend\b/i.test(oracleText) ? ['Ascend'] : [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: producedMana,
    oracle_text: oracleText,
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createCard(id: string, name: string, typeLine = 'Sorcery'): any {
  return {
    id,
    name,
    type_line: typeLine,
    cmc: 1,
    mana_cost: '{1}',
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    oracle_text: '',
    card_faces: [],
    rotation: 0,
  }
}

function addToHand(seat, card) {
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
}

function activateWithAdditionalCosts(seats, state, land, additionalPermanentCostCardIds) {
  return activateLandAbility(
    seats,
    state,
    1,
    land.id,
    0,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    additionalPermanentCostCardIds,
  )
}

describe('direct-draw activated land cohort', () => {
  it('compiles every Commander-legal Oracle profile in the 31-name cohort', async () => {
    const database = await openReadOnlySqlite(resolve(process.cwd(), 'data', 'cards.sqlite'))
    const escapedNames = cohortNames
      .map((name) => `'${name.replaceAll("'", "''")}'`)
      .join(', ')
    const supportedNames = new Set<string>()
    const failures: string[] = []
    let profileCount = 0
    try {
      const rows = database.prepare(`
        SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
          keyword_costs, oracle_text, produced_mana, card_faces, legalities
        FROM cards
        WHERE name IN (${escapedNames})
      `).all() as Array<Record<string, any>>
      for (const row of rows) {
        const {
          name, type_line: typeLine, cmc, mana_cost: manaCost, colors, keywords,
          keyword_values: keywordValues, keyword_costs: keywordCosts, oracle_text: oracleText,
          produced_mana: producedMana, card_faces: cardFaces, legalities,
        } = row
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
        if (!getCardLandRulesDefinition(card)?.activatedAbilities?.length) {
          failures.push(`${name}: ${oracleText}`)
        }
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual([...cohortNames].sort())
    expect(profileCount).toBeGreaterThan(cohortNames.length)
    expect(failures).toEqual([])
  })

  it('draws before Castle Locthwain counts cards in hand for life loss', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    seat.manaCounters.black = 2
    seat.manaCounters.colorless = 1
    const land = createLand(
      'Castle Locthwain',
      '{T}: Add {B}.\n{1}{B}{B}, {T}: Draw a card, then you lose life equal to the number of cards in your hand.',
      ['B'],
    )
    const drawnCard = createCard('drawn', 'Drawn')
    seat.mainDeck.push(drawnCard)
    seat.battlefieldCards.push(land)

    expect(activateLandAbility(seats, state, seat.id, land.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.handCards).toContainEqual(drawnCard)
    expect(seat.lifeTotal).toBe(39)
  })

  it('gains life before Gates of Istfell draws two cards', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    seat.lifeTotal = 30
    Object.assign(seat.manaCounters, { white: 1, blue: 2, colorless: 2 })
    const land = createLand(
      'Gates of Istfell',
      'This land enters tapped.\n{T}: Add {W} or {U}.\n{2}{W}{U}{U}, {T}, Sacrifice this land: You gain 2 life and draw two cards.',
      ['W', 'U'],
    )
    const drawnCards = [createCard('draw-1', 'Draw One'), createCard('draw-2', 'Draw Two')]
    seat.mainDeck.push(...drawnCards)
    seat.battlefieldCards.push(land)
    land.rotation = 0

    expect(activateLandAbility(seats, state, seat.id, land.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.lifeTotal).toBe(32)
    expect(seat.handCards).toEqual(expect.arrayContaining(drawnCards))
  })

  it('checks creature power, empty-hand, and city-blessing activation conditions', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    seat.manaCounters.colorless = 8
    const bonder = createLand(
      "Bonders' Enclave",
      '{T}: Add {C}.\n{3}, {T}: Draw a card. Activate only if you control a creature with power 4 or greater.',
      ['C'],
    )
    const seaGate = createLand(
      'Sea Gate Wreckage',
      '{T}: Add {C}.\n{2}{C}, {T}: Draw a card. Activate only if you have no cards in hand.',
      ['C'],
    )
    const arch = createLand(
      'Arch of Orazca',
      "Ascend (If you control ten or more permanents, you get the city's blessing for the rest of the game.)\n{T}: Add {C}.\n{4}, {T}: Draw a card. Activate only if you have the city's blessing.",
      ['C'],
    )
    seat.battlefieldCards.push(bonder, seaGate, arch)

    expect(activateLandAbility(seats, state, seat.id, bonder.id, 0).ok).toBe(false)
    seat.battlefieldCards.push({ ...createCard('creature', 'Large Creature', 'Creature'), power: 4, toughness: 4 })
    expect(activateLandAbility(seats, state, seat.id, bonder.id, 0).ok).toBe(true)
    state.stack = []
    state.prioritySeatId = seat.id
    bonder.rotation = 0
    expect(activateLandAbility(seats, state, seat.id, seaGate.id, 0).ok).toBe(true)
    state.stack = []
    state.prioritySeatId = seat.id
    seaGate.rotation = 0
    expect(activateLandAbility(seats, state, seat.id, arch.id, 0).ok).toBe(false)
    seat.hasCityBlessing = true
    seat.manaCounters.colorless = 8
    expect(activateLandAbility(seats, state, seat.id, arch.id, 0).ok).toBe(true)
  })

  it('checks toughness, land-count, and attack-count conditions', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    seat.manaCounters.colorless = 20
    const baxter = createLand(
      'Baxter Building',
      '{T}: Add {C}.\n{4}, {T}: Draw a card. Activate only if you control a creature with toughness 4 or greater.',
      ['C'],
    )
    const cryptic = createLand(
      'Cryptic Caves',
      '{T}: Add {C}.\n{1}, {T}, Sacrifice this land: Draw a card. Activate only if you control five or more lands.',
      ['C'],
    )
    const minas = createLand(
      'Minas Tirith',
      'Minas Tirith enters tapped unless you control a legendary creature.\n{T}: Add {W}.\n{1}{W}, {T}: Draw a card. Activate only if you attacked with two or more creatures this turn.',
      ['W'],
    )
    seat.battlefieldCards.push(baxter, cryptic, minas)
    expect(activateLandAbility(seats, state, seat.id, baxter.id, 0).ok).toBe(false)
    const toughCreature = {
      ...createCard('tough-creature', 'Tough Creature', 'Creature'),
      power: 1,
      toughness: 4,
    }
    seat.battlefieldCards.push(toughCreature)
    expect(activateLandAbility(seats, state, seat.id, baxter.id, 0).ok).toBe(true)

    state.stack = []
    state.prioritySeatId = seat.id
    baxter.rotation = 0
    expect(activateLandAbility(seats, state, seat.id, cryptic.id, 0).ok).toBe(false)
    seat.battlefieldCards.push(
      createCard('fifth-land', 'Fifth Land', 'Land'),
      createCard('sixth-land', 'Sixth Land', 'Land'),
    )
    const crypticActivation = activateLandAbility(seats, state, seat.id, cryptic.id, 0)
    expect(crypticActivation).toMatchObject({ ok: true })

    state.stack = []
    state.prioritySeatId = seat.id
    cryptic.rotation = 0
    const attackerOne = { ...createCard('attacker-one', 'Attacker One', 'Creature'), power: 2, toughness: 2 }
    const attackerTwo = { ...createCard('attacker-two', 'Attacker Two', 'Creature'), power: 2, toughness: 2 }
    seat.battlefieldCards.push(attackerOne, attackerTwo)
    expect(activateLandAbility(seats, state, seat.id, minas.id, 0).ok).toBe(false)
    state.attackedCardIdsThisTurn = [attackerOne.id, attackerTwo.id]
    seat.manaCounters.white = 1
    const minasActivation = activateLandAbility(seats, state, seat.id, minas.id, 0)
    expect(minasActivation.error).toBeUndefined()
    expect(minasActivation.ok).toBe(true)
  })

  it('pays token and artifact costs, then evaluates Roadside Reliquary conditions', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    seat.manaCounters.colorless = 12
    const fountainport = createLand(
      'Fountainport',
      '{T}: Add {C}.\n{2}, {T}, Sacrifice a token: Draw a card.',
      ['C'],
    )
    const treasure = { ...createCard('treasure', 'Treasure', 'Token Artifact — Treasure'), isToken: true }
    const fountainDraw = createCard('fountain-draw', 'Fountain Draw')
    seat.battlefieldCards.push(fountainport, treasure)
    seat.mainDeck.push(fountainDraw)

    expect(activateWithAdditionalCosts(seats, state, fountainport, [treasure.id]).ok).toBe(true)
    expect(seat.battlefieldCards).not.toContain(treasure)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.handCards).toContainEqual(fountainDraw)

    const goldSaucer = createLand(
      'The Gold Saucer',
      '{T}: Add {C}.\n{3}, {T}, Sacrifice two artifacts: Draw a card.',
      ['C'],
    )
    const artifactOne = createCard('artifact-one', 'Artifact One', 'Artifact')
    const artifactTwo = { ...createCard('artifact-two', 'Treasure Token', 'Token Artifact — Treasure'), isToken: true }
    const goldDraw = createCard('gold-draw', 'Gold Draw')
    seat.battlefieldCards.push(goldSaucer, artifactOne, artifactTwo)
    seat.mainDeck.push(goldDraw)
    state.prioritySeatId = seat.id
    expect(activateWithAdditionalCosts(seats, state, goldSaucer, [artifactOne.id, artifactTwo.id]).ok).toBe(true)
    expect(seat.battlefieldCards).not.toContain(artifactOne)
    expect(seat.battlefieldCards).not.toContain(artifactTwo)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.handCards).toContainEqual(goldDraw)

    const roadside = createLand(
      'Roadside Reliquary',
      '{T}: Add {C}.\n{2}, {T}, Sacrifice this land: Draw a card if you control an artifact. Draw a card if you control an enchantment.',
      ['C'],
    )
    const artifact = createCard('artifact', 'Artifact', 'Artifact')
    const enchantment = createCard('enchantment', 'Enchantment', 'Enchantment')
    const roadsideDraws = [createCard('roadside-1', 'Roadside One'), createCard('roadside-2', 'Roadside Two')]
    seat.battlefieldCards.push(roadside, artifact, enchantment)
    seat.mainDeck.push(...roadsideDraws)
    state.prioritySeatId = seat.id
    expect(activateLandAbility(seats, state, seat.id, roadside.id, 0).ok).toBe(true)
    expect(seat.battlefieldCards).not.toContain(roadside)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.handCards).toEqual(expect.arrayContaining(roadsideDraws))
  })

  it('lets Horizon of Progress choose a land from hand during resolution', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    seat.manaCounters.colorless = 3
    const land = createLand(
      'Horizon of Progress',
      '{T}: Add {C}.\n{3}, {T}: You may put a land card from your hand onto the battlefield tapped.\n{1}, {T}, Sacrifice this land: Draw a card.',
      ['C'],
    )
    const handLand = createCard('hand-land', 'Hand Land', 'Land')
    const nonland = createCard('hand-spell', 'Hand Spell')
    addToHand(seat, handLand)
    addToHand(seat, nonland)
    seat.battlefieldCards.push(land)

    expect(activateLandAbility(seats, state, seat.id, land.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options).toEqual([
      expect.objectContaining({ value: handLand.id }), { value: 'decline', label: 'Decline' }])
    expect(resolvePendingKeywordChoice(seats, state, seat.id, { value: handLand.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seat.handCards).toContainEqual(nonland)
    expect(seat.battlefieldCards).toContainEqual(expect.objectContaining({
      id: handLand.id,
      rotation: 90,
    }))
  })

  it('pays Bird and creature sacrifice costs for Seaside Haven and Grim Backwoods', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    seat.manaCounters.white = 1
    seat.manaCounters.blue = 1
    seat.manaCounters.black = 1
    seat.manaCounters.green = 1
    seat.manaCounters.colorless = 2
    const seaside = createLand(
      'Seaside Haven',
      '{T}: Add {C}.\n{W}{U}, {T}, Sacrifice a Bird: Draw a card.',
      ['C'],
    )
    const bird = createCard('bird', 'Bird', 'Creature — Bird')
    const seasideDraw = createCard('seaside-draw', 'Seaside Draw')
    seat.battlefieldCards.push(seaside, bird)
    seat.mainDeck.push(seasideDraw)
    expect(activateWithAdditionalCosts(seats, state, seaside, [bird.id]).ok).toBe(true)
    expect(seat.battlefieldCards).not.toContain(bird)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.handCards).toContainEqual(seasideDraw)

    const grim = createLand(
      'Grim Backwoods',
      '{T}: Add {C}.\n{2}{B}{G}, {T}, Sacrifice a creature: Draw a card.',
      ['C'],
    )
    const creature = { ...createCard('creature', 'Creature', 'Creature'), power: 2, toughness: 2 }
    const grimDraw = createCard('grim-draw', 'Grim Draw')
    seat.battlefieldCards.push(grim, creature)
    seat.mainDeck.push(grimDraw)
    state.prioritySeatId = seat.id
    expect(activateWithAdditionalCosts(seats, state, grim, [creature.id]).ok).toBe(true)
    expect(seat.battlefieldCards).not.toContain(creature)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.handCards).toContainEqual(grimDraw)
  })

  it('charges War Room life equal to the combined commander color identity', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    seat.manaCounters.colorless = 3
    seat.commanderCard = { color_identity: ['W', 'U', 'R'] }
    seat.partnerCommanderCard = { color_identity: ['W', 'G'] }
    const land = createLand(
      'War Room',
      "{T}: Add {C}.\n{3}, {T}, Pay life equal to the number of colors in your commanders' color identity: Draw a card.",
      ['C'],
    )
    const drawnCard = createCard('war-room-draw', 'War Room Draw')
    seat.battlefieldCards.push(land)
    seat.mainDeck.push(drawnCard)

    expect(activateLandAbility(seats, state, seat.id, land.id, 0).ok).toBe(true)
    expect(seat.lifeTotal).toBe(36)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.handCards).toContainEqual(drawnCard)
  })

  it('resolves Stardew Valley’s control offer as an opponent choice and acceptance', () => {
    const controller = createSeat(1)
    const recipient = createSeat(2)
    const seats = [controller, recipient]
    const state = createTurnState()
    controller.manaCounters.colorless = 3
    const land = createLand(
      'Stardew Valley',
      '{T}: Add {C}.\n{2}, {T}: Create a Food token.\n{3}, {T}: Choose target permanent you control. Draw a card, then another player of your choice may gain control of that permanent. Activate only as a sorcery.',
      ['C'],
    )
    const permanent = createCard('permanent', 'Permanent', 'Artifact')
    const drawnCard = createCard('drawn', 'Drawn')
    controller.battlefieldCards.push(land, permanent)
    controller.mainDeck.push(drawnCard)

    expect(activateLandAbility(seats, state, controller.id, land.id, 1, permanent.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(controller.handCards).toContainEqual(drawnCard)
    // The only other player is chosen without a prompt; they decide whether to accept.
    expect(state.pendingKeywordChoice).toMatchObject({ chooserSeatId: recipient.id, decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(seats, state, recipient.id, { value: 'yes' }).ok).toBe(true)
    expect(controller.battlefieldCards).not.toContain(permanent)
    expect(recipient.battlefieldCards).toContain(permanent)
    expect(state.stack).toHaveLength(0)
  })

  it('applies Mariposa Military Base’s rad counters and activation cost reduction', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    const land = createLand(
      'Mariposa Military Base',
      'You may have this land enter tapped. If you do, you get two rad counters.\n{T}: Add {C}.\n{5}, {T}: Draw a card. This ability costs {1} less to activate for each rad counter you have.',
      ['C'],
    )
    addToHand(seat, land)
    expect(playBasicLand(seats, state, seat.id, land.id, {
      x: 50,
      y: 50,
      enterTappedForRadCounters: true,
    })).toMatchObject({ ok: true, entersTapped: true })
    expect(seat.radCounters).toBe(2)
    const enteredLand = seat.battlefieldCards.find((card) => card.id === land.id)
    enteredLand.rotation = 0
    seat.manaCounters.colorless = 3
    const drawnCard = createCard('rad-draw', 'Rad Draw')
    seat.mainDeck.push(drawnCard)
    expect(activateLandAbility(seats, state, seat.id, enteredLand.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.handCards).toContainEqual(drawnCard)
  })
})
