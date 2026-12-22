import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import {
  advanceCombatStep,
  declareAttacker,
  declareBlocker,
  passPriority,
  resolveCombatDamage,
} from '../server/combat-rules.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import { flipPermanent } from '../server/faces/face-transitions.mjs'
import { hideFaceDownCardIdentity, isFaceDownPermanent } from '../server/faces/face-down-identity.mjs'
import { setTransformed, syncTransformedFaces, transformPermanent } from '../server/faces/transform.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { playBasicLand, resolveRhysticCavePayment, tapBasicLandForMana } from '../server/rules-mana.mjs'
import { sanitizeManaSpent } from '../server/rules-mana/mana-spent.mjs'
import { addManaForRules } from '../server/rules-mana/rules-mana-production.mjs'
import { applyRulesDamageToTarget, performStateBasedActions } from '../server/rules-state.mjs'
import { applyStaticControlEffects } from '../server/rules-state/control-effects.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap([
    'Grizzly Bears',
    'Hill Giant',
    'Mountain',
    'Plains',
    'Island',
    'Swamp',
    'Forest',
    'Mirrex',
    'Rhystic Cave',
    'Lotus Vale',
    'Floodtide Serpent',
    "Norn's Annex",
    'Ghostly Prison',
    'Yasharn, Implacable Earth',
    'Deification',
    'Gideon Jura',
    'Invasion of Gobakhan // Lightshield Array',
    'Hapatra, Vizier of Poisons',
    'Control Magic',
    'Thalia, Guardian of Thraben',
    'Delver of Secrets // Insectile Aberration',
    'Nezumi Shortfang // Stabwhisker the Odious',
    'Nemesis Mask',
    'Solemnity',
    'Spelunking',
    'Mariposa Military Base',
    'Gemstone Mine',
  ])
})

function cloneCard(name: string, id: string, ownerSeatId = 1, extra: Record<string, any> = {}) {
  const base = cards.get(name)
  expect(base, `Missing fixture card: ${name}`).toBeTruthy()
  const cloned = structuredClone(base)
  const landRulesDefinition = getCardLandRulesDefinition(cloned)
  return {
    ...cloned,
    ...(landRulesDefinition ? { landRulesDefinition } : {}),
    id,
    ownerSeatId,
    rotation: 0,
    damageMarked: 0,
    deathtouchDamageMarked: false,
    enteredTurnNumber: 0,
    x: 50,
    y: 50,
    ...extra,
  }
}

function makeSeats(count = 2): any[] {
  return Array.from({ length: count }, (_, idx) => {
    const id = idx + 1
    return {
      id,
      resumeToken: `seat-${id}`,
      occupied: true,
      isEliminated: false,
      playerName: `Player ${id}`,
      lifeTotal: 20,
      startingLifeTotal: 20,
      handCards: [] as any[],
      handCount: 0,
      battlefieldCards: [] as any[],
      battlefieldCount: 0,
      graveyardCards: [] as any[],
      graveyardCount: 0,
      exileCards: [] as any[],
      exileCount: 0,
      junkyardCards: [] as any[],
      scrapyardCards: [] as any[],
      mainDeck: [] as any[],
      deckCount: 0,
      commanderCard: null as any,
      partnerCommanderCard: null as any,
      companionCard: null as any,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      firebendingManaCounters: { red: 0 },
      snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      restrictedManaCounters: {} as Record<string, any>,
    }
  })
}

function makeState(overrides: Record<string, any> = {}) {
  return {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    turnNumber: 2,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    passedPrioritySeatIds: [],
    stack: [],
    attackers: [],
    blockers: [],
    continuousEffects: [],
    replacementEffects: [],
    ...overrides,
  }
}

