import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MY5: "This spell has flash as long as <condition>" on instants and sorceries
// (checked as the spell is cast), "<this spell> is colorless", "this creature
// can't be blocked as long as / if you've cast <spells> this turn", and "as
// long as an opponent has cast a spell this turn, you may cast spells as
// though they had flash".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Crashing Tide', 'Mutual Destruction', 'Ghostfire', 'Haunting Figment',
    'Illvoi Infiltrator', 'Captain Mar-Vell, Space-Born', 'Slitherwisp', 'Spectral Sailor', 'Merfolk Looter',
    'Grizzly Bears', 'Hill Giant', 'Opt', 'Island'])
})

function table({ activeSeatId = 1, step = 'precombatMain' } = {}) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step,
    activeSeatId, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (seatId: number, name: string, id: string, targets: any = {}, costs?: any) => {
    const spell = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    return castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
      ...(costs ? [{ costs }] : [])) as any
  }
  const add = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const resolve = () => resolveTopOfStack(seats, state) as any
  return { seats, state, cast, add, resolve }
}

describe('a spell that has flash as long as ...', () => {
  it("casts Crashing Tide on an opponent's turn only while you control a Merfolk", () => {
    const game = table({ activeSeatId: 2 })
    game.add(2, 'Grizzly Bears', 'bears')
    game.seats[0].manaCounters.blue = 3
    const refused = game.cast(1, 'Crashing Tide', 'tide-1', { targetCardId: 'bears' })
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/sorcery/i)
    game.add(1, 'Merfolk Looter', 'looter')
    const response = game.cast(1, 'Crashing Tide', 'tide-2', { targetCardId: 'bears' })
    expect(response.ok, response.error).toBe(true)
    expect(game.resolve().ok).toBe(true)
    expect(game.seats[1].handCards.map((card: any) => card.id)).toContain('bears')
  })

  it('casts Mutual Destruction at instant speed only while you control a permanent with flash', () => {
    const game = table({ activeSeatId: 2 })
    game.add(1, 'Grizzly Bears', 'mine')
    game.add(2, 'Hill Giant', 'giant')
    game.seats[0].manaCounters.black = 2
    const costs = { payments: [{ cardIds: ['mine'] }] }
    const refused = game.cast(1, 'Mutual Destruction', 'md-1', { targetCardId: 'giant' }, costs)
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/sorcery/i)
    game.add(1, 'Spectral Sailor', 'sailor')
    const response = game.cast(1, 'Mutual Destruction', 'md-2', { targetCardId: 'giant' }, costs)
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('mine')
  })

  it('casts Ghostfire, a colorless spell', () => {
    const game = table()
    game.seats[0].manaCounters.red = 3
    const response = game.cast(1, 'Ghostfire', 'ghostfire', { targetSeatId: 2 })
    expect(response.ok, response.error).toBe(true)
    expect(game.state.stack.at(-1).cardSnapshot?.colors ?? []).toEqual([])
    expect(game.resolve().ok).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(17)
  })
})

describe("can't be blocked after casting spells this turn", () => {
  const blockSetup = (attacker: string) => {
    const game = table()
    game.add(1, attacker, 'attacker')
    game.add(2, 'Grizzly Bears', 'blocker')
    game.seats[0].manaCounters.blue = 2
    return game
  }
  const block = (game: ReturnType<typeof table>) => {
    Object.assign(game.state, { stack: [], step: 'declareBlockers', prioritySeatId: 2, attackers: [{ cardId: 'attacker', defenderSeatId: 2 }] })
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return declareBlocker(game.seats, game.state, 2, 'blocker', 'attacker') as any
  }

  it('makes Haunting Figment unblockable once you cast an instant', () => {
    expect(block(blockSetup('Haunting Figment')).ok).toBe(true)
    const game = blockSetup('Haunting Figment')
    const opt = game.cast(1, 'Opt', 'opt')
    expect(opt.ok, opt.error).toBe(true)
    expect(block(game).ok).toBe(false)
  })

  it('makes Illvoi Infiltrator unblockable only after two spells', () => {
    const casting = (count: number) => {
      const game = blockSetup('Illvoi Infiltrator')
      for (let index = 0; index < count; index += 1) {
        expect(game.cast(1, 'Opt', `opt-${index}`).ok).toBe(true)
        game.state.stack = []
      }
      return game
    }
    expect(block(casting(1)).ok).toBe(true)
    expect(block(casting(2)).ok).toBe(false)
  })
})

describe('casting spells as though they had flash', () => {
  it("lets you cast a creature spell on an opponent's turn once an opponent cast a spell (Captain Mar-Vell)", () => {
    const game = table({ activeSeatId: 2 })
    game.add(1, 'Captain Mar-Vell, Space-Born', 'marvell')
    game.seats[0].manaCounters.green = 4
    expect(game.cast(1, 'Grizzly Bears', 'bears-1').ok).toBe(false)
    game.seats[1].manaCounters.blue = 1
    const opt = game.cast(2, 'Opt', 'their-opt')
    expect(opt.ok, opt.error).toBe(true)
    const bears = game.cast(1, 'Grizzly Bears', 'bears-2')
    expect(bears.ok, bears.error).toBe(true)
  })

  it('draws and drains when you cast another spell with flash (Slitherwisp)', () => {
    const game = table()
    game.add(1, 'Slitherwisp', 'wisp')
    game.seats[0].manaCounters.blue = 2
    const sailor = game.cast(1, 'Spectral Sailor', 'sailor')
    expect(sailor.ok, sailor.error).toBe(true)
    const hand = game.seats[0].handCards.length
    expect(game.resolve().ok).toBe(true)
    expect(game.seats[0].handCards.length).toBe(hand + 1)
    expect(game.seats[1].lifeTotal).toBe(19)
  })
})
