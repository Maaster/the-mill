import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
import { legacy, entryChoice } from './support/compiled'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { getBattlefieldContinuousEffects, getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardRuleDefinition, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { markSeatLostLifeThisTurn } from '../server/rules-state.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'

const gameState = (): any => ({ turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
  prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
  stack: [], rulesEnabled: true })
const player = (overrides: Record<string, any> = {}): any => ({ id: 1, resumeToken: 'seat-1', lifeTotal: 30,
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  battlefieldCards: [], graveyardCards: [], handCards: [], exileCards: [], mainDeck: [], ...overrides })
const artifact = (name: string, oracle_text = ''): any => ({ id: name, name, type_line: 'Artifact',
  oracle_text, ownerSeatId: 1, rotation: 0, tokens: [] })

const names = ['Riptide Replicator', 'Sarpadian Empires, Vol. VII', 'Sequence Engine', 'Serpent Generator', 'Servo Schematic', 'Shrine of Loyal Legions', 'Simulacrum Synthesizer', 'Snake Basket', 'Soul Foundry', 'Soul Separator', 'Spawning Pit', 'Staff of the Storyteller', 'Stone Idol Generator', 'Sultai Monument', 'Summoning Station', 'Temur Monument', 'The Book of Exalted Deeds', 'The Book of Vile Darkness', 'The Circle of Loyalty', 'The Fire Crystal', 'The Hive', 'The Ooze', 'The Skullspore Nexus', 'Thopter Shop', 'Throne of Empires', 'Titan Forge', 'Trigon of Infestation', "Urabrask's Forge", "Volrath's Laboratory", 'Wand of the Elements']

describe('artifact token creation rules in issue #221', () => {
  it('audits every Commander-legal Oracle profile in the 30-card slice', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const quotedNames = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
      keyword_costs, oracle_text, produced_mana, card_faces, legalities FROM cards WHERE name IN (${quotedNames})`)
    const failures: string[] = []
    const legalNames = new Set<string>()
    let profileCount = 0
    try {
      for (const row of result[0]?.values ?? []) {
        const [name, typeLine, cmc, manaCost, colors, keywords, keywordValues, keywordCosts,
          oracleText, producedMana, cardFaces, legalities] = row as string[]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        legalNames.add(name)
        const profile: any = { id: name, name, type_line: typeLine, cmc, mana_cost: manaCost,
          colors: JSON.parse(colors || '[]'), keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'), keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text: oracleText, produced_mana: JSON.parse(producedMana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]'), rotation: 0, tokens: [] }
        profileCount++
        const seat = { id: 1, battlefieldCards: [profile] }
        const compiled = getCardActivatedAbilityDefinition(profile)?.activatedAbilities?.length
          || getCardSpellDefinition(profile) || getCardRuleDefinition(profile)?.continuousEffects?.length
          || getBattlefieldContinuousEffects([seat]).length || flatBattlefieldTriggers([seat]).length
        if (!compiled) failures.push(`${name}: ${oracleText}`)
      }
    } finally { database.close() }
    expect([...legalNames].sort()).toEqual([...names].sort())
    expect(profileCount).toBeGreaterThanOrEqual(names.length)
    expect(failures).toEqual([])
  })

  it('Sultai and Temur Monuments sacrifice themselves for their authored tokens', () => {
    const cases = [
      { name: 'Sultai Monument', oracle: 'When this artifact enters, search your library for a basic Swamp, Forest, or Island card, reveal it, put it into your hand, then shuffle.\n{2}{B}{G}{U}, {T}, Sacrifice this artifact: Create two 2/2 black Zombie Druid creature tokens. Activate only as a sorcery.',
        mana: { white: 0, blue: 1, black: 1, red: 0, green: 1, colorless: 2 }, token: 'Zombie Druid',
        count: 2, power: 2, toughness: 2 },
      { name: 'Temur Monument', oracle: 'When this artifact enters, search your library for a basic Forest, Island, or Mountain card, reveal it, put it into your hand, then shuffle.\n{3}{G}{U}{R}, {T}, Sacrifice this artifact: Create a 5/5 green Elephant creature token. Activate only as a sorcery.',
        mana: { white: 0, blue: 1, black: 0, red: 1, green: 1, colorless: 3 }, token: 'Elephant',
        count: 1, power: 5, toughness: 5 },
    ]
    for (const item of cases) {
      const controller = player({ manaCounters: item.mana })
      const game = gameState()
      const source = artifact(item.name, item.oracle)
      controller.battlefieldCards.push(source)
      expect(flatBattlefieldTriggers([controller]).some((ability: any) =>
        ability.sourceCardId === source.id && ability.eventType === 'permanent-entered')).toBe(true)
      const activation = activateLandAbility([controller], game, 1, source.id, 0)
      expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
      expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
      expect(controller.battlefieldCards).not.toContain(source)
      const tokens = controller.battlefieldCards.filter((permanent: any) => permanent.isToken
        && permanent.name === item.token)
      expect(tokens).toHaveLength(item.count)
      expect(tokens[0]).toMatchObject({ power: item.power, toughness: item.toughness })
    }
  })

  it('creates the scaled charge-counter tokens from Titan Forge and Trigon of Infestation', () => {
    const controller = player({ manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 4, colorless: 8 } })
    const game = gameState()
    const forge = { ...artifact('Titan Forge', '{3}, {T}: Put a charge counter on this artifact.\n{T}, Remove three charge counters from this artifact: Create a 9/9 colorless Golem artifact creature token.'), chargeCounters: 2 }
    const trigon = { ...artifact('Trigon of Infestation', 'This artifact enters with three charge counters on it.\n{G}{G}, {T}: Put a charge counter on this artifact.\n{2}, {T}, Remove a charge counter from this artifact: Create a 1/1 green Phyrexian Insect creature token with infect.'), chargeCounters: 3 }
    controller.battlefieldCards.push(forge, trigon)
    expect(activateLandAbility([controller], game, 1, forge.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(forge.chargeCounters).toBe(3)
    forge.rotation = 0
    const forgeActivation = activateLandAbility([controller], game, 1, forge.id, 1)
    expect(forgeActivation, JSON.stringify(forgeActivation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(activateLandAbility([controller], game, 1, trigon.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(trigon.chargeCounters).toBe(4)
    trigon.rotation = 0
    expect(activateLandAbility([controller], game, 1, trigon.id, 1)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.filter((item: any) => item.isToken)
      .map((item: any) => [item.name, item.power, item.toughness])).toEqual([
      ['Golem', 9, 9], ['Phyrexian Insect', 1, 1],
    ])
    expect(controller.battlefieldCards).toContain(forge)
    expect(controller.battlefieldCards).toContain(trigon)
    expect(controller.battlefieldCards.some((item: any) => item.name === 'Phyrexian Insect'
      && item.keywords.includes('Infect'))).toBe(true)
  })

  it('Servo Schematic creates a Servo when it enters and when it reaches the graveyard', () => {
    const controller = player()
    const game = gameState()
    const schematic = artifact('Servo Schematic',
      'When this artifact enters or is put into a graveyard from the battlefield, create a 1/1 colorless Servo artifact creature token.')
    controller.battlefieldCards.push(schematic)
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'permanent-entered',
      cardId: schematic.id, seatId: 1, typeLine: 'Artifact' }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.some((item: any) => item.isToken && item.name === 'Servo')).toBe(true)
    controller.battlefieldCards.splice(controller.battlefieldCards.indexOf(schematic), 1)
    controller.graveyardCards.push(schematic)
    const leaveDefinitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'permanent-left-battlefield',
      cardId: schematic.id, seatId: 1, destination: 'graveyard', typeLine: 'Artifact' }], leaveDefinitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, leaveDefinitions)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.filter((item: any) => item.isToken && item.name === 'Servo')).toHaveLength(2)
  })

  it('Riptide Replicator creates a chosen-color, chosen-type token sized by its charge counters', () => {
    const controller = player({ manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 4 } })
    const game = gameState()
    const replicator = { ...artifact('Riptide Replicator'), chosenCreatureType: 'Golem',
      chosenManaColor: 'red', chargeCounters: 3 }
    controller.battlefieldCards.push(replicator)
    const result = activateLandAbility([controller], game, 1, replicator.id, 0)
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.find((item: any) => item.isToken)).toMatchObject({
      name: 'Golem', type_line: 'Token Creature — Golem', colors: ['R'], power: 3, toughness: 3,
    })
  })

  it('Soul Separator exiles one creature and creates the modified copy plus the power/toughness Zombie', () => {
    const controller = player({ manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 5 } })
    const game = gameState()
    const separator = artifact('Soul Separator')
    const target: any = { id: 'grave-creature', name: 'Elvish Visionary',
      type_line: 'Creature — Elf Shaman', power: 1, toughness: 1, cmc: 2, colors: ['G'], ownerSeatId: 1 }
    controller.battlefieldCards.push(separator)
    controller.graveyardCards.push(target)
    const result = activateLandAbility([controller], game, 1, separator.id, 0,
      undefined, undefined, undefined, undefined, target.id)
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    const resolve = resolveTopOfStack([controller], game)
    expect(resolve, JSON.stringify(resolve)).toMatchObject({ ok: true })
    expect(controller.exileCards).toContain(target)
    expect(controller.battlefieldCards.filter((item: any) => item.isToken)).toMatchObject([
      { name: 'Elvish Visionary', power: 1, toughness: 1, type_line: 'Token Creature — Elf Shaman Spirit',
        keywords: ['Flying'] },
      { name: 'Zombie', power: 1, toughness: 1, type_line: 'Token Creature — Zombie', colors: ['B'] },
    ])
  })

  it('Shrine of Loyal Legions gains charge counters on upkeep and white spell casts', () => {
    const controller = player()
    const game = gameState()
    const shrine = artifact('Shrine of Loyal Legions')
    controller.battlefieldCards.push(shrine)
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'upkeep-begins', seatId: 1 }], definitions)).toBe(1)
    const resolveResult = resolveTopOfStack([controller], game, definitions)
    expect(resolveResult).toMatchObject({ ok: true })
    expect(shrine.chargeCounters).toBe(1)
    expect(queueTriggeredAbilities([controller], game, [{ type: 'spell-cast', seatId: 1,
      spellColors: ['white'] }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(shrine.chargeCounters).toBe(2)
  })

  it('The Circle of Loyalty creates a vigilant Knight after its controller casts a legendary spell', () => {
    const controller = player()
    const game = gameState()
    const circle = artifact('The Circle of Loyalty', 'Whenever you cast a legendary spell, create a 2/2 white Knight creature token with vigilance.')
    controller.battlefieldCards.push(circle)
    const event = { type: 'spell-cast', seatId: 1, cardId: 'legendary-spell',
      typeLine: 'Legendary Sorcery' }
    const definitions = flatBattlefieldTriggers([controller], [event], game)
    expect(queueTriggeredAbilities([controller], game, [event], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.find((permanent: any) => permanent.isToken)).toMatchObject({
      name: 'Knight', type_line: 'Token Creature — Knight', power: 2, toughness: 2,
      colors: ['W'], keywords: ['Vigilance'],
    })
  })

  it('Simulacrum Synthesizer creates a Construct on another artifact entry that has mana value 3 or more', () => {
    const controller = player()
    const game = gameState()
    const synthesizer = artifact('Simulacrum Synthesizer')
    const artifactThree: any = { id: 'artifact-three', name: 'Artifact Three', type_line: 'Artifact', cmc: 3 }
    controller.battlefieldCards.push(synthesizer, artifactThree)
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'permanent-entered', cardId: artifactThree.id,
      seatId: 1, typeLine: 'Artifact', manaValue: 3 }], definitions)).toBe(1)
    const result = resolveTopOfStack([controller], game, definitions)
    expect(result).toMatchObject({ ok: true })
    const construct: any = controller.battlefieldCards.find((item: any) => item.isToken)
    expect(construct).toBeDefined()
    expect(construct.oracle_text).toContain('+1/+1 for each artifact you control')
    refreshBattlefieldRuleEffects([controller], game)
    expect(deriveCardCharacteristics(construct, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 3, toughness: 3 })
  })

  it('Stone Idol Generator gives energy when one of your creatures attacks', () => {
    const controller = player()
    const game = gameState()
    const generator = artifact('Stone Idol Generator')
    const attacker: any = { id: 'attacker', name: 'Attacker', type_line: 'Creature — Soldier' }
    controller.battlefieldCards.push(generator, attacker)
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'creature-attacks', cardId: attacker.id,
      seatId: 1, typeLine: attacker.type_line }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(controller.energyCounters).toBe(1)
  })

  it('Staff of the Storyteller makes a Spirit when it enters and tracks each creature token created', () => {
    const controller = player({ manaCounters: { white: 1, blue: 0, black: 0, red: 0,
      green: 0, colorless: 0 } })
    const game = gameState()
    const staff = artifact('Staff of the Storyteller', 'When this artifact enters, create a 1/1 white Spirit creature token with flying.\nWhenever you create one or more creature tokens, put a story counter on this artifact.\n{W}, {T}, Remove a story counter from this artifact: Draw a card.')
    controller.battlefieldCards.push(staff)
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'permanent-entered',
      cardId: staff.id, seatId: 1, typeLine: 'Artifact' }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.some((item: any) => item.isToken && item.name === 'Spirit')).toBe(true)
    expect(game.stack).toHaveLength(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(staff.storyCounters).toBe(1)
    controller.mainDeck.push({ id: 'staff-draw', name: 'Forest', type_line: 'Basic Land — Forest' } as any)
    expect(activateLandAbility([controller], game, 1, staff.id, 0)).toMatchObject({ ok: true })
    expect(staff.storyCounters ?? 0).toBe(0)
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.handCards.some((item: any) => item.id === 'staff-draw')).toBe(true)
  })

  it('Thopter Shop draws only once per turn when one or more artifact creatures you control die', () => {
    const controller = player({ manaCounters: { white: 1, blue: 0, black: 0, red: 0,
      green: 0, colorless: 2 } })
    const game = gameState()
    const shop = artifact('Thopter Shop')
    controller.battlefieldCards.push(shop)
    expect(activateLandAbility([controller], game, 1, shop.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards).toContain(shop)
    expect(controller.battlefieldCards.some((item: any) => item.isToken && item.name === 'Thopter')).toBe(true)
    controller.mainDeck.push({ id: 'draw-me', name: 'Forest', type_line: 'Basic Land — Forest' } as any)
    const definitions = flatBattlefieldTriggers([controller], [], game)
    const death = (id: string) => ({ type: 'creature-died', seatId: 1, cardId: id,
      typeLine: 'Artifact Creature — Thopter', isToken: true })
    expect(queueTriggeredAbilities([controller], game, [death('thopter-one')], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(controller.handCards.some((item: any) => item.id === 'draw-me')).toBe(true)
    controller.mainDeck.push({ id: 'not-drawn', name: 'Island', type_line: 'Basic Land — Island' } as any)
    expect(queueTriggeredAbilities([controller], game, [death('thopter-two')], definitions)).toBe(0)
    expect(controller.mainDeck).toHaveLength(1)
  })

  it('Urabrask’s Forge adds an oil counter and makes a temporary Horror for its new counter total', () => {
    const controller = player()
    const game = gameState()
    const forge = artifact("Urabrask's Forge")
    controller.battlefieldCards.push(forge)
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'beginning-of-combat', seatId: 1 }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    const horror: any = controller.battlefieldCards.find((item: any) => item.isToken)
    expect(forge.oilCounters).toBe(1)
    expect(horror).toMatchObject({ name: 'Phyrexian Horror', power: 1, toughness: 1,
      sacrificeAtNextEndStepTurnNumber: 1 })
    expect(horror.keywords).toEqual(expect.arrayContaining(['Haste', 'Trample']))
  })

  it('The Book of Exalted Deeds makes an Angel at end step after at least three life was gained', () => {
    const controller = player()
    const game = gameState()
    const book = artifact('The Book of Exalted Deeds')
    controller.battlefieldCards.push(book)
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'life-changed', seatId: 1, delta: 3 }], definitions)).toBe(0)
    expect(queueTriggeredAbilities([controller], game, [{ type: 'end-step-begins', seatId: 1 }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.find((item: any) => item.isToken)).toMatchObject({
      name: 'Angel', power: 3, toughness: 3, type_line: 'Token Creature — Angel',
    })
  })

  it('The Book of Vile Darkness makes a Zombie at end step after its controller loses two life', () => {
    const controller = player()
    const game = gameState()
    controller.battlefieldCards.push(artifact('The Book of Vile Darkness'))
    markSeatLostLifeThisTurn(game, 1, [controller], 2)
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'end-step-begins', seatId: 1 }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.find((item: any) => item.isToken)).toMatchObject({
      name: 'Zombie', power: 2, toughness: 2, type_line: 'Token Creature — Zombie', colors: ['B'],
    })
  })

  it('The Book of Vile Darkness exiles the two named artifacts and creates Vecna', () => {
    const controller = player()
    const game = gameState()
    const book = artifact('The Book of Vile Darkness')
    const eye = artifact('Eye of Vecna')
    const hand = artifact('Hand of Vecna')
    controller.battlefieldCards.push(book, eye, hand)
    const activation = activateLandAbility([controller], game, 1, book.id, 0, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, [eye.id, hand.id])
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(controller.exileCards.map((item: any) => item.name).sort())
      .toEqual(['Eye of Vecna', 'Hand of Vecna', 'The Book of Vile Darkness'])
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.find((item: any) => item.name === 'Vecna')).toMatchObject({
      type_line: 'Token Legendary Creature — Zombie God', colors: ['B'],
      power: 8, toughness: 8, keywords: ['Indestructible'], isToken: true,
    })
  })

  it('The Ooze creates one Mutagen for each +1/+1 counter on a creature that leaves', () => {
    const controller = player()
    const game = gameState()
    controller.battlefieldCards.push(artifact('The Ooze'))
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'permanent-left-battlefield',
      seatId: 1, cardId: 'creature-left', typeLine: 'Creature — Ooze', plusOneCounters: 2,
      destination: 'graveyard' }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.filter((item: any) => item.isToken && item.name === 'Mutagen'))
      .toHaveLength(2)
  })

  it('The Skullspore Nexus scales its Fungus Dinosaur to the combined power of your nontoken creatures that died together', () => {
    const controller = player()
    const game = gameState()
    controller.battlefieldCards.push(artifact('The Skullspore Nexus'))
    const definitions = flatBattlefieldTriggers([controller])
    const deaths = [2, 3].map((power, index) => ({ type: 'creature-died', seatId: 1,
      cardId: `dead-${index}`, typeLine: 'Creature — Beast', power, isToken: false }))
    expect(queueTriggeredAbilities([controller], game, deaths, definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.find((item: any) => item.isToken)).toMatchObject({
      name: 'Fungus Dinosaur', power: 5, toughness: 5,
    })
  })

  it('compiles X counters and the entry choices for the selected creature-token engines', () => {
    const replicator: any = { ...artifact('Riptide Replicator'), type_line: 'Artifact', mana_cost: '{X}{4}',
      oracle_text: 'As this artifact enters, choose a color and a creature type.\nThis artifact enters with X charge counters on it.\n{4}, {T}: Create an X/X creature token of the chosen color and type, where X is the number of charge counters on this artifact.' }
    const empires: any = { ...artifact('Sarpadian Empires, Vol. VII'), type_line: 'Artifact — Book',
      mana_cost: '{3}', oracle_text: 'As this artifact enters, choose white Citizen, blue Camarid, black Thrull, red Goblin, or green Saproling.\n{3}, {T}: Create a 1/1 creature token of the chosen color and type.' }
    const foundry: any = { ...artifact('Soul Foundry'), mana_cost: '{4}',
      oracle_text: 'Imprint — When this artifact enters, you may exile a creature card from your hand.\n{X}, {T}: Create a token that\'s a copy of the exiled card. X is the mana value of that card.' }
    expect(getCardSpellDefinition(replicator)).toMatchObject({ variableManaCost: true,
      entryCounterFromX: { counterType: 'charge' },
      instructions: expect.arrayContaining([entryChoice('chosenManaColor'),
        entryChoice('chosenCreatureType')]) })
    expect(getCardSpellDefinition(empires)?.instructions)
      .toContainEqual(legacy({ type: 'effectProgram', program: [{ do: 'chooseOption', chooser: 'you', bind: 'sarpadianType', prompt: 'Choose a color and creature type.', from: { values: [{ value: 'white Citizen', label: 'white Citizen' }, { value: 'blue Camarid', label: 'blue Camarid' }, { value: 'black Thrull', label: 'black Thrull' }, { value: 'red Goblin', label: 'red Goblin' }, { value: 'green Saproling', label: 'green Saproling' }] } }, { do: 'if', condition: { chosen: 'sarpadianType', value: 'white Citizen' }, then: [{ op: 'recordEntryChoice', field: 'chosenManaColor', value: 'white' }, { op: 'recordEntryChoice', field: 'chosenCreatureType', value: 'Citizen' }] }, { do: 'if', condition: { chosen: 'sarpadianType', value: 'blue Camarid' }, then: [{ op: 'recordEntryChoice', field: 'chosenManaColor', value: 'blue' }, { op: 'recordEntryChoice', field: 'chosenCreatureType', value: 'Camarid' }] }, { do: 'if', condition: { chosen: 'sarpadianType', value: 'black Thrull' }, then: [{ op: 'recordEntryChoice', field: 'chosenManaColor', value: 'black' }, { op: 'recordEntryChoice', field: 'chosenCreatureType', value: 'Thrull' }] }, { do: 'if', condition: { chosen: 'sarpadianType', value: 'red Goblin' }, then: [{ op: 'recordEntryChoice', field: 'chosenManaColor', value: 'red' }, { op: 'recordEntryChoice', field: 'chosenCreatureType', value: 'Goblin' }] }, { do: 'if', condition: { chosen: 'sarpadianType', value: 'green Saproling' }, then: [{ op: 'recordEntryChoice', field: 'chosenManaColor', value: 'green' }, { op: 'recordEntryChoice', field: 'chosenCreatureType', value: 'Saproling' }] }] }))
    expect(getCardSpellDefinition(foundry)?.instructions)
      .toContainEqual(expect.objectContaining({ type: 'effectProgram',
        program: expect.arrayContaining([expect.objectContaining({ mark: 'cardImprintedFromHand' })]) }))
  })

  it('Sarpadian Empires records a selected token type when it enters', () => {
    const controller = player({ manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 3 } })
    const game = gameState()
    const empires: any = { ...artifact('Sarpadian Empires, Vol. VII'), type_line: 'Artifact — Book',
      mana_cost: '{3}', oracle_text: 'As this artifact enters, choose white Citizen, blue Camarid, black Thrull, red Goblin, or green Saproling.\n{3}, {T}: Create a 1/1 creature token of the chosen color and type.' }
    controller.handCards.push(empires)
    expect(castSpell([controller], game, 1, empires.id, getCardSpellDefinition(empires))).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(game.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice([controller], game, 1, { value: 'white Citizen' })).toMatchObject({ ok: true })
    const permanent = controller.battlefieldCards.find((item: any) => item.name === empires.name)
    expect(permanent).toMatchObject({ chosenManaColor: 'white', chosenCreatureType: 'Citizen' })
  })

  it('Soul Foundry imprints a creature from hand and makes a token copy for its mana value', () => {
    const controller = player({ manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 4 } })
    const game = gameState()
    const foundry: any = { ...artifact('Soul Foundry'), mana_cost: '{4}',
      oracle_text: 'Imprint — When this artifact enters, you may exile a creature card from your hand.\n{X}, {T}: Create a token that\'s a copy of the exiled card. X is the mana value of that card.' }
    const creature: any = { id: 'imprinted-bear', name: 'Bear', type_line: 'Creature — Bear',
      mana_cost: '{1}{G}', cmc: 2, power: '2', toughness: '2', colors: ['G'], keywords: [], ownerSeatId: 1 }
    controller.handCards.push(foundry, creature)
    expect(castSpell([controller], game, 1, foundry.id, getCardSpellDefinition(foundry))).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(game.pendingKeywordChoice?.decision?.options).toEqual([
      expect.objectContaining({ value: creature.id }), { value: 'decline', label: 'Decline' }])
    expect(resolvePendingKeywordChoice([controller], game, 1, { value: creature.id })).toMatchObject({ ok: true })
    expect(game.stack).toHaveLength(0)
    const permanent: any = controller.battlefieldCards.find((item: any) => item.name === 'Soul Foundry')
    expect(permanent.imprintedCardId).toBe(creature.id)
    expect(controller.exileCards).toContain(creature)
    expect(controller.handCount).toBe(controller.handCards.length)
    expect(controller.exileCount).toBe(controller.exileCards.length)
    controller.manaCounters.colorless = 2
    const foundryActivation = activateLandAbility([controller], game, 1, permanent.id, 0, undefined, 2)
    expect(foundryActivation, JSON.stringify(foundryActivation)).toMatchObject({ ok: true })
    const foundryResolve = resolveTopOfStack([controller], game)
    expect(foundryResolve, JSON.stringify(foundryResolve)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.find((item: any) => item.isToken)).toMatchObject({
      name: 'Bear', power: '2', toughness: '2', type_line: 'Token Creature — Bear',
    })
  })

  it('Sequence Engine exiles the X-mana-value creature card and makes a Fractal with X counters', () => {
    const controller = player({ manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 2 } })
    const game = gameState()
    const engine = artifact('Sequence Engine')
    const target: any = { id: 'x-creature', name: 'Bear', type_line: 'Creature — Bear',
      power: 2, toughness: 2, cmc: 2, colors: ['G'], ownerSeatId: 1 }
    controller.battlefieldCards.push(engine)
    controller.graveyardCards.push(target)
    expect(activateLandAbility([controller], game, 1, engine.id, 0,
      undefined, 2, undefined, undefined, target.id)).toMatchObject({ ok: true })
    const resolve = resolveTopOfStack([controller], game)
    expect(resolve, JSON.stringify(resolve)).toMatchObject({ ok: true })
    expect(controller.exileCards).toContain(target)
    const fractal: any = controller.battlefieldCards.find((item: any) => item.isToken)
    expect(fractal).toMatchObject({ name: 'Fractal', power: 0, toughness: 0,
      plusOneCounters: 2, colors: ['G', 'U'] })
  })

  it('Snake Basket creates the chosen number of Snakes and sacrifices itself', () => {
    const controller = player({ manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 3 } })
    const game = gameState()
    const basket = artifact('Snake Basket', '{X}, Sacrifice this artifact: Create X 1/1 green Snake creature tokens. Activate only as a sorcery.')
    controller.battlefieldCards.push(basket)
    expect(activateLandAbility([controller], game, 1, basket.id, 0, undefined, 3)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.some((item: any) => item.id === basket.id)).toBe(false)
    expect(controller.battlefieldCards.filter((item: any) => item.isToken && item.name === 'Snake')).toHaveLength(3)
  })

  it('Serpent Generator makes a Snake whose combat damage gives poison', () => {
    const controller = player({ manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 4 } })
    const opponent = player({ id: 2 })
    const game = gameState()
    const generator = artifact('Serpent Generator', '{4}, {T}: Create a 1/1 colorless Snake artifact creature token. It has "Whenever this creature deals damage to a player, that player gets a poison counter." (A player with ten or more poison counters loses the game.)')
    controller.battlefieldCards.push(generator)
    expect(activateLandAbility([controller, opponent], game, 1, generator.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller, opponent], game)).toMatchObject({ ok: true })
    const snake: any = controller.battlefieldCards.find((item: any) => item.isToken)
    expect(snake.oracle_text).toContain('gets a poison counter')
    const definitions = flatBattlefieldTriggers([controller, opponent], [], game)
    expect(queueTriggeredAbilities([controller, opponent], game, [{ type: 'damage-dealt',
      sourceCardId: snake.id, sourceSeatId: 1, seatId: 1, targetSeatId: 2, sourceIsCreature: true,
      combatDamage: true, amount: 1 }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller, opponent], game, definitions)).toMatchObject({ ok: true })
    expect(opponent.poisonCounters).toBe(1)
  })

  it('The Ooze exiles a creature card to make a Mutagen that can add a +1/+1 counter', () => {
    const controller = player({ manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 1 } })
    const game = gameState()
    const ooze = artifact('The Ooze')
    const creature: any = { id: 'graveyard-creature', name: 'Bear', type_line: 'Creature — Bear',
      power: 2, toughness: 2, ownerSeatId: 1 }
    const target: any = { id: 'target-creature', name: 'Elf', type_line: 'Creature — Elf',
      power: 1, toughness: 1, ownerSeatId: 1 }
    controller.battlefieldCards.push(ooze, target)
    controller.graveyardCards.push(creature)
    const oozeActivation = activateLandAbility([controller], game, 1, ooze.id, 0,
      undefined, undefined, undefined, undefined, creature.id)
    expect(oozeActivation, JSON.stringify(oozeActivation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.exileCards).toContain(creature)
    const mutagen: any = controller.battlefieldCards.find((item: any) => item.isToken)
    expect(mutagen.name).toBe('Mutagen')
    const mutagenActivation = activateLandAbility([controller], game, 1, mutagen.id, 0, target.id)
    expect(mutagenActivation, JSON.stringify(mutagenActivation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.some((item: any) => item.id === mutagen.id)).toBe(false)
    expect(target.plusOneCounters).toBe(1)
  })

  it('Summoning Station makes a Pincher and untaps when an artifact reaches a graveyard', () => {
    const controller = player()
    const game = gameState()
    const station = artifact('Summoning Station', '{T}: Create a 2/2 colorless Pincher creature token.\nWhenever an artifact is put into a graveyard from the battlefield, you may untap this artifact.')
    controller.battlefieldCards.push(station)
    expect(activateLandAbility([controller], game, 1, station.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.some((item: any) => item.isToken && item.name === 'Pincher')).toBe(true)
    expect(controller.battlefieldCards).toContain(station)
    const definitions = flatBattlefieldTriggers([controller], [], game)
    expect(queueTriggeredAbilities([controller], game, [{ type: 'permanent-left-battlefield',
      seatId: 1, cardId: 'artifact-left', typeLine: 'Artifact', destination: 'graveyard' }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(game.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo' })
    expect(resolvePendingKeywordChoice([controller], game, 1, { value: 'yes' }, definitions)).toMatchObject({ ok: true })
    expect(station.rotation).toBe(0)
  })

  it('lets you decline Summoning Station’s optional untap trigger', () => {
    const controller = player()
    const game = gameState()
    const station: any = { ...artifact('Summoning Station', 'Whenever an artifact is put into a graveyard from the battlefield, you may untap this artifact.'), rotation: 90 }
    controller.battlefieldCards.push(station)
    const event = { type: 'permanent-left-battlefield', seatId: 1, cardId: 'artifact-left',
      typeLine: 'Artifact', destination: 'graveyard' }
    const definitions = flatBattlefieldTriggers([controller], [event], game)
    expect(queueTriggeredAbilities([controller], game, [event], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice([controller], game, 1, { value: 'no' }, definitions)).toMatchObject({ ok: true })
    expect(station.rotation).toBe(90)
  })

  it('The Hive, Circle of Loyalty, and Throne of Empires create their specified Soldier tokens', () => {
    const controller = player({ manaCounters: { white: 1, blue: 0, black: 0, red: 0,
      green: 0, colorless: 9 } })
    const game = gameState()
    const hive = artifact('The Hive', '{5}, {T}: Create a 1/1 colorless Insect artifact creature token with flying named Wasp. (It can\'t be blocked except by creatures with flying or reach.)')
    const circle = artifact('The Circle of Loyalty', 'Affinity for Knights (This spell costs {1} less to cast for each Knight you control.)\nCreatures you control get +1/+1.\nWhenever you cast a legendary spell, create a 2/2 white Knight creature token with vigilance.\n{3}{W}, {T}: Create a 2/2 white Knight creature token with vigilance.')
    const throne = artifact('Throne of Empires', '{1}, {T}: Create a 1/1 white Soldier creature token. Create five of those tokens instead if you control artifacts named Crown of Empires and Scepter of Empires.')
    controller.battlefieldCards.push(hive, circle, throne,
      { ...artifact('Crown of Empires'), name: 'Crown of Empires' },
      { ...artifact('Scepter of Empires'), name: 'Scepter of Empires' })
    for (const [source, index] of [[hive, 0], [circle, 0], [throne, 0]] as any[]) {
      const activation = activateLandAbility([controller], game, 1, source.id, index)
      expect(activation, `${source.name}: ${JSON.stringify(activation)}`).toMatchObject({ ok: true })
      expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    }
    expect(controller.battlefieldCards.filter((item: any) => item.isToken)
      .map((item: any) => item.name)).toEqual(['Wasp', 'Knight', 'Soldier', 'Soldier', 'Soldier', 'Soldier', 'Soldier'])
    const wasp: any = controller.battlefieldCards.find((item: any) => item.isToken && item.name === 'Wasp')
    expect(wasp).toMatchObject({ type_line: 'Token Artifact Creature — Insect', power: 1, toughness: 1 })
    expect(deriveCardCharacteristics(wasp, game.continuousEffects, [controller], game).keywords).toContain('Flying')
    expect(controller.battlefieldCards).toContain(hive)
    expect(controller.battlefieldCards).toContain(circle)
    expect(controller.battlefieldCards).toContain(throne)
  })

  it('Throne of Empires creates one Soldier without the Crown and Scepter', () => {
    const controller = player({ manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 1 } })
    const game = gameState()
    const throne = artifact('Throne of Empires', '{1}, {T}: Create a 1/1 white Soldier creature token. Create five of those tokens instead if you control artifacts named Crown of Empires and Scepter of Empires.')
    controller.battlefieldCards.push(throne)
    expect(activateLandAbility([controller], game, 1, throne.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.filter((item: any) => item.isToken && item.name === 'Soldier'))
      .toHaveLength(1)
  })

  it('The Fire Crystal copies a creature you control and schedules the token for end-step sacrifice', () => {
    const controller = player({ manaCounters: { white: 0, blue: 0, black: 0, red: 2,
      green: 0, colorless: 4 } })
    const game = gameState()
    const crystal = artifact('The Fire Crystal')
    const creature: any = { id: 'target-creature', name: 'Bear', type_line: 'Creature — Bear',
      power: '2', toughness: '2', colors: ['G'], keywords: [], ownerSeatId: 1 }
    controller.battlefieldCards.push(crystal, creature)
    const fireCrystalActivation = activateLandAbility([controller], game, 1, crystal.id, 0, creature.id)
    expect(fireCrystalActivation, JSON.stringify(fireCrystalActivation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    const copy = controller.battlefieldCards.find((item: any) => item.isToken)
    expect(copy).toMatchObject({ name: 'Bear', power: '2', toughness: '2', type_line: 'Creature — Bear' })
    expect(copy.sacrificeAtNextEndStepTurnNumber).toBe(1)
    expect(controller.battlefieldCards).toContain(crystal)
  })

  it('Wand of the Elements sacrifices the chosen Island or Mountain while creating its Elemental', () => {
    const controller = player()
    const game = gameState()
    const wand = artifact('Wand of the Elements', '{T}, Sacrifice an Island: Create a 2/2 blue Elemental creature token with flying.\n{T}, Sacrifice a Mountain: Create a 3/3 red Elemental creature token.')
    const island: any = { id: 'island', name: 'Island', type_line: 'Basic Land — Island' }
    const mountain: any = { id: 'mountain', name: 'Mountain', type_line: 'Basic Land — Mountain' }
    controller.battlefieldCards.push(wand, island, mountain)
    expect(activateLandAbility([controller], game, 1, wand.id, 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, [island.id])).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards).not.toContain(island)
    expect(controller.battlefieldCards).toContain(mountain)
    expect(controller.battlefieldCards).toContain(wand)
    expect(controller.battlefieldCards.find((item: any) => item.isToken)).toMatchObject({
      name: 'Elemental', power: 2, toughness: 2, colors: ['U'], keywords: ['Flying'],
    })
    wand.rotation = 0
    expect(activateLandAbility([controller], game, 1, wand.id, 1, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, [mountain.id])).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards).not.toContain(mountain)
    expect(controller.battlefieldCards.filter((item: any) => item.isToken).at(-1)).toMatchObject({
      name: 'Elemental', power: 3, toughness: 3, colors: ['R'], keywords: [],
    })
  })

  it('Spawning Pit converts a sacrificed creature into counters and two counters into a Spawn', () => {
    const controller = player({ manaCounters: { white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 1 } })
    const game = gameState()
    const pit: any = { ...artifact('Spawning Pit'), chargeCounters: 2 }
    const creature: any = { id: 'sacrificed-creature', name: 'Bear',
      type_line: 'Creature — Bear', power: 2, toughness: 2, ownerSeatId: 1 }
    controller.battlefieldCards.push(pit, creature)
    expect(activateLandAbility([controller], game, 1, pit.id, 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, [creature.id])).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards).toContain(pit)
    expect(controller.graveyardCards).toContain(creature)
    expect(pit.chargeCounters).toBe(3)
    expect(activateLandAbility([controller], game, 1, pit.id, 1)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(pit.chargeCounters).toBe(1)
    expect(controller.battlefieldCards.find((item: any) => item.isToken)).toMatchObject({
      name: 'Spawn', power: 2, toughness: 2, type_line: 'Token Artifact Creature — Spawn',
    })
  })
})
