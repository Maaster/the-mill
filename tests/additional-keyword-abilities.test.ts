import { describe, expect, it } from 'vitest'
import { legacy, compiled } from './support/compiled'
import {
  activateKeywordAbility,
  castSpell,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { getBattlefieldTriggeredAbilities, getCardRuleDefinition } from '../server/card-rules.mjs'

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    mainDeck: [],
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  }))
}

function createTurnState(overrides = {}): any {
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
    ...overrides,
  }
}

function createSpell(id: string, keywords: string[] = [], keywordCosts: Record<string, any> = {}): any {
  return {
    id,
    name: id,
    type_line: 'Instant',
    keywords,
    keywordCosts,
    ownerSeatId: 1,
  }
}

const oneLifeInstruction = [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })]

describe('Storm, Gravestorm, Replicate, Multikicker, and Encore', () => {
  it('copies a Storm spell once for each spell cast before it this turn', () => {
    const seats = createSeats()
    const firstSpell = createSpell('first')
    const secondSpell = createSpell('second')
    const stormSpell = createSpell('storm', ['Storm'])
    seats[0].handCards.push(firstSpell, secondSpell, stormSpell)
    const state = createTurnState()
    const definition = { speed: 'instant', manaCost: { generic: 0 }, instructions: oneLifeInstruction }

    expect(castSpell(seats, state, 1, firstSpell.id, definition).ok).toBe(true)
    expect(castSpell(seats, state, 1, secondSpell.id, definition).ok).toBe(true)
    expect(castSpell(seats, state, 1, stormSpell.id, definition).queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack.filter((item) => item.spellCopy)).toHaveLength(2)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(22)
  })

  it('makes a countered spell copy cease to exist instead of moving its source card', () => {
    const seats = createSeats()
    const firstSpell = createSpell('first')
    const stormSpell = createSpell('storm', ['Storm'])
    const counterSpell = createSpell('counter')
    seats[0].handCards.push(firstSpell, stormSpell, counterSpell)
    const state = createTurnState()
    const simpleSpell = { speed: 'instant', manaCost: { generic: 0 }, instructions: oneLifeInstruction }
    castSpell(seats, state, 1, firstSpell.id, simpleSpell)
    castSpell(seats, state, 1, stormSpell.id, simpleSpell)
    resolveTopOfStack(seats, state)
    const copy = state.stack.find((item) => item.spellCopy)!

    expect(castSpell(seats, state, 1, counterSpell.id, {
      speed: 'instant',
      targetKind: 'spell',
      manaCost: { generic: 0 },
      instructions: [compiled({ type: 'counterStackObject', stackObjectId: 'targetSpell' })],
    }, { stackObjectId: copy.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards).not.toContainEqual(expect.objectContaining({ id: stormSpell.id }))
    expect(state.stack).not.toContainEqual(expect.objectContaining({ id: copy.id }))
  })

  it('counts permanents put into graveyards for Gravestorm', () => {
    const seats = createSeats()
    const permanents = ['first-sacrifice', 'second-sacrifice'].map((id) => ({
      id,
      name: id,
      type_line: 'Artifact',
      ownerSeatId: 1,
    }))
    seats[0].battlefieldCards.push(...permanents)
    const state = createTurnState()
    const sacrificeSpell = createSpell('sacrifice-spell')
    seats[0].handCards.push(sacrificeSpell)
    expect(castSpell(seats, state, 1, sacrificeSpell.id, {
      speed: 'instant',
      manaCost: { generic: 0 },
      instructions: permanents.map((permanent) => ({ type: 'effectProgram', program: [{ op: 'sacrifice', objects: { card: permanent.id } }] })),
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.permanentsDiedThisTurn).toBe(2)

    const spell = createSpell('gravestorm', ['Gravestorm'])
    seats[0].handCards.push(spell)
    expect(castSpell(seats, state, 1, spell.id, {
      speed: 'instant',
      manaCost: { generic: 0 },
      instructions: oneLifeInstruction,
    }).queuedTriggerCount).toBe(1)
    resolveTopOfStack(seats, state)
    expect(state.stack.filter((item) => item.spellCopy)).toHaveLength(2)
  })

  it('pays Replicate for each copy and creates the requested spell copies', () => {
    const seats = createSeats()
    const spell = createSpell('replicate', ['Replicate'], { Replicate: { red: 1 } })
    seats[0].handCards.push(spell)
    seats[0].manaCounters.red = 2
    const state = createTurnState()

    expect(castSpell(seats, state, 1, spell.id, {
      speed: 'instant',
      manaCost: { generic: 0 },
      instructions: oneLifeInstruction,
    }, {}, [], { replicateCount: 2 }).queuedTriggerCount).toBe(1)
    expect(seats[0].manaCounters.red).toBe(0)
    resolveTopOfStack(seats, state)
    expect(state.stack.filter((item) => item.spellCopy)).toHaveLength(2)
  })

  it('grants Replicate {3} to exactly three-color spells with Threefold Signal', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push({
      id: 'threefold',
      name: 'Threefold Signal',
      type_line: 'Artifact',
      oracle_text: "When this artifact enters, scry 3.\nEach spell you cast that's exactly three colors has replicate {3}. (When you cast it, copy it for each time you paid its replicate cost. You may choose new targets for the copies. A copy of a permanent spell becomes a token.)",
    })
    const spell = { ...createSpell('three-color', [], {}), colors: ['W', 'U', 'B'] }
    seats[0].handCards.push(spell)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    expect(castSpell(seats, state, 1, spell.id, {
      speed: 'instant', manaCost: { generic: 0 }, instructions: oneLifeInstruction,
    }, {}, [], { replicateCount: 1 }).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack.filter((item) => item.spellCopy)).toHaveLength(1)
    const signal = { id: 'threefold-scry', name: 'Threefold Signal', type_line: 'Artifact',
      oracle_text: 'When this artifact enters, scry 3.\nEach spell you cast that\'s exactly three colors has replicate {3}.' }
    expect(getCardRuleDefinition(signal)?.triggeredAbilities?.[0]?.instructions).toEqual([
      legacy({ type: 'scry', seatId: 'controller', count: 3 }),
    ])
  })

  it('grants Ripple 4 to spells cast with Thrumming Stone', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push({
      id: 'stone',
      name: 'Thrumming Stone',
      type_line: 'Artifact',
      oracle_text: 'Spells you cast have ripple 4. (Whenever you cast a spell, you may reveal the top four cards of your library. You may cast spells with the same name as that spell from among the revealed cards without paying their mana costs. Put the rest on the bottom of your library.)',
    })
    const spell = createSpell('ripple-spell')
    seats[0].handCards.push(spell)
    const state = createTurnState()

    expect(castSpell(seats, state, 1, spell.id, {
      speed: 'instant', manaCost: { generic: 0 }, instructions: oneLifeInstruction,
    }).queuedTriggerCount).toBe(1)
    expect(state.stack.at(-1)?.instructions).toEqual([{ type: 'effectProgram', program: [
      { do: 'require', condition: { playerExists: 'you' }, error: 'The Ripple player is no longer in the game.' },
      // KT2: the reveal is optional (702.60a).
      { do: 'may', chooser: 'you', prompt: 'Ripple 4: reveal the top 4 cards of your library?', yesLabel: 'Reveal',
        noLabel: "Don't reveal", then: [
          { op: 'mark', mark: 'rippleBegun', player: 'you', data: { amount: 4, cardName: spell.name } }] }] }])
  })

  it('applies each paid Multikicker instance effect on resolution', () => {
    const seats = createSeats()
    const spell = createSpell('multikicker', ['Multikicker'], { Multikicker: { generic: 1 } })
    seats[0].handCards.push(spell)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(castSpell(seats, state, 1, spell.id, {
      speed: 'instant',
      manaCost: { generic: 0 },
      instructions: [],
      multikickerInstructions: oneLifeInstruction,
    }, {}, [], { multikickerCount: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(22)
  })

  it('activates Encore from the graveyard and creates a hasty copy per opponent that must attack that opponent', () => {
    const seats = createSeats()
    const creature = {
      ...createSpell('encore-creature', ['Encore'], { Encore: { generic: 1 } }),
      type_line: 'Creature — Warrior',
      power: '2',
      toughness: '2',
    }
    seats[0].graveyardCards.push(creature)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, creature.id, 'encore').ok).toBe(true)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({ id: creature.id }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const token = seats[0].battlefieldCards.find((card) => card.isToken)
    expect(token.keywords).toContain('Haste')
    // 702.141a: the token "attacks that opponent this turn if able"; it isn't created attacking (ED1).
    expect(state.attackers ?? []).not.toContainEqual(expect.objectContaining({ cardId: token.id }))
    expect(token.rotation ?? 0).toBe(0)
    expect(token).toMatchObject({ mustAttackThisTurnTurnNumber: state.turnNumber, mustAttackSeatId: 2 })

    state.step = 'postcombatMain'
    const endStep = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(endStep.turnState.stack.some((item) => item.label.endsWith("'s encore"))).toBe(true)
    expect(resolveTopOfStack(seats, endStep.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: token.id }))
  })
})
