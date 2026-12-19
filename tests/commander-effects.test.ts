import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldContinuousEffects, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "A commander" (CC1): the object filter for any player's commander, read by
// statics ("Commander creatures you control get +2/+2"), conditions ("If you
// control a commander, you may cast this spell without paying its mana
// cost"), and charms that let you choose more modes when a condition holds.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Bastion Protector', 'Fierce Guardianship', 'Family Reunion', 'Grizzly Bears',
    'Runeclaw Bear', 'Shock'])
})

function table(withCommander: boolean) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const commander = copy('Grizzly Bears', 'commander')
  if (withCommander) {
    seats[0].commanderCard = structuredClone(commander)
    seats[0].battlefieldCards.push(commander)
  }
  seats[0].battlefieldCards.push(copy('Runeclaw Bear', 'other'))
  return { seats, state, copy }
}

describe('commander effects', () => {
  it('pumps only the commander creatures you control (Bastion Protector)', () => {
    const game = table(true)
    game.seats[0].battlefieldCards.push(game.copy('Bastion Protector', 'protector'))
    const characteristics = (id: string) => deriveCardCharacteristics(
      game.seats[0].battlefieldCards.find((card: any) => card.id === id), getBattlefieldContinuousEffects(game.seats), game.seats, game.state)
    expect(characteristics('commander')).toMatchObject({ power: 4, toughness: 4 })
    expect(characteristics('commander').keywords).toContain('Indestructible')
    expect(characteristics('other')).toMatchObject({ power: 2, toughness: 2 })
  })

  it('may be cast without paying its mana cost only while you control a commander (Fierce Guardianship)', () => {
    for (const withCommander of [true, false]) {
      const game = table(withCommander)
      game.state.stack.push({ id: 'shock-on-stack', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2,
        sourceCardId: 'opponent-shock', cardSnapshot: game.copy('Shock', 'opponent-shock', 2), instructions: [] })
      const guardianship = game.copy('Fierce Guardianship', 'guardianship')
      game.seats[0].handCards.push(guardianship)
      const response: any = castSpell(game.seats, game.state, 1, 'guardianship', getCardSpellDefinition(guardianship),
        { stackObjectId: 'shock-on-stack' }, [], { costs: { alternative: 0 } })
      expect(response.ok, response.error).toBe(withCommander)
    }
  })

  it('allows the second mode only while the condition holds (conditional mode count)', () => {
    for (const withCommander of [true, false]) {
      const game = table(withCommander)
      const reunion = game.copy('Family Reunion', 'reunion')
      game.seats[0].handCards.push(reunion)
      game.seats[0].manaCounters = { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      // "Choose one. If you control a commander as you cast this spell, you may choose both."
      const definition = { ...getCardSpellDefinition(reunion), modeCount: { min: 1, max: 1,
        moreIf: { condition: { exists: { commander: true, controller: 'you' } }, max: 2 } } }
      const both: any = castSpell(game.seats, game.state, 1, 'reunion', definition, {}, [], { modeIndexes: [0, 1] })
      expect(both.ok, both.error).toBe(withCommander)
    }
  })
})
