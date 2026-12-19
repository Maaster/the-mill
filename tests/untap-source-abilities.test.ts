import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCardActivatedAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TG1: "{U}: Untap this creature." and its relatives, via native definitions.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Soliton', 'Benthicore', 'Colossus of Sardia', 'Chained Brute', 'Grizzly Bears',
    'Merfolk of the Pearl Trident', 'Nantuko Shade', 'Ethersworn Adjudicator'])
})

function table(step = 'precombatMain') {
  const copy = (name: string, id: string, rotation = 0) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step,
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  return { seats, state, copy }
}

describe('untapping the source', () => {
  it('untaps the tapped creature for {U} (Soliton)', () => {
    const { seats, state, copy } = table()
    seats[0].battlefieldCards.push(copy('Soliton', 'soliton', 90))
    const activated: any = activateLandAbility(seats, state, 1, 'soliton', 0)
    expect(activated.ok, activated.error).toBe(true)
    expect(seats[0].manaCounters.blue).toBe(8)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards[0].rotation).toBe(0)
  })

  it('taps two Merfolk to untap itself, which gains shroud (Benthicore)', () => {
    const { seats, state, copy } = table()
    seats[0].battlefieldCards.push(copy('Benthicore', 'benthicore', 90), copy('Merfolk of the Pearl Trident', 'merfolk-a'),
      copy('Merfolk of the Pearl Trident', 'merfolk-b'))
    // The cost's untapped Merfolk come as one cost payment (costPayments, the last argument).
    const pay = (cardIds: string[]) => activateLandAbility(seats, state, 1, 'benthicore', 0, ...Array(23).fill(undefined),
      [{ cardIds }]) as any
    expect(pay(['merfolk-a']).ok).toBe(false)
    const activated = pay(['merfolk-a', 'merfolk-b'])
    expect(activated.ok, activated.error).toBe(true)
    expect(seats[0].battlefieldCards.filter((entry: any) => entry.id.startsWith('merfolk')).map((entry: any) => entry.rotation))
      .toEqual([90, 90])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards[0].rotation).toBe(0)
    expect(deriveCardCharacteristics(seats[0].battlefieldCards[0], state.continuousEffects, seats, state).keywords)
      .toContain('Shroud')
  })

  it('can be activated only during your upkeep (Colossus of Sardia)', () => {
    const main = table()
    main.seats[0].battlefieldCards.push(main.copy('Colossus of Sardia', 'colossus', 90))
    expect(activateLandAbility(main.seats, main.state, 1, 'colossus', 0).ok).toBe(false)
    const upkeep = table('upkeep')
    upkeep.seats[0].battlefieldCards.push(upkeep.copy('Colossus of Sardia', 'colossus', 90))
    const activated: any = activateLandAbility(upkeep.seats, upkeep.state, 1, 'colossus', 0)
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(upkeep.seats, upkeep.state).ok).toBe(true)
    expect(upkeep.seats[0].battlefieldCards[0].rotation).toBe(0)
  })

  it('sacrifices another creature to untap (Chained Brute)', () => {
    const { seats, state, copy } = table()
    seats[0].battlefieldCards.push(copy('Chained Brute', 'brute', 90), copy('Grizzly Bears', 'bears'))
    expect(activateLandAbility(seats, state, 1, 'brute', 0, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, ['brute']).ok).toBe(false)
    const activated: any = activateLandAbility(seats, state, 1, 'brute', 0, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, ['bears'])
    expect(activated.ok, activated.error).toBe(true)
    expect(seats[0].graveyardCards.map((entry: any) => entry.id)).toEqual(['bears'])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards[0].rotation).toBe(0)
  })

  // 602.1, 302.6: being tapped stops only abilities with {T} in their cost.
  it('activates a tapped permanent\'s abilities without {T}, but not one with {T}', () => {
    const { seats, state, copy } = table()
    seats[0].battlefieldCards.push(copy('Nantuko Shade', 'shade', 90), copy('Ethersworn Adjudicator', 'adjudicator', 90),
      copy('Grizzly Bears', 'bears'))
    const pumped: any = activateLandAbility(seats, state, 1, 'shade', 0)
    expect(pumped.ok, pumped.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(seats[0].battlefieldCards[0], state.continuousEffects, seats, state).power).toBe(3)
    const abilities = getCardActivatedAbilities(seats[0].battlefieldCards[1], seats)
    const destroyIndex = abilities.findIndex((ability: any) => ability.cost.tap === true)
    const untapIndex = abilities.findIndex((ability: any) => ability.cost.tap !== true)
    expect(activateLandAbility(seats, state, 1, 'adjudicator', destroyIndex, 'bears').ok).toBe(false)
    const untapped: any = activateLandAbility(seats, state, 1, 'adjudicator', untapIndex)
    expect(untapped.ok, untapped.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards[1].rotation).toBe(0)
  })
})
