// Consolidated test suite (4 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateKeywordAbility } from '../server/rules-engine.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { activatePlayers, addSeat, drainStack as drain } from './support/table-helpers'
import { toEndStep } from './support/combat-table'
import { table } from './support/c3-table'
import { advance, finishBlocks, pass } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("b20d-dungeons", () => {
  // B20D: Dungeon Crawler, Varis, Sefris, Loot Dispute, Acererak (completing a dungeon; the initiative; a completed dungeon's name).
  const NAMES = ['Hama Pashar, Ruin Seeker', 'Eccentric Apprentice', 'White Plume Adventurer', 'Dungeon Crawler', 'Varis, Silverymoon Ranger', 'Sefris of the Hidden Ways', 'Loot Dispute', 'Acererak the Archlich',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Opt', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)
  const DUNGEON_TEXT: Record<string, string> = {
    'Lost Mine of Phandelver': 'Cave Entrance — Scry 1. (Leads to: Goblin Lair, Mine Tunnels)\nGoblin Lair — Create a 1/1 red Goblin creature token. (Leads to: Storeroom, Dark Pool)\nMine Tunnels — Create a Treasure token. (Leads to: Dark Pool, Fungi Cavern)\nStoreroom — Put a +1/+1 counter on target creature. (Leads to: Temple of Dumathoin)\nDark Pool — Each opponent loses 1 life and you gain 1 life. (Leads to: Temple of Dumathoin)\nFungi Cavern — Target creature gets -4/-0 until your next turn. (Leads to: Temple of Dumathoin)\nTemple of Dumathoin — Draw a card.',
    'Tomb of Annihilation': 'Trapped Entry — Each player loses 1 life. (Leads to: Veils of Fear, Oubliette)\nVeils of Fear — Each player loses 2 life unless they discard a card. (Leads to: Sandfall Cell)\nSandfall Cell — Each player loses 2 life unless they sacrifice a creature, artifact, or land of their choice. (Leads to: Cradle of the Death God)\nOubliette — Discard a card and sacrifice a creature, an artifact, and a land. (Leads to: Cradle of the Death God)\nCradle of the Death God — Create The Atropal, a legendary 4/4 black God Horror creature token with deathtouch.',
  }
  // A dungeon on seat 1's battlefield; `last`: in the room before its last room (Lost Mine: Storeroom, then Temple of Dumathoin —
  // "Draw a card."; Tomb: already in its last room, Cradle of the Death God, so venturing completes it).
  const dungeon = (game: any, last?: boolean, name = 'Lost Mine of Phandelver') => {
    const card = { id: 'dungeon', name, type_line: 'Dungeon', oracle_text: DUNGEON_TEXT[name], mana_cost: '', cmc: 0, colors: [], keywords: [],
      card_faces: [], tokens: [], ownerSeatId: 1, rotation: 0, x: 0, y: 0,
      ...(last ? { dungeonRoom: name === 'Lost Mine of Phandelver' ? 3 : 4 } : {}) }
    game.seats[0].battlefieldCards.push(card)
    return card
  }

  describe('B20D Varis, Silverymoon Ranger', () => {
    it('costs {1}{G}{G}; reach and ward {1}; a creature spell ventures once each turn; completing the dungeon makes a Wolf after the last room', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Varis, Silverymoon Ranger')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(3)
      game.drain()
      const varis = game.find('Varis, Silverymoon Ranger-spell')
      expect(game.view(varis).keywords).toEqual(expect.arrayContaining(['Reach', 'Ward']))
      dungeon(game, true)
      game.run('Grizzly Bears')
      expect(game.find('dungeon').dungeonRoom).toBe(6)
      // The last room's ability (draw a card) resolved before the dungeon was completed.
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      const wolves = game.tokens(1, 'Wolf')
      expect(wolves).toHaveLength(1)
      expect(game.view(wolves[0])).toMatchObject({ power: 2, toughness: 2 })
      // Only once each turn: a second creature spell doesn't venture; a noncreature spell never does.
      game.run('Hill Giant')
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      expect(game.tokens(1, 'Wolf')).toHaveLength(1)
    })
    it("a noncreature spell doesn't venture; an opponent's completed dungeon makes no Wolf", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Varis, Silverymoon Ranger', 'varis')
      dungeon(game, true)
      game.run('Opt')
      expect(game.find('dungeon').dungeonRoom).toBe(3)
      game.trigger([{ type: 'dungeon-completed', seatId: 2 }])
      game.drain()
      expect(game.tokens(1, 'Wolf')).toHaveLength(0)
    })
  })

  describe('B20D Dungeon Crawler', () => {
    it('costs {B}, enters tapped; completing a dungeon, you may return it from your graveyard to your hand', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Dungeon Crawler')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(1)
      game.drain()
      expect(game.find('Dungeon Crawler-spell').rotation).toBe(90)
      const yard = familyTable(cards) as any
      yard.put(1, 'Dungeon Crawler', 'crawler', 'graveyardCards')
      yard.put(1, 'Varis, Silverymoon Ranger', 'varis')
      dungeon(yard, true)
      yard.run('Grizzly Bears', {}, {}, ['yes'])
      expect(yard.zone(1, 'handCards')).toContain('crawler')
      const declined = familyTable(cards) as any
      declined.put(1, 'Dungeon Crawler', 'crawler', 'graveyardCards')
      declined.put(1, 'Varis, Silverymoon Ranger', 'varis')
      dungeon(declined, true)
      declined.run('Grizzly Bears', {}, {}, ['no'])
      expect(declined.zone(1, 'graveyardCards')).toContain('crawler')
    })
  })

  describe('B20D Sefris of the Hidden Ways', () => {
    it('costs {W}{U}{B}; creature cards put into your graveyard venture once each turn; Create Undead returns a creature card', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Sefris of the Hidden Ways')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(3)
      game.drain()
      dungeon(game, true)
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      game.kill('giant')
      game.drain(['giant'])
      expect(game.find('dungeon').dungeonRoom).toBe(6)
      // The completed dungeon returns the giant (the only creature card in your graveyard).
      expect(game.find('giant')).toBeTruthy()
      // Once each turn: another creature card dying doesn't venture again.
      const hand = game.zone(1, 'handCards').length
      game.kill('bears')
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(hand)
      expect(game.find('dungeon').dungeonRoom).toBe(6)
      // A noncreature card doesn't count.
      const other = familyTable(cards) as any
      other.put(1, 'Sefris of the Hidden Ways', 'sefris')
      dungeon(other, true)
      other.put(1, 'Sol Ring', 'ring')
      other.kill('ring')
      other.drain()
      expect(other.find('dungeon').dungeonRoom).toBe(3)
    })
  })

  describe('B20D Loot Dispute', () => {
    it('costs {3}{R}; entering, you take the initiative and create a Treasure', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Loot Dispute')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(4)
      game.resolve()
      game.resolve()
      expect(game.state.initiativeSeatId).toBe(1)
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
    })
    it('attacking the player who has the initiative makes a Treasure; not when you have it; Loud Ruckus makes a 5/5 flying Dragon', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Loot Dispute', 'loot')
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.initiativeSeatId = 2
      game.attack('bears')
      game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
      const mine = familyTable(cards) as any
      mine.put(1, 'Loot Dispute', 'loot')
      mine.put(1, 'Grizzly Bears', 'bears')
      mine.state.initiativeSeatId = 1
      mine.attack('bears')
      mine.drain()
      expect(mine.tokens(1, 'Treasure')).toHaveLength(0)
      const ruckus = familyTable(cards) as any
      ruckus.put(1, 'Loot Dispute', 'loot')
      ruckus.put(1, 'Varis, Silverymoon Ranger', 'varis')
      dungeon(ruckus, true)
      ruckus.run('Grizzly Bears')
      const dragon = ruckus.tokens(1, 'Dragon')
      expect(dragon).toHaveLength(1)
      expect(ruckus.view(dragon[0])).toMatchObject({ power: 5, toughness: 5 })
      expect(ruckus.view(dragon[0]).keywords).toContain('Flying')
    })
  })

  describe('B20D Acererak the Archlich', () => {
    it('costs {2}{B}; entering returns it to hand and ventures, unless you completed Tomb of Annihilation', () => {
      const game = familyTable(cards) as any
      dungeon(game)
      const cast = game.cast('Acererak the Archlich')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(3)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('Acererak the Archlich-spell')
      expect(game.find('dungeon').dungeonRoom).toBe(0)
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      const done = familyTable(cards) as any
      done.seats[0].completedDungeonNames = ['Tomb of Annihilation']
      done.enter('Acererak the Archlich', 'acererak')
      done.drain()
      expect(done.find('acererak')).toBeTruthy()
      // Another dungeon completed is not Tomb of Annihilation.
      const other = familyTable(cards) as any
      other.seats[0].completedDungeonNames = ['Lost Mine of Phandelver']
      dungeon(other)
      other.enter('Acererak the Archlich', 'acererak')
      other.drain()
      expect(other.zone(1, 'handCards')).toContain('acererak')
    })
    it('completing a dungeon named Tomb of Annihilation is remembered by name', () => {
      const game = familyTable(cards) as any
      dungeon(game, true, 'Tomb of Annihilation')
      game.put(1, 'Varis, Silverymoon Ranger', 'varis')
      game.run('Grizzly Bears')
      expect(game.seats[0].completedDungeonNames).toEqual(['Tomb of Annihilation'])
      // Varis' Wolf: completing it this way is "whenever you complete a dungeon" too.
      expect(game.tokens(1, 'Wolf')).toHaveLength(1)
      game.enter('Acererak the Archlich', 'acererak')
      game.drain()
      expect(game.find('acererak')).toBeTruthy()
    })
    it('attacking: the opponent sacrifices a creature, or you create a 2/2 Zombie', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Acererak the Archlich', 'acererak')
      game.put(2, 'Grizzly Bears', 'bears')
      game.attack('acererak')
      game.drain(['sacrifice'])
      expect(game.zone(2, 'graveyardCards')).toEqual(['bears'])
      expect(game.tokens(1, 'Zombie')).toHaveLength(0)
      const declined = familyTable(cards) as any
      declined.put(1, 'Acererak the Archlich', 'acererak')
      declined.put(2, 'Grizzly Bears', 'bears')
      declined.attack('acererak')
      declined.drain(['decline'])
      expect(declined.find('bears')).toBeTruthy()
      expect(declined.tokens(1, 'Zombie')).toHaveLength(1)
      const none = familyTable(cards) as any
      none.put(1, 'Acererak the Archlich', 'acererak')
      none.attack('acererak')
      none.drain()
      const zombie = none.tokens(1, 'Zombie')
      expect(zombie).toHaveLength(1)
      expect(none.view(zombie[0])).toMatchObject({ power: 2, toughness: 2 })
    })
  })

  describe('B20K Eccentric Apprentice', () => {
    it('costs {2}{U}; flying; entering, ventures into the dungeon', () => {
      const game = familyTable(cards) as any
      dungeon(game)
      const cast = game.cast('Eccentric Apprentice')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(3)
      game.drain()
      expect(game.find('dungeon').dungeonRoom).toBe(0)
      expect(game.view(game.find('Eccentric Apprentice-spell')).keywords).toContain('Flying')
    })
    it('beginning of combat, once you completed a dungeon: up to one target creature becomes a 1/1 flying Bird until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Eccentric Apprentice', 'apprentice')
      game.put(2, 'Hill Giant', 'giant')
      game.state.completedDungeonSeatIds = [1]
      game.step('precombatMain')
      game.drain([['giant']])
      const giant = game.view(game.find('giant'))
      expect(giant).toMatchObject({ power: 1, toughness: 1 })
      expect(giant.keywords).toContain('Flying')
      expect(giant.typeLine).toMatch(/Bird/)
      expect(giant.typeLine).not.toMatch(/Giant/)
      const none = familyTable(cards) as any
      none.put(1, 'Eccentric Apprentice', 'apprentice')
      none.put(2, 'Hill Giant', 'giant')
      none.step('precombatMain')
      expect(none.state.stack).toHaveLength(0)
      expect(none.view(none.find('giant'))).toMatchObject({ power: 3, toughness: 3 })
    })
  })

  describe('B20K White Plume Adventurer', () => {
    it("costs {2}{W}; you take the initiative; each opponent's upkeep untaps one creature you control, all once you completed a dungeon", () => {
      const game = familyTable(cards) as any
      const cast = game.cast('White Plume Adventurer')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(3)
      game.resolve()
      game.resolve()
      expect(game.state.initiativeSeatId).toBe(1)
      const one = familyTable(cards) as any
      one.put(1, 'White Plume Adventurer', 'plume')
      const bears = one.put(1, 'Grizzly Bears', 'bears')
      const giant = one.put(1, 'Hill Giant', 'giant')
      bears.rotation = 90; giant.rotation = 90
      one.step('untap', 2)
      one.drain([['giant']])
      expect(one.find('giant').rotation).toBe(0)
      expect(one.find('bears').rotation).toBe(90)
      const all = familyTable(cards) as any
      all.state.completedDungeonSeatIds = [1]
      all.put(1, 'White Plume Adventurer', 'plume')
      all.put(1, 'Grizzly Bears', 'bears').rotation = 90
      all.put(1, 'Hill Giant', 'giant').rotation = 90
      all.step('untap', 2)
      all.drain()
      expect([all.find('bears').rotation, all.find('giant').rotation]).toEqual([0, 0])
      // Not on your own upkeep.
      const mine = familyTable(cards) as any
      mine.put(1, 'White Plume Adventurer', 'plume')
      mine.step('untap', 1)
      expect(mine.state.stack.filter((item: any) => item.sourceCardId === 'plume')).toHaveLength(0)
    })
  })

  describe('B20Q Hama Pashar, Ruin Seeker', () => {
    it("costs {1}{W}{U}; your dungeon's room ability triggers twice; the dungeon is completed once", () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Hama Pashar, Ruin Seeker')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(3)
      game.drain()
      game.put(1, 'Varis, Silverymoon Ranger', 'varis')
      dungeon(game, true)
      game.run('Grizzly Bears')
      // Temple of Dumathoin's draw twice; Varis' Wolf once.
      expect(game.zone(1, 'handCards')).toHaveLength(2)
      expect(game.tokens(1, 'Wolf')).toHaveLength(1)
    })
    it("an opponent's dungeon's room ability triggers once", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hama Pashar, Ruin Seeker', 'hama')
      game.put(1, 'Varis, Silverymoon Ranger', 'varis')
      dungeon(game, true)
      game.run('Grizzly Bears')
      expect(game.zone(1, 'handCards')).toHaveLength(1)
    })
  })
})

