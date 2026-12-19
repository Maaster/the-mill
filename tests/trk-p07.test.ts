import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  getPlayerStatics,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { castSpell, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const P07_NAMES = [
  'Tal Shiar Operative',
  'Targ Wrangler',
  'Tasha Yar, Out of Time',
  'Temporal Conqueror',
  'Tenacious Drone',
  'The Borg Queen',
  'The Caretaker',
  'The Doctor, EMH',
  'The Duras Sisters',
  'The Guardian of Forever',
  'The Traveler',
  'Tribble Cluster',
  'Troi, Winging It',
  'Troubling Tribbles',
  'Tuvok, Chief Tactical Officer',
  'Uhura, Xenolinguist',
  'Una Chin-Riley, Number One',
  'Vash, Freelance Archaeologist',
  'Vexing Drone',
  'Voq, Torchbearer',
  'Võx, Child of the Collective',
  'Wesley Crusher, Starfleet Cadet',
  'Will Riker, First in the Field',
  'Worf, Honor-Bound Warrior',
  'Worf, Intelligence Contractor',
  'Worf, Still Not Merry',
  'Zefram Cochrane, Warp Pioneer',
  'Zero, Incorporeal Sensate',
]

const HELPER_NAMES = [
  'Grizzly Bears',
  'Hill Giant',
  'Savannah Lions',
  'Llanowar Elves',
  'Elite Vanguard',
  'Faerie Seer',
  'Solemn Simulacrum',
  'Ornithopter',
  'Sol Ring',
  'Darksteel Citadel',
  'Lumen-Class Frigate',
  'Boros Charm',
  'Shock',
  'Opt',
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Seven of Nine',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...P07_NAMES, ...HELPER_NAMES])
}, 30_000)

function putLibrary(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.mainDeck.push(card)
  seat.deckCount = seat.mainDeck.length
  return card
}

function putGraveyard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.graveyardCards.push(card)
  seat.graveyardCount = seat.graveyardCards.length
  return card
}

function putHand(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
  return card
}

function addThirdSeat(game: any) {
  const seat3 = {
    ...structuredClone(game.seats[1]),
    id: 3,
    playerName: 'Player 3',
    resumeToken: 'seat-3',
    lifeTotal: 20,
    battlefieldCards: [],
    battlefieldCount: 0,
    handCards: [],
    handCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    mainDeck: [],
    deckCount: 0,
  }
  game.seats.push(seat3)
  return seat3
}

function nextTurn(game: any) {
  // Run endStep -> cleanup (expires temporary control/EOT effects) -> next turn's untap, syncing turnState back onto game.state.
  const sync = (next: any) => {
    for (const key of Object.keys(game.state)) {
      if (!Object.hasOwn(next, key)) delete game.state[key]
    }
    Object.assign(game.state, next)
  }
  Object.assign(game.state, { step: 'endStep', prioritySeatId: game.state.activeSeatId, attackers: [], blockers: [] })
  const toCleanup = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
  expect(toCleanup.ok, toCleanup.error).toBe(true)
  if (toCleanup.turnState) sync(toCleanup.turnState)
  const toNext = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
  expect(toNext.ok, toNext.error).toBe(true)
  if (toNext.turnState) sync(toNext.turnState)
  refreshBattlefieldRuleEffects(game.seats, game.state)
}

function castDirect(game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const def = getCardSpellDefinition(card)
  return castSpell(
    game.seats, game.state, seatId, card.id, def,
    targets, getBattlefieldTriggeredAbilities, choices,
  ) as any
}

function derived(game: any, card: any) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  return deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state)
}

function drawCardWithTrigger(game: any, seatId: number) {
  const seat = game.seats[seatId - 1]
  const top = seat.mainDeck.pop()
  expect(top).toBeDefined()
  seat.deckCount = seat.mainDeck.length
  seat.handCards.push(top)
  seat.handCount = seat.handCards.length
  game.trigger([{ type: 'card-drawn', seatId, cardId: top.id, count: 1 }])
  return top
}

