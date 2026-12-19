// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getPlayerStatics } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell as __imp_0_castSpell } from '../server/rules-casting.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { castSpell as __imp_1_castSpell } from '../server/rules-engine.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { table } from './support/c3-table'
import { advance, attack, attackAs, block, dealCombatDamage, drain, finishBlocks, offered, pass, ready, runTo } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("c35a-authored-creatures-combat", () => {
  // C35A: authored creatures with attack and combat damage triggers, played through the rules engine.
  const NAMES = ['Smellerbee, Rebel Fighter', 'Sage-Eye Avengers', 'Nimbus Champion', 'Terror of Towashi', 'Auron, Venerated Guardian',
    'Kappa Tech-Wrecker', 'Blind Zealot', 'Bloodhall Priest', 'Killmonger, Ruthless Usurper', 'Gemini Engine', 'Ayara\'s Oathsworn', 'Grizzly Bears', 'Hill Giant', 'Walking Corpse', 'Llanowar Elves', 'Warrior en-Kor', 'Sol Ring', 'Pacifism', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Like `drain`, and a pending library search takes its first candidate.
  function drainSearch(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const found = resolveLandcycling(searching, searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        game.answer(choice.chooserSeatId, { value: queue.shift() ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }

  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])

  describe('C35A Smellerbee', () => {
    it('gives other creatures haste and draws per attacker after discarding the hand', () => {
      const game = table(cards)
      game.put(1, 'Smellerbee, Rebel Fighter', 'bee')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(bears).keywords).toContain('Haste')
      expect(game.view(game.onBattlefield(1, 'bee')).keywords).not.toContain('Haste')
      game.put(1, 'Island', 'h1', 'handCards')
      game.put(1, 'Island', 'h2', 'handCards')
      attack(game, 'bee', 'bears')
      drain(game, ['yes'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.seats[0].handCards.length).toBe(2)
    })
    it('keeps the hand when declined', () => {
      const game = table(cards)
      game.put(1, 'Smellerbee, Rebel Fighter', 'bee')
      game.put(1, 'Island', 'h1', 'handCards')
      attack(game, 'bee')
      drain(game, ['no'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['h1'])
    })
  })

  describe('C35A power-limited bounce', () => {
    it('Sage-Eye Avengers returns a creature only with less power than itself', () => {
      const run = (target: string) => {
        const game = table(cards)
        game.put(1, 'Sage-Eye Avengers', 'sage')
        game.put(2, target, 'victim')
        attack(game, 'sage')
        drain(game, ['victim', 'yes'])
        return game
      }
      expect(run('Grizzly Bears').ids(run('Grizzly Bears').seats[1].handCards)).toEqual(['victim'])
      const sage = base('Sage-Eye Avengers')
      expect(sage).toBeGreaterThan(base('Hill Giant'))
      const equal = table(cards)
      const avengers = equal.put(1, 'Sage-Eye Avengers', 'sage')
      avengers.plusOneCounters = 0
      const big = equal.put(2, 'Hill Giant', 'victim')
      big.plusOneCounters = 10
      attack(equal, 'sage')
      drain(equal, ['victim', 'yes'])
      expect(equal.ids(equal.seats[1].battlefieldCards)).toEqual(['victim'])
    })
    it('Nimbus Champion counts the Warriors you control', () => {
      const run = (warriors: number) => {
        const game = table(cards)
        game.put(1, 'Nimbus Champion', 'champ')
        for (let i = 0; i < warriors; i += 1) game.put(1, 'Warrior en-Kor', `w${i}`)
        game.put(2, 'Hill Giant', 'victim')
        attack(game, 'champ')
        drain(game, ['victim', 'yes'])
        return game
      }
      expect(run(3).ids(run(3).seats[1].handCards)).toEqual(['victim'])
      expect(run(1).ids(run(1).seats[1].battlefieldCards)).toEqual(['victim'])
    })
  })

  describe('C35A Terror of Towashi', () => {
    it('pays {3}{B} to return a creature card as a Phyrexian, and only then', () => {
      const run = (answers: string[]) => {
        const game = table(cards)
        game.put(1, 'Terror of Towashi', 'terror')
        game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
        attack(game, 'terror')
        game.resolve()
        Object.assign(game.seats[0].manaCounters, { colorless: 3, black: 1 })
        drain(game, answers)
        return game
      }
      const paid = run(['pay', 'dead'])
      expect(paid.ids(paid.seats[0].battlefieldCards)).toContain('dead')
      expect(paid.view(paid.onBattlefield(1, 'dead')).typeLine).toContain('Phyrexian')
      const declined = run(['decline'])
      expect(declined.ids(declined.seats[0].graveyardCards)).toEqual(['dead'])
    })
  })

  describe('C35A Auron', () => {
    it('grows and exiles a defending creature with lesser power until it leaves', () => {
      const game = table(cards)
      const auron = game.put(1, 'Auron, Venerated Guardian', 'auron')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      attack(game, 'auron')
      drain(game, ['bears'])
      expect(auron.plusOneCounters).toBe(1)
      expect(game.ids(game.seats[1].exileCards)).toEqual(['bears'])
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['giant'])
    })
  })

  describe('C35A Auron limits', () => {
    it('cannot exile a creature whose power is not less than its own', () => {
      const game = table(cards)
      const auron = game.put(1, 'Auron, Venerated Guardian', 'auron')
      const big = game.put(2, 'Hill Giant', 'giant')
      big.plusOneCounters = 6
      attack(game, 'auron')
      drain(game, ['giant'])
      expect(auron.plusOneCounters).toBe(1)
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['giant'])
    })
  })

  describe('C35A Kappa Tech-Wrecker', () => {
    it('enters with a deathtouch counter', () => {
      const game = table(cards)
      const cast = game.cast(1, 'Kappa Tech-Wrecker', 'kappa')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'kappa').deathtouchCounters).toBe(1)
      expect(game.view(game.onBattlefield(1, 'kappa')).keywords).toContain('Deathtouch')
    })
    it('enters with a deathtouch counter and exiles an artifact or enchantment of the damaged player', () => {
      const game = table(cards)
      const kappa = game.put(1, 'Kappa Tech-Wrecker', 'kappa')
      kappa.deathtouchCounters = 1
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'kappa')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game, ['yes', 'ring'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['ring'])
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['giant'])
    })
  })

  describe('C35A Blind Zealot', () => {
    const run = (answer: string) => {
      const game = table(cards)
      game.put(1, 'Blind Zealot', 'zealot')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'zealot')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game, ['giant', answer])
      return game
    }
    it('sacrifices itself to destroy a creature the damaged player controls', () => {
      const game = run('yes')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('zealot')
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['giant'])
    })
    it('does nothing when the sacrifice is declined', () => {
      const game = run('no')
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['zealot'])
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['giant'])
    })
  })

  describe('C35A Bloodhall Priest', () => {
    it('deals 2 damage when it enters with an empty hand, and not with a card in hand', () => {
      const empty = table(cards)
      const cast = empty.cast(1, 'Bloodhall Priest', 'priest')
      expect(cast.ok, cast.error).toBe(true)
      empty.resolve()
      drain(empty, ['2'])
      expect(empty.seats[1].lifeTotal).toBe(18)
      const held = table(cards)
      held.put(1, 'Island', 'held', 'handCards')
      const second = held.cast(1, 'Bloodhall Priest', 'priest')
      expect(second.ok, second.error).toBe(true)
      held.resolve()
      drain(held)
      expect(held.seats[1].lifeTotal).toBe(20)
    })
    it('deals 2 damage when it attacks with an empty hand', () => {
      const game = table(cards)
      game.put(1, 'Bloodhall Priest', 'priest')
      attack(game, 'priest')
      drain(game, ['2'])
      expect(game.seats[1].lifeTotal).toBe(18)
      const held = table(cards)
      held.put(1, 'Bloodhall Priest', 'priest')
      held.put(1, 'Island', 'held', 'handCards')
      attack(held, 'priest')
      drain(held)
      expect(held.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('C35A Killmonger, Ruthless Usurper', () => {
    it('gets +1/+0 per artifact the defender controls, then makes them sacrifice an artifact and makes a Treasure', () => {
      const game = table(cards)
      const killmonger = game.put(1, 'Killmonger, Ruthless Usurper', 'kill')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Sol Ring', 'ring2')
      game.put(1, 'Sol Ring', 'mine')
      attack(game, 'kill')
      drain(game)
      expect(game.view(killmonger).power).toBe(base('Killmonger, Ruthless Usurper') + 2)
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game, ['ring'])
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['ring2'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(1)
    })
  })

  describe('C35A Gemini Engine', () => {
    it('attacks with an attacking Twin of its power and toughness that is sacrificed at end of combat', () => {
      const game = table(cards)
      game.put(1, 'Gemini Engine', 'engine')
      attack(game, 'engine')
      drain(game)
      const twin = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Twin')
      expect(twin).toBeTruthy()
      expect(game.view(twin).power).toBe(base('Gemini Engine'))
      expect(game.view(twin).toughness).toBe(base('Gemini Engine', 'toughness'))
      expect(game.state.attackers.some((entry: any) => entry.cardId === twin.id)).toBe(true)
      runTo(game, 'endOfCombat')
      drain(game)
      pass(game, 1)
      pass(game, 2)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Twin')).toBe(false)
    })
  })

  describe('C35A Ayara\'s Oathsworn', () => {
    it('grows below four counters and searches on the fourth, but not above four', () => {
      const game = table(cards)
      const oathsworn = game.put(1, 'Ayara\'s Oathsworn', 'oath')
      oathsworn.plusOneCounters = 3
      attack(game, 'oath')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drainSearch(game)
      expect(oathsworn.plusOneCounters).toBe(4)
      expect(game.seats[0].handCards.length).toBe(1)
      const capped = table(cards)
      const full = capped.put(1, 'Ayara\'s Oathsworn', 'oath')
      full.plusOneCounters = 4
      attack(capped, 'oath')
      drain(capped)
      finishBlocks(capped)
      dealCombatDamage(capped)
      drainSearch(capped)
      expect(full.plusOneCounters).toBe(4)
      expect(capped.seats[0].handCards.length).toBe(0)
    })
  })
})

describe("c35b-authored-creatures-combat", () => {
  // C35B: authored creatures with attack and combat damage triggers (second group), played through the rules engine.
  const NAMES = ['Biting-Palm Ninja', 'Queen\'s Bay Paladin', 'Urdnan, Dromoka Warrior', 'Guide of Souls', 'Vengeful Villagers',
    'Twenty-Toed Toad', 'Burakos, Party Leader', 'Dark Confidant', 'Merfolk Windrobber', 'Hurska Sweet-Tooth', 'Revitalize', 'Vampire Nighthawk', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  describe('C35B Biting-Palm Ninja', () => {
    const run = (answers: string[]) => {
      const game = table(cards)
      const ninja = game.put(1, 'Biting-Palm Ninja', 'ninja')
      ninja.menaceCounters = 1
      game.put(2, 'Island', 'land', 'handCards')
      game.put(2, 'Hill Giant', 'giant', 'handCards')
      attack(game, 'ninja')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game, answers)
      return { game, ninja }
    }
    it('enters with a menace counter', () => {
      const game = table(cards)
      const cast = game.cast(1, 'Biting-Palm Ninja', 'ninja')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'ninja').menaceCounters).toBe(1)
    })
    it('removes the counter to exile a nonland card from the damaged player\'s hand', () => {
      const { game, ninja } = run(['yes', 'giant'])
      expect(ninja.menaceCounters ?? 0).toBe(0)
      expect(game.ids(game.seats[1].exileCards)).toEqual(['giant'])
      expect(game.ids(game.seats[1].handCards)).toEqual(['land'])
    })
    it('keeps the counter and the hand when declined', () => {
      const { game, ninja } = run(['no'])
      expect(ninja.menaceCounters).toBe(1)
      expect(game.ids(game.seats[1].handCards)).toEqual(['land', 'giant'])
    })
  })

  describe('C35B Queen\'s Bay Paladin', () => {
    it('returns a Vampire with a finality counter and loses life equal to its mana value', () => {
      const game = table(cards)
      game.put(1, 'Vampire Nighthawk', 'vamp', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      const cast = game.cast(1, 'Queen\'s Bay Paladin', 'paladin')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      drain(game, ['vamp'])
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('vamp')
      expect(game.onBattlefield(1, 'vamp').finalityCounters).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(20 - Number(cards.get('Vampire Nighthawk').cmc))
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['giant'])
    })
    it('does nothing without a Vampire card, and works when it attacks', () => {
      const none = table(cards)
      none.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      const cast = none.cast(1, 'Queen\'s Bay Paladin', 'paladin')
      expect(cast.ok, cast.error).toBe(true)
      none.resolve()
      drain(none)
      expect(none.seats[0].lifeTotal).toBe(20)
      const attacking = table(cards)
      attacking.put(1, 'Queen\'s Bay Paladin', 'paladin')
      attacking.put(1, 'Vampire Nighthawk', 'vamp', 'graveyardCards')
      attack(attacking, 'paladin')
      drain(attacking, ['vamp'])
      expect(attacking.ids(attacking.seats[0].battlefieldCards)).toContain('vamp')
    })
  })

  describe('C35B Urdnan, Dromoka Warrior', () => {
    it('puts a counter on a creature when it enters', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast(1, 'Urdnan, Dromoka Warrior', 'urdnan')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      drain(game, ['bears'])
      expect(bears.plusOneCounters).toBe(1)
    })
    it('gives first strike for one counter and double strike for two, and needs a counter', () => {
      const run = (counters: number) => {
        const game = table(cards)
        game.put(1, 'Urdnan, Dromoka Warrior', 'urdnan')
        const bears = game.put(1, 'Grizzly Bears', 'bears')
        bears.plusOneCounters = counters
        attack(game, 'bears')
        drain(game, ['bears'])
        return game.view(bears).keywords
      }
      expect(run(1)).toContain('First strike')
      expect(run(1)).not.toContain('Double strike')
      expect(run(2)).toContain('Double strike')
      expect(run(0)).not.toContain('First strike')
    })
  })

  describe('C35B Guide of Souls', () => {
    it('gains life and energy when another creature enters, not for itself', () => {
      const game = table(cards)
      game.put(1, 'Guide of Souls', 'guide')
      const cast = game.cast(1, 'Grizzly Bears', 'bears')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[0].energyCounters).toBe(1)
      const own = table(cards)
      const self = own.cast(1, 'Guide of Souls', 'guide')
      expect(self.ok, self.error).toBe(true)
      own.resolve()
      drain(own)
      expect(own.seats[0].lifeTotal).toBe(20)
    })
    it('pays three energy to make an attacker an Angel with counters, and not with too little', () => {
      const game = table(cards)
      game.put(1, 'Guide of Souls', 'guide')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].energyCounters = 3
      attack(game, 'bears')
      drain(game, ['yes', 'bears'])
      expect(game.seats[0].energyCounters).toBe(0)
      expect(bears.plusOneCounters).toBe(2)
      expect(game.view(bears).typeLine).toContain('Angel')
      expect(game.view(bears).keywords).toContain('Flying')
      const poor = table(cards)
      poor.put(1, 'Guide of Souls', 'guide')
      const plain = poor.put(1, 'Grizzly Bears', 'bears')
      poor.seats[0].energyCounters = 2
      attack(poor, 'bears')
      drain(poor, ['yes', 'bears'])
      expect(plain.plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('C35B Vengeful Villagers', () => {
    const run = (answers: string[]) => {
      const game = table(cards)
      game.put(1, 'Vengeful Villagers', 'villagers')
      game.put(1, 'Grizzly Bears', 'fodder')
      const giant = game.put(2, 'Hill Giant', 'giant')
      attack(game, 'villagers')
      drain(game, answers)
      return { game, giant }
    }
    it('taps the target and puts a stun counter on it when you sacrifice', () => {
      const { game, giant } = run(['giant', 'fodder'])
      expect(giant.rotation).toBe(90)
      expect(giant.stunCounters).toBe(1)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['fodder'])
    })
    it('only taps the target when you decline to sacrifice', () => {
      const game = table(cards)
      game.put(1, 'Vengeful Villagers', 'villagers')
      game.put(1, 'Grizzly Bears', 'fodder')
      const giant = game.put(2, 'Hill Giant', 'giant')
      attack(game, 'villagers')
      game.answer(1, { value: 'giant' })
      game.resolve()
      game.answer(1, { values: [] })
      drain(game)
      expect(giant.rotation).toBe(90)
      expect(giant.stunCounters ?? 0).toBe(0)
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('fodder')
    })
  })

  describe('C35B Twenty-Toed Toad', () => {
    it('grows and draws when you attack with two creatures, but not with one', () => {
      const game = table(cards)
      const toad = game.put(1, 'Twenty-Toed Toad', 'toad')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'toad', 'bears')
      drain(game)
      expect(toad.plusOneCounters).toBe(1)
      expect(game.seats[0].handCards.length).toBe(1)
      const single = table(cards)
      const lone = single.put(1, 'Twenty-Toed Toad', 'toad')
      attack(single, 'toad')
      drain(single)
      expect(lone.plusOneCounters ?? 0).toBe(0)
    })
    it('keeps a maximum hand size of twenty', () => {
      const game = table(cards)
      game.put(1, 'Twenty-Toed Toad', 'toad')
      expect(getPlayerStatics(game.seats, game.state, 1).maximumHandSize).toBe(20)
      expect(getPlayerStatics(game.seats, game.state, 2).maximumHandSize).not.toBe(20)
    })
    it('wins when attacking with twenty cards in hand or twenty counters, and not otherwise', () => {
      const hand = table(cards)
      hand.put(1, 'Twenty-Toed Toad', 'toad')
      for (let index = 0; index < 20; index += 1) hand.put(1, 'Island', `h${index}`, 'handCards')
      attack(hand, 'toad')
      drain(hand)
      expect(hand.state.gameOver).toBe(true)
      expect(hand.state.winnerSeatId).toBe(1)
      const counters = table(cards)
      const grown = counters.put(1, 'Twenty-Toed Toad', 'toad')
      grown.plusOneCounters = 20
      attack(counters, 'toad')
      drain(counters)
      expect(counters.state.gameOver).toBe(true)
      const neither = table(cards)
      const small = neither.put(1, 'Twenty-Toed Toad', 'toad')
      small.plusOneCounters = 19
      for (let index = 0; index < 19; index += 1) neither.put(1, 'Island', `h${index}`, 'handCards')
      attack(neither, 'toad')
      drain(neither)
      expect(neither.state.gameOver ?? false).toBe(false)
    })
  })

  describe('C35B Hurska Sweet-Tooth', () => {
    it('creates a Food token when it attacks', () => {
      const game = table(cards)
      game.put(1, 'Hurska Sweet-Tooth', 'hurska')
      attack(game, 'hurska')
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Food').length).toBe(1)
    })
    const gain = (answers: string[]) => {
      const game = table(cards)
      game.put(1, 'Hurska Sweet-Tooth', 'hurska')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast(1, 'Revitalize', 'salve')
      expect(cast.ok, cast.error).toBe(true)
      drain(game, answers)
      return { game, bears }
    }
    it('pays {G/W} when you gain life to give a creature +X/+X for the life gained', () => {
      const { game, bears } = gain(['pay', 'bears'])
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.view(bears).power).toBe(Number(cards.get('Grizzly Bears').power) + 3)
    })
    it('does nothing when the payment is declined', () => {
      const { game, bears } = gain(['decline'])
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.view(bears).power).toBe(Number(cards.get('Grizzly Bears').power))
    })
  })

  describe('C35B Burakos, Party Leader', () => {
    it('is also a Cleric, Rogue, Warrior and Wizard', () => {
      const game = table(cards)
      const burakos = game.put(1, 'Burakos, Party Leader', 'burakos')
      for (const type of ['Cleric', 'Rogue', 'Warrior', 'Wizard']) expect(game.view(burakos).typeLine).toContain(type)
    })
    it('drains the defending player and makes Treasures for each creature in the party', () => {
      const game = table(cards)
      game.put(1, 'Burakos, Party Leader', 'burakos')
      game.put(1, 'Dark Confidant', 'wizard')
      game.put(1, 'Merfolk Windrobber', 'rogue')
      attack(game, 'burakos')
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(3)
    })
    it('is a party of one when it stands alone (it fills only one role)', () => {
      const game = table(cards)
      game.put(1, 'Burakos, Party Leader', 'burakos')
      attack(game, 'burakos')
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(1)
    })
  })
})

