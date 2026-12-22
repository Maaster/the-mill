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
  it('prevents targeting a creature with protection from the spell color', () => {
    const seats = createSeats()
    const protectedCreature = createCreature('protected-creature', {
      keywords: ['Protection from red'],
    })
    const spell = {
      id: 'red-spell',
      name: 'Red Test Spell',
      type_line: 'Instant',
      colors: ['R'],
      keywords: [],
    }
    seats[1].battlefieldCards.push(protectedCreature)
    seats[0].handCards.push(spell)

    expect(castSpell(seats, createTurnState(), 1, spell.id, {
      speed: 'instant',
      targetKind: 'creature',
      manaCost: { generic: 0 },
      instructions: [compiled({ type: 'dealDamage', targetCardId: 'targetCard', amount: 2 })],
    }, { targetCardId: protectedCreature.id })).toMatchObject({
      ok: false,
      error: "You can't target a creature with protection from that card.",
    })
  })

  it('resolves Annihilator by having the defending player sacrifice the chosen permanents', () => {
    const seats = createSeats()
    const attacker = createCreature('annihilator-attacker', {
      keywords: ['Annihilator'],
      keywordValues: { Annihilator: 2 },
    })
    const firstPermanent = { id: 'first-sacrifice', name: 'First', type_line: 'Artifact', ownerSeatId: 2 }
    const secondPermanent = { id: 'second-sacrifice', name: 'Second', type_line: 'Land', ownerSeatId: 2 }
    seats[0].battlefieldCards.push(attacker)
    const keptPermanent = { id: 'kept-permanent', name: 'Kept', type_line: 'Land', ownerSeatId: 2 }
    seats[1].battlefieldCards.push(firstPermanent, secondPermanent, keptPermanent)
    const state = createTurnState({
      step: 'declareAttackers',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
    })

    const firstPass = passPriority(seats, state, 1)
    const finalized = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)
    expect(finalized.queuedTriggerCount).toBe(1)
    const choice = resolveTopOfStack(seats, finalized.turnState, getBattlefieldTriggeredAbilities)
    expect(choice.turnState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 2,
      decision: { type: 'chooseObjects', min: 2, max: 2 } })

    const response = resolvePendingKeywordChoice(seats, choice.turnState, 2, {
      values: [firstPermanent.id, secondPermanent.id],
    })
    expect(response.ok).toBe(true)
    resolveTopOfStack(seats, response.turnState, getBattlefieldTriggeredAbilities)

    expect(seats[1].battlefieldCards).toEqual([keptPermanent])
    expect(seats[1].graveyardCards.map((card) => card.id)).toEqual([firstPermanent.id, secondPermanent.id])
  })

  it('offers the Echo payment and keeps the permanent when the cost is paid', () => {
    const seats = createSeats()
    const permanent = createCreature('echo-permanent', {
      keywords: ['Echo'],
      keywordCosts: { Echo: { generic: 0, blue: 1 } },
      echoDue: true,
    })
    seats[0].battlefieldCards.push(permanent)
    const state = createTurnState({ step: 'untap' })

    const upkeep = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(upkeep.queuedTriggerCount).toBe(1)
    seats[0].manaCounters.blue = 1
    const choice = resolveTopOfStack(seats, upkeep.turnState, getBattlefieldTriggeredAbilities)
    expect(choice.turnState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 1,
      decision: { type: 'payCost', mana: { blue: 1 } } })
    expect(choice.turnState.stack.at(-1)?.cardSnapshot?.keywordCosts?.Echo).toEqual({ generic: 0, blue: 1 })
    expect(seats[0].manaCounters.blue).toBe(1)

    const response = resolvePendingKeywordChoice(seats, choice.turnState, 1, { value: 'pay' })
    expect(response.ok).toBe(true)
    resolveTopOfStack(seats, response.turnState, getBattlefieldTriggeredAbilities)
    expect(seats[0].battlefieldCards).toContain(permanent)
    expect(seats[0].manaCounters.blue).toBe(0)
  })

  it('resolves Amass by creating an Army and adding the specified counters', () => {
    const seats = createSeats()
    const state = createTurnState()
    expect(putObjectOnStack(seats, state, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      label: 'Amass Orcs 2',
      instructions: [amassProgram(2, 'Orc')],
    }).ok).toBe(true)

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards[0]).toMatchObject({
      name: 'Orc Army',
      type_line: 'Token Creature — Orc Army',
      isToken: true,
      plusOneCounters: 2,
    })
  })

  it('asks which Army receives Amass counters when multiple Armies are controlled', () => {
    const seats = createSeats()
    const firstArmy = createCreature('first-army', { type_line: 'Token Creature — Zombie Army', isToken: true })
    const secondArmy = createCreature('second-army', { type_line: 'Token Creature — Orc Army', isToken: true })
    seats[0].battlefieldCards.push(firstArmy, secondArmy)
    const state = createTurnState()
    putObjectOnStack(seats, state, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      label: 'Amass Orcs 3',
      instructions: [amassProgram(3, 'Orc')],
    })

    const choice = resolveTopOfStack(seats, state)
    expect(choice.turnState.pendingKeywordChoice).toMatchObject({ decision: { type: 'chooseObjects', min: 1, max: 1 } })
    const response = resolvePendingKeywordChoice(seats, state, 1, { value: secondArmy.id })
    expect(response.ok).toBe(true)
    resolveTopOfStack(seats, response.turnState)

    expect(firstArmy.plusOneCounters).toBeUndefined()
    expect(secondArmy.plusOneCounters).toBe(3)
  })

  it('resolves Explore with the nonland card placement and a +1/+1 counter', () => {
    const seats = createSeats()
    const creature = createCreature('exploring-creature')
    seats[0].battlefieldCards.push(creature)
    seats[0].mainDeck.push({
      name: 'Top Nonland',
      type_line: 'Sorcery',
      imageUrl: '/card-back.webp',
    })
    const state = createTurnState()
    putObjectOnStack(seats, state, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      label: 'Explore',
      instructions: [compiled({ type: 'explore', seatId: 1, targetCardId: creature.id })],
    })

    const choice = resolveTopOfStack(seats, state)
    expect(choice.pendingInspectionChoice).toBe(true)
    expect(seats[0].pendingInspection).toBe('explore')
    expect(resolveInspection(seats[0], ['graveyard'], [0])).toMatchObject({ ok: true })
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    expect(resolveTopOfStack(seats, state).ok).toBe(true)

    expect(creature.plusOneCounters).toBe(1)
    expect(seats[0].graveyardCards.map((card) => card.name)).toEqual(['Top Nonland'])
  })

  it('resolves both Jadelight Ranger explores in order', () => {
    const seats = createSeats()
    const ranger = createCreature('jadelight-ranger', {
      name: 'Jadelight Ranger',
      power: '2',
      toughness: '1',
    })
    seats[0].battlefieldCards.push(ranger)
    seats[0].mainDeck.push(
      { name: 'Nonland', type_line: 'Sorcery', imageUrl: '/card-back.webp' },
      { name: 'Forest', type_line: 'Basic Land — Forest', imageUrl: '/card-back.webp' },
    )
    const state = createTurnState()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: ranger.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)

    const firstExplore = resolveTopOfStack(seats, state)
    expect(firstExplore.pendingInspectionChoice).toBe(true)
    expect(seats[0].handCards.map((card) => card.name)).toEqual(['Forest'])
    expect(resolveInspection(seats[0], ['top'], [0])).toMatchObject({ ok: true })
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(ranger.plusOneCounters).toBe(1)
    expect(seats[0].mainDeck.map((card) => card.name)).toEqual(['Nonland'])
  })

  it('resolves Scry as part of the stack and resumes after its library choice', () => {
    const seats = createSeats()
    seats[0].mainDeck.push({ name: 'Top Card', type_line: 'Instant', imageUrl: '/card-back.webp' })
    const state = createTurnState()
    putObjectOnStack(seats, state, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      label: 'Scry 1',
      instructions: [compiled({ type: 'scry', seatId: 1, count: 1 })],
    })

    expect(resolveTopOfStack(seats, state).pendingInspectionChoice).toBe(true)
    expect(resolveInspection(seats[0], ['bottom'], [0])).toMatchObject({ ok: true })
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].mainDeck).toEqual([{ name: 'Top Card', type_line: 'Instant', imageUrl: '/card-back.webp' }])
  })

  it('resolves Surveil before continuing the rest of its spell', () => {
    const seats = createSeats()
    const rain = { id: 'notion-rain', name: 'Notion Rain', type_line: 'Sorcery' }
    seats[0].handCards.push(rain)
    seats[0].mainDeck.push(
      { id: 'library-bottom', name: 'Library Bottom', type_line: 'Land' },
      { id: 'surveil-one', name: 'Surveil One', type_line: 'Instant' },
      { id: 'surveil-two', name: 'Surveil Two', type_line: 'Creature' },
    )
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(castSpell(seats, state, 1, rain.id, getCardSpellDefinition(rain)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).pendingInspectionChoice).toBe(true)
    expect(seats[0].pendingInspection).toBe('surveil')
    expect(resolveInspection(seats[0], ['graveyard', 'top'], [0, 1]).ok).toBe(true)
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    expect(resolveTopOfStack(seats, state).ok).toBe(true)

    expect(seats[0].lifeTotal).toBe(38)
    expect(seats[0].handCards).toHaveLength(2)
    expect(seats[0].graveyardCards.some((card) => card.name.startsWith('Surveil'))).toBe(true)
  })

  it('resolves Connive by drawing, discarding, and adding a counter for a nonland', () => {
    const seats = createSeats()
    const informant = createCreature('raffines-informant', {
      name: "Raffine's Informant",
      type_line: 'Creature — Human',
      power: '2',
      toughness: '1',
    })
    seats[0].battlefieldCards.push(informant)
    seats[0].handCards.push({ id: 'connive-discard', name: 'Nonland Card', type_line: 'Sorcery' })
    seats[0].mainDeck.push({ id: 'connive-draw', name: 'Drawn Card', type_line: 'Instant' })
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: informant.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(seats[0].handCards.map((card) => card.id)).toContain('connive-draw')
    const choice = resolvePendingKeywordChoice(seats, state, 1, { value: 'connive-discard' })
    expect(choice.events).toContainEqual(expect.objectContaining({ type: 'card-discarded', cardId: 'connive-discard' }))
    expect(informant.plusOneCounters).toBe(1)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain('connive-discard')
    expect(seats[0].handCount).toBe(seats[0].handCards.length)
    expect(seats[0].graveyardCount).toBe(seats[0].graveyardCards.length)
  })

  it('Investigates into a Clue token that can be sacrificed to draw a card', () => {
    const seats = createSeats()
    const inspector = {
      id: 'thraben-inspector',
      name: 'Thraben Inspector',
      type_line: 'Creature — Human Soldier',
    }
    seats[0].handCards.push(inspector)
    seats[0].manaCounters.white = 1
    seats[0].mainDeck.push({ id: 'clue-draw', name: 'Clue Draw', type_line: 'Instant' })
    const state = createTurnState()

    expect(castSpell(seats, state, 1, inspector.id, getCardSpellDefinition(inspector)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const clue = seats[0].battlefieldCards.find((card) => /\bClue\b/i.test(card.type_line ?? ''))
    expect(clue?.isToken).toBe(true)
    expect(getCardKeywordAbilitySummary(clue, seats)?.clue).toMatchObject({ manaCost: { generic: 2 } })

    seats[0].manaCounters.colorless = 2
    const activation = activateKeywordAbility(seats, state, 1, clue.id, 'clue')
    expect(activation.ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(clue)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards.map((card) => card.id)).toContain('clue-draw')
  })

  it('casts Equip artifacts and attaches Bonesplitter to add its power bonus', () => {
    const seats = createSeats()
    const bonesplitter = {
      id: 'bonesplitter',
      name: 'Bonesplitter',
      type_line: 'Artifact — Equipment',
    }
    const creature = createCreature('equip-target')
    seats[0].handCards.push(bonesplitter)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(castSpell(seats, state, 1, bonesplitter.id, getCardSpellDefinition(bonesplitter)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(activateKeywordAbility(seats, state, 1, bonesplitter.id, 'equip', creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const equippedBonesplitter = seats[0].battlefieldCards.find((card) => card.id === bonesplitter.id)
    expect(equippedBonesplitter.attachedToCardId).toBe(creature.id)
    expect(deriveCardCharacteristics(creature, [], seats).power).toBe(4)
  })

  it('casts a Vehicle and uses Crew to make it a creature until cleanup', () => {
    const seats = createSeats()
    const copter = {
      id: 'smugglers-copter',
      name: "Smuggler's Copter",
      type_line: 'Artifact — Vehicle',
      power: '3',
      toughness: '3',
      keywords: ['Crew'],
    }
    const crew = createCreature('crew-creature', { power: '1' })
    seats[0].handCards.push(copter)
    seats[0].battlefieldCards.push(crew)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(castSpell(seats, state, 1, copter.id, getCardSpellDefinition(copter)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(activateKeywordAbility(seats, state, 1, copter.id, 'crew', undefined, [], [crew.id]).ok).toBe(true)
    expect(crew.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const battlefieldCopter = seats[0].battlefieldCards.find((card) => card.id === copter.id)
    expect(battlefieldCopter.isCrewedThisTurn).toBe(true)
    expect(deriveCardCharacteristics(battlefieldCopter, [], seats).typeLine).toContain('Creature')

    expireEndOfTurnEffects(state, seats)
    expect(deriveCardCharacteristics(battlefieldCopter, [], seats).typeLine).not.toContain('Creature')
  })

  it('resolves Populate by copying a chosen token', () => {
    const seats = createSeats()
    const token = createCreature('populate-token', { isToken: true, power: '1', toughness: '1' })
    seats[0].battlefieldCards.push(token)
    const state = createTurnState()
    putObjectOnStack(seats, state, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      label: 'Populate',
      instructions: [{ type: 'effectProgram', program: [{ do: 'chooseObjects', chooser: 'you', from: { controller: 'you', token: true }, min: 1, max: 1, bind: 'populated', prompt: 'Populate: choose a token you control to copy.' }, { do: 'if', condition: { bound: 'populated' }, then: [{ op: 'mark', mark: 'populated', objects: { binding: 'populated' } }] }] }],
    })

    // The only token is chosen without a prompt.
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice ?? null).toBeNull()

    expect(seats[0].battlefieldCards).toHaveLength(2)
    expect(seats[0].battlefieldCards[1]).toMatchObject({
      name: token.name,
      isToken: true,
      plusOneCounters: 0,
      damageMarked: 0,
    })
    expect(seats[0].battlefieldCards[1].id).not.toBe(token.id)
  })

  it('resolves Proliferate for selected permanents and players', () => {
    const seats = createSeats()
    const counteredCreature = createCreature('countered-creature', { plusOneCounters: 2 })
    const timedCreature = createCreature('timed-creature', { keywords: ['Vanishing'], timeCounters: 2 })
    seats[0].battlefieldCards.push(counteredCreature, timedCreature)
    seats[1].poisonCounters = 3
    const state = createTurnState()
    putObjectOnStack(seats, state, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      label: 'Proliferate',
      instructions: [{ type: 'effectProgram', program: [
          { do: 'chooseObjects', chooser: 'you', from: { hasCounters: true }, min: 0, max: 100, bind: 'permanents',
            prompt: 'Proliferate: choose any number of permanents with counters.' },
          { op: 'proliferate', objects: { binding: 'permanents' } },
          { do: 'forEach', players: { set: 'all', where: { hasCounters: true } }, bind: 'counterPlayer', body: [
            { do: 'may', chooser: 'you', prompt: 'Proliferate: give {player} another counter of each kind they have?',
              promptPlayer: 'counterPlayer', yesLabel: 'Add the counters', noLabel: 'Skip',
              then: [{ op: 'proliferate', players: { binding: 'counterPlayer' } }] }] }] }],
    })

    const choice = resolveTopOfStack(seats, state)
    expect(choice.turnState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision',
      decision: { type: 'chooseObjects' } })
    expect(answerProliferate(seats, state, 1, [counteredCreature.id, timedCreature.id], [2])).toBe(true)

    expect(counteredCreature.plusOneCounters).toBe(3)
    expect(timedCreature.timeCounters).toBe(3)
    expect(seats[1].poisonCounters).toBe(4)
  })

  it('registers and resolves the supported keyword examples', () => {
    const seats = createSeats()
    const opt = {
      id: 'opt-card',
      name: 'Opt',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/xln/65/opt',
    }
    seats[0].handCards.push(opt)
    seats[0].mainDeck.push({ id: 'scry-top', name: 'Top Card', type_line: 'Instant' })
    seats[0].manaCounters.blue = 1
    const state = createTurnState()
    const cast = castSpell(seats, state, 1, opt.id, getCardSpellDefinition(opt))

    expect(cast.ok).toBe(true)
    const scry = resolveTopOfStack(seats, state)
    expect(scry.error).toBeUndefined()
    expect(scry.pendingInspectionChoice).toBe(true)
    expect(resolveInspection(seats[0], ['top'], [0])).toMatchObject({ ok: true })
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(opt.id)
    expect(seats[0].handCards.map((card) => card.id)).toContain('scry-top')

    expect(getCardSpellDefinition({ name: 'Jadelight Ranger' })?.permanentType).toBe('creature')
    expect(getCardSpellDefinition({ name: 'Contentious Plan' })?.instructions)
      .toEqual([{ type: 'effectProgram', program: [
          { do: 'chooseObjects', chooser: 'you', from: { hasCounters: true }, min: 0, max: 100, bind: 'permanents',
            prompt: 'Proliferate: choose any number of permanents with counters.' },
          { op: 'proliferate', objects: { binding: 'permanents' } },
          { do: 'forEach', players: { set: 'all', where: { hasCounters: true } }, bind: 'counterPlayer', body: [
            { do: 'may', chooser: 'you', prompt: 'Proliferate: give {player} another counter of each kind they have?',
              promptPlayer: 'counterPlayer', yesLabel: 'Add the counters', noLabel: 'Skip',
              then: [{ op: 'proliferate', players: { binding: 'counterPlayer' } }] }] }] }, compiled({ type: 'drawCards', seatId: 'controller', count: 1 })])
    expect(getCardSpellDefinition({ name: 'Wake the Reflections' })?.instructions)
      .toEqual([legacy({ type: 'effectProgram', program: [{ do: 'chooseObjects', chooser: 'you', from: { controller: 'you', token: true }, min: 1, max: 1, bind: 'populated', prompt: 'Populate: choose a token you control to copy.' }, { do: 'if', condition: { bound: 'populated' }, then: [{ op: 'mark', mark: 'populated', objects: { binding: 'populated' } }] }] })])
    expect(getCardSpellDefinition({ name: 'Dreadhorde Twins' })?.permanentType).toBe('creature')
  })

  it('queues Dreadhorde Twins’ Amass trigger when it attacks', () => {
    const seats = createSeats()
    const twins = createCreature('dreadhorde-twins', {
      name: 'Dreadhorde Twins',
      power: '2',
      toughness: '2',
    })
    seats[0].battlefieldCards.push(twins)
    const state = createTurnState({
      step: 'declareAttackers',
      attackers: [{ cardId: twins.id, defenderSeatId: 2 }],
    })

    const firstPass = passPriority(seats, state, 1, getBattlefieldTriggeredAbilities)
    const finalized = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)
    expect(finalized.queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(seats, finalized.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card) =>
      card.isToken === true && /\bArmy\b/i.test(card.type_line ?? '')
      && card.plusOneCounters === 2)).toBe(true)
  })

  it('activates Unearth from the graveyard and exiles the creature at the end step', () => {
    const seats = createSeats()
    const creature = createCreature('unearth-creature', {
      keywords: ['Unearth'],
      keywordCosts: { Unearth: { generic: 1 } },
      ownerSeatId: 1,
    })
    seats[0].graveyardCards.push(creature)
    seats[0].manaCounters.red = 1
    const state = createTurnState({ step: 'precombatMain' })

    const activation = activateKeywordAbility(seats, state, 1, creature.id, 'unearth')
    expect(activation.ok).toBe(true)
    resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    const unearthed = seats[0].battlefieldCards.find((card) => card.id === creature.id)
    expect(unearthed?.keywords).toContain('Haste')
    expect(unearthed?.unearthThisTurn).toBe(true)

    const endStep = advanceCombatStep(
      seats,
      { ...state, step: 'postcombatMain', stack: [] },
      getBattlefieldTriggeredAbilities,
    )
    expect(endStep.queuedTriggerCount).toBe(1)
    resolveTopOfStack(seats, endStep.turnState, getBattlefieldTriggeredAbilities)
    expect(seats[0].battlefieldCards).toEqual([])
    expect(seats[0].exileCards.map((card) => card.id)).toEqual([creature.id])
  })

  it('uses a regeneration shield to prevent destruction and tap the creature', () => {
    const seats = createSeats()
    const creature = createCreature('regenerate-creature', {
      keywords: ['Regenerate'],
      keywordCosts: { Regenerate: { generic: 1 } },
    })
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.red = 1
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, creature.id, 'regenerate').ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(creature.regenerationShields).toBe(1)
    expect(putObjectOnStack(seats, state, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      label: 'Destroy creature',
      instructions: [compiled({ type: 'destroyCreature', targetCardId: creature.id })],
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)

    expect(seats[0].battlefieldCards).toContain(creature)
    expect(creature.rotation).toBe(90)
    expect(creature.regenerationShields).toBeUndefined()
    expect(seats[0].graveyardCards).toEqual([])
  })

  it('requires and pays the selected cost for multiple Regenerate abilities', () => {
    const seats = createSeats()
    const creature = createCreature('jungle-troll', {
      keywords: ['Regenerate'],
      keywordCosts: {
        Regenerate: [
          { red: 1 },
          { green: 1 },
        ],
      },
    })
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.green = 1
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, creature.id, 'regenerate')).toMatchObject({
      ok: false,
      error: 'Choose a valid Regenerate cost.',
    })
    expect(activateKeywordAbility(
      seats, state, 1, creature.id, 'regenerate',
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, 1,
    ).ok).toBe(true)
    expect(seats[0].manaCounters).toMatchObject({ red: 1, green: 0 })
  })

  it('pays Regenerate costs with snow mana produced by a snow basic land', () => {
    const seats = createSeats()
    const forest = {
      id: 'snow-forest',
      name: 'Snow-Covered Forest',
      type_line: 'Basic Snow Land — Forest',
      rotation: 0,
    }
    const creature = createCreature('rimebound-dead', {
      keywords: ['Regenerate'],
      keywordCosts: { Regenerate: { snow: 1 } },
    })
    seats[0].battlefieldCards.push(forest, creature)
    const state = createTurnState()

    expect(tapBasicLandForMana(seats, state, 1, forest.id).ok).toBe(true)
    expect(seats[0].snowManaCounters.green).toBe(1)
    expect(activateKeywordAbility(seats, state, 1, creature.id, 'regenerate').ok).toBe(true)
    expect(seats[0].manaCounters.green).toBe(0)
    expect(seats[0].snowManaCounters.green).toBe(0)
  })

  it('tracks player damage for Bloodthirst and applies its counters on entry', () => {
    const seats = createSeats()
    const witness = createCreature('bloodthirst-witness')
    seats[0].battlefieldCards.push(witness)
    const state = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: witness.id, defenderSeatId: 2 }],
    })

    expect(resolveCombatDamage(seats, state).ok).toBe(true)
    expect(state.damagedSeatIdsThisTurn).toContain(2)

    const bloodthirst = createCreature('bloodthirst-creature', {
      keywords: ['Bloodthirst'],
      keywordValues: { Bloodthirst: 3 },
    })
    expect(putObjectOnStack(seats, state, 1, {
      kind: 'spell',
      controllerSeatId: 1,
      permanentType: 'creature',
      label: bloodthirst.name,
      cardSnapshot: bloodthirst,
      instructions: [],
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === bloodthirst.id))
      .toMatchObject({ plusOneCounters: 3, showPlusOneCounters: true })
  })

  it('tracks noncombat damage to a player for Bloodthirst', () => {
    const seats = createSeats()
    const state = createTurnState()
    expect(putObjectOnStack(seats, state, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      label: 'Deal damage',
      instructions: [compiled({ type: 'dealDamage', targetSeatId: 2, amount: 1 })],
    }).ok).toBe(true)

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.damagedSeatIdsThisTurn).toContain(2)
    expect(seats[1].lifeTotal).toBe(39)
  })

  it('marks a creature renowned and adds its Renown counters after combat damage', () => {
    const seats = createSeats()
    const creature = createCreature('renown-creature', {
      keywords: ['Renown'],
      keywordValues: { Renown: 2 },
    })
    seats[0].battlefieldCards.push(creature)
    const state = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: creature.id, defenderSeatId: 2 }],
    })

    expect(resolveCombatDamage(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, queuedTriggerCount: 1 })
    resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)

    expect(creature).toMatchObject({ isRenowned: true, plusOneCounters: 2 })
  })

  it('clears renowned status when the creature leaves and returns to the battlefield', () => {
    const seats = createSeats()
    const creature = createCreature('renown-persist', {
      keywords: ['Renown', 'Persist'],
      keywordValues: { Renown: 1 },
    })
    seats[0].battlefieldCards.push(creature)
    const state = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: creature.id, defenderSeatId: 2 }],
    })

    resolveCombatDamage(seats, state, getBattlefieldTriggeredAbilities)
    resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(creature.isRenowned).toBe(true)

    expect(putObjectOnStack(seats, state, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      label: 'Destroy renowned creature',
      instructions: [compiled({ type: 'destroyCreature', targetCardId: creature.id })],
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).queuedTriggerCount).toBe(1)
    resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)

    expect(seats[0].battlefieldCards[0]).toMatchObject({
      id: creature.id,
      isRenowned: false,
      minusOneCounters: 1,
    })
  })

  it('gives an unblocked Frenzy attacker +N/+0 until end of turn', () => {
    const seats = createSeats()
    const creature = createCreature('frenzy-creature', {
      keywords: ['Frenzy'],
      keywordValues: { Frenzy: 2 },
    })
    seats[0].battlefieldCards.push(creature)
    const state = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: creature.id, defenderSeatId: 2 }],
    })

    const firstPass = passPriority(seats, state, 1, getBattlefieldTriggeredAbilities)
    const finalized = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)
    expect(finalized).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    resolveTopOfStack(seats, finalized.turnState, getBattlefieldTriggeredAbilities)

    expect(deriveCardCharacteristics(creature, finalized.turnState.continuousEffects, seats))
      .toMatchObject({ power: 4, toughness: 2 })
  })

  it('does not trigger Frenzy after an assigned blocker leaves the battlefield', () => {
    const seats = createSeats()
    const attacker = createCreature('blocked-frenzy', {
      keywords: ['Frenzy'],
      keywordValues: { Frenzy: 2 },
    })
    seats[0].battlefieldCards.push(attacker)
    const state = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
      blockers: [{ cardId: 'left-the-battlefield', attackerId: attacker.id }],
    })

    const firstPass = passPriority(seats, state, 1, getBattlefieldTriggeredAbilities)
    const finalized = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)
    expect(finalized).toMatchObject({ ok: true, queuedTriggerCount: 0 })
    const damage = resolveCombatDamage(seats, finalized.turnState)

    expect(damage.ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(40)
    expect(finalized.turnState.stack).toEqual([])
  })

  it('exiles the damaged player’s top card for Ingest', () => {
    const seats = createSeats()
    const creature = createCreature('ingest-creature', { keywords: ['Ingest'] })
    seats[0].battlefieldCards.push(creature)
    seats[1].mainDeck.push({ id: 'ingest-top-card', name: 'Top card' })
    const state = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: creature.id, defenderSeatId: 2 }],
    })

    expect(resolveCombatDamage(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, queuedTriggerCount: 1 })
    resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)

    expect(seats[1]).toMatchObject({
      deckCount: 0,
      exileCount: 1,
      exileCards: [{ id: 'ingest-top-card' }],
    })
  })

  it('gives the damaged player Poisonous N poison counters', () => {
    const seats = createSeats()
    const creature = createCreature('poisonous-creature', {
      keywords: ['Poisonous'],
      keywordValues: { Poisonous: 3 },
    })
    seats[0].battlefieldCards.push(creature)
    const state = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: creature.id, defenderSeatId: 2 }],
    })

    expect(resolveCombatDamage(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, queuedTriggerCount: 1 })
    resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)

    expect(seats[1].poisonCounters).toBe(3)
  })

  it('triggers Dethrone when attacking an opponent tied for the most life among opponents', () => {
    const seats = createSeats()
    seats[0].lifeTotal = 40
    seats[1].lifeTotal = 35
    seats.push({
      ...createSeats()[1],
      id: 3,
      resumeToken: 'three',
      lifeTotal: 35,
    })
    const dethrone = createCreature('dethrone', { keywords: ['Dethrone'] })
    seats[0].battlefieldCards.push(dethrone)
    const state = createTurnState({
      step: 'declareAttackers',
      attackers: [{ cardId: dethrone.id, defenderSeatId: 2 }],
      prioritySeatId: 1,
    })

    const firstPass = passPriority(seats, state, 1, getBattlefieldTriggeredAbilities)
    const secondPass = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)
    const finalized = passPriority(seats, secondPass.turnState, 3, getBattlefieldTriggeredAbilities)

    expect(finalized).toMatchObject({
      ok: true,
      queuedTriggerCount: 1,
      turnState: { stack: [{ label: "dethrone's dethrone" }] },
    })
    resolveTopOfStack(seats, finalized.turnState, getBattlefieldTriggeredAbilities)
    expect(dethrone.plusOneCounters).toBe(1)
  })

  it('does not trigger Dethrone when another opponent has more life than the defender', () => {
    const seats = createSeats()
    seats[0].lifeTotal = 40
    seats[1].lifeTotal = 35
    seats.push({
      ...createSeats()[1],
      id: 3,
      resumeToken: 'three',
      lifeTotal: 40,
    })
    const dethrone = createCreature('dethrone', { keywords: ['Dethrone'] })
    seats[0].battlefieldCards.push(dethrone)
    const state = createTurnState({
      step: 'declareAttackers',
      attackers: [{ cardId: dethrone.id, defenderSeatId: 2 }],
    })

    const firstPass = passPriority(seats, state, 1, getBattlefieldTriggeredAbilities)
    const secondPass = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)
    const finalized = passPriority(seats, secondPass.turnState, 3, getBattlefieldTriggeredAbilities)

    expect(finalized.queuedTriggerCount ?? 0).toBe(0)
    expect(dethrone.plusOneCounters).toBeUndefined()
  })

  it('rechecks Evolve at resolution using the entrant current or last-known characteristics', () => {
    const seats = createSeats()
    const evolve = createCreature('evolve', { keywords: ['Evolve'] })
    const entrant = createCreature('entrant', { power: '3' })
    seats[0].battlefieldCards.push(evolve, entrant)
    const state = createTurnState()
    const event = {
      type: 'permanent-entered',
      cardId: entrant.id,
      seatId: 1,
      scryfallUri: 'https://scryfall.com/card/test/entrant',
    }

    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities)).toBe(1)
    evolve.plusOneCounters = 1
    resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(evolve.plusOneCounters).toBe(1)

    evolve.plusOneCounters = 0
    const lastKnownState = createTurnState()
    expect(queueTriggeredAbilities(seats, lastKnownState, [event], getBattlefieldTriggeredAbilities)).toBe(1)
    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(entrant), 1)
    resolveTopOfStack(seats, lastKnownState, getBattlefieldTriggeredAbilities)
    expect(evolve.plusOneCounters).toBe(1)
  })

  it.each([
    ['Undying', 'plusOne'],
    ['Persist', 'minusOne'],
  ])('%s returns a dead creature with its matching counter under its owner’s control', (keyword, counterType) => {
    const seats = createSeats()
    const card = createCreature(`return-${keyword.toLowerCase()}`, {
      ownerSeatId: 1,
      keywords: [keyword],
      damageMarked: 2,
    })
    seats[1].battlefieldCards.push(card)
    const state = createTurnState()
    const stateBasedActions = performStateBasedActions(seats, state)

    expect(stateBasedActions.events).toContainEqual(expect.objectContaining({
      type: 'creature-died',
      cardId: card.id,
      seatId: 2,
      ownerSeatId: 1,
    }))
    expect(seats[0].graveyardCards).toEqual([card])
    expect(queueTriggeredAbilities(seats, state, stateBasedActions.events, getBattlefieldTriggeredAbilities)).toBe(1)
    resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)

    expect(seats[0].battlefieldCards).toHaveLength(1)
    expect(seats[0].battlefieldCards[0]).toMatchObject({
      id: card.id,
      ownerSeatId: 1,
      plusOneCounters: counterType === 'plusOne' ? 1 : 0,
      minusOneCounters: counterType === 'minusOne' ? 1 : 0,
    })
    expect(seats[1].graveyardCards).toHaveLength(0)
  })

  it('moves Modular counters to a target artifact creature when the creature dies', () => {
    const seats = createSeats()
    const modular = createCreature('modular-creature', {
      name: 'Modular Creature',
      type_line: 'Artifact Creature — Construct',
      power: '0',
      toughness: '0',
      mana_cost: '{1}',
      keywords: ['Modular'],
      keywordValues: { Modular: 2 },
      keywordCosts: {},
      oracle_text: 'Modular 2 (This creature enters with two +1/+1 counters on it. When it dies, you may put its +1/+1 counters on target artifact creature.)',
      card_faces: [],
      colors: [],
      produced_mana: [],
      cmc: 1,
      scryfall_uri: 'manual:modular-creature',
    })
    const target = createCreature('modular-target', {
      type_line: 'Artifact Creature — Golem',
    })
    const nonArtifactTarget = createCreature('modular-nonartifact-target')
    seats[0].handCards.push(modular)
    seats[0].manaCounters.colorless = 1
    seats[1].battlefieldCards.push(target, nonArtifactTarget)
    const state = createTurnState()

    expect(castSpell(seats, state, 1, modular.id, getCardSpellDefinition(modular)!, {}))
      .toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const resolvedModular = seats[0].battlefieldCards.find((card) => card.id === modular.id)!
    expect(resolvedModular.plusOneCounters).toBe(2)

    resolvedModular.damageMarked = 2
    const stateBasedActions = performStateBasedActions(seats, state)
    expect(stateBasedActions.events).toContainEqual(expect.objectContaining({
      type: 'creature-died',
      cardId: modular.id,
      plusOneCounters: 2,
    }))
    expect(queueTriggeredAbilities(
      seats,
      state,
      stateBasedActions.events,
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    // Modular's target is chosen as its trigger goes on the stack.
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      candidateCards: [expect.objectContaining({ id: target.id })],
    })

    const selected = resolvePendingKeywordChoice(
      seats,
      state,
      1,
      { value: target.id },
    )
    expect(selected.ok).toBe(true)
    const effectChoice = resolveTopOfStack(seats, selected.turnState, getBattlefieldTriggeredAbilities)
    expect(effectChoice.turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'yesNo', prompt: 'You may put 2 +1/+1 counters on the target artifact creature.' },
    })
    const putCounters = resolvePendingKeywordChoice(
      seats,
      effectChoice.turnState,
      1,
      { value: 'yes' },
    )
    expect(putCounters.ok).toBe(true)
    expect(putCounters.turnState.stack).toHaveLength(0)
    expect(target.plusOneCounters).toBe(2)
  })
})
