import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { activateKeywordAbility } from '../server/rules-casting.mjs'
import { adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TH2: "untap all permanents you control during each other player's untap
// step" (Seedborn Muse, Drumbellower, Ivorytusk Fortress, Thousand Moons
// Infantry; 502.3), and "crews Vehicles [and saddles Mounts] as though its
// power were 2 greater" / "using its toughness rather than its power"
// (Hotshot Mechanic, Dynamite Diver, Giant Ox, Interface Ace; 702.122a, 702.171a).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Seedborn Muse', 'Drumbellower', 'Ivorytusk Fortress', 'Thousand Moons Infantry',
    'Grizzly Bears', 'Forest', 'Hotshot Mechanic', 'Dynamite Diver', 'Giant Ox', 'Interface Ace',
    'Skysovereign, Consul Flagship'])
})

function table(mine: Array<[string, string, Record<string, unknown>?]>) {
  const copy = (name: string, id: string, extra: Record<string, unknown> = {}) => ({ ...structuredClone(cards.get(name)), id,
    ownerSeatId: 3, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  // No Mount with Saddle 3 is supported yet: a blank one, as in tests/authored-token-definitions.test.ts.
  const mount = (id: string) => ({ id, name: 'Test Mount', type_line: 'Creature — Horse Mount', ownerSeatId: 3, rotation: 0,
    power: 2, toughness: 2, keywords: ['Saddle'], keywordValues: { Saddle: 3 }, colors: [], oracle_text: 'Saddle 3',
    mana_cost: '{2}', cmc: 2, card_faces: [], tokens: [], damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  seats[2].battlefieldCards.push(...mine.map(([name, id, extra]) => name === 'Test Mount' ? mount(id) : copy(name, id, extra)))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 4, step: 'precombatMain',
    activeSeatId: 3, prioritySeatId: 3, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [],
    continuousEffects: [], replacementEffects: [] }
  refreshBattlefieldRuleEffects(seats, state)
  const card = (id: string) => seats[2].battlefieldCards.find((entry: any) => entry.id === id)
  return { seats, state, card }
}

// Ends seat 1's turn: seat 2's untap step.
function otherPlayersUntapStep(game: ReturnType<typeof table>) {
  game.state.activeSeatId = 1
  game.state.prioritySeatId = 1
  game.state.step = 'end'
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const next = advanceTurnWithCombat(game.seats, game.state)
  expect(next.activeSeatId).toBe(2)
  return next
}

describe("untapping during each other player's untap step", () => {
  it('untaps every permanent you control (Seedborn Muse)', () => {
    const game = table([['Seedborn Muse', 'muse', { rotation: 90 }], ['Grizzly Bears', 'bears', { rotation: 90 }],
      ['Forest', 'forest', { rotation: 90 }]])
    otherPlayersUntapStep(game)
    expect(['muse', 'bears', 'forest'].map((id) => game.card(id).rotation)).toEqual([0, 0, 0])
  })

  it('untaps only creatures (Drumbellower), and only those with a +1/+1 counter (Ivorytusk Fortress)', () => {
    const drum = table([['Drumbellower', 'drum', { rotation: 90 }], ['Grizzly Bears', 'bears', { rotation: 90 }],
      ['Forest', 'forest', { rotation: 90 }]])
    otherPlayersUntapStep(drum)
    expect(['drum', 'bears', 'forest'].map((id) => drum.card(id).rotation)).toEqual([0, 0, 90])

    const fortress = table([['Ivorytusk Fortress', 'fortress', { rotation: 90 }], ['Grizzly Bears', 'countered', { rotation: 90 }],
      ['Grizzly Bears', 'plain', { rotation: 90 }]])
    adjustPermanentCounter(fortress.card('countered'), '+1/+1', 1)
    otherPlayersUntapStep(fortress)
    expect(['fortress', 'countered', 'plain'].map((id) => fortress.card(id).rotation)).toEqual([90, 0, 90])
  })

  it('untaps only itself (Thousand Moons Infantry)', () => {
    const game = table([['Thousand Moons Infantry', 'infantry', { rotation: 90 }], ['Grizzly Bears', 'bears', { rotation: 90 }]])
    otherPlayersUntapStep(game)
    expect([game.card('infantry').rotation, game.card('bears').rotation]).toEqual([0, 90])
  })
})

describe('crew and saddle values changed by a static', () => {
  it('crews as though its power were 2 greater, for Vehicles only (Hotshot Mechanic)', () => {
    const game = table([['Skysovereign, Consul Flagship', 'vehicle'], ['Hotshot Mechanic', 'mechanic'], ['Test Mount', 'mount']])
    const crewed: any = activateKeywordAbility(game.seats, game.state, 3, 'vehicle', 'crew', undefined, [], ['mechanic'])
    expect(crewed.ok, crewed.error).toBe(true)
    expect(game.card('mechanic').rotation).toBe(90)
    const other = table([['Test Mount', 'mount'], ['Hotshot Mechanic', 'mechanic']])
    expect(activateKeywordAbility(other.seats, other.state, 3, 'mount', 'saddle', undefined, [], ['mechanic']).ok).toBe(false)
    // Without the bonus a 2-power creature doesn't reach Crew 3.
    const plain = table([['Skysovereign, Consul Flagship', 'vehicle'], ['Grizzly Bears', 'bears']])
    expect(activateKeywordAbility(plain.seats, plain.state, 3, 'vehicle', 'crew', undefined, [], ['bears']).ok).toBe(false)
  })

  it('saddles as though its power were 2 greater (Dynamite Diver)', () => {
    const game = table([['Test Mount', 'mount'], ['Dynamite Diver', 'diver']])
    const saddled: any = activateKeywordAbility(game.seats, game.state, 3, 'mount', 'saddle', undefined, [], ['diver'])
    expect(saddled.ok, saddled.error).toBe(true)
  })

  it('crews and saddles using its toughness (Giant Ox, Interface Ace)', () => {
    const ox = table([['Skysovereign, Consul Flagship', 'vehicle'], ['Giant Ox', 'ox']])
    const crewed: any = activateKeywordAbility(ox.seats, ox.state, 3, 'vehicle', 'crew', undefined, [], ['ox'])
    expect(crewed.ok, crewed.error).toBe(true)
    const oxMount = table([['Test Mount', 'mount'], ['Giant Ox', 'ox']])
    expect(activateKeywordAbility(oxMount.seats, oxMount.state, 3, 'mount', 'saddle', undefined, [], ['ox']).ok).toBe(false)
    const ace = table([['Test Mount', 'mount'], ['Interface Ace', 'ace']])
    const saddled: any = activateKeywordAbility(ace.seats, ace.state, 3, 'mount', 'saddle', undefined, [], ['ace'])
    expect(saddled.ok, saddled.error).toBe(true)
  })
})
