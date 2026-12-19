import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { legacy, compiled } from './support/compiled'
import { getBattlefieldTriggeredAbilities, getBattlefieldContinuousEffects, getBattlefieldReplacementEffects, getCardActivatedAbilityDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { ruleDefinitionWithStatics as getCardRuleDefinition } from './support/rule-view'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import {
  exilePermanentForRules,
  validReplacementEffect,
  wouldAbandonedSarcophagusExileCard,
} from '../server/rules-state.mjs'
import {
  activateLandAbility,
  cycleCard,
  applyReplacementEffects,
  castSpell,
  deriveCardCharacteristics,
  putObjectOnStack,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'

const names = [
  'Abandoned Sarcophagus', 'Aeon Engine', "Agatha's Soul Cauldron",
  'Aligned Hedron Network', 'Amulet of Unmaking', 'Apple of Eden, Isu Relic',
  'Argent Dais', "Ashnod's Cylix", 'Boarded Window', 'Bone Mask',
  'Bösium Strip', 'Brittle Effigy', 'Campfire', "Chaos Shrine's Black Crystal",
  'Chaos Wand', 'Chimil, the Inner Sun', "Colfenor's Urn", "Conjurer's Closet",
  'Crook of Condemnation', 'Crumbling Sanctuary', "Doom's Time Platform",
  'Elixir', 'Elkin Bottle', 'Eye of Yawgmoth', 'False Floor', "Feldon's Cane",
  'Fraying Line', 'Geistflame Reservoir', "Gerrard's Hourglass Pendant",
  'Glass Casket',
]
const implementedNames = [
  'Abandoned Sarcophagus', 'Agatha\'s Soul Cauldron', 'Apple of Eden, Isu Relic',
  'Bone Mask', 'Bösium Strip', 'Chaos Shrine\'s Black Crystal', 'Chaos Wand',
  'Colfenor\'s Urn', 'Eye of Yawgmoth', 'False Floor', 'Fraying Line',
  'Geistflame Reservoir',
  'Aeon Engine', 'Amulet of Unmaking', 'Brittle Effigy', 'Campfire',
  'Argent Dais', 'Chimil, the Inner Sun', 'Crook of Condemnation', 'Elixir',
  "Feldon's Cane", 'Glass Casket', "Conjurer's Closet",
  'Aligned Hedron Network', 'Boarded Window', 'Elkin Bottle',
  'Crumbling Sanctuary', "Gerrard's Hourglass Pendant", "Doom's Time Platform",
  "Ashnod's Cylix",
]
let cards = new Map<string, any>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`SELECT id, name, type_line, mana_cost, cmc, oracle_text, keywords,
    keyword_values, keyword_costs, card_faces, colors, legalities FROM cards
    WHERE name IN (${escapedNames})`)[0]?.values ?? []
  try {
    cards = new Map()
    for (const row of rows as any[][]) {
      const [id, name, typeLine, manaCost, cmc, oracleText, keywords, keywordValues,
        keywordCosts, cardFaces, colors, legalities] = row
      if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal' || cards.has(String(name))) continue
      cards.set(String(name), {
        id: String(id),
        name: String(name),
        type_line: String(typeLine ?? ''),
        mana_cost: String(manaCost ?? ''),
        cmc: Number(cmc ?? 0),
        oracle_text: String(oracleText ?? ''),
        keywords: JSON.parse(String(keywords ?? '[]')),
        keywordValues: JSON.parse(String(keywordValues ?? '{}')),
        keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
        card_faces: JSON.parse(String(cardFaces ?? '[]')),
        colors: JSON.parse(String(colors ?? '[]')),
        rotation: 0,
      })
    }
  } finally {
    database.close()
  }
})

const createSeat = (id: number, overrides = {}): any => ({
  id,
  resumeToken: `seat-${id}`,
  lifeTotal: 40,
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 20 },
  battlefieldCards: [] as Record<string, any>[],
  graveyardCards: [] as Record<string, any>[],
  handCards: [] as Record<string, any>[],
  exileCards: [] as Record<string, any>[],
  mainDeck: [] as Record<string, any>[],
  ...overrides,
})
const createTurnState = (): any => ({
  turnNumber: 1,
  activeSeatId: 1,
  rulesEnabled: true,
  step: 'precombatMain',
  prioritySeatId: 1,
  passedPrioritySeatIds: [],
  stack: [] as Record<string, any>[],
  continuousEffects: [] as Record<string, any>[],
  replacementEffects: [],
})
const battlefieldCard = (id: string, type_line: string, ownerSeatId: number) => ({
  id,
  name: id,
  type_line,
  ownerSeatId,
  rotation: 0,
})
const addSource = (seat: ReturnType<typeof createSeat>, name: string) => {
  const source = { ...cards.get(name)!, ownerSeatId: seat.id, rotation: 0 }
  seat.battlefieldCards.push(source)
  return source
}
const pushStackObject = (seats: ReturnType<typeof createSeat>[], turn: ReturnType<typeof createTurnState>,
  actorSeatId: number, object: Record<string, any>) => {
  const result = putObjectOnStack(seats, turn, actorSeatId, object)
  expect(result.ok, result.error).toBe(true)
  return result
}

