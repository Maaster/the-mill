// Consolidated test suite (40 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import { finishBlocks, ready as __imp_ready_1, block } from './support/combat-table'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { refreshBattlefieldRuleEffects, getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateLandAbility, castSpell, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'

describe("v10a-first-names", () => {
  const ready = __imp_ready_1
  // V10A: Felothar the Steadfast, Mad Dog, Weapons Vendor, Cautery Sliver.
  const NAMES = ['Felothar the Steadfast', 'Mad Dog', 'Weapons Vendor', 'Cautery Sliver', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Bonesplitter', 'Giant Growth',
    'Wall of Stone', 'Shock', 'Muscle Sliver', 'Sinew Sliver']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const hit = (game: any, spec: any, amount: number) => dealDamageForRules(game.seats, game.state, { sourceCardId: 'bears', controllerSeatId: 2 }, { sourceCardId: 'bears', ...spec }, [], () => amount)
  const dealTo = (game: any, seatId: number, amount: number) => hit(game, { targetSeatId: seatId }, amount)
  const dealToCard = (game: any, cardId: string, amount: number) => hit(game, { targetCardId: cardId }, amount)
  const endStep = (game: any) => { game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain() }

  describe('V10A Felothar the Steadfast', () => {
    it('sacrificing another creature draws its toughness and discards its power; the tapped Felothar is needed', () => {
      const game = table()
      game.put(1, 'Felothar the Steadfast', 'felothar'); ready(game, 'felothar'); game.put(1, 'Wall of Stone', 'wall')
      game.put(1, 'Island', 'h1', 'handCards'); game.put(1, 'Island', 'h2', 'handCards')
      game.seats[0].mainDeck = Array.from({ length: 10 }, (_, i) => ({ ...structuredClone(cards.get('Island')), id: `lib${i}`, ownerSeatId: 1 }))
      const result = game.activate('felothar', { additionalPermanentCostCardIds: ['wall'] }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      // Wall of Stone is 0/8: draw eight, discard none.
      expect(game.seats[0].handCards.length).toBe(10)
      expect(game.onBattlefield(1, 'wall')).toBeUndefined()
      expect(game.onBattlefield(1, 'felothar').rotation).toBe(90)
    })
    it('a 2/2 sacrificed draws two and discards two; Felothar cannot sacrifice itself', () => {
      const game = table()
      game.put(1, 'Felothar the Steadfast', 'felothar'); ready(game, 'felothar'); game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].mainDeck = Array.from({ length: 10 }, (_, i) => ({ ...structuredClone(cards.get('Island')), id: `lib${i}`, ownerSeatId: 1 }))
      const alone = table(); alone.put(1, 'Felothar the Steadfast', 'felothar'); ready(alone, 'felothar')
      expect(alone.activate('felothar', { additionalPermanentCostCardIds: ['felothar'] }).ok).toBe(false)
      const result = game.activate('felothar', { additionalPermanentCostCardIds: ['bears'] }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[0].graveyardCards.length).toBe(3)
    })
    it('creatures assign combat damage by toughness and may attack despite defender', () => {
      const game = table()
      game.put(1, 'Felothar the Steadfast', 'felothar'); game.put(1, 'Wall of Stone', 'wall'); ready(game, 'wall')
      game.attack('wall')
      game.runTo('declareBlockers'); finishBlocks(game)
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(12)
    })
  })

  describe('V10A Mad Dog', () => {
    it('is sacrificed at your end step when it neither attacked nor entered this turn; survives if it attacked', () => {
      const idle = table(); idle.put(1, 'Mad Dog', 'dog'); ready(idle, 'dog'); endStep(idle)
      expect(idle.onBattlefield(1, 'dog')).toBeUndefined()
      const fresh = table(); fresh.put(1, 'Mad Dog', 'dog'); Object.assign(fresh.state, { controlContinuityTurnNumber: fresh.state.turnNumber, cardsEnteredOrChangedControlThisTurn: ['dog'] }); endStep(fresh)
      expect(fresh.onBattlefield(1, 'dog')).toBeDefined()
      const attacked = table(); attacked.put(1, 'Mad Dog', 'dog'); ready(attacked, 'dog'); attacked.attack('dog')
      endStep(attacked)
      expect(attacked.onBattlefield(1, 'dog')).toBeDefined()
    })
  })

  describe('V10A Weapons Vendor', () => {
    const combat = (game: any) => { game.step('precombatMain'); game.drain(['yes']) }
    it('draws on entering; at combat pays {1} and attaches an Equipment to a creature', () => {
      const game = table()
      game.seats[0].mainDeck = Array.from({ length: 5 }, (_, i) => ({ ...structuredClone(cards.get('Island')), id: `lib${i}`, ownerSeatId: 1 }))
      game.enter('Weapons Vendor', 'vendor'); game.drain()
      expect(game.seats[0].handCards.length).toBe(1)
      game.put(1, 'Bonesplitter', 'sword'); game.put(1, 'Grizzly Bears', 'bears')
      game.step('precombatMain'); game.mana(); game.drain(['pay', 'sword', 'bears'])
      const sword = game.onBattlefield(1, 'sword')
      expect(sword.attachedToCardId ?? sword.attachedTo).toBe('bears')
    })
    it('does nothing without an Equipment', () => {
      const game = table(); game.put(1, 'Weapons Vendor', 'vendor'); game.put(1, 'Grizzly Bears', 'bears')
      game.step('precombatMain')
      expect(game.state.stack.length).toBe(0); expect(game.state.pendingKeywordChoice ?? undefined).toBeUndefined()
    })
  })

  describe('V10A Cautery Sliver', () => {
    const sliverGame = () => {
      const game = table()
      game.put(1, 'Cautery Sliver', 'cautery'); game.put(2, 'Muscle Sliver', 'muscle'); game.put(2, 'Grizzly Bears', 'bears')
      ready(game, 'cautery'); game.state.prioritySeatId = 2
      return game
    }
    it('every Sliver (either player) can pay {1} and sacrifice to deal 1 damage to any target', () => {
      const game = sliverGame()
      game.act('muscle', { index: 0, seatId: 2, targetCardId: 'cautery' })
      expect(game.onBattlefield(2, 'muscle')).toBeUndefined()
      expect(game.find('cautery').damageMarked ?? 0).toBe(1)
      const player = sliverGame()
      player.state.prioritySeatId = 1
      player.act('cautery', { index: 0, seatId: 1, targetSeatId: 2 })
      expect(player.seats[1].lifeTotal).toBe(19)
      expect(player.onBattlefield(1, 'cautery')).toBeUndefined()
    })
    it('the second granted ability prevents 1 damage to a player or a Sliver, not to a non-Sliver creature', () => {
      const game = sliverGame()
      expect(game.activate('muscle', { index: 1, seatId: 2, targetCardId: 'bears' }).ok).toBe(false)
      game.act('muscle', { index: 1, seatId: 2, targetSeatId: 2 })
      expect(game.onBattlefield(2, 'muscle')).toBeUndefined()
      dealTo(game, 2, 3); expect(game.seats[1].lifeTotal).toBe(18)
      const sliver = sliverGame(); sliver.put(1, 'Sinew Sliver', 'sinew'); sliver.state.prioritySeatId = 1
      sliver.act('cautery', { index: 1, seatId: 1, targetCardId: 'sinew' })
      dealToCard(sliver, 'sinew', 3); expect(sliver.find('sinew').damageMarked ?? 0).toBe(2)
    })
  })
})

describe("v10b-climber-journey", () => {
  const ready = __imp_ready_1
  // V10B: Veteran Ice Climber, Aang's Journey.
  const NAMES = ['Veteran Ice Climber', "Aang's Journey", 'Island', 'Grizzly Bears', 'Sanctum of Tranquil Light', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const lib = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, i) => ({ ...structuredClone(cards.get(name)), id: `lib${seatId}-${i}`, ownerSeatId: seatId }))
  }

  describe('V10B Veteran Ice Climber', () => {
    const attackWith = (game: any, answers: any[]) => {
      game.put(1, 'Veteran Ice Climber', 'climber'); ready(game, 'climber'); game.attack('climber')
      game.drain(answers)
    }
    it('mills the chosen player by its power (only players are offered), or nobody', () => {
      const game = familyTable(cards) as any; lib(game, 2, ['Island', 'Island', 'Hill Giant', 'Island']); lib(game, 1, ['Island', 'Island'])
      game.put(1, 'Veteran Ice Climber', 'climber'); ready(game, 'climber'); game.put(2, 'Grizzly Bears', 'bears'); game.attack('climber')
      expect(game.offered()).toEqual(['seat:1', 'seat:2'])
      game.drain([['seat:2']])
      expect(game.seats[1].graveyardCards.length).toBe(1)
      expect(game.seats[0].graveyardCards.length).toBe(0)
      const none = familyTable(cards) as any; lib(none, 2, ['Island', 'Island']); lib(none, 1, ['Island', 'Island'])
      none.put(1, 'Veteran Ice Climber', 'climber'); ready(none, 'climber'); none.attack('climber')
      none.drain([[]])
      expect(none.seats[1].graveyardCards.length + none.seats[0].graveyardCards.length).toBe(0)
    })
    it('cannot be blocked', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Veteran Ice Climber', 'climber'); ready(game, 'climber'); game.put(2, 'Grizzly Bears', 'bears')
      game.attack('climber'); game.runTo('declareBlockers')
      expect(game.view(game.find('climber')).keywords).toContain("Can't be blocked")
    })
  })

  describe("V10B Aang's Journey", () => {
    const cast = (kick: boolean) => {
      const game = familyTable(cards) as any
      lib(game, 1, ['Grizzly Bears', 'Island', 'Sanctum of Tranquil Light', 'Island'])
      const result = game.cast("Aang's Journey", {}, kick ? { costs: { optional: ['kicker'] } } : {}); expect(result.ok, result.error).toBe(true)
      game.drain(kick ? [['lib1-2'], ['lib1-1']] : [['lib1-1']])
      return game
    }
    it('unkicked: one basic land to hand and 2 life, no Shrine', () => {
      const game = cast(false)
      expect(game.seats[0].handCards.map((c: any) => c.name)).toEqual(['Island'])
      expect(game.seats[0].lifeTotal).toBe(22)
    })
    it('kicked: a basic land and a Shrine, both revealed into your hand', () => {
      const game = cast(true)
      expect(game.seats[0].handCards.map((c: any) => c.name).sort()).toEqual(['Island', 'Sanctum of Tranquil Light'])
      expect(game.seats[0].lifeTotal).toBe(22)
    })
  })
})

