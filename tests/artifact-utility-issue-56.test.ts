import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
  hasNoMaximumHandSize,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  activateLandAbility,
  castSpell,
  deriveCardCharacteristics,
  expireEndOfTurnEffects,
  hasKeyword,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { getManaPayment } from '../server/rules-mana.mjs'

const cardNames = [
  'Atarka Monument',
  'Azorius Keyrune',
  'Boros Keyrune',
  'Carnelian Orb of Dragonkind',
  'Chronatog Totem',
  'Cursed Mirror',
  'Decanter of Endless Water',
  'Dimir Keyrune',
  'Dromoka Monument',
  'Firdoch Core',
  'Foriysian Totem',
  'Fountain of Ichor',
  "Gideon's Memorial",
  'Golgari Keyrune',
  'Gruul Keyrune',
  'Kolaghan Monument',
  'Mimic',
  'Moonsnare Prototype',
  'Ojutai Monument',
  'Orzhov Keyrune',
  "Patriar's Seal",
  'Phyrexian Totem',
  'Rakdos Keyrune',
  'Relic of Legends',
  'Selesnya Keyrune',
  'Silumgar Monument',
  'Simic Keyrune',
  'Sonic Screwdriver',
  'Spinning Wheel',
  'Thought Vessel',
  'Thunder Totem',
  'Warden of the Wall',
]

type Card = any
type Seat = Record<string, any>
type TurnState = Record<string, any>

let profiles = new Map<string, Card>()
let dragonSpellProfile: Card

function createSeats(): Seat[] {
  return [1, 2].map((id) => ({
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
    exileCards: [],
    exileCount: 0,
  }))
}

function createTurnState(overrides: Record<string, unknown> = {}): TurnState {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    landPlayUsedThisTurn: false,
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    ...overrides,
  }
}

function cardFromProfile(name: string, id: string, ownerSeatId = 1): Card {
  return {
    ...profiles.get(name),
    id,
    ownerSeatId,
    rotation: 0,
  }
}

function addManaForCost(seat: Seat, manaCost: string): void {
  for (const [, symbol] of manaCost.matchAll(/\{([^}]+)\}/g)) {
    if (/^\d+$/.test(symbol)) {
      seat.manaCounters.colorless += Number(symbol)
    } else if (symbol === 'C') {
      seat.manaCounters.colorless += 1
    } else {
      const color = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' }[symbol[0]]
      if (color) seat.manaCounters[color] += 1
    }
  }
}

function addAbundantMana(seat: Seat): void {
  for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 20
}

function activateWithManaColor(
  seats: Seat[],
  state: TurnState,
  source: Card,
  abilityIndex: number,
  color: string,
) {
  return activateLandAbility(
    seats,
    state,
    1,
    source.id,
    abilityIndex,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    color,
  )
}

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cardNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  try {
    const rows = database.exec(`
      SELECT name, type_line, cmc, mana_cost, power, toughness, colors, keywords,
        keyword_values, keyword_costs, oracle_text, produced_mana, card_faces,
        legalities, scryfall_uri
      FROM cards
      WHERE name IN (${escapedNames})
        OR name = 'Scion of Ugin'
      ORDER BY name
    `)[0]?.values ?? []
    for (const row of rows) {
      const [
        name, typeLine, cmc, manaCost, power, toughness, colors, keywords,
        keywordValues, keywordCosts, oracleText, producedMana, cardFaces,
        legalities, scryfallUri,
      ] = row as [string, string, number, string, string, string, string, string, string, string, string, string, string, string, string]
      if (JSON.parse(legalities || '{}').commander !== 'legal') continue
      const profile = {
        name,
        type_line: typeLine,
        cmc,
        mana_cost: manaCost,
        power,
        toughness,
        colors: JSON.parse(colors || '[]'),
        keywords: JSON.parse(keywords || '[]'),
        keywordValues: JSON.parse(keywordValues || '{}'),
        keywordCosts: JSON.parse(keywordCosts || '{}'),
        oracle_text: oracleText,
        produced_mana: JSON.parse(producedMana || '[]'),
        card_faces: JSON.parse(cardFaces || '[]'),
        scryfall_uri: scryfallUri,
        tokens: [],
      }
      if (name === 'Scion of Ugin') {
        dragonSpellProfile ??= profile
      } else if (!profiles.has(name)) {
        profiles.set(name, profile)
      }
    }
  } finally {
    database.close()
  }
})

