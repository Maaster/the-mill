import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  getBattlefieldContinuousEffects,
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import { beginTurn } from '../server/combat-rules.mjs'
import {
  activateLandAbility,
  castSpell,
  playBasicLand,
  queueTriggeredAbilities,
} from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'

const cohortNames = [
  "Akroma's Memorial",
  'Altar of Dementia',
  'Ashes of the Fallen',
  'Cryptic Gateway',
  'Damping Engine',
  "Feroz's Ban",
  'Hair-Strung Koto',
  'Hivestone',
  'Infused Arrows',
  'Juntu Stakes',
  'Kormus Bell',
  'Life Chisel',
  'Meekstone',
  'Panharmonicon',
  'Phyrexian Splicer',
  'Staff of the Ages',
  'Thorn of Amethyst',
  'Torpor Orb',
]
const fixtureNames = ['Forest', 'Grizzly Bears']
const excludedAttractions = [
  'Bounce Chamber',
  'Bumper Cars',
  'Ferris Wheel',
  'Hall of Mirrors',
  'Merry-Go-Round',
]
const preferredCardIds: Record<string, string> = {
  "Akroma's Memorial": '240b3b04-6ad4-42cb-bb4d-e1d486667675',
  'Altar of Dementia': '169356e0-46dc-4096-8e66-36726454f104',
  'Ashes of the Fallen': 'd59df09f-d8b9-4398-a705-329b768d5004',
  'Cryptic Gateway': '60b7280d-3727-4c96-bd7a-ae699d007469',
  'Damping Engine': '87841977-75ff-49c3-b832-3f0cf48b50b2',
  "Feroz's Ban": '01ff4430-c8f7-408a-aad2-a098d747ea62',
  'Hair-Strung Koto': 'c5354475-6a0b-4b1f-b94c-7c103d99e88b',
  Hivestone: '685fc2f8-4cad-46a1-b9d7-d94c13990994',
  'Infused Arrows': 'f5fd2639-3c95-435d-8e94-cd4e4d069e3e',
  'Juntu Stakes': '3ab7cf53-f62d-47e1-af70-ab12be0d22e2',
  'Kormus Bell': '0cd2a4f9-8f80-4ee3-8068-73e686d6eeb9',
  'Life Chisel': '50052f9a-d667-4a96-a9b1-b4169ee495e6',
  Meekstone: '017c0c3d-6b8a-4c3e-b803-3373b5da488d',
  Panharmonicon: '07d1335e-f83e-41f6-b125-a906cee67af8',
  'Phyrexian Splicer': '5bf31f75-25df-4dd9-8fee-013fcd155a59',
  'Staff of the Ages': '5c709836-55b6-4de9-b190-b5f66dc53c87',
  'Thorn of Amethyst': '008a3241-df86-4d80-88f9-912b0363d030',
  'Torpor Orb': '84dc2948-f185-4c3f-b80e-2bc8f47825c9',
}

type Card = Record<string, any>
type Seat = Record<string, any>
type State = Record<string, any>

let cards = new Map<string, Card>()

function createSeat(id = 1): Seat {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: Array.from({ length: 10 }, (_, index) => ({
      id: `library-${id}-${index}`,
      name: `Library card ${index + 1}`,
      type_line: 'Sorcery',
      cmc: 1,
    })),
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 20 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
  }
}

function createState(overrides: State = {}): State {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    ...overrides,
  }
}

function cardFromProfile(name: string, overrides: Card = {}): Card {
  const card = cards.get(name)
  if (!card) throw new Error(`Missing local Commander-legal profile for ${name}`)
  return { ...structuredClone(card), ...overrides }
}

function cardOnBattlefield(name: string, overrides: Card = {}): Card {
  return { ...cardFromProfile(name), ownerSeatId: 1, rotation: 0, ...overrides }
}

