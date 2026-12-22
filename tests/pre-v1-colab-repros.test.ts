import { beforeAll, describe, expect, it } from 'vitest'
import { buildUntapKeepTappedCardIds, getCandidateActions } from '../server/ai/candidate-actions.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import {
  advanceCombatStep,
  beginTurn,
  declareAttacker,
  declareBlocker,
  passPriority,
} from '../server/combat-rules.mjs'
import {
  createRulesRuntimeState,
  deriveCardCharacteristics,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { serializeSeatsUncached } from '../server/table-view.mjs'
import { hydrateSavedSeats, serializeSeatsForSave } from '../server/table/seat-persistence.mjs'
import { createDefaultSeat } from '../server/table/seat-session.mjs'
import {
  hydrateSavedTurnState,
  serializeTurnStateForSave,
} from '../server/table/turn-state-persistence.mjs'
import { getPublicTurnState } from '../server/view/visibility-rules.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

const CARD_NAMES = [
  'Static Orb',
  'Winter Orb',
  'Winter Moon',
  'Storage Matrix',
  'Stoic Angel',
  'Smoke',
  'Damping Field',
  'Meekstone',
  'Moraug, Fury of Akoum',
  'Mycoid Shepherd',
  'Grizzly Bears',
  'Sol Ring',
  'Command Tower',
  'Island',
  'Mountain',
  'Glorious Anthem',
  "Captain America's Motorcycle",
]

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(CARD_NAMES)
})

function instantiateCard(name: string, id: string, ownerSeatId: number, extra: Record<string, any> = {}): any {
  const base = cards.get(name)
  if (!base) throw new Error(`Missing fixture card: ${name}`)
  return {
    ...structuredClone(base),
    id,
    ownerSeatId,
    rotation: 0,
    ...extra,
  }
}

function createTwoPlayerSeats(seat1Bf: any[], seat2Bf: any[]): any[] {
  const s1: any = {
    ...createDefaultSeat(1),
    occupied: true,
    resumeToken: 'tok-1',
    ownerSocketId: 'sock-1',
    playerName: 'Seat 1',
    lifeTotal: 40,
    battlefieldCards: seat1Bf,
    battlefieldCount: seat1Bf.length,
    mainDeck: [instantiateCard('Island', 'lib-1', 1)],
    deckCount: 1,
  }
  const s2: any = {
    ...createDefaultSeat(2),
    occupied: true,
    resumeToken: 'tok-2',
    ownerSocketId: 'sock-2',
    playerName: 'Seat 2',
    lifeTotal: 40,
    battlefieldCards: seat2Bf,
    battlefieldCount: seat2Bf.length,
    mainDeck: [instantiateCard('Mountain', 'lib-2', 2)],
    deckCount: 1,
  }
  return [s1, s2]
}

