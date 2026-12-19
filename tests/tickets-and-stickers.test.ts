import { describe, expect, it } from 'vitest'
import {
  ALL_LEGAL_STICKER_SHEET_NAMES,
  STICKER_SHEETS,
  applyNameStickersToName,
  attachStickerToCard,
  clearStickersOnHiddenZone,
  countLetterOccurrences,
  countStickerLetters,
  countUniqueVowels,
  ensureSeatStickerSheets,
  getAvailableStickersForSeat,
  getStickerDefinition,
  isCardStickered,
  selectThreeRandomStickerSheets,
} from '../server/engine/stickers.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCardActivatedAbilities } from '../server/card-rules/activated.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules/triggers.mjs'
import { graveyardCastStatic } from '../server/rules-casting/graveyard-cast-statics.mjs'
import { withoutObjectState } from '../server/rules-permanents.mjs'
import { performStateBasedActions } from '../server/rules-state/sba.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import { serializeSeats } from '../server/table-view.mjs'
import { AUTHORED_CARD_FILE_DEFINITIONS } from '../server/card-scripts/authored/cards/index.mjs'
import { getCardRuleDefinition, getCardSpell } from '../server/card-rules.mjs'

const stickerTicketCards = AUTHORED_CARD_FILE_DEFINITIONS.filter((c: any) =>
  /\{TK\}|\bsticker\b/i.test(c.oracleText ?? ''),
)

