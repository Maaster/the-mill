import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, performStateBasedActions, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Merge checks (round 13, damage-discard-draw): cards that convert only with
// that package and another merged, so neither package's tests cover them.
// Artistic Process: DX5 ("each creature you don't control") with the modal
// spell and token-haste forms; Ingris Stingerquill: DX1 (the attacker as the
// damage source) with an attack trigger of another creature; Lethal Vapors:
// DX6 ("any player may activate") with "you skip your next turn".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Artistic Process', 'Ingris Stingerquill', 'Lethal Vapors', 'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    performStateBasedActions(seats, state)
  }
  return { seats, state, copy, resolveAll }
}

describe('round-13 merge checks (damage-discard-draw)', () => {
  it('deals 2 damage to each creature you don\'t control in its second mode (Artistic Process)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'mine'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'p2-bears', 2), game.copy('Hill Giant', 'p2-giant', 2))
    game.seats[2].battlefieldCards.push(game.copy('Grizzly Bears', 'p3-bears', 3))
    const spell = game.copy('Artistic Process', 'process')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, 'process', getCardSpellDefinition(spell), {},
      getBattlefieldTriggeredAbilities, { modeIndexes: [1] })
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['mine'])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['p2-bears'])
    expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'p2-giant')?.damageMarked).toBe(2)
    expect(game.seats[2].graveyardCards.map((card: any) => card.id)).toEqual(['p3-bears'])
  })

  it('has each attacking creature you control deal 1 damage to each opponent (Ingris Stingerquill)', () => {
    const game = table()
    game.state.step = 'declareAttackers'
    game.seats[0].battlefieldCards.push(game.copy('Ingris Stingerquill', 'ingris'), game.copy('Grizzly Bears', 'bears'))
    const event = { type: 'creature-attacks', cardId: 'bears', seatId: 1, defenderSeatId: 2 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    game.resolveAll()
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 19, 19])
  })

  it('lets an opponent destroy it, and that player skips their next turn (Lethal Vapors)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Lethal Vapors', 'vapors'))
    game.state.prioritySeatId = 2
    const activated: any = activateLandAbility(game.seats, game.state, 2, 'vapors', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['vapors'])
    expect(game.state.skippedTurnSeatIds).toEqual([2])
  })
})

