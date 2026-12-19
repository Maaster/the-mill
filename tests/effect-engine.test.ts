import { describe, expect, it, vi } from 'vitest'
import { optionalGainLifeProgram } from '../server/engine/common-programs.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { compiled } from './support/compiled'
import {
  castSpell,
  createRulesRuntimeState,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  sanitizeRulesRuntimeState,
} from '../server/rules-engine.mjs'
import { executeRuleInstruction, isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { OPERATION_REGISTRY } from '../server/engine/ops/index.mjs'
import {
  createContinuation,
  runContinuation,
  validateContinuation,
  validateProgram,
} from '../server/engine/interpreter.mjs'
import { parseAnswer } from '../server/engine/decisions.mjs'
import { evaluateQuantity } from '../server/engine/quantities.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'

function card(id: string, name: string, typeLine: string, extra: Record<string, unknown> = {}): any {
  return {
    id, name, type_line: typeLine, ownerSeatId: 1, rotation: 0, colors: [], keywords: [],
    oracle_text: '', mana_cost: '', cmc: 0, produced_mana: [], card_faces: [], tokens: [], ...extra,
  }
}

function createTable(): any {
  const seats = [1, 2, 3].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    poisonCounters: 0,
    handCards: [] as ReturnType<typeof card>[],
    battlefieldCards: [] as ReturnType<typeof card>[],
    graveyardCards: [] as ReturnType<typeof card>[],
    exileCards: [] as ReturnType<typeof card>[],
    mainDeck: [] as ReturnType<typeof card>[],
  }))
  seats[0].battlefieldCards.push(
    card('source', 'Test Source', 'Artifact', { chargeCounters: 2 }),
    card('bear', 'Bear', 'Creature — Bear', { colors: ['G'] }),
    card('golem', 'Golem', 'Artifact Creature — Golem', { rotation: 90 }),
  )
  const turnState = {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    turnNumber: 1,
    activeSeatId: 1,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [] as number[],
  }
  return { seats, turnState }
}

describe('effect quantities', () => {
  it('reads the power captured for a tapped creature cost', () => {
    expect(evaluateQuantity({ stackObject: { costTappedCreaturePower: 4 } },
      { costTappedCreaturePower: true })).toBe(4)
    expect(evaluateQuantity({ stackObject: { costTappedCreaturePower: -2 } },
      { costTappedCreaturePower: true })).toBe(0)
    expect(evaluateQuantity({ stackObject: {} }, { costTappedCreaturePower: true })).toBe(0)
  })
})

function stackObject(instructions: Record<string, unknown>[]) {
  return {
    id: 'stack-1',
    kind: 'triggeredAbility',
    controllerSeatId: 1,
    sourceCardId: 'source',
    label: 'Test trigger',
    targets: [],
    instructions,
    cardSnapshot: card('source', 'Test Source', 'Artifact'),
  }
}

function contextFor(table: ReturnType<typeof createTable>, events: unknown[] = []) {
  return { seats: table.seats, turnState: table.turnState, stackObject: stackObject([]), events }
}

describe('effect engine contracts', () => {
  it('fires a "this turn" delayed trigger on each match until the turn ends', async () => {
    const { collectDelayedTriggers } = await import('../server/engine/index.mjs')
    const turnState: any = { turnNumber: 3, delayedTriggers: [{ id: 'camp', controllerSeatId: 1, sourceName: 'Camp',
      label: 'Camp attack trigger', when: { events: ['attackers-declared'], seatId: 1 }, program: [], bindings: {},
      createdTurnNumber: 3, repeat: 'thisTurn', eventBindings: { attackTarget: 'eventAttackTarget' } }] }
    const order = new Map([[1, 0], [2, 1]])
    const resolve = (_bindings: unknown, event: any) => ({ attackTarget: { seatId: event.defenderSeatId } })
    const first = collectDelayedTriggers(turnState, [{ type: 'attackers-declared', seatId: 1, defenderSeatId: 2 }], order, resolve)
    expect(first).toHaveLength(1)
    expect(first[0].instructions[0].bindings).toEqual({ attackTarget: { seatId: 2 } })
    // A second combat this turn triggers it again; another player's attack does not.
    expect(collectDelayedTriggers(turnState, [{ type: 'attackers-declared', seatId: 1, defenderSeatId: 2 }], order, resolve))
      .toHaveLength(1)
    expect(collectDelayedTriggers(turnState, [{ type: 'attackers-declared', seatId: 2, defenderSeatId: 1 }], order, resolve))
      .toHaveLength(0)
    turnState.turnNumber = 4
    expect(collectDelayedTriggers(turnState, [{ type: 'attackers-declared', seatId: 1, defenderSeatId: 2 }], order, resolve))
      .toHaveLength(0)
    expect(turnState.delayedTriggers).toEqual([])
  })

  it('checks per-player rules and the player answer forms of target decisions', () => {
    const objects = { type: 'chooseObjects', chooserSeatId: 1, prompt: 'Choose.', min: 0, max: 3,
      options: [{ id: 'a', name: 'A', seatId: 2 }, { id: 'b', name: 'B', seatId: 2 }, { id: 'c', name: 'C', seatId: 3 }] }
    expect(parseAnswer({ ...objects, distinctSeats: true }, { cardIds: ['a', 'b'] }))
      .toEqual({ error: 'Choose no more than one object per player.' })
    expect(parseAnswer({ ...objects, distinctSeats: true }, { cardIds: ['a', 'c'] }))
      .toEqual({ answer: { type: 'chooseObjects', cardIds: ['a', 'c'] } })
    expect(parseAnswer({ ...objects, sameSeat: true }, { values: ['a', 'c'] }))
      .toEqual({ error: "Choose objects from one player's cards." })
    const option = { type: 'chooseOption', chooserSeatId: 1, prompt: 'Choose.',
      options: [{ value: '2', label: 'Seat 2' }, { value: 'bear', label: 'Bear' }] }
    expect(parseAnswer(option, { seatId: 2 })).toEqual({ answer: { type: 'chooseOption', value: '2' } })
    expect(parseAnswer(option, { value: 2 })).toEqual({ answer: { type: 'chooseOption', value: '2' } })
    expect(parseAnswer(option, { seatId: 3 })).toEqual({ error: 'Choose one of the listed options.' })
  })

  it('registers each primitive once with a schema and an executor', () => {
    expect(OPERATION_REGISTRY.size).toBeGreaterThan(0)
    for (const [name, operation] of OPERATION_REGISTRY) {
      expect(operation.op).toBe(name)
      expect(typeof operation.execute).toBe('function')
      expect(operation.schema.check({ op: name, unknownField: true }, 'step')).toMatch(/unknown field/)
    }
  })

  it('rejects unknown operations, unknown control steps, and malformed fields', () => {
    expect(validateProgram([{ op: 'castFireball' }])).toMatch(/unknown operation/)
    expect(validateProgram([{ do: 'teleport' }])).toMatch(/unknown step/)
    expect(validateProgram([{ op: 'gainLife', players: 'you', amount: 'lots' }])).toMatch(/amount/)
    expect(validateProgram([{ op: 'gainLife', players: 'nobody', amount: 1 }])).toMatch(/players/)
    expect(validateProgram([{ op: 'gainLife', players: 'you', amount: { count: { colour: 'red' } } }]))
      .toMatch(/unknown field "colour"/)
  })
})