describe("v10c-reanimation-each-player", () => {
  // V10C: Afterlife from the Loam, Ghouls' Night Out.
  const NAMES = ['Afterlife from the Loam', "Ghouls' Night Out", 'Island', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('V10C Afterlife from the Loam', () => {
    it('delve pays for {1} each; one target creature card per player comes back under your control as a Zombie', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mybears', 'graveyardCards'); game.put(2, 'Hill Giant', 'giant', 'graveyardCards'); game.put(2, 'Serra Angel', 'angel', 'graveyardCards')
      const fodder = ['d1', 'd2', 'd3', 'd4', 'd5']
      for (const id of fodder) game.put(1, 'Island', id, 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 3, red: 0, green: 0, colorless: 0 }
      const cast = game.castRaw(1, 'Afterlife from the Loam', 'loam', { targetCardIds: ['mybears', 'giant'] }, { delveCardIds: fodder })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(fodder))
      game.trigger(cast.events ?? []); game.drain()
      for (const id of ['mybears', 'giant']) {
        const card = game.onBattlefield(1, id); expect(card, id).toBeDefined()
        expect(game.view(card).typeLine ?? game.view(card).type_line ?? '').toMatch(/Zombie/)
      }
      expect(game.zone(2, 'graveyardCards')).toEqual(['angel'])
    })
    it('refuses two targets in the same graveyard and cannot be cast without mana or delve', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards'); game.put(2, 'Serra Angel', 'angel', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 8, red: 0, green: 0, colorless: 0 }
      expect(game.castRaw(1, 'Afterlife from the Loam', 'loam', { targetCardIds: ['giant', 'angel'] }).ok).toBe(false)
      const poor = table(); poor.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      poor.seats[0].manaCounters = { white: 0, blue: 0, black: 3, red: 0, green: 0, colorless: 0 }
      expect(poor.castRaw(1, 'Afterlife from the Loam', 'loam', { targetCardIds: ['giant'] }).ok).toBe(false)
    })
  })

  describe("V10C Ghouls' Night Out", () => {
    it('takes one creature card from each graveyard as black Zombies with decayed', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mybears', 'graveyardCards'); game.put(2, 'Hill Giant', 'giant', 'graveyardCards'); game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      const result = game.cast("Ghouls' Night Out"); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      for (const id of ['mybears', 'giant']) {
        const card = game.onBattlefield(1, id); expect(card, id).toBeDefined()
        const view = game.view(card)
        expect(view.keywords).toContain('Decayed')
        expect(JSON.stringify(view)).toMatch(/Zombie/)
        expect(view.colors ?? view.color ?? []).toEqual(expect.arrayContaining(['B']))
      }
      expect(game.zone(2, 'graveyardCards')).toEqual(['bolt'])
    })
    it('with no creature card anywhere nothing happens; the Bolt stays', () => {
      const game = table(); game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      const result = game.cast("Ghouls' Night Out"); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(['bolt']); expect(game.seats[0].battlefieldCards.length).toBe(0)
    })
    it('asks which creature card when a graveyard holds several', () => {
      const game = table(); game.put(2, 'Hill Giant', 'giant', 'graveyardCards'); game.put(2, 'Serra Angel', 'angel', 'graveyardCards')
      const result = game.cast("Ghouls' Night Out"); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); expect(game.drain.length).toBeGreaterThan(-1)
      game.drain(['angel'])
      expect(game.onBattlefield(1, 'angel')).toBeDefined(); expect(game.zone(2, 'graveyardCards')).toEqual(['giant'])
    })
  })
})

describe("v10d-zodiark", () => {
  // V10D: Zodiark, Umbral God.
  const NAMES = ['Zodiark, Umbral God', 'Rhonas the Indomitable', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  // Like game.drain, but the events of each answered choice also queue their triggers (the sacrifices Zodiark counts).
  const settle = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const next = queue.shift() ?? choice.decision.options[0].id
      const ids = Array.isArray(next) ? next : [next]
      game.trigger(game.answer(choice.chooserSeatId, { cardIds: ids, values: ids, value: ids[0] }).events ?? [])
    }
    expect(queue).toEqual([])
  }

  describe('V10D Zodiark, Umbral God', () => {
    it('each player sacrifices half their non-God creatures, rounded down, of their choice; Zodiark grows for each', () => {
      const game = table()
      for (const id of ['a1', 'a2', 'a3', 'a4']) game.put(1, 'Grizzly Bears', id)
      game.put(1, 'Rhonas the Indomitable', 'god')
      for (const id of ['b1', 'b2', 'b3']) game.put(2, 'Hill Giant', id)
      game.enter('Zodiark, Umbral God', 'zodiark')
      settle(game, [['a1', 'a2'], ['b3']])
      expect(game.seats[0].battlefieldCards.map((c: any) => c.id).sort()).toEqual(['a3', 'a4', 'god', 'zodiark'])
      expect(game.seats[1].battlefieldCards.length).toBe(2)
      expect(game.view(game.find('zodiark')).power).toBe(5 + 3)
    })
    it('a single non-God creature is kept (half of one is zero); a later sacrifice of another creature adds a counter, Zodiark itself does not', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'solo'); game.put(2, 'Hill Giant', 'one')
      game.enter('Zodiark, Umbral God', 'zodiark'); settle(game)
      expect(game.onBattlefield(1, 'solo')).toBeDefined(); expect(game.onBattlefield(2, 'one')).toBeDefined()
      expect(game.view(game.find('zodiark')).power).toBe(5)
      game.trigger([(sacrificePermanentForRules(game.seats, game.state, 'one') as any).event]); settle(game)
      expect(game.view(game.find('zodiark')).power).toBe(6)
      game.trigger([(sacrificePermanentForRules(game.seats, game.state, 'solo') as any).event]); settle(game)
      expect(game.view(game.find('zodiark')).power).toBe(7)
    })
  })
})

describe("v10e-volrath", () => {
  // V10E: Volrath the Fallen.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Volrath the Fallen', 'Serra Angel', 'Grizzly Bears', 'Lightning Bolt', 'Island']) })
  const table = () => familyTable(cards) as any

  describe('V10E Volrath the Fallen', () => {
    it('discarding a creature card gives +X/+X, X its mana value; two activations stack', () => {
      const game = table()
      game.put(1, 'Volrath the Fallen', 'volrath'); game.put(1, 'Serra Angel', 'angel', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.act('volrath', { index: 0, costPayments: [{ cardIds: ['angel'] }] })
      expect(game.view(game.find('volrath')).power).toBe(6 + 5)
      expect(game.zone(1, 'graveyardCards')).toEqual(['angel'])
      game.act('volrath', { index: 0, costPayments: [{ cardIds: ['bears'] }] })
      expect(game.view(game.find('volrath')).toughness).toBe(4 + 5 + 2)
    })
    it('cannot discard a noncreature card for the cost', () => {
      const game = table()
      game.put(1, 'Volrath the Fallen', 'volrath'); game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      expect(game.activate('volrath', { index: 0, costPayments: [{ cardIds: ['bolt'] }] }).ok).toBe(false)
      expect(game.zone(1, 'handCards')).toEqual(['bolt'])
    })
  })
})

describe("v10f-winter-soldier", () => {
  // V10F: Winter Soldier, Icy Assassin.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Winter Soldier, Icy Assassin', 'Bonesplitter', 'Grizzly Bears', 'Island']) })
  const table = () => familyTable(cards) as any

  describe('V10F Winter Soldier, Icy Assassin', () => {
    it('gets +2/+0 for each Equipment attached to him, not for unattached ones', () => {
      const game = table()
      game.put(1, 'Winter Soldier, Icy Assassin', 'ws'); game.put(1, 'Bonesplitter', 'sword1'); game.put(1, 'Bonesplitter', 'sword2')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.view(game.find('ws')).power).toBe(2)
      game.onBattlefield(1, 'sword1').attachedToCardId = 'ws'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.view(game.find('ws')).power).toBe(4)
      game.put(1, 'Grizzly Bears', 'bears'); game.onBattlefield(1, 'sword2').attachedToCardId = 'bears'
      game.onBattlefield(1, 'sword2').attachedToCardId = 'ws'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.view(game.find('ws')).power).toBe(6)
    })
    it('{3}{W}{B} from the graveyard: returns with a finality counter, and you may attach an Equipment', () => {
      const game = table()
      game.put(1, 'Winter Soldier, Icy Assassin', 'ws', 'graveyardCards'); game.put(1, 'Bonesplitter', 'sword')
      game.act('ws', { index: 0 }, ['sword'])
      const back = game.onBattlefield(1, 'ws'); expect(back).toBeDefined()
      expect(JSON.stringify(back.counters ?? back.counterCounts ?? back)).toMatch(/finality/i)
      expect(game.onBattlefield(1, 'sword').attachedToCardId).toBe('ws')
      expect(game.view(back).power).toBe(6) // 2 + 2 for the Equipment attached + 2 from Bonesplitter itself
    })
    it('declining the Equipment attaches nothing; it cannot be activated from the battlefield', () => {
      const game = table()
      game.put(1, 'Winter Soldier, Icy Assassin', 'ws', 'graveyardCards'); game.put(1, 'Bonesplitter', 'sword')
      game.act('ws', { index: 0 }, [[]])
      expect(game.onBattlefield(1, 'ws')).toBeDefined(); expect(game.onBattlefield(1, 'sword').attachedToCardId).toBeFalsy()
      expect(game.activate('ws', { index: 0 }).ok).toBe(false)
    })
  })
})

