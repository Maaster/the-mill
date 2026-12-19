import { afterEach, describe, expect, it } from 'vitest'
import { compiled } from './support/compiled'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadTableState, loadTurnState, saveTableState } from '../server/table/table-store.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { loadCommanderCardProfiles } from './support/game-fixtures.ts'

const temporaryDirectories: string[] = []

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function createSeats(): any {
  return [{
    id: 1,
    ownerSocketId: 'connected-socket',
    resumeToken: 'resume-token',
    playerName: 'Player 1',
    mainDeck: [{ name: 'Forest' }],
    sideboard: [{ name: 'Island', quantity: 1 }],
    fetchableBasicLands: ['Island', 'Forest'],
    pendingDiscover: { manaValue: 3, card: { id: 'pending-creature', name: 'Elf' }, exiledCount: 2 },
    pendingCascade: null,
    pendingMadness: null,
    pendingLandcycling: null,
    attractionPile: [{ id: 'attraction', name: 'Attraction' }],
    contraptionPile: [{ id: 'contraption', name: 'Contraption' }],
    commanderCard: null,
    companionCard: null,
    companionHasBeenCast: false,
    commanderCastCounts: {},
    experienceCounters: 0,
    ticketCounters: 0,
    commanderCount: 4,
    partnerCount: 2,
    manaCounters: { white: 1, blue: 2, black: 0, red: 3, green: 4, colorless: 5 },
    restrictedManaCounters: {
      'instant-or-sorcery': { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      'second-spell': { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 },
      'land-source': { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 0 },
    },
    landManaProvenance: [{
      color: 'red',
      sourceCardId: 'second-city',
      sourceCardName: 'Second City',
      sourceSeatId: 1,
      spellRestriction: 'second-spell',
      effect: { type: 'createDeepDishPizza', spellType: 'second-spell' },
    }],
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 1, green: 2, colorless: 0 },
    commanderDamage: { 2: { commander: 17, partner: 4 }, 3: { commander: 2, partner: 0 } },
    lifeTotal: 36,
    poisonCounters: 7,
    speed: 0,
    hasCityBlessing: false,
    handCount: 1,
    handCards: [{ name: 'Mountain' }],
    graveyardCount: 2,
    graveyardCards: [{ id: 'graveyard-card', name: 'Island' }],
    exileCount: 1,
    exileCards: [{ id: 'exile-card', name: 'Plains' }],
    battlefieldCards: [{
      id: 'dungeon-id',
      name: 'Lost Mine of Phandelver',
      type_line: 'Dungeon',
      oracle_text: 'Cave Entrance — Scry 1.\nGoblin Lair — Create a token.',
      dungeonRoom: 1,
      isFlipped: true,
      rotation: 270,
    }],
    phasedOutPermanentGroups: [],
    pendingInspection: 'scry',
    pendingInspectionCount: 2,
  }]
}

function createStorePath() {
  const directory = mkdtempSync(join(tmpdir(), 'the-mill-store-'))
  temporaryDirectories.push(directory)
  return join(directory, 'table-state.json')
}

