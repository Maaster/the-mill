import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  chooseAction,
  chooseActionMedium,
  computeOpponentThreatScores,
  createRng,
  getCandidateActions,
  rankMediumCandidates,
  refineDecisionActionMedium,
} from '../server/ai/bot-core.mjs'
import { selectBotAction } from '../server/ai/socket-bot-driver.mjs'
import { getCardKeywordAbilitySummary } from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { getSupportedLandRulesMetadata } from '../server/view/land-ability-view.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

let catalog: Map<string, any>

beforeAll(async () => {
  catalog = await loadCommanderCardMap([
    'Wrath of God',
    'Swords to Plowshares',
    'Counterspell',
    'Cultivate',
    'Arcane Signet',
    'Sol Ring',
    'Divination',
    'Grizzly Bears',
    'Forest',
    'Island',
    'Plains',
  ])
})

function makeSeat(id: number, overrides: Record<string, any> = {}): Record<string, any> {
  return {
    id,
    occupied: true,
    resumeToken: `tok-${id}`,
    ownerSocketId: `sock-${id}`,
    playerName: `Player ${id}`,
    isMine: id === 1,
    isEliminated: false,
    lifeTotal: 40,
    poisonCounters: 0,
    commanderDamage: {},
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [],
    sideboard: [],
    sideboardCards: [],
    handCount: 0,
    handCards: [],
    battlefieldCards: [],
    graveyardCount: 0,
    graveyardCards: [],
    exileCount: 0,
    exileCards: [],
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    commanderCount: 0,
    partnerCount: 0,
    openingHandLockedIn: true,
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, any> = {}) {
  return {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    gameStarted: true,
    mulliganWindowOpen: false,
    gameOver: false,
    turnNumber: 4,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    attackersFinalized: false,
    blockersFinalized: false,
    stack: [],
    attackers: [],
    blockers: [],
    landPlaysThisTurn: 1,
    additionalLandPlaysThisTurn: 0,
    ...overrides,
  }
}

function makeCreature(
  id: string,
  name: string,
  power: number,
  toughness: number,
  overrides: Record<string, any> = {},
) {
  return {
    id,
    name,
    type_line: 'Creature — Beast',
    cmc: Math.max(1, Math.round((power + toughness) / 2)),
    power: String(power),
    toughness: String(toughness),
    keywords: [],
    oracle_text: '',
    rotation: 0,
    damageMarked: 0,
    enteredTurnNumber: 1,
    ...overrides,
  }
}

function cloneCatalogCard(name: string, id: string, ownerSeatId = 1, extra: Record<string, any> = {}) {
  const base = catalog.get(name)
  if (!base) throw new Error(`Missing catalog card: ${name}`)
  return {
    ...structuredClone(base),
    id,
    ownerSeatId,
    rotation: 0,
    damageMarked: 0,
    enteredTurnNumber: 1,
    enteredBattlefieldTurnNumber: 1,
    ...extra,
  }
}

function attachHandView(card: any, seats: any[], turnState: any, seat: any) {
  const rulesSpell = getZoneSpellSummary(card, seats, turnState, seat, 'hand')
  const rulesKeywordAbilities = getCardKeywordAbilitySummary(card, seats, turnState)
  return {
    ...card,
    ...(rulesSpell ? { rulesSpell } : {}),
    ...(rulesKeywordAbilities ? { rulesKeywordAbilities } : {}),
  }
}

function attachBattlefieldView(card: any, seats: any[], turnState: any) {
  const landMeta = getSupportedLandRulesMetadata(card, turnState, 'battlefield', seats)
  const rulesKeywordAbilities = getCardKeywordAbilitySummary(card, seats, turnState)
  const tl = String(card?.type_line ?? '')
  const basicColor = /\bPlains\b/i.test(tl) ? 'white'
    : /\bIsland\b/i.test(tl) ? 'blue'
      : /\bSwamp\b/i.test(tl) ? 'black'
        : /\bMountain\b/i.test(tl) ? 'red'
          : /\bForest\b/i.test(tl) ? 'green'
            : null
  return {
    ...card,
    ...(basicColor ? { basicLandManaColor: basicColor, landManaOptions: [basicColor] } : {}),
    ...landMeta,
    ...(rulesKeywordAbilities ? { rulesKeywordAbilities } : {}),
  }
}

describe('AI Wave 2 (#29): Medium Tactical Policy — Combat Solver & Driver Wiring', () => {
  it('executes a profitable double-block (two 2/3s killing a 4/4) via selectBotAction & chooseAction where easy fails', () => {
    const active = makeSeat(1, {
      battlefieldCards: [makeCreature('atk-44', 'Rumbling Baloth', 4, 4, { rotation: 90 })],
    })
    const defender = makeSeat(2, {
      lifeTotal: 30,
      battlefieldCards: [
        makeCreature('b1', 'Elvish Warrior', 2, 3),
        makeCreature('b2', 'Kalonian Tusker', 2, 3),
      ],
    })
    const ts1 = makeTurnState({
      activeSeatId: 1,
      prioritySeatId: 2,
      step: 'declareBlockers',
      attackers: [{ cardId: 'atk-44', defenderSeatId: 2 }],
      blockers: [],
    })

    // Easy refuses to double-block (each 2/3 loses 1v1 to the 4/4)
    const easyPick = selectBotAction({
      seats: [active, defender],
      turnState: ts1,
      seatId: 2,
      rng: createRng(1),
      policy: 'easy',
    })
    expect(easyPick?.kind).toBe('pass-priority')

    // v1 also refuses to double-block
    const v1Pick = chooseAction([active, defender], ts1, 2, { policy: 'v1', seed: 1 })
    expect(v1Pick?.kind).toBe('pass-priority')

    // Medium automatically enables allowMultiBlock in selectBotAction & chooseAction and assigns both 2/3s!
    const step1 = selectBotAction({
      seats: [active, defender],
      turnState: ts1,
      seatId: 2,
      rng: createRng(1),
      policy: 'medium',
    })
    expect(step1?.kind).toBe('declare-blocker')
    const firstId = step1!.cardId as string
    expect(['b1', 'b2']).toContain(firstId)

    const ts2 = { ...ts1, blockers: [{ cardId: firstId, attackerId: 'atk-44' }] }
    const step2 = chooseAction([active, defender], ts2, 2, { policy: 'medium', seed: 1 })
    expect(step2?.kind).toBe('declare-blocker')
    expect(step2?.cardId).toBe(firstId === 'b1' ? 'b2' : 'b1')

    const ts3 = {
      ...ts1,
      blockers: [
        { cardId: 'b1', attackerId: 'atk-44' },
        { cardId: 'b2', attackerId: 'atk-44' },
      ],
    }
    const step3 = chooseAction([active, defender], ts3, 2, { policy: 'medium', seed: 1 })
    expect(step3?.kind).toBe('pass-priority')
  })

  it('executes a go-wide lethal alpha strike (four 2/2s into one 5/5 against opponent at 6 life) where easy & v1 fail', () => {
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
      battlefieldCards: [makeCreature('wall-55', 'Ancient Brontodon', 5, 5)],
    })
    const ts = makeTurnState({ activeSeatId: 1, prioritySeatId: 1, step: 'declareAttackers' })

    // Easy & v1 evaluate each 2/2 individually against the 5/5 and pass with 0 attackers!
    expect(chooseAction([me, opp], ts, 1, { policy: 'easy', seed: 1 })?.kind).toBe('pass-priority')
    expect(chooseAction([me, opp], ts, 1, { policy: 'v1', seed: 1 })?.kind).toBe('pass-priority')

    // Medium commits all four 2/2s for guaranteed 6-damage lethal!
    let curTs = ts
    const declared: string[] = []
    for (let i = 0; i < 4; i += 1) {
      const act = selectBotAction({
        seats: [me, opp],
        turnState: curTs,
        seatId: 1,
        rng: createRng(1),
        policy: 'medium',
      })
      expect(act?.kind).toBe('declare-attacker')
      declared.push(act!.cardId as string)
      curTs = {
        ...curTs,
        attackers: [...curTs.attackers, { cardId: act!.cardId, defenderSeatId: 2 }],
      }
    }
    expect(declared.sort()).toEqual(['b1', 'b2', 'b3', 'b4'])
    const finish = chooseAction([me, opp], curTs, 1, { policy: 'medium', seed: 1 })
    expect(finish?.kind).toBe('pass-priority')
  })
})

