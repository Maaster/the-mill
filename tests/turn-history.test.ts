import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { destroyPermanentForRules, sacrificePermanentForRules } from '../server/rules-state.mjs'
import { evaluateQuantity } from '../server/engine/quantities.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TW1: "this turn" counts from the turn history (server/engine/turn-history.mjs):
// permanents that entered, died or were sacrificed, as they were then; cards
// drawn and discarded; counters put on permanents.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Structural Assault', 'Fractal Anomaly', 'Recalibrate', 'Thoughtweft Charge',
    'Rise of the Dread Marn', 'Suspicious Detonation', 'Grizzly Bears', 'Llanowar Elves', 'Craw Wurm', 'Sol Ring',
    'Ornithopter', 'Island', 'Forest'])
})

function table(pool: Record<string, number> = {}) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6, 7, 8].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].manaCounters = { ...seats[0].manaCounters, ...pool }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatIndex: number, ...names: string[]) => names.map((name, index) => {
    const entry = copy(name, `bf-${seatIndex}-${seats[seatIndex].battlefieldCards.length}-${index}`, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(entry)
    return entry
  })
  // Events as the table reports them, through the same queue that records the history.
  const report = (...events: any[]) => queueTriggeredAbilities(seats, state, events)
  const enter = (seatIndex: number, name: string, extra: object = {}) => {
    const [entry] = put(seatIndex, name)
    Object.assign(entry, extra)
    report({ type: 'permanent-entered', cardId: entry.id, seatId: seatIndex + 1 })
    return entry
  }
  const value = (quantity: unknown) => evaluateQuantity({ seats, turnState: state,
    stackObject: { controllerSeatId: 1, sourceCardId: 'none' }, events: [] }, quantity)
  const cast = (name: string, targets: object = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities) as any
    if (!response.ok) return response
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    return response
  }
  return { seats, state, put, report, enter, value, cast }
}

