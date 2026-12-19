import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { getBattlefieldContinuousEffects, getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition, getCardRuleDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { loadCommanderCardProfiles } from './support/game-fixtures'

const card = (name: string, type_line: string, oracle_text = ''): any => ({
  id: name, name, type_line, oracle_text, ownerSeatId: 1, rotation: 0, tokens: [],
})

const seat = (id: number, overrides: Record<string, unknown> = {}): any => ({
  id, resumeToken: `seat-${id}`, lifeTotal: 30, manaCounters: { white: 0, blue: 0,
    black: 0, red: 0, green: 0, colorless: 0 }, battlefieldCards: [], graveyardCards: [],
  handCards: [], exileCards: [], mainDeck: [], ...overrides,
})

describe('artifact token creation rules in issue #220', () => {
  it('audits every Commander-legal Oracle profile in the 31-card slice', async () => {
    const names = [
      'Horn of Gondor', 'Hornet Cannon', 'Idol of Oblivion', 'Incubation Sac',
      'Infinite Guideline Station', 'Jeskai Monument', 'Legion Extruder', 'Mardu Monument',
      'Mask of the Jadecrafter', 'Maskwood Nexus', 'Mimic Vat', 'Minion Reflector',
      'Mirrorworks', 'Monkey Cage', 'Mouser Foundry', 'Myr Incubator', 'Myr Matrix',
      'Myr Turbine', 'Nexus of Becoming', 'Nimblewright Schematic', 'Nuisance Engine',
      'Oni-Cult Anvil', "Oketra's Monument", 'Origin Spellbomb', 'Orochi Hatchery', 'Phyrexian Ironworks',
      'Phyrexian Processor', 'Pinnacle Starcage', 'Prototype Portal',
      'Rammas Echor, Ancient Shield', 'Retrofitter Foundry',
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
        const profile: any = { id: name, name, type_line: typeLine, cmc, mana_cost: manaCost,
          colors: JSON.parse(colors || '[]'), keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'), keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text: oracleText, produced_mana: JSON.parse(producedMana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]'), rotation: 0, tokens: [] }
        const testSeat = { id: 1, battlefieldCards: [profile] }
        profileCount += 1
        const compiled = getCardActivatedAbilityDefinition(profile)?.activatedAbilities?.length
          || getCardSpellDefinition(profile)
          || getCardRuleDefinition(profile)?.continuousEffects?.length
          || getBattlefieldContinuousEffects([testSeat]).length
          || flatBattlefieldTriggers([testSeat]).length
        if (!compiled) failures.push(`${name}: ${oracleText}`)
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual([...names].sort())
    expect(profileCount).toBeGreaterThanOrEqual(names.length)
    expect(failures).toEqual([])
  })

  it('Oni-Cult Anvil creates a Construct when an artifact leaves during its controller turn', () => {
    const controller: any = seat(1)
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], rulesEnabled: true,
      continuousEffects: [], replacementEffects: [] }
    const anvil = card('Oni-Cult Anvil', 'Artifact',
      'Whenever one or more artifacts you control leave the battlefield during your turn, create a 1/1 colorless Construct artifact creature token. This ability triggers only once each turn.')
    const artifact: any = card('leaving-artifact', 'Artifact', 'Artifact')
    controller.battlefieldCards.push(anvil)
    const event = { type: 'permanent-left-battlefield', cardId: artifact.id, seatId: 1,
      cardName: artifact.name, typeLine: artifact.type_line }
    const definitions = flatBattlefieldTriggers([controller], [event], game)
    expect(definitions.some((ability: any) => ability.sourceCardId === anvil.id
      && ability.instructions?.some((instruction: any) => instruction.program?.[0]?.op === 'createTokens'))).toBe(true)
    expect(queueTriggeredAbilities([controller], game, [event], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions).ok).toBe(true)
    const constructs = controller.battlefieldCards.filter((permanent: any) => permanent.isToken
      && permanent.name === 'Construct')
    expect(constructs).toHaveLength(1)
    expect(constructs[0]).toMatchObject({ power: 1, toughness: 1 })
  })

  it('Mirrorworks copies another nontoken artifact that enters when its controller pays {2}', () => {
    const controller: any = seat(1, { manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], rulesEnabled: true,
      continuousEffects: [], replacementEffects: [] }
    const mirrorworks = card('Mirrorworks', 'Artifact',
      'Whenever another nontoken artifact you control enters, you may pay {2}. If you do, create a token that\'s a copy of that artifact.')
    const relic = card('Entering Relic', 'Artifact')
    controller.battlefieldCards.push(mirrorworks, relic)
    const event = { type: 'permanent-entered', cardId: relic.id, seatId: 1, cardName: relic.name,
      typeLine: relic.type_line }
    const definitions = flatBattlefieldTriggers([controller], [event], game)
    expect(queueTriggeredAbilities([controller], game, [event], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions).pendingKeywordChoice).toBe(true)
    expect(game.pendingKeywordChoice?.decision?.type).toBe('payCost')
    expect(resolvePendingKeywordChoice([controller], game, 1, { value: 'pay' }).ok).toBe(true)
    const copies = controller.battlefieldCards.filter((permanent: any) => permanent.isToken
      && permanent.name === relic.name)
    expect(copies).toHaveLength(1)
    expect(controller.manaCounters.colorless).toBe(0)
  })

  it('Hornet Cannon creates a hasty flying Hornet and Idol of Oblivion draws after a token was made', () => {
    const controller: any = seat(1, { manaCounters: { white: 0, blue: 0, black: 0,
      red: 0, green: 0, colorless: 7 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    controller.mainDeck.push({ id: 'draw-card', name: 'Land', type_line: 'Basic Land — Forest' })
    const cannon = card('Hornet Cannon', 'Artifact', '{3}, {T}: Create a 1/1 colorless Insect artifact creature token with flying and haste named Hornet. Destroy it at the beginning of the next end step.')
    const idol = card('Idol of Oblivion', 'Artifact', '{T}: Draw a card. Activate only if you created a token this turn.\n{8}, {T}, Sacrifice this artifact: Create a 10/10 colorless Eldrazi creature token.')
    controller.battlefieldCards.push(cannon, idol)
    const makeThopter = activateLandAbility([controller], game, 1, cannon.id, 0)
    expect(makeThopter, JSON.stringify(makeThopter)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    const hornet: any = controller.battlefieldCards.find((permanent: any) =>
      permanent.isToken && permanent.name === 'Hornet')
    expect(hornet).toMatchObject({ type_line: 'Token Artifact Creature — Insect',
      power: 1, toughness: 1, destroyAtNextEndStepTurnNumber: game.turnNumber,
      destroyAtNextEndStepControllerSeatId: 1 })
    expect(deriveCardCharacteristics(hornet, game.continuousEffects, [controller], game).keywords)
      .toEqual(expect.arrayContaining(['Flying', 'Haste']))
    const draw = activateLandAbility([controller], game, 1, idol.id, 0)
    expect(draw, JSON.stringify(draw)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.handCards.some((drawn: any) => drawn.id === 'draw-card')).toBe(true)
    idol.rotation = 0
    controller.manaCounters.colorless = 8
    const eldraziActivation = activateLandAbility([controller], game, 1, idol.id, 1)
    expect(eldraziActivation, JSON.stringify(eldraziActivation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards).not.toContain(idol)
    expect(controller.battlefieldCards.find((permanent: any) => permanent.isToken
      && permanent.name === 'Eldrazi')).toMatchObject({ power: 10, toughness: 10 })
  })

  it('Jeskai Monument sacrifices itself to create two white Bird tokens', () => {
    const controller: any = seat(1, { manaCounters: { white: 1, blue: 1, black: 0,
      red: 1, green: 0, colorless: 1 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    const monument = card('Jeskai Monument', 'Artifact', 'When this artifact enters, search your library for a basic Island, Mountain, or Plains card, reveal it, put it into your hand, then shuffle.\n{1}{U}{R}{W}, {T}, Sacrifice this artifact: Create two 1/1 white Bird creature tokens with flying. Activate only as a sorcery.')
    controller.battlefieldCards.push(monument)
    expect(flatBattlefieldTriggers([controller]).some((ability: any) =>
      ability.sourceCardId === monument.id && ability.eventType === 'permanent-entered')).toBe(true)
    const activation = activateLandAbility([controller], game, 1, monument.id, 0)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards).not.toContain(monument)
    const birds = controller.battlefieldCards.filter((permanent: any) => permanent.isToken
      && permanent.name === 'Bird')
    expect(birds).toHaveLength(2)
    expect(birds[0]).toMatchObject({ power: 1, toughness: 1, colors: ['W'] })
    expect(deriveCardCharacteristics(birds[0], game.continuousEffects, [controller], game).keywords)
      .toContain('Flying')
  })

  it('Origin Spellbomb sacrifices itself to create a Myr token and keeps its graveyard trigger', () => {
    const controller: any = seat(1, { manaCounters: { white: 1, blue: 0, black: 0,
      red: 0, green: 0, colorless: 1 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    const spellbomb = card('Origin Spellbomb', 'Artifact', '{1}, {T}, Sacrifice this artifact: Create a 1/1 colorless Myr artifact creature token.\nWhen this artifact is put into a graveyard from the battlefield, you may pay {W}. If you do, draw a card.')
    controller.battlefieldCards.push(spellbomb)
    expect(flatBattlefieldTriggers([controller]).some((ability: any) =>
      ability.sourceCardId === spellbomb.id && ability.eventType === 'permanent-left-battlefield')).toBe(true)
    const activation = activateLandAbility([controller], game, 1, spellbomb.id, 0)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards).not.toContain(spellbomb)
    expect(controller.graveyardCards).toContain(spellbomb)
    expect(controller.battlefieldCards.find((permanent: any) => permanent.isToken
      && permanent.name === 'Myr')).toMatchObject({ power: 1, toughness: 1,
      type_line: 'Token Artifact Creature — Myr', colors: [] })
  })

  it('Mardu Monument grants its Warrior tokens menace and haste until end of turn', () => {
    const controller: any = seat(1, { manaCounters: { white: 1, blue: 0, black: 1,
      red: 1, green: 0, colorless: 2 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    const monument = card('Mardu Monument', 'Artifact', 'When this artifact enters, search your library for a basic Mountain, Plains, or Swamp card, reveal it, put it into your hand, then shuffle.\n{2}{R}{W}{B}, {T}, Sacrifice this artifact: Create three 1/1 red Warrior creature tokens. They gain menace and haste until end of turn. Activate only as a sorcery. (A creature with menace can\'t be blocked except by two or more creatures.)')
    controller.battlefieldCards.push(monument)
    expect(flatBattlefieldTriggers([controller]).some((ability: any) =>
      ability.sourceCardId === monument.id && ability.eventType === 'permanent-entered')).toBe(true)
    const activation = activateLandAbility([controller], game, 1, monument.id, 0)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards).not.toContain(monument)
    const warriors = controller.battlefieldCards.filter((permanent: any) => permanent.isToken
      && permanent.name === 'Warrior')
    expect(warriors).toHaveLength(3)
    for (const warrior of warriors) {
      expect(deriveCardCharacteristics(warrior, [...getBattlefieldContinuousEffects([controller]),
        ...game.continuousEffects],
        [controller], game).keywords).toEqual(expect.arrayContaining(['Menace', 'Haste']))
    }
  })

  it('Infinite Guideline Station creates one tapped Robot per multicolored permanent', () => {
    const controller: any = seat(1)
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    const station = { ...card('Infinite Guideline Station', 'Artifact'), colors: ['W', 'U', 'B', 'R', 'G'] }
    controller.battlefieldCards.push(station,
      { id: 'multi-one', name: 'Gold Creature', type_line: 'Creature — Human', colors: ['W', 'B'] },
      { id: 'multi-two', name: 'Gold Artifact', type_line: 'Artifact', colors: ['U', 'R'] })
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'permanent-entered', cardId: station.id,
      seatId: 1, typeLine: 'Artifact' }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    const robots = controller.battlefieldCards.filter((permanent: any) =>
      permanent.isToken && permanent.name === 'Robot')
    expect(robots).toHaveLength(3)
    expect(robots.every((robot: any) => robot.rotation === 90)).toBe(true)
  })

  it('Incubation Sac enters with three oil counters and spends one to make a Phyrexian Golem', async () => {
    // The catalog card ({G}) as a game has it, with its linked Phyrexian Golem token.
    const controller: any = seat(1, { manaCounters: { white: 0, blue: 0, black: 0,
      red: 0, green: 1, colorless: 4 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    const [catalogSac] = await loadCommanderCardProfiles(['Incubation Sac'], ['Incubation Sac'])
    const sac = { ...catalogSac, id: 'Incubation Sac', ownerSeatId: 1, rotation: 0 } as any
    controller.handCards.push(sac)
    const cast = castSpell([controller], game, 1, sac.id, getCardSpellDefinition(sac))
    expect(cast, JSON.stringify(cast)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    const permanent: any = controller.battlefieldCards.find((item: any) => item.id === sac.id)
    expect(permanent.counters?.oil ?? permanent.oilCounters).toBe(3)
    const activation = activateLandAbility([controller], game, 1, sac.id, 0)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect((permanent.counters?.oil ?? permanent.oilCounters)).toBe(2)
    expect(controller.battlefieldCards.some((item: any) => item.isToken
      // (The catalog token's stats are strings, as Scryfall writes them.)
      && item.name === 'Phyrexian Golem' && Number(item.power) === 3 && Number(item.toughness) === 3)).toBe(true)
  })

  it('Maskwood Nexus gives creature cards outside the battlefield all creature types', () => {
    const controller: any = seat(1, { manaCounters: { white: 0, blue: 0, black: 0,
      red: 0, green: 0, colorless: 3 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    const nexus = card('Maskwood Nexus', 'Artifact', 'Creatures you control are every creature type. The same is true for creature spells you control and creature cards you own that aren\'t on the battlefield.\n{3}, {T}: Create a 2/2 blue Shapeshifter creature token with changeling. (It is every creature type.)')
    const cardInHand = { id: 'hand-creature', name: 'Bear', type_line: 'Creature — Bear',
      ownerSeatId: 1, colors: ['G'], power: '2', toughness: '2' }
    const cardInLibrary = { id: 'library-creature', name: 'Sphinx', type_line: 'Creature — Sphinx',
      ownerSeatId: 1, colors: ['U'], power: '4', toughness: '4' }
    controller.battlefieldCards.push(nexus)
    controller.handCards.push(cardInHand)
    controller.mainDeck.push(cardInLibrary)
    const continuousEffects = getBattlefieldContinuousEffects([controller])
    expect(deriveCardCharacteristics(cardInHand, continuousEffects, [controller], {}).allCreatureTypes)
      .toBe(true)
    expect(deriveCardCharacteristics(cardInLibrary, continuousEffects, [controller], {}).allCreatureTypes)
      .toBe(true)
    const activation = activateLandAbility([controller], game, 1, nexus.id, 0)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    const shapeshifter = controller.battlefieldCards.find((permanent: any) =>
      permanent.isToken && permanent.name === 'Shapeshifter')
    expect(shapeshifter).toMatchObject({ power: 2, toughness: 2, colors: ['U'] })
    expect(deriveCardCharacteristics(shapeshifter, getBattlefieldContinuousEffects([controller]),
      [controller], game).keywords).toContain('Changeling')
  })

  it('Legion Extruder sacrifices another artifact to create a Golem and keeps its entry trigger', () => {
    const controller: any = seat(1, { manaCounters: { white: 0, blue: 0, black: 0,
      red: 0, green: 0, colorless: 2 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    const extruder = card('Legion Extruder', 'Artifact', 'When this artifact enters, it deals 2 damage to any target.\n{2}, {T}, Sacrifice another artifact: Create a 3/3 colorless Golem artifact creature token.')
    const spareArtifact = card('spare-artifact', 'Artifact')
    controller.battlefieldCards.push(extruder, spareArtifact)
    expect(flatBattlefieldTriggers([controller]).some((ability: any) =>
      ability.sourceCardId === extruder.id && ability.eventType === 'permanent-entered')).toBe(true)
    const activation = activateLandAbility([controller], game, 1, extruder.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [spareArtifact.id])
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards).not.toContain(spareArtifact)
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.find((permanent: any) => permanent.isToken
      && permanent.name === 'Golem')).toMatchObject({ power: 3, toughness: 3,
      type_line: 'Token Artifact Creature — Golem', colors: [] })
  })

  it('Phyrexian Ironworks pays energy to create a Golem and keeps its attack trigger', () => {
    const controller: any = seat(1, { energyCounters: 3 })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    const ironworks = card('Phyrexian Ironworks', 'Artifact', 'Whenever you attack, you get {E} (an energy counter).\n{T}, Pay {E}{E}{E}: Create a 3/3 colorless Phyrexian Golem artifact creature token. Activate only as a sorcery.')
    controller.battlefieldCards.push(ironworks)
    expect(flatBattlefieldTriggers([controller]).some((ability: any) =>
      ability.sourceCardId === ironworks.id && ability.eventType === 'creature-attacks')).toBe(true)
    const activation = activateLandAbility([controller], game, 1, ironworks.id, 0)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(controller.energyCounters).toBe(0)
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.find((permanent: any) => permanent.isToken
      && permanent.name === 'Phyrexian Golem')).toMatchObject({ power: 3, toughness: 3,
      type_line: 'Token Artifact Creature — Phyrexian Golem', colors: [] })
  })

  it('Horn of Gondor, Mask of the Jadecrafter, Myr Matrix, Nuisance Engine, and Orochi Hatchery scale their tokens correctly', () => {
    const controller: any = seat(1, { manaCounters: { white: 0, blue: 0, black: 0,
      red: 0, green: 0, colorless: 30 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    const horn = card('Horn of Gondor', 'Artifact')
    const jade = card('Mask of the Jadecrafter', 'Artifact')
    const matrix = card('Myr Matrix', 'Artifact', 'Indestructible (Effects that say "destroy" don\'t destroy this artifact.)\nMyr creatures get +1/+1.\n{5}: Create a 1/1 colorless Myr artifact creature token.')
    const turbine = card('Myr Turbine', 'Artifact', '{T}: Create a 1/1 colorless Myr artifact creature token.\n{T}, Tap five untapped Myr you control: Search your library for a Myr creature card, put it onto the battlefield, then shuffle.')
    const nuisance = card('Nuisance Engine', 'Artifact', '{2}, {T}: Create a 0/1 colorless Pest artifact creature token.')
    const hatchery = { ...card('Orochi Hatchery', 'Artifact', 'This artifact enters with X charge counters on it.\n{5}, {T}: Create a 1/1 green Snake creature token for each charge counter on this artifact.'),
      counters: { charge: 2 } }
    controller.battlefieldCards.push(horn, jade, matrix, turbine, nuisance, hatchery,
      { id: 'human-one', name: 'Soldier', type_line: 'Creature — Human Soldier', ownerSeatId: 1 },
      { id: 'human-two', name: 'Citizen', type_line: 'Creature — Human Citizen', ownerSeatId: 1 })

    const hornActivation = activateLandAbility([controller], game, 1, horn.id, 0)
    expect(hornActivation, JSON.stringify(hornActivation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.filter((item: any) => item.isToken
      && item.name === 'Human Soldier')).toHaveLength(2)

    const jadeActivation = activateLandAbility([controller], game, 1, jade.id, 0, undefined, 2)
    expect(jadeActivation, JSON.stringify(jadeActivation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    const jadeToken: any = controller.battlefieldCards.find((item: any) =>
      item.isToken && item.name === 'Golem')
    expect(jadeToken).toMatchObject({ power: 2, toughness: 2, type_line: 'Token Artifact Creature — Golem' })
    expect(controller.graveyardCards).toContain(jade)

    for (const [source, expectedName, expectedCount] of [
      [matrix, 'Myr', 1], [turbine, 'Myr', 2], [nuisance, 'Pest', 1], [hatchery, 'Snake', 2],
    ] as const) {
      const activation = activateLandAbility([controller], game, 1, source.id, 0)
      expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
      expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
      expect(controller.battlefieldCards.filter((item: any) => item.isToken
        && item.name === expectedName)).toHaveLength(expectedCount)
    }
    const matrixMyr: any = controller.battlefieldCards.find((item: any) =>
      item.isToken && item.name === 'Myr')
    expect(deriveCardCharacteristics(matrixMyr, getBattlefieldContinuousEffects([controller]),
      [controller], game)).toMatchObject({ power: 2, toughness: 2 })
  })

  it('Myr Turbine taps five Myr to find a Myr creature and still creates Myr tokens', () => {
    const controller: any = seat(1)
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    const turbine = card('Myr Turbine', 'Artifact', '{T}: Create a 1/1 colorless Myr artifact creature token.\n{T}, Tap five untapped Myr you control: Search your library for a Myr creature card, put it onto the battlefield, then shuffle.')
    const myrs = Array.from({ length: 5 }, (_, index) => ({ id: `myr-${index}`, name: `Myr ${index}`,
      type_line: 'Creature — Myr', ownerSeatId: 1, rotation: 0 }))
    const target = { id: 'myr-search-target', name: 'Myr Scout', type_line: 'Creature — Myr',
      ownerSeatId: 1, rotation: 0 }
    controller.battlefieldCards.push(turbine, ...myrs)
    controller.mainDeck.push(target)
    const search = activateLandAbility([controller], game, 1, turbine.id, 1,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      myrs.map((myr) => myr.id))
    expect(search, JSON.stringify(search)).toMatchObject({ ok: true })
    expect(myrs.every((myr) => myr.rotation === 90)).toBe(true)
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.pendingLandcycling?.candidateCardIds).toEqual([target.id])
    expect(resolveLandcycling(controller, target.id, Math.random, false, game).ok).toBe(true)
    expect(controller.battlefieldCards).toContain(target)

  })

  it('Retrofitter Foundry upgrades a Servo into a Thopter and then a Construct', () => {
    const controller: any = seat(1, { manaCounters: { white: 0, blue: 0, black: 0,
      red: 0, green: 0, colorless: 12 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    const foundry = card('Retrofitter Foundry', 'Artifact', '{3}: Untap this artifact.\n{2}, {T}: Create a 1/1 colorless Servo artifact creature token.\n{1}, {T}, Sacrifice a Servo: Create a 1/1 colorless Thopter artifact creature token with flying.\n{T}, Sacrifice a Thopter: Create a 4/4 colorless Construct artifact creature token.')
    controller.battlefieldCards.push(foundry)
    const activate = (index: number, permanentCosts?: string[]) => activateLandAbility(
      [controller], game, 1, foundry.id, index, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, permanentCosts)
    const perform = (index: number, permanentCosts?: string[]) => {
      const result = activate(index, permanentCosts)
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    }
    const resolve = () => expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })

    perform(0)
    resolve()
    expect(foundry.rotation).toBe(0)
    expect(controller.battlefieldCards).toContain(foundry)
    perform(1)
    resolve()
    const servo: any = controller.battlefieldCards.find((permanent: any) =>
      permanent.isToken && permanent.name === 'Servo')
    expect(servo).toMatchObject({ power: 1, toughness: 1 })

    perform(0)
    resolve()
    perform(2, [servo.id])
    resolve()
    expect(controller.battlefieldCards).not.toContain(servo)
    const thopter: any = controller.battlefieldCards.find((permanent: any) =>
      permanent.isToken && permanent.name === 'Thopter')
    expect(thopter).toMatchObject({ power: 1, toughness: 1 })
    expect(deriveCardCharacteristics(thopter, game.continuousEffects, [controller], game).keywords)
      .toContain('Flying')

    perform(0)
    resolve()
    perform(3, [thopter.id])
    resolve()
    expect(controller.battlefieldCards).not.toContain(thopter)
    expect(controller.battlefieldCards.find((permanent: any) =>
      permanent.isToken && permanent.name === 'Construct')).toMatchObject({ power: 4, toughness: 4 })
  })

  it('Mimic Vat exiles a nontoken creature, makes its hasty copy, and exiles that token next end step', () => {
    const controller: any = seat(1, { manaCounters: { white: 0, blue: 0, black: 0,
      red: 0, green: 0, colorless: 3 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [], stack: [], rulesEnabled: true }
    const vat = card('Mimic Vat', 'Artifact', 'Imprint — Whenever a nontoken creature dies, you may exile that card. '
      + 'If you do, return each other card exiled with this artifact to its owner\'s graveyard.\n{3}, {T}: Create a token '
      + 'that\'s a copy of a card exiled with this artifact. It gains haste. Exile it at the beginning of the next end step.')
    const bear = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', cmc: 2,
      power: '2', toughness: '2', colors: ['G'], keywords: ['Vigilance'], ownerSeatId: 1 }
    controller.battlefieldCards.push(vat)
    controller.graveyardCards.push(bear)
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'creature-died', cardId: bear.id,
      seatId: 1, isToken: false, typeLine: bear.type_line }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(game.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    const optionalChoice = resolvePendingKeywordChoice([controller], game, 1, { value: 'yes' }, definitions)
    expect(optionalChoice, JSON.stringify(optionalChoice)).toMatchObject({ ok: true })
    expect(game.stack).toHaveLength(0)
    expect(controller.exileCards).toContain(bear)
    expect(vat.imprintedCardId).toBe(bear.id)

    const activation = activateLandAbility([controller], game, 1, vat.id, 0)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    const token: any = controller.battlefieldCards.find((permanent: any) => permanent.isToken)
    expect(token).toMatchObject({ name: 'Bear', type_line: 'Token Creature — Bear',
      power: '2', toughness: '2', colors: ['G'], exileAtNextEndStepTurnNumber: 1 })
    expect(deriveCardCharacteristics(token, game.continuousEffects, [controller], game).keywords)
      .toContain('Haste')
    expect(queueTriggeredAbilities([controller], game, [{ type: 'end-step-begins', seatId: 1 }], [])).toBe(1)
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards).not.toContain(token)
  })

  it('Nexus of Becoming can exile a hand card and make a 3/3 colorless Golem copy', () => {
    const controller: any = seat(1)
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'beginningOfCombat',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [], stack: [], rulesEnabled: true }
    const nexus = card('Nexus of Becoming', 'Artifact')
    const source = { id: 'source', name: 'Myr Enforcer', type_line: 'Artifact Creature — Myr', cmc: 7,
      power: '4', toughness: '4', colors: [], keywords: ['Affinity'], ownerSeatId: 1 }
    controller.mainDeck.push({ id: 'draw-card', name: 'Land', type_line: 'Basic Land — Forest' })
    controller.battlefieldCards.push(nexus)
    controller.handCards.push(source)
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'beginning-of-combat', seatId: 1 }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    const optionalChoice = resolvePendingKeywordChoice([controller], game, 1, { value: 'yes' }, definitions)
    expect(optionalChoice, JSON.stringify(optionalChoice)).toMatchObject({ ok: true })
    // The only eligible card is chosen without a prompt.
    expect(game.stack).toHaveLength(0)
    expect(game.pendingKeywordChoice ?? null).toBeNull()
    expect(controller.handCards).not.toContain(source)
    expect(controller.exileCards, JSON.stringify({ exile: controller.exileCards,
      graveyard: controller.graveyardCards, hand: controller.handCards,
      battlefield: controller.battlefieldCards, source, stack: game.stack })).toContain(source)
    expect(controller.handCount).toBe(controller.handCards.length)
    expect(controller.exileCount).toBe(controller.exileCards.length)
    expect(controller.battlefieldCards.find((permanent: any) => permanent.isToken)).toMatchObject({
      name: 'Myr Enforcer', type_line: 'Token Artifact Creature — Myr Golem',
      power: 3, toughness: 3, colors: [], keywords: ['Affinity'],
    })
  })

  it('Monkey Cage uses the entering creature mana value and sacrifices itself', () => {
    const controller: any = seat(1)
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [], stack: [], rulesEnabled: true }
    const cage = card('Monkey Cage', 'Artifact')
    const entrant = { id: 'entrant', name: 'Bear', type_line: 'Creature — Bear', cmc: 3,
      power: '2', toughness: '2', colors: ['G'], keywords: [] }
    controller.battlefieldCards.push(cage, entrant)
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'permanent-entered', cardId: entrant.id,
      seatId: 1, typeLine: entrant.type_line, manaValue: 3 }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards).not.toContain(cage)
    expect(controller.battlefieldCards.filter((permanent: any) => permanent.isToken
      && permanent.name === 'Monkey')).toHaveLength(3)
  })

  it('Pinnacle Starcage links small artifacts and creatures, then creates a Robot for each released card', () => {
    const controller: any = seat(1, { manaCounters: { white: 2, blue: 0, black: 0,
      red: 0, green: 0, colorless: 6 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [], stack: [], rulesEnabled: true }
    const starcage = { ...card('Pinnacle Starcage', 'Artifact'), cmc: 8 }
    const creature = { id: 'small-creature', name: 'Bear', type_line: 'Creature — Bear', cmc: 2,
      power: '2', toughness: '2', colors: ['G'], keywords: [], ownerSeatId: 1 }
    const artifact: any = { id: 'small-artifact', name: 'Clue', type_line: 'Artifact — Clue', cmc: 0,
      ownerSeatId: 1 }
    const large = { id: 'large', name: 'Dragon', type_line: 'Creature — Dragon', cmc: 5,
      power: '5', toughness: '5', ownerSeatId: 1 }
    controller.battlefieldCards.push(starcage, creature, artifact, large)
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'permanent-entered', cardId: starcage.id,
      seatId: 1, typeLine: 'Artifact' }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(controller.exileCards).toContain(creature)
    expect(controller.exileCards).toContain(artifact)
    expect(controller.battlefieldCards).toContain(large)
    expect(starcage.returnLinkedExileOnLeave).toBe(true)
    const activation = activateLandAbility([controller], game, 1, starcage.id, 0)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.graveyardCards).toContain(creature)
    expect(controller.graveyardCards).toContain(artifact)
    expect(controller.battlefieldCards).not.toContain(starcage)
    expect(controller.battlefieldCards.filter((permanent: any) => permanent.isToken
      && permanent.name === 'Robot')).toHaveLength(2)
  })

  it('Prototype Portal imprints an artifact and only copies it when X matches its mana value', () => {
    const controller: any = seat(1, { manaCounters: { white: 0, blue: 0, black: 0,
      red: 0, green: 0, colorless: 2 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    controller.mainDeck.push({ id: 'draw-card', name: 'Land', type_line: 'Basic Land — Forest' })
    const portal = card('Prototype Portal', 'Artifact')
    const artifact: any = { id: 'artifact', name: 'Mana Rock', type_line: 'Artifact', cmc: 2,
      mana_cost: '{2}', oracle_text: '{T}: Add {C}.', colors: [], keywords: [], ownerSeatId: 1 }
    controller.battlefieldCards.push(portal)
    controller.handCards.push(artifact)
    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'permanent-entered', cardId: portal.id,
      seatId: 1, typeLine: 'Artifact' }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(resolvePendingKeywordChoice([controller], game, 1, { value: 'yes' }, definitions)).toMatchObject({ ok: true })
    // The only eligible card is chosen without a prompt.
    expect(game.stack).toHaveLength(0)
    expect(game.pendingKeywordChoice ?? null).toBeNull()
    expect(portal.imprintedCardId).toBe(artifact.id)
    expect(artifact.exiledWithCardId).toBe(portal.id)
    expect(controller.handCount).toBe(controller.handCards.length)
    expect(controller.exileCount).toBe(controller.exileCards.length)

    const wrongX = activateLandAbility([controller], game, 1, portal.id, 0, undefined, 1)
    expect(wrongX.ok).toBe(false)
    const activation = activateLandAbility([controller], game, 1, portal.id, 0, undefined, 2)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.filter((permanent: any) => permanent.isToken)).toHaveLength(1)
    expect(controller.battlefieldCards.find((permanent: any) => permanent.isToken)).toMatchObject({
      name: 'Mana Rock', type_line: 'Artifact', isToken: true,
    })
  })

  it('Phyrexian Processor records life paid as it enters and activates to create one matching Minion', () => {
    const controller: any = seat(1, { lifeTotal: 25, manaCounters: { white: 0, blue: 0,
      black: 0, red: 0, green: 0, colorless: 4 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [], rulesEnabled: true }
    const processor = { ...card('Phyrexian Processor', 'Artifact'), cmc: 4, mana_cost: '{4}' }
    controller.handCards.push(processor)
    const cast = castSpell([controller], game, 1, processor.id, getCardSpellDefinition(processor))
    expect(cast, JSON.stringify(cast)).toMatchObject({ ok: true })
    const entryChoice = resolveTopOfStack([controller], game)
    expect(entryChoice, JSON.stringify(entryChoice)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(game.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision',
      decision: { type: 'chooseNumber', min: 0, max: 25 } })
    const paid = resolvePendingKeywordChoice([controller], game, 1, { value: '7' })
    expect(paid, JSON.stringify(paid)).toMatchObject({ ok: true })
    expect(controller.lifeTotal).toBe(18)
    expect(game.stack).toHaveLength(0)
    const enteredProcessor: any = controller.battlefieldCards.find((permanent: any) =>
      permanent.id === processor.id)
    expect(enteredProcessor.processorLifePaid).toBe(7)
    controller.manaCounters.colorless = 4
    const activation = activateLandAbility([controller], game, 1, processor.id, 0)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    const minions = controller.battlefieldCards.filter((permanent: any) =>
      permanent.isToken && permanent.name === 'Minion')
    expect(minions).toHaveLength(1)
    expect(minions[0]).toMatchObject({ power: 7, toughness: 7,
      type_line: 'Token Creature — Phyrexian Minion', colors: ['B'] })
  })

  it('Oketra’s Monument reduces white creature spell generic costs and creates vigilant Warriors', () => {
    const controller: any = seat(1, { manaCounters: { white: 1, blue: 0, black: 0,
      red: 0, green: 0, colorless: 0 } })
    const game: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [], stack: [],
      spellCastCountsBySeatThisTurn: {}, rulesEnabled: true }
    const monument = card("Oketra's Monument", 'Artifact',
      'White creature spells you cast cost {1} less to cast.\nWhenever you cast a creature spell, create a 1/1 white Warrior creature token with vigilance.')
    const creature = { id: 'creature-spell', name: 'Bear', type_line: 'Creature — Bear', cmc: 2,
      mana_cost: '{1}{W}', power: '2', toughness: '2', colors: ['W'], keywords: [], ownerSeatId: 1 }
    controller.battlefieldCards.push(monument)
    controller.handCards.push(creature)
    const cast = castSpell([controller], game, 1, creature.id, getCardSpellDefinition(creature))
    expect(cast, JSON.stringify(cast)).toMatchObject({ ok: true })

    const definitions = flatBattlefieldTriggers([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'spell-cast', seatId: 1,
      cardId: 'second-creature', typeLine: 'Creature — Bear', spellNumberThisTurn: 2 }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards.some((permanent: any) => permanent.isToken
      && permanent.name === 'Warrior' && permanent.keywords.includes('Vigilance'))).toBe(true)
  })
})
