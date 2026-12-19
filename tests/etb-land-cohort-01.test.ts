import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { legacy } from './support/compiled'
import { isDealDamageInstruction } from '../shared/program-inspect.ts'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  playBasicLand,
  queueTriggeredAbilities,
  cycleCard,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  tapBasicLandForMana,
  applyReplacementEffects,
} from '../server/rules-engine.mjs'
import { advanceTurnWithCombat, declareAttacker } from '../server/combat-rules.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  getCardLandRulesDefinition,
} from '../server/card-rules.mjs'
import {
  deriveCardCharacteristics,
  getLandManaAbilityOptions,
  getLandManaOptions,
} from '../server/rules-characteristics.mjs'
import {
  getActivatedAbilityManaRestrictions,
  getManaPayment,
} from '../server/rules-mana.mjs'

function createLand(
  id: string,
  name: string,
  typeLine: string,
  producedMana: string[],
  oracleText: string,
  keywords: string[] = [],
  tokens: Array<Record<string, unknown>> = [],
  keywordCosts: Record<string, { generic?: number; life?: number }> = {},
): any {
  const card = {
    id,
    name,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    keywords,
    keywordCosts,
    produced_mana: producedMana,
    oracle_text: oracleText,
    card_faces: [],
    tokens,
    ownerSeatId: 1,
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createFixedColorExclusionLand(
  id: string,
  name: string,
  typeLine: string,
  fixedColor: string,
  excludedColor: string,
  usesThisLandWording = true,
) {
  const entryChoice = `As ${usesThisLandWording ? 'this land' : 'it'} enters, choose a color other than ${excludedColor}.`
  const entryText = usesThisLandWording
    ? `This land enters tapped.\n${entryChoice}`
    : `This land enters tapped. ${entryChoice}`
  return createLand(
    id,
    name,
    typeLine,
    ['B', 'G', 'R', 'U', 'W'],
    `${entryText}\n{T}: Add {${fixedColor}} or one mana of the chosen color.`,
  )
}

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    handCards: [] as ReturnType<typeof createLand>[],
    handCount: 0,
    mainDeck: [] as ReturnType<typeof createLand>[],
    deckCount: 0,
    battlefieldCards: [] as ReturnType<typeof createLand>[],
    battlefieldCount: 0,
    graveyardCards: [] as ReturnType<typeof createLand>[],
    graveyardCount: 0,
    exileCards: [] as ReturnType<typeof createLand>[],
    exileCount: 0,
  }))
}

function createTurnState(turnNumber = 1): any {
  return {
    turnNumber,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    pendingKeywordChoice: null,
    landPlayUsedThisTurn: false,
    landPlayedSeatIdsThisTurn: [] as number[],
    stack: [],
    continuousEffects: [],
  }
}

function putInHandAndPlay(
  seats: ReturnType<typeof createSeats>,
  state: ReturnType<typeof createTurnState>,
  card: ReturnType<typeof createLand>,
  choices: Record<string, unknown> = {},
) {
  seats[0].handCards.push(card)
  seats[0].handCount = seats[0].handCards.length
  return playBasicLand(seats, state, 1, card.id, choices)
}

function queueLandEntry(seats, state, card, entersTapped: boolean) {
  const event = {
    type: 'permanent-entered',
    cardId: card.id,
    seatId: 1,
    ownerSeatId: 1,
    name: card.name,
    typeLine: card.type_line,
    keywords: card.keywords,
    enteredTapped: entersTapped,
  }
  const abilities = getBattlefieldTriggeredAbilities(seats, [event], state)
  return queueTriggeredAbilities(seats, state, [event], abilities)
}

const dwarfToken = {
  name: 'Dwarf',
  scryfall_uri: 'https://api.scryfall.com/cards/cab5d0dd-8095-4410-8feb-8c13edfcb2e5',
  type_line: 'Token Creature — Dwarf',
  power: '1',
  toughness: '1',
  colors: ['R'],
}
const foodToken = {
  name: 'Food',
  scryfall_uri: 'https://api.scryfall.com/cards/965bef73-eb93-4512-91b4-bf2ce7d27d42',
  type_line: 'Token Artifact — Food',
  colors: [],
}

const landProfiles = [
  createLand('castle', 'Castle Garenbrig', 'Land', ['G'],
    'This land enters tapped unless you control a Forest.\n{T}: Add {G}.\n{2}{G}{G}, {T}: Add six {G}. Spend this mana only to cast creature spells or activate abilities of creatures.'),
  createLand('mine', 'Dwarven Mine', 'Land — Mountain', ['R'],
    '({T}: Add {R}.)\nThis land enters tapped unless you control three or more other Mountains.\nWhen this land enters untapped, create a 1/1 red Dwarf creature token.',
    [], [dwarfToken]),
  createLand('cabin', 'Gingerbread Cabin', 'Land — Forest', ['G'],
    '({T}: Add {G}.)\nThis land enters tapped unless you control three or more other Forests.\nWhen this land enters untapped, create a Food token. (It\'s an artifact with "{2}, {T}, Sacrifice this token: You gain 3 life.")',
    ['Food'], [foodToken]),
  createLand('grange', 'Idyllic Grange', 'Land — Plains', ['W'],
    '({T}: Add {W}.)\nThis land enters tapped unless you control three or more other Plains.\nWhen this land enters untapped, put a +1/+1 counter on target creature you control.'),
  createLand('sanctuary', 'Mystic Sanctuary', 'Land — Island', ['U'],
    '({T}: Add {U}.)\nThis land enters tapped unless you control three or more other Islands.\nWhen this land enters untapped, you may put target instant or sorcery card from your graveyard on top of your library.'),
  createLand('woodland', 'Shifting Woodland', 'Land', ['G'],
    'This land enters tapped unless you control a Forest.\n{T}: Add {G}.\nDelirium — {2}{G}{G}: This land becomes a copy of target permanent card in your graveyard until end of turn. Activate only if there are four or more card types among cards in your graveyard.',
    ['Delirium']),
  createLand('town', 'Starting Town', 'Land — Town', ['B', 'C', 'G', 'R', 'U', 'W'],
    'This land enters tapped unless it\'s your first, second, or third turn of the game.\n{T}: Add {C}.\n{T}, Pay 1 life: Add one mana of any color.'),
  createLand('temple', 'Temple of the Dragon Queen', 'Land', ['B', 'G', 'R', 'U', 'W'],
    'As this land enters, you may reveal a Dragon card from your hand. This land enters tapped unless you revealed a Dragon card this way or you control a Dragon.\nAs this land enters, choose a color.\n{T}: Add one mana of the chosen color.'),
  createLand('portal', 'Thran Portal', 'Land — Gate', [],
    'This land enters tapped unless you control two or fewer other lands.\nAs this land enters, choose a basic land type.\nThis land is the chosen type in addition to its other types.\nMana abilities of this land cost an additional 1 life to activate.'),
  createLand('cottage', "Witch's Cottage", 'Land — Swamp', ['B'],
    '({T}: Add {B}.)\nThis land enters tapped unless you control three or more other Swamps.\nWhen this land enters untapped, you may put target creature card from your graveyard on top of your library.'),
  createLand('coral', 'Coral Atoll', 'Land', ['C', 'U'],
    'This land enters tapped.\nWhen this land enters, sacrifice it unless you return an untapped Island you control to its owner\'s hand.\n{T}: Add {C}{U}.'),
  createLand('crosis', "Crosis's Catacombs", 'Land — Lair', ['B', 'C', 'U'],
    'When this land enters, sacrifice it unless you return a non-Lair land you control to its owner\'s hand.\n{T}: Add {U}, {B}, or {C}.'),
  createLand('darigaaz', "Darigaaz's Caldera", 'Land — Lair', ['B', 'G', 'R'],
    'When this land enters, sacrifice it unless you return a non-Lair land you control to its owner\'s hand.\n{T}: Add {B}, {R}, or {G}.'),
  createLand('dormant', 'Dormant Volcano', 'Land', ['C', 'R'],
    'This land enters tapped.\nWhen this land enters, sacrifice it unless you return an untapped Mountain you control to its owner\'s hand.\n{T}: Add {C}{R}.'),
  createLand('dromar', "Dromar's Cavern", 'Land — Lair', ['B', 'U', 'W'],
    'When this land enters, sacrifice it unless you return a non-Lair land you control to its owner\'s hand.\n{T}: Add {W}, {U}, or {B}.'),
  createLand('everglades', 'Everglades', 'Land', ['B', 'C'],
    'This land enters tapped.\nWhen this land enters, sacrifice it unless you return an untapped Swamp you control to its owner\'s hand.\n{T}: Add {C}{B}.'),
  createLand('jungle', 'Jungle Basin', 'Land', ['C', 'G'],
    'This land enters tapped.\nWhen this land enters, sacrifice it unless you return an untapped Forest you control to its owner\'s hand.\n{T}: Add {C}{G}.'),
  createLand('karoo', 'Karoo', 'Land', ['C', 'W'],
    'This land enters tapped.\nWhen this land enters, sacrifice it unless you return an untapped Plains you control to its owner\'s hand.\n{T}: Add {C}{W}.'),
  createLand('rith', "Rith's Grove", 'Land — Lair', ['G', 'R', 'W'],
    'When this land enters, sacrifice it unless you return a non-Lair land you control to its owner\'s hand.\n{T}: Add {R}, {G}, or {W}.'),
  createLand('treva', "Treva's Ruins", 'Land — Lair', ['B', 'U', 'W'],
    'When this land enters, sacrifice it unless you return a non-Lair land you control to its owner\'s hand.\n{T}: Add {W}, {U}, or {B}.'),
]

