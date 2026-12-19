// Consolidated test suite (21 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { table as makeTable } from './support/c3-table'
import { attack, drain as __imp_drain_1, runTo as runToStep, advance as __imp_advance_3, dealCombatDamage, finishBlocks, block } from './support/combat-table'
import { kill, drainStack as __imp_drain_2 } from './support/table-helpers'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, passPriority, resolveCombatDamage, declareBlocker, advanceCombatStep } from '../server/combat-rules.mjs'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { familyTable } from './support/family-table'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, activateLandAbility } from '../server/rules-engine.mjs'

describe("o4c-one-missing-line", () => {
  const drain = __imp_drain_1
  // O4C: names with one missing line (round 31, O4): commander casts as a quantity, Auras that watch or grant a death.
  const NAMES = ['Captain Vargus Wrath', 'The Swarmlord', 'Private Research', 'Infernal Scarring', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const hand = (game: any, seat = 0) => game.seats[seat].handCards.length

  describe('O4C Captain Vargus Wrath', () => {
    it('gives Pirates you control +1/+1 for each commander cast when it attacks, until end of turn', () => {
      const game = table()
      game.seats[0].commanderCastCounts = { commander: 2 }
      game.put(1, 'Captain Vargus Wrath', 'wrath')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'other')
      attack(game, 'wrath')
      drain(game)
      expect(game.view(game.onBattlefield(1, 'wrath')).power).toBe(3)
      expect(game.view(game.onBattlefield(1, 'wrath')).toughness).toBe(3)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(Number(cards.get('Grizzly Bears').power))
    })
    it('gives nothing when no commander was cast', () => {
      const game = table()
      game.put(1, 'Captain Vargus Wrath', 'wrath')
      attack(game, 'wrath')
      drain(game)
      expect(game.view(game.onBattlefield(1, 'wrath')).power).toBe(1)
    })
  })

  describe('O4C The Swarmlord', () => {
    it('enters with two +1/+1 counters for each commander cast', () => {
      const game = table()
      game.seats[0].commanderCastCounts = { commander: 2 }
      const cast = game.cast(1, 'The Swarmlord', 'lord')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'lord')).power).toBe(5 + 4)
    })
    it('draws when a creature you control with a counter on it dies, not one without or an opponent\'s', () => {
      const game = table()
      game.put(1, 'The Swarmlord', 'lord')
      game.put(1, 'Grizzly Bears', 'plain')
      game.put(1, 'Hill Giant', 'counter').plusOneCounters = 1
      game.put(2, 'Hill Giant', 'theirs').plusOneCounters = 1
      kill(game, 'plain'); drain(game)
      expect(hand(game)).toBe(0)
      kill(game, 'theirs'); drain(game)
      expect(hand(game)).toBe(0)
      kill(game, 'counter'); drain(game)
      expect(hand(game)).toBe(1)
    })
  })

  describe('O4C Private Research', () => {
    const aura = (game: any, pages: number) => {
      game.put(1, 'Grizzly Bears', 'bears')
      const research = game.put(1, 'Private Research', 'research') as any
      research.attachedToCardId = 'bears'
      research.counters = { page: pages }
      return research
    }
    it('draws a card for each page counter when the enchanted creature dies', () => {
      const game = table()
      aura(game, 3)
      kill(game, 'bears'); drain(game)
      expect(hand(game)).toBe(3)
    })
    it('draws nothing with no page counters, nor when another creature dies', () => {
      const game = table()
      aura(game, 0)
      game.put(1, 'Hill Giant', 'giant')
      kill(game, 'giant'); drain(game)
      kill(game, 'bears'); drain(game)
      expect(hand(game)).toBe(0)
    })
  })

  describe('O4C Infernal Scarring', () => {
    it('gives +2/+0 and a death trigger that draws a card for the creature\'s controller', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      const scarring = game.put(1, 'Infernal Scarring', 'scarring') as any
      scarring.attachedToCardId = 'bears'
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(Number(cards.get('Grizzly Bears').power) + 2)
      expect(game.view(game.onBattlefield(1, 'bears')).toughness).toBe(Number(cards.get('Grizzly Bears').toughness))
      kill(game, 'bears'); drain(game)
      expect(hand(game)).toBe(1)
    })
    it('draws for the enchanted creature controller when the Aura is another players', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      const scarring = game.put(1, 'Infernal Scarring', 'scarring') as any
      scarring.attachedToCardId = 'bears'
      kill(game, 'bears'); drain(game)
      expect(hand(game, 1)).toBe(1)
      expect(hand(game, 0)).toBe(0)
    })
    it('draws nothing when another creature dies', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      const scarring = game.put(1, 'Infernal Scarring', 'scarring') as any
      scarring.attachedToCardId = 'bears'
      kill(game, 'giant'); drain(game)
      expect(hand(game)).toBe(0)
    })
  })
})

describe("o4d-one-missing-line", () => {
  const drain = __imp_drain_1
  // O4D: names with one missing line (round 31, O4): "Activate only once".
  const NAMES = ['Thought Shucker', 'In the Trenches', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Disenchant', 'Hexing Squelcher', 'Shock', 'Essence Scatter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const fillGraveyard = (game: any, count: number) => { for (let i = 0; i < count; i += 1) game.put(1, 'Grizzly Bears', `gy${i}`, 'graveyardCards') }

  describe('O4D Thought Shucker', () => {
    it('puts a +1/+1 counter on itself and draws, only with seven cards in the graveyard and only once', () => {
      const game = table()
      game.put(1, 'Thought Shucker', 'shucker')
      fillGraveyard(game, 6)
      expect(game.activate('shucker').ok).toBe(false)
      game.put(1, 'Grizzly Bears', 'gy6', 'graveyardCards')
      const first = game.activate('shucker')
      expect(first.ok, first.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'shucker')).power).toBe(2)
      expect(game.seats[0].handCards).toHaveLength(1)
      const second = game.activate('shucker')
      expect(second.ok).toBe(false)
      game.state.turnNumber += 2
      expect(game.activate('shucker').ok).toBe(false)
    })
  })

  describe('O4D In the Trenches', () => {
    it('gives your creatures +1/+1, not the opponent\'s', () => {
      const game = table()
      game.put(1, 'In the Trenches', 'trenches')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.view(game.onBattlefield(1, 'mine')).power).toBe(3)
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(2)
    })
    it('exiles a nonland permanent you do not control until it leaves, only once and only as a sorcery', () => {
      const game = table()
      game.put(1, 'In the Trenches', 'trenches')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Forest', 'forest')
      game.put(1, 'Grizzly Bears', 'mine')
      expect(game.activate('trenches', { targetCardId: 'mine' }).ok).toBe(false)
      expect(game.activate('trenches', { targetCardId: 'forest' }).ok).toBe(false)
      game.state.step = 'declareAttackers'
      expect(game.activate('trenches', { targetCardId: 'giant' }).ok).toBe(false)
      game.state.step = 'precombatMain'
      const first = game.activate('trenches', { targetCardId: 'giant' })
      expect(first.ok, first.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[1].exileCards)).toContain('giant')
      game.put(2, 'Hill Giant', 'giant2')
      expect(game.activate('trenches', { targetCardId: 'giant2' }).ok).toBe(false)
    })
    it('returns the exiled permanent when the enchantment leaves', () => {
      const game = table()
      game.put(1, 'In the Trenches', 'trenches')
      game.put(2, 'Hill Giant', 'giant')
      game.activate('trenches', { targetCardId: 'giant' })
      drain(game)
      expect(game.ids(game.seats[1].exileCards)).toContain('giant')
      game.state.prioritySeatId = 2
      expect(game.cast(2, 'Disenchant', 'disenchant', { targetCardId: 'trenches' }).ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('giant')
    })
  })

  describe('O4D Hexing Squelcher', () => {
    const shockAt = (game: any, target: string, answers: string[]) => {
      game.state.activeSeatId = 2
      const cast = game.cast(2, 'Shock', 'shock', { targetCardId: target })
      expect(cast.ok, cast.error).toBe(true)
      drain(game, answers)
    }
    it('has Ward—Pay 2 life itself: the opponent\'s spell is countered unless they pay 2 life', () => {
      const declined = table()
      declined.put(1, 'Hexing Squelcher', 'squelcher')
      shockAt(declined, 'squelcher', ['decline'])
      expect(declined.onBattlefield(1, 'squelcher').damageMarked ?? 0).toBe(0)
      expect(declined.seats[1].lifeTotal).toBe(20)
      const paid = table()
      paid.put(1, 'Hexing Squelcher', 'squelcher')
      shockAt(paid, 'squelcher', ['pay'])
      expect(paid.onBattlefield(1, 'squelcher')).toBeUndefined()
      expect(paid.seats[1].lifeTotal).toBe(18)
    })
    it('gives other creatures you control the same ward, and not the opponent\'s creatures', () => {
      const declined = table()
      declined.put(1, 'Hexing Squelcher', 'squelcher')
      declined.put(1, 'Hill Giant', 'giant')
      shockAt(declined, 'giant', ['decline'])
      expect(declined.onBattlefield(1, 'giant').damageMarked ?? 0).toBe(0)
      expect(declined.seats[1].lifeTotal).toBe(20)
      const theirs = table()
      theirs.put(1, 'Hexing Squelcher', 'squelcher')
      theirs.put(2, 'Hill Giant', 'theirs')
      shockAt(theirs, 'theirs', [])
      expect(theirs.onBattlefield(2, 'theirs').damageMarked).toBe(2)
    })
    it('cannot be countered, and neither can your other spells while it is on the battlefield', () => {
      const own = table()
      own.cast(1, 'Hexing Squelcher', 'squelcher')
      expect(own.cast(2, 'Essence Scatter', 'scatter', { stackObjectId: own.state.stack[0].id }).ok).toBe(true)
      drain(own)
      expect(own.onBattlefield(1, 'squelcher')).toBeTruthy()
      const other = table()
      other.put(1, 'Hexing Squelcher', 'squelcher')
      other.cast(1, 'Grizzly Bears', 'bears')
      expect(other.cast(2, 'Essence Scatter', 'scatter', { stackObjectId: other.state.stack[0].id }).ok).toBe(true)
      drain(other)
      expect(other.onBattlefield(1, 'bears')).toBeTruthy()
      const none = table()
      none.cast(1, 'Grizzly Bears', 'bears')
      expect(none.cast(2, 'Essence Scatter', 'scatter', { stackObjectId: none.state.stack[0].id }).ok).toBe(true)
      drain(none)
      expect(none.onBattlefield(1, 'bears')).toBeFalsy()
    })
  })
})

