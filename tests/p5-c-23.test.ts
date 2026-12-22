// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinition, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { isProtectedFromCard } from '../server/rules-engine.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { table as makeTable, table } from './support/c3-table'
import { attack, attackAs, block, dealCombatDamage, drain, finishBlocks, offered, pass, ready, runTo } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("c31b-authored-creatures-attacks-2", () => {
  // C31B: authored creatures with attack, block, unblocked and combat damage triggers, played through the rules engine.
  const NAMES = ['Guiltfeeder', 'Lightwielder Paladin', 'Qala, Ajani\'s Pridemate', 'Iymrith, Desert Doom', 'Clockwork Hydra',
    'Hei Bai, Spirit of Balance', 'Rage Forger', 'Kavaron Harrier', 'Grizzly Bears', 'Hill Giant', 'Walking Corpse', 'Outrage Shaman', 'Talion\'s Messenger', 'Teo, Spirited Glider', 'Mordor Trebuchet', 'Mons\'s Goblin Raiders', 'Spellstutter Sprite',
    'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  const fill = (game: any, seatIndex: number, zone: string, count: number) => {
    for (let index = 0; index < count; index += 1) game.put(seatIndex + 1, 'Island', `${zone}-${seatIndex}-${index}`, zone)
  }

  describe('C31B unblocked and combat damage triggers', () => {
    it('Guiltfeeder makes the defending player lose 1 life per graveyard card, only when unblocked', () => {
      const game = table(cards)
      game.put(1, 'Guiltfeeder', 'feeder')
      fill(game, 1, 'graveyardCards', 3)
      fill(game, 0, 'graveyardCards', 5)
      attack(game, 'feeder')
      drain(game)
      finishBlocks(game)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
      // Blocked by a black creature (Fear): no trigger.
      const blocked = table(cards)
      blocked.put(1, 'Guiltfeeder', 'feeder')
      blocked.put(2, 'Walking Corpse', 'corpse')
      fill(blocked, 1, 'graveyardCards', 3)
      attack(blocked, 'feeder')
      drain(blocked)
      runTo(blocked, 'declareBlockers')
      block(blocked, 'corpse', 'feeder')
      pass(blocked, 1)
      pass(blocked, 2)
      drain(blocked)
      expect(blocked.seats[1].lifeTotal).toBe(20)
    })

    it('Lightwielder Paladin may exile a black or red permanent of the damaged player, and only those', () => {
      const run = (answers: string[], theirs: string[]) => {
        const game = table(cards)
        game.put(1, 'Lightwielder Paladin', 'paladin')
        theirs.forEach((name, index) => game.put(2, name, `theirs-${index}`))
        attack(game, 'paladin')
        drain(game)
        finishBlocks(game)
        dealCombatDamage(game, 'firstStrikeDamage')
        expect(game.seats[1].lifeTotal).toBe(20 - base('Lightwielder Paladin'))
        return game
      }
      const exiled = run([], ['Hill Giant', 'Grizzly Bears'])
      expect(offered(exiled)).toEqual(['theirs-0'])
      drain(exiled, ['theirs-0', 'yes'])
      expect(exiled.ids(exiled.seats[1].exileCards)).toContain('theirs-0')
      expect(exiled.ids(exiled.seats[1].battlefieldCards)).toEqual(['theirs-1'])
      const declined = run([], ['Hill Giant'])
      drain(declined, ['theirs-0', 'no'])
      expect(declined.ids(declined.seats[1].battlefieldCards)).toEqual(['theirs-0'])
      // A green creature is not a legal target: nothing is offered.
      const green = run([], ['Grizzly Bears'])
      expect(green.state.pendingKeywordChoice ?? null).toBeNull()
      expect(green.ids(green.seats[1].battlefieldCards)).toEqual(['theirs-0'])
    })

    it('Iymrith draws a card and then up to three cards in hand, and has ward {4} only while untapped', () => {
      const game = table(cards)
      const dragon = game.put(1, 'Iymrith, Desert Doom', 'dragon')
      expect(game.view(dragon).grantedWardAmounts).toEqual([4])
      attack(game, 'dragon')
      drain(game)
      // Attacking taps it (no vigilance): no ward.
      expect(game.view(dragon).grantedWardAmounts ?? []).toEqual([])
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(3)
      const full = table(cards)
      full.put(1, 'Iymrith, Desert Doom', 'dragon')
      fill(full, 0, 'handCards', 2)
      attack(full, 'dragon')
      drain(full)
      finishBlocks(full)
      dealCombatDamage(full)
      drain(full)
      expect(full.seats[0].handCards.length).toBe(3)
      expect(full.seats[0].mainDeck.length).toBe(3)
    })
  })

  describe('C31B attack and block triggers', () => {
    it('Qala pumps the other attackers by its counters, grows when you gain life and gains 1 life for {3}{W}', () => {
      const game = table(cards)
      const qala = game.put(1, 'Qala, Ajani\'s Pridemate', 'qala')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'idle')
      qala.plusOneCounters = 2
      attack(game, 'qala', 'bears')
      drain(game)
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 2)
      expect(game.view(game.onBattlefield(1, 'idle')).power).toBe(base('Hill Giant'))
      expect(game.view(qala).power).toBe(base('Qala, Ajani\'s Pridemate') + 2)
      const lifeGain = table(cards)
      const growing = lifeGain.put(1, 'Qala, Ajani\'s Pridemate', 'qala')
      const activated = lifeGain.activate('qala', { index: 0 })
      expect(activated.ok, activated.error).toBe(true)
      drain(lifeGain)
      expect(lifeGain.seats[0].lifeTotal).toBe(21)
      expect(growing.plusOneCounters).toBe(1)
    })

    it('Clockwork Hydra enters with four counters and loses one to deal 1 damage whenever it attacks or blocks', () => {
      const game = table(cards)
      const cast = game.cast(1, 'Clockwork Hydra', 'hydra')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const hydra = game.onBattlefield(1, 'hydra')
      expect(hydra.plusOneCounters).toBe(4)
      ready(game, 'hydra')
      attack(game, 'hydra')
      drain(game, ['2'])
      expect(hydra.plusOneCounters).toBe(3)
      expect(game.seats[1].lifeTotal).toBe(19)
      // Blocking works the same way (seat 2 attacks into the Hydra).
      const defended = table(cards)
      const wall = defended.put(1, 'Clockwork Hydra', 'hydra')
      wall.plusOneCounters = 4
      defended.put(2, 'Grizzly Bears', 'bears')
      attackAs(defended, 2, 'bears')
      drain(defended)
      runTo(defended, 'declareBlockers')
      block(defended, 'hydra', 'bears', 1)
      pass(defended, 2)
      pass(defended, 1)
      drain(defended, ['2'])
      expect(wall.plusOneCounters).toBe(3)
      expect(defended.seats[1].lifeTotal).toBe(19)
      // No counter left: nothing happens.
      const empty = table(cards)
      const spent = empty.put(1, 'Clockwork Hydra', 'hydra')
      attack(empty, 'hydra')
      drain(empty, ['2'])
      expect(empty.seats[1].lifeTotal).toBe(20)
      expect(spent.plusOneCounters ?? 0).toBe(0)
    })

    it('Rage Forger counters each other Shaman and lets a creature with a counter ping a player when it attacks', () => {
      const game = table(cards)
      const shaman = game.put(1, 'Outrage Shaman', 'shaman')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast(1, 'Rage Forger', 'forger')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      drain(game)
      expect(shaman.plusOneCounters).toBe(1)
      expect(bears.plusOneCounters ?? 0).toBe(0)
      ready(game, 'forger')
      attack(game, 'shaman', 'bears')
      drain(game, ['2', 'yes'])
      // Only the Shaman has a counter: one ping in total.
      expect(game.seats[1].lifeTotal).toBe(19)
      const declined = table(cards)
      const lone = declined.put(1, 'Outrage Shaman', 'shaman')
      lone.plusOneCounters = 1
      declined.put(1, 'Rage Forger', 'forger')
      attack(declined, 'shaman')
      drain(declined, ['2', 'no'])
      expect(declined.seats[1].lifeTotal).toBe(20)
    })

    it('Kavaron Harrier pays {2} for a tapped and attacking Robot that is sacrificed at end of combat', () => {
      const game = table(cards)
      game.put(1, 'Kavaron Harrier', 'harrier')
      attack(game, 'harrier')
      game.resolve()
      game.seats[0].manaCounters.colorless = 2
      drain(game, ['pay'])
      const robot = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Robot')
      expect(robot).toBeTruthy()
      expect(robot.rotation).toBe(90)
      expect(game.state.attackers.some((entry: any) => entry.cardId === robot.id)).toBe(true)
      runTo(game, 'endOfCombat')
      drain(game)
      pass(game, 1)
      pass(game, 2)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Robot')).toBe(false)
      const declined = table(cards)
      declined.put(1, 'Kavaron Harrier', 'harrier')
      attack(declined, 'harrier')
      declined.resolve()
      drain(declined, ['decline'])
      expect(declined.seats[0].battlefieldCards.some((card: any) => card.name === 'Robot')).toBe(false)
    })
  })

  describe('C31B Hei Bai', () => {
    const castHeiBai = (game: any) => {
      const cast = game.cast(1, 'Hei Bai, Spirit of Balance', 'hei', {}, { hybridManaPayments: ['white', 'white'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
    }
    it('may sacrifice another creature or artifact for two counters when it enters or attacks', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      castHeiBai(game)
      drain(game, ['bears'])
      const hei = game.onBattlefield(1, 'hei')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('bears')
      expect(hei.plusOneCounters).toBe(2)
      expect(bears).toBeTruthy()
      // Declined: nothing is sacrificed.
      const declined = table(cards)
      declined.put(1, 'Grizzly Bears', 'bears')
      castHeiBai(declined)
      drain(declined, [''])
      expect(declined.onBattlefield(1, 'hei').plusOneCounters ?? 0).toBe(0)
      expect(declined.ids(declined.seats[0].battlefieldCards)).toContain('bears')
      // Attacking works the same way.
      const attacking = table(cards)
      attacking.put(1, 'Hill Giant', 'giant')
      attacking.put(1, 'Hei Bai, Spirit of Balance', 'hei').enteredTurnNumber = 0
      attack(attacking, 'hei')
      drain(attacking, ['giant'])
      expect(attacking.onBattlefield(1, 'hei').plusOneCounters).toBe(2)
    })

    it('puts its counters on a creature you control when it leaves the battlefield', () => {
      const game = table(cards)
      const hei = game.put(1, 'Hei Bai, Spirit of Balance', 'hei')
      hei.plusOneCounters = 2
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'hei'), {}, events)
      game.trigger(events)
      drain(game, ['bears'])
      expect(bears.plusOneCounters).toBe(2)
    })
  })

  describe('C31B attacking with a kind of creature', () => {
    it('Talion\'s Messenger loots when you attack with a Faerie and counters a Faerie when you discard', () => {
      const game = table(cards)
      const messenger = game.put(1, 'Talion\'s Messenger', 'messenger')
      game.put(1, 'Spellstutter Sprite', 'sprite')
      attack(game, 'messenger')
      drain(game)
      // The drawn Island is discarded; the counter goes on the chosen Faerie.
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[0].graveyardCards.length).toBe(1)
      expect(game.seats[0].mainDeck.length).toBe(3)
      expect(messenger.plusOneCounters).toBe(1)
      // An attack with no Faerie doesn't trigger.
      const bears = table(cards)
      bears.put(1, 'Talion\'s Messenger', 'messenger')
      bears.put(1, 'Grizzly Bears', 'bears')
      attack(bears, 'bears')
      expect(bears.state.stack.length).toBe(0)
      expect(bears.seats[0].mainDeck.length).toBe(4)
    })

    it('Teo, Spirited Glider loots when a creature with flying attacks and counters a creature when you discard a nonland card', () => {
      const nonland = table(cards)
      const teo = nonland.put(1, 'Teo, Spirited Glider', 'teo')
      nonland.put(1, 'Grizzly Bears', 'card', 'handCards')
      attack(nonland, 'teo')
      drain(nonland, ['card', 'teo'])
      expect(nonland.ids(nonland.seats[0].graveyardCards)).toContain('card')
      expect(teo.plusOneCounters).toBe(1)
      // Discarding a land: no counter.
      const land = table(cards)
      const same = land.put(1, 'Teo, Spirited Glider', 'teo')
      land.put(1, 'Grizzly Bears', 'card', 'handCards')
      attack(land, 'teo')
      const lands = land.seats[0].mainDeck.map((entry: any) => entry.id)
      drain(land, [lands[lands.length - 1]])
      expect(same.plusOneCounters ?? 0).toBe(0)
      expect(land.ids(land.seats[0].handCards)).toContain('card')
      // A creature without flying attacking alone doesn't trigger.
      const ground = table(cards)
      ground.put(1, 'Teo, Spirited Glider', 'teo')
      ground.put(1, 'Grizzly Bears', 'bears')
      attack(ground, 'bears')
      expect(ground.state.stack.length).toBe(0)
    })

    it('Mordor Trebuchet creates a tapped and attacking Ballistic Boulder when Goblins or Orcs attack, sacrificed at end of combat', () => {
      const game = table(cards)
      game.put(1, 'Mordor Trebuchet', 'trebuchet')
      game.put(1, 'Mons\'s Goblin Raiders', 'goblin')
      attack(game, 'goblin')
      drain(game)
      const boulder = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Ballistic Boulder')
      expect(boulder).toBeTruthy()
      expect(boulder.rotation).toBe(90)
      expect(game.view(boulder).keywords).toContain('Flying')
      expect(game.state.attackers.some((entry: any) => entry.cardId === boulder.id)).toBe(true)
      runTo(game, 'endOfCombat')
      drain(game)
      pass(game, 1)
      pass(game, 2)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Ballistic Boulder')).toBe(false)
      const none = table(cards)
      none.put(1, 'Mordor Trebuchet', 'trebuchet')
      none.put(1, 'Grizzly Bears', 'bears')
      attack(none, 'bears')
      drain(none)
      expect(none.seats[0].battlefieldCards.some((card: any) => card.name === 'Ballistic Boulder')).toBe(false)
    })
  })
})