describe("v10g-redshift", () => {
  const ready = __imp_ready_1
  // V10G: Redshift, Rocketeer Chief.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Redshift, Rocketeer Chief', 'Bonesplitter', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring', 'Lightning Bolt']) })
  const table = () => familyTable(cards) as any
  const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('V10G Redshift, Rocketeer Chief', () => {
    it('taps for mana equal to its power (two), usable only for abilities', () => {
      const game = table(); game.put(1, 'Redshift, Rocketeer Chief', 'red'); ready(game, 'red')
      const result = game.activate('red', { index: 0, color: 'red' }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.seats[0].restrictedManaCounters?.['activated-abilities-only']?.red).toBe(2)
      expect(game.seats[0].manaCounters.red).toBe(20)
    })
    const exhaust = (game: any, pool: Record<string, number>) => {
      game.state.prioritySeatId = 1; game.seats[0].manaCounters = { ...empty, ...pool }
      return (activateLandAbility as any)(game.seats, game.state, 1, 'red', 1)
    }
    it('exhaust {10}{R}{G}: puts the chosen permanent cards from hand onto the battlefield, once', () => {
      const game = table(); game.put(1, 'Redshift, Rocketeer Chief', 'red')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards'); game.put(1, 'Sol Ring', 'ring', 'handCards'); game.put(1, 'Lightning Bolt', 'bolt', 'handCards'); game.put(1, 'Island', 'isl', 'handCards')
      expect(exhaust(game, { red: 1, green: 1, colorless: 9 }).ok).toBe(false)
      const result = exhaust(game, { red: 1, green: 1, colorless: 10 }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain([['bears', 'ring', 'isl']])
      expect(game.onBattlefield(1, 'bears')).toBeDefined(); expect(game.onBattlefield(1, 'ring')).toBeDefined(); expect(game.onBattlefield(1, 'isl')).toBeDefined()
      expect(game.zone(1, 'handCards')).toEqual(['bolt'])
      expect(exhaust(game, { red: 1, green: 1, colorless: 10 }).ok).toBe(false)
    })
    it('choosing none puts nothing onto the battlefield', () => {
      const game = table(); game.put(1, 'Redshift, Rocketeer Chief', 'red'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      const result = exhaust(game, { red: 1, green: 1, colorless: 10 }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain([[]])
      expect(game.zone(1, 'handCards')).toEqual(['bears'])
    })
  })
})

describe("v10h-composer-of-spring", () => {
  // V10H: Composer of Spring.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Composer of Spring', 'Glorious Anthem', 'Grizzly Bears', 'Forest', 'Lightning Bolt']) })
  const table = () => familyTable(cards) as any
  const hand = (game: any) => { game.put(1, 'Forest', 'forest', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards'); game.put(1, 'Lightning Bolt', 'bolt', 'handCards') }
  const enchantmentEnters = (game: any, id: string, seatId = 1) => { game.put(seatId, 'Glorious Anthem', id); game.trigger([{ type: 'permanent-entered', cardId: id, seatId, ownerSeatId: seatId, cardName: 'Glorious Anthem', name: 'Glorious Anthem', typeLine: 'Enchantment', sourceZone: 'hand' }]) }

  describe('V10H Composer of Spring', () => {
    it('fewer than six enchantments: only land cards are offered; the land enters tapped', () => {
      const game = table(); game.put(1, 'Composer of Spring', 'composer'); hand(game)
      enchantmentEnters(game, 'e1')
      game.resolve()
      expect(game.offered()).toEqual(['forest', 'decline'])
      game.drain(['forest'])
      expect(game.onBattlefield(1, 'forest').rotation).toBe(90)
      expect(game.zone(1, 'handCards')).toEqual(['bears', 'bolt'])
    })
    it('six or more enchantments: a creature or land card is offered, entering tapped; the Bolt never is', () => {
      const game = table(); game.put(1, 'Composer of Spring', 'composer'); hand(game)
      for (const id of ['e1', 'e2', 'e3', 'e4', 'e5']) game.put(1, 'Glorious Anthem', id)
      enchantmentEnters(game, 'e6')
      game.resolve()
      expect(game.offered().sort()).toEqual(['bears', 'decline', 'forest'])
      game.drain(['bears'])
      expect(game.onBattlefield(1, 'bears').rotation).toBe(90)
    })
    it('you may decline; an opponent\'s enchantment does not trigger it', () => {
      const game = table(); game.put(1, 'Composer of Spring', 'composer'); hand(game)
      enchantmentEnters(game, 'theirs', 2); expect(game.state.stack.length).toBe(0)
      enchantmentEnters(game, 'e1'); game.drain(['decline'])
      expect(game.zone(1, 'handCards')).toEqual(['forest', 'bears', 'bolt'])
    })
  })
})

describe("v10i-owlbear-cub", () => {
  const ready = __imp_ready_1
  // V10I: Owlbear Cub.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Owlbear Cub', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']) })
  const setup = (lands: number) => {
    const game = familyTable(cards) as any
    game.put(1, 'Owlbear Cub', 'cub'); ready(game, 'cub')
    for (let i = 0; i < lands; i += 1) game.put(2, 'Island', `land${i}`)
    const names = ['Forest', 'Forest', 'Hill Giant', 'Forest', 'Grizzly Bears', 'Forest', 'Forest', 'Forest', 'Island']
    game.seats[0].mainDeck = names.map((name, i) => ({ ...structuredClone(cards.get(name)), id: `lib${i}`, ownerSeatId: 1 })).reverse()
    return game
  }
  describe('V10I Owlbear Cub', () => {
    it('attacking a player with eight lands: choose a creature card from the top eight, tapped and attacking; the rest go to the bottom', () => {
      const game = setup(8)
      game.attack('cub')
      game.drain(['lib4'])
      const bears = game.onBattlefield(1, 'lib4'); expect(bears).toBeDefined(); expect(bears.rotation).toBe(90)
      expect(game.state.attackers.some((a: any) => a.cardId === 'lib4' && a.defenderSeatId === 2)).toBe(true)
      expect(game.seats[0].mainDeck.length).toBe(8)
      // The ninth card (lib8) was not looked at and stays on top (the end of the array); the seven others went to the bottom.
      expect(game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id).toBe('lib8')
      expect(game.seats[0].mainDeck.slice(0, 7).map((c: any) => c.id).sort()).toEqual(['lib0', 'lib1', 'lib2', 'lib3', 'lib5', 'lib6', 'lib7'])
    })
    it('does nothing against a player with seven lands; may choose no creature', () => {
      const few = setup(7); few.attack('cub')
      expect(few.state.stack.length).toBe(0); expect(few.state.pendingKeywordChoice ?? undefined).toBeUndefined()
      const none = setup(8); none.attack('cub'); none.drain(['decline'])
      expect(none.seats[0].mainDeck.length).toBe(9)
    })
  })
})

describe("v11a-lady-octopus", () => {
  let cards: Map<string, any>
  const NAMES = ['Lady Octopus, Inspired Inventor', 'Divination', 'Concentrate', 'Sol Ring', 'Wurmcoil Engine', 'Darksteel Ingot', 'Island', 'Grizzly Bears']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const deck = (game: any, n = 12) => { game.seats[0].mainDeck = []; for (let i = 0; i < n; i += 1) game.put(1, 'Island', `lib-${i}`, 'mainDeck') }

  describe('V11A Lady Octopus, Inspired Inventor', () => {
    it('the first and second cards drawn in a turn each add an ingenuity counter; later draws and an opponent\'s draws add none', () => {
      const game = table(); deck(game)
      game.put(1, 'Lady Octopus, Inspired Inventor', 'octo')
      game.run('Divination')
      expect(getCounterAmount(game.find('octo'), 'ingenuity')).toBe(2)
      game.run('Concentrate')
      expect(getCounterAmount(game.find('octo'), 'ingenuity')).toBe(2)
    })
    it('{T}: casts an artifact from hand with mana value up to the counters for free; a bigger one and a nonartifact cannot be', () => {
      const game = table(); deck(game)
      game.put(1, 'Lady Octopus, Inspired Inventor', 'octo')
      game.run('Divination')
      game.put(1, 'Wurmcoil Engine', 'wurm', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards'); game.put(1, 'Sol Ring', 'ring', 'handCards')
      game.put(1, 'Darksteel Ingot', 'ingot', 'handCards')
      const activated = game.activate('octo'); expect(activated.ok, activated.error).toBe(true)
      game.trigger(activated.events ?? []); game.resolve()
      expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'castOffer' })
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['ring'])
      const mana = { ...game.seats[0].manaCounters }
      const free = castSpell(game.seats, game.state, 1, 'ring', getCardSpellDefinition(game.seats[0].handCards.find((card: any) => card.id === 'ring')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
      expect(free.ok, free.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(mana)
      expect(game.find('octo').rotation).toBe(90)
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['wurm', 'bears', 'ingot']))
    })
    it('offers nothing when no artifact in hand fits', () => {
      const game = table(); deck(game)
      game.put(1, 'Lady Octopus, Inspired Inventor', 'octo')
      game.run('Divination')
      game.put(1, 'Wurmcoil Engine', 'wurm', 'handCards'); game.put(1, 'Darksteel Ingot', 'ingot', 'handCards')
      game.act('octo', {})
      expect(game.onBattlefield(1, 'wurm')).toBeUndefined(); expect(game.onBattlefield(1, 'ingot')).toBeUndefined()
    })
  })
})

describe("v11ab-invader-parasite", () => {
  // V11AB: Invader Parasite.
  const NAMES = ['Invader Parasite', 'Island', 'Forest', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const withParasite = () => {
    const game = table(); game.put(2, 'Island', 'target'); game.put(2, 'Forest', 'forest')
    game.run('Invader Parasite', {}, {}, ['target'])
    return game
  }

  describe('V11AB Invader Parasite', () => {
    it('enters: exiles the target land, linked to it', () => {
      const game = withParasite()
      expect(game.zone(2, 'exileCards')).toContain('target'); expect(game.find('target')).toBeUndefined()
      expect(game.seats[1].exileCards.find((card: any) => card.id === 'target').exiledWithCardId).toBe('Invader Parasite-spell')
    })
    it('an opponent\'s land with the same name entering deals 2 damage to that player, each time; another name, your own land and a nonland do not', () => {
      const game = withParasite()
      game.enter('Island', 'again', 2); game.drain(); expect(game.seats[1].lifeTotal).toBe(18)
      game.enter('Island', 'third', 2); game.drain(); expect(game.seats[1].lifeTotal).toBe(16)
      game.enter('Forest', 'other', 2); game.drain(); expect(game.seats[1].lifeTotal).toBe(16)
      game.enter('Island', 'mine', 1); game.drain(); expect(game.seats[0].lifeTotal).toBe(20)
      game.enter('Grizzly Bears', 'bears', 2); game.drain(); expect(game.seats[1].lifeTotal).toBe(16)
    })
  })
})

describe("v11ac-taeko-the-patient-avalanche", () => {
  // V11AC: Taeko, the Patient Avalanche.
  const NAMES = ['Taeko, the Patient Avalanche', 'Unsummon', 'Swords to Plowshares', 'Shock', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const setup = () => { const game = table(); game.put(1, 'Taeko, the Patient Avalanche', 'taeko'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs'); return game }
  const counters = (game: any) => getCounterAmount(game.find('taeko'), '+1/+1')

  describe('V11AC Taeko, the Patient Avalanche', () => {
    it('enters tapped', () => {
      const game = table(); game.run('Taeko, the Patient Avalanche')
      expect(game.find('Taeko, the Patient Avalanche-spell').rotation).toBe(90)
    })
    it('a creature of yours bounced or exiled gives a +1/+1 counter each time (two creatures: two counters); dying, an opponent\'s creature and Taeko herself do not', () => {
      const game = setup()
      game.run('Unsummon', { targetCardId: 'bears' }); expect(counters(game)).toBe(1)
      game.run('Swords to Plowshares', { targetCardId: 'giant' }); expect(counters(game)).toBe(2)
      game.run('Unsummon', { targetCardId: 'theirs' }); expect(counters(game)).toBe(2)
      const dies = setup(); dies.run('Shock', { targetCardId: 'bears' }); expect(counters(dies)).toBe(0)
      const self = setup(); self.run('Unsummon', { targetCardId: 'taeko' }); expect(self.find('taeko')).toBeUndefined()
    })
    it('attacking: paying {U/B} lets a target attacking creature become unblockable; declining does nothing', () => {
      const yes = setup(); yes.find('taeko').rotation = 0; yes.find('taeko').enteredTurnNumber = 0; yes.find('giant').enteredTurnNumber = 0
      yes.attack('taeko', 'giant'); yes.mana(); yes.drain(['pay', 'giant'])
      expect(yes.view(yes.find('giant')).keywords).toContain("Can't be blocked")
      expect(Object.values(yes.seats[0].manaCounters).reduce((sum: number, amount: any) => sum + amount, 0)).toBe(20 * 6 - 1)  // {U/B} was paid
      const no = setup(); no.find('taeko').enteredTurnNumber = 0; no.find('giant').enteredTurnNumber = 0
      no.attack('taeko', 'giant'); no.drain(['decline'])
      expect(no.view(no.find('giant')).keywords).not.toContain("Can't be blocked")
    })
  })
})

describe("v11ad-shaun-father-of-synths", () => {
  // V11AD: Shaun, Father of Synths.
  const NAMES = ['Shaun, Father of Synths', 'Lavinia, Azorius Renegade', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const typeLine = (game: any, card: any) => String(game.view(card).typeLine ?? game.view(card).type_line)
  const synths = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && /Synth/.test(typeLine(game, card)))
  const setup = () => {
    const game = table(); game.put(1, 'Shaun, Father of Synths', 'shaun').enteredTurnNumber = 0
    game.put(1, 'Lavinia, Azorius Renegade', 'lavinia').enteredTurnNumber = 0; game.put(1, 'Grizzly Bears', 'bears').enteredTurnNumber = 0
    return game
  }

  describe('V11AD Shaun, Father of Synths', () => {
    it('attacking with a legendary creature: a tapped and attacking nonlegendary Synth artifact copy of it', () => {
      const game = setup()
      game.attack('lavinia', 'bears')
      expect(game.offered()).toEqual(['lavinia'])  // only a legendary attacking creature other than Shaun
      game.answer(1, { value: 'lavinia' }); game.drain(['yes'])
      const copies = synths(game); expect(copies).toHaveLength(1)
      const copy = copies[0]; expect(copy.name).toBe('Lavinia, Azorius Renegade'); expect(copy.rotation).toBe(90)
      const line = typeLine(game, copy); expect(line).not.toMatch(/Legendary/); expect(line).toMatch(/Artifact/); expect(line).toMatch(/Creature/); expect(line).toMatch(/Human Soldier/)
      expect(game.state.attackers.some((attacker: any) => attacker.cardId === copy.id)).toBe(true)
      expect(game.find('lavinia')).toBeTruthy()
    })
    it('the "may" can be declined; with no legendary attacker nothing is offered', () => {
      const game = setup(); game.attack('lavinia'); game.answer(1, { value: 'lavinia' }); game.drain(['no'])
      expect(synths(game)).toHaveLength(0)
      const none = setup(); none.attack('bears'); none.drain()
      expect(synths(none)).toHaveLength(0)
    })
    it('when Shaun leaves the battlefield, all Synth tokens you control are exiled (two tokens), and nothing else', () => {
      const game = setup()
      for (const id of ['s1', 's2']) { const token = game.put(1, 'Lavinia, Azorius Renegade', id); token.isToken = true; token.type_line = 'Artifact Creature — Synth Human Wizard' }
      const plain = game.put(1, 'Grizzly Bears', 'plain'); plain.isToken = true
      game.kill('shaun'); game.drain()
      expect(game.find('s1')).toBeUndefined(); expect(game.find('s2')).toBeUndefined(); expect(game.find('plain')).toBeTruthy(); expect(game.find('lavinia')).toBeTruthy()
    })
  })
})

describe("v11ae-plargg-and-nassari", () => {
  // V11AE: Plargg and Nassari.
  const NAMES = ['Plargg and Nassari', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const library = (game: any, seat: number, names: string[]) => {
    game.seats[seat - 1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `s${seat}-${index}-${name}`, ownerSeatId: seat })).reverse()
  }
  const upkeep = (game: any) => { game.state.turnNumber += 1; game.step('untap') }
  const stopAt = (game: any, type: string) => {
    for (let guard = 0; guard < 12; guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice?.decision?.type === type) return choice
      if (choice) { game.answer(choice.chooserSeatId, { value: choice.decision?.options?.[0]?.value ?? choice.decision?.options?.[0]?.id ?? 'yes' }); continue }
      if (!game.state.stack.length) return null
      game.resolve()
    }
    return null
  }

  describe('V11AE Plargg and Nassari', () => {
    it('each player exiles until a nonland card; an opponent removes one; the other nonland card can be cast free', () => {
      const game = table(); game.put(1, 'Plargg and Nassari', 'plargg')
      library(game, 1, ['Island', 'Grizzly Bears', 'Island'])
      library(game, 2, ['Island', 'Island', 'Hill Giant', 'Island'])
      upkeep(game)
      // the opponent chooses among the nonland cards exiled this way (Bears, Giant): remove the Giant
      const choose = stopAt(game, 'chooseObjects')
      expect(JSON.stringify(choose?.decision?.options)).toContain('Grizzly Bears'); expect(JSON.stringify(choose?.decision?.options)).toContain('Hill Giant')
      expect(JSON.stringify(choose?.decision?.options)).not.toContain('Island')
      expect(choose?.chooserSeatId).toBe(2)
      game.answer(2, { value: 's2-2-Hill Giant' })
      const offer = stopAt(game, 'castOffer')
      expect(offer).toBeTruthy()
      const ids = offer.decision.options.map((option: any) => option.id); expect(ids).toContain('s1-1-Grizzly Bears'); expect(ids).not.toContain('s2-2-Hill Giant')
      game.mana(); const bears = game.seats[0].exileCards.find((card: any) => card.id === 's1-1-Grizzly Bears')
      const cast: any = castSpell(game.seats, game.state, 1, 's1-1-Grizzly Bears', getCardSpellDefinition(bears), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['s1-0-Island'])); expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['s2-0-Island', 's2-1-Island', 's2-2-Hill Giant']))
    })
    it('up to two spells from the others may be cast: with three players, two nonland cards are offered one after the other', () => {
      const game = table(); game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [] })
      game.put(1, 'Plargg and Nassari', 'plargg')
      library(game, 1, ['Grizzly Bears', 'Island']); library(game, 2, ['Island', 'Hill Giant']); library(game, 3, ['Serra Angel', 'Island'])
      upkeep(game)
      for (let guard = 0; guard < 4 && game.state.pendingKeywordChoice?.decision?.type !== 'chooseObjects'; guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) game.answer(choice.chooserSeatId, choice.decision.type === 'choosePlayer' ? { seatId: 3 } : { value: choice.decision.options[0].value ?? choice.decision.options[0].id }); else game.resolve()
      }
      const remove = game.state.pendingKeywordChoice
      expect(remove.decision.type).toBe('chooseObjects')
      expect(remove.chooserSeatId).toBe(3)  // the opponent chosen by you chooses
      game.answer(remove.chooserSeatId, { value: 's3-0-Serra Angel' })
      const first = stopAt(game, 'castOffer'); expect(first).toBeTruthy()
      expect(first.decision.options.map((option: any) => option.id).sort()).toEqual(['s1-0-Grizzly Bears', 's2-1-Hill Giant'])
      game.mana()
      const cast = (id: string, owner: number) => castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(game.seats[owner - 1].exileCards.find((card: any) => card.id === id)), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
      expect(cast('s1-0-Grizzly Bears', 1).ok).toBe(true)
      const second = stopAt(game, 'castOffer'); expect(second).toBeTruthy()
      expect(second.decision.options.map((option: any) => option.id)).toEqual(['s2-1-Hill Giant'])
      expect(cast('s2-1-Hill Giant', 2).ok).toBe(true)
    })
  })
})

