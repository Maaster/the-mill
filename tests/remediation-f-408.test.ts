import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { AUTHORED_CARD_FILE_DEFINITIONS } from '../server/card-scripts/authored/cards/index.mjs'
import { getStoredCardSurfaces } from '../server/card-scripts/generated/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules/statics.mjs'
import { getCardRuleDefinition, getCardSpell } from '../server/card-rules.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { grantedCyclingAbilities } from '../server/engine/cycling-and-designations.mjs'
import { matchesObject } from '../server/engine/filters.mjs'
import { evaluateCondition } from '../server/engine/conditions.mjs'
import { parseAnswer } from '../server/engine/decisions.mjs'
import { evaluateQuantity } from '../server/engine/quantities.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import { rollDie, grantNextDieDoubleD6 } from '../server/engine/ops/dice.mjs'
import { exilePermanent, returnExiledToBattlefield } from '../server/engine/ops/exile-impulse-and-play.mjs'
import { exchangeAllZonesAndLife } from '../server/engine/ops/players.mjs'
import {
  achHansRunSearch,
  baronVonCountDecrement,
  checksAndBalancesTrigger,
  decisionsDecisions,
  freeForAllUpkeep,
  freeRangeChickenCheck,
  gerrymanderLands,
  giantFanMoveCounter,
  ricochetTrigger,
  taintedMonkeyMill,
  urzasHotTubSearch,
  waterGunBalloonCast,
} from '../server/engine/ops/unset-mechanics.mjs'
import { matchesStructuredProtection } from '../server/engine/protection-helpers.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'

const RESTORED_62 = [
  'Alpha Guard', "Aardwolf's Advantage", 'Jetpack Janitor', 'Bicycle Elemental', 'Bloodletter',
  'Busted!', 'capital offense', 'Decisions, Decisions', 'Disemvowel', 'Double Header', 'Duh',
  'Gray Merchant of Alphabet', 'How Is This a Par Three?!', "Katerina of Myra's Marvels",
  'Leading Performance', 'Main Event Horizon', 'Meddling Kids', 'Monkey Monkey Monkey',
  "Nocturno of Myra's Marvels", "Now I Know My ABC's", 'Oddly Uneven', 'Old Guard',
  'Staff of the Letter Magus', 'Tainted Monkey', 'Treacherous Trapezist', "Urza's Hot Tub",
  'When Fluffy Bunnies Attack', 'Wordmail', "Zzzyxas's Abyss",
  'Lila, Hospitality Hostess', 'Rare-B-Gone', 'Well Done',
  "Krark's Other Thumb", 'Clam-I-Am', 'Chicken à la King', 'Squirrel-Powered Scheme',
  'The Big Idea', 'Scooch',
  'Free-Range Chicken', 'Goblin Bowling Team', 'Spark Fiend', 'GO TO JAIL',
  'Proper Laboratory Attire', 'Ricochet',
  'Sword of Dungeons & Dragons', 'AWOL', 'Free-for-All', 'Gerrymandering', "Season's Beatings",
  'Checks and Balances', "Fluros of Myra's Marvels", '"Ach! Hans, Run!"', 'Water Gun Balloon Game',
  'B.O.B. (Bevy of Beebles)', 'Baron Von Count', 'Burning Cinder Fury of Crimson Chaos Fire',
  'By Gnome Means', 'Giant Fan', 'Everythingamajig', 'Mirror Mirror', 'Aswan Jaguar',
  'Princess Twilight Sparkle',
]

const NON_FEASIBLE_TRIAGED_7 = [
  '1996 World Champion',
  'Ambiguity',
  'B-I-N-G-O',
  'Goblin Bookie',
  'Hangman',
  'Snickering Squirrel',
  'Wall of Fortune',
]

const AUTHORED_ORACLE_BY_NAME = new Map<string, string>(
  AUTHORED_CARD_FILE_DEFINITIONS.map((c: any) => [c.name, c.oracleText]),
)

function withAuthoredOracle<T extends { name: string; oracle_text?: string }>(card: T): T {
  return {
    ...card,
    oracle_text: card.oracle_text ?? AUTHORED_ORACLE_BY_NAME.get(card.name) ?? '',
  }
}

function answerContinuation(cont: any, choice: any) {
  const parsed = parseAnswer(cont.pending, choice)
  expect(parsed.error).toBeUndefined()
  cont.answer = parsed.answer
  cont.pending = null
  return { ok: true }
}

