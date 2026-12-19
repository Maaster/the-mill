import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { activateLandAbility, castSpell, playBasicLand } from '../server/rules-engine.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const MBC_BATCH_1_NAMES = [
  'Arzakon',
  "Ashaya's Enduring Bond",
  'Dyfed, the Guiding Hand',
  "Feroz, Ulgrotha's Warden",
  'Greensleeves',
  'Grizzlegom, Hurloon Hero',
  'Maular, the Next Evolution',
  'Seluma, Light of Aysen',
  'Sifa Grent',
  'The Everforger',
  'The Unluckiest Planeswalker',
  'Thomil, the Destroyer',
  'Tolabow, Loch Rascal',
  'Valko Indorian',
  'Venser, Visionary Traveler',
  'Whtz, the Bibliophile',
  'Worzel, the Protector',
]

const SUPPORT_NAMES = [
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Hallowed Fountain',
  'Grizzly Bears',
  'Hill Giant',
  'Serra Angel',
  'Craw Wurm',
  'Pelakka Wurm',
  'Ornithopter',
  'Memnite',
  'Sol Ring',
  'Swiftfoot Boots',
  'Darksteel Relic',
  'Isamaru, Hound of Konda',
  'Jace Beleren',
  'Chandra, Torch of Defiance',
  'Shock',
  'Divination',
  'Pacifism',
  'Curse of Hospitality',
  'Phyrexian Walker',
  'Thalia, Guardian of Thraben',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...MBC_BATCH_1_NAMES, ...SUPPORT_NAMES])
})

function setup() {
  const game = familyTable(cards) as any
  const putPW = (seatId: number, name: string, id: string, loyalty?: number) => {
    const pw = game.put(seatId, name, id)
    pw.numberCounter = loyalty ?? Number(pw.loyalty ?? 4)
    pw.showNumberCounter = true
    return pw
  }
  const setMana = (seatId: number, pool: Partial<Record<string, number>>) => {
    const seat = game.seats[seatId - 1]
    for (const key of Object.keys(seat.manaCounters)) seat.manaCounters[key] = 0
    for (const [key, value] of Object.entries(pool)) {
      const target = key === 'generic' ? 'colorless' : key
      seat.manaCounters[target] = (seat.manaCounters[target] ?? 0) + (value ?? 0)
    }
  }
  const clearDeck = (seatId: number) => {
    game.seats[seatId - 1].mainDeck = []
    game.seats[seatId - 1].deckCount = 0
  }
  const pushDeck = (seatId: number, name: string, id: string) => {
    const card = game.put(seatId, name, id, 'mainDeck')
    game.seats[seatId - 1].deckCount = game.seats[seatId - 1].mainDeck.length
    return card
  }
  const resetLoyalty = (pw: any, loyalty?: number) => {
    pw.loyaltyAbilityActivationTurnNumber = 0
    pw.loyaltyAbilityTurnNumber = 0
    pw.loyaltyAbilityActivationsThisTurn = 0
    if (loyalty !== undefined) pw.numberCounter = loyalty
  }
  const nextTurn = (activeSeatId = 1) => {
    game.step('cleanup', activeSeatId === 1 ? 2 : 1)
    game.state.activeSeatId = activeSeatId
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = activeSeatId
    game.state.attackersFinalized = false
    game.state.blockersFinalized = false
    game.state.attackers = []
    game.state.blockers = []
    game.state.cardsEnteredOrChangedControlThisTurn = []
  }
  const activateKeepMana = (cardId: string, options: any = {}) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return (activateLandAbility as any)(
      game.seats, game.state, options.seatId ?? 1, cardId, options.index ?? 0,
      options.targetCardId, options.xValue, options.targetSeatId,
      options.discardCardId, options.graveyardCardId, undefined, undefined, undefined,
      options.additionalPermanentCostCardIds, undefined, options.targetStackObjectId,
      options.color, options.colors, options.hybrid, options.targetCardIds,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      options.costPayments,
    )
  }
  return { ...game, putPW, setMana, clearDeck, pushDeck, resetLoyalty, nextTurn, activateKeepMana }
}

