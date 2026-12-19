import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// B2C: "the number of colors among permanents you control" and "the number of
// differently named lands you control", checked by number.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Elemental Spectacle', 'All-Fates Scroll', 'Audience with Trostani', 'Grizzly Bears', 'Llanowar Elves',
    'Prodigal Sorcerer', 'Lightning Bolt', 'Sol Ring', 'Raging Goblin', 'Forest', 'Island', 'Mountain'])
})

function table(pool: Record<string, number> = {}) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6, 7, 8].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].manaCounters = { ...seats[0].manaCounters, ...pool }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatIndex: number, ...names: string[]) => names.map((name, index) => {
    const entry = copy(name, `bf-${seatIndex}-${seats[seatIndex].battlefieldCards.length}-${index}`, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(entry)
    return entry
  })
  return { seats, state, copy, put }
}

describe('colors and names among permanents', () => {
  it('creates a 5/5 for each color among permanents you control (Elemental Spectacle)', () => {
    const game = table({ green: 1, colorless: 5 })
    // Green twice, blue, colorless; the opponent's red creature doesn't count.
    game.put(0, 'Grizzly Bears', 'Llanowar Elves', 'Prodigal Sorcerer', 'Sol Ring', 'Forest')
    game.put(1, 'Raging Goblin')
    const spell = game.copy('Elemental Spectacle', 'spectacle')
    game.seats[0].handCards.push(spell)
    const response = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {},
      getBattlefieldTriggeredAbilities) as any
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.filter((entry: any) => entry.name === 'Elemental')).toHaveLength(2)
  })

  it('draws a card for each differently named land you control (All-Fates Scroll)', () => {
    const game = table({ colorless: 7 })
    const [scroll] = game.put(0, 'All-Fates Scroll', 'Forest', 'Forest', 'Island', 'Mountain')
    game.put(1, 'Island')
    const response: any = activateLandAbility(game.seats, game.state, 1, scroll.id, 1)
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(3)
  })

  it('draws a card for each differently named creature token you control (Audience with Trostani)', () => {
    const game = table({ green: 1, colorless: 2 })
    const token = (name: string, id: string, seatIndex = 0) => game.seats[seatIndex].battlefieldCards.push({
      ...game.copy('Grizzly Bears', id, seatIndex + 1), name, isToken: true })
    // Plant (the new one), Plant and Soldier: two names; the Bears card and the
    // opponent's Elf token don't count.
    token('Plant', 'plant'); token('Soldier', 'soldier-1'); token('Soldier', 'soldier-2'); token('Elf', 'elf', 1)
    game.put(0, 'Grizzly Bears')
    const spell = game.copy('Audience with Trostani', 'audience')
    game.seats[0].handCards.push(spell)
    const response = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {},
      getBattlefieldTriggeredAbilities) as any
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(2)
  })
})
