import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  getCardSpellSummary,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell, playBasicLand } from '../server/rules-engine.mjs'
import { hasPlayerEffect } from '../server/rules-state/player-effects.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const P09_CARDS = [
  'Khaaaaaaaaaaaannn!',
  'Live Long and Prosper',
  'Make It So',
  'Merciful Mandate',
  'Mirror Universe Intrusion',
  'Open Communications',
  'Pattern Buffer Preservation',
  'Planetary Bombardment',
  'Pure Energy',
  'Red Alert!',
  'Right of Vengeance',
  'Rules of Acquisition',
  'Shields Up!',
  'Stray from History',
  'Temporal Tribulation',
  'Test of Conviction',
  'Test of Courage',
  'Test of Identity',
  'Test of Loyalty',
  'Test of Priorities',
  'The Destruction of Praxis',
  'The Needs of the Many',
  'The Promise of Kahless',
  "There's Coffee in that Nebula",
  'Transporter Malfunction',
  'Vulcan Mind-Meld',
]

const HELPER_CARDS = [
  'Grizzly Bears',
  'Hill Giant',
  'Air Elemental',
  'Colossal Dreadmaw',
  'Elvish Warrior',
  "Alexander, Ship's Fool",
  'Atmospheric Greenhouse',
  'Sol Ring',
  'Hedron Archive',
  'Counterspell',
  'Shock',
  'Seven of Nine',
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Wastes',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...P09_CARDS, ...HELPER_CARDS])
}, 30_000)

function putLibraryCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.mainDeck.push(card)
  seat.deckCount = seat.mainDeck.length
  return card
}

function putGraveyardCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.graveyardCards.push(card)
  seat.graveyardCount = seat.graveyardCards.length
  return card
}

function putHandCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
  return card
}

function castCard(game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) {
  const def = getCardSpellDefinition(card)
  return castSpell(
    game.seats, game.state, seatId, card.id, def,
    targets, getBattlefieldTriggeredAbilities, choices,
  ) as any
}

function setMana(game: any, seatId: number, mana: Record<string, number>) {
  const seat = game.seats[seatId - 1]
  for (const k of Object.keys(seat.manaCounters)) seat.manaCounters[k] = 0
  Object.assign(seat.manaCounters, mana)
}

function syncState(game: any, next: any) {
  for (const key of Object.keys(game.state)) {
    if (!Object.hasOwn(next, key)) delete game.state[key]
  }
  Object.assign(game.state, next)
}

