import { describe, expect, it } from 'vitest'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import {
  activateKeywordAbility,
  castSpell,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'

function createSeat(id: number): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [{ id: `${id}-draw-1` }, { id: `${id}-draw-2` }, { id: `${id}-draw-3` }],
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 },
  }
}

function createAncestralVision() {
  return {
    id: 'ancestral-vision',
    name: 'Ancestral Vision',
    type_line: 'Sorcery',
    scryfall_uri: '',
    imageUrl: '/ancestral-vision.webp',
    keywords: ['Suspend'],
    ownerSeatId: 1,
  }
}

function createTurnState(): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
  }
}

describe('Suspend keyword', () => {
  it('exiles Ancestral Vision with time counters and casts it for free at its final upkeep', () => {
    const caster = createSeat(1)
    const opponent = createSeat(2)
    const vision = createAncestralVision()
    caster.handCards.push(vision)
    const seats = [caster, opponent]
    let turnState = createTurnState()
    const definition = getCardSpellDefinition(vision)

    expect(definition?.noManaCost).toBe(true)
    expect(castSpell(seats, turnState, 1, vision.id, definition).ok).toBe(false)
    expect(activateKeywordAbility(seats, turnState, 1, vision.id, 'suspend').ok).toBe(true)
    expect(caster.handCards).toHaveLength(0)
    expect(caster.exileCards[0]).toMatchObject({
      id: vision.id,
      suspendInExile: true,
      timeCounters: 4,
    })
    expect(caster.manaCounters.blue).toBe(0)

    for (let turnNumber = 2; turnNumber <= 5; turnNumber += 1) {
      turnState = {
        ...turnState,
        turnNumber,
        activeSeatId: 1,
        prioritySeatId: 1,
        step: 'untap',
        stack: [],
      }
      const result = advanceCombatStep(seats, turnState, getBattlefieldTriggeredAbilities)
      expect(result.ok).toBe(true)
      turnState = result.turnState
      expect(turnState.stack).toHaveLength(1)
      expect(turnState.stack[0].kind).toBe('triggeredAbility')
      const suspendCastResult = resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities)
      expect(suspendCastResult.error).toBeUndefined()
      turnState = { ...turnState }
      if (turnNumber < 5) {
        expect(caster.exileCards[0]?.timeCounters).toBe(5 - turnNumber)
        expect(turnState.stack).toHaveLength(0)
      } else {
        expect(caster.exileCards[0]?.timeCounters).toBe(0)
        expect(turnState.stack).toHaveLength(1)
        const castResult = resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities)
        expect(castResult.error).toBeUndefined()
        // The player may cast it (rule 702.62a): it is offered as a free cast.
        expect(turnState.pendingKeywordChoice?.decision?.options).toEqual([
          expect.objectContaining({ id: vision.id, zone: 'exile', free: true })])
        const cast = castSpell(seats, turnState, 1, vision.id, definition, {}, getBattlefieldTriggeredAbilities,
          { sourceZone: 'effect' })
        expect(cast.ok, cast.error).toBe(true)
        expect(turnState.stack.some((item) => item.kind === 'spell' && item.sourceCardId === vision.id)).toBe(true)
      }
    }

    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(caster.handCards).toHaveLength(3)
    expect(caster.graveyardCards).toContainEqual(expect.objectContaining({ id: vision.id }))
  })
})