describe("o4e-one-missing-line", () => {
  const drain = __imp_drain_1
  // O4E: names with one missing line (round 31, O4): counterspells with a delayed follow-up.
  let cards: Map<string, any>
  let cards2: Map<string, any>
  beforeAll(async () => {
    cards2 = await loadCommanderCardMap(['Prison Term', 'Shielded by Faith', 'Hill Giant', 'Grizzly Bears'])
    cards = await loadCommanderCardMap(['Arcane Denial', 'Scattering Stroke', 'Hill Giant', 'Grizzly Bears', 'Jace Beleren', 'Forest', 'Sol Ring', 'Island', 'Bonesplitter', 'Pacifism'])
  })
  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const opposing = (game: any) => {
    expect(game.castAs(2, 'Hill Giant').ok).toBe(true)
    return game.state.stack.at(-1).id as string
  }
  const runTo = (game: any, step: string, turn?: number) => {
    for (let guard = 0; guard < 80 && !(game.state.step === step && (turn === undefined || game.state.turnNumber === turn)); guard += 1) {
      if (game.state.step === 'combatDamage' && !game.state.damageResolved) {
        const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(damage.ok, damage.error).toBe(true)
        Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
        continue
      }
      const result: any = passPriority(game.seats, game.state, game.state.prioritySeatId, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      Object.assign(game.state, result.turnState ?? {})
    }
    expect(game.state.step).toBe(step)
  }

  describe('O4E Arcane Denial', () => {
    const run = (answer: string) => {
      const game = table()
      const id = opposing(game)
      expect(game.cast('Arcane Denial', { stackObjectId: id }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2, 'graveyardCards')).toContain('Hill Giant-card-2')
      expect(game.state.delayedTriggers).toHaveLength(2)
      const hands = [game.seats[0].handCards.length, game.seats[1].handCards.length]
      runTo(game, 'upkeep', 3)
      game.resolve([answer])
      return [game.seats[0].handCards.length - hands[0], game.seats[1].handCards.length - hands[1]]
    }
    it('counters the spell; you draw a card and its controller up to two cards at the next upkeep', () => {
      expect(run('2')).toEqual([1, 2])
    })
    it('lets its controller draw none', () => {
      expect(run('0')).toEqual([1, 0])
    })
  })

  describe('O4E Scattering Stroke', () => {
    const run = (mine: string, theirs: string) => {
      const game = table((copy, seats) => { seats[0].mainDeck.push(copy(mine, 'top-1', 1)); seats[1].mainDeck.push(copy(theirs, 'top-2', 2)) })
      const id = opposing(game)
      expect(game.cast('Scattering Stroke', { stackObjectId: id }).ok).toBe(true)
      game.resolve(['top', 'top'])
      expect(game.ids(2, 'graveyardCards')).toContain('Hill Giant-card-2')
      return game
    }
    it('adds {C} equal to the countered spell\'s mana value at your next main phase when you win the clash', () => {
      const game = run('Hill Giant', 'Grizzly Bears')
      expect(game.state.delayedTriggers).toHaveLength(1)
      runTo(game, 'postcombatMain', 2)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      game.resolve(['yes'])
      expect(game.seats[0].manaCounters.colorless).toBe(4)
    })
    it('adds nothing when you decline the optional mana', () => {
      const game = run('Hill Giant', 'Grizzly Bears')
      runTo(game, 'postcombatMain', 2)
      game.resolve(['no'])
      expect(game.seats[0].manaCounters.colorless).toBe(0)
    })
    it('costs {2}{U}{U} as printed (found by the 27,000 step cost sweep)', () => {
      expect(getCardSpellDefinition(cards.get('Scattering Stroke'))?.manaCost).toEqual({ generic: 2, blue: 2 })
    })
    it('adds nothing when you lose or tie the clash', () => {
      for (const [mine, theirs] of [['Grizzly Bears', 'Hill Giant'], ['Hill Giant', 'Hill Giant']]) {
        const game = run(mine, theirs)
        expect(game.state.delayedTriggers ?? []).toHaveLength(0)
      }
    })
  })

  describe('O4F Prison Term and Shielded by Faith', () => {
    const setup = (aura: string, ownerSeat = 2) => {
      const game = makeTable(cards2)
      game.put(ownerSeat, 'Hill Giant', 'first')
      const card = game.put(1, aura, 'aura') as any
      card.attachedToCardId = 'first'
      return { game, card }
    }
    const enters = (game: any, seat: number, answer: string) => {
      game.put(seat, 'Grizzly Bears', 'newcomer')
      game.trigger([{ type: 'permanent-entered', cardId: 'newcomer', seatId: seat }])
      drain(game, [answer])
    }
    it('Prison Term stops the enchanted creature attacking, blocking and activating', () => {
      const { game } = setup('Prison Term')
      const view = game.view(game.onBattlefield(2, 'first'))
      expect(view.keywords).toContain("Can't block")
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const result: any = declareAttacker(game.seats, game.state, 2, 'first', 1)
      expect(result.ok).toBe(false)
    })
    it('Prison Term moves onto a creature an opponent controls when it enters, if you choose', () => {
      const { game, card } = setup('Prison Term')
      enters(game, 2, 'yes')
      expect(card.attachedToCardId).toBe('newcomer')
      const kept = setup('Prison Term')
      enters(kept.game, 2, 'no')
      expect(kept.card.attachedToCardId).toBe('first')
    })
    it('Prison Term does not move for a creature you control', () => {
      const { game, card } = setup('Prison Term')
      enters(game, 1, 'yes')
      expect(card.attachedToCardId).toBe('first')
    })
    it('Shielded by Faith gives indestructible and moves onto any creature that enters, yours too', () => {
      const { game, card } = setup('Shielded by Faith', 1)
      expect(game.view(game.onBattlefield(1, 'first')).keywords).toContain('Indestructible')
      enters(game, 1, 'yes')
      expect(card.attachedToCardId).toBe('newcomer')
      expect(game.view(game.onBattlefield(1, 'newcomer')).keywords).toContain('Indestructible')
      expect(game.view(game.onBattlefield(1, 'first')).keywords ?? []).not.toContain('Indestructible')
    })
  })
})

describe("o4g-one-missing-line", () => {
  const drain = __imp_drain_2
  // O4G: names with one missing line (round 31, O4): searches.
  const NAMES = ['Grasping Current', 'Mythos of Brokkos', 'Grizzly Bears', 'Hill Giant', 'Jace, Ingenious Mind-Mage', 'Island', 'Forest', 'Sol Ring', 'Bonesplitter', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const library = (game: any, names: string[]) => {
    game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
  }

  describe('O4G Grasping Current', () => {
    it('returns up to two target creatures to their owners\' hands and finds Jace in the library', () => {
      const game = table()
      library(game, ['Island', 'Jace, Ingenious Mind-Mage', 'Forest'])
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      const cast = game.cast(1, 'Grasping Current', 'current', { targetCardIds: ['mine', 'theirs'] })
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['lib-1'])
      expect(game.ids(game.seats[0].handCards)).toEqual(expect.arrayContaining(['mine', 'lib-1']))
      expect(game.ids(game.seats[1].handCards)).toContain('theirs')
      expect(game.onBattlefield(1, 'mine')).toBeUndefined()
    })
    it('takes Jace from the graveyard when it is there, and works with no target', () => {
      const game = table()
      library(game, ['Island'])
      game.put(1, 'Jace, Ingenious Mind-Mage', 'jace', 'graveyardCards')
      const cast = game.cast(1, 'Grasping Current', 'current', { targetCardIds: [] })
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['jace', 'no'])
      expect(game.ids(game.seats[0].handCards)).toContain('jace')
    })
  })

  describe('O4G Mythos of Brokkos', () => {
    const cast = (mana: any, extra?: (game: any) => void) => {
      const game = table()
      game.seats[0].manaCounters = { ...none, ...mana }
      library(game, ['Island', 'Sol Ring', 'Forest'])
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Bonesplitter', 'splitter', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      extra?.(game)
      const result = game.cast(1, 'Mythos of Brokkos', 'mythos')
      expect(result.ok, result.error).toBe(true)
      return game
    }
    it('with {U}{B} spent, searches a card into the graveyard first, which may then be returned', () => {
      const game = cast({ green: 2, blue: 1, black: 1 })
      drain(game, ['lib-1', 'lib-1,bears'])
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['bears', 'lib-1'])
      expect(game.seats[0].mainDeck).toHaveLength(2)
    })
    it('without both colors spent only returns up to two permanent cards from the graveyard', () => {
      const game = cast({ green: 4 })
      drain(game, ['bears,splitter'])
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['bears', 'splitter'])
      expect(game.seats[0].mainDeck).toHaveLength(3)
      const blueOnly = cast({ green: 3, blue: 1 })
      drain(blueOnly, ['bears'])
      expect(blueOnly.seats[0].mainDeck).toHaveLength(3)
    })
  })
})