describe('effect engine interpreter', () => {
  it('moves the current top graveyard card to the bottom of its owner library', () => {
    const table = createTable()
    const older = card('grave-older', 'Older card', 'Sorcery')
    const top = card('grave-top', 'Top card', 'Instant')
    const existing = card('library-card', 'Library card', 'Creature')
    table.seats[0].graveyardCards.push(older, top)
    table.seats[0].mainDeck.push(existing)
    const continuation = createContinuation([{ op: 'moveTopGraveyardCard', player: 'you', to: 'libraryBottom' }])

    expect(runContinuation(contextFor(table), continuation)).toEqual({ status: 'done' })
    expect(table.seats[0].graveyardCards.map((item) => item.id)).toEqual(['grave-older'])
    expect(table.seats[0].mainDeck.map((item) => item.id)).toEqual(['grave-top', 'library-card'])
  })

  it('runs conditions, loops, and quantities against derived game state', () => {
    const table = createTable()
    const events: { type: string }[] = []
    const continuation = createContinuation([
      {
        do: 'if',
        condition: { exists: { controller: 'you', types: ['Creature'], tapped: true } },
        then: [{ op: 'gainLife', players: 'you', amount: { count: { controller: 'you', types: ['Creature'] } } }],
        else: [{ do: 'fail', error: 'unreachable' }],
      },
      { do: 'forEach', players: 'opponents', bind: 'player', body: [
        { op: 'loseLife', players: { binding: 'player' }, amount: { lifeTotal: 'subject' } },
      ] },
    ])
    table.seats[1].lifeTotal = 6
    table.seats[2].lifeTotal = 4
    expect(runContinuation(contextFor(table, events), continuation)).toEqual({ status: 'done' })
    expect(table.seats.map((seat) => seat.lifeTotal)).toEqual([22, 0, 0])
    expect(events.map((event) => event.type)).toEqual(['life-changed', 'life-changed', 'life-changed'])
  })

  it('stops for a decision, survives JSON persistence, and resumes with the answer', () => {
    const table = createTable()
    const continuation = createContinuation([
      { do: 'may', chooser: 'you', prompt: 'You may gain 3 life.', then: [
        { op: 'gainLife', players: 'you', amount: 3 },
      ] },
      { op: 'loseLife', players: 'opponents', amount: 1 },
    ])
    const waiting = runContinuation(contextFor(table), continuation)
    expect(waiting).toMatchObject({ status: 'waiting', decision: { type: 'yesNo', chooserSeatId: 1 } })
    expect(table.seats[0].lifeTotal).toBe(20)

    const restored = JSON.parse(JSON.stringify(continuation))
    expect(validateContinuation(restored)).toBeNull()
    const parsed = parseAnswer(restored.pending, { value: 'yes' })
    restored.answer = parsed.answer
    restored.pending = null
    expect(validateContinuation(restored)).toBeNull()
    expect(runContinuation(contextFor(table), restored)).toEqual({ status: 'done' })
    expect(table.seats.map((seat) => seat.lifeTotal)).toEqual([23, 19, 19])
  })

  it('keeps repeated cast offers within a total mana value', () => {
    const table = createTable()
    const ctx = contextFor(table)
    const spell = (id: string, cmc: number): any => ({ id, name: id, seatId: 1, zone: 'hand' as const, free: true,
      spellCard: { id, cmc } })
    for (const id of ['two', 'three', 'one']) table.seats[0].handCards.push(card(id, id, 'Instant'))
    const continuation = createContinuation([
      { do: 'offerCast', chooser: 'you', prompt: 'Cast spells.', bind: 'cast', repeat: true, maxTotalManaValue: 3,
        options: [spell('two', 2), spell('three', 3), spell('one', 1)] },
    ])
    expect(runContinuation(ctx, continuation)).toMatchObject({ status: 'waiting',
      decision: { options: [{ id: 'two' }, { id: 'three' }, { id: 'one' }] } })
    // Casting the two leaves 1 of the budget: only the one is offered again.
    table.seats[0].handCards = table.seats[0].handCards.filter((item: { id: string }) => item.id !== 'two')
    continuation.answer = { type: 'castOffer', cardId: 'two' }
    continuation.pending = null
    expect(runContinuation(ctx, continuation)).toMatchObject({ status: 'waiting', decision: { options: [{ id: 'one' }] } })
  })

  it('offers a cast, survives persistence, and continues when the player declines', () => {
    const table = createTable()
    const ctx = contextFor(table)
    table.seats[0].handCards.push(card('offer-spell', 'Offer Spell', 'Instant'))
    const continuation = createContinuation([
      { do: 'offerCast', chooser: 'you', prompt: 'You may cast it.', bind: 'cast',
        options: [{ id: 'offer-spell', name: 'Offer Spell', seatId: 1, zone: 'hand', spellCard: { id: 'offer-spell' } }] },
      { op: 'gainLife', players: 'you', amount: 1 },
    ])
    expect(runContinuation(ctx, continuation)).toMatchObject({ status: 'waiting',
      decision: { type: 'castOffer', sourceZone: 'effect' } })
    const restored = JSON.parse(JSON.stringify(continuation))
    expect(validateContinuation(restored)).toBeNull()
    expect(parseAnswer(restored.pending, { value: 'offer-spell' })).toEqual({ error: 'Cast one of the offered spells, or decline.' })
    restored.answer = parseAnswer(restored.pending, { value: 'decline' }).answer
    restored.pending = null
    expect(runContinuation(ctx, restored)).toEqual({ status: 'done' })
    expect(restored.bindings).toEqual({ cast: [] })
    expect(table.seats[0].lifeTotal).toBe(21)
  })

  it('chooses a target during resolution, records it, and runs the step that uses it', () => {
    const table = createTable()
    const ctx = contextFor(table)
    const program = [
      { do: 'chooseTarget', chooser: 'you', prompt: 'Choose a creature.', bind: 'target',
        target: { requirePermanent: true, requireCreature: true } },
      { op: 'tap', objects: { binding: 'target' } },
    ]
    const continuation = createContinuation(program)
    const waiting = runContinuation(ctx, continuation)
    expect(waiting).toMatchObject({ status: 'waiting', decision: { type: 'chooseOption' } })
    expect(continuation.pending.options.map((option: { value: string }) => option.value)).toEqual(['bear', 'golem'])
    const restored = JSON.parse(JSON.stringify(continuation))
    restored.answer = parseAnswer(restored.pending, { value: 'bear' }).answer
    restored.pending = null
    expect(validateContinuation(restored)).toBeNull()
    expect(runContinuation(ctx, restored)).toEqual({ status: 'done' })
    expect(ctx.stackObject.targets).toEqual([{ requirePermanent: true, requireCreature: true, cardId: 'bear' }])
    expect(table.seats[0].battlefieldCards.find((entry) => entry.id === 'bear')?.rotation).toBe(90)

    // A target that left before the answer is not chosen: the only legal one remains.
    const stale = createContinuation(program)
    const staleContext = contextFor(createTable())
    runContinuation(staleContext, stale)
    stale.answer = parseAnswer(stale.pending, { value: 'bear' }).answer
    stale.pending = null
    staleContext.seats[0].battlefieldCards = staleContext.seats[0].battlefieldCards.filter((entry) => entry.id !== 'bear')
    expect(runContinuation(staleContext, stale)).toEqual({ status: 'done' })
    expect(staleContext.stackObject.targets).toEqual([expect.objectContaining({ cardId: 'golem' })])

    // With no legal target, the instruction that needs it is skipped.
    const none = createContinuation([{ ...program[0], target: { requirePermanent: true, requireLand: true } }, program[1]])
    const noneContext = contextFor(createTable())
    expect(runContinuation(noneContext, none)).toEqual({ status: 'done' })
    expect(none.bindings).toEqual({ target: null })
  })

  it('binds objects without asking when there is no real choice, and revalidates answers', () => {
    const table = createTable()
    const program = [
      { do: 'chooseObjects', chooser: 'you', prompt: 'Choose a creature.', min: 1, max: 1,
        from: { controller: 'you', types: ['Creature'] }, bind: 'chosen' },
    ]
    const forced = createContinuation([{ ...program[0], from: { controller: 'you', types: ['Creature'], tapped: true } }])
    expect(runContinuation(contextFor(table), forced)).toEqual({ status: 'done' })
    expect(forced.bindings).toEqual({ chosen: [{ cardId: 'golem', seatId: 1 }] })

    const choice = createContinuation(program)
    const waiting = runContinuation(contextFor(table), choice)
    expect(waiting).toMatchObject({ status: 'waiting', decision: { type: 'chooseObjects', min: 1, max: 1 } })
    expect(parseAnswer(choice.pending, { value: 'not-listed' })).toEqual({
      error: 'Choose exactly 1 of the listed objects.',
    })
    choice.answer = parseAnswer(choice.pending, { value: 'bear' }).answer
    choice.pending = null
    // The chosen creature leaves before the effect resumes: the choice is dropped.
    table.seats[0].battlefieldCards = table.seats[0].battlefieldCards.filter((entry) => entry.id !== 'bear')
    expect(runContinuation(contextFor(table), choice)).toEqual({ status: 'done' })
    expect(choice.bindings).toEqual({ chosen: [] })
  })

  it('runs chosen modes in printed order', () => {
    const table = createTable()
    const continuation = createContinuation([{
      do: 'chooseMode', chooser: 'you', prompt: 'Choose two.', min: 2, max: 2,
      modes: [
        { label: 'Gain 1', program: [{ op: 'gainLife', players: 'you', amount: 1 }] },
        { label: 'Opponents lose 1', program: [{ op: 'loseLife', players: 'opponents', amount: 1 }] },
        { label: 'Gain 5', program: [{ op: 'gainLife', players: 'you', amount: 5 }] },
      ],
    }])
    const events: { type: string; seatId: number; delta: number }[] = []
    runContinuation(contextFor(table, events), continuation)
    continuation.answer = parseAnswer(continuation.pending, { values: ['2', '1'] }).answer
    continuation.pending = null
    expect(runContinuation(contextFor(table, events), continuation)).toEqual({ status: 'done' })
    expect(events.map((event) => [event.seatId, event.delta])).toEqual([[2, -1], [3, -1], [1, 5]])
  })

  it('counts creatures modified by counters or by an attached Equipment or Aura', () => {
    const table = createTable()
    table.seats[0].battlefieldCards.push(
      card('countered', 'Countered', 'Creature — Ox', { plusOneCounters: 1 }),
      card('enchanted', 'Enchanted', 'Creature — Ox'),
      card('aura', 'Aura', 'Enchantment — Aura', { attachedToCardId: 'enchanted' }),
      card('plain', 'Plain', 'Creature — Ox'),
    )
    const events: unknown[] = []
    runContinuation(contextFor(table, events), createContinuation([{
      op: 'gainLife', players: 'you', amount: { count: { controller: 'you', types: ['Creature'], modified: true } },
    }]))
    expect(table.seats[0].lifeTotal).toBe(22)
  })

  it('does not emit events for zero life changes', () => {
    const table = createTable()
    const events: unknown[] = []
    const continuation = createContinuation([
      { op: 'gainLife', players: 'you', amount: { count: { types: ['Planeswalker'] } } },
    ])
    expect(runContinuation(contextFor(table, events), continuation)).toEqual({ status: 'done' })
    expect(events).toEqual([])
  })
})

