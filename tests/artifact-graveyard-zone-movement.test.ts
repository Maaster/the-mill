import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'

const names = [
  'Cauldron of Essence', 'Portal to Phyrexia', 'Reito Lantern', 'Salvaging Station',
  'Skeleton Shard', 'Skull of Orm', 'The Cauldron of Eternity', 'Trash Bin',
]
const implementedNames = names.slice(0, 7)

function createTurnState(step = 'precombatMain'): any {
  return { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step,
    prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
    replacementEffects: [] }
}

function createSeat(overrides = {}): any {
  return { id: 1, resumeToken: 'one', lifeTotal: 40, mainDeck: [], deckCount: 0,
    handCards: [], handCount: 0, manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 0 }, battlefieldCards: [], graveyardCards: [], graveyardCount: 0,
    exileCards: [], ...overrides }
}

describe('Artifact graveyard and zone movement slice', () => {
  it('audits each Commander-legal local Oracle profile and records the Attraction exclusion', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`SELECT name, id, type_line, cmc, mana_cost, colors, keywords,
      keyword_values, keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards WHERE name IN (${escapedNames})`)
    const profiles = new Map()
    try {
      for (const row of result[0]?.values ?? []) {
        const [name, id, typeLine, cmc, manaCost, colors, keywords, keywordValues,
          keywordCosts, oracleText, producedMana, cardFaces, legalities] = row as string[]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        const card = { id, name, type_line: typeLine, cmc: Number(cmc), mana_cost: manaCost,
          colors: JSON.parse(colors || '[]'), keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'), keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text: oracleText, produced_mana: JSON.parse(producedMana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]') }
        if (!profiles.has(name)) profiles.set(name, card)
      }
    } finally {
      database.close()
    }
    expect([...profiles.keys()].sort()).toEqual([...names].sort())
    for (const name of implementedNames) {
      const card = profiles.get(name)
      const definition = getCardRuleDefinition(card)
      expect(getCardSpellDefinition(card), name).toBeTruthy()
      expect(definition, name).toBeTruthy()
      expect((getCardActivatedAbilityDefinition(card)?.activatedAbilities?.length ?? 0)
        + (definition?.triggeredAbilities?.length ?? 0), name).toBeGreaterThan(0)
      for (const ability of [
        ...(definition?.activatedAbilities ?? []), ...(definition?.triggeredAbilities ?? []),
      ]) {
        for (const instruction of ability.instructions ?? []) {
          expect(isValidRuleInstruction(instruction), `${name}: ${instruction.type}`).toBe(true)
        }
      }
    }
    expect(getCardRuleDefinition(profiles.get('Trash Bin'))).toBeTruthy()
    expect(profiles.get('Trash Bin').type_line).toContain('Attraction')
  })

  it('puts a card from any graveyard on its owner\'s library bottom with Reito Lantern', () => {
    const lantern = { id: 'lantern', name: 'Reito Lantern', type_line: 'Artifact', cmc: 2,
      mana_cost: '{2}', colors: [], keywords: [], keywordValues: {}, keywordCosts: {},
      oracle_text: '{3}: Put target card from a graveyard on the bottom of its owner\'s library.',
      card_faces: [], rotation: 0 }
    const target = { id: 'target', name: 'Target spell', type_line: 'Sorcery', ownerSeatId: 2 }
    const owner = createSeat({ id: 2, resumeToken: 'two', graveyardCards: [target], graveyardCount: 1 })
    const controller = createSeat({ manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 3 }, battlefieldCards: [lantern] })
    const turn = createTurnState()
    const activated = activateLandAbility([controller, owner], turn, 1,
      lantern.id, 0, undefined, undefined, undefined, undefined, target.id)
    expect(activated.error).toBeUndefined()
    expect(resolveTopOfStack([controller, owner], turn).error).toBeUndefined()
    expect(owner.graveyardCards).toHaveLength(0)
    expect(owner.mainDeck.map((card) => card.id)).toEqual([target.id])
  })

  it('returns only an artifact creature card from the graveyard with Skeleton Shard', () => {
    const shard = { id: 'shard', name: 'Skeleton Shard', type_line: 'Artifact', cmc: 3,
      mana_cost: '{3}', colors: [], keywords: [], keywordValues: {}, keywordCosts: {},
      oracle_text: '{3}, {T} or {B}, {T}: Return target artifact creature card from your graveyard to your hand.',
      card_faces: [], rotation: 0 }
    const myr = { id: 'myr', name: 'Myr', type_line: 'Artifact Creature — Myr', ownerSeatId: 1 }
    const artifact = { id: 'artifact', name: 'Relic', type_line: 'Artifact', ownerSeatId: 1 }
    const seat = createSeat({ manaCounters: { white: 0, blue: 0, black: 1, red: 0,
      green: 0, colorless: 0 }, battlefieldCards: [shard], graveyardCards: [myr, artifact],
      graveyardCount: 2 })
    const turn = createTurnState()
    const activated = activateLandAbility([seat], turn, 1, shard.id, 1,
      undefined, undefined, undefined, undefined, myr.id)
    expect(activated.error).toBeUndefined()
    expect(resolveTopOfStack([seat], turn).error).toBeUndefined()
    expect(seat.handCards.map((card) => card.id)).toEqual([myr.id])
    expect(seat.graveyardCards.map((card) => card.id)).toEqual([artifact.id])
  })

  it('lets each opponent choose three creatures to sacrifice to Portal to Phyrexia', () => {
    const portal = { id: 'portal', name: 'Portal to Phyrexia', type_line: 'Artifact', cmc: 9,
      mana_cost: '{9}', colors: [], keywords: [], keywordValues: {}, keywordCosts: {},
      oracle_text: 'When this artifact enters, each opponent sacrifices three creatures of their choice.',
      card_faces: [], rotation: 0 }
    const makeOpponent = (id: number) => createSeat({ id, resumeToken: `seat-${id}`,
      battlefieldCards: [1, 2, 3, 4].map((n) => ({ id: `${id}-creature-${n}`, name: `Creature ${n}`,
        type_line: 'Creature — Bear' })).concat([{ id: `${id}-land`, name: 'Land', type_line: 'Land' }]) })
    const controller = createSeat({ battlefieldCards: [portal] })
    const opponents = [makeOpponent(2), makeOpponent(3)]
    const seats = [controller, ...opponents]
    const turn = createTurnState()
    const definitions = getBattlefieldTriggeredAbilities(seats)
    expect(queueTriggeredAbilities(seats, turn,
      [{ type: 'permanent-entered', cardId: portal.id, seatId: controller.id }], definitions)).toBe(1)
    const firstThree = (id: number) => [1, 2, 3].map((n) => `${id}-creature-${n}`)
    expect(resolveTopOfStack(seats, turn).pendingKeywordChoice).toBe(true)
    expect(turn.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(resolvePendingKeywordChoice(seats, turn, 2, { values: firstThree(2) }).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.chooserSeatId).toBe(3)
    expect(resolvePendingKeywordChoice(seats, turn, 3, { values: firstThree(3) }).ok).toBe(true)
    for (const opponent of opponents) {
      expect(opponent.battlefieldCards.map((card) => card.id))
        .toEqual([`${opponent.id}-creature-4`, `${opponent.id}-land`])
      expect(opponent.graveyardCards).toHaveLength(3)
    }
  })

  it('returns a creature from any graveyard with the added Phyrexian type on Portal upkeep', () => {
    const portal = { id: 'portal', name: 'Portal to Phyrexia', type_line: 'Artifact', cmc: 9,
      mana_cost: '{9}', colors: [], keywords: [], keywordValues: {}, keywordCosts: {},
      oracle_text: 'At the beginning of your upkeep, put target creature card from a graveyard onto the battlefield under your control. It\'s a Phyrexian in addition to its other types.',
      card_faces: [], rotation: 0 }
    const creature = { id: 'creature', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 2 }
    const controller = createSeat({ battlefieldCards: [portal] })
    const owner = createSeat({ id: 2, resumeToken: 'two', graveyardCards: [creature], graveyardCount: 1 })
    const seats = [controller, owner]
    const turn = createTurnState('upkeep')
    const definitions = getBattlefieldTriggeredAbilities(seats)
    const queued = queueTriggeredAbilities(seats, turn, [{ type: 'upkeep-begins', seatId: 1 }], definitions)
    expect(queued).toBe(1)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, turn, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(owner.graveyardCards).toHaveLength(0)
    expect(controller.battlefieldCards.find((card) => card.id === creature.id)?.type_line)
      .toBe('Creature — Bear Phyrexian')
  })

  it('drains each opponent and gains one life when a controlled creature dies with Cauldron of Essence', () => {
    const cauldron = { id: 'cauldron', name: 'Cauldron of Essence', type_line: 'Artifact', cmc: 3,
      mana_cost: '{1}{B}{G}', colors: ['B', 'G'], keywords: [], keywordValues: {}, keywordCosts: {},
      oracle_text: 'Whenever a creature you control dies, each opponent loses 1 life and you gain 1 life.',
      card_faces: [] }
    const controller = createSeat({ battlefieldCards: [cauldron] })
    const opponents = [createSeat({ id: 2, resumeToken: 'two' }), createSeat({ id: 3, resumeToken: 'three' })]
    const seats = [controller, ...opponents]
    const turn = createTurnState()
    const definitions = getBattlefieldTriggeredAbilities(seats)
    expect(queueTriggeredAbilities(seats, turn,
      [{ type: 'creature-died', cardId: 'dead', seatId: 1, ownerSeatId: 1 }], definitions)).toBe(1)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.lifeTotal).toBe(41)
    expect(opponents.map((opponent) => opponent.lifeTotal)).toEqual([39, 39])
  })

  it('sacrifices a creature to return a creature from the graveyard with Cauldron of Essence', () => {
    const cauldron = { id: 'cauldron', name: 'Cauldron of Essence', type_line: 'Artifact', cmc: 3,
      mana_cost: '{1}{B}{G}', colors: ['B', 'G'], keywords: [], keywordValues: {}, keywordCosts: {},
      oracle_text: '{1}{B}{G}, {T}, Sacrifice a creature: Return target creature card from your graveyard to the battlefield.',
      card_faces: [], rotation: 0 }
    const sacrificed = { id: 'sacrifice', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 1 }
    const returned = { id: 'returned', name: 'Elf', type_line: 'Creature — Elf', ownerSeatId: 1 }
    const seat = createSeat({ manaCounters: { white: 0, blue: 0, black: 1, red: 0,
      green: 1, colorless: 1 }, battlefieldCards: [cauldron, sacrificed],
      graveyardCards: [returned], graveyardCount: 1 })
    const turn = createTurnState()
    const activated = activateLandAbility([seat], turn, 1, cauldron.id, 0,
      undefined, undefined, undefined, undefined, returned.id, undefined, undefined,
      undefined, [sacrificed.id])
    expect(activated.error).toBeUndefined()
    expect(JSON.stringify(turn.stack[0].instructions)).toContain('"op":"returnCreatureFromGraveyard"')
    expect(turn.stack[0].targets).toContainEqual(expect.objectContaining({ cardId: returned.id }))
    expect(resolveTopOfStack([seat], turn).error).toBeUndefined()
    expect(resolveTopOfStack([seat], turn).error).toBeUndefined()
    expect(seat.battlefieldCards.map((card) => card.id)).toContain(returned.id)
    expect(seat.graveyardCards.map((card) => card.id)).toContain(sacrificed.id)
  })

  it('returns an enchantment from its controller\'s graveyard with Skull of Orm', () => {
    const skull = { id: 'skull', name: 'Skull of Orm', type_line: 'Artifact', cmc: 3,
      mana_cost: '{3}', colors: [], keywords: [], keywordValues: {}, keywordCosts: {},
      oracle_text: '{5}, {T}: Return target enchantment card from your graveyard to your hand.',
      card_faces: [], rotation: 0 }
    const aura = { id: 'aura', name: 'Aura', type_line: 'Enchantment — Aura', ownerSeatId: 1 }
    const seat = createSeat({ manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 5 }, battlefieldCards: [skull], graveyardCards: [aura], graveyardCount: 1 })
    const turn = createTurnState()
    expect(activateLandAbility([seat], turn, 1, skull.id, 0,
      undefined, undefined, undefined, undefined, aura.id).error).toBeUndefined()
    expect(resolveTopOfStack([seat], turn).error).toBeUndefined()
    expect(seat.handCards.map((card) => card.id)).toEqual([aura.id])
  })

  it('makes Salvaging Station untap optional after a creature dies', () => {
    const station = { id: 'station', name: 'Salvaging Station', type_line: 'Artifact', cmc: 6,
      mana_cost: '{6}', colors: [], keywords: [], keywordValues: {}, keywordCosts: {},
      oracle_text: '{T}: Return target noncreature artifact card with mana value 1 or less from your graveyard to the battlefield. Whenever a creature dies, you may untap this artifact.',
      card_faces: [], rotation: 90 }
    const seat = createSeat({ battlefieldCards: [station] })
    const turn = createTurnState()
    const definitions = getBattlefieldTriggeredAbilities([seat])
    expect(queueTriggeredAbilities([seat], turn,
      [{ type: 'creature-died', cardId: 'dead', seatId: 1, ownerSeatId: 1 }], definitions)).toBe(1)
    expect(resolveTopOfStack([seat], turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    expect(resolvePendingKeywordChoice([seat], turn, 1, { value: 'no' }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(station.rotation).toBe(90)
  })

  it('returns a noncreature artifact with mana value one or less with Salvaging Station', () => {
    const station = { id: 'station', name: 'Salvaging Station', type_line: 'Artifact', cmc: 6,
      mana_cost: '{6}', colors: [], keywords: [], keywordValues: {}, keywordCosts: {},
      oracle_text: '{T}: Return target noncreature artifact card with mana value 1 or less from your graveyard to the battlefield.',
      card_faces: [], rotation: 0 }
    const bauble = { id: 'bauble', name: 'Bauble', type_line: 'Artifact', cmc: 1,
      ownerSeatId: 1 }
    const seat = createSeat({ battlefieldCards: [station], graveyardCards: [bauble], graveyardCount: 1 })
    const turn = createTurnState()
    expect(activateLandAbility([seat], turn, 1, station.id, 0,
      undefined, undefined, undefined, undefined, bauble.id).error).toBeUndefined()
    expect(resolveTopOfStack([seat], turn).error).toBeUndefined()
    expect(seat.battlefieldCards.map((card) => card.id)).toEqual([station.id, bauble.id])
  })

  it('puts a controlled creature that dies on the bottom of its owner\'s library with The Cauldron of Eternity', () => {
    const cauldron = { id: 'eternity', name: 'The Cauldron of Eternity', type_line: 'Artifact', cmc: 12,
      mana_cost: '{10}{B}{B}', colors: ['B'], keywords: [], keywordValues: {}, keywordCosts: {},
      oracle_text: 'Whenever a creature you control dies, put it on the bottom of its owner\'s library.',
      card_faces: [] }
    const dead = { id: 'dead', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 1 }
    const seat = createSeat({ battlefieldCards: [cauldron], graveyardCards: [dead], graveyardCount: 1 })
    const turn = createTurnState()
    expect(queueTriggeredAbilities([seat], turn,
      [{ type: 'creature-died', cardId: dead.id, card: dead, seatId: 1, ownerSeatId: 1 }],
      getBattlefieldTriggeredAbilities([seat]))).toBe(1)
    expect(resolveTopOfStack([seat], turn).ok).toBe(true)
    expect(seat.mainDeck.map((card) => card.id)).toEqual([dead.id])
  })

  it('reduces generic spell costs by two for each creature card in the graveyard with The Cauldron of Eternity', () => {
    const cauldron = { id: 'eternity', name: 'The Cauldron of Eternity', type_line: 'Artifact', cmc: 12,
      mana_cost: '{10}{B}{B}', colors: ['B'], keywords: [], keywordValues: {}, keywordCosts: {},
      oracle_text: 'Spells you cast cost {2} less to cast for each creature card in your graveyard.',
      card_faces: [] }
    const spell = { id: 'test-spell', name: 'Test Spell', type_line: 'Sorcery', cmc: 4,
      mana_cost: '{4}', colors: [], keywords: [], keywordValues: {}, keywordCosts: {}, oracle_text: '' }
    const creatures = [1, 2].map((n) => ({ id: `grave-creature-${n}`, name: `Creature ${n}`,
      type_line: 'Creature — Bear' }))
    const seat = createSeat({ battlefieldCards: [cauldron], handCards: [spell],
      graveyardCards: creatures, graveyardCount: creatures.length })
    const turn = createTurnState()
    expect(castSpell([seat], turn, 1, spell.id,
      { speed: 'sorcery', manaCost: { generic: 4 }, instructions: [] }).error).toBeUndefined()
    expect(seat.handCards).toHaveLength(0)
    expect(turn.stack).toHaveLength(1)
  })

  it('pays two life to return a creature from the graveyard with The Cauldron of Eternity', () => {
    const cauldron = { id: 'eternity', name: 'The Cauldron of Eternity', type_line: 'Artifact', cmc: 12,
      mana_cost: '{10}{B}{B}', colors: ['B'], keywords: [], keywordValues: {}, keywordCosts: {},
      oracle_text: '{2}{B}, Pay 2 life, {T}: Return target creature card from your graveyard to the battlefield. Activate only as a sorcery.',
      card_faces: [], rotation: 0 }
    const creature = { id: 'returned-creature', name: 'Bear', type_line: 'Creature — Bear',
      ownerSeatId: 1 }
    const seat = createSeat({ lifeTotal: 8, manaCounters: { white: 0, blue: 0, black: 1,
      red: 0, green: 0, colorless: 2 }, battlefieldCards: [cauldron],
      graveyardCards: [creature], graveyardCount: 1 })
    const turn = createTurnState()
    expect(activateLandAbility([seat], turn, 1, cauldron.id, 0,
      undefined, undefined, undefined, undefined, creature.id).error).toBeUndefined()
    expect(seat.lifeTotal).toBe(6)
    expect(resolveTopOfStack([seat], turn).error).toBeUndefined()
    expect(seat.battlefieldCards.map((card) => card.id)).toContain(creature.id)
  })
})
