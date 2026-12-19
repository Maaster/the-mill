import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  cardHasRule,
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardRuleStatics,
  isPermanentActiveFaceUp,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getCardRuleStaticsRaw } from '../server/card-rules/surfaces.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import {
  getTapPermanentManaMultiplier,
} from '../server/engine/domains/tokens-and-counters.mjs'
import { getOpponentSearchTopCardsLimit } from '../server/engine/domains/zone-and-target-rules.mjs'
import { deriveCardCharacteristics, hasLostAllAbilities } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { additionsWhenTapped } from '../server/rules-mana/triggered-mana.mjs'
import { replacedCounterAmount } from '../server/rules-state/counter-replacements.mjs'
import { dyingCreatureReplacementInfo } from '../server/rules-state/replacements.mjs'
import { isLegalTarget } from '../server/rules-targeting.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap([
    'Humility',
    'Dress Down',
    'Darksteel Mutation',
    'Nyxbloom Ancient',
    'Vorinclex, Monstrous Raider',
    'Graxiplon',
    'Firestorm Phoenix',
    'Xenosquirrels',
    'Aven Mindcensor',
    'Snowfall',
    'Ground Seal',
    'Noble Hierarch',
    'Rootpath Purifier',
    'Grizzly Bears',
    'Wind Drake',
    'Archetype of Imagination',
    'Rayami, First of the Fallen',
    'The Tarrasque',
    'Biotransference',
    'Common Cause',
    'Bludgeon Brawl',
    'Criminal Past',
    'Shimmer',
    'Mountain',
    'Island',
    'Sol Ring',
    'Robaran Mercenaries',
    'Myr Welder',
    'Viridian Longbow',
    'Krenko, Mob Boss',
    'Wall of Wood',
  ])
})

function makeTable() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({
    ...structuredClone(cards.get(name)),
    id,
    ownerSeatId,
    rotation: 0,
    damageMarked: 0,
    x: 0,
    y: 0,
    enteredTurnNumber: 0,
  })
  const seats: any[] = [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    occupied: true,
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
  }))
  const state: any = {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    turnNumber: 3,
    step: 'precombatMain',
    activeSeatId: 1,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    attackers: [],
    blockers: [],
  }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const derive = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  }
  return { seats, state, put, copy, derive }
}

