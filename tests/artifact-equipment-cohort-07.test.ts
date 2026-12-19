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
  cardsInSliceEleven,
  cardsInSliceThirteen,
  cardsInSliceFourteen,
  cardsInSliceFifteen,
  cardsInSliceSixteen,
  cardsInSliceSeventeen,
  cardsInSliceEighteen,
  loadCards,
  castAndResolve,
  equipAndResolve,
  resolveEntryTriggers,
  sliceThirteenPowerCases,
  sliceFourteenPowerCases,
  sliceFifteenPowerCases,
  sliceSixteenAttachmentCases,
  sliceSeventeenAttachmentCases,
  sliceEighteenAttachmentCases,
} from './support/artifact-equipment-helpers'

describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 11)', () => {
  it('covers exactly the 30 requested local card profiles', async () => {
    const cards = await loadCards()
    expect(cardsInSliceEleven).toHaveLength(30)
    expect(new Set(cardsInSliceEleven).size).toBe(30)
    for (const name of cardsInSliceEleven) {
      expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
      expect(getCardSpellDefinition(cards.get(name)), `Missing spell profile for ${name}`).toBeTruthy()
    }
    expect(getCardSpellDefinition(cards.get('Sigil of Distinction'))).toMatchObject({
      variableManaCost: true,
      entryCounterFromX: { counterType: 'charge' },
    })
  })

  describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 13)', () => {
    it('covers exactly the 30 requested local card profiles', async () => {
      const cards = await loadCards()
      expect(cardsInSliceThirteen).toHaveLength(30)
      expect(new Set(cardsInSliceThirteen).size).toBe(30)
      for (const name of cardsInSliceThirteen) {
        expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
        expect(getCardSpellDefinition(cards.get(name)), `Missing spell profile for ${name}`).toBeTruthy()
      }
    })

    it.each(sliceThirteenPowerCases)('$name applies its slice-thirteen P/T profile', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const target = createCreature(`slice-thirteen-${testCase.name}`, {
        ...(testCase.setup === 'base-one' ? { power: '1', toughness: '2' } : {}),
        ...(testCase.setup === 'human' ? { type_line: 'Creature — Human' } : {}),
        ...(testCase.setup === 'detective' ? { type_line: 'Creature — Human Detective' } : {}),
        ...(testCase.setup === 'legendary-red'
          ? { type_line: 'Legendary Creature — Human Warrior', colors: ['R'] }
          : {}),
        ...(testCase.setup === 'token' ? { isToken: true } : {}),
      })
      if (testCase.setup === 'base-one') {
        seats[0].battlefieldCards.push(
          createCreature('slice-thirteen-base-toughness-one', { power: '2', toughness: '1' }),
          createCreature('slice-thirteen-base-neither-one', { power: '2', toughness: '2' }),
        )
      }
      if (testCase.setup === 'equipment-count') {
        seats[0].battlefieldCards.push(createCreature('slice-thirteen-other-equipment', {
          type_line: 'Artifact — Equipment',
        }))
      }
      if (testCase.setup === 'attached-count') {
        seats[0].battlefieldCards.push(
          createCreature('slice-thirteen-other-attached-equipment', {
            type_line: 'Artifact — Equipment',
            attachedToCardId: target.id,
          }),
          createCreature('slice-thirteen-attached-aura', {
            type_line: 'Enchantment — Aura',
            attachedToCardId: target.id,
          }),
        )
      }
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
      let battlefieldEquipment: Record<string, unknown> | undefined
      if (testCase.setup === 'entry-attach') {
        seats[0].handCards.push(equipment)
        castAndResolve(seats, state, 1, equipment)
        expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
        expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
        battlefieldEquipment = seats[0].battlefieldCards.find((card) => card.id === equipment.id)
      } else {
        seats[0].battlefieldCards.push(equipment)
        equipAndResolve(seats, state, 1, equipment.id, target.id, testCase.equipCostIndex)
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
    })

    it('restricts Team Pennant and Thinking Cap Equip options to their eligible creatures', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const pennant = { ...cards.get('Team Pennant'), ownerSeatId: 1 }
      const nonToken = createCreature('slice-thirteen-pennant-non-token')
      const token = createCreature('slice-thirteen-pennant-token', { isToken: true })
      const cap = { ...cards.get('Thinking Cap'), ownerSeatId: 1 }
      const nonDetective = createCreature('slice-thirteen-cap-non-detective')
      const detective = createCreature('slice-thirteen-cap-detective', {
        type_line: 'Creature — Human Detective',
      })
      seats[0].battlefieldCards.push(pennant, nonToken, token, cap, nonDetective, detective)
      seats[0].manaCounters.colorless = 8
      const state = createTurnState()

      const tokenCostOnCreature = activateKeywordAbility(
        seats, state, 1, pennant.id, 'equip', nonToken.id, undefined, undefined,
        undefined, undefined, undefined, undefined, 0,
      )
      expect(tokenCostOnCreature.ok).toBe(false)
      equipAndResolve(seats, state, 1, pennant.id, token.id, 0)
      expect(pennant.attachedToCardId).toBe(token.id)
      equipAndResolve(seats, state, 1, pennant.id, nonToken.id, 1)
      expect(pennant.attachedToCardId).toBe(nonToken.id)

      const detectiveCostOnCreature = activateKeywordAbility(
        seats, state, 1, cap.id, 'equip', nonDetective.id, undefined, undefined,
        undefined, undefined, undefined, undefined, 0,
      )
      expect(detectiveCostOnCreature.ok).toBe(false)
      equipAndResolve(seats, state, 1, cap.id, detective.id, 0)
      expect(cap.attachedToCardId).toBe(detective.id)
      equipAndResolve(seats, state, 1, cap.id, nonDetective.id, 1)
      expect(cap.attachedToCardId).toBe(nonDetective.id)
    })

    it.each([
      { name: 'Sylvok Battle-Chair', power: '2', toughness: '2' },
      { name: "Thief's Knife", power: '1', toughness: '1' },
    ])(
      '%s creates and attaches its entry token',
      async ({ name, power, toughness }) => {
        const cards = await loadCards()
        const seats = createSeats()
        const equipment = { ...cards.get(name), ownerSeatId: 1 }
        seats[0].handCards.push(equipment)
        seats[0].manaCounters = {
          white: 20,
          blue: 20,
          black: 20,
          red: 20,
          green: 20,
          colorless: 20,
        }
        const state = createTurnState()

        castAndResolve(seats, state, 1, equipment)
        if (state.stack.length > 0) {
          expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
        }
        const battlefieldEquipment = seats[0].battlefieldCards.find((card) => card.id === equipment.id)
        const token = seats[0].battlefieldCards.find(
          (card) => card.id === battlefieldEquipment?.attachedToCardId,
        )
        expect(token).toMatchObject({
          isToken: true,
          type_line: expect.stringContaining('Creature'),
          power,
          toughness,
        })
        expect(seats[0].battlefieldCards.filter((card) => card.isToken === true)).toHaveLength(1)
      },
    )
  })

  describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 14)', () => {
    it('covers exactly the 30 requested local card profiles', async () => {
      const cards = await loadCards()
      expect(cardsInSliceFourteen).toHaveLength(30)
      expect(new Set(cardsInSliceFourteen).size).toBe(30)
      for (const name of cardsInSliceFourteen) {
        expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
        expect(getCardSpellDefinition(cards.get(name)), `Missing spell profile for ${name}`).toBeTruthy()
      }
    })

    it.each(sliceFourteenPowerCases)('$name applies its slice-fourteen P/T profile', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const target = createCreature(`slice-fourteen-${testCase.name}`, {
        ...(testCase.setup === 'commander'
          ? { type_line: 'Legendary Creature — Human Warrior' }
          : {}),
        ...(testCase.setup === 'soldier' ? { type_line: 'Creature — Human Soldier' } : {}),
      })
      if (testCase.setup === 'commander') seats[0].commanderCard = target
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
      let battlefieldEquipment: Record<string, unknown> | undefined
      if (testCase.setup === 'entry-attach') {
        seats[0].handCards.push(equipment)
        castAndResolve(seats, state, 1, equipment)
        expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
        expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
        battlefieldEquipment = seats[0].battlefieldCards.find((card) => card.id === equipment.id)
      } else {
        seats[0].battlefieldCards.push(equipment)
        equipAndResolve(seats, state, 1, equipment.id, target.id, testCase.equipCostIndex)
        battlefieldEquipment = equipment
      }

      expect(battlefieldEquipment?.attachedToCardId).toBe(target.id)
      const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
      expect(characteristics.power).toBe(testCase.power)
      expect(characteristics.toughness).toBe(testCase.toughness)
      for (const keyword of testCase.keywords ?? []) {
        expect(characteristics.keywords).toContain(keyword)
      }
      for (const keyword of testCase.sourceKeywords ?? []) {
        expect(deriveCardCharacteristics(
          battlefieldEquipment,
          state.continuousEffects,
          seats,
          state,
        ).keywords).toContain(keyword)
      }
      for (const subtype of testCase.subtypes ?? []) {
        expect(characteristics.typeLine).toContain(subtype)
      }
      if (testCase.canBlockAdditional) expect(characteristics.canBlockAdditional).toBe(true)
    })

    it('enforces the commander-only and Soldier-only Equip costs', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const suit = { ...cards.get('Unstable Molecule Suit'), ownerSeatId: 1 }
      const nonCommander = createCreature('slice-fourteen-non-commander')
      const commander = createCreature('slice-fourteen-commander', {
        type_line: 'Legendary Creature — Human Warrior',
      })
      const powerblade = { ...cards.get("Veteran's Powerblade"), ownerSeatId: 1 }
      const nonSoldier = createCreature('slice-fourteen-non-soldier')
      const soldier = createCreature('slice-fourteen-soldier', {
        type_line: 'Creature — Human Soldier',
      })
      seats[0].commanderCard = commander
      seats[0].battlefieldCards.push(suit, nonCommander, commander, powerblade, nonSoldier, soldier)
      seats[0].manaCounters = {
        white: 4,
        blue: 0,
        black: 0,
        red: 0,
        green: 0,
        colorless: 10,
      }
      const state = createTurnState()

      const rejectedCommanderCost = activateKeywordAbility(
        seats, state, 1, suit.id, 'equip', nonCommander.id, undefined, undefined,
        undefined, undefined, undefined, undefined, 0,
      )
      expect(rejectedCommanderCost.ok).toBe(false)
      equipAndResolve(seats, state, 1, suit.id, commander.id, 0)
      expect(suit.attachedToCardId).toBe(commander.id)
      equipAndResolve(seats, state, 1, suit.id, nonCommander.id, 1)
      expect(suit.attachedToCardId).toBe(nonCommander.id)

      const rejectedSoldierCost = activateKeywordAbility(
        seats, state, 1, powerblade.id, 'equip', nonSoldier.id, undefined, undefined,
        undefined, undefined, undefined, undefined, 0,
      )
      expect(rejectedSoldierCost.ok).toBe(false)
      equipAndResolve(seats, state, 1, powerblade.id, soldier.id, 0)
      expect(powerblade.attachedToCardId).toBe(soldier.id)
      equipAndResolve(seats, state, 1, powerblade.id, nonSoldier.id, 1)
      expect(powerblade.attachedToCardId).toBe(nonSoldier.id)
    })

    it('allows the equipped creature to block one additional attacker', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const shield = { ...cards.get("Vanguard's Shield"), ownerSeatId: 1 }
      const blocker = createCreature('slice-fourteen-additional-blocker')
      const firstAttacker = createCreature('slice-fourteen-first-attacker')
      const secondAttacker = createCreature('slice-fourteen-second-attacker')
      seats[0].battlefieldCards.push(shield, blocker)
      seats[1].battlefieldCards.push(firstAttacker, secondAttacker)
      seats[0].manaCounters.colorless = 3
      const equipState = createTurnState()
      equipAndResolve(seats, equipState, 1, shield.id, blocker.id)
      const combatState = createTurnState({
        step: 'declareBlockers',
        attackers: [
          { cardId: firstAttacker.id, defenderSeatId: 1 },
          { cardId: secondAttacker.id, defenderSeatId: 1 },
        ],
      })

      expect(declareBlocker(seats, combatState, 1, blocker.id, firstAttacker.id)).toEqual({ ok: true })
      expect(declareBlocker(seats, combatState, 1, blocker.id, secondAttacker.id)).toEqual({ ok: true })
    })

    it.each([
      { name: 'Vulshok Splitter', tokenName: 'Rebel', power: '2', toughness: '2', stats: [4, 2] },
      { name: "Warrior's Sword", tokenName: 'Hero', power: '1', toughness: '1', stats: [4, 3] },
    ])('%s creates its cohort entry token and attaches to it', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      seats[0].handCards.push(equipment)
      seats[0].manaCounters = {
        white: 20,
        blue: 20,
        black: 20,
        red: 20,
        green: 20,
        colorless: 20,
      }
      const state = createTurnState()

      castAndResolve(seats, state, 1, equipment)
      if (state.stack.length > 0) {
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      }
      const battlefieldEquipment = seats[0].battlefieldCards.find((card) => card.id === equipment.id)
      const token = seats[0].battlefieldCards.find(
        (card) => card.id === battlefieldEquipment?.attachedToCardId,
      )
      expect(token).toMatchObject({
        name: testCase.tokenName,
        isToken: true,
        power: testCase.power,
        toughness: testCase.toughness,
      })
      expect(seats[0].battlefieldCards.filter((card) => card.isToken === true)).toHaveLength(1)
      const characteristics = deriveCardCharacteristics(token, state.continuousEffects, seats, state)
      expect(characteristics.power).toBe(testCase.stats[0])
      expect(characteristics.toughness).toBe(testCase.stats[1])
    })
  })

  describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 15)', () => {
    it('covers exactly the seven requested local card profiles', async () => {
      const cards = await loadCards()
      expect(cardsInSliceFifteen).toHaveLength(7)
      expect(new Set(cardsInSliceFifteen).size).toBe(7)
      for (const name of cardsInSliceFifteen) {
        expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
        expect(getCardSpellDefinition(cards.get(name)), `Missing spell profile for ${name}`).toBeTruthy()
      }
    })

    it.each(sliceFifteenPowerCases)('$name applies its slice-fifteen P/T profile', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const target = createCreature(`slice-fifteen-${testCase.name}`, {
        ...(testCase.setup === 'wizard' ? { type_line: 'Creature — Human Wizard' } : {}),
      })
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
      let battlefieldEquipment: Record<string, unknown> | undefined
      let equippedCreature = target
      if (testCase.setup === 'entry-token') {
        seats[0].handCards.push(equipment)
        castAndResolve(seats, state, 1, equipment)
        if (state.stack.length > 0) {
          expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
        }
        battlefieldEquipment = seats[0].battlefieldCards.find((card) => card.id === equipment.id)
        equippedCreature = seats[0].battlefieldCards.find(
          (card) => card.id === battlefieldEquipment?.attachedToCardId,
        )
        expect(equippedCreature?.isToken).toBe(true)
      } else {
        seats[0].battlefieldCards.push(equipment)
        equipAndResolve(seats, state, 1, equipment.id, target.id, testCase.equipCostIndex)
        battlefieldEquipment = equipment
      }

      expect(battlefieldEquipment?.attachedToCardId).toBe(equippedCreature.id)
      const characteristics = deriveCardCharacteristics(
        equippedCreature,
        state.continuousEffects,
        seats,
        state,
      )
      expect(characteristics.power).toBe(testCase.power)
      expect(characteristics.toughness).toBe(testCase.toughness)
      for (const keyword of testCase.keywords ?? []) {
        expect(characteristics.keywords).toContain(keyword)
      }
      for (const subtype of testCase.subtypes ?? []) {
        expect(characteristics.typeLine).toContain(subtype)
      }
    })

    it('prevents a Wolfrider’s Saddle creature from being blocked by two creatures', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const saddle = { ...cards.get("Wolfrider's Saddle"), ownerSeatId: 1 }
      seats[0].handCards.push(saddle)
      seats[1].battlefieldCards.push(
        createCreature('slice-fifteen-first-blocker'),
        createCreature('slice-fifteen-second-blocker'),
      )
      seats[0].manaCounters = {
        white: 20,
        blue: 20,
        black: 20,
        red: 20,
        green: 20,
        colorless: 20,
      }
      const state = createTurnState()

      castAndResolve(seats, state, 1, saddle)
      if (state.stack.length > 0) {
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      }
      const battlefieldSaddle = seats[0].battlefieldCards.find((card) => card.id === saddle.id)
      const attackerId = battlefieldSaddle?.attachedToCardId
      expect(attackerId).toBeTruthy()
      const combatState = createTurnState({
        step: 'declareBlockers',
        attackers: [{ cardId: attackerId, defenderSeatId: 2 }],
      })

      expect(declareBlocker(seats, combatState, 2, 'slice-fifteen-first-blocker', attackerId))
        .toEqual({ ok: true })
      expect(declareBlocker(seats, combatState, 2, 'slice-fifteen-second-blocker', attackerId))
        .toMatchObject({
          ok: false,
          error: 'That attacker cannot be blocked by more than one creature.',
        })
    })
  })

  describe('Equipment abilities follow-up (#154)', () => {
    it('covers every requested card in the follow-up', async () => {
      const cards = await loadCards()
      const names = [
        'Whispersteel Dagger',
        "White Mage's Staff",
        "Wizard's Staff",
        'Wooden Stake',
        'Wrench',
      ]

      for (const name of names) {
        expect(cards.get(name), `Missing local profile for ${name}`).toBeDefined()
        expect(getCardSpellDefinition(cards.get(name))).toBeTruthy()
      }
    })

    it('casts a creature from the damaged player’s graveyard and permits any-color mana', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const dagger = { ...cards.get('Whispersteel Dagger'), ownerSeatId: 1 }
      const equippedCreature = createCreature('whispersteel-equipped-creature')
      const graveyardCreature = { ...cards.get('Grizzly Bears'), ownerSeatId: 2 }
      const handCreature = {
        ...cards.get('Grizzly Bears'),
        id: 'whispersteel-hand-creature',
        ownerSeatId: 1,
      }
      dagger.attachedToCardId = equippedCreature.id
      seats[0].battlefieldCards.push(dagger, equippedCreature)
      seats[0].handCards.push(handCreature)
      seats[0].manaCounters.colorless = 2
      seats[1].graveyardCards.push(graveyardCreature)
      seats[1].graveyardCount = 1
      const state = createTurnState()

      const withoutPermission = castSpell(
        seats,
        state,
        1,
        handCreature.id,
        getCardSpellDefinition(handCreature),
      )
      expect(withoutPermission.ok).toBe(false)

      const damageEvent = {
        type: 'damage-dealt',
        sourceCardId: equippedCreature.id,
        sourceControllerSeatId: 1,
        targetSeatId: 2,
        amount: 2,
        combatDamage: true,
      }
      expect(queueTriggeredAbilities(
        seats,
        state,
        [damageEvent],
        getBattlefieldTriggeredAbilities,
      )).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.spellCastingPermissions).toContainEqual(expect.objectContaining({
        controllerSeatId: 1,
        scope: 'creatureSpells',
        graveyardSeatId: 2,
        anyColorMana: true,
        duration: 'endOfCurrentTurn',
      }))

      const cast = castSpell(
        seats,
        state,
        1,
        graveyardCreature.id,
        getCardSpellDefinition(graveyardCreature),
        {},
        getBattlefieldTriggeredAbilities,
        { sourceZone: 'whispersteelDagger' },
      )
      expect(cast.ok, cast.error).toBe(true)
      expect(seats[1].graveyardCards).toHaveLength(0)
      expect(state.stack.at(-1)?.cardSnapshot?.id).toBe(graveyardCreature.id)
    })

    it('grants the attack life trigger and doubles it with Wizard’s Staff', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const creature = createCreature('white-mage-equipped-creature')
      const whiteMagesStaff = {
        ...cards.get("White Mage's Staff"),
        ownerSeatId: 1,
        attachedToCardId: creature.id,
      }
      const wizardsStaff = {
        ...cards.get("Wizard's Staff"),
        ownerSeatId: 1,
        attachedToCardId: creature.id,
      }
      seats[0].battlefieldCards.push(creature, whiteMagesStaff, wizardsStaff)
      const state = createTurnState()
      const attackEvent = {
        type: 'creature-attacks',
        cardId: creature.id,
        seatId: 1,
      }

      expect(queueTriggeredAbilities(
        seats,
        state,
        [attackEvent],
        getBattlefieldTriggeredAbilities,
      )).toBe(2)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].lifeTotal).toBe(42)
    })

    it('destroys a Vampire that blocks the equipped creature without using its regeneration shield', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const stake = {
        ...cards.get('Wooden Stake'),
        ownerSeatId: 1,
        attachedToCardId: 'stake-equipped-creature',
      }
      const equippedCreature = createCreature('stake-equipped-creature')
      const vampire = createCreature('stake-vampire', {
        ownerSeatId: 2,
        type_line: 'Creature — Vampire',
        regenerationShields: 1,
      })
      const nonVampire = createCreature('stake-non-vampire', {
        ownerSeatId: 2,
        type_line: 'Creature — Test',
      })
      seats[0].battlefieldCards.push(stake, equippedCreature)
      seats[1].battlefieldCards.push(vampire, nonVampire)
      const state = createTurnState()

      expect(queueTriggeredAbilities(
        seats,
        state,
        [{
          type: 'creature-blocks-or-becomes-blocked',
          cardId: equippedCreature.id,
          otherCardId: nonVampire.id,
          attackerCardId: nonVampire.id,
          seatId: 1,
        }],
        getBattlefieldTriggeredAbilities,
      )).toBe(0)
      expect(queueTriggeredAbilities(
        seats,
        state,
        [{
          type: 'creature-blocks-or-becomes-blocked',
          cardId: equippedCreature.id,
          otherCardId: vampire.id,
          attackerCardId: vampire.id,
          seatId: 1,
        }],
        getBattlefieldTriggeredAbilities,
      )).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[1].battlefieldCards).not.toContain(vampire)
      expect(seats[1].graveyardCards).toContain(vampire)
      // RV47 (400.7): the shield wasn't used, and is gone with the permanent it was for.
      expect(vampire.regenerationShields).toBeUndefined()
      expect(vampire.rotation ?? 0).toBe(0)
    })

    it('grants Wrench’s tap ability and supports its sacrifice-to-draw ability', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const creature = createCreature('wrench-equipped-creature')
      const wrench = {
        ...cards.get('Wrench'),
        ownerSeatId: 1,
        attachedToCardId: creature.id,
      }
      const target = createCreature('wrench-tap-target', { ownerSeatId: 2 })
      const drawCard = { ...cards.get('Grizzly Bears'), id: 'wrench-draw-card', ownerSeatId: 1 }
      seats[0].battlefieldCards.push(creature, wrench)
      seats[0].mainDeck.push(drawCard)
      seats[0].manaCounters.colorless = 5
      seats[1].battlefieldCards.push(target)
      const state = createTurnState()

      const grantedAbilityIndex = getCardActivatedAbilityDefinition(creature, seats)
        .activatedAbilities.findIndex((ability) =>
          ability.grantedByEquipmentCardId === wrench.id)
      expect(grantedAbilityIndex).toBeGreaterThanOrEqual(0)
      expect(activateLandAbility(
        seats,
        state,
        1,
        creature.id,
        grantedAbilityIndex,
        target.id,
      ).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(target.rotation).toBe(90)

      const drawAbilityIndex = getCardActivatedAbilityDefinition(wrench, seats)
        .activatedAbilities.findIndex((ability) => ability.sacrificeSource === true)
      expect(drawAbilityIndex).toBeGreaterThanOrEqual(0)
      expect(activateLandAbility(seats, state, 1, wrench.id, drawAbilityIndex).ok).toBe(true)
      expect(seats[0].graveyardCards).toContain(wrench)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].handCards.map((card) => card.id)).toContain(drawCard.id)
    })
  })

  describe('Commander artifact Equipment and attachment cohort: granted keywords and evasion (slice 3)', () => {
    it('covers exactly the 16 requested local card profiles', async () => {
      const cards = await loadCards()
      expect(cardsInSliceSixteen).toHaveLength(16)
      expect(new Set(cardsInSliceSixteen).size).toBe(16)
      for (const name of cardsInSliceSixteen) {
        expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
        expect(getCardSpellDefinition(cards.get(name)), `Missing spell profile for ${name}`).toBeTruthy()
      }
    })

    it.each(sliceSixteenAttachmentCases)('$name applies its supported attached characteristics', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const target = createCreature(`slice-sixteen-${testCase.name}`)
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

      const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
      expect(characteristics.power).toBe(testCase.power ?? 2)
      expect(characteristics.toughness).toBe(testCase.toughness ?? 2)
      for (const keyword of testCase.keywords) {
        expect(characteristics.keywords).toContain(keyword)
      }
      if (testCase.ward !== undefined) {
        expect(getKeywordValue(target, 'Ward', seats, state)).toBe(testCase.ward)
      }
      if (testCase.cantBeBlockedByPowerAtMost !== undefined) {
        expect(characteristics.cantBeBlockedByPowerAtMost)
          .toBe(testCase.cantBeBlockedByPowerAtMost)
      }
      if (testCase.cantBeBlockedByMoreThanOne === true) {
        expect(characteristics.cantBeBlockedByMoreThanOne).toBe(true)
      }
    })

    it('allows Sparring Collar’s red attach ability at instant timing but not its Equip ability', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const collar = { ...cards.get('Sparring Collar'), ownerSeatId: 1 }
      const target = createCreature('slice-sixteen-collar-target')
      seats[0].battlefieldCards.push(collar, target)
      seats[0].manaCounters.red = 2
      const state = createTurnState({
        activeSeatId: 2,
        prioritySeatId: 1,
        step: 'declareAttackers',
      })

      expect(activateKeywordAbility(
        seats, state, 1, collar.id, 'equip', target.id,
        undefined, undefined, undefined, undefined, undefined, undefined, 0,
      ).ok).toBe(false)
      const activation = activateKeywordAbility(
        seats, state, 1, collar.id, 'equip', target.id,
        undefined, undefined, undefined, undefined, undefined, undefined, 1,
      )
      expect(activation.ok, activation.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(collar.attachedToCardId).toBe(target.id)
    })

    it('grants The Masamune’s first strike only while the equipped creature is attacking', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const masamune = { ...cards.get('The Masamune'), ownerSeatId: 1 }
      const target = createCreature('slice-sixteen-masamune-target')
      seats[0].battlefieldCards.push(masamune, target)
      seats[0].manaCounters.colorless = 5
      const state = createTurnState()
      equipAndResolve(seats, state, 1, masamune.id, target.id)

      expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
        .not.toContain('First strike')
      const attackingState = createTurnState({
        attackers: [{ cardId: target.id, defenderSeatId: 2 }],
      })
      expect(deriveCardCharacteristics(
        target,
        attackingState.continuousEffects,
        seats,
        attackingState,
      ).keywords).toContain('First strike')
    })

    it('Thieves’ Tools excludes power-three blockers while Whispersilk Cloak cannot be blocked', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const tools = { ...cards.get("Thieves' Tools"), ownerSeatId: 1 }
      const cloak = { ...cards.get('Whispersilk Cloak'), ownerSeatId: 1 }
      const toolsTarget = createCreature('slice-sixteen-tools-target')
      const cloakTarget = createCreature('slice-sixteen-cloak-target')
      seats[0].battlefieldCards.push(tools, cloak, toolsTarget, cloakTarget)
      seats[1].battlefieldCards.push(
        createCreature('slice-sixteen-power-three-blocker', { ownerSeatId: 2, power: '3' }),
        createCreature('slice-sixteen-power-four-blocker', { ownerSeatId: 2, power: '4' }),
        createCreature('slice-sixteen-cloak-blocker', { ownerSeatId: 2 }),
      )
      seats[0].manaCounters.colorless = 10
      seats[0].manaCounters.black = 1
      const state = createTurnState()
      equipAndResolve(seats, state, 1, tools.id, toolsTarget.id)
      equipAndResolve(seats, state, 1, cloak.id, cloakTarget.id)
      const combatState = createTurnState({
        step: 'declareBlockers',
        attackers: [
          { cardId: toolsTarget.id, defenderSeatId: 2 },
          { cardId: cloakTarget.id, defenderSeatId: 2 },
        ],
      })

      expect(declareBlocker(
        seats, combatState, 2, 'slice-sixteen-power-three-blocker', toolsTarget.id,
      ).ok).toBe(false)
      expect(declareBlocker(
        seats, combatState, 2, 'slice-sixteen-power-four-blocker', toolsTarget.id,
      ).ok).toBe(true)
      expect(declareBlocker(
        seats, combatState, 2, 'slice-sixteen-cloak-blocker', cloakTarget.id,
      ).ok).toBe(false)
    })

    it('Thieves’ Tools creates a Treasure token when it enters', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const tools = { ...cards.get("Thieves' Tools"), ownerSeatId: 1 }
      seats[0].handCards.push(tools)
      seats[0].manaCounters.black = 1
      seats[0].manaCounters.colorless = 1
      const state = createTurnState()

      castAndResolve(seats, state, 1, tools)
      if (state.stack.length > 0) {
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      }

      expect(seats[0].battlefieldCards.filter(
        (card) => card.isToken === true && card.name === 'Treasure',
      )).toHaveLength(1)
    })

    it('Surestrike Trident grants its tap-and-unattach damage ability', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const trident = { ...cards.get('Surestrike Trident'), ownerSeatId: 1 }
      const creature = createCreature('slice-sixteen-trident-creature', { power: '4' })
      seats[0].battlefieldCards.push(trident, creature)
      seats[0].manaCounters.colorless = 4
      const state = createTurnState()
      equipAndResolve(seats, state, 1, trident.id, creature.id)

      const abilityIndex = getCardActivatedAbilityDefinition(creature, seats)
        ?.activatedAbilities?.findIndex((ability) => ability.unattachEquipmentSource === true)
      expect(abilityIndex).toBeGreaterThanOrEqual(0)
      const activation = activateLandAbility(
        seats, state, 1, creature.id, abilityIndex, undefined, undefined, 2,
      )
      expect(activation.ok, activation.error).toBe(true)
      expect(creature.rotation).toBe(90)
      expect(trident.attachedToCardId).toBeUndefined()
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[1].lifeTotal).toBe(36)
    })

    it("Swashbuckler's Whip grants both activated abilities", async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const whip = { ...cards.get("Swashbuckler's Whip"), ownerSeatId: 1 }
      const creature = createCreature('slice-sixteen-whip-creature')
      const artifact = {
        id: 'slice-sixteen-whip-artifact',
        name: 'Whip target',
        ownerSeatId: 2,
        type_line: 'Artifact',
        rotation: 0,
      }
      seats[0].battlefieldCards.push(whip, creature)
      seats[1].battlefieldCards.push(artifact)
      seats[0].manaCounters.colorless = 11
      const state = createTurnState()
      equipAndResolve(seats, state, 1, whip.id, creature.id)
      const abilities = getCardActivatedAbilityDefinition(creature, seats)?.activatedAbilities ?? []
      expect(abilities).toHaveLength(2)

      const tapActivation = activateLandAbility(seats, state, 1, creature.id, 0, artifact.id)
      expect(tapActivation.ok, tapActivation.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(artifact.rotation).toBe(90)

      creature.rotation = 0
      const discovered = {
        id: 'slice-sixteen-whip-discovered',
        name: 'Discover target',
        ownerSeatId: 1,
        type_line: 'Artifact',
        cmc: 10,
      }
      seats[0].mainDeck.push(discovered)
      const discoverActivation = activateLandAbility(seats, state, 1, creature.id, 1)
      expect(discoverActivation.ok, discoverActivation.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].pendingDiscover).toMatchObject({
        manaValue: 10,
        card: { id: discovered.id },
      })
    })

    it("Tarrian's Soulcleaver adds a counter for another creature or artifact entering a graveyard", async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const soulcleaver = { ...cards.get("Tarrian's Soulcleaver"), ownerSeatId: 1 }
      const equipped = createCreature('slice-sixteen-soulcleaver-host')
      seats[0].battlefieldCards.push(soulcleaver, equipped)
      soulcleaver.attachedToCardId = equipped.id
      const state = createTurnState()
      const events = [
        { type: 'creature-died', cardId: 'soulcleaver-dead-creature', seatId: 2 },
        {
          type: 'permanent-destroyed',
          cardId: 'soulcleaver-destroyed-artifact',
          seatId: 2,
          typeLine: 'Artifact',
          destination: 'graveyard',
        },
        {
          type: 'permanent-sacrificed',
          cardId: 'soulcleaver-sacrificed-artifact',
          seatId: 2,
          typeLine: 'Artifact',
          destination: 'graveyard',
        },
      ]

      expect(queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)).toBe(3)
      for (let index = 0; index < 3; index += 1) {
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      }
      expect(equipped.plusOneCounters).toBe(3)
      expect(queueTriggeredAbilities(seats, state, [{
        type: 'creature-died',
        cardId: equipped.id,
        seatId: 1,
      }], getBattlefieldTriggeredAbilities)).toBe(0)
    })

    it('The Masamune requires a block when able and doubles creature and owned-emblem triggers', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const masamune = { ...cards.get('The Masamune'), ownerSeatId: 1 }
      const creature = createCreature('slice-sixteen-masamune-host', { enteredTurnNumber: 0 })
      const blocker = createCreature('slice-sixteen-masamune-blocker', { ownerSeatId: 2 })
      seats[0].battlefieldCards.push(masamune, creature)
      seats[1].battlefieldCards.push(blocker)
      seats[0].manaCounters.colorless = 5
      const state = createTurnState()
      equipAndResolve(seats, state, 1, masamune.id, creature.id)
      const combatState = createTurnState({
        step: 'declareBlockers',
        attackers: [{ cardId: creature.id, defenderSeatId: 2 }],
      })

      expect(advanceCombatStep(seats, combatState, getBattlefieldTriggeredAbilities).ok).toBe(false)
      combatState.blockers = [{ cardId: blocker.id, attackerId: creature.id }]
      expect(advanceCombatStep(seats, combatState, getBattlefieldTriggeredAbilities).ok).toBe(true)

      const triggerAbility = {
        eventType: 'creature-died',
        sourceCardId: creature.id,
        sourceKind: 'creature',
        controllerSeatId: 1,
        instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })],
      }
      expect(queueTriggeredAbilities(
        seats,
        state,
        [{ type: 'creature-died', cardId: 'masamune-other-death', seatId: 2 }],
        [triggerAbility],
      )).toBe(2)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].lifeTotal).toBe(42)

      const emblemAbility = {
        eventType: 'creature-died',
        sourceKind: 'emblem',
        controllerSeatId: 1,
        instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })],
      }
      expect(queueTriggeredAbilities(
        seats,
        state,
        [{ type: 'creature-died', cardId: 'masamune-emblem-trigger', seatId: 2 }],
        [emblemAbility],
      )).toBe(2)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].lifeTotal).toBe(44)
    })

    it('The Spear of Leonidas offers all three attack-triggered modes', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const spear = { ...cards.get('The Spear of Leonidas'), ownerSeatId: 1 }
      const creature = createCreature('slice-sixteen-spear-host')
      seats[0].battlefieldCards.push(spear, creature)
      spear.attachedToCardId = creature.id
      const state = createTurnState()
      const attackEvent = {
        type: 'creature-attacks',
        cardId: creature.id,
        seatId: 1,
        defenderSeatId: 2,
      }

      expect(queueTriggeredAbilities(
        seats, state, [attackEvent], getBattlefieldTriggeredAbilities,
      )).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.pendingKeywordChoice?.decision?.options).toEqual([
        { value: 'bull-rush', label: 'Bull Rush' },
        { value: 'summon', label: 'Summon' },
        { value: 'revelation', label: 'Revelation' },
      ])
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'bull-rush' }).ok).toBe(true)
      expect(state.stack).toHaveLength(0)
      expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
        .toContain('Double strike')

      expireEndOfTurnEffects(state, seats)
      expect(queueTriggeredAbilities(
        seats, state, [attackEvent], getBattlefieldTriggeredAbilities,
      )).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'summon' }).ok).toBe(true)
      expect(state.stack).toHaveLength(0)
      expect(seats[0].battlefieldCards.filter(
        (card) => card.isToken === true && card.name === 'Phobos',
      )).toHaveLength(1)

      seats[0].handCards.push(
        { id: 'spear-discard-one', name: 'Discard one', type_line: 'Instant', ownerSeatId: 1 },
        { id: 'spear-discard-two', name: 'Discard two', type_line: 'Instant', ownerSeatId: 1 },
      )
      seats[0].mainDeck.push(
        { id: 'spear-draw-one', name: 'Draw one', type_line: 'Instant', ownerSeatId: 1 },
        { id: 'spear-draw-two', name: 'Draw two', type_line: 'Instant', ownerSeatId: 1 },
      )
      expect(queueTriggeredAbilities(
        seats, state, [attackEvent], getBattlefieldTriggeredAbilities,
      )).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      // The mode's draw-then-discard asks for the discards right away.
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'revelation' }).ok).toBe(true)
      expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'spear-discard-one' }).ok)
        .toBe(true)
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'spear-discard-two' }).ok)
        .toBe(true)
      expect(seats[0].handCards.map((card) => card.id)).toEqual(
        expect.arrayContaining(['spear-draw-one', 'spear-draw-two']),
      )
    })

    it('Wand of Orcus grants deathtouch to the equipped creature and Zombies on attack or block', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const wand = { ...cards.get('Wand of Orcus'), ownerSeatId: 1 }
      const creature = createCreature('slice-sixteen-wand-host')
      const zombie = createCreature('slice-sixteen-wand-zombie', {
        type_line: 'Creature — Zombie',
      })
      seats[0].battlefieldCards.push(wand, creature, zombie)
      wand.attachedToCardId = creature.id
      const state = createTurnState()

      expect(deriveCardCharacteristics(creature, [], seats, state).keywords)
        .not.toContain('Deathtouch')
      for (const eventType of ['creature-attacks', 'creature-blocks']) {
        expect(queueTriggeredAbilities(seats, state, [{
          type: eventType,
          cardId: creature.id,
          seatId: 1,
        }], getBattlefieldTriggeredAbilities)).toBe(1)
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
        expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
          .toContain('Deathtouch')
        expect(deriveCardCharacteristics(zombie, state.continuousEffects, seats, state).keywords)
          .toContain('Deathtouch')
        expireEndOfTurnEffects(state, seats)
      }
    })

    it('Wand of Orcus creates one Zombie for each combat damage dealt to a player', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const wand = { ...cards.get('Wand of Orcus'), ownerSeatId: 1 }
      const creature = createCreature('slice-sixteen-wand-damage-host')
      seats[0].battlefieldCards.push(wand, creature)
      wand.attachedToCardId = creature.id
      const state = createTurnState()

      expect(queueTriggeredAbilities(seats, state, [{
        type: 'damage-dealt',
        sourceCardId: creature.id,
        targetSeatId: 2,
        amount: 3,
        combatDamage: true,
      }], getBattlefieldTriggeredAbilities)).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].battlefieldCards.filter(
        (card) => card.isToken === true && card.name === 'Zombie',
      )).toHaveLength(3)
    })

    it('Wings of Hubris grants unblockability and schedules the equipped creature sacrifice', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const wings = { ...cards.get('Wings of Hubris'), ownerSeatId: 1 }
      const creature = createCreature('slice-sixteen-hubris-host')
      seats[0].battlefieldCards.push(wings, creature)
      wings.attachedToCardId = creature.id
      const state = createTurnState()

      const activation = activateLandAbility(seats, state, 1, wings.id, 0)
      expect(activation.ok, activation.error).toBe(true)
      expect(seats[0].graveyardCards.map((card) => card.id)).toContain(wings.id)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
        .toContain("Can't be blocked")
      expect(creature.sacrificeAtNextEndStepTurnNumber).toBe(state.turnNumber)
      const blocker = createCreature('slice-sixteen-hubris-blocker', { ownerSeatId: 2 })
      seats[1].battlefieldCards.push(blocker)
      const combatState = createTurnState({
        step: 'declareBlockers',
        attackers: [{ cardId: creature.id, defenderSeatId: 2 }],
        continuousEffects: state.continuousEffects,
      })
      expect(declareBlocker(seats, combatState, 2, blocker.id, creature.id).ok).toBe(false)
      expireEndOfTurnEffects(state, seats)
      expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
        .not.toContain("Can't be blocked")

      const endStep = advanceCombatStep(
        seats,
        createTurnState({ step: 'postcombatMain' }),
        getBattlefieldTriggeredAbilities,
      )
      expect(endStep.ok, endStep.error).toBe(true)
      expect(endStep.turnState.stack).toHaveLength(1)
      expect(resolveTopOfStack(seats, endStep.turnState, getBattlefieldTriggeredAbilities).ok)
        .toBe(true)
      expect(seats[0].graveyardCards.map((card) => card.id)).toContain(creature.id)
    })

    it('Wings of Hubris schedules the next end step if activated after this end step began', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const wings = { ...cards.get('Wings of Hubris'), ownerSeatId: 1 }
      const creature = createCreature('slice-sixteen-hubris-late-host')
      seats[0].battlefieldCards.push(wings, creature)
      wings.attachedToCardId = creature.id
      const state = createTurnState({ step: 'endStep' })

      expect(activateLandAbility(seats, state, 1, wings.id, 0).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(creature.sacrificeAtNextEndStepTurnNumber).toBe(state.turnNumber + 1)
    })

    it('Zephyr Boots draws then discards after combat damage to a player', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const boots = { ...cards.get('Zephyr Boots'), ownerSeatId: 1 }
      const creature = createCreature('slice-sixteen-zephyr-host')
      seats[0].battlefieldCards.push(boots, creature)
      boots.attachedToCardId = creature.id
      seats[0].mainDeck.push({
        id: 'slice-sixteen-zephyr-draw',
        name: 'Zephyr draw',
        type_line: 'Instant',
        ownerSeatId: 1,
      })
      seats[0].handCards.push({
        id: 'slice-sixteen-zephyr-discard',
        name: 'Zephyr discard',
        type_line: 'Instant',
        ownerSeatId: 1,
      })
      const state = createTurnState()

      expect(queueTriggeredAbilities(seats, state, [{
        type: 'damage-dealt',
        sourceCardId: creature.id,
        targetSeatId: 2,
        amount: 2,
        combatDamage: true,
      }], getBattlefieldTriggeredAbilities)).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
      expect(seats[0].handCards.map((card) => card.id))
        .toContain('slice-sixteen-zephyr-draw')
      expect(resolvePendingKeywordChoice(
        seats, state, 1, { value: 'slice-sixteen-zephyr-discard' },
      ).ok).toBe(true)
      expect(seats[0].graveyardCards.map((card) => card.id))
        .toContain('slice-sixteen-zephyr-discard')
    })
  })

  describe('Commander artifact Equipment and attachment cohort: granted keywords and evasion (slice 2)', () => {
    it('covers exactly the 30 requested local card profiles', async () => {
      const cards = await loadCards()
      expect(cardsInSliceSeventeen).toHaveLength(30)
      expect(new Set(cardsInSliceSeventeen).size).toBe(30)
      for (const name of cardsInSliceSeventeen) {
        expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
        expect(getCardSpellDefinition(cards.get(name)), `Missing spell profile for ${name}`).toBeTruthy()
      }
    })

    it.each(sliceSeventeenAttachmentCases)('$name applies its supported attached characteristics', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const target = createCreature(`slice-seventeen-${testCase.name}`)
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

      const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
      expect(characteristics.power).toBe(testCase.power ?? 2)
      expect(characteristics.toughness).toBe(testCase.toughness ?? 2)
      for (const keyword of testCase.keywords) {
        expect(characteristics.keywords).toContain(keyword)
      }
      if (testCase.cantBeBlockedExceptBySubtype) {
        expect(characteristics.cantBeBlockedExceptBySubtype)
          .toBe(testCase.cantBeBlockedExceptBySubtype)
      }
    })

    it('lets only Walls block a creature equipped with Prowler’s Helm', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const helm = { ...cards.get("Prowler's Helm"), ownerSeatId: 1 }
      const attacker = createCreature('slice-seventeen-helm-attacker')
      const nonWall = createCreature('slice-seventeen-helm-nonwall', { ownerSeatId: 2 })
      const wall = createCreature('slice-seventeen-helm-wall', {
        ownerSeatId: 2,
        type_line: 'Creature — Wall',
      })
      seats[0].battlefieldCards.push(helm, attacker)
      seats[1].battlefieldCards.push(nonWall, wall)
      seats[0].manaCounters.colorless = 4
      const state = createTurnState()
      equipAndResolve(seats, state, 1, helm.id, attacker.id)
      const combatState = createTurnState({
        step: 'declareBlockers',
        attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
      })

      expect(declareBlocker(seats, combatState, 2, nonWall.id, attacker.id).ok).toBe(false)
      expect(declareBlocker(seats, combatState, 2, wall.id, attacker.id).ok).toBe(true)
    })

    it('restricts Hulkbuster Armor’s reduced Equip cost to a Hero', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const armor = { ...cards.get('Hulkbuster Armor'), ownerSeatId: 1 }
      const nonHero = createCreature('slice-seventeen-nonhero')
      const hero = createCreature('slice-seventeen-hero', {
        type_line: 'Creature — Human Hero',
      })
      seats[0].battlefieldCards.push(armor, nonHero, hero)
      seats[0].manaCounters.colorless = 10
      const state = createTurnState()

      expect(activateKeywordAbility(
        seats, state, 1, armor.id, 'equip', nonHero.id,
        undefined, undefined, undefined, undefined, undefined, undefined, 0,
      ).ok).toBe(false)
      equipAndResolve(seats, state, 1, armor.id, hero.id, 0)
      expect(armor.attachedToCardId).toBe(hero.id)
    })

    it('grants Multiclass Baldric’s keywords when its controller has each class subtype', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const baldric = { ...cards.get('Multiclass Baldric'), ownerSeatId: 1 }
      const target = createCreature('slice-seventeen-baldric-target')
      seats[0].battlefieldCards.push(
        baldric,
        target,
        createCreature('slice-seventeen-cleric', { type_line: 'Creature — Cleric' }),
        createCreature('slice-seventeen-rogue', { type_line: 'Creature — Rogue' }),
        createCreature('slice-seventeen-warrior', { type_line: 'Creature — Warrior' }),
        createCreature('slice-seventeen-wizard', { type_line: 'Creature — Wizard' }),
      )
      seats[0].manaCounters.colorless = 3
      const state = createTurnState()
      equipAndResolve(seats, state, 1, baldric.id, target.id)

      expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
        .toEqual(expect.arrayContaining(['Lifelink', 'Deathtouch', 'Haste', 'Flying']))
    })

    it('Runechanter’s Pike scales power for instant and sorcery cards in its controller’s graveyard', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const pike = { ...cards.get("Runechanter's Pike"), ownerSeatId: 1 }
      const target = createCreature('slice-seventeen-pike-target')
      seats[0].battlefieldCards.push(pike, target)
      seats[0].graveyardCards.push(
        { id: 'slice-seventeen-instant', type_line: 'Instant' },
        { id: 'slice-seventeen-sorcery', type_line: 'Sorcery' },
        { id: 'slice-seventeen-creature', type_line: 'Creature — Test' },
      )
      seats[0].manaCounters.colorless = 5
      const state = createTurnState()
      equipAndResolve(seats, state, 1, pike.id, target.id)

      const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
      expect(characteristics.power).toBe(4)
      expect(characteristics.toughness).toBe(2)
      expect(characteristics.keywords).toContain('First strike')
    })

    it.each([
      { name: 'Mechanical Glider', typeLine: 'Creature — Human' },
      { name: 'Mithril Coat', typeLine: 'Legendary Creature — Human' },
      { name: 'Silver Shroud Costume', typeLine: 'Creature — Human' },
    ])('$name attaches on entry to its legal target and applies entry keywords', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const target = createCreature(`slice-seventeen-entry-${testCase.name}`, {
        type_line: testCase.typeLine,
      })
      seats[0].handCards.push(equipment)
      seats[0].battlefieldCards.push(target)
      seats[0].manaCounters = {
        white: 10,
        blue: 10,
        black: 10,
        red: 10,
        green: 10,
        colorless: 10,
      }
      const state = createTurnState()

      castAndResolve(seats, state, 1, equipment)
      expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)

      const battlefieldEquipment = seats[0].battlefieldCards.find((card) => card.id === equipment.id)
      expect(battlefieldEquipment?.attachedToCardId).toBe(target.id)
      const keywords = deriveCardCharacteristics(
        target,
        state.continuousEffects,
        seats,
        state,
      ).keywords
      if (testCase.name === 'Mechanical Glider') expect(keywords).toContain('Flying')
      if (testCase.name === 'Mithril Coat') expect(keywords).toContain('Indestructible')
      if (testCase.name === 'Silver Shroud Costume') {
        expect(keywords).toContain("Can't be blocked")
        expect(keywords).toContain('Shroud')
        expireEndOfTurnEffects(state)
        expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
          .not.toContain('Shroud')
      }
    })
  })

  describe('Commander artifact Equipment and attachment cohort: granted keywords and evasion (slice 1)', () => {
    it('covers exactly the 29 requested local card profiles alongside the existing Hexgold Halberd regression', async () => {
      const cards = await loadCards()
      expect(cardsInSliceEighteen).toHaveLength(29)
      expect(new Set(cardsInSliceEighteen).size).toBe(29)
      for (const name of cardsInSliceEighteen) {
        expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
        expect(getCardSpellDefinition(cards.get(name)), `Missing spell profile for ${name}`).toBeTruthy()
      }
      expect(cards.get('Hexgold Halberd')).toBeDefined()
    })

    it.each(sliceEighteenAttachmentCases)('$name applies its supported attached characteristics', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const target = createCreature(`slice-eighteen-${testCase.name}`)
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

      const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
      expect(characteristics.power).toBe(2)
      expect(characteristics.toughness).toBe(2)
      for (const keyword of testCase.keywords) {
        expect(characteristics.keywords).toContain(keyword)
      }
      if (testCase.cantBeBlockedBySubtypes) {
        expect(characteristics.cantBeBlockedBySubtypes)
          .toEqual(expect.arrayContaining(testCase.cantBeBlockedBySubtypes))
      }
    })

    it('grants Brass Knuckles double strike only when two Equipment are attached', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const firstKnuckles = { ...cards.get('Brass Knuckles'), id: 'slice-eighteen-knuckles-one', ownerSeatId: 1 }
      const secondKnuckles = { ...cards.get('Brass Knuckles'), id: 'slice-eighteen-knuckles-two', ownerSeatId: 1 }
      const target = createCreature('slice-eighteen-knuckles-target')
      seats[0].battlefieldCards.push(firstKnuckles, secondKnuckles, target)
      seats[0].manaCounters.colorless = 10
      const state = createTurnState()
      equipAndResolve(seats, state, 1, firstKnuckles.id, target.id)
      expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
        .not.toContain('Double strike')

      equipAndResolve(seats, state, 1, secondKnuckles.id, target.id)
      expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
        .toContain('Double strike')
      delete secondKnuckles.attachedToCardId
      expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
        .not.toContain('Double strike')
    })

    it('Blazing Torch prevents Vampires and Zombies from blocking the equipped creature', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const torch = { ...cards.get('Blazing Torch'), ownerSeatId: 1 }
      const attacker = createCreature('slice-eighteen-torch-attacker')
      const vampire = createCreature('slice-eighteen-torch-vampire', {
        ownerSeatId: 2,
        type_line: 'Creature — Vampire',
      })
      const zombie = createCreature('slice-eighteen-torch-zombie', {
        ownerSeatId: 2,
        type_line: 'Creature — Zombie',
      })
      const human = createCreature('slice-eighteen-torch-human', {
        ownerSeatId: 2,
        type_line: 'Creature — Human',
      })
      seats[0].battlefieldCards.push(torch, attacker)
      seats[1].battlefieldCards.push(vampire, zombie, human)
      seats[0].manaCounters.colorless = 3
      const state = createTurnState()
      equipAndResolve(seats, state, 1, torch.id, attacker.id)
      const combatState = createTurnState({
        step: 'declareBlockers',
        attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
      })

      expect(declareBlocker(seats, combatState, 2, vampire.id, attacker.id).ok).toBe(false)
      expect(declareBlocker(seats, combatState, 2, zombie.id, attacker.id).ok).toBe(false)
      expect(declareBlocker(seats, combatState, 2, human.id, attacker.id).ok).toBe(true)
    })

    it.each([
      { name: 'Bladehold War-Whip', tokenName: 'Rebel', power: '2', toughness: '2' },
      { name: 'Foot Chopper', tokenName: 'Ninja', power: '1', toughness: '1' },
    ])('$name creates and attaches its entry token', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      seats[0].handCards.push(equipment)
      seats[0].manaCounters = {
        white: 20,
        blue: 20,
        black: 20,
        red: 20,
        green: 20,
        colorless: 20,
      }
      const state = createTurnState()

      castAndResolve(seats, state, 1, equipment)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)

      const battlefieldEquipment = seats[0].battlefieldCards.find((card) => card.id === equipment.id)
      const token = seats[0].battlefieldCards.find(
        (card) => card.id === battlefieldEquipment?.attachedToCardId,
      )
      expect(token).toMatchObject({
        name: testCase.tokenName,
        isToken: true,
        power: testCase.power,
        toughness: testCase.toughness,
      })
    })

    it('Cursed Windbreaker manifests and attaches to a face-down creature on entry', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const windbreaker = { ...cards.get('Cursed Windbreaker'), ownerSeatId: 1 }
      const otherCard = { ...cards.get('Grizzly Bears'), id: 'slice-eighteen-other-card' }
      const manifestedCard = { ...cards.get('Grizzly Bears'), id: 'slice-eighteen-manifested-card' }
      seats[0].mainDeck.push(otherCard, manifestedCard)
      seats[0].handCards.push(windbreaker)
      seats[0].manaCounters.blue = 1
      seats[0].manaCounters.colorless = 2
      const state = createTurnState()

      castAndResolve(seats, state, 1, windbreaker)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(chooseOption|chooseObjects)$/)
      expect(resolvePendingKeywordChoice(
        seats,
        state,
        1,
        { value: manifestedCard.id },
      ).ok).toBe(true)
      expect(state.stack).toHaveLength(0)

      expect(manifestedCard.isManifestedFaceDown).toBe(true)
      expect(seats[0].battlefieldCards.find((card) => card.id === windbreaker.id)?.attachedToCardId)
        .toBe(manifestedCard.id)
    })

    it('Cliffhaven Kitesail attaches to a creature on entry and grants flying', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const kitesail = { ...cards.get('Cliffhaven Kitesail'), ownerSeatId: 1 }
      const target = createCreature('slice-eighteen-kitesail-target')
      seats[0].handCards.push(kitesail)
      seats[0].battlefieldCards.push(target)
      seats[0].manaCounters.colorless = 3
      const state = createTurnState()

      castAndResolve(seats, state, 1, kitesail)
      resolveEntryTriggers(seats, state, 1, target.id)

      expect(seats[0].battlefieldCards.find((card) => card.id === kitesail.id)?.attachedToCardId)
        .toBe(target.id)
      expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
        .toContain('Flying')
    })

    it('Gilded Pinions creates a Treasure token on entry', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const pinions = { ...cards.get('Gilded Pinions'), ownerSeatId: 1 }
      seats[0].handCards.push(pinions)
      seats[0].manaCounters.colorless = 2
      const state = createTurnState()

      castAndResolve(seats, state, 1, pinions)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)

      expect(seats[0].battlefieldCards.filter(
        (card) => card.isToken === true && card.name === 'Treasure',
      )).toHaveLength(1)
    })

    it('Bilbo’s Ring grants its abilities only during your turn and restricts its reduced Equip cost to Halflings', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const ring = { ...cards.get("Bilbo's Ring"), ownerSeatId: 1 }
      const halfling = createCreature('slice-eighteen-halfling', {
        type_line: 'Creature — Halfling',
      })
      seats[0].battlefieldCards.push(ring, halfling)
      seats[0].manaCounters.colorless = 5
      const state = createTurnState()
      equipAndResolve(seats, state, 1, ring.id, halfling.id, 0)

      expect(deriveCardCharacteristics(halfling, state.continuousEffects, seats, state).keywords)
        .toEqual(expect.arrayContaining(['Hexproof', "Can't be blocked"]))
      const opposingTurn = createTurnState({ activeSeatId: 2 })
      expect(deriveCardCharacteristics(
        halfling,
        opposingTurn.continuousEffects,
        seats,
        opposingTurn,
      ).keywords).not.toContain('Hexproof')
      expect(deriveCardCharacteristics(
        halfling,
        opposingTurn.continuousEffects,
        seats,
        opposingTurn,
      ).keywords).not.toContain("Can't be blocked")
    })
  })

})
