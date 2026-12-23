import { describe, expect, it } from 'vitest'
import { summarizeAppliedContinuousEffects } from '../server/view/continuous-effect-summary.mjs'
import { withDeclaredTargetPicker } from '../src/features/ability-targets.ts'
import { evaluateSeatAutoPass } from '../server/table/priority-automation.mjs'

describe('t39 rules & engine fixes', () => {
  it('formats structured protection qualities without [object Object]', () => {
    const summaries = summarizeAppliedContinuousEffects([
      {
        effect: { sourceCardId: 'geyadrone-1' },
        operation: {
          type: 'addProtection',
          protections: [{ kind: 'hasCounter', counterType: 'corruption' }],
        },
      },
      {
        effect: { sourceCardId: 'haktos-1' },
        operation: {
          type: 'addProtection',
          protections: [{ kind: 'manaValueOtherThanChosenNumber' }],
        },
      },
    ], [
      {
        id: 1,
        battlefieldCards: [
          { id: 'geyadrone-1', name: 'Geyadrone Dihada' },
          { id: 'haktos-1', name: 'Haktos the Unscarred' },
        ],
      },
    ])
    expect(summaries[0].description).toBe('Protection from permanents with corruption counters on them')
    expect(summaries[1].description).toBe('Protection from each mana value other than the chosen number')
    expect(summaries.some((s) => s.description.includes('[object Object]'))).toBe(false)
  })

  it('maps requireCreatureOrPlaneswalker, requirePlaneswalker, and requireCreatureOrEnchantment target filters', () => {
    const creatureOrPw = withDeclaredTargetPicker({
      kind: 'ruleSequence',
      instructions: [{
        targets: [{ cardId: 'targetCard', requirePermanent: true, requireCreatureOrPlaneswalker: true }],
      }],
    } as never)
    expect(creatureOrPw.targetFilter).toBe('creatureOrPlaneswalker')

    const pwOnly = withDeclaredTargetPicker({
      kind: 'ruleSequence',
      instructions: [{
        targets: [{ cardId: 'targetCard', requirePermanent: true, requirePlaneswalker: true }],
      }],
    } as never)
    expect(pwOnly.targetFilter).toBe('planeswalker')

    const creatureOrEnch = withDeclaredTargetPicker({
      kind: 'ruleSequence',
      instructions: [{
        targets: [{ cardId: 'targetCard', requirePermanent: true, requireCreatureOrEnchantment: true }],
      }],
    } as never)
    expect(creatureOrEnch.targetFilter).toBe('creatureOrEnchantment')
  })

  it('Pass until next turn skips stack items that do not target the player or their permanents, and stops when targeted', () => {
    const seat1 = { id: 1, resumeToken: 'tok1', isEliminated: false, isAi: false, battlefieldCards: [{ id: 'my-perm' }], graveyardCards: [], handCards: [], priorityPassTarget: { targetPhase: 'endOfTurn', turnNumber: 5, activeSeatId: 2 } }
    const seat2 = { id: 2, resumeToken: 'tok2', isEliminated: false, isAi: false, battlefieldCards: [{ id: 'opp-perm' }], graveyardCards: [], handCards: [] }
    const baseTurn = {
      rulesEnabled: true,
      gameOver: false,
      turnNumber: 5,
      step: 'precombatMain',
      activeSeatId: 2,
      prioritySeatId: 1,
    }

    // Opponent's fetch/trigger not targeting seat 1 -> skip
    const skipRes = evaluateSeatAutoPass([seat1, seat2], {
      ...baseTurn,
      stack: [{ id: 's1', kind: 'triggeredAbility', controllerSeatId: 2, targets: [{ seatId: 2 }] }],
    }, seat1)
    expect(skipRes.shouldPass).toBe(true)

    // Stack item targeting seat 1 directly -> stop
    const stopPlayer = evaluateSeatAutoPass([seat1, seat2], {
      ...baseTurn,
      stack: [{ id: 's2', kind: 'spell', controllerSeatId: 2, targets: [{ seatId: 1 }] }],
    }, seat1)
    expect(stopPlayer.shouldPass).toBe(false)

    // Stack item targeting seat 1's permanent -> stop
    const stopPerm = evaluateSeatAutoPass([seat1, seat2], {
      ...baseTurn,
      stack: [{ id: 's3', kind: 'spell', controllerSeatId: 2, targets: [{ cardId: 'my-perm' }] }],
    }, seat1)
    expect(stopPerm.shouldPass).toBe(false)
  })
})
