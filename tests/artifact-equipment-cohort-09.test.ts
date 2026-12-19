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
  cardsInIssue149,
  loadCards,
  castAndResolve,
  equipAndResolve,
  passCombatPriority,
  resolveRemaining,
} from './support/artifact-equipment-helpers'

describe('Equipment partial-card completion issue #146: supported trigger mechanics', () => {
  it('attaches Sword of the Squeak to an entering creature of a supported subtype', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sword = { ...cards.get('Sword of the Squeak'), ownerSeatId: 1 }
    const mouse = createCreature('slice-thirteen-entering-mouse', { type_line: 'Creature — Mouse' })
    seats[0].battlefieldCards.push(sword, mouse)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: mouse.id,
      seatId: 1,
      typeLine: mouse.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    const targetResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(targetResolution.ok, targetResolution.error).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(sword.attachedToCardId).toBe(mouse.id)
  })

  it('draws for each controlled Equipment when Swordsman’s Steel enters', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const steel = { ...cards.get("Swordsman's Steel"), ownerSeatId: 1 }
    const otherEquipment = { ...cards.get('Sylvok Lifestaff'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(otherEquipment)
    seats[0].handCards.push(steel)
    seats[0].mainDeck.push(
      { id: 'slice-thirteen-steel-draw-1', name: 'Draw 1', type_line: 'Instant' },
      { id: 'slice-thirteen-steel-draw-2', name: 'Draw 2', type_line: 'Instant' },
    )
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()
    castAndResolve(seats, state, 1, steel)

    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards.map((card) => card.id).sort()).toEqual([
      'slice-thirteen-steel-draw-1',
      'slice-thirteen-steel-draw-2',
    ])
  })

  it('uses each player hand size for Sword of War and Peace damage and life', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sword = { ...cards.get('Sword of War and Peace'), ownerSeatId: 1 }
    const attacker = createCreature('slice-thirteen-war-peace-attacker', { enteredTurnNumber: 0 })
    sword.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(sword, attacker)
    seats[0].handCards.push(
      { id: 'slice-thirteen-war-peace-own-1', name: 'Own 1', type_line: 'Instant' },
      { id: 'slice-thirteen-war-peace-own-2', name: 'Own 2', type_line: 'Instant' },
    )
    seats[1].handCards.push(
      { id: 'slice-thirteen-war-peace-opponent-1', name: 'Opponent 1', type_line: 'Instant' },
      { id: 'slice-thirteen-war-peace-opponent-2', name: 'Opponent 2', type_line: 'Instant' },
      { id: 'slice-thirteen-war-peace-opponent-3', name: 'Opponent 3', type_line: 'Instant' },
    )
    const state = createTurnState({ step: 'combatDamage' })
    state.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
    const startingLife = seats[0].lifeTotal

    expect(resolveCombatDamage(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(35)
    expect(seats[0].lifeTotal).toBe(startingLife + 2)
  })

  it('creates Treasure equal to combat damage dealt by a Reaver Cleaver-equipped creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const cleaver = { ...cards.get('The Reaver Cleaver'), ownerSeatId: 1 }
    const attacker = createCreature('slice-thirteen-reaver-attacker', { enteredTurnNumber: 0 })
    cleaver.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(cleaver, attacker)
    const state = createTurnState({ step: 'combatDamage' })
    state.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]

    expect(resolveCombatDamage(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card) => card.name === 'Treasure')).toHaveLength(2)
  })

  it('grants the equipped creature’s combat-damage draw trigger from Thief’s Knife', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const knife = { ...cards.get("Thief's Knife"), ownerSeatId: 1 }
    const attacker = createCreature('slice-thirteen-thief-attacker')
    knife.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(knife, attacker)
    seats[0].mainDeck.push(
      { id: 'slice-thirteen-thief-draw', name: 'Drawn card', type_line: 'Instant' },
    )
    const state = createTurnState()
    const startingHandSize = seats[0].handCards.length

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      sourceControllerSeatId: 1,
      seatId: 1,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(startingHandSize + 1)
  })

  it('uses T-45 Power Armor energy to untap its creature and add a chosen keyword counter', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const armor = { ...cards.get('T-45 Power Armor'), ownerSeatId: 1 }
    const creature = createCreature('slice-thirteen-t45-creature', { rotation: 90 })
    seats[0].battlefieldCards.push(armor, creature)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: armor.id,
      seatId: 1,
      typeLine: armor.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].energyCounters).toBe(2)
    equipAndResolve(seats, state, 1, armor.id, creature.id)
    seats[0].energyCounters = 1

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'upkeep-begins',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(creature.rotation).toBe(0)
    const counterChoice = resolvePendingKeywordChoice(seats, state, 1, { value: 'trample' })
    expect(counterChoice.ok, counterChoice.error).toBe(true)
    expect(resolveRemaining(seats, state)).toBe(true)
    expect(seats[0].energyCounters).toBe(0)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
      .toContain('Trample')
  })

  it('sacrifices Thirsting Axe at end step when its creature dealt no combat damage to a creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const axe = { ...cards.get('Thirsting Axe'), ownerSeatId: 1 }
    const creature = createCreature('slice-thirteen-thirsting-axe-creature')
    axe.attachedToCardId = creature.id
    seats[0].battlefieldCards.push(axe, creature)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'turn-end-step-begins',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(axe)
  })

  it('mills through the defending player’s next land and buffs the Trepanation Blade attacker', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Trepanation Blade'), ownerSeatId: 1 }
    const attacker = createCreature('slice-thirteen-trepanation-attacker')
    blade.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(blade, attacker)
    const land = { id: 'slice-thirteen-trepanation-land', name: 'Plains', type_line: 'Basic Land — Plains' }
    const spell = { id: 'slice-thirteen-trepanation-spell', name: 'Instant', type_line: 'Instant' }
    seats[1].mainDeck.push(land, spell)
    const state = createTurnState()

    const attackEvent = {
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }
    expect(queueTriggeredAbilities(seats, state, [attackEvent], getBattlefieldTriggeredAbilities)).toBe(1)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(seats[1].graveyardCards.map((card) => card.id)).toEqual([
      spell.id,
      land.id,
    ])
    expect(deriveCardCharacteristics(attacker, state.continuousEffects, seats, state).power)
      .toBe(4)
  })

  it('lets Trickster’s Talisman copy its equipped creature after combat damage', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const talisman = { ...cards.get("Trickster's Talisman"), ownerSeatId: 1 }
    const attacker = createCreature('slice-thirteen-trickster-attacker')
    talisman.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(talisman, attacker)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      sourceControllerSeatId: 1,
      seatId: 1,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].battlefieldCards).not.toContain(talisman)
    expect(seats[0].battlefieldCards.filter((card) =>
      card.isToken === true && card.name === attacker.name)).toHaveLength(1)
  })

  it('lets Throwing Knife be sacrificed on attack to deal 2 damage to a chosen player', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const knife = { ...cards.get('Throwing Knife'), ownerSeatId: 1 }
    const attacker = createCreature('slice-thirteen-throwing-knife-attacker')
    knife.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(knife, attacker)
    const state = createTurnState()
    const lifeBefore = seats[1].lifeTotal

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    const knifeResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(knifeResolution.ok, knifeResolution.error).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(knife)
    expect(seats[1].lifeTotal).toBe(lifeBefore - 2)
  })

  it('requires a Tormentor’s Trident-equipped creature to attack if able', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const trident = { ...cards.get("Tormentor's Trident"), ownerSeatId: 1 }
    const creature = createCreature('slice-thirteen-trident-creature', { enteredTurnNumber: 0 })
    trident.attachedToCardId = creature.id
    seats[0].battlefieldCards.push(trident, creature)
    const state = createTurnState({ step: 'declareAttackers', activeSeatId: 1 })

    const result = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('must attack this combat')
  })

  it('gains life and draws when an equipped creature dies under Sylvok Lifestaff and Transmogrant’s Crown', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const staff = { ...cards.get('Sylvok Lifestaff'), ownerSeatId: 1 }
    const crown = { ...cards.get("Transmogrant's Crown"), ownerSeatId: 1 }
    const creature = createCreature('slice-thirteen-death-trigger-creature')
    staff.attachedToCardId = creature.id
    crown.attachedToCardId = creature.id
    seats[0].battlefieldCards.push(staff, crown)
    seats[0].mainDeck.push({
      id: 'slice-thirteen-crown-draw',
      name: 'Drawn card',
      type_line: 'Instant',
    })
    const state = createTurnState()
    const lifeBefore = seats[0].lifeTotal

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-died',
      cardId: creature.id,
      seatId: 1,
      attachedEquipmentCardIds: [staff.id, crown.id],
    }], getBattlefieldTriggeredAbilities)).toBe(2)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(lifeBefore + 3)
    expect(seats[0].handCards.map((card) => card.id)).toContain('slice-thirteen-crown-draw')
  })

  it('makes the controller monarch with the Spear and destroys the monarch’s tapped target on attack', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const spear = { ...cards.get('The Spear of Bashenga'), ownerSeatId: 1 }
    const attacker = createCreature('slice-thirteen-spear-attacker')
    const tappedArtifact = {
      id: 'slice-thirteen-spear-artifact',
      name: 'Tapped Artifact',
      type_line: 'Artifact',
      ownerSeatId: 2,
      rotation: 90,
    }
    spear.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(spear, attacker)
    seats[1].battlefieldCards.push(tappedArtifact)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: spear.id,
      seatId: 1,
      typeLine: spear.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.monarchSeatId).toBe(1)

    state.monarchSeatId = 2
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: tappedArtifact.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContain(tappedArtifact)
  })

  it('taps a defending creature with Thunder Lasso’s attack trigger', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const lasso = { ...cards.get('Thunder Lasso'), ownerSeatId: 1 }
    const attacker = createCreature('slice-thirteen-lasso-attacker')
    const defender = createCreature('slice-thirteen-lasso-defender', {
      ownerSeatId: 2,
      enteredTurnNumber: 0,
    })
    lasso.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(lasso, attacker)
    seats[1].battlefieldCards.push(defender)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: defender.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(defender.rotation).toBe(90)
  })

  it('deals one damage to the defending player when the equipped creature becomes blocked', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const helm = { ...cards.get("Tormentor's Helm"), ownerSeatId: 1 }
    const attacker = createCreature('slice-thirteen-helm-attacker')
    helm.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(helm, attacker)
    const state = createTurnState()
    const lifeBefore = seats[1].lifeTotal

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-becomes-blocked',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(lifeBefore - 1)
  })

  it('destroys a Dragon dealt damage by The Black Arrow’s entry trigger', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const arrow = { ...cards.get('The Black Arrow'), ownerSeatId: 1 }
    const dragon = createCreature('slice-thirteen-black-arrow-dragon', {
      ownerSeatId: 2,
      type_line: 'Creature — Dragon',
      toughness: '4',
    })
    seats[0].battlefieldCards.push(arrow)
    seats[1].battlefieldCards.push(dragon)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: arrow.id,
      seatId: 1,
      typeLine: arrow.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: dragon.id }).ok).toBe(true)
    const arrowResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(arrowResolution.ok, arrowResolution.error).toBe(true)
    expect(arrowResolution.events).toContainEqual(expect.objectContaining({
      type: 'damage-dealt',
      targetCardId: dragon.id,
      amount: 1,
    }))
    expect(seats[1].battlefieldCards).not.toContain(dragon)
  })

  it('puts a counter on a chosen creature and begins proliferate from Sword of Truth and Justice', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sword = { ...cards.get('Sword of Truth and Justice'), ownerSeatId: 1 }
    const attacker = createCreature('slice-thirteen-truth-attacker')
    const chosenCreature = createCreature('slice-thirteen-truth-target')
    sword.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(sword, attacker, chosenCreature)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      sourceControllerSeatId: 1,
      seatId: 1,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: chosenCreature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(chosenCreature.plusOneCounters).toBe(1)
  })

  it('grants the next instant-or-sorcery copy after Sword of Wealth and Power deals combat damage', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sword = { ...cards.get('Sword of Wealth and Power'), ownerSeatId: 1 }
    const attacker = createCreature('slice-thirteen-wealth-attacker')
    sword.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(sword, attacker)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      sourceControllerSeatId: 1,
      seatId: 1,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card) => card.name === 'Treasure')).toHaveLength(1)
    expect(state.nextInstantSorcerySpellCopyPermissions).toHaveLength(1)

    const instant = {
      id: 'slice-thirteen-wealth-instant',
      name: 'Test Instant',
      type_line: 'Instant',
      ownerSeatId: 1,
    }
    seats[0].handCards.push(instant)
    expect(castSpell(seats, state, 1, instant.id, {
      speed: 'instant',
      manaCost: { generic: 0 },
      instructions: [],
    }, {}, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.stack.some((item) => item.spellCopy === true)).toBe(true)
  })
})

