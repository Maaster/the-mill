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
  cardsInSliceTwentyTwo,
  cardsInSliceTwentyThree,
  cardsInSliceTwentyFour,
  cardsInSliceTwentyFive,
  cardsInSliceTwentySix,
  cardsInIssue159,
  loadCards,
  castAndResolve,
  equipAndResolve,
  resolveEntryTriggers,
} from './support/artifact-equipment-helpers'

describe('Commander artifact Equipment and attachment cohort: other equipment and attachment', () => {
  it('loads the slice cards with structured spell and Equipment profiles', async () => {
    const cards = await loadCards()
    expect(cardsInSliceTwentyFive).toHaveLength(18)
    expect(new Set(cardsInSliceTwentyFive).size).toBe(18)
    for (const name of cardsInSliceTwentyFive) {
      expect(cards.get(name), name).toBeDefined()
      expect(getCardSpellDefinition(cards.get(name)), name).toBeTruthy()
    }
    for (const name of [
      'Aettir and Priwen',
      'Belt of Giant Strength',
      'Blade of the Bloodchief',
      'Bronze Cudgels',
      'Demonspine Whip',
      'Echo Circlet',
      'Hand of Vecna',
      'Hedron Matrix',
      "Illusionist's Bracers",
      'Nemesis Mask',
      'Neurok Stealthsuit',
      'Opaline Bracers',
      'Peregrine Mask',
      "Sting, Bilbo's Sword",
    ]) {
      expect(getCardKeywordAbilitySummary(cards.get(name))?.equip, name).toBeTruthy()
    }
    expect(getCardSpellDefinition(cards.get("Sting, Bilbo's Sword"))?.speed).toBe('instant')
  })

  it('puts a second counter on the equipped Vampire when a creature dies', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Blade of the Bloodchief'), ownerSeatId: 1 }
    const vampire = createCreature('bloodchief-vampire', { type_line: 'Creature — Vampire' })
    seats[0].battlefieldCards.push(blade, vampire)
    blade.attachedToCardId = vampire.id
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-died',
      cardId: 'bloodchief-dead-creature',
      seatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(vampire.plusOneCounters).toBe(2)
  })

  it('checks Blade of the Bloodchief’s Vampire condition as its trigger resolves', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Blade of the Bloodchief'), ownerSeatId: 1 }
    const creature = createCreature('bloodchief-changing-type', { type_line: 'Creature — Vampire' })
    seats[0].battlefieldCards.push(blade, creature)
    blade.attachedToCardId = creature.id
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-died',
      cardId: 'bloodchief-dead-creature-two',
      seatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    creature.type_line = 'Creature — Test'
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(1)
  })

  it('grants the equipped creature Demonspine Whip’s X-cost pump ability', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const whip = { ...cards.get('Demonspine Whip'), ownerSeatId: 1 }
    const creature = createCreature('demonspine-equipped')
    seats[0].battlefieldCards.push(whip, creature)
    whip.attachedToCardId = creature.id
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    expect(getCardActivatedAbilityDefinition(creature, seats)?.activatedAbilities?.[0])
      .toMatchObject({
        kind: 'ruleSequence',
        manaCostX: true,
        requiresCreatureSource: true,
        instructions: [expect.objectContaining({
          type: 'effectProgram',
          program: expect.arrayContaining([expect.objectContaining({ op: 'modify' })]),
        })],
      })
    const activation = activateLandAbility(seats, state, 1, creature.id, 0, undefined, 3)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).power).toBe(5)
  })

  it('grants block capacity and combat keywords through Equipment attachment', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const circlet = { ...cards.get('Echo Circlet'), ownerSeatId: 1 }
    const mask = { ...cards.get('Peregrine Mask'), ownerSeatId: 1 }
    const creature = createCreature('slice-twenty-five-equipped')
    seats[0].battlefieldCards.push(circlet, mask, creature)
    circlet.attachedToCardId = creature.id
    mask.attachedToCardId = creature.id
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()
    equipAndResolve(seats, state, 1, circlet.id, creature.id)
    equipAndResolve(seats, state, 1, mask.id, creature.id)

    expect(deriveCardCharacteristics(creature, [], seats, state)).toMatchObject({
      canBlockAdditional: true,
    })
    expect(deriveCardCharacteristics(creature, [], seats, state).keywords).toEqual(
      expect.arrayContaining(['Defender', 'Flying', 'First strike']),
    )
  })

  it('phases out a target creature with Haystack', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const haystack = { ...cards.get('Haystack'), ownerSeatId: 1 }
    const creature = createCreature('haystack-target')
    seats[0].battlefieldCards.push(haystack, creature)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const activation = activateLandAbility(seats, state, 1, haystack.id, 0, creature.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card) => card.id === creature.id)).toBe(false)
    expect(seats[0].phasedOutPermanentGroups?.[0]?.cards.map((entry) => entry.card.id))
      .toContain(creature.id)
  })

  it('returns a creature and its attached Auras with Portal of Sanctuary', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const portal = { ...cards.get('Portal of Sanctuary'), ownerSeatId: 1 }
    const creature = createCreature('portal-target')
    const aura = {
      id: 'portal-aura',
      name: 'Portal Aura',
      ownerSeatId: 1,
      type_line: 'Enchantment — Aura',
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(portal, creature, aura)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    const activation = activateLandAbility(seats, state, 1, portal.id, 0, creature.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards.map((card) => card.id)).toEqual([aura.id, creature.id])
  })

  it('returns only its controller’s attached Auras with Essence Reliquary', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const reliquary = { ...cards.get('Essence Reliquary'), ownerSeatId: 1 }
    const creature = createCreature('reliquary-target')
    const ownAura = {
      id: 'reliquary-own-aura',
      name: 'Own Aura',
      ownerSeatId: 1,
      type_line: 'Enchantment — Aura',
      attachedToCardId: creature.id,
    }
    const otherAura = {
      id: 'reliquary-other-aura',
      name: 'Other Aura',
      ownerSeatId: 2,
      type_line: 'Enchantment — Aura',
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(reliquary, creature, ownAura)
    seats[1].battlefieldCards.push(otherAura)
    const state = createTurnState()

    const activation = activateLandAbility(seats, state, 1, reliquary.id, 0, creature.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards.map((card) => card.id)).toEqual([ownAura.id, creature.id])
    expect(seats[1].graveyardCards.some((card) => card.id === otherAura.id)).toBe(true)
  })

  it('attaches Neurok Stealthsuit at instant speed and grants shroud', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const suit = { ...cards.get('Neurok Stealthsuit'), ownerSeatId: 1 }
    const creature = createCreature('stealthsuit-target')
    seats[0].battlefieldCards.push(suit, creature)
    seats[0].manaCounters.blue = 2
    const state = createTurnState()

    const activation = activateLandAbility(seats, state, 1, suit.id, 0, creature.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(suit.attachedToCardId).toBe(creature.id)
    expect(deriveCardCharacteristics(creature, [], seats, state).keywords).toContain('Shroud')
  })

  it('applies Opaline Bracers Sunburst counters as its scaling bonus', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const bracers = { ...cards.get('Opaline Bracers'), ownerSeatId: 1 }
    const creature = createCreature('opaline-equipped')
    seats[0].handCards.push(bracers)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.red = 1
    const castState = createTurnState()
    const battlefieldBracers = castAndResolve(seats, castState, 1, bracers)
    expect(battlefieldBracers?.chargeCounters).toBe(4)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 2
    const equipState = createTurnState()
    equipAndResolve(seats, equipState, 1, battlefieldBracers!.id, creature.id)
    expect(deriveCardCharacteristics(creature, [], seats, equipState)).toMatchObject({
      power: 6,
      toughness: 6,
    })
  })

  describe('Commander artifact Equipment and attachment cohort: token and resource creation', () => {
    it('tracks the six cards completed by issue 159 in this delivery slice', () => {
      expect(cardsInIssue159).toHaveLength(6)
      expect(new Set(cardsInIssue159).size).toBe(6)
    })

    it('exposes each remaining printed ability through its local rules profile', async () => {
      const cards = await loadCards()
      const blade = getCardRuleDefinition(cards.get('Blade of Shared Souls'))
      expect(blade?.triggeredAbilities?.[0]).toMatchObject({
        eventType: 'permanent-became-attached',
        // The copy effect is an effect program at the source.
        instructions: [expect.objectContaining({ type: 'effectProgram', program: [
          expect.objectContaining({ op: 'mark', mark: 'attachedCreatureCopiesControlledCreature' })] })],
      })
      const pan = getCardRuleDefinition(cards.get('Field-Tested Frying Pan'))
      expect(pan?.keywordAbilities?.equip?.grantedTriggeredAbilities?.[0]).toMatchObject({
        eventType: 'life-changed',
        requiresLifeGainEvent: true,
        instructions: [expect.objectContaining({ type: 'effectProgram', amount: 'eventLifeGain' })],
      })
      const pole = getCardRuleDefinition(cards.get('Fishing Pole'))
      expect(pole?.keywordAbilities?.equip?.grantedActivatedAbilities?.[0]?.instructions?.[0]?.program?.[0])
        .toMatchObject({ op: 'addCounters', counterType: 'bait' })
      expect(JSON.stringify(pole?.keywordAbilities?.equip?.grantedTriggeredAbilities?.[0]?.instructions?.[0]))
        .toContain('"counterType":"bait"')
      const jet = getCardRuleDefinition(cards.get('Junk Jet'))
      expect(jet?.activatedAbilities?.[0]).toMatchObject({
        additionalPermanentCost: { action: 'sacrifice', filter: 'artifact', count: 1 },
        instructions: [expect.objectContaining({ type: 'effectProgram' })],
      })
      expect(getCardRuleDefinition(cards.get('Mirrormind Crown')))
        .toMatchObject({ replacementEffects: [{ eventType: 'token-creation',
          operation: { type: 'replaceWithAttachedCreatureCopies' } }] })
      expect(getCardRuleDefinition(cards.get('C.A.M.P.'))?.triggeredAbilities?.[0]?.instructions)
        .toEqual(expect.arrayContaining([
          expect.objectContaining({ type: 'effectProgram', manaColors: 'eventManaColors' }),
        ]))
    })

    it('loads all 10 cards and resolves their local spell profiles', async () => {
      const cards = await loadCards()
      expect(cardsInSliceTwentySix).toHaveLength(10)
      expect(new Set(cardsInSliceTwentySix).size).toBe(10)
      for (const name of cardsInSliceTwentySix) {
        expect(cards.get(name), name).toBeDefined()
        expect(getCardSpellDefinition(cards.get(name)), name).toBeTruthy()
      }
      expect(getCardSpellDefinition(cards.get('Bonehoard'))?.livingWeapon).toBeTruthy()
      for (const name of [
        'Blade of Shared Souls',
        'Bonehoard',
        'Cranial Ram',
        'Field-Tested Frying Pan',
        'Fishing Pole',
        'Junk Jet',
        'Mask of Immolation',
        'Mirrormind Crown',
        'Tangleweave Armor',
      ]) {
        expect(getCardKeywordAbilitySummary(cards.get(name))?.equip, name).toBeTruthy()
      }
      expect(getCardKeywordAbilitySummary(cards.get('C.A.M.P.'))?.fortify).toBeTruthy()
    })

    it('creates Food and a Halfling and attaches Field-Tested Frying Pan to it', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const pan = { ...cards.get('Field-Tested Frying Pan'), ownerSeatId: 1 }
      seats[0].handCards.push(pan)
      seats[0].manaCounters.white = 1
      seats[0].manaCounters.colorless = 2
      const state = createTurnState()

      expect(castSpell(seats, state, 1, pan.id, getCardSpellDefinition(pan)).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      resolveEntryTriggers(seats, state, 1, 'frying-pan-halfling-choice')
      const battlefieldPan = seats[0].battlefieldCards.find((card) => card.id === pan.id)
      const halfling = seats[0].battlefieldCards.find((card) =>
        card.id === battlefieldPan?.attachedToCardId)
      expect(battlefieldPan?.attachedToCardId).toBe(halfling?.id)
      expect(halfling?.name).toBe('Halfling')
      expect(seats[0].battlefieldCards.filter((card) => card.name === 'Food')).toHaveLength(1)
    })

    it('creates the printed Rebel, Germ, and Junk tokens for the slice Equipment', async () => {
      const cards = await loadCards()
      const cases = [
        { name: 'Blade of Shared Souls', tokenName: 'Rebel', attached: true },
        { name: 'Bonehoard', tokenName: 'Germ', attached: true },
        { name: 'Cranial Ram', tokenName: 'Germ', attached: true },
        { name: 'Junk Jet', tokenName: 'Junk', attached: false },
        { name: 'Tangleweave Armor', tokenName: 'Germ', attached: true },
      ]

      for (const testCase of cases) {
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
        if (testCase.name === 'Bonehoard') {
          seats[0].graveyardCards.push({ id: 'bonehoard-test-creature', type_line: 'Creature' })
        }
        if (testCase.name === 'Tangleweave Armor') {
          seats[0].commanderCard = { cmc: 1, mana_cost: '{1}' }
        }
        const state = createTurnState()

        expect(castSpell(
          seats,
          state,
          1,
          equipment.id,
          getCardSpellDefinition(equipment),
        ).ok, testCase.name).toBe(true)
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok)
          .toBe(true)
        resolveEntryTriggers(seats, state, 1, `${equipment.id}-token-choice`)
        const battlefieldEquipment = seats[0].battlefieldCards.find((card) =>
          card.id === equipment.id)
        if (testCase.attached) {
          const token = seats[0].battlefieldCards.find((card) =>
            card.id === battlefieldEquipment?.attachedToCardId)
          expect(token?.name, testCase.name).toBe(testCase.tokenName)
        } else {
          expect(seats[0].battlefieldCards.some((card) => card.name === testCase.tokenName))
            .toBe(true)
        }
      }
    })

    it('scales Bonehoard, Cranial Ram, and Tangleweave Armor from their defined resources', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const state = createTurnState()
      const bonehoard = { ...cards.get('Bonehoard'), ownerSeatId: 1 }
      const ram = { ...cards.get('Cranial Ram'), ownerSeatId: 1 }
      const armor = { ...cards.get('Tangleweave Armor'), ownerSeatId: 1 }
      const bonehoardCreature = createCreature('bonehoard-equipped')
      const ramCreature = createCreature('cranial-ram-equipped')
      const armorCreature = createCreature('tangleweave-equipped')
      seats[0].graveyardCards.push(
        { id: 'bonehoard-creature-one', type_line: 'Creature — Test' },
        { id: 'bonehoard-land', type_line: 'Basic Land — Forest' },
      )
      seats[1].graveyardCards.push({ id: 'bonehoard-creature-two', type_line: 'Creature — Test' })
      seats[0].commanderCard = { cmc: 7, mana_cost: '{5}{G}{G}' }
      seats[0].partnerCommanderCard = { cmc: 5, mana_cost: '{3}{G}{G}' }
      seats[0].battlefieldCards.push(
        bonehoard,
        bonehoardCreature,
        ram,
        ramCreature,
        { id: 'ram-extra-artifact', type_line: 'Artifact' },
        armor,
        armorCreature,
      )
      seats[0].manaCounters.colorless = 8
      equipAndResolve(seats, state, 1, bonehoard.id, bonehoardCreature.id)
      equipAndResolve(seats, state, 1, ram.id, ramCreature.id)
      equipAndResolve(seats, state, 1, armor.id, armorCreature.id)

      expect(deriveCardCharacteristics(bonehoardCreature, [], seats, state))
        .toMatchObject({ power: 4, toughness: 4 })
      expect(deriveCardCharacteristics(ramCreature, [], seats, state))
        .toMatchObject({ power: 6, toughness: 3 })
      expect(deriveCardCharacteristics(armorCreature, [], seats, state))
        .toMatchObject({ power: 9, toughness: 9 })
    })

    it('fortifies a land with C.A.M.P. and adds a counter when the land produces mana', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const camp = { ...cards.get('C.A.M.P.'), ownerSeatId: 1 }
      const land: any = {
        id: 'camp-forest',
        name: 'Forest',
        ownerSeatId: 1,
        type_line: 'Basic Land — Forest',
        keywords: [],
        rotation: 0,
      }
      const creature = createCreature('camp-trigger-target', { colors: ['G'] })
      seats[0].handCards.push(camp)
      seats[0].battlefieldCards.push(land, creature)
      seats[0].manaCounters.colorless = 6
      const state = createTurnState()

      expect(castSpell(seats, state, 1, camp.id, getCardSpellDefinition(camp)).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      const fortifyActivation = activateKeywordAbility(seats, state, 1, camp.id, 'fortify', land.id)
      expect(fortifyActivation.ok, fortifyActivation.error).toBe(true)
      const fortifyResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(fortifyResolution.ok, fortifyResolution.error).toBe(true)
      const mana = tapBasicLandForMana(seats, state, 1, land.id)
      expect(mana.ok, mana.error).toBe(true)
      const triggers = flatBattlefieldTriggers(seats, mana.events, state)
      const queued = queueTriggeredAbilities(seats, state, mana.events, triggers)
      expect(queued).toBe(1)
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(creature.plusOneCounters).toBe(1)
      const junk = seats[0].battlefieldCards.find((card) => card.name === 'Junk')
      expect(junk).toBeDefined()
      expect(getCardActivatedAbilityDefinition(junk, seats)?.activatedAbilities?.[0])
        .toMatchObject({ tapCost: true, sacrificeSource: true, sorcerySpeed: true })
    })

    it('creates a Fish when the equipped creature untaps during the untap step', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const pole = { ...cards.get('Fishing Pole'), ownerSeatId: 1 }
      const creature = createCreature('fishing-pole-untap-target')
      seats[0].battlefieldCards.push(pole, creature)
      seats[0].manaCounters.colorless = 3
      const state = createTurnState()
      equipAndResolve(seats, state, 1, pole.id, creature.id)
      const baitActivation = activateLandAbility(seats, state, 1, creature.id, 0,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, [pole.id])
      expect(baitActivation.ok, baitActivation.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(pole.baitCounters).toBe(1)

      const untapState = beginTurn(seats, state, 1)
      expect(creature.rotation).toBe(0)
      expect(advanceCombatStep(seats, untapState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(resolveTopOfStack(seats, untapState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].battlefieldCards.filter((card) => card.name === 'Fish')).toHaveLength(1)
      expect(pole.baitCounters).toBeUndefined()
    })

    it('uses source-aware movement for Fishing Gear’s exiled top permanent', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const creature = createCreature('fishing-gear-attacker')
      const gear = { ...cards.get('Fishing Gear'), ownerSeatId: 1, attachedToCardId: creature.id }
      const topCard = {
        id: 'fishing-gear-top-card',
        name: 'Top Artifact',
        type_line: 'Artifact',
        ownerSeatId: 2,
      }
      seats[0].battlefieldCards.push(creature, gear)
      seats[1].mainDeck.push(topCard)
      const state = createTurnState()
      const events = [{
        type: 'damage-dealt',
        sourceCardId: creature.id,
        sourceControllerSeatId: 1,
        sourceIsCreature: true,
        targetSeatId: 2,
        amount: 1,
        combatDamage: true,
      }]
      const triggers = flatBattlefieldTriggers(seats, events, state)
      expect(queueTriggeredAbilities(seats, state, events, triggers)).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
      expect(state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
      expect(seats[1].exileCards).toContain(topCard)
      expect(seats[1].deckCount).toBe(seats[1].mainDeck.length)
      expect(seats[1].exileCount).toBe(seats[1].exileCards.length)
      // Declining leaves it in exile and creates a Fish.
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'no' }).ok).toBe(true)
      expect(seats[1].exileCards).toContain(topCard)
      expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ name: 'Fish', isToken: true }))

      // Accepting puts the next permanent card onto the battlefield under your control.
      const nextTop = { id: 'fishing-gear-next-top', name: 'Next Artifact', type_line: 'Artifact', ownerSeatId: 2 }
      seats[1].mainDeck.push(nextTop)
      expect(queueTriggeredAbilities(seats, state, events, flatBattlefieldTriggers(seats, events, state))).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
      expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: nextTop.id, ownerSeatId: 2 }))
      expect(seats[1].exileCards).not.toContainEqual(expect.objectContaining({ id: nextTop.id }))

      // A nonpermanent card makes a Fish without asking.
      seats[1].mainDeck.push({ id: 'fishing-gear-spell', name: 'Spell', type_line: 'Instant', ownerSeatId: 2 })
      expect(queueTriggeredAbilities(seats, state, events, flatBattlefieldTriggers(seats, events, state))).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.pendingKeywordChoice).toBeFalsy()
      expect(seats[0].battlefieldCards.filter((card) => card.name === 'Fish')).toHaveLength(2)
    })

    it('applies the attached copy, life-gain pump, power doubling, and token-copy effects', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const state = createTurnState()
      const blade = { ...cards.get('Blade of Shared Souls'), ownerSeatId: 1 }
      const pan = { ...cards.get('Field-Tested Frying Pan'), ownerSeatId: 1 }
      const jet = { ...cards.get('Junk Jet'), ownerSeatId: 1 }
      const crown = { ...cards.get('Mirrormind Crown'), ownerSeatId: 1 }
      const copied = createCreature('issue159-copy-source', {
        name: 'Copy Source', power: '5', toughness: '4', colors: ['R'],
      })
      const bladeHost = createCreature('issue159-blade-host')
      const panHost = createCreature('issue159-pan-host')
      const jetHost = createCreature('issue159-jet-host')
      const crownHost = createCreature('issue159-crown-host', { power: '3', toughness: '3' })
      blade.attachedToCardId = bladeHost.id
      pan.attachedToCardId = panHost.id
      jet.attachedToCardId = jetHost.id
      crown.attachedToCardId = crownHost.id
      seats[0].battlefieldCards.push(
        blade, pan, jet, crown, copied, bladeHost, panHost, jetHost, crownHost,
      )

      expect(executeRuleInstruction(seats, state,
        { controllerSeatId: 1, sourceCardId: blade.id },
        { type: 'effectProgram', targetCardId: copied.id, excludeAttachedCreature: true,
          program: [{ op: 'mark', mark: 'attachedCreatureCopiesControlledCreature', card: { slot: 'targetCardId' } }] },
        [])).toBeNull()
      expect(state.continuousEffects).toHaveLength(1)
      expect(deriveCardCharacteristics(bladeHost, state.continuousEffects, seats, state))
        .toMatchObject({ power: 5, toughness: 4, colors: ['R'] })

      executeRuleInstruction(seats, state, { controllerSeatId: 1, sourceCardId: pan.id },
        { type: 'effectProgram', program: [{ op: 'modify', objects: { attachedToSource: true }, duration: 'untilEndOfTurn',
          power: 3, toughness: 3 }] }, [])
      expect(deriveCardCharacteristics(panHost, state.continuousEffects, seats, state))
        .toMatchObject({ power: 5, toughness: 5 })

      executeRuleInstruction(seats, state, { controllerSeatId: 1, sourceCardId: jet.id },
        { type: 'effectProgram', program: [{ op: 'modify', objects: { attachedToSource: true }, duration: 'untilEndOfTurn',
          power: { attachedCreaturePower: true }, toughness: 0 }] }, [])
      expect(deriveCardCharacteristics(jetHost, state.continuousEffects, seats, state))
        .toMatchObject({ power: 4, toughness: 2 })

      state.stack = [{ id: 'crown-token-stack', kind: 'triggeredAbility', controllerSeatId: 1,
        sourceCardId: crown.id, label: 'Crown token test', targets: [],
        cardSnapshot: { ...crown, tokens: [] },
        instructions: [{ type: 'effectProgram', program: [{ op: 'createTokens', amount: 2,
          token: { name: 'Test', typeLine: 'Token Artifact Creature — Servo', power: 1, toughness: 1,
            colors: [], keywords: [] } }] }] }]
      expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
      expect(state.pendingKeywordChoice?.decision.type).toBe('yesNo')
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
      const crownCopies = seats[0].battlefieldCards.filter((card) =>
        card.isToken === true && card.name === crownHost.name)
      expect(crownCopies).toHaveLength(2)
      expect(crownCopies[0]).toMatchObject({ power: '3', toughness: '3' })
    })

    it('creates and attaches Mask of Immolation’s Elemental and grants its sacrifice damage ability', async () => {
      const cards = await loadCards()
      const seats = createSeats()
      const mask = { ...cards.get('Mask of Immolation'), ownerSeatId: 1 }
      seats[0].handCards.push(mask)
      seats[0].manaCounters.red = 1
      seats[0].manaCounters.colorless = 1
      const state = createTurnState()
      expect(castSpell(seats, state, 1, mask.id, getCardSpellDefinition(mask)).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      resolveEntryTriggers(seats, state, 1, 'immolation-elemental-choice')

      const battlefieldMask = seats[0].battlefieldCards.find((card) => card.id === mask.id)
      const elemental = seats[0].battlefieldCards.find((card) =>
        card.id === battlefieldMask?.attachedToCardId)
      const target = createCreature('immolation-damage-target', { power: '4', toughness: '4' })
      seats[0].battlefieldCards.push(target)
      expect(elemental?.name).toBe('Elemental')
      expect(getCardActivatedAbilityDefinition(elemental, seats)?.activatedAbilities?.[0])
        .toMatchObject({
          kind: 'ruleSequence',
          sacrificeSource: true,
          instructions: [expect.objectContaining({
            type: 'effectProgram',
            amount: 1,
            program: expect.arrayContaining([expect.objectContaining({ op: 'dealDamage' })]),
          })],
        })
      const activation = activateLandAbility(seats, state, 1, elemental!.id, 0, target.id)
      expect(activation.ok, activation.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(target.damageMarked).toBe(1)
      expect(seats[0].battlefieldCards.some((card) => card.id === elemental?.id)).toBe(false)
    })
  })
})