describe('table persistence', () => {
  it('restores a catalog-backed Flashback spell continuation through the table store', async () => {
    const filePath = createStorePath()
    const seats = createSeats()
    const [profile] = await loadCommanderCardProfiles(['Think Twice'])
    const card = {
      ...profile,
      id: 'think-twice',
      ownerSeatId: 1,
    }
    seats[0].graveyardCards = [card]
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.green = 2
    seats[0].pendingDiscover = null
    seats[0].pendingCascade = null
    seats[0].pendingMadness = null
    seats[0].pendingLandcycling = null
    seats[0].pendingInspection = null
    const turnState = {
      ...createRulesRuntimeState(),
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
    }

    const cast = castSpell(seats, turnState, 1, card.id, getCardSpellDefinition(card), {}, [], {
      sourceZone: 'graveyard',
    })
    expect(cast.ok, cast.error).toBe(true)
    saveTableState(filePath, seats, turnState)

    const restoredSeats = loadTableState(filePath, createSeats())
    const restoredTurnState = loadTurnState(filePath, restoredSeats)
    expect(restoredTurnState.stack[0].exileOnResolve).toBe(true)
    expect(resolveTopOfStack(restoredSeats, restoredTurnState).ok).toBe(true)
    expect(restoredSeats[0].exileCards).toContainEqual(expect.objectContaining({ id: card.id }))
  })

  it('preserves Serum Tank activation events through table-store resolution exactly once', async () => {
    const filePath = createStorePath()
    const [profile] = await loadCommanderCardProfiles(['Serum Tank'])
    const seats = createSeats()
    seats[0].battlefieldCards = [{
      ...profile,
      id: 'serum-tank',
      ownerSeatId: 1,
      rotation: 0,
      counters: { charge: 2 },
    }]
    seats[0].mainDeck = [{ id: 'serum-tank-draw', name: 'Draw card' }]
    seats[0].manaCounters.colorless = 3
    seats[0].pendingDiscover = null
    seats[0].pendingCascade = null
    seats[0].pendingMadness = null
    seats[0].pendingLandcycling = null
    seats[0].pendingInspection = null
    const turnState = {
      ...createRulesRuntimeState(),
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
    }
    saveTableState(filePath, seats, turnState)
    const activationSeats = loadTableState(filePath, createSeats())
    const activationTurnState = loadTurnState(filePath, activationSeats)
    const tank = activationSeats[0].battlefieldCards[0]

    expect(getCardActivatedAbilityDefinition(tank)?.activatedAbilities?.[0])
      .toMatchObject({ sourceCounterCost: { counterType: 'charge', amount: 1 } })
    const activation = activateLandAbility(activationSeats, activationTurnState, 1, tank.id, 0)
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(activationTurnState.stack[0].pendingResolutionEvents).toEqual([
      expect.objectContaining({
        type: 'counters-removed',
        cardId: tank.id,
        counterType: 'charge',
        amount: 1,
      }),
    ])

    const uninterruptedSeats = structuredClone(activationSeats)
    const uninterruptedTurnState = structuredClone(activationTurnState)
    saveTableState(filePath, activationSeats, activationTurnState)
    const restoredSeats = loadTableState(filePath, createSeats())
    const restoredTurnState = loadTurnState(filePath, restoredSeats)
    const uninterrupted = resolveTopOfStack(uninterruptedSeats, uninterruptedTurnState)
    const restored = resolveTopOfStack(restoredSeats, restoredTurnState)

    expect(uninterrupted.ok).toBe(true)
    expect(restored.ok).toBe(true)
    const normalizeDrawnCardId = (events: Array<Record<string, unknown>> = []) => events.map((event) =>
      event.type === 'card-drawn' ? { ...event, cardId: expect.any(String) } : event)
    expect(restored.events).toEqual(normalizeDrawnCardId(uninterrupted.events))
    expect(restored.events?.filter((event) => event.type === 'counters-removed')).toHaveLength(1)
    expect(restoredSeats.map((s) => ({
      ...s,
      handCards: s.handCards.map((c: Record<string, unknown>) => ({ ...c, id: 'normalized' })),
    }))).toEqual(uninterruptedSeats.map((s) => ({
      ...s,
      handCards: s.handCards.map((c: Record<string, unknown>) => ({ ...c, id: 'normalized' })),
    })))
    expect(restoredTurnState.stack).toEqual(uninterruptedTurnState.stack)
    expect(restoredTurnState.pendingKeywordChoice).toEqual(uninterruptedTurnState.pendingKeywordChoice)
    expect(restoredTurnState.prioritySeatId).toBe(uninterruptedTurnState.prioritySeatId)
    expect(restoredTurnState.passedPrioritySeatIds).toEqual(uninterruptedTurnState.passedPrioritySeatIds)
  })

  it('continues generated mode and target choices identically after table-store restoration', async () => {
    const filePath = createStorePath()
    let seats = createSeats()
    const [profile] = await loadCommanderCardProfiles(['Pyramids'])
    const pyramids = { ...profile, id: 'pyramids-source', ownerSeatId: 1, rotation: 0 }
    const land = {
      id: 'pyramids-target',
      name: 'Chosen Land',
      ownerSeatId: 1,
      type_line: 'Land',
      oracle_text: '',
      keywords: [],
    }
    // A second land keeps the target a real choice.
    seats[0].battlefieldCards = [pyramids, land, { ...land, id: 'pyramids-other-land', name: 'Other Land' }]
    seats[0].manaCounters.colorless = 2
    seats[0].pendingDiscover = null
    seats[0].pendingCascade = null
    seats[0].pendingMadness = null
    seats[0].pendingLandcycling = null
    seats[0].pendingInspection = null
    let turnState = {
      ...createRulesRuntimeState(),
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
    }
    saveTableState(filePath, seats, turnState)
    seats = loadTableState(filePath, createSeats())
    turnState = loadTurnState(filePath, seats)
    const activation = activateLandAbility(seats, turnState, 1, pyramids.id, 0)
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turnState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')

    const uninterruptedSeats = structuredClone(seats)
    const uninterruptedTurnState = structuredClone(turnState)
    saveTableState(filePath, seats, turnState)
    const restoredSeats = loadTableState(filePath, createSeats())
    const restoredTurnState = loadTurnState(filePath, restoredSeats)
    expect(restoredTurnState.pendingKeywordChoice).toEqual(turnState.pendingKeywordChoice)

    const chooseMode = (stateSeats: typeof seats, state: typeof turnState) =>
      resolvePendingKeywordChoice(
        stateSeats,
        state,
        1,
        { value: 'prevent-land-destruction' },
        getBattlefieldTriggeredAbilities,
      )
    expect(chooseMode(uninterruptedSeats, uninterruptedTurnState).ok).toBe(true)
    expect(chooseMode(restoredSeats, restoredTurnState).ok).toBe(true)
    expect(restoredTurnState.pendingKeywordChoice?.decision?.options).toContainEqual(
      expect.objectContaining({ value: land.id }))

    const chooseTarget = (stateSeats: typeof seats, state: typeof turnState) =>
      resolvePendingKeywordChoice(
        stateSeats,
        state,
        1,
        { value: land.id },
        getBattlefieldTriggeredAbilities,
      )
    expect(chooseTarget(uninterruptedSeats, uninterruptedTurnState).ok).toBe(true)
    expect(chooseTarget(restoredSeats, restoredTurnState).ok).toBe(true)
    const uninterruptedResolution = resolveTopOfStack(
      uninterruptedSeats,
      uninterruptedTurnState,
      getBattlefieldTriggeredAbilities,
    )
    const restoredResolution = resolveTopOfStack(
      restoredSeats,
      restoredTurnState,
      getBattlefieldTriggeredAbilities,
    )

    expect(restoredResolution).toEqual(uninterruptedResolution)
    expect(restoredSeats).toEqual(uninterruptedSeats)
    expect(restoredTurnState).toEqual(uninterruptedTurnState)
  })

  it('persists whether the opening-hand mulligan window is open', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    const turnState = {
      turnNumber: 1,
      activeSeatId: 1,
      mulliganWindowOpen: true,
      rulesEnabled: false,
      step: null,
    }

    saveTableState(filePath, seats, turnState)
    expect(loadTurnState(filePath, loadTableState(filePath, createSeats())).mulliganWindowOpen)
      .toBe(true)

    saveTableState(filePath, seats, { ...turnState, mulliganWindowOpen: false })
    expect(loadTurnState(filePath, loadTableState(filePath, createSeats())).mulliganWindowOpen)
      .toBe(false)
  })

  it('persists pending optional untap choices for battlefield lands', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    seats[0].battlefieldCards.push({ id: 'optional-untap-land', name: 'Bottomless Vault' })
    const turnState = {
      turnNumber: 2,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'untap',
      optionalUntapCardIds: ['optional-untap-land', 'no-longer-on-battlefield'],
    }
    saveTableState(filePath, seats, turnState)

    const restored = loadTurnState(filePath, loadTableState(filePath, createSeats()))

    expect(restored.optionalUntapCardIds).toEqual(['optional-untap-land'])
  })

  it('persists chosen-creature-type mana pools and provenance', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    seats[0].restrictedManaCounters['creature-spell-type:elf'] = {
      white: 0,
      blue: 0,
      black: 0,
      red: 0,
      green: 1,
      colorless: 0,
    }
    seats[0].landManaProvenance.push({
      color: 'green',
      sourceCardId: 'cavern-of-souls',
      sourceCardName: 'Cavern of Souls',
      sourceSeatId: 1,
      spellRestriction: 'creature-spell-type:elf',
      effect: { type: 'uncounterable', spellType: 'creature-chosen-type' },
    })
    saveTableState(filePath, seats)

    const loadedSeat = loadTableState(filePath, createSeats())[0]
    expect(loadedSeat.restrictedManaCounters['creature-spell-type:elf'].green).toBe(1)
    expect(loadedSeat.landManaProvenance).toContainEqual({
      color: 'green',
      sourceCardId: 'cavern-of-souls',
      sourceCardName: 'Cavern of Souls',
      sourceSeatId: 1,
      spellRestriction: 'creature-spell-type:elf',
      effect: { type: 'uncounterable', spellType: 'creature-chosen-type' },
    })
  })

  it('restores game state and clears stale socket ownership', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    saveTableState(filePath, seats)

    expect(loadTableState(filePath, createSeats())).toEqual([{
      ...seats[0],
      endOfTurnManaCounters: {
        white: 0,
        blue: 0,
        black: 0,
        red: 0,
        green: 0,
        colorless: 0,
      },
      partnerCommanderCard: null,
      commanderIds: [],
      energyCounters: 0,
      radCounters: 0,
      ticketCounters: 0,
      ownerSocketId: null,
      isEliminated: false,
    }])
    expect(JSON.parse(readFileSync(filePath, 'utf8')).seats[0]).not.toHaveProperty('ownerSocketId')
  })

  it('persists poison counters with each seat', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    saveTableState(filePath, seats)

    expect(loadTableState(filePath, createSeats())[0].poisonCounters).toBe(7)
  })

  it('persists ticket counters with each seat', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    seats[0].ticketCounters = 4
    saveTableState(filePath, seats)

    expect(loadTableState(filePath, createSeats())[0].ticketCounters).toBe(4)
  })

  it('persists phased-out permanents and their battlefield positions', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    Object.assign(seats[0], { phasedOutPermanentGroups: [{
      id: 'phased-root',
      cards: [{
        controllerSeatId: 1,
        battlefieldIndex: 0,
        card: { id: 'phased-root', name: 'Phasing Creature', rotation: 90 },
      }],
    }] })
    saveTableState(filePath, seats)

    expect(loadTableState(filePath, createSeats())[0].phasedOutPermanentGroups).toEqual([{
      id: 'phased-root',
      cards: [{
        controllerSeatId: 1,
        battlefieldIndex: 0,
        card: { id: 'phased-root', name: 'Phasing Creature', rotation: 90 },
      }],
    }])
  })

  it("persists the City's Blessing status with each seat", () => {
    const filePath = createStorePath()
    const seats = createSeats()
    seats[0].hasCityBlessing = true
    saveTableState(filePath, seats)

    expect(loadTableState(filePath, createSeats())[0].hasCityBlessing).toBe(true)
  })

  it('persists a pending typecycling choice and restores its priority lock', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    seats[0].mainDeck = [{ id: 'wizard', name: 'Wizard', type_line: 'Creature — Wizard' }]
    seats[0].pendingLandcycling = {
      landType: 'Wizard',
      keyword: 'Wizardcycling',
      searchKind: 'subtype',
      searchValue: 'Wizard',
      sourceCardName: 'Step Through',
      candidateCardIds: ['wizard'],
    }
    saveTableState(filePath, seats, {
      turnNumber: 2,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'declareAttackers',
    })

    const restoredSeats = loadTableState(filePath, createSeats())
    expect(restoredSeats[0].pendingLandcycling).toEqual(seats[0].pendingLandcycling)
    expect(loadTurnState(filePath, restoredSeats).prioritySeatId).toBeNull()
  })

  it('persists the controller follow-up for Demolition Field searches', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    seats[0].pendingLandcycling = {
      landType: 'basic land',
      keyword: 'land ability',
      searchKind: 'basic-land',
      searchValue: 'Basic',
      sourceCardName: 'Demolition Field',
      optionalSearch: true,
      followupSearchSeatId: 2,
      candidateCardIds: ['opponent-forest'],
    }
    saveTableState(filePath, seats, {
      turnNumber: 2,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
    })

    const restoredSeats = loadTableState(filePath, createSeats())
    expect(restoredSeats[0].pendingLandcycling).toEqual(seats[0].pendingLandcycling)
  })

  it('persists a pending keyword choice and restores its priority lock', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    const pendingKeywordChoice = {
      kind: 'effect-decision',
      chooserSeatId: 1,
      stackObjectId: 'rebound-trigger',
      sourceCardId: 'angel',
      sourceCardName: 'Angel of Invention',
      instructionIndex: 0,
      decision: { type: 'yesNo', chooserSeatId: 1, prompt: 'Pay?', yesLabel: 'Pay', noLabel: 'Decline' },
    }
    saveTableState(filePath, seats, {
      turnNumber: 2,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: null,
      stack: [{
        id: 'rebound-trigger',
        kind: 'triggeredAbility',
        controllerSeatId: 1,
        sourceCardId: 'angel',
        label: 'Angel of Invention rebound',
        instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'reboundEnded', card: 'angel' }] }],
        cardSnapshot: { id: 'angel', name: 'Angel of Invention' },
      }],
      pendingKeywordChoice,
    })

    const restored = loadTurnState(filePath, loadTableState(filePath, createSeats()))

    expect(restored.pendingKeywordChoice).toEqual(pendingKeywordChoice)
    expect(restored.prioritySeatId).toBeNull()
  })

  it('persists an in-program replacement order decision and its continuation', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    const decision = {
      type: 'orderObjects',
      chooserSeatId: 1,
      prompt: 'Choose the order to apply these replacement effects.',
      options: [{ id: 'card:uba:0', name: 'Uba Mask (ubaMaskDraw)' },
        { id: 'card:omen:0', name: 'Omen Machine (prevent)' }],
    }
    const pendingKeywordChoice = {
      kind: 'effect-decision',
      chooserSeatId: 1,
      stackObjectId: 'draw-trigger',
      sourceCardId: 'source',
      sourceCardName: 'Test Source',
      instructionIndex: 0,
      decision,
    }
    const stack = [{
      id: 'draw-trigger',
      kind: 'triggeredAbility',
      controllerSeatId: 1,
      sourceCardId: 'source',
      label: 'Draw trigger',
      instructions: [{ type: 'effectProgram', program: [{ op: 'draw', players: 'you', amount: 1 }],
        effectContinuation: { version: 1, frames: [{ steps: [{ op: 'draw', players: 'you', amount: 1 }], pc: 0,
          opState: { seatIds: [1], index: 0, replacementOrder: { chooserSeatId: 1,
            event: { type: 'draw', targetSeatId: 1, amount: 1 }, count: 1, sourceCardId: 'source' } } }],
          bindings: {}, pending: decision, answer: null } }],
      cardSnapshot: { id: 'source', name: 'Test Source' },
    }]
    saveTableState(filePath, seats, {
      turnNumber: 2, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: null, stack, pendingKeywordChoice,
    })

    const restored = loadTurnState(filePath, loadTableState(filePath, createSeats()))
    expect(restored.pendingKeywordChoice).toEqual(pendingKeywordChoice)
    expect(restored.stack[0].instructions[0].effectContinuation).toEqual(stack[0].instructions[0].effectContinuation)
    expect(restored.prioritySeatId).toBeNull()
  })

  it('persists sanitized Provoke block requirements', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    const requirement = {
      attackerCardId: 'provoker',
      blockerCardId: 'provoked',
      defendingSeatId: 1,
    }
    saveTableState(filePath, seats, {
      turnNumber: 2,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'declareBlockers',
      provokeBlockRequirements: [
        requirement,
        { attackerCardId: 'too-long'.repeat(10), blockerCardId: 'bad', defendingSeatId: 1 },
        { attackerCardId: 'bad-seat', blockerCardId: 'bad', defendingSeatId: 99 },
      ],
    })

    expect(loadTurnState(filePath, loadTableState(filePath, createSeats())).provokeBlockRequirements)
      .toEqual([requirement])
  })

  it('persists the current turn and restores valid legacy seat arrays', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    seats[0].battlefieldCards.push({ id: 'attacker', name: 'Attacker' })
    const turnState = {
      turnNumber: 6,
      activeSeatId: 1,
      mulliganWindowOpen: false,
      rulesEnabled: true,
      step: 'declareBlockers',
      attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
      blockers: [{ cardId: 'blocker', attackerId: 'attacker' }],
      damageResolved: false,
      damagedSeatIdsThisTurn: [1],
      lifeLostSeatIdsThisTurn: [1],
      spellCastSeatIdsThisTurn: [1],
      noncreatureSpellCastSeatIdsThisTurn: [],
      speedAdvancedSeatIdsThisTurn: [],
      spellCastCountThisTurn: 4,
      spellCastCountsBySeatThisTurn: { 1: 2 },
      playerEffects: [{ kind: 'controlledCreaturesHaveHaste' as const, seatId: 1, expires: 'endOfTurn' as const, createdTurnNumber: 6 }],
      previousTurnSpellCastCountsBySeatId: { 1: 0 },
      dayNight: 'night' as const,
      provokeBlockRequirements: [],
      permanentsDiedThisTurn: 2,
      attackedCardIdsThisTurn: ['attacker'],
      attackedCreatureEntriesThisTurn: [],
      boastedCardIdsThisTurn: ['attacker'],
      combatDamageSeatIdsThisTurn: [1],
      prowlDamageThisTurn: [{ seatId: 1, subtypes: ['rogue'], changeling: false }],
      unblockedAttackerSeatIdsThisTurn: [1],
      firstDrawSeatIdsThisTurn: [1],
      discardedCardIdsThisTurn: ['discarded-card'],
      creatureSubtypeEntriesThisTurn: [{ seatId: 1, subtypes: ['Bird'] }],
      nonlandPermanentsEnteredThisTurnBySeatId: { 1: 3 },
    }
    saveTableState(filePath, seats, turnState)

    expect(loadTurnState(filePath, loadTableState(filePath, createSeats()))).toEqual({
      ...turnState,
      gameStarted: true,
      attackers: [{ cardId: 'attacker', defenderSeatId: 2, blockerOrder: [] }],
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      landPlayUsedThisTurn: false,
      landPlaysThisTurn: 0,
      additionalLandPlaysThisTurn: 0,
      landPlayedSeatIdsThisTurn: [],
      playerEffects: [{ kind: 'controlledCreaturesHaveHaste' as const, seatId: 1, expires: 'endOfTurn' as const, createdTurnNumber: 6 }],
      damagedSeatIdsThisTurn: [1],
      combatDamagedSeatIdsThisTurn: [],
      damageDealtToSeatsThisTurn: {},
      lifeLostSeatIdsThisTurn: [1],
      lifeLostTotalThisTurn: 0,
      spellCastSeatIdsThisTurn: [1],
      instantSorceryCastSeatIdsThisTurn: [],
      spellCastCountsBySeatThisTurn: { 1: 2 },
      previousTurnSpellCastCountsBySeatId: { 1: 0 },
      dayNight: 'night',
      delayedTriggers: [],
      initiativeSeatId: null,
      completedDungeonSeatIds: [],
      ringLevelsBySeatId: {},
      pendingPlayerControlEffects: [],
      controlledPlayerTurn: null,
      ringBearerCardIdsBySeatId: {},
      legendaryCreatureCombatDamageSeatIdsThisTurn: [],
      attackedCardIdsThisTurn: ['attacker'],
      boastedCardIdsThisTurn: ['attacker'],
      combatDamageSeatIdsThisTurn: [1],
      prowlDamageThisTurn: [{ seatId: 1, subtypes: ['rogue'], changeling: false }],
      firstDrawSeatIdsThisTurn: [1],
      discardedCardIdsThisTurn: ['discarded-card'],
      creaturesDiedThisTurn: 0,
      skippedTurnSeatIds: [],
      gameOver: false,
      winnerSeatId: null,
      stack: [],
      epicLockedSeatIds: [],
      epicSpells: [],
      paradigmSpells: [],
      extraTurnSeatIds: [],
      turnOrderReversed: false,
      graveyardTrackingTurnNumber: null,
      cardsPutIntoGraveyardFromBattlefieldThisTurn: [],
      pendingKeywordChoice: null,
      continuousEffects: [],
      replacementEffects: [],
      nextEffectTimestamp: 1,
      nextSpellConvokePermissions: [],
      nextInstantSorcerySpellCopyPermissions: [],
      optionalUntapCardIds: [],
      untapRestrictions: [],
      linkedExileReturnsByTokenId: {},
    })

    writeFileSync(filePath, JSON.stringify(seats), 'utf8')
    expect(loadTurnState(filePath, loadTableState(filePath, createSeats())))
      .toEqual({
        turnNumber: 1,
        activeSeatId: 1,
        gameStarted: false,
        mulliganWindowOpen: true,
        rulesEnabled: false,
        step: null,
        attackers: [],
        blockers: [],
        damageResolved: false,
        prioritySeatId: null,
        passedPrioritySeatIds: [],
        landPlayUsedThisTurn: false,
        landPlaysThisTurn: 0,
        additionalLandPlaysThisTurn: 0,
        landPlayedSeatIdsThisTurn: [],
        damagedSeatIdsThisTurn: [],
        combatDamagedSeatIdsThisTurn: [],
        damageDealtToSeatsThisTurn: {},
        lifeLostSeatIdsThisTurn: [],
        lifeLostTotalThisTurn: 0,
        spellCastSeatIdsThisTurn: [],
        noncreatureSpellCastSeatIdsThisTurn: [],
        instantSorceryCastSeatIdsThisTurn: [],
        speedAdvancedSeatIdsThisTurn: [],
        spellCastCountThisTurn: 0,
        spellCastCountsBySeatThisTurn: {},
        previousTurnSpellCastCountsBySeatId: {},
        dayNight: null,
        initiativeSeatId: null,
        completedDungeonSeatIds: [],
        ringLevelsBySeatId: {},
        pendingPlayerControlEffects: [],
        controlledPlayerTurn: null,
        ringBearerCardIdsBySeatId: {},
        legendaryCreatureCombatDamageSeatIdsThisTurn: [],
        provokeBlockRequirements: [],
        permanentsDiedThisTurn: 0,
        creaturesDiedThisTurn: 0,
        attackedCardIdsThisTurn: [],
        attackedCreatureEntriesThisTurn: [],
        boastedCardIdsThisTurn: [],
        combatDamageSeatIdsThisTurn: [],
        prowlDamageThisTurn: [],
        unblockedAttackerSeatIdsThisTurn: [],
        firstDrawSeatIdsThisTurn: [],
        discardedCardIdsThisTurn: [],
        creatureSubtypeEntriesThisTurn: [],
        gameOver: false,
        winnerSeatId: null,
        stack: [],
        epicLockedSeatIds: [],
        epicSpells: [],
        paradigmSpells: [],
        extraTurnSeatIds: [],
        skippedTurnSeatIds: [],
        turnOrderReversed: false,
        graveyardTrackingTurnNumber: null,
        cardsPutIntoGraveyardFromBattlefieldThisTurn: [],
        pendingKeywordChoice: null,
        continuousEffects: [],
        replacementEffects: [],
        nextEffectTimestamp: 1,
        nextSpellConvokePermissions: [],
        nextInstantSorcerySpellCopyPermissions: [],
        optionalUntapCardIds: [],
        untapRestrictions: [],
        playerEffects: [],
        linkedExileReturnsByTokenId: {},
      })
  })

  it('persists and sanitizes stack and layered-effect state', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    const turnState = {
      turnNumber: 3,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 2,
      passedPrioritySeatIds: [1],
      landPlayUsedThisTurn: true,
      stack: [{
        id: 'stack-object',
        kind: 'spell',
        controllerSeatId: 1,
        ownerSeatId: 1,
        sourceCardId: 'spell-card',
        permanentType: 'creature',
        dashPaid: true,
        cardSnapshot: {
          id: 'spell-card',
          name: 'Test Spell',
          type_line: 'Creature',
          cantBeCountered: true,
        },
        label: 'Test spell',
        targets: [],
        instructions: [compiled({ type: 'drawCards', seatId: 1, count: 1 })],
      }],
      pendingWardPayment: {
        targetStackObjectId: 'stack-object',
        payerSeatId: 2,
        amount: 2,
      },
      continuousEffects: [{
        id: 'anthem',
        targetCardId: 'creature',
        layer: 'powerToughnessModify',
        timestamp: 4,
        operation: { type: 'modifyPowerToughness', power: 1, toughness: 1 },
      }],
      replacementEffects: [{
        id: 'shield',
        eventType: 'damage',
        targetSeatId: 1,
        remainingUses: 1,
        timestamp: 5,
        operation: { type: 'prevent' },
      }],
      nextEffectTimestamp: 6,
    }
    saveTableState(filePath, seats, turnState)

    expect(loadTurnState(filePath, loadTableState(filePath, createSeats()))).toMatchObject({
      stack: turnState.stack,
      pendingWardPayment: turnState.pendingWardPayment,
      continuousEffects: turnState.continuousEffects,
      replacementEffects: turnState.replacementEffects,
      nextEffectTimestamp: 6,
      landPlayUsedThisTurn: true,
    })
  })

  it('persists a pending Cascade choice and its exiled cards', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    seats[0].pendingDiscover = null
    seats[0].pendingCascade = {
      manaValue: 4,
      card: { id: 'cascade-hit', name: 'Hit' },
      exiledCards: [{ id: 'cascade-skipped', name: 'Skipped' }],
      exiledCount: 2,
    }
    saveTableState(filePath, seats)

    expect(loadTableState(filePath, createSeats())[0].pendingCascade).toEqual(seats[0].pendingCascade)
  })

  it('persists a pending Madness choice', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    seats[0].pendingDiscover = null
    seats[0].pendingMadness = { card: { id: 'madness-card', name: 'Fiery Temper' } }
    saveTableState(filePath, seats)

    expect(loadTableState(filePath, createSeats())[0].pendingMadness).toEqual(seats[0].pendingMadness)
  })

  it('persists commander and companion cards in their fixed zones', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    seats[0].commanderCard = { id: 'commander', name: 'Commander' }
    seats[0].companionCard = { id: 'companion', name: 'Companion' }
    saveTableState(filePath, seats)

    const [seat] = loadTableState(filePath, createSeats())
    expect(seat.commanderCard).toEqual(seats[0].commanderCard)
    expect(seat.companionCard).toEqual(seats[0].companionCard)
  })

  it('persists command-zone counters', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    saveTableState(filePath, seats)

    const [seat] = loadTableState(filePath, createSeats())
    expect(seat.commanderCount).toBe(4)
    expect(seat.partnerCount).toBe(2)
  })

  it('persists mana counters for each color', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    saveTableState(filePath, seats)

    const [seat] = loadTableState(filePath, createSeats())
    expect(seat.manaCounters).toEqual(seats[0].manaCounters)
    expect(seat.snowManaCounters).toEqual(seats[0].snowManaCounters)
  })

  it('sanitizes persisted snow mana so it cannot exceed the matching mana pool', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    saveTableState(filePath, seats)
    const saved = JSON.parse(readFileSync(filePath, 'utf8'))
    saved.seats[0].snowManaCounters.red = 99
    saved.seats[0].snowManaCounters.blue = -1
    writeFileSync(filePath, JSON.stringify(saved))

    const [seat] = loadTableState(filePath, createSeats())

    expect(seat.snowManaCounters).toMatchObject({ red: 3, blue: 0 })
  })

  it('persists commander damage independently by source seat and commander slot', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    saveTableState(filePath, seats)

    const [seat] = loadTableState(filePath, createSeats())
    expect(seat.commanderDamage).toEqual({
      2: { commander: 17, partner: 4 },
      3: { commander: 2, partner: 0 },
    })
  })

  it('uses the provided empty seats when no valid save exists', () => {
    const filePath = createStorePath()
    const defaults = [{ id: 1, ownerSocketId: null, mainDeck: [], handCards: [], battlefieldCards: [] }]

    expect(loadTableState(filePath, defaults)).toBe(defaults)
    writeFileSync(filePath, 'not json', 'utf8')
    expect(loadTableState(filePath, defaults)).toBe(defaults)
  })

  it('keeps legacy graveyard counts while loading an empty card list', () => {
    const filePath = createStorePath()
    const seats = createSeats()
    delete seats[0].graveyardCards
    delete seats[0].exileCards
    delete seats[0].exileCount
    saveTableState(filePath, seats)

    const [seat] = loadTableState(filePath, createSeats())
    expect(seat.graveyardCount).toBe(2)
    expect(seat.graveyardCards).toEqual([])
    expect(seat.exileCount).toBe(0)
    expect(seat.exileCards).toEqual([])
  })
})
