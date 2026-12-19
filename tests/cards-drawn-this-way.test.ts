import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RV6: the cards a draw actually drew (remembered drawn cards): "then discard one of
// them" (Soldevi Sage), "discard a card for each card drawn this way" (Ancient
// Excavation), "You lose life equal to the number of cards drawn this way"
// (Rise of the Deathbringer), "Draw a card and reveal it. If it isn't a land
// card, discard it" (Fa'adiyah Seer), "If you don't draw a card this way, ..."
// (Trade Route Envoy).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Soldevi Sage', 'Ancient Excavation', 'Rise of the Deathbringer', "Fa'adiyah Seer",
    'Trade Route Envoy', 'Grizzly Bears', 'Island', 'Forest', 'Divination'])
})

// The last library card is the top.
function table(deck: string[]) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: id === 1 ? deck.map((name, index) => copy(name, `deck-${index}`, 1)) : [copy('Island', 'their-deck', 2)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const offered: string[][] = []
  const resolveAll = (pick: (decision: any) => any = (decision) => ({ cardIds: decision.options.slice(0, decision.min ?? 0).map((option: any) => option.id ?? option.value) })) => {
    for (let guard = 0; guard < 20 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        if (choice.decision.type === 'chooseObjects') offered.push(choice.decision.options.map((option: any) => option.id))
        const response = choice.decision.type === 'chooseObjects' ? pick(choice.decision)
          : { value: String(choice.decision.options?.[0]?.value ?? '') }
        const answered: any = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId, response)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, choices: Record<string, unknown> = {}) => {
    const spell = copy(name, 'spell')
    seats[0].handCards.push(spell)
    const result: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, choices)
    expect(result.ok, result.error).toBe(true)
  }
  const ids = (zone: string) => seats[0][zone].map((card: any) => card.id)
  return { seats, state, copy, resolveAll, cast, ids, offered }
}

describe('cards drawn this way (RV6)', () => {
  it('discards one of the three drawn cards, not another hand card (Soldevi Sage)', () => {
    const game = table(['Island', 'Forest', 'Divination', 'Grizzly Bears'])
    game.seats[0].handCards.push(game.copy('Island', 'old-card'))
    game.seats[0].battlefieldCards.push(game.copy('Soldevi Sage', 'sage'), game.copy('Forest', 'land-a'), game.copy('Forest', 'land-b'))
    const activation: any = activateLandAbility(game.seats, game.state, 1, 'sage', 0, ...Array(23).fill(undefined),
      [{ cardIds: ['land-a', 'land-b'] }])
    expect(activation.ok, activation.error).toBe(true)
    game.resolveAll((decision) => ({ cardIds: [decision.options[0].id] }))
    expect(game.offered.at(-1)?.sort()).toEqual(['deck-1', 'deck-2', 'deck-3'])
    expect(game.ids('handCards')).toContain('old-card')
    expect(game.seats[0].handCards).toHaveLength(3)
  })

  it('discards a card for each card drawn (Ancient Excavation)', () => {
    const game = table(['Island', 'Forest', 'Divination'])
    game.seats[0].handCards.push(game.copy('Island', 'a'), game.copy('Island', 'b'))
    game.cast('Ancient Excavation')
    game.resolveAll()
    // Two cards in hand as it resolves: draw two, then discard two.
    expect(game.seats[0].mainDeck).toHaveLength(1)
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.seats[0].graveyardCards).toHaveLength(3)
  })

  it('loses life equal to the cards drawn (Rise of the Deathbringer)', () => {
    const game = table(['Island', 'Forest', 'Island', 'Forest'])
    // Grizzly Bears with a +1/+1 counter: the greatest power is 3.
    game.seats[0].battlefieldCards.push({ ...game.copy('Grizzly Bears', 'bears'), plusOneCounters: 1 })
    game.cast('Rise of the Deathbringer', { modeIndexes: [0] })
    game.resolveAll()
    expect(game.ids('handCards').sort()).toEqual(['deck-1', 'deck-2', 'deck-3'])
    expect(game.seats[0].lifeTotal).toBe(17)
  })

  it('discards the drawn card only if it isn\'t a land (Fa\'adiyah Seer)', () => {
    for (const [top, discarded] of [['Divination', true], ['Island', false]] as const) {
      const game = table([top])
      game.seats[0].battlefieldCards.push(game.copy("Fa'adiyah Seer", 'seer'))
      const activation: any = activateLandAbility(game.seats, game.state, 1, 'seer', 0)
      expect(activation.ok, activation.error).toBe(true)
      game.resolveAll()
      expect(game.ids(discarded ? 'graveyardCards' : 'handCards')).toEqual(['deck-0'])
    }
  })

  it('puts a counter on itself only if it didn\'t draw (Trade Route Envoy)', () => {
    for (const hasCounters of [true, false]) {
      const game = table(['Island'])
      if (hasCounters) game.seats[0].battlefieldCards.push({ ...game.copy('Grizzly Bears', 'bears'), plusOneCounters: 1 })
      const envoy = game.copy('Trade Route Envoy', 'envoy')
      game.seats[0].battlefieldCards.push(envoy)
      const event = { type: 'permanent-entered', cardId: envoy.id, seatId: 1 }
      queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
      game.resolveAll()
      expect(game.seats[0].handCards).toHaveLength(hasCounters ? 1 : 0)
      expect(envoy.plusOneCounters ?? 0).toBe(hasCounters ? 0 : 1)
    }
  })
})
