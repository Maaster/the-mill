import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TA4: "Enchant land" Auras: cast targeting a land, attached to it as they
// enter (303.4a), and put into the graveyard by the state-based action when
// attached to something that isn't a land (303.4d). Blight, Psychic Venom,
// Cursed Land.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Blight', 'Psychic Venom', 'Cursed Land', 'Forest', 'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `library-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolve = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(8)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, id: string, targets: any) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities) as any
  }
  const enchant = (name: string, id: string, landId: string) => {
    const response = cast(name, id, { targetCardId: landId })
    expect(response.ok, response.error).toBe(true)
    resolve()
    const aura = seats[0].battlefieldCards.find((card: any) => card.id === id)
    expect(aura?.attachedToCardId).toBe(landId)
    return aura
  }
  const tapForMana = (seatId: number, landId: string) => {
    const tapped: any = tapBasicLandForMana(seats, state, seatId, landId)
    expect(tapped.ok, tapped.error).toBe(true)
    const events = tapped.events ?? []
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  return { seats, state, put, cast, enchant, tapForMana, resolve }
}

describe('Enchant land', () => {
  it('targets only a land and destroys it when it becomes tapped (Blight)', () => {
    const game = table()
    game.put(2, 'Forest', 'forest')
    game.put(2, 'Grizzly Bears', 'bears')
    expect(game.cast('Blight', 'not-a-land', { targetCardId: 'bears' }).ok).toBe(false)
    game.enchant('Blight', 'blight', 'forest')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    game.tapForMana(2, 'forest')
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('forest')
    // The Aura follows (303.4c): it is no longer attached to anything.
    performStateBasedActions(game.seats, game.state)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).not.toContain('blight')
  })

  it("deals 2 damage to the land's controller each time it becomes tapped (Psychic Venom)", () => {
    const game = table()
    game.put(2, 'Forest', 'forest')
    game.enchant('Psychic Venom', 'venom', 'forest')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    game.tapForMana(2, 'forest')
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].lifeTotal).toBe(20)
    // It stays attached: a land is a legal object for "Enchant land".
    performStateBasedActions(game.seats, game.state)
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'venom')?.attachedToCardId).toBe('forest')
  })

  it("is put into its owner's graveyard when attached to a nonland permanent (303.4d)", () => {
    const game = table()
    game.put(2, 'Forest', 'forest')
    const bears = game.put(2, 'Grizzly Bears', 'bears')
    const cursed = game.enchant('Cursed Land', 'cursed', 'forest')
    cursed.attachedToCardId = bears.id
    performStateBasedActions(game.seats, game.state)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('cursed')
  })
})
