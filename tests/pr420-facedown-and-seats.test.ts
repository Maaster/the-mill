import { beforeAll, describe, expect, it, vi } from 'vitest'
import '../server/engine/index.mjs'
import {
  cardHasRule,
  getCardRuleDefinition,
  isPermanentActiveFaceUp,
} from '../server/card-rules.mjs'
import {
  collectBattlefieldContinuousEffects,
  collectBattlefieldReplacementEffects,
  doesBattlefieldProhibitLifePaymentForCosts,
  isBattlefieldEntryProhibitedFromZone,
} from '../server/card-rules/card-rule-battlefield.mjs'
import { activeRuleList, ruleOfActive } from '../server/engine/card-definition.mjs'
import { isExemptFromLegendRule } from '../server/engine/domains/layers-and-text.mjs'
import { getOpponentSearchTopCardsLimit } from '../server/engine/domains/zone-and-target-rules.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import { isFaceDownPermanent } from '../server/engine/object-characteristics.mjs'
import { deriveCardCharacteristics, hasLostAllAbilities } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { putPermanentCardOntoBattlefield } from '../server/rules-permanents/zone-exit-and-lki.mjs'
import { checkPostLoopDesignationsAndLegendRule } from '../server/rules-state/sba-designations-and-counters.mjs'
import { revealMorphedCard } from '../server/table/zone-exit-cleanup.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap([
    'Chaos Dragon',
    'Creeping Dread',
    'Grizzly Bears',
    'Aven Mindcensor',
    'Grafdigger\'s Cage',
    'Yasharn, Implacable Earth',
    'Brothers Yamazaki',
    'Thalia, Guardian of Thraben',
    'Rest in Peace',
    'Glorious Anthem',
    'Arch of Orazca',
    'Curse of the Pierced Heart',
  ])
})

function makeCard(name: string, id: string, ownerSeatId: number) {
  return {
    ...structuredClone(cards.get(name)),
    id,
    ownerSeatId,
    rotation: 0,
    damageMarked: 0,
    x: 0,
    y: 0,
    enteredTurnNumber: 0,
  }
}

function makeFourSeatTableWithTwoLive() {
  const seats: any[] = [1, 2, 3, 4].map((id) => ({
    id,
    resumeToken: id <= 2 ? `seat-${id}` : null,
    isEliminated: false,
    occupied: id <= 2,
    playerName: `Player ${id}`,
    lifeTotal: 20,
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
  }))
  const state: any = {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    turnNumber: 3,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    continuousEffects: [],
    replacementEffects: [],
    nextEffectTimestamp: 10,
  }
  return { seats, state }
}

