import { beforeAll, describe, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import {
  activateLandAbility,
  castSpell,
  deriveCardCharacteristics,
  playBasicLand,
} from '../server/rules-engine.mjs'
import {
  advanceTurnWithCombat,
  declareAttacker,
  passPriority,
  resolveCombatDamage,
} from '../server/combat-rules.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import {
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-resolution.mjs'
import {
  serializeTurnStateForSave,
  hydrateSavedTurnState,
} from '../server/table/turn-state-persistence.mjs'

const CARD_NAMES = [
  'City in a Bottle',
  'Arboria',
  'Magar of the Magic Strings',
  'Eureka',
  'Aeon Engine',
  'Mountain',
  'Forest',
  'Island',
  'City of Brass',
  'Bazaar of Baghdad',
  'Erhnam Djinn',
  'Grizzly Bears',
  'Hill Giant',
  'Lightning Bolt',
  'Divination',
  'Unsummon',
  'Dress Down',
  'Concordant Crossroads',
  'Jace Beleren',
  'Elvish Piper',
  'Elvish Visionary',
  'Imposing Sovereign',
  'Glorious Anthem',
  'Force of Savagery',
  'Bala Ged Recovery // Bala Ged Sanctuary',
]

let cards: Map<string, any>

function addSeat(game: any, id: number) {
  game.seats.push({
    ...structuredClone(game.seats[0]),
    id,
    name: `Seat ${id}`,
    resumeToken: `token-${id}`,
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: [],
    commandZoneCards: [],
    lifeTotal: 20,
  })
}

function replaceState(game: any, next: any) {
  Object.keys(game.state).forEach((k) => delete game.state[k])
  Object.assign(game.state, next)
}

function startDeclareAttackers(game: any, seatId: number) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  game.state.activeSeatId = seatId
  game.state.prioritySeatId = seatId
  game.state.step = 'declareAttackers'
  game.state.attackers = []
  game.state.blockers = []
  game.state.attackersFinalized = false
  game.state.damageResolved = false
  for (const s of game.seats) {
    for (const c of s.battlefieldCards) {
      c.enteredTurnNumber = 0
      c.rotation = 0
    }
  }
}

beforeAll(async () => {
  cards = await loadCommanderCardMap(CARD_NAMES)
})

describe('City in a Bottle rules', () => {
  it('sacrifices existing other nontoken Arabian Nights permanents via state-triggered ability without sacrificing itself', () => {
    const game = familyTable(cards) as any
    game.put(2, 'Erhnam Djinn', 'djinn')
    game.put(2, 'City of Brass', 'cob')
    game.cast('City in a Bottle')
    game.drain()
    expect(game.find('djinn')).toBeFalsy()
    expect(game.find('cob')).toBeFalsy()
    const bottle = game.seats[0].battlefieldCards.find((c: any) => c.name === 'City in a Bottle')
    expect(bottle).toBeTruthy()
  })

  it('causes two City in a Bottles to sacrifice each other', () => {
    const game = familyTable(cards) as any
    game.put(1, 'City in a Bottle', 'bottle1')
    game.put(2, 'City in a Bottle', 'bottle2')
    game.trigger([{ type: 'permanent-entered', cardId: 'bottle2', seatId: 2 }])
    game.drain()
    expect(game.find('bottle1')).toBeFalsy()
    expect(game.find('bottle2')).toBeFalsy()
  })

  it('does not block playing or sacrifice Mountain (originally printed in Alpha, not Arabian Nights)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'City in a Bottle', 'bottle')
    game.put(2, 'Mountain', 'mtn-hand', 'handCards')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    game.state.step = 'precombatMain'
    const playRes = playBasicLand(game.seats, game.state, 2, 'mtn-hand')
    expect(playRes.ok, playRes.error).toBe(true)
    if (playRes.events) game.trigger(playRes.events)
    game.drain()
    expect(game.find('mtn-hand')).toBeTruthy()
  })

  it('prevents casting Arabian Nights spells and playing Arabian Nights lands, and sacrifices entering nontoken ARN permanents', () => {
    const game = familyTable(cards) as any
    game.put(1, 'City in a Bottle', 'bottle')
    game.put(2, 'Bazaar of Baghdad', 'bazaar', 'handCards')
    game.put(2, 'Erhnam Djinn', 'djinn-hand', 'handCards')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    game.state.step = 'precombatMain'
    expect(playBasicLand(game.seats, game.state, 2, 'bazaar').ok).toBe(false)
    expect(game.cast('Erhnam Djinn', {}, {}, 2).ok).toBe(false)
    game.put(2, 'Erhnam Djinn', 'djinn-bf')
    game.trigger([{ type: 'permanent-entered', cardId: 'djinn-bf', seatId: 2 }])
    game.drain()
    expect(game.find('djinn-bf')).toBeFalsy()
  })

  it('ignores tokens and face-down permanents whose underlying card is from Arabian Nights', () => {
    const game = familyTable(cards) as any
    game.put(1, 'City in a Bottle', 'bottle')
    const tok = game.put(2, 'Erhnam Djinn', 'djinn-tok')
    tok.isToken = true
    const fd = game.put(2, 'Erhnam Djinn', 'djinn-fd')
    fd.isMorphedFaceDown = true
    game.trigger([
      { type: 'permanent-entered', cardId: 'djinn-tok', seatId: 2 },
      { type: 'permanent-entered', cardId: 'djinn-fd', seatId: 2 },
    ])
    game.drain()
    expect(game.find('djinn-tok')).toBeTruthy()
    expect(game.find('djinn-fd')).toBeTruthy()
  })
})

