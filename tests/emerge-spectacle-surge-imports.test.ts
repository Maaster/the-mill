import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell, createRulesRuntimeState, resolveTopOfStack } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KW7: imported Emerge (702.119a), Spectacle (702.137a) and Surge (702.117a),
// the engine's alternative-cost cast options.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['It of the Horrid Swarm', 'Spikewheel Acrobat', 'Jwar Isle Avenger', 'Boulder Salvo',
    'Light Up the Stage', 'Grizzly Bears'])
})

const NO_MANA = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table(turnState: Record<string, unknown> = {}) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 10 }, (_, index) => ({ id: `library-${id}-${index}`, name: 'Library Card', ownerSeatId: id })),
    manaCounters: { ...NO_MANA } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], ...turnState }
  const cast = (name: string, mana: Record<string, number>, choices: Record<string, unknown>, targets: Record<string, unknown> = {}) => {
    const spell = { ...structuredClone(cards.get(name)), id: name, ownerSeatId: 1 }
    seats[0].handCards.push(spell)
    seats[0].manaCounters = { ...NO_MANA, ...mana }
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, choices)
    if (!response.ok) {
      seats[0].handCards = seats[0].handCards.filter((card: any) => card.id !== name)
      return response
    }
    while (state.stack.length) expect((resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    return response
  }
  const onBattlefield = (name: string, id: string) => {
    const permanent = { ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, enteredTurnNumber: 1 }
    seats[0].battlefieldCards.push(permanent)
    return permanent
  }
  return { seats, state, cast, onBattlefield }
}

describe('imported Emerge, Spectacle and Surge (KW7)', () => {
  it('It of the Horrid Swarm emerges for {6}{G} less the sacrificed creature\'s mana value, and its cast trigger makes Insects', () => {
    const game = table()
    game.onBattlefield('Grizzly Bears', 'bears')
    // {6}{G} reduced by Grizzly Bears' mana value 2: {4}{G}.
    expect(game.cast('It of the Horrid Swarm', { green: 1, colorless: 3 }, { emergeSacrificeCardId: 'bears' }).ok).toBe(false)
    const response = game.cast('It of the Horrid Swarm', { green: 1, colorless: 4 }, { emergeSacrificeCardId: 'bears' })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('bears')
    const names = game.seats[0].battlefieldCards.map((card: any) => card.name)
    expect(names).toContain('It of the Horrid Swarm')
    expect(names.filter((name: string) => name === 'Insect')).toHaveLength(2)
    expect(game.seats[0].manaCounters).toMatchObject(NO_MANA)
  })

  it('Spikewheel Acrobat is cast for its spectacle cost only after an opponent lost life this turn', () => {
    expect(table().cast('Spikewheel Acrobat', { red: 1, colorless: 2 }, { spectacle: true }).ok).toBe(false)
    expect(table({ lifeLostSeatIdsThisTurn: [1] }).cast('Spikewheel Acrobat', { red: 1, colorless: 2 }, { spectacle: true }).ok).toBe(false)
    const game = table({ lifeLostSeatIdsThisTurn: [2] })
    const response = game.cast('Spikewheel Acrobat', { red: 1, colorless: 2 }, { spectacle: true })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toContain('Spikewheel Acrobat')
  })

  it('Light Up the Stage (a sorcery) is cast for {R} with spectacle and exiles the top two cards', () => {
    expect(table().cast('Light Up the Stage', { red: 1 }, { spectacle: true }).ok).toBe(false)
    const game = table({ lifeLostSeatIdsThisTurn: [2] })
    const response = game.cast('Light Up the Stage', { red: 1 }, { spectacle: true })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['library-1-8', 'library-1-9']))
    expect(game.seats[0].mainDeck).toHaveLength(8)
  })

  it('surge needs another spell you cast this turn (Jwar Isle Avenger, Boulder Salvo)', () => {
    expect(table().cast('Jwar Isle Avenger', { blue: 1, colorless: 2 }, { surge: true }).ok).toBe(false)
    const game = table({ spellCastSeatIdsThisTurn: [1] })
    const avenger = game.cast('Jwar Isle Avenger', { blue: 1, colorless: 2 }, { surge: true })
    expect(avenger.ok, avenger.error).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toContain('Jwar Isle Avenger')
    const salvoGame = table({ spellCastSeatIdsThisTurn: [1] })
    const bear = { ...structuredClone(cards.get('Grizzly Bears')), id: 'enemy-bears', ownerSeatId: 2, rotation: 0, enteredTurnNumber: 1 }
    salvoGame.seats[1].battlefieldCards.push(bear)
    const salvo = salvoGame.cast('Boulder Salvo', { red: 1, colorless: 1 }, { surge: true }, { targetCardId: 'enemy-bears' })
    expect(salvo.ok, salvo.error).toBe(true)
    expect(salvoGame.seats[1].graveyardCards.map((card: any) => card.id)).toContain('enemy-bears')
  })
})
