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

describe('graveyard, library, and resource ETB lands', () => {
  it('exiles a targeted player’s graveyard with Bojuka Bog', () => {
    const land = createLand(
      'bojuka',
      'Bojuka Bog',
      'Land',
      ['B'],
      'This land enters tapped.\nWhen this land enters, exile all cards from target player\'s graveyard.\n{T}: Add {B}.',
    )
    const seats = createSeats()
    const state = createTurnState()
    const graveyardCard = createLand('grave-card', 'Grave Card', 'Creature — Test', [], '')
    seats[1].graveyardCards.push(graveyardCard)
    seats[1].graveyardCount = 1

    expect(land.landRulesDefinition?.triggeredAbility).toMatchObject({
      targetKind: 'player',
      instructions: [expect.objectContaining({ type: 'effectProgram', targetSeatId: 'targetSeat' })],
    })
    expect(putInHandAndPlay(seats, state, land).entersTapped).toBe(true)
    expect(queueLandEntry(seats, state, land, true)).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'player',
      candidateSeatIds: [1, 2],
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].graveyardCards).toHaveLength(0)
    expect(seats[1].exileCards.map((card) => card.id)).toContain(graveyardCard.id)
    expect(seats[1].graveyardCount).toBe(seats[1].graveyardCards.length)
    expect(seats[1].exileCount).toBe(seats[1].exileCards.length)
  })

  it('exiles up to three chosen graveyard cards and limits Pit of Offerings to their colors', () => {
    const land = createLand(
      'pit',
      'Pit of Offerings',
      'Land — Cave',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      'This land enters tapped.\nWhen this land enters, exile up to three target cards from graveyards.\n{T}: Add {C}.\n{T}: Add one mana of any of the exiled cards\' colors.',
    )
    const seats = createSeats()
    const state = createTurnState()
    const redCard = { ...createLand('red-card', 'Red Card', 'Sorcery', [], ''), colors: ['R'] }
    const blueCard = { ...createLand('blue-card', 'Blue Card', 'Instant', [], ''), colors: ['U'] }
    const greenCard = { ...createLand('green-card', 'Green Card', 'Creature', [], ''), colors: ['G'] }
    const whiteCard = { ...createLand('white-card', 'White Card', 'Enchantment', [], ''), colors: ['W'] }
    seats[0].graveyardCards.push(redCard, greenCard, whiteCard)
    seats[1].graveyardCards.push(blueCard)
    seats[0].graveyardCount = 3
    seats[1].graveyardCount = 1

    expect(land.landRulesDefinition?.triggeredAbility).toMatchObject({
      targetKind: 'graveyardCard',
      multipleTargets: true,
      instructions: [expect.objectContaining({ type: 'effectProgram', maxTargets: 3, program: [
        { op: 'mark', mark: 'targetedGraveyardCardsExiled', player: 'you' }] })],
    })
    expect(putInHandAndPlay(seats, state, land).entersTapped).toBe(true)
    expect(queueLandEntry(seats, state, land, true)).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTargets',
      targetKind: 'graveyardCard',
      maxTargets: 3,
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, {
      cardIds: [redCard.id, blueCard.id, greenCard.id, whiteCard.id],
    })).toMatchObject({ ok: false })
    expect(resolvePendingKeywordChoice(seats, state, 1, {
      cardIds: [redCard.id, blueCard.id],
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].exileCards.map((card) => card.id)).toContain(redCard.id)
    expect(seats[1].exileCards.map((card) => card.id)).toContain(blueCard.id)
    expect(seats[0].graveyardCount).toBe(seats[0].graveyardCards.length)
    expect(seats[1].graveyardCount).toBe(seats[1].graveyardCards.length)
    expect(seats[0].exileCount).toBe(seats[0].exileCards.length)
    expect(seats[1].exileCount).toBe(seats[1].exileCards.length)
    expect(seats[0].graveyardCards.map((card) => card.id))
      .toEqual(expect.arrayContaining([greenCard.id, whiteCard.id]))

    const battlefieldLand = seats[0].battlefieldCards.find((card) => card.id === land.id)!
    battlefieldLand.rotation = 0
    expect(getLandManaAbilityOptions(battlefieldLand, seats, state).map((option) => option.colors[0]))
      .toEqual(['colorless', 'blue', 'red'])
  })

  it('lets Fertile Thicket decline or reveal one basic land and bottom the rest in order', () => {
    const land = createLand(
      'fertile',
      'Fertile Thicket',
      'Land',
      ['G'],
      'This land enters tapped.\nWhen this land enters, you may look at the top five cards of your library. If you do, reveal up to one basic land card from among them, then put that card on top of your library and the rest on the bottom in any order.\n{T}: Add {G}.',
    )
    const seats = createSeats()
    const state = createTurnState()
    const cards = [
      createLand('other-four', 'Other Four', 'Instant', [], ''),
      createLand('other-three', 'Other Three', 'Artifact', [], ''),
      createLand('other-two', 'Other Two', 'Sorcery', [], ''),
      createLand('other-one', 'Other One', 'Creature', [], ''),
      createLand('basic-forest', 'Basic Forest', 'Basic Land — Forest', [], ''),
    ]
    seats[0].mainDeck.push(...cards)
    seats[0].deckCount = cards.length

    expect(land.landRulesDefinition?.triggeredAbility?.instructions)
      .toEqual([{ type: 'effectProgram', program: [{ do: 'may', chooser: 'you',
        prompt: 'You may look at the top 5 cards of your library.', yesLabel: 'Look at the top 5 cards', noLabel: 'Decline',
        then: [{ op: 'inspectLibrary', player: 'you', mode: 'fertileThicket', count: 5 }] }] }])
    expect(putInHandAndPlay(seats, state, land).entersTapped).toBe(true)
    expect(queueLandEntry(seats, state, land, true)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' })).toMatchObject({ ok: true })
    expect(seats[0].pendingInspection).toBe('fertileThicket')
    const result = resolveInspection(
      seats[0],
      ['top', 'bottom', 'bottom', 'bottom', 'bottom'],
      [0, 1, 2, 3, 4],
    )
    expect(result).toMatchObject({ ok: true, revealedCardNames: ['Basic Forest'] })
    expect(seats[0].mainDeck.at(-1)?.id).toBe('basic-forest')
    expect(seats[0].mainDeck.slice(0, 4).map((card) => card.id))
      .toEqual(['other-four', 'other-three', 'other-two', 'other-one'])

    const declineSeats = createSeats()
    const declineState = createTurnState()
    const declineLand = { ...land, id: 'fertile-decline' }
    declineSeats[0].mainDeck.push(...cards.map((card) => ({ ...card })))
    expect(putInHandAndPlay(declineSeats, declineState, declineLand).ok).toBe(true)
    expect(queueLandEntry(declineSeats, declineState, declineLand, true)).toBe(1)
    expect(resolveTopOfStack(declineSeats, declineState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(resolvePendingKeywordChoice(
      declineSeats,
      declineState,
      1,
      { value: 'no' },
    )).toMatchObject({ ok: true })
    expect(declineSeats[0].pendingInspection).toBeUndefined()
    expect(declineState.stack).toHaveLength(0)
  })

  it('returns a targeted creature from Mortuary Mire to its owner’s library top', () => {
    const land = createLand(
      'mortuary',
      'Mortuary Mire',
      'Land',
      ['B'],
      'This land enters tapped.\nWhen this land enters, you may put target creature card from your graveyard on top of your library.\n{T}: Add {B}.',
    )
    const seats = createSeats()
    const state = createTurnState()
    const creature = createLand('grave-creature', 'Grave Creature', 'Creature — Test', [], '')
    seats[0].graveyardCards.push(creature)
    seats[0].graveyardCount = 1

    expect(land.landRulesDefinition?.triggeredAbility).toMatchObject({
      targetKind: 'graveyardCard',
      instructions: [{ type: 'effectProgram', targetFilter: 'creature', program: [expect.objectContaining({
        op: 'moveGraveyardCard', to: 'libraryTop', cardTypes: 'creature' })] }],
    })
    expect(putInHandAndPlay(seats, state, land).entersTapped).toBe(true)
    expect(queueLandEntry(seats, state, land, true)).toBe(1)
    expect(triggerTargetView(state)?.candidateCards?.map((card) => card.id))
      .toEqual([creature.id])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].mainDeck.at(-1)?.id).toBe(creature.id)
    expect(seats[0].graveyardCards).toHaveLength(0)
  })

  it('adds and spends Aether Hub energy', () => {
    const land = createLand(
      'aether-hub',
      'Aether Hub',
      'Land',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      'When this land enters, you get {E} (an energy counter).\n{T}: Add {C}.\n{T}, Pay {E}: Add one mana of any color.',
    )
    const seats = createSeats()
    const state = createTurnState()

    expect(land.landRulesDefinition).toMatchObject({
      triggeredAbility: { instructions: [expect.objectContaining({ type: 'effectProgram', program: [expect.objectContaining({ op: 'addEnergy', amount: 1 })] })] },
      manaProductionEnergyCosts: [null, 1, 1, 1, 1, 1],
    })
    expect(putInHandAndPlay(seats, state, land).entersTapped).toBe(false)
    expect(queueLandEntry(seats, state, land, false)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].energyCounters).toBe(1)

    seats[0].battlefieldCards.find((card) => card.id === land.id)!.rotation = 0
    const redOption = getLandManaAbilityOptions(land, seats, state)
      .findIndex((option) => option.colors[0] === 'red')
    expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, redOption).ok).toBe(true)
    expect(seats[0].energyCounters).toBe(0)
    expect(seats[0].manaCounters.red).toBe(1)
    seats[0].battlefieldCards.find((card) => card.id === land.id)!.rotation = 0
    expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, redOption))
      .toMatchObject({ ok: false, error: expect.stringContaining('energy') })
  })

  it('adds a chosen color when Crumbling Vestige enters tapped', () => {
    const land = createLand(
      'crumbling-vestige',
      'Crumbling Vestige',
      'Land',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      'This land enters tapped.\nWhen this land enters tapped, add one mana of any color.\n{T}: Add {C}.',
    )
    const seats = createSeats()
    const state = createTurnState()

    expect(land.landRulesDefinition?.triggeredAbility).toMatchObject({
      requiresTappedSource: true,
      instructions: [expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([
        expect.objectContaining({ do: 'chooseOption', prompt: 'Choose a color for 1 mana.' })]) })],
    })
    const untappedSeats = createSeats()
    const untappedState = createTurnState()
    const untappedLand = createLand(
      'untapped-crumbling-vestige',
      'Crumbling Vestige',
      'Land',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      'This land enters tapped.\nWhen this land enters tapped, add one mana of any color.\n{T}: Add {C}.',
    )
    untappedSeats[0].battlefieldCards.push(untappedLand)
    expect(queueLandEntry(untappedSeats, untappedState, untappedLand, false)).toBe(0)
    expect(putInHandAndPlay(seats, state, land).entersTapped).toBe(true)
    expect(queueLandEntry(seats, state, land, true)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseOption', prompt: 'Choose a color for 1 mana.' },
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'blue' }).ok).toBe(true)
    expect(seats[0].manaCounters.blue).toBe(1)
  })

  it('resolves Sejiri Steppe protection and Skyline Cascade untap triggers', () => {
    const steppe = createLand(
      'sejiri-steppe',
      'Sejiri Steppe',
      'Land',
      ['W'],
      'This land enters tapped.\nWhen this land enters, target creature you control gains protection from the color of your choice until end of turn.\n{T}: Add {W}.',
      ['Protection from the color of your choice until end of turn'],
    )
    const steppeSeats = createSeats()
    const steppeState = createTurnState()
    const ownCreature = createLand('own-creature', 'Own Creature', 'Creature — Bear', [], '')
    ownCreature.power = '2'
    ownCreature.toughness = '2'
    const opposingCreature = createLand('opposing-creature', 'Opposing Creature', 'Creature — Bear', [], '')
    opposingCreature.power = '2'
    opposingCreature.toughness = '2'
    steppeSeats[0].battlefieldCards.push(ownCreature)
    steppeSeats[1].battlefieldCards.push(opposingCreature)

    expect(putInHandAndPlay(steppeSeats, steppeState, steppe).entersTapped).toBe(true)
    expect(queueLandEntry(steppeSeats, steppeState, steppe, true)).toBe(1)
    expect(triggerTargetView(steppeState)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'creature',
      candidateCards: [expect.objectContaining({ id: ownCreature.id })],
    })
    expect(resolvePendingKeywordChoice(steppeSeats, steppeState, 1, { value: ownCreature.id }).ok)
      .toBe(true)
    expect(resolveTopOfStack(steppeSeats, steppeState, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(steppeState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseOption', prompt: 'Choose a color for protection.' },
    })
    expect(resolvePendingKeywordChoice(steppeSeats, steppeState, 1, { value: 'red' }).ok).toBe(true)
    expect(deriveCardCharacteristics(ownCreature, steppeState.continuousEffects, steppeSeats, steppeState)
      .keywords).toContain('protection from red')

    const cascade = createLand(
      'skyline-cascade',
      'Skyline Cascade',
      'Land',
      ['U'],
      "This land enters tapped.\nWhen this land enters, target creature an opponent controls doesn't untap during its controller's next untap step.\n{T}: Add {U}.",
    )
    const cascadeSeats = createSeats()
    const cascadeState = createTurnState()
    const target = createLand('cascade-target', 'Cascade Target', 'Creature — Bear', [], '')
    target.power = '2'
    target.toughness = '2'
    target.rotation = 90
    cascadeSeats[1].battlefieldCards.push(target)
    expect(putInHandAndPlay(cascadeSeats, cascadeState, cascade).entersTapped).toBe(true)
    expect(queueLandEntry(cascadeSeats, cascadeState, cascade, true)).toBe(1)
    expect(triggerTargetView(cascadeState)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'creature',
      candidateCards: [expect.objectContaining({ id: target.id, seatId: 2 })],
    })
    expect(resolvePendingKeywordChoice(cascadeSeats, cascadeState, 1, { value: target.id }).ok)
      .toBe(true)
    expect(resolveTopOfStack(cascadeSeats, cascadeState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(target.doesNotUntapNextTurn).toBe(true)
    const nextTurn = advanceTurnWithCombat(cascadeSeats, cascadeState)
    expect(nextTurn.activeSeatId).toBe(2)
    expect(target.rotation).toBe(90)
    expect(target.doesNotUntapNextTurn).toBeUndefined()
  })

  it('makes Piranha Marsh cause targeted life loss without dealing damage', () => {
    const marsh = createLand(
      'piranha-marsh',
      'Piranha Marsh',
      'Land',
      ['B'],
      'This land enters tapped.\nWhen this land enters, target player loses 1 life.\n{T}: Add {B}.',
    )
    const seats = createSeats()
    const state = createTurnState()
    expect(putInHandAndPlay(seats, state, marsh).entersTapped).toBe(true)
    expect(queueLandEntry(seats, state, marsh, true)).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'player',
      candidateSeatIds: [1, 2],
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(39)
    expect(state.damagedSeatIdsThisTurn ?? []).toEqual([])
    expect(state.lifeLostSeatIdsThisTurn).toContain(2)
  })

  it('handles Glacial Chasm sacrifice, life-based cumulative upkeep, damage prevention, and attack restriction', () => {
    const chasm = createLand(
      'glacial-chasm',
      'Glacial Chasm',
      'Land',
      [],
      'Cumulative upkeep—Pay 2 life. (At the beginning of your upkeep, put an age counter on this permanent, then sacrifice it unless you pay its upkeep cost for each age counter on it.)\nWhen this land enters, sacrifice a land.\nCreatures you control can\'t attack.\nPrevent all damage that would be dealt to you.',
      ['Cumulative upkeep'],
      [],
      { 'Cumulative upkeep': { life: 2 } },
    )
    const seats = createSeats()
    const state = createTurnState()
    const otherLand = createLand('other-land', 'Other Land', 'Land', [], '')
    seats[0].battlefieldCards.push(otherLand)
    expect(chasm.landRulesDefinition).toMatchObject({
      triggeredAbility: {
        instructions: [{ type: 'effectProgram', program: [
          { do: 'chooseObjects', chooser: 'you', from: { controller: 'you', typeLineHas: 'Land' }, min: 1, max: 1,
            bind: 'sacrificed', prompt: 'Choose 1 land to sacrifice.' },
          { op: 'sacrifice', objects: { binding: 'sacrificed' } },
        ] }],
      },
      prohibitsControllerCreaturesAttacking: true,
      preventsAllDamageToController: true,
    })

    expect(putInHandAndPlay(seats, state, chasm).entersTapped).toBeFalsy()
    expect(queueLandEntry(seats, state, chasm, false)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseObjects', min: 1, max: 1 },
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { values: [otherLand.id] }).ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: otherLand.id }))

    const attacker = createLand('chasm-attacker', 'Attacker', 'Creature — Bear', [], '')
    attacker.power = '2'
    attacker.toughness = '2'
    seats[0].battlefieldCards.push(attacker)
    expect(declareAttacker(seats, {
      ...state,
      step: 'declareAttackers',
      prioritySeatId: 1,
    }, 1, attacker.id, 2)).toMatchObject({
      ok: false,
      error: 'Creatures you control cannot attack.',
    })
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      targetSeatId: 1,
      amount: 5,
    }).event.amount).toBe(0)

    const firstUpkeep = {
      type: 'upkeep-begins',
      seatId: 1,
      cardId: chasm.id,
    }
    const firstUpkeepAbilities = getBattlefieldTriggeredAbilities(seats, [firstUpkeep], state)
    expect(queueTriggeredAbilities(seats, state, [firstUpkeep], firstUpkeepAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseOption', prompt: 'Pay 2 life for Cumulative upkeep, or sacrifice this permanent.' },
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(38)
    expect(state.stack).toHaveLength(0)
  })

  it('sacrifices two lands for Lotus Field and retains its hexproof and bundled mana', () => {
    const lotusField = createLand(
      'lotus-field',
      'Lotus Field',
      'Land',
      ['W', 'U', 'B', 'R', 'G'],
      'Hexproof\nThis land enters tapped.\nWhen this land enters, sacrifice two lands.\n{T}: Add three mana of any one color.',
      ['Hexproof'],
    )
    const seats = createSeats()
    const state = createTurnState()
    const firstLand = createLand('lotus-land-1', 'First Land', 'Land', [], '')
    const secondLand = createLand('lotus-land-2', 'Second Land', 'Land', [], '')
    seats[0].battlefieldCards.push(firstLand, secondLand)
    expect(lotusField.landRulesDefinition?.triggeredAbility?.instructions)
      .toEqual([{ type: 'effectProgram', program: [
          { do: 'chooseObjects', chooser: 'you', from: { controller: 'you', typeLineHas: 'Land', canBeSacrificed: true }, min: 2, max: 2,
            bind: 'sacrificed', prompt: 'Choose 2 lands to sacrifice.' },
          { op: 'sacrifice', objects: { binding: 'sacrificed' } },
        ] }])
    expect(putInHandAndPlay(seats, state, lotusField).entersTapped).toBe(true)
    expect(queueLandEntry(seats, state, lotusField, true)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(seats, state, 1, {
      values: [firstLand.id, secondLand.id],
    }).ok).toBe(true)
    expect(seats[0].graveyardCards.map((card) => card.id))
      .toEqual(expect.arrayContaining([firstLand.id, secondLand.id]))
    expect(deriveCardCharacteristics(lotusField, [], seats, state).keywords).toContain('Hexproof')
    expect(getLandManaAbilityOptions(lotusField, seats, state).map((option) => option.colors))
      .toEqual([
        ['white', 'white', 'white'],
        ['blue', 'blue', 'blue'],
        ['black', 'black', 'black'],
        ['red', 'red', 'red'],
        ['green', 'green', 'green'],
      ])
  })
})

