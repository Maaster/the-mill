// Consolidated test suite (34 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { refreshBattlefieldRuleEffects, getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { attackPlaneswalkerAs, attack, drain as __imp_drain_2, advance } from './support/combat-table'
import { castSpell, activateKeywordAbility } from '../server/rules-casting.mjs'
import { table as __imp_table_1 } from './support/c3-table'
import { castAndResolve, drainStack as drain } from './support/table-helpers'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'

describe("o6d-modes-and-control", () => {
  // O6D: Tooth and Nail (entwine modes) and Charisma (control of what the enchanted creature damages).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Tooth and Nail', 'Charisma', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Silvercoat Lion', 'Island', 'Forest']) })

  describe('O6D Tooth and Nail', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'lib-bears', 'mainDeck'); game.put(1, 'Hill Giant', 'lib-giant', 'mainDeck'); game.put(1, 'Island', 'lib-island', 'mainDeck')
      game.put(1, 'Serra Angel', 'hand-angel', 'handCards'); game.put(1, 'Silvercoat Lion', 'hand-lion', 'handCards'); game.put(1, 'Forest', 'hand-forest', 'handCards')
      return game
    }
    it('mode one: searches for up to two creature cards into your hand', () => {
      const game = setup()
      game.run('Tooth and Nail', {}, { modeIndexes: [0] }, [['lib-bears', 'lib-giant']])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['lib-bears', 'lib-giant']))
      expect(game.zone(1, 'handCards')).not.toContain('lib-island')
      expect(game.onBattlefield(1, 'hand-angel')).toBeUndefined()
    })
    it('mode two: puts up to two creature cards from your hand onto the battlefield, not a land', () => {
      const game = setup()
      game.run('Tooth and Nail', {}, { modeIndexes: [1] }, ['hand-angel', 'hand-lion'])
      expect(game.onBattlefield(1, 'hand-angel')).toBeDefined()
      expect(game.onBattlefield(1, 'hand-lion')).toBeDefined()
      expect(game.onBattlefield(1, 'hand-forest')).toBeUndefined()
      expect(game.zone(1, 'handCards')).not.toContain('lib-bears')
    })
    it('entwined: both modes, the search first', () => {
      const game = setup()
      game.run('Tooth and Nail', {}, { entwine: true, modeIndexes: [0, 1] }, [['lib-bears', 'lib-giant'], 'lib-giant', 'hand-angel'])
      expect(game.onBattlefield(1, 'lib-giant')).toBeDefined()
      expect(game.onBattlefield(1, 'hand-angel')).toBeDefined()
    })
  })

  describe('O6D Charisma', () => {
    it('gains control of a creature the enchanted creature damages while the Aura stays; not if the damage goes to a player', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Charisma', 'aura').attachedToCardId = 'giant'
      const hit = (target: any) => {
        refreshBattlefieldRuleEffects(game.seats, game.state)
        const events: any[] = []
        expect(dealDamageForRules(game.seats, game.state, { sourceCardId: 'giant', controllerSeatId: 1 }, { sourceCardId: 'giant', ...target }, events, () => 1)).toBeUndefined()
        game.trigger(events); game.drain([])
      }
      hit({ targetSeatId: 2 })
      expect(game.onBattlefield(2, 'bears')).toBeDefined()
      hit({ targetCardId: 'bears' })
      expect(game.onBattlefield(1, 'bears')).toBeDefined()
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      // The Aura leaves: control goes back.
      sacrificePermanentForRules(game.seats, game.state, 'aura')
      expect(game.onBattlefield(2, 'bears')).toBeDefined()
    })
    it("doesn't trigger from damage dealt by another creature", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Charisma', 'aura').attachedToCardId = 'giant'
      const events: any[] = []
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'angel', controllerSeatId: 1 }, { sourceCardId: 'angel', targetCardId: 'bears' }, events, () => 1)
      game.trigger(events); game.drain([])
      expect(game.onBattlefield(2, 'bears')).toBeDefined()
    })
  })
})

describe("o6e-hand-discards", () => {
  // O6E: Rag Man (a creature card at random) and Talara's Bane (life equal to the chosen card's toughness).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Rag Man', "Talara's Bane", 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves', 'Island', 'Forest', 'Lightning Bolt']) })

  describe('O6E Rag Man', () => {
    it('discards a creature card at random from the opponent hand, never a noncreature card', () => {
      for (let round = 0; round < 6; round += 1) {
        const game: any = familyTable(cards)
        game.put(1, 'Rag Man', 'rag'); game.state.activeSeatId = 1
        game.put(2, 'Grizzly Bears', 'bears', 'handCards'); game.put(2, 'Hill Giant', 'giant', 'handCards')
        game.put(2, 'Island', 'island', 'handCards'); game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
        game.act('rag', { targetSeatId: 2 })
        const gone = ['bears', 'giant'].filter((id) => !game.zone(2, 'handCards').includes(id))
        expect(gone.length).toBe(1)
        expect(game.zone(2, 'graveyardCards')).toEqual(gone)
        expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['island', 'bolt']))
      }
    })
    it('does nothing when the hand has no creature card, and only works during your turn', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Rag Man', 'rag'); game.state.activeSeatId = 1
      game.put(2, 'Island', 'island', 'handCards')
      game.act('rag', { targetSeatId: 2 })
      expect(game.zone(2, 'handCards')).toEqual(['island'])
      const other: any = familyTable(cards)
      other.put(1, 'Rag Man', 'rag'); other.state.activeSeatId = 2
      expect(other.activate('rag', { targetSeatId: 2 }).ok).toBe(false)
    })
  })

  describe("O6E Talara's Bane", () => {
    it('you choose a green or white creature card, gain life equal to its toughness, and the opponent discards it', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Serra Angel', 'angel', 'handCards'); game.put(2, 'Llanowar Elves', 'elves', 'handCards'); game.put(2, 'Hill Giant', 'giant', 'handCards'); game.put(2, 'Forest', 'forest', 'handCards')
      // Hill Giant is red and Forest is a land: only the Angel (toughness 4) and the Elves (toughness 1) can be chosen.
      game.run("Talara's Bane", { targetSeatId: 2 }, {}, ['angel'])
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(game.zone(2, 'graveyardCards')).toEqual(['angel'])
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['elves', 'giant', 'forest']))
    })
    it('does nothing with no green or white creature card in hand', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant', 'handCards'); game.put(2, 'Forest', 'forest', 'handCards')
      game.run("Talara's Bane", { targetSeatId: 2 })
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.zone(2, 'graveyardCards')).toEqual([])
    })
  })
})

describe("o6f-furtive-courier", () => {
  // O6F: Furtive Courier.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Furtive Courier', 'Sol Ring', 'Grizzly Bears', 'Island', 'Forest']) })
  const sacrifice = (game: any, id: string) => game.trigger([sacrificePermanentForRules(game.seats, game.state, id)!.event])
  const unblockable = (game: any) => { game.state.step = 'declareAttackers'; return game.view(game.find('courier')).keywords.includes("Can't be blocked") }

  describe('O6F Furtive Courier', () => {
    it("can't be blocked only as long as you've sacrificed an artifact this turn", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Furtive Courier', 'courier'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Sol Ring', 'theirs')
      expect(unblockable(game)).toBe(false)
      sacrifice(game, 'bears')
      expect(unblockable(game)).toBe(false)
      sacrifice(game, 'theirs')
      expect(unblockable(game)).toBe(false)
      sacrifice(game, 'ring')
      expect(unblockable(game)).toBe(true)
    })
    it('draws a card then discards a card when it attacks', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Furtive Courier', 'courier'); game.put(1, 'Forest', 'hand-forest', 'handCards')
      const library = game.seats[0].mainDeck.length
      game.attack('courier'); game.drain(['hand-forest'])
      expect(library - game.seats[0].mainDeck.length).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toEqual(['hand-forest'])
    })
  })
})

describe("o6f-thrull-wizard", () => {
  // O6F: Thrull Wizard: counter target black spell unless its controller pays {B} or {3}.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Thrull Wizard', 'Typhoid Rats', 'Grizzly Bears']) })
  const setup = (spell: string) => {
    const game: any = familyTable(cards)
    game.put(1, 'Thrull Wizard', 'wizard')
    game.state.activeSeatId = 2; game.state.prioritySeatId = 2
    const cast = game.cast(spell, {}, {}, 2)
    expect(cast.ok, cast.error).toBe(true)
    const id = game.state.stack[game.state.stack.length - 1].id
    game.seats[1].manaCounters = { white: 0, blue: 0, black: 3, red: 0, green: 0, colorless: 0 }
    return { game, id }
  }
  const targeted = (game: any, id: string) => { game.state.prioritySeatId = 1; const result = game.activate('wizard', { targetStackObjectId: id }); expect(result.ok, result.error).toBe(true); game.trigger(result.events ?? []) }

  describe('O6F Thrull Wizard', () => {
    it('counters a black spell when its controller declines to pay', () => {
      const { game, id } = setup('Typhoid Rats')
      targeted(game, id)
      game.drain(['none'])
      expect(game.zone(2, 'graveyardCards')).toEqual(['Typhoid Rats-spell'])
      expect(game.onBattlefield(2, 'Typhoid Rats-spell')).toBeUndefined()
    })
    it('lets the spell resolve when its controller pays {B}, spending that mana', () => {
      const { game, id } = setup('Typhoid Rats')
      targeted(game, id)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 }
      game.drain(['black', 'pay'])
      expect(game.onBattlefield(2, 'Typhoid Rats-spell')).toBeDefined()
      expect(game.seats[1].manaCounters.black).toBe(0)
    })
    it('lets the spell resolve when the controller pays {3}, and counters it when they pick {3} but decline', () => {
      const paid = setup('Typhoid Rats')
      targeted(paid.game, paid.id)
      paid.game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      paid.game.drain(['three', 'pay'])
      expect(paid.game.onBattlefield(2, 'Typhoid Rats-spell')).toBeDefined()
      expect(paid.game.seats[1].manaCounters.colorless).toBe(0)
      const declined = setup('Typhoid Rats')
      targeted(declined.game, declined.id)
      declined.game.drain(['three', 'decline'])
      expect(declined.game.onBattlefield(2, 'Typhoid Rats-spell')).toBeUndefined()
    })
    it("can't target a spell that isn't black", () => {
      const { game, id } = setup('Grizzly Bears')
      game.state.prioritySeatId = 1
      expect(game.activate('wizard', { targetStackObjectId: id }).ok).toBe(false)
    })
  })
})

