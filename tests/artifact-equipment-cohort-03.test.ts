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
  cardsInSliceTwo,
  cardsInSliceThree,
  loadCards,
  castAndResolve,
  equipAndResolve,
  sliceTwoPowerCases,
  sliceThreePowerCases,
  resolveEntryTriggers,
} from './support/artifact-equipment-helpers'

describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 2)', () => {
  it('loads all 30 slice cards from the local catalog', async () => {
    const cards = await loadCards()
    for (const name of cardsInSliceTwo) {
      expect(cards.has(name), name).toBe(true)
    }
  })
})

describe('Commander artifact Equipment cohort: slice 2 card mechanics', () => {
  it('grants the slice 2 static keywords and creature types', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('slice-two-static-target', {
      type_line: 'Creature — Human',
      enteredTurnNumber: 0,
    })
    const groomTarget = createCreature('slice-two-static-groom-target', { enteredTurnNumber: 0 })
    seats[0].battlefieldCards.push(creature, groomTarget, {
      id: 'slice-two-grooms-finery',
      name: "Groom's Finery",
      type_line: 'Artifact — Equipment',
      ownerSeatId: 1,
      attachedToCardId: groomTarget.id,
      keywords: [],
    })
    const equipment = [
      'Batterskull',
      'Behemoth Sledge',
      'Bladed Bracers',
      'Blight Sickle',
      'Boots of Speed',
      "Black Mage's Rod",
      "Blue Mage's Cane",
      "Brawler's Plate",
      "Bride's Gown",
      "Butcher's Cleaver",
      'Caduceus, Staff of Hermes',
      "Captain America's Shield",
    ].map((name, index) => ({
        ...cards.get(name),
        id: `slice-two-static-${index}`,
        ownerSeatId: 1,
      }))
    seats[0].battlefieldCards.push(...equipment)
    seats[0].manaCounters = {
      white: 100,
      blue: 100,
      black: 100,
      red: 100,
      green: 100,
      colorless: 100,
    }
    const state = createTurnState()
    for (const card of equipment) equipAndResolve(seats, state, 1, card.id, creature.id)

    const characteristics = deriveCardCharacteristics(creature, state.continuousEffects, seats, state)
    for (const keyword of [
      'Vigilance', 'Lifelink', 'Trample', 'Wither', 'Haste', 'First strike',
    ]) {
      expect(characteristics.keywords).toContain(keyword)
    }
    expect(characteristics.typeLine).toContain('Human')
    expect(characteristics.typeLine).toContain('Wizard')
  })

  it('creates a Treasure when Beamtown Beatstick deals combat damage to a battle', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const beatstick = { ...cards.get('Beamtown Beatstick'), ownerSeatId: 1 }
    const attacker = createCreature('slice-two-beamtown-attacker', { enteredTurnNumber: 0 })
    const battle = {
      id: 'slice-two-beamtown-battle',
      name: 'Test Battle',
      ownerSeatId: 2,
      type_line: 'Battle — Siege',
      keywords: [],
    }
    beatstick.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(attacker, beatstick)
    seats[1].battlefieldCards.push(battle)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      targetCardId: battle.id,
      combatDamage: true,
      amount: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card) => card.name === 'Treasure')).toHaveLength(1)
  })

  it('draws for each modified creature when Biorganic Carapace triggers', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const carapace = { ...cards.get('Biorganic Carapace'), ownerSeatId: 1 }
    const attacker = createCreature('slice-two-carapace-attacker', { enteredTurnNumber: 0 })
    const countered = createCreature('slice-two-carapace-countered', {
      plusOneCounters: 1,
      enteredTurnNumber: 0,
    })
    const unmodified = createCreature('slice-two-carapace-unmodified', { enteredTurnNumber: 0 })
    carapace.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(attacker, countered, unmodified, carapace)
    seats[0].mainDeck.push(
      { ...cards.get('Plains'), id: 'slice-two-carapace-draw-1' },
      { ...cards.get('Island'), id: 'slice-two-carapace-draw-2' },
    )
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      targetSeatId: 2,
      combatDamage: true,
      amount: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(2)
  })

  it('creates a Battle-Axe copy and a Job Select Hero for the relevant Equipment', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const axe = { ...cards.get('Bloodforged Battle-Axe'), ownerSeatId: 1 }
    const attacker = createCreature('slice-two-axe-attacker', { enteredTurnNumber: 0 })
    axe.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(attacker, axe)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      targetSeatId: 2,
      combatDamage: true,
      amount: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card) =>
      card.name === 'Bloodforged Battle-Axe' && card.isToken === true)).toHaveLength(1)

    const rod = { ...cards.get("Black Mage's Rod"), ownerSeatId: 1 }
    seats[0].handCards.push(rod)
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 1
    const castState = createTurnState()
    expect(castSpell(seats, castState, 1, rod.id, getCardSpellDefinition(rod)).ok).toBe(true)
    expect(resolveTopOfStack(seats, castState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    resolveEntryTriggers(seats, castState, 1, 'slice-two-job-select-unused')
    const equipped = seats[0].battlefieldCards.find((card) => card.id === rod.id)
    const hero = seats[0].battlefieldCards.find((card) => card.id === equipped?.attachedToCardId)
    expect(hero).toMatchObject({ name: 'Hero', type_line: 'Token Creature — Hero', isToken: true })

    const lifeBefore = seats[1].lifeTotal
    expect(queueTriggeredAbilities(seats, castState, [{
      type: 'spell-cast',
      spellType: 'Instant',
      sourceCardId: 'slice-two-noncreature-spell',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, castState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(lifeBefore - 1)
  })

  it('searches for a tapped basic land when Bitterthorn’s equipped creature attacks', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const bitterthorn = { ...cards.get("Bitterthorn, Nissa's Animus"), ownerSeatId: 1 }
    const attacker = createCreature('slice-two-bitterthorn-attacker', { enteredTurnNumber: 0 })
    const basicLand = {
      id: 'slice-two-bitterthorn-plains',
      name: 'Plains',
      type_line: 'Basic Land — Plains',
      keywords: [],
      ownerSeatId: 1,
    }
    bitterthorn.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(attacker, bitterthorn)
    seats[0].mainDeck.push(basicLand)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toContain(basicLand.id)
    expect(resolveLandcycling(seats[0], basicLand.id, Math.random, false, state, seats).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === basicLand.id)?.rotation).toBe(90)
  })

  it('taps a defending creature when Captain America’s Shield-equipped creature attacks', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const shield = { ...cards.get("Captain America's Shield"), ownerSeatId: 1 }
    const attacker = createCreature('slice-two-shield-attacker', { enteredTurnNumber: 0 })
    const defender = createCreature('slice-two-shield-defender', {
      ownerSeatId: 2,
      enteredTurnNumber: 0,
    })
    shield.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(attacker, shield)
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

  it('moves Bespoke Battlegarb at beginning of combat after two nonland entries', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const battlegarb = {
      ...cards.get('Bespoke Battlegarb'),
      id: 'slice-two-bespoke-battlegarb',
      ownerSeatId: 1,
      enteredTurnNumber: 1,
    }
    const oldCreature = createCreature('slice-two-bespoke-old', { enteredTurnNumber: 0 })
    const newCreature = createCreature('slice-two-bespoke-new', { enteredTurnNumber: 1 })
    const otherPermanent = {
      id: 'slice-two-bespoke-entry',
      name: 'Artifact',
      type_line: 'Artifact',
      ownerSeatId: 1,
      enteredTurnNumber: 1,
    }
    battlegarb.attachedToCardId = oldCreature.id
    seats[0].battlefieldCards.push(battlegarb, oldCreature, newCreature, otherPermanent)
    const state = createTurnState({ step: 'beginningOfCombat' })

    expect(queueTriggeredAbilities(seats, state, [
      {
        type: 'permanent-entered',
        cardId: newCreature.id,
        seatId: 1,
        typeLine: newCreature.type_line,
        scryfallUri: 'local://new-creature',
      },
      {
        type: 'permanent-entered',
        cardId: otherPermanent.id,
        seatId: 1,
        typeLine: otherPermanent.type_line,
        scryfallUri: 'local://artifact',
      },
    ], getBattlefieldTriggeredAbilities)).toBe(0)
    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(otherPermanent), 1)

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'beginning-of-combat',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: newCreature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(battlegarb.attachedToCardId).toBe(newCreature.id)
  })

  it('reflects damage from the equipped creature through Blazing Sunsteel', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sunsteel = { ...cards.get('Blazing Sunsteel'), ownerSeatId: 1 }
    const equipped = createCreature('slice-two-sunsteel-equipped', { enteredTurnNumber: 0 })
    const target = createCreature('slice-two-sunsteel-target', {
      ownerSeatId: 2,
      toughness: '10',
      enteredTurnNumber: 0,
    })
    const source = createCreature('slice-two-sunsteel-source', {
      ownerSeatId: 2,
      enteredTurnNumber: 0,
    })
    sunsteel.attachedToCardId = equipped.id
    seats[0].battlefieldCards.push(equipped, sunsteel)
    seats[1].battlefieldCards.push(target, source)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: source.id,
      targetCardId: equipped.id,
      amount: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(target.damageMarked).toBe(2)
  })

  it('requires a Bloodthirsty Blade-goated creature to attack if able', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Bloodthirsty Blade'), ownerSeatId: 1 }
    const goadedCreature = createCreature('slice-two-goaded-creature', {
      ownerSeatId: 2,
      enteredTurnNumber: 0,
    })
    seats[0].battlefieldCards.push(blade)
    seats[1].battlefieldCards.push(goadedCreature)
    seats[0].manaCounters.colorless = 1
    const equipState = createTurnState()
    const activation = activateKeywordAbility(seats, equipState, 1, blade.id, 'equip', goadedCreature.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, equipState, getBattlefieldTriggeredAbilities).ok).toBe(true)

    const attackState = createTurnState({
      turnNumber: 2,
      activeSeatId: 2,
      prioritySeatId: 2,
      step: 'declareAttackers',
    })
    expect(advanceCombatStep(seats, attackState, getBattlefieldTriggeredAbilities)).toMatchObject({
      ok: false,
      error: expect.stringContaining('must attack this combat'),
    })
  })

  it('sacrifices Candlestick to draw a card', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const candlestick = { ...cards.get('Candlestick'), ownerSeatId: 1 }
    const drawnCard = { id: 'slice-two-candlestick-draw', name: 'Drawn card', type_line: 'Sorcery' }
    seats[0].battlefieldCards.push(candlestick)
    seats[0].mainDeck.push(drawnCard)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const activation = activateLandAbility(seats, state, 1, candlestick.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(candlestick.id)
    expect(seats[0].handCards.map((card) => card.id)).toContain(drawnCard.id)
  })

  it('surveils two cards when a Candlestick-equipped creature attacks', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const candlestick = { ...cards.get('Candlestick'), ownerSeatId: 1 }
    const attacker = createCreature('slice-two-candlestick-attacker', { enteredTurnNumber: 0 })
    candlestick.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(attacker, candlestick)
    seats[0].mainDeck.push(
      { id: 'slice-two-surveil-1', name: 'Surveil card one', type_line: 'Sorcery' },
      { id: 'slice-two-surveil-2', name: 'Surveil card two', type_line: 'Sorcery' },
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
    expect(seats[0].pendingInspection).toBe('surveil')
    expect(seats[0].pendingInspectionCount).toBe(2)
  })

  it('prevents damage to Caduceus’s equipped creature while its controller has 30 life', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const caduceus = { ...cards.get('Caduceus, Staff of Hermes'), ownerSeatId: 1 }
    const creature = createCreature('slice-two-caduceus-target', { enteredTurnNumber: 0 })
    seats[0].battlefieldCards.push(caduceus, creature)
    seats[0].manaCounters.white = 2
    const state = createTurnState()
    equipAndResolve(seats, state, 1, caduceus.id, creature.id)

    const error = executeRuleInstruction(
      seats,
      state,
      { controllerSeatId: 2, sourceCardId: 'slice-two-damage-source' },
      compiled({ type: 'dealDamage', targetCardId: creature.id, amount: 3 }),
      [],
    )
    expect(error).toBeNull()
    expect(creature.damageMarked ?? 0).toBe(0)
    seats[0].lifeTotal = 29
    executeRuleInstruction(
      seats,
      state,
      { controllerSeatId: 2, sourceCardId: 'slice-two-damage-source' },
      compiled({ type: 'dealDamage', targetCardId: creature.id, amount: 3 }),
      [],
    )
    expect(creature.damageMarked).toBe(3)
  })

  it('returns Batterskull to its owner’s hand through its activated ability', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const batterskull = { ...cards.get('Batterskull'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(batterskull)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    const activation = activateLandAbility(seats, state, 1, batterskull.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards.map((card) => card.id)).toContain(batterskull.id)
  })
})

describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 3)', () => {
    it('loads all 30 slice cards from the local catalog', async () => {
      const cards = await loadCards()
      for (const name of cardsInSliceThree) {
        expect(cards.has(name), name).toBe(true)
      }
    })

    it.each(sliceThreePowerCases)('$name applies its attached power/toughness profile', async (testCase) => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const target = createCreature('slice-three-target', {
        ...(testCase.setup === 'citizen' ? { type_line: 'Creature — Citizen' } : {}),
        ...(testCase.setup === 'two-colors' || testCase.setup === 'three-colors'
          ? { colors: ['white', 'blue'] }
          : {}),
      })
      let entryChoiceCardId = target.id
      if (testCase.setup === 'cloak-library-top') {
        seats[0].mainDeck.push({
          ...cards.get('Grizzly Bears'),
          id: 'cryptic-coat-library-creature',
          ownerSeatId: 1,
          power: '2',
          toughness: '2',
        })
        entryChoiceCardId = 'cryptic-coat-library-creature'
      } else if (testCase.setup === 'manifest-dread') {
        seats[0].mainDeck.push(
          {
            id: 'conductive-machete-other-top-card',
            name: 'Other top card',
            type_line: 'Instant',
            mana_cost: '{U}',
            colors: ['blue'],
            keywords: [],
          },
          {
            ...cards.get('Grizzly Bears'),
            id: 'conductive-machete-library-creature',
            ownerSeatId: 1,
            power: '2',
            toughness: '2',
          },
        )
        entryChoiceCardId = 'conductive-machete-library-creature'
      }
      seats[0].battlefieldCards.push(target)
      seats[0].handCards.push(equipment)
      Object.assign(seats[0].manaCounters, {
        white: 20,
        blue: 20,
        black: 20,
        red: 20,
        green: 20,
        colorless: 20,
      })
      if (testCase.setup === 'three-colors') {
        seats[0].battlefieldCards.push({
          id: 'slice-three-red-permanent',
          type_line: 'Enchantment',
          colors: ['red'],
          name: 'Red permanent',
        })
      } else if (testCase.setup === 'extra-artifact') {
        seats[0].battlefieldCards.push({
          id: 'slice-three-extra-artifact',
          type_line: 'Artifact',
          name: 'Extra artifact',
        })
      } else if (testCase.setup === 'extra-creature') {
        seats[0].battlefieldCards.push(createCreature('slice-three-extra-creature'))
      }

      const state = createTurnState()
      castAndResolve(seats, state, 1, equipment)
      if (state.pendingKeywordChoice || state.stack.length > 0) {
        resolveEntryTriggers(seats, state, 1, entryChoiceCardId)
      }

      const battlefieldEquipment = seats[0].battlefieldCards.find((card) => card.id === equipment.id)
      const attachedTarget = testCase.target === 'token' || testCase.target === 'job-token'
        ? seats[0].battlefieldCards.find((card) =>
          card.id === battlefieldEquipment.attachedToCardId)
        : testCase.target === 'face-down-library-card'
          ? seats[0].battlefieldCards.find((card) =>
            card.id === battlefieldEquipment.attachedToCardId)
          : target
      expect(attachedTarget).toBeDefined()

      if (battlefieldEquipment.attachedToCardId !== attachedTarget.id) {
        equipAndResolve(
          seats,
          state,
          1,
          equipment.id,
          attachedTarget.id,
          testCase.equipCostIndex,
        )
      }

      const characteristics = deriveCardCharacteristics(attachedTarget, [], seats, state)
      expect(characteristics.power).toBe(testCase.power)
      expect(characteristics.toughness).toBe(testCase.toughness)
      if (testCase.setup === 'cloak-library-top') {
        expect(attachedTarget.isCloakedFaceDown).toBe(true)
        expect(characteristics.keywords).toContain('Ward')
        expect(getKeywordValue(attachedTarget, 'Ward')).toBe(2)
      }
      if (testCase.setup === 'manifest-dread') {
        expect(attachedTarget.isManifestedFaceDown).toBe(true)
        expect(characteristics.keywords).not.toContain('Ward')
      }
    })

    it('manifests one of two cards, puts the other in the graveyard, and turns a creature face up for its mana cost', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const equipment = { ...cards.get('Conductive Machete'), ownerSeatId: 1 }
      const otherCard = {
        id: 'manifest-dread-other-card',
        name: 'Other card',
        type_line: 'Instant',
        mana_cost: '{U}',
        colors: ['blue'],
        keywords: [],
      }
      const grizzlyBears = {
        ...cards.get('Grizzly Bears'),
        id: 'manifest-dread-grizzly-bears',
        ownerSeatId: 1,
        power: '2',
        toughness: '2',
      }
      seats[0].mainDeck.push(otherCard, grizzlyBears)
      seats[0].handCards.push(equipment)
      Object.assign(seats[0].manaCounters, {
        white: 20,
        blue: 20,
        black: 20,
        red: 20,
        green: 20,
        colorless: 20,
      })
      const state = createTurnState()

      castAndResolve(seats, state, 1, equipment)
      const pending = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(pending.ok, pending.error).toBe(true)
      expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(chooseOption|chooseObjects)$/)
      expect(state.pendingKeywordChoice?.decision?.options).toHaveLength(2)
      resolveEntryTriggers(seats, state, 1, grizzlyBears.id)

      const manifested = seats[0].battlefieldCards.find((card) => card.id === grizzlyBears.id)
      expect(manifested?.isManifestedFaceDown).toBe(true)
      expect(seats[0].graveyardCards).toContain(otherCard)
      expect(seats[0].battlefieldCards.find((card) => card.id === equipment.id)?.attachedToCardId)
        .toBe(grizzlyBears.id)
      expect(deriveCardCharacteristics(manifested, [], seats, state).power).toBe(4)
      expect(getCardKeywordAbilitySummary(manifested)?.disguise?.manaCost).toEqual({
        generic: 1,
        green: 1,
      })

      const turnFaceUp = activateKeywordAbility(
        seats,
        state,
        1,
        grizzlyBears.id,
        'disguise',
      )
      expect(turnFaceUp.ok, turnFaceUp.error).toBe(true)
      expect(manifested?.isFlipped).toBe(false)
      expect(manifested?.isManifestedFaceDown).toBeUndefined()
      expect(deriveCardCharacteristics(manifested, [], seats, state).power).toBe(4)
      expect(deriveCardCharacteristics(manifested, [], seats, state).keywords).not.toContain('Ward')
    })

    it('uses the single available card for Manifest dread and does nothing for an empty library', async () => {
      const cards = await loadCards()
      const onlyCard = {
        ...cards.get('Grizzly Bears'),
        id: 'manifest-dread-only-card',
        ownerSeatId: 1,
        power: '2',
        toughness: '2',
      }
      const oneCardSeats = createSeats()
      const machete = { ...cards.get('Conductive Machete'), ownerSeatId: 1 }
      oneCardSeats[0].mainDeck.push(onlyCard)
      oneCardSeats[0].handCards.push(machete)
      Object.assign(oneCardSeats[0].manaCounters, {
        white: 20,
        blue: 20,
        black: 20,
        red: 20,
        green: 20,
        colorless: 20,
      })
      const oneCardState = createTurnState()
      castAndResolve(oneCardSeats, oneCardState, 1, machete)
      const oneCardChoice = resolveTopOfStack(
        oneCardSeats,
        oneCardState,
        getBattlefieldTriggeredAbilities,
      )
      expect(oneCardChoice.ok, oneCardChoice.error).toBe(true)
      // The single available card is manifested without a prompt.
      expect(oneCardState.pendingKeywordChoice ?? null).toBeNull()
      resolveEntryTriggers(oneCardSeats, oneCardState, 1, onlyCard.id)
      expect(oneCardSeats[0].battlefieldCards.find((card) => card.id === onlyCard.id)
        ?.isManifestedFaceDown).toBe(true)
      expect(oneCardSeats[0].graveyardCards).toHaveLength(0)

      const emptySeats = createSeats()
      const coat = { ...cards.get('Cryptic Coat'), ownerSeatId: 1 }
      emptySeats[0].handCards.push(coat)
      Object.assign(emptySeats[0].manaCounters, {
        white: 20,
        blue: 20,
        black: 20,
        red: 20,
        green: 20,
        colorless: 20,
      })
      const emptyState = createTurnState()
      castAndResolve(emptySeats, emptyState, 1, coat)
      const emptyLibraryTrigger = resolveTopOfStack(
        emptySeats,
        emptyState,
        getBattlefieldTriggeredAbilities,
      )
      expect(emptyLibraryTrigger.ok, emptyLibraryTrigger.error).toBe(true)
      expect(emptyState.pendingKeywordChoice).toBeFalsy()
      expect(emptySeats[0].battlefieldCards).toHaveLength(1)
      expect(emptySeats[0].battlefieldCards[0].attachedToCardId).toBeUndefined()
    })

    it('restricts Equip Citizen and Equip Krishna, including the selected restricted cost', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const groundbreaker = { ...cards.get('Ceremonial Groundbreaker'), ownerSeatId: 1 }
      const chakrams = { ...cards.get("Dancer's Chakrams"), ownerSeatId: 1 }
      const nonCitizen = createCreature('not-a-citizen')
      const citizen = createCreature('citizen', { type_line: 'Creature — Citizen' })
      const nonKrishna = createCreature('not-krishna')
      const krishna = createCreature('krishna', { type_line: 'Creature — Krishna' })
      const changeling = createCreature('krishna-changeling', { keywords: ['Changeling'] })
      seats[0].battlefieldCards.push(
        groundbreaker, chakrams, nonCitizen, citizen, nonKrishna, krishna, changeling,
      )
      seats[0].manaCounters.colorless = 20
      seats[0].manaCounters.green = 20
      seats[0].manaCounters.white = 20
      const state = createTurnState()

      const rejectedCitizenCost = activateKeywordAbility(
        seats, state, 1, groundbreaker.id, 'equip', nonCitizen.id,
        undefined, undefined, undefined, undefined, undefined, undefined, 0,
      )
      expect(rejectedCitizenCost.ok).toBe(false)
      expect(rejectedCitizenCost.error).toContain('Citizen')
      const regularCost = activateKeywordAbility(
        seats, state, 1, groundbreaker.id, 'equip', nonCitizen.id,
        undefined, undefined, undefined, undefined, undefined, undefined, 1,
      )
      expect(regularCost.ok, regularCost.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)

      const rejectedKrishna = activateKeywordAbility(
        seats, state, 1, chakrams.id, 'equip', nonKrishna.id,
      )
      expect(rejectedKrishna.ok).toBe(false)
      expect(rejectedKrishna.error).toContain('Krishna')
      const validKrishna = activateKeywordAbility(
        seats, state, 1, chakrams.id, 'equip', krishna.id,
      )
      expect(validKrishna.ok, validKrishna.error).toBe(true)
      expect(state.stack.at(-1).targets[0].requireSubtype).toBe('Krishna')
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      const validChangeling = activateKeywordAbility(
        seats, state, 1, chakrams.id, 'equip', changeling.id,
      )
      expect(validChangeling.ok, validChangeling.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    })

    it("restricts Commander's Plate to commanders for its discounted Equip cost", async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const plate = { ...cards.get("Commander's Plate"), ownerSeatId: 1 }
      const commander = createCreature('commander-target')
      const ordinary = createCreature('ordinary-target')
      Object.assign(seats[0], { commanderCard: commander })
      seats[0].battlefieldCards.push(plate, commander, ordinary)
      seats[0].manaCounters.colorless = 20
      const state = createTurnState()

      const rejected = activateKeywordAbility(
        seats, state, 1, plate.id, 'equip', ordinary.id,
        undefined, undefined, undefined, undefined, undefined, undefined, 0,
      )
      expect(rejected.ok).toBe(false)
      expect(rejected.error).toContain('commander')
      const valid = activateKeywordAbility(
        seats, state, 1, plate.id, 'equip', commander.id,
        undefined, undefined, undefined, undefined, undefined, undefined, 0,
      )
      expect(valid.ok, valid.error).toBe(true)
      expect(state.stack.at(-1).targets[0].requireCommander).toBe(true)
      expect(state.stack.at(-1).targets[0].requireController).toBe(true)
    })

    it('reduces Crown of Gondor’s Equip cost while its controller is monarch', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const crown = { ...cards.get('Crown of Gondor'), ownerSeatId: 1 }
      const creature = createCreature('monarch-equip-target')
      seats[0].battlefieldCards.push(crown, creature)
      seats[0].manaCounters.colorless = 1
      const state = createTurnState()

      const withoutMonarchy = activateKeywordAbility(
        seats, state, 1, crown.id, 'equip', creature.id,
      )
      expect(withoutMonarchy.ok).toBe(false)

      state.monarchSeatId = 1
      const activation = activateKeywordAbility(seats, state, 1, crown.id, 'equip', creature.id)
      expect(activation.ok, activation.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(crown.attachedToCardId).toBe(creature.id)
    })

    it('offers Cranial Plating’s black attachment ability and regular Equip as separate costs', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const plating = { ...cards.get('Cranial Plating'), ownerSeatId: 1 }
      const creature = createCreature('cranial-plating-target')
      seats[0].battlefieldCards.push(plating, creature)
      seats[0].manaCounters.black = 2
      const state = createTurnState({ activeSeatId: 2, prioritySeatId: 1, step: 'endStep' })

      const activation = activateKeywordAbility(
        seats, state, 1, plating.id, 'equip', creature.id,
        undefined, undefined, undefined, undefined, undefined, undefined, 0,
      )
      expect(activation.ok, activation.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(plating.attachedToCardId).toBe(creature.id)
    })
})

describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 2)', () => {
  it.each(sliceTwoPowerCases)('$name applies its attached power/toughness profile', async (testCase) => {
    const cards = await loadCards()
    const seats = createSeats()
    const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
    const targetSeatId = testCase.target === 'opponent' ? 2 : 1
    const target = createCreature('slice-two-target', {
      ...(testCase.legendary ? { type_line: 'Legendary Creature — Test' } : {}),
      ...(testCase.setup === 'bearded-axe' ? { type_line: 'Creature — Dwarf' } : {}),
    })
    seats[targetSeatId - 1].battlefieldCards.push(target)
    seats[0].handCards.push(equipment)
    Object.assign(seats[0].manaCounters, {
      white: 20,
      blue: 20,
      black: 20,
      red: 20,
      green: 20,
      colorless: 20,
    })

    if (testCase.setup === 'bearded-axe') {
      seats[0].battlefieldCards.push({
        id: 'slice-two-vehicle',
        type_line: 'Artifact — Vehicle',
        keywords: [],
        name: 'Test Vehicle',
      })
    } else if (testCase.setup === 'two-lands') {
      seats[0].battlefieldCards.push(
        { id: 'slice-two-land-a', type_line: 'Land', name: 'Land A' },
        { id: 'slice-two-land-b', type_line: 'Land', name: 'Land B' },
      )
    } else if (testCase.setup === 'grooms-finerry') {
      const otherCreature = createCreature('groom-target')
      seats[0].battlefieldCards.push(otherCreature, {
        id: 'grooms-finerry',
        name: "Groom's Finery",
        type_line: 'Artifact — Equipment',
        attachedToCardId: otherCreature.id,
      })
    } else if (testCase.setup === 'life-30') {
      seats[0].lifeTotal = 30
    }

    let entryTriggerTargetCardId = target.id
    if (equipment.name === 'Bespoke Bō') {
      const returnTarget = {
        id: 'bespoke-bo-return-target',
        name: 'Return Target Artifact',
        type_line: 'Artifact',
        ownerSeatId: 1,
        keywords: [],
        rotation: 0,
      }
      seats[0].battlefieldCards.push(returnTarget)
      entryTriggerTargetCardId = returnTarget.id
    }

    const state = createTurnState()
    castAndResolve(seats, state, 1, equipment)
    if (state.pendingKeywordChoice || state.stack.length > 0) {
      resolveEntryTriggers(seats, state, 1, entryTriggerTargetCardId)
    }

    let attachedEquipment = seats.flatMap((seat) => seat.battlefieldCards)
      .find((card) => card.id === equipment.id)
    const attachedTarget = testCase.target === 'token'
      ? seats[0].battlefieldCards.find((card) => card.isToken === true)
      : testCase.target === 'job-token'
        ? seats[0].battlefieldCards.find((card) => card.isToken === true)
        : target
    expect(attachedTarget).toBeDefined()
    if (attachedEquipment.attachedToCardId !== attachedTarget.id) {
      if (testCase.target === 'opponent') {
        const activation = activateKeywordAbility(
          seats,
          state,
          1,
          equipment.id,
          'equip',
          attachedTarget.id,
        )
        expect(activation.ok, activation.error).toBe(true)
        expect(JSON.stringify(state.stack.at(-1).instructions)).toContain('"controller":"opponents"')
        expect(isLegalTarget(
          seats,
          state,
          state.stack.at(-1).targets[0],
          state.stack.at(-1).controllerSeatId,
          state.stack.at(-1).cardSnapshot,
        )).toBe(true)
        const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        expect(resolution.ok, resolution.error).toBe(true)
      } else {
        equipAndResolve(
          seats,
          state,
          1,
          equipment.id,
          attachedTarget.id,
          testCase.equipCostIndex,
        )
      }
    }
    attachedEquipment = seats.flatMap((seat) => seat.battlefieldCards)
      .find((card) => card.id === equipment.id)
    expect(attachedEquipment.attachedToCardId).toBe(attachedTarget.id)
    const characteristics = deriveCardCharacteristics(attachedTarget, [], seats, state)
    expect(characteristics.power).toBe(testCase.power)
    expect(characteristics.toughness).toBe(testCase.toughness)
  })

  it('restricts Blackblade Reforged’s legendary Equip cost through resolution', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Blackblade Reforged'), ownerSeatId: 1 }
    const creature = createCreature('nonlegendary')
    seats[0].battlefieldCards.push(blade, creature)
    seats[0].manaCounters.colorless = 10
    const state = createTurnState()

    const invalid = activateKeywordAbility(
      seats, state, 1, blade.id, 'equip', creature.id, undefined, undefined, undefined, undefined,
      undefined, undefined, 0,
    )
    expect(invalid.ok).toBe(false)
    expect(invalid.error).toContain('legendary creature')

    const validAlternate = activateKeywordAbility(
      seats, state, 1, blade.id, 'equip', creature.id, undefined, undefined, undefined, undefined,
      undefined, undefined, 1,
    )
    expect(validAlternate.ok, validAlternate.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === blade.id).attachedToCardId)
      .toBe(creature.id)

    const legendary = createCreature('legendary-target', {
      type_line: 'Legendary Creature — Test',
    })
    seats[0].battlefieldCards.push(legendary)
    const validLegendary = activateKeywordAbility(
      seats, state, 1, blade.id, 'equip', legendary.id, undefined, undefined, undefined, undefined,
      undefined, undefined, 0,
    )
    expect(validLegendary.ok, validLegendary.error).toBe(true)
    expect(state.stack.at(-1).targets[0].requireLegendary).toBe(true)

    legendary.type_line = 'Creature — Test'
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === blade.id).attachedToCardId)
      .toBe(creature.id)
  })

  it('pays Bloodthorn Flail’s alternate equip cost by discarding a card', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const flail = { ...cards.get('Bloodthorn Flail'), ownerSeatId: 1 }
    const creature = createCreature('flail-target')
    const discard = { id: 'equip-discard', name: 'Discarded card', type_line: 'Instant', ownerSeatId: 1 }
    seats[0].battlefieldCards.push(flail, creature)
    seats[0].handCards.push(discard)
    const state = createTurnState()

    const activation = activateKeywordAbility(
      seats, state, 1, flail.id, 'equip', creature.id, undefined, undefined, undefined, undefined,
      discard.id, undefined, 1,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(discard.id)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === flail.id).attachedToCardId)
      .toBe(creature.id)
  })

  it('rejects Bloodthirsty Blade targets controlled by its activator', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Bloodthirsty Blade'), ownerSeatId: 1 }
    const creature = createCreature('own-creature')
    seats[0].battlefieldCards.push(blade, creature)
    seats[0].manaCounters.generic = 2
    const state = createTurnState()

    const activation = activateKeywordAbility(
      seats, state, 1, blade.id, 'equip', creature.id,
    )
    expect(activation.ok).toBe(false)
    expect(activation.error).toContain('opponent')
  })

})

