import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SX2: "as long as this creature is equipped / enchanted / monstrous" and
// "enchanted (equipped) creatures you control": the filter qualifiers
// equipped, enchanted and monstrous, on a static's source and in filters.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Kitesail Apprentice', 'Thran Golem', 'A Tale for the Ages', 'Fleecemane Lion',
    'Feast of Dreams', 'Bonesplitter', 'Holy Strength', 'Grizzly Bears'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'main1', activeSeatId: 1,
    prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1, extra: any = {}) => {
    const permanent = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0,
      x: 0, y: 0, enteredTurnNumber: 0, ...extra }
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const derive = (permanent: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    const derived: any = deriveCardCharacteristics(permanent, state.continuousEffects, seats, state)
    return { ...derived, keywordSet: new Set(derived.keywords.map((keyword: string) => keyword.toLowerCase())) }
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, put, derive, resolveAll }
}

describe('equipped, enchanted and monstrous qualifiers', () => {
  it('gets +1/+1 and flying only while equipped (Kitesail Apprentice)', () => {
    const game = table()
    const apprentice = game.put('Kitesail Apprentice', 'apprentice')
    const bare = game.derive(apprentice)
    expect([bare.power, bare.toughness]).toEqual([1, 1])
    expect(bare.keywordSet.has('flying')).toBe(false)
    game.put('Bonesplitter', 'bonesplitter', 1, { attachedToCardId: 'apprentice' })
    const equipped = game.derive(apprentice)
    expect(equipped.toughness).toBe(2)
    expect(equipped.keywordSet.has('flying')).toBe(true)
  })

  it('gets +2/+2, flying, first strike and trample only while enchanted (Thran Golem)', () => {
    const game = table()
    const golem = game.put('Thran Golem', 'golem')
    expect(game.derive(golem).keywordSet.has('flying')).toBe(false)
    game.put('Holy Strength', 'holy-strength', 1, { attachedToCardId: 'golem' })
    const enchanted = game.derive(golem)
    // 3/3, +1/+2 from Holy Strength, +2/+2 from its own static.
    expect([enchanted.power, enchanted.toughness]).toEqual([6, 7])
    for (const keyword of ['flying', 'first strike', 'trample']) expect(enchanted.keywordSet.has(keyword)).toBe(true)
  })

  it('pumps only enchanted creatures you control (A Tale for the Ages)', () => {
    const game = table()
    game.put('A Tale for the Ages', 'tale')
    const enchanted = game.put('Grizzly Bears', 'enchanted-bears')
    const plain = game.put('Grizzly Bears', 'plain-bears')
    const theirs = game.put('Grizzly Bears', 'their-bears', 2)
    game.put('Holy Strength', 'holy-1', 1, { attachedToCardId: 'enchanted-bears' })
    game.put('Holy Strength', 'holy-2', 2, { attachedToCardId: 'their-bears' })
    expect([game.derive(enchanted).power, game.derive(enchanted).toughness]).toEqual([5, 6])
    expect([game.derive(plain).power, game.derive(plain).toughness]).toEqual([2, 2])
    expect([game.derive(theirs).power, game.derive(theirs).toughness]).toEqual([3, 4])
  })

  it('has hexproof and indestructible once monstrous (Fleecemane Lion)', () => {
    const game = table()
    const lion = game.put('Fleecemane Lion', 'lion')
    expect(game.derive(lion).keywordSet.has('hexproof')).toBe(false)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'lion', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(lion.isMonstrous).toBe(true)
    const monstrous = game.derive(lion)
    expect(monstrous.keywordSet.has('hexproof')).toBe(true)
    expect(monstrous.keywordSet.has('indestructible')).toBe(true)
    expect([monstrous.power, monstrous.toughness]).toEqual([4, 4])
  })

  it('destroys a target enchanted creature and refuses an unenchanted one (Feast of Dreams)', () => {
    const game = table()
    game.put('Grizzly Bears', 'plain-bears', 2)
    const enchanted = game.put('Grizzly Bears', 'enchanted-bears', 2)
    game.put('Holy Strength', 'holy', 2, { attachedToCardId: 'enchanted-bears' })
    const cast = (id: string, targetCardId: string) => {
      const spell = { ...structuredClone(cards.get('Feast of Dreams')), id, ownerSeatId: 1, rotation: 0 }
      game.seats[0].handCards.push(spell)
      return castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId },
        getBattlefieldTriggeredAbilities) as any
    }
    expect(cast('feast-1', 'plain-bears').ok).toBe(false)
    const accepted = cast('feast-2', 'enchanted-bears')
    expect(accepted.ok, accepted.error).toBe(true)
    game.resolveAll()
    expect(game.seats[1].battlefieldCards.some((card: any) => card.id === enchanted.id)).toBe(false)
    expect(game.seats[1].graveyardCards.some((card: any) => card.id === enchanted.id)).toBe(true)
  })
})
