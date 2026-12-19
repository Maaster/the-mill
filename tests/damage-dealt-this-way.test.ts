import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RV3: "If it's a creature, it can't be regenerated this turn, and if it would
// die this turn, exile it instead" on any target (Carbonize, Disintegrate,
// Scorching Lava kicked), "it fights up to one target creature ... If that
// creature would die this turn, exile it instead" (Mawloc), and "if a player
// (creature, nonred permanent) is dealt damage this way" (Play with Fire,
// Provoke the Trolls, Redcap Melee, Sonic Shrieker).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Carbonize', 'Disintegrate', 'Scorching Lava', 'Mawloc', 'Play with Fire',
    'Provoke the Trolls', 'Redcap Melee', 'Sonic Shrieker', 'Grizzly Bears', 'Hill Giant', 'Goblin Piker',
    'Craw Wurm', 'Mountain', 'Forest', 'Island'])
})

// Seat 1 is you; seat 2 controls `bears` (Grizzly Bears) and has three cards in hand.
function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: id === 2 ? [copy('Island', 'hand-a', 2), copy('Island', 'hand-b', 2), copy('Island', 'hand-c', 2)] : [],
    battlefieldCards: id === 2 ? [copy('Grizzly Bears', 'bears', 2)] : [copy('Mountain', 'mountain', 1)],
    graveyardCards: [], exileCards: [], mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const answer = () => {
    const choice = state.pendingKeywordChoice
    const decision = choice.decision
    const response = decision?.type === 'chooseObjects'
      ? { cardIds: (decision.options ?? []).slice(0, decision.min ?? 0).map((option: any) => option.id ?? option.value) }
      : { value: String(decision?.options?.[0]?.value ?? '') }
    const answered: any = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId, response)
    expect(answered.ok, answered.error).toBe(true)
  }
  const resolveAll = () => {
    for (let guard = 0; guard < 30 && (state.stack.length || state.pendingKeywordChoice)
      && !Number.isSafeInteger(state.pendingInspectionSeatId); guard += 1) {
      if (state.pendingKeywordChoice) { answer(); continue }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, targets: Record<string, unknown>, costs: any = {}) => {
    const spell = copy(name, `${name}-card`)
    seats[0].handCards.push(spell)
    const result: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, { costs })
    expect(result.ok, result.error).toBe(true)
    resolveAll()
  }
  // The creature enters under your control; its enters trigger takes `targets`.
  const enter = (name: string, id: string, targets: Record<string, unknown>) => {
    const source = copy(name, id, 1)
    seats[0].battlefieldCards.push(source)
    const event = { type: 'permanent-entered', cardId: source.id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    expect(['chooseObjects', 'chooseOption']).toContain(state.pendingKeywordChoice?.decision?.type)
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, targets)
    expect(answered.ok, answered.error).toBe(true)
    resolveAll()
  }
  const zone = (id: string, seat = seats[1]) => ['battlefieldCards', 'graveyardCards', 'exileCards', 'handCards']
    .find((field) => seat[field].some((card: any) => card.id === id))
  const card = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
  const characteristics = (id: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card(id), state.continuousEffects, seats, state)
  }
  return { seats, state, copy, cast, enter, zone, card, characteristics }
}

describe('if it\'s a creature, exile it instead (RV3)', () => {
  it('exiles a creature Carbonize kills, even with a regeneration shield, and damages a player', () => {
    const creature = table()
    creature.card('bears').regenerationShields = 1
    creature.cast('Carbonize', { targetCardId: 'bears' })
    expect(creature.zone('bears')).toBe('exileCards')
    const player = table()
    player.cast('Carbonize', { targetSeatId: 2 })
    expect(player.seats[1].lifeTotal).toBe(17)
  })

  it('keeps a creature Disintegrate doesn\'t kill unable to regenerate this turn', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.cast('Disintegrate', { targetCardId: 'giant', xValue: 2 })
    expect(game.zone('giant')).toBe('battlefieldCards')
    expect(game.characteristics('giant').keywords).toContain("Can't be regenerated")
    expect(game.card('giant').exileIfWouldDieUntilTurn).toBe(2)
  })

  it('exiles only when Scorching Lava was kicked', () => {
    const plain = table()
    plain.cast('Scorching Lava', { targetCardId: 'bears' })
    expect(plain.zone('bears')).toBe('graveyardCards')
    const kicked = table()
    kicked.cast('Scorching Lava', { targetCardId: 'bears' }, { optional: ['kicker'] })
    expect(kicked.zone('bears')).toBe('exileCards')
    const player = table()
    player.cast('Scorching Lava', { targetSeatId: 2 }, { optional: ['kicker'] })
    expect(player.seats[1].lifeTotal).toBe(18)
  })

  it('exiles the creature Mawloc fights and kills', () => {
    const game = table()
    game.enter('Mawloc', 'mawloc', { cardIds: ['bears'] })
    expect(game.zone('bears')).toBe('exileCards')
    expect(game.zone('mawloc', game.seats[0])).toBe('graveyardCards')
    const none = table()
    none.enter('Mawloc', 'mawloc', { cardIds: [] })
    expect(none.zone('bears')).toBe('battlefieldCards')
  })
})

describe('dealt damage this way (RV3)', () => {
  it('scries only when Play with Fire damages a player', () => {
    const player = table()
    player.cast('Play with Fire', { targetSeatId: 2 })
    expect(player.seats[1].lifeTotal).toBe(18)
    // Scry 1: you look at the top card of your library.
    expect(player.state.pendingInspectionSeatId).toBe(1)
    const creature = table()
    creature.cast('Play with Fire', { targetCardId: 'bears' })
    expect(creature.zone('bears')).toBe('graveyardCards')
    expect(creature.state.pendingInspectionSeatId).toBeUndefined()
    expect(creature.state.stack).toHaveLength(0)
  })

  it('gives the creature Provoke the Trolls damages +5/+0', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Craw Wurm', 'wurm', 2))
    game.cast('Provoke the Trolls', { targetCardId: 'wurm' })
    expect(game.characteristics('wurm')).toMatchObject({ power: 11, toughness: 4 })
    const player = table()
    player.cast('Provoke the Trolls', { targetSeatId: 2 })
    expect(player.seats[1].lifeTotal).toBe(17)
  })

  it('sacrifices a land only when Redcap Melee damages a nonred permanent', () => {
    const green = table()
    green.cast('Redcap Melee', { targetCardId: 'bears' })
    expect(green.zone('mountain', green.seats[0])).toBe('graveyardCards')
    const red = table()
    red.seats[1].battlefieldCards.push(red.copy('Goblin Piker', 'piker', 2))
    red.cast('Redcap Melee', { targetCardId: 'piker' })
    expect(red.zone('piker')).toBe('graveyardCards')
    expect(red.zone('mountain', red.seats[0])).toBe('battlefieldCards')
  })

  it('makes the player Sonic Shrieker damages discard a card', () => {
    const player = table()
    player.enter('Sonic Shrieker', 'shrieker', { value: '2' })
    expect(player.seats[1].lifeTotal).toBe(18)
    expect(player.seats[0].lifeTotal).toBe(22)
    expect(player.seats[1].handCards).toHaveLength(2)
    const creature = table()
    creature.enter('Sonic Shrieker', 'shrieker', { value: 'bears' })
    expect(creature.zone('bears')).toBe('graveyardCards')
    expect(creature.seats[1].handCards).toHaveLength(3)
  })
})
