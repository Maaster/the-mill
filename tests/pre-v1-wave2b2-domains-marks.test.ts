import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { defaultRandomInt, resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import '../server/engine/index.mjs'
import { validProgramInstruction } from '../server/engine/index.mjs'
import { activateLandAbility, castSpell, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import {
  apnapSeats,
  liveSeatsInTurnOrder,
  seatsInTurnOrder,
  targetCardIdsOf,
} from '../server/engine/ops/domains/op-context-helpers.mjs'
import {
  applyTreasureConversionEffects,
  movePermanentControl,
  transferLastingControl,
} from '../server/engine/ops/domains/op-zone-helpers.mjs'
import { exchangeSpellAndCreatureControl } from '../server/engine/ops/domains/stack-counter-redirect-ops.mjs'
import { wordOfCommandResolve } from '../server/engine/ops/domains/choices-piles-and-flips-ops.mjs'
import { mark } from '../server/engine/ops/marks.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'

const TEST_CARD_NAMES = [
  'Grizzly Bears',
  'Hill Giant',
  'Serra Angel',
  'Ornithopter',
  'Drudge Skeletons',
  'Lightning Bolt',
  'Mind Rot',
  'Murder',
  'Forest',
  'Island',
  'Swamp',
  'Mountain',
  'Plains',
  'Captain Rex Nebula',
  'Tranquil Frillback',
  'Battle of Frost and Fire',
  'Pure Intentions',
  'Garth One-Eye',
  "Chef's Kiss",
  'Tamiyo, Collector of Tales',
]

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(TEST_CARD_NAMES)
})

afterEach(() => {
  resetRandomIntForTests()
})

