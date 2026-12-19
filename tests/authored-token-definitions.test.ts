import { describe, expect, it } from 'vitest'
import { activateKeywordAbility, activateLandAbility, resolveTopOfStack } from '../server/rules-engine.mjs'
import { getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { AUTHORED_TOKEN_DEFINITIONS } from '../server/card-scripts/authored/tokens.mjs'
import { getStoredTokenSurfaces } from '../server/card-scripts/generated/index.mjs'
import { getCardRuleDefinition, getBattlefieldContinuousEffects } from '../server/card-rules.mjs'

// Tokens whose card definitions give them text the frozen token definitions
// don't cover (server/card-scripts/authored/tokens.mjs).

const text = (name: string) => AUTHORED_TOKEN_DEFINITIONS.find((entry: any) => entry.name === name)!.oracleText
const token = (id: string, name: string, type_line: string, extra: Record<string, unknown> = {}): any => ({
  id, name, type_line, oracle_text: text(name), isToken: true, ownerSeatId: 1, rotation: 0, keywords: [], colors: [], ...extra })

function game(cards: any[], handCards: any[] = []): any {
  const seats: any[] = [{ id: 1, resumeToken: 'one', lifeTotal: 40, handCards, battlefieldCards: cards,
    graveyardCards: [], exileCards: [],
    mainDeck: ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id, type_line: 'Instant', ownerSeatId: 1 })),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 } },
  { id: 2, resumeToken: 'two', lifeTotal: 40, handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [], manaCounters: {} }]
  const state: any = { rulesEnabled: true, turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, step: 'precombatMain',
    passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
  return { seats, state }
}

describe('authored token definitions', () => {
  it('draws with a Clue worded "Sacrifice this artifact"', () => {
    const clue = token('clue', 'Clue', 'Token Artifact — Clue')
    const { seats, state } = game([clue])
    const activation = activateLandAbility(seats, state, 1, 'clue', 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].battlefieldCards).toEqual([])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
  })

  it('gains life with a Food worded "Sacrifice this artifact"', () => {
    const { seats, state } = game([token('food', 'Food', 'Token Artifact — Food')])
    expect(activateLandAbility(seats, state, 1, 'food', 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(43)
  })

  it('loots with a Blood worded "Sacrifice this artifact"', () => {
    const discard = { id: 'discard', name: 'Discard', type_line: 'Instant', ownerSeatId: 1 }
    const { seats, state } = game([token('blood', 'Blood', 'Token Artifact — Blood')], [discard])
    const activation = activateLandAbility(seats, state, 1, 'blood', 0, undefined, undefined, undefined, 'discard')
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toContain('discard')
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
  })

  it('gives Replicated Ring its any-color mana ability', () => {
    const ring = token('ring', 'Replicated Ring', 'Token Snow Artifact — Replicated Ring')
    expect(getCardActivatedAbilityDefinition(ring)?.activatedAbilities?.[0])
      .toMatchObject({ manaAbility: true, manaChoice: 'color', tapCost: true, sacrificeSource: false })
  })

  it('activates the Jace token loyalty abilities', () => {
    const jace = token('jace', 'Jace', 'Token Planeswalker — Jace', { loyalty: '0', numberCounter: 4, colors: ['U'] })
    const { seats, state } = game([jace])
    const activation = activateLandAbility(seats, state, 1, 'jace', 1)
    expect(activation.ok, activation.error).toBe(true)
    expect(jace.numberCounter).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
  })

  it('gives Human Knight +2/+2 only while an artifact entered this turn', () => {
    const knight = token('knight', 'Human Knight', 'Token Creature — Human Knight', { power: 2, toughness: 2, colors: ['W'] })
    const { seats, state } = game([knight])
    state.continuousEffects = getBattlefieldContinuousEffects(seats)
    expect(deriveCardCharacteristics(knight, state.continuousEffects, seats, state)).toMatchObject({ power: 2, toughness: 2 })
    state.artifactsEnteredThisTurnBySeatId = { 1: 1 }
    expect(deriveCardCharacteristics(knight, state.continuousEffects, seats, state)).toMatchObject({ power: 4, toughness: 4 })
  })

  it('counts the Pilot bonus when it saddles a Mount', () => {
    const pilot = token('pilot', 'Pilot', 'Token Creature — Pilot', { power: 1, toughness: 1, crewPowerBonus: 2 })
    expect(getCardRuleDefinition(pilot)).toMatchObject({ saddlePowerBonus: 2 })
    const mount = { id: 'mount', name: 'Test Mount', type_line: 'Creature — Horse Mount', ownerSeatId: 1, rotation: 0,
      power: 2, toughness: 2, keywords: ['Saddle'], keywordValues: { Saddle: 3 }, colors: [], oracle_text: 'Saddle 3' }
    const { seats, state } = game([mount, pilot])
    const saddled = activateKeywordAbility(seats, state, 1, 'mount', 'saddle', undefined, [], ['pilot'])
    expect(saddled.ok, saddled.error).toBe(true)
    expect(pilot.rotation).toBe(90)
    // Without the bonus its power of 1 doesn't reach Saddle 3.
    const plain = { ...pilot, id: 'plain', name: 'Plain Creature', oracle_text: '', rotation: 0 }
    const other = game([{ ...mount }, plain])
    expect(activateKeywordAbility(other.seats, other.state, 1, 'mount', 'saddle', undefined, [], ['plain']).ok).toBe(false)
  })

  it('stores every authored token', () => {
    for (const { name, oracleText } of AUTHORED_TOKEN_DEFINITIONS as any[]) {
      expect(getStoredTokenSurfaces({ name, oracle_text: oracleText }), name).not.toBeNull()
    }
  })
})
