import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { getCardLandRulesDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'

function createSeat(id = 1): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    mainDeck: [] as ReturnType<typeof createCard>[],
    deckCount: 0,
    handCards: [] as ReturnType<typeof createCard>[],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [] as ReturnType<typeof createCard>[],
    graveyardCards: [] as ReturnType<typeof createCard>[],
    graveyardCount: 0,
    exileCards: [] as ReturnType<typeof createCard>[],
    exileCount: 0,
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
    stack: [] as Record<string, unknown>[],
    continuousEffects: [],
    replacementEffects: [],
    landPlayUsedThisTurn: false,
  }
}

function createCard(
  id: string,
  name: string,
  type_line: string,
  oracle_text = '',
  mana_cost = '',
  produced_mana: string[] = [],
): any {
  const card = {
    id,
    ownerSeatId: 1,
    name,
    type_line,
    mana_cost,
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana,
    oracle_text,
    card_faces: [],
    tokens: [],
    scryfall_uri: `local:${name}`,
    imageUrl: '',
    rotation: 0,
    x: 50,
    y: 50,
  }
  return {
    ...card,
    ...(getCardLandRulesDefinition(card)
      ? { landRulesDefinition: getCardLandRulesDefinition(card) }
      : {}),
  }
}

function getSpellDefinition(card: ReturnType<typeof createCard>) {
  const definition = getCardSpellDefinition(card)
  if (definition) return definition
  const manaCost: Record<string, number> = { generic: 0 }
  const colorBySymbol: Record<string, string> = {
    W: 'white',
    U: 'blue',
    B: 'black',
    R: 'red',
    G: 'green',
    C: 'colorless',
  }
  for (const [, symbol] of card.mana_cost.matchAll(/\{(\d+|[WUBRGC])\}/g)) {
    const color = colorBySymbol[symbol]
    const key = color ?? 'generic'
    manaCost[key] = (manaCost[key] ?? 0) + (color ? 1 : Number(symbol))
  }
  const typeLine = card.type_line.split(/\s+[—-]\s+/, 1)[0]
  const permanentType = /\bCreature\b/i.test(typeLine)
    ? 'creature'
    : /\bArtifact\b/i.test(typeLine)
      ? 'artifact'
      : /\bEnchantment\b/i.test(typeLine)
        ? 'enchantment'
        : /\bPlaneswalker\b/i.test(typeLine)
          ? 'planeswalker'
          : undefined
  return {
    manaCost,
    speed: permanentType ? 'sorcery' : /\bInstant\b/i.test(typeLine) ? 'instant' : 'sorcery',
    ...(permanentType ? { permanentType } : {}),
    instructions: [],
  }
}

const refugeText =
  '{2}{G}{U}, {T}: You may cast spells and nonland permanents as though they had flash until end of turn.'
const archwayText =
  '{2}, {T}: The next artifact spell you cast this turn costs {2} less to cast.'
const mistriseText =
  '{2}, {T}: You may cast creature spells as though they had flash this turn.'
const canyonsText =
  '{2}, {T}: You may cast creature spells as though they had flash.'

function activateAndResolve(seats: ReturnType<typeof createSeat>[], state: ReturnType<typeof createTurnState>, land: ReturnType<typeof createCard>) {
  const activation = activateLandAbility(seats, state, 1, land.id, 0)
  expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
  expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
}

function setOpponentTurnWithPriority(state: ReturnType<typeof createTurnState>) {
  state.activeSeatId = 2
  state.step = 'declareAttackers'
  state.prioritySeatId = 1
}

