import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import {
  getBattlefieldTriggeredAbilities,
  getBattlefieldContinuousEffects,
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
  getCardSpellDefinition,
  doesBattlefieldProhibitLifePaymentForCosts,
} from '../server/card-rules.mjs'
import { executeRuleInstruction, isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import {
  castSpell,
  activateLandAbility,
  activateKeywordAbility,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { advanceCombatStep, advanceTurnWithCombat, beginTurn } from '../server/combat-rules.mjs'
import { compiled } from './support/compiled'

const names = [
  "Arcum's Whistle",
  'Boompile',
  'Crooked Scales',
  'Culling Scales',
  'Darksteel Brute',
  'Darksteel Forge',
  'Darksteel Reactor',
  'Darksteel Relic',
  'Despotic Scepter',
  'Extinguisher Battleship',
  'Gallows at Willow Hill',
  "Karn's Sylex",
  'Lux Cannon',
  'Mogg Cannon',
  "Nevinyrral's Disk",
  'Puffer Extract',
  'Plague Boiler',
  'Predator, Flagship',
  'Rocket Launcher',
  'Sandals of Abdallah',
  'Spear of Heliod',
  'Spine of Ish Sah',
  'The Moment',
  'The Filigree Sylex',
  'Transmogrifying Wand',
  'Voodoo Doll',
  'War Barge',
]
let cards = new Map<string, any>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  try {
    const escapedNames = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const rows = database.exec(`SELECT id,name,type_line,mana_cost,cmc,oracle_text,keywords,colors
      FROM cards WHERE name IN (${escapedNames})`)[0]?.values ?? []
    cards = new Map(rows.map((row: any[]) => [String(row[1]), {
      id: String(row[0]),
      name: String(row[1]),
      type_line: String(row[2] ?? ''),
      mana_cost: String(row[3] ?? ''),
      cmc: Number(row[4] ?? 0),
      oracle_text: String(row[5] ?? ''),
      keywords: JSON.parse(String(row[6] ?? '[]')),
      colors: JSON.parse(String(row[7] ?? '[]')),
      rotation: 0,
      tokens: [],
    }]))
  } finally {
    database.close()
  }
})