describe('effect engine on the legacy stack', () => {
  it('exiles a spell when a native counter operation declares that destination', () => {
    const table = createTable()
    const spell = { id: 'counter-me', kind: 'spell', ownerSeatId: 2, controllerSeatId: 2,
      cardSnapshot: card('countered-card', 'Dissipate Target', 'Instant', { ownerSeatId: 2 }) }
    table.turnState.stack.push(spell)
    const source = { ...stackObject([]), sourceCardId: 'source' }
    const events: unknown[] = []
    const continuation = createContinuation([{ op: 'counter', stackObject: 'counter-me', destination: 'exile' }])
    expect(runContinuation({ ...contextFor(table, events), stackObject: source }, continuation))
      .toEqual({ status: 'done' })
    expect(table.seats[1].exileCards).toContainEqual(expect.objectContaining({ id: 'countered-card' }))
    expect(table.seats[1].graveyardCards).toHaveLength(0)
    expect(events).toContainEqual(expect.objectContaining({ type: 'spell-countered', destination: 'exile' }))
  })

  it('splits two +1/+1 counters between one or two targets', () => {
    for (const [targets, expected] of [[['bear'], [2, 0]], [['bear', 'golem'], [1, 1]]] as const) {
      const split = { type: 'effectProgram', targetCardIds: [...targets], program: [{ do: 'forEach',
        cardIds: { slot: 'targetCardIds' }, bind: 'target', body: [{ op: 'addCounters', objects: { binding: 'target' },
          counterType: '+1/+1', amount: { if: { compare: { listSize: { slot: 'targetCardIds' } }, is: 'eq', to: 1 },
            then: 2, else: 1 } }] }] }
      const table = createTable()
      const events: Array<Record<string, unknown>> = []
      expect(executeRuleInstruction(table.seats, table.turnState,
        { ...stackObject([split]), targets: targets.map((cardId) => ({ cardId })) }, split, events)).toBeNull()
      const counters = ['bear', 'golem'].map((id) =>
        (table.seats[0].battlefieldCards.find((entry) => entry.id === id) as any)?.plusOneCounters ?? 0)
      expect(counters).toEqual(expected)
    }
  })

  it('asks each player in turn order to discard a card or sacrifice a permanent (Possessed Portal)', () => {
    const table = createTable()
    table.turnState.activeSeatId = 2
    table.seats[1].handCards.push(card('opp-card', 'Opponent Card', 'Instant', { ownerSeatId: 2 }),
      card('opp-keep', 'Kept Card', 'Instant', { ownerSeatId: 2 }))
    table.seats[0].handCards.push(card('my-card', 'My Card', 'Sorcery'))
    table.turnState.stack = [stackObject([{ type: 'effectProgram', program: [{"do":"forEach","players":{"set":"all","seatedOnly":true,"turnOrder":true},"bind":"portalPlayer","body":[{"do":"chooseOption","chooser":{"binding":"portalPlayer"},"bind":"portalCard","prompt":"Sacrifice a permanent or discard a card.","from":{"cards":{"player":{"binding":"portalPlayer"},"zones":[{"zone":"hand","label":"Discard"},{"zone":"battlefield","label":"Sacrifice"}]}}},{"do":"if","condition":{"bound":"portalCard"},"then":[{"op":"mark","mark":"discardedOrSacrificed","cardFrom":"portalCard"}]}]}] }])]
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    // The active player (seat 2) chooses first; seat 3 has nothing and is skipped.
    expect(table.turnState.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'my-card' }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 2, { value: 'opp-card' }).ok).toBe(true)
    expect(table.turnState.pendingKeywordChoice?.chooserSeatId).toBe(1)
    const last = resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'bear' })
    expect(last.ok).toBe(true)
    expect(table.turnState.stack).toHaveLength(0)
    expect(table.seats[1].graveyardCards.map((entry) => entry.id)).toEqual(['opp-card'])
    expect(table.seats[0].graveyardCards.map((entry) => entry.id)).toEqual(['bear'])
    expect(table.seats[0].handCards.map((entry) => entry.id)).toEqual(['my-card'])
  })

  it('pumps by a d6 roll and draws only if the creature then has the greatest power (Strength-Testing Hammer)', () => {
    for (const [random, giantPower, drawn] of [[0.99, '7', 1], [0, '7', 0], [0, '2', 1]] as const) {
      const table = createTable()
      table.seats[0].battlefieldCards.push(
        card('hammer-bear', 'Hammer Bear', 'Creature — Bear', { power: '2', toughness: '2' }),
        card('giant', 'Giant', 'Creature — Giant', { power: giantPower, toughness: '7', ownerSeatId: 2 }))
      table.seats[0].mainDeck.push(card('draw', 'Draw', 'Instant'))
      const roll = vi.spyOn(Math, 'random').mockReturnValue(random)
      const instruction = { ...{"type":"effectProgram","targetCardId":"attachedCreature","program":[{"op":"rollDie","sides":6,"bind":"roll"},{"do":"if","condition":{"objects":{"card":{"slot":"targetCardId"}},"match":{"types":["Creature"]}},"then":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"duration":"untilEndOfTurn","power":{"boundNumber":"roll"},"toughness":0},{"do":"if","condition":{"compare":{"powerOf":{"card":{"slot":"targetCardId"}}},"is":"gte","to":{"greatestPower":{"types":["Creature"]}}},"then":[{"op":"draw","players":"you","amount":1}]}]}]}, targetCardId: 'hammer-bear' }
      const events: Array<Record<string, unknown>> = []
      try {
        expect(executeRuleInstruction(table.seats, table.turnState, stackObject([instruction]), instruction, events))
          .toBeNull()
      } finally {
        roll.mockRestore()
      }
      expect(events[0]).toMatchObject({ type: 'dice-rolled', dieSides: 6, results: [random === 0 ? 1 : 6] })
      expect(table.seats[0].handCards).toHaveLength(drawn)
    }
  })

  it('reveals the top card for Druidic Satchel and keeps a non-land card in place', () => {
    for (const [typeLine, expectTop] of [['Creature — Elf', true], ['Sorcery', true], ['Basic Land — Forest', false]] as const) {
      const table = createTable()
      table.seats[0].mainDeck.push(card('bottom', 'Bottom', 'Instant'), card('top', 'Top', typeLine))
      const instruction = { type: 'effectProgram', program: [{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"op":"mark","mark":"topCardRevealed","player":"you"},{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"op":"createTokens","amount":1,"token":{"name":"Saproling","typeLine":"Token Creature — Saproling","power":1,"toughness":1,"colors":["G"],"keywords":[],"oracleText":""}}],"else":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Land"]}}},"then":[{"op":"mark","mark":"libraryCardOntoBattlefield","cardFrom":"top"}],"else":[{"op":"gainLife","players":"you","amount":2}]}]}]}] }
      const events: Array<Record<string, unknown>> = []
      expect(executeRuleInstruction(table.seats, table.turnState, stackObject([instruction]), instruction, events))
        .toBeNull()
      expect(events[0]).toMatchObject({ type: 'card-revealed', cardId: 'top' })
      expect(table.seats[0].mainDeck.map((entry) => entry.id)).toEqual(expectTop ? ['bottom', 'top'] : ['bottom'])
      if (!expectTop) expect(table.seats[0].battlefieldCards.map((entry) => entry.id)).toContain('top')
    }
  })

  function optionalLifeGainTable() {
    const table = createTable()
    table.turnState.stack = [stackObject([
      optionalGainLifeProgram(3),
      compiled({ type: 'loseLifeEachOpponent', amount: 1 }),
    ])]
    return table
  }

  it('continues identically after the decision is saved and restored', () => {
    const uninterrupted = optionalLifeGainTable()
    expect(resolveTopOfStack(uninterrupted.seats, uninterrupted.turnState)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    const restoredTable = structuredClone(uninterrupted)
    const restoredState = {
      ...restoredTable.turnState,
      ...sanitizeRulesRuntimeState(JSON.parse(JSON.stringify(restoredTable.turnState))),
    }
    expect(restoredState.pendingKeywordChoice).toEqual(uninterrupted.turnState.pendingKeywordChoice)

    const first = resolvePendingKeywordChoice(uninterrupted.seats, uninterrupted.turnState, 1, { value: 'yes' })
    const second = resolvePendingKeywordChoice(restoredTable.seats, restoredState, 1, { value: 'yes' })
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(second.events).toEqual(first.events)
    expect(restoredState.stack).toEqual(uninterrupted.turnState.stack)
    expect(restoredState.pendingKeywordChoice).toBeNull()
    expect(restoredTable.seats).toEqual(uninterrupted.seats)
    expect(uninterrupted.seats.map((seat) => seat.lifeTotal)).toEqual([23, 19, 19])
    expect(uninterrupted.turnState.stack).toEqual([])
    expect(first.events?.filter((event: { type: string }) => event.type === 'life-changed')).toHaveLength(3)
  })

  it('accepts answers only from the chooser and only for the offered options', () => {
    const table = optionalLifeGainTable()
    resolveTopOfStack(table.seats, table.turnState)
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 2, { value: 'yes' }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'maybe' })).toMatchObject({
      ok: false, error: 'Choose yes or no.',
    })
    expect(table.turnState.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'no' }).ok).toBe(true)
    expect(table.seats.map((seat) => seat.lifeTotal)).toEqual([20, 19, 19])
  })

  it('drops malformed persisted decisions and continuations', () => {
    const table = optionalLifeGainTable()
    resolveTopOfStack(table.seats, table.turnState)
    const saved = JSON.parse(JSON.stringify(table.turnState))

    const badDecision = structuredClone(saved)
    badDecision.pendingKeywordChoice.decision = { type: 'yesNo', chooserSeatId: 2 }
    expect(sanitizeRulesRuntimeState(badDecision).pendingKeywordChoice).toBeNull()

    const badContinuation = structuredClone(saved)
    badContinuation.stack[0].instructions[0].effectContinuation.frames[0].pc = 99
    expect(sanitizeRulesRuntimeState(badContinuation).stack).toEqual([])

    const foreignContinuation = structuredClone(saved)
    foreignContinuation.stack[0].instructions[1].effectContinuation = saved.stack[0].instructions[0].effectContinuation
    // A type the engine does not execute.
    foreignContinuation.stack[0].instructions[1].type = 'notAnEngineType'
    expect(sanitizeRulesRuntimeState(foreignContinuation).stack).toEqual([])
  })

  it('gains life from God, Demigod, or legendary enchantment checks through the canonical path', () => {
    const table = createTable()
    table.seats[0].lifeTotal = 4
    table.seats[0].battlefieldCards.push(
      card('god', 'Test God', 'Legendary Enchantment Creature — God'),
      card('doubler', 'Doubler', 'Enchantment', {
        oracle_text: 'If you would gain life while you have 5 or less life, you gain twice that much life instead.',
      }),
    )
    table.turnState.stack = [stackObject([
      { type: 'effectProgram', program: [{ do: 'if', condition: { exists: { controller: 'you', anyOf: [{ subtype: 'God' }, { subtype: 'Demigod' }, { supertypes: ['Legendary'], types: ['Enchantment'] }] } }, then: [{ op: 'gainLife', players: 'you', amount: 1 }] }] },
    ])]
    const result = resolveTopOfStack(table.seats, table.turnState)
    expect(result.ok).toBe(true)
    expect(table.seats[0].lifeTotal).toBe(6)
    expect(result.events).toContainEqual({ type: 'life-changed', seatId: 1, delta: 2 })
  })

  it('ends linked control effects whenever a migrated effect untaps the linked permanent', () => {
    const table = createTable()
    table.seats[0].battlefieldCards.push(card('stolen', 'Stolen Ox', 'Creature — Ox', {
      ownerSeatId: 2,
      controlLinkedSourceCardId: 'golem',
      controlLinkedOriginalControllerSeatId: 2,
      controlLinkedControllerSeatId: 1,
      controlLinkedRequiresSourceTapped: true,
    }))
    table.turnState.attackers = [{ cardId: 'golem', defenderSeatId: 2 }]
    table.turnState.stack = [stackObject([{ type: 'effectProgram',
      program: [{ op: 'untap', objects: { all: { attacking: true, types: ['Creature'] } } }] }])]
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(table.seats[0].battlefieldCards.find((entry) => entry.id === 'golem')?.rotation).toBe(0)
    expect(table.seats[0].battlefieldCards.some((entry) => entry.id === 'stolen')).toBe(false)
    expect(table.seats[1].battlefieldCards.find((entry) => entry.id === 'stolen'))
      .not.toHaveProperty('controlLinkedSourceCardId')
  })

  it('draws through migrated draw types using legacy counts and conditions', () => {
    const table = createTable()
    for (const seat of table.seats) {
      seat.mainDeck = [1, 2, 3, 4, 5, 6].map((index) => card(`deck-${seat.id}-${index}`, `Card ${index}`, 'Instant'))
    }
    table.seats[0].battlefieldCards.push(
      card('forest', 'Forest', 'Basic Land — Forest'),
      card('forest-2', 'Forest', 'Basic Land — Forest'),
      card('island', 'Island', 'Basic Land — Island'),
    )
    table.turnState.handSizeAtTurnStartBySeatId = { 1: 0 }
    table.turnState.stack = [stackObject([
      { type: 'effectProgram', program: [{ op: 'draw', players: 'you',
        amount: { distinctNames: { controller: 'you', types: ['Land'] } }, limit: 1000 }] },
      compiled({ type: 'drawCards', seatId: 1, count: { kind: 'controlledCreatureCount' },
        condition: { type: 'emptyHandAtTurnStart' } }),
      { type: 'effectProgram', program: [{ op: 'draw', players: { set: 'all', seatedOnly: true, where: { controls: { name: 'Island' } } }, amount: 1 }] },
    ])]
    const result = resolveTopOfStack(table.seats, table.turnState)
    expect(result.error).toBeUndefined()
    expect(result.ok).toBe(true)
    // 2 differently named lands + 2 creatures + 1 for controlling an Island.
    expect(table.seats.map((seat) => seat.handCards.length)).toEqual([5, 0, 0])
    expect(table.seats[0].mainDeck).toHaveLength(1)
  })

  it('offers optional draws to the named player and draws on yes', () => {
    const table = createTable()
    table.seats[1].mainDeck = [card('deck-2-1', 'Card', 'Instant'), card('deck-2-2', 'Card', 'Instant')]
    table.turnState.stack = [stackObject([{ type: 'effectProgram', program: [{ do: 'may', chooser: { seat: 2 }, prompt: 'You may draw 2 cards.', yesLabel: 'Draw 2 cards', noLabel: 'Decline', then: [{ op: 'draw', players: { seat: 2 }, amount: 2 }] }] }])]
    resolveTopOfStack(table.seats, table.turnState)
    expect(table.turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision', chooserSeatId: 2, decision: { prompt: 'You may draw 2 cards.' },
    })
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'yes' }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 2, { value: 'yes' }).ok).toBe(true)
    expect(table.seats[1].handCards.map((entry) => entry.id).sort()).toEqual(['deck-2-1', 'deck-2-2'])
  })

  it('names a card as an artifact enters, suggesting the looked-at hand and refusing land names', () => {
    const table = createTable()
    table.seats[1].handCards = [card('opp-1', 'Lightning Bolt', 'Instant')]
    table.turnState.stack = [{
      ...stackObject([{ type: 'effectProgram', program: [{ do: 'chooseName', chooser: 'you', nameKind: 'cardName',
        bind: 'cardName', excludeLandNames: true, suggestionsFromHandOf: { seat: 2 }, prompt: 'Choose a card name for {source}.' },
      { op: 'recordEntryChoice', field: 'chosenCardName', from: 'cardName' }] }]),
      kind: 'spell', ownerSeatId: 1, permanentType: 'artifact', sourceCardId: 'needle',
      cardSnapshot: { ...card('needle', 'Needle', 'Artifact'), ownerSeatId: 1, chosenOpponentSeatId: 2 },
    }]
    resolveTopOfStack(table.seats, table.turnState)
    expect(table.turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseName', nameKind: 'cardName', excludeLandNames: true, suggestions: ['Lightning Bolt'] },
    })
    const landName = (name: string) => (name === 'Forest' ? 'Forest' : undefined)
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'Forest' }, [], landName))
      .toMatchObject({ ok: false, error: 'Choose the name of a nonland card.' })
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'Lightning Bolt' }, [], landName).ok)
      .toBe(true)
    expect(table.seats[0].battlefieldCards.find((entry) => entry.id === 'needle'))
      .toMatchObject({ chosenCardName: 'Lightning Bolt' })
  })

  it('accepts only valid creature type names', () => {
    const decision = { type: 'chooseName', chooserSeatId: 1, prompt: 'Choose a creature type.',
      nameKind: 'creatureType', excludeLandNames: false, suggestions: [] }
    expect(parseAnswer(decision, { value: '  Human   Soldier ' })).toEqual({
      answer: { type: 'chooseName', value: 'Human Soldier' },
    })
    expect(parseAnswer(decision, { value: '7up' }).error).toBe('Choose a valid creature type.')
    expect(parseAnswer(decision, { value: '' }).error).toBe('Choose a valid creature type.')
  })

  describe('choosing objects during resolution (Mukotai Soulripper)', () => {
    function soulripperTable() {
      const table = createTable()
      table.turnState.stack = [stackObject([{ type: 'effectProgram', program: [{ do: 'chooseObjects', chooser: 'you', prompt: 'You may sacrifice another artifact or creature you control.', from: { controller: 'you', another: true, flipped: false, canBeSacrificed: true, anyOf: [{ types: ['Creature'] }, { typeLineHas: 'Artifact' }] }, min: 0, max: 1, bind: 'sacrificed' }, { do: 'if', condition: { bound: 'sacrificed' }, then: [{ op: 'sacrifice', objects: { binding: 'sacrificed' } }, { op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 }, { op: 'modify', effect: { targetCardId: 'sourceCard', duration: 'untilEndOfTurn', layer: 'ability', operation: { type: 'addKeywords', keywords: ['Menace'] } } }] }] }])]
      expect(resolveTopOfStack(table.seats, table.turnState)).toMatchObject({ ok: true, pendingKeywordChoice: true })
      return table
    }

    it('offers only other artifacts and creatures that can be sacrificed', () => {
      const table = soulripperTable()
      expect(table.turnState.pendingKeywordChoice).toMatchObject({
        kind: 'effect-decision',
        chooserSeatId: 1,
        decision: {
          type: 'chooseObjects',
          min: 0,
          max: 1,
          options: [{ id: 'bear', seatId: 1 }, { id: 'golem', seatId: 1 }],
        },
      })
      expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { values: ['source'] })).toMatchObject({
        ok: false, error: 'Choose 0-1 of the listed objects.',
      })
    })

    it('continues identically after the choice is saved and restored', () => {
      const uninterrupted = soulripperTable()
      const restoredTable = structuredClone(uninterrupted)
      const restoredState = {
        ...restoredTable.turnState,
        ...sanitizeRulesRuntimeState(JSON.parse(JSON.stringify(restoredTable.turnState))),
      }
      const first = resolvePendingKeywordChoice(uninterrupted.seats, uninterrupted.turnState, 1, { values: ['bear'] })
      const second = resolvePendingKeywordChoice(restoredTable.seats, restoredState, 1, { values: ['bear'] })
      expect(first.ok).toBe(true)
      expect(second.events).toEqual(first.events)
      expect(restoredTable.seats).toEqual(uninterrupted.seats)
      const source = uninterrupted.seats[0].battlefieldCards.find((entry) => entry.id === 'source')
      expect(source?.plusOneCounters).toBe(1)
      expect(uninterrupted.turnState.continuousEffects).toContainEqual(expect.objectContaining({
        targetCardId: 'source', operation: { type: 'addKeywords', keywords: ['Menace'] },
      }))
      expect(uninterrupted.seats[0].graveyardCards.map((entry) => entry.id)).toEqual(['bear'])
    })

    it('does nothing more when the chosen permanent left before the effect resumed', () => {
      const table = soulripperTable()
      const stack = table.turnState.stack[0]
      // The answer is stored, then the bear leaves before resolution resumes.
      const continuation = stack.instructions[0].effectContinuation
      continuation.answer = { type: 'chooseObjects', cardIds: ['bear'] }
      continuation.pending = null
      table.turnState.pendingKeywordChoice = null
      table.seats[0].battlefieldCards = table.seats[0].battlefieldCards.filter((entry) => entry.id !== 'bear')
      expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
      expect(table.seats[0].battlefieldCards.find((entry) => entry.id === 'source')).not.toHaveProperty('plusOneCounters')
      expect(table.turnState.continuousEffects).toEqual([])
    })
  })

  it('continues an effect that needs a decision outside stack resolution as a procedure', async () => {
    const { executeRuleInstruction } = await import('../server/rules-instructions.mjs')
    const table = createTable()
    const instruction = optionalGainLifeProgram(1)
    const before = table.seats[0].lifeTotal
    expect(executeRuleInstruction(table.seats, table.turnState, stackObject([]), instruction, [])).toBeNull()
    expect(instruction).not.toHaveProperty('effectContinuation')
    expect(table.turnState.pendingProcedure).toMatchObject({ kind: 'effect', controllerSeatId: 1 })
    expect(table.turnState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 1,
      procedureId: table.turnState.pendingProcedure.id })
    const answered = resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'yes' })
    expect(answered.ok, answered.error).toBe(true)
    expect(table.seats[0].lifeTotal).toBe(before + 1)
    expect(table.turnState.pendingProcedure).toBeUndefined()
    // With another choice already open, the effect still reports an error.
    table.turnState.pendingKeywordChoice = { kind: 'effect-decision', chooserSeatId: 1 }
    expect(executeRuleInstruction(table.seats, table.turnState, stackObject([]),
      optionalGainLifeProgram(1), []))
      .toBe('This effect needs a player decision that cannot be made here.')
  })
})

