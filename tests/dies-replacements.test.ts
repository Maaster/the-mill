import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RM1: "if <it> would die, exile it [put it on top of its owner's library] instead" (614.1, 700.4), through the
// shared replacement store, for a creature that dies to damage (the state-based action) or is destroyed.
let cards: Map<string, any>

const NAMES = ['Gloomshrieker', 'Gravebane Zombie', "Misery's Shadow", 'Grizzly Bears', 'Lightning Bolt', 'Murder', 'Island']

beforeAll(async () => {
  cards = await loadCommanderCardMap(NAMES)
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    return card
  }
  const cast = (spellName: string, targetCardId: string) => {
    const spell = copy(spellName, `${spellName}-${targetCardId}`, 1)
    seats[0].handCards.push(spell)
    const result: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId },
      getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    return resolved
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, put, cast, ids }
}

describe('RM1: "would die" replacements', () => {
  it('Gloomshrieker is exiled instead of dying to damage, and the event is not a death', () => {
    const game = table()
    game.put(1, 'Gloomshrieker', 'shrieker').damageMarked = 1
    const resolved = game.cast('Lightning Bolt', 'shrieker')
    expect(game.ids(game.seats[0].exileCards)).toContain('shrieker')
    expect(game.ids(game.seats[0].graveyardCards)).not.toContain('shrieker')
    expect((resolved.events ?? []).some((event: any) => event.type === 'creature-died' && event.cardId === 'shrieker')).toBe(false)
  })

  it('Gloomshrieker is exiled instead when destroyed', () => {
    const game = table()
    game.put(1, 'Gloomshrieker', 'shrieker')
    game.cast('Murder', 'shrieker')
    expect(game.ids(game.seats[0].exileCards)).toContain('shrieker')
    expect(game.ids(game.seats[0].graveyardCards)).not.toContain('shrieker')
  })

  it('Gravebane Zombie goes on top of its owner\'s library instead of dying', () => {
    const game = table()
    game.put(1, 'Gravebane Zombie', 'zombie')
    game.cast('Lightning Bolt', 'zombie')
    expect(game.seats[0].mainDeck.at(-1)?.id).toBe('zombie')
    expect(game.ids(game.seats[0].graveyardCards)).not.toContain('zombie')
    game.put(1, 'Gravebane Zombie', 'zombie-2')
    game.cast('Murder', 'zombie-2')
    expect(game.seats[0].mainDeck.at(-1)?.id).toBe('zombie-2')
  })

  it("Misery's Shadow exiles an opponent's creature that would die, not your own", () => {
    const game = table()
    game.put(1, "Misery's Shadow", 'shadow')
    game.put(2, 'Grizzly Bears', 'their-bear')
    game.put(2, 'Grizzly Bears', 'their-other-bear')
    game.put(1, 'Grizzly Bears', 'my-bear')
    game.cast('Lightning Bolt', 'their-bear')
    game.cast('Murder', 'their-other-bear')
    game.cast('Lightning Bolt', 'my-bear')
    expect(game.ids(game.seats[1].exileCards)).toEqual(expect.arrayContaining(['their-bear', 'their-other-bear']))
    expect(game.ids(game.seats[1].graveyardCards)).not.toContain('their-bear')
    expect(game.ids(game.seats[0].graveyardCards)).toContain('my-bear')
  })
})
