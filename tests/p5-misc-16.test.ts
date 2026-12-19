// Consolidated test suite (3 original files).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getPlayerStatics, hasNoMaximumHandSize } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { defaultRandomInt, resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-engine.mjs'
import { drawCard as drawTopCard } from '../server/table/library-actions.mjs'
import { attackPlaneswalkerAs, ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("k1a-tokens-and-creatures", () => {
  const coins = { queue: [] as number[] }
  beforeAll(() => {
    setRandomIntForTests((...args: any[]) => {
      if (args.length === 1 && args[0] === 2 && coins.queue.length > 0) return coins.queue.shift()
      return (defaultRandomInt as any)(...args)
    })
  })


  // K1A (round 38): 13 cards from the authored-token-text package (0 engine pieces beyond token definitions):
  // Lost in the Spirit World, Foggy Swamp Spirit Keeper, Selvala, Eager Trailblazer, Tatsunari, Toad Rider,
  // Baboon Spirit, Born to Drive, Desculpting Blast, Cloudspire Coordinator, Mesmerizing Benthid,
  // Hei Bai, Forest Guardian, Setzer, Wandering Gambler, Bonny Pall, Clearcutter, Moira Brown, Guide Author.
  const NAMES = [
    'Lost in the Spirit World', 'Foggy Swamp Spirit Keeper', 'Selvala, Eager Trailblazer',
    'Tatsunari, Toad Rider', 'Baboon Spirit', 'Born to Drive', 'Desculpting Blast',
    'Cloudspire Coordinator', 'Mesmerizing Benthid', 'Hei Bai, Forest Guardian',
    'Setzer, Wandering Gambler', 'Bonny Pall, Clearcutter', 'Moira Brown, Guide Author',
    // Fixtures
    'Grizzly Bears', 'Serra Angel', 'Giant Spider', 'Kami of Ancient Law', 'Llanowar Elves',
    'Hill Giant', 'Island', 'Forest', 'Plains', 'Mountain', 'Swamp', 'Shock', 'Pacifism',
    'Skysovereign, Consul Flagship', 'Smuggler\'s Copter', 'Calamity, Galloping Inferno',
    'Honden of Seeing Winds', 'Honden of Cleansing Fire', 'Sol Ring', 'Ornithopter',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Calamity, Galloping Inferno').keywordValues = { Saddle: 3 }
    cards.get('Skysovereign, Consul Flagship').keywordValues = { Crew: 3 }
    cards.get('Smuggler\'s Copter').keywordValues = { Crew: 1 }
  })
  beforeEach(() => { coins.queue = [] })

  const setup = () => familyTable(cards)
  const toTurnStep = (game: any, activeSeatId: number, step: string, advanceFirst = false) => {
    if (advanceFirst) game.pass(game.state.prioritySeatId)
    for (let guard = 0; guard < 120; guard += 1) {
      if (game.state.activeSeatId === activeSeatId && game.state.step === step) break
      if (game.state.pendingKeywordChoice || game.state.stack.length) game.drain()
      else if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) game.dealCombatDamage(game.state.step)
      else game.pass(game.state.prioritySeatId)
    }
    expect(game.state.activeSeatId).toBe(activeSeatId)
    expect(game.state.step).toBe(step)
  }
  const library = (game: any, seatId: number, names: string[], prefix = 'lib') => {
    game.seats[seatId - 1].mainDeck = names.map((name, i) => game.put(seatId, name, `${prefix}-${seatId}-${i}`, 'mainDeck'))
  }
  const drawOne = (game: any, seatId: number) => {
    const result: any = drawTopCard(game.seats[seatId - 1], 'top')
    expect(result.ok, result.error).toBe(true)
    const nextCount = (game.state.cardsDrawnThisTurnBySeatId?.[seatId] ?? 0) + 1
    game.trigger([{ type: 'card-drawn', seatId, cardId: result.card?.id, drawNumberThisTurn: nextCount }])
    game.drain()
  }
  const readyAny = (game: any, id: string) => {
    game.find(id).enteredTurnNumber = 0
    game.state.cardsEnteredOrChangedControlThisTurn = (game.state.cardsEnteredOrChangedControlThisTurn ?? []).filter((x: string) => x !== id)
  }

  describe('K1A Spirit token & makers (Lost in the Spirit World, Foggy Swamp Spirit Keeper, Baboon Spirit, Hei Bai)', () => {
    it('Lost in the Spirit World bounces up to one creature and creates a 1/1 Spirit that can neither block nor be blocked by non-Spirits', () => {
      const game = setup()
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Lost in the Spirit World', { targetCardIds: ['bears'] })
      expect(game.zone(2, 'handCards')).toContain('bears')
      const spirits = game.tokens(1, 'Spirit')
      expect(spirits).toHaveLength(1)
      const spirit = spirits[0]
      expect(game.view(spirit)).toMatchObject({ power: 1, toughness: 1 })

      // 0 targets is legal and still creates a Spirit token.
      const noTarget = setup()
      noTarget.run('Lost in the Spirit World', { targetCardIds: [] })
      expect(noTarget.tokens(1, 'Spirit')).toHaveLength(1)

      // Spirit token's rules text: cannot be blocked by non-Spirit, can be blocked by Spirit.
      ready(game, spirit.id)
      game.put(2, 'Grizzly Bears', 'non-spirit-blocker')
      game.put(2, 'Kami of Ancient Law', 'spirit-blocker')
      game.attack(spirit.id)
      game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, 'non-spirit-blocker', spirit.id) as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'spirit-blocker', spirit.id) as any).ok).toBe(true)

      // Spirit token's rules text: cannot block non-Spirit attacker, can block Spirit attacker.
      const blockGame = setup()
      blockGame.run('Lost in the Spirit World', { targetCardIds: [] })
      const defSpirit = blockGame.tokens(1, 'Spirit')[0]
      blockGame.put(2, 'Grizzly Bears', 'non-spirit-atk')
      blockGame.put(2, 'Kami of Ancient Law', 'spirit-atk')
      readyAny(blockGame, 'non-spirit-atk')
      readyAny(blockGame, 'spirit-atk')
      blockGame.attackAs(2, 'non-spirit-atk', 'spirit-atk')
      blockGame.runTo('declareBlockers')
      expect((declareBlocker(blockGame.seats, blockGame.state, 1, defSpirit.id, 'non-spirit-atk') as any).ok).toBe(false)
      expect((declareBlocker(blockGame.seats, blockGame.state, 1, defSpirit.id, 'spirit-atk') as any).ok).toBe(true)
    })

    it('Foggy Swamp Spirit Keeper triggers only on the second card drawn each turn and creates a Spirit token', () => {
      const game = setup()
      game.put(1, 'Foggy Swamp Spirit Keeper', 'keeper')
      library(game, 1, ['Island', 'Forest', 'Swamp'])
      drawOne(game, 1)
      expect(game.tokens(1, 'Spirit')).toHaveLength(0)
      drawOne(game, 1)
      expect(game.tokens(1, 'Spirit')).toHaveLength(1)
      drawOne(game, 1)
      expect(game.tokens(1, 'Spirit')).toHaveLength(1)
    })

    it('Baboon Spirit creates a Spirit when another nontoken Spirit enters (not tokens) and slow-blinks another creature', () => {
      const game = setup()
      game.put(1, 'Baboon Spirit', 'baboon')
      game.put(1, 'Grizzly Bears', 'bears')
      library(game, 1, ['Island', 'Island'])
      library(game, 2, ['Mountain', 'Mountain'])

      // Another nontoken Spirit enters -> creates 1 Spirit token (and the token entering does NOT retrigger).
      game.enter('Kami of Ancient Law', 'kami', 1)
      game.drain()
      expect(game.tokens(1, 'Spirit')).toHaveLength(1)

      // Cannot target Baboon Spirit itself with {3}{U} blink.
      expect(game.activate('baboon', { targetCardId: 'baboon' }).ok).toBe(false)
      // Slow-blink Grizzly Bears: exiled now, returns at beginning of next end step.
      game.act('baboon', { targetCardId: 'bears' })
      expect(game.zone(1, 'exileCards')).toContain('bears')
      expect(game.find('bears')).toBeUndefined()
      toTurnStep(game, 1, 'endStep')
      game.drain()
      expect(game.find('bears')).toBeTruthy()
      expect(game.seatOf('bears')).toBe(1)
    })

    it('Hei Bai, Forest Guardian reveals until a Shrine (may put onto battlefield, then shuffles) and makes Spirits per legendary enchantment', () => {
      const game = setup()
      library(game, 1, ['Honden of Seeing Winds', 'Forest', 'Island']) // top is Island, then Forest, then Honden
      game.run('Hei Bai, Forest Guardian', {}, {}, ['yes'])
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Honden of Seeing Winds')).toBe(true)

      // Declining keeps the Shrine in the library.
      const declined = setup()
      library(declined, 1, ['Honden of Seeing Winds', 'Forest'])
      declined.run('Hei Bai, Forest Guardian', {}, {}, ['no'])
      expect(declined.seats[0].battlefieldCards.some((c: any) => c.name === 'Honden of Seeing Winds')).toBe(false)
      expect(declined.seats[0].mainDeck.some((c: any) => c.name === 'Honden of Seeing Winds')).toBe(true)

      // {W}{U}{B}{R}{G}, {T} creates one Spirit per legendary enchantment you control (count >= 2).
      const heiBai = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Hei Bai, Forest Guardian')
      ready(game, heiBai.id)
      game.put(1, 'Honden of Cleansing Fire', 'honden2')
      game.put(1, 'Pacifism', 'non-legendary-ench')
      game.act(heiBai.id)
      expect(game.tokens(1, 'Spirit')).toHaveLength(2)
    })
  })

  describe('K1A Selvala, Eager Trailblazer', () => {
    it('creates a Mercenary on creature cast, exercises Mercenary sorcery-only +1/+0, and adds mana per distinct power', () => {
      const game = setup()
      const selvala = game.put(1, 'Selvala, Eager Trailblazer', 'selvala')
      ready(game, 'selvala')
      // Cast a creature spell -> creates 1/1 Mercenary token.
      game.run('Grizzly Bears')
      const mercs = game.tokens(1, 'Mercenary')
      expect(mercs).toHaveLength(1)
      const merc = mercs[0]
      ready(game, merc.id)

      // Mercenary rules text: sorcery speed only; refused on opponent's turn, works in your main phase.
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 1
      expect(game.activate(merc.id, { targetCardId: 'selvala' }).ok).toBe(false)
      game.state.activeSeatId = 1
      game.state.step = 'precombatMain'
      game.act(merc.id, { targetCardId: 'selvala' })
      expect(game.view(selvala)).toMatchObject({ power: 5, toughness: 5 })

      // Distinct powers among creatures you control: Selvala (5), Grizzly Bears (2), Mercenary (1), Llanowar Elves (1) -> 3 distinct powers!
      game.put(1, 'Llanowar Elves', 'elf')
      game.act('selvala', { color: 'green' })
      expect(game.seats[0].manaCounters.green).toBe(23)
    })
  })

  describe('K1A Tatsunari, Toad Rider', () => {
    it('creates Keimi on enchantment cast only when you do not control Keimi, Keimi drains on enchantments, and {1}{G/U} grants flying/reach evasion', () => {
      const game = setup()
      game.put(1, 'Tatsunari, Toad Rider', 'tatsunari')
      ready(game, 'tatsunari')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Giant Spider', 'spider')

      // First enchantment cast creates Keimi (intervening-if true); Keimi was not yet on battlefield so no drain yet.
      game.run('Honden of Seeing Winds')
      const keimis = game.tokens(1, 'Keimi')
      expect(keimis).toHaveLength(1)
      const keimi = keimis[0]
      ready(game, keimi.id)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(20)

      // Second enchantment cast: Tatsunari does NOT trigger (already control Keimi), Keimi DOES trigger!
      game.run('Honden of Cleansing Fire')
      expect(game.tokens(1, 'Keimi')).toHaveLength(1)
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[1].lifeTotal).toBe(19)

      // Activate {1}{G/U} targeting Keimi (refuse non-Frog).
      expect(game.activate('tatsunari', { targetCardId: 'tatsunari', hybrid: ['green'] }).ok).toBe(false)
      game.act('tatsunari', { targetCardId: keimi.id, hybrid: ['green'] })

      // Both Tatsunari and Keimi can't be blocked by Grizzly Bears, CAN be blocked by Serra Angel or Giant Spider.
      game.attack('tatsunari', keimi.id)
      game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, 'bears', 'tatsunari') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'bears', keimi.id) as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'angel', 'tatsunari') as any).ok).toBe(true)
      expect((declareBlocker(game.seats, game.state, 2, 'spider', keimi.id) as any).ok).toBe(true)
    })
  })

  describe('K1A Born to Drive & Cloudspire Coordinator', () => {
    it('Born to Drive buffs enchanted creature per creature/Vehicle and channels two Pilot tokens that crew as power + 2', () => {
      const game = setup()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Llanowar Elves', 'elf')
      game.put(1, 'Skysovereign, Consul Flagship', 'ship') // Crew 3 Vehicle
      game.run('Born to Drive', { targetCardId: 'bears' })
      // 2 creatures + 1 Vehicle = +3/+3 -> Bears (2/2) becomes 5/5.
      expect(game.view(game.find('bears'))).toMatchObject({ power: 5, toughness: 5 })

      // Enchanting a noncreature Vehicle does not buff it while it's not a creature.
      const vehGame = setup()
      vehGame.put(1, 'Skysovereign, Consul Flagship', 'ship')
      vehGame.put(1, 'Grizzly Bears', 'bears')
      vehGame.run('Born to Drive', { targetCardId: 'ship' })
      expect(vehGame.view(vehGame.find('ship')).typeLine).not.toContain('Creature')

      // Channel from hand creates two 1/1 Pilot tokens; one 1/1 Pilot crews Crew 3 Skysovereign!
      const chanGame = setup()
      chanGame.put(1, 'Born to Drive', 'btd', 'handCards')
      chanGame.put(1, 'Skysovereign, Consul Flagship', 'ship')
      chanGame.act('btd')
      expect(chanGame.zone(1, 'graveyardCards')).toContain('btd')
      const pilots = chanGame.tokens(1, 'Pilot')
      expect(pilots).toHaveLength(2)
      const crewed: any = activateKeywordAbility(chanGame.seats, chanGame.state, 1, 'ship', 'crew', undefined, [], [pilots[0].id])
      expect(crewed.ok, crewed.error).toBe(true)
      chanGame.drain()
      expect(chanGame.view(chanGame.find('ship')).typeLine).toContain('Creature')
    })

    it('Cloudspire Coordinator scries 2 on entry and creates Pilots equal to Mounts/Vehicles entered this turn (with saddle+crew +2)', () => {
      const game = setup()
      library(game, 1, ['Island', 'Forest', 'Mountain'])
      game.run('Cloudspire Coordinator')
      const coord = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Cloudspire Coordinator')
      ready(game, coord.id)

      // 0 Mounts/Vehicles entered this turn -> 0 Pilots.
      game.act(coord.id)
      expect(game.tokens(1, 'Pilot')).toHaveLength(0)

      // Enter a Vehicle (then destroy it!) and a Mount -> 2 entered this turn -> 2 Pilots.
      coord.rotation = 0
      game.enter('Smuggler\'s Copter', 'copter', 1)
      game.kill('copter')
      game.drain()
      game.enter('Calamity, Galloping Inferno', 'calamity', 1) // Saddle 3 Mount
      game.drain()
      game.act(coord.id)
      const pilots = game.tokens(1, 'Pilot')
      expect(pilots).toHaveLength(2)

      // Pilot token's rules text: 1 Pilot (power 1 + 2 = 3) saddles Saddle 3 Calamity!
      const saddled: any = activateKeywordAbility(game.seats, game.state, 1, 'calamity', 'saddle', undefined, [], [pilots[0].id])
      expect(saddled.ok, saddled.error).toBe(true)
      game.drain()
      expect(game.find('calamity').saddledTurnNumber).toBe(game.state.turnNumber)

      // And the second Pilot crews Crew 3 Skysovereign!
      game.put(1, 'Skysovereign, Consul Flagship', 'ship')
      const crewed: any = activateKeywordAbility(game.seats, game.state, 1, 'ship', 'crew', undefined, [], [pilots[1].id])
      expect(crewed.ok, crewed.error).toBe(true)
    })
  })

  describe('K1A Desculpting Blast', () => {
    it('bounces an attacking nonland permanent and creates a flying Drone that blocks only flyers; non-attacking creates no Drone', () => {
      const game = setup()
      game.put(2, 'Grizzly Bears', 'bears')
      readyAny(game, 'bears')
      game.attackAs(2, 'bears')
      game.run('Desculpting Blast', { targetCardId: 'bears' })
      expect(game.zone(2, 'handCards')).toContain('bears')
      const drones = game.tokens(1, 'Drone')
      expect(drones).toHaveLength(1)
      const drone = drones[0]
      expect(game.view(drone).keywords).toContain('Flying')

      // Drone rules text: can block only creatures with flying.
      const blockGame = setup()
      blockGame.put(2, 'Grizzly Bears', 'atk-bears')
      readyAny(blockGame, 'atk-bears')
      blockGame.attackAs(2, 'atk-bears')
      blockGame.run('Desculpting Blast', { targetCardId: 'atk-bears' })
      const defDrone = blockGame.tokens(1, 'Drone')[0]
      blockGame.put(2, 'Hill Giant', 'ground')
      blockGame.put(2, 'Serra Angel', 'flyer')
      readyAny(blockGame, 'ground')
      readyAny(blockGame, 'flyer')
      blockGame.state.step = 'precombatMain'
      blockGame.attackAs(2, 'ground', 'flyer')
      blockGame.runTo('declareBlockers')
      expect((declareBlocker(blockGame.seats, blockGame.state, 1, defDrone.id, 'ground') as any).ok).toBe(false)
      expect((declareBlocker(blockGame.seats, blockGame.state, 1, defDrone.id, 'flyer') as any).ok).toBe(true)

      // Non-attacking target: bounces it, creates no Drone.
      const idle = setup()
      idle.put(2, 'Sol Ring', 'ring')
      idle.run('Desculpting Blast', { targetCardId: 'ring' })
      expect(idle.zone(2, 'handCards')).toContain('ring')
      expect(idle.tokens(1, 'Drone')).toHaveLength(0)
    })
  })

  describe('K1A Mesmerizing Benthid', () => {
    it('creates two 0/2 Illusions that freeze attackers they block, and has hexproof only while you control an Illusion', () => {
      const game = setup()
      library(game, 1, ['Island', 'Island'])
      library(game, 2, ['Mountain', 'Mountain'])
      game.run('Mesmerizing Benthid')
      const benthid = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Mesmerizing Benthid')
      const illusions = game.tokens(1, 'Illusion')
      expect(illusions).toHaveLength(2)
      expect(game.view(benthid).keywords).toContain('Hexproof')
      // Opponent cannot target Benthid with Shock while an Illusion is controlled.
      expect(game.cast('Shock', { targetCardId: benthid.id }, {}, 2).ok).toBe(false)

      // Illusion token's rules text: when Illusion blocks Grizzly Bears, Bears doesn't untap during opponent's next untap step.
      game.put(2, 'Grizzly Bears', 'bears')
      readyAny(game, 'bears')
      game.attackAs(2, 'bears')
      game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 1, illusions[0].id, 'bears') as any).ok).toBe(true)
      // Pass priority to confirm blockers and trigger Illusion's block ability.
      game.pass(2)
      game.pass(1)
      game.drain()
      expect(game.find('bears').rotation).toBe(90)
      // Advance to opponent's next turn precombatMain -> Bears stayed tapped!
      toTurnStep(game, 1, 'precombatMain', true)
      toTurnStep(game, 2, 'precombatMain', true)
      expect(game.find('bears').rotation).toBe(90)

      // Destroy all remaining Illusions -> Benthid loses Hexproof and can be Shocked.
      for (const ill of game.tokens(1, 'Illusion')) game.kill(ill.id)
      game.drain()
      expect(game.view(benthid).keywords).not.toContain('Hexproof')
      expect(game.cast('Shock', { targetCardId: benthid.id }, {}, 2).ok).toBe(true)
    })
  })

  describe('K1A Setzer, Wandering Gambler', () => {
    it('creates The Blackjack (3/3 flying Crew 2), flips on Vehicle combat damage to player, and makes 2 tapped Treasures on coin flip win', () => {
      const game = setup()
      game.run('Setzer, Wandering Gambler')
      const setzer = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Setzer, Wandering Gambler')
      const ships = game.tokens(1, 'The Blackjack')
      expect(ships).toHaveLength(1)
      const blackjack = ships[0]
      expect(game.view(blackjack)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(blackjack).keywords).toContain('Flying')

      // Crew 2 refused with 1-power creature, succeeds with 2-power Setzer.
      game.put(1, 'Llanowar Elves', 'elf')
      expect((activateKeywordAbility(game.seats, game.state, 1, blackjack.id, 'crew', undefined, [], ['elf']) as any).ok).toBe(false)
      const crewed: any = activateKeywordAbility(game.seats, game.state, 1, blackjack.id, 'crew', undefined, [], [setzer.id])
      expect(crewed.ok, crewed.error).toBe(true)
      game.drain()
      expect(game.view(blackjack).typeLine).toContain('Creature')

      // Attack with The Blackjack -> combat damage to opponent -> win coin flip -> 2 tapped Treasure tokens!
      ready(game, blackjack.id)
      coins.queue = [1]
      game.attack(blackjack.id)
      game.runTo('combatDamage')
      game.dealCombatDamage('combatDamage')
      game.drain()
      const treasures = game.tokens(1, 'Treasure')
      expect(treasures).toHaveLength(2)
      expect(treasures.every((t: any) => t.rotation === 90)).toBe(true)
      // Exercise Treasure token: untap one and sacrifice for blue mana.
      treasures[0].rotation = 0
      game.act(treasures[0].id, { color: 'blue' })
      expect(game.seats[0].manaCounters.blue).toBe(21)

      // Losing the coin flip creates no Treasures.
      const lossGame = setup()
      lossGame.put(1, 'Setzer, Wandering Gambler', 'setzer')
      lossGame.put(1, 'Smuggler\'s Copter', 'copter')
      const crewLoss: any = activateKeywordAbility(lossGame.seats, lossGame.state, 1, 'copter', 'crew', undefined, [], ['setzer'])
      expect(crewLoss.ok, crewLoss.error).toBe(true)
      lossGame.drain()
      ready(lossGame, 'copter')
      coins.queue = [0]
      lossGame.attack('copter')
      lossGame.drain(['no'])
      lossGame.runTo('combatDamage')
      lossGame.dealCombatDamage('combatDamage')
      lossGame.drain()
      expect(lossGame.tokens(1, 'Treasure')).toHaveLength(0)
    })
  })

  describe('K1A Bonny Pall, Clearcutter', () => {
    it('creates Beau with P/T equal to lands you control, and draws + puts a land from hand or graveyard when you attack', () => {
      const game = setup()
      game.put(1, 'Forest', 'f1')
      game.put(1, 'Island', 'i1')
      game.put(1, 'Plains', 'p1')
      game.run('Bonny Pall, Clearcutter')
      const bonny = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Bonny Pall, Clearcutter')
      const beaus = game.tokens(1, 'Beau')
      expect(beaus).toHaveLength(1)
      const beau = beaus[0]
      expect(game.view(beau)).toMatchObject({ power: 3, toughness: 3 })

      // Attack with Bonny Pall: draw 1, put a land from graveyard onto battlefield -> Beau grows to 4/4!
      ready(game, bonny.id)
      library(game, 1, ['Grizzly Bears'])
      game.put(1, 'Mountain', 'gy-land', 'graveyardCards')
      game.attack(bonny.id)
      game.drain(['gy-land'])
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      expect(game.find('gy-land')).toBeTruthy()
      expect(game.view(beau)).toMatchObject({ power: 4, toughness: 4 })
    })
  })

  describe('K1A Moira Brown, Guide Author', () => {
    it('creates Wasteland Survival Guide (Equip {1}, +1/+1 per quest counter), and puts quest counters on nonland permanents when attacking', () => {
      const game = setup()
      game.run('Moira Brown, Guide Author')
      const moira = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Moira Brown, Guide Author')
      const guides = game.tokens(1, 'Wasteland Survival Guide')
      expect(guides).toHaveLength(1)
      const guide = guides[0]
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Plains', 'plains')

      // Equip Wasteland Survival Guide to Moira ({1}).
      const equipped: any = activateKeywordAbility(game.seats, game.state, 1, guide.id, 'equip', moira.id)
      expect(equipped.ok, equipped.error).toBe(true)
      game.drain()
      expect(game.view(moira)).toMatchObject({ power: 2, toughness: 3 })

      // Put quest counters across two different permanents you control (count >= 2): attack adds one to Sol Ring, plus one on Moira.
      ready(game, moira.id)
      game.attack(moira.id)
      // Attack trigger targets a nonland permanent you control -> choose ring (cannot target plains).
      expect(game.offered()).toContain('ring')
      expect(game.offered()).not.toContain('plains')
      game.drain(['ring'])
      expect(game.view(moira)).toMatchObject({ power: 3, toughness: 4 })

      // Second quest counter on Moira itself -> +2/+2 total (4/5)!
      library(game, 1, ['Plains', 'Plains'])
      library(game, 2, ['Mountain', 'Mountain'])
      toTurnStep(game, 2, 'precombatMain', true)
      toTurnStep(game, 1, 'precombatMain', true)
      game.attack(moira.id)
      game.drain([moira.id])
      expect(game.view(moira)).toMatchObject({ power: 4, toughness: 5 })
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("k1b-tokens-and-walkers", () => {
  // K1B (round 38): 12 cards (5 planeswalkers + 7 non-planeswalkers), 0 engine pieces beyond token definitions:
  // Niko Aris, Faerie Slumber Party, Commodore Guff, Freyalise, Llanowar's Fury, Tezzeret the Schemer,
  // Ashiok, Nightmare Muse, Gunner Conscript, Pursued Whale, Wildfire Awakener, Rekindling Phoenix,
  // Mutable Explorer, Deathpact Angel.
  const NAMES = [
    'Niko Aris', 'Faerie Slumber Party', 'Commodore Guff', 'Freyalise, Llanowar\'s Fury',
    'Tezzeret the Schemer', 'Ashiok, Nightmare Muse', 'Gunner Conscript', 'Pursued Whale',
    'Wildfire Awakener', 'Rekindling Phoenix', 'Mutable Explorer', 'Deathpact Angel',
    // Fixtures
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves', 'Island', 'Forest', 'Plains',
    'Mountain', 'Swamp', 'Sol Ring', 'Ornithopter', 'Shock', 'Lightning Bolt', 'Pacifism',
    'Short Sword', 'Jace Beleren', 'Divination', 'Opt',
  ]
  const LOYALTIES: Record<string, number> = {
    'Niko Aris': 3, 'Commodore Guff': 5, 'Freyalise, Llanowar\'s Fury': 3,
    'Tezzeret the Schemer': 5, 'Ashiok, Nightmare Muse': 5, 'Jace Beleren': 3,
  }

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const [name, loyalty] of Object.entries(LOYALTIES)) cards.get(name).loyalty = String(loyalty)
  })

  const setup = () => familyTable(cards)
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }
  const library = (game: any, seatId: number, names: string[], prefix = 'lib') => {
    game.seats[seatId - 1].mainDeck = names.map((name, i) => game.put(seatId, name, `${prefix}-${seatId}-${i}`, 'mainDeck'))
  }
  const drawOne = (game: any, seatId: number) => {
    const result: any = drawTopCard(game.seats[seatId - 1], 'top')
    expect(result.ok, result.error).toBe(true)
    const nextCount = (game.state.cardsDrawnThisTurnBySeatId?.[seatId] ?? 0) + 1
    game.trigger([{ type: 'card-drawn', seatId, cardId: result.card?.id, drawNumberThisTurn: nextCount }])
    game.drain()
  }
  const readyAny = (game: any, id: string) => {
    game.find(id).enteredTurnNumber = 0
    game.state.cardsEnteredOrChangedControlThisTurn = (game.state.cardsEnteredOrChangedControlThisTurn ?? []).filter((x: string) => x !== id)
  }
  const toTurnStep = (game: any, activeSeatId: number, step: string, advanceFirst = false) => {
    if (advanceFirst) game.pass(game.state.prioritySeatId)
    for (let guard = 0; guard < 120; guard += 1) {
      if (game.state.activeSeatId === activeSeatId && game.state.step === step) break
      if (game.state.pendingKeywordChoice || game.state.stack.length) game.drain()
      else if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) game.dealCombatDamage(game.state.step)
      else game.pass(game.state.prioritySeatId)
    }
    expect(game.state.activeSeatId).toBe(activeSeatId)
    expect(game.state.step).toBe(step)
  }
  const drainUntilCastOffer = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice?.decision?.type === 'castOffer') return choice
      if (!choice) { game.resolve(); continue }
      const next = queue.shift()
      const options = choice.decision?.options ?? choice.options ?? []
      const first = options[0]?.value ?? options[0]?.id
      if (Array.isArray(next)) game.answer(choice.chooserSeatId, { values: next, cardIds: next })
      else game.answer(choice.chooserSeatId, { value: next ?? first ?? 'yes' })
    }
    return game.state.pendingKeywordChoice
  }
  const castOffered = (game: any, id: string, targets: any = {}) => {
    const card = game.seats.flatMap((s: any) => [...s.handCards, ...s.graveyardCards, ...s.exileCards]).find((c: any) => c.id === id)
    expect(card, `offered card ${id}`).toBeTruthy()
    const cast: any = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    if (cast.events) game.trigger(cast.events)
  }

  describe('K1B casting and loyalty entry for planeswalkers', () => {
    it('casts every K1B planeswalker and enters with printed loyalty', () => {
      for (const [name, loyalty] of [
        ['Niko Aris', 3], ['Commodore Guff', 5], ['Freyalise, Llanowar\'s Fury', 3],
        ['Tezzeret the Schemer', 5], ['Ashiok, Nightmare Muse', 5],
      ] as const) {
        const game = setup()
        game.run(name, {}, name === 'Niko Aris' ? { xValue: 2 } : {})
        const pw = game.seats[0].battlefieldCards.find((c: any) => c.name === name)
        expect(pw, name).toBeTruthy()
        expect(pw.numberCounter, name).toBe(loyalty)
        if (name === 'Niko Aris') expect(game.tokens(1, 'Shard')).toHaveLength(2)
      }
    })
  })

  describe('K1B Niko Aris', () => {
    it('+1 makes creature unblockable and bounces it when it deals damage; -1 deals 2*drawn to tapped creature; -1 creates Shard (scry 1, draw 1)', () => {
      const game = setup()
      const niko = walker(game, 'Niko Aris', 'niko', 3)
      game.put(1, 'Grizzly Bears', 'bears')
      ready(game, 'bears')
      game.put(2, 'Hill Giant', 'blocker')
      // +1 targeting Bears -> unblockable + delayed bounce on damage; second loyalty activation refused.
      game.act('niko', { index: 0, targetCardIds: ['bears'] })
      expect(niko.numberCounter).toBe(4)
      expect(game.activate('niko', { index: 2 }).ok).toBe(false)
      game.attack('bears')
      game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, 'blocker', 'bears') as any).ok).toBe(false)
      game.dealCombatDamage('combatDamage')
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('bears')

      // -1 deals 2 damage per card drawn this turn to target tapped creature (refuse untapped creature).
      const dmgGame = setup()
      const n2 = walker(dmgGame, 'Niko Aris', 'niko', 2)
      library(dmgGame, 1, ['Island', 'Forest', 'Plains'])
      drawOne(dmgGame, 1)
      drawOne(dmgGame, 1)
      const tappedGiant = dmgGame.put(2, 'Hill Giant', 'giant')
      const untappedBear = dmgGame.put(2, 'Grizzly Bears', 'bear')
      tappedGiant.rotation = 90
      expect(dmgGame.activate('niko', { index: 1, targetCardId: untappedBear.id }).ok).toBe(false)
      dmgGame.act('niko', { index: 1, targetCardId: tappedGiant.id })
      expect(n2.numberCounter).toBe(1)
      // 2 cards drawn -> 4 damage kills 3/3 Hill Giant!
      expect(dmgGame.zone(2, 'graveyardCards')).toContain('giant')

      // -1 creates a Shard token; exercise Shard token ({2}, Sacrifice: Scry 1, draw 1); refuse below 1 loyalty.
      const shardGame = setup()
      const n3 = walker(shardGame, 'Niko Aris', 'niko', 1)
      library(shardGame, 1, ['Island', 'Forest'])
      shardGame.act('niko', { index: 2 })
      expect(n3.numberCounter).toBe(0)
      const shards = shardGame.tokens(1, 'Shard')
      expect(shards).toHaveLength(1)
      shardGame.act(shards[0].id)
      expect(shardGame.tokens(1, 'Shard')).toHaveLength(0)
      expect(shardGame.zone(1, 'handCards')).toHaveLength(1)
      const low = setup()
      walker(low, 'Niko Aris', 'niko', 0)
      expect(low.activate('niko', { index: 2 }).ok).toBe(false)
    })
  })

  describe('K1B Faerie Slumber Party', () => {
    it('bounces all creatures and creates 2 flying Faeries (blocks only flyers) per opponent who controlled a bounced creature', () => {
      const game = setup()
      game.put(1, 'Grizzly Bears', 'my-bear')
      game.put(2, 'Hill Giant', 'opp-giant')
      game.put(2, 'Llanowar Elves', 'opp-elf')
      game.run('Faerie Slumber Party')
      expect(game.zone(1, 'handCards')).toContain('my-bear')
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['opp-giant', 'opp-elf']))
      // 1 opponent controlled creatures -> 2 Faerie tokens (not 4!).
      const faeries = game.tokens(1, 'Faerie')
      expect(faeries).toHaveLength(2)

      // Exercise Faerie token's rules text: blocks only creatures with flying.
      game.put(2, 'Grizzly Bears', 'ground')
      game.put(2, 'Serra Angel', 'flyer')
      readyAny(game, 'ground')
      readyAny(game, 'flyer')
      game.attackAs(2, 'ground', 'flyer')
      game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 1, faeries[0].id, 'ground') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 1, faeries[0].id, 'flyer') as any).ok).toBe(true)

      // If no opponent controlled a creature -> 0 Faeries created.
      const empty = setup()
      empty.put(1, 'Grizzly Bears', 'only-mine')
      empty.run('Faerie Slumber Party')
      expect(empty.tokens(1, 'Faerie')).toHaveLength(0)
    })
  })

  describe('K1B Commodore Guff', () => {
    it('end step adds loyalty to another planeswalker; +1 makes Wizard with planeswalker-only {R}; -3 draws and burns per planeswalker', async () => {
      const game = setup()
      const guff = walker(game, 'Commodore Guff', 'guff', 5)
      const jace = walker(game, 'Jace Beleren', 'jace', 3)
      library(game, 1, ['Island', 'Forest', 'Plains', 'Mountain'])
      library(game, 2, ['Swamp', 'Swamp'])

      // +1 creates 1/1 red Wizard token; second loyalty activation refused.
      game.act('guff', { index: 0 })
      expect(guff.numberCounter).toBe(6)
      expect(game.activate('guff', { index: 0 }).ok).toBe(false)
      const wizards = game.tokens(1, 'Wizard')
      expect(wizards).toHaveLength(1)
      ready(game, wizards[0].id)

      // Exercise Wizard token's rules text: {T} adds {R} restricted to planeswalker spells!
      // Clear mana, tap Wizard -> cannot pay for Shock ({R}), CAN pay {R} toward a planeswalker (Chandra/Guff)!
      for (const k of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[k] = 0
      const tapRes: any = (await import('../server/rules-engine.mjs')).activateLandAbility(game.seats, game.state, 1, wizards[0].id, 0)
      expect(tapRes.ok, tapRes.error).toBe(true)
      game.drain()
      game.put(1, 'Shock', 'shock-hand', 'handCards')
      expect((castSpell(game.seats, game.state, 1, 'shock-hand', getCardSpellDefinition(game.seats[0].handCards[0]),
        { targetSeatId: 2 }, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      // Add {1}{U}{W} (without unrestricted red) -> restricted {R} pays for Commodore Guff ({1}{U}{R}{W})!
      game.seats[0].manaCounters.blue = 1
      game.seats[0].manaCounters.white = 1
      game.seats[0].manaCounters.colorless = 1
      game.put(1, 'Commodore Guff', 'guff-hand', 'handCards')
      const guffHand = game.seats[0].handCards.find((c: any) => c.id === 'guff-hand')
      const castGuff: any = castSpell(game.seats, game.state, 1, 'guff-hand', getCardSpellDefinition(guffHand),
        {}, getBattlefieldTriggeredAbilities)
      expect(castGuff.ok, castGuff.error).toBe(true)
      game.drain()
      // Keep original guff & jace; legend rule may apply if 2 Guffs, so check stack resolved cleanly.
      game.mana()

      // End step trigger puts a loyalty counter on another target planeswalker (Jace, not Guff).
      toTurnStep(game, 1, 'endStep')
      expect(game.offered()).toContain('jace')
      expect(game.offered()).not.toContain('guff')
      game.drain(['jace'])
      expect(jace.numberCounter).toBe(4)

      // -3 draws X and deals X to each opponent (2 planeswalkers -> draw 2, deal 2); refused below 3 loyalty.
      const minusGame = setup()
      const g2 = walker(minusGame, 'Commodore Guff', 'guff', 3)
      walker(minusGame, 'Jace Beleren', 'jace', 3)
      library(minusGame, 1, ['Island', 'Forest', 'Plains'])
      minusGame.act('guff', { index: 1 })
      expect(g2.numberCounter).toBe(0)
      expect(minusGame.zone(1, 'handCards')).toHaveLength(2)
      expect(minusGame.seats[1].lifeTotal).toBe(18)
      const low = setup()
      walker(low, 'Commodore Guff', 'guff', 2)
      expect(low.activate('guff', { index: 1 }).ok).toBe(false)
    })
  })

  describe('K1B Freyalise, Llanowar\'s Fury', () => {
    it('+2 makes Elf Druid mana dork; -2 destroys artifact/enchantment; -6 draws per green creature', () => {
      const game = setup()
      const frey = walker(game, 'Freyalise, Llanowar\'s Fury', 'frey', 3)
      game.act('frey', { index: 0 })
      expect(frey.numberCounter).toBe(5)
      expect(game.activate('frey', { index: 0 }).ok).toBe(false)
      const elves = game.tokens(1, 'Elf Druid')
      expect(elves).toHaveLength(1)
      ready(game, elves[0].id)
      game.act(elves[0].id)
      expect(game.seats[0].manaCounters.green).toBe(21)

      // -2 destroys artifact or enchantment (refuses plain creature); refused below 2 loyalty.
      const dGame = setup()
      const f2 = walker(dGame, 'Freyalise, Llanowar\'s Fury', 'frey', 2)
      dGame.put(2, 'Sol Ring', 'ring')
      dGame.put(2, 'Grizzly Bears', 'bear')
      expect(dGame.activate('frey', { index: 1, targetCardId: 'bear' }).ok).toBe(false)
      dGame.act('frey', { index: 1, targetCardId: 'ring' })
      expect(f2.numberCounter).toBe(0)
      expect(dGame.zone(2, 'graveyardCards')).toContain('ring')
      const low2 = setup()
      walker(low2, 'Freyalise, Llanowar\'s Fury', 'frey', 1)
      expect(low2.activate('frey', { index: 1, targetCardId: 'ring' }).ok).toBe(false)

      // -6 draws 1 per green creature you control (2 green creatures + 1 white creature -> draws 2).
      const uGame = setup()
      const f3 = walker(uGame, 'Freyalise, Llanowar\'s Fury', 'frey', 6)
      uGame.put(1, 'Grizzly Bears', 'g1')
      uGame.put(1, 'Llanowar Elves', 'g2')
      uGame.put(1, 'Serra Angel', 'w1')
      library(uGame, 1, ['Island', 'Forest', 'Plains'])
      uGame.act('frey', { index: 2 })
      expect(f3.numberCounter).toBe(0)
      expect(uGame.zone(1, 'handCards')).toHaveLength(2)
    })
  })

  describe('K1B Tezzeret the Schemer', () => {
    it('+1 creates Etherium Cell (sac for any color); -2 gives +X/-X per artifact; -7 emblem permanently animates artifact to 5/5', () => {
      const game = setup()
      const tezz = walker(game, 'Tezzeret the Schemer', 'tezz', 5)
      game.act('tezz', { index: 0 })
      expect(tezz.numberCounter).toBe(6)
      expect(game.activate('tezz', { index: 0 }).ok).toBe(false)
      const cells = game.tokens(1, 'Etherium Cell')
      expect(cells).toHaveLength(1)
      game.act(cells[0].id, { color: 'black' })
      expect(game.tokens(1, 'Etherium Cell')).toHaveLength(0)
      expect(game.seats[0].manaCounters.black).toBe(21)

      // -2 gives +X/-X (2 artifacts -> +2/-2 kills 2/2 Grizzly Bears); refused below 2.
      const mGame = setup()
      const t2 = walker(mGame, 'Tezzeret the Schemer', 'tezz', 2)
      mGame.put(1, 'Sol Ring', 'a1')
      mGame.put(1, 'Ornithopter', 'a2')
      mGame.put(2, 'Hill Giant', 'giant')
      mGame.act('tezz', { index: 1, targetCardId: 'giant' })
      expect(t2.numberCounter).toBe(0)
      expect(mGame.view(mGame.find('giant'))).toMatchObject({ power: 5, toughness: 1 })
      const low = setup()
      walker(low, 'Tezzeret the Schemer', 'tezz', 1)
      expect(low.activate('tezz', { index: 1, targetCardId: 'giant' }).ok).toBe(false)

      // -7 emblem permanently animates target artifact you control into a 5/5 artifact creature at beginning of combat.
      const uGame = setup()
      const t3 = walker(uGame, 'Tezzeret the Schemer', 'tezz', 7)
      uGame.put(1, 'Sol Ring', 'ring')
      library(uGame, 1, ['Island', 'Island'])
      library(uGame, 2, ['Mountain', 'Mountain'])
      uGame.act('tezz', { index: 2 })
      expect(t3.numberCounter).toBe(0)
      toTurnStep(uGame, 1, 'beginningOfCombat')
      uGame.drain(['ring'])
      expect(uGame.view(uGame.find('ring'))).toMatchObject({ power: 5, toughness: 5 })
      expect(uGame.view(uGame.find('ring')).typeLine).toContain('Creature')
      // Persists after turn ends (no duration).
      toTurnStep(uGame, 2, 'precombatMain', true)
      expect(uGame.view(uGame.find('ring'))).toMatchObject({ power: 5, toughness: 5 })
    })
  })

  describe('K1B Ashiok, Nightmare Muse', () => {
    it('+1 creates 2/3 Nightmare that exiles top 2 on attack/block; -3 bounces and exiles from hand; -7 casts up to 3 face-up opponent exiled cards free', () => {
      const game = setup()
      const ashiok = walker(game, 'Ashiok, Nightmare Muse', 'ashiok', 5)
      game.act('ashiok', { index: 0 })
      expect(ashiok.numberCounter).toBe(6)
      expect(game.activate('ashiok', { index: 0 }).ok).toBe(false)
      const mares = game.tokens(1, 'Nightmare')
      expect(mares).toHaveLength(1)
      expect(game.view(mares[0])).toMatchObject({ power: 2, toughness: 3 })

      // Exercise Nightmare token's attack trigger: opponent exiles top 2 cards of library.
      ready(game, mares[0].id)
      library(game, 2, ['Mountain', 'Swamp', 'Island'])
      game.attack(mares[0].id)
      game.drain()
      expect(game.zone(2, 'exileCards')).toHaveLength(2)

      // -3 bounces nonland permanent to owner's hand, then owner exiles a card from hand (refuses below 3).
      const bGame = setup()
      const a2 = walker(bGame, 'Ashiok, Nightmare Muse', 'ashiok', 3)
      bGame.put(2, 'Grizzly Bears', 'bears')
      bGame.put(2, 'Swamp', 'swamp', 'handCards')
      bGame.act('ashiok', { index: 1, targetCardId: 'bears' }, [['swamp']])
      expect(a2.numberCounter).toBe(0)
      expect(bGame.zone(2, 'handCards')).toContain('bears')
      expect(bGame.zone(2, 'exileCards')).toContain('swamp')
      const low = setup()
      walker(low, 'Ashiok, Nightmare Muse', 'ashiok', 2)
      expect(low.activate('ashiok', { index: 1, targetCardId: 'bears' }).ok).toBe(false)

      // -7 casts up to 3 face-up spells opponents own from exile free (ignores face-down cards!).
      const uGame = setup()
      const a3 = walker(uGame, 'Ashiok, Nightmare Muse', 'ashiok', 7)
      uGame.put(2, 'Grizzly Bears', 'ex1', 'exileCards')
      uGame.put(2, 'Hill Giant', 'ex2', 'exileCards')
      const fd = uGame.put(2, 'Serra Angel', 'ex-fd', 'exileCards')
      fd.faceDown = true
      const actRes = uGame.activate('ashiok', { index: 2 })
      expect(actRes.ok, actRes.error).toBe(true)
      const offer = drainUntilCastOffer(uGame)
      expect(offer?.decision?.type).toBe('castOffer')
      const offerIds = (offer.decision.options ?? []).map((o: any) => o.id ?? o.cardId ?? o.value)
      expect(offerIds).toContain('ex1')
      expect(offerIds).toContain('ex2')
      expect(offerIds).not.toContain('ex-fd')
      castOffered(uGame, 'ex1')
      castOffered(uGame, 'ex2')
      uGame.drain()
      expect(a3.numberCounter).toBe(0)
      expect(uGame.seats[0].battlefieldCards.some((c: any) => c.id === 'ex1')).toBe(true)
      expect(uGame.seats[0].battlefieldCards.some((c: any) => c.id === 'ex2')).toBe(true)
    })
  })

  describe('K1B Gunner Conscript', () => {
    it('gets +1/+1 per attached Aura/Equipment and creates Junk tokens on death for enchanted and/or equipped (and exercises Junk)', () => {
      const game = setup()
      game.put(1, 'Gunner Conscript', 'gunner')
      game.put(1, 'Short Sword', 'sword')
      game.run('Pacifism', { targetCardId: 'gunner' })
      const eq: any = activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'gunner')
      expect(eq.ok, eq.error).toBe(true)
      game.drain()
      // Base 2/2 + 1/1 (Short Sword) + 2/2 (1 Aura + 1 Equipment) = 5/5!
      expect(game.view(game.find('gunner'))).toMatchObject({ power: 5, toughness: 5 })

      // Dies while BOTH enchanted and equipped -> creates 2 Junk tokens!
      game.kill('gunner')
      game.drain()
      const junks = game.tokens(1, 'Junk')
      expect(junks).toHaveLength(2)

      // Exercise Junk token's actual rules text ({T}, Sacrifice, sorcery: exile top card to play this turn).
      library(game, 1, ['Island'])
      game.act(junks[0].id)
      expect(game.tokens(1, 'Junk')).toHaveLength(1)
      expect(game.zone(1, 'exileCards')).toHaveLength(1)

      // Dies unattached -> creates 0 Junk tokens.
      const plain = setup()
      plain.put(1, 'Gunner Conscript', 'plain')
      plain.kill('plain')
      plain.drain()
      expect(plain.tokens(1, 'Junk')).toHaveLength(0)
    })
  })

  describe('K1B Pursued Whale', () => {
    it('gives each opponent a 1/1 Pirate (can\'t block, forces creatures to attack) and taxes opponent spells targeting it by {3}', () => {
      const game = setup()
      game.run('Pursued Whale')
      const whale = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Pursued Whale')
      const pirates = game.tokens(2, 'Pirate')
      expect(pirates).toHaveLength(1)
      expect(game.view(pirates[0]).keywords).toContain("Can't block")
      // Pirate's static: creatures opponent controls have mustAttack (attack each combat if able).
      game.put(2, 'Grizzly Bears', 'opp-bears')
      expect(game.view(game.find('opp-bears')).mustAttack).toBe(true)
      // Pirate can't block.
      ready(game, whale.id)
      game.attack(whale.id)
      game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, pirates[0].id, whale.id) as any).ok).toBe(false)

      // Opponent's Shock targeting Whale costs {3}{R} (refused with only {R}, succeeds with {3}{R}).
      const taxGame = setup()
      taxGame.put(1, 'Pursued Whale', 'whale')
      taxGame.put(2, 'Shock', 'shock', 'handCards')
      taxGame.state.prioritySeatId = 2
      for (const k of Object.keys(taxGame.seats[1].manaCounters)) taxGame.seats[1].manaCounters[k] = 0
      taxGame.seats[1].manaCounters.red = 1
      expect((castSpell(taxGame.seats, taxGame.state, 2, 'shock', getCardSpellDefinition(taxGame.seats[1].handCards[0]),
        { targetCardId: 'whale' }, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      taxGame.seats[1].manaCounters.colorless = 3
      const paidShock: any = castSpell(taxGame.seats, taxGame.state, 2, 'shock', getCardSpellDefinition(taxGame.seats[1].handCards[0]),
        { targetCardId: 'whale' }, getBattlefieldTriggeredAbilities)
      expect(paidShock.ok, paidShock.error).toBe(true)
    })
  })

  describe('K1B Wildfire Awakener', () => {
    it('creates X Elementals on entry (tested with X=2) and Elemental pings target player when tapped', () => {
      const game = setup()
      game.run('Wildfire Awakener', {}, { xValue: 2 })
      const elems = game.tokens(1, 'Elemental')
      expect(elems).toHaveLength(2)
      // Tap an Elemental (e.g., attacking) -> triggers "Whenever this token becomes tapped, it deals 1 damage to target player."
      ready(game, elems[0].id)
      game.attack(elems[0].id)
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(19)
    })
  })

  describe('K1B Rekindling Phoenix', () => {
    it('creates a 0/1 Elemental on death whose upkeep trigger sacrifices itself to return Phoenix with haste', () => {
      const game = setup()
      game.put(1, 'Rekindling Phoenix', 'phoenix')
      library(game, 1, ['Mountain', 'Mountain'])
      library(game, 2, ['Island', 'Island'])
      game.kill('phoenix')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('phoenix')
      const eggs = game.tokens(1, 'Elemental')
      expect(eggs).toHaveLength(1)
      // Advance to seat 1's next upkeep -> Elemental sacrifices itself and returns Rekindling Phoenix with haste!
      toTurnStep(game, 2, 'precombatMain', true)
      toTurnStep(game, 1, 'upkeep', true)
      game.drain(['phoenix'])
      expect(game.tokens(1, 'Elemental')).toHaveLength(0)
      expect(game.find('phoenix')).toBeTruthy()
      expect(game.view(game.find('phoenix')).keywords).toContain('Haste')
    })
  })

  describe('K1B Mutable Explorer', () => {
    it('creates a tapped Mutavault land token that taps for {C} and animates into a 2/2 creature with all creature types', () => {
      const game = setup()
      game.run('Mutable Explorer')
      const vaults = game.tokens(1, 'Mutavault')
      expect(vaults).toHaveLength(1)
      const vault = vaults[0]
      expect(vault.rotation).toBe(90)
      // Untap Mutavault -> tap for {C}.
      vault.rotation = 0
      game.act(vault.id, { index: 0 })
      expect(game.seats[0].manaCounters.colorless).toBe(21)
      // Activate {1} -> becomes 2/2 creature with all creature types until end of turn, still a land!
      game.act(vault.id, { index: 1 })
      const view = game.view(vault)
      expect(view).toMatchObject({ power: 2, toughness: 2, allCreatureTypes: true })
      expect(view.typeLine).toContain('Creature')
      expect(view.typeLine).toContain('Land')
    })
  })

  describe('K1B Deathpact Angel', () => {
    it('creates a 1/1 Cleric on death whose activated ability sacrifices itself to return Deathpact Angel from graveyard', () => {
      const game = setup()
      game.put(1, 'Deathpact Angel', 'angel')
      game.kill('angel')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('angel')
      const clerics = game.tokens(1, 'Cleric')
      expect(clerics).toHaveLength(1)
      const cleric = clerics[0]
      ready(game, cleric.id)
      // Activate Cleric's {3}{W}{B}{B}, {T}, Sacrifice -> returns Deathpact Angel from graveyard to battlefield!
      game.act(cleric.id)
      expect(game.tokens(1, 'Cleric')).toHaveLength(0)
      expect(game.find('angel')).toBeTruthy()
    })
  })
})

describe("k1c-tokens-and-walkers", () => {
  // K1C (round 38): 13 cards (7 planeswalkers + 6 non-planeswalkers), 0 engine pieces beyond token definitions:
  // Vishgraz, the Doomhive; Wrenn and Seven; Vraska, Swarm's Eminence; Garruk, Cursed Huntsman;
  // Jace, Cunning Castaway; Nahiri, the Lithomancer; Ajani, Strength of the Pride; Ajani Resolute;
  // Dáin Ironfoot; Doomed Artisan; The Raven Man; Rite of Belzenlok; Wake the Dragon.
  const NAMES = [
    'Vishgraz, the Doomhive', 'Wrenn and Seven', 'Vraska, Swarm\'s Eminence', 'Garruk, Cursed Huntsman',
    'Jace, Cunning Castaway', 'Nahiri, the Lithomancer', 'Ajani, Strength of the Pride', 'Ajani Resolute',
    'Dáin Ironfoot', 'Doomed Artisan', 'The Raven Man', 'Rite of Belzenlok', 'Wake the Dragon',
    // Fixtures
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Typhoid Rats', 'Island', 'Forest', 'Plains',
    'Mountain', 'Swamp', 'Sol Ring', 'Ornithopter', 'Shock', 'Short Sword', 'Jace Beleren',
    'Garruk Wildspeaker', 'Healing Salve',
  ]
  const LOYALTIES: Record<string, number> = {
    'Wrenn and Seven': 5, 'Vraska, Swarm\'s Eminence': 5, 'Garruk, Cursed Huntsman': 5,
    'Jace, Cunning Castaway': 3, 'Nahiri, the Lithomancer': 3, 'Ajani, Strength of the Pride': 5,
    'Ajani Resolute': 2, 'Jace Beleren': 3, 'Garruk Wildspeaker': 3,
  }

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const [name, loyalty] of Object.entries(LOYALTIES)) cards.get(name).loyalty = String(loyalty)
    cards.get('Vishgraz, the Doomhive').keywordValues = { Toxic: 1 }
  })

  const setup = () => familyTable(cards)
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }
  const library = (game: any, seatId: number, names: string[], prefix = 'lib') => {
    game.seats[seatId - 1].mainDeck = names.map((name, i) => game.put(seatId, name, `${prefix}-${seatId}-${i}`, 'mainDeck'))
  }
  const toTurnStep = (game: any, activeSeatId: number, step: string, advanceFirst = false) => {
    if (advanceFirst) game.pass(game.state.prioritySeatId)
    for (let guard = 0; guard < 120; guard += 1) {
      if (game.state.activeSeatId === activeSeatId && game.state.step === step) break
      if (game.state.pendingKeywordChoice || game.state.stack.length) game.drain()
      else if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) game.dealCombatDamage(game.state.step)
      else game.pass(game.state.prioritySeatId)
    }
    expect(game.state.activeSeatId).toBe(activeSeatId)
    expect(game.state.step).toBe(step)
  }

  describe('K1C casting and loyalty entry for planeswalkers', () => {
    it('casts every K1C planeswalker and enters with printed loyalty', () => {
      for (const [name, loyalty] of [
        ['Wrenn and Seven', 5], ['Vraska, Swarm\'s Eminence', 5], ['Garruk, Cursed Huntsman', 5],
        ['Jace, Cunning Castaway', 3], ['Nahiri, the Lithomancer', 3], ['Ajani, Strength of the Pride', 5],
        ['Ajani Resolute', 2],
      ] as const) {
        const game = setup()
        game.run(name, {}, name === 'Vraska, Swarm\'s Eminence' ? { hybridManaPayments: ['black', 'green'] } : {})
        const pw = game.seats[0].battlefieldCards.find((c: any) => c.name === name)
        expect(pw, name).toBeTruthy()
        expect(pw.numberCounter, name).toBe(loyalty)
      }
    })
  })

  describe('K1C Vishgraz, the Doomhive', () => {
    it('creates three Phyrexian Mites (toxic 1, can\'t block) and gets +1/+1 per opponent poison counter', () => {
      const game = setup()
      game.run('Vishgraz, the Doomhive')
      const vishgraz = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Vishgraz, the Doomhive')
      const mites = game.tokens(1, 'Phyrexian Mite')
      expect(mites).toHaveLength(3)
      expect(game.view(mites[0]).keywords).toContain("Can't block")

      // Mites deal combat damage -> opponent gets poison counters (2 Mites = 2 poison) -> Vishgraz grows from 3/3 to 5/5!
      ready(game, mites[0].id)
      ready(game, mites[1].id)
      game.attack(mites[0].id, mites[1].id)
      game.dealCombatDamage('combatDamage')
      game.drain()
      expect(game.seats[1].poisonCounters).toBe(2)
      expect(game.view(vishgraz)).toMatchObject({ power: 5, toughness: 5 })

      // Mite can't block.
      game.put(2, 'Grizzly Bears', 'bears')
      game.find('bears').enteredTurnNumber = 0
      game.attackAs(2, 'bears')
      game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 1, mites[2].id, 'bears') as any).ok).toBe(false)
    })
  })

  describe('K1C Wrenn and Seven', () => {
    it('+1 reveals top 4 (lands to hand, rest to gy); 0 puts lands tapped; -3 makes Reach Treefolk with lands CDA; -8 returns permanents + no max hand size emblem', () => {
      const game = setup()
      const wrenn = walker(game, 'Wrenn and Seven', 'wrenn', 5)
      library(game, 1, ['Grizzly Bears', 'Forest', 'Shock', 'Island']) // top 4: Island, Shock, Forest, Bears
      game.act('wrenn', { index: 0 })
      expect(wrenn.numberCounter).toBe(6)
      expect(game.activate('wrenn', { index: 0 }).ok).toBe(false)
      expect(game.zone(1, 'handCards')).toHaveLength(2)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(2)

      // 0 puts any number of lands from hand onto battlefield tapped.
      const g0 = setup()
      const w0 = walker(g0, 'Wrenn and Seven', 'wrenn', 5)
      g0.put(1, 'Forest', 'f1', 'handCards')
      g0.put(1, 'Island', 'i1', 'handCards')
      g0.put(1, 'Grizzly Bears', 'b1', 'handCards')
      g0.act('wrenn', { index: 1 }, [['f1', 'i1']])
      expect(w0.numberCounter).toBe(5)
      expect(g0.find('f1').rotation).toBe(90)
      expect(g0.find('i1').rotation).toBe(90)
      expect(g0.zone(1, 'handCards')).toContain('b1')

      // -3 makes Reach Treefolk with P/T equal to lands you control; refused below 3 loyalty.
      const g3 = setup()
      const w3 = walker(g3, 'Wrenn and Seven', 'wrenn', 3)
      g3.put(1, 'Forest', 'f1')
      g3.put(1, 'Island', 'i1')
      g3.put(1, 'Plains', 'p1')
      g3.act('wrenn', { index: 2 })
      expect(w3.numberCounter).toBe(0)
      const treefolk = g3.tokens(1, 'Treefolk')[0]
      expect(treefolk).toBeTruthy()
      expect(g3.view(treefolk)).toMatchObject({ power: 3, toughness: 3 })
      expect(g3.view(treefolk).keywords).toContain('Reach')
      g3.put(1, 'Mountain', 'm1')
      expect(g3.view(treefolk)).toMatchObject({ power: 4, toughness: 4 })
      const low = setup()
      walker(low, 'Wrenn and Seven', 'wrenn', 2)
      expect(low.activate('wrenn', { index: 2 }).ok).toBe(false)

      // -8 returns all permanent cards from graveyard to hand (not Shock) + no max hand size emblem.
      const g8 = setup()
      const w8 = walker(g8, 'Wrenn and Seven', 'wrenn', 8)
      g8.put(1, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      g8.put(1, 'Forest', 'gy-land', 'graveyardCards')
      g8.put(1, 'Shock', 'gy-shock', 'graveyardCards')
      g8.act('wrenn', { index: 3 })
      expect(w8.numberCounter).toBe(0)
      expect(g8.zone(1, 'handCards')).toEqual(expect.arrayContaining(['gy-bear', 'gy-land']))
      expect(g8.zone(1, 'graveyardCards')).toContain('gy-shock')
      expect(hasNoMaximumHandSize(g8.seats, 1, g8.state)).toBe(true)
    })
  })

  describe('K1C Vraska, Swarm\'s Eminence', () => {
    it('grows deathtouch creatures dealing damage to player/planeswalker; -2 makes deathtouch Assassin that destroys planeswalkers it damages', () => {
      const game = setup()
      const vraska = walker(game, 'Vraska, Swarm\'s Eminence', 'vraska', 5)
      game.act('vraska', { index: 0 })
      expect(vraska.numberCounter).toBe(3)
      expect(game.activate('vraska', { index: 0 }).ok).toBe(false)
      const assassin = game.tokens(1, 'Assassin')[0]
      expect(assassin).toBeTruthy()
      expect(game.view(assassin).keywords).toContain('Deathtouch')

      // Assassin attacks opponent's planeswalker -> deals 1 damage -> destroys Jace AND gets a +1/+1 counter from Vraska!
      walker(game, 'Jace Beleren', 'opp-jace', 3, 2)
      ready(game, assassin.id)
      attackPlaneswalkerAs(game, 1, assassin.id, 'opp-jace')
      game.dealCombatDamage('combatDamage')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('opp-jace')
      expect(assassin.plusOneCounters).toBe(1)

      // Refuses -2 below 2 loyalty.
      const low = setup()
      walker(low, 'Vraska, Swarm\'s Eminence', 'vraska', 1)
      expect(low.activate('vraska', { index: 0 }).ok).toBe(false)
    })
  })

  describe('K1C Garruk, Cursed Huntsman', () => {
    it('0 makes two 2/2 Wolves that add loyalty to each Garruk on death; -3 destroys creature + draws; -6 emblem gives +3/+3 and trample', () => {
      const game = setup()
      const garruk = walker(game, 'Garruk, Cursed Huntsman', 'garruk', 5)
      const garruk2 = walker(game, 'Garruk Wildspeaker', 'g2', 3)
      game.act('garruk', { index: 0 })
      expect(garruk.numberCounter).toBe(5)
      expect(game.activate('garruk', { index: 0 }).ok).toBe(false)
      const wolves = game.tokens(1, 'Wolf')
      expect(wolves).toHaveLength(2)

      // Exercise Wolf token's dies trigger: adds 1 loyalty counter to EACH Garruk you control!
      game.kill(wolves[0].id)
      game.drain()
      expect(garruk.numberCounter).toBe(6)
      expect(garruk2.numberCounter).toBe(4)

      // -3 destroys target creature and draws a card; refused below 3 loyalty.
      const g3 = setup()
      const gk3 = walker(g3, 'Garruk, Cursed Huntsman', 'garruk', 3)
      g3.put(2, 'Grizzly Bears', 'bears')
      library(g3, 1, ['Forest'])
      g3.act('garruk', { index: 1, targetCardId: 'bears' })
      expect(gk3.numberCounter).toBe(0)
      expect(g3.zone(2, 'graveyardCards')).toContain('bears')
      expect(g3.zone(1, 'handCards')).toHaveLength(1)
      const low = setup()
      walker(low, 'Garruk, Cursed Huntsman', 'garruk', 2)
      expect(low.activate('garruk', { index: 1, targetCardId: 'bears' }).ok).toBe(false)

      // -6 emblem gives creatures you control +3/+3 and trample permanently.
      const g6 = setup()
      const gk6 = walker(g6, 'Garruk, Cursed Huntsman', 'garruk', 6)
      g6.put(1, 'Grizzly Bears', 'my-bear')
      g6.act('garruk', { index: 2 })
      expect(gk6.numberCounter).toBe(0)
      expect(g6.view(g6.find('my-bear'))).toMatchObject({ power: 5, toughness: 5 })
      expect(g6.view(g6.find('my-bear')).keywords).toContain('Trample')
    })
  })

  describe('K1C Jace, Cunning Castaway', () => {
    it('+1 loots on combat damage; -2 makes 2/2 Illusion sacrificed when targeted by a spell; -5 makes two nonlegendary Jace copies', () => {
      const game = setup()
      const jace = walker(game, 'Jace, Cunning Castaway', 'jace', 3)
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Hill Giant', 'b2')
      ready(game, 'b1')
      ready(game, 'b2')
      library(game, 1, ['Island', 'Forest'])
      game.act('jace', { index: 0 })
      expect(jace.numberCounter).toBe(4)
      expect(game.activate('jace', { index: 0 }).ok).toBe(false)
      // Two creatures deal combat damage together -> "one or more" triggers ONCE (draw 1, discard 1)!
      game.attack('b1', 'b2')
      game.dealCombatDamage('combatDamage')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toHaveLength(1)
      expect(game.zone(1, 'handCards')).toHaveLength(0)

      // -2 creates 2/2 Illusion that sacrifices itself when targeted by a spell; refused below 2 loyalty.
      const g2 = setup()
      const j2 = walker(g2, 'Jace, Cunning Castaway', 'jace', 2)
      g2.act('jace', { index: 1 })
      expect(j2.numberCounter).toBe(0)
      const illusion = g2.tokens(1, 'Illusion')[0]
      expect(illusion).toBeTruthy()
      expect(g2.view(illusion)).toMatchObject({ power: 2, toughness: 2 })
      // Cast Shock targeting Illusion -> Illusion's trigger sacrifices it before Shock resolves!
      g2.run('Shock', { targetCardId: illusion.id })
      expect(g2.tokens(1, 'Illusion')).toHaveLength(0)
      const low = setup()
      walker(low, 'Jace, Cunning Castaway', 'jace', 1)
      expect(low.activate('jace', { index: 1 }).ok).toBe(false)

      // -5 creates two nonlegendary token copies of Jace (both stay on battlefield despite legend rule!).
      const g5 = setup()
      const j5 = walker(g5, 'Jace, Cunning Castaway', 'jace', 5)
      g5.act('jace', { index: 2 })
      expect(j5.numberCounter).toBe(0)
      const copies = g5.tokens(1, 'Jace, Cunning Castaway')
      expect(copies).toHaveLength(2)
      expect(copies.every((c: any) => !String(g5.view(c).typeLine).includes('Legendary'))).toBe(true)
    })
  })

  describe('K1C Nahiri, the Lithomancer', () => {
    it('+2 makes Kor Soldier and may attach Equipment; -2 puts Equipment from hand/gy; -10 makes Stoneforged Blade (+5/+5, double strike, indestructible, Equip {0})', () => {
      const game = setup()
      const nahiri = walker(game, 'Nahiri, the Lithomancer', 'nahiri', 3)
      game.put(1, 'Short Sword', 'sword')
      game.act('nahiri', { index: 0 }, [['sword']])
      expect(nahiri.numberCounter).toBe(5)
      expect(game.activate('nahiri', { index: 0 }).ok).toBe(false)
      const kor = game.tokens(1, 'Kor Soldier')[0]
      expect(kor).toBeTruthy()
      expect(game.find('sword').attachedToCardId).toBe(kor.id)
      expect(game.view(kor)).toMatchObject({ power: 2, toughness: 2 })

      // -2 puts an Equipment card from graveyard onto battlefield; refused below 2 loyalty.
      const g2 = setup()
      const n2 = walker(g2, 'Nahiri, the Lithomancer', 'nahiri', 2)
      g2.put(1, 'Short Sword', 'gy-sword', 'graveyardCards')
      g2.act('nahiri', { index: 1 }, ['gy-sword'])
      expect(n2.numberCounter).toBe(0)
      expect(g2.find('gy-sword')).toBeTruthy()
      const low = setup()
      walker(low, 'Nahiri, the Lithomancer', 'nahiri', 1)
      expect(low.activate('nahiri', { index: 1 }).ok).toBe(false)

      // -10 creates Stoneforged Blade (indestructible, +5/+5, double strike, Equip {0}) and exercises Equip {0}!
      const g10 = setup()
      const n10 = walker(g10, 'Nahiri, the Lithomancer', 'nahiri', 10)
      g10.put(1, 'Grizzly Bears', 'bears')
      g10.act('nahiri', { index: 2 })
      expect(n10.numberCounter).toBe(0)
      const blade = g10.tokens(1, 'Stoneforged Blade')[0]
      expect(blade).toBeTruthy()
      expect(g10.view(blade).keywords).toContain('Indestructible')
      // Clear all mana to prove Equip {0} costs zero mana!
      for (const k of Object.keys(g10.seats[0].manaCounters)) g10.seats[0].manaCounters[k] = 0
      const eq: any = activateKeywordAbility(g10.seats, g10.state, 1, blade.id, 'equip', 'bears')
      expect(eq.ok, eq.error).toBe(true)
      g10.drain()
      expect(g10.view(g10.find('bears'))).toMatchObject({ power: 7, toughness: 7 })
      expect(g10.view(g10.find('bears')).keywords).toContain('Double Strike')
    })
  })

  describe('K1C Ajani, Strength of the Pride & Ajani Resolute', () => {
    it('Ajani, Strength of the Pride: +1 gains life per creature+pw; -2 makes Pridemate (grows on lifegain); 0 exiles only at starting+15 life', () => {
      const game = setup()
      const ajani = walker(game, 'Ajani, Strength of the Pride', 'ajani', 5)
      game.put(1, 'Grizzly Bears', 'b1')
      walker(game, 'Jace Beleren', 'j1', 3)
      // 1 creature + 2 planeswalkers = +3 life.
      game.act('ajani', { index: 0 })
      expect(ajani.numberCounter).toBe(6)
      expect(game.activate('ajani', { index: 0 }).ok).toBe(false)
      expect(game.seats[0].lifeTotal).toBe(23)

      // -2 creates Ajani's Pridemate; gaining life puts a +1/+1 counter on Pridemate; refused below 2 loyalty.
      const g2 = setup()
      const a2 = walker(g2, 'Ajani, Strength of the Pride', 'ajani', 2)
      g2.act('ajani', { index: 1 })
      expect(a2.numberCounter).toBe(0)
      const pridemate = g2.tokens(1, "Ajani's Pridemate")[0]
      expect(pridemate).toBeTruthy()
      walker(g2, 'Ajani Resolute', 'lifegainer', 2)
      g2.act('lifegainer', { index: 0 })
      expect(pridemate.plusOneCounters).toBe(1)
      expect(g2.view(pridemate)).toMatchObject({ power: 3, toughness: 3 })
      const low = setup()
      walker(low, 'Ajani, Strength of the Pride', 'ajani', 1)
      expect(low.activate('ajani', { index: 1 }).ok).toBe(false)

      // 0 does nothing below starting+15, exiles Ajani + opponent artifacts/creatures at starting+15.
      const g0 = setup()
      walker(g0, 'Ajani, Strength of the Pride', 'ajani', 5)
      g0.put(2, 'Grizzly Bears', 'opp-bear')
      g0.put(2, 'Sol Ring', 'opp-ring')
      g0.put(2, 'Plains', 'opp-land')
      g0.seats[0].startingLifeTotal = 20
      g0.seats[0].lifeTotal = 34
      g0.act('ajani', { index: 2 })
      expect(g0.find('ajani')).toBeTruthy()
      expect(g0.find('opp-bear')).toBeTruthy()

      const g0Hit = setup()
      walker(g0Hit, 'Ajani, Strength of the Pride', 'ajani', 5)
      g0Hit.put(2, 'Grizzly Bears', 'opp-bear')
      g0Hit.put(2, 'Sol Ring', 'opp-ring')
      g0Hit.put(2, 'Plains', 'opp-land')
      g0Hit.seats[0].startingLifeTotal = 20
      g0Hit.seats[0].lifeTotal = 35
      g0Hit.act('ajani', { index: 2 })
      expect(g0Hit.zone(1, 'exileCards')).toContain('ajani')
      expect(g0Hit.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['opp-bear', 'opp-ring']))
      expect(g0Hit.find('opp-land')).toBeTruthy()
    })

    it('Ajani Resolute: gains loyalty on lifegain; 0 gains 1 life (+1 loyalty); -4 makes Pridemate; -10 emblem +2/+2', () => {
      const game = setup()
      const ajani = walker(game, 'Ajani Resolute', 'ajani', 2)
      game.act('ajani', { index: 0 })
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(ajani.numberCounter).toBe(3)
      expect(game.activate('ajani', { index: 0 }).ok).toBe(false)

      // -4 creates Ajani's Pridemate; refused below 4 loyalty.
      const g4 = setup()
      const a4 = walker(g4, 'Ajani Resolute', 'ajani', 4)
      g4.act('ajani', { index: 1 })
      expect(a4.numberCounter).toBe(0)
      expect(g4.tokens(1, "Ajani's Pridemate")).toHaveLength(1)
      const low = setup()
      walker(low, 'Ajani Resolute', 'ajani', 3)
      expect(low.activate('ajani', { index: 1 }).ok).toBe(false)

      // -10 emblem gives creatures you control +2/+2.
      const g10 = setup()
      const a10 = walker(g10, 'Ajani Resolute', 'ajani', 10)
      g10.put(1, 'Grizzly Bears', 'bears')
      g10.act('ajani', { index: 2 })
      expect(a10.numberCounter).toBe(0)
      expect(g10.view(g10.find('bears'))).toMatchObject({ power: 4, toughness: 4 })
    })
  })

  describe('K1C Dáin Ironfoot, Doomed Artisan, The Raven Man', () => {
    it('Dáin Ironfoot creates Axe and reflexively attaches it to target creature, and gives equipped attackers double strike', () => {
      const game = setup()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Dáin Ironfoot', {}, {}, ['bears'])
      const dain = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Dáin Ironfoot')
      const axe = game.tokens(1, 'Axe')[0]
      expect(axe).toBeTruthy()
      expect(axe.attachedToCardId).toBe('bears')
      // Exercise Axe's static (+1/+0): Bears is 3/2.
      expect(game.view(game.find('bears'))).toMatchObject({ power: 3, toughness: 2 })
      // Attack with Dáin and equipped Bears -> Bears gains double strike, unequipped Dáin does not.
      ready(game, dain.id)
      ready(game, 'bears')
      game.attack(dain.id, 'bears')
      game.drain()
      expect(game.view(game.find('bears')).keywords).toContain('Double Strike')
      expect(game.view(dain).keywords).not.toContain('Double Strike')
    })

    it('Doomed Artisan creates Sculpture tokens with P/T equal to Sculptures you control and stops Sculptures from attacking or blocking', () => {
      const game = setup()
      game.put(1, 'Doomed Artisan', 'artisan')
      library(game, 1, ['Plains', 'Plains', 'Plains'])
      library(game, 2, ['Mountain', 'Mountain', 'Mountain'])
      // First end step -> 1 Sculpture (1/1).
      toTurnStep(game, 1, 'endStep')
      game.drain()
      expect(game.tokens(1, 'Sculpture')).toHaveLength(1)
      expect(game.view(game.tokens(1, 'Sculpture')[0])).toMatchObject({ power: 1, toughness: 1 })
      // Second end step -> 2 Sculptures (both 2/2!).
      toTurnStep(game, 2, 'precombatMain', true)
      toTurnStep(game, 1, 'endStep', true)
      game.drain()
      const sculptures = game.tokens(1, 'Sculpture')
      expect(sculptures).toHaveLength(2)
      expect(game.view(sculptures[0])).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(sculptures[1])).toMatchObject({ power: 2, toughness: 2 })
      // Sculptures can't attack or block while Doomed Artisan is on the battlefield.
      toTurnStep(game, 2, 'precombatMain', true)
      toTurnStep(game, 1, 'declareAttackers', true)
      expect((declareAttacker(game.seats, game.state, 1, sculptures[0].id, 2) as any).ok).toBe(false)
      expect(game.view(sculptures[0]).keywords).toContain("Can't block")
    })

    it('The Raven Man forces opponents to discard (sorcery only) and makes a flying Bird that can\'t block at end step only if a card was discarded', () => {
      const game = setup()
      game.put(1, 'The Raven Man', 'raven')
      ready(game, 'raven')
      library(game, 1, ['Swamp', 'Swamp'])
      library(game, 2, ['Mountain', 'Mountain'])
      // End step with no discard -> no Bird token.
      toTurnStep(game, 1, 'endStep')
      game.drain()
      expect(game.tokens(1, 'Bird')).toHaveLength(0)

      // Next turn: activate {3}{B}, {T} -> opponent discards -> end step creates 1/1 flying Bird that can't block!
      toTurnStep(game, 2, 'precombatMain', true)
      // Sorcery speed check: cannot activate on opponent's turn!
      expect(game.activate('raven').ok).toBe(false)
      toTurnStep(game, 1, 'precombatMain', true)
      game.put(2, 'Mountain', 'opp-card', 'handCards')
      game.act('raven')
      toTurnStep(game, 1, 'endStep')
      game.drain()
      const birds = game.tokens(1, 'Bird')
      expect(birds).toHaveLength(1)
      expect(game.view(birds[0]).keywords).toEqual(expect.arrayContaining(['Flying', "Can't block"]))
    })
  })

  describe('K1C Rite of Belzenlok & Wake the Dragon', () => {
    it('Rite of Belzenlok creates Clerics on I/II and a 6/6 Demon on III whose upkeep trigger sacrifices a creature or deals 6 damage', () => {
      const game = setup()
      library(game, 1, ['Swamp', 'Swamp', 'Swamp', 'Swamp'])
      library(game, 2, ['Mountain', 'Mountain', 'Mountain', 'Mountain'])
      // Cast Rite of Belzenlok -> Chapter I creates two 0/1 Clerics.
      game.run('Rite of Belzenlok')
      expect(game.tokens(1, 'Cleric')).toHaveLength(2)

      // Next turn precombatMain -> Chapter II creates 2 more Clerics (4 total).
      toTurnStep(game, 2, 'precombatMain', true)
      toTurnStep(game, 1, 'precombatMain', true)
      game.drain()
      expect(game.tokens(1, 'Cleric')).toHaveLength(4)

      // Third turn precombatMain -> Chapter III creates 6/6 Demon (flying, trample).
      toTurnStep(game, 2, 'precombatMain', true)
      toTurnStep(game, 1, 'precombatMain', true)
      game.drain()
      const demon = game.tokens(1, 'Demon')[0]
      expect(demon).toBeTruthy()
      expect(game.view(demon)).toMatchObject({ power: 6, toughness: 6 })
      expect(game.view(demon).keywords).toEqual(expect.arrayContaining(['Flying', 'Trample']))

      // Demon upkeep with another creature: sacrifices a Cleric, takes 0 damage.
      toTurnStep(game, 2, 'precombatMain', true)
      toTurnStep(game, 1, 'upkeep', true)
      const clericId = game.tokens(1, 'Cleric')[0].id
      game.drain([[clericId]])
      expect(game.tokens(1, 'Cleric')).toHaveLength(3)
      expect(game.seats[0].lifeTotal).toBe(20)

      // Demon upkeep with NO other creature: deals 6 damage to its controller!
      for (const c of game.tokens(1, 'Cleric')) game.kill(c.id)
      game.drain()
      toTurnStep(game, 2, 'precombatMain', true)
      toTurnStep(game, 1, 'upkeep', true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(14)
    })

    it('Wake the Dragon creates a 6/6 flying/menace Dragon that steals target artifact of damaged player, and supports Flashback {6}{B}{R}', () => {
      const game = setup()
      game.put(2, 'Sol Ring', 'opp-ring')
      game.run('Wake the Dragon')
      expect(game.zone(1, 'graveyardCards')).toContain('Wake the Dragon-spell')
      const dragon = game.tokens(1, 'Dragon')[0]
      expect(dragon).toBeTruthy()
      expect(game.view(dragon)).toMatchObject({ power: 6, toughness: 6 })
      expect(game.view(dragon).keywords).toEqual(expect.arrayContaining(['Flying', 'Menace']))

      // Dragon deals combat damage to opponent -> gains control of opponent's Sol Ring!
      ready(game, dragon.id)
      game.attack(dragon.id)
      game.dealCombatDamage('combatDamage')
      game.drain(['opp-ring'])
      expect(game.seatOf('opp-ring')).toBe(1)

      // Flashback {6}{B}{R} from graveyard creates a second Dragon and exiles Wake the Dragon!
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      game.mana()
      const gyCard = game.seats[0].graveyardCards.find((c: any) => c.name === 'Wake the Dragon')
      const fb: any = castSpell(game.seats, game.state, 1, gyCard.id, getCardSpellDefinition(gyCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' })
      expect(fb.ok, fb.error).toBe(true)
      game.drain()
      expect(game.tokens(1, 'Dragon')).toHaveLength(2)
      expect(game.zone(1, 'exileCards')).toContain(gyCard.id)
    })
  })
})
