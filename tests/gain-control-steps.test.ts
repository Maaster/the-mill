import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// FC2: "untap target creature and gain control of it until end of turn. That
// creature gains haste until end of turn", "gain control of all Dragons, then
// untap all Dragons", and "<player> gains control of this permanent".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Threaten', 'Insurrection', 'Karrthus, Tyrant of Jund', 'Starke of Rath',
    'Drooling Ogre', 'Crag Saurian', 'Ornithopter', 'Shock', 'Grizzly Bears', 'Hill Giant', 'Shivan Dragon'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string, tapped = false) => {
    const permanent = { ...copy(name, id, seat), rotation: tapped ? 90 : 0 }
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolveAll = () => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        expect(choice.decision.type).toBe('yesNo')
        const answered = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId, { value: 'yes' })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (seat: number, name: string, id: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, id, seat)
    seats[seat - 1].handCards.push(spell)
    state.prioritySeatId = seat
    const response: any = castSpell(seats, state, seat, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
  }
  const ids = (seat: number) => seats[seat - 1].battlefieldCards.map((card: any) => card.id).sort()
  const keywords = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state).keywords
  return { seats, state, put, cast, resolveAll, ids, keywords }
}

describe('gain control steps', () => {
  it('untaps the target, gains control of it until end of turn and gives it haste (Threaten)', () => {
    const game = table()
    const giant = game.put(2, 'Hill Giant', 'giant', true)
    game.cast(1, 'Threaten', 'threaten', { targetCardId: 'giant' })
    game.resolveAll()
    expect(game.ids(1)).toEqual(['giant'])
    expect(giant.rotation).toBe(0)
    expect(game.keywords(giant)).toContain('Haste')
    // Control returns to seat 2 as the turn ends.
    expect(giant.temporaryControlReturnSeatId).toBe(2)
  })

  it('untaps and takes every creature until end of turn, giving them haste (Insurrection)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears', true)
    const giant = game.put(2, 'Hill Giant', 'giant', true)
    game.cast(1, 'Insurrection', 'insurrection')
    game.resolveAll()
    expect(game.ids(1)).toEqual(['bears', 'giant'])
    expect(game.ids(2)).toEqual([])
    expect(game.seats[0].battlefieldCards.every((card: any) => card.rotation === 0)).toBe(true)
    expect(game.keywords(giant)).toContain('Haste')
  })

  it('gains control of all Dragons, then untaps all Dragons (Karrthus)', () => {
    const game = table()
    const mine = game.put(1, 'Shivan Dragon', 'mine', true)
    const theirs = game.put(2, 'Shivan Dragon', 'theirs', true)
    game.put(2, 'Hill Giant', 'giant')
    game.cast(1, 'Karrthus, Tyrant of Jund', 'karrthus')
    game.resolveAll()
    expect(game.ids(1)).toEqual(['karrthus', 'mine', 'theirs'])
    expect(game.ids(2)).toEqual(['giant'])
    expect([mine.rotation, theirs.rotation]).toEqual([0, 0])
    // Control lasts indefinitely.
    expect(theirs.temporaryControlReturnSeatId).toBeUndefined()
  })

  it('gives itself to the destroyed permanent\'s controller (Starke of Rath)', () => {
    const game = table()
    game.put(1, 'Starke of Rath', 'starke')
    game.put(2, 'Grizzly Bears', 'bears')
    const activation: any = activateLandAbility(game.seats, game.state, 1, 'starke', 0, 'bears')
    expect(activation.ok, activation.error).toBe(true)
    game.resolveAll()
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(game.ids(2)).toEqual(['starke'])
  })

  it('goes to the player who cast an artifact spell (Drooling Ogre)', () => {
    const game = table()
    game.put(1, 'Drooling Ogre', 'ogre')
    game.state.activeSeatId = 2
    game.cast(2, 'Ornithopter', 'ornithopter')
    game.resolveAll()
    expect(game.ids(2)).toEqual(['ogre', 'ornithopter'])
  })

  it('goes to the controller of the source that damaged it (Crag Saurian)', () => {
    const game = table()
    const saurian = game.put(1, 'Crag Saurian', 'saurian')
    game.cast(2, 'Shock', 'shock', { targetCardId: 'saurian' })
    game.resolveAll()
    expect(saurian.damageMarked).toBe(2)
    expect(game.ids(2)).toEqual(['saurian'])
  })
})