describe('AI Wave 2 (#29): Phase Discipline & Board-Wipe Sandbagging', () => {
  it('holds non-haste creatures in precombatMain when attacking, then reliably casts them in postcombatMain', () => {
    const courser = {
      id: 'courser-1',
      name: 'Centaur Courser',
      type_line: 'Creature — Centaur Warrior',
      mana_cost: '{2}{G}',
      cmc: 3,
      power: '3',
      toughness: '3',
      oracle_text: '',
      rulesSpell: { speed: 'sorcery' },
    }
    const tsPre = makeTurnState({ step: 'precombatMain', turnNumber: 4, landPlaysThisTurn: 1 })
    const me = makeSeat(1, {
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 3, colorless: 0 },
      handCards: [courser],
      battlefieldCards: [makeCreature('atk-33', 'Trained Armodon', 3, 3)],
    })
    const opp = makeSeat(2, { lifeTotal: 32, battlefieldCards: [] })

    // In precombatMain with an active profitable attack, Medium holds the non-haste creature
    const preChoice = chooseActionMedium([me, opp], tsPre, 1)
    expect(preChoice?.kind).toBe('pass-priority')

    // In postcombatMain, Medium reliably deploys the creature!
    const tsPost = { ...tsPre, step: 'postcombatMain' }
    const postChoice = chooseActionMedium([me, opp], tsPost, 1)
    expect(postChoice?.kind).toBe('cast-spell')
    expect(postChoice?.cardId).toBe('courser-1')

    // And if 0 attackers are available in precombatMain, Medium deploys immediately without wasting a phase
    const meNoAttackers = makeSeat(1, {
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 3, colorless: 0 },
      handCards: [courser],
      battlefieldCards: [],
    })
    const noAtkChoice = chooseActionMedium([meNoAttackers, opp], tsPre, 1)
    expect(noAtkChoice?.kind).toBe('cast-spell')
    expect(noAtkChoice?.cardId).toBe('courser-1')
  })

  it('sandbags creatures before casting Wrath of God on a losing board, and refuses to cast Wrath of God when ahead', () => {
    const ts = makeTurnState({ step: 'precombatMain', turnNumber: 5, landPlaysThisTurn: 1 })
    const losingMe = makeSeat(1, {
      manaCounters: { white: 3, blue: 0, black: 0, red: 0, green: 3, colorless: 0 },
      battlefieldCards: [],
    })
    const winningOpp = makeSeat(2, {
      battlefieldCards: [
        makeCreature('opp-d1', 'Colossal Dreadmaw', 6, 6, { keywords: ['Trample'] }),
        makeCreature('opp-d2', 'Serra Angel', 4, 4, { keywords: ['Flying', 'Vigilance'] }),
        makeCreature('opp-d3', 'Rumbling Baloth', 4, 4),
      ],
    })
    const seatsLosing = [losingMe, winningOpp]
    const wrath = attachHandView(cloneCatalogCard('Wrath of God', 'wrath-1', 1), seatsLosing, ts, losingMe)
    const bear = attachHandView(cloneCatalogCard('Grizzly Bears', 'bear-1', 1), seatsLosing, ts, losingMe)
    losingMe.handCards = [bear, wrath]

    // With 6 mana, both Grizzly Bears and Wrath of God are affordable: Medium sandbags Bears (< 0) and casts Wrath FIRST!
    const rankedLosing = rankMediumCandidates(seatsLosing, ts, 1)
    expect(rankedLosing[0]?.action.kind).toBe('cast-spell')
    expect(rankedLosing[0]?.action.cardId).toBe('wrath-1')
    const bearEntry = rankedLosing.find((r) => r.action.cardId === 'bear-1')
    expect(bearEntry?.score).toBeLessThan(0)

    // When ahead on board, Medium refuses to cast symmetric Wrath of God!
    const aheadMe = makeSeat(1, {
      manaCounters: { white: 4, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      battlefieldCards: [
        makeCreature('my-1', 'Serra Angel', 4, 4, { keywords: ['Flying', 'Vigilance'] }),
        makeCreature('my-2', 'Kalonian Baloth', 5, 5),
      ],
    })
    const behindOpp = makeSeat(2, {
      battlefieldCards: [makeCreature('opp-1', 'Goblin Token', 1, 1, { isToken: true })],
    })
    const seatsAhead = [aheadMe, behindOpp]
    aheadMe.handCards = [attachHandView(cloneCatalogCard('Wrath of God', 'wrath-2', 1), seatsAhead, ts, aheadMe)]

    const aheadChoice = chooseAction([aheadMe, behindOpp], ts, 1, { policy: 'medium', seed: 1 })
    expect(aheadChoice?.kind).toBe('pass-priority')
  })
})