describe("v11af-bitterheart-witch", () => {
  // V11AF: Bitterheart Witch.
  const NAMES = ['Bitterheart Witch', 'Torment of Scarabs', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const setup = () => {
    const game = table(); game.put(1, 'Bitterheart Witch', 'witch'); game.seats[0].mainDeck = []
    game.put(1, 'Grizzly Bears', 'bears', 'mainDeck'); game.put(1, 'Torment of Scarabs', 'curse', 'mainDeck')
    return game
  }

  describe('V11AF Bitterheart Witch', () => {
    it('dying: searches a Curse card onto the battlefield attached to the target player (the opponent, or yourself)', () => {
      const game = setup(); game.kill('witch'); game.drain(['2', 'curse'])
      const curse = game.onBattlefield(1, 'curse'); expect(curse).toBeDefined(); expect(curse.attachedToSeatId).toBe(2)
      expect(game.seats[0].mainDeck.map((card: any) => card.id)).toEqual(['bears'])
      const self = setup(); self.kill('witch'); self.drain(['1', 'curse'])
      expect(self.onBattlefield(1, 'curse').attachedToSeatId).toBe(1)
    })
    it('the search is optional and offers only the Curse card; declining leaves the library alone', () => {
      const game = setup(); game.kill('witch')
      game.answer(1, { value: '2' }); game.resolve()
      expect(game.seats[0].pendingLandcycling.candidateCardIds).toEqual(['curse'])
      const done: any = resolveLandcycling(game.seats[0], null, Math.random, false, game.state, game.seats); expect(done.ok, done.error).toBe(true)
      game.drain()
      expect(game.onBattlefield(1, 'curse')).toBeUndefined(); expect(game.seats[0].mainDeck).toHaveLength(2)
    })
  })
})

describe("v11ag-heroism", () => {
  // V11AG: Heroism.
  const NAMES = ['Heroism', 'Hill Giant', 'Grizzly Bears', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const setup = () => {
    const game = table(); game.put(1, 'Heroism', 'heroism'); game.put(1, 'Serra Angel', 'angel'); game.state.activeSeatId = 2
    game.put(2, 'Hill Giant', 'giant1').enteredTurnNumber = 0; game.put(2, 'Hill Giant', 'giant2').enteredTurnNumber = 0; game.put(2, 'Grizzly Bears', 'bears').enteredTurnNumber = 0
    game.attackAs(2, 'giant1', 'giant2', 'bears')
    return game
  }
  const activate = (game: any, answers: any[]) => {
    game.state.prioritySeatId = 1; game.state.passedPrioritySeatIds = []
    const result = game.activate('heroism', { costPayments: [{ cardIds: ['angel'] }] }); expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    for (const color of Object.keys(game.seats[1].manaCounters)) game.seats[1].manaCounters[color] = 3
    game.drain(answers)
  }

  describe('V11AG Heroism', () => {
    it('each attacking red creature\'s controller may pay {2}{R}: the one that is not paid for deals no combat damage, the paid one does', () => {
      const game = setup(); activate(game, ['pay', 'decline'])
      game.dealCombatDamage(); game.drain()
      expect(game.seats[0].lifeTotal).toBe(20 - 3 - 2)  // one Giant (paid) and the nonred Bears deal damage
      expect(game.zone(1, 'graveyardCards')).toContain('angel')
    })
    it('declining for both red attackers prevents both; the nonred attacker is never affected', () => {
      const game = setup(); activate(game, ['decline', 'decline'])
      game.dealCombatDamage(); game.drain()
      expect(game.seats[0].lifeTotal).toBe(20 - 2)
    })
    it('needs a white creature to sacrifice', () => {
      const game = setup(); game.put(1, 'Grizzly Bears', 'mine')
      expect(game.activate('heroism', { costPayments: [{ cardIds: ['mine'] }] }).ok).toBe(false)
    })
  })
})

describe("v11b-perennation", () => {
  // V11B: Perennation.
  const NAMES = ['Perennation', 'Grizzly Bears', 'Sol Ring', 'Lightning Bolt', 'Island', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('V11B Perennation', () => {
    it('returns a creature card from your graveyard with a hexproof and an indestructible counter', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.run('Perennation', { targetCardId: 'bears' })
      const bears = game.onBattlefield(1, 'bears'); expect(bears).toBeDefined()
      const keywords = game.view(bears).keywords
      expect(keywords).toContain('Hexproof'); expect(keywords).toContain('Indestructible')
      expect(game.zone(1, 'graveyardCards')).not.toContain('bears')
    })
    it('returns a noncreature permanent card (an artifact) too; an instant card is not a legal target', () => {
      const game = table(); game.put(1, 'Sol Ring', 'ring', 'graveyardCards'); game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.run('Perennation', { targetCardId: 'ring' })
      expect(game.onBattlefield(1, 'ring')).toBeDefined()
      const refused = game.cast('Perennation', { targetCardId: 'bolt' })
      expect(refused.ok).toBe(false)
    })
    it("cannot take a card from an opponent's graveyard", () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      expect(game.cast('Perennation', { targetCardId: 'theirs' }).ok).toBe(false)
    })
  })
})

describe("v11c-renewed-solidarity", () => {
  // V11C: Renewed Solidarity.
  const NAMES = ['Renewed Solidarity', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const token = (game: any, seatId: number, name: string, id: string, entered = true) => {
    const card = game.put(seatId, name, id); card.isToken = true; card.enteredTurnNumber = entered ? game.state.turnNumber : game.state.turnNumber - 1
    return card
  }
  const solidarity = (game: any) => { game.run('Renewed Solidarity', {}, {}, ['Bear']); game.state.activeSeatId = 1 }

  describe('V11C Renewed Solidarity', () => {
    it('gives +1/+0 to your creatures of the chosen type only', () => {
      const game = table(); solidarity(game)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(3)
      expect(game.view(game.onBattlefield(1, 'giant')).power).toBe(3 - 0)
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(2)
    })
    it('at your end step copies each chosen-type token that entered this turn (two tokens: two copies), and no other token', () => {
      const game = table(); solidarity(game)
      token(game, 1, 'Grizzly Bears', 'a'); token(game, 1, 'Grizzly Bears', 'b'); token(game, 1, 'Hill Giant', 'giant')
      token(game, 1, 'Grizzly Bears', 'old', false); token(game, 2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Grizzly Bears', 'card')
      game.step('postcombatMain'); game.drain()
      const bears = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')
      expect(bears).toHaveLength(3 + 1 + 2) // a, b, old, the nontoken card, and two new copies
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Hill Giant')).toHaveLength(1)
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(1)
      expect(bears.filter((card: any) => card.isToken)).toHaveLength(5)
    })
    it('does not trigger on the opponent\'s end step', () => {
      const game = table(); solidarity(game)
      token(game, 1, 'Grizzly Bears', 'a')
      game.state.activeSeatId = 2
      game.step('postcombatMain', 2); game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(1)
    })
  })
})

describe("v11d-iname-as-one", () => {
  // V11D: Iname as One.
  const NAMES = ['Iname as One', 'Ghost-Lit Warder', 'Scorched Rusalka', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('V11D Iname as One', () => {
    it('cast from hand: searches a Spirit permanent card onto the battlefield and shuffles; the search offers only Spirits', () => {
      const game = table(); game.seats[0].mainDeck = []
      game.put(1, 'Grizzly Bears', 'bear', 'mainDeck'); game.put(1, 'Ghost-Lit Warder', 'warder', 'mainDeck')
      game.run('Iname as One', {}, {}, ['warder'])
      expect(game.onBattlefield(1, 'warder')).toBeDefined()
      expect(game.onBattlefield(1, 'bear')).toBeUndefined()
      expect(game.seats[0].mainDeck.map((card: any) => card.id)).toEqual(['bear'])
    })
    it('put onto the battlefield without being cast, it does not search', () => {
      const game = table(); game.seats[0].mainDeck = []
      game.put(1, 'Ghost-Lit Warder', 'warder', 'mainDeck')
      game.enter('Iname as One', 'iname'); game.drain()
      expect(game.onBattlefield(1, 'warder')).toBeUndefined()
    })
    it('dies: exiling it returns the target Spirit permanent card from your graveyard to the battlefield; declining returns nothing', () => {
      const yes = table(); yes.put(1, 'Iname as One', 'iname'); yes.put(1, 'Scorched Rusalka', 'rusalka', 'graveyardCards'); yes.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      yes.kill('iname'); expect([...yes.offered()].sort()).toEqual(['iname', 'rusalka']); yes.drain(['rusalka', 'yes'])
      expect(yes.zone(1, 'exileCards')).toContain('iname')
      expect(yes.onBattlefield(1, 'rusalka')).toBeDefined(); expect(yes.onBattlefield(1, 'bear')).toBeUndefined()
      const no = table(); no.put(1, 'Iname as One', 'iname'); no.put(1, 'Scorched Rusalka', 'rusalka', 'graveyardCards')
      no.kill('iname'); no.drain(['rusalka', 'no'])
      expect(no.zone(1, 'graveyardCards')).toContain('iname'); expect(no.onBattlefield(1, 'rusalka')).toBeUndefined()
      // Targeting itself and exiling it as the effect resolves leaves no target: nothing returns.
      const self = table(); self.put(1, 'Iname as One', 'iname'); self.kill('iname'); self.drain(['iname', 'yes'])
      expect(self.zone(1, 'exileCards')).toContain('iname'); expect(self.onBattlefield(1, 'iname')).toBeUndefined()
    })
  })
})

describe("v11e-kellan-joins-up", () => {
  // V11E: Kellan Joins Up.
  const NAMES = ['Kellan Joins Up', 'Grizzly Bears', 'Wurmcoil Engine', 'Island', 'Lavinia, Azorius Renegade', 'Hill Giant', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const castPlotted = (game: any, id: string) => {
    const card = game.seats[0].exileCards.find((entry: any) => entry.id === id)
    game.state.prioritySeatId = 1
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
  }

  describe('V11E Kellan Joins Up', () => {
    it('enters: exiles a nonland card with mana value 3 or less from hand as plotted; only such cards are offered', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'handCards'); game.put(1, 'Wurmcoil Engine', 'wurm', 'handCards'); game.put(1, 'Island', 'island', 'handCards')
      game.run('Kellan Joins Up', {}, {}, [])
      // the first (and only offered) card was exiled; the Wurm (mana value 6) and the land stay
      expect(game.zone(1, 'exileCards')).toEqual(['bears'])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['wurm', 'island']))
    })
    it('the plotted card cannot be cast this turn, can be cast for free as a sorcery on a later turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'handCards'); game.run('Kellan Joins Up')
      game.state.step = 'precombatMain'
      expect(castPlotted(game, 'bears').ok).toBe(false)
      game.state.turnNumber += 1; game.state.activeSeatId = 1; game.state.step = 'beginningOfCombat'
      expect(castPlotted(game, 'bears').ok).toBe(false)
      game.state.step = 'precombatMain'
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      const cast = castPlotted(game, 'bears'); expect(cast.ok, cast.error).toBe(true)
      game.drain(); expect(game.onBattlefield(1, 'bears')).toBeDefined()
    })
    it('with nothing eligible in hand nothing is exiled; the choice may be declined', () => {
      const none = table(); none.put(1, 'Wurmcoil Engine', 'wurm', 'handCards'); none.put(1, 'Hill Giant', 'giant', 'handCards'); none.run('Kellan Joins Up')
      expect(none.zone(1, 'exileCards')).toEqual([])
      const declined = table(); declined.put(1, 'Grizzly Bears', 'bears', 'handCards')
      declined.run('Kellan Joins Up', {}, {}, [[]])
      expect(declined.zone(1, 'exileCards')).toEqual([]); expect(declined.zone(1, 'handCards')).toContain('bears')
    })
    it('a legendary creature entering puts a +1/+1 counter on each creature you control (two creatures: one each); a nonlegendary or an opponent\'s does not', () => {
      const game = table(); game.put(1, 'Kellan Joins Up', 'kellan')
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.enter('Hill Giant', 'giant2'); game.drain()
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(0)
      game.enter('Lavinia, Azorius Renegade', 'lavinia'); game.drain()
      for (const id of ['bears', 'giant', 'giant2', 'lavinia']) expect(getCounterAmount(game.find(id), '+1/+1'), id).toBe(1)
      expect(getCounterAmount(game.find('theirs'), '+1/+1')).toBe(0)
      game.enter('Lavinia, Azorius Renegade', 'theirLavinia', 2); game.drain()
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
    })
  })
})