const etbDamageLandProfiles = ([
  ['Abraded Bluffs', ['R', 'W'], true, 'opponent'],
  ['Bristling Backwoods', ['R', 'G'], true, 'opponent'],
  ['Creosote Heath', ['G', 'W'], true, 'opponent'],
  ['Eroded Canyon', ['U', 'R'], true, 'opponent'],
  ['Festering Gulch', ['B', 'G'], true, 'opponent'],
  ['Forlorn Flats', ['W', 'B'], true, 'opponent'],
  ['Jagged Barrens', ['B', 'R'], true, 'opponent'],
  ['Lonely Arroyo', ['W', 'U'], true, 'opponent'],
  ['Lush Oasis', ['G', 'U'], true, 'opponent'],
  ['Soured Springs', ['U', 'B'], true, 'opponent'],
  ['Sunscorched Desert', ['C'], false, 'player or planeswalker'],
 ] as const).map(([name, colors, entersTapped, target], index) => {
    const manaOptions = colors.map((color) => `{${color}}`).join(' or ')
    const entryLine = entersTapped ? 'This land enters tapped.\n' : ''
    const oracleText = `${entryLine}When this land enters, it deals 1 damage to target ${target}.\n{T}: Add ${manaOptions}.`
    return createLand(
      `etb-damage-${index}`,
      name,
      'Land — Desert',
      [...colors],
      oracleText,
    )
  })

const plantToken = {
  name: 'Plant',
  scryfall_uri: 'manual:Plant',
  type_line: 'Token Creature — Plant',
  power: '0',
  toughness: '1',
  colors: ['G'],
}
const remainingEtbLandProfiles = [
  createLand('arid-archway', 'Arid Archway', 'Land — Desert', ['C'],
    'This land enters tapped.\nWhen this land enters, return a land you control to its owner\'s hand. If another Desert was returned this way, surveil 1. (Look at the top card of your library. You may put it into your graveyard.)\n{T}: Add {C}{C}.',
    ['Surveil']),
  createLand('rumble-arena', 'Rumble Arena', 'Land', ['B', 'C', 'G', 'R', 'U', 'W'],
    'Vigilance\nWhen this land enters, scry 1. (Look at the top card of your library. You may put it on the bottom.)\n{T}: Add {C}.\n{1}, {T}: Add one mana of any color.',
    ['Vigilance', 'Scry']),
  createLand('khalni-garden', 'Khalni Garden', 'Land', ['G'],
    'This land enters tapped.\nWhen this land enters, create a 0/1 green Plant creature token.\n{T}: Add {G}.',
    [], [plantToken]),
]

const landEntryPaymentProfiles = [
  createLand('archway-commons', 'Archway Commons', 'Land', ['B', 'G', 'R', 'U', 'W'],
    'This land enters tapped.\nWhen this land enters, sacrifice it unless you pay {1}.\n{T}: Add one mana of any color.'),
  createLand('command-bridge', 'Command Bridge', 'Land', ['B', 'G', 'R', 'U', 'W'],
    'This land enters tapped.\nWhen this land enters, sacrifice it unless you tap an untapped permanent you control.\n{T}: Add one mana of any color.'),
  createLand('gateway-plaza', 'Gateway Plaza', 'Land — Gate', ['B', 'G', 'R', 'U', 'W'],
    'This land enters tapped.\nWhen this land enters, sacrifice it unless you pay {1}.\n{T}: Add one mana of any color.'),
  createLand('public-thoroughfare', 'Public Thoroughfare', 'Land', ['B', 'G', 'R', 'U', 'W'],
    'This land enters tapped.\nWhen this land enters, sacrifice it unless you tap an untapped artifact or land you control.\n{T}: Add one mana of any color.'),
  createLand('rupture-spire', 'Rupture Spire', 'Land', ['B', 'G', 'R', 'U', 'W'],
    'This land enters tapped.\nWhen this land enters, sacrifice it unless you pay {1}.\n{T}: Add one mana of any color.'),
  createLand('transguild-promenade', 'Transguild Promenade', 'Land', ['B', 'G', 'R', 'U', 'W'],
    'This land enters tapped.\nWhen this land enters, sacrifice it unless you pay {1}.\n{T}: Add one mana of any color.'),
]

const anyColorChoiceLandProfiles = [
  createLand(
    'crossroads-village',
    'Crossroads Village',
    'Land — Town',
    ['W', 'U', 'B', 'R', 'G'],
    'This land enters tapped. As it enters, choose a color.\n{T}: Add one mana of the chosen color.',
  ),
  createLand(
    'mirage-mesa',
    'Mirage Mesa',
    'Land — Desert',
    ['W', 'U', 'B', 'R', 'G'],
    'This land enters tapped. As it enters, choose a color.\n{T}: Add one mana of the chosen color.',
  ),
  createLand(
    'night-market',
    'Night Market',
    'Land',
    ['W', 'U', 'B', 'R', 'G'],
    'This land enters tapped. As it enters, choose a color.\n{T}: Add one mana of the chosen color.\nCycling {3} ({3}, Discard this card: Draw a card.)',
    ['Cycling'],
    [],
    { Cycling: { generic: 3 } },
  ),
  createLand(
    'shimmerdrift-vale',
    'Shimmerdrift Vale',
    'Snow Land',
    ['W', 'U', 'B', 'R', 'G'],
    'This land enters tapped.\nAs this land enters, choose a color.\n{T}: Add one mana of the chosen color.',
  ),
  createLand(
    'sunken-citadel',
    'Sunken Citadel',
    'Land — Cave',
    ['W', 'U', 'B', 'R', 'G'],
    'This land enters tapped. As it enters, choose a color.\n{T}: Add one mana of the chosen color.\n{T}: Add two mana of the chosen color. Spend this mana only to activate abilities of land sources.',
  ),
  createLand(
    'uncharted-haven',
    'Uncharted Haven',
    'Land',
    ['W', 'U', 'B', 'R', 'G'],
    'This land enters tapped. As it enters, choose a color.\n{T}: Add one mana of the chosen color.',
  ),
  createLand(
    'valgavoths-lair',
    "Valgavoth's Lair",
    'Enchantment Land',
    ['W', 'U', 'B', 'R', 'G'],
    'Hexproof\nThis land enters tapped. As it enters, choose a color.\n{T}: Add one mana of the chosen color.',
    ['Hexproof'],
  ),
]

const fixedColorExclusionLandProfiles = [
  createFixedColorExclusionLand(
    'black-dragon-gate', 'Black Dragon Gate', 'Land — Gate', 'B', 'black',
  ),
  createFixedColorExclusionLand(
    'citadel-gate', 'Citadel Gate', 'Land — Gate', 'W', 'white',
  ),
  createFixedColorExclusionLand(
    'cliffgate', 'Cliffgate', 'Land — Gate', 'R', 'red',
  ),
  createFixedColorExclusionLand(
    'manor-gate', 'Manor Gate', 'Land — Gate', 'G', 'green',
  ),
  createFixedColorExclusionLand(
    'sea-gate', 'Sea Gate', 'Land — Gate', 'U', 'blue',
  ),
  createFixedColorExclusionLand(
    'thriving-bluff', 'Thriving Bluff', 'Land', 'R', 'red', false,
  ),
  createFixedColorExclusionLand(
    'thriving-grove', 'Thriving Grove', 'Land', 'G', 'green', false,
  ),
  createFixedColorExclusionLand(
    'thriving-heath', 'Thriving Heath', 'Land', 'W', 'white', false,
  ),
  createFixedColorExclusionLand(
    'thriving-isle', 'Thriving Isle', 'Land', 'U', 'blue', false,
  ),
  createFixedColorExclusionLand(
    'thriving-moor', 'Thriving Moor', 'Land', 'B', 'black', false,
  ),
]