describe('effectProgram instructions', () => {
  const bolt = {
    speed: 'instant',
    manaCost: { red: 1 },
    targetKind: 'creatureOrPlayer',
    instructions: [{
      type: 'effectProgram',
      label: 'Deal 3 damage to any target.',
      targetCardId: 'targetCard',
      targetSeatId: 'targetSeat',
      targets: [{ cardId: 'targetCard', requireCreature: true }, { seatId: 'targetSeat' }],
      program: [{
        op: 'dealDamage', amount: 3,
        targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' },
      }],
    }],
  }

  function castBolt(targets: Record<string, unknown>) {
    const table = createTable()
    const spell = card('bolt', 'Test Bolt', 'Instant', { mana_cost: '{R}', cmc: 1, colors: ['R'] })
    table.seats[0].handCards.push(spell)
    Object.assign(table.seats[0], { manaCounters: { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 } })
    table.seats[1].battlefieldCards.push(card('elf', 'Elf', 'Creature — Elf', { ownerSeatId: 2, power: '1', toughness: '1' }))
    const cast = castSpell(table.seats, table.turnState, 1, 'bolt', bolt, targets)
    expect(cast.ok, cast.error).toBe(true)
    return table
  }

  it('validates definitions with target slots and rejects malformed ones', () => {
    expect(isValidRuleInstruction(bolt.instructions[0])).toBe(true)
    expect(isValidRuleInstruction({ ...bolt.instructions[0], program: [{ op: 'dealDamage' }] })).toBe(false)
    expect(isValidRuleInstruction({ ...bolt.instructions[0], targets: [{ cardId: 'someCard' }] })).toBe(false)
    expect(isValidRuleInstruction({ ...bolt.instructions[0], targets: [{ cardId: 'targetCard', run: 'x' }] }))
      .toBe(false)
  })

  it('resolves against a chosen player', () => {
    const table = castBolt({ targetSeatId: 2 })
    const result = resolveTopOfStack(table.seats, table.turnState)
    expect(result.ok, result.error).toBe(true)
    expect(table.seats[1].lifeTotal).toBe(17)
  })

  it('resolves against a chosen creature', () => {
    const table = castBolt({ targetCardId: 'elf' })
    const result = resolveTopOfStack(table.seats, table.turnState)
    expect(result.ok, result.error).toBe(true)
    expect(result.events).toContainEqual(expect.objectContaining({ type: 'damage-dealt', targetCardId: 'elf', amount: 3 }))
    expect(table.seats[1].lifeTotal).toBe(20)
  })

  it('does nothing when its only target became illegal', () => {
    const table = castBolt({ targetCardId: 'elf' })
    table.seats[1].battlefieldCards = []
    const result = resolveTopOfStack(table.seats, table.turnState)
    expect(result.ok, result.error).toBe(true)
    expect(result.events?.some((event: { type: string }) => event.type === 'damage')).toBe(false)
    expect(table.seats[0].graveyardCards.map((entry) => entry.id)).toContain('bolt')
  })

  it('survives saving and restoring while on the stack', () => {
    const table = castBolt({ targetSeatId: 3 })
    const restored = sanitizeRulesRuntimeState(JSON.parse(JSON.stringify(table.turnState)))
    expect(restored.stack).toHaveLength(1)
    const result = resolveTopOfStack(table.seats, { ...table.turnState, ...restored })
    expect(result.ok, result.error).toBe(true)
    expect(table.seats[2].lifeTotal).toBe(17)
  })
})


describe('structured characteristic changes and tokens', () => {
  it('pumps the creatures present on resolution only, and the effects survive saving', async () => {
    const { deriveCardCharacteristics } = await import('../server/rules-characteristics.mjs')
    const table = createTable()
    Object.assign(table.seats[0].battlefieldCards[1], { power: '2', toughness: '2' })
    table.turnState.stack = [stackObject([{
      type: 'effectProgram',
      program: [{
        op: 'modify',
        objects: { all: { controller: 'you', types: ['Creature'] } },
        power: 1,
        toughness: { count: { controller: 'you', types: ['Creature'] } },
        addKeywords: ['Trample'],
      }],
    }])]
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    const later = card('later', 'Later', 'Creature — Ox', { power: '1', toughness: '1' })
    table.seats[0].battlefieldCards.push(later)
    const characteristics = (entry: ReturnType<typeof card>) => deriveCardCharacteristics(
      entry, table.turnState.continuousEffects, table.seats, table.turnState)
    const bear = table.seats[0].battlefieldCards[1]
    expect(characteristics(bear)).toMatchObject({ power: 3, toughness: 4 })
    expect(characteristics(bear).keywords).toContain('Trample')
    expect(characteristics(later)).toMatchObject({ power: 1, toughness: 1 })
    const restored = sanitizeRulesRuntimeState(JSON.parse(JSON.stringify(table.turnState)))
    expect(restored.continuousEffects).toEqual(table.turnState.continuousEffects)
  })

  it('creates tokens with structured characteristics for a chosen player', () => {
    const table = createTable()
    table.turnState.stack = [stackObject([{
      type: 'effectProgram',
      program: [{
        op: 'createTokens',
        token: { name: 'Soldier', typeLine: 'Token Creature — Soldier', power: 1, toughness: 1,
          colors: ['W'], keywords: ['Vigilance'] },
        amount: 2,
        for: { seat: 2 },
        tapped: true,
      }],
    }])]
    const result = resolveTopOfStack(table.seats, table.turnState)
    expect(result.ok, result.error).toBe(true)
    const tokens = table.seats[1].battlefieldCards.filter((entry) => entry.isToken)
    expect(tokens).toHaveLength(2)
    expect(tokens[0]).toMatchObject({ name: 'Soldier', power: 1, toughness: 1, colors: ['W'],
      keywords: ['Vigilance'], rotation: 90, ownerSeatId: 2 })
    expect(result.events?.filter((event: { type: string }) => event.type === 'token-created')).toHaveLength(2)
  })

  it('rejects malformed structured forms', () => {
    expect(validateProgram([{ op: 'modify', objects: { source: true }, setColors: ['purple'] }])).toMatch(/setColors/)
    expect(validateProgram([{ op: 'createTokens', amount: 1, token: { name: 'X', typeLine: 'Token', colors: [] } }]))
      .toMatch(/keywords/)
  })
})

