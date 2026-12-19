import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// This card's power, the greatest power among your creatures, and the spells
// you've cast this turn as amounts (QN3).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Yew Spirit', 'Spikeshot Elder', 'Fungal Sprouting', 'Armored Armadillo',
    'Focus the Mind', 'Grizzly Bears', 'Shock', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 } }))
  for (let index = 0; index < 6; index += 1) seats[0].mainDeck.push(copy('Forest', `deck-${index}`, 1))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const resolve = () => {
    while (state.stack.length) {
      if (state.pendingKeywordChoice) {
        const options = state.pendingKeywordChoice.decision?.options ?? []
        expect(resolvePendingKeywordChoice(seats, state, state.pendingKeywordChoice.chooserSeatId,
          { value: options[0]?.value ?? 'yes' }).ok).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, id: string, targets: Record<string, unknown> = {}) => {
    const card = copy(name, id, 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  const view = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  }
  return { seats, state, copy, cast, resolve, view }
}

describe('power and spells-cast amounts', () => {
  it('gets +X/+X where X is its power as the ability resolves, once (Yew Spirit)', () => {
    const game = table()
    const spirit = game.copy('Yew Spirit', 'spirit', 1)
    game.seats[0].battlefieldCards.push(spirit)
    expect(activateLandAbility(game.seats, game.state, 1, 'spirit', 0).ok).toBe(true)
    game.resolve()
    expect(game.view(spirit)).toMatchObject({ power: 6, toughness: 6 })
  })

  it('deals damage equal to its power (Spikeshot Elder)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Spikeshot Elder', 'elder', 1))
    const elder = game.seats[0].battlefieldCards[0]
    elder.plusOneCounters = 2
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'elder', 0, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    // A 1/1 with two +1/+1 counters deals 3.
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('creates tokens equal to the greatest power among your creatures (Fungal Sprouting)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 1)
    bear.plusOneCounters = 1
    game.seats[0].battlefieldCards.push(bear)
    game.cast('Fungal Sprouting', 'sprouting')
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Saproling')).toHaveLength(3)
  })

  it('costs {2} less only after you cast another spell this turn (Focus the Mind)', () => {
    const game = table()
    const before = game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless
    game.cast('Focus the Mind', 'focus-1')
    const first = before - (game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless)
    expect(first).toBe(5)
    const between = game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless
    game.cast('Focus the Mind', 'focus-2')
    expect(between - (game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless)).toBe(3)
  })

  it('gets +X/+0 where X is its toughness (Armored Armadillo)', () => {
    const game = table()
    const armadillo = game.copy('Armored Armadillo', 'armadillo', 1)
    game.seats[0].battlefieldCards.push(armadillo)
    expect(activateLandAbility(game.seats, game.state, 1, 'armadillo', 0).ok).toBe(true)
    game.resolve()
    expect(game.view(armadillo)).toMatchObject({ power: 4, toughness: 4 })
  })
})
