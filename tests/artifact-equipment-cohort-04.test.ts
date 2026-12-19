import { flatBattlefieldTriggers } from './support/trigger-view'
import { beforeAll, describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { compiled, isOp, legacy, animated, attachTo } from './support/compiled'
import {
  createCreatureFixture as createCreature,
  createSeatFixtures as createSeats,
  createTurnStateFixture as createTurnState,
  loadCommanderCardMap,
} from './support/game-fixtures.ts'
import {
  cardHasRule,
  getCardActivatedAbilityDefinition,
  getBattlefieldTriggeredAbilities,
  getCardKeywordAbilitySummary,
  getCardRuleDefinition,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { executeRuleInstruction, isValidRuleInstruction } from '../server/rules-instructions.mjs'
import {
  deriveCardCharacteristics,
  getKeywordValue,
  hasCreatureSubtype,
} from '../server/rules-characteristics.mjs'
import { isLegalTarget } from '../server/rules-targeting.mjs'
import { applyReplacementEffects } from '../server/rules-state.mjs'
import {
  advanceCombatStep,
  advanceTurnWithCombat,
  beginTurn,
  declareAttacker,
  declareBlocker,
  passPriority,
  resolveCombatDamage,
} from '../server/combat-rules.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import { playBasicLand, tapBasicLandForMana } from '../server/rules-mana.mjs'
import {
  matchesCyclingSearch,
  resolveInspection,
  resolveLandcycling,
} from '../server/table/library-actions.mjs'
import { moveCardToHand } from '../server/table/card-movement.mjs'
import {
  activateLandAbility,
  activateKeywordAbility,
  castSpell,
  expireEndOfTurnEffects,
  getEffectCastOfferCard,
  performStateBasedActions,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  cardsInSliceFour,
  cardsInSliceFive,
  loadCards,
  castAndResolve,
  equipAndResolve,
  passCombatPriority,
  chooseAttachTarget,
  resolveRemaining,
  sliceFourPowerCases,
  sliceFivePowerCases,
  resolveEntryTriggers,
} from './support/artifact-equipment-helpers'

describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 4)', () => {
  it('loads the complete slice-four card list from the local catalog', async () => {
    const cards = await loadCards()
    expect(cardsInSliceFour).toHaveLength(30)
    for (const name of cardsInSliceFour) {
      expect(cards.has(name), name).toBe(true)
      expect(getCardSpellDefinition(cards.get(name))).toBeTruthy()
    }
  })

  it.each(sliceFourPowerCases)('$name applies its slice-four P/T profile', async (testCase) => {
    const cards = await loadCards()
    const seats = createSeats()
    const equipment = { ...cards.get(testCase.name), ownerSeatId: 1, rotation: 0 }
    const target = createCreature('slice-four-target', {
      ...(testCase.setup === 'two-colors' ? { colors: ['white', 'blue'] } : {}),
    })
    seats[0].battlefieldCards.push(equipment, target)
    Object.assign(seats[0].manaCounters, {
      white: 20,
      blue: 20,
      black: 20,
      red: 20,
      green: 20,
      colorless: 20,
    })
    if (testCase.setup === 'sacrifice-creature') {
      seats[0].battlefieldCards.push(createCreature('slice-four-sacrifice'))
    } else if (testCase.setup === 'two-cards-in-hand') {
      seats[0].handCards.push({ id: 'plate-hand-one' }, { id: 'plate-hand-two' })
    }
    const state = createTurnState()
    const costCardIds = testCase.setup === 'sacrifice-creature'
      ? ['slice-four-sacrifice']
      : undefined
    equipAndResolve(
      seats,
      state,
      1,
      equipment.id,
      target.id,
      testCase.name === 'Dúnedain Blade' ? 1 : undefined,
      costCardIds,
    )
    expect(equipment.attachedToCardId).toBe(target.id)
    const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
    expect(characteristics.power).toBe(testCase.power)
    expect(characteristics.toughness).toBe(testCase.toughness)
    for (const keyword of testCase.keywords ?? []) {
      expect(characteristics.keywords).toContain(keyword)
    }
    if (testCase.name === 'Darksteel Axe') {
      expect(deriveCardCharacteristics(equipment, [], seats, state).keywords).toContain('Indestructible')
    }
    if (costCardIds) {
      expect(seats[0].graveyardCards.map((card) => card.id)).toContain(costCardIds[0])
    }
  })

  it('reduces Dragonfire Blade’s Equip cost by the target creature’s colors', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Dragonfire Blade'), ownerSeatId: 1, rotation: 0 }
    const target = createCreature('two-color-target', { colors: ['white', 'blue'] })
    seats[0].battlefieldCards.push(blade, target)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const activation = activateKeywordAbility(seats, state, 1, blade.id, 'equip', target.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(blade.attachedToCardId).toBe(target.id)
  })

  it('limits Dark Knight’s Greatsword’s life-payment Equip to once each turn', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sword = { ...cards.get("Dark Knight's Greatsword"), ownerSeatId: 1, rotation: 0 }
    const target = createCreature('knight-target')
    seats[0].battlefieldCards.push(sword, target)
    const state = createTurnState()

    equipAndResolve(seats, state, 1, sword.id, target.id)
    expect(seats[0].lifeTotal).toBe(37)
    expect(deriveCardCharacteristics(target, [], seats, state).typeLine).toContain('Knight')
    const secondActivation = activateKeywordAbility(seats, state, 1, sword.id, 'equip', target.id)
    expect(secondActivation.ok).toBe(false)
    expect(secondActivation.error).toContain('once each turn')
  })

  it('creates and equips Dark Knight’s Greatsword’s Job Select Hero', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sword = { ...cards.get("Dark Knight's Greatsword"), ownerSeatId: 1 }
    seats[0].handCards.push(sword)
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const battlefieldSword = castAndResolve(seats, state, 1, sword)
    resolveEntryTriggers(seats, state, 1, 'job-select-hero')
    const hero = seats[0].battlefieldCards.find((card) => card.isToken === true)
    expect(deriveCardCharacteristics(hero, [], seats, state).typeLine).toContain('Knight')
    expect(battlefieldSword.attachedToCardId).toBe(hero.id)
    expect(deriveCardCharacteristics(hero, [], seats, state).power).toBe(4)
  })

  it('enforces Dúnedain Blade’s Human Equip cost and permits its regular Equip cost', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Dúnedain Blade'), ownerSeatId: 1, rotation: 0 }
    const human = createCreature('dunedain-human', { type_line: 'Creature — Human' })
    const other = createCreature('dunedain-other')
    seats[0].battlefieldCards.push(blade, human, other)
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()

    const rejected = activateKeywordAbility(
      seats, state, 1, blade.id, 'equip', other.id, undefined, undefined, undefined, undefined,
      undefined, undefined, 0,
    )
    expect(rejected.ok).toBe(false)
    expect(rejected.error).toContain('Human')

    const humanEquip = activateKeywordAbility(
      seats, state, 1, blade.id, 'equip', human.id, undefined, undefined, undefined, undefined,
      undefined, undefined, 0,
    )
    expect(humanEquip.ok, humanEquip.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    seats[0].manaCounters.colorless = 3
    const regularEquip = activateKeywordAbility(
      seats, state, 1, blade.id, 'equip', other.id, undefined, undefined, undefined, undefined,
      undefined, undefined, 1,
    )
    expect(regularEquip.ok, regularEquip.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(blade.attachedToCardId).toBe(other.id)
  })

  it('creates a Rebel with Dragonwing Glider and attaches it for Mirrodin', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const glider = { ...cards.get('Dragonwing Glider'), ownerSeatId: 1 }
    seats[0].handCards.push(glider)
    seats[0].manaCounters.red = 2
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    const battlefieldGlider = castAndResolve(seats, state, 1, glider)
    resolveEntryTriggers(seats, state, 1, 'for-mirrodin-rebel')
    const rebel = seats[0].battlefieldCards.find((card) => card.isToken === true)
    expect(rebel?.type_line).toContain('Rebel')
    expect(battlefieldGlider.attachedToCardId).toBe(rebel.id)
    const characteristics = deriveCardCharacteristics(rebel, [], seats, state)
    expect(characteristics.power).toBe(4)
    expect(characteristics.toughness).toBe(4)
    expect(characteristics.keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))
  })

  it('creates and equips the Dwarf token for Dwarven Shortsword', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const shortsword = { ...cards.get('Dwarven Shortsword'), ownerSeatId: 1 }
    seats[0].handCards.push(shortsword)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    const battlefieldShortsword = castAndResolve(seats, state, 1, shortsword)
    resolveEntryTriggers(seats, state, 1, 'dwarven-shortsword-token')
    const dwarf = seats[0].battlefieldCards.find((card) => card.isToken === true)
    expect(dwarf?.type_line).toContain('Dwarf')
    expect(battlefieldShortsword.attachedToCardId).toBe(dwarf.id)
    expect(deriveCardCharacteristics(dwarf, [], seats, state)).toMatchObject({
      power: 3,
      toughness: 4,
    })
  })

  it('fortifies a land with Darksteel Garrison and triggers when it becomes tapped', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const garrison = { ...cards.get('Darksteel Garrison'), ownerSeatId: 1 }
    const land = {
      id: 'fortified-forest',
      name: 'Forest',
      ownerSeatId: 1,
      type_line: 'Basic Land — Forest',
      keywords: [],
      rotation: 0,
    }
    const creature = createCreature('garrison-trigger-target')
    seats[0].handCards.push(garrison)
    seats[0].battlefieldCards.push(land, creature)
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()

    castAndResolve(seats, state, 1, garrison)
    expect(activateKeywordAbility(seats, state, 1, garrison.id, 'fortify', creature.id).ok).toBe(false)
    expect(activateKeywordAbility(seats, state, 1, garrison.id, 'fortify', land.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(land, [], seats, state).keywords).toContain('Indestructible')

    const manaActivation = tapBasicLandForMana(seats, state, 1, land.id)
    expect(manaActivation.ok, manaActivation.error).toBe(true)
    expect(manaActivation.events).toContainEqual(expect.objectContaining({
      type: 'permanent-became-tapped',
      cardId: land.id,
    }))
    const triggerDefinitions = flatBattlefieldTriggers(seats, manaActivation.events, state)
    expect(queueTriggeredAbilities(seats, state, manaActivation.events, triggerDefinitions)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    const garrisonTriggerResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(garrisonTriggerResolution.ok, garrisonTriggerResolution.error).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).power).toBe(3)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).toughness).toBe(3)
  })

  it('gives Diviner’s Wand’s attached creature +1/+1 and flying when its controller draws', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const wand = { ...cards.get("Diviner's Wand"), ownerSeatId: 1, rotation: 0 }
    const target = createCreature('wand-target')
    seats[0].battlefieldCards.push(wand, target)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    equipAndResolve(seats, state, 1, wand.id, target.id)
    const drawEvents = [{ type: 'card-drawn', seatId: 1, cardId: 'drawn-card' }]
    const triggerDefinitions = flatBattlefieldTriggers(seats, drawEvents, state)
    expect(queueTriggeredAbilities(seats, state, drawEvents, triggerDefinitions)).toBe(1)
    const wandTriggerResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(wandTriggerResolution.ok, wandTriggerResolution.error).toBe(true)
    const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
    expect(characteristics.power).toBe(3)
    expect(characteristics.toughness).toBe(3)
    expect(characteristics.keywords).toContain('Flying')
  })

  it('grants Dragonfire Blade hexproof from monocolored sources only', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Dragonfire Blade'), ownerSeatId: 1, rotation: 0 }
    const target = createCreature('dragonfire-target')
    seats[0].battlefieldCards.push(blade, target)
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()
    equipAndResolve(seats, state, 1, blade.id, target.id)
    const monoSource = { id: 'mono-source', type_line: 'Instant', colors: ['U'] }
    const multicolorSource = { id: 'multi-source', type_line: 'Instant', colors: ['U', 'R'] }

    expect(isLegalTarget(seats, state, { cardId: target.id }, 2, monoSource)).toBe(false)
    expect(isLegalTarget(seats, state, { cardId: target.id }, 2, multicolorSource)).toBe(true)
  })

  it('grants and accounts for Dwarven Mattock’s ward {1}', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const mattock = { ...cards.get('Dwarven Mattock'), ownerSeatId: 1, rotation: 0 }
    const dwarf = createCreature('mattock-dwarf', { type_line: 'Creature — Dwarf' })
    seats[0].battlefieldCards.push(dwarf)
    seats[0].handCards.push(mattock)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    castAndResolve(seats, state, 1, mattock)
    resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: dwarf.id }).ok).toBe(true)
    const entryResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(entryResolution.ok, entryResolution.error).toBe(true)
    const battlefieldMattock = seats[0].battlefieldCards.find((card) => card.id === mattock.id)
    expect(battlefieldMattock?.attachedToCardId).toBe(dwarf.id)
    expect(deriveCardCharacteristics(dwarf, [], seats, state).keywords).toContain('Ward')
    expect(getKeywordValue(dwarf, 'Ward')).toBe(1)
  })

  it('lets Dancing Sword become a Construct after its equipped creature dies', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sword = { ...cards.get('Dancing Sword'), ownerSeatId: 1, rotation: 0 }
    const creature = createCreature('dancing-sword-creature')
    seats[0].battlefieldCards.push(sword, creature)
    sword.attachedToCardId = creature.id
    const state = createTurnState()
    const deathEvent = [{
      type: 'creature-died',
      cardId: creature.id,
      seatId: 1,
      attachedEquipmentCardIds: [sword.id],
    }]

    expect(queueTriggeredAbilities(
      seats,
      state,
      deathEvent,
      flatBattlefieldTriggers(seats, deathEvent, state),
    )).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).pendingKeywordChoice)
      .toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    const swordChoice = resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' })
    expect(swordChoice.ok, swordChoice.error).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(sword.type_line).toBe('Artifact Creature — Construct')
    expect(sword.keywords).toEqual(expect.arrayContaining(['Flying', 'Ward']))
    expect(sword.keywordValues).toMatchObject({ Ward: 1 })
  })

  it('lets Deathrender put a creature from hand onto the battlefield and attach to it', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const deathrender = { ...cards.get('Deathrender'), ownerSeatId: 1, rotation: 0 }
    const creature = createCreature('deathrendered-creature')
    seats[0].battlefieldCards.push(deathrender)
    seats[0].handCards.push(creature)
    const state = createTurnState()
    const deathEvent = [{
      type: 'creature-died',
      cardId: 'old-equipped-creature',
      seatId: 1,
      attachedEquipmentCardIds: [deathrender.id],
    }]

    expect(queueTriggeredAbilities(
      seats,
      state,
      deathEvent,
      flatBattlefieldTriggers(seats, deathEvent, state),
    )).toBe(1)
    resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(state.pendingKeywordChoice?.decision?.options).toEqual([
      expect.objectContaining({ value: creature.id }), { value: 'decline', label: 'Decline' }])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].handCards).not.toContain(creature)
    expect(seats[0].battlefieldCards).toContain(creature)
    expect(deathrender.attachedToCardId).toBe(creature.id)
  })

  it('links Eater of Virtue’s exiled creature keywords to the Equipment', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const eater = { ...cards.get('Eater of Virtue'), ownerSeatId: 1, rotation: 0 }
    const target = createCreature('eater-target')
    seats[0].battlefieldCards.push(eater, target)
    seats[0].exileCards = []
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    equipAndResolve(seats, state, 1, eater.id, target.id)
    seats[0].exileCards.push({
      id: 'exiled-flyer',
      name: 'Exiled Flyer',
      type_line: 'Creature',
      keywords: ['Flying'],
      exiledWithCardId: eater.id,
    })
    expect(deriveCardCharacteristics(target, [], seats, state).keywords).toContain('Flying')
  })

  it('offers the optional Draugr’s Helm token payment with its colored cost', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const helm = { ...cards.get("Draugr's Helm"), ownerSeatId: 1, rotation: 0 }
    seats[0].handCards.push(helm)
    Object.assign(seats[0].manaCounters, { black: 2, colorless: 3 })
    const state = createTurnState()

    castAndResolve(seats, state, 1, helm)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(state.pendingKeywordChoice?.decision?.mana).toEqual({ generic: 2, black: 1 })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }).ok).toBe(true)
    const zombie = seats[0].battlefieldCards.find((card) => card.name === 'Zombie Berserker')
    expect(zombie).toBeDefined()
    const battlefieldHelm = seats[0].battlefieldCards.find((card) => card.id === helm.id)
    expect(battlefieldHelm?.attachedToCardId).toBe(zombie?.id)
  })

  it('exiles a creature linked to Eater of Virtue when the equipped creature dies', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const eater = { ...cards.get('Eater of Virtue'), ownerSeatId: 1, rotation: 0 }
    const deadCreature = createCreature('eater-dead-creature')
    seats[0].battlefieldCards.push(eater)
    seats[0].graveyardCards.push(deadCreature)
    eater.attachedToCardId = deadCreature.id
    const state = createTurnState()
    const deathEvent = [{
      type: 'creature-died',
      cardId: deadCreature.id,
      seatId: 1,
      attachedEquipmentCardIds: [eater.id],
    }]

    expect(queueTriggeredAbilities(
      seats,
      state,
      deathEvent,
      flatBattlefieldTriggers(seats, deathEvent, state),
    )).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].exileCards?.find((card) => card.id === deadCreature.id)?.exiledWithCardId)
      .toBe(eater.id)
  })

  it('taps the creature when Enormous Energy Blade becomes attached', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Enormous Energy Blade'), ownerSeatId: 1, rotation: 0 }
    const creature = createCreature('energy-blade-target')
    seats[0].battlefieldCards.push(blade, creature)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    equipAndResolve(seats, state, 1, blade.id, creature.id)
    expect(blade.attachedToCardId).toBe(creature.id)
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.rotation).toBe(90)
  })

  it('makes Drossclaw’s attached creature cause each opponent to lose life on attack', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const claw = { ...cards.get('Drossclaw'), ownerSeatId: 1, rotation: 0 }
    const creature = createCreature('drossclaw-attacker')
    seats[0].battlefieldCards.push(claw, creature)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    equipAndResolve(seats, state, 1, claw.id, creature.id)
    const attackEvent = [{ type: 'creature-attacks', cardId: creature.id, seatId: 1, targetSeatId: 2 }]

    expect(queueTriggeredAbilities(
      seats,
      state,
      attackEvent,
      flatBattlefieldTriggers(seats, attackEvent, state),
    )).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(39)
  })

  it('activates Deconstruction Hammer to destroy an artifact or enchantment', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const hammer = { ...cards.get('Deconstruction Hammer'), ownerSeatId: 1, rotation: 0 }
    const artifact = {
      id: 'deconstruction-target',
      name: 'Target Artifact',
      type_line: 'Artifact',
      ownerSeatId: 2,
      rotation: 0,
    }
    seats[0].battlefieldCards.push(hammer)
    seats[1].battlefieldCards.push(artifact)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    const activation = activateLandAbility(seats, state, 1, hammer.id, 0, artifact.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContain(artifact)
    expect(seats[1].graveyardCards).toContain(artifact)
    expect(seats[0].graveyardCards).toContain(hammer)
  })

  it('animates Ensouled Scimitar into a flying 1/5 Spirit until end of turn', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const scimitar = { ...cards.get('Ensouled Scimitar'), ownerSeatId: 1, rotation: 0 }
    seats[0].battlefieldCards.push(scimitar)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    const activation = activateLandAbility(seats, state, 1, scimitar.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(scimitar, state.continuousEffects, seats, state)).toMatchObject({
      power: 1,
      toughness: 5,
    })
    expect(deriveCardCharacteristics(scimitar, state.continuousEffects, seats, state).keywords)
      .toContain('Flying')
  })

  it('deals Daredevil’s Billy Club entry damage and makes its controller lose life', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const club = { ...cards.get("Daredevil's Billy Club"), ownerSeatId: 1 }
    const target = createCreature('billy-club-target', { ownerSeatId: 2, toughness: '5' })
    seats[0].handCards.push(club)
    seats[1].battlefieldCards.push(target)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    castAndResolve(seats, state, 1, club)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(target.damageMarked).toBe(2)
    expect(seats[0].lifeTotal).toBe(39)
  })

  it('ventures into a dungeon when the creature equipped with Delver’s Torch attacks', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const torch = { ...cards.get("Delver's Torch"), ownerSeatId: 1 }
    const attacker = createCreature('delvers-torch-attacker', { enteredTurnNumber: 0 })
    const dungeon: any = {
      id: 'delvers-torch-dungeon',
      name: 'Test Dungeon',
      type_line: 'Dungeon',
      oracle_text: 'Dungeon\nEntrance — Scry 1',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(torch, attacker, dungeon)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()
    equipAndResolve(seats, state, 1, torch.id, attacker.id)

    const attackState = createTurnState({ step: 'declareAttackers' })
    expect(declareAttacker(seats, attackState, 1, attacker.id, 2).ok).toBe(true)
    const passed = passCombatPriority(seats, attackState)
    const resolution = resolveTopOfStack(
      seats,
      passed.turnState,
      getBattlefieldTriggeredAbilities,
    )
    expect(resolution.ok, resolution.error).toBe(true)
    expect(dungeon.dungeonRoom).toBe(0)
  })

  it('creates a Treasure when the creature equipped with Diamond Pick-Axe attacks', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const pickaxe = { ...cards.get('Diamond Pick-Axe'), ownerSeatId: 1 }
    const attacker = createCreature('diamond-pick-axe-attacker', { enteredTurnNumber: 0 })
    seats[0].battlefieldCards.push(pickaxe, attacker)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    equipAndResolve(seats, state, 1, pickaxe.id, attacker.id)

    const attackState = createTurnState({ step: 'declareAttackers' })
    expect(declareAttacker(seats, attackState, 1, attacker.id, 2).ok).toBe(true)
    const passed = passCombatPriority(seats, attackState)
    expect(resolveTopOfStack(seats, passed.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(
      expect.objectContaining({ name: 'Treasure', isToken: true }),
    )
  })

  it('attaches Diviner’s Wand to an entering Wizard and grants its draw ability', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const wand = { ...cards.get("Diviner's Wand"), ownerSeatId: 1 }
    const wizard = createCreature('diviners-wand-wizard', {
      type_line: 'Creature — Wizard',
      cmc: 2,
    })
    seats[0].battlefieldCards.push(wand, wizard)
    const state = createTurnState()
    const events = [{ type: 'permanent-entered', cardId: wizard.id, seatId: 1 }]

    expect(queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).pendingKeywordChoice)
      .toBe(true)
    expect(chooseAttachTarget(seats, state, wizard.id)).toBe(true)
    expect(resolveRemaining(seats, state)).toBe(true)
    expect(wand.attachedToCardId).toBe(wizard.id)
    seats[0].mainDeck.push({ id: 'wand-draw-card', name: 'Drawn card', type_line: 'Sorcery' })
    seats[0].manaCounters.colorless = 4
    const activation = activateLandAbility(seats, state, 1, wizard.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: 'wand-draw-card' }))
  })

  it('optionally attaches Doc Ock’s Tentacles to an entering high-mana-value creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const tentacles = { ...cards.get("Doc Ock's Tentacles"), ownerSeatId: 1 }
    const creature = createCreature('doc-ock-target', { cmc: 5 })
    seats[0].battlefieldCards.push(tentacles, creature)
    const state = createTurnState()
    const events = [{ type: 'permanent-entered', cardId: creature.id, seatId: 1 }]

    expect(queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.optionalSelection).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(tentacles.attachedToCardId).toBe(creature.id)
  })

  it('creates and attaches Dragoon’s Lance to its Job Select Hero', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const lance = { ...cards.get("Dragoon's Lance"), ownerSeatId: 1 }
    seats[0].handCards.push(lance)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    const battlefieldLance = castAndResolve(seats, state, 1, lance)
    resolveEntryTriggers(seats, state, 1, 'job-select-hero')
    const hero = seats[0].battlefieldCards.find((card) => card.name === 'Hero')
    expect(hero?.type_line).toContain('Hero')
    expect(battlefieldLance?.attachedToCardId).toBe(hero?.id)
    expect(deriveCardCharacteristics(hero, [], seats, state).typeLine).toContain('Knight')
    expect(deriveCardCharacteristics(hero, [], seats, state).keywords).toContain('Flying')
  })

  it('optionally attaches Dredging Claw to a creature entering from its controller’s graveyard', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const claw = { ...cards.get('Dredging Claw'), ownerSeatId: 1 }
    const creature = createCreature('dredging-claw-entry')
    seats[0].battlefieldCards.push(claw, creature)
    const state = createTurnState()
    const events = [{
      type: 'permanent-entered',
      cardId: creature.id,
      seatId: 1,
      sourceZone: 'graveyard',
    }]

    expect(queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)).toBe(1)
    resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    // The attachment is optional: the controller confirms the entering creature.
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(chooseAttachTarget(seats, state, creature.id)).toBe(true)
    expect(resolveRemaining(seats, state)).toBe(true)
    expect(claw.attachedToCardId).toBe(creature.id)
  })

  it('does not trigger Dredging Claw for a creature entering from another zone', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const claw = { ...cards.get('Dredging Claw'), ownerSeatId: 1 }
    const creature = createCreature('dredging-claw-not-from-graveyard')
    seats[0].battlefieldCards.push(claw, creature)
    const state = createTurnState()
    const events = [{
      type: 'permanent-entered',
      cardId: creature.id,
      seatId: 1,
      sourceZone: 'hand',
    }]

    expect(queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)).toBe(0)
    expect(state.stack).toHaveLength(0)
  })

  it('attaches Dwarven Mattock to a chosen Dwarf when it enters', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const mattock = { ...cards.get('Dwarven Mattock'), ownerSeatId: 1 }
    const dwarf = createCreature('mattock-dwarf', { type_line: 'Creature — Dwarf' })
    const other = createCreature('mattock-nondwarf')
    seats[0].handCards.push(mattock)
    seats[0].battlefieldCards.push(dwarf, other)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    castAndResolve(seats, state, 1, mattock)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.candidateCards.map((candidate) => candidate.id))
      .toEqual([dwarf.id])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: dwarf.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const battlefieldMattock = seats[0].battlefieldCards.find((card) => card.id === mattock.id)
    expect(battlefieldMattock?.attachedToCardId).toBe(dwarf.id)
  })

  it('uses Dueling Rapier’s flash and attaches it to its controller’s chosen creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const rapier = { ...cards.get('Dueling Rapier'), ownerSeatId: 1 }
    const creature = createCreature('dueling-rapier-target')
    seats[0].handCards.push(rapier)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 4
    const state = createTurnState({
      activeSeatId: 2,
      prioritySeatId: 1,
    })

    expect(getCardSpellDefinition(rapier)?.speed).toBe('instant')
    const cast = castSpell(seats, state, 1, rapier.id, getCardSpellDefinition(rapier))
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const battlefieldRapier = seats[0].battlefieldCards.find((card) => card.id === rapier.id)
    expect(battlefieldRapier?.attachedToCardId).toBe(creature.id)
  })

  it('uses Embercleave’s flash, attack-based cost reduction, and enters-attached trigger', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const cleave = { ...cards.get('Embercleave'), ownerSeatId: 1 }
    const firstAttacker = createCreature('embercleave-attacker-one', { enteredTurnNumber: 0 })
    const secondAttacker = createCreature('embercleave-attacker-two', { enteredTurnNumber: 0 })
    seats[0].handCards.push(cleave)
    seats[0].battlefieldCards.push(firstAttacker, secondAttacker)
    seats[0].manaCounters.red = 2
    seats[0].manaCounters.colorless = 2
    const state = createTurnState({ step: 'declareAttackers' })
    expect(declareAttacker(seats, state, 1, firstAttacker.id, 2).ok).toBe(true)
    expect(declareAttacker(seats, state, 1, secondAttacker.id, 2).ok).toBe(true)

    expect(getCardSpellDefinition(cleave)?.speed).toBe('instant')
    const cast = castSpell(seats, state, 1, cleave.id, getCardSpellDefinition(cleave))
    expect(cast.ok, cast.error).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: firstAttacker.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const battlefieldCleave = seats[0].battlefieldCards.find((card) => card.id === cleave.id)
    expect(battlefieldCleave?.attachedToCardId).toBe(firstAttacker.id)
  })

  it.each([
    {
      name: 'Dwarven Hammer',
      manaCounters: { red: 1, colorless: 4 },
      tokenName: 'Dwarf Berserker',
    },
    {
      name: 'Elven Bow',
      manaCounters: { green: 1, colorless: 2 },
      tokenName: 'Elf Warrior',
    },
  ])('$name offers its optional token-and-attach entry ability', async (testCase) => {
    const cards = await loadCards()
    const seats = createSeats()
    const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
    seats[0].handCards.push(equipment)
    Object.assign(seats[0].manaCounters, testCase.manaCounters)
    const state = createTurnState()

    castAndResolve(seats, state, 1, equipment)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }).ok).toBe(true)
    const token = seats[0].battlefieldCards.find((card) => card.name === testCase.tokenName)
    const battlefieldEquipment = seats[0].battlefieldCards.find((card) => card.id === equipment.id)
    expect(token?.isToken).toBe(true)
    expect(battlefieldEquipment?.attachedToCardId).toBe(token?.id)
  })
})

describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 5)', () => {
  it('loads all 30 slice-five cards from the local catalog', async () => {
    const cards = await loadCards()
    expect(cardsInSliceFive).toHaveLength(30)
    for (const name of cardsInSliceFive) {
      expect(cards.has(name), name).toBe(true)
      expect(getCardSpellDefinition(cards.get(name)), name).toBeTruthy()
    }
  })

  it.each(sliceFivePowerCases)('$name applies its slice-five P/T profile', async (testCase) => {
    const cards = await loadCards()
    const seats = createSeats()
    const equipment = { ...cards.get(testCase.name), ownerSeatId: 1, rotation: 0 }
    const target = createCreature('slice-five-target', {
      ...(testCase.setup === 'legendary-target'
        ? { type_line: 'Legendary Creature — Human' }
        : {}),
      ...(testCase.setup === 'toughness-four' ? { toughness: '4' } : {}),
    })
    seats[0].battlefieldCards.push(equipment, target)
    Object.assign(seats[0].manaCounters, {
      white: 20,
      blue: 20,
      black: 20,
      red: 20,
      green: 20,
      colorless: 20,
    })
    if (testCase.setup === 'two-charge-counters') equipment.chargeCounters = 2
    if (testCase.setup === 'gavel-three-counters') equipment.chargeCounters = 3
    if (testCase.setup === 'two-gates') {
      seats[0].battlefieldCards.push(
        { id: 'slice-five-gate-one', type_line: 'Land — Gate' },
        { id: 'slice-five-gate-two', type_line: 'Land — Gate' },
      )
    }
    if (testCase.setup === 'two-instant-sorcery-cards') {
      seats[0].graveyardCards.push(
        { id: 'slice-five-instant', type_line: 'Instant' },
        { id: 'slice-five-sorcery', type_line: 'Sorcery' },
      )
    }
    if (testCase.setup === 'extra-equipment') {
      seats[0].battlefieldCards.push({
        id: 'slice-five-extra-equipment',
        type_line: 'Artifact — Equipment',
        attachedToCardId: target.id,
      })
    }
    const state = createTurnState()
    const keywordCostIndex = testCase.name === 'Gavel of the Righteous' ? 1 : undefined
    equipAndResolve(
      seats,
      state,
      1,
      equipment.id,
      target.id,
      keywordCostIndex,
      undefined,
      testCase.name === 'Gavel of the Righteous' ? 'charge' : undefined,
    )
    expect(equipment.attachedToCardId).toBe(target.id)
    const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
    expect(characteristics.power).toBe(testCase.power)
    expect(characteristics.toughness).toBe(testCase.toughness)
    for (const keyword of testCase.keywords ?? []) {
      expect(characteristics.keywords).toContain(keyword)
    }
  })

  it('requires a legal toughness for Gate Smasher at activation and resolution', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const smasher = { ...cards.get('Gate Smasher'), ownerSeatId: 1 }
    const target = createCreature('gate-smasher-target', { toughness: '4' })
    seats[0].battlefieldCards.push(smasher, target)
    seats[0].manaCounters.colorless = 6
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, smasher.id, 'equip', target.id).ok).toBe(true)
    target.toughness = '3'
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(smasher.attachedToCardId).toBeUndefined()

    target.toughness = '3'
    const illegalActivation = activateKeywordAbility(
      seats,
      state,
      1,
      smasher.id,
      'equip',
      target.id,
    )
    expect(illegalActivation.ok).toBe(false)
    expect(illegalActivation.error).toContain('toughness 4 or greater')
  })

  it('reduces Ghostfire Blade’s Equip cost only for a colorless creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Ghostfire Blade'), ownerSeatId: 1 }
    const colorlessTarget = createCreature('ghostfire-colorless')
    const coloredTarget = createCreature('ghostfire-colored', { colors: ['red'] })
    seats[0].battlefieldCards.push(blade, colorlessTarget, coloredTarget)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    const reducedActivation = activateKeywordAbility(
      seats,
      state,
      1,
      blade.id,
      'equip',
      colorlessTarget.id,
    )
    expect(reducedActivation.ok, reducedActivation.error).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)

    seats[0].manaCounters.colorless = 1
    const fullCostActivation = activateKeywordAbility(
      seats,
      state,
      1,
      blade.id,
      'equip',
      coloredTarget.id,
    )
    expect(fullCostActivation.ok).toBe(false)
    expect(fullCostActivation.error).toContain('not have enough mana')
  })

  it('removes a charge counter to pay Gavel of the Righteous’s alternative Equip cost', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const gavel = { ...cards.get('Gavel of the Righteous'), ownerSeatId: 1, chargeCounters: 1 }
    const target = createCreature('gavel-target')
    seats[0].battlefieldCards.push(gavel, target)
    const state = createTurnState()

    const activation = activateKeywordAbility(
      seats,
      state,
      1,
      gavel.id,
      'equip',
      target.id,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      1,
      'charge',
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(gavel.chargeCounters ?? 0).toBe(0)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)

    gavel.chargeCounters = 0
    const rejected = activateKeywordAbility(
      seats,
      state,
      1,
      gavel.id,
      'equip',
      target.id,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      1,
      'charge',
    )
    expect(rejected.ok).toBe(false)
    expect(rejected.error).toContain('not enough charge counters')
  })

  it('grants Gavel of the Righteous double strike only with four charge counters', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const gavel = {
      ...cards.get('Gavel of the Righteous'),
      ownerSeatId: 1,
      chargeCounters: 3,
      counters: { shield: 1 },
    }
    const target = createCreature('gavel-threshold-target')
    seats[0].battlefieldCards.push(gavel, target)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    const manaEquip = activateKeywordAbility(
      seats,
      state,
      1,
      gavel.id,
      'equip',
      target.id,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      0,
    )
    expect(manaEquip.ok, manaEquip.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(target, [], seats, state).keywords).toContain('Double strike')
    expect(deriveCardCharacteristics(target, [], seats, state)).toMatchObject({
      power: 6,
      toughness: 6,
    })

    const counterEquip = activateKeywordAbility(
      seats,
      state,
      1,
      gavel.id,
      'equip',
      target.id,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      1,
      'shield',
    )
    expect(counterEquip.ok, counterEquip.error).toBe(true)
    expect(deriveCardCharacteristics(target, [], seats, state).keywords).not.toContain('Double strike')
    expect(deriveCardCharacteristics(target, [], seats, state)).toMatchObject({
      power: 5,
      toughness: 5,
    })
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  })

  it('creates and equips the Goldwarden’s Helm Rebel token', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const helm = { ...cards.get("Goldwarden's Helm"), ownerSeatId: 1 }
    seats[0].handCards.push(helm)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    castAndResolve(seats, state, 1, helm)
    resolveEntryTriggers(seats, state, 1, 'goldwarden-rebel')
    const battlefieldHelm = seats[0].battlefieldCards.find((card) => card.id === helm.id)
    const rebel = seats[0].battlefieldCards.find((card) =>
      card.id === battlefieldHelm?.attachedToCardId)
    expect(rebel?.type_line).toContain('Rebel')
    expect(battlefieldHelm?.attachedToCardId).toBe(rebel?.id)
    expect(deriveCardCharacteristics(rebel, [], seats, state)).toMatchObject({
      power: 2,
      toughness: 3,
    })
  })
})

