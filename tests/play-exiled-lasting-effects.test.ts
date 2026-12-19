import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MP2: "you may play it for as long as it remains exiled", "... for as long as
// you control <source>", and "mana of any type can be spent to cast them", on
// real catalog cards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Spelljack', 'Victor Mancha, Runaway', 'Shadow of the Enemy', 'Divination', 'Lightning Bolt',
    'Grizzly Bears'])
})

const FULL = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
const NONE = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => copy('Grizzly Bears', `deck-${id}-${index}`, id)), manaCounters: { ...FULL } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [],
    continuousEffects: [], replacementEffects: [] }
  const resolve = () => {
    for (let guard = 0; guard < 20 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        const answered: any = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId,
          choice.decision?.type === 'chooseObjects' ? { cardIds: [choice.decision.options[0].id] }
            : { value: choice.decision?.options?.[0]?.value })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const events = resolved.events ?? []
      if (events.length) queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
  }
  // Seat `seatId` casts a card from its hand (or, with `zone`, one already in exile); resolved unless `hold`.
  const cast = (card: any, seatId: number, target: Record<string, unknown> = {}, { zone, hold = false }: any = {}) => {
    if (!zone) seats[seatId - 1].handCards.push(card)
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), target, getBattlefieldTriggeredAbilities,
      zone ? { sourceZone: zone } : {})
    if (result.ok) {
      const events = result.events ?? []
      if (events.length) queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
      if (!hold) resolve()
    }
    return result
  }
  const exiled = (seatId: number, id: string) => seats[seatId - 1].exileCards.find((card: any) => card.id === id)
  return { seats, state, copy, cast, resolve, exiled }
}

describe('MP2: playing exiled cards for as long as they remain exiled / while you control the source', () => {
  it('Spelljack: the countered spell is exiled; its caster\'s opponent may cast it free in a later turn', () => {
    const game = table()
    Object.assign(game.state, { activeSeatId: 2 })
    const divination = game.copy('Divination', 'divination', 2)
    expect(game.cast(divination, 2, {}, { hold: true }).ok).toBe(true)
    expect(game.cast(game.copy('Spelljack', 'spelljack', 1), 1, { stackObjectId: game.state.stack.at(-1).id }).ok).toBe(true)
    expect(game.exiled(2, 'divination')).toBeDefined()
    Object.assign(game.state, { turnNumber: 5, activeSeatId: 1, prioritySeatId: 1, step: 'precombatMain' })
    game.seats[0].manaCounters = { ...NONE }
    const handBefore = game.seats[0].handCards.length
    const result = game.cast(game.exiled(2, 'divination'), 1, {}, { zone: 'landImpulse' })
    expect(result.ok, result.error).toBe(true)
    expect(game.seats[0].handCards.length).toBe(handBefore + 2)
  })

  it('Victor Mancha: the exiled card may be cast while you control Victor, and not after it leaves', () => {
    for (const keepVictor of [true, false]) {
      const game = table()
      game.seats[0].graveyardCards.push(game.copy('Lightning Bolt', 'bolt', 1))
      expect(game.cast(game.copy('Victor Mancha, Runaway', 'victor', 1), 1).ok).toBe(true)
      const bolt = game.exiled(1, 'bolt')
      expect(bolt).toBeDefined()
      if (!keepVictor) game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'victor')
      expect(game.cast(bolt, 1, { targetSeatId: 2 }, { zone: 'landImpulse' }).ok).toBe(keepVictor)
      expect(game.seats[1].lifeTotal).toBe(keepVictor ? 17 : 20)
    }
  })

  it('Shadow of the Enemy: a creature card exiled from a graveyard is cast with mana of any type', () => {
    const game = table()
    game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'bears', 2))
    expect(game.cast(game.copy('Shadow of the Enemy', 'shadow', 1), 1, { targetSeatId: 2 }).ok).toBe(true)
    game.seats[0].manaCounters = { ...NONE, colorless: 2 }
    const result = game.cast(game.exiled(1, 'bears') ?? game.exiled(2, 'bears'), 1, {}, { zone: 'landImpulse' })
    expect(result.ok, result.error).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('bears')
  })
})
