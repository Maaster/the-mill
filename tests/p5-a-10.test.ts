// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getPlayerStatics, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { clientCastOptions, clientCastTargets, findCastCard } from '../server/rules-casting/client-cast.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import { getClassLevel, setClassLevel } from '../shared/class-level.ts'
import { getExtendedGoadingSeatIds } from '../server/engine/combat-restrictions.mjs'
import { evaluateCondition } from '../server/engine/quantities.mjs'
import { castSpell as __imp_0_castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { castSpell as __imp_1_castSpell, activateKeywordAbility, activateLandAbility, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { exilePermanentForRules, performStateBasedActions } from '../server/rules-state.mjs'
import { ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("a12a-no-piece", () => {
  const castSpell = __imp_0_castSpell
  // A12A: names written from existing pieces (no new engine piece).
  const NAMES = ['Geth, Thane of Contracts', 'Ardenn, Intrepid Archaeologist', 'Bonesplitter', 'Curse of the Pierced Heart', 'Animate Artifact', 'Sol Ring', 'Pacifism', 'Songbirds\' Blessing', 'Holy Strength', 'Flooded Woodlands', 'Reclamation', 'Llanowar Elves', 'Drudge Skeletons', 'Plains', 'Canoptek Wraith', 'Sanctifier en-Vec', 'Lightning Bolt', 'Terror', 'Overmaster', 'Counterspell', 'Lost Legacy', 'Full Bore', 'Pinnacle Emissary', 'Magmatic Hellkite', 'Azorius Guildgate', 'Quintorius, Loremaster', 'Delighted Halfling', 'Isamaru, Hound of Konda', 'Savannah Lions', 'Wheel of Sun and Moon', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setMana = (game: any, seatId: number, mana: Record<string, number>) => {
    const counters = game.seats[seatId - 1].manaCounters
    for (const color of Object.keys(counters)) counters[color] = mana[color] ?? 0
  }

  describe('A12A Geth, Thane of Contracts', () => {
    it('other creatures you control get -1/-1 (not Geth, not an opponent\'s)', () => {
      const game = familyTable(cards) as any
      const geth = game.put(1, 'Geth, Thane of Contracts', 'geth')
      const mine = game.put(1, 'Hill Giant', 'mine')
      const theirs = game.put(2, 'Hill Giant', 'theirs')
      expect([game.view(mine).power, game.view(mine).toughness]).toEqual([2, 2])
      expect([game.view(theirs).power, game.view(theirs).toughness]).toEqual([3, 3])
      expect([game.view(geth).power, game.view(geth).toughness]).toEqual([3, 4])
    })
    it('{1}{B}{B}, {T}: returns a creature card from your graveyard; it is exiled instead of leaving the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Geth, Thane of Contracts', 'geth')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      setMana(game, 1, { black: 2, colorless: 1 })
      const result = rawActivate(game, 'geth', 'giant')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      expect(Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(0)
      expect(game.find('geth').rotation).not.toBe(0)
      game.drain()
      expect(game.find('giant')).toBeTruthy()
      game.kill('giant')
      expect(game.zone(1, 'graveyardCards')).not.toContain('giant')
      expect(game.zone(1, 'exileCards')).toContain('giant')
    })
    it('refuses an unpaid cost, an opponent\'s graveyard, and activation outside a main phase', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Geth, Thane of Contracts', 'geth')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'their-bear', 'graveyardCards')
      setMana(game, 1, { black: 1, colorless: 2 })
      expect(rawActivate(game, 'geth', 'giant').ok).toBe(false)
      setMana(game, 1, { black: 2, colorless: 1 })
      expect(rawActivate(game, 'geth', 'their-bear').ok).toBe(false)
      game.state.step = 'declareAttackers'
      expect(rawActivate(game, 'geth', 'giant').ok).toBe(false)
      game.state.step = 'precombatMain'
      expect(rawActivate(game, 'geth', 'giant').ok).toBe(true)
    })
  })

  describe('A12A Ardenn, Intrepid Archaeologist (a player or a noncreature permanent)', () => {
    it('attaches a Curse to a target player; the Equipment stays (it can\'t be attached to a player)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ardenn, Intrepid Archaeologist', 'ardenn')
      game.put(1, 'Bonesplitter', 'bone').attachedToCardId = 'ardenn'
      const curse = game.put(1, 'Curse of the Pierced Heart', 'curse')
      curse.attachedToSeatId = 1
      game.step('precombatMain')
      const offered = game.offered()
      expect(offered.length).toBeGreaterThan(0)
      const choice = game.choice()
      const options = choice.decision?.options ?? choice.options ?? []
      const player2 = options.find((option: any) => option.value === '2')
      expect(player2, JSON.stringify(options.slice(0, 6))).toBeTruthy()
      game.drain([player2.value, ['bone', 'curse']])
      expect(game.find('curse').attachedToSeatId).toBe(2)
      expect(game.find('bone').attachedToCardId).toBe('ardenn')
    })
    it('attaches an "Enchant artifact" Aura to a noncreature artifact; Equipment and Pacifism stay', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ardenn, Intrepid Archaeologist', 'ardenn')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Sol Ring', 'ring')
      game.put(1, 'Bonesplitter', 'bone').attachedToCardId = 'ardenn'
      game.put(1, 'Pacifism', 'pacifism').attachedToCardId = 'bears'
      game.put(1, 'Sol Ring', 'my-ring')
      game.put(1, 'Animate Artifact', 'animate').attachedToCardId = 'my-ring'
      game.step('precombatMain')
      game.drain(['ring', ['bone', 'pacifism', 'animate']])
      expect(game.find('animate').attachedToCardId).toBe('ring')
      expect(game.find('bone').attachedToCardId).toBe('ardenn')
      expect(game.find('pacifism').attachedToCardId).toBe('bears')
    })
  })

  describe('A12A Songbirds\' Blessing', () => {
    const setup = (withAura = true) => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Songbirds\' Blessing', 'blessing').attachedToCardId = 'bears'
      game.put(2, 'Hill Giant', 'giant')
      const deck = game.seats[0].mainDeck
      deck.length = 0
      // Library top is the last element: Island, Island, (Holy Strength), Island below.
      for (const [name, id] of [['Island', 'below'], ...(withAura ? [['Holy Strength', 'aura']] : []), ['Island', 'top2'], ['Island', 'top1']]) {
        deck.push(game.put(1, name, id, 'mainDeck') && game.seats[0].mainDeck.pop())
      }
      return game
    }
    it('attacking: reveals until an Aura card, which may enter attached to a creature of your choice (it wasn\'t cast); the rest go to the bottom', () => {
      const game = setup()
      game.attack('bears')
      game.drain(['battlefield', 'giant'])
      expect(game.find('aura').attachedToCardId).toBe('giant')
      const deck = game.seats[0].mainDeck.map((card: any) => card.id)
      expect(deck[deck.length - 1]).toBe('below')
      expect(deck.slice(0, 2).sort()).toEqual(['top1', 'top2'])
    })
    it('if you don\'t put it onto the battlefield, the Aura card goes to your hand', () => {
      const game = setup()
      game.attack('bears')
      game.drain(['hand'])
      expect(game.zone(1, 'handCards')).toContain('aura')
      expect(game.find('aura')).toBeFalsy()
    })
    it('with no Aura card in the library, every revealed card goes to the bottom and none to hand', () => {
      const game = setup(false)
      const hand = game.zone(1, 'handCards').length
      game.attack('bears')
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand)
      expect(game.seats[0].mainDeck.length).toBe(3)
    })
  })

  describe('A12A Flooded Woodlands and Reclamation', () => {
    const table = (enchantment: string, owner = 2) => {
      const game = familyTable(cards) as any
      game.put(owner, enchantment, 'tax')
      game.put(1, 'Llanowar Elves', 'elf1'); game.put(1, 'Llanowar Elves', 'elf2')
      game.put(1, 'Drudge Skeletons', 'skel1'); game.put(1, 'Drudge Skeletons', 'skel2')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Forest', 'f1'); game.put(1, 'Plains', 'p1'); game.put(2, 'Island', 'their-island')
      game.step('beginningOfCombat', 1)
      Object.assign(game.state, { attackers: [], blockers: [] })
      refreshBattlefieldRuleEffects(game.seats, game.state)
      return game
    }
    const declare = (game: any, id: string, payments?: any) => declareAttacker(game.seats, game.state, 1, id, 2, undefined, undefined, undefined, payments) as any
    it('Flooded Woodlands: each green attacker costs its controller a land of their choice (two green attackers: two lands); others attack free', () => {
      const game = table('Flooded Woodlands')
      expect(declare(game, 'elf1').ok).toBe(false)
      expect(declare(game, 'elf1', { elf1: { sacrificeCardIds: ['giant'] } }).ok).toBe(false)
      expect(declare(game, 'elf1', { elf1: { sacrificeCardIds: ['their-island'] } }).ok).toBe(false)
      expect(declare(game, 'skel1').ok).toBe(true)
      expect(declare(game, 'giant').ok).toBe(true)
      expect(declare(game, 'elf1', { elf1: { sacrificeCardIds: ['f1'] } }).ok).toBe(true)
      expect(declare(game, 'elf2', { elf2: { sacrificeCardIds: ['p1'] } }).ok).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['f1', 'p1']))
      expect(game.state.attackers.map((attack: any) => attack.cardId)).toEqual(['skel1', 'giant', 'elf1', 'elf2'])
    })
    it('Flooded Woodlands applies to its own controller\'s green creatures too; with no land left a green creature can\'t attack', () => {
      const game = table('Flooded Woodlands', 1)
      expect(declare(game, 'elf1', { elf1: { sacrificeCardIds: ['f1'] } }).ok).toBe(true)
      expect(declare(game, 'elf2', { elf2: { sacrificeCardIds: ['p1'] } }).ok).toBe(true)
      game.put(1, 'Llanowar Elves', 'elf3')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(declare(game, 'elf3').ok).toBe(false)
    })
    it('Reclamation taxes black creatures, not green ones', () => {
      const game = table('Reclamation')
      expect(declare(game, 'elf1').ok).toBe(true)
      expect(declare(game, 'skel1').ok).toBe(false)
      expect(declare(game, 'skel1', { skel1: { sacrificeCardIds: ['p1'] } }).ok).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toContain('p1')
    })
  })

  describe('A12A Canoptek Wraith', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Canoptek Wraith', 'wraith')
      game.put(1, 'Forest', 'my-forest'); game.put(1, 'Island', 'my-island')
      for (const id of ['lib-f1', 'lib-f2', 'lib-f3']) game.seats[0].mainDeck.push(game.put(1, 'Forest', id, 'mainDeck') && game.seats[0].mainDeck.pop())
      game.put(2, 'Grizzly Bears', 'blocker')
      return game
    }
    it('can\'t be blocked; on combat damage, pay {3} and sacrifice it: two basic lands named as the chosen land enter tapped', () => {
      const game = setup()
      game.attack('wraith')
      expect(game.state.attackers.map((a: any) => a.cardId)).toEqual(['wraith'])
      game.dealCombatDamage()
      setMana(game, 1, { colorless: 3 })
      game.drain(['pay', ['my-forest'], 'lib-f1', 'lib-f2'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.zone(1, 'graveyardCards')).toContain('wraith')
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      const forests = game.seats[0].battlefieldCards.filter((card: any) => card.id.startsWith('lib-f'))
      expect(forests.length).toBe(2)
      expect(forests.every((card: any) => card.rotation === 90)).toBe(true)
    })
    it('declining keeps the Wraith and searches nothing', () => {
      const game = setup()
      game.attack('wraith')
      game.dealCombatDamage()
      game.drain(['decline'])
      expect(game.find('wraith')).toBeTruthy()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.id.startsWith('lib-f')).length).toBe(0)
    })
  })

  describe('A12A Sanctifier en-Vec', () => {
    it('enters: exiles every black or red card from all graveyards (not a green one)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Drudge Skeletons', 'g-black', 'graveyardCards')
      game.put(1, 'Hill Giant', 'g-red', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'g-green', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'g-bolt', 'graveyardCards')
      game.enter('Sanctifier en-Vec', 'sanctifier')
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['g-black', 'g-red']))
      expect(game.zone(2, 'exileCards')).toContain('g-bolt')
      expect(game.zone(1, 'graveyardCards')).toEqual(['g-green'])
    })
    it('a black or red creature that dies and a red spell that resolves are exiled instead; a green creature isn\'t', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sanctifier en-Vec', 'sanctifier')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Lightning Bolt', { targetCardId: 'giant' })
      expect(game.zone(2, 'exileCards')).toContain('giant')
      expect(game.zone(1, 'exileCards')).toContain('Lightning Bolt-spell')
      expect(game.zone(1, 'graveyardCards')).not.toContain('Lightning Bolt-spell')
      game.kill('bears')
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
    })
    it('has protection from black and from red: Terror can\'t target it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sanctifier en-Vec', 'sanctifier')
      expect(game.cast('Terror', { targetCardId: 'sanctifier' }, {}, 2).ok).toBe(false)
    })
  })

  describe('A12G Overmaster', () => {
    const counter = (game: any, stackObjectId: string) => {
      const cast = game.cast('Counterspell', { stackObjectId }, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
    }
    it('{R}: draws a card; a creature spell is still countered, the next instant can\'t be', () => {
      const game = familyTable(cards) as any
      const counters = game.seats[0].manaCounters
      for (const color of Object.keys(counters)) counters[color] = 0
      counters.red = 1
      const hand = game.zone(1, 'handCards').length
      const cast = game.castRaw(1, 'Overmaster', 'overmaster')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      game.cast('Grizzly Bears')
      counter(game, game.state.stack[0].id)
      expect(game.zone(1, 'graveyardCards')).toContain('Grizzly Bears-spell')
      game.cast('Lightning Bolt', { targetSeatId: 2 })
      counter(game, game.state.stack[0].id)
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('only the next one, and only this turn', () => {
      const game = familyTable(cards) as any
      game.run('Overmaster')
      game.state.turnNumber += 2
      game.cast('Lightning Bolt', { targetSeatId: 2 })
      counter(game, game.state.stack[0].id)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('A12G Lost Legacy', () => {
    it('names a nonartifact, nonland card (not an artifact or a land); exiles any number with that name; draws one per card from hand', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'h1', 'handCards'); game.put(2, 'Grizzly Bears', 'h2', 'handCards'); game.put(2, 'Island', 'h3', 'handCards')
      game.put(2, 'Grizzly Bears', 'g1', 'graveyardCards')
      game.seats[1].mainDeck.push(game.put(2, 'Grizzly Bears', 'l1', 'mainDeck') && game.seats[1].mainDeck.pop())
      const counters = game.seats[0].manaCounters
      for (const color of Object.keys(counters)) counters[color] = 0
      Object.assign(counters, { black: 2, colorless: 1 })
      const cast = game.castRaw(1, 'Lost Legacy', 'legacy', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      for (const refused of ['Sol Ring', 'Island']) {
        expect((resolvePendingKeywordChoice(game.seats, game.state, 1, { value: refused }) as any).ok).toBe(false)
      }
      game.drain(['Grizzly Bears', ['h1', 'h2', 'g1', 'l1']])
      expect(game.zone(2, 'exileCards').sort()).toEqual(['g1', 'h1', 'h2', 'l1'])
      expect(game.zone(2, 'handCards').length).toBe(3)
      expect(game.zone(2, 'handCards')).toContain('h3')
    })
    it('may exile fewer (none from hand: no draw); it can target you', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine', 'handCards')
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      const hand = game.zone(1, 'handCards').length
      game.run('Lost Legacy', { targetSeatId: 1 }, {}, ['Grizzly Bears', ['g1']])
      expect(game.zone(1, 'exileCards')).toEqual(['g1'])
      expect(game.zone(1, 'handCards').length).toBe(hand)
    })
  })

  describe('A12G Full Bore', () => {
    it('{R}: +3/+2; a creature cast for its warp cost also gains trample and haste', () => {
      const game = familyTable(cards) as any
      const warped = game.cast('Pinnacle Emissary', {}, { warp: true })
      expect(warped.ok, warped.error).toBe(true)
      game.drain()
      const emissary = game.find('Pinnacle Emissary-spell')
      const counters = game.seats[0].manaCounters
      for (const color of Object.keys(counters)) counters[color] = 0
      counters.red = 1
      const cast = game.castRaw(1, 'Full Bore', 'bore', { targetCardId: emissary.id })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const view = game.view(emissary)
      expect(view.keywords).toEqual(expect.arrayContaining(['Trample', 'Haste']))
    })
    it('a creature cast normally (or one that left and came back) gets only +3/+2; an opponent\'s creature can\'t be targeted', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.cast('Full Bore', { targetCardId: 'theirs' }).ok).toBe(false)
      game.seats[0].handCards = []
      game.run('Full Bore', { targetCardId: 'bears' })
      expect([game.view(game.find('bears')).power, game.view(game.find('bears')).toughness]).toEqual([5, 4])
      expect(game.view(game.find('bears')).keywords).not.toContain('Trample')
      const other = familyTable(cards) as any
      other.cast('Pinnacle Emissary', {}, { warp: true }); other.drain()
      const emissary = other.find('Pinnacle Emissary-spell')
      emissary.battlefieldExits = (emissary.battlefieldExits ?? 0) + 1
      other.run('Full Bore', { targetCardId: emissary.id })
      expect(other.view(emissary).keywords).not.toContain('Trample')
    })
  })

  describe('A12G Magmatic Hellkite', () => {
    it('destroys an opponent\'s nonbasic land; that player finds a basic land that enters tapped with a stun counter', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Azorius Guildgate', 'gate')
      game.put(2, 'Island', 'basic')
      game.put(1, 'Azorius Guildgate', 'my-gate')
      game.enter('Magmatic Hellkite', 'hellkite')
      expect(game.offered()).toContain('gate')
      expect(game.offered()).not.toContain('basic')
      expect(game.offered()).not.toContain('my-gate')
      game.drain(['gate'])
      expect(game.zone(2, 'graveyardCards')).toContain('gate')
      const found = game.seats[1].battlefieldCards.find((card: any) => card.id.startsWith('deck-2'))
      expect(found).toBeTruthy()
      expect(found.rotation).toBe(90)
      expect(getCounterAmount(found, 'stun')).toBe(1)
      expect(game.seats[1].mainDeck.length).toBe(3)
    })
  })

  describe('A12G Quintorius, Loremaster', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Quintorius, Loremaster', 'quint')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      game.step('postcombatMain')
      expect(game.offered()).toContain('bolt')
      expect(game.offered()).not.toContain('gy-bears')
      game.drain(['bolt'])
      expect(game.zone(1, 'exileCards')).toContain('bolt')
      const spirit = game.tokens(1, 'Spirit')[0]
      expect(spirit).toBeTruthy()
      Object.assign(game.state, { step: 'precombatMain', turnNumber: game.state.turnNumber + 2, activeSeatId: 1, prioritySeatId: 1 })
      game.find('quint').rotation = 0
      return { game, spirit }
    }
    const castExiled = (game: any, id: string, targets: any) => {
      const card = game.seats[0].exileCards.find((item: any) => item.id === id)
      game.state.prioritySeatId = 1
      return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
    }
    it('end step: exiles a noncreature, nonland card and makes a 3/2 Spirit; {1}{R}{W}, {T}, sacrifice a Spirit: cast it free this turn, then to the library bottom', () => {
      const { game, spirit } = setup()
      const counters = game.seats[0].manaCounters
      for (const color of Object.keys(counters)) counters[color] = 0
      Object.assign(counters, { red: 1, white: 1, colorless: 1 })
      game.state.prioritySeatId = 1
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'quint', 0, 'bolt', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: [spirit.id] }])
      expect(activated.ok, activated.error).toBe(true)
      expect(game.tokens(1, 'Spirit').length).toBe(0)
      game.drain()
      const cast = castExiled(game, 'bolt', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(counters).every((value: any) => value === 0)).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].mainDeck[0].id).toBe('bolt')
      expect(game.zone(1, 'graveyardCards')).not.toContain('bolt')
    })
    it('countered, the spell also goes to the bottom of the library; without a Spirit to sacrifice it can\'t be activated', () => {
      const { game, spirit } = setup()
      game.mana()
      game.state.prioritySeatId = 1
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'quint', 0, 'bolt', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: [spirit.id] }])
      expect(activated.ok, activated.error).toBe(true)
      game.drain()
      expect(castExiled(game, 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      const counter = game.cast('Counterspell', { stackObjectId: game.state.stack[0].id }, {}, 2)
      expect(counter.ok, counter.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].mainDeck[0].id).toBe('bolt')
      game.find('quint').rotation = 0
      game.state.prioritySeatId = 1
      expect((activateLandAbility(game.seats, game.state, 1, 'quint', 0, 'bolt') as any).ok).toBe(false)
    })
  })

  describe('A12G Delighted Halfling', () => {
    const tapForWhite = (game: any) => {
      const result = game.activate('halfling', { index: 1, color: 'white' })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      const counters = game.seats[0].manaCounters
      for (const color of Object.keys(counters)) counters[color] = 0
    }
    it('{T}: one mana of any color for a legendary spell, which can\'t be countered', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Delighted Halfling', 'halfling')
      tapForWhite(game)
      const cast = game.castRaw(1, 'Isamaru, Hound of Konda', 'isamaru')
      expect(cast.ok, cast.error).toBe(true)
      const counter = game.cast('Counterspell', { stackObjectId: game.state.stack[0].id }, {}, 2)
      expect(counter.ok, counter.error).toBe(true)
      game.drain()
      expect(game.find('isamaru')).toBeTruthy()
    })
    it('the mana can\'t pay for a nonlegendary spell; {T}: Add {C}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Delighted Halfling', 'halfling')
      tapForWhite(game)
      expect(game.castRaw(1, 'Savannah Lions', 'lions').ok).toBe(false)
      const other = familyTable(cards) as any
      other.put(1, 'Delighted Halfling', 'halfling')
      const counters = other.seats[0].manaCounters
      const result = other.activate('halfling', { index: 0 })
      expect(result.ok, result.error).toBe(true)
      other.drain()
      expect(counters.colorless).toBe(21)
    })
  })

  describe('A12G Wheel of Sun and Moon', () => {
    it('({G/W}{G/W}) enchants a player: their cards that would go to their graveyard go to the bottom of their library instead', () => {
      const game = familyTable(cards) as any
      const counters = game.seats[0].manaCounters
      for (const color of Object.keys(counters)) counters[color] = 0
      Object.assign(counters, { green: 1, white: 1 })
      const cast = game.castRaw(1, 'Wheel of Sun and Moon', 'wheel', { targetSeatId: 2 }, { hybridManaPayments: ['green', 'white'] })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(counters).every((value: any) => value === 0)).toBe(true)
      game.drain()
      expect(game.find('wheel').attachedToSeatId).toBe(2)
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.put(1, 'Grizzly Bears', 'my-bears')
      game.kill('their-bears')
      game.kill('my-bears')
      expect(game.seats[1].mainDeck[0].id).toBe('their-bears')
      expect(game.zone(2, 'graveyardCards')).toEqual([])
      expect(game.zone(1, 'graveyardCards')).toContain('my-bears')
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.drain()
      expect(game.seats[1].mainDeck[0].id).toBe('Lightning Bolt-spell')
    })
  })

  function rawActivate(game: any, cardId: string, targetCardId: string) {
    game.state.prioritySeatId = 1
    return activateLandAbility(game.seats, game.state, 1, cardId, 0, targetCardId) as any
  }
})

