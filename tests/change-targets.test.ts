import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack, resolveWardPayment } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CT1: changing the targets of a target spell or ability (rule 115.7):
// "change the target of target spell with a single target" (115.7a),
// "you may choose new targets for target spell" (115.7d), and the forms that
// narrow the spell or the new target.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Deflection', 'Shunt', 'Redirect', 'Divert', 'Rebound', 'Silver Wyvern', 'Meddle',
    'Reroute', 'Goblin Flectomancer', 'Wild Ricochet', 'Deflecting Swat', 'Sideswipe', 'Insidious Will', 'Lightning Bolt',
    'Murder', 'Grizzly Bears', 'Prodigal Pyromancer', 'Lava Spike', 'Mirrorshell Crab', 'Prey Upon', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  let spellCount = 0
  const castResponse = (seatId: number, name: string, targets: Record<string, unknown>, choices?: Record<string, unknown>) => {
    const spell = copy(name, `spell-${seatId}-${spellCount += 1}`, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    const definition = getCardSpellDefinition(spell)
    return castSpell(seats, state, seatId, spell.id, definition, targets, getBattlefieldTriggeredAbilities, choices ?? {})
  }
  const cast = (seatId: number, name: string, targets: Record<string, unknown>, choices?: Record<string, unknown>) => {
    const response: any = castResponse(seatId, name, targets, choices)
    expect(response.ok, response.error).toBe(true)
    return state.stack.at(-1)
  }
  const permanent = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const events: any[] = []
  // Resolve the top of the stack once, answering its decisions in order.
  const resolveTop = (answers: Array<{ seatId: number, value: string }>) => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    events.push(...(resolved.events ?? []))
    while (state.pendingKeywordChoice) {
      const answer = answers.shift()
      expect(answer, JSON.stringify(state.pendingKeywordChoice.decision)).toBeDefined()
      const answered: any = resolvePendingKeywordChoice(seats, state, answer!.seatId, { value: answer!.value })
      expect(answered.ok, answered.error).toBe(true)
      events.push(...(answered.events ?? []))
    }
    expect(answers).toEqual([])
  }
  const resolveAll = () => {
    while (state.stack.length > 0) resolveTop([])
  }
  const decision = () => state.pendingKeywordChoice?.decision
  return { seats, state, copy, cast, castResponse, permanent, resolveTop, resolveAll, events, decision }
}

