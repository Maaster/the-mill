import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinition,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { castSpell, playBasicLand, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { performDrawEvent, sacrificePermanentForRules } from '../server/rules-state.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const DUNE_NAMES = [
  'Paul Atreides, Ducal Heir',
  "Muad'Dib, Prophet Foretold",
  'Padishah Emperor Shaddam IV',
  'Mohiam, Imperial Truthsayer',
  'Princess Irulan Corrino',
  'Chani, Blade of Sietch Tabr',
  'Baron Vladimir Harkonnen',
  'Reverend Mother Jessica',
  'Shai-Hulud',
]

const SUPPORT_NAMES = [
  'Grizzly Bears',
  'Hill Giant',
  'Serra Angel',
  'Sol Ring',
  'Glorious Anthem',
  'Darksteel Citadel',
  'Forest',
  'Island',
  'Desert',
  'Shock',
  'Divination',
  'Isamaru, Hound of Konda',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...DUNE_NAMES, ...SUPPORT_NAMES])
})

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

describe('Dune Secret Lair (SLD, 9 cards)', () => {
  it('Paul Atreides, Ducal Heir: Training grows him when attacking with a bigger creature, and {T} activates only at power >= 4', () => {
    const game = familyTable(cards) as any
    const paul = game.put(1, 'Paul Atreides, Ducal Heir', 'paul')
    const bear = game.put(1, 'Grizzly Bears', 'bear') // 2/2 > 1/2
    const giant = game.put(1, 'Hill Giant', 'giant') // 3/3

    // Power is 1 (< 4) -> activation refused.
    expect(game.activate('paul').ok).toBe(false)

    // Attack with Bear (2 > 1) -> Training triggers and puts a +1/+1 counter on Paul (now 2/3).
    game.attack('paul', 'bear')
    game.drain()
    expect(game.view(paul).power).toBe(2)

    // Still < 4 -> activation still refused.
    paul.rotation = 0
    game.state.step = 'postcombatMain'
    expect(game.activate('paul').ok).toBe(false)

    // Give Paul 2 more +1/+1 counters -> power 4 -> activation succeeds and buffs OTHER creatures only.
    paul.plusOneCounters = (paul.plusOneCounters ?? 0) + 2
    expect(game.view(paul).power).toBe(4)
    game.act('paul')
    expect(paul.plusOneCounters).toBe(3) // unchanged by own ability
    expect(bear.plusOneCounters).toBe(1)
    expect(giant.plusOneCounters).toBe(1)
  })

  it("Muad'Dib, Prophet Foretold: Landfall optional mill and Delirium top-of-library play permission", () => {
    const game = familyTable(cards) as any
    game.put(1, "Muad'Dib, Prophet Foretold", 'muaddib')
    putLibraryCard(game, 1, 'Island', 'lib-bottom')
    putLibraryCard(game, 1, 'Shock', 'lib-top')

    // Only 3 card types in graveyard -> Delirium NOT active -> cannot cast top of library.
    putGraveyardCard(game, 1, 'Grizzly Bears', 'gy-creature')
    putGraveyardCard(game, 1, 'Sol Ring', 'gy-artifact')
    putGraveyardCard(game, 1, 'Glorious Anthem', 'gy-enchantment')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const blockedCast: any = castSpell(
      game.seats, game.state, 1, 'lib-top', getCardSpellDefinition(game.seats[0].mainDeck.at(-1)),
      { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' } as any,
    )
    expect(blockedCast.ok).not.toBe(true)

    // Landfall triggers: decline mill first -> top stays Shock.
    game.enter('Forest', 'forest-1', 1)
    game.drain(['no'])
    expect(game.seats[0].mainDeck.at(-1).id).toBe('lib-top')

    // Landfall triggers again: accept mill -> Shock (Instant) hits graveyard -> 4 card types -> Delirium ON!
    game.enter('Forest', 'forest-2', 1)
    game.drain(['yes'])
    expect(game.zone(1, 'graveyardCards')).toContain('lib-top')

    // Put a castable spell on top and verify Delirium allows casting from top of library!
    const topSpell = putLibraryCard(game, 1, 'Divination', 'top-div')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const allowedCast: any = castSpell(
      game.seats, game.state, 1, 'top-div', getCardSpellDefinition(topSpell),
      {}, getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' } as any,
    )
    expect(allowedCast.ok, allowedCast.error).toBe(true)
  })

  it('Padishah Emperor Shaddam IV: becomes monarch on ETB, creates Treasure on nontoken creature death while monarch, and destroys greatest-power opponent creature on end step', () => {
    const game = familyTable(cards) as any
    game.enter('Padishah Emperor Shaddam IV', 'shaddam', 1)
    game.drain()
    expect(game.state.monarchSeatId).toBe(1)

    // Another nontoken creature dies while seat 1 is monarch -> pay 1 life -> Treasure token!
    game.put(2, 'Grizzly Bears', 'opp-bear')
    const lifeBefore = game.seats[0].lifeTotal
    game.kill('opp-bear')
    game.drain(['yes'])
    expect(game.seats[0].lifeTotal).toBe(lifeBefore - 1)
    expect(game.tokens(1, 'Treasure')).toHaveLength(1)

    // Token creature dying does NOT trigger Shaddam.
    const tokenCreature = { ...structuredClone(cards.get('Grizzly Bears')), id: 'opp-tok', ownerSeatId: 2, isToken: true }
    game.seats[1].battlefieldCards.push(tokenCreature)
    game.seats[1].battlefieldCount = game.seats[1].battlefieldCards.length
    game.kill('opp-tok')
    expect(game.stacked('shaddam')).toBe(0)

    // When NOT monarch, nontoken creature dying does NOT trigger Shaddam.
    game.state.monarchSeatId = 2
    game.put(2, 'Grizzly Bears', 'opp-bear-2')
    game.kill('opp-bear-2')
    expect(game.stacked('shaddam')).toBe(0)

    // End step: opponent has 2/2 Bear and 4/4 Serra Angel -> ONLY 4/4 is legal greatest-power target!
    game.put(2, 'Grizzly Bears', 'small-opp')
    game.put(2, 'Serra Angel', 'big-opp')
    game.step('postcombatMain', 1) // advances into endStep
    expect(game.choice()).toBeTruthy()
    expect(game.offered()).toContain('big-opp')
    expect(game.offered()).not.toContain('small-opp')
    game.drain(['big-opp'])
    expect(game.find('big-opp')).toBeUndefined()
    expect(game.find('small-opp')).toBeDefined()
  })

  it('Mohiam, Imperial Truthsayer: {T} surveils target player top card, end-step pay {2} reflexive trigger exiles top of two players, drains life & plots nonlands only', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Mohiam, Imperial Truthsayer', 'mohiam')
    putLibraryCard(game, 2, 'Island', 'p2-under')
    putLibraryCard(game, 2, 'Shock', 'p2-top')

    // {T} targeting opponent (seat 2): put top card into opponent's graveyard.
    game.act('mohiam', { targetSeatId: 2 }, [['p2-top']])
    expect(game.zone(2, 'graveyardCards')).toContain('p2-top')

    // Now test end step reflexive trigger: seat 1 has Forest (land, MV 0) on top, seat 2 has Divination (nonland, MV 3) on top.
    putLibraryCard(game, 1, 'Forest', 'p1-land')
    putLibraryCard(game, 2, 'Divination', 'p2-spell')
    const p1LifeBefore = game.seats[0].lifeTotal
    const p2LifeBefore = game.seats[1].lifeTotal

    game.step('postcombatMain', 1) // enters endStep -> queues end-step trigger
    game.mana() // refill mana in endStep (step transition empties pools)
    // Resolve end-step trigger: pay {2} ('pay'); in a 2-player game, 2 target players are auto-selected (only 1 legal pair).
    game.drain(['pay'])

    expect(game.zone(1, 'exileCards')).toContain('p1-land')
    expect(game.zone(2, 'exileCards')).toContain('p2-spell')
    // Land: no life loss, NOT plotted.
    expect(game.seats[0].lifeTotal).toBe(p1LifeBefore)
    const exiledLand = game.seats[0].exileCards.find((c: any) => c.id === 'p1-land')
    expect(exiledLand.landImpulsePermission).toBeUndefined()
    // Nonland (MV 3): owner loses 3 life and becomes plotted!
    expect(game.seats[1].lifeTotal).toBe(p2LifeBefore - 3)
    const exiledSpell = game.seats[1].exileCards.find((c: any) => c.id === 'p2-spell')
    expect(exiledSpell.landImpulsePermission).toMatchObject({
      plotted: true,
      free: true,
      controllerSeatId: 2,
    })
  })

  it('Princess Irulan Corrino: triggers on 2nd card drawn each turn for you (+2 life) and opponents (-2 life), and {T} draws two for both', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Princess Irulan Corrino', 'irulan')
    for (let i = 0; i < 4; i += 1) {
      putLibraryCard(game, 1, 'Island', `p1-card-${i}`)
      putLibraryCard(game, 2, 'Forest', `p2-card-${i}`)
    }
    const p1Life = game.seats[0].lifeTotal
    const p2Life = game.seats[1].lifeTotal

    // {T} targeting opponent -> both draw 2 cards -> triggers both second-card-drawn abilities!
    game.act('irulan', { targetSeatId: 2 })
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.seats[1].handCards).toHaveLength(2)
    expect(game.seats[0].lifeTotal).toBe(p1Life + 2)
    expect(game.seats[1].lifeTotal).toBe(p2Life - 2)

    // Drawing a 3rd card this turn does NOT trigger Irulan again.
    const draw3 = performDrawEvent(game.seats, game.state, 1, 1)
    game.trigger(draw3.events ?? [])
    expect(game.stacked('irulan')).toBe(0)
    expect(game.seats[0].lifeTotal).toBe(p1Life + 2)
  })

  it('Chani, Blade of Sietch Tabr: grants an additional land play, puts +1/+1 counter on Landfall, and grants Vigilance/Hexproof/Haste only for a Desert', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Chani, Blade of Sietch Tabr', 'chani')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Play 1st land (Forest - non-Desert) -> +1/+1 counter, NO keywords.
    putHandCard(game, 1, 'Forest', 'hand-forest')
    const play1: any = playBasicLand(game.seats, game.state, 1, 'hand-forest')
    expect(play1.ok).toBe(true)
    game.trigger([{ type: 'permanent-entered', cardId: 'hand-forest', seatId: 1, ownerSeatId: 1, cardName: 'Forest', name: 'Forest', typeLine: 'Basic Land — Forest' }])
    game.drain(['bear'])
    expect(bear.plusOneCounters).toBe(1)
    expect(game.view(bear).keywords).not.toContain('Hexproof')

    // Play 2nd land same turn (Desert) -> allowed by Chani's additionalLandPlays static! Grants Vigilance, Hexproof, Haste.
    const desertCard = putHandCard(game, 1, 'Desert', 'hand-desert')
    desertCard.landRulesDefinition = getCardLandRulesDefinition(desertCard)
    const play2: any = playBasicLand(game.seats, game.state, 1, 'hand-desert')
    expect(play2.ok, play2.error).toBe(true)
    game.trigger([{ type: 'permanent-entered', cardId: 'hand-desert', seatId: 1, ownerSeatId: 1, cardName: 'Desert', name: 'Desert', typeLine: 'Land — Desert' }])
    game.drain(['bear'])
    expect(bear.plusOneCounters).toBe(2)
    const view = game.view(bear)
    expect(view.keywords).toEqual(expect.arrayContaining(['Vigilance', 'Hexproof', 'Haste']))

    // End turn -> temporary keywords expire while counters remain.
    game.step('endStep', 1)
    expect(game.view(bear).keywords).not.toContain('Hexproof')
    expect(bear.plusOneCounters).toBe(2)
  })

  it('Baron Vladimir Harkonnen: draws when opponent sacrifices a nontoken creature (not tokens), and {T}, sacrifice another legendary creature forces sacrifice + 3 life loss', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Baron Vladimir Harkonnen', 'baron')
    putLibraryCard(game, 1, 'Island', 'draw-1')
    putLibraryCard(game, 1, 'Island', 'draw-2')

    // Cannot activate without another legendary creature (cannot sacrifice Baron himself).
    expect(game.activate('baron', { targetSeatId: 2 }).ok).toBe(false)

    // Opponent sacrificing a TOKEN creature does NOT draw a card.
    const oppToken = { ...structuredClone(cards.get('Grizzly Bears')), id: 'opp-tok', ownerSeatId: 2, isToken: true }
    game.seats[1].battlefieldCards.push(oppToken)
    game.seats[1].battlefieldCount = game.seats[1].battlefieldCards.length
    const sacTok = sacrificePermanentForRules(game.seats, game.state, 'opp-tok')
    if (sacTok?.event) game.trigger([sacTok.event])
    expect(game.stacked('baron')).toBe(0)

    // Put another legendary creature (Isamaru) + two opponent nontoken creatures (Hill Giant & Bear) so opponent chooses.
    game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
    game.put(2, 'Hill Giant', 'opp-giant')
    game.put(2, 'Grizzly Bears', 'opp-bear')
    const oppLifeBefore = game.seats[1].lifeTotal
    const handBefore = game.seats[0].handCards.length

    const activated = game.activate('baron', { targetSeatId: 2, costPayments: [{ cardIds: ['isamaru'] }] })
    expect(activated.ok, activated.error).toBe(true)
    game.trigger(activated.events ?? [])
    game.resolve()
    // Opponent chooses Hill Giant to sacrifice (passing getBattlefieldTriggeredAbilities as server.mjs does).
    const answered: any = resolvePendingKeywordChoice(
      game.seats, game.state, 2, { values: ['opp-giant'], cardIds: ['opp-giant'] }, getBattlefieldTriggeredAbilities,
    )
    expect(answered.ok, answered.error).toBe(true)
    game.drain()
    expect(game.find('isamaru')).toBeUndefined()
    expect(game.find('opp-giant')).toBeUndefined()
    expect(game.find('opp-bear')).toBeDefined()
    expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 3)
    // Opponent sacrificed nontoken Hill Giant -> Baron drew 1 card!
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('Reverend Mother Jessica: Prowess, prowess triggers twice on noncreature spells, and attacking taps & goads up to one lesser-power creature per opponent', () => {
    const game = familyTable(cards) as any
    const jessica = game.put(1, 'Reverend Mother Jessica', 'jessica')
    const oppSmall = game.put(2, 'Grizzly Bears', 'opp-small') // 2/2 (equal to base 2, less than boosted 4!)
    const oppBig = game.put(2, 'Serra Angel', 'opp-big') // 4/4 (not less than 4)

    // Cast a noncreature spell (Sol Ring) -> Prowess, prowess triggers TWICE (+2/+2 -> 4/4)!
    game.run('Sol Ring')
    expect(game.view(jessica).power).toBe(4)
    expect(game.view(jessica).toughness).toBe(4)

    // Attack with Jessica (power 4) -> oppSmall (power 2 < 4) is legal, oppBig (power 4 == 4) is NOT legal!
    game.attack('jessica')
    expect(game.choice()).toBeTruthy()
    expect(game.offered()).toContain('opp-small')
    expect(game.offered()).not.toContain('opp-big')
    game.drain([['opp-small']])

    expect(oppSmall.rotation).toBe(90)
    expect(oppSmall.goadedBySeatIds).toContain(1)
    expect(oppBig.rotation).toBe(0)
  })

  it('Shai-Hulud: destroys all artifacts/enchantments and searches for up to N basic lands or Deserts (N = distinct players who controlled a destroyed permanent)', () => {
    const game = familyTable(cards) as any
    // Seat 1 controls 2 artifacts (counts as 1 player), Seat 2 controls 1 enchantment + 1 indestructible artifact land (counts as 1 player) -> 2 players total!
    game.put(1, 'Sol Ring', 'p1-ring-1')
    game.put(1, 'Sol Ring', 'p1-ring-2')
    game.put(2, 'Glorious Anthem', 'p2-anthem')
    game.put(2, 'Darksteel Citadel', 'p2-indestructible')

    putLibraryCard(game, 1, 'Forest', 'lib-forest')
    putLibraryCard(game, 1, 'Desert', 'lib-desert')
    putLibraryCard(game, 1, 'Island', 'lib-island')
    putLibraryCard(game, 1, 'Shock', 'lib-shock')

    game.enter('Shai-Hulud', 'shai', 1)
    // Choose 2 lands (Forest + Desert) onto battlefield tapped.
    game.drain([['lib-forest', 'lib-desert']])

    expect(game.find('p1-ring-1')).toBeUndefined()
    expect(game.find('p1-ring-2')).toBeUndefined()
    expect(game.find('p2-anthem')).toBeUndefined()
    // Indestructible Darksteel Citadel survived!
    expect(game.find('p2-indestructible')).toBeDefined()

    const foundForest = game.find('lib-forest')
    const foundDesert = game.find('lib-desert')
    expect(foundForest).toBeDefined()
    expect(foundDesert).toBeDefined()
    expect(foundForest.rotation).toBe(90)
    expect(foundDesert.rotation).toBe(90)
    // Third land stayed in library (capped at 2 players).
    expect(game.find('lib-island')).toBeUndefined()
  })
})