describe('tapped-unless and bounce lands', () => {
  it('parses complete rules for all 20 lands in the cohort', () => {
    expect(landProfiles.filter((card) => !card.landRulesDefinition)
      .map((card) => card.name)).toEqual([])
    expect(landProfiles.find((card) => card.name === 'Shifting Woodland')
      ?.landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence',
      activationCondition: { type: 'graveyardCardTypes', minimum: 4 },
      instructions: [expect.objectContaining({ type: 'effectProgram' })],
    })
    expect(landProfiles.find((card) => card.name === 'Thran Portal')
      ?.landRulesDefinition).toMatchObject({
      chooseBasicLandTypeOnEntry: true,
      additionalManaAbilityLifeCost: 1,
    })
    expect(landProfiles.find((card) => card.name === 'Mystic Sanctuary')
      ?.landRulesDefinition?.triggeredAbility).toMatchObject({
      requiresUntappedSource: true,
      targetKind: 'graveyardCard',
      instructions: [{ type: 'effectProgram', targetFilter: 'instantOrSorcery', program: [expect.objectContaining({
        op: 'moveGraveyardCard', to: 'libraryTop', cardTypes: 'instantOrSorcery' })] }],
    })
    expect(landProfiles.find((card) => card.name === "Witch's Cottage")
      ?.landRulesDefinition?.triggeredAbility?.instructions[0])
      .toMatchObject({ type: 'effectProgram', targetFilter: 'creature', program: [expect.objectContaining({
        op: 'moveGraveyardCard', to: 'libraryTop', cardTypes: 'creature' })] })
  })

  it('evaluates subtype, land-count, and turn-based entry conditions', () => {
    const forest = createLand('forest', 'Forest', 'Basic Land — Forest', ['G'], '')
    const castle = landProfiles.find((card) => card.name === 'Castle Garenbrig')!
    const seats = createSeats()
    const state = createTurnState()
    seats[0].battlefieldCards.push(forest)
    expect(putInHandAndPlay(seats, state, castle).entersTapped).toBe(false)

    const town = landProfiles.find((card) => card.name === 'Starting Town')!
    const earlySeats = createSeats()
    expect(putInHandAndPlay(earlySeats, createTurnState(3), town).entersTapped).toBe(false)
    const lateSeats = createSeats()
    expect(putInHandAndPlay(lateSeats, createTurnState(4), town).entersTapped).toBe(true)
  })

  it('applies Dragon entry choices, chosen color, and Thran Portal type and life cost', () => {
    const temple = landProfiles.find((card) => card.name === 'Temple of the Dragon Queen')!
    const seats = createSeats()
    const state = createTurnState()
    const dragon = createLand('dragon', 'Dragon', 'Creature — Dragon', [], '')
    seats[0].battlefieldCards.push(dragon)
    expect(putInHandAndPlay(seats, state, temple, {
      revealCardId: null,
      chosenManaColor: 'red',
    }).entersTapped).toBe(false)
    const enteredTemple = seats[0].battlefieldCards.find((card) => card.id === temple.id)!
    expect(enteredTemple.chosenManaColor).toBe('red')
    expect(getLandManaAbilityOptions(enteredTemple, seats, state))
      .toContainEqual({ colors: ['red'] })

    const revealSeats = createSeats()
    const revealState = createTurnState()
    const revealer = { ...temple, id: 'temple-reveal' }
    const handDragon = createLand('hand-dragon', 'Hand Dragon', 'Creature — Dragon', [], '')
    revealSeats[0].handCards.push(handDragon)
    revealSeats[0].handCount = 1
    expect(putInHandAndPlay(revealSeats, revealState, revealer, {
      revealCardId: handDragon.id,
      chosenManaColor: 'blue',
    })).toMatchObject({ ok: true, entersTapped: false, revealedCardName: 'Hand Dragon' })

    const portal = landProfiles.find((card) => card.name === 'Thran Portal')!
    const portalSeats = createSeats()
    const portalState = createTurnState()
    expect(putInHandAndPlay(portalSeats, portalState, portal, {
      chosenBasicLandType: 'Forest',
    }).entersTapped).toBe(false)
    const enteredPortal = portalSeats[0].battlefieldCards.find((card) => card.id === portal.id)!
    expect(enteredPortal.type_line).toContain('Forest')
    const lifeCostOption = getLandManaAbilityOptions(enteredPortal, portalSeats, portalState)
      .findIndex((option) => option.colors[0] === 'green' && option.lifeCost === 1)
    expect(lifeCostOption).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(
      portalSeats, portalState, 1, portal.id, undefined, lifeCostOption,
    )).toMatchObject({ ok: true, manaColor: 'green', lifePaid: 1 })
    expect(portalSeats[0].lifeTotal).toBe(39)
  })

  it('keeps Castle Garenbrig mana restricted to creature spells and creature abilities', () => {
    const castle = landProfiles.find((card) => card.name === 'Castle Garenbrig')!
    const options = getLandManaAbilityOptions(castle, createSeats(), createTurnState())
    expect(options).toContainEqual(expect.objectContaining({
      colors: Array.from({ length: 6 }, () => 'green'),
      spellRestriction: 'creature',
    }))
  })

  it('creates Dwarf and Food tokens only when those lands enter untapped', () => {
    const mine = landProfiles.find((card) => card.name === 'Dwarven Mine')!
    const mineSeats = createSeats()
    const mineState = createTurnState()
    mineSeats[0].battlefieldCards.push(
      createLand('mountain-1', 'Mountain', 'Basic Land — Mountain', ['R'], ''),
      createLand('mountain-2', 'Mountain', 'Basic Land — Mountain', ['R'], ''),
      createLand('mountain-3', 'Mountain', 'Basic Land — Mountain', ['R'], ''),
    )
    expect(putInHandAndPlay(mineSeats, mineState, mine).entersTapped).toBe(false)
    expect(queueLandEntry(mineSeats, mineState, mine, false)).toBe(1)
    expect(resolveTopOfStack(mineSeats, mineState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(mineSeats[0].battlefieldCards.some((card) => card.name === 'Dwarf')).toBe(true)

    const cabin = landProfiles.find((card) => card.name === 'Gingerbread Cabin')!
    const cabinSeats = createSeats()
    const cabinState = createTurnState()
    cabinSeats[0].battlefieldCards.push(
      createLand('forest-1', 'Forest', 'Basic Land — Forest', ['G'], ''),
      createLand('forest-2', 'Forest', 'Basic Land — Forest', ['G'], ''),
      createLand('forest-3', 'Forest', 'Basic Land — Forest', ['G'], ''),
    )
    expect(putInHandAndPlay(cabinSeats, cabinState, cabin).entersTapped).toBe(false)
    expect(queueLandEntry(cabinSeats, cabinState, cabin, false)).toBe(1)
    expect(resolveTopOfStack(cabinSeats, cabinState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(cabinSeats[0].battlefieldCards.some((card) => card.name === 'Food')).toBe(true)

    const tappedSeats = createSeats()
    const tappedState = createTurnState()
    const tappedMine = { ...mine, id: 'tapped-mine' }
    expect(putInHandAndPlay(tappedSeats, tappedState, tappedMine).entersTapped).toBe(true)
    expect(queueLandEntry(tappedSeats, tappedState, tappedMine, true)).toBe(0)
    expect(tappedSeats[0].battlefieldCards.some((card) => card.name === 'Dwarf')).toBe(false)
  })

  it('compiles all 11 ETB damage lands and handles opponent and player-or-planeswalker targets', () => {
    expect(etbDamageLandProfiles.filter((card) => !card.landRulesDefinition)
      .map((card) => card.name)).toEqual([])
    expect(etbDamageLandProfiles.slice(0, 10).every((card) => {
      const trigger = card.landRulesDefinition?.triggeredAbility
      return card.landRulesDefinition?.entry?.kind === 'tapped'
        && trigger?.targetKind === 'player'
        && isDealDamageInstruction(trigger.instructions[0])
        && trigger.instructions[0].amount === 1
        && trigger.instructions[0].targetSeatId === 'targetSeat'
    })).toBe(true)
    expect(etbDamageLandProfiles[10].landRulesDefinition).toMatchObject({
      entry: { kind: 'untapped' },
      triggeredAbility: {
        targetKind: 'playerOrPlaneswalker',
        instructions: [legacy({ type: 'dealDamage', amount: 1, targetMode: 'playerOrPlaneswalker' })],
      },
    })

    for (const land of etbDamageLandProfiles.slice(0, 10)) {
      const seats = createSeats()
      const state = createTurnState()
      expect(putInHandAndPlay(seats, state, land)).toMatchObject({
        ok: true,
        entersTapped: true,
      })
      expect(queueLandEntry(seats, state, land, true)).toBe(1)
      expect(triggerTargetView(state)).toMatchObject({
        kind: 'triggerTarget',
        targetKind: 'player',
        candidateSeatIds: [2],
      })
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 2 }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[1].lifeTotal).toBe(39)
      expect(seats[0].lifeTotal).toBe(40)
    }

    const desert = etbDamageLandProfiles[10]
    const seats = createSeats()
    const state = createTurnState()
    const planeswalker = {
      ...createLand('target-walker', 'Target Walker', 'Planeswalker — Test', [], ''),
      loyalty: '3',
    }
    seats[1].battlefieldCards.push(planeswalker)
    expect(putInHandAndPlay(seats, state, desert)).toMatchObject({
      ok: true,
      entersTapped: false,
    })
    expect(queueLandEntry(seats, state, desert, false)).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'playerOrPlaneswalker',
      candidateSeatIds: [1, 2],
      candidateCards: [expect.objectContaining({ id: planeswalker.id })],
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: planeswalker.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(planeswalker.numberCounter).toBe(2)
    expect(seats[1].lifeTotal).toBe(40)

    const playerSeats = createSeats()
    const playerState = createTurnState()
    const playerTargetDesert = { ...desert, id: 'player-target-desert' }
    expect(putInHandAndPlay(playerSeats, playerState, playerTargetDesert).entersTapped)
      .toBe(false)
    expect(queueLandEntry(playerSeats, playerState, playerTargetDesert, false)).toBe(1)
    expect(resolvePendingKeywordChoice(
      playerSeats,
      playerState,
      1,
      { value: 2 },
    ).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, playerState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(playerSeats[1].lifeTotal).toBe(39)
  })

  it('resolves Arid Archway’s conditional Desert surveil trigger', () => {
    const arid = remainingEtbLandProfiles[0]
    expect(arid.landRulesDefinition).toMatchObject({
      entry: { kind: 'tapped' },
      triggeredAbility: {
        instructions: [expect.objectContaining({ type: 'effectProgram' })],
      },
    })

    const desertSeats = createSeats()
    const desertState = createTurnState()
    const otherDesert = createLand(
      'other-desert',
      'Other Desert',
      'Land — Desert',
      ['C'],
      '{T}: Add {C}.',
    )
    const aridSource = { ...arid, id: 'arid-with-desert' }
    desertSeats[0].battlefieldCards.push(otherDesert)
    desertSeats[0].mainDeck.push({ id: 'desert-top', name: 'Top Card', type_line: 'Sorcery' })
    expect(putInHandAndPlay(desertSeats, desertState, aridSource).entersTapped).toBe(true)
    expect(queueLandEntry(desertSeats, desertState, aridSource, true)).toBe(1)
    expect(resolveTopOfStack(desertSeats, desertState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(resolvePendingKeywordChoice(
      desertSeats,
      desertState,
      1,
      { values: [otherDesert.id] },
    ).ok).toBe(true)
    expect(desertSeats[0].handCards.map((card) => card.id)).toContain(otherDesert.id)
    expect(desertState.pendingInspectionSeatId).toBe(1)
    expect(resolveInspection(desertSeats[0], ['graveyard'], [0]).ok).toBe(true)
    expect(desertSeats[0].graveyardCards.map((card) => card.id)).toContain('desert-top')

    const nonDesertSeats = createSeats()
    const nonDesertState = createTurnState()
    const forest = createLand('return-forest', 'Forest', 'Basic Land — Forest', ['G'], '')
    const nonDesertSource = { ...arid, id: 'arid-with-forest' }
    nonDesertSeats[0].battlefieldCards.push(forest)
    expect(putInHandAndPlay(nonDesertSeats, nonDesertState, nonDesertSource).ok).toBe(true)
    expect(queueLandEntry(nonDesertSeats, nonDesertState, nonDesertSource, true)).toBe(1)
    expect(resolveTopOfStack(nonDesertSeats, nonDesertState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(resolvePendingKeywordChoice(
      nonDesertSeats,
      nonDesertState,
      1,
      { values: [forest.id] },
    ).ok).toBe(true)
    expect(nonDesertState.stack).toHaveLength(0)
    expect(nonDesertState.pendingInspectionSeatId).toBeUndefined()
    expect(nonDesertSeats[0].handCards.map((card) => card.id)).toContain(forest.id)

    const selfSeats = createSeats()
    const selfState = createTurnState()
    const selfSource = { ...arid, id: 'arid-returns-itself' }
    expect(putInHandAndPlay(selfSeats, selfState, selfSource).ok).toBe(true)
    expect(queueLandEntry(selfSeats, selfState, selfSource, true)).toBe(1)
    expect(resolveTopOfStack(selfSeats, selfState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    // Arid Archway is the only land, so it returns itself without a prompt.
    expect(selfState.pendingKeywordChoice ?? null).toBeNull()
    expect(selfSeats[0].handCards.map((card) => card.id)).toContain(selfSource.id)
    expect(selfState.pendingInspectionSeatId).toBeUndefined()
  })

  it('resolves Rumble Arena’s scry trigger and Khalni Garden’s verified Plant token', () => {
    const rumble = remainingEtbLandProfiles[1]
    expect(rumble.landRulesDefinition).toMatchObject({
      entry: { kind: 'untapped' },
      triggeredAbility: {
        instructions: [legacy({ type: 'scry', seatId: 'controller', count: 1 })],
      },
    })
    const rumbleSeats = createSeats()
    const rumbleState = createTurnState()
    rumbleSeats[0].handCards.push(rumble)
    rumbleSeats[0].mainDeck.push({ id: 'scry-top', name: 'Top Card', type_line: 'Sorcery' })
    expect(playBasicLand(rumbleSeats, rumbleState, 1, rumble.id).entersTapped).toBe(false)
    expect(queueLandEntry(rumbleSeats, rumbleState, rumble, false)).toBe(1)
    expect(resolveTopOfStack(rumbleSeats, rumbleState, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingInspectionChoice: true })
    expect(resolveInspection(rumbleSeats[0], ['bottom'], [0]).ok).toBe(true)

    const garden = remainingEtbLandProfiles[2]
    expect(garden.landRulesDefinition).toMatchObject({
      entry: { kind: 'tapped' },
      triggeredAbility: {
        instructions: [legacy({ type: 'createTokens', tokenName: 'Plant', count: 1 })],
      },
    })
    const gardenSeats = createSeats()
    const gardenState = createTurnState()
    expect(putInHandAndPlay(gardenSeats, gardenState, garden).entersTapped).toBe(true)
    expect(queueLandEntry(gardenSeats, gardenState, garden, true)).toBe(1)
    expect(resolveTopOfStack(gardenSeats, gardenState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(gardenSeats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Plant',
      type_line: 'Token Creature — Plant',
      power: '0',
      toughness: '1',
      colors: ['G'],
    }))
  })

  it('resolves eligible Mystic Sanctuary and Witch’s Cottage graveyard targets', () => {
    const cases = [
      {
        sourceName: 'Mystic Sanctuary',
        landSubtype: 'Island',
        targetType: 'Instant',
      },
      {
        sourceName: "Witch's Cottage",
        landSubtype: 'Swamp',
        targetType: 'Creature — Bear',
      },
    ] as const
    for (const [index, landCase] of cases.entries()) {
      const land = landProfiles.find((card) => card.name === landCase.sourceName)!
      const seats = createSeats()
      const state = createTurnState()
      seats[0].battlefieldCards.push(
        createLand(`${index}-1`, landCase.landSubtype, `Basic Land — ${landCase.landSubtype}`,
          [landCase.landSubtype === 'Island' ? 'U' : 'B'], ''),
        createLand(`${index}-2`, landCase.landSubtype, `Basic Land — ${landCase.landSubtype}`,
          [landCase.landSubtype === 'Island' ? 'U' : 'B'], ''),
        createLand(`${index}-3`, landCase.landSubtype, `Basic Land — ${landCase.landSubtype}`,
          [landCase.landSubtype === 'Island' ? 'U' : 'B'], ''),
      )
      const graveyardCard = {
        id: `${index}-graveyard-card`,
        name: 'Target card',
        type_line: landCase.targetType,
        ownerSeatId: 1,
      }
      seats[0].graveyardCards.push(graveyardCard)
      expect(putInHandAndPlay(seats, state, land).entersTapped).toBe(false)
      expect(queueLandEntry(seats, state, land, false)).toBe(1)
      expect(triggerTargetView(state)).toMatchObject({
        kind: 'triggerTarget',
        targetKind: 'graveyardCard',
        candidateCards: [expect.objectContaining({ id: graveyardCard.id })],
      })
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: graveyardCard.id }).ok)
        .toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].mainDeck).toContainEqual(graveyardCard)
    }
  })

  it('filters bounce-land choices and sacrifices the entering land when none qualify', () => {
    for (const [name, requiredSubtype] of [
      ['Coral Atoll', 'Island'],
      ['Dormant Volcano', 'Mountain'],
      ['Everglades', 'Swamp'],
      ['Jungle Basin', 'Forest'],
      ['Karoo', 'Plains'],
    ]) {
      const land = landProfiles.find((card) => card.name === name)!
      const bounce = JSON.stringify(land.landRulesDefinition?.triggeredAbility?.instructions[0])
      expect(bounce).toContain(`"subtype":"${requiredSubtype}"`)
      expect(bounce).toContain('"tapped":false')
    }
    for (const name of [
      "Crosis's Catacombs",
      "Darigaaz's Caldera",
      "Dromar's Cavern",
      "Rith's Grove",
      "Treva's Ruins",
    ]) {
      const land = landProfiles.find((card) => card.name === name)!
      expect(JSON.stringify(land.landRulesDefinition?.triggeredAbility?.instructions[0]))
        .toContain('"not":{"subtype":"Lair"}')
    }

    const coral = landProfiles.find((card) => card.name === 'Coral Atoll')!
    const island = createLand('island', 'Island', 'Basic Land — Island', ['U'], '')
    const seats = createSeats()
    const state = createTurnState()
    seats[0].battlefieldCards.push(island)
    expect(putInHandAndPlay(seats, state, coral).entersTapped).toBe(true)
    expect(queueLandEntry(seats, state, coral, true)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: island.id }).ok).toBe(true)
    expect(seats[0].battlefieldCards.map((card) => card.id)).toContain(coral.id)
    expect(seats[0].handCards.map((card) => card.id)).toContain(island.id)

    const noCandidateSeats = createSeats()
    const noCandidateState = createTurnState()
    const tappedIsland = { ...island, rotation: 90 }
    noCandidateSeats[0].battlefieldCards.push(tappedIsland)
    const secondCoral = { ...coral, id: 'coral-no-candidate' }
    expect(putInHandAndPlay(noCandidateSeats, noCandidateState, secondCoral).ok).toBe(true)
    expect(queueLandEntry(noCandidateSeats, noCandidateState, secondCoral, true)).toBe(1)
    expect(resolveTopOfStack(
      noCandidateSeats, noCandidateState, getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(noCandidateSeats[0].battlefieldCards.map((card) => card.id))
      .not.toContain(secondCoral.id)

    // Choosing no land sacrifices the entering land.
    const declineSeats = createSeats()
    const declineState = createTurnState()
    const keptIsland = { ...island, id: 'kept-island' }
    declineSeats[0].battlefieldCards.push(keptIsland)
    const thirdCoral = { ...coral, id: 'coral-decline' }
    expect(putInHandAndPlay(declineSeats, declineState, thirdCoral).ok).toBe(true)
    expect(queueLandEntry(declineSeats, declineState, thirdCoral, true)).toBe(1)
    expect(resolveTopOfStack(declineSeats, declineState, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(declineSeats, declineState, 1, { values: [] }).ok).toBe(true)
    expect(declineSeats[0].battlefieldCards.map((card) => card.id)).toEqual([keptIsland.id])
  })

  it('supports ETB sacrifice unless a generic mana payment or permanent tap is made', () => {
    expect(landEntryPaymentProfiles.map((card) => card.landRulesDefinition?.triggeredAbility))
      .toMatchObject([
        { instructions: [{ type: 'effectProgram', program: [{"do":"payCost","payer":"you","mana":{"generic":1},"prompt":"Pay {1} or sacrifice {source}.","payLabel":"Pay {1}","declineLabel":"Sacrifice it","then":[],"else":[{"op":"sacrifice","objects":{"source":true,"where":{"controller":"you"}}}]}] }] },
        { instructions: [{ type: 'effectProgram', program: [{"do":"chooseOption","chooser":"you","bind":"entryPayment","prompt":"Tap an untapped permanent you control, or sacrifice {source}.","from":{"cards":{"player":"you","zones":[{"zone":"battlefield","where":{"tapped":false,"flipped":false},"label":"Tap"}],"decline":"Sacrifice it"}}},{"do":"if","condition":{"bound":"entryPayment"},"then":[{"op":"tap","objects":{"binding":"entryPayment"}}],"else":[{"op":"sacrifice","objects":{"source":true,"where":{"controller":"you"}}}]}] }] },
        { instructions: [{ type: 'effectProgram', program: [{"do":"payCost","payer":"you","mana":{"generic":1},"prompt":"Pay {1} or sacrifice {source}.","payLabel":"Pay {1}","declineLabel":"Sacrifice it","then":[],"else":[{"op":"sacrifice","objects":{"source":true,"where":{"controller":"you"}}}]}] }] },
        { instructions: [{ type: 'effectProgram', program: [{"do":"chooseOption","chooser":"you","bind":"entryPayment","prompt":"Tap an untapped artifact or land you control, or sacrifice {source}.","from":{"cards":{"player":"you","zones":[{"zone":"battlefield","where":{"tapped":false,"flipped":false,"anyOf":[{"types":["Artifact"]},{"types":["Land"]}]},"label":"Tap"}],"decline":"Sacrifice it"}}},{"do":"if","condition":{"bound":"entryPayment"},"then":[{"op":"tap","objects":{"binding":"entryPayment"}}],"else":[{"op":"sacrifice","objects":{"source":true,"where":{"controller":"you"}}}]}] }] },
        { instructions: [{ type: 'effectProgram', program: [{"do":"payCost","payer":"you","mana":{"generic":1},"prompt":"Pay {1} or sacrifice {source}.","payLabel":"Pay {1}","declineLabel":"Sacrifice it","then":[],"else":[{"op":"sacrifice","objects":{"source":true,"where":{"controller":"you"}}}]}] }] },
        { instructions: [{ type: 'effectProgram', program: [{"do":"payCost","payer":"you","mana":{"generic":1},"prompt":"Pay {1} or sacrifice {source}.","payLabel":"Pay {1}","declineLabel":"Sacrifice it","then":[],"else":[{"op":"sacrifice","objects":{"source":true,"where":{"controller":"you"}}}]}] }] },
      ])

    for (const land of landEntryPaymentProfiles.filter((card) =>
      card.landRulesDefinition?.triggeredAbility?.instructions[0].program?.[0]?.do === 'payCost')) {
      const seats = createSeats()
      const state = createTurnState()
      seats[0].manaCounters.black = 1
      expect(putInHandAndPlay(seats, state, land).entersTapped).toBe(true)
      expect(queueLandEntry(seats, state, land, true)).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
        .toMatchObject({ ok: true, pendingKeywordChoice: true })
      expect(state.pendingKeywordChoice?.decision).toMatchObject({
        type: 'payCost',
        mana: { generic: 1 },
        canPay: true,
      })
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }).ok).toBe(true)
      expect(seats[0].manaCounters.black).toBe(0)
      expect(state.stack).toHaveLength(0)
      expect(seats[0].battlefieldCards.map((card) => card.id)).toContain(land.id)
    }

    const noManaSeats = createSeats()
    const noManaState = createTurnState()
    const archway = landEntryPaymentProfiles[0]
    expect(putInHandAndPlay(noManaSeats, noManaState, archway).entersTapped).toBe(true)
    expect(queueLandEntry(noManaSeats, noManaState, archway, true)).toBe(1)
    expect(resolveTopOfStack(noManaSeats, noManaState, getBattlefieldTriggeredAbilities)
      .pendingKeywordChoice).toBe(true)
    expect(noManaState.pendingKeywordChoice?.decision).toMatchObject({
      type: 'payCost',
      canPay: false,
    })
    expect(resolvePendingKeywordChoice(noManaSeats, noManaState, 1, { value: 'decline' }).ok)
      .toBe(true)
    expect(noManaState.stack).toHaveLength(0)
    expect(noManaSeats[0].battlefieldCards.map((card) => card.id)).not.toContain(archway.id)
    expect(noManaSeats[0].graveyardCards.map((card) => card.id)).toContain(archway.id)
  })

  it('requires Command Bridge to tap an untapped permanent it controls', () => {
    const seats = createSeats()
    const state = createTurnState()
    const bridge = landEntryPaymentProfiles[1]
    const creature = createLand('creature', 'Creature', 'Creature — Bird', [], '', [], [])
    const tappedLand = { ...createLand('tapped-land', 'Tapped Land', 'Land', ['G'], ''), rotation: 90 }
    const opponentLand = createLand('opponent-land', 'Opponent Land', 'Land', ['G'], '')
    seats[0].battlefieldCards.push(creature, tappedLand)
    seats[1].battlefieldCards.push(opponentLand)
    expect(putInHandAndPlay(seats, state, bridge).entersTapped).toBe(true)
    expect(queueLandEntry(seats, state, bridge, true)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      .pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options?.map((option) => option.value))
      .toEqual([creature.id, 'decline'])
    const tapped = resolvePendingKeywordChoice(seats, state, 1, { value: creature.id })
    expect(tapped.ok).toBe(true)
    expect(creature.rotation).toBe(90)
    expect(tapped.events).toContainEqual(expect.objectContaining({
      type: 'permanent-became-tapped',
      cardId: creature.id,
      seatId: 1,
    }))
    expect(state.stack).toHaveLength(0)
    expect(seats[0].battlefieldCards.map((card) => card.id)).toContain(bridge.id)
  })

  it('limits Public Thoroughfare to untapped artifacts or lands and revalidates choices', () => {
    const seats = createSeats()
    const state = createTurnState()
    const thoroughfare = landEntryPaymentProfiles[3]
    const artifact = createLand('artifact', 'Artifact', 'Artifact', [], '')
    const creature = createLand('creature', 'Creature', 'Creature — Bird', [], '')
    const tappedLand = { ...createLand('tapped-land', 'Tapped Land', 'Land', ['G'], ''), rotation: 90 }
    const opponentArtifact = createLand('opponent-artifact', 'Opponent Artifact', 'Artifact', [], '')
    seats[0].battlefieldCards.push(artifact, creature, tappedLand)
    seats[1].battlefieldCards.push(opponentArtifact)
    expect(putInHandAndPlay(seats, state, thoroughfare).entersTapped).toBe(true)
    expect(queueLandEntry(seats, state, thoroughfare, true)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      .pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options?.map((option) => option.value))
      .toEqual([artifact.id, 'decline'])

    // The artifact became tapped before the answer, so it cannot pay; nothing
    // else can, so the land is sacrificed.
    artifact.rotation = 90
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: artifact.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].battlefieldCards.map((card) => card.id)).not.toContain(thoroughfare.id)
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(thoroughfare.id)
  })

  it('sacrifices Command Bridge automatically when no untapped permanent is available', () => {
    const seats = createSeats()
    const state = createTurnState()
    const bridge = landEntryPaymentProfiles[1]
    expect(putInHandAndPlay(seats, state, bridge).entersTapped).toBe(true)
    expect(queueLandEntry(seats, state, bridge, true)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice).toBeNull()
    expect(seats[0].battlefieldCards.map((card) => card.id)).not.toContain(bridge.id)
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(bridge.id)
  })

  it('does not sacrifice an entry land that its trigger controller no longer controls', () => {
    const seats = createSeats()
    const state = createTurnState()
    const bridge = landEntryPaymentProfiles[1]
    expect(putInHandAndPlay(seats, state, bridge).entersTapped).toBe(true)
    expect(queueLandEntry(seats, state, bridge, true)).toBe(1)
    seats[0].battlefieldCards.splice(
      seats[0].battlefieldCards.findIndex((card) => card.id === bridge.id),
      1,
    )
    seats[1].battlefieldCards.push(bridge)

    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards.map((card) => card.id)).toContain(bridge.id)
    expect(seats[0].graveyardCards.map((card) => card.id)).not.toContain(bridge.id)
  })

  it('enforces Shifting Woodland delirium and graveyard target eligibility', () => {
    const woodland = landProfiles.find((card) => card.name === 'Shifting Woodland')!
    const seats = createSeats()
    const state = createTurnState()
    seats[0].battlefieldCards.push(woodland)
    const target: any = {
      id: 'graveyard-creature',
      name: 'Graveyard Creature',
      type_line: 'Creature — Beast',
      ownerSeatId: 1,
    }
    seats[0].graveyardCards.push(target)
    const missingTypes = activateLandAbility(seats, state, 1, woodland.id, 0, undefined)
    expect(missingTypes.ok).toBe(false)

    seats[0].graveyardCards.push(
      { id: 'instant', name: 'Instant', type_line: 'Instant', ownerSeatId: 1 },
      { id: 'artifact', name: 'Artifact', type_line: 'Artifact', ownerSeatId: 1 },
      { id: 'land', name: 'Land', type_line: 'Land', ownerSeatId: 1 },
    )
    seats[0].manaCounters.green = 2
    seats[0].manaCounters.colorless = 2
    const invalidTarget = activateLandAbility(seats, state, 1, woodland.id, 0, undefined)
    expect(invalidTarget.ok).toBe(false)
    const validTarget = activateLandAbility(
      seats, state, 1, woodland.id, 0, undefined, undefined, undefined, undefined, target.id,
    )
    expect(validTarget.ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(woodland, state.continuousEffects, seats, state).typeLine)
      .toContain('Creature — Beast')
  })
})

