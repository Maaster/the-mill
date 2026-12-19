import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { dilemmasFacedThisTurn } from '../server/engine/damage-history.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateKeywordAbility, activateLandAbility, castSpell } from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const CARD_NAMES = [
  // P10 cards (27)
  'All Good Things...',
  'Anthropological Mission',
  'Balance of Terror',
  'Combadge',
  'Command Chair',
  'Conquest Mission',
  'De-evolve',
  'Death Is Irrelevant',
  'Disruptor Pistol',
  'Exploratory Mission',
  'Genesis Device',
  'Glory to the Empire!',
  'Hit It!',
  'In the Pale Moonlight',
  'Isolinear Processor',
  'Jefferies Tube',
  'Kobayashi Maru Scenario',
  'Marooned',
  'Maturation Chamber',
  'On the Shoulders of Giants',
  'Peace in Our Time',
  'Replicator',
  'Sickbay',
  'Sins of the Father',
  'Stable Wormhole',
  'Starfleet Communicator',
  'Tea, Earl Grey, Hot',
  // Supporting real catalog cards
  'Grizzly Bears',
  'Hill Giant',
  'Serra Angel',
  'Ornithopter',
  'Solemn Simulacrum',
  'Isamaru, Hound of Konda',
  'Sol Ring',
  'Darksteel Citadel',
  'Shock',
  'Lightning Bolt',
  'Divination',
  'Energize',
  'Andoria',
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Command Tower',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap(CARD_NAMES)
}, 30_000)

function putLibrary(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.mainDeck.push(card)
  seat.deckCount = seat.mainDeck.length
  return card
}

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

function putToken(game: any, seatId: number, spec: Record<string, any>) {
  const seat = game.seats[seatId - 1]
  const token = {
    isToken: true,
    ownerSeatId: seatId,
    enteredTurnNumber: 0,
    rotation: 0,
    counters: {},
    keywords: [],
    colors: [],
    ...spec,
  }
  seat.battlefieldCards.push(token)
  seat.battlefieldCount = seat.battlefieldCards.length
  return token
}

function derived(game: any, card: any) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  return deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state)
}

function addThirdSeat(game: any) {
  const third = structuredClone(game.seats[1])
  third.id = 3
  third.name = 'Seat 3'
  third.battlefieldCards = []
  third.battlefieldCount = 0
  third.handCards = []
  third.handCount = 0
  third.graveyardCards = []
  third.graveyardCount = 0
  third.exileCards = []
  third.exileCount = 0
  third.mainDeck = []
  third.deckCount = 0
  third.lifeTotal = 40
  game.seats.push(third)
  return third
}

function advanceSagaTurn(game: any, seatId = 1, answers: any[] = []) {
  putLibrary(game, 1, 'Plains', `lib-1-${Math.random().toString(36).slice(2)}`)
  putLibrary(game, 2, 'Plains', `lib-2-${Math.random().toString(36).slice(2)}`)
  game.endTurn()
  game.endTurn()
  game.step('draw', seatId)
  game.drain(answers)
}

function castFromZone(game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const def = getCardSpellDefinition(card)
  return castSpell(
    game.seats, game.state, seatId, card.id, def,
    targets, getBattlefieldTriggeredAbilities, choices,
  ) as any
}

function equip(game: any, seatId: number, equipmentId: string, creatureId: string) {
  game.mana()
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const res = activateKeywordAbility(game.seats, game.state, seatId, equipmentId, 'equip', creatureId, getBattlefieldTriggeredAbilities as any) as any
  expect(res.ok, res.error).toBe(true)
  if (res.events) game.trigger(res.events)
  game.drain()
}

