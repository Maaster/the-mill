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
  cardsInSliceSix,
  cardsInSliceSeven,
  cardsInSliceEight,
  loadCards,
  castAndResolve,
  equipAndResolve,
  chooseAttachTarget,
  resolveRemaining,
  resolveEntryTriggers,
  sliceSixPowerCases,
  sliceSevenPowerCases,
  sliceEightPowerCases,
} from './support/artifact-equipment-helpers'

describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 6)', () => {
  it('covers exactly the 30 requested local card profiles', async () => {
    const cards = await loadCards()
    expect(cardsInSliceSix).toHaveLength(30)
    expect(new Set(cardsInSliceSix).size).toBe(30)
    for (const name of cardsInSliceSix) {
      expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
    }
  })

  it.each(sliceSixPowerCases)('$name applies its slice-six P/T profile', async (testCase) => {
    const cards = await loadCards()
    const seats = createSeats()
    const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
    const target = createCreature(`slice-six-${testCase.name}`)
    if (testCase.setup === 'human-target') target.type_line = 'Creature — Human'
    if (testCase.setup === 'legendary-target') {
      target.type_line = 'Legendary Creature — Test'
    }
    seats[0].battlefieldCards.push(equipment, target)
    if (testCase.setup === 'bride-gown') {
      const otherCreature = createCreature('slice-six-bride-target')
      seats[0].battlefieldCards.push(otherCreature, {
        id: 'slice-six-bride-gown',
        name: "Bride's Gown",
        type_line: 'Artifact — Equipment',
        attachedToCardId: otherCreature.id,
      })
    }
    if (testCase.setup === 'two-enchantments') {
      seats[0].battlefieldCards.push(
        { id: 'slice-six-enchantment-one', type_line: 'Enchantment' },
        { id: 'slice-six-enchantment-two', type_line: 'Enchantment' },
      )
    }
    seats[0].manaCounters = {
      white: 20,
      blue: 20,
      black: 20,
      red: 20,
      green: 20,
      colorless: 20,
    }
    const state = createTurnState()
    const costIndex = ["Healer's Headdress", 'Horned Helm'].includes(testCase.name) ? 0 : undefined

    equipAndResolve(seats, state, 1, equipment.id, target.id, costIndex)
    if (testCase.name === 'Hexgold Hoverwings') refreshBattlefieldRuleEffects(seats, state)

    expect(equipment.attachedToCardId).toBe(target.id)
    const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
    expect(characteristics.power).toBe(testCase.power)
    expect(characteristics.toughness).toBe(testCase.toughness)
    for (const keyword of testCase.keywords ?? []) {
      expect(characteristics.keywords).toContain(keyword)
    }
  })

  it('creates and attaches the token from each token Equipment entry ability', async () => {
    const cards = await loadCards()
    const tokenCases = [
      { name: 'Headsplitter', tokenName: 'Assassin', power: 1, toughness: 1, keywords: ['Menace'] },
      { name: 'Hook Swords', tokenName: 'Ally', power: 1, toughness: 1, keywords: [] },
      {
        name: 'HYDRA Disintegrator',
        tokenName: 'Villain',
        power: 2,
        toughness: 1,
        keywords: ['Menace'],
      },
    ]

    for (const testCase of tokenCases) {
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
      const spell = getCardSpellDefinition(equipment)
      expect(spell, `Missing spell profile for ${testCase.name}`).toBeDefined()
      const hybridPayments = testCase.name === 'Hook Swords' ? ['red'] : []
      const cast = castSpell(
        seats,
        state,
        1,
        equipment.id,
        spell,
        {},
        getBattlefieldTriggeredAbilities,
        { hybridManaPayments: hybridPayments },
      )
      expect(cast.ok, testCase.name).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      resolveEntryTriggers(seats, state, 1, `slice-six-${testCase.name}-token`)

      const battlefieldEquipment = seats[0].battlefieldCards.find((card) => card.id === equipment.id)
      const token = seats[0].battlefieldCards.find((card) =>
        card.id === battlefieldEquipment?.attachedToCardId)
      expect(token?.name).toBe(testCase.tokenName)
      expect(token?.isToken).toBe(true)
      expect(token?.power).toBe(String(testCase.power))
      expect(token?.toughness).toBe(String(testCase.toughness))
      expect(token?.keywords).toEqual(testCase.keywords)
    }
  })

  it('applies the Hoverwings team bonus to each equipped creature you control', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const hoverwings = { ...cards.get('Hexgold Hoverwings'), ownerSeatId: 1 }
    const otherCreature = createCreature('hoverwings-other-equipped-creature')
    const otherEquipment = {
      id: 'hoverwings-other-equipment',
      name: 'Test Equipment',
      type_line: 'Artifact — Equipment',
      attachedToCardId: otherCreature.id,
    }
    seats[0].handCards.push(hoverwings)
    seats[0].battlefieldCards.push(otherCreature, otherEquipment)
    seats[0].manaCounters.white = 10
    seats[0].manaCounters.colorless = 10
    const state = createTurnState()

    castAndResolve(seats, state, 1, hoverwings)
    refreshBattlefieldRuleEffects(seats, state)
    resolveEntryTriggers(seats, state, 1, 'hoverwings-for-mirrodin')
    const battlefieldHoverwings = seats[0].battlefieldCards.find((card) =>
      card.id === hoverwings.id)
    const rebel = seats[0].battlefieldCards.find((card) =>
      card.id === battlefieldHoverwings?.attachedToCardId)
    expect(rebel?.name).toBe('Rebel')
    expect(deriveCardCharacteristics(rebel, state.continuousEffects, seats, state).power).toBe(3)
    expect(deriveCardCharacteristics(otherCreature, state.continuousEffects, seats, state).power).toBe(3)
  })

  it('supports Healer’s Headdress and Horned Helm alternate Equip costs outside sorcery timing', async () => {
    const cards = await loadCards()
    for (const [name, color] of [
      ["Healer's Headdress", 'white'],
      ['Horned Helm', 'green'],
    ] as const) {
      const seats = createSeats()
      const equipment = { ...cards.get(name), ownerSeatId: 1 }
      const target = createCreature(`alternate-equip-${name}`)
      seats[0].battlefieldCards.push(equipment, target)
      seats[0].manaCounters[color] = 2
      const state = createTurnState({ step: 'endStep' })

      const activation = activateKeywordAbility(
        seats,
        state,
        1,
        equipment.id,
        'equip',
        target.id,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
      )
      expect(activation.ok, activation.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(equipment.attachedToCardId).toBe(target.id)
    }
  })

  it('handles Hidden Footblade’s Flash and temporary entry keyword', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Hidden Footblade'), ownerSeatId: 1 }
    const target = createCreature('hidden-footblade-target')
    seats[0].handCards.push(blade)
    seats[0].battlefieldCards.push(target)
    seats[0].manaCounters.red = 1
    const state = createTurnState({ activeSeatId: 2, step: 'endStep' })
    const spell = getCardSpellDefinition(blade)

    expect(spell?.speed).toBe('instant')
    expect(castSpell(seats, state, 1, blade.id, spell).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    resolveEntryTriggers(seats, state, 1, target.id)
    const equipment = seats[0].battlefieldCards.find((card) => card.id === blade.id)
    expect(equipment?.attachedToCardId).toBe(target.id)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
      .toContain('First strike')

    expireEndOfTurnEffects(state, seats)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
      .not.toContain('First strike')
  })

  it('grants the Blowgun’s combat keywords according to whose turn it is', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blowgun = { ...cards.get("Hunter's Blowgun"), ownerSeatId: 1 }
    const target = createCreature('blowgun-turn-target')
    seats[0].battlefieldCards.push(blowgun, target)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    equipAndResolve(seats, state, 1, blowgun.id, target.id)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
      .toContain('Deathtouch')
    state.activeSeatId = 2
    const opponentTurn = deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords
    expect(opponentTurn).toContain('Reach')
    expect(opponentTurn).not.toContain('Deathtouch')
  })
})

describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 7)', () => {
  it('covers exactly the 30 requested local card profiles', async () => {
    const cards = await loadCards()
    expect(cardsInSliceSeven).toHaveLength(30)
    expect(new Set(cardsInSliceSeven).size).toBe(30)
    for (const name of cardsInSliceSeven) {
      expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
    }
  })

  it.each(sliceSevenPowerCases)('$name applies its slice-seven P/T profile', async (testCase) => {
    const cards = await loadCards()
    const seats = createSeats()
    const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
    const target = createCreature(`slice-seven-${testCase.name}`)
    if (testCase.setup === 'two-creatures') {
      seats[0].battlefieldCards.push(createCreature('slice-seven-other-creature'))
    }
    if (testCase.setup === 'two-artifacts') {
      seats[0].battlefieldCards.push({
        id: 'slice-seven-other-artifact',
        type_line: 'Artifact',
      })
    }
    if (testCase.setup === 'two-swamps') {
      seats[0].battlefieldCards.push(
        { id: 'slice-seven-swamp-one', type_line: 'Basic Land — Swamp' },
        { id: 'slice-seven-swamp-two', type_line: 'Land — Swamp' },
      )
    }
    if (testCase.setup === 'legendary-red-human') {
      target.type_line = 'Legendary Creature — Human Soldier'
      target.colors = ['red']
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
    if (testCase.name === "Inventor's Axe") seats[0].energyCounters = 2
    const state = createTurnState()

    const costIndex = testCase.name === 'Lashwrithe' ? 0 : undefined
    equipAndResolve(seats, state, 1, equipment.id, target.id, costIndex)
    if (testCase.name === "Konda's Banner") refreshBattlefieldRuleEffects(seats, state)

    expect(equipment.attachedToCardId).toBe(target.id)
    const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
    expect(characteristics.power).toBe(testCase.power)
    expect(characteristics.toughness).toBe(testCase.toughness)
    for (const keyword of testCase.keywords ?? []) {
      expect(characteristics.keywords).toContain(keyword)
    }
  })

  it('creates and attaches the slice-seven token Equipment entries', async () => {
    const cards = await loadCards()
    const tokenCases = [
      { name: "Kemba's Banner", tokenName: 'Rebel', power: '2', toughness: '2' },
      { name: 'Kyoshi Battle Fan', tokenName: 'Ally', power: '1', toughness: '1' },
      { name: 'Kaldra Compleat', tokenName: 'Germ', power: '0', toughness: '0', livingWeapon: true },
      { name: 'Lashwrithe', tokenName: 'Germ', power: '0', toughness: '0', livingWeapon: true },
    ]

    for (const testCase of tokenCases) {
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
      const spell = getCardSpellDefinition(equipment)

      if (testCase.name === 'Lashwrithe') {
        seats[0].battlefieldCards.push(
          { id: 'slice-seven-token-swamp-one', type_line: 'Basic Land — Swamp' },
        )
      }
      if (testCase.livingWeapon) expect(spell?.livingWeapon, testCase.name).toBeDefined()
      expect(castSpell(seats, state, 1, equipment.id, spell).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      resolveEntryTriggers(seats, state, 1, `slice-seven-${testCase.name}-token`)

      const battlefieldEquipment = seats[0].battlefieldCards.find((card) =>
        card.id === equipment.id)
      if (testCase.livingWeapon) {
        expect(getCardSpellDefinition(battlefieldEquipment)?.livingWeapon, testCase.name)
          .toBeDefined()
      }
      const token = seats[0].battlefieldCards.find((card) =>
        card.id === battlefieldEquipment?.attachedToCardId)
      expect(
        battlefieldEquipment?.attachedToCardId,
        `${testCase.name}: ${JSON.stringify(seats[0].battlefieldCards.map((card) => ({
          name: card.name,
          id: card.id,
          attachedToCardId: card.attachedToCardId,
        })))}`,
      ).toBeDefined()
      expect(token).toMatchObject({
        name: testCase.tokenName,
        isToken: true,
        power: testCase.power,
        toughness: testCase.toughness,
      })
    }
  })

  it('limits Konda’s Banner to a legendary creature and buffs shared colors or types', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const banner = { ...cards.get("Konda's Banner"), ownerSeatId: 1 }
    const equipped = createCreature('banner-equipped', {
      type_line: 'Legendary Creature — Human Soldier',
      colors: ['red'],
    })
    const sameColor = createCreature('banner-same-color', {
      type_line: 'Creature — Elf',
      colors: ['red'],
    })
    const sameType = createCreature('banner-same-type', {
      type_line: 'Creature — Human',
      colors: ['blue'],
    })
    const noMatch = createCreature('banner-no-match', {
      type_line: 'Creature — Elf',
      colors: ['green'],
    })
    seats[0].battlefieldCards.push(banner, equipped, sameColor, sameType, noMatch)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const illegal = activateKeywordAbility(seats, state, 1, banner.id, 'equip', sameColor.id)
    expect(illegal.ok).toBe(false)
    equipAndResolve(seats, state, 1, banner.id, equipped.id)
    refreshBattlefieldRuleEffects(seats, state)

    expect(deriveCardCharacteristics(equipped, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4 })
    expect(deriveCardCharacteristics(sameColor, state.continuousEffects, seats, state))
      .toMatchObject({ power: 3, toughness: 3 })
    expect(deriveCardCharacteristics(sameType, state.continuousEffects, seats, state))
      .toMatchObject({ power: 3, toughness: 3 })
    expect(deriveCardCharacteristics(noMatch, state.continuousEffects, seats, state))
      .toMatchObject({ power: 2, toughness: 2 })
  })

  it('casts Illvoi Light Jammer with Flash and grants temporary Hexproof on entry', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const jammer = { ...cards.get('Illvoi Light Jammer'), ownerSeatId: 1 }
    const target = createCreature('illvoi-target')
    seats[0].handCards.push(jammer)
    seats[0].battlefieldCards.push(target)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState({ activeSeatId: 2, step: 'endStep' })
    const spell = getCardSpellDefinition(jammer)

    expect(spell?.speed).toBe('instant')
    expect(castSpell(seats, state, 1, jammer.id, spell).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    resolveEntryTriggers(seats, state, 1, target.id)
    const battlefieldJammer = seats[0].battlefieldCards.find((card) => card.id === jammer.id)
    expect(battlefieldJammer?.attachedToCardId).toBe(target.id)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
      .toContain('Hexproof')

    expireEndOfTurnEffects(state, seats)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
      .not.toContain('Hexproof')
  })

  it('grants Inventor’s Axe energy on entry and spends energy to Equip', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const axe = { ...cards.get("Inventor's Axe"), ownerSeatId: 1 }
    const target = createCreature('inventors-axe-target')
    seats[0].handCards.push(axe)
    seats[0].battlefieldCards.push(target)
    seats[0].manaCounters.red = 1
    const state = createTurnState({ activeSeatId: 2, step: 'endStep' })

    expect(castSpell(seats, state, 1, axe.id, getCardSpellDefinition(axe)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    resolveEntryTriggers(seats, state, 1, target.id)
    expect(seats[0].energyCounters).toBe(2)
    const battlefieldAxe = seats[0].battlefieldCards.find((card) => card.id === axe.id)
    expect(battlefieldAxe?.attachedToCardId).toBe(target.id)

    if (!battlefieldAxe) throw new Error("Inventor's Axe did not enter the battlefield")
    delete battlefieldAxe.attachedToCardId
    state.activeSeatId = 1
    state.step = 'precombatMain'
    state.prioritySeatId = 1
    const activation = activateKeywordAbility(
      seats,
      state,
      1,
      battlefieldAxe.id,
      'equip',
      target.id,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].energyCounters).toBe(0)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(battlefieldAxe.attachedToCardId).toBe(target.id)
  })

  it('offers Lashwrithe’s Phyrexian Equip life payment and Leather Armor Equip is once per turn', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const lashwrithe = { ...cards.get('Lashwrithe'), ownerSeatId: 1 }
    const leatherArmor = { ...cards.get('Leather Armor'), ownerSeatId: 1 }
    const firstTarget = createCreature('phyrexian-equip-target')
    const secondTarget = createCreature('once-per-turn-equip-target')
    seats[0].battlefieldCards.push(lashwrithe, leatherArmor, firstTarget, secondTarget)
    const state = createTurnState()

    const lashActivation = activateKeywordAbility(
      seats,
      state,
      1,
      lashwrithe.id,
      'equip',
      firstTarget.id,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      2,
    )
    expect(lashActivation.ok, lashActivation.error).toBe(true)
    expect(seats[0].lifeTotal).toBe(36)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)

    const armorActivation = activateKeywordAbility(
      seats,
      state,
      1,
      leatherArmor.id,
      'equip',
      secondTarget.id,
    )
    expect(armorActivation.ok, armorActivation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(activateKeywordAbility(
      seats,
      state,
      1,
      leatherArmor.id,
      'equip',
      firstTarget.id,
    ).ok).toBe(false)
  })

  it('gives the Leering Emblem’s equipped creature a temporary spell-cast bonus', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const emblem = { ...cards.get('Leering Emblem'), ownerSeatId: 1 }
    const target = createCreature('leering-emblem-target')
    seats[0].battlefieldCards.push(emblem, target)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    equipAndResolve(seats, state, 1, emblem.id, target.id)

    const events = [{ type: 'spell-cast', seatId: 1, cardId: 'leering-test-spell' }]
    const triggers = flatBattlefieldTriggers(seats, events, state)
    expect(queueTriggeredAbilities(seats, state, events, triggers)).toBe(1)
    expect(state.stack[0]).toMatchObject({
      sourceCardId: emblem.id,
      instructions: [legacy({
        type: 'addContinuousEffect',
        effect: {
          targetCardId: 'attachedToSource',
          layer: 'powerToughnessModify',
        },
      })],
    })
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.continuousEffects).toContainEqual(expect.objectContaining({
      targetCardId: target.id,
      duration: 'untilEndOfTurn',
      operation: { type: 'modifyPowerToughness', power: 2, toughness: 2 },
    }))
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4 })

    expireEndOfTurnEffects(state, seats)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state))
      .toMatchObject({ power: 2, toughness: 2 })
  })

  it('creates the Improvised Arsenal copy and supports Knife, Krovod Haunch, and Lightning Spear activations', async () => {
    const cards = await loadCards()

    const copySeats = createSeats()
    const arsenal = { ...cards.get('Improvised Arsenal'), ownerSeatId: 1 }
    copySeats[0].battlefieldCards.push(arsenal)
    copySeats[0].manaCounters.red = 1
    copySeats[0].manaCounters.colorless = 4
    const copyState = createTurnState()
    expect(activateLandAbility(copySeats, copyState, 1, arsenal.id, 0).ok).toBe(true)
    const copyResolution = resolveTopOfStack(copySeats, copyState, getBattlefieldTriggeredAbilities)
    expect(copyResolution.ok, copyResolution.error).toBe(true)
    expect(copySeats[0].battlefieldCards.filter((card) =>
      card.name === arsenal.name && card.isToken === true)).toHaveLength(1)

    const drawSeats = createSeats()
    const knife = { ...cards.get('Knife'), ownerSeatId: 1 }
    drawSeats[0].battlefieldCards.push(knife)
    drawSeats[0].mainDeck.push({ id: 'knife-draw-card', name: 'Drawn card', type_line: 'Sorcery' })
    drawSeats[0].manaCounters.colorless = 2
    const drawState = createTurnState()
    expect(activateLandAbility(drawSeats, drawState, 1, knife.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(drawSeats, drawState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(drawSeats[0].handCards).toContainEqual(expect.objectContaining({ id: 'knife-draw-card' }))
    expect(drawSeats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: knife.id }))

    const lifeSeats = createSeats()
    const haunch = { ...cards.get('Krovod Haunch'), ownerSeatId: 1 }
    lifeSeats[0].battlefieldCards.push(haunch)
    lifeSeats[0].manaCounters.colorless = 2
    const lifeState = createTurnState()
    const haunchAbilityIndex = getCardActivatedAbilityDefinition(haunch, lifeSeats)
      .activatedAbilities.findIndex((ability: any) =>
        ability.instructions?.some((instruction: any) =>
          isOp(instruction, 'gainLife', 3)))
    expect(haunchAbilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(lifeSeats, lifeState, 1, haunch.id, haunchAbilityIndex).ok).toBe(true)
    expect(lifeState.stack[0]?.instructions).toContainEqual(compiled({ type: 'gainLife', seatId: 'controller', amount: 3 }))
    const graveyardTriggerResolution = resolveTopOfStack(
      lifeSeats,
      lifeState,
      getBattlefieldTriggeredAbilities,
    )
    expect(graveyardTriggerResolution.ok, graveyardTriggerResolution.error).toBe(true)
    expect(lifeState.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(lifeSeats, lifeState, 1, { value: 'decline' }).ok).toBe(true)
    const lifeResolution = resolveTopOfStack(lifeSeats, lifeState, getBattlefieldTriggeredAbilities)
    expect(lifeResolution.ok, lifeResolution.error).toBe(true)
    expect(lifeSeats[0].lifeTotal).toBe(43)
    expect(lifeSeats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: haunch.id }))

    const damageSeats = createSeats()
    const spear = { ...cards.get('Lightning Spear'), ownerSeatId: 1 }
    damageSeats[0].battlefieldCards.push(spear)
    damageSeats[0].manaCounters.red = 1
    damageSeats[0].manaCounters.colorless = 2
    const damageState = createTurnState()
    expect(activateLandAbility(
      damageSeats, damageState, 1, spear.id, 0, undefined, undefined, 2,
    ).ok).toBe(true)
    expect(resolveTopOfStack(damageSeats, damageState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(damageSeats[1].lifeTotal).toBe(37)
    expect(damageSeats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: spear.id }))
  })

  it("lets Lich's Relic target up to one creature or planeswalker per opponent after paying", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    for (const id of [3, 4]) {
      seats.push({
        ...seats[0],
        id,
        resumeToken: `seat-${id}`,
        manaCounters: { ...seats[0].manaCounters },
        mainDeck: [],
        handCards: [],
        battlefieldCards: [],
        graveyardCards: [],
      })
    }
    const relic = { ...cards.get("Lich's Relic"), ownerSeatId: 1 }
    const ownCreature = createCreature('lich-relic-own-creature', { ownerSeatId: 1 })
    const opponentTwoCreature = createCreature('lich-relic-opponent-two-creature', { ownerSeatId: 2 })
    const opponentTwoOtherCreature = createCreature('lich-relic-opponent-two-other-creature', { ownerSeatId: 2 })
    const opponentThreeWalker = {
      id: 'lich-relic-opponent-three-walker',
      name: 'Opponent Planeswalker',
      type_line: 'Planeswalker — Test',
      ownerSeatId: 3,
      loyalty: 3,
    }
    const opponentFourCreature = createCreature('lich-relic-opponent-four-creature', { ownerSeatId: 4 })
    const opponentFourArtifact = {
      id: 'lich-relic-opponent-four-artifact',
      name: 'Opponent Artifact',
      type_line: 'Artifact',
      ownerSeatId: 4,
    }
    seats[0].battlefieldCards.push(relic, ownCreature)
    seats[1].battlefieldCards.push(opponentTwoCreature, opponentTwoOtherCreature)
    seats[2].battlefieldCards.push(opponentThreeWalker)
    seats[3].battlefieldCards.push(opponentFourCreature, opponentFourArtifact)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    const enterEvent = { type: 'permanent-entered', cardId: relic.id, seatId: 1 }

    expect(queueTriggeredAbilities(
      seats,
      state,
      [enterEvent],
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
    const candidates = triggerTargetView(state)!.candidateCards.map((candidate: any) => candidate.id)
    expect(candidates).toContain(opponentTwoCreature.id)
    expect(candidates).toContain(opponentThreeWalker.id)
    expect(candidates).toContain(opponentFourCreature.id)
    expect(candidates).not.toContain(ownCreature.id)
    expect(candidates).not.toContain(opponentFourArtifact.id)

    expect(resolvePendingKeywordChoice(seats, state, 1, {
      cardIds: [opponentTwoCreature.id, opponentTwoOtherCreature.id],
    }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(seats, state, 1, {
      cardIds: [opponentTwoCreature.id, opponentThreeWalker.id, opponentFourCreature.id],
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(seats[1].battlefieldCards).not.toContainEqual(expect.objectContaining({
      id: opponentTwoCreature.id,
    }))
    expect(seats[2].battlefieldCards).not.toContainEqual(expect.objectContaining({
      id: opponentThreeWalker.id,
    }))
    expect(seats[3].battlefieldCards).not.toContainEqual(expect.objectContaining({
      id: opponentFourCreature.id,
    }))
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({
      id: opponentTwoCreature.id,
    }))
    expect(seats[2].graveyardCards).toContainEqual(expect.objectContaining({
      id: opponentThreeWalker.id,
    }))
    expect(seats[3].graveyardCards).toContainEqual(expect.objectContaining({
      id: opponentFourCreature.id,
    }))
  })

  it("does not destroy Lich's Relic targets when its optional payment is declined", async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const relic = { ...cards.get("Lich's Relic"), ownerSeatId: 1 }
    const target = createCreature('lich-relic-declined-target', { ownerSeatId: 2 })
    seats[0].battlefieldCards.push(relic)
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()
    const enterEvent = { type: 'permanent-entered', cardId: relic.id, seatId: 1 }

    expect(queueTriggeredAbilities(
      seats,
      state,
      [enterEvent],
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(resolvePendingKeywordChoice(seats, state, 1, { cardIds: [target.id] }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'decline' }).ok).toBe(true)
    expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({ id: target.id }))
  })

  it('resolves Infested Fleshcutter, Infinity Formula, and Kaldra Compleat combat triggers', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const attacker = createCreature('slice-seven-trigger-attacker')
    const fleschcutter = { ...cards.get('Infested Fleshcutter'), ownerSeatId: 1, attachedToCardId: attacker.id }
    const formula = { ...cards.get('Infinity Formula'), ownerSeatId: 1, attachedToCardId: attacker.id }
    seats[0].battlefieldCards.push(attacker, fleschcutter, formula)
    const state = createTurnState()
    const attackEvent = { type: 'creature-attacks', cardId: attacker.id, seatId: 1 }

    expect(queueTriggeredAbilities(seats, state, [attackEvent], getBattlefieldTriggeredAbilities)).toBe(2)
    while (state.stack.length > 0) {
      const attackResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(attackResolution.ok, attackResolution.error).toBe(true)
    }
    const mite = seats[0].battlefieldCards.find((card) => card.name === 'Phyrexian Mite')
    expect(mite?.isToken).toBe(true)
    expect(getKeywordValue(mite, 'Toxic')).toBe(1)
    expect(deriveCardCharacteristics(mite, state.continuousEffects, seats, state).keywords)
      .toContain("Can't block")
    expect(seats[0].lifeTotal).toBe(42)

    const kaldra = { ...cards.get('Kaldra Compleat'), ownerSeatId: 1, attachedToCardId: attacker.id }
    const blocker = createCreature('slice-seven-kaldra-blocker', { ownerSeatId: 2 })
    seats[0].battlefieldCards.push(kaldra)
    seats[1].battlefieldCards.push(blocker)
    const damageEvent = {
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      targetCardId: blocker.id,
      targetSeatId: 2,
      targetIsCreature: true,
      amount: 2,
      combatDamage: true,
    }
    expect(queueTriggeredAbilities(seats, state, [damageEvent], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].exileCards).toContainEqual(expect.objectContaining({ id: blocker.id }))
  })

  it('attaches Inventor’s Goggles to an entering Artificer and grants Ward {1}', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const goggles = { ...cards.get("Inventor's Goggles"), ownerSeatId: 1 }
    const artificer = createCreature('slice-seven-entering-artificer', {
      type_line: 'Creature — Human Artificer',
    })
    seats[0].battlefieldCards.push(goggles, artificer)
    const state = createTurnState()
    const entryEvent = {
      type: 'permanent-entered',
      cardId: artificer.id,
      seatId: 1,
      typeLine: artificer.type_line,
    }

    expect(queueTriggeredAbilities(seats, state, [entryEvent], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).pendingKeywordChoice)
      .toBe(true)
    expect(chooseAttachTarget(seats, state, artificer.id)).toBe(true)
    expect(resolveRemaining(seats, state)).toBe(true)
    expect(goggles.attachedToCardId).toBe(artificer.id)

    for (const name of ['Lavaspur Boots', 'Leather Armor']) {
      const equipment = { ...cards.get(name), ownerSeatId: 1 }
      const host = createCreature(`slice-seven-ward-${name}`)
      seats[0].battlefieldCards.push(equipment, host)
      seats[0].manaCounters.colorless = 10
      equipAndResolve(seats, state, 1, equipment.id, host.id)
      expect(getKeywordValue(host, 'Ward')).toBe(1)
    }
  })

  it('animates Iron Man Armor with artifact-count power and toughness until end of turn', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const armor = { ...cards.get('Iron Man Armor'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(
      armor,
      { id: 'iron-man-extra-artifact', type_line: 'Artifact' },
    )
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, armor.id, 0).ok).toBe(true)
    const animationResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(animationResolution.ok, animationResolution.error).toBe(true)
    expect(deriveCardCharacteristics(armor, state.continuousEffects, seats, state))
      .toMatchObject({
        typeLine: 'Artifact Creature — Construct Hero',
        power: 2,
        toughness: 2,
      })
    expect(deriveCardCharacteristics(armor, state.continuousEffects, seats, state).keywords)
      .toContain('Flying')

    seats[0].battlefieldCards.push({ id: 'iron-man-later-artifact', type_line: 'Artifact' })
    expect(deriveCardCharacteristics(armor, state.continuousEffects, seats, state))
      .toMatchObject({ power: 3, toughness: 3 })
    expireEndOfTurnEffects(state, seats)
    expect(deriveCardCharacteristics(armor, state.continuousEffects, seats, state).typeLine)
      .toBe('Artifact — Equipment')
  })

  it('grants Kusari-Gama’s power ability and spreads combat damage to other defending creatures', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const host = createCreature('slice-seven-kusari-host')
    const kusari = {
      ...cards.get('Kusari-Gama'),
      ownerSeatId: 1,
      attachedToCardId: host.id,
    }
    const damagedBlocker = createCreature('slice-seven-kusari-blocker', { ownerSeatId: 2 })
    const otherCreature = createCreature('slice-seven-kusari-other-creature', {
      ownerSeatId: 2,
      toughness: '3',
    })
    seats[0].battlefieldCards.push(host, kusari)
    seats[1].battlefieldCards.push(damagedBlocker, otherCreature)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const kusariAbilityIndex = getCardActivatedAbilityDefinition(host, seats)
      .activatedAbilities.findIndex((ability: any) =>
        ability.instructions?.some((instruction: any) =>
          isOp(instruction, 'modify')
          && instruction.effect?.operation?.power === 1))
    expect(kusariAbilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(seats, state, 1, host.id, kusariAbilityIndex).ok).toBe(true)
    const abilityResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(abilityResolution.ok, abilityResolution.error).toBe(true)
    expect(deriveCardCharacteristics(host, state.continuousEffects, seats, state).power).toBe(3)

    const damageEvent = {
      type: 'damage-dealt',
      sourceCardId: host.id,
      targetCardId: damagedBlocker.id,
      targetSeatId: 2,
      targetIsCreature: true,
      amount: 2,
      combatDamage: true,
    }
    expect(queueTriggeredAbilities(seats, state, [damageEvent], getBattlefieldTriggeredAbilities)).toBe(1)
    const damageResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(damageResolution.ok, damageResolution.error).toBe(true)
    expect(otherCreature.damageMarked).toBe(2)
    expect(damagedBlocker.damageMarked).toBeUndefined()
  })

  it('resolves Lead Pipe’s death trigger and Krovod Haunch’s optional Dog payment', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const pipe = { ...cards.get('Lead Pipe'), ownerSeatId: 1 }
    const equipped = createCreature('slice-seven-lead-pipe-creature')
    pipe.attachedToCardId = equipped.id
    seats[0].battlefieldCards.push(pipe, equipped)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-died',
      cardId: equipped.id,
      seatId: 1,
      typeLine: equipped.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    const dogResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(dogResolution.ok, dogResolution.error).toBe(true)
    expect(seats[1].lifeTotal).toBe(39)

    const drawSeats = createSeats()
    const pipeSacrifice = { ...cards.get('Lead Pipe'), ownerSeatId: 1 }
    drawSeats[0].battlefieldCards.push(pipeSacrifice)
    drawSeats[0].mainDeck.push({
      id: 'lead-pipe-draw-card',
      name: 'Lead Pipe draw',
      type_line: 'Sorcery',
    })
    drawSeats[0].manaCounters.colorless = 2
    const drawState = createTurnState()
    expect(activateLandAbility(drawSeats, drawState, 1, pipeSacrifice.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(drawSeats, drawState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(drawSeats[0].handCards)
      .toContainEqual(expect.objectContaining({ id: 'lead-pipe-draw-card' }))
    expect(drawSeats[0].graveyardCards)
      .toContainEqual(expect.objectContaining({ id: pipeSacrifice.id }))

    const haunch = { ...cards.get('Krovod Haunch'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(haunch)
    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(haunch), 1)
    seats[0].graveyardCards.push(haunch)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 1
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-destroyed',
      cardId: haunch.id,
      seatId: 1,
      destination: 'graveyard',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card) =>
      card.name === 'Dog' && card.isToken === true)).toHaveLength(2)
  })

  it('targets any damage target with Lion Heart’s entry trigger', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const lionHeart = { ...cards.get('Lion Heart'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(lionHeart)
    const state = createTurnState()
    const entryEvent = { type: 'permanent-entered', cardId: lionHeart.id, seatId: 1 }

    expect(queueTriggeredAbilities(seats, state, [entryEvent], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(38)
  })
})

describe('Commander artifact Equipment and attachment cohort: power/toughness changes (slice 8)', () => {
  it('covers exactly the 30 requested local card profiles', async () => {
    const cards = await loadCards()
    expect(cardsInSliceEight).toHaveLength(30)
    expect(new Set(cardsInSliceEight).size).toBe(30)
    for (const name of cardsInSliceEight) {
      expect(cards.get(name), `Missing Commander-legal local profile for ${name}`).toBeDefined()
    }
  })

  it.each(sliceEightPowerCases)('$name applies its slice-eight P/T profile', async (testCase) => {
    const cards = await loadCards()
    const seats = createSeats()
    const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
    const target = createCreature(`slice-eight-${testCase.name}`)
    if (testCase.setup === 'two-artifacts') {
      seats[0].battlefieldCards.push({
        id: 'slice-eight-other-artifact',
        type_line: 'Artifact',
      })
    }
    if (testCase.setup === 'three-target-counters') target.plusOneCounters = 3
    if (testCase.setup === 'two-charge-counters') equipment.chargeCounters = 2
    if (testCase.setup === 'one-soul-counter') equipment.soulCounters = 1
    if (testCase.setup === 'five-basic-land-types') {
      seats[0].battlefieldCards.push(
        { id: 'slice-eight-plains', type_line: 'Basic Land — Plains' },
        { id: 'slice-eight-island', type_line: 'Basic Land — Island' },
        { id: 'slice-eight-swamp', type_line: 'Basic Land — Swamp' },
        { id: 'slice-eight-mountain', type_line: 'Basic Land — Mountain' },
        { id: 'slice-eight-forest', type_line: 'Basic Land — Forest' },
      )
    }
    if (testCase.setup === 'opponent-graveyard-threshold') {
      seats[1].graveyardCards = Array.from({ length: 8 }, (_, index) => ({
        id: `slice-eight-opponent-graveyard-${index}`,
        name: `Graveyard card ${index}`,
        type_line: 'Creature',
      }))
    }
    if (testCase.discardEquip) {
      seats[0].handCards.push({
        id: 'slice-eight-discard-card',
        name: 'Discard for Murderer’s Axe',
        type_line: 'Creature',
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
      undefined,
      undefined,
      testCase.discardEquip ? 'slice-eight-discard-card' : undefined,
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
  })

  it('equips a planeswalker with Luxior and turns it into a counter-scaled creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const luxior = { ...cards.get("Luxior, Giada's Gift"), ownerSeatId: 1 }
    const planeswalker = {
      id: 'luxior-target-planeswalker',
      name: 'Jace',
      ownerSeatId: 1,
      type_line: 'Legendary Planeswalker — Jace',
      loyaltyCounters: 3,
      colors: ['U'],
      keywords: [],
    }
    seats[0].battlefieldCards.push(luxior, planeswalker)
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()

    const activation = activateKeywordAbility(
      seats,
      state,
      1,
      luxior.id,
      'equip',
      planeswalker.id,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      0,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(
      planeswalker,
      state.continuousEffects,
      seats,
      state,
    )
    expect(luxior.attachedToCardId).toBe(planeswalker.id)
    expect(characteristics.typeLine).toContain('Creature')
    expect(characteristics.typeLine).not.toContain('Planeswalker')
    expect(characteristics).toMatchObject({ power: 3, toughness: 3 })

    const aetherspark = {
      ...cards.get('The Aetherspark'),
      id: 'luxior-target-aetherspark',
      ownerSeatId: 1,
      numberCounter: 3,
    }
    const loyaltyTarget = createCreature('luxior-aetherspark-loyalty-target')
    seats[0].battlefieldCards.push(aetherspark, loyaltyTarget)
    const equipAetherspark = activateKeywordAbility(
      seats,
      state,
      1,
      luxior.id,
      'equip',
      aetherspark.id,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      0,
    )
    expect(equipAetherspark.ok, equipAetherspark.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(aetherspark, state.continuousEffects, seats, state))
      .toMatchObject({ power: 3, toughness: 3 })

    const loyaltyAbility = activateLandAbility(
      seats,
      state,
      1,
      aetherspark.id,
      0,
      loyaltyTarget.id,
    )
    expect(loyaltyAbility.ok, loyaltyAbility.error).toBe(true)
    expect(aetherspark.numberCounter).toBe(4)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    // An Equipment that is also a creature can't equip a creature (301.5c).
    expect(aetherspark.attachedToCardId).toBeUndefined()
    expect(deriveCardCharacteristics(aetherspark, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4 })
  })

  it('adds a charge counter to Mace of the Valiant when a creature you control enters', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const mace = { ...cards.get('Mace of the Valiant'), ownerSeatId: 1 }
    const target = createCreature('mace-valiant-target')
    const enteringCreature = { ...cards.get('Grizzly Bears'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(mace, target)
    seats[0].handCards.push(enteringCreature)
    seats[0].manaCounters = {
      white: 5,
      blue: 0,
      black: 0,
      red: 0,
      green: 5,
      colorless: 5,
    }
    const state = createTurnState()

    castAndResolve(seats, state, 1, enteringCreature)
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(mace.chargeCounters).toBe(1)
    equipAndResolve(seats, state, 1, mace.id, target.id)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state))
      .toMatchObject({ power: 3, toughness: 3 })
  })

  it('adds a soul counter when the equipped creature dies with Malefic Scythe attached', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const scythe = { ...cards.get('Malefic Scythe'), ownerSeatId: 1, soulCounters: 1 }
    const creature = createCreature('malefic-scythe-death-target')
    seats[0].battlefieldCards.push(scythe, creature)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    equipAndResolve(seats, state, 1, scythe.id, creature.id)
    const events = [{
      type: 'creature-died',
      cardId: creature.id,
      seatId: 1,
      attachedEquipmentCardIds: [scythe.id],
    }]
    const triggerDefinitions = flatBattlefieldTriggers(seats, events, state)

    expect(queueTriggeredAbilities(seats, state, events, triggerDefinitions)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(scythe.soulCounters).toBe(2)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4 })
  })

  it('creates Job select, For Mirrodin!, and Living weapon tokens across slices eight and nine', async () => {
    const cards = await loadCards()
    const tokenCases = [
      { name: "Machinist's Arsenal", tokenName: 'Hero' },
      { name: 'Mandibular Kite', tokenName: 'Germ' },
      { name: 'Midnight Angel Armor', tokenName: 'Soldier' },
      { name: 'Mirran Bardiche', tokenName: 'Rebel' },
      { name: "Monk's Fist", tokenName: 'Hero' },
      { name: 'Mortarpod', tokenName: 'Germ' },
      { name: "Paladin's Arms", tokenName: 'Hero' },
      { name: 'Necropouncer', tokenName: 'Germ' },
      { name: 'Nettlecyst', tokenName: 'Germ' },
    ]

    for (const testCase of tokenCases) {
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      seats[0].handCards.push(equipment)
      if (['Necropouncer', 'Nettlecyst'].includes(testCase.name)) {
        seats[0].battlefieldCards.push({
          id: `slice-nine-${testCase.name}-swamp`,
          type_line: 'Basic Land — Swamp',
          name: 'Swamp',
        })
      }
      seats[0].manaCounters = {
        white: 20,
        blue: 20,
        black: 20,
        red: 20,
        green: 20,
        colorless: 20,
      }
      const state = createTurnState()

      expect(castSpell(seats, state, 1, equipment.id, getCardSpellDefinition(equipment)).ok)
        .toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      resolveEntryTriggers(seats, state, 1, `slice-eight-${testCase.name}-token`)
      const battlefieldEquipment = seats[0].battlefieldCards.find((card) =>
        card.id === equipment.id)
      const token = seats[0].battlefieldCards.find((card) =>
        card.id === battlefieldEquipment?.attachedToCardId)
      expect(token?.name).toBe(testCase.tokenName)
      expect(battlefieldEquipment?.attachedToCardId).toBe(token?.id)
    }
  })

  it('casts Malamet Scythe with Flash, attaches it, and places its entry soul counter', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const scythe = { ...cards.get('Malamet Scythe'), ownerSeatId: 1 }
    const target = createCreature('malamet-scythe-target')
    const maleficScythe = { ...cards.get('Malefic Scythe'), ownerSeatId: 1 }
    seats[0].handCards.push(scythe, maleficScythe)
    seats[0].battlefieldCards.push(target)
    seats[0].manaCounters = {
      white: 0,
      blue: 0,
      black: 1,
      red: 0,
      green: 1,
      colorless: 4,
    }
    const state = createTurnState({ activeSeatId: 2, step: 'endStep' })

    const scytheSpell = getCardSpellDefinition(scythe)
    expect(scytheSpell?.speed).toBe('instant')
    expect(castSpell(seats, state, 1, scythe.id, scytheSpell).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    resolveEntryTriggers(seats, state, 1, target.id)
    expect(seats[0].battlefieldCards.find((card) => card.id === scythe.id)?.attachedToCardId)
      .toBe(target.id)

    state.activeSeatId = 1
    state.step = 'precombatMain'
    state.prioritySeatId = 1
    const maleficSpell = getCardSpellDefinition(maleficScythe)
    expect(castSpell(seats, state, 1, maleficScythe.id, maleficSpell).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === maleficScythe.id)?.soulCounters)
      .toBe(1)
  })
})