describe('Wave 2C-1: Mana, Land Play & Land Mana Activation Fixes', () => {
  it('only marks explicit Firebending red mana as firebending, retains it solely across combat steps, and clamps spent persistent red mana', () => {
    const seats = makeSeats(2)
    let state: any = makeState({ step: 'upkeep' })
    const events: any[] = []

    // Ordinary red ritual/trigger mana (e.g. Seething Song / Braid of Fire) is NOT firebending.
    const err1 = addManaForRules(
      seats,
      state,
      { kind: 'spell', sourceCardId: 'ritual', controllerSeatId: 1, cardSnapshot: { name: 'Seething Song', type_line: 'Instant' } },
      { seatId: 1, color: 'red' },
      events,
      () => 3,
    )
    expect(err1).toBeUndefined()
    expect(seats[0].manaCounters.red).toBe(3)
    expect(seats[0].firebendingManaCounters.red).toBe(0)

    // Advancing upkeep -> draw clears ordinary red mana!
    seats[0].mainDeck.push(cloneCard('Mountain', 'draw-1', 1))
    const toDraw = advanceCombatStep(seats, state)
    expect(toDraw.ok).toBe(true)
    state = toDraw.turnState
    expect(seats[0].manaCounters.red).toBe(0)

    // Real Firebending mana (firebending: true) persists across combat steps only, and EOT red mana is never double-counted in firebending.
    state.step = 'declareAttackers'
    state.attackersFinalized = true
    addManaForRules(
      seats,
      state,
      { kind: 'triggeredAbility', sourceCardId: 'fb', controllerSeatId: 1, cardSnapshot: { name: 'Firebender', type_line: 'Creature' } },
      { seatId: 1, color: 'red', firebending: true },
      events,
      () => 2,
    )
    addManaForRules(
      seats,
      state,
      { kind: 'triggeredAbility', sourceCardId: 'ventmaw', controllerSeatId: 1, cardSnapshot: { name: 'Savage Ventmaw', type_line: 'Creature' } },
      { seatId: 1, color: 'red', persistsUntilEndOfTurn: true, firebending: true },
      events,
      () => 3,
    )
    expect(seats[0].manaCounters.red).toBe(5)
    expect(seats[0].firebendingManaCounters.red).toBe(2)
    expect(seats[0].endOfTurnManaCounters.red).toBe(3)

    // Spend 4 red mana directly from pool (leaving 1 unspent red): step transition must clamp and NEVER regenerate spent mana!
    seats[0].manaCounters.red = 1
    const toBlockers = advanceCombatStep(seats, state)
    expect(toBlockers.ok).toBe(true)
    expect(toBlockers.turnState.step).toBe('declareBlockers')
    expect(seats[0].manaCounters.red).toBe(1)
    expect(seats[0].endOfTurnManaCounters.red).toBe(1)
    expect(seats[0].firebendingManaCounters.red).toBe(0)

    // Pure firebending mana survives combatDamage -> endOfCombat and clears on endOfCombat -> postcombatMain.
    seats[0].manaCounters.red = 2
    seats[0].endOfTurnManaCounters.red = 0
    seats[0].firebendingManaCounters.red = 2
    const toEndCombat = advanceCombatStep(seats, { ...toBlockers.turnState, step: 'combatDamage', damageResolved: true })
    expect(toEndCombat.ok).toBe(true)
    expect(toEndCombat.turnState.step).toBe('endOfCombat')
    expect(seats[0].manaCounters.red).toBe(2)

    const toPostCombat = advanceCombatStep(seats, toEndCombat.turnState)
    expect(toPostCombat.ok).toBe(true)
    expect(toPostCombat.turnState.step).toBe('postcombatMain')
    expect(seats[0].manaCounters.red).toBe(0)
    expect(seats[0].firebendingManaCounters.red).toBe(0)
  })

  it('enforces Mirrex requiresEntryTurn on colored mana activation after entry turn', () => {
    const seats = makeSeats(2)
    const state = makeState({ turnNumber: 3 })
    const mirrex = cloneCard('Mirrex', 'mirrex-1', 1, { enteredTurnNumber: 3 })
    const plains = cloneCard('Plains', 'plains-1', 1, { enteredTurnNumber: 1 })
    seats[0].battlefieldCards.push(mirrex, plains)

    // Turn it entered: colored mana option succeeds.
    const sameTurn = tapBasicLandForMana(seats, state, 1, mirrex.id, 'white')
    expect(sameTurn.ok, sameTurn.error).toBe(true)
    expect(seats[0].manaCounters.white).toBe(1)

    // Later turn (even while controlling a basic Plains!): colored mana option is rejected, colorless works.
    mirrex.rotation = 0
    state.turnNumber = 4
    const nextTurnColored = tapBasicLandForMana(seats, state, 1, mirrex.id, 'white')
    expect(nextTurnColored.ok).toBe(false)
    expect(nextTurnColored.error).toMatch(/entered this turn/i)

    const nextTurnColorless = tapBasicLandForMana(seats, state, 1, mirrex.id, 'colorless')
    expect(nextTurnColorless.ok, nextTurnColorless.error).toBe(true)
  })

  it('allows Rhystic Cave payment using unrestricted mana without subtracting separate restrictedManaCounters', () => {
    const seats = makeSeats(2)
    const state = makeState()
    const cave = cloneCard('Rhystic Cave', 'cave-1', 1)
    seats[0].battlefieldCards.push(cave)
    // Seat 2 has 1 unrestricted red mana AND 3 restricted creature-only red mana stored separately.
    seats[1].manaCounters.red = 1
    seats[1].restrictedManaCounters = {
      creature: { white: 0, blue: 0, black: 0, red: 3, green: 0, colorless: 0 },
    }

    const activated: any = tapBasicLandForMana(seats, state, 1, cave.id, 'green')
    expect(activated.ok, activated.error).toBe(true)
    expect(activated.pendingPayment).toBe(true)

    // Seat 1 declines -> asks Seat 2, whose canPay must be true despite restrictedManaCounters >= manaCounters!
    const s1Decline: any = resolveRhysticCavePayment(seats, state, 1, false)
    expect(s1Decline.ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.canPay).toBe(true)

    const s2Pay: any = resolveRhysticCavePayment(seats, state, 2, true)
    expect(s2Pay.ok, s2Pay.error).toBe(true)
    expect(s2Pay.paid).toBe(true)
    expect(s2Pay.manaProduced).toBe(false)
    expect(seats[1].manaCounters.red).toBe(0)
    expect(seats[1].restrictedManaCounters.creature.red).toBe(3)
    expect(seats[0].manaCounters.green).toBe(0)
  })

  it('preserves desert provenance in sanitizeManaSpent', () => {
    expect(sanitizeManaSpent({ red: 2, cave: 1, desert: 2, bogus: 5 })).toEqual({
      red: 2,
      cave: 1,
      desert: 2,
    })
  })

  it('supports beginningOfNextTurn and untilEndOfCombatOnYourNextTurn land impulse durations, preserves voluntary rad-tapped entry, and routes entry counters through replacements', () => {
    const seats = makeSeats(2)
    const state = makeState({ turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, step: 'precombatMain' })

    // 1. beginningOfNextTurn works on turn 2, expires when seat 1's next turn (turn 4) is active.
    const impulseForest1 = cloneCard('Forest', 'imp-f1', 1, {
      landImpulsePermission: { controllerSeatId: 1, kind: 'play', duration: 'beginningOfNextTurn', grantedAtTurnNumber: 2 },
    })
    const impulseForest2 = cloneCard('Forest', 'imp-f2', 1, {
      landImpulsePermission: { controllerSeatId: 1, kind: 'play', duration: 'beginningOfNextTurn', grantedAtTurnNumber: 2 },
    })
    seats[0].exileCards.push(impulseForest1, impulseForest2)

    const okNow = playBasicLand(seats, state, 1, impulseForest1.id, { sourceZone: 'landImpulse' })
    expect(okNow.ok, okNow.error).toBe(true)

    state.turnNumber = 4
    state.landPlaysThisTurn = 0
    state.landPlayUsedThisTurn = false
    const expiredBegin = playBasicLand(seats, state, 1, impulseForest2.id, { sourceZone: 'landImpulse' })
    expect(expiredBegin.ok).toBe(false)

    // 2. untilEndOfCombatOnYourNextTurn expires in postcombatMain of next turn even if endOfCombat step was skipped.
    const impulseMountain = cloneCard('Mountain', 'imp-m1', 1, {
      landImpulsePermission: { controllerSeatId: 1, kind: 'play', duration: 'untilEndOfCombatOnYourNextTurn', grantedAtTurnNumber: 2 },
    })
    seats[0].exileCards.push(impulseMountain)
    state.step = 'postcombatMain'
    const expiredAfterCombat = playBasicLand(seats, state, 1, impulseMountain.id, { sourceZone: 'landImpulse' })
    expect(expiredAfterCombat.ok).toBe(false)

    // 3. Voluntary enterTappedForRadCounters: true keeps rotation = 90 under Spelunking and routes entry counters through Solemnity.
    state.step = 'precombatMain'
    const spelunking = cloneCard('Spelunking', 'spelunk-1', 1)
    const solemnity = cloneCard('Solemnity', 'solemn-1', 1)
    seats[0].battlefieldCards.push(spelunking, solemnity)
    refreshBattlefieldRuleEffects(seats, state)
    const mariposa = cloneCard('Mariposa Military Base', 'mariposa-1', 1)
    const gemstone = cloneCard('Gemstone Mine', 'gemstone-1', 1)
    seats[0].handCards.push(mariposa, gemstone)

    const playedRad: any = playBasicLand(seats, state, 1, mariposa.id, { enterTappedForRadCounters: true })
    expect(playedRad.ok, playedRad.error).toBe(true)
    expect(playedRad.entersTapped).toBe(true)
    const enteredRad = seats[0].battlefieldCards.find((c) => c.id === mariposa.id)
    expect(enteredRad.rotation).toBe(90)
    // Solemnity prevents rad counters on players and mining counters on lands!
    expect(seats[0].radCounters ?? 0).toBe(0)

    state.landPlaysThisTurn = 0
    state.landPlayUsedThisTurn = false
    const playedGemstone: any = playBasicLand(seats, state, 1, gemstone.id)
    expect(playedGemstone.ok, playedGemstone.error).toBe(true)
    const enteredGemstone = seats[0].battlefieldCards.find((c) => c.id === gemstone.id)
    expect(enteredGemstone.miningCounters ?? 0).toBe(0)
  })
})