describe("c35c-authored-creatures-combat", () => {
  const castSpell = __imp_0_castSpell
  // C35C: authored creatures with attack and combat damage triggers (third group), played through the rules engine.
  const NAMES = ['Azure Beastbinder', 'Armix, Filigree Thrasher', 'Genestealer Patriarch', 'Wrexial, the Risen Deep', 'Lightning Bolt', 'Sol Ring',
    'Grizzly Bears', 'Hill Giant', 'Walking Corpse', 'Llanowar Elves', 'Coastline Marauders', 'Salvation Colossus', 'Ragavan, Nimble Pilferer', 'Ashcoat of the Shadow Swarm', 'Bog Rats', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])

  describe('C35C Azure Beastbinder', () => {
    it('removes a creature\'s abilities and makes it a 2/2 until your next turn', () => {
      const game = table(cards)
      game.put(1, 'Azure Beastbinder', 'binder')
      const giant = game.put(2, 'Hill Giant', 'giant')
      attack(game, 'binder')
      drain(game, ['giant'])
      expect(game.view(giant).power).toBe(2)
      expect(game.view(giant).toughness).toBe(2)
    })
    it('only strips a non-creature artifact, and may choose no target', () => {
      const game = table(cards)
      game.put(1, 'Azure Beastbinder', 'binder')
      const ring = game.put(2, 'Sol Ring', 'ring')
      attack(game, 'binder')
      drain(game, ['ring'])
      expect(game.view(ring).power ?? null).toBe(null)
      const none = table(cards)
      none.put(1, 'Azure Beastbinder', 'binder')
      const giant = none.put(2, 'Hill Giant', 'giant')
      attack(none, 'binder')
      none.answer(1, { values: [] })
      drain(none)
      expect(none.view(giant).power).toBe(base('Hill Giant'))
    })
    it('cannot be blocked by creatures with power 2 or greater, but by smaller ones', () => {
      const game = table(cards)
      game.put(1, 'Azure Beastbinder', 'binder')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Llanowar Elves', 'elves')
      attack(game, 'binder')
      drain(game, [])
      runTo(game, 'declareBlockers')
      const big: any = declareBlocker(game.seats, game.state, 2, 'bears', 'binder')
      expect(big.ok).toBe(false)
      const small: any = declareBlocker(game.seats, game.state, 2, 'elves', 'binder')
      expect(small.ok, small.error).toBe(true)
    })
  })

  describe('C35C Armix, Filigree Thrasher', () => {
    const run = (answers: string[]) => {
      const game = table(cards)
      game.put(1, 'Armix, Filigree Thrasher', 'armix')
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Sol Ring', 'graveyard-ring', 'graveyardCards')
      game.put(1, 'Island', 'discard', 'handCards')
      const giant = game.put(2, 'Hill Giant', 'giant')
      giant.plusOneCounters = 3
      attack(game, 'armix')
      drain(game, answers)
      return { game, giant }
    }
    it('discards to give a defending creature -X/-X for the artifacts you control and in your graveyard', () => {
      const { game, giant } = run(['yes', 'discard', 'giant'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('discard')
      expect(game.view(giant).power).toBe(base('Hill Giant') + 3 - 3)
    })
    it('does nothing without the discard', () => {
      const { game, giant } = run(['no'])
      expect(game.view(giant).power).toBe(base('Hill Giant') + 3)
      expect(game.ids(game.seats[0].handCards)).toEqual(['discard'])
    })
  })

  describe('C35C Genestealer Patriarch', () => {
    it('puts an infection counter on a defending creature when it attacks', () => {
      const game = table(cards)
      game.put(1, 'Genestealer Patriarch', 'patriarch')
      const giant = game.put(2, 'Hill Giant', 'giant')
      attack(game, 'patriarch')
      drain(game, ['giant'])
      expect(giant.infectionCounters).toBe(1)
    })
    it('makes a Tyranid token copy of a creature with an infection counter that dies, and not of one without', () => {
      const game = table(cards)
      game.put(1, 'Genestealer Patriarch', 'patriarch')
      const infected = game.put(2, 'Hill Giant', 'giant')
      infected.infectionCounters = 1
      game.put(2, 'Grizzly Bears', 'bears')
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'giant'), {}, events)
      game.trigger(events)
      drain(game)
      const copies = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Hill Giant')
      expect(copies.length).toBe(1)
      expect(game.view(copies[0]).typeLine).toContain('Tyranid')
      const plain: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'bears'), {}, plain)
      game.trigger(plain)
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears').length).toBe(0)
    })
  })

  describe('C35C Wrexial, the Risen Deep', () => {
    const run = (cast: boolean) => {
      const game = table(cards)
      game.put(1, 'Wrexial, the Risen Deep', 'wrexial')
      game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(2, 'Hill Giant', 'giant-card', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      attack(game, 'wrexial')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game, ['bolt', cast ? 'yes' : 'no'].concat([]))
      return game
    }
    it('offers a free cast of an instant from the damaged player\'s graveyard, exiled afterwards', () => {
      const game = table(cards)
      game.put(1, 'Wrexial, the Risen Deep', 'wrexial')
      game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(2, 'Hill Giant', 'giant-card', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      attack(game, 'wrexial')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      game.answer(1, { value: 'bolt' })
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.state.pendingKeywordChoice.decision.type).toBe('castOffer')
      const card = game.seats[1].graveyardCards.find((entry: any) => entry.id === 'bolt')
      const cast: any = castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(card), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['decline'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['bolt'])
      expect(game.seats[1].lifeTotal).toBe(20 - base('Wrexial, the Risen Deep') - 3)
    })
    it('offers nothing when declined, and a creature card is not a legal target', () => {
      const game = run(false)
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(expect.arrayContaining(['bolt', 'giant-card']))
      expect(game.seats[1].lifeTotal).toBe(20 - base('Wrexial, the Risen Deep'))
      const only = table(cards)
      only.put(1, 'Wrexial, the Risen Deep', 'wrexial')
      only.put(2, 'Hill Giant', 'giant-card', 'graveyardCards')
      attack(only, 'wrexial')
      drain(only)
      finishBlocks(only)
      dealCombatDamage(only)
      expect(only.state.pendingKeywordChoice ?? null).toBeNull()
    })
  })

  describe('C35C Coastline Marauders', () => {
    it('gets +1/+0 for each land the defending player controls and has encore, trample', () => {
      const game = table(cards)
      const marauders = game.put(1, 'Coastline Marauders', 'marauders')
      game.put(1, 'Island', 'mine')
      for (let index = 0; index < 3; index += 1) game.put(2, 'Island', `theirs-${index}`)
      attack(game, 'marauders')
      drain(game)
      expect(game.view(marauders).power).toBe(base('Coastline Marauders') + 3)
      expect(cards.get('Coastline Marauders').keywords).toEqual(expect.arrayContaining(['Encore', 'Trample']))
      const none = table(cards)
      const bare = none.put(1, 'Coastline Marauders', 'marauders')
      attack(none, 'marauders')
      drain(none)
      expect(none.view(bare).power).toBe(base('Coastline Marauders'))
    })
  })

  describe('C35C Salvation Colossus', () => {
    it('gives other creatures +2/+2 and indestructible when you attack, but not itself or the other player\'s', () => {
      const game = table(cards)
      const colossus = game.put(1, 'Salvation Colossus', 'colossus')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const theirs = game.put(2, 'Hill Giant', 'giant')
      attack(game, 'bears')
      drain(game)
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 2)
      expect(game.view(bears).keywords).toContain('Indestructible')
      expect(game.view(colossus).power).toBe(base('Salvation Colossus'))
      expect(game.view(colossus).keywords).not.toContain('Indestructible')
      expect(game.view(theirs).power).toBe(base('Hill Giant'))
      expect(cards.get('Salvation Colossus').keywords).toContain('Unearth')
    })
    it('does not trigger when the other player attacks', () => {
      const game = table(cards)
      game.put(1, 'Salvation Colossus', 'colossus')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      attackAs(game, 2, 'giant')
      drain(game)
      expect(game.view(bears).power).toBe(base('Grizzly Bears'))
    })
  })

  describe('C35C Ragavan, Nimble Pilferer', () => {
    it('creates a Treasure and exiles the top card of the damaged player\'s library, which you may cast', () => {
      const game = table(cards)
      game.put(1, 'Ragavan, Nimble Pilferer', 'ragavan')
      const top = game.seats[1].mainDeck.at(-1)
      attack(game, 'ragavan')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(1)
      const exiled = [...game.seats[0].exileCards, ...game.seats[1].exileCards].find((card: any) => card.id === top.id)
      expect(exiled).toBeTruthy()
      expect(game.seats[1].mainDeck.length).toBe(3)
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, duration: 'endOfCurrentTurn', kind: 'castNonland' })
      expect(cards.get('Ragavan, Nimble Pilferer').keywords).toContain('Dash')
    })
    it('does nothing when it is blocked', () => {
      const game = table(cards)
      game.put(1, 'Ragavan, Nimble Pilferer', 'ragavan')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'ragavan')
      drain(game)
      runTo(game, 'declareBlockers')
      block(game, 'giant', 'ragavan')
      pass(game, 1)
      pass(game, 2)
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(0)
      expect(game.seats[1].mainDeck.length).toBe(4)
    })
  })

  describe('C35C Ashcoat of the Shadow Swarm', () => {
    it('pumps the other Rats you control by the number of Rats when it attacks', () => {
      const game = table(cards)
      game.put(1, 'Ashcoat of the Shadow Swarm', 'ashcoat')
      const rat = game.put(1, 'Bog Rats', 'rat')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'ashcoat')
      drain(game)
      expect(game.view(rat).power).toBe(base('Bog Rats') + 2)
      expect(game.view(bears).power).toBe(base('Grizzly Bears'))
      expect(game.view(game.onBattlefield(1, 'ashcoat')).power).toBe(base('Ashcoat of the Shadow Swarm'))
    })
    it('mills four at your end step and returns up to two Rat cards from your graveyard, or nothing when declined', () => {
      const run = (answers: string[]) => {
        const game = table(cards)
        game.put(1, 'Ashcoat of the Shadow Swarm', 'ashcoat')
        game.put(1, 'Bog Rats', 'dead-rat', 'graveyardCards')
        game.put(1, 'Bog Rats', 'dead-rat-2', 'graveyardCards')
        game.put(1, 'Grizzly Bears', 'dead-bears', 'graveyardCards')
        game.state.step = 'postcombatMain'
        runTo(game, 'endStep')
        drain(game, answers)
        return game
      }
      const done = run(['yes', 'dead-rat,dead-rat-2'])
      expect(done.ids(done.seats[0].handCards)).toEqual(expect.arrayContaining(['dead-rat', 'dead-rat-2']))
      expect(done.ids(done.seats[0].handCards)).not.toContain('dead-bears')
      expect(done.seats[0].mainDeck.length).toBe(0)
      const declined = run(['no'])
      expect(declined.seats[0].handCards.length).toBe(0)
      expect(declined.seats[0].mainDeck.length).toBe(4)
    })
  })
})

