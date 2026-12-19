import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolveTopOfStack } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SZ1: "<spells> you cast [from your hand] have cascade" from a permanent on
// the battlefield, read as the spell becomes cast.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['The First Sliver', 'Quandrix, the Proof', 'Zhulodok, Void Gorger', 'Muscle Sliver',
    'Grizzly Bears', 'Think Twice', 'Shock', 'Pathrazer of Ulamog', 'Ornithopter', 'Imoti, Celebrant of Bounty', 'Blaze'])
})

const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
  rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

// Seat `owner` controls `permanent`; seat 1 casts `name` from `zone`. Returns
// the cascade triggers put on the stack, and the board.
function castWith(permanent: string, name: string, { owner = 1, zone = 'hand', library = [] as string[], xValue = undefined as number | undefined } = {}) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[owner - 1].battlefieldCards.push(copy(permanent, 'source', owner))
  seats[0].mainDeck = library.map((cardName, index) => copy(cardName, `library-${index}`, 1))
  const spell = copy(name, 'spell', 1)
  ;(zone === 'graveyard' ? seats[0].graveyardCards : seats[0].handCards).push(spell)
  const targets = ['Shock', 'Blaze'].includes(name) ? { targetSeatId: 2 } : {}
  const cast: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
    { ...(zone === 'hand' ? {} : { sourceZone: zone }), ...(xValue === undefined ? {} : { xValue }) })
  expect(cast.ok, cast.error).toBe(true)
  const cascades = state.stack.filter((item: any) => item.label === `${spell.name}'s cascade`)
  return { cascades: cascades.length, seats, state }
}

describe('spells that have cascade from a static', () => {
  it('gives Sliver spells cascade, and exiles until a cheaper nonland card (The First Sliver)', () => {
    const { cascades, seats, state } = castWith('The First Sliver', 'Muscle Sliver', { library: ['Pathrazer of Ulamog', 'Ornithopter'] })
    expect(cascades).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
    expect(seats[0].pendingCascade).toMatchObject({ keywordCascade: true, card: { name: 'Ornithopter' } })
    expect(castWith('The First Sliver', 'Grizzly Bears').cascades).toBe(0)
    // An opponent's First Sliver doesn't give your spells cascade.
    expect(castWith('The First Sliver', 'Muscle Sliver', { owner: 2 }).cascades).toBe(0)
  })

  it('gives instants and sorceries cast from the hand cascade, not those cast from a graveyard (Quandrix, the Proof)', () => {
    expect(castWith('Quandrix, the Proof', 'Shock').cascades).toBe(1)
    expect(castWith('Quandrix, the Proof', 'Think Twice').cascades).toBe(1)
    expect(castWith('Quandrix, the Proof', 'Think Twice', { zone: 'graveyard' }).cascades).toBe(0)
    expect(castWith('Quandrix, the Proof', 'Grizzly Bears').cascades).toBe(0)
  })

  it('reads a spell\'s mana value with its X (Imoti, Celebrant of Bounty)', () => {
    const { cascades, seats, state } = castWith('Imoti, Celebrant of Bounty', 'Blaze', { xValue: 5,
      library: ['Pathrazer of Ulamog', 'Muscle Sliver'] })
    expect(cascades).toBe(1)
    // Cascade compares with the spell's mana value with X (6), not the printed 1.
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
    expect(seats[0].pendingCascade).toMatchObject({ keywordCascade: true, card: { name: 'Muscle Sliver' } })
    expect(castWith('Imoti, Celebrant of Bounty', 'Blaze', { xValue: 4 }).cascades).toBe(0)
  })

  it('gives colorless spells with mana value 7 or greater two cascades (Zhulodok, Void Gorger)', () => {
    expect(castWith('Zhulodok, Void Gorger', 'Pathrazer of Ulamog').cascades).toBe(2)
    expect(castWith('Zhulodok, Void Gorger', 'Ornithopter').cascades).toBe(0)
    expect(castWith('Zhulodok, Void Gorger', 'Shock').cascades).toBe(0)
  })
})