describe("c31c-authored-creatures-combat-3", () => {
  // C31C: authored creatures with unblocked, attack, damage and cast triggers and statics, played through the rules engine.
  const NAMES = ['Floral Spuzzem', 'W\'Kabi, Shield of the Nation', 'Jet, Freedom Fighter', 'Mephidross Vampire', 'Keeper of Secrets',
    'Goreclaw, Terror of Qal Sisma', 'Varina, Lich Queen', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Clockwork Hydra', 'Think Twice', 'Craw Wurm',
    'Walking Corpse', 'Gravecrawler', 'Wall of Stone', 'Maelstrom Muse', 'Stormsurge Kraken', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])

  describe('C31C unblocked and attack triggers', () => {
    it('Floral Spuzzem may destroy a defending artifact and then deals no combat damage', () => {
      const run = (answer: string) => {
        const game = table(cards)
        const spuzzem = game.put(1, 'Floral Spuzzem', 'spuzzem')
        game.put(2, 'Sol Ring', 'ring')
        game.put(2, 'Grizzly Bears', 'bears')
        attack(game, 'spuzzem')
        drain(game)
        finishBlocks(game)
        drain(game, ['ring', answer])
        return { game, spuzzem }
      }
      const yes = run('yes')
      expect(yes.game.ids(yes.game.seats[1].graveyardCards)).toContain('ring')
      expect(yes.game.view(yes.spuzzem).keywords).toContain('Assigns no combat damage')
      const no = run('no')
      expect(no.game.ids(no.game.seats[1].battlefieldCards)).toContain('ring')
      expect(no.game.view(no.spuzzem).keywords).not.toContain('Assigns no combat damage')
    })

    it('W\'Kabi makes a Rhino when your commander attacks while you control an artifact with mana value 4 or greater', () => {
      const setup = (artifact: string, attacker: string) => {
        const game = table(cards)
        game.put(1, 'W\'Kabi, Shield of the Nation', 'wkabi')
        const commander = game.put(1, 'Grizzly Bears', 'commander')
        game.put(1, 'Hill Giant', 'other')
        game.put(1, artifact, 'artifact')
        game.seats[0].commanderCard = commander
        attack(game, attacker)
        return game
      }
      const game = setup('Clockwork Hydra', 'commander')
      drain(game)
      const rhino = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Rhino')
      expect(rhino).toBeTruthy()
      expect(game.view(rhino).power).toBe(4)
      expect(game.view(rhino).keywords).toContain('Trample')
      // A smaller artifact: the intervening "if" stops the trigger.
      const small = setup('Sol Ring', 'commander')
      expect(small.state.stack.length).toBe(0)
      // Attacking with a creature that isn't your commander.
      const other = setup('Clockwork Hydra', 'other')
      expect(other.state.stack.length).toBe(0)
    })

    it('Goreclaw pumps your creatures with power 4 or greater when it attacks', () => {
      const game = table(cards)
      game.put(1, 'Goreclaw, Terror of Qal Sisma', 'goreclaw')
      const wurm = game.put(1, 'Craw Wurm', 'wurm')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'goreclaw')
      drain(game)
      expect(game.view(wurm).power).toBe(base('Craw Wurm') + 1)
      expect(game.view(wurm).keywords).toContain('Trample')
      expect(game.view(bears).power).toBe(base('Grizzly Bears'))
      // Goreclaw itself has power 4: he gets the bonus too.
      expect(game.view(game.onBattlefield(1, 'goreclaw')).keywords).toContain('Trample')
    })

    it('Goreclaw makes creature spells with power 4 or greater cost {2} less, and only those', () => {
      const wurm = table(cards)
      wurm.put(1, 'Goreclaw, Terror of Qal Sisma', 'goreclaw')
      wurm.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 2 }
      const cast = wurm.cast(1, 'Craw Wurm', 'wurm')
      expect(cast.ok, cast.error).toBe(true)
      const giant = table(cards)
      giant.put(1, 'Goreclaw, Terror of Qal Sisma', 'goreclaw')
      giant.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
      expect(giant.cast(1, 'Hill Giant', 'giant').ok).toBe(false)
    })

    it('Varina draws, discards and gains life for the Zombies that attack, and exiles graveyard cards for a Zombie token', () => {
      const game = table(cards)
      game.put(1, 'Varina, Lich Queen', 'varina')
      game.put(1, 'Walking Corpse', 'corpse')
      game.put(1, 'Gravecrawler', 'crawler')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'corpse', 'crawler', 'bears')
      drain(game)
      // Two Zombies attacked: two cards drawn and discarded, 2 life gained.
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[0].mainDeck.length).toBe(2)
      expect(game.seats[0].graveyardCards.length).toBe(2)
      expect(game.seats[0].handCards.length).toBe(0)
      // Attacking with a non-Zombie only doesn't trigger.
      const none = table(cards)
      none.put(1, 'Varina, Lich Queen', 'varina')
      none.put(1, 'Grizzly Bears', 'bears')
      attack(none, 'bears')
      expect(none.state.stack.length).toBe(0)
      // The activated ability: exile two graveyard cards for a tapped Zombie.
      const token = table(cards)
      token.put(1, 'Varina, Lich Queen', 'varina')
      token.put(1, 'Island', 'g1', 'graveyardCards')
      token.put(1, 'Island', 'g2', 'graveyardCards')
      const activated = token.activate('varina', { index: 0, costPayments: [{ cardIds: ['g1', 'g2'] }] })
      expect(activated.ok, activated.error).toBe(true)
      drain(token)
      const zombie = token.seats[0].battlefieldCards.find((card: any) => card.name === 'Zombie')
      expect(zombie).toBeTruthy()
      expect(zombie.rotation).toBe(90)
      expect(token.seats[0].exileCards.length).toBe(2)
      const short = table(cards)
      short.put(1, 'Varina, Lich Queen', 'varina')
      short.put(1, 'Island', 'g1', 'graveyardCards')
      expect(short.activate('varina', { index: 0, costPayments: [{ cardIds: ['g1'] }] }).ok).toBe(false)
    })
  })

  describe('C31C enter, dies and static abilities', () => {
    const castJet = (game: any) => {
      const cast = game.cast(1, 'Jet, Freedom Fighter', 'jet', {}, { hybridManaPayments: ['red', 'red', 'red'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
    }
    it('Jet deals damage equal to your creatures to an opposing creature and spreads counters when it dies', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Hill Giant', 'theirs')
      game.put(2, 'Grizzly Bears', 'theirs-bears')
      castJet(game)
      // Jet, Bears and Hill Giant: 3 damage; only an opponent's creature is a legal target.
      expect(offered(game).sort()).toEqual(['theirs', 'theirs-bears'])
      drain(game, ['theirs'])
      expect(game.ids(game.seats[1].graveyardCards)).toContain('theirs')
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'jet'), {}, events)
      game.trigger(events)
      drain(game, ['bears,giant'])
      expect(game.onBattlefield(1, 'bears').plusOneCounters).toBe(1)
      expect(game.onBattlefield(1, 'giant').plusOneCounters).toBe(1)
    })

    it('Mephidross Vampire makes your creatures Vampires that grow when they deal damage to a creature', () => {
      const game = table(cards)
      game.put(1, 'Mephidross Vampire', 'vampire')
      const giant = game.put(1, 'Hill Giant', 'giant')
      const theirs = game.put(2, 'Wall of Stone', 'wall')
      expect(game.view(giant).typeLine).toContain('Vampire')
      expect(game.view(theirs).typeLine).not.toContain('Vampire')
      attack(game, 'giant')
      drain(game)
      runTo(game, 'declareBlockers')
      block(game, 'wall', 'giant')
      pass(game, 1)
      pass(game, 2)
      dealCombatDamage(game)
      drain(game)
      expect(giant.plusOneCounters).toBe(1)
      expect(game.onBattlefield(2, 'wall').damageMarked).toBe(base('Hill Giant'))
      // The opponent's creature isn't a Vampire and gets nothing.
      expect(theirs.plusOneCounters ?? 0).toBe(0)
    })

    it('Keeper of Secrets deals damage equal to the mana value of a spell cast from anywhere but your hand', () => {
      const game = table(cards)
      game.put(1, 'Keeper of Secrets', 'keeper')
      const spell = game.put(1, 'Think Twice', 'spell', 'graveyardCards')
      const cast: any = castSpell(game.seats, game.state, 1, 'spell', getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' })
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['2'])
      expect(game.seats[1].lifeTotal).toBe(18)
      // A spell cast from your hand doesn't trigger.
      const hand = table(cards)
      hand.put(1, 'Keeper of Secrets', 'keeper')
      expect(hand.cast(1, 'Think Twice', 'spell').ok).toBe(true)
      expect(hand.state.stack.length).toBe(1)
      drain(hand)
      expect(hand.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('C31C cost reduction and commander statics', () => {
    it('Maelstrom Muse makes only the next instant or sorcery spell cost {X} less after it attacks', () => {
      const game = table(cards)
      const muse = game.put(1, 'Maelstrom Muse', 'muse')
      attack(game, 'muse')
      drain(game)
      const power = game.view(muse).power
      expect(power).toBeGreaterThan(0)
      // Think Twice costs {1}{U}: with the reduction only {U} is needed.
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      const first = game.cast(1, 'Think Twice', 'first')
      expect(first.ok, first.error).toBe(true)
      drain(game)
      // The reduction is used up: the next one costs its full {1}{U}.
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.cast(1, 'Think Twice', 'second').ok).toBe(false)
      // Without the attack there is no reduction.
      const plain = table(cards)
      plain.put(1, 'Maelstrom Muse', 'muse')
      plain.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      expect(plain.cast(1, 'Think Twice', 'spell').ok).toBe(false)
    })

    it('Stormsurge Kraken gets +2/+2 and a draw trigger only while you control your commander', () => {
      const game = table(cards)
      const kraken = game.put(1, 'Stormsurge Kraken', 'kraken')
      const commander = game.put(1, 'Grizzly Bears', 'commander')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.view(kraken).power).toBe(base('Stormsurge Kraken'))
      game.seats[0].commanderCard = commander
      expect(game.view(kraken).power).toBe(base('Stormsurge Kraken') + 2)
      expect(game.view(kraken).toughness).toBe(base('Stormsurge Kraken', 'toughness') + 2)
      attack(game, 'kraken')
      drain(game)
      runTo(game, 'declareBlockers')
      block(game, 'giant', 'kraken')
      pass(game, 1)
      pass(game, 2)
      drain(game, ['yes'])
      expect(game.seats[0].handCards.length).toBe(2)
      // Without the commander it has no draw trigger.
      const without = table(cards)
      without.put(1, 'Stormsurge Kraken', 'kraken')
      without.put(2, 'Hill Giant', 'giant')
      attack(without, 'kraken')
      drain(without)
      runTo(without, 'declareBlockers')
      block(without, 'giant', 'kraken')
      pass(without, 1)
      pass(without, 2)
      drain(without)
      expect(without.seats[0].handCards.length).toBe(0)
    })
  })
})

describe("c32a-authored-creatures-steps-casts", () => {
  // C32A: authored creatures that trigger on steps and casts (triggered mana, end step, upkeep, combat, cast), played through the rules engine.
  const NAMES = ['Groundchuck & Dirtbag', 'Crimson Honor Guard', 'Triskaidekaphile', 'Starlit Soothsayer', 'Jadar, Ghoulcaller of Nephalia',
    'Elder Spawn', 'Savanti Romero, Time\'s Exile', 'Porcelain Zealot', 'Prompto Argentum', 
    'Grizzly Bears', 'Hill Giant', 'Wrath of God', 'Lightning Bolt', 'Forest', 'Island', 'Mountain', 'Plains', 'Bilious Skulldweller', 'Goblin Piker', 'Anurid Scavenger', 'Myr Servitor', 'Sokenzan Smelter', 'Sol Ring']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }
  const endStep = (game: any, seatId = 1) => game.trigger([{ type: 'turn-end-step-begins', seatId }])
  const upkeep = (game: any, cardId: string, seatId = 1) => game.trigger([{ type: 'upkeep-begins', cardId, seatId }])
  const combat = (game: any, seatId = 1) => game.trigger([{ type: 'beginning-of-combat', seatId }])
  const base = (name: string) => Number(cards.get(name).power)

  describe('C32A Groundchuck & Dirtbag', () => {
    it('adds {G} for each land you tap for mana, not for an opponent\'s land', () => {
      const game = table(cards)
      game.put(1, 'Groundchuck & Dirtbag', 'chuck')
      for (const [seatId, id] of [[1, 'forest'], [1, 'island'], [2, 'theirs']] as const) {
        const land: any = game.put(seatId, id === 'island' ? 'Island' : 'Forest', id)
        land.landRulesDefinition = getCardLandRulesDefinition(land)
      }
      for (const seat of game.seats) seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((tapBasicLandForMana(game.seats, game.state, 1, 'forest') as any).ok).toBe(true)
      expect(game.seats[0].manaCounters.green).toBe(2)
      expect((tapBasicLandForMana(game.seats, game.state, 1, 'island') as any).ok).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(1)
      expect(game.seats[0].manaCounters.green).toBe(3)
      game.state.prioritySeatId = 2
      expect((tapBasicLandForMana(game.seats, game.state, 2, 'theirs') as any).ok).toBe(true)
      expect(game.seats[1].manaCounters.green).toBe(1)
    })
  })

  describe('C32A Crimson Honor Guard', () => {
    it('deals 4 damage to the player whose end step it is unless they control a commander', () => {
      const game = table(cards)
      game.put(1, 'Crimson Honor Guard', 'guard')
      endStep(game, 1)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(16)
      endStep(game, 2)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(16)
      game.seats[1].commanderCard = game.put(2, 'Hill Giant', 'commander')
      endStep(game, 2)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(16)
      game.seats[0].commanderCard = game.put(1, 'Grizzly Bears', 'mine')
      endStep(game, 1)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(16)
    })
  })

  describe('C32A Triskaidekaphile', () => {
    it('wins the game at your upkeep with exactly thirteen cards in hand, not with twelve or fourteen', () => {
      const game = table(cards)
      game.put(1, 'Triskaidekaphile', 'tris')
      for (let index = 0; index < 12; index += 1) game.put(1, 'Island', `held-${index}`, 'handCards')
      upkeep(game, 'tris')
      expect(game.state.stack.length).toBe(0)
      game.put(1, 'Island', 'held-12', 'handCards')
      upkeep(game, 'tris')
      drain(game)
      expect(game.state.gameOver).toBe(true)
      expect(game.state.winnerSeatId).toBe(1)
      const other = table(cards)
      other.put(1, 'Triskaidekaphile', 'tris')
      for (let index = 0; index < 14; index += 1) other.put(1, 'Island', `held-${index}`, 'handCards')
      upkeep(other, 'tris')
      expect(other.state.stack.length).toBe(0)
      expect(other.view(other.onBattlefield(1, 'tris'))).toBeTruthy()
    })

    it('draws a card for {3}{U}', () => {
      const game = table(cards)
      game.put(1, 'Triskaidekaphile', 'tris')
      const library = game.seats[0].mainDeck.length
      const result = game.activate('tris')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].mainDeck.length).toBe(library - 1)
    })
  })

  describe('C32A Starlit Soothsayer', () => {
    it('surveils 1 at your end step only if you gained or lost life this turn', () => {
      const game = table(cards)
      game.put(1, 'Starlit Soothsayer', 'sooth')
      endStep(game)
      expect(game.state.stack.length).toBe(0)
      game.state.lifeGainedBySeatThisTurn = { 2: 3 }
      endStep(game)
      expect(game.state.stack.length).toBe(0)
      game.state.lifeGainedBySeatThisTurn = { 1: 3 }
      endStep(game)
      expect(game.state.stack.length).toBe(1)
      game.state.stack = []
      endStep(game, 2)
      expect(game.state.stack.length).toBe(0)
      game.state.lifeGainedBySeatThisTurn = {}
      game.state.lifeLostBySeatThisTurn = { 1: 2 }
      endStep(game)
      expect(game.state.stack.length).toBe(1)
      expect(game.state.stack[0].sourceCardId).toBe('sooth')
    })
  })

  describe('C32A Jadar, Ghoulcaller of Nephalia', () => {
    it('creates a decayed Zombie at your end step only while you control no creature with decayed', () => {
      const game = table(cards)
      game.put(1, 'Jadar, Ghoulcaller of Nephalia', 'jadar')
      endStep(game, 2)
      expect(game.state.stack.length).toBe(0)
      endStep(game)
      drain(game)
      const zombies = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie')
      expect(zombies.length).toBe(1)
      expect(game.view(zombies[0]).keywords).toContain('Decayed')
      endStep(game)
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('C32A Elder Spawn', () => {
    it('sacrifices an Island at your upkeep, or is sacrificed and deals 6 damage to you', () => {
      const game = table(cards)
      game.put(1, 'Elder Spawn', 'spawn')
      game.put(1, 'Island', 'island')
      upkeep(game, 'spawn')
      drain(game, ['island'])
      expect(game.onBattlefield(1, 'island')).toBeUndefined()
      expect(game.onBattlefield(1, 'spawn')).toBeTruthy()
      expect(game.seats[0].lifeTotal).toBe(20)
      upkeep(game, 'spawn')
      drain(game, [''])
      expect(game.onBattlefield(1, 'spawn')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(14)
    })

    it('can\'t be blocked by red creatures, but can be blocked by others', () => {
      const game = table(cards)
      game.put(1, 'Elder Spawn', 'spawn')
      game.put(2, 'Goblin Piker', 'piker')
      game.put(2, 'Grizzly Bears', 'bears')
      game.state.step = 'declareBlockers'
      game.state.activeSeatId = 1
      game.state.attackers = [{ cardId: 'spawn', defenderSeatId: 2 }]
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareBlocker(game.seats, game.state, 2, 'piker', 'spawn') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'bears', 'spawn') as any).ok).toBe(true)
    })
  })

  describe('C32A Savanti Romero, Time\'s Exile', () => {
    it('adds a counter at the beginning of your combat, then draws and loses life for the counters on it', () => {
      const game = table(cards)
      const savanti = game.put(1, 'Savanti Romero, Time\'s Exile', 'savanti')
      combat(game, 2)
      expect(game.state.stack.length).toBe(0)
      combat(game)
      drain(game)
      expect(game.view(savanti).power).toBe(base('Savanti Romero, Time\'s Exile') + 1)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(19)
      combat(game)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(3)
      expect(game.seats[0].lifeTotal).toBe(17)
    })
  })

  describe('C32A Porcelain Zealot', () => {
    it('gives target creature you control +1/+1 at the beginning of your combat', () => {
      const game = table(cards)
      game.put(1, 'Porcelain Zealot', 'zealot')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const theirs = game.put(2, 'Hill Giant', 'theirs')
      combat(game)
      drain(game, ['bears'])
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 1)
      expect(game.view(bears).toughness).toBe(Number(cards.get('Grizzly Bears').toughness) + 1)
      expect(game.view(theirs).power).toBe(base('Hill Giant'))
      const toxic = game.put(1, 'Bilious Skulldweller', 'toxic')
      combat(game)
      drain(game, ['toxic'])
      expect(game.view(toxic).power).toBe(base('Bilious Skulldweller') + 2)
      expect(game.view(toxic).toughness).toBe(Number(cards.get('Bilious Skulldweller').toughness) + 2)
    })
  })

  describe('C32A Prompto Argentum', () => {
    it('creates a Treasure when you cast a noncreature spell with at least four mana spent, not a cheaper one or a creature', () => {
      const game = table(cards)
      game.put(1, 'Prompto Argentum', 'prompto')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(0)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(0)
      expect(game.cast(1, 'Wrath of God', 'wrath').ok).toBe(true)
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(1)
    })
  })

  describe('C32A Anurid Scavenger', () => {
    it('puts a card from your graveyard on the bottom of your library at your upkeep, or is sacrificed', () => {
      const game = table(cards)
      game.put(1, 'Anurid Scavenger', 'scavenger')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      upkeep(game, 'scavenger')
      drain(game, ['giant'])
      expect(game.onBattlefield(1, 'scavenger')).toBeTruthy()
      expect(game.seats[0].graveyardCards.length).toBe(0)
      expect(game.seats[0].mainDeck[0].id).toBe('giant')
      upkeep(game, 'scavenger')
      drain(game)
      expect(game.onBattlefield(1, 'scavenger')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('scavenger')
    })
  })

  describe('C32A Myr Servitor', () => {
    it('returns every Myr Servitor from every graveyard to the battlefield at your upkeep, and no other card', () => {
      const game = table(cards)
      game.put(1, 'Myr Servitor', 'servitor')
      game.put(1, 'Myr Servitor', 'mine-dead', 'graveyardCards')
      game.put(2, 'Myr Servitor', 'theirs-dead', 'graveyardCards')
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      upkeep(game, 'servitor')
      drain(game)
      expect(game.onBattlefield(1, 'mine-dead')).toBeTruthy()
      expect(game.onBattlefield(2, 'theirs-dead')).toBeTruthy()
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['giant'])
    })
  })

  describe('C32A Sokenzan Smelter', () => {
    it('may pay {1} and sacrifice an artifact at the beginning of your combat to create a 3/1 hasty Construct', () => {
      const game = table(cards)
      game.put(1, 'Sokenzan Smelter', 'smelter')
      combat(game)
      drain(game)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      game.put(1, 'Sol Ring', 'ring')
      combat(game, 2)
      expect(game.state.stack.length).toBe(0)
      combat(game)
      drain(game, ['decline'])
      expect(game.onBattlefield(1, 'ring')).toBeTruthy()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Construct').length).toBe(0)
      combat(game)
      drain(game, ['pay', 'ring'])
      expect(game.onBattlefield(1, 'ring')).toBeUndefined()
      const construct = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Construct')
      expect(construct).toBeTruthy()
      const view = game.view(construct)
      expect([view.power, view.toughness]).toEqual([3, 1])
      expect(view.keywords).toContain('Haste')
      expect(view.typeLine).toMatch(/Artifact Creature/)
    })
  })
})

