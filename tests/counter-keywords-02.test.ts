import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { compiled, legacy } from './support/compiled'
import { answerProliferate } from './support/table-helpers'
import {
  activateKeywordAbility,
  castSpell,
  deriveCardCharacteristics,
  expireEndOfTurnEffects,
  performStateBasedActions,
  putObjectOnStack,
  queueTriggeredAbilities,
  resolveWardPayment,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  advanceCombatStep,
  declareBlocker,
  passPriority,
  resolveCombatDamage,
} from '../server/combat-rules.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { amassProgram } from '../server/engine/common-programs.mjs'

function createSeats(): any {
  return [
    {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 40,
      mainDeck: [],
      handCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      battlefieldCards: [],
      graveyardCards: [],
      graveyardCount: 0,
    },
    {
      id: 2,
      resumeToken: 'two',
      lifeTotal: 40,
      mainDeck: [],
      handCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      battlefieldCards: [],
      graveyardCards: [],
      graveyardCount: 0,
    },
  ]
}

function createCreature(id: string, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    name: id,
    ownerSeatId: 1,
    type_line: 'Creature — Test',
    power: '2',
    toughness: '2',
    keywords: [],
    rotation: 0,
    ...overrides,
  }
}

function createTurnState(overrides: Record<string, unknown> = {}): any {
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

function startWardPayment(casterSeatId = 2) {
  const seats = createSeats()
  const wardedCreature = createCreature('warded-creature', {
    keywords: ['Ward'],
    keywordValues: { Ward: 2 },
  })
  seats[0].battlefieldCards.push(wardedCreature)
  const spell = {
    id: 'ward-targeting-spell',
    name: 'Ward Test Spell',
    type_line: 'Instant',
    keywords: [],
  }
  seats[casterSeatId - 1].handCards.push(spell)
  const state = createTurnState({ prioritySeatId: casterSeatId })
  const cast = castSpell(seats, state, casterSeatId, spell.id, {
    speed: 'instant',
    targetKind: 'creature',
    manaCost: { generic: 0 },
    instructions: [compiled({ type: 'dealDamage', targetCardId: 'targetCard', amount: 1 })],
  }, { targetCardId: wardedCreature.id }, getBattlefieldTriggeredAbilities)
  return { seats, state, cast }
}

describe('counter keywords', () => {
  it('does not trigger Undying or Persist when the corresponding counter was present at death', () => {
    for (const [keyword, counterType] of [['Undying', 'plusOne'], ['Persist', 'minusOne']]) {
      const seats = createSeats()
      const hasPlusOneCounter = counterType === 'plusOne'
      const card = createCreature(`no-${keyword.toLowerCase()}`, {
        keywords: [keyword],
        plusOneCounters: hasPlusOneCounter ? 1 : 0,
        minusOneCounters: hasPlusOneCounter ? 0 : 1,
        damageMarked: hasPlusOneCounter ? 3 : 1,
      })
      seats[0].battlefieldCards.push(card)
      const state = createTurnState()
      const actions = performStateBasedActions(seats, state)

      expect(queueTriggeredAbilities(seats, state, actions.events, getBattlefieldTriggeredAbilities)).toBe(0)
      expect(seats[0].graveyardCards).toContain(card)
    }
  })

  it.each([
    ['Undying', 'plusOne'],
    ['Persist', 'minusOne'],
  ])('%s also triggers when the creature is destroyed by an effect', (keyword, counterType) => {
    const seats = createSeats()
    const card = createCreature(`destroy-${keyword.toLowerCase()}`, { keywords: [keyword] })
    seats[0].battlefieldCards.push(card)
    const state = createTurnState()
    putObjectOnStack(seats, state, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      label: 'Destroy that creature',
      instructions: [compiled({ type: 'destroyCreature', targetCardId: card.id })],
    })

    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).queuedTriggerCount).toBe(1)
    resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)

    expect(seats[0].battlefieldCards[0]).toMatchObject({
      id: card.id,
      plusOneCounters: counterType === 'plusOne' ? 1 : 0,
      minusOneCounters: counterType === 'minusOne' ? 1 : 0,
    })
  })

  it('annihilates matching +1/+1 and -1/-1 counters as a state-based action', () => {
    const seats = createSeats()
    const card = createCreature('countered', { plusOneCounters: 2, minusOneCounters: 1 })
    seats[0].battlefieldCards.push(card)

    performStateBasedActions(seats, createTurnState())

    expect(card).toMatchObject({ plusOneCounters: 1, minusOneCounters: 0 })
    expect(deriveCardCharacteristics(card)).toMatchObject({ power: 3, toughness: 3 })
  })

  it('applies Wither spell damage as -1/-1 counters instead of marked damage', () => {
    const seats = createSeats()
    const witherSpell = {
      id: 'wither-spell',
      name: 'Withering Bolt',
      type_line: 'Instant',
      keywords: ['Wither'],
    }
    const target = createCreature('target')
    seats[0].handCards.push(witherSpell)
    seats[0].manaCounters.red = 1
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()
    const definition = {
      speed: 'instant',
      targetKind: 'creature',
      manaCost: { red: 1 },
      instructions: [compiled({ type: 'dealDamage', amount: 1, targetCardId: 'targetCard' })],
    }

    const cast = castSpell(seats, state, 1, witherSpell.id, definition, { targetCardId: target.id })
    expect(cast.ok).toBe(true)
    resolveTopOfStack(seats, state)

    expect(target.minusOneCounters).toBe(1)
    expect(target.damageMarked).toBeUndefined()
    expect(deriveCardCharacteristics(target)).toMatchObject({ power: 1, toughness: 1 })
  })

  it('turns combat damage from a Wither creature into -1/-1 counters', () => {
    const seats = createSeats()
    const attacker = createCreature('wither-attacker', { keywords: ['Wither'] })
    const blocker = createCreature('wither-target', { power: '0' })
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(blocker)
    const state = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
      blockers: [{ cardId: blocker.id, attackerId: attacker.id }],
    })

    const result = resolveCombatDamage(seats, state, getBattlefieldTriggeredAbilities)

    expect(result.ok).toBe(true)
    expect(seats[1].battlefieldCards).toHaveLength(0)
    expect(result.destroyedCards).toContainEqual(expect.objectContaining({
      cardId: blocker.id,
      minusOneCounters: 2,
      reason: 'zero-toughness',
    }))
  })

  it('makes Infect convert player damage to poison and creature damage to -1/-1 counters', () => {
    const playerDamageSeats = createSeats()
    const infectSpell = {
      id: 'infect-spell',
      name: 'Infecting Bolt',
      type_line: 'Instant',
      keywords: ['Infect'],
    }
    playerDamageSeats[0].handCards.push(infectSpell)
    playerDamageSeats[0].manaCounters.red = 1
    const state = createTurnState()
    const definition = {
      speed: 'instant',
      targetKind: 'creatureOrPlayer',
      manaCost: { red: 1 },
      instructions: [compiled({ type: 'dealDamage', amount: 10, targetSeatId: 'targetSeat' })],
    }
    const cast = castSpell(playerDamageSeats, state, 1, infectSpell.id, definition, { targetSeatId: 2 })
    expect(cast.ok).toBe(true)
    const resolution = resolveTopOfStack(playerDamageSeats, state)

    expect(playerDamageSeats[1]).toMatchObject({
      lifeTotal: 40,
      poisonCounters: 10,
      isEliminated: true,
    })
    expect(resolution.stateBasedActions.events).toContainEqual(expect.objectContaining({
      type: 'player-lost',
      seatId: 2,
      reason: 'poison',
    }))

    const creatureSeats = createSeats()
    const attacker = createCreature('infect-attacker', { keywords: ['Infect'] })
    const blocker = createCreature('infect-blocker', { power: '0', toughness: '3' })
    creatureSeats[0].battlefieldCards.push(attacker)
    creatureSeats[1].battlefieldCards.push(blocker)
    const combatState = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
      blockers: [{ cardId: blocker.id, attackerId: attacker.id }],
    })

    resolveCombatDamage(creatureSeats, combatState)
    expect(blocker).toMatchObject({ minusOneCounters: 2 })
    expect(deriveCardCharacteristics(blocker)).toMatchObject({ power: -2, toughness: 1 })
  })

  it('adds Toxic counters while combat damage still reduces the player’s life', () => {
    const seats = createSeats()
    const attacker = createCreature('toxic-attacker', {
      keywords: ['Toxic'],
      keywordValues: { Toxic: 2 },
    })
    seats[0].battlefieldCards.push(attacker)
    const state = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
    })

    const result = resolveCombatDamage(seats, state)

    expect(result.ok).toBe(true)
    expect(seats[1]).toMatchObject({ lifeTotal: 38, poisonCounters: 2 })
  })

  it('queues Afflict and Bushido from a finalized blocker assignment', () => {
    const seats = createSeats()
    const attacker = createCreature('afflict-bushido', {
      keywords: ['Afflict', 'Bushido'],
      keywordValues: { Afflict: 2, Bushido: 1 },
    })
    const blocker = createCreature('blocker')
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(blocker)
    const state = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
      blockers: [{ cardId: blocker.id, attackerId: attacker.id }],
    })

    const firstPass = passPriority(seats, state, 1, getBattlefieldTriggeredAbilities)
    const finalized = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)

    expect(finalized).toMatchObject({ ok: true, queuedTriggerCount: 2 })
    resolveTopOfStack(seats, finalized.turnState, getBattlefieldTriggeredAbilities)
    resolveTopOfStack(seats, finalized.turnState, getBattlefieldTriggeredAbilities)
    expect(seats[1].lifeTotal).toBe(38)
    expect(deriveCardCharacteristics(attacker, finalized.turnState.continuousEffects, seats))
      .toMatchObject({ power: 3, toughness: 3 })
  })

  it('applies Rampage for each blocker beyond the first', () => {
    const seats = createSeats()
    const attacker = createCreature('rampage-attacker', {
      keywords: ['Rampage'],
      keywordValues: { Rampage: 2 },
    })
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(createCreature('first-blocker'), createCreature('second-blocker'))
    const state = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
      blockers: [
        { cardId: 'first-blocker', attackerId: attacker.id },
        { cardId: 'second-blocker', attackerId: attacker.id },
      ],
    })

    const firstPass = passPriority(seats, state, 1, getBattlefieldTriggeredAbilities)
    const finalized = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)
    expect(finalized.queuedTriggerCount).toBe(1)
    resolveTopOfStack(seats, finalized.turnState, getBattlefieldTriggeredAbilities)

    expect(deriveCardCharacteristics(attacker, finalized.turnState.continuousEffects, seats))
      .toMatchObject({ power: 4, toughness: 4 })
  })

  it('reports missing numeric keyword data instead of silently skipping the ability', () => {
    const seats = createSeats()
    const attacker = createCreature('missing-afflict-value', { keywords: ['Afflict'] })
    const blocker = createCreature('blocker')
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(blocker)
    const state = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
      blockers: [{ cardId: blocker.id, attackerId: attacker.id }],
    })

    const firstPass = passPriority(seats, state, 1, getBattlefieldTriggeredAbilities)
    const result = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)

    expect(result).toMatchObject({
      ok: false,
      error: 'missing-afflict-value needs a structured Afflict value to use its rules.',
    })
  })

  it('queues Ward only when an opponent casts a spell targeting its creature', () => {
    const opponentCast = startWardPayment()
    expect(opponentCast.cast).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    expect(opponentCast.state.stack).toHaveLength(2)
    expect(resolveTopOfStack(opponentCast.seats, opponentCast.state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true })
    expect(opponentCast.state.pendingWardPayment).toEqual({
      targetStackObjectId: opponentCast.state.stack[0].id,
      payerSeatId: 2,
      amount: 2,
    })

    const ownCast = startWardPayment(1)
    expect(ownCast.cast).toMatchObject({ ok: true, queuedTriggerCount: 0 })
    expect(ownCast.state.stack).toHaveLength(1)
  })

  it('requires an explicit Ward choice, spends generic mana, or counters the spell', () => {
    const paying = startWardPayment()
    expect(paying.cast.ok).toBe(true)
    resolveTopOfStack(paying.seats, paying.state, getBattlefieldTriggeredAbilities)
    expect(resolveWardPayment(paying.seats, paying.state, 2, true))
      .toMatchObject({ ok: false, error: 'You do not have enough mana to pay this Ward cost.' })
    expect(paying.state.pendingWardPayment).not.toBeNull()
    paying.seats[1].battlefieldCards.push(
      { id: 'ward-island', name: 'Island', type_line: 'Basic Land — Island', rotation: 0 },
      { id: 'ward-forest', name: 'Forest', type_line: 'Basic Land — Forest', rotation: 0 },
    )
    expect(tapBasicLandForMana(paying.seats, paying.state, 2, 'ward-island').ok).toBe(true)
    expect(tapBasicLandForMana(paying.seats, paying.state, 2, 'ward-forest').ok).toBe(true)
    expect(passPriority(paying.seats, paying.state, 2, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: false })
    expect(advanceCombatStep(paying.seats, paying.state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: false })
    expect(putObjectOnStack(paying.seats, paying.state, 2, {
      kind: 'activatedAbility',
      controllerSeatId: 2,
      label: 'Unrelated ability',
      instructions: [],
    })).toMatchObject({ ok: false })

    expect(resolveWardPayment(paying.seats, paying.state, 2, true)).toMatchObject({ ok: true, paid: true })
    expect(paying.seats[1].manaCounters).toEqual({
      white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
    })
    expect(paying.state.stack).toHaveLength(1)
    expect(paying.state.pendingWardPayment).toBeNull()

    const declining = startWardPayment()
    resolveTopOfStack(declining.seats, declining.state, getBattlefieldTriggeredAbilities)
    expect(resolveWardPayment(declining.seats, declining.state, 2, false))
      .toMatchObject({ ok: true, paid: false, counteredCardName: 'Ward Test Spell' })
    expect(declining.state.stack).toHaveLength(0)
    expect(declining.seats[1].graveyardCards).toContainEqual(expect.objectContaining({
      id: 'ward-targeting-spell',
    }))
  })

  it('prevents the specified amount of damage with Absorb', () => {
    const seats = createSeats()
    const attacker = createCreature('absorb-attacker', {
      power: '4',
      toughness: '6',
      ownerSeatId: 1,
    })
    const blocker = createCreature('absorb-blocker', {
      power: '1',
      toughness: '6',
      ownerSeatId: 2,
      keywords: ['Absorb'],
      keywordValues: { Absorb: 2 },
    })
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(blocker)
    const state = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
      blockers: [{ cardId: blocker.id, attackerId: attacker.id }],
    })

    expect(resolveCombatDamage(seats, state).ok).toBe(true)
    expect(blocker.damageMarked).toBe(2)
    expect(attacker.damageMarked).toBe(1)
  })

  it('validates Bargain, sacrifices its permanent, and uses the bargained effect', () => {
    const seats = createSeats()
    const target = createCreature('bargain-target', {
      ownerSeatId: 2,
      power: '4',
      toughness: '4',
    })
    const land = { id: 'bargain-land', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1 }
    const artifact = { id: 'bargain-artifact', name: 'Clue', type_line: 'Artifact Token', ownerSeatId: 1 }
    const spell = {
      id: 'candy-grapple',
      name: 'Candy Grapple',
      type_line: 'Instant',
      colors: ['B'],
      keywords: ['Bargain'],
    }
    seats[0].battlefieldCards.push(land, artifact)
    seats[1].battlefieldCards.push(target)
    seats[0].handCards.push(spell)
    seats[0].manaCounters.black = 2
    const state = createTurnState()
    const definition = getCardSpellDefinition(spell)
    expect(definition).not.toBeNull()

    expect(castSpell(
      seats,
      state,
      1,
      spell.id,
      definition!,
      { targetCardId: target.id },
      getBattlefieldTriggeredAbilities,
      { bargainSacrificeCardId: land.id },
    )).toMatchObject({
      ok: false,
      error: 'Bargain requires sacrificing an artifact, enchantment, or token you control.',
    })
    expect(seats[0].manaCounters.black).toBe(2)

    expect(castSpell(
      seats,
      state,
      1,
      spell.id,
      definition!,
      { targetCardId: target.id },
      getBattlefieldTriggeredAbilities,
      { bargainSacrificeCardId: artifact.id },
    )).toMatchObject({ ok: true })
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: artifact.id }))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: target.id }))

    const unbargainedSeats = createSeats()
    const unbargainedTarget = createCreature('unbargained-target', {
      ownerSeatId: 2,
      power: '4',
      toughness: '4',
    })
    const unbargainedSpell = { ...spell, id: 'unbargained-candy-grapple' }
    unbargainedSeats[0].handCards.push(unbargainedSpell)
    unbargainedSeats[0].manaCounters.black = 2
    unbargainedSeats[1].battlefieldCards.push(unbargainedTarget)
    const unbargainedState = createTurnState()
    expect(castSpell(unbargainedSeats, unbargainedState, 1, unbargainedSpell.id, definition!, {
      targetCardId: unbargainedTarget.id,
    })).toMatchObject({ ok: true })
    expect(resolveTopOfStack(unbargainedSeats, unbargainedState).ok).toBe(true)
    expect(deriveCardCharacteristics(
      unbargainedTarget,
      unbargainedState.continuousEffects,
      unbargainedSeats,
    )).toMatchObject({ power: 1, toughness: 1 })
  })

  it('offers Extort payment or decline when its controller casts a spell', () => {
    function createExtortChoice() {
      const seats = createSeats()
      seats[0].battlefieldCards.push(createCreature('extort-source', {
        name: 'Basilica Screecher',
        keywords: ['Extort'],
      }))
      const spell = {
        id: 'extort-spell',
        name: 'Divination',
        type_line: 'Sorcery',
        keywords: [],
      }
      seats[0].handCards.push(spell)
      seats[0].manaCounters.white = 3
      seats[0].manaCounters.blue = 1
      const state = createTurnState()
      const cast = castSpell(
        seats,
        state,
        1,
        spell.id,
        getCardSpellDefinition(spell)!,
        {},
        getBattlefieldTriggeredAbilities,
      )
      expect(cast.ok).toBe(true)
      const choice = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(choice.turnState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision',
        decision: { type: 'payCost', prompt: 'Extort: you may pay {W/B}.', ways: [{ value: 'white' }] } })
      return { seats, state: choice.turnState }
    }

    const paying = createExtortChoice()
    expect(resolvePendingKeywordChoice(paying.seats, paying.state, 1, { value: 'white' }).ok).toBe(true)
    expect(paying.seats[0]).toMatchObject({ lifeTotal: 41 })
    expect(paying.seats[1]).toMatchObject({ lifeTotal: 39 })
    expect(paying.seats[0].manaCounters.white).toBe(0)

    const declining = createExtortChoice()
    expect(resolvePendingKeywordChoice(declining.seats, declining.state, 1, { value: 'decline' }).ok).toBe(true)
    expect(declining.seats.map((seat) => seat.lifeTotal)).toEqual([40, 40])
  })

  it('puts Graft counters on entry and may move one to another entering creature', () => {
    const seats = createSeats()
    const spider = {
      ...createCreature('aquastrand-spider'),
      name: 'Aquastrand Spider',
      keywords: ['Graft'],
      keywordValues: { Graft: 2 },
    }
    seats[0].handCards.push(spider)
    seats[0].manaCounters.green = 4
    const state = createTurnState()

    expect(castSpell(
      seats,
      state,
      1,
      spider.id,
      getCardSpellDefinition(spider)!,
      {},
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const battlefieldSpider = seats[0].battlefieldCards.find((card) => card.id === spider.id)
    expect(battlefieldSpider?.plusOneCounters).toBe(2)

    const entrant = {
      ...createCreature('graft-entrant'),
      name: 'Grizzly Bears',
    }
    seats[0].handCards.push(entrant)
    expect(castSpell(
      seats,
      state,
      1,
      entrant.id,
      getCardSpellDefinition(entrant)!,
      {},
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)

    const graftChoice = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(graftChoice.turnState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    const response = resolvePendingKeywordChoice(seats, graftChoice.turnState, 1, { value: 'yes' })
    expect(response.ok).toBe(true)
    expect(response.turnState.stack).toHaveLength(0)
    expect(battlefieldSpider?.plusOneCounters).toBe(1)
    expect(seats[0].battlefieldCards.find((card) => card.id === entrant.id)?.plusOneCounters).toBe(1)
  })

  it('lets Mentor target a smaller attacking creature for a +1/+1 counter', () => {
    const seats = createSeats()
    const mentor = createCreature('sunhome-stalwart', {
      name: 'Sunhome Stalwart',
      power: '3',
      keywords: ['Mentor'],
    })
    const attacker = createCreature('smaller-attacker', {
      power: '2',
      toughness: '3',
    })
    seats[0].battlefieldCards.push(mentor, attacker)
    const state = createTurnState({
      step: 'declareAttackers',
      attackers: [
        { cardId: mentor.id, defenderSeatId: 2 },
        { cardId: attacker.id, defenderSeatId: 2 },
      ],
    })

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: mentor.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    // Mentor's target is chosen as its trigger goes on the stack.
    expect(triggerTargetView(state)).toMatchObject({ kind: 'triggerTarget' })
    const response = resolvePendingKeywordChoice(seats, state, 1, { value: attacker.id })
    expect(response.ok).toBe(true)
    expect(resolveTopOfStack(seats, response.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(attacker.plusOneCounters).toBe(1)
  })

  it('lets Backup grant its counters and abilities to a chosen creature', () => {
    const seats = createSeats()
    const backupCreature = createCreature('boon-bringer', {
      name: 'Boon-Bringer Valkyrie',
      keywords: ['Backup', 'Flying'],
      keywordValues: { Backup: 1 },
    })
    const target = createCreature('backup-target')
    seats[0].handCards.push(backupCreature)
    seats[0].battlefieldCards.push(target)
    seats[0].manaCounters.white = 2
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    expect(castSpell(
      seats,
      state,
      1,
      backupCreature.id,
      getCardSpellDefinition(backupCreature)!,
      {},
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    const choice = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(choice.ok).toBe(true)
    // Backup's target is chosen as its trigger goes on the stack.
    expect(triggerTargetView(choice.turnState)).toMatchObject({ kind: 'triggerTarget' })
    const response = resolvePendingKeywordChoice(seats, choice.turnState, 1, { value: target.id })
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, response.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)

    expect(target.plusOneCounters).toBe(1)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats).keywords).toContain('Flying')
    expireEndOfTurnEffects(state, seats)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats).keywords).not.toContain('Flying')
  })

  it('offers both Riot modes as the creature spell resolves', () => {
    for (const option of ['counter', 'haste'] as const) {
      const seats = createSeats()
      const spell = createCreature(`riot-${option}`, {
        name: 'Gruul Spellbreaker',
        type_line: 'Creature — Human',
        keywords: ['Riot'],
      })
      seats[0].handCards.push(spell)
      seats[0].manaCounters.red = 1
      seats[0].manaCounters.green = 1
      seats[0].manaCounters.colorless = 1
      const state = createTurnState()

      expect(castSpell(
        seats,
        state,
        1,
        spell.id,
        getCardSpellDefinition(spell)!,
        {},
        getBattlefieldTriggeredAbilities,
      ).ok).toBe(true)
      const choice = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      // Riot is chosen while the creature spell resolves, before it enters.
      expect(choice.turnState.pendingKeywordChoice?.decision?.options?.map((item: { value: string }) => item.value))
        .toEqual(['counter', 'haste'])
      expect(resolvePendingKeywordChoice(seats, choice.turnState, 1, { value: option }).ok).toBe(true)
      expect(state.stack).toHaveLength(0)

      const permanent = seats[0].battlefieldCards.find((card) => card.id === spell.id)!
      expect(permanent.plusOneCounters ?? 0).toBe(option === 'counter' ? 1 : 0)
      const keywords = deriveCardCharacteristics(permanent, state.continuousEffects, seats).keywords
      expect(keywords).toContain('Riot')
      expect(keywords.includes('Haste')).toBe(option === 'haste')
    }
  })

  it("pays Buyback independently and returns the resolved spell to its owner's hand", () => {
    const seats = createSeats()
    const spell = {
      id: 'whispers-of-the-muse',
      name: 'Whispers of the Muse',
      type_line: 'Instant',
      keywords: ['Buyback'],
    }
    seats[0].handCards.push(spell)
    seats[0].mainDeck.push({ id: 'buyback-draw', name: 'Island', type_line: 'Basic Land' })
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      spell.id,
      getCardSpellDefinition(spell)!,
      {},
      getBattlefieldTriggeredAbilities,
      { buyback: true },
    )
    expect(cast).toMatchObject({ ok: true })
    expect(state.stack[0]).toMatchObject({ buybackPaid: true })
    expect(seats[0].manaCounters.blue).toBe(0)
    expect(seats[0].manaCounters.colorless).toBe(0)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.events).toContainEqual(expect.objectContaining({
      type: 'spell-resolved',
      destination: 'hand',
    }))
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: spell.id }))
    expect(seats[0].graveyardCards).not.toContainEqual(expect.objectContaining({ id: spell.id }))

    const counteredSeats = createSeats()
    const counteredSpell = { ...spell, id: 'countered-whispers' }
    counteredSeats[0].handCards.push(counteredSpell)
    counteredSeats[0].manaCounters.blue = 1
    counteredSeats[0].manaCounters.colorless = 5
    const counteredState = createTurnState()
    const counteredCast = castSpell(
      counteredSeats,
      counteredState,
      1,
      counteredSpell.id,
      getCardSpellDefinition(counteredSpell)!,
      {},
      getBattlefieldTriggeredAbilities,
      { buyback: true },
    )
    expect(counteredCast.ok).toBe(true)
    expect(putObjectOnStack(counteredSeats, counteredState, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      label: 'Counter spell',
      instructions: [compiled({
        type: 'counterStackObject',
        stackObjectId: counteredCast.stackObject.id,
      })],
    }).ok).toBe(true)
    expect(resolveTopOfStack(counteredSeats, counteredState).ok).toBe(true)
    expect(counteredSeats[0].handCards).not.toContainEqual(expect.objectContaining({ id: counteredSpell.id }))
    expect(counteredSeats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: counteredSpell.id }))
  })

  it('exiles a resolved Rebound spell and offers its free cast at the next upkeep', () => {
    const seats = createSeats()
    const spell = {
      // RV34: Survival Cache (a Rebound sorcery without targets); Scour All Possibilities, used here before, has Flashback, not Rebound.
      id: 'survival-cache',
      name: 'Survival Cache',
      type_line: 'Sorcery',
      scryfall_uri: 'https://scryfall.com/card/roe/41/survival-cache',
      oracle_text: "You gain 2 life. Then if you have more life than an opponent, draw a card.\nRebound (If you cast this spell from your hand, exile it as it resolves. At the beginning of your next upkeep, you may cast this card from exile without paying its mana cost.)",
      mana_cost: '{2}{W}',
      keywords: ['Rebound'],
    }
    seats[0].handCards.push(spell)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    const definition = getCardSpellDefinition(spell)!

    expect(castSpell(
      seats,
      state,
      1,
      spell.id,
      { ...definition, instructions: [] },
      {},
      getBattlefieldTriggeredAbilities,
    )).toMatchObject({ ok: true })
    expect(state.stack[0].reboundOnResolve).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({
      id: spell.id,
      reboundDue: true,
      reboundControllerSeatId: 1,
    }))

    const upkeep = advanceCombatStep(seats, { ...state, step: 'untap' }, getBattlefieldTriggeredAbilities)
    expect(upkeep).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    const choice = resolveTopOfStack(seats, upkeep.turnState, getBattlefieldTriggeredAbilities)
    expect(choice.turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'castOffer',
      options: [expect.objectContaining({ id: spell.id, zone: 'exile', free: true })] })
    const recast = castSpell(seats, choice.turnState, 1, spell.id, { ...definition, instructions: [] }, {},
      getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(recast).toMatchObject({ ok: true })
    expect(recast.turnState.stack).toHaveLength(1)
    // Cast from exile, it is not exiled with rebound again.
    expect(recast.turnState.stack[0].reboundOnResolve).toBeUndefined()
    expect(seats[0].manaCounters.blue).toBe(0)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(seats[0].exileCards).not.toContainEqual(expect.objectContaining({ id: spell.id }))
    expect(recast.turnState.stack.at(-1)).toMatchObject({
      kind: 'spell',
      sourceCardId: spell.id,
    })
  })

  it('pays the Blitz cost, grants haste, and queues the next end-step sacrifice', () => {
    const seats = createSeats()
    const spell = createCreature('tenacious-underdog', {
      name: 'Tenacious Underdog',
      type_line: 'Creature — Human Warrior',
      keywords: ['Blitz'],
    })
    seats[0].handCards.push(spell)
    seats[0].mainDeck.push({ id: 'blitz-draw', name: 'Island', type_line: 'Basic Land' })
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(castSpell(
      seats,
      state,
      1,
      spell.id,
      getCardSpellDefinition(spell)!,
      {},
      getBattlefieldTriggeredAbilities,
      { blitz: true },
    )).toMatchObject({ ok: true })
    expect(seats[0].lifeTotal).toBe(38)
    expect(seats[0].manaCounters.black).toBe(0)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)

    const permanent = seats[0].battlefieldCards.find((card) => card.id === spell.id)!
    expect(deriveCardCharacteristics(permanent, state.continuousEffects, seats).keywords).toContain('Haste')
    const endStep = advanceCombatStep(
      seats,
      { ...state, step: 'postcombatMain' },
      getBattlefieldTriggeredAbilities,
    )
    expect(endStep).toMatchObject({ ok: true, queuedTriggerCount: 1, turnState: { step: 'endStep' } })
    expect(resolveTopOfStack(seats, endStep.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: spell.id }))
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: spell.id }))
    expect(endStep.turnState.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, endStep.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: 'blitz-draw' }))
  })

  it('adds Fading counters on entry, removes one each upkeep, then sacrifices without counters', () => {
    const seats = createSeats()
    const creature = createCreature('skyshroud-ridgeback', {
      name: 'Skyshroud Ridgeback',
      scryfall_uri: 'https://scryfall.com/card/nem/120/skyshroud-ridgeback',
      keywords: ['Fading'],
      keywordValues: { Fading: 2 },
    })
    seats[0].handCards.push(creature)
    seats[0].manaCounters.green = 1
    const state = createTurnState()

    expect(castSpell(seats, state, 1, creature.id, getCardSpellDefinition(creature)!, {})).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards[0].fadeCounters).toBe(2)

    for (const expectedCounters of [1, 0]) {
      const upkeep = advanceCombatStep(
        seats,
        { ...state, turnNumber: expectedCounters === 1 ? 2 : 3, step: 'untap' },
        getBattlefieldTriggeredAbilities,
      )
      expect(upkeep.queuedTriggerCount).toBe(1)
      expect(resolveTopOfStack(seats, upkeep.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].battlefieldCards[0].fadeCounters).toBe(expectedCounters)
    }

    const finalUpkeep = advanceCombatStep(
      seats,
      { ...state, turnNumber: 4, step: 'untap' },
      getBattlefieldTriggeredAbilities,
    )
    expect(resolveTopOfStack(seats, finalUpkeep.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).toHaveLength(0)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: creature.id }))
  })

  it('removes Vanishing time counters at upkeep and sacrifices when the last counter is removed', () => {
    const seats = createSeats()
    const creature = createCreature('calciderm', {
      name: 'Calciderm',
      scryfall_uri: 'https://scryfall.com/card/tsr/11/calciderm',
      type_line: 'Creature — Beast',
      power: '5',
      toughness: '5',
      keywords: ['Vanishing'],
      keywordValues: { Vanishing: 4 },
    })
    seats[0].handCards.push(creature)
    seats[0].manaCounters.white = 2
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    expect(castSpell(seats, state, 1, creature.id, getCardSpellDefinition(creature)!, {})).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const permanent = seats[0].battlefieldCards[0]
    expect(permanent.timeCounters).toBe(4)

    for (const [index, expectedCounters] of [3, 2, 1].entries()) {
      const upkeep = advanceCombatStep(
        seats,
        { ...state, turnNumber: index + 2, step: 'untap' },
        getBattlefieldTriggeredAbilities,
      )
      expect(resolveTopOfStack(seats, upkeep.turnState, getBattlefieldTriggeredAbilities))
        .toMatchObject({ ok: true, queuedTriggerCount: 0 })
      expect(permanent.timeCounters).toBe(expectedCounters)
    }

    const upkeep = advanceCombatStep(
      seats,
      { ...state, turnNumber: 5, step: 'untap' },
      getBattlefieldTriggeredAbilities,
    )
    expect(upkeep.queuedTriggerCount).toBe(1)

    const removeCounter = resolveTopOfStack(seats, upkeep.turnState, getBattlefieldTriggeredAbilities)
    expect(removeCounter).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    expect(permanent.timeCounters).toBe(0)
    expect(seats[0].battlefieldCards).toContain(permanent)
    expect(resolveTopOfStack(seats, upkeep.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(permanent)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: creature.id }))
  })

  it('pays increasing Cumulative upkeep costs or sacrifices the permanent', () => {
    const seats = createSeats()
    const remora = {
      id: 'mystic-remora',
      name: 'Mystic Remora',
      type_line: 'Enchantment',
      scryfall_uri: 'https://scryfall.com/card/dmr/59/mystic-remora',
      keywords: ['Cumulative upkeep'],
      keywordCosts: { 'Cumulative upkeep': { generic: 1 } },
    }
    seats[0].handCards.push(remora)
    seats[0].manaCounters.blue = 1
    const state = createTurnState()
    expect(castSpell(seats, state, 1, remora.id, getCardSpellDefinition(remora)!, {})).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: remora.id }))

    const firstUpkeep = advanceCombatStep(
      seats,
      { ...state, step: 'untap', turnNumber: 2 },
      getBattlefieldTriggeredAbilities,
    )
    seats[0].manaCounters.colorless = 1
    const firstChoice = resolveTopOfStack(seats, firstUpkeep.turnState, getBattlefieldTriggeredAbilities)
    expect(firstChoice.turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'payCost', mana: { generic: 1 } },
    })
    const paid = resolvePendingKeywordChoice(seats, firstChoice.turnState, 1, { value: 'pay' })
    expect(paid).toMatchObject({ ok: true })
    expect(firstChoice.turnState.stack).toHaveLength(0)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(seats[0].battlefieldCards[0].ageCounters).toBe(1)

    const secondUpkeep = advanceCombatStep(
      seats,
      { ...state, step: 'untap', turnNumber: 3 },
      getBattlefieldTriggeredAbilities,
    )
    const secondChoice = resolveTopOfStack(seats, secondUpkeep.turnState, getBattlefieldTriggeredAbilities)
    expect(secondChoice.turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'payCost', mana: { generic: 2 } },
    })
    expect(resolvePendingKeywordChoice(seats, secondChoice.turnState, 1, { value: 'decline' }).ok).toBe(true)
    expect(secondChoice.turnState.stack).toHaveLength(0)
    expect(seats[0].battlefieldCards).toHaveLength(0)
  })

  it('pays life for Cumulative upkeep on a creature', () => {
    const seats = createSeats()
    const creature = createCreature('life-upkeep-creature', {
      type_line: 'Creature — Horror',
      mana_cost: '{1}',
      keywords: ['Cumulative upkeep'],
      keywordValues: {},
      keywordCosts: { 'Cumulative upkeep': { life: 2 } },
      oracle_text: 'Cumulative upkeep—Pay 2 life. (At the beginning of your upkeep, put an age counter on this permanent, then sacrifice it unless you pay its upkeep cost for each age counter on it.)',
      card_faces: [],
      colors: [],
      produced_mana: [],
      cmc: 1,
      scryfall_uri: 'manual:life-upkeep-creature',
    })
    seats[0].handCards.push(creature)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(castSpell(seats, state, 1, creature.id, getCardSpellDefinition(creature)!, {}))
      .toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)

    const firstUpkeep = advanceCombatStep(
      seats,
      { ...state, step: 'untap', turnNumber: 2 },
      getBattlefieldTriggeredAbilities,
    )
    const firstChoice = resolveTopOfStack(seats, firstUpkeep.turnState, getBattlefieldTriggeredAbilities)
    expect(firstChoice.turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseOption', prompt: 'Pay 2 life for Cumulative upkeep, or sacrifice this permanent.' },
    })
    const firstPayment = resolvePendingKeywordChoice(
      seats,
      firstChoice.turnState,
      1,
      { value: 'pay' },
    )
    expect(firstPayment.ok).toBe(true)
    expect(firstPayment.turnState.stack).toHaveLength(0)
    expect(seats[0].lifeTotal).toBe(38)
    expect(seats[0].battlefieldCards.find((card) => card.id === creature.id)?.ageCounters).toBe(1)

    const secondUpkeep = advanceCombatStep(
      seats,
      { ...state, step: 'untap', turnNumber: 3 },
      getBattlefieldTriggeredAbilities,
    )
    const secondChoice = resolveTopOfStack(seats, secondUpkeep.turnState, getBattlefieldTriggeredAbilities)
    expect(secondChoice.turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseOption', prompt: 'Pay 4 life for Cumulative upkeep, or sacrifice this permanent.' },
    })
    const secondPayment = resolvePendingKeywordChoice(
      seats,
      secondChoice.turnState,
      1,
      { value: 'pay' },
    )
    expect(secondPayment.ok).toBe(true)
    expect(secondPayment.turnState.stack).toHaveLength(0)
    expect(seats[0].lifeTotal).toBe(34)
    expect(seats[0].battlefieldCards.find((card) => card.id === creature.id)?.ageCounters).toBe(2)
  })

  it('offers Unleash on entry and prevents a creature with its +1/+1 counter from blocking', () => {
    const seats = createSeats()
    const creature = createCreature('gore-house-chainwalker', {
      name: 'Gore-House Chainwalker',
      scryfall_uri: 'https://scryfall.com/card/rtr/96/gore-house-chainwalker',
      keywords: ['Unleash'],
    })
    seats[0].handCards.push(creature)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(castSpell(seats, state, 1, creature.id, getCardSpellDefinition(creature)!, {})).toMatchObject({ ok: true })
    const enter = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(enter).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    const choice = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(choice.turnState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(seats, choice.turnState, 1, { value: 'yes' }).ok).toBe(true)
    expect(choice.turnState.stack).toHaveLength(0)
    expect(seats[0].battlefieldCards[0].plusOneCounters).toBe(1)

    const attacker = createCreature('unleash-attacker', { ownerSeatId: 2 })
    seats[1].battlefieldCards.push(attacker)
    expect(declareBlocker(
      seats,
      createTurnState({
        step: 'declareBlockers',
        attackers: [{ cardId: attacker.id, defenderSeatId: 1 }],
      }),
      1,
      creature.id,
      attacker.id,
    )).toMatchObject({
      ok: false,
      error: 'A creature with Unleash and a +1/+1 counter cannot block.',
    })
  })
})
