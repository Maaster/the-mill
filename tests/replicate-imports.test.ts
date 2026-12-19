import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

// ED4: Replicate (702.56), imported: "When you cast this spell, copy it for
// each time you paid its replicate cost. You may choose new targets for the
// copies." The copies are made from the spell's last known information if it
// left the stack (707.10). Shattering Spree, Train of Thought.
let profiles: Map<string, any>
let cards: Map<string, any>

beforeAll(async () => {
  profiles = new Map((await loadCommanderCardProfiles(['Shattering Spree', 'Train of Thought'])).map((card: any) => [card.name, card]))
  cards = await loadCommanderCardMap(['Sol Ring', 'Mind Stone', 'Grizzly Bears'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    return resolved
  }
  const cast = (name: string, targets: Record<string, unknown>, replicateCount: number) => {
    const spell = { ...structuredClone(profiles.get(name)), id: `spell-${name}`, ownerSeatId: 1 }
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, { replicateCount })
    expect(response.ok, response.error).toBe(true)
    return response
  }
  return { seats, state, resolve, cast }
}

describe('Replicate on imported spells (ED4)', () => {
  it('copies Shattering Spree once per payment, and the copy may take a new target', () => {
    const game = table()
    game.seats[1].battlefieldCards.push({ ...structuredClone(cards.get('Sol Ring')), id: 'ring', ownerSeatId: 2 },
      { ...structuredClone(cards.get('Mind Stone')), id: 'stone', ownerSeatId: 2 })
    // {R} plus one replicate payment of {R}.
    game.seats[0].manaCounters.red = 2
    game.cast('Shattering Spree', { targetCardId: 'ring' }, 1)
    expect(game.seats[0].manaCounters.red).toBe(0)
    // The Replicate trigger, above the spell, puts one copy on the stack.
    game.resolve()
    const copy = game.state.stack.at(-1)
    expect(copy).toMatchObject({ spellCopy: true })
    // The copy asks for a new target: Mind Stone.
    expect(game.resolve()).toMatchObject({ waitingForChoice: true })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'stone' }).ok).toBe(true)
    while (game.state.stack.length) game.resolve()
    expect(game.seats[1].graveyardCards.map((card: any) => card.id).sort()).toEqual(['ring', 'stone'])
  })

  it('copies Train of Thought even when the original is countered in response (last known information)', () => {
    const game = table()
    game.seats[0].mainDeck.push(...['a', 'b', 'c'].map((id) => ({ ...structuredClone(cards.get('Grizzly Bears')), id, ownerSeatId: 1 })))
    game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 2 }
    const cast = game.cast('Train of Thought', {}, 1)
    // Counter the original while its Replicate trigger waits.
    expect(executeRuleInstruction(game.seats, game.state, { id: 'counterspell', kind: 'spell', controllerSeatId: 2,
      sourceCardId: 'counter-source', instructions: [], targets: [] },
    { type: 'effectProgram', program: [{ op: 'counter', stackObject: cast.stackObject.id }] }, [])).toBeNull()
    expect(game.state.stack.some((item: any) => item.id === cast.stackObject.id)).toBe(false)
    while (game.state.stack.length) game.resolve()
    // The copy drew one card; the countered original drew none.
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats[0].mainDeck).toHaveLength(2)
  })
})