describe('Commander artifact Equipment and attachment cohort: slice 3 rules mechanics', () => {
  it("creates Captain's Claws' token attacking the same defender", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const equipment = { ...cards.get("Captain's Claws"), ownerSeatId: 1 }
    const attacker = createCreature('captains-claws-attacker')
    equipment.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(equipment, attacker)
    const state = createTurnState()
    const event = {
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }

    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const token = seats[0].battlefieldCards.find((card) =>
      card.name === 'Kor Ally' && card.isToken === true)
    expect(token?.rotation).toBe(90)
    expect(state.attackers).toContainEqual({ cardId: token?.id, defenderSeatId: 2 })
  })

  it('uses Conjurer’s Mantle to exile an optional creature sharing the attacker’s type', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const mantle = { ...cards.get("Conjurer's Mantle"), ownerSeatId: 1 }
    const attacker = createCreature('mantle-attacker', {
      type_line: 'Creature — Elf Warrior',
    })
    const goblin = {
      id: 'mantle-nonmatching-creature',
      type_line: 'Creature — Goblin Rogue',
      keywords: [],
    }
    const elf = {
      id: 'mantle-matching-creature',
      type_line: 'Creature — Elf Druid',
      keywords: [],
    }
    mantle.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(mantle, attacker)
    seats[0].mainDeck.push(goblin, elf)
    const state = createTurnState()
    const event = {
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
      targetSeatId: 2,
    }

    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities)).toBe(1)
    const pending = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(pending.ok, pending.error).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: { value: string }) => option.value))
      .toEqual([elf.id, 'decline'])
    const choice = resolvePendingKeywordChoice(seats, state, 1, { value: elf.id })
    expect(choice.ok, choice.error).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].exileCards.map((card) => card.id)).toContain(elf.id)
    expect(seats[0].mainDeck.map((card) => card.id)).toContain(goblin.id)
  })

  it('creates and attaches Cori-Steel Cutter’s Monk on the controller’s second spell', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const cutter = { ...cards.get('Cori-Steel Cutter'), ownerSeatId: 1 }
    const oldTarget = createCreature('cori-steel-old-target')
    cutter.attachedToCardId = oldTarget.id
    seats[0].battlefieldCards.push(cutter, oldTarget)
    const state = createTurnState()

    const firstSpell = { type: 'spell-cast', cardId: 'first-spell', seatId: 1 }
    const secondSpell = { type: 'spell-cast', cardId: 'second-spell', seatId: 1 }
    state.spellCastCountsBySeatThisTurn = { 1: 1 }
    expect(queueTriggeredAbilities(
      seats, state, [firstSpell], getBattlefieldTriggeredAbilities,
    )).toBe(0)
    state.spellCastCountsBySeatThisTurn = { 1: 2 }
    expect(queueTriggeredAbilities(
      seats, state, [secondSpell], getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const monk = seats[0].battlefieldCards.find((card) =>
      card.name === 'Monk' && card.isToken === true)
    expect(monk).toBeDefined()
    expect(cutter.attachedToCardId).toBe(monk?.id)
    expect(deriveCardCharacteristics(monk, [], seats, state).keywords).toContain('Prowess')
  })

  it('prevents an opponent from casting spells during the attached Flail controller’s turn', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const flail = { ...cards.get("Conqueror's Flail"), ownerSeatId: 1 }
    const creature = createCreature('conquerors-flail-target')
    flail.attachedToCardId = creature.id
    const opt = { ...cards.get('Opt'), id: 'flail-opponent-opt', ownerSeatId: 2 }
    seats[0].battlefieldCards.push(flail, creature)
    seats[1].handCards.push(opt)
    seats[1].manaCounters.blue = 1
    const state = createTurnState({ prioritySeatId: 2 })

    const cast = castSpell(
      seats,
      state,
      2,
      opt.id,
      getCardSpellDefinition(opt),
      {},
      getBattlefieldTriggeredAbilities,
    )
    expect(cast.ok).toBe(false)
    expect(cast.error).toContain('Conqueror’s Flail')
    expect(seats[1].handCards).toContain(opt)
  })

  it("casts Concealed Weapon face down as a creature with Disguise", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const weapon = { ...cards.get('Concealed Weapon'), ownerSeatId: 1 }
    seats[0].handCards.push(weapon)
    seats[0].manaCounters.colorless = 2
    seats[0].manaCounters.red = 1
    const state = createTurnState()

    expect(castSpell(
      seats,
      state,
      1,
      weapon.id,
      getCardSpellDefinition(weapon),
      {},
      getBattlefieldTriggeredAbilities,
      { disguise: true },
    ).ok).toBe(true)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    const disguised = seats[0].battlefieldCards.find((card) => card.id === weapon.id)
    expect(disguised?.isDisguisedFaceDown).toBe(true)
    expect(deriveCardCharacteristics(disguised, [], seats, state).typeLine)
      .toContain('Creature')
  })

  it("creates Citizen's Crowbar's Citizen and sacrifices the Equipment to destroy a target", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const crowbar = { ...cards.get("Citizen's Crowbar"), ownerSeatId: 1 }
    seats[0].handCards.push(crowbar)
    Object.assign(seats[0].manaCounters, { white: 1, colorless: 4 })
    const state = createTurnState()

    castAndResolve(seats, state, 1, crowbar)
    const citizen = seats[0].battlefieldCards.find((card) =>
      card.name === 'Citizen' && card.isToken === true)
    expect(crowbar.attachedToCardId).toBe(citizen?.id)
    const target = {
      id: 'crowbar-target-artifact',
      name: 'Target artifact',
      type_line: 'Artifact',
      ownerSeatId: 2,
    }
    seats[1].battlefieldCards.push(target)
    seats[0].manaCounters.white = 1
    const activation = activateLandAbility(seats, state, 1, crowbar.id, 0, target.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].graveyardCards.some((card) => card.id === crowbar.id)).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContain(target)
  })

  it('taps the Cement Shoes creature at end step and keeps it tapped on untap', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const shoes = { ...cards.get('Cement Shoes'), ownerSeatId: 1 }
    const creature = createCreature('cement-shoes-target')
    seats[0].battlefieldCards.push(shoes, creature)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    equipAndResolve(seats, state, 1, shoes.id, creature.id)
    expect(creature.attachedEquipmentModifiersBySourceId?.[shoes.id])
      .toEqual(expect.objectContaining({ doesNotUntapWhileAttached: true }))
    const event = { type: 'turn-end-step-begins', seatId: 1 }

    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.stack.at(-1)?.instructions).toContainEqual(legacy({
      type: 'tapPermanent',
      targetCardId: 'attachedToSource',
    }))
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(resolution.pendingKeywordChoice).not.toBe(true)
    expect(creature.rotation).toBe(90)
    beginTurn(seats, state, 1)
    expect(creature.rotation).toBe(90)
  })

  it('makes a Cryptic Coat creature unblockable and returns the Coat to its owner’s hand', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const coat = { ...cards.get('Cryptic Coat'), ownerSeatId: 1 }
    const creature = createCreature('cryptic-coat-target')
    coat.attachedToCardId = creature.id
    seats[0].battlefieldCards.push(coat, creature)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    executeRuleInstruction(
      seats,
      state,
      { sourceCardId: coat.id, controllerSeatId: 1 },
      attachTo(creature.id),
      [],
    )
    const characteristics = deriveCardCharacteristics(creature, [], seats, state)

    expect(characteristics.keywords).toContain("Can't be blocked")
    const activation = activateLandAbility(seats, state, 1, coat.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards.some((card) => card.id === coat.id)).toBe(true)
    expect(creature.attachedEquipmentModifiersBySourceId?.[coat.id]).toBeUndefined()
  })

  it('only queues Crown of Gondor’s monarch trigger for a legendary creature while no one is monarch', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const crown = { ...cards.get('Crown of Gondor'), ownerSeatId: 1 }
    const legendary = createCreature('crown-legendary', {
      type_line: 'Legendary Creature — Human',
    })
    seats[0].battlefieldCards.push(crown, legendary)
    const state = createTurnState()
    const event = {
      type: 'permanent-entered',
      cardId: legendary.id,
      seatId: 1,
    }

    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities)).toBe(1)
    state.stack.length = 0
    state.monarchSeatId = 2
    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities)).toBe(0)
  })

  it("applies Commander's Plate protection against colors outside both commander identities", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const plate = { ...cards.get("Commander's Plate"), ownerSeatId: 1 }
    const creature = createCreature('plates-commander-target')
    const commander = { ...createCreature('white-commander'), color_identity: ['W'] }
    const partner = { ...createCreature('blue-partner'), color_identity: ['U'] }
    Object.assign(seats[0], {
      commanderCard: commander,
      partnerCommanderCard: partner,
    })
    seats[0].battlefieldCards.push(plate, creature)
    executeRuleInstruction(
      seats,
      createTurnState(),
      { controllerSeatId: 1, sourceCardId: plate.id },
      attachTo(creature.id),
      [],
    )

    const characteristics = deriveCardCharacteristics(creature, [], seats, createTurnState())
    expect(characteristics.keywords).toContain('Protection from black')
    expect(characteristics.keywords).not.toContain('Protection from white')
    expect(characteristics.keywords).not.toContain('Protection from blue')
  })

  it('grants bonuses from Dancer’s Chakrams to the controller’s partner commander', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const chakrams = { ...cards.get("Dancer's Chakrams"), ownerSeatId: 1 }
    const primary = createCreature('chakrams-primary-commander')
    const partner = createCreature('chakrams-partner-commander')
    const krishna = createCreature('chakrams-krishna', {
      type_line: 'Creature — Krishna',
    })
    Object.assign(seats[0], { commanderCard: primary, partnerCommanderCard: partner })
    seats[0].battlefieldCards.push(chakrams, primary, partner, krishna)
    executeRuleInstruction(
      seats,
      createTurnState(),
      { controllerSeatId: 1, sourceCardId: chakrams.id },
      attachTo(krishna.id),
      [],
    )

    const characteristics = deriveCardCharacteristics(partner, [], seats, createTurnState())
    expect(characteristics.power).toBe(4)
    expect(characteristics.toughness).toBe(4)
    expect(characteristics.keywords).toContain('Lifelink')
  })
})

