import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinitions,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import {
  advanceCombatStep,
  declareAttacker,
  declareBlocker,
  passPriority,
} from '../server/combat-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount, adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import { performDrawEvent } from '../server/rules-state.mjs'
import { activateLandAbility, activateManaAbility, castSpell } from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const P13_NAMES = [
  "Beverly Crusher, Ship's Doctor",
  'Captain Jonathan Archer',
  "Chief Miles O'Brien",
  'Data, Exploring Humanity',
  'Data, Professor of Humanities',
  'Dr. Pulaski, Cynical Clinician',
  'Galvanizing Tenor',
  'Hoshi Sato, Exolinguist',
  'Infinite Diversity',
  'Jean-Luc Picard, Luminary',
  'Jean-Luc, Mon Capitaine',
  'Julian Bashir, Frontier Doctor',
  'Korok, Liberated Rage',
  'Kurn, Son of Mogh',
  'Martok, Hero of the Empire',
  'Own the Day',
  'Reg Barclay, Fidgety Fantasist',
  'Rite of Ascension',
  'Ro Laren, Double Agent',
  'Rom and Leeta, Unlikely Pair',
  'Saavik, Stoic Student',
  'Sarek, Federation Ambassador',
  'Starfleet Academy',
  'The Beacon of Kahless',
  'Tom Paris, Risk-Taker',
  'Vic Fontaine, One Night Only',
  'Worf, Defiant Commander',
  'Worf, Son of Mogh',
]

const HELPER_NAMES = [
  'Grizzly Bears',
  'Hill Giant',
  'Memnite',
  'Sol Ring',
  'Shock',
  'Lightning Bolt',
  'Plains',
  'Island',
  'Mountain',
  'Forest',
  'Faerie Miscreant',
  'Lumen-Class Frigate',
  'U.S.S. Enterprise-D, Galaxy-Class',
  'Assimilation Assessor',
  'Mistwalker',
  'Aberrant Mind Sorcerer',
  'Abomination, World Ravager',
  'Advance Scout',
  'Adéwalé, Breaker of Chains',
  'Aerith, Last Ancient',
  'Elvish Visionary',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...P13_NAMES, ...HELPER_NAMES])
}, 30_000)

function addThirdSeat(game: any) {
  const copy = (name: string, id: string) => ({
    ...structuredClone(cards.get(name)),
    id,
    ownerSeatId: 3,
    rotation: 0,
    damageMarked: 0,
    x: 0,
    y: 0,
    enteredTurnNumber: 0,
  })
  game.seats.push({
    id: 3,
    resumeToken: 'seat-3',
    lifeTotal: 20,
    occupied: true,
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: [1, 2, 3, 4].map((i) => copy('Island', `deck-3-${i}`)),
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
  })
  return game.seats[2]
}

function drawOne(game: any, seatId = 1) {
  const res: any = performDrawEvent(game.seats, game.state, seatId, 1, null)
  expect(res.ok, res.error).toBe(true)
  game.trigger(res.events ?? [])
  return res
}

function putDeck(game: any, seatId: number, name: string, id: string, onTop = true) {
  const seat = game.seats[seatId - 1]
  const card = {
    ...structuredClone(cards.get(name)),
    id,
    ownerSeatId: seatId,
    rotation: 0,
    damageMarked: 0,
    x: 0,
    y: 0,
    enteredTurnNumber: 0,
  }
  if (onTop) seat.mainDeck.push(card)
  else seat.mainDeck.unshift(card)
  return card
}

function syncTurnState(game: any, next: any) {
  if (next && next !== game.state) {
    for (const k of Object.keys(game.state)) delete game.state[k]
    Object.assign(game.state, next)
  }
}

function advanceToNextTurn(game: any) {
  game.step('endStep', game.state.activeSeatId)
  Object.assign(game.state, { step: 'cleanup', prioritySeatId: game.state.activeSeatId, attackers: [], blockers: [] })
  const adv: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
  expect(adv.ok, adv.error).toBe(true)
  syncTurnState(game, adv.turnState)
}