describe('more generic decisions', () => {
  function run(table: ReturnType<typeof createTable>, program: unknown[], answers: Record<string, unknown>[] = []) {
    const continuation = createContinuation(program)
    const events: { type: string }[] = []
    let result = runContinuation(contextFor(table, events), continuation)
    const decisions: any[] = []
    for (const choice of answers) {
      expect(result.status).toBe('waiting')
      decisions.push(continuation.pending)
      const restored = JSON.parse(JSON.stringify(continuation))
      expect(validateContinuation(restored)).toBeNull()
      const parsed = parseAnswer(restored.pending, choice)
      expect(parsed.error).toBeUndefined()
      Object.assign(continuation, restored, { answer: parsed.answer, pending: null })
      result = runContinuation(contextFor(table, events), continuation)
    }
    return { result, decisions, events, continuation }
  }

  it('chooses a player, binding nobody when declined', () => {
    const table = createTable()
    const program = [
      { do: 'choosePlayer', chooser: 'you', prompt: 'Choose an opponent.', from: 'opponents', optional: true, bind: 'p' },
      { op: 'loseLife', players: { binding: 'p' }, amount: 2 },
    ]
    const chosen = run(table, program, [{ value: '3' }])
    expect(chosen.decisions[0]).toMatchObject({ type: 'choosePlayer', options: [{ seatId: 2 }, { seatId: 3 }] })
    expect(table.seats.map((seat) => seat.lifeTotal)).toEqual([20, 20, 18])
    run(table, program, [{ value: 'none' }])
    expect(table.seats.map((seat) => seat.lifeTotal)).toEqual([20, 20, 18])
    expect(parseAnswer(chosen.decisions[0], { value: '1' }).error).toBe('Choose one of the listed players.')
  })

  it('chooses a color and a number within computed bounds', () => {
    const table = createTable()
    for (const seat of table.seats) seat.mainDeck = [1, 2, 3].map((index) => card(`d${seat.id}${index}`, 'C', 'Instant'))
    const { decisions, continuation } = run(table, [
      { do: 'chooseOption', chooser: 'you', prompt: 'Choose a color.', from: 'color', bind: 'color' },
      { do: 'chooseNumber', chooser: 'you', prompt: 'Choose a number.', min: 0,
        max: { count: { controller: 'you', types: ['Creature'] } }, bind: 'n' },
      { op: 'draw', players: 'you', amount: { boundNumber: 'n' } },
    ], [{ value: 'G' }, { value: '2' }])
    expect(decisions.map((decision) => decision.type)).toEqual(['chooseOption', 'chooseNumber'])
    expect(decisions[1]).toMatchObject({ min: 0, max: 2 })
    expect(continuation.bindings).toMatchObject({ color: { value: 'G' }, n: { value: 2 } })
    expect(table.seats[0].handCards).toHaveLength(2)
    expect(parseAnswer(decisions[1], { value: '3' }).error).toBe('Choose a number from 0 to 2.')
  })

  it('divides damage among chosen creatures', () => {
    const table = createTable()
    Object.assign(table.seats[0].battlefieldCards[1], { power: '2', toughness: '2' })
    Object.assign(table.seats[0].battlefieldCards[2], { power: '3', toughness: '3' })
    const { decisions, events } = run(table, [
      { do: 'chooseObjects', chooser: 'you', prompt: 'Choose up to two creatures.', min: 1, max: 2,
        from: { types: ['Creature'] }, bind: 'targets' },
      { do: 'distribute', chooser: 'you', prompt: 'Divide 4 damage.', amount: 4, among: 'targets', bind: 'split' },
      { do: 'forEach', entries: 'split', bind: 'each', body: [
        { op: 'dealDamage', amount: { boundAmount: 'each' }, targetCardId: { binding: 'each' } },
      ] },
    ], [{ values: ['bear', 'golem'] }, { distribution: { 'card:bear': 1, 'card:golem': 3 } }])
    expect(decisions[1]).toMatchObject({ type: 'distribute', total: 4, minEach: 1,
      options: [{ value: 'card:bear', label: 'Bear' }, { value: 'card:golem', label: 'Golem' }] })
    expect(parseAnswer(decisions[1], { distribution: { 'card:bear': 4, 'card:golem': 0 } }).error)
      .toBe('Divide exactly 4, giving each choice at least 1.')
    expect(events.filter((event) => event.type === 'damage-dealt').map((event: any) => [event.targetCardId, event.amount]))
      .toEqual([['bear', 1], ['golem', 3]])
  })

  it('orders cards and keeps every card', () => {
    const table = createTable()
    const continuation = createContinuation([
      { do: 'orderObjects', chooser: 'you', prompt: 'Order these.', objects: 'cards', bind: 'ordered' },
    ])
    continuation.bindings.cards = [{ cardId: 'bear', seatId: 1 }, { cardId: 'golem', seatId: 1 }]
    expect(runContinuation(contextFor(table), continuation)).toMatchObject({
      status: 'waiting', decision: { type: 'orderObjects', options: [{ id: 'bear' }, { id: 'golem' }] },
    })
    expect(parseAnswer(continuation.pending, { values: ['golem'] }).error).toBe('Put every listed card in an order.')
    continuation.answer = parseAnswer(continuation.pending, { values: ['golem', 'bear'] }).answer
    continuation.pending = null
    runContinuation(contextFor(table), continuation)
    expect(continuation.bindings.ordered.map((entry: { cardId: string }) => entry.cardId)).toEqual(['golem', 'bear'])
  })

  it('pays an optional mana cost only when the player can', () => {
    const table = createTable()
    Object.assign(table.seats[0], { manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } })
    const program = [{ do: 'payCost', payer: 'you', prompt: 'You may pay {2}.', mana: { generic: 2 },
      then: [{ op: 'gainLife', players: 'you', amount: 5 }] }]
    const paid = run(table, program, [{ value: 'pay' }])
    expect(paid.decisions[0]).toMatchObject({ type: 'payCost', canPay: true })
    expect(table.seats[0].lifeTotal).toBe(25)
    expect((table.seats[0] as any).manaCounters.colorless).toBe(0)
    const continuation = createContinuation(program)
    runContinuation(contextFor(table), continuation)
    expect(continuation.pending).toMatchObject({ canPay: false })
  })

  it('offers each affordable way to pay a hybrid mana cost and spends the chosen color', () => {
    const table = createTable()
    Object.assign(table.seats[0], { manaCounters: { white: 1, blue: 0, black: 1, red: 0, green: 0, colorless: 0 } })
    const program = [{ do: 'payCost', payer: 'you', prompt: 'You may pay {W/B}.', mana: { hybrid: [['white', 'black']] },
      then: [{ op: 'gainLife', players: 'you', amount: 1 }] }]
    const paid = run(table, program, [{ value: 'black' }])
    expect(paid.decisions[0]).toMatchObject({ type: 'payCost', canPay: true,
      ways: [{ value: 'white', label: 'Pay {W}' }, { value: 'black', label: 'Pay {B}' }] })
    expect(table.seats[0].lifeTotal).toBe(21)
    expect((table.seats[0] as any).manaCounters).toMatchObject({ white: 1, black: 0 })
    // Only the colors the player has are offered; a way that isn't offered is
    // not a valid answer.
    const continuation = createContinuation(program)
    runContinuation(contextFor(table), continuation)
    expect(continuation.pending).toMatchObject({ canPay: true, ways: [{ value: 'white' }] })
    expect(parseAnswer(continuation.pending, { value: 'black' }).error).toBe('Choose whether to pay.')
  })

  it('pays a cost once per counter with payCost times', () => {
    const table = createTable()
    Object.assign(table.seats[0], { manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } })
    const source = table.seats[0].battlefieldCards.find((card: { id: string }) => card.id === 'source') as any
    source.ageCounters = 3
    const program = [{ do: 'payCost', payer: 'you', prompt: 'Pay {1} for each age counter.', mana: { generic: 1 },
      times: { counters: 'age', of: { lookup: 'battlefield' } }, then: [{ op: 'gainLife', players: 'you', amount: 2 }] }]
    const paid = run(table, program, [{ value: 'pay' }])
    expect(paid.decisions[0]).toMatchObject({ type: 'payCost', mana: { generic: 3 }, canPay: true })
    expect(table.seats[0].lifeTotal).toBe(22)
    expect((table.seats[0] as any).manaCounters.colorless).toBe(0)
    // A fourth counter makes it unaffordable.
    source.ageCounters = 4
    const continuation = createContinuation(program)
    runContinuation(contextFor(table), continuation)
    expect(continuation.pending).toMatchObject({ mana: { generic: 4 }, canPay: false })
  })

  it('checks a mana payment when the player answers, so mana added after the prompt counts', () => {
    const table = createTable()
    Object.assign(table.seats[0], { manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } })
    table.turnState.stack = [stackObject([{ type: 'effectProgram', program: [{ do: 'payCost', payer: 'you',
      prompt: 'You may pay {2}.', mana: { generic: 2 }, then: [{ op: 'gainLife', players: 'you', amount: 5 }] }] }])]
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(table.turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'payCost', canPay: false })
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'pay' }))
      .toMatchObject({ ok: false, error: 'You no longer have enough mana to pay.' })
    ;(table.seats[0] as any).manaCounters.colorless = 2
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'pay' }).ok).toBe(true)
    expect(table.seats[0].lifeTotal).toBe(25)
    expect((table.seats[0] as any).manaCounters.colorless).toBe(0)
  })
})