describe('Equipment partial-card completion issue #143', () => {
  it('adds Excalibur II charge counters on controller life gain', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const excalibur = { ...cards.get('Excalibur II'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(excalibur)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'life-changed',
      seatId: 1,
      delta: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(excalibur.chargeCounters).toBe(1)
  })

  it('reduces Excalibur, Sword of Eden’s casting cost for historic permanents', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sword = { ...cards.get('Excalibur, Sword of Eden'), ownerSeatId: 1 }
    seats[0].handCards.push(sword)
    seats[0].battlefieldCards.push({
      id: 'excalibur-historic-artifact',
      type_line: 'Legendary Artifact',
      cmc: 3,
      ownerSeatId: 1,
    })
    seats[0].manaCounters.colorless = 9
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, sword.id, getCardSpellDefinition(sword))
    expect(cast.ok, cast.error).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
  })

  it('reflects Fiendlash damage using the equipped creature power', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const fiendlash = { ...cards.get('Fiendlash'), ownerSeatId: 1 }
    const equipped = createCreature('fiendlash-equipped', { power: '4' })
    fiendlash.attachedToCardId = equipped.id
    seats[0].battlefieldCards.push(equipped, fiendlash)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      targetCardId: equipped.id,
      targetCreaturePower: 4,
      attachedEquipmentCardIds: [fiendlash.id],
      amount: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(36)
  })

  it("adds a charge counter to Gavel of the Righteous at the controller's beginning of combat", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const gavel = { ...cards.get('Gavel of the Righteous'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(gavel)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'beginning-of-combat',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(gavel.chargeCounters).toBe(1)
  })

  it("reattaches Forebear's Blade to a creature its controller controls when the equipped creature dies", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get("Forebear's Blade"), ownerSeatId: 1 }
    const fallen = createCreature('forebears-fallen')
    const survivor = createCreature('forebears-survivor')
    blade.attachedToCardId = fallen.id
    seats[0].battlefieldCards.push(blade, survivor)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-died',
      cardId: fallen.id,
      seatId: 1,
      attachedEquipmentCardIds: [blade.id],
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: survivor.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(blade.attachedToCardId).toBe(survivor.id)
  })

  it("creates and attaches Giant's Amulet's Giant Wizard when its optional cost is paid", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const amulet = { ...cards.get("Giant's Amulet"), ownerSeatId: 1 }
    seats[0].handCards.push(amulet)
    seats[0].manaCounters.blue = 2
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    const battlefieldAmulet = castAndResolve(seats, state, 1, amulet)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }).ok).toBe(true)
    const wizard = seats[0].battlefieldCards.find((card) => card.name === 'Giant Wizard')
    expect(wizard).toMatchObject({
      type_line: 'Token Creature — Giant Wizard',
      power: '4',
      toughness: '4',
      isToken: true,
    })
    expect(battlefieldAmulet?.attachedToCardId).toBe(wizard?.id)
  })

  it('exiles a creature with Glider Staff and grants it an Airbend cast permission', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const staff = { ...cards.get('Glider Staff'), ownerSeatId: 1 }
    const creature = { ...cards.get('Grizzly Bears'), ownerSeatId: 1 }
    seats[0].handCards.push(staff)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    castAndResolve(seats, state, 1, staff)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const exiledCreature = seats[0].exileCards.find((card) => card.id === creature.id)
    expect(exiledCreature?.airbendCastPermission).toMatchObject({
      ownerSeatId: 1,
      sourceCardId: staff.id,
    })

    seats[0].manaCounters.colorless = 2
    const airbendCast = castSpell(
      seats,
      state,
      1,
      creature.id,
      getCardSpellDefinition(exiledCreature),
      undefined,
      [],
      { sourceZone: 'airbend' },
    )
    expect(airbendCast.ok, airbendCast.error).toBe(true)
    expect(seats[0].exileCards.some((card) => card.id === creature.id)).toBe(false)
  })

  it('clears Airbend permission when an exiled card leaves exile without being cast', () => {
    const seats = createSeats()
    const exiledCard = {
      id: 'airbend-permission-card',
      name: 'Airbend permission card',
      airbendCastPermission: { ownerSeatId: 1, sourceCardId: 'glider-staff' },
    }
    seats[0].exileCards = [exiledCard]
    seats[0].exileCount = 1

    expect(moveCardToHand(seats, { id: exiledCard.id, targetSeatId: 1 }).ok).toBe(true)
    expect(exiledCard.airbendCastPermission).toBeUndefined()
    expect(seats[0].handCards).toContain(exiledCard)
  })

  it('amasses and attaches Goblin Army with Goblin Plate Mail', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const armor = { ...cards.get('Goblin Plate Mail'), ownerSeatId: 1 }
    seats[0].handCards.push(armor)
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      armor.id,
      getCardSpellDefinition(armor),
      undefined,
      [],
      { hybridManaPayments: ['black'] },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const battlefieldArmor = seats[0].battlefieldCards.find((card) => card.id === armor.id)
    resolveEntryTriggers(seats, state, 1, 'goblin-army')
    const army = seats[0].battlefieldCards.find((card) =>
      card.type_line?.includes('Army') && card.type_line?.includes('Goblin'))
    expect(army).toMatchObject({ isToken: true, plusOneCounters: 1 })
    expect(battlefieldArmor?.attachedToCardId).toBe(army?.id)
  })

  it('attaches Galadhrim Bow on entry and untaps its target while allowing Flash casting', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const bow = { ...cards.get('Galadhrim Bow'), ownerSeatId: 1 }
    const creature = createCreature('galadhrim-target', { rotation: 90 })
    seats[0].handCards.push(bow)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState({
      activeSeatId: 2,
      prioritySeatId: 1,
    })

    const cast = castSpell(seats, state, 1, bow.id, getCardSpellDefinition(bow))
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    resolveEntryTriggers(seats, state, 1, creature.id)
    const battlefieldBow = seats[0].battlefieldCards.find((card) => card.id === bow.id)
    expect(battlefieldBow?.attachedToCardId).toBe(creature.id)
    expect(creature.rotation).toBe(0)
  })

  it("attaches Falcon's Wing Harness and grants Ward {1}", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const harness = { ...cards.get("Falcon's Wing Harness"), ownerSeatId: 1 }
    const creature = createCreature('falcons-wing-target')
    seats[0].handCards.push(harness)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    castAndResolve(seats, state, 1, harness)
    resolveEntryTriggers(seats, state, 1, creature.id)
    const battlefieldHarness = seats[0].battlefieldCards.find((card) => card.id === harness.id)
    expect(battlefieldHarness?.attachedToCardId).toBe(creature.id)
    expect(getKeywordValue(creature, 'Ward')).toBe(1)
  })

  it("creates a Goblin on Goblin Morningstar's low roll and attaches it on a high roll", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const morningstar = { ...cards.get('Goblin Morningstar'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(morningstar)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'dice-rolled',
      sourceCardId: morningstar.id,
      seatId: 1,
      result: 9,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const lowRollGoblin = seats[0].battlefieldCards.find((card) =>
      card.name === 'Goblin' && card.isToken === true)
    expect(lowRollGoblin).toBeDefined()
    expect(morningstar.attachedToCardId).toBeUndefined()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'dice-rolled',
      sourceCardId: morningstar.id,
      seatId: 1,
      result: 10,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(morningstar.attachedToCardId).toBe(
      seats[0].battlefieldCards.find((card) => card.name === 'Goblin' && card.isToken
        && card.id !== lowRollGoblin?.id)?.id,
    )

    const castSeats = createSeats()
    const castMorningstar = { ...cards.get('Goblin Morningstar'), ownerSeatId: 1 }
    castSeats[0].handCards.push(castMorningstar)
    castSeats[0].manaCounters.red = 1
    castSeats[0].manaCounters.colorless = 1
    const castState = createTurnState()
    castAndResolve(castSeats, castState, 1, castMorningstar)
    expect(resolveTopOfStack(
      castSeats, castState, getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(resolveTopOfStack(
      castSeats, castState, getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(castSeats[0].battlefieldCards.filter((card) =>
      card.name === 'Goblin' && card.isToken)).toHaveLength(1)
  })

  it('creates Food and Treasure from Giant’s Skewer and Goldvein Pick combat damage', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const attacker = createCreature('food-and-treasure-attacker')
    const skewer = { ...cards.get("Giant's Skewer"), ownerSeatId: 1, attachedToCardId: attacker.id }
    const pick = { ...cards.get('Goldvein Pick'), ownerSeatId: 1, attachedToCardId: attacker.id }
    const damagedCreature = createCreature('food-trigger-target', { ownerSeatId: 2 })
    seats[0].battlefieldCards.push(attacker, skewer, pick)
    seats[1].battlefieldCards.push(damagedCreature)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      targetCardId: damagedCreature.id,
      targetIsCreature: true,
      combatDamage: true,
      amount: 2,
    }, {
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      targetSeatId: 2,
      combatDamage: true,
      amount: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(2)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card) => card.name === 'Food' && card.isToken))
      .toHaveLength(1)
    expect(seats[0].battlefieldCards.filter((card) => card.name === 'Treasure' && card.isToken))
      .toHaveLength(1)
  })

  it("lets the defending player sacrifice a creature to Gisa's Favorite Shovel", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const shovel = { ...cards.get("Gisa's Favorite Shovel"), ownerSeatId: 1 }
    const attacker = createCreature('shovel-attacker')
    const defendingCreature = createCreature('shovel-defending-creature', { ownerSeatId: 2 })
    shovel.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(attacker, shovel)
    seats[1].battlefieldCards.push(defendingCreature)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    seats[1].battlefieldCards.push(createCreature('shovel-second-creature', { ownerSeatId: 2 }))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    const choice = resolvePendingKeywordChoice(
      seats, state, 2, { values: [defendingCreature.id] },
    )
    expect(choice.ok, choice.error).toBe(true)
    expect(seats[1].battlefieldCards.some((card) => card.id === defendingCreature.id)).toBe(false)
    expect(seats[0].battlefieldCards.map((card) => card.name)).toContain('Walker')
  })

  it('casts a spell from hand with Glamdring after combat damage to a player', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const glamdring = { ...cards.get('Glamdring'), ownerSeatId: 1 }
    const attacker = createCreature('glamdring-attacker')
    const opt = { ...cards.get('Opt'), ownerSeatId: 1 }
    glamdring.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(attacker, glamdring)
    seats[0].handCards.push(opt)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      targetSeatId: 2,
      combatDamage: true,
      amount: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    const spellCast = castSpell(
      seats,
      state,
      1,
      opt.id,
      getCardSpellDefinition(opt),
      undefined,
      [],
      { sourceZone: 'effect' },
    )
    expect(spellCast.ok, spellCast.error).toBe(true)
    expect(state.stack.some((item) => item.cardSnapshot?.id === opt.id)).toBe(true)
  })

  it('exiles a combat creature with Godsend and prevents opponents casting its name', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const godsend = { ...cards.get('Godsend'), ownerSeatId: 1 }
    const attacker = createCreature('godsend-attacker')
    const blocker = { ...cards.get('Grizzly Bears'), id: 'godsend-blocker', ownerSeatId: 2 }
    const duplicate = { ...cards.get('Grizzly Bears'), id: 'godsend-duplicate', ownerSeatId: 2 }
    godsend.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(attacker, godsend)
    seats[1].battlefieldCards.push(blocker)
    seats[1].handCards.push(duplicate)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-becomes-blocked',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      combatCreatureCardIds: [attacker.id, blocker.id],
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options).toContainEqual({ value: 'decline', label: 'Decline' })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: blocker.id }).ok).toBe(true)
    expect(seats[1].exileCards.find((card) => card.id === blocker.id)?.exiledWithCardId)
      .toBe(godsend.id)
    seats[1].manaCounters.green = 1
    seats[1].manaCounters.colorless = 1
    state.activeSeatId = 2
    state.prioritySeatId = 2
    const restrictedCast = castSpell(
      seats,
      state,
      2,
      duplicate.id,
      getCardSpellDefinition(duplicate),
    )
    expect(restrictedCast.ok).toBe(false)
    expect(restrictedCast.error).toContain('Godsend')
  })

  it('creates the printed Glimmer and Treasure tokens from Glimmerlight and Gold Pan', async () => {
    const cards = await loadCards()
    for (const [name, tokenName] of [
      ['Glimmerlight', 'Glimmer'],
      ['Gold Pan', 'Treasure'],
    ]) {
      const seats = createSeats()
      const equipment = { ...cards.get(name), ownerSeatId: 1 }
      seats[0].handCards.push(equipment)
      seats[0].manaCounters.colorless = 2
      const state = createTurnState()

      castAndResolve(seats, state, 1, equipment)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].battlefieldCards.some((card) =>
        card.name === tokenName && card.isToken === true)).toBe(true)
    }
  })

  it("sacrifices Grafted Wargear's former creature when it is reattached", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const wargear = { ...cards.get('Grafted Wargear'), ownerSeatId: 1 }
    const firstCreature = createCreature('wargear-first')
    const secondCreature = createCreature('wargear-second')
    wargear.attachedToCardId = firstCreature.id
    seats[0].battlefieldCards.push(wargear, firstCreature, secondCreature)
    seats[0].manaCounters.colorless = 0
    const state = createTurnState()

    const activation = activateKeywordAbility(
      seats, state, 1, wargear.id, 'equip', secondCreature.id,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(wargear.attachedToCardId).toBe(secondCreature.id)
    expect(seats[0].battlefieldCards.some((card) => card.id === firstCreature.id)).toBe(false)
  })

  it("sacrifices Grafted Exoskeleton's former creature when it is reattached", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const exoskeleton = { ...cards.get('Grafted Exoskeleton'), ownerSeatId: 1 }
    const firstCreature = createCreature('exoskeleton-first')
    const secondCreature = createCreature('exoskeleton-second')
    exoskeleton.attachedToCardId = firstCreature.id
    seats[0].battlefieldCards.push(exoskeleton, firstCreature, secondCreature)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const activation = activateKeywordAbility(
      seats, state, 1, exoskeleton.id, 'equip', secondCreature.id,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(exoskeleton.attachedToCardId).toBe(secondCreature.id)
    expect(seats[0].battlefieldCards.some((card) => card.id === firstCreature.id)).toBe(false)
  })
})

