import { beforeAll, describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import {
  getBattlefieldContinuousEffects,
  getBattlefieldReplacementEffects,
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { castSpell } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import {
  applyReplacementEffects,
  validContinuousEffect,
  validReplacementEffect,
} from '../server/rules-state.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'

const cardNames = [
  'Power Matrix',
  'Revelsong Horn',
  "Rhonas's Monument",
  'Roller Coaster',
  'Sacred Armory',
  'Scale of Chiss-Goria',
  'Scroll of the Masters',
  'Spirit Shield',
  'Staff of Zegon',
  'Sword of the Chosen',
  "Tawnos's Weaponry",
  'Thran Forge',
  'Thran Weaponry',
  'Thunderstaff',
  'Tooth of Chiss-Goria',
  'Tower of Champions',
  'Trigon of Rage',
  'Veil of Assimilation',
  'Vibrating Sphere',
  'War Horn',
  'Weakstone',
  'Zelyon Sword',
]

const abilityCounts: Record<string, number> = {
  'Power Matrix': 1,
  'Revelsong Horn': 1,
  "Rhonas's Monument": 0,
  'Roller Coaster': 0,
  'Sacred Armory': 1,
  'Scale of Chiss-Goria': 1,
  'Scroll of the Masters': 1,
  'Spirit Shield': 1,
  'Staff of Zegon': 1,
  'Sword of the Chosen': 1,
  "Tawnos's Weaponry": 1,
  'Thran Forge': 1,
  'Thran Weaponry': 1,
  'Thunderstaff': 1,
  'Tooth of Chiss-Goria': 1,
  'Tower of Champions': 1,
  'Trigon of Rage': 2,
  'Veil of Assimilation': 0,
  'Vibrating Sphere': 0,
  'War Horn': 0,
  'Weakstone': 0,
  'Zelyon Sword': 1,
}

const state = () => ({
  turnNumber: 1,
  activeSeatId: 1,
  step: 'precombatMain',
  prioritySeatId: 1,
  passedPrioritySeatIds: [] as number[],
  stack: [] as Record<string, any>[],
  continuousEffects: [] as Record<string, any>[],
  replacementEffects: [] as Record<string, any>[],
  attackers: [] as Record<string, any>[],
  pendingKeywordChoice: null as Record<string, any> | null,
  rulesEnabled: true,
})

const seat = (id = 1) => ({
  id,
  resumeToken: `seat-${id}`,
  lifeTotal: 30,
  manaCounters: { white: 30, blue: 30, black: 30, red: 30, green: 30, colorless: 30 },
  battlefieldCards: [] as Record<string, any>[],
  graveyardCards: [] as Record<string, any>[],
  handCards: [] as Record<string, any>[],
  exileCards: [] as Record<string, any>[],
  mainDeck: [] as Record<string, any>[],
})

const creature = (
  id: string,
  ownerSeatId: number,
  power = 2,
  toughness = 3,
  overrides: Record<string, any> = {},
) => ({
  id,
  name: id,
  ownerSeatId,
  type_line: 'Creature — Human',
  power,
  toughness,
  colors: [],
  keywords: [],
  rotation: 0,
  ...overrides,
})

async function loadCards() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const quotedNames = cardNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`
    SELECT id,name,type_line,cmc,mana_cost,power,toughness,colors,keywords,keyword_values,
      keyword_costs,oracle_text,produced_mana,card_faces,legalities
    FROM cards
    WHERE name IN (${quotedNames})
  `)[0]?.values ?? []
  const cards = new Map<string, any>()
  try {
    for (const row of rows) {
      const [id, name, typeLine, cmc, manaCost, power, toughness, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, cardFaces, legalities] = row as string[]
      const existing = cards.get(name)
      const legal = JSON.parse(legalities || '{}').commander === 'legal'
      const existingLegal = existing?.legalities?.commander === 'legal'
      if (existing && (existingLegal || !legal)) continue
      cards.set(name, {
        id,
        name,
        type_line: typeLine,
        cmc,
        mana_cost: manaCost,
        ...(power && Number.isSafeInteger(Number(power)) ? { power: Number(power) } : {}),
        ...(toughness && Number.isSafeInteger(Number(toughness)) ? { toughness: Number(toughness) } : {}),
        colors: JSON.parse(colors || '[]'),
        keywords: JSON.parse(keywords || '[]'),
        keywordValues: JSON.parse(keywordValues || '{}'),
        keywordCosts: JSON.parse(keywordCosts || '{}'),
        oracle_text: oracleText,
        produced_mana: JSON.parse(producedMana || '[]'),
        card_faces: JSON.parse(cardFaces || '[]'),
        legalities: JSON.parse(legalities || '{}'),
        ownerSeatId: 1,
        rotation: 0,
        tokens: [],
      })
    }
  } finally {
    database.close()
  }
  return cards
}

