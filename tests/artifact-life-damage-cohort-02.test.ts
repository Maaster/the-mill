import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { optionalGainLifeProgram } from '../server/engine/common-programs.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { compiled, isOp, legacy, entryChoice } from './support/compiled'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import {
  advanceCombatStep,
  declareAttacker,
  passPriority,
} from '../server/combat-rules.mjs'
import {
  activateLandAbility,
  castSpell,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { applyReplacementEffects, performStateBasedActions } from '../server/rules-state.mjs'

const cardsToCheck = [
  'Acorn Catapult',
  'Ark of Hunger',
  "Aetherflux Reservoir",
  "Aladdin's Ring",
  'Ankh of Mishra',
  "Angel's Feather",
  'Amulet of Kroog',
  "Al-abara's Carpet",
  'Barbed Wire',
  'Baton of Morale',
  'Black Vise',
  'Bullwhip',
  'Cursed Scroll',
  'Forcefield',
  'Blood Clock',
  'Bubble Matrix',
  'Bubbling Cauldron',
  'Braidwood Cup',
  'Caltrops',
  'Claws of Gix',
  'Conservator',
  'Consulate Turret',
  'Crystal Rod',
  "Dragon's Claw",
  'Dolmen Gate',
  'Dynavolt Tower',
  'Elixir of Immortality',
  'Copper Tablet',
  'Dingus Egg',
  'Dingus Staff',
  'Ebony Owl Netsuke',
  'Granite Shard',
  'Helm of Chatzuk',
  'Horn of Deafening',
  'Kry Shield',
  'Profane Memento',
  'Psychogenic Probe',
  'Purging Scythe',
  'Rakalite',
  'Tablet of the Guilds',
  'Vexing Arcanix',
  'Magnetic Mine',
  'Mask of Intolerance',
  'Mindcrank',
  "Misers' Cage",
  "Golem's Heart",
  'Ivory Crane Netsuke',
  'Ivory Tower',
  'Iron Maiden',
  "Lich's Tomb",
  'Jeweled Torque',
  "Kraken's Eye",
  'Navigator\'s Compass',
  'Panacea',
  'Pearl Shard',
  'Prism Ring',
  "Paupers' Cage",
  'Razor Pendulum',
  'Shield of the Ages',
  'Razortip Whip',
  'Rejuvenation Chamber',
  'Retributive Wand',
  'Scrapheap',
  'Scalding Tongs',
  'Scepter of Empires',
  'Soul Net',
  'Sunstone',
  'Skullcage',
  'Staff of the Flame Magus',
  'Staff of the Mind Magus',
  "Squee's Toy",
  'Tablet of Epityr',
  'The Rack',
  'The Chain Veil',
  'Throne of the God-Pharaoh',
  "Telim'Tor's Darts",
  'Thumbscrews',
  'Tower of Calamities',
  'Umbilicus',
  "Urza's Chalice",
  "Venser's Journal",
  'Wheel of Torture',
  'Well of Life',
  "Wurm's Tooth",
  'Zuran Orb',
]

async function loadCards(): Promise<any> {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cardsToCheck.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const results = database.exec(`
    SELECT id, name, type_line, mana_cost, oracle_text, keywords, card_faces, legalities
    FROM cards
    WHERE name IN (${escapedNames})
  `)
  const cards = new Map<string, any>()
  try {
    for (const row of results[0]?.values ?? []) {
      const [id, name, typeLine, manaCost, oracleText, keywords, cardFaces, legalities] = row
      if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
      cards.set(String(name), {
        id,
        name,
        type_line: typeLine,
        mana_cost: manaCost,
        oracle_text: oracleText,
        keywords: JSON.parse(String(keywords || '[]')),
        card_faces: JSON.parse(String(cardFaces || '[]')),
      })
    }
  } finally {
    database.close()
  }
  return cards
}

describe('Commander artifact life and damage activated abilities (part 2)', () => {
  it("supports Pearl Shard's alternative activation costs", async () => {
    const cards = await loadCards()
    const shard = cards.get('Pearl Shard')
    const abilities = getCardActivatedAbilityDefinition(shard)?.activatedAbilities
      ?.filter((candidate) => candidate.kind === 'ruleSequence'
        && candidate.instructions?.some((instruction) =>
          JSON.stringify(instruction).includes('"op":"preventDamage"')))

    expect(getCardSpellDefinition(shard)).not.toBeNull()
    expect(abilities).toHaveLength(2)
    expect(abilities?.map((ability) => ability.manaCost)).toEqual([
      { generic: 3 },
      { generic: 0, white: 1 },
    ])
    expect(abilities).toEqual(expect.arrayContaining([
      expect.objectContaining({
        tapCost: true,
        targetFilter: 'anyDamageTarget',
        instructions: [{ type: 'effectProgram', program: [{ op: 'preventDamage', chosenTarget: true, amount: 2 }] }],
      }),
    ]))

    for (const [abilityIndex, manaCounters] of [
      [0, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }],
      [1, { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }],
    ]) {
      const card = {
        ...shard,
        id: `pearl-shard-${abilityIndex}`,
        ownerSeatId: 1,
        rotation: 0,
      }
      const creature = {
        id: `pearl-shard-target-${abilityIndex}`,
        name: 'Test Creature',
        type_line: 'Creature',
        ownerSeatId: 2,
        controllerSeatId: 2,
      }
      const seats: any = [
        {
          id: 1,
          resumeToken: 'seat-1',
          lifeTotal: 40,
          manaCounters,
          battlefieldCards: [card],
          handCards: [],
          graveyardCards: [],
        },
        {
          id: 2,
          resumeToken: 'seat-2',
          lifeTotal: 40,
          manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
          battlefieldCards: [creature],
          handCards: [],
          graveyardCards: [],
        },
      ]
      const state: any = {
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

      expect(activateLandAbility(seats, state, 1, card.id, abilityIndex, creature.id).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      const replaced = applyReplacementEffects(seats, state, {
        type: 'damage',
        sourceCardId: 'test-source',
        targetCardId: creature.id,
        amount: 3,
      })
      expect(replaced.event.amount).toBe(1)
      expect(replaced.appliedEffectIds).toHaveLength(1)
    }
  })

  it('resolves an any-target prevention shield and applies it to player damage', async () => {
    const cards = await loadCards()
    const amulet = { ...cards.get('Amulet of Kroog'), ownerSeatId: 1, rotation: 0 }
    const seats: any = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
        battlefieldCards: [amulet],
        handCards: [],
        graveyardCards: [],
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        battlefieldCards: [],
        handCards: [],
        graveyardCards: [],
      },
    ]
    const state: any = {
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

    const activation = activateLandAbility(
      seats,
      state,
      1,
      amulet.id,
      0,
      undefined,
      undefined,
      2,
    )
    expect(activation).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const replaced = applyReplacementEffects(seats, state, {
      type: 'damage',
      targetSeatId: 2,
      amount: 3,
    })
    expect(replaced.event.amount).toBe(2)
    expect(replaced.appliedEffectIds).toHaveLength(1)
  })

  it("prevents the next damage to Squee's Toy's target creature", async () => {
    const cards = await loadCards()
    const toy = {
      ...cards.get("Squee's Toy"),
      id: 'squees-toy',
      ownerSeatId: 1,
      rotation: 0,
    }
    const creature = {
      id: 'target-creature',
      name: 'Test Creature',
      type_line: 'Creature',
      ownerSeatId: 2,
      controllerSeatId: 2,
    }
    const seats: any = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        battlefieldCards: [toy],
        handCards: [],
        graveyardCards: [],
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        battlefieldCards: [creature],
        handCards: [],
        graveyardCards: [],
      },
    ]
    const state: any = {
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

    expect(activateLandAbility(seats, state, 1, toy.id, 0, 'not-a-creature').ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, toy.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)

    const replaced = applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: 'test-source',
      targetCardId: creature.id,
      amount: 2,
    })
    expect(replaced.event.amount).toBe(1)
    expect(replaced.appliedEffectIds).toHaveLength(1)
  })

  it('restricts opponent-only artifact damage to an opponent', async () => {
    const cards = await loadCards()
    const ability = getCardActivatedAbilityDefinition(cards.get('Razortip Whip'))
      ?.activatedAbilities?.find((candidate) =>
        candidate.kind === 'ruleSequence'
        && candidate.instructions?.some((inst) =>
          inst.program?.some((step: { op?: string }) => step.op === 'dealDamage')))

    expect(ability?.targetController).toBe('opponent')
  })

  it('queues color-triggered life gain for the artifact controller', async () => {
    const cards = await loadCards()
    const feather = { ...cards.get("Angel's Feather"), ownerSeatId: 1 }
    const triggers = flatBattlefieldTriggers([{
      id: 1,
      battlefieldCards: [feather],
    }], [{
      type: 'spell-cast',
      seatId: 2,
      spellType: 'Instant',
      spellColors: ['white'],
    }], { turnNumber: 1 })

    expect(getCardSpellDefinition(feather)).not.toBeNull()
    expect(triggers).toContainEqual(expect.objectContaining({
      eventType: 'spell-cast',
      filterSpellColor: 'white',
      instructions: [optionalGainLifeProgram(1)],
    }))
  })

  it('queues an unconditionally triggered life gain when Navigator’s Compass enters', async () => {
    const cards = await loadCards()
    const compass = { ...cards.get("Navigator's Compass"), ownerSeatId: 1 }
    const triggers = flatBattlefieldTriggers([{
      id: 1,
      battlefieldCards: [compass],
    }], [{
      type: 'permanent-entered',
      cardId: compass.id,
      seatId: 1,
    }], { turnNumber: 1 })

    expect(getCardSpellDefinition(compass)).not.toBeNull()
    expect(triggers).toContainEqual(expect.objectContaining({
      eventType: 'permanent-entered',
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 3 })],
    }))
  })

  it('gives a land Navigator’s Compass targets the chosen basic land type in addition to its own', async () => {
    const cards = await loadCards()
    const compass = { ...cards.get("Navigator's Compass"), ownerSeatId: 1, rotation: 0 }
    const land = { id: 'compass-land', name: 'Test Land', type_line: 'Land — Forest', ownerSeatId: 1, rotation: 0,
      keywords: ['Indestructible'], colors: [], produced_mana: ['G'] }
    const seats: any = [{ id: 1, resumeToken: 'seat-1', lifeTotal: 20, battlefieldCards: [compass, land], mainDeck: [],
      handCards: [], graveyardCards: [], exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }]
    const state: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain', prioritySeatId: 1,
      passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility(seats, state, 1, compass.id, 0, land.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'Island' }).ok).toBe(true)
    const derived = deriveCardCharacteristics(land, state.continuousEffects, seats, state)
    // In addition: it stays a Forest and keeps its own abilities (305.7 does
    // not apply).
    expect(derived.typeLine).toMatch(/Forest/)
    expect(derived.typeLine).toMatch(/Island/)
    expect(derived.keywords).toContain('Indestructible')
  })

  it('models optional mana payment for a color-spell life-gain trigger', async () => {
    const cards = await loadCards()
    const rod = { ...cards.get('Crystal Rod'), ownerSeatId: 1 }
    const triggers = flatBattlefieldTriggers([{
      id: 1,
      battlefieldCards: [rod],
    }], [{
      type: 'spell-cast',
      seatId: 2,
      spellType: 'Instant',
      spellColors: ['blue'],
    }], { turnNumber: 1 })

    expect(getCardSpellDefinition(rod)).not.toBeNull()
    expect(triggers).toContainEqual(expect.objectContaining({
      eventType: 'spell-cast',
      instructions: [{"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player who may pay is no longer in the game."},{"do":"payCost","payer":"you","mana":{"generic":1},"prompt":"{source}: you may pay {1}.","then":[{"op":"gainLife","players":"you","amount":1}]}]}],
    }))
  })

  it('uses Jeweled Torque’s chosen color for optional life gain', async () => {
    const cards = await loadCards()
    const torque = {
      ...cards.get('Jeweled Torque'),
      ownerSeatId: 1,
      chosenManaColor: 'blue',
    }
    const seats: any = [
      { id: 1, resumeToken: 'seat-1', battlefieldCards: [torque] },
      { id: 2, resumeToken: 'seat-2', battlefieldCards: [] },
    ]

    expect(getCardSpellDefinition(torque)).toMatchObject({
      instructions: [entryChoice('chosenManaColor')],
    })
    for (const [color, expectedCount] of [['blue', 1], ['red', 0]]) {
      const state: any = {
        turnNumber: 1,
        activeSeatId: 2,
        prioritySeatId: 2,
        stack: [],
        continuousEffects: [],
      }
      expect(queueTriggeredAbilities(seats, state, [{
        type: 'spell-cast',
        seatId: 2,
        spellType: 'Instant',
        spellColors: [color],
      }], getBattlefieldTriggeredAbilities)).toBe(expectedCount)
      if (expectedCount === 1) {
        expect(state.stack.at(-1)?.instructions).toEqual([{"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player who may pay is no longer in the game."},{"do":"payCost","payer":"you","mana":{"generic":2},"prompt":"{source}: you may pay {2}.","then":[{"op":"gainLife","players":"you","amount":2}]}]}])
      }
    }
  })

  it('triggers Staff of the Flame Magus for its color spell and land events', async () => {
    const cards = await loadCards()
    const staff = { ...cards.get('Staff of the Flame Magus'), ownerSeatId: 1 }
    const seat = { id: 1, battlefieldCards: [staff] }
    const spellTriggers = flatBattlefieldTriggers([seat], [{
      type: 'spell-cast',
      seatId: 1,
      spellType: 'Sorcery',
      spellColors: ['red'],
    }], { turnNumber: 1 })
    const landTriggers = flatBattlefieldTriggers([seat], [{
      type: 'permanent-entered',
      cardId: 'mountain',
      seatId: 1,
      typeLine: 'Basic Land — Mountain',
    }], { turnNumber: 1 })

    expect(getCardSpellDefinition(staff)).not.toBeNull()
    expect(spellTriggers).toContainEqual(expect.objectContaining({
      eventType: 'spell-cast',
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })],
    }))
    expect(landTriggers).toContainEqual(expect.objectContaining({
      eventType: 'permanent-entered',
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })],
    }))
  })

  it('triggers Staff of the Mind Magus for blue spells and Island entries', async () => {
    const cards = await loadCards()
    const staff = { ...cards.get('Staff of the Mind Magus'), ownerSeatId: 1 }
    const seat = { id: 1, battlefieldCards: [staff] }
    const spellTriggers = flatBattlefieldTriggers([seat], [{
      type: 'spell-cast',
      seatId: 1,
      spellType: 'Sorcery',
      spellColors: ['blue'],
    }], { turnNumber: 1 })
    const landTriggers = flatBattlefieldTriggers([seat], [{
      type: 'permanent-entered',
      cardId: 'island',
      seatId: 1,
      typeLine: 'Basic Land — Island',
    }], { turnNumber: 1 })

    expect(getCardSpellDefinition(staff)).not.toBeNull()
    expect(spellTriggers).toContainEqual(expect.objectContaining({
      eventType: 'spell-cast',
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })],
    }))
    expect(landTriggers).toContainEqual(expect.objectContaining({
      eventType: 'permanent-entered',
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })],
    }))
  })

  it('queues artifact-spell and graveyard life-gain triggers', async () => {
    const cards = await loadCards()
    const cases = [
      {
        name: "Golem's Heart",
        event: { type: 'spell-cast', seatId: 2, spellType: 'Artifact' },
        instructions: [optionalGainLifeProgram(1)],
      },
      {
        name: "Urza's Chalice",
        event: { type: 'spell-cast', seatId: 2, spellType: 'Artifact' },
        instructions: [{"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player who may pay is no longer in the game."},{"do":"payCost","payer":"you","mana":{"generic":1},"prompt":"{source}: you may pay {1}.","then":[{"op":"gainLife","players":"you","amount":1}]}]}],
      },
      {
        name: 'Soul Net',
        event: { type: 'creature-died', seatId: 2 },
        instructions: [{"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player who may pay is no longer in the game."},{"do":"payCost","payer":"you","mana":{"generic":1},"prompt":"{source}: you may pay {1}.","then":[{"op":"gainLife","players":"you","amount":1}]}]}],
      },
      {
        name: 'Scrapheap',
        event: {
          type: 'permanent-destroyed',
          seatId: 2,
          ownerSeatId: 1,
          typeLine: 'Artifact',
          destination: 'graveyard',
        },
        instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })],
      },
      {
        name: 'Tablet of Epityr',
        event: {
          type: 'permanent-sacrificed',
          seatId: 1,
          ownerSeatId: 1,
          typeLine: 'Artifact',
          destination: 'graveyard',
        },
        instructions: [{"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player who may pay is no longer in the game."},{"do":"payCost","payer":"you","mana":{"generic":1},"prompt":"{source}: you may pay {1}.","then":[{"op":"gainLife","players":"you","amount":1}]}]}],
      },
    ]

    for (const item of cases) {
      const card = { ...cards.get(item.name), ownerSeatId: 1 }
      const triggers = flatBattlefieldTriggers([{
        id: 1,
        battlefieldCards: [card],
      }], [item.event], { turnNumber: 1 })

      expect(getCardSpellDefinition(card), item.name).not.toBeNull()
      expect(triggers, item.name).toContainEqual(expect.objectContaining({
        eventType: item.event.type,
        instructions: item.instructions,
      }))
    }
  })

  it('queues fixed damage triggers for lands, attackers, upkeep, and deaths', async () => {
    const cards = await loadCards()
    const attacker = { id: 'attacker' }
    const cases = [
      {
        name: 'Ankh of Mishra',
        event: {
          type: 'permanent-entered',
          cardId: 'land',
          seatId: 2,
          typeLine: 'Basic Land — Mountain',
        },
        instructions: [{
          type: 'dealDamage',
          sourceCardId: 'sourceCard',
          targetSeatId: 'eventSeat',
          amount: 2,
        }],
      },
      {
        name: 'Caltrops',
        event: { type: 'creature-attacks', cardId: attacker.id, seatId: 2 },
        instructions: [{
          type: 'dealDamage',
          sourceCardId: 'sourceCard',
          targetCardId: 'eventCard',
          amount: 1,
        }],
      },
      {
        name: 'Copper Tablet',
        event: { type: 'upkeep-begins', seatId: 2 },
        instructions: [{
          type: 'dealDamage',
          sourceCardId: 'sourceCard',
          targetSeatId: 'eventSeat',
          amount: 1,
        }],
      },
      {
        name: 'Iron Maiden',
        event: { type: 'upkeep-begins', seatId: 2 },
        instructions: [{
          type: 'dealDamage',
          sourceCardId: 'sourceCard',
          targetSeatId: 'eventSeat',
          amount: { kind: 'handSizeAbove', threshold: 4 },
        }],
      },
      {
        name: "Paupers' Cage",
        handSize: 2,
        event: { type: 'upkeep-begins', seatId: 2 },
        instructions: [{
          type: 'dealDamage',
          sourceCardId: 'sourceCard',
          targetSeatId: 'eventSeat',
          amount: 2,
        }],
      },
      {
        name: "Misers' Cage",
        handSize: 5,
        event: { type: 'upkeep-begins', seatId: 2 },
        instructions: [{
          type: 'dealDamage',
          sourceCardId: 'sourceCard',
          targetSeatId: 'eventSeat',
          amount: 2,
        }],
      },
      {
        name: 'Dingus Egg',
        event: {
          type: 'permanent-destroyed',
          seatId: 2,
          typeLine: 'Land',
          destination: 'graveyard',
        },
        instructions: [{
          type: 'dealDamage',
          sourceCardId: 'sourceCard',
          targetSeatId: 'eventSeat',
          amount: 2,
        }],
      },
      {
        name: 'Dingus Staff',
        event: { type: 'creature-died', seatId: 2 },
        instructions: [{
          type: 'dealDamage',
          sourceCardId: 'sourceCard',
          targetSeatId: 'eventSeat',
          amount: 2,
        }],
      },
    ]

    for (const item of cases) {
      const card = { ...cards.get(item.name), ownerSeatId: 1 }
      const seats: any = [
        { id: 1, resumeToken: 'seat-1', battlefieldCards: [card], lifeTotal: 40, handCards: [] },
        {
          id: 2,
          resumeToken: 'seat-2',
          battlefieldCards: [],
          lifeTotal: 40,
          handCards: Array.from(
            { length: item.handSize ?? 0 },
            (_, index) => ({ id: `${item.name}-${index}` }),
          ),
        },
      ]
      const state: any = {
        activeSeatId: 1,
        turnNumber: 1,
        continuousEffects: [],
        stack: [],
      }
      const queued = queueTriggeredAbilities(
        seats,
        state,
        [item.event],
        getBattlefieldTriggeredAbilities,
      )

      expect(getCardSpellDefinition(card), item.name).not.toBeNull()
      expect(queued, item.name).toBe(1)
      expect(state.stack.at(-1)).toMatchObject({
        sourceCardId: card.id,
        instructions: item.instructions.map((instruction) =>
          legacy(item.name === 'Caltrops'
            ? { ...instruction, sourceCardId: card.id, targetCardId: item.event.cardId }
            : { ...instruction, sourceCardId: card.id, targetSeatId: item.event.seatId })),
      })
    }

    const owl = { ...cards.get('Ebony Owl Netsuke'), ownerSeatId: 1 }
    const seats: any = [
      { id: 1, resumeToken: 'seat-1', battlefieldCards: [owl], lifeTotal: 40, handCards: [] },
      { id: 2, resumeToken: 'seat-2', battlefieldCards: [], lifeTotal: 40, handCards: Array(7).fill({}) },
    ]
    const state: any = {
      activeSeatId: 2,
      turnNumber: 1,
      continuousEffects: [],
      stack: [],
    }
    const upkeep = { type: 'upkeep-begins', seatId: 2 }
    const queued = queueTriggeredAbilities(
      seats,
      state,
      [upkeep],
      getBattlefieldTriggeredAbilities,
    )
    expect(getCardSpellDefinition(owl)).not.toBeNull()
    expect(queued).toBe(1)
    expect(state.stack.at(-1)).toMatchObject({
      sourceCardId: owl.id,
      instructions: [legacy({
        type: 'dealDamage',
        sourceCardId: owl.id,
        targetSeatId: 2,
        amount: 4,
      })],
    })
    const shortHandSeats = [
      seats[0],
      { ...seats[1], handCards: Array(6).fill({}) },
    ]
    const shortHandState = { ...state, stack: [] }
    expect(queueTriggeredAbilities(
      shortHandSeats,
      shortHandState,
      [upkeep],
      getBattlefieldTriggeredAbilities,
    )).toBe(0)
  })

  it('skips Skullcage upkeep damage at its two exempt hand sizes', async () => {
    const cards = await loadCards()
    const skullcage = { ...cards.get('Skullcage'), ownerSeatId: 1 }
    const seats: any = [
      { id: 1, resumeToken: 'seat-1', lifeTotal: 40, battlefieldCards: [skullcage], handCards: [] },
      { id: 2, resumeToken: 'seat-2', lifeTotal: 40, battlefieldCards: [], handCards: Array(3).fill({}) },
    ]
    const state: any = {
      activeSeatId: 2,
      turnNumber: 1,
      continuousEffects: [],
      stack: [],
    }
    const upkeep = { type: 'upkeep-begins', seatId: 2 }

    expect(getCardSpellDefinition(skullcage)).not.toBeNull()
    expect(queueTriggeredAbilities(seats, state, [upkeep], getBattlefieldTriggeredAbilities)).toBe(0)
    seats[1].handCards = Array(4).fill({})
    expect(queueTriggeredAbilities(seats, state, [upkeep], getBattlefieldTriggeredAbilities)).toBe(0)
    seats[1].handCards = Array(5).fill({})
    expect(queueTriggeredAbilities(seats, state, [upkeep], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(38)
  })

  it('gates Thumbscrews and Scalding Tongs upkeep damage and chooses an opponent target', async () => {
    const cards = await loadCards()
    const cases = [
      { name: 'Thumbscrews', handSize: 5, otherHandSize: 4 },
      { name: 'Scalding Tongs', handSize: 3, otherHandSize: 4 },
    ]

    for (const [index, item] of cases.entries()) {
      const source = { ...cards.get(item.name), ownerSeatId: 1 }
      const planeswalker = {
        id: `opponent-planeswalker-${index}`,
        name: 'Opponent Planeswalker',
        type_line: 'Planeswalker — Jace',
        ownerSeatId: 3,
        loyalty: 3,
        keywords: [],
        card_faces: [],
      }
      const seats: any = [
        {
          id: 1,
          resumeToken: 'seat-1',
          lifeTotal: 40,
          battlefieldCards: [source],
          handCards: Array.from({ length: item.handSize }, (_, cardIndex) => ({
            id: `controller-card-${index}-${cardIndex}`,
          })),
        },
        { id: 2, resumeToken: 'seat-2', lifeTotal: 40, battlefieldCards: [], handCards: [] },
        {
          id: 3,
          resumeToken: 'seat-3',
          lifeTotal: 40,
          battlefieldCards: [planeswalker],
          handCards: [],
        },
      ]
      const state: any = {
        activeSeatId: 1,
        turnNumber: 1,
        continuousEffects: [],
        stack: [],
      }

      expect(getCardSpellDefinition(source), item.name).not.toBeNull()
      expect(queueTriggeredAbilities(seats, state, [{
        type: 'upkeep-begins',
        seatId: 1,
      }], getBattlefieldTriggeredAbilities), item.name).toBe(1)
      expect(triggerTargetView(state)).toMatchObject({
        kind: 'triggerTarget',
        targetKind: 'playerOrPlaneswalker',
        candidateSeatIds: [2, 3],
        candidateCards: [{ id: planeswalker.id, seatId: 3 }],
      })
      expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 1 }).ok).toBe(false)
      expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 2 }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[1].lifeTotal).toBe(39)

      seats[0].handCards = Array.from({ length: item.otherHandSize }, (_, cardIndex) => ({
        id: `changed-controller-card-${index}-${cardIndex}`,
      }))
      expect(queueTriggeredAbilities(seats, state, [{
        type: 'upkeep-begins',
        seatId: 1,
      }], getBattlefieldTriggeredAbilities), item.name).toBe(0)
    }
  })

  it('makes each opponent lose life for creatures tapped at Throne of the God-Pharaoh resolution', async () => {
    const cards = await loadCards()
    const throne = { ...cards.get('Throne of the God-Pharaoh'), ownerSeatId: 1 }
    const tappedCreature = {
      id: 'already-tapped-creature',
      type_line: 'Creature — Soldier',
      power: '2',
      toughness: '2',
      rotation: 90,
      keywords: [],
      card_faces: [],
    }
    const creatureTappedAfterTrigger = {
      ...tappedCreature,
      id: 'later-tapped-creature',
      rotation: 0,
    }
    const tappedLand = {
      id: 'tapped-land',
      type_line: 'Basic Land — Plains',
      rotation: 90,
      keywords: [],
      card_faces: [],
    }
    const seats: any = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        battlefieldCards: [throne, tappedCreature, creatureTappedAfterTrigger, tappedLand],
        handCards: [],
        graveyardCards: [],
      },
      { id: 2, resumeToken: 'seat-2', lifeTotal: 40, battlefieldCards: [], handCards: [] },
      { id: 3, resumeToken: 'seat-3', lifeTotal: 40, battlefieldCards: [], handCards: [] },
    ]
    const state: any = {
      activeSeatId: 1,
      turnNumber: 1,
      continuousEffects: [],
      replacementEffects: [],
      stack: [],
    }

    expect(getCardSpellDefinition(throne)).not.toBeNull()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'end-step-begins',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    seats[0].battlefieldCards[2].rotation = 90
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(40)
    expect(seats[1].lifeTotal).toBe(38)
    expect(seats[2].lifeTotal).toBe(38)
  })

  it('resolves Ankh of Mishra damage against the player who controls the entering land', async () => {
    const cards = await loadCards()
    const ankh = { ...cards.get('Ankh of Mishra'), ownerSeatId: 1, rotation: 0 }
    const seats: any = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        battlefieldCards: [ankh],
        handCards: [],
        graveyardCards: [],
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        lifeTotal: 40,
        battlefieldCards: [],
        handCards: [],
        graveyardCards: [],
      },
    ]
    const state: any = {
      turnNumber: 1,
      activeSeatId: 2,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: 'mountain',
      seatId: 2,
      typeLine: 'Basic Land — Mountain',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(40)
    expect(seats[1].lifeTotal).toBe(38)
  })

  it('chooses an opponent for Black Vise and resolves dynamic upkeep damage', async () => {
    const cards = await loadCards()
    const vise = { ...cards.get('Black Vise'), ownerSeatId: 1 }
    const seats: any = [1, 2, 3].map((id) => ({
      id,
      resumeToken: `seat-${id}`,
      lifeTotal: 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      battlefieldCards: [],
      handCards: [],
      graveyardCards: [],
    }))
    vise.id = 'black-vise'
    seats[0].handCards.push(vise)
    seats[0].manaCounters.colorless = 1
    seats[2].handCards = Array.from({ length: 7 }, (_, index) => ({ id: `opponent-card-${index}` }))
    const state: any = {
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

    expect(getCardSpellDefinition(vise)).not.toBeNull()
    expect(castSpell(seats, state, 1, vise.id, getCardSpellDefinition(vise)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'choosePlayer', options: [expect.objectContaining({ seatId: 2 }),
        expect.objectContaining({ seatId: 3 })] },
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 1 }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 3 }).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: vise.id,
      chosenOpponentSeatId: 3,
    }))

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'upkeep-begins',
      seatId: 3,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[2].lifeTotal).toBe(37)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'upkeep-begins',
      seatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(0)
  })

  it('resolves hand-size upkeep damage formulas for chosen-player and each-opponent artifacts', async () => {
    const cards = await loadCards()
    const cases = [
      { name: 'Black Vise', handSize: 7, damage: 3 },
      { name: 'Black Vise', handSize: 4, damage: 0 },
      { name: 'The Rack', handSize: 1, damage: 2 },
      { name: 'The Rack', handSize: 3, damage: 0 },
      { name: 'Iron Maiden', handSize: 6, damage: 2 },
      { name: 'Iron Maiden', handSize: 4, damage: 0 },
      { name: 'Wheel of Torture', handSize: 0, damage: 3 },
      { name: 'Wheel of Torture', handSize: 3, damage: 0 },
    ]

    for (const [index, item] of cases.entries()) {
      const card = {
        ...cards.get(item.name),
        ownerSeatId: 1,
        chosenOpponentSeatId: 2,
      }
      const seats: any = [
        {
          id: 1,
          resumeToken: 'seat-1',
          lifeTotal: 40,
          battlefieldCards: [card],
          handCards: [],
          graveyardCards: [],
        },
        {
          id: 2,
          resumeToken: 'seat-2',
          lifeTotal: 40,
          battlefieldCards: [],
          handCards: Array.from({ length: item.handSize }, (_, cardIndex) => ({
            id: `${index}-${cardIndex}`,
          })),
          graveyardCards: [],
        },
        {
          id: 3,
          resumeToken: 'seat-3',
          lifeTotal: 40,
          battlefieldCards: [],
          handCards: Array.from({ length: item.handSize }, (_, cardIndex) => ({
            id: `other-${index}-${cardIndex}`,
          })),
          graveyardCards: [],
        },
      ]
      const state: any = {
        activeSeatId: 2,
        turnNumber: 1,
        continuousEffects: [],
        replacementEffects: [],
        stack: [],
      }

      expect(getCardSpellDefinition(card), item.name).not.toBeNull()
      if (item.name === 'Black Vise' || item.name === 'The Rack') {
        expect(getCardSpellDefinition(card)?.instructions).toContainEqual(entryChoice('chosenOpponentSeatId'))
      }
      expect(queueTriggeredAbilities(seats, state, [{
        type: 'upkeep-begins',
        seatId: 2,
      }], getBattlefieldTriggeredAbilities), item.name).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok, item.name)
        .toBe(true)
      expect(seats[1].lifeTotal, item.name).toBe(40 - item.damage)
      expect(queueTriggeredAbilities(seats, state, [{
        type: 'upkeep-begins',
        seatId: 1,
      }], getBattlefieldTriggeredAbilities), item.name).toBe(0)
      expect(queueTriggeredAbilities(seats, state, [{
        type: 'upkeep-begins',
        seatId: 3,
      }], getBattlefieldTriggeredAbilities), item.name)
        .toBe(['Wheel of Torture', 'Iron Maiden'].includes(item.name) ? 1 : 0)
      if (['Wheel of Torture', 'Iron Maiden'].includes(item.name)) {
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
        expect(seats[2].lifeTotal, item.name).toBe(40 - item.damage)
      }
    }
  })

  it('checks Mask of Intolerance for four basic land types among the upkeep player’s lands', async () => {
    const cards = await loadCards()
    const mask = { ...cards.get('Mask of Intolerance'), id: 'mask-of-intolerance', ownerSeatId: 1 }
    const landTypes = ['Plains', 'Island', 'Swamp', 'Mountain']
    const seats: any = [
      { id: 1, resumeToken: 'seat-1', lifeTotal: 40, battlefieldCards: [mask], handCards: [] },
      {
        id: 2,
        resumeToken: 'seat-2',
        lifeTotal: 40,
        battlefieldCards: landTypes.map((subtype, index) => ({
          id: `basic-${index}`,
          name: subtype,
          type_line: `Basic Land — ${subtype}`,
          ownerSeatId: 2,
        })),
        handCards: [],
      },
      {
        id: 3,
        resumeToken: 'seat-3',
        lifeTotal: 40,
        battlefieldCards: landTypes.slice(0, 3).map((subtype, index) => ({
          id: `other-basic-${index}`,
          name: subtype,
          type_line: `Basic Land — ${subtype}`,
          ownerSeatId: 3,
        })),
        handCards: [],
      },
    ]
    const state: any = {
      activeSeatId: 2,
      turnNumber: 1,
      continuousEffects: [],
      replacementEffects: [],
      stack: [],
    }

    expect(getCardSpellDefinition(mask)).not.toBeNull()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'upkeep-begins',
      seatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(37)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'upkeep-begins',
      seatId: 3,
    }], getBattlefieldTriggeredAbilities)).toBe(0)
  })

  it('handles artifact graveyard damage, life-loss milling, and low-life end steps', async () => {
    const cards = await loadCards()
    const testTrigger = (name: string, event: Record<string, unknown>, targetLife = 40) => {
      const card = { ...cards.get(name), ownerSeatId: 1 }
      const seats: any = [
        { id: 1, resumeToken: 'seat-1', lifeTotal: 40, battlefieldCards: [card], handCards: [] },
        { id: 2, resumeToken: 'seat-2', lifeTotal: targetLife, battlefieldCards: [], handCards: [] },
      ]
      const state: any = {
        activeSeatId: 2,
        turnNumber: 1,
        continuousEffects: [],
        stack: [],
      }
      const count = queueTriggeredAbilities(
        seats,
        state,
        [event],
        getBattlefieldTriggeredAbilities,
      )
      return { card, count, state }
    }

    const mine = testTrigger('Magnetic Mine', {
      type: 'permanent-destroyed',
      seatId: 2,
      typeLine: 'Artifact',
      destination: 'graveyard',
    })
    expect(getCardSpellDefinition(mine.card)).not.toBeNull()
    expect(mine.count).toBe(1)
    expect(mine.state.stack.at(-1)?.instructions).toMatchObject([legacy({
      type: 'dealDamage',
      sourceCardId: mine.card.id,
      targetSeatId: 2,
      amount: 2,
    })])

    const crank = testTrigger('Mindcrank', {
      type: 'life-changed',
      seatId: 2,
      delta: -3,
    })
    expect(getCardSpellDefinition(crank.card)).not.toBeNull()
    expect(crank.count).toBe(1)
    // The life-loss player mills cards equal to the life lost.
    expect(crank.state.stack.at(-1)?.instructions).toMatchObject([{
      type: 'effectProgram', eventSeatId: 2, count: 3,
      program: expect.arrayContaining([expect.objectContaining({ op: 'mill' })]),
    }])
    expect(testTrigger('Mindcrank', {
      type: 'life-changed',
      seatId: 2,
      delta: 3,
    }).count).toBe(0)

    const pendulum = testTrigger('Razor Pendulum', {
      type: 'end-step-begins',
      seatId: 2,
    }, 5)
    expect(getCardSpellDefinition(pendulum.card)).not.toBeNull()
    expect(pendulum.count).toBe(1)
    expect(pendulum.state.stack.at(-1)?.instructions).toMatchObject([legacy({
      type: 'dealDamage',
      targetSeatId: 2,
      amount: 2,
    })])
    expect(testTrigger('Razor Pendulum', {
      type: 'end-step-begins',
      seatId: 2,
    }, 6).count).toBe(0)
  })

  it('compiles upkeep and end-step life gain from hand size and land status', async () => {
    const cards = await loadCards()
    const cases = [
      {
        name: 'Ivory Crane Netsuke',
        event: { type: 'upkeep-begins', seatId: 1 },
        instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 4 })],
      },
      {
        name: 'Ivory Tower',
        event: { type: 'upkeep-begins', seatId: 1 },
        instructions: [{ type: 'effectProgram', program: [{ op: 'gainLife', players: 'you',
          amount: { atLeast: 0, of: { minus: [{ handSize: 'you' }, 4] } } }] }],
      },
      {
        name: "Venser's Journal",
        event: { type: 'upkeep-begins', seatId: 1 },
        instructions: [{ type: 'effectProgram', program: [{ op: 'gainLife', players: 'you',
          amount: { atLeast: 0, of: { minus: [{ handSize: 'you' }, 0] } } }] }],
      },
      {
        name: 'Well of Life',
        event: { type: 'end-step-begins', seatId: 1 },
        instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 2 })],
      },
    ]

    for (const item of cases) {
      const card = { ...cards.get(item.name), ownerSeatId: 1 }
      const triggers = flatBattlefieldTriggers([{
        id: 1,
        battlefieldCards: [card],
      }], [item.event], { turnNumber: 1 })

      expect(getCardSpellDefinition(card), item.name).not.toBeNull()
      expect(triggers, item.name).toContainEqual(expect.objectContaining({
        eventType: item.event.type,
        instructions: item.instructions,
      }))
    }
  })

  it('resolves Blood Clock and Umbilicus upkeep payment and permanent-return choices', async () => {
    const cards = await loadCards()
    for (const [index, name] of ['Blood Clock', 'Umbilicus'].entries()) {
      const artifact = { ...cards.get(name), id: `upkeep-artifact-${index}`, ownerSeatId: 1 }
      const borrowedPermanent = {
        id: `borrowed-permanent-${index}`,
        name: 'Borrowed Relic',
        type_line: 'Artifact',
        ownerSeatId: 3,
      }
      const seats: any = [
        {
          id: 1,
          resumeToken: 'seat-1',
          lifeTotal: 40,
          battlefieldCards: [artifact],
          handCards: [],
          mainDeck: [],
        },
        {
          id: 2,
          resumeToken: 'seat-2',
          lifeTotal: 40,
          battlefieldCards: [borrowedPermanent],
          handCards: [],
          mainDeck: [],
        },
        {
          id: 3,
          resumeToken: 'seat-3',
          lifeTotal: 40,
          battlefieldCards: [],
          handCards: [],
          mainDeck: [],
        },
      ]
      const state: any = {
        activeSeatId: 2,
        turnNumber: 1,
        continuousEffects: [],
        replacementEffects: [],
        stack: [],
      }

      expect(getCardSpellDefinition(artifact), name).not.toBeNull()
      expect(queueTriggeredAbilities(seats, state, [{
        type: 'upkeep-begins',
        seatId: 2,
      }], getBattlefieldTriggeredAbilities), name).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok, name)
        .toBe(true)
      expect(state.pendingKeywordChoice).toMatchObject({
        chooserSeatId: 2,
        decision: { options: [{ value: 'pay' }, { value: borrowedPermanent.id }] },
      })
      expect(resolvePendingKeywordChoice(seats, state, 2, { value: 'pay' }).ok, name)
        .toBe(true)
      expect(seats[1].lifeTotal, name).toBe(38)
      expect(seats[1].battlefieldCards).toContain(borrowedPermanent)

      expect(queueTriggeredAbilities(seats, state, [{
        type: 'upkeep-begins',
        seatId: 2,
      }], getBattlefieldTriggeredAbilities), name).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok, name)
        .toBe(true)
      expect(resolvePendingKeywordChoice(
        seats,
        state,
        2,
        { value: borrowedPermanent.id },
      ).ok, name).toBe(true)
      expect(seats[1].battlefieldCards).not.toContain(borrowedPermanent)
      expect(seats[2].handCards).toContain(borrowedPermanent)
      expect(seats[1].handCards).not.toContain(borrowedPermanent)
    }
  })

  it('forces permanent return when upkeep player cannot pay and does nothing without permanents', async () => {
    const cards = await loadCards()
    const artifact = { ...cards.get('Umbilicus'), id: 'umbilicus-edge', ownerSeatId: 1 }
    const permanent = {
      id: 'only-permanent',
      name: 'Only Permanent',
      type_line: 'Creature',
      ownerSeatId: 2,
    }
    const seats: any = [
      { id: 1, resumeToken: 'seat-1', lifeTotal: 40, battlefieldCards: [artifact], handCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'seat-2', lifeTotal: 1, battlefieldCards: [permanent,
        { id: 'other-permanent', name: 'Other Permanent', type_line: 'Artifact', ownerSeatId: 2 }],
      handCards: [], mainDeck: [] },
    ]
    const state: any = {
      activeSeatId: 2,
      turnNumber: 1,
      continuousEffects: [],
      replacementEffects: [],
      stack: [],
    }

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'upkeep-begins',
      seatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    // Paying is not offered when the player cannot pay.
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value))
      .toEqual([permanent.id, 'other-permanent'])
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: 'pay' }).ok).toBe(false)
    expect(seats[1].lifeTotal).toBe(1)
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: permanent.id }).ok).toBe(true)
    expect(seats[1].handCards).toContain(permanent)

    seats[1].lifeTotal = 1
    seats[1].battlefieldCards = []
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'upkeep-begins',
      seatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice).toBeNull()
    expect(seats[1].lifeTotal).toBe(1)
  })

  it('makes a returned token cease to exist instead of entering its owner’s hand', async () => {
    const cards = await loadCards()
    const artifact = { ...cards.get('Blood Clock'), id: 'blood-clock-token', ownerSeatId: 1 }
    const token = {
      id: 'return-token',
      name: 'Soldier',
      type_line: 'Token Creature — Soldier',
      ownerSeatId: 2,
      isToken: true,
    }
    const seats: any = [
      { id: 1, resumeToken: 'seat-1', lifeTotal: 40, battlefieldCards: [artifact], handCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'seat-2', lifeTotal: 40, battlefieldCards: [token], handCards: [], mainDeck: [] },
    ]
    const state: any = {
      activeSeatId: 2,
      turnNumber: 1,
      continuousEffects: [],
      replacementEffects: [],
      stack: [],
    }

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'upkeep-begins',
      seatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: token.id }).ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContain(token)
    expect(seats[1].handCards).not.toContain(token)
  })

  it("keeps Lich's Tomb from preventing life-total loss and triggers a matching sacrifice", async () => {
    const cards = await loadCards()
    const tomb = { ...cards.get("Lich's Tomb"), id: 'lichs-tomb', ownerSeatId: 1 }
    const permanents = ['permanent-1', 'permanent-2', 'permanent-3'].map((id) => ({
      id,
      name: id,
      type_line: 'Artifact',
      ownerSeatId: 1,
    }))
    const seats: any = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 37,
        battlefieldCards: [tomb, ...permanents],
        handCards: [],
        mainDeck: [],
        graveyardCards: [],
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        lifeTotal: 40,
        battlefieldCards: [],
        handCards: [],
        mainDeck: [],
        graveyardCards: [],
      },
    ]
    const state: any = {
      activeSeatId: 1,
      turnNumber: 1,
      continuousEffects: [],
      replacementEffects: [],
      stack: [],
    }

    expect(getCardSpellDefinition(tomb)).not.toBeNull()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'life-changed',
      seatId: 1,
      delta: -3,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.stack.at(-1)?.instructions).toEqual([expect.objectContaining({ type: 'effectProgram', amount: 3 })])
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseObjects', min: 3, max: 3 },
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, {
      values: permanents.map((card) => card.id),
    }).ok).toBe(true)
    expect(seats[0].battlefieldCards).toEqual([tomb])

    seats[0].lifeTotal = 0
    const stateBasedActions = performStateBasedActions(seats, state)
    expect(stateBasedActions.eliminatedSeatIds).not.toContain(1)
    expect(seats[0].isEliminated).not.toBe(true)

    seats[0].poisonCounters = 10
    const poisonLoss = performStateBasedActions(seats, state)
    expect(poisonLoss.eliminatedSeatIds).toContain(1)
  })

  it('resolves Cursed Scroll against a randomly revealed card and any target', async () => {
    const cards = await loadCards()
    const scroll = { ...cards.get('Cursed Scroll'), ownerSeatId: 1, rotation: 0 }
    const seats: any = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 },
        battlefieldCards: [scroll],
        handCards: [{ id: 'revealed-card', name: 'Named Card' }],
        graveyardCards: [],
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        battlefieldCards: [],
        handCards: [],
        graveyardCards: [],
      },
    ]
    const state: any = {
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

    expect(getCardSpellDefinition(scroll)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(scroll)?.activatedAbilities?.[0])
      .toMatchObject({ manaCost: { generic: 3 }, tapCost: true, targetFilter: 'anyDamageTarget' })
    expect(activateLandAbility(seats, state, 1, scroll.id, 0, undefined, undefined, 2).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseName')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'named card' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[1].lifeTotal).toBe(38)
  })

  it('resolves Vexing Arcanix and triggers Profane Memento for its creature card', async () => {
    const cards = await loadCards()
    const arcanix = { ...cards.get('Vexing Arcanix'), ownerSeatId: 1, rotation: 0 }
    const memento = { ...cards.get('Profane Memento'), ownerSeatId: 1 }
    const revealedCreature = {
      id: 'arcanix-revealed-creature',
      name: 'Hidden Bear',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '2',
      ownerSeatId: 2,
    }
    const seats: any = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 },
        battlefieldCards: [arcanix, memento],
        handCards: [],
        graveyardCards: [],
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        battlefieldCards: [],
        handCards: [],
        graveyardCards: [],
        mainDeck: [revealedCreature],
      },
    ]
    const state: any = {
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

    expect(getCardSpellDefinition(arcanix)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(arcanix)?.activatedAbilities?.[0])
      .toMatchObject({ manaCost: { generic: 3 }, tapCost: true, targetKind: 'player' })
    expect(activateLandAbility(seats, state, 1, arcanix.id, 0, undefined, undefined, 2).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 2, decision: { type: 'chooseName' } })
    expect(resolvePendingKeywordChoice(
      seats,
      state,
      2,
      { value: 'Different Card' },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(seats[1].mainDeck).toHaveLength(0)
    expect(seats[1].graveyardCards).toContain(revealedCreature)
    expect(seats[1].lifeTotal).toBe(38)
    // Profane Memento's trigger for the creature card is on the stack.
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)
  })

  it('puts Vexing Arcanix’s matching top card into its target’s hand', async () => {
    const cards = await loadCards()
    const arcanix = { ...cards.get('Vexing Arcanix'), ownerSeatId: 1, rotation: 0 }
    const revealed = {
      id: 'arcanix-matching-card',
      name: 'Named Card',
      type_line: 'Instant',
      ownerSeatId: 2,
    }
    const seats: any = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 },
        battlefieldCards: [arcanix],
        handCards: [],
        graveyardCards: [],
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        battlefieldCards: [],
        handCards: [],
        graveyardCards: [],
        mainDeck: [revealed],
      },
    ]
    const state: any = {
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

    expect(activateLandAbility(seats, state, 1, arcanix.id, 0, undefined, undefined, 2).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).pendingKeywordChoice)
      .toBe(true)
    expect(resolvePendingKeywordChoice(
      seats,
      state,
      2,
      { value: 'Named Card' },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(seats[1].handCards).toContain(revealed)
    expect(seats[1].handCount).toBe(1)
    expect(seats[1].mainDeck).toHaveLength(0)
    expect(seats[1].deckCount).toBe(0)
    expect(state.stack).toHaveLength(0)
  })

  it('lets Forcefield prevent all but one damage from a chosen unblocked attacker', async () => {
    const cards = await loadCards()
    const forcefield = { ...cards.get('Forcefield'), ownerSeatId: 1 }
    const attacker = {
      id: 'forcefield-attacker',
      name: 'Attacker',
      type_line: 'Creature — Bear',
      power: '5',
      toughness: '5',
      ownerSeatId: 2,
    }
    const seats: any = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 },
        battlefieldCards: [forcefield],
        handCards: [],
        graveyardCards: [],
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        battlefieldCards: [attacker],
        handCards: [],
        graveyardCards: [],
      },
    ]
    const state: any = {
      turnNumber: 1,
      activeSeatId: 2,
      rulesEnabled: true,
      step: 'combatDamage',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      attackers: [{ cardId: attacker.id, defenderSeatId: 1 }],
      blockers: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }

    expect(getCardSpellDefinition(forcefield)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(forcefield)?.activatedAbilities?.[0])
      .toMatchObject({ manaCost: { generic: 1 }, tapCost: false })
    expect(activateLandAbility(seats, state, 1, forcefield.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    // The only unblocked attacker is chosen without a prompt.
    expect(state.pendingKeywordChoice ?? null).toBeNull()
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: attacker.id,
      targetSeatId: 1,
      amount: 5,
      combatDamage: true,
    }).event.amount).toBe(1)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: attacker.id,
      targetSeatId: 1,
      amount: 5,
      combatDamage: true,
    }).event.amount).toBe(5)
  })

  it('lets Purging Scythe choose among creatures tied for least toughness', async () => {
    const cards = await loadCards()
    const scythe = { ...cards.get('Purging Scythe'), ownerSeatId: 1 }
    const weakest = {
      id: 'weakest-creature',
      name: 'Weakest',
      type_line: 'Creature — Rat',
      power: '1',
      toughness: '1',
    }
    const tied = {
      id: 'tied-creature',
      name: 'Tied',
      type_line: 'Creature — Cat',
      power: '2',
      toughness: '1',
    }
    const stronger = {
      id: 'stronger-creature',
      name: 'Stronger',
      type_line: 'Creature — Dog',
      power: '3',
      toughness: '3',
    }
    const seats: any = [
      { id: 1, resumeToken: 'seat-1', lifeTotal: 40, battlefieldCards: [scythe, weakest] },
      { id: 2, resumeToken: 'seat-2', lifeTotal: 40, battlefieldCards: [tied, stronger] },
    ]
    const state: any = {
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }

    expect(getCardSpellDefinition(scythe)).not.toBeNull()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'upkeep-begins',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: weakest.id }),
      expect.objectContaining({ value: tied.id }),
    ]))
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: tied.id }).events)
      .toContainEqual(expect.objectContaining({
        type: 'damage-dealt',
        targetCardId: tied.id,
        amount: 2,
      }))
  })

  it('remembers two colors for Tablet of the Guilds and gains life for both', async () => {
    const cards = await loadCards()
    const tablet = { ...cards.get('Tablet of the Guilds'), ownerSeatId: 1 }
    const seats: any = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
        battlefieldCards: [],
        handCards: [tablet],
        graveyardCards: [],
        mainDeck: [],
      },
    ]
    const state: any = {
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

    expect(getCardSpellDefinition(tablet)).toMatchObject({
      instructions: [expect.objectContaining({ type: 'effectProgram', program: [expect.objectContaining({
        do: 'chooseMode', min: 2, max: 2 })] })],
    })
    expect(castSpell(seats, state, 1, tablet.id, getCardSpellDefinition(tablet)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseMode', min: 2, max: 2 })
    // Modes are the five colors in WUBRG order: blue is 1, red is 3.
    expect(resolvePendingKeywordChoice(seats, state, 1, {
      values: ['1', '3'],
    }, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const battlefieldTablet = seats[0].battlefieldCards.find((card) =>
      card.id === tablet.id)
    expect(battlefieldTablet?.chosenColors).toEqual(['blue', 'red'])
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'spell-cast',
      seatId: 1,
      spellColors: ['blue', 'red'],
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.stack.at(-1)?.instructions).toEqual([legacy({
      type: 'gainLife',
      seatId: 1,
      amount: 2,
    })])
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(42)
  })

  it('implements The Chain Veil for every Commander-legal catalog profile', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    try {
      const profiles = database.exec(`
        SELECT id, name, type_line, mana_cost, oracle_text, legalities
        FROM cards
        WHERE name = 'The Chain Veil'
      `)[0]?.values ?? []
      const commanderProfiles = profiles.filter((row) =>
        JSON.parse(String(row[5] ?? '{}')).commander === 'legal')

      expect(commanderProfiles).toHaveLength(3)
      for (const [id, name, typeLine, manaCost, oracleText] of commanderProfiles) {
        const card = {
          id,
          name,
          type_line: typeLine,
          mana_cost: manaCost,
          oracle_text: oracleText,
        }
        expect(getCardSpellDefinition(card), String(id)).not.toBeNull()
        expect(getCardActivatedAbilityDefinition(card)?.activatedAbilities).toContainEqual(
          expect.objectContaining({
            kind: 'ruleSequence',
            manaCost: { generic: 4 },
            tapCost: true,
            sorcerySpeed: true,
            instructions: [legacy({ type: 'effectProgram', program: [{ op: 'mark', mark: 'loyaltyAbilityExtraActivationGranted', player: 'you', error: 'The planeswalker controller or current turn is unavailable.' }] })],
          }),
        )
      }
    } finally {
      database.close()
    }
  })

  it('grants each controlled planeswalker one extra loyalty activation and checks the end-step life loss', async () => {
    const cards = await loadCards()
    const veil = { ...cards.get('The Chain Veil'), ownerSeatId: 1, rotation: 0 }
    const makePlaneswalker = (id: string): any => ({
      id,
      name: id,
      type_line: 'Planeswalker — Test',
      numberCounter: 3,
      ownerSeatId: 1,
      copiedActivatedAbilities: [{
        kind: 'ruleSequence',
        manaCost: {},
        tapCost: false,
        sacrificeSource: false,
        loyaltyCost: 1,
        sorcerySpeed: true,
        instructions: [{ type: 'effectProgram', program: [] }],
      }],
    })
    const firstPlaneswalker = makePlaneswalker('first-planeswalker')
    const secondPlaneswalker = makePlaneswalker('second-planeswalker')
    const seats: any = [{
      id: 1,
      resumeToken: 'seat-1',
      lifeTotal: 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 },
      battlefieldCards: [veil, firstPlaneswalker, secondPlaneswalker],
      handCards: [],
      graveyardCards: [],
    }]
    const state: any = {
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

    expect(activateLandAbility(seats, state, 1, firstPlaneswalker.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'turn-end-step-begins',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(0)

    expect(activateLandAbility(seats, state, 1, veil.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(firstPlaneswalker.loyaltyAbilityExtraActivationsThisTurn).toBe(1)
    expect(secondPlaneswalker.loyaltyAbilityExtraActivationsThisTurn).toBe(1)
    for (const [planeswalker, extraActivations] of [
      [firstPlaneswalker, 1],
      [secondPlaneswalker, 2],
    ] as const) {
      for (let index = 0; index < extraActivations; index += 1) {
        expect(activateLandAbility(seats, state, 1, planeswalker.id, 0).ok).toBe(true)
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      }
      expect(activateLandAbility(seats, state, 1, planeswalker.id, 0).ok).toBe(false)
    }

    const noActivationVeil = { ...veil, rotation: 0 }
    const noActivationSeats = [{
      id: 1,
      resumeToken: 'seat-1',
      lifeTotal: 40,
      battlefieldCards: [noActivationVeil],
      handCards: [],
      graveyardCards: [],
    }]
    const noActivationState = {
      turnNumber: 2,
      activeSeatId: 1,
      prioritySeatId: 1,
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    expect(queueTriggeredAbilities(noActivationSeats, noActivationState, [{
      type: 'turn-end-step-begins',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(
      noActivationSeats,
      noActivationState,
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(noActivationSeats[0].lifeTotal).toBe(38)
  })
})