describe('turn history', () => {
  it('counts entries, deaths, sacrifices, draws, discards and counters as they were, for this turn only', () => {
    const game = table()
    game.enter(0, 'Grizzly Bears')
    game.enter(0, 'Sol Ring')
    game.enter(1, 'Craw Wurm')
    const creature = { types: ['Creature'] }
    expect(game.value({ thisTurn: { event: 'entered', where: { ...creature, controller: 'you' } } })).toBe(1)
    expect(game.value({ thisTurn: { event: 'entered', where: creature } })).toBe(2)
    expect(game.value({ thisTurn: { event: 'entered', where: { anyTypes: ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Planeswalker'], controller: 'you' } } })).toBe(2)
    // "A face-down creature entered under your control" (Tunnel Tipster): as it entered.
    const faceDown = { thisTurn: { event: 'entered', where: { ...creature, not: { faceUp: true }, controller: 'you' } } }
    expect(game.value(faceDown)).toBe(0)
    game.enter(0, 'Llanowar Elves', { isMorphedFaceDown: true })
    expect(game.value(faceDown)).toBe(1)

    // A token creature dies too; a sacrificed creature is a death and a sacrifice.
    const [token] = game.put(0, 'Llanowar Elves')
    token.isToken = true
    const bears = game.seats[0].battlefieldCards.find((entry: any) => entry.name === 'Grizzly Bears')
    game.report(destroyPermanentForRules(game.seats, game.state, token.id).event, sacrificePermanentForRules(game.seats, game.state, bears.id).event)
    expect(game.value({ thisTurn: { event: 'putIntoGraveyardFromBattlefield', where: { ...creature, controller: 'you' } } })).toBe(2)
    expect(game.value({ thisTurn: { event: 'putIntoGraveyardFromBattlefield', where: { ...creature, token: false } } })).toBe(1)
    expect(game.value({ thisTurn: { event: 'sacrificed', players: 'you' } })).toBe(1)
    expect(game.value({ thisTurn: { event: 'sacrificed', players: 'opponents' } })).toBe(0)

    game.report({ type: 'card-drawn', seatId: 1, cardId: 'd1' }, { type: 'card-drawn', seatId: 1, cardId: 'd2' },
      { type: 'card-drawn', seatId: 2, cardId: 'd3' }, { type: 'card-discarded', seatId: 1, cardId: 'x1' })
    expect(game.value({ thisTurn: { event: 'drew', players: 'you' } })).toBe(2)
    expect(game.value({ thisTurn: { event: 'discarded', players: 'you' } })).toBe(1)

    const wurm = game.seats[1].battlefieldCards[0]
    const ring = game.seats[0].battlefieldCards.find((entry: any) => entry.name === 'Sol Ring')
    game.report({ type: 'counter-added', cardId: wurm.id, seatId: 2, counterType: '+1/+1', amount: 2 },
      { type: 'counter-added', cardId: ring.id, seatId: 1, counterType: 'charge', amount: 1 })
    expect(game.value({ thisTurn: { event: 'counterPut', counterType: '+1/+1' } })).toBe(2)
    expect(game.value({ thisTurn: { event: 'counterPut', counterType: '+1/+1', where: { controller: 'you' } } })).toBe(0)
    expect(game.value({ thisTurn: { event: 'counterPut' } })).toBe(3)

    // A new turn starts with an empty history.
    game.state.turnNumber = 3
    expect(game.value({ thisTurn: { event: 'drew', players: 'you' } })).toBe(0)
  })

  it('counts the artifacts it destroyed itself in the same resolution (Structural Assault)', () => {
    const game = table({ red: 2, colorless: 3 })
    game.put(0, 'Sol Ring', 'Ornithopter', 'Grizzly Bears')
    game.put(1, 'Craw Wurm')
    game.cast('Structural Assault')
    // Two artifacts went to the graveyard: 2 damage kills the Bears; the Wurm (6/4) survives with 2 damage.
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
    expect(game.seats[1].battlefieldCards[0].damageMarked).toBe(2)
  })

  it('creates a Fractal with a +1/+1 counter for each card you drew this turn (Fractal Anomaly)', () => {
    const game = table({ blue: 1 })
    game.report({ type: 'card-drawn', seatId: 1, cardId: 'd1' }, { type: 'card-drawn', seatId: 1, cardId: 'd2' },
      { type: 'card-drawn', seatId: 1, cardId: 'd3' }, { type: 'card-drawn', seatId: 2, cardId: 'd4' })
    game.cast('Fractal Anomaly')
    const fractal = game.seats[0].battlefieldCards.find((entry: any) => entry.name === 'Fractal')
    expect(fractal).toBeTruthy()
    expect(fractal.plusOneCounters).toBe(3)
  })

  it('draws a card only if you discarded a card this turn (Recalibrate)', () => {
    const without = table({ blue: 1, colorless: 1 })
    const [bears] = without.put(1, 'Grizzly Bears')
    without.cast('Recalibrate', { targetCardId: bears.id })
    expect(without.seats[0].handCards).toHaveLength(0)
    const discarded = table({ blue: 1, colorless: 1 })
    const [other] = discarded.put(1, 'Grizzly Bears')
    discarded.report({ type: 'card-discarded', seatId: 1, cardId: 'x1' })
    discarded.cast('Recalibrate', { targetCardId: other.id })
    expect(discarded.seats[1].handCards.map((entry: any) => entry.id)).toEqual([other.id])
    expect(discarded.seats[0].handCards).toHaveLength(1)
  })

  it('draws a card if a creature entered under your control this turn (Thoughtweft Charge)', () => {
    const game = table({ green: 1, colorless: 2 })
    const [bears] = game.put(0, 'Grizzly Bears')
    // An opponent's creature entering doesn't count.
    game.enter(1, 'Llanowar Elves')
    game.cast('Thoughtweft Charge', { targetCardId: bears.id })
    expect(game.seats[0].handCards).toHaveLength(0)
    game.enter(0, 'Llanowar Elves')
    game.seats[0].manaCounters = { ...game.seats[0].manaCounters, green: 1, colorless: 2 }
    game.cast('Thoughtweft Charge', { targetCardId: bears.id })
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it('creates a Zombie Berserker for each nontoken creature that died this turn (Rise of the Dread Marn)', () => {
    const game = table({ black: 1, colorless: 2 })
    const [bears] = game.put(0, 'Grizzly Bears')
    const [wurm] = game.put(1, 'Craw Wurm')
    const [token] = game.put(1, 'Llanowar Elves')
    token.isToken = true
    game.report(...[bears, wurm, token].map((entry) => destroyPermanentForRules(game.seats, game.state, entry.id).event))
    game.cast('Rise of the Dread Marn')
    expect(game.seats[0].battlefieldCards.filter((entry: any) => entry.name === 'Zombie Berserker')).toHaveLength(2)
  })

  it('costs {3} less once you sacrificed an artifact this turn (Suspicious Detonation)', () => {
    const game = table({ red: 1, colorless: 1 })
    const [target] = game.put(1, 'Grizzly Bears')
    const [ring] = game.put(0, 'Sol Ring')
    expect(game.cast('Suspicious Detonation', { targetCardId: target.id }).ok).toBe(false)
    game.seats[0].handCards = []
    game.report(sacrificePermanentForRules(game.seats, game.state, ring.id).event)
    expect(game.cast('Suspicious Detonation', { targetCardId: target.id }).ok).toBe(true)
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
  })
})