describe('issue #56 artifact rules', () => {
  it('compiles and accepts a cast for every Commander-legal cohort profile', () => {
    expect([...profiles.keys()].sort()).toEqual([...cardNames].sort())
    for (const name of cardNames) {
      const card = cardFromProfile(name, `spell-${name}`)
      const definition = getCardSpellDefinition(card)
      expect(definition, `${name} spell definition`).toBeTruthy()

      const seats = createSeats()
      const seat = seats[0]
      addManaForCost(seat, card.mana_cost)
      seat.handCards.push(card)
      const state = createTurnState()
      expect(castSpell(seats, state, seat.id, card.id, definition!).ok, name).toBe(true)
      expect(state.stack).toHaveLength(1)
    }
  })

  it('animates each printed artifact creature profile and expires the animation', () => {
    const animationProfiles = [...profiles.values()]
      .filter((card) => /\bThis artifact becomes .+ artifact creature\b/i.test(card.oracle_text))
    expect(animationProfiles.length).toBeGreaterThan(10)

    for (const profile of animationProfiles) {
      const seats = createSeats()
      const source = cardFromProfile(profile.name, `animation-${profile.name}`)
      seats[0].battlefieldCards.push(source)
      const state = createTurnState()
      addAbundantMana(seats[0])
      const getAnimationOp = (ability: Card) =>
        ability.instructions?.flatMap((instruction: Card) => instruction.program ?? [])
          .find((step: Card) => step?.op === 'animate')
      const abilities = getCardActivatedAbilityDefinition(source)?.activatedAbilities ?? []
      const abilityIndex = abilities.findIndex((ability: Card) => Boolean(getAnimationOp(ability)))
      expect(abilityIndex, `${profile.name} animation ability`).toBeGreaterThanOrEqual(0)
      expect(activateLandAbility(seats, state, 1, source.id, abilityIndex).ok, profile.name).toBe(true)
      expect(resolveTopOfStack(seats, state).ok, profile.name).toBe(true)
      const characteristics = deriveCardCharacteristics(source, state.continuousEffects, seats, state)
      const animation = getAnimationOp(abilities[abilityIndex])
      expect(characteristics.typeLine).toMatch(/\bCreature\b/)
      if (animation.power !== undefined) expect(characteristics.power).toBe(animation.power)
      if (animation.toughness !== undefined) expect(characteristics.toughness).toBe(animation.toughness)
      expect(characteristics.colors.map((color: string) => color.toLowerCase()).sort())
        .toEqual([...(animation.colors ?? [])].sort())
      const subtypes = characteristics.typeLine.split('—', 2)[1]?.trim().split(/\s+/) ?? []
      for (const subtype of animation.subtypes ?? []) expect(subtypes).toContain(subtype)
      for (const keyword of animation.addKeywords ?? []) expect(hasKeyword(characteristics, keyword)).toBe(true)
      expect(characteristics.allCreatureTypes).toBe(animation.allCreatureTypes === true)
      if (profile.name === 'Foriysian Totem') {
        refreshBattlefieldRuleEffects(seats, state)
        const updated = deriveCardCharacteristics(source, state.continuousEffects, seats, state)
        expect(updated.canBlockAdditional).toBe(true)
      }

      expireEndOfTurnEffects(state, seats)
      expect(deriveCardCharacteristics(source, state.continuousEffects, seats, state).typeLine)
        .not.toMatch(/\bCreature\b/)
    }
  })

  it('limits Chronatog Totem to one pump and turn-skip activation each turn', () => {
    const seats = createSeats()
    const source = cardFromProfile('Chronatog Totem', 'chronatog-totem')
    seats[0].battlefieldCards.push(source)
    addAbundantMana(seats[0])
    const state = createTurnState()
    const abilities = getCardActivatedAbilityDefinition(source)?.activatedAbilities ?? []
    const animationIndex = abilities.findIndex((ability: Card) =>
      ability.instructions?.some((instruction: Card) =>
        instruction.program?.some((step: Card) => step?.op === 'animate')))
    const oncePerTurnIndex = abilities.findIndex((ability: Card) => ability.oncePerTurn)

    expect(animationIndex).toBeGreaterThanOrEqual(0)
    expect(oncePerTurnIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(seats, state, 1, source.id, animationIndex).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(activateLandAbility(seats, state, 1, source.id, oncePerTurnIndex).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.skippedTurnSeatIds).toEqual([1])
    expect(activateLandAbility(seats, state, 1, source.id, oncePerTurnIndex).ok).toBe(false)
  })

  it('grants haste to a Dragon spell cast using Carnelian Orb mana', () => {
    const seats = createSeats()
    const orb = cardFromProfile('Carnelian Orb of Dragonkind', 'carnelian-orb')
    seats[0].battlefieldCards.push(orb)
    const state = createTurnState()
    expect(activateLandAbility(seats, state, 1, orb.id, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.red).toBe(1)

    const dragon = { ...dragonSpellProfile, id: 'dragon-spell', ownerSeatId: 1, rotation: 0 }
    seats[0].manaCounters.colorless += 5
    seats[0].handCards.push(dragon)
    expect(castSpell(seats, state, 1, dragon.id, getCardSpellDefinition(dragon)!).ok).toBe(true)
    expect(state.stack).toHaveLength(1) // RV46R: "it gains haste" is no trigger
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const creature = seats[0].battlefieldCards.find((card) => card.id === dragon.id)
    expect(creature).toBeDefined()
    expect(hasKeyword(
      deriveCardCharacteristics(creature, state.continuousEffects, seats, state),
      'Haste',
    )).toBe(true)
  })

  it('resolves the artifact-target, legendary-creature, and creature utility abilities', () => {
    const seats = createSeats()
    const state = createTurnState()
    addAbundantMana(seats[0])

    const screwdriver = cardFromProfile('Sonic Screwdriver', 'sonic-screwdriver')
    const artifactTarget = {
      id: 'screwdriver-target',
      name: 'Tapped Artifact',
      type_line: 'Artifact',
      rotation: 90,
    }
    seats[0].battlefieldCards.push(screwdriver, artifactTarget)
    expect(activateLandAbility(seats, state, 1, screwdriver.id, 1, artifactTarget.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(artifactTarget.rotation).toBe(0)
    const unblockableCreature = {
      id: 'screwdriver-unblockable-target',
      name: 'Unblockable Target',
      type_line: 'Creature — Scout',
      power: '2',
      toughness: '2',
      keywords: [],
    }
    seats[0].battlefieldCards.push(unblockableCreature)
    screwdriver.rotation = 0
    expect(activateLandAbility(
      seats,
      state,
      1,
      screwdriver.id,
      2,
      unblockableCreature.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(hasKeyword(
      deriveCardCharacteristics(unblockableCreature, state.continuousEffects, seats, state),
      "Can't be blocked",
    )).toBe(true)
    expireEndOfTurnEffects(state, seats)
    expect(hasKeyword(
      deriveCardCharacteristics(unblockableCreature, state.continuousEffects, seats, state),
      "Can't be blocked",
    )).toBe(false)

    const seal = cardFromProfile("Patriar's Seal", 'patriars-seal')
    const legendaryCreature = {
      id: 'legendary-creature',
      name: 'Legendary Creature',
      type_line: 'Legendary Creature — Wizard',
      rotation: 90,
    }
    seats[0].battlefieldCards.push(seal, legendaryCreature)
    expect(activateLandAbility(seats, state, 1, seal.id, 1, legendaryCreature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(legendaryCreature.rotation).toBe(0)

    const wheel = cardFromProfile('Spinning Wheel', 'spinning-wheel')
    const creature = {
      id: 'wheel-target',
      name: 'Wheel Target',
      type_line: 'Creature — Scout',
      rotation: 0,
    }
    seats[0].battlefieldCards.push(wheel, creature)
    expect(activateLandAbility(seats, state, 1, wheel.id, 1, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(creature.rotation).toBe(90)
  })

  it('uses Relic of Legends to tap a legendary creature for chosen mana', () => {
    const seats = createSeats()
    const state = createTurnState()
    const relic = cardFromProfile('Relic of Legends', 'relic-of-legends')
    const legendary = {
      id: 'legendary-mana-source',
      name: 'Legendary Mana Source',
      type_line: 'Legendary Creature — Wizard',
      rotation: 0,
    }
    seats[0].battlefieldCards.push(relic, legendary)

    expect(activateLandAbility(
      seats,
      state,
      1,
      relic.id,
      1,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [legendary.id],
      undefined,
      undefined,
      'blue',
    ).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(legendary.rotation).toBe(90)
    expect(seats[0].manaCounters.blue).toBe(1)
  })

  it('sacrifices Mimic for chosen mana and keeps its animation temporary', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = cardFromProfile('Mimic', 'mimic-mana')
    seats[0].battlefieldCards.push(source)

    expect(activateWithManaColor(seats, state, source, 0, 'green').ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].graveyardCards).toContain(source)
    expect(seats[0].manaCounters.green).toBe(1)

    const animatedMimic = cardFromProfile('Mimic', 'mimic-animation')
    seats[0].battlefieldCards.push(animatedMimic)
    addAbundantMana(seats[0])
    const animationIndex = (getCardActivatedAbilityDefinition(animatedMimic)?.activatedAbilities ?? [])
      .findIndex((ability: Card) =>
        ability.instructions?.some((instruction: Card) =>
          instruction.program?.some((step: Card) => step?.op === 'animate')))
    expect(activateLandAbility(seats, state, 1, animatedMimic.id, animationIndex).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(
      animatedMimic,
      state.continuousEffects,
      seats,
      state,
    )
    expect(characteristics.power).toBe(3)
    expect(characteristics.toughness).toBe(3)
    expect(characteristics.typeLine).toMatch(/\bShapeshifter\b/)
    expireEndOfTurnEffects(state, seats)
    expect(deriveCardCharacteristics(animatedMimic, state.continuousEffects, seats, state).typeLine)
      .not.toMatch(/\bCreature\b/)
  })

  it('grants creature tokens Gideon’s Memorial’s power and vigilance bonus', () => {
    const seats = createSeats()
    const memorial = cardFromProfile("Gideon's Memorial", 'gideons-memorial-static')
    const token = {
      id: 'creature-token',
      name: 'Soldier',
      type_line: 'Token Creature — Soldier',
      power: '1',
      toughness: '1',
      keywords: [],
      isToken: true,
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(memorial, token)
    const state = createTurnState()
    refreshBattlefieldRuleEffects(seats, state)
    const characteristics = deriveCardCharacteristics(token, state.continuousEffects, seats, state)
    expect(characteristics.power).toBe(2)
    expect(characteristics.toughness).toBe(1)
    expect(hasKeyword(characteristics, 'Vigilance')).toBe(true)
    expect(activateWithManaColor(seats, state, memorial, 0, 'blue').ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].restrictedManaCounters.planeswalker.blue).toBe(1)
    expect(getManaPayment(seats[0], { generic: 1 })).toBeNull()
    expect(getManaPayment(seats[0], { generic: 1 }, 'planeswalker')).not.toBeNull()
  })

  it('gives Warden of the Wall its creature characteristics only during opponents’ turns', () => {
    const seats = createSeats()
    const warden = cardFromProfile('Warden of the Wall', 'warden-of-the-wall')
    seats[0].battlefieldCards.push(warden)
    const ownTurn = createTurnState({ activeSeatId: 1 })
    const opponentTurn = createTurnState({ activeSeatId: 2 })
    refreshBattlefieldRuleEffects(seats, ownTurn)
    refreshBattlefieldRuleEffects(seats, opponentTurn)

    const ownTurnCharacteristics = deriveCardCharacteristics(
      warden,
      ownTurn.continuousEffects,
      seats,
      ownTurn,
    )
    expect(ownTurnCharacteristics.typeLine).not.toMatch(/\bCreature\b/)

    const opponentTurnCharacteristics = deriveCardCharacteristics(
      warden,
      opponentTurn.continuousEffects,
      seats,
      opponentTurn,
    )
    expect(opponentTurnCharacteristics.typeLine).toMatch(/\bCreature\b/)
    expect(hasKeyword(opponentTurnCharacteristics, 'Flying')).toBe(true)
  })

  it.each(['top', 'bottom'])('lets the target owner put a Moonsnare target on the %s', (position) => {
    const seats = createSeats()
    const state = createTurnState()
    const prototype = cardFromProfile('Moonsnare Prototype', `moonsnare-${position}`)
    const target = {
      ...cardFromProfile('Atarka Monument', `target-${position}`, 2),
      type_line: 'Artifact Creature — Golem',
    }
    seats[0].handCards.push(prototype)
    seats[0].manaCounters = { white: 0, blue: 20, black: 0, red: 0, green: 0, colorless: 20 }
    seats[1].battlefieldCards.push(target)
    const filler = { id: `filler-${position}`, name: 'Filler' }
    seats[1].mainDeck.push(filler)
    const abilityIndex = (getCardActivatedAbilityDefinition(prototype)?.activatedAbilities ?? [])
      .findIndex((ability: Card) => ability.activationZone === 'hand')

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(seats, state, 1, prototype.id, abilityIndex, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: 2,
      decision: { type: 'chooseOption' },
    })
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: position }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[1].battlefieldCards).not.toContain(target)
    expect(seats[1].mainDeck[position === 'top' ? seats[1].mainDeck.length - 1 : 0]).toBe(target)
  })

  it('requires Gideon’s Memorial’s hand ability to target an attacker or blocker', () => {
    const seats = createSeats()
    const source = cardFromProfile("Gideon's Memorial", 'gideons-memorial')
    const attacker = {
      ...cardFromProfile('Atarka Monument', 'attacking-creature', 2),
      type_line: 'Creature — Soldier',
      power: '4',
      toughness: '5',
    }
    seats[0].handCards.push(source)
    seats[0].manaCounters = { white: 20, blue: 0, black: 0, red: 0, green: 0, colorless: 20 }
    seats[1].battlefieldCards.push(attacker)
    const state = createTurnState({ attackers: [{ cardId: attacker.id, defenderSeatId: 1 }] })
    const abilityIndex = (getCardActivatedAbilityDefinition(source)?.activatedAbilities ?? [])
      .findIndex((ability: Card) => ability.activationZone === 'hand')

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(
      seats,
      createTurnState(),
      1,
      source.id,
      abilityIndex,
      attacker.id,
    ).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, source.id, abilityIndex, attacker.id).ok).toBe(true)
    expect(seats[0].graveyardCards).toContain(source)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(attacker.damageMarked).toBe(4)
  })

  it('copies an optional creature with Cursed Mirror and grants haste only until end of turn', () => {
    const seats = createSeats()
    const source = cardFromProfile('Cursed Mirror', 'cursed-mirror')
    const creature = {
      ...cardFromProfile('Atarka Monument', 'copy-target', 2),
      type_line: 'Creature — Dragon',
      power: '5',
      toughness: '5',
      colors: ['R', 'G'],
      keywords: [],
    }
    seats[0].handCards.push(source)
    seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 20, green: 0, colorless: 20 }
    seats[1].battlefieldCards.push(creature)
    const state = createTurnState()
    const definition = getCardSpellDefinition(source)

    expect(castSpell(seats, state, 1, source.id, definition!).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    const mirror = seats[0].battlefieldCards.find((card) => card.id === source.id)!
    let characteristics = deriveCardCharacteristics(mirror, state.continuousEffects, seats, state)
    expect(characteristics.typeLine).toMatch(/\bCreature\b/)
    expect(characteristics.power).toBe(5)
    expect(hasKeyword(characteristics, 'Haste')).toBe(true)

    expireEndOfTurnEffects(state, seats)
    characteristics = deriveCardCharacteristics(mirror, state.continuousEffects, seats, state)
    expect(characteristics.typeLine).not.toMatch(/\bCreature\b/)
    expect(hasKeyword(characteristics, 'Haste')).toBe(false)

    const declinedMirror = cardFromProfile('Cursed Mirror', 'cursed-mirror-declined')
    seats[0].handCards.push(declinedMirror)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 2
    expect(castSpell(
      seats,
      state,
      1,
      declinedMirror.id,
      getCardSpellDefinition(declinedMirror)!,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'decline' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    const declined = seats[0].battlefieldCards.find((card) => card.id === declinedMirror.id)!
    expect(deriveCardCharacteristics(declined, state.continuousEffects, seats, state).typeLine)
      .not.toMatch(/\bCreature\b/)
  })

  it('enforces the seven-card cleanup limit and honors a no-maximum-hand-size artifact', () => {
    const seats = createSeats()
    const state = createTurnState({ step: 'endStep' })
    seats[0].handCards = Array.from({ length: 9 }, (_, index) => ({
      id: `cleanup-${index}`,
      name: `Cleanup Card ${index}`,
    }))
    seats[0].handCount = seats[0].handCards.length

    const cleanup = advanceCombatStep(seats, state)
    expect(cleanup.ok).toBe(true)
    expect(cleanup.turnState.step).toBe('cleanup')
    expect(cleanup.turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: 1,
      decision: { type: 'chooseObjects', min: 2, max: 2 },
    })
    const discarded = resolvePendingKeywordChoice(
      seats,
      cleanup.turnState,
      1,
      { values: ['cleanup-0', 'cleanup-1'] },
      getBattlefieldTriggeredAbilities,
    )
    expect(discarded.ok, discarded.error).toBe(true)
    expect(cleanup.turnState.pendingKeywordChoice ?? null).toBeNull()
    expect(seats[0].handCards).toHaveLength(7)
    expect(seats[0].graveyardCards.map((card) => card.id)).toEqual(['cleanup-0', 'cleanup-1'])
    expect(seats[0].handCount).toBe(7)
    expect(seats[0].graveyardCount).toBe(2)

    const vessel = cardFromProfile('Thought Vessel', 'thought-vessel')
    const decanter = cardFromProfile('Decanter of Endless Water', 'decanter-of-endless-water')
    seats[0].battlefieldCards.push(vessel, decanter)
    seats[0].handCards.push({ id: 'no-limit-card', name: 'No Limit Card' })
    expect(hasNoMaximumHandSize(seats, 1)).toBe(true)
    const noLimitCleanup = advanceCombatStep(
      seats,
      createTurnState({ step: 'endStep' }),
    )
    expect(noLimitCleanup.ok).toBe(true)
    expect(noLimitCleanup.turnState.pendingKeywordChoice).toBeUndefined()
  })

  it('queues Phyrexian Totem’s damage trigger only while it is a creature', () => {
    const seats = createSeats()
    const source = cardFromProfile('Phyrexian Totem', 'phyrexian-totem')
    seats[0].battlefieldCards.push(source)
    seats[0].battlefieldCards.push(
      { id: 'sacrifice-one', name: 'Sacrifice One', type_line: 'Artifact' },
      { id: 'sacrifice-two', name: 'Sacrifice Two', type_line: 'Creature — Scout' },
    )
    const state = createTurnState()
    addAbundantMana(seats[0])
    const abilities = getCardActivatedAbilityDefinition(source)?.activatedAbilities ?? []
    const animationIndex = abilities.findIndex((ability: Card) =>
      ability.instructions?.some((instruction: Card) =>
        instruction.program?.some((step: Card) => step?.op === 'animate')))
    const damageEvent = {
      type: 'damage-dealt',
      sourceCardId: 'damage-source',
      targetCardId: source.id,
      amount: 2,
      targetSeatId: 1,
    }
    expect(flatBattlefieldTriggers(seats, [damageEvent], state).some(
      (ability: Card) => ability.instructions?.some(
        (instruction: Card) => JSON.stringify(instruction).includes('"op":"sacrifice"'),
      ),
    )).toBe(false)
    expect(activateLandAbility(seats, state, 1, source.id, animationIndex).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)

    const triggers = flatBattlefieldTriggers(seats, [damageEvent], state)
    expect(triggers.some((ability: Card) => ability.instructions?.some(
      (instruction: Card) => JSON.stringify(instruction).includes('"op":"sacrifice"'),
    ))).toBe(true)
    expect(queueTriggeredAbilities(seats, state, [damageEvent], getBattlefieldTriggeredAbilities))
      .toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseObjects', min: 2, max: 2 },
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, {
      values: ['sacrifice-one', 'sacrifice-two'],
    }).ok).toBe(true)
    expect(seats[0].battlefieldCards.map((card) => card.id))
      .not.toContain('sacrifice-one')
    expect(seats[0].battlefieldCards.map((card) => card.id))
      .not.toContain('sacrifice-two')
  })
})