describe('Issue #157 equipment attachment mechanics', () => {
  it('sets Aettir and Belt base stats and discounts Belt Equip by target power', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const aettir = { ...cards.get('Aettir and Priwen'), ownerSeatId: 1 }
    const belt = { ...cards.get('Belt of Giant Strength'), ownerSeatId: 1 }
    const creature = createCreature('issue157-stats', { plusOneCounters: 2 })
    seats[0].battlefieldCards.push(aettir, belt, creature)
    seats[0].lifeTotal = 27
    seats[0].manaCounters.colorless = 10
    const state = createTurnState()
    equipAndResolve(seats, state, 1, aettir.id, creature.id)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state))
      .toMatchObject({ power: 29, toughness: 29 })
    equipAndResolve(seats, state, 1, belt.id, creature.id)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state))
      .toMatchObject({ power: 12, toughness: 12 })
    expect(seats[0].manaCounters.colorless).toBe(5)
  })

  it('tracks Bronze Cudgels ability resolutions per turn', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const cudgels = { ...cards.get('Bronze Cudgels'), ownerSeatId: 1 }
    const creature = createCreature('issue157-cudgels')
    seats[0].battlefieldCards.push(cudgels, creature)
    seats[0].manaCounters.colorless = 6
    const state = createTurnState()
    for (const power of [3, 5]) {
      const activation = activateLandAbility(seats, state, 1, cudgels.id, 0, creature.id)
      expect(activation.ok, activation.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).power).toBe(power)
    }
    state.turnNumber += 1
    expect(activateLandAbility(seats, state, 1, cudgels.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).power).toBe(6)
  })

  it('moves an Aura to another creature with Crown of the Ages', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const crown = { ...cards.get('Crown of the Ages'), ownerSeatId: 1 }
    const from = createCreature('issue157-aura-from')
    const to = createCreature('issue157-aura-to')
    const aura = { id: 'issue157-aura', name: 'Test Aura', ownerSeatId: 1,
      type_line: 'Enchantment — Aura', oracle_text: 'Enchant creature', attachedToCardId: from.id }
    seats[0].battlefieldCards.push(crown, from, to, aura)
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()
    expect(activateLandAbility(seats, state, 1, crown.id, 0, aura.id, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, to.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card: any) => card.id === aura.id)?.attachedToCardId).toBe(to.id)
  })

  it('pays Hand of Vecna life per card in hand and scales Hedron Matrix', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const hand = { ...cards.get('Hand of Vecna'), ownerSeatId: 1 }
    const matrix = { ...cards.get('Hedron Matrix'), ownerSeatId: 1 }
    const creature = createCreature('issue157-mv', { power: '4', mana_cost: '{4}', cmc: 4 })
    seats[0].battlefieldCards.push(hand, matrix, creature)
    seats[0].handCards.push({ id: 'hand-a' }, { id: 'hand-b' })
    seats[0].lifeTotal = 20
    seats[0].manaCounters.colorless = 8
    const state = createTurnState()
    expect(activateKeywordAbility(seats, state, 1, hand.id, 'equip', creature.id,
      undefined, undefined, undefined, undefined, undefined, undefined, 0).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(18)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    equipAndResolve(seats, state, 1, matrix.id, creature.id)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).power).toBe(8)
  })

  it('adds Sting counters for opponents creatures and supports optional attachment', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sting = { ...cards.get("Sting, Bilbo's Sword"), ownerSeatId: 1 }
    const host = createCreature('issue157-sting-host')
    seats[0].battlefieldCards.push(sting, host)
    seats[1].battlefieldCards.push(createCreature('issue157-opponent-a'), createCreature('issue157-opponent-b'))
    const state = createTurnState()
    expect(getCardRuleDefinition(sting)).toMatchObject({
      triggeredAbilities: [expect.objectContaining({
        eventType: 'permanent-entered', targetKind: 'player', targetController: 'opponent',
        instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', targetSeatId: 'targetSeat' }),
        expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ do: 'chooseObjects', min: 0 })]) }),
        ]),
      })],
    })
    executeRuleInstruction(seats, state, { sourceCardId: sting.id, controllerSeatId: 1 },
      attachTo(host.id), [])
    expect(seats[0].battlefieldCards.find((card: any) => card.id === sting.id)?.attachedToCardId).toBe(host.id)
  })

  it('copies an activated ability with Illusionists Bracers', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const bracers = { ...cards.get("Illusionist's Bracers"), ownerSeatId: 1 }
    const rules = getCardRuleDefinition(bracers)
    expect(rules?.triggeredAbilities?.[0]).toMatchObject({
      eventType: 'activated-ability-activated',
      instructions: [{"type":"effectProgram","sourceStackObjectSnapshot":"eventStackObjectSnapshot","program":[{"op":"copyStackObject","source":{"slot":"sourceStackObjectSnapshot"},"mayChooseNewTargets":true}]}],
    })
  })

  it('requires all able creatures to block Nemesis Mask bearer', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const mask = { ...cards.get('Nemesis Mask'), ownerSeatId: 1 }
    const attacker = createCreature('issue157-mask-attacker', { enteredTurnNumber: 0 })
    const blockerA = createCreature('issue157-mask-a', { ownerSeatId: 2 })
    const blockerB = createCreature('issue157-mask-b', { ownerSeatId: 2 })
    seats[0].battlefieldCards.push(mask, attacker)
    seats[1].battlefieldCards.push(blockerA, blockerB)
    mask.attachedToCardId = attacker.id
    const state = createTurnState({ step: 'declareBlockers', attackers: [
      { cardId: attacker.id, defenderSeatId: 2 },
    ] })
    expect(advanceCombatStep(seats, state).ok).toBe(false)
    state.blockers = [
      { cardId: blockerA.id, attackerId: attacker.id },
      { cardId: blockerB.id, attackerId: attacker.id },
    ]
    expect(advanceCombatStep(seats, state).ok).toBe(true)
  })
})

