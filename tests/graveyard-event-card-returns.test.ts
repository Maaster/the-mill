import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// B6A: cards a trigger event puts into a graveyard, and a card that moves
// itself out of the graveyard it just entered: Planar Void (exile that card),
// Angelic Renewal (sacrifice it: return that card to the battlefield), Sigil
// of the New Dawn (pay: return that card to your hand) and Dread (shuffle it
// into its owner's library).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Planar Void', 'Angelic Renewal', 'Sigil of the New Dawn', 'Dread', 'Murder',
    'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const murder = (targetCardId: string) => {
    const spell = copy('Murder', `murder-${targetCardId}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId }, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
  }
  const settle = (answer?: Record<string, unknown>) => {
    for (let guard = 0; guard < 10 && (state.stack.length > 0 || state.pendingKeywordChoice); guard += 1) {
      if (state.pendingKeywordChoice) {
        const response: any = resolvePendingKeywordChoice(seats, state, 1,
          answer ?? { value: state.pendingKeywordChoice.decision?.type === 'payCost' ? 'pay' : 'yes' })
        expect(response.ok, response.error).toBe(true)
      } else resolve()
    }
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, murder, resolve, settle, ids }
}

describe('cards a trigger event puts into a graveyard', () => {
  it('Planar Void exiles each other card put into a graveyard', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Planar Void', 'void'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.murder('bears')
    game.settle()
    expect(game.ids(game.seats[1].graveyardCards)).toEqual([])
    expect(game.ids(game.seats[1].exileCards)).toEqual(['bears'])
    expect(game.ids(game.seats[0].exileCards)).toEqual(['murder-bears'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['void'])
  })

  it('Angelic Renewal returns your creature when you sacrifice it, and leaves an opponent\'s creature', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Angelic Renewal', 'renewal'), game.copy('Grizzly Bears', 'bears'))
    game.murder('bears')
    game.settle()
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bears'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['murder-bears', 'renewal'])

    const other = table()
    other.seats[0].battlefieldCards.push(other.copy('Angelic Renewal', 'renewal'))
    other.seats[1].battlefieldCards.push(other.copy('Hill Giant', 'giant', 2))
    other.murder('giant')
    other.settle()
    expect(other.ids(other.seats[0].battlefieldCards)).toEqual(['renewal'])
    expect(other.ids(other.seats[1].graveyardCards)).toEqual(['giant'])
  })

  it('Sigil of the New Dawn returns your creature to your hand for {1}{W}', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sigil of the New Dawn', 'sigil'), game.copy('Grizzly Bears', 'bears'))
    game.murder('bears')
    game.settle()
    expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['murder-bears'])
  })
})

describe('a card that shuffles itself into its owner\'s library', () => {
  it('Dread is shuffled into its owner\'s library when it dies', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Dread', 'dread', 2))
    game.murder('dread')
    game.settle()
    expect(game.ids(game.seats[1].graveyardCards)).toEqual([])
    expect(game.ids(game.seats[1].mainDeck)).toEqual(['dread'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['murder-dread'])
  })
})
