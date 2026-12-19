import { beforeAll, describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { legacy, entryChoice } from './support/compiled'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import {
  cardHasRule,
  getBattlefieldContinuousEffects,
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import {
  activateLandAbility,
  queueTriggeredAbilities,
} from '../server/rules-stack.mjs'
import { castSpell } from '../server/rules-engine.mjs'
import {
  resolveWardPayment,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-resolution.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { activateKeywordAbility } from '../server/rules-casting.mjs'
import {
  performStateBasedActions,
  validContinuousEffect,
} from '../server/rules-state.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'

const cardNames = [
  'Aegis of the Meek',
  'Amulet of Safekeeping',
  "Ashnod's Battle Gear",
  'Banner of Kinship',
  'Baton of Courage',
  'Bone Flute',
  'Celestial Sword',
  'Coat of Arms',
  'Crown of Convergence',
  'Crown of Doom',
  'Cumber Stone',
  'Debris Field Crusher',
  'Door of Destinies',
  'Dragon Mask',
  'Endoskeleton',
  'Fire Nation Turret',
  'Flowstone Armor',
  'Glass of the Guildpact',
  'Hall of Triumph',
  'Infinite Hourglass',
  'Instruments of War',
  "Jabari's Banner",
  'Kiddie Coaster',
  'Leonin Sun Standard',
  'Long-Forgotten Gohei',
  'Lumen-Class Frigate',
  'Mightstone',
  'Mirror Box',
  'Obelisk of Urd',
  'Power Armor',
]

const abilityCounts: Record<string, number> = {
  'Aegis of the Meek': 1,
  "Ashnod's Battle Gear": 1,
  'Baton of Courage': 1,
  'Bone Flute': 1,
  'Celestial Sword': 1,
  'Crown of Convergence': 1,
  'Crown of Doom': 1,
  'Debris Field Crusher': 1,
  'Dragon Mask': 1,
  Endoskeleton: 1,
  'Fire Nation Turret': 2,
  'Flowstone Armor': 1,
  'Infinite Hourglass': 1,
  "Jabari's Banner": 1,
  'Leonin Sun Standard': 1,
  'Power Armor': 1,
}

const state = (): any => ({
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

const seat = (id = 1): any => ({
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
): any => ({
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

async function loadCards(): Promise<any> {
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

const COLOR_LETTERS: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }

function castArtifactWithEntryChoice(
  seats: ReturnType<typeof seat>[],
  game: ReturnType<typeof state>,
  card: Record<string, any>,
  choice: string,
  choiceKind: string,
) {
  const controller = seats.find((candidate) => candidate.id === card.ownerSeatId)!
  controller.handCards.push(card)
  const spell = getCardSpellDefinition(card)
  expect(spell).toBeTruthy()
  const cast = castSpell(seats, game, controller.id, card.id, spell)
  expect(cast.ok, cast.error).toBe(true)
  expect(resolveTopOfStack(seats, game).ok).toBe(true)
  expect(game.pendingKeywordChoice).toMatchObject({
    kind: 'effect-decision',
    chooserSeatId: controller.id,
    decision: { type: choiceKind === 'artifact-entry-color' ? 'chooseOption' : 'chooseName' },
  })
  if (choiceKind === 'artifact-entry-creature-type') {
    const pending = game.pendingKeywordChoice
    const stackObject = game.stack?.find((item) => item.id === pending.stackObjectId)
    expect(stackObject?.kind).toBe('spell')
    expect(stackObject?.instructions?.[pending.instructionIndex])
      .toEqual(entryChoice('chosenCreatureType'))
    expect(getCardSpellDefinition(stackObject?.cardSnapshot)?.instructions)
      .toContainEqual(entryChoice('chosenCreatureType'))
  }
  const choiceResult = resolvePendingKeywordChoice(
    seats,
    game,
    controller.id,
    { value: choiceKind === 'artifact-entry-color' ? COLOR_LETTERS[choice] : choice },
  )
  expect(choiceResult.ok, choiceResult.error).toBe(true)
  return controller.battlefieldCards.find((candidate) => candidate.id === card.id)!
}

let cards: Map<string, any>

describe('Power/toughness modification issue #288', () => {
  beforeAll(async () => {
    cards = await loadCards()
  })

  it('audits every assigned profile and leaves the excluded Attraction unsupported', () => {
    expect([...cards.keys()].sort()).toEqual([...cardNames].sort())
    const attraction = cards.get('Kiddie Coaster')!
    expect(attraction.type_line).toContain('Attraction')
    expect(getCardRuleDefinition(attraction)).toBeTruthy()
    expect(getCardSpellDefinition(attraction)).toBeTruthy()
    expect(getCardActivatedAbilityDefinition(attraction, [seat()])?.activatedAbilities ?? [])
      .toHaveLength(0)

    for (const name of cardNames.filter((candidate) => candidate !== 'Kiddie Coaster')) {
      const card = cards.get(name)!
      const profile = getCardRuleDefinition(card)
      expect(profile, name).toBeTruthy()
      expect(getCardSpellDefinition(card), name).toBeTruthy()
      const controller = seat()
      controller.battlefieldCards.push(card)
      const abilities = getCardActivatedAbilityDefinition(card, [controller])?.activatedAbilities ?? []
      expect(abilities, name).toHaveLength(abilityCounts[name] ?? 0)
      for (const ability of abilities) {
        expect(ability.instructions.every(isValidRuleInstruction), `${name} instructions`).toBe(true)
      }
      for (const effect of profile?.continuousEffects ?? []) {
        expect(validContinuousEffect({
          ...effect,
          sourceCardId: card.id,
          controllerSeatId: controller.id,
        }), `${name} continuous effect`).toBe(true)
      }
    }
  })

  it('applies shared-type, multicolor, opponent, and attacking-creature bonuses', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const coat = structuredClone(cards.get('Coat of Arms')!)
    const stone = structuredClone(cards.get('Cumber Stone')!)
    const glass = structuredClone(cards.get('Glass of the Guildpact')!)
    const mightstone = structuredClone(cards.get('Mightstone')!)
    const elf = creature('elf-warrior', controller.id, 2, 2, {
      type_line: 'Creature — Elf Warrior',
      colors: ['green'],
    })
    const human = creature('human-warrior', opponent.id, 2, 2, {
      type_line: 'Creature — Human Warrior',
      colors: ['white', 'blue'],
    })
    const goblin = creature('goblin', controller.id, 2, 2, {
      type_line: 'Creature — Goblin',
      colors: ['red'],
    })
    const multicolor = creature('multicolor', controller.id, 2, 2, {
      type_line: 'Creature — Wizard',
      colors: ['white', 'blue'],
    })
    controller.battlefieldCards.push(coat, stone, glass, mightstone, elf, goblin, multicolor)
    opponent.battlefieldCards.push(human)
    game.attackers = [{ cardId: elf.id }, { cardId: goblin.id }]
    installContinuousEffects([controller, opponent], game)

    expect(deriveCardCharacteristics(elf, game.continuousEffects, [controller, opponent], game))
      .toMatchObject({ power: 4, toughness: 3 })
    expect(deriveCardCharacteristics(human, game.continuousEffects, [controller, opponent], game))
      .toMatchObject({ power: 2, toughness: 3 })
    expect(deriveCardCharacteristics(goblin, game.continuousEffects, [controller, opponent], game))
      .toMatchObject({ power: 3, toughness: 2 })
    expect(deriveCardCharacteristics(multicolor, game.continuousEffects, [controller, opponent], game))
      .toMatchObject({ power: 3, toughness: 3 })
  })

  it('chooses artifact entry types and colors for tribal counters and bonuses', () => {
    const controller = seat()
    const game = state()
    const firstHuman = creature('first-human', controller.id, 2, 2, {
      type_line: 'Creature — Human Soldier',
    })
    const secondHuman = creature('second-human', controller.id, 2, 2, {
      type_line: 'Creature — Human Wizard',
    })
    const elf = creature('chosen-elf', controller.id, 2, 2, {
      type_line: 'Creature — Elf Warrior',
      colors: ['green'],
    })
    const spirit = creature('chosen-spirit', controller.id, 2, 2, {
      type_line: 'Creature — Spirit',
      colors: ['blue'],
    })
    controller.battlefieldCards.push(firstHuman, secondHuman, elf, spirit)
    controller.mainDeck.push({
      id: 'revealed-green-creature',
      name: 'Green Creature',
      type_line: 'Creature — Beast',
      colors: ['green'],
    })

    const banner = castArtifactWithEntryChoice(
      [controller], game, structuredClone(cards.get('Banner of Kinship')!),
      'Human', 'artifact-entry-creature-type',
    )
    expect(banner.fellowshipCounters).toBe(2)
    const door = castArtifactWithEntryChoice(
      [controller], game, structuredClone(cards.get('Door of Destinies')!),
      'Human', 'artifact-entry-creature-type',
    )
    expect(queueEvents([controller], game, [{
      type: 'spell-cast',
      seatId: controller.id,
      cardId: 'human-spell',
      typeLine: 'Creature — Human',
    }])).toBe(1)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(door.chargeCounters).toBe(1)

    const instruments = castArtifactWithEntryChoice(
      [controller], game, structuredClone(cards.get('Instruments of War')!),
      'Elf', 'artifact-entry-creature-type',
    )
    const obelisk = castArtifactWithEntryChoice(
      [controller], game, structuredClone(cards.get('Obelisk of Urd')!),
      'Elf', 'artifact-entry-creature-type',
    )
    const hall = castArtifactWithEntryChoice(
      [controller], game, structuredClone(cards.get('Hall of Triumph')!),
      'green', 'artifact-entry-color',
    )
    const convergence = structuredClone(cards.get('Crown of Convergence')!)
    const gohei = structuredClone(cards.get('Long-Forgotten Gohei')!)
    const frigate = structuredClone(cards.get('Lumen-Class Frigate')!)
    frigate.chargeCounters = 2
    controller.battlefieldCards.push(convergence, gohei, frigate)
    expect(instruments.chosenCreatureType).toBe('Elf')
    expect(obelisk.chosenCreatureType).toBe('Elf')
    expect(hall.chosenManaColor).toBe('green')
    installContinuousEffects([controller], game)

    expect(deriveCardCharacteristics(firstHuman, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 6, toughness: 6 })
    expect(deriveCardCharacteristics(elf, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 8, toughness: 8 })
    expect(deriveCardCharacteristics(spirit, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 4, toughness: 4 })
  })

  it('requires Amulet of Safekeeping payment when a spell or ability targets its controller', () => {
    const caster = seat(1)
    const amuletController = seat(2)
    const spellGame = state()
    amuletController.battlefieldCards.push(structuredClone(cards.get('Amulet of Safekeeping')!))
    const creatureToken = creature('amulet-token', amuletController.id, 2, 3, { isToken: true })
    const nontoken = creature('amulet-nontoken', amuletController.id, 2, 3)
    amuletController.battlefieldCards.push(creatureToken, nontoken)
    installContinuousEffects([caster, amuletController], spellGame)
    expect(deriveCardCharacteristics(
      creatureToken,
      spellGame.continuousEffects,
      [caster, amuletController],
      spellGame,
    )).toMatchObject({ power: 1, toughness: 3 })
    expect(deriveCardCharacteristics(
      nontoken,
      spellGame.continuousEffects,
      [caster, amuletController],
      spellGame,
    )).toMatchObject({ power: 2, toughness: 3 })
    const targetedSpell = {
      id: 'targeted-spell',
      name: 'Burst Lightning',
      ownerSeatId: caster.id,
      type_line: 'Instant',
      cmc: 1,
      mana_cost: '{R}',
      colors: ['R'],
      keywords: ['Kicker'],
      keywordCosts: { Kicker: { generic: 4 } },
    }
    caster.handCards.push(targetedSpell)
    const spellDefinition = getCardSpellDefinition(targetedSpell)!
    const spellTriggerDefinitions = getBattlefieldTriggeredAbilities(
      [caster, amuletController],
      [{ type: 'spell-targeted' }],
      spellGame,
    )
    const cast = castSpell(
      [caster, amuletController],
      spellGame,
      caster.id,
      targetedSpell.id,
      spellDefinition,
      { targetSeatId: amuletController.id },
      spellTriggerDefinitions,
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack([caster, amuletController], spellGame).ok).toBe(true)
    expect(spellGame.pendingWardPayment).toEqual({
      targetStackObjectId: cast.stackObject.id,
      payerSeatId: caster.id,
      amount: 1,
    })
    expect(resolveWardPayment([caster, amuletController], spellGame, caster.id, true))
      .toMatchObject({ ok: true, paid: true })
    expect(resolveTopOfStack([caster, amuletController], spellGame).ok).toBe(true)

    const abilityUser = seat(1)
    const abilityController = seat(2)
    abilityController.lifeTotal = 100
    const abilityGame = state()
    abilityController.battlefieldCards.push(
      structuredClone(cards.get('Amulet of Safekeeping')!),
    )
    const turret = structuredClone(cards.get('Fire Nation Turret')!)
    turret.chargeCounters = 50
    abilityUser.battlefieldCards.push(turret)
    const activation = activateLandAbility(
      [abilityUser, abilityController],
      abilityGame,
      abilityUser.id,
      turret.id,
      1,
      undefined,
      undefined,
      abilityController.id,
    )
    expect(activation.ok, activation.error).toBe(true)
    const activatedObject = abilityGame.stack.find((item) =>
      item.kind === 'activatedAbility' && item.sourceCardId === turret.id)!
    expect(resolveTopOfStack([abilityUser, abilityController], abilityGame).ok).toBe(true)
    expect(abilityGame.pendingWardPayment).toEqual({
      targetStackObjectId: activatedObject.id,
      payerSeatId: abilityUser.id,
      amount: 1,
    })
    expect(resolveWardPayment(
      [abilityUser, abilityController],
      abilityGame,
      abilityUser.id,
      true,
    )).toMatchObject({ ok: true, paid: true })
    expect(resolveTopOfStack([abilityUser, abilityController], abilityGame).ok).toBe(true)
    expect(abilityController.lifeTotal).toBe(50)
    expect(turret.chargeCounters ?? 0).toBe(0)
  })

  it('keeps tapped-source bonuses until untap and limits Aegis to a 1/1 creature', () => {
    const controller = seat()
    const game = state()
    const aegis = structuredClone(cards.get('Aegis of the Meek')!)
    const oneTwo = creature('one-two', controller.id, 1, 2)
    const oneOne = creature('one-one', controller.id, 1, 1)
    controller.battlefieldCards.push(aegis, oneTwo, oneOne)

    expect(activateLandAbility([controller], game, controller.id, aegis.id, 0, oneTwo.id).ok)
      .toBe(false)
    expect(activateLandAbility([controller], game, controller.id, aegis.id, 0, oneOne.id).ok)
      .toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(deriveCardCharacteristics(oneOne, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 2, toughness: 3 })

    for (const [name, power, toughness, targetControllerId] of [
      ["Ashnod's Battle Gear", 2, -2, controller.id],
      ['Flowstone Armor', 1, -1, 2],
      ['Endoskeleton', 0, 3, 2],
    ] as const) {
      const source = structuredClone(cards.get(name)!)
      const targetSeat = targetControllerId === controller.id ? controller : seat(2)
      const target = creature(`${name}-target`, targetSeat.id, 2, 3)
      controller.battlefieldCards.push(source)
      if (targetSeat !== controller) targetSeat.battlefieldCards.push(target)
      else controller.battlefieldCards.push(target)
      const seats = targetSeat === controller ? [controller] : [controller, targetSeat]
      const activation = activateLandAbility(seats, game, controller.id, source.id, 0, target.id)
      expect(activation.ok, name).toBe(true)
      expect(resolveTopOfStack(seats, game).ok, name).toBe(true)
      expect(cardHasRule(source, 'mayChooseNotToUntap'), name).toBe(true)
      expect(deriveCardCharacteristics(target, game.continuousEffects, seats, game))
        .toMatchObject({ power: 2 + power, toughness: 3 + toughness })

      source.rotation = 0
      queueTriggeredAbilities(seats, game, [{
        type: 'permanent-became-untapped',
        cardId: source.id,
        seatId: controller.id,
      }])
      expect(deriveCardCharacteristics(target, game.continuousEffects, seats, game))
        .toMatchObject({ power: 2, toughness: 3 })
    }
  })

  it('uses the controller’s basic land types for Power Armor', () => {
    const controller = seat()
    const game = state()
    const armor = structuredClone(cards.get('Power Armor')!)
    const target = creature('domain-target', controller.id, 2, 2)
    const landTypes = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']
    controller.battlefieldCards.push(
      armor,
      target,
      ...landTypes.map((subtype, index) => ({
        id: `domain-land-${index}`,
        name: `${subtype} land`,
        ownerSeatId: controller.id,
        type_line: `Basic Land — ${subtype}`,
        rotation: 0,
      })),
    )

    const activation = activateLandAbility(
      [controller], game, controller.id, armor.id, 0, target.id,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(deriveCardCharacteristics(target, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 7, toughness: 7 })
  })

  it('applies Door of Destinies counters to matching creature spells', () => {
    const controller = seat()
    const game = state()
    const door = structuredClone(cards.get('Door of Destinies')!)
    door.chosenCreatureType = 'Human'
    const human = creature('door-human', controller.id, 2, 2)
    controller.battlefieldCards.push(door, human)
    const event = {
      type: 'spell-cast',
      seatId: controller.id,
      cardId: 'human-spell',
      typeLine: 'Creature — Human',
    }

    expect(queueEvents([controller], game, [event])).toBe(1)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(door.chargeCounters).toBe(1)
    installContinuousEffects([controller], game)
    expect(deriveCardCharacteristics(human, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 3, toughness: 3 })
  })

  it('honors Mirror Box’s legend-rule exception and otherwise prompts for a permanent to keep', () => {
    const controller = seat()
    const game = state()
    const mirror = structuredClone(cards.get('Mirror Box')!)
    const first = creature('legend-one', controller.id, 2, 2, {
      name: 'Legendary Hero',
      type_line: 'Legendary Creature — Human',
    })
    const second = creature('legend-two', controller.id, 2, 2, {
      name: 'Legendary Hero',
      type_line: 'Legendary Creature — Human',
    })
    controller.battlefieldCards.push(mirror, first, second)
    installContinuousEffects([controller], game)

    performStateBasedActions([controller], game)
    expect(game.pendingKeywordChoice).toBeNull()
    expect(controller.battlefieldCards).toContain(first)
    expect(controller.battlefieldCards).toContain(second)
    expect(deriveCardCharacteristics(first, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 4, toughness: 4 })

    controller.battlefieldCards.splice(controller.battlefieldCards.indexOf(mirror), 1)
    game.continuousEffects = []
    performStateBasedActions([controller], game)
    expect(game.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: controller.id,
      decision: { type: 'chooseObjects', min: 1, max: 1 },
    })
    expect(resolvePendingKeywordChoice(
      [controller],
      game,
      controller.id,
      { value: second.id },
    ).ok).toBe(true)
    expect(controller.battlefieldCards).not.toContain(first)
    expect(controller.battlefieldCards).toContain(second)
    expect(controller.graveyardCards.map((card) => card.id)).toContain(first.id)
  })

  it('resolves Sunburst, temporary stat activations, and delayed end-step actions', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const baton = structuredClone(cards.get('Baton of Courage')!)
    const flute = structuredClone(cards.get('Bone Flute')!)
    const sunStandard = structuredClone(cards.get('Leonin Sun Standard')!)
    const jabariBanner = structuredClone(cards.get("Jabari's Banner")!)
    const celestialSword = structuredClone(cards.get('Celestial Sword')!)
    const dragonMask = structuredClone(cards.get('Dragon Mask')!)
    const celestialTarget = creature('celestial-target', controller.id, 2, 2)
    const dragonTarget = creature('dragon-mask-target', controller.id, 2, 2)
    const otherCreature = creature('own-global-target', controller.id, 2, 3)
    const opposingCreature = creature('opposing-global-target', opponent.id, 2, 3)
    controller.battlefieldCards.push(
      flute,
      sunStandard,
      jabariBanner,
      celestialSword,
      dragonMask,
      celestialTarget,
      dragonTarget,
      otherCreature,
    )
    opponent.battlefieldCards.push(opposingCreature)

    controller.handCards.push(baton)
    controller.manaCounters = {
      white: 1, blue: 1, black: 1, red: 0, green: 0, colorless: 0,
    }
    const batonSpell = getCardSpellDefinition(baton)!
    expect(batonSpell.sunburst).toBe(true)
    const cast = castSpell(
      [controller, opponent],
      game,
      controller.id,
      baton.id,
      batonSpell,
      {},
      [],
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    const batonPermanent = controller.battlefieldCards.find((card) => card.id === baton.id)!
    expect(batonPermanent.chargeCounters).toBe(3)

    controller.manaCounters = {
      white: 30, blue: 30, black: 30, red: 30, green: 30, colorless: 30,
    }
    expect(activateLandAbility([controller, opponent], game, controller.id, baton.id, 0,
      celestialTarget.id).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(batonPermanent.chargeCounters).toBe(2)

    expect(activateLandAbility([controller, opponent], game, controller.id, flute.id, 0).ok)
      .toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(activateLandAbility([controller, opponent], game, controller.id, sunStandard.id, 0).ok)
      .toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(activateLandAbility([controller, opponent], game, controller.id, jabariBanner.id, 0,
      dragonTarget.id).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)

    expect(activateLandAbility(
      [controller, opponent], game, controller.id, celestialSword.id, 0, celestialTarget.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(activateLandAbility(
      [controller, opponent], game, controller.id, dragonMask.id, 0, dragonTarget.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)

    expect(deriveCardCharacteristics(
      celestialTarget,
      game.continuousEffects,
      [controller, opponent],
      game,
    )).toMatchObject({ power: 6, toughness: 7 })
    expect(deriveCardCharacteristics(
      dragonTarget,
      game.continuousEffects,
      [controller, opponent],
      game,
    ).keywords).toContain('Flanking')
    expect(deriveCardCharacteristics(
      otherCreature,
      game.continuousEffects,
      [controller, opponent],
      game,
    )).toMatchObject({ power: 2, toughness: 4 })
    expect(deriveCardCharacteristics(
      opposingCreature,
      game.continuousEffects,
      [controller, opponent],
      game,
    )).toMatchObject({ power: 1, toughness: 3 })
    expect(celestialTarget.sacrificeAtNextEndStepTurnNumber).toBe(game.turnNumber)
    expect(dragonTarget.returnToOwnerAtNextEndStep).toBe(true)

    const endStep = advanceCombatStep(
      [controller, opponent],
      { ...game, step: 'postcombatMain' },
      getBattlefieldTriggeredAbilities,
    )
    expect(endStep.ok, endStep.error).toBe(true)
    while (endStep.turnState.stack.length > 0) {
      expect(resolveTopOfStack(
        [controller, opponent],
        endStep.turnState,
        getBattlefieldTriggeredAbilities,
      ).ok).toBe(true)
    }
    expect(controller.graveyardCards.map((card) => card.id)).toContain(celestialTarget.id)
    expect(controller.handCards.map((card) => card.id)).toContain(dragonTarget.id)
  })

  it('handles Spacecraft Station thresholds and targeted artifact triggers', () => {
    const controller = seat()
    const opponent = seat(2)
    opponent.lifeTotal = 100
    const game = state()
    const debrisCrusher = structuredClone(cards.get('Debris Field Crusher')!)
    const frigate = structuredClone(cards.get('Lumen-Class Frigate')!)
    const turret = structuredClone(cards.get('Fire Nation Turret')!)
    const debrisTarget = creature('debris-damage-target', opponent.id, 4, 10)
    const firebendingTarget = creature('firebending-target', controller.id, 2, 2)
    controller.battlefieldCards.push(debrisCrusher, frigate, turret, firebendingTarget)
    opponent.battlefieldCards.push(debrisTarget)

    expect(queueEvents([controller, opponent], game, [{
      type: 'permanent-entered',
      cardId: debrisCrusher.id,
      seatId: controller.id,
    }])).toBe(1)
    expect(triggerTargetView(game)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'anyDamageTarget',
    })
    expect(resolvePendingKeywordChoice(
      [controller, opponent],
      game,
      controller.id,
      { value: debrisTarget.id },
    ).ok).toBe(true)
    const entryDamage = resolveTopOfStack([controller, opponent], game)
    expect(entryDamage.ok, entryDamage.error).toBe(true)
    expect(entryDamage.events).toContainEqual(expect.objectContaining({
      type: 'damage-dealt',
      targetCardId: debrisTarget.id,
      amount: 3,
    }))

    const debrisStationer = creature('debris-stationer', controller.id, 8, 8)
    controller.battlefieldCards.push(debrisStationer)
    expect(activateKeywordAbility(
      [controller, opponent], game, controller.id, debrisCrusher.id, 'station',
      debrisStationer.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(deriveCardCharacteristics(
      debrisCrusher,
      game.continuousEffects,
      [controller, opponent],
      game,
    ).keywords).toContain('Flying')
    const debrisPowerBefore = deriveCardCharacteristics(
      debrisCrusher,
      game.continuousEffects,
      [controller, opponent],
      game,
    ).power
    expect(activateLandAbility(
      [controller, opponent], game, controller.id, debrisCrusher.id, 0,
    ).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(deriveCardCharacteristics(
      debrisCrusher,
      game.continuousEffects,
      [controller, opponent],
      game,
    ).power).toBe(debrisPowerBefore + 2)

    const frigateTarget = creature('frigate-bonus-target', controller.id, 2, 2)
    const stationerTwo = creature('frigate-stationer-two', controller.id, 2, 2)
    const stationerTen = creature('frigate-stationer-ten', controller.id, 9, 9)
    controller.battlefieldCards.push(frigateTarget, stationerTwo, stationerTen)
    expect(activateKeywordAbility(
      [controller, opponent], game, controller.id, frigate.id, 'station', stationerTwo.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(frigate.chargeCounters).toBe(2)
    expect(deriveCardCharacteristics(
      frigateTarget,
      game.continuousEffects,
      [controller, opponent],
      game,
    )).toMatchObject({ power: 3, toughness: 3 })
    expect(activateKeywordAbility(
      [controller, opponent], game, controller.id, frigate.id, 'station', stationerTen.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(frigate.chargeCounters).toBe(12)
    expect(deriveCardCharacteristics(
      frigate,
      game.continuousEffects,
      [controller, opponent],
      game,
    )).toMatchObject({
      typeLine: expect.stringMatching(/Creature/),
      keywords: expect.arrayContaining(['Flying', 'Lifelink']),
    })

    expect(queueEvents([controller, opponent], game, [{
      type: 'beginning-of-combat',
      seatId: controller.id,
    }])).toBe(1)
    expect(triggerTargetView(game)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'creature',
    })
    expect(resolvePendingKeywordChoice(
      [controller, opponent],
      game,
      controller.id,
      { value: firebendingTarget.id },
    ).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(deriveCardCharacteristics(
      firebendingTarget,
      game.continuousEffects,
      [controller, opponent],
      game,
    ).power).toBe(5)

    expect(activateLandAbility([controller, opponent], game, controller.id, turret.id, 0).ok)
      .toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(turret.chargeCounters).toBe(1)
    turret.chargeCounters = 50
    expect(activateLandAbility(
      [controller, opponent], game, controller.id, turret.id, 1,
      undefined, undefined, opponent.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.lifeTotal).toBe(50)
    expect(turret.chargeCounters ?? 0).toBe(0)
  })

  it('uses the revealed library card, Arcane discounts, and upkeep counters', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const convergence = structuredClone(cards.get('Crown of Convergence')!)
    const gohei = structuredClone(cards.get('Long-Forgotten Gohei')!)
    const topGreen = {
      id: 'convergence-green-top',
      name: 'Green Creature',
      type_line: 'Creature — Beast',
      colors: ['green'],
    }
    const nextWhite = {
      id: 'convergence-white-next',
      name: 'White Creature',
      type_line: 'Creature — Human',
      colors: ['white'],
    }
    const greenCreature = creature('convergence-green-creature', controller.id, 2, 2, {
      colors: ['green'],
    })
    const whiteCreature = creature('convergence-white-creature', controller.id, 2, 2, {
      colors: ['white'],
    })
    const spirit = creature('gohei-spirit', controller.id, 2, 2, {
      type_line: 'Creature — Spirit',
    })
    controller.battlefieldCards.push(convergence, gohei, greenCreature, whiteCreature, spirit)
    controller.mainDeck.push({ id: 'arcane-draw' }, nextWhite, topGreen)
    installContinuousEffects([controller, opponent], game)

    expect(cardHasRule(convergence, 'topOfLibraryLook')).toBe(true)
    expect(deriveCardCharacteristics(
      greenCreature,
      game.continuousEffects,
      [controller, opponent],
      game,
    )).toMatchObject({ power: 3, toughness: 3 })
    expect(deriveCardCharacteristics(
      spirit,
      game.continuousEffects,
      [controller, opponent],
      game,
    )).toMatchObject({ power: 3, toughness: 3 })
    expect(activateLandAbility(
      [controller, opponent], game, controller.id, convergence.id, 0,
    ).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(controller.mainDeck.at(-1)).toBe(nextWhite)
    installContinuousEffects([controller, opponent], game)
    expect(deriveCardCharacteristics(
      greenCreature,
      game.continuousEffects,
      [controller, opponent],
      game,
    )).toMatchObject({ power: 2, toughness: 2 })
    expect(deriveCardCharacteristics(
      whiteCreature,
      game.continuousEffects,
      [controller, opponent],
      game,
    )).toMatchObject({ power: 3, toughness: 3 })

    const arcaneSpell = {
      id: 'gohei-arcane-spell',
      name: 'Arcane Draw',
      ownerSeatId: controller.id,
      type_line: 'Instant — Arcane',
      cmc: 2,
      mana_cost: '{1}{R}',
      colors: ['R'],
      keywords: [],
      oracle_text: 'Draw a card.',
    }
    controller.handCards.push(arcaneSpell)
    controller.manaCounters = {
      white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0,
    }
    const cast = castSpell(
      [controller, opponent],
      game,
      controller.id,
      arcaneSpell.id,
      getCardSpellDefinition(arcaneSpell)!,
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)

    const hourglass = structuredClone(cards.get('Infinite Hourglass')!)
    hourglass.timeCounters = 0
    const hourglassCreature = creature('hourglass-creature', controller.id, 2, 2)
    controller.battlefieldCards.push(hourglass, hourglassCreature)
    game.step = 'upkeep'
    expect(queueEvents([controller, opponent], game, [{
      type: 'upkeep-begins',
      seatId: controller.id,
    }])).toBe(1)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(hourglass.timeCounters).toBe(1)
    installContinuousEffects([controller, opponent], game)
    expect(deriveCardCharacteristics(
      hourglassCreature,
      game.continuousEffects,
      [controller, opponent],
      game,
    ).power).toBe(3)
    game.activeSeatId = opponent.id
    game.prioritySeatId = opponent.id
    expect(activateLandAbility(
      [controller, opponent], game, opponent.id, hourglass.id, 0,
    ).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(hourglass.timeCounters ?? 0).toBe(0)
    expect(deriveCardCharacteristics(
      hourglassCreature,
      game.continuousEffects,
      [controller, opponent],
      game,
    ).power).toBe(2)
  })

  it('triggers Crown of Doom in combat and transfers it to another player', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const crown = structuredClone(cards.get('Crown of Doom')!)
    const attacker = creature('crown-attacker', opponent.id, 2, 2)
    controller.battlefieldCards.push(crown)
    opponent.battlefieldCards.push(attacker)

    expect(queueEvents([controller, opponent], game, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: opponent.id,
      defenderSeatId: controller.id,
      targetSeatId: controller.id,
    }])).toBe(1)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(deriveCardCharacteristics(
      attacker,
      game.continuousEffects,
      [controller, opponent],
      game,
    ).power).toBe(4)

    const controlChange = activateLandAbility(
      [controller, opponent], game, controller.id, crown.id, 0,
      undefined, undefined, opponent.id,
    )
    expect(controlChange.ok, controlChange.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(controller.battlefieldCards).not.toContain(crown)
    expect(opponent.battlefieldCards).toContain(crown)
  })

  it('casts Obelisk of Urd by tapping creatures for Convoke', () => {
    const controller = seat()
    const game = state()
    const obelisk = structuredClone(cards.get('Obelisk of Urd')!)
    const convokers = Array.from({ length: 6 }, (_value, index) =>
      creature(`obelisk-convoker-${index}`, controller.id, 1, 1, {
        type_line: 'Creature — Human Soldier',
      }))
    controller.handCards.push(obelisk)
    controller.battlefieldCards.push(...convokers)
    controller.manaCounters = {
      white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
    }

    const cast = castSpell(
      [controller],
      game,
      controller.id,
      obelisk.id,
      getCardSpellDefinition(obelisk)!,
      {},
      [],
      { convokeCardIds: convokers.map((card) => card.id) },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(convokers.every((card) => card.rotation === 90)).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(game.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: controller.id,
      decision: { type: 'chooseName', nameKind: 'creatureType' },
    })
    expect(resolvePendingKeywordChoice(
      [controller],
      game,
      controller.id,
      { value: 'Soldier' },
    ).ok).toBe(true)
    expect(controller.battlefieldCards.find((card) => card.id === obelisk.id)?.chosenCreatureType)
      .toBe('Soldier')
  })
})
