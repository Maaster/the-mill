import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "For each <kind> card in your graveyard / in all graveyards" (QN2).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Grim Flowering', 'Invigorating Falls', 'Knight of the Reliquary', 'Grizzly Bears',
    'Forest', 'Shock', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (let index = 0; index < 6; index += 1) seats[0].mainDeck.push(copy('Forest', `deck-${index}`, 1))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const yard = (seatIndex: number, ...names: string[]) => names.forEach((name, index) =>
    seats[seatIndex].graveyardCards.push(copy(name, `yard-${seatIndex}-${index}`, seatIndex + 1)))
  const cast = (name: string, id: string) => {
    const card = copy(name, id, 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  }
  return { seats, state, copy, yard, cast }
}

describe('counting cards in graveyards', () => {
  it('draws a card for each creature card in your graveyard only (Grim Flowering)', () => {
    const game = table()
    game.yard(0, 'Grizzly Bears', 'Grizzly Bears', 'Shock', 'Forest')
    game.yard(1, 'Grizzly Bears')
    game.cast('Grim Flowering', 'flowering')
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('gains life for each creature card in all graveyards (Invigorating Falls)', () => {
    const game = table()
    game.yard(0, 'Grizzly Bears', 'Sol Ring')
    game.yard(1, 'Grizzly Bears', 'Grizzly Bears')
    game.cast('Invigorating Falls', 'falls')
    expect(game.seats[0].lifeTotal).toBe(23)
  })

  it('gets +1/+1 for each land card in your graveyard (Knight of the Reliquary)', () => {
    const game = table()
    const knight = game.copy('Knight of the Reliquary', 'knight', 1)
    game.seats[0].battlefieldCards.push(knight)
    game.yard(0, 'Forest', 'Forest', 'Grizzly Bears')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(deriveCardCharacteristics(knight, game.state.continuousEffects ?? [], game.seats, game.state))
      .toMatchObject({ power: 4, toughness: 4 })
  })
})
