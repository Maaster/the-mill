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
  cardsInSliceTwelve,
  cardsInSliceNineteen,
  cardsInSliceTwenty,
  cardsInSliceTwentyOne,
  loadCards,
  castAndResolve,
  equipAndResolve,
  passCombatPriority,
  chooseAttachTarget,
  resolveRemaining,
  sliceElevenPowerCases,
  sliceTwelvePowerCases,
  sliceNineteenAttachmentCases,
  sliceTwentyOneAttachmentCases,
} from './support/artifact-equipment-helpers'

describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 11, part 2)', () => {
  describe('Commander artifact Equipment and attachment cohort: combat-triggered effects (slice 1)', () => {
    it('covers exactly the 30 requested local card profiles', async () => {
      const cards = await loadCards()
      expect(cardsInSliceNineteen).toHaveLength(30)
      expect(new Set(cardsInSliceNineteen).size).toBe(30)
      for (const name of cardsInSliceNineteen) {
        expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
        expect(getCardSpellDefinition(cards.get(name)), `Missing spell profile for ${name}`).toBeTruthy()
      }
    })

    it.each(sliceNineteenAttachmentCases)('$name applies its supported attached characteristics', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const target = createCreature(`slice-nineteen-${testCase.name}`, {
        ...(testCase.subtypes ? { type_line: `Creature — ${testCase.subtypes.join(' ')}` } : {}),
      })
      seats[0].battlefieldCards.push(equipment, target)
      seats[0].manaCounters = {
        white: 20,
        blue: 20,
        black: 20,
        red: 20,
        green: 20,
        colorless: 20,
      }
      const discardCard = testCase.discardCard
        ? { id: `slice-nineteen-${testCase.name}-discard`, name: 'Discard Card', ownerSeatId: 1 }
        : undefined
      if (discardCard) seats[0].handCards.push(discardCard)
      const state = createTurnState()
      equipAndResolve(
        seats,
        state,
        1,
        equipment.id,
        target.id,
        testCase.equipCostIndex,
        undefined,
        undefined,
        discardCard?.id,
      )

      const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
      for (const keyword of testCase.keywords) {
        expect(characteristics.keywords).toContain(keyword)
      }
      if (testCase.subtypes) {
        expect(characteristics.typeLine).toContain('Shaman')
      }
    })

    it('queues the attack counters from Armory of Iroas, Bone Sabres, and Greatsword of Tyr', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const attacker = createCreature('slice-nineteen-counter-attacker', { enteredTurnNumber: 0 })
      const equipment = ['Armory of Iroas', 'Bone Sabres', 'Greatsword of Tyr']
        .map((name) => ({ ...cards.get(name), id: `slice-nineteen-${name}`, ownerSeatId: 1 }))
      seats[0].battlefieldCards.push(attacker)
      seats[0].handCards.push(...equipment)
      seats[0].manaCounters = {
        white: 20,
        blue: 20,
        black: 20,
        red: 20,
        green: 20,
        colorless: 20,
      }
      const state = createTurnState()
      for (const item of equipment) {
        castAndResolve(seats, state, 1, item)
        equipAndResolve(seats, state, 1, item.id, attacker.id)
      }

      const attackState = createTurnState({ step: 'declareAttackers' })
      expect(declareAttacker(seats, attackState, 1, attacker.id, 2).ok).toBe(true)
      const passed = passCombatPriority(seats, attackState)
      expect(passed.ok).toBe(true)
      expect(passed.turnState.stack).toHaveLength(3)
      while (passed.turnState.stack.length > 0) {
        expect(resolveTopOfStack(seats, passed.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      }

      expect(deriveCardCharacteristics(attacker, [], seats, passed.turnState).power).toBe(8)
    })

    it('Dead-Iron Sledge destroys both creatures that become involved in combat', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const sledge = { ...cards.get('Dead-Iron Sledge'), ownerSeatId: 1 }
      const attacker = createCreature('slice-nineteen-sledge-attacker', { enteredTurnNumber: 0 })
      const blocker = createCreature('slice-nineteen-sledge-blocker', { ownerSeatId: 2 })
      seats[0].handCards.push(sledge)
      seats[0].battlefieldCards.push(attacker)
      seats[1].battlefieldCards.push(blocker)
      seats[0].manaCounters.colorless = 3
      const state = createTurnState()
      castAndResolve(seats, state, 1, sledge)
      equipAndResolve(seats, state, 1, sledge.id, attacker.id)
      expect(seats[0].battlefieldCards.find((card) => card.id === sledge.id)?.attachedToCardId)
        .toBe(attacker.id)

      const combatState = createTurnState({ step: 'declareBlockers' })
      combatState.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
      expect(declareBlocker(seats, combatState, 2, blocker.id, attacker.id).ok).toBe(true)
      const passed = passCombatPriority(seats, combatState)
      expect(passed.ok).toBe(true)
      expect(passed.turnState.stack).toHaveLength(1)
      const resolved = resolveTopOfStack(seats, passed.turnState, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)

      expect(seats[0].battlefieldCards.map((card) => card.id)).not.toContain(attacker.id)
      expect(seats[1].battlefieldCards.map((card) => card.id)).not.toContain(blocker.id)
    })

    it('Staff of Titania scales by Forests and creates a Forest Dryad on attack', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const staff = { ...cards.get('Staff of Titania'), ownerSeatId: 1 }
      const attacker = createCreature('slice-nineteen-staff-attacker', { enteredTurnNumber: 0 })
      seats[0].battlefieldCards.push(
        staff,
        attacker,
        { id: 'slice-nineteen-forest', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1 },
      )
      seats[0].manaCounters.colorless = 3
      equipAndResolve(seats, createTurnState(), 1, staff.id, attacker.id)
      expect(deriveCardCharacteristics(attacker, [], seats).power).toBe(3)

      const attackState = createTurnState({ step: 'declareAttackers' })
      expect(declareAttacker(seats, attackState, 1, attacker.id, 2).ok).toBe(true)
      const passed = passCombatPriority(seats, attackState)
      expect(passed.turnState.stack).toHaveLength(1)
      const resolved = resolveTopOfStack(seats, passed.turnState, getBattlefieldTriggeredAbilities)
      expect(resolved.ok).toBe(true)
      expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
        name: 'Forest Dryad',
        type_line: 'Land Creature — Forest Dryad',
        power: 1,
        toughness: 1,
      }))
    })

    it('Lost Jitte gains a charge counter when the equipped creature deals combat damage', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const jitte = { ...cards.get('Lost Jitte'), ownerSeatId: 1 }
      const attacker = createCreature('slice-nineteen-jitte-attacker', { enteredTurnNumber: 0 })
      seats[0].battlefieldCards.push(jitte, attacker)
      seats[0].manaCounters.colorless = 1
      equipAndResolve(seats, createTurnState(), 1, jitte.id, attacker.id)

      const damageState = createTurnState({ step: 'combatDamage' })
      damageState.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
      expect(resolveCombatDamage(seats, damageState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(resolveTopOfStack(seats, damageState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].battlefieldCards.find((card) => card.id === jitte.id)?.chargeCounters).toBe(1)
    })

    it.each([
      { name: 'Conformer Shuriken', targetOverrides: {} },
      {
        name: 'Heart-Piercer Bow',
        targetOverrides: { toughness: '1' },
      },
    ])('$name resolves its supported attack trigger', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const attacker = createCreature(`slice-nineteen-${testCase.name}-attacker`, {
        enteredTurnNumber: 0,
      })
      const target = createCreature(`slice-nineteen-${testCase.name}-target`, {
        ownerSeatId: 2,
        ...(testCase.name === 'Conformer Shuriken' ? { power: '4' } : {}),
        ...testCase.targetOverrides,
      })
      seats[0].battlefieldCards.push(equipment, attacker)
      seats[1].battlefieldCards.push(target)
      seats[0].manaCounters.colorless = 5
      const state = createTurnState()
      equipAndResolve(seats, state, 1, equipment.id, attacker.id)

      const attackState = createTurnState({ step: 'declareAttackers' })
      expect(declareAttacker(seats, attackState, 1, attacker.id, 2).ok).toBe(true)
      const passed = passCombatPriority(seats, attackState)
      expect(passed.turnState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
      expect(resolvePendingKeywordChoice(seats, passed.turnState, 1, { value: target.id }).ok).toBe(true)
      expect(resolveTopOfStack(seats, passed.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      if (testCase.name === 'Conformer Shuriken') {
        expect(target.rotation).toBe(90)
        expect(deriveCardCharacteristics(attacker, [], seats, passed.turnState).power).toBe(4)
      } else {
        expect(seats[1].graveyardCards.map((card) => card.id)).toContain(target.id)
      }
    })

    it('Andúril doubles its team counters with the city blessing', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      seats[0].hasCityBlessing = true
      const anduril = { ...cards.get('Andúril, Narsil Reforged'), ownerSeatId: 1 }
      const attacker = createCreature('slice-nineteen-anduril-attacker', { enteredTurnNumber: 0 })
      const otherCreature = createCreature('slice-nineteen-anduril-other')
      seats[0].battlefieldCards.push(attacker, otherCreature)
      seats[0].handCards.push(anduril)
      seats[0].manaCounters.colorless = 10
      const state = createTurnState()
      castAndResolve(seats, state, 1, anduril)
      equipAndResolve(seats, state, 1, anduril.id, attacker.id)

      const attackState = createTurnState({ step: 'declareAttackers' })
      expect(declareAttacker(seats, attackState, 1, attacker.id, 2).ok).toBe(true)
      const passed = passCombatPriority(seats, attackState)
      expect(passed.turnState.stack).toHaveLength(1)
      expect(resolveTopOfStack(seats, passed.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(attacker.plusOneCounters).toBe(2)
      expect(otherCreature.plusOneCounters).toBe(2)
    })

    it("Explorer's Scope can put the revealed top land onto the battlefield tapped", async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const scope = { ...cards.get("Explorer's Scope"), ownerSeatId: 1 }
      const attacker = createCreature('slice-nineteen-scope-attacker', { enteredTurnNumber: 0 })
      const forest: any = {
        id: 'slice-nineteen-scope-forest', name: 'Forest', ownerSeatId: 1,
        type_line: 'Basic Land — Forest', cmc: 0, colors: [],
      }
      seats[0].battlefieldCards.push(attacker)
      seats[0].handCards.push(scope)
      seats[0].mainDeck.push(forest)
      seats[0].manaCounters.colorless = 5
      const state = createTurnState()
      castAndResolve(seats, state, 1, scope)
      equipAndResolve(seats, state, 1, scope.id, attacker.id)

      const attackState = createTurnState({ step: 'declareAttackers' })
      expect(declareAttacker(seats, attackState, 1, attacker.id, 2).ok).toBe(true)
      const passed = passCombatPriority(seats, attackState)
      expect(passed.turnState.stack).toHaveLength(1)
      const look = resolveTopOfStack(seats, passed.turnState, getBattlefieldTriggeredAbilities)
      expect(look.pendingKeywordChoice).toBe(true)
      expect(passed.turnState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
      expect(resolvePendingKeywordChoice(seats, passed.turnState, 1, {
        value: 'battlefieldTapped',
      }).ok).toBe(true)
      expect(passed.turnState.stack).toHaveLength(0)
      expect(seats[0].mainDeck).not.toContain(forest)
      expect(seats[0].battlefieldCards).toContain(forest)
      expect(forest.rotation).toBe(90)
    })

    it('Pact Weapon reveals its draw and exchanges life for the revealed mana value', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const weapon = { ...cards.get('Pact Weapon'), ownerSeatId: 1 }
      const attacker = createCreature('slice-nineteen-pact-attacker', { enteredTurnNumber: 0 })
      const revealed = { id: 'slice-nineteen-pact-draw', name: 'Hill Giant', cmc: 3, type_line: 'Creature — Giant' }
      const discard = { id: 'slice-nineteen-pact-discard', name: 'Plains', type_line: 'Basic Land — Plains' }
      seats[0].battlefieldCards.push(weapon, attacker)
      seats[0].handCards.push(discard)
      seats[0].mainDeck.push(revealed)
      equipAndResolve(seats, createTurnState(), 1, weapon.id, attacker.id,
        undefined, undefined, undefined, discard.id)
      expect(getCardRuleDefinition(weapon)?.triggeredAbilities).toHaveLength(1)
      expect(seats[0].battlefieldCards.find((card) => card.id === weapon.id)?.attachedToCardId).toBe(attacker.id)

      const state = createTurnState()
      const attackEvent = { type: 'creature-attacks', cardId: attacker.id, seatId: 1, defenderSeatId: 2 }
      const definitions = flatBattlefieldTriggers(seats, [attackEvent], state)
      const pactTrigger = definitions.find((ability) => ability.sourceCardId === weapon.id)
      expect(pactTrigger?.eventType).toBe('creature-attacks')
      expect(isValidRuleInstruction(pactTrigger.instructions[0]), JSON.stringify(pactTrigger.instructions[0])).toBe(true)
      expect(queueTriggeredAbilities(seats, state, [attackEvent], getBattlefieldTriggeredAbilities)).toBe(1)
      const resolved = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(seats[0].handCards.map((card) => card.id)).toContain(revealed.id)
      expect(seats[0].lifeTotal).toBe(37)
      expect(resolved.turnState.continuousEffects.filter((effect) => effect.targetCardId === attacker.id))
        .toEqual(expect.arrayContaining([expect.objectContaining({
          operation: { type: 'modifyPowerToughness', power: 3, toughness: 3 },
        })]))
      expect(resolved.events?.some((event) => event.type === 'card-revealed' && event.cardId === revealed.id)).toBe(true)
    })

  })

  describe('Commander artifact Equipment and attachment cohort: combat-triggered effects (slice 2)', () => {
    it('covers exactly the three requested local card profiles', async () => {
      const cards = await loadCards()
      expect(cardsInSliceTwenty).toHaveLength(3)
      expect(new Set(cardsInSliceTwenty).size).toBe(3)
      for (const name of cardsInSliceTwenty) {
        expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
        expect(getCardSpellDefinition(cards.get(name)), `Missing spell profile for ${name}`).toBeTruthy()
      }
    })

    it.each([
      {
        name: 'The Key to the Vault',
        manaCounters: { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 2 },
      },
      {
        name: 'Worldslayer',
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 },
      },
    ])('$name has its supported Equip cost', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const target = createCreature(`slice-twenty-${testCase.name}`)
      seats[0].battlefieldCards.push(equipment, target)
      seats[0].manaCounters = testCase.manaCounters
      equipAndResolve(seats, createTurnState(), 1, equipment.id, target.id)
      expect(seats[0].battlefieldCards.find((card) => card.id === equipment.id)?.attachedToCardId)
        .toBe(target.id)
      expect(seats[0].manaCounters).toEqual({
        white: 0,
        blue: 0,
        black: 0,
        red: 0,
        green: 0,
        colorless: 0,
      })
    })

    it('The Aetherspark gains loyalty equal to attached-creature combat damage during its controller turn', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const aetherspark = {
        ...cards.get('The Aetherspark'),
        ownerSeatId: 1,
        numberCounter: 4,
      }
      const attacker = createCreature('slice-twenty-aetherspark-attacker', { enteredTurnNumber: 0 })
      aetherspark.attachedToCardId = attacker.id
      seats[0].battlefieldCards.push(aetherspark, attacker)

      const damageState = createTurnState({ step: 'combatDamage' })
      damageState.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
      expect(resolveCombatDamage(seats, damageState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(damageState.stack).toHaveLength(1)
      expect(resolveTopOfStack(seats, damageState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].battlefieldCards.find((card) => card.id === aetherspark.id)?.numberCounter)
        .toBe(6)
    })

    it('The Aetherspark loyalty abilities pay counters and share the once-per-turn restriction', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const spark = { ...cards.get('The Aetherspark'), ownerSeatId: 1, numberCounter: 4 }
      const creature = createCreature('slice-twenty-aetherspark-loyalty-target')
      seats[0].battlefieldCards.push(spark, creature)
      const state = createTurnState({ step: 'precombatMain' })
      const plus = activateLandAbility(seats, state, 1, spark.id, 0, creature.id)
      expect(plus.ok, plus.error).toBe(true)
      expect(spark.numberCounter).toBe(5)
      const abilityResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(abilityResolution.ok).toBe(true)
      expect(spark.attachedToCardId).toBe(creature.id)
      expect(activateLandAbility(seats, state, 1, spark.id, 1).ok).toBe(false)
      const opponent = createCreature('slice-twenty-aetherspark-opponent', { ownerSeatId: 2, enteredTurnNumber: 0 })
      seats[1].battlefieldCards.push(opponent)
      const attackState = createTurnState({ step: 'declareAttackers', activeSeatId: 2 })
      expect(declareAttacker(seats, attackState, 2, opponent.id, 1, undefined, undefined, spark.id).ok)
        .toBe(false)

      const drawCard = { id: 'slice-twenty-aetherspark-draw-1', name: 'Plains', type_line: 'Basic Land — Plains' }
      seats[0].mainDeck.push(drawCard, { ...drawCard, id: 'slice-twenty-aetherspark-draw-2' })
      const drawState = createTurnState({ turnNumber: 2, step: 'precombatMain' })
      const minusFive = activateLandAbility(seats, drawState, 1, spark.id, 1)
      expect(minusFive.ok, minusFive.error).toBe(true)
      expect(spark.numberCounter).toBe(0)
      expect(resolveTopOfStack(seats, drawState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].handCards).toHaveLength(2)

      const manaSpark = { ...cards.get('The Aetherspark'), id: 'slice-twenty-aetherspark-mana', ownerSeatId: 1, numberCounter: 10 }
      seats[0].battlefieldCards.push(manaSpark)
      const manaState = createTurnState({ turnNumber: 3, step: 'precombatMain' })
      const minusTen = activateLandAbility(
        seats, manaState, 1, manaSpark.id, 2,
        undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, 'red',
      )
      expect(minusTen.ok, minusTen.error).toBe(true)
      expect(manaSpark.numberCounter).toBe(0)
      expect(resolveTopOfStack(seats, manaState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].manaCounters.red).toBe(10)
    })

    it('The Key to the Vault exiles a selected nonland card for free and randomizes the rest to bottom', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const key = { ...cards.get('The Key to the Vault'), ownerSeatId: 1 }
      const attacker = createCreature('slice-twenty-key-attacker', { enteredTurnNumber: 0 })
      key.attachedToCardId = attacker.id
      seats[0].battlefieldCards.push(key, attacker)
      const spell = { ...cards.get('The Aetherspark'), id: 'slice-twenty-key-spell', ownerSeatId: 1 }
      const land = { id: 'slice-twenty-key-land', name: 'Forest', type_line: 'Basic Land — Forest', cmc: 0 }
      const creatureCard = { id: 'slice-twenty-key-creature', name: 'Grizzly Bears', type_line: 'Creature — Bear', mana_cost: '{1}{G}', cmc: 2 }
      seats[0].mainDeck.push(land, spell, creatureCard)
      const state = createTurnState({ step: 'combatDamage' })
      state.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
      expect(resolveCombatDamage(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
      expect(state.pendingKeywordChoice?.decision?.options.map((card) => card.id)).toContain(creatureCard.id)
      expect(state.pendingKeywordChoice?.decision?.options.map((card) => card.id)).toContain(spell.id)
      const choice = resolvePendingKeywordChoice(seats, state, 1, { value: spell.id })
      expect(choice.ok, choice.error).toBe(true)
      expect(seats[0].exileCards).toContain(spell)
      expect(seats[0].deckCount).toBe(seats[0].mainDeck.length)
      expect(seats[0].exileCount).toBe(seats[0].exileCards.length)
      // It is cast as the ability resolves (608.2g), not later in the turn.
      expect(state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1,
        decision: { type: 'castOffer', options: [expect.objectContaining({ id: spell.id })] } })
      expect(seats[0].mainDeck).toHaveLength(2)
      expect(seats[0].mainDeck.map((card) => card.id)).toContain(land.id)
      const freeCast = castSpell(
        seats,
        state,
        1,
        spell.id,
        getCardSpellDefinition(spell),
        {},
        [],
        { sourceZone: 'effect' },
      )
      expect(freeCast.ok, freeCast.error).toBe(true)
      expect(seats[0].manaCounters.colorless).toBe(0)
      expect(seats[0].exileCards.some((card) => card.id === spell.id)).toBe(false)
    })

    it('Worldslayer destroys all other permanents when the equipped creature deals combat damage to a player', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const worldslayer = { ...cards.get('Worldslayer'), ownerSeatId: 1 }
      const attacker = createCreature('slice-twenty-worldslayer-attacker', { enteredTurnNumber: 0 })
      const opposingCreature = createCreature('slice-twenty-worldslayer-victim', { ownerSeatId: 2 })
      seats[0].handCards.push(worldslayer)
      seats[0].battlefieldCards.push(attacker, {
        id: 'slice-twenty-worldslayer-land',
        name: 'Forest',
        type_line: 'Basic Land — Forest',
        ownerSeatId: 1,
      })
      seats[1].battlefieldCards.push(opposingCreature)
      seats[0].manaCounters.colorless = 10
      const state = createTurnState()
      castAndResolve(seats, state, 1, worldslayer)
      equipAndResolve(seats, state, 1, worldslayer.id, attacker.id)

      const damageState = createTurnState({ step: 'combatDamage' })
      damageState.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
      expect(resolveCombatDamage(seats, damageState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(damageState.stack).toHaveLength(1)
      expect(resolveTopOfStack(seats, damageState, getBattlefieldTriggeredAbilities).ok).toBe(true)

      expect(seats[0].battlefieldCards.map((card) => card.id)).toEqual([worldslayer.id])
      expect(seats[1].battlefieldCards).toHaveLength(0)
    })
  })

  describe('Commander artifact Equipment and attachment cohort: life effects (slice 1)', () => {
    it('covers exactly the 17 requested local card profiles', async () => {
      const cards = await loadCards()
      expect(cardsInSliceTwentyOne).toHaveLength(17)
      expect(new Set(cardsInSliceTwentyOne).size).toBe(17)
      for (const name of cardsInSliceTwentyOne) {
        expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
        expect(getCardSpellDefinition(cards.get(name)), `Missing spell profile for ${name}`).toBeTruthy()
      }
    })

    it.each(sliceTwentyOneAttachmentCases)('$name attaches and grants its supported characteristics', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const target = createCreature(`slice-twenty-one-${testCase.name}`)
      seats[0].battlefieldCards.push(equipment, target)
      seats[0].manaCounters = {
        white: 20,
        blue: 20,
        black: 20,
        red: 20,
        green: 20,
        colorless: 20,
      }
      const state = createTurnState()
      equipAndResolve(seats, state, 1, equipment.id, target.id)
      expect(seats[0].battlefieldCards.find((card) => card.id === equipment.id)?.attachedToCardId)
        .toBe(target.id)
      for (const keyword of testCase.keywords) {
        expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
          .toContain(keyword)
      }
    })

    it('Chainsaw deals its entry damage to an optional creature target', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const chainsaw = { ...cards.get('Chainsaw'), ownerSeatId: 1 }
      const target = createCreature('slice-twenty-one-chainsaw-entry-target', {
        ownerSeatId: 2,
        toughness: '3',
      })
      seats[0].battlefieldCards.push(chainsaw)
      seats[1].battlefieldCards.push(target)
      const state = createTurnState()

      expect(queueTriggeredAbilities(seats, state, [{
        type: 'permanent-entered',
        cardId: chainsaw.id,
        seatId: 1,
        scryfallUri: 'local:Chainsaw',
      }], getBattlefieldTriggeredAbilities)).toBe(1)
      expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[1].graveyardCards.map((card) => card.id)).toContain(target.id)
    })

    it('Chainsaw scales with rev counters and gains one when a creature dies', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const chainsaw = { ...cards.get('Chainsaw'), ownerSeatId: 1, revCounters: 2 }
      const equipped = createCreature('slice-twenty-one-chainsaw-equipped')
      const deadCreature = createCreature('slice-twenty-one-chainsaw-dead')
      seats[0].battlefieldCards.push(chainsaw, equipped)
      seats[0].manaCounters.red = 1
      seats[0].manaCounters.colorless = 4
      const state = createTurnState()
      equipAndResolve(seats, state, 1, chainsaw.id, equipped.id)
      expect(deriveCardCharacteristics(equipped, state.continuousEffects, seats, state).power)
        .toBe(4)

      expect(queueTriggeredAbilities(seats, state, [{
        type: 'creature-died',
        cardId: deadCreature.id,
        seatId: 1,
      }], getBattlefieldTriggeredAbilities)).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].battlefieldCards.find((card) => card.id === chainsaw.id)?.revCounters).toBe(3)
    })

    it("Trailblazer's Torch gives its controller the initiative when it enters", async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const torch = { ...cards.get("Trailblazer's Torch"), ownerSeatId: 1 }
      seats[0].handCards.push(torch)
      seats[0].manaCounters.colorless = 4
      const state = createTurnState()

      castAndResolve(seats, state, 1, torch)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.initiativeSeatId).toBe(1)
    })

    it('Arc Spitter can target only a creature blocking the equipped creature', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const spitter = { ...cards.get('Arc Spitter'), ownerSeatId: 1 }
      const host = createCreature('issue158-spitter-host')
      const blocker = createCreature('issue158-spitter-blocker', { ownerSeatId: 2, toughness: '4' })
      seats[0].battlefieldCards.push(spitter, host)
      seats[1].battlefieldCards.push(blocker)
      seats[0].manaCounters.colorless = 2
      const state = createTurnState()
      equipAndResolve(seats, state, 1, spitter.id, host.id)
      state.step = 'declareBlockers'
      state.attackers = [{ cardId: host.id, defenderSeatId: 2 }]
      state.blockers = [{ cardId: blocker.id, attackerId: host.id }]
      const ability = getCardActivatedAbilityDefinition(host, seats)?.activatedAbilities?.[0]
      expect(ability).toMatchObject({
        kind: 'ruleSequence',
        targetMustBeBlocking: true,
        targetMustBlockSourceCreature: true,
        instructions: [expect.objectContaining({
          type: 'effectProgram',
          amount: 1,
          program: expect.arrayContaining([expect.objectContaining({ op: 'dealDamage' })]),
        })],
      })
      const activation = activateLandAbility(seats, state, 1, host.id, 0, blocker.id)
      expect(activation.ok, activation.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[1].battlefieldCards.find((card) => card.id === blocker.id)?.damageMarked).toBe(1)
    })

    it('Blinding Powder unattaches to prevent combat damage to its creature for the turn', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const powder = { ...cards.get('Blinding Powder'), ownerSeatId: 1 }
      const host = createCreature('issue158-powder-host')
      seats[0].battlefieldCards.push(powder, host)
      seats[0].manaCounters.colorless = 2
      const state = createTurnState()
      equipAndResolve(seats, state, 1, powder.id, host.id)
      const activation = activateLandAbility(seats, state, 1, host.id, 0)
      expect(activation.ok, activation.error).toBe(true)
      expect(powder.attachedToCardId).toBeUndefined()
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.replacementEffects, JSON.stringify(state.replacementEffects)).toHaveLength(1)
      expect(applyReplacementEffects(seats, state, { type: 'damage', sourceCardId: 'attacker',
        targetCardId: host.id, amount: 5, combatDamage: true }).event.amount).toBe(0)
      expect(applyReplacementEffects(seats, state, { type: 'damage', sourceCardId: 'attacker',
        targetCardId: host.id, amount: 2, combatDamage: false }).event.amount).toBe(2)
    })

    it('grants the tap damage abilities from Heavy Arbalest, Pathway Arrows, and Longbow', async () => {
      const cards = await loadCards()
      for (const [name, mana, damage] of [
        ['Heavy Arbalest', 0, 2], ['Pathway Arrows', 2, 1], ['Viridian Longbow', 0, 1],
      ] as const) {
        const seats = createSeats()
        const equipment = { ...cards.get(name), ownerSeatId: 1 }
        const host = createCreature(`issue158-${name}-host`, { enteredTurnNumber: 0 })
        const target = createCreature(`issue158-${name}-target`, { ownerSeatId: 2, toughness: '5', colors: [] })
        seats[0].battlefieldCards.push(equipment, host)
        seats[1].battlefieldCards.push(target)
        seats[0].manaCounters.colorless = 10
        const state = createTurnState()
        equipAndResolve(seats, state, 1, equipment.id, host.id)
        const ability = getCardActivatedAbilityDefinition(host, seats)?.activatedAbilities?.[0]
        expect(ability).toMatchObject({
          kind: 'ruleSequence',
          tapCost: true,
          instructions: [expect.objectContaining({
            type: 'effectProgram',
            amount: damage,
            program: expect.arrayContaining([expect.objectContaining({ op: 'dealDamage' })]),
          })],
        })
        if (name === 'Pathway Arrows') {
          expect(ability?.instructions?.[0]?.tapTargetIfColorlessIfDamaged).toBe(true)
        }
        const activation = activateLandAbility(seats, state, 1, host.id, 0, target.id)
        expect(activation.ok, activation.error).toBe(true)
        expect(host.rotation).toBe(90)
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
        expect(seats[1].battlefieldCards.find((card) => card.id === target.id)?.damageMarked)
          .toBe(damage)
        if (name === 'Heavy Arbalest') {
          expect(deriveCardCharacteristics(host, state.continuousEffects, seats, state).doesNotUntap)
            .toBe(true)
        }
        if (name === 'Pathway Arrows') {
          expect(target.rotation).toBe(90)
        }
      }
    })

    it('replaces damage through Kabuto, Panther Habit, Pariah Shield, and Inquisitor Flail', async () => {
      const cards = await loadCards()
      const run = async (name: string) => {
        const seats = createSeats()
        const equipment = { ...cards.get(name), ownerSeatId: 1 }
        const host = createCreature(`issue158-${name}-host`, { toughness: '20' })
        seats[0].battlefieldCards.push(equipment, host)
        seats[0].manaCounters.colorless = 8
        const state = createTurnState()
        equipAndResolve(seats, state, 1, equipment.id, host.id)
        return { seats, state, host }
      }
      const kabuto = await run("General's Kabuto")
      expect(applyReplacementEffects(kabuto.seats, kabuto.state, { type: 'damage',
        sourceCardId: 'enemy', targetCardId: kabuto.host.id, amount: 4, combatDamage: true })
        .event.amount).toBe(0)
      const panther = await run('Panther Habit')
      expect(applyReplacementEffects(panther.seats, panther.state, { type: 'damage',
        sourceCardId: 'enemy', targetCardId: panther.host.id, amount: 3 })
        .event.amount).toBe(0)
      expect(panther.host.plusOneCounters).toBe(3)
      const pariah = await run("Pariah's Shield")
      const redirected = applyReplacementEffects(pariah.seats, pariah.state, { type: 'damage',
        sourceCardId: 'enemy', targetSeatId: 1, amount: 3 })
      expect(redirected.event.targetCardId).toBe(pariah.host.id)
      expect(redirected.event.targetSeatId).toBeUndefined()
      const flail = await run("Inquisitor's Flail")
      expect(applyReplacementEffects(flail.seats, flail.state, { type: 'damage',
        sourceCardId: flail.host.id, targetSeatId: 2, amount: 3, combatDamage: true })
        .event.amount).toBe(6)
      expect(applyReplacementEffects(flail.seats, flail.state, { type: 'damage',
        sourceCardId: 'enemy', targetCardId: flail.host.id, amount: 2, combatDamage: true })
        .event.amount).toBe(4)
    })

    it("Ninja's Kunai sacrifices itself, Razor Boomerang returns, and Shuriken transfers control", async () => {
      const cards = await loadCards()
      const setup = async (name: string): Promise<any> => {
        const seats = createSeats()
        const equipment = { ...cards.get(name), ownerSeatId: 1 }
        const host = createCreature(`issue158-${name}-host`, { enteredTurnNumber: 0 })
        const target = createCreature(`issue158-${name}-target`, { ownerSeatId: 2, toughness: '8' })
        seats[0].battlefieldCards.push(equipment, host)
        seats[1].battlefieldCards.push(target)
        seats[0].manaCounters.colorless = 10
        const state = createTurnState()
        equipAndResolve(seats, state, 1, equipment.id, host.id)
        return { seats, state, equipment, host, target }
      }
      const kunai = await setup("Ninja's Kunai")
      const kunaiActivation = activateLandAbility(kunai.seats, kunai.state, 1, kunai.host.id, 0,
        kunai.target.id)
      expect(kunaiActivation.ok, kunaiActivation.error).toBe(true)
      expect(kunai.seats[0].graveyardCards.map((card) => card.id)).toContain(kunai.equipment.id)
      expect(resolveTopOfStack(kunai.seats, kunai.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(kunai.seats[1].battlefieldCards.find((card) => card.id === kunai.target.id)?.damageMarked)
        .toBe(3)
      const boomerang = await setup('Razor Boomerang')
      expect(activateLandAbility(boomerang.seats, boomerang.state, 1, boomerang.host.id, 0,
        boomerang.target.id).ok).toBe(true)
      expect(resolveTopOfStack(boomerang.seats, boomerang.state, getBattlefieldTriggeredAbilities).ok)
        .toBe(true)
      expect(boomerang.seats[0].handCards.map((card) => card.id)).toContain(boomerang.equipment.id)
      const shuriken = await setup('Shuriken')
      expect(activateLandAbility(shuriken.seats, shuriken.state, 1, shuriken.host.id, 0,
        shuriken.target.id).ok).toBe(true)
      expect(resolveTopOfStack(shuriken.seats, shuriken.state, getBattlefieldTriggeredAbilities).ok)
        .toBe(true)
      expect(shuriken.seats[1].battlefieldCards.map((card) => card.id)).toContain(shuriken.equipment.id)
    })

    it("Sorcerer's Wand and Wolfhunter's Quiver apply their target and damage restrictions", async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const wand = { ...cards.get("Sorcerer's Wand"), ownerSeatId: 1 }
      const quiver = { ...cards.get("Wolfhunter's Quiver"), ownerSeatId: 1 }
      const wizard = createCreature('issue158-wizard', { type_line: 'Creature — Human Wizard' })
      const werewolf = createCreature('issue158-werewolf', { ownerSeatId: 2,
        type_line: 'Creature — Werewolf', toughness: '8' })
      seats[0].battlefieldCards.push(wand, quiver, wizard)
      seats[1].battlefieldCards.push(werewolf)
      seats[0].manaCounters.colorless = 12
      const state = createTurnState()
      equipAndResolve(seats, state, 1, wand.id, wizard.id)
      equipAndResolve(seats, state, 1, quiver.id, wizard.id)
      const wandAbility = getCardActivatedAbilityDefinition(wizard, seats)?.activatedAbilities?.[0]
      expect(wandAbility).toMatchObject({
        kind: 'ruleSequence',
        instructions: [expect.objectContaining({
          type: 'effectProgram',
          program: [expect.objectContaining({
            op: 'dealDamage',
            amount: expect.objectContaining({
              if: expect.objectContaining({ match: { creatureType: 'Wizard' } }),
              then: 2,
              else: 1,
            }),
          })],
        })],
      })
      const wandActivation = activateLandAbility(seats, state, 1, wizard.id, 0, undefined, undefined, 2)
      expect(wandActivation.ok, wandActivation.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[1].lifeTotal).toBe(38)
      wizard.rotation = 0
      const quiverAbilities = getCardActivatedAbilityDefinition(wizard, seats)?.activatedAbilities ?? []
      const werewolfAbilityIndex = quiverAbilities.findIndex((ability) => ability.targetSubtype === 'Werewolf')
      expect(werewolfAbilityIndex).toBeGreaterThanOrEqual(0)
      expect(activateLandAbility(seats, state, 1, wizard.id, werewolfAbilityIndex, werewolf.id).ok)
        .toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[1].battlefieldCards.find((card) => card.id === werewolf.id)?.damageMarked).toBe(3)
    })

    it('Thornbite Staff grants damage and death untap abilities and attaches on a Shaman entry', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const staff = { ...cards.get('Thornbite Staff'), ownerSeatId: 1 }
      const host = createCreature('issue158-staff-host', { rotation: 90 })
      const shaman = createCreature('issue158-staff-shaman', { type_line: 'Creature — Shaman' })
      const dead = createCreature('issue158-staff-dead')
      const target = createCreature('issue158-staff-damage-target', { ownerSeatId: 2 })
      seats[0].battlefieldCards.push(staff, host, shaman)
      seats[1].battlefieldCards.push(target)
      seats[0].manaCounters.colorless = 8
      const state = createTurnState()
      equipAndResolve(seats, state, 1, staff.id, host.id)
      host.rotation = 0
      const activation = activateLandAbility(seats, state, 1, host.id, 0, target.id)
      expect(activation.ok, activation.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      host.rotation = 90
      expect(queueTriggeredAbilities(seats, state, [{ type: 'creature-died', cardId: dead.id, seatId: 1 }],
        getBattlefieldTriggeredAbilities)).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(host.rotation).toBe(0)
      expect(queueTriggeredAbilities(seats, state, [{ type: 'permanent-entered', cardId: shaman.id,
        seatId: 1, typeLine: shaman.type_line }], getBattlefieldTriggeredAbilities)).toBe(1)
      expect(state.stack?.at(-1)?.sourceCardId).toBe(staff.id)
      const attachResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(attachResolution.ok).toBe(true)
      expect(chooseAttachTarget(seats, state, shaman.id)).toBe(true)
      expect(resolveRemaining(seats, state)).toBe(true)
      expect(staff.attachedToCardId).toBe(shaman.id)
    })

    it("Trailblazer's Torch damages every blocker, and Chainsaw groups simultaneous deaths", async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const torch = { ...cards.get("Trailblazer's Torch"), ownerSeatId: 1 }
      const host = createCreature('issue158-torch-host')
      const blockerA = createCreature('issue158-torch-a', { ownerSeatId: 2, toughness: '8' })
      const blockerB = createCreature('issue158-torch-b', { ownerSeatId: 2, toughness: '8' })
      seats[0].battlefieldCards.push(torch, host)
      seats[1].battlefieldCards.push(blockerA, blockerB)
      seats[0].manaCounters.colorless = 5
      const state = createTurnState()
      equipAndResolve(seats, state, 1, torch.id, host.id)
      expect(queueTriggeredAbilities(seats, state, [{ type: 'creature-becomes-blocked', cardId: host.id,
        seatId: 1, blockerCardIds: [blockerA.id, blockerB.id] }], getBattlefieldTriggeredAbilities)).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(blockerA.damageMarked).toBe(2)
      expect(blockerB.damageMarked).toBe(2)
      const chainsaw = { ...cards.get('Chainsaw'), ownerSeatId: 1 }
      seats[0].battlefieldCards.push(chainsaw)
      expect(queueTriggeredAbilities(seats, state, [
        { type: 'creature-died', cardId: 'issue158-dead-a', seatId: 1 },
        { type: 'creature-died', cardId: 'issue158-dead-b', seatId: 2 },
      ], getBattlefieldTriggeredAbilities)).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(chainsaw.revCounters).toBe(1)
    })

    it("Mage Slayer deals the attacker's power to the player or planeswalker it attacks", async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const slayer = { ...cards.get('Mage Slayer'), ownerSeatId: 1 }
      const host = createCreature('mage-slayer-host', { power: '3' })
      const walker = { id: 'mage-slayer-walker', name: 'Walker', ownerSeatId: 2,
        type_line: 'Legendary Planeswalker — Test', numberCounter: 5, keywords: [] }
      seats[0].battlefieldCards.push(slayer, host)
      seats[1].battlefieldCards.push(walker)
      seats[0].manaCounters.colorless = 3
      const state = createTurnState()
      equipAndResolve(seats, state, 1, slayer.id, host.id)
      const life = seats[1].lifeTotal
      expect(queueTriggeredAbilities(seats, state, [{ type: 'creature-attacks', cardId: host.id, seatId: 1,
        defenderSeatId: 2, targetSeatId: 2 }], getBattlefieldTriggeredAbilities)).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[1].lifeTotal).toBe(life - 3)
      expect(queueTriggeredAbilities(seats, state, [{ type: 'creature-attacks', cardId: host.id, seatId: 1,
        defenderSeatId: 2, targetCardId: walker.id }], getBattlefieldTriggeredAbilities)).toBe(1)
      const pwResult = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities); expect(pwResult.ok, pwResult.error).toBe(true)
      expect(seats[1].lifeTotal).toBe(life - 3)
      expect(walker.numberCounter).toBe(2)
    })
  })

  describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 12)', () => {
    it('covers exactly the 30 requested local card profiles', async () => {
      const cards = await loadCards()
      expect(cardsInSliceTwelve).toHaveLength(30)
      expect(new Set(cardsInSliceTwelve).size).toBe(30)
      for (const name of cardsInSliceTwelve) {
        expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
        expect(getCardSpellDefinition(cards.get(name)), `Missing spell profile for ${name}`).toBeTruthy()
      }
    })

    it.each(sliceTwelvePowerCases)('$name applies its slice-twelve P/T profile', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const target = createCreature(`slice-twelve-${testCase.name}`, {
        ...(testCase.setup === 'knight' ? { type_line: 'Creature — Human Knight' } : {}),
        ...(testCase.setup === 'shared-types' ? { type_line: 'Creature — Elf Warrior' } : {}),
      })
      if (testCase.setup === 'shared-types') {
        seats[0].battlefieldCards.push(
          createCreature('slice-twelve-shared-elf', { type_line: 'Creature — Elf' }),
          createCreature('slice-twelve-shared-warrior', { type_line: 'Creature — Warrior' }),
          createCreature('slice-twelve-shared-elf-warrior', { type_line: 'Creature — Elf Warrior' }),
          createCreature('slice-twelve-unshared-human', { type_line: 'Creature — Human' }),
        )
      }
      seats[0].battlefieldCards.push(equipment, target)
      seats[0].manaCounters = {
        white: 20,
        blue: 20,
        black: 20,
        red: 20,
        green: 20,
        colorless: 20,
      }
      const state = createTurnState()
      equipAndResolve(seats, state, 1, equipment.id, target.id, testCase.equipCostIndex)

      expect(equipment.attachedToCardId).toBe(target.id)
      const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
      expect(characteristics.power).toBe(testCase.power)
      expect(characteristics.toughness).toBe(testCase.toughness)
      for (const keyword of testCase.keywords ?? []) {
        expect(characteristics.keywords).toContain(keyword)
      }
      if (testCase.allCreatureTypes) {
        expect(hasCreatureSubtype(target, 'Eldrazi', characteristics)).toBe(true)
      }
      if (testCase.livingWeapon) expect(getCardSpellDefinition(equipment)?.livingWeapon).toBeDefined()
    })

    it('requires a Knight for Steelclaw Lance’s reduced Equip cost', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const lance = { ...cards.get('Steelclaw Lance'), ownerSeatId: 1 }
      const target = createCreature('slice-twelve-non-knight')
      seats[0].battlefieldCards.push(lance, target)
      seats[0].manaCounters.colorless = 3
      const state = createTurnState()

      const reducedCost = activateKeywordAbility(
        seats, state, 1, lance.id, 'equip', target.id, undefined, undefined, undefined,
        undefined, undefined, undefined, 0,
      )
      expect(reducedCost.ok).toBe(false)
      equipAndResolve(seats, state, 1, lance.id, target.id, 1)
      expect(lance.attachedToCardId).toBe(target.id)
    })
  })

  it.each(sliceElevenPowerCases)('$name applies its slice-eleven P/T profile', async (testCase) => {
    const cards = await loadCards()
    const seats = createSeats()
    const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
    const target = createCreature(`slice-eleven-${testCase.name}`, {
      ...(testCase.setup === 'human' ? { type_line: 'Creature — Human' } : {}),
    })
    if (testCase.setup === 'charge-counters') equipment.chargeCounters = 3
    seats[0].battlefieldCards.push(target)
    seats[0].manaCounters = {
      white: 20,
      blue: 20,
      black: 20,
      red: 20,
      green: 20,
      colorless: 20,
    }
    const state = createTurnState()
    let battlefieldEquipment: any | undefined
    if (testCase.setup === 'entry-attach') {
      seats[0].handCards.push(equipment)
      castAndResolve(seats, state, 1, equipment)
      expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      battlefieldEquipment = seats[0].battlefieldCards.find((card) => card.id === equipment.id)
    } else {
      seats[0].battlefieldCards.push(equipment)
      equipAndResolve(seats, state, 1, equipment.id, target.id)
      battlefieldEquipment = equipment
    }

    expect(battlefieldEquipment?.attachedToCardId).toBe(target.id)
    const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
    expect(characteristics.power).toBe(testCase.power)
    expect(characteristics.toughness).toBe(testCase.toughness)
    for (const keyword of testCase.keywords ?? []) {
      expect(characteristics.keywords).toContain(keyword)
    }
    for (const subtype of testCase.subtypes ?? []) {
      expect(characteristics.typeLine).toContain(subtype)
    }
    for (const type of testCase.types ?? []) {
      expect(characteristics.typeLine).toContain(type)
    }
    if (testCase.livingWeapon) expect(getCardSpellDefinition(battlefieldEquipment)?.livingWeapon).toBeDefined()
  })

  it('puts Sigil of Distinction onto the battlefield with the chosen X charge counters', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sigil = { ...cards.get('Sigil of Distinction'), ownerSeatId: 1 }
    seats[0].handCards.push(sigil)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    const cast = castSpell(
      seats,
      state,
      1,
      sigil.id,
      getCardSpellDefinition(sigil),
      {},
      [],
      { xValue: 2 },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === sigil.id)?.chargeCounters).toBe(2)
  })

  it('prevents flying creatures from blocking a Skyblinder Staff-equipped attacker', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const attacker = createCreature('slice-eleven-skyblinder-attacker')
    const staff = { ...cards.get('Skyblinder Staff'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(attacker, staff)
    seats[1].battlefieldCards.push(
      createCreature('slice-eleven-flying-blocker', { keywords: ['Flying'] }),
      createCreature('slice-eleven-ground-blocker'),
    )
    seats[0].manaCounters.colorless = 3
    const equipState = createTurnState()
    equipAndResolve(seats, equipState, 1, staff.id, attacker.id)
    const combatState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
    })

    expect(declareBlocker(seats, combatState, 2, 'slice-eleven-flying-blocker', attacker.id))
      .toMatchObject({
        ok: false,
        error: 'That attacker cannot be blocked by creatures with flying.',
      })
    expect(declareBlocker(seats, combatState, 2, 'slice-eleven-ground-blocker', attacker.id))
      .toEqual({ ok: true })
  })

  it('Blue Mage’s Cane exiles and offers a copy of an instant or sorcery from the defending graveyard', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const attacker = createCreature('slice-two-blue-mage-attacker')
    const cane = {
      ...cards.get("Blue Mage's Cane"),
      ownerSeatId: 1,
      attachedToCardId: attacker.id,
    }
    const targetedCard = {
      ...cards.get('Opt'),
      id: 'slice-two-blue-mage-defender-graveyard-spell',
      ownerSeatId: 2,
      cmc: 1,
    }
    const otherGraveyardCard = {
      ...cards.get('Opt'),
      id: 'slice-two-blue-mage-other-graveyard-spell',
      ownerSeatId: 1,
      cmc: 1,
    }
    seats[0].battlefieldCards.push(attacker, cane)
    seats[0].graveyardCards.push(otherGraveyardCard)
    seats[1].graveyardCards.push(targetedCard)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(triggerTargetView(state)?.candidateCards?.map((candidate) => candidate.id))
      .toEqual([targetedCard.id])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: targetedCard.id }).ok).toBe(true)
    const triggerResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(triggerResolution.ok, triggerResolution.error).toBe(true)
    expect(seats[1].graveyardCards).toHaveLength(0)
    expect(seats[1].exileCards?.some((card) => card.id === targetedCard.id)).toBe(true)
    const copy = state.pendingKeywordChoice?.decision?.options?.[0]?.spellCard
    expect(state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    expect(copy).toBeDefined()
    expect(copy?.id).not.toBe(targetedCard.id)
    // The table casts the offered copy, which is in no zone.
    expect(getEffectCastOfferCard(seats, state, 1, 'effect', copy!.id)).toEqual(copy)

    const cast = castSpell(
      seats,
      state,
      1,
      copy!.id,
      getCardSpellDefinition(copy!),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'effect' },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(state.pendingKeywordChoice).toBeFalsy()
    expect(state.stack.at(-1)).toMatchObject({
      kind: 'spell',
      spellCopy: true,
      cardSnapshot: { name: 'Opt' },
    })
    expect(seats[1].exileCards?.map((card) => card.id)).toEqual([targetedCard.id])
  })

  it('Buster Sword draws before offering a free spell within the combat damage amount', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const attacker = createCreature('slice-two-buster-sword-attacker')
    const sword = {
      ...cards.get('Buster Sword'),
      ownerSeatId: 1,
      attachedToCardId: attacker.id,
    }
    const opt = { ...cards.get('Opt'), ownerSeatId: 1, cmc: 1 }
    const tooExpensive = {
      ...cards.get('Grizzly Bears'),
      id: 'slice-two-buster-sword-too-expensive',
      ownerSeatId: 1,
      cmc: 2,
    }
    seats[0].battlefieldCards.push(attacker, sword)
    seats[0].handCards.push(opt, tooExpensive)
    seats[0].mainDeck.push({
      id: 'slice-two-buster-sword-drawn',
      name: 'Drawn card',
      type_line: 'Instant',
      ownerSeatId: 1,
    }, {
      id: 'slice-two-buster-sword-opt-drawn',
      name: 'Opt-drawn card',
      type_line: 'Instant',
      ownerSeatId: 1,
    })
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      seatId: 1,
      targetSeatId: 2,
      amount: 1,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(3)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    expect(state.pendingKeywordChoice?.decision?.options?.map((option) => option.id))
      .toEqual([opt.id])

    const cast = castSpell(
      seats,
      state,
      1,
      opt.id,
      getCardSpellDefinition(opt),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'effect' },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(seats[0].handCards.map((card) => card.id)).not.toContain(opt.id)
    expect(seats[0].manaCounters.black).toBe(0)
    expect(state.pendingKeywordChoice).toBeNull()
    expect(state.stack.at(-1)).toMatchObject({
      kind: 'spell',
      cardSnapshot: { id: opt.id, name: 'Opt' },
    })
  })
})

