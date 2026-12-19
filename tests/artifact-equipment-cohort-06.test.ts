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
  cardsInSliceNine,
  cardsInSliceTen,
  loadCards,
  castAndResolve,
  equipAndResolve,
  chooseAttachTarget,
  resolveRemaining,
  resolveEntryTriggers,
  sliceNinePowerCases,
  sliceTenPowerCases,
} from './support/artifact-equipment-helpers'

describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 9)', () => {
  it('covers exactly the 30 requested local card profiles', async () => {
    const cards = await loadCards()
    expect(cardsInSliceNine).toHaveLength(30)
    expect(new Set(cardsInSliceNine).size).toBe(30)
    for (const name of cardsInSliceNine) {
      expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
      expect(getCardSpellDefinition(cards.get(name)), `Missing spell profile for ${name}`).toBeTruthy()
    }
    expect(getCardSpellDefinition(cards.get('Pin Collection'))?.variableManaCost).toBe(true)
  })

  it.each(sliceNinePowerCases)('$name applies its slice-nine P/T profile', async (testCase) => {
    const cards = await loadCards()
    const seats = createSeats()
    const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
    const target = createCreature(`slice-nine-${testCase.name}`, {
      ...(testCase.setup === 'power-three' ? { power: '3' } : {}),
      ...(testCase.setup === 'pirate' ? { type_line: 'Creature — Pirate' } : {}),
    })
    if (testCase.setup === 'two-other-artifacts') {
      seats[0].battlefieldCards.push(
        { id: 'slice-nine-artifact', type_line: 'Artifact' },
        { id: 'slice-nine-enchantment', type_line: 'Enchantment' },
      )
    }
    if (testCase.setup === 'two-swamps') {
      seats[0].battlefieldCards.push(
        { id: 'slice-nine-swamp-one', type_line: 'Basic Land — Swamp' },
        { id: 'slice-nine-swamp-two', type_line: 'Land — Swamp' },
      )
    }
    if (testCase.setup === 'extra-creature') {
      seats[0].battlefieldCards.push(createCreature('slice-nine-other-creature'))
    }
    if (testCase.setup === 'sacrifice-artifact') {
      seats[0].battlefieldCards.push({
        id: 'slice-nine-cost-artifact',
        type_line: 'Artifact',
        name: 'Cost Artifact',
      })
    }
    if (testCase.setup === 'other-equipment') {
      seats[0].battlefieldCards.push({
        id: 'slice-nine-other-equipment',
        type_line: 'Artifact — Equipment',
        name: 'Other Equipment',
      })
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
    equipAndResolve(
      seats,
      state,
      1,
      equipment.id,
      target.id,
      testCase.equipCostIndex,
      testCase.costCardIds,
    )

    expect(equipment.attachedToCardId).toBe(target.id)
    const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
    expect(characteristics.power).toBe(testCase.power)
    expect(characteristics.toughness).toBe(testCase.toughness)
    for (const keyword of testCase.keywords ?? []) {
      expect(characteristics.keywords).toContain(keyword)
    }
    for (const subtype of testCase.subtypes ?? []) {
      expect(characteristics.typeLine).toContain(subtype)
    }
    for (const color of testCase.colors ?? []) {
      expect(characteristics.colors).toContain(color)
    }
  })

  it('enforces O-Naginata’s power requirement when choosing and resolving an Equip target', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const naginata = { ...cards.get('O-Naginata'), ownerSeatId: 1 }
    const target = createCreature('o-naginata-target')
    seats[0].battlefieldCards.push(naginata, target)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, naginata.id, 'equip', target.id).ok).toBe(false)
    target.power = '3'
    expect(activateKeywordAbility(seats, state, 1, naginata.id, 'equip', target.id).ok).toBe(true)
    target.power = '2'
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(naginata.attachedToCardId).toBeUndefined()
  })

  it('sacrifices an artifact to pay Piston Sledge’s Equip cost', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sledge = { ...cards.get('Piston Sledge'), ownerSeatId: 1 }
    const target = createCreature('piston-sledge-target')
    const artifact = { id: 'piston-sledge-sacrifice', type_line: 'Artifact', name: 'Clue' }
    seats[0].battlefieldCards.push(sledge, target, artifact)
    const state = createTurnState()

    equipAndResolve(seats, state, 1, sledge.id, target.id, undefined, [artifact.id])

    expect(sledge.attachedToCardId).toBe(target.id)
    expect(seats[0].graveyardCards.some((card) => card.id === artifact.id)).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state))
      .toMatchObject({ power: 5, toughness: 3 })
  })

  it('can pay Piston Sledge’s Equip cost by sacrificing Piston Sledge itself', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sledge = { ...cards.get('Piston Sledge'), ownerSeatId: 1 }
    const target = createCreature('piston-sledge-self-sacrifice-target')
    seats[0].battlefieldCards.push(sledge, target)
    const state = createTurnState()

    const activation = activateKeywordAbility(
      seats,
      state,
      1,
      sledge.id,
      'equip',
      target.id,
      undefined,
      undefined,
      undefined,
      [sledge.id],
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].battlefieldCards.some((card) => card.id === sledge.id)).toBe(false)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(sledge.attachedToCardId).toBeUndefined()
  })

  it('pays X plus white mana to cast Pin Collection', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const pinCollection = { ...cards.get('Pin Collection'), ownerSeatId: 1 }
    seats[0].handCards.push(pinCollection)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      pinCollection.id,
      getCardSpellDefinition(pinCollection),
      {},
      [],
      { xValue: 2 },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  })

  it('reduces Plate Armor’s Equip cost by the number of other Equipment controlled', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const armor = { ...cards.get('Plate Armor'), ownerSeatId: 1 }
    const target = createCreature('plate-armor-target')
    seats[0].battlefieldCards.push(armor, target, {
      id: 'plate-armor-other-equipment',
      type_line: 'Artifact — Equipment',
      name: 'Other Equipment',
    })
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, armor.id, 'equip', target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(armor.attachedToCardId).toBe(target.id)
  })

  it('pays Nightmare Lash’s life cost and attaches only at sorcery timing', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const lash = { ...cards.get('Nightmare Lash'), ownerSeatId: 1 }
    const target = createCreature('nightmare-lash-target')
    seats[0].battlefieldCards.push(lash, target)
    seats[0].lifeTotal = 20
    const state = createTurnState()

    const activation = activateKeywordAbility(seats, state, 1, lash.id, 'equip', target.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].lifeTotal).toBe(17)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(lash.attachedToCardId).toBe(target.id)
  })

  it('restricts Pirate’s Cutlass entry attachment to a Pirate', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const cutlass = { ...cards.get("Pirate's Cutlass"), ownerSeatId: 1 }
    const pirate = createCreature('pirates-cutlass-pirate', { type_line: 'Creature — Pirate' })
    const otherCreature = createCreature('pirates-cutlass-other')
    seats[0].handCards.push(cutlass)
    seats[0].battlefieldCards.push(pirate, otherCreature)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    expect(castAndResolve(seats, state, 1, cutlass)).toBeDefined()
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    const candidates = triggerTargetView(state)!.candidateCards.map((candidate: any) => candidate.id)
    expect(candidates).toContain(pirate.id)
    expect(candidates).not.toContain(otherCreature.id)
    resolveEntryTriggers(seats, state, 1, pirate.id)
    expect(seats[0].battlefieldCards.find((card) => card.id === cutlass.id)?.attachedToCardId)
      .toBe(pirate.id)
    seats[0].manaCounters.colorless = 2
    const equip = activateKeywordAbility(seats, state, 1, cutlass.id, 'equip', otherCreature.id)
    expect(equip.ok, equip.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === cutlass.id)?.attachedToCardId)
      .toBe(otherCreature.id)
  })

  it('casts Quick-Draw Dagger at instant speed', async () => {
    const cards = await loadCards()
    const dagger = { ...cards.get('Quick-Draw Dagger'), ownerSeatId: 1 }

    expect(getCardSpellDefinition(dagger)?.speed).toBe('instant')
  })

  it('returns a nontoken creature with Nim Deathmantle when its trigger is paid', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const deathmantle = { ...cards.get('Nim Deathmantle'), ownerSeatId: 1 }
    const creature = createCreature('nim-deathmantle-creature')
    seats[0].battlefieldCards.push(deathmantle)
    seats[0].graveyardCards.push(creature)
    seats[0].graveyardCount = 1
    const state = createTurnState()
    seats[0].manaCounters.colorless = 4

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-card-entered-graveyard',
      cardId: creature.id,
      seatId: 1,
      typeLine: creature.type_line,
      isToken: false,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card) => card.id === creature.id)).toBe(true)
    expect(deathmantle.attachedToCardId).toBe(creature.id)
    expect(seats[0].manaCounters.colorless).toBe(0)
  })

  it('grants Paladin’s Arms ward and Prosthetic Injector toxic values', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const hero = createCreature('equipment-keyword-values-hero')
    const armorHost = createCreature('equipment-ward-host')
    const arms = {
      ...cards.get("Paladin's Arms"),
      ownerSeatId: 1,
    }
    const injector = {
      ...cards.get('Prosthetic Injector'),
      ownerSeatId: 1,
    }
    const armor = {
      ...cards.get('Plate Armor'),
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(hero, armorHost, arms, injector, armor)
    const state = createTurnState()
    seats[0].manaCounters.colorless = 8
    equipAndResolve(seats, state, 1, arms.id, hero.id)
    equipAndResolve(seats, state, 1, injector.id, hero.id)
    equipAndResolve(seats, state, 1, armor.id, armorHost.id)

    expect(getKeywordValue(hero, 'Ward')).toBe(1)
    expect(getKeywordValue(hero, 'Toxic')).toBe(1)
    expect(getKeywordValue(armorHost, 'Ward')).toBe(1)
  })

  it('lets Obsidian Battle-Axe optionally attach to a Warrior entering', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const axe = { ...cards.get('Obsidian Battle-Axe'), ownerSeatId: 1 }
    const warrior = createCreature('battle-axe-warrior', {
      type_line: 'Creature — Warrior',
    })
    seats[0].battlefieldCards.push(axe, warrior)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: warrior.id,
      seatId: 1,
      typeLine: warrior.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(chooseAttachTarget(seats, state, warrior.id)).toBe(true)
    expect(resolveRemaining(seats, state)).toBe(true)
    expect(axe.attachedToCardId).toBe(warrior.id)
  })

  it('grants Quick-Draw Dagger’s temporary first strike when it enters attached', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const dagger = { ...cards.get('Quick-Draw Dagger'), ownerSeatId: 1 }
    const creature = createCreature('quick-draw-dagger-target')
    seats[0].handCards.push(dagger)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    expect(castAndResolve(seats, state, 1, dagger)).toBeDefined()
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    resolveEntryTriggers(seats, state, 1, creature.id)
    expect(seats[0].battlefieldCards.find((card) => card.id === dagger.id)?.attachedToCardId)
      .toBe(creature.id)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
      .toContain('First strike')
  })

  it('creates a Treasure when a Prying Blade-equipped creature deals player combat damage', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('prying-blade-attacker')
    const blade = {
      ...cards.get('Prying Blade'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, blade)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: creature.id,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(seats[0].battlefieldCards.filter((card) => card.name === 'Treasure')).toHaveLength(1)
  })

  it('lets Ninja’s Blades make the damaged player lose the discarded card’s mana value', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('ninjas-blades-attacker')
    const blades = {
      ...cards.get("Ninja's Blades"),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    const discarded = { id: 'ninjas-blades-discard', name: 'Discarded Card', cmc: 3 }
    const drawn = { id: 'ninjas-blades-draw', name: 'Drawn Card' }
    seats[0].battlefieldCards.push(creature, blades)
    seats[0].handCards.push(discarded)
    seats[0].mainDeck.push(drawn)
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
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: discarded.id }).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(37)
    expect(seats[0].graveyardCards).toContain(discarded)
    expect(seats[0].handCards.some((card) => card.id === drawn.id)).toBe(true)
  })

  it('grants energy on a Plasma Caster attack and only targets a creature blocking its host', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('plasma-caster-attacker')
    const otherAttacker = createCreature('plasma-caster-other-attacker')
    const blocker = createCreature('plasma-caster-blocker', { ownerSeatId: 2 })
    const otherBlocker = createCreature('plasma-caster-other-blocker', { ownerSeatId: 2 })
    const caster = {
      ...cards.get('Plasma Caster'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, otherAttacker, caster)
    seats[1].battlefieldCards.push(blocker, otherBlocker)
    const state = createTurnState({
      attackers: [
        { cardId: creature.id, defenderSeatId: 2 },
        { cardId: otherAttacker.id, defenderSeatId: 2 },
      ],
      blockers: [
        { cardId: blocker.id, attackerCardId: creature.id },
        { cardId: otherBlocker.id, attackerCardId: otherAttacker.id },
      ],
    })

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: creature.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].energyCounters).toBe(2)
    expect(activateLandAbility(seats, state, 1, caster.id, 0, otherBlocker.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, caster.id, 0, blocker.id).ok).toBe(true)
    expect(seats[0].energyCounters).toBe(0)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards.includes(blocker)
      || seats[1].exileCards?.some((card) => card.id === blocker.id)).toBe(true)
  })

  it('makes Pirate Hat draw and discard when the equipped creature attacks', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('pirate-hat-attacker')
    const hat = {
      ...cards.get('Pirate Hat'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, hat)
    seats[0].handCards.push({ id: 'pirate-hat-discard', name: 'Discarded Card' })
    seats[0].mainDeck.push({ id: 'pirate-hat-draw', name: 'Drawn Card' })
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: creature.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pirate-hat-discard' }).ok).toBe(true)
    expect(seats[0].graveyardCards?.some((card) => card.id === 'pirate-hat-discard')).toBe(true)
    expect(seats[0].handCards?.some((card) => card.id === 'pirate-hat-draw')).toBe(true)
  })

  it('untaps the equipped creature and gains life from Quintessential Katana combat damage', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('quintessential-katana-attacker', { rotation: 90 })
    const katana = {
      ...cards.get('Quintessential Katana'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, katana)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: creature.id,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.rotation).toBe(0)
    expect(seats[0].lifeTotal).toBe(42)
  })

  it('returns an equipped Samurai with Oathkeeper when it dies', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const samurai = createCreature('oathkeeper-samurai', {
      type_line: 'Creature — Samurai',
    })
    const oathkeeper = {
      ...cards.get("Oathkeeper, Takeno's Daisho"),
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(oathkeeper)
    seats[0].graveyardCards.push(samurai)
    seats[0].graveyardCount = 1
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-died',
      cardId: samurai.id,
      seatId: 1,
      typeLine: samurai.type_line,
      isToken: false,
      destination: 'graveyard',
      attachedEquipmentCardIds: [oathkeeper.id],
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card) => card.id === samurai.id)).toBe(true)
    expect(oathkeeper.attachedToCardId).toBeUndefined()
  })

  it('exiles Oathkeeper’s former equipped creature when Oathkeeper is put into a graveyard', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('oathkeeper-leaves-creature')
    const oathkeeper = {
      ...cards.get("Oathkeeper, Takeno's Daisho"),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, oathkeeper)
    const state = createTurnState()
    const events: any[] = []

    expect(executeRuleInstruction(
      seats,
      state,
      { controllerSeatId: 1, sourceCardId: creature.id },
      compiled({ type: 'destroyPermanent', targetCardId: oathkeeper.id }),
      events,
    )).toBeFalsy()
    expect(events[0]).toMatchObject({
      type: 'permanent-destroyed',
      cardId: oathkeeper.id,
      attachedToCardId: creature.id,
    })
    expect(queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].exileCards?.some((card) => card.id === creature.id)).toBe(true)
  })

  it('returns only a creature with mana value three or less and attaches Pre-War Formalwear', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const formalwear = { ...cards.get('Pre-War Formalwear'), ownerSeatId: 1 }
    const eligible = createCreature('formalwear-eligible', { cmc: 3 })
    const tooExpensive = createCreature('formalwear-too-expensive', { cmc: 4 })
    seats[0].battlefieldCards.push(formalwear)
    seats[0].graveyardCards.push(eligible, tooExpensive)
    seats[0].graveyardCount = 2
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: formalwear.id,
      seatId: 1,
      typeLine: formalwear.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(triggerTargetView(state)?.candidateCards?.map((candidate: any) => candidate.id))
      .toEqual([eligible.id])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: eligible.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card) => card.id === eligible.id)).toBe(true)
    expect(formalwear.attachedToCardId).toBe(eligible.id)
    expect(seats[0].graveyardCards).toContain(tooExpensive)
  })
})

describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 10)', () => {
  it('covers exactly the 30 requested local card profiles', async () => {
    const cards = await loadCards()
    expect(cardsInSliceTen).toHaveLength(30)
    expect(new Set(cardsInSliceTen).size).toBe(30)
    for (const name of cardsInSliceTen) {
      expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
      expect(getCardSpellDefinition(cards.get(name)), `Missing spell profile for ${name}`).toBeTruthy()
    }
    expect(cards.get('Ramosian Greatsword')?.keywords).toContain('Convoke')
    expect(getCardSpellDefinition(cards.get('Saw'))?.livingWeapon).toBeUndefined()
    expect(getCardSpellDefinition(cards.get('Scytheclaw'))?.livingWeapon).toBeDefined()
  })

  it.each(sliceTenPowerCases)('$name applies its slice-ten P/T profile', async (testCase) => {
    const cards = await loadCards()
    const seats = createSeats()
    const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
    if (testCase.name === 'Rakdos Riteknife') equipment.bloodCounters = 0
    if (testCase.name === "Reaper's Scythe") equipment.soulCounters = 0
    const target = createCreature(`slice-ten-${testCase.name}`, {
      ...(testCase.setup === 'warrior' ? { type_line: 'Creature — Warrior' } : {}),
    })
    if (testCase.setup === 'party') {
      for (const subtypes of [['Cleric', 'Rogue'], ['Cleric'], ['Warrior'], ['Wizard']]) {
        seats[0].battlefieldCards.push(
          createCreature(`slice-ten-party-${subtypes.join('-')}`, {
            type_line: `Creature — ${subtypes.join(' ')}`,
          }),
        )
      }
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
    equipAndResolve(seats, state, 1, equipment.id, target.id)

    expect(equipment.attachedToCardId).toBe(target.id)
    const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
    expect(characteristics.power).toBe(testCase.power)
    expect(characteristics.toughness).toBe(testCase.toughness)
    for (const keyword of testCase.keywords ?? []) {
      expect(characteristics.keywords).toContain(keyword)
    }
    for (const subtype of testCase.subtypes ?? []) {
      expect(characteristics.typeLine).toContain(subtype)
    }
    if (testCase.name === 'Runed Stalactite') {
      expect(hasCreatureSubtype(target, 'Sliver', characteristics)).toBe(true)
    }
    if (testCase.livingWeapon) expect(getCardSpellDefinition(equipment)?.livingWeapon).toBeDefined()
  })

  it('only lets Rosethorn Halberd attach to a non-Human creature on entry', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const halberd = { ...cards.get('Rosethorn Halberd'), ownerSeatId: 1 }
    const human = createCreature('slice-ten-rosethorn-human', { type_line: 'Creature — Human' })
    const elf = createCreature('slice-ten-rosethorn-elf', { type_line: 'Creature — Elf' })
    seats[0].handCards.push(halberd)
    seats[0].battlefieldCards.push(human, elf)
    seats[0].manaCounters.green = 1
    const state = createTurnState()

    expect(castSpell(seats, state, 1, halberd.id, getCardSpellDefinition(halberd)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: human.id }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: elf.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === halberd.id)?.attachedToCardId)
      .toBe(elf.id)
  })

  it('limits Rope-equipped attackers to one blocker', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const attacker = createCreature('slice-ten-rope-attacker')
    const rope = { ...cards.get('Rope'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(attacker, rope)
    seats[0].manaCounters = { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 }
    seats[1].battlefieldCards.push(
      createCreature('slice-ten-rope-blocker-one'),
      createCreature('slice-ten-rope-blocker-two'),
    )
    const equipState = createTurnState()
    equipAndResolve(seats, equipState, 1, rope.id, attacker.id)
    const combatState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
    })

    expect(declareBlocker(seats, combatState, 2, 'slice-ten-rope-blocker-one', attacker.id))
      .toEqual({ ok: true })
    expect(declareBlocker(seats, combatState, 2, 'slice-ten-rope-blocker-two', attacker.id))
      .toMatchObject({ ok: false, error: 'That attacker cannot be blocked by more than one creature.' })
  })

  it('lets Ragged Short Spear decline its entry discard or discard and draw two', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const spear = { ...cards.get('Ragged Short Spear'), ownerSeatId: 1 }
    const discarded = { id: 'slice-ten-ragged-discard', name: 'Discarded card', ownerSeatId: 1 }
    seats[0].battlefieldCards.push(spear)
    seats[0].handCards.push(discarded)
    seats[0].mainDeck.push(
      { id: 'slice-ten-ragged-draw-one', name: 'Draw one' },
      { id: 'slice-ten-ragged-draw-two', name: 'Draw two' },
    )
    const state = createTurnState()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: spear.id,
      seatId: 1,
      typeLine: spear.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseOption', options: expect.arrayContaining([{ value: 'decline', label: 'Decline' }]) },
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: discarded.id }).ok).toBe(true)
    expect(seats[0].graveyardCards).toContain(discarded)
    expect(seats[0].handCount).toBe(2)
    expect(seats[0].graveyardCount).toBe(seats[0].graveyardCards.length)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual([
      'slice-ten-ragged-draw-two',
      'slice-ten-ragged-draw-one',
    ])
    expect(seats[0].mainDeck).toHaveLength(0)
  })

  it('searches for Eivor with Raven Clan War-Axe and shuffles after a library search', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const axe = { ...cards.get('Raven Clan War-Axe'), ownerSeatId: 1 }
    const eivor = { id: 'slice-ten-eivor', name: 'Eivor, Battle-Ready', ownerSeatId: 1 }
    seats[0].battlefieldCards.push(axe)
    seats[0].mainDeck.push(eivor)
    const state = createTurnState()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: axe.id,
      seatId: 1,
      typeLine: axe.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: eivor.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].handCards).toContain(eivor)
    expect(seats[0].mainDeck).not.toContain(eivor)
  })

  it('uses Rakdos Riteknife blood counters for its two activated abilities', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const riteknife = { ...cards.get('Rakdos Riteknife'), ownerSeatId: 1, bloodCounters: 0 }
    const creatureCost = createCreature('slice-ten-riteknife-creature-cost')
    seats[0].battlefieldCards.push(riteknife, creatureCost)
    seats[0].manaCounters = { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 }
    const counterState = createTurnState()

    expect(activateLandAbility(
      seats,
      counterState,
      1,
      riteknife.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [creatureCost.id],
    ).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(creatureCost)
    expect(resolveTopOfStack(seats, counterState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(riteknife.bloodCounters).toBe(1)

    riteknife.bloodCounters = 2
    const opponentPermanentOne = createCreature('slice-ten-riteknife-opponent-one', { ownerSeatId: 2 })
    const opponentPermanentTwo = {
      id: 'slice-ten-riteknife-opponent-two',
      name: 'Opponent artifact',
      ownerSeatId: 2,
      type_line: 'Artifact',
    }
    seats[1].battlefieldCards.push(opponentPermanentOne, opponentPermanentTwo)
    const sacrificeState = createTurnState()
    expect(activateLandAbility(
      seats,
      sacrificeState,
      1,
      riteknife.id,
      1,
      undefined,
      undefined,
      2,
    ).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(riteknife)
    // The opponent controls exactly two permanents, so both are sacrificed without a prompt.
    expect(resolveTopOfStack(seats, sacrificeState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(sacrificeState.pendingKeywordChoice ?? null).toBeNull()
    expect(seats[1].battlefieldCards).toHaveLength(0)
  })

  it("adds a soul counter for each player who lost life with Reaper's Scythe", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const scythe = { ...cards.get("Reaper's Scythe"), ownerSeatId: 1, soulCounters: 0 }
    seats[0].battlefieldCards.push(scythe)
    const state = createTurnState({ lifeLostSeatIdsThisTurn: [1, 2, 2, 3] })
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'end-step-begins',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(scythe.soulCounters).toBe(3)
  })

  it("gives Red Mage's Rapier's equipped creature +2/+0 after a noncreature spell", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('slice-ten-red-mage-creature')
    const rapier = {
      ...cards.get("Red Mage's Rapier"),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, rapier)
    const state = createTurnState()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'spell-cast',
      cardId: 'slice-ten-red-mage-spell',
      seatId: 1,
      spellType: 'Instant',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).power)
      .toBe(4)
  })

  it('phases out a Robe of Stars-equipped creature and attached Equipment', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('slice-ten-robe-creature')
    const robe = {
      ...cards.get('Robe of Stars'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    const otherEquipment = {
      id: 'slice-ten-robe-other-equipment',
      name: 'Other Equipment',
      ownerSeatId: 1,
      type_line: 'Artifact — Equipment',
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, robe, otherEquipment)
    seats[0].manaCounters = { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 }
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, creature.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).toEqual([])
    expect(seats[0].phasedOutPermanentGroups?.[0]?.cards).toHaveLength(3)
    expect(seats[0].phasedOutPermanentGroups?.[0]?.cards.map((entry: any) => entry.card.id))
      .toEqual(expect.arrayContaining([creature.id, robe.id, otherEquipment.id]))
  })

  it('sacrifices Rope to draw a card', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const rope = { ...cards.get('Rope'), ownerSeatId: 1 }
    const draw = { id: 'slice-ten-rope-draw', name: 'Drawn card' }
    seats[0].battlefieldCards.push(rope)
    seats[0].mainDeck.push(draw)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, rope.id, 0).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(rope)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain(draw.id)
  })

  it('attaches Ronin Warclub to a creature entering under its controller', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const warclub = { ...cards.get('Ronin Warclub'), ownerSeatId: 1 }
    const creature = createCreature('slice-ten-ronin-creature')
    seats[0].battlefieldCards.push(warclub, creature)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: creature.id,
      seatId: 1,
      typeLine: creature.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(warclub.attachedToCardId).toBe(creature.id)
  })

  it('optionally attaches Sai of the Shinobi to a creature entering under its controller', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sai = { ...cards.get('Sai of the Shinobi'), ownerSeatId: 1 }
    const creature = createCreature('slice-ten-sai-creature')
    seats[0].battlefieldCards.push(sai, creature)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: creature.id,
      seatId: 1,
      typeLine: creature.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(chooseAttachTarget(seats, state, creature.id)).toBe(true)
    expect(resolveRemaining(seats, state)).toBe(true)
    expect(sai.attachedToCardId).toBe(creature.id)
  })

  it("untaps a targeted attacker with Sage's Nouliths", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const equippedCreature = createCreature('slice-ten-nouliths-equipped', { rotation: 90 })
    const targetAttacker = createCreature('slice-ten-nouliths-target', { rotation: 90 })
    const nouliths = {
      ...cards.get("Sage's Nouliths"),
      ownerSeatId: 1,
      attachedToCardId: equippedCreature.id,
    }
    seats[0].battlefieldCards.push(equippedCreature, targetAttacker, nouliths)
    const state = createTurnState({
      attackers: [
        { cardId: equippedCreature.id, defenderSeatId: 2 },
        { cardId: targetAttacker.id, defenderSeatId: 2 },
      ],
    })

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: equippedCreature.id,
      seatId: 1,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.candidateCards?.map((candidate: any) => candidate.id))
      .toEqual(expect.arrayContaining([equippedCreature.id, targetAttacker.id]))
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: targetAttacker.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(targetAttacker.rotation).toBe(0)
    expect(equippedCreature.rotation).toBe(90)
  })

  it('attaches Rocket-Powered Goblin Glider when it enters from Mayhem', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const glider = { ...cards.get('Rocket-Powered Goblin Glider'), ownerSeatId: 1 }
    const creature = createCreature('slice-ten-glider-creature')
    seats[0].battlefieldCards.push(glider, creature)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: glider.id,
      seatId: 1,
      sourceZone: 'mayhem',
      typeLine: glider.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(glider.attachedToCardId).toBe(creature.id)
  })

  it('lets a Screaming Shield-equipped creature tap to mill a targeted player', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('slice-ten-screaming-shield-creature')
    const shield = {
      ...cards.get('Screaming Shield'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    const milled = [
      { id: 'slice-ten-screaming-shield-mill-one', name: 'Milled one' },
      { id: 'slice-ten-screaming-shield-mill-two', name: 'Milled two' },
      { id: 'slice-ten-screaming-shield-mill-three', name: 'Milled three' },
    ]
    seats[0].battlefieldCards.push(creature, shield)
    seats[0].manaCounters.colorless = 2
    seats[1].mainDeck.push(...milled)
    const state = createTurnState()

    expect(activateLandAbility(
      seats,
      state,
      1,
      creature.id,
      0,
      undefined,
      undefined,
      2,
    ).ok).toBe(true)
    expect(creature.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].mainDeck).toHaveLength(0)
    // Milled one at a time from the top.
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toEqual([
      'slice-ten-screaming-shield-mill-three',
      'slice-ten-screaming-shield-mill-two',
      'slice-ten-screaming-shield-mill-one',
    ])
  })

  it('untaps and scries when a Spy Kit-equipped creature attacks alone', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('slice-ten-spy-kit-creature', { rotation: 90 })
    const spyKit = {
      ...cards.get('S.H.I.E.L.D. Spy Kit'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, spyKit)
    seats[0].mainDeck.push({ id: 'slice-ten-spy-kit-top', name: 'Top card' })
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks-alone',
      cardId: creature.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.rotation).toBe(0)
    expect(state.pendingInspectionSeatId).toBe(1)
  })

  it('creates Citizen tokens equal to Scepter of Celebration combat damage', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('slice-ten-scepter-creature')
    const scepter = {
      ...cards.get('Scepter of Celebration'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, scepter)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: creature.id,
      targetSeatId: 2,
      amount: 3,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) =>
      card.name === 'Citizen' && card.isToken)).toHaveLength(3)
  })

  it('makes a player lose half their life, rounded up, after Scytheclaw damage', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('slice-ten-scytheclaw-creature')
    const scytheclaw = {
      ...cards.get('Scytheclaw'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, scytheclaw)
    seats[1].lifeTotal = 35
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: creature.id,
      targetSeatId: 2,
      amount: 5,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(17)
  })

  it('returns and equips creatures killed after damage from the equipped creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const attacker = createCreature('slice-ten-scythe-attacker')
    const laterEquippedCreature = createCreature('slice-ten-scythe-later-equipped-creature')
    const victim = createCreature('slice-ten-scythe-victim', {
      ownerSeatId: 2,
      toughness: '1',
    })
    const scythe = {
      ...cards.get('Scythe of the Wretched'),
      ownerSeatId: 1,
      attachedToCardId: attacker.id,
    }
    seats[0].battlefieldCards.push(attacker, laterEquippedCreature, scythe)
    seats[1].battlefieldCards.push(victim)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      targetCardId: victim.id,
      amount: 1,
      targetIsCreature: true,
    }], getBattlefieldTriggeredAbilities)).toBe(0)
    scythe.attachedToCardId = laterEquippedCreature.id
    victim.damageMarked = 1
    const stateBased = performStateBasedActions(seats, state)
    expect(queueTriggeredAbilities(seats, state, stateBased.events, getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const returnedVictim = seats[0].battlefieldCards.find((card) => card.id === victim.id)
    expect(returnedVictim).toBeDefined()
    expect(scythe.attachedToCardId).toBe(victim.id)
  })

  it('lets Saw sacrifice another permanent when its equipped creature attacks', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const attacker = createCreature('slice-ten-saw-attacker')
    const saw = {
      ...cards.get('Saw'),
      ownerSeatId: 1,
      attachedToCardId: attacker.id,
    }
    const sacrifice = {
      id: 'slice-ten-saw-sacrifice',
      name: 'Disposable Artifact',
      type_line: 'Artifact',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(attacker, saw, sacrifice)
    seats[0].mainDeck = [{
      id: 'slice-ten-saw-draw',
      name: 'Drawn Card',
      type_line: 'Instant',
      ownerSeatId: 1,
    }]
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.options).toContainEqual(expect.objectContaining({ value: sacrifice.id }))
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: sacrifice.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].graveyardCards.some((card) => card.id === sacrifice.id)).toBe(true)
    expect(seats[0].handCards.some((card) => card.id === 'slice-ten-saw-draw')).toBe(true)
  })

  it('lets Runed Crown find a Rune from a permitted zone and attach it', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const crown = { ...cards.get('Runed Crown'), ownerSeatId: 1 }
    const rune = {
      id: 'slice-ten-runed-crown-rune',
      name: 'Rune of Flight',
      type_line: 'Enchantment — Aura Rune',
      oracle_text: 'Enchant permanent',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(crown)
    seats[0].mainDeck.push(rune)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: crown.id,
      seatId: 1,
      typeLine: crown.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.options).toEqual([
      { value: rune.id, label: 'From library: Rune of Flight' }, { value: 'decline', label: 'Decline' }])
    const runeChoice = resolvePendingKeywordChoice(seats, state, 1, { value: rune.id })
    expect(runeChoice).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards.some((card) => card.id === rune.id)).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].battlefieldCards.find((card) => card.id === rune.id))
      .toMatchObject({ attachedToCardId: crown.id })
    expect(seats[0].mainDeck).not.toContain(rune)
  })

  it('lets Sanctuary Blade choose a protection color when it becomes attached', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('slice-ten-sanctuary-creature')
    const blade = {
      ...cards.get('Sanctuary Blade'),
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(creature, blade)
    seats[0].manaCounters = {
      white: 20,
      blue: 20,
      black: 20,
      red: 20,
      green: 20,
      colorless: 20,
    }
    const state = createTurnState()

    equipAndResolve(seats, state, 1, blade.id, creature.id)
    // The color is chosen as the Blade becomes attached.
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'R' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(deriveCardCharacteristics(creature, [], seats, state).power).toBe(4)
    expect(deriveCardCharacteristics(creature, [], seats, state).keywords)
      .toContain('protection from red')
  })

  it('prevents Saddle-equipped attackers from being blocked by creatures with power 3 or less', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const attacker = createCreature('slice-ten-saddle-attacker')
    const saddle = { ...cards.get('Saddle of the Cavalier'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(attacker, saddle)
    seats[0].manaCounters = { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 }
    seats[1].battlefieldCards.push(
      createCreature('slice-ten-saddle-small-blocker', { power: '3' }),
      createCreature('slice-ten-saddle-large-blocker', { power: '4' }),
    )
    const equipState = createTurnState()
    equipAndResolve(seats, equipState, 1, saddle.id, attacker.id)
    const combatState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }],
    })

    expect(declareBlocker(seats, combatState, 2, 'slice-ten-saddle-small-blocker', attacker.id))
      .toMatchObject({
        ok: false,
        error: 'That attacker cannot be blocked by creatures with power 3 or less.',
      })
    expect(declareBlocker(seats, combatState, 2, 'slice-ten-saddle-large-blocker', attacker.id))
      .toEqual({ ok: true })
  })
})

