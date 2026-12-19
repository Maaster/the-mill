import { describe, expect, it } from 'vitest'
import '../server/rules-engine.mjs'
import {
  continuousEffectProgram, counterProgram, createTokensProgram, damageProgram, destroyPermanentProgram, drawProgram,
  exilePermanentProgram, gainLifeProgram, plusOneCountersProgram, returnPermanentProgram, scryProgram, searchLibraryProgram,
  tapProgram,
} from '../server/engine/common-programs.mjs'
import { executeRuleInstruction, isValidRuleInstruction } from '../server/rules-instructions.mjs'

// Phase 5, step A (#326): rules code that builds an effect at run time writes
// the effect program directly. Differential check (until step C deletes the
// compilers): each builder gives the program the legacy description it
// replaces compiled into.
const effect = { targetCardId: 'c1', duration: 'untilEndOfTurn', layer: 'ability',
  operation: { type: 'addKeywords', keywords: ['Flying'] } }
const search = { seatId: 2, searchKind: 'basic-land', searchValue: 'Basic', searchLabel: 'basic land',
  keyword: 'land ability', destination: 'battlefieldTapped', sourceCardId: 'c9' }
const CASES: [unknown, Record<string, unknown>][] = [
  [counterProgram('s1'), { type: 'counterStackObject', stackObjectId: 's1' }],
  [gainLifeProgram(2, 3), { type: 'gainLife', seatId: 2, amount: 3 }],
  [drawProgram(2, 2), { type: 'drawCards', seatId: 2, count: 2 }],
  [drawProgram(2, 1, { ifControlsPermanentType: 'Artifact' }), { type: 'drawCards', seatId: 2, count: 1,
    condition: { type: 'controlledPermanentTypeCountAtLeast', permanentType: 'Artifact', minimum: 1 } }],
  [scryProgram(2, 2), { type: 'scry', seatId: 2, count: 2 }],
  [createTokensProgram({ tokenName: 'Clue', count: 1, tapped: true }),
    { type: 'createTokens', tokenName: 'Clue', count: 1, tapped: true }],
  [searchLibraryProgram(search), { type: 'searchLibraryForCard', ...search }],
  [continuousEffectProgram(effect), { type: 'addContinuousEffect', effect }],
  [continuousEffectProgram(effect, { targeted: false }), { type: 'addContinuousEffect', targeted: false, effect }],
  [destroyPermanentProgram('c1'), { type: 'destroyPermanent', targetCardId: 'c1', targetFilter: 'land' }],
  [destroyPermanentProgram('c1', { targetFilter: 'permanent', cantBeRegenerated: true }),
    { type: 'destroyPermanent', targetCardId: 'c1', targetFilter: 'permanent', cantBeRegenerated: true }],
  [tapProgram('c1'), { type: 'tapPermanent', targetCardId: 'c1' }],
  [plusOneCountersProgram('c1', 1), { type: 'addPlusOneCounters', targetCardId: 'c1', amount: 1 }],
  [plusOneCountersProgram('c1', 2, { toTarget: true }), { type: 'addPlusOneCountersToTarget', targetCardId: 'c1', amount: 2 }],
  [exilePermanentProgram('c1'), { type: 'exilePermanent', targetCardId: 'c1' }],
  [returnPermanentProgram('c1'), { type: 'returnPermanent', targetCardId: 'c1' }],
  [damageProgram({ targetCardId: 'c1', amount: 2 }), { type: 'dealDamage', targetCardId: 'c1', amount: 2 }],
  [damageProgram({ targetSeatId: 2, amount: 2, sourceCardId: 'e1', sourceCardSnapshot: { id: 'e1' },
    tapTargetIfColorlessIfDamaged: true }), { type: 'dealDamage', targetSeatId: 2, amount: 2, sourceCardId: 'e1',
    sourceCardSnapshot: { id: 'e1' }, tapTargetIfColorlessIfDamaged: true }],
  [damageProgram({ targetCardId: 'c1', amount: { kind: 'sourceCardPower', lastKnownPower: 3 } }),
    { type: 'dealDamage', targetCardId: 'c1', amount: { kind: 'sourceCardPower', lastKnownPower: 3 } }],
]

describe('effect programs built at run time', () => {
  it('build valid effectProgram instructions', () => {
    for (const [built, legacy] of CASES) {
      expect((built as { type?: string }).type, JSON.stringify(legacy)).toBe('effectProgram')
      expect(isValidRuleInstruction(built), JSON.stringify(legacy)).toBe(true)
    }
  })
  it('are the only form the game runs: a legacy instruction is rejected, not translated', () => {
    const legacy = { type: 'gainLife', seatId: 1, amount: 3 }
    expect(isValidRuleInstruction(legacy)).toBe(false)
    const seats = [{ id: 1, lifeTotal: 40, battlefieldCards: [], graveyardCards: [], handCards: [], mainDeck: [] }]
    const stackObject = { id: 'ability', kind: 'activatedAbility', controllerSeatId: 1, instructions: [legacy] }
    expect(executeRuleInstruction(seats, { stack: [] }, stackObject, legacy, [])).toBe('This effect could not be resolved.')
    expect(seats[0].lifeTotal).toBe(40)
    expect(stackObject.instructions[0]).toBe(legacy)
    expect(executeRuleInstruction(seats, { stack: [] }, stackObject, gainLifeProgram(1, 3), [])).toBeFalsy()
    expect(seats[0].lifeTotal).toBe(43)
  })
})