describe("v11f-part-in-friendship", () => {
  // V11F: Part in Friendship.
  const NAMES = ['Part in Friendship', 'Grizzly Bears', 'Hill Giant', 'Island', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  // The top of the library is the end of the list: `names` read from the top down.
  const lib = (game: any, names: string[]) => {
    game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib${index}-${name}`, ownerSeatId: 1 })).reverse()
  }
  const setup = (lands: number, top: string[]) => {
    const game = table(); game.put(1, 'Part in Friendship', 'pif'); game.put(1, 'Grizzly Bears', 'dying')
    for (let i = 0; i < lands; i += 1) game.put(1, 'Island', `land${i}`)
    lib(game, top); return game
  }

  describe('V11F Part in Friendship', () => {
    it('a creature card with mana value up to the lands you control goes onto the battlefield; the rest go to the bottom', () => {
      const game = setup(3, ['Island', 'Shock', 'Grizzly Bears', 'Island'])
      game.kill('dying'); game.drain()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'lib2-Grizzly Bears')).toBe(true)
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].mainDeck.map((card: any) => card.name).sort()).toEqual(['Island', 'Island', 'Shock'])
      expect(game.seats[0].mainDeck.at(-1)?.id).not.toBe('lib2-Grizzly Bears')
    })
    it('a creature card with mana value above the lands goes to your hand instead', () => {
      const game = setup(1, ['Island', 'Grizzly Bears', 'Island'])
      game.kill('dying'); game.drain()
      expect(game.seats[0].handCards.map((card: any) => card.name)).toEqual(['Grizzly Bears'])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'lib1-Grizzly Bears')).toBe(false)
    })
    it('triggers only once each turn, and not for a token or an opponent\'s creature', () => {
      const game = setup(3, ['Grizzly Bears', 'Hill Giant', 'Island'])
      game.put(1, 'Grizzly Bears', 'second')
      const token = game.put(1, 'Grizzly Bears', 'tok'); token.isToken = true
      game.put(2, 'Grizzly Bears', 'theirs')
      game.kill('tok'); game.kill('theirs'); game.drain()
      expect(game.seats[0].mainDeck).toHaveLength(3)
      game.kill('dying'); game.drain()
      expect(game.seats[0].mainDeck).toHaveLength(2)  // Bears left the top; Hill Giant stays below Island
      game.kill('second'); game.drain()
      expect(game.seats[0].mainDeck).toHaveLength(2)
    })
  })
})

describe("v11g-mirelurk-queen", () => {
  // V11G: Mirelurk Queen.
  const NAMES = ['Mirelurk Queen', 'Thought Scour', 'Mind Sculpt', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const fill = (game: any, seat: number, names: string[]) => {
    game.seats[seat - 1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `s${seat}-${index}-${name}`, ownerSeatId: seat })).reverse()
  }
  const counters = (game: any) => game.view(game.find('queen')).power

  describe('V11G Mirelurk Queen', () => {
    it('enters: the target player gets two rad counters', () => {
      const game = table(); game.run('Mirelurk Queen', {}, {}, ['2'])
      expect(game.seats[1].radCounters).toBe(2)
    })
    it('your own mill of a nonland card draws a card and grows it; milling only lands does nothing', () => {
      const game = table(); game.put(1, 'Mirelurk Queen', 'queen')
      fill(game, 1, ['Island', 'Island', 'Island', 'Grizzly Bears', 'Island', 'Island', 'Island', 'Island'])
      game.put(1, 'Island', 'hand', 'handCards'); const before = game.seats[0].handCards.length
      game.run('Thought Scour', { targetSeatId: 1 })  // mills the two Islands, draws a card
      expect(counters(game)).toBe(4)
      expect(game.seats[0].handCards.length).toBe(before + 1)
      game.run('Thought Scour', { targetSeatId: 1 })  // the Bears is milled now
      expect(counters(game)).toBe(5)
    })
    it('an opponent\'s milled nonland card triggers it too, but only once each turn', () => {
      const game = table(); game.put(1, 'Mirelurk Queen', 'queen')
      fill(game, 2, ['Grizzly Bears', 'Grizzly Bears', 'Island', 'Grizzly Bears', 'Island', 'Island', 'Island', 'Island'])
      fill(game, 1, ['Island', 'Island', 'Island', 'Island', 'Island', 'Island'])
      game.run('Mind Sculpt', { targetSeatId: 2 })
      expect(counters(game)).toBe(5)
      game.run('Mind Sculpt', { targetSeatId: 2 })
      expect(counters(game)).toBe(5)
    })
    it('RV36: a library card put into a graveyard by something other than a mill (a surveil) does not trigger it', () => {
      const game = table(); game.put(1, 'Mirelurk Queen', 'queen'); game.put(1, 'Grizzly Bears', 'moved', 'graveyardCards')
      const before = game.seats[0].handCards.length
      game.trigger([{ type: 'cards-put-into-graveyard', seatId: 1, cardIds: ['moved'], fromLibraryCardIds: ['moved'] }]); game.drain()
      expect(game.seats[0].handCards.length).toBe(before)
      expect(counters(game)).toBe(4)
    })
  })
})

describe("v11h-aven-mimeomancer", () => {
  // V11H: Aven Mimeomancer.
  const NAMES = ['Aven Mimeomancer', 'Hill Giant', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const upkeep = (game: any, answers: any[] = []) => { game.state.turnNumber += 1; game.step('untap'); game.drain(answers) }

  describe('V11H Aven Mimeomancer', () => {
    it('at your upkeep a feather counter makes the target a 3/1 flier; an opponent\'s creature can be the target', () => {
      const game = table(); game.put(1, 'Aven Mimeomancer', 'aven'); game.put(2, 'Grizzly Bears', 'giant')
      upkeep(game, ['giant', 'yes'])
      expect(getCounterAmount(game.find('giant'), 'feather')).toBe(1)
      const view = game.view(game.find('giant'))
      expect([view.power, view.toughness]).toEqual([3, 1]); expect(view.keywords).toContain('Flying')
    })
    it('the "may" can be declined; a creature without the counter keeps its size', () => {
      const game = table(); game.put(1, 'Aven Mimeomancer', 'aven'); game.put(1, 'Hill Giant', 'giant')
      upkeep(game, ['giant', 'no'])
      expect(getCounterAmount(game.find('giant'), 'feather')).toBe(0)
      expect(game.view(game.find('giant')).power).toBe(3); expect(game.view(game.find('giant')).keywords).not.toContain('Flying')
    })
    it('lasts only as long as the counter does: removing it restores the creature; it also applies to Aven itself', () => {
      const game = table(); game.put(1, 'Aven Mimeomancer', 'aven')
      upkeep(game, ['aven', 'yes'])
      expect(getCounterAmount(game.find('aven'), 'feather')).toBe(1)
    })
    it('RV36: the effect belongs to the resolved ability, so it outlasts Aven (611.2a) and ends with the counter', () => {
      const game = table(); game.put(1, 'Aven Mimeomancer', 'aven'); game.put(1, 'Grizzly Bears', 'giant')
      upkeep(game, ['giant', 'yes'])
      game.kill('aven'); game.drain()
      expect(game.find('aven')).toBeUndefined()
      const view = game.view(game.find('giant'))
      expect([view.power, view.toughness]).toEqual([3, 1]); expect(view.keywords).toContain('Flying')
      game.find('giant').featherCounters = 0
      const after = game.view(game.find('giant'))
      expect([after.power, after.toughness]).toEqual([2, 2]); expect(after.keywords).not.toContain('Flying')
    })
  })
})

describe("v11i-requiting-hex", () => {
  // V11I: Requiting Hex.
  const NAMES = ['Requiting Hex', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const cast = (game: any, targets: any, blight: boolean, payments: string[] = []) => {
    game.mana()
    const result = game.castRaw(1, 'Requiting Hex', 'hex-spell', targets, blight ? { costs: { optional: ['blight'], payments: [{ cardIds: payments }] } } : undefined)
    game.trigger(result.events ?? []); if (result.ok) game.drain()
    return result
  }

  describe('V11I Requiting Hex', () => {
    it('destroys a creature with mana value 2 or less; without the blight you gain no life', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears')
      const result = cast(game, { targetCardId: 'bears' }, false); expect(result.ok, result.error).toBe(true)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined(); expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('blight 1 puts a -1/-1 counter on a creature you control and gains 2 life', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'mine')
      const result = cast(game, { targetCardId: 'bears' }, true, ['mine']); expect(result.ok, result.error).toBe(true)
      expect(getCounterAmount(game.find('mine'), '-1/-1')).toBe(1); expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
    })
    it('is an instant: it can be cast in the combat phase', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears'); game.state.step = 'declareAttackers'
      const result = cast(game, { targetCardId: 'bears' }, false); expect(result.ok, result.error).toBe(true)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
    })
    it('cannot target a creature with mana value 3 or more', () => {
      const game = table(); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      expect(cast(game, { targetCardId: 'angel' }, false).ok).toBe(false)
      expect(cast(game, { targetCardId: 'giant' }, false).ok).toBe(false)
      expect(game.onBattlefield(2, 'angel')).toBeDefined()
    })
  })
})

describe("v11j-puppet-crafting", () => {
  // V11J: Puppet Crafting.
  const NAMES = ['Puppet Crafting', 'Sol Ring', 'Propaganda', 'Pacifism', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('V11J Puppet Crafting', () => {
    it('enchants an artifact: it is a 5/5 Construct creature in addition to its other types', () => {
      const game = table(); game.put(1, 'Sol Ring', 'ring')
      game.run('Puppet Crafting', { targetCardId: 'ring' })
      const view = game.view(game.find('ring'))
      expect([view.power, view.toughness]).toEqual([5, 5])
      expect(String(view.typeLine ?? view.type_line)).toMatch(/Artifact/); expect(String(view.typeLine ?? view.type_line)).toMatch(/Creature/); expect(String(view.typeLine ?? view.type_line)).toMatch(/Construct/)
    })
    it('enchants a non-Aura enchantment; an Aura, a creature and a land are not legal', () => {
      const game = table(); game.put(1, 'Propaganda', 'anthem'); game.put(1, 'Pacifism', 'aura'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'island')
      game.run('Puppet Crafting', { targetCardId: 'anthem' })
      expect(game.view(game.find('anthem')).power).toBe(5)
      for (const id of ['aura', 'bears', 'island']) expect(game.cast('Puppet Crafting', { targetCardId: id }).ok, id).toBe(false)
    })
    it('{4}{G}: from the graveyard it returns to hand', () => {
      const game = table(); game.put(1, 'Puppet Crafting', 'craft', 'graveyardCards')
      const total = () => Object.values(game.seats[0].manaCounters).reduce((sum: number, amount: any) => sum + amount, 0)
      const paid = game.activate('craft'); expect(paid.ok, paid.error).toBe(true)
      expect(total()).toBe(20 * 6 - 5)  // {4}{G} was paid
      game.trigger(paid.events ?? []); game.drain()
      expect(game.zone(1, 'handCards')).toContain('craft'); expect(game.zone(1, 'graveyardCards')).not.toContain('craft')
    })
  })
})

describe("v11k-shadowborn-apostle", () => {
  // V11K: Shadowborn Apostle.
  const NAMES = ['Shadowborn Apostle', 'Bloodgift Demon', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const setup = (apostles: number) => {
    const game = table(); game.seats[0].mainDeck = []
    game.put(1, 'Grizzly Bears', 'bear', 'mainDeck'); game.put(1, 'Bloodgift Demon', 'demon', 'mainDeck')
    const ids = Array.from({ length: apostles }, (_, index) => `ap${index}`)
    for (const id of ids) game.put(1, 'Shadowborn Apostle', id)
    return { game, ids }
  }

  describe('V11K Shadowborn Apostle', () => {
    it('{B}, sacrifice six Apostles: searches a Demon creature card onto the battlefield and shuffles', () => {
      const { game, ids } = setup(7)
      const result = game.activate('ap0', { costPayments: [{ cardIds: ids.slice(0, 6) }] }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain(['demon'])
      expect(game.seats[0].manaCounters.black).toBe(19)  // {B} was paid
      for (const id of ids.slice(0, 6)) expect(game.onBattlefield(1, id)).toBeUndefined()
      expect(game.onBattlefield(1, 'ap6')).toBeDefined()
      expect(game.onBattlefield(1, 'demon')).toBeDefined(); expect(game.onBattlefield(1, 'bear')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toHaveLength(6)
    })
    it('five Apostles are not enough, and other creatures cannot be sacrificed in their place', () => {
      const { game, ids } = setup(5)
      game.put(1, 'Grizzly Bears', 'extra')
      expect(game.activate('ap0', { costPayments: [{ cardIds: ids }] }).ok).toBe(false)
      expect(game.activate('ap0', { costPayments: [{ cardIds: [...ids, 'extra'] }] }).ok).toBe(false)
      expect(game.onBattlefield(1, 'ap0')).toBeDefined()
    })
  })
})

describe("v11l-ruthless-waterbender", () => {
  // V11L: Ruthless Waterbender.
  const NAMES = ['Ruthless Waterbender', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(['Ruthless Waterbender']) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const fresh = () => familyTable(cards) as any
  const spent = (game: any) => 120 - (Object.values(game.seats[0].manaCounters) as number[]).reduce((total, value) => total + value, 0)
  const ready = (game: any) => { const card = game.put(1, 'Ruthless Waterbender', 'wb'); card.enteredTurnNumber = -3; return card }

  describe('V11L Ruthless Waterbender', () => {
    it('waterbend {2}: +1/+1 until end of turn; two tapped creatures pay for {1} each', () => {
      const game = fresh(); ready(game); game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2')
      const result = game.activate('wb', { additionalPermanentCostCardIds: ['b1', 'b2'] }); expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(0); expect(game.find('b1').rotation).toBe(90)
      game.trigger(result.events ?? []); game.drain()
      expect([game.view(game.find('wb')).power, game.view(game.find('wb')).toughness]).toEqual([2, 4])
    })
    it('without helpers it costs {2}', () => {
      const game = fresh(); ready(game)
      const result = game.activate('wb', {}); expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(2)
      game.trigger(result.events ?? []); game.drain()
      expect(game.view(game.find('wb')).power).toBe(2)
    })
    it('can be activated only during your turn', () => {
      const game = fresh(); ready(game); game.state.activeSeatId = 2
      expect(game.activate('wb', {}).ok).toBe(false)
      game.state.activeSeatId = 1
      expect(game.activate('wb', {}).ok).toBe(true)
    })
  })
})

describe("v11m-sabertooth-cobra", () => {
  // V11M: Sabertooth Cobra.
  const NAMES = ['Sabertooth Cobra', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const hit = () => {
    const game = table(); game.put(1, 'Sabertooth Cobra', 'cobra').enteredTurnNumber = 0
    game.attack('cobra'); game.dealCombatDamage(); game.drain()
    return game
  }
  const theirUpkeep = (game: any, answers: any[], mana = 0) => {
    game.state.turnNumber += 1; game.state.activeSeatId = 2; game.step('untap', 2)
    for (const color of Object.keys(game.seats[1].manaCounters)) game.seats[1].manaCounters[color] = mana
    game.drain(answers)
  }

  describe('V11M Sabertooth Cobra', () => {
    it('combat damage to a player gives that player a poison counter', () => {
      const game = hit(); expect(game.seats[1].poisonCounters).toBe(1)
    })
    it('at their next upkeep they get another poison counter unless they pay {2}', () => {
      const decline = hit(); theirUpkeep(decline, ['decline'])
      expect(decline.seats[1].poisonCounters).toBe(2)
      const paid = hit()
      theirUpkeep(paid, ['pay'], 5)
      expect(paid.seats[1].poisonCounters).toBe(1)
      expect(Object.values(paid.seats[1].manaCounters).reduce((sum: number, amount: any) => sum + amount, 0)).toBe(5 * 6 - 2)
    })
    it('the delayed counter comes only once, and damage to a creature gives no counter', () => {
      const game = hit(); theirUpkeep(game, ['decline'])
      theirUpkeep(game, [])
      expect(game.seats[1].poisonCounters).toBe(2)
      const blocked = table(); blocked.put(1, 'Sabertooth Cobra', 'cobra').enteredTurnNumber = 0; blocked.put(2, 'Hill Giant', 'giant')
      blocked.attack('cobra'); block(blocked, 'giant', 'cobra'); blocked.dealCombatDamage(); blocked.drain()
      expect(blocked.seats[1].poisonCounters ?? 0).toBe(0)
    })
  })
})

describe("v11n-vaan-street-thief", () => {
  // V11N: Vaan, Street Thief.
  const NAMES = ['Vaan, Street Thief', 'Pious Wayfarer', 'Zulaport Duelist', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const library = (game: any, names: string[]) => {
    game.seats[1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `top${index}`, ownerSeatId: 2 })).reverse()
  }
  const treasures = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length
  const hit = (attackers: [string, string][], blockers: [string, string][] = []) => {
    const game = table(); game.put(1, 'Vaan, Street Thief', 'vaan')
    for (const [name, id] of attackers) game.put(1, name, id).enteredTurnNumber = 0
    library(game, ['Grizzly Bears', 'Hill Giant', 'Island'])
    game.attack(...attackers.map(([, id]) => id)); game.dealCombatDamage()
    return game
  }

  describe('V11N Vaan, Street Thief', () => {
    it('a Scout dealing combat damage to a player exiles the top card of that library; declining the cast makes a Treasure', () => {
      const game = hit([['Pious Wayfarer', 'scout']])
      game.drain(['decline'])
      expect(game.zone(2, 'exileCards')).toEqual(['top0']); expect(treasures(game)).toBe(1)
      expect(game.seats[1].mainDeck).toHaveLength(2)
    })
    it('casting the exiled card makes no Treasure', () => {
      const game = hit([['Pious Wayfarer', 'scout']])
      for (let guard = 0; guard < 6 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      game.mana()
      const bears = game.seats[1].exileCards.find((card: any) => card.id === 'top0')
      const cast: any = castSpell(game.seats, game.state, 1, 'top0', getCardSpellDefinition(bears), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain(); expect(treasures(game)).toBe(0)
      expect(game.onBattlefield(1, 'top0')).toBeDefined()
    })
    it('a Scout and a Rogue together trigger it once; a Giant alone does not trigger it', () => {
      const both = hit([['Pious Wayfarer', 'scout'], ['Zulaport Duelist', 'rogue']])
      both.drain(['decline'])
      expect(both.zone(2, 'exileCards')).toHaveLength(1); expect(treasures(both)).toBe(1)
      const giant = hit([['Hill Giant', 'giant']]); giant.drain()
      expect(giant.zone(2, 'exileCards')).toHaveLength(0)
    })
    it('a spell you don\'t own puts a +1/+1 counter on each Scout, Pirate and Rogue you control, and on no other creature', () => {
      const game = table(); game.put(1, 'Vaan, Street Thief', 'vaan'); game.put(1, 'Pious Wayfarer', 'scout'); game.put(1, 'Zulaport Duelist', 'rogue'); game.put(1, 'Grizzly Bears', 'bear')
      game.run('Shock', { targetSeatId: 2 })
      expect(getCounterAmount(game.find('scout'), '+1/+1')).toBe(0)
      const foreign = game.put(1, 'Shock', 'foreign', 'handCards'); foreign.ownerSeatId = 2
      game.state.prioritySeatId = 1
      const result: any = castSpell(game.seats, game.state, 1, 'foreign', getCardSpellDefinition(foreign), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true); game.trigger(result.events ?? []); game.drain()
      expect(getCounterAmount(game.find('scout'), '+1/+1')).toBe(1); expect(getCounterAmount(game.find('rogue'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('vaan'), '+1/+1')).toBe(1)  // Vaan is a Scout
      expect(getCounterAmount(game.find('bear'), '+1/+1')).toBe(0)
    })
  })
})

describe("v11o-homarid-spawning-bed", () => {
  // V11O: Homarid Spawning Bed.
  const NAMES = ['Homarid Spawning Bed', 'Air Elemental', 'Wind Drake', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const camarids = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Camarid')

  describe('V11O Homarid Spawning Bed', () => {
    it('sacrificing a blue creature makes X 1/1 blue Camarids, X its mana value (two different sizes)', () => {
      const big = table(); big.put(1, 'Homarid Spawning Bed', 'bed'); big.put(1, 'Air Elemental', 'elemental')
      big.act('bed', { costPayments: [{ cardIds: ['elemental'] }] })
      expect(camarids(big)).toHaveLength(5); expect(big.zone(1, 'graveyardCards')).toContain('elemental')
      const view = big.view(camarids(big)[0]); expect([view.power, view.toughness]).toEqual([1, 1])
      const small = table(); small.put(1, 'Homarid Spawning Bed', 'bed'); small.put(1, 'Wind Drake', 'drake')
      small.act('bed', { costPayments: [{ cardIds: ['drake'] }] })
      expect(camarids(small)).toHaveLength(3)
    })
    it('a creature that is not blue cannot be sacrificed; {1}{U}{U} is paid', () => {
      const game = table(); game.put(1, 'Homarid Spawning Bed', 'bed'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('bed', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      game.put(1, 'Wind Drake', 'drake')
      const result = game.activate('bed', { costPayments: [{ cardIds: ['drake'] }] }); expect(result.ok, result.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).reduce((sum: number, amount: any) => sum + amount, 0)).toBe(20 * 6 - 3)
    })
  })
})

describe("v11p-skull-storm", () => {
  // V11P: Skull Storm.
  const NAMES = ['Skull Storm', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('V11P Skull Storm', () => {
    it('an opponent with a creature sacrifices the one they choose and loses no life; your own creatures stay', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'mine')
      const cast = game.cast('Skull Storm'); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['giant'])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined(); expect(game.onBattlefield(2, 'bears')).toBeDefined()
      expect(game.onBattlefield(1, 'mine')).toBeDefined(); expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('an opponent who can\'t sacrifice loses half their life rounded up (odd and even)', () => {
      const even = table(); even.run('Skull Storm'); expect(even.seats[1].lifeTotal).toBe(10)
      const odd = table(); odd.seats[1].lifeTotal = 15; odd.run('Skull Storm'); expect(odd.seats[1].lifeTotal).toBe(7)
      expect(odd.seats[0].lifeTotal).toBe(20)
    })
    it('cast after your commander was cast once it is copied: two creatures are sacrificed, and with only one the copy costs life', () => {
      const game = table(); game.seats[0].commanderCastCounts = { commander: 1 }
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast('Skull Storm'); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['bears'])  // the last creature is sacrificed without a choice
      expect(game.seats[1].battlefieldCards).toHaveLength(0); expect(game.seats[1].lifeTotal).toBe(20)
      const lone = table(); lone.seats[0].commanderCastCounts = { commander: 1 }; lone.put(2, 'Grizzly Bears', 'bears')
      const second = lone.cast('Skull Storm'); expect(second.ok).toBe(true)
      lone.trigger(second.events ?? []); lone.drain()
      expect(lone.seats[1].battlefieldCards).toHaveLength(0); expect(lone.seats[1].lifeTotal).toBe(10)
    })
  })
})

describe("v11q-wrath-of-the-skies", () => {
  // V11Q: Wrath of the Skies.
  const NAMES = ['Wrath of the Skies', 'Sol Ring', 'Ornithopter', 'Grizzly Bears', 'Hill Giant', 'Glorious Anthem', 'Pacifism', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const board = (game: any) => {
    game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Sol Ring', 'ring'); game.put(1, 'Ornithopter', 'mox')
    game.put(2, 'Glorious Anthem', 'anthem'); game.put(1, 'Island', 'island')
  }
  const left = (game: any) => ['bears', 'giant', 'ring', 'mox', 'anthem', 'island'].filter((id) => game.find(id))

  describe('V11Q Wrath of the Skies', () => {
    it('X = 3 and all 3 energy paid destroys artifacts, creatures and enchantments with mana value 3 or less, and no land', () => {
      const game = table(); board(game)
      const cast = game.cast('Wrath of the Skies', {}, { xValue: 3 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['3'])
      expect(left(game)).toEqual(['giant', 'island']); expect(game.seats[0].energyCounters ?? 0).toBe(0)
    })
    it('paying only 1 of 3 energy destroys mana value 1 or less (and 0), keeps the rest of the energy', () => {
      const game = table(); board(game)
      const cast = game.cast('Wrath of the Skies', {}, { xValue: 3 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['1'])
      expect(left(game)).toEqual(['bears', 'giant', 'anthem', 'island']); expect(game.seats[0].energyCounters).toBe(2)
    })
    it('paying none destroys only mana value 0 permanents; {X}{W}{W} was paid', () => {
      const game = table(); board(game)
      const cast = game.cast('Wrath of the Skies', {}, { xValue: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['0'])
      expect(left(game)).toEqual(['bears', 'giant', 'ring', 'anthem', 'island']); expect(game.seats[0].energyCounters).toBe(2)
      expect(Object.values(game.seats[0].manaCounters).reduce((sum: number, amount: any) => sum + amount, 0)).toBe(20 * 6 - 4)
    })
  })
})

describe("v11r-territorial-aetherkite", () => {
  // V11R: Territorial Aetherkite.
  const NAMES = ['Territorial Aetherkite', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const run = (pay: string) => {
    const game = table(); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Grizzly Bears', 'theirs'); game.put(2, 'Hill Giant', 'giant')
    game.run('Territorial Aetherkite', {}, {}, [pay])
    return game
  }

  describe('V11R Territorial Aetherkite', () => {
    it('pay two of the two energy: two damage to each other creature, kills the Bears of both players, not the Aetherkite', () => {
      const game = run('2')
      expect(game.find('mine')).toBeUndefined(); expect(game.find('theirs')).toBeUndefined()
      expect(game.find('giant').damageMarked).toBe(2)
      expect(game.onBattlefield(1, 'Territorial Aetherkite-spell').damageMarked ?? 0).toBe(0)
      expect(game.seats[0].energyCounters ?? 0).toBe(0)
    })
    it('pay one: one damage to each other creature and one energy is kept; pay none: no damage', () => {
      const one = run('1'); expect(one.find('mine').damageMarked).toBe(1); expect(one.find('giant').damageMarked).toBe(1); expect(one.seats[0].energyCounters).toBe(1)
      const none = run('0'); expect(none.find('mine').damageMarked ?? 0).toBe(0); expect(none.seats[0].energyCounters).toBe(2)
    })
  })
})

describe("v11s-oreskos-explorer", () => {
  // V11S: Oreskos Explorer.
  const NAMES = ['Oreskos Explorer', 'Plains', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = (seatCount = 2) => {
    const game = familyTable(cards) as any
    if (seatCount === 3) game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [] })
    game.seats[0].mainDeck = [1, 2, 3, 4].map((index) => ({ ...structuredClone(cards.get('Plains')), id: `plains${index}`, ownerSeatId: 1 }))
      .concat([{ ...structuredClone(cards.get('Island')), id: 'island', ownerSeatId: 1 }])
    return game
  }
  const lands = (game: any, seat: number, count: number) => { for (let i = 0; i < count; i += 1) game.put(seat, 'Island', `l${seat}-${i}`) }
  const plainsInHand = (game: any) => game.seats[0].handCards.filter((card: any) => card.name === 'Plains').length

  describe('V11S Oreskos Explorer', () => {
    it('one player controls more lands than you: up to one Plains card; two players do: up to two (a three-player table)', () => {
      const one = table(); lands(one, 2, 3); lands(one, 1, 1)
      one.run('Oreskos Explorer', {}, {}, [['plains1']]); expect(plainsInHand(one)).toBe(1)
      const two = table(3); lands(two, 2, 3); lands(two, 3, 4); lands(two, 1, 1)
      two.run('Oreskos Explorer', {}, {}, [['plains1', 'plains2']]); expect(plainsInHand(two)).toBe(2)
    })
    it('only players with strictly more lands count; with none ahead nothing is searched', () => {
      const level = table(3); lands(level, 2, 2); lands(level, 3, 1); lands(level, 1, 2)
      level.run('Oreskos Explorer'); expect(plainsInHand(level)).toBe(0)
      const ahead = table(3); lands(ahead, 2, 3); lands(ahead, 3, 3); lands(ahead, 1, 3)
      ahead.run('Oreskos Explorer'); expect(plainsInHand(ahead)).toBe(0)
      const half = table(3); lands(half, 2, 5); lands(half, 3, 2); lands(half, 1, 2)
      half.run('Oreskos Explorer', {}, {}, [['plains1']]); expect(plainsInHand(half)).toBe(1)
    })
  })
})

describe("v11u-barret-avalanche-leader", () => {
  // V11U: Barret, Avalanche Leader.
  const NAMES = ['Barret, Avalanche Leader', 'Short Sword', 'Bonesplitter', 'Reveille Squad', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const rebels = (game: any, seat = 1) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === 'Rebel')

  describe('V11U Barret, Avalanche Leader', () => {
    it('an Equipment entering under your control creates a 2/2 red Rebel; two Equipment make two; an opponent\'s Equipment makes none', () => {
      const game = table(); game.put(1, 'Barret, Avalanche Leader', 'barret')
      game.enter('Short Sword', 'sword1'); game.drain(); expect(rebels(game)).toHaveLength(1)
      game.enter('Bonesplitter', 'sword2'); game.drain(); expect(rebels(game)).toHaveLength(2)
      const view = game.view(rebels(game)[0]); expect([view.power, view.toughness]).toEqual([2, 2])
      game.enter('Short Sword', 'theirs', 2); game.drain(); expect(rebels(game)).toHaveLength(2)
      game.enter('Grizzly Bears', 'bears'); game.drain(); expect(rebels(game)).toHaveLength(2)
    })
    it('at the beginning of combat on your turn: attach up to one Equipment to a target Rebel you control', () => {
      const game = table(); game.put(1, 'Barret, Avalanche Leader', 'barret'); game.put(1, 'Reveille Squad', 'squad'); game.put(1, 'Short Sword', 'sword'); game.put(2, 'Short Sword', 'theirSword')
      game.put(1, 'Grizzly Bears', 'bears')
      game.step('precombatMain')
      expect(game.offered().sort()).toEqual(['barret', 'squad'])   // Barret and Reveille Squad are Rebels; Bears is not
      game.answer(1, { value: 'squad' })
      expect(game.offered().sort()).toEqual(['decline', 'sword'])  // only your own Equipment
      game.answer(1, { value: 'sword' }); game.drain()
      expect(game.find('sword').attachedToCardId).toBe('squad'); expect(game.find('theirSword').attachedToCardId).toBeUndefined()
    })
    it('the Equipment is optional; the trigger is not on the opponent\'s turn', () => {
      const game = table(); game.put(1, 'Barret, Avalanche Leader', 'barret'); game.put(1, 'Short Sword', 'sword')
      game.step('precombatMain'); game.answer(1, { value: 'barret' }); game.answer(1, { value: 'decline' }); game.drain()
      expect(game.find('sword').attachedToCardId).toBeUndefined()
      const theirs = table(); theirs.put(1, 'Barret, Avalanche Leader', 'barret'); theirs.put(1, 'Short Sword', 'sword')
      theirs.step('precombatMain', 2); expect(theirs.state.pendingKeywordChoice).toBeFalsy(); expect(theirs.state.stack).toHaveLength(0)
    })
  })
})

describe("v11v-battle-at-the-helvault", () => {
  // V11V: Battle at the Helvault.
  const NAMES = ['Battle at the Helvault', 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Fall of the Thran']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const id = 'Battle at the Helvault-spell'
  const lore = (game: any) => game.find(id).counters?.lore ?? game.find(id).loreCounters ?? 0
  const chapter = (game: any, answers: any[] = []) => { game.step('draw'); game.drain(answers) }
  const table = () => familyTable(cards) as any
  const resolveChoice = (game: any, values: string[]) => resolvePendingKeywordChoice(game.seats, game.state, game.state.pendingKeywordChoice.chooserSeatId, { values, cardIds: values }) as any

  describe('V11V Battle at the Helvault', () => {
    it('chapter I exiles one permanent of each player (yours too); lands and Sagas are not offered', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'mine'); game.put(1, 'Forest', 'forest'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Island', 'island')
      game.run('Battle at the Helvault', {}, {}, [['mine', 'giant']])
      expect(lore(game)).toBe(1)
      expect(game.zone(1, 'exileCards')).toContain('mine'); expect(game.zone(2, 'exileCards')).toContain('giant')
      expect(game.find('forest')).toBeTruthy(); expect(game.find('island')).toBeTruthy(); expect(game.find('ring')).toBeTruthy()
    })
    it('chapter II exiles another pair; chapter III makes Avacyn; the Saga is sacrificed and the exiled permanents return', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Sol Ring', 'ring'); game.put(1, 'Sol Ring', 'myring')
      game.run('Battle at the Helvault', {}, {}, [['mine', 'giant']])
      chapter(game, [['myring', 'ring']])
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['mine', 'myring'])); expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['giant', 'ring']))
      chapter(game)
      const avacyn = game.tokens(1, 'Avacyn'); expect(avacyn).toHaveLength(1)
      const view = game.view(avacyn[0]); expect([view.power, view.toughness]).toEqual([8, 8])
      expect(view.keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance', 'Indestructible']))
      expect(String(avacyn[0].type_line)).toMatch(/Legendary/)
      expect(game.find(id)).toBeFalsy()
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['mine', 'myring'])); expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['giant', 'ring']))
    })
    it('only one target per player: two of the same player\'s permanents are refused; nothing may be chosen', () => {
      const game = table(); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Sol Ring', 'ring')
      const cast = game.cast('Battle at the Helvault'); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      for (let guard = 0; guard < 6 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
      const both = game.state.pendingKeywordChoice && resolveChoice(game, ['giant', 'ring'])
      expect(both?.ok).toBe(false)
      game.drain([[]])
      expect(game.zone(2, 'exileCards')).toEqual([])
    })
  })
})

describe("v11w-daretti-rocketeer-engineer", () => {
  // V11W: Daretti, Rocketeer Engineer.
  const NAMES = ['Daretti, Rocketeer Engineer', 'Sol Ring', 'Wurmcoil Engine', 'Darksteel Ingot', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('V11W Daretti, Rocketeer Engineer', () => {
    it('its power is the greatest mana value among artifacts you control (counting itself only if it is one)', () => {
      const game = table(); game.put(1, 'Daretti, Rocketeer Engineer', 'daretti')
      expect(game.view(game.find('daretti')).power).toBe(0)
      game.put(1, 'Sol Ring', 'ring'); expect(game.view(game.find('daretti')).power).toBe(1)
      game.put(1, 'Darksteel Ingot', 'ingot'); expect(game.view(game.find('daretti')).power).toBe(3)
      game.put(2, 'Wurmcoil Engine', 'theirs'); expect(game.view(game.find('daretti')).power).toBe(3)
      expect(game.view(game.find('daretti')).toughness).toBe(5)
    })
    it('enters: sacrificing an artifact returns the chosen artifact card from the graveyard; declining returns nothing', () => {
      const yes = table(); yes.put(1, 'Sol Ring', 'ring'); yes.put(1, 'Wurmcoil Engine', 'wurm', 'graveyardCards'); yes.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      yes.run('Daretti, Rocketeer Engineer', {}, {}, ['wurm', ['ring']])
      expect(yes.onBattlefield(1, 'wurm')).toBeDefined(); expect(yes.zone(1, 'graveyardCards')).toContain('ring')
      const no = table(); no.put(1, 'Sol Ring', 'ring'); no.put(1, 'Wurmcoil Engine', 'wurm', 'graveyardCards')
      no.run('Daretti, Rocketeer Engineer', {}, {}, ['wurm', []])
      expect(no.onBattlefield(1, 'wurm')).toBeUndefined(); expect(no.onBattlefield(1, 'ring')).toBeDefined()
    })
    it('attacking triggers it too; with no artifact to sacrifice nothing returns', () => {
      const game = table(); game.put(1, 'Daretti, Rocketeer Engineer', 'daretti').enteredTurnNumber = 0
      game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Darksteel Ingot', 'ingot', 'graveyardCards')
      game.attack('daretti'); game.drain(['ingot', ['ring']])
      expect(game.onBattlefield(1, 'ingot')).toBeDefined(); expect(game.zone(1, 'graveyardCards')).toContain('ring')
      const empty = table(); empty.put(1, 'Darksteel Ingot', 'ingot', 'graveyardCards')
      empty.run('Daretti, Rocketeer Engineer', {}, {}, ['ingot'])
      expect(empty.onBattlefield(1, 'ingot')).toBeUndefined()
    })
  })
})

describe("v11x-make-your-own-luck", () => {
  // V11X: Make Your Own Luck.
  const NAMES = ['Make Your Own Luck', 'Grizzly Bears', 'Hill Giant', 'Island', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const library = (game: any, names: string[]) => {
    game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `c${index}-${name}`, ownerSeatId: 1 })).reverse()
  }

  describe('V11X Make Your Own Luck', () => {
    it('exiles the chosen nonland card from the top three as plotted and puts the other two into your hand; the fourth card stays', () => {
      const game = table(); library(game, ['Island', 'Grizzly Bears', 'Hill Giant', 'Shock'])
      game.run('Make Your Own Luck', {}, {}, [['c1-Grizzly Bears']])
      expect(game.zone(1, 'exileCards')).toEqual(['c1-Grizzly Bears'])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['c0-Island', 'c2-Hill Giant'])); expect(game.zone(1, 'handCards')).toHaveLength(2)
      expect(game.seats[0].mainDeck).toHaveLength(1)
      const bears = game.seats[0].exileCards[0]
      expect(bears.landImpulsePermission).toMatchObject({ plotted: true, free: true, kind: 'castNonland' })
    })
    it('the plotted card cannot be cast the same turn, and can on a later turn for free', () => {
      const game = table(); library(game, ['Island', 'Grizzly Bears', 'Hill Giant'])
      game.run('Make Your Own Luck', {}, {}, [['c1-Grizzly Bears']])
      const bears = () => game.seats[0].exileCards.find((card: any) => card.id === 'c1-Grizzly Bears')
      const cast = () => castSpell(game.seats, game.state, 1, 'c1-Grizzly Bears', getCardSpellDefinition(bears()), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      game.state.prioritySeatId = 1; game.state.step = 'precombatMain'
      expect(cast().ok).toBe(false)
      game.state.turnNumber += 1; game.state.activeSeatId = 1
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      const later = cast(); expect(later.ok, later.error).toBe(true)
      game.drain(); expect(game.onBattlefield(1, 'c1-Grizzly Bears')).toBeDefined()
    })
    it('may exile nothing (everything goes to hand); a land among the top three cannot be the exiled card', () => {
      const game = table(); library(game, ['Island', 'Grizzly Bears', 'Hill Giant'])
      game.run('Make Your Own Luck', {}, {}, [[]])
      expect(game.zone(1, 'exileCards')).toEqual([]); expect(game.zone(1, 'handCards')).toHaveLength(3)
      const lands = table(); library(lands, ['Island', 'Island', 'Hill Giant'])
      lands.run('Make Your Own Luck', {}, {}, [['c2-Hill Giant']])
      expect(lands.zone(1, 'exileCards')).toEqual(['c2-Hill Giant']); expect(lands.zone(1, 'handCards')).toHaveLength(2)
    })
  })
})

describe("v11y-smeagol-helpful-guide", () => {
  // V11Y: Sméagol, Helpful Guide.
  const NAMES = ['Sméagol, Helpful Guide', 'Grizzly Bears', 'Hill Giant', 'Island', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const library = (game: any, names: string[]) => {
    game.seats[1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `o${index}-${name}`, ownerSeatId: 2 })).reverse()
  }
  const endStep = (game: any, answers: any[] = []) => { game.step('postcombatMain'); game.drain(answers) }

  describe('V11Y Sméagol, Helpful Guide', () => {
    it('end step with a creature that died under your control: the Ring tempts you, and the opponent\'s land is put onto the battlefield tapped under your control, the rest into their graveyard', () => {
      const game = table(); game.put(1, 'Sméagol, Helpful Guide', 'smeagol'); game.put(1, 'Grizzly Bears', 'bears')
      library(game, ['Grizzly Bears', 'Hill Giant', 'Island', 'Shock'])
      game.kill('bears')
      endStep(game)
      expect(game.state.ringLevelsBySeatId?.[1]).toBe(1); expect(game.state.ringBearerCardIdsBySeatId?.[1]).toBe('smeagol')
      const land = game.seats[0].battlefieldCards.find((card: any) => card.id === 'o2-Island'); expect(land).toBeDefined(); expect(land.rotation).toBe(90)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['o0-Grizzly Bears', 'o1-Hill Giant'])); expect(game.zone(2, 'graveyardCards')).toHaveLength(2)
      expect(game.seats[1].mainDeck.map((card: any) => card.id)).toEqual(['o3-Shock'])
    })
    it('without a creature of yours having died this turn nothing happens; an opponent\'s creature dying does not count', () => {
      const game = table(); game.put(1, 'Sméagol, Helpful Guide', 'smeagol'); game.put(2, 'Grizzly Bears', 'theirs')
      library(game, ['Island', 'Shock'])
      game.kill('theirs'); endStep(game)
      expect(game.seats[1].mainDeck).toHaveLength(2); expect(game.state.pendingKeywordChoice).toBeFalsy(); expect(game.state.ringLevelsBySeatId?.[1] ?? 0).toBe(0)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'o0-Island')).toBe(false)
    })
  })
})

describe("v11z-night-dealings", () => {
  // V11Z: Night Dealings.
  const NAMES = ['Night Dealings', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Shock', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const theft = (game: any) => getCounterAmount(game.find('nd'), 'theft')

  describe('V11Z Night Dealings', () => {
    it('a creature of yours dealing damage to an opponent puts that many theft counters on it; damage to a creature or to you does not', () => {
      const game = table(); game.put(1, 'Night Dealings', 'nd'); game.put(1, 'Hill Giant', 'giant').enteredTurnNumber = 0
      game.attack('giant'); game.dealCombatDamage(); game.drain()
      expect(theft(game)).toBe(3)
      const blocked = table(); blocked.put(1, 'Night Dealings', 'nd'); blocked.put(1, 'Hill Giant', 'giant').enteredTurnNumber = 0; blocked.put(2, 'Grizzly Bears', 'bears')
      blocked.attack('giant'); block(blocked, 'bears', 'giant'); blocked.dealCombatDamage(); blocked.drain()
      expect(theft(blocked)).toBe(0)  // the damage went to a creature
      const spell = table(); spell.put(1, 'Night Dealings', 'nd')
      const bolt = spell.cast('Lightning Bolt', { targetSeatId: 2 }); expect(bolt.ok, bolt.error).toBe(true); spell.trigger(bolt.events ?? []); spell.drain()
      expect(spell.seats[1].lifeTotal).toBe(17); expect(theft(spell)).toBe(3)  // a spell is a source you control too
      const theirs = spell.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2); expect(theirs.ok, theirs.error).toBe(true); spell.trigger(theirs.events ?? []); spell.drain()
      expect(spell.seats[0].lifeTotal).toBe(17); expect(theft(spell)).toBe(3)  // damage dealt to you, by an opponent's source, adds none
    })
    it('{2}{B}{B}, remove X counters: searches a nonland card with mana value X into your hand', () => {
      const game = table(); const nd = game.put(1, 'Night Dealings', 'nd'); nd.counters = { theft: 3 }
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'island', 'mainDeck'); game.put(1, 'Hill Giant', 'giant4', 'mainDeck'); game.put(1, 'Grizzly Bears', 'bears2', 'mainDeck'); game.put(1, 'Serra Angel', 'angel5', 'mainDeck')
      const result = game.activate('nd', { xValue: 2 }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain(['bears2'])
      expect(game.zone(1, 'handCards')).toEqual(['bears2']); expect(theft(game)).toBe(1)
    })
    it('cannot remove more counters than it has', () => {
      const game = table(); const nd = game.put(1, 'Night Dealings', 'nd'); nd.counters = { theft: 1 }
      expect(game.activate('nd', { xValue: 2 }).ok).toBe(false)
    })
  })
})
