import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AD1: "can attack as though it didn't have defender [as long as ...]".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ogre Jailbreaker', 'Gruul Guildgate', 'Rolling Stones', 'Wall of Stone'])
})

// Seat 1 controls `mine` and tries to attack seat 2 with `attacker`.
function attacks(mine: string[][], attacker: string) {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].battlefieldCards.push(...mine.map(([name, id]) => copy(name, id)))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  refreshBattlefieldRuleEffects(seats, state)
  return declareAttacker(seats, state, 1, attacker, 2).ok
}

describe('attacking despite defender', () => {
  it('attacks only while its controller controls a Gate (Ogre Jailbreaker)', () => {
    expect(attacks([['Ogre Jailbreaker', 'ogre']], 'ogre')).toBe(false)
    expect(attacks([['Ogre Jailbreaker', 'ogre'], ['Gruul Guildgate', 'gate']], 'ogre')).toBe(true)
  })

  it('lets Walls attack (Rolling Stones)', () => {
    expect(attacks([['Wall of Stone', 'wall']], 'wall')).toBe(false)
    expect(attacks([['Wall of Stone', 'wall'], ['Rolling Stones', 'stones']], 'wall')).toBe(true)
  })
})
