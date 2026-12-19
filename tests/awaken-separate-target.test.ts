import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ED2: Awaken on a spell with targets of its own (702.113a): the land ("target
// land you control") is a separate target, after the spell's own. Ruinous Path,
// imported.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ruinous Path', 'Swamp', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const swamp = copy('Swamp', 'swamp')
  const theirSwamp = copy('Swamp', 'their-swamp', 2)
  const bears = copy('Grizzly Bears', 'bears', 2)
  seats[0].battlefieldCards.push(swamp)
  seats[1].battlefieldCards.push(theirSwamp, bears)
  seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 5 }
  const spell = copy('Ruinous Path', 'path')
  seats[0].handCards.push(spell)
  const cast = (awakenTargetCardId: string) => castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell),
    { targetCardId: 'bears' }, getBattlefieldTriggeredAbilities, { awaken: true, awakenTargetCardId })
  return { seats, state, swamp, bears, cast }
}

describe('Awaken with a separate land target (ED2)', () => {
  it('destroys the target creature and awakens the target land you control', () => {
    const game = table()
    const cast: any = game.cast('swamp')
    expect(cast.ok, cast.error).toBe(true)
    expect(cast.stackObject.targets).toEqual([expect.objectContaining({ cardId: 'bears' }),
      { cardId: 'swamp', requireLand: true, requireController: true }])
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(deriveCardCharacteristics(game.swamp, game.state.continuousEffects, game.seats, game.state))
      .toMatchObject({ power: 4, toughness: 4 })
    expect(game.swamp.keywords).toContain('Haste')
  })

  it("refuses an opponent's land as the Awaken target", () => {
    const game = table()
    expect(game.cast('their-swamp')).toMatchObject({ ok: false, error: 'Choose a land you control as the Awaken target.' })
  })

  it('still awakens the land when the creature target became illegal (608.2b)', () => {
    const game = table()
    expect((game.cast('swamp') as any).ok).toBe(true)
    // The creature leaves before the spell resolves.
    game.seats[1].battlefieldCards = game.seats[1].battlefieldCards.filter((card: any) => card.id !== 'bears')
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.swamp).toMatchObject({ plusOneCounters: 4 })
  })
})
