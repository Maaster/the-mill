import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MZ2: "unless that player pays {1}", "that player may pay {2}. If the player
// does", "unless any player pays {2}": the named player (or each player in
// turn order) may pay the mana as the step resolves.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Rhystic Study', 'Unifying Theory', 'Soul Barrier', 'Wild Might', 'Flay',
    'Forest', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 4 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const castEvent = (seatId: number, typeLine = 'Instant') => ({ type: 'spell-cast', cardId: `spell-${seatId}`, seatId,
    controllerSeatId: seatId, typeLine, cardSnapshot: { id: `spell-${seatId}`, type_line: typeLine, keywords: [] } })
  const trigger = (event: any) => {
    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))).toBe(1)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    return resolved
  }
  const answer = (seatId: number, value: string) => {
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, { value })
    expect(response.ok, response.error).toBe(true)
  }
  return { seats, state, copy, castEvent, trigger, answer }
}

describe('unless a player pays mana', () => {
  it('asks the casting opponent to pay {1}; if they don\'t, you may draw (Rhystic Study)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Rhystic Study', 'study'))
    game.trigger(game.castEvent(2))
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'payCost', chooserSeatId: 2, canPay: true,
      mana: { generic: 1 } })
    game.answer(2, 'decline')
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    game.answer(1, 'yes')
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it('draws nothing when the opponent pays {1} (Rhystic Study)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Rhystic Study', 'study'))
    game.trigger(game.castEvent(2))
    game.answer(2, 'pay')
    expect(game.seats[1].manaCounters.colorless).toBe(4)
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.seats[0].handCards).toHaveLength(0)
  })

  it('lets the casting player pay {2} to draw (Unifying Theory)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Unifying Theory', 'theory'))
    game.trigger(game.castEvent(2))
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'payCost', chooserSeatId: 2 })
    game.answer(2, 'pay')
    expect([game.seats[1].handCards.length, game.seats[1].manaCounters.colorless, game.seats[0].handCards.length]).toEqual([1, 3, 0])
  })

  it('makes the caster of a creature spell lose 2 life unless they pay {2} (Isolation Cell)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Soul Barrier', 'cell'))
    game.trigger(game.castEvent(2, 'Creature — Bear'))
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'payCost', chooserSeatId: 2 })
    game.answer(2, 'decline')
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('offers the payment to each player in turn order until one pays (Wild Might)', () => {
    const game = table()
    const bears = game.copy('Grizzly Bears', 'bears')
    game.seats[0].battlefieldCards.push(bears)
    const spell = game.copy('Wild Might', 'might')
    game.seats[0].manaCounters.green = 1
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bears' })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'payCost', chooserSeatId: 1 })
    game.answer(1, 'decline')
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'payCost', chooserSeatId: 2 })
    game.answer(2, 'pay')
    expect(game.seats[1].manaCounters.colorless).toBe(3)
    const pumped = deriveCardCharacteristics(bears, game.state.continuousEffects, game.seats, game.state)
    expect([pumped.power, pumped.toughness]).toEqual([3, 3])
  })

  it('gives the additional +4/+4 when nobody pays (Wild Might)', () => {
    const game = table()
    const bears = game.copy('Grizzly Bears', 'bears')
    game.seats[0].battlefieldCards.push(bears)
    const spell = game.copy('Wild Might', 'might')
    game.seats[0].manaCounters.green = 1
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bears' })
    expect(cast.ok, cast.error).toBe(true)
    resolveTopOfStack(game.seats, game.state)
    game.answer(1, 'decline')
    game.answer(2, 'decline')
    const pumped = deriveCardCharacteristics(bears, game.state.continuousEffects, game.seats, game.state)
    expect([pumped.power, pumped.toughness]).toEqual([7, 7])
  })

  it('discards another card at random unless the targeted player pays {1} (Flay)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Forest', 'h1', 2), game.copy('Forest', 'h2', 2), game.copy('Forest', 'h3', 2))
    const spell = game.copy('Flay', 'flay')
    game.seats[0].manaCounters.black = 1
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(game.seats[1].handCards).toHaveLength(2)
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'payCost', chooserSeatId: 2 })
    game.answer(2, 'decline')
    expect(game.seats[1].handCards).toHaveLength(1)
  })
})
