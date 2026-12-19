import { beforeAll, describe, expect, it } from 'vitest'
import {
  advanceCombatStep,
  answerKeywordChoice,
  declareAttacker,
  declareBlocker,
  resolveCombatDamage,
} from '../server/combat-rules.mjs'
import { payCostParts } from '../server/engine/costs.mjs'
import {
  putObjectOnStack,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { addShadowbaneShield } from '../server/engine/domains/choices-and-players.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

let catalogCards: Map<string, any>
beforeAll(async () => {
  catalogCards = await loadCommanderCardMap(['Fasting', 'Strong, the Brutish Thespian'])
})

function catalogCard(name: string, id: string, ownerSeatId = 1) {
  return makeCard({
    ...structuredClone(catalogCards.get(name)),
    id,
    ownerSeatId,
  })
}

function makeCard(overrides: Record<string, unknown> = {}) {
  return {
    id: 'card-1',
    name: 'Test Card',
    type_line: 'Creature — Human',
    oracle_text: '',
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    power: '3',
    toughness: '3',
    ownerSeatId: 1,
    rotation: 0,
    enteredTurnNumber: 0,
    card_faces: [],
    tokens: [],
    ...overrides,
  }
}

function makeDeck(seatId: number, count: number, prefix = 'card') {
  return Array.from({ length: count }, (_, i) => makeCard({
    id: `${prefix}-${seatId}-${i + 1}`,
    name: `Deck Card ${i + 1}`,
    type_line: 'Creature — Elf',
    ownerSeatId: seatId,
  }))
}

function createTable(options: {
  step?: string
  seat1Life?: number
  seat2Life?: number
  seat1Battlefield?: Record<string, unknown>[]
  seat2Battlefield?: Record<string, unknown>[]
  seat1Deck?: Record<string, unknown>[]
  seat2Deck?: Record<string, unknown>[]
  seat1Graveyard?: Record<string, unknown>[]
  replacementEffects?: Record<string, unknown>[]
} = {}) {
  const existingIds = new Set([
    ...(options.seat1Battlefield ?? []).map((c) => c.id),
    ...(options.seat2Battlefield ?? []).map((c) => c.id),
  ])
  const replacementSourcePermanents: Record<string, unknown>[] = []
  for (const eff of options.replacementEffects ?? []) {
    const srcId = eff.sourceCardId
    if (typeof srcId === 'string' && !existingIds.has(srcId)) {
      existingIds.add(srcId)
      replacementSourcePermanents.push(makeCard({
        id: srcId,
        name: `Source ${srcId}`,
        type_line: 'Enchantment',
        power: undefined,
        toughness: undefined,
        ownerSeatId: 1,
      }))
    }
  }
  const seat1Battlefield = [...(options.seat1Battlefield ?? []), ...replacementSourcePermanents]
  const seat2Battlefield = [...(options.seat2Battlefield ?? [])]
  const seats: any[] = [
    {
      id: 1,
      playerName: 'Player 1',
      resumeToken: 'p1',
      isEliminated: false,
      lifeTotal: options.seat1Life ?? 20,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      handCards: [],
      handCount: 0,
      battlefieldCards: seat1Battlefield,
      battlefieldCount: seat1Battlefield.length,
      graveyardCards: options.seat1Graveyard ?? [],
      graveyardCount: (options.seat1Graveyard ?? []).length,
      exileCards: [],
      exileCount: 0,
      mainDeck: options.seat1Deck ?? makeDeck(1, 6),
      deckCount: (options.seat1Deck ?? []).length || 6,
    },
    {
      id: 2,
      playerName: 'Player 2',
      resumeToken: 'p2',
      isEliminated: false,
      lifeTotal: options.seat2Life ?? 20,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      handCards: [],
      handCount: 0,
      battlefieldCards: seat2Battlefield,
      battlefieldCount: seat2Battlefield.length,
      graveyardCards: [],
      graveyardCount: 0,
      exileCards: [],
      exileCount: 0,
      mainDeck: options.seat2Deck ?? makeDeck(2, 6),
      deckCount: (options.seat2Deck ?? []).length || 6,
    },
  ]
  const turnState: any = {
    turnNumber: 2,
    activeSeatId: 1,
    rulesEnabled: true,
    step: options.step ?? 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    attackers: [],
    blockers: [],
    damageResolved: false,
    stack: [],
    continuousEffects: [],
    replacementEffects: options.replacementEffects ?? [],
  }
  return { seats, turnState }
}

function lifeGainReplacements(seatId: number, prefix = 'lg') {
  return [
    {
      id: `${prefix}-double`,
      eventType: 'life-gain',
      targetSeatId: seatId,
      operation: { type: 'doubleLifeGain' },
      sourceCardId: `${prefix}-src-1`,
      timestamp: 1,
    },
    {
      id: `${prefix}-add1`,
      eventType: 'life-gain',
      targetSeatId: seatId,
      operation: { type: 'modifyAmount', amount: 1 },
      sourceCardId: `${prefix}-src-2`,
      timestamp: 2,
    },
  ]
}

function damageReplacements(prefix = 'dmg') {
  return [
    {
      id: `${prefix}-double`,
      eventType: 'damage',
      operation: { type: 'multiplyAmount', amount: 2 },
      sourceCardId: `${prefix}-src-1`,
      timestamp: 1,
    },
    {
      id: `${prefix}-add2`,
      eventType: 'damage',
      operation: { type: 'modifyAmount', amount: 2 },
      sourceCardId: `${prefix}-src-2`,
      timestamp: 2,
    },
  ]
}

function drawReplacements(seatId: number, prefix = 'drw') {
  return [
    {
      id: `${prefix}-double`,
      eventType: 'draw',
      targetSeatId: seatId,
      operation: { type: 'doubleDrawExceptFirstDrawStep' },
      sourceCardId: `${prefix}-src-1`,
      timestamp: 1,
    },
    {
      id: `${prefix}-uba`,
      eventType: 'draw',
      targetSeatId: seatId,
      operation: { type: 'ubaMaskDraw' },
      sourceCardId: `${prefix}-src-2`,
      timestamp: 2,
    },
  ]
}

describe('Wave 2A: non-engine synchronous callers of replacement helpers (#328)', () => {
  describe('combat damage and lifelink replacement ordering', () => {
    it('prompts for standalone combat lifelink replacement ordering and applies the chosen order', () => {
      for (const [order, expectedGain] of [
        [['lg-add1', 'lg-double'], 8], // (3 + 1) * 2
        [['lg-double', 'lg-add1'], 7], // (3 * 2) + 1
      ] as const) {
        const attacker = makeCard({ id: 'atk-1', name: 'Lifelink Knight', power: '3', toughness: '3', keywords: ['Lifelink'] })
        const { seats, turnState } = createTable({
          step: 'declareAttackers',
          seat1Battlefield: [attacker],
          replacementEffects: lifeGainReplacements(1),
        })
        expect(declareAttacker(seats, turnState, 1, attacker.id, 2).ok).toBe(true)
        turnState.step = 'combatDamage'

        const started: any = resolveCombatDamage(seats, turnState)
        expect(started).toMatchObject({ ok: true, pendingKeywordChoice: true })
        expect(turnState.pendingKeywordChoice?.decision).toMatchObject({
          type: 'orderObjects',
          chooserSeatId: 1,
        })
        expect(turnState.damageResolved).toBe(false)
        expect(seats[0].lifeTotal).toBe(20)
        expect(seats[1].lifeTotal).toBe(20)

        const done: any = answerKeywordChoice(seats, turnState, 1, { values: [...order] })
        expect(done.ok).toBe(true)
        expect(turnState.damageResolved).toBe(true)
        expect(turnState.pendingKeywordChoice).toBeNull()
        expect(turnState.prioritySeatId).toBe(1)
        expect(seats[1].lifeTotal).toBe(17)
        expect(seats[0].lifeTotal).toBe(20 + expectedGain)
      }
    })

    it('runs two-phase CR 616.1g combat damage replacement order followed by lifelink replacement order', () => {
      for (const [dmgOrder, expectedDmg, lifeOrder, expectedGain] of [
        [['dmg-double', 'dmg-add2'], 8, ['lg-add1', 'lg-double'], 18], // dmg: 3*2+2=8; life: (8+1)*2=18
        [['dmg-add2', 'dmg-double'], 10, ['lg-double', 'lg-add1'], 21], // dmg: (3+2)*2=10; life: 10*2+1=21
      ] as const) {
        const attacker = makeCard({ id: 'atk-2', name: 'Lifelink Giant', power: '3', toughness: '3', keywords: ['Lifelink'] })
        const { seats, turnState } = createTable({
          step: 'declareAttackers',
          seat1Battlefield: [attacker],
          replacementEffects: [...damageReplacements(), ...lifeGainReplacements(1)],
        })
        expect(declareAttacker(seats, turnState, 1, attacker.id, 2).ok).toBe(true)
        turnState.step = 'combatDamage'

        // Phase 1: affected defending player (seat 2) orders combat damage replacements.
        const pass1: any = resolveCombatDamage(seats, turnState)
        expect(pass1).toMatchObject({ ok: true, pendingKeywordChoice: true })
        expect(turnState.pendingKeywordChoice?.decision).toMatchObject({
          type: 'orderObjects',
          chooserSeatId: 2,
        })
        expect(turnState.damageResolved).toBe(false)

        // Answering Phase 1 immediately opens Phase 2 for lifelink controller (seat 1).
        const pass2: any = answerKeywordChoice(seats, turnState, 2, { values: [...dmgOrder] })
        expect(pass2).toMatchObject({ ok: true, waitingForChoice: true })
        expect(turnState.pendingKeywordChoice?.decision).toMatchObject({
          type: 'orderObjects',
          chooserSeatId: 1,
        })
        expect(turnState.damageResolved).toBe(false)

        // Answering Phase 2 resolves both combat damage and lifelink with the chosen orders.
        const finalRes: any = answerKeywordChoice(seats, turnState, 1, { values: [...lifeOrder] })
        expect(finalRes.ok).toBe(true)
        expect(turnState.damageResolved).toBe(true)
        expect(turnState.pendingKeywordChoice).toBeNull()
        expect(turnState.prioritySeatId).toBe(1)
        expect(seats[1].lifeTotal).toBe(20 - expectedDmg)
        expect(seats[0].lifeTotal).toBe(20 + expectedGain)
      }
    })

    it('prompts the blocked creature controller for permanent-targeted combat damage replacement order', () => {
      for (const [dmgOrder, expectedDamage, shouldDie] of [
        [['dmg-double', 'dmg-add2'], 8, false], // (3*2)+2 = 8 < 10 toughness
        [['dmg-add2', 'dmg-double'], 10, true], // (3+2)*2 = 10 >= 10 toughness -> dies to SBA
      ] as const) {
        const attacker = makeCard({ id: 'atk-3', name: 'Hill Giant', power: '3', toughness: '3', ownerSeatId: 1 })
        const blocker = makeCard({ id: 'blk-3', name: 'Stone Wall', power: '0', toughness: '10', ownerSeatId: 2 })
        const { seats, turnState } = createTable({
          step: 'declareAttackers',
          seat1Battlefield: [attacker],
          seat2Battlefield: [blocker],
          replacementEffects: damageReplacements(),
        })
        expect(declareAttacker(seats, turnState, 1, attacker.id, 2).ok).toBe(true)
        turnState.step = 'declareBlockers'
        expect(declareBlocker(seats, turnState, 2, blocker.id, attacker.id).ok).toBe(true)
        turnState.step = 'combatDamage'

        const started: any = resolveCombatDamage(seats, turnState)
        expect(started).toMatchObject({ ok: true, pendingKeywordChoice: true })
        // Blocker is controlled by seat 2, so seat 2 chooses the replacement order for damage to it.
        expect(turnState.pendingKeywordChoice?.decision).toMatchObject({
          type: 'orderObjects',
          chooserSeatId: 2,
        })

        const done: any = answerKeywordChoice(seats, turnState, 2, { values: [...dmgOrder] })
        expect(done.ok).toBe(true)
        expect(turnState.damageResolved).toBe(true)
        if (shouldDie) {
          expect(seats[1].battlefieldCards.some((c: any) => c.id === blocker.id)).toBe(false)
          expect(seats[1].graveyardCards.some((c: any) => c.id === blocker.id)).toBe(true)
        } else {
          const liveBlocker = seats[1].battlefieldCards.find((c: any) => c.id === blocker.id)
          expect(liveBlocker?.damageMarked).toBe(expectedDamage)
        }
      }
    })
  })

  describe('Fasting and Rad counter precombat main life-gain replacement ordering', () => {
    it('pauses at Fasting life-gain replacement order when skipping the draw step into precombatMain', () => {
      for (const [order, expectedGain] of [
        [['lg-add1', 'lg-double'], 6], // (2 + 1) * 2
        [['lg-double', 'lg-add1'], 5], // (2 * 2) + 1
      ] as const) {
        const fasting = catalogCard('Fasting', 'fasting-1', 1)
        const { seats, turnState } = createTable({
          step: 'upkeep',
          seat1Battlefield: [fasting],
          replacementEffects: lifeGainReplacements(1),
        })
        seats[0].skipNextDrawStepForFasting = true

        const advanced: any = advanceCombatStep(seats, turnState)
        expect(advanced).toMatchObject({ ok: true, pendingKeywordChoice: true })
        expect(advanced.turnState.step).toBe('precombatMain')
        expect(advanced.turnState.prioritySeatId).toBeNull()
        expect(advanced.turnState.pendingKeywordChoice?.decision).toMatchObject({
          type: 'orderObjects',
          chooserSeatId: 1,
        })
        expect(seats[0].lifeTotal).toBe(20)

        const done: any = answerKeywordChoice(seats, advanced.turnState, 1, { values: [...order] })
        expect(done.ok).toBe(true)
        expect(advanced.turnState.pendingKeywordChoice).toBeNull()
        expect(advanced.turnState.prioritySeatId).toBe(1)
        expect(seats[0].lifeTotal).toBe(20 + expectedGain)
      }
    })

    it('pauses at Rad counter life-gain replacement order with Strong, the Brutish Thespian entering precombatMain', () => {
      for (const [order, expectedGain] of [
        [['lg-add1', 'lg-double'], 6], // 2 nonlands milled -> (2 + 1) * 2
        [['lg-double', 'lg-add1'], 5], // 2 nonlands milled -> (2 * 2) + 1
      ] as const) {
        const strong = catalogCard('Strong, the Brutish Thespian', 'strong-1', 1)
        const { seats, turnState } = createTable({
          step: 'draw',
          seat1Battlefield: [strong],
          seat1Deck: [
            makeCard({ id: 'nl-1', name: 'Grizzly Bears', type_line: 'Creature — Bear', ownerSeatId: 1 }),
            makeCard({ id: 'nl-2', name: 'Hill Giant', type_line: 'Creature — Giant', ownerSeatId: 1 }),
          ],
          replacementEffects: lifeGainReplacements(1),
        })
        refreshBattlefieldRuleEffects(seats, turnState)
        seats[0].radCounters = 2

        const advanced: any = advanceCombatStep(seats, turnState)
        expect(advanced).toMatchObject({ ok: true, pendingKeywordChoice: true })
        expect(advanced.turnState.step).toBe('precombatMain')
        expect(advanced.turnState.prioritySeatId).toBeNull()
        expect(seats[0].radCounters).toBe(0)
        expect(seats[0].graveyardCards).toHaveLength(2)
        expect(seats[0].lifeTotal).toBe(20)
        expect(advanced.turnState.pendingKeywordChoice?.decision).toMatchObject({
          type: 'orderObjects',
          chooserSeatId: 1,
        })

        const done: any = answerKeywordChoice(seats, advanced.turnState, 1, { values: [...order] })
        expect(done.ok).toBe(true)
        expect(advanced.turnState.pendingKeywordChoice).toBeNull()
        expect(advanced.turnState.prioritySeatId).toBe(1)
        expect(seats[0].lifeTotal).toBe(20 + expectedGain)
      }
    })
  })

  describe('noncombat lifelink replacement ordering (rules-damage.mjs)', () => {
    it('pauses at life-gain replacement order after noncombat lifelink damage resolves', () => {
      for (const [order, expectedGain] of [
        [['lg-add1', 'lg-double'], 8], // (3 + 1) * 2
        [['lg-double', 'lg-add1'], 7], // (3 * 2) + 1
      ] as const) {
        const pinger = makeCard({
          id: 'pinger-1',
          name: 'Lifelink Pinger',
          keywords: ['Lifelink'],
          power: '2',
          toughness: '2',
          ownerSeatId: 1,
        })
        const { seats, turnState } = createTable({
          seat1Battlefield: [pinger],
          replacementEffects: lifeGainReplacements(1),
        })
        const put = putObjectOnStack(seats, turnState, 1, {
          kind: 'activatedAbility',
          controllerSeatId: 1,
          ownerSeatId: 1,
          sourceCardId: pinger.id,
          cardSnapshot: pinger,
          label: 'Lifelink Pinger deals 3 damage',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'dealDamage', sourceCardId: pinger.id, targetSeatId: 2, amount: 3 }],
          }],
        })
        expect(put.ok).toBe(true)

        const resolved: any = resolveTopOfStack(seats, turnState)
        expect(resolved.ok).toBe(true)
        expect(seats[1].lifeTotal).toBe(17)
        expect(seats[0].lifeTotal).toBe(20)
        expect(turnState.prioritySeatId).toBeNull()
        expect(turnState.pendingKeywordChoice?.decision).toMatchObject({
          type: 'orderObjects',
          chooserSeatId: 1,
        })

        const done: any = resolvePendingKeywordChoice(seats, turnState, 1, { values: [...order] })
        expect(done.ok).toBe(true)
        expect(turnState.pendingKeywordChoice).toBeNull()
        expect(turnState.prioritySeatId).toBe(1)
        expect(seats[0].lifeTotal).toBe(20 + expectedGain)
      }
    })

    it('chains damage replacement ordering and then lifelink life-gain replacement ordering on noncombat damage', () => {
      const pinger = makeCard({
        id: 'pinger-chain',
        name: 'Lifelink Pinger',
        keywords: ['Lifelink'],
        power: '2',
        toughness: '2',
        ownerSeatId: 1,
      })
      const { seats, turnState } = createTable({
        seat1Battlefield: [pinger],
        replacementEffects: [...damageReplacements(), ...lifeGainReplacements(1)],
      })
      putObjectOnStack(seats, turnState, 1, {
        kind: 'activatedAbility',
        controllerSeatId: 1,
        ownerSeatId: 1,
        sourceCardId: pinger.id,
        cardSnapshot: pinger,
        label: 'Lifelink Pinger deals 3 damage',
        instructions: [{
          type: 'effectProgram',
          program: [{ op: 'dealDamage', sourceCardId: pinger.id, targetSeatId: 2, amount: 3 }],
        }],
      })

      // Step 1: seat 2 orders damage replacements ([add2, double] -> (3+2)*2 = 10).
      const step1: any = resolveTopOfStack(seats, turnState)
      expect(step1).toMatchObject({ ok: true, pendingKeywordChoice: true })
      expect(turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 2 })

      // Step 2: answering damage order deals 10 and immediately opens lifelink replacement order for seat 1.
      const step2: any = resolvePendingKeywordChoice(seats, turnState, 2, { values: ['dmg-add2', 'dmg-double'] })
      expect(step2.ok).toBe(true)
      expect(seats[1].lifeTotal).toBe(10)
      expect(seats[0].lifeTotal).toBe(20)
      expect(turnState.prioritySeatId).toBeNull()
      expect(turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 1 })

      // Step 3: seat 1 orders life gain ([add1, double] -> (10+1)*2 = +22).
      const step3: any = resolvePendingKeywordChoice(seats, turnState, 1, { values: ['lg-add1', 'lg-double'] })
      expect(step3.ok).toBe(true)
      expect(turnState.pendingKeywordChoice).toBeNull()
      expect(turnState.prioritySeatId).toBe(1)
      expect(seats[0].lifeTotal).toBe(42)
    })

    it('pauses at life-gain replacement order for Shadowbane prevented black-source damage', () => {
      for (const [order, expectedGain] of [
        [['lg-add1', 'lg-double'], 8], // (3 + 1) * 2
        [['lg-double', 'lg-add1'], 7], // (3 * 2) + 1
      ] as const) {
        const blackSource = makeCard({
          id: 'black-src',
          name: 'Black Pinger',
          colors: ['B'],
          ownerSeatId: 1,
        })
        const { seats, turnState } = createTable({
          seat1Battlefield: [blackSource],
          replacementEffects: lifeGainReplacements(2),
        })
        addShadowbaneShield(turnState, {
          controllerSeatId: 2,
          sourceCardId: 'shadowbane-1',
          sourceName: 'Shadowbane',
          chosenSourceCardId: blackSource.id,
          chosenSourceExits: 0,
        })
        putObjectOnStack(seats, turnState, 1, {
          kind: 'activatedAbility',
          controllerSeatId: 1,
          ownerSeatId: 1,
          sourceCardId: blackSource.id,
          cardSnapshot: blackSource,
          label: 'Black Pinger deals 3 damage',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'dealDamage', sourceCardId: blackSource.id, targetSeatId: 2, amount: 3 }],
          }],
        })

        const resolved: any = resolveTopOfStack(seats, turnState)
        expect(resolved.ok).toBe(true)
        // Damage prevented -> seat 2 took 0 damage and pauses to order Shadowbane's 3 life gain.
        expect(seats[1].lifeTotal).toBe(20)
        expect(turnState.prioritySeatId).toBeNull()
        expect(turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 2 })

        const done: any = resolvePendingKeywordChoice(seats, turnState, 2, { values: [...order] })
        expect(done.ok).toBe(true)
        expect(turnState.pendingKeywordChoice).toBeNull()
        expect(turnState.prioritySeatId).toBe(1)
        expect(seats[1].lifeTotal).toBe(20 + expectedGain)
      }
    })
  })

  describe('Apple of Eden draw replacement ordering (rules-triggers/history.mjs)', () => {
    it('starts a resumable drawReplacement procedure when an Apple of Eden card is played', () => {
      for (const [order, expectedExiled] of [
        [['drw-uba', 'drw-double'], 1], // Uba Mask exiles 1 -> 0 remaining to double
        [['drw-double', 'drw-uba'], 2], // Double to 2 -> Uba Mask exiles 2
      ] as const) {
        const playedLand = makeCard({
          id: 'stolen-land',
          name: 'Forest',
          type_line: 'Basic Land — Forest',
          ownerSeatId: 2,
          appleOfEdenControllerSeatId: 1,
        })
        const { seats, turnState } = createTable({
          seat1Battlefield: [playedLand],
          seat2Deck: makeDeck(2, 4, 'p2deck'),
          replacementEffects: drawReplacements(2),
        })

        queueTriggeredAbilities(seats, turnState, [{
          type: 'land-played',
          cardId: playedLand.id,
          seatId: 1,
          ownerSeatId: 2,
        }])

        expect(turnState.prioritySeatId).toBeNull()
        expect(turnState.pendingKeywordChoice?.decision).toMatchObject({
          type: 'orderObjects',
          chooserSeatId: 2,
        })
        expect(seats[1].handCards).toHaveLength(0)
        expect(seats[1].exileCards).toHaveLength(0)

        const done: any = resolvePendingKeywordChoice(seats, turnState, 2, { values: [...order] })
        expect(done.ok).toBe(true)
        expect(turnState.pendingKeywordChoice).toBeNull()
        expect(turnState.prioritySeatId).toBe(1)
        expect(seats[1].exileCards).toHaveLength(expectedExiled)
        expect(seats[1].handCards).toHaveLength(0)
      }
    })
  })

  describe('cost-payment opponent life gain replacement ordering (engine/costs.mjs)', () => {
    it('starts a lifeGainReplacement procedure for opponentGainsLife cost payment', () => {
      for (const [order, expectedGain] of [
        [['lg-add1', 'lg-double'], 8], // (3 + 1) * 2
        [['lg-double', 'lg-add1'], 7], // (3 * 2) + 1
      ] as const) {
        const { seats, turnState } = createTable({
          replacementEffects: lifeGainReplacements(2),
        })
        payCostParts(seats, turnState, 1, 'invigorate-1', [{ opponentGainsLife: 3 }], [{ seatId: 2 }])

        expect(turnState.prioritySeatId).toBeNull()
        expect(seats[1].lifeTotal).toBe(20)
        expect(turnState.pendingKeywordChoice?.decision).toMatchObject({
          type: 'orderObjects',
          chooserSeatId: 2,
        })

        const done: any = resolvePendingKeywordChoice(seats, turnState, 2, { values: [...order] })
        expect(done.ok).toBe(true)
        expect(turnState.pendingKeywordChoice).toBeNull()
        expect(turnState.prioritySeatId).toBe(1)
        expect(seats[1].lifeTotal).toBe(20 + expectedGain)
      }
    })
  })

  describe('Wave 1 converted engine ops replacement ordering', () => {
    it('tail-branch damage op (lightningStormDamage) pauses for damage replacement order', () => {
      for (const [order, expectedDamage] of [
        [['dmg-double', 'dmg-add2'], 8], // 3*2+2
        [['dmg-add2', 'dmg-double'], 10], // (3+2)*2
      ] as const) {
        const { seats, turnState } = createTable({ replacementEffects: damageReplacements() })
        putObjectOnStack(seats, turnState, 1, {
          kind: 'spell',
          controllerSeatId: 1,
          ownerSeatId: 1,
          sourceCardId: 'ls-1',
          targetSeatId: 2,
          cardSnapshot: makeCard({ id: 'ls-1', name: 'Lightning Storm', type_line: 'Instant' }),
          label: 'Lightning Storm',
          instructions: [{ type: 'effectProgram', program: [{ op: 'lightningStormDamage' }] }],
        })
        const first: any = resolveTopOfStack(seats, turnState)
        expect(first).toMatchObject({ ok: true, pendingKeywordChoice: true })
        expect(turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 2 })

        const done: any = resolvePendingKeywordChoice(seats, turnState, 2, { values: [...order] })
        expect(done.ok).toBe(true)
        expect(seats[1].lifeTotal).toBe(20 - expectedDamage)
      }
    })

    it('tail-branch draw op (p65aHoldForRansomSacrifice) pauses for draw replacement order', () => {
      for (const [order, expectedExiled] of [
        [['drw-uba', 'drw-double'], 1],
        [['drw-double', 'drw-uba'], 2],
      ] as const) {
        const enchanted = makeCard({ id: 'ench-1', name: 'Grizzly Bears', ownerSeatId: 1 })
        const aura = makeCard({
          id: 'hfr-1',
          name: 'Hold for Ransom',
          type_line: 'Enchantment — Aura',
          ownerSeatId: 2,
          attachedToCardId: enchanted.id,
        })
        const { seats, turnState } = createTable({
          seat1Battlefield: [enchanted],
          seat2Battlefield: [aura],
          seat2Deck: makeDeck(2, 4, 'hfrdeck'),
          replacementEffects: drawReplacements(2),
        })
        putObjectOnStack(seats, turnState, 1, {
          kind: 'activatedAbility',
          controllerSeatId: 1,
          ownerSeatId: 1,
          sourceCardId: enchanted.id,
          cardSnapshot: enchanted,
          label: 'Hold for Ransom sacrifice',
          instructions: [{ type: 'effectProgram', program: [{ op: 'p65aHoldForRansomSacrifice', auraCardId: aura.id }] }],
        })
        const first: any = resolveTopOfStack(seats, turnState)
        expect(first).toMatchObject({ ok: true, pendingKeywordChoice: true })
        expect(turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 2 })

        const done: any = resolvePendingKeywordChoice(seats, turnState, 2, { values: [...order] })
        expect(done.ok).toBe(true)
        expect(seats[1].exileCards).toHaveLength(expectedExiled)
      }
    })

    it('tail-branch life-gain op (shuffleGraveyard with gainLifePerCard) pauses for life-gain replacement order', () => {
      for (const [order, expectedGain] of [
        [['lg-add1', 'lg-double'], 8], // 3 cards shuffled -> (3 + 1) * 2
        [['lg-double', 'lg-add1'], 7], // 3 cards shuffled -> (3 * 2) + 1
      ] as const) {
        const { seats, turnState } = createTable({
          seat1Graveyard: makeDeck(1, 3, 'gy'),
          replacementEffects: lifeGainReplacements(1),
        })
        putObjectOnStack(seats, turnState, 1, {
          kind: 'spell',
          controllerSeatId: 1,
          ownerSeatId: 1,
          sourceCardId: 'stream-1',
          cardSnapshot: makeCard({ id: 'stream-1', name: 'Feldon\'s Cane Variant', type_line: 'Sorcery' }),
          label: 'Shuffle graveyard and gain life',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'shuffleGraveyard', player: 'you', gainLifePerCard: true }],
          }],
        })
        const first: any = resolveTopOfStack(seats, turnState)
        expect(first).toMatchObject({ ok: true, pendingKeywordChoice: true })
        expect(turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 1 })
        expect(seats[0].graveyardCards).toHaveLength(0)
        expect(seats[0].lifeTotal).toBe(20)

        const done: any = resolvePendingKeywordChoice(seats, turnState, 1, { values: [...order] })
        expect(done.ok).toBe(true)
        expect(seats[0].lifeTotal).toBe(20 + expectedGain)
      }
    })

    it('permanent-targeted dealDamage op asks the targeted creature controller for replacement order', () => {
      for (const [order, expectedDamage] of [
        [['dmg-double', 'dmg-add2'], 8],
        [['dmg-add2', 'dmg-double'], 10],
      ] as const) {
        const target = makeCard({ id: 'target-1', name: 'Iron Golem', power: '5', toughness: '12', ownerSeatId: 2 })
        const { seats, turnState } = createTable({
          seat2Battlefield: [target],
          replacementEffects: damageReplacements(),
        })
        putObjectOnStack(seats, turnState, 1, {
          kind: 'spell',
          controllerSeatId: 1,
          ownerSeatId: 1,
          sourceCardId: 'bolt-1',
          cardSnapshot: makeCard({ id: 'bolt-1', name: 'Lightning Bolt', type_line: 'Instant' }),
          label: 'Lightning Bolt',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'dealDamage', targetCardId: target.id, amount: 3 }],
          }],
        })
        const first: any = resolveTopOfStack(seats, turnState)
        expect(first).toMatchObject({ ok: true, pendingKeywordChoice: true })
        expect(turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 2 })

        const done: any = resolvePendingKeywordChoice(seats, turnState, 2, { values: [...order] })
        expect(done.ok).toBe(true)
        expect(seats[1].battlefieldCards.find((c: any) => c.id === target.id)?.damageMarked).toBe(expectedDamage)
      }
    })

    it('mid-op resumable batch (soulBurnResolve) pauses for damage order and then life-gain order', () => {
      const { seats, turnState } = createTable({
        replacementEffects: [...damageReplacements(), ...lifeGainReplacements(1)],
      })
      putObjectOnStack(seats, turnState, 1, {
        kind: 'spell',
        controllerSeatId: 1,
        ownerSeatId: 1,
        sourceCardId: 'sb-1',
        xValue: 3,
        soulBurnBlackSpentOnX: 10,
        cardSnapshot: makeCard({ id: 'sb-1', name: 'Soul Burn', type_line: 'Sorcery' }),
        label: 'Soul Burn',
        instructions: [{
          type: 'effectProgram',
          program: [{ op: 'soulBurnResolve', targetSeatId: 2 }],
        }],
      })
      // Step 1: seat 2 orders damage replacements: [add2, double] -> (3+2)*2 = 10 damage.
      const step1: any = resolveTopOfStack(seats, turnState)
      expect(step1).toMatchObject({ ok: true, pendingKeywordChoice: true })
      expect(turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 2 })

      // Step 2: after damage is dealt (10), soulBurnResolve branches to gainLife(10) -> seat 1 orders life-gain replacements!
      const step2: any = resolvePendingKeywordChoice(seats, turnState, 2, { values: ['dmg-add2', 'dmg-double'] })
      expect(step2.ok).toBe(true)
      expect(seats[1].lifeTotal).toBe(10)
      expect(turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 1 })

      // Step 3: seat 1 chooses [add1, double] -> (10+1)*2 = +22 life!
      const step3: any = resolvePendingKeywordChoice(seats, turnState, 1, { values: ['lg-add1', 'lg-double'] })
      expect(step3.ok).toBe(true)
      expect(turnState.pendingKeywordChoice).toBeNull()
      expect(seats[0].lifeTotal).toBe(42)
    })

    it('mid-op resumable batch (p64eLastAgniKai) pauses for creature damage order and computes excess red mana from replaced damage', () => {
      for (const [order, expectedRedMana] of [
        [['dmg-double', 'dmg-add2'], 4], // 3*2+2 = 8 dealt to 4-toughness -> 4 excess {R}
        [['dmg-add2', 'dmg-double'], 6], // (3+2)*2 = 10 dealt to 4-toughness -> 6 excess {R}
      ] as const) {
        const mine = makeCard({ id: 'mine-1', name: 'Firebender', power: '3', toughness: '5', ownerSeatId: 1 })
        const opp = makeCard({ id: 'opp-1', name: 'Defender', power: '0', toughness: '4', ownerSeatId: 2 })
        const { seats, turnState } = createTable({
          seat1Battlefield: [mine],
          seat2Battlefield: [opp],
          replacementEffects: damageReplacements(),
        })
        putObjectOnStack(seats, turnState, 1, {
          kind: 'spell',
          controllerSeatId: 1,
          ownerSeatId: 1,
          sourceCardId: 'agni-1',
          cardSnapshot: makeCard({ id: 'agni-1', name: 'The Last Agni Kai', type_line: 'Instant' }),
          label: 'The Last Agni Kai',
          instructions: [{
            type: 'effectProgram',
            targetCardId: mine.id,
            secondTargetCardId: opp.id,
            program: [{ op: 'p64eLastAgniKai' }],
          }],
        })
        const first: any = resolveTopOfStack(seats, turnState)
        expect(first).toMatchObject({ ok: true, pendingKeywordChoice: true })
        expect(turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 2 })

        const done: any = resolvePendingKeywordChoice(seats, turnState, 2, { values: [...order] })
        expect(done.ok).toBe(true)
        expect(seats[0].manaCounters.red).toBe(expectedRedMana)
      }
    })
  })
})
