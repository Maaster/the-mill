import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { beginTurn } from '../server/combat-rules.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RL1: imported "<permanents> don't untap during their controllers' untap
// steps" and the conditional self and attached forms, played through the
// untap step of seat 1 (whose permanents start tapped).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Back to Basics', 'Choke', "Freyalise's Radiance", 'Crackdown', "Winter's Rest",
    'Leaden Fists', 'Alirios, Enraptured', 'Island', 'Tropical Island', 'Snow-Covered Forest', 'Forest',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel'])
})

function table(seat1: [string, string][], seat2: [string, string][] = []) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: ownerSeatId === 1 ? 90 : 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: {} }))
  seats[0].battlefieldCards.push(...seat1.map(([name, id]) => copy(name, id, 1)))
  seats[1].battlefieldCards.push(...seat2.map(([name, id]) => copy(name, id, 2)))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'untap',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const card = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
  const untap = () => {
    refreshBattlefieldRuleEffects(seats, state)
    beginTurn(seats, state, 1)
  }
  return { seats, state, card, untap }
}

describe("imported \"don't untap\" replacement lines", () => {
  it("keeps nonbasic lands tapped, any controller's, and untaps basics (Back to Basics)", () => {
    const game = table([['Tropical Island', 'tropical'], ['Island', 'island'], ['Grizzly Bears', 'bear']],
      [['Back to Basics', 'basics']])
    game.untap()
    expect(game.card('tropical').rotation).toBe(90)
    expect(game.card('island').rotation).toBe(0)
    expect(game.card('bear').rotation).toBe(0)
  })

  it('keeps Islands tapped (Choke) and snow permanents tapped (Freyalise\'s Radiance)', () => {
    const choke = table([['Island', 'island'], ['Forest', 'forest']], [['Choke', 'choke']])
    choke.untap()
    expect(choke.card('island').rotation).toBe(90)
    expect(choke.card('forest').rotation).toBe(0)
    const radiance = table([['Snow-Covered Forest', 'snow'], ['Forest', 'forest'], ["Freyalise's Radiance", 'radiance']])
    radiance.untap()
    expect(radiance.card('snow').rotation).toBe(90)
    expect(radiance.card('forest').rotation).toBe(0)
  })

  it('keeps nonwhite creatures with power 3 or greater tapped (Crackdown)', () => {
    const game = table([['Hill Giant', 'giant'], ['Grizzly Bears', 'bear'], ['Serra Angel', 'angel']], [['Crackdown', 'crackdown']])
    game.untap()
    expect(game.card('giant').rotation).toBe(90)
    expect(game.card('bear').rotation).toBe(0)
    expect(game.card('angel').rotation).toBe(0)
  })

  it('keeps the enchanted creature tapped only while you control another snow permanent (Winter\'s Rest)', () => {
    const run = (snow: boolean) => {
      const game = table([['Grizzly Bears', 'bear']],
        [["Winter's Rest", 'rest'], ...(snow ? [['Snow-Covered Forest', 'snow'] as [string, string]] : [])])
      game.card('rest').attachedToCardId = 'bear'
      game.untap()
      return game.card('bear').rotation
    }
    expect(run(true)).toBe(90)
    expect(run(false)).toBe(0)
  })

  it('keeps the enchanted creature tapped (Leaden Fists)', () => {
    const game = table([['Grizzly Bears', 'bear'], ['Hill Giant', 'giant']], [['Leaden Fists', 'fists']])
    game.card('fists').attachedToCardId = 'bear'
    game.untap()
    expect(game.card('bear').rotation).toBe(90)
    expect(game.card('giant').rotation).toBe(0)
  })

  it("doesn't untap itself while you control a Reflection (Alirios, Enraptured)", () => {
    const reflection = { id: 'reflection', name: 'Reflection', type_line: 'Token Creature — Reflection', isToken: true,
      ownerSeatId: 1, rotation: 0, power: '3', toughness: '2', colors: ['U'], keywords: [], card_faces: [], tokens: [],
      mana_cost: '', cmc: 0, oracle_text: '' }
    const withReflection = table([['Alirios, Enraptured', 'alirios']])
    withReflection.seats[0].battlefieldCards.push(reflection)
    withReflection.untap()
    expect(withReflection.card('alirios').rotation).toBe(90)
    const alone = table([['Alirios, Enraptured', 'alirios']])
    alone.untap()
    expect(alone.card('alirios').rotation).toBe(0)
  })
})
