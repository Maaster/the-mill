import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PM4: mana spendable only on spells of a type ("an Elf creature spell"), or
// on spells and abilities of a creature type ("a Dinosaur spell or an ability
// of a Dinosaur source"), as the engine's typed mana restrictions.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Gnarlroot Trapper", "Ixalli's Lorekeeper", 'Llanowar Elves', 'Grizzly Bears',
    "Huatli's Snubhorn"])
})

const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
const withColor = (color: string): any[] => [...Array(11).fill(undefined), color]

function table(source: string) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: { ...EMPTY } }))
  seats[0].battlefieldCards.push(copy(source, 'source'))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const tap = (color?: string) => {
    const response: any = activateLandAbility(seats, state, 1, 'source', 0, ...(color ? withColor(color) : []))
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, {}) as any
  }
  return { seats, tap, cast }
}

describe('typed mana restrictions (PM4)', () => {
  it("spends Gnarlroot Trapper's mana on an Elf creature spell only", () => {
    const game = table('Gnarlroot Trapper')
    game.tap()
    expect(game.seats[0].lifeTotal).toBe(19)
    expect(game.seats[0].restrictedManaCounters['creature-spell-type:elf'].green).toBe(1)
    game.seats[0].manaCounters = { ...EMPTY, colorless: 1 }
    expect(game.cast('Grizzly Bears').ok).toBe(false)
    game.seats[0].manaCounters = { ...EMPTY }
    const elves = game.cast('Llanowar Elves')
    expect(elves.ok, elves.error).toBe(true)
    expect(game.seats[0].restrictedManaCounters['creature-spell-type:elf'].green).toBe(0)
  })

  it("spends Ixalli's Lorekeeper's mana on a Dinosaur spell, not on another creature spell", () => {
    const game = table("Ixalli's Lorekeeper")
    game.tap('white')
    expect(game.seats[0].restrictedManaCounters['chosen-type:dinosaur'].white).toBe(1)
    game.seats[0].manaCounters = { ...EMPTY, green: 1 }
    expect(game.cast('Grizzly Bears').ok).toBe(false)
    game.seats[0].manaCounters = { ...EMPTY, colorless: 1 }
    const snubhorn = game.cast("Huatli's Snubhorn")
    expect(snubhorn.ok, snubhorn.error).toBe(true)
  })
})