describe('Commander artifact Equipment and attachment cohort: mana production (slice 1)', () => {
  it('covers the Paradise Mantle local card profile', async () => {
    const cards = await loadCards()
    expect(cardsInSliceTwentyTwo).toEqual(['Paradise Mantle'])
    expect(cards.get('Paradise Mantle')).toBeDefined()
    expect(getCardSpellDefinition(cards.get('Paradise Mantle'))).toBeTruthy()
  })

  it('grants the equipped creature a chosen-color tap mana ability', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const mantle = { ...cards.get('Paradise Mantle'), ownerSeatId: 1 }
    const creature = createCreature('paradise-mantle-creature', { enteredTurnNumber: 0 })
    seats[0].battlefieldCards.push(creature)
    seats[0].handCards.push(mantle)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    castAndResolve(seats, state, 1, mantle)
    equipAndResolve(seats, state, 1, mantle.id, creature.id)

    const ability = getCardActivatedAbilityDefinition(creature, seats)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({
      kind: 'ruleSequence',
      manaCost: { generic: 0 },
      tapCost: true,
      manaAbility: true,
      manaChoice: 'color',
      instructions: [legacy({ type: 'addMana', seatId: 'controller', amount: 1 })],
    })
    expect(getCardActivatedAbilityDefinition(
      createCreature('unattached-creature'),
      seats,
    )).toBeNull()
    expect(activateLandAbility(seats, state, 1, creature.id, 0).ok).toBe(false)

    const manaAbility = activateLandAbility(
      seats,
      state,
      1,
      creature.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'green',
    )
    expect(manaAbility.ok, manaAbility.error).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(creature.rotation).toBe(90)
    expect(seats[0].manaCounters.green).toBe(1)

    const newlyEnteredCreature = createCreature('paradise-mantle-new-creature', {
      enteredTurnNumber: state.turnNumber,
    })
    seats[0].battlefieldCards.push(newlyEnteredCreature)
    seats[0].manaCounters.colorless = 1
    equipAndResolve(seats, state, 1, mantle.id, newlyEnteredCreature.id)
    expect(getCardActivatedAbilityDefinition(creature, seats)).toBeNull()
    expect(activateLandAbility(
      seats,
      state,
      1,
      newlyEnteredCreature.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'blue',
    ).ok).toBe(false)

    newlyEnteredCreature.keywords = ['Haste']
    expect(activateLandAbility(
      seats,
      state,
      1,
      newlyEnteredCreature.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'blue',
    ).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.blue).toBe(1)
  })
})