describe("o4h-one-missing-line", () => {
  const drain = __imp_drain_1
  // O4H: names with one missing line (round 31, O4): animation until your next turn.
  let cards: Map<string, any>
  let cards2: Map<string, any>
  let cards3: Map<string, any>
  beforeAll(async () => {
    cards3 = await loadCommanderCardMap(["Gideon's Sacrifice", 'Shock', 'Hill Giant', 'Grizzly Bears', 'Colossal Dreadmaw'])
    cards2 = await loadCommanderCardMap(['Wall Crawl', 'Giant Spider', 'Wall of Stone', 'Grizzly Bears'])
    cards = await loadCommanderCardMap(['Sylvan Awakening', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Sol Ring', 'Island', 'Bonesplitter', 'Pacifism'])
  })
  const runTo = (game: any, step: string, turn: number) => {
    for (let guard = 0; guard < 200 && !(game.state.step === step && game.state.turnNumber === turn); guard += 1) {
      if (game.state.step === 'combatDamage' && !game.state.damageResolved) {
        const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(damage.ok, damage.error).toBe(true)
        Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
        continue
      }
      const result: any = passPriority(game.seats, game.state, game.state.prioritySeatId, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      Object.assign(game.state, result.turnState ?? {})
    }
    expect(game.state.step).toBe(step)
  }

  describe('O4H Sylvan Awakening', () => {
    it('makes each land you control a 2/2 Elemental creature with reach, indestructible and haste until your next turn', () => {
      const game = c7Table(cards)
      expect(game.cast('Sylvan Awakening', {}).ok).toBe(true)
      game.resolve()
      const forest = game.seats[0].battlefieldCards.find((card: any) => card.id === 'forest-1')
      const view = (card: any) => refreshBattlefieldRuleEffects(game.seats, game.state) ?? deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state) as any
      expect(view(forest)).toMatchObject({ power: 2, toughness: 2 })
      expect(view(forest).typeLine).toMatch(/Land/)
      expect(view(forest).typeLine).toMatch(/Creature/)
      expect(view(forest).typeLine).toMatch(/Elemental/)
      expect(view(forest).keywords).toEqual(expect.arrayContaining(['Reach', 'Indestructible', 'Haste']))
      const theirs = game.seats[1].battlefieldCards.find((card: any) => card.id === 'forest-2')
      expect(view(theirs).typeLine).not.toMatch(/Creature/)
      runTo(game, 'upkeep', 3)
      expect(view(forest).typeLine).toMatch(/Creature/)
      runTo(game, 'upkeep', 4)
      expect(view(forest).typeLine).not.toMatch(/Creature/)
    })
  })

  describe('O4H Wall Crawl', () => {
    const crawl = () => {
      const game = makeTable(cards2)
      game.put(1, 'Giant Spider', 'spider')
      const cast = game.cast(1, 'Wall Crawl', 'crawl')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      return game
    }
    it('creates a 2/1 Spider with reach and gains 1 life for each Spider you control', () => {
      const game = crawl()
      const token = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Spider')
      expect(token).toBeTruthy()
      expect(game.view(token)).toMatchObject({ power: 3, toughness: 2 })
      expect(game.view(token).keywords).toContain('Reach')
      expect(game.seats[0].lifeTotal).toBe(22)
    })
    it('gives Spiders you control +1/+1, not other creatures or the opponent\'s Spiders', () => {
      const game = crawl()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Giant Spider', 'theirs')
      expect(game.view(game.onBattlefield(1, 'spider')).power).toBe(Number(cards2.get('Giant Spider').power) + 1)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(Number(cards2.get('Grizzly Bears').power))
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(Number(cards2.get('Giant Spider').power))
    })
    it('makes Spiders unblockable by creatures with defender only', () => {
      const game = crawl()
      game.put(2, 'Wall of Stone', 'wall')
      game.put(2, 'Grizzly Bears', 'bears')
      attack(game, 'spider')
      runToStep(game, 'declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, 'wall', 'spider') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'bears', 'spider') as any).ok).toBe(true)
    })
  })

  describe('O4H Gideon\'s Sacrifice', () => {
    it('moves all damage that would be dealt this turn to you and your permanents onto the chosen creature, not the opponent\'s', () => {
      const game = makeTable(cards3)
      game.put(1, 'Colossal Dreadmaw', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.cast(1, "Gideon's Sacrifice", 'sacrifice').ok).toBe(true)
      drain(game, ['giant'])
      game.cast(2, 'Shock', 'shock1', { targetSeatId: 1 }); drain(game)
      game.cast(2, 'Shock', 'shock2', { targetCardId: 'bears' }); drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.onBattlefield(1, 'giant').damageMarked).toBe(4)
      game.cast(1, 'Shock', 'shock3', { targetCardId: 'theirs' }); drain(game)
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
    })
    it('leaves the damage where it was when the chosen permanent is gone', () => {
      const game = makeTable(cards3)
      game.put(1, 'Colossal Dreadmaw', 'big')
      game.cast(1, "Gideon's Sacrifice", 'sacrifice'); drain(game, ['big'])
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'big')
      game.cast(2, 'Shock', 'shock', { targetSeatId: 1 }); drain(game)
      expect(game.seats[0].lifeTotal).toBe(18)
    })
  })
})

describe("o4i-one-missing-line", () => {
  // O4I: names with one missing line (round 31, O4): a Saga with an "if you don't" branch.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Origin of the Avengers', 'Spider-Ham, Peter Porker', 'Power Pack', 'Grizzly Bears', 'Hill Giant', 'Island']) })
  // Resolves the top of the stack once, as the server does (the table helper queues the resolution's events a second time).
  const table = () => {
    const game = makeTable(cards)
    game.resolve = () => {
      const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      return resolved
    }
    return game
  }
  const drain = (game: any, prefer: string[] = []) => {
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.value ?? option.id)
        const value = prefer.find((entry) => options.includes(entry)) ?? (options.includes('yes') || options.length === 0 ? 'yes' : options[0])
        game.answer(choice.chooserSeatId, { value })
      } else game.resolve()
    }
  }
  // The Saga's next chapter, as the game adds it (714.3b).
  const advance = (game: any) => {
    game.state.step = 'draw'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
    game.state.step = 'precombatMain'
  }
  const saga = (game: any, lore: number) => {
    const card = game.put(1, 'Origin of the Avengers', 'saga') as any
    card.loreCounters = lore
    return card
  }

  describe('O4I Origin of the Avengers', () => {
    it('chapter I scries 2 on entering', () => {
      const game = table()
      expect(game.cast(1, 'Origin of the Avengers', 'saga').ok).toBe(true)
      game.resolve()
      game.resolve()
      expect(game.state.pendingInspectionSeatId).toBe(1)
      expect(game.seats[0].pendingInspectionCount).toBe(2)
    })
    it('chapter II puts a Hero creature card with mana value 3 or less from your hand, without drawing', () => {
      const game = table()
      saga(game, 1)
      game.put(1, 'Spider-Ham, Peter Porker', 'hero', 'handCards')
      advance(game)
      drain(game, ['hero'])
      expect(game.onBattlefield(1, 'hero')).toBeTruthy()
      expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual([])
    })
    it('chapter II draws a card when you decline, and when no card qualifies (a mana value 5 Hero, a non-Hero)', () => {
      const declined = table()
      saga(declined, 1)
      declined.put(1, 'Spider-Ham, Peter Porker', 'hero', 'handCards')
      advance(declined)
      drain(declined, ['decline'])
      expect(declined.onBattlefield(1, 'hero')).toBeUndefined()
      expect(declined.seats[0].handCards).toHaveLength(2)
      const none = table()
      saga(none, 1)
      none.put(1, 'Power Pack', 'big', 'handCards')
      none.put(1, 'Grizzly Bears', 'bears', 'handCards')
      advance(none)
      drain(none)
      expect(none.onBattlefield(1, 'big')).toBeUndefined()
      expect(none.onBattlefield(1, 'bears')).toBeUndefined()
      expect(none.seats[0].handCards).toHaveLength(3)
    })
    it('chapter III puts a +1/+1 counter on each creature you control, not the opponent\'s', () => {
      const game = table()
      saga(game, 2)
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'theirs')
      advance(game)
      drain(game)
      const counters = (seat: number, id: string) => getCounterAmount(game.onBattlefield(seat, id), '+1/+1')
      expect([counters(1, 'mine'), counters(1, 'giant'), counters(2, 'theirs')]).toEqual([1, 1, 0])
    })
  })
})

