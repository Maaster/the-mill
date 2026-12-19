import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, deriveCardCharacteristics, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SV4: "<this> deals N damage to each opponent" on the main line (Boltwave,
// Skull Rend, Crackling Doom, Fiery Confluence's and Ruinous Rampage's modes)
// and "one or more target creatures become <color> until end of turn" (Dwarven
// Song and its cycle: at least one target, any number).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Boltwave', 'Skull Rend', 'Crackling Doom', 'Fiery Confluence', 'Dwarven Song',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Island'])
})

function board(players = 3) {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = Array.from({ length: players }, (_, index) => index + 1).map((id) => ({ id, resumeToken: `seat-${id}`,
    lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (spell: string, targets: Record<string, unknown> = {}, choices: Record<string, unknown> = {}) => {
    const card = copy(spell, `${spell}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
  }
  // Answers each choice with its first option.
  const resolve = () => {
    for (let guard = 0; guard < 30 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        const option = choice.decision?.options?.[0]
        const answered = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId,
          { value: option?.value ?? '', ...(choice.decision?.type === 'chooseObjects' ? { values: [option?.value] } : {}) })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
    }
  }
  const colors = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state).colors
  return { seats, state, copy, cast, resolve, colors }
}

describe('damage to each opponent (SV4)', () => {
  it('deals 3 damage to each opponent and not to you (Boltwave)', () => {
    const game = board()
    expect(game.cast('Boltwave').ok).toBe(true)
    game.resolve()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 17, 17])
  })

  it('deals 2 damage to each opponent, then each discards two at random (Skull Rend)', () => {
    const game = board()
    for (const seat of game.seats.slice(1)) {
      seat.handCards.push(...['a', 'b', 'c'].map((suffix) => game.copy('Island', `island-${seat.id}-${suffix}`, seat.id)))
    }
    expect(game.cast('Skull Rend').ok).toBe(true)
    game.resolve()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 18, 18])
    expect(game.seats.slice(1).map((seat: any) => [seat.handCards.length, seat.graveyardCards.length])).toEqual([[1, 2], [1, 2]])
  })

  it('makes each opponent sacrifice a creature with the greatest power (Crackling Doom)', () => {
    const game = board()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2), game.copy('Craw Wurm', 'wurm', 2))
    game.seats[2].battlefieldCards.push(game.copy('Hill Giant', 'giant', 3))
    game.seats[0].battlefieldCards.push(game.copy('Craw Wurm', 'my-wurm', 1))
    expect(game.cast('Crackling Doom').ok).toBe(true)
    game.resolve()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 18, 18])
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(game.seats[2].battlefieldCards).toHaveLength(0)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['my-wurm'])
  })

  it('may choose the damage mode three times (Fiery Confluence)', () => {
    const game = board(2)
    const cast = game.cast('Fiery Confluence', {}, { modeIndexes: [1, 1, 1] })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 14])
  })
})

describe('one or more target creatures (SV4)', () => {
  it('turns each chosen creature red until end of turn, and needs at least one (Dwarven Song)', () => {
    const game = board(2)
    const bears = game.copy('Grizzly Bears', 'bears', 2)
    const giant = game.copy('Hill Giant', 'giant', 2)
    game.seats[1].battlefieldCards.push(bears, giant)
    expect(game.cast('Dwarven Song', { targetCardIds: [] }).ok).toBe(false)
    const cast = game.cast('Dwarven Song', { targetCardIds: ['bears', 'giant'] })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect([game.colors(bears), game.colors(giant)]).toEqual([['R'], ['R']])
    const summary = getCardSpellSummary(game.copy('Dwarven Song', 'song', 1), game.seats, game.state, 1)
    expect(summary.targetCount).toMatchObject({ min: 1 })
  })
})
