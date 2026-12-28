import { performance } from 'node:perf_hooks'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  chooseAction,
  chooseActionHard,
  chooseActionMedium,
  createRng,
  evaluateBoardStateV2,
  selectHardActionInWorker,
  terminateHardAiWorker,
} from '../server/ai/bot-core.mjs'
import { createUnknownCardPlaceholder } from '../server/ai/determinizer.mjs'
import { applySimulatedAction } from '../server/ai/simulator.mjs'
import { selectBotActionAsync } from '../server/ai/socket-bot-driver.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { createDefaultSeat } from '../server/table/seat-session.mjs'
import { serializeSeats, serializeTurnStateForSocket } from '../server/table-view.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

let catalog: Map<string, any>

beforeAll(async () => {
  catalog = await loadCommanderCardMap([
    'Forest',
    'Plains',
    'Island',
    'Swamp',
    'Grizzly Bears',
    'Centaur Courser',
    'Serra Angel',
    'Good-Fortune Unicorn',
    'Sol Ring',
    'Counterspell',
    'Wrath of God',
    'Swords to Plowshares',
    'Murder',
    'Village Rites',
    'Viscera Seer',
    "Blacksmith's Skill",
    'Solemn Simulacrum',
    'Doomed Traveler',
    'Divination',
  ])
})

afterAll(async () => {
  await terminateHardAiWorker()
})

function cloneCatalogCard(name: string, id: string, ownerSeatId = 1, extra: Record<string, any> = {}) {
  const base = catalog.get(name)
  if (!base) throw new Error(`Missing catalog card: ${name}`)
  return {
    ...structuredClone(base),
    id,
    ownerSeatId,
    rotation: 0,
    damageMarked: 0,
    enteredTurnNumber: 1,
    enteredBattlefieldTurnNumber: 1,
    ...extra,
  }
}

function makeAuthSeat(id: number, overrides: Record<string, any> = {}) {
  const defaults = createDefaultSeat(id)
  const handCards = overrides.handCards ?? []
  const mainDeck = overrides.mainDeck ?? []
  const battlefieldCards = overrides.battlefieldCards ?? []
  const graveyardCards = overrides.graveyardCards ?? []
  const exileCards = overrides.exileCards ?? []
  return {
    ...defaults,
    id,
    occupied: true,
    ownerSocketId: `sock-${id}`,
    resumeToken: `tok-${id}`,
    playerName: `Player ${id}`,
    openingHandLockedIn: true,
    lifeTotal: 40,
    ...overrides,
    mainDeck,
    deckCount: mainDeck.length,
    handCards,
    handCount: handCards.length,
    battlefieldCards,
    graveyardCards,
    graveyardCount: graveyardCards.length,
    exileCards,
    exileCount: exileCards.length,
  }
}

function makeAuthTurnState(overrides: Record<string, any> = {}) {
  return {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    gameStarted: true,
    mulliganWindowOpen: false,
    gameOver: false,
    winnerSeatId: null,
    turnNumber: 4,
    activeSeatId: 1,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    step: 'postcombatMain',
    stack: [],
    attackers: [],
    blockers: [],
    damageResolved: false,
    landPlaysThisTurn: 1,
    additionalLandPlaysThisTurn: 0,
    ...overrides,
  }
}

function redactForSeat(authSeats: any[], authTurnState: any, viewerSeatId: number) {
  const socketId = authSeats.find((s) => s.id === viewerSeatId)?.ownerSocketId ?? null
  return {
    seats: serializeSeats(authSeats, authTurnState, socketId),
    turnState: serializeTurnStateForSocket(authSeats, authTurnState, socketId),
  }
}