describe("o4j-one-missing-line", () => {
  const drain = __imp_drain_2
  // O4J: names with one missing line (round 31, O4): a keyword granted to a Bird, a control change the opponent chooses.
  const NAMES = ['Soraya the Falconer', 'Evangelize', 'Storm Crow', 'Grizzly Bears', 'Hill Giant', 'Birds of Paradise']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('O4J Soraya the Falconer', () => {
    it('gives every Bird creature +1/+1, yours and the opponent\'s', () => {
      const game = table()
      game.put(1, 'Soraya the Falconer', 'soraya')
      game.put(1, 'Storm Crow', 'mine')
      game.put(2, 'Storm Crow', 'theirs')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.onBattlefield(1, 'mine')).power).toBe(Number(cards.get('Storm Crow').power) + 1)
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(Number(cards.get('Storm Crow').power) + 1)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(Number(cards.get('Grizzly Bears').power))
      expect(game.view(game.onBattlefield(1, 'soraya')).power).toBe(2)
    })
    it('gives a target Bird banding until end of turn, and only a Bird', () => {
      const game = table()
      game.put(1, 'Soraya the Falconer', 'soraya')
      game.put(1, 'Storm Crow', 'crow')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('soraya', { targetCardId: 'bears' }).ok).toBe(false)
      const result = game.activate('soraya', { targetCardId: 'crow' })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'crow')).keywords).toContain('Banding')
      expect(game.view(game.onBattlefield(1, 'bears')).keywords ?? []).not.toContain('Banding')
    })
  })

  describe('O4J Evangelize', () => {
    it('gives you the creature the opponent chooses from those they control', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Birds of Paradise', 'mine')
      const cast = game.cast(1, 'Evangelize', 'evangelize')
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['bears'])
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('evangelize')
    })
    it('with buyback returns to your hand; cannot be cast when no opponent controls a legal creature target (CR 601.2c)', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.cast(1, 'Evangelize', 'evangelize', {}, { buyback: true })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('evangelize')
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      const empty = table()
      const none = empty.cast(1, 'Evangelize', 'evangelize')
      expect(none.ok).toBe(false)
      expect(empty.seats[0].battlefieldCards).toHaveLength(0)
    })
  })
})

describe("o4k-one-missing-line", () => {
  const advance = __imp_advance_3
  const drain = __imp_drain_1
  // O4K: names with one missing line (round 31, O4): X target creatures, and player targets with a gain.
  const NAMES = ['Curse of the Swine', 'Disorder in the Court', 'Reward the Faithful', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const names = (game: any, seat: number) => game.seats[seat - 1].battlefieldCards.map((card: any) => card.name)

  describe('O4K Curse of the Swine', () => {
    it('exiles X target creatures and gives each one\'s controller a 2/2 Boar', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.put(2, 'Serra Angel', 'angel')
      const cast = game.cast(1, 'Curse of the Swine', 'curse', { targetCardIds: ['mine', 'theirs'] }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(names(game, 1)).toEqual(['Boar'])
      expect(names(game, 2).sort()).toEqual(['Boar', 'Serra Angel'])
      expect(game.ids(game.seats[0].exileCards)).toContain('mine')
      expect(game.ids(game.seats[1].exileCards)).toContain('theirs')
      expect(game.view(game.seats[1].battlefieldCards.find((card: any) => card.name === 'Boar'))).toMatchObject({ power: 2, toughness: 2 })
    })
    it('needs exactly X targets', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      expect(game.cast(1, 'Curse of the Swine', 'curse', { targetCardIds: ['mine'] }, { xValue: 2 }).ok).toBe(false)
    })
  })

  describe('O4K Disorder in the Court', () => {
    it('exiles X target creatures, makes X Clues, and returns the creatures tapped at the next end step', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      const cast = game.cast(1, 'Disorder in the Court', 'disorder', { targetCardIds: ['mine', 'theirs'] }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(names(game, 1)).toEqual(['Clue', 'Clue'])
      expect(game.onBattlefield(1, 'mine')).toBeUndefined()
      advance(game, 'postcombatMain')
      drain(game)
      expect(game.onBattlefield(1, 'mine')?.rotation).toBe(90)
      expect(game.onBattlefield(2, 'theirs')?.rotation).toBe(90)
    })
  })

  describe('O4K Reward the Faithful', () => {
    it('gains life for each target player equal to the greatest mana value among your permanents', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Sol Ring', 'ring')
      game.put(2, 'Hill Giant', 'theirs')
      const cast = game.cast(1, 'Reward the Faithful', 'reward', { targetSeatIds: [1, 2] })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(25)
      expect(game.seats[1].lifeTotal).toBe(25)
    })
    it('works with a single target and with none', () => {
      const one = table()
      one.put(1, 'Grizzly Bears', 'bears')
      expect(one.cast(1, 'Reward the Faithful', 'reward', { targetSeatIds: [2] }).ok).toBe(true)
      drain(one)
      expect(one.seats[1].lifeTotal).toBe(22)
      expect(one.seats[0].lifeTotal).toBe(20)
      const zero = table()
      expect(zero.cast(1, 'Reward the Faithful', 'reward', { targetSeatIds: [] }).ok).toBe(true)
      drain(zero)
      expect(zero.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20])
    })
  })
})

describe("o4l-one-missing-line", () => {
  const drain = __imp_drain_1
  // O4L: names with one missing line (round 31, O4): Ogre-Head Helm.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Ogre-Head Helm', 'Grizzly Bears', 'Hill Giant', 'Island']) })
  const setup = (attached: boolean) => {
    const game = makeTable(cards)
    const helm = game.put(1, 'Ogre-Head Helm', 'helm') as any
    game.put(1, 'Grizzly Bears', 'bears')
    if (attached) helm.attachedToCardId = 'bears'
    for (const id of ['h1', 'h2']) game.put(1, 'Island', id, 'handCards')
    return game
  }
  const strike = (game: any, attacker: string, answers: string[]) => {
    attack(game, attacker)
    finishBlocks(game)
    dealCombatDamage(game)
    drain(game, answers)
  }

  describe('O4L Ogre-Head Helm', () => {
    it('as a creature: may sacrifice itself when it deals combat damage to a player; discard hand then draw three', () => {
      const game = setup(false)
      strike(game, 'helm', ['yes'])
      expect(game.onBattlefield(1, 'helm')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['helm', 'h1', 'h2']))
      expect(game.seats[0].handCards).toHaveLength(3)
    })
    it('keeps everything when you decline', () => {
      const game = setup(false)
      strike(game, 'helm', ['no'])
      expect(game.onBattlefield(1, 'helm')).toBeTruthy()
      expect(game.seats[0].handCards).toHaveLength(2)
    })
    it('equipped: gives +2/+2 and the equipped creature is the one sacrificed', () => {
      const game = setup(true)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(4)
      strike(game, 'bears', ['yes'])
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.onBattlefield(1, 'helm')).toBeTruthy()
      expect(game.seats[0].handCards).toHaveLength(3)
    })
  })
})