const game = (): any => ({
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
const seat = (id = 1): any => ({
  id,
  resumeToken: `seat-${id}`,
  lifeTotal: 40,
  manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 40 },
  battlefieldCards: [] as Record<string, any>[],
  graveyardCards: [] as Record<string, any>[],
  handCards: [] as Record<string, any>[],
  exileCards: [] as Record<string, any>[],
  mainDeck: [] as Record<string, any>[],
})
const permanent = (id: string, name: string, type_line: string, extra = {}): any => ({
  id,
  name,
  type_line,
  ownerSeatId: 1,
  mana_cost: '{0}',
  cmc: 0,
  rotation: 0,
  tokens: [],
  ...extra,
})
const activate = (seats: any[], state: any, cardId: string, abilityIndex = 0,
  targetCardId?: string, secondTargetCardId?: string) => activateLandAbility(
  seats, state, 1, cardId, abilityIndex, targetCardId, undefined, undefined, undefined,
  undefined, undefined, undefined, undefined, undefined, secondTargetCardId,
)

describe('Artifact removal and control: destroy and sacrifice removal (slice 1)', () => {
  it('loads every card profile added in this implementation batch with valid instructions', () => {
    expect(cards.size).toBe(names.length)
    for (const name of names) {
      const card = cards.get(name)!
      const rule = getCardRuleDefinition(card)
      const abilities = getCardActivatedAbilityDefinition(card, [{ id: 1, battlefieldCards: [card] }])
        ?.activatedAbilities ?? []
      expect(rule, name).not.toBeNull()
      expect(abilities.length + (rule?.triggeredAbilities?.length ?? 0)
        + (rule?.continuousEffects?.length ?? 0), name).toBeGreaterThan(0)
      const instructions = [
        ...(rule?.activatedAbilities ?? []),
        ...(rule?.triggeredAbilities ?? []),
      ].flatMap((ability: any) => ability.instructions ?? [])
      expect(instructions.every(isValidRuleInstruction), name).toBe(true)
    }
    expect(getCardSpellDefinition(cards.get("Karn's Sylex"))?.entersTapped).toBe(true)
    expect(getCardRuleDefinition(cards.get("Karn's Sylex"))?.prohibitions)
      .toContainEqual({ type: 'lifePaymentForSpellOrNonManaAbilityCosts' })
    expect(doesBattlefieldProhibitLifePaymentForCosts([
      { battlefieldCards: [cards.get("Karn's Sylex")] },
    ])).toBe(true)
  })

  it('destroys all nonland permanents only when Boompile wins its flip', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const bomb = { ...cards.get('Boompile'), id: 'bomb', ownerSeatId: 1 }
    const creature = permanent('creature', 'Creature', 'Creature', { ownerSeatId: 2 })
    const artifact = permanent('artifact', 'Artifact', 'Artifact', { ownerSeatId: 2 })
    const land = permanent('land', 'Land', 'Land', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(bomb)
    players[1].battlefieldCards.push(creature, artifact, land)
    expect(activate(players, state, bomb.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    const won = !players[0].battlefieldCards.includes(bomb)
    if (won) {
      expect(players[0].battlefieldCards).not.toContain(bomb)
      expect(players[1].battlefieldCards).toEqual([land])
    } else {
      expect(players[0].battlefieldCards).toContain(bomb)
      expect(players[1].battlefieldCards).toEqual([creature, artifact, land])
    }
  })

  it('destroys only a permanent its controller owns with Despotic Scepter', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const scepter = { ...cards.get('Despotic Scepter'), id: 'scepter', ownerSeatId: 1 }
    const owned = permanent('owned', 'Owned Artifact', 'Artifact')
    const opponentOwned = permanent('opponent-owned', 'Opponent Artifact', 'Artifact', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(scepter, owned)
    players[1].battlefieldCards.push(opponentOwned)
    expect(activate(players, state, scepter.id, 0, owned.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].graveyardCards).toContain(owned)
    expect(players[1].battlefieldCards).toContain(opponentOwned)
  })

  it('grants indestructible to every artifact controlled by the Darksteel Forge player', () => {
    const players = [seat(), seat(2)]
    const forge = { ...cards.get('Darksteel Forge'), id: 'forge', ownerSeatId: 1 }
    const friendly = permanent('friendly', 'Friendly Artifact', 'Artifact')
    const enemy = permanent('enemy', 'Enemy Artifact', 'Artifact', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(forge, friendly)
    players[1].battlefieldCards.push(enemy)
    const effects = getBattlefieldContinuousEffects(players)
    expect(deriveCardCharacteristics(friendly, effects, players, game()).keywords).toContain('Indestructible')
    expect(deriveCardCharacteristics(enemy, effects, players, game()).keywords).not.toContain('Indestructible')
  })

  it('grants Darksteel Relic indestructible', () => {
    const players = [seat()]
    const state = game()
    const relic = { ...cards.get('Darksteel Relic'), id: 'relic', ownerSeatId: 1 }
    players[0].battlefieldCards.push(relic)
    expect(deriveCardCharacteristics(relic,
    getBattlefieldContinuousEffects(players), players, state).keywords)
    .toContain('Indestructible')
  })

  it('destroys a flying creature with Predator, Flagship and can grant flying', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const flagship = { ...cards.get('Predator, Flagship'), id: 'flagship', ownerSeatId: 1 }
    const creature = permanent('creature', 'Flying Creature', 'Creature', {
      ownerSeatId: 2,
      keywords: ['Flying'],
      power: 2,
      toughness: 2,
    })
    players[0].battlefieldCards.push(flagship)
    players[1].battlefieldCards.push(creature)
    expect(activate(players, state, flagship.id, 1, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].graveyardCards).toContain(creature)
  })

  it('destroys artifacts, creatures, and enchantments with Nevinyrral’s Disk', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const disk = { ...cards.get("Nevinyrral's Disk"), id: 'disk', ownerSeatId: 1 }
    const creature = permanent('creature', 'Creature', 'Creature', { ownerSeatId: 2 })
    const artifact = permanent('artifact', 'Artifact', 'Artifact', { ownerSeatId: 2 })
    const enchantment = permanent('enchantment', 'Enchantment', 'Enchantment', { ownerSeatId: 2 })
    const land = permanent('land', 'Land', 'Land', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(disk)
    players[1].battlefieldCards.push(creature, artifact, enchantment, land)
    expect(activate(players, state, disk.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].graveyardCards).toContain(disk)
    expect(players[1].graveyardCards).toEqual(expect.arrayContaining([creature, artifact, enchantment]))
    expect(players[1].battlefieldCards).toEqual([land])
  })

  it('uses X to destroy nonland permanents of the chosen mana value with Karn’s Sylex', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const sylex = { ...cards.get("Karn's Sylex"), id: 'sylex', ownerSeatId: 1 }
    const low = permanent('low', 'Low Mana Value', 'Artifact', { ownerSeatId: 2, cmc: 2 })
    const high = permanent('high', 'High Mana Value', 'Creature', { ownerSeatId: 2, cmc: 3 })
    const land = permanent('land', 'Land', 'Land', { ownerSeatId: 2, cmc: 0 })
    players[0].battlefieldCards.push(sylex)
    players[1].battlefieldCards.push(low, high, land)
    const activation = activateLandAbility(players, state, 1, sylex.id, 0, undefined, 2)
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].exileCards).toContain(sylex)
    expect(players[1].graveyardCards).toContain(low)
    expect(players[1].battlefieldCards).toEqual([high, land])
  })

  it('enters Karn’s Sylex tapped', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const sylex = { ...cards.get("Karn's Sylex"), id: 'sylex', ownerSeatId: 1 }
    players[0].handCards.push(sylex)
    const spellDefinition = getCardSpellDefinition(sylex)
    expect(spellDefinition?.entersTapped).toBe(true)
    const cast = castSpell(players, state, 1, sylex.id, spellDefinition)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].battlefieldCards.find((card) => card.id === sylex.id)?.rotation).toBe(90)
  })

  it('prevents life payments for activated abilities while Karn’s Sylex is on the battlefield', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const sylex = { ...cards.get("Karn's Sylex"), id: 'sylex', ownerSeatId: 1 }
    const tradingPost = permanent('post', 'Trading Post', 'Artifact', {
      oracle_text: '{1}, {T}, Pay 1 life: Create a 0/1 white Goat creature token.',
    })
    players[0].battlefieldCards.push(sylex, tradingPost)
    const activation = activate(players, state, tradingPost.id, 1)
    expect(activation.ok).toBe(false)
    expect(activation.error).toContain('prevents paying life')
    expect(players[0].lifeTotal).toBe(40)
  })

  it('removes ten oil counters from controlled permanents to deal ten damage with The Filigree Sylex', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const sylex = { ...cards.get('The Filigree Sylex'), id: 'sylex',
      ownerSeatId: 1, oilCounters: 6 }
    const otherPermanent = permanent('oil-permanent', 'Oil Permanent', 'Artifact', {
      oilCounters: 4,
    })
    players[0].battlefieldCards.push(sylex, otherPermanent)
    const activation = activateLandAbility(players, state, 1, sylex.id, 2,
      undefined, undefined, 2, undefined, undefined, undefined, undefined, undefined,
      [sylex.id, otherPermanent.id])
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].lifeTotal).toBe(30)
    expect(players[0].graveyardCards).toContain(sylex)
    expect(otherPermanent.oilCounters ?? 0).toBe(0)
  })

  it('gives a friendly creature +1/+0 and flying before Mogg Cannon destroys it at end step', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const cannon = { ...cards.get('Mogg Cannon'), id: 'cannon', ownerSeatId: 1 }
    const creature = permanent('creature', 'Friendly Creature', 'Creature', {
      power: 2,
      toughness: 3,
      ownerSeatId: 1,
    })
    players[0].battlefieldCards.push(cannon, creature)
    expect(activate(players, state, cannon.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, players, state))
      .toMatchObject({ power: 3, toughness: 3, keywords: expect.arrayContaining(['Flying']) })
    expect(creature.destroyAtNextEndStepTurnNumber).toBe(state.turnNumber)
  })

  it('gives Puffer Extract’s target +X/+X and schedules its destruction', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const extract = { ...cards.get('Puffer Extract'), id: 'extract', ownerSeatId: 1 }
    const creature = permanent('creature', 'Friendly Creature', 'Creature', {
      power: 2,
      toughness: 3,
      ownerSeatId: 1,
    })
    players[0].battlefieldCards.push(extract, creature)
    expect(activateLandAbility(players, state, 1, extract.id, 0, creature.id, 2).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, players, state))
      .toMatchObject({ power: 4, toughness: 5 })
    expect(creature.destroyAtNextEndStepTurnNumber).toBe(state.turnNumber)
  })

  it('destroys a creature with Transmogrifying Wand and gives its controller an Ox', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const wand = { ...cards.get('Transmogrifying Wand'), id: 'wand', ownerSeatId: 1,
      chargeCounters: 3 }
    const target = permanent('target', 'Target Creature', 'Creature', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(wand)
    players[1].battlefieldCards.push(target)
    expect(activate(players, state, wand.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].graveyardCards).toContain(target)
    expect(players[1].battlefieldCards).toContainEqual(
      expect.objectContaining({ name: 'Ox', power: 2, toughness: 4, isToken: true }),
    )
  })

  it('requires three untapped Humans to activate Gallows at Willow Hill', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const gallows = { ...cards.get('Gallows at Willow Hill'), id: 'gallows', ownerSeatId: 1 }
    const humans = [1, 2, 3].map((number) =>
      permanent(`human-${number}`, `Human ${number}`, 'Creature — Human', { power: 1, toughness: 1 }))
    const target = permanent('target', 'Target Creature', 'Creature', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(gallows, ...humans)
    players[1].battlefieldCards.push(target)
    const activation = activateLandAbility(players, state, 1, gallows.id, 0, target.id,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      humans.map((human) => human.id))
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(humans.every((human) => human.rotation === 90)).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].graveyardCards).toContain(target)
    expect(players[1].battlefieldCards).toContainEqual(
      expect.objectContaining({ name: 'Spirit', power: 1, toughness: 1, isToken: true }),
    )
  })

  it('destroys a lowest-mana-value nonland permanent with Culling Scales', () => {
    const players = [seat(), seat(2)]
    const scales = { ...cards.get('Culling Scales'), id: 'scales', ownerSeatId: 1, cmc: 3 }
    const lowest = permanent('lowest', 'Lowest', 'Artifact', { ownerSeatId: 2, cmc: 1 })
    const higher = permanent('higher', 'Higher', 'Creature', { ownerSeatId: 2, cmc: 2 })
    players[0].battlefieldCards.push(scales)
    players[1].battlefieldCards.push(lowest, higher)
    executeRuleInstruction(players, game(), { sourceCardId: scales.id, controllerSeatId: 1 },
      { type: 'effectProgram', program: [
        { op: 'bindNumber', bind: 'lowest', amount: { leastManaValue: { anyTypes: ["Artifact","Battle","Creature","Enchantment","Planeswalker"] } } },
        { op: 'destroy', objects: { card: lowest.id, where: { anyTypes: ["Artifact","Battle","Creature","Enchantment","Planeswalker"], manaValueIsBound: 'lowest' } } }] }, [])
    expect(players[1].graveyardCards).toContain(lowest)
    expect(players[1].battlefieldCards).toContain(higher)
  })

  it('targets a noncreature on entry, then deals four damage to creatures', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const battleship = { ...cards.get('Extinguisher Battleship'), id: 'battleship', ownerSeatId: 1 }
    const noncreature = permanent('noncreature', 'Artifact', 'Artifact', { ownerSeatId: 2 })
    const creature = permanent('creature', 'Creature', 'Creature', {
      ownerSeatId: 2, power: 3, toughness: 4,
    })
    players[0].battlefieldCards.push(battleship)
    players[1].battlefieldCards.push(noncreature, creature)
    expect(queueTriggeredAbilities(players, state, [{
      type: 'permanent-entered', cardId: battleship.id, seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.stack.at(-1)?.targetNoncreature).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.candidateCards.map((card: any) => card.id))
      .toEqual([battleship.id, noncreature.id])
    expect(resolvePendingKeywordChoice(players, state, 1, { value: noncreature.id },
      getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(players, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(players[1].graveyardCards).toContain(noncreature)
    expect(players[1].graveyardCards).toContain(creature)
    const stationer = permanent('stationer', 'Stationer', 'Creature', {
      power: 5, toughness: 5, ownerSeatId: 1,
    })
    players[0].battlefieldCards.push(stationer)
    expect(activateKeywordAbility(players, state, 1, battleship.id, 'station',
      stationer.id, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(players, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(battleship.chargeCounters).toBe(5)
    expect(deriveCardCharacteristics(battleship, getBattlefieldContinuousEffects(players),
      players, state).keywords).toEqual(expect.arrayContaining(['Flying', 'Trample']))
  })

  it('returns Spine of Ish Sah to its owner after it reaches the graveyard', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const spine = { ...cards.get('Spine of Ish Sah'), id: 'spine', ownerSeatId: 2 }
    players[0].battlefieldCards.push(spine)
    const leaveEvents: Record<string, any>[] = []
    expect(executeRuleInstruction(players, state, { sourceCardId: 'destroyer', controllerSeatId: 1 },
      compiled({ type: 'destroyPermanent', targetCardId: spine.id, targetFilter: 'permanent' }),
      leaveEvents)).toBeNull()
    expect(players[1].graveyardCards).toContain(spine)
    expect(queueTriggeredAbilities(players, state, leaveEvents, getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(players, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(players[1].graveyardCards).not.toContain(spine)
    expect(players[1].handCards).toContain(spine)
  })

  it('sacrifices Plague Boiler and destroys all nonland permanents at three plague counters', () => {
    const players = [seat(), seat(2)]
    const boiler = { ...cards.get('Plague Boiler'), id: 'boiler', ownerSeatId: 1, plagueCounters: 3 }
    const creature = permanent('creature', 'Creature', 'Creature', { ownerSeatId: 2 })
    const land = permanent('land', 'Land', 'Land', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(boiler)
    players[1].battlefieldCards.push(creature, land)
    // Plague Boiler's three-counter trigger, as defined for the card.
    const detonate = getCardRuleDefinition(boiler)!.triggeredAbilities[1].instructions[0]
    executeRuleInstruction(players, game(), { sourceCardId: boiler.id, controllerSeatId: 1 }, detonate, [])
    expect(players[0].graveyardCards).toContain(boiler)
    expect(players[1].graveyardCards).toContain(creature)
    expect(players[1].battlefieldCards).toEqual([land])
  })

  it('destroys nonland permanents matching The Filigree Sylex’s oil-counter count', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const sylex = { ...cards.get('The Filigree Sylex'), id: 'oil-sylex',
      ownerSeatId: 1, oilCounters: 2 }
    const matching = permanent('matching', 'Matching', 'Artifact', { ownerSeatId: 2, cmc: 2 })
    const other = permanent('other', 'Other', 'Creature', { ownerSeatId: 2, cmc: 3 })
    players[0].battlefieldCards.push(sylex)
    players[1].battlefieldCards.push(matching, other)
    expect(activate(players, state, sylex.id, 1).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].graveyardCards).toContain(sylex)
    expect(players[1].graveyardCards).toContain(matching)
    expect(players[1].battlefieldCards).toEqual([other])
  })

  it('animates Darksteel Brute as an indestructible 2/2 Beast until end of turn', () => {
    const players = [seat()]
    const state = game()
    const brute = { ...cards.get('Darksteel Brute'), id: 'brute', ownerSeatId: 1 }
    players[0].battlefieldCards.push(brute)
    expect(activate(players, state, brute.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(deriveCardCharacteristics(brute, state.continuousEffects, players, state))
      .toMatchObject({ power: 2, toughness: 2, keywords: expect.arrayContaining(['Indestructible']) })
    expect(deriveCardCharacteristics(brute, state.continuousEffects, players, state).typeLine)
      .toContain('Beast')
  })

  it('adds a plague counter with Plague Boiler and removes one as its alternate mode', () => {
    const players = [seat()]
    const state = game()
    const boiler = { ...cards.get('Plague Boiler'), id: 'boiler', ownerSeatId: 1 }
    players[0].battlefieldCards.push(boiler)
    expect(activate(players, state, boiler.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(boiler.plagueCounters).toBe(1)
    expect(activate(players, state, boiler.id, 1).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(boiler.plagueCounters ?? 0).toBe(0)
  })

  it('wins with Darksteel Reactor when its charge counters reach twenty', () => {
    const players = [seat()]
    const state = game()
    state.step = 'untap'
    const reactor = { ...cards.get('Darksteel Reactor'), id: 'reactor',
      ownerSeatId: 1, chargeCounters: 19 }
    players[0].battlefieldCards.push(reactor)
    const upkeep = advanceCombatStep(players, state, getBattlefieldTriggeredAbilities)
    expect(upkeep.queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(players, upkeep.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(upkeep.turnState.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(players, upkeep.turnState, 1, { value: 'yes' },
      getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(reactor.chargeCounters).toBe(20)
    expect(upkeep.turnState.stack).toHaveLength(1)
    expect(resolveTopOfStack(players, upkeep.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(upkeep.turnState.winnerSeatId).toBe(1)
  })

  it('destroys the targeted creature matching the Crooked Scales flip result', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const scales = { ...cards.get('Crooked Scales'), id: 'scales', ownerSeatId: 1 }
    const own = permanent('own', 'Own Creature', 'Creature', { power: 2, toughness: 2 })
    const opponent = permanent('opponent', 'Opponent Creature', 'Creature', {
      ownerSeatId: 2, power: 2, toughness: 2,
    })
    players[0].battlefieldCards.push(scales, own)
    players[1].battlefieldCards.push(opponent)
    expect(activate(players, state, scales.id, 0, opponent.id, own.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    if (state.pendingKeywordChoice?.decision?.type === 'payCost') {
      expect(resolvePendingKeywordChoice(players, state, 1, { value: 'decline' }).ok).toBe(true)
      expect(state.stack).toHaveLength(0)
      expect(players[0].graveyardCards).toContain(own)
      expect(players[1].graveyardCards).not.toContain(opponent)
    } else {
      expect(players[1].graveyardCards).toContain(opponent)
      expect(players[0].graveyardCards).not.toContain(own)
    }
  })

  it('does not destroy a Crooked Scales target that became illegal', () => {
    // The coin is random: repeat until a flip is lost.
    let lost = false
    for (let attempt = 0; attempt < 60 && !lost; attempt += 1) {
      const players = [seat(), seat(2)]
      const state = game()
      const scales = { ...cards.get('Crooked Scales'), id: 'scales', ownerSeatId: 1 }
      const own = permanent('own', 'Own Creature', 'Creature', { power: 2, toughness: 2 })
      const opponent = permanent('opponent', 'Opponent Creature', 'Creature', {
        ownerSeatId: 2, power: 2, toughness: 2,
      })
      players[0].battlefieldCards.push(scales, own)
      players[1].battlefieldCards.push(opponent)
      expect(activate(players, state, scales.id, 0, opponent.id, own.id).ok).toBe(true)
      own.keywords = ['Shroud']
      expect(resolveTopOfStack(players, state).ok).toBe(true)
      // A lost flip offers to pay {3} and repeat: decline it.
      lost = state.pendingKeywordChoice?.decision?.type === 'payCost'
      if (lost) expect(resolvePendingKeywordChoice(players, state, 1, { value: 'decline' }).ok).toBe(true)
      expect(state.stack).toHaveLength(0)
      expect(players[0].battlefieldCards).toContain(own)
      expect(players[1].graveyardCards.includes(opponent)).toBe(!lost)
    }
    expect(lost).toBe(true)
  })

  it('pays {3} to repeat the Crooked Scales flip process', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const scales = { ...cards.get('Crooked Scales'), id: 'scales', ownerSeatId: 1 }
    const own = permanent('own', 'Own Creature', 'Creature', { power: 2, toughness: 2 })
    const opponent = permanent('opponent', 'Opponent Creature', 'Creature', {
      ownerSeatId: 2, power: 2, toughness: 2,
    })
    players[0].battlefieldCards.push(scales, own)
    players[1].battlefieldCards.push(opponent)
    expect(activate(players, state, scales.id, 0, opponent.id, own.id).ok).toBe(true)
    players[0].manaCounters.colorless = (players[0].manaCounters.colorless ?? 0) + 3
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    // Lose the flip: pay {3} once to flip again, then decline.
    let answers = 0
    while (state.pendingKeywordChoice?.decision?.type === 'payCost') {
      const manaBefore = { ...players[0].manaCounters }
      const value = answers === 0 ? 'pay' : 'decline'
      expect(resolvePendingKeywordChoice(players, state, 1, { value }).ok).toBe(true)
      if (value === 'pay') expect(players[0].manaCounters).not.toEqual(manaBefore)
      answers += 1
    }
    expect(state.stack).toHaveLength(0)
    expect(players.flatMap((player) => player.graveyardCards))
      .toEqual(expect.arrayContaining([expect.objectContaining({ type_line: 'Creature' })]))
  })

  it('destroys a creature that damaged the Spear of Heliod controller this turn', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const spear = { ...cards.get('Spear of Heliod'), id: 'spear', ownerSeatId: 1 }
    const creature = permanent('damager', 'Damager', 'Creature', {
      ownerSeatId: 2, power: 2, toughness: 2,
    })
    players[0].battlefieldCards.push(spear)
    players[1].battlefieldCards.push(creature)
    const damageEvents: Record<string, any>[] = []
    executeRuleInstruction(players, state, { sourceCardId: creature.id, controllerSeatId: 2 },
      compiled({ type: 'dealDamage', targetSeatId: 1, sourceCardId: creature.id, amount: 1 }), damageEvents)
    queueTriggeredAbilities(players, state, damageEvents)
    const activation = activate(players, state, spear.id, 0, creature.id)
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].graveyardCards).toContain(creature)
  })

  it('lets the active player pay for Arcum’s Whistle or forces the creature to attack', () => {
    const players = [seat(), seat(2)]
    const state = game()
    state.activeSeatId = 2
    const whistle = { ...cards.get("Arcum's Whistle"), id: 'whistle', ownerSeatId: 1 }
    const creature = permanent('active-creature', 'Active Creature', 'Creature', {
      ownerSeatId: 2, cmc: 2, power: 2, toughness: 2,
    })
    players[0].battlefieldCards.push(whistle)
    players[1].battlefieldCards.push(creature)
    const activation = activate(players, state, whistle.id, 0, creature.id)
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(resolvePendingKeywordChoice(players, state, 2, { value: 'decline' },
      getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.mustAttackTurnNumber).toBe(state.turnNumber)
    expect(creature.destroyIfDidNotAttackAtNextEndStepTurnNumber).toBe(state.turnNumber)
    whistle.rotation = 0
    state.step = 'declareAttackers'
    expect(activate(players, state, whistle.id, 0, creature.id).ok).toBe(false)
  })

  it('lets the active player pay a creature’s mana value to prevent Arcum’s Whistle effects', () => {
    const players = [seat(), seat(2)]
    const state = game()
    state.activeSeatId = 2
    const whistle = { ...cards.get("Arcum's Whistle"), id: 'whistle', ownerSeatId: 1 }
    const creature = permanent('active-creature', 'Active Creature', 'Creature', {
      ownerSeatId: 2, cmc: 2, power: 2, toughness: 2,
    })
    players[0].battlefieldCards.push(whistle)
    players[1].battlefieldCards.push(creature)
    expect(activate(players, state, whistle.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    const manaBefore = { ...players[1].manaCounters }
    expect(resolvePendingKeywordChoice(players, state, 2, { value: 'pay' },
      getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(players[1].manaCounters).not.toEqual(manaBefore)
    expect(creature.mustAttackTurnNumber).toBeUndefined()
    expect(creature.destroyIfDidNotAttackAtNextEndStepTurnNumber).toBeUndefined()
  })

  it('sacrifices an untapped Voodoo Doll and deals damage equal to its pin counters at end step', () => {
    const players = [seat()]
    const state = game()
    const doll = { ...cards.get('Voodoo Doll'), id: 'doll', ownerSeatId: 1,
      pinCounters: 3, rotation: 0 }
    players[0].battlefieldCards.push(doll)
    expect(queueTriggeredAbilities(players, state, [{
      type: 'end-step-begins', seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(players, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(players[0].graveyardCards).toContain(doll)
    expect(players[0].lifeTotal).toBe(37)
  })

  it('allows Voodoo Doll X only when it matches its pin counters', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const doll = { ...cards.get('Voodoo Doll'), id: 'doll', ownerSeatId: 1, pinCounters: 2 }
    const target = permanent('target', 'Target Creature', 'Creature', {
      ownerSeatId: 2, power: 3, toughness: 3,
    })
    players[0].battlefieldCards.push(doll)
    players[1].battlefieldCards.push(target)
    expect(activateLandAbility(players, state, 1, doll.id, 0, target.id, 1).ok).toBe(false)
    expect(activateLandAbility(players, state, 1, doll.id, 0, target.id, 2).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(target.damageMarked).toBe(2)
  })

  it('adds charge counters with Lux Cannon before using three to destroy a permanent', () => {
    const players = [seat()]
    const state = game()
    const cannon = { ...cards.get('Lux Cannon'), id: 'cannon', ownerSeatId: 1 }
    const target = permanent('lux-target', 'Target', 'Artifact')
    players[0].battlefieldCards.push(cannon, target)
    expect(activate(players, state, cannon.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(cannon.chargeCounters).toBe(1)
    cannon.chargeCounters = 3
    cannon.rotation = 0
    expect(activate(players, state, cannon.id, 1, target.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].graveyardCards).toContain(target)
  })

  it('phases a creature out with The Moment until The Moment leaves the battlefield', () => {
    const players = [seat()]
    const state = game()
    const moment = { ...cards.get('The Moment'), id: 'moment', ownerSeatId: 1 }
    const creature = permanent('moment-creature', 'Creature', 'Creature', { rotation: 90 })
    players[0].battlefieldCards.push(moment, creature)
    expect(activate(players, state, moment.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].battlefieldCards).not.toContain(creature)
    expect(players[0].phasedOutPermanentGroups[0])
      .toMatchObject({ phaseInOnlyWhenSourceLeavesCardId: moment.id })
    let nextTurn = advanceTurnWithCombat(players, state)
    expect(players[0].battlefieldCards).not.toContain(creature)
    players[0].battlefieldCards = players[0].battlefieldCards.filter((card) => card.id !== moment.id)
    nextTurn = advanceTurnWithCombat(players, nextTurn)
    expect(players[0].battlefieldCards).toContain(creature)
  })

  it('destroys nonland permanents up to The Moment’s time counters after it is sacrificed', () => {
    const players = [seat()]
    const state = game()
    const moment = { ...cards.get('The Moment'), id: 'moment', ownerSeatId: 1, timeCounters: 2 }
    const small = permanent('moment-small', 'Small', 'Creature', { cmc: 2 })
    const large = permanent('moment-large', 'Large', 'Creature', { cmc: 3 })
    players[0].battlefieldCards.push(moment, small, large)
    expect(activate(players, state, moment.id, 1).ok).toBe(true)
    expect(players[0].battlefieldCards).not.toContain(moment)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].graveyardCards.map((card) => card.id)).toContain(small.id)
    expect(players[0].battlefieldCards).toContain(large)
  })

  it('requires control of Rocket Launcher since the beginning of its controller’s most recent turn', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const launcher = { ...cards.get('Rocket Launcher'), id: 'launcher', ownerSeatId: 1 }
    const target = permanent('target', 'Target Creature', 'Creature', {
      ownerSeatId: 2, power: 2, toughness: 2,
    })
    players[0].battlefieldCards.push(launcher)
    players[1].battlefieldCards.push(target)
    let activeTurn = beginTurn(players, state, 1)
    players[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 10 }
    players[0].battlefieldCards.splice(players[0].battlefieldCards.indexOf(launcher), 1)
    players[1].battlefieldCards.push(launcher)
    queueTriggeredAbilities(players, activeTurn, [{
      type: 'permanent-control-changed', cardId: launcher.id, seatId: 2,
    }])
    players[1].battlefieldCards.splice(players[1].battlefieldCards.indexOf(launcher), 1)
    players[0].battlefieldCards.push(launcher)
    queueTriggeredAbilities(players, activeTurn, [{
      type: 'permanent-control-changed', cardId: launcher.id, seatId: 1,
    }])
    activeTurn.activeSeatId = 2
    activeTurn.prioritySeatId = 1
    const changedControlActivation = activate(players, activeTurn, launcher.id, 0, target.id)
    expect(changedControlActivation.error).toContain('since the beginning of your most recent turn')
    activeTurn = advanceTurnWithCombat(players, activeTurn)
    activeTurn.activeSeatId = 2
    activeTurn.prioritySeatId = 1
    players[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 10 }
    const activation = activate(players, activeTurn, launcher.id, 0, target.id)
    expect(activation, activation.error).toMatchObject({ ok: true })
  })

  it('deals damage with Rocket Launcher and destroys it at the next end step', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const launcher = { ...cards.get('Rocket Launcher'), id: 'launcher', ownerSeatId: 1 }
    const target = permanent('launcher-target', 'Target Creature', 'Creature', {
      ownerSeatId: 2, power: 2, toughness: 2,
    })
    players[0].battlefieldCards.push(launcher)
    players[1].battlefieldCards.push(target)
    const activation = activate(players, state, launcher.id, 0, target.id)
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(target.damageMarked).toBe(1)
    expect(launcher.destroyAtNextEndStepTurnNumber).toBe(state.turnNumber)
    state.step = 'postcombatMain'
    const endStep = advanceCombatStep(players, state, getBattlefieldTriggeredAbilities)
    expect(endStep.turnState.step).toBe('endStep')
    expect(resolveTopOfStack(players, endStep.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(players[0].graveyardCards).toContain(launcher)
  })

  it('destroys Sandals of Abdallah when the creature it targeted dies that turn', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const sandals = { ...cards.get('Sandals of Abdallah'), id: 'sandals', ownerSeatId: 1 }
    const creature = permanent('creature', 'Target Creature', 'Creature', {
      ownerSeatId: 2, power: 2, toughness: 2,
    })
    players[0].battlefieldCards.push(sandals)
    players[1].battlefieldCards.push(creature)
    expect(activate(players, state, sandals.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    const deathEvents: Record<string, any>[] = []
    executeRuleInstruction(players, state, { sourceCardId: 'test', controllerSeatId: 1 },
      compiled({ type: 'destroyCreature', targetCardId: creature.id }), deathEvents)
    expect(queueTriggeredAbilities(players, state, deathEvents)).toBe(1)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].graveyardCards).toContain(sandals)
  })

  it('destroys the War Barge target without regeneration when the Barge leaves', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const barge = { ...cards.get('War Barge'), id: 'barge', ownerSeatId: 1 }
    const creature = permanent('creature', 'Target Creature', 'Creature', {
      ownerSeatId: 2, power: 2, toughness: 2,
    })
    players[0].battlefieldCards.push(barge)
    players[1].battlefieldCards.push(creature)
    expect(activate(players, state, barge.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    const leaveEvents: Record<string, any>[] = []
    executeRuleInstruction(players, state, { sourceCardId: 'test', controllerSeatId: 2 },
      compiled({ type: 'destroyPermanent', targetCardId: barge.id, targetFilter: 'permanent' }), leaveEvents)
    expect(queueTriggeredAbilities(players, state, leaveEvents)).toBe(1)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].graveyardCards).toContain(creature)
  })
})
