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
  loadCards,
  equipAndResolve,
  resolveRemaining,
  resolveEntryTriggers,
} from './support/artifact-equipment-helpers'

describe('Equipment partial-card completion issue #151', () => {
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCards()
  })

  it('resolves Hunter’s Bow entry attachment and damage, and Psychic Paper attachment choices', () => {
    const bowSeats = createSeats()
    const bow = { ...cards.get("Hunter's Bow"), ownerSeatId: 1 }
    const bowHost = createCreature('issue151-hunter-bow-host', { power: '3' })
    const bowTarget = createCreature('issue151-hunter-bow-target', {
      ownerSeatId: 2,
      toughness: '5',
    })
    bowSeats[0].battlefieldCards.push(bow, bowHost)
    bowSeats[1].battlefieldCards.push(bowTarget)
    const bowState = createTurnState()
    expect(queueTriggeredAbilities(bowSeats, bowState, [{
      type: 'permanent-entered',
      cardId: bow.id,
      seatId: 1,
      typeLine: bow.type_line,
      scryfallUri: 'local-test',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(bowState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(bowSeats, bowState, 1, { value: bowHost.id }).ok).toBe(true)
    expect(resolveTopOfStack(bowSeats, bowState, getBattlefieldTriggeredAbilities)
      .pendingKeywordChoice).toBe(true)
    expect(bow.attachedToCardId).toBe(bowHost.id)
    expect(bowState.pendingKeywordChoice?.decision?.options).toContainEqual({ value: 'decline', label: 'Decline' })
    expect(resolvePendingKeywordChoice(bowSeats, bowState, 1, { value: bowTarget.id }).ok).toBe(true)
    expect(bowState.stack).toHaveLength(0)
    expect(bowTarget.damageMarked).toBe(3)
    const bowHostCharacteristics = deriveCardCharacteristics(
      bowHost,
      bowState.continuousEffects,
      bowSeats,
      bowState,
    )
    expect(bowHostCharacteristics.keywords).toContain('Reach')
    expect(getKeywordValue(bowHost, 'Ward', bowSeats, bowState)).toBe(2)

    const paperSeats = createSeats()
    const paper = { ...cards.get('Psychic Paper'), ownerSeatId: 1 }
    const paperHost = createCreature('issue151-psychic-paper-host')
    paperSeats[0].battlefieldCards.push(paper, paperHost)
    paperSeats[0].manaCounters.colorless = 10
    const paperState = createTurnState()
    equipAndResolve(paperSeats, paperState, 1, paper.id, paperHost.id)
    // The name and the creature type are chosen as Psychic Paper becomes attached.
    expect(paperState.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseName', nameKind: 'cardName' })
    const named = resolvePendingKeywordChoice(paperSeats, paperState, 1, { value: 'The Doctor' })
    expect(named.ok, named.error).toBe(true)
    expect(paperState.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseName', nameKind: 'creatureType' })
    const typed = resolvePendingKeywordChoice(paperSeats, paperState, 1, { value: 'Human' })
    expect(typed.ok, typed.error).toBe(true)
    expect(paperState.stack).toHaveLength(0)
    const paperCharacteristics = deriveCardCharacteristics(
      paperHost,
      paperState.continuousEffects,
      paperSeats,
      paperState,
    )
    expect(paperCharacteristics.name).toBe('The Doctor')
    expect(paperCharacteristics.typeLine).toContain('— Human')
    expect(paperCharacteristics.keywords).toContain("Can't be blocked")
    expect(getKeywordValue(paperHost, 'Ward', paperSeats, paperState)).toBe(1)
  })

  it('implements Hot Soup destruction, Hulkbuster Armor’s base stats, and Shield of Kaldra’s named Equipment grant', () => {
    const soupSeats = createSeats()
    const soup = { ...cards.get('Hot Soup'), ownerSeatId: 1 }
    const soupHost = createCreature('issue151-hot-soup-host')
    soup.attachedToCardId = soupHost.id
    const damageTarget = createCreature('issue151-hot-soup-damage-target', {
      damageMarked: 1,
    })
    soupSeats[0].battlefieldCards.push(soup, soupHost)
    soupSeats[1].battlefieldCards.push(damageTarget)
    const soupState = createTurnState()
    expect(queueTriggeredAbilities(soupSeats, soupState, [{
      type: 'damage-dealt',
      sourceCardId: 'issue151-damage-source',
      targetCardId: soupHost.id,
      amount: 1,
      attachedEquipmentCardIds: [soup.id],
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(soupSeats, soupState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(soupSeats[0].graveyardCards).toContain(soupHost)

    const armorSeats = createSeats()
    const armor = { ...cards.get('Hulkbuster Armor'), ownerSeatId: 1 }
    const armorHost = createCreature('issue151-hulkbuster-host')
    armorSeats[0].battlefieldCards.push(armor, armorHost)
    armorSeats[0].manaCounters.colorless = 10
    const armorState = createTurnState()
    equipAndResolve(armorSeats, armorState, 1, armor.id, armorHost.id, 1)
    const armoredCharacteristics = deriveCardCharacteristics(
      armorHost,
      armorState.continuousEffects,
      armorSeats,
      armorState,
    )
    expect(armoredCharacteristics.power).toBe(9)
    expect(armoredCharacteristics.toughness).toBe(9)

    const kaldraSeats = createSeats()
    const shield = { ...cards.get('Shield of Kaldra'), ownerSeatId: 1 }
    const shieldHost = createCreature('issue151-kaldra-host')
    const sword = {
      id: 'issue151-sword-of-kaldra',
      name: 'Sword of Kaldra',
      type_line: 'Artifact — Equipment',
      keywords: [],
    }
    kaldraSeats[0].battlefieldCards.push(shield, shieldHost, sword)
    kaldraSeats[0].manaCounters.colorless = 10
    const kaldraState = createTurnState()
    equipAndResolve(kaldraSeats, kaldraState, 1, shield.id, shieldHost.id)
    refreshBattlefieldRuleEffects(kaldraSeats, kaldraState)
    expect(deriveCardCharacteristics(
      shieldHost,
      kaldraState.continuousEffects,
      kaldraSeats,
      kaldraState,
    ).keywords).toContain('Indestructible')
    expect(deriveCardCharacteristics(
      sword,
      kaldraState.continuousEffects,
      kaldraSeats,
      kaldraState,
    ).keywords).toContain('Indestructible')
  })

  it('resolves Power Fist, Quietus Spike, Mask of Riddles, and Skeleton Key damage triggers', () => {
    const griselbrandSeats = createSeats()
    const griselbrandMask = { ...cards.get('Mask of Griselbrand'), ownerSeatId: 1 }
    const griselbrandHost = createCreature('issue151-griselbrand-host', { power: '4' })
    griselbrandMask.attachedToCardId = griselbrandHost.id
    griselbrandSeats[0].battlefieldCards.push(griselbrandMask, griselbrandHost)
    griselbrandSeats[0].mainDeck.push(
      { id: 'issue151-griselbrand-draw-1' },
      { id: 'issue151-griselbrand-draw-2' },
      { id: 'issue151-griselbrand-draw-3' },
      { id: 'issue151-griselbrand-draw-4' },
    )
    const griselbrandState = createTurnState()
    expect(queueTriggeredAbilities(griselbrandSeats, griselbrandState, [{
      type: 'creature-died',
      cardId: griselbrandHost.id,
      seatId: 1,
      typeLine: griselbrandHost.type_line,
      targetCreaturePower: 4,
      attachedEquipmentCardIds: [griselbrandMask.id],
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(griselbrandSeats, griselbrandState, getBattlefieldTriggeredAbilities)
      .pendingKeywordChoice).toBe(true)
    expect(griselbrandState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(griselbrandSeats, griselbrandState, 1, { value: 'yes' }).ok).toBe(true)
    expect(resolveRemaining(griselbrandSeats, griselbrandState)).toBe(true)
    expect(griselbrandSeats[0].lifeTotal).toBe(36)
    expect(griselbrandSeats[0].handCards).toHaveLength(4)

    const fistSeats = createSeats()
    const fist = { ...cards.get('Power Fist'), ownerSeatId: 1 }
    const fistHost = createCreature('issue151-power-fist-host')
    fist.attachedToCardId = fistHost.id
    fistSeats[0].battlefieldCards.push(fist, fistHost)
    const fistState = createTurnState()
    expect(queueTriggeredAbilities(fistSeats, fistState, [{
      type: 'damage-dealt',
      sourceCardId: fistHost.id,
      targetSeatId: 2,
      amount: 3,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(fistSeats, fistState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(fistHost.plusOneCounters).toBe(3)

    const spikeSeats = createSeats()
    const spike = { ...cards.get('Quietus Spike'), ownerSeatId: 1 }
    const spikeHost = createCreature('issue151-quietus-host')
    spike.attachedToCardId = spikeHost.id
    spikeSeats[0].battlefieldCards.push(spike, spikeHost)
    spikeSeats[1].lifeTotal = 37
    const spikeState = createTurnState()
    expect(queueTriggeredAbilities(spikeSeats, spikeState, [{
      type: 'damage-dealt',
      sourceCardId: spikeHost.id,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(spikeSeats, spikeState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(spikeSeats[1].lifeTotal).toBe(18)

    const riddlesSeats = createSeats()
    const mask = { ...cards.get('Mask of Riddles'), ownerSeatId: 1 }
    const riddlesHost = createCreature('issue151-riddles-host')
    mask.attachedToCardId = riddlesHost.id
    riddlesSeats[0].battlefieldCards.push(mask, riddlesHost)
    riddlesSeats[0].mainDeck.push({ id: 'issue151-riddles-draw', name: 'Drawn card' })
    const riddlesState = createTurnState()
    expect(queueTriggeredAbilities(riddlesSeats, riddlesState, [{
      type: 'damage-dealt',
      sourceCardId: riddlesHost.id,
      targetSeatId: 2,
      amount: 1,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(riddlesSeats, riddlesState, getBattlefieldTriggeredAbilities)
      .pendingKeywordChoice).toBe(true)
    expect(riddlesState.pendingKeywordChoice?.kind).toBe('effect-decision')
    // The effect engine continues resolution as soon as the choice is made.
    expect(resolvePendingKeywordChoice(riddlesSeats, riddlesState, 1, { value: 'yes' }).ok).toBe(true)
    expect(riddlesState.stack).toEqual([])
    expect(riddlesSeats[0].handCards).toHaveLength(1)

    const keySeats = createSeats()
    const key = { ...cards.get('Skeleton Key'), ownerSeatId: 1 }
    const keyHost = createCreature('issue151-skeleton-key-host')
    key.attachedToCardId = keyHost.id
    keySeats[0].battlefieldCards.push(key, keyHost)
    keySeats[0].mainDeck.push({ id: 'issue151-key-draw', name: 'Drawn card' })
    keySeats[0].handCards.push({ id: 'issue151-key-discard', name: 'Discard card' })
    const keyState = createTurnState()
    expect(queueTriggeredAbilities(keySeats, keyState, [{
      type: 'damage-dealt',
      sourceCardId: keyHost.id,
      targetSeatId: 2,
      amount: 1,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(keySeats, keyState, getBattlefieldTriggeredAbilities)
      .pendingKeywordChoice).toBe(true)
    expect(keyState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(keySeats, keyState, 1, { value: 'yes' }).ok).toBe(true)
    expect(keyState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice(keySeats, keyState, 1, {
      value: 'issue151-key-discard',
    }).ok).toBe(true)
    expect(keySeats[0].handCards).toHaveLength(1)
    expect(keySeats[0].graveyardCards.some((card: any) =>
      card.id === 'issue151-key-discard')).toBe(true)
  })

  it('resolves attack triggers for Inquisitorial Rosette, Moonsilver Spear, and Reaper’s Talisman', () => {
    const rosetteSeats = createSeats()
    const rosette = { ...cards.get('Inquisitorial Rosette'), ownerSeatId: 1 }
    const rosetteHost = createCreature('issue151-rosette-host')
    rosette.attachedToCardId = rosetteHost.id
    rosetteSeats[0].battlefieldCards.push(rosette, rosetteHost)
    const rosetteState = createTurnState({
      attackers: [{ cardId: rosetteHost.id, defenderSeatId: 2 }],
    })
    expect(queueTriggeredAbilities(rosetteSeats, rosetteState, [{
      type: 'creature-attacks',
      cardId: rosetteHost.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(rosetteSeats, rosetteState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    const astartes = rosetteSeats[0].battlefieldCards.find((card: any) =>
      card.name === 'Astartes Warrior')
    expect(astartes).toBeDefined()
    expect(astartes.rotation).toBe(90)
    expect(astartes.power).toBe(2)
    expect(deriveCardCharacteristics(
      rosetteHost,
      rosetteState.continuousEffects,
      rosetteSeats,
      rosetteState,
    ).keywords).toContain('Menace')

    const spearSeats = createSeats()
    const spear = { ...cards.get('Moonsilver Spear'), ownerSeatId: 1 }
    const spearHost = createCreature('issue151-moonsilver-host')
    spear.attachedToCardId = spearHost.id
    spearSeats[0].battlefieldCards.push(spear, spearHost)
    const spearState = createTurnState({
      attackers: [{ cardId: spearHost.id, defenderSeatId: 2 }],
    })
    expect(queueTriggeredAbilities(spearSeats, spearState, [{
      type: 'creature-attacks',
      cardId: spearHost.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(spearSeats, spearState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const angel = spearSeats[0].battlefieldCards.find((card: any) => card.name === 'Angel')
    expect(angel?.power).toBe(4)
    expect(angel?.rotation).toBe(90)
    expect(angel?.keywords).toContain('Flying')

    const talismanSeats = createSeats()
    const talisman = { ...cards.get("Reaper's Talisman"), ownerSeatId: 1 }
    const talismanHost = createCreature('issue151-reaper-host')
    talisman.attachedToCardId = talismanHost.id
    talismanSeats[0].battlefieldCards.push(talisman, talismanHost)
    talismanSeats[1].lifeTotal = 40
    const talismanState = createTurnState({
      attackers: [{ cardId: talismanHost.id, defenderSeatId: 2 }],
    })
    expect(queueTriggeredAbilities(talismanSeats, talismanState, [{
      type: 'creature-attacks',
      cardId: talismanHost.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(2)
    expect(resolveTopOfStack(talismanSeats, talismanState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(resolveTopOfStack(talismanSeats, talismanState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(talismanSeats[1].lifeTotal).toBe(38)
    expect(talismanSeats[0].lifeTotal).toBe(42)
    expect(deriveCardCharacteristics(
      talismanHost,
      talismanState.continuousEffects,
      talismanSeats,
      talismanState,
    ).keywords).toContain('Deathtouch')
  })

  it('supports Infantry Shield mobilize, all four colored Rings, and Ring of Evos Isle’s activation', () => {
    const shieldSeats = createSeats()
    const infantry = { ...cards.get('Infantry Shield'), ownerSeatId: 1 }
    const infantryHost = createCreature('issue151-infantry-host', { power: '3' })
    shieldSeats[0].battlefieldCards.push(infantry, infantryHost)
    shieldSeats[0].manaCounters.colorless = 10
    const shieldState = createTurnState()
    equipAndResolve(shieldSeats, shieldState, 1, infantry.id, infantryHost.id)
    expect(getKeywordValue(infantryHost, 'Mobilize', shieldSeats, shieldState)).toBe(3)
    expect(queueTriggeredAbilities(shieldSeats, shieldState, [{
      type: 'mobilize-triggered',
      cardId: infantryHost.id,
      seatId: 1,
      targetSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(shieldSeats, shieldState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const mobilized = shieldSeats[0].battlefieldCards.filter((card: any) =>
      card.mobilizeToken === true)
    expect(mobilized).toHaveLength(3)
    expect(mobilized.every((card: any) => card.rotation === 90)).toBe(true)
    const endStepState = createTurnState({ step: 'postcombatMain' })
    const endStep = advanceCombatStep(
      shieldSeats,
      endStepState,
      getBattlefieldTriggeredAbilities,
    )
    expect(endStep.ok).toBe(true)
    expect(endStep.turnState.step).toBe('endStep')
    expect(endStep.queuedTriggerCount).toBe(3)
    for (let index = 0; index < 3; index += 1) {
      expect(resolveTopOfStack(shieldSeats, endStep.turnState, getBattlefieldTriggeredAbilities).ok)
        .toBe(true)
    }
    expect(shieldSeats[0].battlefieldCards.filter((card: any) =>
      card.mobilizeToken === true)).toHaveLength(0)

    const ringSeats = createSeats()
    const rings = [
      { name: 'Ring of Evos Isle', color: 'U' },
      { name: 'Ring of Kalonia', color: 'G' },
      { name: 'Ring of Thune', color: 'W' },
      { name: 'Ring of Valkas', color: 'R' },
    ].map(({ name, color }, index) => {
      const equipment = { ...cards.get(name), ownerSeatId: 1 }
      const host = createCreature(`issue151-ring-host-${index}`, { colors: [color] })
      equipment.attachedToCardId = host.id
      ringSeats[0].battlefieldCards.push(equipment, host)
      return { equipment, host }
    })
    const ringState = createTurnState()
    expect(queueTriggeredAbilities(ringSeats, ringState, [{
      type: 'upkeep-begins',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(4)
    for (let index = 0; index < rings.length; index += 1) {
      expect(resolveTopOfStack(ringSeats, ringState, getBattlefieldTriggeredAbilities).ok)
        .toBe(true)
    }
    expect(rings.every(({ host }) => host.plusOneCounters === 1)).toBe(true)
    const evosRing = rings[0].equipment
    ringSeats[0].manaCounters.colorless = 2
    expect(activateLandAbility(ringSeats, ringState, 1, evosRing.id).ok).toBe(true)
    expect(resolveTopOfStack(ringSeats, ringState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(
      rings[0].host,
      ringState.continuousEffects,
      ringSeats,
      ringState,
    ).keywords).toContain('Hexproof')
  })

  it('prevents Baldric damage for a full party and handles Battle-Mace payment or return', () => {
    const partySeats = createSeats()
    const baldric = { ...cards.get('Multiclass Baldric'), ownerSeatId: 1 }
    const partyHost = createCreature('issue151-party-host')
    partySeats[0].battlefieldCards.push(
      baldric,
      partyHost,
      createCreature('issue151-party-cleric', { type_line: 'Creature — Cleric' }),
      createCreature('issue151-party-rogue', { type_line: 'Creature — Rogue' }),
      createCreature('issue151-party-warrior', { type_line: 'Creature — Warrior' }),
      createCreature('issue151-party-wizard', { type_line: 'Creature — Wizard' }),
    )
    partySeats[0].manaCounters.colorless = 5
    const partyState = createTurnState()
    equipAndResolve(partySeats, partyState, 1, baldric.id, partyHost.id)
    executeRuleInstruction(partySeats, partyState, {
      controllerSeatId: 2,
      sourceCardId: 'issue151-damage-source',
    }, compiled({
      type: 'dealDamage',
      targetCardId: partyHost.id,
      amount: 3,
    }), [])
    expect(partyHost.damageMarked ?? 0).toBe(0)

    const maceSeats = createSeats()
    const mace = { ...cards.get('Nazgûl Battle-Mace'), ownerSeatId: 1 }
    const maceHost = createCreature('issue151-mace-host')
    const sacrificed = createCreature('issue151-mace-sacrificed', { ownerSeatId: 2 })
    mace.attachedToCardId = maceHost.id
    maceSeats[0].battlefieldCards.push(mace, maceHost)
    maceSeats[1].graveyardCards.push(sacrificed)
    const maceState = createTurnState()
    expect(queueTriggeredAbilities(maceSeats, maceState, [{
      type: 'permanent-sacrificed',
      cardId: sacrificed.id,
      seatId: 2,
      typeLine: sacrificed.type_line,
      leftBattlefield: true, reason: 'sacrifice', cardSnapshot: structuredClone(sacrificed),
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(maceSeats, maceState, getBattlefieldTriggeredAbilities)
      .pendingKeywordChoice).toBe(true)
    expect(maceState.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(resolvePendingKeywordChoice(maceSeats, maceState, 2, { value: 'no' }).ok).toBe(true)
    expect(maceSeats[0].battlefieldCards.some((card: any) => card.id === sacrificed.id)).toBe(true)

    const paySeats = createSeats()
    const payMace = { ...cards.get('Nazgûl Battle-Mace'), ownerSeatId: 1 }
    const payHost = createCreature('issue151-mace-pay-host')
    const paySacrificed = createCreature('issue151-mace-pay-sacrificed', { ownerSeatId: 2 })
    payMace.attachedToCardId = payHost.id
    paySeats[0].battlefieldCards.push(payMace, payHost)
    paySeats[1].graveyardCards.push(paySacrificed)
    const payState = createTurnState()
    expect(queueTriggeredAbilities(paySeats, payState, [{
      type: 'permanent-sacrificed',
      cardId: paySacrificed.id,
      seatId: 2,
      typeLine: paySacrificed.type_line,
      leftBattlefield: true, reason: 'sacrifice', cardSnapshot: structuredClone(paySacrificed),
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(paySeats, payState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolvePendingKeywordChoice(paySeats, payState, 2, { value: 'yes' }).ok).toBe(true)
    expect(paySeats[1].lifeTotal).toBe(37)
    expect(paySeats[1].graveyardCards).toContain(paySacrificed)
  })

  it('returns Resurrection Orb’s creature under its owner’s control at the next end step and manifests for Killer’s Mask', () => {
    const orbSeats = createSeats()
    const orb = { ...cards.get('Resurrection Orb'), ownerSeatId: 1 }
    const deadCreature = createCreature('issue151-orb-dead-creature', { ownerSeatId: 2 })
    orb.attachedToCardId = deadCreature.id
    orbSeats[0].battlefieldCards.push(orb)
    orbSeats[1].graveyardCards.push(deadCreature)
    const orbState = createTurnState()
    expect(queueTriggeredAbilities(orbSeats, orbState, [{
      type: 'creature-died',
      cardId: deadCreature.id,
      seatId: 2,
      typeLine: deadCreature.type_line,
      targetCreaturePower: 2,
      attachedEquipmentCardIds: [orb.id],
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(orbSeats, orbState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deadCreature.returnToBattlefieldAtNextEndStep).toBe(true)
    expect(queueTriggeredAbilities(orbSeats, orbState, [{
      type: 'end-step-begins',
      cardId: deadCreature.id,
      seatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(orbSeats, orbState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(orbSeats[1].battlefieldCards.some((card: any) => card.id === deadCreature.id)).toBe(true)
    expect(orbSeats[0].battlefieldCards.some((card: any) => card.id === deadCreature.id)).toBe(false)

    const maskSeats = createSeats()
    const mask = { ...cards.get("Killer's Mask"), ownerSeatId: 1 }
    maskSeats[0].battlefieldCards.push(mask)
    const manifested = {
      id: 'issue151-killer-manifested',
      name: 'Hidden creature',
      type_line: 'Creature — Human',
      power: '2',
      toughness: '3',
      keywords: [],
    }
    const discarded = { id: 'issue151-killer-discarded', name: 'Other card' }
    maskSeats[0].mainDeck.push(manifested, discarded)
    const maskState = createTurnState()
    expect(queueTriggeredAbilities(maskSeats, maskState, [{
      type: 'permanent-entered',
      cardId: mask.id,
      seatId: 1,
      typeLine: mask.type_line,
      scryfallUri: 'local-test',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(maskSeats, maskState, getBattlefieldTriggeredAbilities)
      .pendingKeywordChoice).toBe(true)
    expect(maskState.pendingKeywordChoice?.decision?.type).toMatch(/^(chooseOption|chooseObjects)$/)
    expect(resolvePendingKeywordChoice(maskSeats, maskState, 1, { value: manifested.id }).ok)
      .toBe(true)
    expect(maskState.stack).toHaveLength(0)
    expect(maskSeats[0].battlefieldCards.some((card: any) =>
      card.id === manifested.id && card.isManifestedFaceDown === true)).toBe(true)
    expect(mask.attachedToCardId).toBe(manifested.id)
  })

  it('supports Rover Blades as an Equipment Vehicle with crew 2 and its own double strike', () => {
    const seats = createSeats()
    const rover = { ...cards.get('Rover Blades'), ownerSeatId: 1 }
    const crew = createCreature('issue151-rover-crew')
    seats[0].battlefieldCards.push(rover, crew)
    const state = createTurnState()
    const activated = activateKeywordAbility(
      seats,
      state,
      1,
      rover.id,
      'crew',
      undefined,
      undefined,
      [crew.id],
    )
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(
      rover,
      state.continuousEffects,
      seats,
      state,
    )
    expect(characteristics.typeLine).toContain('Creature')
    expect(characteristics.keywords).toContain('Double strike')
    expect(getCardRuleDefinition(rover)?.keywordAbilities?.crew?.amount).toBe(2)
  })
})

describe('Equipment partial-card completion issue #152', () => {
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCards()
  })

  it('searches and casts a red instant with Sunforger, then shuffles the library', () => {
    const seats = createSeats()
    const sunforger = { ...cards.get('Sunforger'), ownerSeatId: 1 }
    const host = createCreature('issue152-sunforger-host')
    const shock = { ...cards.get('Shock'), colors: ['R'], ownerSeatId: 1 }
    sunforger.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sunforger, host)
    seats[0].mainDeck.push(shock)
    seats[0].deckCount = 1
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.white = 1
    const state = createTurnState()

    const activation = activateLandAbility(seats, state, 1, sunforger.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(sunforger.attachedToCardId).toBeUndefined()
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options?.[0]).toMatchObject({ zone: 'library', free: true })
    expect(state.pendingKeywordChoice?.decision?.options?.map((card: any) => card.id))
      .toContain(shock.id)
    // The table finds the offered card in the library.
    expect(getEffectCastOfferCard(seats, state, 1, 'effect', shock.id)).toBe(shock)
    expect(getEffectCastOfferCard(seats, state, 1, 'hand', shock.id)).toBeNull()

    const cast = castSpell(
      seats,
      state,
      1,
      shock.id,
      getCardSpellDefinition(shock),
      { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'effect' },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(seats[0].mainDeck).toHaveLength(0)
    expect(state.pendingKeywordChoice).toBeNull()
    expect(state.stack.at(-1)?.cardSnapshot?.id).toBe(shock.id)
  })

  it('lets Sunforger fail to find a red or white instant, then shuffles the library', () => {
    const seats = createSeats()
    const sunforger = { ...cards.get('Sunforger'), ownerSeatId: 1 }
    const host = createCreature('issue152-sunforger-decline-host')
    const shock = { ...cards.get('Shock'), colors: ['R'], ownerSeatId: 1 }
    const filler = { id: 'issue152-sunforger-filler', name: 'Filler', ownerSeatId: 1, type_line: 'Creature' }
    sunforger.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sunforger, host)
    seats[0].mainDeck.push(shock, filler)
    seats[0].deckCount = 2
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.white = 1
    const state = createTurnState()
    expect(activateLandAbility(seats, state, 1, sunforger.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    // A search for a card with a stated quality may fail to find (rule 701.19b).
    const declined = resolvePendingKeywordChoice(seats, state, 1, { value: 'decline' }, getBattlefieldTriggeredAbilities)
    expect(declined.ok, declined.error).toBe(true)
    expect(state.pendingKeywordChoice).toBeNull()
    expect(state.stack).toHaveLength(0)
    expect(seats[0].mainDeck.map((card: any) => card.id).sort()).toEqual([filler.id, shock.id].sort())
  })

  it("stops Sunforger casting from the library under Grafdigger's Cage", () => {
    const seats = createSeats()
    const sunforger = { ...cards.get('Sunforger'), ownerSeatId: 1 }
    const host = createCreature('issue152-sunforger-cage-host')
    const cage = { id: 'issue152-cage', name: "Grafdigger's Cage", type_line: 'Artifact', ownerSeatId: 2 }
    const shock = { ...cards.get('Shock'), colors: ['R'], ownerSeatId: 1 }
    sunforger.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sunforger, host)
    seats[1].battlefieldCards.push(cage)
    seats[0].mainDeck.push(shock)
    seats[0].deckCount = 1
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.white = 1
    const state = createTurnState()
    expect(activateLandAbility(seats, state, 1, sunforger.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const cast = castSpell(seats, state, 1, shock.id, getCardSpellDefinition(shock), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok).toBe(false)
    expect(cast.error).toMatch(/Grafdigger/)
    expect(seats[0].mainDeck.map((card: any) => card.id)).toEqual([shock.id])
  })

  it('blinks an owned creature and searches for a basic land with Sword of Hearth and Home', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of Hearth and Home'), ownerSeatId: 1 }
    const host = createCreature('issue152-hearth-home-host')
    const target = createCreature('issue152-hearth-home-target', { ownerSeatId: 1 })
    const forest = {
      id: 'issue152-hearth-home-forest',
      name: 'Forest',
      ownerSeatId: 1,
      type_line: 'Basic Land — Forest',
      tags: ['Basic Land', 'Forest'],
    }
    sword.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sword, host)
    seats[1].battlefieldCards.push(target)
    seats[0].mainDeck.push(forest)
    seats[0].deckCount = 1
    const state = createTurnState()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: host.id,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card: any) => card.id === target.id)).toBe(true)
    expect(seats[1].battlefieldCards.some((card: any) => card.id === target.id)).toBe(false)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toContain(forest.id)
    expect(resolveLandcycling(seats[0], forest.id, Math.random, false, state, seats).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card: any) => card.id === forest.id)?.rotation).toBe(90)
  })

  it('casts an eligible graveyard spell with Sword of Once and Future and exiles it afterward', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of Once and Future'), ownerSeatId: 1 }
    const host = createCreature('issue152-once-future-host')
    const opt = { ...cards.get('Opt'), ownerSeatId: 1 }
    sword.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sword, host)
    seats[0].graveyardCards.push(opt)
    seats[0].graveyardCount = 1
    seats[0].mainDeck.push(
      { id: 'issue152-once-future-top-1', name: 'Top card one' },
      { id: 'issue152-once-future-top-2', name: 'Top card two' },
    )
    const state = createTurnState()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: host.id,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)

    const inspection = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(inspection.pendingInspectionChoice).toBe(true)
    expect(resolveInspection(seats[0], ['top', 'top'], [0, 1]).ok).toBe(true)
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    const choice = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(choice.ok, choice.error).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options?.[0])
      .toMatchObject({ zone: 'graveyard', free: true, exileOnResolve: true })
    expect(state.pendingKeywordChoice?.decision?.options?.map((card: any) => card.id))
      .toContain(opt.id)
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
    expect(state.stack.at(-1)?.exileOnResolve).toBe(true)
    const spellResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(spellResolution.pendingInspectionChoice).toBe(true)
    expect(resolveInspection(seats[0], ['top'], [0]).ok).toBe(true)
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].exileCards?.some((card: any) => card.id === opt.id)).toBe(true)
    expect(seats[0].graveyardCards.some((card: any) => card.id === opt.id)).toBe(false)
  })

  it('lets Sword of the Paruns tap its equipped creature and applies both conditional boosts', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of the Paruns'), ownerSeatId: 1 }
    const host = createCreature('issue152-paruns-host')
    const other = createCreature('issue152-paruns-other')
    sword.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sword, host, other)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()
    refreshBattlefieldRuleEffects(seats, state)

    expect(deriveCardCharacteristics(host, state.continuousEffects, seats, state).toughness)
      .toBe(4)
    expect(deriveCardCharacteristics(other, state.continuousEffects, seats, state).toughness)
      .toBe(4)
    const activation = activateLandAbility(seats, state, 1, sword.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value)).toContain('tap')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'tap' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(host.rotation).toBe(90)
    expect(deriveCardCharacteristics(host, state.continuousEffects, seats, state).power)
      .toBe(4)
    expect(deriveCardCharacteristics(other, state.continuousEffects, seats, state).power)
      .toBe(4)
  })

  it('casts creature spells from the top of the library while Summoning Materia is attached', () => {
    const seats = createSeats()
    const materia = { ...cards.get('Summoning Materia'), ownerSeatId: 1 }
    const host = createCreature('issue152-materia-host')
    const bears = { ...cards.get('Grizzly Bears'), ownerSeatId: 1 }
    materia.attachedToCardId = host.id
    seats[0].battlefieldCards.push(materia, host)
    seats[0].mainDeck.push(bears)
    seats[0].deckCount = 1
    seats[0].manaCounters.colorless = 1
    seats[0].manaCounters.green = 1
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      bears.id,
      getCardSpellDefinition(bears),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'libraryTop' },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(seats[0].mainDeck).toHaveLength(0)
    expect(state.stack.at(-1)?.cardSnapshot?.id).toBe(bears.id)
  })

  it('grants and tracks an additional land play from Sword of Forge and Frontier', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of Forge and Frontier'), ownerSeatId: 1 }
    const host = createCreature('issue152-forge-frontier-host')
    sword.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sword, host)
    seats[0].mainDeck.push(
      { id: 'issue152-forge-frontier-exile-1', name: 'Exiled card one' },
      { id: 'issue152-forge-frontier-exile-2', name: 'Exiled card two' },
    )
    seats[0].handCards.push(
      { id: 'issue152-land-one', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1 },
      { id: 'issue152-land-two', name: 'Island', type_line: 'Basic Land — Island', ownerSeatId: 1 },
      { id: 'issue152-land-three', name: 'Plains', type_line: 'Basic Land — Plains', ownerSeatId: 1 },
    )
    const state = createTurnState()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: host.id,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.additionalLandPlaysThisTurn).toBe(1)
    expect(playBasicLand(seats, state, 1, 'issue152-land-one').ok).toBe(true)
    expect(playBasicLand(seats, state, 1, 'issue152-land-two').ok).toBe(true)
    expect(playBasicLand(seats, state, 1, 'issue152-land-three').ok).toBe(false)
    expect(state.landPlaysThisTurn).toBe(2)
  })

  it('creates a tapped Fish and attaches Starforged Sword when its Gift is promised', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Starforged Sword'), ownerSeatId: 1 }
    const host = createCreature('issue152-starforged-host', { keywords: ['Flying'] })
    seats[0].handCards.push(sword)
    seats[0].battlefieldCards.push(host)
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()
    const definition = getCardSpellDefinition(sword)

    expect(definition?.gift).toMatchObject({
      kind: 'token',
      timing: 'enters',
      tokenName: 'Fish',
      tapped: true,
    })
    const cast = castSpell(
      seats,
      state,
      1,
      sword.id,
      definition,
      {},
      getBattlefieldTriggeredAbilities,
      { giftPromised: true, giftTargetSeatId: 2 },
    )
    expect(cast.ok, cast.error).toBe(true)

    for (let step = 0; step < 8 && (state.stack.length > 0 || state.pendingKeywordChoice); step += 1) {
      if (state.pendingKeywordChoice) {
        expect(resolvePendingKeywordChoice(seats, state, 1, { value: host.id }).ok).toBe(true)
      } else {
        const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        expect(resolution.ok, resolution.error).toBe(true)
      }
    }

    expect(state.stack).toHaveLength(0)
    expect(state.pendingKeywordChoice).toBeFalsy()
    const battlefieldSword = seats[0].battlefieldCards.find((card) => card.id === sword.id)
    expect(battlefieldSword?.attachedToCardId).toBe(host.id)
    expect(deriveCardCharacteristics(host, state.continuousEffects, seats, state).keywords)
      .not.toContain('Flying')
    expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Fish',
      isToken: true,
      rotation: 90,
    }))
  })

  it('exiles Strata Scythe’s searched land and uses its name for scaling', () => {
    const seats = createSeats()
    const scythe = { ...cards.get('Strata Scythe'), ownerSeatId: 1 }
    const host = createCreature('issue152-strata-host')
    const forest = {
      id: 'issue152-strata-forest',
      name: 'Forest',
      ownerSeatId: 1,
      type_line: 'Basic Land — Forest',
    }
    scythe.attachedToCardId = host.id
    seats[0].battlefieldCards.push(scythe, host,
      { ...forest, id: 'issue152-strata-battlefield-forest-1' },
      { ...forest, id: 'issue152-strata-battlefield-forest-2' })
    seats[0].mainDeck.push(forest)
    seats[0].deckCount = 1
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: scythe.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    const search = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(search.ok, search.error).toBe(true)
    expect(seats[0].pendingLandcycling?.destination).toBe('exileLinked')
    expect(seats[0].pendingLandcycling?.candidateCardIds).toContain(forest.id)
    expect(resolveLandcycling(seats[0], forest.id, Math.random, false, state, seats).ok).toBe(true)

    expect(seats[0].mainDeck).not.toContain(forest)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({
      id: forest.id,
      exiledWithCardId: scythe.id,
    }))
    expect(scythe.imprintedCardName).toBe('Forest')
    refreshBattlefieldRuleEffects(seats, state)
    const characteristics = deriveCardCharacteristics(host, state.continuousEffects, seats, state)
    expect(characteristics.power).toBe(2)
    expect(characteristics.toughness).toBe(2)
  })

  it('uses the equipped creature’s name for nonlegendary creature cards in the library', () => {
    const seats = createSeats()
    const spyKit = { ...cards.get('Spy Kit'), ownerSeatId: 1 }
    const host = createCreature('issue152-spy-kit-host', { name: 'Library Alias' })
    const bears = { ...cards.get('Grizzly Bears'), ownerSeatId: 1 }
    const legendary = {
      id: 'issue152-spy-kit-legendary',
      name: 'Legendary Creature',
      type_line: 'Legendary Creature — Elf',
    }
    spyKit.attachedToCardId = host.id
    seats[0].battlefieldCards.push(spyKit, host)
    const state = createTurnState()
    executeRuleInstruction(
      seats,
      state,
      { sourceCardId: spyKit.id, controllerSeatId: 1 },
      attachTo(host.id),
      [],
    )
    refreshBattlefieldRuleEffects(seats, state)

    expect(matchesCyclingSearch(bears, 'name', host.name, seats)).toBe(true)
    expect(matchesCyclingSearch(bears, 'name', bears.name, seats)).toBe(false)
    expect(matchesCyclingSearch(legendary, 'name', host.name, seats)).toBe(false)
  })

  it('grants Summoning Materia’s green mana ability while attached', () => {
    const seats = createSeats()
    const materia = { ...cards.get('Summoning Materia'), ownerSeatId: 1 }
    const host = createCreature('issue152-materia-mana-host')
    materia.attachedToCardId = host.id
    seats[0].battlefieldCards.push(materia, host)
    const state = createTurnState()
    refreshBattlefieldRuleEffects(seats, state)
    const definition = getCardActivatedAbilityDefinition(host, seats)
    const abilityIndex = definition?.activatedAbilities?.findIndex((ability: any) =>
      ability.grantedByEquipmentCardId === materia.id) ?? -1

    expect(cardHasRule(materia, 'topOfLibraryLook')).toBe(true)
    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    const activation = activateLandAbility(seats, state, 1, host.id, abilityIndex)
    expect(activation.ok, activation.error).toBe(true)
    expect(host.rotation).toBe(90)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.green).toBe(1)
  })

  it('attaches Squire’s Lightblade, Stolen Stark Tech, and Super Suit on entry', () => {
    const cases = [
      { name: "Squire's Lightblade", color: 'white', keyword: 'First strike' },
      { name: 'Stolen Stark Tech', color: 'black', keyword: 'Indestructible', generic: 1 },
      { name: 'Super Suit', color: 'blue', untap: true, generic: 1 },
    ]

    for (const [index, testCase] of cases.entries()) {
      const seats = createSeats()
      const equipment = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const host = createCreature(`issue152-entry-attach-host-${index}`, { rotation: 90 })
      seats[0].handCards.push(equipment)
      seats[0].battlefieldCards.push(host)
      seats[0].manaCounters[testCase.color] = 1
      seats[0].manaCounters.colorless = testCase.generic ?? 0
      const state = createTurnState()

      expect(getCardSpellDefinition(equipment)?.speed).toBe('instant')
      const cast = castSpell(
        seats,
        state,
        1,
        equipment.id,
        getCardSpellDefinition(equipment),
        {},
        getBattlefieldTriggeredAbilities,
      )
      expect(cast.ok, cast.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      resolveEntryTriggers(seats, state, 1, host.id)

      const battlefieldEquipment = seats[0].battlefieldCards.find((card) =>
        card.id === equipment.id)
      expect(battlefieldEquipment?.attachedToCardId).toBe(host.id)
      if (testCase.keyword) {
        expect(deriveCardCharacteristics(host, state.continuousEffects, seats, state).keywords)
          .toContain(testCase.keyword)
      }
      if (testCase.untap) expect(host.rotation).toBe(0)
    }
  })

  it('creates Stalactite Dagger’s Shapeshifter and grants all creature types', () => {
    const seats = createSeats()
    const dagger = { ...cards.get('Stalactite Dagger'), ownerSeatId: 1 }
    const host = createCreature('issue152-stalactite-host')
    seats[0].battlefieldCards.push(dagger, host)
    const state = createTurnState()
    executeRuleInstruction(
      seats,
      state,
      { sourceCardId: dagger.id, controllerSeatId: 1 },
      attachTo(host.id),
      [],
    )

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: dagger.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(host, state.continuousEffects, seats, state)
    expect(characteristics.allCreatureTypes).toBe(true)
    expect(hasCreatureSubtype(host, 'Elf', characteristics)).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Shapeshifter',
      isToken: true,
      power: 1,
      toughness: 1,
    }))
  })

  it('untaps Sting’s creature and grants first strike only against Goblins or Orcs', () => {
    const seats = createSeats()
    const sting = { ...cards.get('Sting, the Glinting Dagger'), ownerSeatId: 1 }
    const host = createCreature('issue152-sting-host', { rotation: 90 })
    const attacker = createCreature('issue152-sting-attacker', {
      ownerSeatId: 2,
      type_line: 'Creature — Human',
    })
    seats[0].battlefieldCards.push(sting, host)
    seats[1].battlefieldCards.push(attacker)
    const state = createTurnState()
    executeRuleInstruction(
      seats,
      state,
      { sourceCardId: sting.id, controllerSeatId: 1 },
      attachTo(host.id),
      [],
    )

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'beginning-of-combat',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(host.rotation).toBe(0)
    expect(deriveCardCharacteristics(host, state.continuousEffects, seats, state).keywords)
      .toContain('Haste')

    state.blockers = [{ cardId: host.id, attackerId: attacker.id }]
    expect(deriveCardCharacteristics(host, state.continuousEffects, seats, state).keywords)
      .not.toContain('First strike')
    attacker.type_line = 'Creature — Goblin'
    expect(deriveCardCharacteristics(host, state.continuousEffects, seats, state).keywords)
      .toContain('First strike')
    state.attackers = [{ cardId: host.id }]
    state.blockers = [{ cardId: attacker.id, attackerId: host.id }]
    expect(deriveCardCharacteristics(host, state.continuousEffects, seats, state).keywords)
      .toContain('First strike')
  })

  it('skips Stitcher’s Graft creature’s next untap and sacrifices it when unattached', () => {
    const seats = createSeats()
    const graft = { ...cards.get("Stitcher's Graft"), ownerSeatId: 1 }
    const host = createCreature('issue152-graft-host', { rotation: 90 })
    seats[0].battlefieldCards.push(graft, host)
    const state = createTurnState()
    executeRuleInstruction(
      seats,
      state,
      { sourceCardId: graft.id, controllerSeatId: 1 },
      attachTo(host.id),
      [],
    )

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: host.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(host.doesNotUntapNextTurn).toBe(true)
    beginTurn(seats, state, 1)
    expect(host.rotation).toBe(90)

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'equipment-became-unattached',
      cardId: graft.id,
      targetCardId: host.id,
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(host)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: host.id }))
  })

  it('draws with Stormbeacon Blade at three attackers and lets Stormrider Rig attach optionally', () => {
    const seats = createSeats()
    const blade = { ...cards.get('Stormbeacon Blade'), ownerSeatId: 1 }
    const bladeHost = createCreature('issue152-stormbeacon-host')
    const otherAttackers = [
      createCreature('issue152-stormbeacon-attacker-2'),
      createCreature('issue152-stormbeacon-attacker-3'),
    ]
    blade.attachedToCardId = bladeHost.id
    seats[0].battlefieldCards.push(blade, bladeHost, ...otherAttackers)
    seats[0].mainDeck.push({ id: 'issue152-stormbeacon-draw', name: 'Drawn card' })
    const state = createTurnState()
    state.attackers = [{ cardId: bladeHost.id }, { cardId: otherAttackers[0].id }]

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: bladeHost.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(0)
    state.attackers.push({ cardId: otherAttackers[1].id })
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: bladeHost.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({
      id: 'issue152-stormbeacon-draw',
    }))

    const rig = { ...cards.get('Stormrider Rig'), ownerSeatId: 1 }
    const enteringCreature = createCreature('issue152-stormrider-entering')
    seats[0].battlefieldCards.push(rig, enteringCreature)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: enteringCreature.id,
      seatId: 1,
      typeLine: enteringCreature.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      .pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(rig.attachedToCardId).toBe(enteringCreature.id)
  })

  it('lets Sunfire Torch’s attack trigger sacrifice it to deal two damage', () => {
    const seats = createSeats()
    const torch = { ...cards.get('Sunfire Torch'), ownerSeatId: 1 }
    const host = createCreature('issue152-sunfire-host')
    const target = createCreature('issue152-sunfire-target', {
      ownerSeatId: 2,
      toughness: 5,
    })
    seats[0].battlefieldCards.push(torch, host)
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()
    executeRuleInstruction(
      seats,
      state,
      { sourceCardId: torch.id, controllerSeatId: 1 },
      attachTo(host.id),
      [],
    )

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: host.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.stack.at(-1)?.instructions).toContainEqual(expect.objectContaining({
      type: 'effectProgram',
      damageSourceCardId: host.id,
    }))
    const optionalAction = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(optionalAction.ok, optionalAction.error).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
    const damage = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(damage.ok, damage.error).toBe(true)

    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: torch.id }))
    expect(target.damageMarked).toBe(2)
  })

  it('creates a Wolf and mills ten cards with Sword of Body and Mind', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of Body and Mind'), ownerSeatId: 1 }
    const host = createCreature('issue152-body-mind-host')
    sword.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sword, host)
    seats[1].mainDeck.push(...Array.from({ length: 10 }, (_, index) => ({
      id: `issue152-body-mind-mill-${index}`,
      name: `Milled card ${index}`,
    })))
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: host.id,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Wolf',
      isToken: true,
      power: 2,
      toughness: 2,
    }))
    expect(seats[1].mainDeck).toHaveLength(0)
    expect(seats[1].graveyardCards).toHaveLength(10)
  })

  it('discards for Sword of Feast and Famine and untaps controlled lands', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of Feast and Famine'), ownerSeatId: 1 }
    const host = createCreature('issue152-feast-famine-host')
    const forest = {
      id: 'issue152-feast-famine-forest',
      name: 'Forest',
      ownerSeatId: 1,
      type_line: 'Basic Land — Forest',
      rotation: 90,
    }
    sword.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sword, host, forest)
    seats[1].handCards.push({ id: 'issue152-feast-famine-discard', name: 'Discarded card' })
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: host.id,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(seats, state, 2, {
      value: 'issue152-feast-famine-discard',
    }).ok).toBe(true)
    expect(seats[1].handCards).toHaveLength(0)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({
      id: 'issue152-feast-famine-discard',
    }))
    expect(forest.rotation).toBe(0)
  })

  it('damages a target and draws with Sword of Fire and Ice', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of Fire and Ice'), ownerSeatId: 1 }
    const host = createCreature('issue152-fire-ice-host')
    const target = createCreature('issue152-fire-ice-target', { ownerSeatId: 2 })
    target.toughness = '4'
    sword.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sword, host)
    seats[1].battlefieldCards.push(target)
    seats[0].mainDeck.push({ id: 'issue152-fire-ice-draw', name: 'Drawn card' })
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: host.id,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(target.damageMarked).toBe(2)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({
      id: 'issue152-fire-ice-draw',
    }))
  })

  it('exiles a creature damaged by Sword of Kaldra', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of Kaldra'), ownerSeatId: 1 }
    const host = createCreature('issue152-kaldra-host')
    const target = createCreature('issue152-kaldra-target', { ownerSeatId: 2 })
    sword.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sword, host)
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: host.id,
      targetCardId: target.id,
      targetSeatId: 2,
      targetIsCreature: true,
      amount: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContain(target)
    expect(seats[1].exileCards).toContainEqual(expect.objectContaining({ id: target.id }))
  })

  it('gains life and optionally returns a creature with Sword of Light and Shadow', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of Light and Shadow'), ownerSeatId: 1 }
    const host = createCreature('issue152-light-shadow-host')
    const returnedCreature = createCreature('issue152-light-shadow-creature', {
      power: '3',
      toughness: '3',
    })
    sword.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sword, host)
    seats[0].graveyardCards.push(returnedCreature)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: host.id,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: returnedCreature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(43)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({
      id: returnedCreature.id,
    }))
  })

  it('destroys up to one target planeswalker and artifact with Sword of Sinew and Steel', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of Sinew and Steel'), ownerSeatId: 1 }
    const host = createCreature('issue152-sinew-steel-host')
    const planeswalker = {
      id: 'issue152-sinew-steel-planeswalker',
      name: 'Test Planeswalker',
      ownerSeatId: 2,
      type_line: 'Planeswalker — Test',
    }
    const artifact = {
      id: 'issue152-sinew-steel-artifact',
      name: 'Test Artifact',
      ownerSeatId: 2,
      type_line: 'Artifact',
    }
    sword.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sword, host)
    seats[1].battlefieldCards.push(planeswalker, artifact)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: host.id,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.optionalSelection).toBe(true)
    expect(triggerTargetView(state)?.candidateCards?.map((card: any) => card.id))
      .toContain(planeswalker.id)
    expect(triggerTargetView(state)?.candidateCards?.map((card: any) => card.id))
      .not.toContain(artifact.id)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: planeswalker.id }).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.optionalSelection).toBe(true)
    expect(triggerTargetView(state)?.candidateCards?.map((card: any) => card.id))
      .toContain(artifact.id)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: artifact.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContain(planeswalker)
    expect(seats[1].battlefieldCards).not.toContain(artifact)
  })

  it('still offers Sword of Sinew and Steel an artifact when no planeswalker is available', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of Sinew and Steel'), ownerSeatId: 1 }
    const host = createCreature('issue152-sinew-steel-artifact-only-host')
    const artifact = {
      id: 'issue152-sinew-steel-artifact-only',
      name: 'Test Artifact',
      ownerSeatId: 2,
      type_line: 'Artifact',
    }
    sword.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sword, host)
    seats[1].battlefieldCards.push(artifact)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: host.id,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(triggerTargetView(state)?.candidateCards?.map((card: any) => card.id))
      .toContain(artifact.id)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: artifact.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContain(artifact)
  })

  it('searches for a basic land and puts it onto the battlefield tapped with Sword of the Animist', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of the Animist'), ownerSeatId: 1 }
    const host = createCreature('issue152-animist-host')
    const forest = {
      id: 'issue152-animist-forest',
      name: 'Forest',
      ownerSeatId: 1,
      type_line: 'Basic Land — Forest',
    }
    sword.attachedToCardId = host.id
    seats[0].battlefieldCards.push(sword, host)
    seats[0].mainDeck.push(forest)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: host.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toContain(forest.id)
    expect(resolveLandcycling(seats[0], forest.id, Math.random, false, state, seats).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: forest.id,
      rotation: 90,
    }))
    expect(seats[0].mainDeck).toHaveLength(0)
  })

  it('returns Sword of the Meek from the graveyard to attach to a 1/1 creature', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of the Meek'), ownerSeatId: 1 }
    const oneOne = createCreature('issue152-meek-one-one', { power: '1', toughness: '1' })
    seats[0].graveyardCards.push(sword)
    seats[0].battlefieldCards.push(oneOne)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: oneOne.id,
      seatId: 1,
      typeLine: oneOne.type_line,
      scryfallUri: 'local-catalog-card',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    const returnedSword = seats[0].battlefieldCards.find((card) => card.id === sword.id)
    expect(returnedSword?.attachedToCardId).toBe(oneOne.id)
    expect(seats[0].graveyardCards).not.toContainEqual(expect.objectContaining({ id: sword.id }))
  })

  it('leaves Sword of the Meek in the graveyard when its return trigger is declined', () => {
    const seats = createSeats()
    const sword = { ...cards.get('Sword of the Meek'), ownerSeatId: 1 }
    const oneOne = createCreature('issue152-meek-decline-one-one', { power: '1', toughness: '1' })
    seats[0].graveyardCards.push(sword)
    seats[0].battlefieldCards.push(oneOne)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: oneOne.id,
      seatId: 1,
      typeLine: oneOne.type_line,
      scryfallUri: 'local-catalog-card',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'no' }).ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: sword.id }))
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: sword.id }))
  })

  it('creates Treasures for each creature sharing a type with the equipped creature', () => {
    const seats = createSeats()
    const orcrist = { ...cards.get('Orcrist, Goblin-cleaver'), ownerSeatId: 1 }
    expect(orcrist.id).toBeTruthy()
    expect(getCardRuleDefinition(orcrist)?.triggeredAbilities).toHaveLength(1)
    const attacker = createCreature('orcrist-goblin-attacker', {
      type_line: 'Creature — Goblin Warrior',
      ownerSeatId: 1,
      power: '4',
    })
    const otherGoblin = createCreature('orcrist-other-goblin', {
      type_line: 'Creature — Goblin Rogue',
      ownerSeatId: 1,
    })
    const elf = createCreature('orcrist-elf', {
      type_line: 'Creature — Elf Druid',
      ownerSeatId: 1,
    })
    const opponentGoblin = createCreature('orcrist-opponent-goblin', {
      type_line: 'Creature — Goblin Warrior',
      ownerSeatId: 2,
    })
    orcrist.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(orcrist, attacker, otherGoblin, elf)
    seats[1].battlefieldCards.push(opponentGoblin)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'damage-dealt',
      sourceCardId: attacker.id,
      targetSeatId: 2,
      seatId: 1,
      amount: 4,
      combatDamage: true,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(seats[0].battlefieldCards.filter((card) => card.name === 'Treasure')).toHaveLength(2)
  })

  it('attaches Phantom Blade and destroys up to one opponent creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const blade = { ...cards.get('Phantom Blade'), ownerSeatId: 1 }
    const ownCreature = createCreature('phantom-blade-own')
    const opponentCreature = createCreature('phantom-blade-opponent', { ownerSeatId: 2 })
    seats[0].battlefieldCards.push(blade, ownCreature)
    seats[1].battlefieldCards.push(opponentCreature)
    const state = createTurnState()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered', cardId: blade.id, seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.candidateCards?.map((item: any) => item.id))
      .toContain(ownCreature.id)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: ownCreature.id }).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.candidateCards?.map((item: any) => item.id))
      .toEqual([opponentCreature.id])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: opponentCreature.id }).ok).toBe(true)
    const triggerResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(triggerResolution.ok, triggerResolution.error).toBe(true)
    expect(blade.attachedToCardId).toBe(ownCreature.id)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: opponentCreature.id }))
  })

  it('attaches Novel Nunchaku before its equipped creature fights an opponent creature', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const nunchaku = { ...cards.get('Novel Nunchaku'), ownerSeatId: 1 }
    const ownCreature = createCreature('novel-nunchaku-own', { power: '4', toughness: '4' })
    const opponentCreature = createCreature('novel-nunchaku-opponent', {
      ownerSeatId: 2,
      power: '2',
      toughness: '2',
    })
    seats[0].battlefieldCards.push(nunchaku, ownCreature)
    seats[1].battlefieldCards.push(opponentCreature)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered', cardId: nunchaku.id, seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.candidateCards?.map((item: any) => item.id))
      .toEqual([ownCreature.id])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: ownCreature.id }).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.candidateCards?.map((item: any) => item.id))
      .toEqual([opponentCreature.id])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: opponentCreature.id }).ok).toBe(true)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(nunchaku.attachedToCardId).toBe(ownCreature.id)
    expect(ownCreature.damageMarked).toBe(2)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({
      id: opponentCreature.id,
      damageMarked: 0,
    }))
  })

  it('gives the defending player two rad counters per spell through their next turn', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const launcher = { ...cards.get('Nuka-Nuke Launcher'), ownerSeatId: 1 }
    const attacker = createCreature('nuka-launcher-attacker')
    launcher.attachedToCardId = attacker.id
    seats[0].battlefieldCards.push(launcher, attacker)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-attacks',
      cardId: attacker.id,
      sourceCardId: attacker.id,
      seatId: 1,
      defenderSeatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.playerEffects).toHaveLength(1)
    queueTriggeredAbilities(seats, state, [{ type: 'spell-cast', seatId: 2 }], [])
    expect(seats[1].radCounters).toBe(2)

    const attackerTurnEnded = advanceTurnWithCombat(seats, state)
    expect(attackerTurnEnded.activeSeatId).toBe(2)
    expect(attackerTurnEnded.playerEffects).toHaveLength(1)
    queueTriggeredAbilities(seats, attackerTurnEnded, [{ type: 'spell-cast', seatId: 2 }], [])
    expect(seats[1].radCounters).toBe(4)

    const defenderTurnEnded = advanceTurnWithCombat(seats, attackerTurnEnded)
    expect(defenderTurnEnded.playerEffects).toHaveLength(0)
    queueTriggeredAbilities(seats, defenderTurnEnded, [{ type: 'spell-cast', seatId: 2 }], [])
    expect(seats[1].radCounters).toBe(4)
  })

  it('taps for colorless and may replace The Irencrag with Everflame', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const irencrag = { ...cards.get('The Irencrag'), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(irencrag)
    const state = createTurnState()

    const manaActivation = activateLandAbility(seats, state, 1, irencrag.id, 0)
    expect(manaActivation.ok, manaActivation.error).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.colorless).toBe(1)
    irencrag.rotation = 0
    const legendaryCreature = createCreature('irencrag-legend', {
      type_line: 'Legendary Creature — Human Knight',
    })
    seats[0].battlefieldCards.push(legendaryCreature)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered', cardId: legendaryCreature.id, seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toMatch(/^(yesNo|chooseOption)$/)
    const transformation = resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' })
    expect(transformation.ok, transformation.error).toBe(true)
    expect(irencrag.name).toBe("Everflame, Heroes' Legacy")
    expect(irencrag.type_line).toBe('Legendary Artifact — Equipment')
    expect(getCardRuleDefinition(irencrag)?.keywordAbilities?.equip?.manaCost?.generic).toBe(3)
    expect(getCardActivatedAbilityDefinition(irencrag, seats)?.activatedAbilities ?? []).toHaveLength(0)

    const declinedIrencrag = {
      ...cards.get('The Irencrag'),
      id: 'irencrag-declined-transform',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(declinedIrencrag)
    const secondLegendary = createCreature('irencrag-second-legend', {
      type_line: 'Legendary Creature — Elf Druid',
    })
    seats[0].battlefieldCards.push(secondLegendary)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered', cardId: secondLegendary.id, seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'no' }).ok).toBe(true)
    expect(declinedIrencrag.name).toBe('The Irencrag')
  })

  it('exiles Tatsumasa to create a linked Dragon Spirit that returns it when it dies', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const tatsumasa = { ...cards.get("Tatsumasa, the Dragon's Fang"), ownerSeatId: 1 }
    seats[0].battlefieldCards.push(tatsumasa)
    seats[0].manaCounters.colorless = 6
    const state = createTurnState()

    const activation = activateLandAbility(seats, state, 1, tatsumasa.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({ id: tatsumasa.id }))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const dragonSpirit = seats[0].battlefieldCards.find((card) => card.name === 'Dragon Spirit')
    expect(dragonSpirit).toMatchObject({ power: 5, toughness: 5, colors: ['U'], keywords: ['Flying'] })
    expect(state.linkedExileReturnsByTokenId?.[dragonSpirit.id]).toBe(tatsumasa.id)

    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(dragonSpirit), 1)
    seats[0].graveyardCards.push(dragonSpirit)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'creature-died', cardId: dragonSpirit.id, seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const returnedTatsumasa = seats[0].battlefieldCards.find((card) => card.id === tatsumasa.id)
    expect(returnedTatsumasa).toBeDefined()
    expect(returnedTatsumasa.rotation).toBe(0)
    expect(seats[0].exileCards).not.toContainEqual(expect.objectContaining({ id: tatsumasa.id }))
  })

  it('supports Poet’s Quill choosing Learn’s discard-and-draw option', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const quill = { ...cards.get("Poet's Quill"), ownerSeatId: 1 }
    const discard = { id: 'poet-quill-discard', name: 'Discarded Card', type_line: 'Instant', ownerSeatId: 1 }
    const draw = { id: 'poet-quill-draw', name: 'Drawn Card', type_line: 'Sorcery', ownerSeatId: 1 }
    seats[0].battlefieldCards.push(quill)
    seats[0].handCards.push(discard)
    seats[0].mainDeck.push(draw)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered', cardId: quill.id, seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    const learnResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(learnResolution.ok, learnResolution.error).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options.map((option) => option.value))
      .toEqual(['discard-draw', 'decline'])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'discard-draw' }).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: discard.id }).ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: discard.id }))
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: draw.id }))
  })

  it('supports Poet’s Quill revealing a Lesson from outside the game', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const quill = { ...cards.get("Poet's Quill"), ownerSeatId: 1 }
    const lesson = {
      id: 'poet-quill-lesson',
      name: 'Test Lesson',
      type_line: 'Sorcery — Lesson',
      ownerSeatId: 1,
    }
    const nonLesson = {
      id: 'poet-quill-non-lesson',
      name: 'Test Sorcery',
      type_line: 'Sorcery',
      ownerSeatId: 1,
    }
    seats[0].sideboard.push(lesson, nonLesson)
    seats[0].battlefieldCards.push(quill)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered', cardId: quill.id, seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options.map((option) => option.value))
      .toEqual([lesson.id, 'decline'])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: nonLesson.id }).ok).toBe(false)
    const learned = resolvePendingKeywordChoice(seats, state, 1, { value: lesson.id })
    expect(learned.ok).toBe(true)
    expect(seats[0].sideboard).toEqual([nonLesson])
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: lesson.id }))
    expect(learned.events).toContainEqual(expect.objectContaining({
      type: 'card-revealed-into-hand',
      cardId: lesson.id,
      sourceCardId: quill.id,
    }))
  })

  it('allows declining Poet’s Quill’s optional Learn action', async () => {
    const cards = await loadCards()
    const seats = createSeats()
    const quill = { ...cards.get("Poet's Quill"), ownerSeatId: 1 }
    const handCard = { id: 'poet-quill-kept-card', name: 'Kept Card', type_line: 'Instant' }
    seats[0].battlefieldCards.push(quill)
    seats[0].handCards.push(handCard)
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered', cardId: quill.id, seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'decline' }).ok).toBe(true)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: handCard.id }))
    expect(seats[0].graveyardCards).toHaveLength(0)
  })
})