describe('any-color choice lands', () => {
  it('recognizes each selected-color land and its full mana profile', () => {
    expect(anyColorChoiceLandProfiles.filter((card) => !card.landRulesDefinition)
      .map((card) => card.name)).toEqual([])

    for (const card of anyColorChoiceLandProfiles) {
      expect(card.landRulesDefinition).toMatchObject({
        entry: { kind: 'tapped' },
        chooseColorOnEntry: true,
        manaProductionChosenColor: true,
      })
    }

    const sunkenCitadel = anyColorChoiceLandProfiles.find(
      (card) => card.name === 'Sunken Citadel',
    )!
    expect(sunkenCitadel.landRulesDefinition?.manaProductions)
      .toContainEqual(['W', 'W'])
    expect(sunkenCitadel.landRulesDefinition?.manaProductionSpellRestrictions)
      .toContain('land-source')
  })

  it('records the chosen color and limits each land to mana of that color', () => {
    for (const card of anyColorChoiceLandProfiles) {
      const seats = createSeats()
      const state = createTurnState()
      expect(putInHandAndPlay(seats, state, card, { chosenManaColor: 'blue' }))
        .toMatchObject({ ok: true, entersTapped: true })
      const enteredCard = seats[0].battlefieldCards.find((item) => item.id === card.id)!
      expect(enteredCard.chosenManaColor).toBe('blue')
      expect(getLandManaOptions(enteredCard, seats, state)).toEqual(['blue'])
      expect(getLandManaAbilityOptions(enteredCard, seats, state).every((option) =>
        option.colors.length > 0 && option.colors.every((color) => color === 'blue')))
        .toBe(true)
    }

    const vale = anyColorChoiceLandProfiles.find(
      (card) => card.name === 'Shimmerdrift Vale',
    )!
    const valeSeats = createSeats()
    const valeState = createTurnState()
    putInHandAndPlay(valeSeats, valeState, vale, { chosenManaColor: 'blue' })
    const enteredVale = valeSeats[0].battlefieldCards.find((item) => item.id === vale.id)!
    enteredVale.rotation = 0
    expect(tapBasicLandForMana(valeSeats, valeState, 1, vale.id))
      .toMatchObject({ ok: true, manaColor: 'blue' })
    expect(valeSeats[0].snowManaCounters.blue).toBe(1)
  })

  it('restricts Sunken Citadel’s two-mana ability to abilities of land sources', () => {
    const sunkenCitadel = anyColorChoiceLandProfiles.find(
      (card) => card.name === 'Sunken Citadel',
    )!
    const seats = createSeats()
    const state = createTurnState()
    putInHandAndPlay(seats, state, sunkenCitadel, { chosenManaColor: 'red' })
    const enteredCitadel = seats[0].battlefieldCards.find(
      (card) => card.id === sunkenCitadel.id,
    )!
    enteredCitadel.rotation = 0
    const restrictedOptionIndex = getLandManaAbilityOptions(enteredCitadel, seats, state)
      .findIndex((option) =>
        option.colors.length === 2
        && option.colors.every((color) => color === 'red')
        && option.spellRestriction === 'land-source')
    expect(restrictedOptionIndex).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(
      seats, state, 1, enteredCitadel.id, undefined, restrictedOptionIndex,
    )).toMatchObject({ ok: true })
    expect(seats[0].restrictedManaCounters['land-source'].red).toBe(2)
    expect(getManaPayment(seats[0], { generic: 1 })).toBeNull()

    const costedLand = createLand(
      'costed-land',
      'Costed Land',
      'Land',
      ['G'],
      '{2}, {T}: Add {G}.',
    )
    seats[0].battlefieldCards.push(costedLand)
    expect(tapBasicLandForMana(seats, state, 1, costedLand.id))
      .toMatchObject({ ok: true, manaColor: 'green' })
    expect(seats[0].restrictedManaCounters['land-source'].red).toBe(0)
    expect(seats[0].manaCounters.green).toBe(1)
  })

  it('keeps Night Market cycling and Valgavoth’s Lair hexproof supported', () => {
    const nightMarket = anyColorChoiceLandProfiles.find(
      (card) => card.name === 'Night Market',
    )!
    const seats = createSeats()
    const state = createTurnState()
    seats[0].handCards.push(nightMarket)
    seats[0].handCount = 1
    seats[0].manaCounters.colorless = 3
    expect(cycleCard(seats, state, 1, nightMarket.id, [], 'cycling').ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(0)
    expect(seats[0].manaCounters.colorless).toBe(0)

    const lair = anyColorChoiceLandProfiles.find(
      (card) => card.name === "Valgavoth's Lair",
    )!
    expect(deriveCardCharacteristics(lair, [], createSeats(), createTurnState()).keywords)
      .toContain('Hexproof')
  })
})