describe("b21c-dies-and-granted", () => {
  // B21C: dies triggers with relative targets and granted triggered abilities.
  const NAMES = ['Endless Whispers', 'Terminal Velocity', 'Family\'s Favor', 'Mathas, Fiend Seeker', 'Makeshift Mannequin', 'Lightning Bolt', 'Ashnod\'s Intervention', 'Swords to Plowshares', 'Olivia, Crimson Bride', 'Stromkirk Noble', 'Edgar Markov', 'Candlekeep Sage', 'Illicit Masquerade', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Murder', 'Cloudshift', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B21C Illicit Masquerade', () => {
    it('flash: cast on an opponent\'s turn, it puts an impostor counter on each creature you control (two), none on theirs', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      game.state.activeSeatId = 2
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 3 }
      const cast = game.cast(1, 'Illicit Masquerade', 'masq')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.colorless).toBe(0)
      drain(game)
      expect(game.onBattlefield(1, 'bears').impostorCounters).toBe(1)
      expect(game.onBattlefield(1, 'giant').impostorCounters).toBe(1)
      expect(game.onBattlefield(2, 'angel').impostorCounters ?? 0).toBe(0)
    })
    it('a creature with an impostor counter dies: it is exiled and another creature card returns from your graveyard', () => {
      const game = table(cards)
      game.put(1, 'Illicit Masquerade', 'masq')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.impostorCounters = 1
      game.put(1, 'Serra Angel', 'angel-gy', 'graveyardCards')
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      // The trigger's target: up to one other creature card (not the Bears that died).
      const choice = game.state.pendingKeywordChoice
      expect(choice).toBeTruthy()
      const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.value ?? option.id)
      expect(options).toContain('angel-gy')
      expect(options).not.toContain('bears')
      drain(game, ['angel-gy'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['bears'])
      expect(game.onBattlefield(1, 'angel-gy')).toBeTruthy()
    })
    it('no trigger for a creature without an impostor counter, or one that was flickered (a new object without it)', () => {
      const game = table(cards)
      game.put(1, 'Illicit Masquerade', 'masq')
      game.put(1, 'Grizzly Bears', 'bears')
      const giant = game.put(1, 'Hill Giant', 'giant')
      giant.impostorCounters = 1
      game.put(1, 'Serra Angel', 'angel-gy', 'graveyardCards')
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('bears')
      expect(game.cast(1, 'Cloudshift', 'shift', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'giant').impostorCounters ?? 0).toBe(0)
      expect(game.cast(2, 'Murder', 'murder-2', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].exileCards).toHaveLength(0)
      expect(game.onBattlefield(1, 'angel-gy')).toBeUndefined()
    })
  })

  describe('B21C Candlekeep Sage', () => {
    it('your commander creature draws a card as it enters and as it leaves; another creature or their commander does not', () => {
      const game = table(cards)
      const pool = () => Object.values(game.seats[0].manaCounters).reduce((sum: number, amount: any) => sum + amount, 0)
      for (let index = 0; index < 6; index += 1) game.put(1, 'Island', `more-${index}`, 'mainDeck')
      const cast = game.cast(1, 'Candlekeep Sage', 'sage')
      expect(cast.ok, cast.error).toBe(true)
      expect(pool()).toBe(51)
      drain(game)
      game.seats[0].commanderIds = ['cmd']
      game.seats[1].commanderIds = ['their-cmd']
      const hand = () => game.seats[0].handCards.length
      const start = hand()
      expect(game.cast(1, 'Hill Giant', 'cmd').ok).toBe(true)
      drain(game)
      expect(hand()).toBe(start + 1)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(hand()).toBe(start + 1)
      // Leaves (dies): it looks back at the granted ability.
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'cmd' }).ok).toBe(true)
      drain(game)
      expect(hand()).toBe(start + 2)
      // Bounced by Cloudshift's flicker: leaves and enters again, two cards.
      expect(game.cast(1, 'Grizzly Bears', 'cmd-2').ok).toBe(true)
      game.seats[0].commanderIds = ['cmd', 'cmd-2']
      drain(game)
      const before = hand()
      expect(game.cast(1, 'Cloudshift', 'shift', { targetCardId: 'cmd-2' }).ok).toBe(true)
      drain(game)
      expect(hand()).toBe(before + 2)
      // The opponent's commander: nothing for anyone.
      const theirs = game.seats[1].handCards.length
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Hill Giant', 'their-cmd').ok).toBe(true)
      drain(game)
      expect(game.seats[1].handCards.length).toBe(theirs)
    })
  })

  describe('B21C Olivia, Crimson Bride', () => {
    it('attacks: a creature card returns tapped and attacking; it is exiled once you control no legendary Vampire', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 1, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Olivia, Crimson Bride', 'olivia')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount: any) => amount === 0)).toBe(true)
      game.drain()
      expect(game.view(game.find('olivia')).keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'their-gy', 'graveyardCards')
      game.attack('olivia')
      const options = (game.state.pendingKeywordChoice?.decision?.options ?? game.state.pendingKeywordChoice?.options ?? []).map((option: any) => option.value ?? option.id)
      expect(options).not.toContain('their-gy')
      game.drain(['gy-giant'])
      const giant = game.find('gy-giant')
      expect(giant?.rotation).toBe(90)
      expect(game.state.attackers.some((entry: any) => entry.cardId === 'gy-giant')).toBe(true)
      // Olivia leaves: no legendary Vampire, so the Giant is exiled.
      game.mana()
      const murder = game.castRaw(2, 'Murder', 'murder', { targetCardId: 'olivia' })
      expect(murder.ok, murder.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('gy-giant')
    })
    it('another legendary Vampire keeps it (a nonlegendary Vampire does not count); without it the creature is exiled', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Olivia, Crimson Bride', 'olivia')
      game.put(1, 'Edgar Markov', 'edgar')
      game.put(1, 'Stromkirk Noble', 'noble')
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      game.attack('olivia')
      game.drain(['gy-giant'])
      game.mana()
      expect(game.castRaw(2, 'Murder', 'murder', { targetCardId: 'olivia' }).ok).toBe(true)
      game.drain()
      expect(game.find('gy-giant')).toBeTruthy()
      game.mana()
      expect(game.castRaw(2, 'Murder', 'murder-2', { targetCardId: 'edgar' }).ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('gy-giant')
      expect(game.find('noble')).toBeTruthy()
    })

  })

  describe('B21C Ashnod\'s Intervention', () => {
    it('{B}: +2/+0 and, when it dies this turn, it returns to its owner\'s hand', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 }
      const cast = game.castRaw(1, 'Ashnod\'s Intervention', 'ashnod', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.black).toBe(0)
      game.drain()
      expect(game.view(game.find('bears')).power).toBe(4)
      game.mana()
      expect(game.castRaw(2, 'Murder', 'murder', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('bears')
    })
    it('exiled from the battlefield: it returns from exile to the hand; a creature flickered after the spell is a new object without it', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Ashnod\'s Intervention', { targetCardId: 'bears' })
      expect(game.castRaw(2, 'Swords to Plowshares', 'swords', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.zone(1, 'exileCards')).not.toContain('bears')
      // Flickered after the spell: the returned Bears no longer has the ability.
      const other: any = familyTable(cards)
      other.put(1, 'Grizzly Bears', 'bears')
      other.run('Ashnod\'s Intervention', { targetCardId: 'bears' })
      other.run('Cloudshift', { targetCardId: 'bears' })
      expect(other.castRaw(2, 'Murder', 'murder', { targetCardId: 'bears' }).ok).toBe(true)
      other.drain()
      expect(other.zone(1, 'graveyardCards')).toContain('bears')
    })
    it('the ability ends with the turn', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Ashnod\'s Intervention', { targetCardId: 'bears' })
      game.state.turnNumber += 1
      expect(game.castRaw(2, 'Murder', 'murder', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
  })

  describe('B21C Makeshift Mannequin', () => {
    it('returns a creature card with a mannequin counter; targeted by a spell, it is sacrificed', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Serra Angel', 'gy-giant', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'their-gy', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 3 }
      expect(game.castRaw(1, 'Makeshift Mannequin', 'no', { targetCardId: 'their-gy' }).ok).toBe(false)
      const cast = game.castRaw(1, 'Makeshift Mannequin', 'mannequin', { targetCardId: 'gy-giant' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.find('gy-giant')?.mannequinCounters).toBe(1)
      game.mana()
      // Lightning Bolt (3 damage) can't kill the 4/4 Angel: the trigger sacrifices it.
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt', { targetCardId: 'gy-giant' }).ok).toBe(true)
      game.drain()
      expect(game.find('gy-giant')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('gy-giant')
    })
    it('without its mannequin counter, it no longer has the ability', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Serra Angel', 'gy-angel', 'graveyardCards')
      game.run('Makeshift Mannequin', { targetCardId: 'gy-angel' })
      game.find('gy-angel').mannequinCounters = 0
      game.mana()
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt', { targetCardId: 'gy-angel' }).ok).toBe(true)
      game.drain()
      expect(game.find('gy-angel')).toBeTruthy()
    })
  })

  describe('B21C Mathas, Fiend Seeker', () => {
    it('{R}{W}{B}; at your end step a bounty counter; when that creature dies, each of its controller\'s opponents draws and gains 2 life', () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      for (const seat of game.seats) for (let index = 0; index < 3; index += 1) game.put(seat.id, 'Island', `lib-${seat.id}-${index}`, 'mainDeck')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 1, red: 1, green: 0, colorless: 0 }
      const cast = game.castRaw(1, 'Mathas, Fiend Seeker', 'mathas')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount: any) => amount === 0)).toBe(true)
      game.drain()
      expect(game.view(game.find('mathas')).keywords).toContain('Menace')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'mine')
      toEndStep(game)
      const options = game.offered()
      expect(options).not.toContain('mine')
      game.drain(['giant'])
      expect(game.find('giant').bountyCounters).toBe(1)
      const hands = game.seats.map((seat: any) => seat.handCards.length)
      game.mana()
      expect(game.castRaw(1, 'Murder', 'murder', { targetCardId: 'giant' }).ok).toBe(true)
      game.drain()
      // The Giant's controller (seat 2) has opponents seat 1 and seat 3.
      expect(game.seats.map((seat: any) => seat.handCards.length)).toEqual([hands[0] + 1, hands[1], hands[2] + 1])
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([22, 20, 22])
    })
    it('a creature whose bounty counter was removed dies without the trigger', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Mathas, Fiend Seeker', 'mathas')
      game.put(2, 'Hill Giant', 'giant')
      toEndStep(game)
      game.drain(['giant'])
      game.find('giant').bountyCounters = 0
      game.mana()
      expect(game.castRaw(1, 'Murder', 'murder', { targetCardId: 'giant' }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('B21C Family\'s Favor', () => {
    it('{2}{G}: whenever you attack, a shield counter on an attacking creature; its combat damage to a player removes it and draws a card', () => {
      const game: any = familyTable(cards)
      for (let index = 0; index < 3; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Family\'s Favor', 'favor')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'home')
      game.attack('bears')
      expect(game.offered()).not.toContain('home')
      game.drain(['bears'])
      expect(game.find('bears').shieldCounters).toBe(1)
      const hand = game.seats[0].handCards.length
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.find('bears').shieldCounters ?? 0).toBe(0)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('no shield counter left (it was used): no card', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Family\'s Favor', 'favor')
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain(['bears'])
      game.find('bears').shieldCounters = 0
      const hand = game.seats[0].handCards.length
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].handCards.length).toBe(hand)
    })
  })

  describe('B21C Terminal Velocity', () => {
    it('{4}{R}{R}: a creature card from your hand enters with haste; when it leaves, damage equal to its mana value to each creature', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Terminal Velocity', 'velocity')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain(['giant'])
      expect(game.view(game.find('giant')).keywords).toContain('Haste')
      game.mana()
      expect(game.castRaw(2, 'Murder', 'murder', { targetCardId: 'giant' }).ok).toBe(true)
      game.drain()
      // Hill Giant's mana value is 4: the 4/4 Angel and the Bears die.
      expect(game.find('angel')).toBeUndefined()
      expect(game.find('bears')).toBeUndefined()
    })
    it('sacrificed at the beginning of your end step (then its leave trigger: 2 damage to each creature); you may put nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'mine', 'handCards')
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Terminal Velocity', {}, {}, ['mine'])
      toEndStep(game)
      game.drain()
      expect(game.find('mine')).toBeUndefined()
      expect(game.find('theirs')).toBeUndefined()
      expect(game.find('angel').damageMarked).toBe(2)
      const none: any = familyTable(cards)
      none.put(1, 'Grizzly Bears', 'mine', 'handCards')
      expect(none.cast('Terminal Velocity').ok).toBe(true)
      none.resolve()
      const decline = none.offered().find((value: string) => value !== 'mine')
      none.drain([decline])
      expect(none.zone(1, 'handCards')).toContain('mine')
    })
  })

  describe('B21C Endless Whispers', () => {
    it('{2}{B}{B}: your creature dies; the target opponent puts it onto the battlefield under their control at the next end step', () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 2 }
      const cast = game.castRaw(1, 'Endless Whispers', 'whispers')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      game.put(1, 'Hill Giant', 'giant')
      game.mana()
      expect(game.castRaw(2, 'Murder', 'murder', { targetCardId: 'giant' }).ok).toBe(true)
      game.resolve()
      expect(game.offered()).toEqual(['2', '3'])
      game.drain(['3'])
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      toEndStep(game)
      game.drain()
      expect(game.seatOf('giant')).toBe(3)
    })
    it('an opponent\'s creature that dies comes back under your control if you are chosen; a card that left the graveyard stays where it is', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Endless Whispers', 'whispers')
      game.put(2, 'Hill Giant', 'their-giant')
      game.mana()
      expect(game.castRaw(1, 'Murder', 'murder', { targetCardId: 'their-giant' }).ok).toBe(true)
      game.drain()
      toEndStep(game)
      game.drain()
      expect(game.seatOf('their-giant')).toBe(1)
      const other: any = familyTable(cards)
      other.put(1, 'Endless Whispers', 'whispers')
      other.put(1, 'Grizzly Bears', 'bears')
      other.mana()
      expect(other.castRaw(2, 'Murder', 'murder', { targetCardId: 'bears' }).ok).toBe(true)
      other.drain()
      const bears = other.seats[0].graveyardCards.findIndex((card: any) => card.id === 'bears')
      other.seats[0].exileCards.push(...other.seats[0].graveyardCards.splice(bears, 1))
      toEndStep(other)
      other.drain()
      expect(other.zone(1, 'exileCards')).toContain('bears')
    })
  })
})

