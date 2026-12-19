import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { asExecuted, compiled, legacy, onStack } from './support/compiled'
import {
  CHARACTERISTIC_LAYERS,
  activateLandAbility,
  activateKeywordAbility,
  applyReplacementEffects,
  castSpell,
  cycleCard,
  discardMadnessCard,
  deriveCardCharacteristics,
  expireEndOfTurnEffects,
  getBasicLandManaColor,
  getLandManaOptions,
  getLandRulesDefinition,
  performStateBasedActions,
  playBasicLand,
  putObjectOnStack,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  resolveMadness,
  resolveWardPayment,
  sanitizeRulesRuntimeState,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import {
  getCardLandRulesDefinition,
  getCardLandRulesDefinitions,
  getBattlefieldTriggeredAbilities,
  getCardHexproofFromQualities,
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
  getCardSpellSummary,
} from '../server/card-rules.mjs'
import {
  advanceCombatStep,
  beginTurn,
  declareBlocker,
  passPriority,
} from '../server/combat-rules.mjs'
import { moveCardToBattlefield, moveCardToHand } from '../server/table/card-movement.mjs'
import {
  matchesCyclingSearch,
  resolveInspection,
  resolveLandcycling,
} from '../server/table/library-actions.mjs'
import { hasCreatureSubtype, sharesCreatureType } from '../server/rules-characteristics.mjs'

function createSeats(): any {
  return [
    {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 40,
      mainDeck: [{ name: 'One' }, { name: 'Two' }],
      handCards: [],
      handCount: 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      battlefieldCards: [],
      graveyardCards: [],
      graveyardCount: 0,
    },
    {
      id: 2,
      resumeToken: 'two',
      lifeTotal: 40,
      mainDeck: [{ name: 'Three' }, { name: 'Four' }],
      handCards: [],
      handCount: 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      battlefieldCards: [],
      graveyardCards: [],
      graveyardCount: 0,
    },
  ]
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

function createRulesLandCard(
  id: string,
  name: string,
  typeLine: string,
  producedMana: string[],
  oracleText: string,
  keywords: string[] = [],
) {
  const card = {
    id,
    name,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    keywords,
    keywordCosts: {},
    produced_mana: producedMana,
    oracle_text: oracleText,
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

describe('rules interaction infrastructure (part 2)', () => {
  it('pays graveyard land costs and derives graveyard-count manland stats', () => {
    const seats = createSeats()
    const hostileDesert = createRulesLandCard(
      'hostile-desert',
      'Hostile Desert',
      'Land',
      ['C'],
      '{T}: Add {C}.\n{2}, Exile a land card from your graveyard: This land becomes a 3/4 Elemental creature until end of turn. It\'s still a land.',
    )
    const svogthos = createRulesLandCard(
      'svogthos',
      'Svogthos, the Restless Tomb',
      'Land',
      ['C'],
      '{T}: Add {C}.\n{3}{B}{G}: Until end of turn, this land becomes a black and green Plant Zombie creature with "This creature\'s power and toughness are each equal to the number of creature cards in your graveyard." It\'s still a land.',
    )
    const landToExile = { id: 'graveyard-land', type_line: 'Land — Forest' }
    seats[0].battlefieldCards.push(hostileDesert, svogthos)
    seats[0].graveyardCards.push(
      landToExile,
      { id: 'graveyard-creature-a', type_line: 'Creature — Bear' },
      { id: 'graveyard-creature-b', type_line: 'Artifact Creature — Golem' },
    )
    seats[0].manaCounters.colorless = 10
    seats[0].manaCounters.black = 10
    seats[0].manaCounters.green = 10
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, hostileDesert.id, 0, landToExile.id).ok).toBe(true)
    expect(seats[0].graveyardCards).not.toContainEqual(expect.objectContaining({ id: landToExile.id }))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(hostileDesert, state.continuousEffects, seats)).toMatchObject({
      power: 3,
      toughness: 4,
    })

    const svogthosActivation = activateLandAbility(seats, state, 1, svogthos.id)
    expect(svogthosActivation).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(svogthos, state.continuousEffects, seats)).toMatchObject({
      power: 2,
      toughness: 2,
      colors: ['black', 'green'],
    })
  })

  it('taps and freezes a creature dealt combat damage by an animated land', () => {
    const seats = createSeats()
    const bastion = createRulesLandCard(
      'frostwalk-bastion',
      'Frostwalk Bastion',
      'Land',
      ['C'],
      '{T}: Add {C}.\n{1}{S}: Until end of turn, this land becomes a 2/3 Construct artifact creature. It\'s still a land. ({S} can be paid with one mana from a snow source.)\nWhenever this land deals combat damage to a creature, tap that creature and it doesn\'t untap during its controller\'s next untap step.',
    )
    const creature: any = {
      id: 'damaged-creature',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '3',
      rotation: 0,
    }
    seats[0].battlefieldCards.push(bastion)
    seats[1].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 2
    seats[0].snowManaCounters = { colorless: 1 }
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, bastion.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const damageEvent = {
      type: 'damage-dealt',
      sourceCardId: bastion.id,
      targetCardId: creature.id,
      combatDamage: true,
      amount: 2,
    }
    expect(queueTriggeredAbilities(
      seats,
      state,
      [damageEvent],
      flatBattlefieldTriggers(seats, [damageEvent], state),
    )).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.rotation).toBe(90)
    expect(creature.doesNotUntapNextTurn).toBe(true)
  })

  it('copies a controlled creature with a turn-long legend-rule exception', () => {
    const seats = createSeats()
    const hall = createRulesLandCard(
      'hall-of-echoes',
      'Hall of Echoes',
      'Land',
      ['C'],
      '{T}: Add {C}.\n{5}: This land becomes a copy of target creature you control until end of turn. The "legend rule" doesn\'t apply to permanents you control this turn.',
    )
    const creature: any = {
      id: 'legendary-creature',
      name: 'Legendary Bear',
      type_line: 'Legendary Creature — Bear',
      power: '4',
      toughness: '4',
      keywords: ['Trample'],
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(hall, creature)
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()

    expect(hall.landRulesDefinition?.activatedAbilities).toMatchObject([{
      kind: 'ruleSequence',
      targetController: 'controller',
    }])
    expect(activateLandAbility(seats, state, 1, hall.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(hall, state.continuousEffects, seats)).toMatchObject({
      typeLine: 'Legendary Creature — Bear',
      power: 4,
      toughness: 4,
      keywords: ['Trample'],
    })
    expect(state.legendRuleExceptionControllerSeatIds).toContain(1)
  })

  it('queues and resolves supported attack triggers on animated land patterns', () => {
    const seats = createSeats()
    const fortress = createRulesLandCard(
      'restless-fortress',
      'Restless Fortress',
      'Land',
      ['W', 'B'],
      'This land enters tapped.\n{T}: Add {W} or {B}.\n{2}{W}{B}: This land becomes a 1/4 white and black Nightmare creature until end of turn. It\'s still a land.\nWhenever this land attacks, defending player loses 2 life and you gain 2 life.',
    )
    seats[0].battlefieldCards.push(fortress)
    const state = createTurnState()
    const attackEvent = {
      type: 'creature-attacks',
      cardId: fortress.id,
      seatId: 1,
      targetSeatId: 2,
    }

    expect(fortress.landRulesDefinition?.triggeredAbilities).toMatchObject([{
      eventType: 'creature-attacks',
      instructions: [
        legacy({ type: 'loseLife', targetSeatId: 'eventTargetSeat', amount: 2 }),
        compiled({ type: 'gainLife', seatId: 'controller', amount: 2 }),
      ],
    }])
    expect(queueTriggeredAbilities(
      seats,
      state,
      [attackEvent],
      flatBattlefieldTriggers(seats, [attackEvent], state),
    )).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(42)
    expect(seats[1].lifeTotal).toBe(38)
  })

  it('supports targeted land activations for Vehicles and attacking creature subtypes', () => {
    const seats = createSeats()
    const hangar = createRulesLandCard(
      'mech-hangar',
      'Mech Hangar',
      'Land',
      ['C'],
      '{T}: Add {C}.\n{3}, {T}: Target Vehicle becomes an artifact creature until end of turn.',
    )
    const vehicle: any = {
      id: 'vehicle',
      name: 'Test Vehicle',
      type_line: 'Artifact — Vehicle',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(hangar, vehicle)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    expect(hangar.landRulesDefinition?.activatedAbilities).toMatchObject([{
      kind: 'ruleSequence',
      manaCost: { generic: 3 },
      tapCost: true,
      targetFilter: 'vehicle',
    }])
    expect(activateLandAbility(seats, state, 1, hangar.id, 0, vehicle.id).ok).toBe(true)
    expect(vehicle.rotation).toBeUndefined()
    expect(hangar.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(vehicle, state.continuousEffects, seats).typeLine)
      .toBe('Artifact Creature — Vehicle')

    const foundry = createRulesLandCard(
      'mishras-foundry',
      "Mishra's Foundry",
      'Land',
      ['C'],
      '{T}: Add {C}.\n{1}, {T}: Target attacking Assembly-Worker gets +2/+2 until end of turn.',
    )
    const worker = {
      id: 'worker',
      name: 'Assembly-Worker',
      type_line: 'Artifact Creature — Assembly-Worker',
      power: '2',
      toughness: '2',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(foundry, worker)
    seats[0].manaCounters.colorless = 1
    state.attackers = [{ cardId: worker.id, targetSeatId: 2 }]
    expect(foundry.landRulesDefinition?.activatedAbilities).toMatchObject([{
      kind: 'ruleSequence',
      targetFilter: 'creature',
      targetSubtype: 'Assembly-Worker',
      targetMustBeAttacking: true,
    }])
    expect(activateLandAbility(seats, state, 1, foundry.id, 0, worker.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(worker, state.continuousEffects, seats)).toMatchObject({
      power: 4,
      toughness: 4,
    })
  })

  it('copies a targeted land with a permanent land-copy activation', () => {
    const seats = createSeats()
    const stage = createRulesLandCard(
      'thespians-stage',
      "Thespian's Stage",
      'Land',
      ['C'],
      '{T}: Add {C}.\n{2}, {T}: This land becomes a copy of target land, except it has this ability.',
    )
    const forest = createRulesLandCard(
      'forest',
      'Forest',
      'Basic Land — Forest',
      ['G'],
      '({T}: Add {G}.)',
    )
    seats[0].battlefieldCards.push(stage, forest)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(stage.landRulesDefinition?.activatedAbilities).toMatchObject([{
      kind: 'ruleSequence',
      manaCost: { generic: 2 },
      tapCost: true,
      targetFilter: 'land',
    }])
    expect(activateLandAbility(seats, state, 1, stage.id, 0, forest.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(stage.name).toBe('Forest')
    expect(stage.type_line).toBe('Basic Land — Forest')
    expect(stage.landRulesDefinition?.activatedAbilities).toContainEqual(
      expect.objectContaining({ kind: 'ruleSequence', targetFilter: 'land' }),
    )
  })

  it('copies a nontoken artifact with matching mana value and loses its own abilities', () => {
    const seats = createSeats()
    const gardens = createRulesLandCard(
      'mycosynth-gardens',
      'The Mycosynth Gardens',
      'Land — Sphere',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      '{T}: Add {C}.\n'
        + '{1}, {T}: Add one mana of any color.\n'
        + '{X}, {T}: This land becomes a copy of target nontoken artifact you control with mana value X.',
    )
    const artifact = {
      id: 'mycosynth-target',
      name: 'Test Mana Artifact',
      type_line: 'Artifact',
      mana_cost: '{2}',
      cmc: 2,
      colors: [],
      keywords: ['Vigilance'],
      keywordValues: {},
      keywordCosts: {},
      produced_mana: ['C'],
      oracle_text: '{T}: Add {C}{C}.',
      rotation: 0,
      isToken: false,
      ownerSeatId: 1,
    }
    const invalidManaValue = { ...artifact, id: 'mycosynth-wrong-value', cmc: 3 }
    const token = { ...artifact, id: 'mycosynth-token', isToken: true }
    const opponentArtifact = { ...artifact, id: 'mycosynth-opponent', ownerSeatId: 2 }
    const nonArtifact = { ...artifact, id: 'mycosynth-enchantment', type_line: 'Enchantment' }
    seats[0].battlefieldCards.push(gardens, artifact, invalidManaValue, token, nonArtifact)
    seats[1].battlefieldCards.push(opponentArtifact)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(gardens.landRulesDefinition?.manaProductions).toEqual([
      ['C'], ['W'], ['U'], ['B'], ['R'], ['G'],
    ])
    expect(gardens.landRulesDefinition?.manaProductionCosts).toEqual([
      null,
      { generic: 1 },
      { generic: 1 },
      { generic: 1 },
      { generic: 1 },
      { generic: 1 },
    ])
    expect(gardens.landRulesDefinition?.activatedAbilities).toMatchObject([{
      kind: 'ruleSequence',
      manaCost: { generic: 0 },
      manaCostX: true,
      tapCost: true,
      targetFilter: 'permanent',
      targetController: 'controller',
      targetArtifact: true,
      targetNonToken: true,
      targetManaValueEqualsX: true,
    }])

    for (const invalidTarget of [invalidManaValue, token, opponentArtifact, nonArtifact]) {
      expect(activateLandAbility(
        seats,
        state,
        1,
        gardens.id,
        0,
        invalidTarget.id,
        2,
      ).ok).toBe(false)
    }
    expect(gardens.rotation).toBe(0)
    expect(seats[0].manaCounters.colorless).toBe(2)

    expect(activateLandAbility(
      seats,
      state,
      1,
      gardens.id,
      0,
      artifact.id,
      2,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(gardens).toMatchObject({
      name: 'Test Mana Artifact',
      type_line: 'Artifact',
      mana_cost: '{2}',
      cmc: 2,
      oracle_text: '{T}: Add {C}{C}.',
      keywords: ['Vigilance'],
      rotation: 90,
    })
    expect(gardens.landRulesDefinition).toBeUndefined()
    expect(seats[0].manaCounters.colorless).toBe(0)
  })

  it('rechecks an artifact copy target after its controller changes', () => {
    const seats = createSeats()
    const gardens = createRulesLandCard(
      'mycosynth-gardens-control-check',
      'The Mycosynth Gardens',
      'Land — Sphere',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      '{T}: Add {C}.\n'
        + '{1}, {T}: Add one mana of any color.\n'
        + '{X}, {T}: This land becomes a copy of target nontoken artifact you control with mana value X.',
    )
    const artifact = {
      id: 'mycosynth-control-check-target',
      name: 'Test Artifact',
      type_line: 'Artifact',
      mana_cost: '{2}',
      cmc: 2,
      colors: [],
      keywords: [],
      oracle_text: 'Indestructible',
      ownerSeatId: 1,
      isToken: false,
    }
    seats[0].battlefieldCards.push(gardens, artifact)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(activateLandAbility(
      seats,
      state,
      1,
      gardens.id,
      0,
      artifact.id,
      2,
    ).ok).toBe(true)
    artifact.ownerSeatId = 2
    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(artifact), 1)
    seats[1].battlefieldCards.push(artifact)

    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(gardens.name).toBe('The Mycosynth Gardens')
    expect(gardens.type_line).toBe('Land — Sphere')
  })

  it('can copy an artifact land without retaining The Mycosynth Gardens ability', () => {
    const seats = createSeats()
    const gardens = createRulesLandCard(
      'mycosynth-gardens-artifact-land',
      'The Mycosynth Gardens',
      'Land — Sphere',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      '{T}: Add {C}.\n'
        + '{1}, {T}: Add one mana of any color.\n'
        + '{X}, {T}: This land becomes a copy of target nontoken artifact you control with mana value X.',
    )
    const artifactLand = createRulesLandCard(
      'mycosynth-artifact-land-target',
      'Test Artifact Land',
      'Artifact Land',
      ['C'],
      '{T}: Add {C}.',
    )
    seats[0].battlefieldCards.push(gardens, artifactLand)
    const state = createTurnState()

    expect(activateLandAbility(
      seats,
      state,
      1,
      gardens.id,
      0,
      artifactLand.id,
      0,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(gardens.name).toBe('Test Artifact Land')
    expect(gardens.type_line).toBe('Artifact Land')
    expect(gardens.landRulesDefinition?.activatedAbilities ?? [])
      .not.toContainEqual(expect.objectContaining({ kind: 'copyTargetArtifact' }))
  })

  it('creates a Littjara Mirrorlake creature copy with only its specified extra counter', () => {
    const seats = createSeats()
    const lake = createRulesLandCard(
      'littjara-mirrorlake',
      'Littjara Mirrorlake',
      'Land',
      ['U'],
      'This land enters tapped.\n'
        + '{T}: Add {U}.\n'
        + '{2}{G}{G}{U}, {T}, Sacrifice this land: Create a token that\'s a copy of target creature you control, except it enters with an additional +1/+1 counter on it. Activate only as a sorcery.',
    )
    const creature: any = {
      id: 'littjara-copy-target',
      name: 'Test Elf',
      type_line: 'Creature — Elf',
      power: '3',
      toughness: '4',
      colors: ['G'],
      keywords: ['Reach'],
      plusOneCounters: 3,
      damageMarked: 2,
      rotation: 90,
      attachedToCardId: 'some-aura',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(lake, creature)
    Object.assign(seats[0].manaCounters, { green: 2, blue: 1, colorless: 2 })
    const state = createTurnState()
    const abilityIndex = lake.landRulesDefinition?.activatedAbilities
      .findIndex((ability) => ability.instructions?.some((inst) =>
        inst.program?.some((step: { op?: string }) => step.op === 'createTokenCopy'))) ?? -1
    const opponentCreature = { ...creature, id: 'littjara-opponent-creature', ownerSeatId: 2 }
    seats[1].battlefieldCards.push(opponentCreature)

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(lake.landRulesDefinition?.activatedAbilities[abilityIndex]).toMatchObject({
      kind: 'ruleSequence',
      manaCost: { generic: 2, green: 2, blue: 1 },
      tapCost: true,
      sacrificeSource: true,
      targetFilter: 'creature',
      targetController: 'controller',
      sorcerySpeed: true,
    })
    state.step = 'endStep'
    expect(activateLandAbility(seats, state, 1, lake.id, abilityIndex, creature.id).ok).toBe(false)
    state.step = 'precombatMain'
    expect(activateLandAbility(seats, state, 1, lake.id, abilityIndex, opponentCreature.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, lake.id, abilityIndex, creature.id).ok).toBe(true)
    expect(seats[0].manaCounters).toMatchObject({ green: 0, blue: 0, colorless: 0 })
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: lake.id }))
    const resolution = resolveTopOfStack(seats, state)
    expect(resolution.ok).toBe(true)

    const copy = seats[0].battlefieldCards.find((permanent) =>
      permanent.isToken === true && permanent.name === creature.name)
    expect(copy).toMatchObject({
      type_line: creature.type_line,
      power: creature.power,
      toughness: creature.toughness,
      colors: creature.colors,
      keywords: creature.keywords,
      plusOneCounters: 1,
      rotation: 0,
      isToken: true,
    })
    expect(copy).not.toHaveProperty('damageMarked')
    expect(copy).not.toHaveProperty('attachedToCardId')
    expect(resolution.events).toContainEqual(expect.objectContaining({
      type: 'counter-added',
      cardId: copy?.id,
      counterType: '+1/+1',
      amount: 1,
    }))
  })

  it('creates an ordinary Mirrorpool creature copy without copying counters or transient state', () => {
    const seats = createSeats()
    const mirrorpool = createRulesLandCard(
      'mirrorpool-creature-copy',
      'Mirrorpool',
      'Land',
      ['C'],
      'This land enters tapped.\n'
        + '{T}: Add {C}.\n'
        + '{2}{C}, {T}, Sacrifice this land: Copy target instant or sorcery spell you control. You may choose new targets for the copy.\n'
        + '{4}{C}, {T}, Sacrifice this land: Create a token that\'s a copy of target creature you control.',
    )
    const creature: any = {
      id: 'mirrorpool-creature-target',
      name: 'Test Drake',
      type_line: 'Creature — Drake',
      power: '2',
      toughness: '3',
      colors: ['U'],
      keywords: ['Flying'],
      plusOneCounters: 2,
      counters: { shield: 1 },
      damageMarked: 1,
      rotation: 90,
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(mirrorpool, creature)
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()
    state.activeSeatId = 2
    state.step = 'upkeep'
    const abilityIndex = mirrorpool.landRulesDefinition?.activatedAbilities
      .findIndex((ability) => ability.instructions?.some((inst) =>
        inst.program?.some((step: { op?: string }) => step.op === 'createTokenCopy'))) ?? -1

    expect(mirrorpool.landRulesDefinition?.activatedAbilities[abilityIndex])
      .toMatchObject({ kind: 'ruleSequence', manaCost: { generic: 4, colorless: 1 } })
    expect(mirrorpool.landRulesDefinition?.activatedAbilities[abilityIndex]?.sorcerySpeed).toBeUndefined()
    expect(activateLandAbility(seats, state, 1, mirrorpool.id, abilityIndex, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const copy = seats[0].battlefieldCards.find((permanent) =>
      permanent.isToken === true && permanent.name === creature.name)
    expect(copy).toMatchObject({ isToken: true, rotation: 0, type_line: creature.type_line })
    expect(copy).not.toHaveProperty('plusOneCounters')
    expect(copy).not.toHaveProperty('counters')
    expect(copy).not.toHaveProperty('damageMarked')
  })

  it('copies a controlled Mirrorpool instant and supports choosing new targets', () => {
    const seats = createSeats()
    const mirrorpool = createRulesLandCard(
      'mirrorpool-spell-copy',
      'Mirrorpool',
      'Land',
      ['C'],
      'This land enters tapped.\n'
        + '{T}: Add {C}.\n'
        + '{2}{C}, {T}, Sacrifice this land: Copy target instant or sorcery spell you control. You may choose new targets for the copy.\n'
        + '{4}{C}, {T}, Sacrifice this land: Create a token that\'s a copy of target creature you control.',
    )
    const firstCreature = {
      id: 'mirrorpool-first-creature',
      name: 'First Creature',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '2',
      colors: ['G'],
      keywords: [],
      ownerSeatId: 1,
    }
    const secondCreature = {
      ...firstCreature,
      id: 'mirrorpool-second-creature',
      name: 'Second Creature',
    }
    seats[0].battlefieldCards.push(mirrorpool, firstCreature, secondCreature)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()
    state.activeSeatId = 2
    state.step = 'upkeep'
    const spell = {
      id: 'mirrorpool-target-spell',
      kind: 'spell' as const,
      controllerSeatId: 1,
      ownerSeatId: 1,
      sourceCardId: 'mirrorpool-target-card',
      label: 'Test Bolt',
      targets: [{ cardId: firstCreature.id, requireCreature: true }],
      instructions: [onStack({ type: 'dealDamage', targetCardId: 'targetCard', amount: 2 },
        { targetCardId: firstCreature.id })],
      cardSnapshot: {
        id: 'mirrorpool-target-card',
        name: 'Test Bolt',
        type_line: 'Instant',
        oracle_text: 'Test Bolt deals 2 damage to target creature.',
        colors: ['R'],
        keywords: [],
      },
    }
    state.stack.push(spell)
    const opponentSpell = {
      ...spell,
      id: 'mirrorpool-opponent-spell',
      controllerSeatId: 2,
      ownerSeatId: 2,
    }
    state.stack.push(opponentSpell)
    const abilityIndex = mirrorpool.landRulesDefinition?.activatedAbilities
      .findIndex((ability) => ability.instructions?.some((inst) =>
        inst.program?.some((step: { op?: string }) => step.op === 'copyStackObject'))) ?? -1
    const activateCopy = (targetStackObjectId: string) => activateLandAbility(
      seats,
      state,
      1,
      mirrorpool.id,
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
      targetStackObjectId,
    )

    expect(mirrorpool.landRulesDefinition?.activatedAbilities[abilityIndex]).toMatchObject({
      kind: 'ruleSequence',
      targetKind: 'stackObject',
      targetStackFilter: 'instantSorcery',
      manaCost: { generic: 2, colorless: 1 },
    })
    expect(activateCopy(opponentSpell.id)).toMatchObject({
      ok: false,
      error: 'Choose an instant or sorcery spell you control.',
    })
    state.stack.splice(state.stack.indexOf(opponentSpell), 1)
    expect(activateCopy(spell.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const spellCopy = state.stack.find((stackObject) =>
      stackObject.spellCopy === true && stackObject.label === 'Test Bolt copy')
    expect(spellCopy).toMatchObject({
      copyTargetSelectionPending: true,
      targets: [{ cardId: firstCreature.id, requireCreature: true }],
    })
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      waitingForChoice: true,
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: secondCreature.id }).ok).toBe(true)
    expect(spellCopy?.targets).toEqual([{ cardId: secondCreature.id, requireCreature: true }])
    expect(spellCopy?.instructions).toContainEqual(legacy({
      type: 'dealDamage',
      targetCardId: secondCreature.id,
    }))
  })

  it('does not copy a Mirrorpool target that leaves the stack before resolution', () => {
    const seats = createSeats()
    const mirrorpool = createRulesLandCard(
      'mirrorpool-illegal-target',
      'Mirrorpool',
      'Land',
      ['C'],
      '{T}: Add {C}.\n'
        + '{2}{C}, {T}, Sacrifice this land: Copy target instant or sorcery spell you control. You may choose new targets for the copy.',
    )
    seats[0].battlefieldCards.push(mirrorpool)
    seats[0].manaCounters.colorless = 3
    const spell = {
      id: 'mirrorpool-leaves-stack-spell',
      kind: 'spell' as const,
      controllerSeatId: 1,
      ownerSeatId: 1,
      sourceCardId: 'leaving-spell-card',
      label: 'Test Instant',
      targets: [],
      instructions: [compiled({ type: 'gainLife' as const, seatId: 1, amount: 1 })],
      cardSnapshot: {
        id: 'leaving-spell-card',
        name: 'Test Instant',
        type_line: 'Instant',
        colors: ['W'],
        keywords: [],
      },
    }
    const state = createTurnState()
    state.stack.push(spell)
    const abilityIndex = mirrorpool.landRulesDefinition?.activatedAbilities
      .findIndex((ability) => ability.instructions?.some((inst) =>
        inst.program?.some((step: { op?: string }) => step.op === 'copyStackObject'))) ?? -1
    const activation = activateLandAbility(
      seats,
      state,
      1,
      mirrorpool.id,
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
      spell.id,
    )
    expect(activation.ok).toBe(true)
    state.stack.splice(state.stack.indexOf(spell), 1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
  })

  it('supports life-paid fetchlands that find a land with either listed basic subtype', () => {
    const seats = createSeats()
    const fetchLand = createRulesLandCard(
      'arid-mesa',
      'Arid Mesa',
      'Land',
      ['C'],
      '{T}: Add {C}.\n{T}, Pay 1 life, Sacrifice Arid Mesa: Search your library for a Plains or Mountain card, put it onto the battlefield, then shuffle.',
    )
    const fetchedLand = {
      id: 'plateau',
      name: 'Plateau',
      type_line: 'Land — Mountain Plains',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(fetchLand)
    seats[0].mainDeck = [
      { id: 'forest', name: 'Forest', type_line: 'Basic Land — Forest' },
      fetchedLand,
    ]
    const state = createTurnState()

    expect(fetchLand.landRulesDefinition).toMatchObject({
      activatedAbilities: [{
        kind: 'ruleSequence',
        lifeCost: 1,
        instructions: [expect.objectContaining({
          searchKind: 'land-subtypes',
          searchValue: 'Plains|Mountain',
          searchLabel: 'Plains or Mountain',
          destination: 'battlefield',
        })],
      }],
    })
    expect(activateLandAbility(seats, state, 1, fetchLand.id)).toMatchObject({
      ok: true,
      lifePaid: 1,
    })
    expect(seats[0].lifeTotal).toBe(39)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toContain(fetchedLand.id)
    expect(resolveLandcycling(seats[0], fetchedLand.id).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: fetchedLand.id,
      rotation: 0,
    }))
    const scaldingTarn = createRulesLandCard(
      'scalding-tarn',
      'Scalding Tarn',
      'Land',
      [],
      '{T}, Pay 1 life, Sacrifice Scalding Tarn: Search your library for an Island or Mountain card, put it onto the battlefield, then shuffle.',
    )
    expect(scaldingTarn.landRulesDefinition).toMatchObject({
      activatedAbilities: [{
        kind: 'ruleSequence',
        instructions: [expect.objectContaining({
          searchValue: 'Island|Mountain',
          destination: 'battlefield',
        })],
      }],
    })
    const nayaPanorama = createRulesLandCard(
      'naya-panorama',
      'Naya Panorama',
      'Land',
      [],
      '{1}, {T}, Sacrifice this land: Search your library for a basic Mountain, Forest, or Plains card, put it onto the battlefield tapped, then shuffle.',
    )
    expect(nayaPanorama.landRulesDefinition).toMatchObject({
      activatedAbilities: [{
        kind: 'ruleSequence',
        manaCost: { generic: 1 },
        instructions: [expect.objectContaining({
          searchKind: 'basic-land-subtypes',
          searchValue: 'Mountain|Forest|Plains',
          destination: 'battlefieldTapped',
        })],
      }],
    })
  })

  it('searches for both specified land subtypes sequentially', () => {
    const seats = createSeats()
    const verge = createRulesLandCard(
      'krosan-verge',
      'Krosan Verge',
      'Land',
      ['C'],
      'This land enters tapped.\n{T}: Add {C}.\n{2}, {T}, Sacrifice this land: Search your library for a Forest card and a Plains card, put them onto the battlefield tapped, then shuffle.',
    )
    const forest = { id: 'search-forest', name: 'Forest', type_line: 'Basic Land — Forest' }
    const plains = { id: 'search-plains', name: 'Plains', type_line: 'Basic Land — Plains' }
    seats[0].battlefieldCards.push(verge)
    seats[0].mainDeck = [forest, plains]
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(verge.landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence',
      instructions: [expect.objectContaining({
        searchCount: 2,
        searchSteps: [
          expect.objectContaining({ searchKind: 'land-subtypes', searchValue: 'Forest' }),
          expect.objectContaining({ searchKind: 'land-subtypes', searchValue: 'Plains' }),
        ],
      })],
    })
    expect(activateLandAbility(seats, state, 1, verge.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toContain(forest.id)
    expect(resolveLandcycling(seats[0], forest.id)).toMatchObject({ ok: true, moreChoices: true })
    expect(seats[0].pendingLandcycling?.candidateCardIds).toEqual([plains.id])
    expect(resolveLandcycling(seats[0], plains.id)).toMatchObject({ ok: true, found: true })
    expect(seats[0].battlefieldCards).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: forest.id, rotation: 90 }),
      expect.objectContaining({ id: plains.id, rotation: 90 }),
    ]))
  })

  it('lets Urza’s Cave search for any land card', () => {
    const seats = createSeats()
    const cave = createRulesLandCard(
      'urzas-cave',
      "Urza's Cave",
      "Land — Urza's Cave",
      ['C'],
      '{T}: Add {C}.\n{3}, {T}, Sacrifice this land: Search your library for a land card, put it onto the battlefield tapped, then shuffle.',
    )
    const searchedLand = { id: 'searched-land', name: 'Cavernous Land', type_line: 'Land' }
    seats[0].battlefieldCards.push(cave)
    seats[0].mainDeck = [searchedLand]
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    expect(cave.landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence',
      instructions: [expect.objectContaining({
        searchKind: 'card-type',
        searchValue: 'Land',
        destination: 'battlefieldTapped',
      })],
    })
    expect(activateLandAbility(seats, state, 1, cave.id).ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: cave.id }))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toEqual([searchedLand.id])
    expect(resolveLandcycling(seats[0], searchedLand.id)).toMatchObject({ ok: true, found: true })
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: searchedLand.id,
      rotation: 90,
    }))
  })

  it('destroys an opposing nonbasic land with Demolition Field and offers its controller a basic-land search', () => {
    const seats = createSeats()
    const field = createRulesLandCard(
      'demolition-field',
      'Demolition Field',
      'Land',
      ['C'],
      '{T}: Add {C}.\n{2}, {T}, Sacrifice this land: Destroy target nonbasic land an opponent controls. That land\'s controller may search their library for a basic land card, put it onto the battlefield, then shuffle. You may search your library for a basic land card, put it onto the battlefield, then shuffle.',
    )
    const basicTarget = { id: 'opponent-basic', name: 'Island', type_line: 'Basic Land — Island' }
    const nonbasicTarget = { id: 'opponent-nonbasic', name: 'Gate', type_line: 'Land — Gate' }
    const fetchedBasic = { id: 'opponent-forest', name: 'Forest', type_line: 'Basic Land — Forest' }
    const controllerBasic = { id: 'controller-forest', name: 'Forest', type_line: 'Basic Land — Forest' }
    seats[0].battlefieldCards.push(field)
    seats[1].battlefieldCards.push(basicTarget, nonbasicTarget)
    seats[0].manaCounters.colorless = 2
    seats[0].mainDeck = [controllerBasic]
    seats[1].mainDeck = [fetchedBasic]
    const state = createTurnState()

    expect(field.landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence',
      manaCost: { generic: 2 },
      tapCost: true,
      sacrificeSource: true,
      targetFilter: 'nonbasic-land',
      targetController: 'opponent',
    })
    expect(activateLandAbility(seats, state, 1, field.id, 0, basicTarget.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, field.id, 0, nonbasicTarget.id).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: field.id }))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: nonbasicTarget.id }))
    expect(seats[1].pendingLandcycling).toMatchObject({
      optionalSearch: true,
      searchKind: 'basic-land',
      candidateCardIds: [fetchedBasic.id],
    })
    expect(resolveLandcycling(seats[1], fetchedBasic.id, Math.random, false, state, seats).found).toBe(true)
    expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({
      id: fetchedBasic.id,
      rotation: 0,
    }))
    expect(seats[0].pendingLandcycling).toMatchObject({
      optionalSearch: true,
      searchKind: 'basic-land',
      candidateCardIds: [controllerBasic.id],
    })
    expect(resolveLandcycling(seats[0], controllerBasic.id, Math.random, false, state, seats)).toMatchObject({
      ok: true,
      found: true,
    })
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: controllerBasic.id,
      rotation: 0,
    }))
  })

  it('continues Demolition Field’s optional search sequence when the destroyed land’s controller declines', () => {
    const seats = createSeats()
    const field = createRulesLandCard(
      'demolition-field-decline',
      'Demolition Field',
      'Land',
      ['C'],
      '{T}: Add {C}.\n{2}, {T}, Sacrifice this land: Destroy target nonbasic land an opponent controls. That land\'s controller may search their library for a basic land card, put it onto the battlefield, then shuffle. You may search your library for a basic land card, put it onto the battlefield, then shuffle.',
    )
    const target = { id: 'decline-target', name: 'Gate', type_line: 'Land — Gate' }
    const sourceBasic = { id: 'decline-source-basic', name: 'Forest', type_line: 'Basic Land — Forest' }
    seats[0].battlefieldCards.push(field)
    seats[0].manaCounters.colorless = 2
    seats[0].mainDeck = [sourceBasic]
    seats[1].battlefieldCards.push(target)
    seats[1].mainDeck = [{ id: 'opponent-basic', name: 'Island', type_line: 'Basic Land — Island' }]
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, field.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveLandcycling(seats[1], null, Math.random, true, state, seats)).toMatchObject({
      ok: true,
      declined: true,
    })
    expect(seats[0].pendingLandcycling).toMatchObject({
      sourceCardName: 'Demolition Field',
      optionalSearch: true,
      candidateCardIds: [sourceBasic.id],
    })
  })

  it('pays Elven Passage life, searches tapped, and uses behold to untap the land', () => {
    const seats = createSeats()
    const passage = createRulesLandCard(
      'elven-passage',
      'Elven Passage',
      'Land',
      [],
      '{T}, Pay 1 life, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle. You may behold an Elf. If you do, untap that land. (To behold an Elf, choose an Elf you control or reveal an Elf card from your hand.)',
    )
    const forest = { id: 'passage-forest', name: 'Forest', type_line: 'Basic Land — Forest' }
    const elf = { id: 'passage-elf', name: 'Elvish Mystic', type_line: 'Creature — Elf Druid' }
    seats[0].battlefieldCards.push(passage)
    seats[0].mainDeck = [forest]
    seats[0].battlefieldCards.push(elf)
    const state = createTurnState()

    expect(passage.landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence',
      lifeCost: 1,
      tapCost: true,
      sacrificeSource: true,
      instructions: [expect.objectContaining({
        optionalBeholdSubtype: 'Elf',
        destination: 'battlefieldTapped',
      })],
    })
    expect(activateLandAbility(seats, state, 1, passage.id).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(39)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: passage.id }))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveLandcycling(seats[0], forest.id, Math.random, false, state)).toMatchObject({
      found: true,
      moreChoices: true,
    })
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: forest.id,
      rotation: 90,
    }))
    expect(seats[0].pendingLandcycling).toMatchObject({
      choiceKind: 'behold',
      candidateCardIds: [elf.id],
    })
    expect(resolveLandcycling(seats[0], elf.id, Math.random, false, state)).toMatchObject({
      ok: true,
      beholded: true,
      controlledCardName: 'Elvish Mystic',
    })
    expect(seats[0].battlefieldCards).toContainEqual(elf)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: forest.id,
      rotation: 0,
    }))
  })

  it('allows the Elven Passage behold choice to reveal an Elf from hand', () => {
    const seats = createSeats()
    const forest = { id: 'hand-behold-forest', name: 'Forest', type_line: 'Basic Land — Forest', rotation: 90 }
    const elf = { id: 'hand-behold-elf', name: 'Elvish Mystic', type_line: 'Creature — Elf Druid' }
    seats[0].battlefieldCards.push(forest)
    seats[0].handCards.push(elf)
    seats[0].pendingLandcycling = {
      landType: 'Elf',
      keyword: 'land ability',
      sourceCardName: 'Elven Passage',
      choiceKind: 'behold',
      optionalBeholdSubtype: 'Elf',
      beholdLandCardId: forest.id,
      candidateCardIds: [elf.id],
    }

    expect(resolveLandcycling(seats[0], elf.id)).toMatchObject({
      ok: true,
      beholded: true,
      revealedCardName: 'Elvish Mystic',
    })
    expect(seats[0].handCards).toContainEqual(elf)
    expect(forest.rotation).toBe(0)
  })

  it('returns Maze’s End as a cost, searches for an untapped Gate, and wins with ten distinct Gates', () => {
    const seats = createSeats()
    const maze = createRulesLandCard(
      'mazes-end',
      "Maze's End",
      'Land — Gate',
      ['C'],
      'This land enters tapped.\n{T}: Add {C}.\n{3}, {T}, Return this land to its owner\'s hand: Search your library for a Gate card, put it onto the battlefield, then shuffle. If you control ten or more Gates with different names, you win the game.',
    )
    const gates = Array.from({ length: 9 }, (_, index) => ({
      id: `maze-gate-${index}`,
      name: `Gate ${index}`,
      type_line: 'Land — Gate',
    }))
    const tenthGate = { id: 'maze-tenth-gate', name: 'Tenth Gate', type_line: 'Land — Gate' }
    seats[0].battlefieldCards.push(maze, ...gates)
    seats[0].manaCounters.colorless = 3
    seats[0].mainDeck = [tenthGate]
    const state = createTurnState()

    expect(maze.landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence',
      manaCost: { generic: 3 },
      tapCost: true,
      returnSourceToHand: true,
      instructions: [expect.objectContaining({
        searchKind: 'land-subtypes',
        searchValue: 'Gate',
        destination: 'battlefield',
        winIfTenDifferentGates: true,
      })],
    })
    expect(activateLandAbility(seats, state, 1, maze.id).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: maze.id }))
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: maze.id }))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toEqual([tenthGate.id])
    expect(matchesCyclingSearch(tenthGate, 'land-subtypes', 'Gate')).toBe(true)
    expect(resolveLandcycling(seats[0], tenthGate.id, Math.random, false, state)).toMatchObject({
      found: true,
      wonGame: true,
    })
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: tenthGate.id,
      rotation: 0,
    }))
    expect(state).toMatchObject({ gameOver: true, winnerSeatId: 1 })
  })

  it('pays Thawing Glaciers mana, searches tapped, and returns it at cleanup', () => {
    const seats = createSeats()
    const glaciers: any = createRulesLandCard(
      'thawing-glaciers',
      'Thawing Glaciers',
      'Land',
      [],
      'This land enters tapped.\n{1}, {T}: Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle. Return this land to its owner\'s hand at the beginning of the next cleanup step.',
    )
    glaciers.ownerSeatId = 2
    const forest = { id: 'glaciers-forest', name: 'Forest', type_line: 'Basic Land — Forest' }
    seats[0].battlefieldCards.push(glaciers)
    seats[0].mainDeck = [forest]
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(glaciers.landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence',
      manaCost: { generic: 1 },
      tapCost: true,
      sacrificeSource: false,
      instructions: [expect.objectContaining({
        returnAtCleanup: true,
        destination: 'battlefieldTapped',
      })],
    })
    expect(activateLandAbility(seats, state, 1, glaciers.id).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(glaciers.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveLandcycling(seats[0], forest.id, Math.random, false, state).found).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: forest.id,
      rotation: 90,
    }))
    expect(glaciers.returnToOwnerAtNextCleanup).toBe(true)

    state.step = 'endStep'
    state.prioritySeatId = 1
    const firstPass = passPriority(seats, state, 1)
    const cleanup = passPriority(seats, firstPass.turnState, 2)
    expect(cleanup.turnState.step).toBe('cleanup')
    expect(seats[1].handCards).toContainEqual(expect.objectContaining({ id: glaciers.id }))
    expect(seats[1].handCount).toBe(seats[1].handCards.length)
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: glaciers.id }))
    expect(seats[0].battlefieldCount).toBe(seats[0].battlefieldCards.length)
  })

  it('sacrifices an entering Hideout before its land-search trigger resolves', () => {
    const seats = createSeats()
    const hideout = createRulesLandCard(
      'brokers-hideout',
      "Brokers' Hideout",
      'Land',
      [],
      'When this land enters, sacrifice it. When you do, search your library for a basic Forest, Plains, or Island card, put it onto the battlefield tapped, then shuffle and you gain 1 life.',
    )
    const forest = { id: 'hideout-forest', name: 'Forest', type_line: 'Basic Land — Forest' }
    seats[0].battlefieldCards.push(hideout)
    seats[0].mainDeck = [forest]
    const state = createTurnState()
    const enters = [{ type: 'permanent-entered', cardId: hideout.id, seatId: 1 }]

    expect(hideout.landRulesDefinition?.triggeredAbility?.instructions).toEqual([{ type: 'effectProgram', program: [{ op: 'sacrifice', objects: { source: true }, landSearchTrigger: true }] }])
    queueTriggeredAbilities(seats, state, enters, flatBattlefieldTriggers(seats, enters, state))
    expect(state.stack).toHaveLength(1)
    expect(state.stack[0].instructions).toEqual([{ type: 'effectProgram', program: [{ op: 'sacrifice', objects: { source: true }, landSearchTrigger: true }] }])
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: hideout.id }))
    expect(state.stack).toHaveLength(1)
    expect(state.stack[0].instructions[0]).toMatchObject(legacy({
      type: 'searchLibraryForCard',
      searchKind: 'basic-land-subtypes',
      searchValue: 'Forest|Plains|Island',
      destination: 'battlefieldTapped',
    }))

    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toEqual([forest.id])
    expect(resolveLandcycling(seats[0], forest.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: forest.id,
      rotation: 90,
    }))
  })

  it('searches for a Plains when Flagstones of Trokair goes to the graveyard', () => {
    const seats = createSeats()
    const flagstones = createRulesLandCard(
      'flagstones',
      'Flagstones of Trokair',
      'Legendary Land',
      ['W'],
      '{T}: Add {W}.\nWhen this land is put into a graveyard from the battlefield, you may search your library for a Plains card, put it onto the battlefield tapped, then shuffle.',
    )
    const plains = { id: 'flagstones-plains', name: 'Plains', type_line: 'Basic Land — Plains' }
    seats[0].mainDeck = [plains]
    const state = createTurnState()
    const sacrificed = {
      type: 'permanent-sacrificed',
      seatId: 1,
      cardId: flagstones.id,
      destination: 'graveyard',
      landRulesDefinition: flagstones.landRulesDefinition,
    }
    const triggerDefinitions = flatBattlefieldTriggers(seats, [sacrificed], state)

    expect(flagstones.landRulesDefinition?.triggeredAbilities).toHaveLength(2)
    queueTriggeredAbilities(seats, state, [sacrificed], triggerDefinitions)
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.optionalSearch).toBe(true)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toEqual([plains.id])
    expect(resolveLandcycling(seats[0], plains.id)).toMatchObject({ ok: true, found: true })
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: plains.id,
      rotation: 90,
    }))
  })

  it('searches for up to two basic lands that share a land type', () => {
    const seats = createSeats()
    const landscape = createRulesLandCard(
      'myriad-landscape',
      'Myriad Landscape',
      'Land',
      ['C'],
      'This land enters tapped.\n{T}: Add {C}.\n{2}, {T}, Sacrifice this land: Search your library for up to two basic land cards that share a land type, put them onto the battlefield tapped, then shuffle.',
    )
    const forest = { id: 'shared-forest', name: 'Forest', type_line: 'Basic Land — Forest' }
    const snowForest = {
      id: 'shared-snow-forest',
      name: 'Snow-Covered Forest',
      type_line: 'Basic Snow Land — Forest',
    }
    const island = { id: 'unshared-island', name: 'Island', type_line: 'Basic Land — Island' }
    seats[0].battlefieldCards.push(landscape)
    seats[0].mainDeck = [forest, snowForest, island]
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(landscape.landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence',
      instructions: [expect.objectContaining({
        searchCount: 2,
        sharedLandType: true,
      })],
    })
    expect(activateLandAbility(seats, state, 1, landscape.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveLandcycling(seats[0], forest.id)).toMatchObject({ ok: true, moreChoices: true })
    expect(seats[0].pendingLandcycling?.candidateCardIds).toEqual([snowForest.id])
    expect(resolveLandcycling(seats[0], snowForest.id)).toMatchObject({ ok: true, found: true })
    expect(seats[0].mainDeck).toContainEqual(island)
  })

  it('untaps a Fabled Passage land search result when four lands are controlled', () => {
    const seats = createSeats()
    const passage = createRulesLandCard(
      'fabled-passage',
      'Fabled Passage',
      'Land',
      [],
      '{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle. Then if you control four or more lands, untap that land.',
    )
    const otherLands = Array.from({ length: 4 }, (_, index) => ({
      id: `other-land-${index}`,
      name: `Land ${index}`,
      type_line: 'Land',
    }))
    const forest = { id: 'passage-forest', name: 'Forest', type_line: 'Basic Land — Forest' }
    seats[0].battlefieldCards.push(passage, ...otherLands)
    seats[0].mainDeck = [forest]
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, passage.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveLandcycling(seats[0], forest.id)).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: forest.id,
      rotation: 0,
    }))
  })

  it('supports Escape Tunnel target protection for creatures at or below its power limit', () => {
    const seats = createSeats()
    const tunnel = createRulesLandCard(
      'escape-tunnel',
      'Escape Tunnel',
      'Land',
      [],
      "{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.\n{T}, Sacrifice this land: Target creature with power 2 or less can't be blocked this turn.",
    )
    const creature: any = {
      id: 'small-creature',
      name: 'Small Creature',
      type_line: 'Creature — Scout',
      power: '2',
      toughness: '2',
      keywords: [],
    }
    seats[0].battlefieldCards.push(tunnel, creature)
    const state = createTurnState()

    expect(tunnel.landRulesDefinition?.activatedAbilities).toHaveLength(2)
    expect(activateLandAbility(seats, state, 1, tunnel.id, 1, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
      .toContain("Can't be blocked")
  })

  it('produces a chosen bundle of three mana of one color', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'three-mana-land',
      'Test Lotus Land',
      'Land',
      ['W', 'U', 'B', 'R', 'G'],
      '{T}: Add three mana of any one color.',
    )
    seats[0].battlefieldCards.push(land)

    expect(tapBasicLandForMana(
      seats,
      createTurnState(),
      1,
      land.id,
      undefined,
      2,
    )).toMatchObject({
      ok: true,
      manaColors: ['black', 'black', 'black'],
    })
    expect(seats[0].manaCounters.black).toBe(3)
    expect(land.rotation).toBe(90)
  })

  it('requires five lands for Temple of the False God mana', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'temple-of-the-false-god',
      'Temple of the False God',
      'Land',
      ['C'],
      '{T}: Add {C}{C}. Activate only if you control five or more lands.',
    )
    seats[0].battlefieldCards.push(land)
    const state = createTurnState()

    expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, 0)).toMatchObject({
      ok: false,
      error: 'You must control at least 5 lands to activate that mana ability.',
    })
    for (let index = 0; index < 4; index += 1) {
      seats[0].battlefieldCards.push({
        id: `other-land-${index}`,
        type_line: 'Land',
      })
    }
    expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, 0)).toMatchObject({
      ok: true,
      manaColors: ['colorless', 'colorless'],
    })
    expect(seats[0].manaCounters.colorless).toBe(2)
  })

  it('produces one mana per Swamp for Cabal Coffers', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'cabal-coffers',
      'Cabal Coffers',
      'Land',
      ['B'],
      '{2}, {T}: Add {B} for each Swamp you control.',
    )
    seats[0].battlefieldCards.push(land)
    seats[0].battlefieldCards.push(...Array.from({ length: 3 }, (_, index) => ({
      id: `swamp-${index}`,
      type_line: 'Basic Land — Swamp',
    })))
    seats[0].manaCounters.colorless = 2

    expect(tapBasicLandForMana(
      seats,
      createTurnState(),
      1,
      land.id,
      undefined,
      0,
    )).toMatchObject({
      ok: true,
      manaColors: ['black', 'black', 'black'],
    })
    expect(seats[0].manaCounters.black).toBe(3)
    expect(seats[0].manaCounters.colorless).toBe(0)
  })

  it('queues City of Brass damage when it becomes tapped for mana', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'city-of-brass',
      'City of Brass',
      'Land',
      ['W', 'U', 'B', 'R', 'G'],
      '{T}: Add one mana of any color.\nWhenever City of Brass becomes tapped, it deals 1 damage to you.',
    )
    seats[0].battlefieldCards.push(land)
    const state = createTurnState()
    const activation = tapBasicLandForMana(seats, state, 1, land.id, undefined, 0)

    expect(activation).toMatchObject({
      ok: true,
      events: expect.arrayContaining([
        expect.objectContaining({
          type: 'permanent-became-tapped',
          cardId: land.id,
        }),
        expect.objectContaining({
          type: 'mana-produced',
          sourceCardId: land.id,
          manaColors: ['white'],
          isPermanentTappedForMana: true,
        }),
      ]),
    })
    expect(queueTriggeredAbilities(
      seats,
      state,
      activation.events,
      flatBattlefieldTriggers(seats, activation.events, state),
    )).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(39)
  })

  it('activates a Horizon-land draw ability by paying mana and sacrificing the land', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'horizon-land',
      'Test Horizon Land',
      'Land',
      [],
      '{1}, {T}, Sacrifice this land: Draw a card.',
    )
    seats[0].battlefieldCards.push(land)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(land.landRulesDefinition).toMatchObject({
      activatedAbilities: [{ kind: 'ruleSequence', manaCost: { generic: 1 } }],
    })
    expect(activateLandAbility(seats, state, 1, land.id)).toMatchObject({
      ok: true,
    })
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: land.id }))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ name: 'Two' }))
  })

  it('pays generic mana when activating a costed land mana ability', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'test-filter-land',
      'Test Filter Land',
      'Land — Plains Island',
      ['W', 'U'],
      '{1}, {T}: Add {W}{U}.',
    )
    seats[0].battlefieldCards.push(land)
    seats[0].manaCounters.colorless = 1

    expect(land.landRulesDefinition).toMatchObject({
      manaProductions: [['W', 'U']],
      manaProductionCosts: [{ generic: 1 }],
    })
    expect(tapBasicLandForMana(seats, createTurnState(), 1, land.id, undefined, 0)).toMatchObject({
      ok: true,
      manaColors: ['white', 'blue'],
    })
    expect(seats[0].manaCounters).toMatchObject({ white: 1, blue: 1, colorless: 0 })
    expect(land.rotation).toBe(90)
  })

  it('queues and resolves a simple land enter-the-battlefield trigger', () => {
    const seats = createSeats()
    seats[0].lifeTotal = 39
    const land = createRulesLandCard(
      'gain-life-land',
      'Test Gain Land',
      'Land',
      ['W'],
      'When this land enters, you gain 1 life.\n{T}: Add {W}.',
    )
    seats[0].handCards.push(land)
    seats[0].handCount = 1
    const state = createTurnState()
    const play = playBasicLand(seats, state, 1, land.id)
    const event = {
      type: 'permanent-entered',
      cardId: land.id,
      seatId: 1,
      scryfallUri: 'manual:test-gain-land',
      typeLine: land.type_line,
      keywords: [],
    }
    const definitions = flatBattlefieldTriggers(seats, [event], state)

    expect(play.ok).toBe(true)
    expect(land.landRulesDefinition).toMatchObject({
      triggeredAbility: {
        eventType: 'permanent-entered',
        instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })],
      },
    })
    expect(queueTriggeredAbilities(seats, state, [event], definitions)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(40)
  })

  it('counts every Locus when Glimmerpost life gain resolves', () => {
    const seats = createSeats()
    seats[0].lifeTotal = 30
    const existingLocus = createRulesLandCard(
      'existing-locus',
      'Existing Locus',
      'Land — Locus',
      ['C'],
      '{T}: Add {C}.',
    )
    const glimmerpost = createRulesLandCard(
      'glimmerpost-test',
      'Glimmerpost',
      'Land — Locus',
      ['C'],
      'When this land enters, you gain 1 life for each Locus on the battlefield.\n{T}: Add {C}.',
    )
    seats[0].battlefieldCards.push(existingLocus)
    seats[0].handCards.push(glimmerpost)
    seats[0].handCount = 1
    const state = createTurnState()
    const play = playBasicLand(seats, state, 1, glimmerpost.id)
    const event = {
      type: 'permanent-entered',
      cardId: glimmerpost.id,
      seatId: 1,
      scryfallUri: 'manual:glimmerpost-test',
      typeLine: glimmerpost.type_line,
      keywords: [],
    }

    expect(play.ok).toBe(true)
    expect(glimmerpost.landRulesDefinition.triggeredAbility.instructions).toEqual([expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'gainLife' })]) })])
    expect(queueTriggeredAbilities(
      seats,
      state,
      [event],
      flatBattlefieldTriggers(seats, [event], state),
    )).toBe(1)
    seats[1].battlefieldCards.push(createRulesLandCard(
      'opponents-locus',
      'Opponent Locus',
      'Land — Locus',
      ['C'],
      '{T}: Add {C}.',
    ))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(33)
  })

  it('conditions Plaza of Harmony life gain on Gates at trigger and resolution', () => {
    const createPlaza = (id: string) => createRulesLandCard(
      id,
      'Plaza of Harmony',
      'Land',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      'This land enters the battlefield tapped unless you control two or more Gates.\nWhen this land enters, if you control two or more Gates, you gain 3 life.\n{T}: Add {C}.\n{T}: Add one mana of any type that a Gate you control could produce.',
    )
    const gate = (id: string, name: string, mana: string[]) => createRulesLandCard(
      id,
      name,
      'Land — Gate',
      mana,
      `{T}: Add ${mana.map((color) => `{${color}}`).join(' or ')}.`,
    )
    const enterPlaza = (seats: ReturnType<typeof createSeats>, plaza: ReturnType<typeof createPlaza>) => {
      seats[0].handCards.push(plaza)
      seats[0].handCount = 1
      const state = createTurnState()
      const play = playBasicLand(seats, state, 1, plaza.id)
      const event = {
        type: 'permanent-entered',
        cardId: plaza.id,
        seatId: 1,
        scryfallUri: `manual:${plaza.id}`,
        typeLine: plaza.type_line,
        keywords: [],
      }
      const definitions = flatBattlefieldTriggers(seats, [event], state)
      return { state, play, event, definitions }
    }

    const oneGateSeats = createSeats()
    oneGateSeats[0].battlefieldCards.push(gate('one-gate', 'One Gate', ['U']))
    const tappedPlaza = createPlaza('plaza-one-gate')
    const oneGateEntry = enterPlaza(oneGateSeats, tappedPlaza)
    expect(oneGateEntry.play.ok).toBe(true)
    expect(oneGateSeats[0].battlefieldCards.find((card) =>
      card.id === tappedPlaza.id)?.rotation).toBe(90)
    expect(queueTriggeredAbilities(
      oneGateSeats,
      oneGateEntry.state,
      [oneGateEntry.event],
      oneGateEntry.definitions,
    )).toBe(0)

    const seats = createSeats()
    seats[0].lifeTotal = 40
    seats[0].battlefieldCards.push(
      gate('azorius-gate', 'Azorius Gate', ['U', 'W']),
      gate('colorless-gate', 'Colorless Gate', ['C']),
    )
    const plaza = createPlaza('plaza-two-gates')
    const entry = enterPlaza(seats, plaza)
    expect(entry.play.ok).toBe(true)
    expect(plaza.rotation).toBe(0)
    expect(queueTriggeredAbilities(
      seats,
      entry.state,
      [entry.event],
      entry.definitions,
    )).toBe(1)
    expect(resolveTopOfStack(seats, entry.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(43)

    const options = getLandManaAbilityOptions(plaza, seats)
    const unsupportedRed = options.findIndex((option) =>
      option.anyTypeAmongControlledGates === true && option.colors[0] === 'red')
    const supportedColorless = options.findIndex((option) =>
      option.anyTypeAmongControlledGates === true && option.colors[0] === 'colorless')
    expect(unsupportedRed).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(
      seats, entry.state, 1, plaza.id, undefined, unsupportedRed,
    ).ok).toBe(false)
    expect(tapBasicLandForMana(
      seats, entry.state, 1, plaza.id, undefined, supportedColorless,
    )).toMatchObject({ ok: true, manaColor: 'colorless' })
  })

})