describe('Artifact removal/control: exile and zone removal (slice 2)', () => {
  it('loads the complete local catalog assignment', () => {
    expect([...cards.keys()].sort()).toEqual([...names].sort())
  })

  it('compiles structured, validated profiles for the implemented slice cards', () => {
    for (const name of implementedNames) {
      const card = cards.get(name)!
      const rule = getCardRuleDefinition(card)
      const abilities = getCardActivatedAbilityDefinition(card, [
        { id: 1, battlefieldCards: [card] },
      ])?.activatedAbilities ?? []
      const triggeredAbilities = rule?.triggeredAbilities ?? []
      const replacementEffects = rule?.replacementEffects ?? []
      expect(rule, name).toBeTruthy()
      expect(Object.keys(rule ?? {}).length + abilities.length
        + triggeredAbilities.length + replacementEffects.length, name)
        .toBeGreaterThan(0)
      for (const ability of [...abilities, ...triggeredAbilities]) {
        expect((ability.instructions ?? []).every(isValidRuleInstruction), name).toBe(true)
      }
      for (const effect of replacementEffects) expect(validReplacementEffect(effect), name).toBe(true)
    }
  })

  it('lets Abandoned Sarcophagus cast cycling spells from the graveyard and exiles them afterward', () => {
    const controller = createSeat(1)
    const source = addSource(controller, 'Abandoned Sarcophagus')
    const cycledCard = {
      id: 'cycled-spell',
      name: 'Cycled Spell',
      type_line: 'Instant',
      keywords: ['Cycling'],
      keywordValues: { Cycling: 0 },
      ownerSeatId: 1,
    }
    const spell = {
      id: 'cycling-spell',
      name: 'Cycling Spell',
      type_line: 'Instant',
      mana_cost: '{1}',
      cmc: 1,
      keywords: ['Cycling'],
      ownerSeatId: 1,
    }
    controller.handCards.push(cycledCard)
    controller.graveyardCards.push(spell)
    const seats = [controller]
    const turn = createTurnState()
    expect(wouldAbandonedSarcophagusExileCard(seats, spell)).toBe(true)
    const cast = castSpell(seats, turn, 1, spell.id, {
      speed: 'instant', manaCost: { generic: 1 }, instructions: [],
    }, {}, [], { sourceZone: 'graveyard' })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.exileCards.map((card) => card.id)).toContain(spell.id)
    expect(controller.graveyardCards).toHaveLength(0)
    const cycled = cycleCard(seats, turn, 1, cycledCard.id)
    expect(cycled.ok, cycled.error).toBe(true)
    expect(controller.graveyardCards.map((card) => card.id)).toContain(cycledCard.id)
    expect(controller.exileCards.map((card) => card.id)).not.toContain(cycledCard.id)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(source.name).toBe('Abandoned Sarcophagus')
  })

  it('exiles a graveyard card with Agatha’s Soul Cauldron and grants its activated ability', () => {
    const controller = createSeat(1)
    const cauldron = addSource(controller, "Agatha's Soul Cauldron")
    const creature: any = {
      id: 'cauldron-creature',
      name: 'Cauldron Creature',
      type_line: 'Creature — Human',
      ownerSeatId: 1,
      plusOneCounters: 1,
    }
    const exiledCreature = {
      id: 'exiled-druid',
      name: 'Ozolith, the Shattered Spire',
      type_line: 'Creature — Elf Druid',
      oracle_text: '{T}: Add {G}.',
      ownerSeatId: 2,
    }
    const opponent = createSeat(2)
    controller.battlefieldCards.push(creature)
    opponent.graveyardCards.push(exiledCreature)
    const seats = [controller, opponent]
    const turn = createTurnState()
    pushStackObject(seats, turn, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      sourceCardId: cauldron.id,
      cardSnapshot: cauldron,
      instructions: [{
        type: 'effectProgram', targetCardId: 'targetCard', targetController: 'controller',
        program: [{ op: 'mark', mark: 'exiledWithSource', card: { slot: 'targetCardId' } }],
      }],
    })
    turn.stack.at(-1).instructions[0].targetCardId = exiledCreature.id
    const exileResolution = resolveTopOfStack(seats, turn, getBattlefieldTriggeredAbilities)
    expect(exileResolution.ok, exileResolution.error).toBe(true)
    expect(controller.exileCards.map((card) => card.id)).toContain(exiledCreature.id)
    expect(opponent.graveyardCount).toBe(opponent.graveyardCards.length)
    expect(controller.exileCount).toBe(controller.exileCards.length)
    expect(turn.pendingKeywordChoice?.decision?.type, JSON.stringify({
      queued: exileResolution.queuedTriggerCount,
      events: exileResolution.events,
      stack: turn.stack.map((item) => item.instructions),
    })).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, turn, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(2)
    expect(getCardActivatedAbilityDefinition(creature, seats)?.activatedAbilities)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ manaAsAnyColor: true }),
      ]))
    const exiledArtifact = {
      id: 'cauldron-artifact',
      name: 'Artifact Card',
      type_line: 'Artifact',
      ownerSeatId: 2,
    }
    opponent.graveyardCards.push(exiledArtifact)
    pushStackObject(seats, turn, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      sourceCardId: cauldron.id,
      cardSnapshot: cauldron,
      instructions: [{
        type: 'effectProgram', targetCardId: 'targetCard', targetController: 'controller',
        program: [{ op: 'mark', mark: 'exiledWithSource', card: { slot: 'targetCardId' } }],
      }],
    })
    turn.stack.at(-1).instructions[0].targetCardId = exiledArtifact.id
    const noncreatureResolution = resolveTopOfStack(seats, turn, getBattlefieldTriggeredAbilities)
    expect(noncreatureResolution.ok, noncreatureResolution.error).toBe(true)
    expect(turn.pendingKeywordChoice).toBeFalsy()
    expect(creature.plusOneCounters).toBe(2)
  })

  it('exiles an opponent’s hand with Apple of Eden, returns unplayed cards, and makes owners draw when played', () => {
    const controller = createSeat(1)
    const opponent = createSeat(2, {
      handCards: [
        { id: 'apple-played', name: 'Played Card', type_line: 'Instant', mana_cost: '{R}',
          ownerSeatId: 2 },
        { id: 'apple-unplayed', name: 'Unplayed Card', type_line: 'Sorcery', ownerSeatId: 2 },
      ],
      mainDeck: [{ id: 'owner-draw', name: 'Drawn Card', type_line: 'Creature', ownerSeatId: 2 }],
    })
    const apple = addSource(controller, 'Apple of Eden, Isu Relic')
    const seats = [controller, opponent]
    const turn = createTurnState()
    const activation = activateLandAbility(seats, turn, 1, apple.id, 0,
      undefined, undefined, 2)
    expect(activation.ok, activation.error).toBe(true)
    expect(controller.lifeTotal).toBe(36)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.graveyardCards.map((card) => card.id)).toContain(apple.id)
    const played = controller.exileCards.find((card) => card.id === 'apple-played')!
    const unplayed = controller.exileCards.find((card) => card.id === 'apple-unplayed')!
    expect(opponent.handCount).toBe(opponent.handCards.length)
    expect(controller.exileCount).toBe(controller.exileCards.length)
    expect(played.appleOfEdenControllerSeatId).toBe(1)
    controller.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
    const playedCast = castSpell(seats, turn, 1, played.id, {
      speed: 'instant', manaCost: { red: 1 }, instructions: [],
    }, {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
    expect(playedCast.ok, playedCast.error).toBe(true)
    expect(controller.manaCounters.green).toBe(0)
    expect(opponent.handCards.map((card) => card.id),
      `deck=${opponent.mainDeck.map((card) => card.id)}; apple=${played.appleOfEdenControllerSeatId}`)
      .toContain('owner-draw')
    queueTriggeredAbilities(seats, turn, [{ type: 'end-step-begins', seatId: 1 }])
    expect(opponent.handCards.map((card) => card.id)).toContain(unplayed.id)
    expect(controller.exileCards).toHaveLength(0)
  })

  it('prevents the chosen damage source and exiles the prevented amount with Bone Mask', () => {
    const controller = createSeat(1, {
      mainDeck: Array.from({ length: 4 }, (_, index) => ({
        id: `bone-mask-card-${index}`, name: `Card ${index}`, ownerSeatId: 1,
      })),
    })
    const source = addSource(controller, 'Bone Mask')
    const opponent = createSeat(2)
    const damageSource = battlefieldCard('chosen-source', 'Creature', 2)
    opponent.battlefieldCards.push(damageSource)
    const seats = [controller]
    seats.push(opponent)
    const turn = createTurnState()
    const activation = activateLandAbility(seats, turn, 1, source.id, 0, damageSource.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    const replaced = applyReplacementEffects(seats, turn, {
      type: 'damage', sourceCardId: 'chosen-source', targetSeatId: 1, amount: 3,
    })
    expect(replaced.event.amount).toBe(0)
    expect(controller.exileCards).toHaveLength(3)
    expect(applyReplacementEffects(seats, turn, {
      type: 'damage', sourceCardId: 'other-source', targetSeatId: 1, amount: 2,
    }).event.amount).toBe(2)
  })

  it('casts only Bösium Strip’s top graveyard instant or sorcery and exiles it after resolving', () => {
    const controller = createSeat(1)
    const strip = addSource(controller, 'Bösium Strip')
    const spell = {
      id: 'bosium-spell',
      name: 'Top Spell',
      type_line: 'Sorcery',
      mana_cost: '{1}',
      cmc: 1,
      ownerSeatId: 1,
    }
    controller.graveyardCards.push(spell)
    const seats = [controller]
    const turn = createTurnState()
    pushStackObject(seats, turn, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      sourceCardId: strip.id,
      cardSnapshot: strip,
      instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'topGraveyardSpellPermission' }] }],
    })
    const returned = resolveTopOfStack(seats, turn)
    expect(returned.ok, returned.error).toBe(true)
    const cast = castSpell(seats, turn, 1, spell.id, {
      speed: 'sorcery', manaCost: { generic: 1 }, instructions: [],
    }, {}, [], { sourceZone: 'bosiumStrip' })
    expect(cast.ok, cast.error).toBe(true)
    const spellResolution = resolveTopOfStack(seats, turn)
    expect(spellResolution.ok, spellResolution.error).toBe(true)
    expect(controller.exileCards.map((card) => card.id)).toContain(spell.id)
  })

  it('exiles a nontoken creature with Chaos Shrine’s Black Crystal and returns it with a finality counter', () => {
    const controller = createSeat(1)
    const crystal = addSource(controller, "Chaos Shrine's Black Crystal")
    const deadCreature = {
      id: 'crystal-creature',
      name: 'Dead Creature',
      type_line: 'Creature — Human',
      ownerSeatId: 1,
      power: 2,
      toughness: 2,
    }
    controller.graveyardCards.push(deadCreature)
    const seats = [controller]
    const turn = createTurnState()
    const deathEvent = {
      type: 'creature-died',
      cardId: deadCreature.id,
      seatId: 1,
      ownerSeatId: 1,
      isToken: false,
      typeLine: deadCreature.type_line,
      toughness: 2,
    }
    expect(getCardRuleDefinition(crystal)?.triggeredAbilities?.map((ability) => ability.eventType))
      .toContain('creature-died')
    expect(flatBattlefieldTriggers(seats)
      .map((ability) => `${ability.eventType}:${ability.sourceCardId}`))
      .toContain(`creature-died:${crystal.id}`)
    expect(flatBattlefieldTriggers(seats, [deathEvent], turn)
      .map((ability) => `${ability.eventType}:${ability.sourceCardId}`))
      .toContain(`creature-died:${crystal.id}`)
    expect(queueTriggeredAbilities(seats, turn, [deathEvent], getBattlefieldTriggeredAbilities))
      .toBe(1)
    const returned = resolveTopOfStack(seats, turn)
    expect(returned.ok, returned.error).toBe(true)
    expect(controller.exileCards.map((card) => card.id),
      `gy=${controller.graveyardCards.map((card) => card.id)}; exile=${controller.exileCards.map((card) => card.id)}; stack=${JSON.stringify(turn.stack)}`)
      .toContain(deadCreature.id)
    expect(controller.graveyardCount).toBe(controller.graveyardCards.length)
    expect(controller.exileCount).toBe(controller.exileCards.length)
    queueTriggeredAbilities(seats, turn, [{ type: 'upkeep-begins', seatId: 1 }],
      getBattlefieldTriggeredAbilities)
    // The choice is made as the upkeep trigger resolves.
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', min: 0, max: 1 })
    expect(resolvePendingKeywordChoice(seats, turn, 1, { value: deadCreature.id }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(controller.exileCards).toHaveLength(0)
    expect(controller.battlefieldCards.find((card) => card.id === deadCreature.id)?.finalityCounters)
      .toBe(1)
    expect(crystal.name).toBe("Chaos Shrine's Black Crystal")
  })

  it('reveals with Chaos Wand and bottoms the hit when its free cast is declined', () => {
    const controller = createSeat(1)
    const opponent = createSeat(2, {
      mainDeck: [
        { id: 'wand-lower-card', name: 'Lower Card', type_line: 'Land' },
        { id: 'wand-hit', name: 'Instant Hit', type_line: 'Instant', mana_cost: '{1}', cmc: 1, ownerSeatId: 2,
          oracle_text: 'Draw a card.' },
        { id: 'wand-reveal', name: 'Revealed Permanent', type_line: 'Artifact' },
      ],
    })
    const wand = addSource(controller, 'Chaos Wand')
    const seats = [controller, opponent]
    const turn = createTurnState()
    const activation = activateLandAbility(seats, turn, 1, wand.id, 0,
      undefined, undefined, 2)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.decision?.options).toEqual([
      expect.objectContaining({ id: 'wand-hit', zone: 'exile', free: true })])
    expect(controller.exileCards.map((card) => card.id)).toContain('wand-hit')
    expect(opponent.deckCount).toBe(opponent.mainDeck.length)
    expect(controller.exileCount).toBe(controller.exileCards.length)
    expect(resolvePendingKeywordChoice(seats, turn, 1, { value: 'decline' }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(opponent.mainDeck[0].id, opponent.mainDeck.map((card) => card.id).join(','))
      .toBe('wand-hit')
    expect(controller.exileCount).toBe(controller.exileCards.length)
    expect(opponent.deckCount).toBe(opponent.mainDeck.length)
  })

  it('lets Colfenor’s Urn optionally exile a qualifying death and returns linked cards at end step', () => {
    const controller = createSeat(1)
    const urn = addSource(controller, "Colfenor's Urn")
    const deadCreature = {
      id: 'urn-creature',
      name: 'Large Creature',
      type_line: 'Creature — Beast',
      ownerSeatId: 1,
      power: 4,
      toughness: 4,
    }
    controller.graveyardCards.push(deadCreature)
    const seats = [controller]
    const turn = createTurnState()
    const deathEvent = {
      type: 'creature-died',
      cardId: deadCreature.id,
      seatId: 1,
      ownerSeatId: 1,
      isToken: false,
      typeLine: deadCreature.type_line,
      toughness: 4,
    }
    expect(flatBattlefieldTriggers(seats, [deathEvent], turn)
      .map((ability) => `${ability.eventType}:${ability.sourceCardId}`))
      .toContain(`creature-died:${urn.id}`)
    expect(queueTriggeredAbilities(seats, turn, [deathEvent], getBattlefieldTriggeredAbilities))
      .toBe(1)
    expect(turn.stack.at(-1)?.instructions[0].eventCardId).toBe(deadCreature.id)
    // "You may exile it" is chosen as the trigger resolves.
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    expect(resolvePendingKeywordChoice(seats, turn, 1, { value: 'yes' }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(controller.exileCards.map((card) => card.id),
      `gy=${controller.graveyardCards.map((card) => card.id)}; exile=${controller.exileCards.map((card) => card.id)}; stack=${JSON.stringify(turn.stack)}`)
      .toContain(deadCreature.id)
    controller.exileCards.push(
      { id: 'urn-linked-two', type_line: 'Creature', ownerSeatId: 1, exiledWithCardId: urn.id },
      { id: 'urn-linked-three', type_line: 'Creature', ownerSeatId: 1, exiledWithCardId: urn.id },
    )
    queueTriggeredAbilities(seats, turn, [{ type: 'end-step-begins', seatId: 1 }],
      getBattlefieldTriggeredAbilities)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.battlefieldCards.filter((card) => card.id.startsWith('urn-')))
      .toHaveLength(3)
    expect(controller.exileCards).toHaveLength(0)
  })

  it('sacrifices a creature’s power worth of cards with Eye of Yawgmoth', () => {
    const controller = createSeat(1, {
      mainDeck: Array.from({ length: 4 }, (_, index) => ({
        id: `eye-card-${index}`, name: `Card ${index}`, type_line: 'Sorcery', ownerSeatId: 1,
      })),
    })
    const eye = addSource(controller, 'Eye of Yawgmoth')
    const sacrificedCreature = {
      id: 'eye-sacrificed-creature',
      name: 'Power Two',
      type_line: 'Creature — Human',
      power: 2,
      ownerSeatId: 1,
    }
    controller.battlefieldCards.push(sacrificedCreature)
    const ability = getCardActivatedAbilityDefinition(eye, [controller])?.activatedAbilities?.[0]
    expect(ability?.additionalPermanentCost).toEqual({ action: 'sacrifice', filter: 'creature', count: 1 })
    const turn = createTurnState()
    const activation = activateLandAbility([controller], turn, 1, eye.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [sacrificedCreature.id])
    expect(activation.ok, activation.error).toBe(true)
    expect(controller.graveyardCards.map((card) => card.id)).toContain(sacrificedCreature.id)
    const selection = resolveTopOfStack([controller], turn)
    expect(selection.pendingKeywordChoice).toBe(true)
    const selectedCardId = turn.pendingKeywordChoice?.decision?.options?.[0]?.id
    expect(selectedCardId).toBeDefined()
    const choice = resolvePendingKeywordChoice([controller], turn, 1, { value: selectedCardId })
    expect(choice.ok, choice.error).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(controller.handCards.map((card) => card.id)).toContain(selectedCardId)
    expect(controller.exileCards).toHaveLength(1)
    expect(controller.mainDeck.map((card) => card.id)).toEqual(['eye-card-0', 'eye-card-1'])
  })

  it('makes creatures enter tapped under False Floor, including creature tokens', () => {
    const controller = createSeat(1)
    const floor = addSource(controller, 'False Floor')
    const creature: any = {
      id: 'floor-creature',
      name: 'Floor Creature',
      type_line: 'Creature — Human',
      mana_cost: '{1}',
      cmc: 1,
      ownerSeatId: 1,
    }
    controller.handCards.push(creature)
    const seats = [controller]
    const turn = createTurnState()
    const cast = castSpell(seats, turn, 1, creature.id, {
      speed: 'sorcery', permanentType: 'creature', manaCost: { generic: 1 }, instructions: [],
    })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.battlefieldCards.find((card) => card.id === creature.id)?.rotation).toBe(90)
    pushStackObject(seats, turn, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      sourceCardId: floor.id,
      cardSnapshot: floor,
      instructions: [compiled({
        type: 'createTokens',
        tokenName: 'False Floor Test Token',
        count: 1,
        tokenDefinition: {
          typeLine: 'Token Creature — Soldier',
          power: 1,
          toughness: 1,
          colors: [],
          keywords: [],
        },
      })],
    })
    const tokenCreation = resolveTopOfStack(seats, turn)
    expect(tokenCreation.ok, tokenCreation.error).toBe(true)
    expect(controller.battlefieldCards.find((card) => card.isToken === true)?.rotation).toBe(90)
    const untappedCreature = battlefieldCard('floor-untapped-creature', 'Creature', 1)
    const tappedCreature = { ...battlefieldCard('floor-tapped-creature', 'Creature', 1), rotation: 90 }
    controller.battlefieldCards.push(untappedCreature, tappedCreature)
    floor.rotation = 0
    const activation = activateLandAbility(seats, turn, 1, floor.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.exileCards.map((card) => card.id))
      .toEqual(expect.arrayContaining([floor.id, untappedCreature.id]))
    expect(controller.battlefieldCards.map((card) => card.id))
      .toContain(tappedCreature.id)
  })

  it('adds rope counters through Fraying Line’s entry and upkeep choices', () => {
    const controller = createSeat(1)
    const line = addSource(controller, 'Fraying Line')
    const creature: any = {
      id: 'rope-creature',
      name: 'Rope Creature',
      type_line: 'Creature — Human',
      ownerSeatId: 1,
    }
    controller.battlefieldCards.push(creature)
    const seats = [controller]
    const turn = createTurnState()
    expect(queueTriggeredAbilities(seats, turn, [{
      type: 'permanent-entered', cardId: line.id, seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    const ropeSelection = resolvePendingKeywordChoice(seats, turn, 1, { value: creature.id })
    expect(ropeSelection.ok, ropeSelection.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(creature.ropeCounters).toBe(1)
    controller.manaCounters.colorless = 20
    expect(queueTriggeredAbilities(seats, turn, [{ type: 'upkeep-begins', seatId: 1 }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    expect(turn.stack.at(-1)?.instructions[0].eventSeatId).toBe(1)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.decision?.type, JSON.stringify(turn.stack.at(-1))).toBe('payCost')
    // Paying puts the counter on the only creature without another prompt.
    expect(resolvePendingKeywordChoice(seats, turn, 1, { value: 'pay' }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(creature.ropeCounters).toBe(2)
    const unropedCreature = {
      id: 'unroped-creature',
      name: 'Unroped Creature',
      type_line: 'Creature — Human',
      ownerSeatId: 1,
    }
    controller.battlefieldCards.push(unropedCreature)
    expect(queueTriggeredAbilities(seats, turn, [{ type: 'upkeep-begins', seatId: 1 }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('payCost')
    expect(resolvePendingKeywordChoice(seats, turn, 1, { value: 'decline' }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(controller.exileCards.map((card) => card.id))
      .toEqual(expect.arrayContaining([line.id, unropedCreature.id]))
    expect(controller.battlefieldCards.map((card) => card.id)).toContain(creature.id)
    expect(controller.battlefieldCount).toBe(controller.battlefieldCards.length)
    expect(controller.exileCount).toBe(controller.exileCards.length)
    expect(creature.ropeCounters ?? 0).toBe(0)
  })

  it('builds charge counters and resolves Geistflame Reservoir’s top-card play ability', () => {
    const controller = createSeat(1, {
      mainDeck: [{ id: 'reservoir-top', name: 'Top Card', type_line: 'Sorcery', ownerSeatId: 1 }],
    })
    const opponent = createSeat(2)
    const reservoir = addSource(controller, 'Geistflame Reservoir')
    const seats = [controller, opponent]
    const turn = createTurnState()
    queueTriggeredAbilities(seats, turn, [{
      type: 'spell-cast', cardId: 'instant-cast', seatId: 1, spellType: 'Instant',
    }], getBattlefieldTriggeredAbilities)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(reservoir.chargeCounters).toBe(1)
    const damageTarget: any = battlefieldCard('reservoir-damage-target', 'Creature', 2)
    damageTarget.toughness = 5
    opponent.battlefieldCards.push(damageTarget)
    controller.manaCounters.red = 2
    const damageActivation = activateLandAbility(seats, turn, 1, reservoir.id, 0,
      damageTarget.id, 1)
    expect(damageActivation.ok, damageActivation.error).toBe(true)
    expect(turn.stack.at(-1)?.instructions).toEqual([legacy({
      type: 'dealDamage',
      amount: 1,
      targetCardId: damageTarget.id,
    })])
    expect(reservoir.chargeCounters ?? 0).toBe(0)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(damageTarget.damageMarked).toBe(1)
    reservoir.rotation = 0
    const topCardActivation = activateLandAbility(seats, turn, 1, reservoir.id, 1)
    expect(topCardActivation.ok, topCardActivation.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.exileCards[0]).toMatchObject({
      id: 'reservoir-top',
      landImpulsePermission: { controllerSeatId: 1, duration: 'endOfCurrentTurn' },
    })
  })

  it('exiles only a legal artifact, creature, or land with Amulet of Unmaking', () => {
    const controller = createSeat(1)
    const opponent = createSeat(2)
    const amulet = addSource(controller, 'Amulet of Unmaking')
    const artifact = battlefieldCard('target-artifact', 'Artifact', 2)
    const creature: any = battlefieldCard('target-creature', 'Creature', 2)
    const land = battlefieldCard('target-land', 'Land', 2)
    const enchantment = battlefieldCard('target-enchantment', 'Enchantment', 2)
    opponent.battlefieldCards.push(artifact, creature, land, enchantment)
    const seats = [controller, opponent]
    const turn = createTurnState()
    const ability = getCardActivatedAbilityDefinition(amulet, seats)?.activatedAbilities?.[0]
    expect(ability?.targetFilter).toBe('artifactCreatureOrLand')
    expect(activateLandAbility(seats, turn, 1, amulet.id, 0, artifact.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(opponent.battlefieldCards.map((card) => card.id))
      .toEqual([creature.id, land.id, enchantment.id])
    expect(opponent.exileCards.map((card) => card.id)).toEqual([artifact.id])
    expect(controller.exileCards.map((card) => card.id)).toContain(amulet.id)
  })

  it('reverses multiplayer turn and priority order with Aeon Engine', () => {
    const seats = [createSeat(1), createSeat(2), createSeat(3)]
    const engine = addSource(seats[0], 'Aeon Engine')
    engine.rotation = 0
    const turn = createTurnState()
    expect(getCardSpellDefinition(cards.get('Aeon Engine'))?.entersTapped).toBe(true)
    expect(activateLandAbility(seats, turn, 1, engine.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(turn.turnOrderReversed).toBe(true)
    const nextTurn = advanceTurnWithCombat(seats, turn)
    expect(nextTurn.activeSeatId).toBe(3)
    expect(advanceTurnWithCombat(seats, nextTurn).activeSeatId).toBe(2)
  })

  it('discovers five at the beginning of its controller’s end step with Chimil', () => {
    const controller = createSeat(1)
    const chimil = addSource(controller, 'Chimil, the Inner Sun')
    controller.mainDeck.push(
      { id: 'revealed-land', name: 'Land', type_line: 'Land', cmc: 0 },
      { id: 'discover-hit', name: 'Discover Hit', type_line: 'Sorcery', cmc: 3 },
    )
    const seats = [controller]
    const turn = createTurnState()
    const event = { type: 'end-step-begins', seatId: controller.id }
    const definitions = flatBattlefieldTriggers(seats, [event], turn)
    expect(queueTriggeredAbilities(seats, turn, [event], definitions)).toBe(1)
    expect(turn.stack[0].sourceCardId).toBe(chimil.id)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.pendingDiscover).toMatchObject({ manaValue: 5 })
  })

  it('adds oil for attacking with two or more creatures and exiles a nonland permanent with Argent Dais', () => {
    const controller = createSeat(1)
    const opponent = createSeat(2)
    const dais = addSource(controller, 'Argent Dais')
    const target = battlefieldCard('target-enchantment', 'Enchantment', opponent.id)
    opponent.battlefieldCards.push(target)
    opponent.mainDeck.push(
      { id: 'opponent-draw-1' },
      { id: 'opponent-draw-2' },
    )
    const seats = [controller, opponent]
    const turn = createTurnState()
    const attacks = [
      { type: 'creature-attacks', seatId: controller.id, attackIndex: 0, attackCount: 2 },
      { type: 'creature-attacks', seatId: controller.id, attackIndex: 1, attackCount: 2 },
    ]
    const definitions = flatBattlefieldTriggers(seats, attacks, turn)
    expect(queueTriggeredAbilities(seats, turn, attacks, definitions)).toBe(1)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(dais.oilCounters).toBe(1)

    dais.oilCounters = 2
    const abilities = getCardActivatedAbilityDefinition(dais, seats)?.activatedAbilities ?? []
    const abilityIndex = abilities.findIndex((ability) =>
      ability.instructions?.some((instruction) =>
        JSON.stringify(instruction).includes('"op":"exilePermanent"')))
    const activation = activateLandAbility(
      seats, turn, controller.id, dais.id, abilityIndex, target.id,
    )
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(opponent.battlefieldCards).toHaveLength(0)
    expect(opponent.exileCards.map((card) => card.id)).toContain(target.id)
    expect(opponent.handCards.map((card) => card.id)).toEqual([
      'opponent-draw-2', 'opponent-draw-1',
    ])
    expect(controller.handCards).toHaveLength(0)
  })

  it("suspends a targeted nonland card from its controller's graveyard with Doom's Time Platform", () => {
    const controller = createSeat(1)
    addSource(controller, "Doom's Time Platform")
    const instant = { id: 'graveyard-instant', name: 'Graveyard Instant', type_line: 'Instant' }
    const land = { id: 'graveyard-land', name: 'Graveyard Land', type_line: 'Land' }
    controller.graveyardCards.push(instant, land)
    const seats = [controller]
    const turn = createTurnState()
    const attacks = [
      { type: 'creature-attacks', seatId: controller.id, attackIndex: 0, attackCount: 2 },
      { type: 'creature-attacks', seatId: controller.id, attackIndex: 1, attackCount: 2 },
    ]
    const definitions = flatBattlefieldTriggers(seats, attacks, turn)
    expect(queueTriggeredAbilities(seats, turn, attacks, definitions)).toBe(1)
    expect(triggerTargetView(turn)?.candidateCards?.map((card) => card.id))
      .toEqual([instant.id])
    expect(resolvePendingKeywordChoice(
      seats, turn, controller.id, { value: instant.id },
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.graveyardCards.map((card) => card.id)).toEqual([land.id])
    expect(controller.exileCards[0]).toMatchObject({
      id: instant.id,
      timeCounters: 2,
      suspendInExile: true,
      suspendControllerSeatId: controller.id,
      suspendGrantedInExile: true,
    })
  })

  it('grants haste to a creature cast after its last suspend counter is removed', () => {
    const controller = createSeat(1)
    const suspendedCreature = {
      id: 'suspended-bear',
      name: 'Grizzly Bears',
      ownerSeatId: controller.id,
      type_line: 'Creature — Bear',
      mana_cost: '{1}{G}',
      cmc: 2,
      oracle_text: '',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      card_faces: [],
      colors: ['G'],
      rotation: 0,
      timeCounters: 0,
      suspendInExile: true,
      suspendControllerSeatId: controller.id,
      suspendReadyToCast: true,
      suspendGrantedInExile: true,
    }
    controller.exileCards.push(suspendedCreature)
    const seats = [controller]
    const turn = createTurnState()
    const event = {
      type: 'suspend-last-counter-removed',
      cardId: suspendedCreature.id,
      seatId: controller.id,
      timeCounters: 0,
      suspendInExile: true,
      suspendControllerSeatId: controller.id,
    }
    const definitions = flatBattlefieldTriggers(seats, [event], turn)
    expect(queueTriggeredAbilities(seats, turn, [event], definitions)).toBe(1)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    const cast = castSpell(seats, turn, controller.id, suspendedCreature.id, getCardSpellDefinition(suspendedCreature),
      {}, [], { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    expect(turn.stack.at(-1)).toMatchObject({ sourceZone: 'exile', castWithHaste: true })
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(turn.continuousEffects).toEqual(expect.arrayContaining([
      expect.objectContaining({ targetCardId: suspendedCreature.id, duration: 'untilEndOfTurn' }),
    ]))
    expect(deriveCardCharacteristics(
      controller.battlefieldCards[0], turn.continuousEffects, seats, turn,
    ).keywords).toContain('Haste')
    expect(controller.battlefieldCards[0].suspendGrantedInExile).toBeUndefined()
    expect(getCardSpellDefinition(suspendedCreature)?.permanentType).toBe('creature')
  })

  it("lets Ashnod's Cylix target choose one of the top three cards to keep on top", () => {
    const controller = createSeat(1)
    const opponent = createSeat(2)
    const cylix = addSource(controller, "Ashnod's Cylix")
    const unseen = { id: 'unseen-card', name: 'Unseen' }
    const first = { id: 'top-one', name: 'Top One' }
    const second = { id: 'top-two', name: 'Top Two' }
    const third = { id: 'top-three', name: 'Top Three' }
    opponent.mainDeck.push(unseen, first, second, third)
    const seats = [controller, opponent]
    const turn = createTurnState()
    const activation = activateLandAbility(
      seats, turn, controller.id, cylix.id, 0, undefined, undefined, opponent.id,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(turn.stack[0].instructions[0]).toMatchObject({ type: 'effectProgram', targetSeatId: opponent.id })
    expect(JSON.stringify(turn.stack[0].instructions[0])).toContain('"placeSelectedOnTop":true')
    const resolution = resolveTopOfStack(seats, turn)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(turn.pendingKeywordChoice?.decision).toMatchObject({
      type: 'chooseObjects',
      chooserSeatId: opponent.id,
      min: 1,
    })
    expect(turn.pendingKeywordChoice?.decision?.options?.map((card) => card.id))
      .toEqual([third.id, second.id, first.id])
    expect(resolvePendingKeywordChoice(
      seats, turn, opponent.id, { value: second.id },
    ).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(opponent.mainDeck.map((card) => card.id)).toEqual([unseen.id, second.id])
    expect(opponent.exileCards.map((card) => card.id))
      .toEqual(expect.arrayContaining([third.id, first.id]))
  })

  it('exiles only a creature with Brittle Effigy', () => {
    const controller = createSeat(1)
    const opponent = createSeat(2)
    const effigy = addSource(controller, 'Brittle Effigy')
    const creature: any = battlefieldCard('target-creature', 'Creature', 2)
    opponent.battlefieldCards.push(creature)
    const seats = [controller, opponent]
    const turn = createTurnState()
    expect(activateLandAbility(seats, turn, 1, effigy.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(opponent.battlefieldCards).toHaveLength(0)
    expect(opponent.exileCards.map((card) => card.id)).toEqual([creature.id])
    expect(controller.exileCards.map((card) => card.id)).toContain(effigy.id)
  })

  it('exiles an opposing creature with mana value three or less until Glass Casket leaves', () => {
    const controller = createSeat(1)
    const opponent = createSeat(2)
    const casket = addSource(controller, 'Glass Casket')
    const creature: any = { ...battlefieldCard('target-creature', 'Creature', 2), cmc: 3 }
    const expensiveCreature = { ...battlefieldCard('expensive-creature', 'Creature', 2), cmc: 4 }
    opponent.battlefieldCards.push(creature, expensiveCreature)
    const seats = [controller, opponent]
    const turn = createTurnState()
    const event = {
      type: 'permanent-entered',
      cardId: casket.id,
      seatId: controller.id,
      typeLine: casket.type_line,
    }
    const definitions = flatBattlefieldTriggers(seats, [event], turn)
    expect(queueTriggeredAbilities(seats, turn, [event], definitions)).toBe(1)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    const targetSelection = resolvePendingKeywordChoice(
      seats, turn, controller.id, { value: creature.id },
    )
    expect(targetSelection, targetSelection.error).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(opponent.battlefieldCards).toHaveLength(1)
    expect(opponent.exileCards[0]).toMatchObject({
      id: creature.id,
      exiledWithCardId: casket.id,
    })
    expect(opponent.battlefieldCards.map((card) => card.id)).toEqual([expensiveCreature.id])
    expect(exilePermanentForRules(seats, turn, casket.id)?.event.returnedPermanentEntries)
      .toHaveLength(1)
    expect(opponent.battlefieldCards.map((card) => card.id))
      .toEqual([expensiveCreature.id, creature.id])
    expect(opponent.exileCards).toHaveLength(0)
  })

  it('blinks a creature controlled by the active player with Conjurer’s Closet', () => {
    const controller = createSeat(1)
    const opponent = createSeat(2)
    addSource(controller, "Conjurer's Closet")
    const creature: any = battlefieldCard('controller-creature', 'Creature', controller.id)
    const opposingCreature = battlefieldCard('opponent-creature', 'Creature', opponent.id)
    controller.battlefieldCards.push(creature)
    opponent.battlefieldCards.push(opposingCreature)
    const seats = [controller, opponent]
    const turn = createTurnState()
    const event = { type: 'end-step-begins', seatId: controller.id }
    const definitions = flatBattlefieldTriggers(seats, [event], turn)
    expect(queueTriggeredAbilities(seats, turn, [event], definitions)).toBe(1)
    expect(triggerTargetView(turn)?.candidateCards?.map((card) => card.id))
      .toEqual([creature.id])
    expect(resolvePendingKeywordChoice(
      seats, turn, controller.id, { value: creature.id },
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.battlefieldCards.map((card) => card.id)).toContain(creature.id)
    expect(opponent.battlefieldCards.map((card) => card.id)).toContain(opposingCreature.id)
    expect(controller.exileCards ?? []).toHaveLength(0)
  })

  it('exiles creatures with power five or greater until Aligned Hedron Network leaves', () => {
    const controller = createSeat(1)
    const opponent = createSeat(2)
    const network = addSource(controller, 'Aligned Hedron Network')
    const largeCreature = {
      ...battlefieldCard('large-creature', 'Creature', opponent.id),
      power: 5,
      toughness: 5,
    }
    const smallCreature = {
      ...battlefieldCard('small-creature', 'Creature', controller.id),
      power: 4,
      toughness: 4,
    }
    opponent.battlefieldCards.push(largeCreature)
    controller.battlefieldCards.push(smallCreature)
    const seats = [controller, opponent]
    const turn = createTurnState()
    const event = {
      type: 'permanent-entered',
      cardId: network.id,
      seatId: controller.id,
      typeLine: network.type_line,
    }
    const definitions = flatBattlefieldTriggers(seats, [event], turn)
    expect(queueTriggeredAbilities(seats, turn, [event], definitions)).toBe(1)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(opponent.battlefieldCards).toHaveLength(0)
    expect(opponent.exileCards[0]).toMatchObject({
      id: largeCreature.id,
      exiledWithCardId: network.id,
    })
    expect(controller.battlefieldCards.map((card) => card.id)).toContain(smallCreature.id)
    expect(exilePermanentForRules(seats, turn, network.id)?.event.returnedPermanentEntries)
      .toHaveLength(1)
    expect(opponent.battlefieldCards.map((card) => card.id)).toContain(largeCreature.id)
  })

  it('reduces attacking creatures’ power and exiles Boarded Window after four damage', () => {
    const controller = createSeat(1)
    const opponent = createSeat(2)
    const window = addSource(controller, 'Boarded Window')
    const attacker = {
      ...battlefieldCard('attacker', 'Creature', opponent.id),
      power: 3,
      toughness: 3,
    }
    opponent.battlefieldCards.push(attacker)
    const seats = [controller, opponent]
    const turn = createTurnState()
    turn.attackers = [{ cardId: attacker.id, defenderSeatId: controller.id }]
    const effects = getBattlefieldContinuousEffects(seats)
    expect(deriveCardCharacteristics(attacker, effects, seats, turn).power).toBe(2)

    const endStep = { type: 'end-step-begins', seatId: controller.id }
    turn.damageDealtToSeatsThisTurn = { [controller.id]: 3 }
    let definitions = flatBattlefieldTriggers(seats, [endStep], turn)
    expect(queueTriggeredAbilities(seats, turn, [endStep], definitions)).toBe(0)
    turn.damageDealtToSeatsThisTurn[controller.id] = 4
    definitions = flatBattlefieldTriggers(seats, [endStep], turn)
    expect(queueTriggeredAbilities(seats, turn, [endStep], definitions)).toBe(1)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.battlefieldCards).toHaveLength(0)
    expect(controller.exileCards.map((card) => card.id)).toContain(window.id)
  })

  it('exiles the top card for play until the controller’s next turn with Elkin Bottle', () => {
    const controller = createSeat(1)
    const bottle = addSource(controller, 'Elkin Bottle')
    const card = {
      id: 'bottle-card',
      name: 'Bottle Spell',
      type_line: 'Instant',
      mana_cost: '{U}',
      cmc: 1,
      ownerSeatId: controller.id,
    }
    controller.mainDeck.push(card)
    const seats = [controller]
    const turn = createTurnState()
    const activation = activateLandAbility(seats, turn, controller.id, bottle.id, 0)
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.mainDeck).toHaveLength(0)
    expect(controller.exileCards.find((exiled) => exiled.id === card.id))
      .toMatchObject({
        landImpulsePermission: {
          controllerSeatId: controller.id,
          kind: 'play',
          duration: 'beginningOfNextTurn',
          anyColorMana: false,
          grantedAtTurnNumber: turn.turnNumber,
        },
      })
    expect(controller.exileCards.find((exiled) => exiled.id === card.id)?.isHideawayFaceDown)
      .not.toBe(true)
  })

  it('exiles cards from a damaged player’s library instead of dealing damage with Crumbling Sanctuary', () => {
    const controller = createSeat(1)
    const sanctuary = addSource(controller, 'Crumbling Sanctuary')
    controller.mainDeck.push(
      { id: 'library-card-1' },
      { id: 'library-card-2' },
      { id: 'library-card-3' },
    )
    const seats = [controller]
    const turn = createTurnState()
    turn.replacementEffects = getBattlefieldReplacementEffects(seats)
    const result = applyReplacementEffects(seats, turn, {
      type: 'damage',
      targetSeatId: controller.id,
      sourceCardId: sanctuary.id,
      amount: 2,
    })
    expect(result.event.amount).toBe(0)
    expect(controller.exileCards.map((card) => card.id).sort())
      .toEqual(['library-card-2', 'library-card-3'])
    expect(controller.mainDeck.map((card) => card.id)).toEqual(['library-card-1'])
    expect(applyReplacementEffects(seats, turn, {
      type: 'damage',
      targetCardId: 'creature-target',
      sourceCardId: sanctuary.id,
      amount: 2,
    }).event.amount).toBe(2)
  })

  it('skips queued extra turns and returns this turn’s battlefield deaths tapped with Gerrard’s Hourglass Pendant', () => {
    const controller = createSeat(1)
    const opponent = createSeat(2)
    const thirdSeat = createSeat(3)
    const pendant = addSource(controller, "Gerrard's Hourglass Pendant")
    const deadCreature = {
      id: 'dead-creature',
      name: 'Dead Creature',
      type_line: 'Creature',
      ownerSeatId: controller.id,
    }
    controller.graveyardCards.push(deadCreature)
    const seats = [controller, opponent, thirdSeat]
    const turn = createTurnState()
    expect(advanceTurnWithCombat(seats, {
      ...turn,
      extraTurnSeatIds: [thirdSeat.id],
    }).activeSeatId).toBe(opponent.id)

    controller.manaCounters.colorless = 20
    queueTriggeredAbilities(seats, turn, [{
      type: 'creature-died',
      cardId: deadCreature.id,
      destination: 'graveyard',
    }])
    const activation = activateLandAbility(seats, turn, controller.id, pendant.id, 0)
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.graveyardCards).toHaveLength(0)
    expect(controller.battlefieldCards.find((card) => card.id === deadCreature.id)?.rotation)
      .toBe(90)
    expect(controller.exileCards.map((card) => card.id)).toContain(pendant.id)
  })

  it('exiles every graveyard with Crook of Condemnation', () => {
    const controller = createSeat(1)
    const opponent = createSeat(2)
    const crook = addSource(controller, 'Crook of Condemnation')
    const ownCard = { id: 'own-graveyard-card', ownerSeatId: 1 }
    const opposingCard = { id: 'opposing-graveyard-card', ownerSeatId: 2 }
    controller.graveyardCards.push(ownCard)
    opponent.graveyardCards.push(opposingCard)
    const seats = [controller, opponent]
    const turn = createTurnState()
    const abilities = getCardActivatedAbilityDefinition(crook, seats)?.activatedAbilities ?? []
    const abilityIndex = abilities.findIndex((ability) =>
      ability.instructions?.some((instruction) => JSON.stringify(instruction) === JSON.stringify(
        { type: 'effectProgram', program: [{ op: 'exileGraveyard', players: 'all' }] })))
    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(seats, turn, 1, crook.id, abilityIndex).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.graveyardCards).toHaveLength(0)
    expect(opponent.graveyardCards).toHaveLength(0)
    expect(controller.exileCards.map((card) => card.id)).toContain(ownCard.id)
    expect(opponent.exileCards.map((card) => card.id)).toContain(opposingCard.id)
  })

  it('shuffles all of the controller’s graveyard into their library with Feldon’s Cane', () => {
    const controller = createSeat(1)
    const cane = addSource(controller, "Feldon's Cane")
    const card = { id: 'graveyard-card', ownerSeatId: 1 }
    controller.graveyardCards.push(card)
    const seats = [controller]
    const turn = createTurnState()
    const activation = activateLandAbility(seats, turn, 1, cane.id, 0)
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.graveyardCards).toHaveLength(0)
    expect(controller.mainDeck.map((item) => item.id)).toContain(card.id)
    expect(controller.exileCards.map((item) => item.id)).toContain(cane.id)
  })

  it('shuffles nonland graveyard cards and gains life equal to their count with Elixir', () => {
    const controller = createSeat(1, { lifeTotal: 30 })
    const elixir = addSource(controller, 'Elixir')
    const spell = { id: 'graveyard-spell', type_line: 'Sorcery', ownerSeatId: 1 }
    const land = { id: 'graveyard-land', type_line: 'Land', ownerSeatId: 1 }
    controller.graveyardCards.push(spell, land)
    const seats = [controller]
    const turn = createTurnState()
    const activation = activateLandAbility(seats, turn, 1, elixir.id, 0)
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.lifeTotal).toBe(31)
    expect(controller.graveyardCards.map((card) => card.id)).toEqual([land.id])
    expect(controller.mainDeck.map((card) => card.id)).toContain(spell.id)
  })

  it('returns commanders from the command zone and graveyard before shuffling', () => {
    const commandZoneCommander = { id: 'commander-command-zone', name: 'Commander' }
    const graveyardCommander = { id: 'commander-graveyard', name: 'Partner Commander', ownerSeatId: 1 }
    const ordinaryCard = { id: 'ordinary-graveyard-card', ownerSeatId: 1 }
    const controller = createSeat(1, {
      commanderCard: commandZoneCommander,
      partnerCommanderCard: graveyardCommander,
      graveyardCards: [graveyardCommander, ordinaryCard],
    })
    const campfire = addSource(controller, 'Campfire')
    const seats = [controller]
    const turn = createTurnState()
    const abilities = getCardActivatedAbilityDefinition(campfire, seats)?.activatedAbilities ?? []
    const abilityIndex = abilities.findIndex((ability) =>
      // The ability's program returns commanders and shuffles the graveyard.
      JSON.stringify(ability.instructions ?? []).includes('"commandersReturnedAndGraveyardShuffled"'))
    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(seats, turn, 1, campfire.id, abilityIndex).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.handCards.map((card) => card.id).sort())
      .toEqual([commandZoneCommander.id, graveyardCommander.id].sort())
    expect(controller.graveyardCards).toHaveLength(0)
    expect(controller.mainDeck.map((card) => card.id)).toContain(ordinaryCard.id)
    expect(controller.exileCards.map((card) => card.id)).toContain(campfire.id)
  })
})