function cardFromCatalog(name: string, id = name.toLocaleLowerCase('en').replaceAll(' ', '-')) {
  return { ...structuredClone(cards.get(name)!), id, ownerSeatId: 1, rotation: 0 }
}

function installContinuousEffects(
  seats: ReturnType<typeof seat>[],
  game: ReturnType<typeof state>,
) {
  game.continuousEffects = getBattlefieldContinuousEffects(seats)
}

function queueEvents(
  seats: ReturnType<typeof seat>[],
  game: ReturnType<typeof state>,
  events: Record<string, any>[],
) {
  return queueTriggeredAbilities(
    seats,
    game,
    events,
    getBattlefieldTriggeredAbilities(seats, events, game),
  )
}

function activateTarget(
  seats: ReturnType<typeof seat>[],
  game: ReturnType<typeof state>,
  source: Record<string, any>,
  target: Record<string, any>,
  abilityIndex = 0,
  additionalPermanentCostCardIds?: string[],
) {
  return activateLandAbility(
    seats,
    game,
    source.ownerSeatId,
    source.id,
    abilityIndex,
    target.id,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    additionalPermanentCostCardIds,
  )
}

let cards: Map<string, any>

describe('Power/toughness modification issue #289', () => {
  beforeAll(async () => {
    cards = await loadCards()
  })

  it('audits all assigned profiles and leaves the excluded Attraction unsupported', () => {
    expect([...cards.keys()].sort()).toEqual([...cardNames].sort())
    const attraction = cards.get('Roller Coaster')!
    expect(attraction.type_line).toContain('Attraction')
    expect(getCardRuleDefinition(attraction)).toBeTruthy()
    expect(getCardSpellDefinition(attraction)).toBeTruthy()
    expect(getCardActivatedAbilityDefinition(attraction, [seat()])?.activatedAbilities ?? [])
      .toHaveLength(0)

    for (const name of cardNames.filter((candidate) => candidate !== 'Roller Coaster')) {
      const card = cards.get(name)!
      const profile = getCardRuleDefinition(card)
      expect(profile, name).toBeTruthy()
      expect(getCardSpellDefinition(card), name).toBeTruthy()
      const controller = seat()
      controller.battlefieldCards.push(card)
      const abilities = getCardActivatedAbilityDefinition(card, [controller])?.activatedAbilities ?? []
      expect(abilities, name).toHaveLength(abilityCounts[name] ?? 0)
      for (const ability of abilities) {
        expect((ability.instructions ?? []).every(isValidRuleInstruction), `${name} instructions`)
          .toBe(true)
      }
      for (const effect of profile?.continuousEffects ?? []) {
        expect(validContinuousEffect({
          ...effect,
          sourceCardId: card.id,
          controllerSeatId: controller.id,
        }), `${name} continuous effect`).toBe(true)
      }
      for (const effect of profile?.replacementEffects ?? []) {
        expect(validReplacementEffect({
          ...effect,
          sourceCardId: card.id,
          controllerSeatId: controller.id,
          targetSeatId: controller.id,
        }), `${name} replacement effect`).toBe(true)
      }
    }
    expect(cards.get('Thran Weaponry')?.keywords).toContain('Echo')
    expect(cards.get('Thran Weaponry')?.keywordCosts?.Echo).toBeTruthy()
  })

  it('applies turn-, attack-, and controller-scoped static modifiers', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const sphere = cardFromCatalog('Vibrating Sphere')
    const horn = cardFromCatalog('War Horn')
    const weakstone = cardFromCatalog('Weakstone')
    const ownAttacker = creature('own-attacker', controller.id)
    const opposingAttacker = creature('opposing-attacker', opponent.id)
    controller.battlefieldCards.push(sphere, horn, weakstone, ownAttacker)
    opponent.battlefieldCards.push(opposingAttacker)
    game.attackers = [{ cardId: ownAttacker.id }, { cardId: opposingAttacker.id }]
    installContinuousEffects([controller, opponent], game)

    expect(deriveCardCharacteristics(ownAttacker, game.continuousEffects, [controller, opponent], game))
      .toMatchObject({ power: 4, toughness: 3 })
    expect(deriveCardCharacteristics(
      opposingAttacker, game.continuousEffects, [controller, opponent], game,
    )).toMatchObject({ power: 1, toughness: 3 })

    game.activeSeatId = opponent.id
    expect(deriveCardCharacteristics(ownAttacker, game.continuousEffects, [controller, opponent], game))
      .toMatchObject({ power: 2, toughness: 1 })
  })

  it('resolves every targeted stat ability, including additional and counter costs', () => {
    const cases = [
      ['Power Matrix', 1, 1, ['Flying', 'First strike', 'Trample']],
      ['Revelsong Horn', 1, 1, []],
      ['Sacred Armory', 1, 0, []],
      ['Scale of Chiss-Goria', 0, 1, []],
      ['Scroll of the Masters', 2, 2, []],
      ['Spirit Shield', 0, 2, []],
      ['Staff of Zegon', -2, 0, []],
      ['Sword of the Chosen', 2, 2, []],
      ["Tawnos's Weaponry", 1, 1, []],
      ['Thran Forge', 1, 0, []],
      ['Tooth of Chiss-Goria', 1, 0, []],
      ['Tower of Champions', 6, 6, []],
      ['Trigon of Rage', 3, 0, []],
      ['Zelyon Sword', 2, 0, []],
    ] as const

    for (const [name, power, toughness, keywords] of cases) {
      const controller = seat()
      const game = state()
      const source = cardFromCatalog(name)
      const target = creature(`target-${name}`, controller.id, 2, 3, {
        ...(name === 'Sword of the Chosen' ? { type_line: 'Legendary Creature — Human' } : {}),
      })
      controller.battlefieldCards.push(source, target)
      if (name === 'Scroll of the Masters') source.counters = { lore: 2 }
      if (name === 'Trigon of Rage') source.counters = { charge: 3 }

      const additionalCost = name === 'Revelsong Horn'
        ? creature('horn-cost-creature', controller.id)
        : undefined
      if (additionalCost) controller.battlefieldCards.push(additionalCost)
      const activation = activateTarget(
        [controller],
        game,
        source,
        target,
        name === 'Trigon of Rage' ? 1 : 0,
        additionalCost ? [additionalCost.id] : undefined,
      )
      expect(activation.ok, `${name}: ${activation.error}`).toBe(true)
      expect(resolveTopOfStack([controller], game).ok).toBe(true)

      const characteristics = deriveCardCharacteristics(target, game.continuousEffects, [controller], game)
      expect(characteristics, name).toMatchObject({
        power: 2 + power,
        toughness: 3 + toughness,
      })
      for (const keyword of keywords) expect(characteristics.keywords).toContain(keyword)
      if (name === 'Thran Forge') expect(characteristics.typeLine).toMatch(/\bArtifact\b/)
      if (additionalCost) expect(additionalCost.rotation).toBe(90)
      if (['Spirit Shield', "Tawnos's Weaponry", 'Zelyon Sword'].includes(name)) {
        source.rotation = 0
        expect(deriveCardCharacteristics(
          target, game.continuousEffects, [controller], game,
        )).toMatchObject({ power: 2, toughness: 3 })
      }
    }
  })

  it('keeps tapped-source global bonuses only while the artifact remains tapped', () => {
    const controller = seat()
    const game = state()
    const weaponry = cardFromCatalog('Thran Weaponry')
    const target = creature('weaponry-target', controller.id)
    controller.battlefieldCards.push(weaponry, target)

    const activation = activateLandAbility([controller], game, controller.id, weaponry.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    installContinuousEffects([controller], game)
    expect(deriveCardCharacteristics(target, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 4, toughness: 5 })

    weaponry.rotation = 0
    installContinuousEffects([controller], game)
    expect(deriveCardCharacteristics(target, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 2, toughness: 3 })
  })

  it('reduces green creature spell costs and triggers Rhonas’s Monument', () => {
    const controller = seat()
    const game = state()
    const monument = cardFromCatalog("Rhonas's Monument")
    const target = creature('monument-target', controller.id)
    controller.battlefieldCards.push(monument, target)
    controller.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
    const greenCreature = {
      ...creature('green-spell', controller.id),
      name: 'Green Creature Spell',
      mana_cost: '{1}{G}',
      cmc: 2,
      colors: ['G'],
      oracle_text: '',
    }
    controller.handCards.push(greenCreature)
    const spell = {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 1, green: 1 },
      instructions: [],
    }
    const cast = castSpell([controller], game, controller.id, greenCreature.id, spell)
    expect(cast.ok, cast.error).toBe(true)

    game.stack = []
    expect(queueEvents([controller], game, [{
      type: 'spell-cast',
      cardId: 'green-creature-trigger',
      seatId: controller.id,
      spellType: 'Creature',
      typeLine: 'Creature — Elf',
      isCreatureSpell: true,
    }])).toBe(1)
    expect(triggerTargetView(game)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'creature',
    })
    expect(resolvePendingKeywordChoice(
      [controller], game, controller.id, { value: target.id },
    ).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(deriveCardCharacteristics(target, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 4, toughness: 5, keywords: expect.arrayContaining(['Trample']) })
  })

  it('counts noncreature spells for Scroll of the Masters and artifacts for Veil of Assimilation', () => {
    const controller = seat()
    const game = state()
    const scroll = cardFromCatalog('Scroll of the Masters')
    const veil = cardFromCatalog('Veil of Assimilation')
    const target = creature('trigger-target', controller.id)
    controller.battlefieldCards.push(scroll, veil, target)

    expect(queueEvents([controller], game, [{
      type: 'spell-cast',
      cardId: 'creature-spell',
      seatId: controller.id,
      spellType: 'Creature',
      typeLine: 'Creature — Elf',
      isCreatureSpell: true,
    }])).toBe(0)
    expect(queueEvents([controller], game, [{
      type: 'spell-cast',
      cardId: 'noncreature-spell',
      seatId: controller.id,
      spellType: 'Sorcery',
      typeLine: 'Sorcery',
      isCreatureSpell: false,
    }])).toBe(1)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(getCounterAmount(scroll, 'lore')).toBe(1)

    expect(queueEvents([controller], game, [{
      type: 'permanent-entered',
      cardId: veil.id,
      seatId: controller.id,
      typeLine: veil.type_line,
    }])).toBe(1)
    expect(triggerTargetView(game)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'creature',
    })
    expect(resolvePendingKeywordChoice(
      [controller], game, controller.id, { value: target.id },
    ).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(deriveCardCharacteristics(target, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 3, toughness: 4, keywords: expect.arrayContaining(['Vigilance']) })
  })

  it('enters Trigon with charge counters and pays each activation cost', () => {
    const controller = seat()
    const game = state()
    const trigon = cardFromCatalog('Trigon of Rage')
    const target = creature('trigon-target', controller.id)
    controller.handCards.push(trigon)
    controller.battlefieldCards.push(target)
    const spell = getCardSpellDefinition(trigon)
    expect(spell).toBeTruthy()
    const cast = castSpell([controller], game, controller.id, trigon.id, spell)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    const battlefieldTrigon = controller.battlefieldCards.find((card) => card.id === trigon.id)!
    expect(getCounterAmount(battlefieldTrigon, 'charge')).toBe(3)

    expect(activateLandAbility([controller], game, controller.id, trigon.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(getCounterAmount(battlefieldTrigon, 'charge')).toBe(4)

    battlefieldTrigon.rotation = 0
    const activation = activateTarget([controller], game, battlefieldTrigon, target, 1)
    expect(activation.ok, activation.error).toBe(true)
    expect(getCounterAmount(battlefieldTrigon, 'charge')).toBe(3)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(deriveCardCharacteristics(target, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 5, toughness: 3 })
  })

  it('prevents one combat damage to its controller only while Thunderstaff is untapped', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const staff = cardFromCatalog('Thunderstaff')
    const attacker = creature('damage-attacker', opponent.id)
    controller.battlefieldCards.push(staff)
    opponent.battlefieldCards.push(attacker)
    game.replacementEffects = getBattlefieldReplacementEffects([controller, opponent])
    const combatDamage = {
      type: 'damage',
      sourceCardId: attacker.id,
      targetSeatId: controller.id,
      amount: 3,
      combatDamage: true,
    }

    expect(applyReplacementEffects([controller, opponent], game, combatDamage).event.amount).toBe(2)
    staff.rotation = 90
    game.replacementEffects = getBattlefieldReplacementEffects([controller, opponent])
    expect(applyReplacementEffects([controller, opponent], game, combatDamage).event.amount).toBe(3)
    staff.rotation = 0
    game.replacementEffects = getBattlefieldReplacementEffects([controller, opponent])
    expect(applyReplacementEffects([controller, opponent], game, {
      ...combatDamage,
      combatDamage: false,
    }).event.amount).toBe(3)
    expect(applyReplacementEffects([controller, opponent], game, {
      ...combatDamage,
      sourceCardId: 'noncreature-source',
    }).event.amount).toBe(3)
  })

  it('applies artifact affinity when casting either Chiss-Goria artifact', () => {
    for (const name of ['Scale of Chiss-Goria', 'Tooth of Chiss-Goria']) {
      const controller = seat()
      const game = state()
      const artifact = cardFromCatalog(name)
      const otherArtifact = cardFromCatalog('Sacred Armory', 'affinity-artifact')
      controller.battlefieldCards.push(otherArtifact)
      controller.handCards.push(artifact)
      controller.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      const spell = getCardSpellDefinition(artifact)
      expect(spell, name).toBeTruthy()
      const cast = castSpell([controller], game, controller.id, artifact.id, spell)
      expect(cast.ok, `${name}: ${cast.error}`).toBe(true)
    }
  })
})