describe('PR #420 Item 2.5: seatsInTurnOrder liveOnly & Chaos Dragon dieSides', () => {
  it('Chaos Dragon only rolls for live seats on a 4-seat table with 2 empty seats and emits dieSides: 20', () => {
    const { seats, state } = makeFourSeatTableWithTwoLive()
    const dragon = makeCard('Chaos Dragon', 'chaos-1', 1)
    seats[0].battlefieldCards.push(dragon)

    const events: any[] = []
    const cont = createContinuation([{ op: 'p64dChaosDragonRoll' }])
    const res = runContinuation({
      seats,
      turnState: state,
      events,
      stackObject: { id: 'stk-chaos', sourceCardId: dragon.id, controllerSeatId: 1 },
    }, cont)
    expect(res.status).toBe('done')

    const rollEvents = events.filter((e) => e.type === 'dice-rolled')
    expect(rollEvents).toHaveLength(2)
    expect(rollEvents.map((e) => e.seatId)).toEqual([1, 2])
    for (const ev of rollEvents) {
      expect(ev.dieSides).toBe(20)
      expect(ev.sides).toBe(20)
      expect(Array.isArray(ev.results)).toBe(true)
      expect(ev.results).toEqual([ev.result])
      expect(ev.sourceCardId).toBe(dragon.id)
    }
  })

  it('Creeping Dread skips unoccupied and eliminated seats on a 4-seat table', () => {
    const { seats, state } = makeFourSeatTableWithTwoLive()
    const dread = makeCard('Creeping Dread', 'dread-1', 1)
    seats[0].battlefieldCards.push(dread)
    // Put cards in hand for seats 1, 2, AND unoccupied seat 3 to prove seat 3 is skipped
    seats[0].handCards.push(makeCard('Grizzly Bears', 'h1', 1))
    seats[1].handCards.push(makeCard('Grizzly Bears', 'h2', 2))
    seats[2].handCards.push(makeCard('Grizzly Bears', 'h3', 3))

    const events: any[] = []
    const cont = createContinuation([{ op: 'p64dCreepingDread' }])
    const ctx = {
      seats,
      turnState: state,
      events,
      stackObject: { id: 'stk-dread', sourceCardId: dread.id, controllerSeatId: 1 },
    }

    const r1: any = runContinuation(ctx, cont)
    expect(r1.status).toBe('waiting')
    expect(r1.decision.chooserSeatId).toBe(1)

    cont.answer = { ids: ['h1'] }
    cont.pending = null
    const r2: any = runContinuation(ctx, cont)
    expect(r2.status).toBe('waiting')
    expect(r2.decision.chooserSeatId).toBe(2)

    cont.answer = { ids: ['h2'] }
    cont.pending = null
    const r3: any = runContinuation(ctx, cont)
    expect(r3.status).toBe('done')
    // Unoccupied seat 3 was never prompted and still has its card
    expect(seats[2].handCards.map((c: any) => c.id)).toEqual(['h3'])
  })

  it('p64dTransformAttachPlayer only offers live seats on a 4-seat table', () => {
    const { seats, state } = makeFourSeatTableWithTwoLive()
    const curse = makeCard('Curse of the Pierced Heart', 'curse-1', 1)
    seats[0].battlefieldCards.push(curse)

    const events: any[] = []
    const cont = createContinuation([{ op: 'p64dTransformAttachPlayer' }])
    const res: any = runContinuation({
      seats,
      turnState: state,
      events,
      stackObject: { id: 'stk-curse', sourceCardId: curse.id, controllerSeatId: 1 },
    }, cont)
    expect(res.status).toBe('waiting')
    expect(res.decision.options.map((o: any) => o.value)).toEqual(['1', '2'])
  })
})