describe('delayed triggered abilities', () => {
  async function queue(table: ReturnType<typeof createTable>, events: Record<string, unknown>[]) {
    const { queueTriggeredAbilities } = await import('../server/rules-engine.mjs')
    return queueTriggeredAbilities(table.seats, table.turnState, events, [])
  }

  function resolveProgram(table: ReturnType<typeof createTable>, program: unknown[]) {
    table.turnState.stack = [stackObject([{ type: 'effectProgram', program }])]
    const result = resolveTopOfStack(table.seats, table.turnState)
    expect(result.ok, result.error).toBe(true)
  }

  it('keeps an exiled card with its owner while granting play permission to the controller', () => {
    const table = createTable()
    const exiled = card('opponent-top', 'Opponent Spell', 'Sorcery')
    table.seats[1].mainDeck.push(exiled)
    resolveProgram(table, [{ op: 'exileTopForPlay', library: { seat: 2 },
      permission: 'play', duration: 'endOfCurrentTurn', permissionController: 'you',
      linkToSource: true }])
    expect(table.seats[1].exileCards).toContain(exiled)
    expect(table.seats[0].exileCards).not.toContain(exiled)
    expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play' })
    expect(exiled.exiledWithCardId).toBe('source')
  })

  it('fires once at the next end step with the bindings it was created with', async () => {
    const table = createTable()
    resolveProgram(table, [
      { do: 'chooseObjects', chooser: 'you', prompt: 'Choose', min: 1, max: 1,
        from: { types: ['Creature'], tapped: true }, bind: 'it' },
      { do: 'delayedTrigger', when: { events: ['turn-end-step-begins'] },
        label: 'Destroy it at the beginning of the next end step.',
        program: [{ op: 'destroy', objects: { binding: 'it' } }] },
    ])
    expect(table.turnState.delayedTriggers).toHaveLength(1)
    expect(await queue(table, [{ type: 'upkeep-begins', seatId: 1 }])).toBe(0)
    expect(await queue(table, [{ type: 'turn-end-step-begins', seatId: 1 }])).toBe(1)
    expect(table.turnState.delayedTriggers).toEqual([])
    expect(table.turnState.stack[0]).toMatchObject({
      kind: 'triggeredAbility', label: 'Destroy it at the beginning of the next end step.',
    })
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(table.seats[0].battlefieldCards.some((entry) => entry.id === 'golem')).toBe(false)
    expect(table.seats[0].graveyardCards.map((entry) => entry.id)).toEqual(['golem'])
    expect(await queue(table, [{ type: 'turn-end-step-begins', seatId: 2 }])).toBe(0)
  })

  it('draws for a scheduled end-step draw at the real end step event, once', async () => {
    const table = createTable()
    table.seats[0].mainDeck = [card('library-card', 'Library Card', 'Instant')]
    // The delayed draw a mana payment's follow-up schedules.
    table.turnState.stack = [stackObject([{ type: 'effectProgram', program: [{ do: 'delayedTrigger',
      when: { events: ['end-step-begins', 'turn-end-step-begins'] }, label: 'Draw a card at the beginning of the next end step',
      program: [{ op: 'draw', players: { seat: 1 }, amount: 1 }] }] }])]
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(table.turnState.delayedTriggers).toHaveLength(1)
    const handSize = table.seats[0].handCards.length
    expect(await queue(table, [{ type: 'turn-end-step-begins', seatId: 2 }])).toBe(1)
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(table.seats[0].handCards).toHaveLength(handSize + 1)
    expect(await queue(table, [{ type: 'turn-end-step-begins', seatId: 1 }])).toBe(0)
  })

  it('watches a particular card leaving the battlefield', async () => {
    const table = createTable()
    resolveProgram(table, [
      { do: 'chooseObjects', chooser: 'you', prompt: 'Choose', min: 1, max: 1,
        from: { types: ['Creature'], tapped: false }, bind: 'it' },
      { do: 'delayedTrigger', when: { events: ['leaves-battlefield'], card: { binding: 'it' } },
        label: 'When it leaves the battlefield, you gain 3 life.',
        program: [{ op: 'gainLife', players: 'you', amount: 3 }] },
    ])
    expect(await queue(table, [{ type: 'creature-died', cardId: 'golem', seatId: 1 }])).toBe(0)
    expect(await queue(table, [{ type: 'creature-died', cardId: 'bear', seatId: 1 }])).toBe(1)
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(table.seats[0].lifeTotal).toBe(23)
  })

  it('survives saving and the next turn, and drops malformed entries', async () => {
    const { advanceCombatStep } = await import('../server/combat-rules.mjs')
    const table = createTable()
    resolveProgram(table, [{ do: 'delayedTrigger', when: { events: ['upkeep-begins'], seat: 'you' },
      label: 'At your next upkeep, draw a card.', program: [{ op: 'draw', players: 'you', amount: 1 }] }])
    const saved = JSON.parse(JSON.stringify(table.turnState))
    expect(sanitizeRulesRuntimeState(saved).delayedTriggers).toEqual(table.turnState.delayedTriggers)
    saved.delayedTriggers.push({ ...saved.delayedTriggers[0], program: [{ op: 'explode' }] })
    expect(sanitizeRulesRuntimeState(saved).delayedTriggers).toHaveLength(1)
    const next = advanceCombatStep(table.seats, { ...table.turnState, step: 'cleanup' })
    expect(next.ok, next.error).toBe(true)
    expect(next.turnState.delayedTriggers).toEqual(table.turnState.delayedTriggers)
    expect(next.turnState.delayedTriggers[0].when).toEqual({ events: ['upkeep-begins'], seatId: 1 })
  })

  it('rejects malformed delayed trigger steps', () => {
    expect(validateProgram([{ do: 'delayedTrigger', when: { events: ['Bad Event'] }, label: 'x', program: [] }]))
      .toMatch(/events/)
    expect(validateProgram([{ do: 'delayedTrigger', when: { events: ['x'], card: 'everything' }, label: 'x',
      program: [] }])).toMatch(/card/)
  })
})

describe('abilities whose instructions are effect programs', () => {
  it('runs a triggered ability that refers to the event card', async () => {
    const { queueTriggeredAbilities } = await import('../server/rules-engine.mjs')
    const table = createTable()
    const event = { type: 'permanent-entered', cardId: 'bear', seatId: 1 }
    const definitions = [{
      eventType: 'permanent-entered',
      sourceCardId: 'source',
      controllerSeatId: 1,
      label: 'Whenever a creature enters, put a +1/+1 counter on it.',
      instructions: [{
        type: 'effectProgram',
        eventCardId: 'eventCard',
        program: [{ op: 'addCounters', objects: { card: { slot: 'eventCardId' } }, counterType: '+1/+1', amount: 1 }],
      }],
    }]
    expect(queueTriggeredAbilities(table.seats, table.turnState, [event], definitions)).toBe(1)
    expect(table.turnState.stack[0].instructions[0].eventCardId).toBe('bear')
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(table.seats[0].battlefieldCards[1].plusOneCounters).toBe(1)
  })

  it('runs a targeted triggered ability through the normal target choice', async () => {
    const { queueTriggeredAbilities } = await import('../server/rules-engine.mjs')
    const table = createTable()
    table.seats[1].battlefieldCards.push(card('elf', 'Elf', 'Creature — Elf', { ownerSeatId: 2 }))
    const definitions = [{
      eventType: 'upkeep-begins',
      sourceCardId: 'source',
      controllerSeatId: 1,
      targetKind: 'creature',
      label: 'At the beginning of your upkeep, destroy target creature.',
      instructions: [{
        type: 'effectProgram',
        targetCardId: 'targetCard',
        targets: [{ cardId: 'targetCard', requireCreature: true }],
        program: [{ op: 'destroy', objects: { card: { slot: 'targetCardId' } } }],
      }],
    }]
    expect(queueTriggeredAbilities(table.seats, table.turnState, [{ type: 'upkeep-begins', seatId: 1 }],
      definitions)).toBe(1)
    expect(triggerTargetView(table.turnState)).toMatchObject({ kind: 'triggerTarget' })
    const chosen = resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'elf' })
    expect(chosen.ok, chosen.error).toBe(true)
    const result = resolveTopOfStack(table.seats, table.turnState)
    expect(result.ok, result.error).toBe(true)
    expect(table.seats[1].graveyardCards.map((entry) => entry.id)).toEqual(['elf'])
  })

  it('runs an activated ability, paying its cost and choosing its target', async () => {
    const { activateLandAbility } = await import('../server/rules-engine.mjs')
    const table = createTable()
    const land = card('mill', 'Test Mill', 'Land', {
      landRulesDefinition: {
        activatedAbilities: [{
          kind: 'ruleSequence',
          manaCost: { generic: 1 },
          tapCost: true,
          sacrificeSource: false,
          targetKind: 'creature',
          instructions: [{
            type: 'effectProgram',
            targetCardId: 'targetCard',
            targets: [{ cardId: 'targetCard', requireCreature: true }],
            program: [{ op: 'modify', objects: { card: { slot: 'targetCardId' } }, power: 2, toughness: 0 }],
          }],
        }],
      },
    })
    table.seats[0].battlefieldCards.push(land)
    Object.assign(table.seats[0], { manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } })
    const activation = activateLandAbility(table.seats, table.turnState, 1, 'mill', 0, 'bear')
    expect(activation.ok, activation.error).toBe(true)
    expect(land.rotation).toBe(90)
    expect((table.seats[0] as any).manaCounters.colorless).toBe(0)
    const result = resolveTopOfStack(table.seats, table.turnState)
    expect(result.ok, result.error).toBe(true)
    expect(table.turnState.continuousEffects).toContainEqual(expect.objectContaining({
      targetCardId: 'bear', operation: { type: 'modifyPowerToughness', power: 2, toughness: 0 },
    }))
  })
})

describe('native effect-engine triggered abilities', () => {
  async function queue(table: ReturnType<typeof createTable>, events: Record<string, unknown>[], definitions: unknown[]) {
    const { queueTriggeredAbilities } = await import('../server/rules-engine.mjs')
    return queueTriggeredAbilities(table.seats, table.turnState, events, definitions)
  }
  const base = { sourceCardId: 'source', controllerSeatId: 1 }

  it('matches self, controller, and object conditions', async () => {
    const table = createTable()
    const definitions = [
      { ...base, label: 'When this enters, gain 1 life.', when: { events: ['permanent-entered'], self: true },
        program: [{ op: 'gainLife', players: 'you', amount: 1 }] },
      { ...base, label: 'Whenever a creature an opponent controls dies, gain 2 life.',
        when: { events: ['creature-died'], controller: 'opponent' },
        program: [{ op: 'gainLife', players: 'you', amount: 2 }] },
      { ...base, label: 'Whenever an artifact creature you control enters, scry.',
        when: { events: ['permanent-entered'], object: { controller: 'you', types: ['Artifact', 'Creature'] } },
        program: [{ op: 'gainLife', players: 'you', amount: 4 }] },
    ]
    expect(await queue(table, [{ type: 'permanent-entered', cardId: 'source', seatId: 1 }], definitions)).toBe(1)
    expect(await queue(table, [{ type: 'creature-died', cardId: 'x', seatId: 1 }], definitions)).toBe(0)
    expect(await queue(table, [{ type: 'creature-died', cardId: 'x', seatId: 2 }], definitions)).toBe(1)
    expect(await queue(table, [{ type: 'permanent-entered', cardId: 'bear', seatId: 1 }], definitions)).toBe(0)
    expect(await queue(table, [{ type: 'permanent-entered', cardId: 'golem', seatId: 1 }], definitions)).toBe(1)
    while (table.turnState.stack.length > 0) expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(table.seats[0].lifeTotal).toBe(27)
  })

  it('chooses targets for a native trigger and fizzles without one', async () => {
    const table = createTable()
    table.seats[1].battlefieldCards.push(card('elf', 'Elf', 'Creature — Elf', { ownerSeatId: 2 }))
    const definitions = [{ ...base, label: 'At the beginning of your upkeep, tap target creature.',
      when: { events: ['upkeep-begins'], controller: 'you' }, targetKind: 'creature',
      targets: [{ cardId: 'targetCard', requireCreature: true }],
      program: [{ op: 'tap', objects: { card: { slot: 'targetCardId' } } }] }]
    expect(await queue(table, [{ type: 'upkeep-begins', seatId: 2 }], definitions)).toBe(0)
    expect(await queue(table, [{ type: 'upkeep-begins', seatId: 1 }], definitions)).toBe(1)
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'elf' }).ok).toBe(true)
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(table.seats[1].battlefieldCards.find((entry) => entry.id === 'elf')?.rotation).toBe(90)
  })

  it('ignores malformed native triggers', async () => {
    const table = createTable()
    expect(await queue(table, [{ type: 'upkeep-begins', seatId: 1 }], [{ ...base, when: { events: ['upkeep-begins'] },
      program: [{ op: 'explode' }] }])).toBe(0)
  })
})