describe('activated land casting permissions and artifact cost reduction', () => {
  it('compiles every Commander-legal profile from the checked-in catalog', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const names = ["Alchemist's Refuge", 'Archway of Innovation', 'Mistrise Village', 'Winding Canyons']
    const escapedNames = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const rows = database.exec(`
      SELECT DISTINCT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards
      WHERE name IN (${escapedNames})
    `)[0]?.values ?? []
    const profiles = new Map<string, ReturnType<typeof getCardLandRulesDefinition>>()
    const failures: string[] = []
    let legalProfileCount = 0
    try {
      for (const row of rows) {
        const [
          name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
          keywordCosts, oracleText, producedMana, cardFaces, legalities,
        ] = row as [string, string, number, string, string, string, string, string, string, string, string, string]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        legalProfileCount += 1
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
        const definition = getCardLandRulesDefinition(card)
        if (!definition) {
          failures.push(`${name}: catalog Oracle profile did not compile`)
          continue
        }
        profiles.set(name, definition)
      }
    } finally {
      database.close()
    }
    expect([...profiles.keys()].sort()).toEqual([...names].sort())
    expect(legalProfileCount).toBe(names.length)
    expect(failures).toEqual([])
    expect(profiles.get("Alchemist's Refuge")?.activatedAbilities?.[0]?.instructions?.[0])
      .toEqual({ type: 'effectProgram', program: [{ op: 'grantCastingPermission', scope: 'allNonlandSpells', duration: 'endOfCurrentTurn' }] })
    expect(profiles.get('Archway of Innovation')?.activatedAbilities?.[0]?.instructions?.[0])
      .toMatchObject(legacy({ type: 'effectProgram', program: [{ op: 'grantNextSpellPermission', kind: 'improvise' }] }))
    expect(profiles.get('Mistrise Village')?.activatedAbilities?.[0]?.instructions?.[0])
      .toMatchObject(legacy({ type: 'effectProgram', program: [{ op: 'grantNextSpellPermission', kind: 'uncounterable' }] }))
    expect(profiles.get('Winding Canyons')?.activatedAbilities?.[0]?.instructions?.[0])
      .toEqual({ type: 'effectProgram', program: [{ op: 'grantCastingPermission', scope: 'creatureSpells', duration: 'endOfCurrentTurn' }] })
  })

  it('gives Alchemist’s Refuge flash timing for all spells but does not change land-play timing or priority', () => {
    const firstSeat = createSeat()
    const secondSeat = createSeat(2)
    const state = createTurnState()
    const seats = [firstSeat, secondSeat]
    const refuge = createCard('refuge', "Alchemist's Refuge", 'Land', refugeText)
    firstSeat.battlefieldCards.push(refuge)
    firstSeat.manaCounters.colorless = 2
    firstSeat.manaCounters.green = 1
    firstSeat.manaCounters.blue = 1

    const ability = getCardLandRulesDefinition(refuge)?.activatedAbilities?.[0]
    expect(ability?.instructions?.[0]).toEqual({ type: 'effectProgram', program: [{ op: 'grantCastingPermission', scope: 'allNonlandSpells', duration: 'endOfCurrentTurn' }] })
    activateAndResolve(seats, state, refuge)
    setOpponentTurnWithPriority(state)

    const sorcery = createCard('sorcery', 'Flash-Timed Sorcery', 'Sorcery', 'Draw a card.', '{1}')
    firstSeat.handCards.push(sorcery)
    firstSeat.manaCounters.colorless = 1
    const sorceryCast = castSpell(seats, state, 1, sorcery.id, getSpellDefinition(sorcery))
    expect(sorceryCast.ok, JSON.stringify(sorceryCast)).toBe(true)

    state.stack = []
    state.prioritySeatId = 1
    const creature = createCard('creature', 'Flash-Timed Creature', 'Creature — Bear', '', '{1}')
    firstSeat.handCards.push(creature)
    firstSeat.manaCounters.colorless = 1
    const creatureCast = castSpell(seats, state, 1, creature.id, getSpellDefinition(creature))
    expect(creatureCast.ok, JSON.stringify(creatureCast)).toBe(true)

    state.stack = []
    state.prioritySeatId = 1
    const landCreature = createCard('land-creature', 'Land Creature', 'Land Creature — Dryad', '', '{1}')
    firstSeat.handCards.push(landCreature)
    firstSeat.manaCounters.colorless = 1
    expect(castSpell(
      seats,
      state,
      1,
      landCreature.id,
      getSpellDefinition(landCreature),
    )).toMatchObject({ ok: false, error: 'Sorcery-speed spells require your main phase and an empty stack.' })

    state.stack = []
    state.prioritySeatId = 2
    expect(castSpell(seats, state, 1, 'another-creature', {
      manaCost: { generic: 1 },
      speed: 'sorcery',
      permanentType: 'creature',
      instructions: [],
    })).toMatchObject({ ok: false, error: 'Only the player with priority can cast a spell.' })

    state.prioritySeatId = 1
    const plains = createCard('plains', 'Plains', 'Basic Land — Plains', '{T}: Add {W}.')
    firstSeat.handCards.push(plains)
    expect(playBasicLand(seats, state, 1, plains.id)).toMatchObject({ ok: false })

    state.turnNumber += 1
    state.stack = []
    const expired = createCard('expired', 'Expired Creature', 'Creature — Bear', '', '{1}')
    firstSeat.manaCounters.colorless = 1
    firstSeat.handCards.push(expired)
    expect(castSpell(seats, state, 1, expired.id, getSpellDefinition(expired))).toMatchObject({ ok: false })
  })

  it('uses the catalog Alchemist’s Refuge cost and still grants flash through end of turn', () => {
    const firstSeat = createSeat()
    const secondSeat = createSeat(2)
    const state = createTurnState()
    const seats = [firstSeat, secondSeat]
    const refuge = createCard(
      'refuge',
      "Alchemist's Refuge",
      'Land',
      '{T}: Add {C}.\n{G}{U}, {T}: You may cast spells this turn as though they had flash.',
      '',
      ['C'],
    )
    firstSeat.battlefieldCards.push(refuge)
    firstSeat.manaCounters.green = 1
    firstSeat.manaCounters.blue = 1
    activateAndResolve(seats, state, refuge)
    setOpponentTurnWithPriority(state)
    const sorcery = createCard('sorcery', 'Catalog Refuge Sorcery', 'Sorcery', '', '')
    firstSeat.handCards.push(sorcery)
    expect(castSpell(seats, state, 1, sorcery.id, getSpellDefinition(sorcery))).toMatchObject({ ok: true })
  })

  it('limits Mistrise Village flash timing to creatures and to the current turn', () => {
    const firstSeat = createSeat()
    const secondSeat = createSeat(2)
    const state = createTurnState()
    const seats = [firstSeat, secondSeat]
    const village = createCard('village', 'Mistrise Village', 'Land', mistriseText)
    firstSeat.battlefieldCards.push(village)
    firstSeat.manaCounters.colorless = 2
    activateAndResolve(seats, state, village)
    setOpponentTurnWithPriority(state)

    const creature = createCard('creature', 'Village Creature', 'Creature — Bear', '', '{1}')
    firstSeat.handCards.push(creature)
    firstSeat.manaCounters.colorless = 1
    const creatureCast = castSpell(seats, state, 1, creature.id, getSpellDefinition(creature))
    expect(creatureCast.ok, JSON.stringify(creatureCast)).toBe(true)

    state.stack = []
    const sorcery = createCard('sorcery', 'Not a Creature', 'Sorcery', 'Draw a card.', '{1}')
    firstSeat.handCards.push(sorcery)
    firstSeat.manaCounters.colorless = 1
    expect(castSpell(seats, state, 1, sorcery.id, getSpellDefinition(sorcery))).toMatchObject({ ok: false })

    state.turnNumber += 1
    state.stack = []
    const expired = createCard('expired', 'Expired Village Creature', 'Creature — Bear', '', '{1}')
    firstSeat.manaCounters.colorless = 1
    firstSeat.handCards.push(expired)
    expect(castSpell(seats, state, 1, expired.id, getSpellDefinition(expired))).toMatchObject({ ok: false })
  })

  it('keeps Winding Canyons creature permission for the rest of the game when no duration is stated', () => {
    const firstSeat = createSeat()
    const secondSeat = createSeat(2)
    const state = createTurnState()
    const seats = [firstSeat, secondSeat]
    const canyons = createCard('canyons', 'Winding Canyons', 'Land', canyonsText)
    firstSeat.battlefieldCards.push(canyons)
    firstSeat.manaCounters.colorless = 2
    activateAndResolve(seats, state, canyons)
    expect(state.spellCastingPermissions).toMatchObject([{
      scope: 'creatureSpells',
      duration: 'game',
      grantedAtTurnNumber: 1,
    }])

    firstSeat.battlefieldCards = []
    state.stack = []
    const afterFirstTurn = advanceTurnWithCombat(seats, state)
    const afterSecondTurn = advanceTurnWithCombat(seats, afterFirstTurn)
    afterSecondTurn.activeSeatId = 2
    afterSecondTurn.prioritySeatId = 1
    afterSecondTurn.step = 'declareAttackers'
    const creature = createCard('creature', 'Persistent Permission Creature', 'Creature — Bear', '', '{1}')
    firstSeat.handCards.push(creature)
    firstSeat.manaCounters.colorless = 1
    const creatureCast = castSpell(seats, afterSecondTurn, 1, creature.id, getSpellDefinition(creature))
    expect(creatureCast.ok, JSON.stringify(creatureCast)).toBe(true)

    afterSecondTurn.stack = []
    const sorcery = createCard('sorcery', 'Not a Creature', 'Sorcery', 'Draw a card.', '{1}')
    firstSeat.handCards.push(sorcery)
    expect(castSpell(seats, afterSecondTurn, 1, sorcery.id, getSpellDefinition(sorcery))).toMatchObject({ ok: false })
  })

  it('expires the checked-in Winding Canyons permission at the end of the granting turn', () => {
    const firstSeat = createSeat()
    const secondSeat = createSeat(2)
    const state = createTurnState()
    const seats = [firstSeat, secondSeat]
    const canyons = createCard(
      'canyons',
      'Winding Canyons',
      'Land',
      '{T}: Add {C}.\n{2}, {T}: You may cast creature spells this turn as though they had flash.',
      '',
      ['C'],
    )
    firstSeat.battlefieldCards.push(canyons)
    firstSeat.manaCounters.colorless = 2
    activateAndResolve(seats, state, canyons)
    setOpponentTurnWithPriority(state)

    const creature = createCard('creature', 'Current-Turn Creature', 'Creature — Bear', '', '{1}')
    firstSeat.handCards.push(creature)
    firstSeat.manaCounters.colorless = 1
    expect(castSpell(seats, state, 1, creature.id, getSpellDefinition(creature))).toMatchObject({ ok: true })

    state.stack = []
    state.turnNumber += 1
    const laterCreature = createCard('later-creature', 'Later-Turn Creature', 'Creature — Bear', '', '{1}')
    firstSeat.handCards.push(laterCreature)
    expect(castSpell(seats, state, 1, laterCreature.id, getSpellDefinition(laterCreature))).toMatchObject({ ok: false })
  })

  it('reduces only the next artifact spell’s generic cost and preserves the reduction after failed payment', () => {
    const firstSeat = createSeat()
    const state = createTurnState()
    const seats = [firstSeat]
    const archway = createCard('archway', 'Archway of Innovation', 'Land', archwayText)
    firstSeat.battlefieldCards.push(archway)
    firstSeat.manaCounters.colorless = 2
    activateAndResolve(seats, state, archway)
    expect(state.artifactSpellCostReductionsThisTurn).toMatchObject([{
      amount: 2,
      grantedAtTurnNumber: 1,
    }])

    const expensiveArtifact = createCard(
      'expensive-artifact',
      'Expensive Artifact',
      'Artifact Creature — Golem',
      '',
      '{4}',
    )
    firstSeat.handCards.push(expensiveArtifact)
    expect(castSpell(
      seats,
      state,
      1,
      expensiveArtifact.id,
      getSpellDefinition(expensiveArtifact),
    )).toMatchObject({ ok: false })
    expect(state.artifactSpellCostReductionsThisTurn).toHaveLength(1)

    firstSeat.manaCounters.colorless = 2
    expect(castSpell(
      seats,
      state,
      1,
      expensiveArtifact.id,
      getSpellDefinition(expensiveArtifact),
    )).toMatchObject({ ok: true })
    expect(firstSeat.manaCounters.colorless).toBe(0)
    expect(state.artifactSpellCostReductionsThisTurn).toHaveLength(0)
  })

  it('does not spend an artifact reduction on a nonartifact spell or reduce colored mana symbols', () => {
    const firstSeat = createSeat()
    const state = createTurnState()
    const seats = [firstSeat]
    const archway = createCard('archway', 'Archway of Innovation', 'Land', archwayText)
    firstSeat.battlefieldCards.push(archway)
    firstSeat.manaCounters.colorless = 3
    activateAndResolve(seats, state, archway)

    const instant = createCard('instant', 'Ordinary Instant', 'Instant', 'Draw a card.', '{1}')
    firstSeat.handCards.push(instant)
    expect(castSpell(seats, state, 1, instant.id, getSpellDefinition(instant))).toMatchObject({ ok: true })
    expect(state.artifactSpellCostReductionsThisTurn).toHaveLength(1)

    state.stack = []
    const coloredArtifact = createCard(
      'colored-artifact',
      'Colored Artifact',
      'Artifact Creature — Golem',
      '',
      '{2}{U}',
    )
    firstSeat.manaCounters.blue = 1
    firstSeat.handCards.push(coloredArtifact)
    expect(castSpell(
      seats,
      state,
      1,
      coloredArtifact.id,
      getSpellDefinition(coloredArtifact),
    )).toMatchObject({ ok: true })
    expect(firstSeat.manaCounters.blue).toBe(0)
    expect(state.artifactSpellCostReductionsThisTurn).toHaveLength(0)
  })

  it('grants Archway of Innovation’s catalog next-spell Improvise and consumes it on that spell', () => {
    const firstSeat = createSeat()
    const state = createTurnState()
    const seats = [firstSeat]
    const archway = createCard(
      'archway',
      'Archway of Innovation',
      'Land',
      "This land enters tapped unless you control an Island.\n{T}: Add {U}.\n{U}, {T}: The next spell you cast this turn has improvise. (Your artifacts can help cast that spell. Each artifact you tap after you're done activating mana abilities pays for {1}.)",
      '',
      ['U'],
    )
    firstSeat.battlefieldCards.push(archway)
    firstSeat.manaCounters.blue = 1
    activateAndResolve(seats, state, archway)
    const artifacts = [
      createCard('artifact-one', 'Artifact One', 'Artifact', ''),
      createCard('artifact-two', 'Artifact Two', 'Artifact', ''),
    ]
    firstSeat.battlefieldCards.push(...artifacts)
    const sorcery = createCard('sorcery', 'Improvise Sorcery', 'Sorcery', '', '{2}')
    firstSeat.handCards.push(sorcery)
    expect(castSpell(
      seats,
      state,
      1,
      sorcery.id,
      getSpellDefinition(sorcery),
      {},
      [],
      { improviseCardIds: artifacts.map((artifact) => artifact.id) },
    )).toMatchObject({ ok: true })
    expect(artifacts.map((artifact) => artifact.rotation)).toEqual([90, 90])
    expect(state.nextSpellImprovisePermissions).toHaveLength(0)
  })

  it('grants Mistrise Village’s catalog next-spell uncounterability once', () => {
    const firstSeat = createSeat()
    const state = createTurnState()
    const seats = [firstSeat]
    const village = createCard(
      'village',
      'Mistrise Village',
      'Land',
      "This land enters tapped unless you control a Mountain or a Forest.\n{T}: Add {U}.\n{U}, {T}: The next spell you cast this turn can't be countered.",
      '',
      ['U'],
    )
    firstSeat.battlefieldCards.push(village)
    firstSeat.manaCounters.blue = 1
    activateAndResolve(seats, state, village)
    const sorcery = createCard('sorcery', 'Uncounterable Sorcery', 'Sorcery', '', '')
    firstSeat.handCards.push(sorcery)
    const firstCast = castSpell(seats, state, 1, sorcery.id, getSpellDefinition(sorcery))
    expect(firstCast).toMatchObject({ ok: true })
    expect(firstCast.stackObject?.cardSnapshot).toMatchObject({ cantBeCountered: true })
    expect(state.nextSpellUncounterablePermissions).toHaveLength(0)

    state.stack = []
    const secondSorcery = createCard('second-sorcery', 'Ordinary Sorcery', 'Sorcery', '', '')
    firstSeat.handCards.push(secondSorcery)
    const secondCast = castSpell(seats, state, 1, secondSorcery.id, getSpellDefinition(secondSorcery))
    expect(secondCast).toMatchObject({ ok: true })
    expect(secondCast.stackObject?.cardSnapshot?.cantBeCountered).toBeUndefined()
  })
})
