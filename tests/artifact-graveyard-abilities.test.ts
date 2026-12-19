import { describe, expect, it } from 'vitest'
import { compiled, isDraw } from './support/compiled'
import { programHasOp } from '../shared/program-inspect.ts'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
} from '../server/card-rules.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import {
  activateLandAbility,
  resolvePendingKeywordChoice,
  queueTriggeredAbilities,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'

function createSeat(id: number): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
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

function createArtifact(id: string, name: string, oracleText: string): any {
  return {
    id,
    name,
    type_line: 'Artifact',
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: oracleText,
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
}

describe('artifact graveyard-target abilities', () => {
  it('returns a targeted Myr card from its controller graveyard to hand', () => {
    const seats = [createSeat(1)]
    const state = createTurnState()
    const reservoir = createArtifact(
      'myr-reservoir',
      'Myr Reservoir',
      '{T}: Add {C}{C}. Spend this mana only to cast Myr spells or activate abilities of Myr.\n{3}, {T}: Return target Myr card from your graveyard to your hand.',
    )
    const myr = {
      id: 'myr-card',
      name: 'Myr Retriever',
      type_line: 'Artifact Creature — Myr',
      cmc: 2,
      isToken: false,
    }
    seats[0].battlefieldCards.push(reservoir)
    seats[0].graveyardCards.push(myr)
    seats[0].graveyardCount = 1
    seats[0].manaCounters.colorless = 3

    expect(getCardActivatedAbilityDefinition(reservoir)?.activatedAbilities?.[1])
      .toMatchObject({
        kind: 'ruleSequence',
        manaCost: { generic: 3 },
        tapCost: true,
        targetKind: 'graveyardCard',
        graveyardTargetFilter: 'myr',
      })
    expect(activateLandAbility(
      seats, state, 1, reservoir.id, 1, undefined, undefined, undefined, undefined, myr.id,
    )).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: myr.id }))
    expect(seats[0].graveyardCards).toEqual([])
  })

  it('exiles a targeted card from any player graveyard', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const heirloom = createArtifact(
      'honored-heirloom',
      'Honored Heirloom',
      '{T}: Add one mana of any color.\n{2}, {T}: Exile target card from a graveyard.',
    )
    const target = { id: 'opponent-card', name: 'Target Card', type_line: 'Sorcery', isToken: false }
    seats[0].battlefieldCards.push(heirloom)
    seats[1].graveyardCards.push(target)
    seats[1].graveyardCount = 1
    seats[0].manaCounters.colorless = 2

    expect(getCardActivatedAbilityDefinition(heirloom)?.activatedAbilities?.[1])
      .toMatchObject({
        kind: 'ruleSequence',
        manaCost: { generic: 2 },
        tapCost: true,
        targetKind: 'graveyardCard',
        graveyardTargetFilter: 'any',
        graveyardTargetController: 'any',
      })
    expect(activateLandAbility(
      seats, state, 1, heirloom.id, 1, undefined, undefined, undefined, undefined, target.id,
    )).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toEqual([])
    expect(seats[1].exileCards).toContainEqual(expect.objectContaining({ id: target.id }))
  })

  it('sacrifices Ominous Parcel to deal damage to a targeted creature', () => {
    const seats = [createSeat(1)]
    const state = createTurnState()
    const parcel = createArtifact(
      'ominous-parcel',
      'Ominous Parcel',
      '{1}, {T}, Sacrifice Ominous Parcel: Search your library for a basic land card, reveal it, put it into your hand, then shuffle.\n{5}, {T}, Sacrifice Ominous Parcel: It deals 4 damage to target creature.',
    )
    const creature = {
      id: 'target-creature',
      name: 'Target Creature',
      type_line: 'Creature — Horror',
      power: '2',
      toughness: '5',
      cmc: 5,
      isToken: false,
    }
    seats[0].battlefieldCards.push(parcel, creature)
    seats[0].manaCounters.colorless = 5

    const abilities = getCardActivatedAbilityDefinition(parcel)?.activatedAbilities ?? []
    const damageAbilityIndex = abilities.findIndex((ability) =>
      ability.instructions?.some((instruction) =>
        instruction.program?.some?.((step: { op?: string }) => step.op === 'dealDamage')))
    expect(abilities[damageAbilityIndex]).toMatchObject({
        kind: 'ruleSequence',
        manaCost: { generic: 5 },
        tapCost: true,
        sacrificeSource: true,
        targetFilter: 'creature',
      })
    expect(activateLandAbility(
        seats, state, 1, parcel.id, damageAbilityIndex, creature.id,
    )).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: parcel.id }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: creature.id,
      damageMarked: 4,
    }))
  })

  it('sacrifices Heaped Harvest to gain 3 life', () => {
    const seats = [createSeat(1)]
    const state = createTurnState()
    const harvest = createArtifact(
      'heaped-harvest',
      'Heaped Harvest',
      'When this artifact enters and when you sacrifice it, you may search your library for a basic land card, reveal it, put it onto the battlefield tapped, then shuffle.\n{2}, {T}, Sacrifice this artifact: You gain 3 life.',
    )
    seats[0].battlefieldCards.push(harvest)
    seats[0].manaCounters.colorless = 2
    seats[0].lifeTotal = 37
    const forest = {
      id: 'forest',
      name: 'Forest',
      type_line: 'Basic Land — Forest',
      cmc: 0,
      isToken: false,
    }
    seats[0].mainDeck.push(forest)

    expect(getCardActivatedAbilityDefinition(harvest)?.activatedAbilities?.[0])
      .toMatchObject({
        kind: 'ruleSequence',
        manaCost: { generic: 2 },
        tapCost: true,
        sacrificeSource: true,
        instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 3 })],
      })
      const activation = activateLandAbility(seats, state, 1, harvest.id, 0)
      expect(activation.ok).toBe(true)
      expect(activation.queuedTriggerCount).toBe(1)
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: harvest.id }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveLandcycling(seats[0], forest.id, () => 0, false, state, seats)).toMatchObject({
      ok: true,
      found: true,
      destination: 'battlefieldTapped',
    })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(40)
  })

  it('exiles an optional graveyard target and draws with Jack-o-Lantern', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const lantern = createArtifact(
      'jack-o-lantern',
      "Jack-o'-Lantern",
      '{1}, {T}, Sacrifice this artifact: Exile up to one target card from a graveyard. Draw a card.\n{1}, Exile this card from your graveyard: Add one mana of any color.',
    )
    const target = { id: 'target-card', name: 'Target Card', type_line: 'Sorcery' }
    const drawn = { id: 'drawn-card', name: 'Drawn Card', type_line: 'Instant' }
    seats[0].battlefieldCards.push(lantern)
    seats[0].manaCounters.colorless = 1
    seats[0].mainDeck.push(drawn)
    seats[1].graveyardCards.push(target)
    seats[1].graveyardCount = 1
    const abilityIndex = (getCardActivatedAbilityDefinition(lantern)?.activatedAbilities ?? [])
      .findIndex((ability) => ability.optionalGraveyardTarget === true)

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(
      seats, state, 1, lantern.id, abilityIndex, undefined, undefined, undefined, undefined, target.id,
    )).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toEqual([])
    expect(seats[1].exileCards).toContainEqual(expect.objectContaining({ id: target.id }))
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: drawn.id }))
  })

  it('activates Jack-o-Lantern’s color mana ability from its graveyard', () => {
    const seats = [createSeat(1)]
    const state = createTurnState()
    const lantern = createArtifact(
      'jack-o-lantern',
      "Jack-o'-Lantern",
      '{1}, {T}, Sacrifice this artifact: Exile up to one target card from a graveyard. Draw a card.\n{1}, Exile this card from your graveyard: Add one mana of any color.',
    )
    seats[0].graveyardCards.push(lantern)
    seats[0].graveyardCount = 1
    seats[0].manaCounters.colorless = 1
    const abilityIndex = (getCardActivatedAbilityDefinition(lantern)?.activatedAbilities ?? [])
      .findIndex((ability) => ability.activationZone === 'graveyard')

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(
      seats,
      state,
      1,
      lantern.id,
      abilityIndex,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'green',
    )).toMatchObject({ ok: true })
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].graveyardCards).toEqual([])
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({ id: lantern.id }))
    expect(seats[0].manaCounters.green).toBe(1)
  })

  it('resolves Seer’s Lantern Scry 1 through the library choice flow', () => {
    const seats = [createSeat(1)]
    const state = createTurnState()
    const lantern = createArtifact(
      'seers-lantern',
      "Seer's Lantern",
      '{T}: Add {C}.\n{2}, {T}: Scry 1.',
    )
    const topCard = { id: 'top-card', name: 'Top Card', type_line: 'Sorcery' }
    const bottomCard = { id: 'bottom-card', name: 'Bottom Card', type_line: 'Creature' }
    seats[0].battlefieldCards.push(lantern)
    seats[0].mainDeck.push(bottomCard, topCard)
    seats[0].manaCounters.colorless = 2
    const scryAbilityIndex = (getCardActivatedAbilityDefinition(lantern)?.activatedAbilities ?? [])
      .findIndex((ability) => ability.instructions?.some((instruction) => programHasOp(instruction, 'inspectLibrary', (step) => step.mode === 'scry')))

    expect(scryAbilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(seats, state, 1, lantern.id, scryAbilityIndex).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].pendingInspection).toBe('scry')
    expect(resolveInspection(seats[0], ['bottom'], [0]).ok).toBe(true)
    expect(seats[0].mainDeck.map((card) => card.id)).toEqual([topCard.id, bottomCard.id])
  })

  it('sacrifices Fountainport Bell to draw a card', () => {
    const seats = [createSeat(1)]
    const state = createTurnState()
    const bell = createArtifact(
      'fountainport-bell',
      'Fountainport Bell',
      'When this artifact enters, you may search your library for a basic land card, reveal it, then shuffle and put that card on top.\n{1}, Sacrifice this artifact: Draw a card.',
    )
    const drawn = { id: 'drawn-card', name: 'Drawn Card', type_line: 'Instant' }
    seats[0].battlefieldCards.push(bell)
    seats[0].mainDeck.push(drawn)
    seats[0].manaCounters.colorless = 1
    const drawAbilityIndex = (getCardActivatedAbilityDefinition(bell)?.activatedAbilities ?? [])
      .findIndex((ability) =>
        ability.sacrificeSource === true
        && ability.instructions?.some((instruction) =>
          isDraw(instruction, 1)))

    expect(drawAbilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(seats, state, 1, bell.id, drawAbilityIndex).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: drawn.id }))
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: bell.id }))
  })

  it('resolves Thrór’s Map draw-then-discard activation', () => {
    const seats = [createSeat(1)]
    const state = createTurnState()
    const map = createArtifact(
      'thrors-map',
      "Thrór's Map",
      'When this artifact enters, search your library for a basic land card, reveal it, put it into your hand, then shuffle.\n{2}, {T}: Draw a card, then discard a card.',
    )
    const drawn = { id: 'drawn-card', name: 'Drawn Card', type_line: 'Instant' }
    seats[0].battlefieldCards.push(map)
    seats[0].mainDeck.push(drawn)
    seats[0].manaCounters.colorless = 2
    const abilityIndex = (getCardActivatedAbilityDefinition(map)?.activatedAbilities ?? [])
      .findIndex((ability) => ability.instructions?.some((instruction) =>
        JSON.stringify(instruction).includes('"op":"discard"')))

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(seats, state, 1, map.id, abilityIndex).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseOption', options: [expect.objectContaining({ value: drawn.id })] },
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: drawn.id }).ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: drawn.id }))
    expect(seats[0].handCards).toEqual([])
  })
})
