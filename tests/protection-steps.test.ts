import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SU2: "gains protection from the color of your choice (from red, from the
// chosen color) until end of turn" (702.16): the color is chosen as the ability
// resolves, and a source of that color can't target the creature.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Knight of Dawn', 'Keeper of Kookus', 'Brave the Elements', 'Feat of Resistance',
    'Shock', 'Savannah Lions', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  // Resolve the stack, answering each color choice with `color`.
  const resolveAll = (color?: string) => {
    for (let guard = 0; state.stack.length > 0 || state.pendingKeywordChoice; guard += 1) {
      expect(guard).toBeLessThan(10)
      if (state.pendingKeywordChoice) {
        expect(state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseOption', chooserSeatId: 1 })
        const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value: color })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, seatId: number, targets: any = {}) => {
    const spell = copy(name, `${name}-spell`, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    return castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities) as any
  }
  const keywords = (permanent: any) => deriveCardCharacteristics(permanent, state.continuousEffects, seats, state).keywords
  return { seats, state, put, resolveAll, cast, keywords }
}

describe('protection from a color until end of turn', () => {
  it('protects Knight of Dawn from the chosen color, so a red spell cannot target it', () => {
    const game = table()
    const knight = game.put('Knight of Dawn', 'knight')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'knight', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll('red')
    expect(game.keywords(knight)).toContain('Protection from red')
    expect(game.keywords(knight)).not.toContain('Protection from blue')
    expect(game.cast('Shock', 2, { targetCardId: 'knight' }).ok).toBe(false)
  })

  it('protects Keeper of Kookus from red without a choice', () => {
    const game = table()
    const keeper = game.put('Keeper of Kookus', 'keeper')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'keeper', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.keywords(keeper)).toContain('Protection from red')
  })

  it('protects only your white creatures from the chosen color (Brave the Elements)', () => {
    const game = table()
    const lions = game.put('Savannah Lions', 'lions')
    const bears = game.put('Grizzly Bears', 'bears')
    const theirLions = game.put('Savannah Lions', 'their-lions', 2)
    expect(game.cast('Brave the Elements', 1).ok).toBe(true)
    game.resolveAll('red')
    expect(game.keywords(lions)).toContain('Protection from red')
    expect(game.keywords(bears)).not.toContain('Protection from red')
    expect(game.keywords(theirLions)).not.toContain('Protection from red')
    expect(game.cast('Shock', 2, { targetCardId: 'bears' }).ok).toBe(true)
  })

  it('puts a +1/+1 counter on the target, which gains protection from the chosen color (Feat of Resistance)', () => {
    const game = table()
    const bears = game.put('Grizzly Bears', 'bears')
    expect(game.cast('Feat of Resistance', 1, { targetCardId: 'bears' }).ok).toBe(true)
    game.resolveAll('green')
    expect(bears.counters?.['+1/+1'] ?? bears.plusOneCounters).toBe(1)
    expect(game.keywords(bears)).toContain('Protection from green')
  })
})