describe("c32b-authored-creatures-steps-casts", () => {
  // C32B: authored creatures with combat, end-step, cast, cycle, expend and target triggers, played through the rules engine.
  const NAMES = ['Doc Ock, Evil Inventor', 'Skizzik', 'Valiant Rescuer', 'Byway Barterer', 'Willbreaker', 'Eshki Dragonclaw',
    'Kratos, God of War', 'Giant Ankheg', 'Ichor Synthesizer', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Lightning Bolt', 'Island', 'Forest', 'Erhnam Djinn', 'Boromir, Warden of the Tower', 'First Responder',
    'Raff, Weatherlight Stalwart', 'Giltspire Avenger', 'Ornithopter', 'Wall of Omens']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }
  const endStep = (game: any, seatId = 1) => game.trigger([{ type: 'turn-end-step-begins', seatId }])
  const combat = (game: any, seatId = 1) => game.trigger([{ type: 'beginning-of-combat', seatId }])
  const tokens = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('C32B Doc Ock, Evil Inventor', () => {
    it('turns a noncreature artifact you control into an 8/8 Robot Villain artifact creature at the beginning of your combat', () => {
      const game = table(cards)
      game.put(1, 'Doc Ock, Evil Inventor', 'ock')
      combat(game)
      expect(game.state.stack.length).toBe(0)
      const ring = game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Grizzly Bears', 'bears')
      combat(game, 2)
      expect(game.state.stack.length).toBe(0)
      combat(game)
      drain(game)
      const view = game.view(ring)
      expect([view.power, view.toughness]).toEqual([8, 8])
      expect(view.typeLine).toMatch(/Artifact Creature/)
      expect(view.typeLine).toMatch(/Robot Villain/)
      expect(game.state.continuousEffects.some((effect: any) => effect.duration === 'permanent')).toBe(true)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(Number(cards.get('Grizzly Bears').power))
    })
  })

  describe('C32B Skizzik', () => {
    it('is sacrificed at the beginning of the end step unless it was kicked', () => {
      const plain = table(cards)
      expect(plain.cast(1, 'Skizzik', 'skizzik').ok).toBe(true)
      plain.resolve()
      expect(plain.onBattlefield(1, 'skizzik')).toBeTruthy()
      endStep(plain)
      drain(plain)
      expect(plain.onBattlefield(1, 'skizzik')).toBeUndefined()
      const kicked = table(cards)
      const cast = kicked.cast(1, 'Skizzik', 'skizzik', {}, { costs: { optional: ['kicker'] } })
      expect(cast.ok, cast.error).toBe(true)
      kicked.resolve()
      endStep(kicked)
      drain(kicked)
      expect(kicked.onBattlefield(1, 'skizzik')).toBeTruthy()
    })
  })

  describe('C32B Valiant Rescuer', () => {
    it('creates a 1/1 Human Soldier the first time each turn you cycle a card, not for an opponent', () => {
      const game = table(cards)
      game.put(1, 'Valiant Rescuer', 'rescuer')
      game.trigger([{ type: 'card-cycled', cardId: 'x', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'card-cycled', cardId: 'x', seatId: 1 }])
      drain(game)
      game.trigger([{ type: 'card-cycled', cardId: 'y', seatId: 1 }])
      drain(game)
      expect(tokens(game, 1, 'Human Soldier').length).toBe(1)
      expect(game.view(tokens(game, 1, 'Human Soldier')[0]).power).toBe(1)
    })
  })

  describe('C32B Byway Barterer', () => {
    it('may discard your hand when you expend 4, and if you do, draws two cards', () => {
      const declined = table(cards)
      declined.put(1, 'Byway Barterer', 'barterer')
      for (let index = 0; index < 3; index += 1) declined.put(1, 'Island', `held-${index}`, 'handCards')
      declined.trigger([{ type: 'mana-expended', seatId: 2, amount: 4 }])
      expect(declined.state.stack.length).toBe(0)
      declined.trigger([{ type: 'mana-expended', seatId: 1, amount: 4 }])
      drain(declined, ['no'])
      expect(declined.seats[0].handCards.length).toBe(3)
      const accepted = table(cards)
      accepted.put(1, 'Byway Barterer', 'barterer')
      for (let index = 0; index < 3; index += 1) accepted.put(1, 'Island', `held-${index}`, 'handCards')
      accepted.trigger([{ type: 'mana-expended', seatId: 1, amount: 4 }])
      drain(accepted, ['yes'])
      expect(accepted.seats[0].graveyardCards.length).toBe(3)
      expect(accepted.seats[0].handCards.length).toBe(2)
    })
  })

  describe('C32B Willbreaker', () => {
    it('gains control of an opponent\'s creature that a spell or ability you control targets, not your own or an opponent\'s targeting', () => {
      const game = table(cards)
      game.put(1, 'Willbreaker', 'willbreaker')
      game.put(2, 'Hill Giant', 'theirs')
      game.put(1, 'Grizzly Bears', 'mine')
      game.trigger([{ type: 'ability-targeted', cardId: 'x', targetCardId: 'theirs', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'ability-targeted', cardId: 'x', targetCardId: 'mine', seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'spell-targeted', cardId: 'x', targetCardId: 'theirs', seatId: 1 }])
      drain(game)
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('theirs')
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
    })
  })

  describe('C32B Eshki Dragonclaw', () => {
    it('draws a card and gets two counters at your combat only if you cast both a creature and a noncreature spell this turn', () => {
      const game = table(cards)
      const eshki = game.put(1, 'Eshki Dragonclaw', 'eshki')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      combat(game)
      expect(game.state.stack.length).toBe(0)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      combat(game, 2)
      expect(game.state.stack.length).toBe(0)
      combat(game)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.view(eshki).power).toBe(Number(cards.get('Eshki Dragonclaw').power) + 2)
    })
  })

  describe('C32B Kratos, God of War', () => {
    it('deals damage to each player at their end step for each creature they control that didn\'t attack, and gives all creatures haste', () => {
      const game = table(cards)
      const kratos = game.put(1, 'Kratos, God of War', 'kratos')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Hill Giant', 'giant-2')
      expect(game.view(bears).keywords).toContain('Haste')
      expect(game.view(game.onBattlefield(2, 'giant')).keywords).toContain('Haste')
      game.state.attackedCardIdsThisTurn = ['bears']
      endStep(game, 1)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(19)
      endStep(game, 2)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.view(kratos).keywords).toContain('Double strike')
    })
  })

  describe('C32B Giant Ankheg', () => {
    it('gives your other creatures trample and ward {2}, but not itself again nor an opponent\'s creatures', () => {
      const game = table(cards)
      game.put(1, 'Giant Ankheg', 'ankheg')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const theirs = game.put(2, 'Hill Giant', 'theirs')
      expect(game.view(bears).keywords).toContain('Trample')
      expect(game.view(bears).grantedWardAmounts).toEqual([2])
      expect(game.view(theirs).keywords).not.toContain('Trample')
      expect(game.view(theirs).grantedWardAmounts ?? []).toEqual([])
      expect(game.view(game.onBattlefield(1, 'ankheg')).grantedWardAmounts ?? []).toEqual([])
    })
  })

  describe('C32B Ichor Synthesizer', () => {
    it('gets an oil counter for each noncreature spell you cast, and +2/+0 and can\'t be blocked with four of them', () => {
      const game = table(cards)
      const synth = game.put(1, 'Ichor Synthesizer', 'synth')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(synth.counters?.oil ?? 0).toBe(0)
      for (let index = 0; index < 4; index += 1) {
        expect(game.view(synth).power).toBe(Number(cards.get('Ichor Synthesizer').power) + (index >= 4 ? 2 : 0))
        expect(game.cast(1, 'Lightning Bolt', `bolt-${index}`, { targetSeatId: 2 }).ok).toBe(true)
        drain(game)
      }
      expect(game.view(synth).power).toBe(Number(cards.get('Ichor Synthesizer').power) + 2)
      expect(game.view(synth).keywords).toContain('Can\'t be blocked')
    })
  })

  describe('C32B Erhnam Djinn', () => {
    it('gives target non-Wall creature an opponent controls forestwalk at your upkeep, never your own or a Wall', () => {
      const game = table(cards)
      game.put(1, 'Erhnam Djinn', 'djinn')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Wall of Omens', 'wall')
      const giant = game.put(2, 'Hill Giant', 'giant')
      game.trigger([{ type: 'upkeep-begins', cardId: 'djinn', seatId: 1 }])
      drain(game)
      expect(game.view(giant).keywords).toContain('Forestwalk')
      expect(game.view(game.onBattlefield(2, 'wall')).keywords).not.toContain('Forestwalk')
      expect(game.view(game.onBattlefield(1, 'mine')).keywords).not.toContain('Forestwalk')
      expect(game.state.continuousEffects.some((effect: any) => effect.duration === 'untilControllerNextTurn')).toBe(true)
    })
  })

  describe('C32B Boromir, Warden of the Tower', () => {
    it('counters a spell an opponent casts with no mana spent, not one cast with mana nor your own', () => {
      const game = table(cards)
      game.put(1, 'Boromir, Warden of the Tower', 'boromir')
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(17)
      game.state.activeSeatId = 2
      const thopter = game.cast(2, 'Ornithopter', 'thopter')
      expect(thopter.ok, thopter.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(2, 'thopter')).toBeUndefined()
      expect(game.ids(game.seats[1].graveyardCards)).toContain('thopter')
      game.state.activeSeatId = 1
      expect(game.cast(1, 'Ornithopter', 'mine').ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
    })

    it('can be sacrificed to give your creatures indestructible until end of turn', () => {
      const game = table(cards)
      game.put(1, 'Boromir, Warden of the Tower', 'boromir')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const result = game.activate('boromir')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'boromir')).toBeUndefined()
      expect(game.view(bears).keywords).toContain('Indestructible')
    })
  })

  describe('C32B First Responder', () => {
    it('may return another creature you control to hand at your end step and gets counters equal to its power', () => {
      const game = table(cards)
      const responder = game.put(1, 'First Responder', 'responder')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'theirs')
      endStep(game, 2)
      expect(game.state.stack.length).toBe(0)
      endStep(game)
      game.resolve()
      expect((game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id).sort()).toEqual(['bears'])
      drain(game, [''])
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.view(responder).power).toBe(Number(cards.get('First Responder').power))
      endStep(game)
      drain(game, ['bears'])
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
      expect(game.view(responder).power).toBe(Number(cards.get('First Responder').power) + Number(cards.get('Grizzly Bears').power))
    })
  })

  describe('C32B Raff, Weatherlight Stalwart', () => {
    it('may tap two untapped creatures when you cast an instant to draw a card, and pumps your team for {3}{W}{W}', () => {
      const game = table(cards)
      const raff = game.put(1, 'Raff, Weatherlight Stalwart', 'raff')
      expect(game.cast(1, 'Lightning Bolt', 'bolt-1', { targetSeatId: 2 }).ok).toBe(true)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      drain(game)
      expect(game.seats[0].handCards.length).toBe(0)
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Lightning Bolt', 'bolt-2', { targetSeatId: 2 }).ok).toBe(true)
      drain(game, ['no'])
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.cast(1, 'Lightning Bolt', 'bolt-3', { targetSeatId: 2 }).ok).toBe(true)
      drain(game, ['yes', 'raff,bears'])
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.onBattlefield(1, 'raff').rotation).not.toBe(0)
      expect(game.onBattlefield(1, 'bears').rotation).not.toBe(0)
      const result = game.activate('raff')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.view(raff).power).toBe(Number(cards.get('Raff, Weatherlight Stalwart').power) + 1)
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Vigilance')
    })
  })

  describe('C32B Giltspire Avenger', () => {
    it('destroys a creature that dealt damage to you this turn, not one that did not', () => {
      const game = table(cards)
      game.put(1, 'Giltspire Avenger', 'avenger')
      game.put(2, 'Grizzly Bears', 'hitter')
      game.put(2, 'Hill Giant', 'bystander')
      game.state.damageTrackingTurnNumber = game.state.turnNumber
      game.state.damageSourceCardIdsBySeatThisTurn = { 1: ['hitter'] }
      expect(game.activate('avenger', { targetCardId: 'bystander' }).ok).toBe(false)
      const result = game.activate('avenger', { targetCardId: 'hitter' })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(2, 'hitter')).toBeUndefined()
      expect(game.onBattlefield(2, 'bystander')).toBeTruthy()
    })
  })
})

