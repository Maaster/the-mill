import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { asExecuted, compiled, legacy, entryChoice, manaOf } from './support/compiled'
import {
  getBattlefieldContinuousEffects,
  getBattlefieldTriggeredAbilities,
} from '../server/card-rules.mjs'
import {
  deriveCardCharacteristics,
} from '../server/rules-characteristics.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  putObjectOnStack,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import {
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'

const cohortNames = [
  'Ancient Cornucopia', "Arcum's Astrolabe", 'Blinkmoth Urn', 'Brass Infiniscope',
  'Caged Sun', 'Coldsteel Heart', 'Coveted Jewel', 'Ebony Fly', 'Extraplanar Lens',
  'Five Hundred Year Diary', 'Forsaken Monument', 'Gauntlet of Might', 'Gauntlet of Power',
  'Guardian Idol', 'Heraldic Banner', 'Herd Heirloom', "Hierophant's Chalice",
  'Interdimensional Web Watch', 'Izzet Keyrune', 'Khalni Gem', 'Lapis Orb of Dragonkind',
  "Loki's Scepter", 'Lotus Bloom', "Machine God's Effigy", 'Mana Geode', 'Mana Vault',
  'Meteorite', 'Misleading Signpost', 'Mistvein Borderpost', 'Model of Unity',
]