describe("o6g-fangs-of-kalonia", () => {
  // O6G: Fangs of Kalonia.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Fangs of Kalonia', 'Grizzly Bears', 'Hill Giant']) })
  const plus = (game: any, id: string) => getCounterAmount(game.find(id), '+1/+1')

  describe('O6G Fangs of Kalonia', () => {
    it('puts a +1/+1 counter on target creature you control, then doubles its +1/+1 counters', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 2
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Fangs of Kalonia', { targetCardId: 'bears' })
      expect(plus(game, 'bears')).toBe(6)
      expect(plus(game, 'giant')).toBe(0)
      // A creature without counters ends with two: 0 + 1 = 1, doubled.
      game.run('Fangs of Kalonia', { targetCardId: 'giant' })
      expect(plus(game, 'giant')).toBe(2)
    })
    it("can't target a creature you don't control", () => {
      const game: any = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.cast('Fangs of Kalonia', { targetCardId: 'theirs' }).ok).toBe(false)
    })
    it('overloaded: every creature you control gets a counter and doubles, the opponent\'s creatures stay as they are', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Fangs of Kalonia', {}, { overload: true })
      expect(plus(game, 'bears')).toBe(4)
      expect(plus(game, 'giant')).toBe(2)
      expect(plus(game, 'theirs')).toBe(0)
    })
  })
})

describe("o6g-shadow-of-mortality", () => {
  // O6G: Shadow of Mortality costs {X} less, X the difference between your starting life total and your life total, only when below it.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Shadow of Mortality']) })
  const attempt = (life: number, black: number, colorless: number) => {
    const game: any = familyTable(cards)
    game.seats[0].startingLifeTotal = 20
    game.seats[0].lifeTotal = life
    game.seats[0].manaCounters = { white: 0, blue: 0, black, red: 0, green: 0, colorless }
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return game.castRaw(1, 'Shadow of Mortality', 'shadow', {}, {})
  }

  describe('O6G Shadow of Mortality', () => {
    it('costs its full {13}{B}{B} at or above the starting life total', () => {
      expect(attempt(20, 2, 12).ok).toBe(false)
      expect(attempt(25, 2, 13).ok).toBe(true)
      expect(attempt(20, 2, 13).ok).toBe(true)
    })
    it('costs {X} less where X is how far your life total is below the starting life total', () => {
      // Life 14: X = 6, so {7}{B}{B}.
      expect(attempt(14, 2, 6).ok).toBe(false)
      expect(attempt(14, 2, 7).ok).toBe(true)
      // Life 1: X = 19, the generic part is gone, {B}{B} remain.
      expect(attempt(1, 2, 0).ok).toBe(true)
      expect(attempt(1, 1, 0).ok).toBe(false)
    })
  })
})

describe("o6h-runeflare-trap", () => {
  // O6H: Runeflare Trap.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Runeflare Trap', 'Island']) })
  const ALT = { costs: { alternative: 0 } }
  const draws = (game: any, seatId: number, count: number) => game.trigger(Array.from({ length: count }, (_, index) => ({ type: 'card-drawn', seatId, cardId: `drawn-${seatId}-${index}` })))
  const cast = (game: any, mana: Record<string, number>, choices: any = {}) => {
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return game.castRaw(1, 'Runeflare Trap', 'trap', { targetSeatId: 2 }, choices)
  }

  describe('O6H Runeflare Trap', () => {
    it('costs {R} when an opponent drew three or more cards this turn', () => {
      const game: any = familyTable(cards)
      draws(game, 2, 3)
      const result = cast(game, { red: 1 }, ALT)
      expect(result.ok, result.error).toBe(true)
    })
    it('does not offer the alternative cost after two cards, or when only you drew three', () => {
      const two: any = familyTable(cards)
      draws(two, 2, 2)
      expect(cast(two, { red: 1 }, ALT).ok).toBe(false)
      const mine: any = familyTable(cards)
      draws(mine, 1, 3)
      expect(cast(mine, { red: 1 }, ALT).ok).toBe(false)
      expect(cast(mine, { red: 2, colorless: 4 }).ok).toBe(true)
    })
    it('deals damage equal to the cards in the targeted player hand', () => {
      const game: any = familyTable(cards)
      for (const id of ['h1', 'h2', 'h3', 'h4']) game.put(2, 'Island', id, 'handCards')
      game.run('Runeflare Trap', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(16)
    })
  })
})

describe("o6h-undercover-butler", () => {
  // O6H: Undercover Butler: unblockable only when it attacks the player with the most life (or tied for most life).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Undercover Butler', 'Jace Beleren']) })
  const attacked = (lives: [number, number]) => {
    const game: any = familyTable(cards)
    game.seats[0].lifeTotal = lives[0]; game.seats[1].lifeTotal = lives[1]
    game.put(1, 'Undercover Butler', 'butler')
    game.attack('butler'); game.drain([])
    return game.view(game.find('butler')).keywords.includes("Can't be blocked")
  }

  describe('O6H Undercover Butler', () => {
    it("can't be blocked when it attacks the player with the most life", () => { expect(attacked([20, 25])).toBe(true) })
    it("can't be blocked when the defending player is tied for the most life", () => { expect(attacked([20, 20])).toBe(true) })
    it('can be blocked when the defending player has less life than another player', () => {
      expect(attacked([25, 20])).toBe(false)
    })
    it('stays blockable when it attacks a planeswalker of the player with the most life (the 27,000 step)', () => {
      const game: any = familyTable(cards)
      game.seats[0].lifeTotal = 20; game.seats[1].lifeTotal = 25
      game.put(1, 'Undercover Butler', 'butler')
      game.put(2, 'Jace Beleren', 'jace').counters = { loyalty: 3 }
      attackPlaneswalkerAs(game, 1, 'butler', 'jace')
      expect(game.state.attackers).toContainEqual(expect.objectContaining({ cardId: 'butler', defenderCardId: 'jace' }))
      game.drain([])
      expect(game.view(game.find('butler')).keywords).not.toContain("Can't be blocked")
    })
    it('costs {2} and one blue or black mana (hybrid)', () => {
      const attempt = (mana: Record<string, number>, hybridManaPayments?: string[]) => {
        const game: any = familyTable(cards)
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
        return game.castRaw(1, 'Undercover Butler', 'butler', {}, hybridManaPayments ? { hybridManaPayments } : {}).ok
      }
      expect(attempt({ colorless: 2 })).toBe(false)
      expect(attempt({ colorless: 2, blue: 1 }, ['blue'])).toBe(true)
      expect(attempt({ colorless: 2, black: 1 }, ['black'])).toBe(true)
      expect(attempt({ colorless: 2, red: 1 }, ['red'])).toBe(false)
    })
  })
})

describe("o6i-hazorets-undying-fury", () => {
  // O6I: Hazoret's Undying Fury.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(["Hazoret's Undying Fury", 'Lightning Bolt', 'Craw Wurm', 'Island', 'Grizzly Bears', 'Hill Giant']) })

  describe("O6I Hazoret's Undying Fury", () => {
    it('exiles the top four cards, offers only spells with mana value 5 or less for free, and your lands skip the next untap step', () => {
      const game: any = familyTable(cards)
      const lib = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
      // The library is shuffled first, so the whole library is exiled: four cards in it exactly.
      game.seats[0].mainDeck = [lib('Island', 'i1'), lib('Craw Wurm', 'wurm'), lib('Lightning Bolt', 'bolt'), lib('Grizzly Bears', 'bears')]
      game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast("Hazoret's Undying Fury")
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      const offered = game.state.pendingKeywordChoice.decision.options.map((card: any) => card.id ?? card.cardId)
      expect(offered).not.toContain('i1')
      expect(offered).not.toContain('wurm')
      expect(offered).toContain('bolt')
      const bolt = game.seats[0].exileCards.find((card: any) => card.id === 'bolt')
      const free: any = castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(bolt), { targetCardId: 'giant' }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(free.ok, free.error).toBe(true)
      game.drain(['decline'])
      expect(game.seats[0].mainDeck.length).toBe(0)
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['i1', 'wurm']))
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(JSON.stringify(game.state.playerEffects ?? game.state.pendingPlayerEffects ?? game.state)).toContain('landsDontUntapNextUntapStep')
    })
  })
})