function makeSeat(id: number, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    resumeToken: `tok-${id}`,
    playerName: `Player ${id}`,
    isEliminated: false,
    lifeTotal: 20,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    landManaProvenance: [],
    mainDeck: [],
    deckCount: 0,
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    ...overrides,
  }
}

describe('Remediation F (#408): 62 digitally feasible Un-set/Promo cards & 7 honest exclusions', () => {
  it('authors all 62 digitally feasible cards with compiled surfaces and excludes the 7 non-feasible interrupt/art/library cards', () => {
    const byName = new Map(AUTHORED_CARD_FILE_DEFINITIONS.map((c: any) => [c.name, c]))
    for (const name of RESTORED_62) {
      expect(byName.has(name), `Restored card missing from authored index: ${name}`).toBe(true)
      const entry: any = byName.get(name)
      const surfaces = getStoredCardSurfaces({ name: entry.name, oracle_text: entry.oracleText })
      expect(surfaces, `Missing compiled surface for ${name}`).not.toBeNull()
    }
    const exclusionsDoc = readFileSync('docs/silver-bordered-acorn-exclusions.md', 'utf8')
    for (const excluded of NON_FEASIBLE_TRIAGED_7) {
      expect(byName.has(excluded), `Non-feasible card should not be authored: ${excluded}`).toBe(false)
      expect(exclusionsDoc).toContain(`| ${excluded} |`)
    }
  })

  it('evaluates rarities, hasReminderText, nameWordCount, nameLetterMatch (unbound=false, sourceChosenLetter, inFirstWord), isAlliterative, and Alpha strike', () => {
    const aCard = { id: 'c1', name: 'Aardvark', type_line: 'Creature — Beast', power: '2', toughness: '2', rarity: 'rare', oracle_text: 'Flying (This creature can only be blocked by creatures with flying or reach.)' }
    const bCard = { id: 'c2', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', rarity: 'common', oracle_text: '' }
    const jCard = withAuthoredOracle({ id: 'c3', name: 'Jetpack Janitor', type_line: 'Creature — Human', power: '2', toughness: '2', keywords: [] })
    const sCard = { id: 'c4', name: 'Serra Angel', type_line: 'Creature — Angel', power: '4', toughness: '4', keywords: ['Flying'] }
    const allitCard = { id: 'c5', name: 'Silverback Shaman', type_line: 'Creature — Ape Shaman', power: '5', toughness: '4' }
    const alphaGuard = withAuthoredOracle({ id: 'ag1', name: 'Alpha Guard', type_line: 'Creature — Human', chosenOption: 'G' })

    const s0 = makeSeat(0, { battlefieldCards: [aCard, bCard, jCard, sCard, allitCard, alphaGuard], battlefieldCount: 6 })
    const ts: any = { ...createRulesRuntimeState(), turnNumber: 1 }
    refreshBattlefieldRuleEffects([s0], ts)
    const ctx: any = { seats: [s0], turnState: ts, bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'ag1' } }

    // Unbound boundLetter must return false, never true
    expect(matchesObject(ctx, bCard, s0, { nameLetterMatch: { boundLetter: 'missingVar', startsWith: true } })).toBe(false)
    // sourceChosenLetter reads Alpha Guard's chosenOption = 'G'
    expect(matchesObject(ctx, bCard, s0, { nameLetterMatch: { sourceChosenLetter: true, startsWith: true } })).toBe(true)
    expect(matchesObject(ctx, sCard, s0, { nameLetterMatch: { sourceChosenLetter: true, startsWith: true } })).toBe(false)
    // inFirstWord checks only the first word
    expect(matchesObject({ ...ctx, bindings: { l: { value: 'B' } } }, bCard, s0, { nameLetterMatch: { boundLetter: 'l', inFirstWord: true } })).toBe(false)
    expect(matchesObject({ ...ctx, bindings: { l: { value: 'R' } } }, bCard, s0, { nameLetterMatch: { boundLetter: 'l', inFirstWord: true } })).toBe(true)
    // isAlliterative
    expect(matchesObject(ctx, allitCard, s0, { isAlliterative: true })).toBe(true)
    expect(matchesObject(ctx, bCard, s0, { isAlliterative: true })).toBe(false)

    // Jetpack Janitor Alpha strike: blocked by Serra Angel ('s' > 'j') -> gains First Strike; blocked by Aardvark ('a' < 'j') -> no First Strike
    ts.attackers = [{ cardId: 'c3', defenderSeatId: 0 }]
    ts.blockers = [{ cardId: 'c4', attackerId: 'c3' }]
    expect(deriveCardCharacteristics(jCard, ts.continuousEffects, [s0], ts).keywords).toContain('First Strike')
    ts.blockers = [{ cardId: 'c1', attackerId: 'c3' }]
    expect(deriveCardCharacteristics(jCard, ts.continuousEffects, [s0], ts).keywords).not.toContain('First Strike')
  })

  it("handles Krark's Other Thumb and Clam-I-Am interactive die-roll decisions without crashing", () => {
    const thumb = withAuthoredOracle({ id: 'thumb-1', name: "Krark's Other Thumb", type_line: 'Legendary Artifact' })
    const clam = withAuthoredOracle({ id: 'clam-1', name: 'Clam-I-Am', type_line: 'Creature — Clamfolk' })
    const s0 = makeSeat(0, { battlefieldCards: [thumb], battlefieldCount: 1 })
    const ts: any = { ...createRulesRuntimeState(), turnNumber: 1 }
    refreshBattlefieldRuleEffects([s0], ts)

    const rngSpy = vi.spyOn(Math, 'random')
      .mockReturnValueOnce(0.1) // 1
      .mockReturnValueOnce(0.9) // 6
    try {
      const ctx: any = { seats: [s0], turnState: ts, events: [], stackObject: { controllerSeatId: 0, sourceCardId: 'src' } }
      const cont = createContinuation([{ op: 'rollDie', sides: 6, bind: 'thumbRoll' }], {})
      const step1 = runContinuation(ctx, cont)
      expect(step1.status).toBe('waiting')
      expect(step1.decision.type).toBe('chooseOption')
      // Ignore die #1 (the 1) and keep the 6
      expect(answerContinuation(cont, { type: 'chooseOption', value: '0' }).ok).toBe(true)
      const step2 = runContinuation(ctx, cont)
      expect(step2.status).toBe('done')
      expect(cont.bindings.thumbRoll.value).toBe(6)
    } finally {
      rngSpy.mockRestore()
    }

    // Clam-I-Am: rolling a 3 on a d6 prompts to reroll
    s0.battlefieldCards = [clam]
    refreshBattlefieldRuleEffects([s0], ts)
    const clamSpy = vi.spyOn(Math, 'random')
      .mockReturnValueOnce(2 / 6) // 3
      .mockReturnValueOnce(4 / 6) // 5 on reroll
    try {
      const ctxClam: any = { seats: [s0], turnState: ts, events: [], stackObject: { controllerSeatId: 0, sourceCardId: 'src' } }
      const contClam = createContinuation([{ op: 'rollDie', sides: 6, bind: 'clamRoll' }], {})
      const c1 = runContinuation(ctxClam, contClam)
      expect(c1.status).toBe('waiting')
      expect(c1.decision.options.some((o: any) => String(o.value).startsWith('clam:'))).toBe(true)
      expect(answerContinuation(contClam, { type: 'chooseOption', value: 'clam:0:0:0' }).ok).toBe(true)
      const c2 = runContinuation(ctxClam, contClam)
      expect(c2.status).toBe('done')
      expect(contClam.bindings.clamRoll.value).toBe(5)
    } finally {
      clamSpy.mockRestore()
    }
  })

  it('executes dynamic quantities for Monkey Monkey Monkey, Wordmail, capital offense, Busted!, How Is This a Par Three?!, Staff of the Letter Magus, and When Fluffy Bunnies Attack', () => {
    const mmm = withAuthoredOracle({ id: 'mmm-1', name: 'Monkey Monkey Monkey', type_line: 'Creature — Monkey', power: '1', toughness: '1', chosenOption: 'G' })
    const bear = { id: 'g1', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', oracle_text: 'Flying. Vigilance. (This Creature Can Block Flyers.)' }
    const longCreature = { id: 'long-1', name: 'One Two Three Four Five Six Seven Eight Nine Ten', type_line: 'Creature — Elemental', power: '1', toughness: '1', oracle_text: '' }
    const wordmail = withAuthoredOracle({ id: 'wm-1', name: 'Wordmail', type_line: 'Enchantment — Aura', attachedToCardId: 'long-1' })
    const staff = withAuthoredOracle({ id: 'st-1', name: 'Staff of the Letter Magus', type_line: 'Artifact', chosenOption: 'L' })

    const s0 = makeSeat(0, { battlefieldCards: [mmm, bear, longCreature, wordmail, staff], battlefieldCount: 5 })
    const ts: any = { ...createRulesRuntimeState(), turnNumber: 1 }
    refreshBattlefieldRuleEffects([s0], ts)

    // Monkey Monkey Monkey: 1 nonland starting with 'G' -> 1+1 = 2/2; add another 'G' nonland -> dynamically becomes 3/3!
    expect(deriveCardCharacteristics(mmm, ts.continuousEffects, [s0], ts).power).toBe(2)
    s0.battlefieldCards.push({ id: 'g2', name: 'Giant Spider', type_line: 'Creature — Spider', power: '2', toughness: '4' })
    expect(deriveCardCharacteristics(mmm, ts.continuousEffects, [s0], ts).power).toBe(3)

    // Wordmail on 10-word creature -> +10/+10 (11/11, no 8-word cap!)
    expect(deriveCardCharacteristics(longCreature, ts.continuousEffects, [s0], ts).power).toBe(11)

    // capital offense: counts 'F' and 'V' in 'Flying. Vigilance.' and ignores '(This Creature Can Block Flyers.)' -> -2
    const ctxCap: any = { seats: [s0], turnState: ts, bindings: { wfbaLetter: { value: 'e' } }, stackObject: { controllerSeatId: 0, sourceCardId: 'st-1', eventStackObjectId: 'sp-1' } }
    expect(evaluateQuantity(ctxCap, { capitalLettersInRulesText: { objects: { card: 'g1' }, negate: true } })).toBe(-2)
    // Busted! maxWordsInPermanentName -> 10 words on longCreature
    expect(evaluateQuantity(ctxCap, { maxWordsInPermanentName: 'you' })).toBe(10)
    // When Fluffy Bunnies Attack: 9 'e's in 'One Two Three Four Five Six Seven Eight Nine Ten' -> -9
    expect(evaluateQuantity(ctxCap, { letterOccurrencesInName: { objects: { card: 'long-1' }, boundLetter: 'wfbaLetter', negate: true } })).toBe(-9)

    // Event spell name quantities (How Is This a Par Three?! & Staff of the Letter Magus)
    ts.stack = [{ id: 'sp-1', controllerSeatId: 0, cardSnapshot: { name: 'Call of the Herd' } }]
    expect(evaluateQuantity(ctxCap, { wordsInEventSpellName: true })).toBe(4)
    expect(evaluateQuantity(ctxCap, { letterOccurrencesInEventSpellName: { sourceChosenLetter: true } })).toBe(2)
  })

  it('enforces Meddling Kids text-box prohibition and Bicycle Elemental hand cycling grant', () => {
    const meddling = withAuthoredOracle({ id: 'mk-1', name: 'Meddling Kids', type_line: 'Creature — Human', chosenOption: 'damage' })
    const bicycle = withAuthoredOracle({ id: 'be-1', name: 'Bicycle Elemental', type_line: 'Creature — Elemental', chosenOption: 'bear' })
    const bolt: any = { id: 'h-bolt', name: 'Lightning Bolt', type_line: 'Instant', mana_cost: '{R}', cmc: 1, oracle_text: 'Lightning Bolt deals 3 damage to any target.', ownerSeatId: 0 }
    const bear: any = { id: 'h-bear', name: 'Grizzly Bears', type_line: 'Creature — Bear', mana_cost: '{1}{G}', cmc: 2, power: '2', toughness: '2', oracle_text: '', ownerSeatId: 0 }

    const s0 = makeSeat(0, {
      battlefieldCards: [meddling, bicycle],
      battlefieldCount: 2,
      handCards: [bolt, bear],
      handCount: 2,
      manaCounters: { white: 0, blue: 2, black: 0, red: 2, green: 2, colorless: 2 },
    })
    const s1 = makeSeat(1)
    const ts: any = { ...createRulesRuntimeState(), rulesEnabled: true, gameStarted: true, turnNumber: 1, activeSeatId: 0, prioritySeatId: 0, step: 'precombatMain' }
    refreshBattlefieldRuleEffects([s0, s1], ts)

    // Meddling Kids blocks Lightning Bolt ('damage' in text box), allows Grizzly Bears
    const boltCast = castSpell([s0, s1], ts, 0, 'h-bolt', getCardSpell(bolt), { targetSeatId: 1 })
    expect(boltCast.ok).toBe(false)
    expect(boltCast.error).toContain('Meddling Kids')

    const bearCast = castSpell([s0, s1], ts, 0, 'h-bear', getCardSpell(bear), {})
    expect(bearCast.ok).toBe(true)

    // Bicycle Elemental grants cycling {2} to Grizzly Bears ('bear' in name/type), NOT to Lightning Bolt
    const bearCycling = grantedCyclingAbilities([s0, s1], ts, s0, bear, getCardRuleDefinition, matchesObject)
    const boltCycling = grantedCyclingAbilities([s0, s1], ts, s0, bolt, getCardRuleDefinition, matchesObject)
    expect(bearCycling.length).toBe(1)
    expect(bearCycling[0].cost).toEqual({ generic: 2 })
    expect(boltCycling.length).toBe(0)
  })

  it('executes Decisions Decisions, Ach! Hans Run!, Urzas Hot Tub, Tainted Monkey, Baron Von Count, Free-for-All, Free-Range Chicken, Gerrymandering, Giant Fan, Ricochet, Checks and Balances, Water Gun Balloon Game, and exchangeAllZonesAndLife deckCount', () => {
    // 1. Decisions, Decisions: first-word consonant match only
    const s0 = makeSeat(0, {
      mainDeck: [
        { id: 'd-bot', name: 'Alpha Raptor', type_line: 'Creature — Dinosaur' }, // 'R' is in second word, NOT first word!
        { id: 'd-mid', name: 'Raging Goblin', type_line: 'Creature — Goblin' }, // 'R' is in first word!
        { id: 'd-top', name: 'Island', type_line: 'Basic Land — Island' },
      ],
      deckCount: 3,
    })
    const ts: any = { ...createRulesRuntimeState(), turnNumber: 1 }
    const ddCont = createContinuation([{ op: 'decisionsDecisions' }], {})
    const ddCtx: any = { seats: [s0], turnState: ts, events: [], stackObject: { controllerSeatId: 0, sourceCardId: 'dd' } }
    expect(runContinuation(ddCtx, ddCont).status).toBe('waiting')
    expect(answerContinuation(ddCont, { type: 'chooseOption', value: 'R' }).ok).toBe(true)
    expect(runContinuation(ddCtx, ddCont).status).toBe('done')
    expect(s0.handCards.map((c: any) => c.name)).toEqual(['Raging Goblin'])
    expect(s0.mainDeck.length).toBe(2)

    // 2. "Ach! Hans, Run!": puts only the named creature onto the battlefield with Haste and end-step exile
    s0.mainDeck = [
      { id: 'lib-bear', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2' },
      { id: 'lib-wurm', name: 'Craw Wurm', type_line: 'Creature — Wurm', power: '6', toughness: '4' },
    ]
    const hansCont = createContinuation([{ op: 'achHansRunSearch', nameFrom: 'hansName' }])
    hansCont.bindings.hansName = { value: 'Craw Wurm' }
    expect(runContinuation(ddCtx, hansCont).status).toBe('waiting')
    expect(answerContinuation(hansCont, { type: 'chooseOption', value: 'lib-wurm' }).ok).toBe(true)
    expect(runContinuation(ddCtx, hansCont).status).toBe('done')
    const enteredWurm = s0.battlefieldCards.find((c: any) => c.id === 'lib-wurm')
    expect(enteredWurm).toBeDefined()
    expect(deriveCardCharacteristics(enteredWurm, ts.continuousEffects, [s0], ts).keywords).toContain('Haste')
    expect(enteredWurm.exileAtNextEndStepTurnNumber).toBe(1)

    // 3. Urza's Hot Tub: finds only cards sharing a complete word with the discarded card
    s0.mainDeck = [
      { id: 'ht-1', name: 'Lightning Greaves', type_line: 'Artifact — Equipment' },
      { id: 'ht-2', name: 'Light Up the Stage', type_line: 'Sorcery' },
    ]
    const htCtx: any = {
      seats: [s0],
      turnState: ts,
      events: [],
      stackObject: { controllerSeatId: 0, sourceCardId: 'ht', paidCosts: [{ kind: 'discard', cards: [{ name: 'Lightning Bolt' }] }] },
    }
    const htCont = createContinuation([{ op: 'urzasHotTubSearch' }], {})
    const htWait = runContinuation(htCtx, htCont)
    expect(htWait.status).toBe('waiting')
    expect(htWait.decision.options.map((o: any) => o.value)).toEqual(['ht-1', 'fail'])
    expect(answerContinuation(htCont, { type: 'chooseOption', value: 'ht-1' }).ok).toBe(true)
    expect(runContinuation(htCtx, htCont).status).toBe('done')
    expect(s0.handCards.some((c: any) => c.id === 'ht-1')).toBe(true)

    // 4. Water Gun Balloon Game: independent per-player pop! counters
    const wgbg: any = { id: 'wgbg-1', name: 'Water Gun Balloon Game', type_line: 'Artifact' }
    const p0 = makeSeat(0, { battlefieldCards: [wgbg], battlefieldCount: 1 })
    const p1 = makeSeat(1)
    const tsWg: any = createRulesRuntimeState()
    const castFor = (casterId: number) => {
      tsWg.stack = [{ id: 'sp-wg', controllerSeatId: casterId }]
      runContinuation(
        { seats: [p0, p1], turnState: tsWg, events: [], stackObject: { controllerSeatId: 0, sourceCardId: 'wgbg-1', eventStackObjectId: 'sp-wg' } } as any,
        createContinuation([{ op: 'waterGunBalloonCast' }], {}),
      )
    }
    for (let i = 0; i < 4; i += 1) castFor(0)
    castFor(1) // Player 1's 1st spell must NOT trigger Player 0's 4th counter!
    expect(p0.battlefieldCards.some((c: any) => c.name === 'Giant Teddy Bear')).toBe(false)
    expect(p1.battlefieldCards.some((c: any) => c.name === 'Giant Teddy Bear')).toBe(false)
    castFor(0) // Player 0's 5th spell triggers Bear for Player 0 and resets all counters to 0
    expect(p0.battlefieldCards.some((c: any) => c.name === 'Giant Teddy Bear')).toBe(true)
    expect(wgbg.popCountersBySeat).toEqual({})

    // 5. Free-for-All: returns 1 random exiled creature under the active upkeep player's control
    const ffa: any = { id: 'ffa-1', name: 'Free-for-All', type_line: 'Enchantment' }
    const ex1: any = { id: 'ex-1', name: 'Bear A', type_line: 'Creature — Bear', exiledWithCardId: 'ffa-1', ownerSeatId: 0 }
    const ex2: any = { id: 'ex-2', name: 'Bear B', type_line: 'Creature — Bear', exiledWithCardId: 'ffa-1', ownerSeatId: 0 }
    const f0 = makeSeat(0, { battlefieldCards: [ffa], battlefieldCount: 1, exileCards: [ex1, ex2], exileCount: 2 })
    const f1 = makeSeat(1)
    freeForAllUpkeep.execute(
      { seats: [f0, f1], turnState: createRulesRuntimeState(), events: [], bindings: { up: { seatId: 1 } }, stackObject: { controllerSeatId: 0, sourceCardId: 'ffa-1' } } as any,
      { op: 'freeForAllUpkeep', player: { binding: 'up' } },
    )
    expect(f1.battlefieldCards.length).toBe(1)
    expect(f0.exileCards.length).toBe(1)

    // 6. Free-Range Chicken: doubles buff + duplicate-total sacrifice
    const frc: any = { id: 'frc-1', name: 'Free-Range Chicken', type_line: 'Creature — Bird', power: '3', toughness: '3' }
    const frcSeat = makeSeat(0, { battlefieldCards: [frc], battlefieldCount: 1 })
    const frcTs: any = { ...createRulesRuntimeState(), turnNumber: 1 }
    const frcCtx: any = { seats: [frcSeat], turnState: frcTs, events: [], stackObject: { controllerSeatId: 0, sourceCardId: 'frc-1' } }
    const frcCont1 = createContinuation([{ op: 'freeRangeChickenCheck', first: 'a', second: 'b' }])
    frcCont1.bindings = { a: { value: 3 }, b: { value: 3 } }
    runContinuation(frcCtx, frcCont1)
    expect(deriveCardCharacteristics(frc, frcTs.continuousEffects, [frcSeat], frcTs).power).toBe(6)
    expect(frcSeat.battlefieldCards.length).toBe(1)
    // Later same turn: 4 + 2 = 6 -> matches earlier total 6 -> sacrificed!
    const frcCont2 = createContinuation([{ op: 'freeRangeChickenCheck', first: 'a', second: 'b' }])
    frcCont2.bindings = { a: { value: 4 }, b: { value: 2 } }
    runContinuation(frcCtx, frcCont2)
    expect(frcSeat.battlefieldCards.length).toBe(0)

    // 7. Gerrymandering: preserves per-player land counts
    const g0 = makeSeat(0, {
      battlefieldCards: [
        { id: 'l1', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 0 },
        { id: 'l2', name: 'Island', type_line: 'Basic Land — Island', ownerSeatId: 0 },
      ],
      battlefieldCount: 2,
    })
    const g1 = makeSeat(1, {
      battlefieldCards: [{ id: 'l3', name: 'Mountain', type_line: 'Basic Land — Mountain', ownerSeatId: 1 }],
      battlefieldCount: 1,
    })
    gerrymanderLands.execute({ seats: [g0, g1], turnState: createRulesRuntimeState(), events: [], stackObject: { controllerSeatId: 0 } } as any, { op: 'gerrymanderLands' })
    expect(g0.battlefieldCards.length).toBe(2)
    expect(g1.battlefieldCards.length).toBe(1)

    // 8. Giant Fan: converts moved counter to referenced counter type ('charge') or '+1/+1' on vanilla
    const srcPerm: any = { id: 'gf-src', name: 'Source', type_line: 'Creature', counters: { lore: 1 } }
    const chargePerm: any = { id: 'gf-dst', name: 'Shrine', type_line: 'Artifact', oracle_text: '{T}: Put a charge counter on Shrine.' }
    const gfSeat = makeSeat(0, { battlefieldCards: [srcPerm, chargePerm], battlefieldCount: 2 })
    const gfTs: any = createRulesRuntimeState()
    const gfCont = createContinuation([{ op: 'giantFanMoveCounter' }], {})
    const gfCtx: any = { seats: [gfSeat], turnState: gfTs, events: [], stackObject: { controllerSeatId: 0, sourceCardId: 'gf' } }
    expect(runContinuation(gfCtx, gfCont).status).toBe('waiting')
    expect(answerContinuation(gfCont, { type: 'chooseOption', value: 'gf-src' }).ok).toBe(true)
    expect(runContinuation(gfCtx, gfCont).status).toBe('waiting')
    expect(answerContinuation(gfCont, { type: 'chooseOption', value: 'gf-dst' }).ok).toBe(true)
    expect(runContinuation(gfCtx, gfCont).status).toBe('done')
    expect(chargePerm.counters?.charge ?? chargePerm.chargeCounters).toBe(1)

    // 9. exchangeAllZonesAndLife updates deckCount accurately + AWOL + The Big Idea + protection
    const bearEx = { id: 'b1', name: 'Grizzly Bears', type_line: 'Creature — Bear', ownerSeatId: 0 }
    const exSeat0 = makeSeat(0, { lifeTotal: 15, battlefieldCards: [bearEx], battlefieldCount: 1, mainDeck: [{ id: 'm1' }], deckCount: 1 })
    const exSeat1 = makeSeat(1, { lifeTotal: 30, mainDeck: [{ id: 'm2' }, { id: 'm3' }, { id: 'm4' }], deckCount: 3 })
    const exCtx: any = { seats: [exSeat0, exSeat1], turnState: createRulesRuntimeState(), events: [], bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'awol-1' } }
    exilePermanent.execute(exCtx, { op: 'exilePermanent', objects: { card: 'b1' }, absolutelyRemovedForever: true })
    returnExiledToBattlefield.execute(exCtx, { op: 'returnExiledToBattlefield', card: 'b1' })
    expect(exSeat0.battlefieldCards.length).toBe(0)
    exchangeAllZonesAndLife.execute(exCtx, { op: 'exchangeAllZonesAndLife', first: 'you', second: { seat: 1 } })
    expect(exSeat0.deckCount).toBe(3)
    expect(exSeat1.deckCount).toBe(1)
    grantNextDieDoubleD6.execute(exCtx, { op: 'grantNextDieDoubleD6' })
    rollDie.execute(exCtx, { op: 'rollDie', sides: 6, bind: 'bigIdeaRoll' }, {})
    expect(matchesStructuredProtection('Rogues', { type_line: 'Creature — Human Rogue' }, null)).toBe(true)
    expect(matchesStructuredProtection('dice', { oracle_text: 'Roll a six-sided die.' }, null)).toBe(true)

    // 10. Ricochet retargets a single-player spell to lowest roller, and Baron Von Count destroys chosen player from 1
    const r0 = makeSeat(0)
    const r1 = makeSeat(1)
    const rTs: any = createRulesRuntimeState()
    rTs.stack = [{ id: 'sp-ric', kind: 'spell', controllerSeatId: 0, targetSeatId: 1, targets: [{ seatId: 1 }], instructions: [{ targetSeatId: 1 }] }]
    const ricSpy = vi.spyOn(Math, 'random').mockReturnValueOnce(0.0).mockReturnValueOnce(0.9) // Player 0 rolls 1, Player 1 rolls 6
    try {
      ricochetTrigger.execute({ seats: [r0, r1], turnState: rTs, events: [], stackObject: { controllerSeatId: 0, sourceCardId: 'ric', eventStackObjectId: 'sp-ric' } } as any, { op: 'ricochetTrigger' })
      expect(rTs.stack[0].targetSeatId).toBe(0)
    } finally {
      ricSpy.mockRestore()
    }

    const baron: any = { id: 'bvc-1', name: 'Baron Von Count', type_line: 'Creature' }
    adjustPermanentCounter(baron, 'doom', 1)
    const b0 = makeSeat(0, { battlefieldCards: [baron], battlefieldCount: 1 })
    const b1 = makeSeat(1)
    const bTs: any = createRulesRuntimeState()
    const bCtx: any = { seats: [b0, b1], turnState: bTs, events: [], stackObject: { controllerSeatId: 0, sourceCardId: 'bvc-1' } }
    expect(matchesObject(bCtx, { id: 'sp-1m', mana_cost: '{1}{R}', oracle_text: '', power: undefined, toughness: undefined }, b0, { hasBaronIndicatedNumeral: true })).toBe(true)
    expect(matchesObject(bCtx, { id: 'sp-2m', mana_cost: '{2}{R}', oracle_text: '', power: undefined, toughness: undefined }, b0, { hasBaronIndicatedNumeral: true })).toBe(false)
    const bCont = createContinuation([{ op: 'baronVonCountDecrement' }])
    expect(runContinuation(bCtx, bCont).status).toBe('waiting')
    expect(getCounterAmount(baron, 'doom')).toBe(5)
    expect(answerContinuation(bCont, { type: 'chooseOption', value: '1' }).ok).toBe(true)
    expect(runContinuation(bCtx, bCont).status).toBe('done')
    expect(b1.pendingLossReason).toBe('effect')

    // 11. Checks and Balances & Tainted Monkey
    const cb0 = makeSeat(0)
    const cb1 = makeSeat(1, { handCards: [{ id: 'cb-c1', name: 'Island' }], handCount: 1 })
    const cbTs: any = createRulesRuntimeState()
    cbTs.stack = [{ id: 'cb-sp', kind: 'spell', controllerSeatId: 0, label: 'Shock', cardSnapshot: { id: 'sh1', name: 'Shock', ownerSeatId: 0 } }]
    const cbCont = createContinuation([{ op: 'checksAndBalancesTrigger' }], {})
    const cbCtx: any = { seats: [cb0, cb1], turnState: cbTs, events: [], stackObject: { controllerSeatId: 0, sourceCardId: 'cb', eventStackObjectId: 'cb-sp' } }
    expect(runContinuation(cbCtx, cbCont).status).toBe('waiting')
    expect(answerContinuation(cbCont, { type: 'chooseOption', value: 'discard:cb-c1' }).ok).toBe(true)
    expect(runContinuation(cbCtx, cbCont).status).toBe('done')
    expect(cbTs.stack.length).toBe(0)

    const tm0 = makeSeat(0)
    const tm1 = makeSeat(1, { lifeTotal: 20, mainDeck: [{ id: 'tm-top', name: 'Divination', oracle_text: 'Draw two cards.' }], deckCount: 1 })
    const tmTs: any = createRulesRuntimeState()
    const tmCont = createContinuation([{ op: 'taintedMonkeyMill', target: { seat: 1 } }], {})
    const tmCtx: any = { seats: [tm0, tm1], turnState: tmTs, events: [], stackObject: { controllerSeatId: 0, sourceCardId: 'tm' } }
    expect(runContinuation(tmCtx, tmCont).status).toBe('waiting')
    expect(answerContinuation(tmCont, { type: 'chooseOption', value: 'draw' }).ok).toBe(true)
    expect(runContinuation(tmCtx, tmCont).status).toBe('done')
    expect(tm1.lifeTotal).toBe(17)

    // 12. Bloodletter threeNonlandsShareStartingLetter condition
    const blSeat = makeSeat(0, {
      battlefieldCards: [
        { id: 'bl1', name: 'Bloodletter', type_line: 'Creature — Zombie' },
        { id: 'bl2', name: 'Black Lotus', type_line: 'Artifact' },
        { id: 'bl3', name: 'Badlands', type_line: 'Land — Swamp Mountain' }, // Land must NOT count!
      ],
    })
    expect(evaluateCondition({ seats: [blSeat], turnState: createRulesRuntimeState(), stackObject: { controllerSeatId: 0 } } as any, { fact: 'threeNonlandsShareStartingLetter' })).toBe(false)
    blSeat.battlefieldCards.push({ id: 'bl4', name: 'Birds of Paradise', type_line: 'Creature — Bird' })
    expect(evaluateCondition({ seats: [blSeat], turnState: createRulesRuntimeState(), stackObject: { controllerSeatId: 0 } } as any, { fact: 'threeNonlandsShareStartingLetter' })).toBe(true)
  })
})