describe('Arboria rules', () => {
  it('prevents attacking a player who has not had a turn yet or only created tokens, but allows attacking planeswalkers', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Arboria', 'arboria')
    game.put(1, 'Grizzly Bears', 'bear')
    game.put(2, 'Jace Beleren', 'jace')
    startDeclareAttackers(game, 1)
    expect((declareAttacker(game.seats, game.state, 1, 'bear', 2) as any).ok).toBe(false)
    expect((declareAttacker(game.seats, game.state, 1, 'bear', 2, null, null, 'jace') as any).ok).toBe(true)

    // Seat 2 creates only a token on their turn -> still cannot be attacked
    replaceState(game, advanceTurnWithCombat(game.seats, game.state))
    const tok = game.put(2, 'Grizzly Bears', 'tok')
    tok.isToken = true
    tok.enteredTurnNumber = game.state.turnNumber
    replaceState(game, advanceTurnWithCombat(game.seats, game.state))
    startDeclareAttackers(game, 1)
    expect((declareAttacker(game.seats, game.state, 1, 'bear', 2) as any).ok).toBe(false)
  })

  it('allows attacking a player who cast a spell, played a land, or put a nontoken permanent even if it died before turn end', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Arboria', 'arboria')
    game.put(1, 'Grizzly Bears', 'bear')
    const piper = game.put(2, 'Elvish Piper', 'piper')
    piper.enteredTurnNumber = 0
    // Turn 2: Seat 2 puts a nontoken creature via Elvish Piper and it dies before turn ends
    replaceState(game, advanceTurnWithCombat(game.seats, game.state))
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 2
    game.put(2, 'Hill Giant', 'giant', 'handCards')
    game.act('piper', { seatId: 2 }, ['giant'])
    expect(game.find('giant')).toBeTruthy()
    game.kill('giant')
    expect(game.find('giant')).toBeFalsy()
    replaceState(game, advanceTurnWithCombat(game.seats, game.state))
    startDeclareAttackers(game, 1)
    expect((declareAttacker(game.seats, game.state, 1, 'bear', 2) as any).ok).toBe(true)
  })

  it('respects the World Enchantment rule (CR 704.5k)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Arboria', 'arboria')
    performStateBasedActions(game.seats, game.state)
    game.put(2, 'Concordant Crossroads', 'crossroads')
    performStateBasedActions(game.seats, game.state)
    expect(game.find('arboria')).toBeFalsy()
    expect(game.find('crossroads')).toBeTruthy()
  })
})

