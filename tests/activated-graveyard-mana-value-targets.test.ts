import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { matchesTargetRequirements } from '../src/features/spell-cast-choices'

// GT6: an activated ability's target card in a graveyard with a mana value
// limit ("Return target artifact card with mana value 1 or less from your
// graveyard to your hand": Auriok Salvagers; Order of Whiteclay).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Auriok Salvagers', 'Order of Whiteclay', 'Sol Ring', 'Mind Stone', 'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Mana values 1, 2, 2 and 4.
  seats[0].graveyardCards.push(copy('Sol Ring', 'ring'), copy('Mind Stone', 'stone'), copy('Grizzly Bears', 'bears'),
    copy('Hill Giant', 'giant'))
  const activate = (cardId: string, targetCardId: string) => activateLandAbility(seats, state, 1, cardId, 0, targetCardId) as any
  const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  const zone = (id: string) => ['handCards', 'battlefieldCards', 'graveyardCards'].find((name) =>
    seats[0][name].some((card: any) => card.id === id))
  return { seats, state, copy, activate, resolve, zone }
}

describe('activated graveyard targets with a mana value limit (GT6)', () => {
  it('returns an artifact card with mana value 1 or less, and refuses one with 2 (Auriok Salvagers)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Auriok Salvagers', 'salvagers'))
    expect(game.activate('salvagers', 'stone').ok).toBe(false)
    const activated = game.activate('salvagers', 'ring')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.zone('ring')).toBe('handCards')
  })

  it('returns a creature card with mana value 3 or less to the battlefield (Order of Whiteclay)', () => {
    const game = table()
    // {Q}: the Order must be tapped to untap it as a cost.
    game.seats[0].battlefieldCards.push({ ...game.copy('Order of Whiteclay', 'order'), rotation: 90 })
    expect(game.activate('order', 'giant').ok).toBe(false)
    const activated = game.activate('order', 'bears')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.zone('bears')).toBe('battlefieldCards')
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'order').rotation).toBe(0)
  })

  it('leaves cards over the limit out of the client target list', () => {
    const requirements = { requireArtifact: true, requireController: true, requireManaValueAtMost: 1 }
    expect(matchesTargetRequirements({ type_line: 'Artifact', cmc: 1 }, 1, 1, requirements)).toBe(true)
    expect(matchesTargetRequirements({ type_line: 'Artifact', cmc: 2 }, 1, 1, requirements)).toBe(false)
  })
})