describe('TRK/TRC Stage B — Package P10 (Artifacts & Enchantments 1/2, 27 cards)', () => {
  it('1. All Good Things...: chapters I-III draw 2 and exile from hand; IV gains 10 life when all exiled cards share a card type (including multi-type) and not otherwise', () => {
    // Positive case: 3 exiled cards all share Creature (Grizzly Bears, Ornithopter [Artifact Creature], Hill Giant)
    const game = familyTable(cards) as any
    const c1 = putHand(game, 1, 'Grizzly Bears', 'agt-c1')
    const c2 = putHand(game, 1, 'Ornithopter', 'agt-c2')
    const c3 = putHand(game, 1, 'Hill Giant', 'agt-c3')
    putLibrary(game, 1, 'Plains', 'agt-l1')
    putLibrary(game, 1, 'Plains', 'agt-l2')
    const startLife = game.seats[0].lifeTotal

    game.run('All Good Things...', {}, {}, [[c1.id]])
    expect(game.zone(1, 'exileCards')).toContain(c1.id)
    expect(game.seats[0].handCards.length).toBe(4) // 3 - 1 exiled + 2 drawn

    putLibrary(game, 1, 'Plains', 'agt-l3')
    putLibrary(game, 1, 'Plains', 'agt-l4')
    advanceSagaTurn(game, 1, [[c2.id]])
    expect(game.zone(1, 'exileCards')).toContain(c2.id)

    putLibrary(game, 1, 'Plains', 'agt-l5')
    putLibrary(game, 1, 'Plains', 'agt-l6')
    advanceSagaTurn(game, 1, [[c3.id]])
    expect(game.zone(1, 'exileCards')).toContain(c3.id)

    // Chapter IV: all three share Creature -> +10 life
    advanceSagaTurn(game, 1, [])
    expect(game.seats[0].lifeTotal).toBe(startLife + 10)

    // Negative case: Sol Ring (Artifact), Ornithopter (Artifact Creature), Grizzly Bears (Creature) — no single type shared by all three
    const game2 = familyTable(cards) as any
    const m1 = putHand(game2, 1, 'Sol Ring', 'agt2-m1')
    const m2 = putHand(game2, 1, 'Ornithopter', 'agt2-m2')
    const m3 = putHand(game2, 1, 'Grizzly Bears', 'agt2-m3')
    for (let i = 0; i < 6; i += 1) putLibrary(game2, 1, 'Plains', `agt2-l${i}`)
    const startLife2 = game2.seats[0].lifeTotal

    game2.run('All Good Things...', {}, {}, [[m1.id]])
    advanceSagaTurn(game2, 1, [[m2.id]])
    advanceSagaTurn(game2, 1, [[m3.id]])
    advanceSagaTurn(game2, 1, [])
    expect(game2.seats[0].lifeTotal).toBe(startLife2)
  })

  it('2. Anthropological Mission: triggers on noncreature spells (not creatures), puts quest counter, draws, discards until 3+ quest counters', () => {
    const game = familyTable(cards) as any
    const mission = game.put(1, 'Anthropological Mission', 'mission-1')
    const keep1 = putHand(game, 1, 'Plains', 'am-h1')
    const keep2 = putHand(game, 1, 'Island', 'am-h2')
    putLibrary(game, 1, 'Forest', 'am-l3')
    putLibrary(game, 1, 'Mountain', 'am-l2')
    putLibrary(game, 1, 'Swamp', 'am-l1')

    // Negative: casting a creature spell does NOT trigger
    game.run('Grizzly Bears')
    expect(getCounterAmount(mission, 'quest')).toBe(0)
    expect(game.seats[0].handCards.length).toBe(2)

    // 1st noncreature spell -> 1 quest counter (<3), draw 1 then discard 1
    game.run('Sol Ring', {}, {}, [keep1.id])
    expect(getCounterAmount(mission, 'quest')).toBe(1)
    expect(game.zone(1, 'graveyardCards')).toContain(keep1.id)

    // 2nd noncreature spell -> 2 quest counters (<3), draw 1 then discard 1
    game.mana()
    const shock1 = putHand(game, 1, 'Shock', 'am-s1')
    const r2 = castFromZone(game, 1, shock1, { targetSeatId: 2 })
    expect(r2.ok, r2.error).toBe(true)
    game.trigger(r2.events ?? [])
    game.drain([keep2.id])
    expect(getCounterAmount(mission, 'quest')).toBe(2)
    expect(game.zone(1, 'graveyardCards')).toContain(keep2.id)

    // 3rd noncreature spell -> 3 quest counters (>=3), draw 1 and NO discard
    const handBefore3 = game.seats[0].handCards.length
    game.mana()
    const shock2 = putHand(game, 1, 'Shock', 'am-s2')
    const r3 = castFromZone(game, 1, shock2, { targetSeatId: 2 })
    expect(r3.ok, r3.error).toBe(true)
    game.trigger(r3.events ?? [])
    game.drain()
    expect(getCounterAmount(mission, 'quest')).toBe(3)
    expect(game.seats[0].handCards.length).toBe(handBefore3 + 1)
  })

  it('3. Balance of Terror: I destroys up to one other artifact/enchantment (cannot self-target); II & III exile another permanent you control and return at next end step', () => {
    const game = familyTable(cards) as any
    const oppRing = game.put(2, 'Sol Ring', 'bot-opp-ring')
    const myRing = game.put(1, 'Sol Ring', 'bot-my-ring')

    // Chapter I: destroys opponent's Sol Ring (and verify self is not targeted)
    game.run('Balance of Terror', {}, {}, [oppRing.id])
    const saga = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Balance of Terror')
    expect(saga).toBeDefined()
    expect(game.zone(2, 'graveyardCards')).toContain(oppRing.id)

    // Chapter II: exiles my Sol Ring (a noncreature permanent!) and returns it at beginning of next end step
    advanceSagaTurn(game, 1, [[myRing.id]])
    expect(game.zone(1, 'exileCards')).toContain(myRing.id)
    expect(game.seatOf(myRing.id)).toBeUndefined()

    // Advance to end step -> returns to battlefield under owner's control
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.seatOf(myRing.id)).toBe(1)

    // Chapter III: up to one — choosing none ([]) is legal and resolves cleanly
    advanceSagaTurn(game, 1, [[]])
    expect(game.seatOf(myRing.id)).toBe(1)
  })

  it('4. Combadge: cast trigger copies it as a token; equipped creature is unblockable when attacking while you control another creature with a Communicator attached (not just 2 on self)', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'cb-bears')
    const giant = game.put(1, 'Hill Giant', 'cb-giant')
    const oppBlocker = game.put(2, 'Grizzly Bears', 'cb-blocker')

    // Cast Combadge -> copy becomes a token so seat 1 has 2 Combadges (1 real + 1 token)
    game.run('Combadge')
    const combadges = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Combadge')
    expect(combadges.length).toBe(2)
    expect(combadges.some((c: any) => c.isToken === true)).toBe(true)

    // Equip BOTH Combadges to bears (NO other creature has a Communicator!) -> should NOT grant unblockable
    equip(game, 1, combadges[0].id, bears.id)
    equip(game, 1, combadges[1].id, bears.id)
    expect(combadges[0].attachedToCardId).toBe(bears.id)
    expect(combadges[1].attachedToCardId).toBe(bears.id)

    game.attack(bears.id)
    game.drain()
    expect(derived(game, bears).keywords).not.toContain("Can't be blocked")

    // Next turn: untap bears and move 2nd Combadge onto giant -> now bears attacks while you control another creature with a Communicator attached!
    game.endTurn()
    game.endTurn()
    game.step('untap', 1)
    game.step('draw', 1)
    game.drain()
    bears.rotation = 0
    equip(game, 1, combadges[1].id, giant.id)
    expect(combadges[1].attachedToCardId).toBe(giant.id)

    game.attack(bears.id)
    game.drain()
    expect(derived(game, bears).keywords).toContain("Can't be blocked")

    // Verify oppBlocker cannot block bears
    game.state.step = 'declareBlockers'
    game.state.prioritySeatId = 2
    const blk = declareBlocker(game.seats, game.state, 2, oppBlocker.id, bears.id)
    expect(blk.ok).toBe(false)
  })

  it('5. Command Chair: enters tapped; {T}: add 3 of any color; {T}: add X of any color equal to greatest MV among commanders you control', () => {
    const game = familyTable(cards) as any
    game.run('Command Chair')
    const chair = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Command Chair')
    expect(chair).toBeDefined()
    expect(chair.rotation).toBe(90) // enters tapped

    // Untap and activate ability 0: add 3 blue
    chair.rotation = 0
    game.seats[0].manaCounters.blue = 0
    const r1 = activateLandAbility(game.seats, game.state, 1, chair.id, 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'blue') as any
    expect(r1.ok).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(3)

    // Activate ability 1 with NO commanders on battlefield (even with a commander in command zone) -> adds 0
    chair.rotation = 0
    game.seats[0].commanderCard = { ...structuredClone(cards.get('Serra Angel')), id: 'cmd-serra', ownerSeatId: 1 }
    game.seats[0].manaCounters.white = 0
    const r0 = activateLandAbility(game.seats, game.state, 1, chair.id, 1, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'white') as any
    expect(r0.ok).toBe(true)
    expect(game.seats[0].manaCounters.white).toBe(0)

    // Put two commanders onto battlefield (MV 1 Isamaru, MV 5 Serra Angel) -> greatest MV is 5
    chair.rotation = 0
    const cmd1 = game.put(1, 'Isamaru, Hound of Konda', 'cmd-isamaru')
    const cmd2 = game.put(1, 'Serra Angel', 'cmd-serra')
    game.seats[0].commanderCard = cmd1
    game.seats[0].partnerCommanderCard = cmd2
    game.seats[0].manaCounters.green = 0
    const r2 = activateLandAbility(game.seats, game.state, 1, chair.id, 1, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'green') as any
    expect(r2.ok).toBe(true)
    expect(game.seats[0].manaCounters.green).toBe(5)
  })

  it('6. Conquest Mission: nontoken artifact entering adds quest counter and creates 1 Borg (or 2 at 6+ quest counters); ignores tokens', () => {
    const game = familyTable(cards) as any
    const mission = game.put(1, 'Conquest Mission', 'cm-1')

    // Token artifact entering does NOT trigger
    const tokArt: any = putToken(game, 1, { id: 'tok-clue', name: 'Clue', type_line: 'Token Artifact — Clue' })
    game.trigger([{ type: 'permanent-entered', cardId: tokArt.id, seatId: 1, ownerSeatId: 1, cardName: 'Clue', typeLine: tokArt.type_line }])
    game.drain()
    expect(getCounterAmount(mission, 'quest')).toBe(0)
    expect(game.tokens(1, 'Borg').length).toBe(0)

    // 1st nontoken artifact -> 1 quest counter, 1 Borg 1/1 colorless artifact creature token
    game.enter('Sol Ring', 'cm-sr1', 1)
    game.drain()
    expect(getCounterAmount(mission, 'quest')).toBe(1)
    expect(game.tokens(1, 'Borg').length).toBe(1)
    const borg = game.tokens(1, 'Borg')[0]
    expect(derived(game, borg).power).toBe(1)
    expect(derived(game, borg).toughness).toBe(1)
    expect(derived(game, borg).typeLine).toMatch(/Artifact Creature — Borg/)

    // Jump to 5 quest counters -> next nontoken artifact puts 6th counter -> creates 2 Borg tokens!
    adjustPermanentCounter(mission, 'quest', 4) // 1 + 4 = 5
    game.enter('Sol Ring', 'cm-sr2', 1)
    game.drain()
    expect(getCounterAmount(mission, 'quest')).toBe(6)
    expect(game.tokens(1, 'Borg').length).toBe(3)
  })

  it('7. De-evolve: -4/-0, cant block, Salamander (loses other creature types); Threshold exiles enchanted creature on upkeep with 7+ cards in graveyard', () => {
    const game = familyTable(cards) as any
    const angel = game.put(2, 'Serra Angel', 'de-angel') // 4/4 Angel
    game.run('De-evolve', { targetCardId: angel.id })

    const ch = derived(game, angel)
    expect(ch.power).toBe(0)
    expect(ch.toughness).toBe(4)
    expect(ch.keywords).toContain("Can't block")
    expect(ch.typeLine).toMatch(/\bSalamander\b/)
    expect(ch.typeLine).not.toMatch(/\bAngel\b/)

    // Upkeep with 6 cards in graveyard (< 7) -> does NOT exile
    for (let i = 0; i < 6; i += 1) putGraveyard(game, 1, 'Plains', `de-gy-${i}`)
    game.step('untap', 2)
    game.drain()
    expect(game.seatOf(angel.id)).toBe(2)

    // 7th card in graveyard -> Threshold triggers on next upkeep and exiles enchanted creature
    putGraveyard(game, 1, 'Plains', 'de-gy-6')
    game.step('untap', 1)
    game.drain()
    expect(game.seatOf(angel.id)).toBeUndefined()
    expect(game.zone(2, 'exileCards')).toContain(angel.id)
  })

  it('8. Death Is Irrelevant: gives artifact creatures you control indestructible; end step assimilates target creature card from any graveyard', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Death Is Irrelevant', 'dii-1')
    const myThopter = game.put(1, 'Ornithopter', 'dii-thopter')
    const myBears = game.put(1, 'Grizzly Bears', 'dii-bears')
    const oppThopter = game.put(2, 'Ornithopter', 'dii-opp-thopter')
    const myGyGiant = putGraveyard(game, 1, 'Hill Giant', 'dii-my-gy-giant')

    expect(derived(game, myThopter).keywords).toContain('Indestructible')
    expect(derived(game, myBears).keywords).not.toContain('Indestructible')
    expect(derived(game, oppThopter).keywords).not.toContain('Indestructible')

    // End step triggers and can assimilate from YOUR OWN graveyard as well as opponent's
    game.step('postcombatMain', 1)
    game.drain([myGyGiant.id])
    expect(game.seatOf(myGyGiant.id)).toBe(1)
    const assimilated = game.find(myGyGiant.id)
    expect(assimilated.plusOneCounters).toBe(1)
    const ch = derived(game, assimilated)
    expect(ch.typeLine).toMatch(/Artifact/)
    expect(ch.typeLine).toMatch(/Borg/)
    expect(ch.typeLine).not.toMatch(/Giant/)
    expect(ch.keywords).toContain('Indestructible')
  })

  it('9. Disruptor Pistol: {4}, {T}, Sacrifice: deals 5 damage to target creature (cannot target player)', () => {
    const game = familyTable(cards) as any
    const pistol = game.put(1, 'Disruptor Pistol', 'dp-1')
    const angel = game.put(2, 'Serra Angel', 'dp-angel')

    // Negative: cannot target a player
    const bad = game.activate(pistol.id, { targetSeatId: 2 })
    expect(bad.ok).toBe(false)

    // Positive: sacrifices pistol and deals 5 damage, killing 4/4 Serra Angel
    game.act(pistol.id, { targetCardId: angel.id })
    expect(game.zone(1, 'graveyardCards')).toContain(pistol.id)
    expect(game.zone(2, 'graveyardCards')).toContain(angel.id)
  })

  it('10. Exploratory Mission: landfall adds quest counter, exiles until nonland (playable this turn, lands stay exiled), adds {R}{R} at 5+ quest counters', () => {
    const game = familyTable(cards) as any
    const mission = game.put(1, 'Exploratory Mission', 'em-1')
    // Top of library (end of array) is Plains, then Shock
    const shock = putLibrary(game, 1, 'Shock', 'em-shock')
    const topLand = putLibrary(game, 1, 'Plains', 'em-top-land')

    game.seats[0].manaCounters.red = 0
    game.enter('Forest', 'em-land-1', 1)
    game.drain()
    expect(getCounterAmount(mission, 'quest')).toBe(1)
    expect(game.zone(1, 'exileCards')).toContain(topLand.id)
    expect(game.zone(1, 'exileCards')).toContain(shock.id)
    expect(game.seats[0].manaCounters.red).toBe(0) // < 5 counters

    // Shock has play permission this turn, topLand does NOT
    const exiledShock = game.seats[0].exileCards.find((c: any) => c.id === shock.id)
    const exiledLand = game.seats[0].exileCards.find((c: any) => c.id === topLand.id)
    expect(exiledShock?.landImpulsePermission?.controllerSeatId).toBe(1)
    expect(exiledLand?.landImpulsePermission).toBeUndefined()

    // At 4 quest counters -> next landfall hits 5 quest counters -> adds {R}{R}
    adjustPermanentCounter(mission, 'quest', 3) // 1 + 3 = 4
    const bolt = putLibrary(game, 1, 'Lightning Bolt', 'em-bolt')
    game.seats[0].manaCounters.red = 0
    game.enter('Mountain', 'em-land-2', 1)
    game.drain()
    expect(getCounterAmount(mission, 'quest')).toBe(5)
    expect(game.zone(1, 'exileCards')).toContain(bolt.id)
    expect(game.seats[0].manaCounters.red).toBe(2)
  })

  it('11. Genesis Device: ETB searches for basic land or Planet tapped; sorcery activation sacrifices N lands and searches for up to N lands tapped', () => {
    const game = familyTable(cards) as any
    const planet = putLibrary(game, 1, 'Andoria', 'gd-planet')
    const forest = putLibrary(game, 1, 'Forest', 'gd-forest')
    const tower = putLibrary(game, 1, 'Command Tower', 'gd-tower')

    // ETB can find Planet card (Andoria), enters tapped
    game.run('Genesis Device', {}, {}, [[planet.id]])
    const device = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Genesis Device')
    expect(device).toBeDefined()
    expect(game.seatOf(planet.id)).toBe(1)
    expect(game.find(planet.id).rotation).toBe(90)

    // Negative: sorcery-speed activation rejected during combat
    game.state.step = 'declareAttackers'
    const badTiming = game.activate(device.id)
    expect(badTiming.ok).toBe(false)

    // Positive: in main phase, sacrifice 2 lands (planet + extra plains) -> search for 2 lands (forest + command tower) tapped
    game.state.step = 'precombatMain'
    const p2 = game.put(1, 'Plains', 'gd-plains-bf')
    game.act(device.id, {}, [[planet.id, p2.id], [forest.id, tower.id]])
    expect(game.zone(1, 'graveyardCards')).toContain(device.id)
    expect(game.zone(1, 'graveyardCards')).toContain(planet.id)
    expect(game.zone(1, 'graveyardCards')).toContain(p2.id)
    expect(game.seatOf(forest.id)).toBe(1)
    expect(game.seatOf(tower.id)).toBe(1)
    expect(game.find(forest.id).rotation).toBe(90)
    expect(game.find(tower.id).rotation).toBe(90)
  })

  it('12. Glory to the Empire!: ETB creates 2/1 red Klingon Warrior tokens with haste per opponent; grants melee to creatures you control', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game) // 2 opponents!
    game.run('Glory to the Empire!')
    const warriors = game.tokens(1, 'Klingon Warrior')
    expect(warriors.length).toBe(2)
    const ch = derived(game, warriors[0])
    expect(ch.power).toBe(2)
    expect(ch.toughness).toBe(1)
    expect(ch.keywords).toContain('Haste')
    expect(ch.keywords).toContain('Melee')

    // Attack two different opponents -> melee triggers for +2/+2!
    game.step('beginningOfCombat', 1)
    expect(game.state.step).toBe('declareAttackers')
    game.state.attackers = []
    game.state.blockers = []
    expect(declareAttacker(game.seats, game.state, 1, warriors[0].id, 2).ok).toBe(true)
    expect(declareAttacker(game.seats, game.state, 1, warriors[1].id, 3).ok).toBe(true)
    game.pass(1)
    game.pass(2)
    game.pass(3)
    game.drain()
    expect(derived(game, warriors[0]).power).toBe(4)
    expect(derived(game, warriors[0]).toughness).toBe(3)
  })

  it('13. Hit It!: creatures you control have haste; ETB reveals top 5, puts a land tapped and rest into graveyard', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'hi-bears')
    const oppBears = game.put(2, 'Grizzly Bears', 'hi-opp-bears')
    const l1 = putLibrary(game, 1, 'Shock', 'hi-c1')
    const l2 = putLibrary(game, 1, 'Forest', 'hi-land1')
    const l3 = putLibrary(game, 1, 'Mountain', 'hi-land2')
    const l4 = putLibrary(game, 1, 'Sol Ring', 'hi-c4')
    const l5 = putLibrary(game, 1, 'Hill Giant', 'hi-c5')

    // Two lands in top 5 -> asks which one to put onto battlefield tapped; rest go to graveyard
    game.run('Hit It!', {}, {}, [[l2.id]])
    expect(derived(game, myBears).keywords).toContain('Haste')
    expect(derived(game, oppBears).keywords).not.toContain('Haste')
    expect(game.seatOf(l2.id)).toBe(1)
    expect(game.find(l2.id).rotation).toBe(90)
    expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining([l1.id, l3.id, l4.id, l5.id]))
  })

  it('14. In the Pale Moonlight: I each opponent sacrifices nontoken creature; II investigates; III may sacrifice artifact/creature to create two 2/2 black Romulans', () => {
    const game = familyTable(cards) as any
    const oppTok: any = putToken(game, 2, { id: 'pm-tok', name: 'Goblin', type_line: 'Token Creature — Goblin', power: '1', toughness: '1' })
    const oppReal = game.put(2, 'Grizzly Bears', 'pm-real')

    // Chapter I: only 1 nontoken creature -> opponent automatically sacrifices it (token untouched!)
    game.run('In the Pale Moonlight')
    expect(game.seatOf(oppTok.id)).toBe(2)
    expect(game.zone(2, 'graveyardCards')).toContain(oppReal.id)

    // Chapter II: Investigate -> creates a Clue token
    advanceSagaTurn(game, 1, [])
    const clues = game.tokens(1, 'Clue')
    expect(clues.length).toBe(1)

    // Chapter III: sacrifice the Clue artifact -> creates two 2/2 black Romulan tokens
    advanceSagaTurn(game, 1, [[clues[0].id]])
    expect(game.tokens(1, 'Clue').length).toBe(0)
    const romulans = game.tokens(1, 'Romulan')
    expect(romulans.length).toBe(2)
    expect(derived(game, romulans[0]).power).toBe(2)
    expect(derived(game, romulans[0]).toughness).toBe(2)
    expect(romulans[0].colors).toEqual(['B'])
  })

  it('15. Isolinear Processor: {T} adds artifact-restricted {C} (works for artifact spell & artifact ability, not nonartifact spell); {2}, {T} loots', () => {
    const game = familyTable(cards) as any
    const proc = game.put(1, 'Isolinear Processor', 'ip-1')
    for (const c of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[c] = 0

    // Tap for restricted {C}
    const rMana = activateLandAbility(game.seats, game.state, 1, proc.id, 0) as any
    expect(rMana.ok).toBe(true)
    expect(game.seats[0].restrictedManaCounters?.artifact?.colorless).toBe(1)

    // Negative: cannot spend artifact-restricted {C} on a nonartifact creature spell (Grizzly Bears with only {G} + restricted {C})
    game.seats[0].manaCounters.green = 1
    const bears = putHand(game, 1, 'Grizzly Bears', 'ip-bears')
    const badCast = castFromZone(game, 1, bears)
    expect(badCast.ok).toBe(false)

    // Positive: CAN spend artifact-restricted {C} to cast Sol Ring
    const ring = putHand(game, 1, 'Sol Ring', 'ip-ring')
    const okCast = castFromZone(game, 1, ring)
    expect(okCast.ok).toBe(true)
    game.drain()

    // Ability 1: {2}, {T}: draw a card, then discard a card
    proc.rotation = 0
    const drawn = putLibrary(game, 1, 'Plains', 'ip-draw')
    game.act(proc.id, { index: 1 }, [drawn.id])
    expect(game.zone(1, 'graveyardCards')).toContain(drawn.id)
  })

  it('16. Jefferies Tube: puts 2 charge counters on artifact; makes your creature unblockable; draws and may put land from hand tapped', () => {
    const game = familyTable(cards) as any
    const tube = game.put(1, 'Jefferies Tube', 'jt-1')
    const ring = game.put(1, 'Sol Ring', 'jt-ring')
    const bears = game.put(1, 'Grizzly Bears', 'jt-bears')
    const oppBears = game.put(2, 'Grizzly Bears', 'jt-opp-bears')

    // Ability 0: 2 charge counters on target artifact
    game.act(tube.id, { index: 0, targetCardId: ring.id })
    expect(getCounterAmount(ring, 'charge')).toBe(2)

    // Ability 1: negative (cannot target opponent's creature), positive (target creature you control can't be blocked)
    tube.rotation = 0
    expect(game.activate(tube.id, { index: 1, targetCardId: oppBears.id }).ok).toBe(false)
    game.act(tube.id, { index: 1, targetCardId: bears.id })
    expect(derived(game, bears).keywords).toContain("Can't be blocked")

    // Ability 2: draw a card, may put land from hand onto battlefield tapped
    tube.rotation = 0
    const land = putLibrary(game, 1, 'Island', 'jt-island')
    game.act(tube.id, { index: 2 }, [land.id])
    expect(game.seatOf(land.id)).toBe(1)
    expect(game.find(land.id).rotation).toBe(90)
  })

  it('17. Kobayashi Maru Scenario: upkeep choose one not yet chosen (Hail / Sensors / Transport / Abandon Ship) and counts as facing a dilemma', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Kobayashi Maru Scenario', 'kms-1')
    const oppBears = game.put(2, 'Grizzly Bears', 'kms-bears') // MV 2 <= 3
    putLibrary(game, 1, 'Plains', 'kms-l1')
    putLibrary(game, 1, 'Plains', 'kms-l2')

    const modeIds = () => (game.choice()?.decision?.options ?? []).map((o: any) => o.id)

    // Upkeep 1: Sensors ('1') -> draw 2 cards, records facing a dilemma!
    game.step('untap', 1)
    expect(modeIds()).toEqual(['0', '1', '2', '3'])
    game.drain(['1'])
    expect(game.seats[0].handCards.length).toBe(2)
    expect(dilemmasFacedThisTurn(game.state, 1)).toBe(1)

    // Upkeep 2: only 3 modes left (Sensors '1' gone!) -> pick Transport ('2', create two 1/1 red Officers)
    game.endTurn()
    game.endTurn()
    game.step('untap', 1)
    expect(modeIds()).toEqual(['0', '2', '3'])
    game.drain(['2'])
    const officers = game.tokens(1, 'Officer')
    expect(officers.length).toBe(2)
    expect(officers[0].colors).toEqual(['R'])

    // Upkeep 3: Hail ('0') -> bounces opponent creature with MV <= 3 (Hill Giant MV 4 is NOT offered)
    const oppGiant = game.put(2, 'Hill Giant', 'kms-giant')
    game.endTurn()
    game.endTurn()
    game.step('untap', 1)
    expect(modeIds()).toEqual(['0', '3'])
    game.answer(1, { value: '0' })
    const hailTargets = (game.choice()?.decision?.options ?? []).map((o: any) => o.id ?? o.value)
    expect(hailTargets).toContain(oppBears.id)
    expect(hailTargets).not.toContain(oppGiant.id)
    game.drain([[oppBears.id]])
    expect(game.zone(2, 'handCards')).toContain(oppBears.id)

    // Upkeep 4: only Abandon Ship ('3') left -> auto-chosen onto stack -> lose the game!
    game.endTurn()
    game.endTurn()
    game.step('untap', 1)
    expect(game.state.stack.length).toBe(1)
    game.drain()
    expect(game.seats[0].isEliminated || game.state.gameOver).toBe(true)
  })

  it('18. Marooned: enchants artifact or creature, ETB may pay {3} to tap, does not untap, and cannot be beamed up (both rules & client-cast summary)', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'mar-bears')
    const giant = game.put(1, 'Hill Giant', 'mar-giant')
    const oppTarget = game.put(2, 'Grizzly Bears', 'mar-opp')
    const energize = putGraveyard(game, 1, 'Energize', 'mar-energize')

    // Cast Marooned onto bears, pay {3} on ETB -> bears becomes tapped
    game.run('Marooned', { targetCardId: bears.id }, {}, ['pay'])
    expect(bears.rotation).toBe(90)
    expect(derived(game, bears).doesNotUntap).toBe(true)
    expect(derived(game, bears).cantBeBeamedUp).toBe(true)

    // Untap step does NOT untap bears
    game.endTurn()
    game.endTurn()
    game.step('draw', 1)
    game.drain()
    expect(bears.rotation).toBe(90)

    // Client-cast summary excludes Marooned creature from Beam me up!
    const summary = getZoneSpellSummary(energize, game.seats, game.state, game.seats[0], 'graveyard')
    expect(summary?.beamMeUpCost).toEqual({ generic: 3, blue: 1 })
    expect(summary?.beamMeUpExcludeCardIds).toContain(bears.id)
    expect(summary?.beamMeUpExcludeCardIds).not.toContain(giant.id)

    // Attempting to beam up Marooned creature is rejected (CR 702.196b)
    game.mana()
    const badBeam = castFromZone(game, 1, energize, { targetCardId: oppTarget.id }, {
      sourceZone: 'beamMeUp',
      beamMeUpReturnCardId: bears.id,
    })
    expect(badBeam.ok).toBe(false)

    // Un-Marooned creature (giant) CAN still be beamed up
    const okBeam = castFromZone(game, 1, energize, { targetCardId: oppTarget.id }, {
      sourceZone: 'beamMeUp',
      beamMeUpReturnCardId: giant.id,
    })
    expect(okBeam.ok, okBeam.error).toBe(true)
    game.drain()
    expect(game.zone(1, 'handCards')).toContain(giant.id)
    expect(game.zone(2, 'handCards')).toContain(oppTarget.id)
  })

  it('19. Maturation Chamber: gains charge counter on artifact cast; sorcery-speed {4}, {T} creates Borg token per charge counter', () => {
    const game = familyTable(cards) as any
    const chamber = game.put(1, 'Maturation Chamber', 'mc-1')

    // Casting nonartifact does NOT add counter
    game.run('Grizzly Bears')
    expect(getCounterAmount(chamber, 'charge')).toBe(0)

    // Casting two artifacts adds 2 charge counters
    game.run('Sol Ring')
    game.run('Ornithopter')
    expect(getCounterAmount(chamber, 'charge')).toBe(2)

    // Negative: cannot activate during combat (sorcery speed)
    game.state.step = 'declareAttackers'
    expect(game.activate(chamber.id).ok).toBe(false)

    // Positive: main phase creates 2 Borg tokens
    game.state.step = 'precombatMain'
    game.act(chamber.id)
    expect(game.tokens(1, 'Borg').length).toBe(2)
  })

  it('20. On the Shoulders of Giants: historic creatures you control (artifact, legendary) have flying; non-historic or opponent historic do not', () => {
    const game = familyTable(cards) as any
    game.put(1, 'On the Shoulders of Giants', 'osg-1')
    const myLegendary = game.put(1, 'Isamaru, Hound of Konda', 'osg-leg')
    const myArtifact = game.put(1, 'Solemn Simulacrum', 'osg-art')
    const myVanilla = game.put(1, 'Grizzly Bears', 'osg-van')
    const oppLegendary = game.put(2, 'Isamaru, Hound of Konda', 'osg-opp')

    expect(derived(game, myLegendary).keywords).toContain('Flying')
    expect(derived(game, myArtifact).keywords).toContain('Flying')
    expect(derived(game, myVanilla).keywords).not.toContain('Flying')
    expect(derived(game, oppLegendary).keywords).not.toContain('Flying')
  })

  it('21. Peace in Our Time: combat start player may draw to skip attacking & add peace counter; upkeep win at 12+ peace counters', () => {
    const game = familyTable(cards) as any
    const peace = game.put(1, 'Peace in Our Time', 'piot-1')
    const oppBears = game.put(2, 'Grizzly Bears', 'piot-opp-bears')
    putLibrary(game, 2, 'Plains', 'piot-l2')

    // Opponent's beginning of combat: opponent chooses to draw -> gets card, cannot attack this turn, peace counter added
    game.state.activeSeatId = 2
    game.step('precombatMain', 2)
    game.drain(['yes'])
    expect(game.seats[1].handCards.length).toBe(1)
    expect(getCounterAmount(peace, 'peace')).toBe(1)

    game.state.step = 'declareAttackers'
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    const badAtk = declareAttacker(game.seats, game.state, 2, oppBears.id, 1)
    expect(badAtk.ok).toBe(false)

    // Negative: upkeep with 11 peace counters does NOT win
    adjustPermanentCounter(peace, 'peace', 10) // 1 + 10 = 11
    game.step('untap', 1)
    game.drain()
    expect(game.state.gameOver).not.toBe(true)

    // Positive: upkeep with 12 peace counters wins the game!
    adjustPermanentCounter(peace, 'peace', 1) // 12
    game.step('untap', 1)
    game.drain()
    expect(game.state.gameOver).toBe(true)
    expect(game.state.winnerSeatId).toBe(1)
  })

  it('22. Replicator: ETB creates Food token; {2}, {T} creates tapped token copy of target token you control (rejects nontoken)', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'rep-bears')
    game.run('Replicator')
    const rep = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Replicator')
    const foods = game.tokens(1, 'Food')
    expect(foods.length).toBe(1)

    // Negative: cannot target a nontoken permanent
    expect(game.activate(rep.id, { targetCardId: bears.id }).ok).toBe(false)

    // Positive: copy the Food token -> enters tapped!
    game.act(rep.id, { targetCardId: foods[0].id })
    const allFoods = game.tokens(1, 'Food')
    expect(allFoods.length).toBe(2)
    const copy = allFoods.find((c: any) => c.id !== foods[0].id)
    expect(copy.rotation).toBe(90)
  })

  it('23. Sickbay: creature entering gains 1 life; your beginning of combat puts (1 + life gained this turn) +1/+1 counters on target creature you control', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Sickbay', 'sb-1')
    const startLife = game.seats[0].lifeTotal

    // Two creatures enter -> gain 2 life total this turn
    const b1 = game.enter('Grizzly Bears', 'sb-b1', 1)
    game.drain()
    game.enter('Hill Giant', 'sb-b2', 1)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(startLife + 2)

    // Beginning of combat on your turn -> X = 1 + 2 = 3 +1/+1 counters on b1
    game.step('precombatMain', 1)
    game.drain([b1.id])
    expect(b1.plusOneCounters).toBe(3)
  })

  it('24. Sins of the Father: I opp sacs nontoken creature; II 2/1 Klingon Warrior per opponent; III exiles target graveyard & each opponent loses life per creature exiled', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game) // 2 opponents!
    const opp2Bears = game.put(2, 'Grizzly Bears', 'sins-o2')
    const opp3Giant = game.put(3, 'Hill Giant', 'sins-o3')
    putGraveyard(game, 2, 'Plains', 'sins-gy-land')
    putGraveyard(game, 2, 'Serra Angel', 'sins-gy-c1')

    // Chapter I: each opponent has 1 nontoken creature -> auto-sacrificed (opp2 now has 2 creatures + 1 land in gy)
    game.run('Sins of the Father')
    expect(game.zone(2, 'graveyardCards')).toContain(opp2Bears.id)
    expect(game.zone(3, 'graveyardCards')).toContain(opp3Giant.id)

    // Chapter II: creates 2 Klingon Warrior tokens (1 per opponent)
    putLibrary(game, 3, 'Plains', 'sins-l3')
    game.endTurn()
    game.endTurn()
    game.endTurn()
    game.step('draw', 1)
    game.drain()
    expect(game.tokens(1, 'Klingon Warrior').length).toBe(2)

    // Chapter III: exile seat 2's graveyard (2 creatures + 1 land = 2 creatures exiled) -> both opponents lose 2 life
    const life2 = game.seats[1].lifeTotal
    const life3 = game.seats[2].lifeTotal
    game.endTurn()
    game.endTurn()
    game.endTurn()
    game.step('draw', 1)
    game.drain(['2']) // target seat 2
    expect(game.seats[1].graveyardCards.length).toBe(0)
    expect(game.seats[1].lifeTotal).toBe(life2 - 2)
    expect(game.seats[2].lifeTotal).toBe(life3 - 2)
  })

  it('25. Stable Wormhole: whenever you attack (even with 2 creatures), creates one tapped New Planet land token that taps for any color', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Stable Wormhole', 'sw-1')
    const b1 = game.put(1, 'Grizzly Bears', 'sw-b1')
    const b2 = game.put(1, 'Hill Giant', 'sw-b2')

    game.attack(b1.id, b2.id)
    game.drain()
    const planets = game.tokens(1, 'New Planet')
    expect(planets.length).toBe(1) // "Whenever you attack" triggers once per combat
    expect(planets[0].rotation).toBe(90) // enters tapped
    expect(planets[0].type_line).toMatch(/Land — Planet/)

    // Untap New Planet and tap it for green mana
    planets[0].rotation = 0
    game.seats[0].manaCounters.green = 0
    const r = activateLandAbility(game.seats, game.state, 1, planets[0].id, 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'green') as any
    expect(r.ok).toBe(true)
    expect(game.seats[0].manaCounters.green).toBe(1)
  })

  it('26. Starfleet Communicator: cast trigger copies it as token; equipped attacker draws X and puts up to X lands tapped where X = other creatures with a Communicator', () => {
    const game = familyTable(cards) as any
    const attacker = game.put(1, 'Grizzly Bears', 'sc-atk')
    const ally1 = game.put(1, 'Hill Giant', 'sc-ally1')
    const ally2 = game.put(1, 'Serra Angel', 'sc-ally2')

    // Cast Starfleet Communicator -> 2 copies (original + token), also put a Combadge on ally2 for X = 2!
    game.run('Starfleet Communicator')
    const comms = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Starfleet Communicator')
    expect(comms.length).toBe(2)
    expect(comms.some((c: any) => c.isToken === true)).toBe(true)
    const combadge = game.put(1, 'Combadge', 'sc-cb')

    equip(game, 1, comms[0].id, attacker.id)
    equip(game, 1, comms[1].id, ally1.id)
    equip(game, 1, combadge.id, ally2.id)

    const land1 = putLibrary(game, 1, 'Forest', 'sc-l1')
    const land2 = putLibrary(game, 1, 'Island', 'sc-l2')

    // Attack with attacker -> X = 2 (ally1 + ally2 have Communicators; attacker itself excluded) -> draws 2, puts both lands tapped!
    game.attack(attacker.id)
    game.drain([[land1.id, land2.id]])

    expect(game.seatOf(land1.id)).toBe(1)
    expect(game.seatOf(land2.id)).toBe(1)
    expect(game.find(land1.id).rotation).toBe(90)
    expect(game.find(land2.id).rotation).toBe(90)
  })

  it('27. Tea, Earl Grey, Hot: ETB draws a card; modal sacrifice deals 2 to opponent OR gains 3 life and counts as facing a dilemma', () => {
    const game = familyTable(cards) as any
    putLibrary(game, 1, 'Plains', 'tea-l1')
    game.run('Tea, Earl Grey, Hot')
    const tea = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Tea, Earl Grey, Hot')
    expect(tea).toBeDefined()
    expect(game.seats[0].handCards.length).toBe(1)

    // Mode 0 ('mode-0'): deal 2 damage to target opponent
    const oppLife = game.seats[1].lifeTotal
    game.mana()
    const act1 = activateLandAbility(
      game.seats, game.state, 1, tea.id, 0,
      undefined, undefined, 2,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, 'mode-0',
    ) as any
    expect(act1.ok, act1.error).toBe(true)
    game.drain()
    expect(game.zone(1, 'graveyardCards')).toContain(tea.id)
    expect(game.seats[1].lifeTotal).toBe(oppLife - 2)
    expect(dilemmasFacedThisTurn(game.state, 1)).toBe(1)

    // Mode 1 ('mode-1') on a second copy: gain 3 life
    const tea2 = game.put(1, 'Tea, Earl Grey, Hot', 'tea-2')
    const myLife = game.seats[0].lifeTotal
    game.mana()
    const act2 = activateLandAbility(
      game.seats, game.state, 1, tea2.id, 0,
      undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, 'mode-1',
    ) as any
    expect(act2.ok, act2.error).toBe(true)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(myLife + 3)
  })
})
