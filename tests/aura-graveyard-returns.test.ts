import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EB3: an Aura returned from your graveyard to the battlefield attached to a
// creature. It isn't cast and doesn't target (303.4f); it stays in the
// graveyard if it can't enchant that creature (303.4g).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dragon Scales', 'Screams from Within', 'Murder', 'Grizzly Bears', 'Hill Giant',
    'Ulamog\'s Crusher'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
  }
  const choose = (answer: Record<string, unknown>) => resolvePendingKeywordChoice(seats, state, 1, answer) as any
  const find = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card: any) => card.id === id)
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, cast, resolve, choose, find, ids }
}

describe('an Aura returned from the graveyard attached to a creature', () => {
  it('returns attached to the creature with mana value 6 or greater that entered (Dragon Scales)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Dragon Scales', 'scales'))
    game.cast("Ulamog's Crusher", 'crusher')
    game.resolve()
    expect(game.state.stack.at(-1)?.sourceCardId).toBe('scales')
    game.resolve()
    expect(game.choose({ value: 'yes' }).ok).toBe(true)
    const scales = game.find('scales')
    expect(scales?.attachedToCardId).toBe('crusher')
    expect(game.seats[0].graveyardCards).toHaveLength(0)
    const crusher = game.find('crusher')
    const characteristics = deriveCardCharacteristics(crusher, game.state.continuousEffects, game.seats, game.state)
    expect([characteristics.power, characteristics.toughness]).toEqual([9, 10])
  })

  it('stays in the graveyard when that creature has left the battlefield (Dragon Scales)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Dragon Scales', 'scales'))
    game.cast("Ulamog's Crusher", 'crusher')
    game.resolve()
    game.cast('Murder', 'murder', { targetCardId: 'crusher' })
    game.resolve()
    game.resolve()
    if (game.state.pendingKeywordChoice) expect(game.choose({ value: 'yes' }).ok).toBe(true)
    expect(game.find('scales')).toBeUndefined()
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['crusher', 'murder', 'scales'])
  })

  it('does not trigger for a smaller creature (Dragon Scales)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Dragon Scales', 'scales'))
    game.cast('Hill Giant', 'small-giant')
    game.resolve()
    expect(game.state.stack).toHaveLength(0)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['scales'])
  })

  it('returns to the battlefield attached to a creature you choose when the enchanted creature dies (Screams from Within)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2), game.copy('Grizzly Bears', 'bears', 2))
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'my-bears'))
    game.cast('Screams from Within', 'screams', { targetCardId: 'giant' })
    game.resolve()
    expect(game.find('screams')?.attachedToCardId).toBe('giant')
    game.cast('Murder', 'murder', { targetCardId: 'giant' })
    game.resolve()
    // The Aura went to the graveyard; its trigger asks which creature it enchants.
    while (game.state.stack.length > 0 && !game.state.pendingKeywordChoice) game.resolve()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
    expect(game.choose({ cardIds: ['bears'] }).ok).toBe(true)
    expect(game.find('screams')?.attachedToCardId).toBe('bears')
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['murder'])
  })
})