async function loadCommanderCards() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, type_line, mana_cost, oracle_text, colors, keywords,
      keyword_values, keyword_costs, legalities, card_faces, power, toughness
    FROM cards WHERE name IN (${escapedNames})
  `)
  const cards = new Map<string, any>()
  const profiles = new Map<string, Set<string>>()
  const printings = new Map<string, number>()
  try {
    for (const row of result[0]?.values ?? []) {
      const [id, name, typeLine, manaCost, oracleText, colors, keywords, keywordValues,
        keywordCosts, legalities, cardFaces, power, toughness] = row
      if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
      const faces = JSON.parse(String(cardFaces || '[]'))
      const profile = String(oracleText || faces.map((face: { oracle_text?: string }) =>
        face.oracle_text ?? '').join(' // '))
      profiles.set(String(name), profiles.get(String(name)) ?? new Set())
      profiles.get(String(name))?.add(profile)
      printings.set(String(name), (printings.get(String(name)) ?? 0) + 1)
      cards.set(String(name), cards.get(String(name)) ?? {
        id,
        name,
        type_line: typeLine,
        mana_cost: manaCost,
        oracle_text: oracleText,
        colors: JSON.parse(String(colors || '[]')),
        keywords: JSON.parse(String(keywords || '[]')),
        keywordValues: JSON.parse(String(keywordValues || '{}')),
        keywordCosts: JSON.parse(String(keywordCosts || '{}')),
        card_faces: faces,
        power,
        toughness,
      })
    }
  } finally {
    database.close()
  }
  return { cards, profiles, printings }
}

describe('residual artifact triggered timing issue 62', () => {
  it('tracks Lapis Orb mana and scries when it pays for a Dragon creature spell', async () => {
    const { cards } = await loadCommanderCards()
    const lapisOrb = { ...cards.get('Lapis Orb of Dragonkind'), ownerSeatId: 1 }
    const dragon = {
      id: 'test-dragon',
      name: 'Test Dragon',
      type_line: 'Creature — Dragon',
      mana_cost: '{U}',
      colors: ['U'],
      ownerSeatId: 1,
      power: '1',
      toughness: '1',
      keywords: [],
      oracle_text: '',
    }
    const seat: any = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      handCards: [dragon],
      mainDeck: [{ id: 'top-one' }, { id: 'top-two' }],
      battlefieldCards: [lapisOrb],
      graveyardCards: [],
      exileCards: [],
      deckCount: 2,
      exileCount: 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    }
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
    const ability = getCardActivatedAbilityDefinition(lapisOrb)?.activatedAbilities?.[0]
    expect(ability?.instructions).toContainEqual(legacy({
      type: 'addMana',
      seatId: 'controller',
      color: 'blue',
      amount: 1,
      spendEffect: { type: 'creatureSpellScry', spellType: 'dragon', count: 2 },
    }))
    expect(putObjectOnStack([seat], state, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      ownerSeatId: 1,
      sourceCardId: lapisOrb.id,
      cardSnapshot: lapisOrb,
      instructions: ability!.instructions.map((instruction) => ({
        ...instruction,
        seatId: 1,
      })),
      manaAbility: true,
    }).ok).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seat.landManaProvenance).toMatchObject([{
      color: 'blue',
      sourceCardId: lapisOrb.id,
      sourceSeatId: 1,
      effect: { type: 'creatureSpellScry', spellType: 'dragon', count: 2 },
    }])

    expect(castSpell(
      [seat],
      state,
      1,
      dragon.id,
      getCardSpellDefinition(dragon),
      {},
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(state.stack.at(-1)?.instructions).toEqual([
      legacy({ type: 'scry', seatId: 1, count: 2 }),
    ])
  })

  it('groups Coveted Jewel unblocked attackers by opponent and transfers the untapped Jewel', async () => {
    const { cards } = await loadCommanderCards()
    const jewel = { ...cards.get('Coveted Jewel'), ownerSeatId: 1, rotation: 90 }
    const firstAttacker = { id: 'attacker-one', type_line: 'Creature — Goblin' }
    const secondAttacker = { id: 'attacker-two', type_line: 'Creature — Goblin' }
    const libraryCards = [{ id: 'draw-one' }, { id: 'draw-two' }, { id: 'draw-three' }]
    const jewelController = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      handCards: [],
      mainDeck: [],
      battlefieldCards: [jewel],
      graveyardCards: [],
      exileCards: [],
      deckCount: 0,
      exileCount: 0,
    }
    const attackingPlayer: any = {
      id: 2,
      resumeToken: 'seat-two',
      lifeTotal: 40,
      handCards: [],
      mainDeck: libraryCards,
      battlefieldCards: [firstAttacker, secondAttacker],
      graveyardCards: [],
      exileCards: [],
      deckCount: libraryCards.length,
      exileCount: 0,
    }
    const seats = [jewelController, attackingPlayer]
    const state: any = {
      turnNumber: 1,
      activeSeatId: 2,
      rulesEnabled: true,
      step: 'declareBlockers',
      prioritySeatId: 2,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    const events = [firstAttacker, secondAttacker].map((attacker) => ({
      type: 'attacker-unblocked',
      cardId: attacker.id,
      seatId: 2,
      targetSeatId: 1,
    }))
    const definitions = flatBattlefieldTriggers(seats, events, state)
    expect(queueTriggeredAbilities(seats, state, events, definitions)).toBe(1)
    expect(state.stack.at(-1)?.instructions).toEqual([
      { ...compiled({ type: 'drawCards', seatId: 'eventSeat', count: 3 }), eventSeatId: 2 },
      { type: 'effectProgram', eventSeatId: 2,
        program: [{ op: 'giveControl', objects: { source: true }, to: { seat: { slot: 'eventSeatId' } }, untap: true }] },
    ])
    const resolution = resolveTopOfStack(seats, state)
    expect(resolution.ok).toBe(true)
    expect(resolution.events).toContainEqual({
      type: 'card-drawn',
      seatId: 2,
      cardId: 'draw-one',
    })
    expect(attackingPlayer.handCards.map((card) => card.id))
      .toEqual(['draw-three', 'draw-two', 'draw-one'])
    expect(attackingPlayer.battlefieldCards).toContain(jewel)
    expect(jewelController.battlefieldCards).not.toContain(jewel)
    expect(jewel.rotation).toBe(0)
  })

  it('draws three cards when Coveted Jewel enters', async () => {
    const { cards } = await loadCommanderCards()
    const jewel = { ...cards.get('Coveted Jewel'), ownerSeatId: 1 }
    const seat: any = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      handCards: [],
      mainDeck: [{ id: 'draw-one' }, { id: 'draw-two' }, { id: 'draw-three' }],
      battlefieldCards: [jewel],
      graveyardCards: [],
      exileCards: [],
      deckCount: 3,
      exileCount: 0,
    }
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
    const trigger = flatBattlefieldTriggers([seat], [{
      type: 'permanent-entered',
      cardId: jewel.id,
      seatId: 1,
      scryfallUri: 'local:coveted-jewel',
    }], state).find((ability) => ability.eventType === 'permanent-entered')
    expect(trigger?.instructions).toEqual([
      compiled({ type: 'drawCards', seatId: 'controller', count: 3 }),
    ])
    expect(putObjectOnStack([seat], state, 1, {
      kind: 'triggeredAbility',
      controllerSeatId: 1,
      ownerSeatId: 1,
      sourceCardId: jewel.id,
      cardSnapshot: jewel,
      instructions: [compiled({ type: 'drawCards', seatId: 1, count: 3 })],
    }).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.handCards.map((card) => card.id))
      .toEqual(['draw-three', 'draw-two', 'draw-one'])
  })

  it('supports Five Hundred Year Diary clue-scaled mana and sacrifice draw', async () => {
    const { cards } = await loadCommanderCards()
    const diary = { ...cards.get('Five Hundred Year Diary'), ownerSeatId: 1 }
    const clues = [
      { id: 'clue-one', type_line: 'Token Artifact — Clue', ownerSeatId: 1 },
      { id: 'clue-two', type_line: 'Token Artifact — Clue', ownerSeatId: 1 },
    ]
    const seat: any = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      handCards: [],
      mainDeck: [{ id: 'drawn-card' }],
      battlefieldCards: [diary, ...clues],
      graveyardCards: [],
      exileCards: [],
      deckCount: 1,
      exileCount: 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    }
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
    const abilities = getCardActivatedAbilityDefinition(diary)?.activatedAbilities
    expect(abilities).toHaveLength(2)
    expect(abilities?.[0]?.instructions).toContainEqual(legacy({
      type: 'addMana',
      seatId: 'controller',
      color: 'blue',
      amount: { kind: 'controlledSubtypeCount', subtype: 'clue' },
    }))
    expect(abilities?.[1]).toMatchObject({
      manaCost: { generic: 2 },
      sacrificeSource: true,
      instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })],
    })
    expect(activateLandAbility([seat], state, 1, diary.id, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.blue).toBe(3)
    expect(activateLandAbility([seat], state, 1, diary.id, 1).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.handCards.map((card) => card.id)).toEqual(['drawn-card'])
    expect(seat.manaCounters.blue).toBe(1)
    expect(seat.battlefieldCards).not.toContain(diary)
  })

  it('queues Caged Sun when a land ability produces its chosen color', async () => {
    const { cards } = await loadCommanderCards()
    const source = {
      ...cards.get('Caged Sun'),
      ownerSeatId: 1,
      chosenManaColor: 'green',
    }
    const forest = {
      id: 'forest',
      name: 'Forest',
      type_line: 'Basic Land — Forest',
      ownerSeatId: 1,
      colors: [],
      keywords: [],
      rotation: 0,
    }
    const seat: any = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      battlefieldCards: [source, forest],
    }
    const state: any = {
      rulesEnabled: true,
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    const production = tapBasicLandForMana([seat], state, 1, forest.id, 'green')
    expect(production.ok).toBe(true)
    expect(production.events).toContainEqual(expect.objectContaining({
      type: 'mana-produced',
      sourceCardId: forest.id,
      manaColors: ['green'],
      isLandAbility: true,
      isPermanentTappedForMana: true,
      isBasicLand: true,
    }))
    expect(queueTriggeredAbilities(
      [seat],
      state,
      production.events ?? [],
      flatBattlefieldTriggers([seat], production.events ?? [], state),
    )).toBe(1)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seat.manaCounters.green).toBe(2)
  })

  it('supports Lotus Bloom zero-cost Suspend and its time-counter entry', async () => {
    const { cards } = await loadCommanderCards()
    const source = { ...cards.get('Lotus Bloom'), ownerSeatId: 1 }
    const seat: any = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      handCards: [source],
      battlefieldCards: [],
      graveyardCards: [],
      exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    }
    const state: any = {
      rulesEnabled: true,
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      stack: [],
      continuousEffects: [],
    }
    expect(getCardSpellDefinition(source)).toMatchObject({
      noManaCost: true,
      permanentType: 'artifact',
    })
    expect(activateKeywordAbility([seat], state, 1, source.id, 'suspend').ok).toBe(true)
    expect(seat.handCards).toHaveLength(0)
    expect(seat.exileCards).toContainEqual(expect.objectContaining({
      id: source.id,
      suspendInExile: true,
      timeCounters: 3,
      suspendControllerSeatId: 1,
    }))
  })

  it('tracks Brass Infiniscope only until the first X-cost spell each turn', async () => {
    const { cards } = await loadCommanderCards()
    const source = { ...cards.get('Brass Infiniscope'), ownerSeatId: 1 }
    const seat: any = {
      id: 1,
      resumeToken: 'seat-one',
      battlefieldCards: [source],
    }
    const state: any = {
      rulesEnabled: true,
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      stack: [],
      continuousEffects: [],
    }
    const nonXSpell = {
      type: 'spell-cast',
      seatId: 1,
      spellColors: ['red'],
      spellHasXCost: false,
    }
    expect(queueTriggeredAbilities(
      [seat],
      state,
      [nonXSpell],
      flatBattlefieldTriggers([seat], [nonXSpell], state),
    )).toBe(0)
    expect(source.triggeredAbilityTurnNumber).toBeUndefined()

    const xSpell = {
      type: 'spell-cast',
      seatId: 1,
      spellColors: ['red'],
      spellHasXCost: true,
      xValue: 5,
    }
    expect(queueTriggeredAbilities(
      [seat],
      state,
      [xSpell],
      flatBattlefieldTriggers([seat], [xSpell], state),
    )).toBe(1)
    expect(asExecuted(state.stack[0]?.instructions)).toEqual([
      compiled({ type: 'drawCards', seatId: 'controller', count: 1 }),
      legacy({ type: 'gainLife', seatId: 1, amount: 2 }),
    ])
    expect(source.triggeredAbilityTurnNumber).toBe(1)
    expect(queueTriggeredAbilities(
      [seat],
      state,
      [{ ...xSpell, xValue: 8 }],
      flatBattlefieldTriggers([seat], [{ ...xSpell, xValue: 8 }], state),
    )).toBe(0)
  })

  it('offers Ancient Cornucopia life gain once for each colored spell turn', async () => {
    const { cards } = await loadCommanderCards()
    for (const [choice, expectedLife] of [['yes', 43], ['no', 40]] as const) {
      const source = { ...cards.get('Ancient Cornucopia'), ownerSeatId: 1 }
      const seat: any = {
        id: 1,
        resumeToken: 'seat-one',
        lifeTotal: 40,
        battlefieldCards: [source],
      }
      const state: any = {
        rulesEnabled: true,
        turnNumber: 1,
        activeSeatId: 1,
        prioritySeatId: 1,
        stack: [],
        continuousEffects: [],
      }
      const event = {
        type: 'spell-cast',
        seatId: 1,
        spellColors: ['blue', 'red', 'green'],
      }
      expect(queueTriggeredAbilities(
        [seat],
        state,
        [event],
        flatBattlefieldTriggers([seat], [event], state),
      )).toBe(1)
      expect(resolveTopOfStack([seat], state)).toMatchObject({
        ok: true,
        pendingKeywordChoice: true,
      })
      expect(state.pendingKeywordChoice).toMatchObject({
        kind: 'effect-decision',
        decision: { type: 'yesNo', chooserSeatId: 1, prompt: 'You may gain 3 life.' },
      })
      // The effect engine continues resolution as soon as the choice is made.
      expect(resolvePendingKeywordChoice([seat], state, 1, { value: choice }).ok).toBe(true)
      expect(state.stack).toEqual([])
      expect(seat.lifeTotal).toBe(expectedLife)
      expect(source.triggeredAbilityTurnNumber).toBe(1)
    }
  })

  it('applies color and colorless creature bonuses only to matching creatures', async () => {
    const { cards } = await loadCommanderCards()
    const source = {
      ...cards.get('Caged Sun'),
      chosenManaColor: 'green',
      ownerSeatId: 1,
      rotation: 0,
    }
    const greenCreature = {
      id: 'green-creature',
      ownerSeatId: 1,
      type_line: 'Creature — Elf',
      colors: ['green'],
      power: '2',
      toughness: '2',
      keywords: [],
    }
    const blueCreature = {
      ...greenCreature,
      id: 'blue-creature',
      colors: ['blue'],
    }
    const seats = [{
      id: 1,
      battlefieldCards: [source, greenCreature, blueCreature],
    }]
    const effects = getBattlefieldContinuousEffects(seats)
    expect(deriveCardCharacteristics(greenCreature, effects, seats).power).toBe(3)
    expect(deriveCardCharacteristics(blueCreature, effects, seats).power).toBe(2)
  })

  it('applies Gauntlet and Forsaken Monument creature bonuses to their legal sets', async () => {
    const { cards } = await loadCommanderCards()
    const gauntlet = { ...cards.get('Gauntlet of Power'), ownerSeatId: 1, chosenManaColor: 'green' }
    const might = { ...cards.get('Gauntlet of Might'), ownerSeatId: 1 }
    const monument = { ...cards.get('Forsaken Monument'), ownerSeatId: 1 }
    const greenCreature = {
      id: 'green-creature',
      ownerSeatId: 1,
      type_line: 'Creature — Elf',
      colors: ['green'],
      power: '2',
      toughness: '2',
      keywords: [],
    }
    const redCreature = {
      ...greenCreature,
      id: 'red-creature',
      colors: ['red'],
    }
    const colorlessCreature = {
      ...greenCreature,
      id: 'colorless-creature',
      colors: [],
    }
    const seats = [{
      id: 1,
      battlefieldCards: [
        gauntlet, might, monument, greenCreature, redCreature, colorlessCreature,
      ],
    }]
    const effects = getBattlefieldContinuousEffects(seats)
    expect(deriveCardCharacteristics(greenCreature, effects, seats).power).toBe(3)
    expect(deriveCardCharacteristics(redCreature, effects, seats).power).toBe(3)
    expect(deriveCardCharacteristics(colorlessCreature, effects, seats).power).toBe(4)
  })

  it('keeps entry-tapped colorless mana abilities available in structured definitions', async () => {
    const { cards } = await loadCommanderCards()
    for (const name of ['Coldsteel Heart', 'Ebony Fly']) {
      const definition = getCardActivatedAbilityDefinition(cards.get(name))
      expect(definition?.activatedAbilities, name).toHaveLength(name === 'Ebony Fly' ? 2 : 1)
      expect(definition?.activatedAbilities?.[0]?.manaAbility, name).toBe(true)
    }
  })

  it('animates Guardian Idol and Izzet Keyrune as artifact creatures until end of turn', async () => {
    const { cards } = await loadCommanderCards()
    for (const [name, manaCounters, expected] of [
      ['Guardian Idol', { colorless: 2 }, { power: 2, toughness: 2, subtype: 'Golem', colors: [] }],
      ['Izzet Keyrune', { blue: 1, red: 1 }, {
        power: 2,
        toughness: 1,
        subtype: 'Elemental',
        colors: ['blue', 'red'],
      }],
    ] as const) {
      const source = { ...cards.get(name), ownerSeatId: 1, rotation: 0 }
      const seat: any = {
        id: 1,
        resumeToken: 'seat-one',
        lifeTotal: 40,
        handCards: [],
        mainDeck: [],
        battlefieldCards: [source],
        graveyardCards: [],
        exileCards: [],
        manaCounters: {
          white: 0,
          blue: 0,
          black: 0,
          red: 0,
          green: 0,
          colorless: 0,
          ...manaCounters,
        },
      }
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
      expect(getCardActivatedAbilityDefinition(source)?.activatedAbilities).toHaveLength(2)
      expect(activateLandAbility([seat], state, 1, source.id, 1).ok).toBe(true)
      expect(resolveTopOfStack([seat], state).ok).toBe(true)
      const characteristics = deriveCardCharacteristics(source, state.continuousEffects, [seat])
      expect(characteristics.typeLine).toMatch(/Artifact Creature/)
      expect(characteristics.typeLine).toContain(expected.subtype)
      expect(characteristics.power).toBe(expected.power)
      expect(characteristics.toughness).toBe(expected.toughness)
      expect(characteristics.colors).toEqual(expected.colors)
      expireEndOfTurnEffects(state, [seat])
      expect(deriveCardCharacteristics(source, state.continuousEffects, [seat]).typeLine)
        .not.toMatch(/Artifact Creature/)
    }
  })

  it('rolls Ebony Fly and applies the chosen temporary flying creature result', async () => {
    const { cards } = await loadCommanderCards()
    const fly = { ...cards.get('Ebony Fly'), ownerSeatId: 1, rotation: 0 }
    const seat: any = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      handCards: [],
      mainDeck: [],
      battlefieldCards: [fly],
      graveyardCards: [],
      exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 },
    }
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
    expect(activateLandAbility([seat], state, 1, fly.id, 1).ok).toBe(true)
    expect(resolveTopOfStack([seat], state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    const roll = Number(/rolled (\d)/.exec(state.pendingKeywordChoice?.decision?.prompt ?? '')?.[1])
    expect(roll).toBeGreaterThanOrEqual(1)
    expect(roll).toBeLessThanOrEqual(6)
    expect(resolvePendingKeywordChoice([seat], state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    const characteristics = deriveCardCharacteristics(fly, state.continuousEffects, [seat])
    expect(characteristics.typeLine, JSON.stringify(state.continuousEffects))
      .toMatch(/Artifact Creature — Insect/)
    expect(characteristics.power).toBe(roll)
    expect(characteristics.toughness).toBe(roll)
    expect(characteristics.keywords).toContain('Flying')
    expireEndOfTurnEffects(state, [seat])
    expect(deriveCardCharacteristics(fly, state.continuousEffects, [seat]).typeLine)
      .not.toMatch(/Artifact Creature/)
  })

  it('grants flying to another attacking creature from Ebony Fly', async () => {
    const { cards } = await loadCommanderCards()
    const fly = {
      ...cards.get('Ebony Fly'),
      ownerSeatId: 1,
      type_line: 'Artifact Creature — Insect',
      power: 2,
      toughness: 2,
    }
    const attacker = {
      id: 'other-attacker',
      name: 'Other Attacker',
      ownerSeatId: 1,
      type_line: 'Creature — Bird',
      power: 2,
      toughness: 2,
      colors: [],
      keywords: [],
    }
    const seat: any = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      battlefieldCards: [fly, attacker],
    }
    const opponent = { id: 2, resumeToken: 'seat-two', battlefieldCards: [] }
    const seats = [seat, opponent]
    const event = {
      type: 'creature-attacks',
      cardId: fly.id,
      sourceCardId: fly.id,
      targetSeatId: opponent.id,
    }
    const state: any = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'declareAttackers',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      attackers: [
        { cardId: fly.id, defenderSeatId: opponent.id },
        { cardId: attacker.id, defenderSeatId: opponent.id },
      ],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    const abilities = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.candidateCards?.map((card) => card.id))
      .toContain(attacker.id)
    expect(triggerTargetView(state)?.candidateCards?.map((card) => card.id))
      .not.toContain(fly.id)
    expect(resolvePendingKeywordChoice(seats, state, seat.id, {
      value: attacker.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(attacker, state.continuousEffects, seats, state).keywords)
      .toContain('Flying')
  })

  it('lets Izzet Keyrune controllers accept or decline its combat-damage draw and discard', async () => {
    const { cards } = await loadCommanderCards()
    for (const choice of ['draw', 'decline'] as const) {
      const keyrune = { ...cards.get('Izzet Keyrune'), ownerSeatId: 1 }
      const discarded = { id: 'discarded-card', name: 'Discarded card', ownerSeatId: 1 }
      const seat: any = {
        id: 1,
        resumeToken: 'seat-one',
        lifeTotal: 40,
        handCards: [discarded],
        mainDeck: [{ id: 'keyrune-draw', name: 'Drawn card', ownerSeatId: 1 }],
        battlefieldCards: [keyrune],
        graveyardCards: [],
        exileCards: [],
      }
      const opponent = { id: 2, battlefieldCards: [], graveyardCards: [] }
      const seats = [seat, opponent]
      const state: any = {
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
      const event = {
        type: 'damage-dealt',
        sourceCardId: keyrune.id,
        targetSeatId: opponent.id,
        combatDamage: true,
        sourceIsCreature: true,
      }
      const abilities = flatBattlefieldTriggers(seats, [event], state)
      expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
      expect(resolveTopOfStack(seats, state)).toMatchObject({
        ok: true,
        pendingKeywordChoice: true,
      })
      expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
      expect(resolvePendingKeywordChoice(seats, state, seat.id, { value: choice === 'draw' ? 'yes' : 'no' }).ok)
        .toBe(true)
      if (choice === 'draw') {
        expect(seat.handCards.map((card) => card.id)).toContain('keyrune-draw')
        expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
        expect(resolvePendingKeywordChoice(seats, state, seat.id, {
          value: discarded.id,
        }).ok).toBe(true)
        expect(seat.graveyardCards.map((card) => card.id)).toContain(discarded.id)
      } else {
        expect(seat.mainDeck).toHaveLength(1)
        expect(seat.handCards).toEqual([discarded])
      }
    }
  })

  it('requires and stores a chosen color before Caged Sun enters', async () => {
    const { cards } = await loadCommanderCards()
    const source = {
      ...cards.get('Caged Sun'),
      ownerSeatId: 1,
      colors: [],
    }
    const seat: any = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      handCards: [],
      battlefieldCards: [],
      graveyardCards: [],
      exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    }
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
    const spell = getCardSpellDefinition(source)
    expect(spell).not.toBeNull()
    expect(putObjectOnStack([seat], state, 1, {
      kind: 'spell',
      controllerSeatId: 1,
      ownerSeatId: 1,
      sourceCardId: source.id,
      cardSnapshot: source,
      permanentType: 'artifact',
      instructions: spell!.instructions,
    }).ok).toBe(true)

    expect(resolveTopOfStack([seat], state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(seat.battlefieldCards).toHaveLength(0)
    expect(resolvePendingKeywordChoice([seat], state, 1, { value: 'G' }).ok).toBe(true)
    expect(seat.battlefieldCards[0]?.chosenManaColor).toBe('green')
  })

  it("lets Machine God's Effigy copy a creature on entry without becoming a creature", async () => {
    const { cards } = await loadCommanderCards()
    const effigy = { ...cards.get("Machine God's Effigy"), ownerSeatId: 1 }
    const creature = {
      id: 'copy-target',
      name: 'Front Name',
      type_line: 'Creature — Human',
      mana_cost: '{3}',
      cmc: 3,
      colors: ['green'],
      keywords: [],
      power: 1,
      toughness: 1,
      oracle_text: '',
      isTransformed: true,
      card_faces: [
        {
          name: 'Front Name',
          type_line: 'Creature — Human',
          mana_cost: '{1}{G}',
          colors: ['green'],
          keywords: [],
          power: '1',
          toughness: '1',
          oracle_text: '',
        },
        {
          name: 'Backside Beast',
          type_line: 'Creature — Beast',
          mana_cost: '',
          colors: ['green'],
          keywords: ['Trample'],
          power: '3',
          toughness: '3',
          oracle_text: '{T}: Add {G}.',
        },
      ],
      ownerSeatId: 2,
    }
    const seat: any = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      handCards: [],
      battlefieldCards: [creature],
      graveyardCards: [],
      exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    }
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
    const spell = getCardSpellDefinition(effigy)
    expect(spell?.instructions).toContainEqual(expect.objectContaining({ type: 'effectProgram',
      program: expect.arrayContaining([expect.objectContaining({ mark: 'effigyCopiedCreature' })]) }))
    expect(putObjectOnStack([seat], state, 1, {
      kind: 'spell',
      controllerSeatId: 1,
      ownerSeatId: 1,
      sourceCardId: effigy.id,
      cardSnapshot: effigy,
      permanentType: 'artifact',
      instructions: spell!.instructions,
    }).ok).toBe(true)
    expect(resolveTopOfStack([seat], state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice?.decision?.options).toEqual([
      expect.objectContaining({ value: creature.id }), { value: 'decline', label: 'Decline' }])
    expect(resolvePendingKeywordChoice([seat], state, 1, {
      value: 'not-a-candidate',
    }).ok).toBe(false)
    expect(resolvePendingKeywordChoice([seat], state, 1, {
      value: creature.id,
    }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    const enteredEffigy: any = seat.battlefieldCards.find((card) => card.id === effigy.id)
    expect(enteredEffigy).toMatchObject({
      name: 'Backside Beast',
      type_line: 'Artifact — Beast',
      power: '3',
      toughness: '3',
      colors: ['green'],
      keywords: ['Trample'],
      oracle_text: '{T}: Add {G}.\n{T}: Add {U}.',
      machineGodEffigyCopied: true,
    })
    expect(enteredEffigy).not.toHaveProperty('card_faces')
    expect(deriveCardCharacteristics(enteredEffigy, [], [seat], state).typeLine)
      .toBe('Artifact — Beast')
    const copiedAbilities = getCardActivatedAbilityDefinition(enteredEffigy)?.activatedAbilities
    expect(copiedAbilities).toHaveLength(2)
    const greenAbilityIndex = copiedAbilities?.findIndex((ability) =>
      ability.instructions?.some((instruction) =>
        manaOf(instruction)?.color === 'green')) ?? -1
    expect(greenAbilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility([seat], state, 1, enteredEffigy.id, greenAbilityIndex).ok)
      .toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.green).toBe(1)
    enteredEffigy.rotation = 0
    const blueAbilityIndex = copiedAbilities?.findIndex((ability) =>
      ability.instructions?.some((instruction) =>
        manaOf(instruction)?.color === 'blue')) ?? -1
    expect(blueAbilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility([seat], state, 1, enteredEffigy.id, blueAbilityIndex).ok)
      .toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.blue).toBe(1)

    const noCreatureSeat = {
      ...seat,
      battlefieldCards: [],
      handCards: [],
      graveyardCards: [],
      exileCards: [],
    }
    const noCreatureState = {
      ...state,
      stack: [],
      pendingKeywordChoice: null,
      prioritySeatId: 1,
    }
    const ordinaryEffigy = { ...effigy, id: 'effigy-without-creatures' }
    expect(putObjectOnStack([noCreatureSeat], noCreatureState, 1, {
      kind: 'spell',
      controllerSeatId: 1,
      ownerSeatId: 1,
      sourceCardId: ordinaryEffigy.id,
      cardSnapshot: ordinaryEffigy,
      permanentType: 'artifact',
      instructions: spell!.instructions,
    }).ok).toBe(true)
    expect(resolveTopOfStack([noCreatureSeat], noCreatureState).ok).toBe(true)
    expect(noCreatureSeat.battlefieldCards[0]).toMatchObject({
      name: "Machine God's Effigy",
      type_line: 'Artifact',
    })
  })

  it('requires exactly two legal lands for Khalni Gem and returns them to hand', async () => {
    const { cards } = await loadCommanderCards()
    const source = { ...cards.get('Khalni Gem'), ownerSeatId: 1 }
    const lands = ['land-one', 'land-two', 'land-three'].map((id) => ({
      id,
      name: id,
      type_line: 'Land',
      ownerSeatId: 1,
      colors: [],
      keywords: [],
    }))
    const seat: any = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      handCards: [],
      mainDeck: [],
      battlefieldCards: [source, ...lands],
      graveyardCards: [],
      exileCards: [],
      deckCount: 0,
      handCount: 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    }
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
    const enterTrigger = flatBattlefieldTriggers([seat], [{
      type: 'permanent-entered',
      cardId: source.id,
      seatId: 1,
      scryfallUri: 'local:khalni-gem',
    }], state)[0]
    expect(enterTrigger?.instructions).toEqual([expect.objectContaining({ type: 'effectProgram' })])
    expect(putObjectOnStack([seat], state, 1, {
      kind: 'triggeredAbility',
      controllerSeatId: 1,
      ownerSeatId: 1,
      sourceCardId: source.id,
      cardSnapshot: source,
      instructions: enterTrigger!.instructions,
    }).ok).toBe(true)

    expect(resolveTopOfStack([seat], state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(resolvePendingKeywordChoice([seat], state, 1, {
      values: ['land-one'],
    }).ok).toBe(false)
    expect(resolvePendingKeywordChoice([seat], state, 1, {
      values: ['land-one', 'land-one'],
    }).ok).toBe(false)
    expect(resolvePendingKeywordChoice([seat], state, 1, {
      values: ['land-one', 'not-a-candidate'],
    }).ok).toBe(false)
    const returnChoice = resolvePendingKeywordChoice([seat], state, 1, {
      values: ['land-one', 'land-three'],
    })
    expect(returnChoice.ok).toBe(true)
    expect(state.pendingKeywordChoice).toBeNull()
    expect(seat.handCards.map((card) => card.id).sort()).toEqual(['land-one', 'land-three'])
    expect(seat.battlefieldCards.map((card) => card.id)).toEqual([source.id, 'land-two'])
  })
})