describe('land-name choice, limited-counter mana, and landfall lands', () => {
  it('lets Petrified Hamlet choose a local land name and grants only the named mana ability', () => {
    const hamlet = createLand(
      'petrified-hamlet',
      'Petrified Hamlet',
      'Land',
      ['C'],
      '{T}: Add {C}.\nWhen Petrified Hamlet enters, choose a land card name.\nActivated abilities of sources with the chosen name can\'t be activated unless they\'re mana abilities.\nLands with the chosen name have "{T}: Add {C}."',
    )
    const namedLand = createLand(
      'shifting-woodland',
      'Shifting Woodland',
      'Land',
      ['G'],
      'This land enters tapped unless you control a Forest.\n{T}: Add {G}.\nDelirium — {2}{G}{G}: This land becomes a copy of target permanent card in your graveyard until end of turn. Activate only if there are four or more card types among cards in your graveyard.',
      ['Delirium'],
    )
    const seats = createSeats()
    const state = createTurnState()
    seats[0].battlefieldCards.push(namedLand)

    expect(hamlet.landRulesDefinition).toMatchObject({
      prohibitsChosenNameNonManaAbilityActivation: true,
      grantsColorlessManaToChosenNameLands: true,
    })
    expect(putInHandAndPlay(seats, state, hamlet).ok).toBe(true)
    expect(queueLandEntry(seats, state, hamlet, false)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(
      seats,
      state,
      1,
      { value: 'Not a Land' },
      getBattlefieldTriggeredAbilities,
      () => null,
    )).toMatchObject({ ok: false, error: expect.stringContaining('local card catalog') })
    expect(resolvePendingKeywordChoice(
      seats,
      state,
      1,
      { value: 'Shifting Woodland' },
      getBattlefieldTriggeredAbilities,
      (name) => name === 'Shifting Woodland' ? name : null,
    ).ok).toBe(true)
    const enteredHamlet = seats[0].battlefieldCards.find((card) => card.id === hamlet.id)
    expect(enteredHamlet?.chosenLandName).toBe('Shifting Woodland')
    expect(getLandManaAbilityOptions(namedLand, seats, state))
      .toContainEqual(expect.objectContaining({ colors: ['colorless'] }))
    expect(activateLandAbility(seats, state, 1, namedLand.id, 0, undefined))
      .toMatchObject({
        ok: false,
        error: expect.stringContaining('cannot be activated'),
      })
    expect(tapBasicLandForMana(seats, state, 1, namedLand.id, undefined, 1))
      .toMatchObject({ ok: true, manaColor: 'colorless' })
  })

  it('supports Gemstone Mine mining counters through its final mana and sacrifice', () => {
    const mine = createLand(
      'gemstone-mine',
      'Gemstone Mine',
      'Land',
      ['B', 'G', 'R', 'U', 'W'],
      'Gemstone Mine enters the battlefield with three mining counters on it.\n{T}, Remove a mining counter from Gemstone Mine: Add one mana of any color. If there are no mining counters on Gemstone Mine, sacrifice Gemstone Mine.',
    )
    const seats = createSeats()
    const state = createTurnState()

    expect(mine.landRulesDefinition).toMatchObject({
      entry: { kind: 'untapped', miningCounters: 3 },
      manaProductionRemoveMiningCounters: [true, true, true, true, true],
      manaProductionSacrificeWhenNoMiningCounters: [true, true, true, true, true],
    })
    expect(putInHandAndPlay(seats, state, mine)).toMatchObject({ ok: true, entersTapped: false })
    const enteredMine = seats[0].battlefieldCards.find((card) => card.id === mine.id)
    expect(enteredMine?.miningCounters).toBe(3)
    for (let activation = 0; activation < 3; activation += 1) {
      if (enteredMine) enteredMine.rotation = 0
      const result = tapBasicLandForMana(seats, state, 1, mine.id, undefined, 0)
      expect(result).toMatchObject({ ok: true, manaColor: 'white' })
      expect(enteredMine?.miningCounters).toBe(activation === 2 ? undefined : 2 - activation)
    }
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: mine.id }))
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: mine.id }))
    expect(seats[0].manaCounters.white).toBe(3)
  })

  it('supports Tendo Ice Bridge charge-counter mana without sacrificing the land', () => {
    const bridge = createLand(
      'tendo-ice-bridge',
      'Tendo Ice Bridge',
      'Land',
      ['C', 'B', 'G', 'R', 'U', 'W'],
      'Tendo Ice Bridge enters the battlefield with a charge counter on it.\n{T}: Add {C}.\n{T}, Remove a charge counter from Tendo Ice Bridge: Add one mana of any color.',
    )
    const seats = createSeats()
    const state = createTurnState()

    expect(bridge.landRulesDefinition).toMatchObject({
      entry: { kind: 'untapped', chargeCounters: 1 },
    })
    expect(putInHandAndPlay(seats, state, bridge)).toMatchObject({ ok: true, entersTapped: false })
    const enteredBridge = seats[0].battlefieldCards.find((card) => card.id === bridge.id)
    expect(enteredBridge?.chargeCounters).toBe(1)
    expect(tapBasicLandForMana(seats, state, 1, bridge.id, undefined, 1))
      .toMatchObject({ ok: true, manaColor: 'white' })
    expect(enteredBridge?.chargeCounters).toBe(0)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: bridge.id }))
    if (enteredBridge) enteredBridge.rotation = 0
    expect(tapBasicLandForMana(seats, state, 1, bridge.id, undefined, 0))
      .toMatchObject({ ok: true, manaColor: 'colorless' })
  })

  it('checks Field of the Dead land-name threshold at trigger and resolution', () => {
    const zombieToken = {
      name: 'Zombie',
      type_line: 'Token Creature — Zombie',
      power: '2',
      toughness: '2',
      colors: ['B'],
      scryfall_uri: 'local://zombie-token',
    }
    const createField = (id: string) => createLand(
      id,
      'Field of the Dead',
      'Land',
      ['C'],
      '{T}: Add {C}.\nWhenever Field of the Dead or another land you control enters, if you control seven or more lands with different names, create a 2/2 black Zombie creature token.',
      [],
      [zombieToken],
    )
    const makeSeatsWithSixOtherLands = () => {
      const seats = createSeats()
      for (let index = 0; index < 6; index += 1) {
        seats[0].battlefieldCards.push(createLand(
          `distinct-land-${index}`,
          `Distinct Land ${index}`,
          'Land',
          [],
          '',
        ))
      }
      return seats
    }

    const belowThresholdSeats = makeSeatsWithSixOtherLands()
    const belowThresholdState = createTurnState()
    const belowThresholdField = createField('field-of-the-dead-below-threshold')
    belowThresholdSeats[0].battlefieldCards.pop()
    expect(putInHandAndPlay(belowThresholdSeats, belowThresholdState, belowThresholdField).ok)
      .toBe(true)
    expect(queueLandEntry(belowThresholdSeats, belowThresholdState, belowThresholdField, false))
      .toBe(0)

    const successfulSeats = makeSeatsWithSixOtherLands()
    const successfulState = createTurnState()
    const field = createField('field-of-the-dead')
    expect(putInHandAndPlay(successfulSeats, successfulState, field).ok).toBe(true)
    expect(queueLandEntry(successfulSeats, successfulState, field, false)).toBe(1)
    expect(resolveTopOfStack(successfulSeats, successfulState, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true })
    expect(successfulSeats[0].battlefieldCards)
      .toContainEqual(expect.objectContaining({ name: 'Zombie', power: '2', toughness: '2' }))

    const recheckSeats = makeSeatsWithSixOtherLands()
    const recheckState = createTurnState()
    const recheckField = createField('field-of-the-dead-recheck')
    expect(putInHandAndPlay(recheckSeats, recheckState, recheckField).ok).toBe(true)
    expect(queueLandEntry(recheckSeats, recheckState, recheckField, false)).toBe(1)
    recheckSeats[0].battlefieldCards.splice(0, 1)
    expect(resolveTopOfStack(recheckSeats, recheckState, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true })
    expect(recheckSeats[0].battlefieldCards).not.toContainEqual(
      expect.objectContaining({ name: 'Zombie' }),
    )
  })

  it('lets Roiling Canopy target a controlled creature after five other Forests enter', () => {
    const canopy = createLand(
      'roiling-canopy',
      'Roiling Canopy',
      'Land — Forest',
      ['G'],
      '{T}: Add {G}.\nWhenever a Forest you control enters, if you control at least five other Forests, target creature you control gets +3/+3 until end of turn.',
    )
    const seats = createSeats()
    const state = createTurnState()
    seats[0].battlefieldCards.push(canopy)
    for (let index = 0; index < 4; index += 1) {
      seats[0].battlefieldCards.push(createLand(
        `forest-${index}`,
        `Forest ${index}`,
        'Land — Forest',
        ['G'],
        '',
      ))
    }
    const target = {
      ...createLand('canopy-target', 'Canopy Target', 'Creature — Bear', [], ''),
      power: '2',
      toughness: '2',
    }
    const opposingCreature = {
      ...createLand('opposing-target', 'Opposing Target', 'Creature — Bear', [], ''),
      power: '2',
      toughness: '2',
    }
    seats[0].battlefieldCards.push(target)
    seats[1].battlefieldCards.push(opposingCreature)
    const entrant = createLand('forest-entrant', 'Forest Entrant', 'Land — Forest', ['G'], '')
    seats[0].battlefieldCards.push(entrant)
    const event = {
      type: 'permanent-entered',
      cardId: entrant.id,
      seatId: 1,
      ownerSeatId: 1,
      name: entrant.name,
      typeLine: entrant.type_line,
      keywords: [],
      enteredTapped: false,
    }
    const abilities = getBattlefieldTriggeredAbilities(seats, [event], state)

    expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'creature',
    })
    expect(triggerTargetView(state)?.candidateCards)
      .toContainEqual(expect.objectContaining({ id: target.id }))
    expect(triggerTargetView(state)?.candidateCards)
      .not.toContainEqual(expect.objectContaining({ id: opposingCreature.id }))
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state))
      .toMatchObject({ power: 5, toughness: 5 })
  })

  it('lets Valakut damage a player after five other Mountains enter', () => {
    const valakut = createLand(
      'valakut',
      'Valakut, the Molten Pinnacle',
      'Land — Mountain',
      ['R'],
      '{T}: Add {R}.\nWhenever a Mountain you control enters, if you control at least five other Mountains, you may have Valakut, the Molten Pinnacle deal 3 damage to any target.',
    )
    const seats = createSeats()
    const state = createTurnState()
    seats[0].battlefieldCards.push(valakut)
    for (let index = 0; index < 4; index += 1) {
      seats[0].battlefieldCards.push(createLand(
        `mountain-${index}`,
        `Mountain ${index}`,
        'Land — Mountain',
        ['R'],
        '',
      ))
    }
    const entrant = createLand('mountain-entrant', 'Mountain Entrant', 'Land — Mountain', ['R'], '')
    seats[0].battlefieldCards.push(entrant)
    const planeswalker = createLand(
      'target-planeswalker',
      'Target Planeswalker',
      'Planeswalker — Jace',
      [],
      '',
    )
    const battle = createLand('target-battle', 'Target Battle', 'Battle — Siege', [], '')
    seats[1].battlefieldCards.push(planeswalker, battle)
    const event = {
      type: 'permanent-entered',
      cardId: entrant.id,
      seatId: 1,
      ownerSeatId: 1,
      name: entrant.name,
      typeLine: entrant.type_line,
      keywords: [],
      enteredTapped: false,
    }
    const abilities = getBattlefieldTriggeredAbilities(seats, [event], state)

    expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'anyDamageTarget',
      candidateSeatIds: [1, 2],
    })
    expect(triggerTargetView(state)?.candidateCards)
      .toContainEqual(expect.objectContaining({ id: planeswalker.id }))
    // RV36S: a battle is a legal "any target" (115.4).
    expect(triggerTargetView(state)?.candidateCards)
      .toContainEqual(expect.objectContaining({ id: battle.id }))
    expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(37)

    const optionalEntrant = createLand(
      'mountain-entrant-optional',
      'Optional Mountain Entrant',
      'Land — Mountain',
      ['R'],
      '',
    )
    seats[0].battlefieldCards.push(optionalEntrant)
    const optionalEvent = {
      ...event,
      cardId: optionalEntrant.id,
      name: optionalEntrant.name,
    }
    const optionalAbilities = getBattlefieldTriggeredAbilities(seats, [optionalEvent], state)
    expect(queueTriggeredAbilities(seats, state, [optionalEvent], optionalAbilities)).toBe(1)
    expect(triggerTargetView(state)?.optionalSelection).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'decline' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(37)
  })
})

