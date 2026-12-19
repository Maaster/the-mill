import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { moveCardToHand } from '../server/table/card-movement.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CL1: "<this> becomes a copy of target creature, except it has this
// ability" (rules 707.2, 707.9b), with no duration.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cryptoplasm', 'Artisan of Forms', 'Protean Thaumaturge', 'Grizzly Bears',
    'Hill Giant', 'Prodigal Pyromancer', 'Giant Growth', 'Pacifism', 'Lightning Bolt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  let state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
  const permanent = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  // Answer the pending decisions in order (trigger targets, "you may").
  const answer = (answers: Array<{ seatId: number, value: string }>) => {
    while (state.pendingKeywordChoice) {
      const next = answers.shift()
      expect(next, JSON.stringify(state.pendingKeywordChoice)).toBeDefined()
      const answered: any = resolvePendingKeywordChoice(seats, state, next!.seatId, { value: next!.value })
      expect(answered.ok, answered.error).toBe(true)
      if (answered.events?.length) queueTriggeredAbilities(seats, state, answered.events,
        getBattlefieldTriggeredAbilities(seats, answered.events, state))
    }
  }
  const resolve = (answers: Array<{ seatId: number, value: string }> = []) => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    if (resolved.events?.length) queueTriggeredAbilities(seats, state, resolved.events,
      getBattlefieldTriggeredAbilities(seats, resolved.events, state))
    answer(answers)
    expect(answers).toEqual([])
  }
  // Seat 1's next upkeep: the upkeep triggers go on the stack.
  const upkeep = (targetAnswers: Array<{ seatId: number, value: string }>) => {
    state = { ...state, turnNumber: state.turnNumber + 1, step: 'untap', activeSeatId: 1, prioritySeatId: 1, stack: [] }
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    state = advanced.turnState
    answer(targetAnswers)
    expect(targetAnswers).toEqual([])
  }
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  return { seats, get state() { return state }, copy, permanent, resolve, upkeep, answer, characteristics }
}

