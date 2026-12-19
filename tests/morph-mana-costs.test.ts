import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CW6: "Morph {cost}" on imported creatures (702.37): cast face down as a
// nameless 2/2 with no abilities for {3}, turned face up for its morph cost.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Grinning Demon', 'Charging Slateback', 'Misthoof Kirin', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  let state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // Seat 1 casts the card face down for {3}.
  const castFaceDown = (name: string, id: string) => {
    const card = copy(name, id, 1)
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless += 3
    const cast: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card) as any, {}, getBattlefieldTriggeredAbilities,
      { morph: true })
    expect(cast.ok, cast.error).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    resolveAll()
    return seats[0].battlefieldCards.find((permanent: any) => permanent.id === id)
  }
  // Seat 1's next upkeep begins (its triggers resolve).
  const upkeep = () => {
    state.step = 'untap'
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    state = Object.assign(state, advanced.turnState)
    expect(state.step).toBe('upkeep')
    resolveAll()
    state.step = 'precombatMain'
  }
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, get state() { return state }, copy, castFaceDown, upkeep, characteristics, resolveAll }
}

describe('morph with a mana cost', () => {
  it('is a 2/2 without abilities face down, and turns face up for {2}{B}{B} (Grinning Demon)', () => {
    const game = table()
    const demon = game.castFaceDown('Grinning Demon', 'demon')
    expect(demon.isMorphedFaceDown).toBe(true)
    const faceDown: any = game.characteristics(demon)
    expect([faceDown.power, faceDown.toughness]).toEqual([2, 2])
    // Its upkeep trigger doesn't exist while it is face down.
    game.upkeep()
    expect(game.seats[0].lifeTotal).toBe(20)
    // Turning it face up costs {2}{B}{B}.
    expect(activateKeywordAbility(game.seats, game.state, 1, 'demon', 'morph').ok).toBe(false)
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 2 }
    const turned: any = activateKeywordAbility(game.seats, game.state, 1, 'demon', 'morph')
    expect(turned.ok, turned.error).toBe(true)
    expect(demon.isMorphedFaceDown).toBeFalsy()
    const faceUp: any = game.characteristics(demon)
    expect([faceUp.power, faceUp.toughness]).toEqual([6, 6])
    game.upkeep()
    expect(game.seats[0].lifeTotal).toBe(18)
  })

  it("can block face down, but not once turned face up (Charging Slateback's \"can't block\")", () => {
    const game = table()
    const slateback = game.castFaceDown('Charging Slateback', 'slateback')
    game.state.activeSeatId = 2
    game.state.step = 'declareAttackers'
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.prioritySeatId = 2
    const attacked: any = declareAttacker(game.seats, game.state, 2, 'bears', 1)
    expect(attacked.ok, attacked.error).toBe(true)
    game.state.step = 'declareBlockers'
    const probe = structuredClone(game.state)
    const faceDownBlock: any = declareBlocker(game.seats, probe, 1, 'slateback', 'bears')
    expect(faceDownBlock.ok, faceDownBlock.error).toBe(true)
    game.state.prioritySeatId = 1
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 4 }
    expect((activateKeywordAbility(game.seats, game.state, 1, 'slateback', 'morph') as any).ok).toBe(true)
    expect(slateback.isMorphedFaceDown).toBeFalsy()
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect((declareBlocker(game.seats, game.state, 1, 'slateback', 'bears') as any).ok).toBe(false)
  })

  it('turns face up for its megamorph cost with a +1/+1 counter (Misthoof Kirin)', () => {
    const game = table()
    const kirin = game.castFaceDown('Misthoof Kirin', 'kirin')
    expect(kirin.isMorphedFaceDown).toBe(true)
    game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
    const turned: any = activateKeywordAbility(game.seats, game.state, 1, 'kirin', 'morph')
    expect(turned.ok, turned.error).toBe(true)
    expect(kirin.plusOneCounters).toBe(1)
    const faceUp: any = game.characteristics(kirin)
    expect([faceUp.power, faceUp.toughness]).toEqual([3, 2])
    expect(faceUp.keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
  })
})
