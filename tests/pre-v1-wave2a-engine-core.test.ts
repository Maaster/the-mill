import { describe, expect, it } from 'vitest'
import '../server/rules-engine.mjs'
import { activatedAbility } from '../server/engine/ability-builders.mjs'
import { validateCardScriptDefinition } from '../server/engine/card-script-validator.mjs'
import { canDeclineCastOffer } from '../server/engine/cast-offer-legality.mjs'
import { hasDistinctTargetAssignment } from '../server/engine/cast-offer-targets.mjs'
import { getBlitzCostReduction } from '../server/engine/domains/ability-grants-and-emblems.mjs'
import {
  getSorcerySpellsCastBySeatThisTurn,
  recordSorceryDamageEvents,
} from '../server/engine/domains/casting-and-spells.mjs'
import { payLifeWithReplacement } from '../server/engine/domains/combat-runtime.mjs'
import {
  PRINTED_MANA_HYBRID_SYM,
  parsePrintedManaCost,
} from '../server/engine/domains/cost-and-static-modifiers.mjs'
import {
  recordP65cTurnHistory,
  wasOpponentDealtNoncombatDamageLastTurn,
} from '../server/engine/domains/layers-and-text.mjs'
import {
  getDiscardEventSourceController,
  getMythUnboundCommanderReduction,
  syncDiscardEventControllers,
  tagDiscardEventSourceController,
  withDiscardLookupTurnState,
} from '../server/engine/domains/zone-and-target-rules.mjs'
import { linkedControlIsOver } from '../server/engine/duration-cleanups.mjs'
import { matchesObject, matchesPlayer } from '../server/engine/filters.mjs'
import {
  answerEffectDecision,
  executeLegacyInstruction,
  PROGRAM_INSTRUCTION_TYPE,
} from '../server/engine/index.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import {
  CONDITION,
  QUANTITY,
  evaluateCondition,
  evaluateQuantity,
} from '../server/engine/quantities.mjs'
import { resolvePlayer } from '../server/engine/refs.mjs'
import { buildStickerLayerEffects } from '../server/engine/sticker-layers.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'

function makeSeat(id: number, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    name: `Player ${id}`,
    isEliminated: false,
    resumeToken: `tok-${id}`,
    lifeTotal: 20,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    landManaProvenance: [],
    battlefieldCards: [],
    handCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: [],
    deckCount: 0,
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, unknown> = {}): any {
  return {
    turnNumber: 2,
    activeSeatId: 1,
    step: 'precombatMain',
    stack: [],
    continuousEffects: [],
    playerEffects: [],
    ...overrides,
  }
}

const VALID_PROFILE = 'a'.repeat(64)