describe('AI Wave 2 (#29): Turn-Level Mana, Land, MDFC & Multi-Spell Curve Sequencing', () => {
  it('sequences Arcane Signet ({2}) before a 2-drop ({1}{G}) at 3 mana so both can be cast on the same turn', () => {
    const ts = makeTurnState({ step: 'postcombatMain', turnNumber: 2, landPlaysThisTurn: 1 })
    const me = makeSeat(1, {
      commanderCard: { id: 'cmd-1', name: 'Simic Boss', mana_cost: '{1}{G}{U}', color_identity: ['G', 'U'] },
    })
    const opp = makeSeat(2)
    const seats = [me, opp]

    me.battlefieldCards = [
      attachBattlefieldView(cloneCatalogCard('Forest', 'f-1', 1), seats, ts),
      attachBattlefieldView(cloneCatalogCard('Forest', 'f-2', 1), seats, ts),
      attachBattlefieldView(cloneCatalogCard('Island', 'i-1', 1), seats, ts),
    ]
    const signet = attachHandView(cloneCatalogCard('Arcane Signet', 'signet-1', 1), seats, ts, me)
    const bear = attachHandView(cloneCatalogCard('Grizzly Bears', 'bear-1', 1), seats, ts, me)
    me.handCards = [bear, signet]

    const ranked = rankMediumCandidates(seats, ts, 1)
    expect(ranked[0]?.action.kind).toBe('cast-spell')
    expect(ranked[0]?.action.cardId).toBe('signet-1')

    const chosen = chooseAction(seats, ts, 1, { policy: 'medium', seed: 1 })
    expect(chosen?.cardId).toBe('signet-1')
  })

  it('sequences untapped curve-fixing lands when unlocking a play, taplands on off-curve turns, and spell face on MDFCs at >= 5 lands', () => {
    const untappedIsland = {
      id: 'land-island',
      name: 'Island',
      type_line: 'Basic Land — Island',
      oracle_text: '({T}: Add {U}.)',
    }
    const tappedGuildgate = {
      id: 'land-gate',
      name: 'Simic Guildgate',
      type_line: 'Land — Gate',
      oracle_text: 'Simic Guildgate enters the battlefield tapped.\n{T}: Add {G} or {U}.',
    }
    const threeDropBlue = {
      id: 'spell-div',
      name: 'Divination',
      type_line: 'Sorcery',
      mana_cost: '{2}{U}',
      cmc: 3,
      oracle_text: 'Draw two cards.',
      rulesSpell: { speed: 'sorcery' },
    }
    const ts = makeTurnState({ step: 'precombatMain', landPlaysThisTurn: 0 })
    const opp = makeSeat(2)

    // 1. At 2 Forests with a 3-CMC blue spell in hand: untapped Island unlocks Divination right now!
    const meCurve = makeSeat(1, {
      handCards: [tappedGuildgate, untappedIsland, threeDropBlue],
      battlefieldCards: [
        attachBattlefieldView(cloneCatalogCard('Forest', 'f1', 1), [], ts),
        attachBattlefieldView(cloneCatalogCard('Forest', 'f2', 1), [], ts),
      ],
    })
    const pickCurve = chooseAction([meCurve, opp], ts, 1, { policy: 'medium', seed: 1 })
    expect(pickCurve?.kind).toBe('play-land')
    expect(pickCurve?.cardId).toBe('land-island')

    // 2. Off-curve turn (2 Forests + 1 Island already on board, only a 6-drop in hand): deploy tapland now!
    const sixDrop = {
      id: 'dreadmaw',
      name: 'Colossal Dreadmaw',
      type_line: 'Creature — Dinosaur',
      mana_cost: '{4}{G}{G}',
      cmc: 6,
      power: '6',
      toughness: '6',
      rulesSpell: { speed: 'sorcery' },
    }
    const meOffCurve = makeSeat(1, {
      handCards: [untappedIsland, tappedGuildgate, sixDrop],
      battlefieldCards: [
        attachBattlefieldView(cloneCatalogCard('Forest', 'f1', 1), [], ts),
        attachBattlefieldView(cloneCatalogCard('Forest', 'f2', 1), [], ts),
        attachBattlefieldView(cloneCatalogCard('Island', 'i1', 1), [], ts),
      ],
    })
    const pickOffCurve = chooseAction([meOffCurve, opp], ts, 1, { policy: 'medium', seed: 1 })
    expect(pickOffCurve?.kind).toBe('play-land')
    expect(pickOffCurve?.cardId).toBe('land-gate')

    // 3. MDFC at 5 untapped lands: prefers casting the front spell face rather than burning it as a 6th land!
    const mdfcCard = {
      id: 'mdfc-1',
      name: 'Bala Ged Recovery // Bala Ged Sanctuary',
      type_line: 'Sorcery // Land',
      mana_cost: '{2}{G}',
      cmc: 3,
      oracle_text: 'Return target card from your graveyard to your hand.',
      card_faces: [
        { name: 'Bala Ged Recovery', type_line: 'Sorcery', mana_cost: '{2}{G}', oracle_text: 'Return target card from your graveyard to your hand.' },
        { name: 'Bala Ged Sanctuary', type_line: 'Land', oracle_text: 'Bala Ged Sanctuary enters the battlefield tapped.\n{T}: Add {G}.' },
      ],
      rulesSpell: { speed: 'sorcery' },
    }
    const fiveForests = Array.from({ length: 5 }, (_, idx) =>
      attachBattlefieldView(cloneCatalogCard('Forest', `mf-${idx}`, 1), [], ts))
    const meHealthyMdfc = makeSeat(1, {
      handCards: [mdfcCard],
      battlefieldCards: fiveForests,
    })
    const mdfcChoice = chooseAction([meHealthyMdfc, opp], ts, 1, { policy: 'medium', seed: 1 })
    expect(mdfcChoice?.kind).toBe('cast-spell')
    expect(mdfcChoice?.cardId).toBe('mdfc-1')
  })
})