describe('Equipment partial-card completion issue #147: supported trigger mechanics', () => {
  it('creates a tapped attacking Angel when Seraphic Greatsword attacks the player tied for most life', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sword = { ...cards.get('Seraphic Greatsword'), ownerSeatId: 1 }
    const attacker = createCreature('slice-eleven-seraphic-attacker')
    sword.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(sword, attacker)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const angel = seats[0].battlefieldCards.find((card) =>
      card.name === 'Angel' && card.isToken === true)
    expect(angel).toMatchObject({
      type_line: 'Token Creature — Angel',
      power: 4,
      toughness: 4,
      rotation: 90,
    })
    expect(state.attackers).toContainEqual({ cardId: angel.id, defenderSeatId: 2 })
  })

  it('scales Sigil of Valor’s solo-attacker bonus by other creatures you control', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sigil = { ...cards.get('Sigil of Valor'), ownerSeatId: 1 }
    const attacker = createCreature('slice-eleven-sigil-of-valor-attacker')
    sigil.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(
      sigil,
      attacker,
      createCreature('slice-eleven-sigil-of-valor-other-one'),
      createCreature('slice-eleven-sigil-of-valor-other-two'),
    )
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks-alone',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(attacker, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4 })
  })

  it('mills two cards when a Shard of Broken Glass-equipped creature attacks', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const shard = { ...cards.get('Shard of Broken Glass'), ownerSeatId: 1 }
    const attacker = createCreature('slice-eleven-shard-attacker')
    shard.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(shard, attacker)
    seats[0].mainDeck.push(
      { id: 'slice-eleven-shard-bottom', name: 'Bottom', type_line: 'Instant' },
      { id: 'slice-eleven-shard-top', name: 'Top', type_line: 'Creature — Elf' },
    )
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].graveyardCards.map((card) => card.id)).toEqual([
      'slice-eleven-shard-top',
      'slice-eleven-shard-bottom',
    ])
  })

  it('creates an attacking Knight for Sigiled Sword of Valeron', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sword = { ...cards.get('Sigiled Sword of Valeron'), ownerSeatId: 1 }
    const attacker = createCreature('slice-eleven-sigiled-attacker')
    sword.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(sword, attacker)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const knight = seats[0].battlefieldCards.find((card) =>
      card.name === 'Knight' && card.isToken === true)
    expect(knight).toMatchObject({
      type_line: 'Token Creature — Knight',
      power: 2,
      toughness: 2,
      rotation: 90,
    })
    expect(deriveCardCharacteristics(knight, state.continuousEffects, seats, state).keywords)
      .toContain('Vigilance')
  })

  it('taps a target permanent when Skateboard enters', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const skateboard = { ...cards.get('Skateboard'), ownerSeatId: 1 }
    const artifact = createCreature('slice-eleven-skateboard-target', {
      ownerSeatId: 2,
      enteredTurnNumber: 0,
    })
    seats[0].battlefieldCards.push(skateboard)
    seats[1].battlefieldCards.push(artifact)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: skateboard.id,
      seatId: 1,
      typeLine: skateboard.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: artifact.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(artifact.rotation).toBe(90)
  })

  it('draws two cards for Skullclamp and creates a Spirit for Slayer’s Plate when a Human dies', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const clamp = { ...cards.get('Skullclamp'), ownerSeatId: 1 }
    const plate = { ...cards.get("Slayer's Plate"), ownerSeatId: 1 }
    const human = createCreature('slice-eleven-human', { type_line: 'Creature — Human' })
    clamp.attachedToCardId = human.id
    plate.attachedToCardId = human.id
    seats[0].battlefieldCards.push(clamp, plate)
    seats[0].mainDeck.push(
      { id: 'slice-eleven-clamp-draw-1', name: 'Draw 1', type_line: 'Instant' },
      { id: 'slice-eleven-clamp-draw-2', name: 'Draw 2', type_line: 'Instant' },
    )
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-died',
      cardId: human.id,
      seatId: 1,
      typeLine: human.type_line,
      attachedEquipmentCardIds: [clamp.id, plate.id],
    }], getBattlefieldTriggeredAbilities)).toBe(2)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards.map((card) => card.id)).toEqual(expect.arrayContaining([
      'slice-eleven-clamp-draw-1',
      'slice-eleven-clamp-draw-2',
    ]))
    expect(seats[0].battlefieldCards.filter((card) =>
      card.name === 'Spirit' && card.isToken === true)).toHaveLength(1)
  })

  it('grants Skyclave Pick-Axe’s +2/+2 until end of turn after a controlled land enters', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const axe = { ...cards.get('Skyclave Pick-Axe'), ownerSeatId: 1 }
    const creature = createCreature('slice-eleven-pickaxe-creature')
    axe.attachedToCardId = creature.id
    seats[0].battlefieldCards.push(axe, creature)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: 'slice-eleven-pickaxe-land',
      seatId: 1,
      typeLine: 'Basic Land — Forest',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).power)
      .toBe(4)
    expireEndOfTurnEffects(state, seats)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).power)
      .toBe(2)
  })

  it('lets Spare Dagger be sacrificed when its equipped creature attacks to deal 1 damage', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const dagger = { ...cards.get('Spare Dagger'), ownerSeatId: 1 }
    const attacker = createCreature('slice-eleven-spare-dagger-attacker')
    dagger.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(dagger, attacker)
    const state = createTurnState()
    const lifeBefore = seats[1].lifeTotal

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(dagger)
    expect(seats[1].lifeTotal).toBe(lifeBefore - 1)
  })

  it('activates Shadowspear to remove hexproof and indestructible from opponents’ permanents', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const spear = { ...cards.get('Shadowspear'), ownerSeatId: 1 }
    const opposingCreature = createCreature('slice-eleven-shadowspear-target', {
      ownerSeatId: 2,
      keywords: ['Hexproof', 'Indestructible'],
    })
    seats[0].battlefieldCards.push(spear)
    seats[1].battlefieldCards.push(opposingCreature)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    const ability = getCardActivatedAbilityDefinition(spear, seats)?.activatedAbilities?.[0]
    expect(ability?.kind).toBe('ruleSequence')
    const activation = activateLandAbility(seats, state, 1, spear.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    const keywords = deriveCardCharacteristics(
      opposingCreature,
      state.continuousEffects,
      seats,
      state,
    ).keywords
    expect(keywords).not.toContain('Hexproof')
    expect(keywords).not.toContain('Indestructible')
  })

  it('sacrifices another nonland permanent to equip Shredder’s Armor once per turn', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const armor = { ...cards.get("Shredder's Armor"), ownerSeatId: 1 }
    const target = createCreature('slice-eleven-shredders-armor-target')
    const permanent = {
      id: 'slice-eleven-shredders-armor-cost',
      name: 'Enchantment for the equip cost',
      type_line: 'Enchantment',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(armor, target, permanent)
    const state = createTurnState()

    const activation = activateKeywordAbility(
      seats,
      state,
      1,
      armor.id,
      'equip',
      target.id,
      [],
      [],
      undefined,
      [permanent.id],
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].graveyardCards).toContain(permanent)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(armor.attachedToCardId).toBe(target.id)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 3 })
    const secondActivation = activateKeywordAbility(
      seats,
      state,
      1,
      armor.id,
      'equip',
      target.id,
      [],
      [],
      undefined,
      [permanent.id],
    )
    expect(secondActivation.ok).toBe(false)
    expect(secondActivation.error).toContain('only once each turn')
  })

  it('lets Slab Hammer return a land to boost the equipped attacker', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const hammer = { ...cards.get('Slab Hammer'), ownerSeatId: 1 }
    const attacker = createCreature('slice-eleven-slab-hammer-attacker')
    const land = {
      id: 'slice-eleven-slab-hammer-land',
      name: 'Test Forest',
      type_line: 'Basic Land — Forest',
      ownerSeatId: 1,
    }
    hammer.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(hammer, attacker, land)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseObjects', min: 0, max: 1 },
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { values: [land.id] }).ok).toBe(true)
    expect(seats[0].handCards.map((card) => card.id)).toContain(land.id)
    expect(deriveCardCharacteristics(attacker, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4 })
  })

  it('does not boost the Slab Hammer creature when the optional land return is declined', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const hammer = { ...cards.get('Slab Hammer'), ownerSeatId: 1 }
    const attacker = createCreature('slice-eleven-slab-hammer-decline-attacker')
    const land = {
      id: 'slice-eleven-slab-hammer-decline-land',
      name: 'Test Forest',
      type_line: 'Basic Land — Forest',
      ownerSeatId: 1,
    }
    hammer.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(hammer, attacker, land)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { values: [] }).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContain(land)
    expect(deriveCardCharacteristics(attacker, state.continuousEffects, seats, state))
      .toMatchObject({ power: 2, toughness: 2 })
  })

  it('lets Spiked Ripsaw sacrifice a Forest to grant trample to its equipped attacker', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const ripsaw = { ...cards.get('Spiked Ripsaw'), ownerSeatId: 1 }
    const attacker = createCreature('slice-eleven-spiked-ripsaw-attacker')
    const forest = {
      id: 'slice-eleven-spiked-ripsaw-forest',
      name: 'Test Forest',
      type_line: 'Basic Land — Forest',
      ownerSeatId: 1,
    }
    ripsaw.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(ripsaw, attacker, forest)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: forest.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].battlefieldCards).not.toContain(forest)
    expect(deriveCardCharacteristics(attacker, state.continuousEffects, seats, state).keywords)
      .toContain('Trample')
  })

  it('keeps a creature blocked by Shield of the Righteous tapped through its controller’s next untap', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const shield = { ...cards.get('Shield of the Righteous'), ownerSeatId: 1 }
    const blocker = createCreature('slice-eleven-righteous-shield-blocker')
    const attacker = createCreature('slice-eleven-righteous-shield-attacker', {
      ownerSeatId: 2,
      rotation: 90,
    })
    shield.attachedToCardId = blocker.id
    seats[0].battlefieldCards.push(shield, blocker)
    seats[1].battlefieldCards.push(attacker)
    const state = createTurnState({
      step: 'declareBlockers',
      activeSeatId: 2,
      prioritySeatId: 2,
      attackers: [{ cardId: attacker.id, defenderSeatId: 1 }],
      blockers: [{ cardId: blocker.id, attackerId: attacker.id }],
    })

    const combatTriggers = passCombatPriority(seats, state)
    expect(combatTriggers.ok, combatTriggers.error).toBe(true)
    expect(combatTriggers.queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(
      seats,
      combatTriggers.turnState,
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(attacker.doesNotUntapNextTurn).toBe(true)
    beginTurn(seats, combatTriggers.turnState, 2)
    expect(attacker.rotation).toBe(90)
    expect(attacker.doesNotUntapNextTurn).toBeUndefined()
  })

  it('requires an Eldrazi to block a Slayer’s Cleaver attacker when one can block it', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const cleaver = { ...cards.get("Slayer's Cleaver"), ownerSeatId: 1 }
    const attacker = createCreature('slice-eleven-cleaver-attacker')
    const nonEldrazi = createCreature('slice-eleven-cleaver-non-eldrazi', {
      ownerSeatId: 2,
    })
    const eldrazi = createCreature('slice-eleven-cleaver-eldrazi', {
      ownerSeatId: 2,
      type_line: 'Creature — Eldrazi',
    })
    seats[0].battlefieldCards.push(cleaver, attacker)
    seats[1].battlefieldCards.push(nonEldrazi, eldrazi)
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()
    equipAndResolve(seats, state, 1, cleaver.id, attacker.id)
    state.step = 'declareAttackers'

    expect(declareAttacker(seats, state, 1, attacker.id, 2).ok).toBe(true)
    state.step = 'declareBlockers'
    const illegalBlock = declareBlocker(seats, state, 2, nonEldrazi.id, attacker.id)
    expect(illegalBlock.ok).toBe(true)
    const underblocked = advanceCombatStep(seats, state)
    expect(underblocked.ok).toBe(false)
    expect(underblocked.error).toContain('required subtype')
    expect(declareBlocker(seats, state, 2, eldrazi.id, attacker.id).ok).toBe(true)
    expect(advanceCombatStep(seats, state).ok).toBe(true)
  })

  it('makes a creature damaged by Specter’s Shroud combat damage discard a card', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const shroud = { ...cards.get("Specter's Shroud"), ownerSeatId: 1 }
    const attacker = createCreature('slice-eleven-specters-shroud-attacker')
    shroud.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(shroud, attacker)
    seats[1].handCards.push({
      id: 'slice-eleven-specters-shroud-discard',
      name: 'Discard Card',
      type_line: 'Instant',
    })
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      sourceControllerSeatId: 1,
      seatId: 1,
      targetSeatId: 2,
      amount: 1,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(
      seats,
      state,
      2,
      { value: 'slice-eleven-specters-shroud-discard' },
    ).ok).toBe(true)
    expect(seats[1].handCards).toHaveLength(0)
    expect(seats[1].graveyardCards.map((card) => card.id)).toContain(
      'slice-eleven-specters-shroud-discard',
    )
  })
})