describe('MBC Batch 1 (17 cards: 8 Rulebreaker commanders, 8 Planeswalkers, 1 Legendary Sorcery)', () => {
  it('1. Arzakon: +2 damages any other target (not self), -3 creates functional Black Lotus token, -7 Timetwisters all players', () => {
    const game = setup()
    const arzakon = game.putPW(1, 'Arzakon', 'arzakon', 4)
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')

    // +2 CANNOT target Arzakon himself ("any other target").
    const selfRes = game.activate('arzakon', { index: 0, targetCardId: 'arzakon' })
    expect(selfRes.ok).toBe(false)

    // +2 CAN target opponent (deals 3 damage, loyalty 4 -> 6).
    const oppLifeBefore = game.seats[1].lifeTotal
    game.act('arzakon', { index: 0, targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 3)
    expect(arzakon.numberCounter).toBe(6)

    // +2 CAN also target another creature.
    game.resetLoyalty(arzakon, 6)
    game.act('arzakon', { index: 0, targetCardId: oppBear.id })
    expect(game.find('opp-bear')).toBeUndefined()

    // -3 creates a Black Lotus token ({0}, cmc 0); activating it sacrifices it and adds 3 mana of chosen color.
    game.resetLoyalty(arzakon, 8)
    game.act('arzakon', { index: 1 })
    expect(arzakon.numberCounter).toBe(5)
    const lotuses = game.tokens(1, 'Black Lotus')
    expect(lotuses).toHaveLength(1)
    expect(lotuses[0].cmc).toBe(0)
    expect(lotuses[0].mana_cost).toBe('{0}')

    game.setMana(1, {})
    const lotusRes = game.activateKeepMana(lotuses[0].id, { index: 0, color: 'blue' })
    expect(lotusRes.ok, lotusRes.error).toBe(true)
    expect(game.tokens(1, 'Black Lotus')).toHaveLength(0)
    expect(game.seats[0].manaCounters.blue).toBe(3)

    // -7 shuffles each player's hand and graveyard into their library, then each draws 7.
    game.clearDeck(1)
    game.clearDeck(2)
    game.seats[0].graveyardCards = []
    game.seats[1].graveyardCards = []
    for (let i = 0; i < 6; i += 1) {
      game.pushDeck(1, 'Island', `p1-lib-${i}`)
      game.pushDeck(2, 'Forest', `p2-lib-${i}`)
    }
    game.put(1, 'Shock', 'p1-hand', 'handCards')
    game.put(1, 'Divination', 'p1-gy', 'graveyardCards')
    game.put(2, 'Grizzly Bears', 'p2-hand', 'handCards')
    game.put(2, 'Hill Giant', 'p2-gy', 'graveyardCards')

    game.resetLoyalty(arzakon, 8)
    game.act('arzakon', { index: 2 })
    expect(arzakon.numberCounter).toBe(1)
    expect(game.seats[0].graveyardCards).toHaveLength(0)
    expect(game.seats[1].graveyardCards).toHaveLength(0)
    expect(game.seats[0].handCards).toHaveLength(7)
    expect(game.seats[1].handCards).toHaveLength(7)
    expect(game.seats[0].mainDeck).toHaveLength(1)
    expect(game.seats[1].mainDeck).toHaveLength(1)
  })

  it("2. Ashaya's Enduring Bond: Legendary Sorcery restriction and Discover X where X is total mana spent", () => {
    const game = setup()
    // Cannot cast without a legendary creature or planeswalker.
    const blocked = game.cast("Ashaya's Enduring Bond")
    expect(blocked.ok).toBe(false)

    // Put a legendary creature on the battlefield -> cast succeeds; 3 mana spent -> Discover 3!
    game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
    game.clearDeck(1)
    game.pushDeck(1, 'Grizzly Bears', 'hit-mv2') // MV 2 (under top)
    game.pushDeck(1, 'Hill Giant', 'skip-mv4') // MV 4 (too high for Discover 3)
    game.pushDeck(1, 'Forest', 'skip-land') // Land (top)

    const cast3 = game.cast("Ashaya's Enduring Bond")
    expect(cast3.ok, cast3.error).toBe(true)
    game.resolve()
    expect(game.seats[0].pendingDiscover).toMatchObject({ manaValue: 3, card: { id: 'hit-mv2' } })

    // With Thalia, Guardian of Thraben (+{1} tax on noncreature spells) -> 4 mana spent -> Discover 4 hits MV 4!
    game.seats[0].pendingDiscover = null
    game.put(2, 'Thalia, Guardian of Thraben', 'thalia')
    game.clearDeck(1)
    game.pushDeck(1, 'Grizzly Bears', 'under-mv2')
    game.pushDeck(1, 'Hill Giant', 'hit-mv4') // MV 4 (now hittable!)
    game.pushDeck(1, 'Plains', 'skip-land-2')

    const cast4 = game.cast("Ashaya's Enduring Bond")
    expect(cast4.ok, cast4.error).toBe(true)
    game.resolve()
    expect(game.seats[0].pendingDiscover).toMatchObject({ manaValue: 4, card: { id: 'hit-mv4' } })
  })

  it('3. Dyfed, the Guiding Hand: +1 creates two tapped functional Powerstones, -X untaps X target artifacts, -6 tutors an artifact to battlefield', () => {
    const game = setup()
    const dyfed = game.putPW(1, 'Dyfed, the Guiding Hand', 'dyfed', 4)

    // +1 creates two tapped Powerstone tokens.
    game.act('dyfed', { index: 0 })
    expect(dyfed.numberCounter).toBe(5)
    const stones = game.tokens(1, 'Powerstone')
    expect(stones).toHaveLength(2)
    expect(stones[0].rotation).toBe(90)
    expect(stones[1].rotation).toBe(90)

    // -X with wrong target count (X=2 but only 1 target) is rejected!
    game.resetLoyalty(dyfed, 5)
    const wrongCount = game.activate('dyfed', { index: 1, xValue: 2, targetCardIds: [stones[0].id] })
    expect(wrongCount.ok).toBe(false)

    // -X targeting a nonartifact is rejected!
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    bear.rotation = 90
    const nonArtifact = game.activate('dyfed', { index: 1, xValue: 1, targetCardIds: ['bear'] })
    expect(nonArtifact.ok).toBe(false)

    // -X with X=2 untaps both tapped Powerstone tokens!
    game.act('dyfed', { index: 1, xValue: 2, targetCardIds: [stones[0].id, stones[1].id] })
    expect(dyfed.numberCounter).toBe(3)
    expect(stones[0].rotation).toBe(0)
    expect(stones[1].rotation).toBe(0)

    // Verify Powerstone mana restriction: can cast artifact (Sol Ring), cannot cast nonartifact (Grizzly Bears).
    game.setMana(1, {})
    const tapStone1 = game.activateKeepMana(stones[0].id, { index: 0 })
    expect(tapStone1.ok, tapStone1.error).toBe(true)
    const bearInHand = game.put(1, 'Grizzly Bears', 'hand-bear', 'handCards')
    game.seats[0].manaCounters.green = 1 // 1G + 1 Powerstone C -> cannot pay Grizzly Bears!
    const castNonArt = castSpell(game.seats, game.state, 1, bearInHand.id, getCardSpellDefinition(bearInHand), {}, getBattlefieldTriggeredAbilities) as any
    expect(castNonArt.ok).toBe(false)
    const ringInHand = game.put(1, 'Sol Ring', 'hand-ring', 'handCards')
    const castArt = castSpell(game.seats, game.state, 1, ringInHand.id, getCardSpellDefinition(ringInHand), {}, getBattlefieldTriggeredAbilities) as any
    expect(castArt.ok, castArt.error).toBe(true)
    game.drain()

    // -6 searches library for an artifact card and puts it onto the battlefield.
    game.clearDeck(1)
    game.pushDeck(1, 'Grizzly Bears', 'lib-bear')
    game.pushDeck(1, 'Darksteel Relic', 'lib-relic')
    game.resetLoyalty(dyfed, 7)
    game.act('dyfed', { index: 2 }, ['lib-relic'])
    expect(dyfed.numberCounter).toBe(1)
    expect(game.find('lib-relic')).toBeDefined()
    expect(game.zone(1, 'mainDeck')).toContain('lib-bear')
  })

  it("4. Feroz, Ulgrotha's Warden: +2 creates two 1/1 blue Birds with flying, 0 draws and optionally drops MV<=4 permanent, -7 creates functional Feroz's Ban token", () => {
    const game = setup()
    const feroz = game.putPW(1, "Feroz, Ulgrotha's Warden", 'feroz', 5)

    // +2 creates two 1/1 blue Bird tokens with flying.
    game.act('feroz', { index: 0 })
    expect(feroz.numberCounter).toBe(7)
    const birds = game.tokens(1, 'Bird')
    expect(birds).toHaveLength(2)
    expect(game.view(birds[0]).power).toBe(1)
    expect(game.view(birds[0]).toughness).toBe(1)
    expect(game.view(birds[0]).keywords).toContain('Flying')
    expect(birds[0].colors).toEqual(['U'])

    // 0 draws a card and offers ONLY permanents with MV <= 4 (not MV 5 Serra Angel, not Instant Shock).
    game.clearDeck(1)
    game.pushDeck(1, 'Hill Giant', 'drawn-giant') // MV 4 permanent
    game.put(1, 'Serra Angel', 'hand-angel', 'handCards') // MV 5 permanent (ineligible)
    game.put(1, 'Shock', 'hand-shock', 'handCards') // MV 1 instant (ineligible)
    game.resetLoyalty(feroz, 7)
    const actZero = game.activate('feroz', { index: 1 })
    expect(actZero.ok, actZero.error).toBe(true)
    game.resolve()
    expect(game.choice()).toBeTruthy()
    expect(game.offered()).toContain('drawn-giant')
    expect(game.offered()).not.toContain('hand-angel')
    expect(game.offered()).not.toContain('hand-shock')
    game.drain(['drawn-giant'])
    expect(game.find('drawn-giant')).toBeDefined()

    // -7 creates Feroz's Ban token ({6} artifact: "Creature spells cost {2} more to cast.").
    game.resetLoyalty(feroz, 8)
    game.act('feroz', { index: 2 })
    expect(feroz.numberCounter).toBe(1)
    const bans = game.tokens(1, "Feroz's Ban")
    expect(bans).toHaveLength(1)
    expect(bans[0].cmc).toBe(6)

    // Verify Feroz's Ban increases creature spell cost by {2} (Grizzly Bears {1}{G} now requires {3}{G}).
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const testBear = game.put(1, 'Grizzly Bears', 'taxed-bear', 'handCards')
    game.setMana(1, { colorless: 1, green: 1 })
    const failTax = castSpell(game.seats, game.state, 1, testBear.id, getCardSpellDefinition(testBear), {}, getBattlefieldTriggeredAbilities) as any
    expect(failTax.ok).toBe(false)
    game.setMana(1, { colorless: 3, green: 1 })
    const passTax = castSpell(game.seats, game.state, 1, testBear.id, getCardSpellDefinition(testBear), {}, getBattlefieldTriggeredAbilities) as any
    expect(passTax.ok, passTax.error).toBe(true)
  })

  it('5. Greensleeves: +2 creates functional Giant Badger token, -3 mills 3 and returns all permanents to hand, -8 makes your creatures 8/8 with trample until EOT', () => {
    const game = setup()
    const greensleeves = game.putPW(1, 'Greensleeves', 'greensleeves', 5)

    // +2 creates Giant Badger ({1}{G}{G} 2/2, gets +2/+2 until EOT when it blocks).
    game.act('greensleeves', { index: 0 })
    expect(greensleeves.numberCounter).toBe(7)
    const badgers = game.tokens(1, 'Giant Badger')
    expect(badgers).toHaveLength(1)
    expect(badgers[0].cmc).toBe(3)
    expect(game.view(badgers[0]).power).toBe(2)
    expect(game.view(badgers[0]).toughness).toBe(2)

    // Opponent attacks with Hill Giant, Giant Badger blocks -> triggers +2/+2 until EOT (becomes 4/4)!
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
    game.attackAs(2, oppGiant.id)
    const blkRes = declareBlocker(game.seats, game.state, 1, badgers[0].id, oppGiant.id) as any
    expect(blkRes.ok, blkRes.error).toBe(true)
    if (blkRes.turnState) Object.assign(game.state, blkRes.turnState)
    game.pass(2)
    game.pass(1)
    game.drain()
    expect(game.view(badgers[0]).power).toBe(4)
    expect(game.view(badgers[0]).toughness).toBe(4)
    game.nextTurn(1)

    // -3 mills 3 cards (1 instant, 1 creature, 1 land) -> puts permanent cards into hand, leaves instant in graveyard.
    game.clearDeck(1)
    game.pushDeck(1, 'Shock', 'mill-instant')
    game.pushDeck(1, 'Forest', 'mill-land')
    game.pushDeck(1, 'Grizzly Bears', 'mill-creature')
    game.resetLoyalty(greensleeves, 7)
    game.act('greensleeves', { index: 1 })
    expect(greensleeves.numberCounter).toBe(4)
    expect(game.zone(1, 'handCards')).toContain('mill-creature')
    expect(game.zone(1, 'handCards')).toContain('mill-land')
    expect(game.zone(1, 'graveyardCards')).toContain('mill-instant')
    expect(game.zone(1, 'handCards')).not.toContain('mill-instant')

    // -8 sets base P/T 8/8 and grants trample to creatures YOU control until EOT (not opponents').
    const myBear = game.put(1, 'Grizzly Bears', 'my-bear')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear-2')
    game.resetLoyalty(greensleeves, 9)
    game.act('greensleeves', { index: 2 })
    expect(greensleeves.numberCounter).toBe(1)
    expect(game.view(myBear).power).toBe(8)
    expect(game.view(myBear).toughness).toBe(8)
    expect(game.view(myBear).keywords).toContain('Trample')
    expect(game.view(oppBear).power).toBe(2)
    expect(game.view(oppBear).keywords).not.toContain('Trample')
  })

  it('6. Grizzlegom, Hurloon Hero: attack trigger scales each of the 5 effects by basic land types (and safely no-ops at 0)', () => {
    const game = setup()
    const griz = game.put(1, 'Grizzlegom, Hurloon Hero', 'griz')

    // 0 of each basic land type -> no-ops cleanly.
    const life1Before = game.seats[0].lifeTotal
    const life2Before = game.seats[1].lifeTotal
    game.attack('griz')
    game.drain()
    expect(game.tokens(1, 'Soldier')).toHaveLength(0)
    expect(game.seats[0].handCards).toHaveLength(0)
    expect(game.seats[1].lifeTotal).toBe(life2Before)
    expect(getCounterAmount(griz, '+1/+1')).toBe(0)
    expect(game.seats[0].lifeTotal).toBe(life1Before)

    // Now add 1 Plains, 1 Hallowed Fountain (Plains + Island!), 1 Island, 2 Swamps, 3 Mountains, 1 Forest.
    // Counts: Plains=2, Island=2, Swamp=2, Mountain=3, Forest=1.
    game.nextTurn(1)
    griz.rotation = 0
    game.put(1, 'Plains', 'p-1')
    game.put(1, 'Hallowed Fountain', 'hf-1')
    game.put(1, 'Island', 'i-1')
    game.put(1, 'Swamp', 's-1')
    game.put(1, 'Swamp', 's-2')
    game.put(1, 'Mountain', 'm-1')
    game.put(1, 'Mountain', 'm-2')
    game.put(1, 'Mountain', 'm-3')
    game.put(1, 'Forest', 'f-1')

    game.attack('griz')
    game.drain()
    expect(game.tokens(1, 'Soldier')).toHaveLength(2)
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.seats[1].lifeTotal).toBe(life2Before - 2)
    expect(getCounterAmount(griz, '+1/+1')).toBe(3)
    expect(game.seats[0].lifeTotal).toBe(life1Before + 1)
  })

  it('7. Maular, the Next Evolution: doubles P/T of attacking MV>=7 creatures you control, ignores MV<7 and opponents', () => {
    const game = setup()
    const maular = game.put(1, 'Maular, the Next Evolution', 'maular') // MV 7, 10/10
    const pelakka = game.put(1, 'Pelakka Wurm', 'pelakka') // MV 7, 7/7
    const craw = game.put(1, 'Craw Wurm', 'craw') // MV 6, 6/4 (below threshold)

    game.attack('maular', 'pelakka', 'craw')
    game.drain()
    expect(game.view(maular).power).toBe(20)
    expect(game.view(maular).toughness).toBe(20)
    expect(game.view(pelakka).power).toBe(14)
    expect(game.view(pelakka).toughness).toBe(14)
    expect(game.view(craw).power).toBe(6)
    expect(game.view(craw).toughness).toBe(4)

    // Opponent's MV 7 creature attacking does NOT trigger your Maular.
    game.nextTurn(2)
    const oppWurm = game.put(2, 'Pelakka Wurm', 'opp-wurm')
    game.attackAs(2, oppWurm.id)
    game.drain()
    expect(game.view(oppWurm).power).toBe(7)
    expect(game.view(oppWurm).toughness).toBe(7)
  })

  it('8. Seluma, Light of Aysen: has Flying and returns target Angel from your graveyard on combat damage to a player (not non-Angels)', () => {
    const game = setup()
    const seluma = game.put(1, 'Seluma, Light of Aysen', 'seluma')
    expect(game.view(seluma).keywords).toContain('Flying')

    game.put(1, 'Serra Angel', 'my-gy-angel', 'graveyardCards')
    game.put(1, 'Grizzly Bears', 'my-gy-bear', 'graveyardCards')
    game.put(2, 'Serra Angel', 'opp-gy-angel', 'graveyardCards')

    game.attack('seluma')
    game.dealCombatDamage()
    expect(game.choice()).toBeTruthy()
    expect(game.offered()).toContain('my-gy-angel')
    expect(game.offered()).not.toContain('my-gy-bear')
    expect(game.offered()).not.toContain('opp-gy-angel')
    game.drain(['my-gy-angel'])
    expect(game.find('my-gy-angel')).toBeDefined()
    expect(game.zone(1, 'graveyardCards')).not.toContain('my-gy-angel')
  })

  it('9. Sifa Grent: drains on any creature death, +1 goads up to two creatures, -6 exiles top 2 of opponent library to play free until EOT', () => {
    const game = setup()
    const sifa = game.putPW(1, 'Sifa Grent', 'sifa', 4)
    const myBear = game.put(1, 'Grizzly Bears', 'my-bear')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')

    // Your creature dies -> opponent loses 1, you gain 1.
    const p1Life = game.seats[0].lifeTotal
    const p2Life = game.seats[1].lifeTotal
    game.kill(myBear.id)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(p1Life + 1)
    expect(game.seats[1].lifeTotal).toBe(p2Life - 1)

    // Opponent's creature dies -> triggers too!
    game.kill(oppBear.id)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(p1Life + 2)
    expect(game.seats[1].lifeTotal).toBe(p2Life - 2)

    // +1 goads up to two target creatures (works with 2 targets).
    const oppA = game.put(2, 'Grizzly Bears', 'opp-a')
    const oppB = game.put(2, 'Hill Giant', 'opp-b')
    game.act('sifa', { index: 0, targetCardIds: [oppA.id, oppB.id] })
    expect(sifa.numberCounter).toBe(5)
    expect(oppA.goadedBySeatIds).toContain(1)
    expect(oppB.goadedBySeatIds).toContain(1)

    // -6 exiles top 2 of opponent's library; you can play both a land and a free spell from among them this turn!
    game.clearDeck(2)
    game.pushDeck(2, 'Forest', 'opp-top-land')
    game.pushDeck(2, 'Hill Giant', 'opp-top-spell')
    game.resetLoyalty(sifa, 7)
    game.act('sifa', { index: 1 })
    expect(sifa.numberCounter).toBe(1)

    const exiledSpell = game.seats[0].exileCards.find((c: any) => c.id === 'opp-top-spell')
    const exiledLand = game.seats[0].exileCards.find((c: any) => c.id === 'opp-top-land')
    expect(exiledSpell?.landImpulsePermission).toMatchObject({ controllerSeatId: 1, free: true, duration: 'endOfCurrentTurn' })
    expect(exiledLand?.landImpulsePermission).toMatchObject({ controllerSeatId: 1, free: true, duration: 'endOfCurrentTurn' })

    // Cast the exiled Hill Giant with 0 mana!
    game.setMana(1, {})
    const freeCast = castSpell(
      game.seats, game.state, 1, 'opp-top-spell', getCardSpellDefinition(exiledSpell),
      {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' } as any,
    ) as any
    expect(freeCast.ok, freeCast.error).toBe(true)
    game.drain()
    expect(game.find('opp-top-spell')).toBeDefined()

    // Play the exiled Forest land!
    const playLandRes = playBasicLand(game.seats, game.state, 1, 'opp-top-land', { sourceZone: 'landImpulse' } as any) as any
    expect(playLandRes.ok, playLandRes.error).toBe(true)
    expect(game.find('opp-top-land')).toBeDefined()
  })

  it('10. The Everforger: optionally copies artifact creature or Equipment spell once per turn (declining preserves the turn use; ignores other spells)', () => {
    const game = setup()
    game.put(1, 'The Everforger', 'everforger')

    // Non-Equipment non-creature artifact (Sol Ring) and non-artifact creature (Grizzly Bears) do NOT trigger.
    game.run('Sol Ring')
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Sol Ring')).toHaveLength(1)
    game.run('Grizzly Bears')
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears')).toHaveLength(1)

    // Cast 1st Equipment (Swiftfoot Boots) -> DECLINE copy -> only 1 Boots, once-per-turn NOT consumed!
    game.run('Swiftfoot Boots', {}, {}, ['no'])
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Swiftfoot Boots')).toHaveLength(1)

    // Cast 2nd eligible spell (Ornithopter, Artifact Creature) in same turn -> STILL offered -> ACCEPT copy!
    game.run('Ornithopter', {}, {}, ['yes'])
    const thopters = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Ornithopter')
    expect(thopters).toHaveLength(2)
    expect(thopters.some((c: any) => c.isToken)).toBe(true)

    // Cast 3rd eligible spell (Memnite) in same turn -> already used this turn -> no copy offered (only 1 Memnite)!
    game.run('Memnite')
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Memnite')).toHaveLength(1)
  })

  it('11. The Unluckiest Planeswalker: +1 adds colored mana that creates a 1/1 Gremlin when spent on an Aura (not non-Aura), -3 wheels for 2x Auras and moves Auras on you to opponent', () => {
    const game = setup()
    const unluckiest = game.putPW(1, 'The Unluckiest Planeswalker', 'unluckiest', 4)
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')

    // +1: add {W} with Aura spendEffect; spend it to cast Pacifism (Aura) -> creates a 1/1 red Gremlin token!
    game.setMana(1, { colorless: 1 })
    const plus1 = game.activateKeepMana('unluckiest', { index: 0 })
    expect(plus1.ok, plus1.error).toBe(true)
    game.drain(['white'])
    expect(unluckiest.numberCounter).toBe(5)
    expect(game.seats[0].manaCounters.white).toBe(1)

    const pac = game.put(1, 'Pacifism', 'my-pacifism', 'handCards')
    const castAura = castSpell(
      game.seats, game.state, 1, pac.id, getCardSpellDefinition(pac),
      { targetCardId: oppBear.id }, getBattlefieldTriggeredAbilities,
    ) as any
    expect(castAura.ok, castAura.error).toBe(true)
    game.trigger(castAura.events ?? [])
    game.drain()
    expect(game.tokens(1, 'Gremlin')).toHaveLength(1)

    // Negative check: spending +1 mana on a non-Aura spell (Shock) does NOT create a Gremlin.
    game.resetLoyalty(unluckiest, 5)
    game.setMana(1, {})
    const plus1Red = game.activateKeepMana('unluckiest', { index: 0 })
    expect(plus1Red.ok, plus1Red.error).toBe(true)
    game.drain(['red'])
    const shock = game.put(1, 'Shock', 'my-shock', 'handCards')
    const castNonAura = castSpell(
      game.seats, game.state, 1, shock.id, getCardSpellDefinition(shock),
      { targetSeatId: 2 }, getBattlefieldTriggeredAbilities,
    ) as any
    expect(castNonAura.ok, castNonAura.error).toBe(true)
    game.trigger(castNonAura.events ?? [])
    game.drain()
    expect(game.tokens(1, 'Gremlin')).toHaveLength(1) // still 1, not 2!

    // -3: discard hand, draw 2 * (Auras you control), and move Auras attached to you onto an opponent!
    // Seat 1 controls 1 Aura (my-pacifism). Opponent attaches Curse of Hospitality to seat 1.
    const curse = game.put(2, 'Curse of Hospitality', 'opp-curse')
    curse.attachedToSeatId = 1
    game.put(1, 'Island', 'discard-me', 'handCards')
    game.clearDeck(1)
    for (let i = 0; i < 4; i += 1) game.pushDeck(1, 'Mountain', `draw-${i}`)

    game.resetLoyalty(unluckiest, 6)
    game.act('unluckiest', { index: 1 })
    expect(unluckiest.numberCounter).toBe(3)
    expect(game.zone(1, 'graveyardCards')).toContain('discard-me')
    // 1 Aura controlled by seat 1 -> draws 2 cards.
    expect(game.seats[0].handCards).toHaveLength(2)
    // Curse attached to seat 1 was reattached to opponent (seat 2)!
    expect(curse.attachedToSeatId).toBe(2)
  })

  it('12. Thomil, the Destroyer: +2 makes 2/2 Zombie, 0 optionally sacrifices a creature for {B}{B}{B}, -5 creates functional Lord of the Pit token', () => {
    const game = setup()
    const thomil = game.putPW(1, 'Thomil, the Destroyer', 'thomil', 4)

    // +2 creates a 2/2 black Zombie token.
    game.act('thomil', { index: 0 })
    expect(thomil.numberCounter).toBe(6)
    const zombies = game.tokens(1, 'Zombie')
    expect(zombies).toHaveLength(1)
    expect(game.view(zombies[0]).power).toBe(2)
    expect(game.view(zombies[0]).toughness).toBe(2)

    // 0: decline sacrifice -> adds 0 black mana, Zombie stays.
    game.setMana(1, {})
    game.resetLoyalty(thomil, 6)
    const actDecline = game.activateKeepMana('thomil', { index: 1 })
    expect(actDecline.ok, actDecline.error).toBe(true)
    game.drain([[]])
    expect(game.seats[0].manaCounters.black).toBe(0)
    expect(game.tokens(1, 'Zombie')).toHaveLength(1)

    // 0: sacrifice the Zombie -> adds {B}{B}{B}!
    game.resetLoyalty(thomil, 6)
    const actSac = game.activateKeepMana('thomil', { index: 1 })
    expect(actSac.ok, actSac.error).toBe(true)
    game.drain([[zombies[0].id]])
    expect(game.tokens(1, 'Zombie')).toHaveLength(0)
    expect(game.seats[0].manaCounters.black).toBe(3)

    // -5 creates Lord of the Pit token (7/7 Demon with Flying, Trample, upkeep sacrifice or 7 damage to you).
    game.resetLoyalty(thomil, 6)
    game.act('thomil', { index: 2 })
    expect(thomil.numberCounter).toBe(1)
    const demons = game.tokens(1, 'Lord of the Pit')
    expect(demons).toHaveLength(1)
    expect(demons[0].cmc).toBe(7)
    expect(game.view(demons[0]).power).toBe(7)
    expect(game.view(demons[0]).toughness).toBe(7)
    expect(game.view(demons[0]).keywords).toContain('Flying')
    expect(game.view(demons[0]).keywords).toContain('Trample')

    // Lord of the Pit upkeep with NO other creature -> deals 7 damage to you!
    const lifeBefore = game.seats[0].lifeTotal
    game.step('untap', 1)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(lifeBefore - 7)

    // Lord of the Pit upkeep WITH other creatures -> sacrifices chosen creature and deals 0 damage!
    const fodderA = game.put(1, 'Grizzly Bears', 'fodder-a')
    const fodderB = game.put(1, 'Hill Giant', 'fodder-b')
    game.step('untap', 1)
    game.drain([[fodderA.id]])
    expect(game.find(fodderA.id)).toBeUndefined()
    expect(game.find(fodderB.id)).toBeDefined()
    expect(game.seats[0].lifeTotal).toBe(lifeBefore - 7)
  })

  it('13. Tolabow, Loch Rascal: creates 1/1 UR Otter with functional Prowess on instant/sorcery casts (not creatures)', () => {
    const game = setup()
    game.put(1, 'Tolabow, Loch Rascal', 'tolabow')

    // Creature spell does NOT trigger Tolabow.
    game.run('Grizzly Bears')
    expect(game.tokens(1, 'Otter')).toHaveLength(0)

    // Instant spell creates a 1/1 blue and red Otter token with Prowess.
    game.run('Shock', { targetSeatId: 2 })
    const otters = game.tokens(1, 'Otter')
    expect(otters).toHaveLength(1)
    expect(otters[0].colors).toEqual(['U', 'R'])
    expect(game.view(otters[0]).keywords).toContain('Prowess')
    expect(game.view(otters[0]).power).toBe(1)

    // Casting a Sorcery (Divination) creates a 2nd Otter AND triggers the 1st Otter's Prowess (+1/+1 -> 2/2)!
    game.run('Divination')
    expect(game.tokens(1, 'Otter')).toHaveLength(2)
    expect(game.view(otters[0]).power).toBe(2)
    expect(game.view(otters[0]).toughness).toBe(2)
  })

  it('14. Valko Indorian: grants Menace and Lifelink to Phyrexian creatures you control (not non-Phyrexians or opponents)', () => {
    const game = setup()
    const valko = game.put(1, 'Valko Indorian', 'valko') // Human Wizard
    const myPhyrexian = game.put(1, 'Phyrexian Walker', 'my-phy')
    const myBear = game.put(1, 'Grizzly Bears', 'my-bear')
    const oppPhyrexian = game.put(2, 'Phyrexian Walker', 'opp-phy')

    expect(game.view(myPhyrexian).keywords).toContain('Menace')
    expect(game.view(myPhyrexian).keywords).toContain('Lifelink')
    expect(game.view(valko).keywords).not.toContain('Menace')
    expect(game.view(myBear).keywords).not.toContain('Lifelink')
    expect(game.view(oppPhyrexian).keywords).not.toContain('Menace')
  })

  it('15. Venser, Visionary Traveler: +1 exiles another permanent you control and returns it at next end step, -2 bounces up to one nonland permanent per opponent', () => {
    const game = setup()
    const venser = game.putPW(1, 'Venser, Visionary Traveler', 'venser', 4)
    const myBear = game.put(1, 'Grizzly Bears', 'my-bear')

    // +1 CANNOT target Venser himself ("other target permanent you control").
    expect(game.activate('venser', { index: 0, targetCardIds: ['venser'] }).ok).toBe(false)

    // +1 exiles myBear now, and returns it at the beginning of the next end step under its owner's control.
    game.act('venser', { index: 0, targetCardIds: [myBear.id] })
    expect(venser.numberCounter).toBe(5)
    expect(game.find('my-bear')).toBeUndefined()
    expect(game.zone(1, 'exileCards')).toContain('my-bear')

    game.step('postcombatMain', 1) // advances into endStep -> triggers delayed return
    game.drain()
    const returnedBear = game.find('my-bear')
    expect(returnedBear).toBeDefined()
    expect(game.zone(1, 'exileCards')).not.toContain('my-bear')
    // Static: returned from exile (not cast from hand) -> enters with 2 additional +1/+1 counters!
    expect(returnedBear?.plusOneCounters ?? 0).toBe(2)

    // Casting a nontoken creature from hand gets 0 counters from Venser.
    game.nextTurn(1)
    game.run('Grizzly Bears')
    const handCastBear = game.seats[0].battlefieldCards.find((c) => c.name === 'Grizzly Bears' && c.id !== 'my-bear')
    expect(handCastBear).toBeDefined()
    expect(handCastBear?.plusOneCounters ?? 0).toBe(0)

    // -2 bounces up to one nonland permanent per opponent (rejects lands and own permanents).
    const oppLand = game.put(2, 'Forest', 'opp-land')
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
    game.resetLoyalty(venser, 5)
    expect(game.activate('venser', { index: 1, targetCardIds: [oppLand.id] }).ok).toBe(false)
    expect(game.activate('venser', { index: 1, targetCardIds: [myBear.id] }).ok).toBe(false)

    game.act('venser', { index: 1, targetCardIds: [oppRing.id] })
    expect(venser.numberCounter).toBe(3)
    expect(game.find('opp-ring')).toBeUndefined()
    expect(game.zone(2, 'handCards')).toContain('opp-ring')
  })

  it('16. Whtz, the Bibliophile: {3},{T} costs {3} when startingDeckSize < 200 and {0} when startingDeckSize >= 200', () => {
    const game = setup()
    const whtz = game.put(1, 'Whtz, the Bibliophile', 'whtz')

    // Starting deck size 100 (< 200): 2 mana is NOT enough; 3 mana succeeds and spends 3 mana.
    game.seats[0].startingDeckSize = 100
    game.setMana(1, { colorless: 2 })
    expect(game.activateKeepMana(whtz.id, { index: 0 }).ok).toBe(false)

    game.setMana(1, { colorless: 3 })
    const lifeBefore = game.seats[0].lifeTotal
    const res100 = game.activateKeepMana(whtz.id, { index: 0 })
    expect(res100.ok, res100.error).toBe(true)
    game.drain()
    expect(game.seats[0].manaCounters.colorless).toBe(0)
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats[0].lifeTotal).toBe(lifeBefore + 1)

    // Starting deck size 200 (>= 200): 0 mana succeeds (costs {3} less)!
    whtz.rotation = 0
    game.seats[0].startingDeckSize = 200
    game.setMana(1, {})
    const res200 = game.activateKeepMana(whtz.id, { index: 0 })
    expect(res200.ok, res200.error).toBe(true)
    game.drain()
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.seats[0].lifeTotal).toBe(lifeBefore + 2)
  })

  it('17. Worzel, the Protector: 0 creates functional Cat loyalty-tapper token, -1 digs top 6 for PW or basic Plains only, -8 creates ten Scryb Sprites tokens', () => {
    const game = setup()
    const worzel = game.putPW(1, 'Worzel, the Protector', 'worzel', 4)
    const myJace = game.putPW(1, 'Jace Beleren', 'my-jace', 3)
    const oppChandra = game.putPW(2, 'Chandra, Torch of Defiance', 'opp-chandra', 4)

    // 0 creates 1/1 white Cat token with "{T}: Put a loyalty counter on each planeswalker you control."
    game.act('worzel', { index: 0 })
    const cats = game.tokens(1, 'Cat')
    expect(cats).toHaveLength(1)
    expect(game.view(cats[0]).power).toBe(1)
    expect(game.view(cats[0]).toughness).toBe(1)
    // Remove summoning sickness by advancing to next turn so we can tap the Cat token.
    game.nextTurn(1)
    cats[0].enteredTurnNumber = 0
    game.act(cats[0].id, { index: 0 })
    expect(worzel.numberCounter).toBe(5)
    expect(myJace.numberCounter).toBe(4)
    expect(oppChandra.numberCounter).toBe(4) // opponent's PW unchanged

    // -1 looks at top 6: offers Planeswalker and basic Plains, NOT nonbasic Plains (Hallowed Fountain), Island, or creatures!
    game.clearDeck(1)
    game.pushDeck(1, 'Grizzly Bears', 'dig-bear')
    game.pushDeck(1, 'Island', 'dig-island')
    game.pushDeck(1, 'Hallowed Fountain', 'dig-nonbasic-plains')
    game.pushDeck(1, 'Shock', 'dig-shock')
    game.pushDeck(1, 'Plains', 'dig-basic-plains')
    game.pushDeck(1, 'Chandra, Torch of Defiance', 'dig-pw')

    game.resetLoyalty(worzel, 5)
    const actMinus1 = game.activate('worzel', { index: 1 })
    expect(actMinus1.ok, actMinus1.error).toBe(true)
    game.resolve()
    expect(game.choice()).toBeTruthy()
    expect(game.offered()).toContain('dig-pw')
    expect(game.offered()).toContain('dig-basic-plains')
    expect(game.offered()).not.toContain('dig-nonbasic-plains')
    expect(game.offered()).not.toContain('dig-island')
    expect(game.offered()).not.toContain('dig-bear')
    expect(game.offered()).not.toContain('dig-shock')
    game.drain([['dig-basic-plains']])
    expect(game.zone(1, 'handCards')).toContain('dig-basic-plains')
    expect(game.seats[0].mainDeck).toHaveLength(5)

    // -8 creates ten Scryb Sprites tokens ({G} 1/1 green Faerie creatures with flying).
    game.resetLoyalty(worzel, 9)
    game.act('worzel', { index: 2 })
    expect(worzel.numberCounter).toBe(1)
    const sprites = game.tokens(1, 'Scryb Sprites')
    expect(sprites).toHaveLength(10)
    expect(sprites[0].cmc).toBe(1)
    expect(sprites[0].mana_cost).toBe('{G}')
    expect(sprites[0].colors).toEqual(['G'])
    expect(game.view(sprites[0]).power).toBe(1)
    expect(game.view(sprites[0]).toughness).toBe(1)
    expect(game.view(sprites[0]).keywords).toContain('Flying')
  })
})