describe('fixed-color-exclusion choice lands', () => {
  it('recognizes the five Gate and five Thriving land variants', () => {
    expect(fixedColorExclusionLandProfiles.filter((card) => !card.landRulesDefinition)
      .map((card) => card.name)).toEqual([])

    for (const card of fixedColorExclusionLandProfiles) {
      expect(card.landRulesDefinition).toMatchObject({
        entry: { kind: 'tapped' },
        chooseColorOnEntry: true,
        manaProductionChosenColor: true,
        chooseColorExcluding: expect.any(String),
        manaProductionChosenColorFixedColor: expect.any(String),
      })
    }
  })

  it('rejects the excluded choice and preserves fixed plus chosen mana', () => {
    const colors = ['white', 'blue', 'black', 'red', 'green']
    for (const card of fixedColorExclusionLandProfiles) {
      const excludedColor = card.landRulesDefinition!.chooseColorExcluding as string
      const chosenColor = colors.find((color) => color !== excludedColor)!
      const invalidSeats = createSeats()
      const invalidState = createTurnState()
      invalidSeats[0].handCards.push(card)
      invalidSeats[0].handCount = 1
      expect(playBasicLand(invalidSeats, invalidState, 1, card.id, {
        chosenManaColor: excludedColor,
      }).ok).toBe(false)
      expect(invalidSeats[0].handCards).toContain(card)

      const seats = createSeats()
      const state = createTurnState()
      expect(putInHandAndPlay(seats, state, card, {
        chosenManaColor: chosenColor,
      })).toMatchObject({ ok: true, entersTapped: true })
      const enteredCard = seats[0].battlefieldCards.find((item) => item.id === card.id)!
      expect(enteredCard.chosenManaColor).toBe(chosenColor)
      expect(getLandManaOptions(enteredCard, seats, state).sort())
        .toEqual([excludedColor, chosenColor].sort())
      expect(getLandManaAbilityOptions(enteredCard, seats, state)
        .map((option) => option.colors[0]).sort())
        .toEqual([excludedColor, chosenColor].sort())
    }
  })
})