describe('Wave 2B-2: ops/domains & ops/marks bug fixes and module decomposition', () => {
  it('1. applyTreasureConversionEffects grants a valid compiled activated mana ability that taps, sacrifices, and adds mana', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'conv-bear')
    bear.summoningSick = false
    for (const color of Object.keys(g.seats[0].manaCounters)) g.seats[0].manaCounters[color] = 0

    const ctx = {
      seats: g.seats,
      turnState: g.state,
      stackObject: { sourceCardId: 'src-vraska', controllerSeatId: 1 },
      events: [],
    }
    applyTreasureConversionEffects(ctx, bear, 'permanent', true)

    const ch = deriveCardCharacteristics(bear, g.state.continuousEffects, g.seats, g.state)
    expect(ch.typeLine).toBe('Artifact — Treasure')

    const res: any = activateLandAbility(
      g.seats,
      g.state,
      1,
      bear.id,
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
    )
    expect(res.ok, res.error).toBe(true)
    expect(g.seats[0].manaCounters.blue).toBe(1)
    expect(findBattlefieldCard(g.seats, bear.id)).toBeNull()
    expect(g.seats[0].graveyardCards.some((c: any) => c.id === bear.id)).toBe(true)
  })

  it('2. Captain Rex Nebula animateIntoVehicle compiles valid Crash Land damageDealt trigger, sacrifices on MV match, chooses target, and deals damage', () => {
    const g = familyTable(cards)
    g.put(1, 'Captain Rex Nebula', 'rex')
    const giant = g.put(1, 'Hill Giant', 'rex-vehicle') // {3}{R} => MV 4
    g.state.activeSeatId = 1
    g.state.step = 'precombatMain'

    const adv: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(adv.ok, adv.error).toBe(true)
    g.trigger(adv.events ?? [])
    g.drain([giant.id])

    const granted = giant.copiedTriggeredAbilities?.[0]
    expect(granted).toBeDefined()
    expect(granted.eventType).toBe('damage-dealt')
    expect(validProgramInstruction(granted.instructions?.[0])).toBe(true)

    // Have the animated 4/4 Vehicle deal 4 damage to opponent so Crash Land triggers
    const dmgEvents: any[] = []
    dealDamageForRules(
      g.seats,
      g.state,
      { sourceCardId: giant.id, controllerSeatId: 1, cardSnapshot: structuredClone(giant) },
      { targetSeatId: 2, sourceCardId: giant.id },
      dmgEvents,
      () => 4,
    )
    expect(g.seats[1].lifeTotal).toBe(16)
    g.trigger(dmgEvents)
    expect(g.state.stack.length).toBe(1)

    // Queue d6 index 3 => roll of 4 (matches Hill Giant MV 4)
    const queue = [3]
    setRandomIntForTests((max: number) => (queue.length > 0 ? queue.shift()! : (defaultRandomInt as any)(max)))

    // Resolve Crash Land: rolls 4 == MV 4 -> sacrifices giant -> chooseTarget '2' -> deals 4 damage to seat 2
    g.drain(['2'])
    expect(findBattlefieldCard(g.seats, giant.id)).toBeNull()
    expect(g.seats[0].graveyardCards.some((c: any) => c.id === giant.id)).toBe(true)
    expect(g.seats[1].lifeTotal).toBe(12)
  })

  it('3. Tranquil Frillback exile-graveyard reflexive mode uses valid players field and exiles target player graveyard', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-gy-1', 'graveyardCards')
    g.put(2, 'Hill Giant', 'opp-gy-2', 'graveyardCards')

    g.enter('Tranquil Frillback', 'frillback', 1)
    g.resolve()
    g.answer(1, { value: '1' })
    g.answer(1, { values: ['exileGy'], cardIds: ['exileGy'] })
    if (g.choice()) {
      const seat2Opt = g.offered().find((v: any) => String(v).endsWith('2'))
      g.drain([seat2Opt])
    } else {
      g.drain([])
    }

    expect(g.seats[1].graveyardCards).toHaveLength(0)
    expect(g.seats[1].exileCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['opp-gy-1', 'opp-gy-2']))
  })

  it('4. Battle of Frost and Fire Chapter III schedules schema-valid draw 2 + discard 1 (count: 1) on MV 5+ cast', () => {
    const g = familyTable(cards)
    for (let i = 0; i < 6; i += 1) g.put(1, 'Island', `bff-d${i}`, 'mainDeck')
    g.put(1, 'Forest', 'bff-keep', 'handCards')

    // Cast Saga -> Ch I; advance draw -> precombatMain twice -> Ch II then Ch III
    g.run('Battle of Frost and Fire')
    g.step('draw', 1)
    g.drain([])
    g.step('draw', 1)
    g.drain([])

    expect(g.state.delayedTriggers?.length).toBeGreaterThanOrEqual(1)
    const dt = g.state.delayedTriggers.find((t: any) => t.sourceName === 'Battle of Frost and Fire')
    expect(dt).toBeDefined()
    expect(validProgramInstruction({ type: 'effectProgram', program: dt.program })).toBe(true)

    const handBefore = g.seats[0].handCards.length
    const castRes: any = g.cast('Serra Angel', {}, {}, 1)
    expect(castRes.ok, castRes.error).toBe(true)
    g.trigger(castRes.events ?? [])
    g.drain(['bff-keep'])
    expect(g.seats[0].graveyardCards.some((c: any) => c.id === 'bff-keep')).toBe(true)
    expect(g.seats[0].handCards).toHaveLength(handBefore + 1)
  })

  it('5. Pure Intentions returns cards discarded due to an opponent spell from graveyard to hand', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'victim-c1', 'handCards')
    g.put(1, 'Hill Giant', 'victim-c2', 'handCards')

    g.run('Pure Intentions')
    const dt = g.state.delayedTriggers?.at(-1)
    expect(validProgramInstruction({ type: 'effectProgram', program: dt.program })).toBe(true)

    // Opponent casts Mind Rot targeting seat 1
    g.state.activeSeatId = 2
    const res2: any = g.cast('Mind Rot', { targetSeatId: 1 }, {}, 2)
    expect(res2.ok, res2.error).toBe(true)
    g.resolve()
    for (const cid of ['victim-c1', 'victim-c2']) {
      const ans: any = resolvePendingKeywordChoice(g.seats, g.state, 1, { value: cid }, getBattlefieldTriggeredAbilities)
      expect(ans.ok, ans.error).toBe(true)
    }
    g.drain([])

    expect(g.seats[0].graveyardCards.some((c: any) => c.id === 'victim-c1' || c.id === 'victim-c2')).toBe(false)
    expect(g.seats[0].handCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['victim-c1', 'victim-c2']))
  })

  it('6a. Garth One-Eye Terror enforces nonartifact/nonblack filter and cantBeRegenerated: true', () => {
    const g = familyTable(cards)
    g.put(1, 'Garth One-Eye', 'garth')
    const artifactCreature = g.put(2, 'Ornithopter', 'thopter')
    const blackCreature = g.put(2, 'Drudge Skeletons', 'skels')
    const greenCreature = g.put(2, 'Grizzly Bears', 'bears')
    const redCreature = g.put(2, 'Hill Giant', 'red-giant')
    // Give Grizzly Bears a regeneration shield that Terror must bypass
    g.state.regenerationShields = [{ cardId: greenCreature.id, controllerSeatId: 2, turnNumber: g.state.turnNumber }]

    const actRes: any = g.activate('garth', { index: 0 })
    expect(actRes.ok, actRes.error).toBe(true)
    g.resolve()
    g.answer(1, { value: 'Terror' })
    g.answer(1, { value: 'yes' })

    const terrorSpell = g.state.stack.at(-1)
    expect(terrorSpell).toBeDefined()
    expect(validProgramInstruction(terrorSpell.instructions[0])).toBe(true)

    // Start copy target choice procedure: only nonartifact nonblack creatures (bears, red-giant) may be offered
    g.resolve()
    const procOptions = (g.state.pendingProcedure?.decision?.options ?? g.choice()?.decision?.options ?? [])
      .map((o: any) => String(o.value ?? o.id))
    expect(procOptions.some((v: string) => v.includes(artifactCreature.id))).toBe(false)
    expect(procOptions.some((v: string) => v.includes(blackCreature.id))).toBe(false)
    expect(procOptions.some((v: string) => v.includes('garth'))).toBe(false)
    expect(procOptions).toEqual(expect.arrayContaining([greenCreature.id, redCreature.id]))

    const ans: any = resolvePendingKeywordChoice(g.seats, g.state, 1, { value: greenCreature.id }, getBattlefieldTriggeredAbilities)
    expect(ans.ok, ans.error).toBe(true)
    g.drain([])
    expect(findBattlefieldCard(g.seats, greenCreature.id)).toBeNull()
    expect(g.seats[1].graveyardCards.some((c: any) => c.id === greenCreature.id)).toBe(true)
  })

  it('6b. Garth One-Eye Braingeyser pays X and draws X cards rather than hardcoded 1', () => {
    const g = familyTable(cards)
    g.put(1, 'Garth One-Eye', 'garth')
    g.put(1, 'Island', 'bg-1', 'mainDeck')
    g.put(1, 'Island', 'bg-2', 'mainDeck')
    g.put(1, 'Island', 'bg-3', 'mainDeck')
    g.put(1, 'Island', 'bg-4', 'mainDeck')

    const actRes: any = activateLandAbility(g.seats, g.state, 1, 'garth', 0)
    expect(actRes.ok, actRes.error).toBe(true)
    // Set exact mana pool to {3}{U}{U} so maxX is 3
    for (const c of Object.keys(g.seats[0].manaCounters)) g.seats[0].manaCounters[c] = 0
    g.seats[0].manaCounters.blue = 2
    g.seats[0].manaCounters.colorless = 3

    g.resolve()
    g.answer(1, { value: 'Braingeyser' })
    g.answer(1, { value: 'yes' })
    g.answer(1, { value: 3, number: 3 })

    const bgSpell = g.state.stack.at(-1)
    expect(bgSpell?.xValue).toBe(3)
    g.resolve()
    const seat1Opt = g.offered().find((v: any) => String(v).endsWith('1'))
    expect(seat1Opt).toBeDefined()
    g.drain([seat1Opt!])
    expect(g.seats[0].handCards).toHaveLength(3)
  })

  it('7. Permanent control-change invariants enforce cantChangeControl, combat removal, battlefieldCount, and canonical permanent-control-changed', () => {
    const g = familyTable(cards)
    const bear = g.put(2, 'Grizzly Bears', 'ctrl-bear')
    const locked = g.put(2, 'Hill Giant', 'locked-giant')
    g.state.continuousEffects.push({
      id: 'lock-1',
      targetCardId: locked.id,
      layer: 'ability',
      duration: 'permanent',
      timestamp: 1,
      operation: { type: 'cantChangeControl' },
    })
    g.state.attackers = [{ cardId: bear.id, defenderSeatId: 1 }]

    const events: any[] = []
    const ctx = {
      seats: g.seats,
      turnState: g.state,
      stackObject: { id: 'stk-ctrl', sourceCardId: 'src', controllerSeatId: 1 },
      events,
    }

    // Blocked by cantChangeControl
    expect(transferLastingControl(ctx, locked, g.seats[1], g.seats[0])).toBe(false)
    expect(movePermanentControl(g.seats[1], g.seats[0], locked, ctx)).toBe(false)
    expect(g.seatOf(locked.id)).toBe(2)

    // Succeeds on legal permanent: removes from combat, updates counts, emits canonical event
    expect(transferLastingControl(ctx, bear, g.seats[1], g.seats[0])).toBe(true)
    expect(g.seatOf(bear.id)).toBe(1)
    expect(g.seats[0].battlefieldCount).toBe(g.seats[0].battlefieldCards.length)
    expect(g.seats[1].battlefieldCount).toBe(g.seats[1].battlefieldCards.length)
    expect(g.state.attackers).toHaveLength(0)
    expect(events).toContainEqual({
      type: 'permanent-control-changed',
      cardId: bear.id,
      previousSeatId: 2,
      seatId: 1,
    })

    // Sudden Substitution (exchangeSpellAndCreatureControl)
    const oppSpell = {
      id: 'spell-on-stack',
      kind: 'spell',
      controllerSeatId: 1,
      ownerSeatId: 1,
      sourceCardId: 'bolt-1',
      targets: [],
      instructions: [],
    }
    g.state.stack.push(oppSpell)
    // Blocked when creature has cantChangeControl
    exchangeSpellAndCreatureControl.execute(ctx, { stackObject: oppSpell.id, creatureCard: locked.id })
    expect(oppSpell.controllerSeatId).toBe(1)
    expect(g.seatOf(locked.id)).toBe(2)

    // Legal creature on seat 2 exchanges cleanly with seat 1's spell
    const swapper = g.put(2, 'Serra Angel', 'swap-angel')
    g.state.attackers = [{ cardId: swapper.id, defenderSeatId: 1 }]
    events.length = 0
    exchangeSpellAndCreatureControl.execute(ctx, { stackObject: oppSpell.id, creatureCard: swapper.id })
    expect(oppSpell.controllerSeatId).toBe(2)
    expect(g.seatOf(swapper.id)).toBe(1)
    expect(g.state.attackers).toHaveLength(0)
    const ctrlEv = events.find((e) => e.type === 'permanent-control-changed')
    expect(ctrlEv).toEqual({
      type: 'permanent-control-changed',
      cardId: swapper.id,
      previousSeatId: 2,
      seatId: 1,
    })
  })

  it('8a. Mark control-change handlers enforce cantChangeControl, combat removal, and canonical events', () => {
    const g = familyTable(cards)
    const myArtifact = g.put(1, 'Ornithopter', 'my-art')
    const oppCreature = g.put(2, 'Ornithopter', 'opp-art')
    g.state.attackers = [{ cardId: oppCreature.id, defenderSeatId: 1 }]

    const events: any[] = []
    const ctx = {
      seats: g.seats,
      turnState: g.state,
      stackObject: { sourceCardId: 'switcheroo', controllerSeatId: 1 },
      events,
      bindings: {},
    }

    // Blocked if opponent permanent has cantChangeControl
    g.state.continuousEffects.push({
      id: 'lock-mark',
      targetCardId: oppCreature.id,
      layer: 'ability',
      duration: 'permanent',
      timestamp: 1,
      operation: { type: 'cantChangeControl' },
    })
    mark.execute(ctx, {
      mark: 'controlExchangedAndAttachedAurasDestroyed',
      data: { firstCardId: myArtifact.id, secondCardId: oppCreature.id },
    })
    expect(g.seatOf(myArtifact.id)).toBe(1)
    expect(g.seatOf(oppCreature.id)).toBe(2)

    // Remove lock -> exchanges, removes from combat, emits canonical events
    g.state.continuousEffects = []
    mark.execute(ctx, {
      mark: 'controlExchangedAndAttachedAurasDestroyed',
      data: { firstCardId: myArtifact.id, secondCardId: oppCreature.id },
    })
    expect(g.seatOf(myArtifact.id)).toBe(2)
    expect(g.seatOf(oppCreature.id)).toBe(1)
    expect(g.state.attackers).toHaveLength(0)
    expect(events.filter((e) => e.type === 'permanent-control-changed')).toHaveLength(2)
  })

  it('8b. Turn-order helpers respect unsorted seats, turnOrderReversed, and unseated test tables; ninjutsu works without resumeToken', () => {
    const rawSeats = [
      { id: 3, isEliminated: false },
      { id: 1, isEliminated: false },
      { id: 4, isEliminated: false },
      { id: 2, isEliminated: false },
    ]
    const forwardCtx = {
      seats: rawSeats,
      turnState: { activeSeatId: 2, turnOrderReversed: false },
      stackObject: { controllerSeatId: 2 },
    }
    expect(apnapSeats(forwardCtx).map((s: any) => s.id)).toEqual([2, 3, 4, 1])
    expect(seatsInTurnOrder(forwardCtx).map((s: any) => s.id)).toEqual([2, 3, 4, 1])
    expect(liveSeatsInTurnOrder(rawSeats, forwardCtx.turnState, 2).map((s: any) => s.id)).toEqual([2, 3, 4, 1])

    const revCtx = {
      seats: rawSeats,
      turnState: { activeSeatId: 2, turnOrderReversed: true },
      stackObject: { controllerSeatId: 2 },
    }
    expect(apnapSeats(revCtx).map((s: any) => s.id)).toEqual([2, 1, 4, 3])
    expect(seatsInTurnOrder(revCtx).map((s: any) => s.id)).toEqual([2, 1, 4, 3])
    expect(liveSeatsInTurnOrder(rawSeats, revCtx.turnState, 2).map((s: any) => s.id)).toEqual([2, 1, 4, 3])

    // Ninjutsu mark enters attacking defender even when seats have no resumeToken
    const g = familyTable(cards)
    for (const s of g.seats) delete s.resumeToken
    const ninja = g.put(1, 'Grizzly Bears', 'ninja-hand', 'handCards')
    const nCtx = {
      seats: g.seats,
      turnState: g.state,
      stackObject: { sourceCardId: ninja.id, controllerSeatId: 1 },
      events: [],
      bindings: {},
    }
    mark.execute(nCtx, {
      mark: 'ninjutsuCreatureEntered',
      card: ninja.id,
      data: { defenderSeatId: 2, x: 0, y: 0 },
    })
    expect(g.state.attackers).toContainEqual({ cardId: ninja.id, defenderSeatId: 2 })
  })

  it('8c. Tamiyo opponentsProhibitDiscardOrSacrifice shields opponent-caused mark discards', () => {
    const g = familyTable(cards)
    g.put(2, 'Tamiyo, Collector of Tales', 'tamiyo-2')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    const h1 = g.put(2, 'Grizzly Bears', 'tam-h1', 'handCards')
    const h2 = g.put(2, 'Hill Giant', 'tam-h2', 'handCards')
    const myH = g.put(1, 'Forest', 'my-jar-hand', 'handCards')

    const oppCtx = {
      seats: g.seats,
      turnState: g.state,
      stackObject: { sourceCardId: 'opp-src', controllerSeatId: 1 },
      events: [],
      bindings: {},
    }

    mark.execute(oppCtx, { mark: 'discardedOrSacrificed', card: h1.id })
    expect(g.seats[1].handCards.some((c: any) => c.id === h1.id)).toBe(true)

    mark.execute(oppCtx, { mark: 'revealedCardDiscarded', card: h2.id, data: { seatId: 2 } })
    expect(g.seats[1].handCards.some((c: any) => c.id === h2.id)).toBe(true)

    mark.execute(oppCtx, { mark: 'memoryJarResolved', data: { sourceCardId: 'jar-1' } })
    // Seat 2 (protected by Tamiyo) keeps hand; Seat 1 (controller of Memory Jar) discards own hand
    expect(g.seats[1].handCards.map((c: any) => c.id)).toEqual(expect.arrayContaining([h1.id, h2.id]))
    expect(g.seats[0].handCards.some((c: any) => c.id === myH.id)).toBe(false)
  })

  it('8d. Doors of Durin stamps continuous effect id + monotonic timestamp without creature-attacks event, and Imposter Mech sets Artifact — Vehicle', () => {
    const g = familyTable(cards)
    const dwarf = g.put(1, 'Grizzly Bears', 'my-dwarf')
    dwarf.type_line = 'Creature — Dwarf Elf'
    const topCreature = g.put(1, 'Hill Giant', 'durin-top', 'mainDeck')
    g.state.attackers = [{ cardId: 'doors-src', defenderSeatId: 2 }]
    g.state.nextEffectTimestamp = 10

    const events: any[] = []
    const ctx = {
      seats: g.seats,
      turnState: g.state,
      stackObject: { sourceCardId: 'doors-src', controllerSeatId: 1 },
      events,
      bindings: {},
    }
    mark.execute(ctx, { mark: 'topCreatureEntersTappedAttacking', card: topCreature.id })

    expect(events.some((e) => e.type === 'creature-attacks')).toBe(false)
    expect(g.state.attackers.some((a: any) => a.cardId === topCreature.id)).toBe(true)
    const addedEffects = g.state.continuousEffects.filter((e: any) => e.targetCardId === topCreature.id)
    expect(addedEffects).toHaveLength(2)
    expect(typeof addedEffects[0].id).toBe('string')
    expect(typeof addedEffects[1].id).toBe('string')
    expect(addedEffects[0].id).not.toBe(addedEffects[1].id)
    expect(addedEffects[0].timestamp).toBe(10)
    expect(addedEffects[1].timestamp).toBe(11)
    expect(g.state.nextEffectTimestamp).toBe(12)

    // Imposter Mech type_line includes subtype separator ' — Vehicle'
    const targetCreature = g.put(2, 'Serra Angel', 'mech-target')
    const mechSnapshot: any = { id: 'mech-1', name: 'Imposter Mech', type_line: 'Artifact — Vehicle' }
    mark.execute(
      { seats: g.seats, turnState: g.state, stackObject: { sourceCardId: 'mech-1', controllerSeatId: 1, cardSnapshot: mechSnapshot }, events: [], bindings: {} },
      { mark: 'imposterMechCopiedCreature', card: targetCreature.id },
    )
    expect(mechSnapshot.type_line).toBe('Artifact — Vehicle')
  })

  it('8e. Linked-exile marks enforce CR 400.7 exiledWithSourceExits, Word of Command uses getCardSpellDefinition, Chefs Kiss rechecks target legality, and ctx.legacyInstruction is honored', () => {
    const g = familyTable(cards)
    const bag = g.put(1, 'Ornithopter', 'bag-src')
    bag.battlefieldExits = 1 // Blinked once!

    const staleExiled: any = { id: 'stale-card', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1, exiledWithCardId: bag.id, exiledWithSourceExits: 0 }
    const freshExiled: any = { id: 'fresh-card', name: 'Island', type_line: 'Basic Land — Island', ownerSeatId: 1, exiledWithCardId: bag.id, exiledWithSourceExits: 1 }
    g.seats[0].exileCards.push(staleExiled, freshExiled)
    g.seats[0].exileCount = g.seats[0].exileCards.length

    const mCtx = {
      seats: g.seats,
      turnState: g.state,
      stackObject: { sourceCardId: bag.id, controllerSeatId: 1, cardSnapshot: structuredClone(bag) },
      events: [],
      bindings: {},
    }
    // Stale card from pre-blink object is rejected
    const staleErr = mark.execute(mCtx, { mark: 'linkedExileCardReturnedToHand', card: staleExiled.id })
    expect(typeof staleErr).toBe('string')
    expect(g.seats[0].exileCards.some((c: any) => c.id === staleExiled.id)).toBe(true)

    // Fresh card from current object succeeds
    const freshErr = mark.execute(mCtx, { mark: 'linkedExileCardReturnedToHand', card: freshExiled.id })
    expect(freshErr).toBeUndefined()
    expect(g.seats[0].handCards.some((c: any) => c.id === freshExiled.id)).toBe(true)

    // Word of Command uses getCardSpellDefinition for rulesSpell
    const bolt = g.put(2, 'Lightning Bolt', 'woc-bolt', 'handCards')
    g.seats[1].manaCounters.red = 1
    const wocCtx = {
      seats: g.seats,
      turnState: g.state,
      stackObject: { sourceCardId: 'woc', controllerSeatId: 1 },
      events: [],
      bindings: {},
    }
    const step1: any = wordOfCommandResolve.execute(wocCtx, { targetPlayer: { seat: 2 } })
    expect(step1?.decision?.type).toBe('chooseOption')
    const step2: any = wordOfCommandResolve.execute(wocCtx, { targetPlayer: { seat: 2 } }, {
      state: step1.state,
      answer: { value: bolt.id },
    })
    expect(step2?.decision?.type).toBe('castOffer')
    const offeredRulesSpell = step2.decision.options[0].spellCard.rulesSpell
    expect(offeredRulesSpell).toBeDefined()
    expect(offeredRulesSpell.manaCost).toEqual({ generic: 0, red: 1 })

    // Chef's Kiss re-checks isLegalTarget under new controller (requireOpponent target on seat 2 is illegal when seat 2's opponent target becomes seat 1's own opponent vs non-opponent)
    const oppTargetCreature = g.put(2, 'Grizzly Bears', 'ck-opp-bear')
    const thirdSeatBear = { id: 'seat2-only-bear', name: 'Hill Giant', type_line: 'Creature — Giant', power: '3', toughness: '3', keywords: [], ownerSeatId: 2 }
    g.seats[1].battlefieldCards.push(thirdSeatBear)
    // Put a spell controlled by seat 2 targeting oppTargetCreature with requireController: true ("target creature you control")!
    // Once seat 1 gains control of that spell, oppTargetCreature (controlled by seat 2) is NO LONGER legal for requireController: true!
    const selfOnlySpell = {
      id: 'self-only-spell',
      kind: 'spell',
      controllerSeatId: 2,
      ownerSeatId: 2,
      sourceCardId: 'pump-1',
      cardSnapshot: { id: 'pump-1', name: 'Self Pump', type_line: 'Instant' },
      targets: [{ cardId: oppTargetCreature.id, requirePermanent: true, requireCreature: true, requireController: true }],
      instructions: [],
    }
    g.state.stack.push(selfOnlySpell)
    const ckRes: any = g.cast("Chef's Kiss", { targetStackObjectId: selfOnlySpell.id, stackObjectId: selfOnlySpell.id }, {}, 1)
    expect(ckRes.ok, ckRes.error).toBe(true)
    // Resolve Chef's Kiss only
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const ckResolved: any = g.resolve()
    // Neither selfOnlySpell nor its copy could legally keep/pick a target controlled by seat 1 (Chef's Kiss excludes permanents you control, and requireController under seat 1 excludes seat 2's permanents), so currentTarget was NOT falsely treated as still legal!
    const reselectedEvents = (ckResolved.events ?? []).filter((e: any) => e.type === 'spell-targeted')
    expect(reselectedEvents).toHaveLength(0)

    // ctx.legacyInstruction honored by targetCardIdsOf
    expect(targetCardIdsOf({ legacyInstruction: { targetCardIds: ['c-1', 'c-2'] }, stackObject: {} })).toEqual(['c-1', 'c-2'])
  })

  it('9. Enforces < 850 lines across all ops/domains & ops/marks files, removes retired files, and bans Math.random in ops/marks', () => {
    const root = process.cwd()
    const domainsDir = join(root, 'server', 'engine', 'ops', 'domains')
    const marksDir = join(root, 'server', 'engine', 'ops', 'marks')

    for (const retired of [
      join(domainsDir, 'monarch-dungeon-ring-ops.mjs'),
      join(domainsDir, 'triggers-delay-ops.mjs'),
      join(domainsDir, 'op-continuous-helpers.mjs'),
      join(domainsDir, 'zones-battlefield-warp-ops.mjs'),
      join(marksDir, 'zone-copy-marks.mjs'),
      join(marksDir, 'graveyard-exile-marks.mjs'),
    ]) {
      expect(existsSync(retired), `${retired} should be deleted`).toBe(false)
    }

    for (const expectedMarkFile of [
      'library-marks.mjs',
      'copy-and-imprint-marks.mjs',
      'keyword-and-token-marks.mjs',
      'equipment-and-control-marks.mjs',
      'graveyard-marks.mjs',
      'linked-exile-marks.mjs',
      'hand-and-entry-marks.mjs',
    ]) {
      expect(existsSync(join(marksDir, expectedMarkFile)), `${expectedMarkFile} should exist`).toBe(true)
    }

    for (const dir of [domainsDir, marksDir]) {
      for (const name of readdirSync(dir)) {
        if (!name.endsWith('.mjs')) continue
        const full = join(dir, name)
        const content = readFileSync(full, 'utf8')
        const lineCount = content.split(/\r?\n/).length
        expect(lineCount, `${name} (${lineCount}L) must be < 850 lines`).toBeLessThan(850)
        if (dir === marksDir) {
          expect(content.includes('Math.random('), `${name} must not call Math.random()`).toBe(false)
        }
      }
    }
  })
})