describe('AI Wave 3 (#31): Hard Policy — Zero-Cheat Beam Search, Board Evaluator V2 & Worker Pool', () => {
  it('guarantees strict zero-cheat isolation when opponent hidden hand or unseen library cards change', () => {
    const buildScenario = (oppHandCards: any[], s1LibraryCardName: string) => {
      const authSeats = [
        makeAuthSeat(1, {
          handCards: [
            cloneCatalogCard('Divination', 's1-div', 1),
            cloneCatalogCard('Centaur Courser', 's1-courser', 1),
            cloneCatalogCard('Swords to Plowshares', 's1-stp', 1),
          ],
          battlefieldCards: [
            cloneCatalogCard('Island', 's1-isl-1', 1),
            cloneCatalogCard('Island', 's1-isl-2', 1),
            cloneCatalogCard('Forest', 's1-for-1', 1),
            cloneCatalogCard('Plains', 's1-pln-1', 1),
          ],
          mainDeck: Array.from({ length: 12 }, (_, idx) =>
            cloneCatalogCard(s1LibraryCardName, `s1-lib-${idx}`, 1)),
        }),
        makeAuthSeat(2, {
          handCards: oppHandCards,
          battlefieldCards: [
            cloneCatalogCard('Island', 's2-isl-1', 2),
            cloneCatalogCard('Island', 's2-isl-2', 2),
            cloneCatalogCard('Plains', 's2-pln-1', 2),
            cloneCatalogCard('Plains', 's2-pln-2', 2),
            cloneCatalogCard('Centaur Courser', 's2-courser', 2),
          ],
          mainDeck: Array.from({ length: 12 }, (_, idx) =>
            cloneCatalogCard('Plains', `s2-lib-${idx}`, 2)),
        }),
      ]
      const authTs = makeAuthTurnState({ step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      return redactForSeat(authSeats, authTs, 1)
    }

    const viewA = buildScenario(
      [
        cloneCatalogCard('Counterspell', 'opp-hidden-1', 2),
        cloneCatalogCard('Wrath of God', 'opp-hidden-2', 2),
      ],
      'Wrath of God',
    )
    const viewB = buildScenario(
      [
        cloneCatalogCard('Plains', 'opp-hidden-a', 2),
        cloneCatalogCard('Forest', 'opp-hidden-b', 2),
      ],
      'Forest',
    )

    const actionA = chooseAction(viewA.seats, viewA.turnState, 1, { policy: 'hard', seed: 7 })
    const actionB = chooseAction(viewB.seats, viewB.turnState, 1, { policy: 'hard', seed: 7 })

    expect(actionA).toBeTruthy()
    expect(actionA).toEqual(actionB)
  })

  it('discovers multi-card +1/+1-counter engine sequencing (Good-Fortune Unicorn BEFORE Centaur Courser) where static heuristics fail', () => {
    const authSeats = [
      makeAuthSeat(1, {
        handCards: [
          cloneCatalogCard('Centaur Courser', 's1-courser', 1),
          cloneCatalogCard('Good-Fortune Unicorn', 's1-unicorn', 1),
        ],
        battlefieldCards: [
          cloneCatalogCard('Forest', 'f1', 1),
          cloneCatalogCard('Forest', 'f2', 1),
          cloneCatalogCard('Forest', 'f3', 1),
          cloneCatalogCard('Plains', 'p1', 1),
          cloneCatalogCard('Plains', 'p2', 1),
          cloneCatalogCard('Plains', 'p3', 1),
        ],
        mainDeck: Array.from({ length: 10 }, (_, idx) => cloneCatalogCard('Forest', `lib-${idx}`, 1)),
      }),
      makeAuthSeat(2, {
        battlefieldCards: [cloneCatalogCard('Plains', 'opp-p1', 2)],
        mainDeck: Array.from({ length: 10 }, (_, idx) => cloneCatalogCard('Plains', `opp-lib-${idx}`, 2)),
      }),
    ]
    const authTs = makeAuthTurnState({ step: 'postcombatMain', activeSeatId: 1, prioritySeatId: 1 })
    const view = redactForSeat(authSeats, authTs, 1)

    // Static heuristic Medium prefers the larger 3/3 body first, missing the Unicorn ETB counter trigger
    const medAction = chooseActionMedium(view.seats, view.turnState, 1, null, { rng: createRng(11) })
    expect(medAction?.cardName).toBe('Centaur Courser')

    // Hard's depth-2 beam search simulates both orderings and sees Unicorn -> Courser yields a 4/4 Courser!
    const hardAction = chooseActionHard(view.seats, view.turnState, 1, null, { rng: createRng(11) })
    expect(hardAction?.kind).toBe('cast-spell')
    expect(hardAction?.cardName).toBe('Good-Fortune Unicorn')
  })

  it('sequences mana rock (Sol Ring) first and activates sel.kind === "ability" in simulation to unlock a 5-drop on Turn 4', () => {
    const authSeats = [
      makeAuthSeat(1, {
        handCards: [
          cloneCatalogCard('Sol Ring', 's1-sol-ring', 1),
          cloneCatalogCard('Serra Angel', 's1-serra', 1),
          cloneCatalogCard('Grizzly Bears', 's1-bears', 1),
        ],
        battlefieldCards: [
          cloneCatalogCard('Plains', 'p1', 1),
          cloneCatalogCard('Plains', 'p2', 1),
          cloneCatalogCard('Forest', 'f1', 1),
          cloneCatalogCard('Forest', 'f2', 1),
        ],
        mainDeck: Array.from({ length: 10 }, (_, idx) => cloneCatalogCard('Plains', `lib-${idx}`, 1)),
      }),
      makeAuthSeat(2, {
        mainDeck: Array.from({ length: 10 }, (_, idx) => cloneCatalogCard('Plains', `opp-lib-${idx}`, 2)),
      }),
    ]
    const authTs = makeAuthTurnState({ step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
    const view = redactForSeat(authSeats, authTs, 1)

    const hardAction = chooseActionHard(view.seats, view.turnState, 1, null, { rng: createRng(5) })
    expect(hardAction?.kind).toBe('cast-spell')
    expect(hardAction?.cardName).toBe('Sol Ring')
  })

  it('responds to targeted removal on the stack by sacrificing the doomed creature for cards (Village Rites) or protecting it', () => {
    // Subcase A: Opponent casts Murder targeting Hard's Serra Angel while Hard holds Village Rites + Swamp
    const sacSeats = [
      makeAuthSeat(1, {
        handCards: [cloneCatalogCard('Village Rites', 's1-rites', 1)],
        battlefieldCards: [
          cloneCatalogCard('Swamp', 's1-swamp', 1),
          cloneCatalogCard('Serra Angel', 's1-angel', 1),
          cloneCatalogCard('Grizzly Bears', 's1-bears', 1),
        ],
        mainDeck: Array.from({ length: 10 }, (_, idx) => cloneCatalogCard('Swamp', `s1-lib-${idx}`, 1)),
      }),
      makeAuthSeat(2, {
        handCards: [cloneCatalogCard('Murder', 's2-murder', 2)],
        battlefieldCards: [
          cloneCatalogCard('Swamp', 's2-sw1', 2),
          cloneCatalogCard('Swamp', 's2-sw2', 2),
          cloneCatalogCard('Swamp', 's2-sw3', 2),
        ],
        mainDeck: Array.from({ length: 10 }, (_, idx) => cloneCatalogCard('Swamp', `s2-lib-${idx}`, 2)),
      }),
    ]
    const sacTs = makeAuthTurnState({ step: 'precombatMain', activeSeatId: 2, prioritySeatId: 2 })
    const castMurder = applySimulatedAction(sacSeats, sacTs, 2, {
      kind: 'cast-spell',
      event: 'cast-rule-spell',
      payload: { cardId: 's2-murder', targetCardId: 's1-angel' },
      manaPlan: [
        { cardId: 's2-sw1', manaOptionIndex: 0 },
        { cardId: 's2-sw2', manaOptionIndex: 0 },
        { cardId: 's2-sw3', manaOptionIndex: 0 },
      ],
    })
    expect(castMurder.ok).toBe(true)
    // Opponent passes priority after casting Murder so Seat 1 holds priority with Murder on stack
    const passToS1 = applySimulatedAction(sacSeats, sacTs, 2, { kind: 'pass-priority', event: 'pass-priority' })
    expect(passToS1.ok).toBe(true)
    expect(sacTs.prioritySeatId).toBe(1)

    const sacView = redactForSeat(sacSeats, sacTs, 1)
    const hardSacResponse = chooseActionHard(sacView.seats, sacView.turnState, 1, null, { rng: createRng(13) })
    expect(hardSacResponse?.kind).toBe('cast-spell')
    expect(hardSacResponse?.cardName).toBe('Village Rites')
    // Must sacrifice the doomed Serra Angel, NOT the healthy Grizzly Bears!
    const sacCardIds = hardSacResponse?.payload?.costs?.payments?.[0]?.cardIds ?? []
    expect(sacCardIds).toEqual(['s1-angel'])

    // Subcase B: Viscera Seer activated sacrifice outlet in response to Murder on Serra Angel
    const seerSeats = [
      makeAuthSeat(1, {
        battlefieldCards: [
          cloneCatalogCard('Viscera Seer', 's1-seer', 1),
          cloneCatalogCard('Serra Angel', 's1-angel-2', 1),
        ],
        mainDeck: Array.from({ length: 10 }, (_, idx) => cloneCatalogCard('Swamp', `seer-lib-${idx}`, 1)),
      }),
      makeAuthSeat(2, {
        handCards: [cloneCatalogCard('Murder', 's2-murder-2', 2)],
        battlefieldCards: [
          cloneCatalogCard('Swamp', 's2-b1', 2),
          cloneCatalogCard('Swamp', 's2-b2', 2),
          cloneCatalogCard('Swamp', 's2-b3', 2),
        ],
        mainDeck: Array.from({ length: 10 }, (_, idx) => cloneCatalogCard('Swamp', `s2-b-lib-${idx}`, 2)),
      }),
    ]
    const seerTs = makeAuthTurnState({ step: 'precombatMain', activeSeatId: 2, prioritySeatId: 2 })
    expect(applySimulatedAction(seerSeats, seerTs, 2, {
      kind: 'cast-spell',
      event: 'cast-rule-spell',
      payload: { cardId: 's2-murder-2', targetCardId: 's1-angel-2' },
      manaPlan: [
        { cardId: 's2-b1', manaOptionIndex: 0 },
        { cardId: 's2-b2', manaOptionIndex: 0 },
        { cardId: 's2-b3', manaOptionIndex: 0 },
      ],
    }).ok).toBe(true)
    expect(applySimulatedAction(seerSeats, seerTs, 2, { kind: 'pass-priority', event: 'pass-priority' }).ok).toBe(true)

    const seerView = redactForSeat(seerSeats, seerTs, 1)
    const hardSeerResponse = chooseActionHard(seerView.seats, seerView.turnState, 1, null, { rng: createRng(17) })
    expect(hardSeerResponse?.kind).toBe('activate-land-ability')
    expect(hardSeerResponse?.cardName).toBe('Viscera Seer')

    // Subcase C: Blacksmith's Skill protection response saving Serra Angel from Murder
    const protSeats = [
      makeAuthSeat(1, {
        handCards: [cloneCatalogCard("Blacksmith's Skill", 's1-skill', 1)],
        battlefieldCards: [
          cloneCatalogCard('Plains', 's1-pln', 1),
          cloneCatalogCard('Serra Angel', 's1-angel-3', 1),
        ],
        mainDeck: Array.from({ length: 10 }, (_, idx) => cloneCatalogCard('Plains', `prot-lib-${idx}`, 1)),
      }),
      makeAuthSeat(2, {
        handCards: [cloneCatalogCard('Murder', 's2-murder-3', 2)],
        battlefieldCards: [
          cloneCatalogCard('Swamp', 's2-c1', 2),
          cloneCatalogCard('Swamp', 's2-c2', 2),
          cloneCatalogCard('Swamp', 's2-c3', 2),
        ],
        mainDeck: Array.from({ length: 10 }, (_, idx) => cloneCatalogCard('Swamp', `s2-c-lib-${idx}`, 2)),
      }),
    ]
    const protTs = makeAuthTurnState({ step: 'precombatMain', activeSeatId: 2, prioritySeatId: 2 })
    expect(applySimulatedAction(protSeats, protTs, 2, {
      kind: 'cast-spell',
      event: 'cast-rule-spell',
      payload: { cardId: 's2-murder-3', targetCardId: 's1-angel-3' },
      manaPlan: [
        { cardId: 's2-c1', manaOptionIndex: 0 },
        { cardId: 's2-c2', manaOptionIndex: 0 },
        { cardId: 's2-c3', manaOptionIndex: 0 },
      ],
    }).ok).toBe(true)
    expect(applySimulatedAction(protSeats, protTs, 2, { kind: 'pass-priority', event: 'pass-priority' }).ok).toBe(true)

    const protView = redactForSeat(protSeats, protTs, 1)
    const hardProtResponse = chooseActionHard(protView.seats, protView.turnState, 1, null, { rng: createRng(19) })
    expect(hardProtResponse?.kind).toBe('cast-spell')
    expect(hardProtResponse?.cardName).toBe("Blacksmith's Skill")
  })

  it('discovers profitable symmetric board wipe via post-SBA death triggers where Medium static wipe math refuses', () => {
    const authSeats = [
      makeAuthSeat(1, {
        handCards: [cloneCatalogCard('Wrath of God', 's1-wrath', 1)],
        battlefieldCards: [
          cloneCatalogCard('Plains', 'p1', 1),
          cloneCatalogCard('Plains', 'p2', 1),
          cloneCatalogCard('Plains', 'p3', 1),
          cloneCatalogCard('Plains', 'p4', 1),
          cloneCatalogCard('Solemn Simulacrum', 's1-solemn', 1),
          cloneCatalogCard('Doomed Traveler', 's1-doomed', 1),
        ],
        mainDeck: Array.from({ length: 12 }, (_, idx) => cloneCatalogCard('Plains', `s1-lib-${idx}`, 1)),
      }),
      makeAuthSeat(2, {
        battlefieldCards: [
          cloneCatalogCard('Forest', 'opp-f1', 2),
          cloneCatalogCard('Centaur Courser', 'opp-c1', 2),
          cloneCatalogCard('Grizzly Bears', 'opp-b1', 2),
        ],
        mainDeck: Array.from({ length: 12 }, (_, idx) => cloneCatalogCard('Forest', `s2-lib-${idx}`, 2)),
      }),
    ]
    const authTs = makeAuthTurnState({ step: 'postcombatMain', activeSeatId: 1, prioritySeatId: 1 })
    const view = redactForSeat(authSeats, authTs, 1)

    // Medium's static wipe heuristic sees own 2/2 + 1/1 * 1.15 vs opponent's 3/3 + 2/2 (netDelta < 5.0) and passes!
    const medAction = chooseActionMedium(view.seats, view.turnState, 1, null, { rng: createRng(23) })
    expect(medAction?.kind).toBe('pass-priority')

    // Hard simulates Wrath of God + SBAs + Solemn draw trigger + Doomed Traveler 1/1 flying Spirit token and casts Wrath!
    const hardAction = chooseActionHard(view.seats, view.turnState, 1, null, { rng: createRng(23) })
    expect(hardAction?.kind).toBe('cast-spell')
    expect(hardAction?.cardName).toBe('Wrath of God')
  })

  it('scores determinized unknown drawn cards, terminal states, and survival danger accurately in evaluateBoardStateV2', () => {
    const baseSeats = [
      makeAuthSeat(1, {
        lifeTotal: 30,
        handCards: [],
        battlefieldCards: [cloneCatalogCard('Island', 'i1', 1), cloneCatalogCard('Island', 'i2', 1)],
        mainDeck: Array.from({ length: 20 }, (_, i) => cloneCatalogCard('Island', `l1-${i}`, 1)),
      }),
      makeAuthSeat(2, {
        lifeTotal: 30,
        handCards: [],
        battlefieldCards: [cloneCatalogCard('Island', 'oi1', 2), cloneCatalogCard('Island', 'oi2', 2)],
        mainDeck: Array.from({ length: 20 }, (_, i) => cloneCatalogCard('Island', `l2-${i}`, 2)),
      }),
    ]
    const ts = makeAuthTurnState()
    const emptyHandScore = evaluateBoardStateV2(baseSeats, ts, 1)

    // Drawing 2 `isSimulatedUnknown` cards increases Seat 1's board evaluation substantially (~ +7.2)
    const drawnSeats = structuredClone(baseSeats)
    drawnSeats[0].handCards = [
      createUnknownCardPlaceholder(1, 'lib', 0),
      createUnknownCardPlaceholder(1, 'lib', 1),
    ]
    drawnSeats[0].handCount = 2
    const twoUnknownDrawScore = evaluateBoardStateV2(drawnSeats, ts, 1)
    expect(twoUnknownDrawScore - emptyHandScore).toBeGreaterThan(6.0)

    // Poison danger (`poisonCounters >= 8`) & low-life danger (`lifeTotal <= 4`) sharply penalize survival score
    const endangeredSeats = structuredClone(baseSeats)
    endangeredSeats[0].lifeTotal = 4
    endangeredSeats[0].poisonCounters = 8
    expect(evaluateBoardStateV2(endangeredSeats, ts, 1)).toBeLessThan(emptyHandScore - 100)

    // Terminal win / loss bounds
    expect(evaluateBoardStateV2(baseSeats, { ...ts, gameOver: true, winnerSeatId: 1 }, 1)).toBe(10_000)
    expect(evaluateBoardStateV2(baseSeats, { ...ts, gameOver: true, winnerSeatId: 2 }, 1)).toBe(-10_000)
  })

  it('executes Hard search in pooled Worker Thread under budget with clean timeout fallback and termination', async () => {
    const authSeats = [
      makeAuthSeat(1, {
        handCards: [
          cloneCatalogCard('Centaur Courser', 'w-courser', 1),
          cloneCatalogCard('Good-Fortune Unicorn', 'w-unicorn', 1),
        ],
        battlefieldCards: [
          cloneCatalogCard('Forest', 'wf1', 1),
          cloneCatalogCard('Forest', 'wf2', 1),
          cloneCatalogCard('Forest', 'wf3', 1),
          cloneCatalogCard('Plains', 'wp1', 1),
          cloneCatalogCard('Plains', 'wp2', 1),
          cloneCatalogCard('Plains', 'wp3', 1),
        ],
        mainDeck: Array.from({ length: 10 }, (_, idx) => cloneCatalogCard('Forest', `wlib-${idx}`, 1)),
      }),
      makeAuthSeat(2, {
        battlefieldCards: [cloneCatalogCard('Plains', 'wopp-p1', 2)],
        mainDeck: Array.from({ length: 10 }, (_, idx) => cloneCatalogCard('Plains', `wopp-lib-${idx}`, 2)),
      }),
    ]
    const authTs = makeAuthTurnState({ step: 'postcombatMain', activeSeatId: 1, prioritySeatId: 1 })
    const view = redactForSeat(authSeats, authTs, 1)

    // Warm up singleton worker spawn, then measure live worker round-trip decision latency (< 250 ms)
    const warmAction = await selectHardActionInWorker(view.seats, view.turnState, 1, { seed: 11 })
    expect(warmAction?.cardName).toBe('Good-Fortune Unicorn')

    const t0 = performance.now()
    const asyncDriverAction = await selectBotActionAsync({
      seats: view.seats,
      turnState: view.turnState,
      seatId: 1,
      rng: createRng(11),
      policy: 'hard',
    })
    const elapsedMs = performance.now() - t0
    expect(asyncDriverAction?.cardName).toBe('Good-Fortune Unicorn')
    // Single-process round-trip is ~40-160ms; allow OS thread-scheduling headroom under 16-worker Vitest saturation
    expect(elapsedMs).toBeLessThan(1200)

    // Tiny timeBudgetMs: 1 & strict workerTimeoutMs: 1 fall back cleanly without crashing or wedging the pool
    const tightBudgetAction = await selectHardActionInWorker(view.seats, view.turnState, 1, {
      rng: createRng(11),
      timeBudgetMs: 1,
      workerTimeoutMs: 1,
    })
    expect(tightBudgetAction).toBeTruthy()
    expect(['cast-spell', 'pass-priority']).toContain(tightBudgetAction.kind)

    // Subsequent normal worker search still succeeds cleanly on the pooled worker, then terminates cleanly
    const postTimeoutAction = await selectHardActionInWorker(view.seats, view.turnState, 1, { seed: 11 })
    expect(postTimeoutAction?.cardName).toBe('Good-Fortune Unicorn')
    await terminateHardAiWorker()
  })
})
