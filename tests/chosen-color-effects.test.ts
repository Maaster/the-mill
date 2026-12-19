import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// FC3: "choose a color", then an effect on the chosen color: a creature
// becoming that color, or the permanents of that color destroyed, returned or
// dealt damage.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Rainbow Crow', 'Wild Mongrel', 'Root Greevil', 'Wash Out', 'Sudden Demise',
    'Pacifism', 'Arcane Teachings', 'Grizzly Bears', 'Hill Giant', 'Merfolk of the Pearl Trident', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string) => {
    const permanent = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  // Resolve the stack, naming `color` when asked.
  const resolveAll = (color: string) => {
    const prompts: string[] = []
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        prompts.push(choice.decision.prompt)
        expect(choice.decision.type).toBe('chooseOption')
        const answered = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId, { value: color })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return prompts
  }
  const cast = (name: string, id: string, xValue?: number) => {
    const spell = copy(name, id, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {},
      getBattlefieldTriggeredAbilities, xValue === undefined ? {} : { xValue })
    expect(response.ok, response.error).toBe(true)
  }
  const activate = (id: string, index = 0, extra?: unknown) => {
    const response: any = activateLandAbility(seats, state, 1, id, index, undefined, extra as any)
    expect(response.ok, response.error).toBe(true)
  }
  const colors = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state).colors
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, put, cast, activate, resolveAll, colors, ids }
}

describe('effects on a chosen color', () => {
  it('makes the creature the chosen color until end of turn (Rainbow Crow)', () => {
    const game = table()
    const crow = game.put(1, 'Rainbow Crow', 'crow')
    game.activate('crow')
    expect(game.resolveAll('red')).toEqual(['Choose a color.'])
    expect(game.colors(crow)).toEqual(['R'])
  })

  it('destroys only the enchantments of the chosen color (Root Greevil)', () => {
    const game = table()
    game.put(1, 'Root Greevil', 'greevil')
    game.put(2, 'Pacifism', 'pacifism')
    game.put(2, 'Arcane Teachings', 'teachings')
    game.activate('greevil')
    game.resolveAll('white')
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['pacifism'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['teachings'])
  })

  it('returns every permanent of the chosen color to its owner\'s hand (Wash Out)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Merfolk of the Pearl Trident', 'merfolk')
    game.put(2, 'Island', 'island')
    game.cast('Wash Out', 'wash')
    game.resolveAll('blue')
    // The Island is colorless: it stays.
    expect(game.ids(game.seats[1].handCards)).toEqual(['merfolk'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['island'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bears'])
  })

  it('deals X damage to each creature of the chosen color (Sudden Demise)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Hill Giant', 'giant')
    game.cast('Sudden Demise', 'demise', 3)
    game.resolveAll('red')
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['giant'])
    expect(game.seats[0].battlefieldCards[0].damageMarked).toBe(0)
  })
})