describe('changing the target of a spell with a single target (CT1)', () => {
  it('moves a Lightning Bolt from a creature to the only other legal target, a player (Shunt)', () => {
    const game = table()
    game.permanent(2, 'Grizzly Bears', 'bear')
    const bolt = game.cast(2, 'Lightning Bolt', { targetCardId: 'bear' })
    game.cast(1, 'Shunt', { stackObjectId: bolt.id })
    // The other legal targets: seat 1 and seat 2. Seat 1 chooses seat 2.
    game.resolveTop([{ seatId: 1, value: 'seat:2' }])
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['bear'])
  })

  it('offers only legal new targets and must change the target (Deflection on Murder)', () => {
    const game = table()
    game.permanent(1, 'Grizzly Bears', 'my-bear')
    game.permanent(2, 'Hill Giant', 'their-giant')
    const murder = game.cast(2, 'Murder', { targetCardId: 'my-bear' })
    game.cast(1, 'Deflection', { stackObjectId: murder.id })
    // Hill Giant is the only other creature: no choice, no keeping (115.7a).
    game.resolveTop([])
    game.resolveAll()
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['my-bear'])
  })

  it('leaves the target unchanged when there is no other legal target (Deflection)', () => {
    const game = table()
    game.permanent(1, 'Grizzly Bears', 'my-bear')
    const murder = game.cast(2, 'Murder', { targetCardId: 'my-bear' })
    game.cast(1, 'Deflection', { stackObjectId: murder.id })
    game.resolveTop([])
    expect(game.state.stack.at(-1).targets[0].cardId).toBe('my-bear')
    game.resolveAll()
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
  })

  it("can't target a spell with two targets, or a spell without targets (Deflection)", () => {
    const game = table()
    game.permanent(1, 'Grizzly Bears', 'bear')
    game.permanent(2, 'Hill Giant', 'giant')
    const fight = game.cast(1, 'Prey Upon', { targetCardId: 'bear', secondTargetCardId: 'giant' })
    expect((game.castResponse(2, 'Deflection', { stackObjectId: fight.id }) as any).ok).toBe(false)
    game.state.stack = []
    const creature = game.cast(1, 'Hill Giant', {})
    expect((game.castResponse(2, 'Deflection', { stackObjectId: creature.id }) as any).ok).toBe(false)
  })

  it('lets the spell\'s controller pay to keep the target, or not (Divert)', () => {
    const paid = table()
    paid.permanent(2, 'Grizzly Bears', 'bear')
    const bolt = paid.cast(2, 'Lightning Bolt', { targetSeatId: 1 })
    paid.cast(1, 'Divert', { stackObjectId: bolt.id })
    paid.resolveTop([{ seatId: 2, value: 'pay' }])
    paid.resolveAll()
    expect(paid.seats[0].lifeTotal).toBe(17)

    const declined = table()
    const otherBolt = declined.cast(2, 'Lightning Bolt', { targetSeatId: 1 })
    declined.cast(1, 'Divert', { stackObjectId: otherBolt.id })
    // Not paid: seat 2 is the only other legal target.
    declined.resolveTop([{ seatId: 2, value: 'decline' }])
    declined.resolveAll()
    expect(declined.seats[0].lifeTotal).toBe(20)
    expect(declined.seats[1].lifeTotal).toBe(17)
  })

  it('changes a spell that targets only a player to another player (Rebound)', () => {
    const game = table()
    game.permanent(1, 'Grizzly Bears', 'bear')
    const bolt = game.cast(2, 'Lightning Bolt', { targetSeatId: 1 })
    game.cast(1, 'Rebound', { stackObjectId: bolt.id })
    // The new target must be a player: the Bears aren't offered, so seat 2 is the only choice.
    game.resolveTop([])
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.seats[0].battlefieldCards).toHaveLength(1)
    // A spell targeting a creature can't be Rebound's target.
    const other = table()
    other.permanent(1, 'Grizzly Bears', 'bear')
    const creatureBolt = other.cast(2, 'Lightning Bolt', { targetCardId: 'bear' })
    expect((other.castResponse(1, 'Rebound', { stackObjectId: creatureBolt.id }) as any).ok).toBe(false)
  })

  it('changes a creature spell target to another creature only when it has one creature target (Meddle)', () => {
    const game = table()
    game.permanent(1, 'Grizzly Bears', 'bear')
    game.permanent(2, 'Hill Giant', 'giant')
    const bolt = game.cast(2, 'Lightning Bolt', { targetCardId: 'bear' })
    game.cast(1, 'Meddle', { stackObjectId: bolt.id })
    // Another creature: the Hill Giant, not a player.
    game.resolveTop([])
    game.resolveAll()
    expect(game.seats[1].graveyardCards.map((card: any) => card.name)).toContain('Hill Giant')
    expect(game.seats[0].battlefieldCards).toHaveLength(1)
    // A spell targeting a player is unchanged.
    const other = table()
    other.permanent(2, 'Hill Giant', 'giant')
    const playerBolt = other.cast(2, 'Lightning Bolt', { targetSeatId: 1 })
    other.cast(1, 'Meddle', { stackObjectId: playerBolt.id })
    other.resolveTop([])
    other.resolveAll()
    expect(other.seats[0].lifeTotal).toBe(17)
  })

  it('redirects an activated ability with a single target, then draws (Reroute)', () => {
    const game = table()
    game.permanent(2, 'Prodigal Pyromancer', 'pyromancer')
    game.seats[0].mainDeck = [game.copy('Grizzly Bears', 'library-card')]
    game.state.prioritySeatId = 2
    const activated: any = activateLandAbility(game.seats, game.state, 2, 'pyromancer', 0, undefined, undefined, 1)
    expect(activated.ok, activated.error).toBe(true)
    const ability = game.state.stack.at(-1)
    expect(ability.kind).toBe('activatedAbility')
    game.cast(1, 'Reroute', { stackObjectId: ability.id })
    // Pyromancer itself and seat 2 are legal: seat 1 picks seat 2.
    game.resolveTop([{ seatId: 1, value: 'seat:2' }])
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['library-card'])
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('changes the target of a spell or ability that targets only itself to a creature (Silver Wyvern)', () => {
    const game = table()
    game.permanent(1, 'Silver Wyvern', 'wyvern')
    game.permanent(2, 'Grizzly Bears', 'bear')
    const bolt = game.cast(2, 'Lightning Bolt', { targetCardId: 'wyvern' })
    game.state.prioritySeatId = 1
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'wyvern', 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, bolt.id)
    expect(activated.ok, activated.error).toBe(true)
    // Grizzly Bears is the only other creature (players aren't offered).
    game.resolveTop([])
    game.resolveAll()
    expect(game.seats[1].graveyardCards.map((card: any) => card.name).sort()).toEqual(['Grizzly Bears', 'Lightning Bolt'])
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['wyvern'])
  })
})