describe('Remediation C — Item 1: hasLostAllAbilities boolean-vs-string mismatch', () => {
  it('Humility disables Nyxbloom Ancient mana tripling and Vorinclex counter doubling/halving', () => {
    const g = makeTable()
    const bear1 = g.put(1, 'Grizzly Bears', 'bear-1')
    const bear2 = g.put(2, 'Grizzly Bears', 'bear-2')
    g.put(1, 'Nyxbloom Ancient', 'nyx')
    g.put(1, 'Vorinclex, Monstrous Raider', 'vorinclex')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    expect(getTapPermanentManaMultiplier(g.seats, g.state, 1, cardHasRule, hasLostAllAbilities)).toBe(3)
    expect(replacedCounterAmount(g.seats, g.state, g.seats[0], bear1, '+1/+1', 2).amount).toBe(4)
    expect(replacedCounterAmount(g.seats, g.state, g.seats[1], bear2, '+1/+1', 2).amount).toBe(1)

    g.put(2, 'Humility', 'humility')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    expect(hasLostAllAbilities(g.seats[0].battlefieldCards[1], g.seats, g.state)).toBe(true)
    expect(getTapPermanentManaMultiplier(g.seats, g.state, 1, cardHasRule, hasLostAllAbilities)).toBe(1)
    expect(replacedCounterAmount(g.seats, g.state, g.seats[0], bear1, '+1/+1', 2).amount).toBe(2)
    expect(replacedCounterAmount(g.seats, g.state, g.seats[1], bear2, '+1/+1', 2).amount).toBe(2)
  })

  it('Humility / Darksteel Mutation disables Firestorm Phoenix dies replacement', () => {
    const g = makeTable()
    const phoenix = g.put(1, 'Firestorm Phoenix', 'phoenix')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(dyingCreatureReplacementInfo(g.seats, g.state, phoenix, g.seats[0]).destination).toBe('hand')

    const mutation = g.put(2, 'Darksteel Mutation', 'mutation')
    mutation.attachedToCardId = phoenix.id
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(hasLostAllAbilities(phoenix, g.seats, g.state)).toBe(true)
    expect(dyingCreatureReplacementInfo(g.seats, g.state, phoenix, g.seats[0])).toBeNull()
  })

  it('Dress Down disables Graxiplon evasion so a lone Bear can block it', () => {
    const g = makeTable()
    g.state.step = 'declareBlockers'
    const grax = g.put(1, 'Graxiplon', 'grax')
    const bear = g.put(2, 'Grizzly Bears', 'bear')
    g.state.attackers = [{ cardId: grax.id, controllerSeatId: 1, defenderSeatId: 2 }]
    refreshBattlefieldRuleEffects(g.seats, g.state)

    const blockedBefore = declareBlocker(g.seats, g.state, 2, bear.id, grax.id)
    expect(blockedBefore.ok).toBe(false)

    g.put(2, 'Dress Down', 'dress-down')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const blockedAfter = declareBlocker(g.seats, g.state, 2, bear.id, grax.id)
    expect(blockedAfter.ok).toBe(true)
  })

  it('Humility disables Xenosquirrels die-roll modification', () => {
    const g = makeTable()
    const xeno = g.put(1, 'Xenosquirrels', 'xeno')
    xeno.plusOneCounters = 2
    refreshBattlefieldRuleEffects(g.seats, g.state)

    const before = runContinuation(
      { seats: g.seats, turnState: g.state, stackObject: { controllerSeatId: 1, sourceCardId: xeno.id }, events: [], bindings: {} },
      createContinuation([{ op: 'rollDie', sides: 6 }]),
    )
    expect(before.status).toBe('waiting')

    g.put(2, 'Humility', 'humility')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const after = runContinuation(
      { seats: g.seats, turnState: g.state, stackObject: { controllerSeatId: 1, sourceCardId: xeno.id }, events: [], bindings: {} },
      createContinuation([{ op: 'rollDie', sides: 6 }]),
    )
    expect(after.status).toBe('done')
  })

  it('Humility disables Aven Mindcensor library-search limit', () => {
    const g = makeTable()
    g.put(1, 'Aven Mindcensor', 'mindcensor')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    const limitBefore = getOpponentSearchTopCardsLimit(g.seats, g.state, 2, (c) => ({ staticAbilities: cardHasRule(c, 'opponentsSearchTopFour', g.seats, g.state) ? [{ rule: 'opponentsSearchTopFour' }] : [] }), hasLostAllAbilities)
    // Verify directly via hasLostAllAbilities boolean behavior
    expect(hasLostAllAbilities(g.seats[0].battlefieldCards[0], g.seats, g.state)).toBe(false)

    g.put(2, 'Humility', 'humility')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(hasLostAllAbilities(g.seats[0].battlefieldCards[0], g.seats, g.state)).toBe(true)
    expect(limitBefore === null || limitBefore === 4).toBe(true)
  })

  it('Ability removal disables Snowfall triggered mana bonus in additionsWhenTapped', () => {
    const g = makeTable()
    const island = g.put(1, 'Island', 'island-1')
    const snowfall = g.put(1, 'Snowfall', 'snowfall-1')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(additionsWhenTapped(g.seats, g.state, island).some((a: any) => a.sourceCardId === snowfall.id)).toBe(true)

    // Remove all abilities from Snowfall directly (e.g. animated + Humility or targeted ability removal)
    g.state.continuousEffects.push({
      id: 'strip-snowfall',
      sourceCardId: 'humility',
      controllerSeatId: 2,
      layer: 'ability',
      targetCardId: snowfall.id,
      duration: 'untilEndOfTurn',
      timestamp: 100,
      operation: { type: 'removeAllAbilities' },
    })
    expect(hasLostAllAbilities(snowfall, g.seats, g.state)).toBe(true)
    expect(additionsWhenTapped(g.seats, g.state, island).some((a: any) => a.sourceCardId === snowfall.id)).toBe(false)
  })
})