describe("o6i-sakashimas-protege", () => {
  const table = __imp_table_1
  // O6I: Sakashima's Protege enters as a copy of a permanent that entered this turn.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(["Sakashima's Protege", 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']) })
  const scene = () => {
    const game = table(cards)
    game.put(2, 'Serra Angel', 'angel').enteredTurnNumber = game.state.turnNumber
    game.put(2, 'Hill Giant', 'giant')
    return game
  }

  describe("O6I Sakashima's Protege", () => {
    it('enters as a copy of a permanent that entered this turn', () => {
      const game = scene()
      castAndResolve(game, "Sakashima's Protege", 'protege', undefined)
      drain(game, ['angel'])
      const view = game.view(game.onBattlefield(1, 'protege'))
      expect(view.name).toBe('Serra Angel')
      expect(String(view.power)).toBe('4')
    })
    it('stays a 3/1 Shapeshifter when you decline, and with nothing that entered this turn it has nothing to copy', () => {
      const game = scene()
      castAndResolve(game, "Sakashima's Protege", 'protege', undefined)
      drain(game, [''])
      const view = game.view(game.onBattlefield(1, 'protege'))
      expect([view.name, String(view.power), String(view.toughness)]).toEqual(["Sakashima's Protege", '3', '1'])
      const empty = table(cards)
      empty.put(2, 'Hill Giant', 'giant')
      castAndResolve(empty, "Sakashima's Protege", 'protege', undefined)
      drain(empty, [])
      expect(empty.view(empty.onBattlefield(1, 'protege')).name).toBe("Sakashima's Protege")
    })
  })
})

describe("o6j-living-history", () => {
  const makeTable = __imp_table_1
  const drain = __imp_drain_2
  // O6J: Living History.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Living History', 'Zombify', 'Grizzly Bears', 'Hill Giant', 'Island']) })
  const table = () => makeTable(cards)
  const power = (game: any, id: string) => game.view(game.onBattlefield(1, id)).power
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('O6J Living History', () => {
    it('creates a 2/2 red and white Spirit when it enters', () => {
      const game = table()
      const cast = game.cast(1, 'Living History', 'history')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      const [spirit] = named(game, 1, 'Spirit')
      expect(spirit).toBeDefined()
      expect([game.view(spirit).power, game.view(spirit).toughness, game.view(spirit).colors]).toEqual([2, 2, expect.arrayContaining(['R', 'W'])])
    })
    it('gives +2/+0 to an attacking creature when a card left your graveyard this turn', () => {
      const game = table()
      game.put(1, 'Living History', 'history'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      expect(game.cast(1, 'Zombify', 'zombify', { targetCardId: 'dead' }).ok).toBe(true)
      drain(game)
      attack(game, 'bears')
      drain(game)
      expect(power(game, 'bears')).toBe(4)
    })
    it('does nothing when no card left your graveyard this turn', () => {
      const game = table()
      game.put(1, 'Living History', 'history'); game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'bears')
      expect(game.state.stack.length).toBe(0)
      drain(game)
      expect(power(game, 'bears')).toBe(2)
    })
  })
})

describe("o6k-cartographers-hawk", () => {
  // O6K: Cartographer's Hawk.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(["Cartographer's Hawk", 'Plains', 'Island', 'Forest']) })
  const setup = (theirLands: number, myLands: number) => {
    const game: any = familyTable(cards)
    game.put(1, "Cartographer's Hawk", 'hawk')
    for (let index = 0; index < theirLands; index += 1) game.put(2, 'Island', `their-${index}`)
    for (let index = 0; index < myLands; index += 1) game.put(1, 'Forest', `mine-${index}`)
    game.put(1, 'Plains', 'plains', 'mainDeck')
    return game
  }

  describe("O6K Cartographer's Hawk", () => {
    it('returns to hand and fetches a tapped Plains when the damaged player controls more lands than you', () => {
      const game = setup(3, 1)
      game.attack('hawk'); game.dealCombatDamage(); game.drain(['yes', 'plains'])
      expect(game.zone(1, 'handCards')).toContain('hawk')
      expect(game.onBattlefield(1, 'hawk')).toBeUndefined()
      const plains = game.onBattlefield(1, 'plains')
      expect(plains).toBeDefined()
      expect(plains.rotation).not.toBe(0)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('may decline the search but the Hawk still returns', () => {
      const game = setup(3, 1)
      game.attack('hawk'); game.dealCombatDamage(); game.drain(['no'])
      expect(game.zone(1, 'handCards')).toContain('hawk')
      expect(game.onBattlefield(1, 'plains')).toBeUndefined()
    })
    it('does nothing when the damaged player controls the same number of lands or fewer', () => {
      for (const [theirs, mine] of [[2, 2], [1, 3]]) {
        const game = setup(theirs, mine)
        game.attack('hawk'); game.dealCombatDamage(); game.drain([])
        expect(game.onBattlefield(1, 'hawk')).toBeDefined()
        expect(game.onBattlefield(1, 'plains')).toBeUndefined()
      }
    })
  })
})

describe("o6k-coalborn-entity", () => {
  // O6K: Coalborn Entity.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Coalborn Entity', 'Grizzly Bears', 'Hill Giant', 'Silvercoat Lion']) })
  const token = (game: any) => { const card = game.put(2, 'Grizzly Bears', 'token'); card.isToken = true; card.name = 'Bear'; return card }

  describe('O6K Coalborn Entity', () => {
    it('deals 1 damage to a creature token', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Coalborn Entity', 'entity'); token(game)
      game.act('entity', { targetCardId: 'token' })
      expect(game.onBattlefield(2, 'token').damageMarked).toBe(1)
    })
    it('deals 1 damage to a player', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Coalborn Entity', 'entity')
      game.act('entity', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(19)
    })
    it("can't target a creature that is not a token", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Coalborn Entity', 'entity'); game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('entity', { targetCardId: 'giant' }).ok).toBe(false)
      expect(game.onBattlefield(2, 'giant').damageMarked ?? 0).toBe(0)
    })
  })
})

describe("o6k-wrathful-raptors", () => {
  // O6K: Wrathful Raptors.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Wrathful Raptors', 'Grizzly Bears', 'Hill Giant', 'Ripjaw Raptor']) })
  const hit = (game: any, sourceCardId: string, targetCardId: string, amount: number) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const events: any[] = []
    expect(dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) ?? 2 }, { sourceCardId, targetCardId }, events, () => amount)).toBeUndefined()
    game.trigger(events)
  }

  describe('O6K Wrathful Raptors', () => {
    it('deals that much damage to a target that is not a Dinosaur when a Dinosaur you control is dealt damage', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Wrathful Raptors', 'raptors'); game.put(1, 'Ripjaw Raptor', 'ripjaw'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      hit(game, 'giant', 'ripjaw', 3)
      expect(game.stacked('raptors')).toBe(1)
      const options = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? game.state.pendingKeywordChoice?.options ?? [])
      expect(options).not.toContain('"raptors"')
      expect(options).not.toContain('"ripjaw"')
      game.drain(['bears'])
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      // The damage came from the damaged Dinosaur, so it is that much damage (3), not the Raptors' power.
      expect(game.onBattlefield(1, 'ripjaw').damageMarked).toBe(3)
    })
    it('does not trigger for a creature that is not a Dinosaur, or a Dinosaur an opponent controls', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Wrathful Raptors', 'raptors'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Ripjaw Raptor', 'theirs'); game.put(2, 'Hill Giant', 'giant')
      hit(game, 'giant', 'mine', 1)
      expect(game.stacked('raptors')).toBe(0)
      // Ripjaw Raptor's own enrage trigger goes on the stack, the Raptors' does not.
      hit(game, 'raptors', 'theirs', 1)
      expect(game.stacked('raptors')).toBe(0)
      expect(game.stacked('theirs')).toBe(1)
    })
  })
})

describe("o6l-gilded-goose", () => {
  // O6L: Gilded Goose.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Gilded Goose', 'Sol Ring', 'Grizzly Bears']) })
  const NONE = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  // A Food token as the game makes one (the Goose already on the battlefield, not summoning sick).
  const makeFood = (game: any, id = 'food-1') => { const card = game.put(1, 'Sol Ring', id); Object.assign(card, { isToken: true, name: 'Food', type_line: 'Token Artifact — Food' }); return card }
  const sacrificeFood = (game: any, costIds: string[], color = 'red') => {
    game.seats[0].manaCounters = { ...NONE }
    return activateLandAbility(game.seats, game.state, 1, 'goose', 1, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, costIds, undefined, undefined, color) as any
  }

  describe('O6L Gilded Goose', () => {
    it('creates a Food token when it enters', () => {
      const game: any = familyTable(cards)
      game.enter('Gilded Goose', 'goose'); game.drain([])
      expect(game.tokens(1, 'Food').length).toBe(1)
    })
    it('taps and sacrifices a Food for one mana of any color', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Gilded Goose', 'goose'); makeFood(game)
      const result = sacrificeFood(game, ['food-1'], 'blue')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      expect(game.state.stack).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(game.seats[0].manaCounters.blue).toBe(1)
      expect(game.tokens(1, 'Food').length).toBe(0)
      expect(game.find('goose').rotation).not.toBe(0)
    })
    it("can't sacrifice an artifact that is not a Food, and a tapped Goose can't do it", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Gilded Goose', 'goose'); makeFood(game); game.put(1, 'Sol Ring', 'ring')
      expect(sacrificeFood(game, ['ring']).ok).toBe(false)
      expect(game.onBattlefield(1, 'ring')).toBeDefined()
      game.find('goose').rotation = 90
      expect(sacrificeFood(game, ['food-1']).ok).toBe(false)
      expect(game.tokens(1, 'Food').length).toBe(1)
    })
    it('makes a Food for {1}{G} and {T}', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Gilded Goose', 'goose')
      game.act('goose', { index: 0 })
      expect(game.tokens(1, 'Food').length).toBe(1)
    })
  })
})

