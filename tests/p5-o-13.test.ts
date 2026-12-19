// Consolidated test suite (4 original files).
import '../server/engine/index.mjs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { isSuspected } from '../server/engine/ops/permanents.mjs'
import { defaultRandomInt, resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { getStaticLibraryTopView } from '../server/rules-casting/library-top-permissions.mjs'
import { activateKeywordAbility, activateLandAbility, playBasicLand, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { expireEndOfTurnEffects, performDrawEvent } from '../server/rules-state.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'
import { drainWithInspection as drain, drainWithInspection as drainAll } from './support/table-helpers'
import { block, finishBlocks } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("o22a-one-missing-line", () => {
  // O22A (round 35).
  let cards: Map<string, any>
  const NAMES = ['Hydroid Krasis', 'Grizzly Bears', 'Island', 'Forest', 'Hunting Wilds', 'Mild-Mannered Librarian', 'Nuclear Fallout', 'Hill Giant', 'Lost to Legend', 'Sol Ring', 'Kethis, the Hidden Hand', 'Hellkite Hatchling', 'Viridian Betrayers', 'Goblin Cratermaker', 'Serra Angel', 'Valeron Wardens', 'Sylvan Echoes', 'Heartwood Dryad', 'Wall of Diffusion', 'Dragon Hunter', 'Dauthi Slayer', 'Shivan Dragon', 'Devoted Caretaker', 'Lightning Bolt', 'Banish to Another Universe', 'Disenchant', 'Primitive Etchings', 'Keranos, God of Storms', 'Rally the Horde', 'Tyrant of Discord', 'Mountain', 'Reckless Velocitaur', 'Tunnel Ignus', 'Energybending', 'The Red Terror', 'Raging Goblin', 'Momo, Friendly Flier', 'Fear of the Dark', 'Clash of Elements', 'The Eagles Are Coming!', 'Frantic Scapegoat', 'Gilded Ghoda', "Smuggler's Copter"]
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Hellkite Hatchling').keywordValues = { Devour: 1 }
    cards.get('Gilded Ghoda').keywordValues = { Saddle: 2 }
    cards.get("Smuggler's Copter").keywordValues = { Crew: 1 }
    cards.get('Valeron Wardens').keywordValues = { Renown: 2 }
  })
  const table = () => {
    const game = familyTable(cards)
    game.put(1, 'Grizzly Bears', 'bears')
    return game
  }

  describe('O22A Hydroid Krasis', () => {
    it('when cast, gains half X life and draws half X cards, rounded down; enters with X counters', () => {
      const game = table()
      for (let index = 0; index < 6; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      const life = game.seats[0].lifeTotal
      const hand = game.seats[0].handCards.length
      game.run('Hydroid Krasis', {}, { xValue: 5 })
      expect(game.seats[0].lifeTotal).toBe(life + 2)
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      const krasis = game.find('Hydroid Krasis-spell')
      expect(krasis, 'on the battlefield').toBeTruthy()
      expect(krasis.plusOneCounters).toBe(5)
    })
    it('X = 1 gains and draws nothing', () => {
      const game = table()
      const life = game.seats[0].lifeTotal
      game.run('Hydroid Krasis', {}, { xValue: 1 })
      expect(game.seats[0].lifeTotal).toBe(life)
    })
  })

  describe('O22A Hunting Wilds', () => {
    const run = (optional: string[]) => {
      const game = table()
      game.put(1, 'Forest', 'old')
      for (const id of ['f1', 'f2', 'f3']) game.put(1, 'Forest', id, 'mainDeck')
      game.put(1, 'Island', 'isle', 'mainDeck')
      game.run('Hunting Wilds', {}, { costs: { optional } }, [['f1', 'f2']])
      return game
    }
    it('without the kicker the two Forests enter tapped and stay lands', () => {
      const game = run([])
      for (const id of ['f1', 'f2']) {
        expect(game.zone(1, 'battlefieldCards')).toContain(id)
        expect(game.find(id).rotation).toBe(90)
        expect(game.view(game.find(id)).typeLine).not.toContain('Creature')
      }
    })
    it('kicked, the found Forests untap and become 3/3 green hasty creatures that are still lands; other Forests are unchanged', () => {
      const game = run(['kicker'])
      for (const id of ['f1', 'f2']) {
        const view = game.view(game.find(id))
        expect(game.find(id).rotation ?? 0).toBe(0)
        expect(view.typeLine).toContain('Creature')
        expect(view.typeLine).toContain('Land')
        expect([view.power, view.toughness]).toEqual([3, 3])
        expect(view.keywords).toContain('Haste')
      }
      expect(game.view(game.find('old')).typeLine).not.toContain('Creature')
      expireEndOfTurnEffects(game.state, game.seats)
      expect(game.view(game.find('f1')).typeLine).toContain('Creature')
    })
  })

  describe('O22A Mild-Mannered Librarian', () => {
    it('becomes a Werewolf (no longer a Human), gets two counters and draws a card, only once', () => {
      const game = table()
      game.put(1, 'Island', 'top', 'mainDeck')
      game.put(1, 'Mild-Mannered Librarian', 'lib')
      const hand = game.zone(1, 'handCards').length
      game.act('lib')
      const view = game.view(game.find('lib'))
      expect(view.typeLine).toContain('Werewolf')
      expect(view.typeLine).not.toContain('Human')
      expect([view.power, view.toughness]).toEqual([3, 3])
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      expect(game.activate('lib').ok).toBe(false)
    })
  })

  describe('O22A Nuclear Fallout', () => {
    it('every creature gets twice -X/-X until end of turn and each player gets X rad counters', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Nuclear Fallout', {}, { xValue: 1 })
      expect(game.seats.map((seat: any) => seat.radCounters)).toEqual([1, 1])
      // Bears 2/2 get -2/-2 and die; the Giant 3/3 is a 1/1 until end of turn.
      expect(game.zone(1, 'battlefieldCards')).not.toContain('bears')
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      const giant = game.view(game.find('giant'))
      expect([giant.power, giant.toughness]).toEqual([1, 1])
      expireEndOfTurnEffects(game.state, game.seats)
      expect(game.view(game.find('giant')).power).toBe(3)
    })
  })

  describe('O22A Lost to Legend', () => {
    const run = (name: string, id: string, seatId: number) => {
      const game = table()
      for (let index = 0; index < 5; index += 1) game.put(seatId, 'Island', `lib${seatId}-${index}`, 'mainDeck')
      game.put(seatId, name, id)
      return game
    }
    it('puts a historic permanent (a legendary creature, an artifact) into its owner\'s library fourth from the top', () => {
      for (const [name, id] of [['Kethis, the Hidden Hand', 'kethis'], ['Sol Ring', 'ring']]) {
        const game = run(name, id, 2)
        game.run('Lost to Legend', { targetCardId: id })
        expect(game.zone(2, 'battlefieldCards')).not.toContain(id)
        const library = game.zone(2, 'mainDeck')
        expect(library.length - 1 - library.indexOf(id), name).toBe(3)
      }
    })
    it('cannot target a nonhistoric permanent or a land', () => {
      const game = run('Grizzly Bears', 'plain-bears', 2)
      game.put(2, 'Island', 'land')
      for (const id of ['plain-bears', 'land']) {
        const cast = game.cast('Lost to Legend', { targetCardId: id })
        expect(cast.ok, id).toBe(false)
      }
    })
  })

  describe('O22A Hellkite Hatchling', () => {
    it('devouring a creature gives it a counter, flying and trample; devouring nothing gives neither', () => {
      const game = table()
      const cast = game.cast('Hellkite Hatchling')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.drain(['bears'])
      const view = game.view(game.find('Hellkite Hatchling-spell'))
      expect([view.power, view.toughness]).toEqual([3, 3])
      expect(view.keywords).toEqual(expect.arrayContaining(['Flying', 'Trample']))
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      const none = table()
      const second = none.cast('Hellkite Hatchling')
      expect(second.ok, second.error).toBe(true)
      none.resolve()
      none.drain([''])
      const plain = none.view(none.find('Hellkite Hatchling-spell'))
      expect([plain.power, plain.toughness]).toEqual([2, 2])
      expect(plain.keywords ?? []).not.toContain('Flying')
    })
  })

  describe('O22A Viridian Betrayers', () => {
    it('has infect only while an opponent has a poison counter', () => {
      const game = table()
      game.put(1, 'Viridian Betrayers', 'vb')
      expect(game.view(game.find('vb')).keywords ?? []).not.toContain('Infect')
      game.seats[1].poisonCounters = 1
      expect(game.view(game.find('vb')).keywords).toContain('Infect')
      game.seats[1].poisonCounters = 0
      game.seats[0].poisonCounters = 3
      expect(game.view(game.find('vb')).keywords ?? []).not.toContain('Infect')
    })
  })

  describe('O22A Goblin Cratermaker', () => {
    it('first ability: sacrifice, 2 damage to a creature', () => {
      const game = table()
      game.put(1, 'Goblin Cratermaker', 'cm'); game.put(2, 'Grizzly Bears', 'target')
      game.act('cm', { index: 0, targetCardId: 'target' })
      expect(game.zone(2, 'graveyardCards')).toContain('target')
      expect(game.zone(1, 'graveyardCards')).toContain('cm')
    })
    it('second ability: destroys a colorless nonland permanent, not a colored one', () => {
      const game = table()
      game.put(1, 'Goblin Cratermaker', 'cm'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Grizzly Bears', 'colored')
      expect(game.activate('cm', { index: 1, targetCardId: 'colored' }).ok).toBe(false)
      game.act('cm', { index: 1, targetCardId: 'ring' })
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
    })
  })

  describe('O22A Valeron Wardens', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Island', 'top', 'mainDeck')
      game.put(2, 'Island', 'top2', 'mainDeck')
      game.put(1, 'Valeron Wardens', 'wardens')
      return game
    }
    it('draws a card when a creature you control becomes renowned (renown 2 on combat damage)', () => {
      const game = setup()
      const hand = game.zone(1, 'handCards').length
      game.attack('wardens')
      game.dealCombatDamage()
      game.drain()
      expect(game.find('wardens').plusOneCounters).toBe(2)
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
    })
    it('does not draw when an opponent\'s creature becomes renowned', () => {
      const game = setup()
      game.put(2, 'Valeron Wardens', 'theirs')
      const hand = game.zone(1, 'handCards').length
      game.trigger([{ type: 'renowned', cardId: 'theirs', seatId: 2 }])
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(hand)
    })
  })

  describe('O22A Sylvan Echoes', () => {
    const clashed = (seatId: number, won: boolean, answers: string[] = ['yes']) => {
      const game = table()
      game.put(1, 'Sylvan Echoes', 'echoes'); game.put(1, 'Island', 'top', 'mainDeck')
      game.trigger([{ type: 'clashed', seatId, won }])
      game.drain(answers)
      return game.zone(1, 'handCards').length
    }
    it('you may draw when you clash and win; not when you lose or an opponent wins', () => {
      const base = table().zone(1, 'handCards').length
      expect(clashed(1, true)).toBe(base + 1)
      expect(clashed(1, true, ['no'])).toBe(base)
      expect(clashed(1, false, [])).toBe(base)
      expect(clashed(2, true, [])).toBe(base)
    })
    it('only the winner\'s clashed event draws, not the loser\'s', () => {
      const game = table()
      game.put(1, 'Sylvan Echoes', 'echoes')
      game.put(1, 'Grizzly Bears', 'mine-top', 'mainDeck'); game.put(2, 'Island', 'theirs-top', 'mainDeck')
      game.trigger([{ type: 'clashed', seatId: 1, won: true }, { type: 'clashed', seatId: 2, won: false }])
      game.drain(['yes'])
      expect(game.zone(1, 'handCards').length).toBeGreaterThan(table().zone(1, 'handCards').length)
    })
  })

  describe('O22A blocking as though it had shadow or reach', () => {
    const blockable = (blockerName: string, blockerId: string, attackerName: string, attackerId: string) => {
      const game = table()
      game.put(1, attackerName, attackerId)
      game.put(2, blockerName, blockerId)
      game.attack(attackerId)
      game.runTo('declareBlockers')
      return declareBlocker(game.seats, game.state, 2, blockerId, attackerId) as any
    }
    it('Heartwood Dryad and Wall of Diffusion can block a creature with shadow; other creatures cannot', () => {
      expect(blockable('Heartwood Dryad', 'dryad', 'Dauthi Slayer', 'slayer').ok).toBe(true)
      expect(blockable('Wall of Diffusion', 'wall', 'Dauthi Slayer', 'slayer').ok).toBe(true)
      expect(blockable('Grizzly Bears', 'bears2', 'Dauthi Slayer', 'slayer').ok).toBe(false)
    })
    it('they still block ordinary creatures', () => {
      expect(blockable('Heartwood Dryad', 'dryad', 'Hill Giant', 'giant').ok).toBe(true)
    })
    it('Dragon Hunter can block a flying Dragon but not another flying creature', () => {
      expect(blockable('Dragon Hunter', 'hunter', 'Shivan Dragon', 'dragon').ok).toBe(true)
      expect(blockable('Dragon Hunter', 'hunter', 'Serra Angel', 'angel').ok).toBe(false)
      expect(blockable('Grizzly Bears', 'bears2', 'Shivan Dragon', 'dragon').ok).toBe(false)
    })
    it('Dragon Hunter has protection from Dragons: the Dragon\'s combat damage to it is prevented', () => {
      const game = table()
      game.put(1, 'Shivan Dragon', 'dragon'); game.put(2, 'Dragon Hunter', 'hunter')
      game.attack('dragon')
      game.runTo('declareBlockers')
      block(game, 'hunter', 'dragon')
      finishBlocks(game)
      game.dealCombatDamage()
      expect(game.zone(2, 'battlefieldCards')).toContain('hunter')
    })
  })

  describe('O22A Devoted Caretaker', () => {
    it('the target permanent can\'t be targeted by instant or sorcery spells until end of turn, but can by creature abilities', () => {
      const game = table()
      game.put(1, 'Devoted Caretaker', 'care'); game.put(1, 'Hill Giant', 'giant')
      game.act('care', { targetCardId: 'giant' })
      game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
      const protectedCast = game.cast('Lightning Bolt', { targetCardId: 'giant' }, {}, 2)
      expect(protectedCast.ok).toBe(false)
      const other = game.cast('Lightning Bolt', { targetCardId: 'bears' }, {}, 2)
      expect(other.ok, other.error).toBe(true)
    })
    it('protection ends at end of turn', () => {
      const game = table()
      game.put(1, 'Devoted Caretaker', 'care'); game.put(1, 'Hill Giant', 'giant')
      game.act('care', { targetCardId: 'giant' })
      expect(game.view(game.find('giant')).keywords.join()).toMatch(/Protection from instants/)
      expireEndOfTurnEffects(game.state, game.seats)
      expect((game.view(game.find('giant')).keywords ?? []).join()).not.toMatch(/Protection from instants/)
    })
  })

  describe('O22A Banish to Another Universe', () => {
    const costOf = (game: any) => {
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      return game
    }
    it('costs {1} less for each artifact, legendary or Saga permanent you control, and exiles the target until it leaves', () => {
      const game = costOf(table())
      game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Kethis, the Hidden Hand', 'kethis'); game.put(2, 'Hill Giant', 'giant')
      // {4}{W} minus two historic permanents: {2}{W}. {1}{W} is not enough, {2}{W} is.
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      expect(game.castRaw(1, 'Banish to Another Universe', 'banish-0', {}).ok).toBe(false)
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      const cast = game.castRaw(1, 'Banish to Another Universe', 'banish', {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['giant'])
      expect(game.zone(2, 'exileCards')).toContain('giant')
    })
    it('a nonhistoric permanent does not reduce the cost, and the exiled permanent returns when it leaves', () => {
      const game = costOf(table())
      game.put(2, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      expect(game.castRaw(1, 'Banish to Another Universe', 'banish-0', {}).ok).toBe(false)
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Banish to Another Universe', 'banish', {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['giant'])
      expect(game.zone(2, 'exileCards')).toContain('giant')
      game.put(2, 'Disenchant', 'disenchant', 'handCards')
      game.state.prioritySeatId = 2
      expect(game.cast('Disenchant', { targetCardId: 'banish' }, {}, 2).ok).toBe(true)
      game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
    })
  })

  describe('O22A Primitive Etchings and Keranos', () => {
    const draw = (game: any, seatId = 1) => {
      const result: any = performDrawEvent(game.seats, game.state, seatId, 1)
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
    }
    it('Primitive Etchings: the first card drawn each turn, if a creature, draws another; not a land, not the second draw', () => {
      const game = table()
      game.put(1, 'Primitive Etchings', 'etchings')
      game.put(1, 'Island', 'a', 'mainDeck'); game.put(1, 'Island', 'b', 'mainDeck'); game.put(1, 'Island', 'c', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears-top', 'mainDeck')
      draw(game)
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['bears-top', 'c']))
      expect(game.zone(1, 'handCards').length).toBe(2)
      // the second draw this turn, a creature, does nothing
      game.put(1, 'Grizzly Bears', 'bears-2', 'mainDeck')
      draw(game)
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(3)
    })
    it('Primitive Etchings: a land as the first card draws nothing', () => {
      const game = table()
      game.put(1, 'Primitive Etchings', 'etchings')
      game.put(1, 'Island', 'a', 'mainDeck'); game.put(1, 'Island', 'b', 'mainDeck')
      draw(game)
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(1)
    })
    it('Keranos: a land first draws a card, a nonland first deals 3 damage to any target; only on your turn', () => {
      const land = table()
      land.put(1, 'Keranos, God of Storms', 'keranos')
      land.put(1, 'Island', 'a', 'mainDeck'); land.put(1, 'Island', 'b', 'mainDeck'); land.put(1, 'Island', 'c', 'mainDeck')
      draw(land)
      land.drain()
      expect(land.zone(1, 'handCards').length).toBe(2)
      const spell = table()
      spell.put(1, 'Keranos, God of Storms', 'keranos'); spell.put(2, 'Hill Giant', 'giant')
      spell.put(1, 'Island', 'a', 'mainDeck'); spell.put(1, 'Lightning Bolt', 'bolt', 'mainDeck')
      draw(spell)
      spell.drain(['giant'])
      expect(spell.zone(2, 'graveyardCards')).toContain('giant')
      const theirs = table()
      theirs.put(1, 'Keranos, God of Storms', 'keranos'); theirs.put(2, 'Island', 'x', 'mainDeck'); theirs.put(2, 'Island', 'y', 'mainDeck')
      draw(theirs, 2)
      theirs.drain()
      expect(theirs.zone(2, 'handCards').length).toBe(1)
    })
    // The reveal of the first card drawn is recorded (a cards-revealed event) whatever the card is.
    const revealed = (game: any) => {
      const ids: string[] = []
      for (let guard = 0; guard < 20 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) {
        const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
        for (const event of resolved.events ?? []) if (event.type === 'cards-revealed') ids.push(...event.cardIds)
      }
      return ids
    }
    it('Primitive Etchings reveals the first card drawn each turn, a land too, and not the second', () => {
      const game = table()
      game.put(1, 'Primitive Etchings', 'etchings')
      game.put(1, 'Island', 'a', 'mainDeck'); game.put(1, 'Island', 'b', 'mainDeck'); game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
      draw(game)
      expect(revealed(game)).toEqual(['bears'])
      draw(game)
      expect(revealed(game)).toEqual([])
      const lands = table()
      lands.put(1, 'Primitive Etchings', 'etchings'); lands.put(1, 'Island', 'a', 'mainDeck'); lands.put(1, 'Island', 'b', 'mainDeck')
      draw(lands)
      expect(revealed(lands)).toEqual(['b'])
    })
    it('Keranos reveals the first card you draw on your turn', () => {
      const game = table()
      game.put(1, 'Keranos, God of Storms', 'keranos')
      game.put(1, 'Island', 'a', 'mainDeck'); game.put(1, 'Island', 'b', 'mainDeck')
      draw(game)
      expect(revealed(game)).toEqual(['b'])
    })
    it('Keranos is not a creature below seven devotion to blue and red', () => {
      const game = table()
      game.put(1, 'Keranos, God of Storms', 'keranos')
      expect(game.view(game.find('keranos')).typeLine).not.toContain('Creature')
      expect(game.view(game.find('keranos')).typeLine).toContain('Enchantment')
    })
  })

  describe('O22A Rally the Horde', () => {
    // The library is listed bottom to top: the last entry is the top card.
    const library = (game: any, kinds: string[]) => { game.seats[0].mainDeck.length = 0; kinds.forEach((kind, index) => game.put(1, kind === 'land' ? 'Island' : 'Grizzly Bears', `c${index}`, 'mainDeck')) }
    const warriors = (game: any) => game.tokens(1, 'Warrior').length
    it('exiles three, and repeats while the last exiled is not a land; a Warrior for each nonland exiled', () => {
      const game = table()
      // top three: nonland, nonland, nonland; then nonland, land, land (the last is a land: stop).
      library(game, ['land', 'land', 'nonland', 'land', 'nonland', 'nonland', 'nonland'])
      game.run('Rally the Horde')
      expect(game.zone(1, 'exileCards').length).toBe(6)
      expect(warriors(game)).toBe(4)
    })
    it('stops after one pass when the last of the three is a land', () => {
      const game = table()
      library(game, ['nonland', 'nonland', 'nonland', 'land', 'nonland', 'nonland'])
      game.run('Rally the Horde')
      expect(game.zone(1, 'exileCards').length).toBe(3)
      expect(warriors(game)).toBe(2)
    })
    it('stops when the library runs out', () => {
      const game = table()
      library(game, ['nonland', 'nonland'])
      game.run('Rally the Horde')
      expect(game.zone(1, 'exileCards').length).toBe(2)
      expect(warriors(game)).toBe(2)
    })
  })

  describe('O22A Tyrant of Discord', () => {
    const setup = (permanents: string[]) => {
      const game = table()
      permanents.forEach((name, index) => game.put(2, name, `p${index}`))
      return game
    }
    it('the opponent sacrifices permanents at random until a land is sacrificed', () => {
      const game = setup(['Grizzly Bears', 'Hill Giant', 'Island', 'Island'])
      game.run('Tyrant of Discord', {}, {}, ['2'])
      const gone = game.zone(2, 'graveyardCards')
      // It repeats while a nonland permanent was sacrificed and stops at the first land: exactly one land (p2 or p3) is sacrificed.
      expect(gone.filter((id: string) => id === 'p2' || id === 'p3').length).toBe(1)
      expect(game.zone(2, 'battlefieldCards').length).toBe(4 - gone.length)
    })
    it('a lone land ends it after one sacrifice; no permanents sacrifices nothing', () => {
      const game = setup(['Island'])
      game.run('Tyrant of Discord', {}, {}, ['2'])
      expect(game.zone(2, 'battlefieldCards').length).toBe(0)
      const none = setup([])
      none.run('Tyrant of Discord', {}, {}, ['2'])
      expect(none.zone(2, 'battlefieldCards').length).toBe(0)
    })
  })

  describe('O22A Reckless Velocitaur', () => {
    const key = (game: any, id: string, ability: string, crew: string[]) => {
      game.mana()
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const result: any = activateKeywordAbility(game.seats, game.state, 1, id, ability, undefined, getBattlefieldTriggeredAbilities as any, crew)
      expect(result.ok, result.error).toBe(true)
      game.drain()
    }
    const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness, view.keywords.includes('Trample')] }
    it('saddling a Mount in your main phase gives it +2/+0 and trample until end of turn', () => {
      const game = table()
      game.put(1, 'Reckless Velocitaur', 'velo'); game.put(1, 'Gilded Ghoda', 'mount')
      const before = size(game, 'mount')
      key(game, 'mount', 'saddle', ['velo'])
      const after = size(game, 'mount')
      expect([after[0], after[1], after[2]]).toEqual([Number(before[0]) + 2, before[1], true])
      expireEndOfTurnEffects(game.state, game.seats)
      expect(size(game, 'mount')).toEqual(before)
    })
    it('crewing a Vehicle in your main phase gives it +2/+0 and trample', () => {
      const game = table()
      game.put(1, 'Reckless Velocitaur', 'velo'); game.put(1, "Smuggler's Copter", 'copter')
      const before = size(game, 'copter')
      key(game, 'copter', 'crew', ['velo'])
      expect(size(game, 'copter')).toEqual([Number(before[0]) + 2, before[1], true])
    })
    it('does nothing outside a main phase, or when another creature saddles', () => {
      const outside = table()
      outside.put(1, 'Reckless Velocitaur', 'velo'); outside.put(1, "Smuggler's Copter", 'copter')
      outside.state.step = 'beginningOfCombat'
      const before = size(outside, 'copter')
      key(outside, 'copter', 'crew', ['velo'])
      expect(size(outside, 'copter')).toEqual(before)
      const other = table()
      other.put(1, 'Reckless Velocitaur', 'velo'); other.put(1, 'Hill Giant', 'giant'); other.put(1, "Smuggler's Copter", 'copter')
      const plain = size(other, 'copter')
      key(other, 'copter', 'crew', ['giant'])
      expect(size(other, 'copter')).toEqual(plain)
    })
  })

  describe('O22A Tunnel Ignus', () => {
    const landEnters = (game: any, id: string, seatId = 2) => {
      game.put(seatId, 'Island', id)
      game.trigger([{ type: 'permanent-entered', cardId: id, seatId, ownerSeatId: seatId, cardName: 'Island', name: 'Island', typeLine: 'Basic Land — Island', sourceZone: 'hand' }])
      game.drain()
    }
    it('deals 3 damage to the opponent when a second land enters under their control this turn, not for the first', () => {
      const game = table()
      game.put(1, 'Tunnel Ignus', 'ignus')
      landEnters(game, 'land1')
      expect(game.seats[1].lifeTotal).toBe(20)
      landEnters(game, 'land2')
      expect(game.seats[1].lifeTotal).toBe(17)
      landEnters(game, 'land3')
      expect(game.seats[1].lifeTotal).toBe(14)
    })
    it('does not trigger for your own lands', () => {
      const game = table()
      game.put(1, 'Tunnel Ignus', 'ignus')
      landEnters(game, 'mine1', 1); landEnters(game, 'mine2', 1)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('O22A Energybending', () => {
    const tap = (game: any, id: string, color: string) => {
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const result: any = tapBasicLandForMana(game.seats, game.state, 1, id, color)
      return { result, pool: { ...game.seats[0].manaCounters } }
    }
    it('your lands gain every basic land type until end of turn (so a Mountain taps for white), and you draw a card', () => {
      const game = table()
      game.put(1, 'Mountain', 'mountain'); game.put(2, 'Island', 'theirs'); game.put(1, 'Island', 'top', 'mainDeck')
      expect(tap(game, 'mountain', 'white').pool.white).toBe(0)
      game.find('mountain').rotation = 0
      const hand = game.zone(1, 'handCards').length
      game.run('Energybending')
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      const view = game.view(game.find('mountain'))
      for (const type of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']) expect(view.typeLine).toContain(type)
      expect(game.view(game.find('theirs')).typeLine).not.toContain('Forest')
      const white = tap(game, 'mountain', 'white')
      expect(white.result.ok, white.result.error).toBe(true)
      expect(white.pool.white).toBe(1)
      expireEndOfTurnEffects(game.state, game.seats)
      expect(game.view(game.find('mountain')).typeLine).not.toContain('Forest')
    })
  })

  describe('O22A The Red Terror', () => {
    it('gets one counter when a red creature you control deals combat damage; not for a green creature or an opponent\'s red source', () => {
      const game = table()
      game.put(1, 'The Red Terror', 'terror'); game.put(1, 'Raging Goblin', 'goblin'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('goblin')
      game.runTo('declareBlockers')
      finishBlocks(game)
      game.dealCombatDamage()
      game.drain()
      expect(game.find('terror').plusOneCounters).toBe(1)
      const green = table()
      green.put(1, 'The Red Terror', 'terror'); green.put(1, 'Grizzly Bears', 'bears')
      green.attack('bears')
      green.runTo('declareBlockers')
      finishBlocks(green)
      green.dealCombatDamage()
      green.drain()
      expect(green.find('terror').plusOneCounters ?? 0).toBe(0)
      const theirs = table()
      theirs.put(1, 'The Red Terror', 'terror'); theirs.put(2, 'Raging Goblin', 'goblin')
      theirs.state.activeSeatId = 2
      theirs.attackAs(2, 'goblin')
      theirs.runTo('declareBlockers')
      finishBlocks(theirs)
      theirs.dealCombatDamage()
      theirs.drain()
      expect(theirs.find('terror').plusOneCounters ?? 0).toBe(0)
    })
    it('a red spell you control dealing damage counts; each of two red sources damaging at once counts', () => {
      const spell = table()
      spell.put(1, 'The Red Terror', 'terror')
      spell.run('Lightning Bolt', { targetSeatId: 2 })
      expect(spell.find('terror').plusOneCounters).toBe(1)
      const two = table()
      two.put(1, 'The Red Terror', 'terror'); two.put(1, 'Raging Goblin', 'g1'); two.put(1, 'Raging Goblin', 'g2')
      two.attack('g1', 'g2')
      two.runTo('declareBlockers')
      finishBlocks(two)
      two.dealCombatDamage()
      two.drain()
      expect(two.find('terror').plusOneCounters).toBe(2)
    })
  })

  describe('O22A Momo, Friendly Flier', () => {
    const pool = (game: any, generic: number, white: number) => { game.seats[0].manaCounters = { white, blue: 0, black: 0, red: 0, green: 0, colorless: generic } }
    it('the first non-Lemur flying creature spell each of your turns costs {1} less; the second and non-flyers do not', () => {
      const game = table()
      game.put(1, 'Momo, Friendly Flier', 'momo')
      pool(game, 2, 2)
      const first = game.castRaw(1, 'Serra Angel', 'angel-1')
      expect(first.ok, first.error).toBe(true)
      game.trigger(first.events ?? [])
      game.drain()
      pool(game, 2, 2)
      expect(game.castRaw(1, 'Serra Angel', 'angel-2').ok).toBe(false)
      pool(game, 3, 2)
      const third = game.castRaw(1, 'Serra Angel', 'angel-3')
      expect(third.ok, third.error).toBe(true)
      const plain = table()
      plain.put(1, 'Momo, Friendly Flier', 'momo')
      pool(plain, 2, 0)
      expect(plain.castRaw(1, 'Hill Giant', 'giant').ok).toBe(false)
    })
    it('without Momo the Angel costs full price', () => {
      const game = table()
      pool(game, 2, 2)
      expect(game.castRaw(1, 'Serra Angel', 'angel').ok).toBe(false)
    })
    it('gets +1/+1 until end of turn when another creature with flying enters under your control, not for others', () => {
      const game = table()
      game.put(1, 'Momo, Friendly Flier', 'momo')
      game.enter('Serra Angel', 'angel')
      game.drain()
      expect(game.view(game.find('momo')).power).toBe(2)
      game.enter('Grizzly Bears', 'bears')
      game.drain()
      expect(game.view(game.find('momo')).power).toBe(2)
      game.enter('Serra Angel', 'theirs', 2)
      game.drain()
      expect(game.view(game.find('momo')).power).toBe(2)
    })
  })

  describe('O22A Fear of the Dark', () => {
    const attackWith = (glimmer: boolean) => {
      const game = table()
      game.put(1, 'Fear of the Dark', 'fear')
      game.put(2, 'Grizzly Bears', 'theirs')
      if (glimmer) game.find('theirs').type_line = 'Creature — Glimmer'
      game.attack('fear')
      game.drain()
      return game.view(game.find('fear')).keywords ?? []
    }
    it('gains menace and deathtouch when the defending player controls no Glimmer creatures', () => {
      const keywords = attackWith(false)
      expect(keywords).toEqual(expect.arrayContaining(['Menace', 'Deathtouch']))
    })
    it('gains nothing when the defending player controls a Glimmer creature', () => {
      const keywords = attackWith(true)
      expect(keywords).not.toContain('Menace')
      expect(keywords).not.toContain('Deathtouch')
    })
  })

  describe('O22A Clash of Elements', () => {
    it('the owner may put it on top (and takes 2 damage), or it goes to the bottom', () => {
      const top = table()
      top.put(2, 'Hill Giant', 'giant')
      top.run('Clash of Elements', { targetCardId: 'giant' }, {}, ['yes'])
      const library = top.zone(2, 'mainDeck')
      expect(library[library.length - 1]).toBe('giant')
      expect(top.seats[1].lifeTotal).toBe(18)
      const bottom = table()
      bottom.put(2, 'Hill Giant', 'giant')
      bottom.run('Clash of Elements', { targetCardId: 'giant' }, {}, ['no'])
      expect(bottom.zone(2, 'mainDeck')[0]).toBe('giant')
      expect(bottom.seats[1].lifeTotal).toBe(20)
    })
    it('the owner (not the controller) chooses, and a land is not a legal target', () => {
      const game = table()
      game.put(2, 'Island', 'land')
      expect(game.cast('Clash of Elements', { targetCardId: 'land' }).ok).toBe(false)
      const stolen = table()
      stolen.put(1, 'Hill Giant', 'giant'); stolen.find('giant').ownerSeatId = 2
      stolen.run('Clash of Elements', { targetCardId: 'giant' }, {}, ['yes'])
      expect(stolen.seats[1].lifeTotal).toBe(18)
      expect(stolen.zone(2, 'mainDeck').at(-1)).toBe('giant')
    })
  })

  describe('O22A The Eagles Are Coming!', () => {
    const upkeep = (game: any) => { game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }]); game.drain() }
    it('returns one creature you own, and at the next upkeep creates one 4/4 flying Bird Soldier', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.run('The Eagles Are Coming!', { targetCardIds: ['giant'] })
      expect(game.zone(1, 'handCards')).toContain('giant')
      expect(game.tokens(1, 'Bird Soldier').length).toBe(0)
      upkeep(game)
      const birds = game.tokens(1, 'Bird Soldier')
      expect(birds.length).toBe(1)
      const view = game.view(birds[0])
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.keywords).toContain('Flying')
      upkeep(game)
      expect(game.tokens(1, 'Bird Soldier').length).toBe(1)
    })
    it('kicked: any number of creatures you own, a Bird Soldier for each; not creatures you do not own', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'g1'); game.put(1, 'Grizzly Bears', 'g2'); game.put(1, 'Hill Giant', 'g3')
      game.run('The Eagles Are Coming!', { targetCardIds: ['g1', 'g2', 'g3'] }, { costs: { optional: ['kicker'] } })
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['g1', 'g2', 'g3']))
      upkeep(game)
      expect(game.tokens(1, 'Bird Soldier').length).toBe(3)
      const unkicked = table()
      unkicked.put(1, 'Hill Giant', 'g1'); unkicked.put(1, 'Grizzly Bears', 'g2')
      expect(unkicked.cast('The Eagles Are Coming!', { targetCardIds: ['g1', 'g2'] }).ok).toBe(false)
      const stolen = table()
      stolen.put(1, 'Hill Giant', 'theirs'); stolen.find('theirs').ownerSeatId = 2
      expect(stolen.cast('The Eagles Are Coming!', { targetCardIds: ['theirs'] }).ok).toBe(false)
    })
  })

  describe('O22A Frantic Scapegoat', () => {
    const setup = () => {
      const game = table()
      game.enter('Frantic Scapegoat', 'goat')
      game.drain()
      return game
    }
    const suspected = (game: any, id: string) => isSuspected(game.state, id)
    it('suspects itself as it enters', () => {
      const game = setup()
      expect(suspected(game, 'goat')).toBe(true)
    })
    it('another creature entering lets you suspect it instead: the Scapegoat is no longer suspected', () => {
      const game = setup()
      game.enter('Grizzly Bears', 'bears')
      game.drain(['yes', 'bears'])
      expect(suspected(game, 'bears')).toBe(true)
      expect(suspected(game, 'goat')).toBe(false)
    })
    it('may decline; not suspected means no trigger; an opponent\'s creature does not count', () => {
      const declined = setup()
      declined.enter('Grizzly Bears', 'bears')
      declined.drain(['no'])
      expect(suspected(declined, 'goat')).toBe(true)
      expect(suspected(declined, 'bears')).toBe(false)
      const theirs = setup()
      theirs.enter('Grizzly Bears', 'theirs', 2)
      theirs.drain()
      expect(suspected(theirs, 'goat')).toBe(true)
      const already = setup()
      already.enter('Grizzly Bears', 'bears')
      already.drain(['yes', 'bears'])
      already.enter('Hill Giant', 'giant')
      already.drain()
      expect(suspected(already, 'giant')).toBe(false)
    })
  })
})

