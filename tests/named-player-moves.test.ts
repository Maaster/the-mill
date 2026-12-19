import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DP2: zone changes of a named player: "its controller may search their library for a basic land card" (Path to
// Exile, Assassin's Trophy, Sandworm), "that player returns a land / creature they control to its owner's hand"
// (Mana Breach, Overburden, Sunken Hope), and a hand card put on top of a library by the targeted player or by each
// player (Prying Questions, Sadistic Augermage).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Path to Exile', "Assassin's Trophy", 'Sandworm', 'Mana Breach', 'Overburden',
    'Sunken Hope', 'Prying Questions', 'Sadistic Augermage', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Plains',
    'Mountain', 'Shock', 'Llanowar Elves'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Shock', `library-spell-${id}`, id), copy('Forest', `library-forest-${id}`, id),
      copy('Plains', `library-plains-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string) => {
    const permanent = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const cast = (seat: number, name: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${name}-${Math.random()}`, seat)
    seats[seat - 1].handCards.push(spell)
    state.prioritySeatId = seat
    const response: any = castSpell(seats, state, seat, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    return response
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  // The pending object choice, answered by its chooser with the given cards.
  const choose = (cardIds: string[], chooserSeatId?: number) => {
    const choice = state.pendingKeywordChoice
    expect(choice, 'a pending choice').toBeTruthy()
    const decision = choice.decision ?? choice
    if (chooserSeatId !== undefined) expect(decision.chooserSeatId).toBe(chooserSeatId)
    const answered = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { cardIds },
      getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
    return decision
  }
  return { seats, state, copy, put, ids, cast, resolve, choose }
}

describe('zone changes of a named player', () => {
  it('lets the exiled creature\'s controller search for a basic land, put onto the battlefield tapped (Path to Exile)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears')
    game.cast(1, 'Path to Exile', { targetCardId: 'bears' })
    game.resolve()
    expect(game.ids(game.seats[1].exileCards)).toEqual(['bears'])
    // The opponent searches their own library; you don't.
    expect(game.seats[0].pendingLandcycling ?? null).toBeNull()
    expect(game.seats[1].pendingLandcycling?.candidateCardIds?.sort()).toEqual(['library-forest-2', 'library-plains-2'])
    expect(resolveLandcycling(game.seats[1], 'library-forest-2', Math.random, false, game.state, game.seats).ok).toBe(true)
    const forest = game.seats[1].battlefieldCards.find((card: any) => card.id === 'library-forest-2')
    expect(forest?.rotation).toBe(90)
    expect(game.seats[1].mainDeck).toHaveLength(2)
  })

  it('may decline the search, and the land enters untapped when the text says so (Assassin\'s Trophy)', () => {
    const declined = table()
    declined.put(2, 'Hill Giant', 'giant')
    declined.cast(1, "Assassin's Trophy", { targetCardId: 'giant' })
    declined.resolve()
    expect(declined.ids(declined.seats[1].graveyardCards)).toEqual(['giant'])
    expect(resolveLandcycling(declined.seats[1], null, Math.random, true, declined.state, declined.seats).ok).toBe(true)
    expect(declined.seats[1].battlefieldCards).toHaveLength(0)
    expect(declined.seats[1].mainDeck).toHaveLength(3)

    const game = table()
    game.put(2, 'Hill Giant', 'giant')
    game.cast(1, "Assassin's Trophy", { targetCardId: 'giant' })
    game.resolve()
    expect(resolveLandcycling(game.seats[1], 'library-plains-2', Math.random, false, game.state, game.seats).ok).toBe(true)
    expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'library-plains-2')?.rotation).toBe(0)
  })

  it('destroys the target land and its controller searches, on a triggered ability (Sandworm)', () => {
    const game = table()
    const worm = game.put(1, 'Sandworm', 'worm')
    game.put(2, 'Mountain', 'their-mountain')
    expect(queueTriggeredAbilities(game.seats, game.state, [{ type: 'permanent-entered', cardId: worm.id, seatId: 1,
      typeLine: worm.type_line }], getBattlefieldTriggeredAbilities)).toBe(1)
    const decision = game.state.pendingKeywordChoice.decision
    expect(decision.options.map((option: any) => option.value)).toEqual(['their-mountain'])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'their-mountain' },
      getBattlefieldTriggeredAbilities).ok).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-mountain'])
    expect(game.seats[1].pendingLandcycling).toBeTruthy()
    expect(game.seats[0].pendingLandcycling ?? null).toBeNull()
  })

  it('makes the player who cast a spell return a land they control (Mana Breach)', () => {
    const game = table()
    game.put(1, 'Mana Breach', 'breach')
    game.put(1, 'Forest', 'my-forest')
    game.put(2, 'Mountain', 'their-mountain')
    game.put(2, 'Plains', 'their-plains')
    game.put(2, 'Grizzly Bears', 'bears')
    game.state.activeSeatId = 2
    game.cast(2, 'Shock', { targetCardId: 'bears' })
    // The trigger resolves first: the caster chooses one of their lands.
    game.resolve()
    const decision = game.choose(['their-mountain'], 2)
    expect(decision.options.map((option: any) => option.id ?? option.cardId).sort()).toEqual(['their-mountain', 'their-plains'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['their-mountain'])
    expect(game.ids(game.seats[1].battlefieldCards)).toContain('their-plains')
    expect(game.ids(game.seats[0].battlefieldCards)).toContain('my-forest')
  })

  it('makes the player whose nontoken creature entered return a land (Overburden), and at each upkeep a creature (Sunken Hope)', () => {
    const game = table()
    game.put(1, 'Overburden', 'overburden')
    game.put(2, 'Mountain', 'their-mountain')
    const elves = game.put(2, 'Llanowar Elves', 'elves')
    expect(queueTriggeredAbilities(game.seats, game.state, [{ type: 'permanent-entered', cardId: elves.id, seatId: 2,
      typeLine: elves.type_line }], getBattlefieldTriggeredAbilities)).toBe(1)
    game.resolve()
    expect(game.ids(game.seats[1].handCards)).toEqual(['their-mountain'])

    const upkeep = table()
    upkeep.put(1, 'Sunken Hope', 'hope')
    upkeep.put(1, 'Hill Giant', 'my-giant')
    upkeep.put(2, 'Grizzly Bears', 'bears')
    upkeep.put(2, 'Llanowar Elves', 'elves')
    upkeep.state.activeSeatId = 2
    expect(queueTriggeredAbilities(upkeep.seats, upkeep.state, [{ type: 'turn-upkeep-begins', seatId: 2 }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    upkeep.resolve()
    const decision = upkeep.choose(['elves'], 2)
    expect(decision.options.map((option: any) => option.id ?? option.cardId).sort()).toEqual(['bears', 'elves'])
    expect(upkeep.ids(upkeep.seats[1].handCards)).toEqual(['elves'])
    expect(upkeep.ids(upkeep.seats[0].battlefieldCards)).toContain('my-giant')
  })

  it('makes the target opponent put a card from their hand on top of their library (Prying Questions)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Grizzly Bears', 'hand-bears', 2), game.copy('Hill Giant', 'hand-giant', 2))
    game.cast(1, 'Prying Questions', { targetSeatId: 2 })
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(17)
    game.choose(['hand-giant'], 2)
    expect(game.ids(game.seats[1].handCards)).toEqual(['hand-bears'])
    expect(game.seats[1].mainDeck.at(-1).id).toBe('hand-giant')
  })

  it('makes each player put a card from their hand on top of their library (Sadistic Augermage)', () => {
    const game = table()
    const augermage = game.put(1, 'Sadistic Augermage', 'augermage')
    game.seats[0].handCards.push(game.copy('Grizzly Bears', 'my-card', 1))
    game.seats[1].handCards.push(game.copy('Hill Giant', 'their-card', 2), game.copy('Mountain', 'their-other', 2))
    game.seats[0].graveyardCards.push(game.seats[0].battlefieldCards.pop())
    expect(queueTriggeredAbilities(game.seats, game.state, [{ type: 'creature-died', cardId: augermage.id, seatId: 1,
      cardSnapshot: augermage }], getBattlefieldTriggeredAbilities)).toBe(1)
    game.resolve()
    // Your only card goes without a choice; the opponent chooses one of theirs.
    game.choose(['their-other'], 2)
    expect(game.seats[0].handCards).toHaveLength(0)
    expect(game.seats[0].mainDeck.at(-1).id).toBe('my-card')
    expect(game.ids(game.seats[1].handCards)).toEqual(['their-card'])
    expect(game.seats[1].mainDeck.at(-1).id).toBe('their-other')
  })
})
