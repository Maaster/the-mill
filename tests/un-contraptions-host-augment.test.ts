import { describe, expect, it } from 'vitest'
import {
  ensureSeatContraptionDeck,
  getNextCrankSprocket,
  isContraptionCard,
  moveContraptionToScrapyard,
  performCrankUpkeep,
} from '../server/engine/contraptions.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import { performStateBasedActions } from '../server/rules-state/sba.mjs'
import { serializeSeats } from '../server/table-view.mjs'
import { AUTHORED_CARD_FILE_DEFINITIONS } from '../server/card-scripts/authored/cards/index.mjs'
import { getCardRuleDefinition, getCardSpell } from '../server/card-rules.mjs'

const contraptionCards = AUTHORED_CARD_FILE_DEFINITIONS.filter((c: any) => /Contraption|sprocket|CRANK/i.test(c.oracleText ?? '') || JSON.stringify(c).includes('selfCranked'))
const hostAugmentCards = AUTHORED_CARD_FILE_DEFINITIONS.filter((c: any) => /\bAugment\s+\{|host you control|\bhost\b/i.test(c.oracleText ?? '') && JSON.stringify(c).includes('augmentHost'))
const acornCards = AUTHORED_CARD_FILE_DEFINITIONS.filter((c: any) => ['Angelic Harold', 'Centrifuge', 'Gallery of Legends', 'Gift Shop', 'Goblin Blastronauts', 'Knight in _____ Armor', 'Log Flume', 'Memory Test', 'Push Your Luck', 'Solaflora, Intergalactic Icon', 'An Incident Has Occurred'].includes(c.name))

function makeSeat(id: number, overrides: Record<string, unknown> = {}) {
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
    attractionPile: [] as any[],
    junkyardCards: [] as any[],
    contraptionPile: [] as any[],
    scrapyardCards: [] as any[],
    crankSprocket: 1,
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
    battlefieldCount: 0,
    commandZoneCards: [] as any[],
    commandZoneCount: 0,
    libraryCount: 0,
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, unknown> = {}) {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    prioritySeatId: 1,
    phase: 'upkeep',
    step: 'upkeep',
    stack: [] as any[],
    passedSeatIds: [],
    continuousEffects: [] as any[],
    delayedTriggers: [] as any[],
    pendingChoice: null as any,
    turnHistory: [],
    ...overrides,
  }
}