describe('Wave 2C-1: Combat Declarations, Damage & Priority Fixes', () => {
  it('keeps Floodtide Serpent validation read-only when a later attack tax check fails, and bounces enchantment on commit', () => {
    const seats = makeSeats(2)
    const state = makeState({ step: 'declareAttackers' })
    const serpent = cloneCard('Floodtide Serpent', 'serpent-1', 1)
    const prisonOfMine = cloneCard('Ghostly Prison', 'ench-mine', 1)
    const oppPrison = cloneCard('Ghostly Prison', 'opp-prison', 2)
    seats[0].battlefieldCards.push(serpent, prisonOfMine)
    seats[1].battlefieldCards.push(oppPrison)

    // Seat 1 has 0 mana to pay opponent's Ghostly Prison -> attack fails, and prisonOfMine MUST stay on battlefield!
    const failed = declareAttacker(seats, state, 1, serpent.id, 2, undefined, undefined, undefined, {
      returnEnchantmentCardId: prisonOfMine.id,
    })
    expect(failed.ok).toBe(false)
    expect(seats[0].battlefieldCards.some((c) => c.id === prisonOfMine.id)).toBe(true)
    expect(seats[0].handCards.some((c) => c.id === prisonOfMine.id)).toBe(false)

    // With {2} mana available, attack succeeds and bounces prisonOfMine on commit.
    seats[0].manaCounters.blue = 2
    const succeeded = declareAttacker(seats, state, 1, serpent.id, 2, undefined, undefined, undefined, {
      returnEnchantmentCardId: prisonOfMine.id,
    })
    expect(succeeded.ok, succeeded.error).toBe(true)
    expect(seats[0].battlefieldCards.some((c) => c.id === prisonOfMine.id)).toBe(false)
    expect(seats[0].handCards.some((c) => c.id === prisonOfMine.id)).toBe(true)
  })

  it("reserves cumulative mana/life across multiple Norn's Annexes + Ghostly Prison and enforces life-payment prohibitions", () => {
    const seats = makeSeats(2)
    const state = makeState({ step: 'declareAttackers' })
    const bear1 = cloneCard('Grizzly Bears', 'bear-1', 1)
    const bear2 = cloneCard('Grizzly Bears', 'bear-2', 1)
    const annex1 = cloneCard("Norn's Annex", 'annex-1', 2)
    const annex2 = cloneCard("Norn's Annex", 'annex-2', 2)
    const prison = cloneCard('Ghostly Prison', 'prison-1', 2)
    const yasharn = cloneCard('Yasharn, Implacable Earth', 'yasharn-1', 2)
    seats[0].battlefieldCards.push(bear1, bear2)
    seats[1].battlefieldCards.push(annex1, annex2, prison, yasharn)

    // Only 1 {W} + 2 {U} cannot pay 2 Annexes (with Yasharn blocking life payment) + Ghostly Prison {2}!
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.blue = 2
    const shortMana = declareAttacker(seats, state, 1, bear1.id, 2, undefined, undefined, undefined, {
      [annex1.id]: 'mana',
      [annex2.id]: 'mana',
    })
    expect(shortMana.ok).toBe(false)
    expect(seats[0].manaCounters.white).toBe(1)

    // Life payment is also prohibited while Yasharn is on the battlefield.
    const blockedLife = declareAttacker(seats, state, 1, bear1.id, 2, undefined, undefined, undefined, {
      [annex1.id]: 'mana',
      [annex2.id]: 'life',
    })
    expect(blockedLife.ok).toBe(false)

    // Remove Yasharn: 1 {W} (annex1) + 2 life (annex2) + 2 {U} (Ghostly Prison) succeeds and emits life-changed & life-lost!
    seats[1].battlefieldCards = seats[1].battlefieldCards.filter((c) => c.id !== yasharn.id)
    const paidMixed: any = declareAttacker(seats, state, 1, bear1.id, 2, undefined, undefined, undefined, {
      [annex1.id]: 'mana',
      [annex2.id]: 'life',
    })
    expect(paidMixed.ok, paidMixed.error).toBe(true)
    expect(seats[0].manaCounters.white).toBe(0)
    expect(seats[0].manaCounters.blue).toBe(0)
    expect(seats[0].lifeTotal).toBe(18)
    expect(state.lifeLostSeatIdsThisTurn).toContain(1)
    expect(state.lifeLostBySeatThisTurn[1]).toBe(2)
    expect(paidMixed.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'life-changed', seatId: 1, delta: -2 }),
      expect.objectContaining({ type: 'life-lost', seatId: 1, amount: 2 }),
    ]))
  })

  it('enforces Ring-bearer Level 1 in declareBlocker and uses controller/defender seats under attackerChooserOverride / blockerChooserOverride', () => {
    const seats = makeSeats(3)
    const state: any = makeState({
      step: 'declareAttackers',
      ringLevelsBySeatId: { 1: 1 },
      ringBearerCardIdsBySeatId: { 1: 'bearer-1' },
      ringBearerExitsBySeatId: { 1: 0 },
      playerEffects: [
        { kind: 'chooseAttackersOverride', controllerSeatId: 3 },
        { kind: 'chooseBlockersOverride', controllerSeatId: 3 },
      ],
    })
    const bearer = cloneCard('Grizzly Bears', 'bearer-1', 1)
    const islandwalker = cloneCard('Grizzly Bears', 'walker-1', 1, { keywords: ['Islandwalk'] })
    const giant = cloneCard('Hill Giant', 'giant-2', 2)
    const defenderBear = cloneCard('Grizzly Bears', 'bear-2', 2)
    const defenderIsland = cloneCard('Island', 'island-2', 2)
    seats[0].battlefieldCards.push(bearer, islandwalker)
    seats[1].battlefieldCards.push(giant, defenderBear, defenderIsland)

    // Seat 3 chooses attackers for Seat 1: attackedCreatureEntriesThisTurn must record controller Seat 1 (not chooser Seat 3)!
    const atk1 = declareAttacker(seats, state, 3, bearer.id, 2)
    expect(atk1.ok, atk1.error).toBe(true)
    const atk2 = declareAttacker(seats, state, 3, islandwalker.id, 2)
    expect(atk2.ok, atk2.error).toBe(true)
    expect(state.attackedCreatureEntriesThisTurn).toEqual(expect.arrayContaining([
      expect.objectContaining({ cardId: bearer.id, seatId: 1 }),
      expect.objectContaining({ cardId: islandwalker.id, seatId: 1 }),
    ]))

    state.step = 'declareBlockers'

    // Higher-power Hill Giant (3/3) cannot block 2/2 Ring-bearer in declareBlocker!
    const ringBlock = declareBlocker(seats, state, 3, giant.id, bearer.id)
    expect(ringBlock.ok).toBe(false)
    expect(ringBlock.error).toMatch(/Ring-bearer/i)

    // Islandwalk checks defendingSeat (Seat 2, who controls an Island), NOT chooser Seat 3 (who controls no Island)!
    const landwalkBlock = declareBlocker(seats, state, 3, defenderBear.id, islandwalker.id)
    expect(landwalkBlock.ok).toBe(false)
    expect(landwalkBlock.error).toMatch(/islandwalk/i)

    // Equal-power defenderBear (2/2) CAN block 2/2 Ring-bearer!
    const equalRingBlock = declareBlocker(seats, state, 3, defenderBear.id, bearer.id)
    expect(equalRingBlock.ok, equalRingBlock.error).toBe(true)
  })

  it('does not force a creature with a block cost to block under Nemesis Mask (CR 509.1c)', () => {
    const seats = makeSeats(2)
    const state: any = makeState({ step: 'declareBlockers' })
    const attacker = cloneCard('Grizzly Bears', 'atk-1', 1)
    const mask = cloneCard('Nemesis Mask', 'mask-1', 1, { attachedToCardId: 'atk-1' })
    const taxedBlocker = cloneCard('Grizzly Bears', 'blk-1', 2)
    seats[0].battlefieldCards.push(attacker, mask)
    seats[1].battlefieldCards.push(taxedBlocker)
    state.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
    state.continuousEffects.push({
      id: 'blk-cost-1',
      sourceCardId: taxedBlocker.id,
      controllerSeatId: 2,
      layer: 'ability',
      targetCardId: taxedBlocker.id,
      operation: { type: 'requireCombatPayment', action: 'block', generic: 2 },
    })

    expect(canBlockAttacker(seats, state, taxedBlocker, attacker, seats[1])).toBe(true)
    const p1 = passPriority(seats, state, 1, getBattlefieldTriggeredAbilities)
    expect(p1.ok).toBe(true)
    const p2: any = passPriority(seats, p1.turnState, 2, getBattlefieldTriggeredAbilities)
    expect(p2.ok, p2.error).toBe(true)
    expect(p2.blockerCorrectionRequired).not.toBe(true)
  })

  it('fixes Deathtouch + Trample with prior non-deathtouch damage, Deification loyalty floor + counter-removed, Battle counter-removed, and Wither Hapatra triggers', () => {
    // 1. Deathtouch + Trample vs 3/4 blocker with 2 prior non-deathtouch damage: assigns 1 to blocker, 4 tramples over!
    const seats1 = makeSeats(2)
    const state1: any = makeState({
      step: 'combatDamage',
      attackers: [{ cardId: 'dt-trampler', defenderSeatId: 2, blockerOrder: ['big-wall'] }],
      blockers: [{ cardId: 'big-wall', attackerId: 'dt-trampler' }],
    })
    const trampler = cloneCard('Hill Giant', 'dt-trampler', 1, {
      power: '5',
      toughness: '5',
      keywords: ['Deathtouch', 'Trample'],
    })
    const wall = cloneCard('Hill Giant', 'big-wall', 2, {
      power: '0',
      toughness: '4',
      damageMarked: 2,
      deathtouchDamageMarked: false,
    })
    seats1[0].battlefieldCards.push(trampler)
    seats1[1].battlefieldCards.push(wall)
    const dmg1 = resolveCombatDamage(seats1, state1)
    expect(dmg1.ok).toBe(true)
    expect(seats1[1].lifeTotal).toBe(16) // 4 trampled over (NOT 5!)
    expect(seats1[1].graveyardCards.some((c) => c.id === 'big-wall')).toBe(true)

    // 2. Planeswalker combat damage with Deification + Creature keeps 1 loyalty and emits counter-removed; Battle combat & noncombat damage emit counter-removed; Wither triggers Hapatra!
    const seats2 = makeSeats(2)
    const state2: any = makeState({
      step: 'combatDamage',
      attackers: [
        { cardId: 'pw-hitter', defenderSeatId: 2, defenderCardId: 'gideon-2' },
        { cardId: 'battle-hitter', defenderSeatId: 2, defenderCardId: 'battle-2' },
        { cardId: 'wither-atk', defenderSeatId: 2, blockerOrder: ['sponge-2'] },
      ],
      blockers: [{ cardId: 'sponge-2', attackerId: 'wither-atk' }],
    })
    const pwHitter = cloneCard('Hill Giant', 'pw-hitter', 1, { power: '6', toughness: '3' })
    const battleHitter = cloneCard('Grizzly Bears', 'battle-hitter', 1)
    const witherAtk = cloneCard('Grizzly Bears', 'wither-atk', 1, { keywords: ['Wither'] })
    const hapatra = cloneCard('Hapatra, Vizier of Poisons', 'hapatra-1', 1)
    const gideon = cloneCard('Gideon Jura', 'gideon-2', 2, { numberCounter: 4, showNumberCounter: true })
    const deification = cloneCard('Deification', 'deif-2', 2, { chosenPlaneswalkerType: 'Gideon' })
    const guardCreature = cloneCard('Grizzly Bears', 'guard-2', 2)
    const sponge = cloneCard('Hill Giant', 'sponge-2', 2, { power: '0', toughness: '5' })
    const battle = cloneCard('Invasion of Gobakhan // Lightshield Array', 'battle-2', 1, {
      battleProtectorSeatId: 2,
      defenseCounters: 4,
      showDefenseCounters: true,
    })
    seats2[0].battlefieldCards.push(pwHitter, battleHitter, witherAtk, hapatra, battle)
    seats2[1].battlefieldCards.push(gideon, deification, guardCreature, sponge)

    const dmg2: any = resolveCombatDamage(seats2, state2, getBattlefieldTriggeredAbilities)
    expect(dmg2.ok, dmg2.error).toBe(true)
    expect(gideon.numberCounter).toBe(1) // Deification kept Gideon at 1 loyalty!
    expect(battle.defenseCounters).toBe(2) // 4 - 2 = 2
    expect(sponge.minusOneCounters).toBe(2)
    // Hapatra triggered on combat Wither -1/-1 counters!
    expect(state2.stack.some((item: any) => item.sourceCardId === hapatra.id)).toBe(true)

    // Noncombat damage to Battle also emits counter-removed (counterType: 'defense').
    const noncombatEvents: any[] = []
    applyRulesDamageToTarget(seats2, state2, {
      amount: 1,
      sourceCard: pwHitter,
      sourceCharacteristics: deriveCardCharacteristics(pwHitter, [], seats2, state2),
      targetCard: { card: battle, seat: seats2[0] },
      targetCharacteristics: deriveCardCharacteristics(battle, [], seats2, state2),
      events: noncombatEvents,
    })
    expect(battle.defenseCounters).toBe(1)
    expect(noncombatEvents).toContainEqual(expect.objectContaining({
      type: 'counter-removed',
      cardId: battle.id,
      counterType: 'defense',
      amount: 1,
    }))
  })

  it('respects turnOrderReversed in passPriority and prevents bypassing Provoke / mustBlockTurnNumber when combat triggers would queue', () => {
    // 1. Reversed turn order: 1 -> 3 -> 2
    const seats3 = makeSeats(3)
    const stateRev = makeState({ step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, turnOrderReversed: true })
    const p1 = passPriority(seats3, stateRev, 1)
    expect(p1.ok).toBe(true)
    expect(p1.turnState.prioritySeatId).toBe(3)
    const p3 = passPriority(seats3, p1.turnState, 3)
    expect(p3.ok).toBe(true)
    expect(p3.turnState.prioritySeatId).toBe(2)

    // 2. Blocker requirement cannot be bypassed when an unblocked-attacker trigger would queue!
    const seats2 = makeSeats(2)
    const frenzyAttacker = cloneCard('Grizzly Bears', 'frenzy-atk', 1, {
      keywords: ['Frenzy'],
      keywordValues: { Frenzy: 2 },
    })
    const provokedBlocker = cloneCard('Grizzly Bears', 'must-blk', 2, {
      mustBlockTurnNumber: 2,
    })
    seats2[0].battlefieldCards.push(frenzyAttacker)
    seats2[1].battlefieldCards.push(provokedBlocker)
    const blockStepState: any = makeState({
      turnNumber: 2,
      step: 'declareBlockers',
      attackers: [{ cardId: frenzyAttacker.id, defenderSeatId: 2 }],
      blockers: [],
    })
    const passA = passPriority(seats2, blockStepState, 1, getBattlefieldTriggeredAbilities)
    expect(passA.ok).toBe(true)
    const passB: any = passPriority(seats2, passA.turnState, 2, getBattlefieldTriggeredAbilities)
    expect(passB.ok).toBe(true)
    expect(passB.blockerCorrectionRequired).toBe(true)
    expect(passB.turnState.blockersFinalized).not.toBe(true)
    expect(passB.turnState.stack).toHaveLength(0)
  })
})