describe('TRK/TRC Stage B Package P07 — Creatures (part 7/7, 28 cards)', () => {
  it('1. Tal Shiar Operative: attacks choosing deathtouch on a controlled creature (faces dilemma) or surveil 1', () => {
    const game = familyTable(cards) as any
    const op = game.put(1, 'Tal Shiar Operative', 'op')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Seven of Nine', 'seven')
    putLibrary(game, 1, 'Plains', 'lib-1')
    putLibrary(game, 1, 'Island', 'lib-2')
    putLibrary(game, 1, 'Mountain', 'lib-3')
    op.enteredTurnNumber = 0

    // Attack -> choose mode 0 (deathtouch on bears), also triggers Seven of Nine (faced dilemma)
    const handBefore = game.seats[0].handCards.length
    game.attack(op.id)
    expect(game.choice()).toBeTruthy()
    const opts = game.offered()
    const pickedMode = resolvePendingKeywordChoice(
      game.seats, game.state, 1, { value: opts[0] }, getBattlefieldTriggeredAbilities,
    ) as any
    expect(pickedMode.ok, pickedMode.error).toBe(true)
    game.drain([bears.id])

    expect(derived(game, bears).keywords).toContain('Deathtouch')
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    // Next turn: deathtouch wore off; attack choosing mode 1 (Surveil 1 -> put into graveyard)
    nextTurn(game)
    nextTurn(game)
    expect(derived(game, bears).keywords).not.toContain('Deathtouch')
    op.rotation = 0
    putLibrary(game, 1, 'Forest', 'surveil-card')
    putLibrary(game, 1, 'Swamp', 'draw-for-seven')
    game.attack(op.id)
    const modeOpts = game.offered()
    const pickedMode2 = resolvePendingKeywordChoice(
      game.seats, game.state, 1, { value: modeOpts[1] }, getBattlefieldTriggeredAbilities,
    ) as any
    expect(pickedMode2.ok, pickedMode2.error).toBe(true)
    // Resolve Seven of Nine draw + Tal Shiar surveil
    for (let guard = 0; guard < 10 && game.state.stack.length; guard += 1) {
      game.resolve()
      if (game.seats[0].pendingInspection) {
        const res = resolveInspection(game.seats[0], ['graveyard'], [0]) as any
        expect(res.ok, res.error).toBe(true)
        delete game.state.pendingInspectionSeatId
      }
    }
    expect(game.zone(1, 'graveyardCards')).toContain('surveil-card')
  })

  it('2. Targ Wrangler: sacrifices a nonland permanent at your end step only if it attacked this turn', () => {
    const game = familyTable(cards) as any
    const wrangler = game.put(1, 'Targ Wrangler', 'wrangler')
    const ring = game.put(1, 'Sol Ring', 'ring')
    const plains = game.put(1, 'Plains', 'plains')
    wrangler.enteredTurnNumber = 0

    // Did not attack -> end step does NOT trigger
    game.step('postcombatMain', 1)
    expect(game.stacked(wrangler.id)).toBe(0)
    expect(game.find(ring.id)).toBeDefined()
    expect(game.find(plains.id)).toBeDefined()

    // Next turn: attack with Targ Wrangler -> end step triggers and requires sacrificing a nonland permanent (Plains excluded)
    nextTurn(game)
    nextTurn(game)
    wrangler.rotation = 0
    game.attack(wrangler.id)
    game.step('postcombatMain', 1)
    expect(game.stacked(wrangler.id)).toBe(1)
    game.resolve()
    expect(game.choice()).toBeTruthy()
    expect(game.offered()).toContain(ring.id)
    expect(game.offered()).not.toContain(plains.id)
    game.drain([ring.id])
    expect(game.zone(1, 'graveyardCards')).toContain(ring.id)
    expect(game.find(plains.id)).toBeDefined()
  })

  it('3. Tasha Yar, Out of Time: haste, dies impulse-exile until end of next turn, and graveyard exile creates hasty token copy sacrificed at next end step', () => {
    const game = familyTable(cards) as any
    const tasha = game.put(1, 'Tasha Yar, Out of Time', 'tasha')
    const topCard = putLibrary(game, 1, 'Shock', 'top-shock')

    // Dies -> exiles top card playable until end of next turn
    game.kill(tasha.id)
    game.drain()
    expect(game.zone(1, 'exileCards')).toContain(topCard.id)
    expect(topCard.landImpulsePermission?.duration).toBe('endOfNextTurn')
    const exileSummary = getZoneSpellSummary(topCard, game.seats, game.state, game.seats[0], 'exile')
    expect(exileSummary).toBeTruthy()

    // Negative: cannot activate graveyard ability during non-sorcery timing
    game.state.step = 'declareAttackers'
    const badTiming = game.activate(tasha.id, { index: 0 })
    expect(badTiming.ok).toBe(false)

    // Activate from graveyard at sorcery speed -> exiles Tasha, creates token copy with Haste
    game.state.step = 'precombatMain'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.act(tasha.id, { index: 0 })
    expect(game.zone(1, 'exileCards')).toContain(tasha.id)
    const copies = game.tokens(1, 'Tasha Yar, Out of Time')
    expect(copies).toHaveLength(1)
    expect(derived(game, copies[0]).keywords).toContain('Haste')

    // Next end step sacrifices the token copy
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.tokens(1, 'Tasha Yar, Out of Time')).toHaveLength(0)

    // Also works when milled/put straight into graveyard (no prior battlefield LKI)
    const tasha2 = putGraveyard(game, 1, 'Tasha Yar, Out of Time', 'tasha-milled')
    game.state.step = 'precombatMain'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.act(tasha2.id, { index: 0 })
    expect(game.zone(1, 'exileCards')).toContain(tasha2.id)
    expect(game.tokens(1, 'Tasha Yar, Out of Time')).toHaveLength(1)
  })

  it('4. Temporal Conqueror: mills 3 and returns a land from graveyard if able, otherwise creates a Treasure token', () => {
    const game = familyTable(cards) as any
    // Case A: no land in library or graveyard -> creates Treasure
    putLibrary(game, 1, 'Grizzly Bears', 'm1')
    putLibrary(game, 1, 'Hill Giant', 'm2')
    putLibrary(game, 1, 'Shock', 'm3')
    game.run('Temporal Conqueror')
    expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['m1', 'm2', 'm3']))
    expect(game.tokens(1, 'Treasure')).toHaveLength(1)

    // Case B: two lands milled -> mandatory choice returns chosen land to hand, no Treasure
    const game2 = familyTable(cards) as any
    putLibrary(game2, 1, 'Plains', 'm-plains')
    putLibrary(game2, 1, 'Forest', 'm-forest')
    putLibrary(game2, 1, 'Shock', 'm5')
    game2.run('Temporal Conqueror', {}, {}, ['m-forest'])
    expect(game2.zone(1, 'handCards')).toContain('m-forest')
    expect(game2.zone(1, 'graveyardCards')).toContain('m-plains')
    expect(game2.tokens(1, 'Treasure')).toHaveLength(0)
  })

  it('5. Tenacious Drone: creates a 1/1 colorless Borg artifact creature token when it dies', () => {
    const game = familyTable(cards) as any
    const drone = game.put(1, 'Tenacious Drone', 'drone')
    game.kill(drone.id)
    game.drain()

    const borgs = game.tokens(1, 'Borg')
    expect(borgs).toHaveLength(1)
    const d = derived(game, borgs[0])
    expect(d.power).toBe(1)
    expect(d.toughness).toBe(1)
    expect(d.typeLine).toMatch(/\bArtifact\b/)
    expect(d.typeLine).toMatch(/\bCreature\b/)
    expect(d.typeLine).toMatch(/\bBorg\b/)
    expect(d.colors).toEqual([])
  })

  it('6. The Borg Queen: gives artifact creatures +2/+2 and enters/attacks assimilates opponent top creature and bottoms the rest', () => {
    const game = familyTable(cards) as any
    // Opponent library (bottom to top): Hill Giant (deep), Grizzly Bears (first creature), Plains, Island (top)
    putLibrary(game, 2, 'Hill Giant', 'opp-giant')
    putLibrary(game, 2, 'Grizzly Bears', 'opp-bears')
    putLibrary(game, 2, 'Plains', 'opp-plains')
    putLibrary(game, 2, 'Island', 'opp-island')

    // Cast The Borg Queen -> enters trigger targets seat 2
    game.run('The Borg Queen', {}, {}, ['2'])
    const queen = game.seats[0].battlefieldCards.find((c: any) => c.name === 'The Borg Queen')
    expect(queen).toBeDefined()
    // Queen is an artifact creature -> 4/4 + 2/2 = 6/6
    expect(derived(game, queen).power).toBe(6)
    expect(derived(game, queen).toughness).toBe(6)

    // Grizzly Bears assimilated under seat 1: 2/2 + 1/1 counter + 2/2 Queen buff = 5/5 Borg Artifact Creature
    expect(game.seatOf('opp-bears')).toBe(1)
    const assimilatedBears = game.find('opp-bears')
    expect(assimilatedBears.plusOneCounters).toBe(1)
    const bd = derived(game, assimilatedBears)
    expect(bd.typeLine).toMatch(/\bArtifact\b/)
    expect(bd.typeLine).toMatch(/\bBorg\b/)
    expect(bd.typeLine).not.toMatch(/\bBear\b/)
    expect(bd.power).toBe(5)
    expect(bd.toughness).toBe(5)

    // Exiled lands put on bottom of opponent's library; none left in exile
    expect(game.zone(2, 'exileCards')).toEqual([])
    expect(game.zone(2, 'mainDeck')).toEqual(expect.arrayContaining(['opp-plains', 'opp-island', 'opp-giant']))
    expect(game.zone(2, 'mainDeck').at(-1)).toBe('opp-giant')

    // Attacks trigger next turn assimilates Hill Giant
    nextTurn(game)
    nextTurn(game)
    game.attack(queen.id)
    game.drain(['2'])
    expect(game.seatOf('opp-giant')).toBe(1)
    expect(game.find('opp-giant').plusOneCounters).toBe(1)
  })

  it('7. The Caretaker: at each end step if you faced a dilemma, exiles until opponent nonland and offers free cast; does not trigger without dilemma', () => {
    const game = familyTable(cards) as any
    const caretaker = game.put(1, 'The Caretaker', 'caretaker')
    caretaker.keywordValues = { Ward: 2 }
    putLibrary(game, 2, 'Shock', 'opp-shock')
    putLibrary(game, 2, 'Plains', 'opp-land')

    // No dilemma faced -> end step does NOT trigger
    game.step('postcombatMain', 1)
    expect(game.stacked(caretaker.id)).toBe(0)
    expect(game.zone(2, 'exileCards')).toEqual([])

    // Face a dilemma (Boros Charm mode 0)
    game.state.step = 'precombatMain'
    game.run('Boros Charm', { targetSeatId: 2 }, { modeIndexes: [0] })
    expect(game.seats[1].lifeTotal).toBe(16)

    // Advance to end step -> triggers, targets seat 2, resolves -> offers castOffer of opp-shock
    game.step('postcombatMain', 1)
    expect(game.stacked(caretaker.id)).toBe(1)
    // Choose target opponent if asked, then resolve trigger to open castOffer
    if (game.choice()) game.answer(1, { value: '2' })
    game.resolve()
    expect(game.choice()?.decision?.type).toBe('castOffer')
    expect(game.zone(2, 'exileCards')).toContain('opp-land')
    const offeredShock = game.seats[1].exileCards.find((c: any) => c.id === 'opp-shock')
    expect(offeredShock).toBeDefined()
    const freeCast = castSpell(
      game.seats, game.state, 1, offeredShock.id, getCardSpellDefinition(offeredShock),
      { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' },
    ) as any
    expect(freeCast.ok, freeCast.error).toBe(true)
    game.drain()
    expect(game.zone(2, 'exileCards')).toContain('opp-land')
    expect(game.zone(2, 'graveyardCards')).toContain('opp-shock')
    expect(game.seats[1].lifeTotal).toBe(14)
  })

  it('8. The Doctor, EMH: puts +1/+1 counter on target creature then on each controlled creature with any counter', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const lions = game.put(1, 'Savannah Lions', 'lions')
    const giant = game.put(1, 'Hill Giant', 'giant')
    const opp = game.put(2, 'Grizzly Bears', 'opp-bears')
    // Give lions a non-+1/+1 counter (stun counter) to verify "with a counter on it" checks ANY counter
    lions.stunCounters = 1
    opp.plusOneCounters = 1

    // Cast The Doctor targeting bears -> bears gets 1st counter, then both bears (now has counter) and lions (stun counter) get +1/+1; giant (no counter) and opp (opponent's) do not
    game.run('The Doctor, EMH', {}, { hybridManaPayments: ['green', 'white'] }, [bears.id])
    expect(bears.plusOneCounters).toBe(2)
    expect(lions.plusOneCounters).toBe(1)
    expect(giant.plusOneCounters ?? 0).toBe(0)
    expect(opp.plusOneCounters).toBe(1)
  })

  it('9. The Duras Sisters: creates a 2/1 red Klingon Warrior token with haste when it dies', () => {
    const game = familyTable(cards) as any
    const sisters = game.put(1, 'The Duras Sisters', 'sisters')
    game.kill(sisters.id)
    game.drain()

    const toks = game.tokens(1, 'Klingon Warrior')
    expect(toks).toHaveLength(1)
    const d = derived(game, toks[0])
    expect(d.power).toBe(2)
    expect(d.toughness).toBe(1)
    expect(d.colors).toEqual(['R'])
    expect(d.keywords).toContain('Haste')
  })

  it('10. The Guardian of Forever: sacrifices another nontoken creature to return it under owner at next end step, rejects self/tokens, obeys CR 400.7', () => {
    const game = familyTable(cards) as any
    const guardian = game.put(1, 'The Guardian of Forever', 'guardian')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const oppOwned = game.put(1, 'Savannah Lions', 'opp-lions')
    oppOwned.ownerSeatId = 2
    const tok = game.put(1, 'Grizzly Bears', 'tok-bear')
    tok.isToken = true

    // Negative: cannot sacrifice self or a token
    const badSelf = game.activate(guardian.id, { costPayments: [{ cardIds: [guardian.id] }] })
    expect(badSelf.ok).toBe(false)
    const badToken = game.activate(guardian.id, { costPayments: [{ cardIds: [tok.id] }] })
    expect(badToken.ok).toBe(false)

    // Positive: sacrifice opponent-owned creature -> returns under seat 2's control at next end step
    game.act(guardian.id, { costPayments: [{ cardIds: [oppOwned.id] }] })
    expect(game.zone(2, 'graveyardCards')).toContain(oppOwned.id)
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.seatOf(oppOwned.id)).toBe(2)

    // CR 400.7: sacrifice bears, exile it before end step -> does NOT return
    game.state.step = 'precombatMain'
    game.act(guardian.id, { costPayments: [{ cardIds: [bears.id] }] })
    expect(game.zone(1, 'graveyardCards')).toContain(bears.id)
    const idx = game.seats[0].graveyardCards.findIndex((c: any) => c.id === bears.id)
    const [exiled] = game.seats[0].graveyardCards.splice(idx, 1)
    game.seats[0].exileCards.push(exiled)
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.seatOf(bears.id)).toBeUndefined()
    expect(game.zone(1, 'exileCards')).toContain(bears.id)
  })

  it('11. The Traveler: CDA power equals differently named lands you control, toughness stays 3', () => {
    const game = familyTable(cards) as any
    const traveler = game.put(1, 'The Traveler', 'traveler')
    expect(derived(game, traveler).power).toBe(0)
    expect(derived(game, traveler).toughness).toBe(3)

    game.put(1, 'Plains', 'p1')
    game.put(1, 'Plains', 'p2') // duplicate name does not add
    game.put(1, 'Island', 'i1')
    game.put(1, 'Forest', 'f1')
    game.put(2, 'Mountain', 'opp-m') // opponent's land does not count
    expect(derived(game, traveler).power).toBe(3)
    expect(derived(game, traveler).toughness).toBe(3)
  })

  it('12. Tribble Cluster: gets +1/+1 counter at beginning of your combat and dies creating X Tribble tokens (with Can\'t block) for LKI power', () => {
    const game = familyTable(cards) as any
    const cluster = game.put(1, 'Tribble Cluster', 'cluster')

    // Beginning of combat twice -> 1/1 + 2 counters = 3/3
    game.step('precombatMain', 1)
    game.drain()
    expect(cluster.plusOneCounters).toBe(1)

    nextTurn(game)
    // Opponent's beginning of combat does NOT trigger
    game.step('precombatMain', 2)
    game.drain()
    expect(cluster.plusOneCounters).toBe(1)

    nextTurn(game)
    game.step('precombatMain', 1)
    game.drain()
    expect(cluster.plusOneCounters).toBe(2)

    // Dies with power 3 -> creates 3 white 1/1 Tribble tokens that can't block
    game.kill(cluster.id)
    game.drain()
    const tribbles = game.tokens(1, 'Tribble')
    expect(tribbles).toHaveLength(3)
    expect(derived(game, tribbles[0]).keywords).toContain("Can't block")
  })

  it('13. Troi, Winging It: creates a 1/1 blue flying Faerie when an opponent draws during your turn, not on opponent turn', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Troi, Winging It', 'troi')
    putLibrary(game, 2, 'Plains', 'o1')
    putLibrary(game, 2, 'Island', 'o2')

    // Seat 1's turn: opponent draws -> triggers Troi
    drawCardWithTrigger(game, 2)
    game.drain()
    const faeries = game.tokens(1, 'Faerie')
    expect(faeries).toHaveLength(1)
    expect(derived(game, faeries[0]).keywords).toContain('Flying')
    expect(derived(game, faeries[0]).colors).toEqual(['U'])

    // Seat 2's turn: opponent draws -> does NOT trigger Troi
    nextTurn(game)
    drawCardWithTrigger(game, 2)
    game.drain()
    expect(game.tokens(1, 'Faerie')).toHaveLength(1)
  })

  it('14. Troubling Tribbles: cannot block and creates a token copy of itself at your upkeep', () => {
    const game = familyTable(cards) as any
    const tribbles = game.put(1, 'Troubling Tribbles', 'tribbles')
    expect(derived(game, tribbles).keywords).toContain("Can't block")

    game.step('untap', 1)
    game.drain()
    const copies = game.tokens(1, 'Troubling Tribbles')
    expect(copies).toHaveLength(1)
    expect(derived(game, copies[0]).keywords).toContain("Can't block")
  })

  it('15. Tuvok, Chief Tactical Officer: during declare attackers redirects up to two attacking creatures; does not trigger outside declare attackers', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    const a1 = game.put(2, 'Grizzly Bears', 'a1')
    const a2 = game.put(2, 'Hill Giant', 'a2')
    a1.enteredTurnNumber = 0
    a2.enteredTurnNumber = 0

    // Outside declare attackers step -> no trigger
    game.state.step = 'precombatMain'
    game.state.activeSeatId = 1
    game.run('Tuvok, Chief Tactical Officer')
    expect(game.choice()).toBeFalsy()

    // During seat 2's declare attackers step (attacking seat 1): flash Tuvok in, target both a1 & a2, redirect a1 to seat 3 and keep a2 on seat 1
    game.state.activeSeatId = 2
    game.state.step = 'declareAttackers'
    game.state.prioritySeatId = 2
    game.state.attackers = [
      { cardId: a1.id, defenderSeatId: 1, blockerOrder: [] },
      { cardId: a2.id, defenderSeatId: 1, blockerOrder: [] },
    ]
    game.state.prioritySeatId = 1

    const tuvok = putHand(game, 1, 'Tuvok, Chief Tactical Officer', 'tuvok-2')
    const castRes = castDirect(game, 1, tuvok)
    expect(castRes.ok, castRes.error).toBe(true)
    game.trigger(castRes.events ?? [])
    // Resolve Tuvok spell -> Legend Rule asks which Tuvok to keep (tuvok-2), then ETB trigger asks for up to 2 targets [a1, a2], then redirects a1 -> seat:3 and keeps a2 on seat 1
    game.drain(['tuvok-2', [a1.id, a2.id], 'seat:3', '__keep__'])

    const atk1 = game.state.attackers.find((a: any) => a.cardId === a1.id)
    const atk2 = game.state.attackers.find((a: any) => a.cardId === a2.id)
    expect(atk1.defenderSeatId).toBe(3)
    expect(atk2.defenderSeatId).toBe(1)
  })

  it('16. Uhura, Xenolinguist: triggers when a non-Human creature enters (yours or opponent) to pay {1} and draw; ignores Humans', () => {
    const game = familyTable(cards) as any
    const uhura = game.put(1, 'Uhura, Xenolinguist', 'uhura')
    putLibrary(game, 1, 'Plains', 'u1')
    putLibrary(game, 1, 'Island', 'u2')
    putLibrary(game, 1, 'Mountain', 'u3')

    // Human enters -> no trigger
    game.enter('Elite Vanguard', 'human-1', 1)
    expect(game.stacked(uhura.id)).toBe(0)

    // Non-Human opponent creature enters -> pay {1} to draw
    const handBefore = game.seats[0].handCards.length
    game.enter('Grizzly Bears', 'opp-bear', 2)
    expect(game.stacked(uhura.id)).toBe(1)
    game.drain(['pay'])
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    // Decline to pay -> no draw
    game.enter('Savannah Lions', 'my-cat', 1)
    game.drain(['decline'])
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('17. Una Chin-Riley, Number One: triggers when you attack with total creature power >= 8 to give target attacker +2/+0 and first strike', () => {
    const game = familyTable(cards) as any
    const una = game.put(1, 'Una Chin-Riley, Number One', 'una') // 4/5
    const bears = game.put(1, 'Grizzly Bears', 'bears') // 2/2 -> total 6 < 8
    una.enteredTurnNumber = 0
    bears.enteredTurnNumber = 0

    // Total power 6 < 8 -> does NOT trigger
    game.attack(bears.id)
    expect(game.stacked(una.id)).toBe(0)

    // Add another 2/1 (total power 8) -> triggers even if only bears attacks!
    nextTurn(game)
    nextTurn(game)
    bears.rotation = 0
    game.put(1, 'Savannah Lions', 'lions') // 2/1 -> total 4+2+2 = 8
    game.attack(bears.id)
    expect(game.stacked(una.id)).toBe(1)
    game.drain([bears.id])
    const bd = derived(game, bears)
    expect(bd.power).toBe(4)
    expect(bd.toughness).toBe(2)
    expect(bd.keywords).toContain('First Strike')
  })

  it('18. Vash, Freelance Archaeologist: surveils 1 on upkeep and draws when a card leaves your graveyard (once per turn)', () => {
    const game = familyTable(cards) as any
    const vash = game.put(1, 'Vash, Freelance Archaeologist', 'vash')
    putLibrary(game, 1, 'Plains', 'v1')
    putLibrary(game, 1, 'Island', 'v2')
    putLibrary(game, 1, 'Mountain', 'v3')
    putLibrary(game, 1, 'Swamp', 'surveil-top')

    // Upkeep -> surveil 1 -> put into graveyard
    game.step('untap', 1)
    for (let guard = 0; guard < 10 && game.state.stack.length; guard += 1) {
      game.resolve()
      if (game.seats[0].pendingInspection) {
        const res = resolveInspection(game.seats[0], ['graveyard'], [0]) as any
        expect(res.ok, res.error).toBe(true)
        delete game.state.pendingInspectionSeatId
      }
    }
    expect(game.zone(1, 'graveyardCards')).toContain('surveil-top')

    // Put another card in graveyard, then leave graveyard twice in same turn -> draws only ONCE
    putGraveyard(game, 1, 'Forest', 'gy-2')
    const handBefore = game.seats[0].handCards.length
    game.trigger([{ type: 'cards-left-graveyard', seatId: 1, cardIds: ['surveil-top'] }])
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    game.trigger([{ type: 'cards-left-graveyard', seatId: 1, cardIds: ['gy-2'] }])
    expect(game.stacked(vash.id)).toBe(0)
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('19. Vexing Drone: taps target creature an opponent controls on enter', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')

    game.run('Vexing Drone', {}, {}, [oppGiant.id])
    expect(oppGiant.rotation).toBe(90)
    expect(myBears.rotation).toBe(0)
  })

  it('20. Voq, Torchbearer: may enter as copy of a creature card in any graveyard, plus Klingon Spy and Menace', () => {
    const game = familyTable(cards) as any
    const oppGiant = putGraveyard(game, 2, 'Hill Giant', 'gy-giant')

    game.run('Voq, Torchbearer', {}, {}, [oppGiant.id])
    const voq = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Hill Giant')
    expect(voq).toBeDefined()
    const d = derived(game, voq)
    expect(d.power).toBe(3)
    expect(d.toughness).toBe(3)
    expect(d.typeLine).toMatch(/\bGiant\b/)
    expect(d.typeLine).toMatch(/\bKlingon\b/)
    expect(d.typeLine).toMatch(/\bSpy\b/)
    expect(d.keywords).toContain('Menace')

    // Decline copy -> enters as 4/3 Voq with Menace
    const game2 = familyTable(cards) as any
    putGraveyard(game2, 2, 'Hill Giant', 'gy-giant-2')
    game2.run('Voq, Torchbearer', {}, {}, ['decline'])
    const baseVoq = game2.seats[0].battlefieldCards.find((c: any) => c.name === 'Voq, Torchbearer')
    expect(baseVoq).toBeDefined()
    expect(derived(game2, baseVoq).power).toBe(4)
  })

  it('21. Võx, Child of the Collective: grants Undaunted to next artifact creature and next Spacecraft (enters & first main), stacking with opponents and consumed per spell', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game) // 2 opponents -> Undaunted reduces generic cost by 2

    // Cast Võx -> enters trigger grants Undaunted to next artifact creature AND next Spacecraft
    game.run('Võx, Child of the Collective')

    // Cast Solemn Simulacrum ({4}, Artifact Creature) with only 2 generic mana -> succeeds via Undaunted (-2)!
    const sim = putHand(game, 1, 'Solemn Simulacrum', 'sim-1')
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
    const simRes = castDirect(game, 1, sim)
    expect(simRes.ok, simRes.error).toBe(true)
    game.drain()

    // Second artifact creature same turn does NOT get Undaunted (already consumed) -> fails with 2 mana
    const sim2 = putHand(game, 1, 'Solemn Simulacrum', 'sim-2')
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
    const sim2Fail = castDirect(game, 1, sim2)
    expect(sim2Fail.ok).toBe(false)

    // Next Spacecraft spell STILL has its separate Undaunted grant! Lumen-Class Frigate ({1}{W}) costs {W} with 2 opponents!
    const frigate = putHand(game, 1, 'Lumen-Class Frigate', 'frigate-1')
    game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const trigRes = castDirect(game, 1, frigate)
    expect(trigRes.ok, trigRes.error).toBe(true)
    game.drain()

    // Beginning of your next first main phase refreshes both Undaunted grants
    game.seats[0].manaCounters = { white: 10, blue: 10, black: 10, red: 10, green: 10, colorless: 10 }
    putLibrary(game, 1, 'Plains', 'p-draw-1')
    putLibrary(game, 2, 'Plains', 'p-draw-2')
    putLibrary(game, 3, 'Plains', 'p-draw-3')
    nextTurn(game)
    nextTurn(game)
    nextTurn(game)
    game.step('draw', 1)
    game.drain()

    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
    const sim2Ok = castDirect(game, 1, sim2)
    expect(sim2Ok.ok, sim2Ok.error).toBe(true)
  })

  it('22. Wesley Crusher, Starfleet Cadet: modal ETB choose two across bounce, unblockable, loot, and counter-unless-pay-2', () => {
    const game = familyTable(cards) as any
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears') // MV 2
    const myGiant = game.put(1, 'Hill Giant', 'my-giant')
    putLibrary(game, 1, 'Plains', 'w1')
    putLibrary(game, 1, 'Island', 'w2')

    // Cast Wesley -> choose bounce (mode 1) + unblockable (mode 2)
    const cast1 = game.cast('Wesley Crusher, Starfleet Cadet')
    expect(cast1.ok).toBe(true)
    game.trigger(cast1.events ?? [])
    game.resolve()
    expect(game.choice()).toBeTruthy()
    const options1 = game.choice().decision.options as Array<{ id?: string, value?: string, name?: string, label?: string }>
    const optText = (o: any) => String(o.label ?? o.name ?? '')
    const optVal = (o: any) => String(o.value ?? o.id ?? '')
    const bounceAndUnblock = options1.find((o) => optText(o).includes('Return target creature') && optText(o).includes("can't be blocked"))
    expect(bounceAndUnblock).toBeTruthy()
    game.drain([optVal(bounceAndUnblock!), oppBears.id, myGiant.id])

    expect(game.zone(2, 'handCards')).toContain(oppBears.id)
    expect(derived(game, myGiant).keywords).toContain("Can't be blocked")

    // Second cast in response to opponent's noncreature spell (Opt) -> choose counter-unless-{2} (mode 0) + loot 2 (mode 3)
    const oppOpt = putHand(game, 2, 'Opt', 'opp-opt')
    game.seats[1].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
    game.pass(1)
    const optCast = castDirect(game, 2, oppOpt)
    expect(optCast.ok, optCast.error).toBe(true)
    const optStackId = optCast.stackObject?.id ?? game.state.stack.find((s: any) => s.sourceCardId === oppOpt.id).id
    game.pass(2)

    const wesley2 = putHand(game, 1, 'Wesley Crusher, Starfleet Cadet', 'wesley-2')
    game.seats[0].manaCounters = { white: 0, blue: 4, black: 0, red: 0, green: 0, colorless: 0 }
    const w2Res = castDirect(game, 1, wesley2)
    expect(w2Res.ok, w2Res.error).toBe(true)
    game.resolve()
    // Legend Rule SBA asks which Wesley Crusher to keep before ETB mode choice
    game.answer(1, { value: wesley2.id })
    const options2 = game.choice().decision.options as Array<{ id?: string, value?: string, name?: string, label?: string }>
    const counterAndLoot = options2.find((o) => optText(o).includes('Counter target noncreature') && optText(o).includes('draws two cards'))
    expect(counterAndLoot, JSON.stringify(options2)).toBeTruthy()
    game.drain([optVal(counterAndLoot!), optStackId, 'seat:1', 'decline', 'w1', 'w2'])

    expect(game.zone(2, 'graveyardCards')).toContain(oppOpt.id)
    expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['w1', 'w2']))
  })

  it('23. Will Riker, First in the Field: beginning of combat puts 2 revealed lands onto battlefield, bottoms rest, and sacrifices them at your next end step', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Will Riker, First in the Field', 'riker')
    // Library bottom to top: Mountain (deep), Forest (2nd land), Shock (nonland), Plains (1st land), Grizzly Bears (nonland top)
    putLibrary(game, 1, 'Mountain', 'deep-land')
    putLibrary(game, 1, 'Forest', 'land-2')
    putLibrary(game, 1, 'Shock', 'nonland-2')
    putLibrary(game, 1, 'Plains', 'land-1')
    putLibrary(game, 1, 'Grizzly Bears', 'nonland-1')

    game.step('precombatMain', 1)
    game.drain()

    expect(game.seatOf('land-1')).toBe(1)
    expect(game.seatOf('land-2')).toBe(1)
    expect(game.seatOf('deep-land')).toBeUndefined()
    // Nonlands went to bottom of library (deep-land now on top)
    expect(game.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['nonland-1', 'nonland-2', 'deep-land']))
    expect(game.zone(1, 'mainDeck').at(-1)).toBe('deep-land')

    // At your next end step, both lands are sacrificed
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['land-1', 'land-2']))
  })

  it('24. Worf, Honor-Bound Warrior: taps two artifacts/creatures as sorcery for +1/+1 counter and doubles power when attacking with total power >= 8', () => {
    const game = familyTable(cards) as any
    const worf = game.put(1, 'Worf, Honor-Bound Warrior', 'worf') // 1/1
    const ring = game.put(1, 'Sol Ring', 'ring')
    const bears = game.put(1, 'Grizzly Bears', 'bears') // 2/2
    const giant = game.put(1, 'Hill Giant', 'giant') // 3/3
    const giant2 = game.put(1, 'Hill Giant', 'giant2') // 3/3 -> total with worf (2/2) = 10 >= 8
    worf.enteredTurnNumber = 0

    // Sorcery activation: tap artifact + creature -> +1/+1 counter on Worf (now 2/2)
    game.act(worf.id, { costPayments: [{ cardIds: [ring.id, bears.id] }] })
    expect(ring.rotation).toBe(90)
    expect(bears.rotation).toBe(90)
    expect(worf.plusOneCounters).toBe(1)
    expect(derived(game, worf).power).toBe(2)

    // Negative: cannot activate at instant speed during declare attackers
    game.attack(worf.id)
    const badInstant = game.activate(worf.id, { costPayments: [{ cardIds: [giant.id, giant2.id] }] })
    expect(badInstant.ok).toBe(false)

    // Attack trigger resolved -> Worf's power doubled from 2 to 4 until end of turn
    game.drain()
    expect(derived(game, worf).power).toBe(4)
    expect(derived(game, worf).toughness).toBe(2)
  })

  it('25. Worf, Intelligence Contractor: steals up to one MV<=3 creature per opponent until EOT, untaps them, makes them Warriors with haste', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    const opp2Small = game.put(2, 'Grizzly Bears', 'opp2-bears') // MV 2, tapped
    opp2Small.rotation = 90
    const opp2Big = game.put(2, 'Hill Giant', 'opp2-giant') // MV 4 -> illegal
    const opp3Small = game.put(3, 'Savannah Lions', 'opp3-lions') // MV 1, tapped
    opp3Small.rotation = 90

    game.run('Worf, Intelligence Contractor', {}, {}, [[opp2Small.id, opp3Small.id]])

    expect(game.seatOf(opp2Small.id)).toBe(1)
    expect(game.seatOf(opp3Small.id)).toBe(1)
    expect(game.seatOf(opp2Big.id)).toBe(2)
    expect(opp2Small.rotation).toBe(0)
    expect(opp3Small.rotation).toBe(0)

    const d2 = derived(game, opp2Small)
    expect(d2.typeLine).toMatch(/\bBear\b/)
    expect(d2.typeLine).toMatch(/\bWarrior\b/)
    expect(d2.keywords).toContain('Haste')
    expect(derived(game, opp3Small).typeLine).toMatch(/\bWarrior\b/)

    // End of turn returns control to owners
    nextTurn(game)
    expect(game.seatOf(opp2Small.id)).toBe(2)
    expect(game.seatOf(opp3Small.id)).toBe(3)
  })

  it('26. Worf, Still Not Merry: creates tapped and attacking 1/1 blue flying Faerie for each attacking non-Faerie creature', () => {
    const game = familyTable(cards) as any
    const worf = game.put(1, 'Worf, Still Not Merry', 'worf')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const faerie = game.put(1, 'Faerie Seer', 'faerie')
    worf.enteredTurnNumber = 0
    bears.enteredTurnNumber = 0
    faerie.enteredTurnNumber = 0

    // Attack with Worf (non-Faerie), Bears (non-Faerie), and Faerie Seer (Faerie -> excluded) -> 2 Faerie tokens
    game.attack(worf.id, bears.id, faerie.id)
    game.drain()

    const toks = game.tokens(1, 'Faerie')
    expect(toks).toHaveLength(2)
    for (const tok of toks) {
      expect(tok.rotation).toBe(90)
      expect(derived(game, tok).keywords).toContain('Flying')
      expect(game.state.attackers.some((a: any) => a.cardId === tok.id && a.defenderSeatId === 2)).toBe(true)
    }
  })

  it('27. Zefram Cochrane, Warp Pioneer: casts one artifact spell per your turn from top of library (client-cast wired), rejects 2nd/opponent turn/lands, and adds 2 charge counters to Spacecraft', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Zefram Cochrane, Warp Pioneer', 'zefram')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Top of library: Artifact Land (Darksteel Citadel) is NOT an artifact spell -> cannot cast
    const landArt = putLibrary(game, 1, 'Darksteel Citadel', 'top-citadel')
    expect(getZoneSpellSummary(landArt, game.seats, game.state, game.seats[0], 'library')).toBeNull()

    // Top of library: Sol Ring -> can cast via libraryTop on your turn (client-cast summary present)
    const ring1 = putLibrary(game, 1, 'Sol Ring', 'top-ring-1')
    const ring2 = putLibrary(game, 1, 'Sol Ring', 'top-ring-2')
    const summary = getZoneSpellSummary(ring2, game.seats, game.state, game.seats[0], 'library')
    expect(summary).toBeTruthy()

    const cast1 = castDirect(game, 1, ring2, {}, { sourceZone: 'libraryTop' })
    expect(cast1.ok, cast1.error).toBe(true)
    game.drain()
    expect(game.seatOf(ring2.id)).toBe(1)

    // Second artifact spell same turn is blocked (once per turn)
    const cast2 = castDirect(game, 1, ring1, {}, { sourceZone: 'libraryTop' })
    expect(cast2.ok).toBe(false)

    // On opponent's turn, cannot cast from top even though a new turn started
    nextTurn(game)
    expect(getPlayerStatics(game.seats, game.state, 1).topOfLibraryPlayFilters).toEqual([])
    const oppTurnCast = castDirect(game, 1, ring1, {}, { sourceZone: 'libraryTop' })
    expect(oppTurnCast.ok).toBe(false)

    // Back on seat 1's turn: casting a Spacecraft (Lumen-Class Frigate) enters with 2 additional charge counters
    nextTurn(game)
    game.mana()
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 1
    const frigate = putHand(game, 1, 'Lumen-Class Frigate', 'frigate')
    const fRes = castDirect(game, 1, frigate)
    expect(fRes.ok, fRes.error).toBe(true)
    game.drain()
    const frigatePermanent = game.find(frigate.id)
    expect(frigatePermanent).toBeDefined()
    expect(getCounterAmount(frigatePermanent, 'charge')).toBe(2)

    // Non-Spacecraft artifact (Sol Ring) does NOT get charge counters
    expect(getCounterAmount(game.find(ring2.id), 'charge')).toBe(0)
  })

  it('28. Zero, Incorporeal Sensate: exiles a nonland card from opponent hand, owner may play it from exile costing {2} more (client-cast wired)', () => {
    const game = familyTable(cards) as any
    const oppShock = putHand(game, 2, 'Shock', 'opp-shock')
    const oppLand = putHand(game, 2, 'Plains', 'opp-plains')

    // Cast Zero -> target seat 2, exile Shock (Plains is excluded from nonland options)
    const castRes = game.cast('Zero, Incorporeal Sensate', {}, { hybridManaPayments: ['white', 'black'] })
    expect(castRes.ok, castRes.error).toBe(true)
    game.trigger(castRes.events ?? [])
    game.drain(['2', [oppShock.id]])

    expect(game.zone(2, 'exileCards')).toContain(oppShock.id)
    expect(game.zone(2, 'handCards')).toContain(oppLand.id)

    // Client-cast summary for owner from exile is available
    nextTurn(game)
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 2
    const summary = getZoneSpellSummary(oppShock, game.seats, game.state, game.seats[1], 'exile')
    expect(summary).toBeTruthy()

    // Owner cannot cast Shock for only {R} (must pay {2}{R})
    game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
    const failCheap = castDirect(game, 2, oppShock, { targetSeatId: 1 }, { sourceZone: 'landImpulse' })
    expect(failCheap.ok).toBe(false)

    // Paying {2}{R} succeeds and deals 2 damage to seat 1
    game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
    const okCast = castDirect(game, 2, oppShock, { targetSeatId: 1 }, { sourceZone: 'landImpulse' })
    expect(okCast.ok, okCast.error).toBe(true)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(18)
  })
})