describe("o4m-one-missing-line", () => {
  const drain = __imp_drain_1
  const runTo = runToStep
  // O4M: names with one missing line (round 31, O4): enchantments that return themselves to hand as a cost.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Krasis Incubation', 'Gossamer Chains', 'Grizzly Bears', 'Hill Giant']) })

  describe('O4M Krasis Incubation', () => {
    it('stops the enchanted creature attacking, blocking and activating', () => {
      const game = makeTable(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      const aura = game.put(1, 'Krasis Incubation', 'aura') as any
      aura.attachedToCardId = 'bears'
      expect(game.view(game.onBattlefield(2, 'bears')).keywords).toContain("Can't block")
    })
    it('returns to hand and puts two +1/+1 counters on the creature it enchanted', () => {
      const game = makeTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      const aura = game.put(1, 'Krasis Incubation', 'aura') as any
      aura.attachedToCardId = 'bears'
      const result = game.activate('aura')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('aura')
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(4)
    })
  })

  describe('O4M Gossamer Chains', () => {
    const combat = () => {
      const game = makeTable(cards)
      game.put(1, 'Gossamer Chains', 'chains')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'blocker')
      attack(game, 'giant', 'bears')
      runTo(game, 'declareBlockers')
      block(game, 'blocker', 'bears')
      return game
    }
    it('prevents the combat damage of a target unblocked creature, returning itself', () => {
      const game = combat()
      finishBlocks(game)
      const result = game.activate('chains', { targetCardId: 'giant' })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('chains')
      dealCombatDamage(game)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('cannot target a blocked creature', () => {
      const game = combat()
      finishBlocks(game)
      expect(game.activate('chains', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("o4n-one-missing-line", () => {
  const drain = __imp_drain_1
  // O4N: names with one missing line (round 31, O4): Alpharael, Stonechosen.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Alpharael, Stonechosen', 'Grizzly Bears', 'Shock', 'Island']) })

  describe('O4N Alpharael, Stonechosen', () => {
    it('has Ward—Discard a card at random: countered unless the opponent discards, only possible with cards in hand', () => {
      const declined = makeTable(cards)
      declined.put(1, 'Alpharael, Stonechosen', 'alpharael')
      declined.put(2, 'Island', 'i1', 'handCards')
      declined.cast(2, 'Shock', 'shock', { targetCardId: 'alpharael' }); drain(declined, ['decline'])
      expect(declined.onBattlefield(1, 'alpharael').damageMarked ?? 0).toBe(0)
      expect(declined.ids(declined.seats[1].handCards)).toContain('i1')
      const paid = makeTable(cards)
      paid.put(1, 'Alpharael, Stonechosen', 'alpharael')
      paid.put(2, 'Island', 'i1', 'handCards')
      paid.cast(2, 'Shock', 'shock', { targetCardId: 'alpharael' }); drain(paid, ['pay'])
      expect(paid.onBattlefield(1, 'alpharael').damageMarked).toBe(2)
      expect(paid.ids(paid.seats[1].graveyardCards)).toContain('i1')
      const empty = makeTable(cards)
      empty.put(1, 'Alpharael, Stonechosen', 'alpharael')
      empty.cast(2, 'Shock', 'shock', { targetCardId: 'alpharael' }); drain(empty)
      expect(empty.onBattlefield(1, 'alpharael').damageMarked ?? 0).toBe(0)
    })
    it('Void: when it attacks after a nonland permanent left the battlefield, the defending player loses half their life rounded up', () => {
      const game = makeTable(cards)
      game.put(1, 'Alpharael, Stonechosen', 'alpharael')
      game.put(2, 'Grizzly Bears', 'bears')
      kill(game, 'bears')
      game.seats[1].lifeTotal = 15
      attack(game, 'alpharael')
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(7)
    })
    it('does nothing when nothing left the battlefield this turn', () => {
      const game = makeTable(cards)
      game.put(1, 'Alpharael, Stonechosen', 'alpharael')
      attack(game, 'alpharael')
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("o5a-restrictions-and-cost-reductions", () => {
  // O5A: an activation only while the source attacks (Gerrard Capashen), a graveyard return only after an opponent was dealt damage (Skarrgan Firebird),
  // a colored cost reduction per green creature (Khalni Hydra) and a discard of four from a spell cast in your main phase (Haunting Hymn).
  const NAMES = ['Gerrard Capashen', 'Skarrgan Firebird', 'Khalni Hydra', 'Haunting Hymn', 'Grizzly Bears', 'Llanowar Elves', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const hand = (game: any, seat: number, count: number) => { for (let i = 0; i < count; i += 1) game.put(seat, 'Island', `h${seat}-${i}`, 'handCards') }

  describe('O5A Gerrard Capashen', () => {
    it('gains 1 life for each card in target opponent\'s hand at your upkeep', () => {
      const game = table()
      game.put(1, 'Gerrard Capashen', 'gerrard'); hand(game, 2, 3)
      game.step('untap', 1)
      game.drain([])
      expect(game.seats[0].lifeTotal).toBe(23)
      // Not at the opponent's upkeep.
      game.step('untap', 2)
      game.drain([])
      expect(game.seats[0].lifeTotal).toBe(23)
    })
    it('taps a creature for {3}{W} only while Gerrard is attacking', () => {
      const game = table()
      game.put(1, 'Gerrard Capashen', 'gerrard'); game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('gerrard', { index: 0, targetCardId: 'giant' }).ok).toBe(false)
      game.attack('gerrard')
      game.drain([])
      game.act('gerrard', { index: 0, targetCardId: 'giant' })
      expect(game.find('giant').rotation).toBe(90)
    })
  })

  describe('O5A Skarrgan Firebird', () => {
    it('returns from the graveyard for {R}{R}{R} only if an opponent was dealt damage this turn', () => {
      const game = table()
      game.put(1, 'Skarrgan Firebird', 'bird', 'graveyardCards')
      expect(game.activate('bird').ok).toBe(false)
      game.state.damageDealtToSeatsThisTurn = { 1: 5 }
      expect(game.activate('bird').ok).toBe(false)
      game.state.damageDealtToSeatsThisTurn = { 2: 1 }
      game.act('bird')
      expect(game.zone(1, 'handCards')).toContain('bird')
      expect(game.zone(1, 'graveyardCards')).not.toContain('bird')
    })
  })

  describe('O5A Khalni Hydra', () => {
    const castWith = (greens: number) => {
      const game = table()
      for (let i = 0; i < greens; i += 1) game.put(1, 'Llanowar Elves', `elf${i}`)
      game.put(1, 'Hill Giant', 'giant')
      return game
    }
    const tryCast = (game: any, green: number) => {
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green, colorless: 0 }
      return game.castRaw(1, 'Khalni Hydra', 'hydra', {}, {})
    }
    it('costs {G} less for each green creature you control', () => {
      expect(tryCast(castWith(0), 7).ok).toBe(false)
      expect(tryCast(castWith(0), 8).ok).toBe(true)
      expect(tryCast(castWith(3), 5).ok).toBe(true)
      expect(tryCast(castWith(3), 4).ok).toBe(false)
    })
  })

  describe('O5A Haunting Hymn', () => {
    it('makes the target player discard four cards in your main phase, two otherwise', () => {
      const game = table()
      hand(game, 2, 6)
      game.run('Haunting Hymn', { targetSeatId: 2 })
      expect(game.seats[1].handCards.length).toBe(2)
      expect(game.seats[1].graveyardCards.length).toBe(4)
    })
    it('discards two cards when cast outside your main phase', () => {
      const game = table()
      hand(game, 2, 6)
      game.state.step = 'declareAttackers'
      game.run('Haunting Hymn', { targetSeatId: 2 })
      expect(game.seats[1].handCards.length).toBe(4)
    })
  })
})

describe("o5b-kor-damage-redirect", () => {
  // O5B: Kor Chant and Kor Dirge: all damage a chosen source would deal to your creature this turn is dealt to another target creature instead.
  const NAMES = ['Kor Chant', 'Kor Dirge', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  // `source` deals `amount` damage to the creature `to`.
  const hit = (game: any, source: string, to: string, amount: number) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const events: any[] = []
    const error = dealDamageForRules(game.seats, game.state, { sourceCardId: source, controllerSeatId: 2 }, { sourceCardId: source, targetCardId: to }, events, () => amount)
    expect(error).toBeUndefined()
    game.trigger(events)
  }

  describe.each(['Kor Chant', 'Kor Dirge'])('O5B %s', (name) => {
    it('redirects damage from the chosen source to the other creature, and not damage from another source', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Craw Wurm', 'other'); game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast(name, { targetCardId: 'mine', secondTargetCardId: 'other' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['giant'])
      hit(game, 'giant', 'mine', 3)
      expect(game.find('other')?.damageMarked).toBe(3)
      expect(game.find('mine')?.damageMarked ?? 0).toBe(0)
    })
    it('leaves damage from other sources on the creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Craw Wurm', 'other'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Hill Giant', 'wolf')
      const cast = game.cast(name, { targetCardId: 'mine', secondTargetCardId: 'other' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['giant'])
      hit(game, 'wolf', 'mine', 2)
      expect(game.find('other')?.damageMarked ?? 0).toBe(0)
      expect(game.find('mine')?.damageMarked).toBe(2)
    })
    it('cannot target the same creature twice or an opponent\'s creature first', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Craw Wurm', 'other')
      expect(game.cast(name, { targetCardId: 'mine', secondTargetCardId: 'mine' }).ok).toBe(false)
      expect(game.cast(name, { targetCardId: 'other', secondTargetCardId: 'mine' }).ok).toBe(false)
    })
  })
})

describe("o5c-postmortem-lunge", () => {
  // O5C: Postmortem Lunge returns a creature card with mana value X from your graveyard with haste and exiles it at the beginning of the next end step.
  const NAMES = ['Postmortem Lunge', 'Grizzly Bears', 'Craw Wurm', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('O5C Postmortem Lunge', () => {
    it('returns a creature card with mana value X with haste and exiles it at the next end step', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Craw Wurm', 'wurm', 'graveyardCards')
      game.run('Postmortem Lunge', { targetCardId: 'bears' }, { xValue: 2 })
      const bears = game.find('bears')
      expect(bears).toBeTruthy()
      expect(game.view(bears).keywords ?? game.view(bears).abilities ?? []).toContain('Haste')
      game.step('postcombatMain', 1)
      game.drain([])
      expect(game.find('bears')).toBeUndefined()
      expect(game.zone(1, 'exileCards')).toContain('bears')
    })
    it('cannot target a creature card whose mana value is not X, or one in another graveyard', () => {
      const game = table()
      game.put(1, 'Craw Wurm', 'wurm', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      expect(game.cast('Postmortem Lunge', { targetCardId: 'wurm' }, { xValue: 2 }).ok).toBe(false)
      expect(game.cast('Postmortem Lunge', { targetCardId: 'theirs' }, { xValue: 2 }).ok).toBe(false)
    })
  })
})

describe("o5d-defossilize-and-hundred-handed-one", () => {
  const runTo = runToStep
  // O5D: Defossilize (return, then explore twice) and Hundred-Handed One (monstrous: reach and blocks any number of creatures).
  const NAMES = ['Defossilize', 'Hundred-Handed One', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Serra Angel', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const lib = (game: any, seat: number, names: string[]) => {
    game.seats[seat - 1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib${index}`, ownerSeatId: seat }))
  }

  describe('O5D Defossilize', () => {
    it('returns the creature card and it explores twice: a land goes to hand, a nonland card gives a +1/+1 counter', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      lib(game, 1, ['Forest', 'Craw Wurm', 'Island'])
      game.run('Defossilize', { targetCardId: 'bears' })
      expect(game.find('bears')).toBeTruthy()
      // The top card is the last of the list. Explore 1: Island to hand. Explore 2: Craw Wurm is not a land, so a +1/+1 counter (the card stays on top or goes to the graveyard).
      expect(game.zone(1, 'handCards')).toContain('lib2')
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('cannot target a creature card in an opponent\'s graveyard', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      expect(game.cast('Defossilize', { targetCardId: 'theirs' }).ok).toBe(false)
    })
  })

  describe('O5D Hundred-Handed One', () => {
    const setup = () => {
      const game = table()
      game.put(2, 'Hundred-Handed One', 'hand')
      game.put(1, 'Hill Giant', 'a'); game.put(1, 'Grizzly Bears', 'b'); game.put(1, 'Craw Wurm', 'c')
      for (const id of ['a', 'b', 'c']) game.find(id).enteredTurnNumber = 0
      return game
    }
    const blockAll = (game: any) => {
      game.attack('a', 'b', 'c')
      runTo(game, 'declareBlockers')
      game.state.prioritySeatId = 2
      return ['a', 'b', 'c'].map((id) => (declareBlocker(game.seats, game.state, 2, 'hand', id) as any).ok)
    }
    it('blocks only one creature before it is monstrous', () => {
      expect(blockAll(setup())).toEqual([true, false, false])
    })
    it('is monstrous after {3}{W}{W}{W}: three counters, reach, and it can block any number of creatures', () => {
      const game = setup()
      game.seats[1].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      game.state.prioritySeatId = 2
      const result = game.activate('hand', { seatId: 2 })
      expect(result.ok, result.error).toBe(true)
      game.drain([])
      expect(game.find('hand').plusOneCounters).toBe(3)
      expect(game.view(game.find('hand')).keywords ?? []).toContain('Reach')
      expect(blockAll(game)).toEqual([true, true, true])
    })
    it('cannot become monstrous twice', () => {
      const game = setup()
      game.state.prioritySeatId = 2
      game.activate('hand', { seatId: 2 }); game.drain([])
      game.state.prioritySeatId = 2
      game.activate('hand', { seatId: 2 }); game.drain([])
      expect(game.find('hand').plusOneCounters).toBe(3)
    })
  })
})

describe("o5e-desert-wurm-and-iroas", () => {
  // O5E: Colossal Rattlewurm (flash with a Desert, a graveyard Desert search) and Iroas, God of Victory (devotion to red and white, menace, prevention for attackers),
  // and the engine's devotion to two colors.
  const NAMES = ['Colossal Rattlewurm', 'Iroas, God of Victory', 'Hashep Oasis', 'Boros Reckoner', 'Serra Angel', 'Hill Giant', 'Grizzly Bears', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const hit = (game: any, source: string, to: string, amount: number) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const events: any[] = []
    const error = dealDamageForRules(game.seats, game.state, { sourceCardId: source, controllerSeatId: 2 }, { sourceCardId: source, targetCardId: to }, events, () => amount)
    expect(error).toBeUndefined()
  }

  describe('O5E Colossal Rattlewurm', () => {
    it('can be cast at instant speed only while you control a Desert', () => {
      const game = table()
      game.state.step = 'declareAttackers'; game.state.activeSeatId = 2
      expect(game.cast('Colossal Rattlewurm', {}).ok).toBe(false)
      const other = table()
      other.state.step = 'declareAttackers'; other.state.activeSeatId = 2
      other.put(1, 'Hashep Oasis', 'oasis')
      const cast = other.cast('Colossal Rattlewurm', {})
      expect(cast.ok, cast.error).toBe(true)
    })
    it('exiles itself from the graveyard for {1}{G} to fetch a Desert tapped', () => {
      const game = table()
      game.put(1, 'Colossal Rattlewurm', 'wurm', 'graveyardCards')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Hashep Oasis')), id: 'oasis', ownerSeatId: 1 })
      game.act('wurm', {}, ['oasis'])
      expect(game.zone(1, 'exileCards')).toContain('wurm')
      expect(game.find('oasis')?.rotation).toBe(90)
    })
  })

  describe('O5E Iroas, God of Victory', () => {
    it('counts a hybrid red-white symbol once toward devotion to red and white', () => {
      const game = table()
      game.put(1, 'Iroas, God of Victory', 'iroas'); game.put(1, 'Boros Reckoner', 'reckoner')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      // 2 (Iroas) + 3 (three {R/W} symbols, once each) = 5, under seven.
      expect(game.view(game.find('iroas')).typeLine).not.toMatch(/Creature/)
      game.put(1, 'Hill Giant', 'h'); game.put(1, 'Hill Giant', 'h2')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.view(game.find('iroas')).typeLine).toMatch(/Creature/)
    })
    it('is not a creature while devotion to red and white is under seven, and is one at seven', () => {
      const game = table()
      game.put(1, 'Iroas, God of Victory', 'iroas')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.view(game.find('iroas')).typeLine).not.toMatch(/Creature/)
      game.put(1, 'Serra Angel', 'a1'); game.put(1, 'Serra Angel', 'a2'); game.put(1, 'Hill Giant', 'h')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.view(game.find('iroas')).typeLine).toMatch(/Creature/)
      // An opponent's permanents don't count.
      const other = table()
      other.put(1, 'Iroas, God of Victory', 'iroas'); other.put(2, 'Serra Angel', 'a1'); other.put(2, 'Serra Angel', 'a2'); other.put(2, 'Hill Giant', 'h')
      refreshBattlefieldRuleEffects(other.seats, other.state)
      expect(other.view(other.find('iroas')).typeLine).not.toMatch(/Creature/)
    })
    it('gives your creatures menace and prevents damage to your attacking creatures only', () => {
      const game = table()
      game.put(1, 'Iroas, God of Victory', 'iroas'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'foe')
      game.find('giant').enteredTurnNumber = 0
      game.attack('giant')
      game.drain([])
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(JSON.stringify(game.view(game.find('giant')).keywords ?? [])).toContain('Menace')
      expect(JSON.stringify(game.view(game.find('foe')).keywords ?? [])).not.toContain('Menace')
      hit(game, 'foe', 'giant', 3)
      hit(game, 'foe', 'bears', 3)
      expect(game.find('giant').damageMarked ?? 0).toBe(0)
      expect(game.find('bears').damageMarked).toBe(3)
    })
  })
})

describe("o5f-fiend-brawl-and-mice", () => {
  // O5F: Mycosynth Fiend (poison counters of all opponents), Longstalk Brawl (a gift, a counter, a fight) and Three Blind Mice (a Saga copying tokens).
  const NAMES = ['Mycosynth Fiend', 'Longstalk Brawl', 'Three Blind Mice', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const plus = (card: any) => getCounterAmount(card, '+1/+1')

  describe('O5F Mycosynth Fiend', () => {
    it('gets +1/+1 for each poison counter your opponents have, not your own', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Mycosynth Fiend', 'fiend')
      expect([game.view(game.find('fiend')).power, game.view(game.find('fiend')).toughness]).toEqual([2, 2])
      game.seats[1].poisonCounters = 3
      game.seats[0].poisonCounters = 4
      expect([game.view(game.find('fiend')).power, game.view(game.find('fiend')).toughness]).toEqual([5, 5])
    })
    it('adds the poison counters of several opponents', () => {
      const game: any = familyTable(cards)
      game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', poisonCounters: 2 })
      game.put(1, 'Mycosynth Fiend', 'fiend')
      game.seats[1].poisonCounters = 3
      expect(game.view(game.find('fiend')).power).toBe(7)
    })
  })

  describe('O5F Longstalk Brawl', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      game.put(1, 'Craw Wurm', 'mine'); game.put(2, 'Grizzly Bears', 'foe')
      return game
    }
    it('with the gift promised: the opponent creates a tapped Fish, your creature gets a +1/+1 counter, then they fight', () => {
      const game = setup()
      const cast = game.cast('Longstalk Brawl', { targetCardId: 'mine', secondTargetCardId: 'foe' }, { giftPromised: true, giftTargetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([])
      const fish = game.tokens(2, 'Fish')
      expect(fish.length).toBe(1)
      expect(fish[0].rotation).toBe(90)
      expect(plus(game.find('mine'))).toBe(1)
      // The 7/5 Craw Wurm (with the counter) takes 2 and kills the 2/2.
      expect(game.find('foe')).toBeUndefined()
      expect(game.find('mine').damageMarked).toBe(2)
    })
    it('without the gift: no Fish and no counter', () => {
      const game = setup()
      const cast = game.cast('Longstalk Brawl', { targetCardId: 'mine', secondTargetCardId: 'foe' }, {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([])
      expect(game.tokens(2, 'Fish').length).toBe(0)
      expect(plus(game.find('mine'))).toBe(0)
      expect(game.find('foe')).toBeUndefined()
      expect(game.find('mine').damageMarked).toBe(2)
    })
    it('cannot target two creatures you control', () => {
      const game = setup()
      game.put(1, 'Hill Giant', 'other')
      expect(game.cast('Longstalk Brawl', { targetCardId: 'mine', secondTargetCardId: 'other' }, {}).ok).toBe(false)
    })
  })

  describe('O5F Three Blind Mice', () => {
    const advance = (game: any) => {
      game.state.step = 'draw'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(next.ok, next.error).toBe(true)
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, next.turnState)
      game.state.step = 'precombatMain'
    }
    const drain = (game: any) => {
      for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) { const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.value ?? option.id); game.answer(choice.chooserSeatId, { value: options[0] ?? 'yes' }) } else {
          const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
          expect(resolved.ok, resolved.error).toBe(true)
        }
      }
    }
    it('makes a Mouse, copies a token twice, then pumps your creatures', () => {
      const game: any = makeTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast(1, 'Three Blind Mice', 'saga')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      const mice = () => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Mouse')
      expect(mice().length).toBe(1)
      advance(game); drain(game)
      expect(mice().length).toBe(2)
      advance(game); drain(game)
      expect(mice().length).toBe(3)
      advance(game); drain(game)
      const view = game.view(game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears'))
      expect([view.power, view.toughness]).toEqual([3, 3])
      expect(JSON.stringify(view.keywords ?? [])).toContain('Vigilance')
    })
  })
})

describe("o5g-petalmane-baku", () => {
  // O5G: Petalmane Baku puts ki counters on a Spirit or Arcane cast and removes X of them for X mana of one color.
  const NAMES = ['Petalmane Baku', 'Skullmane Baku', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const ki = (card: any) => getCounterAmount(card, 'ki')

  describe('O5G Petalmane Baku', () => {
    it('adds a ki counter when you cast a Spirit spell (you may), and not for another spell', () => {
      const game = table()
      game.put(1, 'Petalmane Baku', 'baku')
      game.run('Skullmane Baku', {}, {}, ['yes'])
      expect(ki(game.find('baku'))).toBe(1)
      game.run('Grizzly Bears')
      expect(ki(game.find('baku'))).toBe(1)
    })
    it('removes X ki counters and adds X mana of one color for {1}', () => {
      const game = table()
      game.put(1, 'Petalmane Baku', 'baku')
      game.find('baku').counters = { ki: 3 }
      const result = game.activate('baku', { xValue: 2 })
      expect(result.ok, result.error).toBe(true)
      game.drain(['R'])
      expect(ki(game.find('baku'))).toBe(1)
      // The table tops every color up to 20 before it activates; two red mana were added.
      expect(game.seats[0].manaCounters.red).toBe(22)
    })
    it('cannot remove more ki counters than it has', () => {
      const game = table()
      game.put(1, 'Petalmane Baku', 'baku')
      game.find('baku').counters = { ki: 1 }
      expect(game.activate('baku', { xValue: 2 }).ok).toBe(false)
    })
  })
})

describe("o6a-cost-statics", () => {
  // O6A: Killian (spells you cast that target a creature cost {2} less), Esior (opponents' spells that target your commanders cost {3} more),
  // Monastery Siege's Dragons mode (opponents' spells that target you or your permanents cost {2} more) and Geyser Drake / Naiad of Hidden Coves
  // (spells you cast during other players' turns cost {1} less).
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Killian, Ink Duelist', 'Esior, Wardwing Familiar', 'Monastery Siege', 'Geyser Drake', 'Naiad of Hidden Coves',
      'Lightning Bolt', 'Titanic Growth', 'Divination', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Island', 'Forest'])
  })
  const NO_MANA = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  function table() {
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: { ...NO_MANA } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain', activeSeatId: 1,
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const put = (name: string, id: string, seatId = 1, extra: any = {}) => {
      const permanent = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra }
      seats[seatId - 1].battlefieldCards.push(permanent)
      return permanent
    }
    const cast = (seatId: number, name: string, id: string, mana: Record<string, number>, targets: any = {}, active = seatId) => {
      refreshBattlefieldRuleEffects(seats, state)
      const seat = seats[seatId - 1]
      seat.manaCounters = { ...NO_MANA, ...mana }
      const spell = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0 }
      seat.handCards.push(spell)
      state.activeSeatId = active
      state.prioritySeatId = seatId
      const result: any = castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
      if (!result.ok) seat.handCards = seat.handCards.filter((card: any) => card.id !== id)
      state.stack = []
      return result
    }
    return { seats, state, put, cast }
  }

  describe('O6A Killian, Ink Duelist', () => {
    it('makes your spells that target a creature cost {2} less, not other spells', () => {
      const game = table()
      game.put('Killian, Ink Duelist', 'killian'); game.put('Grizzly Bears', 'bears', 2)
      // Titanic Growth {1}{G}: {G} alone when it targets a creature (any controller).
      expect(game.cast(1, 'Titanic Growth', 'growth-1', { green: 1 }, { targetCardId: 'bears' }).ok).toBe(true)
      // Divination {2}{U} targets nothing: full price.
      expect(game.cast(1, 'Divination', 'div-1', { blue: 1 }).ok).toBe(false)
      expect(game.cast(1, 'Divination', 'div-2', { blue: 1, colorless: 2 }).ok).toBe(true)
      // Lightning Bolt aimed at a player is not a spell that targets a creature: still {R}.
      expect(game.cast(1, 'Lightning Bolt', 'bolt-1', { red: 1 }, { targetSeatId: 2 }).ok).toBe(true)
    })
    it("does not help the opponent's spells", () => {
      const game = table()
      game.put('Killian, Ink Duelist', 'killian'); game.put('Grizzly Bears', 'bears', 2)
      expect(game.cast(2, 'Titanic Growth', 'growth-1', { green: 1 }, { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('O6A Esior, Wardwing Familiar', () => {
    it("makes opponents' spells that target a commander you control cost {3} more", () => {
      const game = table()
      game.put('Esior, Wardwing Familiar', 'esior'); game.put('Grizzly Bears', 'bears')
      game.seats[0].commanderCard = game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears')
      expect(game.cast(2, 'Lightning Bolt', 'bolt-1', { red: 1 }, { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast(2, 'Lightning Bolt', 'bolt-2', { red: 1, colorless: 3 }, { targetCardId: 'bears' }).ok).toBe(true)
      // Esior is not a commander here, and your own spells cost as printed.
      expect(game.cast(2, 'Lightning Bolt', 'bolt-3', { red: 1 }, { targetCardId: 'esior' }).ok).toBe(true)
      expect(game.cast(1, 'Lightning Bolt', 'bolt-4', { red: 1 }, { targetCardId: 'bears' }).ok).toBe(true)
    })
  })

  describe('O6A Monastery Siege', () => {
    it('Dragons: opponents pay {2} more for spells that target you or a permanent you control', () => {
      const game = table()
      game.put('Monastery Siege', 'siege', 1, { chosenOption: 'Dragons' }); game.put('Grizzly Bears', 'bears')
      expect(game.cast(2, 'Lightning Bolt', 'bolt-1', { red: 1 }, { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast(2, 'Lightning Bolt', 'bolt-2', { red: 1, colorless: 2 }, { targetCardId: 'bears' }).ok).toBe(true)
      expect(game.cast(2, 'Lightning Bolt', 'bolt-3', { red: 1 }, { targetSeatId: 1 }).ok).toBe(false)
      expect(game.cast(2, 'Lightning Bolt', 'bolt-4', { red: 1, colorless: 2 }, { targetSeatId: 1 }).ok).toBe(true)
      // A target of the opponent's own, and the Siege controller's spells, cost as printed.
      game.put('Hill Giant', 'giant', 2)
      expect(game.cast(2, 'Lightning Bolt', 'bolt-5', { red: 1 }, { targetCardId: 'giant' }).ok).toBe(true)
      expect(game.cast(1, 'Lightning Bolt', 'bolt-6', { red: 1 }, { targetCardId: 'bears' }).ok).toBe(true)
    })
    it('Khans: no cost increase', () => {
      const game = table()
      game.put('Monastery Siege', 'siege', 1, { chosenOption: 'Khans' }); game.put('Grizzly Bears', 'bears')
      expect(game.cast(2, 'Lightning Bolt', 'bolt-1', { red: 1 }, { targetCardId: 'bears' }).ok).toBe(true)
    })
  })

  describe('O6A Monastery Siege, Khans', () => {
    it('draws an additional card then discards a card at the beginning of your draw step only when Khans was chosen', () => {
      for (const [mode, drew] of [['Khans', 1], ['Dragons', 0]] as const) {
        const game: any = familyTable(cards)
        const siege = game.put(1, 'Monastery Siege', 'siege'); siege.chosenOption = mode
        game.put(1, 'Forest', 'hand-card', 'handCards')
        const library = game.seats[0].mainDeck.length
        game.trigger([{ type: 'draw-step-begins', seatId: 1 }])
        game.drain([])
        expect(library - game.seats[0].mainDeck.length).toBe(drew)
        expect(game.seats[0].graveyardCards.length).toBe(drew)
      }
      // Not at the opponent's draw step.
      const game: any = familyTable(cards)
      game.put(1, 'Monastery Siege', 'siege').chosenOption = 'Khans'
      game.trigger([{ type: 'draw-step-begins', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('O6A Geyser Drake and Naiad of Hidden Coves', () => {
    it('makes your spells cost {1} less only during turns other than yours', () => {
      const game = table()
      game.put('Geyser Drake', 'drake'); game.put('Naiad of Hidden Coves', 'naiad', 2); game.put('Grizzly Bears', 'bears', 2)
      // Seat 1's Titanic Growth {1}{G} (an instant) on seat 2's turn: {G}; on its own turn the full {1}{G}.
      expect(game.cast(1, 'Titanic Growth', 'growth-1', { green: 1 }, { targetCardId: 'bears' }, 2).ok).toBe(true)
      expect(game.cast(1, 'Titanic Growth', 'growth-2', { green: 1 }, { targetCardId: 'bears' }, 1).ok).toBe(false)
      // The Naiad is seat 2's: it helps seat 2 on seat 1's turn, not on its own.
      expect(game.cast(2, 'Titanic Growth', 'growth-3', { green: 1 }, { targetCardId: 'bears' }, 1).ok).toBe(true)
      expect(game.cast(2, 'Titanic Growth', 'growth-4', { green: 1 }, { targetCardId: 'bears' }, 2).ok).toBe(false)
    })
  })
})

describe("o6b-sacrifice-choices-and-combat-ends", () => {
  // O6B: Dwarven Armory, Kjeldoran Frostbeast, Aryel, Knight of Windgrace, Covetous Elegy, Dredge the Mire.
  const NAMES = ['Dwarven Armory', 'Kjeldoran Frostbeast', 'Aryel, Knight of Windgrace', 'Covetous Elegy', 'Dredge the Mire', 'Grizzly Bears', 'Hill Giant', 'Serra Angel',
    'Island', 'Forest', 'Mountain', 'Silvercoat Lion', 'Elite Vanguard', 'Knight of Meadowgrain', 'Knight of the White Orchid']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O6B Dwarven Armory', () => {
    it('sacrifices a land for a +2/+2 counter, only during an upkeep step', () => {
      const game = familyTable(cards)
      game.put(1, 'Dwarven Armory', 'armory'); game.put(1, 'Island', 'land'); game.put(1, 'Grizzly Bears', 'bears')
      game.state.step = 'precombatMain'
      expect(game.activate('armory', { targetCardId: 'bears' }).ok).toBe(false)
      game.state.step = 'upkeep'
      const done = game.activate('armory', { targetCardId: 'bears', costPayments: [{ cardIds: ['land'] }] })
      expect(done.ok, done.error).toBe(true)
      game.trigger(done.events ?? []); game.drain([])
      expect(game.onBattlefield(1, 'land')).toBeUndefined()
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(4)
      // Without a land to sacrifice it can't be activated.
      expect(game.activate('armory', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('O6B Kjeldoran Frostbeast', () => {
    it('destroys the creatures it blocked or was blocked by at end of combat', () => {
      const game = familyTable(cards)
      game.put(1, 'Kjeldoran Frostbeast', 'beast'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      game.state.blockers = [{ cardId: 'giant', attackerId: 'beast' }]
      game.state.attackers = [{ cardId: 'beast' }]
      game.trigger([{ type: 'end-of-combat-begins', cardId: 'beast', seatId: 1 }])
      game.drain([])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(2, 'angel')).toBeDefined()
      expect(game.onBattlefield(1, 'beast')).toBeDefined()
    })
    it('destroys the creature that blocked its attack too, and does nothing out of combat', () => {
      const game = familyTable(cards)
      game.put(1, 'Kjeldoran Frostbeast', 'beast'); game.put(2, 'Hill Giant', 'giant')
      game.trigger([{ type: 'end-of-combat-begins', cardId: 'giant', seatId: 2 }])
      game.drain([])
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
      game.state.blockers = [{ cardId: 'beast', attackerId: 'giant' }]
      game.trigger([{ type: 'end-of-combat-begins', cardId: 'beast', seatId: 1 }])
      game.drain([])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
    })
  })

  describe('O6B Aryel, Knight of Windgrace', () => {
    it('taps X Knights to destroy a creature with power X or less', () => {
      const game = familyTable(cards)
      game.put(1, 'Aryel, Knight of Windgrace', 'aryel'); game.put(1, 'Knight of Meadowgrain', 'k1'); game.put(1, 'Knight of the White Orchid', 'k2')
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel')
      // Power 2 needs X = 2 Knights; one is not enough.
      expect(game.activate('aryel', { index: 1, targetCardId: 'bears', xValue: 1, costPayments: [{ cardIds: ['k1'] }] }).ok).toBe(false)
      game.act('aryel', { index: 1, targetCardId: 'bears', xValue: 2, costPayments: [{ cardIds: ['k1', 'k2'] }] })
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.find('k1').rotation).not.toBe(0)
    })
    it('creates a 2/2 Knight token with vigilance', () => {
      const game = familyTable(cards)
      game.put(1, 'Aryel, Knight of Windgrace', 'aryel')
      game.act('aryel', { index: 0 })
      const [knight] = game.tokens(1, 'Knight')
      expect(knight).toBeDefined()
      expect(game.view(knight).power).toBe(2)
    })
  })

  describe('O6B Covetous Elegy', () => {
    it('each player keeps up to two creatures, sacrifices the rest; you get a tapped Treasure per creature your opponents then control', () => {
      const game = familyTable(cards)
      for (const id of ['a1', 'a2', 'a3']) game.put(1, 'Grizzly Bears', id)
      for (const id of ['b1', 'b2', 'b3', 'b4']) game.put(2, 'Hill Giant', id)
      game.run('Covetous Elegy', {}, {}, [['a1', 'a2'], ['b1', 'b2']])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears').length).toBe(2)
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Hill Giant').length).toBe(2)
      expect(game.tokens(1, 'Treasure').length).toBe(2)
      expect(game.tokens(1, 'Treasure').every((card: any) => (card.rotation ?? 0) !== 0)).toBe(true)
      expect(game.tokens(2, 'Treasure').length).toBe(0)
    })
  })

  describe('O6B Dredge the Mire', () => {
    it('each opponent chooses a creature card in their graveyard and you put it onto the battlefield under your control', () => {
      const game = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(2, 'Hill Giant', 'giant', 'graveyardCards'); game.put(2, 'Island', 'island', 'graveyardCards')
      game.put(1, 'Serra Angel', 'mine', 'graveyardCards')
      game.run('Dredge the Mire', {}, {}, ['giant'])
      expect(game.onBattlefield(1, 'giant')).toBeDefined()
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.onBattlefield(1, 'mine')).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['bears', 'island']))
    })
  })
})

describe("o6c-scroll-of-isildur", () => {
  // O6C: Scroll of Isildur: I gains control of up to one artifact while you control the Saga and tempts you with the Ring; II taps up to two creatures and stuns them; III draws per tapped creature of an opponent.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Scroll of Isildur', 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']) })
  const table = () => {
    const game = makeTable(cards)
    game.resolve = () => {
      const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      return resolved
    }
    return game
  }
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const drain = (game: any, prefer: string[] = []) => {
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.value ?? option.id)
        const value = prefer.find((entry) => options.includes(entry)) ?? (options.includes('yes') || options.length === 0 ? 'yes' : options[0])
        game.answer(choice.chooserSeatId, { value })
      } else game.resolve()
    }
  }
  const advance = (game: any) => {
    game.state.step = 'draw'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
    game.state.step = 'precombatMain'
  }

  describe('O6C Scroll of Isildur', () => {
    it('chapter I: gains control of the artifact while you control the Saga, and the Ring tempts you', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring')
      const result = game.cast(1, 'Scroll of Isildur', 'saga')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      drain(game, ['ring'])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'ring')).toBe(true)
      expect(game.state.ringLevelsBySeatId?.[1]).toBe(1)
    })
    it('chapter I with no artifact still tempts you', () => {
      const game = table()
      const result = game.cast(1, 'Scroll of Isildur', 'saga')
      expect(result.ok, result.error).toBe(true)
      game.resolve(); drain(game)
      expect(game.state.ringLevelsBySeatId?.[1]).toBe(1)
      expect(game.state.ringLevelsBySeatId?.[2]).toBeUndefined()
    })
    it('chapter II taps up to two creatures and puts a stun counter on each; III draws for each tapped creature the opponent controls', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      const result = game.cast(1, 'Scroll of Isildur', 'saga')
      expect(result.ok, result.error).toBe(true)
      game.resolve(); drain(game)
      advance(game)
      drain(game, ['bears', 'giant'])
      const tapped = ['bears', 'giant', 'angel'].filter((id) => (find(game, id).rotation ?? 0) !== 0)
      expect(tapped.length).toBeLessThanOrEqual(2)
      expect(tapped.length).toBeGreaterThanOrEqual(1)
      for (const id of tapped) expect(getCounterAmount(find(game, id), 'stun')).toBe(1)
      for (const id of ['bears', 'giant', 'angel'].filter((id) => !tapped.includes(id))) expect(getCounterAmount(find(game, id), 'stun')).toBe(0)
      const before = game.seats[0].handCards.length
      const library = game.seats[0].mainDeck.length
      advance(game)
      drain(game)
      expect(library - game.seats[0].mainDeck.length).toBe(tapped.length)
      expect(game.seats[0].handCards.length - before).toBe(tapped.length)
    })
  })
})