describe('PR #420 Item 2.6: face-down flag cleanup & static/keyword gating', () => {
  it('clears isIllusionaryMaskFaceDown, isArtifactCreature55FaceDown, isMegamorphFaceDown, and isFaceDown on zone exit and re-entry', () => {
    const flags = [
      'isIllusionaryMaskFaceDown',
      'isArtifactCreature55FaceDown',
      'isMegamorphFaceDown',
      'isFaceDown',
    ] as const

    for (const flag of flags) {
      const card: any = makeCard('Grizzly Bears', `fd-${flag}`, 1)
      card.isFlipped = true
      card[flag] = true
      expect(isPermanentActiveFaceUp(card)).toBe(false)
      expect(isFaceDownPermanent(card)).toBe(true)

      // Leaving battlefield via revealMorphedCard clears the flag
      revealMorphedCard(card)
      expect(card[flag]).toBeUndefined()
      expect(card.isFlipped).toBe(false)
      expect(isPermanentActiveFaceUp(card)).toBe(true)
      expect(isFaceDownPermanent(card)).toBe(false)

      // Also verify putPermanentCardOntoBattlefield clears stale flags on re-entry
      const { seats, state } = makeFourSeatTableWithTwoLive()
      const card2: any = makeCard('Grizzly Bears', `reenter-${flag}`, 1)
      card2[flag] = true
      const events: any[] = []
      const res = putPermanentCardOntoBattlefield(seats, state, seats[0], card2, events, 'hand')
      expect(res.ok).toBe(true)
      expect(card2[flag]).toBeUndefined()
      expect(isPermanentActiveFaceUp(card2)).toBe(true)
      expect(isFaceDownPermanent(card2)).toBe(false)
    }
  })

  it('gates activeRuleList and ruleOfActive on isPermanentActiveFaceUp', () => {
    const { seats, state } = makeFourSeatTableWithTwoLive()
    const thalia: any = makeCard('Thalia, Guardian of Thraben', 'thalia-1', 1)
    seats[0].battlefieldCards.push(thalia)

    const fakeRuleOf = () => ({ costAdjustments: [{ amount: 1 }] })
    expect(activeRuleList(seats, state, thalia, 'costAdjustments', fakeRuleOf)).toHaveLength(1)
    expect(ruleOfActive(seats, state, 'costAdjustments')(thalia)).not.toBeNull()

    thalia.isIllusionaryMaskFaceDown = true
    expect(activeRuleList(seats, state, thalia, 'costAdjustments', fakeRuleOf)).toEqual([])
    expect(ruleOfActive(seats, state, 'costAdjustments')(thalia)).toBeNull()

    delete thalia.isIllusionaryMaskFaceDown
    thalia.isPhasedOut = true
    expect(activeRuleList(seats, state, thalia, 'costAdjustments', fakeRuleOf)).toEqual([])
    expect(ruleOfActive(seats, state, 'costAdjustments')(thalia)).toBeNull()
  })

  it('gates card-rule-battlefield helpers on isPermanentActiveFaceUp', () => {
    const { seats, state } = makeFourSeatTableWithTwoLive()
    const anthem: any = makeCard('Glorious Anthem', 'anthem-1', 1)
    const rip: any = makeCard('Rest in Peace', 'rip-1', 1)
    const cage: any = makeCard('Grafdigger\'s Cage', 'cage-1', 1)
    const yasharn: any = makeCard('Yasharn, Implacable Earth', 'yasharn-1', 1)
    const bear = makeCard('Grizzly Bears', 'bear-gy', 2)
    seats[0].battlefieldCards.push(anthem, rip, cage, yasharn)

    // Face-up: all active
    expect(collectBattlefieldContinuousEffects(seats, getCardRuleDefinition, undefined, state).length).toBeGreaterThan(0)
    expect(collectBattlefieldReplacementEffects(seats, getCardRuleDefinition, undefined, state).length).toBeGreaterThan(0)
    expect(isBattlefieldEntryProhibitedFromZone(seats, bear, 'graveyard', getCardRuleDefinition, state)).toBe(true)
    expect(doesBattlefieldProhibitLifePaymentForCosts(seats, getCardRuleDefinition)).toBe(true)

    // Face-down via isArtifactCreature55FaceDown / isIllusionaryMaskFaceDown / isPhasedOut: none leak
    anthem.isArtifactCreature55FaceDown = true
    rip.isIllusionaryMaskFaceDown = true
    cage.isPhasedOut = true
    yasharn.isMorphedFaceDown = true

    expect(collectBattlefieldContinuousEffects(seats, getCardRuleDefinition, undefined, state)).toEqual([])
    expect(collectBattlefieldReplacementEffects(seats, getCardRuleDefinition, undefined, state)).toEqual([])
    expect(isBattlefieldEntryProhibitedFromZone(seats, bear, 'graveyard', getCardRuleDefinition, state)).toBe(false)
    expect(doesBattlefieldProhibitLifePaymentForCosts(seats, getCardRuleDefinition)).toBe(false)
  })

  it('gates getOpponentSearchTopCardsLimit (Aven Mindcensor) on isPermanentActiveFaceUp', () => {
    const { seats, state } = makeFourSeatTableWithTwoLive()
    const mindcensor: any = makeCard('Aven Mindcensor', 'am-1', 2)
    seats[1].battlefieldCards.push(mindcensor)

    expect(getOpponentSearchTopCardsLimit(seats, state, 1, getCardRuleDefinition, hasLostAllAbilities)).toBe(4)

    mindcensor.isIllusionaryMaskFaceDown = true
    expect(getOpponentSearchTopCardsLimit(seats, state, 1, getCardRuleDefinition, hasLostAllAbilities)).toBeNull()

    delete mindcensor.isIllusionaryMaskFaceDown
    mindcensor.isPhasedOut = true
    expect(getOpponentSearchTopCardsLimit(seats, state, 1, getCardRuleDefinition, hasLostAllAbilities)).toBeNull()
  })

  it('gates hasActiveDerivedKeyword (Ascend / Start your engines!) on isPermanentActiveFaceUp', () => {
    const { seats, state } = makeFourSeatTableWithTwoLive()
    // Put 9 bears + 1 face-down Arch of Orazca (Ascend) on seat 1's battlefield
    for (let i = 0; i < 9; i += 1) {
      seats[0].battlefieldCards.push(makeCard('Grizzly Bears', `b-${i}`, 1))
    }
    const arch: any = makeCard('Arch of Orazca', 'arch-1', 1)
    arch.isMorphedFaceDown = true
    seats[0].battlefieldCards.push(arch)

    checkPostLoopDesignationsAndLegendRule({ seats, turnState: state, events: [], eliminatedSeatIds: [] })
    expect(seats[0].hasCityBlessing).not.toBe(true)

    // Turn face-up: now Ascend grants City's Blessing
    delete arch.isMorphedFaceDown
    checkPostLoopDesignationsAndLegendRule({ seats, turnState: state, events: [], eliminatedSeatIds: [] })
    expect(seats[0].hasCityBlessing).toBe(true)
  })

  it('gates Brothers Yamazaki legendRuleExemptPair on isPermanentActiveFaceUp and skips O(N) scan for normal legends', () => {
    const { seats, state } = makeFourSeatTableWithTwoLive()
    const bro1: any = makeCard('Brothers Yamazaki', 'bro-1', 1)
    const bro2: any = makeCard('Brothers Yamazaki', 'bro-2', 1)
    const bro3: any = makeCard('Brothers Yamazaki', 'bro-3', 2)
    seats[0].battlefieldCards.push(bro1, bro2)
    seats[1].battlefieldCards.push(bro3)

    // With 3 face-up Brothers Yamazaki, exemption does NOT apply
    const ch1 = deriveCardCharacteristics(bro1, [], seats, state)
    expect(isExemptFromLegendRule(seats, state, seats[0], bro1, ch1, cardHasRule, deriveCardCharacteristics)).toBe(false)

    // If the 3rd Brothers Yamazaki is phased out or face-down, only 2 active face-up exist -> exempt!
    bro3.isPhasedOut = true
    expect(isExemptFromLegendRule(seats, state, seats[0], bro1, ch1, cardHasRule, deriveCardCharacteristics)).toBe(true)

    delete bro3.isPhasedOut
    bro3.isIllusionaryMaskFaceDown = true
    expect(isExemptFromLegendRule(seats, state, seats[0], bro1, ch1, cardHasRule, deriveCardCharacteristics)).toBe(true)

    // If bro1 itself is face-down, it does not get pair exemption
    bro1.isMorphedFaceDown = true
    expect(isExemptFromLegendRule(seats, state, seats[0], bro1, ch1, cardHasRule, deriveCardCharacteristics)).toBe(false)

    // Fast-path: for a normal legend without legendRuleExemptPair, deriveFn is NOT called
    const thalia1 = makeCard('Thalia, Guardian of Thraben', 'thalia-a', 1)
    const thalia2 = makeCard('Thalia, Guardian of Thraben', 'thalia-b', 1)
    seats[0].battlefieldCards = [thalia1, thalia2]
    seats[1].battlefieldCards = []
    const deriveSpy = vi.fn(deriveCardCharacteristics)
    const chThalia = deriveCardCharacteristics(thalia1, [], seats, state)
    expect(isExemptFromLegendRule(seats, state, seats[0], thalia1, chThalia, cardHasRule, deriveSpy)).toBe(false)
    expect(deriveSpy).not.toHaveBeenCalled()
  })
})
