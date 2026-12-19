import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, expireEndOfTurnEffects } from '../server/rules-engine.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CO3: suspect (rule 701.60): "When this creature enters, suspect it" (Person
// of Interest), "Gain control of target creature until end of turn. ...
// Suspect it." (Caught Red-Handed), "suspect enchanted creature" (Convenient
// Target), "Return target creature card from your graveyard to the
// battlefield. Suspect it." (It Doesn't Add Up) and "If any of them are
// suspected, they're no longer suspected." (Eliminate the Impossible). A
// suspected creature has menace and can't block for as long as it's
// suspected.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Person of Interest', 'Caught Red-Handed', 'Convenient Target', "It Doesn't Add Up",
    'Eliminate the Impossible', 'Grizzly Bears', 'Hill Giant', 'Murder'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const card = (id: string) => seats.flatMap((seat) => [...seat.battlefieldCards, ...seat.graveyardCards]).find((entry) => entry.id === id)
  const permanent = (name: string, id: string, seat: number, extra: any = {}) => {
    seats[seat - 1].battlefieldCards.push({ ...copy(name, id, seat), ...extra })
  }
  const cast = (name: string, choices: any = {}) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), choices, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const result: any = resolveTopOfStack(seats, state)
    expect(result.ok, result.error).toBe(true)
  }
  const enters = (id: string) => {
    const event = { type: 'permanent-entered', cardId: id, seatId: 1 }
    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))).toBe(1)
    const result: any = resolveTopOfStack(seats, state)
    expect(result.ok, result.error).toBe(true)
  }
  const keywords = (id: string) => deriveCardCharacteristics(card(id), state.continuousEffects, seats, state).keywords
  const suspected = (id: string) => state.continuousEffects.some((effect: any) => effect.designation === 'suspected'
    && effect.targetCardId === id)
  return { seats, state, card, permanent, cast, enters, keywords, suspected }
}

describe('suspect (CO3)', () => {
  it('suspects a creature as it enters: menace, and it can\'t block (Person of Interest)', () => {
    const game = table()
    game.permanent('Person of Interest', 'person', 1)
    game.enters('person')
    expect(game.suspected('person')).toBe(true)
    expect(game.keywords('person')).toEqual(expect.arrayContaining(['Menace', "Can't block"]))
    // It also created a 2/2 Detective, which isn't suspected.
    const detective = game.seats[0].battlefieldCards.find((entry: any) => entry.name === 'Detective')
    expect(detective).toBeTruthy()
    expect(game.keywords(detective.id)).not.toContain('Menace')
    // A suspected creature can't block.
    game.permanent('Grizzly Bears', 'bears-2', 2)
    Object.assign(game.state, { activeSeatId: 2, step: 'declareBlockers', attackers: [{ cardId: 'bears-2', defenderSeatId: 1 }] })
    expect((declareBlocker(game.seats, game.state, 1, 'person', 'bears-2') as any).ok).toBe(false)
    expect((declareBlocker(game.seats, game.state, 1, detective.id, 'bears-2') as any).ok).toBe(true)
  })

  it('stays suspected after the control effect ends, and stops being suspected when it leaves (Caught Red-Handed)', () => {
    const game = table()
    game.permanent('Hill Giant', 'giant-2', 2, { rotation: 90 })
    game.cast('Caught Red-Handed', { targetCardId: 'giant-2' })
    expect(game.seats[0].battlefieldCards.map((entry: any) => entry.id)).toContain('giant-2')
    expect(game.card('giant-2').rotation).toBe(0)
    expect(game.keywords('giant-2')).toEqual(expect.arrayContaining(['Haste', 'Menace', "Can't block"]))
    expireEndOfTurnEffects(game.state, game.seats)
    // Back with its owner, still suspected (it never left the battlefield).
    expect(game.seats[1].battlefieldCards.map((entry: any) => entry.id)).toContain('giant-2')
    expect(game.keywords('giant-2')).toEqual(expect.arrayContaining(['Menace', "Can't block"]))
    expect(game.keywords('giant-2')).not.toContain('Haste')
    game.cast('Murder', { targetCardId: 'giant-2' })
    expect(game.seats[1].graveyardCards.map((entry: any) => entry.id)).toContain('giant-2')
    expect(game.suspected('giant-2')).toBe(false)
  })

  it('suspects the enchanted creature (Convenient Target) and returns a creature card suspected (It Doesn\'t Add Up)', () => {
    const game = table()
    game.permanent('Grizzly Bears', 'bears-1', 1)
    game.permanent('Convenient Target', 'target-aura', 1, { attachedToCardId: 'bears-1' })
    game.enters('target-aura')
    expect(game.suspected('bears-1')).toBe(true)
    game.seats[0].graveyardCards.push({ ...structuredClone(cards.get('Hill Giant')), id: 'giant-1', ownerSeatId: 1 })
    game.cast("It Doesn't Add Up", { targetCardId: 'giant-1' })
    expect(game.seats[0].battlefieldCards.map((entry: any) => entry.id)).toContain('giant-1')
    expect(game.keywords('giant-1')).toEqual(expect.arrayContaining(['Menace', "Can't block"]))
  })

  it('ends suspicion of the creatures opponents control (Eliminate the Impossible)', () => {
    const game = table()
    game.permanent('Person of Interest', 'person-2', 2)
    game.permanent('Person of Interest', 'person-1', 1)
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    for (const [id, seatId] of [['person-2', 2], ['person-1', 1]] as const) {
      const event = { type: 'permanent-entered', cardId: id, seatId }
      queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
      expect((resolveTopOfStack(game.seats, game.state) as any).ok).toBe(true)
    }
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    expect(game.suspected('person-2') && game.suspected('person-1')).toBe(true)
    game.cast('Eliminate the Impossible')
    expect(game.suspected('person-2')).toBe(false)
    expect(game.keywords('person-2')).not.toContain("Can't block")
    // Your own suspected creature stays suspected.
    expect(game.suspected('person-1')).toBe(true)
  })
})