describe('Pre-v1 Wave 2A: Core Effect Engine & Validator Bug Fixes', () => {
  it('1. reads per-commander seat.commanderCastCounts for Myth Unbound and Henzie Blitz reduction', () => {
    const cmdA = { id: 'cmd-a', name: 'Partner A', type_line: 'Legendary Creature — Human' }
    const cmdB = { id: 'cmd-b', name: 'Partner B', type_line: 'Legendary Creature — Elf' }
    const myth = { id: 'myth-1', name: 'Myth Unbound', type_line: 'Enchantment' }
    const henzie = { id: 'henzie-1', name: 'Henzie "Toolbox" Torre', type_line: 'Legendary Creature — Devil Rogue' }
    const seat = makeSeat(1, {
      commanderCard: cmdA,
      partnerCommanderCard: cmdB,
      commanderCastCounts: { 'cmd-a': 2, 'cmd-b': 1 },
      battlefieldCards: [myth, henzie],
    })
    const seats = [seat, makeSeat(2)]
    const turnState = makeTurnState()
    const isCommander = (_s: unknown, c: { id: string }) => c.id === 'cmd-a' || c.id === 'cmd-b'
    const cardHasRule = (perm: { id: string }, rule: string) =>
      (perm.id === 'myth-1' && rule === 'commanderCostsLessPerCastFromCommandZone')
      || (perm.id === 'henzie-1' && rule === 'blitzCostsLessPerCommanderCast')

    expect(getMythUnboundCommanderReduction(seats, turnState, 1, cmdA, isCommander, cardHasRule)).toBe(2)
    expect(getMythUnboundCommanderReduction(seats, turnState, 1, cmdB, isCommander, cardHasRule)).toBe(1)
    expect(getBlitzCostReduction(seats, turnState, 1, { cardHasRule, hasLostAllAbilities: () => false })).toBe(3)

    const fallbackSeat = makeSeat(1, {
      commanderCard: cmdA,
      commanderCastCount: 4,
      battlefieldCards: [myth, henzie],
    })
    expect(getMythUnboundCommanderReduction([fallbackSeat], turnState, 1, cmdA, isCommander, cardHasRule)).toBe(4)
    expect(getBlitzCostReduction([fallbackSeat], turnState, 1, { cardHasRule, hasLostAllAbilities: () => false })).toBe(4)
  })

  it('2. excludes combatDamage: true from noncombat damage turn history (Command the Stage)', () => {
    const seats = [makeSeat(1), makeSeat(2)]
    const turnState = makeTurnState({ turnNumber: 1 })
    recordP65cTurnHistory(seats, turnState, [
      { type: 'damage-dealt', targetSeatId: 2, amount: 3, combatDamage: true },
    ])
    turnState.turnNumber = 2
    expect(wasOpponentDealtNoncombatDamageLastTurn(seats, turnState, 1)).toBe(false)

    turnState.turnNumber = 2
    recordP65cTurnHistory(seats, turnState, [
      { type: 'damage-dealt', targetSeatId: 2, amount: 2, combatDamage: false },
    ])
    turnState.turnNumber = 3
    expect(wasOpponentDealtNoncombatDamageLastTurn(seats, turnState, 1)).toBe(true)
  })

  it('3. Ashiok payLifeWithReplacement exiles from top of library (mainDeck.at(-1))', () => {
    const ashiok = {
      id: 'ashiok-1',
      name: 'Ashiok, Wicked Manipulator',
      type_line: 'Legendary Planeswalker — Ashiok',
    }
    const bottomCard = { id: 'lib-bottom', name: 'Bottom Card', type_line: 'Instant', ownerSeatId: 1 }
    const middleCard = { id: 'lib-middle', name: 'Middle Card', type_line: 'Instant', ownerSeatId: 1 }
    const topCard = { id: 'lib-top', name: 'Top Card', type_line: 'Instant', ownerSeatId: 1 }
    const seat1 = makeSeat(1, {
      battlefieldCards: [ashiok],
      mainDeck: [bottomCard, middleCard, topCard],
      deckCount: 3,
    })
    const seats = [seat1, makeSeat(2)]
    const turnState = makeTurnState({
      continuousEffects: [{
        id: 'eff-ashiok-1',
        sourceCardId: 'ashiok-1',
        controllerSeatId: 1,
        targetCardId: 'ashiok-1',
        layer: 'ability',
        duration: 'permanent',
        timestamp: 1,
        operation: { type: 'combatStaticRule', rule: { kind: 'payLifeExileLibraryInstead' } },
      }],
    })
    const events: unknown[] = []

    const res = payLifeWithReplacement(seats, turnState, seat1, 2, events, () => {})
    expect(res).toEqual({ paid: 0, replaced: true, exiledCardIds: ['lib-top', 'lib-middle'] })
    expect(seat1.lifeTotal).toBe(20)
    expect(seat1.mainDeck.map((c: { id: string }) => c.id)).toEqual(['lib-bottom'])
    expect(seat1.deckCount).toBe(1)
    expect(seat1.exileCards.map((c: { id: string }) => c.id)).toEqual(['lib-top', 'lib-middle'])
  })

  it('4. wires sorcery spell damage into getSorcerySpellsCastBySeatThisTurn without double-counting', () => {
    const seats = [makeSeat(1), makeSeat(2)]
    const turnState = makeTurnState({
      spellsCastThisTurn: [{ seatId: 1, cardName: 'Flame Rift', typeLine: 'Sorcery' }],
    })
    const stackObject = {
      id: 'stack-sorc-1',
      kind: 'spell',
      controllerSeatId: 1,
      sourceCardId: 'sorc-card-1',
      cardSnapshot: { id: 'sorc-card-1', name: 'Flame Rift', type_line: 'Sorcery' },
      instructions: [{
        type: PROGRAM_INSTRUCTION_TYPE,
        program: [{ op: 'dealDamage', amount: 4, targetSeatId: 2 }],
      }],
    }
    turnState.stack = [stackObject]
    const events: unknown[] = []
    const err = executeLegacyInstruction(
      seats,
      turnState,
      stackObject,
      stackObject.instructions[0],
      events,
      true,
    )
    expect(err).toBeNull()
    // Calling recordSorceryDamageEvents again on the same events must be idempotent
    recordSorceryDamageEvents(seats, turnState, events, stackObject)

    const sorceryStats = getSorcerySpellsCastBySeatThisTurn(turnState, 1)
    expect(sorceryStats.castCount).toBe(1)
    expect(sorceryStats.damageEntries).toHaveLength(1)
    expect(sorceryStats.damageEntries[0].damage).toBe(4)
  })

  it('5. payCost enforces cumulativeUpkeep mana restrictions and Phyrexian life payment guards in applyAnswer', () => {
    // 5a: cumulativeUpkeep allows cumulative-upkeep restricted mana (e.g. Soldevi Adnate / Braid of Fire)
    const seat1 = makeSeat(1, {
      manaCounters: { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 },
      restrictedMana: [{ color: 'red', amount: 1, restriction: 'cumulative-upkeep' }],
    })
    const seats = [seat1, makeSeat(2)]
    const turnState = makeTurnState()
    const stackObject: Record<string, any> = {
      id: 'cu-trigger-1',
      kind: 'triggeredAbility',
      controllerSeatId: 1,
      sourceCardId: 'src-1',
      instructions: [{
        type: PROGRAM_INSTRUCTION_TYPE,
        program: [{
          do: 'payCost',
          payer: 'you',
          prompt: 'Pay cumulative upkeep {R}?',
          mana: { red: 1 },
          cumulativeUpkeep: true,
          then: [],
          else: [],
        }],
      }],
    }
    turnState.stack = [stackObject]
    const err = executeLegacyInstruction(seats, turnState, stackObject, stackObject.instructions[0], [], true)
    expect(err).toBeNull()
    expect((turnState as any).pendingKeywordChoice.decision.cumulativeUpkeep).toBe(true)

    const answered = answerEffectDecision(
      turnState,
      stackObject,
      (turnState as any).pendingKeywordChoice,
      1,
      { type: 'payCost', value: 'pay' },
      seats,
    )
    expect(answered).toEqual({ ok: true })

    // 5b: Phyrexian mana life choice rejected in applyAnswer when lifeTotalCantChange becomes active
    const phySeat = makeSeat(1, {
      lifeTotal: 5,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    })
    const phySeats = [phySeat, makeSeat(2)]
    const phyTurnState = makeTurnState()
    const phyStack: Record<string, any> = {
      id: 'phy-stack-1',
      kind: 'triggeredAbility',
      controllerSeatId: 1,
      sourceCardId: 'src-2',
      instructions: [{
        type: PROGRAM_INSTRUCTION_TYPE,
        program: [{
          do: 'payCost',
          payer: 'you',
          prompt: 'Pay {R/P}?',
          mana: { hybrid: [['red', 'life2']] },
          then: [],
          else: [],
        }],
      }],
    }
    phyTurnState.stack = [phyStack]
    const phyErr = executeLegacyInstruction(phySeats, phyTurnState, phyStack, phyStack.instructions[0], [], true)
    expect(phyErr).toBeNull()
    expect((phyTurnState as any).pendingKeywordChoice).toBeTruthy()

    phyTurnState.playerEffects.push({ kind: 'lifeTotalCantChange', seatId: 1, turnNumber: 2 })
    const rejectedLife = answerEffectDecision(
      phyTurnState,
      phyStack,
      (phyTurnState as any).pendingKeywordChoice,
      1,
      { type: 'payCost', value: '0:life2' },
      phySeats,
    )
    expect(rejectedLife.ok).toBe(false)
  })

  it('6. scopes discard source controller tracking to turnState without cross-game leakage', () => {
    const turnStateGameA = makeTurnState({ turnNumber: 4 })
    const turnStateGameB = makeTurnState({ turnNumber: 4 })

    const rawEvent = tagDiscardEventSourceController(
      { type: 'card-discarded', cardId: 'shared-card-id', seatId: 1 },
      2,
    )
    syncDiscardEventControllers(turnStateGameA, [rawEvent])

    const shallowCopiedEvent = { ...rawEvent }
    expect(withDiscardLookupTurnState(turnStateGameA, () => getDiscardEventSourceController(shallowCopiedEvent))).toBe(2)
    expect(withDiscardLookupTurnState(turnStateGameB, () => getDiscardEventSourceController(shallowCopiedEvent))).toBeUndefined()
  })

  it('7. chooseObjects honors relational/budget caps (no illegal auto-bind, listedMaxTotalManaValue, lowered effectiveMin) and maintains holdDiesReplacements across pauses', () => {
    // 7a: 2 creatures in graveyard both with MV 2, step asks min: 2, max: 2, differentManaValues: true
    // Must NOT auto-bind both MV-2 cards; effectiveMin drops to 1 and pauses for a legal 1-card choice!
    const c1 = { id: 'gy-1', name: 'Bear A', type_line: 'Creature — Bear', cmc: 2, mana_cost: '{1}{G}', ownerSeatId: 1 }
    const c2 = { id: 'gy-2', name: 'Bear B', type_line: 'Creature — Bear', cmc: 2, mana_cost: '{1}{G}', ownerSeatId: 1 }
    const seat1 = makeSeat(1, { graveyardCards: [c1, c2] })
    const seats = [seat1, makeSeat(2)]
    const turnState = makeTurnState()
    const stackObj = { id: 'st-1', controllerSeatId: 1, sourceCardId: 'src', targets: [] }

    const cont = createContinuation([
      {
        do: 'chooseObjects',
        chooser: 'you',
        prompt: 'Choose two creatures with different mana values.',
        from: { cards: { player: 'you', zones: [{ zone: 'graveyard', where: { types: ['Creature'] } }] } },
        min: 2,
        max: 2,
        differentManaValues: true,
        bind: 'picked',
      },
    ])
    const step1 = runContinuation({ seats, turnState, stackObject: stackObj, events: [] }, cont)
    expect(step1.status).toBe('waiting')
    expect(step1.decision?.min).toBe(1)

    // 7b: listedMaxTotalManaValue enforced on resume
    const c3 = { id: 'gy-3', name: 'Titan', type_line: 'Creature — Giant', cmc: 4, mana_cost: '{3}{G}', ownerSeatId: 1 }
    seat1.graveyardCards = [c1, c3]
    const contBudget = createContinuation([
      {
        do: 'chooseObjects',
        chooser: 'you',
        prompt: 'Choose creatures with total mana value 4 or less.',
        from: { cards: { player: 'you', zones: [{ zone: 'graveyard', where: { types: ['Creature'] } }] } },
        min: 0,
        max: 2,
        listedMaxTotalManaValue: 4,
        bind: 'pickedBudget',
      },
    ])
    const budgetWait = runContinuation({ seats, turnState, stackObject: stackObj, events: [] }, contBudget)
    expect(budgetWait.status).toBe('waiting')
    contBudget.answer = { type: 'chooseObjects', cardIds: ['gy-1', 'gy-3'] } // total MV = 6 > 4
    contBudget.pending = null
    const budgetBad = runContinuation({ seats, turnState, stackObject: stackObj, events: [] }, contBudget)
    expect(budgetBad.status).not.toBe('done')

    // 7c: holdDiesReplacements survives a pause inside a simultaneous forEach destroy loop
    const sourceWatcher = { id: 'my-kalitas', name: 'Watcher', type_line: 'Creature — Vampire', power: '3', toughness: '4', ownerSeatId: 1 }
    const victim = { id: 'opp-c1', name: 'Goblin Piker', type_line: 'Creature — Goblin', power: '2', toughness: '1', ownerSeatId: 2 }
    const s1 = makeSeat(1, { battlefieldCards: [sourceWatcher] })
    const s2 = makeSeat(2, { battlefieldCards: [victim] })
    const tsHold: Record<string, any> = makeTurnState({
      replacementEffects: [{
        id: 'rep-kalitas-1',
        sourceCardId: 'my-kalitas',
        controllerSeatId: 1,
        eventType: 'dies',
        affected: { controller: 'opponents', types: ['Creature'] },
        operation: { type: 'moveInstead', to: 'exile' },
      }],
    })
    const holdCont = createContinuation([
      {
        do: 'forEach',
        objects: { all: { types: ['Creature'] } },
        bind: 'eachCreature',
        body: [
          { op: 'destroy', objects: { binding: 'eachCreature' } },
          { do: 'may', chooser: 'you', prompt: 'Gain 1 life?', then: [{ op: 'gainLife', players: 'you', amount: 1 }] },
        ],
      },
    ])
    // Iteration 0 destroys sourceWatcher ('my-kalitas') FIRST, then pauses on `may`!
    const r1 = runContinuation({ seats: [s1, s2], turnState: tsHold, stackObject: stackObj, events: [] }, holdCont)
    expect(r1.status).toBe('waiting')
    expect(s1.battlefieldCards).toHaveLength(0)

    // Remove live replacementEffects (simulating the watcher permanent having left the battlefield)
    // AND shallow-spread turnState across the decision round-trip, then resume iteration 1 (destroys 'opp-c1'):
    holdCont.answer = { type: 'yesNo', value: false }
    holdCont.pending = null
    const tsAfterSpread = { ...tsHold, replacementEffects: [] }
    const r2 = runContinuation({ seats: [s1, s2], turnState: tsAfterSpread, stackObject: stackObj, events: [] }, holdCont)
    expect(r2.status).toBe('waiting')
    // Because dies replacements were held at the start of simultaneous forEach and preserved across the pause,
    // opp-c1 is STILL exiled instead of dying to graveyard!
    expect(s2.exileCards.map((c: { id: string }) => c.id)).toContain('opp-c1')
  })

  it('8. evaluates PLAYER_FILTER.withCounter across standard and custom player counters', () => {
    const poisoned = makeSeat(1, { poisonCounters: 2 })
    const energized = makeSeat(2, { energyCounters: 3 })
    const ticketed = makeSeat(3, { ticketCounters: 1 })
    const custom = makeSeat(4, { counters: { acorn: 5 } })
    const clean = makeSeat(5)
    const ctx = {
      seats: [poisoned, energized, ticketed, custom, clean],
      turnState: makeTurnState(),
      bindings: {},
      subject: null,
      stackObject: { controllerSeatId: 1 },
    }

    expect(matchesPlayer(ctx, poisoned, { withCounter: 'poison' })).toBe(true)
    expect(matchesPlayer(ctx, clean, { withCounter: 'poison' })).toBe(false)
    expect(matchesPlayer(ctx, energized, { withCounter: 'energy' })).toBe(true)
    expect(matchesPlayer(ctx, ticketed, { withCounter: 'ticket' })).toBe(true)
    expect(matchesPlayer(ctx, custom, { withCounter: 'acorn' })).toBe(true)
  })

  it('9. rejects empty {} in QUANTITY.check and evaluates timesKickedOf', () => {
    expect(QUANTITY.check({})).not.toBeNull()
    expect(QUANTITY.check({ timesKickedOf: { cardSnapshot: { multikickerCount: 3 } } })).toBeNull()

    const ctx = {
      seats: [makeSeat(1)],
      turnState: makeTurnState(),
      bindings: {},
      subject: null,
      stackObject: { controllerSeatId: 1 },
    }
    expect(evaluateQuantity(ctx, { timesKickedOf: { cardSnapshot: { multikickerCount: 3 } } })).toBe(3)
  })

  it('10. does not mutate adaptAsNoPlusOneUses during read-only filter probes and reads getCounterAmount in linkedControlIsOver', () => {
    const creature = {
      id: 'adapt-c1',
      name: 'Pteramander',
      type_line: 'Creature — Salamander Drake',
      plusOneCounters: 2,
      adaptAsNoPlusOneUses: 1,
      adaptAsNoPlusOneTurnNumber: 2,
      ownerSeatId: 1,
    }
    const seat1 = makeSeat(1, { battlefieldCards: [creature] })
    const seats = [seat1]
    const turnState = makeTurnState()
    const ctx = {
      seats,
      turnState,
      bindings: {},
      subject: null,
      stackObject: { controllerSeatId: 1, sourceCardId: 'adapt-c1', label: 'Adapt 2' },
    }

    // Multiple read-only probes must NOT decrement adaptAsNoPlusOneUses
    expect(matchesObject(ctx, creature, seat1, { counters: { type: '+1/+1', count: { eq: 0 } } })).toBe(true)
    expect(matchesObject(ctx, creature, seat1, { counters: { type: '+1/+1', count: { eq: 0 } } })).toBe(true)
    expect(creature.adaptAsNoPlusOneUses).toBe(1)

    // Resolving an Adapt activated ability consumes 1 use on completion
    const stackObject = {
      id: 'adapt-ability-1',
      kind: 'activatedAbility',
      label: 'Adapt 2',
      controllerSeatId: 1,
      sourceCardId: 'adapt-c1',
      instructions: [{
        type: PROGRAM_INSTRUCTION_TYPE,
        program: [{
          do: 'if',
          condition: {
            objects: { source: true },
            match: { counters: { type: '+1/+1', count: { eq: 0 } } },
          },
          then: [{ op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 2 }],
        }],
      }],
    }
    turnState.stack = [stackObject]
    const err = executeLegacyInstruction(seats, turnState, stackObject, stackObject.instructions[0], [], true)
    expect(err).toBeNull()
    expect(creature.plusOneCounters).toBe(4)
    expect(creature.adaptAsNoPlusOneUses).toBe(0)

    // linkedControlIsOver checks getCounterAmount (e.g. counters['coin'] or plusOneCounters)
    const checkOver = linkedControlIsOver(seats, turnState, (c: unknown) => deriveCardCharacteristics(c, [], seats, turnState))
    expect(checkOver({ controlLinkedWhileHasCounter: '+1/+1' }, creature)).toBe(false)
    expect(checkOver({ controlLinkedWhileHasCounter: 'coin' }, { id: 'x', counters: { coin: 1 } })).toBe(false)
    expect(checkOver({ controlLinkedWhileHasCounter: 'coin' }, { id: 'y', counters: {} })).toBe(true)
  })

  it('11. prevents mustCast softlocks in cast-offer-legality and backtracks overlapping target assignments', () => {
    // 11a: backtracking target assignment where slot 0 accepts [t1, t2] and slot 1 accepts [t1]
    expect(
      hasDistinctTargetAssignment(
        [
          { minNeeded: 1, maxAllowed: 1, candidates: ['card:t1', 'card:t2'] },
          { minNeeded: 1, maxAllowed: 1, candidates: ['card:t1'] },
        ],
        0,
        new Set(),
      ),
    ).toBe(true)

    const bolt = {
      id: 'bolt-1',
      name: 'Lightning Bolt',
      type_line: 'Instant',
      mana_cost: '{R}',
      cmc: 1,
      oracle_text: 'Lightning Bolt deals 3 damage to any target.',
      ownerSeatId: 1,
    }
    const bear = { id: 'b-1', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', ownerSeatId: 1 }

    // 11b: opponentGainsLife additional cost blocked by opponent cantGainLife -> canDeclineCastOffer === true
    const seat1 = makeSeat(1, { exileCards: [bolt], battlefieldCards: [bear] })
    const seat2 = makeSeat(2)
    const turnStateBlocked = makeTurnState({
      playerEffects: [{ kind: 'cantGainLife', seatId: 2, expires: 'endOfTurn', createdTurnNumber: 2 }],
    })
    const offerOpponentLife = {
      type: 'castOffer',
      chooserSeatId: 1,
      sourceZone: 'exile',
      mustCast: true,
      options: [{
        id: 'bolt-1',
        name: 'Lightning Bolt',
        zone: 'exile',
        seatId: 1,
        free: true,
        costParts: [{ opponentGainsLife: 3 }],
      }],
    }
    expect(canDeclineCastOffer([seat1, seat2], turnStateBlocked, offerOpponentLife)).toBe(true)
    expect(canDeclineCastOffer([seat1, seat2], makeTurnState(), offerOpponentLife)).toBe(false)

    // 11c: anyNumber totalAtLeast (Collect Evidence 6) with only MV 4 in graveyard -> canDeclineCastOffer === true
    const gyCard = { id: 'gy-mv4', name: 'Hill Giant', type_line: 'Creature — Giant', cmc: 4, mana_cost: '{3}{R}', ownerSeatId: 1 }
    const seatEvidence = makeSeat(1, {
      exileCards: [bolt],
      battlefieldCards: [bear],
      graveyardCards: [gyCard],
    })
    const offerEvidence = {
      type: 'castOffer',
      chooserSeatId: 1,
      sourceZone: 'exile',
      mustCast: true,
      options: [{
        id: 'bolt-1',
        name: 'Lightning Bolt',
        zone: 'exile',
        seatId: 1,
        free: true,
        costParts: [{
          exileFromGraveyard: {
            anyNumber: true,
            filter: {},
            totalAtLeast: { stat: 'manaValue', amount: 6 },
          },
        }],
      }],
    }
    expect(canDeclineCastOffer([seatEvidence, seat2], makeTurnState(), offerEvidence)).toBe(true)

    // 11d: two sacrifice cost parts competing for the only creature on battlefield -> canDeclineCastOffer === true
    const seatOneSac = makeSeat(1, { exileCards: [bolt], battlefieldCards: [bear] })
    const offerDoubleSac = {
      type: 'castOffer',
      chooserSeatId: 1,
      sourceZone: 'exile',
      mustCast: true,
      options: [{
        id: 'bolt-1',
        name: 'Lightning Bolt',
        zone: 'exile',
        seatId: 1,
        free: true,
        costParts: [
          { sacrifice: { count: 1, filter: { types: ['Creature'] } } },
          { sacrifice: { count: 1, filter: { types: ['Creature'] } } },
        ],
      }],
    }
    expect(canDeclineCastOffer([seatOneSac, seat2], makeTurnState(), offerDoubleSac)).toBe(true)
  })

  it('12. uses derived characteristics in filters, aggregates, conditions, and sticker layers', () => {
    const perm = {
      id: 'perm-1',
      name: 'Grizzly Bears',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '2',
      ownerSeatId: 1,
    }
    const chooserSource = {
      id: 'src-1',
      name: 'Metallic Mimic',
      type_line: 'Artifact Creature — Shapeshifter',
      chosenCreatureType: 'Goblin',
      ownerSeatId: 1,
    }
    const seat1 = makeSeat(1, { battlefieldCards: [perm, chooserSource] })
    const seats = [seat1]
    const turnState = makeTurnState({
      continuousEffects: [
        {
          id: 'eff-type-1',
          sourceCardId: 'src-1',
          controllerSeatId: 1,
          targetCardId: 'perm-1',
          layer: 'type',
          duration: 'untilEndOfTurn',
          timestamp: 1,
          operation: { type: 'addCardType', cardType: 'Artifact' },
        },
        {
          id: 'eff-sub-1',
          sourceCardId: 'src-1',
          controllerSeatId: 1,
          targetCardId: 'perm-1',
          layer: 'type',
          duration: 'untilEndOfTurn',
          timestamp: 2,
          operation: { type: 'addSubtype', subtype: 'Goblin' },
        },
      ],
    })
    const ctx = {
      seats,
      turnState,
      bindings: {},
      subject: null,
      stackObject: { controllerSeatId: 1, sourceCardId: 'src-1' },
    }

    expect(matchesObject(ctx, perm, seat1, { historic: true })).toBe(true)
    expect(matchesObject(ctx, perm, seat1, { hasChosenCreatureType: true })).toBe(true)

    // Sticker layer effect builds Layer 7b (71) P&T sticker effect
    const animatedRelic = {
      id: 'relic-1',
      name: 'Darksteel Relic',
      type_line: 'Artifact',
      stickers: [{ kind: 'pt', power: 5, toughness: 5, timestamp: 10 }],
    }
    const ptStickerEffects = buildStickerLayerEffects(animatedRelic, seats, () => false)
    expect(ptStickerEffects.some((e: { layer: number; stickerKind: string }) => e.layer === 71 && e.stickerKind === 'pt')).toBe(true)
  })

  it('13. handles playerToRight, votersInOrder reversed turn order, 0-seat aggregates, afterCombat endStep, unknown fact, parsePrintedManaCost, and activatedAbility limits', () => {
    // playerToRight with 1 live seat -> null (does not wrap to self)
    const oneSeatCtx = {
      seats: [makeSeat(1)],
      turnState: makeTurnState(),
      bindings: {},
      subject: null,
      stackObject: { controllerSeatId: 1 },
    }
    expect(resolvePlayer(oneSeatCtx, 'playerToRight')).toBeNull()

    // playerToRight with unclaimed AI/synthetic seats (anyClaimed === false)
    const unclaimedSeats = [
      makeSeat(1, { resumeToken: null }),
      makeSeat(2, { resumeToken: null }),
      makeSeat(3, { resumeToken: null }),
    ]
    const threeSeatCtx = {
      seats: unclaimedSeats,
      turnState: makeTurnState(),
      bindings: {},
      subject: null,
      stackObject: { controllerSeatId: 1 },
    }
    expect(resolvePlayer(threeSeatCtx, 'playerToRight')?.id).toBe(3)

    // vote decision respects turnOrderReversed
    const voteTurnState = makeTurnState({ activeSeatId: 1, turnOrderReversed: true })
    const voteCont = createContinuation([
      {
        do: 'vote',
        prompt: 'Vote Grace or Condemnation.',
        choices: [
          { value: 'grace', label: 'Grace' },
          { value: 'condemnation', label: 'Condemnation' },
        ],
        bind: 'votes',
      },
    ])
    const voteRes = runContinuation(
      { seats: unclaimedSeats, turnState: voteTurnState, stackObject: { controllerSeatId: 1 }, events: [] },
      voteCont,
    )
    expect(voteRes.status).toBe('waiting')
    expect(voteRes.decision?.chooserSeatId).toBe(1)
    // First voter answers -> next voter in reversed order from seat 1 among [1, 2, 3] is seat 3!
    voteCont.answer = { type: 'chooseOption', value: 'grace' }
    voteCont.pending = null
    const voteRes2 = runContinuation(
      { seats: unclaimedSeats, turnState: voteTurnState, stackObject: { controllerSeatId: 1 }, events: [] },
      voteCont,
    )
    expect(voteRes2.status).toBe('waiting')
    expect(voteRes2.decision?.chooserSeatId).toBe(3)

    // 0 live seats -> highestLifeTotal & lowestLifeTotal return 0 (never -Infinity / +Infinity)
    const deadCtx = {
      seats: [makeSeat(1, { isEliminated: true })],
      turnState: makeTurnState(),
      bindings: {},
      subject: null,
      stackObject: { controllerSeatId: 1 },
    }
    expect(evaluateQuantity(deadCtx, { highestLifeTotal: true })).toBe(0)
    expect(evaluateQuantity(deadCtx, { lowestLifeTotal: true })).toBe(0)

    // afterCombat accepts 'endStep' and unknown condition.fact returns false
    const endStepCtx = {
      seats: [makeSeat(1)],
      turnState: makeTurnState({
        step: 'endStep',
        handSizeAtTurnStartBySeatId: { 1: 3 },
      }),
      bindings: {},
      subject: null,
      stackObject: { controllerSeatId: 1 },
    }
    expect(evaluateCondition(endStepCtx, { fact: 'afterCombat' })).toBe(true)
    expect(evaluateCondition(endStepCtx, { fact: 'handNonemptyAtTurnStart' })).toBe(true)
    expect(evaluateCondition(endStepCtx, { fact: 'nonexistentFactName' } as any)).toBe(false)

    // parsePrintedManaCost parses {2/C}, {C/P}, and {S}
    const parsedCost = parsePrintedManaCost('{2/C}{C/P}{S}')
    expect(parsedCost).not.toBeNull()
    expect(parsedCost.snow).toBe(1)
    expect(parsedCost[PRINTED_MANA_HYBRID_SYM].hybrid).toEqual([
      ['colorless', 'generic2'],
      ['colorless', 'life2'],
    ])

    // activatedAbility preserves onlyOncePerObject and maxPerTurn on non-mana abilities
    const builtAct = activatedAbility({
      kind: 'activated',
      cost: { manaCost: { generic: 1 } },
      onlyOncePerObject: true,
      maxPerTurn: 3,
      effect: [{ op: 'draw', players: 'you', amount: 1 }],
    })
    expect(builtAct.onlyOncePerObject).toBe(true)
    expect(builtAct.maxPerTurn).toBe(3)
  })

  it('14. tightens card-script-validator for extension paths, activated limits, mode conditions, chapter modesAtRandom, and entryProgram/turnedFaceUpProgram', () => {
    const baseDef = (faceOverrides: Record<string, unknown>, abilities: unknown[] = []) => ({
      name: 'Test Card',
      oracleText: 'Test',
      profile: VALID_PROFILE,
      faces: [{
        name: 'Test Card',
        oracleText: 'Test',
        typeLine: 'Creature — Test',
        manaCost: '{1}{W}',
        permanentSpell: { permanentType: 'creature', manaCost: { generic: 1, white: 1 } },
        abilities,
        ...faceOverrides,
      }],
    })

    // 14a: extensionError passes clean dot path without duplicating prefix
    const badProto = validateCardScriptDefinition(
      baseDef({ permanentSpell: { permanentType: 'creature', manaCost: { generic: 3 }, prototype: { power: -1 } } }),
    )
    expect(badProto).toContain('definition.faces[0].permanentSpell.prototype')
    expect(badProto).not.toContain('permanentSpell.prototype: definition.faces[0].permanentSpell.prototype')

    // 14b: maxPerTurn and onlyOncePerObject accepted on activated abilities; non-boolean onlyOncePerObject rejected
    expect(
      validateCardScriptDefinition(
        baseDef({}, [{
          kind: 'activated',
          cost: { manaCost: { generic: 1 } },
          maxPerTurn: 2,
          onlyOncePerObject: true,
          effect: [{ type: PROGRAM_INSTRUCTION_TYPE, program: [{ op: 'draw', players: 'you', amount: 1 }] }],
        }]),
      ),
    ).toBeNull()
    expect(
      validateCardScriptDefinition(
        baseDef({}, [{
          kind: 'activated',
          cost: { manaCost: { generic: 1 } },
          onlyOncePerObject: 'yes',
          effect: [{ type: PROGRAM_INSTRUCTION_TYPE, program: [{ op: 'draw', players: 'you', amount: 1 }] }],
        }]),
      ),
    ).toContain('onlyOncePerObject')

    // 14c: mode.condition validated via CONDITION.check
    expect(
      validateCardScriptDefinition(
        baseDef({}, [{
          kind: 'triggered',
          trigger: 'selfEnters',
          modes: [
            {
              label: 'Bad cond',
              condition: { totallyInvalidConditionKey: true },
              effect: [{ type: PROGRAM_INSTRUCTION_TYPE, program: [{ op: 'draw', players: 'you', amount: 1 }] }],
            },
            {
              label: 'Good',
              effect: [{ type: PROGRAM_INSTRUCTION_TYPE, program: [{ op: 'gainLife', players: 'you', amount: 2 }] }],
            },
          ],
          effect: [],
        }]),
      ),
    ).toContain('modes[0].condition')
    expect(CONDITION.check({ fact: 'afterCombat' })).toBeNull()

    // 14d: chapter modesAtRandom count validated against modes length
    expect(
      validateCardScriptDefinition({
        name: 'Random Saga',
        oracleText: 'Test',
        profile: VALID_PROFILE,
        faces: [{
          name: 'Random Saga',
          oracleText: 'Test',
          typeLine: 'Enchantment — Saga',
          manaCost: '{2}{R}',
          permanentSpell: { permanentType: 'enchantment', manaCost: { generic: 2, red: 1 } },
          abilities: [{
            kind: 'chapter',
            chapters: [1],
            modesAtRandom: { count: 5 },
            modes: [
              { label: 'One', effect: [{ type: PROGRAM_INSTRUCTION_TYPE, program: [{ op: 'gainLife', players: 'you', amount: 1 }] }] },
              { label: 'Two', effect: [{ type: PROGRAM_INSTRUCTION_TYPE, program: [{ op: 'gainLife', players: 'you', amount: 2 }] }] },
            ],
            effect: [],
          }],
        }],
      }),
    ).toContain('modesAtRandom')

    // 14e: entryProgram & turnedFaceUpProgram validate inner program steps
    expect(
      validateCardScriptDefinition(
        baseDef({
          permanentSpell: {
            permanentType: 'creature',
            manaCost: { generic: 2 },
            entryProgram: { type: PROGRAM_INSTRUCTION_TYPE, label: 'Enter', program: [{ op: 'notARealEngineOp' }] },
          },
        }),
      ),
    ).toContain('entryProgram: program[0]')
    expect(
      validateCardScriptDefinition(
        baseDef({
          permanentSpell: {
            permanentType: 'creature',
            manaCost: { generic: 2 },
            turnedFaceUpProgram: { type: PROGRAM_INSTRUCTION_TYPE, label: 'Flip', program: [{ op: 'notARealEngineOp' }] },
          },
        }),
      ),
    ).toContain('turnedFaceUpProgram: program[0]')
  })
})