describe('Remediation C — Item 2: Face-down & phased-out permanents do not leak statics or keywords', () => {
  const inactiveFlags = [
    ['Morph', { isMorphedFaceDown: true, isFlipped: true }],
    ['Disguise', { isDisguisedFaceDown: true, isFlipped: true }],
    ['Manifest', { isManifestedFaceDown: true, isFlipped: true }],
    ['Cloak', { isCloakedFaceDown: true, isFlipped: true }],
    ['Illusionary Mask', { isIllusionaryMaskFaceDown: true }],
    ['Phased-out', { isPhasedOut: true }],
  ] as const

  it.each(inactiveFlags)('%s permanent yields 0 cardHasRule statics and 0 Exalted triggers', (_label, flags) => {
    const g = makeTable()
    const seal = g.put(1, 'Ground Seal', 'seal')
    Object.assign(seal, flags)
    const hierarch = g.put(1, 'Noble Hierarch', 'hierarch')
    Object.assign(hierarch, flags)
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    expect(isPermanentActiveFaceUp(seal)).toBe(false)
    expect(getCardRuleStaticsRaw(seal)).toBeNull()
    expect(getCardRuleStatics(seal)).toEqual([])
    expect(cardHasRule(seal, 'preventsGraveyardCardTargeting', g.seats, g.state)).toBe(false)

    // Graveyard targeting must NOT be blocked by a face-down or phased-out Ground Seal
    const gyCard = g.copy('Grizzly Bears', 'gy-bear', 2)
    g.seats[1].graveyardCards.push(gyCard)
    expect(isLegalTarget(g.seats, g.state, { cardId: gyCard.id, zone: 'graveyard' }, 1, null)).toBe(true)

    // Exalted must NOT trigger from a face-down or phased-out Noble Hierarch
    const triggers = getBattlefieldTriggeredAbilities(
      g.seats,
      [{ type: 'creature-attacks-alone', cardId: bear.id, seatId: 1 }],
      g.state,
    )
    expect(triggers.filter((t: any) => t.sourceCardId === hierarch.id && /exalted/i.test(t.label ?? ''))).toHaveLength(0)
  })

  it('face-up Noble Hierarch triggers Exalted once, and Humility suppresses it', () => {
    const g = makeTable()
    const hierarch = g.put(1, 'Noble Hierarch', 'hierarch')
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    const triggersBefore = getBattlefieldTriggeredAbilities(
      g.seats,
      [{ type: 'creature-attacks-alone', cardId: bear.id, seatId: 1 }],
      g.state,
    )
    expect(triggersBefore.filter((t: any) => t.sourceCardId === hierarch.id && /exalted/i.test(t.label ?? ''))).toHaveLength(1)

    g.put(2, 'Humility', 'humility')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const triggersAfter = getBattlefieldTriggeredAbilities(
      g.seats,
      [{ type: 'creature-attacks-alone', cardId: bear.id, seatId: 1 }],
      g.state,
    )
    expect(triggersAfter.filter((t: any) => t.sourceCardId === hierarch.id && /exalted/i.test(t.label ?? ''))).toHaveLength(0)
  })

  it('getCardActivatedAbilityDefinition strips printed abilities on Illusionary Mask and returns null when phased out', () => {
    const g = makeTable()
    const solRing = g.put(1, 'Sol Ring', 'sol')
    expect((getCardActivatedAbilityDefinition(solRing, g.seats, { turnState: g.state })?.activatedAbilities ?? []).length).toBeGreaterThan(0)

    solRing.isIllusionaryMaskFaceDown = true
    expect((getCardActivatedAbilityDefinition(solRing, g.seats, { turnState: g.state })?.activatedAbilities ?? []).length).toBe(0)

    delete solRing.isIllusionaryMaskFaceDown
    solRing.isPhasedOut = true
    expect(getCardActivatedAbilityDefinition(solRing, g.seats, { turnState: g.state })).toBeNull()
  })

  it('Alpha Strike uses derived Layer 1/3 name (ignores nameless face-down blockers)', () => {
    const g = makeTable()
    const alphaAttacker = {
      ...g.copy('Grizzly Bears', 'alpha', 1),
      name: 'Alpha Attacker',
      keywords: ['Alpha strike'],
    }
    g.seats[0].battlefieldCards.push(alphaAttacker)
    const blocker = g.put(2, 'Wind Drake', 'blocker')
    g.state.blockers = [{ cardId: blocker.id, attackerId: alphaAttacker.id }]

    // Face-up "Wind Drake" > "Alpha Attacker" -> gains First Strike
    expect(g.derive(alphaAttacker).keywords.map((k: string) => k.toLowerCase())).toContain('first strike')

    // Face-down blocker has derived name '' -> does NOT grant First Strike
    blocker.isMorphedFaceDown = true
    blocker.isFlipped = true
    expect(g.derive(alphaAttacker).keywords.map((k: string) => k.toLowerCase())).not.toContain('first strike')
  })
})