describe("c36a-authored-creatures-steps-casts", () => {
  // C36A: authored creatures that trigger on steps and casts (upkeep, end step, cast), played through the rules engine.
  const NAMES = ['Roc Hatchling', 'Utopia Mycon', 'Blazing Bomb', 'Tivash, Gloom Summoner', 'Sokka, Tenacious Tactician', 'Arcbound Overseer',
    'Crovax the Cursed', 'Patchwork Beastie', 'Bennie Bracks, Zoologist',
    'Grizzly Bears', 'Hill Giant', 'Wrath of God', 'Lightning Bolt', 'Forest', 'Island', 'Mountain', 'Plains', 'Swamp', 'Shock', 'Sol Ring', 'Arcbound Worker', 'Goblin Piker', 'Armageddon', 'Healing Salve', 'Elvish Mystic', 'Ornithopter', 'Ziatora, the Incinerator', 'Minion of Leshrac',
    'Xathrid Demon', 'Padeem, Consul of Innovation', 'Lily Bowen, Raging Grandma', 'Bria, Riptide Rogue', 'Dr. Madison Li', 'Slumbering Walker', 'Ichorid',
    'Wall of Omens', 'Mind Stone']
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
  const counters = (card: any, type: string) => getCounterAmount(card, type)
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('C36A Roc Hatchling', () => {
    it('enters with four shell counters, loses one each upkeep, and is +3/+2 with flying at none', () => {
      const game = table(cards)
      expect(game.cast(1, 'Roc Hatchling', 'roc').ok).toBe(true)
      drain(game)
      const roc = game.onBattlefield(1, 'roc')
      expect(counters(roc, 'shell')).toBe(4)
      expect(game.view(roc).power).toBe(0)
      upkeep(game, 'roc')
      drain(game)
      expect(counters(roc, 'shell')).toBe(3)
      roc.shellCounters = 1
      upkeep(game, 'roc')
      drain(game)
      expect(counters(roc, 'shell')).toBe(0)
      const view = game.view(roc)
      expect([view.power, view.toughness]).toEqual([3, 3])
      expect(view.keywords).toContain('Flying')
    })
  })

  describe('C36A Utopia Mycon', () => {
    it('collects a spore counter each upkeep, makes a Saproling for three, and sacrifices a Saproling for mana', () => {
      const game = table(cards)
      game.put(1, 'Utopia Mycon', 'mycon')
      upkeep(game, 'mycon')
      drain(game)
      expect(counters(game.onBattlefield(1, 'mycon'), 'spore')).toBe(1)
      expect(game.activate('mycon', { index: 0 }).ok).toBe(false)
      game.onBattlefield(1, 'mycon').sporeCounters = 3
      const made = game.activate('mycon', { index: 0 })
      expect(made.ok, made.error).toBe(true)
      drain(game)
      expect(counters(game.onBattlefield(1, 'mycon'), 'spore')).toBe(0)
      expect(named(game, 1, 'Saproling').length).toBe(1)
      const before = game.seats[0].manaCounters.red
      const sac = game.activate('mycon', { index: 1, colors: ['red'], costPayments: [{ cardIds: [named(game, 1, 'Saproling')[0].id] }] })
      expect(sac.ok, sac.error).toBe(true)
      drain(game)
      expect(named(game, 1, 'Saproling').length).toBe(0)
      expect(game.seats[0].manaCounters.red).toBe(before + 1)
    })
  })

  describe('C36A Blazing Bomb', () => {
    it('grows on a noncreature spell with four or more mana spent, and Blow Up deals damage equal to its power', () => {
      const game = table(cards)
      game.put(1, 'Blazing Bomb', 'bomb')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'bomb')).power).toBe(Number(cards.get('Blazing Bomb').power))
      expect(game.cast(1, 'Armageddon', 'armageddon').ok).toBe(true)
      drain(game)
      const bomb = game.onBattlefield(1, 'bomb')
      const power = game.view(bomb).power
      expect(power).toBe(Number(cards.get('Blazing Bomb').power) + 1)
      const blow = game.activate('bomb', { targetCardId: 'giant' })
      expect(blow.ok, blow.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'bomb')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(power)
    })

    it('cannot Blow Up outside a sorcery window', () => {
      const game = table(cards)
      game.put(1, 'Blazing Bomb', 'bomb')
      game.put(2, 'Hill Giant', 'giant')
      game.state.step = 'combat'
      expect(game.activate('bomb', { targetCardId: 'giant' }).ok).toBe(false)
      expect(game.onBattlefield(1, 'bomb')).toBeTruthy()
    })
  })

  describe('C36A Tivash, Gloom Summoner', () => {
    it('pays the life you gained for a Demon of that size, only if you gained life', () => {
      const game = table(cards)
      game.put(1, 'Tivash, Gloom Summoner', 'tivash')
      endStep(game)
      expect(game.state.stack.length).toBe(0)
      game.state.lifeGainedBySeatThisTurn = { 2: 5 }
      endStep(game)
      expect(game.state.stack.length).toBe(0)
      game.state.lifeGainedBySeatThisTurn = { 1: 3 }
      endStep(game)
      drain(game, ['no'])
      expect(named(game, 1, 'Demon').length).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(20)
      endStep(game)
      drain(game, ['yes'])
      const [demon] = named(game, 1, 'Demon')
      expect(demon).toBeTruthy()
      expect([game.view(demon).power, game.view(demon).toughness]).toEqual([3, 3])
      expect(game.view(demon).keywords).toContain('Flying')
      expect(game.seats[0].lifeTotal).toBe(17)
    })
  })

  describe('C36A Sokka, Tenacious Tactician', () => {
    it('makes an Ally token per noncreature spell and gives other Allies menace and prowess', () => {
      const game = table(cards)
      game.put(1, 'Sokka, Tenacious Tactician', 'sokka')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(named(game, 1, 'Ally').length).toBe(0)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      const [ally] = named(game, 1, 'Ally')
      expect(ally).toBeTruthy()
      expect(game.view(ally).keywords).toContain('Menace')
      expect(game.view(ally).power).toBe(1)
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(named(game, 1, 'Ally').length).toBe(2)
      expect(game.view(ally).power).toBe(2)
      const outsider = game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.view(outsider).keywords ?? []).not.toContain('Menace')
    })
  })

  describe('C36A Arcbound Overseer', () => {
    it('puts a +1/+1 counter on each creature you control with modular at your upkeep', () => {
      const game = table(cards)
      game.put(1, 'Arcbound Overseer', 'overseer').plusOneCounters = 6
      game.put(1, 'Arcbound Worker', 'worker').plusOneCounters = 1
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Arcbound Worker', 'theirs').plusOneCounters = 1
      const before = (id: string, seat = 1) => game.view(game.onBattlefield(seat, id)).power
      const [overseer, worker, bears, theirs] = [before('overseer'), before('worker'), before('bears'), before('theirs', 2)]
      upkeep(game, 'overseer')
      drain(game)
      expect(before('overseer')).toBe(overseer + 1)
      expect(before('worker')).toBe(worker + 1)
      expect(before('bears')).toBe(bears)
      expect(before('theirs', 2)).toBe(theirs)
    })
  })

  describe('C36A Crovax the Cursed', () => {
    it('enters with four counters; at upkeep sacrifices a creature for a counter or loses one', () => {
      const game = table(cards)
      expect(game.cast(1, 'Crovax the Cursed', 'crovax').ok).toBe(true)
      drain(game)
      const power = () => game.view(game.onBattlefield(1, 'crovax')).power
      const start = power()
      expect(start).toBe(Number(cards.get('Crovax the Cursed').power) + 4)
      game.put(1, 'Grizzly Bears', 'bears')
      upkeep(game, 'crovax')
      drain(game, ['bears'])
      expect(power()).toBe(start + 1)
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      upkeep(game, 'crovax')
      drain(game, ['decline'])
      expect(power()).toBe(start)
    })

    it('gains flying for {B}', () => {
      const game = table(cards)
      game.put(1, 'Crovax the Cursed', 'crovax').plusOneCounters = 4
      expect(game.view(game.onBattlefield(1, 'crovax')).keywords ?? []).not.toContain('Flying')
      const result = game.activate('crovax')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'crovax')).keywords).toContain('Flying')
    })
  })

  describe('C36A Patchwork Beastie', () => {
    it('cannot attack or block without four card types in your graveyard, and can with them', () => {
      const game = table(cards)
      game.put(1, 'Patchwork Beastie', 'beastie')
      game.put(2, 'Patchwork Beastie', 'theirs')
      game.put(1, 'Grizzly Bears', 'attacker')
      ready(game, 'beastie')
      advance(game, 'beginningOfCombat', 1)
      expect((declareAttacker(game.seats, game.state, 1, 'beastie', 2) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 1, 'attacker', 2) as any).ok).toBe(true)
      expect((declareBlocker(game.seats, game.state, 2, 'theirs', 'attacker') as any).ok).toBe(false)
      for (const [index, name] of ['Grizzly Bears', 'Forest', 'Lightning Bolt', 'Ornithopter'].entries()) game.put(2, name, `grave-${index}`, 'graveyardCards')
      expect((declareBlocker(game.seats, game.state, 2, 'theirs', 'attacker') as any).ok).toBe(false)
      for (const [index, name] of ['Grizzly Bears', 'Forest', 'Lightning Bolt', 'Ornithopter'].entries()) game.put(1, name, `mine-${index}`, 'graveyardCards')
      expect((declareAttacker(game.seats, game.state, 1, 'beastie', 2) as any).ok).toBe(true)
    })

    it('may mill a card at your upkeep', () => {
      const game = table(cards)
      game.put(1, 'Patchwork Beastie', 'beastie')
      upkeep(game, 'beastie')
      drain(game, ['no'])
      expect(game.seats[0].graveyardCards.length).toBe(0)
      upkeep(game, 'beastie')
      drain(game, ['yes'])
      expect(game.seats[0].graveyardCards.length).toBe(1)
    })
  })

  describe('C36A Bennie Bracks, Zoologist', () => {
    it('draws at each end step if you created a token this turn, not for an opponent\'s token', () => {
      const game = table(cards)
      game.put(1, 'Bennie Bracks, Zoologist', 'bennie')
      endStep(game, 2)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(0)
      game.put(1, 'Sokka, Tenacious Tactician', 'sokka')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(named(game, 1, 'Ally').length).toBe(1)
      endStep(game, 1)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      const other = table(cards)
      other.put(1, 'Bennie Bracks, Zoologist', 'bennie')
      other.put(2, 'Sokka, Tenacious Tactician', 'sokka')
      expect(other.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      drain(other)
      expect(named(other, 2, 'Ally').length).toBe(1)
      endStep(other, 1)
      drain(other)
      expect(other.seats[0].handCards.length).toBe(0)
    })
  })

  // An answer sequence for the pending choices of one resolving trigger: object choices by card id, a player target by seat id.
  function settle(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      if (game.state.pendingKeywordChoice) {
        const next = queue.shift()
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        game.answer(choice.chooserSeatId, next ?? { value: options[0] ?? 'yes' })
      } else game.resolve()
    }
  }

  describe('C36B Ziatora, the Incinerator', () => {
    it('sacrifices another creature at your end step for damage equal to its power and three Treasures', () => {
      const game = table(cards)
      game.put(1, 'Ziatora, the Incinerator', 'ziatora')
      game.put(1, 'Hill Giant', 'giant')
      endStep(game)
      settle(game, [{ cardIds: ['giant'] }, { value: '2' }])
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(20 - Number(cards.get('Hill Giant').power))
      expect(named(game, 1, 'Treasure').length).toBe(3)
    })

    it('does nothing when you decline, and never sacrifices itself', () => {
      const game = table(cards)
      game.put(1, 'Ziatora, the Incinerator', 'ziatora')
      endStep(game)
      settle(game)
      expect(game.onBattlefield(1, 'ziatora')).toBeTruthy()
      game.put(1, 'Hill Giant', 'giant')
      endStep(game)
      settle(game, [{ cardIds: [] }])
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(named(game, 1, 'Treasure').length).toBe(0)
    })
  })

  describe('C36B Minion of Leshrac', () => {
    it('deals 5 damage to you and taps unless you sacrifice another creature at your upkeep', () => {
      const game = table(cards)
      game.put(1, 'Minion of Leshrac', 'minion')
      upkeep(game, 'minion')
      settle(game, [{ cardIds: [] }])
      expect(game.seats[0].lifeTotal).toBe(15)
      expect(game.onBattlefield(1, 'minion').rotation).not.toBe(0)
      const other = table(cards)
      other.put(1, 'Minion of Leshrac', 'minion')
      other.put(1, 'Grizzly Bears', 'bears')
      upkeep(other, 'minion')
      settle(other, [{ cardIds: ['bears'] }])
      expect(other.seats[0].lifeTotal).toBe(20)
      expect(other.onBattlefield(1, 'bears')).toBeUndefined()
      expect(other.onBattlefield(1, 'minion').rotation ?? 0).toBe(0)
    })

    it('destroys a creature or land for {T}, but not a noncreature nonland permanent', () => {
      const game = table(cards)
      game.put(1, 'Minion of Leshrac', 'minion')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Sol Ring', 'ring')
      expect(game.activate('minion', { targetCardId: 'ring' }).ok).toBe(false)
      const result = game.activate('minion', { targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      settle(game)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
    })
  })

  describe('C36B Xathrid Demon', () => {
    it('sacrifices another creature and drains life equal to its power, or taps and costs 7 life with none', () => {
      const game = table(cards)
      game.put(1, 'Xathrid Demon', 'demon')
      game.put(1, 'Hill Giant', 'giant')
      upkeep(game, 'demon')
      settle(game, [{ cardIds: ['giant'] }])
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(20 - Number(cards.get('Hill Giant').power))
      expect(game.seats[0].lifeTotal).toBe(20)
      upkeep(game, 'demon')
      settle(game)
      expect(game.onBattlefield(1, 'demon').rotation).not.toBe(0)
      expect(game.seats[0].lifeTotal).toBe(13)
    })
  })

  describe('C36B Padeem, Consul of Innovation', () => {
    it('draws at your upkeep only while you control the artifact with the greatest mana value', () => {
      const game = table(cards)
      game.put(1, 'Padeem, Consul of Innovation', 'padeem')
      upkeep(game, 'padeem')
      expect(game.state.stack.length).toBe(0)
      game.put(1, 'Mind Stone', 'mine')
      upkeep(game, 'padeem')
      settle(game)
      expect(game.seats[0].handCards.length).toBe(1)
      game.put(2, 'Armageddon', 'filler')
      game.put(2, 'Wrath of God', 'filler2')
      game.put(2, 'Sol Ring', 'theirs')
      upkeep(game, 'padeem')
      settle(game)
      expect(game.seats[0].handCards.length).toBe(2)
      game.put(2, 'Mind Stone', 'bigger').cmc = 5
      game.view(game.onBattlefield(2, 'bigger'))
      upkeep(game, 'padeem')
      settle(game)
      expect(game.seats[0].handCards.length).toBe(2)
    })

    it('gives your artifacts hexproof but not an opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'Padeem, Consul of Innovation', 'padeem')
      const mine = game.put(1, 'Sol Ring', 'mine')
      const theirs = game.put(2, 'Sol Ring', 'theirs')
      expect(game.view(mine).keywords).toContain('Hexproof')
      expect(game.view(theirs).keywords ?? []).not.toContain('Hexproof')
    })
  })

  describe('C36B Lily Bowen, Raging Grandma', () => {
    it('enters with two counters and doubles them at upkeep while its power is 16 or less', () => {
      const game = table(cards)
      expect(game.cast(1, 'Lily Bowen, Raging Grandma', 'lily').ok).toBe(true)
      settle(game)
      const lily = game.onBattlefield(1, 'lily')
      expect(counters(lily, '+1/+1')).toBe(2)
      upkeep(game, 'lily')
      settle(game)
      expect(counters(lily, '+1/+1')).toBe(4)
    })

    it('removes all but one counter and gains that much life when its power is above 16', () => {
      const game = table(cards)
      const lily = game.put(1, 'Lily Bowen, Raging Grandma', 'lily')
      lily.plusOneCounters = 17
      upkeep(game, 'lily')
      settle(game)
      expect(counters(lily, '+1/+1')).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(36)
    })
  })

  describe('C36B Bria, Riptide Rogue', () => {
    it('gives other creatures prowess and makes a creature unblockable on a noncreature spell', () => {
      const game = table(cards)
      game.put(1, 'Bria, Riptide Rogue', 'bria')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const power = Number(cards.get('Grizzly Bears').power)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      settle(game, [{ value: 'bears' }])
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(power + 1)
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Can\'t be blocked')
      expect(game.view(game.onBattlefield(2, 'giant')).power).toBe(Number(cards.get('Hill Giant').power))
      expect(game.view(game.onBattlefield(2, 'giant')).keywords ?? []).not.toContain('Can\'t be blocked')
    })
  })

  describe('C36B Dr. Madison Li', () => {
    it('gets energy for artifact spells and spends it on pump, draw and returning an artifact', () => {
      const game = table(cards)
      game.put(1, 'Dr. Madison Li', 'li')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      settle(game)
      expect(game.seats[0].energyCounters ?? 0).toBe(0)
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      settle(game)
      expect(game.seats[0].energyCounters).toBe(1)
      const pumped = game.activate('li', { index: 0, targetCardId: 'bears' })
      expect(pumped.ok, pumped.error).toBe(true)
      settle(game)
      const view = game.view(game.onBattlefield(1, 'bears'))
      expect(view.power).toBe(Number(cards.get('Grizzly Bears').power) + 1)
      expect(view.keywords).toEqual(expect.arrayContaining(['Trample', 'Haste']))
      expect(game.seats[0].energyCounters).toBe(0)
      expect(game.activate('li', { index: 1 }).ok).toBe(false)
    })

    it('draws for three energy and returns an artifact card from your graveyard tapped for five', () => {
      const game = table(cards)
      const li = game.put(1, 'Dr. Madison Li', 'li')
      game.put(1, 'Mind Stone', 'stone', 'graveyardCards')
      game.seats[0].energyCounters = 3
      const drawn = game.activate('li', { index: 1 })
      expect(drawn.ok, drawn.error).toBe(true)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].energyCounters).toBe(0)
      li.rotation = 0
      game.seats[0].energyCounters = 5
      const back = game.activate('li', { index: 2, targetCardId: 'stone' })
      expect(back.ok, back.error).toBe(true)
      settle(game)
      const stone = game.onBattlefield(1, 'stone')
      expect(stone).toBeTruthy()
      expect(stone.rotation).not.toBe(0)
    })
  })

  describe('C36B Slumbering Walker', () => {
    it('enters with two -1/-1 counters; at your end step may remove one to return a small creature card', () => {
      const game = table(cards)
      expect(game.cast(1, 'Slumbering Walker', 'walker').ok).toBe(true)
      settle(game)
      const walker = game.onBattlefield(1, 'walker')
      expect(counters(walker, '-1/-1')).toBe(2)
      game.put(1, 'Grizzly Bears', 'small', 'graveyardCards')
      game.put(1, 'Hill Giant', 'big', 'graveyardCards').power = '9'
      endStep(game)
      settle(game, [{ value: 'yes' }, { value: 'small' }])
      expect(counters(walker, '-1/-1')).toBe(1)
      expect(game.onBattlefield(1, 'small')).toBeTruthy()
      expect(game.onBattlefield(1, 'big')).toBeUndefined()
    })

    it('does nothing when you decline', () => {
      const game = table(cards)
      const walker = game.put(1, 'Slumbering Walker', 'walker')
      walker.minusOneCounters = 2
      game.put(1, 'Grizzly Bears', 'small', 'graveyardCards')
      endStep(game)
      settle(game, [{ value: 'no' }])
      expect(counters(walker, '-1/-1')).toBe(2)
      expect(game.onBattlefield(1, 'small')).toBeUndefined()
    })
  })

  const gyUpkeep = (game: any, seatId = 1) => game.trigger([{ type: 'upkeep-begins', cardId: 'ichorid', seatId }, { type: 'turn-upkeep-begins', seatId }])

  describe('C36B Ichorid', () => {
    it('is sacrificed at the end step', () => {
      const game = table(cards)
      game.put(1, 'Ichorid', 'ichorid')
      endStep(game, 2)
      settle(game)
      expect(game.onBattlefield(1, 'ichorid')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('ichorid')
    })

    it('does not return at an opponent\'s upkeep', () => {
      const game = table(cards)
      game.put(1, 'Ichorid', 'ichorid', 'graveyardCards')
      game.put(1, 'Xathrid Demon', 'demon', 'graveyardCards')
      gyUpkeep(game, 2)
      expect(game.state.stack.length).toBe(0)
      expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    })

    it('returns from the graveyard at your upkeep by exiling another black creature card, and not otherwise', () => {
      const game = table(cards)
      game.put(1, 'Ichorid', 'ichorid', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'green', 'graveyardCards')
      gyUpkeep(game)
      settle(game)
      expect(game.onBattlefield(1, 'ichorid')).toBeUndefined()
      game.put(1, 'Xathrid Demon', 'demon', 'graveyardCards')
      gyUpkeep(game)
      settle(game, [{ cardIds: ['demon'] }])
      expect(game.onBattlefield(1, 'ichorid')).toBeTruthy()
      expect(game.ids(game.seats[0].exileCards)).toContain('demon')
      const lone = table(cards)
      lone.put(1, 'Ichorid', 'ichorid', 'graveyardCards')
      gyUpkeep(lone)
      settle(lone)
      expect(lone.onBattlefield(1, 'ichorid')).toBeUndefined()
    })
  })
})