describe('Pre-v1.0 Colab Mass-Test Failure Reproductions (#2 / PR #12)', () => {
  describe('D4 Failure: AI untap-step keepTappedCardIds solver under untap restrictions', () => {
    it('keeps excess permanents tapped under Static Orb so advance-combat-step succeeds', () => {
      const seats = createTwoPlayerSeats(
        [
          instantiateCard('Island', 'l1', 1, { rotation: 90 }),
          instantiateCard('Mountain', 'l2', 1, { rotation: 90 }),
          instantiateCard('Command Tower', 'l3', 1, { rotation: 90 }),
          instantiateCard('Sol Ring', 'a1', 1, { rotation: 90 }),
          instantiateCard('Grizzly Bears', 'c1', 1, { rotation: 90 }),
        ],
        [instantiateCard('Static Orb', 'orb', 2, { rotation: 0 })],
      )
      const baseState: any = {
        ...createRulesRuntimeState(),
        rulesEnabled: true,
        gameStarted: true,
        mulliganWindowOpen: false,
        turnNumber: 1,
        activeSeatId: 2,
        prioritySeatId: 2,
        step: 'endStep',
      }
      refreshBattlefieldRuleEffects(seats, baseState)
      const untapState: any = beginTurn(seats, baseState, 1)
      expect(untapState.step).toBe('untap')
      expect(untapState.optionalUntapCardIds).toHaveLength(5)
      expect(untapState.untapRestrictions).toEqual([
        expect.objectContaining({ maximum: 2, type: 'permanent' }),
      ])

      const serializedSeats = serializeSeatsUncached(seats, untapState, 'sock-1')
      const publicState = getPublicTurnState(untapState, 1, seats)
      const actions = getCandidateActions(serializedSeats, publicState, 1)
      expect(actions).toHaveLength(1)
      expect(actions[0].event).toBe('advance-combat-step')
      const keepTapped = actions[0].payload?.keepTappedCardIds ?? []
      expect(keepTapped).toHaveLength(3)
      // Prioritizes basic lands (Island, Mountain) to untap
      expect(keepTapped).not.toContain('l1')
      expect(keepTapped).not.toContain('l2')

      const adv: any = advanceCombatStep(seats, untapState, getBattlefieldTriggeredAbilities, keepTapped)
      expect(adv.ok).toBe(true)
      const untappedIds = seats[0].battlefieldCards.filter((c: any) => c.rotation === 0).map((c: any) => c.id)
      expect(untappedIds).toEqual(['l1', 'l2'])
    })

    it('solves Winter Moon (nonbasicLand), Storage Matrix (chosenType), Meekstone, Stoic Angel, and Damping Field', () => {
      // 1. Winter Moon + persistence of nonbasicLand untapRestrictions
      const moonSeats = createTwoPlayerSeats(
        [
          instantiateCard('Island', 'basic-1', 1, { rotation: 90 }),
          instantiateCard('Command Tower', 'nb-1', 1, { rotation: 90 }),
          instantiateCard('Command Tower', 'nb-2', 1, { rotation: 90 }),
        ],
        [instantiateCard('Winter Moon', 'moon', 2, { rotation: 0 })],
      )
      const moonBase: any = {
        ...createRulesRuntimeState(),
        rulesEnabled: true,
        gameStarted: true,
        mulliganWindowOpen: false,
        turnNumber: 1,
        activeSeatId: 2,
        prioritySeatId: 2,
        step: 'endStep',
      }
      refreshBattlefieldRuleEffects(moonSeats, moonBase)
      const moonUntap: any = beginTurn(moonSeats, moonBase, 1)
      const hydratedMoonState: any = hydrateSavedTurnState(
        JSON.parse(JSON.stringify(serializeTurnStateForSave(moonUntap))),
        moonSeats,
      )
      expect(hydratedMoonState.untapRestrictions).toEqual([
        expect.objectContaining({ type: 'nonbasicLand', maximum: 1 }),
      ])

      const moonKeep = buildUntapKeepTappedCardIds(
        serializeSeatsUncached(moonSeats, hydratedMoonState, 'sock-1')[0],
        getPublicTurnState(hydratedMoonState, 1, moonSeats),
      )
      expect(moonKeep).toHaveLength(1)
      expect(['nb-1', 'nb-2']).toContain(moonKeep[0])
      expect((advanceCombatStep(moonSeats, moonUntap, [], moonKeep) as any).ok).toBe(true)

      // 2. Storage Matrix: chooses the single type with highest value/count and keeps non-Artifact/Creature/Land tapped
      const matrixSeats = createTwoPlayerSeats(
        [
          instantiateCard('Island', 'm-l1', 1, { rotation: 90 }),
          instantiateCard('Mountain', 'm-l2', 1, { rotation: 90 }),
          instantiateCard('Sol Ring', 'm-a1', 1, { rotation: 90 }),
          instantiateCard('Grizzly Bears', 'm-c1', 1, { rotation: 90 }),
          instantiateCard('Glorious Anthem', 'm-e1', 1, { rotation: 90 }),
        ],
        [instantiateCard('Storage Matrix', 'matrix', 2, { rotation: 0 })],
      )
      const matrixBase: any = { ...moonBase }
      refreshBattlefieldRuleEffects(matrixSeats, matrixBase)
      const matrixUntap: any = beginTurn(matrixSeats, matrixBase, 1)
      const matrixKeep = buildUntapKeepTappedCardIds(
        serializeSeatsUncached(matrixSeats, matrixUntap, 'sock-1')[0],
        getPublicTurnState(matrixUntap, 1, matrixSeats),
      )
      expect(matrixKeep.sort()).toEqual(['m-a1', 'm-c1', 'm-e1'].sort())
      expect((advanceCombatStep(matrixSeats, matrixUntap, [], matrixKeep) as any).ok).toBe(true)

      // 3. Combined Meekstone (power >= 3 forbidden) + Stoic Angel (max 1 creature) + Damping Field (max 1 artifact)
      const comboSeats = createTwoPlayerSeats(
        [
          instantiateCard('Island', 'k-l1', 1, { rotation: 90 }),
          instantiateCard('Sol Ring', 'k-a1', 1, { rotation: 90 }),
          instantiateCard('Sol Ring', 'k-a2', 1, { rotation: 90 }),
          instantiateCard('Mycoid Shepherd', 'k-big', 1, { rotation: 90 }),
          instantiateCard('Grizzly Bears', 'k-bear1', 1, { rotation: 90 }),
          instantiateCard('Grizzly Bears', 'k-bear2', 1, { rotation: 90 }),
        ],
        [
          instantiateCard('Meekstone', 'meek', 2, { rotation: 0 }),
          instantiateCard('Stoic Angel', 'stoic', 2, { rotation: 0 }),
          instantiateCard('Damping Field', 'damp', 2, { rotation: 0 }),
        ],
      )
      const comboBase: any = { ...moonBase }
      refreshBattlefieldRuleEffects(comboSeats, comboBase)
      const comboUntap: any = beginTurn(comboSeats, comboBase, 1)
      // Meekstone leaves power >= 3 creatures tapped during beginTurn; AI keeps excess creature & artifact tapped
      expect(comboSeats[0].battlefieldCards.find((c: any) => c.id === 'k-big')?.rotation).toBe(90)
      const comboKeep = buildUntapKeepTappedCardIds(
        serializeSeatsUncached(comboSeats, comboUntap, 'sock-1')[0],
        getPublicTurnState(comboUntap, 1, comboSeats),
      )
      expect(comboKeep.sort()).toEqual(['k-a2', 'k-bear2'].sort())
      expect(comboKeep).not.toContain('k-l1')
      expect((advanceCombatStep(comboSeats, comboUntap, [], comboKeep) as any).ok).toBe(true)

      // Also verify power-based restriction if a power >= 3 creature was provisionally untapped in optionalUntapCardIds
      const syntheticPowerKeep = buildUntapKeepTappedCardIds(
        {
          battlefieldCards: [
            { id: 'big-prov', type_line: 'Creature — Fungus', derivedPower: 5, rotation: 0 },
            { id: 'small-prov', type_line: 'Creature — Bear', derivedPower: 2, rotation: 0 },
          ],
        },
        {
          optionalUntapCardIds: ['big-prov', 'small-prov'],
          untapRestrictions: [{ type: 'creature', powerAtLeast: 3 }],
        },
      )
      expect(syntheticPowerKeep).toEqual(['big-prov'])

      // Tier C Colab seed=14473: Smoke ("Players can't untap more than one creature during their untap steps")
      const smokeSeats = createTwoPlayerSeats(
        [
          instantiateCard('Command Tower', 'sm-l1', 1, { rotation: 90 }),
          instantiateCard('Grizzly Bears', 'sm-c1', 1, { rotation: 90 }),
          instantiateCard('Mycoid Shepherd', 'sm-c2', 1, { rotation: 90 }),
        ],
        [instantiateCard('Smoke', 'smoke', 2, { rotation: 0 })],
      )
      const smokeBase: any = { ...moonBase }
      refreshBattlefieldRuleEffects(smokeSeats, smokeBase)
      const smokeUntap: any = beginTurn(smokeSeats, smokeBase, 1)
      const projectedSmokeSeat = {
        ...smokeSeats[0],
        battlefieldCards: smokeSeats[0].battlefieldCards.map((c: any) => {
          const d = deriveCardCharacteristics(c, smokeUntap.continuousEffects ?? [], smokeSeats, smokeUntap)
          return { ...c, type_line: d.typeLine, derivedPower: d.power }
        }),
      }
      const smokeKeep = buildUntapKeepTappedCardIds(projectedSmokeSeat, smokeUntap)
      expect(smokeKeep).toEqual(['sm-c1'])
      expect((advanceCombatStep(smokeSeats, smokeUntap, getBattlefieldTriggeredAbilities, smokeKeep) as any).ok).toBe(true)
    })
  })

  describe('E1 Failure: Moraug, Fury of Akoum per-creature attack count persistence parity', () => {
    it('preserves +1/+0 per attack across mid-turn save/load (both serializeTurnStateForSave and raw JSON) and subsequent extra combats', () => {
      const seats = createTwoPlayerSeats(
        [
          instantiateCard('Moraug, Fury of Akoum', 'moraug', 1),
          instantiateCard('Mycoid Shepherd', 'shepherd', 1),
        ],
        [],
      )
      let state: any = {
        ...createRulesRuntimeState(),
        rulesEnabled: true,
        gameStarted: true,
        mulliganWindowOpen: false,
        turnNumber: 3,
        activeSeatId: 1,
        prioritySeatId: 1,
        step: 'declareAttackers',
      }
      refreshBattlefieldRuleEffects(seats, state)

      expect(declareAttacker(seats, state, 1, 'moraug', 2).ok).toBe(true)
      expect(declareAttacker(seats, state, 1, 'shepherd', 2).ok).toBe(true)

      // Mid-declareAttackers round-trip before finalization
      const midDeclareRaw = JSON.parse(
        JSON.stringify({ seats: serializeSeatsForSave(seats), turnState: state }),
      )
      const midDeclareSeats = hydrateSavedSeats(midDeclareRaw.seats, [createDefaultSeat(1), createDefaultSeat(2)])
      const midDeclareState = hydrateSavedTurnState(midDeclareRaw.turnState, midDeclareSeats)
      refreshBattlefieldRuleEffects(midDeclareSeats, midDeclareState)
      expect(
        deriveCardCharacteristics(midDeclareSeats[0].battlefieldCards[0], midDeclareState.continuousEffects, midDeclareSeats, midDeclareState).power,
      ).toBe(7)

      // Finalize declareAttackers -> declareBlockers -> combatDamage -> postcombatMain
      for (let guard = 0; guard < 12 && state.step !== 'postcombatMain'; guard += 1) {
        if (state.step === 'combatDamage' && !state.damageResolved) {
          state.damageResolved = true
        }
        const actor = seats.find((s) => s.id === (state.prioritySeatId ?? state.activeSeatId))
        const res: any = passPriority(seats, state, actor.id, getBattlefieldTriggeredAbilities)
        expect(res.ok).toBe(true)
        state = res.turnState
      }
      expect(state.step).toBe('postcombatMain')
      refreshBattlefieldRuleEffects(seats, state)

      const readStats = (sList: any[], tState: any) =>
        sList[0].battlefieldCards.map((c: any) => {
          const d = deriveCardCharacteristics(c, tState.continuousEffects ?? [], sList, tState)
          return [d.name, d.power, d.toughness]
        })

      expect(readStats(seats, state)).toEqual([
        ['Moraug, Fury of Akoum', 7, 6],
        ['Mycoid Shepherd', 6, 4],
      ])

      // 1. Raw JSON round-trip (without serializeTurnStateForSave)
      const rawSaved = JSON.parse(JSON.stringify({ seats: serializeSeatsForSave(seats), turnState: state }))
      const rawLoadedSeats = hydrateSavedSeats(rawSaved.seats, [createDefaultSeat(1), createDefaultSeat(2)])
      const rawLoadedState = hydrateSavedTurnState(rawSaved.turnState, rawLoadedSeats)
      refreshBattlefieldRuleEffects(rawLoadedSeats, rawLoadedState)
      expect(readStats(rawLoadedSeats, rawLoadedState)).toEqual([
        ['Moraug, Fury of Akoum', 7, 6],
        ['Mycoid Shepherd', 6, 4],
      ])

      // 2. Full table-store serializeTurnStateForSave round-trip + second attack in extra combat on same turn
      const fullSaved = JSON.parse(
        JSON.stringify({ seats: serializeSeatsForSave(seats), turnState: serializeTurnStateForSave(state) }),
      )
      const loadedSeats = hydrateSavedSeats(fullSaved.seats, [createDefaultSeat(1), createDefaultSeat(2)])
      const loadedState: any = hydrateSavedTurnState(fullSaved.turnState, loadedSeats)
      expect(Object.prototype.hasOwnProperty.call(loadedState, 'persistedCreatureAttackCounts')).toBe(false)
      refreshBattlefieldRuleEffects(loadedSeats, loadedState)
      expect(readStats(loadedSeats, loadedState)).toEqual([
        ['Moraug, Fury of Akoum', 7, 6],
        ['Mycoid Shepherd', 6, 4],
      ])

      // Untap and attack a second time on turn 3 after reload -> +2/+0
      for (const c of loadedSeats[0].battlefieldCards) c.rotation = 0
      loadedState.step = 'declareAttackers'
      loadedState.attackers = []
      delete loadedState.attackersFinalized
      expect(declareAttacker(loadedSeats, loadedState, 1, 'moraug', 2).ok).toBe(true)
      expect(declareAttacker(loadedSeats, loadedState, 1, 'shepherd', 2).ok).toBe(true)
      refreshBattlefieldRuleEffects(loadedSeats, loadedState)
      expect(readStats(loadedSeats, loadedState)).toEqual([
        ['Moraug, Fury of Akoum', 8, 6],
        ['Mycoid Shepherd', 7, 4],
      ])
    })

    it('preserves attackersFinalized and blockersFinalized flags across mid-combat persistence', () => {
      const seats = createTwoPlayerSeats(
        [instantiateCard('Grizzly Bears', 'atk', 1, { rotation: 90 })],
        [instantiateCard('Grizzly Bears', 'blk', 2)],
      )
      const atkState: any = {
        ...createRulesRuntimeState(),
        rulesEnabled: true,
        gameStarted: true,
        mulliganWindowOpen: false,
        turnNumber: 2,
        activeSeatId: 1,
        prioritySeatId: 1,
        step: 'declareAttackers',
        attackers: [{ cardId: 'atk', defenderSeatId: 2, blockerOrder: [] }],
        attackersFinalized: true,
      }
      const hydratedAtk: any = hydrateSavedTurnState(JSON.parse(JSON.stringify(atkState)), seats)
      expect(hydratedAtk.attackersFinalized).toBe(true)

      const blkState: any = {
        ...atkState,
        step: 'declareBlockers',
        blockers: [{ cardId: 'blk', attackerId: 'atk' }],
        blockersFinalized: true,
      }
      delete blkState.attackersFinalized
      expect(declareBlocker).toBeTypeOf('function')
      const hydratedBlk: any = hydrateSavedTurnState(JSON.parse(JSON.stringify(blkState)), seats)
      expect(hydratedBlk.blockersFinalized).toBe(true)
    })
  })

  describe("D2 Failure (seed=13812): triggered-ability target template parity (Captain America's Motorcycle)", () => {
    it("allows targeting an uncrewed Vehicle (including itself or an opponent Vehicle) and rejects non-Vehicle non-creatures", () => {
      const motorcycle = instantiateCard("Captain America's Motorcycle", 'cam-1', 1)
      const solRing = instantiateCard('Sol Ring', 'sol-1', 1)
      const island = instantiateCard('Island', 'isl-1', 1)
      const oppBear = instantiateCard('Grizzly Bears', 'bear-2', 2)
      const seats = createTwoPlayerSeats([motorcycle, solRing, island], [oppBear])
      const turnState: any = {
        ...createRulesRuntimeState(),
        rulesEnabled: true,
        gameStarted: true,
        mulliganWindowOpen: false,
        turnNumber: 3,
        activeSeatId: 1,
        prioritySeatId: 1,
        step: 'precombatMain',
        stack: [],
      }

      const events = [{ type: 'permanent-entered', cardId: motorcycle.id, seatId: 1 }]
      expect(queueTriggeredAbilities(seats, turnState, events, getBattlefieldTriggeredAbilities)).toBe(1)
      expect(turnState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')

      const optionValues = (turnState.pendingKeywordChoice.decision.options ?? []).map((o: any) => o.value)
      // Offers uncrewed Vehicle (cam-1) and creature (bear-2), but NOT Sol Ring or Island
      expect(optionValues).toContain('cam-1')
      expect(optionValues).toContain('bear-2')
      expect(optionValues).not.toContain('sol-1')
      expect(optionValues).not.toContain('isl-1')

      // Choosing the uncrewed Vehicle succeeds (previously rejected by cardTargetTemplate lacking requirePermanent)
      const chosen: any = resolvePendingKeywordChoice(seats, turnState, 1, { value: 'cam-1' })
      expect(chosen.ok).toBe(true)
      expect(resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(deriveCardCharacteristics(motorcycle, turnState.continuousEffects, seats, turnState).power).toBe(5)
    })
  })
})
