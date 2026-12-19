import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CK1: "Target land becomes the basic land type of your choice until end of
// turn" and "Each land you control becomes that type until end of turn",
// via native static definitions.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Reef Shaman', 'Grixis Illusionist', 'Terraformer', 'Shimmering Mirage', 'Forest',
    'Mountain', 'Karplusan Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Mountain', `library-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Resolve the top of the stack, naming `landType` when asked.
  const resolve = (landType: string) => {
    let result: any = resolveTopOfStack(seats, state)
    while (state.pendingKeywordChoice) {
      const choice = state.pendingKeywordChoice
      const decision = choice.decision ?? choice
      expect(decision.type).toBe('chooseOption')
      expect(decision.options.map((option: any) => option.value)).toEqual(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'])
      result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? choice.chooserSeatId, { value: landType })
    }
    expect(result.ok, result.error).toBe(true)
  }
  const typeLine = (seat: number, id: string) => deriveCardCharacteristics(
    seats[seat - 1].battlefieldCards.find((entry: any) => entry.id === id), state.continuousEffects, seats, state).typeLine
  return { seats, state, copy, resolve, typeLine }
}

describe('lands becoming a chosen basic land type', () => {
  it('makes any target land the chosen type until end of turn (Reef Shaman)', () => {
    const { seats, state, copy, resolve, typeLine } = table()
    seats[0].battlefieldCards.push(copy('Reef Shaman', 'shaman'))
    seats[1].battlefieldCards.push(copy('Karplusan Forest', 'karplusan', 2))
    const activated: any = activateLandAbility(seats, state, 1, 'shaman', 0, 'karplusan')
    expect(activated.ok, activated.error).toBe(true)
    resolve('Island')
    // 305.7: an Island now, without its printed mana abilities.
    expect(typeLine(2, 'karplusan')).toMatch(/— Island$/)
    expect(seats[0].battlefieldCards[0].rotation).toBe(90)
  })

  it('targets only a land you control (Grixis Illusionist)', () => {
    const { seats, state, copy, resolve, typeLine } = table()
    seats[0].battlefieldCards.push(copy('Grixis Illusionist', 'illusionist'), copy('Forest', 'forest'))
    seats[1].battlefieldCards.push(copy('Mountain', 'mountain', 2))
    expect(activateLandAbility(seats, state, 1, 'illusionist', 0, 'mountain').ok).toBe(false)
    const activated: any = activateLandAbility(seats, state, 1, 'illusionist', 0, 'forest')
    expect(activated.ok, activated.error).toBe(true)
    resolve('Swamp')
    expect(typeLine(1, 'forest')).toBe('Basic Land — Swamp')
    expect(typeLine(2, 'mountain')).toBe('Basic Land — Mountain')
  })

  it('makes each land you control the chosen type, not other players\' lands (Terraformer)', () => {
    const { seats, state, copy, resolve, typeLine } = table()
    seats[0].battlefieldCards.push(copy('Terraformer', 'terraformer'), copy('Forest', 'forest'), copy('Mountain', 'mountain'))
    seats[1].battlefieldCards.push(copy('Forest', 'their-forest', 2))
    const activated: any = activateLandAbility(seats, state, 1, 'terraformer', 0)
    expect(activated.ok, activated.error).toBe(true)
    expect(seats[0].manaCounters.colorless + seats[0].manaCounters.white + seats[0].manaCounters.blue
      + seats[0].manaCounters.black + seats[0].manaCounters.red + seats[0].manaCounters.green).toBe(53)
    resolve('Plains')
    expect(typeLine(1, 'forest')).toBe('Basic Land — Plains')
    expect(typeLine(1, 'mountain')).toBe('Basic Land — Plains')
    expect(typeLine(2, 'their-forest')).toBe('Basic Land — Forest')
  })

  it('changes the target land, then draws a card (Shimmering Mirage)', () => {
    const { seats, state, copy, resolve, typeLine } = table()
    seats[1].battlefieldCards.push(copy('Forest', 'forest', 2))
    const spell = copy('Shimmering Mirage', 'mirage')
    seats[0].handCards.push(spell)
    const cast: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'forest' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    resolve('Mountain')
    expect(typeLine(2, 'forest')).toBe('Basic Land — Mountain')
    expect(seats[0].handCards.map((entry: any) => entry.id)).toEqual(['library-1'])
  })
})
