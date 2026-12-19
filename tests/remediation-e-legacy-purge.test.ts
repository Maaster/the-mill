import { describe, expect, it } from 'vitest'
import { isLegalTarget } from '../server/rules-targeting.mjs'
import { OPERATION_REGISTRY } from '../server/engine/ops/index.mjs'
import { MARKS } from '../server/engine/ops/marks.mjs'
import { OBJECT_FILTER } from '../server/engine/filters.mjs'

function makeSeat(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    playerName: `Player ${id}`,
    isEliminated: false,
    life: 20,
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: [],
    ...overrides,
  }
}

describe('Remediation E (#417) — legacy purge & declarative notNamed targeting', () => {
  it('supports declarative where.notNamed on graveyard and battlefield targets without card-name hardcoding', () => {
    expect(OBJECT_FILTER.check({ notNamed: 'Example Relic' }, 'where')).toBeNull()

    const excludedGraveyard = {
      id: 'gy-excluded',
      name: 'Example Relic',
      type_line: 'Legendary Artifact',
      ownerSeatId: 1,
    }
    const allowedGraveyard = {
      id: 'gy-allowed',
      name: 'Other Legendary',
      type_line: 'Legendary Artifact',
      ownerSeatId: 1,
    }
    const excludedPermanent = {
      id: 'bf-excluded',
      name: 'Forbidden Totem',
      type_line: 'Legendary Artifact',
      ownerSeatId: 1,
    }
    const allowedPermanent = {
      id: 'bf-allowed',
      name: 'Allowed Totem',
      type_line: 'Legendary Artifact',
      ownerSeatId: 1,
    }
    const seats = [
      makeSeat(1, {
        graveyardCards: [excludedGraveyard, allowedGraveyard],
        battlefieldCards: [excludedPermanent, allowedPermanent],
      }),
      makeSeat(2),
    ]
    const turnState = { turnNumber: 1, continuousEffects: [], stack: [] }
    const sourceCard = { id: 'src-1', name: 'Source Card', type_line: 'Artifact' }

    // Graveyard targeting with requireLandGraveyardFilter + where.notNamed
    expect(isLegalTarget(
      seats,
      turnState,
      {
        cardId: excludedGraveyard.id,
        zone: 'graveyard',
        requireLandGraveyardFilter: 'legendaryPermanent',
        where: { notNamed: 'Example Relic' },
      },
      1,
      sourceCard,
    )).toBe(false)

    expect(isLegalTarget(
      seats,
      turnState,
      {
        cardId: allowedGraveyard.id,
        zone: 'graveyard',
        requireLandGraveyardFilter: 'legendaryPermanent',
        where: { notNamed: 'Example Relic' },
      },
      1,
      sourceCard,
    )).toBe(true)

    // Battlefield targeting with where.notNamed
    expect(isLegalTarget(
      seats,
      turnState,
      {
        cardId: excludedPermanent.id,
        requirePermanent: true,
        where: { notNamed: 'Forbidden Totem' },
      },
      1,
      sourceCard,
    )).toBe(false)

    expect(isLegalTarget(
      seats,
      turnState,
      {
        cardId: allowedPermanent.id,
        requirePermanent: true,
        where: { notNamed: 'Forbidden Totem' },
      },
      1,
      sourceCard,
    )).toBe(true)
  })

  it('has none of the 9 purged dead ops in OPERATION_REGISTRY', () => {
    const deadOps = [
      'crankContraption',
      'p65dBrazenCannonadeExile',
      'p64eDealDamageToTargetSeat',
      'p64aCopyStackObject',
      'addCounterToExiledCard',
      'scheduleNextCreatureSpellBonus',
      'p64aExtraTurnNoPowerUp',
      'p65fDrawSacrificedPower',
      'grantHandFreeCastThisTurn',
    ]
    for (const op of deadOps) {
      expect(OPERATION_REGISTRY.has(op), `expected dead op ${op} to be removed`).toBe(false)
    }
  })

  it('has none of the purged dead marks in MARKS', () => {
    const deadMarks = [
      'diceRollReported',
      'handCardDiscarded',
    ]
    for (const mark of deadMarks) {
      expect(MARKS.includes(mark), `expected dead mark ${mark} to be removed`).toBe(false)
    }
  })
})
