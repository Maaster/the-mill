import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SU1: "... gets +X/+0 until end of turn. Sacrifice (destroy) it at the
// beginning of the next end step": a delayed triggered ability at the next end
// step (603.7) removes the pumped permanent.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Soulshriek', 'Pyric Salamander', 'Crazed Armodon', 'Brackwater Elemental',
    'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 4, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (name: string, id: string) => {
    const permanent = copy(name, id)
    seats[0].battlefieldCards.push(permanent)
    return permanent
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const advance = () => {
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, advanced.turnState)
  }
  // From the postcombat main phase to the end step, resolving its triggers.
  const toEndStep = () => {
    state.step = 'postcombatMain'
    advance()
    expect(state.step).toBe('endStep')
    resolveAll()
  }
  const power = (permanent: any) => deriveCardCharacteristics(permanent, state.continuousEffects, seats, state).power
  const onBattlefield = (id: string) => seats[0].battlefieldCards.some((card: any) => card.id === id)
  const inGraveyard = (id: string) => seats[0].graveyardCards.some((card: any) => card.id === id)
  return { seats, state, copy, put, resolveAll, advance, toEndStep, power, onBattlefield, inGraveyard }
}

describe('a pump sacrificed or destroyed at the beginning of the next end step', () => {
  it('pumps the target creature you control, then sacrifices it at the end step (Soulshriek)', () => {
    const game = table()
    const bears = game.put('Grizzly Bears', 'bears')
    game.seats[0].graveyardCards.push(game.copy('Hill Giant', 'dead-giant'), game.copy('Grizzly Bears', 'dead-bears'))
    const spell = game.copy('Soulshriek', 'soulshriek')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bears' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(game.power(bears)).toBe(4)
    expect(game.onBattlefield('bears')).toBe(true)
    game.toEndStep()
    expect(game.onBattlefield('bears')).toBe(false)
    expect(game.inGraveyard('bears')).toBe(true)
  })

  it("refuses an opponent's creature as Soulshriek's target", () => {
    const game = table()
    const giant = game.copy('Hill Giant', 'giant', 2)
    game.seats[1].battlefieldCards.push(giant)
    const spell = game.copy('Soulshriek', 'soulshriek')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'giant' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok).toBe(false)
  })

  it('sacrifices the source at the end step after its pump (Pyric Salamander)', () => {
    const game = table()
    const salamander = game.put('Pyric Salamander', 'salamander')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'salamander', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.power(salamander)).toBe(2)
    game.toEndStep()
    expect(game.inGraveyard('salamander')).toBe(true)
  })

  it('destroys the source at the end step (Crazed Armodon)', () => {
    const game = table()
    const armodon = game.put('Crazed Armodon', 'armodon')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'armodon', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.power(armodon)).toBe(6)
    expect(armodon.destroyAtNextEndStepTurnNumber).toBe(4)
    game.toEndStep()
    expect(game.inGraveyard('armodon')).toBe(true)
  })

  it('marks Brackwater Elemental for sacrifice when it attacks', () => {
    const game = table()
    const elemental = game.put('Brackwater Elemental', 'elemental')
    const event = { type: 'creature-attacks', cardId: 'elemental', seatId: 1 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event],
      getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    game.resolveAll()
    expect(elemental.sacrificeAtNextEndStepTurnNumber).toBe(4)
    game.toEndStep()
    expect(game.inGraveyard('elemental')).toBe(true)
  })

  it('leaves a creature that did not attack alone (Brackwater Elemental)', () => {
    const game = table()
    const elemental = game.put('Brackwater Elemental', 'elemental')
    game.toEndStep()
    expect(elemental.sacrificeAtNextEndStepTurnNumber).toBeUndefined()
    expect(game.onBattlefield('elemental')).toBe(true)
  })
})