describe("a14a-cost-variants", () => {
  const castSpell = __imp_1_castSpell
  // A14A: tap-a-red-creature power pump, the green and red Defilers, the reveal-a-Dragon optional cost and its cast-time fact, and
  // Titan's Presence's revealed colorless creature.
  const NAMES = ['Impelled Giant', 'Defiler of Vigor', 'Defiler of Instinct', "Silumgar's Scorn", 'Foul-Tongue Invocation', 'Draconic Roar',
    "Dragonlord's Prerogative", "Titan's Presence", 'Shivan Dragon', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Goblin Piker', 'Raging Goblin',
    'Llanowar Elves', 'Serra Angel', 'Orator of Ojutai', 'Scaleguard Sentinels', 'Sacellum Godspeaker', 'Open the Omenpaths', 'Glorious Anthem', 'Island', 'Phyrexian Walker', 'Su-Chi', 'Counterspell', 'Giant Growth', 'Craw Wurm', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
  const reveal = (cardId: string) => ({ costs: { optional: ['revealDragon'], payments: [{ cardIds: [cardId] }] } })
  // The request of a client, as the table server handles it (server/client-cast.mjs).
  const request = (g: any, seatId: number, payload: any): any => {
    const seat = g.seats[seatId - 1]; g.state.prioritySeatId = seatId
    const card = findCastCard(g.seats, g.state, seat, payload.sourceZone ?? 'hand', payload.cardId)
    return castSpell(g.seats, g.state, seatId, payload.cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: payload.sourceZone ?? 'hand' } as any)
  }

  describe('A14A Impelled Giant', () => {
    it('taps another untapped red creature: +X/+0 where X is that creature\'s power as it was tapped (pumped counts)', () => {
      const game = table()
      game.put(1, 'Impelled Giant', 'giant'); game.put(1, 'Hill Giant', 'red'); game.put(1, 'Goblin Piker', 'piker')
      game.state.continuousEffects.push({ id: 'pump', kind: 'modify', cardIds: ['red'], power: 2, toughness: 0, duration: 'untilEndOfTurn' })
      const pumped = game.view(game.find('red')).power
      game.act('giant', { costPayments: [{ cardIds: ['red'] }] })
      expect(game.find('red').rotation).toBe(90)
      expect(game.view(game.find('giant')).power).toBe(3 + pumped)
      game.act('giant', { costPayments: [{ cardIds: ['piker'] }] })
      expect(game.view(game.find('giant')).power).toBe(3 + pumped + 2)
    })
    it('not a nonred creature, not a tapped one, not itself', () => {
      const game = table()
      game.put(1, 'Impelled Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'red').rotation = 90
      expect(game.activate('giant', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      expect(game.activate('giant', { costPayments: [{ cardIds: ['red'] }] }).ok).toBe(false)
      expect(game.activate('giant', { costPayments: [{ cardIds: ['giant'] }] }).ok).toBe(false)
      expect(game.find('giant').rotation ?? 0).toBe(0)
    })
  })

  describe('A14A Defiler of Vigor and Defiler of Instinct', () => {
    it('Vigor: Craw Wurm {4}{G}{G} for {4}{G} and 2 life; a +1/+1 counter on each creature you control, the cast one not yet', () => {
      const game = table()
      game.put(1, 'Defiler of Vigor', 'defiler'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      pool(game, { colorless: 4, green: 1 })
      const result = game.castRaw(1, 'Craw Wurm', 'wurm', {}, { costs: { lifeCosts: ['defiler'] } })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
      game.trigger(result.events ?? []); game.drain()
      expect(getCounterAmount(game.find('defiler'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('theirs'), '+1/+1')).toBe(0)
      expect(getCounterAmount(game.find('wurm'), '+1/+1')).toBe(0)
      // A nonpermanent green spell (Giant Growth) doesn't trigger it; nor does a nongreen permanent spell.
      pool(game, { green: 1, red: 1 })
      const growth = game.castRaw(1, 'Giant Growth', 'growth', { targetCardId: 'bears' }, {})
      expect(growth.ok, growth.error).toBe(true)
      game.trigger(growth.events ?? []); game.drain()
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
      const piker = game.castRaw(1, 'Goblin Piker', 'piker', {}, {})
      game.trigger(piker.events ?? []); game.drain()
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
    })
    it('Instinct: Hill Giant {3}{R} for {3} and 2 life; 1 damage to any target on the cast; two Defilers: two triggers', () => {
      const game = table()
      game.put(1, 'Defiler of Instinct', 'defiler'); game.put(2, 'Llanowar Elves', 'elf')
      pool(game, { colorless: 3 })
      const result = game.castRaw(1, 'Hill Giant', 'giant', {}, { costs: { lifeCosts: ['defiler'] } })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
      game.trigger(result.events ?? [])
      expect(game.stacked('defiler')).toBe(1)
      game.drain(['elf'])
      expect(game.find('elf')).toBeUndefined()
      const two = table()
      two.put(1, 'Defiler of Instinct', 'd1'); two.put(1, 'Defiler of Instinct', 'd2')
      pool(two, { colorless: 3 })
      const once = two.castRaw(1, 'Goblin Piker', 'piker', {}, { costs: { lifeCosts: ['d1'] } })
      expect(once.ok, once.error).toBe(true)
      two.trigger(once.events ?? [])
      expect(two.stacked('d1') + two.stacked('d2')).toBe(2)
    })
    it('the life payment arrives through the client cast request', () => {
      const game = table()
      game.put(1, 'Defiler of Vigor', 'defiler'); game.put(1, 'Craw Wurm', 'wurm', 'handCards')
      pool(game, { colorless: 4, green: 1 })
      const cast = request(game, 1, { cardId: 'wurm', costs: { lifeCosts: ['defiler'] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
    })
  })

  describe('A14A reveal a Dragon card from your hand', () => {
    it('Silumgar\'s Scorn: without a Dragon, counter unless its controller pays {1}', () => {
      const game = table()
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      const cast = game.cast('Silumgar\'s Scorn', { stackObjectId: game.state.stack.at(-1).id })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.choice().decision).toMatchObject({ type: 'payCost', chooserSeatId: 2, mana: { generic: 1 } })
      game.drain(['pay'])
      expect(game.seats[0].lifeTotal).toBe(17)
    })
    it('Silumgar\'s Scorn: a revealed Dragon card counters outright (through the client request); a non-Dragon can\'t be revealed', () => {
      const game = table()
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards'); game.put(1, 'Hill Giant', 'nondragon', 'handCards')
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.put(1, 'Silumgar\'s Scorn', 'scorn', 'handCards')
      const stackObjectId = game.state.stack.at(-1).id
      expect(request(game, 1, { cardId: 'scorn', stackObjectId, ...reveal('nondragon') }).ok).toBe(false)
      const cast = request(game, 1, { cardId: 'scorn', stackObjectId, ...reveal('dragon') })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'handCards')).toContain('dragon')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.zone(2, 'graveyardCards')).toContain('Lightning Bolt-spell')
    })
    it('Silumgar\'s Scorn: a Dragon controlled as it was cast counters outright, even if the Dragon is gone on resolution', () => {
      const game = table()
      game.put(1, 'Shivan Dragon', 'dragon')
      game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      const cast = game.cast('Silumgar\'s Scorn', { stackObjectId: game.state.stack.at(-1).id })
      expect(cast.ok, cast.error).toBe(true)
      game.kill('dragon')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      // An opponent's Dragon is not yours.
      const theirs = table()
      theirs.put(2, 'Shivan Dragon', 'dragon')
      theirs.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      theirs.cast('Silumgar\'s Scorn', { stackObjectId: theirs.state.stack.at(-1).id })
      theirs.resolve()
      expect(theirs.choice().decision).toMatchObject({ type: 'payCost', chooserSeatId: 2 })
    })
    it('Foul-Tongue Invocation: the target player sacrifices a creature of their choice; 4 life only with a Dragon', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'hill'); game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      game.run('Foul-Tongue Invocation', { targetSeatId: 2 }, reveal('dragon'), ['hill'])
      expect(game.find('hill')).toBeUndefined()
      expect(game.find('bears')).toBeTruthy()
      expect(game.seats[0].lifeTotal).toBe(24)
      const plain = table()
      plain.put(2, 'Grizzly Bears', 'bears')
      plain.run('Foul-Tongue Invocation', { targetSeatId: 2 })
      expect(plain.find('bears')).toBeUndefined()
      expect(plain.seats[0].lifeTotal).toBe(20)
    })
    it('Draconic Roar: 3 damage to the creature; with a controlled Dragon also 3 to its controller (read before it died)', () => {
      const game = table()
      game.put(1, 'Shivan Dragon', 'dragon'); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Draconic Roar', { targetCardId: 'bears' })
      expect(game.find('bears')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(17)
      const plain = table()
      plain.put(2, 'Grizzly Bears', 'bears')
      plain.run('Draconic Roar', { targetCardId: 'bears' })
      expect(plain.find('bears')).toBeUndefined()
      expect(plain.seats[1].lifeTotal).toBe(20)
    })
    it('Dragonlord\'s Prerogative: draws four; can\'t be countered only with a Dragon', () => {
      const game = table()
      for (let index = 0; index < 4; index += 1) game.put(1, 'Island', `extra-${index}`, 'mainDeck')
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      const cast = game.cast('Dragonlord\'s Prerogative', {}, reveal('dragon'))
      expect(cast.ok, cast.error).toBe(true)
      const spellId = game.state.stack.at(-1).id
      const counter = game.cast('Counterspell', { stackObjectId: spellId }, {}, 2)
      expect(counter.ok, counter.error).toBe(true)
      const hand = game.seats[0].handCards.length
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 4)
      const plain = table()
      plain.cast('Dragonlord\'s Prerogative', {})
      plain.cast('Counterspell', { stackObjectId: plain.state.stack.at(-1).id }, {}, 2)
      const before = plain.seats[0].handCards.length
      plain.drain()
      expect(plain.seats[0].handCards.length).toBe(before)
      expect(plain.zone(1, 'graveyardCards')).toContain('Dragonlord\'s Prerogative-spell')
    })
  })

  describe('A14A reveal a Dragon: permanent spells', () => {
    it('Orator of Ojutai: draws on entering only when a Dragon was revealed (client request) or controlled as it was cast', () => {
      const game = table()
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards'); game.put(1, 'Orator of Ojutai', 'orator', 'handCards')
      const hand = game.seats[0].handCards.length
      const cast = request(game, 1, { cardId: 'orator', ...reveal('dragon') })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('orator')).toBeTruthy()
      expect(game.seats[0].handCards.length).toBe(hand - 1 + 1)
      const controlled = table()
      controlled.put(1, 'Shivan Dragon', 'dragon')
      const before = controlled.seats[0].handCards.length
      controlled.run('Orator of Ojutai')
      expect(controlled.seats[0].handCards.length).toBe(before + 1)
      const plain = table()
      plain.put(1, 'Grizzly Bears', 'bears', 'handCards')
      const none = plain.seats[0].handCards.length
      plain.run('Orator of Ojutai')
      expect(plain.seats[0].handCards.length).toBe(none)
    })
    it('Orator of Ojutai: put onto the battlefield without a cast it draws nothing; the fact leaves with it', () => {
      const game = table()
      game.put(1, 'Shivan Dragon', 'dragon')
      const hand = game.seats[0].handCards.length
      game.enter('Orator of Ojutai', 'orator')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand)
      // The fact belongs to the permanent the spell became, not to a later object (400.7).
      const left = table()
      left.put(1, 'Shivan Dragon', 'dragon')
      left.run('Orator of Ojutai')
      const orator = left.find('Orator of Ojutai-spell')
      expect(evaluateCondition({ seats: left.seats, turnState: left.state, bindings: {}, subject: null, stackObject: { sourceCardId: orator.id } }, { fact: 'castCheckMet' })).toBe(true)
      left.kill('Orator of Ojutai-spell')
      const card = left.seats[0].graveyardCards.find((entry: any) => entry.id === 'Orator of Ojutai-spell')
      left.put(1, 'Island', 'spare')
      left.seats[0].battlefieldCards.push(left.seats[0].graveyardCards.splice(left.seats[0].graveyardCards.indexOf(card), 1)[0])
      expect(evaluateCondition({ seats: left.seats, turnState: left.state, bindings: {}, subject: null, stackObject: { sourceCardId: orator.id } }, { fact: 'castCheckMet' })).toBe(false)
    })
    it('Scaleguard Sentinels: a +1/+1 counter with a revealed or controlled Dragon; none without, nor when it enters uncast', () => {
      const game = table()
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      game.run('Scaleguard Sentinels', {}, reveal('dragon'))
      expect(getCounterAmount(game.find('Scaleguard Sentinels-spell'), '+1/+1')).toBe(1)
      const controlled = table()
      controlled.put(1, 'Shivan Dragon', 'dragon')
      controlled.run('Scaleguard Sentinels')
      expect(getCounterAmount(controlled.find('Scaleguard Sentinels-spell'), '+1/+1')).toBe(1)
      const plain = table()
      plain.run('Scaleguard Sentinels')
      expect(getCounterAmount(plain.find('Scaleguard Sentinels-spell'), '+1/+1')).toBe(0)
    })
  })

  describe('A14A Open the Omenpaths', () => {
    it('mode 1: two mana of one color and two of another (the first not offered again), only for creature or enchantment spells', () => {
      const game = table()
      pool(game, { colorless: 2, red: 1 })
      const cast = game.castRaw(1, 'Open the Omenpaths', 'omen', {}, { modeIndexes: [0] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.offered()).toEqual(['white', 'blue', 'black', 'red', 'green'])
      game.answer(1, { value: 'green' })
      expect(game.offered()).toEqual(['white', 'blue', 'black', 'red'])
      game.answer(1, { value: 'white' })
      game.drain()
      expect(game.castRaw(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }, {}).ok).toBe(false)
      const anthem = game.castRaw(1, 'Glorious Anthem', 'anthem', {}, {})
      expect(anthem.ok, anthem.error).toBe(true)
      game.drain()
      const elves = game.castRaw(1, 'Llanowar Elves', 'elves', {}, {})
      expect(elves.ok, elves.error).toBe(true)
      game.drain()
      expect(game.castRaw(1, 'Grizzly Bears', 'bears2', {}, {}).ok).toBe(false)
    })
    it('mode 2: creatures you control get +1/+0 until end of turn (not the opponent\'s, not one entering later)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.run('Open the Omenpaths', {}, { modeIndexes: [1] })
      expect([game.view(game.find('bears')).power, game.view(game.find('bears')).toughness]).toEqual([3, 2])
      expect(game.view(game.find('giant')).power).toBe(3)
      game.put(1, 'Goblin Piker', 'later')
      expect(game.view(game.find('later')).power).toBe(2)
    })
  })

  describe('A14A Sacellum Godspeaker', () => {
    it('{T}: reveal any number of creature cards with power 5 or greater: {G} for each (two revealed: two)', () => {
      const game = table()
      game.put(1, 'Sacellum Godspeaker', 'speaker'); game.put(1, 'Craw Wurm', 'wurm', 'handCards'); game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      expect(game.activate('speaker', { costPayments: [{ cardIds: ['wurm', 'bears'] }] }).ok).toBe(false)
      const result = game.activate('speaker', { costPayments: [{ cardIds: ['wurm', 'dragon'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters.green).toBe(22)
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['wurm', 'dragon', 'bears']))
      expect(game.find('speaker').rotation).toBe(90)
      const none = table()
      none.put(1, 'Sacellum Godspeaker', 'speaker')
      const zero = none.activate('speaker', { costPayments: [{ cardIds: [] }] })
      expect(zero.ok, zero.error).toBe(true)
      expect(none.seats[0].manaCounters.green).toBe(20)
    })
  })

  describe('A14A Titan\'s Presence', () => {
    it('reveals a colorless creature card; exiles the target if its power is at most the revealed card\'s power', () => {
      const game = table()
      game.put(1, 'Su-Chi', 'suchi', 'handCards'); game.put(2, 'Hill Giant', 'hill'); game.put(2, 'Serra Angel', 'angel')
      game.run('Titan\'s Presence', { targetCardId: 'hill' }, { costs: { payments: [{ cardIds: ['suchi'] }] } })
      expect(game.zone(2, 'exileCards')).toContain('hill')
      expect(game.zone(1, 'handCards')).toContain('suchi')
      const big = table()
      big.put(1, 'Phyrexian Walker', 'walker', 'handCards'); big.put(2, 'Grizzly Bears', 'bears')
      big.run('Titan\'s Presence', { targetCardId: 'bears' }, { costs: { payments: [{ cardIds: ['walker'] }] } })
      expect(big.find('bears')).toBeTruthy()
    })
    it('the reveal is required, and only of a colorless creature card', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'colored', 'handCards'); game.put(1, 'Ornithopter', 'thopter', 'handCards'); game.put(2, 'Hill Giant', 'hill')
      expect(game.cast('Titan\'s Presence', { targetCardId: 'hill' }, {}).ok).toBe(false)
      expect(game.castRaw(1, 'Titan\'s Presence', 'p2', { targetCardId: 'hill' }, { costs: { payments: [{ cardIds: ['colored'] }] } }).ok).toBe(false)
      const ok = game.castRaw(1, 'Titan\'s Presence', 'p3', { targetCardId: 'hill' }, { costs: { payments: [{ cardIds: ['thopter'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      game.drain()
      expect(game.find('hill')).toBeTruthy()
    })
  })
})

describe("a14c-copies-and-tokens", () => {
  // A14C: token and copy follow-ups.
  const NAMES = ['Mocking Doppelganger', 'The Master, Formed Anew', 'Arna Kennerüd, Skycaptain', 'Lightning Bolt', 'Sauron, the Necromancer', 'The Flood of Mars', 'Forest', 'Zygon Infiltrator', 'Stangg, Echo Warrior', 'Holy Strength', 'Short Sword', 'Dual Nature', 'Superior Spider-Man', 'Serra Angel', 'Moritte of the Frost', 'Glorious Anthem', 'Hill Giant', 'Academy Manufactor', 'Strike It Rich', 'Thraben Inspector', 'Raise the Alarm', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const count = (game: any, seatId: number, name: string) => game.tokens(seatId, name).length

  describe('A14C Academy Manufactor', () => {
    it('a Treasure becomes a Clue, a Food and a Treasure; a Clue (investigate) too; other tokens are unchanged', () => {
      const game = table()
      game.put(1, 'Academy Manufactor', 'factory')
      game.run('Strike It Rich')
      expect([count(game, 1, 'Clue'), count(game, 1, 'Food'), count(game, 1, 'Treasure')]).toEqual([1, 1, 1])
      game.enter('Thraben Inspector', 'inspector'); game.drain()
      expect([count(game, 1, 'Clue'), count(game, 1, 'Food'), count(game, 1, 'Treasure')]).toEqual([2, 2, 2])
      game.run('Raise the Alarm')
      expect(count(game, 1, 'Soldier')).toBe(2)
      expect([count(game, 1, 'Clue'), count(game, 1, 'Food'), count(game, 1, 'Treasure')]).toEqual([2, 2, 2])
    })
    it('two Manufactors: three of each; an opponent\'s Treasure is not replaced', () => {
      const game = table()
      game.put(1, 'Academy Manufactor', 'f1'); game.put(1, 'Academy Manufactor', 'f2')
      game.run('Strike It Rich')
      expect([count(game, 1, 'Clue'), count(game, 1, 'Food'), count(game, 1, 'Treasure')]).toEqual([3, 3, 3])
      const theirs = table()
      theirs.put(2, 'Academy Manufactor', 'factory')
      theirs.run('Strike It Rich')
      expect([count(theirs, 1, 'Clue'), count(theirs, 1, 'Food'), count(theirs, 1, 'Treasure')]).toEqual([0, 0, 1])
    })
  })

  describe('A14C Moritte of the Frost', () => {
    it('a copy of your creature: legendary and snow too, two more +1/+1 counters, changeling', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast('Moritte of the Frost')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve()
      expect(game.offered()).toEqual(['bears'])
      game.drain(['bears'])
      const moritte = game.find('Moritte of the Frost-spell')
      const view = game.view(moritte)
      expect(moritte.name).toBe('Grizzly Bears')
      expect(view.type_line ?? moritte.type_line).toMatch(/^Legendary Snow Creature/)
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.keywords).toContain('Changeling')
      expect(game.find('bears')).toBeTruthy()
    })
    it('a copy of a noncreature permanent: legendary and snow, no counters, no changeling', () => {
      const game = table()
      game.put(1, 'Glorious Anthem', 'anthem')
      const cast = game.cast('Moritte of the Frost')
      game.trigger(cast.events ?? []); game.resolve()
      game.drain(['anthem'])
      const moritte = game.find('Moritte of the Frost-spell')
      expect(moritte.name).toBe('Glorious Anthem')
      const view = game.view(moritte)
      expect(view.type_line ?? moritte.type_line).toMatch(/^Legendary Snow Enchantment/)
      expect(moritte.plusOneCounters ?? 0).toBe(0)
      expect(view.keywords ?? []).not.toContain('Changeling')
    })
  })

  describe('A14C Superior Spider-Man', () => {
    it('copies a creature card in any graveyard, named Superior Spider-Man, a 4/4 Spider Human Hero too; when you do, that card is exiled', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel', 'graveyardCards')
      const cast = game.cast('Superior Spider-Man')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve()
      expect(game.offered()).toEqual(['angel', 'decline'])
      const answered = game.answer(1, { value: 'angel' })
      game.trigger(answered.events ?? [])
      expect(game.state.stack.length).toBe(1)
      game.drain()
      const spider = game.find('Superior Spider-Man-spell')
      const view = game.view(spider)
      expect(spider.name).toBe('Superior Spider-Man')
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.keywords).toContain('Flying')
      expect(view.type_line ?? spider.type_line).toMatch(/Angel Spider Human Hero/)
      expect(game.zone(2, 'exileCards')).toContain('angel')
      expect(game.zone(2, 'graveyardCards')).not.toContain('angel')
    })
    it('declined: itself, and nothing is exiled', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      const cast = game.cast('Superior Spider-Man')
      game.trigger(cast.events ?? []); game.resolve()
      game.drain(['decline'])
      const spider = game.find('Superior Spider-Man-spell')
      expect(game.view(spider).keywords ?? []).not.toContain('Flying')
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
  })

  describe('A14C Dual Nature', () => {
    it('a nontoken creature entering gives its controller a token copy (not for tokens); a nontoken one leaving exiles the tokens of its name', () => {
      const game = table()
      game.put(1, 'Dual Nature', 'dual')
      game.enter('Grizzly Bears', 'bears', 2); game.drain()
      expect(count(game, 2, 'Grizzly Bears')).toBe(1)
      expect(count(game, 1, 'Grizzly Bears')).toBe(0)
      game.enter('Hill Giant', 'giant', 1); game.drain()
      expect(count(game, 1, 'Hill Giant')).toBe(1)
      game.kill('bears'); game.drain()
      expect(count(game, 2, 'Grizzly Bears')).toBe(0)
      expect(count(game, 1, 'Hill Giant')).toBe(1)
    })
    it('leaving, it exiles the tokens created with it (two), not other tokens', () => {
      const game = table()
      game.put(1, 'Dual Nature', 'dual')
      game.enter('Grizzly Bears', 'bears', 2); game.drain()
      game.enter('Hill Giant', 'giant', 1); game.drain()
      game.run('Raise the Alarm')
      expect(count(game, 1, 'Soldier')).toBe(2)
      const left: any = exilePermanentForRules(game.seats, game.state, 'dual')
      game.trigger([left.event]); game.drain()
      expect(count(game, 2, 'Grizzly Bears') + count(game, 1, 'Hill Giant')).toBe(0)
      expect(count(game, 1, 'Soldier')).toBe(2)
      expect(game.find('bears')).toBeTruthy()
    })
  })

  describe('A14C Stangg, Echo Warrior', () => {
    it('attacks: Stangg Twin enters tapped and attacking with token copies of the attached Aura and Equipment; all are sacrificed at the next end step', () => {
      const game = table()
      game.put(1, 'Stangg, Echo Warrior', 'stangg'); game.find('stangg').enteredTurnNumber = 0
      game.put(1, 'Holy Strength', 'aura').attachedToCardId = 'stangg'
      game.put(1, 'Short Sword', 'sword')
      game.mana()
      const equipped: any = activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'stangg')
      expect(equipped.ok, equipped.error).toBe(true)
      game.drain()
      game.attack('stangg'); game.drain()
      const [twin] = game.tokens(1, 'Stangg Twin')
      expect(twin).toBeTruthy()
      expect(twin.rotation).toBe(90)
      expect(game.state.attackers.map((entry: any) => entry.cardId)).toContain(twin.id)
      const auraCopy = game.tokens(1, 'Holy Strength')[0]
      const swordCopy = game.tokens(1, 'Short Sword')[0]
      expect(auraCopy?.attachedToCardId).toBe(twin.id)
      expect(swordCopy?.attachedToCardId).toBe(twin.id)
      expect(game.find('aura').attachedToCardId).toBe('stangg')
      const view = game.view(twin)
      expect([view.power, view.toughness]).toEqual([3 + 1 + 1, 4 + 2 + 1])
      game.step('postcombatMain', 1); game.drain()
      expect(game.tokens(1, 'Stangg Twin').length + game.tokens(1, 'Holy Strength').length + game.tokens(1, 'Short Sword').length).toBe(0)
      expect(game.find('stangg')).toBeTruthy()
    })
  })

  describe('A14C Zygon Infiltrator', () => {
    it('taps another creature with a stun counter and becomes a copy of it for as long as it remains tapped', () => {
      const game = table()
      game.put(1, 'Zygon Infiltrator', 'zygon'); game.put(2, 'Serra Angel', 'angel')
      game.act('zygon', { targetCardId: 'angel' })
      expect(game.find('angel').rotation).toBe(90)
      expect(game.find('angel').stunCounters).toBe(1)
      performStateBasedActions(game.seats, game.state)
      expect(game.find('zygon').name).toBe('Serra Angel')
      expect(game.view(game.find('zygon'))).toMatchObject({ power: 4, toughness: 4 })
      // It untaps: the copy effect ends.
      game.find('angel').rotation = 0
      performStateBasedActions(game.seats, game.state)
      expect(game.find('zygon').name).toBe('Zygon Infiltrator')
      expect(game.view(game.find('zygon'))).toMatchObject({ power: 3, toughness: 2 })
    })
    it('the copy ends when the creature leaves; only as a sorcery; not itself', () => {
      const game = table()
      game.put(1, 'Zygon Infiltrator', 'zygon'); game.put(2, 'Serra Angel', 'angel')
      expect(game.activate('zygon', { targetCardId: 'zygon' }).ok).toBe(false)
      game.state.step = 'declareBlockers'
      expect(game.activate('zygon', { targetCardId: 'angel' }).ok).toBe(false)
      game.state.step = 'precombatMain'
      game.act('zygon', { targetCardId: 'angel' })
      performStateBasedActions(game.seats, game.state)
      expect(game.find('zygon').name).toBe('Serra Angel')
      game.kill('angel')
      performStateBasedActions(game.seats, game.state)
      expect(game.find('zygon').name).toBe('Zygon Infiltrator')
    })
  })

  describe('A14C The Flood of Mars', () => {
    it('attacks: a flood counter on another creature, which becomes a copy of it for good (not the pump of the original)', () => {
      const game = table()
      game.put(1, 'The Flood of Mars', 'flood'); game.find('flood').enteredTurnNumber = 0
      game.put(2, 'Hill Giant', 'giant')
      game.attack('flood'); game.drain(['giant'])
      const giant = game.find('giant')
      expect(giant.floodCounters).toBe(1)
      expect(giant.name).toBe('The Flood of Mars')
      expect(game.view(giant)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(giant).keywords).toContain('Islandwalk')
      game.endTurn()
      expect(game.find('giant').name).toBe('The Flood of Mars')
    })
    it('a land becomes an Island in addition to its other types, for good; not itself', () => {
      const game = table()
      game.put(1, 'The Flood of Mars', 'flood'); game.find('flood').enteredTurnNumber = 0
      game.put(2, 'Forest', 'forest')
      game.attack('flood')
      expect(game.offered()).not.toContain('flood')
      game.drain(['forest'])
      const view = game.view(game.find('forest'))
      expect(view.type_line ?? view.typeLine).toMatch(/Forest/)
      expect(view.type_line ?? view.typeLine).toMatch(/Island/)
      expect(game.find('forest').name).toBe('Forest')
      game.endTurn()
      expect(game.view(game.find('forest')).type_line ?? game.view(game.find('forest')).typeLine).toMatch(/Island/)
    })
  })

  describe('A14C Sauron, the Necromancer', () => {
    const attacked = (ringBearer: boolean) => {
      const game = table()
      game.put(1, 'Sauron, the Necromancer', 'sauron'); game.find('sauron').enteredTurnNumber = 0
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      if (ringBearer) Object.assign(game.state, { ringBearerCardIdsBySeatId: { 1: 'sauron' }, ringLevelsBySeatId: { 1: 1 } })
      game.attack('sauron')
      expect(game.offered()).not.toContain('theirs')
      game.drain(['angel'])
      return game
    }
    it('attacks: exiles a creature card from your graveyard; a tapped and attacking 3/3 black Wraith copy with menace; exiled at the next end step', () => {
      const game = attacked(false)
      expect(game.zone(1, 'exileCards')).toContain('angel')
      const [wraith] = game.tokens(1, 'Serra Angel')
      expect(wraith.rotation).toBe(90)
      expect(game.state.attackers.map((entry: any) => entry.cardId)).toContain(wraith.id)
      const view = game.view(wraith)
      expect([view.power, view.toughness]).toEqual([3, 3])
      expect(view.colors).toEqual(['B'])
      expect(view.keywords).toEqual(expect.arrayContaining(['Menace', 'Flying']))
      expect(view.type_line ?? wraith.type_line).toMatch(/Wraith/)
      expect(view.type_line ?? wraith.type_line).not.toMatch(/Angel/)
      game.step('postcombatMain', 1); game.drain()
      expect(game.tokens(1, 'Serra Angel').length).toBe(0)
    })
    it('the token stays when Sauron is your Ring-bearer at the next end step', () => {
      const game = attacked(true)
      game.step('postcombatMain', 1); game.drain()
      expect(game.tokens(1, 'Serra Angel').length).toBe(1)
    })
  })

  describe('A14C Arna Kennerüd, Skycaptain', () => {
    it('a modified creature attacks: each kind of counter doubled (2 +1/+1 and 1 flood: 4 and 2); token copies of its nontoken attachments attached to it', () => {
      const game = table()
      game.put(1, 'Arna Kennerüd, Skycaptain', 'arna')
      const bears = game.put(1, 'Grizzly Bears', 'bears'); bears.enteredTurnNumber = 0
      bears.plusOneCounters = 2; bears.floodCounters = 1
      game.put(1, 'Holy Strength', 'aura').attachedToCardId = 'bears'
      game.put(1, 'Hill Giant', 'plain'); game.find('plain').enteredTurnNumber = 0
      game.attack('bears', 'plain'); game.drain()
      expect(game.find('bears').plusOneCounters).toBe(4)
      expect(game.find('bears').floodCounters).toBe(2)
      const copies = game.tokens(1, 'Holy Strength')
      expect(copies.length).toBe(1)
      expect(copies[0].attachedToCardId).toBe('bears')
      expect(game.find('plain').plusOneCounters ?? 0).toBe(0)
      expect(game.tokens(1, 'Holy Strength').length).toBe(1)
    })
    it('ward: a spell of an opponent targeting it is countered unless they discard a card', () => {
      const game = table()
      game.put(1, 'Arna Kennerüd, Skycaptain', 'arna')
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'arna' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? [])
      expect(game.stacked('arna')).toBe(1)
    })
  })

  describe('A14C The Master, Formed Anew', () => {
    it('cast: may exile a creature you control with a takeover counter; enters as a copy of a creature card in exile with one', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'plain', 'exileCards')
      const cast = game.cast('The Master, Formed Anew')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['yes', 'angel'])
      expect(game.zone(1, 'exileCards')).toContain('angel')
      expect(game.seats[0].exileCards.find((card: any) => card.id === 'angel').counters?.takeover).toBe(1)
      const master = game.find('The Master, Formed Anew-spell')
      expect(master.name).toBe('Serra Angel')
      expect(game.view(master)).toMatchObject({ power: 4, toughness: 4 })
    })
    it('declined: no exile; a card in exile without a takeover counter is not offered', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'plain', 'exileCards')
      const cast = game.cast('The Master, Formed Anew')
      game.trigger(cast.events ?? [])
      game.drain(['no'])
      expect(game.find('angel')).toBeTruthy()
      const master = game.find('The Master, Formed Anew-spell')
      expect(master?.name ?? 'gone').not.toBe('Hill Giant')
    })
  })

  describe('A14C Mocking Doppelganger', () => {
    it('a copy of an opponent\'s creature; the other creatures with its name are goaded by you (not itself, not other names)', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Hill Giant', 'giant2'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'mine')
      const cast = game.cast('Mocking Doppelganger')
      game.trigger(cast.events ?? []); game.resolve()
      expect(game.offered()).not.toContain('mine')
      game.drain(['giant'])
      const doppel = game.find('Mocking Doppelganger-spell')
      expect(doppel.name).toBe('Hill Giant')
      const goaders = (id: string) => getExtendedGoadingSeatIds(game.find(id), game.seats, game.state)
      expect(goaders('giant')).toEqual([1]); expect(goaders('giant2')).toEqual([1]); expect(goaders('mine')).toEqual([1])
      expect(goaders('bears')).toEqual([]); expect(goaders('Mocking Doppelganger-spell')).toEqual([])
      game.kill('Mocking Doppelganger-spell')
      expect(goaders('giant')).toEqual([])
    })
  })
})

