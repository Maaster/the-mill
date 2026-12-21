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
  cardsToCheck,
  loadCards,
  castAndResolve,
  equipAndResolve,
  passCombatPriority,
  chooseAttachTarget,
  resolveRemaining,
  resolveEntryTriggers,
} from './support/artifact-equipment-helpers'

describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 1)', () => {
  it('loads all 30 slice cards from the local catalog', async () => {
    const cards = await loadCards()
    for (const name of cardsToCheck) {
      expect(cards.has(name), name).toBe(true)
    }
  })

  it('casts +2 Mace and equips it for +2/+2', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const mace = { ...cards.get('+2 Mace'), ownerSeatId: 1 }
    const creature = createCreature('equip-target')
    seats[0].handCards.push(mace)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()

    castAndResolve(seats, state, 1, mace)
    equipAndResolve(seats, state, 1, mace.id, creature.id)
    const equipped = seats[0].battlefieldCards.find((card) => card.id === mace.id)
    expect(equipped.attachedToCardId).toBe(creature.id)
    const characteristics = deriveCardCharacteristics(creature, [], seats, state)
    expect(characteristics.power).toBe(4)
    expect(characteristics.toughness).toBe(4)
  })

  it("Accorder's Shield grants +0/+3 and vigilance", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const shield = { ...cards.get("Accorder's Shield"), ownerSeatId: 1 }
    const creature = createCreature('equip-target')
    seats[0].handCards.push(shield)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    castAndResolve(seats, state, 1, shield)
    equipAndResolve(seats, state, 1, shield.id, creature.id)
    const characteristics = deriveCardCharacteristics(creature, [], seats, state)
    expect(characteristics.power).toBe(2)
    expect(characteristics.toughness).toBe(5)
    expect(characteristics.keywords).toContain('Vigilance')
  })

  it("Ace's Baseball Bat offers a cheaper legendary equip and grants first strike while attacking", async () => {
    const cards = await loadCards()
    const bat = { ...cards.get("Ace's Baseball Bat"), ownerSeatId: 1 }
    const summary = getCardKeywordAbilitySummary(bat, [])
    expect(summary?.equip?.manaCosts).toHaveLength(2)

    const seats = createSeats()
    const legendary = createCreature('legendary-target', { type_line: 'Legendary Creature — Test' })
    const plain = createCreature('plain-target')
    seats[0].handCards.push(bat)
    seats[0].battlefieldCards.push(legendary, plain)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    castAndResolve(seats, state, 1, bat)
    // The {1} cost requires a legendary creature.
    expect(activateKeywordAbility(seats, state, 1, bat.id, 'equip', plain.id, undefined, undefined, undefined, undefined, undefined, undefined, 0).ok).toBe(false)
    equipAndResolve(seats, state, 1, bat.id, legendary.id, 0)
    expect(seats[0].manaCounters.colorless).toBe(0)
    let characteristics = deriveCardCharacteristics(legendary, [], seats, state)
    expect(characteristics.power).toBe(5)
    expect(characteristics.keywords).not.toContain('First strike')

    state.attackers = [{ cardId: legendary.id, defenderSeatId: 2 }]
    characteristics = deriveCardCharacteristics(legendary, [], seats, state)
    expect(characteristics.keywords).toContain('First strike')
  })

  it("Ace's Baseball Bat requires a Dalek block when the defending player controls an able Dalek", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const bat = { ...cards.get("Ace's Baseball Bat"), ownerSeatId: 1 }
    const attacker = createCreature('bat-attacker', { enteredTurnNumber: 0 })
    const dalek = createCreature('dalek-blocker', { type_line: 'Artifact Creature — Dalek', ownerSeatId: 2 })
    const human = createCreature('human-blocker', { type_line: 'Creature — Human', ownerSeatId: 2 })
    seats[0].handCards.push(bat)
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(dalek, human)
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()

    castAndResolve(seats, state, 1, bat)
    equipAndResolve(seats, state, 1, bat.id, attacker.id, 1)

    const attackState = createTurnState({ step: 'declareAttackers' })
    expect(declareAttacker(seats, attackState, 1, attacker.id, 2).ok).toBe(true)
    attackState.step = 'declareBlockers'
    expect(declareBlocker(seats, attackState, 2, human.id, attacker.id).ok).toBe(true)
    const advance = advanceCombatStep(seats, { ...attackState, blockersFinalized: false }, getBattlefieldTriggeredAbilities)
    expect(advance.ok).toBe(false)
    expect(advance.error).toContain('subtype')
  })

  it('Adaptive Omnitool scales with artifacts and digs for an artifact on attack', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const omnitool = { ...cards.get('Adaptive Omnitool'), ownerSeatId: 1 }
    const creature = createCreature('equip-target', { enteredTurnNumber: 0 })
    const artifactCard = { id: 'top-artifact', name: 'Top Artifact', type_line: 'Artifact', ownerSeatId: 1 }
    const landCard = { id: 'top-land', name: 'Top Land', type_line: 'Land', ownerSeatId: 1 }
    seats[0].handCards.push(omnitool)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()

    castAndResolve(seats, state, 1, omnitool)
    equipAndResolve(seats, state, 1, omnitool.id, creature.id)
    // Two artifacts controlled: the Omnitool itself plus a second one.
    seats[0].battlefieldCards.push({ id: 'other-artifact', name: 'Other', type_line: 'Artifact', ownerSeatId: 1, rotation: 0 })
    let characteristics = deriveCardCharacteristics(creature, [], seats, state)
    expect(characteristics.power).toBe(4)
    expect(characteristics.toughness).toBe(4)

    seats[0].mainDeck = [landCard, artifactCard]
    const attackState = createTurnState({ step: 'declareAttackers' })
    expect(declareAttacker(seats, attackState, 1, creature.id, 2).ok).toBe(true)
    const passed = passCombatPriority(seats, attackState)
    expect(passed.ok).toBe(true)
    const triggerState = passed.turnState
    expect(triggerState.stack).toHaveLength(1)
    const resolution = resolveTopOfStack(seats, triggerState, getBattlefieldTriggeredAbilities)
    expect(resolution.ok).toBe(true)
    expect(triggerState.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
    const choice = resolvePendingKeywordChoice(seats, triggerState, 1, { value: artifactCard.id })
    expect(choice.ok).toBe(true)
    expect(triggerState.stack).toHaveLength(0)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain(artifactCard.id)
    expect(seats[0].mainDeck.map((card: any) => card.id)).toEqual([landCard.id])
  })

  it('Adventuring Gear gives the equipped creature +2/+2 until end of turn on landfall', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const gear = { ...cards.get('Adventuring Gear'), ownerSeatId: 1 }
    const creature = createCreature('equip-target')
    seats[0].handCards.push(gear)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    castAndResolve(seats, state, 1, gear)
    equipAndResolve(seats, state, 1, gear.id, creature.id)
    expect(deriveCardCharacteristics(creature, [], seats, state).power).toBe(2)

    const landEvent = [{
      type: 'permanent-entered',
      cardId: 'new-land',
      seatId: 1,
      typeLine: 'Basic Land — Forest',
      scryfallUri: 'manual:forest',
    }]
    expect(queueTriggeredAbilities(seats, state, landEvent, getBattlefieldTriggeredAbilities)).toBe(1)
    const targetResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(targetResolution.ok, targetResolution.error).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).power).toBe(4)
    expireEndOfTurnEffects(state, seats)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).power).toBe(2)
  })

  it('Aegis of the Legion grants mentor and adds a shield counter when the creature mentors', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const aegis = { ...cards.get('Aegis of the Legion'), ownerSeatId: 1 }
    const attacker = createCreature('mentor-attacker', { enteredTurnNumber: 0 })
    const pupil = createCreature('pupil', { power: '1', enteredTurnNumber: 0 })
    seats[0].handCards.push(aegis)
    seats[0].battlefieldCards.push(attacker, pupil)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    castAndResolve(seats, state, 1, aegis)
    equipAndResolve(seats, state, 1, aegis.id, attacker.id)
    expect(deriveCardCharacteristics(attacker, [], seats, state).keywords).toContain('Mentor')

    const attackState = createTurnState({ step: 'declareAttackers' })
    expect(declareAttacker(seats, attackState, 1, attacker.id, 2).ok).toBe(true)
    expect(declareAttacker(seats, attackState, 1, pupil.id, 2).ok).toBe(true)
    const passed = passCombatPriority(seats, attackState)
    expect(passed.ok).toBe(true)
    const triggerState = passed.turnState
    const mentorTrigger = triggerState.stack.find((item: any) => item.label?.includes('mentor'))
    expect(mentorTrigger).toBeDefined()
    expect(triggerState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, triggerState, 1, { value: pupil.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, triggerState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(pupil.plusOneCounters).toBe(1)
    // Aegis trigger queued by the creature-mentored event.
    expect(resolveTopOfStack(seats, triggerState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(pupil.shieldCounters).toBe(1)
  })

  it("Aeronaut's Wings grants +1/+0 and flying", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const wings = { ...cards.get("Aeronaut's Wings"), ownerSeatId: 1 }
    const creature = createCreature('equip-target')
    seats[0].handCards.push(wings)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()

    castAndResolve(seats, state, 1, wings)
    equipAndResolve(seats, state, 1, wings.id, creature.id)
    const characteristics = deriveCardCharacteristics(creature, [], seats, state)
    expect(characteristics.power).toBe(3)
    expect(characteristics.toughness).toBe(2)
    expect(characteristics.keywords).toContain('Flying')
  })

  it('Amorphous Axe grants +3/+0 and every creature type', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const axe = { ...cards.get('Amorphous Axe'), ownerSeatId: 1 }
    const creature = createCreature('equip-target')
    seats[0].handCards.push(axe)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()

    castAndResolve(seats, state, 1, axe)
    equipAndResolve(seats, state, 1, axe.id, creature.id)
    const characteristics = deriveCardCharacteristics(creature, [], seats, state)
    expect(characteristics.power).toBe(5)
    expect(characteristics.toughness).toBe(2)
    expect(hasCreatureSubtype(creature, 'Dalek', characteristics)).toBe(true)
    expect(hasCreatureSubtype(creature, 'Wizard', characteristics)).toBe(true)
  })

  it('Ancestral Blade creates a Soldier token on entry and attaches itself', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Ancestral Blade'), ownerSeatId: 1 }
    seats[0].handCards.push(blade)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    castAndResolve(seats, state, 1, blade)
    // ETB trigger is queued by the permanent-entered event during resolution.
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const token = seats[0].battlefieldCards.find((card) => card.isToken === true)
    expect(token).toBeDefined()
    expect(token.type_line).toContain('Soldier')
    const equipment = seats[0].battlefieldCards.find((card) => card.id === blade.id)
    expect(equipment.attachedToCardId).toBe(token.id)
    expect(deriveCardCharacteristics(token, [], seats, state).power).toBe(2)
    expect(deriveCardCharacteristics(token, [], seats, state).toughness).toBe(2)
  })

  it('Ancestral Katana attaches to a Samurai or Warrior attacking alone when {1} is paid', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const katana = { ...cards.get('Ancestral Katana'), ownerSeatId: 1, rotation: 0 }
    const samurai = createCreature('samurai', { type_line: 'Creature — Samurai', enteredTurnNumber: 0 })
    seats[0].battlefieldCards.push(katana, samurai)
    const state = createTurnState({ step: 'declareAttackers' })

    expect(declareAttacker(seats, state, 1, samurai.id, 2).ok).toBe(true)
    const passed = passCombatPriority(seats, state)
    expect(passed.ok).toBe(true)
    const triggerState = passed.turnState
    const trigger = triggerState.stack.find((item: any) => item.label?.includes('Ancestral Katana'))
    expect(trigger).toBeDefined()
    expect(resolveTopOfStack(seats, triggerState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(triggerState.pendingKeywordChoice?.kind).toBe('effect-decision')
    seats[0].manaCounters.colorless = 1
    expect(resolvePendingKeywordChoice(seats, triggerState, 1, { value: 'pay' }).ok).toBe(true)
    expect(katana.attachedToCardId).toBe(samurai.id)
    expect(deriveCardCharacteristics(samurai, [], seats, triggerState).power).toBe(4)
    expect(deriveCardCharacteristics(samurai, [], seats, triggerState).toughness).toBe(3)
  })

  it('Andúril, Flame of the West creates tapped Spirits on attack, attacking when legendary', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const anduril = { ...cards.get('Andúril, Flame of the West'), ownerSeatId: 1 }
    const legendary = createCreature('legendary-attacker', {
      type_line: 'Legendary Creature — Test',
      enteredTurnNumber: 0,
    })
    seats[0].handCards.push(anduril)
    seats[0].battlefieldCards.push(legendary)
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()

    castAndResolve(seats, state, 1, anduril)
    equipAndResolve(seats, state, 1, anduril.id, legendary.id)
    expect(deriveCardCharacteristics(legendary, [], seats, state).power).toBe(5)

    const attackState = createTurnState({ step: 'declareAttackers' })
    expect(declareAttacker(seats, attackState, 1, legendary.id, 2).ok).toBe(true)
    const passed = passCombatPriority(seats, attackState)
    expect(passed.ok).toBe(true)
    const triggerState = passed.turnState
    expect(resolveTopOfStack(seats, triggerState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const spirits = seats[0].battlefieldCards.filter((card) => card.isToken === true)
    expect(spirits).toHaveLength(2)
    expect(spirits.every((card) => card.rotation === 90)).toBe(true)
    expect(triggerState.attackers?.filter((attack: any) =>
      spirits.some((card) => card.id === attack.cardId))).toHaveLength(2)
  })

  it('Angelic Armaments grants +2/+2, flying, and white Angel typing', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const armaments = { ...cards.get('Angelic Armaments'), ownerSeatId: 1 }
    const creature = createCreature('equip-target')
    seats[0].handCards.push(armaments)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 7
    const state = createTurnState()

    castAndResolve(seats, state, 1, armaments)
    equipAndResolve(seats, state, 1, armaments.id, creature.id)
    const characteristics = deriveCardCharacteristics(creature, [], seats, state)
    expect(characteristics.power).toBe(4)
    expect(characteristics.toughness).toBe(4)
    expect(characteristics.keywords).toContain('Flying')
    expect(characteristics.typeLine).toContain('Angel')
    expect(characteristics.colors).toContain('W')
  })

  it('Argentum Armor grants +6/+6 and destroys a target permanent on attack', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const armor = { ...cards.get('Argentum Armor'), ownerSeatId: 1 }
    const attacker = createCreature('equip-target', { enteredTurnNumber: 0 })
    const target = { id: 'target-permanent', name: 'Target', type_line: 'Artifact', ownerSeatId: 2, rotation: 0 }
    seats[0].handCards.push(armor)
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(target)
    seats[0].manaCounters.colorless = 12
    const state = createTurnState()

    castAndResolve(seats, state, 1, armor)
    equipAndResolve(seats, state, 1, armor.id, attacker.id)
    expect(deriveCardCharacteristics(attacker, [], seats, state).power).toBe(8)

    const attackState = createTurnState({ step: 'declareAttackers' })
    expect(declareAttacker(seats, attackState, 1, attacker.id, 2).ok).toBe(true)
    const passed = passCombatPriority(seats, attackState)
    expect(passed.ok).toBe(true)
    const triggerState = passed.turnState
    expect(triggerState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, triggerState, 1, { value: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, triggerState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards.map((card) => card.id)).not.toContain(target.id)
    expect(seats[1].graveyardCards.map((card) => card.id)).toContain(target.id)
  })

  it('Arm-Mounted Anchor draws two and discards two on combat damage, stopping after a Pirate discard', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const anchor = { ...cards.get('Arm-Mounted Anchor'), ownerSeatId: 1 }
    const attacker = createCreature('equip-target', { enteredTurnNumber: 0 })
    seats[0].handCards.push(anchor)
    seats[0].battlefieldCards.push(attacker)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    castAndResolve(seats, state, 1, anchor)
    equipAndResolve(seats, state, 1, anchor.id, attacker.id)
    expect(deriveCardCharacteristics(attacker, [], seats, state).keywords).toContain('Menace')

    seats[0].mainDeck = [
      { id: 'draw-1', name: 'Draw 1', type_line: 'Instant', ownerSeatId: 1 },
      { id: 'draw-2', name: 'Draw 2', type_line: 'Instant', ownerSeatId: 1 },
    ]
    seats[0].handCards.push(
      { id: 'pirate-card', name: 'Pirate Card', type_line: 'Creature — Pirate', ownerSeatId: 1 },
      { id: 'plain-card', name: 'Plain Card', type_line: 'Instant', ownerSeatId: 1 },
    )
    const damageState = createTurnState({ step: 'combatDamage' })
    damageState.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
    expect(resolveCombatDamage(seats, damageState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(36)
    const anchorResolution = resolveTopOfStack(seats, damageState, getBattlefieldTriggeredAbilities)
    expect(anchorResolution.ok, anchorResolution.error).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(
      expect.arrayContaining(['pirate-card', 'plain-card', 'draw-1', 'draw-2']),
    )
    expect(damageState.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(seats, damageState, 1, { value: 'pirate-card' }).ok).toBe(true)
    // Discarding a Pirate stops the discard sequence early.
    expect(damageState.pendingKeywordChoice).toBeFalsy()
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['pirate-card'])
    expect(seats[0].handCount).toBe(seats[0].handCards.length)
    expect(seats[0].graveyardCount).toBe(seats[0].graveyardCards.length)
  })

  it('Arm-Mounted Anchor reduces its equip cost with one or fewer cards in hand', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const anchor = { ...cards.get('Arm-Mounted Anchor'), ownerSeatId: 1, rotation: 0 }
    const creature = createCreature('equip-target')
    seats[0].battlefieldCards.push(anchor, creature)
    const state = createTurnState()

    seats[0].handCards.push({ id: 'hand-1' }, { id: 'hand-2' })
    seats[0].manaCounters.colorless = 1
    expect(activateKeywordAbility(seats, state, 1, anchor.id, 'equip', creature.id).ok).toBe(false)
    seats[0].handCards.pop()
    seats[0].manaCounters.colorless = 0
    expect(activateKeywordAbility(seats, state, 1, anchor.id, 'equip', creature.id).ok).toBe(true)
  })

  it('Assassin Gauntlet attaches on entry, taps an opponent\'s creatures, and grants a looting trigger', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const gauntlet = { ...cards.get('Assassin Gauntlet'), ownerSeatId: 1 }
    const creature = createCreature('equip-target', { enteredTurnNumber: 0 })
    const opposingCreature = createCreature('opposing', { ownerSeatId: 2 })
    seats[0].handCards.push(gauntlet)
    seats[0].battlefieldCards.push(creature)
    seats[1].battlefieldCards.push(opposingCreature)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, gauntlet.id, getCardSpellDefinition(gauntlet))
    expect(cast.ok, cast.error).toBe(true)
    const attachmentResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(attachmentResolution.ok, attachmentResolution.error).toBe(true)
    // ETB trigger: choose the target opponent, then optionally a creature to attach to.
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 2 }).ok).toBe(true)
    const suitResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(suitResolution.ok, suitResolution.error).toBe(true)
    expect(chooseAttachTarget(seats, state, creature.id)).toBe(true)
    expect(resolveRemaining(seats, state)).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === gauntlet.id).attachedToCardId)
      .toBe(creature.id)
    expect(opposingCreature.rotation).toBe(90)

    // Granted trigger: combat damage to a player draws then discards.
    seats[0].mainDeck = [{ id: 'drawn', name: 'Drawn', type_line: 'Instant', ownerSeatId: 1 }]
    seats[0].handCards.push({ id: 'fodder', name: 'Fodder', type_line: 'Instant', ownerSeatId: 1 })
    const damageState = createTurnState({ step: 'combatDamage' })
    damageState.attackers = [{ cardId: creature.id, defenderSeatId: 2 }]
    expect(resolveCombatDamage(seats, damageState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(seats, damageState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(damageState.pendingKeywordChoice).toBeDefined()
  })

  it('Assault Suit grants +2/+2 and haste, prevents attacking its controller and sacrifice', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const suit = { ...cards.get('Assault Suit'), ownerSeatId: 1 }
    const creature = createCreature('equip-target', { enteredTurnNumber: 1 })
    seats[0].handCards.push(suit)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 7
    const state = createTurnState()

    castAndResolve(seats, state, 1, suit)
    equipAndResolve(seats, state, 1, suit.id, creature.id)
    const characteristics = deriveCardCharacteristics(creature, [], seats, state)
    expect(characteristics.power).toBe(4)
    expect(characteristics.toughness).toBe(4)
    expect(characteristics.keywords).toContain('Haste')

    // Cannot attack the equipment's controller. Give the creature to seat 2 first.
    const attackState = createTurnState({ step: 'declareAttackers', activeSeatId: 2, prioritySeatId: 2 })
    seats[1].battlefieldCards.push(creature)
    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(creature), 1)
    expect(declareAttacker(seats, attackState, 2, creature.id, 1).ok).toBe(false)
  })

  it("Assault Suit's upkeep trigger offers control of the equipped creature to that opponent", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const suit = { ...cards.get('Assault Suit'), ownerSeatId: 1, rotation: 0 }
    const creature = createCreature('equip-target')
    seats[0].battlefieldCards.push(suit, creature)
    suit.attachedToCardId = creature.id
    suit.attachedPowerBonus = 2
    suit.attachedToughnessBonus = 2
    const state = createTurnState()

    const triggers = flatBattlefieldTriggers(seats, [{
      type: 'upkeep-begins',
      seatId: 2,
    }], state)
    expect(triggers.some((ability: any) => ability.label?.includes('Assault Suit'))).toBe(true)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'upkeep-begins',
      seatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(seats[1].battlefieldCards.map((card) => card.id)).toContain(creature.id)
    expect(creature.temporaryControlReturnSeatId).toBe(1)
  })

  it('Atomic Microsizer makes a target creature unblockable with base 1/1 on attack', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const microsizer = { ...cards.get('Atomic Microsizer'), ownerSeatId: 1 }
    const attacker = createCreature('equip-target', { enteredTurnNumber: 0 })
    seats[0].handCards.push(microsizer)
    seats[0].battlefieldCards.push(attacker)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    castAndResolve(seats, state, 1, microsizer)
    equipAndResolve(seats, state, 1, microsizer.id, attacker.id)
    expect(deriveCardCharacteristics(attacker, [], seats, state).power).toBe(3)

    const attackState = createTurnState({ step: 'declareAttackers' })
    expect(declareAttacker(seats, attackState, 1, attacker.id, 2).ok).toBe(true)
    const passed = passCombatPriority(seats, attackState)
    expect(passed.ok).toBe(true)
    const triggerState = passed.turnState
    expect(triggerState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, triggerState, 1, { value: attacker.id }).ok).toBe(true)
    const bladeResolution = resolveTopOfStack(seats, triggerState, getBattlefieldTriggeredAbilities)
    expect(bladeResolution.ok, bladeResolution.error).toBe(true)
    const characteristics = deriveCardCharacteristics(attacker, triggerState.continuousEffects, seats, triggerState)
    // CR 613.4b sets base P/T to 1/1, then CR 613.4c applies Atomic Microsizer's static +1/+0 => 2/1.
    expect(characteristics.power).toBe(2)
    expect(characteristics.toughness).toBe(1)
    expect(characteristics.keywords).toContain("Can't be blocked")
  })

  it('Auxiliary Boosters creates a Robot token on entry and attaches itself', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const boosters = { ...cards.get('Auxiliary Boosters'), ownerSeatId: 1 }
    seats[0].handCards.push(boosters)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()

    castAndResolve(seats, state, 1, boosters)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const token = seats[0].battlefieldCards.find((card) => card.isToken === true)
    expect(token).toBeDefined()
    expect(token.type_line).toContain('Robot')
    const equipment = seats[0].battlefieldCards.find((card) => card.id === boosters.id)
    expect(equipment.attachedToCardId).toBe(token.id)
    const characteristics = deriveCardCharacteristics(token, [], seats, state)
    expect(characteristics.power).toBe(3)
    expect(characteristics.toughness).toBe(4)
    expect(characteristics.keywords).toContain('Flying')
  })

  it("Avacyn's Collar creates a Spirit token when an equipped Human dies", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const collar = { ...cards.get("Avacyn's Collar"), ownerSeatId: 1, rotation: 0 }
    const human = createCreature('human', { type_line: 'Creature — Human', toughness: '1' })
    seats[0].battlefieldCards.push(collar, human)
    collar.attachedToCardId = human.id
    collar.attachedPowerBonus = 1
    collar.attachedToughnessBonus = 0
    collar.attachedGrantedKeywords = ['Vigilance']
    const state = createTurnState()

    human.damageMarked = 1
    const stateBased = performStateBasedActions(seats, state)
    expect(stateBased.events.some((event: any) => event.type === 'creature-died' && event.cardId === human.id)).toBe(true)
    expect(queueTriggeredAbilities(seats, state, stateBased.events, getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const spirit = seats[0].battlefieldCards.find((card) => card.isToken === true)
    expect(spirit).toBeDefined()
    expect(spirit.type_line).toContain('Spirit')
    expect(spirit.keywords).toContain('Flying')
  })

  it('Avarice Amulet grants an upkeep draw and gives the equipment to an opponent when the creature dies', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const amulet = { ...cards.get('Avarice Amulet'), ownerSeatId: 1, rotation: 0 }
    const creature = createCreature('equip-target', { toughness: '1' })
    seats[0].battlefieldCards.push(amulet, creature)
    amulet.attachedToCardId = creature.id
    amulet.attachedPowerBonus = 2
    amulet.attachedToughnessBonus = 0
    amulet.attachedGrantedKeywords = ['Vigilance']
    const state = createTurnState()

    // Granted upkeep trigger on the equipped creature's controller.
    seats[0].mainDeck = [{ id: 'drawn', name: 'Drawn', type_line: 'Instant', ownerSeatId: 1 }]
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'upkeep-begins',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    const deathResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(deathResolution.ok, deathResolution.error).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain('drawn')

    // Death trigger gives the equipment to a target opponent.
    creature.damageMarked = 1
    const stateBased = performStateBasedActions(seats, state)
    expect(queueTriggeredAbilities(seats, state, stateBased.events, getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards.map((card) => card.id)).toContain(amulet.id)
    expect(seats[0].battlefieldCards.map((card) => card.id)).not.toContain(amulet.id)
  })

  it("Banshee's Blade scales with charge counters and adds one on combat damage", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get("Banshee's Blade"), ownerSeatId: 1 }
    const attacker = createCreature('equip-target', { enteredTurnNumber: 0 })
    seats[0].handCards.push(blade)
    seats[0].battlefieldCards.push(attacker)
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()

    castAndResolve(seats, state, 1, blade)
    equipAndResolve(seats, state, 1, blade.id, attacker.id)
    expect(deriveCardCharacteristics(attacker, [], seats, state).power).toBe(2)

    const damageState = createTurnState({ step: 'combatDamage' })
    damageState.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
    expect(resolveCombatDamage(seats, damageState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(seats, damageState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const equipment = seats[0].battlefieldCards.find((card) => card.id === blade.id)
    expect(equipment.chargeCounters).toBe(1)
    expect(deriveCardCharacteristics(attacker, [], seats, damageState).power).toBe(3)
    expect(deriveCardCharacteristics(attacker, [], seats, damageState).toughness).toBe(3)
  })

  it('Barbed Batterfist creates a Rebel token with For Mirrodin! and gives +1/-1', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const batterfist = { ...cards.get('Barbed Batterfist'), ownerSeatId: 1 }
    seats[0].handCards.push(batterfist)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    castAndResolve(seats, state, 1, batterfist)
    const token = seats[0].battlefieldCards.find((card) => card.isToken === true)
    expect(token).toBeDefined()
    expect(token.type_line).toContain('Rebel')
    const equipment = seats[0].battlefieldCards.find((card) => card.id === batterfist.id)
    expect(equipment.attachedToCardId).toBe(token.id)
    const characteristics = deriveCardCharacteristics(token, [], seats, state)
    expect(characteristics.power).toBe(3)
    expect(characteristics.toughness).toBe(1)
  })

  it('Barbed Battlegear gives +4/-1', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const battlegear = { ...cards.get('Barbed Battlegear'), ownerSeatId: 1 }
    const creature = createCreature('equip-target')
    seats[0].handCards.push(battlegear)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()

    castAndResolve(seats, state, 1, battlegear)
    equipAndResolve(seats, state, 1, battlegear.id, creature.id)
    const characteristics = deriveCardCharacteristics(creature, [], seats, state)
    expect(characteristics.power).toBe(6)
    expect(characteristics.toughness).toBe(1)
  })

  it('Barbed Bloodletter attaches on entry and grants wither until end of turn', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const bloodletter = { ...cards.get('Barbed Bloodletter'), ownerSeatId: 1 }
    const creature = createCreature('equip-target')
    seats[0].handCards.push(bloodletter)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, bloodletter.id, getCardSpellDefinition(bloodletter))
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const equipment = seats[0].battlefieldCards.find((card) => card.id === bloodletter.id)
    expect(equipment.attachedToCardId).toBe(creature.id)
    let characteristics = deriveCardCharacteristics(creature, state.continuousEffects, seats, state)
    expect(characteristics.power).toBe(3)
    expect(characteristics.toughness).toBe(4)
    expect(characteristics.keywords).toContain('Wither')
    expireEndOfTurnEffects(state, seats)
    characteristics = deriveCardCharacteristics(creature, state.continuousEffects, seats, state)
    expect(characteristics.keywords).not.toContain('Wither')
    expect(characteristics.power).toBe(3)
  })

  it('Barbed Spike creates a Thopter token on entry and attaches itself', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const spike = { ...cards.get('Barbed Spike'), ownerSeatId: 1 }
    seats[0].handCards.push(spike)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    castAndResolve(seats, state, 1, spike)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const token = seats[0].battlefieldCards.find((card) => card.isToken === true)
    expect(token).toBeDefined()
    expect(token.type_line).toContain('Thopter')
    expect(token.keywords).toContain('Flying')
    const equipment = seats[0].battlefieldCards.find((card) => card.id === spike.id)
    expect(equipment.attachedToCardId).toBe(token.id)
    expect(deriveCardCharacteristics(token, [], seats, state).power).toBe(2)
  })

  it("Bard's Bow uses Job select, then grants +2/+2, reach, and the Bard type", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const bow = { ...cards.get("Bard's Bow"), ownerSeatId: 1 }
    seats[0].handCards.push(bow)
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    castAndResolve(seats, state, 1, bow)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const token = seats[0].battlefieldCards.find((card) => card.isToken === true)
    expect(token).toBeDefined()
    expect(token.type_line).toContain('Hero')
    const equipment = seats[0].battlefieldCards.find((card) => card.id === bow.id)
    expect(equipment.attachedToCardId).toBe(token.id)
    const characteristics = deriveCardCharacteristics(token, [], seats, state)
    expect(characteristics.power).toBe(3)
    expect(characteristics.toughness).toBe(3)
    expect(characteristics.keywords).toContain('Reach')
    expect(characteristics.typeLine).toContain('Bard')
  })

  it('Bark of Doran assigns combat damage equal to toughness while toughness exceeds power', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const bark = { ...cards.get('Bark of Doran'), ownerSeatId: 1 }
    const attacker = createCreature('equip-target', { enteredTurnNumber: 0 })
    seats[0].handCards.push(bark)
    seats[0].battlefieldCards.push(attacker)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    castAndResolve(seats, state, 1, bark)
    equipAndResolve(seats, state, 1, bark.id, attacker.id)
    // 2/3 with Bark of Doran: toughness 3 > power 2, so it deals 3.
    const damageState = createTurnState({ step: 'combatDamage' })
    damageState.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
    expect(resolveCombatDamage(seats, damageState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(37)
  })

  it('Barrow-Blade makes a creature that blocks or is blocked by the equipped creature lose all abilities', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Barrow-Blade'), ownerSeatId: 1 }
    const attacker = createCreature('equip-target', { enteredTurnNumber: 0 })
    const blocker = createCreature('blocker', { ownerSeatId: 2, keywords: ['Flying'] })
    seats[0].handCards.push(blade)
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(blocker)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    castAndResolve(seats, state, 1, blade)
    equipAndResolve(seats, state, 1, blade.id, attacker.id)

    const blockState = createTurnState({ step: 'declareBlockers' })
    blockState.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
    expect(declareBlocker(seats, blockState, 2, blocker.id, attacker.id).ok).toBe(true)
    const passed = passCombatPriority(seats, blockState)
    expect(passed.ok).toBe(true)
    const triggerState = passed.turnState
    const bladeResolution = resolveTopOfStack(seats, triggerState, getBattlefieldTriggeredAbilities)
    expect(bladeResolution.ok, bladeResolution.error).toBe(true)
    const characteristics = deriveCardCharacteristics(blocker, triggerState.continuousEffects, seats, triggerState)
    expect(characteristics.keywords).not.toContain('Flying')
  })

  it('Baseball Bat attaches on entry and taps a target creature on attack', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const bat = { ...cards.get('Baseball Bat'), ownerSeatId: 1 }
    const creature = createCreature('equip-target', { enteredTurnNumber: 0 })
    const opposing = createCreature('opposing', { ownerSeatId: 2 })
    seats[0].handCards.push(bat)
    seats[0].battlefieldCards.push(creature)
    seats[1].battlefieldCards.push(opposing)
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.white = 1
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, bat.id, getCardSpellDefinition(bat))
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === bat.id).attachedToCardId)
      .toBe(creature.id)

    const attackState = createTurnState({ step: 'declareAttackers' })
    expect(declareAttacker(seats, attackState, 1, creature.id, 2).ok).toBe(true)
    const passed = passCombatPriority(seats, attackState)
    expect(passed.ok).toBe(true)
    const triggerState = passed.turnState
    expect(triggerState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, triggerState, 1, { value: opposing.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, triggerState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(opposing.rotation).toBe(90)
  })

  it('Batterbone creates a Germ token with living weapon and grants +1/+1, vigilance, and lifelink', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const batterbone = { ...cards.get('Batterbone'), ownerSeatId: 1 }
    seats[0].handCards.push(batterbone)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    castAndResolve(seats, state, 1, batterbone)
    const token = seats[0].battlefieldCards.find((card) => card.isToken === true)
    expect(token).toBeDefined()
    expect(token.type_line).toContain('Germ')
    const equipment = seats[0].battlefieldCards.find((card) => card.id === batterbone.id)
    expect(equipment.attachedToCardId).toBe(token.id)
    const characteristics = deriveCardCharacteristics(token, [], seats, state)
    expect(characteristics.power).toBe(1)
    expect(characteristics.toughness).toBe(1)
    expect(characteristics.keywords).toContain('Vigilance')
    expect(characteristics.keywords).toContain('Lifelink')
  })
})