describe('TRK/TRC Package P09 — Instants & Sorceries (26 cards)', () => {
  it('1. Khaaaaaaaaaaaannn!: deals twice X damage to target creature and exiles it if it would die this turn', () => {
    const game = familyTable(cards) as any
    const air = game.put(2, 'Air Elemental', 'opp-air')
    const dread = game.put(2, 'Colossal Dreadmaw', 'opp-dread')

    // Illegal target: player rejected
    const bad = game.cast('Khaaaaaaaaaaaannn!', { targetSeatId: 2 }, { xValue: 2 })
    expect(bad.ok).toBe(false)

    // X = 2 -> 4 lethal damage to 4/4 Air Elemental -> exiled instead of graveyard
    const r1 = game.run('Khaaaaaaaaaaaannn!', { targetCardId: air.id }, { xValue: 2 })
    expect(r1.ok).toBe(true)
    expect(game.seatOf(air.id)).toBeUndefined()
    expect(game.zone(2, 'exileCards')).toContain(air.id)
    expect(game.zone(2, 'graveyardCards')).not.toContain(air.id)

    // X = 1 -> 2 nonlethal damage to 6/6 Colossal Dreadmaw, then dies later this turn -> exiled instead
    const r2 = game.run('Khaaaaaaaaaaaannn!', { targetCardId: dread.id }, { xValue: 1 })
    expect(r2.ok).toBe(true)
    expect(game.seatOf(dread.id)).toBe(2)
    expect(dread.damageMarked).toBe(2)
    game.kill(dread.id)
    expect(game.zone(2, 'exileCards')).toContain(dread.id)
    expect(game.zone(2, 'graveyardCards')).not.toContain(dread.id)
  })

  it('2. Live Long and Prosper: cannot be countered, doubles life (including negative), draws cards equal to hand size, no max hand size until next turn', () => {
    const game = familyTable(cards) as any
    for (let i = 1; i <= 10; i += 1) putLibraryCard(game, 1, 'Plains', `lib-${i}`)
    putLibraryCard(game, 2, 'Plains', 'opp-lib-1')
    putHandCard(game, 1, 'Plains', 'h1')
    putHandCard(game, 1, 'Island', 'h2')
    putHandCard(game, 1, 'Swamp', 'h3')
    const spell = putHandCard(game, 1, 'Live Long and Prosper', 'llap')
    const counter = putHandCard(game, 2, 'Counterspell', 'opp-cs')

    game.seats[0].lifeTotal = 15
    const c1 = castCard(game, 1, spell)
    expect(c1.ok).toBe(true)
    const llapStackId = game.state.stack[0].id

    // Opponent casts Counterspell — cannot counter Live Long and Prosper
    game.pass(1)
    const c2 = castCard(game, 2, counter, { stackObjectId: llapStackId })
    expect(c2.ok).toBe(true)
    game.drain()

    // Life doubled: 15 -> 30; hand was 3 -> drew 3 -> 6
    expect(game.seats[0].lifeTotal).toBe(30)
    expect(game.seats[0].handCards).toHaveLength(6)
    expect(hasPlayerEffect(game.state, 'noMaximumHandSize', 1)).toBe(true)

    // Still active during opponent's turn; expires at start of seat 1's next turn
    Object.assign(game.state, { step: 'cleanup', prioritySeatId: 1, attackers: [], blockers: [] })
    const toOpp = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
    expect(toOpp.ok).toBe(true)
    syncState(game, toOpp.turnState)
    expect(hasPlayerEffect(game.state, 'noMaximumHandSize', 1)).toBe(true)

    Object.assign(game.state, { step: 'cleanup', prioritySeatId: 2, attackers: [], blockers: [] })
    const toMine = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
    expect(toMine.ok).toBe(true)
    syncState(game, toMine.turnState)
    expect(hasPlayerEffect(game.state, 'noMaximumHandSize', 1)).toBe(false)

    // CR 701.10d negative life total doubles negatively (-5 -> -10)
    game.state.step = 'precombatMain'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.seats[0].lifeTotal = -5
    const rNeg = game.run('Live Long and Prosper')
    expect(rNeg.ok).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(-10)
  })

  it('3. Make It So: modal (untap permanent + target player draws 2 with CR 608.2b partial resolve; or 1/1 red Officer + draw 2) & triggers face-a-dilemma', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Seven of Nine', 'seven')
    const ring = game.put(1, 'Sol Ring', 'my-ring')
    ring.rotation = 90
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
    for (let i = 1; i <= 8; i += 1) putLibraryCard(game, 1, 'Plains', `lib1-${i}`)
    for (let i = 1; i <= 6; i += 1) putLibraryCard(game, 2, 'Plains', `lib2-${i}`)

    // Negative: Mode 0 cannot target opponent's permanent
    const bad = game.cast('Make It So', { targetCardId: oppRing.id, secondTargetSeatId: 2 }, { modeIndexes: [0] })
    expect(bad.ok).toBe(false)

    // Mode 0: untaps my-ring, seat 2 draws 2; Seven of Nine triggers and draws 1 for seat 1
    const hand1Before = game.seats[0].handCards.length
    const r0 = game.run('Make It So', { targetCardId: ring.id, secondTargetSeatId: 2 }, { modeIndexes: [0] })
    expect(r0.ok).toBe(true)
    expect(ring.rotation).toBe(0)
    expect(game.seats[1].handCards).toHaveLength(2)
    expect(game.seats[0].handCards.length).toBe(hand1Before + 1)

    // Mode 0 CR 608.2b partial resolution: if permanent leaves before resolution, target player still draws 2
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    bears.rotation = 90
    const castPartial = game.cast('Make It So', { targetCardId: bears.id, secondTargetSeatId: 2 }, { modeIndexes: [0] })
    expect(castPartial.ok).toBe(true)
    game.kill(bears.id)
    game.drain()
    expect(game.seats[1].handCards).toHaveLength(4)

    // Mode 1: creates 1/1 red Officer creature token and draws 2 (+1 from Seven of Nine)
    const hand1BeforeM1 = game.seats[0].handCards.length
    const r1 = game.run('Make It So', {}, { modeIndexes: [1] })
    expect(r1.ok).toBe(true)
    const officers = game.tokens(1, 'Officer')
    expect(officers).toHaveLength(1)
    expect(officers[0].power).toBe(1)
    expect(officers[0].toughness).toBe(1)
    expect(officers[0].colors).toEqual(['R'])
    expect(officers[0].type_line).toMatch(/Officer/)
    expect(game.seats[0].handCards.length).toBe(hand1BeforeM1 + 3)
  })

  it('4. Merciful Mandate: untaps all creatures you control; outside combat does not end combat; during combat may decline or accept to end combat and exile stack including itself', () => {
    const game = familyTable(cards) as any
    const b1 = game.put(1, 'Grizzly Bears', 'b1')
    const b2 = game.put(1, 'Hill Giant', 'b2')
    const oppB = game.put(2, 'Grizzly Bears', 'opp-b')
    b1.rotation = 90
    b2.rotation = 90
    oppB.rotation = 90

    // Outside combat (precombatMain): untaps only own creatures, goes to graveyard, no choice prompt
    const mMain = putHandCard(game, 1, 'Merciful Mandate', 'mm-main')
    const cMain = castCard(game, 1, mMain)
    expect(cMain.ok).toBe(true)
    game.drain()
    expect(b1.rotation).toBe(0)
    expect(b2.rotation).toBe(0)
    expect(oppB.rotation).toBe(90)
    expect(game.zone(1, 'graveyardCards')).toContain(mMain.id)
    expect(game.state.step).toBe('precombatMain')

    // During combat — decline ending combat
    b1.rotation = 90
    game.state.step = 'declareAttackers'
    game.state.attackers = [{ cardId: oppB.id, defendingSeatId: 1 }]
    const mDecline = putHandCard(game, 1, 'Merciful Mandate', 'mm-decline')
    const cDec = castCard(game, 1, mDecline)
    expect(cDec.ok).toBe(true)
    game.drain(['no'])
    expect(b1.rotation).toBe(0)
    expect(game.state.step).toBe('declareAttackers')
    expect(game.state.attackers).toHaveLength(1)
    expect(game.zone(1, 'graveyardCards')).toContain(mDecline.id)

    // During combat — accept ending combat: clears attackers/blockers, exiles pending Shock AND Merciful Mandate, advances to postcombatMain
    b1.rotation = 90
    const pendingShock = putHandCard(game, 2, 'Shock', 'pending-shock')
    game.state.prioritySeatId = 2
    const cShock = castCard(game, 2, pendingShock, { targetSeatId: 1 })
    expect(cShock.ok).toBe(true)
    game.pass(2)
    const mAccept = putHandCard(game, 1, 'Merciful Mandate', 'mm-accept')
    const cAcc = castCard(game, 1, mAccept)
    expect(cAcc.ok).toBe(true)
    game.drain(['yes'])
    expect(b1.rotation).toBe(0)
    expect(game.state.attackers).toHaveLength(0)
    expect(game.state.stack).toHaveLength(0)
    expect(game.state.step).toBe('postcombatMain')
    expect(game.zone(1, 'exileCards')).toContain(mAccept.id)
    expect(game.zone(2, 'exileCards')).toContain(pendingShock.id)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('5. Mirror Universe Intrusion: unkicked copies target opponent creature with menace; kicked copies each creature target opponent controls with menace', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')

    // Client summary exposes optional kicker cost
    const card = putHandCard(game, 1, 'Mirror Universe Intrusion', 'mui-1')
    const summary = getZoneSpellSummary(card, game.seats, game.state, game.seats[0], 'hand')
    expect(summary?.optionalCosts?.[0]?.id).toBe('kicker')

    // Negative: unkicked cannot target own creature
    const badOwn = game.cast('Mirror Universe Intrusion', { targetCardId: myBears.id })
    expect(badOwn.ok).toBe(false)

    // Negative: unkicked cannot pass opponent seat target
    const badUnkickedSeat = game.cast('Mirror Universe Intrusion', { secondTargetSeatId: 2 })
    expect(badUnkickedSeat.ok).toBe(false)

    // Unkicked: copies target opponent creature with menace
    const rUnkicked = game.run('Mirror Universe Intrusion', { targetCardId: oppGiant.id })
    expect(rUnkicked.ok).toBe(true)
    const giantCopies = game.tokens(1, 'Hill Giant')
    expect(giantCopies).toHaveLength(1)
    expect(deriveCardCharacteristics(giantCopies[0], game.state.continuousEffects ?? [], game.seats, game.state).keywords).toContain('Menace')

    // Negative: kicked cannot target a creature slot
    const badKickedCard = game.cast('Mirror Universe Intrusion', { targetCardId: oppBears.id }, { costs: { optional: ['kicker'] } })
    expect(badKickedCard.ok).toBe(false)

    // Kicked: targets opponent (secondTargetSeatId: 2) and copies EVERY creature they control with menace
    const rKicked = game.run('Mirror Universe Intrusion', { secondTargetSeatId: 2 }, { costs: { optional: ['kicker'] } })
    expect(rKicked.ok).toBe(true)
    expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(1)
    expect(game.tokens(1, 'Hill Giant')).toHaveLength(2)
    for (const tok of [...game.tokens(1, 'Grizzly Bears'), ...game.tokens(1, 'Hill Giant')]) {
      expect(deriveCardCharacteristics(tok, game.state.continuousEffects ?? [], game.seats, game.state).keywords).toContain('Menace')
    }
  })

  it('6. Open Communications: draws a card; Beam me up {2}{U} via client-cast summary and graveyard cast', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    putLibraryCard(game, 1, 'Plains', 'lib-1')
    putLibraryCard(game, 1, 'Island', 'lib-2')

    // Normal cast
    const r1 = game.run('Open Communications')
    expect(r1.ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(1)

    // Graveyard Beam me up
    const gyCard = putGraveyardCard(game, 1, 'Open Communications', 'gy-oc')
    const summary = getZoneSpellSummary(gyCard, game.seats, game.state, game.seats[0], 'graveyard')
    expect(summary?.beamMeUpCost).toEqual({ generic: 2, blue: 1 })

    const noBounce = castCard(game, 1, gyCard, {}, { sourceZone: 'beamMeUp' })
    expect(noBounce.ok).toBe(false)

    const ok = castCard(game, 1, gyCard, {}, { sourceZone: 'beamMeUp', beamMeUpReturnCardId: myBears.id })
    expect(ok.ok).toBe(true)
    game.drain()
    expect(game.zone(1, 'handCards')).toContain(myBears.id)
    expect(game.seats[0].handCards).toHaveLength(3)
    expect(game.zone(1, 'exileCards')).toContain(gyCard.id)
  })

  it('7. Pattern Buffer Preservation: looks at top 2, puts 1 in hand and 1 in graveyard; Beam me up {1}{B}', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    putLibraryCard(game, 1, 'Swamp', 'lib-bottom')
    const top2 = putLibraryCard(game, 1, 'Hill Giant', 'lib-top2')
    const top1 = putLibraryCard(game, 1, 'Sol Ring', 'lib-top1')

    // Normal cast: choose Sol Ring -> hand; Hill Giant -> graveyard
    const r1 = game.run('Pattern Buffer Preservation', {}, {}, [[top1.id]])
    expect(r1.ok).toBe(true)
    expect(game.zone(1, 'handCards')).toContain(top1.id)
    expect(game.zone(1, 'graveyardCards')).toContain(top2.id)

    // Beam me up {1}{B} from graveyard
    const gyCard = putGraveyardCard(game, 1, 'Pattern Buffer Preservation', 'gy-pbp')
    const summary = getZoneSpellSummary(gyCard, game.seats, game.state, game.seats[0], 'graveyard')
    expect(summary?.beamMeUpCost).toEqual({ generic: 1, black: 1 })

    const nextTop = putLibraryCard(game, 1, 'Plains', 'lib-top3')
    const ok = castCard(game, 1, gyCard, {}, { sourceZone: 'beamMeUp', beamMeUpReturnCardId: myBears.id })
    expect(ok.ok).toBe(true)
    game.drain([[nextTop.id]])
    expect(game.zone(1, 'handCards')).toContain(myBears.id)
    expect(game.zone(1, 'handCards')).toContain(nextTop.id)
    expect(game.zone(1, 'graveyardCards')).toContain('lib-bottom')
    expect(game.zone(1, 'exileCards')).toContain(gyCard.id)
  })

  it('8. Planetary Bombardment: deals 2 damage normally, 4 damage if a creature died this turn', () => {
    const game = familyTable(cards) as any
    const giant = game.put(2, 'Hill Giant', 'opp-giant')
    const air = game.put(2, 'Air Elemental', 'opp-air')
    const fodder = game.put(1, 'Grizzly Bears', 'fodder')

    // Rejects player target
    expect(game.cast('Planetary Bombardment', { targetSeatId: 2 }).ok).toBe(false)

    // No creature died -> 2 damage (3/3 survives)
    const r1 = game.run('Planetary Bombardment', { targetCardId: giant.id })
    expect(r1.ok).toBe(true)
    expect(game.seatOf(giant.id)).toBe(2)
    expect(giant.damageMarked).toBe(2)

    // Kill fodder -> morbid active -> 4 damage kills 4/4 Air Elemental
    game.kill(fodder.id)
    const r2 = game.run('Planetary Bombardment', { targetCardId: air.id })
    expect(r2.ok).toBe(true)
    expect(game.seatOf(air.id)).toBeUndefined()
    expect(game.zone(2, 'graveyardCards')).toContain(air.id)
  })

  it('9. Pure Energy: distributes 2 +1/+1 counters among 1 or 2 target creatures; Beam me up {2}{W}', () => {
    const game = familyTable(cards) as any
    const b1 = game.put(1, 'Grizzly Bears', 'b1')
    const b2 = game.put(1, 'Hill Giant', 'b2')

    // Negative: 0 targets rejected
    expect(game.cast('Pure Energy', { targetCardIds: [] }).ok).toBe(false)

    // Single target gets both counters (2); invalid division rejected
    expect(game.cast('Pure Energy', { targetCardIds: [b1.id, b2.id], divisions: [2, 1] }).ok).toBe(false)
    const r1 = game.run('Pure Energy', { targetCardIds: [b1.id], divisions: [2] })
    expect(r1.ok).toBe(true)
    expect(b1.plusOneCounters).toBe(2)

    // Two targets split 1 and 1 via Beam me up {2}{W}
    const gyCard = putGraveyardCard(game, 1, 'Pure Energy', 'gy-pe')
    const summary = getZoneSpellSummary(gyCard, game.seats, game.state, game.seats[0], 'graveyard')
    expect(summary?.beamMeUpCost).toEqual({ generic: 2, white: 1 })

    const b3 = game.put(1, 'Grizzly Bears', 'b3')
    const ok = castCard(game, 1, gyCard, {
      targetCardIds: [b1.id, b2.id],
      divisions: [1, 1],
    }, { sourceZone: 'beamMeUp', beamMeUpReturnCardId: b3.id })
    expect(ok.ok, ok.error).toBe(true)
    game.drain()
    expect(b1.plusOneCounters).toBe(3)
    expect(b2.plusOneCounters).toBe(1)
    expect(game.zone(1, 'handCards')).toContain(b3.id)
    expect(game.zone(1, 'exileCards')).toContain(gyCard.id)
  })

  it('10. Red Alert!: costs {2} less if a creature is attacking you; creatures you control get +2/+0 until end of turn', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    const spell = putHandCard(game, 1, 'Red Alert!', 'red-alert')

    // Not being attacked: costs {2}{R}, cannot cast with only {R}
    setMana(game, 1, { red: 1 })
    const failNoAttack = castCard(game, 1, spell)
    expect(failNoAttack.ok).toBe(false)

    // Creature attacking seat 1: costs only {R}
    oppBears.enteredTurnNumber = 0
    game.attackAs(2, oppBears.id)
    game.state.prioritySeatId = 1
    setMana(game, 1, { red: 1 })
    const summary = getZoneSpellSummary(spell, game.seats, game.state, game.seats[0], 'hand')
    expect(summary).toBeTruthy()

    const okReduced = castCard(game, 1, spell)
    expect(okReduced.ok, okReduced.error).toBe(true)
    game.drain()

    const myDerived = deriveCardCharacteristics(myBears, game.state.continuousEffects ?? [], game.seats, game.state)
    const oppDerived = deriveCardCharacteristics(oppBears, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(myDerived.power).toBe(4)
    expect(myDerived.toughness).toBe(2)
    expect(oppDerived.power).toBe(2)
  })

  it('11. Right of Vengeance: until EOT, whenever a creature deals combat damage to you, destroys it and creates a 2/1 red Klingon Warrior with haste', () => {
    const game = familyTable(cards) as any
    const opp1 = game.put(2, 'Grizzly Bears', 'opp-1')
    const opp2 = game.put(2, 'Hill Giant', 'opp-2')
    opp1.enteredTurnNumber = 0
    opp2.enteredTurnNumber = 0

    // Cast Right of Vengeance on opponent's turn before combat damage
    game.attackAs(2, opp1.id, opp2.id)
    game.state.prioritySeatId = 1
    const r = game.run('Right of Vengeance')
    expect(r.ok).toBe(true)

    // Noncombat damage (Shock) does NOT trigger Right of Vengeance
    const shock = putHandCard(game, 2, 'Shock', 'opp-shock')
    game.state.prioritySeatId = 2
    expect(castCard(game, 2, shock, { targetSeatId: 1 }).ok).toBe(true)
    game.drain()
    expect(game.tokens(1, 'Klingon Warrior')).toHaveLength(0)

    // Combat damage from both creatures triggers twice: destroys both and creates 2 Klingon Warriors with haste
    game.dealCombatDamage()
    game.drain()
    expect(game.zone(2, 'graveyardCards')).toContain(opp1.id)
    expect(game.zone(2, 'graveyardCards')).toContain(opp2.id)
    const warriors = game.tokens(1, 'Klingon Warrior')
    expect(warriors).toHaveLength(2)
    expect(warriors[0].power).toBe(2)
    expect(warriors[0].toughness).toBe(1)
    expect(warriors[0].colors).toEqual(['R'])
    expect(warriors[0].keywords).toContain('Haste')
  })

  it('12. Rules of Acquisition: Mode 0 steals opponent nonland permanent and that opponent draws 3; Mode 1 donates your nonland permanent and if they gain control you draw 3', () => {
    const game = familyTable(cards) as any
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
    const oppLand = game.put(2, 'Plains', 'opp-land')
    const myRing = game.put(1, 'Sol Ring', 'my-ring')
    const myLand = game.put(1, 'Plains', 'my-land')
    for (let i = 1; i <= 6; i += 1) putLibraryCard(game, 1, 'Plains', `lib1-${i}`)
    for (let i = 1; i <= 6; i += 1) putLibraryCard(game, 2, 'Plains', `lib2-${i}`)

    // Negative: Mode 0 rejects land
    expect(game.cast('Rules of Acquisition', { targetCardId: oppLand.id }, { modeIndexes: [0] }).ok).toBe(false)

    // Mode 0: seat 1 gains control of oppRing, seat 2 draws 3
    const r0 = game.run('Rules of Acquisition', { targetCardId: oppRing.id }, { modeIndexes: [0] })
    expect(r0.ok).toBe(true)
    expect(game.seatOf(oppRing.id)).toBe(1)
    expect(game.seats[1].handCards).toHaveLength(3)

    // Negative: Mode 1 rejects land
    expect(game.cast('Rules of Acquisition', { targetSeatId: 2, secondTargetCardId: myLand.id }, { modeIndexes: [1] }).ok).toBe(false)

    // Mode 1: seat 2 gains control of myRing, seat 1 draws 3
    const hand1Before = game.seats[0].handCards.length
    const r1 = game.run('Rules of Acquisition', { targetSeatId: 2, secondTargetCardId: myRing.id }, { modeIndexes: [1] })
    expect(r1.ok).toBe(true)
    expect(game.seatOf(myRing.id)).toBe(2)
    expect(game.seats[0].handCards.length).toBe(hand1Before + 3)
  })

  it('13. Shields Up!: grants hexproof & indestructible until EOT to artifact or creature you control, +1/+1 counter only if creature', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const myRing = game.put(1, 'Sol Ring', 'my-ring')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')

    // Rejects opponent's creature
    expect(game.cast('Shields Up!', { targetCardId: oppBears.id }).ok).toBe(false)

    // On creature: hexproof, indestructible, and +1/+1 counter
    expect(game.run('Shields Up!', { targetCardId: myBears.id }).ok).toBe(true)
    const bearCh = deriveCardCharacteristics(myBears, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(bearCh.keywords).toContain('Hexproof')
    expect(bearCh.keywords).toContain('Indestructible')
    expect(myBears.plusOneCounters).toBe(1)

    // On noncreature artifact: hexproof & indestructible, NO +1/+1 counter
    expect(game.run('Shields Up!', { targetCardId: myRing.id }).ok).toBe(true)
    const ringCh = deriveCardCharacteristics(myRing, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(ringCh.keywords).toContain('Hexproof')
    expect(ringCh.keywords).toContain('Indestructible')
    expect(myRing.plusOneCounters ?? 0).toBe(0)
  })

  it('14. Stray from History: Mode 0 returns 1 or 2 creature/Spacecraft cards from your graveyard to hand; Mode 1 exiles chosen nonland card from opponent hand', () => {
    const game = familyTable(cards) as any
    const gyCreature = putGraveyardCard(game, 1, 'Grizzly Bears', 'gy-bear')
    const gyShip = putGraveyardCard(game, 1, 'Atmospheric Greenhouse', 'gy-ship')
    const gySpell = putGraveyardCard(game, 1, 'Shock', 'gy-shock')
    const oppGyBear = putGraveyardCard(game, 2, 'Grizzly Bears', 'opp-gy-bear')

    // Negative: rejects noncreature non-Spacecraft and opponent's graveyard
    expect(game.cast('Stray from History', { targetCardIds: [gySpell.id] }, { modeIndexes: [0] }).ok).toBe(false)
    expect(game.cast('Stray from History', { targetCardIds: [oppGyBear.id] }, { modeIndexes: [0] }).ok).toBe(false)

    // Mode 0: returns both creature and Spacecraft from your graveyard to hand
    const r0 = game.run('Stray from History', { targetCardIds: [gyCreature.id, gyShip.id] }, { modeIndexes: [0] })
    expect(r0.ok).toBe(true)
    expect(game.zone(1, 'handCards')).toContain(gyCreature.id)
    expect(game.zone(1, 'handCards')).toContain(gyShip.id)

    // Mode 1: opponent reveals hand, you choose a nonland card (land excluded) and exile it
    const oppLand = putHandCard(game, 2, 'Plains', 'opp-plains')
    const oppRing = putHandCard(game, 2, 'Sol Ring', 'opp-ring')
    const oppBear = putHandCard(game, 2, 'Grizzly Bears', 'opp-bear')
    const c1 = game.cast('Stray from History', { targetSeatId: 2 }, { modeIndexes: [1] })
    expect(c1.ok).toBe(true)
    game.resolve()
    const offered = game.offered()
    expect(offered).toContain(oppRing.id)
    expect(offered).toContain(oppBear.id)
    expect(offered).not.toContain(oppLand.id)
    game.drain([[oppRing.id]])
    expect(game.zone(2, 'exileCards')).toContain(oppRing.id)
    expect(game.zone(2, 'handCards')).toContain(oppLand.id)
    expect(game.zone(2, 'handCards')).toContain(oppBear.id)
  })

  it('15. Temporal Tribulation: exiles two target permanents you control and returns them at next end step; Flashback {5}{U} exiles itself', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const myRing = game.put(1, 'Sol Ring', 'my-ring')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')

    // Negative: only 1 target rejected; opponent permanent rejected
    expect(game.cast('Temporal Tribulation', { targetCardIds: [myBears.id] }).ok).toBe(false)
    expect(game.cast('Temporal Tribulation', { targetCardIds: [myBears.id, oppBears.id] }).ok).toBe(false)

    // Normal cast: exiles both, returns at next end step
    const r1 = game.run('Temporal Tribulation', { targetCardIds: [myBears.id, myRing.id] })
    expect(r1.ok).toBe(true)
    expect(game.zone(1, 'exileCards')).toContain(myBears.id)
    expect(game.zone(1, 'exileCards')).toContain(myRing.id)

    game.step('postcombatMain', 1)
    game.drain()
    expect(game.seatOf(myBears.id)).toBe(1)
    expect(game.seatOf(myRing.id)).toBe(1)

    // Flashback {5}{U} via definition + client-cast summary and graveyard cast
    const gyCard = putGraveyardCard(game, 1, 'Temporal Tribulation', 'gy-tt')
    expect(getCardSpellDefinition(gyCard)?.flashbackCost).toEqual({ generic: 5, blue: 1 })
    const summary = getZoneSpellSummary(gyCard, game.seats, game.state, game.seats[0], 'graveyard')
    expect(summary).toBeTruthy()

    setMana(game, 1, { colorless: 4, blue: 1 })
    expect(castCard(game, 1, gyCard, { targetCardIds: [myBears.id, myRing.id] }, { sourceZone: 'graveyard' }).ok).toBe(false)

    setMana(game, 1, { colorless: 5, blue: 1 })
    const fb = castCard(game, 1, gyCard, { targetCardIds: [myBears.id, myRing.id] }, { sourceZone: 'graveyard' })
    expect(fb.ok, fb.error).toBe(true)
    game.drain()
    expect(game.zone(1, 'exileCards')).toContain(gyCard.id)
    expect(game.zone(1, 'exileCards')).toContain(myBears.id)
    expect(game.zone(1, 'exileCards')).toContain(myRing.id)
  })

  it('16. Test of Conviction: Mode 0 puts +1/+1 counter on each creature you control; Mode 1 target opponent draws 1 and you draw 2', () => {
    const game = familyTable(cards) as any
    const b1 = game.put(1, 'Grizzly Bears', 'b1')
    const b2 = game.put(1, 'Hill Giant', 'b2')
    const oppB = game.put(2, 'Grizzly Bears', 'opp-b')
    for (let i = 1; i <= 4; i += 1) putLibraryCard(game, 1, 'Plains', `l1-${i}`)
    for (let i = 1; i <= 4; i += 1) putLibraryCard(game, 2, 'Plains', `l2-${i}`)

    // Mode 0
    expect(game.run('Test of Conviction', {}, { modeIndexes: [0] }).ok).toBe(true)
    expect(b1.plusOneCounters).toBe(1)
    expect(b2.plusOneCounters).toBe(1)
    expect(oppB.plusOneCounters ?? 0).toBe(0)

    // Negative: Mode 1 rejects targeting self
    expect(game.cast('Test of Conviction', { targetSeatId: 1 }, { modeIndexes: [1] }).ok).toBe(false)
    game.seats[0].handCards = []
    game.seats[0].handCount = 0

    // Mode 1
    expect(game.run('Test of Conviction', { targetSeatId: 2 }, { modeIndexes: [1] }).ok).toBe(true)
    expect(game.seats[1].handCards).toHaveLength(1)
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('17. Test of Courage: Mode 0 exiles graveyard card and gains 2 life; Mode 1 destroys artifact/enchantment with MV <= 3', () => {
    const game = familyTable(cards) as any
    const oppGy = putGraveyardCard(game, 2, 'Shock', 'opp-gy')
    const solRing = game.put(2, 'Sol Ring', 'opp-sol')
    const archive = game.put(2, 'Hedron Archive', 'opp-archive')

    // Mode 0: exiles target card from any graveyard + gain 2 life
    expect(game.run('Test of Courage', { targetCardId: oppGy.id }, { modeIndexes: [0] }).ok).toBe(true)
    expect(game.zone(2, 'exileCards')).toContain(oppGy.id)
    expect(game.seats[0].lifeTotal).toBe(22)

    // Negative: Mode 1 rejects MV 4 artifact
    expect(game.cast('Test of Courage', { targetCardId: archive.id }, { modeIndexes: [1] }).ok).toBe(false)

    // Mode 1: destroys MV 1 artifact
    expect(game.run('Test of Courage', { targetCardId: solRing.id }, { modeIndexes: [1] }).ok).toBe(true)
    expect(game.zone(2, 'graveyardCards')).toContain(solRing.id)
  })

  it('18. Test of Identity: Mode 0 buffs target Klingon +1/+1 & double strike; Mode 1 discards a card and if you do draws 2', () => {
    const game = familyTable(cards) as any
    const klingon = game.put(1, "Alexander, Ship's Fool", 'klingon')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    for (let i = 1; i <= 4; i += 1) putLibraryCard(game, 1, 'Mountain', `lib-${i}`)

    // Negative: Mode 0 rejects non-Klingon
    expect(game.cast('Test of Identity', { targetCardId: bear.id }, { modeIndexes: [0] }).ok).toBe(false)

    // Mode 0: Klingon gets +1/+1 and double strike until EOT
    const beforeP = deriveCardCharacteristics(klingon, game.state.continuousEffects ?? [], game.seats, game.state).power
    const beforeT = deriveCardCharacteristics(klingon, game.state.continuousEffects ?? [], game.seats, game.state).toughness
    expect(game.run('Test of Identity', { targetCardId: klingon.id }, { modeIndexes: [0] }).ok).toBe(true)
    const after = deriveCardCharacteristics(klingon, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(after.power).toBe(beforeP + 1)
    expect(after.toughness).toBe(beforeT + 1)
    expect(after.keywords).toContain('Double strike')

    // Mode 1 with empty hand: cannot discard -> draws 0
    game.seats[0].handCards = []
    game.seats[0].handCount = 0
    expect(game.run('Test of Identity', {}, { modeIndexes: [1] }).ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(0)

    // Mode 1 with a card in hand: discards it and draws 2
    const discardMe = putHandCard(game, 1, 'Plains', 'disc-1')
    expect(game.run('Test of Identity', {}, { modeIndexes: [1] }, [discardMe.id]).ok).toBe(true)
    expect(game.zone(1, 'graveyardCards')).toContain(discardMe.id)
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('19. Test of Loyalty: Mode 0 exiles target card from any graveyard and draws 1; Mode 1 returns creature card from your graveyard to hand', () => {
    const game = familyTable(cards) as any
    const oppGy = putGraveyardCard(game, 2, 'Plains', 'opp-gy')
    const myGyBear = putGraveyardCard(game, 1, 'Grizzly Bears', 'my-gy-bear')
    const myGyShock = putGraveyardCard(game, 1, 'Shock', 'my-gy-shock')
    putLibraryCard(game, 1, 'Swamp', 'lib-1')

    // Mode 0
    expect(game.run('Test of Loyalty', { targetCardId: oppGy.id }, { modeIndexes: [0] }).ok).toBe(true)
    expect(game.zone(2, 'exileCards')).toContain(oppGy.id)
    expect(game.seats[0].handCards).toHaveLength(1)

    // Negative: Mode 1 rejects noncreature or opponent's graveyard
    expect(game.cast('Test of Loyalty', { targetCardId: myGyShock.id }, { modeIndexes: [1] }).ok).toBe(false)
    const oppGyBear = putGraveyardCard(game, 2, 'Grizzly Bears', 'opp-gy-bear')
    expect(game.cast('Test of Loyalty', { targetCardId: oppGyBear.id }, { modeIndexes: [1] }).ok).toBe(false)

    // Mode 1
    expect(game.run('Test of Loyalty', { targetCardId: myGyBear.id }, { modeIndexes: [1] }).ok).toBe(true)
    expect(game.zone(1, 'handCards')).toContain(myGyBear.id)
  })

  it('20. Test of Priorities: Mode 0 surveils 2 then draws 1; Mode 1 blinks target creature you control until next end step', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    putLibraryCard(game, 1, 'Island', 'lib-1')
    putLibraryCard(game, 1, 'Plains', 'lib-2')

    // Mode 0: surveil 2 then draw 1
    expect(game.run('Test of Priorities', {}, { modeIndexes: [0] }).ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(1)

    // Negative: Mode 1 rejects opponent creature
    expect(game.cast('Test of Priorities', { targetCardId: oppBears.id }, { modeIndexes: [1] }).ok).toBe(false)

    // Mode 1: exiles myBears, returns at next end step
    expect(game.run('Test of Priorities', { targetCardId: myBears.id }, { modeIndexes: [1] }).ok).toBe(true)
    expect(game.zone(1, 'exileCards')).toContain(myBears.id)
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.seatOf(myBears.id)).toBe(1)
  })

  it('21. The Destruction of Praxis: -X/-X by distinct land names you control; if X >= 6 creates two 2/1 red Klingon Warriors with haste', () => {
    const game = familyTable(cards) as any
    const dread = game.put(2, 'Colossal Dreadmaw', 'opp-dread')
    const giant = game.put(1, 'Hill Giant', 'my-giant')
    // 3 distinct land names + 1 duplicate Plains
    game.put(1, 'Plains', 'l1')
    game.put(1, 'Plains', 'l1-dup')
    game.put(1, 'Island', 'l2')
    game.put(1, 'Swamp', 'l3')

    // X = 3 -> Hill Giant (3/3) dies, Colossal Dreadmaw becomes 3/3, NO Klingon Warriors created
    expect(game.run('The Destruction of Praxis').ok).toBe(true)
    expect(game.zone(1, 'graveyardCards')).toContain(giant.id)
    const dreadCh = deriveCardCharacteristics(dread, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(dreadCh.power).toBe(3)
    expect(dreadCh.toughness).toBe(3)
    expect(game.tokens(1, 'Klingon Warrior')).toHaveLength(0)

    // Add 3 more distinct land names -> X = 6 -> Colossal Dreadmaw dies AND 2 Klingon Warriors created!
    game.put(1, 'Mountain', 'l4')
    game.put(1, 'Forest', 'l5')
    game.put(1, 'Wastes', 'l6')
    expect(game.run('The Destruction of Praxis').ok).toBe(true)
    expect(game.zone(2, 'graveyardCards')).toContain(dread.id)
    const tokens = game.tokens(1, 'Klingon Warrior')
    expect(tokens).toHaveLength(2)
    expect(tokens[0].power).toBe(2)
    expect(tokens[0].toughness).toBe(1)
    expect(tokens[0].keywords).toContain('Haste')
  })

  it('22. The Needs of the Many: requires sacrificing a creature; grants hexproof+indestructible to your creatures, hexproof & damage prevention to you, and exiles itself', () => {
    const game = familyTable(cards) as any
    const sacFodder = game.put(1, 'Grizzly Bears', 'fodder')
    const survivor = game.put(1, 'Hill Giant', 'survivor')
    const spell = putHandCard(game, 1, 'The Needs of the Many', 'needs')

    // Client summary exposes additional sacrifice cost
    const summary = getZoneSpellSummary(spell, game.seats, game.state, game.seats[0], 'hand')
    expect(summary?.additionalCosts?.length).toBeGreaterThan(0)

    // Negative: fails without paying sacrifice cost
    expect(castCard(game, 1, spell).ok).toBe(false)

    // Pay sacrifice cost with sacFodder
    const ok = castCard(game, 1, spell, {}, { costs: { payments: [{ cardIds: [sacFodder.id] }] } })
    expect(ok.ok, ok.error).toBe(true)
    game.drain()

    expect(game.zone(1, 'graveyardCards')).toContain(sacFodder.id)
    expect(game.zone(1, 'exileCards')).toContain(spell.id)
    const survCh = deriveCardCharacteristics(survivor, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(survCh.keywords).toContain('Hexproof')
    expect(survCh.keywords).toContain('Indestructible')
    expect(hasPlayerEffect(game.state, 'hexproof', 1)).toBe(true)

    // Opponent cannot target seat 1 with Shock (hexproof)
    const oppShock = putHandCard(game, 2, 'Shock', 'opp-shock')
    game.state.prioritySeatId = 2
    expect(castCard(game, 2, oppShock, { targetSeatId: 1 }).ok).toBe(false)

    // Damage dealt to seat 1 this turn is prevented (e.g., seat 1's own Shock to self)
    const selfShock = putHandCard(game, 1, 'Shock', 'self-shock')
    game.state.prioritySeatId = 1
    expect(castCard(game, 1, selfShock, { targetSeatId: 1 }).ok).toBe(true)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('23. The Promise of Kahless: may sacrifice a Klingon or Warrior; if you do, returns all other Klingon and Warrior creature cards from your graveyard', () => {
    const game = familyTable(cards) as any
    const bfKlingon = game.put(1, "Alexander, Ship's Fool", 'bf-klingon')
    const gyKlingon = putGraveyardCard(game, 1, "Alexander, Ship's Fool", 'gy-klingon')
    const gyWarrior = putGraveyardCard(game, 1, 'Elvish Warrior', 'gy-warrior')
    const gyBear = putGraveyardCard(game, 1, 'Grizzly Bears', 'gy-bear')

    // Decline sacrificing (choose empty array): nothing sacrificed, nothing returned
    const rDecline = game.run('The Promise of Kahless', {}, {}, [[]])
    expect(rDecline.ok).toBe(true)
    expect(game.seatOf(bfKlingon.id)).toBe(1)
    expect(game.zone(1, 'graveyardCards')).toContain(gyKlingon.id)
    expect(game.zone(1, 'graveyardCards')).toContain(gyWarrior.id)

    // Sacrifice bfKlingon -> gyKlingon and gyWarrior return; bfKlingon stays in graveyard ("all other"); gyBear stays in graveyard
    const rAccept = game.run('The Promise of Kahless', {}, {}, [[bfKlingon.id]])
    expect(rAccept.ok).toBe(true)
    expect(game.zone(1, 'graveyardCards')).toContain(bfKlingon.id)
    expect(game.seatOf(gyKlingon.id)).toBe(1)
    expect(game.seatOf(gyWarrior.id)).toBe(1)
    expect(game.zone(1, 'graveyardCards')).toContain(gyBear.id)
  })

  it("24. There's Coffee in that Nebula: top 5, may reveal Plains or nonland permanent MV <= 3 to hand, rest to bottom randomly; Beam me up {2}{W}", () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    putLibraryCard(game, 1, 'Island', 'c1-island')
    putLibraryCard(game, 1, 'Hedron Archive', 'c2-mv4')
    putLibraryCard(game, 1, 'Shock', 'c3-instant')
    const plains = putLibraryCard(game, 1, 'Plains', 'c4-plains')
    const bear = putLibraryCard(game, 1, 'Grizzly Bears', 'c5-mv2')

    const deckBefore = game.seats[0].mainDeck.length
    // Only Plains and Grizzly Bears (MV 2 nonland permanent) are eligible; pick Grizzly Bears
    const cast1 = game.cast("There's Coffee in that Nebula")
    expect(cast1.ok).toBe(true)
    game.resolve()
    const offered = game.offered()
    expect(offered).toContain(plains.id)
    expect(offered).toContain(bear.id)
    expect(offered).not.toContain('c1-island')
    expect(offered).not.toContain('c2-mv4')
    expect(offered).not.toContain('c3-instant')
    game.drain([[bear.id]])
    expect(game.zone(1, 'handCards')).toContain(bear.id)
    expect(game.seats[0].mainDeck).toHaveLength(deckBefore - 1)

    // Beam me up {2}{W} from graveyard — put a fresh Plains on top and pick it
    const freshPlains = putLibraryCard(game, 1, 'Plains', 'c6-plains')
    const gyCard = putGraveyardCard(game, 1, "There's Coffee in that Nebula", 'gy-coffee')
    const summary = getZoneSpellSummary(gyCard, game.seats, game.state, game.seats[0], 'graveyard')
    expect(summary?.beamMeUpCost).toEqual({ generic: 2, white: 1 })

    const ok = castCard(game, 1, gyCard, {}, { sourceZone: 'beamMeUp', beamMeUpReturnCardId: myBears.id })
    expect(ok.ok).toBe(true)
    game.drain([[freshPlains.id]])
    expect(game.zone(1, 'handCards')).toContain(myBears.id)
    expect(game.zone(1, 'handCards')).toContain(freshPlains.id)
    expect(game.zone(1, 'exileCards')).toContain(gyCard.id)
  })

  it('25. Transporter Malfunction: deals 3 damage to any target; Beam me up {3}{R}{R}{R}', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')

    // Normal cast targeting creature (3/3 dies)
    expect(game.run('Transporter Malfunction', { targetCardId: oppGiant.id }).ok).toBe(true)
    expect(game.zone(2, 'graveyardCards')).toContain(oppGiant.id)

    // Beam me up {3}{R}{R}{R} targeting opponent player
    const gyCard = putGraveyardCard(game, 1, 'Transporter Malfunction', 'gy-tm')
    const summary = getZoneSpellSummary(gyCard, game.seats, game.state, game.seats[0], 'graveyard')
    expect(summary?.beamMeUpCost).toEqual({ generic: 3, red: 3 })

    const ok = castCard(game, 1, gyCard, { targetSeatId: 2 }, { sourceZone: 'beamMeUp', beamMeUpReturnCardId: myBears.id })
    expect(ok.ok).toBe(true)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.zone(1, 'handCards')).toContain(myBears.id)
    expect(game.zone(1, 'exileCards')).toContain(gyCard.id)
  })

  it('26. Vulcan Mind-Meld: opponent exiles top 1 of your library face down & may play it; you exile top 2 of theirs face down & may play them with mana of any type', () => {
    const game = familyTable(cards) as any
    const myTop = putLibraryCard(game, 1, 'Shock', 'my-top-shock')
    const oppTop2 = putLibraryCard(game, 2, 'Plains', 'opp-top-plains')
    const oppTop1 = putLibraryCard(game, 2, 'Grizzly Bears', 'opp-top-bears')

    // Negative: cannot target self
    expect(game.cast('Vulcan Mind-Meld', { targetSeatId: 1 }).ok).toBe(false)

    // Resolve Vulcan Mind-Meld targeting seat 2
    expect(game.run('Vulcan Mind-Meld', { targetSeatId: 2 }).ok).toBe(true)

    // Cards are exiled face down with lasting play permissions and anyTypeMana
    const myExiled = game.seats[0].exileCards.find((c: any) => c.id === myTop.id)
    const oppExiled1 = game.seats[1].exileCards.find((c: any) => c.id === oppTop1.id)
    const oppExiled2 = game.seats[1].exileCards.find((c: any) => c.id === oppTop2.id)
    expect(myExiled?.isHideawayFaceDown).toBe(true)
    expect(myExiled?.landImpulsePermission?.controllerSeatId).toBe(2)
    expect(myExiled?.landImpulsePermission?.anyTypeMana).toBe(true)
    expect(oppExiled1?.isHideawayFaceDown).toBe(true)
    expect(oppExiled1?.landImpulsePermission?.controllerSeatId).toBe(1)
    expect(oppExiled1?.landImpulsePermission?.anyTypeMana).toBe(true)
    expect(oppExiled2?.isHideawayFaceDown).toBe(true)
    expect(oppExiled2?.landImpulsePermission?.controllerSeatId).toBe(1)

    // Seat 1 casts seat 2's exiled Grizzly Bears ({1}{G}) spending only colorless mana (anyTypeMana!)
    setMana(game, 1, { colorless: 2 })
    const castOppBear = castCard(game, 1, oppExiled1, {}, { sourceZone: 'landImpulse' })
    expect(castOppBear.ok, castOppBear.error).toBe(true)
    game.drain()
    expect(game.seatOf(oppTop1.id)).toBe(1)

    // Seat 1 plays seat 2's exiled Plains as a land
    const playRes = playBasicLand(game.seats, game.state, 1, oppExiled2.id, { sourceZone: 'landImpulse' } as any) as any
    expect(playRes.ok, playRes.error).toBe(true)
    expect(game.seatOf(oppTop2.id)).toBe(1)

    // On seat 2's turn, seat 2 casts seat 1's exiled Shock ({R}) spending only blue mana (anyTypeMana!)
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    setMana(game, 2, { blue: 1 })
    const castMyShock = castCard(game, 2, myExiled, { targetSeatId: 1 }, { sourceZone: 'landImpulse' })
    expect(castMyShock.ok, castMyShock.error).toBe(true)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(18)
  })
})