describe('Commander artifact Equipment and attachment cohort: slice-eight abilities', () => {
  it('triggers Livewire Lash when a spell targets its equipped creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const host = createCreature('livewire-host', { enteredTurnNumber: 0 })
    const lash = {
      ...cards.get('Livewire Lash'),
      ownerSeatId: 1,
      attachedToCardId: host.id,
    }
    const bolt = { ...cards.get('Shock'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(host, lash)
    seats[0].handCards.push(bolt)
    seats[0].manaCounters.red = 1
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      bolt.id,
      getCardSpellDefinition(bolt),
      { targetCardId: host.id },
      getBattlefieldTriggeredAbilities,
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(38)

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'spell-copied',
      seatId: 2,
      sourceCardId: 'livewire-copied-spell',
      targetCardIds: [host.id],
      spellType: 'Instant',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 1 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(38)
  })

  it('gives equipped creatures you control first strike and vigilance during its controller turn', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const lances = { ...cards.get('Long-Lost Lances'), ownerSeatId: 1 }
    const equipment = {
      id: 'lances-other-equipment',
      name: 'Other Equipment',
      type_line: 'Artifact — Equipment',
      ownerSeatId: 1,
      attachedToCardId: 'lances-equipped-creature',
    }
    const equipped = createCreature('lances-equipped-creature')
    seats[0].battlefieldCards.push(lances, equipment, equipped)
    const state = createTurnState()
    refreshBattlefieldRuleEffects(seats, state)

    expect(deriveCardCharacteristics(equipped, state.continuousEffects, seats, state).keywords)
      .toEqual(expect.arrayContaining(['First strike', 'Vigilance']))
    state.activeSeatId = 2
    expect(deriveCardCharacteristics(equipped, state.continuousEffects, seats, state).keywords)
      .not.toEqual(expect.arrayContaining(['First strike', 'Vigilance']))
  })

  it('grants Lotus Ring mana and sacrifices its equipped creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('lotus-ring-host')
    const ring = {
      ...cards.get('Lotus Ring'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, ring)
    const state = createTurnState()

    const activation = activateLandAbility(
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
    expect(activation.ok, activation.error).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.green).toBe(3)
    expect(seats[0].battlefieldCards.some((card) => card.id === creature.id)).toBe(false)
  })

  it('destroys an Equipment with Manriki-Gusari’s granted tap ability', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('manriki-host')
    const gusari = {
      ...cards.get('Manriki-Gusari'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    const equipment = {
      id: 'manriki-target-equipment',
      name: 'Opponent Equipment',
      type_line: 'Artifact — Equipment',
      ownerSeatId: 2,
      rotation: 0,
    }
    seats[0].battlefieldCards.push(creature, gusari)
    seats[1].battlefieldCards.push(equipment)
    const state = createTurnState()

    const activation = activateLandAbility(seats, state, 1, creature.id, 0, equipment.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].graveyardCards.map((card) => card.id)).toContain(equipment.id)
  })

  it('removes flying and prevents noncombat damage with Magebane Armor', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('magebane-host', { keywords: ['Flying'], enteredTurnNumber: 0 })
    const armor = { ...cards.get('Magebane Armor'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(creature, armor)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    equipAndResolve(seats, state, 1, armor.id, creature.id)

    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
      .not.toContain('Flying')
    executeRuleInstruction(
      seats,
      state,
      { kind: 'spell', controllerSeatId: 2, sourceCardId: 'magebane-damage-source' },
      compiled({ type: 'dealDamage', targetCardId: creature.id, amount: 2 }),
      [],
    )
    expect(creature.damageMarked ?? 0).toBe(0)
  })

  it('optionally attaches Magitek Scythe, granting first strike and a must-be-blocked requirement', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const scythe = { ...cards.get('Magitek Scythe'), ownerSeatId: 1 }
    const creature = createCreature('magitek-host', { enteredTurnNumber: 0 })
    const blocker = createCreature('magitek-blocker', { ownerSeatId: 2 })
    seats[0].battlefieldCards.push(scythe, creature)
    seats[1].battlefieldCards.push(blocker)
    const state = createTurnState()
    const queued = queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: scythe.id,
      seatId: 1,
      typeLine: scythe.type_line,
      scryfallUri: scythe.scryfall_uri,
    }], getBattlefieldTriggeredAbilities)

    expect(queued).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.optionalSelection).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(scythe.attachedToCardId).toBe(creature.id)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
      .toContain('First strike')
    expect(creature.mustBeBlockedThisTurnTurnNumber).toBe(state.turnNumber)

    state.step = 'declareAttackers'
    expect(declareAttacker(seats, state, 1, creature.id, 2).ok).toBe(true)
    state.step = 'declareBlockers'
    const mustBlock = advanceCombatStep(seats, state)
    expect(mustBlock.ok).toBe(false)
    expect(declareBlocker(seats, state, 2, blocker.id, creature.id).ok).toBe(true)
    expect(advanceCombatStep(seats, state).ok).toBe(true)
  })

  it('attaches Mantle of Tides on its controller’s second draw of the turn', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const mantle = { ...cards.get('Mantle of Tides'), ownerSeatId: 1 }
    const creature = createCreature('mantle-draw-target')
    seats[0].battlefieldCards.push(mantle, creature)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'card-drawn',
      seatId: 1,
      cardId: 'mantle-first-draw',
    }], getBattlefieldTriggeredAbilities)).toBe(0)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'card-drawn',
      seatId: 1,
      cardId: 'mantle-second-draw',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.optionalSelection).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(mantle.attachedToCardId).toBe(creature.id)
  })

  it('gains life when the creature equipped with Medic’s Kitesail attacks', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('medic-kitesail-host')
    const kitesail = {
      ...cards.get("Medic's Kitesail"),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, kitesail)
    seats[0].lifeTotal = 30
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: creature.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(31)
  })

  it('destroys a target permanent when Meteor Sword enters', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const sword = { ...cards.get('Meteor Sword'), ownerSeatId: 1 }
    const target = {
      id: 'meteor-sword-target',
      name: 'Opponent Artifact',
      type_line: 'Artifact',
      ownerSeatId: 2,
      rotation: 0,
    }
    seats[0].battlefieldCards.push(sword)
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: sword.id,
      seatId: 1,
      typeLine: sword.type_line,
      scryfallUri: sword.scryfall_uri,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].graveyardCards.map((card) => card.id)).toContain(target.id)
  })

  it('uses Meteoric Mace’s catalog Cascade keyword when cast', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const mace = { ...cards.get('Meteoric Mace'), ownerSeatId: 1 }
    const cascadeHit = {
      id: 'meteoric-mace-cascade-hit',
      name: 'Cascade hit',
      type_line: 'Instant',
      cmc: 1,
      ownerSeatId: 1,
      scryfall_uri: 'manual:cascade-hit',
    }
    seats[0].handCards.push(mace)
    seats[0].mainDeck.push(cascadeHit)
    seats[0].manaCounters.red = 2
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, mace.id, getCardSpellDefinition(mace))
    expect(cast.ok, cast.error).toBe(true)
    expect(state.stack).toHaveLength(2)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingCascade).toMatchObject({
      keywordCascade: true,
      card: { id: cascadeHit.id },
    })
  })

  it('destroys a creature with deathtouch that blocks or is blocked by the Mirror Shield creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('mirror-shield-host')
    const shield = {
      ...cards.get('Mirror Shield'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    const deathtouchCreature = createCreature('mirror-shield-deathtouch', {
      ownerSeatId: 2,
      keywords: ['Deathtouch'],
    })
    seats[0].battlefieldCards.push(creature, shield)
    seats[1].battlefieldCards.push(deathtouchCreature)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-blocks-or-becomes-blocked',
      cardId: creature.id,
      otherCardId: deathtouchCreature.id,
      attackerCardId: creature.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].graveyardCards.map((card) => card.id)).toContain(deathtouchCreature.id)
  })

  it('sacrifices Mortarpod’s equipped creature to deal 1 damage to any target', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const creature = createCreature('mortarpod-host')
    const mortarpod = {
      ...cards.get('Mortarpod'),
      ownerSeatId: 1,
      attachedToCardId: creature.id,
    }
    seats[0].battlefieldCards.push(creature, mortarpod)
    const state = createTurnState()

    const activation = activateLandAbility(
      seats,
      state,
      1,
      creature.id,
      0,
      undefined,
      undefined,
      2,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].battlefieldCards.some((card) => card.id === creature.id)).toBe(false)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(39)
  })
})

