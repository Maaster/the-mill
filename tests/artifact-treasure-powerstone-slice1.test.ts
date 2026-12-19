import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it, vi } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { legacy, compiled } from './support/compiled'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'

type Card = Record<string, any>
type Seat = Record<string, any>
type State = Record<string, any>

function createCard(id: string, name: string, type_line: string, oracle_text = '', extra: Card = {}): Card {
  return {
    id,
    ownerSeatId: 1,
    name,
    type_line,
    oracle_text,
    rotation: 0,
    tokens: [],
    ...extra,
  }
}

function createSeat(id = 1): Seat {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [],
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    attractionPile: [],
  }
}

function createState(): State {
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

describe('Treasure and Powerstone artifact resource slice 1', () => {
  it("grants lands the Treasure ability while their controller has Bootleggers' Stash", () => {
    const seats = [createSeat()]
    const state = createState()
    const stash = createCard(
      'stash',
      "Bootleggers' Stash",
      'Artifact',
      'Lands you control have "{T}: Create a Treasure token."',
    )
    const land = createCard('forest', 'Forest', 'Basic Land — Forest')
    seats[0].battlefieldCards.push(stash, land)

    const granted = getCardActivatedAbilityDefinition(land, seats)?.activatedAbilities?.[0]
    expect(granted?.instructions).toEqual([
      legacy({ type: 'createTokens', tokenName: 'Treasure', count: 1 }),
    ])
    expect(activateLandAbility(seats, state, 1, land.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(land.rotation).toBe(90)
    expect(seats[0].battlefieldCards.some((card: Card) =>
      card.isToken === true && /Treasure/.test(card.type_line ?? ''))).toBe(true)
  })

  it("doesn't grant the Treasure ability to an opponent's land", () => {
    const seats = [createSeat(), createSeat()]
    seats[1] = {
      ...createSeat(),
      id: 2,
      resumeToken: 'seat-2',
      battlefieldCards: [createCard('island', 'Island', 'Basic Land — Island')],
    }
    seats[0].battlefieldCards.push(createCard(
      'stash',
      "Bootleggers' Stash",
      'Artifact',
      'Lands you control have "{T}: Create a Treasure token."',
    ))

    expect(getCardActivatedAbilityDefinition(seats[1].battlefieldCards[0], seats)?.activatedAbilities)
      .toBeUndefined()
  })

  it("rolls for Bucknard's Everfull Purse, creates that many Treasures, then passes it right", () => {
    const seats = [createSeat(), createSeat(2)]
    const state = createState()
    const purse = createCard(
      'purse',
      "Bucknard's Everfull Purse",
      'Artifact',
      '{1}, {T}: Roll a d4 and create a number of Treasure tokens equal to the result. The player to your right gains control of this artifact.',
    )
    seats[0].battlefieldCards.push(purse)
    seats[0].manaCounters.colorless = 1

    expect(getCardActivatedAbilityDefinition(purse)?.activatedAbilities).toHaveLength(1)
    expect(activateLandAbility(seats, state, 1, purse.id, 0).ok).toBe(true)
    const result = resolveTopOfStack(seats, state)
    expect(result.ok).toBe(true)

    const treasureCount = seats[0].battlefieldCards.filter((card: Card) =>
      card.isToken === true && /Treasure/.test(card.type_line ?? '')).length
    expect(result.events?.find((event: Record<string, any>) => event.type === 'dice-rolled'))
      .toMatchObject({ dieSides: 4, results: [treasureCount] })
    expect(seats[0].battlefieldCards).not.toContain(purse)
    expect(seats[1].battlefieldCards).toContain(purse)
    expect(purse.rotation).toBe(0)
  })

  it('offers Monument to Endurance modes and makes each choice unavailable for the rest of the turn', () => {
    const seats = [createSeat(), createSeat(2), createSeat(3)]
    const state = createState()
    const monument = createCard(
      'monument',
      'Monument to Endurance',
      'Artifact',
      "Whenever you discard a card, choose one that hasn't been chosen this turn —\n• Draw a card.\n• Create a Treasure token.\n• Each opponent loses 3 life.",
    )
    seats[0].battlefieldCards.push(monument)
    const discardEvent = { type: 'card-discarded', seatId: 1, cardId: 'discarded-card' }
    queueTriggeredAbilities(
      seats,
      state,
      [discardEvent],
      flatBattlefieldTriggers(seats, [discardEvent], state),
    )

    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice.decision.options.map((option: any) => option.value)).toEqual([
      'draw-card',
      'create-treasure',
      'each-opponent-loses-life',
    ])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'create-treasure' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].battlefieldCards.filter((card: Card) =>
      card.isToken === true && /Treasure/.test(card.type_line ?? ''))).toHaveLength(1)

    queueTriggeredAbilities(
      seats,
      state,
      [discardEvent],
      flatBattlefieldTriggers(seats, [discardEvent], state),
    )
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice.decision.options.map((option: any) => option.value)).toEqual([
      'draw-card',
      'each-opponent-loses-life',
    ])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'each-opponent-loses-life' }).ok)
      .toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[1].lifeTotal).toBe(37)
    expect(seats[2].lifeTotal).toBe(37)

    state.turnNumber += 1
    queueTriggeredAbilities(
      seats,
      state,
      [discardEvent],
      flatBattlefieldTriggers(seats, [discardEvent], state),
    )
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice.decision.options.map((option: any) => option.value)).toEqual([
      'draw-card',
      'create-treasure',
      'each-opponent-loses-life',
    ])
  })

  it('tracks Contested Game Ball point counters and creates a Treasure at five', () => {
    const seats = [createSeat()]
    const state = createState()
    const ball = createCard(
      'game-ball',
      'Contested Game Ball',
      'Artifact',
      "Whenever you're dealt combat damage, the attacking player gains control of this artifact and untaps it.\n{2}, {T}: Draw a card and put a point counter on this artifact. Then if it has five or more point counters on it, sacrifice it and create a Treasure token.",
    )
    seats[0].battlefieldCards.push(ball)
    seats[0].mainDeck = Array.from({ length: 5 }, (_, index) =>
      createCard(`deck-${index}`, `Card ${index}`, 'Sorcery'))
    seats[0].manaCounters.colorless = 10

    for (let count = 1; count <= 5; count += 1) {
      ball.rotation = 0
      expect(activateLandAbility(seats, state, 1, ball.id, 0).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      if (count < 5) expect(ball.pointCounters).toBe(count)
    }

    expect(seats[0].graveyardCards).toContain(ball)
    expect(seats[0].battlefieldCards.filter((card: Card) =>
      card.isToken === true && /Treasure/.test(card.type_line ?? ''))).toHaveLength(1)
    expect(seats[0].handCards).toHaveLength(5)
  })

  it('transfers Contested Game Ball to the combat damage source controller', () => {
    const seats = [createSeat(), createSeat(2)]
    const state = createState()
    const ball = createCard(
      'game-ball',
      'Contested Game Ball',
      'Artifact',
      "Whenever you're dealt combat damage, the attacking player gains control of this artifact and untaps it.\n{2}, {T}: Draw a card and put a point counter on this artifact. Then if it has five or more point counters on it, sacrifice it and create a Treasure token.",
    )
    const attacker = createCard('attacker', 'Attacker', 'Creature')
    seats[0].battlefieldCards.push(ball)
    seats[1].battlefieldCards.push(attacker)
    const damage = {
      type: 'damage-dealt',
      targetSeatId: 1,
      sourceCardId: attacker.id,
      sourceControllerSeatId: 2,
      combatDamage: true,
      amount: 1,
    }

    const triggers = flatBattlefieldTriggers(seats, [damage], state)
    expect(triggers).toHaveLength(1)
    queueTriggeredAbilities(seats, state, [damage], triggers)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(ball)
    expect(seats[1].battlefieldCards).toContain(ball)
    expect(ball.rotation).toBe(0)
  })

  it('deals Spiked Pit Trap damage and creates a Treasure only on a d20 result of 10 or more', () => {
    const seats = [createSeat()]
    const state = createState()
    const trap = createCard(
      'pit-trap',
      'Spiked Pit Trap',
      'Artifact',
      '{5}, {T}, Sacrifice this artifact: Choose target creature, then roll a d20.\n1—9 | This artifact deals 5 damage to that creature.\n10—20 | This artifact deals 5 damage to that creature. Create a Treasure token.',
    )
    const creature = createCard('target', 'Target Creature', 'Creature')
    seats[0].battlefieldCards.push(trap, creature)
    seats[0].manaCounters.colorless = 5

    expect(getCardActivatedAbilityDefinition(trap)?.activatedAbilities).toHaveLength(1)
    expect(activateLandAbility(seats, state, 1, trap.id, 0, creature.id).ok).toBe(true)
    const result = resolveTopOfStack(seats, state)
    expect(result.ok).toBe(true)
    const roll = result.events?.find((event: Record<string, any>) => event.type === 'dice-rolled')
    expect(roll?.dieSides).toBe(20)
    expect(creature.damageMarked).toBe(5)
    expect(seats[0].battlefieldCards.filter((card: Card) =>
      card.isToken === true && /Treasure/.test(card.type_line ?? '')).length)
      .toBe(roll.result >= 10 ? 1 : 0)
    expect(seats[0].graveyardCards).toContain(trap)
  })

  it('lets each opponent choose whether to create a Treasure for Tempting Contract', () => {
    const seats = [createSeat(), createSeat(2), createSeat(3)]
    const state = createState()
    const contract = createCard('contract', 'Tempting Contract', 'Artifact',
      'At the beginning of your upkeep, each opponent may create a Treasure token. For each opponent who does, you create a Treasure token.')
    seats[0].battlefieldCards.push(contract)
    const upkeep = { type: 'upkeep-begins', seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [upkeep], state)
    queueTriggeredAbilities(seats, state, [upkeep], triggers)

    expect(resolveTopOfStack(seats, state)).toMatchObject({ pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      chooserSeatId: 2, decision: { type: 'chooseOption' },
    })
    const firstChoice = resolvePendingKeywordChoice(seats, state, 2, { value: 'accept' })
    expect(firstChoice).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      chooserSeatId: 3, decision: { type: 'chooseOption' },
    })
    expect(resolvePendingKeywordChoice(seats, state, 3, { value: 'decline' }).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: Card) =>
      card.isToken === true && /Treasure/.test(card.type_line ?? ''))).toHaveLength(1)
    expect(seats[1].battlefieldCards.filter((card: Card) =>
      card.isToken === true && /Treasure/.test(card.type_line ?? ''))).toHaveLength(1)
  })

  it('adds Instrument of the Bards harmony counters and searches by the resulting mana value', () => {
    const seats = [createSeat()]
    const state = createState()
    const instrument = createCard('instrument', 'Instrument of the Bards', 'Legendary Artifact',
      'At the beginning of your upkeep, you may put a harmony counter on Instrument of the Bards.\n{3}{G}, {T}: Search your library for a creature card with mana value equal to the number of harmony counters on Instrument of the Bards, reveal it, and put it into your hand. If that card is legendary, create a Treasure token. Then shuffle.')
    const legendaryCreature = createCard('legendary-creature', 'Legendary Creature', 'Legendary Creature — Human', '', { cmc: 1 })
    seats[0].battlefieldCards.push(instrument)
    seats[0].mainDeck.push(legendaryCreature)
    const upkeep = { type: 'upkeep-begins', seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [upkeep], state)
    expect(triggers.some((trigger: Record<string, any>) =>
      trigger.sourceCardId === instrument.id
      && JSON.stringify(trigger.instructions[0]).includes('"counterType":"harmony"'))).toBe(true)
    queueTriggeredAbilities(seats, state, [upkeep], triggers)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision' })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(instrument.harmonyCounters).toBe(1)

    // The mana value is the number of harmony counters as the ability resolves.
    const ability = getCardActivatedAbilityDefinition(instrument)?.activatedAbilities?.[0]
    expect(ability?.instructions[0]).toMatchObject({
      type: 'effectProgram', searchKind: 'creature-mana-value', createTreasureIfLegendary: true,
      program: [{ op: 'searchLibrary', value: { counters: 'harmony' } }],
    })
    seats[0].manaCounters.colorless = 3
    seats[0].manaCounters.green = 1
    expect(activateLandAbility(seats, state, 1, instrument.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].pendingLandcycling.candidateCardIds).toEqual([legendaryCreature.id])
    expect(resolveLandcycling(seats[0], legendaryCreature.id, () => 0, false, state, seats).ok).toBe(true)
    expect(seats[0].handCards).toContain(legendaryCreature)
    expect(seats[0].battlefieldCards.filter((card: Card) =>
      card.isToken === true && /Treasure/.test(card.type_line ?? ''))).toHaveLength(1)
  })

  it('implements Treasure Chest roll ranges and the artifact library choice', () => {
    const seats = [createSeat()]
    const state = createState()
    const chest = createCard('chest', 'Treasure Chest', 'Artifact',
      '{4}, Sacrifice this artifact: Roll a d20.\n1 | Trapped! — You lose 3 life.\n2—9 | Create five Treasure tokens.\n10—19 | You gain 3 life and draw three cards.\n20 | Search your library for a card. If it\'s an artifact card, you may put it onto the battlefield. Otherwise, put that card into your hand. Then shuffle.')
    const artifact = createCard('searched-artifact', 'Found Artifact', 'Artifact', '', { cmc: 2 })
    seats[0].battlefieldCards.push(chest)
    seats[0].mainDeck.push(artifact)
    expect(getCardActivatedAbilityDefinition(chest)?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { generic: 4 }, sacrificeSource: true,
      instructions: [{"type":"effectProgram","program":[{"op":"rollDie","sides":20}]}, expect.objectContaining({ type: 'effectProgram' })],
    })

    const stackObject = {
      id: 'chest-ability', kind: 'activatedAbility', sourceCardId: chest.id,
      controllerSeatId: 1, cardSnapshot: chest,
      instructions: [{ type: 'effectProgram', program: [{"op":"bindNumber","bind":"roll","amount":{"lastDieRoll":true}},{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"boundNumber":"roll"},"is":"gt","to":0}]},"then":[{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":1},"then":[{"op":"loseLife","players":"you","amount":3}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":2},{"compare":{"boundNumber":"roll"},"is":"lte","to":9}]},"then":[{"op":"createTokens","amount":5,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":10},{"compare":{"boundNumber":"roll"},"is":"lte","to":19}]},"then":[{"op":"gainLife","players":"you","amount":3},{"op":"draw","players":"you","amount":3}]},{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":20},"then":[{"do":"chooseOption","chooser":"you","bind":"chestCard","prompt":"Search your library for a card.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500}]}}},{"do":"if","condition":{"bound":"chestCard"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"chestCard","zone":"library","where":{"types":["Artifact"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"chestDestination","prompt":"Put the artifact onto the battlefield or into your hand.","from":{"values":[{"value":"battlefield","label":"Put it onto the battlefield"},{"value":"hand","label":"Put it into your hand"}]}}]},{"op":"mark","mark":"searchedCardToHandOrBattlefield","cardFrom":"chestCard","data":{"destination":"chestDestination"}}],"else":[{"op":"shuffle","players":"you"}]}]}]}] }],
    }
    const outcome = executeRuleInstruction(seats, state, stackObject, stackObject.instructions[0], [
      { type: 'dice-rolled', result: 5 },
    ])
    expect(outcome).toBeNull()
    expect(seats[0].battlefieldCards.filter((card: Card) =>
      card.isToken === true && /Treasure/.test(card.type_line ?? ''))).toHaveLength(5)

    // The search asks questions, so it resolves through the stack; the die
    // result is an earlier event of the same resolution.
    const searchStack = { ...stackObject, id: 'chest-search', targets: [],
      instructions: [{ type: 'effectProgram', program: [{"op":"bindNumber","bind":"roll","amount":{"lastDieRoll":true}},{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"boundNumber":"roll"},"is":"gt","to":0}]},"then":[{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":1},"then":[{"op":"loseLife","players":"you","amount":3}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":2},{"compare":{"boundNumber":"roll"},"is":"lte","to":9}]},"then":[{"op":"createTokens","amount":5,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":10},{"compare":{"boundNumber":"roll"},"is":"lte","to":19}]},"then":[{"op":"gainLife","players":"you","amount":3},{"op":"draw","players":"you","amount":3}]},{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":20},"then":[{"do":"chooseOption","chooser":"you","bind":"chestCard","prompt":"Search your library for a card.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500}]}}},{"do":"if","condition":{"bound":"chestCard"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"chestCard","zone":"library","where":{"types":["Artifact"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"chestDestination","prompt":"Put the artifact onto the battlefield or into your hand.","from":{"values":[{"value":"battlefield","label":"Put it onto the battlefield"},{"value":"hand","label":"Put it into your hand"}]}}]},{"op":"mark","mark":"searchedCardToHandOrBattlefield","cardFrom":"chestCard","data":{"destination":"chestDestination"}}],"else":[{"op":"shuffle","players":"you"}]}]}]}] }], pendingResolutionEvents: [{ type: 'dice-rolled', result: 20 }] }
    state.stack.push(searchStack)
    // The only library card is found without a prompt; the artifact asks
    // where it goes.
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.options.map((option: { value: string }) => option.value))
      .toEqual(['battlefield', 'hand'])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'battlefield' })).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards).toContain(artifact)
    expect(seats[0].mainDeck).toHaveLength(0)

    const nonartifact = createCard('searched-spell', 'Found Spell', 'Sorcery')
    seats[0].mainDeck.push(nonartifact)
    const nonartifactStack = {
      ...stackObject, id: 'chest-nonartifact-search', targets: [],
      instructions: [{ type: 'effectProgram', program: [{"op":"bindNumber","bind":"roll","amount":{"lastDieRoll":true}},{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"boundNumber":"roll"},"is":"gt","to":0}]},"then":[{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":1},"then":[{"op":"loseLife","players":"you","amount":3}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":2},{"compare":{"boundNumber":"roll"},"is":"lte","to":9}]},"then":[{"op":"createTokens","amount":5,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":10},{"compare":{"boundNumber":"roll"},"is":"lte","to":19}]},"then":[{"op":"gainLife","players":"you","amount":3},{"op":"draw","players":"you","amount":3}]},{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":20},"then":[{"do":"chooseOption","chooser":"you","bind":"chestCard","prompt":"Search your library for a card.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500}]}}},{"do":"if","condition":{"bound":"chestCard"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"chestCard","zone":"library","where":{"types":["Artifact"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"chestDestination","prompt":"Put the artifact onto the battlefield or into your hand.","from":{"values":[{"value":"battlefield","label":"Put it onto the battlefield"},{"value":"hand","label":"Put it into your hand"}]}}]},{"op":"mark","mark":"searchedCardToHandOrBattlefield","cardFrom":"chestCard","data":{"destination":"chestDestination"}}],"else":[{"op":"shuffle","players":"you"}]}]}]}] }], pendingResolutionEvents: [{ type: 'dice-rolled', result: 20 }],
    }
    state.stack.push(nonartifactStack)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContain(nonartifact)
    expect(seats[0].handCount).toBe(seats[0].handCards.length)
    expect(seats[0].battlefieldCards).not.toContain(nonartifact)
    expect(seats[0].mainDeck).toHaveLength(0)
    expect(seats[0].deckCount).toBe(0)

    const trappedSeat = createSeat()
    const trappedState = createState()
    const trappedStack = { ...stackObject, id: 'chest-trapped', controllerSeatId: 1 }
    expect(executeRuleInstruction([trappedSeat], trappedState, trappedStack,
      { type: 'effectProgram', program: [{"op":"bindNumber","bind":"roll","amount":{"lastDieRoll":true}},{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"boundNumber":"roll"},"is":"gt","to":0}]},"then":[{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":1},"then":[{"op":"loseLife","players":"you","amount":3}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":2},{"compare":{"boundNumber":"roll"},"is":"lte","to":9}]},"then":[{"op":"createTokens","amount":5,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":10},{"compare":{"boundNumber":"roll"},"is":"lte","to":19}]},"then":[{"op":"gainLife","players":"you","amount":3},{"op":"draw","players":"you","amount":3}]},{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":20},"then":[{"do":"chooseOption","chooser":"you","bind":"chestCard","prompt":"Search your library for a card.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500}]}}},{"do":"if","condition":{"bound":"chestCard"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"chestCard","zone":"library","where":{"types":["Artifact"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"chestDestination","prompt":"Put the artifact onto the battlefield or into your hand.","from":{"values":[{"value":"battlefield","label":"Put it onto the battlefield"},{"value":"hand","label":"Put it into your hand"}]}}]},{"op":"mark","mark":"searchedCardToHandOrBattlefield","cardFrom":"chestCard","data":{"destination":"chestDestination"}}],"else":[{"op":"shuffle","players":"you"}]}]}]}] }, [{ type: 'dice-rolled', result: 1 }])).toBeNull()
    expect(trappedSeat.lifeTotal).toBe(37)

    const rewardSeat = createSeat()
    const rewardState = createState()
    rewardSeat.mainDeck.push(
      createCard('draw-1', 'Draw One', 'Sorcery'),
      createCard('draw-2', 'Draw Two', 'Sorcery'),
      createCard('draw-3', 'Draw Three', 'Sorcery'),
    )
    const rewardStack = { ...stackObject, id: 'chest-reward', controllerSeatId: 1 }
    expect(executeRuleInstruction([rewardSeat], rewardState, rewardStack,
      { type: 'effectProgram', program: [{"op":"bindNumber","bind":"roll","amount":{"lastDieRoll":true}},{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"boundNumber":"roll"},"is":"gt","to":0}]},"then":[{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":1},"then":[{"op":"loseLife","players":"you","amount":3}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":2},{"compare":{"boundNumber":"roll"},"is":"lte","to":9}]},"then":[{"op":"createTokens","amount":5,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":10},{"compare":{"boundNumber":"roll"},"is":"lte","to":19}]},"then":[{"op":"gainLife","players":"you","amount":3},{"op":"draw","players":"you","amount":3}]},{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":20},"then":[{"do":"chooseOption","chooser":"you","bind":"chestCard","prompt":"Search your library for a card.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500}]}}},{"do":"if","condition":{"bound":"chestCard"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"chestCard","zone":"library","where":{"types":["Artifact"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"chestDestination","prompt":"Put the artifact onto the battlefield or into your hand.","from":{"values":[{"value":"battlefield","label":"Put it onto the battlefield"},{"value":"hand","label":"Put it into your hand"}]}}]},{"op":"mark","mark":"searchedCardToHandOrBattlefield","cardFrom":"chestCard","data":{"destination":"chestDestination"}}],"else":[{"op":"shuffle","players":"you"}]}]}]}] }, [{ type: 'dice-rolled', result: 15 }])).toBeNull()
    expect(rewardSeat.lifeTotal).toBe(43)
    expect(rewardSeat.handCards).toHaveLength(3)
  })

  it('exiles discarded cards with Currency Converter and converts linked cards into resources', () => {
    const seats = [createSeat()]
    const state = createState()
    const converter = createCard('converter', 'Currency Converter', 'Artifact',
      "Whenever you discard a card, you may exile that card from your graveyard.\n{2}, {T}: Draw a card, then discard a card.\n{T}: Put a card exiled with this artifact into its owner's graveyard. If it's a land card, create a Treasure token. If it's a nonland card, create a 2/2 black Rogue creature token.")
    const land = createCard('discarded-land', 'Discarded Land', 'Basic Land — Forest')
    seats[0].battlefieldCards.push(converter)
    seats[0].graveyardCards.push(land)
    const discarded = { type: 'card-discarded', seatId: 1, cardId: land.id }
    const triggers = flatBattlefieldTriggers(seats, [discarded], state)
    expect(triggers.some((trigger: Record<string, any>) =>
      trigger.sourceCardId === converter.id
      && JSON.stringify(trigger.instructions[0]).includes('"mark":"graveyardCardExiledWithSource"'))).toBe(true)
    queueTriggeredAbilities(seats, state, [discarded], triggers)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(seats[0].exileCards).toContain(land)
    expect(land.exiledWithCardId).toBe(converter.id)

    converter.rotation = 0
    expect(getCardActivatedAbilityDefinition(converter, seats)?.activatedAbilities).toHaveLength(2)
    expect(activateLandAbility(seats, state, 1, converter.id, 1).ok).toBe(true)
    expect(JSON.stringify(state.stack.at(-1).instructions[0])).toContain('linkedExileCardToOwnerGraveyard')
    // The only linked card is chosen without a prompt.
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards).toContain(land)
    expect(land.exiledWithCardId).toBeUndefined()
    expect(seats[0].battlefieldCards.filter((card: Card) =>
      card.isToken === true && /Treasure/.test(card.type_line ?? ''))).toHaveLength(1)

    const nonland = createCard('exiled-spell', 'Exiled Spell', 'Sorcery', '', { ownerSeatId: 1,
      exiledWithCardId: converter.id })
    seats[0].exileCards.push(nonland)
    converter.rotation = 0
    expect(activateLandAbility(seats, state, 1, converter.id, 1).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards).toContain(nonland)
    expect(seats[0].battlefieldCards.filter((card: Card) =>
      card.isToken === true && /Rogue/.test(card.type_line ?? ''))).toHaveLength(1)
  })

  it('has Boxing Ring fight an opponent creature of equal mana value and then enables its Treasure ability', () => {
    const seats = [createSeat(), createSeat(2)]
    const state = createState()
    const ring = createCard(
      'boxing-ring',
      'Boxing Ring',
      'Artifact',
      "Whenever a creature you control enters, it fights up to one target creature you don't control with the same mana value.\n{T}: Create a Treasure token. Activate only if you control a creature that fought this turn.",
    )
    const entered = createCard('entered', 'Entered Creature', 'Creature', '', {
      cmc: 2,
      power: '3',
      toughness: '3',
    })
    const matching = createCard('matching', 'Matching Creature', 'Creature', '', {
      cmc: 2,
      power: '2',
      toughness: '10',
    })
    const wrongManaValue = createCard('wrong-cmc', 'Wrong Mana Value', 'Creature', '', {
      cmc: 3,
      power: '1',
      toughness: '10',
    })
    seats[0].battlefieldCards.push(ring, entered)
    seats[1].battlefieldCards.push(matching, wrongManaValue)
    const enteredEvent = { type: 'permanent-entered', seatId: 1, cardId: entered.id }
    const triggers = flatBattlefieldTriggers(seats, [enteredEvent], state)
    expect(triggers).toHaveLength(1)
    queueTriggeredAbilities(seats, state, [enteredEvent], triggers)
    expect(state.stack).toHaveLength(1)
    expect(state.stack[0]).toMatchObject({ kind: 'triggeredAbility', targetKind: 'creature' })
    expect(state.stack[0].instructions[0]).toMatchObject({ type: 'effectProgram', targetCardId: 'targetCard',
      eventCardId: entered.id, program: [expect.objectContaining({ op: 'fight' })] })
    expect(triggerTargetView(state)).toMatchObject({ kind: 'triggerTarget' })
    expect(triggerTargetView(state)!.candidateCards.map((card: Card) => card.id))
      .toEqual([matching.id])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: matching.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(entered.foughtTurnNumber).toBe(state.turnNumber)
    expect(matching.foughtTurnNumber).toBe(state.turnNumber)

    ring.rotation = 0
    expect(activateLandAbility(seats, state, 1, ring.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: Card) =>
      card.isToken === true && /Treasure/.test(card.type_line ?? ''))).toHaveLength(1)
  })
})
