import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KA7: "you may draw a card. If you do, discard a card." (optional draw-then-discard)
// and "target creature loses flying until end of turn" (targeted keyword removal).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Riddlesmith', 'Sol Ring', 'Downdraft', 'Serra Angel', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const answer = (response: any) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, response)
    expect(answered.ok, answered.error).toBe(true)
    resolve()
  }
  const put = (seat: number, name: string, id: string) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  const castArtifact = () => {
    const ring = copy('Sol Ring', 'ring', 1)
    seats[0].handCards.push(ring, copy('Island', 'island', 1))
    const response: any = castSpell(seats, state, 1, ring.id, getCardSpellDefinition(ring), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  return { seats, state, put, resolve, answer, castArtifact }
}

describe('may draw, then discard', () => {
  it('Riddlesmith: drawing a card makes you discard one', () => {
    const game = table()
    game.put(1, 'Riddlesmith', 'riddlesmith')
    game.castArtifact()
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo' })
    game.answer({ value: 'yes' })
    expect(game.seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['deck-1-3', 'island'])
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption' })
    expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value).sort()).toEqual(['deck-1-3', 'island'])
    game.answer({ value: 'island' })
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['deck-1-3'])
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['island'])
  })

  it('Riddlesmith: declining draws and discards nothing', () => {
    const game = table()
    game.put(1, 'Riddlesmith', 'riddlesmith')
    game.castArtifact()
    game.answer({ value: 'no' })
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['island'])
    expect(game.seats[0].graveyardCards).toEqual([])
  })
})

describe('loses a keyword', () => {
  it('Downdraft: target creature loses flying until end of turn', () => {
    const game = table()
    const downdraft = game.put(1, 'Downdraft', 'downdraft')
    const angel = game.put(2, 'Serra Angel', 'angel')
    const activated: any = activateLandAbility(game.seats, game.state, 1, downdraft.id, 0, angel.id)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    const keywords = () => deriveCardCharacteristics(angel, game.state.continuousEffects, game.seats, game.state).keywords
    expect(keywords()).not.toContain('Flying')
    expect(keywords()).toContain('Vigilance')
  })
})
