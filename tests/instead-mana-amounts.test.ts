import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MA2: "Add {G}. If you control <permanents>, add {G}{G} instead": the
// larger amount is checked as the mana ability resolves.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Leafkin Druid', 'Raucous Audience', 'Ilysian Caryatid', 'Grizzly Bears',
    'Leatherback Baloth'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const tap = (cardId: string, color?: string) => {
    const activated: any = activateLandAbility(seats, state, 1, cardId, 0, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, color)
    expect(activated.ok, activated.error).toBe(true)
    // A mana ability resolves at once, without the stack (605.3b).
    expect(activated.manaAbilityResolved).toBe(true)
    expect(state.stack).toEqual([])
    return seats[0].manaCounters
  }
  return { seats, copy, tap }
}

describe('mana abilities that add more "instead" (MA2)', () => {
  it('adds {G}{G} with four or more creatures you control, else {G} (Leafkin Druid)', () => {
    const three = table()
    three.seats[0].battlefieldCards.push(three.copy('Leafkin Druid', 'druid'), three.copy('Grizzly Bears', 'a'),
      three.copy('Grizzly Bears', 'b'))
    // An opponent's creature doesn't count.
    three.seats[1].battlefieldCards.push(three.copy('Grizzly Bears', 'theirs', 2))
    expect(three.tap('druid')).toMatchObject({ green: 1 })
    const four = table()
    four.seats[0].battlefieldCards.push(four.copy('Leafkin Druid', 'druid'), four.copy('Grizzly Bears', 'a'),
      four.copy('Grizzly Bears', 'b'), four.copy('Grizzly Bears', 'c'))
    expect(four.tap('druid')).toMatchObject({ green: 2 })
  })

  it('adds {G}{G} while you control a creature with power 4 or greater (Raucous Audience)', () => {
    const small = table()
    small.seats[0].battlefieldCards.push(small.copy('Raucous Audience', 'audience'), small.copy('Grizzly Bears', 'bears'))
    small.seats[1].battlefieldCards.push(small.copy('Leatherback Baloth', 'their-baloth', 2))
    expect(small.tap('audience')).toMatchObject({ green: 1 })
    const big = table()
    big.seats[0].battlefieldCards.push(big.copy('Raucous Audience', 'audience'), big.copy('Leatherback Baloth', 'baloth'))
    expect(big.tap('audience')).toMatchObject({ green: 2 })
  })

  it('adds two mana of the chosen color instead of one (Ilysian Caryatid)', () => {
    const small = table()
    small.seats[0].battlefieldCards.push(small.copy('Ilysian Caryatid', 'caryatid'))
    expect(small.tap('caryatid', 'red')).toMatchObject({ red: 1 })
    const big = table()
    big.seats[0].battlefieldCards.push(big.copy('Ilysian Caryatid', 'caryatid'), big.copy('Leatherback Baloth', 'baloth'))
    expect(big.tap('caryatid', 'white')).toMatchObject({ white: 2, green: 0 })
  })
})
