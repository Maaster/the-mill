import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { io as createSocketClient, type Socket } from 'socket.io-client'
import { createTableServer } from '../server.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { beginSubgame, finishSubgame } from '../server/engine/subgames.mjs'
import { collectDelayedTriggers, createDelayedTrigger, sanitizeDelayedTriggers } from '../server/engine/delayed.mjs'
import {
  answerEffectDecision,
  executeLegacyInstruction,
  resumeHaltedProcedure,
  startProcedure,
  validateContinuation,
  validateProgram,
} from '../server/engine/index.mjs'
import { sanitizeRulesRuntimeState } from '../server/engine/rules-runtime.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { loadTurnState, saveTableState } from '../server/table/table-store.mjs'

function makeSeat(id: number, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    resumeToken: `token-${id}`,
    playerName: `Player ${id}`,
    isEliminated: false,
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    landManaProvenance: [],
    mainDeck: [],
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    phasedOutPermanentGroups: [],
    ...overrides,
  }
}

function makeDeck(prefix: string, count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    id: `${prefix}-${idx + 1}`,
    name: `${prefix} Card ${idx + 1}`,
    type_line: 'Creature — Bear',
    power: '2',
    toughness: '2',
    cmc: 2,
  }))
}

describe('Remediation A (#413 Items 4–7): Runtime Persistence, Subgames, Interpreter, Sanitization & HTTP SPA', () => {
  const servers: Array<Awaited<ReturnType<typeof createTableServer>>> = []
  const sockets: Socket[] = []
  const tempDirs: string[] = []
  let CARDS: Map<string, any>

  beforeAll(async () => {
    CARDS = await loadCommanderCardMap([
      'Tekuthal, Inquiry Dominus',
      'Topography Tracker',
      'The Valeyard',
      'Grizzly Bears',
    ])
  })

  afterEach(async () => {
    while (sockets.length > 0) sockets.pop()!.disconnect()
    while (servers.length > 0) await servers.pop()!.close()
    while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
  })

  // ---------------------------------------------------------------------------
  // Item 4: persistTableState preserves turnState across manual sandbox actions
  // ---------------------------------------------------------------------------
  it('Item 4: search-library, inspect-top-card, and inspect-one-more preserve persisted turnState on disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mtg-remediation-413-item4-'))
    tempDirs.push(dir)
    const tableStatePath = join(dir, 'table-state.json')

    const mockCatalog = {
      getStatus: () => ({ ready: true, count: 1 }),
      isImporting: () => false,
      findPlayableCardByName: () => ({
        id: 'cat-island',
        name: 'Island',
        type_line: 'Basic Land — Island',
        oracle_text: '({T}: Add {U}.)',
        produced_mana: ['U'],
      }),
      findSupplementalCards: () => [],
      findPlanarCards: () => [],
      getCreatureTypes: () => ['Bear'],
    }

    // Seed an active table-state.json with turnNumber = 7 and activeSeatId = 1 (rulesEnabled: false for sandbox)
    const seededSeats = [
      makeSeat(1, {
        ownerSocketId: null,
        resumeToken: null,
        mainDeck: [
          { name: 'Island', type_line: 'Basic Land — Island' },
          { name: 'Island', type_line: 'Basic Land — Island' },
          { name: 'Island', type_line: 'Basic Land — Island' },
        ],
      }),
      makeSeat(2),
      makeSeat(3),
      makeSeat(4),
    ]
    const seededTurnState = {
      turnNumber: 7,
      activeSeatId: 1,
      gameStarted: false,
      mulliganWindowOpen: false,
      rulesEnabled: false,
      step: 'precombatMain',
      attackers: [],
      blockers: [],
      damageResolved: false,
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      gameOver: false,
      winnerSeatId: null,
    }
    saveTableState(tableStatePath, seededSeats, seededTurnState)

    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      tableStatePath,
      persistState: true,
      loadSavedTableState: true,
      loadSavedDecksFromDisk: false,
      testMode: true,
      cardCatalog: mockCatalog,
    })
    servers.push(server)
    const port = await server.listen(0, '127.0.0.1')
    const sock = createSocketClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] })
    sockets.push(sock)
    await new Promise<void>((resolve) => sock.once('connect', () => resolve()))

    const emitAck = (event: string, ...args: unknown[]) =>
      new Promise<any>((resolve) => sock.emit(event, ...args, resolve))

    const claim = await emitAck('claim-seat', { seatId: 1, playerName: 'Player 1' })
    expect(claim.ok).toBe(true)

    // Seed turnNumber = 7 via test route after claiming seat 1
    const seedRes = await fetch(`http://127.0.0.1:${port}/api/test/seed-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preserveClaims: true,
        seats: [
          {
            id: 1,
            mainDeck: [
              { name: 'Island', type_line: 'Basic Land — Island' },
              { name: 'Island', type_line: 'Basic Land — Island' },
              { name: 'Island', type_line: 'Basic Land — Island' },
            ],
          },
        ],
        turnState: {
          turnNumber: 7,
          activeSeatId: 1,
          gameStarted: true,
          mulliganWindowOpen: false,
          rulesEnabled: false,
          step: 'precombatMain',
          prioritySeatId: 1,
        },
      }),
    })
    expect(seedRes.status).toBe(200)

    // Trigger search-library (assigns IDs to cards without IDs and calls persistTableState)
    const searchRes = await emitAck('search-library', { targetSeatId: 1, zone: 'library' })
    expect(searchRes.ok).toBe(true)
    const afterSearch = loadTurnState(tableStatePath, [makeSeat(1)])
    expect(afterSearch.turnNumber).toBe(7)
    expect(afterSearch.activeSeatId).toBe(1)

    // Trigger inspect-top-card (calls persistTableState)
    const inspectRes = await emitAck('inspect-top-card', 'scry')
    expect(inspectRes.ok).toBe(true)
    const afterInspect = loadTurnState(tableStatePath, [makeSeat(1)])
    expect(afterInspect.turnNumber).toBe(7)
    expect(afterInspect.activeSeatId).toBe(1)

    // Trigger inspect-one-more (calls persistTableState)
    const moreRes = await emitAck('inspect-one-more')
    expect(moreRes.ok).toBe(true)
    const afterMore = loadTurnState(tableStatePath, [makeSeat(1)])
    expect(afterMore.turnNumber).toBe(7)
    expect(afterMore.activeSeatId).toBe(1)
  })

  // ---------------------------------------------------------------------------
  // Item 5: Enter the Dungeon finishSubgame creates valid delayed trigger
  // ---------------------------------------------------------------------------
  it('Item 5: Enter the Dungeon finishSubgame registers a schema-valid subgame-ended delayed trigger that fires cleanly without TypeError', () => {
    const s1 = makeSeat(1, { lifeTotal: 30, mainDeck: makeDeck('P1', 15) })
    const s2 = makeSeat(2, { lifeTotal: 30, mainDeck: makeDeck('P2', 15) })
    const seats = [s1, s2]
    const turnState: any = {
      turnNumber: 3,
      activeSeatId: 1,
      step: 'precombatMain',
      stack: [],
      continuousEffects: [],
      delayedTriggers: [],
    }

    beginSubgame(seats, turnState, { variant: 'enterTheDungeon', startingLife: 5, sourceName: 'Enter the Dungeon' }, [])
    const finishEvents: any[] = []
    const res = finishSubgame(seats, turnState, 1, finishEvents)
    expect(res.ok).toBe(true)

    // Delayed trigger must have valid `when.events`, `bindings`, `createdTurnNumber`, and survive sanitization
    expect(turnState.delayedTriggers).toHaveLength(1)
    const trigger = turnState.delayedTriggers[0]
    expect(trigger.when?.events).toEqual(['subgame-ended'])
    expect(trigger.bindings).toEqual({})
    expect(trigger.createdTurnNumber).toBe(3)
    expect(sanitizeDelayedTriggers(turnState.delayedTriggers, validateProgram)).toHaveLength(1)

    // Unrelated event must NOT throw TypeError and must leave trigger pending
    const orderIndex = new Map<number, number>([[1, 0], [2, 1]])
    const unrelated = collectDelayedTriggers(turnState, [{ type: 'upkeep-begins', seatId: 1 }], orderIndex)
    expect(unrelated).toEqual([])
    expect(turnState.delayedTriggers).toHaveLength(1)

    // The subgame-ended event emitted by finishSubgame fires the 2-card tutor trigger!
    const fired = collectDelayedTriggers(turnState, finishEvents, orderIndex)
    expect(fired).toHaveLength(1)
    expect(fired[0].controllerSeatId).toBe(1)
    expect(fired[0].cardSnapshot.name).toBe('Enter the Dungeon')
    expect(fired[0].instructions[0].program[0]).toMatchObject({
      op: 'searchLibrary',
      player: 'you',
      spec: { searchCount: 2, destination: 'hand' },
    })
    expect(turnState.delayedTriggers).toHaveLength(0)
  })

  // ---------------------------------------------------------------------------
  // Item 6: Tekuthal, Topography Tracker, and The Valeyard survive mid-choice sanitize
  // ---------------------------------------------------------------------------
  it('Item 6a: Tekuthal proliferate expansion uses a child frame, survives sanitizeRulesRuntimeState mid-choice, and does not mutate shared forEach steps', () => {
    const tekuthal = {
      ...CARDS.get('Tekuthal, Inquiry Dominus'),
      id: 'tekuthal-1',
      ownerSeatId: 1,
      controllerSeatId: 1,
    }
    const targetCreature: any = {
      ...CARDS.get('Grizzly Bears'),
      id: 'bear-1',
      ownerSeatId: 1,
      controllerSeatId: 1,
    }
    adjustPermanentCounter(targetCreature, '+1/+1', 1)
    const s1 = makeSeat(1, { battlefieldCards: [tekuthal, targetCreature] })
    const s2 = makeSeat(2)
    const seats = [s1, s2]

    const sharedLoopBody = [
      {
        do: 'chooseObjects',
        chooser: 'you',
        from: { hasCounters: true },
        min: 0,
        max: 10,
        bind: 'prolifTargets',
        prompt: 'Choose any number of permanents with counters to proliferate.',
      },
      { op: 'proliferate', objects: { binding: 'prolifTargets' } },
    ]
    const program = [
      { do: 'forEach', times: 1, bind: 'pass', body: sharedLoopBody },
    ]
    const instruction: any = { type: 'effectProgram', label: 'Proliferate', program }
    const stackObject: any = {
      id: 'spell-tekuthal',
      kind: 'spell',
      controllerSeatId: 1,
      cardSnapshot: { id: 'card-spell', name: 'Contentious Plan', type_line: 'Sorcery' },
      label: 'Contentious Plan',
      instructions: [instruction],
    }
    const turnState: any = {
      turnNumber: 2,
      activeSeatId: 1,
      step: 'precombatMain',
      stack: [stackObject],
      continuousEffects: [],
    }

    refreshBattlefieldRuleEffects(seats, turnState)
    const events: any[] = []
    const err1 = executeLegacyInstruction(seats, turnState, stackObject, instruction, events, { resumable: true })
    expect(err1).toBeNull()
    expect(turnState.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(instruction.effectContinuation).toBeDefined()

    // Shared forEach body was NOT mutated in place
    expect(sharedLoopBody).toHaveLength(2)
    expect((sharedLoopBody[0] as any).__proliferateReplaced).toBeUndefined()

    // Continuation validates cleanly and survives sanitizeRulesRuntimeState
    expect(validateContinuation(instruction.effectContinuation)).toBeNull()
    const sanitized = sanitizeRulesRuntimeState(turnState)
    expect(sanitized.stack.some((item: any) => item.id === 'spell-tekuthal')).toBe(true)
    expect(sanitized.pendingKeywordChoice?.stackObjectId).toBe('spell-tekuthal')

    // Complete first proliferate pass -> pauses for second proliferate pass
    expect(answerEffectDecision(turnState, stackObject, turnState.pendingKeywordChoice, 1, { cardIds: ['bear-1'] }, seats).ok).toBe(true)
    const err2 = executeLegacyInstruction(seats, turnState, stackObject, instruction, events, { resumable: true })
    expect(err2).toBeNull()
    expect(turnState.pendingKeywordChoice?.kind).toBe('effect-decision')

    // Complete second proliferate pass -> finishes with 2 extra +1/+1 counters (total 3)
    expect(answerEffectDecision(turnState, stackObject, turnState.pendingKeywordChoice, 1, { cardIds: ['bear-1'] }, seats).ok).toBe(true)
    const err3 = executeLegacyInstruction(seats, turnState, stackObject, instruction, events, { resumable: true })
    expect(err3).toBeNull()
    expect(turnState.pendingKeywordChoice).toBeNull()
    expect(getCounterAmount(targetCreature, '+1/+1')).toBe(3)
  })

  it('Item 6b: Topography Tracker explore expansion uses a child frame, survives sanitizeRulesRuntimeState mid-choice, and does not mutate shared forEach steps', () => {
    const tracker = {
      ...CARDS.get('Topography Tracker'),
      id: 'tracker-1',
      ownerSeatId: 1,
      controllerSeatId: 1,
    }
    const explorer = {
      id: 'explorer-1',
      name: 'Merfolk Branchwalker',
      type_line: 'Creature — Merfolk Scout',
      power: '2',
      toughness: '1',
      ownerSeatId: 1,
      controllerSeatId: 1,
    }
    const s1 = makeSeat(1, {
      battlefieldCards: [tracker, explorer],
      mainDeck: makeDeck('Lib', 5),
    })
    const s2 = makeSeat(2)
    const seats = [s1, s2]

    const sharedLoopBody = [
      { op: 'inspectLibrary', player: 'you', mode: 'explore', count: 1, creature: { card: 'explorer-1' } },
    ]
    const program = [
      { do: 'forEach', times: 1, bind: 'pass', body: sharedLoopBody },
    ]
    const instruction: any = { type: 'effectProgram', label: 'Explore', program }
    const stackObject: any = {
      id: 'spell-explore',
      kind: 'triggeredAbility',
      controllerSeatId: 1,
      sourceCardId: 'explorer-1',
      cardSnapshot: explorer,
      label: 'Merfolk Branchwalker',
      instructions: [instruction],
    }
    const turnState: any = {
      turnNumber: 2,
      activeSeatId: 1,
      step: 'precombatMain',
      stack: [stackObject],
      continuousEffects: [],
    }

    refreshBattlefieldRuleEffects(seats, turnState)
    const events: any[] = []
    const err = executeLegacyInstruction(seats, turnState, stackObject, instruction, events, { resumable: true })
    expect(err).toBeNull()
    expect(s1.pendingInspection).toBeTruthy()
    expect(stackObject.resumeAfterHalt?.effectContinuation).toBeDefined()

    // Shared forEach body was NOT mutated in place
    expect(sharedLoopBody).toHaveLength(1)
    expect((sharedLoopBody[0] as any).__exploreReplaced).toBeUndefined()

    // Halted continuation validates cleanly and survives sanitizeRulesRuntimeState
    expect(validateContinuation(stackObject.resumeAfterHalt.effectContinuation)).toBeNull()
    stackObject.instructions = [stackObject.resumeAfterHalt]
    const sanitized = sanitizeRulesRuntimeState(turnState)
    expect(sanitized.stack.some((item: any) => item.id === 'spell-explore')).toBe(true)
  })

  it('Item 6c: The Valeyard villainous choice expansion uses a valid frame flag and binding name and survives sanitizeRulesRuntimeState mid-choice', () => {
    const valeyard = {
      ...CARDS.get('The Valeyard'),
      id: 'valeyard-1',
      ownerSeatId: 1,
      controllerSeatId: 1,
    }
    const s1 = makeSeat(1, { battlefieldCards: [valeyard] })
    const s2 = makeSeat(2, { lifeTotal: 40 })
    const seats = [s1, s2]

    const sharedLoopBody = [
      {
        do: 'chooseOption',
        chooser: { seat: 2 },
        bind: 'villainChoice',
        prompt: 'Face a villainous choice — Lose 3 life, or controller gains 3 life.',
        from: {
          values: [
            { value: 'loseLife', label: 'Lose 3 life' },
            { value: 'gainLife', label: 'Opponent gains 3 life' },
          ],
        },
      },
      {
        do: 'if',
        condition: { chosen: 'villainChoice', value: 'loseLife' },
        then: [{ op: 'loseLife', players: { seat: 2 }, amount: 3 }],
      },
      {
        do: 'if',
        condition: { chosen: 'villainChoice', value: 'gainLife' },
        then: [{ op: 'gainLife', players: { seat: 1 }, amount: 3 }],
      },
    ]
    const program = [
      { do: 'forEach', times: 1, bind: 'pass', body: sharedLoopBody },
    ]
    const instruction: any = { type: 'effectProgram', label: 'Villainous Choice', program }
    const stackObject: any = {
      id: 'spell-valeyard',
      kind: 'spell',
      controllerSeatId: 1,
      cardSnapshot: { id: 'card-vc', name: 'Dalek Drone', type_line: 'Sorcery' },
      label: 'Dalek Drone',
      instructions: [instruction],
    }
    const turnState: any = {
      turnNumber: 2,
      activeSeatId: 1,
      step: 'precombatMain',
      stack: [stackObject],
      continuousEffects: [],
    }

    refreshBattlefieldRuleEffects(seats, turnState)
    const events: any[] = []
    const err1 = executeLegacyInstruction(seats, turnState, stackObject, instruction, events, { resumable: true })
    expect(err1).toBeNull()
    expect(turnState.pendingKeywordChoice?.chooserSeatId).toBe(2)

    // Shared body was NOT mutated and no underscore step property was attached
    expect((sharedLoopBody[0] as any)._villainousExpanded).toBeUndefined()

    // Continuation validates cleanly and survives sanitizeRulesRuntimeState
    expect(validateContinuation(instruction.effectContinuation)).toBeNull()
    const sanitized = sanitizeRulesRuntimeState(turnState)
    expect(sanitized.stack.some((item: any) => item.id === 'spell-valeyard')).toBe(true)
    expect(sanitized.pendingKeywordChoice?.stackObjectId).toBe('spell-valeyard')

    // Answer both villainous choice passes (lose 3 life twice -> 34)
    expect(answerEffectDecision(turnState, stackObject, turnState.pendingKeywordChoice, 2, { value: 'loseLife' }, seats).ok).toBe(true)
    expect(executeLegacyInstruction(seats, turnState, stackObject, instruction, events, { resumable: true })).toBeNull()
    expect(turnState.pendingKeywordChoice?.chooserSeatId).toBe(2)

    expect(answerEffectDecision(turnState, stackObject, turnState.pendingKeywordChoice, 2, { value: 'loseLife' }, seats).ok).toBe(true)
    expect(executeLegacyInstruction(seats, turnState, stackObject, instruction, events, { resumable: true })).toBeNull()
    expect(turnState.pendingKeywordChoice).toBeNull()
    expect(s2.lifeTotal).toBe(34)
  })

  // ---------------------------------------------------------------------------
  // Item 7: Sanitization schema drift & HTTP SPA missing dist/index.html
  // ---------------------------------------------------------------------------
  it('Item 7a: delayed triggers with modes and p64a/p64d fields survive sanitizeRulesRuntimeState', () => {
    const s1 = makeSeat(1)
    const seats = [s1]
    const turnState: any = { turnNumber: 4, delayedTriggers: [] }
    const ctx = {
      seats,
      turnState,
      stackObject: { controllerSeatId: 1, cardSnapshot: { name: 'Test Source' }, label: 'Test Source' },
      bindings: {},
    }

    createDelayedTrigger(ctx, {
      label: 'Modal & P64 fields test',
      when: {
        events: ['creature-blocks-attacker'],
        p64aLostControlFromSeatId: 1,
        p64aShieldId: 'shield-123',
        p64aSourceIsCreature: true,
        p64dBlockerColor: 'B',
      },
      modes: [
        { id: 'm1', label: 'Gain 1 life', program: [{ op: 'gainLife', players: 'you', amount: 1 }] },
        { id: 'm2', label: 'Draw a card', program: [{ op: 'draw', players: 'you', amount: 1 }] },
      ],
      program: [{ op: 'gainLife', players: 'you', amount: 1 }],
    })

    expect(turnState.delayedTriggers).toHaveLength(1)
    const sanitized = sanitizeRulesRuntimeState(turnState)
    expect(sanitized.delayedTriggers).toHaveLength(1)
    expect(sanitized.delayedTriggers[0].when.p64aLostControlFromSeatId).toBe(1)
    expect(sanitized.delayedTriggers[0].when.p64aShieldId).toBe('shield-123')
    expect(sanitized.delayedTriggers[0].when.p64aSourceIsCreature).toBe(true)
    expect(sanitized.delayedTriggers[0].when.p64dBlockerColor).toBe('B')
    expect(Array.isArray(sanitized.delayedTriggers[0].modes)).toBe(true)
  })

  it('Item 7b: pendingWardPayment targeting a triggeredAbility on the stack survives sanitizeRulesRuntimeState', () => {
    const turnState: any = {
      turnNumber: 2,
      stack: [{
        id: 'trig-1',
        kind: 'triggeredAbility',
        controllerSeatId: 2,
        cardSnapshot: { id: 'src-1', name: 'Flametongue Kavu', type_line: 'Creature — Kavu' },
        label: 'Flametongue Kavu',
        instructions: [],
      }],
      pendingWardPayment: {
        targetStackObjectId: 'trig-1',
        payerSeatId: 2,
        amount: 2,
      },
    }

    const sanitized = sanitizeRulesRuntimeState(turnState)
    expect(sanitized.pendingWardPayment).toBeDefined()
    expect(sanitized.pendingWardPayment.targetStackObjectId).toBe('trig-1')
  })

  it('Item 7c: runProcedure preserves halted pendingProcedure across sanitizeRulesRuntimeState and resumes remaining steps', () => {
    const s1 = makeSeat(1, { lifeTotal: 20, mainDeck: makeDeck('Scry', 4) })
    const s2 = makeSeat(2)
    const seats = [s1, s2]
    const turnState: any = { turnNumber: 2, activeSeatId: 1, step: 'precombatMain', stack: [] }
    const events: any[] = []

    const startRes = startProcedure(seats, turnState, {
      kind: 'effect',
      controllerSeatId: 1,
      label: 'Scry then gain life',
      program: [
        { op: 'inspectLibrary', player: 'you', mode: 'scry', count: 1 },
        { op: 'gainLife', players: 'you', amount: 3 },
      ],
    }, events)

    expect(startRes.status).toBe('halted')
    expect(startRes.halted).toBe(true)
    expect(turnState.pendingProcedure).toBeDefined()
    expect(turnState.pendingProcedure.halted).toBe(true)
    expect(s1.pendingInspection).toBeTruthy()
    expect(s1.lifeTotal).toBe(20)

    // Survives sanitizeRulesRuntimeState round-trip
    const sanitized = sanitizeRulesRuntimeState(turnState)
    expect(sanitized.pendingProcedure?.id).toBe(turnState.pendingProcedure.id)
    expect(sanitized.pendingProcedure?.halted).toBe(true)

    // Resolve the inspection and resume the halted procedure
    const inspectRes = resolveInspection(s1, ['top'], [0])
    expect(inspectRes.ok).toBe(true)
    const resumed = resumeHaltedProcedure(seats, turnState, events)
    expect(resumed?.status).toBe('done')
    expect(s1.lifeTotal).toBe(23)
    expect(turnState.pendingProcedure).toBeUndefined()
  })

  it('Item 7d: HTTP SPA fallback returns 503 cleanly when dist/index.html is missing without crashing Node', async () => {
    const emptyStaticDir = mkdtempSync(join(tmpdir(), 'mtg-empty-dist-'))
    tempDirs.push(emptyStaticDir)

    const stubCatalog = {
      getStatus: () => ({ ready: true, cardCount: 0, importedAt: null }),
      isImporting: () => false,
      findPlayableCardByName: () => undefined,
      findSupplementalCards: () => [],
      findPlanarCards: () => [],
      getCreatureTypes: () => [],
      close: () => {},
    }

    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      staticDir: emptyStaticDir,
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      cardCatalog: stubCatalog,
    })
    servers.push(server)
    const port = await server.listen(0, '127.0.0.1')
    const baseUrl = `http://127.0.0.1:${port}`

    const rootRes = await fetch(`${baseUrl}/`)
    expect([404, 503]).toContain(rootRes.status)

    const spaRes = await fetch(`${baseUrl}/table/123`)
    expect([404, 503]).toContain(spaRes.status)

    // Server is still alive and responsive
    const versionRes = await fetch(`${baseUrl}/api/version`)
    expect(versionRes.status).toBe(200)
  })
})