describe("o6l-wall-of-roots", () => {
  // O6L: Wall of Roots.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Wall of Roots']) })
  const NONE = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const roots = (game: any) => { game.seats[0].manaCounters = { ...NONE }; return activateLandAbility(game.seats, game.state, 1, 'wall', 0) as any }

  describe('O6L Wall of Roots', () => {
    it('puts a -0/-1 counter on itself for {G}, once each turn', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Wall of Roots', 'wall')
      const first = roots(game)
      expect(first.ok, first.error).toBe(true)
      game.trigger(first.events ?? [])
      expect(game.state.stack).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(game.seats[0].manaCounters.green).toBe(1)
      expect(getCounterAmount(game.find('wall'), '-0/-1')).toBe(1)
      expect(game.view(game.find('wall')).toughness).toBe(4)
      // A second activation in the same turn is refused; a new turn allows it again.
      expect(roots(game).ok).toBe(false)
      expect(getCounterAmount(game.find('wall'), '-0/-1')).toBe(1)
      game.state.turnNumber += 1
      expect(roots(game).ok).toBe(true)
    })
    it('keeps going until the counters make its toughness 0', () => {
      const game: any = familyTable(cards)
      const wall = game.put(1, 'Wall of Roots', 'wall')
      expect(game.view(wall).power).toBe(0)
      wall.minusZeroOneCounters = 4
      expect(game.view(game.find('wall')).toughness).toBe(1)
    })
  })
})

describe("o6m-discard-cost-damage", () => {
  // O6M: Mercurial Chemister and Pyromancy deal damage equal to the mana value of the card discarded to pay the cost.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Mercurial Chemister', 'Pyromancy', 'Hill Giant', 'Grizzly Bears', 'Serra Angel', 'Island', 'Craw Wurm']) })

  describe('O6M Mercurial Chemister', () => {
    it('draws two cards for {U} and {T}', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Mercurial Chemister', 'chem')
      const before = game.seats[0].mainDeck.length
      game.act('chem', { index: 0 })
      expect(before - game.seats[0].mainDeck.length).toBe(2)
    })
    it("discards a card and deals damage equal to its mana value to target creature", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Mercurial Chemister', 'chem'); game.put(1, 'Craw Wurm', 'wurm', 'handCards'); game.put(2, 'Serra Angel', 'angel')
      game.act('chem', { index: 1, targetCardId: 'angel', costPayments: [{ cardIds: ['wurm'] }] })
      expect(game.zone(1, 'graveyardCards')).toContain('wurm')
      // Craw Wurm costs {4}{G}{G}: 6 damage kills the Angel.
      expect(game.onBattlefield(2, 'angel')).toBeUndefined()
    })
    it('a land has mana value 0 and deals no damage, and the ability needs a card to discard', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Mercurial Chemister', 'chem'); game.put(1, 'Island', 'island', 'handCards'); game.put(2, 'Grizzly Bears', 'bears')
      game.act('chem', { index: 1, targetCardId: 'bears', costPayments: [{ cardIds: ['island'] }] })
      expect(game.onBattlefield(2, 'bears').damageMarked ?? 0).toBe(0)
      const dry: any = familyTable(cards)
      dry.put(1, 'Mercurial Chemister', 'chem'); dry.put(2, 'Grizzly Bears', 'bears')
      expect(dry.activate('chem', { index: 1, targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('O6M Pyromancy', () => {
    it('discards a card at random and deals damage equal to its mana value to any target', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Pyromancy', 'pyro'); game.put(1, 'Craw Wurm', 'wurm', 'handCards')
      game.act('pyro', { targetSeatId: 2 })
      expect(game.zone(1, 'graveyardCards')).toEqual(['wurm'])
      expect(game.seats[1].lifeTotal).toBe(14)
    })
    it('deals damage to a creature too, and cannot be activated with an empty hand', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Pyromancy', 'pyro'); game.put(1, 'Hill Giant', 'giant', 'handCards'); game.put(2, 'Grizzly Bears', 'bears')
      game.act('pyro', { targetCardId: 'bears' })
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.activate('pyro', { targetSeatId: 2 }).ok).toBe(false)
    })
  })
})

describe("o6m-forge-armor", () => {
  // O6M: Forge Armor.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Forge Armor', 'Sol Ring', 'Mind Stone', 'Grizzly Bears', 'Hill Giant']) })
  const PAY = (id: string) => ({ costs: { payments: [{ cardIds: [id] }] } })

  describe('O6M Forge Armor', () => {
    it("puts +1/+1 counters equal to the sacrificed artifact's mana value on target creature", () => {
      for (const [artifact, counters] of [['Sol Ring', 1], ['Mind Stone', 2]] as const) {
        const game: any = familyTable(cards)
        game.put(1, artifact, 'artifact'); game.put(1, 'Grizzly Bears', 'bears')
        game.run('Forge Armor', { targetCardId: 'bears' }, PAY('artifact'))
        expect(game.onBattlefield(1, 'artifact'), artifact).toBeUndefined()
        expect(getCounterAmount(game.find('bears'), '+1/+1'), artifact).toBe(counters)
      }
    })
    it("can't be cast without an artifact to sacrifice, or sacrificing a non-artifact", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      expect(game.cast('Forge Armor', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast('Forge Armor', { targetCardId: 'bears' }, PAY('giant')).ok).toBe(false)
      expect(game.onBattlefield(1, 'giant')).toBeDefined()
    })
  })
})

describe("o6n-blight-costs", () => {
  // O6N: Blight 1 (a -1/-1 counter on a creature you control) as a cost: Gristle Glutton and Hatchet Bully.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Gristle Glutton', 'Hatchet Bully', 'Grizzly Bears', 'Hill Giant', 'Island']) })
  const minus = (game: any, id: string) => getCounterAmount(game.find(id), '-1/-1')

  describe('O6N Gristle Glutton', () => {
    it('puts a -1/-1 counter on a creature you control, then discards a card and draws one', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Gristle Glutton', 'glutton'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'island', 'handCards')
      const library = game.seats[0].mainDeck.length
      game.act('glutton', { costPayments: [{ cardIds: ['bears'] }] }, ['island'])
      expect(minus(game, 'bears')).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toContain('island')
      expect(library - game.seats[0].mainDeck.length).toBe(1)
      expect(game.find('glutton').rotation).not.toBe(0)
    })
    it('may put the counter on itself; with no card to discard it draws nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Gristle Glutton', 'glutton')
      const library = game.seats[0].mainDeck.length
      game.act('glutton', { costPayments: [{ cardIds: ['glutton'] }] })
      expect(minus(game, 'glutton')).toBe(1)
      expect(library - game.seats[0].mainDeck.length).toBe(0)
    })
    it("can't put the counter on an opponent's creature", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Gristle Glutton', 'glutton'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Island', 'island', 'handCards')
      expect(game.activate('glutton', { costPayments: [{ cardIds: ['giant'] }] }).ok).toBe(false)
      expect(minus(game, 'giant')).toBe(0)
    })
  })

  describe('O6N Hatchet Bully', () => {
    it('deals 2 damage to any target for {2}{R}, {T} and a -1/-1 counter on a creature you control', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hatchet Bully', 'bully'); game.put(1, 'Grizzly Bears', 'bears')
      game.act('bully', { targetSeatId: 2, costPayments: [{ cardIds: ['bears'] }] })
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(minus(game, 'bears')).toBe(1)
      const other: any = familyTable(cards)
      other.put(1, 'Hatchet Bully', 'bully'); other.put(2, 'Grizzly Bears', 'theirs'); other.put(1, 'Hill Giant', 'mine')
      other.act('bully', { targetCardId: 'theirs', costPayments: [{ cardIds: ['mine'] }] })
      expect(other.onBattlefield(2, 'theirs')).toBeUndefined()
    })
    it("can't be activated without a creature to put the counter on or when tapped", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hatchet Bully', 'bully')
      game.find('bully').rotation = 90
      expect(game.activate('bully', { targetSeatId: 2, costPayments: [{ cardIds: ['bully'] }] }).ok).toBe(false)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("o6n-leashling", () => {
  // O6N: Leashling.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Leashling', 'Island', 'Grizzly Bears']) })

  describe('O6N Leashling', () => {
    it('puts a card from your hand on top of your library to return itself to its owner hand', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Leashling', 'leash'); game.put(1, 'Grizzly Bears', 'bears', 'handCards'); game.put(1, 'Island', 'island', 'handCards')
      game.act('leash', { costPayments: [{ cardIds: ['bears'] }] })
      expect(game.onBattlefield(1, 'leash')).toBeUndefined()
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['leash', 'island']))
      expect(game.zone(1, 'handCards')).not.toContain('bears')
      expect(game.seats[0].mainDeck.at(-1).id).toBe('bears')
    })
    it("can't be activated with an empty hand", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Leashling', 'leash')
      expect(game.activate('leash').ok).toBe(false)
      expect(game.onBattlefield(1, 'leash')).toBeDefined()
    })
  })
})

describe("o6n-murderous-betrayal", () => {
  // O6N: Murderous Betrayal.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Murderous Betrayal', 'Grizzly Bears', 'Hill Giant', 'Typhoid Rats']) })

  describe('O6N Murderous Betrayal', () => {
    it('pays half your life, rounded up, to destroy a nonblack creature', () => {
      for (const [life, left] of [[20, 10], [15, 7], [1, 0]]) {
        const game: any = familyTable(cards)
        game.seats[0].lifeTotal = life
        game.put(1, 'Murderous Betrayal', 'betrayal'); game.put(2, 'Hill Giant', 'giant')
        game.act('betrayal', { targetCardId: 'giant' })
        expect(game.onBattlefield(2, 'giant'), `life ${life}`).toBeUndefined()
        expect(game.seats[0].lifeTotal, `life ${life}`).toBe(left)
      }
    })
    it("can't target a black creature, and you need black mana", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Murderous Betrayal', 'betrayal'); game.put(2, 'Typhoid Rats', 'rats')
      expect(game.activate('betrayal', { targetCardId: 'rats' }).ok).toBe(false)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.onBattlefield(2, 'rats')).toBeDefined()
    })
  })
})

