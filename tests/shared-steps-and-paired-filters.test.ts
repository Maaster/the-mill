import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SV5: untargeted steps after counted targets that loop over their own
// players or objects (Ashes to Ashes, Explosive Getaway, Horses of the
// Bruinen), paired targets read as object filters (Cosmic Hunger's battle,
// Mutant's Prey's +1/+1 counter), and "you may" on a trigger with two paired
// targets in one instruction (Kor Outfitter).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ashes to Ashes', 'Explosive Getaway', 'Horses of the Bruinen', 'Cosmic Hunger',
    "Mutant's Prey", 'Kor Outfitter', 'Bonesplitter', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Ornithopter', 'Island'])
})

function board() {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[0].mainDeck.push(copy('Island', 'island-1', 1), copy('Island', 'island-2', 1))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (spell: string, targets: Record<string, unknown> = {}) => {
    const card = copy(spell, `${spell}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  // Answers each decision with its first option (yes, the first target, ...).
  const resolve = () => {
    for (let guard = 0; guard < 30 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        const option = choice.decision?.options?.[0]
        const answered = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId,
          choice.decision?.type === 'yesNo' ? { value: 'yes' }
            : { value: option?.value ?? '', ...(choice.decision?.type === 'chooseObjects' ? { values: [option?.value] } : {}) })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
  }
  const zoneOf = (id: string) => seats.flatMap((seat) => ['battlefieldCards', 'graveyardCards', 'exileCards', 'handCards']
    .filter((zone) => seat[zone].some((entry: any) => entry.id === id)).map((zone) => `${seat.id}:${zone}`))[0]
  const permanent = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
  return { seats, state, copy, cast, resolve, zoneOf, permanent }
}

describe('steps after counted targets (SV5)', () => {
  it('exiles two creatures, then deals 5 damage to you (Ashes to Ashes)', () => {
    const game = board()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2), game.copy('Hill Giant', 'giant', 2))
    expect(game.cast('Ashes to Ashes', { targetCardIds: ['bears'] }).ok).toBe(false)
    expect(game.cast('Ashes to Ashes', { targetCardIds: ['bears', 'giant'] }).ok).toBe(true)
    game.resolve()
    expect([game.zoneOf('bears'), game.zoneOf('giant')]).toEqual(['2:exileCards', '2:exileCards'])
    expect(game.seats[0].lifeTotal).toBe(15)
  })

  it('deals 4 damage to each creature with no target chosen (Explosive Getaway)', () => {
    const game = board()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2), game.copy('Craw Wurm', 'wurm', 2))
    expect(game.cast('Explosive Getaway', { targetCardIds: [] }).ok).toBe(true)
    game.resolve()
    expect(game.zoneOf('giant')).toBe('2:graveyardCards')
    expect(game.zoneOf('wurm')).toBe('2:graveyardCards')
  })

  it('exiles its target before dealing the damage (Explosive Getaway)', () => {
    const game = board()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 1))
    expect(game.cast('Explosive Getaway', { targetCardIds: ['bears'] }).ok).toBe(true)
    game.resolve()
    expect(game.zoneOf('bears')).toBe('1:exileCards')
    expect(game.zoneOf('giant')).toBe('2:graveyardCards')
  })

  it('returns two creatures, then scries 1 (Horses of the Bruinen)', () => {
    const game = board()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2), game.copy('Hill Giant', 'giant', 2))
    expect(game.cast('Horses of the Bruinen', { targetCardIds: ['bears', 'giant'] }).ok).toBe(true)
    // The returns happen, then the scry waits for the player (the Ring's temptation after it).
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect([game.zoneOf('bears'), game.zoneOf('giant')]).toEqual(['2:handCards', '2:handCards'])
    expect(game.seats[0].pendingInspection).toBe('scry')
  })
})

describe('paired targets read as object filters (SV5)', () => {
  it('deals damage equal to its power to a creature, refusing the same creature (Cosmic Hunger)', () => {
    const game = board()
    game.seats[0].battlefieldCards.push(game.copy('Hill Giant', 'my-giant', 1))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    expect(game.cast('Cosmic Hunger', { targetCardId: 'my-giant', secondTargetCardId: 'my-giant' }).ok).toBe(false)
    expect(game.cast('Cosmic Hunger', { targetCardId: 'my-giant', secondTargetCardId: 'bears' }).ok).toBe(true)
    game.resolve()
    expect(game.zoneOf('bears')).toBe('2:graveyardCards')
  })

  it('fights only with a creature that has a +1/+1 counter (Mutant\'s Prey)', () => {
    const game = board()
    const mine = game.copy('Hill Giant', 'my-giant', 1)
    game.seats[0].battlefieldCards.push(mine)
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    expect(game.cast("Mutant's Prey", { targetCardId: 'my-giant', secondTargetCardId: 'bears' }).ok).toBe(false)
    mine.plusOneCounters = 1
    expect(game.cast("Mutant's Prey", { targetCardId: 'my-giant', secondTargetCardId: 'bears' }).ok).toBe(true)
    game.resolve()
    expect(game.zoneOf('bears')).toBe('2:graveyardCards')
    expect(game.permanent('my-giant').damageMarked).toBe(2)
  })
})

describe('"you may" with two paired trigger targets (SV5)', () => {
  it('attaches the target Equipment to the target creature (Kor Outfitter)', () => {
    const game = board()
    game.seats[0].battlefieldCards.push(game.copy('Bonesplitter', 'bonesplitter', 1), game.copy('Grizzly Bears', 'bears', 1))
    expect(game.cast('Kor Outfitter').ok).toBe(true)
    game.resolve()
    // The first legal creature offered is chosen: Grizzly Bears or Kor Outfitter itself.
    expect(['bears', 'Kor Outfitter-card']).toContain(game.permanent('bonesplitter').attachedToCardId)
  })
})
