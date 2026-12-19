import { describe, expect, it } from 'vitest'
import { matchesObject } from '../server/engine/filters.mjs'

describe('effect-engine object exclusion filters', () => {
  it('excludes a creature subtype while matching other creatures', () => {
    const dragon = { id: 'dragon', name: 'Dragon', type_line: 'Creature — Dragon', keywords: [] }
    const bear = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', keywords: [] }
    const seat = { id: 1, battlefieldCards: [dragon, bear] }
    const ctx = { seats: [seat], turnState: { continuousEffects: [] }, stackObject: { controllerSeatId: 1 } }

    expect(matchesObject(ctx, dragon, seat, { types: ['Creature'], lacksSubtype: 'Dragon' })).toBe(false)
    expect(matchesObject(ctx, bear, seat, { types: ['Creature'], lacksSubtype: 'Dragon' })).toBe(true)
  })

  it('excludes a permanent type line word such as Artifact', () => {
    const artifactCreature = { id: 'artifact', name: 'Artifact Creature', type_line: 'Artifact Creature — Golem', keywords: [] }
    const ordinaryCreature = { id: 'ordinary', name: 'Ordinary Creature', type_line: 'Creature — Bear', keywords: [] }
    const seat = { id: 1, battlefieldCards: [artifactCreature, ordinaryCreature] }
    const ctx = { seats: [seat], turnState: { continuousEffects: [] }, stackObject: { controllerSeatId: 1 } }

    expect(matchesObject(ctx, artifactCreature, seat, { types: ['Creature'], lacksTypeLineHas: 'Artifact' })).toBe(false)
    expect(matchesObject(ctx, ordinaryCreature, seat, { types: ['Creature'], lacksTypeLineHas: 'Artifact' })).toBe(true)
  })

  it('matches any type in an explicit type union', () => {
    const creature = { id: 'creature', name: 'Bear', type_line: 'Creature — Bear', keywords: [] }
    const planeswalker = { id: 'walker', name: 'Test Walker', type_line: 'Legendary Planeswalker — Test', keywords: [] }
    const artifact = { id: 'artifact', name: 'Relic', type_line: 'Artifact', keywords: [] }
    const seat = { id: 1, battlefieldCards: [creature, planeswalker, artifact] }
    const ctx = { seats: [seat], turnState: { continuousEffects: [] }, stackObject: { controllerSeatId: 1 } }
    const filter = { anyTypes: ['Creature', 'Planeswalker'] }

    expect(matchesObject(ctx, creature, seat, filter)).toBe(true)
    expect(matchesObject(ctx, planeswalker, seat, filter)).toBe(true)
    expect(matchesObject(ctx, artifact, seat, filter)).toBe(false)
  })

  it('matches any branch of a combined controller and keyword filter', () => {
    const ownFlyer = { id: 'flyer', name: 'Flyer', type_line: 'Creature — Bird', keywords: ['Flying'] }
    const ownGround = { id: 'ground', name: 'Ground Creature', type_line: 'Creature — Bear', keywords: [] }
    const opposingFlyer = { id: 'opposing', name: 'Opposing Flyer', type_line: 'Creature — Bird', keywords: ['Flying'] }
    const own = { id: 1, battlefieldCards: [ownFlyer, ownGround] }
    const opponent = { id: 2, battlefieldCards: [opposingFlyer] }
    const ctx = { seats: [own, opponent], turnState: { continuousEffects: [] }, stackObject: { controllerSeatId: 1 } }
    const filter = { anyOf: [
      { types: ['Creature'], controller: 'you', lacksKeyword: 'Flying' },
      { types: ['Creature'], controller: 'opponents' },
    ] }

    expect(matchesObject(ctx, ownGround, own, filter)).toBe(true)
    expect(matchesObject(ctx, opposingFlyer, opponent, filter)).toBe(true)
    expect(matchesObject(ctx, ownFlyer, own, filter)).toBe(false)
  })
})