// Watchdog (round 13): keywords-effects-5 (KE2: "blocks each combat if able")
// with zone-changes-3 (ZN8: "creatures attacking you").
describe('Watchdog (merged packages)', () => {
  it('gives creatures attacking you -1/-0 only while it is untapped', async () => {
    const watchdogCards = await loadCommanderCardMap(['Watchdog', 'Hill Giant'])
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(watchdogCards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareBlockers',
      activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    seats[0].battlefieldCards.push(copy('Watchdog', 'watchdog', 1))
    seats[1].battlefieldCards.push(copy('Hill Giant', 'at-me', 2), copy('Hill Giant', 'at-other', 2))
    state.attackers = [{ cardId: 'at-me', seatId: 2, defenderSeatId: 1 }, { cardId: 'at-other', seatId: 2, defenderSeatId: 3 }]
    const power = (id: string) => {
      refreshBattlefieldRuleEffects(seats, state)
      return deriveCardCharacteristics(seats[1].battlefieldCards.find((card: any) => card.id === id), state.continuousEffects, seats, state).power
    }
    expect(power('at-me')).toBe(2)
    expect(power('at-other')).toBe(3)
    seats[0].battlefieldCards[0].rotation = 90
    expect(power('at-me')).toBe(3)
  })
})

// Go-Shintai of Life's Origin (round 13): small-bands-7 (SB2: "this or another
// nontoken <kind> you control enters") with keywords-tokens-6 (KT3: enchantment
// creature tokens). Metamorphosis Fanatic: zone-changes-3 (ZN2: returned "with a
// lifelink counter on it") with small-bands-7 (SB4: Miracle).
describe('Go-Shintai of Life\'s Origin and Metamorphosis Fanatic (merged packages)', () => {
  const setup = async (names: string[]) => {
    const pool = await loadCommanderCardMap(names)
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(pool.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const resolveAll = () => {
      while (state.stack.length) {
        const resolved: any = resolveTopOfStack(seats, state)
        expect(resolved.ok, resolved.error).toBe(true)
      }
    }
    const trigger = (event: any) => {
      queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
      resolveAll()
    }
    return { seats, state, copy, resolveAll, trigger }
  }

  it('creates a Shrine token when it or another nontoken Shrine enters, not when a token Shrine does (Go-Shintai)', async () => {
    const game = await setup(["Go-Shintai of Life's Origin"])
    game.seats[0].battlefieldCards.push(game.copy("Go-Shintai of Life's Origin", 'shintai'))
    game.trigger({ type: 'permanent-entered', cardId: 'shintai', seatId: 1 })
    const tokens = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Shrine' && card.isToken)
    expect(tokens()).toHaveLength(1)
    expect(tokens()[0].type_line ?? tokens()[0].typeLine).toMatch(/Enchantment Creature/)
    game.trigger({ type: 'permanent-entered', cardId: tokens()[0].id, seatId: 1 })
    expect(tokens()).toHaveLength(1)
  })

  it('returns a creature card with a lifelink counter on it as it enters (Metamorphosis Fanatic)', async () => {
    const game = await setup(['Metamorphosis Fanatic', 'Grizzly Bears'])
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'))
    const fanatic = game.copy('Metamorphosis Fanatic', 'fanatic')
    game.seats[0].handCards.push(fanatic)
    const cast: any = castSpell(game.seats, game.state, 1, 'fanatic', getCardSpellDefinition(fanatic), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    const { resolvePendingKeywordChoice } = await import('../server/rules-resolution.mjs')
    for (let guard = 0; guard < 10 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      if (game.state.pendingKeywordChoice) {
        const chosen: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'bears' })
        expect(chosen.ok, chosen.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    const bears = game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears')
    expect(bears).toBeTruthy()
    expect(bears.lifelinkCounters ?? bears.counters?.lifelink).toBe(1)
  })
})

// Blood Reckoning (round 13): triggers-6 (the attacking creature's controller)
// with lines-steps-misc's attack forms; Dreamstealer: triggers-6 (TT3: "that
// player discards that many cards") with keywords-tokens-6 (KT7: Eternalize).
describe('Blood Reckoning and Dreamstealer (merged packages)', () => {
  const setup = async (names: string[]) => {
    const pool = await loadCommanderCardMap([...names, 'Grizzly Bears', 'Forest'])
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(pool.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareAttackers',
      activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const { resolvePendingKeywordChoice } = await import('../server/rules-resolution.mjs')
    const fire = (event: any) => {
      queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
      for (let guard = 0; guard < 20 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
        if (state.pendingKeywordChoice) {
          const pending: any = state.pendingKeywordChoice
          const options = pending.decision?.options ?? pending.options ?? []
          const ids = options.map((option: any) => option.cardId ?? option.value).filter(Boolean)
          const min = pending.decision?.min ?? pending.decision?.count ?? 1
          const response: any = resolvePendingKeywordChoice(seats, state, pending.chooserSeatId ?? 1,
            pending.decision?.type === 'chooseObjects' ? { cardIds: ids.slice(0, min) } : { value: ids[0] ?? 'yes' })
          expect(response.ok, response.error).toBe(true)
          continue
        }
        const resolved: any = resolveTopOfStack(seats, state)
        expect(resolved.ok, resolved.error).toBe(true)
      }
    }
    return { seats, state, copy, fire }
  }

  it('makes the controller of a creature attacking you lose 1 life, not one attacking another player (Blood Reckoning)', async () => {
    const game = await setup(['Blood Reckoning'])
    game.seats[0].battlefieldCards.push(game.copy('Blood Reckoning', 'reckoning'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.fire({ type: 'creature-attacks', cardId: 'bears', seatId: 2, defenderSeatId: 3, targetSeatId: 3 })
    expect(game.seats[1].lifeTotal).toBe(20)
    game.fire({ type: 'creature-attacks', cardId: 'bears', seatId: 2, defenderSeatId: 1, targetSeatId: 1 })
    expect(game.seats[1].lifeTotal).toBe(19)
  })

  it('makes the damaged player discard as many cards as the combat damage (Dreamstealer)', async () => {
    const game = await setup(['Dreamstealer'])
    game.state.activeSeatId = 1
    game.state.step = 'combatDamage'
    game.seats[0].battlefieldCards.push(game.copy('Dreamstealer', 'stealer'))
    game.seats[1].handCards.push(game.copy('Forest', 'f1', 2), game.copy('Forest', 'f2', 2), game.copy('Forest', 'f3', 2))
    game.fire({ type: 'damage-dealt', sourceCardId: 'stealer', targetSeatId: 2, amount: 2, combatDamage: true })
    expect(game.seats[1].handCards).toHaveLength(1)
    expect(game.seats[1].graveyardCards).toHaveLength(2)
  })
})

// Jarl of the Forsaken (round 13): keywords-tokens-7 (KW6: Foretell on a
// permanent card) with effects-8's "dealt damage this turn" target.
describe('Jarl of the Forsaken (merged packages)', () => {
  it('offers only an opponent\'s creature dealt damage this turn, and destroys it', async () => {
    const pool = await loadCommanderCardMap(['Jarl of the Forsaken', 'Grizzly Bears'])
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(pool.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    seats[0].battlefieldCards.push(copy('Jarl of the Forsaken', 'jarl'))
    seats[1].battlefieldCards.push({ ...copy('Grizzly Bears', 'hurt', 2), damageMarked: 1, damagedTurnNumber: 2 },
      copy('Grizzly Bears', 'fresh', 2))
    const { triggerTargetView } = await import('./support/trigger-targets')
    const { resolvePendingKeywordChoice } = await import('../server/rules-resolution.mjs')
    const event = { type: 'permanent-entered', cardId: 'jarl', seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    expect((triggerTargetView(state)?.candidateCards ?? []).map((card: any) => card.id)).toEqual(['hurt'])
    const chosen: any = resolvePendingKeywordChoice(seats, state, 1, { value: 'hurt' })
    expect(chosen.ok, chosen.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['hurt'])
  })
})

// Disturbing Mirth, The Sackville-Bagginses (round 13): parameters-8 (PM5:
// "you may sacrifice ... If you do") with triggers-7 (TV5: sacrifice triggers);
// Ondu Spiritdancer: triggers-7 (TV6: "do this only once each turn") with
// effects-8's token copies.
describe('Disturbing Mirth, The Sackville-Bagginses and Ondu Spiritdancer (merged packages)', () => {
  const setup = async (names: string[]) => {
    const pool = await loadCommanderCardMap([...names, 'Grizzly Bears', 'Forest', 'Ornithopter'])
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(pool.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: Array.from({ length: 6 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const { resolvePendingKeywordChoice } = await import('../server/rules-resolution.mjs')
    const fire = (event: any, answer: (pending: any) => any) => {
      queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
      for (let guard = 0; guard < 20 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
        if (state.pendingKeywordChoice) {
          const response: any = resolvePendingKeywordChoice(seats, state, 1, answer(state.pendingKeywordChoice))
          expect(response.ok, response.error).toBe(true)
          continue
        }
        const resolved: any = resolveTopOfStack(seats, state)
        expect(resolved.ok, resolved.error).toBe(true)
      }
    }
    return { seats, state, copy, fire }
  }

  it('sacrifices another creature as it enters and draws two cards (Disturbing Mirth)', async () => {
    const game = await setup(['Disturbing Mirth'])
    game.seats[0].battlefieldCards.push(game.copy('Disturbing Mirth', 'mirth'), game.copy('Grizzly Bears', 'bears'))
    game.fire({ type: 'permanent-entered', cardId: 'mirth', seatId: 1 }, () => ({ cardIds: ['bears'] }))
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('sacrifices another artifact as it enters, then draws and creates a Treasure (The Sackville-Bagginses)', async () => {
    const game = await setup(['The Sackville-Bagginses'])
    game.seats[0].battlefieldCards.push(game.copy('The Sackville-Bagginses', 'bagginses'), game.copy('Ornithopter', 'thopter'))
    game.fire({ type: 'permanent-entered', cardId: 'bagginses', seatId: 1 }, () => ({ cardIds: ['thopter'] }))
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['thopter'])
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(1)
  })

  it('copies only the first enchantment that enters each turn (Ondu Spiritdancer)', async () => {
    const game = await setup(['Ondu Spiritdancer', 'Disturbing Mirth'])
    game.seats[0].battlefieldCards.push(game.copy('Ondu Spiritdancer', 'ondu'), game.copy('Disturbing Mirth', 'mirth-1'),
      game.copy('Disturbing Mirth', 'mirth-2'))
    const copies = () => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Disturbing Mirth')
    const answer = (pending: any) => pending.decision?.type === 'chooseObjects' ? { cardIds: [] } : { value: 'yes' }
    game.fire({ type: 'permanent-entered', cardId: 'mirth-1', seatId: 1 }, answer)
    expect(copies()).toHaveLength(1)
    game.fire({ type: 'permanent-entered', cardId: 'mirth-2', seatId: 1 }, answer)
    expect(copies()).toHaveLength(1)
  })
})
