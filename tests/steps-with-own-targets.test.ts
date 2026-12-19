import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TG4: Fleshformer (a source pump, then a targeted step) and Undercity Uprising (deathtouch, then a fight).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Fleshformer', 'Undercity Uprising', 'Llanowar Elves', 'Craw Wurm', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const where = (id: string) => seats.flatMap((seat) => [...seat.battlefieldCards.map((card: any) => ['battlefield', card]),
    ...seat.graveyardCards.map((card: any) => ['graveyard', card])]).find(([, card]: any) => card.id === id)?.[0]
  return { seats, state, copy, where }
}

describe('steps with their own target', () => {
  it('pumps itself and gives the target -2/-2, only during your turn (Fleshformer)', () => {
    const { seats, state, copy, where } = table()
    seats[0].battlefieldCards.push(copy('Fleshformer', 'fleshformer'))
    seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2))
    state.activeSeatId = 2
    expect(activateLandAbility(seats, state, 1, 'fleshformer', 0, 'bears').ok).toBe(false)
    state.activeSeatId = 1
    const activated: any = activateLandAbility(seats, state, 1, 'fleshformer', 0, 'bears')
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(where('bears')).toBe('graveyard')
    const characteristics = deriveCardCharacteristics(seats[0].battlefieldCards[0], state.continuousEffects, seats, state)
    expect([characteristics.power, characteristics.toughness]).toEqual([4, 4])
    expect(characteristics.keywords).toContain('Fear')
  })

  it('gives your creatures deathtouch, then they fight (Undercity Uprising)', () => {
    const { seats, state, copy, where } = table()
    seats[0].battlefieldCards.push(copy('Llanowar Elves', 'elves'))
    seats[1].battlefieldCards.push(copy('Craw Wurm', 'wurm', 2))
    const spell = copy('Undercity Uprising', 'uprising')
    seats[0].handCards.push(spell)
    expect(castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'wurm', secondTargetCardId: 'elves' },
      getBattlefieldTriggeredAbilities, {}).ok).toBe(false)
    const cast: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell),
      { targetCardId: 'elves', secondTargetCardId: 'wurm' }, getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true)
    // The 1/1 deathtouch Elves deal 1 damage to the 6/4 Wurm, which dies; the Wurm kills the Elves.
    expect([where('elves'), where('wurm')]).toEqual(['graveyard', 'graveyard'])
  })

  it('still gives deathtouch when the creature to fight is gone (608.2b)', () => {
    const { seats, state, copy, where } = table()
    seats[0].battlefieldCards.push(copy('Llanowar Elves', 'elves'))
    seats[1].battlefieldCards.push(copy('Craw Wurm', 'wurm', 2))
    const spell = copy('Undercity Uprising', 'uprising')
    seats[0].handCards.push(spell)
    const cast: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell),
      { targetCardId: 'elves', secondTargetCardId: 'wurm' }, getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    seats[1].graveyardCards.push(seats[1].battlefieldCards.pop())
    while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(where('elves')).toBe('battlefield')
    expect(deriveCardCharacteristics(seats[0].battlefieldCards[0], state.continuousEffects, seats, state).keywords).toContain('Deathtouch')
  })
})