describe('choosing new targets for a spell or ability (CT1)', () => {
  it('keeps or changes each target (Redirect)', () => {
    const kept = table()
    const bolt = kept.cast(2, 'Lightning Bolt', { targetSeatId: 1 })
    kept.cast(1, 'Redirect', { stackObjectId: bolt.id })
    kept.resolveTop([{ seatId: 1, value: 'keep' }])
    kept.resolveAll()
    expect(kept.seats[0].lifeTotal).toBe(17)

    const changed = table()
    changed.permanent(2, 'Grizzly Bears', 'bear')
    const otherBolt = changed.cast(2, 'Lightning Bolt', { targetSeatId: 1 })
    changed.cast(1, 'Redirect', { stackObjectId: otherBolt.id })
    changed.resolveTop([{ seatId: 1, value: 'card:bear' }])
    changed.resolveAll()
    expect(changed.seats[0].lifeTotal).toBe(20)
    expect(changed.seats[1].graveyardCards.map((card: any) => card.name)).toContain('Grizzly Bears')
  })

  it('changes the target of a triggered or activated ability too (Deflecting Swat)', () => {
    const game = table()
    game.permanent(2, 'Prodigal Pyromancer', 'pyromancer')
    game.state.prioritySeatId = 2
    const activated: any = activateLandAbility(game.seats, game.state, 2, 'pyromancer', 0, undefined, undefined, 1)
    expect(activated.ok, activated.error).toBe(true)
    game.cast(1, 'Deflecting Swat', { stackObjectId: game.state.stack.at(-1).id })
    const resolved: any = resolveTopOfStack(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    // Keep, or the other legal targets: Prodigal Pyromancer itself and seat 2.
    expect(game.decision().options.map((option: any) => option.value)).toEqual(['keep', 'card:pyromancer', 'seat:2'])
    expect((resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'seat:2' }) as any).ok).toBe(true)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('targets only Arcane spells (Sideswipe)', () => {
    const game = table()
    const spike = game.cast(1, 'Lava Spike', { targetSeatId: 2 })
    game.cast(2, 'Sideswipe', { stackObjectId: spike.id })
    game.resolveTop([{ seatId: 2, value: 'seat:1' }])
    game.resolveTop([])
    expect(game.seats[0].lifeTotal).toBe(17)
    expect(game.seats[1].lifeTotal).toBe(20)
    const bolt = game.cast(1, 'Lightning Bolt', { targetSeatId: 2 })
    expect((game.castResponse(2, 'Sideswipe', { stackObjectId: bolt.id }) as any).ok).toBe(false)
  })

  it('asks first, then changes the targets (Goblin Flectomancer)', () => {
    const game = table()
    game.permanent(1, 'Goblin Flectomancer', 'flectomancer')
    const bolt = game.cast(2, 'Lightning Bolt', { targetSeatId: 1 })
    game.state.prioritySeatId = 1
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'flectomancer', 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, bolt.id)
    expect(activated.ok, activated.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.name)).toEqual(['Goblin Flectomancer'])
    // Yes; the only other legal target is seat 2.
    game.resolveTop([{ seatId: 1, value: 'yes' }])
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('chooses new targets for the spell, then copies it (Wild Ricochet)', () => {
    const game = table()
    const bolt = game.cast(2, 'Lightning Bolt', { targetSeatId: 1 })
    game.cast(1, 'Wild Ricochet', { stackObjectId: bolt.id })
    // The original goes to seat 2; the copy is seat 1's and keeps that target.
    game.resolveTop([{ seatId: 1, value: 'seat:2' }])
    game.resolveTop([{ seatId: 1, value: 'keep' }])
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(14)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('chooses new targets in its second mode (Insidious Will)', () => {
    const game = table()
    const bolt = game.cast(2, 'Lightning Bolt', { targetSeatId: 1 })
    game.cast(1, 'Insidious Will', { stackObjectId: bolt.id }, { modeIndexes: [1] })
    game.resolveTop([{ seatId: 1, value: 'seat:2' }])
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('makes the new target "become the target": Ward triggers (Redirect onto Mirrorshell Crab)', () => {
    const game = table()
    // The catalog loader gives the structured Ward value (card-catalog.mjs keywordValues).
    game.permanent(1, 'Mirrorshell Crab', 'crab').keywordValues = { Ward: 3 }
    const bolt = game.cast(2, 'Lightning Bolt', { targetSeatId: 1 })
    game.cast(1, 'Redirect', { stackObjectId: bolt.id })
    game.resolveTop([{ seatId: 1, value: 'card:crab' }])
    queueTriggeredAbilities(game.seats, game.state, game.events,
      getBattlefieldTriggeredAbilities(game.seats, game.events, game.state))
    expect(game.state.stack.at(-1).label).toBe("Mirrorshell Crab's ward")
    // Seat 2 doesn't pay {3}: the Bolt is countered.
    game.resolveTop([])
    expect(game.state.pendingWardPayment).toMatchObject({ payerSeatId: 2, amount: 3 })
    expect(resolveWardPayment(game.seats, game.state, 2, false)).toMatchObject({ ok: true, paid: false })
    expect(game.state.stack).toHaveLength(0)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['crab'])
    expect(game.seats[1].graveyardCards.map((card: any) => card.name)).toEqual(['Lightning Bolt'])
  })
})