describe('Commander artifact Equipment and attachment cohort: remaining slice 6 mechanics', () => {
  it('animates Haunted Plate Mail only while its controller has no creatures', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const mail = { ...cards.get('Haunted Plate Mail'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(mail)
    const state = createTurnState()
    const ability = getCardActivatedAbilityDefinition(mail, seats).activatedAbilities[0]

    const activation = activateLandAbility(seats, state, 1, mail.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(state.stack[0].instructions).toEqual(expect.arrayContaining([
      animated(),
    ]))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.continuousEffects).toHaveLength(2)
    expect(deriveCardCharacteristics(mail, state.continuousEffects, seats, state)).toMatchObject({
      power: 4,
      toughness: 4,
      typeLine: expect.stringContaining('Spirit'),
    })
    expect(deriveCardCharacteristics(mail, state.continuousEffects, seats, state).typeLine)
      .not.toContain('Equipment')

    const blockedState = createTurnState()
    seats[0].battlefieldCards.push(createCreature('existing-creature'))
    const blocked = activateLandAbility(seats, blockedState, 1, mail.id, 0)
    expect(blocked.ok).toBe(false)
    expect(ability.activationCondition).toEqual({ type: 'controllerControlsNoCreatures' })
  })

  it('pays Heartseeker’s granted ability by tapping the creature and unattaching Heartseeker', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('heartseeker-host')
    const target = createCreature('heartseeker-target', { ownerSeatId: 2 })
    const heartseeker = {
      ...cards.get('Heartseeker'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, heartseeker)
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()
    const abilities = getCardActivatedAbilityDefinition(creature, seats).activatedAbilities
    const abilityIndex = abilities.findIndex((entry) => entry.unattachEquipmentSource === true)

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    const activation = activateLandAbility(seats, state, 1, creature.id, abilityIndex, target.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(creature.rotation).toBe(90)
    expect(heartseeker.attachedToCardId).toBeUndefined()
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].graveyardCards.map((card) => card.id)).toContain(target.id)
  })

  it('lets Hammer of Nazahn optionally attach an entering Equipment to a creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const hammer = { ...cards.get('Hammer of Nazahn'), ownerSeatId: 1 }
    const enteringEquipment = { ...cards.get('Hammer of Ruin'), ownerSeatId: 1 }
    const creature = createCreature('hammer-nazahn-target')
    seats[0].battlefieldCards.push(hammer, enteringEquipment, creature)
    const state = createTurnState()
    const queued = queueTriggeredAbilities(
      seats,
      state,
      [{
        type: 'permanent-entered',
        cardId: enteringEquipment.id,
        seatId: 1,
        typeLine: enteringEquipment.type_line,
      }],
      getBattlefieldTriggeredAbilities,
    )

    expect(queued).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(enteringEquipment.attachedToCardId).toBe(creature.id)
  })

  it('destroys only Equipment controlled by the damaged opponent when Hammer of Ruin triggers', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const attacker = createCreature('hammer-ruin-host')
    const hammer = {
      ...cards.get('Hammer of Ruin'),
      ownerSeatId: 1,
      attachedToCardId: attacker.id,
    }
    const opponentEquipment = {
      ...cards.get('Hawkeye\'s Bow'),
      id: 'opponent-equipment',
      ownerSeatId: 2,
    }
    seats[0].battlefieldCards.push(attacker, hammer)
    seats[1].battlefieldCards.push(opponentEquipment)
    const state = createTurnState()
    const queued = queueTriggeredAbilities(
      seats,
      state,
      [{
        type: 'damage-dealt',
        sourceCardId: attacker.id,
        targetSeatId: 2,
        combatDamage: true,
        amount: 1,
      }],
      getBattlefieldTriggeredAbilities,
    )

    expect(queued).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.candidateCards?.map((candidate) => candidate.id))
      .toEqual([opponentEquipment.id])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: opponentEquipment.id }).ok).toBe(true)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[1].graveyardCards.map((card) => card.id)).toContain(opponentEquipment.id)
  })

  it('grants the equipped creature Healer’s Headdress protection for its chosen target', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const host = createCreature('headdress-host')
    const target = createCreature('headdress-target', { ownerSeatId: 2 })
    const headdress = {
      ...cards.get("Healer's Headdress"),
      ownerSeatId: 1,
      attachedToCardId: host.id,
    }
    seats[0].battlefieldCards.push(host, headdress)
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()
    const abilities = getCardActivatedAbilityDefinition(host, seats).activatedAbilities
    const abilityIndex = abilities.findIndex((entry) => entry.targetFilter === 'anyDamageTarget')

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    const activation = activateLandAbility(seats, state, 1, host.id, abilityIndex, target.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(host.rotation).toBe(90)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(state.replacementEffects).toContainEqual(
      expect.objectContaining({ targetCardId: target.id, remainingAmount: 1 }),
    )
    host.rotation = 0
    const playerTargetActivation = activateLandAbility(
      seats,
      state,
      1,
      host.id,
      abilityIndex,
      undefined,
      undefined,
      2,
    )
    expect(playerTargetActivation.ok, playerTargetActivation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.replacementEffects).toContainEqual(
      expect.objectContaining({ targetSeatId: 2, remainingAmount: 1 }),
    )
  })

  it('handles Hawkeye’s Bow, Hedron Blade, and Hunter’s Axe triggers', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const bowHost = createCreature('bow-host')
    const bow = {
      ...cards.get("Hawkeye's Bow"),
      ownerSeatId: 1,
      attachedToCardId: bowHost.id,
    }
    seats[0].battlefieldCards.push(bowHost, bow)
    const bowState = createTurnState({ step: 'declareAttackers' })
    expect(declareAttacker(seats, bowState, 1, bowHost.id, 2).ok).toBe(true)
    expect(bowHost.rotation).toBe(90)
    const bowPriority = passCombatPriority(seats, bowState)
    const bowTriggerState = bowPriority.turnState
    const bowResolution = resolveTopOfStack(seats, bowTriggerState, getBattlefieldTriggeredAbilities)
    expect(bowResolution.ok, bowResolution.error).toBe(true)
    expect(seats[1].lifeTotal).toBe(39)

    const bladeHost = createCreature('hedron-host')
    const blocker = createCreature('colorless-blocker', {
      ownerSeatId: 2,
      colors: [],
    })
    const blade = {
      ...cards.get('Hedron Blade'),
      ownerSeatId: 1,
      attachedToCardId: bladeHost.id,
    }
    seats[0].battlefieldCards.push(bladeHost, blade)
    seats[1].battlefieldCards.push(blocker)
    const bladeState = createTurnState()
    expect(queueTriggeredAbilities(
      seats,
      bladeState,
      [{
        type: 'creature-blocks-or-becomes-blocked',
        cardId: bladeHost.id,
        otherCardId: blocker.id,
        attackerCardId: bladeHost.id,
        seatId: 1,
      }],
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(resolveTopOfStack(seats, bladeState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(bladeHost, bladeState.continuousEffects, seats, bladeState)
      .keywords).toContain('Deathtouch')

    const axeHost = createCreature('hunters-axe-host')
    const axe = {
      ...cards.get("Hunter's Axe"),
      ownerSeatId: 1,
      attachedToCardId: axeHost.id,
    }
    seats[0].battlefieldCards.push(axeHost, axe)
    const axeState = createTurnState({
      step: 'declareAttackers',
      attackers: [{ cardId: axeHost.id, defenderSeatId: 2 }],
    })
    expect(queueTriggeredAbilities(
      seats,
      axeState,
      [{ type: 'creature-attacks', cardId: axeHost.id, seatId: 1, defenderSeatId: 2 }],
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    const axeResolution = resolveTopOfStack(seats, axeState, getBattlefieldTriggeredAbilities)
    expect(axeResolution.ok, axeResolution.error).toBe(true)
    expect(axeState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice(seats, axeState, 1, { value: 'Deathtouch' }).ok).toBe(true)
    expect(resolveRemaining(seats, axeState)).toBe(true)
    expect(deriveCardCharacteristics(axeHost, axeState.continuousEffects, seats, axeState)
      .keywords).toContain('Deathtouch')
  })

  it('enforces Hedgewitch’s Mask blocking restriction', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const attacker = createCreature('mask-attacker')
    const blocker = createCreature('large-blocker', {
      ownerSeatId: 2,
      power: '4',
    })
    const mask = {
      ...cards.get("Hedgewitch's Mask"),
      ownerSeatId: 1,
    }
    seats[0].handCards.push(mask)
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(blocker)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    castAndResolve(seats, state, 1, mask)
    equipAndResolve(seats, state, 1, mask.id, attacker.id)

    const attackState = createTurnState({ step: 'declareAttackers' })
    expect(declareAttacker(seats, attackState, 1, attacker.id, 2).ok).toBe(true)
    attackState.step = 'declareBlockers'
    const result = declareBlocker(seats, attackState, 2, blocker.id, attacker.id)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('power')
  })

  it('creates Hexplate Wallbreaker’s additional combat and grants another attacker indestructible', async () => {
    const cards = await loadCards()
    const tokenSeats = createSeats()
    const enteringWallbreaker = { ...cards.get('Hexplate Wallbreaker'), ownerSeatId: 1 }
    tokenSeats[0].handCards.push(enteringWallbreaker)
    tokenSeats[0].manaCounters.colorless = 3
    tokenSeats[0].manaCounters.red = 2
    const entryState = createTurnState()
    castAndResolve(tokenSeats, entryState, 1, enteringWallbreaker)
    const rebel = tokenSeats[0].battlefieldCards.find((card) =>
      card.name === 'Rebel' && card.isToken === true)
    expect(rebel).toMatchObject({ power: '2', toughness: '2' })
    expect(tokenSeats[0].battlefieldCards.find((card) =>
      card.id === enteringWallbreaker.id)?.attachedToCardId).toBe(rebel?.id)

    const seats = createSeats()
    const wallbreakerHost = createCreature('wallbreaker-host', { rotation: 90 })
    const wallbreaker = {
      ...cards.get('Hexplate Wallbreaker'),
      ownerSeatId: 1,
      attachedToCardId: wallbreakerHost.id,
    }
    const shieldHost = createCreature('iconic-host')
    const otherAttacker = createCreature('other-attacker', { rotation: 90 })
    const shield = {
      ...cards.get('Iconic Shield'),
      ownerSeatId: 1,
      attachedToCardId: shieldHost.id,
    }
    seats[0].battlefieldCards.push(wallbreakerHost, wallbreaker, shieldHost, shield, otherAttacker)
    const attackers = [
      { cardId: wallbreakerHost.id, defenderSeatId: 2 },
      { cardId: shieldHost.id, defenderSeatId: 2 },
      { cardId: otherAttacker.id, defenderSeatId: 2 },
    ]
    const state = createTurnState({
      step: 'declareAttackers',
      combatPhaseNumber: 1,
      attackers,
    })
    const wallbreakerEvents = [
      { type: 'creature-attacks', cardId: wallbreakerHost.id, seatId: 1, defenderSeatId: 2 },
    ]
    expect(queueTriggeredAbilities(
      seats,
      state,
      wallbreakerEvents,
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(wallbreakerHost.rotation).toBe(0)
    expect(state.additionalCombatPhasesPending).toBe(1)

    expect(queueTriggeredAbilities(
      seats,
      state,
      [{ type: 'creature-attacks', cardId: shieldHost.id, seatId: 1, defenderSeatId: 2 }],
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.candidateCards?.map((candidate) => candidate.id))
      .toContain(otherAttacker.id)
    expect(triggerTargetView(state)?.candidateCards?.map((candidate) => candidate.id))
      .not.toContain(shieldHost.id)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: otherAttacker.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(
      otherAttacker,
      state.continuousEffects,
      seats,
      state,
    ).keywords).toContain('Indestructible')

    state.step = 'endOfCombat'
    const nextCombat = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(nextCombat.ok, nextCombat.error).toBe(true)
    expect(nextCombat.turnState.step).toBe('beginningOfCombat')
    expect(nextCombat.turnState.combatPhaseNumber).toBe(2)
    expect(nextCombat.turnState.additionalCombatPhasesPending).toBe(0)
  })

  it('attaches Hidden Blade on entry and grants deathtouch only to an Assassin', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Hidden Blade'), ownerSeatId: 1 }
    const assassin = createCreature('hidden-blade-assassin', {
      type_line: 'Creature — Assassin',
    })
    seats[0].handCards.push(blade)
    seats[0].battlefieldCards.push(assassin)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, blade.id, getCardSpellDefinition(blade))
    expect(cast.ok, cast.error).toBe(true)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(seats[0].battlefieldCards.map((card) => card.id)).toContain(blade.id)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    resolveEntryTriggers(seats, state, 1, assassin.id)
    const enteredBlade = seats[0].battlefieldCards.find((card) => card.id === blade.id)
    expect(enteredBlade?.attachedToCardId).toBe(assassin.id)
    expect(hasCreatureSubtype(assassin, 'Assassin')).toBe(true)
    expect(state.continuousEffects).toContainEqual(expect.objectContaining({
      targetCardId: assassin.id,
      operation: { type: 'addKeywords', keywords: ['Deathtouch'] },
    }))
    expect(deriveCardCharacteristics(assassin, state.continuousEffects, seats, state).keywords).toEqual(
      expect.arrayContaining(['First strike', 'Deathtouch']),
    )

    const nonAssassin = createCreature('hidden-blade-nonassassin')
    const secondBlade = {
      ...cards.get('Hidden Blade'),
      id: 'hidden-blade-nonassassin-equipment',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(nonAssassin, secondBlade)
    expect(queueTriggeredAbilities(
      seats,
      state,
      [{
        type: 'permanent-entered',
        cardId: secondBlade.id,
        seatId: 1,
        typeLine: secondBlade.type_line,
      }],
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: nonAssassin.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(secondBlade.attachedToCardId).toBe(nonAssassin.id)
    expect(deriveCardCharacteristics(nonAssassin, state.continuousEffects, seats, state).keywords)
      .not.toContain('Deathtouch')
  })

  it('optionally attaches Hero’s Blade to a legendary creature entering', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get("Hero's Blade"), ownerSeatId: 1 }
    const legendary = createCreature('legendary-entry', {
      type_line: 'Legendary Creature — Elf',
    })
    seats[0].battlefieldCards.push(blade, legendary)
    const state = createTurnState()

    expect(queueTriggeredAbilities(
      seats,
      state,
      [{
        type: 'permanent-entered',
        cardId: legendary.id,
        seatId: 1,
        typeLine: legendary.type_line,
      }],
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(chooseAttachTarget(seats, state, legendary.id)).toBe(true)
    expect(resolveRemaining(seats, state)).toBe(true)
    expect(blade.attachedToCardId).toBe(legendary.id)
  })

  it('optionally finds and draws a creature sharing a type with the Heirloom Blade carrier', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const elf = createCreature('heirloom-carrier', { type_line: 'Creature — Elf Warrior' })
    const blade = {
      ...cards.get('Heirloom Blade'),
      ownerSeatId: 1,
      attachedToCardId: elf.id,
    }
    const nonmatch = {
      id: 'heirloom-nonmatch',
      name: 'Nonmatching Creature',
      type_line: 'Creature — Goblin',
      ownerSeatId: 1,
    }
    const match = {
      id: 'heirloom-match',
      name: 'Matching Creature',
      type_line: 'Creature — Elf',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(blade)
    seats[0].graveyardCards.push(elf)
    seats[0].mainDeck.push(nonmatch, match)
    const state = createTurnState()

    expect(queueTriggeredAbilities(
      seats,
      state,
      [{
        type: 'creature-died',
        cardId: elf.id,
        seatId: 1,
        typeLine: elf.type_line,
      }],
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].handCards.map((card) => card.id)).toContain(match.id)
    expect(seats[0].mainDeck.map((card) => card.id)).toContain(nonmatch.id)
  })

  it('attaches Hylderblade only when Void occurred that turn', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const hylderblade = { ...cards.get('Hylderblade'), ownerSeatId: 1 }
    const target = createCreature('hylderblade-target')
    seats[0].battlefieldCards.push(hylderblade, target)
    const state = createTurnState()

    expect(queueTriggeredAbilities(
      seats,
      state,
      [{ type: 'turn-end-step-begins', seatId: 1 }],
      getBattlefieldTriggeredAbilities,
    )).toBe(0)
    expect(queueTriggeredAbilities(
      seats,
      state,
      [{
        type: 'permanent-left-battlefield',
        cardId: 'void-permanent',
        seatId: 2,
        typeLine: 'Artifact',
      }],
      getBattlefieldTriggeredAbilities,
    )).toBe(0)
    expect(state.nonlandPermanentLeftBattlefieldThisTurn).toBe(true)
    expect(queueTriggeredAbilities(
      seats,
      state,
      [{ type: 'turn-end-step-begins', seatId: 1 }],
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(hylderblade.attachedToCardId).toBe(target.id)
  })
})