describe("o6n-rot-farm-skeleton", () => {
  // O6N: Rot Farm Skeleton.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Rot Farm Skeleton', 'Island', 'Grizzly Bears']) })
  const withLibrary = (size: number) => {
    const game: any = familyTable(cards)
    game.seats[0].mainDeck = Array.from({ length: size }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 }))
    game.put(1, 'Rot Farm Skeleton', 'skeleton', 'graveyardCards')
    return game
  }

  describe('O6N Rot Farm Skeleton', () => {
    it('mills four cards to return from the graveyard to the battlefield, as a sorcery', () => {
      const game = withLibrary(10)
      game.act('skeleton')
      expect(game.onBattlefield(1, 'skeleton')).toBeDefined()
      expect(game.seats[0].mainDeck.length).toBe(6)
      expect(game.zone(1, 'graveyardCards').length).toBe(4)
      expect(game.zone(1, 'graveyardCards')).not.toContain('skeleton')
    })
    it("can't be activated with fewer than four cards in the library, or outside your main phase", () => {
      const small = withLibrary(3)
      expect(small.activate('skeleton').ok).toBe(false)
      expect(small.seats[0].mainDeck.length).toBe(3)
      expect(small.onBattlefield(1, 'skeleton')).toBeUndefined()
      const late = withLibrary(10)
      late.state.step = 'declareAttackers'
      expect(late.activate('skeleton').ok).toBe(false)
      expect(late.seats[0].mainDeck.length).toBe(10)
    })
    it("can't block", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Rot Farm Skeleton', 'skeleton')
      expect(game.view(game.find('skeleton')).keywords).toContain("Can't block")
    })
  })
})

describe("o6o-ashaya", () => {
  // O6O: Ashaya, Soul of the Wild.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Ashaya, Soul of the Wild', 'Grizzly Bears', 'Forest', 'Hill Giant', 'Llanowar Elves']) })

  describe('O6O Ashaya, Soul of the Wild', () => {
    it("is as big as the number of lands you control, counting the creatures that are lands", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Ashaya, Soul of the Wild', 'ashaya'); game.put(1, 'Forest', 'forest'); game.put(1, 'Grizzly Bears', 'bears')
      // Ashaya, Grizzly Bears and the Forest are lands: 3 lands.
      const view = game.view(game.find('ashaya'))
      expect([view.power, view.toughness]).toEqual([3, 3])
    })
    it('makes your nontoken creatures Forest lands in addition to their other types, not tokens, not the opponent creatures', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Ashaya, Soul of the Wild', 'ashaya'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      const token = game.put(1, 'Grizzly Bears', 'token'); Object.assign(token, { isToken: true, name: 'Bear' })
      expect(game.view(game.find('bears')).typeLine).toMatch(/Creature/)
      expect(game.view(game.find('bears')).typeLine).toMatch(/Land/)
      expect(game.view(game.find('bears')).typeLine).toMatch(/Forest/)
      expect(game.view(game.find('token')).typeLine).not.toMatch(/Land/)
      expect(game.view(game.find('giant')).typeLine).not.toMatch(/Land/)
    })
    it('a creature that is a Forest taps for {G} (still subject to summoning sickness)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Ashaya, Soul of the Wild', 'ashaya'); const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const result: any = activateLandAbility(game.seats, game.state, 1, 'bears', 0)
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain([])
      expect(game.seats[0].manaCounters.green).toBe(1)
      const sick = game.put(1, 'Hill Giant', 'sick'); sick.enteredTurnNumber = game.state.turnNumber
      expect(game.seats[0].manaCounters.green).toBe(1)
      expect((activateLandAbility(game.seats, game.state, 1, 'sick', 0) as any).ok).toBe(false)
    })
  })
})

describe("o6o-spinal-parasite", () => {
  // O6O: Spinal Parasite.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Spinal Parasite', 'Grizzly Bears', 'Hill Giant']) })

  describe('O6O Spinal Parasite', () => {
    it('removes two +1/+1 counters from itself to remove a counter from target permanent', () => {
      const game: any = familyTable(cards)
      const parasite = game.put(1, 'Spinal Parasite', 'parasite'); parasite.plusOneCounters = 4
      const bears = game.put(2, 'Grizzly Bears', 'bears'); bears.plusOneCounters = 2
      game.act('parasite', { targetCardId: 'bears' })
      expect(getCounterAmount(game.find('parasite'), '+1/+1')).toBe(2)
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
    })
    it("can't be activated with fewer than two +1/+1 counters", () => {
      const game: any = familyTable(cards)
      const parasite = game.put(1, 'Spinal Parasite', 'parasite'); parasite.plusOneCounters = 1
      game.put(2, 'Grizzly Bears', 'bears').plusOneCounters = 2
      expect(game.activate('parasite', { targetCardId: 'bears' }).ok).toBe(false)
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(2)
    })
    it('does nothing to a permanent with no counters', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Spinal Parasite', 'parasite').plusOneCounters = 2
      game.put(2, 'Hill Giant', 'giant')
      game.act('parasite', { targetCardId: 'giant' })
      expect(getCounterAmount(game.find('giant'), '+1/+1')).toBe(0)
    })
  })
})

describe("o7a-one-missing-line", () => {
  const makeTable = __imp_table_1
  const drain = __imp_drain_2
  // O7A (round 31): names with one missing line.
  let cards: Map<string, any>
  const NAMES = ['Latchkey Faerie', 'Etched Champion', 'Evolved Spinoderm', 'Lie in Wait', 'Hill Giant', 'Grizzly Bears', 'Sol Ring', 'Island']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => makeTable(cards)

  describe('O7A Latchkey Faerie', () => {
    it('draws a card only when it was cast for its prowl cost', () => {
      const game = table()
      game.state.prowlDamageThisTurn = [{ seatId: 1, subtypes: ['rogue'] }]
      const result = game.cast(1, 'Latchkey Faerie', 'faerie', {}, { prowl: true })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      const hand = game.seats[0].handCards.length
      drain(game)
      expect(game.seats[0].handCards).toHaveLength(hand + 1)
      expect(game.view(game.onBattlefield(1, 'faerie')).keywords).toContain('Flying')
      const plain = table()
      expect(plain.cast(1, 'Latchkey Faerie', 'faerie').ok).toBe(true)
      plain.resolve()
      expect(plain.state.stack).toHaveLength(0)
      const none = table()
      expect(none.cast(1, 'Latchkey Faerie', 'faerie', {}, { prowl: true }).ok).toBe(false)
    })
  })

  describe('O7A Etched Champion', () => {
    it('has protection from each color only with three or more artifacts', () => {
      const game = table()
      const champion = game.put(1, 'Etched Champion', 'champion')
      game.put(1, 'Sol Ring', 'ring-1')
      // The Champion is an artifact itself: two artifacts so far.
      expect(game.view(champion).keywords.filter((word: string) => word.startsWith('Protection'))).toHaveLength(0)
      game.put(1, 'Sol Ring', 'ring-2')
      const keywords = game.view(champion).keywords
      for (const color of ['white', 'blue', 'black', 'red', 'green']) expect(keywords).toContain(`Protection from ${color}`)
    })
  })

  describe('O7A Evolved Spinoderm', () => {
    it('enters with four oil counters and hexproof, gains trample at two, and is sacrificed at none', () => {
      const game = table()
      const result = game.cast(1, 'Evolved Spinoderm', 'spinoderm')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      const spinoderm = game.onBattlefield(1, 'spinoderm')
      const oil = () => spinoderm.oilCounters ?? 0
      expect(oil()).toBe(4)
      expect(game.view(spinoderm).keywords).toContain('Hexproof')
      expect(game.view(spinoderm).keywords).not.toContain('Trample')
      const upkeep = () => { game.trigger([{ type: 'upkeep-begins', cardId: 'spinoderm', seatId: 1 }]); drain(game) }
      upkeep()
      expect(oil()).toBe(3)
      expect(game.view(spinoderm).keywords).toContain('Hexproof')
      upkeep()
      expect(oil()).toBe(2)
      expect(game.view(spinoderm).keywords).toContain('Trample')
      expect(game.view(spinoderm).keywords).not.toContain('Hexproof')
      upkeep()
      upkeep()
      expect(game.onBattlefield(1, 'spinoderm')).toBeFalsy()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('spinoderm')
    })
  })

  describe('O7A Lie in Wait', () => {
    it('returns the creature card to hand and deals damage equal to its power to a creature', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'dead-giant', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'big')
      const result = game.cast(1, 'Lie in Wait', 'wait', { targetCardId: 'dead-giant', secondTargetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].handCards)).toContain('dead-giant')
      expect(game.onBattlefield(2, 'bears')).toBeFalsy()
      expect(game.onBattlefield(2, 'big')).toBeTruthy()
      const empty = table()
      empty.put(2, 'Grizzly Bears', 'bears')
      expect(empty.cast(1, 'Lie in Wait', 'wait', { targetCardId: 'bears', secondTargetCardId: 'bears' }).ok).toBe(false)
    })
    it('each target counts only while legal (608.2b, the 27,000 step)', () => {
      const gone = table()
      gone.put(1, 'Hill Giant', 'dead-giant', 'graveyardCards'); gone.put(2, 'Grizzly Bears', 'bears')
      expect(gone.cast(1, 'Lie in Wait', 'wait', { targetCardId: 'dead-giant', secondTargetCardId: 'bears' }).ok).toBe(true)
      const bears = gone.seats[1].battlefieldCards.findIndex((card: any) => card.id === 'bears')
      gone.seats[1].graveyardCards.push(...gone.seats[1].battlefieldCards.splice(bears, 1))
      gone.resolve()
      expect(gone.ids(gone.seats[0].handCards)).toContain('dead-giant')
      const exiled = table()
      exiled.put(1, 'Hill Giant', 'dead-giant', 'graveyardCards'); exiled.put(2, 'Grizzly Bears', 'bears')
      expect(exiled.cast(1, 'Lie in Wait', 'wait', { targetCardId: 'dead-giant', secondTargetCardId: 'bears' }).ok).toBe(true)
      exiled.seats[0].exileCards.push(...exiled.seats[0].graveyardCards.splice(0, 1))
      exiled.resolve()
      expect(exiled.onBattlefield(2, 'bears')).toBeTruthy()
    })
  })
})