describe('Wave 2C-1: Transform, Face-Down Identity & Post-SBA Static Control Fixes', () => {
  it('resets transformed cards in commander/partner/companion, junkyard, and scrapyard zones and blocks face-down transform/flip', () => {
    const seats = makeSeats(1)
    const cmd = cloneCard('Delver of Secrets // Insectile Aberration', 'cmd-delver', 1)
    const junk = cloneCard('Delver of Secrets // Insectile Aberration', 'junk-delver', 1)
    const scrap = cloneCard('Delver of Secrets // Insectile Aberration', 'scrap-delver', 1)
    setTransformed(cmd, true)
    setTransformed(junk, true)
    setTransformed(scrap, true)
    seats[0].commanderCard = cmd
    seats[0].junkyardCards.push(junk)
    seats[0].scrapyardCards.push(scrap)

    syncTransformedFaces(seats)
    expect(cmd.isTransformed).toBe(false)
    expect(junk.isTransformed).toBe(false)
    expect(scrap.isTransformed).toBe(false)

    // Face-down variants (Yedora Forest, 5/5 Artifact Creature) cannot transform or flip.
    const bfDelver = cloneCard('Delver of Secrets // Insectile Aberration', 'bf-delver', 1, { isForestLandFaceDown: true })
    const bfFlip = cloneCard('Nezumi Shortfang // Stabwhisker the Odious', 'bf-flip', 1, { isArtifactCreature55FaceDown: true })
    expect(isFaceDownPermanent(bfDelver)).toBe(true)
    expect(isFaceDownPermanent(bfFlip)).toBe(true)
    expect(transformPermanent(bfDelver)).toBe(false)
    expect(flipPermanent(bfFlip)).toBe(false)
  })

  it('reports accurate public characteristics for Yedora Forest lands and 5/5 / 2/2 Cybermen in hideFaceDownCardIdentity', () => {
    const secretBase = cloneCard('Thalia, Guardian of Thraben', 'secret-1', 1)

    const yedoraForest: any = hideFaceDownCardIdentity({ ...secretBase, isFlipped: true, isForestLandFaceDown: true })
    expect(yedoraForest.type_line).toBe('Land — Forest')
    expect(yedoraForest.power).toBeUndefined()
    expect(yedoraForest.toughness).toBeUndefined()
    expect(yedoraForest.isForestLandFaceDown).toBe(true)
    expect(JSON.stringify(yedoraForest)).not.toContain('Thalia')

    const cyberman55: any = hideFaceDownCardIdentity({
      ...secretBase,
      isFlipped: true,
      isArtifactCreature55FaceDown: true,
      isCybershipCybermanFaceDown: true,
    })
    expect(cyberman55.type_line).toBe('Artifact Creature — Cyberman')
    expect(cyberman55.power).toBe('5')
    expect(cyberman55.toughness).toBe('5')
    expect(cyberman55.isArtifactCreature55FaceDown).toBe(true)
    expect(cyberman55.isCybershipCybermanFaceDown).toBe(true)
    expect(JSON.stringify(cyberman55)).not.toContain('Thalia')
  })

  it('reverts static Aura control immediately inside performStateBasedActions when Control Magic falls off (and triggers Legend Rule)', () => {
    const seats = makeSeats(2)
    const state = makeState()
    const thaliaKeep = cloneCard('Thalia, Guardian of Thraben', 'thalia-1', 1)
    const thaliaStolen = cloneCard('Thalia, Guardian of Thraben', 'thalia-2', 1)
    const controlMagic = cloneCard('Control Magic', 'cm-2', 2, { attachedToCardId: 'thalia-2' })
    seats[0].battlefieldCards.push(thaliaKeep, thaliaStolen)
    seats[1].battlefieldCards.push(controlMagic)

    // Initial SBA pass moves thaliaStolen to Seat 2 via Control Magic.
    performStateBasedActions(seats, state)
    expect(seats[1].battlefieldCards.some((c) => c.id === 'thalia-2')).toBe(true)

    // Grant thaliaStolen protection from blue -> Control Magic falls off during sbaLoop -> control reverts immediately -> Legend Rule prompts Seat 1!
    state.continuousEffects.push({
      id: 'prot-blue',
      sourceCardId: 'thalia-2',
      controllerSeatId: 2,
      targetCardId: 'thalia-2',
      duration: 'untilEndOfTurn',
      layer: 'ability',
      operation: { type: 'addKeywords', keywords: ['protection from blue'] },
    })
    const sba = performStateBasedActions(seats, state)
    expect(seats[1].battlefieldCards.some((c) => c.id === 'cm-2')).toBe(false)
    expect(seats[0].battlefieldCards.filter((c) => c.name === 'Thalia, Guardian of Thraben')).toHaveLength(2)
    expect(sba.events).toContainEqual(expect.objectContaining({
      type: 'permanent-control-changed',
      cardId: 'thalia-2',
      previousSeatId: 2,
      seatId: 1,
    }))
    expect(state.pendingKeywordChoice?.decision?.prompt).toMatch(/Legend rule/i)
    expect(applyStaticControlEffects(seats, state)).toEqual([])
  })
})