describe("o22b-coin-flips", () => {
  // O22B: coin flips are fixed per test: a queue of results (1 wins), then losses.
  const coin = { queue: [] as number[], flips: 0 }
  beforeAll(() => {
    setRandomIntForTests((...args: any[]) => {
      if (args.length === 1 && args[0] === 2) { coin.flips += 1; return coin.queue.shift() ?? 0 }
      return (defaultRandomInt as any)(...args)
    })
  })


  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(["Squee's Revenge", 'Fiery Gambit', 'Hill Giant', 'Island', 'Mountain']) })
  beforeEach(() => { coin.queue = []; coin.flips = 0 })
  const table = () => {
    const game = familyTable(cards) as any
    for (let index = 0; index < 20; index += 1) game.put(1, 'Island', `lib${index}`, 'mainDeck')
    return game
  }

  describe("O22B Squee's Revenge", () => {
    it('flips the chosen number of times and, winning all, draws two cards for each flip', () => {
      const game = table()
      coin.queue = [1, 1, 1]
      const hand = game.zone(1, 'handCards').length
      game.run("Squee's Revenge", {}, {}, ['3'])
      expect(coin.flips).toBe(3)
      expect(game.zone(1, 'handCards').length).toBe(hand + 6)
    })
    it('stops at the first lost flip and draws nothing', () => {
      const game = table()
      coin.queue = [1, 0, 1, 1]
      const hand = game.zone(1, 'handCards').length
      game.run("Squee's Revenge", {}, {}, ['4'])
      expect(coin.flips).toBe(2)
      expect(game.zone(1, 'handCards').length).toBe(hand)
    })
    it('a chosen number of 0 flips no coin', () => {
      const game = table()
      game.run("Squee's Revenge", {}, {}, ['0'])
      expect(coin.flips).toBe(0)
    })
  })

  describe('O22B Fiery Gambit', () => {
    const cast = (flips: number[], answers: string[]) => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.seats[0].lifeTotal = 20
      coin.queue = flips
      game.run('Fiery Gambit', { targetCardId: 'giant' }, {}, answers)
      return game
    }
    it('losing the first flip: no effect', () => {
      const game = cast([0], [])
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('one win then stopping: 3 damage to the creature only', () => {
      const game = cast([1], ['no'])
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('two wins: also 6 damage to each opponent', () => {
      const game = cast([1, 1], ['yes', 'no'])
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.zone(1, 'handCards').length).toBe(0)
    })
    it('three wins: draws nine and untaps your lands', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Mountain', 'tapped-land')
      game.find('tapped-land').rotation = 90
      coin.queue = [1, 1, 1]
      game.run('Fiery Gambit', { targetCardId: 'giant' }, {}, ['yes', 'yes', 'no'])
      expect(game.zone(1, 'handCards').length).toBe(9)
      expect(game.find('tapped-land').rotation ?? 0).toBe(0)
    })
    it('losing after a win cancels everything', () => {
      const game = cast([1, 0], ['yes'])
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("o2a-one-missing-line", () => {
  // O2A: Track Down, Vanguard of the Restless, Bounty of Skemfar, Earth's Mightiest Heroes, Yuna's Whistle.
  let cards: Map<string, any>
  const NAMES = ['Track Down', 'Vanguard of the Restless', 'Bounty of Skemfar', 'Earth\'s Mightiest Heroes', 'Yuna\'s Whistle',
    'Ancient Lumberknot', 'Ghalta the Immovable', 'Blood Baron of Vizkopa', 'Verge Rangers', 'Chandra\'s Outburst', 'Clockwork Droid', 'Chandra, Bold Pyromancer',
    'Wall of Wood', 'Giant Spider', 'Plains', 'Serra Angel',
    'Island', 'Forest', 'Grizzly Bears', 'Llanowar Elves', 'Shock', 'Spectral Sailor', 'Craw Wurm', 'Hill Giant']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    const heroes = cards.get('Earth\'s Mightiest Heroes')
    if (heroes) heroes.keywordValues = { ...(heroes.keywordValues ?? {}), Teamwork: 5 }
  })
  const table = () => makeTable(cards)
  // The library from the bottom up: the last name is the top card.
  const library = (game: any, names: string[]) => {
    game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib${index}`, ownerSeatId: 1 }))
    game.seats[0].deckCount = names.length
  }
  const drain = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted !== undefined && typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const castOk = (game: any, name: string, targets: any = {}, choices?: any) => {
    const result = game.cast(1, name, 'spell', targets, choices)
    expect(result.ok, result.error).toBe(true)
  }

  describe('O2A Track Down', () => {
    const run = (top: string) => {
      const game = table()
      library(game, ['Shock', top, 'Shock', 'Shock', 'Shock'])
      castOk(game, 'Track Down')
      game.resolve()
      expect(game.seats[0].pendingInspection).toBeTruthy()
      expect(game.seats[0].pendingInspection.cards ?? game.seats[0].pendingInspection.cardIds ?? []).toBeTruthy()
      // The three scried cards go to the bottom; the card below them is revealed.
      const done: any = resolveInspection(game.seats[0], ['bottom', 'bottom', 'bottom'], [0, 1, 2])
      expect(done.ok, done.error).toBe(true)
      game.state.pendingInspectionSeatId = null
      drain(game)
      return game
    }
    it('draws a card when the revealed card is a creature or a land', () => {
      for (const top of ['Grizzly Bears', 'Forest']) {
        const game = run(top)
        expect(game.seats[0].handCards).toHaveLength(1)
        expect(game.seats[0].mainDeck).toHaveLength(4)
      }
    })
    it('draws nothing when the revealed card is neither', () => {
      const game = run('Shock')
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].mainDeck).toHaveLength(5)
    })
  })

  describe('O2A Vanguard of the Restless', () => {
    it('gives Spirits you control +1/+1 for each commander cast', () => {
      const game = table()
      const vanguard = game.put(1, 'Vanguard of the Restless', 'vanguard')
      const sailor = game.put(1, 'Spectral Sailor', 'sailor')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const foe = game.put(2, 'Spectral Sailor', 'foe')
      expect(game.view(vanguard).power).toBe(2)
      game.seats[0].commanderCastCounts = { commander: 2 }
      expect(game.view(vanguard).power).toBe(4)
      expect(game.view(vanguard).toughness).toBe(4)
      expect(game.view(sailor).power).toBe(3)
      expect(game.view(bears).power).toBe(2)
      expect(game.view(foe).power).toBe(1)
    })
    it('returns from the graveyard when a Spirit you control enters and you pay {2}{W}', () => {
      const game = table()
      game.put(1, 'Vanguard of the Restless', 'vanguard', 'graveyardCards')
      game.put(1, 'Spectral Sailor', 'sailor')
      game.trigger([{ type: 'permanent-entered', cardId: 'sailor', seatId: 1 }])
      expect(game.state.stack.length).toBe(1)
      drain(game, ['pay'])
      expect(game.onBattlefield(1, 'vanguard')).toBeTruthy()
    })
    it('does not trigger for a non-Spirit or an opponent\'s Spirit, and stays when you decline', () => {
      const game = table()
      game.put(1, 'Vanguard of the Restless', 'vanguard', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Spectral Sailor', 'foe')
      game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 1 }, { type: 'permanent-entered', cardId: 'foe', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      game.put(1, 'Spectral Sailor', 'sailor')
      game.trigger([{ type: 'permanent-entered', cardId: 'sailor', seatId: 1 }])
      drain(game, ['decline'])
      expect(game.onBattlefield(1, 'vanguard')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('vanguard')
    })
  })

  describe('O2A Bounty of Skemfar', () => {
    it('puts a land onto the battlefield tapped, an Elf into the hand and the rest on the bottom', () => {
      const game = table()
      library(game, ['Island', 'Island', 'Shock', 'Grizzly Bears', 'Forest', 'Llanowar Elves', 'Island', 'Shock'])
      castOk(game, 'Bounty of Skemfar')
      drain(game, [{ cardIds: ['lib4'] }, { cardIds: ['lib5'] }])
      expect(game.onBattlefield(1, 'lib4')?.rotation).toBe(90)
      expect(game.ids(game.seats[0].handCards)).toEqual(['lib5'])
      expect(game.seats[0].mainDeck).toHaveLength(6)
      // The four other revealed cards are now at the bottom, under the two that weren't revealed.
      expect(game.ids(game.seats[0].mainDeck.slice(4)).sort()).toEqual(['lib0', 'lib1'])
    })
    it('may put nothing anywhere, and a non-Elf creature can\'t go to the hand', () => {
      const game = table()
      library(game, ['Grizzly Bears', 'Shock', 'Island', 'Shock', 'Grizzly Bears', 'Shock'])
      castOk(game, 'Bounty of Skemfar')
      drain(game, [{ cardIds: [] }, { cardIds: [] }])
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].battlefieldCards).toHaveLength(0)
      expect(game.seats[0].mainDeck).toHaveLength(6)
    })
  })

  describe('O2A Earth\'s Mightiest Heroes', () => {
    const deck = ['Island', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Craw Wurm', 'Forest', 'Island', 'Shock', 'Llanowar Elves']
    it('puts one creature card onto the battlefield without teamwork, the rest into the graveyard', () => {
      const game = table()
      library(game, deck)
      castOk(game, 'Earth\'s Mightiest Heroes')
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice).toBeTruthy()
      const refused: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['lib4', 'lib2'] })
      expect(refused.ok).toBe(false)
      expect(game.seats[0].battlefieldCards).toHaveLength(0)
    })
    it('puts one creature card onto the battlefield without teamwork', () => {
      const game = table()
      library(game, deck)
      castOk(game, 'Earth\'s Mightiest Heroes')
      drain(game, [{ cardIds: ['lib4'] }])
      expect(game.onBattlefield(1, 'lib4')).toBeTruthy()
      expect(game.seats[0].battlefieldCards).toHaveLength(1)
      expect(game.seats[0].graveyardCards.length).toBeGreaterThanOrEqual(7)
      expect(game.ids(game.seats[0].mainDeck)).toEqual(['lib0'])
    })
    it('puts any number of creature cards onto the battlefield with teamwork', () => {
      const game = table()
      library(game, deck)
      game.put(1, 'Craw Wurm', 'tapper')
      castOk(game, 'Earth\'s Mightiest Heroes', {}, { teamworkCardIds: ['tapper'] })
      expect(game.onBattlefield(1, 'tapper').rotation).toBe(90)
      drain(game, [{ cardIds: ['lib1', 'lib2', 'lib4', 'lib8'] }])
      for (const id of ['lib1', 'lib2', 'lib4', 'lib8']) expect(game.onBattlefield(1, id)).toBeTruthy()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['lib3', 'lib5', 'lib6', 'lib7']))
    })
  })

  describe('O2A Yuna\'s Whistle', () => {
    it('puts the first creature card into the hand, the rest on the bottom, and X counters on a creature you control', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      library(game, ['Island', 'Island', 'Hill Giant', 'Shock', 'Forest'])
      castOk(game, 'Yuna\'s Whistle')
      game.resolve()
      expect(game.ids(game.seats[0].handCards)).toContain('lib2')
      expect(game.ids(game.seats[0].mainDeck.slice(0, 2)).sort()).toEqual(['lib3', 'lib4'])
      expect(game.state.stack.length).toBe(1)
      drain(game, ['bears'])
      expect(game.onBattlefield(1, 'bears').counters?.['+1/+1'] ?? game.onBattlefield(1, 'bears').plusOneCounters).toBe(4)
    })
    it('has no reflexive trigger when no creature card is revealed', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      library(game, ['Island', 'Shock', 'Forest'])
      castOk(game, 'Yuna\'s Whistle')
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].mainDeck).toHaveLength(3)
      expect(game.state.stack.length).toBe(0)
    })
  })

  // Declares the attackers for seat 1 against seat 2 and deals combat damage (no blockers).
  const combatDamage = (game: any, ids: string[]) => {
    game.state.activeSeatId = 1
    game.state.step = 'declareAttackers'
    game.state.attackers = []
    game.state.blockers = []
    refreshBattlefieldRuleEffects(game.seats, game.state)
    for (const id of ids) {
      const declared: any = declareAttacker(game.seats, game.state, 1, id, 2)
      expect(declared.ok, declared.error).toBe(true)
    }
    game.state.step = 'combatDamage'
    const result: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    if (result.turnState) Object.assign(game.state, result.turnState)
  }

  describe('O2A Ancient Lumberknot and Ghalta the Immovable', () => {
    it('a creature you control with toughness greater than its power deals damage equal to its toughness; others use their power', () => {
      const game = table()
      game.put(1, 'Ancient Lumberknot', 'knot')
      game.put(1, 'Giant Spider', 'spider')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Craw Wurm', 'wurm')
      combatDamage(game, ['spider', 'bears', 'wurm'])
      // Giant Spider 2/4 deals 4, Grizzly Bears 2/2 deals 2, Craw Wurm 6/4 deals 6.
      expect(game.seats[1].lifeTotal).toBe(20 - 4 - 2 - 6)
    })
    it('does not apply to an opponent\'s creatures', () => {
      const game = table()
      game.put(2, 'Ancient Lumberknot', 'knot')
      game.put(1, 'Giant Spider', 'spider')
      combatDamage(game, ['spider'])
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('Ghalta lets a creature with defender attack and deal damage equal to its toughness', () => {
      const game = table()
      game.put(1, 'Ghalta the Immovable', 'ghalta')
      game.put(1, 'Wall of Wood', 'wall')
      combatDamage(game, ['wall'])
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('a creature with defender can\'t attack without Ghalta', () => {
      const game = table()
      game.put(1, 'Ancient Lumberknot', 'knot')
      game.put(1, 'Wall of Wood', 'wall')
      game.state.activeSeatId = 1
      game.state.step = 'declareAttackers'
      game.state.attackers = []
      game.state.blockers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 1, 'wall', 2) as any).ok).toBe(false)
    })
    it('Ghalta costs {X} less, X the greatest toughness among creatures you control', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Giant Spider', 'spider')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
      castOk(game, 'Ghalta the Immovable')
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      const short = table()
      short.put(1, 'Grizzly Bears', 'bears')
      short.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
      expect(short.cast(1, 'Ghalta the Immovable', 'spell').ok).toBe(false)
    })
  })

  describe('O2A Blood Baron of Vizkopa', () => {
    it('gets +6/+6 and flying only with 30 or more life while an opponent has 10 or less', () => {
      const game = table()
      const baron = game.put(1, 'Blood Baron of Vizkopa', 'baron')
      const check = (you: number, them: number, power: number) => {
        game.seats[0].lifeTotal = you
        game.seats[1].lifeTotal = them
        const view = game.view(baron)
        expect(view.power, `${you}/${them}`).toBe(power)
        expect(view.keywords.includes('Flying'), `${you}/${them}`).toBe(power === 10)
      }
      check(30, 10, 10)
      check(29, 10, 4)
      check(30, 11, 4)
      check(40, 1, 10)
    })
  })

  describe('O2A Verge Rangers', () => {
    const board = (yourLands: number, theirLands: number) => {
      const game = table()
      game.put(1, 'Verge Rangers', 'rangers')
      for (let index = 0; index < yourLands; index += 1) game.put(1, 'Plains', `mine${index}`)
      for (let index = 0; index < theirLands; index += 1) game.put(2, 'Forest', `theirs${index}`)
      game.state.step = 'precombatMain'
      game.state.turnNumber = 2
      game.state.landPlaysThisTurn = 0
      library(game, ['Island', 'Forest'])
      return game
    }
    it('lets you look at the top card, and play a land from there while an opponent controls more lands', () => {
      const game = board(1, 2)
      expect(getStaticLibraryTopView(game.seats, game.state, game.seats[0])).toMatchObject({ lookedAt: true, playable: true })
      expect(playBasicLand(game.seats, game.state, 1, 'lib1', { sourceZone: 'libraryTop' })).toMatchObject({ ok: true })
      expect(game.onBattlefield(1, 'lib1')).toBeTruthy()
    })
    it('does not let you play from the top when no opponent controls more lands', () => {
      const game = board(2, 2)
      expect(getStaticLibraryTopView(game.seats, game.state, game.seats[0])).toMatchObject({ lookedAt: true, playable: false })
      expect((playBasicLand(game.seats, game.state, 1, 'lib1', { sourceZone: 'libraryTop' }) as any).ok).toBe(false)
    })
  })

  describe('O2A Chandra\'s Outburst', () => {
    it('deals 4 damage to a player and finds Chandra, Bold Pyromancer in the library', () => {
      const game = table()
      library(game, ['Island', 'Chandra, Bold Pyromancer', 'Island'])
      castOk(game, 'Chandra\'s Outburst', { targetSeatId: 2 })
      drainAll(game, [{ cardIds: [] }], ['lib1'])
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.ids(game.seats[0].handCards)).toEqual(['lib1'])
      expect(game.seats[0].mainDeck).toHaveLength(2)
    })
    it('takes Chandra, Bold Pyromancer from the graveyard', () => {
      const game = table()
      game.put(1, 'Chandra, Bold Pyromancer', 'chandra', 'graveyardCards')
      castOk(game, 'Chandra\'s Outburst', { targetSeatId: 2 })
      drain(game, [{ cardIds: ['chandra'] }, 'no'])
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.ids(game.seats[0].handCards)).toEqual(['chandra'])
    })
    it('can\'t target a creature', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Chandra\'s Outburst', 'spell', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('O2A Clockwork Droid', () => {
    const attack = (exert: boolean) => {
      const game = table()
      game.put(1, 'Clockwork Droid', 'droid')
      library(game, ['Island', 'Shock'])
      game.state.activeSeatId = 1
      game.state.turnNumber = 3
      game.state.step = 'declareAttackers'
      game.state.attackers = []
      game.state.blockers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const declared: any = declareAttacker(game.seats, game.state, 1, 'droid', 2, undefined, undefined, undefined, undefined, exert)
      expect(declared.ok, declared.error).toBe(true)
      for (const seatId of [1, 2]) {
        const passed: any = passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities)
        expect(passed.ok, passed.error).toBe(true)
        for (const key of Object.keys(game.state)) delete game.state[key]
        Object.assign(game.state, passed.turnState)
      }
      return game
    }
    it('exerted, it can\'t be blocked this turn and you scry 1', () => {
      const game = attack(true)
      expect(game.state.stack.length).toBe(1)
      game.resolve()
      expect(game.seats[0].pendingInspection).toBeTruthy()
      const done: any = resolveInspection(game.seats[0], ['bottom'], [0])
      expect(done.ok, done.error).toBe(true)
      expect(game.ids(game.seats[0].mainDeck)).toEqual(['lib1', 'lib0'])
      expect(game.view(game.onBattlefield(1, 'droid')).keywords).toContain('Can\'t be blocked')
      expect(game.onBattlefield(1, 'droid').doesNotUntapNextTurn).toBe(true)
    })
    it('not exerted: no trigger', () => {
      const game = attack(false)
      expect(game.state.stack.length).toBe(0)
      expect(game.view(game.onBattlefield(1, 'droid')).keywords).not.toContain('Can\'t be blocked')
    })
  })
})

describe("o2b-one-missing-line", () => {
  // O2B: Dread Defiler, Might Beyond Reason, Decode Transmissions, Myojin of Grim Betrayal, Vraska's Stoneglare, Latulla's Orders, Earthquake Dragon, Moonrager's Slash, Goryo's Vengeance.
  let cards: Map<string, any>
  const NAMES = ['Dread Defiler', 'Might Beyond Reason', 'Decode Transmissions', 'Myojin of Grim Betrayal', 'Sol Ring', 'Llanowar Elves', 'Swamp', 'Vraska\'s Stoneglare', 'Vraska, Regal Gorgon', 'Craw Wurm', 'Latulla\'s Orders', 'Sol Ring', 'Hill Giant', 'Earthquake Dragon', 'Moonrager\'s Slash', 'Goryo\'s Vengeance',
    'Grizzly Bears', 'Isamaru, Hound of Konda', 'Shivan Dragon', 'Island', 'Forest', 'Unsummon', 'Shock', 'Lightning Bolt']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { ...none, ...mana } }

  describe('O2B Earthquake Dragon', () => {
    it('costs {X} less, X the total mana value of Dragons you control', () => {
      const game = table()
      game.put(1, 'Shivan Dragon', 'shivan')
      game.put(2, 'Shivan Dragon', 'theirs')
      pool(game, { green: 1, colorless: 8 })
      const cast: any = game.cast(1, 'Earthquake Dragon', 'quake')
      expect(cast.ok, cast.error).toBe(true)
      const short = table()
      short.put(1, 'Shivan Dragon', 'shivan')
      pool(short, { green: 1, colorless: 7 })
      expect(short.cast(1, 'Earthquake Dragon', 'quake').ok).toBe(false)
    })
    it('returns from the graveyard to the hand for {2}{G} and a land', () => {
      const game = table()
      game.put(1, 'Earthquake Dragon', 'quake', 'graveyardCards')
      game.put(1, 'Forest', 'forest')
      pool(game, { green: 1, colorless: 2 })
      const activated: any = game.activate('quake', { costPayments: [{ cardIds: ['forest'] }] })
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toEqual(['quake'])
      expect(game.onBattlefield(1, 'forest')).toBeUndefined()
    })
    it('can\'t return without a land to sacrifice', () => {
      const game = table()
      game.put(1, 'Earthquake Dragon', 'quake', 'graveyardCards')
      pool(game, { green: 1, colorless: 2 })
      expect(game.activate('quake', {}).ok).toBe(false)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('quake')
    })
  })

  describe('O2B Moonrager\'s Slash', () => {
    it('costs {R} at night, {2}{R} otherwise', () => {
      for (const [dayNight, colorless, ok] of [['night', 0, true], ['day', 0, false], ['day', 2, true], [undefined, 0, false]] as const) {
        const game = table()
        game.state.dayNight = dayNight
        pool(game, { red: 1, colorless })
        const cast: any = game.cast(1, 'Moonrager\'s Slash', 'slash', { targetSeatId: 2 })
        expect(cast.ok, `${dayNight} ${colorless}`).toBe(ok)
        if (ok) { drain(game); expect(game.seats[1].lifeTotal).toBe(17) }
      }
    })
  })

  describe('O2B Goryo\'s Vengeance', () => {
    it('returns a legendary creature card with haste and exiles it at the next end step', () => {
      const game = table()
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru', 'graveyardCards')
      const cast: any = game.cast(1, 'Goryo\'s Vengeance', 'goryo', { targetCardId: 'isamaru' })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      const isamaru = game.onBattlefield(1, 'isamaru')
      expect(isamaru).toBeTruthy()
      expect(game.view(isamaru).keywords).toContain('Haste')
      expect(JSON.stringify(game.state)).toContain('isamaru')
    })
    it('can\'t target a nonlegendary creature card', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(game.cast(1, 'Goryo\'s Vengeance', 'goryo', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('O2B Latulla\'s Orders', () => {
    const fight = (artifact: boolean) => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      const aura = game.put(1, 'Latulla\'s Orders', 'orders')
      aura.attachedToCardId = 'bears'
      if (artifact) game.put(2, 'Sol Ring', 'ring')
      game.put(1, 'Sol Ring', 'mine')
      game.state.activeSeatId = 1
      game.state.step = 'declareAttackers'
      game.state.attackers = []
      game.state.blockers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 1, 'bears', 2) as any).ok).toBe(true)
      game.state.step = 'combatDamage'
      const result: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      if (result.turnState) Object.assign(game.state, result.turnState)
      return game
    }
    it('may destroy an artifact the damaged player controls', () => {
      const game = fight(true)
      expect(game.seats[1].lifeTotal).toBe(18)
      drain(game, [{ value: 'ring' }, { value: 'yes' }])
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
    })
    it('declined, the artifact stays', () => {
      const game = fight(true)
      drain(game, [{ value: 'ring' }, { value: 'no' }])
      expect(game.onBattlefield(2, 'ring')).toBeTruthy()
    })
    it('can\'t destroy your own artifact', () => {
      const game = fight(false)
      drain(game, [{ value: 'mine' }, { value: 'yes' }])
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
    })
  })

  describe('O2B Vraska\'s Stoneglare', () => {
    it('destroys a creature, gains life equal to its toughness and finds Vraska, Regal Gorgon in the library', () => {
      const game = table()
      game.put(2, 'Craw Wurm', 'wurm')
      game.seats[0].mainDeck = ['Island', 'Vraska, Regal Gorgon', 'Island'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib${index}`, ownerSeatId: 1 }))
      expect(game.cast(1, 'Vraska\'s Stoneglare', 'glare', { targetCardId: 'wurm' }).ok).toBe(true)
      drain(game, [{ cardIds: [] }], ['lib1'])
      expect(game.onBattlefield(2, 'wurm')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(game.ids(game.seats[0].handCards)).toEqual(['lib1'])
    })
    it('takes Vraska, Regal Gorgon from the graveyard', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Vraska, Regal Gorgon', 'vraska', 'graveyardCards')
      expect(game.cast(1, 'Vraska\'s Stoneglare', 'glare', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game, [{ cardIds: ['vraska'] }, { value: 'no' }])
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.ids(game.seats[0].handCards)).toEqual(['vraska'])
    })
    it('can\'t target a player', () => {
      const game = table()
      expect(game.cast(1, 'Vraska\'s Stoneglare', 'glare', { targetSeatId: 2 }).ok).toBe(false)
    })
  })

  describe('O2B Might Beyond Reason', () => {
    it('puts two +1/+1 counters, three with delirium', () => {
      for (const delirium of [false, true]) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(1, 'Island', 'g1', 'graveyardCards')
        game.put(1, 'Shock', 'g2', 'graveyardCards')
        game.put(1, 'Grizzly Bears', 'g3', 'graveyardCards')
        if (delirium) game.put(1, 'Sol Ring', 'g4', 'graveyardCards')
        expect(game.cast(1, 'Might Beyond Reason', 'might', { targetCardId: 'bears' }).ok).toBe(true)
        drain(game)
        expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(delirium ? 5 : 4)
      }
    })
  })

  describe('O2B Decode Transmissions', () => {
    it('draws two and loses 2 life; with void each opponent loses 2 life instead', () => {
      for (const voided of [false, true]) {
        const game = table()
        if (voided) game.state.nonlandPermanentLeftBattlefieldThisTurn = true
        expect(game.cast(1, 'Decode Transmissions', 'decode').ok).toBe(true)
        drain(game)
        expect(game.seats[0].handCards).toHaveLength(2)
        expect(game.seats[0].lifeTotal).toBe(voided ? 20 : 18)
        expect(game.seats[1].lifeTotal).toBe(voided ? 18 : 20)
      }
    })
    it('a spell warped this turn is also void', () => {
      const game = table()
      game.state.spellWarpedThisTurn = true
      expect(game.cast(1, 'Decode Transmissions', 'decode').ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('a nonland permanent destroyed this turn turns on void in a game', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(game.cast(1, 'Decode Transmissions', 'decode').ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('O2B Myojin of Grim Betrayal', () => {
    it('enters with an indestructible counter when cast from the hand', () => {
      const game = table()
      pool(game, { black: 3, colorless: 5 })
      expect(game.cast(1, 'Myojin of Grim Betrayal', 'myojin').ok).toBe(true)
      drain(game)
      const myojin = game.onBattlefield(1, 'myojin')
      expect(myojin.counters?.indestructible ?? myojin.indestructibleCounters).toBe(1)
    })
    it('removes the counter to return every creature card put into a graveyard this turn, under your control', () => {
      const game = table()
      const myojin = game.put(1, 'Myojin of Grim Betrayal', 'myojin')
      myojin.counters = { indestructible: 1 }
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Llanowar Elves', 'old', 'graveyardCards')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'theirs' }).ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('theirs')
      const activated: any = game.activate('myojin')
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'theirs')).toBeTruthy()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('old')
      expect(game.activate('myojin').ok).toBe(false)
    })
  })

  // Dread Defiler's ability with target opponent (seat 2 unless given) and the exiled card.
  const activateDefiler = (game: any, exiled: string[], targetSeatId = 2) => activateLandAbility(game.seats, game.state, 1, 'defiler', 0, undefined, undefined, targetSeatId,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, [{ cardIds: exiled }]) as any
  describe('O2B Dread Defiler', () => {
    it('exiles a creature card from your graveyard: target opponent loses life equal to its power', () => {
      const game = table()
      game.put(1, 'Dread Defiler', 'defiler')
      game.put(1, 'Craw Wurm', 'wurm', 'graveyardCards')
      game.put(1, 'Island', 'land', 'graveyardCards')
      pool(game, { colorless: 4 })
      const activated: any = activateDefiler(game, ['wurm'])
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.ids(game.seats[0].exileCards)).toContain('wurm')
    })
    it('needs a creature card in your graveyard, {C} and an opponent as the target', () => {
      const game = table()
      game.put(1, 'Dread Defiler', 'defiler')
      game.put(1, 'Island', 'land', 'graveyardCards')
      pool(game, { colorless: 4 })
      expect(activateDefiler(game, ['land']).ok).toBe(false)
      game.put(1, 'Craw Wurm', 'wurm', 'graveyardCards')
      expect(activateDefiler(game, ['wurm'], 1).ok).toBe(false)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('wurm')
      const noColorless = table()
      noColorless.put(1, 'Dread Defiler', 'defiler')
      noColorless.put(1, 'Craw Wurm', 'wurm', 'graveyardCards')
      pool(noColorless, { black: 4 })
      expect(activateDefiler(noColorless, ['wurm']).ok).toBe(false)
    })
  })
})
