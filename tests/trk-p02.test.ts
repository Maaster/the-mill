import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  getCardSpellSummary,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import {
  activateLandAbility,
  castSpell,
  resolvePendingKeywordChoice,
} from '../server/rules-engine.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const P02_CARD_NAMES = [
  'Chief Montgomery Scott',
  'Cleveland Booker, Empath',
  'Cmdr. Troi, Outgoing Empath',
  'Co-Option Adjutant',
  'Collation Trimatrix',
  'Colossal Clone Master',
  'Command Subadjunct',
  'Commander Raffi Musiker',
  'Commander Spock',
  'Commander William Riker',
  'Constable Odo',
  'Culber and Stamets, Star-Crossed',
  'Curzon Dax, Bound by Blood',
  "D'Ghor Bloodletter",
  "D'Vana Tendi, Optimistic Ensign",
  'Dahar Master',
  "Dal R'El, Augment Orphan",
  'Daniels, Temporal Agent',
  'Data, New Life',
  'Dathon, His Heart Open',
  'David and Carol Marcus, Creators',
  'Deanna Troi, Psychic Counsel',
  'Dominion Assault Force',
  'Dominion Saboteur',
  'DOT-7 Repair Squad',
  'Dr. Beverly Crusher',
  "Dr. Joseph M'Benga",
  'Dr. Leonard "Bones" McCoy',
  'Dr. McCoy, Surly Surgeon',
]

const SUPPORT_CARD_NAMES = [
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Grizzly Bears',
  'Hill Giant',
  'Savannah Lions',
  'Memnite',
  'Ornithopter',
  'Sol Ring',
  'Isamaru, Hound of Konda',
  'Lumen-Class Frigate',
  'Shock',
  'Lightning Bolt',
  'Murder',
  'Wrath of God',
  'Healing Salve',
  'Glorious Anthem',
  'The First Iroan Games',
  'Soul Warden',
  'Seven of Nine',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...P02_CARD_NAMES, ...SUPPORT_CARD_NAMES])
}, 30_000)

function putHand(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
  return card
}

function putGraveyard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.graveyardCards.push(card)
  seat.graveyardCount = seat.graveyardCards.length
  return card
}

function putLibraryTop(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.mainDeck.push(card)
  seat.deckCount = seat.mainDeck.length
  return card
}

function derived(game: any, card: any) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  return deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state)
}

function drainLimited(game: any, answers: any[] = [], maxSteps = 50) {
  let steps = 0
  const queue = [...answers]
  while (game.state.stack.length > 0 || game.state.pendingKeywordChoice) {
    steps += 1
    if (steps > maxSteps) throw new Error(`drainLimited exceeded ${maxSteps} steps`)
    const choice = game.state.pendingKeywordChoice
    if (choice) {
      const next = queue.shift()
      const decision = choice.decision
      const options = decision?.options ?? choice.options ?? []
      const first = options[0]?.value ?? options[0]?.id
      if (Array.isArray(next)) {
        const res = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, { values: next, cardIds: next }, getBattlefieldTriggeredAbilities) as any
        expect(res.ok, res.error).toBe(true)
      } else {
        const res = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, { value: next ?? first ?? 'yes' }, getBattlefieldTriggeredAbilities) as any
        expect(res.ok, res.error).toBe(true)
      }
      continue
    }
    game.resolve()
  }
  expect(queue).toEqual([])
}