describe("a2c-attack-entries", () => {
  // A2C (round 34): attack triggers that put a creature card onto the battlefield tapped and attacking (A2B's `enterAttacking`).
  const NAMES = ['Yore-Tiller Nephilim', 'Preeminent Captain', 'Kinscaer Sentry', 'Shadowfax, Lord of Horses', 'Paladin Elizabeth Taggerdy', 'Jet, Rebel Leader', 'Winota, Joiner of Forces', 'Kaalia of the Vast',
    'Grim Reaper, Lethal Legionnaire', 'Alesha, Who Smiles at Death', 'Thunderkin Awakener', 'Arthur, Marigold Knight', 'Ilharg, the Raze-Boar', 'Fireflux Squad', 'Nick Fury, Spymaster', 'Grizzly Bears', 'Hill Giant', 'Shivan Dragon', 'Serra Angel', 'Elite Vanguard', 'Spark Elemental', 'Island', 'Savannah Lions']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const attackOf = (game: any, id: string) => game.state.attackers.find((attack: any) => attack.cardId === id)
  const lib = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
  const entered = (game: any, id: string) => {
    expect(game.zone(1, 'battlefieldCards')).toContain(id)
    expect(game.find(id).rotation).toBe(90)
    expect(attackOf(game, id)?.defenderSeatId).toBe(2)
  }
  const stays = (game: any, id: string, zone: 'handCards' | 'graveyardCards' | 'mainDeck') => {
    expect(game.zone(1, 'battlefieldCards')).not.toContain(id)
    expect(game.zone(1, zone)).toContain(id)
  }
  const resolveOne = (game: any) => { game.resolve(); return game }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)

  describe('A2C graveyard returns', () => {
    it('Yore-Tiller Nephilim returns a creature card from your graveyard tapped and attacking', () => {
      const game = table()
      game.put(1, 'Yore-Tiller Nephilim', 'nephilim'); ready(game, 'nephilim')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards'); game.put(1, 'Island', 'land', 'graveyardCards')
      game.attack('nephilim')
      expect(offered(game)).toEqual(['giant'])
      game.drain(['giant'])
      entered(game, 'giant')
    })
    it('Alesha pays {W/B}{W/B} for a creature card with power 2 or less; nothing without the payment', () => {
      const game = table()
      game.put(1, 'Alesha, Who Smiles at Death', 'alesha'); ready(game, 'alesha')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.attack('alesha')
      expect(offered(game)).toEqual(['bears'])
      game.mana()
      game.drain(['bears', 'pay'])
      entered(game, 'bears')
      const declined = table()
      declined.put(1, 'Alesha, Who Smiles at Death', 'alesha'); ready(declined, 'alesha'); declined.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      declined.attack('alesha'); declined.mana(); declined.drain(['bears', 'decline'])
      stays(declined, 'bears', 'graveyardCards')
    })
    it('Grim Reaper pays {3}{B} as it attacks, then returns a creature card with a finality counter', () => {
      const game = table()
      game.put(1, 'Grim Reaper, Lethal Legionnaire', 'reaper'); ready(game, 'reaper'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.attack('reaper'); game.mana()
      game.drain(['pay', 'giant'])
      entered(game, 'giant')
      expect(JSON.stringify(game.find('giant'))).toMatch(/finality/)
    })
    it("Grim Reaper's payment declined returns nothing", () => {
      const game = table()
      game.put(1, 'Grim Reaper, Lethal Legionnaire', 'reaper'); ready(game, 'reaper'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.attack('reaper'); game.drain(['decline'])
      stays(game, 'giant', 'graveyardCards')
    })
    it('Thunderkin Awakener returns an Elemental with lesser toughness tapped and attacking and sacrifices it at the next end step', () => {
      const game = table()
      game.put(1, 'Thunderkin Awakener', 'awakener'); ready(game, 'awakener')
      game.put(1, 'Spark Elemental', 'spark', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.attack('awakener')
      expect(offered(game)).toEqual(['spark'])
      game.drain(['spark'])
      entered(game, 'spark')
      expect(game.find('spark').sacrificeAtNextEndStepTurnNumber).toBeGreaterThan(0)
    })
  })

  describe('A2C hand puts', () => {
    it('Preeminent Captain puts a Soldier card from your hand tapped and attacking, and no other creature card', () => {
      const game = table()
      game.put(1, 'Preeminent Captain', 'captain'); ready(game, 'captain')
      game.put(1, 'Elite Vanguard', 'vanguard', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.attack('captain'); resolveOne(game)
      expect(offered(game)).toContain('vanguard')
      expect(offered(game)).not.toContain('bears')
      game.drain(['vanguard'])
      entered(game, 'vanguard')
      stays(game, 'bears', 'handCards')
    })
    it('Kinscaer Sentry limits the mana value to the number of attacking creatures you control', () => {
      const game = table()
      game.put(1, 'Kinscaer Sentry', 'sentry'); ready(game, 'sentry')
      game.put(1, 'Elite Vanguard', 'vanguard', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.attack('sentry'); resolveOne(game)
      expect(offered(game)).toContain('vanguard')
      expect(offered(game)).not.toContain('bears')
      const two = table()
      two.put(1, 'Kinscaer Sentry', 'sentry'); two.put(1, 'Hill Giant', 'g'); ready(two, 'sentry'); ready(two, 'g')
      two.put(1, 'Grizzly Bears', 'bears', 'handCards'); two.put(1, 'Hill Giant', 'g2', 'handCards')
      two.attack('sentry', 'g'); resolveOne(two)
      expect(offered(two)).toContain('bears')
      expect(offered(two)).not.toContain('g2')
      two.drain(['bears'])
      entered(two, 'bears')
    })
    it('Shadowfax gives Horses haste and puts a creature card with lesser power attacking', () => {
      const game = table()
      game.put(1, 'Shadowfax, Lord of Horses', 'fax'); ready(game, 'fax')
      const power = game.view(game.find('fax')).power
      game.put(1, 'Hill Giant', 'giant', 'handCards'); game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      game.attack('fax'); resolveOne(game)
      expect(power).toBe(4)
      expect(offered(game)).toContain('giant')
      expect(offered(game)).not.toContain('dragon')
      game.drain(['giant'])
      entered(game, 'giant')
    })
    it('Paladin Elizabeth Taggerdy needs two other attackers, draws, then puts a creature card with mana value up to its power', () => {
      const game = table()
      game.put(1, 'Paladin Elizabeth Taggerdy', 'paladin'); game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2')
      for (const id of ['paladin', 'b1', 'b2']) ready(game, id)
      game.seats[0].mainDeck = [lib('Island', 'drawn')]
      game.put(1, 'Hill Giant', 'giant', 'handCards'); game.put(1, 'Grizzly Bears', 'cub', 'handCards')
      expect(game.view(game.find('paladin')).power).toBe(3)
      game.attack('paladin', 'b1', 'b2'); resolveOne(game)
      expect(game.zone(1, 'handCards')).toContain('drawn')
      expect(offered(game)).toContain('cub')
      expect(offered(game)).not.toContain('giant')
      game.drain(['cub'])
      entered(game, 'cub')
      const two = table()
      two.put(1, 'Paladin Elizabeth Taggerdy', 'paladin'); two.put(1, 'Grizzly Bears', 'b1'); ready(two, 'paladin'); ready(two, 'b1')
      two.put(1, 'Hill Giant', 'giant', 'handCards')
      two.attack('paladin', 'b1')
      expect(two.state.stack.length).toBe(0)
    })
    it('Kaalia puts an Angel, Demon or Dragon card from your hand tapped and attacking that opponent', () => {
      const game = table()
      game.put(1, 'Kaalia of the Vast', 'kaalia'); ready(game, 'kaalia')
      game.put(1, 'Serra Angel', 'angel', 'handCards'); game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.attack('kaalia'); resolveOne(game)
      expect(offered(game)).toContain('angel')
      expect(offered(game)).not.toContain('giant')
      game.drain(['angel'])
      entered(game, 'angel')
    })
  })

  describe('A2C looks at the top of the library', () => {
    const stack = (game: any, ...entries: [string, string][]) => { game.seats[0].mainDeck = entries.map(([name, id]) => lib(name, id)) }
    it('Jet puts a creature card with mana value 3 or less from the top five attacking; the rest go to the bottom', () => {
      const game = table()
      // top first: Island, Shivan Dragon (MV6), Grizzly Bears (MV2), Island, Island, then deeper cards
      stack(game, ['Island', 'deep'], ['Island', 'i5'], ['Island', 'i4'], ['Grizzly Bears', 'bears'], ['Shivan Dragon', 'dragon'], ['Island', 'i1'])
      game.put(1, 'Jet, Rebel Leader', 'jet'); ready(game, 'jet')
      game.attack('jet'); resolveOne(game)
      expect(offered(game)).toContain('bears')
      expect(offered(game)).not.toContain('dragon')
      game.drain(['bears'])
      entered(game, 'bears')
      expect(game.seats[0].mainDeck.at(-1).id).toBe('deep')
      expect(game.seats[0].mainDeck).toHaveLength(5)
    })
    it('Winota triggers for a non-Human attacker only and puts a Human from the top six attacking with indestructible', () => {
      const game = table()
      stack(game, ['Island', 'i3'], ['Elite Vanguard', 'vanguard'], ['Island', 'i1'])
      game.put(1, 'Winota, Joiner of Forces', 'winota'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'winota'); ready(game, 'bears')
      game.attack('bears'); resolveOne(game)
      expect(offered(game)).toEqual(['vanguard'])
      game.drain(['vanguard'])
      entered(game, 'vanguard')
      expect(game.view(game.find('vanguard')).keywords).toContain('Indestructible')
      const human = table()
      human.put(1, 'Winota, Joiner of Forces', 'winota'); ready(human, 'winota')
      stack(human, ['Elite Vanguard', 'vanguard'])
      human.attack('winota')
      expect(human.state.stack.length).toBe(0)
    })
    it('Arthur needs another attacker, puts a creature card from the top six attacking and returns it to hand at end of combat', () => {
      const game = table()
      stack(game, ['Island', 'i1'], ['Hill Giant', 'giant'], ['Island', 'i2'])
      game.put(1, 'Arthur, Marigold Knight', 'arthur'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'arthur'); ready(game, 'bears')
      game.attack('arthur', 'bears'); resolveOne(game)
      game.drain(['giant'])
      entered(game, 'giant')
      game.runTo('endOfCombat'); game.drain()
      stays(game, 'giant', 'handCards')
      const alone = table()
      stack(alone, ['Hill Giant', 'giant'])
      alone.put(1, 'Arthur, Marigold Knight', 'arthur'); ready(alone, 'arthur')
      alone.attack('arthur')
      expect(alone.state.stack.length).toBe(0)
    })
  })

  describe('A2C Ilharg, Fireflux Squad, Nick Fury', () => {
    it('Ilharg puts a creature card from your hand attacking and returns it to your hand at the next end step', () => {
      const game = table()
      game.put(1, 'Ilharg, the Raze-Boar', 'ilharg'); ready(game, 'ilharg'); game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      game.attack('ilharg'); resolveOne(game)
      game.drain(['dragon'])
      entered(game, 'dragon')
      expect(game.find('dragon').returnToOwnerAtNextEndStep).toBe(true)
    })
    it('Ilharg may go third from the top of its owner\'s library when it dies', () => {
      const game = table()
      game.put(1, 'Ilharg, the Raze-Boar', 'ilharg')
      game.kill('ilharg'); game.drain(['yes'])
      expect(game.seats[0].mainDeck.at(-3)?.id).toBe('ilharg')
      expect(game.zone(1, 'graveyardCards')).not.toContain('ilharg')
      const declined = table()
      declined.put(1, 'Ilharg, the Raze-Boar', 'ilharg'); declined.kill('ilharg'); declined.drain(['no'])
      expect(declined.zone(1, 'graveyardCards')).toContain('ilharg')
    })
    it('Fireflux Squad exiles another attacking creature you control, then reveals until a creature card and puts it attacking', () => {
      const game = table()
      game.seats[0].mainDeck = [lib('Island', 'i-bottom'), lib('Serra Angel', 'angel'), lib('Island', 'i1')]
      game.put(1, 'Fireflux Squad', 'squad'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'squad'); ready(game, 'bears')
      game.attack('squad', 'bears')
      expect(offered(game)).toEqual(['bears'])
      game.drain(['bears', 'yes'])
      expect(game.zone(1, 'exileCards')).toContain('bears')
      entered(game, 'angel')
      expect(game.seats[0].mainDeck.map((card: any) => card.id).sort()).toEqual(['i-bottom', 'i1'])
    })
    it('Fireflux Squad: nothing is revealed when you decline the exile', () => {
      const game = table()
      game.seats[0].mainDeck = [lib('Serra Angel', 'angel')]
      game.put(1, 'Fireflux Squad', 'squad'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'squad'); ready(game, 'bears')
      game.attack('squad', 'bears'); game.drain(['bears', 'no'])
      expect(game.find('bears')).toBeTruthy()
      expect(game.zone(1, 'mainDeck')).toContain('angel')
    })
    it('Nick Fury draws when a creature attacks alone, then puts a creature card with mana value 3 or less tapped and attacking with indestructible', () => {
      const game = table()
      game.put(1, 'Nick Fury, Spymaster', 'fury'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears')
      game.seats[0].mainDeck = [lib('Island', 'drawn')]
      game.put(1, 'Elite Vanguard', 'vanguard', 'handCards'); game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      game.attack('bears'); resolveOne(game)
      expect(game.zone(1, 'handCards')).toContain('drawn')
      expect(offered(game)).toContain('vanguard')
      expect(offered(game)).not.toContain('dragon')
      game.drain(['vanguard'])
      entered(game, 'vanguard')
      expect(game.view(game.find('vanguard')).keywords).toContain('Indestructible')
    })
    it('Nick Fury does nothing when two creatures attack', () => {
      const game = table()
      game.put(1, 'Nick Fury, Spymaster', 'fury'); game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2'); ready(game, 'b1'); ready(game, 'b2')
      game.attack('b1', 'b2')
      expect(game.state.stack.length).toBe(0)
    })
  })
})

describe("a2f-classes", () => {
  // A2F (round 34): Class enchantments (a level counter, the sorcery-speed level-up ability only at the previous level, abilities and "becomes level N" triggers gated by the level).
  const NAMES = ['Wizard Class', 'Ranger Class', "Leader's Talent", "Stormchaser's Talent", "Hunter's Talent", "Gossip's Talent", "Builder's Talent", "Caretaker's Talent", 'Cleric Class', "Angel's Mercy", 'Raise the Alarm', 'Sol Ring', 'Serra Angel', 'Grizzly Bears', 'Hill Giant', 'Island', 'Lightning Bolt', 'Divination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const levelOf = (game: any, id: string) => getClassLevel(game.find(id))
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  // `index`: the Class's activated abilities in order, level 2 is 0, level 3 is 1.
  const levelUp = (game: any, id: string, index = 0) => {
    game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1; game.state.stack = []
    game.mana()
    return game.activate(id, { index })
  }
  const enter = (game: any, name: string, id: string) => { const result = game.run(name); expect(result.ok, result.error).toBe(true); return result }

  describe('A2F Class levels', () => {
    it('a Class enters at level 1; the level-up abilities go one level at a time, as a sorcery', () => {
      const game = table()
      enter(game, 'Wizard Class', 'Wizard Class-spell')
      const id = 'Wizard Class-spell'
      expect(levelOf(game, id)).toBe(1)
      // level 3 isn't there yet
      expect(levelUp(game, id, 1).ok).toBe(false)
      const two = levelUp(game, id, 0); expect(two.ok, two.error).toBe(true)
      game.drain(); expect(levelOf(game, id)).toBe(2)
      // level 2 can't be gained again
      expect(levelUp(game, id, 0).ok).toBe(false)
      const three = levelUp(game, id, 1); expect(three.ok, three.error).toBe(true)
      game.drain(); expect(levelOf(game, id)).toBe(3)
      // not at instant speed
      const slow = table(); enter(slow, 'Wizard Class', 'Wizard Class-spell')
      slow.state.step = 'declareAttackers'
      slow.mana()
      expect((slow.activate('Wizard Class-spell', { index: 0 }) as any).ok).toBe(false)
    })
    it('Wizard Class: draws two cards when it becomes level 2, and not before', () => {
      const game = table(); enter(game, 'Wizard Class', 'Wizard Class-spell')
      const id = 'Wizard Class-spell'
      const hand = game.seats[0].handCards.length
      const result = levelUp(game, id, 0); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 2)
    })
    it('Wizard Class: level 3 puts a +1/+1 counter on a creature as you draw a card, only from level 3', () => {
      const game = table(); enter(game, 'Wizard Class', 'Wizard Class-spell'); game.put(1, 'Grizzly Bears', 'bears')
      const id = 'Wizard Class-spell'
      const drawn = (n = 1) => { game.seats[0].handCards.push(game.seats[0].mainDeck.pop()); game.trigger([{ type: 'card-drawn', seatId: 1, count: n }]); game.drain(game.state.pendingKeywordChoice || game.state.stack.length ? ['bears'] : []) }
      drawn()
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
      setClassLevel(game.find(id), 3)
      drawn()
      expect(game.find('bears').plusOneCounters ?? 0).toBe(1)
    })
  })

  const refresh = (game: any) => refreshBattlefieldRuleEffects(game.seats, game.state)
  const CLASS = (name: string) => `${name}-spell`
  describe('A2F Ranger Class', () => {
    it('creates a 2/2 Wolf as it enters', () => {
      const game = table(); enter(game, 'Ranger Class', CLASS('Ranger Class'))
      const wolf = game.tokens(1, 'Wolf')
      expect(wolf).toHaveLength(1)
      expect([game.view(wolf[0]).power, game.view(wolf[0]).toughness]).toEqual([2, 2])
    })
    it('level 2: a +1/+1 counter on an attacking creature whenever you attack; nothing at level 1', () => {
      const level1 = table(); enter(level1, 'Ranger Class', CLASS('Ranger Class')); level1.put(1, 'Grizzly Bears', 'bears'); ready(level1, 'bears')
      level1.attack('bears'); level1.drain()
      expect(level1.find('bears').plusOneCounters ?? 0).toBe(0)
      const game = table(); enter(game, 'Ranger Class', CLASS('Ranger Class')); setClassLevel(game.find(CLASS('Ranger Class')), 2)
      game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears')
      game.attack('bears'); game.drain(['bears'])
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('level 3: you may look at the top card and cast creature spells from the top of your library; not before', () => {
      const game = table(); enter(game, 'Ranger Class', CLASS('Ranger Class'))
      const statics = () => { refresh(game); return getPlayerStatics(game.seats, game.state, 1) as any }
      expect(statics().lookAtTopOfLibrary).toBe(false)
      setClassLevel(game.find(CLASS('Ranger Class')), 2)
      expect(statics().lookAtTopOfLibrary).toBe(false)
      setClassLevel(game.find(CLASS('Ranger Class')), 3)
      expect(statics().lookAtTopOfLibrary).toBe(true)
      expect(statics().topOfLibraryPlayFilters.length).toBe(1)
    })
  })

  describe("A2F Leader's Talent", () => {
    it('level 1: a +1/+1 counter on target attacking creature whenever you attack', () => {
      const game = table(); enter(game, "Leader's Talent", CLASS("Leader's Talent")); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears')
      game.attack('bears'); game.drain(['bears'])
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('level 2: you gain 2 life when a creature you control with a counter leaves the battlefield, not one without', () => {
      const game = table(); enter(game, "Leader's Talent", CLASS("Leader's Talent")); setClassLevel(game.find(CLASS("Leader's Talent")), 2)
      game.put(1, 'Grizzly Bears', 'plain'); game.put(1, 'Hill Giant', 'big'); game.find('big').plusOneCounters = 1
      const life = game.seats[0].lifeTotal
      game.kill('plain'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life)
      game.kill('big'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life + 2)
    })
    it('level 3: casting a spell puts a +1/+1 counter on each creature you control', () => {
      const game = table(); enter(game, "Leader's Talent", CLASS("Leader's Talent")); setClassLevel(game.find(CLASS("Leader's Talent")), 3)
      game.put(1, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'theirs')
      game.run('Divination')
      expect(game.find('a').plusOneCounters).toBe(1)
      expect(game.find('theirs').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe("A2F Stormchaser's Talent", () => {
    it('creates a 1/1 Otter with prowess; level 2 returns an instant or sorcery card from your graveyard; level 3 makes an Otter for each instant or sorcery you cast', () => {
      const game = table(); enter(game, "Stormchaser's Talent", CLASS("Stormchaser's Talent"))
      const otter = game.tokens(1, 'Otter')
      expect(otter).toHaveLength(1)
      expect(game.view(otter[0]).keywords).toContain('Prowess')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'cub', 'graveyardCards')
      const result = levelUp(game, CLASS("Stormchaser's Talent"), 0); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.id ?? option.value ?? option.cardId)).toEqual(['bolt'])
      game.drain(['bolt'])
      expect(game.zone(1, 'handCards')).toContain('bolt')
      expect(game.zone(1, 'graveyardCards')).toContain('cub')
      setClassLevel(game.find(CLASS("Stormchaser's Talent")), 3)
      game.run('Divination')
      expect(game.tokens(1, 'Otter')).toHaveLength(2)
    })
  })

  describe("A2F Hunter's Talent", () => {
    it('as it enters, your creature deals damage equal to its power to a creature you do not control', () => {
      const game = table(); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
      const result = game.run("Hunter's Talent", {}, {}, ['mine', 'theirs'])
      expect(result.ok, result.error).toBe(true)
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      expect(game.zone(1, 'graveyardCards')).not.toContain('mine')
    })
    it('level 2: +1/+0 and trample for an attacking creature whenever you attack', () => {
      const game = table(); game.put(1, 'Hill Giant', 'g'); game.put(2, 'Grizzly Bears', 'b'); game.run("Hunter's Talent", {}, {}, ['g', 'b'])
      setClassLevel(game.find(CLASS("Hunter's Talent")), 2)
      ready(game, 'g'); game.attack('g'); game.drain(['g'])
      expect(game.view(game.find('g')).power).toBe(4)
      expect(game.view(game.find('g')).keywords).toContain('Trample')
    })
    it('level 3: draws at your end step only if you control a creature with power 4 or greater', () => {
      const game = table(); game.put(1, 'Hill Giant', 'g'); game.put(2, 'Grizzly Bears', 'b'); game.run("Hunter's Talent", {}, {}, ['g', 'b'])
      setClassLevel(game.find(CLASS("Hunter's Talent")), 3)
      const hand = game.seats[0].handCards.length
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand)
      game.put(1, 'Serra Angel', 'angel')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      setClassLevel(game.find(CLASS("Hunter's Talent")), 2)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })

  describe("A2F Builder's Talent", () => {
    it('creates a 0/4 Wall with defender; level 2: a counter when a noncreature nonland permanent enters, not for a creature or a land', () => {
      const game = table(); enter(game, "Builder's Talent", CLASS("Builder's Talent"))
      const wall = game.tokens(1, 'Wall')
      expect(wall).toHaveLength(1)
      expect([game.view(wall[0]).power, game.view(wall[0]).toughness]).toEqual([0, 4])
      expect(game.view(wall[0]).keywords).toContain('Defender')
      game.put(1, 'Grizzly Bears', 'bears')
      setClassLevel(game.find(CLASS("Builder's Talent")), 2)
      game.enter('Grizzly Bears', 'cub'); game.drain()
      game.enter('Island', 'land'); game.drain()
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
      game.run('Sol Ring', {}, {}, ['bears'])
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('level 3: returns a noncreature, nonland permanent card from your graveyard when it becomes level 3', () => {
      const game = table(); enter(game, "Builder's Talent", CLASS("Builder's Talent")); setClassLevel(game.find(CLASS("Builder's Talent")), 2)
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'cub', 'graveyardCards'); game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(1, 'Island', 'isle', 'graveyardCards')
      const result = levelUp(game, CLASS("Builder's Talent"), 1); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.id ?? option.value ?? option.cardId)).toEqual(['ring'])
      game.drain(['ring'])
      expect(game.zone(1, 'battlefieldCards')).toContain('ring')
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['cub', 'bolt', 'isle']))
    })
  })

  describe("A2F Caretaker's Talent", () => {
    it('draws a card when tokens enter, once each turn; level 2 copies a token; level 3 gives creature tokens +2/+2', () => {
      const game = table(); enter(game, "Caretaker's Talent", CLASS("Caretaker's Talent"))
      const hand = game.seats[0].handCards.length
      game.run('Raise the Alarm')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      game.run('Raise the Alarm')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.tokens(1, 'Soldier')).toHaveLength(4)
      game.state.turnNumber += 1
      setClassLevel(game.find(CLASS("Caretaker's Talent")), 1)
      const soldier = game.tokens(1, 'Soldier')[0]
      const result = levelUp(game, CLASS("Caretaker's Talent"), 0); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      game.drain([[soldier.id].flat()[0]])
      expect(game.tokens(1, 'Soldier')).toHaveLength(5)
      setClassLevel(game.find(CLASS("Caretaker's Talent")), 3)
      expect(game.view(game.tokens(1, 'Soldier')[0]).power).toBe(3)
    })
  })

  describe('A2F Cleric Class', () => {
    it('level 1: you gain one more life; level 2: a +1/+1 counter on a creature when you gain life; level 3: returns a creature card and gains its toughness (plus one)', () => {
      const game = table(); enter(game, 'Cleric Class', CLASS('Cleric Class')); game.put(1, 'Grizzly Bears', 'bears')
      const life = game.seats[0].lifeTotal
      game.run("Angel's Mercy")
      expect(game.seats[0].lifeTotal).toBe(life + 8)
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
      setClassLevel(game.find(CLASS('Cleric Class')), 2)
      game.run("Angel's Mercy", {}, {}, ['bears'])
      expect(game.seats[0].lifeTotal).toBe(life + 16)
      expect(game.find('bears').plusOneCounters).toBe(1)
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      const result = levelUp(game, CLASS('Cleric Class'), 1); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      game.drain(['giant', 'bears'])
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game.seats[0].lifeTotal).toBe(life + 16 + 4)
    })
  })

  describe("A2F Gossip's Talent", () => {
    const id = CLASS("Gossip's Talent")
    it('level 1 surveils 1 when a creature you control enters', () => {
      const game = table(); enter(game, "Gossip's Talent", id)
      game.enter('Grizzly Bears', 'bears'); game.resolve()
      expect(game.seats[0].pendingInspection ?? game.state.pendingInspectionSeatId).toBeTruthy()
      expect(game.seats[0].pendingInspectionCount ?? 1).toBe(1)
    })
    it('level 2: a target attacking creature with power 3 or less can\'t be blocked this turn', () => {
      const game = table(); enter(game, "Gossip's Talent", id); setClassLevel(game.find(id), 2)
      game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Serra Angel', 'angel'); ready(game, 'giant'); ready(game, 'angel')
      game.attack('giant', 'angel')
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id ?? option.value ?? option.cardId)).toEqual(['giant'])
      game.drain(['giant'])
      expect(game.view(game.find('giant')).keywords).toContain("Can't be blocked")
      expect(game.view(game.find('angel')).keywords ?? []).not.toContain("Can't be blocked")
    })
    it('level 3: may exile a creature that dealt combat damage to a player and return it under its owner\'s control', () => {
      const game = table(); enter(game, "Gossip's Talent", id); setClassLevel(game.find(id), 3)
      game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears')
      game.attack('bears'); game.drain(['bears']); game.dealCombatDamage(); game.drain(['yes'])
      expect(game.find('bears')).toBeTruthy()
      expect(game.find('bears').rotation ?? 0).not.toBe(90)
      const declined = table(); enter(declined, "Gossip's Talent", id); setClassLevel(declined.find(id), 3)
      declined.put(1, 'Grizzly Bears', 'bears'); ready(declined, 'bears')
      declined.attack('bears'); declined.drain(['bears']); declined.dealCombatDamage(); declined.drain(['no'])
      expect(declined.find('bears').rotation).toBe(90)
    })
  })
})