function declareMultiAttackers(game: any, attacks: Array<{ cardId: string; defenderSeatId: number }>) {
  game.step('beginningOfCombat', 1)
  expect(game.state.step).toBe('declareAttackers')
  game.state.attackers = []
  game.state.blockers = []
  for (const a of attacks) {
    const res: any = declareAttacker(game.seats, game.state, 1, a.cardId, a.defenderSeatId)
    expect(res.ok, res.error).toBe(true)
    if (res.turnState && res.turnState !== game.state) {
      for (const k of Object.keys(game.state)) delete game.state[k]
      Object.assign(game.state, res.turnState)
    }
  }
  for (let guard = 0; guard < game.seats.length; guard += 1) {
    const res: any = passPriority(game.seats, game.state, game.state.prioritySeatId, getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    if (res.turnState && res.turnState !== game.state) {
      for (const k of Object.keys(game.state)) delete game.state[k]
      Object.assign(game.state, res.turnState)
    }
    if (game.state.pendingKeywordChoice || game.state.stack.length > 0) break
  }
}

describe('TRK/TRC Stage B Package P13: Ability Words (28 cards)', () => {
  it("1. Beverly Crusher, Ship's Doctor: triggers only on 2nd draw each turn and puts +1/+1 counters on up to 3 target creatures", () => {
    const game = familyTable(cards) as any
    const bev = game.put(1, "Beverly Crusher, Ship's Doctor", 'bev')
    const c1 = game.put(1, 'Grizzly Bears', 'c1')
    const c2 = game.put(1, 'Hill Giant', 'c2')
    const opp = game.put(2, 'Memnite', 'opp-c')

    // 1st draw: does not trigger
    drawOne(game, 1)
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.state.stack).toHaveLength(0)

    // 2nd draw: triggers and lets us target up to 3 creatures (including opponents')
    drawOne(game, 1)
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    game.drain([[c1.id, c2.id, opp.id]])
    expect(c1.plusOneCounters).toBe(1)
    expect(c2.plusOneCounters).toBe(1)
    expect(opp.plusOneCounters).toBe(1)
    expect(bev.plusOneCounters ?? 0).toBe(0)

    // 3rd draw: does not trigger again this turn
    drawOne(game, 1)
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.state.stack).toHaveLength(0)
  })

  it('2. Captain Jonathan Archer: creates legendary Porthos token on ETB; sorcery-only Federation pump excludes Borg', () => {
    const game = familyTable(cards) as any
    const archer = game.enter('Captain Jonathan Archer', 'archer')
    game.drain()

    const porthos = game.tokens(1, 'Porthos')[0]
    expect(porthos).toBeDefined()
    expect(porthos.type_line).toContain('Legendary')
    expect(porthos.type_line).toContain('Dog')
    expect(Number(porthos.power)).toBe(1)
    expect(Number(porthos.toughness)).toBe(1)

    // Add a Borg creature (Korok: Klingon Borg) — must NOT count for Federation!
    game.put(1, 'Korok, Liberated Rage', 'korok-borg')
    // Non-Borg types: Human, Officer (Archer) + Dog (Porthos) = 3 distinct types

    // Archer entered this turn, so tap ability is summoning-sick until next turn (CR 302.6)
    const summoningSick = game.activate(archer.id, { index: 0, targetCardId: porthos.id })
    expect(summoningSick.ok).toBe(false)

    // Clear summoning sickness (next turn)
    game.state.cardsEnteredOrChangedControlThisTurn = []
    archer.enteredTurnNumber = 0

    // Instant-speed activation rejected during combat
    game.state.step = 'declareAttackers'
    const badTiming = game.activate(archer.id, { index: 0, targetCardId: porthos.id })
    expect(badTiming.ok).toBe(false)

    // Sorcery speed during main phase succeeds: Porthos (1/1) gets +3/+3 -> 4/4
    game.state.step = 'precombatMain'
    game.act(archer.id, { index: 0, targetCardId: porthos.id })
    const view = game.view(porthos)
    expect(view.power).toBe(4)
    expect(view.toughness).toBe(4)
  })

  it("3. Chief Miles O'Brien: doubles each kind of counter on target artifact or creature you control (cannot target opponent's)", () => {
    const game = familyTable(cards) as any
    game.put(1, "Chief Miles O'Brien", 'obrien')
    const ship = game.put(1, 'Lumen-Class Frigate', 'my-ship')
    adjustPermanentCounter(ship, 'charge', 2)
    adjustPermanentCounter(ship, '+1/+1', 3)
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    adjustPermanentCounter(oppBears, '+1/+1', 2)

    drawOne(game, 1)
    drawOne(game, 1)
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    const offered = game.offered()
    expect(offered).toContain(ship.id)
    expect(offered).not.toContain(oppBears.id)

    game.drain([ship.id])
    expect(getCounterAmount(ship, 'charge')).toBe(4)
    expect(getCounterAmount(ship, '+1/+1')).toBe(6)
  })

  it('4. Data, Exploring Humanity: triggers on 2nd draw to discover 4 (casts MV<=4 nonland free or puts in hand)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Data, Exploring Humanity', 'data-exp')
    game.seats[0].mainDeck = []
    // Bottom-to-top: Grizzly Bears (MV 2), Hill Giant (MV 4 -> no, MV 4 is <=4! Let's put MV 5 on top to skip, then MV 2 to hit, then 2 draw cards)
    putDeck(game, 1, 'Grizzly Bears', 'hit-bears', true)
    putDeck(game, 1, 'Data, Exploring Humanity', 'skip-mv5', true)
    putDeck(game, 1, 'Plains', 'skip-land', true)
    putDeck(game, 1, 'Island', 'draw-2', true)
    putDeck(game, 1, 'Island', 'draw-1', true)

    drawOne(game, 1)
    drawOne(game, 1)
    // Discover 4 skips Plains (land) and Data (MV 5), hits Grizzly Bears (MV 2) and opens pendingDiscover
    game.drain()
    expect(game.seats[0].pendingDiscover?.card?.id).toBe('hit-bears')
    const discovered = game.seats[0].pendingDiscover.card
    const castDisc = castSpell(
      game.seats, game.state, 1, discovered.id, getCardSpellDefinition(discovered),
      {}, getBattlefieldTriggeredAbilities, { sourceZone: 'discover' },
    ) as any
    expect(castDisc.ok, castDisc.error).toBe(true)
    game.drain()
    expect(game.find('hit-bears')).toBeDefined()
    expect(game.seatOf('hit-bears')).toBe(1)
  })

  it('5. Data, Professor of Humanities: creates two 1/1 blue Faerie tokens with flying on 2nd draw', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Data, Professor of Humanities', 'data-prof')

    drawOne(game, 1)
    expect(game.tokens(1, 'Faerie')).toHaveLength(0)

    drawOne(game, 1)
    game.drain()
    const faeries = game.tokens(1, 'Faerie')
    expect(faeries).toHaveLength(2)
    expect(game.view(faeries[0]).keywords).toContain('Flying')
    expect(faeries[0].colors).toEqual(['U'])
  })

  it('6. Dr. Pulaski, Cynical Clinician: gains 4 life on 2nd draw only', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Dr. Pulaski, Cynical Clinician', 'pulaski')

    drawOne(game, 1)
    expect(game.seats[0].lifeTotal).toBe(20)
    drawOne(game, 1)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(24)
    drawOne(game, 1)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(24)
  })

  it('7. Galvanizing Tenor: Battlefront attack trigger goads up to X target creatures for X=2 opponents attacked', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    const tenor = game.put(1, 'Galvanizing Tenor', 'tenor')
    const ally = game.put(1, 'Grizzly Bears', 'ally')
    const opp2c = game.put(2, 'Grizzly Bears', 'opp2-c')
    const opp3c = game.put(3, 'Hill Giant', 'opp3-c')
    const extraC = game.put(3, 'Memnite', 'extra-c')

    declareMultiAttackers(game, [
      { cardId: tenor.id, defenderSeatId: 2 },
      { cardId: ally.id, defenderSeatId: 3 },
    ])
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    // Max targets is 2 (cannot choose 3)
    expect(game.state.pendingKeywordChoice.decision?.max).toBe(2)

    game.drain([[opp2c.id, opp3c.id]])
    // Verify real goad behavior (CR 701.38): on seat 2's turn, goaded opp2c cannot attack goader (seat 1) while seat 3 is attackable
    advanceToNextTurn(game)
    game.step('beginningOfCombat', 2)
    game.state.attackers = []
    game.state.blockers = []
    const badAttack: any = declareAttacker(game.seats, game.state, 2, opp2c.id, 1)
    expect(badAttack.ok).toBe(false)
    const okAttack: any = declareAttacker(game.seats, game.state, 2, opp2c.id, 3)
    expect(okAttack.ok, okAttack.error).toBe(true)
    // Verify opp3c is goaded and extraC is NOT goaded on seat 3's turn
    advanceToNextTurn(game)
    game.step('beginningOfCombat', 3)
    game.state.attackers = []
    game.state.blockers = []
    const goadedOpp3: any = declareAttacker(game.seats, game.state, 3, opp3c.id, 1)
    expect(goadedOpp3.ok).toBe(false)
    const ungoadedExtra: any = declareAttacker(game.seats, game.state, 3, extraC.id, 1)
    expect(ungoadedExtra.ok, ungoadedExtra.error).toBe(true)
  })

  it('8. Hoshi Sato, Exolinguist: looks at top X cards (Federation), puts 1 into hand and rest on bottom', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears') // Bear (1)
    game.put(1, 'Korok, Liberated Rage', 'borg') // Borg excluded!
    game.seats[0].mainDeck = []
    putDeck(game, 1, 'Plains', 'bottom-card', true)
    putDeck(game, 1, 'Shock', 'top-3', true)
    putDeck(game, 1, 'Lightning Bolt', 'top-2', true)
    putDeck(game, 1, 'Sol Ring', 'top-1', true)

    // Hoshi Sato (Human, Scientist) + Grizzly Bears (Bear) = 3 distinct non-Borg types -> looks at top 3
    game.enter('Hoshi Sato, Exolinguist', 'hoshi')
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    const offered = game.offered()
    expect(offered).toHaveLength(3)
    expect(offered).toContain('top-1')
    expect(offered).toContain('top-2')
    expect(offered).toContain('top-3')
    expect(offered).not.toContain('bottom-card')

    game.drain([['top-2']])
    expect(game.zone(1, 'handCards')).toContain('top-2')
    expect(game.zone(1, 'mainDeck')).toContain('top-1')
    expect(game.zone(1, 'mainDeck')).toContain('top-3')
    expect(game.zone(1, 'mainDeck')).toHaveLength(3)
  })

  it('9. Infinite Diversity: exiles target instant/sorcery from your graveyard, copies it X times (Federation), casts copies free, exiles self', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears') // Bear (1)
    game.put(1, 'Captain Jonathan Archer', 'archer') // Human, Officer (+2 = 3)
    game.put(1, 'Assimilation Assessor', 'borg') // Borg excluded!
    const shock = game.put(1, 'Shock', 'gy-shock', 'graveyardCards')

    // Cast Infinite Diversity targeting Shock in graveyard; X = 3 copies -> cast 2, decline 3rd
    const castRes = game.cast('Infinite Diversity', { targetCardId: shock.id })
    expect(castRes.ok, castRes.error).toBe(true)
    game.resolve()
    // Should offer casting copy of Shock
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    // Cast 1st copy -> target seat 2
    game.answer(1, { value: 'cast:0' })
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    // Cast 2nd copy
    game.answer(1, { value: 'cast:0' })
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    // Decline 3rd copy
    game.answer(1, { value: '__done__' })

    // Both Infinite Diversity and Shock are in exile
    expect(game.zone(1, 'exileCards')).toContain(shock.id)
    expect(game.zone(1, 'exileCards')).toContain('Infinite Diversity-spell')
    expect(game.zone(1, 'graveyardCards')).not.toContain('Infinite Diversity-spell')
    // 2 copies of Shock are on the stack (or resolve them)
    expect(game.state.stack.filter((s: any) => s.cardSnapshot?.name === 'Shock')).toHaveLength(2)
  })

  it('10. Jean-Luc Picard, Luminary: draws on other historic MV>=3 ETB; Seek out puts +1/+1 on up to 1 other creature & 2 charge on up to 1 Spacecraft', () => {
    const game = familyTable(cards) as any
    const picard = game.put(1, 'Jean-Luc Picard, Luminary', 'picard')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const lowShip = game.enter('Lumen-Class Frigate', 'low-ship') // MV 2 historic -> should NOT trigger
    expect(game.stacked(picard.id)).toBe(0)

    const handBefore = game.seats[0].handCards.length
    const enterprise = game.enter('U.S.S. Enterprise-D, Galaxy-Class', 'enterprise') // MV 3 historic -> triggers draw (#1)!
    expect(game.stacked(picard.id)).toBe(1)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    // Non-historic MV>=3 (Hill Giant MV 4) does NOT trigger
    game.enter('Hill Giant', 'giant')
    expect(game.stacked(picard.id)).toBe(0)

    // 2nd draw triggers Seek out with two optional target groups (cannot target Picard himself for group 1)
    drawOne(game, 1)
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    expect(game.offered()).not.toContain(picard.id)
    expect(game.offered()).toContain(bears.id)
    game.drain([bears.id, enterprise.id])
    expect(getCounterAmount(bears, '+1/+1')).toBe(1)
    expect(getCounterAmount(enterprise, 'charge')).toBe(2)
    expect(getCounterAmount(lowShip, 'charge')).toBe(0)
  })

  it('11. Jean-Luc, Mon Capitaine: Faeries enter with +1/+1 counters equal to non-Borg creature types already controlled', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Jean-Luc, Mon Capitaine', 'mon-cap') // Human, Officer (2)
    game.put(1, 'Grizzly Bears', 'bears') // Bear (+1 = 3)
    game.put(1, 'Korok, Liberated Rage', 'borg') // Borg excluded!
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Cast Faerie Miscreant -> enters with 3 +1/+1 counters (does NOT count its own Faerie type because "already control")
    game.run('Faerie Miscreant')
    const faerie = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Faerie Miscreant')
    expect(faerie).toBeDefined()
    expect(faerie.plusOneCounters).toBe(3)

    // Non-Faerie (Hill Giant) enters with 0 counters
    game.run('Hill Giant')
    const giant = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Hill Giant')
    expect(giant.plusOneCounters ?? 0).toBe(0)
  })

  it('12. Julian Bashir, Frontier Doctor: Seek out adds +1/+1 counter; attack returns graveyard creature with MV <= power', () => {
    const game = familyTable(cards) as any
    const bashir = game.put(1, 'Julian Bashir, Frontier Doctor', 'bashir') // 1/1
    const memnite = game.put(1, 'Memnite', 'gy-memnite', 'graveyardCards') // MV 0
    const bears = game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards') // MV 2
    const giant = game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards') // MV 4

    // 2nd draw puts +1/+1 counter -> Bashir becomes 2/2
    drawOne(game, 1)
    drawOne(game, 1)
    game.drain()
    expect(bashir.plusOneCounters).toBe(1)
    expect(game.view(bashir).power).toBe(2)

    // Attack: can target Memnite (MV 0) and Grizzly Bears (MV 2), CANNOT target Hill Giant (MV 4)
    game.attack(bashir.id)
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    const offered = game.offered()
    expect(offered).toContain(memnite.id)
    expect(offered).toContain(bears.id)
    expect(offered).not.toContain(giant.id)

    game.drain([bears.id])
    expect(game.seatOf(bears.id)).toBe(1)
    expect(game.zone(1, 'graveyardCards')).not.toContain(bears.id)
  })

  it('13. Korok, Liberated Rage: Battlefront attack trigger gives creatures you control +X/+X for X=2 opponents attacked', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    const korok = game.put(1, 'Korok, Liberated Rage', 'korok') // 2/2
    const bears = game.put(1, 'Grizzly Bears', 'bears') // 2/2
    const opp = game.put(2, 'Grizzly Bears', 'opp-bears')

    declareMultiAttackers(game, [
      { cardId: korok.id, defenderSeatId: 2 },
      { cardId: bears.id, defenderSeatId: 3 },
    ])
    game.drain()

    expect(game.view(korok).power).toBe(4)
    expect(game.view(korok).toughness).toBe(4)
    expect(game.view(bears).power).toBe(4)
    expect(game.view(bears).toughness).toBe(4)
    expect(game.view(opp).power).toBe(2)
  })

  it('14. Kurn, Son of Mogh: Battlefront attack trigger draws X cards and loses X life for X=2 opponents attacked', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    const kurn = game.put(1, 'Kurn, Son of Mogh', 'kurn')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const handBefore = game.seats[0].handCards.length

    declareMultiAttackers(game, [
      { cardId: kurn.id, defenderSeatId: 2 },
      { cardId: bears.id, defenderSeatId: 3 },
    ])
    game.drain()

    expect(game.seats[0].handCards.length).toBe(handBefore + 2)
    expect(game.seats[0].lifeTotal).toBe(18)
  })

  it('15. Martok, Hero of the Empire: Whenever you attack, puts +1/+1 counter on up to X controlled creatures (X=2, excludes opponent creatures)', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    const martok = game.put(1, 'Martok, Hero of the Empire', 'martok')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const giant = game.put(1, 'Hill Giant', 'giant')
    const opp = game.put(2, 'Grizzly Bears', 'opp-bears')

    declareMultiAttackers(game, [
      { cardId: bears.id, defenderSeatId: 2 },
      { cardId: giant.id, defenderSeatId: 3 },
    ])
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    expect(game.state.pendingKeywordChoice.decision?.max).toBe(2)
    expect(game.offered()).not.toContain(opp.id)

    game.drain([[martok.id, bears.id]])
    expect(martok.plusOneCounters).toBe(1)
    expect(bears.plusOneCounters).toBe(1)
    expect(giant.plusOneCounters ?? 0).toBe(0)
  })

  it('16. Own the Day: Battlefront cost reduction (verified via getZoneSpellSummary), untaps attackers, adds extra combat+main only during main phase', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    const c1 = game.put(1, 'Grizzly Bears', 'c1')
    const c2 = game.put(1, 'Hill Giant', 'c2')
    const idle = game.put(1, 'Memnite', 'idle')
    idle.rotation = 90

    declareMultiAttackers(game, [
      { cardId: c1.id, defenderSeatId: 2 },
      { cardId: c2.id, defenderSeatId: 3 },
    ])
    expect(c1.rotation).toBe(90)
    expect(c2.rotation).toBe(90)

    // Move to postcombatMain and check getZoneSpellSummary & Battlefront cost reduction ({4}{R}{R} - {2} = {2}{R}{R})
    game.state.step = 'postcombatMain'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    const ownCard = game.put(1, 'Own the Day', 'own-hand', 'handCards')
    const summary = getZoneSpellSummary(ownCard, game.seats, game.state, game.seats[0], 'hand')
    expect(summary?.speed).toBe('sorcery')

    // Insufficient mana {1}{R}{R} is rejected
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 1 }
    const tooLittle: any = castSpell(game.seats, game.state, 1, ownCard.id, getCardSpellDefinition(ownCard), {}, getBattlefieldTriggeredAbilities)
    expect(tooLittle.ok).toBe(false)

    // Pay exact reduced cost {2}{R}{R}
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 2 }
    const castRes: any = castSpell(game.seats, game.state, 1, ownCard.id, getCardSpellDefinition(ownCard), {}, getBattlefieldTriggeredAbilities)
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()

    // Attackers untap; idle tapped creature stays tapped; advancing out of postcombatMain enters the extra combat phase, then an extra main phase
    expect(c1.rotation).toBe(0)
    expect(c2.rotation).toBe(0)
    expect(idle.rotation).toBe(90)
    game.step('postcombatMain', 1)
    expect(game.state.step).toBe('beginningOfCombat')
    game.step('endOfCombat', 1)
    expect(game.state.step).toBe('postcombatMain')
  })

  it('17. Reg Barclay, Fidgety Fantasist: Seek out creates nonlegendary Illusion artifact haste copy of another controlled creature and exiles it at next end step', () => {
    const game = familyTable(cards) as any
    const reg = game.put(1, 'Reg Barclay, Fidgety Fantasist', 'reg')
    const archer = game.put(1, 'Captain Jonathan Archer', 'archer')
    const opp = game.put(2, 'Grizzly Bears', 'opp-bears')

    drawOne(game, 1)
    drawOne(game, 1)
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    const offered = game.offered()
    expect(offered).toContain(archer.id)
    expect(offered).not.toContain(reg.id)
    expect(offered).not.toContain(opp.id)

    game.drain([archer.id])
    const copy = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Captain Jonathan Archer')
    expect(copy).toBeDefined()
    const view = game.view(copy)
    expect(view.typeLine).not.toMatch(/\bLegendary\b/)
    expect(view.typeLine).toMatch(/\bArtifact\b/)
    expect(view.typeLine).toMatch(/\bIllusion\b/)
    expect(view.keywords).toContain('Haste')

    // At beginning of next end step, the token is exiled
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.find(copy.id)).toBeUndefined()
  })

  it('18. Rite of Ascension: Whenever you attack, creates X tapped & attacking 2/1 red Klingon Warrior tokens with haste (X=2)', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    game.put(1, 'Rite of Ascension', 'rite')
    const c1 = game.put(1, 'Grizzly Bears', 'c1')
    const c2 = game.put(1, 'Hill Giant', 'c2')

    declareMultiAttackers(game, [
      { cardId: c1.id, defenderSeatId: 2 },
      { cardId: c2.id, defenderSeatId: 3 },
    ])
    game.drain()

    const warriors = game.tokens(1, 'Klingon Warrior')
    expect(warriors).toHaveLength(2)
    for (const w of warriors) {
      expect(w.rotation).toBe(90)
      expect(Number(w.power)).toBe(2)
      expect(Number(w.toughness)).toBe(1)
      expect(game.view(w).keywords).toContain('Haste')
      expect(game.state.attackers.some((a: any) => a.cardId === w.id)).toBe(true)
    }
  })

  it('19. Ro Laren, Double Agent: Seek out deals 2 damage to each opponent; activated ability {1}, {T}, Discard draws a card', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    const ro = game.put(1, 'Ro Laren, Double Agent', 'ro')
    const discardCard = game.put(1, 'Plains', 'discard-plains', 'handCards')

    // Draw #1 via normal draw
    drawOne(game, 1)
    expect(game.seats[1].lifeTotal).toBe(20)
    expect(game.seats[2].lifeTotal).toBe(20)

    // Activate Ro Laren without discard fails
    const badAct = game.activate(ro.id, { index: 0 })
    expect(badAct.ok).toBe(false)

    // Activate Ro Laren with discard draws 2nd card -> triggers Seek out dealing 2 to each opponent!
    const handBefore = game.seats[0].handCards.length
    game.act(ro.id, { index: 0, discardCardId: discardCard.id })
    expect(game.zone(1, 'graveyardCards')).toContain(discardCard.id)
    expect(game.seats[0].handCards.length).toBe(handBefore) // -1 discard +1 draw
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[2].lifeTotal).toBe(18)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('20. Rom and Leeta, Unlikely Pair: Seek out creates two tapped Treasure tokens', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Rom and Leeta, Unlikely Pair', 'rom-leeta')

    drawOne(game, 1)
    expect(game.tokens(1, 'Treasure')).toHaveLength(0)
    drawOne(game, 1)
    game.drain()
    const treasures = game.tokens(1, 'Treasure')
    expect(treasures).toHaveLength(2)
    expect(treasures.every((t: any) => t.rotation === 90)).toBe(true)
  })

  it('21. Saavik, Stoic Student: Flash; Federation ETB deals X damage to target attacking/blocking opponent creature only', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'my-bears') // Bear (1)
    game.put(1, 'Korok, Liberated Rage', 'my-borg') // Borg excluded!
    const oppAttacker = game.put(2, 'Hill Giant', 'opp-att') // 3/3
    const oppAttacker2 = game.put(2, 'Grizzly Bears', 'opp-att-2') // 2/2
    const oppIdle = game.put(2, 'Grizzly Bears', 'opp-idle')
    const myBlocker = game.put(1, 'Elvish Visionary', 'my-blk') // Elf, Shaman (+2 = 3)

    // Seat 2 attacks with oppAttacker & oppAttacker2; seat 1 blocks with myBlocker
    game.step('beginningOfCombat', 2)
    game.state.attackers = []
    game.state.blockers = []
    syncTurnState(game, (declareAttacker(game.seats, game.state, 2, oppAttacker.id, 1) as any).turnState)
    syncTurnState(game, (declareAttacker(game.seats, game.state, 2, oppAttacker2.id, 1) as any).turnState)
    game.pass(2)
    game.pass(1)
    expect(game.state.step).toBe('declareBlockers')
    syncTurnState(game, (declareBlocker(game.seats, game.state, 1, myBlocker.id, oppAttacker.id) as any).turnState)
    game.state.prioritySeatId = 1

    // Flash cast Saavik during combat (adds Vulcan, Advisor -> 5 non-Borg creature types total)
    const castRes = game.cast('Saavik, Stoic Student')
    expect(castRes.ok, castRes.error).toBe(true)
    game.resolve()
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    const offered = game.offered()
    expect(offered).toContain(oppAttacker.id)
    expect(offered).toContain(oppAttacker2.id)
    expect(offered).not.toContain(oppIdle.id)
    expect(offered).not.toContain(myBlocker.id)

    game.drain([oppAttacker.id])
    // 5 damage destroys 3/3 Hill Giant
    expect(game.find(oppAttacker.id)).toBeUndefined()
    expect(game.zone(2, 'graveyardCards')).toContain(oppAttacker.id)
  })

  it('22. Sarek, Federation Ambassador: draws floor(types/5) at beginning of combat; puts two +1/+1 counters on each creature only if >=3 drawn', () => {
    const game = familyTable(cards) as any
    for (let i = 1; i <= 10; i += 1) putDeck(game, 1, 'Island', `sarek-draw-${i}`, true)
    const sarek = game.put(1, 'Sarek, Federation Ambassador', 'sarek') // Vulcan, Advisor (2)
    const c1 = game.put(1, 'Aberrant Mind Sorcerer', 'c1') // Human, Elf, Shaman, Sorcerer (+4 = 6)
    const c2 = game.put(1, 'Abomination, World Ravager', 'c2') // Gamma, Berserker, Villain (+3 = 9)
    const c3 = game.put(1, 'Advance Scout', 'c3') // Soldier, Scout (+2 = 11)
    const c4 = game.put(1, 'Adéwalé, Breaker of Chains', 'c4') // Assassin, Pirate (+2 = 13)
    game.put(1, 'Mistwalker', 'changeling-borg') // Changeling IS a Borg -> excluded from Federation!

    // 13 non-Borg types -> floor(13/5) = 2 draws, NO +1/+1 counters
    const hand1 = game.seats[0].handCards.length
    game.step('precombatMain', 1)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(hand1 + 2)
    expect(sarek.plusOneCounters ?? 0).toBe(0)
    expect(c1.plusOneCounters ?? 0).toBe(0)

    // Add Aerith (Cleric, Druid -> 15 non-Borg types) -> floor(15/5) = 3 draws AND +2/+2 counters on every creature you control
    const c5 = game.put(1, 'Aerith, Last Ancient', 'c5')
    const hand2 = game.seats[0].handCards.length
    game.step('precombatMain', 1)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(hand2 + 3)
    expect(sarek.plusOneCounters).toBe(2)
    expect(c1.plusOneCounters).toBe(2)
    expect(c2.plusOneCounters).toBe(2)
    expect(c3.plusOneCounters).toBe(2)
    expect(c4.plusOneCounters).toBe(2)
    expect(c5.plusOneCounters).toBe(2)
  })

  it('23. Starfleet Academy: taps for {C}, or {5},{T} adds chosen color equal to non-Borg creature types', () => {
    const game = familyTable(cards) as any
    const academy = game.put(1, 'Starfleet Academy', 'academy')
    academy.landRulesDefinitions = getCardLandRulesDefinitions(academy)
    game.put(1, 'Captain Jonathan Archer', 'archer') // Human, Officer (2)
    game.put(1, 'Grizzly Bears', 'bears') // Bear (+1 = 3)
    game.put(1, 'Korok, Liberated Rage', 'borg') // Borg excluded!

    // Basic mana production: {T}: Add {C}
    const cBefore = game.seats[0].manaCounters.colorless
    const tapC: any = activateManaAbility(game.seats, game.state, 1, academy.id, 'colorless')
    expect(tapC.ok, tapC.error).toBe(true)
    expect(game.seats[0].manaCounters.colorless).toBe(cBefore + 1)

    // Untap and activate Federation ability (activatedAbilities[0]): {5}, {T} -> choose blue -> adds 3 blue mana
    academy.rotation = 0
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
    const res: any = activateLandAbility(
      game.seats, game.state, 1, academy.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, 'blue',
    )
    expect(res.ok, res.error).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(3)
    expect(game.seats[0].manaCounters.colorless).toBe(0)
  })

  it('24. The Beacon of Kahless: {T} adds 1 mana of any color; Battlefront {T} adds X of chosen color (0 before attack, 2 after attacking 2 opponents)', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    const beacon = game.put(1, 'The Beacon of Kahless', 'beacon')
    const c1 = game.put(1, 'Grizzly Bears', 'c1')
    const c2 = game.put(1, 'Hill Giant', 'c2')

    // Ability 0: 1 mana of any color
    const greenBefore = game.seats[0].manaCounters.green
    game.act(beacon.id, { index: 0, color: 'green' })
    expect(game.seats[0].manaCounters.green).toBe(greenBefore + 1)

    // Ability 1 before attacking: 0 opponents attacked -> adds 0 mana cleanly
    beacon.rotation = 0
    const redBefore0 = game.seats[0].manaCounters.red
    game.act(beacon.id, { index: 1, color: 'red' })
    expect(game.seats[0].manaCounters.red).toBe(redBefore0)

    // Attack 2 opponents -> Ability 1 adds 2 black mana
    declareMultiAttackers(game, [
      { cardId: c1.id, defenderSeatId: 2 },
      { cardId: c2.id, defenderSeatId: 3 },
    ])
    beacon.rotation = 0
    game.mana()
    const blackBefore = game.seats[0].manaCounters.black
    game.act(beacon.id, { index: 1, color: 'black' })
    expect(game.seats[0].manaCounters.black).toBe(blackBefore + 2)
  })

  it('25. Tom Paris, Risk-Taker: Seek out grants flying, double strike, vigilance, and haste to creatures you control until end of turn', () => {
    const game = familyTable(cards) as any
    const tom = game.put(1, 'Tom Paris, Risk-Taker', 'tom')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const opp = game.put(2, 'Grizzly Bears', 'opp-bears')

    drawOne(game, 1)
    drawOne(game, 1)
    game.drain()

    for (const kw of ['Flying', 'Double Strike', 'Vigilance', 'Haste']) {
      expect(game.view(tom).keywords).toContain(kw)
      expect(game.view(bears).keywords).toContain(kw)
      expect(game.view(opp).keywords).not.toContain(kw)
    }

    // Wears off at end of turn
    advanceToNextTurn(game)
    expect(game.view(bears).keywords).not.toContain('Flying')
    expect(game.view(bears).keywords).not.toContain('Double Strike')
  })

  it('26. Vic Fontaine, One Night Only: Seek out requires 1 or 2 target creatures, giving each +2/+0 and lifelink until end of turn', () => {
    const game = familyTable(cards) as any
    const vic = game.put(1, 'Vic Fontaine, One Night Only', 'vic')
    const bears = game.put(1, 'Grizzly Bears', 'bears')

    drawOne(game, 1)
    drawOne(game, 1)
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    expect(game.state.pendingKeywordChoice.decision?.min).toBe(1)
    expect(game.state.pendingKeywordChoice.decision?.max).toBe(2)

    game.drain([[vic.id, bears.id]])
    expect(game.view(vic).power).toBe(5)
    expect(game.view(vic).toughness).toBe(3)
    expect(game.view(vic).keywords).toContain('Lifelink')
    expect(game.view(bears).power).toBe(4)
    expect(game.view(bears).toughness).toBe(2)
    expect(game.view(bears).keywords).toContain('Lifelink')
  })

  it('27. Worf, Defiant Commander: creates 2/1 red haste Klingon Warrior on ETB; Battlefront attack trigger exiles top X cards playable until end of next turn', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    const worf = game.enter('Worf, Defiant Commander', 'worf')
    game.drain()
    const warrior = game.tokens(1, 'Klingon Warrior')[0]
    expect(warrior).toBeDefined()
    expect(game.view(warrior).keywords).toContain('Haste')

    game.seats[0].mainDeck = []
    putDeck(game, 1, 'Plains', 'stay-in-lib', true)
    const exileSpell = putDeck(game, 1, 'Shock', 'exile-shock', true)
    const exileLand = putDeck(game, 1, 'Mountain', 'exile-mtn', true)

    worf.enteredTurnNumber = 0
    game.state.cardsEnteredOrChangedControlThisTurn = []
    declareMultiAttackers(game, [
      { cardId: worf.id, defenderSeatId: 2 },
      { cardId: warrior.id, defenderSeatId: 3 },
    ])
    game.drain()

    expect(game.zone(1, 'exileCards')).toContain(exileSpell.id)
    expect(game.zone(1, 'exileCards')).toContain(exileLand.id)
    expect(game.zone(1, 'mainDeck')).toContain('stay-in-lib')

    // Exiled Shock is castable from exile via getZoneSpellSummary
    game.state.step = 'postcombatMain'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    const summary = getZoneSpellSummary(exileSpell, game.seats, game.state, game.seats[0], 'exile')
    expect(summary).toBeTruthy()
  })

  it('28. Worf, Son of Mogh: Menace; buffs other Officers +1/+1 (not self); Seek out creates 1/1 red Officer token (buffed to 2/2)', () => {
    const game = familyTable(cards) as any
    const worf = game.put(1, 'Worf, Son of Mogh', 'worf-son') // 3/3 Officer
    const bears = game.put(1, 'Grizzly Bears', 'bears') // 2/2 Bear

    expect(game.view(worf).keywords).toContain('Menace')
    expect(game.view(worf).power).toBe(3)
    expect(game.view(worf).toughness).toBe(3)
    expect(game.view(bears).power).toBe(2)

    drawOne(game, 1)
    drawOne(game, 1)
    game.drain()

    const officer = game.tokens(1, 'Officer')[0]
    expect(officer).toBeDefined()
    expect(officer.colors).toEqual(['R'])
    expect(game.view(officer).power).toBe(2)
    expect(game.view(officer).toughness).toBe(2)
  })
})