describe('TRK/TRC Stage B Package P02 (29 Creatures)', () => {
  it('1. Chief Montgomery Scott: puts creature with X +1/+1 counters or Spacecraft with X charge counters based on differently named lands, and allows declining', () => {
    const game = familyTable(cards) as any
    const scott = game.put(1, 'Chief Montgomery Scott', 'scott')
    scott.enteredTurnNumber = 0
    // 3 lands total, 2 distinct names (two Plains + one Island => X = 2)
    game.put(1, 'Plains', 'p1')
    game.put(1, 'Plains', 'p2')
    game.put(1, 'Island', 'i1')

    const bears = putHand(game, 1, 'Grizzly Bears', 'hand-bears')
    const ship = putHand(game, 1, 'Lumen-Class Frigate', 'hand-ship')

    // Put creature onto battlefield -> enters with 2 +1/+1 counters (0 charge counters)
    game.act(scott.id, { index: 0 }, [bears.id])
    expect(game.seatOf(bears.id)).toBe(1)
    expect(getCounterAmount(game.find(bears.id), '+1/+1')).toBe(2)
    expect(getCounterAmount(game.find(bears.id), 'charge')).toBe(0)

    // Untap Scott, add a 3rd distinct land (Forest => X = 3), put Spacecraft -> enters with 3 charge counters (0 +1/+1)
    scott.rotation = 0
    game.put(1, 'Forest', 'f1')
    game.act(scott.id, { index: 0 }, [ship.id])
    expect(game.seatOf(ship.id)).toBe(1)
    expect(getCounterAmount(game.find(ship.id), 'charge')).toBe(3)
    expect(getCounterAmount(game.find(ship.id), '+1/+1')).toBe(0)

    // Decline option leaves hand card untouched
    scott.rotation = 0
    const giant = putHand(game, 1, 'Hill Giant', 'hand-giant')
    game.act(scott.id, { index: 0 }, ['decline'])
    expect(game.zone(1, 'handCards')).toContain(giant.id)
    expect(game.seatOf(giant.id)).toBeUndefined()
  })

  it('2. Cleveland Booker, Empath: casts with hybrid mana, creates 2/2 R/G Worm token that cannot block on landfall, and buffs creatures +2/+0 until end of turn', () => {
    const game = familyTable(cards) as any
    const card = putHand(game, 1, 'Cleveland Booker, Empath', 'booker-hand')
    const summary = getCardSpellSummary(card, game.seats, game.state, 1)
    expect(summary?.hybridManaSymbols).toHaveLength(2)

    // Cast using pure green for both {R/G} hybrid symbols
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 4, colorless: 0 }
    const castRes = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, {
      hybridManaPayments: ['green', 'green'],
    }) as any
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    const booker = game.find(card.id)
    expect(booker).toBeDefined()

    // Landfall triggers Worm token creation (opponent's land does not trigger)
    game.enter('Forest', 'opp-forest', 2)
    game.drain()
    expect(game.tokens(1, 'Worm')).toHaveLength(0)

    game.enter('Mountain', 'my-mtn', 1)
    game.drain()
    const worms = game.tokens(1, 'Worm')
    expect(worms).toHaveLength(1)
    const wormDerived = derived(game, worms[0])
    expect(wormDerived.power).toBe(2)
    expect(wormDerived.toughness).toBe(2)
    expect(wormDerived.colors).toEqual(expect.arrayContaining(['R', 'G']))
    expect(wormDerived.keywords).toContain("Can't block")

    // Verify Worm actually cannot block an attacking creature
    const oppAttacker = game.put(2, 'Grizzly Bears', 'opp-bears')
    oppAttacker.enteredTurnNumber = 0
    game.state.activeSeatId = 2
    game.state.step = 'declareBlockers'
    game.state.attackers = [{ cardId: oppAttacker.id, defendingSeatId: 1 }]
    const blockRes = declareBlocker(game.seats, game.state, 1, worms[0].id, oppAttacker.id) as any
    expect(blockRes.ok).toBe(false)

    // Activated {8}: creatures you control get +2/+0 until end of turn
    game.state.activeSeatId = 1
    game.state.step = 'precombatMain'
    game.act(booker.id, { index: 0 })
    expect(derived(game, booker).power).toBe(4)
    expect(derived(game, booker).toughness).toBe(2)
    expect(derived(game, worms[0]).power).toBe(4)
    expect(derived(game, oppAttacker).power).toBe(2)
  })

  it('3. Cmdr. Troi, Outgoing Empath: only targets active opponent; if they cast free, you copy with new targets; if they decline, you draw', () => {
    const game = familyTable(cards) as any
    const troi = game.put(1, 'Cmdr. Troi, Outgoing Empath', 'troi')
    troi.enteredTurnNumber = 0
    expect(derived(game, troi).keywords).toContain('Vigilance')
    putLibraryTop(game, 1, 'Plains', 'lib-1')
    putLibraryTop(game, 1, 'Plains', 'lib-2')

    // Negative: on seat 1's turn, seat 2 is NOT the active opponent -> illegal target
    game.state.activeSeatId = 1
    const illegalRes = game.activate(troi.id, { index: 0, targetSeatId: 2 })
    expect(illegalRes.ok).toBe(false)

    // Case A: on seat 2's turn, seat 2 declines -> seat 1 draws a card
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 1
    const oppShock1 = putHand(game, 2, 'Shock', 'opp-shock-1')
    const handBefore = game.seats[0].handCards.length
    const act1 = game.activate(troi.id, { index: 0, targetSeatId: 2 })
    expect(act1.ok, act1.error).toBe(true)
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    expect(game.state.pendingKeywordChoice?.decision?.chooserSeatId).toBe(2)
    const decl = resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'decline' }, getBattlefieldTriggeredAbilities) as any
    expect(decl.ok, decl.error).toBe(true)
    drainLimited(game)
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    expect(game.zone(2, 'handCards')).toContain(oppShock1.id)

    // Case B: on seat 2's turn, seat 2 casts Shock free targeting seat 1 -> seat 1 copies it choosing seat 2 as new target!
    troi.rotation = 0
    game.state.prioritySeatId = 1
    const handBeforeCast = game.seats[0].handCards.length
    const act2 = game.activate(troi.id, { index: 0, targetSeatId: 2 })
    expect(act2.ok, act2.error).toBe(true)
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')

    const castFree = castSpell(
      game.seats, game.state, 2, oppShock1.id, getCardSpellDefinition(oppShock1),
      { targetSeatId: 1 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' },
    ) as any
    expect(castFree.ok, castFree.error).toBe(true)
    // Seat 1's copy should ask for new targets -> choose seat 2 ('2')
    drainLimited(game, ['2'])
    expect(game.seats[0].lifeTotal).toBe(18) // original Shock hit seat 1 for 2
    expect(game.seats[1].lifeTotal).toBe(18) // seat 1's copy redirected to seat 2 for 2
    expect(game.seats[0].handCards.length).toBe(handBeforeCast) // did NOT draw
  })

  it('4. Co-Option Adjutant: grants combat-damage-to-player draw trigger to artifact creatures you control (not nonartifact creatures)', () => {
    const game = familyTable(cards) as any
    const adj = game.put(1, 'Co-Option Adjutant', 'adj')
    const memnite = game.put(1, 'Memnite', 'memnite')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    adj.enteredTurnNumber = 0
    memnite.enteredTurnNumber = 0
    bears.enteredTurnNumber = 0
    for (let i = 1; i <= 5; i += 1) putLibraryTop(game, 1, 'Plains', `lib-${i}`)

    const handBefore = game.seats[0].handCards.length
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.attack(adj.id, memnite.id, bears.id)
    game.dealCombatDamage()
    game.drain()

    // Adjutant (3) + Memnite (1) + Bears (2) = 6 damage; ONLY Adjutant and Memnite are artifact creatures -> draw 2
    expect(game.seats[1].lifeTotal).toBe(14)
    expect(game.seats[0].handCards.length).toBe(handBefore + 2)
  })

  it('5. Collation Trimatrix: taps three untapped artifact creatures you control (can include itself) to draw 1 and lose 1 life; rejects fewer than 3 or nonartifact', () => {
    const game = familyTable(cards) as any
    const tri = game.put(1, 'Collation Trimatrix', 'tri')
    const m1 = game.put(1, 'Memnite', 'm1')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    putLibraryTop(game, 1, 'Plains', 'lib-1')

    // Negative: only 2 artifact creatures + 1 nonartifact creature -> fails
    const bad = game.activate(tri.id, { index: 0, costPayments: [{ cardIds: [tri.id, m1.id, bears.id] }] })
    expect(bad.ok).toBe(false)

    // Add 3rd artifact creature (even with summoning sickness, non-{T} tap cost allows tapping!)
    const m2 = game.put(1, 'Ornithopter', 'm2')
    const handBefore = game.seats[0].handCards.length
    game.act(tri.id, { index: 0, costPayments: [{ cardIds: [tri.id, m1.id, m2.id] }] })
    expect(tri.rotation).toBe(90)
    expect(m1.rotation).toBe(90)
    expect(m2.rotation).toBe(90)
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    expect(game.seats[0].lifeTotal).toBe(19)
  })

  it('6. Colossal Clone Master: enters as nonlegendary copy of any creature with P/T CDA equal to differently named lands; declining leaves 0/0 that dies', () => {
    const game = familyTable(cards) as any
    const isamaru = game.put(2, 'Isamaru, Hound of Konda', 'isamaru')
    game.put(1, 'Plains', 'p1')
    game.put(1, 'Plains', 'p2')
    game.put(1, 'Island', 'i1')
    game.put(1, 'Forest', 'f1')

    // Cast copying legendary 2/2 Isamaru -> enters as nonlegendary Hound with P/T = 3/3 (3 distinct land names)
    game.run('Colossal Clone Master', {}, {}, [[isamaru.id]])
    const clone = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Isamaru, Hound of Konda')
    expect(clone).toBeDefined()
    const d1 = derived(game, clone)
    expect(d1.typeLine).not.toMatch(/\bLegendary\b/)
    expect(d1.typeLine).toMatch(/\bHound\b|\bDog\b/)
    expect(d1.power).toBe(3)
    expect(d1.toughness).toBe(3)

    // Adding a 4th differently named land updates CDA continuously to 4/4
    game.put(1, 'Mountain', 'm1')
    const d2 = derived(game, clone)
    expect(d2.power).toBe(4)
    expect(d2.toughness).toBe(4)

    // Declining copy -> enters as 0/0 Giant and dies to SBA
    const second = putHand(game, 1, 'Colossal Clone Master', 'ccm-2')
    const c2 = castSpell(game.seats, game.state, 1, second.id, getCardSpellDefinition(second), {}, getBattlefieldTriggeredAbilities, {}) as any
    expect(c2.ok, c2.error).toBe(true)
    drainLimited(game, [[]])
    expect(game.seatOf(second.id)).toBeUndefined()
    expect(game.zone(1, 'graveyardCards')).toContain(second.id)
  })

  it('7. Command Subadjunct: gives artifact creatures you control vigilance (not nonartifact or opponent artifact creatures)', () => {
    const game = familyTable(cards) as any
    const sub = game.put(1, 'Command Subadjunct', 'sub')
    const memnite = game.put(1, 'Memnite', 'my-memnite')
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppMemnite = game.put(2, 'Memnite', 'opp-memnite')

    expect(derived(game, sub).keywords).toContain('Vigilance')
    expect(derived(game, memnite).keywords).toContain('Vigilance')
    expect(derived(game, bears).keywords).not.toContain('Vigilance')
    expect(derived(game, oppMemnite).keywords).not.toContain('Vigilance')
  })

  it('8. Commander Raffi Musiker: modal ETB exiles up to one graveyard card + gain 2 life (works with 0 targets too), or investigates + lose 2 life (triggers face a dilemma)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Seven of Nine', 'seven')
    putLibraryTop(game, 1, 'Plains', 'lib-1')
    putLibraryTop(game, 1, 'Plains', 'lib-2')
    putLibraryTop(game, 1, 'Plains', 'lib-3')
    const gyCard = putGraveyard(game, 2, 'Grizzly Bears', 'opp-gy')

    // Mode 0 with 1 target: exiles gyCard and gains 2 life
    const handBefore = game.seats[0].handCards.length
    const raffi1 = putHand(game, 1, 'Commander Raffi Musiker', 'raffi-1')
    const r1 = castSpell(game.seats, game.state, 1, raffi1.id, getCardSpellDefinition(raffi1), {}, getBattlefieldTriggeredAbilities, {}) as any
    expect(r1.ok, r1.error).toBe(true)
    drainLimited(game, [['0'], gyCard.id])
    expect(game.zone(2, 'exileCards')).toContain(gyCard.id)
    expect(game.seats[0].lifeTotal).toBe(22)
    expect(game.seats[0].handCards.length).toBe(handBefore + 1) // Seven of Nine saw dilemma

    // Mode 0 with 0 targets (empty graveyards): still gains 2 life
    game.kill(raffi1.id)
    game.drain()
    // Exile raffi1 from graveyard so graveyards are empty
    game.seats[0].graveyardCards = []
    game.seats[0].graveyardCount = 0
    const raffi2 = putHand(game, 1, 'Commander Raffi Musiker', 'raffi-2')
    const r2 = castSpell(game.seats, game.state, 1, raffi2.id, getCardSpellDefinition(raffi2), {}, getBattlefieldTriggeredAbilities, {}) as any
    expect(r2.ok, r2.error).toBe(true)
    drainLimited(game, [['0']])
    expect(game.seats[0].lifeTotal).toBe(24)

    // Mode 1: creates Clue token and loses 2 life
    game.kill(raffi2.id)
    game.drain()
    const raffi3 = putHand(game, 1, 'Commander Raffi Musiker', 'raffi-3')
    const r3 = castSpell(game.seats, game.state, 1, raffi3.id, getCardSpellDefinition(raffi3), {}, getBattlefieldTriggeredAbilities, {}) as any
    expect(r3.ok, r3.error).toBe(true)
    drainLimited(game, [['1']])
    expect(game.tokens(1, 'Clue')).toHaveLength(1)
    expect(game.seats[0].lifeTotal).toBe(22)
  })

  it('9. Commander Spock: on enter/attack reveals top; casts free if MV <= distinct lands, puts land tapped, or draws if still on top', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Plains', 'p1')
    game.put(1, 'Island', 'i1') // X = 2 distinct lands

    // Case 1 (enters): top is Grizzly Bears (MV 2 <= 2) -> cast it free!
    const topBears = putLibraryTop(game, 1, 'Grizzly Bears', 'top-bears')
    const castSpock = game.cast('Commander Spock')
    expect(castSpock.ok, castSpock.error).toBe(true)
    // Resolve Spock spell -> ETB trigger on stack -> resolve ETB -> castOffer for topBears
    game.resolve()
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    const castFree = castSpell(
      game.seats, game.state, 1, topBears.id, getCardSpellDefinition(topBears),
      {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' },
    ) as any
    expect(castFree.ok, castFree.error).toBe(true)
    drainLimited(game)
    expect(game.seatOf(topBears.id)).toBe(1) // cast and resolved onto battlefield

    const spock = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Commander Spock')
    spock.enteredTurnNumber = 0
    game.state.cardsEnteredOrChangedControlThisTurn = []

    // Case 2 (attacks): top is Mountain (land) -> choose yes -> enters tapped, no draw
    const topLand = putLibraryTop(game, 1, 'Mountain', 'top-land')
    const handBeforeLand = game.seats[0].handCards.length
    game.attack(spock.id)
    drainLimited(game, ['yes'])
    expect(game.seatOf(topLand.id)).toBe(1)
    expect(game.find(topLand.id).rotation).toBe(90)
    expect(game.seats[0].handCards.length).toBe(handBeforeLand)

    // Case 3 (attacks): top is Hill Giant (MV 4 > 3 distinct lands) -> cannot cast free -> still on top -> draws it!
    spock.rotation = 0
    const topGiant = putLibraryTop(game, 1, 'Hill Giant', 'top-giant')
    game.state.step = 'precombatMain'
    game.state.attackers = []
    game.state.attackersFinalized = false
    game.attack(spock.id)
    drainLimited(game)
    expect(game.zone(1, 'handCards')).toContain(topGiant.id)
  })

  it('10. Commander William Riker: has vigilance and haste; {1}, {T} makes you and target opponent each draw 2; cannot target self', () => {
    const game = familyTable(cards) as any
    const riker = game.put(1, 'Commander William Riker', 'riker')
    expect(derived(game, riker).keywords).toEqual(expect.arrayContaining(['Vigilance', 'Haste']))
    for (let i = 1; i <= 3; i += 1) {
      putLibraryTop(game, 1, 'Plains', `p1-${i}`)
      putLibraryTop(game, 2, 'Plains', `p2-${i}`)
    }

    // Negative: cannot target self
    const bad = game.activate(riker.id, { index: 0, targetSeatId: 1 })
    expect(bad.ok).toBe(false)

    // Positive: even on entering turn (haste!), {1}, {T} makes both draw 2
    const p1Before = game.seats[0].handCards.length
    const p2Before = game.seats[1].handCards.length
    game.act(riker.id, { index: 0, targetSeatId: 2 })
    expect(game.seats[0].handCards.length).toBe(p1Before + 2)
    expect(game.seats[1].handCards.length).toBe(p2Before + 2)
  })

  it('11. Constable Odo: casts with {W/U}{W/U}, modal ETB taps opponent creature + 2 stun counters (cannot target own) OR investigates twice', () => {
    const game = familyTable(cards) as any
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')

    // Cast Odo paying white/blue hybrid
    const odo1 = putHand(game, 1, 'Constable Odo', 'odo-1')
    game.seats[0].manaCounters = { white: 5, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const c1 = castSpell(game.seats, game.state, 1, odo1.id, getCardSpellDefinition(odo1), {}, getBattlefieldTriggeredAbilities, {
      hybridManaPayments: ['white', 'white'],
    }) as any
    expect(c1.ok, c1.error).toBe(true)
    // Mode 0 targets only opponent creatures (verify own creature is not offered)
    game.resolve()
    const pickMode = resolvePendingKeywordChoice(game.seats, game.state, 1, { values: ['0'], cardIds: ['0'] }, getBattlefieldTriggeredAbilities) as any
    expect(pickMode.ok, pickMode.error).toBe(true)
    expect(game.offered()).toContain(oppBears.id)
    expect(game.offered()).not.toContain(myBears.id)
    drainLimited(game, [oppBears.id])
    expect(oppBears.rotation).toBe(90)
    expect(getCounterAmount(oppBears, 'stun')).toBe(2)

    // Mode 1: investigate twice -> 2 Clue tokens
    game.kill(odo1.id)
    game.drain()
    const odo2 = putHand(game, 1, 'Constable Odo', 'odo-2')
    game.mana()
    const c2 = castSpell(game.seats, game.state, 1, odo2.id, getCardSpellDefinition(odo2), {}, getBattlefieldTriggeredAbilities, {
      hybridManaPayments: ['blue', 'blue'],
    }) as any
    expect(c2.ok, c2.error).toBe(true)
    drainLimited(game, [['1']])
    expect(game.tokens(1, 'Clue')).toHaveLength(2)
  })

  it('12. Culber and Stamets, Star-Crossed: modal ETB puts +1/+1 counter on target creature OR adds two mana of any one color', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'bears')

    // Mode 0: +1/+1 counter on target creature
    game.run('Culber and Stamets, Star-Crossed', {}, {}, [['0'], bears.id])
    expect(getCounterAmount(bears, '+1/+1')).toBe(1)

    // Mode 1: add two blue mana
    const cs1 = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Culber and Stamets, Star-Crossed')
    game.kill(cs1.id)
    game.drain()
    const c2 = putHand(game, 1, 'Culber and Stamets, Star-Crossed', 'cs-2')
    game.mana()
    const blueBefore = game.seats[0].manaCounters.blue
    const cast2 = castSpell(game.seats, game.state, 1, c2.id, getCardSpellDefinition(c2), {}, getBattlefieldTriggeredAbilities, {}) as any
    expect(cast2.ok, cast2.error).toBe(true)
    drainLimited(game, [['1'], 'blue'])
    expect(game.seats[0].manaCounters.blue).toBe(blueBefore + 2)
  })

  it('13. Curzon Dax, Bound by Blood: pings each opponent when another Klingon/Warrior dies (not non-Klingon/Warrior), and on self death puts MV <= 3 creature from hand onto battlefield', () => {
    const game = familyTable(cards) as any
    const curzon = game.put(1, 'Curzon Dax, Bound by Blood', 'curzon')
    const klingon = game.put(1, "D'Ghor Bloodletter", 'klingon') // Klingon Assassin
    const warrior = game.put(1, 'Dominion Assault Force', 'warrior') // Jem'Hadar Warrior
    const bears = game.put(1, 'Grizzly Bears', 'bears') // Bear (neither)

    // Non-Klingon/Warrior dies -> no damage
    game.kill(bears.id)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(20)

    // Klingon dies -> 1 damage to opponent
    game.kill(klingon.id)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(19)

    // Warrior dies -> 1 damage to opponent
    game.kill(warrior.id)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(18)

    // Curzon dies -> does NOT ping for self ("another"), offers MV <= 3 creature (Bears), NOT MV 4 (Hill Giant)
    const handBears = putHand(game, 1, 'Grizzly Bears', 'hand-bears')
    const handGiant = putHand(game, 1, 'Hill Giant', 'hand-giant')
    game.kill(curzon.id)
    game.resolve()
    expect(game.offered()).toContain(handBears.id)
    expect(game.offered()).not.toContain(handGiant.id)
    drainLimited(game, [handBears.id])
    expect(game.seats[1].lifeTotal).toBe(18) // no self-ping
    expect(game.seatOf(handBears.id)).toBe(1)
    expect(game.zone(1, 'handCards')).toContain(handGiant.id)
  })

  it("14. D'Ghor Bloodletter: modal ETB gives all other creatures -1/-1 until end of turn OR makes each player sacrifice a creature", () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppLions = game.put(2, 'Savannah Lions', 'opp-lions') // 2/1 -> dies to -1/-1

    // Mode 0: all other creatures get -1/-1 (not D'Ghor itself)
    game.run("D'Ghor Bloodletter", {}, {}, [['0']])
    const dghor = game.seats[0].battlefieldCards.find((c: any) => c.name === "D'Ghor Bloodletter")
    expect(derived(game, dghor).power).toBe(2)
    expect(derived(game, dghor).toughness).toBe(2)
    expect(derived(game, myBears).power).toBe(1)
    expect(derived(game, myBears).toughness).toBe(1)
    expect(game.seatOf(oppLions.id)).toBeUndefined() // 2/1 died to SBA

    // Mode 1: each player sacrifices a creature of their choice
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
    const oppBears2 = game.put(2, 'Grizzly Bears', 'opp-bears-2')
    const d2 = putHand(game, 1, "D'Ghor Bloodletter", 'dghor-2')
    const r2 = castSpell(game.seats, game.state, 1, d2.id, getCardSpellDefinition(d2), {}, getBattlefieldTriggeredAbilities, {}) as any
    expect(r2.ok, r2.error).toBe(true)
    drainLimited(game, [['1'], [myBears.id], [oppGiant.id]])
    expect(game.seatOf(myBears.id)).toBeUndefined()
    expect(game.seatOf(oppGiant.id)).toBeUndefined()
    expect(game.seatOf(oppBears2.id)).toBe(2)
  })

  it("15. D'Vana Tendi, Optimistic Ensign: untaps another target permanent (cannot untap self) and surveils 1 for {3}", () => {
    const game = familyTable(cards) as any
    const tendi = game.put(1, "D'Vana Tendi, Optimistic Ensign", 'tendi')
    tendi.enteredTurnNumber = 0
    const sol = game.put(1, 'Sol Ring', 'sol')
    sol.rotation = 90

    // Negative: cannot target itself
    expect(game.activate(tendi.id, { index: 0, targetCardId: tendi.id }).ok).toBe(false)

    // Positive: untap Sol Ring
    game.act(tendi.id, { index: 0, targetCardId: sol.id })
    expect(sol.rotation).toBe(0)
    expect(tendi.rotation).toBe(90)

    // Activated {3}: Surveil 1 -> put top card into graveyard
    const topCard = putLibraryTop(game, 1, 'Grizzly Bears', 'surveil-bears')
    const actSurv = game.activate(tendi.id, { index: 1 })
    expect(actSurv.ok, actSurv.error).toBe(true)
    game.resolve()
    expect(game.seats[0].pendingInspection).toBe('surveil')
    const done = resolveInspection(game.seats[0], ['graveyard'], [0]) as any
    expect(done.ok, done.error).toBe(true)
    expect(game.zone(1, 'graveyardCards')).toContain(topCard.id)
  })

  it('16. Dahar Master: may sacrifice another nonland permanent on ETB -> reflexive trigger deals 2 damage to any target; declining deals no damage', () => {
    const game = familyTable(cards) as any
    const sol = game.put(1, 'Sol Ring', 'my-sol')
    const land = game.put(1, 'Mountain', 'my-mtn')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')

    // Case A: sacrifice Sol Ring (land not offered) -> reflexive trigger deals 2 to oppBears (kills it)
    const c1 = game.cast('Dahar Master')
    expect(c1.ok, c1.error).toBe(true)
    game.resolve() // resolves Dahar Master -> ETB trigger
    game.resolve() // opens chooseObjects for nonland permanent
    expect(game.offered()).toContain(sol.id)
    expect(game.offered()).not.toContain(land.id)
    drainLimited(game, [[sol.id], oppBears.id])
    expect(game.seatOf(sol.id)).toBeUndefined()
    expect(game.seatOf(oppBears.id)).toBeUndefined()

    // Case B: decline sacrifice -> no reflexive trigger, opponent life unchanged
    const d2 = putHand(game, 1, 'Dahar Master', 'dahar-2')
    const c2 = castSpell(game.seats, game.state, 1, d2.id, getCardSpellDefinition(d2), {}, getBattlefieldTriggeredAbilities, {}) as any
    expect(c2.ok, c2.error).toBe(true)
    drainLimited(game, [[]])
    expect(game.seats[1].lifeTotal).toBe(20)
  })

  it("17. Dal R'El, Augment Orphan: Landfall adds {R} or {G}; {3}, Sacrifice a land draws a card (rejects nonland sacrifice)", () => {
    const game = familyTable(cards) as any
    const dal = game.put(1, "Dal R'El, Augment Orphan", 'dal')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    putLibraryTop(game, 1, 'Plains', 'lib-1')

    // Landfall adds chosen color ({R})
    const redBefore = game.seats[0].manaCounters.red
    const mtn = game.enter('Mountain', 'mtn', 1)
    drainLimited(game, ['red'])
    expect(game.seats[0].manaCounters.red).toBe(redBefore + 1)

    // Negative: cannot sacrifice creature for land cost
    expect(game.activate(dal.id, { index: 0, costPayments: [{ cardIds: [bears.id] }] }).ok).toBe(false)

    // Positive: sacrifice Mountain to draw a card
    const handBefore = game.seats[0].handCards.length
    game.act(dal.id, { index: 0, costPayments: [{ cardIds: [mtn.id] }] })
    expect(game.seatOf(mtn.id)).toBeUndefined()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('18. Daniels, Temporal Agent: ETB returns target creature card from your graveyard to hand; from graveyard {2} + put on bottom of library gains 2 life', () => {
    const game = familyTable(cards) as any
    const myGyBears = putGraveyard(game, 1, 'Grizzly Bears', 'my-gy-bears')
    const myGyShock = putGraveyard(game, 1, 'Shock', 'my-gy-shock')
    const oppGyBears = putGraveyard(game, 2, 'Grizzly Bears', 'opp-gy-bears')

    // Cast Daniels with hybrid {B/G}{B/G}
    const daniels = putHand(game, 1, 'Daniels, Temporal Agent', 'daniels')
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 4, red: 0, green: 0, colorless: 0 }
    const c = castSpell(game.seats, game.state, 1, daniels.id, getCardSpellDefinition(daniels), {}, getBattlefieldTriggeredAbilities, {
      hybridManaPayments: ['black', 'black'],
    }) as any
    expect(c.ok, c.error).toBe(true)
    game.resolve()
    // Target choice should offer only your graveyard creature card
    expect(game.offered()).toContain(myGyBears.id)
    expect(game.offered()).not.toContain(myGyShock.id)
    expect(game.offered()).not.toContain(oppGyBears.id)
    drainLimited(game, [myGyBears.id])
    expect(game.zone(1, 'handCards')).toContain(myGyBears.id)

    // Negative: graveyard ability cannot be activated from battlefield
    expect(game.activate(daniels.id, { index: 0 }).ok).toBe(false)

    // Kill Daniels -> activate from graveyard -> puts Daniels on bottom of library and gains 2 life
    putLibraryTop(game, 1, 'Plains', 'top-plains')
    game.kill(daniels.id)
    game.drain()
    expect(game.zone(1, 'graveyardCards')).toContain(daniels.id)

    game.mana()
    const gyAct = activateLandAbility(game.seats, game.state, 1, daniels.id, 0) as any
    expect(gyAct.ok, gyAct.error).toBe(true)
    expect(game.zone(1, 'graveyardCards')).not.toContain(daniels.id)
    expect(game.seats[0].mainDeck[0].id).toBe(daniels.id) // bottom of library!
    drainLimited(game)
    expect(game.seats[0].lifeTotal).toBe(22)
  })

  it('19. Data, New Life: gets a +1/+1 counter each time you draw a card (not when opponent draws)', () => {
    const game = familyTable(cards) as any
    const data = game.put(1, 'Data, New Life', 'data')
    for (let i = 1; i <= 3; i += 1) {
      putLibraryTop(game, 1, 'Plains', `p1-${i}`)
      putLibraryTop(game, 2, 'Plains', `p2-${i}`)
    }

    // Use Riker to make both players draw 2 -> Data gets 2 counters (only for your 2 draws, not opponent's 2)
    const riker = game.put(1, 'Commander William Riker', 'riker')
    game.act(riker.id, { index: 0, targetSeatId: 2 })
    expect(getCounterAmount(data, '+1/+1')).toBe(2)
    expect(derived(game, data).power).toBe(2)
    expect(derived(game, data).toughness).toBe(3)
  })

  it('20. Dathon, His Heart Open: draws on enchantment cast + deals 2 to each opponent if Saga; sorcery-only {2} duplicates a chosen counter on target enchantment you control', () => {
    const game = familyTable(cards) as any
    const dathon = game.put(1, 'Dathon, His Heart Open', 'dathon')
    for (let i = 1; i <= 4; i += 1) putLibraryTop(game, 1, 'Plains', `lib-${i}`)

    // Cast non-Saga enchantment (Glorious Anthem) -> draw 1, 0 damage
    const handBefore = game.seats[0].handCards.length
    game.run('Glorious Anthem')
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    expect(game.seats[1].lifeTotal).toBe(20)

    // Cast Saga (The First Iroan Games) -> draw 1 AND 2 damage to opponent
    const handBeforeSaga = game.seats[0].handCards.length
    game.run('The First Iroan Games')
    expect(game.seats[0].handCards.length).toBe(handBeforeSaga + 1)
    expect(game.seats[1].lifeTotal).toBe(18)

    const saga = game.seats[0].battlefieldCards.find((c: any) => c.name === 'The First Iroan Games')
    expect(getCounterAmount(saga, 'lore')).toBe(1)

    // Negative: cannot activate at instant speed (during opponent's turn)
    game.state.activeSeatId = 2
    expect(game.activate(dathon.id, { index: 0, targetCardId: saga.id }).ok).toBe(false)

    // Positive: sorcery speed on your main phase adds another lore counter to Saga
    game.state.activeSeatId = 1
    game.state.step = 'precombatMain'
    game.act(dathon.id, { index: 0, targetCardId: saga.id })
    expect(getCounterAmount(saga, 'lore')).toBe(2)
  })

  it('21. David and Carol Marcus, Creators: ETB creates a tapped New Planet land token that taps for any color', () => {
    const game = familyTable(cards) as any
    game.run('David and Carol Marcus, Creators')
    const planets = game.tokens(1, 'New Planet')
    expect(planets).toHaveLength(1)
    expect(planets[0].rotation).toBe(90) // enters tapped
    expect(planets[0].type_line).toMatch(/\bLand\b/)
    expect(planets[0].type_line).toMatch(/\bPlanet\b/)

    // Untap it and tap for red mana
    planets[0].rotation = 0
    const redBefore = game.seats[0].manaCounters.red
    const manaRes = game.activate(planets[0].id, { index: 0, color: 'red' })
    expect(manaRes.ok, manaRes.error).toBe(true)
    expect(game.seats[0].manaCounters.red).toBe(redBefore + 1)
  })

  it('22. Deanna Troi, Psychic Counsel: other creatures you control enter with an additional +1/+1 counter (not herself, not opponents)', () => {
    const game = familyTable(cards) as any
    game.run('Deanna Troi, Psychic Counsel')
    const deanna = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Deanna Troi, Psychic Counsel')
    expect(getCounterAmount(deanna, '+1/+1')).toBe(0) // "Other"

    game.run('Grizzly Bears')
    const bears = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
    expect(getCounterAmount(bears, '+1/+1')).toBe(1)

    // Opponent's creature does not get counter
    const oppBears = putHand(game, 2, 'Grizzly Bears', 'opp-bears')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    const oppCast = castSpell(game.seats, game.state, 2, oppBears.id, getCardSpellDefinition(oppBears), {}, getBattlefieldTriggeredAbilities, {}) as any
    expect(oppCast.ok, oppCast.error).toBe(true)
    drainLimited(game)
    expect(getCounterAmount(game.find(oppBears.id), '+1/+1')).toBe(0)
  })

  it('23. Dominion Assault Force: has vigilance, modal ETB exiles target graveyard card OR surveils 1', () => {
    const game = familyTable(cards) as any
    const gyCard = putGraveyard(game, 2, 'Shock', 'opp-gy-shock')

    // Mode 0: exile graveyard card
    game.run('Dominion Assault Force', {}, {}, [['0'], gyCard.id])
    const force = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Dominion Assault Force')
    expect(derived(game, force).keywords).toContain('Vigilance')
    expect(game.zone(2, 'exileCards')).toContain(gyCard.id)

    // Mode 1: surveil 1 (keep a card in graveyard so Mode 0 is also legal and modal prompt appears)
    putGraveyard(game, 2, 'Mountain', 'opp-gy-mtn')
    const topCard = putLibraryTop(game, 1, 'Mountain', 'top-mtn')
    const f2 = putHand(game, 1, 'Dominion Assault Force', 'force-2')
    const c2 = castSpell(game.seats, game.state, 1, f2.id, getCardSpellDefinition(f2), {}, getBattlefieldTriggeredAbilities, {}) as any
    expect(c2.ok, c2.error).toBe(true)
    game.resolve()
    const pick = resolvePendingKeywordChoice(game.seats, game.state, 1, { values: ['1'], cardIds: ['1'] }, getBattlefieldTriggeredAbilities) as any
    expect(pick.ok, pick.error).toBe(true)
    game.resolve()
    expect(game.seats[0].pendingInspection).toBe('surveil')
    const done = resolveInspection(game.seats[0], ['graveyard'], [0]) as any
    expect(done.ok, done.error).toBe(true)
    expect(game.zone(1, 'graveyardCards')).toContain(topCard.id)
  })

  it('24. Dominion Saboteur: enters as nonlegendary copy of any artifact or creature with the same number and kinds of counters', () => {
    const game = familyTable(cards) as any
    const isamaru = game.put(2, 'Isamaru, Hound of Konda', 'isamaru')
    isamaru.plusOneCounters = 3
    isamaru.counters = { charge: 2 }

    // Cast copying Isamaru -> nonlegendary copy with 3 +1/+1 counters and 2 charge counters
    game.run('Dominion Saboteur', {}, {}, [[isamaru.id]])
    const clone = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Isamaru, Hound of Konda')
    expect(clone).toBeDefined()
    expect(derived(game, clone).typeLine).not.toMatch(/\bLegendary\b/)
    expect(getCounterAmount(clone, '+1/+1')).toBe(3)
    expect(getCounterAmount(clone, 'charge')).toBe(2)

    // Can also copy a noncreature artifact with counters
    const sol = game.put(1, 'Sol Ring', 'sol')
    sol.counters = { charge: 4 }
    const s2 = putHand(game, 1, 'Dominion Saboteur', 'sab-2')
    const c2 = castSpell(game.seats, game.state, 1, s2.id, getCardSpellDefinition(s2), {}, getBattlefieldTriggeredAbilities, {}) as any
    expect(c2.ok, c2.error).toBe(true)
    drainLimited(game, [[sol.id]])
    const solClone = game.find(s2.id)
    expect(solClone.name).toBe('Sol Ring')
    expect(getCounterAmount(solClone, 'charge')).toBe(4)
  })

  it('25. DOT-7 Repair Squad: has flying; {1}{W} untaps target creature only as a sorcery and only once each turn', () => {
    const game = familyTable(cards) as any
    const dot = game.put(1, 'DOT-7 Repair Squad', 'dot')
    expect(derived(game, dot).keywords).toContain('Flying')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    bears.rotation = 90

    // Negative: not during combat step (sorcery speed only)
    game.state.step = 'declareAttackers'
    expect(game.activate(dot.id, { index: 0, targetCardId: bears.id }).ok).toBe(false)

    // Positive: precombatMain untaps bears
    game.state.step = 'precombatMain'
    game.act(dot.id, { index: 0, targetCardId: bears.id })
    expect(bears.rotation).toBe(0)

    // Negative: once each turn
    bears.rotation = 90
    expect(game.activate(dot.id, { index: 0, targetCardId: bears.id }).ok).toBe(false)
  })

  it('26. Dr. Beverly Crusher: doubles life-gain triggers of permanents you control (including herself), not opponent life gain', () => {
    const game = familyTable(cards) as any
    const crusher = game.put(1, 'Dr. Beverly Crusher', 'crusher')
    const oppCrusher = game.put(2, 'Dr. Beverly Crusher', 'opp-crusher')

    // Seat 1 casts Healing Salve (mode 0: target player gains 3 life) -> Dr. Crusher triggers TWICE -> 2 +1/+1 counters!
    game.run('Healing Salve', { targetSeatId: 1 }, { modeIndexes: [0] })
    expect(game.seats[0].lifeTotal).toBe(23)
    expect(getCounterAmount(crusher, '+1/+1')).toBe(2)
    expect(getCounterAmount(oppCrusher, '+1/+1')).toBe(0)

    // Opponent gaining life does not trigger seat 1's Dr. Crusher
    const oppSalve = putHand(game, 2, 'Healing Salve', 'opp-salve')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    const c2 = castSpell(game.seats, game.state, 2, oppSalve.id, getCardSpellDefinition(oppSalve), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { modeIndexes: [0] }) as any
    expect(c2.ok, c2.error).toBe(true)
    drainLimited(game)
    expect(getCounterAmount(crusher, '+1/+1')).toBe(2) // unchanged
    expect(getCounterAmount(oppCrusher, '+1/+1')).toBe(2) // doubled for seat 2
  })

  it("27. Dr. Joseph M'Benga: grants hexproof to other creatures you control with counters (not self/without counters) and doubles all counters you put on creatures you control", () => {
    const game = familyTable(cards) as any
    const mbenga = game.put(1, "Dr. Joseph M'Benga", 'mbenga')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    mbenga.plusOneCounters = 1

    // Before counters: bears does NOT have hexproof; M'Benga himself does NOT have hexproof ("Other")
    expect(derived(game, bears).keywords).not.toContain('Hexproof')
    expect(derived(game, mbenga).keywords).not.toContain('Hexproof')

    // Culber and Stamets puts 1 +1/+1 counter on bears -> M'Benga doubles it to 2!
    game.run('Culber and Stamets, Star-Crossed', {}, {}, [['0'], bears.id])
    expect(getCounterAmount(bears, '+1/+1')).toBe(2)
    expect(derived(game, bears).keywords).toContain('Hexproof')

    // Opponent creature is NOT doubled when you put counters on it
    const cs1 = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Culber and Stamets, Star-Crossed')
    game.kill(cs1.id)
    game.drain()
    const cs2 = putHand(game, 1, 'Culber and Stamets, Star-Crossed', 'cs-2')
    const c2 = castSpell(game.seats, game.state, 1, cs2.id, getCardSpellDefinition(cs2), {}, getBattlefieldTriggeredAbilities, {}) as any
    expect(c2.ok, c2.error).toBe(true)
    drainLimited(game, [['0'], oppBears.id])
    expect(getCounterAmount(oppBears, '+1/+1')).toBe(1)

    // Non-creature permanent (Spacecraft) is NOT doubled; another creature with charge/stun counters IS doubled
    const ship = putHand(game, 1, 'Lumen-Class Frigate', 'ship')
    const scott = game.put(1, 'Chief Montgomery Scott', 'scott')
    scott.enteredTurnNumber = 0
    game.put(1, 'Plains', 'p1')
    game.act(scott.id, { index: 0 }, [ship.id])
    expect(getCounterAmount(game.find(ship.id), 'charge')).toBe(1) // Spacecraft is not a creature -> not doubled
  })

  it('28. Dr. Leonard "Bones" McCoy: has flash; Mode 0 returns non-Doctor permanent card from graveyard (rejects Doctor/instant); Mode 1 returns died creature at next end step with +1/+1 counter', () => {
    const game = familyTable(cards) as any
    const myBears = putGraveyard(game, 1, 'Grizzly Bears', 'gy-bears')
    const myDoctor = putGraveyard(game, 1, 'Dr. Beverly Crusher', 'gy-doctor')
    const myShock = putGraveyard(game, 1, 'Shock', 'gy-shock')

    // Mode 0: offers non-Doctor permanent card (Bears), NOT Doctor, NOT Instant
    const m1 = putHand(game, 1, 'Dr. Leonard "Bones" McCoy', 'bones-1')
    expect(derived(game, m1).keywords).toContain('Flash')
    const c1 = castSpell(game.seats, game.state, 1, m1.id, getCardSpellDefinition(m1), {}, getBattlefieldTriggeredAbilities, {}) as any
    expect(c1.ok, c1.error).toBe(true)
    game.resolve()
    const pick0 = resolvePendingKeywordChoice(game.seats, game.state, 1, { values: ['0'], cardIds: ['0'] }, getBattlefieldTriggeredAbilities) as any
    expect(pick0.ok, pick0.error).toBe(true)
    expect(game.offered()).toContain(myBears.id)
    expect(game.offered()).not.toContain(myDoctor.id)
    expect(game.offered()).not.toContain(myShock.id)
    drainLimited(game, [myBears.id])
    expect(game.zone(1, 'handCards')).toContain(myBears.id)

    // Mode 1: choose another creature (opponent's Grizzly Bears), kill it this turn -> returns under owner's control (seat 2!) with +1/+1 counter at next end step
    game.kill(m1.id)
    game.drain()
    putGraveyard(game, 1, 'Mountain', 'gy-mtn-for-mode0')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    const m2 = putHand(game, 1, 'Dr. Leonard "Bones" McCoy', 'bones-2')
    const c2 = castSpell(game.seats, game.state, 1, m2.id, getCardSpellDefinition(m2), {}, getBattlefieldTriggeredAbilities, {}) as any
    expect(c2.ok, c2.error).toBe(true)
    drainLimited(game, [['1'], [oppBears.id]])

    // Kill oppBears -> stays in graveyard until end step
    game.kill(oppBears.id)
    game.drain()
    expect(game.zone(2, 'graveyardCards')).toContain(oppBears.id)
    expect(game.seatOf(oppBears.id)).toBeUndefined()

    // Advance to end step -> delayed trigger returns it under owner's control (seat 2) with a +1/+1 counter!
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.seatOf(oppBears.id)).toBe(2)
    expect(getCounterAmount(game.find(oppBears.id), '+1/+1')).toBe(1)
  })

  it('29. Dr. McCoy, Surly Surgeon: ETB puts +1/+1 counter on another creature you control; replaces destruction (Murder, lethal damage, Wrath) by removing all +1/+1 counters and healing damage (not self)', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')

    // ETB puts +1/+1 counter on bears (not self)
    game.run('Dr. McCoy, Surly Surgeon', {}, {}, [bears.id])
    const mccoy = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Dr. McCoy, Surly Surgeon')
    expect(getCounterAmount(bears, '+1/+1')).toBe(1)

    // Add a 2nd +1/+1 counter and mark 2 non-lethal damage, then cast Murder targeting bears ->
    // instead removes ALL +1/+1 counters (both!) and heals all marked damage!
    bears.plusOneCounters = 2
    bears.damageMarked = 2
    game.run('Murder', { targetCardId: bears.id })
    expect(game.seatOf(bears.id)).toBe(1) // survived!
    expect(getCounterAmount(bears, '+1/+1')).toBe(0) // all +1/+1 counters removed
    expect(bears.damageMarked).toBe(0) // all damage healed (CR 701.69a)

    // Without +1/+1 counters, Murder destroys bears normally; and put +1/+1 counter on bears for lethal damage SBA test
    bears.plusOneCounters = 1
    // 2/2 with +1/+1 counter = 3/3; Lightning Bolt deals 3 lethal damage -> SBA would destroy -> replaced!
    game.run('Lightning Bolt', { targetCardId: bears.id })
    expect(game.seatOf(bears.id)).toBe(1)
    expect(getCounterAmount(bears, '+1/+1')).toBe(0)
    expect(bears.damageMarked).toBe(0)

    // Wrath of God destroys Dr. McCoy (even if he has a +1/+1 counter — "another"!), while saving bears if bears has a +1/+1 counter!
    mccoy.plusOneCounters = 1
    bears.plusOneCounters = 1
    game.run('Wrath of God')
    expect(game.seatOf(mccoy.id)).toBeUndefined() // "another" -> Dr. McCoy dies
    expect(game.seatOf(bears.id)).toBe(1) // saved simultaneously!
    expect(getCounterAmount(bears, '+1/+1')).toBe(0)
  })
})