describe("b21d-any-number-of-players", () => {
  // B21D: several or any number of target players.
  const NAMES = ['Priest of Forgotten Gods', 'Decoy Gambit', 'Disorienting Choice', 'Wheel and Deal', 'Turtle Tracks', 'Plains', 'Court of Cunning', 'Officious Interrogation', 'Call the Coppercoats', 'Sontaran General', 'Depthshaker Titan', 'Sol Ring', 'Bonesplitter', 'Cloudshift', 'Endurance', 'Llanowar Elves', 'Havoc Eater', 'Serra Angel', 'Hollow Marauder', 'Scheming Symmetry', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const top = (seat: any) => seat.mainDeck[seat.mainDeck.length - 1]?.id

  describe('B21D Scheming Symmetry', () => {
    it('two target players each search their library for a card, shuffle and put it on top', () => {
      const game = table(cards)
      game.seats[0].mainDeck.unshift({ ...structuredClone(cards.get('Hill Giant')), id: 'my-giant', ownerSeatId: 1 })
      game.seats[1].mainDeck.unshift({ ...structuredClone(cards.get('Grizzly Bears')), id: 'their-bears', ownerSeatId: 2 })
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 }
      // Two different players, exactly.
      expect(game.cast(1, 'Scheming Symmetry', 'sym', { targetSeatIds: [1] }).ok).toBe(false)
      expect(game.cast(1, 'Scheming Symmetry', 'sym-2', { targetSeatIds: [2, 2] }).ok).toBe(false)
      const cast = game.cast(1, 'Scheming Symmetry', 'sym-3', { targetSeatIds: [1, 2] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.black).toBe(0)
      game.resolve()
      // The first player searches (only their own library), then the second.
      expect(game.seats[0].pendingLandcycling?.candidateCardIds).toContain('my-giant')
      expect(game.seats[0].pendingLandcycling?.candidateCardIds).not.toContain('their-bears')
      expect(resolveLandcycling(game.seats[0], 'my-giant', () => 0, false, game.state, game.seats).ok).toBe(true)
      expect(top(game.seats[0])).toBe('my-giant')
      game.resolve()
      expect(game.seats[1].pendingLandcycling?.candidateCardIds).toContain('their-bears')
      expect(resolveLandcycling(game.seats[1], 'their-bears', () => 0, false, game.state, game.seats).ok).toBe(true)
      expect(top(game.seats[1])).toBe('their-bears')
      if (game.state.stack.length) game.resolve()
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['sym-3'])
    })
  })

  describe('B21D Hollow Marauder', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      game.put(2, 'Hill Giant', 'their-giant', 'handCards')
      game.put(3, 'Island', 'their-island', 'handCards')
      for (let index = 0; index < 3; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      return game
    }
    it('costs {1} less for each creature card in your graveyard (two): {4}{B}', () => {
      const game = setup()
      game.put(1, 'Grizzly Bears', 'gy-1', 'graveyardCards')
      game.put(1, 'Hill Giant', 'gy-2', 'graveyardCards')
      game.put(1, 'Island', 'gy-3', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 3 }
      expect(game.castRaw(1, 'Hollow Marauder', 'hm-0').ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Hollow Marauder', 'hm')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.colorless).toBe(0)
    })
    it('two target opponents discard; you draw for the one who discarded a card with mana value less than 4', () => {
      const game = setup()
      game.enter('Hollow Marauder', 'hm')
      expect(game.view(game.onBattlefield(1, 'hm')).keywords).toContain('Flying')
      const hand = game.seats[0].handCards.length
      game.drain([['seat:2', 'seat:3']])
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['their-giant'])
      expect(game.seats[2].graveyardCards.map((card: any) => card.id)).toEqual(['their-island'])
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('with no target, nothing; one target with an empty hand still draws you a card; you are not a legal target', () => {
      const none = setup()
      none.enter('Hollow Marauder', 'hm')
      const hand = none.seats[0].handCards.length
      none.drain([[]])
      expect(none.seats[0].handCards.length).toBe(hand)
      const empty = setup()
      empty.seats[2].handCards = []
      empty.enter('Hollow Marauder', 'hm')
      const options = (empty.state.pendingKeywordChoice?.decision?.options ?? empty.state.pendingKeywordChoice?.options ?? []).map((option: any) => option.value ?? option.id)
      expect(options).not.toContain('seat:1')
      const before = empty.seats[0].handCards.length
      empty.drain([['seat:3']])
      expect(empty.seats[0].handCards.length).toBe(before + 1)
    })
  })

  describe('B21D Havoc Eater', () => {
    it('goads up to one creature of each opponent (two) and gets counters equal to their total power', () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(3, 'Serra Angel', 'angel')
      game.put(1, 'Grizzly Bears', 'mine')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 5 }
      const cast = game.castRaw(1, 'Havoc Eater', 'eater')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
      game.resolve()
      // Not two creatures of one opponent, not your own creature.
      const choice = game.state.pendingKeywordChoice
      expect(choice).toBeTruthy()
      const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.value ?? option.id)
      expect(options).not.toContain('mine')
      game.drain([['giant', 'angel']])
      const eater = game.onBattlefield(1, 'eater')
      expect(eater.plusOneCounters).toBe(3 + 4)
      expect(game.view(eater).keywords).toContain('Flying')
      expect(game.state.continuousEffects.some((effect: any) => effect.targetCardId === 'giant' && effect.operation?.type === 'goad')
        || JSON.stringify(game.onBattlefield(2, 'giant')).includes('goad')).toBe(true)
    })
    it('two creatures of the same opponent are refused; none chosen puts no counters', () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.enter('Havoc Eater', 'eater')
      const choice = game.state.pendingKeywordChoice
      expect(choice).toBeTruthy()
      expect(() => game.answer(choice.chooserSeatId, { values: ['giant', 'bears'], cardIds: ['giant', 'bears'] })).toThrow()
      game.drain([[]])
      expect(game.onBattlefield(1, 'eater').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('B21D Endurance', () => {
    it('flash: cast on an opponent\'s turn for {1}{G}{G}; up to one target player puts their graveyard on the bottom of their library', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'g1', 'graveyardCards')
      game.put(2, 'Hill Giant', 'g2', 'graveyardCards')
      game.put(1, 'Island', 'mine', 'graveyardCards')
      game.state.activeSeatId = 2
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 1 }
      const cast = game.castRaw(1, 'Endurance', 'endurance')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      const deck = game.seats[1].mainDeck.length
      game.drain(['seat:2'])
      expect(game.seats[1].graveyardCards).toHaveLength(0)
      expect(game.seats[1].mainDeck.length).toBe(deck + 2)
      expect(game.seats[1].mainDeck.slice(0, 2).map((card: any) => card.id).sort()).toEqual(['g1', 'g2'])
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['mine'])
      expect(game.view(game.onBattlefield(1, 'endurance')).keywords).toContain('Reach')
    })
    it('evoked by exiling a green card from your hand (not a blue one): sacrificed, and the trigger still happens', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      game.put(1, 'Island', 'blue', 'handCards')
      game.put(1, 'Llanowar Elves', 'pitch', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.castRaw(1, 'Endurance', 'refused', {}, { costs: { alternative: 0, payments: [{ cardIds: ['blue'] }] } }).ok).toBe(false)
      const cast = game.castRaw(1, 'Endurance', 'evoked', {}, { costs: { alternative: 0, payments: [{ cardIds: ['pitch'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'exileCards')).toContain('pitch')
      game.drain(['seat:1'])
      expect(game.find('evoked')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toEqual(['evoked'])
    })
    it('up to one: no target chosen moves nothing', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'g1', 'graveyardCards')
      game.enter('Endurance', 'endurance')
      game.drain([[]])
      expect(game.zone(2, 'graveyardCards')).toEqual(['g1'])
    })
  })

  describe('B21D Depthshaker Titan', () => {
    it('any number of target noncreature artifacts you control become 3/3 artifact creatures with melee, trample, haste; sacrificed at the end step', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Bonesplitter', 'splitter')
      game.put(2, 'Sol Ring', 'their-ring')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 5 }
      const cast = game.castRaw(1, 'Depthshaker Titan', 'titan')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
      game.resolve()
      const options = (game.state.pendingKeywordChoice?.decision?.options ?? game.state.pendingKeywordChoice?.options ?? []).map((option: any) => option.value ?? option.id)
      expect(options).toContain('ring')
      expect(options).not.toContain('their-ring')
      expect(options).not.toContain('titan')
      game.drain([['ring', 'splitter']])
      for (const id of ['ring', 'splitter']) {
        const view = game.view(game.onBattlefield(1, id))
        expect(view.power).toBe(3)
        expect(view.toughness).toBe(3)
        expect(view.typeLine).toMatch(/Artifact Creature/)
        expect(view.keywords).toEqual(expect.arrayContaining(['Melee', 'Trample', 'Haste']))
      }
      expect(game.view(game.onBattlefield(1, 'titan')).keywords).toEqual(expect.arrayContaining(['Melee', 'Trample', 'Haste']))
      expect(game.view(game.onBattlefield(2, 'their-ring')).power ?? null).not.toBe(3)
      // Flickered, the Sol Ring is a new object: an artifact again, and it stays at the end step.
      game.mana()
      expect(game.castRaw(1, 'Cloudshift', 'shift', { targetCardId: 'ring' }).ok).toBe(true)
      game.drain()
      expect(game.view(game.onBattlefield(1, 'ring')).typeLine).not.toMatch(/Creature/)
      toEndStep(game)
      game.drain()
      expect(game.onBattlefield(1, 'splitter')).toBeUndefined()
      expect(game.onBattlefield(1, 'ring')).toBeTruthy()
      expect(game.onBattlefield(1, 'titan')).toBeTruthy()
    })
    it('no target: nothing becomes a creature and nothing is sacrificed', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Sol Ring', 'ring')
      game.enter('Depthshaker Titan', 'titan')
      game.drain([[]])
      expect(game.view(game.onBattlefield(1, 'ring')).typeLine).not.toMatch(/Creature/)
      toEndStep(game)
      game.drain()
      expect(game.onBattlefield(1, 'ring')).toBeTruthy()
    })
  })

  describe('B21D Sontaran General', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      game.put(1, 'Sontaran General', 'general')
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Grizzly Bears', 'b2')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.put(3, 'Serra Angel', 'angel')
      return game
    }
    it('battalion: with two other attackers, up to one creature of each opponent is goaded and can\'t block this turn', () => {
      const game = setup()
      expect(game.view(game.find('general')).keywords).toEqual(expect.arrayContaining(['Trample', 'Haste']))
      game.attack('general', 'b1', 'b2')
      // The third player passes too, and the attack triggers go on the stack.
      pass(game, 3)
      game.drain([['giant', 'angel']])
      expect(game.view(game.find('giant')).keywords).toContain("Can't block")
      expect(game.view(game.find('angel')).keywords).toContain("Can't block")
      expect(game.view(game.find('their-bears')).keywords).not.toContain("Can't block")
    })
    it('no trigger with only one other attacker; two creatures of one opponent are refused', () => {
      const game = setup()
      game.attack('general', 'b1')
      pass(game, 3)
      expect(game.state.stack).toHaveLength(0)
      expect(game.state.pendingKeywordChoice ?? null).toBeNull()
      const other = setup()
      other.attack('general', 'b1', 'b2')
      pass(other, 3)
      const choice = other.state.pendingKeywordChoice
      expect(() => other.answer(choice.chooserSeatId, { values: ['giant', 'their-bears'], cardIds: ['giant', 'their-bears'] })).toThrow()
    })
  })

  describe('B21D Call the Coppercoats', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      game.put(2, 'Hill Giant', 'g1')
      game.put(2, 'Grizzly Bears', 'g2')
      game.put(3, 'Serra Angel', 'a1')
      game.put(1, 'Grizzly Bears', 'mine')
      return game
    }
    const soldiers = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken).length
    it('two target opponents (strive {1}{W} more): X tokens for the creatures they control (2 + 1)', () => {
      const game = setup()
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      expect(game.castRaw(1, 'Call the Coppercoats', 'short', { targetSeatIds: [2, 3] }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      const cast = game.castRaw(1, 'Call the Coppercoats', 'coats', { targetSeatIds: [2, 3] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.white + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(soldiers(game)).toBe(3)
    })
    it('one opponent counts only theirs; you are not a legal target; no target makes no tokens', () => {
      const game = setup()
      game.run('Call the Coppercoats', { targetSeatIds: [3] })
      expect(soldiers(game)).toBe(1)
      expect(setup().cast('Call the Coppercoats', { targetSeatIds: [1] }).ok).toBe(false)
      const none = setup()
      none.run('Call the Coppercoats', { targetSeatIds: [] })
      expect(soldiers(none)).toBe(0)
    })
  })

  describe('B21D Officious Interrogation', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      game.put(2, 'Hill Giant', 'g1')
      game.put(2, 'Grizzly Bears', 'g2')
      game.put(1, 'Grizzly Bears', 'mine')
      return game
    }
    const clues = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Clue').length
    it('{W}{U} plus {W}{U} for the second target: investigate once per creature those players control (you 1 + them 2)', () => {
      const game = setup()
      game.seats[0].manaCounters = { white: 1, blue: 1, black: 0, red: 0, green: 0, colorless: 9 }
      expect(game.castRaw(1, 'Officious Interrogation', 'short', { targetSeatIds: [1, 2] }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 2, blue: 2, black: 0, red: 0, green: 0, colorless: 0 }
      const cast = game.castRaw(1, 'Officious Interrogation', 'oi', { targetSeatIds: [1, 2] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.white + game.seats[0].manaCounters.blue).toBe(0)
      game.drain()
      expect(clues(game)).toBe(3)
    })
    it('a player with no creatures adds none', () => {
      const game = setup()
      game.run('Officious Interrogation', { targetSeatIds: [3] })
      expect(clues(game)).toBe(0)
    })
  })

  describe('B21D Court of Cunning', () => {
    const fill = (game: any) => { for (const seat of game.seats) for (let index = 0; index < 12; index += 1) game.put(seat.id, 'Island', `lib-${seat.id}-${index}`, 'mainDeck') }
    it('{1}{U}{U}: you become the monarch; at your upkeep two target players each mill ten while you are the monarch', () => {
      const game: any = familyTable(cards)
      fill(game)
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 1 }
      const cast = game.castRaw(1, 'Court of Cunning', 'court')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.state.monarchSeatId).toBe(1)
      advance(game, 'untap', 1)
      game.drain([['seat:1', 'seat:2']])
      expect(game.seats[0].graveyardCards.filter((card: any) => card.id.startsWith('lib-')).length).toBe(10)
      expect(game.seats[1].graveyardCards.length).toBe(10)
    })
    it('not the monarch: each target player mills two; not on an opponent\'s upkeep', () => {
      const game: any = familyTable(cards)
      fill(game)
      game.put(1, 'Court of Cunning', 'court')
      game.state.monarchSeatId = 2
      advance(game, 'untap', 2)
      expect(game.state.stack).toHaveLength(0)
      advance(game, 'untap', 1)
      game.drain([['seat:2']])
      expect(game.seats[1].graveyardCards.length).toBe(2)
      expect(game.seats[0].graveyardCards.length).toBe(0)
    })
  })

  describe('B21D Turtle Tracks', () => {
    it('two target players may each search for a basic land and put it onto the battlefield under their control', () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      game.put(1, 'Forest', 'my-forest', 'mainDeck')
      game.put(2, 'Plains', 'their-plains', 'mainDeck')
      game.put(3, 'Forest', 'third-forest', 'mainDeck')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Turtle Tracks', 'tracks', { targetSeatIds: [1, 2] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain(['yes', 'my-forest', 'yes', 'their-plains'])
      expect(game.find('my-forest')).toBeTruthy()
      expect(game.seatOf('their-plains')).toBe(2)
      expect(game.find('third-forest')).toBeUndefined()
    })
    it('a target player may decline', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Plains', 'their-plains', 'mainDeck')
      game.run('Turtle Tracks', { targetSeatIds: [2] }, {}, ['no'])
      expect(game.find('their-plains')).toBeUndefined()
    })
  })

  describe('B21D Wheel and Deal', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      for (const seat of game.seats) {
        for (let index = 0; index < 9; index += 1) game.put(seat.id, 'Island', `lib-${seat.id}-${index}`, 'mainDeck')
        game.put(seat.id, 'Forest', `hand-${seat.id}-a`, 'handCards')
        game.put(seat.id, 'Forest', `hand-${seat.id}-b`, 'handCards')
      }
      return game
    }
    it('{3}{U}: two target opponents discard their hands and draw seven; you draw a card', () => {
      const game = setup()
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 3 }
      const cast = game.castRaw(1, 'Wheel and Deal', 'wheel', { targetSeatIds: [2, 3] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.seats[1].handCards.length).toBe(7)
      expect(game.seats[2].handCards.length).toBe(7)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['hand-2-a', 'hand-2-b']))
      expect(game.seats[0].handCards.length).toBe(3)
    })
    it('no target: you only draw; you can\'t target yourself', () => {
      const game = setup()
      expect(game.cast('Wheel and Deal', { targetSeatIds: [1] }).ok).toBe(false)
      game.run('Wheel and Deal', { targetSeatIds: [] })
      expect(game.seats[1].handCards.length).toBe(2)
      // Two cards, the refused copy of the spell still in hand, and the drawn card.
      expect(game.seats[0].handCards.length).toBe(4)
    })
  })

  describe('B21D Disorienting Choice', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      game.put(2, 'Sol Ring', 'ring-2')
      game.put(2, 'Sol Ring', 'ring-2b')
      game.put(3, 'Sol Ring', 'ring-3')
      game.put(1, 'Sol Ring', 'mine')
      game.put(1, 'Forest', 'land-a', 'mainDeck')
      game.put(1, 'Island', 'land-b', 'mainDeck')
      return game
    }
    it('{3}{G}: one artifact of each opponent; one is exiled by its controller, one stays: you put one land onto the battlefield tapped', () => {
      const game = setup()
      expect(game.cast('Disorienting Choice', { targetCardIds: ['ring-2', 'ring-2b'] }).ok).toBe(false)
      expect(game.cast('Disorienting Choice', { targetCardIds: ['mine'] }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Disorienting Choice', 'choice', { targetCardIds: ['ring-2', 'ring-3'] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain(['yes', 'no', 'land-a'])
      expect(game.zone(2, 'exileCards')).toContain('ring-2')
      expect(game.find('ring-3')).toBeTruthy()
      expect(game.find('land-a')?.rotation).toBe(90)
      expect(game.find('land-b')).toBeUndefined()
    })
    it('both kept: up to two lands; both exiled: no search', () => {
      const kept = setup()
      kept.run('Disorienting Choice', { targetCardIds: ['ring-2', 'ring-3'] }, {}, ['no', 'no', ['land-a', 'land-b']])
      expect(kept.find('land-a')).toBeTruthy()
      expect(kept.find('land-b')).toBeTruthy()
      const gone = setup()
      gone.run('Disorienting Choice', { targetCardIds: ['ring-2', 'ring-3'] }, {}, ['yes', 'yes'])
      expect(gone.find('land-a')).toBeUndefined()
      expect(gone.seats[0].pendingLandcycling ?? null).toBeNull()
    })
  })

  describe('B21D Decoy Gambit', () => {
    it('{2}{U}: one creature of each opponent; one controller has you draw, the other\'s creature returns to hand', () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(3, 'Serra Angel', 'angel')
      for (let index = 0; index < 3; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      expect(game.cast('Decoy Gambit', { targetCardIds: ['giant', 'bears'] }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 2 }
      const hand = game.seats[0].handCards.length
      const cast = game.castRaw(1, 'Decoy Gambit', 'decoy', { targetCardIds: ['giant', 'angel'] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain(['draw', 'return'])
      expect(game.find('giant')).toBeTruthy()
      expect(game.zone(3, 'handCards')).toContain('angel')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })

  describe('B21D Priest of Forgotten Gods', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      game.put(1, 'Priest of Forgotten Gods', 'priest')
      game.put(1, 'Grizzly Bears', 'f1')
      game.put(1, 'Grizzly Bears', 'f2')
      game.put(2, 'Hill Giant', 'giant')
      game.put(3, 'Serra Angel', 'angel')
      game.put(3, 'Grizzly Bears', 'their-bears')
      for (let index = 0; index < 3; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      return game
    }
    it('{T}, sacrifice two other creatures: two target players each lose 2 life and sacrifice a creature; you add {B}{B} and draw', () => {
      const game = setup()
      const hand = game.seats[0].handCards.length
      // Itself is not one of the two others.
      expect(activatePlayers(game, 1, 'priest', 0, [2, 3], [{ cardIds: ['priest', 'f1'] }]).ok).toBe(false)
      const activated = activatePlayers(game, 1, 'priest', 0, [2, 3], [{ cardIds: ['f1', 'f2'] }])
      expect(activated.ok, activated.error).toBe(true)
      expect(game.find('priest').rotation).toBe(90)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['f1', 'f2']))
      drain(game, ['angel'])
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 18, 18])
      expect(game.find('giant')).toBeUndefined()
      expect(game.find('angel')).toBeUndefined()
      expect(game.find('their-bears')).toBeTruthy()
      expect(game.seats[0].manaCounters.black).toBe(2)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('needs two other creatures to sacrifice; no player target: only the mana and the card', () => {
      const game = setup()
      expect(activatePlayers(game, 1, 'priest', 0, [2], [{ cardIds: ['f1'] }]).ok).toBe(false)
      const activated = activatePlayers(game, 1, 'priest', 0, [], [{ cardIds: ['f1', 'f2'] }])
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20, 20])
      expect(game.seats[0].manaCounters.black).toBe(2)
    })
  })
})