describe('Wave 2C-1: Owned Module Line Cap (< 850) & Zero Circular Imports', () => {
  const ROOT = process.cwd()
  const OWNED_GROUPS = [
    ['server/rules-mana*', ['server/rules-mana.mjs'], 'server/rules-mana'],
    ['server/combat-rules*', ['server/combat-rules.mjs'], 'server/combat-rules'],
    ['server/rules-state*', ['server/rules-state.mjs'], 'server/rules-state'],
    ['server/faces*', [], 'server/faces'],
    ['server/rules-characteristics*', ['server/rules-characteristics.mjs'], 'server/rules-characteristics'],
    ['server/rules-permanents*', ['server/rules-permanents.mjs'], 'server/rules-permanents'],
    ['server/rules-targeting*', ['server/rules-targeting.mjs'], 'server/rules-targeting'],
    ['server/rules-keyword-activations*', ['server/rules-keyword-activations.mjs'], 'server/rules-keyword-activations'],
  ] as const

  function collectMjs(dir: string): string[] {
    const out: string[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) out.push(...collectMjs(full))
      else if (entry.name.endsWith('.mjs')) out.push(full)
    }
    return out
  }

  it('keeps every file in Wave 2C-1 scope strictly under 850 lines and free of circular imports', () => {
    const lineViolations: string[] = []
    const cycleViolations: string[] = []

    for (const [label, topFiles, subdir] of OWNED_GROUPS) {
      const files = [
        ...topFiles.map((rel) => join(ROOT, rel)),
        ...collectMjs(join(ROOT, subdir)),
      ].map((f) => resolve(f))
      for (const file of files) {
        const lines = readFileSync(file, 'utf8').split(/\r?\n/).length
        if (lines >= 850) {
          lineViolations.push(`${relative(ROOT, file).replace(/\\/g, '/')}: ${lines} lines`)
        }
      }
      const fileSet = new Set(files)
      const graph = new Map<string, string[]>()
      const re = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g
      for (const file of fileSet) {
        const src = readFileSync(file, 'utf8')
        const deps: string[] = []
        let m: RegExpExecArray | null
        while ((m = re.exec(src)) !== null) {
          const base = resolve(dirname(file), m[1])
          const target = [base, `${base}.mjs`, join(base, 'index.mjs')].find((c) => existsSync(c))
          if (target && fileSet.has(target)) deps.push(target)
        }
        graph.set(file, deps)
      }
      const visited = new Set<string>()
      const active = new Set<string>()
      const dfs = (node: string, trail: string[]) => {
        visited.add(node)
        active.add(node)
        for (const dep of graph.get(node) ?? []) {
          if (active.has(dep)) {
            cycleViolations.push(`${label}: ${[...trail.slice(trail.indexOf(dep)), dep].map((p) => relative(ROOT, p)).join(' -> ')}`)
          } else if (!visited.has(dep)) {
            dfs(dep, [...trail, dep])
          }
        }
        active.delete(node)
      }
      for (const file of fileSet) {
        if (!visited.has(file)) dfs(file, [file])
      }
    }
    const instrLines = readFileSync(join(ROOT, 'server/rules-instructions.mjs'), 'utf8').split(/\r?\n/).length
    expect(instrLines).toBeLessThan(850)
    expect(lineViolations).toEqual([])
    expect(cycleViolations).toEqual([])
  })
})
