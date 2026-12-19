import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility, createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice }
  from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

// AS1: cards whose Oracle text requires explicit authored overrides, fixed with
// authored scripts (Totentanz, Swarm Piper; Stockpiling Celebrant), each with
// its own permanent spell.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Totentanz, Swarm Piper', 'Stockpiling Celebrant', 'Murder', 'Grizzly Bears',
    'Sol Ring', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (seatId: number, name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    const response: any = castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
  }
  const view = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state) as any
  }
  return { seats, state, copy, cast, resolve, view }
}

const rats = (seat: any) => seat.battlefieldCards.filter((card: any) => card.name === 'Rat')

describe('Totentanz, Swarm Piper', () => {
  it('is cast for {1}{B}{R}', () => {
    const game = table()
    game.cast(1, 'Totentanz, Swarm Piper', 'totentanz')
    expect(game.seats[0].manaCounters).toMatchObject({ black: 8, red: 8 })
    game.resolve()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('totentanz')
  })

  it('creates a Rat when another nontoken creature you control dies, but not for an opponent\'s creature', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Totentanz, Swarm Piper', 'totentanz'), game.copy('Grizzly Bears', 'bears'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'enemy-bears', 2))
    game.cast(1, 'Murder', 'murder-1', { targetCardId: 'enemy-bears' })
    game.resolve()
    expect(game.state.stack).toHaveLength(0)
    expect(rats(game.seats[0])).toHaveLength(0)

    game.cast(1, 'Murder', 'murder-2', { targetCardId: 'bears' })
    game.resolve()
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    expect(rats(game.seats[0])).toHaveLength(1)
    expect(game.view(rats(game.seats[0])[0]).keywords).toContain('Can\'t block')

    // A token creature dying doesn't trigger it ...
    game.cast(1, 'Murder', 'murder-3', { targetCardId: rats(game.seats[0])[0].id })
    game.resolve()
    expect(game.state.stack).toHaveLength(0)
    // ... Totentanz itself dying does.
    game.cast(1, 'Murder', 'murder-4', { targetCardId: 'totentanz' })
    game.resolve()
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    expect(rats(game.seats[0])).toHaveLength(1)
  })

  it('gives deathtouch only to an attacking Rat you control', () => {
    const game = table()
    const totentanz = game.copy('Totentanz, Swarm Piper', 'totentanz')
    game.seats[0].battlefieldCards.push(totentanz)
    // Make a Rat for each player: Totentanz's controller's from its trigger.
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.cast(1, 'Murder', 'murder', { targetCardId: 'bears' })
    game.resolve()
    game.resolve()
    const myRat = rats(game.seats[0])[0]
    const enemyRat = { ...structuredClone(myRat), id: 'enemy-rat', ownerSeatId: 2, controllerSeatId: 2 }
    game.seats[1].battlefieldCards.push(enemyRat)
    game.state.step = 'declareAttackers'

    // The opponent's attacking Rat isn't a legal target.
    game.state.activeSeatId = 2
    game.state.attackers = [{ cardId: 'enemy-rat', attackerSeatId: 2, defenderSeatId: 1 }]
    const refused: any = activateLandAbility(game.seats, game.state, 1, 'totentanz', 0, 'enemy-rat')
    expect(refused.ok).toBe(false)
    expect(game.view(enemyRat).keywords ?? []).not.toContain('Deathtouch')

    // A Rat of yours that isn't attacking isn't either.
    const idle: any = activateLandAbility(game.seats, game.state, 1, 'totentanz', 0, myRat.id)
    expect(idle.ok).toBe(false)

    // Your attacking Rat is.
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.state.attackers = [{ cardId: myRat.id, attackerSeatId: 1, defenderSeatId: 2 }]
    const pump: any = activateLandAbility(game.seats, game.state, 1, 'totentanz', 0, myRat.id)
    expect(pump.ok, pump.error).toBe(true)
    game.resolve()
    expect(game.view(myRat).keywords).toContain('Deathtouch')
  })
})

describe('Stockpiling Celebrant', () => {
  function enter() {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sol Ring', 'ring'), game.copy('Island', 'island'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'enemy-bears', 2))
    game.cast(1, 'Stockpiling Celebrant', 'celebrant')
    game.resolve()
    // Another nonland permanent you control: not the Island, the opponent's creature or the Celebrant.
    expect(targetCardIds(game.state)).toEqual(['ring'])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'ring' }).ok).toBe(true)
    return game
  }

  it('returns the target to its owner\'s hand, then scries 2', () => {
    const game = enter()
    game.resolve()
    expect(game.state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1, decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' }).ok).toBe(true)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toContain('ring')
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).not.toContain('ring')
    // The scry 2 is open.
    expect(game.state.pendingInspectionSeatId).toBe(1)
    expect(game.seats[0]).toMatchObject({ pendingInspection: 'scry', pendingInspectionCount: 2 })
  })

  it('does nothing when you decline', () => {
    const game = enter()
    game.resolve()
    expect(game.state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1, decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'no' }).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('ring')
    expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    expect(game.state.pendingInspectionSeatId).toBeUndefined()
    expect(game.state.stack).toHaveLength(0)
  })
})