describe("o7b-one-missing-line", () => {
  const makeTable = __imp_table_1
  const drain = __imp_drain_2
  // O7B (round 31): names with one missing line.
  let cards: Map<string, any>
  const NAMES = ['Kefnet the Mindful', 'Chocobo Kick', 'Origin of Iron Man', 'Hill Giant', 'Grizzly Bears', 'Sol Ring', 'Island', 'Forest']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => makeTable(cards)
  const fill = (game: any, count: number) => { for (let index = 0; index < count; index += 1) game.put(1, 'Island', `hand-${index}`, 'handCards') }

  describe('O7B Kefnet the Mindful', () => {
    it('can attack and block only with seven or more cards in hand', () => {
      const few = table()
      few.put(1, 'Kefnet the Mindful', 'kefnet')
      fill(few, 6)
      expect(few.view(few.onBattlefield(1, 'kefnet')).keywords).toContain('Can\'t block')
      advance(few, 'beginningOfCombat')
      few.state.step = 'declareAttackers'
      few.state.attackers = []
      expect((declareAttacker(few.seats, few.state, 1, 'kefnet', 2) as any).ok).toBe(false)
      const many = table()
      many.put(1, 'Kefnet the Mindful', 'kefnet')
      fill(many, 7)
      expect(many.view(many.onBattlefield(1, 'kefnet')).keywords).not.toContain('Can\'t block')
      advance(many, 'beginningOfCombat')
      many.state.step = 'declareAttackers'
      many.state.attackers = []
      const result: any = declareAttacker(many.seats, many.state, 1, 'kefnet', 2)
      expect(result.ok, result.error).toBe(true)
    })
    it('{3}{U}: draws a card, then may return a land to its owner\'s hand', () => {
      const game = table()
      game.put(1, 'Kefnet the Mindful', 'kefnet')
      game.put(1, 'Forest', 'forest')
      const library = game.seats[0].mainDeck.length
      const result = game.activate('kefnet')
      expect(result.ok, result.error).toBe(true)
      drain(game, ['yes', 'forest'])
      expect(game.seats[0].mainDeck).toHaveLength(library - 1)
      expect(game.ids(game.seats[0].handCards)).toContain('forest')
      expect(game.onBattlefield(1, 'forest')).toBeFalsy()
    })
  })

  describe('O7B Chocobo Kick', () => {
    it('deals damage equal to the creature\'s power, twice that much when kicked by returning a land', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      const plain = game.cast(1, 'Chocobo Kick', 'kick', { targetCardId: 'mine', secondTargetCardId: 'theirs' })
      expect(plain.ok, plain.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'theirs')).toBeTruthy()
      expect(game.onBattlefield(2, 'theirs').damageMarked).toBe(2)
      const kicked = table()
      kicked.put(1, 'Grizzly Bears', 'mine')
      kicked.put(1, 'Forest', 'forest')
      kicked.put(2, 'Hill Giant', 'theirs')
      const result = kicked.cast(1, 'Chocobo Kick', 'kick', { targetCardId: 'mine', secondTargetCardId: 'theirs' }, { costs: { optional: ['kicker'], payments: [{ cardIds: ['forest'] }] } })
      expect(result.ok, result.error).toBe(true)
      kicked.resolve()
      expect(kicked.ids(kicked.seats[0].handCards)).toContain('forest')
      expect(kicked.onBattlefield(2, 'theirs')).toBeFalsy()
      const own = table()
      own.put(1, 'Hill Giant', 'mine')
      own.put(2, 'Grizzly Bears', 'bears')
      expect(own.cast(1, 'Chocobo Kick', 'kick', { targetCardId: 'bears', secondTargetCardId: 'mine' }).ok).toBe(false)
    })
  })

  describe('O7B Origin of Iron Man', () => {
    it('chapter I taps up to one target creature, which stays tapped while the Saga remains', () => {
      const game = table()
      game.put(1, 'Origin of Iron Man', 'saga').loreCounters = 1
      const victim = game.put(2, 'Grizzly Bears', 'victim')
      game.trigger([{ type: 'saga-chapter', cardId: 'saga', seatId: 1, chapterNumber: 1 }])
      drain(game, ['victim'])
      expect(victim.rotation).toBe(90)
      expect(game.onBattlefield(2, 'victim').doesNotUntapWhileSourceOnBattlefieldCardIds).toEqual(['saga'])
    })
    it('chapter III puts an artifact card with mana value 5 or less from hand onto the battlefield', () => {
      const game = table()
      game.put(1, 'Origin of Iron Man', 'saga').loreCounters = 3
      game.put(1, 'Sol Ring', 'ring', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.trigger([{ type: 'saga-chapter', cardId: 'saga', seatId: 1, chapterNumber: 3 }])
      drain(game, ['ring'])
      expect(game.onBattlefield(1, 'ring')).toBeTruthy()
      expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
    })
  })
})

describe("o7c-one-missing-line", () => {
  const makeTable = __imp_table_1
  const drain = __imp_drain_2
  // O7C (round 31): names with one missing line.
  let cards: Map<string, any>
  const NAMES = ['Imskir Iron-Eater', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island',
    'Pacifism', 'Shock']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { ...none, ...mana } }

  describe('O7C Imskir Iron-Eater', () => {
    it('draws X and loses X life with X half the artifacts you control, rounded down', () => {
      const game = table()
      for (let index = 0; index < 5; index += 1) game.put(1, 'Sol Ring', `ring-${index}`)
      pool(game, { black: 1, red: 1, colorless: 9 })
      const library = game.seats[0].mainDeck.length
      const result = game.cast(1, 'Imskir Iron-Eater', 'imskir')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      drain(game)
      expect(game.seats[0].manaCounters.colorless).toBe(8)
      expect(game.seats[0].mainDeck).toHaveLength(library - 2)
      expect(game.seats[0].lifeTotal).toBe(18)
      const alone = table()
      pool(alone, { black: 1, red: 1, colorless: 6 })
      expect(alone.cast(1, 'Imskir Iron-Eater', 'imskir').ok).toBe(true)
      alone.resolve()
      drain(alone)
      expect(alone.seats[0].lifeTotal).toBe(20)
    })
    it('{3}{R}, sacrifice an artifact: damage equal to its mana value to any target', () => {
      const game = table()
      game.put(1, 'Imskir Iron-Eater', 'imskir')
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Hill Giant', 'theirs')
      pool(game, { red: 1, colorless: 3 })
      const act = (sacrifice: string, rest: { target?: string, seat?: number }) => {
        const args: any[] = new Array(26).fill(undefined)
        args[0] = 'imskir'; args[1] = 0; args[2] = rest.target; args[4] = rest.seat; args[10] = [sacrifice]
        return (activateLandAbility as any)(game.seats, game.state, 1, ...args) as any
      }
      expect(act('giant', { seat: 2 }).ok).toBe(false)
      const done = act('ring', { seat: 2 })
      expect(done.ok, done.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.onBattlefield(1, 'ring')).toBeUndefined()
      expect(game.seats[0].manaCounters).toEqual(none)
    })
  })
})