describe("c33a-authored-auras", () => {
  // C33A: authored Auras (face form): protection grants, +N/+N with keywords, a draw as it enters, ward, a granted poisonous, a targeted entry pump.
  let cards: Map<string, any>
  const NAMES = ['Red Ward', 'Blue Ward', 'Black Ward', 'Green Ward', 'White Ward', 'Super Strength', 'Snake Cult Initiation', 'Due Diligence', 'Ordeal of Thassa', 'Ordeal of Heliod', 'Ordeal of Purphoros', 'Arachnus Web', 'Warbriar Blessing', 'Pitiless Fists',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Llanowar Elves', 'Lightning Bolt']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const keywords = (game: any, id: string) => game.view(find(game, id)).keywords
  const aura = (game: any, seatId: number, name: string, host: string, id = `aura-${name}-${host}`) => {
    const card = game.put(seatId, name, id)
    card.attachedToCardId = host
    return card
  }
  const protectedFrom = (game: any, hostId: string, sourceId: string) => {
    const host = find(game, hostId)
    const source = find(game, sourceId)
    return isProtectedFromCard(game.view(host), source, game.view(source))
  }
  const drain = (game: any, answer = 'yes') => {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) game.answer(choice.chooserSeatId, { value: answer })
      else game.resolve()
    }
  }

  describe('C33A casting', () => {
    it('casts each Aura on a creature for its mana cost and refuses a land', () => {
      const costs: Record<string, any> = { 'Red Ward': { white: 1 }, 'Blue Ward': { white: 1 }, 'Black Ward': { white: 1 }, 'Green Ward': { white: 1 }, 'White Ward': { white: 1 },
        'Super Strength': { green: 1, colorless: 4 }, 'Snake Cult Initiation': { black: 1, colorless: 3 }, 'Due Diligence': { white: 1, colorless: 2 } }
      for (const [name, cost] of Object.entries(costs)) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(1, 'Island', 'island')
        expect(game.cast(1, name, 'bad', { targetCardId: 'island' }).ok, name).toBe(false)
        const before = structuredClone(game.seats[0].manaCounters)
        const result = game.cast(1, name, 'aura', { targetCardId: 'bears' })
        expect(result.ok, `${name}: ${result.error}`).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
        game.resolve()
        drain(game)
        expect(find(game, 'aura')?.attachedToCardId, name).toBe('bears')
      }
    })
  })

  describe('C33A color wards', () => {
    it('gives the enchanted creature protection from exactly one color', () => {
      const coloredTo: Record<string, string> = { 'Red Ward': 'R', 'Blue Ward': 'U', 'Black Ward': 'B', 'Green Ward': 'G', 'White Ward': 'W' }
      for (const [name, color] of Object.entries(coloredTo)) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'host')
        const source = game.put(2, 'Hill Giant', 'src')
        const other = game.put(2, 'Hill Giant', 'other')
        source.colors = [color]
        other.colors = [color === 'R' ? 'G' : 'R']
        expect(protectedFrom(game, 'host', 'src'), name).toBe(false)
        aura(game, 1, name, 'host')
        expect(protectedFrom(game, 'host', 'src'), name).toBe(true)
        expect(protectedFrom(game, 'host', 'other'), name).toBe(false)
      }
    })
  })

  describe('C33A Super Strength', () => {
    it('gives +4/+4, trample and ward {1} to the enchanted creature only', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      aura(game, 1, 'Super Strength', 'bears')
      expect(stats(game, 'bears')).toEqual([6, 6])
      expect(keywords(game, 'bears')).toContain('Trample')
      expect(game.view(find(game, 'bears')).grantedWardAmounts).toEqual([1])
      expect(game.view(find(game, 'giant')).grantedWardAmounts ?? []).toEqual([])
      expect(stats(game, 'giant')).toEqual([3, 3])
      expect(keywords(game, 'giant')).not.toContain('Trample')
    })
  })

  describe('C33A Snake Cult Initiation', () => {
    // Real combat: the attackers deal damage to the defending player or to a blocker in the combat damage step.
    const combat = (game: any, attackers: string[], blocks: Record<string, string> = {}) => {
      game.state.step = 'declareAttackers'
      game.state.attackers = []
      game.state.blockers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      for (const id of attackers) {
        const result: any = declareAttacker(game.seats, game.state, 1, id, 2)
        expect(result.ok, result.error).toBe(true)
      }
      for (const [blocker, attacker] of Object.entries(blocks)) {
        game.state.blockers.push({ blockerCardId: blocker, attackerCardId: attacker, cardId: blocker, blockedCardId: attacker, seatId: 2 })
      }
      game.state.step = 'combatDamage'
      const result: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      if (result.turnState) Object.assign(game.state, result.turnState)
    }
    it('gives three poison counters for combat damage dealt to a player by the enchanted creature, not for other creatures', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      aura(game, 1, 'Snake Cult Initiation', 'bears')
      combat(game, ['giant'])
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[1].poisonCounters ?? 0).toBe(0)
      combat(game, ['bears'])
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(15)
      expect(game.seats[1].poisonCounters).toBe(3)
      expect(game.seats[0].poisonCounters ?? 0).toBe(0)
    })
  })

  describe('C33A Due Diligence', () => {
    it('pumps another creature you control until end of turn and the enchanted creature for as long as it stays', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      expect(game.cast(1, 'Due Diligence', 'aura', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      // Only the creature you control other than the enchanted one is a legal target.
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value)
      expect(options).toEqual(['giant'])
      game.answer(1, { value: 'giant' })
      drain(game)
      expect(stats(game, 'giant')).toEqual([5, 5])
      expect(keywords(game, 'giant')).toContain('Vigilance')
      expect(stats(game, 'angel')).toEqual([4, 4])
      // The enchanted creature has the Aura's bonus.
      expect(keywords(game, 'bears')).toContain('Vigilance')
      expect(stats(game, 'bears')).toEqual([4, 4])
      expect(keywords(game, 'bears')).toContain('Vigilance')
    })
  })

  // Declares attackers as the game does and passes priority in the declare attackers step: the attack triggers go on the stack.
  const attack = (game: any, ids: string[], defender = 2) => {
    game.state.step = 'declareAttackers'
    game.state.attackers = []
    game.state.blockers = []
    delete game.state.attackersFinalized
    refreshBattlefieldRuleEffects(game.seats, game.state)
    for (const id of ids) {
      const result: any = declareAttacker(game.seats, game.state, game.state.activeSeatId, id, defender)
      expect(result.ok, result.error).toBe(true)
    }
    // Every player passes priority: the attack triggers are queued, then wait on the stack.
    game.state.passedPrioritySeatIds = []
    for (const seatId of [game.state.activeSeatId, defender]) {
      const next: any = passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities)
      expect(next.ok, next.error).toBe(true)
      if (next.turnState) { for (const key of Object.keys(game.state)) delete game.state[key]; Object.assign(game.state, next.turnState) }
    }
  }
  describe('C33A Ordeals', () => {
    const untap = (game: any) => game.seats.forEach((seat: any) => seat.battlefieldCards.forEach((card: any) => { card.rotation = 0 }))
    const counters = (game: any, id: string) => getCounterAmount(find(game, id), '+1/+1')
    const run = (name: string, answers: any = {}) => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      aura(game, 1, name, 'bears', 'ordeal')
      attack(game, ['giant'])
      expect(game.state.stack).toHaveLength(0)
      for (const expected of [1, 2]) {
        untap(game)
        attack(game, ['bears'])
        drain(game)
        expect(counters(game, 'bears')).toBe(expected)
        expect(find(game, 'ordeal')?.attachedToCardId).toBe('bears')
      }
      untap(game)
      attack(game, ['bears'])
      drain(game, answers.value)
      expect(counters(game, 'bears')).toBe(3)
      expect(find(game, 'ordeal')).toBeUndefined()
      expect(game.seats[0].graveyardCards.some((card: any) => card.id === 'ordeal')).toBe(true)
      return game
    }
    it('Ordeal of Thassa draws two cards when it is sacrificed at three counters', () => {
      const game = run('Ordeal of Thassa')
      expect(game.seats[0].handCards).toHaveLength(2)
    })
    it('Ordeal of Heliod gains 10 life when it is sacrificed at three counters', () => {
      const game = run('Ordeal of Heliod')
      expect(game.seats[0].lifeTotal).toBe(30)
    })
    it('Ordeal of Purphoros deals 3 damage to any target when it is sacrificed at three counters', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Serra Angel', 'angel')
      aura(game, 1, 'Ordeal of Purphoros', 'bears', 'ordeal')
      for (const expected of [1, 2]) {
        untap(game)
        attack(game, ['bears'])
        drain(game)
        expect(counters(game, 'bears')).toBe(expected)
      }
      untap(game)
      attack(game, ['bears'])
      game.resolve()
      expect(counters(game, 'bears')).toBe(3)
      expect(find(game, 'ordeal')).toBeUndefined()
      const choice = game.state.pendingKeywordChoice
      expect(choice).toBeTruthy()
      const options = choice.decision.options
      const player = options.find((option: any) => option.value === '2' || /(?:Seat|Player) 2/i.test(option.label)) ?? options[0]
      game.answer(1, { value: player.value })
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(find(game, 'angel').damageMarked ?? 0).toBe(0)
    })
  })

  describe('C33A Arachnus Web', () => {
    // From the postcombat main phase into the end step: its triggers go on the stack.
    const endStep = (game: any) => {
      game.state.step = 'postcombatMain'
      game.state.activeSeatId = 1
      const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(next.ok, next.error).toBe(true)
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, next.turnState)
    }
    it("stops the enchanted creature attacking and blocking and is destroyed at an end step once its power is 4 or more", () => {
      const game = table()
      game.put(1, 'Hill Giant', 'host')
      game.put(2, 'Serra Angel', 'angel')
      aura(game, 1, 'Arachnus Web', 'host', 'web')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.state.step = 'declareAttackers'
      expect((declareAttacker(game.seats, game.state, 1, 'host', 2) as any).ok).toBe(false)
      // Power 3: the Aura stays through the end step.
      endStep(game)
      drain(game)
      expect(find(game, 'web')).toBeTruthy()
      // Power 4: the Aura is destroyed.
      find(game, 'host').plusOneCounters = 1
      endStep(game)
      drain(game)
      expect(find(game, 'web')).toBeUndefined()
    })
  })

  describe('C33A Warbriar Blessing and Pitiless Fists', () => {
    const play = (name: string, target: string | null) => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      expect(game.cast(1, name, 'aura', { targetCardId: 'giant' }).ok, name).toBe(false)
      expect(game.cast(1, name, 'aura', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      if (target) game.answer(1, { value: target })
      drain(game)
      return game
    }
    it('Warbriar Blessing: the enchanted creature fights up to one opposing creature and gets +0/+2', () => {
      const game = play('Warbriar Blessing', 'giant')
      expect(stats(game, 'bears')).toEqual([2, 4])
      expect(find(game, 'bears').damageMarked).toBe(3)
      expect(find(game, 'giant').damageMarked).toBe(2)
    })
    it('Pitiless Fists: the enchanted creature fights up to one opposing creature and gets +2/+2', () => {
      const game = play('Pitiless Fists', 'giant')
      expect(stats(game, 'bears')).toEqual([4, 4])
      expect(find(game, 'bears').damageMarked).toBe(3)
      expect(find(game, 'giant')).toBeUndefined()
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('giant')
    })
  })
})