describe("b23a-control-turns", () => {
  // B23A: control exchange, extra phases and turns, entering attacking, equip and crew variants.
  const NAMES = ['Seize the Day', 'Daring Thief', 'Armory Automaton', 'Short Sword', 'Bonesplitter', 'Redoubled Stormsinger', 'Gemcutter Buccaneer', 'Swab Goblin', 'Tanuki Transplanter', 'Orcish Squatters', 'Foggy Swamp Vinebender', 'Sol Ring', 'Ornithopter', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const pay = (game: any, mana: any) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
  const spent = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0)

  describe('B23A Seize the Day', () => {
    it('untaps target creature and adds a combat phase followed by a main phase after this main phase ({3}{R})', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      game.put(1, 'Hill Giant', 'giant').rotation = 90
      pay(game, { red: 1, colorless: 2 })
      expect(game.castRaw(1, 'Seize the Day', 'short', { targetCardId: 'bears' }).ok).toBe(false)
      pay(game, { red: 1, colorless: 3 })
      const cast = game.castRaw(1, 'Seize the Day', 'seize', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(0)
      game.drain()
      expect(game.find('bears').rotation).toBe(0)
      expect(game.find('giant').rotation).toBe(90)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      expect(game.state.additionalMainPhasesPending).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toContain('seize')
    })
    it('outside a main phase it only untaps; flashback {2}{R} from the graveyard, then exiled', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      const card = game.put(1, 'Seize the Day', 'seize', 'graveyardCards')
      expect(getCardSpellDefinition(card)?.flashbackCost).toEqual({ generic: 2, red: 1 })
      pay(game, { red: 1, colorless: 2 })
      const cast: any = castSpell(game.seats, game.state, 1, 'seize', getCardSpellDefinition(card), { targetCardId: 'bears' },
        getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' })
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(0)
      game.state.step = 'combatDamage'
      game.drain()
      expect(game.find('bears').rotation).toBe(0)
      expect(game.state.additionalCombatPhasesPending ?? 0).toBe(0)
      expect(game.zone(1, 'exileCards')).toContain('seize')
    })
  })

  const used = (game: any, seat = 0) => 120 - (Object.values(game.seats[seat].manaCounters) as number[]).reduce((total, value) => total + value, 0)

  describe('B23A Foggy Swamp Vinebender', () => {
    it('waterbend {5}: a +1/+1 counter (two helpers pay {2}), only during your turn; twice makes two counters', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Foggy Swamp Vinebender', 'vine')
      game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Ornithopter', 'thopter')
      const result = game.activate('vine', { costPayments: [{ cardIds: ['ring', 'thopter'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(used(game)).toBe(3)
      expect(game.find('ring').rotation).toBe(90)
      game.drain()
      expect(getCounterAmount(game.find('vine'), '+1/+1')).toBe(1)
      game.act('vine', {})
      expect(getCounterAmount(game.find('vine'), '+1/+1')).toBe(2)
      expect(game.view(game.find('vine')).power).toBe(6)
      Object.assign(game.state, { activeSeatId: 2 })
      expect(game.activate('vine', {}).ok).toBe(false)
    })
    it("can't be blocked by creatures with power 2 or less", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Foggy Swamp Vinebender', 'vine')
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.attack('vine')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareBlocker(game.seats, game.state, 2, 'bears', 'vine', { probe: true }) as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'giant', 'vine') as any).ok).toBe(true)
    })
  })

  describe('B23A Orcish Squatters', () => {
    const run = (answer: string) => {
      const game: any = familyTable(cards)
      game.put(1, 'Orcish Squatters', 'squatters')
      game.put(2, 'Forest', 'land'); game.put(2, 'Grizzly Bears', 'bears')
      game.attack('squatters')
      game.drain()
      finishBlocks(game)
      game.drain(['land', answer])
      return game
    }
    it('unblocked: you may gain control of a land of the defending player (not a creature); then it assigns no combat damage', () => {
      const yes = run('yes')
      expect(yes.seatOf('land')).toBe(1)
      expect(yes.view(yes.find('squatters')).keywords).toContain('Assigns no combat damage')
      yes.dealCombatDamage()
      expect(yes.seats[1].lifeTotal).toBe(20)
      const no = run('no')
      expect(no.seatOf('land')).toBe(2)
      no.dealCombatDamage()
      expect(no.seats[1].lifeTotal).toBe(18)
    })
    it('the land returns when the Squatters leave the battlefield', () => {
      const game = run('yes')
      expect(game.seatOf('land')).toBe(1)
      game.kill('squatters')
      game.drain()
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.seatOf('land')).toBe(2)
    })
  })

  describe('B23A Tanuki Transplanter', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      game.find = game.find
      cards.get('Tanuki Transplanter').keywordCosts = { Reconfigure: { generic: 3 } }
      game.put(1, 'Tanuki Transplanter', 'tanuki')
      game.put(1, 'Hill Giant', 'giant')
      return game
    }
    const green = (game: any) => game.seats[0].manaCounters.green
    it('attacking itself: {G}{G} (its power 2), kept as steps end', () => {
      const game = setup()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.attack('tanuki')
      game.drain()
      expect(green(game)).toBe(2)
      expect(game.seats[0].endOfTurnManaCounters.green).toBe(2)
    })
    it('reconfigure {3} onto the Giant: the equipped creature attacking adds {G} equal to its power (3)', () => {
      const game = setup()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      expect((activateKeywordAbility(game.seats, game.state, 1, 'tanuki', 'reconfigure', 'giant', getBattlefieldTriggeredAbilities as any, []) as any).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      const result: any = activateKeywordAbility(game.seats, game.state, 1, 'tanuki', 'reconfigure', 'giant', getBattlefieldTriggeredAbilities as any, [])
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.find('tanuki').attachedToCardId).toBe('giant')
      game.attack('giant')
      game.drain()
      expect(green(game)).toBe(3)
    })
  })

  describe('B23A Gemcutter Buccaneer', () => {
    const equip = (game: any, id: string, target: string, index: number) => activateKeywordAbility(game.seats, game.state, 1, id, 'equip', target,
      getBattlefieldTriggeredAbilities as any, [], undefined, [], undefined, undefined, index) as any
    it('it and another Pirate entering make tapped Treasures (not a non-Pirate); Treasures are Equipment with equip Pirate {1} and equip {3}, +2/+0 each', () => {
      const game: any = familyTable(cards)
      pay(game, { red: 1, colorless: 3 })
      const cast = game.castRaw(1, 'Gemcutter Buccaneer', 'gem')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(0)
      game.drain()
      expect(game.tokens(1, 'Treasure').length).toBe(1)
      expect(game.tokens(1, 'Treasure')[0].rotation).toBe(90)
      game.enter('Swab Goblin', 'pirate'); game.drain(['no'].filter(() => game.choice()))
      game.enter('Grizzly Bears', 'bears'); game.drain()
      game.enter('Grizzly Bears', 'their-bears', 2); game.drain()
      expect(game.tokens(1, 'Treasure').length).toBe(2)
      expect(game.tokens(2, 'Treasure').length).toBe(0)
      const [first, second] = game.tokens(1, 'Treasure').map((card: any) => card.id)
      expect(game.view(game.find(first)).typeLine).toContain('Equipment')
      // Equip Pirate {1}: not onto the Bears; onto the Freebooter.
      pay(game, { colorless: 1 })
      expect(equip(game, first, 'bears', 0).ok).toBe(false)
      const pirate = equip(game, first, 'pirate', 0)
      expect(pirate.ok, pirate.error).toBe(true)
      expect(spent(game)).toBe(0)
      game.drain()
      expect(game.view(game.find('pirate')).power).toBe(4)
      // Equip {3}: onto the Bears ({2} is not enough).
      pay(game, { colorless: 2 })
      expect(equip(game, second, 'bears', 1).ok).toBe(false)
      pay(game, { colorless: 3 })
      const any = equip(game, second, 'bears', 1)
      expect(any.ok, any.error).toBe(true)
      game.drain()
      expect(game.view(game.find('bears')).power).toBe(4)
      pay(game, { colorless: 3 })
      expect(equip(game, first, 'bears', 1).ok).toBe(true)
      game.drain()
      expect(game.view(game.find('bears')).power).toBe(6)
    })
  })

  describe('B23A Redoubled Stormsinger', () => {
    it('attacks: a tapped attacking copy of each creature token you control that entered this turn (two), sacrificed at the next end step', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Redoubled Stormsinger', 'singer')
      const fresh = (id: string, name: string, turn: number) => Object.assign(game.put(1, name, id), { isToken: true, enteredTurnNumber: turn })
      fresh('t1', 'Grizzly Bears', 2); fresh('t2', 'Hill Giant', 2); fresh('old', 'Grizzly Bears', 1)
      game.put(1, 'Grizzly Bears', 'card').enteredTurnNumber = 2
      game.attack('singer')
      game.drain()
      const copies = game.seats[0].battlefieldCards.filter((card: any) => card.isToken && !['t1', 't2', 'old'].includes(card.id))
      expect(copies.map((card: any) => card.name).sort()).toEqual(['Grizzly Bears', 'Hill Giant'])
      for (const copy of copies) {
        expect(copy.rotation).toBe(90)
        expect(game.state.attackers.some((attacker: any) => attacker.cardId === copy.id && attacker.defenderSeatId === 2)).toBe(true)
      }
      game.dealCombatDamage('firstStrikeDamage')
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(20 - 3 - 2 - 3)
      game.step('postcombatMain', 1)
      game.drain()
      expect(copies.every((copy: any) => !game.find(copy.id))).toBe(true)
      expect(game.find('t1')).toBeTruthy()
    })
    it('no token entered this turn: no copies', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Redoubled Stormsinger', 'singer')
      Object.assign(game.put(1, 'Grizzly Bears', 'old'), { isToken: true, enteredTurnNumber: 1 })
      game.attack('singer')
      game.drain()
      expect(game.seats[0].battlefieldCards).toHaveLength(2)
    })
  })

  describe('B23A Armory Automaton', () => {
    it('enters: you may attach any number of target Equipment, yours and an opponent\'s (control doesn\'t change)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Short Sword', 'sword'); game.put(2, 'Bonesplitter', 'splitter'); game.put(2, 'Grizzly Bears', 'bears')
      game.find('splitter').attachedToCardId = 'bears'
      game.enter('Armory Automaton', 'auto')
      game.drain([['sword', 'splitter'], 'yes'])
      expect(game.find('sword').attachedToCardId).toBe('auto')
      expect(game.find('splitter').attachedToCardId).toBe('auto')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.seatOf('splitter')).toBe(2)
      expect(game.find('splitter').attachedToCardId).toBe('auto')
      expect(game.view(game.find('auto')).power).toBe(2 + 1 + 2)
    })
    it('attacks: declining attaches nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Armory Automaton', 'auto'); game.put(1, 'Short Sword', 'sword')
      game.attack('auto')
      game.drain([['sword'], 'no'])
      expect(game.find('sword').attachedToCardId).toBeUndefined()
      const yes: any = familyTable(cards)
      yes.put(1, 'Armory Automaton', 'auto'); yes.put(1, 'Short Sword', 'sword')
      yes.attack('auto')
      yes.drain([['sword'], 'yes'])
      expect(yes.find('sword').attachedToCardId).toBe('auto')
    })
  })

  describe('B23A Daring Thief', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      game.put(1, 'Daring Thief', 'thief').rotation = 90
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Sol Ring', 'ring')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Short Sword', 'sword')
      return game
    }
    const untap = (game: any) => { game.step('cleanup', 2); expect(game.state.activeSeatId).toBe(1); game.step('untap', 1) }
    it('becoming untapped: you may exchange your nonland permanent and an opponent\'s permanent sharing a card type', () => {
      const game = setup()
      untap(game)
      expect(game.find('thief').rotation).toBe(0)
      game.drain(['bears', 'giant', 'yes'])
      expect(game.seatOf('giant')).toBe(1)
      expect(game.seatOf('bears')).toBe(2)
      // Declining exchanges nothing.
      const no = setup()
      untap(no)
      no.drain(['ring', 'sword', 'no'])
      expect(no.seatOf('ring')).toBe(1)
    })
    it('the second target must share a card type; nothing is exchanged when one target is gone', () => {
      const game = setup()
      untap(game)
      game.answer(1, { value: 'ring' })
      expect(game.offered()).toEqual(['sword'])
      game.answer(1, { value: 'sword' })
      // The Sol Ring leaves before the trigger resolves.
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'ring')
      game.drain(['yes'].filter(() => false))
      expect(game.seatOf('sword')).toBe(2)
    })
  })
})