describe('Commander artifact Equipment and attachment cohort: card access and graveyard (slice 1)', () => {
  it('loads all six cards in the slice and records their local profiles', async () => {
    const cards = await loadCards()
    expect(cardsInSliceTwentyThree).toEqual([
      "Astrologian's Planisphere",
      'Glimmer Lens',
      'Infiltration Lens',
      'Mjölnir, Hammer of Thor',
      'Scarab of the Unseen',
      "Witches' Eye",
    ])
    for (const name of cardsInSliceTwentyThree) {
      expect(cards.get(name), name).toBeDefined()
      expect(getCardSpellDefinition(cards.get(name)), name).toBeTruthy()
    }
  })

  it("creates and attaches Astrologian's Planisphere's Hero on entry", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const planisphere = {
      ...cards.get("Astrologian's Planisphere"),
      ownerSeatId: 1,
    }
    seats[0].handCards.push(planisphere)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    castAndResolve(seats, state, 1, planisphere)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)

    const hero = seats[0].battlefieldCards.find((card) =>
      card.id !== planisphere.id && card.isToken === true)
    const battlefieldPlanisphere = seats[0].battlefieldCards
      .find((card) => card.id === planisphere.id)
    expect(hero?.type_line).toContain('Hero')
    expect(battlefieldPlanisphere?.attachedToCardId).toBe(hero?.id)
    const characteristics = deriveCardCharacteristics(hero, [], seats, state)
    expect(characteristics.typeLine).toContain('Wizard')
    expect(hasCreatureSubtype(hero, 'Wizard', characteristics)).toBe(true)
  })

  it('grants the equipped creature a counter for its controller’s noncreature spell', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const planisphere = {
      ...cards.get("Astrologian's Planisphere"),
      ownerSeatId: 1,
    }
    seats[0].handCards.push(planisphere)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    castAndResolve(seats, state, 1, planisphere)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const equipment = seats[0].battlefieldCards.find((card) => card.id === planisphere.id)
    const hero = seats[0].battlefieldCards.find((card) => card.isToken === true)
    expect(equipment?.attachedToCardId).toBe(hero?.id)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'spell-cast',
      seatId: 1,
      spellType: 'Sorcery',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(hero?.plusOneCounters).toBe(1)
  })

  it('puts a counter on the equipped creature only for its controller’s third draw', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const planisphere = { ...cards.get("Astrologian's Planisphere"), ownerSeatId: 1 }
    const hero = createCreature('planisphere-draw-hero', { type_line: 'Creature — Hero' })
    seats[0].battlefieldCards.push(planisphere, hero)
    planisphere.attachedToCardId = hero.id
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [1, 2].map((draw) => ({
      type: 'card-drawn', seatId: 1, cardId: `before-${draw}`,
    })), getBattlefieldTriggeredAbilities)).toBe(0)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'card-drawn', seatId: 1, cardId: 'third-draw',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(hero.plusOneCounters).toBe(1)
  })

  it('draws for Glimmer Lens when its attached creature attacks with another creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const lens = { ...cards.get('Glimmer Lens'), ownerSeatId: 1 }
    seats[0].handCards.push(lens)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    castAndResolve(seats, state, 1, lens)
    const battlefieldLens = seats[0].battlefieldCards.find((card) => card.id === lens.id)
    const attacker = seats[0].battlefieldCards.find((card) => card.isToken === true)
    const otherAttacker = createCreature('glimmer-lens-other-attacker', { enteredTurnNumber: 0 })
    seats[0].battlefieldCards.push(otherAttacker)
    expect(attacker?.type_line).toContain('Rebel')
    expect(battlefieldLens?.attachedToCardId).toBe(attacker?.id)
    expect(deriveCardCharacteristics(attacker!, [], seats, state)).toMatchObject({
      power: 2,
      toughness: 2,
      colors: ['R'],
    })
    seats[0].mainDeck = [{ id: 'glimmer-draw', name: 'Drawn card', type_line: 'Instant' }]
    state.attackers = [
      { cardId: attacker!.id, defenderSeatId: 2 },
      { cardId: otherAttacker.id, defenderSeatId: 2 },
    ]

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker!.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards.some((card) => card.id === 'glimmer-draw')).toBe(true)
  })

  it('offers Infiltration Lens optional draw-two when its equipped creature is blocked', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const lens = { ...cards.get('Infiltration Lens'), ownerSeatId: 1 }
    const creature = createCreature('infiltration-lens-creature')
    seats[0].battlefieldCards.push(lens, creature)
    lens.attachedToCardId = creature.id
    seats[0].mainDeck = [
      { id: 'infiltration-draw-one', name: 'First draw', type_line: 'Instant' },
      { id: 'infiltration-draw-two', name: 'Second draw', type_line: 'Instant' },
    ]
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-becomes-blocked',
      cardId: creature.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).pendingKeywordChoice)
      .toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    expect(resolvePendingKeywordChoice(
      seats,
      state,
      1,
      { value: 'yes' },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(seats[0].handCards.map((card) => card.id)).toEqual([
      'infiltration-draw-two',
      'infiltration-draw-one',
    ])
  })

  it('deals four damage to an optional target creature when Mjölnir enters', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const mjolnir = { ...cards.get('Mjölnir, Hammer of Thor'), ownerSeatId: 1 }
    const target = createCreature('mjolnir-entry-target', {
      power: 1,
      toughness: 10,
      enteredTurnNumber: 0,
    })
    seats[0].battlefieldCards.push(mjolnir)
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: mjolnir.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(
      seats,
      state,
      1,
      { value: target.id },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(target.damageMarked).toBe(4)
  })

  it('doubles all equipped creature damage and restricts Equip to worthy creatures', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const mjolnir = { ...cards.get('Mjölnir, Hammer of Thor'), ownerSeatId: 1 }
    const worthy = createCreature('mjolnir-worthy', {
      type_line: 'Legendary Creature — Human Warrior', colors: ['R'],
    })
    const unworthy = createCreature('mjolnir-unworthy', {
      type_line: 'Legendary Creature — Human Wizard', colors: ['U'],
    })
    seats[0].battlefieldCards.push(mjolnir, worthy, unworthy)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, mjolnir.id, 'equip', unworthy.id).ok).toBe(false)
    expect(activateKeywordAbility(seats, state, 1, mjolnir.id, 'equip', worthy.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage', sourceCardId: worthy.id, targetSeatId: 2, amount: 3,
    }).event.amount).toBe(6)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage', sourceCardId: unworthy.id, targetSeatId: 2, amount: 3,
    }).event.amount).toBe(3)
    const villain = createCreature('mjolnir-villain', {
      type_line: 'Legendary Creature — Human Villain', colors: ['W'],
    })
    seats[0].battlefieldCards.push(villain)
    expect(activateKeywordAbility(seats, state, 1, mjolnir.id, 'equip', villain.id).ok).toBe(false)
  })

  it('returns attached Auras with Scarab of the Unseen and schedules the delayed draw', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const scarab = { ...cards.get('Scarab of the Unseen'), ownerSeatId: 1 }
    const target = createCreature('scarab-target')
    const aura = {
      id: 'scarab-aura',
      name: 'Aura',
      type_line: 'Enchantment — Aura',
      ownerSeatId: 2,
      attachedToCardId: target.id,
    }
    seats[0].battlefieldCards.push(scarab, target)
    seats[1].battlefieldCards.push(aura)
    const state = createTurnState()

    const activation = activateLandAbility(seats, state, 1, scarab.id, 0, target.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].handCards).toContain(aura)
    expect(seats[1].battlefieldCards).not.toContain(aura)
    // A delayed draw at the next turn's upkeep.
    expect(state.delayedTriggers).toMatchObject([{ controllerSeatId: 1, sourceCardId: scarab.id,
      when: { events: ['turn-upkeep-begins'] }, program: [{ op: 'draw', players: 'you' }] }])
    const nextTurn = advanceTurnWithCombat(seats, state)
    nextTurn.step = 'untap'
    nextTurn.prioritySeatId = 2
    const upkeep = advanceCombatStep(seats, nextTurn, getBattlefieldTriggeredAbilities)
    expect(upkeep.ok, upkeep.error).toBe(true)
    expect(upkeep.turnState.step).toBe('upkeep')
    expect(upkeep.turnState.activeSeatId).toBe(2)
    expect(upkeep.turnState.stack).toMatchObject([{
      controllerSeatId: 1,
      label: "Scarab of the Unseen's delayed draw",
    }])
  })

  it('supports Mjölnir’s hand damage ability and Witches’ Eye’s granted scry ability', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const mjolnir = { ...cards.get('Mjölnir, Hammer of Thor'), ownerSeatId: 1 }
    const creature = createCreature('mjolnir-damage-target', {
      power: 2,
      toughness: 4,
      enteredTurnNumber: 0,
    })
    seats[0].handCards.push(mjolnir)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const ability = getCardActivatedAbilityDefinition(mjolnir, seats)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({
      activationZone: 'hand',
      discardSource: true,
      instructions: [legacy({ type: 'dealDamageToAllCreatures', amount: 2 })],
    })
    expect(activateLandAbility(seats, state, 1, mjolnir.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.damageMarked).toBe(2)

    const witchesEye = { ...cards.get("Witches' Eye"), ownerSeatId: 1 }
    const equipped = createCreature('witches-eye-creature', { enteredTurnNumber: 0 })
    seats[0].battlefieldCards.push(witchesEye, equipped)
    witchesEye.attachedToCardId = equipped.id
    const grantedAbility = getCardActivatedAbilityDefinition(equipped, seats)
      ?.activatedAbilities?.[0]
    expect(grantedAbility).toMatchObject({
      kind: 'ruleSequence',
      manaCost: { generic: 1 },
      tapCost: true,
      instructions: [legacy({ type: 'scry', seatId: 'controller', count: 1 })],
    })
    seats[0].manaCounters.colorless = 1
    seats[0].mainDeck = [{ id: 'witches-eye-scry-card', type_line: 'Instant' }]
    const activation = activateLandAbility(seats, state, 1, equipped.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(equipped.rotation).toBe(90)
  })
})