describe('Magar of the Magic Strings rules', () => {
  it('triggers on combat damage to create and cast a free copy of an instant (Lightning Bolt)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Magar of the Magic Strings', 'magar')
    game.put(1, 'Lightning Bolt', 'gy-bolt', 'graveyardCards')
    game.act('magar', { targetCardId: 'gy-bolt' })
    const puppet = game.find('gy-bolt')
    expect(puppet).toBeTruthy()
    const ch = deriveCardCharacteristics(puppet, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(ch.power).toBe(3)
    expect(ch.toughness).toBe(3)
    expect(ch.colors).toEqual([])

    replaceState(game, advanceTurnWithCombat(game.seats, game.state))
    replaceState(game, advanceTurnWithCombat(game.seats, game.state))
    startDeclareAttackers(game, 1)
    const atkRes: any = declareAttacker(game.seats, game.state, 1, 'gy-bolt', 2)
    expect(atkRes.ok, atkRes.error).toBe(true)
    game.state.attackersFinalized = true
    game.state.step = 'combatDamage'
    const dmg = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(dmg.ok, dmg.error).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.state.stack.length).toBeGreaterThan(0)

    const r1 = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(r1.ok, r1.error).toBe(true)
    const choice1 = game.state.pendingKeywordChoice
    expect(choice1).toBeTruthy()
    const r2 = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' }, getBattlefieldTriggeredAbilities)
    expect(r2.ok, r2.error).toBe(true)

    const choice2 = game.state.pendingKeywordChoice
    expect(choice2?.decision?.type).toBe('castOffer')
    const castOpt = choice2.decision.options[0]
    expect(castOpt).toBeTruthy()
    const castRes = castSpell(
      game.seats,
      game.state,
      1,
      castOpt.id,
      getCardSpellDefinition(castOpt.spellCard),
      { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities,
      { sourceZone: choice2.decision.sourceZone },
    )
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(14)
    expect(game.seats[0].graveyardCards.some((c: any) => c.name === 'Lightning Bolt')).toBe(false)
  })

  it('allows casting a free copy of a sorcery (Divination) during the combat damage step', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Magar of the Magic Strings', 'magar')
    game.put(1, 'Divination', 'gy-div', 'graveyardCards')
    game.seats[0].mainDeck.push(
      { id: 'd1', name: 'Forest', type_line: 'Basic Land — Forest' },
      { id: 'd2', name: 'Island', type_line: 'Basic Land — Island' },
    )
    game.act('magar', { targetCardId: 'gy-div' })
    replaceState(game, advanceTurnWithCombat(game.seats, game.state))
    replaceState(game, advanceTurnWithCombat(game.seats, game.state))
    startDeclareAttackers(game, 1)
    const atkRes: any = declareAttacker(game.seats, game.state, 1, 'gy-div', 2)
    expect(atkRes.ok, atkRes.error).toBe(true)
    game.state.attackersFinalized = true
    game.state.step = 'combatDamage'
    resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
    resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    const c1 = game.state.pendingKeywordChoice
    expect(c1).toBeTruthy()
    resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' }, getBattlefieldTriggeredAbilities)
    const c2 = game.state.pendingKeywordChoice
    expect(c2?.decision?.type).toBe('castOffer')
    const castOpt = c2.decision.options[0]
    expect(castOpt).toBeTruthy()
    const castRes = castSpell(
      game.seats,
      game.state,
      1,
      castOpt.id,
      getCardSpellDefinition(castOpt.spellCard),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: c2.decision.sourceZone },
    )
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(2)
  })

  it('exiles puppet on bounce (Unsummon), and loses both trigger and exile replacement under Dress Down', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Magar of the Magic Strings', 'magar')
    game.put(1, 'Lightning Bolt', 'gy-bolt', 'graveyardCards')
    game.act('magar', { targetCardId: 'gy-bolt' })
    game.run('Unsummon', { targetCardId: 'gy-bolt' })
    expect(game.find('gy-bolt')).toBeFalsy()
    expect(game.seats[0].exileCards.some((c: any) => c.id === 'gy-bolt')).toBe(true)

    const game2 = familyTable(cards) as any
    game2.put(1, 'Magar of the Magic Strings', 'magar')
    game2.put(1, 'Lightning Bolt', 'gy-bolt', 'graveyardCards')
    game2.act('magar', { targetCardId: 'gy-bolt' })
    replaceState(game2, advanceTurnWithCombat(game2.seats, game2.state))
    replaceState(game2, advanceTurnWithCombat(game2.seats, game2.state))
    // Opponent flashes in Dress Down before combat damage
    expect(game2.cast('Dress Down', {}, {}, 2).ok).toBe(true)
    game2.drain()
    startDeclareAttackers(game2, 1)
    declareAttacker(game2.seats, game2.state, 1, 'gy-bolt', 2)
    game2.state.attackersFinalized = true
    game2.state.step = 'combatDamage'
    resolveCombatDamage(game2.seats, game2.state, getBattlefieldTriggeredAbilities)
    expect(game2.state.stack.length).toBe(0)
    game2.kill('gy-bolt')
    game2.drain()
    expect(game2.seats[0].graveyardCards.some((c: any) => c.id === 'gy-bolt')).toBe(true)
    expect(game2.seats[0].exileCards.some((c: any) => c.id === 'gy-bolt')).toBe(false)
  })
})