describe('Equipment partial-card completion issue #149', () => {
  it('loads all fifteen issue cards with explicit rules profiles', async () => {
    const cards = await loadCards()
    expect(cardsInIssue149).toHaveLength(15)
    expect(new Set(cardsInIssue149).size).toBe(15)
    for (const name of cardsInIssue149) {
      const card = cards.get(name)
      expect(card, name).toBeDefined()
      expect(getCardRuleDefinition(card), name).toBeDefined()
    }
  })

  it("draws a card and loses life when Bilbo's Ring's creature attacks alone", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('issue149-bilbo-ring-halfling', {
      type_line: 'Creature — Halfling',
    })
    const ring = { ...cards.get("Bilbo's Ring"), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(creature, ring)
    seats[0].mainDeck.push({ id: 'issue149-bilbo-ring-draw', name: 'Drawn card' })
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    equipAndResolve(seats, state, 1, ring.id, creature.id, 0)
    const lifeBefore = seats[0].lifeTotal

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks-alone',
      cardId: creature.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain('issue149-bilbo-ring-draw')
    expect(seats[0].lifeTotal).toBe(lifeBefore - 1)
  })

  it('copies a non-mana granted ability with Battlemage’s Bracers after paying {1}', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('issue149-bracers-host')
    const bracers = {
      ...cards.get("Battlemage's Bracers"),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    const torch = {
      ...cards.get('Blazing Torch'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    const firstTarget = createCreature('issue149-bracers-first-target', { ownerSeatId: 2 })
    const newTarget = createCreature('issue149-bracers-new-target', { ownerSeatId: 2 })
    seats[0].battlefieldCards.push(creature, bracers, torch)
    seats[0].manaCounters.colorless = 1
    seats[1].battlefieldCards.push(firstTarget, newTarget)
    const state = createTurnState()
    const abilityIndex = getCardActivatedAbilityDefinition(creature, seats)
      .activatedAbilities.findIndex((ability) =>
        ability.grantedByEquipmentCardId === torch.id)

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(
      seats,
      state,
      1,
      creature.id,
      abilityIndex,
      firstTarget.id,
    ).ok).toBe(true)
    expect(torch.attachedToCardId).toBeUndefined()
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }).ok).toBe(true)

    const copy = state.stack.find((item: any) => item.abilityCopy === true)
    expect(copy).toMatchObject({
      controllerSeatId: 1,
      copyTargetSelectionPending: true,
      targets: [expect.objectContaining({ cardId: firstTarget.id })],
    })
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, waitingForChoice: true })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: newTarget.id }).ok).toBe(true)
    expect(copy?.targets).toEqual([expect.objectContaining({ cardId: newTarget.id })])
  })

  it('reduces another Equipment’s Equip cost with Bladehold War-Whip', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const whip = { ...cards.get('Bladehold War-Whip'), ownerSeatId: 1 }
    const jitte = { ...cards.get('Hard-Won Jitte'), ownerSeatId: 1 }
    const creature = createCreature('issue149-war-whip-target')
    seats[0].battlefieldCards.push(whip, jitte, creature)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    const equip = activateKeywordAbility(seats, state, 1, jitte.id, 'equip', creature.id)
    expect(equip.ok, equip.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(jitte.attachedToCardId).toBe(creature.id)
  })

  it('uses Blazing Torch’s granted ability to deal 2 damage to any target', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('issue149-torch-host')
    const torch = {
      ...cards.get('Blazing Torch'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    const target = createCreature('issue149-torch-target', {
      ownerSeatId: 2,
      toughness: '2',
    })
    seats[0].battlefieldCards.push(creature, torch)
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()
    const abilityIndex = getCardActivatedAbilityDefinition(creature, seats)
      .activatedAbilities.findIndex((ability) =>
        ability.grantedByEquipmentCardId === torch.id)

    expect(activateLandAbility(seats, state, 1, creature.id, abilityIndex, target.id).ok).toBe(true)
    expect(creature.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].graveyardCards).toContain(target)
    expect(seats[0].graveyardCards).toContain(torch)
  })

  it('copies Brass Knuckles as an artifact token when cast', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const brassKnuckles = { ...cards.get('Brass Knuckles'), ownerSeatId: 1 }
    seats[0].handCards.push(brassKnuckles)
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      brassKnuckles.id,
      getCardSpellDefinition(brassKnuckles),
      {},
      getBattlefieldTriggeredAbilities,
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(state.stack.some((item: any) => item.kind === 'triggeredAbility')).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const spellCopy = state.stack.find((item: any) => item.spellCopy === true)
    expect(spellCopy).toMatchObject({
      permanentType: 'artifact',
      cardSnapshot: { isToken: true, name: 'Brass Knuckles' },
    })
    expect(spellCopy?.cardSnapshot?.id).not.toBe(brassKnuckles.id)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card: any) =>
      card.name === 'Brass Knuckles' && card.isToken === true)).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card: any) =>
      card.id === brassKnuckles.id && card.isToken !== true)).toBe(true)
  })

  it('exiles a target creature with Drach’Nyen and scales the attached creature’s power', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const carrier = createCreature('issue149-drach-carrier')
    const drachNyen = {
      ...cards.get("Drach'Nyen"),
      ownerSeatId: 1,
      attachedToCardId: carrier.id,
    }
    const target = createCreature('issue149-drach-target', {
      ownerSeatId: 2,
      power: '3',
    })
    seats[0].battlefieldCards.push(carrier, drachNyen)
    seats[1].battlefieldCards.push(target)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    equipAndResolve(seats, state, 1, drachNyen.id, carrier.id)

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: drachNyen.id,
      seatId: 1,
      cardName: drachNyen.name,
      typeLine: drachNyen.type_line,
      scryfallUri: drachNyen.scryfall_uri,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].exileCards[0]).toMatchObject({
      id: target.id,
      exiledWithCardId: drachNyen.id,
    })
    expect(deriveCardCharacteristics(carrier, state.continuousEffects, seats, state))
      .toMatchObject({ power: 5, toughness: 2 })
  })

  it('grants Dragon Throne’s power-based trample bonus to other creatures', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const source = createCreature('issue149-dragon-throne-source', {
      power: '4',
      toughness: '5',
    })
    const other = createCreature('issue149-dragon-throne-other')
    const throne = {
      ...cards.get('Dragon Throne of Tarkir'),
      ownerSeatId: 1,
      attachedToCardId: source.id,
    }
    seats[0].battlefieldCards.push(source, other, throne)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    const abilityIndex = getCardActivatedAbilityDefinition(source, seats)
      .activatedAbilities.findIndex((ability) =>
        ability.grantedByEquipmentCardId === throne.id)

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    const activation = activateLandAbility(seats, state, 1, source.id, abilityIndex)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(other, state.continuousEffects, seats, state))
      .toMatchObject({ power: 6, toughness: 6, keywords: expect.arrayContaining(['Trample']) })
    expect(deriveCardCharacteristics(source, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 5 })
  })

  it('sacrifices Foot Chopper’s equipped attacker to draw its power in cards', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('issue149-foot-chopper-attacker', { power: '2' })
    const chopper = {
      ...cards.get('Foot Chopper'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, chopper)
    seats[0].mainDeck.push(
      { id: 'issue149-foot-draw-one', name: 'Card One' },
      { id: 'issue149-foot-draw-two', name: 'Card Two' },
      { id: 'issue149-foot-draw-three', name: 'Card Three' },
    )
    const state = createTurnState()

    const footEvent = {
      type: 'damage-dealt',
      cardId: creature.id,
      sourceCardId: creature.id,
      sourceControllerSeatId: 1,
      seatId: 1,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }
    expect(queueTriggeredAbilities(seats, state, [footEvent], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].graveyardCards).toContain(creature)
    expect(seats[0].handCards).toHaveLength(2)
  })

  it('untaps Genji Glove’s equipped attacker only in the first combat, then schedules a combat (and not again in a later one)', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('issue149-genji-attacker', { rotation: 90 })
    const glove = {
      ...cards.get('Genji Glove'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, glove)

    const firstCombat = createTurnState({ combatPhaseNumber: 1 })
    expect(queueTriggeredAbilities(seats, firstCombat, [{
      type: 'creature-attacks',
      cardId: creature.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, firstCombat, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.rotation).toBe(0)
    expect(firstCombat.additionalCombatPhasesPending).toBe(1)

    creature.rotation = 90
    const laterCombat = createTurnState({ combatPhaseNumber: 2 })
    expect(queueTriggeredAbilities(seats, laterCombat, [{
      type: 'creature-attacks',
      cardId: creature.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(0) // DF7B: the intervening "if" fails, the trigger isn't put on the stack
    expect(laterCombat.stack ?? []).toHaveLength(0)
    expect(creature.rotation).toBe(90)
    expect(laterCombat.additionalCombatPhasesPending ?? 0).toBe(0)
  })

  it('makes Grappling Hook’s chosen defending creature block its attacker if able', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const attacker = createCreature('issue149-grappling-attacker')
    const blocker = createCreature('issue149-grappling-blocker', { ownerSeatId: 2 })
    const hook = {
      ...cards.get('Grappling Hook'),
      ownerSeatId: 1,
      attachedToCardId: attacker.id,
    }
    seats[0].battlefieldCards.push(attacker, hook)
    seats[1].battlefieldCards.push(blocker)
    const state = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
    })

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: blocker.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.provokeBlockRequirements).toContainEqual({
      attackerCardId: attacker.id,
      blockerCardId: blocker.id,
      defendingSeatId: 2,
    })
    expect(advanceCombatStep(seats, state).error).toContain('must block')
  })

  it('supports Brotherhood Regalia’s Ward and treats Hard-Won Jitte as double strike only', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('issue149-keyword-host')
    const regalia = {
      ...cards.get('Brotherhood Regalia'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    const jitte = {
      ...cards.get('Hard-Won Jitte'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, regalia, jitte)
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()
    equipAndResolve(seats, state, 1, regalia.id, creature.id, 1)
    equipAndResolve(seats, state, 1, jitte.id, creature.id)
    const characteristics = deriveCardCharacteristics(creature, state.continuousEffects, seats, state)

    expect(characteristics.keywords).toEqual(expect.arrayContaining([
      'Ward {2}',
      "Can't be blocked",
      'Double strike',
    ]))
    expect(characteristics.typeLine).toContain('Assassin')
    expect(getCardRuleDefinition(jitte)?.triggeredAbilities).toBeUndefined()
    expect(getCardActivatedAbilityDefinition(jitte, seats)?.activatedAbilities ?? []).toHaveLength(0)
  })

  it('creates and attaches Kaldra and creates a nonlegendary hasty Helm of the Host copy', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const helm = { ...cards.get('Helm of Kaldra'), ownerSeatId: 1 }
    const sword = {
      id: 'issue149-sword-of-kaldra',
      name: 'Sword of Kaldra',
      type_line: 'Artifact — Equipment',
      ownerSeatId: 1,
    }
    const shield = {
      id: 'issue149-shield-of-kaldra',
      name: 'Shield of Kaldra',
      type_line: 'Artifact — Equipment',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(helm, sword, shield)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    const abilityIndex = getCardActivatedAbilityDefinition(helm, seats)
      .activatedAbilities.findIndex((ability) =>
        // The program creates the named token with its attachments.
        ability.instructions?.some((instruction) =>
          JSON.stringify(instruction).includes('"namedTokenCreatedWithAttachments"')))

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    const activation = activateLandAbility(seats, state, 1, helm.id, abilityIndex)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const kaldra = seats[0].battlefieldCards.find((card: any) => card.name === 'Kaldra')
    expect(kaldra).toMatchObject({ isToken: true, power: '4', toughness: '4' })
    expect([helm, sword, shield].every((equipment: any) =>
      equipment.attachedToCardId === kaldra.id)).toBe(true)

    const host = createCreature('issue149-helm-host', {
      type_line: 'Legendary Creature — Human',
      power: '3',
      toughness: '3',
    })
    const hostEquipment = {
      ...cards.get('Helm of the Host'),
      ownerSeatId: 1,
      attachedToCardId: host.id,
    }
    seats[0].battlefieldCards.push(host, hostEquipment)
    const combatState = createTurnState({ step: 'beginningOfCombat', combatPhaseNumber: 1 })
    expect(queueTriggeredAbilities(seats, combatState, [{
      type: 'beginning-of-combat',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, combatState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const hostCopy = seats[0].battlefieldCards.find((card: any) =>
      card.name === host.name && card.id !== host.id)
    expect(hostCopy?.type_line).not.toContain('Legendary')
    expect(deriveCardCharacteristics(hostCopy, combatState.continuousEffects, seats, combatState)
      .keywords).toContain('Haste')
  })

  it('puts a chosen legal Aura from Holy Avenger’s controller’s hand onto the battlefield', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('issue149-holy-avenger-host')
    const avenger = {
      ...cards.get('Holy Avenger'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    const aura: any = {
      id: 'issue149-holy-avenger-aura',
      name: 'Test Aura',
      type_line: 'Enchantment — Aura',
      oracle_text: 'Enchant creature',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(creature, avenger)
    seats[0].handCards.push(aura)
    const state = createTurnState()

    const holyEvent = {
      type: 'damage-dealt',
      cardId: creature.id,
      sourceCardId: creature.id,
      sourceControllerSeatId: 1,
      seatId: 1,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }
    expect(queueTriggeredAbilities(seats, state, [holyEvent], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    // The only Aura that can enchant the creature is chosen without a prompt.
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].handCards).not.toContain(aura)
    expect(seats[0].battlefieldCards).toContain(aura)
    expect(aura.attachedToCardId).toBe(creature.id)
  })
})

describe('Equipment partial-card completion issue #150', () => {
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCards()
  })

  it('resolves Twin Blades, Valkyrie’s Sword, Well-Worn Spatula, and Warrior’s Blades entry effects', () => {
    const twinSeats = createSeats()
    const twin = { ...cards.get('Twin Blades'), ownerSeatId: 1 }
    const twinHost = createCreature('issue150-twin-host')
    twinSeats[0].battlefieldCards.push(twin, twinHost)
    const twinState = createTurnState()
    expect(queueTriggeredAbilities(twinSeats, twinState, [{
      type: 'permanent-entered',
      cardId: twin.id,
      seatId: 1,
      typeLine: twin.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(twinState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(twinSeats, twinState, 1, { value: twinHost.id }).ok).toBe(true)
    expect(resolveTopOfStack(twinSeats, twinState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(twin.attachedToCardId).toBe(twinHost.id)
    expect(deriveCardCharacteristics(twinHost, twinState.continuousEffects, twinSeats, twinState)
      .keywords).toContain('Double strike')

    const valkyrieSeats = createSeats()
    const sword = { ...cards.get("Valkyrie's Sword"), ownerSeatId: 1 }
    valkyrieSeats[0].battlefieldCards.push(sword)
    valkyrieSeats[0].manaCounters.white = 1
    valkyrieSeats[0].manaCounters.colorless = 4
    const valkyrieState = createTurnState()
    expect(queueTriggeredAbilities(valkyrieSeats, valkyrieState, [{
      type: 'permanent-entered',
      cardId: sword.id,
      seatId: 1,
      typeLine: sword.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(valkyrieSeats, valkyrieState, getBattlefieldTriggeredAbilities)
      .pendingKeywordChoice).toBe(true)
    expect(valkyrieState.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(valkyrieSeats, valkyrieState, 1, { value: 'pay' }).ok)
      .toBe(true)
    const angelWarrior = valkyrieSeats[0].battlefieldCards.find((card: any) =>
      card.name === 'Angel Warrior')
    expect(sword.attachedToCardId).toBe(angelWarrior?.id)
    expect(deriveCardCharacteristics(
      angelWarrior,
      valkyrieState.continuousEffects,
      valkyrieSeats,
      valkyrieState,
    ).keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))

    const spatulaSeats = createSeats()
    const spatula = { ...cards.get('Well-Worn Spatula'), ownerSeatId: 1 }
    spatulaSeats[0].battlefieldCards.push(spatula)
    const spatulaState = createTurnState()
    expect(queueTriggeredAbilities(spatulaSeats, spatulaState, [{
      type: 'permanent-entered',
      cardId: spatula.id,
      seatId: 1,
      typeLine: spatula.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(spatulaSeats, spatulaState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(spatulaSeats[0].lifeTotal).toBe(42)

    const bladesSeats = createSeats()
    const blades = { ...cards.get("Warrior's Blades"), ownerSeatId: 1 }
    const target = createCreature('issue150-warriors-blades-target', {
      ownerSeatId: 2,
      toughness: '3',
    })
    bladesSeats[0].battlefieldCards.push(blades)
    bladesSeats[1].battlefieldCards.push(target)
    const bladesState = createTurnState()
    expect(queueTriggeredAbilities(bladesSeats, bladesState, [{
      type: 'permanent-entered',
      cardId: blades.id,
      seatId: 1,
      typeLine: blades.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(bladesState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(bladesSeats, bladesState, 1, { value: target.id }).ok)
      .toBe(true)
    expect(resolveTopOfStack(bladesSeats, bladesState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(bladesSeats[1].graveyardCards).toContain(target)
    expect(bladesSeats[0].lifeTotal).toBe(43)

    const discountSeats = createSeats()
    const discountBlades = { ...cards.get("Warrior's Blades"), ownerSeatId: 1 }
    const discountedHost = createCreature('issue150-warriors-blades-discount', {
      plusOneCounters: 3,
    })
    discountSeats[0].battlefieldCards.push(discountBlades, discountedHost)
    const discountState = createTurnState()
    const equip = activateKeywordAbility(
      discountSeats,
      discountState,
      1,
      discountBlades.id,
      'equip',
      discountedHost.id,
    )
    expect(equip.ok, equip.error).toBe(true)
    expect(resolveTopOfStack(discountSeats, discountState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(discountBlades.attachedToCardId).toBe(discountedHost.id)
  })

  it('supports Umezawa’s Jitte modes, Umbral Mantle’s untap cost, and Vorpal Sword’s win condition', () => {
    const jitteSeats = createSeats()
    const jitte = { ...cards.get("Umezawa's Jitte"), ownerSeatId: 1, chargeCounters: 1 }
    const host = createCreature('issue150-jitte-host')
    const target = createCreature('issue150-jitte-target', {
      ownerSeatId: 2,
      toughness: '3',
    })
    jitte.attachedToCardId = host.id
    jitteSeats[0].battlefieldCards.push(jitte, host)
    jitteSeats[1].battlefieldCards.push(target)
    const jitteState = createTurnState()
    expect(queueTriggeredAbilities(jitteSeats, jitteState, [{
      type: 'damage-dealt',
      sourceCardId: host.id,
      targetSeatId: 2,
      amount: 1,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(jitteSeats, jitteState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(jitte.chargeCounters).toBe(3)

    const pump = activateLandAbility(jitteSeats, jitteState, 1, jitte.id, 0)
    expect(pump.ok, pump.error).toBe(true)
    expect(resolveTopOfStack(jitteSeats, jitteState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(host, jitteState.continuousEffects, jitteSeats, jitteState))
      .toMatchObject({ power: 4, toughness: 4 })
    const shrink = activateLandAbility(jitteSeats, jitteState, 1, jitte.id, 1, target.id)
    expect(shrink.ok, shrink.error).toBe(true)
    expect(resolveTopOfStack(jitteSeats, jitteState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(target, jitteState.continuousEffects, jitteSeats, jitteState))
      .toMatchObject({ power: 1, toughness: 2 })
    const lifeBefore = jitteSeats[0].lifeTotal
    const gainLife = activateLandAbility(jitteSeats, jitteState, 1, jitte.id, 2)
    expect(gainLife.ok, gainLife.error).toBe(true)
    expect(resolveTopOfStack(jitteSeats, jitteState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(jitteSeats[0].lifeTotal).toBe(lifeBefore + 2)
    expect(jitte.chargeCounters).toBeUndefined()

    const mantleSeats = createSeats()
    const mantle = { ...cards.get('Umbral Mantle'), ownerSeatId: 1 }
    const tappedHost = createCreature('issue150-mantle-host', { rotation: 90 })
    mantle.attachedToCardId = tappedHost.id
    mantleSeats[0].battlefieldCards.push(mantle, tappedHost)
    mantleSeats[0].manaCounters.colorless = 3
    const mantleState = createTurnState()
    const grantedAbilities = getCardActivatedAbilityDefinition(tappedHost, mantleSeats)
      .activatedAbilities
    const mantleAbilityIndex = grantedAbilities.findIndex((ability: any) =>
      ability.untapSource === true)
    expect(mantleAbilityIndex).toBeGreaterThanOrEqual(0)
    const untap = activateLandAbility(
      mantleSeats,
      mantleState,
      1,
      tappedHost.id,
      mantleAbilityIndex,
    )
    expect(untap.ok, untap.error).toBe(true)
    expect(tappedHost.rotation).toBe(0)
    expect(resolveTopOfStack(mantleSeats, mantleState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(deriveCardCharacteristics(
      tappedHost,
      mantleState.continuousEffects,
      mantleSeats,
      mantleState,
    )).toMatchObject({ power: 4, toughness: 4 })

    const vorpalSeats = createSeats()
    const vorpal = { ...cards.get('Vorpal Sword'), ownerSeatId: 1 }
    const vorpalHost = createCreature('issue150-vorpal-host')
    vorpal.attachedToCardId = vorpalHost.id
    vorpalSeats[0].battlefieldCards.push(vorpal, vorpalHost)
    vorpalSeats[0].manaCounters.black = 3
    vorpalSeats[0].manaCounters.colorless = 5
    const vorpalState = createTurnState()
    const activateVorpal = activateLandAbility(vorpalSeats, vorpalState, 1, vorpal.id, 0)
    expect(activateVorpal.ok, activateVorpal.error).toBe(true)
    expect(resolveTopOfStack(vorpalSeats, vorpalState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(queueTriggeredAbilities(vorpalSeats, vorpalState, [{
      type: 'damage-dealt',
      sourceCardId: vorpalHost.id,
      sourceControllerSeatId: 1,
      targetSeatId: 2,
      amount: 1,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(vorpalSeats, vorpalState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(vorpalSeats[1].isEliminated).toBe(true)
  })

  it('resolves Unscythe’s optional exile-and-Zombie trigger', () => {
    const seats = createSeats()
    const unscythe = { ...cards.get('Unscythe, Killer of Kings'), ownerSeatId: 1 }
    const host = createCreature('issue150-unscythe-host')
    const victim = createCreature('issue150-unscythe-victim', {
      ownerSeatId: 2,
      toughness: '1',
    })
    unscythe.attachedToCardId = host.id
    seats[0].battlefieldCards.push(unscythe, host)
    seats[1].battlefieldCards.push(victim)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: host.id,
      targetCardId: victim.id,
      targetSeatId: 2,
      targetIsCreature: true,
      amount: 1,
      combatDamage: false,
    }], getBattlefieldTriggeredAbilities)).toBe(0)
    expect(state.damageEquipmentCardIdsByTargetCardIdThisTurn?.[victim.id])
      .toContain(unscythe.id)
    seats[1].battlefieldCards.splice(seats[1].battlefieldCards.indexOf(victim), 1)
    seats[1].graveyardCards.push(victim)

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-died',
      cardId: victim.id,
      seatId: 2,
      typeLine: victim.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[1].exileCards).toContain(victim)
    expect(seats[1].graveyardCount).toBe(seats[1].graveyardCards.length)
    expect(seats[1].exileCount).toBe(seats[1].exileCards.length)
    expect(seats[0].battlefieldCards.filter((card: any) =>
      card.name === 'Zombie' && card.isToken === true)).toHaveLength(1)
  })

  it('resolves Ultima Weapon, Web-Shooters, Vibranium Strike Gauntlets, and Voltaic Whip triggers', () => {
    const ultimaSeats = createSeats()
    const ultima = { ...cards.get('Ultima Weapon'), ownerSeatId: 1 }
    const attacker = createCreature('issue150-ultima-attacker')
    const target = createCreature('issue150-ultima-target', { ownerSeatId: 2 })
    ultima.attachedToCardId = attacker.id
    ultimaSeats[0].battlefieldCards.push(ultima, attacker)
    ultimaSeats[1].battlefieldCards.push(target)
    const ultimaState = createTurnState()
    expect(queueTriggeredAbilities(ultimaSeats, ultimaState, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(ultimaState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(ultimaSeats, ultimaState, 1, { value: target.id }).ok)
      .toBe(true)
    expect(resolveTopOfStack(ultimaSeats, ultimaState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(ultimaSeats[1].graveyardCards).toContain(target)

    const webSeats = createSeats()
    const webShooters = { ...cards.get('Web-Shooters'), ownerSeatId: 1 }
    const webAttacker = createCreature('issue150-web-attacker')
    const webTarget = createCreature('issue150-web-target', { ownerSeatId: 2 })
    webShooters.attachedToCardId = webAttacker.id
    webSeats[0].battlefieldCards.push(webShooters, webAttacker)
    webSeats[1].battlefieldCards.push(webTarget)
    const webState = createTurnState()
    expect(queueTriggeredAbilities(webSeats, webState, [{
      type: 'creature-attacks',
      cardId: webAttacker.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolvePendingKeywordChoice(webSeats, webState, 1, { value: webTarget.id }).ok).toBe(true)
    expect(resolveTopOfStack(webSeats, webState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(webTarget.rotation).toBe(90)

    const gauntletSeats = createSeats()
    const gauntlets = { ...cards.get('Vibranium Strike Gauntlets'), ownerSeatId: 1 }
    const gauntletHost = createCreature('issue150-gauntlet-host')
    gauntletSeats[0].battlefieldCards.push(gauntlets, gauntletHost)
    gauntletSeats[0].mainDeck.push({
      id: 'issue150-gauntlet-draw',
      name: 'Gauntlet Draw',
      type_line: 'Instant',
    })
    const gauntletState = createTurnState()
    expect(getCardSpellDefinition(gauntlets)?.speed).toBe('instant')
    expect(queueTriggeredAbilities(gauntletSeats, gauntletState, [{
      type: 'permanent-entered',
      cardId: gauntlets.id,
      seatId: 1,
      typeLine: gauntlets.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(gauntletState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(
      gauntletSeats,
      gauntletState,
      1,
      { value: gauntletHost.id },
    ).ok).toBe(true)
    expect(resolveTopOfStack(gauntletSeats, gauntletState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(gauntlets.attachedToCardId).toBe(gauntletHost.id)
    expect(queueTriggeredAbilities(gauntletSeats, gauntletState, [{
      type: 'damage-dealt',
      sourceCardId: gauntletHost.id,
      targetSeatId: 2,
      amount: 3,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(gauntletSeats, gauntletState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(gauntletSeats[0].handCards.map((card: any) => card.id))
      .toContain('issue150-gauntlet-draw')

    const whipSeats = createSeats()
    const whip = { ...cards.get('Voltaic Whip'), ownerSeatId: 1 }
    const whipHost = createCreature('issue150-whip-host')
    whip.attachedToCardId = whipHost.id
    whipSeats[0].battlefieldCards.push(whip, whipHost)
    whipSeats[0].mainDeck.push({
      id: 'issue150-whip-draw',
      name: 'Whip Draw',
      type_line: 'Instant',
    })
    const whipState = createTurnState()
    expect(queueTriggeredAbilities(whipSeats, whipState, [{
      type: 'creature-attacks-alone',
      cardId: whipHost.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(whipSeats, whipState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(whipSeats[0].handCards.map((card: any) => card.id)).toContain('issue150-whip-draw')
    expect(whipSeats[0].lifeTotal).toBe(39)
  })

  it('applies Veteran’s Armaments combat scaling and its optional Soldier attachment', () => {
    const seats = createSeats()
    const armaments = { ...cards.get("Veteran's Armaments"), ownerSeatId: 1 }
    const host = createCreature('issue150-veteran-host')
    armaments.attachedToCardId = host.id
    const otherAttackers = [
      createCreature('issue150-veteran-attacker-1'),
      createCreature('issue150-veteran-attacker-2'),
    ]
    seats[0].battlefieldCards.push(armaments, host, ...otherAttackers)
    const attackState = createTurnState({
      attackers: [
        { cardId: host.id, defenderSeatId: 2 },
        { cardId: otherAttackers[0].id, defenderSeatId: 2 },
        { cardId: otherAttackers[1].id, defenderSeatId: 2 },
      ],
    })
    expect(queueTriggeredAbilities(seats, attackState, [{
      type: 'creature-attacks',
      cardId: host.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, attackState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(host, attackState.continuousEffects, seats, attackState))
      .toMatchObject({ power: 5, toughness: 5 })

    const blockState = createTurnState({
      attackers: [
        { cardId: otherAttackers[0].id, defenderSeatId: 1 },
        { cardId: otherAttackers[1].id, defenderSeatId: 1 },
      ],
    })
    expect(queueTriggeredAbilities(seats, blockState, [{
      type: 'creature-blocks',
      cardId: host.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, blockState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(host, blockState.continuousEffects, seats, blockState))
      .toMatchObject({ power: 4, toughness: 4 })

    const soldier = createCreature('issue150-veteran-soldier', {
      type_line: 'Creature — Human Soldier',
    })
    seats[0].battlefieldCards.push(soldier)
    const entryState = createTurnState()
    expect(queueTriggeredAbilities(seats, entryState, [{
      type: 'permanent-entered',
      cardId: soldier.id,
      seatId: 1,
      typeLine: soldier.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, entryState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(entryState.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, entryState, 1, { value: 'yes' }).ok).toBe(true)
    expect(entryState.stack).toHaveLength(0)
    expect(armaments.attachedToCardId).toBe(soldier.id)
  })

  it('enforces Vectis Gloves, Vulshok Gauntlets, and Warmonger’s Chariot static effects', () => {
    const seats = createSeats()
    const gloves = { ...cards.get('Vectis Gloves'), ownerSeatId: 1 }
    const gauntlets = { ...cards.get('Vulshok Gauntlets'), ownerSeatId: 1 }
    const chariot = { ...cards.get("Warmonger's Chariot"), ownerSeatId: 1 }
    const landwalkAttacker = createCreature('issue150-vectis-attacker', { enteredTurnNumber: 0 })
    const tappedHost = createCreature('issue150-gauntlets-host', { rotation: 90 })
    const defender = createCreature('issue150-chariot-defender', {
      enteredTurnNumber: 0,
      keywords: ['Defender'],
    })
    seats[0].battlefieldCards.push(gloves, landwalkAttacker, gauntlets, tappedHost, chariot, defender)
    seats[1].battlefieldCards.push({
      id: 'issue150-artifact-land',
      name: 'Artifact Land',
      type_line: 'Artifact Land — Forest',
      ownerSeatId: 2,
    })
    seats[0].manaCounters.colorless = 8
    const state = createTurnState()
    equipAndResolve(seats, state, 1, gloves.id, landwalkAttacker.id)
    equipAndResolve(seats, state, 1, gauntlets.id, tappedHost.id)
    equipAndResolve(seats, state, 1, chariot.id, defender.id)
    expect(deriveCardCharacteristics(
      landwalkAttacker,
      state.continuousEffects,
      seats,
      state,
    ).keywords).toContain('Artifact landwalk')

    const blocker = createCreature('issue150-landwalk-blocker', { ownerSeatId: 2 })
    seats[1].battlefieldCards.push(blocker)
    expect(canBlockAttacker(seats, state, blocker, landwalkAttacker, seats[1])).toBe(false)
    seats[1].battlefieldCards = seats[1].battlefieldCards.filter((card: any) =>
      card.id !== 'issue150-artifact-land')
    expect(canBlockAttacker(seats, state, blocker, landwalkAttacker, seats[1])).toBe(true)

    const attackState = createTurnState({ step: 'declareAttackers' })
    expect(declareAttacker(seats, attackState, 1, defender.id, 2).ok).toBe(true)
    const nextTurnState = createTurnState({
      turnNumber: 2,
      activeSeatId: 2,
      step: 'endStep',
      prioritySeatId: 2,
    })
    beginTurn(seats, nextTurnState, 1)
    expect(tappedHost.rotation).toBe(90)
  })
})

