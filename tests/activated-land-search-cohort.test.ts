import { describe, expect, it } from 'vitest'
import { compiled } from './support/compiled'
import {
  activateLandAbility,
  castSpell,
  queueTriggeredAbilities,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'

function createSeats(): any {
  return [{
    id: 1,
    resumeToken: 'one',
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
  }]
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

function createLand(id: string, name: string, producedMana: string[], oracleText: string): any {
  const card = {
    id,
    name,
    type_line: 'Legendary Land',
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordCosts: {},
    produced_mana: producedMana,
    oracle_text: oracleText,
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createArtifact(id: string): any {
  return { id, name: `Artifact ${id}`, type_line: 'Artifact', rotation: 0 }
}

const eyeOfUginText = [
  'Colorless Eldrazi spells you cast cost {2} less to cast.',
  '{7}, {T}: Search your library for a colorless creature card, reveal it, put it into your hand, then shuffle.',
].join('\n')

const inventorsFairText = [
  'At the beginning of your upkeep, if you control three or more artifacts, you gain 1 life.',
  '{T}: Add {C}.',
  "{4}, {T}, Sacrifice Inventors' Fair: Search your library for an artifact card, reveal it, put it into your hand, then shuffle. Activate only if you control three or more artifacts.",
].join('\n')

describe('activated library search lands', () => {
  it('searches for a colorless creature with Eye of Ugin and reduces colorless Eldrazi spell costs', () => {
    const seats = createSeats()
    const state = createTurnState()
    const eye = createLand('eye-of-ugin', 'Eye of Ugin', [], eyeOfUginText)
    const eldrazi = {
      id: 'colorless-eldrazi',
      name: 'Colorless Eldrazi',
      type_line: 'Creature — Eldrazi',
      mana_cost: '{4}',
      cmc: 4,
      colors: [],
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      power: '4',
      toughness: '4',
      oracle_text: '',
      card_faces: [],
      tokens: [],
    }
    const nonEldrazi = { ...eldrazi, id: 'colorless-golem', type_line: 'Creature — Golem' }
    seats[0].battlefieldCards.push(eye)
    seats[0].mainDeck.push(eldrazi, nonEldrazi)
    seats[0].manaCounters.colorless = 7

    expect(eye.landRulesDefinition).toMatchObject({
      spellCostReduction: { spellType: 'colorlessEldrazi', generic: 2 },
      activatedAbilities: [{
        kind: 'ruleSequence',
        manaCost: { generic: 7 },
        instructions: [expect.objectContaining({
          type: 'effectProgram',
          searchKind: 'colorless-creature',
          searchValue: 'Colorless Creature',
          destination: 'hand',
          program: [{ op: 'searchLibrary', fromInstruction: true }],
        })],
      }],
    })
    expect(activateLandAbility(seats, state, 1, eye.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toContain(eldrazi.id)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toContain(nonEldrazi.id)
    expect(resolveLandcycling(seats[0], eldrazi.id).destination).toBe('hand')
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: eldrazi.id }))

    const costSeats = createSeats()
    const costState = createTurnState()
    const costEye = createLand('cost-eye', 'Eye of Ugin', [], eyeOfUginText)
    costSeats[0].battlefieldCards.push(costEye)
    costSeats[0].handCards.push(eldrazi)
    costSeats[0].handCount = 1
    costSeats[0].manaCounters.colorless = 2
    expect(castSpell(
      costSeats,
      costState,
      1,
      eldrazi.id,
      getCardSpellDefinition(eldrazi),
    ).ok).toBe(true)
    expect(costSeats[0].manaCounters.colorless).toBe(0)

    const nonEldraziSeats = createSeats()
    const nonEldraziState = createTurnState()
    nonEldraziSeats[0].battlefieldCards.push(
      createLand('non-eldrazi-eye', 'Eye of Ugin', [], eyeOfUginText),
    )
    nonEldraziSeats[0].handCards.push(nonEldrazi)
    nonEldraziSeats[0].handCount = 1
    nonEldraziSeats[0].manaCounters.colorless = 2
    expect(castSpell(
      nonEldraziSeats,
      nonEldraziState,
      1,
      nonEldrazi.id,
      getCardSpellDefinition(nonEldrazi),
    ).ok).toBe(false)

    const coloredEldrazi = { ...eldrazi, id: 'colored-eldrazi', colors: ['R'] }
    const coloredSeats = createSeats()
    const coloredState = createTurnState()
    coloredSeats[0].battlefieldCards.push(
      createLand('colored-eye', 'Eye of Ugin', [], eyeOfUginText),
    )
    coloredSeats[0].handCards.push(coloredEldrazi)
    coloredSeats[0].handCount = 1
    coloredSeats[0].manaCounters.colorless = 2
    expect(castSpell(
      coloredSeats,
      coloredState,
      1,
      coloredEldrazi.id,
      getCardSpellDefinition(coloredEldrazi),
    ).ok).toBe(false)
  })

  it("searches for an artifact with Inventors' Fair only while its controller has three artifacts", () => {
    const seats = createSeats()
    const state = createTurnState()
    const fair = createLand('inventors-fair', "Inventors' Fair", ['C'], inventorsFairText)
    const artifact = {
      id: 'artifact-card',
      name: 'Artifact Card',
      type_line: 'Artifact',
    }
    seats[0].battlefieldCards.push(fair, createArtifact('one'), createArtifact('two'))
    seats[0].mainDeck.push(artifact)
    seats[0].manaCounters.colorless = 4

    expect(fair.landRulesDefinition).toMatchObject({
      triggeredAbility: {
        eventType: 'upkeep-begins',
        requiresControlledPermanentTypeCountAtLeast: {
          permanentType: 'artifact',
          minimum: 3,
        },
        instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })],
      },
      activatedAbilities: [{
        kind: 'ruleSequence',
        manaCost: { generic: 4 },
        sacrificeSource: true,
        activationCondition: {
          type: 'controlledPermanentTypeCountAtLeast',
          permanentType: 'artifact',
          minimum: 3,
        },
        instructions: [expect.objectContaining({
          type: 'effectProgram',
          searchKind: 'card-type',
          searchValue: 'Artifact',
          destination: 'hand',
          program: [{ op: 'searchLibrary', fromInstruction: true }],
        })],
      }],
    })
    expect(activateLandAbility(seats, state, 1, fair.id, 0)).toMatchObject({
      ok: false,
      error: 'That ability requires you to control at least 3 artifacts.',
    })

    const upkeepEvent = { type: 'upkeep-begins', cardId: fair.id, seatId: 1 }
    expect(queueTriggeredAbilities(
      seats,
      state,
      [upkeepEvent],
      getBattlefieldTriggeredAbilities(seats, [upkeepEvent], state),
    )).toBe(0)
    seats[0].battlefieldCards.push(createArtifact('three'))
    expect(queueTriggeredAbilities(
      seats,
      state,
      [upkeepEvent],
      getBattlefieldTriggeredAbilities(seats, [upkeepEvent], state),
    )).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)

    expect(activateLandAbility(seats, state, 1, fair.id, 0)).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: fair.id }))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toContain(artifact.id)
    expect(resolveLandcycling(seats[0], artifact.id).destination).toBe('hand')
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: artifact.id }))
  })
})
