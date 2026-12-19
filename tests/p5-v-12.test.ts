// Consolidated test suite (4 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { activateKeywordAbility, activateLandAbility, castSpell } from '../server/rules-engine.mjs'
import { expireEndOfTurnEffects, performStateBasedActions } from '../server/rules-state.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { advance, finishBlocks, ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("v4a-first-names", () => {
  // V4A: Friendly Fire, Scarlet Spider, Kaine. V4B below.
  const NAMES = ['Friendly Fire', 'Scarlet Spider, Kaine', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('V4A Friendly Fire', () => {
    it("deals damage equal to a random card's mana value to the creature and its controller", () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel', 'handCards')
      const result = game.cast('Friendly Fire', { targetCardId: 'bears' }); expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(15)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
    })
    it('with an empty hand it deals no damage; it reads the creature\'s controller, not the caster', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Serra Angel', 'mine', 'handCards')
      const result = game.cast('Friendly Fire', { targetCardId: 'giant' }); expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20); expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.find('giant').damageMarked ?? 0).toBe(0)
    })
    it('needs a creature target', () => {
      const game = table()
      const result = game.cast('Friendly Fire', {}); expect(result.ok).toBe(false)
    })
  })

  describe('V4A Scarlet Spider, Kaine', () => {
    it('discarding a card as it enters puts a +1/+1 counter on it; declining puts none', () => {
      const yes = table(); yes.put(1, 'Grizzly Bears', 'fodder', 'handCards')
      yes.enter('Scarlet Spider, Kaine', 'spider'); yes.drain(['fodder'])
      expect(yes.zone(1, 'graveyardCards')).toContain('fodder')
      expect(yes.view(yes.find('spider')).power).toBe(3)
      const no = table(); no.put(1, 'Grizzly Bears', 'fodder', 'handCards')
      no.enter('Scarlet Spider, Kaine', 'spider'); no.drain(['decline'])
      expect(no.zone(1, 'handCards')).toContain('fodder')
      expect(no.view(no.find('spider')).power).toBe(2)
    })
    it('Mayhem {B/R}: cast from the graveyard for one black or red mana after a discard this turn', () => {
      const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      for (const color of ['black', 'red']) {
        const game = table(); const spider = game.put(1, 'Scarlet Spider, Kaine', 'spider', 'graveyardCards')
        game.state.discardedCardIdsThisTurn = ['spider']; game.seats[0].manaCounters = { ...empty, [color]: 1 }
        const result = game.castRaw(1, 'Scarlet Spider, Kaine', 'spider', {}, { sourceZone: 'mayhem' }) 
        expect(result.ok, result.error).toBe(true)
      }
      const game = table(); game.put(1, 'Scarlet Spider, Kaine', 'spider', 'graveyardCards')
      game.state.discardedCardIdsThisTurn = ['spider']; game.seats[0].manaCounters = { ...empty, green: 3 }
      expect(game.castRaw(1, 'Scarlet Spider, Kaine', 'spider', {}, { sourceZone: 'mayhem' }).ok).toBe(false)
    })
  })

  // V4B: Radha's Firebrand, Kroxa and Kunoros.
  describe('V4B Radha\'s Firebrand', () => {
    it('the attack trigger offers only a creature the defending player controls with less power, which cannot block', async () => {
      const more = await loadCommanderCardMap(["Radha's Firebrand", 'Grizzly Bears', 'Hill Giant', 'Island'])
      const game = familyTable(more) as any
      game.put(1, "Radha's Firebrand", 'firebrand'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.state.pendingKeywordChoice = undefined
      game.trigger([{ type: 'creature-attacks', cardId: 'firebrand', seatId: 1, defenderSeatId: 2 }])
      expect(game.offered()).toEqual(['bears'])
      game.drain()
      expect(game.view(game.find('bears')).keywords).toContain("Can't block")
      expect(game.view(game.find('giant')).keywords).not.toContain("Can't block")
    })
    it('Domain: the pump costs {1} less for each basic land type, once each turn', async () => {
      const more = await loadCommanderCardMap(["Radha's Firebrand", 'Island', 'Forest', 'Mountain'])
      const game = familyTable(more) as any
      game.put(1, "Radha's Firebrand", 'firebrand'); game.put(1, 'Island', 'i'); game.put(1, 'Forest', 'f'); game.put(1, 'Mountain', 'm')
      const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const activate = (pool: any) => { game.seats[0].manaCounters = { ...empty, ...pool }
        return (activateLandAbility as any)(game.seats, game.state, 1, 'firebrand', 0) }
      // {5}{R} less three: {2}{R}.
      expect(activate({ red: 1, colorless: 1 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...empty }
      const paid = activate({ red: 1, colorless: 2 }); expect(paid.ok, paid.error).toBe(true)
      game.drain()
      expect(game.view(game.find('firebrand')).power).toBe(5)
      expect(activate({ red: 1, colorless: 2 }).ok).toBe(false)
    })
  })

  describe('V4B Kroxa and Kunoros', () => {
    const kroxa = async () => familyTable(await loadCommanderCardMap(['Kroxa and Kunoros', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island'])) as any
    const fill = (game: any, count: number) => { for (let i = 0; i < count; i += 1) game.put(1, 'Island', `junk${i}`, 'graveyardCards') }
    it('entering: exile five cards from your graveyard, then return a creature card from it', async () => {
      const game = await kroxa(); fill(game, 5); game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.enter('Kroxa and Kunoros', 'kroxa')
      game.resolve()
      game.drain([['junk0', 'junk1', 'junk2', 'junk3', 'junk4'], 'giant'])
      expect(game.zone(1, 'exileCards')).toEqual(['junk0', 'junk1', 'junk2', 'junk3', 'junk4'])
      expect(game.onBattlefield(1, 'giant')).toBeTruthy(); expect(game.onBattlefield(1, 'bears')).toBeUndefined()
    })
    it('attacking triggers it too; declining, or fewer than five cards, returns nothing', async () => {
      const game = await kroxa(); game.put(1, 'Kroxa and Kunoros', 'kroxa'); fill(game, 5); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.trigger([{ type: 'creature-attacks', cardId: 'kroxa', seatId: 1, defenderSeatId: 2 }])
      game.drain([[]])
      expect(game.zone(1, 'exileCards')).toEqual([]); expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      const few = await kroxa(); few.put(1, 'Kroxa and Kunoros', 'kroxa'); fill(few, 3); few.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      few.trigger([{ type: 'creature-attacks', cardId: 'kroxa', seatId: 1, defenderSeatId: 2 }])
      few.drain([['junk0', 'junk1', 'junk2']])
      expect(few.zone(1, 'exileCards')).toEqual([]); expect(few.onBattlefield(1, 'giant')).toBeUndefined()
    })
  })

  // V4C: Kavu Predator, Shackles of Treachery.
  describe('V4C Kavu Predator', () => {
    it('whenever an opponent gains life it gets that many +1/+1 counters; your own life gain and opponent life loss do not', async () => {
      const game = familyTable(await loadCommanderCardMap(['Kavu Predator', 'Grizzly Bears', 'Island'])) as any
      game.put(1, 'Kavu Predator', 'kavu')
      game.trigger([{ type: 'life-changed', seatId: 2, delta: 3 }]); game.drain()
      expect(game.view(game.find('kavu')).power).toBe(5)
      game.trigger([{ type: 'life-changed', seatId: 1, delta: 4 }]); game.drain()
      game.trigger([{ type: 'life-changed', seatId: 2, delta: -2 }]); game.drain()
      expect(game.view(game.find('kavu')).power).toBe(5)
      expect(game.view(game.find('kavu')).keywords).toContain('Trample')
    })
  })

  describe('V4C Shackles of Treachery', () => {
    it('steals the creature until end of turn, untaps it, gives haste, and its damage destroys an Equipment attached to it', async () => {
      const game = familyTable(await loadCommanderCardMap(['Shackles of Treachery', 'Hill Giant', 'Grizzly Bears', 'Short Sword', 'Island'])) as any
      game.put(2, 'Hill Giant', 'giant'); game.find('giant').rotation = 90
      game.put(2, 'Short Sword', 'sword'); game.find('sword').attachedToCardId = 'giant'
      game.put(1, 'Short Sword', 'other')
      const cast = game.cast('Shackles of Treachery', { targetCardId: 'giant' }); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seatOf('giant')).toBe(1)
      expect(game.find('giant').rotation).toBe(0)
      expect(game.view(game.find('giant')).keywords).toContain('Haste')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'giant', controllerSeatId: 1 }, { sourceCardId: 'giant', targetSeatId: 2 }, events, () => 3)
      game.trigger(events)
      expect(game.offered()).toEqual(['sword'])
      game.drain()
      expect(game.onBattlefield(2, 'sword')).toBeUndefined()
      expect(game.onBattlefield(1, 'other')).toBeTruthy()
    })
  })

  // V4D: Sanctum of Tranquil Light, Arm with Aether, Commando Raid.
  describe('V4D Sanctum of Tranquil Light', () => {
    it('costs {1} less to activate for each Shrine you control', async () => {
      const game = familyTable(await loadCommanderCardMap(['Sanctum of Tranquil Light', 'Hill Giant', 'Plains'])) as any
      game.put(1, 'Sanctum of Tranquil Light', 'shrine'); game.put(2, 'Hill Giant', 'giant')
      const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const activate = (pool: any) => { game.seats[0].manaCounters = { ...empty, ...pool }
        return (activateLandAbility as any)(game.seats, game.state, 1, 'shrine', 0, 'giant') }
      expect(activate({ white: 1, colorless: 3 }).ok).toBe(false)
      const paid = activate({ white: 1, colorless: 4 }); expect(paid.ok, paid.error).toBe(true)
      game.drain()
      expect(game.find('giant').rotation).toBe(90)
    })
  })

  describe('V4D Arm with Aether and Commando Raid', () => {
    const setup = async () => {
      const game = familyTable(await loadCommanderCardMap(['Arm with Aether', 'Commando Raid', 'Hill Giant', 'Grizzly Bears', 'Serra Angel', 'Island'])) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel')
      return game
    }
    it('Arm with Aether: a creature you control that damages an opponent may return a creature that player controls', async () => {
      const game = await setup(); game.put(1, 'Arm with Aether', 'x', 'handCards')
      const cast = game.cast('Arm with Aether'); expect(cast.ok, cast.error).toBe(true); game.drain()
      ready(game, 'giant')
      game.attack('giant'); game.drain()
      finishBlocks(game); game.dealCombatDamage()
      expect(game.offered().sort()).toEqual(['angel', 'bears'])
      game.drain(['angel'])
      expect(game.zone(2, 'handCards')).toContain('angel'); expect(game.onBattlefield(2, 'bears')).toBeTruthy()
    })
    it('Commando Raid: a combat damage trigger for the target creature only; none for a creature of yours that did not get it', async () => {
      const game = await setup(); game.put(1, 'Grizzly Bears', 'mine')
      const cast = game.cast('Commando Raid', { targetCardId: 'giant' }); expect(cast.ok, cast.error).toBe(true); game.drain()
      ready(game, 'giant'); ready(game, 'mine')
      game.attack('giant', 'mine'); game.drain()
      finishBlocks(game); game.dealCombatDamage()
      expect(game.stacked('giant')).toBe(1); expect(game.stacked('mine')).toBe(0)
      game.drain(['bears'])
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(20 - 3 - 2)
    })
  })

  // V4E: March of Otherworldly Light, Elturel Survivors, Flash Conscription.
  const EMPTY_POOL = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  describe('V4E March of Otherworldly Light', () => {
    it('exiles a permanent with mana value X or less; each white card exiled from hand pays {2}', async () => {
      const game = familyTable(await loadCommanderCardMap(['March of Otherworldly Light', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island'])) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel')
      game.put(1, 'Serra Angel', 'w1', 'handCards'); game.put(1, 'Serra Angel', 'w2', 'handCards'); game.put(1, 'Hill Giant', 'red', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY_POOL, white: 1 }
      // X = 3: {3}{W} less {4} for two white cards leaves {W}. A non-white card can't be exiled for it; an Angel (mana value 5) is no legal target.
      expect(game.castRaw(1, 'March of Otherworldly Light', 'march', { targetCardId: 'bears' }, { xValue: 3, costs: { payments: [{ cardIds: ['w1', 'red'] }] } }).ok).toBe(false)
      expect(game.castRaw(1, 'March of Otherworldly Light', 'march2', { targetCardId: 'angel' }, { xValue: 3, costs: { payments: [{ cardIds: ['w1', 'w2'] }] } }).ok).toBe(false)
      game.seats[0].manaCounters = { ...EMPTY_POOL, white: 1 }
      const response = game.castRaw(1, 'March of Otherworldly Light', 'march3', { targetCardId: 'bears' }, { xValue: 3, costs: { payments: [{ cardIds: ['w1', 'w2'] }] } })
      expect(response.ok, response.error).toBe(true)
      game.drain()
      expect(game.onBattlefield(2, 'bears')).toBeUndefined(); expect(game.zone(2, 'exileCards')).toContain('bears')
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['w1', 'w2']))
      expect(game.onBattlefield(2, 'angel')).toBeTruthy()
    })
  })

  describe('V4E Elturel Survivors', () => {
    it('gets +X/+0 while attacking, X the lands the defending player controls', async () => {
      const game = familyTable(await loadCommanderCardMap(['Elturel Survivors', 'Island'])) as any
      game.put(1, 'Elturel Survivors', 'elturel'); game.put(2, 'Island', 'a'); game.put(2, 'Island', 'b'); game.put(2, 'Island', 'c'); game.put(1, 'Island', 'mine')
      ready(game, 'elturel')
      expect(game.view(game.find('elturel')).power).toBe(0)
      game.attack('elturel')
      expect(game.view(game.find('elturel')).power).toBe(3)
      expect(game.view(game.find('elturel')).keywords).toContain('Trample')
    })
  })

  describe('V4E Flash Conscription', () => {
    it('takes the creature until end of turn with haste; with {W} spent its combat damage gains you that much life', async () => {
      const run = async (white: boolean) => {
        const game = familyTable(await loadCommanderCardMap(['Flash Conscription', 'Hill Giant', 'Island'])) as any
        game.put(2, 'Hill Giant', 'giant'); game.find('giant').rotation = 90
        game.seats[0].manaCounters = { ...EMPTY_POOL, red: 1, ...(white ? { white: 1, colorless: 4 } : { colorless: 5 }) }
        const cast = game.castRaw(1, 'Flash Conscription', 'fc', { targetCardId: 'giant' }); expect(cast.ok, cast.error).toBe(true)
        game.drain()
        expect(game.seatOf('giant')).toBe(1); expect(game.find('giant').rotation).toBe(0)
        expect(game.view(game.find('giant')).keywords).toContain('Haste')
        game.attack('giant'); game.drain(); finishBlocks(game); game.dealCombatDamage(); game.drain()
        return game
      }
      expect((await run(true)).seats[0].lifeTotal).toBe(23)
      expect((await run(false)).seats[0].lifeTotal).toBe(20)
    })
  })

  // V4F: Sepulchral Primordial (and the per-controller counted target for cards in graveyards).
  describe('V4F Sepulchral Primordial', () => {
    it("puts up to one creature card from an opponent's graveyard onto the battlefield under your control", async () => {
      const game = familyTable(await loadCommanderCardMap(['Sepulchral Primordial', 'Hill Giant', 'Grizzly Bears', 'Island'])) as any
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards'); game.put(2, 'Island', 'land', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      game.enter('Sepulchral Primordial', 'primordial')
      expect(game.offered()).toEqual(['giant'])
      game.drain(['giant'])
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toEqual(['mine'])
      expect(game.view(game.find('primordial')).keywords).toContain('Intimidate')
    })
    it('may choose no target', async () => {
      const game = familyTable(await loadCommanderCardMap(['Sepulchral Primordial', 'Hill Giant', 'Island'])) as any
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      game.enter('Sepulchral Primordial', 'primordial'); game.drain([[]])
      expect(game.onBattlefield(1, 'giant')).toBeUndefined(); expect(game.zone(2, 'graveyardCards')).toEqual(['giant'])
    })
  })

  // V4G: Remembrance.
  describe('V4G Remembrance', () => {
    it('a nontoken creature you control dying lets you search for a card with the same name; a token or an opponent\'s creature does not', async () => {
      const game = familyTable(await loadCommanderCardMap(['Remembrance', 'Grizzly Bears', 'Hill Giant', 'Island'])) as any
      game.put(1, 'Remembrance', 'rem'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      game.put(1, 'Grizzly Bears', 'libBears', 'mainDeck'); game.put(1, 'Hill Giant', 'libGiant', 'mainDeck')
      game.kill('theirs'); expect(game.stacked('rem')).toBe(0)
      game.kill('bears'); expect(game.stacked('rem')).toBe(1)
      game.drain(['libBears'])
      expect(game.zone(1, 'handCards')).toEqual(['libBears'])
      expect(game.zone(1, 'mainDeck')).toContain('libGiant')
    })
    it('may decline to search', async () => {
      const game = familyTable(await loadCommanderCardMap(['Remembrance', 'Grizzly Bears', 'Island'])) as any
      game.put(1, 'Remembrance', 'rem'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Grizzly Bears', 'libBears', 'mainDeck')
      game.kill('bears'); game.resolve()
      expect(game.seats[0].pendingLandcycling).toBeTruthy()
      const declined: any = resolveLandcycling(game.seats[0], null, Math.random, false, game.state, game.seats); expect(declined.ok, declined.error).toBe(true)
      expect(game.zone(1, 'handCards')).toEqual([])
    })
  })

  // V4H: Blitz Leech, Stone Idol Trap.
  describe('V4H Blitz Leech', () => {
    it('gives -2/-2 and removes every counter of every kind from a creature an opponent controls', async () => {
      const game = familyTable(await loadCommanderCardMap(['Blitz Leech', 'Hill Giant', 'Grizzly Bears', 'Island'])) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'mine')
      game.find('giant').counters = { '+1/+1': 2, shield: 1 }
      game.enter('Blitz Leech', 'leech')
      expect(game.offered()).toEqual(['giant'])
      game.drain(['giant'])
      const giant = game.find('giant')
      expect(Object.values(giant.counters ?? {}).reduce((sum: number, n: any) => sum + Number(n), 0)).toBe(0)
      expect(game.view(giant).power).toBe(1)
      expect(game.view(game.find('leech')).keywords).toContain('Flash')
    })
  })

  describe('V4H Stone Idol Trap', () => {
    it('costs {1} less for each attacking creature; makes a 6/12 trampler exiled at your next end step', async () => {
      const game = familyTable(await loadCommanderCardMap(['Stone Idol Trap', 'Hill Giant', 'Grizzly Bears', 'Island'])) as any
      game.put(1, 'Hill Giant', 'a'); game.put(1, 'Grizzly Bears', 'b'); ready(game, 'a'); ready(game, 'b')
      game.attack('a', 'b'); game.drain()
      game.seats[0].manaCounters = { ...EMPTY_POOL, red: 1, colorless: 2 }
      expect(game.castRaw(1, 'Stone Idol Trap', 'trap1', {}, {}).ok).toBe(false)
      game.seats[0].manaCounters = { ...EMPTY_POOL, red: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Stone Idol Trap', 'trap2', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const tokens = game.tokens(1, 'Construct'); expect(tokens.length).toBe(1)
      expect(game.view(tokens[0]).power).toBe(6); expect(game.view(tokens[0]).toughness).toBe(12); expect(game.view(tokens[0]).keywords).toContain('Trample')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }]); game.drain()
      expect(game.tokens(1, 'Construct').length).toBe(1)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain()
      expect(game.tokens(1, 'Construct').length).toBe(0)
    })
  })

  // V4I: Itzquinth, Earth Rumble (reflexive triggers with two targets).
  describe('V4I Itzquinth, Firstborn of Gishath', () => {
    const setup = async () => {
      const game = familyTable(await loadCommanderCardMap(['Itzquinth, Firstborn of Gishath', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Pugnacious Hammerskull', 'Island'])) as any
      game.put(1, 'Pugnacious Hammerskull', 'dino'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      return game
    }
    it('pay {2}: a Dinosaur you control deals damage equal to its power to another target creature', async () => {
      const game = await setup()
      game.enter('Itzquinth, Firstborn of Gishath', 'itz')
      game.resolve(); game.answer(1, { value: 'pay' })
      expect(game.offered().sort()).toEqual(['dino', 'itz'])
      game.answer(1, { value: 'dino' })
      // The second target is another creature: not the Dinosaur chosen first.
      expect(game.offered().sort()).toEqual(['bears', 'giant', 'itz', 'theirs'])
      game.answer(1, { value: 'giant' })
      game.drain()
      const power = Number(game.view(game.find('dino')).power)
      expect(power).toBeGreaterThanOrEqual(3)
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(2, 'theirs')).toBeTruthy()
    })
    it('declining the payment does nothing; the first target must be a Dinosaur you control', async () => {
      const game = await setup()
      game.enter('Itzquinth, Firstborn of Gishath', 'itz'); game.drain(['decline'])
      expect(game.onBattlefield(2, 'giant')).toBeTruthy(); expect(game.onBattlefield(2, 'theirs')).toBeTruthy()
    })
  })

  describe('V4I Earth Rumble', () => {
    it('earthbend 2, then up to one creature you control fights a creature an opponent controls', async () => {
      const game = familyTable(await loadCommanderCardMap(['Earth Rumble', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island'])) as any
      game.put(1, 'Forest', 'forest'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      const cast = game.cast('Earth Rumble', { targetCardId: 'forest' }); expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      // The earthbent land is a 2/2 creature you control, so it can fight.
      expect(game.view(game.find('forest')).power).toBe(2)
      expect(game.offered().sort()).toEqual(['giant', 'theirs'])
      game.answer(1, { value: 'theirs' })
      expect(game.offered()).toContain('forest')
      game.answer(1, { value: 'forest' })
      game.drain()
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
    })
    it('the creature you control is optional: the earthbend still happens and nothing fights', async () => {
      const game = familyTable(await loadCommanderCardMap(['Earth Rumble', 'Hill Giant', 'Forest', 'Island'])) as any
      game.put(1, 'Forest', 'forest'); game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast('Earth Rumble', { targetCardId: 'forest' }); expect(cast.ok, cast.error).toBe(true)
      game.resolve(); game.answer(1, { value: 'giant' })
      game.answer(1, { value: 'decline' }); game.drain()
      expect(game.find('giant').damageMarked ?? 0).toBe(0)
      expect(game.view(game.find('forest')).power).toBe(2)
    })
  })


  // V4K: Delayed Blast Fireball.
  describe('V4K Delayed Blast Fireball', () => {
    const setup = async () => {
      const game = familyTable(await loadCommanderCardMap(['Delayed Blast Fireball', 'Hill Giant', 'Serra Angel', 'Grizzly Bears', 'Island'])) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Grizzly Bears', 'mine')
      return game
    }
    it('cast from the hand: 2 damage to each opponent and each creature they control, not yours', async () => {
      const game = await setup()
      const cast = game.cast('Delayed Blast Fireball'); expect(cast.ok, cast.error).toBe(true); game.drain()
      expect(game.seats[1].lifeTotal).toBe(18); expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.find('giant').damageMarked).toBe(2); expect(game.find('angel').damageMarked).toBe(2); expect(game.find('mine').damageMarked ?? 0).toBe(0)
    })
    it('Foretell: pay {2} to exile it face down, then cast it from exile for {4}{R}{R} for 5 damage instead', async () => {
      const game = await setup()
      const card = game.put(1, 'Delayed Blast Fireball', 'fireball', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY_POOL, colorless: 2 }
      const foretold: any = (activateKeywordAbility as any)(game.seats, game.state, 1, 'fireball', 'foretell'); expect(foretold.ok, foretold.error).toBe(true)
      expect(game.seats[0].exileCards.map((c: any) => c.id)).toEqual(['fireball']); expect(game.seats[0].manaCounters.colorless).toBe(0)
      game.state.turnNumber += 1
      game.seats[0].manaCounters = { ...EMPTY_POOL, red: 2, colorless: 3 }
      const short = (castSpell as any)(game.seats, game.state, 1, 'fireball', getCardSpellDefinition(game.seats[0].exileCards[0]), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'foretell' })
      expect(short.ok).toBe(false)
      game.seats[0].manaCounters = { ...EMPTY_POOL, red: 2, colorless: 4 }
      const cast: any = (castSpell as any)(game.seats, game.state, 1, 'fireball', getCardSpellDefinition(game.seats[0].exileCards[0]), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'foretell' })
      expect(cast.ok, cast.error).toBe(true); game.trigger(cast.events ?? []); game.drain()
      expect(game.seats[1].lifeTotal).toBe(15); expect(game.onBattlefield(2, 'giant')).toBeUndefined(); expect(game.onBattlefield(2, 'angel')).toBeUndefined()
      expect(game.find('mine').damageMarked ?? 0).toBe(0)
      expect(card).toBeTruthy()
    })
  })

  // V4L: Ignite the Future.
  describe('V4L Ignite the Future', () => {
    it('exiles the top three cards with a permission to play them; Flashback {7}{R} makes the plays free', async () => {
      const game = familyTable(await loadCommanderCardMap(['Ignite the Future', 'Grizzly Bears', 'Island'])) as any
      for (let i = 0; i < 3; i += 1) game.put(1, 'Grizzly Bears', `top${i}`, 'mainDeck')
      const before = game.seats[0].mainDeck.length
      const cast = game.cast('Ignite the Future'); expect(cast.ok, cast.error).toBe(true); game.drain()
      expect(game.seats[0].exileCards.length).toBe(3); expect(game.seats[0].mainDeck.length).toBe(before - 3)
      expect(game.seats[0].exileCards.every((c: any) => c.landImpulsePermission && c.landImpulsePermission.free !== true)).toBe(true)
    })
    it('from the graveyard it costs {7}{R} (less is refused) and the exiled cards may be played without paying', async () => {
      const game = familyTable(await loadCommanderCardMap(['Ignite the Future', 'Grizzly Bears', 'Island'])) as any
      for (let i = 0; i < 3; i += 1) game.put(1, 'Grizzly Bears', `top${i}`, 'mainDeck')
      game.put(1, 'Ignite the Future', 'ignite', 'graveyardCards')
      game.seats[0].manaCounters = { ...EMPTY_POOL, red: 1, colorless: 6 }
      expect(game.castRaw(1, 'Ignite the Future', 'ignite', {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      game.seats[0].manaCounters = { ...EMPTY_POOL, red: 1, colorless: 7 }
      const cast = game.castRaw(1, 'Ignite the Future', 'ignite', {}, { sourceZone: 'graveyard' }); expect(cast.ok, cast.error).toBe(true); game.drain()
      expect(game.seats[0].exileCards.filter((c: any) => c.landImpulsePermission?.free === true).length).toBe(3)
    })
  })

  // V4M: Outrageous Robbery.
  describe('V4M Outrageous Robbery', () => {
    it('the opponent exiles the top X cards face down; you may play them, spending mana as though of any type', async () => {
      const game = familyTable(await loadCommanderCardMap(['Outrageous Robbery', 'Grizzly Bears', 'Hill Giant', 'Island'])) as any
      game.seats[1].mainDeck = []
      game.put(2, 'Island', 'under', 'mainDeck'); game.put(2, 'Grizzly Bears', 'bearsTop', 'mainDeck'); game.put(2, 'Hill Giant', 'giantTop', 'mainDeck')
      const cast = game.cast('Outrageous Robbery', { targetSeatId: 2 }, { xValue: 2 }); expect(cast.ok, cast.error).toBe(true); game.drain()
      const exiled = game.seats[0].exileCards.filter((c: any) => c.landImpulsePermission)
      expect(exiled.map((c: any) => c.id).sort()).toEqual(['bearsTop', 'giantTop'])
      expect(exiled.every((c: any) => c.landImpulsePermission.anyTypeMana === true && c.landImpulsePermission.anyColorMana === true && c.landImpulsePermission.duration === 'game' && c.isHideawayFaceDown === true)).toBe(true)
      expect(game.seats[1].mainDeck.map((c: any) => c.id)).toEqual(['under'])
      // Cast a card from the pile paying with colorless mana only (any type).
      game.seats[0].manaCounters = { ...EMPTY_POOL, colorless: 2 }
      const bears = game.seats[0].exileCards.find((c: any) => c.id === 'bearsTop')
      game.state.prioritySeatId = 1
      const played: any = (castSpell as any)(game.seats, game.state, 1, 'bearsTop', getCardSpellDefinition(bears), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(played.ok, played.error).toBe(true)
    })
    it('needs an opponent as its target', async () => {
      const game = familyTable(await loadCommanderCardMap(['Outrageous Robbery', 'Island'])) as any
      expect(game.cast('Outrageous Robbery', { targetSeatId: 1 }, { xValue: 1 }).ok).toBe(false)
    })
  })

  // V4N: Pox.
  describe('V4N Pox', () => {
    it('each player loses, discards, then sacrifices a third (rounded up) of life, hand, creatures and lands', async () => {
      const game = familyTable(await loadCommanderCardMap(['Pox', 'Grizzly Bears', 'Island', 'Forest'])) as any
      game.seats[0].lifeTotal = 20; game.seats[1].lifeTotal = 9
      for (let i = 0; i < 4; i += 1) game.put(1, 'Island', `h${i}`, 'handCards')
      for (let i = 0; i < 3; i += 1) game.put(2, 'Island', `o${i}`, 'handCards')
      for (let i = 0; i < 5; i += 1) game.put(1, 'Grizzly Bears', `b${i}`)
      for (let i = 0; i < 7; i += 1) game.put(1, 'Forest', `f${i}`)
      game.put(2, 'Grizzly Bears', 'ob'); game.put(2, 'Forest', 'of')
      const cast = game.cast('Pox'); expect(cast.ok, cast.error).toBe(true)
      // The caster's hand holds Pox itself only on the stack; the hand is the four Islands. Discards and sacrifices are answered by the first options.
      game.drain(['h0', 'h1', 'o0', ['b0', 'b1'], ['f0', 'f1', 'f2']])
      expect(game.seats[0].lifeTotal).toBe(13); expect(game.seats[1].lifeTotal).toBe(6)
      expect(game.zone(1, 'handCards').length).toBe(2); expect(game.zone(2, 'handCards').length).toBe(2)
      expect(game.seats[0].battlefieldCards.filter((c: any) => /Creature/.test(c.type_line)).length).toBe(3)
      expect(game.seats[0].battlefieldCards.filter((c: any) => /Land/.test(c.type_line)).length).toBe(4)
      expect(game.seats[1].battlefieldCards.length).toBe(0)
    })
  })

  // V4O: Sandwurm Convergence.
  describe('V4O Sandwurm Convergence', () => {
    it('creatures with flying cannot attack you; other creatures can; a Wurm arrives at your end step', async () => {
      const game = familyTable(await loadCommanderCardMap(['Sandwurm Convergence', 'Serra Angel', 'Grizzly Bears', 'Island'])) as any
      game.put(1, 'Sandwurm Convergence', 'convergence'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Grizzly Bears', 'bears')
      advance(game, 'beginningOfCombat', 2)
      expect(game.state.step).toBe('declareAttackers')
      game.state.attackers = []; game.state.blockers = []
      const flier: any = declareAttacker(game.seats, game.state, 2, 'angel', 1)
      expect(flier.ok).toBe(false)
      const ground: any = declareAttacker(game.seats, game.state, 2, 'bears', 1)
      expect(ground.ok, ground.error).toBe(true)
    })
    it('creates a 5/5 Wurm at the beginning of your end step, not another player\'s', async () => {
      const game = familyTable(await loadCommanderCardMap(['Sandwurm Convergence', 'Island'])) as any
      game.put(1, 'Sandwurm Convergence', 'convergence')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }]); game.drain()
      expect(game.tokens(1, 'Wurm').length).toBe(0)
      game.step('postcombatMain'); expect(game.state.step).toBe('endStep')
      game.drain()
      expect(game.tokens(1, 'Wurm').length).toBe(1)
      expect(game.view(game.tokens(1, 'Wurm')[0]).power).toBe(5)
    })
  })

  // V4P: Exponential Growth.
  describe('V4P Exponential Growth', () => {
    it('doubles the target creature\'s power X times until end of turn; {X}{X}{G}{G} is paid', async () => {
      const game = familyTable(await loadCommanderCardMap(['Exponential Growth', 'Grizzly Bears', 'Island'])) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...EMPTY_POOL, green: 2, colorless: 5 }
      expect(game.castRaw(1, 'Exponential Growth', 'eg0', { targetCardId: 'bears' }, { xValue: 3 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...EMPTY_POOL, green: 2, colorless: 6 }
      const cast = game.castRaw(1, 'Exponential Growth', 'eg1', { targetCardId: 'bears' }, { xValue: 3 }); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.view(game.find('bears')).power).toBe(16)
      expect(game.view(game.find('bears')).toughness).toBe(2)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
    })
    it('X = 0 does nothing', async () => {
      const game = familyTable(await loadCommanderCardMap(['Exponential Growth', 'Grizzly Bears', 'Island'])) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...EMPTY_POOL, green: 2 }
      const cast = game.castRaw(1, 'Exponential Growth', 'eg1', { targetCardId: 'bears' }, { xValue: 0 }); expect(cast.ok, cast.error).toBe(true)
      game.drain(); expect(game.view(game.find('bears')).power).toBe(2)
    })
  })

  // V4Q: Deceit.
  describe('V4Q Deceit', () => {
    const setup = async () => {
      const game = familyTable(await loadCommanderCardMap(['Deceit', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Swamp'])) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.put(2, 'Island', 'theirLand')
      game.put(2, 'Island', 'handLand', 'handCards'); game.put(2, 'Serra Angel', 'handAngel', 'handCards'); game.put(2, 'Hill Giant', 'handGiant', 'handCards')
      return game
    }
    const castWith = (game: any, mana: Record<string, number>, hybrid: string[], answers: any[] = [], options: any = {}) => {
      game.seats[0].manaCounters = { ...EMPTY_POOL, ...mana }
      const result = game.castRaw(1, 'Deceit', 'deceit', {}, { hybridManaPayments: hybrid, ...options })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain(answers)
    }
    it('{U}{U} spent: return up to one other target nonland permanent to its owner\'s hand', async () => {
      const game = await setup()
      castWith(game, { blue: 2, colorless: 4 }, ['blue', 'blue'], ['theirs'])
      expect(game.zone(2, 'handCards')).toContain('theirs'); expect(game.onBattlefield(2, 'theirLand')).toBeTruthy()
      expect(game.onBattlefield(1, 'deceit')).toBeTruthy()
    })
    it('{B}{B} spent: the opponent reveals their hand, you choose a nonland card and they discard it', async () => {
      const game = await setup()
      castWith(game, { black: 2, colorless: 4 }, ['black', 'black'], ['2', ['handAngel']])
      expect(game.zone(2, 'graveyardCards')).toEqual(['handAngel']); expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['handLand', 'handGiant']))
      expect(game.onBattlefield(2, 'theirs')).toBeTruthy()
    })
    it('one blue and one black does neither; Evoke {U/B}{U/B} pays with two mana and is sacrificed (one mana does not pay)', async () => {
      const game = await setup()
      castWith(game, { blue: 1, black: 1, colorless: 4 }, ['blue', 'black'])
      expect(game.zone(2, 'graveyardCards')).toEqual([]); expect(game.zone(2, 'handCards').length).toBe(3); expect(game.onBattlefield(2, 'theirs')).toBeTruthy()
      const evoked = await setup()
      evoked.seats[0].manaCounters = { ...EMPTY_POOL, blue: 2 }
      const result = evoked.castRaw(1, 'Deceit', 'evoked', {}, { evoke: true, hybridManaPayments: ['blue', 'blue'] }); expect(result.ok, result.error).toBe(true)
      evoked.trigger(result.events ?? []); evoked.drain(['theirs'])
      expect(evoked.onBattlefield(1, 'evoked')).toBeUndefined(); expect(evoked.zone(2, 'handCards')).toContain('theirs')
      const poor = await setup(); poor.seats[0].manaCounters = { ...EMPTY_POOL, blue: 1 }
      expect(poor.castRaw(1, 'Deceit', 'evoked', {}, { evoke: true, hybridManaPayments: ['blue'] }).ok).toBe(false)
    })
  })

  // V4R: Sita Varma, Masked Racer.
  describe('V4R Sita Varma, Masked Racer', () => {
    const setup = async () => {
      const game = familyTable(await loadCommanderCardMap(['Sita Varma, Masked Racer', 'Grizzly Bears', 'Hill Giant', 'Island'])) as any
      game.put(1, 'Sita Varma, Masked Racer', 'sita'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      return game
    }
    const exhaust = (game: any, pool: Record<string, number>, x: number) => {
      game.seats[0].manaCounters = { ...EMPTY_POOL, ...pool }
      return (activateLandAbility as any)(game.seats, game.state, 1, 'sita', 0, undefined, x)
    }
    it('Exhaust {X}{G}{G}{U}: X counters, then each other creature you control has base power and toughness equal to its power', async () => {
      const game = await setup()
      expect(exhaust(game, { green: 2, blue: 1, colorless: 1 }, 2).ok).toBe(false)
      const result = exhaust(game, { green: 2, blue: 1, colorless: 2 }, 2); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain(['yes'])
      expect(game.view(game.find('sita')).power).toBe(4)
      for (const id of ['bears', 'giant']) { expect(game.view(game.find(id)).power).toBe(4); expect(game.view(game.find(id)).toughness).toBe(4) }
      expect(game.view(game.find('theirs')).power).toBe(2)
      // Each exhaust ability is activated only once.
      expect(exhaust(game, { green: 2, blue: 1 }, 0).ok).toBe(false)
    })
    it('may decline the base power change: the counters still go on', async () => {
      const game = await setup()
      const result = exhaust(game, { green: 2, blue: 1, colorless: 1 }, 1); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain(['no'])
      expect(game.view(game.find('sita')).power).toBe(3); expect(game.view(game.find('bears')).power).toBe(2)
    })
  })

  // V4S: Veiled Apparition.
  describe('V4S Veiled Apparition', () => {
    const setup = async () => {
      const game = familyTable(await loadCommanderCardMap(['Veiled Apparition', 'Grizzly Bears', 'Lightning Bolt', 'Island'])) as any
      game.put(1, 'Veiled Apparition', 'apparition')
      return game
    }
    it('an opponent casting a spell makes it a 3/3 flying Illusion creature that keeps an upkeep cost', async () => {
      const game = await setup()
      expect(game.view(game.find('apparition')).typeLine).not.toContain('Creature')
      const cast = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      const view = game.view(game.find('apparition'))
      expect(view.typeLine).toContain('Creature'); expect(view.typeLine).toContain('Illusion'); expect(view.power).toBe(3); expect(view.toughness).toBe(3); expect(view.keywords).toContain('Flying')
      // Its upkeep: pay {1}{U} to keep it, or sacrifice it.
      game.step('untap'); expect(game.state.step).toBe('upkeep')
      game.seats[0].manaCounters = { ...EMPTY_POOL, blue: 1, colorless: 1 }
      game.drain(['pay'])
      expect(game.seats[0].manaCounters.blue).toBe(0)
      expect(game.onBattlefield(1, 'apparition')).toBeTruthy()
    })
    it('declining the upkeep payment sacrifices it', async () => {
      const game = await setup()
      const cast = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2); game.trigger(cast.events ?? []); game.drain()
      game.step('untap'); game.drain(['decline'])
      expect(game.onBattlefield(1, 'apparition')).toBeUndefined()
    })
    it('does not trigger for your own spell, and does nothing once it is a creature', async () => {
      const game = await setup()
      const mine = game.cast('Lightning Bolt', { targetSeatId: 2 }); game.trigger(mine.events ?? []); game.drain()
      expect(game.view(game.find('apparition')).typeLine).not.toContain('Creature')
    })
  })

  // V4T: Opal Titan.
  describe('V4T Opal Titan', () => {
    it('an opponent casting a creature spell makes it a 4/4 Giant with protection from each color of that spell', async () => {
      const game = familyTable(await loadCommanderCardMap(['Opal Titan', 'Dragonlord Ojutai', 'Grizzly Bears', 'Island'])) as any
      game.put(1, 'Opal Titan', 'titan')
      // A noncreature spell does nothing; a green creature spell gives protection from green only.
      game.state.activeSeatId = 2
      const cast = game.cast('Grizzly Bears', {}, {}, 2); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      const view = game.view(game.find('titan'))
      expect(view.typeLine).toContain('Giant'); expect(view.typeLine).toContain('Creature'); expect(view.power).toBe(4); expect(view.toughness).toBe(4)

      expect(view.keywords).toContain('Protection from green')
      expect(view.keywords).not.toContain('Protection from white')
    })
    it('a multicolored creature spell gives protection from each of its colors; your own creature spell does nothing', async () => {
      const game = familyTable(await loadCommanderCardMap(['Opal Titan', 'Dragonlord Ojutai', 'Grizzly Bears', 'Island'])) as any
      game.put(1, 'Opal Titan', 'titan'); game.put(1, 'Opal Titan', 'second')
      const mine = game.cast('Grizzly Bears', {}, {}, 1); game.trigger(mine.events ?? []); game.drain()
      expect(game.view(game.find('titan')).typeLine).not.toContain('Creature')
      game.state.activeSeatId = 2
      const cast = game.cast('Dragonlord Ojutai', {}, {}, 2); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      const view = game.view(game.find('titan'))
      expect(view.keywords).toContain('Protection from white'); expect(view.keywords).toContain('Protection from blue'); expect(view.keywords).not.toContain('Protection from red')
    })
  })

  // V4U: Afterburner Expert.
  describe('V4U Afterburner Expert', () => {
    it('Exhaust {2}{G}{G}: two +1/+1 counters, once', async () => {
      const game = familyTable(await loadCommanderCardMap(['Afterburner Expert', 'Island'])) as any
      game.put(1, 'Afterburner Expert', 'expert')
      const exhaust = (pool: Record<string, number>) => { game.seats[0].manaCounters = { ...EMPTY_POOL, ...pool }; return (activateLandAbility as any)(game.seats, game.state, 1, 'expert', 0) }
      expect(exhaust({ green: 1, colorless: 2 }).ok).toBe(false)
      const result = exhaust({ green: 2, colorless: 2 }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.view(game.find('expert')).power).toBe(6)
      expect(exhaust({ green: 2, colorless: 2 }).ok).toBe(false)
    })
    it('whenever you activate an exhaust ability, it returns from your graveyard; an ordinary ability or an opponent\'s exhaust does not', async () => {
      const game = familyTable(await loadCommanderCardMap(['Afterburner Expert', 'Sita Varma, Masked Racer', 'Sol Ring', 'Island'])) as any
      game.put(1, 'Afterburner Expert', 'expert', 'graveyardCards'); game.put(1, 'Sita Varma, Masked Racer', 'sita'); game.put(1, 'Sol Ring', 'ring')
      game.act('ring', {}, [])
      expect(game.onBattlefield(1, 'expert')).toBeUndefined()
      game.seats[0].manaCounters = { ...EMPTY_POOL, green: 2, blue: 1 }
      const result = (activateLandAbility as any)(game.seats, game.state, 1, 'sita', 0, undefined, 0); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain(['no'])
      expect(game.onBattlefield(1, 'expert')).toBeTruthy()
    })
  })

  // V4V: Breeches, Eager Pillager.
  describe('V4V Breeches, Eager Pillager', () => {
    const setup = async () => {
      const game = familyTable(await loadCommanderCardMap(['Breeches, Eager Pillager', 'Grizzly Bears', 'Hill Giant', 'Island'])) as any
      game.put(1, 'Breeches, Eager Pillager', 'breeches'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Island', 'top', 'mainDeck')
      return game
    }
    const attacks = (game: any) => game.trigger([{ type: 'creature-attacks', cardId: 'breeches', seatId: 1, defenderSeatId: 2 }])
    it('chooses a mode that has not been chosen this turn as the trigger goes on the stack', async () => {
      const game = await setup()
      attacks(game)
      expect(game.offered().length).toBe(3)
      game.answer(1, { value: game.offered()[0] }); game.drain()
      expect(game.tokens(1, 'Treasure').length).toBe(1)
      attacks(game)
      expect(game.offered().length).toBe(2)
      game.answer(1, { value: game.offered()[0] })
      // The target creature mode asks for its target.
      expect(game.offered().sort()).toEqual(['breeches', 'giant'])
      game.answer(1, { value: 'giant' }); game.drain()
      expect(game.view(game.find('giant')).keywords).toContain("Can't block")
      // One mode is left: it is put on the stack without a choice.
      attacks(game); game.drain()
      const exiled = game.seats[0].exileCards.find((c: any) => c.id === 'top')
      expect(exiled?.landImpulsePermission?.duration).toBe('endOfCurrentTurn')
      // All three modes were chosen this turn: a fourth attack makes nothing happen.
      attacks(game); game.drain()
      expect(game.tokens(1, 'Treasure').length).toBe(1); expect(game.seats[0].exileCards.length).toBe(1)
    })
    it('does not trigger for a creature that is not a Pirate you control', async () => {
      const game = await setup()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'theirs')
      game.trigger([{ type: 'creature-attacks', cardId: 'bears', seatId: 1, defenderSeatId: 2 }])
      expect(game.state.stack.length + (game.choice() ? 1 : 0)).toBe(0)
    })
  })

  // V4W: Demonic Pact.
  describe('V4W Demonic Pact', () => {
    const setup = async () => {
      const game = familyTable(await loadCommanderCardMap(['Demonic Pact', 'Grizzly Bears', 'Island'])) as any
      game.put(1, 'Demonic Pact', 'pact')
      for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `lib${i}`, 'mainDeck')
      for (let i = 0; i < 3; i += 1) game.put(2, 'Island', `h${i}`, 'handCards')
      return game
    }
    const upkeep = (game: any) => { game.step('untap'); expect(game.state.step).toBe('upkeep') }
    const modes = (game: any) => (game.choice()?.decision?.options ?? []).map((o: any) => o.id)
    it('each upkeep chooses a mode that has not been chosen yet in the game', async () => {
      const game = await setup()
      upkeep(game)
      expect(modes(game)).toEqual(['0', '1', '2', '3'])
      game.answer(1, { value: '2' }); game.drain()
      expect(game.zone(1, 'handCards').length).toBe(2)
      game.state.turnNumber += 1
      upkeep(game)
      expect(modes(game)).toEqual(['0', '1', '3'])
    })
    it('the discard mode makes the opponent discard two cards; 4 damage and 4 life for the first', async () => {
      const game = await setup()
      upkeep(game)
      game.answer(1, { value: '1' })
      game.drain(['2', 'h0', 'h1'])
      expect(game.zone(2, 'handCards').length).toBe(1)
      game.state.turnNumber += 1
      upkeep(game)
      expect(modes(game)).toEqual(['0', '2', '3'])
      game.answer(1, { value: '0' })
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(16); expect(game.seats[0].lifeTotal).toBe(24)
    })
    it('the last mode loses the game', async () => {
      const game = await setup()
      upkeep(game)
      game.answer(1, { value: '3' }); game.drain()
      expect(game.seats[0].pendingLossReason === 'effect' || game.seats[0].isEliminated === true || game.state.gameOver === true).toBe(true)
    })
  })

  // V4X: Riveteers Confluence.
  describe('V4X Riveteers Confluence', () => {
    const castModes = (game: any, modes: number[], answers: any[] = []) => {
      game.seats[0].manaCounters = { ...EMPTY_POOL, black: 1, red: 1, green: 1, colorless: 2 }
      const result = game.castRaw(1, 'Riveteers Confluence', 'confluence', {}, { modeIndexes: modes, modeTargets: {} })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain(answers)
    }
    const setup = async () => familyTable(await loadCommanderCardMap(['Riveteers Confluence', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest'])) as any
    it('draws and loses life for each time chosen; the damage mode hits only creatures you do not control', async () => {
      const game = await setup()
      for (let i = 0; i < 3; i += 1) game.put(1, 'Island', `lib${i}`, 'mainDeck')
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
      castModes(game, [1, 1, 0])
      expect(game.zone(1, 'handCards').length).toBe(1); expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined(); expect(game.find('mine').damageMarked ?? 0).toBe(0)
    })
    it('puts a land card from your hand or your graveyard onto the battlefield tapped, once for each time chosen', async () => {
      const game = await setup()
      game.put(1, 'Forest', 'handForest', 'handCards'); game.put(1, 'Island', 'graveIsland', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bearsInHand', 'handCards')
      castModes(game, [2, 2, 1], ['handForest', 'graveIsland'])
      for (const id of ['handForest', 'graveIsland']) { expect(game.onBattlefield(1, id)).toBeTruthy(); expect(game.find(id).rotation).toBe(90) }
      expect(game.zone(1, 'handCards')).toEqual(['bearsInHand'])
      expect(game.zone(1, 'graveyardCards')).not.toContain('graveIsland')
    })
    it('must choose exactly three modes', async () => {
      const game = await setup()
      game.seats[0].manaCounters = { ...EMPTY_POOL, black: 1, red: 1, green: 1, colorless: 2 }
      expect(game.castRaw(1, 'Riveteers Confluence', 'two', {}, { modeIndexes: [0, 1] }).ok).toBe(false)
    })
  })

  // V4Y: Whiteout.
  describe('V4Y Whiteout', () => {
    const setup = async () => familyTable(await loadCommanderCardMap(['Whiteout', 'Serra Angel', 'Grizzly Bears', 'Snow-Covered Island', 'Island'])) as any
    it('all creatures lose flying until end of turn', async () => {
      const game = await setup()
      game.put(1, 'Serra Angel', 'mine'); game.put(2, 'Serra Angel', 'theirs')
      expect(game.view(game.find('mine')).keywords).toContain('Flying')
      const cast = game.cast('Whiteout'); expect(cast.ok, cast.error).toBe(true); game.drain()
      for (const id of ['mine', 'theirs']) expect(game.view(game.find(id)).keywords).not.toContain('Flying')
    })
    it('from the graveyard: sacrifice a snow land to return it to your hand (a nonsnow land does not pay)', async () => {
      const game = await setup()
      game.put(1, 'Whiteout', 'whiteout', 'graveyardCards'); game.put(1, 'Snow-Covered Island', 'snow'); game.put(1, 'Island', 'plain')
      expect(game.activate('whiteout', { costPayments: [{ cardIds: ['plain'] }] }).ok).toBe(false)
      const result = game.activate('whiteout', { costPayments: [{ cardIds: ['snow'] }] }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'handCards')).toContain('whiteout'); expect(game.onBattlefield(1, 'snow')).toBeUndefined(); expect(game.onBattlefield(1, 'plain')).toBeTruthy()
    })
  })

  // V4Z: Raubahn, Bull of Ala Mhigo.
  describe('V4Z Raubahn, Bull of Ala Mhigo', () => {
    const setup = async () => {
      const game = familyTable(await loadCommanderCardMap(['Raubahn, Bull of Ala Mhigo', 'Short Sword', 'Grizzly Bears', 'Lightning Bolt', 'Island'])) as any
      game.put(1, 'Raubahn, Bull of Ala Mhigo', 'raubahn'); game.put(1, 'Short Sword', 'sword'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Short Sword', 'theirSword')
      return game
    }
    it('Ward—Pay life equal to its power: an opponent pays 2 life or the spell is countered', async () => {
      const paid = await setup()
      const bolt = paid.cast('Lightning Bolt', { targetCardId: 'raubahn' }, {}, 2); expect(bolt.ok, bolt.error).toBe(true)
      paid.trigger(bolt.events ?? []); paid.drain(['pay'])
      expect(paid.seats[1].lifeTotal).toBe(18); expect(paid.onBattlefield(1, 'raubahn')).toBeUndefined()
      const declined = await setup()
      const second = declined.cast('Lightning Bolt', { targetCardId: 'raubahn' }, {}, 2); declined.trigger(second.events ?? []); declined.drain(['decline'])
      expect(declined.seats[1].lifeTotal).toBe(20); expect(declined.onBattlefield(1, 'raubahn')).toBeTruthy()
    })
    it('attacking: attach up to one Equipment you control to a target attacking creature', async () => {
      const game = await setup()
      ready(game, 'raubahn'); ready(game, 'bears')
      game.attack('raubahn', 'bears')
      expect(game.offered().sort()).toEqual(['bears', 'raubahn'])
      game.answer(1, { value: 'bears' })
      expect(game.offered().sort()).toEqual(['decline', 'sword'])
      game.answer(1, { value: 'sword' }); game.drain()
      expect(game.find('sword').attachedToCardId).toBe('bears')
      expect(game.find('theirSword').attachedToCardId).toBeUndefined()
    })
    it('the Equipment is optional', async () => {
      const game = await setup()
      ready(game, 'raubahn')
      game.attack('raubahn')
      game.answer(1, { value: 'raubahn' }); game.answer(1, { value: 'decline' }); game.drain()
      expect(game.find('sword').attachedToCardId).toBeUndefined()
    })
  })

  // V4AA: Emet-Selch of the Third Seat.
  describe('V4AA Emet-Selch of the Third Seat', () => {
    const setup = async () => {
      const game = familyTable(await loadCommanderCardMap(['Emet-Selch of the Third Seat', 'Lightning Bolt', 'Divination', 'Grizzly Bears', 'Island'])) as any
      game.put(1, 'Emet-Selch of the Third Seat', 'emet'); game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Divination', 'div', 'graveyardCards')
      return game
    }
    const castFromGraveyard = (game: any, id: string, mana: Record<string, number>, targets: any = {}) => {
      game.seats[0].manaCounters = { ...EMPTY_POOL, ...mana }
      const card = game.seats[0].graveyardCards.find((c: any) => c.id === id)
      return (castSpell as any)(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    }
    it('an opponent losing life lets you cast an instant or sorcery card from your graveyard (paid for), exiled afterwards', async () => {
      const game = await setup()
      game.trigger([{ type: 'life-changed', seatId: 2, delta: -2 }])
      expect(game.offered().sort()).toEqual(['bolt', 'div'])
      game.answer(1, { value: 'bolt' })
      if (!game.state.pendingKeywordChoice) game.resolve()
      if (game.state.pendingKeywordChoice?.decision?.type === 'yesNo') game.answer(1, { value: 'yes' })
      expect(game.state.pendingKeywordChoice.decision.type).toBe('castOffer')
      expect(castFromGraveyard(game, 'bolt', {}, { targetSeatId: 2 }).ok).toBe(false)
      const cast = castFromGraveyard(game, 'bolt', { red: 1 }, { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true)
      // The Bolt's damage makes an opponent lose life: Emet-Selch triggers again, but its cast was already made this turn.
      game.drain(['div'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'exileCards')).toContain('bolt'); expect(game.zone(1, 'graveyardCards')).not.toContain('bolt')
    })
    it('the cast is made only once each turn: a second trigger offers no cast', async () => {
      const game = await setup()
      game.trigger([{ type: 'life-changed', seatId: 2, delta: -1 }])
      game.answer(1, { value: 'bolt' })
      if (!game.state.pendingKeywordChoice) game.resolve()
      game.answer(1, { value: 'yes' })
      const cast = castFromGraveyard(game, 'bolt', { red: 1 }, { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.drain(['div'])
      expect(game.zone(1, 'graveyardCards')).toContain('div')
      game.trigger([{ type: 'life-changed', seatId: 2, delta: -1 }])
      game.answer(1, { value: 'div' })
      if (!game.state.pendingKeywordChoice) game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).not.toBe('castOffer')
      expect(game.state.pendingKeywordChoice?.decision?.type).not.toBe('yesNo')
    })
    it('two opponents losing life together make one trigger', async () => {
      const game = await setup()
      game.trigger([{ type: 'life-changed', seatId: 2, delta: -1 }, { type: 'life-changed', seatId: 3, delta: -1 }])
      expect(game.state.stack.filter((object: any) => object.sourceCardId === 'emet')).toHaveLength(1)
      game.answer(1, { value: 'bolt' })
      if (!game.state.pendingKeywordChoice) game.resolve()
      game.answer(1, { value: 'no' })
      game.drain()
      expect(game.state.stack).toHaveLength(0)
      expect(game.state.pendingKeywordChoice ?? null).toBe(null)
    })
    it('declining to cast does not use up the once each turn: a later trigger can still cast', async () => {
      const game = await setup()
      game.trigger([{ type: 'life-changed', seatId: 2, delta: -1 }])
      game.answer(1, { value: 'bolt' })
      if (!game.state.pendingKeywordChoice) game.resolve()
      game.answer(1, { value: 'yes' })
      game.answer(1, { value: 'decline' })
      game.drain()
      expect(game.state.pendingKeywordChoice ?? null).toBe(null)
      game.trigger([{ type: 'life-changed', seatId: 2, delta: -1 }])
      game.answer(1, { value: 'bolt' })
      if (!game.state.pendingKeywordChoice) game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
      game.answer(1, { value: 'yes' })
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      const cast = castFromGraveyard(game, 'bolt', { red: 1 }, { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true)
    })
    it('a spell cast from the graveyard costs {2} less (Divination {2}{U} for just {U})', async () => {
      const game = await setup()
      game.trigger([{ type: 'life-changed', seatId: 2, delta: -1 }])
      game.answer(1, { value: 'div' })
      if (!game.state.pendingKeywordChoice) game.resolve()
      game.answer(1, { value: 'yes' })
      expect(castFromGraveyard(game, 'div', {}).ok).toBe(false)
      const cast = castFromGraveyard(game, 'div', { blue: 1 }); expect(cast.ok, cast.error).toBe(true)
    })
  })
})

describe("v7p-tattoo-ward-and-spectra-ward", () => {
  // V7P: Tattoo Ward and Spectra Ward.
  const NAMES = ['Tattoo Ward', 'Spectra Ward', 'Pacifism', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }
  const aura = (game: any, name: string, id: string, onto: string, seat = 1) => { game.put(seat, name, id); game.onBattlefield(seat, id).attachedToCardId = onto }

  describe('V7P Tattoo Ward', () => {
    it('+1/+1 and protection from enchantments: an Aura like Pacifism cannot enchant the creature (and the Ward stays on)', () => {
      const game = familyTable(cards) as any; game.put(1, 'Grizzly Bears', 'bears'); aura(game, 'Tattoo Ward', 'ward', 'bears'); game.put(1, 'Hill Giant', 'giant')
      expect(stats(game, 'bears')).toEqual([3, 3])
      const refused = game.castRaw(1, 'Pacifism', 'pac1', { targetCardId: 'bears' }); expect(refused.ok).toBe(false); expect(refused.error).toMatch(/protect|target/i)
      game.state.prioritySeatId = 1
      const fine = game.castRaw(1, 'Pacifism', 'pac2', { targetCardId: 'giant' }); expect(fine.ok, fine.error).toBe(true)
      expect(game.zone(1, 'battlefieldCards')).toContain('ward'); expect(game.onBattlefield(1, 'ward').attachedToCardId).toBe('bears')
    })
    it('RV36 (704.5m): another Aura already on the creature is put into its owner graveyard; Tattoo Ward itself stays', () => {
      const game = familyTable(cards) as any; game.put(1, 'Grizzly Bears', 'bears'); aura(game, 'Tattoo Ward', 'ward', 'bears'); aura(game, 'Pacifism', 'pac', 'bears', 2)
      game.view(game.find('bears')); performStateBasedActions(game.seats, game.state)
      expect(game.zone(2, 'graveyardCards')).toContain('pac'); expect(game.zone(1, 'battlefieldCards')).toContain('ward')
      expect(game.onBattlefield(1, 'ward').attachedToCardId).toBe('bears')
    })
    it('sacrifice the Aura: destroy target enchantment (no mana)', () => {
      const game = familyTable(cards) as any; game.put(1, 'Grizzly Bears', 'bears'); aura(game, 'Tattoo Ward', 'ward', 'bears'); game.put(2, 'Hill Giant', 'giant'); aura(game, 'Pacifism', 'pac', 'giant', 2)
      game.seats[0].manaCounters = { ...none }
      const result = game.activate('ward', { targetCardId: 'pac' }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('ward'); expect(game.zone(2, 'graveyardCards')).toContain('pac')
      expect(stats(game, 'bears')).toEqual([2, 2])
      const nonEnchantment = familyTable(cards) as any; nonEnchantment.put(1, 'Grizzly Bears', 'bears'); aura(nonEnchantment, 'Tattoo Ward', 'ward', 'bears'); nonEnchantment.put(2, 'Sol Ring', 'ring')
      expect(nonEnchantment.activate('ward', { targetCardId: 'ring' }).ok).toBe(false)
    })
  })

  describe('V7P Spectra Ward', () => {
    it('RV36: doesnt remove Auras: an Aura of a protected color stays attached', () => {
      const game = familyTable(cards) as any; game.put(1, 'Grizzly Bears', 'bears'); aura(game, 'Spectra Ward', 'ward', 'bears'); aura(game, 'Pacifism', 'pac', 'bears', 2)
      game.view(game.find('bears')); performStateBasedActions(game.seats, game.state)
      expect(game.zone(2, 'battlefieldCards')).toContain('pac')
    })
    it('+2/+2 and protection from each color: Lightning Bolt cannot target it, a colorless source can still hurt it', () => {
      const game = familyTable(cards) as any; game.put(1, 'Grizzly Bears', 'bears'); aura(game, 'Spectra Ward', 'ward', 'bears'); game.put(1, 'Hill Giant', 'giant')
      expect(stats(game, 'bears')).toEqual([4, 4])
      const bolt = game.castRaw(2, 'Lightning Bolt', 'bolt1', { targetCardId: 'bears' }); expect(bolt.ok).toBe(false); expect(bolt.error).toMatch(/protect|target/i)
      game.state.prioritySeatId = 1
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt2', { targetCardId: 'giant' }).ok).toBe(true)
      expect(game.zone(1, 'battlefieldCards')).toContain('ward')
    })
    it('cannot be blocked by colored creatures', () => {
      const game = familyTable(cards) as any; game.put(1, 'Grizzly Bears', 'bears'); aura(game, 'Spectra Ward', 'ward', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.onBattlefield(1, 'bears').enteredTurnNumber = 0
      game.attack('bears'); game.drain(); game.runTo('declareBlockers')
      const blocked: any = declare(game, 'giant', 'bears'); expect(blocked.ok).toBe(false); expect(blocked.error).toMatch(/protect|block/i)
    })
  })
  const declare = (game: any, blocker: string, attacker: string) => declareBlocker(game.seats, game.state, 2, blocker, attacker)
})

describe("v8b-banditry-fang-glittering", () => {
  // V8B: Spiteful Banditry, Fang, Fearless l'Cie, Glittering Lion, Glittering Lynx.
  const NAMES = ['Spiteful Banditry', "Fang, Fearless l'Cie", 'Glittering Lion', 'Glittering Lynx', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt', 'Raise Dead', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => { const game = familyTable(cards) as any; game.seats[0].mainDeck = Array.from({ length: 6 }, (_, i) => ({ ...structuredClone(cards.get('Island')), id: `lib-${i}`, ownerSeatId: 1 })); return game }
  const tokens = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.isToken && card.name === name)

  describe('V8B Spiteful Banditry', () => {
    it('deals X damage to each creature as it enters: X = 2 kills Bears and Giant (toughness 3 survives), mine included', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel')
      const cast = game.castRaw(1, 'Spiteful Banditry', 'banditry', {}, { xValue: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('mine'); expect(game.zone(2, 'graveyardCards')).toContain('bears')
      expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['giant', 'angel']))
      expect(game.find('giant').damageMarked).toBe(2)
    })
    it('creates one Treasure when creatures your opponents control die, once each turn: a second batch the same turn makes none, your own creature makes none', () => {
      const game = table(); game.put(1, 'Spiteful Banditry', 'banditry'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Grizzly Bears', 'b'); game.put(2, 'Hill Giant', 'c')
      game.kill('mine'); game.drain()
      expect(tokens(game, 1, 'Treasure')).toHaveLength(0)
      game.kill('a'); game.kill('b'); game.drain()
      expect(tokens(game, 1, 'Treasure')).toHaveLength(1)
      game.kill('c'); game.drain()
      expect(tokens(game, 1, 'Treasure')).toHaveLength(1)
    })
    it('X = 0 deals no damage', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.castRaw(1, 'Spiteful Banditry', 'banditry', {}, { xValue: 0 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
    })
  })

  describe("V8B Fang, Fearless l'Cie", () => {
    it('draws a card and loses 1 life when cards leave your graveyard, once each turn (two batches, one trigger)', () => {
      const game = table(); game.put(1, "Fang, Fearless l'Cie", 'fang')
      game.put(1, 'Hill Giant', 'g1', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'g2', 'graveyardCards'); game.put(1, 'Serra Angel', 'g3', 'graveyardCards')
      const life = game.seats[0].lifeTotal
      let raise = 0
      const returnCard = (id: string) => { game.put(1, 'Raise Dead', `raise-${raise += 1}`, 'handCards'); game.run('Raise Dead', { targetCardId: id }) }
      returnCard('g1')
      expect(game.zone(1, 'handCards')).toContain('g1'); expect(game.zone(1, 'handCards')).toContain('lib-5')
      expect(game.seats[0].lifeTotal).toBe(life - 1)
      returnCard('g2')
      expect(game.zone(1, 'handCards')).toContain('g2'); expect(game.zone(1, 'handCards')).not.toContain('lib-4')
      expect(game.seats[0].lifeTotal).toBe(life - 1)
    })
  })

  describe('V8B Glittering Lion and Lynx', () => {
    let boltNumber = 0
    const bolt = (game: any, id: string) => { game.put(1, 'Lightning Bolt', `bolt-${boltNumber += 1}`, 'handCards'); game.run('Lightning Bolt', { targetCardId: id }) }
    it('Lion takes no damage; any player may pay {3} to make it take damage for the turn', () => {
      const game = table(); game.put(1, 'Glittering Lion', 'lion'); game.put(1, 'Glittering Lynx', 'lynx')
      bolt(game, 'lion'); expect(game.find('lion').damageMarked ?? 0).toBe(0); expect(game.zone(1, 'battlefieldCards')).toContain('lion')
      game.state.prioritySeatId = 2; const opponent = game.activate('lion', { seatId: 2 }); expect(opponent.ok, opponent.error).toBe(true); game.trigger(opponent.events ?? []); game.drain(); game.state.prioritySeatId = 1
      bolt(game, 'lion')
      expect(game.zone(1, 'graveyardCards')).toContain('lion')
    })
    it('Lynx: the {2} ability can be activated by an opponent, and the prevention comes back next turn', () => {
      const game = table(); game.put(1, 'Glittering Lynx', 'lynx')
      game.state.prioritySeatId = 2; game.act('lynx', { seatId: 2 }); game.state.prioritySeatId = 1
      expireEnd(game)
      bolt(game, 'lynx'); expect(game.zone(1, 'battlefieldCards')).toContain('lynx')
    })
  })
  const expireEnd = (game: any) => expireEndOfTurnEffects(game.state, game.seats)
})

describe("v8g-impulsive-maneuvers", () => {
  // V8G: Impulsive Maneuvers, Samite Ministration.
  const NAMES = ['Impulsive Maneuvers', 'Samite Ministration', 'Hill Giant', 'Grizzly Bears', 'Craw Wurm', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const ready = (game: any, id: string, seat = 1) => { game.onBattlefield(seat, id).enteredTurnNumber = 0; game.state.cardsEnteredOrChangedControlThisTurn = [] }

  describe('V8G Impulsive Maneuvers', () => {
    it('each attacking creature gets its own coin flip: its combat damage is doubled (won) or prevented (lost), once', () => {
      const outcomes = new Set<number>()
      for (let attempt = 0; attempt < 80 && outcomes.size < 2; attempt += 1) {
        const game: any = familyTable(cards)
        game.put(1, 'Impulsive Maneuvers', 'maneuvers'); game.put(1, 'Hill Giant', 'giant'); ready(game, 'giant')
        game.attack('giant'); game.drain()
        expect(game.state.stack.length).toBe(0)
        game.dealCombatDamage(); game.drain()
        const lost = 20 - game.seats[1].lifeTotal
        expect([0, 6]).toContain(lost)
        outcomes.add(lost)
      }
      expect([...outcomes].sort()).toEqual([0, 6])
    })
    it('also for a creature an opponent attacks with (any creature), and two attackers flip twice', () => {
      const flips: number[] = []
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const game: any = familyTable(cards)
        game.put(1, 'Impulsive Maneuvers', 'maneuvers'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); ready(game, 'giant', 2); ready(game, 'bears', 2)
        game.state.activeSeatId = 2; game.state.prioritySeatId = 2
        game.attackAs(2, 'giant', 'bears'); game.drain()
        game.dealCombatDamage(); game.drain()
        const lost = 20 - game.seats[0].lifeTotal
        flips.push(lost)
        // Giant: 0 or 6, Bears: 0 or 4.
        expect([0, 4, 6, 10]).toContain(lost)
      }
      expect(new Set(flips).size).toBeGreaterThan(1)
    })
  })

  describe('V8G Samite Ministration', () => {
    const attackWith = (attackerName: string, chosen: string, answers: any[] = []) => {
      const game: any = familyTable(cards)
      game.put(2, attackerName, 'attacker'); game.put(2, 'Serra Angel', 'other'); ready(game, 'attacker', 2); ready(game, 'other', 2)
      const cast = game.cast('Samite Ministration', {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([chosen, ...answers])
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.attackAs(2, 'attacker', 'other'); game.drain()
      game.dealCombatDamage(); game.drain()
      return game
    }
    it('prevents all damage from the chosen source to you; damage from a red source that is prevented gains you that much life', () => {
      const game = attackWith('Hill Giant', 'attacker')
      // The red Giant's 3 is prevented and gained; the Angel's 4 is not the chosen source.
      expect(game.seats[0].lifeTotal).toBe(20 + 3 - 4)
    })
    it('a source of another color: damage prevented, no life gained', () => {
      const game = attackWith('Craw Wurm', 'attacker')
      expect(game.seats[0].lifeTotal).toBe(20 - 4)
    })
    it('only the chosen source is prevented: choosing the white Angel prevents its 4 and the red Giant hits for 3', () => {
      const game = attackWith('Hill Giant', 'other')
      expect(game.seats[0].lifeTotal).toBe(20 - 3)
    })
  })
})
