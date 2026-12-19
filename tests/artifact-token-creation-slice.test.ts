import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { legacy } from './support/compiled'
import { getBattlefieldContinuousEffects, getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardRuleDefinition } from '../server/card-rules.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { AUTHORED_CARD_DEFINITIONS } from '../server/card-scripts/authored/index.mjs'

const authoredOracle = (name: string) => AUTHORED_CARD_DEFINITIONS.find((definition) => definition.name === name)!.oracleText

// Run an activated ability's instructions directly, filling its target slot.
function runAbility(seats: any[], game: any, stack: any, source: any, index: number, targetCardId?: string) {
  const ability = getCardActivatedAbilityDefinition(source, seats)!.activatedAbilities[index]
  const events: any[] = []
  for (const instruction of ability.instructions) {
    const filled = instruction.targetCardId === 'targetCard' ? { ...instruction, targetCardId } : instruction
    expect(executeRuleInstruction(seats, game, stack, filled, events)).toBeNull()
  }
  return events
}

const card = (name: string, type_line: string, oracle_text: string): any => ({
  id: name, name, type_line, oracle_text, ownerSeatId: 1, rotation: 0, tokens: [],
})

describe('artifact token creation rules in issue #219', () => {
  it('Churning Reservoir keeps its upkeep oil trigger and creates a Goblin after oil changed this turn', () => {
    const controller: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true, oilCounterChangedThisTurn: 1 }
    const reservoir = card('Churning Reservoir', 'Artifact', authoredOracle('Churning Reservoir'))
    controller.battlefieldCards.push(reservoir)
    expect(flatBattlefieldTriggers([controller]).some((ability: any) =>
      ability.sourceCardId === reservoir.id && ability.eventType === 'upkeep-begins')).toBe(true)
    const activation = activateLandAbility([controller], game, 1, reservoir.id, 0)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.find((permanent: any) => permanent.isToken
      && permanent.name === 'Phyrexian Goblin')).toMatchObject({ power: 1, toughness: 1,
      colors: ['R'], type_line: 'Token Creature — Phyrexian Goblin' })
  })

  it('Churning Reservoir targets another nontoken artifact for its upkeep oil counter', () => {
    const controller: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [],
      graveyardCards: [], exileCards: [], handCards: [], battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'beginning', prioritySeatId: 1,
      passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [], stack: [], rulesEnabled: true }
    const reservoir = card('Churning Reservoir', 'Artifact', authoredOracle('Churning Reservoir'))
    const target: any = { id: 'target', name: 'Other Artifact', type_line: 'Artifact', ownerSeatId: 1 }
    controller.battlefieldCards.push(reservoir, target)
    const event = { type: 'upkeep-begins', seatId: 1 }
    const definitions = flatBattlefieldTriggers([controller], [event], game)
    expect(queueTriggeredAbilities([controller], game, [event], definitions)).toBe(1)
    expect(triggerTargetView(game)).toMatchObject({ kind: 'triggerTarget' })
    expect(resolvePendingKeywordChoice([controller], game, 1, { value: target.id }, definitions))
      .toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(target.oilCounters).toBe(1)
  })

  it('audits every Commander-legal Oracle profile in the 30-card slice', async () => {
    const names = [
      'Abzan Monument', 'Aether Refinery', 'Animation Module', 'Automated Assembly Line',
      'Baku Altar', 'Balloon Stand', 'Birthing Boughs', 'Bottle of Suleiman', 'Cellar Door',
      'Chitterspitter', 'Chocobo Racetrack', 'Churning Reservoir', 'Clown Extruder',
      "Cogworker's Puzzleknot", 'Combine Chrysalis', 'Conversion Chamber', 'Cursecloth Wrappings',
      'Desecrated Tomb', 'Dino DNA', 'Dollhouse of Horrors', 'Echo Chamber', 'Esoteric Duplicator',
      'Essence Anchor', 'Experimental Synthesizer', 'Geometric Nexus', "God-Pharaoh's Gift",
      'Golem Foundry', "Grim Reaper's Scythe", 'Halo Fountain', 'Hammer of Purphoros',
    ]
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values, keyword_costs,
        oracle_text, produced_mana, card_faces, legalities
      FROM cards WHERE name IN (${escapedNames})
    `)
    const supportedNames = new Set<string>()
    const failures: string[] = []
    let profileCount = 0
    try {
      for (const row of result[0]?.values ?? []) {
        const [name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
          keywordCosts, oracleText, producedMana, cardFaces, legalities] = row as [
          string, string, number, string, string, string, string, string, string, string, string, string,
        ]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        supportedNames.add(name)
        const profile = { id: name, name, type_line: typeLine, cmc, mana_cost: manaCost,
          colors: JSON.parse(colors || '[]'), keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'), keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text: oracleText, produced_mana: JSON.parse(producedMana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]'), rotation: 0, tokens: [] }
        const seat = { id: 1, battlefieldCards: [profile] }
        profileCount += 1
        const compiled = getCardActivatedAbilityDefinition(profile)?.activatedAbilities?.length
          || getCardRuleDefinition(profile)?.continuousEffects?.length
          || getBattlefieldContinuousEffects([seat]).length
          || flatBattlefieldTriggers([seat]).length
        if (!compiled) failures.push(`${name}: ${oracleText}`)
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual([...names].sort())
    expect(profileCount).toBeGreaterThanOrEqual(names.length)
    expect(failures).toEqual([])
  })

  it.each([
    ['Automated Assembly Line', 'Artifact', authoredOracle('Automated Assembly Line')],
    ['Baku Altar', 'Artifact', authoredOracle('Baku Altar')],
    ['Balloon Stand', 'Artifact', 'Visit — Choose one — Create a 1/1 red Balloon creature token with flying, or sacrifice a Balloon token to give target creature flying until end of turn.'],
    ['Birthing Boughs', 'Artifact', authoredOracle('Birthing Boughs')],
    ['Bottle of Suleiman', 'Artifact', '{1}, Sacrifice this artifact: Flip a coin. If you win the flip, create a 5/5 colorless Djinn artifact creature token with flying. If you lose the flip, this artifact deals 5 damage to you.'],
    ['Cellar Door', 'Artifact', '{3}, {T}: Target player puts the bottom card of their library into their graveyard. If it\'s a creature card, you create a 2/2 black Zombie creature token.'],
    ['Clown Extruder', 'Artifact', 'Visit — Create a 1/1 white Clown Robot artifact creature token.'],
    ['Chitterspitter', 'Artifact', authoredOracle('Chitterspitter')],
    ['Combine Chrysalis', 'Artifact', '{2}{G}{U}, {T}, Sacrifice a token: Create a 4/4 green Beast creature token. Activate only as a sorcery.'],
    ['Conversion Chamber', 'Artifact', '{2}, {T}: Exile target artifact card from your graveyard and put a charge counter on this artifact. {2}, {T}, Remove a charge counter from this artifact: Create a 3/3 colorless Phyrexian Golem artifact creature token.'],
    ['Echo Chamber', 'Artifact', '{4}, {T}: Create a token that\'s a copy of target creature an opponent controls. It gains haste. Exile it at the beginning of the next end step. Activate only as a sorcery.'],
    ['Esoteric Duplicator', 'Artifact — Clue', 'Whenever you sacrifice another artifact, you may pay {2}. If you do, create a token that\'s a copy of that artifact at the beginning of the next end step. {2}, Sacrifice this artifact: Draw a card.'],
    ['Experimental Synthesizer', 'Artifact', '{2}{R}, Sacrifice this artifact: Create a 2/2 white Samurai creature token with vigilance. Activate only as a sorcery.'],
    ['Golem Foundry', 'Artifact', authoredOracle('Golem Foundry')],
    ["Grim Reaper's Scythe", 'Artifact', authoredOracle("Grim Reaper's Scythe")],
    ['Hammer of Purphoros', 'Enchantment Artifact', '{2}{R}, {T}, Sacrifice a land: Create a 3/3 colorless Golem enchantment artifact creature token.'],
  ])('compiles %s token ability', (name, typeLine, text) => {
    expect(getCardActivatedAbilityDefinition(card(name, typeLine, text))?.activatedAbilities?.length).toBeGreaterThan(0)
  })

  it('Birthing Boughs spends four mana and creates a Changeling Shapeshifter', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 },
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const boughs = card('Birthing Boughs', 'Artifact', authoredOracle('Birthing Boughs'))
    s.battlefieldCards.push(boughs)
    expect(activateLandAbility([s], game, 1, boughs.id, 0)).toMatchObject({ ok: true })
    expect(s.manaCounters.colorless).toBe(0)
    expect(boughs.rotation).toBe(90)
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.find((permanent: any) => permanent.isToken)).toMatchObject({
      name: 'Shapeshifter', type_line: 'Token Creature — Shapeshifter', power: 2, toughness: 2,
      colors: [], keywords: ['Changeling'], isToken: true,
    })
  })

  it('Automated Assembly Line spends three energy for a tapped Robot', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, energyCounters: 3,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const assemblyLine = card('Automated Assembly Line', 'Artifact', authoredOracle('Automated Assembly Line'))
    s.battlefieldCards.push(assemblyLine)
    expect(activateLandAbility([s], game, 1, assemblyLine.id, 0)).toMatchObject({ ok: true })
    expect(s.energyCounters).toBe(0)
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.find((permanent: any) => permanent.isToken)).toMatchObject({
      name: 'Robot', type_line: 'Token Artifact Creature — Robot', power: 3, toughness: 3,
      colors: [], isToken: true, rotation: 90,
    })
  })

  it('Chitterspitter spends green mana and taps to create a Squirrel', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 },
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const spitter = card('Chitterspitter', 'Artifact', authoredOracle('Chitterspitter'))
    s.battlefieldCards.push(spitter)
    expect(activateLandAbility([s], game, 1, spitter.id, 0)).toMatchObject({ ok: true })
    expect(s.manaCounters.green).toBe(0)
    expect(spitter.rotation).toBe(90)
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.find((permanent: any) => permanent.isToken)).toMatchObject({
      name: 'Squirrel', type_line: 'Token Creature — Squirrel', power: 1, toughness: 1,
      colors: ['G'], isToken: true,
    })
  })

  it('Baku Altar spends a ki counter and two mana to create a Spirit', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const altar = { ...card('Baku Altar', 'Artifact', authoredOracle('Baku Altar')), counters: { ki: 1 } }
    s.battlefieldCards.push(altar)
    expect(activateLandAbility([s], game, 1, altar.id, 0)).toMatchObject({ ok: true })
    expect(altar.counters.ki ?? 0).toBe(0)
    expect(s.manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.find((permanent: any) => permanent.isToken)).toMatchObject({
      name: 'Spirit', type_line: 'Token Creature — Spirit', power: 1, toughness: 1,
      colors: [], isToken: true,
    })
  })

  it('Golem Foundry spends three charge counters to create a Golem', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const foundry: any = { ...card('Golem Foundry', 'Artifact', authoredOracle('Golem Foundry')), chargeCounters: 3 }
    s.battlefieldCards.push(foundry)
    expect(activateLandAbility([s], game, 1, foundry.id, 0)).toMatchObject({ ok: true })
    expect(foundry.chargeCounters ?? 0).toBe(0)
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.find((permanent: any) => permanent.isToken)).toMatchObject({
      name: 'Golem', type_line: 'Token Artifact Creature — Golem', power: 3, toughness: 3,
      colors: [], isToken: true,
    })
  })

  it('Golem Foundry adds a charge counter when its controller casts an artifact spell', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const foundry: any = { ...card('Golem Foundry', 'Artifact', authoredOracle('Golem Foundry')) }
    s.battlefieldCards.push(foundry)
    const event = { type: 'spell-cast', seatId: 1, cardId: 'artifact-spell', typeLine: 'Artifact' }
    const triggers = flatBattlefieldTriggers([s], [event], game)
    expect(queueTriggeredAbilities([s], game, [event], triggers)).toBe(1)
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(game.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo' })
    expect(resolvePendingKeywordChoice([s], game, 1, { value: 'yes' })).toMatchObject({ ok: true })
    expect(foundry.counters?.charge ?? foundry.chargeCounters ?? 0).toBe(1)
  })

  it('Golem Foundry lets its controller decline its artifact spell trigger', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const foundry: any = { ...card('Golem Foundry', 'Artifact', authoredOracle('Golem Foundry')) }
    s.battlefieldCards.push(foundry)
    const event = { type: 'spell-cast', seatId: 1, cardId: 'artifact-spell', typeLine: 'Artifact' }
    const triggers = flatBattlefieldTriggers([s], [event], game)
    expect(queueTriggeredAbilities([s], game, [event], triggers)).toBe(1)
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice([s], game, 1, { value: 'no' })).toMatchObject({ ok: true })
    expect(foundry.counters?.charge ?? foundry.chargeCounters ?? 0).toBe(0)
  })

  it('Baku Altar makes ki counters optional after Spirit or Arcane spells', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const altar: any = { ...card('Baku Altar', 'Artifact', authoredOracle('Baku Altar')) }
    s.battlefieldCards.push(altar)
    const event = { type: 'spell-cast', seatId: 1, cardId: 'spirit-spell', typeLine: 'Instant — Spirit' }
    const triggers = flatBattlefieldTriggers([s], [event], game)
    expect(queueTriggeredAbilities([s], game, [event], triggers)).toBe(1)
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice([s], game, 1, { value: 'no' })).toMatchObject({ ok: true })
    expect(altar.counters?.ki ?? 0).toBe(0)
  })

  it('compiles the token creation and keyword abilities on Combine Chrysalis', () => {
    const definition = getCardRuleDefinition(card('Combine Chrysalis', 'Artifact',
      'Creature tokens you control have flying.'))
    expect(definition?.continuousEffects).toContainEqual(expect.objectContaining({
      targetSelector: 'creatureTokensYouControl', layer: 'ability',
      operation: { type: 'addKeyword', keyword: 'Flying' },
    }))
  })

  it('embalms a creature with Cursecloth Wrappings and buffs controlled Zombies', () => {
    const definition = getCardActivatedAbilityDefinition(card('Cursecloth Wrappings', 'Artifact',
      'Zombies you control get +1/+1. {X}, {T}: Exile target creature card with mana value X from your graveyard. Create a token that\'s a copy of that card, except it\'s a white Zombie in addition to its other types and colors. Activate only as a sorcery.'))
    expect(definition?.activatedAbilities?.[0]).toMatchObject({ manaCostX: true, sorcerySpeed: true,
      graveyardTargetFilter: 'creature' })
    const controller: any = { id: 1, battlefieldCards: [], graveyardCards: [], mainDeck: [] }
    const game: any = { turnNumber: 1, continuousEffects: [] }
    const creature = { id: 'elf', name: 'Elf', type_line: 'Creature — Elf Druid', cmc: 2,
      power: '2', toughness: '2', colors: ['G'], keywords: ['Reach'] }
    controller.graveyardCards.push(creature)
    const events: any[] = []
    executeRuleInstruction([controller], game, { id: 'stack', controllerSeatId: 1 }, {
      type: 'effectProgram', program: [{ op: 'createGraveyardCopyToken', card: creature.id, manaValue: 2,
        spec: { power: 4, toughness: 4, addSubtype: 'Zombie', addColor: 'W' } }],
    }, events)
    expect(controller.battlefieldCards[0]).toMatchObject({ isToken: true, power: '4', toughness: '4',
      colors: ['G', 'W'], keywords: ['Reach'], type_line: 'Token Creature — Elf Druid Zombie' })
    expect(getBattlefieldContinuousEffects([{ id: 1, battlefieldCards: [card('Cursecloth Wrappings',
      'Artifact', 'Zombies you control get +1/+1.')] }])).toContainEqual(expect.objectContaining({
      targetSelector: 'creaturesOfSubtypeYouControl', requiredSubtype: 'Zombie',
      operation: { type: 'modifyPowerToughness', power: 1, toughness: 1 },
    }))
  })

  it('imprints a creature with Dino DNA and creates a 6/6 Dinosaur token copy', () => {
    const controller: any = { id: 1, battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }
    const game: any = { turnNumber: 2, continuousEffects: [] }
    const source = card('Dino DNA', 'Artifact', authoredOracle('Dino DNA'))
    const target: any = { id: 'creature', name: 'Ancient Bear', type_line: 'Creature — Bear', cmc: 3,
      power: '3', toughness: '3', colors: ['G'], keywords: ['Reach'] }
    controller.battlefieldCards.push(source)
    controller.graveyardCards.push(target)
    const stack: any = { id: 'stack', controllerSeatId: 1, sourceCardId: source.id }
    runAbility([controller], game, stack, source, 0, target.id)
    runAbility([controller], game, stack, source, 1)
    expect(source.imprintedCardId).toBe(target.id)
    expect(controller.exileCards).toContain(target)
    expect(controller.graveyardCount).toBe(controller.graveyardCards.length)
    expect(controller.exileCount).toBe(controller.exileCards.length)
    expect(controller.battlefieldCards[1]).toMatchObject({ isToken: true, power: '6', toughness: '6',
      colors: ['G'], keywords: ['Reach', 'Trample'], type_line: 'Token Creature — Dinosaur' })
  })

  it('Dollhouse creates a Construct copy that scales with Construct tokens', () => {
    const s: any = { id: 1, battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }
    const game: any = { turnNumber: 2, continuousEffects: [] }
    const dollhouse = card('Dollhouse of Horrors', 'Artifact', authoredOracle('Dollhouse of Horrors'))
    const target: any = { id: 'creature', name: 'Bear', type_line: 'Creature — Bear', cmc: 2,
      power: '2', toughness: '2', colors: ['G'], keywords: [] }
    s.battlefieldCards.push(dollhouse)
    s.graveyardCards.push(target)
    const stack: any = { id: 'stack', controllerSeatId: 1, sourceCardId: dollhouse.id }
    runAbility([s], game, stack, dollhouse, 0, target.id)
    const construct: any = s.battlefieldCards.find((permanent: any) => permanent.isToken)
    expect(construct).toMatchObject({ power: '0', toughness: '0', isToken: true,
      type_line: 'Token Artifact Creature — Bear Construct' })
    const effects = getBattlefieldContinuousEffects([s])
    expect(deriveCardCharacteristics(construct, effects, [s], game)).toMatchObject({ power: 1, toughness: 1 })
  })

  it('Echo Chamber copies an opponent creature with haste, then exiles it next end step', () => {
    const controller: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, manaCounters: { white: 0, blue: 0,
      black: 0, red: 0, green: 0, colorless: 4 }, battlefieldCards: [], graveyardCards: [],
      exileCards: [], mainDeck: [] }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 30, battlefieldCards: [], graveyardCards: [],
      exileCards: [], mainDeck: [] }
    const game: any = { turnNumber: 1, step: 'precombatMain', activeSeatId: 1, continuousEffects: [],
      stack: [], rulesEnabled: true, prioritySeatId: 1, passedPrioritySeatIds: [] }
    const echo = card('Echo Chamber', 'Artifact', '')
    const creature = { id: 'opponent-creature', name: 'Bear', type_line: 'Creature — Bear', power: '2',
      toughness: '2', keywords: [], colors: ['G'], ownerSeatId: 2 }
    const otherCreature = { ...creature, id: 'other-opponent-creature', name: 'Other Bear' }
    controller.battlefieldCards.push(echo)
    opponent.battlefieldCards.push(creature, otherCreature)
    const activation = activateLandAbility([controller, opponent], game, 1, echo.id, 0,
      undefined, undefined, opponent.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true, waitingForChoice: true })
    expect(game.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 2,
      decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice([controller, opponent], game, opponent.id,
      { value: creature.id })).toMatchObject({ ok: true })
    expect(game.stack[0]?.targets).toContainEqual(expect.objectContaining({
      cardId: creature.id, requireCreature: true, requireOpponentControlled: true,
    }))
    const delayedExile = resolveTopOfStack([controller, opponent], game)
    expect(delayedExile, JSON.stringify({ delayedExile, stack: game.stack,
      battlefield: controller.battlefieldCards, exile: controller.exileCards })).toMatchObject({ ok: true })
    const token: any = controller.battlefieldCards.find((permanent: any) => permanent.isToken)
    expect(token?.exileAtNextEndStepTurnNumber).toBe(1)
    expect(deriveCardCharacteristics(token, game.continuousEffects, [controller, opponent], game).keywords)
      .toContain('Haste')
    expect(queueTriggeredAbilities([controller, opponent], game,
      [{ type: 'end-step-begins', seatId: 1 }], [])).toBe(1)
    expect(game.stack.at(-1)?.instructions).toContainEqual(legacy({ type: 'exilePermanent', targetCardId: token.id }))
    const exileResolution = resolveTopOfStack([controller, opponent], game)
    expect(exileResolution, JSON.stringify({ exileResolution, stack: game.stack,
      battlefield: controller.battlefieldCards, exile: controller.exileCards })).toMatchObject({ ok: true })
    expect(controller.battlefieldCards).not.toContain(token)
    expect(controller.exileCards).not.toContain(token)
  })

  it('Esoteric Duplicator can pay {2} to copy a sacrificed artifact at the next end step', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], battlefieldCards: [],
      graveyardCards: [], handCards: [], exileCards: [], manaCounters: { white: 0, blue: 0,
        black: 0, red: 0, green: 0, colorless: 2 } }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const duplicator = card('Esoteric Duplicator', 'Artifact — Clue', '')
    const sacrificedArtifact = { id: 'artifact', name: 'Toy Artifact', type_line: 'Artifact',
      oracle_text: '', ownerSeatId: 1, scryfall_uri: 'manual:test' }
    s.battlefieldCards.push(duplicator, sacrificedArtifact)
    const events: any[] = []
    executeRuleInstruction([s], game, { id: 'effect', controllerSeatId: 1, sourceCardId: 'other' },
      { type: 'effectProgram', program: [{ op: 'sacrifice', objects: { card: sacrificedArtifact.id } }] }, events)
    const definitions = flatBattlefieldTriggers([s])
    expect(queueTriggeredAbilities([s], game, events, definitions)).toBe(1)
    expect(resolveTopOfStack([s], game, definitions)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice([s], game, 1, { value: 'pay' }, definitions)).toMatchObject({ ok: true })
    expect(game.delayedTriggers).toHaveLength(1)
    expect(queueTriggeredAbilities([s], game, [{ type: 'end-step-begins', seatId: 1 }], [])).toBe(1)
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.filter((permanent: any) => permanent.isToken)).toHaveLength(1)
    expect(s.battlefieldCards.find((permanent: any) => permanent.isToken)).toMatchObject({
      name: 'Toy Artifact', type_line: 'Artifact',
    })
  })

  it('mills the targeted player’s bottom card and creates a Zombie only for a creature', () => {
    const creature = { id: 'creature', name: 'Bottom Creature', type_line: 'Creature — Bear' }
    const top: any = { id: 'top', name: 'Top Card', type_line: 'Sorcery' }
    const target: any = { id: 1, mainDeck: [creature, top], graveyardCards: [], battlefieldCards: [] }
    const controller = { id: 2, battlefieldCards: [] }
    const events: any[] = []
    const result = executeRuleInstruction([target as any, controller as any], {}, {
      id: 'stack', controllerSeatId: 2, targetSeatId: 1,
    } as any, { type: 'effectProgram', program: [{"op":"mark","mark":"libraryBottomMilled","player":{"seat":1}},{"do":"if","condition":{"happened":{"event":"creatureCardMilled"}},"then":[{"op":"createTokens","amount":1,"token":{"name":"Zombie","typeLine":"Token Creature — Zombie","colors":["B"],"power":2,"toughness":2,"keywords":[],"oracleText":""}}]}] }, events)
    expect(result).toBeNull()
    expect(target.graveyardCards).toEqual([creature])
    expect(target.mainDeck).toEqual([top])
    expect(controller.battlefieldCards).toHaveLength(1)
    expect(controller.battlefieldCards[0]).toMatchObject({ name: 'Zombie', isToken: true })
  })

  it('untaps a tapped creature to make a Citizen with Halo Fountain', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30,
      manaCounters: { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const fountain = { ...card('Halo Fountain', 'Artifact', '{W}, {T}, Untap a tapped creature you control: Create a 1/1 green and white Citizen creature token.'), rotation: 0 }
    const creature = { id: 'tapped', name: 'Tapped Creature', type_line: 'Creature — Bear', ownerSeatId: 1,
      rotation: 90, power: '2', toughness: '2', tokens: [] }
    s.battlefieldCards.push(fountain, creature)
    const activated = activateLandAbility([s], game, 1, fountain.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [creature.id])
    expect(activated.ok).toBe(true)
    expect(creature.rotation).toBe(0)
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.some((permanent: any) => permanent.name === 'Citizen' && permanent.isToken)).toBe(true)
  })

  it('creates a Servo when Cogworker’s Puzzleknot enters', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], battlefieldCards: [],
      graveyardCards: [], handCards: [], exileCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const puzzle = card("Cogworker's Puzzleknot", 'Artifact', 'When this artifact enters, create a 1/1 colorless Servo artifact creature token.\n{1}{W}, Sacrifice this artifact: Create a 1/1 colorless Servo artifact creature token.')
    s.battlefieldCards.push(puzzle)
    const triggers = flatBattlefieldTriggers([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'permanent-entered', cardId: puzzle.id,
      seatId: 1, typeLine: 'Artifact' }], triggers)).toBe(1)
    const result = resolveTopOfStack([s], game, triggers)
    expect(result).toMatchObject({ ok: true })
    expect(s.battlefieldCards.some((permanent: any) => permanent.name === 'Servo' && permanent.isToken),
      JSON.stringify({ result, battlefield: s.battlefieldCards, stack: game.stack })).toBe(true)
  })

  it('creates the printed Chocobo Racetrack Bird token on landfall', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], battlefieldCards: [],
      graveyardCards: [], handCards: [], exileCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const racetrack = card('Chocobo Racetrack', 'Land', authoredOracle('Chocobo Racetrack'))
    s.battlefieldCards.push(racetrack)
    const triggers = flatBattlefieldTriggers([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'permanent-entered', cardId: 'forest',
      seatId: 1, typeLine: 'Basic Land — Forest' }], triggers)).toBe(1)
    expect(resolveTopOfStack([s], game, triggers)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.find((permanent: any) => permanent.name === 'Bird' && permanent.isToken))
      .toMatchObject({ power: 2, toughness: 2, colors: ['G'],
        oracle_text: 'Whenever a land you control enters, this token gets +1/+0 until end of turn.' })
  })

  it('Automated Assembly Line gains energy from artifact creature combat damage to a player', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], battlefieldCards: [],
      graveyardCards: [], handCards: [], exileCards: [], energyCounters: 0 }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 30, mainDeck: [], battlefieldCards: [],
      graveyardCards: [], handCards: [], exileCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'combatDamage',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const assemblyLine = card('Automated Assembly Line', 'Artifact', authoredOracle('Automated Assembly Line'))
    const attacker = { id: 'attacker', name: 'Artifact Creature', type_line: 'Artifact Creature — Construct', ownerSeatId: 1 }
    s.battlefieldCards.push(assemblyLine, attacker)
    const triggers = flatBattlefieldTriggers([s, opponent]).filter((definition: any) =>
      definition.eventType === 'damage-dealt' && definition.sourceCardId === assemblyLine.id)
    expect(queueTriggeredAbilities([s, opponent], game, [{ type: 'damage-dealt', seatId: 1, targetSeatId: 2,
      sourceCardId: attacker.id, amount: 1, combatDamage: true }], triggers)).toBe(1)
    expect(resolveTopOfStack([s, opponent], game, triggers)).toMatchObject({ ok: true })
    expect(s.energyCounters).toBe(1)
  })

  it('creates a flying Bat when a creature card leaves the controller’s graveyard', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], battlefieldCards: [],
      graveyardCards: [], handCards: [], exileCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const tomb = card('Desecrated Tomb', 'Artifact',
      'Whenever one or more creature cards leave your graveyard, create a 1/1 black Bat creature token with flying.')
    s.battlefieldCards.push(tomb)
    const triggers = flatBattlefieldTriggers([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'cards-left-graveyard', seatId: 1,
      cardIds: ['creature-card'], typeLine: 'Creature — Bear' }], triggers)).toBe(1)
    expect(resolveTopOfStack([s], game, triggers)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.some((permanent: any) => permanent.name === 'Bat' && permanent.isToken
      && permanent.keywords?.includes('Flying'))).toBe(true)
  })

  it('creates a Zombie when a creature card leaves Grim Reaper’s Scythe controller’s graveyard', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], battlefieldCards: [],
      graveyardCards: [], handCards: [], exileCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const scythe = card("Grim Reaper's Scythe", 'Artifact', "Whenever one or more creature cards leave your graveyard, create a 2/2 black Zombie creature token.\n{3}{B}, {T}, Sacrifice two creatures: Return target creature card from your graveyard to the battlefield with a finality counter on it. Activate only as a sorcery. (If a creature with a finality counter on it would die, exile it instead.)")
    s.battlefieldCards.push(scythe)
    const triggers = flatBattlefieldTriggers([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'cards-left-graveyard', seatId: 1,
      cardIds: ['creature-card'], typeLine: 'Creature — Bear' }], triggers)).toBe(1)
    expect(resolveTopOfStack([s], game, triggers)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.some((permanent: any) => permanent.name === 'Zombie' && permanent.isToken
      && permanent.power === 2 && permanent.toughness === 2)).toBe(true)
  })

  it('tracks instant and sorcery mana value on Geometric Nexus', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], battlefieldCards: [],
      graveyardCards: [], handCards: [], exileCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const nexus = card('Geometric Nexus', 'Artifact', 'Whenever a player casts an instant or sorcery spell, put a number of charge counters on this artifact equal to that spell\'s mana value. {6}, {T}, Remove all charge counters from this artifact: Create a 0/0 green and blue Fractal creature token.')
    s.battlefieldCards.push(nexus)
    const definitions = flatBattlefieldTriggers([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'spell-cast', seatId: 1, cardId: 'spell',
      cardName: 'Test Instant', typeLine: 'Instant', manaValue: 3 }], definitions)).toBe(1)
    expect(resolveTopOfStack([s], game, definitions)).toMatchObject({ ok: true })
    expect(nexus.chargeCounters).toBe(3)
    expect(getCardActivatedAbilityDefinition(nexus)?.activatedAbilities).toContainEqual(expect.objectContaining({
      removeAllCountersCost: { counterType: 'charge' },
    }))
  })

  it('God-Pharaoh’s Gift selects a graveyard creature and creates a hasty 4/4 Zombie copy', () => {
    const creature = { id: 'dead-creature', name: 'Dead Bear', type_line: 'Creature — Bear', cmc: 2,
      power: '2', toughness: '2', colors: ['G'], keywords: [] }
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], battlefieldCards: [],
      graveyardCards: [creature], handCards: [], exileCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'beginningOfCombat',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const gift = card("God-Pharaoh's Gift", 'Artifact', '')
    s.battlefieldCards.push(gift)
    const definitions = flatBattlefieldTriggers([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'beginning-of-combat', seatId: 1 }], definitions)).toBe(1)
    expect(triggerTargetView(game)).toMatchObject({ kind: 'triggerTargets' })
    expect(resolvePendingKeywordChoice([s], game, 1, { cardIds: [creature.id] }, definitions)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([s], game, definitions)).toMatchObject({ ok: true })
    const zombie: any = s.battlefieldCards.find((permanent: any) => permanent.isToken)
    expect(zombie, JSON.stringify({ stack: game.stack, battlefield: s.battlefieldCards, graveyard: s.graveyardCards }))
      .toMatchObject({ power: '4', toughness: '4', colors: ['B'], type_line: 'Token Creature — Bear Zombie' })
    expect(deriveCardCharacteristics(zombie, game.continuousEffects, [s], game).keywords).toContain('Haste')
    expect(s.exileCards).toContain(creature)
  })

  it('Grim Reaper’s Scythe sacrifices two creatures to return a creature with a finality counter', () => {
    const returned = { id: 'dead', name: 'Dead Bear', type_line: 'Creature — Bear', power: '2', toughness: '2' }
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], battlefieldCards: [],
      graveyardCards: [returned], handCards: [], exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 3 } }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const scythe = card("Grim Reaper's Scythe", 'Artifact', authoredOracle("Grim Reaper's Scythe"))
    const first = { id: 'first', name: 'First Bear', type_line: 'Creature — Bear', ownerSeatId: 1, rotation: 0 }
    const second = { id: 'second', name: 'Second Bear', type_line: 'Creature — Bear', ownerSeatId: 1, rotation: 0 }
    s.battlefieldCards.push(scythe, first, second)
    expect(activateLandAbility([s], game, 1, scythe.id, 0, undefined, undefined, undefined,
      undefined, returned.id, undefined, undefined, undefined, [first.id, second.id]).ok).toBe(true)
    expect(game.stack[0]?.instructions[0]).toMatchObject({ type: 'effectProgram',
      program: [expect.objectContaining({ op: 'returnCreatureFromGraveyard',
        card: { slot: 'targetCardId' }, finality: true })] })
    expect(s.battlefieldCards).not.toContain(first)
    expect(s.battlefieldCards).not.toContain(second)
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true })
    const revived = s.battlefieldCards.find((permanent: any) => permanent.id === returned.id)
    expect(revived, JSON.stringify({ battlefield: s.battlefieldCards, graveyard: s.graveyardCards, stack: game.stack }))
      .toMatchObject({ finalityCounters: 1 })
  })

  it('exiles the top card with a play permission when Experimental Synthesizer enters', () => {
    const top: any = { id: 'top', name: 'Exiled Card', type_line: 'Sorcery' }
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [top], deckCount: 1,
      battlefieldCards: [], graveyardCards: [], handCards: [], exileCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const synthesizer = card('Experimental Synthesizer', 'Artifact',
      'When this artifact enters or leaves the battlefield, exile the top card of your library. You may play that card this turn.')
    s.battlefieldCards.push(synthesizer)
    const definitions = flatBattlefieldTriggers([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'permanent-entered', cardId: synthesizer.id,
      seatId: 1, typeLine: 'Artifact' }], definitions)).toBe(1)
    expect(resolveTopOfStack([s], game, definitions)).toMatchObject({ ok: true })
    expect(s.exileCards).toContain(top)
    expect(top.landImpulsePermission).toMatchObject({ kind: 'play', duration: 'endOfCurrentTurn' })
  })

  it('removes charge counters from Geometric Nexus to size its Fractal', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], battlefieldCards: [],
      graveyardCards: [], handCards: [], exileCards: [], chargeCounters: 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 6 } }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const nexus: any = { ...card('Geometric Nexus', 'Artifact', ''), rotation: 0, chargeCounters: 2 }
    s.battlefieldCards.push(nexus)
    expect(activateLandAbility([s], game, 1, nexus.id, 0).ok).toBe(true)
    expect(nexus.chargeCounters ?? 0).toBe(0)
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.find((permanent: any) => permanent.name === 'Fractal'))
      .toMatchObject({ power: 2, toughness: 2, colors: ['G', 'U'], isToken: true })
  })

  it('requires at least one charge counter to activate Geometric Nexus', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], battlefieldCards: [],
      graveyardCards: [], handCards: [], exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 6 } }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const nexus: any = { ...card('Geometric Nexus', 'Artifact', ''), rotation: 0, chargeCounters: 0 }
    s.battlefieldCards.push(nexus)
    expect(activateLandAbility([s], game, 1, nexus.id, 0)).toMatchObject({ ok: false })
    expect(nexus.rotation).toBe(0)
    expect(s.manaCounters.colorless).toBe(6)
  })

  it('doubles energy from Aether Refinery and creates an Aetherborn matching energy paid', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], energyCounters: 0, manaCounters: { white: 0, blue: 0,
        black: 0, red: 0, green: 0, colorless: 0 }, battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const refinery = card(
      'Aether Refinery',
      'Artifact',
      'If you would get one or more {E} (energy counters), you get twice that many {E} instead.\n{T}: You get {E}, then you may pay one or more {E}. If you do, create an X/X black Aetherborn creature token, where X is the amount of {E} paid this way.',
    )
    s.battlefieldCards.push(refinery)
    expect(activateLandAbility([s], game, 1, refinery.id, 0).ok).toBe(true)
    expect(s.battlefieldCards.map((permanent: any) => permanent.name)).toContain('Aether Refinery')
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(s.battlefieldCards.map((permanent: any) => permanent.name)).toContain('Aether Refinery')
    expect(s.energyCounters, JSON.stringify(game.stack)).toBe(2)
    expect(game.pendingKeywordChoice?.decision?.options.map((option: any) => option.value))
      .toEqual(['decline', '1', '2'])
    const paid = resolvePendingKeywordChoice([s], game, 1, { value: '1' })
    expect(paid, JSON.stringify(paid)).toMatchObject({ ok: true })
    expect(game.stack).toHaveLength(0)
    const aetherborn = s.battlefieldCards.find((permanent: any) => permanent.name === 'Aetherborn')
    expect(aetherborn).toMatchObject({ power: 1, toughness: 1, colors: ['B'], isToken: true })
    expect(s.energyCounters).toBe(1)
  })

  it('sacrifices a token for Chitterspitter’s acorn counter and scales Squirrels', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], manaCounters: { white: 0, blue: 0, black: 0, red: 0,
        green: 0, colorless: 0 }, battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const spitter = card('Chitterspitter', 'Artifact', 'At the beginning of your upkeep, you may sacrifice a token. If you do, put an acorn counter on this artifact. Squirrels you control get +1/+1 for each acorn counter on this artifact. {G}, {T}: Create a 1/1 green Squirrel creature token.')
    const squirrel = { id: 'squirrel', name: 'Squirrel', type_line: 'Token Creature — Squirrel', ownerSeatId: 1,
      isToken: true, rotation: 0, power: 1, toughness: 1, colors: ['G'], keywords: [], tokens: [] }
    const otherSquirrel = { ...squirrel, id: 'other-squirrel' }
    s.battlefieldCards.push(spitter, squirrel, otherSquirrel)
    const definitions = flatBattlefieldTriggers([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'upkeep-begins', seatId: 1 }], definitions)).toBe(1)
    expect(resolveTopOfStack([s], game, definitions)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice([s], game, 1, { value: squirrel.id }, definitions)).toMatchObject({ ok: true })
    expect(game.stack).toHaveLength(0)
    expect(s.battlefieldCards).not.toContain(squirrel)
    expect(spitter.acornCounters).toBe(1)
    const effects = getBattlefieldContinuousEffects([s])
    expect(deriveCardCharacteristics(otherSquirrel, effects, [s], game))
      .toMatchObject({ power: 2, toughness: 2 })
  })

  it('resolves Essence Anchor upkeep surveil through its authored effect program', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30,
      mainDeck: [{ id: 'top-card', name: 'Top Card', type_line: 'Instant', ownerSeatId: 1 }],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'upkeep',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const anchor = card('Essence Anchor', 'Artifact', authoredOracle('Essence Anchor'))
    s.battlefieldCards.push(anchor)
    expect(getCardRuleDefinition(anchor)?.triggeredAbilities?.[0]?.eventType).toBe('upkeep-begins')
    const definitions = flatBattlefieldTriggers([s])
    expect(getCardRuleDefinition(anchor)?.triggeredAbilities?.[0]?.instructions?.[0]).toMatchObject({
      type: 'effectProgram', program: [{ op: 'inspectLibrary', player: 'you', mode: 'surveil', count: 1 }],
    })
    expect(queueTriggeredAbilities([s], game, [{ type: 'upkeep-begins', seatId: 1 }], definitions)).toBe(1)
    expect(resolveTopOfStack([s], game, definitions)).toMatchObject({ ok: true, pendingInspectionChoice: true })
    expect(s.pendingInspection).toBe('surveil')
    expect(resolveInspection(s, ['graveyard'], [0])).toMatchObject({ ok: true })
    expect(s.graveyardCards).toContainEqual(expect.objectContaining({ id: 'top-card' }))
  })

  it('Essence Anchor creates a Zombie Druid only after a card left its controller’s graveyard', () => {
    const s: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      mainDeck: [], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const game: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const anchor = card('Essence Anchor', 'Artifact', authoredOracle('Essence Anchor'))
    s.battlefieldCards.push(anchor)
    expect(activateLandAbility([s], game, 1, anchor.id, 0)).toMatchObject({ ok: false })
    game.cardLeftOwnGraveyardThisTurnBySeatId = { 1: game.turnNumber }
    expect(activateLandAbility([s], game, 1, anchor.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([s], game)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.find((permanent: any) => permanent.isToken
      && permanent.name === 'Zombie Druid')).toMatchObject({ power: 2, toughness: 2,
      colors: ['B'], type_line: 'Token Creature — Zombie Druid' })
  })
})