describe('Eureka rules', () => {
  it('allows declining on round 1 and putting on round 2, and rejects Sorcery//Land MDFCs', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'p1a', 'handCards')
    game.put(1, 'Hill Giant', 'p1b', 'handCards')
    game.put(1, 'Bala Ged Recovery // Bala Ged Sanctuary', 'mdfc', 'handCards')
    game.put(2, 'Forest', 'p2a', 'handCards')
    game.run('Eureka', {}, {}, [['p1a'], [], ['p1b'], ['p2a']])
    expect(game.find('p1a')).toBeTruthy()
    expect(game.find('p1b')).toBeTruthy()
    expect(game.find('p2a')).toBeTruthy()
    expect(game.find('mdfc')).toBeFalsy()
  })

  it('applies static/replacement effects (Imposing Sovereign) mid-Eureka, defers ETB triggers and SBAs, and respects reversed turn order', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Imposing Sovereign', 'sov', 'handCards')
    game.put(2, 'Grizzly Bears', 'bear', 'handCards')
    game.run('Eureka', {}, {}, [['sov'], ['bear']])
    expect(game.find('bear')?.rotation).toBe(90)

    // ETB triggers wait until Eureka finishes resolving
    const game2 = familyTable(cards) as any
    game2.put(1, 'Elvish Visionary', 'vis', 'handCards')
    game2.put(2, 'Grizzly Bears', 'bear', 'handCards')
    game2.seats[0].mainDeck.push({ id: 'drawn1', name: 'Forest', type_line: 'Basic Land — Forest' })
    game2.cast('Eureka')
    game2.resolve()
    resolvePendingKeywordChoice(game2.seats, game2.state, 1, { values: ['vis'], cardIds: ['vis'] }, getBattlefieldTriggeredAbilities)
    expect(game2.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(game2.seats[0].handCards.some((c: any) => c.id === 'drawn1')).toBe(false)
    resolvePendingKeywordChoice(game2.seats, game2.state, 2, { values: ['bear'], cardIds: ['bear'] }, getBattlefieldTriggeredAbilities)
    game2.drain()
    expect(game2.seats[0].handCards.some((c: any) => c.id === 'drawn1')).toBe(true)

    // SBAs do not run mid-Eureka
    const game3 = familyTable(cards) as any
    game3.put(1, 'Force of Savagery', 'fos', 'handCards')
    game3.put(1, 'Glorious Anthem', 'anthem', 'handCards')
    game3.run('Eureka', {}, {}, [['fos'], ['anthem']])
    expect(game3.find('fos')).toBeTruthy()
    expect(game3.find('anthem')).toBeTruthy()

    // Reversed turn order (Aeon Engine)
    const game4 = familyTable(cards) as any
    addSeat(game4, 3)
    game4.state.turnOrderReversed = true
    game4.put(1, 'Grizzly Bears', 'p1', 'handCards')
    game4.put(2, 'Forest', 'p2', 'handCards')
    game4.put(3, 'Island', 'p3', 'handCards')
    game4.cast('Eureka')
    game4.resolve()
    expect(game4.state.pendingKeywordChoice?.chooserSeatId).toBe(1)
    game4.answer(1, { values: ['p1'], cardIds: ['p1'] })
    expect(game4.state.pendingKeywordChoice?.chooserSeatId).toBe(3)
    game4.answer(3, { values: ['p3'], cardIds: ['p3'] })
    expect(game4.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
  })
})

describe('Aeon Engine rules', () => {
  it('enters tapped, exiles as cost, reverses 3-player turn and priority order, and persists across save/load', () => {
    const game = familyTable(cards) as any
    addSeat(game, 3)
    game.cast('Aeon Engine')
    game.drain()
    const eng = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Aeon Engine')
    expect(eng).toBeTruthy()
    expect(eng.rotation).toBe(90)
    expect(activateLandAbility(game.seats, game.state, 1, eng.id, 0).ok).toBe(false)
    eng.rotation = 0
    const act = activateLandAbility(game.seats, game.state, 1, eng.id, 0)
    expect(act.ok, act.error).toBe(true)
    expect(game.find(eng.id)).toBeFalsy()
    expect(game.seats[0].exileCards.some((c: any) => c.id === eng.id)).toBe(true)
    expect(game.state.turnOrderReversed).not.toBe(true)
    game.drain()
    expect(game.state.turnOrderReversed).toBe(true)

    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.state.step = 'precombatMain'
    game.state.passedPrioritySeatIds = []
    const p1 = passPriority(game.seats, game.state, 1)
    expect(p1.ok).toBe(true)
    expect(p1.turnState.prioritySeatId).toBe(3)
    const p3 = passPriority(game.seats, p1.turnState, 3)
    expect(p3.ok).toBe(true)
    expect(p3.turnState.prioritySeatId).toBe(2)

    const t2 = advanceTurnWithCombat(game.seats, game.state)
    expect(t2.activeSeatId).toBe(3)
    const t3 = advanceTurnWithCombat(game.seats, t2)
    expect(t3.activeSeatId).toBe(2)
    const t4 = advanceTurnWithCombat(game.seats, t3)
    expect(t4.activeSeatId).toBe(1)

    const saved = serializeTurnStateForSave(game.state)
    const restored = hydrateSavedTurnState(saved, game.seats)
    expect(restored.turnOrderReversed).toBe(true)
  })
})
