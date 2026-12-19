import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics, getLandManaOptions } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// W2E: Sound the Call's Wolf (+1/+1 for each Sound the Call in each graveyard),
// Awaken the Woods' Forest Dryads (land creatures that tap for {G}), and the
// statics of Toby's Beast.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Sound the Call', 'Awaken the Woods', 'Toby, Beastie Befriender'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, options: Record<string, unknown> = {}) => {
    const card = copy(name, `spell-${name}`)
    seats[0].handCards.push(card)
    const response: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, options)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const tokens = (tokenName: string) => seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === tokenName)
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  return { seats, state, copy, cast, resolve, tokens, characteristics }
}

describe('tokens with one ability (W2E)', () => {
  it('grows the Wolf with each Sound the Call in each graveyard, the resolved spell included', () => {
    const game = table()
    game.seats[1].graveyardCards.push(game.copy('Sound the Call', 'their-call', 2))
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 2 }
    game.cast('Sound the Call')
    const [wolf] = game.tokens('Wolf')
    // 1/1, +1/+1 for the resolved Sound the Call in your graveyard and the one in the opponent's.
    expect(game.characteristics(wolf)).toMatchObject({ power: 3, toughness: 3 })
  })

  it('creates X Forest Dryads that are lands tapping for {G} (Awaken the Woods)', () => {
    const game = table()
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 2 }
    game.cast('Awaken the Woods', { xValue: 2 })
    const dryads = game.tokens('Forest Dryad')
    expect(dryads).toHaveLength(2)
    expect(game.characteristics(dryads[0])).toMatchObject({ typeLine: 'Land Creature — Forest Dryad', power: 1, toughness: 1 })
    expect(getLandManaOptions(dryads[0], game.seats, game.state)).toEqual(expect.arrayContaining(['green']))
  })

  it("gives Toby's Beast \"can't attack or block alone\"", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Toby, Beastie Befriender', 'toby'))
    const events = [{ type: 'permanent-entered', cardId: 'toby', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolve()
    const [beast] = game.tokens('Beast')
    expect(game.characteristics(beast).keywords).toEqual(expect.arrayContaining(["Can't attack alone", "Can't block alone"]))
  })
})