describe('draw replacements as engine decisions', () => {
  function dredgeTable() {
    const table = createTable()
    const seat = table.seats[0]
    seat.mainDeck = [1, 2, 3, 4, 5].map((index) => card(`deck-${index}`, `Deck ${index}`, 'Instant'))
    seat.graveyardCards = [card('dredger', 'Test Dredger', 'Creature — Zombie',
      { keywords: ['Dredge'], keywordValues: { Dredge: 2 } })]
    table.turnState.stack = [stackObject([{ type: 'effectProgram', program: [
      { op: 'draw', players: 'you', amount: 2 },
      { op: 'gainLife', players: 'you', amount: 1 },
    ] }])]
    expect(resolveTopOfStack(table.seats, table.turnState)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    return table
  }

  it('offers dredge as a choice, applies it, then continues the program', () => {
    const table = dredgeTable()
    expect(table.turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseOption', options: [{ value: 'draw' }, { value: 'dredger', label: 'Dredge Test Dredger' }] },
    })
    const restored = { ...table.turnState, ...sanitizeRulesRuntimeState(JSON.parse(JSON.stringify(table.turnState))) }
    const result = resolvePendingKeywordChoice(table.seats, restored, 1, { value: 'dredger' })
    expect(result.ok, result.error).toBe(true)
    const seat = table.seats[0]
    expect(seat.handCards.map((entry) => entry.id)).toContain('dredger')
    expect(seat.handCards).toHaveLength(2)
    expect(seat.graveyardCards).toHaveLength(2)
    expect(seat.mainDeck).toHaveLength(2)
    expect(seat.lifeTotal).toBe(21)
    expect(result.events).toContainEqual(expect.objectContaining({ type: 'dredge-replaced-draw', milledCount: 2 }))
  })

  it('reveals a dredged card as the Pact Weapon draw', () => {
    const table = createTable()
    const seat = table.seats[0]
    seat.mainDeck = [1, 2, 3].map((index) => card(`deck-${index}`, `Deck ${index}`, 'Instant'))
    seat.graveyardCards = [card('dredger', 'Test Dredger', 'Creature — Zombie',
      { cmc: 3, keywords: ['Dredge'], keywordValues: { Dredge: 2 } })]
    table.turnState.stack = [stackObject([{ type: 'effectProgram', targetCardId: 'bear', program: [
        { do: 'if', condition: { playerExists: 'you' }, then: [
          { op: 'draw', players: 'you', amount: 1, bind: 'pactDrawn' },
          { do: 'forEach', entries: 'pactDrawn', bind: 'pactCard', body: [
            { op: 'mark', mark: 'drawnCardRevealedForPump', cardFrom: 'pactCard', data: { targetCardId: { slot: 'targetCardId' } } }] }] }] }])]
    expect(resolveTopOfStack(table.seats, table.turnState)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    const result = resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'dredger' })
    expect(result.ok, result.error).toBe(true)
    expect(seat.handCards.map((entry) => entry.id)).toContain('dredger')
    expect(seat.lifeTotal).toBe(17)
    expect(result.events).toContainEqual(expect.objectContaining({ type: 'card-revealed', cardId: 'dredger' }))
  })

  it('draws normally when the player declines to dredge, asking again for each card', () => {
    const table = dredgeTable()
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'draw' }).ok).toBe(true)
    // Each card is its own draw (rule 121.2): Dredge is offered for the second one too.
    expect(table.seats[0].handCards).toHaveLength(1)
    expect(table.turnState.pendingKeywordChoice?.decision?.options).toContainEqual(
      expect.objectContaining({ value: 'dredger' }))
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'draw' }).ok).toBe(true)
    expect(table.seats[0].handCards).toHaveLength(2)
    expect(table.seats[0].graveyardCards.map((entry) => entry.id)).toEqual(['dredger'])
    expect(table.seats[0].lifeTotal).toBe(21)
  })

  it('lets each card of a multi-card draw be dredged separately', () => {
    const table = dredgeTable()
    table.seats[0].graveyardCards.push(card('second-dredger', 'Second Dredger', 'Creature — Zombie',
      { keywords: ['Dredge'], keywordValues: { Dredge: 1 } }))
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'dredger' }).ok).toBe(true)
    // The second draw is replaced on its own.
    expect(table.turnState.pendingKeywordChoice?.decision?.options).toContainEqual(
      expect.objectContaining({ value: 'second-dredger' }))
    expect(resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'second-dredger' }).ok).toBe(true)
    expect(table.seats[0].handCards.map((entry) => entry.id)).toEqual(['dredger', 'second-dredger'])
    expect(table.seats[0].mainDeck).toHaveLength(2)
    expect(table.seats[0].lifeTotal).toBe(21)
  })

  it('starts the draw again when the chosen dredge card left before the effect resumed', () => {
    const table = dredgeTable()
    table.seats[0].graveyardCards = []
    const result = resolvePendingKeywordChoice(table.seats, table.turnState, 1, { value: 'dredger' })
    expect(result.ok, result.error).toBe(true)
    expect(table.seats[0].handCards.map((entry) => entry.id)).not.toContain('dredger')
    expect(table.seats[0].handCards).toHaveLength(2)
    expect(table.turnState.stack).toEqual([])
  })

  it('lets the affected player order noncommuting draw replacements and resumes the draw', () => {
    const table = createTable()
    const seat = table.seats[0]
    seat.mainDeck = [card('replacement-top', 'Replacement Top', 'Instant')]
    seat.battlefieldCards.push(
      card('omen', 'Omen Machine', 'Artifact', { oracle_text: "Players can't draw cards. At the beginning of each player's draw step, that player exiles the top card of their library. If it's a land card, the player puts it onto the battlefield. Otherwise, the player casts it without paying its mana cost if able." }),
      card('uba', 'Uba Mask', 'Artifact', { oracle_text: 'If a player would draw a card, that player exiles that card face up instead.\nEach player may play lands and cast spells from among cards they exiled with this artifact this turn.' }),
    )
    refreshBattlefieldRuleEffects(table.seats, table.turnState)
    table.turnState.stack = [stackObject([{ type: 'effectProgram', program: [
      { op: 'draw', players: 'you', amount: 1 },
      { op: 'gainLife', players: 'you', amount: 1 },
    ] }])]

    const started = resolveTopOfStack(table.seats, table.turnState)
    expect(started).toMatchObject({ ok: true, pendingKeywordChoice: true })
    const pending = table.turnState.pendingKeywordChoice
    expect(pending).toMatchObject({ kind: 'effect-decision', chooserSeatId: 1,
      decision: { type: 'orderObjects', options: expect.arrayContaining([
        expect.objectContaining({ id: expect.any(String), name: expect.stringContaining('Omen Machine') }),
        expect.objectContaining({ id: expect.any(String), name: expect.stringContaining('Uba Mask') }),
      ]) } })

    // Uba Mask first exiles the card; Omen Machine then sets the remaining draw to zero.
    const ids = pending.decision.options.map((option: { id: string; name: string }) => option.id)
    const ubaFirst = [ids.find((id: string) => pending.decision.options.find((option: { id: string }) => option.id === id).name.includes('Uba Mask')),
      ids.find((id: string) => pending.decision.options.find((option: { id: string }) => option.id === id).name.includes('Omen Machine'))]
    const result = resolvePendingKeywordChoice(table.seats, table.turnState, 1, { values: ubaFirst })
    expect(result.ok, result.error).toBe(true)
    expect(seat.exileCards.map((entry) => entry.id)).toContain('replacement-top')
    expect(seat.handCards).toHaveLength(0)
    expect(seat.lifeTotal).toBe(21)
    expect(table.turnState.stack).toHaveLength(0)
  })
})

describe('cardIn and filled conditions', () => {
  it('checks a card in a zone against a filter', () => {
    const table = createTable()
    const seat = table.seats[0]
    seat.handCards.push(card('hand-land', 'Hand Land', 'Land'), card('hand-instant', 'Hand Instant', 'Instant'))
    const exileIfNonland = (cardId: string) => ({ do: 'if',
      condition: { cardIn: { card: cardId, zone: 'hand', player: 'you', where: { not: { types: ['Land'] } } } },
      then: [{ op: 'exileHandCard', card: cardId, linkToSource: true }] })
    table.turnState.stack = [stackObject([{ type: 'effectProgram',
      program: [exileIfNonland('hand-land'), exileIfNonland('hand-instant')] }])]
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(seat.handCards.map((entry) => entry.id)).toEqual(['hand-land'])
    expect(seat.exileCards.map((entry) => entry.id)).toEqual(['hand-instant'])
  })

  it('skips an effect whose chosen damage source slot was not filled', () => {
    const table = createTable()
    const program = [{ do: 'if', condition: { filled: 'damageSourceCardId' },
      then: [{ op: 'gainLife', players: 'you', amount: 1 }] }]
    table.turnState.stack = [stackObject([{ type: 'effectProgram', damageSourceCardId: 'chosenDamageSource', program }])]
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(table.seats[0].lifeTotal).toBe(20)
    table.turnState.stack = [stackObject([{ type: 'effectProgram', damageSourceCardId: 'bear', program }])]
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(table.seats[0].lifeTotal).toBe(21)
  })
})

describe('draw-step draws with replacement choices', () => {
  const omenText = "Players can't draw cards. At the beginning of each player's draw step, that player exiles the top card of their library. If it's a land card, the player puts it onto the battlefield. Otherwise, the player casts it without paying its mana cost if able."
  const ubaText = 'If a player would draw a card, that player exiles that card face up instead.\nEach player may play lands and cast spells from among cards they exiled with this artifact this turn.'

  it('lets the active player order noncommuting draw replacements in the draw step (rule 616.1)', async () => {
    const { advanceCombatStep } = await import('../server/combat-rules.mjs')
    const table = createTable()
    const seat = table.seats[0]
    seat.mainDeck = [card('second-card', 'Second Card', 'Instant'), card('top-card', 'Top Card', 'Instant')]
    seat.battlefieldCards.push(
      card('omen', 'Omen Machine', 'Artifact', { oracle_text: omenText }),
      card('uba', 'Uba Mask', 'Artifact', { oracle_text: ubaText }),
    )
    refreshBattlefieldRuleEffects(table.seats, table.turnState)
    table.turnState.step = 'upkeep'

    const drawStep = advanceCombatStep(table.seats, table.turnState, getBattlefieldTriggeredAbilities)
    expect(drawStep).toMatchObject({ ok: true, pendingKeywordChoice: true, turnState: { step: 'draw', prioritySeatId: null } })
    const pending = drawStep.turnState.pendingKeywordChoice
    expect(pending).toMatchObject({ chooserSeatId: 1, decision: { type: 'orderObjects' } })
    // Omen Machine's "beginning of the draw step" trigger still triggered.
    expect(drawStep.turnState.stack.map((entry: { sourceCardId?: string }) => entry.sourceCardId)).toEqual(['omen'])

    // Uba Mask first: the top card is exiled face up and nothing is drawn.
    const options = pending.decision.options as { id: string; name: string }[]
    const order = ['Uba Mask', 'Omen Machine'].map((name) => options.find((option) => option.name.includes(name))!.id)
    const answered = resolvePendingKeywordChoice(table.seats, drawStep.turnState, 1, { values: order })
    expect(answered.ok, answered.error).toBe(true)
    expect(seat.exileCards.map((entry) => entry.id)).toContain('top-card')
    expect(seat.handCards).toHaveLength(0)
    expect(drawStep.turnState.pendingKeywordChoice ?? null).toBeNull()
    expect(drawStep.turnState.prioritySeatId).toBe(1)
  })

  it('asks for the replacement order of the monarch’s end-step draw and keeps priority waiting', async () => {
    const { advanceCombatStep } = await import('../server/combat-rules.mjs')
    const table = createTable()
    const seat = table.seats[0]
    seat.mainDeck = [card('top-card', 'Top Card', 'Instant')]
    seat.battlefieldCards.push(
      card('omen', 'Omen Machine', 'Artifact', { oracle_text: omenText }),
      card('uba', 'Uba Mask', 'Artifact', { oracle_text: ubaText }),
    )
    refreshBattlefieldRuleEffects(table.seats, table.turnState)
    Object.assign(table.turnState, { step: 'postcombatMain', monarchSeatId: 1 })

    const endStep = advanceCombatStep(table.seats, table.turnState, getBattlefieldTriggeredAbilities)
    expect(endStep).toMatchObject({ ok: true, pendingKeywordChoice: true, turnState: { step: 'endStep', prioritySeatId: null } })
    const pending = endStep.turnState.pendingKeywordChoice
    expect(pending).toMatchObject({ chooserSeatId: 1, decision: { type: 'orderObjects' } })
    const options = pending.decision.options as { id: string; name: string }[]
    const order = ['Omen Machine', 'Uba Mask'].map((name) => options.find((option) => option.name.includes(name))!.id)
    expect(resolvePendingKeywordChoice(table.seats, endStep.turnState, 1, { values: order }).ok).toBe(true)
    // Omen Machine first: the draw is prevented and the library is untouched.
    expect(seat.mainDeck.map((entry) => entry.id)).toEqual(['top-card'])
    expect(seat.handCards).toHaveLength(0)
    expect(endStep.turnState.prioritySeatId).toBe(1)
  })

  it('keeps "beginning of the draw step" triggers when Dredge replaces the draw-step draw', async () => {
    const { advanceCombatStep } = await import('../server/combat-rules.mjs')
    const table = createTable()
    const seat = table.seats[0]
    seat.mainDeck = [card('mill-1', 'Mill One', 'Instant'), card('mill-2', 'Mill Two', 'Instant'), card('top-card', 'Top Card', 'Instant')]
    seat.graveyardCards.push(card('dredger', 'Dredger', 'Creature — Zombie', { keywords: ['Dredge'], keywordValues: { Dredge: 2 } }))
    seat.battlefieldCards.push(card('omen', 'Omen Machine', 'Artifact', { oracle_text: omenText }))
    // Omen Machine's draw prevention is not part of this test.
    table.turnState.step = 'upkeep'

    const drawStep = advanceCombatStep(table.seats, table.turnState, getBattlefieldTriggeredAbilities)
    expect(drawStep).toMatchObject({ ok: true, pendingKeywordChoice: true, turnState: { step: 'draw', prioritySeatId: null } })
    expect(drawStep.turnState.stack.map((entry: { sourceCardId?: string }) => entry.sourceCardId)).toEqual(['omen'])
    const answered = resolvePendingKeywordChoice(table.seats, drawStep.turnState, 1, { value: 'dredger' })
    expect(answered.ok, answered.error).toBe(true)
    expect(seat.handCards.map((entry) => entry.id)).toEqual(['dredger'])
    expect(drawStep.turnState.prioritySeatId).toBe(1)
  })
})