describe('creature-type choice lands', () => {
  const creatureTypeLandProfiles = [
    createLand(
      'cavern-of-souls',
      'Cavern of Souls',
      'Land',
      ['C', 'B', 'G', 'R', 'U', 'W'],
      'As this land enters, choose a creature type.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a creature spell of the chosen type, and that spell can\'t be countered.',
    ),
    createLand(
      'eclipsed-realms',
      'Eclipsed Realms',
      'Land',
      ['C', 'B', 'G', 'R', 'U', 'W'],
      'As this land enters, choose Elemental, Elf, Faerie, Giant, Goblin, Kithkin, Merfolk, or Treefolk.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a spell of the chosen type or activate an ability of a source of the chosen type.',
    ),
    createLand(
      'secluded-courtyard',
      'Secluded Courtyard',
      'Land',
      ['C', 'B', 'G', 'R', 'U', 'W'],
      'As this land enters, choose a creature type.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a creature spell of the chosen type or activate an ability of a creature source of the chosen type.',
    ),
    createLand(
      'unclaimed-territory',
      'Unclaimed Territory',
      'Land',
      ['C', 'B', 'G', 'R', 'U', 'W'],
      'As this land enters, choose a creature type.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a creature spell of the chosen type.',
    ),
  ]

  function playAndProduceRestrictedMana(name: string, type = 'Elf') {
    const land = creatureTypeLandProfiles.find((card) => card.name === name)!
    const seats = createSeats()
    const state = createTurnState()
    expect(putInHandAndPlay(seats, state, land, {
      chosenCreatureType: type,
    })).toMatchObject({ ok: true })
    const enteredLand = seats[0].battlefieldCards.find((card) => card.id === land.id)!
    const optionIndex = getLandManaAbilityOptions(enteredLand, seats, state)
      .findIndex((option) => option.colors[0] === 'green' && option.spellRestriction)
    expect(optionIndex).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, optionIndex).ok).toBe(true)
    return { seats, state, enteredLand }
  }

  function createTypeSpell(id: string, typeLine: string) {
    return {
      id,
      name: id,
      type_line: typeLine,
      mana_cost: '{G}',
      cmc: 1,
      colors: ['G'],
      keywords: [],
      keywordCosts: {},
      oracle_text: '',
      power: '1',
      toughness: '1',
      card_faces: [],
    }
  }

  it('parses entry choices and keeps each land’s selected-type restriction distinct', () => {
    expect(creatureTypeLandProfiles.map((card) => card.landRulesDefinition))
      .toMatchObject([
        { chooseCreatureTypeOnEntry: true },
        {
          chooseCreatureTypeOnEntry: true,
          chooseCreatureTypeOptions: [
            'Elemental', 'Elf', 'Faerie', 'Giant', 'Goblin', 'Kithkin', 'Merfolk', 'Treefolk',
          ],
        },
        { chooseCreatureTypeOnEntry: true },
        { chooseCreatureTypeOnEntry: true },
      ])

    const expectedRestrictions = new Map([
      ['Cavern of Souls', 'creature-spell-type-uncounterable:elf'],
      ['Eclipsed Realms', 'chosen-type:elf'],
      ['Secluded Courtyard', 'creature-type:elf'],
      ['Unclaimed Territory', 'creature-spell-type:elf'],
    ])
    for (const [name, restriction] of expectedRestrictions) {
      const { seats, enteredLand } = playAndProduceRestrictedMana(name, 'eLf')
      expect(enteredLand.chosenCreatureType).toBe(
        name === 'Eclipsed Realms' ? 'Elf' : 'eLf',
      )
      expect(seats[0].restrictedManaCounters[restriction].green).toBe(1)
    }
  })

  describe('reveal-to-avoid-tapped lands', () => {
    const primalBeyond = createLand(
      'primal-beyond',
      'Primal Beyond',
      'Land',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      'As this land enters, you may reveal an Elemental card from your hand. If you don\'t, this land enters tapped.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast an Elemental spell or activate an ability of an Elemental.',
    )
    const rusticClachan = {
      ...createLand(
        'rustic-clachan',
        'Rustic Clachan',
        'Land',
        ['W'],
        'As this land enters, you may reveal a Kithkin card from your hand. If you don\'t, this land enters tapped.\n{T}: Add {W}.\nReinforce 1—{1}{W} ({1}{W}, Discard this card: Put a +1/+1 counter on target creature.)',
        ['Reinforce'],
      ),
      keywordValues: { Reinforce: 1 },
    }

    it('parses both reveal conditions and Primal Beyond’s Elemental restriction', () => {
      expect(primalBeyond.landRulesDefinition).toMatchObject({
        entry: { kind: 'revealOrTapped', subtypes: ['Elemental'] },
      })
      expect(primalBeyond.landRulesDefinition?.manaProductionSpellRestrictions)
        .toContain('chosen-type:elemental')
      expect(rusticClachan.landRulesDefinition)
        .toMatchObject({ entry: { kind: 'revealOrTapped', subtypes: ['Kithkin'] } })
    })

    it('lets matching cards be revealed to have either land enter untapped', () => {
      for (const [land, subtype] of [
        [primalBeyond, 'Elemental'],
        [rusticClachan, 'Kithkin'],
      ] as const) {
        const seats = createSeats()
        const state = createTurnState()
        const handCard = createTypeSpell(`${land.name}-revealed`, `Creature — ${subtype}`)
        seats[0].handCards.push(handCard)
        seats[0].handCount = 1
        expect(putInHandAndPlay(seats, state, land, {
          revealCardId: handCard.id,
        })).toMatchObject({ ok: true, entersTapped: false, revealedCardName: handCard.name })
      }

      for (const land of [primalBeyond, rusticClachan]) {
        const seats = createSeats()
        const state = createTurnState()
        expect(putInHandAndPlay(seats, state, land, {
          revealCardId: null,
        })).toMatchObject({ ok: true, entersTapped: true })
      }
    })

    it('restricts Primal Beyond mana to Elemental spells and abilities', () => {
      const seats = createSeats()
      const state = createTurnState()
      seats[0].battlefieldCards.push({ ...primalBeyond, rotation: 0 })
      const elementalOptionIndex = getLandManaAbilityOptions(
        primalBeyond, seats, state,
      ).findIndex((option) => option.spellRestriction === 'chosen-type:elemental'
        && option.colors[0] === 'green')
      expect(elementalOptionIndex).toBeGreaterThanOrEqual(0)
      expect(tapBasicLandForMana(
        seats, state, 1, primalBeyond.id, undefined, elementalOptionIndex,
      ).ok).toBe(true)

      const elementalSpell = createTypeSpell('elemental-spell', 'Kindred Instant — Elemental')
      seats[0].handCards.push(elementalSpell)
      seats[0].handCount = 1
      expect(castSpell(
        seats,
        state,
        1,
        elementalSpell.id,
        { speed: 'instant', manaCost: { green: 1 }, instructions: [] },
      ).ok).toBe(true)

      const nextSeats = createSeats()
      const nextState = createTurnState()
      const nextLand = { ...primalBeyond, rotation: 0 }
      nextSeats[0].battlefieldCards.push(nextLand)
      const nextOptionIndex = getLandManaAbilityOptions(nextLand, nextSeats, nextState)
        .findIndex((option) => option.spellRestriction === 'chosen-type:elemental'
          && option.colors[0] === 'green')
      expect(tapBasicLandForMana(
        nextSeats, nextState, 1, nextLand.id, undefined, nextOptionIndex,
      ).ok).toBe(true)
      const nonElementalSpell = createTypeSpell('non-elemental-spell', 'Instant')
      nextSeats[0].handCards.push(nonElementalSpell)
      nextSeats[0].handCount = 1
      expect(castSpell(
        nextSeats,
        nextState,
        1,
        nonElementalSpell.id,
        { speed: 'instant', manaCost: { green: 1 }, instructions: [] },
      ).ok).toBe(false)

      const elementalSource = createTypeSpell('elemental-source', 'Creature — Elemental')
      const nonElementalSource = createTypeSpell('non-elemental-source', 'Creature — Elf')
      expect(getManaPayment(
        nextSeats[0],
        { generic: 1 },
        getActivatedAbilityManaRestrictions(
          elementalSource,
          deriveCardCharacteristics(elementalSource, [], nextSeats, nextState),
          nextSeats[0],
        ),
      )).not.toBeNull()
      expect(getManaPayment(
        nextSeats[0],
        { generic: 1 },
        getActivatedAbilityManaRestrictions(
          nonElementalSource,
          deriveCardCharacteristics(nonElementalSource, [], nextSeats, nextState),
          nextSeats[0],
        ),
      )).toBeNull()
    })

    it('activates Rustic Clachan’s Reinforce ability from hand', () => {
      const seats = createSeats()
      const state = createTurnState()
      const target: any = createTypeSpell('reinforce-target', 'Creature — Elf')
      seats[0].handCards.push(rusticClachan)
      seats[0].handCount = 1
      seats[0].battlefieldCards.push(target)
      seats[0].manaCounters.white = 1
      seats[0].manaCounters.colorless = 1

      expect(activateKeywordAbility(
        seats, state, 1, rusticClachan.id, 'reinforce', target.id,
      ).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(target.plusOneCounters).toBe(1)
      expect(seats[0].graveyardCards).toContain(rusticClachan)
    })
  })

  describe('basic-type and life entry-choice lands', () => {
    const multiversalPassage = createLand(
      'multiversal-passage',
      'Multiversal Passage',
      'Land',
      [],
      'As this land enters, choose a basic land type. Then you may pay 2 life. If you don\'t, it enters tapped.\nThis land is the chosen type.',
    )

    it('requires a basic type choice and supports paying life to enter untapped', () => {
      expect(multiversalPassage.landRulesDefinition).toMatchObject({
        entry: { kind: 'payLifeOrTapped', amount: 2 },
        chooseBasicLandTypeOnEntry: true,
      })

      const paidSeats = createSeats()
      const paidState = createTurnState()
      expect(putInHandAndPlay(paidSeats, paidState, multiversalPassage, {
        chosenBasicLandType: 'Island',
        payLifeForUntapped: true,
      })).toMatchObject({ ok: true, entersTapped: false, lifePaid: 2 })
      const paidLand = paidSeats[0].battlefieldCards[0]
      expect(paidLand.type_line).toBe('Land — Island')
      expect(paidLand.chosenBasicLandType).toBe('Island')
      expect(paidSeats[0].lifeTotal).toBe(38)

      const declinedSeats = createSeats()
      const declinedState = createTurnState()
      expect(putInHandAndPlay(declinedSeats, declinedState, multiversalPassage, {
        chosenBasicLandType: 'Swamp',
        payLifeForUntapped: false,
      })).toMatchObject({ ok: true, entersTapped: true })
      const declinedLand = declinedSeats[0].battlefieldCards[0]
      expect(declinedLand.type_line).toBe('Land — Swamp')
      expect(declinedSeats[0].lifeTotal).toBe(40)
    })
  })

  it('validates the fixed tribe list and rejects malformed creature-type choices', () => {
    const eclipsedRealms = creatureTypeLandProfiles.find(
      (card) => card.name === 'Eclipsed Realms',
    )!
    for (const chosenCreatureType of ['Zombie', '']) {
      const seats = createSeats()
      const state = createTurnState()
      seats[0].handCards.push(eclipsedRealms)
      seats[0].handCount = 1
      expect(playBasicLand(seats, state, 1, eclipsedRealms.id, {
        chosenCreatureType,
      }).ok).toBe(false)
    }
    const cavern = creatureTypeLandProfiles[0]
    const seats = createSeats()
    const state = createTurnState()
    seats[0].handCards.push(cavern)
    seats[0].handCount = 1
    expect(playBasicLand(seats, state, 1, cavern.id, {
      chosenCreatureType: 'Elf2',
    }).ok).toBe(false)
  })

  it('spends creature-only restricted mana on matching spells and makes Cavern spells uncounterable', () => {
    for (const name of ['Cavern of Souls', 'Unclaimed Territory']) {
      const { seats, state } = playAndProduceRestrictedMana(name)
      const mismatchedCreature = createTypeSpell(`${name}-Goblin`, 'Creature — Goblin Warrior')
      seats[0].handCards.push(mismatchedCreature)
      seats[0].handCount = 1
      expect(castSpell(
        seats,
        state,
        1,
        mismatchedCreature.id,
        getCardSpellDefinition(mismatchedCreature),
      ).ok).toBe(false)

      const matchingCreature = createTypeSpell(`${name}-Elf`, 'Creature — Elf Warrior')
      seats[0].handCards.push(matchingCreature)
      seats[0].handCount = 2
      const cast = castSpell(
        seats,
        state,
        1,
        matchingCreature.id,
        getCardSpellDefinition(matchingCreature),
      )
      expect(cast.ok, cast.error).toBe(true)
      if (name === 'Cavern of Souls') {
        expect(cast.stackObject.cardSnapshot.cantBeCountered).toBe(true)
      } else {
        expect(cast.stackObject.cardSnapshot.cantBeCountered).toBeUndefined()
      }
    }
  })

  it('keeps Cavern and Unclaimed Territory mana separately attributable', () => {
    const seats = createSeats()
    const state = createTurnState()
    for (const name of ['Cavern of Souls', 'Unclaimed Territory']) {
      const land = creatureTypeLandProfiles.find((card) => card.name === name)!
      const enteredLand = { ...land, chosenCreatureType: 'Elf' }
      seats[0].battlefieldCards.push(enteredLand)
      const optionIndex = getLandManaAbilityOptions(enteredLand, seats, state)
        .findIndex((option) => option.colors[0] === 'green' && option.spellRestriction)
      expect(optionIndex).toBeGreaterThanOrEqual(0)
      expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, optionIndex).ok).toBe(true)
    }

    expect(seats[0].restrictedManaCounters).toMatchObject({
      'creature-spell-type-uncounterable:elf': { green: 1 },
      'creature-spell-type:elf': { green: 1 },
    })
    const matchingCreature = createTypeSpell('Cavern-and-Territory-Elf', 'Creature — Elf Warrior')
    seats[0].handCards.push(matchingCreature)
    seats[0].handCount = 1
    const cast = castSpell(
      seats,
      state,
      1,
      matchingCreature.id,
      getCardSpellDefinition(matchingCreature),
    )

    expect(cast.ok, cast.error).toBe(true)
    expect(cast.stackObject.cardSnapshot.cantBeCountered).toBe(true)
    expect(seats[0].restrictedManaCounters['creature-spell-type-uncounterable:elf'].green)
      .toBe(0)
    expect(seats[0].restrictedManaCounters['creature-spell-type:elf'].green).toBe(1)
  })

  it('allows Eclipsed Realms to cast any spell of the chosen type', () => {
    const { seats, state } = playAndProduceRestrictedMana('Eclipsed Realms')
    const kindredElfSpell = createTypeSpell('kindred-elf-spell', 'Kindred Sorcery — Elf')
    seats[0].handCards.push(kindredElfSpell)
    seats[0].handCount = 1
    const cast = castSpell(seats, state, 1, kindredElfSpell.id, {
      speed: 'sorcery',
      manaCost: { green: 1 },
      instructions: [],
    })
    expect(cast.ok, cast.error).toBe(true)
  })

  it('allows activated abilities only from the matching source types', () => {
    for (const [name, sourceTypeLine, expectedAvailable] of [
      ['Cavern of Souls', 'Creature — Elf Warrior', false],
      ['Secluded Courtyard', 'Creature — Elf Warrior', true],
      ['Eclipsed Realms', 'Kindred Enchantment — Elf', true],
    ] as const) {
      const { seats, state } = playAndProduceRestrictedMana(name)
      const source = createTypeSpell(`${name}-source`, sourceTypeLine)
      const sourceCharacteristics = deriveCardCharacteristics(source, [], seats, state)
      const restrictions = getActivatedAbilityManaRestrictions(
        source,
        sourceCharacteristics,
        seats[0],
      )
      expect(getManaPayment(seats[0], { green: 1 }, restrictions) !== null)
        .toBe(expectedAvailable)
    }
  })
})
