import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { applyPermanentsEnterTapped, getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KC3: Raid — "This creature enters with a +1/+1 counter on it if you attacked
// this turn", however it enters; and a permanent put onto the battlefield
// without being cast wasn't kicked (KA6).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Goblin Boarders', 'Storm Fleet Aerialist', 'Academy Drake'])
})

function table(attackedBySeatId: number | null) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'postcombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
    attackedCreatureEntriesThisTurn: attackedBySeatId === null ? [] : [{ cardId: 'attacker', seatId: attackedBySeatId }] }
  const cast = (name: string) => {
    const spell = { ...structuredClone(cards.get(name)), id: 'spell', ownerSeatId: 1 }
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length) expect((resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    const permanent = seats[0].battlefieldCards.find((card: any) => card.id === 'spell')
    return { permanent, power: Number(deriveCardCharacteristics(permanent, state.continuousEffects, seats, state).power) }
  }
  // Put onto the battlefield without casting it (a "return it to the battlefield" effect).
  const putOntoBattlefield = (name: string) => {
    const permanent = { ...structuredClone(cards.get(name)), id: 'put', ownerSeatId: 1, rotation: 0, enteredTurnNumber: 2 }
    seats[0].battlefieldCards.push(permanent)
    applyPermanentsEnterTapped(seats, [{ type: 'permanent-entered', cardId: 'put', seatId: 1 }], state)
    return permanent
  }
  return { cast, putOntoBattlefield }
}

describe('raid entry counters', () => {
  it('Goblin Boarders enters with a +1/+1 counter only if you attacked this turn', () => {
    const attacked = table(1).cast('Goblin Boarders')
    expect(attacked.permanent.plusOneCounters).toBe(1)
    expect(attacked.power).toBe(Number(cards.get('Goblin Boarders').power) + 1)
    expect(table(null).cast('Goblin Boarders').permanent.plusOneCounters ?? 0).toBe(0)
  })

  it('an opponent\'s attack doesn\'t count (Storm Fleet Aerialist)', () => {
    expect(table(2).cast('Storm Fleet Aerialist').permanent.plusOneCounters ?? 0).toBe(0)
    expect(table(1).cast('Storm Fleet Aerialist').permanent.plusOneCounters).toBe(1)
  })

  it('applies when the creature is put onto the battlefield without being cast', () => {
    expect(table(1).putOntoBattlefield('Goblin Boarders').plusOneCounters).toBe(1)
    expect(table(null).putOntoBattlefield('Goblin Boarders').plusOneCounters ?? 0).toBe(0)
  })

  it('a kicker counter needs the kicked spell: put onto the battlefield, Academy Drake has none', () => {
    expect(table(1).putOntoBattlefield('Academy Drake').plusOneCounters ?? 0).toBe(0)
  })
})