async function loadCommanderLegalProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const names = [...cohortNames, ...fixtureNames, ...excludedAttractions]
  const escapedNames = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`
    SELECT id, name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
      keyword_costs, oracle_text, produced_mana, card_faces, legalities
    FROM cards WHERE name IN (${escapedNames})
  `)[0]?.values ?? []
  const profiles = new Map<string, Set<string>>()
  const loadedCards = new Map<string, Card>()
  for (const row of rows) {
    const [
      id, name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
      keywordCosts, oracleText, producedMana, faceData, legalities,
    ] = row as Array<string | number | null>
    if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal') continue
    const cardName = String(name)
    const faces = JSON.parse(String(faceData ?? '[]'))
    const profile = String(oracleText ?? faces.map((face: Card) =>
      face.oracle_text ?? '').join(' // '))
    const existing = profiles.get(cardName) ?? new Set<string>()
    existing.add(profile)
    profiles.set(cardName, existing)
    if (preferredCardIds[cardName] && preferredCardIds[cardName] !== String(id)) continue
    if (loadedCards.has(cardName)) continue
    loadedCards.set(cardName, {
      id: String(id),
      name: cardName,
      type_line: String(typeLine ?? ''),
      cmc: Number(cmc ?? 0),
      mana_cost: String(manaCost ?? ''),
      colors: JSON.parse(String(colors ?? '[]')),
      keywords: JSON.parse(String(keywords ?? '[]')),
      keywordValues: JSON.parse(String(keywordValues ?? '{}')),
      keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
      oracle_text: profile,
      produced_mana: JSON.parse(String(producedMana ?? '[]')),
      card_faces: faces,
    })
  }
  database.close()
  return { profiles, loadedCards }
}

beforeAll(async () => {
  const loaded = await loadCommanderLegalProfiles()
  cards = loaded.loadedCards
})