describe('final ETB land cohort', () => {
  it('returns a creature card from the graveyard with Emeria after seven Plains', () => {
    const emeria = createLand(
      'emeria',
      'Emeria, the Sky Ruin',
      'Land',
      ['W'],
      'This land enters tapped.\nAt the beginning of your upkeep, if you control seven or more Plains, you may return target creature card from your graveyard to the battlefield.\n{T}: Add {W}.',
    )
    const seats = createSeats()
    const state = createTurnState()
    seats[0].battlefieldCards.push(emeria)
    for (let index = 0; index < 6; index += 1) {
      seats[0].battlefieldCards.push(createLand(
        `plains-${index}`,
        `Plains ${index}`,
        'Basic Land — Plains',
        ['W'],
        '',
      ))
    }
    const upkeep = { type: 'upkeep-begins', cardId: emeria.id, seatId: 1 }
    expect(queueTriggeredAbilities(
      seats,
      state,
      [upkeep],
      getBattlefieldTriggeredAbilities(seats, [upkeep], state),
    )).toBe(0)

    seats[0].battlefieldCards.push(createLand(
      'plains-6',
      'Plains 6',
      'Basic Land — Plains',
      ['W'],
      '',
    ))
    const creature = createLand(
      'graveyard-creature',
      'Graveyard Creature',
      'Creature — Human',
      [],
      '',
    )
    creature.power = '2'
    creature.toughness = '2'
    seats[0].graveyardCards.push(creature)
    expect(queueTriggeredAbilities(
      seats,
      state,
      [upkeep],
      getBattlefieldTriggeredAbilities(seats, [upkeep], state),
    )).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'graveyardCreature',
      candidateCards: [expect.objectContaining({ id: creature.id })],
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].graveyardCards).not.toContainEqual(expect.objectContaining({ id: creature.id }))
    expect(seats[0].battlefieldCards).toContainEqual(
      expect.objectContaining({ id: creature.id, enteredTurnNumber: state.turnNumber }),
    )
  })

  it('restricts Base Camp mana to the listed creature types and their abilities', () => {
    const camp = createLand(
      'base-camp',
      'Base Camp',
      'Land',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      'This land enters tapped.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a Cleric, Rogue, Warrior, or Wizard spell or to activate an ability of a Cleric, Rogue, Warrior, or Wizard.',
    )
    const seats = createSeats()
    const state = createTurnState()
    expect(putInHandAndPlay(seats, state, camp).entersTapped).toBe(true)
    const enteredCamp = seats[0].battlefieldCards.find((card) => card.id === camp.id)!
    enteredCamp.rotation = 0
    const restrictedOption = getLandManaAbilityOptions(enteredCamp, seats, state)
      .findIndex((option) => option.spellRestriction === 'cleric-rogue-warrior-wizard'
        && option.colors[0] === 'blue')
    expect(restrictedOption).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(seats, state, 1, camp.id, undefined, restrictedOption))
      .toMatchObject({ ok: true })
    expect(getManaPayment(
      seats[0],
      { blue: 1 },
      'cleric-rogue-warrior-wizard',
    )).not.toBeNull()
    expect(getManaPayment(seats[0], { blue: 1 }, 'artifact')).toBeNull()

    const wizard = createLand('wizard', 'Wizard', 'Creature — Human Wizard', [], '')
    const artifact = createLand('artifact', 'Artifact', 'Artifact', [], '')
    expect(getActivatedAbilityManaRestrictions(
      wizard,
      deriveCardCharacteristics(wizard, [], seats, state),
      seats[0],
    )).toContain('cleric-rogue-warrior-wizard')
    expect(getActivatedAbilityManaRestrictions(
      artifact,
      deriveCardCharacteristics(artifact, [], seats, state),
      seats[0],
    )).toContain('artifact')
  })

  it('enters Power Depot tapped with its Modular counter and restricts mana to artifacts', () => {
    const depotCard = createLand(
        'power-depot',
        'Power Depot',
        'Artifact Land',
        ['B', 'C', 'G', 'R', 'U', 'W'],
        'This land enters tapped.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast artifact spells or activate abilities of artifacts.\nModular 1',
        ['Modular'],
      )
    const depot = {
      ...depotCard,
      keywordValues: { Modular: 1 },
      landRulesDefinition: getCardLandRulesDefinition({
        ...depotCard,
        keywordValues: { Modular: 1 },
      }),
    }
    const seats = createSeats()
    const state = createTurnState()
    expect(putInHandAndPlay(seats, state, depot)).toMatchObject({
      ok: true,
      entersTapped: true,
    })
    const enteredDepot = seats[0].battlefieldCards.find((card) => card.id === depot.id)!
    expect(enteredDepot).toMatchObject({ plusOneCounters: 1, showPlusOneCounters: true })
    enteredDepot.rotation = 0
    const restrictedOption = getLandManaAbilityOptions(enteredDepot, seats, state)
      .findIndex((option) => option.spellRestriction === 'artifact')
    expect(restrictedOption).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(seats, state, 1, depot.id, undefined, restrictedOption))
      .toMatchObject({ ok: true })
    expect(getManaPayment(seats[0], { white: 1 }, 'artifact')).not.toBeNull()
    expect(getManaPayment(seats[0], { white: 1 }, 'creature')).toBeNull()
  })

  it('enforces Keldon Megaliths Hellbent and accepts a Battle target (115.4)', () => {
    const megaliths = createLand(
      'keldon-megaliths',
      'Keldon Megaliths',
      'Land',
      ['R'],
      'This land enters tapped.\n{T}: Add {R}.\nHellbent — {1}{R}, {T}: This land deals 1 damage to any target. Activate only if you have no cards in hand.',
      ['Hellbent'],
    )
    const seats = createSeats()
    const state = createTurnState()
    megaliths.rotation = 0
    seats[0].battlefieldCards.push(megaliths)
    seats[0].handCards.push(createLand('card-in-hand', 'Card in Hand', 'Sorcery', [], ''))
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 1
    expect(activateLandAbility(seats, state, 1, megaliths.id, 0, undefined, undefined, 2))
      .toMatchObject({ ok: false, error: 'That ability requires you to have no cards in your hand.' })

    seats[0].handCards = []
    const battle = createLand('battle-target', 'Battle Target', 'Battle — Siege', [], '')
    seats[1].battlefieldCards.push(battle)
    expect(activateLandAbility(seats, state, 1, megaliths.id, 0, undefined, undefined, 2).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(39)
  })

  it('allows Oscorp Industries from the graveyard only after this turn’s discard', () => {
    const oscorp = createLand(
      'oscorp-industries',
      'Oscorp Industries',
      'Land',
      ['B', 'R', 'U'],
      'This land enters tapped.\nWhen this land enters from a graveyard, you lose 2 life.\n{T}: Add {U}, {B}, or {R}.\nMayhem (You may play this card from your graveyard if you discarded it this turn. Timing rules still apply.)',
      ['Mayhem'],
    )
    const seats = createSeats()
    const state = createTurnState()
    seats[0].graveyardCards.push(oscorp)
    expect(playBasicLand(seats, state, 1, oscorp.id, { sourceZone: 'graveyard' }))
      .toMatchObject({ ok: false })
    state.discardedCardIdsThisTurn = [oscorp.id]
    expect(playBasicLand(seats, state, 1, oscorp.id, { sourceZone: 'graveyard' }))
      .toMatchObject({ ok: true, sourceZone: 'graveyard', entersTapped: true })
    const enteredOscorp = seats[0].battlefieldCards.find((card) => card.id === oscorp.id)!
    const fromHandEvent = {
      type: 'permanent-entered',
      cardId: oscorp.id,
      seatId: 1,
      ownerSeatId: 1,
      typeLine: oscorp.type_line,
      sourceZone: 'hand',
    }
    expect(queueTriggeredAbilities(
      seats,
      state,
      [fromHandEvent],
      getBattlefieldTriggeredAbilities(seats, [fromHandEvent], state),
    )).toBe(0)
    const fromGraveyardEvent = { ...fromHandEvent, sourceZone: 'graveyard' }
    expect(queueTriggeredAbilities(
      seats,
      state,
      [fromGraveyardEvent],
      getBattlefieldTriggeredAbilities(seats, [fromGraveyardEvent], state),
    )).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(38)
    expect(enteredOscorp.rotation).toBe(90)
  })

  it('keeps Cryptic Spires tapped while leaving its deckbuilding color choice partial', () => {
    const spires = createLand(
      'cryptic-spires',
      'Cryptic Spires',
      'Land',
      ['B', 'G', 'R', 'U', 'W'],
      'As you create your deck, circle two of the colors below.\nThis land enters tapped.\n{T}: Add one mana of either of the circled colors.',
    )
    expect(spires.landRulesDefinition).toMatchObject({
      entry: { kind: 'tapped' },
      manaProductions: [],
    })
  })
})