describe('Commander artifact Equipment and attachment cohort: removal and control (slice 1)', () => {
  it('loads all 13 cards in the slice with explicit Equipment profiles where applicable', async () => {
    const cards = await loadCards()
    expect(cardsInSliceTwentyFour).toHaveLength(13)
    for (const name of cardsInSliceTwentyFour) {
      expect(cards.get(name), name).toBeDefined()
      expect(getCardSpellDefinition(cards.get(name)), name).toBeTruthy()
    }
    for (const name of [
      'Assimilation Aegis',
      'Gauntlets of Chaos',
      'Hankyu',
      'Leonin Bola',
      'Neko-Te',
      'Pyramids',
      'Ring of Xathrid',
      'Shield of the Avatar',
      'Shield of the Realm',
      'Siren Song Lyre',
      "Tawnos's Coffin",
      'Trusty Boomerang',
      'Witchbane Orb',
    ]) {
      expect(getCardRuleDefinition(cards.get(name)), name).toBeTruthy()
      if (!['Gauntlets of Chaos', 'Pyramids', "Tawnos's Coffin", 'Witchbane Orb'].includes(name)) {
        expect(getCardKeywordAbilitySummary(cards.get(name))?.equip, name).toBeTruthy()
      }
    }
  })

  it('applies both Equipment damage-prevention shields to the attached creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const shield = { ...cards.get('Shield of the Realm'), ownerSeatId: 1 }
    const avatar = { ...cards.get('Shield of the Avatar'), ownerSeatId: 1 }
    const creature = createCreature('shielded-creature')
    seats[0].battlefieldCards.push(shield, avatar, creature,
      createCreature('shield-controller-creature-1'),
      createCreature('shield-controller-creature-2'))
    shield.attachedToCardId = creature.id
    avatar.attachedToCardId = creature.id
    const prevented = applyReplacementEffects(seats, createTurnState(), {
      type: 'damage', sourceCardId: 'damage-source', targetCardId: creature.id, amount: 5,
    })
    expect(prevented.event.amount).toBe(0)
  })

  it('uses Hankyu aim counters and Leonin Bola’s tap-and-unattach ability', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const hankyu = { ...cards.get('Hankyu'), ownerSeatId: 1 }
    const archer = createCreature('hankyu-archer', { enteredTurnNumber: 0 })
    const target = createCreature('hankyu-target')
    seats[0].battlefieldCards.push(hankyu, archer)
    seats[1].battlefieldCards.push(target)
    hankyu.attachedToCardId = archer.id
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, archer.id, 0).ok).toBe(true)
    hankyu.attachedToCardId = undefined
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(hankyu.aimCounters).toBe(1)
    hankyu.attachedToCardId = archer.id
    archer.rotation = 0
    const hankyuDamage = activateLandAbility(seats, state, 1, archer.id, 1, target.id)
    expect(hankyuDamage.ok, hankyuDamage.error).toBe(true)
    expect(hankyu.aimCounters).toBeUndefined()
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(target.damageMarked).toBe(1)

    const bola = { ...cards.get('Leonin Bola'), ownerSeatId: 1 }
    const bearer = createCreature('bola-bearer', { enteredTurnNumber: 0 })
    const bolaTarget = createCreature('bola-target')
    seats[0].battlefieldCards.push(bola, bearer)
    seats[1].battlefieldCards.push(bolaTarget)
    bola.attachedToCardId = bearer.id
    const bolaActivation = activateLandAbility(seats, state, 1, bearer.id, 0, bolaTarget.id)
    expect(bolaActivation.ok, bolaActivation.error).toBe(true)
    expect(bola.attachedToCardId).toBeUndefined()
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(bolaTarget.rotation).toBe(90)
  })

  it('returns Trusty Boomerang and checks Witchbane Orb’s player hexproof', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const boomerang = { ...cards.get('Trusty Boomerang'), ownerSeatId: 1 }
    const bearer = createCreature('boomerang-bearer', { enteredTurnNumber: 0 })
    const target = createCreature('boomerang-target')
    seats[0].battlefieldCards.push(boomerang, bearer)
    seats[1].battlefieldCards.push(target)
    boomerang.attachedToCardId = bearer.id
    const state = createTurnState()
    seats[0].manaCounters.colorless = 1
    const boomerangActivation = activateLandAbility(seats, state, 1, bearer.id, 0, target.id)
    expect(boomerangActivation.ok, boomerangActivation.error).toBe(true)
    boomerang.attachedToCardId = undefined
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(target.rotation).toBe(90)
    expect(seats[0].handCards).toContain(boomerang)

    const orb = { ...cards.get('Witchbane Orb'), ownerSeatId: 1 }
    const curse = { id: 'witchbane-curse', name: 'Test Curse', ownerSeatId: 2,
      type_line: 'Enchantment — Aura Curse', oracle_text: '', keywords: [], attachedToSeatId: 1 }
    seats[0].battlefieldCards.push(curse)
    seats[0].battlefieldCards.push(orb)
    expect(isLegalTarget(seats, state, { seatId: 1 }, 2)).toBe(false)
    expect(isLegalTarget(seats, state, { seatId: 2 }, 1)).toBe(true)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered', cardId: orb.id, seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].graveyardCards).toContain(curse)
  })

  it('returns Tawnos’s Coffin creature, counters, and Auras tapped when it untaps', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const coffin = { ...cards.get("Tawnos's Coffin"), ownerSeatId: 1, rotation: 0 }
    const creature = createCreature('coffin-creature', { plusOneCounters: 2 })
    const aura = { id: 'coffin-aura', name: 'Test Aura', ownerSeatId: 1,
      type_line: 'Enchantment — Aura', oracle_text: '', keywords: [],
      attachedToCardId: creature.id }
    seats[0].battlefieldCards.push(coffin, creature, aura)
    const state = createTurnState()
    seats[0].manaCounters.colorless = 3
    expect(getCardSpellDefinition(coffin)?.mayChooseNotToUntap).toBe(true)
    const coffinActivation = activateLandAbility(seats, state, 1, coffin.id, 0, creature.id)
    expect(coffinActivation.ok, coffinActivation.error).toBe(true)
    expect(state.stack.at(-1)?.instructions).toEqual([expect.objectContaining({
      type: 'effectProgram', targetCardId: creature.id,
      program: [{ op: 'mark', mark: 'creatureAndAurasExiledWithCounters', card: { slot: 'targetCardId' } }],
    })])
    const coffinResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(coffinResolution.ok).toBe(true)
    expect(seats[0].exileCards?.map((card: any) => card.id)).toEqual([creature.id, aura.id])
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-became-untapped', cardId: coffin.id, seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContain(creature)
    expect(seats[0].battlefieldCards).toContain(aura)
    expect(aura.attachedToCardId).toBe(creature.id)
    expect(creature.rotation).toBe(90)
    expect(creature.plusOneCounters).toBe(2)
  })

  it('uses Pyramids protection for the next land destruction and clears marked damage', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const pyramids = { ...cards.get('Pyramids'), ownerSeatId: 1 }
    const land: any = { id: 'pyramids-land', name: 'Test Land', ownerSeatId: 1,
      type_line: 'Land', oracle_text: '', keywords: [], damageMarked: 3,
      deathtouchDamageMarked: true }
    seats[0].battlefieldCards.push(pyramids, land)
    const state = createTurnState()
    const events: any[] = []
    executeRuleInstruction(seats, state, { sourceCardId: pyramids.id, controllerSeatId: 1 }, {
      type: 'effectProgram', program: [{ op: 'mark', mark: 'landDestructionShield',
        objects: { card: land.id, where: { types: ['Land'] } } }],
    }, events)
    executeRuleInstruction(seats, state, { sourceCardId: pyramids.id, controllerSeatId: 1 }, compiled({
      type: 'destroyPermanent', targetCardId: land.id, targetFilter: 'land',
    }), events)
    expect(seats[0].battlefieldCards).toContain(land)
    expect(land.damageMarked).toBe(0)
    expect(land.deathtouchDamageMarked).toBe(false)
    expect(land.pyramidsProtectionEffects).toBeUndefined()
  })

  it('selects Pyramids’ land target after choosing its protection mode', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const pyramids = { ...cards.get('Pyramids'), ownerSeatId: 1 }
    const land: any = { id: 'pyramids-chosen-land', name: 'Chosen Land', ownerSeatId: 1,
      type_line: 'Land', oracle_text: '', keywords: [] }
    // A second land keeps the target a real choice.
    const otherLand = { ...land, id: 'pyramids-other-land', name: 'Other Land' }
    seats[0].battlefieldCards.push(pyramids, land, otherLand)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    const activation = activateLandAbility(seats, state, 1, pyramids.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    const mode = resolvePendingKeywordChoice(seats, state, 1,
      { value: 'prevent-land-destruction' }, getBattlefieldTriggeredAbilities)
    expect(mode.ok, mode.error).toBe(true)
    // The target is chosen after the mode.
    expect(state.pendingKeywordChoice?.decision?.options).toContainEqual(expect.objectContaining({ value: land.id }))
    const target = resolvePendingKeywordChoice(seats, state, 1,
      { value: land.id }, getBattlefieldTriggeredAbilities)
    expect(target.ok, target.error).toBe(true)
    expect(state.stack).toHaveLength(0)
    const events: any[] = []
    executeRuleInstruction(seats, state, { sourceCardId: pyramids.id, controllerSeatId: 1 }, compiled({
      type: 'destroyPermanent', targetCardId: land.id, targetFilter: 'land',
    }), events)
    expect(seats[0].battlefieldCards).toContain(land)
  })

  it('destroys an Aura attached to a land with Pyramids’ first mode', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const pyramids = { ...cards.get('Pyramids'), ownerSeatId: 1 }
    const land: any = { id: 'pyramids-aura-land', name: 'Enchanted Land', ownerSeatId: 2,
      type_line: 'Land', oracle_text: '', keywords: [] }
    const aura = { id: 'pyramids-land-aura', name: 'Land Aura', ownerSeatId: 2,
      type_line: 'Enchantment — Aura', oracle_text: '', keywords: [], attachedToCardId: land.id }
    const creatureAura = { ...aura, id: 'pyramids-creature-aura', name: 'Creature Aura', attachedToCardId: 'creature' }
    const creature = createCreature('creature', { ownerSeatId: 2 })
    seats[0].battlefieldCards.push(pyramids)
    seats[1].battlefieldCards.push(land, aura, creature, creatureAura)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    expect(activateLandAbility(seats, state, 1, pyramids.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'destroy-land-aura' },
      getBattlefieldTriggeredAbilities).ok).toBe(true)
    // Only the Aura attached to a land is a legal target.
    const options = state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value)
    if (options) {
      expect(options).toContain(aura.id)
      expect(options).not.toContain(creatureAura.id)
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: aura.id },
        getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
    expect(state.stack).toHaveLength(0)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain(aura.id)
    expect(seats[1].battlefieldCards).toContain(creatureAura)
  })

  it('exchanges matching-type permanents with Gauntlets of Chaos', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const gauntlets = { ...cards.get('Gauntlets of Chaos'), ownerSeatId: 1 }
    const first = { id: 'gauntlets-first', name: 'First Artifact', ownerSeatId: 1,
      type_line: 'Artifact', oracle_text: '', keywords: [] }
    const second = { id: 'gauntlets-second', name: 'Second Artifact', ownerSeatId: 2,
      type_line: 'Artifact', oracle_text: '', keywords: [] }
    seats[0].battlefieldCards.push(gauntlets, first)
    seats[1].battlefieldCards.push(second)
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()
    const activation = activateLandAbility(seats, state, 1, gauntlets.id, 0,
      first.id, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, second.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].graveyardCards).toContain(gauntlets)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContain(second)
    expect(seats[1].battlefieldCards).toContain(first)
  })

  it('links Assimilation Aegis exile, attachment copying, and return on leaving', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const aegis = { ...cards.get('Assimilation Aegis'), ownerSeatId: 1 }
    const creatureCard = createCreature('aegis-exiled-creature', {
      ownerSeatId: 2, name: 'Aegis Copy', power: '5', toughness: '5', colors: ['G'],
    })
    const bearer = createCreature('aegis-bearer')
    seats[0].battlefieldCards.push(aegis, bearer)
    seats[1].battlefieldCards.push(creatureCard)
    const state = createTurnState()
    const events: any[] = []
    executeRuleInstruction(seats, state, {
      sourceCardId: aegis.id, controllerSeatId: 1,
    }, { type: 'effectProgram', program: [{ op: 'exileUntilSourceLeaves', card: creatureCard.id }] }, events)
    expect(seats[1].exileCards).toContain(creatureCard)
    aegis.attachedToCardId = bearer.id
    executeRuleInstruction(seats, state, {
      sourceCardId: aegis.id, controllerSeatId: 1,
    }, { type: 'effectProgram', program: [{ op: 'mark', mark: 'attachedCreatureCopiesLinkedExile' }] }, events)
    expect(deriveCardCharacteristics(bearer, state.continuousEffects, seats, state).power).toBe(5)
    executeRuleInstruction(seats, state, {
      sourceCardId: aegis.id, controllerSeatId: 1,
    }, compiled({ type: 'destroyPermanent', targetCardId: aegis.id, targetFilter: 'artifact' }), events)
    expect(seats[1].battlefieldCards).toContain(creatureCard)
    expect(creatureCard.exiledWithCardId).toBeUndefined()
  })

  it('grants Siren Song Lyre’s tap-target-creature ability to the equipped creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const lyre = { ...cards.get('Siren Song Lyre'), ownerSeatId: 1 }
    const equipped = createCreature('siren-lyre-equipped', { enteredTurnNumber: 0 })
    const target = createCreature('siren-lyre-target', { enteredTurnNumber: 0 })
    seats[0].battlefieldCards.push(lyre, equipped)
    seats[1].battlefieldCards.push(target)
    lyre.attachedToCardId = equipped.id
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const ability = getCardActivatedAbilityDefinition(equipped, seats)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({
      kind: 'ruleSequence',
      manaCost: { generic: 2 },
      tapCost: true,
      targetFilter: 'creature',
      instructions: [legacy({ type: 'tapPermanent', targetCardId: 'targetCard' })],
    })
    const activation = activateLandAbility(seats, state, 1, equipped.id, 0, target.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(target.rotation).toBe(90)
  })

  it('regenerates the equipped creature and adds a counter for a black creature at upkeep', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const ring = { ...cards.get('Ring of Xathrid'), ownerSeatId: 1 }
    const creature = createCreature('ring-of-xathrid-target', { enteredTurnNumber: 0 })
    creature.colors = ['B']
    seats[0].battlefieldCards.push(ring, creature)
    ring.attachedToCardId = creature.id
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const ability = getCardActivatedAbilityDefinition(creature, seats)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({
      kind: 'ruleSequence',
      manaCost: { generic: 2 },
      instructions: [{ type: 'effectProgram', program: [{ op: 'regenerate', objects: { source: true } }] }],
    })
    expect(activateLandAbility(seats, state, 1, creature.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.regenerationShields).toBe(1)

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'upkeep-begins',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(1)
  })

  it('taps creatures and drains players damaged by Neko-Te’s equipped creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const nekoTe = { ...cards.get('Neko-Te'), ownerSeatId: 1 }
    const attacker = createCreature('neko-te-attacker', { enteredTurnNumber: 0 })
    const creatureTarget = createCreature('neko-te-creature-target', { enteredTurnNumber: 0 })
    seats[0].battlefieldCards.push(nekoTe, attacker)
    seats[1].battlefieldCards.push(creatureTarget)
    nekoTe.attachedToCardId = attacker.id
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      targetCardId: creatureTarget.id,
      amount: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creatureTarget.rotation).toBe(90)

    const lifeBefore = seats[1].lifeTotal
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      targetSeatId: 2,
      amount: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(lifeBefore - 1)

    const opponentUntap = advanceTurnWithCombat(seats, state)
    expect(creatureTarget.rotation).toBe(90)
    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(nekoTe), 1)
    const controllerUntap = advanceTurnWithCombat(seats, opponentUntap)
    advanceTurnWithCombat(seats, controllerUntap)
    expect(creatureTarget.rotation).toBe(0)
    expect(creatureTarget.doesNotUntapWhileSourceOnBattlefieldCardIds).toBeUndefined()
  })
})