describe("c36d-authored-creatures-steps-casts", () => {
  const castSpell = __imp_1_castSpell
  // C36D: authored creatures that read the mana value or the colors of the spell that triggered them, played through the rules engine.
  const NAMES = ['Kellan, the Kid', 'Liberator, Urza\'s Battlethopter', 'Rashmi, Eternities Crafter', 'Herald of Ilharg', 'Pollywog Prodigy', 'Battery Bearer',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Wall of Omens', 'Elvish Mystic', 'Shock', 'Lightning Bolt', 'Sol Ring', 'Wurmcoil Engine', 'Mind Stone', 'Forest', 'Island', 'Mountain', 'Shock']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function settle(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      if (game.state.pendingKeywordChoice) {
        const next = queue.shift()
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        game.answer(choice.chooserSeatId, next ?? { value: options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const counters = (card: any, type: string) => getCounterAmount(card, type)
  // A creature or artifact spell is cast in the caster's own main phase.
  const turnOf = (game: any, seatId: number) => { game.state.activeSeatId = seatId; game.state.prioritySeatId = seatId }

  describe('C36D Herald of Ilharg', () => {
    it('puts two +1/+1 counters on a creature spell, and deals damage only when the spell has mana value 5 or more', () => {
      const game = table(cards)
      game.put(1, 'Herald of Ilharg', 'herald')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      settle(game)
      expect(counters(game.onBattlefield(1, 'herald'), '+1/+1')).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.cast(1, 'Serra Angel', 'angel').ok).toBe(true)
      settle(game)
      expect(counters(game.onBattlefield(1, 'herald'), '+1/+1')).toBe(4)
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('does nothing for a noncreature spell or an opponent\'s creature spell', () => {
      const game = table(cards)
      game.put(1, 'Herald of Ilharg', 'herald')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      settle(game)
      turnOf(game, 2)
      expect(game.cast(2, 'Serra Angel', 'angel').ok).toBe(true)
      settle(game)
      expect(counters(game.onBattlefield(1, 'herald'), '+1/+1')).toBe(0)
    })
  })

  describe('C36D Pollywog Prodigy', () => {
    it('draws when an opponent casts a noncreature spell with mana value less than its power, not otherwise', () => {
      const game = table(cards)
      const pollywog = game.put(1, 'Pollywog Prodigy', 'pollywog')
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(0)
      pollywog.plusOneCounters = 2
      expect(game.cast(2, 'Lightning Bolt', 'bolt2', { targetSeatId: 1 }).ok).toBe(true)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(1)
      turnOf(game, 2)
      expect(game.cast(2, 'Grizzly Bears', 'bears').ok).toBe(true)
      settle(game)
      turnOf(game, 1)
      expect(game.cast(1, 'Lightning Bolt', 'mine', { targetSeatId: 2 }).ok).toBe(true)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(1)
      turnOf(game, 2)
      expect(game.cast(2, 'Wurmcoil Engine', 'wurm').ok).toBe(true)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(1)
    })
  })

  describe('C36D Battery Bearer', () => {
    it('draws a card for an artifact spell with mana value 6 or more, not for a cheaper one', () => {
      const game = table(cards)
      game.put(1, 'Battery Bearer', 'bearer')
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.cast(1, 'Wurmcoil Engine', 'wurm').ok).toBe(true)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(1)
      turnOf(game, 2)
      expect(game.cast(2, 'Wurmcoil Engine', 'theirs').ok).toBe(true)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('gives your creatures a tap ability for colorless mana, and not an opponent\'s creatures', () => {
      const game = table(cards)
      game.put(1, 'Battery Bearer', 'bearer')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'theirs')
      for (const seat of game.seats) seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const tapped = game.activate('bears')
      expect(tapped.ok, tapped.error).toBe(true)
      settle(game)
      expect(game.seats[0].restrictedManaCounters?.['any-of:artifact-spell|activated-abilities-only']?.colorless).toBe(1)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      expect(game.onBattlefield(1, 'bears').rotation).not.toBe(0)
      game.state.prioritySeatId = 2
      expect(game.activate('theirs').ok).toBe(false)
    })
  })

  describe('C36D Liberator, Urza\'s Battlethopter', () => {
    it('lets you cast artifact and colorless spells at instant speed, but not other spells', () => {
      const game = table(cards)
      game.put(1, 'Liberator, Urza\'s Battlethopter', 'liberator')
      game.state.step = 'declareAttackers'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 1
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      settle(game)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      const other = table(cards)
      other.state.step = 'declareAttackers'
      other.state.activeSeatId = 2
      other.state.prioritySeatId = 1
      expect(other.cast(1, 'Sol Ring', 'ring').ok).toBe(false)
    })

    it('gets a +1/+1 counter when the mana spent on a spell is greater than its power', () => {
      const game = table(cards)
      game.put(1, 'Liberator, Urza\'s Battlethopter', 'liberator')
      const power = () => game.view(game.onBattlefield(1, 'liberator')).power
      const start = power()
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      settle(game)
      expect(power()).toBe(start + (1 > start ? 1 : 0))
      const before = power()
      expect(game.cast(1, 'Wurmcoil Engine', 'wurm').ok).toBe(true)
      settle(game)
      expect(power()).toBe(before + 1)
    })

    it('gets no counter when the mana spent is not greater than its power', () => {
      const game = table(cards)
      game.put(1, 'Liberator, Urza\'s Battlethopter', 'liberator').plusOneCounters = 9
      expect(game.cast(1, 'Wurmcoil Engine', 'wurm').ok).toBe(true)
      settle(game)
      expect(game.onBattlefield(1, 'liberator').plusOneCounters).toBe(9)
    })
  })

  describe('C36D Rashmi, Eternities Crafter', () => {
    const stackTop = (game: any, name: string) => {
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id: 'top', ownerSeatId: 1 })
    }

    it('casts the revealed card for free when it is a spell with lesser mana value', () => {
      const game = table(cards)
      game.put(1, 'Rashmi, Eternities Crafter', 'rashmi')
      stackTop(game, 'Grizzly Bears')
      expect(game.cast(1, 'Hill Giant', 'giant').ok).toBe(true)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      const card = game.seats[0].mainDeck.find((entry: any) => entry.id === 'top')
      const cast: any = castSpell(game.seats, game.state, 1, 'top', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      settle(game)
      expect(game.onBattlefield(1, 'top')).toBeTruthy()
      expect(game.seats[0].handCards.length).toBe(0)
    })

    it('puts the card into your hand when it is a land, costs too much, is declined, or is not the first spell', () => {
      const land = table(cards)
      land.put(1, 'Rashmi, Eternities Crafter', 'rashmi')
      stackTop(land, 'Forest')
      expect(land.cast(1, 'Hill Giant', 'giant').ok).toBe(true)
      settle(land)
      expect(land.ids(land.seats[0].handCards)).toEqual(['top'])
      const dear = table(cards)
      dear.put(1, 'Rashmi, Eternities Crafter', 'rashmi')
      stackTop(dear, 'Hill Giant')
      expect(dear.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      settle(dear)
      expect(dear.ids(dear.seats[0].handCards)).toEqual(['top'])
      const declined = table(cards)
      declined.put(1, 'Rashmi, Eternities Crafter', 'rashmi')
      stackTop(declined, 'Elvish Mystic')
      expect(declined.cast(1, 'Hill Giant', 'giant').ok).toBe(true)
      declined.resolve()
      declined.answer(1, { value: 'decline' })
      settle(declined)
      expect(declined.ids(declined.seats[0].handCards)).toEqual(['top'])
      const second = table(cards)
      second.put(1, 'Rashmi, Eternities Crafter', 'rashmi')
      expect(second.cast(1, 'Shock', 'one', { targetSeatId: 2 }).ok).toBe(true)
      settle(second)
      const afterFirst = second.seats[0].handCards.length
      stackTop(second, 'Grizzly Bears')
      expect(second.cast(1, 'Shock', 'two', { targetSeatId: 2 }).ok).toBe(true)
      settle(second)
      expect(second.seats[0].handCards.length).toBe(afterFirst)
      expect(second.state.pendingKeywordChoice ?? null).toBeNull()
      expect(second.onBattlefield(1, 'top')).toBeUndefined()
    })
  })

  describe('C36D Kellan, the Kid', () => {
    // A spell cast from exile: the cast event the rules send for such a spell, with its mana value.
    const castFromExile = (game: any, manaValue: number) => game.trigger([{ type: 'spell-cast', cardId: 'exiled', sourceZone: 'exile', cardName: 'Lightning Bolt',
      typeLine: 'Instant', keywords: [], seatId: 1, manaValue, spellNumberThisTurn: 1 }])

    it('offers a permanent spell with equal or lesser mana value from your hand, free', () => {
      const game = table(cards)
      game.put(1, 'Kellan, the Kid', 'kellan')
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.put(1, 'Wurmcoil Engine', 'wurm', 'handCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      castFromExile(game, 4)
      game.resolve()
      expect(game.state.pendingKeywordChoice.decision.type).toBe('castOffer')
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['giant'])
      const card = game.seats[0].handCards.find((entry: any) => entry.id === 'giant')
      const cast: any = castSpell(game.seats, game.state, 1, 'giant', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      settle(game)
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      expect(game.onBattlefield(1, 'wurm')).toBeUndefined()
    })

    it('puts a land from your hand onto the battlefield when you decline the cast', () => {
      const game = table(cards)
      game.put(1, 'Kellan, the Kid', 'kellan')
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.put(1, 'Forest', 'forest', 'handCards')
      castFromExile(game, 4)
      game.resolve()
      game.answer(1, { value: 'decline' })
      settle(game, [{ value: 'forest' }])
      expect(game.onBattlefield(1, 'forest')).toBeTruthy()
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      const none = table(cards)
      none.put(1, 'Kellan, the Kid', 'kellan')
      none.put(1, 'Forest', 'forest', 'handCards')
      castFromExile(none, 4)
      none.resolve()
      settle(none, [{ value: 'decline' }])
      expect(none.onBattlefield(1, 'forest')).toBeUndefined()
    })

    it('does nothing for a spell cast from your hand', () => {
      const game = table(cards)
      game.put(1, 'Kellan, the Kid', 'kellan')
      game.put(1, 'Forest', 'forest', 'handCards')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      expect(game.state.stack.length).toBe(1)
      settle(game)
      expect(game.onBattlefield(1, 'forest')).toBeUndefined()
    })
  })
})