function makeSeat(id: number, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    playerName: `Player ${id}`,
    resumeToken: `token-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    experienceCounters: 0,
    radCounters: 0,
    ticketCounters: 0,
    stickerSheets: [] as string[],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    landManaProvenance: [],
    commanderDamage: {},
    mainDeck: [] as any[],
    sideboard: [] as any[],
    sideboardCards: [] as any[],
    handCards: [] as any[],
    handCount: 0,
    graveyardCards: [] as any[],
    graveyardCount: 0,
    exileCards: [] as any[],
    exileCount: 0,
    battlefieldCards: [] as any[],
    phasedOutPermanentGroups: [],
    deckCount: 0,
    ...overrides,
  }
}

function makeCreature(id: string, name: string, ownerSeatId: number, extra: Record<string, unknown> = {}): any {
  return {
    id,
    name,
    type_line: 'Creature — Bear',
    oracle_text: '',
    power: '2',
    toughness: '2',
    colors: ['G'],
    keywords: [],
    ownerSeatId,
    controllerSeatId: ownerSeatId,
    x: 50,
    y: 50,
    rotation: 0,
    ...extra,
  }
}

describe('Tickets (#384) and Stickers (#383)', () => {
  it('registers all 48 Commander-legal sticker sheets with 10 discrete stickers each', () => {
    expect(STICKER_SHEETS).toHaveLength(48)
    expect(ALL_LEGAL_STICKER_SHEET_NAMES).toHaveLength(48)
    for (const sheet of STICKER_SHEETS) {
      expect(sheet.stickers).toHaveLength(10)
      expect(sheet.stickers.filter((s) => s.kind === 'name')).toHaveLength(3)
      expect(sheet.stickers.filter((s) => s.kind === 'ability')).toHaveLength(2)
      expect(sheet.stickers.filter((s) => s.kind === 'pt')).toHaveLength(2)
      expect(sheet.stickers.filter((s) => s.kind === 'art')).toHaveLength(3)
    }
    const ancestral = STICKER_SHEETS.find((s) => s.name === 'Ancestral Hot Dog Minotaur')!
    expect(ancestral.stickers.filter((s) => s.kind === 'name').map((s) => s.text)).toEqual([
      'Ancestral',
      'Hot Dog',
      'Minotaur',
    ])
  })

  it('selects 3 unique sticker sheets from a 10+ pool or defaults to all 48 (CR 123.2a)', () => {
    const customPool = ALL_LEGAL_STICKER_SHEET_NAMES.slice(0, 10)
    const picked = selectThreeRandomStickerSheets(customPool)
    expect(picked).toHaveLength(3)
    expect(new Set(picked).size).toBe(3)
    for (const name of picked) expect(customPool).toContain(name)

    const seat = makeSeat(1)
    const sheets = ensureSeatStickerSheets(seat)
    expect(sheets).toHaveLength(3)
    expect(seat.stickerSheets).toEqual(sheets)
  })

  it('tracks discrete sticker usage and ticket affordability (CR 123.3, 123.3c)', () => {
    const seat = makeSeat(1, {
      ticketCounters: 2,
      stickerSheets: ['Ancestral Hot Dog Minotaur', 'Carnival Elephant Meteor', 'Contortionist Otter Storm'],
    })
    const bear = makeCreature('bear-1', 'Grizzly Bears', 1)
    seat.battlefieldCards.push(bear)

    const availAt2 = getAvailableStickersForSeat(seat, [seat], { kind: 'ability' })
    expect(availAt2.every((s) => s.cost <= 2)).toBe(true)
    expect(availAt2.some((s) => s.text === 'Afflict 2')).toBe(true)
    expect(availAt2.some((s) => s.text === 'Flying')).toBe(false)

    // Free placement ignores ticket cost
    const availFree = getAvailableStickersForSeat(seat, [seat], { kind: 'ability', free: true, maxTicketCost: 3 })
    expect(availFree.some((s) => s.text === 'Flying')).toBe(true)

    // Once placed on an owned object, that discrete sticker is no longer available
    const afflictDef = getStickerDefinition('Ancestral Hot Dog Minotaur::ability::0')!
    attachStickerToCard(bear, afflictDef, { timestamp: 1 })
    const availAfter = getAvailableStickersForSeat(seat, [seat], { kind: 'ability' })
    expect(availAfter.some((s) => s.id === afflictDef.id)).toBe(false)
  })

  it('applies name stickers in Layer 3, counts unique vowels and letters (CR 123.6)', () => {
    expect(countUniqueVowels('Ancestral')).toBe(2) // A, E
    expect(countUniqueVowels('Minotaur')).toBe(4) // I, O, A, U
    expect(countUniqueVowels('Delusionary')).toBe(6) // E, U, I, O, A, Y
    expect(countLetterOccurrences('Hot Dog', 'o')).toBe(2)
    expect(countStickerLetters('Deep-Fried')).toBe(9)

    const modified = applyNameStickersToName('_____ Goblin', [
      { text: 'Hot Dog', position: 0, timestamp: 1 },
    ])
    expect(modified).toBe('Hot Dog Goblin')

    const bear = makeCreature('bear-1', 'Bear Cub', 1)
    attachStickerToCard(bear, getStickerDefinition('Ancestral Hot Dog Minotaur::name::0')!, { timestamp: 1, position: 1 })
    const derived = deriveCardCharacteristics(bear, [], [makeSeat(1, { battlefieldCards: [bear] })], {})
    expect(derived.name).toBe('Bear Ancestral Cub')
  })

  it('applies ability stickers in Layer 6 and shares via Pin Collection and Clandestine Chameleon (CR 123.7)', () => {
    const bear = makeCreature('bear-1', 'Grizzly Bears', 1)
    const seat = makeSeat(1, { battlefieldCards: [bear] })
    const turnState = { turnNumber: 1, continuousEffects: [] }

    // Flying ability sticker on bear
    attachStickerToCard(bear, getStickerDefinition('Ancestral Hot Dog Minotaur::ability::1')!, { timestamp: 2 })
    // Sacrifice-draw activated ability sticker on bear
    attachStickerToCard(bear, getStickerDefinition('Carnival Elephant Meteor::ability::0')!, { timestamp: 3 })
    // Dies -> 7 {TK} triggered ability sticker on bear
    attachStickerToCard(bear, getStickerDefinition('Demonic Tourist Laser::ability::1')!, { timestamp: 4 })

    const derived = deriveCardCharacteristics(bear, [], [seat], turnState)
    expect(derived.keywords).toContain('Flying')

    const activated = getCardActivatedAbilities(bear, [seat], { turnState })
    expect(activated.some((a) => a.cost?.sacrificeSource === true)).toBe(true)

    const triggers = getBattlefieldTriggeredAbilities([seat], [], turnState)
    expect(triggers.some((t) => t.sourceCardId === bear.id && (t.eventType === 'creature-died' || t.event?.type === 'creature-died'))).toBe(true)

    // Pin Collection shares its ability sticker with equipped creature
    const pin = {
      id: 'pin-1',
      name: 'Pin Collection',
      type_line: 'Artifact — Equipment',
      oracle_text: "When this Equipment enters, you may put an ability sticker with ticket cost X or less on it without paying that sticker's ticket cost.\nEquipped creature gets +1/+1 and has all abilities of ability stickers on this Equipment.\nEquip {2}",
      attachedToCardId: 'host-1',
      ownerSeatId: 1,
      controllerSeatId: 1,
      battlefieldTimestamp: 5,
    }
    attachStickerToCard(pin, getStickerDefinition('Contortionist Otter Storm::ability::1')!, { timestamp: 5 })
    const host = makeCreature('host-1', 'Runeclaw Bear', 1)
    const seat2 = makeSeat(1, { battlefieldCards: [pin, host] })
    const hostDerived = deriveCardCharacteristics(host, [], [seat2], turnState)
    expect(hostDerived.keywords).toContain('Deathtouch')
    expect(hostDerived.keywords).toContain('Lifelink')

    // Clandestine Chameleon inherits ability stickers from graveyard cards
    const gyCard = makeCreature('gy-1', 'Dead Bear', 1)
    attachStickerToCard(gyCard, getStickerDefinition('Eldrazi Guacamole Tightrope::ability::0')!, { timestamp: 2 })
    const chameleon = makeCreature('cham-1', 'Clandestine Chameleon', 1, {
      oracle_text: 'When Clandestine Chameleon enters, you get {TK}{TK}, then you may put a sticker on a nonland permanent you own.\nClandestine Chameleon has all abilities of ability stickers on other permanents you own and cards in your graveyard.',
    })
    const seat3 = makeSeat(1, { battlefieldCards: [chameleon], graveyardCards: [gyCard] })
    const chamDerived = deriveCardCharacteristics(chameleon, [], [seat3], turnState)
    expect(chamDerived.keywords).toContain('Haste')

    // Eldrazi Guacamole Tightrope graveyard-cast ability sticker
    const gyCastCard = makeCreature('gy-cast-1', 'Castable Bear', 1)
    attachStickerToCard(gyCastCard, getStickerDefinition('Eldrazi Guacamole Tightrope::ability::1')!, { timestamp: 3 })
    const seat4 = makeSeat(1, { graveyardCards: [gyCastCard] })
    const gyGrant = graveyardCastStatic([seat4], turnState, gyCastCard, 1)
    expect(gyGrant).not.toBeNull()
    expect(gyGrant?.additionalLifeCost).toBe(2)
  })

  it('applies P&T stickers in Layer 7b with timestamp ordering (CR 123.8)', () => {
    const bear = makeCreature('bear-1', 'Grizzly Bears', 1)
    const seat = makeSeat(1, { battlefieldCards: [bear] })

    attachStickerToCard(bear, getStickerDefinition('Ancestral Hot Dog Minotaur::pt::0')!, { timestamp: 1 }) // 1/4
    let derived = deriveCardCharacteristics(bear, [], [seat], {})
    expect(derived.power).toBe(1)
    expect(derived.toughness).toBe(4)

    attachStickerToCard(bear, getStickerDefinition('Ancestral Hot Dog Minotaur::pt::1')!, { timestamp: 2 }) // 8/6
    derived = deriveCardCharacteristics(bear, [], [seat], {})
    expect(derived.power).toBe(8)
    expect(derived.toughness).toBe(6)
  })

  it('clears stickers in hidden zones (CR 123.5) and excludes stickers from copies (CR 123.1)', () => {
    const bear = makeCreature('bear-1', 'Grizzly Bears', 1)
    attachStickerToCard(bear, getStickerDefinition('Ancestral Hot Dog Minotaur::art::0')!, { timestamp: 1 })
    expect(isCardStickered(bear, 'art')).toBe(true)

    // Copies do not copy stickers (CR 123.1)
    const tokenCopy = withoutObjectState(structuredClone(bear))
    expect(tokenCopy.stickers).toBeUndefined()
    expect(tokenCopy.nameStickers).toBeUndefined()

    // Public zone (graveyard) retains stickers; hidden zone (hand) clears them on SBA
    const seat = makeSeat(1, { graveyardCards: [bear] })
    performStateBasedActions([seat], { continuousEffects: [], turnNumber: 1 })
    expect(isCardStickered(bear, 'art')).toBe(true)

    seat.graveyardCards = []
    seat.handCards = [bear]
    performStateBasedActions([seat], { continuousEffects: [], turnNumber: 1 })
    expect(isCardStickered(bear)).toBe(false)

    clearStickersOnHiddenZone(bear)
    expect(bear.stickers).toBeUndefined()
  })

  it('executes addTickets and interactive putSticker through the effect-engine interpreter', () => {
    const bear = makeCreature('bear-1', 'Bear Cub', 1)
    const seat = makeSeat(1, {
      battlefieldCards: [bear],
      stickerSheets: ['Ancestral Hot Dog Minotaur', 'Carnival Elephant Meteor', 'Contortionist Otter Storm'],
    })
    const turnState: any = { turnNumber: 1, continuousEffects: [], nextContinuousEffectTimestamp: 10 }
    const stackObject = { id: 'stack-1', controllerSeatId: 1, sourceCardId: bear.id }
    const program = [
      { op: 'addTickets', players: 'you', amount: 3 },
      { op: 'putSticker', objects: { source: true }, kind: 'name', optional: true, bind: 'placed' },
      { op: 'addMana', player: 'you', color: 'red', amount: { boundStickerUniqueVowels: 'placed' } },
    ]

    const events: any[] = []
    const cont = createContinuation(program)

    // Step 1: addTickets runs, putSticker suspends asking which name sticker
    const step1 = runContinuation({ seats: [seat], turnState, stackObject, events }, cont)
    expect(seat.ticketCounters).toBe(3)
    expect(step1.status).toBe('waiting')
    expect(step1.decision?.type).toBe('chooseOption')
    const minotaurOption = (step1.decision as any).options.find((o: any) => o.value === 'Ancestral Hot Dog Minotaur::name::2')
    expect(minotaurOption).toBeTruthy()

    // Step 2: pick "Minotaur" -> suspends asking name position in "Bear Cub"
    cont.answer = { type: 'chooseOption', value: 'Ancestral Hot Dog Minotaur::name::2' }
    const step2 = runContinuation({ seats: [seat], turnState, stackObject, events }, cont)
    expect(step2.status).toBe('waiting')
    expect(step2.decision?.type).toBe('chooseOption')
    expect((step2.decision as any).options.map((o: any) => o.label)).toEqual([
      'Minotaur Bear Cub',
      'Bear Minotaur Cub',
      'Bear Cub Minotaur',
    ])

    // Step 3: place at position 0 -> finishes, adds 4 red mana (I, O, A, U in Minotaur)
    cont.answer = { type: 'chooseOption', value: '0' }
    const step3 = runContinuation({ seats: [seat], turnState, stackObject, events }, cont)
    expect(step3.status).toBe('done')
    expect(seat.manaCounters.red).toBe(4)
    expect(bear.stickers).toHaveLength(1)
    expect(deriveCardCharacteristics(bear, [], [seat], turnState).name).toBe('Minotaur Bear Cub')
    expect(events.some((e: any) => e.type === 'sticker-placed' && e.stickerText === 'Minotaur')).toBe(true)
  })

  it('projects ticketCounters and stickerSheets with placement status in buildTableView', () => {
    const bear = makeCreature('bear-1', 'Grizzly Bears', 1)
    attachStickerToCard(bear, getStickerDefinition('Ancestral Hot Dog Minotaur::name::0')!, { timestamp: 1, position: 0 })
    const seat = makeSeat(1, {
      ticketCounters: 5,
      stickerSheets: ['Ancestral Hot Dog Minotaur'],
      battlefieldCards: [bear],
    })
    const projected = serializeSeats([seat], { turnNumber: 1, rulesEnabled: true, continuousEffects: [] } as any, null)[0]
    expect(projected.ticketCounters).toBe(5)
    expect(projected.stickerSheets).toHaveLength(1)
    const placedEntry = projected.stickerSheets![0].stickers.find((s) => s.id === 'Ancestral Hot Dog Minotaur::name::0')
    expect(placedEntry?.placedOnCardId).toBe('bear-1')
    expect(placedEntry?.placedOnCardName).toBe('Grizzly Bears')
  })

  it('loads all 46 authored sticker/ticket cards with compiled definitions', () => {
    expect(stickerTicketCards.length).toBeGreaterThanOrEqual(46)
    for (const card of stickerTicketCards) {
      const probe = { name: card.name, oracle_text: card.oracleText, type_line: '', card_faces: [] }
      const spell = getCardSpell(probe)
      const rule = getCardRuleDefinition(probe)
      expect(spell || rule, `${card.name} should have a compiled definition`).toBeTruthy()
    }
  })
})