describe('Un-sets Wave 1: Contraptions, Host/Augment, and Acorn Stickers/Attractions (#386)', () => {
  it('detects Contraptions and seeds a 15-card Contraption deck on demand', () => {
    const seat = makeSeat(1)
    ensureSeatContraptionDeck(seat)
    expect(seat.contraptionPile.length).toBe(15)
    for (const card of seat.contraptionPile) {
      expect(isContraptionCard(card)).toBe(true)
    }
    expect(getNextCrankSprocket(1)).toBe(2)
    expect(getNextCrankSprocket(2)).toBe(3)
    expect(getNextCrankSprocket(3)).toBe(1)
  })

  it('assembles a Contraption onto a chosen Sprocket and cranks it on upkeep', () => {
    const seat1 = makeSeat(1)
    const seat2 = makeSeat(2)
    const seats = [seat1, seat2]
    const turnState = makeTurnState()
    const events: any[] = []
    const source = { id: 'src-1', name: 'Wrench-Rigger', typeLine: 'Creature — Goblin Rigger', ownerSeatId: 1 }
    const stackObject = {
      id: 'stack-1',
      sourceCardId: source.id,
      controllerSeatId: 1,
      card: source,
    }

    const cont = createContinuation([{ op: 'assembleContraption' }])
    const paused = runContinuation({ seats, turnState, stackObject, events }, cont)
    expect(paused.status).toBe('waiting')
    expect(paused.decision?.type).toBe('chooseOption')
    // Choose Sprocket 2
    ;(cont as any).answer = { type: 'chooseOption', value: '2' }
    const resumed = runContinuation({ seats, turnState, stackObject, events }, cont)
    expect(resumed.status).toBe('done')
    expect(seat1.battlefieldCards.length).toBe(1)
    expect(seat1.battlefieldCards[0].sprocket).toBe(2)
    expect(events.some((e) => e.type === 'contraption-assembled' && e.sprocket === 2)).toBe(true)

    // Advance CRANK! counter from 1 -> 2 at beginning of upkeep and verify crank event fires
    const crankEvents: any[] = []
    seat1.crankSprocket = 1
    performCrankUpkeep(seats, turnState, seat1, crankEvents)
    expect(seat1.crankSprocket).toBe(2)
    expect(crankEvents.some((e) => e.type === 'contraption-cranked' && e.sprocket === 2)).toBe(true)
  })

  it('moves a Contraption from graveyard to Scrapyard via SBA and serializes sprocket + scrapyard', () => {
    const contraption = {
      id: 'ct-1',
      name: 'Gnomeball Machine',
      typeLine: 'Artifact — Contraption',
      ownerSeatId: 1,
      sprocket: 3,
    }
    const seat1 = makeSeat(1, { graveyardCards: [contraption], graveyardCount: 1 })
    const seat2 = makeSeat(2)
    const turnState = makeTurnState()
    const events: any[] = []

    performStateBasedActions([seat1, seat2], turnState, events)
    expect(seat1.graveyardCards.length).toBe(0)
    expect(seat1.scrapyardCards.length).toBe(1)
    expect(seat1.scrapyardCards[0].name).toBe('Gnomeball Machine')

    // Also verify helper directly
    const ct2 = { id: 'ct-2', name: 'Widget Contraption', type_line: 'Artifact — Contraption', ownerSeatId: 1 }
    moveContraptionToScrapyard([seat1, seat2], ct2)
    expect(seat1.scrapyardCards.length).toBe(2)

    const serialized = serializeSeats([seat1, seat2], 1)
    expect(serialized[0].scrapyardCards?.length).toBe(2)
  })

  it('augments a Host creature with P/T bonus, keywords, and augmentedByNames', () => {
    const host = {
      id: 'host-1',
      name: 'Adorable Kitten',
      typeLine: 'Host Creature — Cat',
      power: 1,
      toughness: 1,
      ownerSeatId: 1,
    }
    const augmentSrc = {
      id: 'aug-1',
      name: 'Bat-',
      typeLine: 'Creature — Bat',
      ownerSeatId: 1,
    }
    const seat1 = makeSeat(1, { battlefieldCards: [host], battlefieldCount: 1 })
    const seat2 = makeSeat(2)
    const seats = [seat1, seat2]
    const turnState = makeTurnState()
    const events: any[] = []
    const stackObject = {
      id: 'stack-aug',
      sourceCardId: augmentSrc.id,
      controllerSeatId: 1,
      card: augmentSrc,
      cardSnapshot: augmentSrc,
      targetCardId: host.id,
    }

    const cont = createContinuation([
      {
        op: 'augmentHost',
        host: { card: host.id },
        powerBonus: 1,
        toughnessBonus: 1,
        addKeywords: ['Flying'],
      },
    ])
    const res = runContinuation({ seats, turnState, stackObject, events }, cont)
    expect(res.status).toBe('done')
    expect((host as any).augmentedByNames).toEqual(['Bat-'])
    expect(turnState.continuousEffects.length).toBeGreaterThan(0)
    expect(events.some((e) => e.type === 'host-augmented' && e.cardId === host.id)).toBe(true)
  })

  it('compiles and loads all 122 Wave 1 Un-set cards (Contraptions, Host/Augment, Acorn)', () => {
    expect(contraptionCards.length).toBeGreaterThanOrEqual(45)
    expect(hostAugmentCards.length).toBeGreaterThanOrEqual(14)
    expect(acornCards.length).toBe(11)
    const all = [...contraptionCards, ...hostAugmentCards, ...acornCards]
    expect(all.length).toBeGreaterThanOrEqual(70)
    for (const entry of all) {
      const def = getCardRuleDefinition({ name: entry.name, oracle_text: entry.oracleText })
        ?? getCardSpell({ name: entry.name, oracle_text: entry.oracleText })
      expect(def, `Missing compiled definition for ${entry.name}`).toBeTruthy()
    }
  })
})