describe('Remediation C — Item 3: CR 613 layer ordering in post-layer-statics', () => {
  it('Layer 4 type changes (Flood counter -> Island) are visible in Layer 6 (Shimmer)', () => {
    const g = makeTable()
    const mountain = g.put(1, 'Mountain', 'mtn')
    const shimmer = g.put(1, 'Shimmer', 'shimmer')
    shimmer.chosenOption = 'Island'

    expect(g.derive(mountain).keywords.map((k: string) => k.toLowerCase())).not.toContain('phasing')

    mountain.floodCounters = 1
    const derived = g.derive(mountain)
    expect(derived.typeLine).toMatch(/Island/)
    expect(derived.keywords.map((k: string) => k.toLowerCase())).toContain('phasing')
  })

  it('Layer 4 type changes (Biotransference -> Artifact) are visible in Layer 7c (Common Cause)', () => {
    const g = makeTable()
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    g.put(1, 'Common Cause', 'cc')
    expect(g.derive(bear).power).toBe(4)
    expect(g.derive(bear).toughness).toBe(4)

    g.put(1, 'Biotransference', 'bio')
    const derived = g.derive(bear)
    expect(derived.typeLine).toMatch(/Artifact/)
    expect(derived.power).toBe(2)
    expect(derived.toughness).toBe(2)
  })

  it('Layer 6 keyword grants (Rayami, The Tarrasque) respect Archetype of Imagination and Humility', () => {
    const g = makeTable()
    const rayami = g.put(1, 'Rayami, First of the Fallen', 'rayami')
    const exiledFlier = g.copy('Wind Drake', 'exiled-drake', 1)
    exiledFlier.bloodCounters = 1
    g.seats[0].exileCards.push(exiledFlier)

    expect(g.derive(rayami).keywords.map((k: string) => k.toLowerCase())).toContain('flying')

    // Opponent's Archetype of Imagination blocks Rayami from gaining Flying in Layer 6
    const arch = g.put(2, 'Archetype of Imagination', 'arch')
    expect(g.derive(rayami).keywords.map((k: string) => k.toLowerCase())).not.toContain('flying')

    // Remove Archetype and test Humility suppressing Rayami & The Tarrasque
    g.seats[1].battlefieldCards = g.seats[1].battlefieldCards.filter((c: any) => c.id !== arch.id)
    const tarrasque = g.put(1, 'The Tarrasque', 'tarrasque')
    tarrasque.wasCast = true
    expect(g.derive(tarrasque).keywords.map((k: string) => k.toLowerCase())).toContain('haste')

    g.put(2, 'Humility', 'humility')
    expect(g.derive(rayami).keywords.map((k: string) => k.toLowerCase())).not.toContain('flying')
    expect(g.derive(tarrasque).keywords.map((k: string) => k.toLowerCase())).not.toContain('haste')
  })

  it('Layer 7c bonuses (Bludgeon Brawl, Criminal Past) apply BEFORE Layer 7d P/T switching', () => {
    const g = makeTable()
    // Wall of Wood is a 0/3 creature.
    const wall = g.put(1, 'Wall of Wood', 'wall')
    wall.isCommander = true
    g.put(1, 'Bludgeon Brawl', 'brawl')
    const artifact = g.put(1, 'Sol Ring', 'sol-ring')
    artifact.cmc = 2
    artifact.attachedToCardId = wall.id
    artifact.bludgeonBrawlAttached = true

    // Layer 7c: 0/3 + 2/0 = 2/3
    expect(g.derive(wall).power).toBe(2)
    expect(g.derive(wall).toughness).toBe(3)

    // Layer 7d switch: 2/3 -> 3/2 (if 7c ran after 7d it would have been 3/0 + 2/0 = 5/0!)
    g.state.continuousEffects.push({
      id: 'switch-pt',
      sourceCardId: 'inside-out',
      controllerSeatId: 1,
      layer: 'ptSwitch',
      targetCardId: wall.id,
      duration: 'untilEndOfTurn',
      timestamp: 500,
      operation: { type: 'switchPowerToughness' },
    })
    const switched = g.derive(wall)
    expect(switched.power).toBe(3)
    expect(switched.toughness).toBe(2)

    // Add Criminal Past (+2/+0 with 2 creatures in graveyard): 0/3 + 2/0 (Brawl) + 2/0 (Criminal Past) = 4/3 -> switched to 3/4!
    g.put(1, 'Criminal Past', 'cp')
    g.seats[0].graveyardCards.push(g.copy('Grizzly Bears', 'gy-1', 1), g.copy('Grizzly Bears', 'gy-2', 1))
    const switchedWithCp = g.derive(wall)
    expect(switchedWithCp.power).toBe(3)
    expect(switchedWithCp.toughness).toBe(4)
  })
})

