import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SN1: "<kind of> spells you cast cost {N} less to cast" read from the spell's
// characteristics (imported statics with a spell filter).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Geist of Saint Thalia', 'Knight of the Stampede', 'Frogtosser Banneret',
    'Stormscape Familiar', 'Divination', 'Grizzly Bears', 'Ranging Raptors', 'Goblin Piker', "Night's Whisper"])
})

const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table(permanent: string) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: { ...EMPTY } }))
  seats[0].battlefieldCards.push(copy(permanent, 'source'))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, mana: Partial<typeof EMPTY>, seatIndex = 0) => {
    const spell = copy(name, `spell-${name}`, seatIndex + 1)
    seats[seatIndex].handCards.push(spell)
    seats[seatIndex].manaCounters = { ...EMPTY, ...mana }
    return castSpell(seats, state, seatIndex + 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities) as any
  }
  return { seats, state, cast }
}

describe('spell cost reductions by spell kind', () => {
  it('makes noncreature spells cost {1} less, not creature spells (Geist of Saint Thalia)', () => {
    const game = table('Geist of Saint Thalia')
    const divination = game.cast('Divination', { blue: 1, colorless: 1 })
    expect(divination.ok, divination.error).toBe(true)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    expect(game.cast('Grizzly Bears', { green: 1 }).ok).toBe(false)
  })

  it('makes Dinosaur spells cost {2} less (Knight of the Stampede)', () => {
    const game = table('Knight of the Stampede')
    const raptors = game.cast('Ranging Raptors', { green: 1 })
    expect(raptors.ok, raptors.error).toBe(true)
    expect(game.cast('Grizzly Bears', { green: 1 }).ok).toBe(false)
  })

  it('reduces Goblin spells and Rogue spells (Frogtosser Banneret)', () => {
    const game = table('Frogtosser Banneret')
    const piker = game.cast('Goblin Piker', { red: 1 })
    expect(piker.ok, piker.error).toBe(true)
  })

  it('reduces white and black spells only for its controller (Stormscape Familiar)', () => {
    const game = table('Stormscape Familiar')
    const whisper = game.cast("Night's Whisper", { black: 1 })
    expect(whisper.ok, whisper.error).toBe(true)
    expect(game.cast('Divination', { blue: 1, colorless: 1 }).ok).toBe(false)
    // The opponent's spells aren't reduced.
    expect(game.cast("Night's Whisper", { black: 1 }, 1).ok).toBe(false)
  })
})
