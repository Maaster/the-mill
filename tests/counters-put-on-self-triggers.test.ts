import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TN2: "whenever one or more +1/+1 counters are put on this creature": once
// for each putting of counters on it, at most once a turn when the text says so.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dusk Legion Duelist', 'Herd Baloth', 'Generous Pup', 'Battlegrowth',
    "Dromoka's Gift", 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((n) => ({ ...structuredClone(cards.get('Forest')), id: `library-${id}-${n}`, ownerSeatId: id })),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string) => {
    const permanent = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolveAll = () => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const choice = state.pendingKeywordChoice
        const decision = choice.decision ?? choice
        const options = decision.options ?? decision.candidates ?? []
        const answer = decision.type === 'yesNo' ? { value: 'yes' }
          : decision.type === 'chooseOption' ? { value: options[0].value }
            : { cardIds: options.slice(0, decision.min ?? 1).map((option: any) => option.cardId ?? option.id ?? option.value) }
        const answered = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? choice.chooserSeatId, answer)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // Seat `caster` casts `name` (targeting `targetCardId`) and resolves it;
  // returns how many abilities triggered while it resolved.
  const cast = (caster: number, name: string, targetCardId?: string) => {
    const spell = copy(name, `spell-${name}-${state.stack.length}-${Math.random()}`, caster)
    seats[caster - 1].handCards.push(spell)
    state.prioritySeatId = caster
    const response: any = castSpell(seats, state, caster, spell.id, getCardSpellDefinition(spell),
      targetCardId ? { targetCardId } : {}, getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    const queued = state.stack.length
    resolveAll()
    return queued
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, put, cast, ids }
}

describe('counters-put-on-this triggers', () => {
  it('draws a card once each turn (Dusk Legion Duelist)', () => {
    const game = table()
    const duelist = game.put(1, 'Dusk Legion Duelist', 'duelist')
    expect(game.cast(1, 'Battlegrowth', 'duelist')).toBe(1)
    expect(duelist.plusOneCounters).toBe(1)
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.cast(1, 'Battlegrowth', 'duelist')).toBe(0)
    expect(duelist.plusOneCounters).toBe(2)
    expect(game.seats[0].handCards).toHaveLength(1)
    game.state.turnNumber = 3
    expect(game.cast(1, 'Battlegrowth', 'duelist')).toBe(1)
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('creates one Beast for four counters put at once, and not for another creature\'s counters (Herd Baloth)', () => {
    const game = table()
    const baloth = game.put(1, 'Herd Baloth', 'baloth')
    expect(game.cast(1, "Dromoka's Gift")).toBe(1)
    expect(baloth.plusOneCounters).toBe(4)
    const beasts = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Beast')
    expect(beasts()).toHaveLength(1)
    game.put(1, 'Grizzly Bears', 'bear')
    expect(game.cast(1, 'Battlegrowth', 'bear')).toBe(0)
    expect(beasts()).toHaveLength(1)
  })

  it('puts a counter on each other creature you control, once each turn (Generous Pup)', () => {
    const game = table()
    const pup = game.put(1, 'Generous Pup', 'pup')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    const theirs = game.put(2, 'Grizzly Bears', 'their-bear')
    expect(game.cast(1, 'Battlegrowth', 'pup')).toBe(1)
    expect(pup.plusOneCounters).toBe(1)
    expect(bear.plusOneCounters).toBe(1)
    expect(theirs.plusOneCounters ?? 0).toBe(0)
  })
})
