import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TK3: populate (701.36): choose a creature token you control and create a
// token that's a copy of it. With no creature token, nothing happens.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Horncaller's Chant", 'Nesting Dovehawk', 'Determined Iteration', 'Song of the Worldsoul',
    'Lightning Bolt', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // A creature token: a 2/2 Wolf.
  const wolf = (id: string) => ({ id, name: 'Wolf', type_line: 'Token Creature — Wolf', power: '2', toughness: '2', colors: ['G'],
    keywords: [], isToken: true, ownerSeatId: 1, rotation: 0, x: 0, y: 0, enteredTurnNumber: 1, mana_cost: '', cmc: 0,
    card_faces: [], tokens: [], oracle_text: '' })
  // Resolve everything; a choice of objects takes `pick` (the first option by default).
  const resolveAll = (pick?: string) => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision ?? state.pendingKeywordChoice
        const cardId = pick ?? decision.options[0].cardId
        const answered: any = resolvePendingKeywordChoice(seats, state, 1, { cardIds: [cardId] })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      // Resolution queues the triggers its events cause.
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const named = (name: string) => seats[0].battlefieldCards.filter((card: any) => card.name === name)
  return { seats, state, copy, wolf, resolveAll, cast, named }
}

describe('populate', () => {
  it('creates a Rhino, then copies the chosen creature token (Horncaller\'s Chant)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.wolf('wolf'))
    game.cast("Horncaller's Chant")
    // Choose the Wolf: one Rhino and two Wolves.
    game.resolveAll('wolf')
    expect(game.named('Rhino')).toHaveLength(1)
    const wolves = game.named('Wolf')
    expect(wolves).toHaveLength(2)
    expect(wolves.every((card: any) => card.isToken === true)).toBe(true)
  })

  it('does nothing with no creature token, then copies one; the copy enters and triggers Nesting Dovehawk', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Nesting Dovehawk', 'dovehawk'))
    game.state.step = 'beginningOfCombat'
    const events = [{ type: 'beginning-of-combat', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    // No creature token yet: the populate does nothing.
    game.resolveAll()
    expect(game.seats[0].battlefieldCards).toHaveLength(1)
    game.seats[0].battlefieldCards.push(game.wolf('wolf'))
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolveAll()
    expect(game.named('Wolf')).toHaveLength(2)
    // "Whenever a creature token you control enters": the copy entered.
    expect(game.named('Nesting Dovehawk')[0].plusOneCounters).toBe(1)
  })

  it('gives the copy haste and sacrifices it at the next end step (Determined Iteration)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Determined Iteration', 'iteration'), game.wolf('wolf'))
    game.state.step = 'beginningOfCombat'
    const events = [{ type: 'beginning-of-combat', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolveAll()
    const copy = game.named('Wolf').find((card: any) => card.id !== 'wolf')
    expect(copy).toBeDefined()
    expect(deriveCardCharacteristics(copy, game.state.continuousEffects, game.seats, game.state).keywords).toContain('Haste')
    expect(copy.sacrificeAtNextEndStepTurnNumber).toBe(game.state.turnNumber)
  })

  it('populates whenever you cast a spell, only from creature tokens you control (Song of the Worldsoul)', () => {
    const game = table()
    // A nontoken creature isn't a choice.
    game.seats[0].battlefieldCards.push(game.copy('Song of the Worldsoul', 'song'), game.copy('Grizzly Bears', 'bears'), game.wolf('wolf'))
    game.cast('Lightning Bolt', { targetSeatId: 2 })
    game.resolveAll()
    expect(game.named('Wolf')).toHaveLength(2)
    expect(game.named('Grizzly Bears')).toHaveLength(1)
    expect(game.seats[1].lifeTotal).toBe(17)
  })
})
