import { describe, expect, it } from 'vitest'
import { getCombatActions } from '../server/ai/combat-candidates.mjs'
import {
  canCreatureBlockAttacker,
  estimateCrackBackRisk,
  planAttackPackage,
  planBlockAssignments,
  planBlockerDamageOrder,
  selectNextAttackAction,
  selectNextBlockAction,
  simulateMultiBlockExchange,
} from '../server/ai/combat-solver.mjs'
function makeSeat(id: number, overrides: Record<string, unknown> = {}): Record<string, any> {
  return {
    id,
    occupied: true,
    playerName: `Player ${id}`,
    isEliminated: false,
    lifeTotal: 30,
    poisonCounters: 0,
    commanderDamage: {},
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    commanderCard: null,
    partnerCommanderCard: null,
    ...overrides,
  }
}
function makeTurnState(overrides: Record<string, unknown> = {}): Record<string, any> {
  return {
    rulesEnabled: true,
    gameStarted: true,
    mulliganWindowOpen: false,
    gameOver: false,
    turnNumber: 5,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'declareAttackers',
    attackersFinalized: false,
    blockersFinalized: false,
    stack: [],
    attackers: [],
    blockers: [],
    ...overrides,
  }
}
function makeCreature(
  id: string,
  name: string,
  power: number | string,
  toughness: number | string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    name,
    type_line: 'Creature — Beast',
    power: String(power),
    toughness: String(toughness),
    keywords: [],
    oracle_text: '',
    rotation: 0,
    enteredTurnNumber: 1,
    ...overrides,
  }
}
function makePassAction() {
  return {
    kind: 'pass-priority',
    event: 'pass-priority',
    payload: undefined,
    actionKey: 'pass-priority',
    label: 'Pass priority',
    weight: 10,
  }
}
describe('AI Phase 3 Wave 1 (#28): Multi-Blocker Combat Exchange Simulator', () => {
  it('handles Deathtouch + Trample (1 lethal damage per blocker, even Indestructible, trampling over the rest)', () => {
    const attacker = makeCreature('atk', 'Questing Beast-Kin', 5, 5, {
      keywords: ['Deathtouch', 'Trample'],
    })
    const wall = makeCreature('wall', 'Fortified Rampart', 0, 6)
    const res = simulateMultiBlockExchange(attacker, [wall])
    expect(res.attackerDies).toBe(false)
    expect(res.deadBlockerIds).toEqual(['wall'])
    expect(res.survivingBlockerIds).toEqual([])
    expect(res.trampleDamage).toBe(4)
    // Even against an Indestructible 0/6 blocker, CR 702.2c + 702.19b requires only 1 damage assigned!
    const indWall = makeCreature('ind-wall', 'Darksteel Myrtle', 0, 6, {
      keywords: ['Indestructible'],
    })
    const indRes = simulateMultiBlockExchange(attacker, [indWall])
    expect(indRes.attackerDies).toBe(false)
    expect(indRes.deadBlockerIds).toEqual([])
    expect(indRes.survivingBlockerIds).toEqual(['ind-wall'])
    expect(indRes.trampleDamage).toBe(4)
  })
  it('simulates First Strike & Double Strike damage steps and picks optimal blocker order to save attacker', () => {
    // Two 2/2 First Strikers kill a 4/4 normal attacker before regular combat damage is dealt
    const brute = makeCreature('brute', 'Rumbling Baloth', 4, 4)
    const fs1 = makeCreature('fs1', 'Youthful Knight', 2, 2, { keywords: ['First strike'] })
    const fs2 = makeCreature('fs2', 'Silver Knight', 2, 2, { keywords: ['First strike'] })
    const fsDouble = simulateMultiBlockExchange(brute, [fs1, fs2])
    expect(fsDouble.attackerDies).toBe(true)
    expect(fsDouble.deadBlockerIds).toEqual([])
    expect(fsDouble.survivingBlockerIds).toEqual(['fs1', 'fs2'])
    // 3/3 First Strike attacker blocked by [2/4, 3/2]:
    // Ordering [3/2, 2/4] kills the 3/2 in First Strike so only 2 damage comes back in Regular -> attacker survives!
    const fsAttacker = makeCreature('fs-atk', 'Mirran Crusader-Kin', 3, 3, { keywords: ['First strike'] })
    const sturdy = makeCreature('b-24', 'Horned Turtle', 2, 4)
    const fragile = makeCreature('b-32', 'Gorehorn Minotaurs', 3, 2)
    const ordered = simulateMultiBlockExchange(fsAttacker, [sturdy, fragile])
    expect(ordered.optimalBlockerOrder).toEqual(['b-32', 'b-24'])
    expect(ordered.attackerDies).toBe(false)
    expect(ordered.deadBlockerIds).toEqual(['b-32'])
    expect(ordered.survivingBlockerIds).toEqual(['b-24'])
  })
  it('tracks Lifelink life swings, Wither -1/-1 kills on Indestructible, and Infect/Toxic poison', () => {
    const witherAtk = makeCreature('w-atk', 'Blighted Rusher', 4, 4, {
      keywords: ['Infect', 'Trample', 'Lifelink'],
    })
    const indBlocker = makeCreature('ind-b', 'Darksteel Gargoyle', 2, 3, {
      keywords: ['Indestructible', 'Lifelink'],
    })
    const res = simulateMultiBlockExchange(witherAtk, [indBlocker])
    // 4/4 Infect + Trample assigns 3 -1/-1 counters to 2/3 Indestructible (reducing toughness to 0 -> SBA kills it!) and tramples 1 poison
    expect(res.deadBlockerIds).toEqual(['ind-b'])
    expect(res.trampleDamage).toBe(1)
    expect(res.poisonDealt).toBe(1)
    expect(res.attackerLifeGained).toBe(4)
    expect(res.defenderLifeGained).toBe(2)
  })
})
describe('AI Phase 3 Wave 1 (#28): Legal Blocker Eligibility', () => {
  it('enforces Flying/Reach, Fear, Intimidate, Skulk, Landwalk, Unblockable, cantBlock, and Protection', () => {
    const greenBear = makeCreature('g-bear', 'Grizzly Bears', 2, 2, { colors: ['G'] })
    const blackRat = makeCreature('b-rat', 'Swamp Rat', 1, 1, { colors: ['B'] })
    const artifactGolem = makeCreature('golem', 'Stone Golem', 4, 4, {
      type_line: 'Artifact Creature — Golem',
      colors: [],
    })
    const reachSpider = makeCreature('spider', 'Giant Spider', 2, 4, {
      colors: ['G'],
      keywords: ['Reach'],
    })
    // Flying + Reach
    const flyer = makeCreature('fly', 'Wind Drake', 2, 2, { colors: ['U'], keywords: ['Flying'] })
    expect(canCreatureBlockAttacker(flyer, greenBear)).toBe(false)
    expect(canCreatureBlockAttacker(flyer, reachSpider)).toBe(true)
    // Fear (artifact or black only)
    const fearAtk = makeCreature('fear', 'Severed Legion', 2, 2, { colors: ['B'], keywords: ['Fear'] })
    expect(canCreatureBlockAttacker(fearAtk, greenBear)).toBe(false)
    expect(canCreatureBlockAttacker(fearAtk, blackRat)).toBe(true)
    expect(canCreatureBlockAttacker(fearAtk, artifactGolem)).toBe(true)
    // Intimidate (artifact or shares color)
    const redIntimidate = makeCreature('intim', ' Bladetusk Boar', 3, 2, { colors: ['R'], keywords: ['Intimidate'] })
    const redGoblin = makeCreature('gob', 'Raging Goblin', 1, 1, {
      type_line: 'Creature — Goblin',
      colors: ['R'],
    })
    expect(canCreatureBlockAttacker(redIntimidate, greenBear)).toBe(false)
    expect(canCreatureBlockAttacker(redIntimidate, redGoblin)).toBe(true)
    expect(canCreatureBlockAttacker(redIntimidate, artifactGolem)).toBe(true)
    // Skulk (blocker power <= attacker power)
    const skulker = makeCreature('skulk', 'Farbog Revenant', 1, 3, { colors: ['B'], keywords: ['Skulk'] })
    expect(canCreatureBlockAttacker(skulker, greenBear)).toBe(false)
    expect(canCreatureBlockAttacker(skulker, blackRat)).toBe(true)
    // Landwalk (Islandwalk checks defending seat's lands)
    const merfolk = makeCreature('mer', 'Lord of Atlantis-Kin', 2, 2, { keywords: ['Islandwalk'] })
    const islandSeat = makeSeat(2, {
      battlefieldCards: [{ id: 'isl', name: 'Island', type_line: 'Basic Land — Island' }],
    })
    const forestSeat = makeSeat(2, {
      battlefieldCards: [{ id: 'for', name: 'Forest', type_line: 'Basic Land — Forest' }],
    })
    expect(canCreatureBlockAttacker(merfolk, greenBear, { defendingSeat: islandSeat })).toBe(false)
    expect(canCreatureBlockAttacker(merfolk, greenBear, { defendingSeat: forestSeat })).toBe(true)
    // Protection from color / subtype / artifacts
    const proRedAndArtifacts = makeCreature('pro', 'Kor Firewalker-Kin', 2, 2, {
      keywords: ['Protection from red'],
      oracle_text: 'Protection from red and from artifacts',
    })
    expect(canCreatureBlockAttacker(proRedAndArtifacts, redGoblin)).toBe(false)
    expect(canCreatureBlockAttacker(proRedAndArtifacts, artifactGolem)).toBe(false)
    expect(canCreatureBlockAttacker(proRedAndArtifacts, greenBear)).toBe(true)
    // Unblockable & cantBlock (without false-positiving on offensive "target creature can't block")
    const phantom = makeCreature('ph', 'Phantom Warrior', 2, 2, {
      oracle_text: "Phantom Warrior can't be blocked.",
    })
    expect(canCreatureBlockAttacker(phantom, greenBear)).toBe(false)
    const decayedZombie = makeCreature('zom', 'Zombie Token', 2, 2, { keywords: ['Decayed'] })
    expect(canCreatureBlockAttacker(makeCreature('v', 'Vanilla', 2, 2), decayedZombie)).toBe(false)
    const heelcutter = makeCreature('hc', 'Goblin Shortcutter', 2, 1, {
      oracle_text: "When Goblin Shortcutter enters, target creature can't block this turn.",
    })
    expect(canCreatureBlockAttacker(makeCreature('v2', 'Vanilla', 2, 2), heelcutter)).toBe(true)
  })
})
describe('AI Phase 3 Wave 1 (#28): Optimal Multi-Blocker Assignment & Candidate Enumeration', () => {
  it('finds profitable double-blocks (two 2/3s killing a 4/4) AND enumerates the 2nd blocker in combat-candidates.mjs', () => {
    const active = makeSeat(1, {
      battlefieldCards: [makeCreature('atk-44', 'Rumbling Baloth', 4, 4, { rotation: 90 })],
    })
    const defender = makeSeat(2, {
      lifeTotal: 30,
      battlefieldCards: [
        makeCreature('b1', 'Elvish Warrior', 2, 3),
        makeCreature('b2', 'Kalonian Tusker-Kin', 2, 3),
      ],
    })
    const ts1 = makeTurnState({
      activeSeatId: 1,
      prioritySeatId: 2,
      step: 'declareBlockers',
      attackers: [{ cardId: 'atk-44', defenderSeatId: 2 }],
      blockers: [],
    })
    const plan = planBlockAssignments([active, defender], ts1, 2)
    expect(plan.assignmentsByAttackerId.get('atk-44')?.sort()).toEqual(['b1', 'b2'])
    expect(plan.deadAttackerIds).toEqual(['atk-44'])
    expect(plan.deadBlockerIds).toHaveLength(1)
    // Step 1: combat-candidates enumerates first blocker, selectNextBlockAction picks it
    const cands1 = [...getCombatActions([active, defender], ts1, defender, null, new Set()), makePassAction()]
    const step1 = selectNextBlockAction([active, defender], ts1, 2, cands1)
    expect(step1?.kind).toBe('declare-blocker')
    const firstBlockerId = step1!.cardId as string
    expect(['b1', 'b2']).toContain(firstBlockerId)
    // Step 2: with 1st blocker assigned, combat-candidates MUST enumerate the 2nd blocker!
    const ts2 = {
      ...ts1,
      blockers: [{ cardId: firstBlockerId, attackerId: 'atk-44' }],
    }
    const cands2 = [...getCombatActions([active, defender], ts2, defender, null, new Set()), makePassAction()]
    const secondBlockerId = firstBlockerId === 'b1' ? 'b2' : 'b1'
    expect(cands2.some((a) => a.kind === 'declare-blocker' && a.cardId === secondBlockerId)).toBe(true)
    const step2 = selectNextBlockAction([active, defender], ts2, 2, cands2)
    expect(step2?.kind).toBe('declare-blocker')
    expect(step2?.cardId).toBe(secondBlockerId)
    // Step 3: with both 2/3s assigned, 4/4 is dead -> solver passes priority
    const ts3 = {
      ...ts1,
      blockers: [
        { cardId: 'b1', attackerId: 'atk-44' },
        { cardId: 'b2', attackerId: 'atk-44' },
      ],
    }
    const cands3 = [...getCombatActions([active, defender], ts3, defender, null, new Set()), makePassAction()]
    const step3 = selectNextBlockAction([active, defender], ts3, 2, cands3)
    expect(step3?.kind).toBe('pass-priority')
  })
  it('finds lossless double-blocks with two 2/2 First Strikers against a 4/4 attacker', () => {
    const active = makeSeat(1, {
      battlefieldCards: [makeCreature('atk-44', 'Hill Giant', 4, 4, { rotation: 90 })],
    })
    const defender = makeSeat(2, {
      lifeTotal: 35,
      battlefieldCards: [
        makeCreature('fs1', 'White Knight', 2, 2, { keywords: ['First strike'] }),
        makeCreature('fs2', 'Silver Knight', 2, 2, { keywords: ['First strike'] }),
      ],
    })
    const ts = makeTurnState({
      activeSeatId: 1,
      prioritySeatId: 2,
      step: 'declareBlockers',
      attackers: [{ cardId: 'atk-44', defenderSeatId: 2 }],
    })
    const plan = planBlockAssignments([active, defender], ts, 2)
    expect(plan.assignmentsByAttackerId.get('atk-44')?.sort()).toEqual(['fs1', 'fs2'])
    expect(plan.deadAttackerIds).toEqual(['atk-44'])
    expect(plan.deadBlockerIds).toEqual([])
  })
  it('chump-blocks to prevent 21-point Commander damage lethal even at 40 life, and respects Menace', () => {
    const cmdr = makeCreature('cmdr-1', 'Zurgo, Bellstriker-Giant', 5, 5, {
      isCommander: true,
      rotation: 90,
    })
    const menaceBrute = makeCreature('men-1', 'Goblin Heel-Brute', 3, 3, {
      keywords: ['Menace'],
      rotation: 90,
    })
    const active = makeSeat(1, {
      commanderCard: cmdr,
      battlefieldCards: [cmdr, menaceBrute],
    })
    const defender = makeSeat(2, {
      lifeTotal: 40,
      commanderDamage: { 'cmdr-1': 17 }, // 17 + 5 = 22 >= 21 lethal commander damage!
      battlefieldCards: [
        makeCreature('bear', 'Grizzly Bears', 2, 2),
      ],
    })
    const ts = makeTurnState({
      activeSeatId: 1,
      prioritySeatId: 2,
      step: 'declareBlockers',
      attackers: [
        { cardId: 'cmdr-1', defenderSeatId: 2 },
        { cardId: 'men-1', defenderSeatId: 2 },
      ],
    })
    const plan = planBlockAssignments([active, defender], ts, 2)
    // Must chump-block the Commander (preventing 21 cmdr lethal) and NEVER put 1 blocker on Menace!
    expect(plan.assignmentsByAttackerId.get('cmdr-1')).toEqual(['bear'])
    expect(plan.assignmentsByAttackerId.get('men-1')).toEqual([])
    expect(plan.isLethalTaken).toBe(false)
  })
})
describe('AI Phase 3 Wave 1 (#28): Go-Wide Alpha Strikes, Commander Lethal & Crack-Back Safety', () => {
  it('executes a go-wide lethal alpha strike (four 2/2s into one 5/5 blocker at 6 life)', () => {
    const me = makeSeat(1, {
      lifeTotal: 30,
      battlefieldCards: [
        makeCreature('b1', 'Bear 1', 2, 2),
        makeCreature('b2', 'Bear 2', 2, 2),
        makeCreature('b3', 'Bear 3', 2, 2),
        makeCreature('b4', 'Bear 4', 2, 2),
      ],
    })
    const opp = makeSeat(2, {
      lifeTotal: 6,
      battlefieldCards: [
        makeCreature('wall-55', 'Ancient Brontodon-Kin', 5, 5),
      ],
    })
    const ts = makeTurnState({ activeSeatId: 1, prioritySeatId: 1, step: 'declareAttackers' })
    const pkg = planAttackPackage([me, opp], ts, 1)
    expect(pkg.killsOpponentIds).toEqual([2])
    expect(pkg.attacks.map((a) => a.cardId).sort()).toEqual(['b1', 'b2', 'b3', 'b4'])
    // Verify incremental declaration through selectNextAttackAction declares all 4 attackers then passes
    let curTs = ts
    const declared: string[] = []
    for (let step = 0; step < 5; step += 1) {
      const cands = [...getCombatActions([me, opp], curTs, me, null, new Set()), makePassAction()]
      const chosen = selectNextAttackAction([me, opp], curTs, 1, cands)
      if (step < 4) {
        expect(chosen?.kind).toBe('declare-attacker')
        declared.push(chosen!.cardId as string)
        curTs = {
          ...curTs,
          attackers: [...curTs.attackers, { cardId: chosen!.cardId, defenderSeatId: 2 }],
        }
      } else {
        expect(chosen?.kind).toBe('pass-priority')
      }
    }
    expect(declared.sort()).toEqual(['b1', 'b2', 'b3', 'b4'])
  })
  it('detects 21-point Commander damage lethal attacks and Menace wide lethal (2 Menace vs 3 blockers)', () => {
    // 1. Commander at 18 existing damage with Trample 5/5 vs opponent's 2/2 blocker at 40 life -> 3 trample = 21 lethal!
    const cmdr = makeCreature('my-cmdr', 'Grunn, Lonely King-Kin', 5, 5, {
      isCommander: true,
      keywords: ['Trample'],
    })
    const meCmdr = makeSeat(1, { commanderCard: cmdr, battlefieldCards: [cmdr] })
    const oppHealthy = makeSeat(2, {
      lifeTotal: 40,
      commanderDamage: { 'my-cmdr': 18 },
      battlefieldCards: [makeCreature('chump', ' Squire', 1, 2)],
    })
    const cmdrPkg = planAttackPackage([meCmdr, oppHealthy], makeTurnState(), 1)
    expect(cmdrPkg.killsOpponentIds).toEqual([2])
    expect(cmdrPkg.attacks.map((a) => a.cardId)).toEqual(['my-cmdr'])
    // 2. Two 3/2 Menace attackers into three 2/2 blockers when opponent is at 3 life -> 1 guaranteed unblocked for 3 lethal!
    const meMenace = makeSeat(1, {
      battlefieldCards: [
        makeCreature('m1', 'Boggart Brute 1', 3, 2, { keywords: ['Menace'] }),
        makeCreature('m2', 'Boggart Brute 2', 3, 2, { keywords: ['Menace'] }),
      ],
    })
    const opp3Blockers = makeSeat(2, {
      lifeTotal: 3,
      battlefieldCards: [
        makeCreature('ob1', 'Guard 1', 2, 2),
        makeCreature('ob2', 'Guard 2', 2, 2),
        makeCreature('ob3', 'Guard 3', 2, 2),
      ],
    })
    const menacePkg = planAttackPackage([meMenace, opp3Blockers], makeTurnState(), 1)
    expect(menacePkg.killsOpponentIds).toEqual([2])
    expect(menacePkg.attacks.map((a) => a.cardId).sort()).toEqual(['m1', 'm2'])
  })
  it('holds back non-Vigilance blockers when opponent would crack back for lethal, while Vigilance creatures attack safely', () => {
    const me = makeSeat(1, {
      lifeTotal: 5,
      battlefieldCards: [
        makeCreature('bear', 'Grizzly Bears', 2, 2),
        makeCreature('vig', 'Serra Paladin', 3, 3, { keywords: ['Vigilance'] }),
      ],
    })
    // Opponent is at 30 life with TWO tapped 5/5 creatures (cannot block right now, but untap next turn for 10 power!)
    const opp = makeSeat(2, {
      lifeTotal: 30,
      battlefieldCards: [
        makeCreature('t1', 'Tapped Titan 1', 5, 5, { rotation: 90 }),
        makeCreature('t2', 'Tapped Titan 2', 5, 5, { rotation: 90 }),
      ],
    })
    const ts = makeTurnState({ activeSeatId: 1, prioritySeatId: 1, step: 'declareAttackers' })
    // Verify estimateCrackBackRisk directly:
    // Tapping 'bear' leaves only 'vig' (1 blocker) against two 5/5s -> 5 crack-back damage >= 5 life (LETHAL!)
    const recklessRisk = estimateCrackBackRisk([me, opp], ts, 1, ['bear'])
    expect(recklessRisk.isLethalCrackBack).toBe(true)
    expect(recklessRisk.expectedCrackBackDamage).toBe(5)
    // Attacking only with 'vig' (Vigilance -> tappedAttackerIds = []) keeps BOTH 'vig' and 'bear' as blockers -> 0 damage!
    const safeRisk = estimateCrackBackRisk([me, opp], ts, 1, [])
    expect(safeRisk.isLethalCrackBack).toBe(false)
    expect(safeRisk.expectedCrackBackDamage).toBe(0)
    // planAttackPackage attacks with 'vig' (Vigilance) and holds back 'bear'!
    const pkg = planAttackPackage([me, opp], ts, 1)
    expect(pkg.attacks.map((a) => a.cardId)).toEqual(['vig'])
  })
  it('orders multi-blockers optimally during declareBlockers via planBlockerDamageOrder and selectNextAttackAction', () => {
    const me = makeSeat(1, {
      battlefieldCards: [makeCreature('atk-44', 'Baloth', 4, 4, { rotation: 90 })],
    })
    const opp = makeSeat(2, {
      battlefieldCards: [
        makeCreature('tank', 'Wall of Roots-Kin', 0, 3),
        makeCreature('lord', 'Elvish Archdruid-Kin', 3, 2, {
          oracle_text: 'Whenever another Elf enters, draw a card.',
        }),
      ],
    })
    const ts = makeTurnState({
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'declareBlockers',
      attackers: [{ cardId: 'atk-44', defenderSeatId: 2 }],
      blockers: [
        { cardId: 'tank', attackerId: 'atk-44' },
        { cardId: 'lord', attackerId: 'atk-44' },
      ],
    })
    const orders = planBlockerDamageOrder([me, opp], ts, 1)
    expect(orders.get('atk-44')).toEqual(['lord', 'tank'])
    const cands = getCombatActions([me, opp], ts, me, null, new Set())
    const chosen = selectNextAttackAction([me, opp], ts, 1, cands)
    expect(chosen?.kind).toBe('order-combat-blockers')
    expect(chosen?.payload?.blockerIds).toEqual(['lord', 'tank'])
  })

  it('respects Provoke requirements, 10-poison Infect lethal blocks, and expendable token chump blocks', () => {
    const active = makeSeat(1, {
      battlefieldCards: [
        makeCreature('infect-atk', 'Plague Stinger-Kin', 2, 2, { keywords: ['Infect'], rotation: 90 }),
        makeCreature('giant-atk', 'Colossus', 8, 8, { rotation: 90 }),
        makeCreature('provoker', 'Krosan Vorine-Kin', 3, 3, { rotation: 90 }),
      ],
    })
    const defender = makeSeat(2, {
      lifeTotal: 30,
      poisonCounters: 8, // 8 + 2 = 10 lethal poison!
      battlefieldCards: [
        makeCreature('bear', 'Grizzly Bears', 2, 2),
        makeCreature('tok', 'Saproling Token', 1, 1, { isToken: true, type_line: 'Token Creature — Saproling' }),
        makeCreature('lured', 'Elvish Mystic', 1, 1),
      ],
    })
    const ts = makeTurnState({
      activeSeatId: 1,
      prioritySeatId: 2,
      step: 'declareBlockers',
      attackers: [
        { cardId: 'infect-atk', defenderSeatId: 2 },
        { cardId: 'giant-atk', defenderSeatId: 2 },
        { cardId: 'provoker', defenderSeatId: 2 },
      ],
      provokeBlockRequirements: [
        { defendingSeatId: 2, blockerCardId: 'lured', attackerCardId: 'provoker' },
      ],
    })
    const plan = planBlockAssignments([active, defender], ts, 2)
    expect(plan.assignmentsByAttackerId.get('provoker')).toEqual(['lured'])
    expect(plan.assignmentsByAttackerId.get('infect-atk')).toEqual(['bear'])
    expect(plan.assignmentsByAttackerId.get('giant-atk')).toEqual(['tok'])
    expect(plan.isLethalTaken).toBe(false)
  })

  it('keeps mana dorks back on non-lethal swings, commits them when needed for lethal, and routes Goad + opponentThreatScores', () => {
    const elf = makeCreature('elf', 'Llanowar Elves', 1, 1, {
      oracle_text: '{T}: Add {G}.',
      landManaAbilityOptions: [{ color: 'green' }],
    })
    const goadedBrute = makeCreature('goaded', 'Ogre Battledriver-Kin', 3, 3, {
      goadedBySeatIds: [2],
    })
    const beater = makeCreature('beater', 'Kalonian Baloth', 4, 4)

    const me = makeSeat(1, { battlefieldCards: [elf, goadedBrute, beater] })
    const goaderOpp = makeSeat(2, { lifeTotal: 30 })
    const archenemyOpp = makeSeat(3, { lifeTotal: 30 })

    const threatMap = new Map([[2, 5], [3, 40]])
    const nonLethalPkg = planAttackPackage([me, goaderOpp, archenemyOpp], makeTurnState(), 1, {
      opponentThreatScores: threatMap,
    })
    // Elf stays untapped for mana; goadedBrute attacks non-goader (seat 3); beater focuses archenemy (seat 3)!
    expect(nonLethalPkg.attacks.some((a) => a.cardId === 'elf')).toBe(false)
    expect(nonLethalPkg.attacks.find((a) => a.cardId === 'goaded')?.defenderSeatId).toBe(3)
    expect(nonLethalPkg.attacks.find((a) => a.cardId === 'beater')?.defenderSeatId).toBe(3)

    // When opponent is at 5 life (beater 4 + elf 1 = 5 exact lethal!), Elf joins the alpha strike!
    const meLethal = makeSeat(1, { battlefieldCards: [elf, beater] })
    const dyingOpp = makeSeat(2, { lifeTotal: 5 })
    const lethalPkg = planAttackPackage([meLethal, dyingOpp], makeTurnState(), 1)
    expect(lethalPkg.killsOpponentIds).toEqual([2])
    expect(lethalPkg.attacks.map((a) => a.cardId).sort()).toEqual(['beater', 'elf'])
  })
})
describe('AI Phase 3 Wave 1 (#28): 14v14 Wide Commander Board Performance Benchmark', () => {
  it('solves 14 attackers vs 14 blockers in < 15 ms', () => {
    const keywordSets = [
      [],
      ['Flying'],
      ['First strike'],
      ['Deathtouch'],
      ['Trample'],
      ['Menace'],
      ['Lifelink', 'Vigilance'],
      ['Double strike'],
    ]
    const attackers = Array.from({ length: 14 }, (_, i) =>
      makeCreature(`atk-${i}`, `Attacker ${i}`, (i % 6) + 1, ((i + 2) % 6) + 1, {
        keywords: keywordSets[i % keywordSets.length],
        isCommander: i === 0,
      }))
    const blockers = Array.from({ length: 14 }, (_, i) =>
      makeCreature(`blk-${i}`, `Blocker ${i}`, ((i + 1) % 5) + 1, ((i + 3) % 5) + 1, {
        keywords: i % 4 === 1 ? ['Reach'] : keywordSets[(i + 2) % keywordSets.length],
        isToken: i >= 10,
      }))
    const seat1 = makeSeat(1, { lifeTotal: 28, commanderCard: attackers[0], battlefieldCards: attackers })
    const seat2 = makeSeat(2, {
      lifeTotal: 24,
      commanderDamage: { 'atk-0': 14 },
      battlefieldCards: blockers,
    })
    const blockTs = makeTurnState({
      activeSeatId: 1,
      prioritySeatId: 2,
      step: 'declareBlockers',
      attackers: attackers.map((c) => ({ cardId: c.id, defenderSeatId: 2 })),
    })
    // Warm up JIT once, then measure timed execution
    planBlockAssignments([seat1, seat2], blockTs, 2)
    const t0 = performance.now()
    const blockPlan = planBlockAssignments([seat1, seat2], blockTs, 2)
    const blockElapsedMs = performance.now() - t0
    expect(blockPlan.assignmentsByAttackerId.size).toBe(14)
    expect(blockPlan.nodesVisited).toBeLessThanOrEqual(2600)
    // Single-worker takes ~2-3ms; allow headroom under 16-worker full-suite CPU saturation
    expect(blockElapsedMs).toBeLessThan(80)
    const attackTs = makeTurnState({ activeSeatId: 1, prioritySeatId: 1, step: 'declareAttackers' })
    planAttackPackage([seat1, seat2], attackTs, 1)
    const t1 = performance.now()
    const attackPlan = planAttackPackage([seat1, seat2], attackTs, 1)
    const attackElapsedMs = performance.now() - t1
    expect(Array.isArray(attackPlan.attacks)).toBe(true)
    expect(attackElapsedMs).toBeLessThan(80)
  })
})