describe('a permanent becomes a copy of a creature (CL1)', () => {
  it('copies a creature at upkeep and keeps its own upkeep ability, then copies again (Cryptoplasm)', () => {
    const game = table()
    const plasm = game.permanent(1, 'Cryptoplasm', 'plasm')
    game.permanent(2, 'Prodigal Pyromancer', 'pyromancer')
    game.permanent(2, 'Hill Giant', 'giant')
    plasm.plusOneCounters = 1
    game.upkeep([{ seatId: 1, value: 'pyromancer' }])
    game.resolve([{ seatId: 1, value: 'yes' }])
    // It is a Prodigal Pyromancer with the +1/+1 counter it had, and its activated ability.
    expect(plasm.name).toBe('Prodigal Pyromancer')
    expect(game.characteristics(plasm)).toMatchObject({ power: 2, toughness: 2 })
    expect(getCardActivatedAbilities(plasm, game.seats)).toHaveLength(1)
    game.state.prioritySeatId = 1
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'plasm', 0, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(19)
    // The next upkeep it still has "this ability" and becomes a Hill Giant.
    plasm.rotation = 0
    game.upkeep([{ seatId: 1, value: 'giant' }])
    game.resolve([{ seatId: 1, value: 'yes' }])
    expect(plasm.name).toBe('Hill Giant')
    expect(game.characteristics(plasm)).toMatchObject({ power: 4, toughness: 4 })
    expect(getCardActivatedAbilities(plasm, game.seats)).toHaveLength(0)
  })

  it('declines, and is itself again once it leaves the battlefield (Cryptoplasm)', () => {
    const game = table()
    const plasm = game.permanent(1, 'Cryptoplasm', 'plasm')
    game.permanent(2, 'Grizzly Bears', 'bear')
    game.upkeep([{ seatId: 1, value: 'bear' }])
    game.resolve([{ seatId: 1, value: 'no' }])
    expect(plasm.name).toBe('Cryptoplasm')
    game.upkeep([{ seatId: 1, value: 'bear' }])
    game.resolve([{ seatId: 1, value: 'yes' }])
    expect(plasm.name).toBe('Grizzly Bears')
    expect(moveCardToHand(game.seats, { id: 'plasm', targetSeatId: 1 }).ok).toBe(true)
    const inHand = game.seats[0].handCards.find((card: any) => card.id === 'plasm')
    expect(inHand).toMatchObject({ name: 'Cryptoplasm', power: '2', toughness: '2' })
    expect(inHand.copiedTriggeredAbilities).toBeUndefined()
    expect(inHand.sculptingSteelCopied).toBeUndefined()
  })

  it('goes to the graveyard as itself when the copy dies (Cryptoplasm)', () => {
    const game = table()
    const plasm = game.permanent(1, 'Cryptoplasm', 'plasm')
    game.permanent(2, 'Hill Giant', 'giant')
    game.upkeep([{ seatId: 1, value: 'giant' }])
    game.resolve([{ seatId: 1, value: 'yes' }])
    expect(plasm.name).toBe('Hill Giant')
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 2
    game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
    const bolt = game.copy('Lightning Bolt', 'bolt', 2)
    game.seats[1].handCards.push(bolt)
    const cast: any = castSpell(game.seats, game.state, 2, 'bolt', getCardSpellDefinition(bolt), { targetCardId: 'plasm' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    // A 3/3 Hill Giant dealt 3 damage dies; the card in the graveyard is Cryptoplasm.
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
    expect(game.seats[0].graveyardCards[0]).toMatchObject({ id: 'plasm', name: 'Cryptoplasm' })
    expect(game.seats[0].graveyardCards[0].copiedTriggeredAbilities).toBeUndefined()
  })

  it('becomes a copy when you cast a spell that targets it (Artisan of Forms)', () => {
    const game = table()
    game.permanent(1, 'Artisan of Forms', 'artisan')
    game.permanent(2, 'Hill Giant', 'giant')
    const growth = game.copy('Giant Growth', 'growth')
    game.seats[0].handCards.push(growth)
    const cast: any = castSpell(game.seats, game.state, 1, 'growth', getCardSpellDefinition(growth), { targetCardId: 'artisan' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    queueTriggeredAbilities(game.seats, game.state, cast.events ?? [], getBattlefieldTriggeredAbilities(game.seats, cast.events ?? [], game.state))
    game.answer([{ seatId: 1, value: 'giant' }])
    expect(game.state.stack.at(-1).kind).toBe('triggeredAbility')
    game.resolve([{ seatId: 1, value: 'yes' }])
    game.resolve()
    const artisan = game.seats[0].battlefieldCards.find((card: any) => card.id === 'artisan')
    expect(artisan.name).toBe('Hill Giant')
    // A 3/3 Hill Giant with Giant Growth's +3/+3.
    expect(game.characteristics(artisan)).toMatchObject({ power: 6, toughness: 6 })
  })

  it('a copy of the copy has the kept ability too (Protean Thaumaturge copying Cryptoplasm)', () => {
    const game = table()
    const plasm = game.permanent(1, 'Cryptoplasm', 'plasm')
    const thaumaturge = game.permanent(1, 'Protean Thaumaturge', 'thaumaturge')
    game.permanent(2, 'Grizzly Bears', 'bear')
    game.upkeep([{ seatId: 1, value: 'bear' }])
    game.resolve([{ seatId: 1, value: 'yes' }])
    expect(plasm.name).toBe('Grizzly Bears')
    // An enchantment enters under seat 1's control: constellation.
    game.state.step = 'precombatMain'
    game.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
    const pacifism = game.copy('Pacifism', 'pacifism')
    game.seats[0].handCards.push(pacifism)
    game.state.prioritySeatId = 1
    const cast: any = castSpell(game.seats, game.state, 1, 'pacifism', getCardSpellDefinition(pacifism), { targetCardId: 'bear' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve([{ seatId: 1, value: 'plasm' }])
    game.resolve([{ seatId: 1, value: 'yes' }])
    expect(thaumaturge.name).toBe('Grizzly Bears')
    // Both exceptions are its abilities: Cryptoplasm's (copied) and its own.
    expect(thaumaturge.copiedTriggeredAbilities).toHaveLength(2)
    game.permanent(2, 'Hill Giant', 'giant')
    game.upkeep([{ seatId: 1, value: 'giant' }, { seatId: 1, value: 'giant' }])
    expect(game.state.stack.filter((item: any) => item.kind === 'triggeredAbility')).toHaveLength(2)
  })
})
