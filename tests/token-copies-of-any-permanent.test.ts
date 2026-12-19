import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EF1: token copies of a permanent of any type (707.2), several copies, a
// tapped copy, the copy's exceptions (707.9b), and populate as a spell's or
// ability's effect.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Relm's Sketching", 'Spitting Image', 'Urza, Prince of Kroog', 'Orthion, Hero of Lavabrink',
    'Rebuild the City', 'The Jolly Balloon Man', 'Wake the Reflections', 'Compy Swarm', 'Sol Ring', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seat = 1) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  const resolveAll = (pick?: string) => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision ?? state.pendingKeywordChoice
        const answered: any = resolvePendingKeywordChoice(seats, state, 1, { cardIds: [pick ?? decision.options[0].cardId] })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, targets: Record<string, unknown> = {}, choices: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
      choices)
    expect(response.ok, response.error).toBe(true)
  }
  const activate = (cardId: string, index: number, targetCardId?: string) => {
    const response: any = activateLandAbility(seats, state, 1, cardId, index, targetCardId)
    expect(response.ok, response.error).toBe(true)
  }
  const tokens = () => seats[0].battlefieldCards.filter((card: any) => card.isToken)
  const view = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, put, resolveAll, cast, activate, tokens, view }
}

describe('token copies of any permanent', () => {
  it('copies an opponent\'s artifact and land (Relm\'s Sketching)', () => {
    const game = table()
    game.put('Sol Ring', 'ring', 2)
    game.put('Forest', 'forest', 2)
    game.cast("Relm's Sketching", { targetCardId: 'ring' })
    game.resolveAll()
    game.cast("Relm's Sketching", { targetCardId: 'forest' })
    game.resolveAll()
    expect(game.tokens().map((card: any) => card.name)).toEqual(['Sol Ring', 'Forest'])
    expect(game.seats[1].battlefieldCards).toHaveLength(2)
  })

  it('copies an opponent\'s creature with "target creature" (Spitting Image)', () => {
    const game = table()
    game.put('Grizzly Bears', 'bears', 2)
    game.cast('Spitting Image', { targetCardId: 'bears' }, { hybridManaPayments: ['green', 'green'] })
    game.resolveAll()
    expect(game.tokens().map((card: any) => card.name)).toEqual(['Grizzly Bears'])
  })

  it('copies an artifact as a 1/1 Soldier artifact creature (Urza, Prince of Kroog)', () => {
    const game = table()
    game.put('Urza, Prince of Kroog', 'urza')
    game.put('Sol Ring', 'ring')
    game.activate('urza', 0, 'ring')
    game.resolveAll()
    const [token] = game.tokens()
    const view: any = game.view(token)
    expect(token.name).toBe('Sol Ring')
    expect(view.typeLine).toMatch(/^Artifact Creature — Soldier$/)
    // 1/1, and +2/+2 from Urza's static ability.
    expect([view.power, view.toughness]).toEqual([3, 3])
  })

  it('creates five hasty copies, sacrificed at the next end step (Orthion, Hero of Lavabrink)', () => {
    const game = table()
    game.put('Orthion, Hero of Lavabrink', 'orthion')
    game.put('Grizzly Bears', 'bears')
    game.activate('orthion', 1, 'bears')
    game.resolveAll()
    const copies = game.tokens()
    expect(copies.map((card: any) => card.name)).toEqual(Array(5).fill('Grizzly Bears'))
    expect(copies.every((card: any) => card.sacrificeAtNextEndStepTurnNumber === 2)).toBe(true)
    expect(copies.every((card: any) => (game.view(card) as any).keywords.includes('Haste'))).toBe(true)
  })

  it('makes three 3/3 land creatures with vigilance and menace (Rebuild the City)', () => {
    const game = table()
    game.put('Forest', 'forest')
    game.cast('Rebuild the City', { targetCardId: 'forest' })
    game.resolveAll()
    const copies = game.tokens()
    expect(copies).toHaveLength(3)
    for (const card of copies) {
      const view: any = game.view(card)
      expect(view.typeLine).toMatch(/\bLand Creature\b.*\bForest\b/)
      expect([view.power, view.toughness]).toEqual([3, 3])
      expect(view.keywords).toEqual(expect.arrayContaining(['Vigilance', 'Menace']))
    }
  })

  it('makes a red Balloon copy in addition to its colors and types (The Jolly Balloon Man)', () => {
    const game = table()
    game.put('The Jolly Balloon Man', 'balloon-man')
    game.put('Grizzly Bears', 'bears')
    game.activate('balloon-man', 0, 'bears')
    game.resolveAll()
    const [token] = game.tokens()
    const view: any = game.view(token)
    expect(view.typeLine).toBe('Creature — Bear Balloon')
    expect(view.colors).toEqual(['G', 'R'])
    expect([view.power, view.toughness]).toEqual([1, 1])
    expect(view.keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))
    expect(token.sacrificeAtNextEndStepTurnNumber).toBe(2)
  })

  it('populates as a spell (Wake the Reflections)', () => {
    const game = table()
    game.cast('Wake the Reflections')
    game.resolveAll()
    expect(game.tokens()).toHaveLength(0)
    game.seats[0].battlefieldCards.push({ id: 'wolf', name: 'Wolf', type_line: 'Token Creature — Wolf', power: '2', toughness: '2',
      colors: ['G'], keywords: [], isToken: true, ownerSeatId: 1, rotation: 0, x: 0, y: 0, enteredTurnNumber: 1, mana_cost: '', cmc: 0,
      card_faces: [], tokens: [], oracle_text: '' })
    game.cast('Wake the Reflections')
    game.resolveAll('wolf')
    expect(game.tokens().map((card: any) => card.name)).toEqual(['Wolf', 'Wolf'])
  })

  it('creates a tapped copy of itself at your end step only after a creature died (Compy Swarm)', () => {
    const game = table()
    game.put('Compy Swarm', 'compy')
    const endStep = () => {
      const events = [{ type: 'turn-end-step-begins', seatId: 1 }]
      queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
      game.resolveAll()
    }
    endStep()
    expect(game.tokens()).toHaveLength(0)
    game.state.creaturesDiedThisTurn = 1
    endStep()
    const [token] = game.tokens()
    expect(token.name).toBe('Compy Swarm')
    expect(token.rotation).toBe(90)
  })
})