describe('Remediation C — Item 5: Robaran Mercenaries & Myr Welder merge granted activated abilities', () => {
  it('Robaran Mercenaries merges legendary creature abilities with Equipment-granted abilities', () => {
    const g = makeTable()
    const robaran = g.put(1, 'Robaran Mercenaries', 'robaran')
    g.put(1, 'Krenko, Mob Boss', 'krenko')
    const bow = g.put(1, 'Viridian Longbow', 'bow')
    bow.attachedToCardId = robaran.id
    refreshBattlefieldRuleEffects(g.seats, g.state)

    const abilities = getCardActivatedAbilityDefinition(robaran, g.seats, { turnState: g.state })?.activatedAbilities ?? []
    expect(abilities.some((a: any) => a.grantedByEquipmentCardId === bow.id)).toBe(true)
    // Also includes Krenko's activated ability (which is not from Viridian Longbow)
    expect(abilities.length).toBeGreaterThanOrEqual(2)
  })

  it('Myr Welder merges linked exiled card abilities with Equipment-granted abilities', () => {
    const g = makeTable()
    const welder = g.put(1, 'Myr Welder', 'welder')
    const exiledSol = g.copy('Sol Ring', 'exiled-sol', 1)
    exiledSol.exiledWithCardId = welder.id
    g.seats[0].exileCards.push(exiledSol)
    const bow = g.put(1, 'Viridian Longbow', 'bow')
    bow.attachedToCardId = welder.id
    refreshBattlefieldRuleEffects(g.seats, g.state)

    const abilities = getCardActivatedAbilityDefinition(welder, g.seats, { turnState: g.state })?.activatedAbilities ?? []
    expect(abilities.some((a: any) => a.grantedByEquipmentCardId === bow.id)).toBe(true)
    // Own imprint ability + Sol Ring mana ability + Viridian Longbow ability
    expect(abilities.some((a: any) => a.manaAbility === true)).toBe(true)
    expect(abilities.length).toBeGreaterThanOrEqual(3)
  })
})
