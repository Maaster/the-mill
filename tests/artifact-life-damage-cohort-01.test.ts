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

describe('Commander artifact life and damage activated abilities (part 1)', () => {
  it('parses artifact damage abilities with the printed amount and target restriction', async () => {
    const cards = await loadCards()
    const hasDamage = (candidate: { instructions?: { amount?: unknown; program?: { op?: string }[] }[] }, amount: number) =>
      candidate.instructions?.some((inst) =>
        inst.amount === amount && inst.program?.some((step) => step.op === 'dealDamage')) === true
    const cases = [
      { name: "Aladdin's Ring", damage: 4, targetFilter: 'anyDamageTarget', targetKind: undefined },
      { name: 'Razortip Whip', damage: 1, targetFilter: undefined, targetKind: 'playerOrPlaneswalker' },
      { name: "Telim'Tor's Darts", damage: 1, targetFilter: undefined, targetKind: 'playerOrPlaneswalker' },
      { name: 'Tower of Calamities', damage: 12, targetFilter: 'creature', targetKind: undefined },
    ]

    for (const item of cases) {
      const ability = getCardActivatedAbilityDefinition(cards.get(item.name))
        ?.activatedAbilities?.find((candidate) =>
          candidate.kind === 'ruleSequence' && hasDamage(candidate, item.damage))
      expect(ability, item.name).toBeDefined()
      expect(ability?.targetFilter, item.name).toBe(item.targetFilter)
      expect(ability?.targetKind, item.name).toBe(item.targetKind)
    }
  })

  it('supports Granite Shard damage with either alternative activation cost', async () => {
    const cards = await loadCards()
    const shard = cards.get('Granite Shard')
    const abilities = getCardActivatedAbilityDefinition(shard)?.activatedAbilities
      ?.filter((candidate) => candidate.kind === 'ruleSequence'
        && candidate.instructions?.some((inst) =>
          inst.amount === 1 && inst.program?.some((step: { op?: string }) => step.op === 'dealDamage')))

    expect(getCardSpellDefinition(shard)).not.toBeNull()
    expect(abilities).toHaveLength(2)
    expect(abilities?.map((ability) => ability.manaCost)).toEqual([
      { generic: 3 },
      { generic: 0, red: 1 },
    ])

    for (const [abilityIndex, manaCounters] of [
      [0, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }],
      [1, { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }],
    ]) {
      const card = {
        ...shard,
        id: `granite-shard-${abilityIndex}`,
        ownerSeatId: 1,
        rotation: 0,
      }
      const creature: any = {
        id: `granite-shard-target-${abilityIndex}`,
        name: 'Test Creature',
        type_line: 'Creature',
        ownerSeatId: 2,
        controllerSeatId: 2,
      }
      const seats = [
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
      const state = {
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
      const resolution = resolveTopOfStack(seats, state)
      expect(resolution.ok).toBe(true)
      expect(resolution.events).toContainEqual(expect.objectContaining({
        type: 'damage-dealt',
        targetCardId: creature.id,
        amount: 1,
      }))
    }
  })

  it('supports Aetherflux Reservoir’s life-gain trigger and life-payment damage ability', async () => {
    const cards = await loadCards()
    const reservoir = { ...cards.get('Aetherflux Reservoir'), ownerSeatId: 1 }
    const ability = getCardActivatedAbilityDefinition(reservoir)
      ?.activatedAbilities?.find((candidate) =>
        candidate.kind === 'ruleSequence'
        && candidate.instructions?.some((inst) =>
          inst.amount === 50 && inst.program?.some((step: { op?: string }) => step.op === 'dealDamage')))

    expect(getCardSpellDefinition(reservoir)).not.toBeNull()
    expect(ability).toMatchObject({
      lifeCost: 50,
      targetFilter: 'anyDamageTarget',
    })

    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        battlefieldCards: [reservoir],
        lifeTotal: 40,
        handCards: [],
        graveyardCards: [],
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        battlefieldCards: [],
        lifeTotal: 40,
        handCards: [],
        graveyardCards: [],
      },
    ]
    const state = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
      spellCastCountsBySeatThisTurn: { 1: 3, 2: 2 },
    }

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'spell-cast',
      seatId: 2,
      spellType: 'Sorcery',
    }], getBattlefieldTriggeredAbilities)).toBe(0)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'spell-cast',
      seatId: 1,
      spellType: 'Sorcery',
    }], getBattlefieldTriggeredAbilities)).toBe(1)

    const resolution = resolveTopOfStack(seats, state)
    expect(resolution.ok).toBe(true)
    expect(resolution.events).toContainEqual({
      type: 'life-changed',
      seatId: 1,
      delta: 3,
    })
    expect(seats[0].lifeTotal).toBe(43)
  })

  it('parses Rejuvenation Chamber’s Fading and life-gain abilities', async () => {
    const cards = await loadCards()
    const chamber = cards.get('Rejuvenation Chamber')
    const ability = getCardActivatedAbilityDefinition(chamber)?.activatedAbilities?.find(
      (candidate) => candidate.kind === 'ruleSequence'
        && candidate.instructions?.some((instruction) =>
          isOp(instruction, 'gainLife', 2)),
    )

    expect(getCardSpellDefinition(chamber)).toMatchObject({
      permanentType: 'artifact',
      manaCost: { generic: 3 },
    })
    expect(ability).toMatchObject({
      tapCost: true,
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 2 })],
    })
  })

  it('targets any legal damage recipient for Retributive Wand’s graveyard trigger', async () => {
    const cards = await loadCards()
    const wand = { ...cards.get('Retributive Wand'), ownerSeatId: 1 }
    const activatedAbility = getCardActivatedAbilityDefinition(wand)
      ?.activatedAbilities?.find((candidate) =>
        candidate.kind === 'ruleSequence'
        && candidate.instructions?.some((inst) =>
          inst.amount === 1 && inst.program?.some((step: { op?: string }) => step.op === 'dealDamage')))
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        battlefieldCards: [],
        graveyardCards: [wand],
        lifeTotal: 40,
        handCards: [],
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        battlefieldCards: [],
        graveyardCards: [],
        lifeTotal: 40,
        handCards: [],
      },
    ]
    const state = {
      turnNumber: 1,
      activeSeatId: 2,
      continuousEffects: [],
      stack: [],
    }
    const event = {
      type: 'permanent-destroyed',
      cardId: wand.id,
      seatId: 1,
      typeLine: 'Artifact',
      destination: 'graveyard',
    }

    expect(getCardSpellDefinition(wand)).not.toBeNull()
    expect(activatedAbility).toBeDefined()
    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'anyDamageTarget',
      candidateSeatIds: [1, 2],
    })

    expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 2 }).ok).toBe(true)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok).toBe(true)
    expect(resolution.events).toContainEqual(expect.objectContaining({
      type: 'damage-dealt',
      targetSeatId: 2,
      amount: 5,
    }))
    expect(seats[1].lifeTotal).toBe(35)
  })

  it('requires Festering Newt and gains life equal to opponents’ life lost with Bubbling Cauldron', async () => {
    const cards = await loadCards()
    const cauldron = { ...cards.get('Bubbling Cauldron'), ownerSeatId: 1 }
    const abilities = getCardActivatedAbilityDefinition(cauldron)?.activatedAbilities ?? []
    const drainAbility = abilities.find((ability) =>
      ability.kind === 'ruleSequence'
      && ability.instructions?.some((instruction) =>
        JSON.stringify(instruction).includes('countPlayers')))
    const newt = {
      id: 'festering-newt',
      name: 'Festering Newt',
      type_line: 'Creature — Frog',
      ownerSeatId: 1,
      controllerSeatId: 1,
    }
    const otherCreature = {
      id: 'other-creature',
      name: 'Other Creature',
      type_line: 'Creature — Frog',
      ownerSeatId: 1,
      controllerSeatId: 1,
    }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 },
        battlefieldCards: [cauldron, newt, otherCreature],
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
    const state = {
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
    const activateWith = (cardIds: string[]) => activateLandAbility(
      seats,
      state,
      1,
      cauldron.id,
      abilities.indexOf(drainAbility!),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      cardIds,
    )

    expect(getCardSpellDefinition(cauldron)).not.toBeNull()
    expect(drainAbility).toMatchObject({
      manaCost: { generic: 1 },
      tapCost: true,
      additionalPermanentCost: {
        action: 'sacrifice',
        filter: 'creature',
        count: 1,
        cardName: 'Festering Newt',
      },
      instructions: [expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'loseLife' })]) })],
    })
    expect(activateWith([otherCreature.id]).ok).toBe(false)
    expect(activateWith([newt.id]).ok).toBe(true)
    const resolution = resolveTopOfStack(seats, state)
    expect(resolution.ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(44)
    expect(seats[1].lifeTotal).toBe(36)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: newt.id }))
  })

  it('parses fixed life gain and sacrifice-for-life activated abilities', async () => {
    const cards = await loadCards()
    const cases = [
      { name: 'Braidwood Cup', amount: 1, cost: { tapCost: true } },
      {
        name: 'Claws of Gix',
        amount: 1,
        cost: {
          additionalPermanentCost: { action: 'sacrifice', filter: 'permanent', count: 1 },
        },
      },
      {
        name: "Zuran Orb",
        amount: 2,
        cost: {
          additionalPermanentCost: { action: 'sacrifice', filter: 'land', count: 1 },
        },
      },
    ]

    for (const item of cases) {
      const card = cards.get(item.name)
      const ability = getCardActivatedAbilityDefinition(card)?.activatedAbilities?.find(
        (candidate) => candidate.kind === 'ruleSequence'
          && candidate.instructions?.some((instruction) =>
            isOp(instruction, 'gainLife')),
      )

      expect(getCardSpellDefinition(card), item.name).not.toBeNull()
      expect(ability, item.name).toMatchObject({
        ...item.cost,
        instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: item.amount })],
      })
    }
  })

  it('parses prevention shields for any target and for its controller', async () => {
    const cards = await loadCards()
    const cases = [
      {
        name: 'Amulet of Kroog',
        targetFilter: 'anyDamageTarget',
        instruction: { type: 'effectProgram', program: [{ op: 'preventDamage', chosenTarget: true, amount: 1 }] },
      },
      {
        name: "Squee's Toy",
        targetFilter: 'creature',
        instruction: { type: 'effectProgram', targetCardId: 'targetCard',
          program: [{ op: 'preventDamage', objects: { card: { slot: 'targetCardId' } }, amount: 1 }] },
      },
      {
        name: 'Conservator',
        instruction: { type: 'effectProgram', program: [{ op: 'preventDamage', players: 'you', amount: 2 }] },
      },
      {
        name: 'Shield of the Ages',
        instruction: { type: 'effectProgram', program: [{ op: 'preventDamage', players: 'you', amount: 1 }] },
      },
    ]

    for (const item of cases) {
      const card = cards.get(item.name)
      const ability = getCardActivatedAbilityDefinition(card)?.activatedAbilities?.find(
        (candidate) => candidate.kind === 'ruleSequence'
          && candidate.instructions?.some((instruction) =>
            JSON.stringify(instruction).includes('"op":"preventDamage"')),
      )

      expect(getCardSpellDefinition(card), item.name).not.toBeNull()
      expect(ability, item.name).toMatchObject({
        ...(item.targetFilter ? { targetFilter: item.targetFilter } : {}),
        instructions: [item.instruction],
      })
    }
  })

  it('pays Panacea’s doubled X cost and prevents X damage to a player', async () => {
    const cards = await loadCards()
    const panacea = { ...cards.get('Panacea'), ownerSeatId: 1 }
    const ability = getCardActivatedAbilityDefinition(panacea)?.activatedAbilities?.find(
      (candidate) => candidate.kind === 'ruleSequence'
        && candidate.instructions?.some((instruction) =>
          JSON.stringify(instruction).includes('"op":"preventDamage"')),
    )
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 },
        battlefieldCards: [panacea],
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
    const state = {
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

    expect(getCardSpellDefinition(panacea)).not.toBeNull()
    expect(ability).toMatchObject({
      manaCost: { generic: 0 },
      manaCostX: true,
      manaCostXMultiplier: 2,
      tapCost: true,
      targetFilter: 'anyDamageTarget',
    })
    expect(activateLandAbility(seats, state, 1, panacea.id, 0, undefined, 2, 2).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const replaced = applyReplacementEffects(seats, state, {
      type: 'damage',
      targetSeatId: 2,
      amount: 3,
    })
    expect(replaced.event.amount).toBe(1)
  })

  it('prevents only combat damage from Horn of Deafening’s target creature', async () => {
    const cards = await loadCards()
    const horn = { ...cards.get('Horn of Deafening'), ownerSeatId: 1, rotation: 0 }
    const creature: any = {
      id: 'attacking-creature',
      name: 'Attacking Creature',
      type_line: 'Creature',
      ownerSeatId: 2,
      controllerSeatId: 2,
      rotation: 0,
    }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
        battlefieldCards: [horn],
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
    const state = {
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
    const ability = getCardActivatedAbilityDefinition(horn)?.activatedAbilities?.[0]

    expect(getCardSpellDefinition(horn)).not.toBeNull()
    expect(ability).toMatchObject({
      manaCost: { generic: 2 },
      tapCost: true,
      targetFilter: 'creature',
      instructions: [expect.objectContaining({ type: 'effectProgram', targetCardId: 'targetCard' })],
    })
    expect(activateLandAbility(seats, state, 1, horn.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: creature.id,
      targetSeatId: 1,
      combatDamage: true,
      amount: 3,
    }).event.amount).toBe(0)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: creature.id,
      targetSeatId: 1,
      amount: 3,
    }).event.amount).toBe(3)
  })

  it('lets Acorn Catapult damage any target and gives its controller a Squirrel', async () => {
    const cards = await loadCards()
    const catapult = { ...cards.get('Acorn Catapult'), ownerSeatId: 1, rotation: 0 }
    const secondCatapult = {
      ...cards.get('Acorn Catapult'),
      id: 'second-acorn-catapult',
      ownerSeatId: 1,
      rotation: 0,
    }
    const creature: any = {
      id: 'target-creature',
      name: 'Target Creature',
      type_line: 'Creature',
      power: 2,
      toughness: 5,
      ownerSeatId: 2,
      controllerSeatId: 2,
      rotation: 0,
    }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
        battlefieldCards: [catapult, secondCatapult],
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
    const state = {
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
    const ability = getCardActivatedAbilityDefinition(catapult)?.activatedAbilities?.[0]

    expect(getCardSpellDefinition(catapult)).not.toBeNull()
    expect(ability).toMatchObject({
      manaCost: { generic: 1 },
      tapCost: true,
      targetFilter: 'anyDamageTarget',
      instructions: [
        legacy({ type: 'dealDamage', amount: 1, targetMode: 'anyDamageTarget' }),
        expect.objectContaining({ type: 'effectProgram', program: [expect.objectContaining({ op: 'createTokens',
          for: { playerOrController: { card: { slot: 'targetCardId' }, seat: { slot: 'targetSeatId' } } } })] }),
      ],
    })
    const playerTargetActivation = activateLandAbility(
      seats,
      state,
      1,
      catapult.id,
      0,
      undefined,
      undefined,
      2,
    )
    expect(playerTargetActivation.ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(activateLandAbility(seats, state, 1, secondCatapult.id, 0, creature.id).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(39)
    expect(seats[1].battlefieldCards.filter((card) => card.name === 'Squirrel')).toHaveLength(2)
    expect(creature.toughness).toBe(5)
  })

  it('lets Ark of Hunger mill a card and play it this turn', async () => {
    const cards = await loadCards()
    const ark = { ...cards.get('Ark of Hunger'), ownerSeatId: 1, rotation: 0 }
    const milledCard = {
      id: 'milled-card',
      name: 'Milled Card',
      type_line: 'Sorcery',
      ownerSeatId: 1,
    }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        battlefieldCards: [ark],
        handCards: [],
        graveyardCards: [],
        mainDeck: [milledCard],
      },
    ]
    const state = {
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
    const ability = getCardActivatedAbilityDefinition(ark)?.activatedAbilities?.[0]

    expect(ability).toMatchObject({
      tapCost: true,
      instructions: [legacy({ type: 'effectProgram', program: [{ op: 'millWithPlayPermission', player: 'you' }] })],
    })
    expect(activateLandAbility(seats, state, 1, ark.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].mainDeck).toHaveLength(0)
    expect(seats[0].graveyardCards[0]).toMatchObject({
      id: 'milled-card',
      tabletPlayPermission: {
        controllerSeatId: 1,
        grantedAtTurnNumber: 1,
      },
    })
  })

  it('triggers Ark of Hunger when cards leave its controller’s graveyard', async () => {
    const cards = await loadCards()
    const ark = { ...cards.get('Ark of Hunger'), ownerSeatId: 1, rotation: 0 }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        battlefieldCards: [ark],
        handCards: [],
        graveyardCards: [{ id: 'graveyard-card', name: 'Graveyard Card', type_line: 'Sorcery' }],
        mainDeck: [{ id: 'library-card', name: 'Library Card' }],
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
    const state = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [{
        id: 'graveyard-shuffle-ability',
        kind: 'activatedAbility',
        controllerSeatId: 1,
        sourceCardId: 'other-source',
        cardSnapshot: { name: 'Test Graveyard Shuffle' },
        label: 'Test Graveyard Shuffle',
        targets: [],
        instructions: [{ type: 'effectProgram', program: [
      { do: 'require', condition: { playerExists: { seat: 1 } },
        error: 'The player cannot shuffle their hand and graveyard into their library.' },
      { op: 'mark', mark: 'handAndGraveyardIntoLibrary', player: { seat: 1 } },
      { op: 'shuffle', players: { seat: 1 } },
      { op: 'draw', players: { seat: 1 }, amount: { if: { compare: { librarySize: { seat: 1 } }, is: 'lt', to: 7 },
        then: { librarySize: { seat: 1 } }, else: 7 } }] }],
      }],
      continuousEffects: [],
      replacementEffects: [],
    }

    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)
    expect(seats[1].lifeTotal).toBe(39)
  })

  it('triggers Ark of Hunger when a card is cast from its controller’s graveyard', async () => {
    const cards = await loadCards()
    const ark = { ...cards.get('Ark of Hunger'), ownerSeatId: 1 }
    const spell = {
      id: 'graveyard-spell',
      name: 'Graveyard Spell',
      type_line: 'Sorcery',
      mana_cost: '',
      cmc: 0,
      ownerSeatId: 1,
      tabletPlayPermission: { controllerSeatId: 1, grantedAtTurnNumber: 1 },
    }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        battlefieldCards: [ark],
        handCards: [],
        graveyardCards: [spell],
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
    const definition = {
      speed: 'sorcery',
      manaCost: { generic: 0 },
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })],
    }

    const cast = castSpell(
      seats,
      state,
      1,
      spell.id,
      definition,
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'tabletDiscovery' },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(cast.queuedTriggerCount).toBe(1)
    expect(state.stack.at(-1)?.instructions).toEqual([
      { ...compiled({ type: 'dealDamageToEachOpponent', seatId: 'controller', amount: 1 }), seatId: 1 },
      compiled({ type: 'gainLife', seatId: 'controller', amount: 1 }),
    ])
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)
    expect(seats[1].lifeTotal).toBe(39)
  })

  it('lets Psychogenic Probe damage a player when a spell or ability shuffles their library', async () => {
    const cards = await loadCards()
    const probe = { ...cards.get('Psychogenic Probe'), ownerSeatId: 1, rotation: 0 }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        battlefieldCards: [probe],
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
        mainDeck: [{ id: 'library-card', name: 'Library Card' }],
      },
    ]
    const state = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 2,
      passedPrioritySeatIds: [],
      stack: [{
        id: 'shuffle-ability',
        kind: 'activatedAbility',
        controllerSeatId: 2,
        sourceCardId: 'shuffle-source',
        cardSnapshot: { name: 'Test Shuffle' },
        label: 'Test Shuffle',
        targets: [],
        instructions: [{ type: 'effectProgram', program: [{ op: 'shuffle', players: { seat: 2 } }] }],
      }],
      continuousEffects: [],
      replacementEffects: [],
    }

    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.stack).toHaveLength(1)
    expect(state.stack[0].instructions).toEqual([legacy({
      type: 'dealDamage',
      amount: 2,
      targetSeatId: 2,
    })])
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(38)
  })

  it('lets Profane Memento gain life when an opponent mills a creature card', async () => {
    const cards = await loadCards()
    const memento = { ...cards.get('Profane Memento'), ownerSeatId: 1, rotation: 0 }
    const seats: any[] = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        battlefieldCards: [memento],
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
        mainDeck: [{
          id: 'milled-creature',
          name: 'Milled Creature',
          type_line: 'Creature — Bear',
        }],
      },
    ]
    const state = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 2,
      passedPrioritySeatIds: [],
      stack: [{
        id: 'mill-ability',
        kind: 'activatedAbility',
        controllerSeatId: 2,
        sourceCardId: 'mill-source',
        cardSnapshot: { name: 'Test Mill' },
        label: 'Test Mill',
        targets: [],
        instructions: [{ type: 'effectProgram',
          program: [{ op: 'mill', players: { seat: 2 }, amount: 1 }] }],
      }],
      continuousEffects: [],
      replacementEffects: [],
    }

    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)
    expect(seats[1].graveyardCards[0].name).toBe('Milled Creature')
  })

  it('lets Rakalite prevent damage and return to its owner at the next end step', async () => {
    const cards = await loadCards()
    const rakalite = { ...cards.get('Rakalite'), ownerSeatId: 1, rotation: 0 }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
        battlefieldCards: [rakalite],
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
    const state = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'postcombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    const ability = getCardActivatedAbilityDefinition(rakalite)?.activatedAbilities?.[0]

    expect(ability).toMatchObject({
      manaCost: { generic: 2 },
      targetFilter: 'anyDamageTarget',
      instructions: [
        { type: 'effectProgram', program: [{ op: 'preventDamage', chosenTarget: true, amount: 1 }] },
        expect.objectContaining({ type: 'effectProgram', program: [
          expect.objectContaining({ op: 'scheduleAtEndStep', action: 'returnToHand' })] }),
      ],
    })
    expect(activateLandAbility(seats, state, 1, rakalite.id, 0, undefined, undefined, 2).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(rakalite.returnToOwnerAtNextEndStep).toBe(true)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: 'damage-source',
      targetSeatId: 2,
      amount: 4,
    }).event.amount).toBe(3)

    const endStep = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(endStep.ok).toBe(true)
    expect(endStep.turnState.step).toBe('endStep')
    expect(endStep.turnState.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, endStep.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(rakalite).not.toHaveProperty('returnToOwnerAtNextEndStep')
    expect(seats[0].handCards).toContain(rakalite)
  })

  it('makes Bullwhip’s damaged creature attack this turn if able', async () => {
    const cards = await loadCards()
    const bullwhip = { ...cards.get('Bullwhip'), ownerSeatId: 1, rotation: 0 }
    const creature: any = {
      id: 'bullwhip-target',
      name: 'Target Creature',
      type_line: 'Creature',
      power: 2,
      toughness: 4,
      ownerSeatId: 1,
      controllerSeatId: 1,
      enteredTurnNumber: 0,
      rotation: 0,
    }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
        battlefieldCards: [bullwhip, creature],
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
    const state = {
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
    const ability = getCardActivatedAbilityDefinition(bullwhip)?.activatedAbilities?.[0]

    expect(ability).toMatchObject({
      manaCost: { generic: 2 },
      tapCost: true,
      targetFilter: 'creature',
      instructions: [
        legacy({ type: 'dealDamage', amount: 1, targetCardId: 'targetCard' }),
        expect.objectContaining({ type: 'effectProgram', targetCardId: 'targetCard', program: [
          { op: 'combatRequirement', objects: { card: { slot: 'targetCardId' } }, requirement: 'mustAttack' }] }),
      ],
    })
    const activation = activateLandAbility(seats, state, 1, bullwhip.id, 0, creature.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.damageMarked).toBe(1)
    expect(creature.mustAttackTurnNumber).toBe(1)

    const attackersState = {
      ...state,
      step: 'declareAttackers',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
    }
    const firstPass = passPriority(seats, attackersState, 1, getBattlefieldTriggeredAbilities)
    expect(firstPass.ok).toBe(true)
    const ignoredAttack = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)
    expect(ignoredAttack.ok).toBe(false)
    expect(ignoredAttack.error).toContain('must attack')

    const declaredState = {
      ...attackersState,
      attackers: [],
    }
    expect(declareAttacker(seats, declaredState, 1, creature.id, 2).ok).toBe(true)
    expect(passPriority(seats, declaredState, 1, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const finalized = passPriority(
      seats,
      { ...declaredState, prioritySeatId: 2, passedPrioritySeatIds: [1] },
      2,
      getBattlefieldTriggeredAbilities,
    )
    expect(finalized.ok).toBe(true)
  })

  it('triggers Barbed Wire on each upkeep and prevents its next damage', async () => {
    const cards = await loadCards()
    const wire = { ...cards.get('Barbed Wire'), ownerSeatId: 1, rotation: 0 }
    const triggers = flatBattlefieldTriggers([{
      id: 1,
      battlefieldCards: [wire],
    }], [{
      type: 'upkeep-begins',
      seatId: 2,
    }], { turnNumber: 1 })
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
        battlefieldCards: [wire],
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
    const state = {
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

    expect(getCardSpellDefinition(wire)).not.toBeNull()
    expect(triggers).toContainEqual(expect.objectContaining({
      eventType: 'upkeep-begins',
      instructions: [legacy({
        type: 'dealDamage',
        targetSeatId: 'eventSeat',
        amount: 1,
      })],
    }))
    expect(activateLandAbility(seats, state, 1, wire.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: wire.id,
      targetSeatId: 2,
      amount: 2,
    }).event.amount).toBe(1)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: wire.id,
      targetSeatId: 2,
      amount: 1,
    }).event.amount).toBe(1)
  })

  it('grants banding with Baton of Morale and Helm of Chatzuk', async () => {
    const cards = await loadCards()
    const baton = { ...cards.get('Baton of Morale'), ownerSeatId: 1, rotation: 0 }
    const helm = { ...cards.get('Helm of Chatzuk'), ownerSeatId: 1, rotation: 0 }
    const firstCreature = {
      id: 'baton-creature',
      name: 'First Creature',
      type_line: 'Creature',
      power: 2,
      toughness: 2,
      ownerSeatId: 2,
      controllerSeatId: 2,
      rotation: 0,
    }
    const secondCreature = {
      ...firstCreature,
      id: 'helm-creature',
      name: 'Second Creature',
    }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 },
        battlefieldCards: [baton, helm],
        handCards: [],
        graveyardCards: [],
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        lifeTotal: 40,
        battlefieldCards: [firstCreature, secondCreature],
        handCards: [],
        graveyardCards: [],
      },
    ]
    const state = {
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

    expect(getCardSpellDefinition(baton)).not.toBeNull()
    expect(getCardSpellDefinition(helm)).not.toBeNull()
    expect(activateLandAbility(seats, state, 1, baton.id, 0, firstCreature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(activateLandAbility(seats, state, 1, helm.id, 0, secondCreature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(firstCreature, state.continuousEffects, seats, state).keywords)
      .toContain('Banding')
    expect(deriveCardCharacteristics(secondCreature, state.continuousEffects, seats, state).keywords)
      .toContain('Banding')
  })

  it('prevents all damage to creatures while Bubble Matrix is on the battlefield', async () => {
    const cards = await loadCards()
    const matrix = { ...cards.get('Bubble Matrix'), ownerSeatId: 1, rotation: 0 }
    const creature: any = {
      id: 'matrix-creature',
      name: 'Creature',
      type_line: 'Creature',
      power: 2,
      toughness: 2,
      ownerSeatId: 2,
      controllerSeatId: 2,
      rotation: 0,
    }
    const seats = [
      { id: 1, battlefieldCards: [matrix] },
      { id: 2, battlefieldCards: [creature] },
    ]
    const state = { continuousEffects: [], replacementEffects: [] }

    expect(getCardSpellDefinition(matrix)).not.toBeNull()
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: 'source',
      targetCardId: creature.id,
      amount: 3,
    }).event.amount).toBe(0)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: 'source',
      targetSeatId: 2,
      amount: 3,
    }).event.amount).toBe(3)
  })

  it('prevents combat damage to your attacking creatures with Dolmen Gate', async () => {
    const cards = await loadCards()
    const gate = { ...cards.get('Dolmen Gate'), ownerSeatId: 1, rotation: 0 }
    const attacker = {
      id: 'dolmen-attacker',
      name: 'Attacker',
      type_line: 'Creature',
      power: 2,
      toughness: 2,
      ownerSeatId: 1,
      controllerSeatId: 1,
      rotation: 0,
    }
    const seats = [
      { id: 1, battlefieldCards: [gate, attacker] },
      { id: 2, battlefieldCards: [] },
    ]
    const state = {
      continuousEffects: [],
      replacementEffects: [],
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
    }

    expect(getCardSpellDefinition(gate)).not.toBeNull()
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: 'blocker',
      targetCardId: attacker.id,
      combatDamage: true,
      amount: 3,
    }).event.amount).toBe(0)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: 'spell',
      targetCardId: attacker.id,
      amount: 3,
    }).event.amount).toBe(3)
  })

  it('prevents combat damage from nonflying attackers to Al-abara’s Carpet controller', async () => {
    const cards = await loadCards()
    const carpet = { ...cards.get("Al-abara's Carpet"), ownerSeatId: 1, rotation: 0 }
    const attacker = {
      id: 'nonflying-attacker',
      name: 'Attacker',
      type_line: 'Creature',
      power: 3,
      toughness: 3,
      ownerSeatId: 2,
      controllerSeatId: 2,
      rotation: 0,
    }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 },
        battlefieldCards: [carpet],
        handCards: [],
        graveyardCards: [],
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        lifeTotal: 40,
        battlefieldCards: [attacker],
        handCards: [],
        graveyardCards: [],
      },
    ]
    const state = {
      continuousEffects: [],
      replacementEffects: [],
      attackers: [{ cardId: attacker.id, defenderSeatId: 1 }],
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
    }
    const ability = getCardActivatedAbilityDefinition(carpet)?.activatedAbilities?.[0]

    expect(getCardSpellDefinition(carpet)).not.toBeNull()
    expect(ability).toMatchObject({
      manaCost: { generic: 5 },
      tapCost: true,
    })
    const activation = activateLandAbility(seats, state, 1, carpet.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.replacementEffects).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sourceCardId: carpet.id,
        targetSeatId: 1,
        preventsDamageToControllerFromAttackingNonFlyingCreatures: true,
      }),
    ]))
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: attacker.id,
      targetSeatId: 1,
      combatDamage: true,
      amount: 3,
    }).event.amount).toBe(0)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: attacker.id,
      targetSeatId: 1,
      amount: 3,
    }).event.amount).toBe(3)
  })

  it('uses energy counters for Consulate Turret’s player-or-planeswalker damage', async () => {
    const cards = await loadCards()
    const turret = { ...cards.get('Consulate Turret'), ownerSeatId: 1, rotation: 0 }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        energyCounters: 3,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
        battlefieldCards: [turret],
        handCards: [],
        graveyardCards: [],
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        lifeTotal: 40,
        energyCounters: 0,
        battlefieldCards: [],
        handCards: [],
        graveyardCards: [],
      },
    ]
    const state = {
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
    const ability = getCardActivatedAbilityDefinition(turret)?.activatedAbilities?.[1]

    expect(getCardSpellDefinition(turret)).not.toBeNull()
    expect(ability).toMatchObject({
      kind: 'ruleSequence',
      energyCost: 3,
      tapCost: true,
      targetKind: 'playerOrPlaneswalker',
      instructions: [expect.objectContaining({ amount: 2 })],
    })
    expect(activateLandAbility(seats, state, 1, turret.id, 1, undefined, undefined, 2).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].energyCounters).toBe(0)
    expect(seats[1].lifeTotal).toBe(38)
  })

  it('sacrifices a snow land to prevent all combat damage with Sunstone', async () => {
    const cards = await loadCards()
    const sunstone = { ...cards.get('Sunstone'), ownerSeatId: 1, rotation: 0 }
    const snowLand = {
      id: 'snow-land',
      name: 'Snow Forest',
      type_line: 'Snow Land — Forest',
      ownerSeatId: 1,
      rotation: 0,
    }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
        battlefieldCards: [sunstone, snowLand],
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
    const state = {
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
    const ability = getCardActivatedAbilityDefinition(sunstone)?.activatedAbilities?.[0]

    expect(getCardSpellDefinition(sunstone)).not.toBeNull()
    expect(ability?.additionalPermanentCost).toMatchObject({
      action: 'sacrifice',
      filter: 'land',
      count: 1,
      snow: true,
    })
    expect(activateLandAbility(
      seats,
      state,
      1,
      sunstone.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [snowLand.id],
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(snowLand)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: 'attacker',
      targetSeatId: 2,
      combatDamage: true,
      amount: 3,
    }).event.amount).toBe(0)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: 'spell',
      targetSeatId: 2,
      amount: 3,
    }).event.amount).toBe(3)
  })

  it('triggers Dynavolt Tower for its controller’s instant and sorcery spells', async () => {
    const cards = await loadCards()
    const tower = { ...cards.get('Dynavolt Tower'), ownerSeatId: 1 }
    const triggers = flatBattlefieldTriggers([{
      id: 1,
      battlefieldCards: [tower],
    }], [{
      type: 'spell-cast',
      seatId: 1,
      spellType: 'Instant',
    }], { turnNumber: 1 })

    expect(getCardSpellDefinition(tower)).not.toBeNull()
    expect(triggers).toContainEqual(expect.objectContaining({
      eventType: 'spell-cast',
      filterSpellType: 'instant-or-sorcery',
      instructions: [expect.objectContaining({ type: 'effectProgram',
          program: [expect.objectContaining({ op: 'addEnergy', amount: 2 })] })],
    }))
  })

  it('gains life and shuffles Elixir of Immortality and its controller’s graveyard into their owners’ libraries', async () => {
    const cards = await loadCards()
    const elixir = { ...cards.get('Elixir of Immortality'), ownerSeatId: 1, rotation: 0 }
    const graveyardCard = {
      id: 'graveyard-card',
      name: 'Graveyard Card',
      ownerSeatId: 1,
      type_line: 'Sorcery',
    }
    const seats: any[] = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 30,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
        battlefieldCards: [elixir],
        handCards: [],
        graveyardCards: [graveyardCard],
        mainDeck: [],
        deckCount: 0,
      },
      {
        id: 2,
        resumeToken: 'seat-2',
        lifeTotal: 40,
        battlefieldCards: [],
        handCards: [],
        graveyardCards: [],
        mainDeck: [],
        deckCount: 0,
      },
    ]
    const state = {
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
    const ability = getCardActivatedAbilityDefinition(elixir)?.activatedAbilities?.[0]

    expect(getCardSpellDefinition(elixir)).not.toBeNull()
    expect(ability).toMatchObject({
      manaCost: { generic: 2 },
      tapCost: true,
      instructions: [
        compiled({ type: 'gainLife', seatId: 'controller', amount: 5 }),
        expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([
          expect.objectContaining({ mark: 'graveyardIntoOwnersLibrariesShuffled' })]) }),
      ],
    })
    expect(activateLandAbility(seats, state, 1, elixir.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(35)
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(seats[0].mainDeck.map((card) => card.id).sort())
      .toEqual([elixir.id, graveyardCard.id].sort())
    expect(seats[0].deckCount).toBe(2)
    expect(seats[0].battlefieldCards).toHaveLength(0)
  })

  it('prevents all damage from Kry Shield’s target creature and boosts its toughness by mana value', async () => {
    const cards = await loadCards()
    const shield = { ...cards.get('Kry Shield'), ownerSeatId: 1, rotation: 0 }
    const creature: any = {
      id: 'protected-creature',
      name: 'Protected Creature',
      type_line: 'Creature',
      power: 2,
      toughness: 2,
      cmc: 4,
      ownerSeatId: 1,
      controllerSeatId: 1,
      rotation: 0,
    }
    const seats = [
      {
        id: 1,
        resumeToken: 'seat-1',
        lifeTotal: 40,
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
        battlefieldCards: [shield, creature],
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
    const state = {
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
    const ability = getCardActivatedAbilityDefinition(shield)?.activatedAbilities?.[0]

    expect(getCardSpellDefinition(shield)).not.toBeNull()
    expect(ability).toMatchObject({
      manaCost: { generic: 2 },
      tapCost: true,
      targetFilter: 'creature',
      targetController: 'controller',
      instructions: [
        expect.objectContaining({ type: 'effectProgram', targetCardId: 'targetCard',
          program: [expect.objectContaining({ op: 'addReplacement' })] }),
        expect.objectContaining({ type: 'effectProgram', targetCardId: 'targetCard' }),
      ],
    })
    expect(activateLandAbility(seats, state, 1, shield.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).toughness)
      .toBe(6)
    expect(state.replacementEffects).toEqual(expect.arrayContaining([
      expect.objectContaining({ damageSourceCardId: creature.id }),
    ]))
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      sourceCardId: creature.id,
      targetSeatId: 2,
      amount: 3,
    }).event.amount).toBe(0)
  })

  it('scales Scepter of Empires damage with its two named artifacts at resolution', async () => {
    const cards = await loadCards()
    const scepter = { ...cards.get('Scepter of Empires'), ownerSeatId: 1 }
    const ability = getCardActivatedAbilityDefinition(scepter)?.activatedAbilities?.[0]
    const crown = {
      id: 'crown-of-empires',
      name: 'Crown of Empires',
      type_line: 'Artifact',
      ownerSeatId: 1,
      controllerSeatId: 1,
    }
    const throne = {
      id: 'throne-of-empires',
      name: 'Throne of Empires',
      type_line: 'Artifact',
      ownerSeatId: 1,
      controllerSeatId: 1,
    }

    expect(getCardSpellDefinition(scepter)).not.toBeNull()
    expect(ability).toMatchObject({
      kind: 'ruleSequence',
      targetKind: 'playerOrPlaneswalker',
      instructions: [expect.objectContaining({ type: 'effectProgram' })],
    })

    for (const [controlsBoth, expectedDamage] of [[true, 3], [false, 1]]) {
      const source = { ...scepter, rotation: 0 }
      const seats = [
        {
          id: 1,
          resumeToken: 'seat-1',
          lifeTotal: 40,
          manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
          battlefieldCards: [source, ...(controlsBoth ? [crown, throne] : [])],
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
      const state = {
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
        source.id,
        0,
        undefined,
        undefined,
        2,
      )
      expect(activation.ok, activation.error).toBe(true)
      const resolution = resolveTopOfStack(seats, state)
      expect(resolution.ok).toBe(true)
      expect(resolution.events).toContainEqual(expect.objectContaining({
        type: 'damage-dealt',
        targetSeatId: 2,
        amount: expectedDamage,
      }))
    }
  })

})