describe('life-gain replacements as engine decisions', () => {
  it('orders noncommuting replacements and resumes the life operation', () => {
    const table = createTable()
    const seat = table.seats[0]
    table.turnState.replacementEffects = [
      { id: 'set-two', eventType: 'life-gain', operation: { type: 'setAmount', amount: 2 },
        sourceCardId: 'source', timestamp: 1 },
      { id: 'double-gain', eventType: 'life-gain', operation: { type: 'doubleLifeGain' },
        sourceCardId: 'source', timestamp: 2 },
    ]
    table.turnState.stack = [stackObject([{ type: 'effectProgram', program: [
      { op: 'gainLife', players: 'you', amount: 3 },
      { op: 'loseLife', players: 'you', amount: 1 },
    ] }])]

    expect(resolveTopOfStack(table.seats, table.turnState)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(table.turnState.pendingKeywordChoice.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 1,
      options: [{ id: 'set-two' }, { id: 'double-gain' }] })
    const result = resolvePendingKeywordChoice(table.seats, table.turnState, 1,
      { values: ['double-gain', 'set-two'] })
    expect(result.ok, result.error).toBe(true)
    // Doubling 3 then setting to 2 gains 2; the next operation still runs.
    expect(seat.lifeTotal).toBe(21)
    expect(table.turnState.stack).toHaveLength(0)
  })

  it('applies one life-gain replacement without opening a choice', () => {
    const table = createTable()
    table.turnState.replacementEffects = [{ id: 'double-gain', eventType: 'life-gain',
      operation: { type: 'doubleLifeGain' }, sourceCardId: 'source', timestamp: 1 }]
    table.turnState.stack = [stackObject([{ type: 'effectProgram', program: [
      { op: 'gainLife', players: 'you', amount: 2 },
    ] }])]
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(table.seats[0].lifeTotal).toBe(24)
    expect(table.turnState.stack).toHaveLength(0)
  })
})

describe('noncombat damage replacements as engine decisions', () => {
  it('orders damage replacements before applying damage and resumes the program', () => {
    const table = createTable()
    const target = table.seats[1]
    target.mainDeck = [card('damage-top-1', 'Top One', 'Instant'), card('damage-top-2', 'Top Two', 'Instant')]
    table.turnState.replacementEffects = [
      { id: 'exile-for-damage', eventType: 'damage', operation: { type: 'exileCardsForDamage' },
        sourceCardId: 'source', timestamp: 1 },
      { id: 'prevent-damage', eventType: 'damage', operation: { type: 'prevent' },
        sourceCardId: 'source', timestamp: 2 },
    ]
    table.turnState.stack = [stackObject([{ type: 'effectProgram', program: [
      { op: 'dealDamage', amount: 2, targetSeatId: 2 },
      { op: 'gainLife', players: 'you', amount: 1 },
    ] }])]

    expect(resolveTopOfStack(table.seats, table.turnState)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(table.turnState.pendingKeywordChoice).toMatchObject({ chooserSeatId: 2,
      decision: { type: 'orderObjects', options: [{ id: 'exile-for-damage' }, { id: 'prevent-damage' }] } })
    const result = resolvePendingKeywordChoice(table.seats, table.turnState, 2,
      { values: ['prevent-damage', 'exile-for-damage'] })
    expect(result.ok, result.error).toBe(true)
    expect(target.exileCards).toEqual([])
    expect(target.lifeTotal).toBe(20)
    expect(table.seats[0].lifeTotal).toBe(21)
    expect(table.turnState.stack).toHaveLength(0)
  })
})

describe('native activated abilities', () => {
  async function landWith(ability: Record<string, unknown>) {
    const { toActivatedAbility } = await import('../server/engine/index.mjs')
    const table = createTable()
    const land = card('mill', 'Test Mill', 'Land', {
      landRulesDefinition: { activatedAbilities: [toActivatedAbility(ability)] },
    })
    table.seats[0].battlefieldCards.push(land)
    Object.assign(table.seats[0], { manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } })
    return { table, land }
  }

  it('pays every cost and resolves its program', async () => {
    const { activateLandAbility } = await import('../server/rules-engine.mjs')
    const { table, land } = await landWith({
      cost: { mana: { generic: 1 }, tap: true, life: 2, sacrifice: { filter: 'creature', count: 1 } },
      label: 'Draw two cards.',
      program: [{ op: 'gainLife', players: 'you', amount: 5 }],
    })
    const activation = activateLandAbility(table.seats, table.turnState, 1, 'mill', 0, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, ['bear'])
    expect(activation.ok, activation.error).toBe(true)
    expect(land.rotation).toBe(90)
    expect(table.seats[0].lifeTotal).toBe(18)
    expect(table.seats[0].graveyardCards.map((entry) => entry.id)).toEqual(['bear'])
    expect(resolveTopOfStack(table.seats, table.turnState).ok).toBe(true)
    expect(table.seats[0].lifeTotal).toBe(23)
  })

  it('changes nothing when a cost cannot be paid', async () => {
    const { activateLandAbility } = await import('../server/rules-engine.mjs')
    const { table } = await landWith({
      cost: { mana: { generic: 1 }, tap: true, removeCounters: { counterType: 'charge', amount: 3 } },
      program: [{ op: 'gainLife', players: 'you', amount: 5 }],
    })
    const before = structuredClone({ seats: table.seats, turnState: table.turnState })
    const activation = activateLandAbility(table.seats, table.turnState, 1, 'mill', 0)
    expect(activation.ok).toBe(false)
    expect({ seats: table.seats, turnState: table.turnState }).toEqual(before)
  })

  it('rejects malformed native abilities', async () => {
    const { validActivatedAbility, toActivatedAbility } = await import('../server/engine/index.mjs')
    expect(validActivatedAbility({ cost: { tap: true }, program: [{ op: 'gainLife', players: 'you', amount: 1 }] }))
      .toBe(true)
    expect(validActivatedAbility({ cost: { sacrifice: { filter: 'goblinOrElf', count: 1 } }, program: [] })).toBe(false)
    expect(() => toActivatedAbility({ cost: {}, program: [{ op: 'explode' }] })).toThrow(/Invalid activated ability/)
  })

  it('validates and lowers native replacement ability data', async () => {
    const { validReplacementAbility, toReplacementEffects } = await import('../server/engine/index.mjs')
    const ability = { eventType: 'draw', modification: { type: 'prevent' }, selfReplacement: false }
    expect(validReplacementAbility(ability)).toBe(true)
    expect(validReplacementAbility({ ...ability, eventType: 'not-an-event' })).toBe(false)
    expect(validReplacementAbility({ ...ability, modification: { type: 'unknown' } })).toBe(false)
    expect(toReplacementEffects([ability])).toEqual([
      { eventType: 'draw', operation: { type: 'prevent' } },
    ])
  })
})

describe('native static abilities', () => {
  async function withStatic(ability: Record<string, unknown>) {
    const { toStaticEffects } = await import('../server/engine/index.mjs')
    const table = createTable()
    Object.assign(table.seats[0].battlefieldCards[1], { power: '2', toughness: '2' })
    Object.assign(table.seats[0].battlefieldCards[2], { power: '3', toughness: '3' })
    table.seats[1].battlefieldCards.push(card('elf', 'Elf', 'Creature — Elf', { ownerSeatId: 2, power: '1', toughness: '1' }))
    table.turnState.continuousEffects = toStaticEffects(ability).map((effect: object, index: number) => ({
      ...effect, id: `static-${index}`, sourceCardId: 'source', controllerSeatId: 1, timestamp: index + 1,
    }))
    const { deriveCardCharacteristics } = await import('../server/rules-characteristics.mjs')
    const derive = (cardId: string) => {
      const entry = table.seats.flatMap((seat) => seat.battlefieldCards).find((candidate) => candidate.id === cardId)!
      return deriveCardCharacteristics(entry, table.turnState.continuousEffects, table.seats, table.turnState)
    }
    return { table, derive }
  }

  it('applies to matching permanents only, while the source is on the battlefield', async () => {
    const { table, derive } = await withStatic({
      affected: { controller: 'you', types: ['Creature'], another: true }, power: 1, toughness: 1,
      addKeywords: ['Vigilance'],
    })
    expect(derive('bear')).toMatchObject({ power: 3, toughness: 3 })
    expect(derive('bear').keywords).toContain('Vigilance')
    expect(derive('elf')).toMatchObject({ power: 1, toughness: 1 })
    const later = card('later', 'Later', 'Creature — Ox', { power: '1', toughness: '1' })
    table.seats[0].battlefieldCards.push(later)
    expect(derive('later')).toMatchObject({ power: 2, toughness: 2 })
    table.seats[0].battlefieldCards.shift()
    expect(derive('bear')).toMatchObject({ power: 2, toughness: 2 })
  })

  it('counts with quantities without recursing into itself', async () => {
    const { table, derive } = await withStatic({
      affected: { types: ['Artifact', 'Creature'] },
      power: { count: { controller: 'you', types: ['Artifact'] } },
    })
    expect(derive('golem')).toMatchObject({ power: 5, toughness: 3 })
    expect(derive('bear')).toMatchObject({ power: 2 })
    const restored = sanitizeRulesRuntimeState(JSON.parse(JSON.stringify(table.turnState)))
    expect(restored.continuousEffects).toEqual(table.turnState.continuousEffects)
  })

  it('rejects malformed static abilities', async () => {
    const { toStaticEffects } = await import('../server/engine/index.mjs')
    expect(() => toStaticEffects({ affected: { colour: 'red' }, power: 1 })).toThrow(/Invalid static ability/)
  })
})
