import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EF4: "if this spell was cast from your hand / a graveyard" (the spell's cast
// zone), conditions on the source with Self anywhere or in alternatives,
// renowned, "didn't enter this turn", and the greatest power among
// creatures on the battlefield.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Retrieve the Esper', 'Ruthless Negotiation', 'Goblin Glory Chaser', 'Warchanter Skald',
    'Cactuar', 'Topple', 'Grizzly Bears', 'Hill Giant', 'Bonesplitter'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Grizzly Bears', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seat = 1) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  const resolveAll = () => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision
        const chooser = state.pendingKeywordChoice.chooserSeatId ?? 1
        const answer = decision?.type === 'chooseObjects' ? { cardIds: [decision.options[0].cardId ?? decision.options[0].id] } : { value: 'yes' }
        const answered: any = resolvePendingKeywordChoice(seats, state, chooser, answer)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // Cast from the hand, or (flashback) from the graveyard.
  const cast = (name: string, zone: 'hand' | 'graveyard', targets: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${name}-${zone}`)
    seats[0][zone === 'hand' ? 'handCards' : 'graveyardCards'].push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
      { sourceZone: zone })
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolveAll()
  }
  const view = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state) as any
  }
  return { seats, state, copy, put, cast, trigger, view, resolveAll }
}

describe('the zone a spell was cast from', () => {
  it('puts two +1/+1 counters on the Robot only when cast from a graveyard (Retrieve the Esper)', () => {
    const game = table()
    const robots = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Robot Warrior')
    game.cast('Retrieve the Esper', 'hand')
    expect(robots().map((card: any) => card.plusOneCounters ?? 0)).toEqual([0])
    game.cast('Retrieve the Esper', 'graveyard')
    expect(robots().map((card: any) => card.plusOneCounters ?? 0)).toEqual([0, 2])
  })

  it('draws only when cast from a graveyard (Ruthless Negotiation)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Hill Giant', 'giant', 2), game.copy('Grizzly Bears', 'bears', 2))
    game.cast('Ruthless Negotiation', 'hand', { targetSeatId: 2 })
    expect([game.seats[1].handCards.length, game.seats[0].handCards.length]).toEqual([1, 0])
    game.cast('Ruthless Negotiation', 'graveyard', { targetSeatId: 2 })
    expect([game.seats[1].handCards.length, game.seats[0].handCards.length]).toEqual([0, 1])
  })
})

describe('conditions on the source', () => {
  it('has menace only while renowned (Goblin Glory Chaser)', () => {
    const game = table()
    const chaser = game.put('Goblin Glory Chaser', 'chaser')
    expect(game.view(chaser).keywords).not.toContain('Menace')
    chaser.isRenowned = true
    expect(game.view(chaser).keywords).toContain('Menace')
  })

  it('makes a Dwarf Berserker as it becomes tapped only if it is enchanted or equipped (Warchanter Skald)', () => {
    const game = table()
    game.put('Warchanter Skald', 'skald')
    const dwarves = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Dwarf Berserker')
    game.trigger([{ type: 'permanent-became-tapped', cardId: 'skald', seatId: 1 }])
    expect(dwarves()).toHaveLength(0)
    const equipment = game.put('Bonesplitter', 'bonesplitter')
    equipment.attachedToCardId = 'skald'
    game.trigger([{ type: 'permanent-became-tapped', cardId: 'skald', seatId: 1 }])
    expect(dwarves()).toHaveLength(1)
  })

  it('returns to hand at your end step only if it didn\'t enter this turn (Cactuar)', () => {
    const game = table()
    const cactuar = game.put('Cactuar', 'cactuar')
    cactuar.enteredTurnNumber = 2
    game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('cactuar')
    cactuar.enteredTurnNumber = 1
    game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['cactuar'])
  })
})

describe('the greatest power among creatures on the battlefield', () => {
  it('can target only a creature with the greatest power (Topple)', () => {
    const game = table()
    game.put('Grizzly Bears', 'bears', 2)
    game.put('Hill Giant', 'giant', 2)
    const spell = game.copy('Topple', 'topple-bears')
    game.seats[0].handCards.push(spell)
    expect(castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bears' },
      getBattlefieldTriggeredAbilities).ok).toBe(false)
    game.cast('Topple', 'hand', { targetCardId: 'giant' })
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['giant'])
  })
})