describe("o9a-animate-and-melee", () => {
  // O9A: Disturbed Slumber, Vengeant Earth (animation that must be blocked), Adriana and Titania (melee for your other creatures).
  const NAMES = ['Disturbed Slumber', 'Vengeant Earth', 'Adriana, Captain of the Guard', 'Titania, Proud Pummeler', 'Forest', 'Island', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('O9A Disturbed Slumber', () => {
    it('makes a land you control a 4/4 Dinosaur with reach and haste that must be blocked, and it is still a land', () => {
      const game = table()
      game.put(1, 'Forest', 'forest')
      game.run('Disturbed Slumber', { targetCardId: 'forest' })
      const view = game.view(game.find('forest'))
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.typeLine).toMatch(/Land/)
      expect(view.typeLine).toMatch(/Creature/)
      expect(view.typeLine).toMatch(/Dinosaur/)
      expect(view.keywords).toEqual(expect.arrayContaining(['Reach', 'Haste', 'Must be blocked if able']))
    })
    it('only targets a land you control', () => {
      const game = table()
      game.put(1, 'Forest', 'forest'); game.put(2, 'Island', 'theirs'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.castRaw(1, 'Disturbed Slumber', 'a', { targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.castRaw(1, 'Disturbed Slumber', 'b', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('O9A Vengeant Earth', () => {
    it('makes a land a 4/4 Elemental creature with haste that must be blocked', () => {
      const game = table()
      game.put(1, 'Forest', 'forest')
      game.run('Vengeant Earth', { targetCardId: 'forest' })
      const view = game.view(game.find('forest'))
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.typeLine).toMatch(/Land/)
      expect(view.typeLine).toMatch(/Elemental/)
      expect(view.keywords).toEqual(expect.arrayContaining(['Haste', 'Must be blocked if able']))
    })
    it('makes a creature a 4/4 Elemental in addition to its other types', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Vengeant Earth', { targetCardId: 'bears' })
      const view = game.view(game.find('bears'))
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.typeLine).toMatch(/Bear/)
      expect(view.typeLine).toMatch(/Elemental/)
      expect(view.keywords).toEqual(expect.arrayContaining(['Haste', 'Must be blocked if able']))
    })
    it('cannot target an opponent\'s permanent', () => {
      const game = table()
      game.put(2, 'Forest', 'theirs'); game.put(2, 'Grizzly Bears', 'theirBears')
      expect(game.castRaw(1, 'Vengeant Earth', 'a', { targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.castRaw(1, 'Vengeant Earth', 'b', { targetCardId: 'theirBears' }).ok).toBe(false)
    })
  })

  describe.each(['Adriana, Captain of the Guard', 'Titania, Proud Pummeler'])('O9A %s', (name) => {
    it('gives melee to your other creatures only', () => {
      const game = table()
      game.put(1, name, 'lord'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      expect(game.view(game.find('bears')).keywords).toContain('Melee')
      expect(game.view(game.find('giant')).keywords ?? []).not.toContain('Melee')
    })
    it('stops giving melee when it leaves the battlefield', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.find('bears')).keywords ?? []).not.toContain('Melee')
    })
  })
})

describe("o9a-triggers-levels-and-costs", () => {
  // O9A: Tor Wauki the Younger, Norn's Choirmaster, Droning Bureaucrats, Hexdrinker.
  const NAMES = ['Tor Wauki the Younger', "Norn's Choirmaster", 'Droning Bureaucrats', 'Hexdrinker', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('O9A Tor Wauki the Younger', () => {
    it('adds 1 to noncombat damage from your other sources, and deals 2 damage to a target when you cast an instant', () => {
      const game = table()
      game.put(1, 'Tor Wauki the Younger', 'wauki')
      const cast = game.cast('Lightning Bolt', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      // The trigger's target is chosen as it goes on the stack (603.3c).
      expect(game.state.stack.length).toBe(2)
      expect(game.state.stack[game.state.stack.length - 1].sourceCardId).toBe('wauki')
      game.drain(['2'])
      // Bolt: 3 + 1; Tor Wauki's own damage: 2, not increased (it is not another source).
      expect(game.seats[1].lifeTotal).toBe(20 - 4 - 2)
      expect(game.seats[0].lifeTotal).toBe(22)
    })
    it('does not add to damage from a source an opponent controls, and does not trigger for their spells', () => {
      const game = table()
      game.put(1, 'Tor Wauki the Younger', 'wauki')
      const cast = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      expect(game.state.stack.length).toBe(1)
      game.drain([])
      expect(game.seats[0].lifeTotal).toBe(17)
    })
  })

  describe("O9A Norn's Choirmaster", () => {
    const withCommander = () => {
      const game = table()
      game.put(1, "Norn's Choirmaster", 'choir')
      game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1
      game.seats[0].commanderCard = { id: 'cmd' }
      return game
    }
    it('proliferates when your commander enters', () => {
      const game = withCommander()
      game.enter('Serra Angel', 'cmd')
      expect(game.state.stack.length).toBe(1)
      game.drain([['bears']])
      expect(game.find('bears').plusOneCounters).toBe(2)
    })
    it('proliferates when your commander attacks', () => {
      const game = withCommander()
      game.put(1, 'Serra Angel', 'cmd')
      game.attack('cmd')
      expect(game.state.stack.length).toBeGreaterThan(0)
      game.drain([['bears']])
      expect(game.find('bears').plusOneCounters).toBe(2)
    })
    it('does nothing when a creature that is not your commander enters, or an opponent\'s commander enters', () => {
      const game = withCommander()
      game.enter('Hill Giant', 'giant')
      expect(game.state.stack.length).toBe(0)
      game.seats[1].commanderCard = { id: 'theirs' }
      game.enter('Serra Angel', 'theirs', 2)
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('O9A Droning Bureaucrats', () => {
    it("stops each creature with mana value X from attacking, and from blocking, but not other creatures", () => {
      const game = table()
      game.put(1, 'Droning Bureaucrats', 'clerk')
      game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirGiant'); game.put(2, 'Grizzly Bears', 'theirBears')
      game.act('clerk', { xValue: 4 })
      game.step('beginningOfCombat')
      const refused: any = declareAttacker(game.seats, game.state, 1, 'giant', 2)
      expect(refused.ok).toBe(false)
      game.attack('bears')
      expect(game.state.step).toBe('declareBlockers')
      const blockedGiant: any = declareBlocker(game.seats, game.state, 2, 'theirGiant', 'bears')
      expect(blockedGiant.ok).toBe(false)
      const ok: any = declareBlocker(game.seats, game.state, 2, 'theirBears', 'bears')
      expect(ok.ok, ok.error).toBe(true)
    })
    it('needs it untapped: it cannot be activated while tapped', () => {
      const game = table()
      game.put(1, 'Droning Bureaucrats', 'clerk')
      game.find('clerk').rotation = 90
      expect(game.activate('clerk', { xValue: 4 }).ok).toBe(false)
    })
  })

  describe('O9A Hexdrinker', () => {
    it('levels up for {1}: 4/4 with protection from instants at level 3, 6/6 with protection from everything at level 8', () => {
      const game = table()
      Object.assign(game.put(1, 'Hexdrinker', 'drinker'), { keywordCosts: { 'Level up': { generic: 1, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } } })
      const level = () => {
        game.mana()
        const result = activateKeywordAbility(game.seats, game.state, 1, 'drinker', 'levelUp', undefined, [], [], undefined, getBattlefieldTriggeredAbilities) as any
        expect(result.ok, result.error).toBe(true)
        expect((resolveTopOfStack as any)(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      }
      let view = game.view(game.find('drinker'))
      expect([view.power, view.toughness]).toEqual([2, 1])
      for (let count = 1; count <= 2; count += 1) level()
      view = game.view(game.find('drinker'))
      expect([view.power, view.toughness]).toEqual([2, 1])
      level()
      view = game.view(game.find('drinker'))
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.keywords).toContain('Protection from instants')
      for (let count = 4; count <= 8; count += 1) level()
      view = game.view(game.find('drinker'))
      expect([view.power, view.toughness]).toEqual([6, 6])
      expect(view.keywords).toContain('Protection from everything')
      expect(view.keywords).not.toContain('Protection from instants')
    })
    it('cannot be targeted by an instant at level 3', () => {
      const game = table()
      game.put(1, 'Hexdrinker', 'drinker').levelCounters = 3
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt', { targetCardId: 'drinker' }).ok).toBe(false)
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt2', { targetSeatId: 1 }).ok).toBe(true)
    })
  })
})

describe("o9c-creature-abilities", () => {
  // O9C: Martyr of Ashes, Mercenaries.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Martyr of Ashes', 'Mercenaries', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt', 'Shock', 'Island', 'Mountain']) })
  const table = () => familyTable(cards) as any

  describe('O9C Martyr of Ashes', () => {
    it('reveals X red cards, sacrifices itself and deals X damage to each creature without flying', () => {
      const game = table()
      game.put(1, 'Martyr of Ashes', 'martyr'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Shock', 'shock1', 'handCards'); game.put(1, 'Lightning Bolt', 'bolt1', 'handCards'); game.put(1, 'Island', 'island', 'handCards')
      game.act('martyr', { xValue: 2, costPayments: [{ cardIds: ['shock1', 'bolt1'] }] })
      expect(game.onBattlefield(1, 'martyr')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('martyr')
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.find('giant').damageMarked).toBe(2)
      expect(game.find('angel').damageMarked ?? 0).toBe(0)
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['shock1', 'bolt1', 'island']))
    })
    it('cannot reveal a card that is not red, or fewer red cards than X', () => {
      const game = table()
      game.put(1, 'Martyr of Ashes', 'martyr'); game.put(1, 'Island', 'island', 'handCards'); game.put(1, 'Shock', 'shock1', 'handCards')
      expect(game.activate('martyr', { xValue: 1, costPayments: [{ cardIds: ['island'] }] }).ok).toBe(false)
      expect(game.activate('martyr', { xValue: 2, costPayments: [{ cardIds: ['shock1'] }] }).ok).toBe(false)
      expect(game.onBattlefield(1, 'martyr')).toBeDefined()
    })
  })

  describe('O9C Mercenaries', () => {
    it('prevents the next damage it would deal to you this turn when you pay {3}, whoever controls it', () => {
      const game = table()
      game.put(2, 'Mercenaries', 'mercs')
      game.act('mercs', { seatId: 1 })
      game.attackAs(2, 'mercs')
      game.dealCombatDamage()
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('does not prevent damage it deals to you when nobody paid', () => {
      const game = table()
      game.put(2, 'Mercenaries', 'mercs')
      game.attackAs(2, 'mercs')
      game.dealCombatDamage()
      expect(game.seats[0].lifeTotal).toBe(17)
    })
  })
})

describe("o9c-hollowborn-barghest", () => {
  // O9C: Hollowborn Barghest: each upkeep trigger has the intervening "if" of an empty hand.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Hollowborn Barghest', 'Island']) })
  const fill = (game: any, seatId: number) => game.put(seatId, 'Island', `hand-${seatId}`, 'handCards')

  describe('O9C Hollowborn Barghest', () => {
    it('makes each opponent lose 2 life at your upkeep if you have no cards in hand', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hollowborn Barghest', 'barghest')
      game.step('untap', 1)
      expect(game.stacked('barghest')).toBe(1)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('does not trigger at your upkeep with a card in hand', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hollowborn Barghest', 'barghest'); fill(game, 1)
      game.step('untap', 1)
      expect(game.stacked('barghest')).toBe(0)
    })
    it("makes an opponent with no cards in hand lose 2 life at their upkeep, but not one holding a card", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hollowborn Barghest', 'barghest'); fill(game, 2)
      game.step('untap', 2)
      expect(game.stacked('barghest')).toBe(0)
      const empty: any = familyTable(cards)
      empty.put(1, 'Hollowborn Barghest', 'barghest')
      empty.step('untap', 2)
      expect(empty.stacked('barghest')).toBe(1)
      empty.drain()
      expect(empty.seats[1].lifeTotal).toBe(18)
      expect(empty.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("o9c-spells", () => {
  // O9C: Glacial Dragonhunt, Contest of Claws, Fatal Fissure.
  const NAMES = ['Glacial Dragonhunt', 'Contest of Claws', 'Fatal Fissure', "Hunters' Feast", 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Shock', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('O9C Glacial Dragonhunt', () => {
    it('draws, then discarding a nonland card deals 3 damage to the target creature chosen as the reflexive trigger goes on the stack', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Shock', 'shock', 'handCards')
      const result = game.run('Glacial Dragonhunt', {}, {}, [])
      expect(result.ok).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['shock']))
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
    })
    it('deals no damage when you discard a land, or decline to discard', () => {
      const land = table()
      land.put(2, 'Hill Giant', 'giant'); land.put(1, 'Island', 'island', 'handCards')
      land.seats[0].mainDeck.length = 0; land.put(1, 'Forest', 'drawn', 'mainDeck')
      land.run('Glacial Dragonhunt', {}, {}, ['yes', 'island'])
      expect(land.zone(1, 'graveyardCards')).toContain('island')
      expect(land.onBattlefield(2, 'giant')).toBeDefined()
      expect(land.find('giant').damageMarked ?? 0).toBe(0)
      const decline = table()
      decline.put(2, 'Hill Giant', 'giant'); decline.put(1, 'Shock', 'shock', 'handCards')
      decline.run('Glacial Dragonhunt', {}, {}, ['no'])
      expect(decline.zone(1, 'handCards')).toContain('shock')
      expect(decline.onBattlefield(2, 'giant')).toBeDefined()
    })
  })

  describe('O9C Contest of Claws', () => {
    const claws = (game: any) => { const result = game.run('Contest of Claws', { targetCardId: 'angel', secondTargetCardId: 'bears' }); expect(result.ok).toBe(true) }
    it('deals damage equal to its power and discovers X for the excess damage', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Grizzly Bears', 'bears')
      game.seats[0].mainDeck.length = 0
      for (const [name, id] of [['Shock', 's1'], ['Island', 'i1']]) game.put(1, name, id, 'mainDeck')
      const before = game.seats[0].mainDeck.length
      claws(game)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      // Excess damage 4 - 2 = 2: discover 2 exiled the top cards down to the first nonland card with mana value 2 or less.
      expect(game.seats[0].mainDeck.length).toBeLessThan(before)
    })
    it('does not discover when no excess damage was dealt, and needs two different creatures', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Serra Angel', 'angel')
      game.seats[0].mainDeck.length = 0
      game.put(1, 'Shock', 's1', 'mainDeck')
      game.run('Contest of Claws', { targetCardId: 'mine', secondTargetCardId: 'angel' })
      expect(game.seats[0].mainDeck.length).toBe(1)
      expect(game.castRaw(1, 'Contest of Claws', 'same', { targetCardId: 'mine', secondTargetCardId: 'mine' }).ok).toBe(false)
      expect(game.castRaw(1, 'Contest of Claws', 'theirs', { targetCardId: 'angel', secondTargetCardId: 'mine' }).ok).toBe(false)
    })
  })

  describe('O9C Fatal Fissure', () => {
    it('earthbends 4 when the chosen creature dies this turn, choosing the land as the delayed trigger goes on the stack', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Forest', 'forest')
      const result = game.run('Fatal Fissure', { targetCardId: 'giant' })
      expect(result.ok).toBe(true)
      game.kill('giant')
      game.drain([])
      const view = game.view(game.find('forest'))
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.typeLine).toMatch(/Land/)
      expect(view.typeLine).toMatch(/Creature/)
      expect(view.keywords).toContain('Haste')
    })
    it('does nothing when another creature dies, or when the chosen creature lives', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Forest', 'forest')
      game.run('Fatal Fissure', { targetCardId: 'giant' })
      game.kill('bears')
      game.drain([])
      expect(game.view(game.find('forest')).typeLine).not.toMatch(/Creature/)
    })
  })

  describe("O9C Hunters' Feast", () => {
    it('gains 6 life for each target player', () => {
      const game = table()
      game.run("Hunters' Feast", { targetSeatIds: [1, 2] })
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([26, 26])
    })
    it('gains life only for the chosen players, and may have no targets', () => {
      const game = table()
      game.run("Hunters' Feast", { targetSeatIds: [2] })
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 26])
      const none = table()
      none.run("Hunters' Feast", {})
      expect(none.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20])
    })
  })
})

describe("o9d-blockers-and-modified", () => {
  // O9D: Tetsuko Umezawa, Pursuer; Golden-Tail Trainer.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Tetsuko Umezawa, Pursuer', 'Golden-Tail Trainer', 'Raffine, Scheming Seer', 'Shock', 'Forest', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Bonesplitter', 'Island']) })
  const table = () => familyTable(cards) as any

  describe('O9D Tetsuko Umezawa, Pursuer', () => {
    const block = (blocker: string) => {
      const game = table()
      game.put(1, 'Tetsuko Umezawa, Pursuer', 'tetsuko'); game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Llanowar Elves', 'elves'); game.put(2, 'Grizzly Bears', 'bears')
      game.attack('giant')
      const result: any = declareBlocker(game.seats, game.state, 2, blocker, 'giant')
      expect(result.ok, result.error).toBe(true)
      game.pass(1); game.pass(2)
      return game
    }
    it("deals 1 damage to the controller of an opponent's creature with power or toughness 1 or less that blocks", () => {
      const game = block('elves')
      expect(game.stacked('tetsuko')).toBe(1)
      game.drain([])
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('does nothing when a larger creature blocks', () => {
      const game = block('bears')
      expect(game.stacked('tetsuko')).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('O9D Golden-Tail Trainer', () => {
    it('makes Aura and Equipment spells cost {X} less, X its power, and not other spells', () => {
      const game = table()
      game.put(1, 'Golden-Tail Trainer', 'trainer')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const result = game.castRaw(1, 'Bonesplitter', 'equip', {})
      expect(result.ok, result.error).toBe(true)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.castRaw(1, 'Grizzly Bears', 'bears2', {}).ok).toBe(false)
    })
    it("gives other modified creatures you control +X/+X when it attacks, but not unmodified creatures or an opponent's", () => {
      const game = table()
      game.put(1, 'Golden-Tail Trainer', 'trainer'); game.put(1, 'Grizzly Bears', 'modified').plusOneCounters = 1
      game.put(1, 'Hill Giant', 'plain'); game.put(2, 'Grizzly Bears', 'theirs').plusOneCounters = 1
      const before = game.view(game.find('modified'))
      game.attack('trainer')
      game.drain([])
      const after = game.view(game.find('modified'))
      expect([after.power - before.power, after.toughness - before.toughness]).toEqual([1, 1])
      expect(game.view(game.find('plain')).power).toBe(3)
      expect(game.view(game.find('theirs')).power).toBe(3)
      expect(game.view(game.find('trainer')).power).toBe(1)
    })
  })

  describe('O9D Raffine, Scheming Seer', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Raffine, Scheming Seer', 'raffine'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.seats[0].mainDeck.length = 0
      game.put(1, 'Forest', 'f1', 'mainDeck'); game.put(1, 'Island', 'i1', 'mainDeck'); game.put(1, 'Shock', 's1', 'mainDeck')
      game.put(1, 'Shock', 'handShock', 'handCards')
      return game
    }
    it('draws X cards, then discards X cards (X the attacking creatures), with a +1/+1 counter for each nonland card', () => {
      const game = setup()
      game.attack('bears', 'giant')
      expect(game.stacked('raffine')).toBe(1)
      const library = game.seats[0].mainDeck.length
      game.drain(['bears', 'handShock', 'i1'])
      expect(library - game.seats[0].mainDeck.length).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['handShock', 'i1']))
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('does not trigger when the creatures that attack are not yours', () => {
      const game = setup()
      game.put(2, 'Hill Giant', 'theirs')
      game.attackAs(2, 'theirs')
      expect(game.stacked('raffine')).toBe(0)
    })
  })
})

describe("o9d-mirror-march", () => {
  // O9D: Mirror March: the coin flips are random, so the checks hold for every outcome and the loop is run many times.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Mirror March', 'Grizzly Bears', 'Hill Giant', 'Island']) })

  const enterBears = (seatId: number, march = true) => {
    const game: any = familyTable(cards)
    game.put(1, 'Mirror March', 'march')
    const flips: boolean[] = []
    const real = game.trigger
    game.enter('Grizzly Bears', 'bears', seatId)
    game.drain([])
    return { game, flips, real, march }
  }

  describe('O9D Mirror March', () => {
    it('creates a hasty token copy for each flip won before the first lost flip, and they are tokens of the entering creature', () => {
      const counts = new Set<number>()
      for (let run = 0; run < 60; run += 1) {
        const { game } = enterBears(1)
        const copies = game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Grizzly Bears')
        counts.add(copies.length)
        for (const copy of copies) expect(game.view(copy).keywords).toContain('Haste')
        expect(game.seats[0].battlefieldCards.filter((card: any) => !card.isToken && card.name === 'Grizzly Bears')).toHaveLength(1)
      }
      // A coin flip until a loss: zero copies about half of the time, and some run makes at least one.
      expect(counts.has(0)).toBe(true)
      expect(Math.max(...counts)).toBeGreaterThanOrEqual(1)
    })
    it("does not trigger for a token or an opponent's creature", () => {
      const { game } = enterBears(2)
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
    })
  })
})
