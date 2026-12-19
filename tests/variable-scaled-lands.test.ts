import { describe, expect, it } from 'vitest'
import {
  activateKeywordAbility,
  deriveCardCharacteristics,
  expireEndOfTurnEffects,
  getLandManaOptions,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinition,
} from '../server/card-rules.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'

const zeroMana = () => ({
  white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
})

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    manaCounters: zeroMana(),
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
  }))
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
    attackers: [],
    blockers: [],
  }
}

function createLand(name: string, id = name.toLowerCase().replaceAll(' ', '-'), tokens: any[] = []) {
  const card = {
    id,
    name,
    type_line: name === 'Eumidian Hatchery'
      ? 'Land'
      : name === "Urza's Workshop" ? "Land — Urza's" : 'Legendary Land',
    mana_cost: '',
    cmc: 0,
    keywords: ['Channel'],
    keywordCosts: {},
    produced_mana: ['C'],
    oracle_text: '',
    card_faces: [],
    tokens,
    rotation: 0,
    ownerSeatId: 1,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

const insectToken = {
  name: 'Insect',
  type_line: 'Token Creature — Insect',
  scryfall_uri: 'local:insect-token',
  power: '1',
  toughness: '1',
  colors: ['B'],
  keywords: ['Flying'],
}

const spiritToken = {
  name: 'Spirit',
  type_line: 'Token Creature — Spirit',
  scryfall_uri: 'local:spirit-token',
  power: '1',
  toughness: '1',
  colors: [],
  keywords: [],
}

function payChannelCost(seat: ReturnType<typeof createSeats>[number]) {
  Object.assign(seat.manaCounters, {
    white: 10, blue: 10, black: 10, red: 10, green: 10, colorless: 10,
  })
}

describe('variable and scaled mana-output lands', () => {
  it('channels Eiganjo and Otawara with the defined target filters', () => {
    const seats = createSeats()
    const state = createTurnState()
    const eiganjo = createLand('Eiganjo, Seat of the Empire', 'eiganjo')
    const otawara = createLand('Otawara, Soaring City', 'otawara')
    const attacker = { id: 'attacker', type_line: 'Creature — Samurai', power: '3', toughness: '5' }
    const artifact = { id: 'artifact', type_line: 'Artifact' }
    seats[0].handCards.push(eiganjo, otawara)
    seats[1].battlefieldCards.push(attacker, artifact)
    state.attackers.push({ cardId: attacker.id, defenderSeatId: 1 })
    payChannelCost(seats[0])

    expect(activateKeywordAbility(seats, state, 1, eiganjo.id, 'channel', attacker.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards.find((card) => card.id === attacker.id)?.damageMarked).toBe(4)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: eiganjo.id }))

    expect(activateKeywordAbility(seats, state, 1, otawara.id, 'channel', artifact.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
    expect(seats[1].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: artifact.id }))
    expect(seats[1].handCards).toContainEqual(expect.objectContaining({ id: artifact.id }))
  })

  it('creates hasty Sokenzan Spirits and clears their temporary haste at cleanup', () => {
    const seats = createSeats()
    const state = createTurnState()
    const sokenzan = createLand('Sokenzan, Crucible of Defiance', 'sokenzan', [spiritToken])
    seats[0].handCards.push(sokenzan)
    payChannelCost(seats[0])

    expect(activateKeywordAbility(seats, state, 1, sokenzan.id, 'channel').ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const spirits = seats[0].battlefieldCards.filter((card) => card.name === 'Spirit')
    expect(spirits).toHaveLength(2)
    for (const spirit of spirits) {
      expect(deriveCardCharacteristics(spirit, [], seats, state).keywords).toContain('Haste')
    }
    expireEndOfTurnEffects(state, seats)
    for (const spirit of spirits) {
      expect(deriveCardCharacteristics(spirit, [], seats, state).keywords).not.toContain('Haste')
    }
  })

  it('mills for Takenuma and returns a still-eligible card from its controller’s graveyard', () => {
    const seats = createSeats()
    const state = createTurnState()
    const takenuma = createLand('Takenuma, Abandoned Mire', 'takenuma')
    const milled = [
      { id: 'milled-creature', type_line: 'Creature — Rogue' },
      { id: 'milled-other-creature', type_line: 'Creature — Elf' },
      { id: 'milled-sorcery', type_line: 'Sorcery' },
    ]
    seats[0].handCards.push(takenuma)
    seats[0].mainDeck = [...milled]
    payChannelCost(seats[0])

    expect(activateKeywordAbility(seats, state, 1, takenuma.id, 'channel').ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(seats[0].mainDeck).toHaveLength(0)
    expect(seats[0].graveyardCards.map((card) => card.id)).toEqual(expect.arrayContaining([
      takenuma.id,
      ...milled.map((card) => card.id),
    ]))
    const choice = resolvePendingKeywordChoice(
      seats,
      state,
      1,
      { value: 'milled-creature' },
      getBattlefieldTriggeredAbilities,
    )
    expect(choice).toMatchObject({ ok: true })
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: 'milled-creature' }))
    expect(seats[0].graveyardCards).toHaveLength(3)
    expect(state.stack).toHaveLength(0)
  })

  it('adds hatchling counters with Eumidian Hatchery and creates matching Insects when it dies', () => {
    const seats = createSeats()
    const state = createTurnState()
    const hatchery: any = createLand('Eumidian Hatchery', 'hatchery', [insectToken])
    seats[0].battlefieldCards.push(hatchery)

    expect(getLandManaOptions(hatchery, seats)).toEqual(['black'])
    expect(tapBasicLandForMana(seats, state, 1, hatchery.id).ok).toBe(true)
    expect(hatchery.hatchlingCounters).toBe(1)
    expect(seats[0].lifeTotal).toBe(39)
    hatchery.rotation = 0
    expect(tapBasicLandForMana(seats, state, 1, hatchery.id).ok).toBe(true)
    expect(hatchery.hatchlingCounters).toBe(2)

    const moved = destroyPermanentForRules(seats, state, hatchery.id)
    expect(moved?.event).toMatchObject({ hatchlingCounters: 2, destination: 'graveyard' })
    const abilities = getBattlefieldTriggeredAbilities(seats, [moved!.event], state)
    expect(queueTriggeredAbilities(seats, state, [moved!.event], abilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card) => card.name === 'Insect')).toHaveLength(2)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: hatchery.id }))
    expect(hatchery).not.toHaveProperty('hatchlingCounters')
  })

  it('scales Urza’s Workshop by Urza’s lands only when Metalcraft is met', () => {
    const seats = createSeats()
    const state = createTurnState()
    const workshop = createLand("Urza's Workshop", 'workshop')
    seats[0].battlefieldCards.push(workshop, {
      id: 'urzas-mine', type_line: "Land — Urza's Mine",
    }, {
      id: 'urzas-tower', type_line: "Land — Urza's Tower",
    }, {
      id: 'urzas-power-plant', type_line: "Land — Urza's Power-Plant",
    })
    expect(tapBasicLandForMana(seats, state, 1, workshop.id, undefined, 1)).toMatchObject({
      ok: false,
      error: expect.stringContaining('3 artifacts'),
    })

    seats[0].battlefieldCards.push(
      { id: 'artifact-1', type_line: 'Artifact' },
      { id: 'artifact-2', type_line: 'Artifact' },
      { id: 'artifact-3', type_line: 'Artifact' },
    )
    expect(tapBasicLandForMana(seats, state, 1, workshop.id, undefined, 1).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(4)
  })
})