describe('AI Wave 2 (#29): Stack Threat Filtering & 3-Player Archenemy Assessment', () => {
  it('saves Counterspell against a trivial 1/1 but counters a high-threat 6/6 or opponent Wrath of God', () => {
    const me = makeSeat(1, {
      lifeTotal: 36,
      manaCounters: { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0 },
      battlefieldCards: [
        makeCreature('my-angel', 'Serra Angel', 4, 4, { keywords: ['Flying', 'Vigilance'] }),
      ],
    })
    const opp = makeSeat(2, { lifeTotal: 34 })
    const baseTs = makeTurnState({ activeSeatId: 2, prioritySeatId: 1, step: 'precombatMain' })
    const counter = attachHandView(cloneCatalogCard('Counterspell', 'cs-1', 1), [me, opp], baseTs, me)
    me.handCards = [counter]

    // 1. Trivial 1/1 on stack -> decline to waste Counterspell
    const tsTrivial = {
      ...baseTs,
      stack: [{
        id: 'stk-11',
        kind: 'spell',
        controllerSeatId: 2,
        label: 'Eager Cadet',
        cardSnapshot: makeCreature('c-11', 'Eager Cadet', 1, 1, { cmc: 1, mana_cost: '{W}' }),
      }],
    }
    const pickTrivial = chooseAction([me, opp], tsTrivial, 1, { policy: 'medium', seed: 1 })
    expect(pickTrivial?.kind).toBe('pass-priority')

    // 2. High-threat 6/6 on stack -> fire Counterspell!
    const tsBigThreat = {
      ...baseTs,
      stack: [{
        id: 'stk-66',
        kind: 'spell',
        controllerSeatId: 2,
        label: 'Colossal Dreadmaw',
        cardSnapshot: makeCreature('c-66', 'Colossal Dreadmaw', 6, 6, { cmc: 6, mana_cost: '{4}{G}{G}', keywords: ['Trample'] }),
      }],
    }
    const pickBig = chooseAction([me, opp], tsBigThreat, 1, { policy: 'medium', seed: 1 })
    expect(pickBig?.kind).toBe('cast-spell')
    expect(pickBig?.cardId).toBe('cs-1')

    // 3. Opponent Wrath of God while AI leads on board -> fire Counterspell!
    const tsWipe = {
      ...baseTs,
      stack: [{
        id: 'stk-wrath',
        kind: 'spell',
        controllerSeatId: 2,
        label: 'Wrath of God',
        cardSnapshot: cloneCatalogCard('Wrath of God', 'opp-wrath', 2),
      }],
    }
    const pickWipe = chooseAction([me, opp], tsWipe, 1, { policy: 'medium', seed: 1 })
    expect(pickWipe?.kind).toBe('cast-spell')
    expect(pickWipe?.cardId).toBe('cs-1')
  })

  it('computes multiplayer opponentThreatScores and focuses spot removal on the archenemy in a 3-player game', () => {
    const ts = makeTurnState({ activeSeatId: 3, prioritySeatId: 1, step: 'endStep' })
    const archenemyCmdr = makeCreature('arch-cmdr', 'Krenko, Mob Boss', 3, 3, {
      isCommander: true,
      oracle_text: '{T}: Create X 1/1 red Goblin creature tokens, where X is the number of Goblins you control.',
    })
    const me = makeSeat(1, {
      manaCounters: { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      commanderDamage: { '3:arch-cmdr': 14 },
    })
    // Seat 2 is quiet with a vanilla 3/3 and 2 lands
    const quietOpp = makeSeat(2, {
      lifeTotal: 36,
      handCount: 2,
      battlefieldCards: [
        makeCreature('quiet-33', 'Centaur Courser', 3, 3),
        cloneCatalogCard('Forest', 'qf-1', 2),
        cloneCatalogCard('Forest', 'qf-2', 2),
      ],
    })
    // Seat 3 is the archenemy: active Commander with 14 commander damage to Seat 1, another 3/3, 6 lands, 6 cards in hand
    const archenemyOpp = makeSeat(3, {
      lifeTotal: 38,
      handCount: 6,
      commanderCard: archenemyCmdr,
      battlefieldCards: [
        archenemyCmdr,
        makeCreature('arch-33', 'Trained Armodon', 3, 3),
        ...Array.from({ length: 6 }, (_, i) => cloneCatalogCard('Plains', `ap-${i}`, 3)),
      ],
    })
    const seats = [me, quietOpp, archenemyOpp]
    const swords = attachHandView(cloneCatalogCard('Swords to Plowshares', 'stp-1', 1), seats, ts, me)
    me.handCards = [swords]

    const threatScores = computeOpponentThreatScores(seats, ts, 1)
    expect(threatScores.get(3)!).toBeGreaterThan(threatScores.get(2)! + 25)

    // Medium expands multi-target variants and targets the archenemy's Commander!
    const chosen = selectBotAction({
      seats,
      turnState: ts,
      seatId: 1,
      rng: createRng(1),
      policy: 'medium',
    })
    expect(chosen?.kind).toBe('cast-spell')
    expect(chosen?.cardId).toBe('stp-1')
    expect(chosen?.payload?.targetCardId).toBe('arch-cmdr')
  })
})

describe('AI Wave 2 (#29): Semantic EffectDecision & Pending-Choice Refinement', () => {
  it('picks Wrath of God when tutoring from behind vs Cultivate/Forest when mana-screwed, and threats/draw when stable', () => {
    const tutorOptions = [
      { id: 'opt-wrath', name: 'Wrath of God', seatId: 1, manaValue: 4 },
      { id: 'opt-cult', name: 'Cultivate', seatId: 1, manaValue: 3 },
      { id: 'opt-forest', name: 'Forest', seatId: 1, manaValue: 0 },
      { id: 'opt-dreadmaw', name: 'Colossal Dreadmaw', seatId: 1, manaValue: 6, power: 6 },
      { id: 'opt-div', name: 'Divination', seatId: 1, manaValue: 3 },
    ]
    const pendingTutor = {
      id: 'dec-tutor-1',
      kind: 'effect-decision',
      decision: {
        type: 'chooseObjects',
        chooserSeatId: 1,
        prompt: 'Search your library for a card and put it into your hand.',
        min: 1,
        max: 1,
        options: tutorOptions,
      },
    }

    // 1. Behind against overwhelming opponent board with 4 mana -> tutor Wrath of God!
    const ts = makeTurnState({ turnNumber: 5 })
    const fourPlains = Array.from({ length: 4 }, (_, idx) =>
      attachBattlefieldView(cloneCatalogCard('Plains', `tp-${idx}`, 1), [], ts))
    const behindMe = makeSeat(1, {
      battlefieldCards: fourPlains,
      pendingRulesChoice: pendingTutor,
    })
    const monsterOpp = makeSeat(2, {
      battlefieldCards: [
        makeCreature('m1', 'Titan 1', 6, 6),
        makeCreature('m2', 'Titan 2', 6, 6),
        makeCreature('m3', 'Angel', 4, 4, { keywords: ['Flying'] }),
      ],
    })
    const behindChoice = chooseAction([behindMe, monsterOpp], ts, 1, { policy: 'medium', seed: 1 })
    expect(behindChoice?.payload?.values).toEqual(['opt-wrath'])

    // 2. Mana-screwed (2 lands on board, 0 lands in hand, calm opponent board) -> tutor Forest (or Cultivate if nonland)!
    const twoLands = [
      attachBattlefieldView(cloneCatalogCard('Forest', 'sf-1', 1), [], ts),
      attachBattlefieldView(cloneCatalogCard('Plains', 'sp-1', 1), [], ts),
    ]
    const screwedMe = makeSeat(1, {
      battlefieldCards: twoLands,
      handCards: [],
      pendingRulesChoice: pendingTutor,
    })
    const calmOpp = makeSeat(2, { battlefieldCards: [] })
    const screwedChoice = chooseAction([screwedMe, calmOpp], ts, 1, { policy: 'medium', seed: 1 })
    expect(['opt-forest', 'opt-cult']).toContain(screwedChoice?.payload?.values?.[0])

    // Nonland tutor while mana-screwed with 3 mana -> picks Cultivate!
    const nonlandTutor = {
      ...pendingTutor,
      decision: {
        ...pendingTutor.decision,
        options: tutorOptions.filter((o) => o.id !== 'opt-forest'),
      },
    }
    const screwedNonlandMe = makeSeat(1, {
      battlefieldCards: [
        ...twoLands,
        attachBattlefieldView(cloneCatalogCard('Island', 'si-1', 1), [], ts),
      ],
      handCards: [],
      pendingRulesChoice: nonlandTutor,
    })
    const screwedNonlandChoice = chooseAction([screwedNonlandMe, calmOpp], ts, 1, { policy: 'medium', seed: 1 })
    expect(screwedNonlandChoice?.payload?.values).toEqual(['opt-cult'])

    // 3. Stable / ahead at 6 lands -> picks castable card draw or threat (never Forest or symmetric Wrath!)
    const sixLands = [
      ...fourPlains,
      attachBattlefieldView(cloneCatalogCard('Island', 'ai-1', 1), [], ts),
      attachBattlefieldView(cloneCatalogCard('Forest', 'af-1', 1), [], ts),
    ]
    const stableMe = makeSeat(1, {
      battlefieldCards: [...sixLands, makeCreature('my-55', 'Serra Paladin', 5, 5)],
      handCards: [],
      pendingRulesChoice: pendingTutor,
    })
    const stableChoice = chooseAction([stableMe, calmOpp], ts, 1, { policy: 'medium', seed: 1 })
    expect(['opt-div', 'opt-dreadmaw']).toContain(stableChoice?.payload?.values?.[0])
  })

  it('bins Flashback cards during surveil, manages land flood/screw in scry/surveil, and handles Rhystic payCost & sacrifice smartly', () => {
    const ts = makeTurnState({ step: 'precombatMain', turnNumber: 4 })
    const fiveLands = Array.from({ length: 5 }, (_, idx) =>
      attachBattlefieldView(cloneCatalogCard('Island', `isl-${idx}`, 1), [], ts))

    // 1. Surveil at 5 lands: bins both the Flashback spell AND the excess land into graveyard, keeps normal spell on top!
    const surveilMe = makeSeat(1, {
      battlefieldCards: fiveLands,
      pendingInspection: {
        mode: 'surveil',
        cards: [
          {
            id: 'fb-1',
            name: 'Deep Analysis',
            isLand: false,
            type_line: 'Sorcery',
            cmc: 4,
            keywords: ['Flashback'],
            oracle_text: 'Target player draws two cards.\nFlashback—{1}{U}, Pay 3 life.',
          },
          { id: 'ex-land', name: 'Island', isLand: true, type_line: 'Basic Land — Island', cmc: 0 },
          { id: 'keep-spell', name: 'Cancel', isLand: false, type_line: 'Instant', cmc: 3, oracle_text: 'Counter target spell.' },
        ],
      },
    })
    const surveilAction = chooseAction([surveilMe, makeSeat(2)], ts, 1, { policy: 'medium', seed: 1 })
    expect(surveilAction?.kind).toBe('resolve-inspection')
    expect(surveilAction?.payload?.placements).toEqual(['graveyard', 'graveyard', 'top'])

    // 2. Self-loss sacrifice (`chooseObjects`): sacrifices a 1/1 token before a high-value Dragon!
    const token = makeCreature('my-tok', 'Goblin Token', 1, 1, { isToken: true })
    const dragon = makeCreature('my-drag', 'Shivan Dragon', 5, 5, { keywords: ['Flying'] })
    const sacMe = makeSeat(1, {
      battlefieldCards: [dragon, token],
      pendingRulesChoice: {
        id: 'sac-1',
        kind: 'effect-decision',
        decision: {
          type: 'chooseObjects',
          chooserSeatId: 1,
          prompt: 'Sacrifice a creature you control.',
          min: 1,
          max: 1,
          options: [
            { id: 'my-drag', name: 'Shivan Dragon', seatId: 1, power: 5, manaValue: 6 },
            { id: 'my-tok', name: 'Goblin Token', seatId: 1, power: 1, manaValue: 0 },
          ],
        },
      },
    })
    const sacChoice = chooseAction([sacMe, makeSeat(2)], ts, 1, { policy: 'medium', seed: 1 })
    expect(sacChoice?.payload?.values).toEqual(['my-tok'])

    // 3. Rhystic Study payCost: declines {1} tax when holding an exact-mana 3-drop in precombatMain!
    const threeIslands = fiveLands.slice(0, 3)
    const divination = attachHandView(cloneCatalogCard('Divination', 'div-1', 1), [makeSeat(1), makeSeat(2)], ts, makeSeat(1))
    const rhysticTightMe = makeSeat(1, {
      battlefieldCards: threeIslands,
      handCards: [divination],
      pendingRulesChoice: {
        id: 'rhystic-1',
        kind: 'effect-decision',
        decision: {
          type: 'payCost',
          chooserSeatId: 1,
          prompt: 'Pay {1}? If you don\'t, Player 2 may draw a card.',
          mana: { generic: 1 },
        },
      },
    })
    const candidates = getCandidateActions([rhysticTightMe, makeSeat(2)], ts, 1, { expandCandidates: true })
    expect(candidates).toHaveLength(1)
    const refinedRhystic = refineDecisionActionMedium([rhysticTightMe, makeSeat(2)], ts, rhysticTightMe, candidates[0])
    expect(refinedRhystic.payload).toEqual({ value: 'decline' })
  })

  it('refines chooseMode & choosePlayer semantically and avoids wasting 3-damage burn on an undamaged 4/5 creature', () => {
    const ts = makeTurnState({ step: 'postcombatMain', turnNumber: 4 })

    // 1. chooseMode when behind on board picks board-wipe mode over gain-life mode
    const modeBehindMe = makeSeat(1, {
      pendingRulesChoice: {
        id: 'mode-1',
        kind: 'effect-decision',
        decision: {
          type: 'chooseMode',
          chooserSeatId: 1,
          prompt: 'Choose one —',
          min: 1,
          max: 1,
          options: [
            { value: '0', label: 'You gain 4 life.' },
            { value: '1', label: 'Destroy all creatures.' },
          ],
        },
      },
    })
    const modeBigOpp = makeSeat(2, {
      battlefieldCards: [
        makeCreature('t1', 'Titan 1', 6, 6),
        makeCreature('t2', 'Titan 2', 5, 5),
      ],
    })
    const modeChoice = chooseAction([modeBehindMe, modeBigOpp], ts, 1, { policy: 'medium', seed: 1 })
    expect(modeChoice?.payload?.values).toEqual(['1'])

    // 2. choosePlayer: beneficial draw targets self (Seat 1); hostile life-loss targets archenemy (Seat 3)
    const drawPromptMe = makeSeat(1, {
      pendingRulesChoice: {
        id: 'plr-draw',
        kind: 'effect-decision',
        decision: {
          type: 'choosePlayer',
          chooserSeatId: 1,
          prompt: 'Choose target player to draw two cards.',
          options: [{ seatId: 1 }, { seatId: 2 }, { seatId: 3 }],
        },
      },
    })
    expect(chooseAction([drawPromptMe, makeSeat(2), makeSeat(3)], ts, 1, { policy: 'medium', seed: 1 })?.payload?.value).toBe('1')

    const hostilePromptMe = makeSeat(1, {
      pendingRulesChoice: {
        id: 'plr-drain',
        kind: 'effect-decision',
        decision: {
          type: 'choosePlayer',
          chooserSeatId: 1,
          prompt: 'Target opponent loses 5 life.',
          options: [{ seatId: 2 }, { seatId: 3 }],
        },
      },
    })
    const lowLifeArch = makeSeat(3, { lifeTotal: 7, battlefieldCards: [makeCreature('a1', 'Dragon', 5, 5)] })
    expect(chooseAction([hostilePromptMe, makeSeat(2), lowLifeArch], ts, 1, { policy: 'medium', seed: 1 })?.payload?.value).toBe('3')

    // 3. Burn lethality: refuses to waste 3-damage Lightning Bolt on an undamaged 4/5 Baloth, sniping 3/3 Commander instead
    const bolt = {
      id: 'bolt-1',
      name: 'Lightning Bolt',
      type_line: 'Instant',
      mana_cost: '{R}',
      cmc: 1,
      oracle_text: 'Lightning Bolt deals 3 damage to any target.',
      rulesSpell: { speed: 'instant', targetKind: 'any' },
    }
    const redMe = makeSeat(1, {
      manaCounters: { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 },
      handCards: [bolt],
    })
    const greenOpp = makeSeat(2, {
      lifeTotal: 35,
      battlefieldCards: [
        makeCreature('baloth-45', 'Leatherback Baloth', 4, 5),
        makeCreature('cmdr-33', 'Krenko, Mob Boss', 3, 3, {
          isCommander: true,
          oracle_text: '{T}: Create X 1/1 red Goblin creature tokens.',
        }),
      ],
    })
    const endStepTs = makeTurnState({ activeSeatId: 2, prioritySeatId: 1, step: 'endStep' })
    const boltChoice = selectBotAction({
      seats: [redMe, greenOpp],
      turnState: endStepTs,
      seatId: 1,
      rng: createRng(1),
      policy: 'medium',
    })
    expect(boltChoice?.kind).toBe('cast-spell')
    expect(boltChoice?.payload?.targetCardId).toBe('cmdr-33')
  })
})