describe('combat and creature effects issue 300', () => {
  it('loads one local Commander-legal profile and a rule definition for every supported card', async () => {
    const { profiles } = await loadCommanderLegalProfiles()
    expect([...profiles.keys()].filter((name) => cohortNames.includes(name)).sort())
      .toEqual([...cohortNames].sort())
    expect(cohortNames.every((name) => profiles.get(name)?.size === 1)).toBe(true)
    for (const name of cohortNames) {
      expect(getCardRuleDefinition(cardFromProfile(name))?.ruleOrigin).toBe('legacy')
    }
    for (const name of excludedAttractions) {
      expect(cards.get(name)?.type_line).toContain('Attraction')
      expect(getCardRuleDefinition(cards.get(name)!)).toBeTruthy()
      expect(getCardActivatedAbilityDefinition(cards.get(name)!, [])?.activatedAbilities ?? [])
        .toHaveLength(0)
    }
  })

  it('grants Akroma’s Memorial keywords and Hivestone’s Sliver type to creatures you control', () => {
    const seat = createSeat()
    const bear = cardFromProfile('Grizzly Bears', {
      id: 'memorial-bear',
      ownerSeatId: 1,
      type_line: 'Creature — Bear',
    })
    seat.battlefieldCards.push(
      cardOnBattlefield("Akroma's Memorial"),
      cardOnBattlefield('Hivestone'),
      bear,
    )
    const effects = getBattlefieldContinuousEffects([seat])
    const characteristics = deriveCardCharacteristics(bear, effects, [seat], createState())
    expect(characteristics.keywords).toEqual(expect.arrayContaining([
      'Flying', 'First strike', 'Vigilance', 'Trample', 'Haste',
      'Protection from black', 'Protection from red',
    ]))
    expect(characteristics.typeLine).toContain('Sliver')
  })

  it('turns Swamps into black 1/1 creatures with Kormus Bell', () => {
    const seat = createSeat()
    const swamp = {
      id: 'kormus-swamp',
      ownerSeatId: 1,
      type_line: 'Basic Land — Swamp',
      colors: [],
      keywords: [],
    }
    seat.battlefieldCards.push(cardOnBattlefield('Kormus Bell'), swamp)
    const characteristics = deriveCardCharacteristics(
      swamp, getBattlefieldContinuousEffects([seat]), [seat], createState(),
    )
    expect(characteristics.typeLine.split(' — ')[0]).toContain('Creature')
    expect(characteristics.power).toBe(1)
    expect(characteristics.toughness).toBe(1)
    expect(characteristics.colors).toEqual(['B'])
  })

  it('uses the chosen Ashes of the Fallen type for creature cards in its controller’s graveyard', () => {
    const seat = createSeat()
    const opponent = createSeat(2)
    const ashes = cardOnBattlefield('Ashes of the Fallen', { chosenCreatureType: 'Zombie' })
    const ownCreature = cardFromProfile('Grizzly Bears', {
      id: 'ashes-own-creature',
      ownerSeatId: 1,
      type_line: 'Creature — Bear',
    })
    const opposingCreature = cardFromProfile('Grizzly Bears', {
      id: 'ashes-opposing-creature',
      ownerSeatId: 2,
      type_line: 'Creature — Bear',
    })
    seat.battlefieldCards.push(ashes)
    seat.graveyardCards.push(ownCreature)
    opponent.graveyardCards.push(opposingCreature)
    const effects = getBattlefieldContinuousEffects([seat, opponent])
    expect(deriveCardCharacteristics(ownCreature, effects, [seat, opponent], createState()).typeLine)
      .toContain('Zombie')
    expect(deriveCardCharacteristics(
      opposingCreature, effects, [seat, opponent], createState(),
    ).typeLine).not.toContain('Zombie')
  })

  it('chooses a creature type for Ashes of the Fallen as it enters', () => {
    const seat = createSeat()
    const ashes = cardFromProfile('Ashes of the Fallen', { ownerSeatId: 1 })
    seat.handCards.push(ashes)
    const seats = [seat]
    const turn = createState()
    const cast = castSpell(seats, turn, 1, ashes.id, getCardSpellDefinition(ashes))
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, turn)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    expect(turn.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseName', nameKind: 'creatureType' })
    expect(resolvePendingKeywordChoice(seats, turn, 1, { value: 'Zombie' }).ok).toBe(true)
    expect(seat.battlefieldCards.find((card: Card) => card.id === ashes.id)?.chosenCreatureType)
      .toBe('Zombie')
  })

  it('applies Juntu Stakes and Meekstone power thresholds during the untap step', () => {
    const seat = createSeat()
    const onePower = { id: 'stakes-one-power', ownerSeatId: 1, type_line: 'Creature — Bear',
      power: '1', toughness: '2', rotation: 90 }
    const twoPower = { id: 'stakes-two-power', ownerSeatId: 1, type_line: 'Creature — Bear',
      power: '2', toughness: '2', rotation: 90 }
    const threePower = { id: 'meekstone-three-power', ownerSeatId: 1,
      type_line: 'Creature — Bear', power: '3', toughness: '3', rotation: 90 }
    seat.battlefieldCards.push(
      cardOnBattlefield('Juntu Stakes'),
      cardOnBattlefield('Meekstone'),
      onePower,
      twoPower,
      threePower,
    )
    const turn = beginTurn([seat], createState({ step: 'untap' }), 1)
    expect(turn.untapRestrictions).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'creature', powerAtMost: 1 }),
      expect.objectContaining({ type: 'creature', powerAtLeast: 3 }),
    ]))
    expect(onePower.rotation).toBe(90)
    expect(twoPower.rotation).toBe(0)
    expect(threePower.rotation).toBe(90)
  })

  it('adds Feroz’s Ban and Thorn of Amethyst cost increases only to matching spells', () => {
    const seat = createSeat()
    const opponent = createSeat(2)
    seat.battlefieldCards.push(cardOnBattlefield("Feroz's Ban"))
    const creature = cardFromProfile('Grizzly Bears', {
      id: 'feroz-creature-spell',
      ownerSeatId: 1,
    })
    seat.handCards.push(creature)
    seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 2 }
    const seats = [seat, opponent]
    const turn = createState()
    const creatureDefinition = {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 1, green: 1 },
      instructions: [],
    }
    expect(castSpell(seats, turn, 1, creature.id, creatureDefinition).ok).toBe(false)
    seat.manaCounters.colorless = 3
    expect(castSpell(seats, turn, 1, creature.id, creatureDefinition).ok).toBe(true)

    const thornSeat = createSeat()
    const thornOpponent = createSeat(2)
    thornSeat.battlefieldCards.push(cardOnBattlefield('Thorn of Amethyst'))
    const sorcery = cardFromProfile('Grizzly Bears', {
      id: 'thorn-sorcery-spell',
      ownerSeatId: 1,
      name: 'Test Sorcery',
      type_line: 'Sorcery',
      mana_cost: '{1}',
      cmc: 1,
      oracle_text: '',
    })
    thornSeat.handCards.push(sorcery)
    thornSeat.manaCounters.colorless = 1
    const sorceryDefinition = {
      speed: 'sorcery',
      manaCost: { generic: 1 },
      instructions: [],
    }
    expect(castSpell([thornSeat, thornOpponent], createState(), 1, sorcery.id,
      sorceryDefinition).ok).toBe(false)
    thornSeat.manaCounters.colorless = 2
    expect(castSpell([thornSeat, thornOpponent], createState(), 1, sorcery.id,
      sorceryDefinition).ok).toBe(true)
  })

  it('uses Altar of Dementia’s sacrificed creature power to mill the targeted player', () => {
    const seat = createSeat()
    const opponent = createSeat(2)
    const altar = cardOnBattlefield('Altar of Dementia')
    const creature = { id: 'altar-creature', ownerSeatId: 1, name: 'Mighty Bear',
      type_line: 'Creature — Bear', power: '3', toughness: '4' }
    seat.battlefieldCards.push(altar, creature)
    const seats = [seat, opponent]
    const turn = createState()
    const activated = activateLandAbility(
      seats, turn, 1, altar.id, 0,
      undefined, undefined, 2, undefined, undefined, undefined, undefined,
      undefined, [creature.id],
    )
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(opponent.graveyardCards).toHaveLength(3)
  })

  it('taps two shared-type creatures to put a matching creature into play with Cryptic Gateway', () => {
    const seat = createSeat()
    const gateway = cardOnBattlefield('Cryptic Gateway')
    const first = { id: 'gateway-human-one', ownerSeatId: 1, type_line: 'Creature — Human',
      power: '1', toughness: '1', rotation: 0 }
    const second = { id: 'gateway-human-two', ownerSeatId: 1, type_line: 'Creature — Human',
      power: '2', toughness: '2', rotation: 0 }
    const matching = { id: 'gateway-human-hand', ownerSeatId: 1, type_line: 'Creature — Human',
      power: '3', toughness: '3' }
    const nonmatching = { id: 'gateway-elf-hand', ownerSeatId: 1, type_line: 'Creature — Elf',
      power: '2', toughness: '2' }
    seat.battlefieldCards.push(gateway, first, second)
    seat.handCards.push(matching, nonmatching)
    const seats = [seat]
    const turn = createState()
    const activated = activateLandAbility(
      seats, turn, 1, gateway.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, [first.id, second.id],
    )
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(seats, turn)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    const optionValues = turn.pendingKeywordChoice.decision.options.map((option: any) => option.value)
    expect(optionValues).toContain(matching.id)
    expect(optionValues).not.toContain(nonmatching.id)
    expect(resolvePendingKeywordChoice(seats, turn, 1, { value: matching.id }).ok).toBe(true)
    expect(seat.battlefieldCards.some((card: Card) => card.id === matching.id)).toBe(true)
    expect(first.rotation).toBe(90)
    expect(second.rotation).toBe(90)
  })

  it('taps a creature to mill with Hair-Strung Koto', () => {
    const seat = createSeat()
    const opponent = createSeat(2)
    const koto = cardOnBattlefield('Hair-Strung Koto')
    const creature = { id: 'koto-creature', ownerSeatId: 1, type_line: 'Creature — Bear',
      power: '2', toughness: '2', rotation: 0 }
    seat.battlefieldCards.push(koto, creature)
    const seats = [seat, opponent]
    const turn = createState()
    const activated = activateLandAbility(
      seats, turn, 1, koto.id, 0,
      undefined, undefined, 2, undefined, undefined, undefined, undefined,
      undefined, [creature.id],
    )
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(opponent.graveyardCards).toHaveLength(1)
    expect(creature.rotation).toBe(90)
  })

  it('uses Infused Arrows charge counters as X for its temporary -X/-X effect', () => {
    const seat = createSeat()
    const arrows = cardOnBattlefield('Infused Arrows', { chargeCounters: 3 })
    const target = { id: 'arrows-target', ownerSeatId: 1, type_line: 'Creature — Bear',
      power: '5', toughness: '5', rotation: 0 }
    seat.battlefieldCards.push(arrows, target)
    const seats = [seat]
    const turn = createState()
    expect(getCardSpellDefinition(arrows)?.sunburst).toBe(true)
    const activated = activateLandAbility(seats, turn, 1, arrows.id, 0, target.id, 2)
    expect(activated.ok, activated.error).toBe(true)
    expect(arrows.chargeCounters).toBe(1)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(deriveCardCharacteristics(
      target, turn.continuousEffects, seats, turn,
    )).toMatchObject({ power: 3, toughness: 3 })
  })

  it('lets Life Chisel sacrifice a creature during upkeep for its toughness in life', () => {
    const seat = createSeat()
    const chisel = cardOnBattlefield('Life Chisel')
    const creature = { id: 'life-chisel-creature', ownerSeatId: 1,
      type_line: 'Creature — Bear', power: '2', toughness: '4' }
    seat.battlefieldCards.push(chisel, creature)
    const seats = [seat]
    const outsideUpkeep = createState({ step: 'precombatMain' })
    expect(activateLandAbility(
      seats, outsideUpkeep, 1, chisel.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, [creature.id],
    ).ok).toBe(false)
    const turn = createState({ step: 'upkeep' })
    const activated = activateLandAbility(
      seats, turn, 1, chisel.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, [creature.id],
    )
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(seat.lifeTotal).toBe(44)
  })

  it('moves a flying keyword between two creatures with Phyrexian Splicer', () => {
    const seat = createSeat()
    const splicer = cardOnBattlefield('Phyrexian Splicer')
    const first = { id: 'splicer-first', ownerSeatId: 1, type_line: 'Creature — Bird',
      power: '1', toughness: '1', keywords: ['Flying'], rotation: 0 }
    const second = { id: 'splicer-second', ownerSeatId: 1, type_line: 'Creature — Bear',
      power: '2', toughness: '2', keywords: [], rotation: 0 }
    seat.battlefieldCards.push(splicer, first, second)
    const seats = [seat]
    const turn = createState()
    const args: any[] = [
      seats, turn, 1, splicer.id, 0, first.id,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      second.id,
    ]
    while (args.length < 26) args.push(undefined)
    args.push('flying')
    const activated = activateLandAbility(...args)
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(deriveCardCharacteristics(first, turn.continuousEffects, seats, turn).keywords)
      .not.toContain('Flying')
    expect(deriveCardCharacteristics(second, turn.continuousEffects, seats, turn).keywords)
      .toContain('Flying')
  })

  it('allows a creature with landwalk to be blocked when its controller has Staff of the Ages', () => {
    const attackerSeat = createSeat()
    const defenderSeat = createSeat(2)
    const attacker = { id: 'staff-attacker', ownerSeatId: 1, type_line: 'Creature — Bear',
      power: '2', toughness: '2', keywords: ['Swampwalk'] }
    const blocker = { id: 'staff-blocker', ownerSeatId: 2, type_line: 'Creature — Bear',
      power: '2', toughness: '2', keywords: [] }
    attackerSeat.battlefieldCards.push(attacker)
    defenderSeat.battlefieldCards.push(
      cardFromProfile('Forest', { id: 'staff-swamp', type_line: 'Basic Land — Swamp' }),
      blocker,
    )
    const seats = [attackerSeat, defenderSeat]
    const turn = createState()
    expect(canBlockAttacker(seats, turn, blocker, attacker, defenderSeat)).toBe(false)
    attackerSeat.battlefieldCards.push(cardOnBattlefield('Staff of the Ages'))
    expect(canBlockAttacker(seats, turn, blocker, attacker, defenderSeat)).toBe(true)
  })

  it('queues Panharmonicon entry triggers twice and suppresses creature-entry triggers with Torpor Orb', () => {
    const seat = createSeat()
    const drawArtifact = {
      id: 'entry-draw-artifact',
      name: 'Entry Draw Artifact',
      ownerSeatId: 1,
      type_line: 'Artifact',
      oracle_text: 'When this artifact enters, draw a card.',
    }
    const entered = { type: 'permanent-entered', cardId: drawArtifact.id, seatId: 1 }
    const doubledSeat = createSeat()
    doubledSeat.battlefieldCards.push(
      cardOnBattlefield('Panharmonicon'),
      { ...drawArtifact },
    )
    const doubledState = createState()
    const doubledDefinitions = getBattlefieldTriggeredAbilities(
      [doubledSeat], [entered], doubledState,
    )
    expect(queueTriggeredAbilities(
      [doubledSeat], doubledState, [entered], doubledDefinitions,
    )).toBe(2)

    const torporSeat = createSeat()
    torporSeat.battlefieldCards.push(
      cardOnBattlefield('Torpor Orb'),
      { ...drawArtifact, type_line: 'Creature Artifact — Construct' },
    )
    const torporState = createState()
    const creatureEntry = {
      ...entered,
      typeLine: 'Creature Artifact — Construct',
    }
    const torporDefinitions = getBattlefieldTriggeredAbilities(
      [torporSeat], [creatureEntry], torporState,
    )
    expect(queueTriggeredAbilities(
      [torporSeat], torporState, [creatureEntry], torporDefinitions,
    )).toBe(0)
  })

  it('lets Damping Engine’s affected player pay {2} or sacrifice a permanent after a spell is cast', () => {
    const engineController = createSeat(2)
    const affectedSeat = createSeat(1)
    const engine = cardOnBattlefield('Damping Engine', { ownerSeatId: 2 })
    engineController.battlefieldCards.push(engine)
    const affectedPermanent = { id: 'damping-permanent', ownerSeatId: 1, type_line: 'Artifact' }
    affectedSeat.battlefieldCards.push(
      affectedPermanent,
      { id: 'damping-extra-permanent', ownerSeatId: 1, type_line: 'Creature' },
    )
    const seats = [affectedSeat, engineController]
    const turn = createState()
    const castEvent = { type: 'spell-cast', cardId: 'damping-spell', seatId: 1 }
    const definitions = getBattlefieldTriggeredAbilities(seats, [castEvent], turn)
    expect(queueTriggeredAbilities(seats, turn, [castEvent], definitions)).toBe(1)
    expect(resolveTopOfStack(seats, turn)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    expect(turn.pendingKeywordChoice.decision.options.map((option: { value: string }) => option.value))
      .toEqual(['pay-two', 'sacrifice'])
    expect(resolvePendingKeywordChoice(seats, turn, 1, { value: 'pay-two' }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(affectedSeat.manaCounters.colorless).toBe(18)

    const sacrificeTurn = createState()
    affectedSeat.manaCounters.colorless = 0
    const sacrificeDefinitions = getBattlefieldTriggeredAbilities(
      seats, [castEvent], sacrificeTurn,
    )
    expect(queueTriggeredAbilities(
      seats, sacrificeTurn, [castEvent], sacrificeDefinitions,
    )).toBe(1)
    expect(resolveTopOfStack(seats, sacrificeTurn)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    expect(sacrificeTurn.pendingKeywordChoice.decision.type).toBe('chooseObjects')
    expect(resolvePendingKeywordChoice(
      seats, sacrificeTurn, 1, { values: [affectedPermanent.id] },
    ).ok).toBe(true)
    expect(affectedSeat.graveyardCards).toContain(affectedPermanent)
  })

  it('queues Damping Engine’s land-play trigger only while the player leads in permanents', () => {
    const affectedSeat = createSeat()
    const engineController = createSeat(2)
    engineController.battlefieldCards.push(cardOnBattlefield('Damping Engine', {
      ownerSeatId: 2,
    }))
    const land = cardFromProfile('Forest', { id: 'damping-land', ownerSeatId: 1 })
    affectedSeat.handCards.push(land)
    affectedSeat.battlefieldCards.push(
      { id: 'lead-permanent-one', ownerSeatId: 1, type_line: 'Artifact' },
      { id: 'lead-permanent-two', ownerSeatId: 1, type_line: 'Creature' },
    )
    const seats = [affectedSeat, engineController]
    const turn = createState()
    const played = playBasicLand(seats, turn, 1, land.id)
    expect(played.ok, played.error).toBe(true)
    const landEvent = { type: 'land-played', cardId: land.id, seatId: 1 }
    expect(queueTriggeredAbilities(
      seats,
      turn,
      [landEvent],
      getBattlefieldTriggeredAbilities(seats, [landEvent], turn),
    )).toBe(1)
    const tiedEvent = { type: 'spell-cast', cardId: 'tied-spell', seatId: 1 }
    engineController.battlefieldCards.push(
      { id: 'opponent-permanent-one', ownerSeatId: 2, type_line: 'Artifact' },
      { id: 'opponent-permanent-two', ownerSeatId: 2, type_line: 'Creature' },
      { id: 'opponent-permanent-three', ownerSeatId: 2, type_line: 'Land' },
    )
    expect(queueTriggeredAbilities(
      seats, createState(), [tiedEvent],
      getBattlefieldTriggeredAbilities(seats, [tiedEvent], createState()),
    )).toBe(0)
  })
})
