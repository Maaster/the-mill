// Consolidated test suite (25 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { activateLandAbility, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { table as __imp_table_1 } from './support/c3-table'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { attack, dealCombatDamage, advance, block } from './support/combat-table'
import { drainStack as drain, kill } from './support/table-helpers'
import { beginTurn, advanceCombatStep } from '../server/combat-rules.mjs'
import { activateLandAbility as __imp_activateLandAbility_2 } from '../server/rules-stack.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { spellFixtureTable as c7Table } from './support/table-helpers'

describe("s5b-prevention-triggers-and-x", () => {
  // S5B: a damage shield from flying creatures (Scarecrow), an end-step opponent choice (Starseer Mentor), a pay-to-grow attack trigger for every creature
  // (Anointer of Valor) and an X-sized library exile with free casts (Villainous Wealth).
  const NAMES = ['Scarecrow', 'Starseer Mentor', 'Anointer of Valor', 'Villainous Wealth', 'Serra Angel', 'Hill Giant', 'Grizzly Bears', 'Lightning Bolt', 'Craw Wurm', 'Island', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game: any = familyTable(cards)
    const hit = (sourceCardId: string, seat: number, amount: number) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      const error = dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) ?? 2 },
        { sourceCardId, targetSeatId: seat }, events, () => amount)
      expect(error).toBeUndefined()
      game.trigger(events)
    }
    return { ...game, hit, life: (seat: number) => game.seats[seat - 1].lifeTotal }
  }

  describe('S5B Scarecrow', () => {
    it('prevents damage dealt to you this turn by creatures with flying, not by other creatures', () => {
      const game = table()
      game.put(1, 'Scarecrow', 'crow'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      game.hit('angel', 1, 4)
      expect(game.life(1)).toBe(16)
      game.act('crow')
      game.hit('angel', 1, 4)
      expect(game.life(1)).toBe(16)
      game.hit('giant', 1, 3)
      expect(game.life(1)).toBe(13)
      // Creatures you control are not covered, and neither is damage to the opponent.
      game.put(1, 'Serra Angel', 'mine')
      game.hit('mine', 2, 4)
      expect(game.life(2)).toBe(16)
    })
    it('cannot be activated with only five mana', () => {
      const game = table()
      game.put(1, 'Scarecrow', 'crow')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
      expect((activateLandAbility(game.seats, game.state, 1, 'crow', 0) as any).ok).toBe(false)
      game.seats[0].manaCounters.colorless = 6
      expect((activateLandAbility(game.seats, game.state, 1, 'crow', 0) as any).ok).toBe(true)
    })
  })

  describe('S5B Starseer Mentor', () => {
    const endStep = (game: any) => game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    it('makes the opponent lose 3 life unless they sacrifice a nonland permanent or discard a card, only if you gained or lost life this turn', () => {
      const game = table()
      game.put(1, 'Starseer Mentor', 'mentor')
      endStep(game)
      expect(game.state.stack.length).toBe(0)
      game.state.lifeGainedBySeatThisTurn = { 1: 2 }
      endStep(game)
      game.drain([])
      expect(game.life(2)).toBe(17)
      // The opponent may instead discard a card.
      game.put(2, 'Island', 'spare', 'handCards')
      game.state.lifeGainedBySeatThisTurn = { 1: 2 }
      endStep(game)
      game.drain([undefined as any, 'yes'])
      expect(game.life(2)).toBe(17)
      expect(game.zone(2, 'graveyardCards')).toContain('spare')
      // Or sacrifice a nonland permanent.
      game.put(2, 'Sol Ring', 'ring')
      game.state.lifeGainedBySeatThisTurn = { 1: 2 }
      endStep(game)
      game.drain([undefined as any, 'yes'])
      expect(game.life(2)).toBe(17)
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
    })
  })

  describe('S5B Anointer of Valor', () => {
    it('puts a +1/+1 counter on any attacking creature if you pay {3}', () => {
      const game = table()
      game.put(1, 'Anointer of Valor', 'anointer'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.mana()
      game.drain(['pay'])
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('counts an opponent\'s attacking creature too, and does nothing if you decline to pay', () => {
      const game = table()
      game.put(2, 'Anointer of Valor', 'anointer'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain(['decline'])
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('S5B Villainous Wealth', () => {
    it('exiles the top X cards of target opponent\'s library and casts spells with mana value X or less from among them for free', () => {
      const game = table()
      const lib = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 2 })
      game.seats[1].mainDeck = [lib('Island', 'i1'), lib('Craw Wurm', 'wurm'), lib('Lightning Bolt', 'bolt')]
      game.put(1, 'Hill Giant', 'giant', 'battlefieldCards')
      const cast = game.cast('Villainous Wealth', { targetSeatId: 2 }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      const offered = game.state.pendingKeywordChoice.decision.options.map((card: any) => card.id ?? card.cardId)
      // Only Lightning Bolt (mana value 1) is offered: the Craw Wurm costs more than X = 2.
      expect(offered).toEqual(['bolt'])
      const bolt = game.seats[1].exileCards.find((card: any) => card.id === 'bolt')
      const free: any = castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(bolt), { targetCardId: 'giant' }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(free.ok, free.error).toBe(true)
      game.drain(['decline'])
      // X = 2 exiles Lightning Bolt and Craw Wurm; the Island stays.
      expect(game.seats[1].mainDeck.map((card: any) => card.id)).toEqual(['i1'])
      expect(game.zone(2, 'exileCards')).toContain('wurm')
      expect(game.seats[1].exileCards.map((card: any) => card.id)).not.toContain('bolt')
      expect(game.life(1)).toBe(20)
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
    })
  })
})

describe("s5c-upkeep-counter-and-reveal", () => {
  // S5C: an each-upkeep damage enchantment with a free-spell punisher (Roiling Vortex), a counterspell whose cast trigger lets any player pay life
  // (Dash Hopes) and a God that reveals the top card of your library (Nylea, Keen-Eyed).
  const NAMES = ['Roiling Vortex', 'Dash Hopes', 'Nylea, Keen-Eyed', 'Lightning Bolt', 'Ornithopter', 'Grizzly Bears', "Angel's Mercy", 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const life = (game: any, seat: number) => game.seats[seat - 1].lifeTotal

  describe('S5C Roiling Vortex', () => {
    it('deals 1 damage to each player at their own upkeep', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Roiling Vortex', 'vortex')
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }]); game.drain([])
      expect([life(game, 1), life(game, 2)]).toEqual([20, 19])
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }]); game.drain([])
      expect([life(game, 1), life(game, 2)]).toEqual([19, 19])
    })
    it('deals 5 damage to a player who casts a spell without spending mana, and none for a spell paid with mana', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Roiling Vortex', 'vortex')
      game.run('Grizzly Bears')
      expect(life(game, 1)).toBe(20)
      game.run('Ornithopter')
      expect(life(game, 1)).toBe(15)
    })
    it('stops your opponents from gaining life this turn for {R}', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Roiling Vortex', 'vortex')
      game.act('vortex')
      const cast = game.cast("Angel's Mercy", {}, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      game.drain([])
      expect(life(game, 2)).toBe(20)
      // Your own life gain is not restricted.
      const mine = game.cast("Angel's Mercy", {}, {}, 1)
      expect(mine.ok, mine.error).toBe(true)
      game.drain([])
      expect(life(game, 1)).toBe(27)
    })
  })

  describe('S5C Dash Hopes', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      const boltId = game.state.stack[game.state.stack.length - 1].id
      const hopes = game.cast('Dash Hopes', { targetStackObjectId: boltId, stackObjectId: boltId }, {}, 1)
      expect(hopes.ok, hopes.error).toBe(true)
      game.trigger(hopes.events ?? [])
      return { game, boltId }
    }
    it('is countered when a player pays 5 life, and then does not counter the spell', () => {
      const { game } = setup()
      game.drain(['yes'])
      expect(life(game, 1)).toBe(15 - 3)
      expect(game.zone(1, 'graveyardCards')).toContain('Dash Hopes-spell')
    })
    it('counters the targeted spell if nobody pays 5 life', () => {
      const { game } = setup()
      game.drain(['no', 'no'])
      expect(life(game, 1)).toBe(20)
      expect(life(game, 2)).toBe(20)
      expect(game.zone(2, 'graveyardCards')).toContain('Lightning Bolt-spell')
    })
  })

  describe('S5C Nylea, Keen-Eyed', () => {
    it('is not a creature while devotion to green is under five, and makes creature spells cost {1} less', () => {
      const game: any = familyTable(cards)
      const nylea = game.put(1, 'Nylea, Keen-Eyed', 'nylea')
      const view = game.view(nylea)
      expect(view.typeLine).not.toContain('Creature')
      expect(view.typeLine).toContain('God')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
      const cast = game.castRaw(1, 'Grizzly Bears', 'bears-spell', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.put(1, 'Island', 'sol', 'handCards')
      expect(game.castRaw(1, 'Ornithopter', 'orn-spell', {}, {}).ok).toBe(false)
    })
    it('reveals the top card: a creature card goes to your hand, otherwise you may put it into your graveyard', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Nylea, Keen-Eyed', 'nylea')
      const lib = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
      game.seats[0].mainDeck = [lib('Island', 'land'), lib('Grizzly Bears', 'bear')]
      game.act('nylea')
      expect(game.zone(1, 'handCards')).toContain('bear')
      game.act('nylea', {}, ['yes'])
      expect(game.zone(1, 'graveyardCards')).toContain('land')
      game.seats[0].mainDeck = [lib('Island', 'land2')]
      game.act('nylea', {}, ['no'])
      expect(game.seats[0].mainDeck.map((card: any) => card.id)).toEqual(['land2'])
    })
  })
})

describe("s5d-stella-and-chroma", () => {
  // S5D: your second spell each turn exiles the top card to play, a tap ability that copies your instant or sorcery after three spells (Stella Lee),
  // and chroma counted in the graveyard (Umbra Stalker, the devotion quantity's `zone: 'graveyard'`).
  const NAMES = ['Stella Lee, Wild Card', 'Umbra Stalker', 'Lightning Bolt', 'Grizzly Bears', 'Ornithopter', 'Doom Blade', 'Vampire Nighthawk', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('S5D Stella Lee, Wild Card', () => {
    it('exiles the top card of your library with a play permission when you cast your second spell each turn, not the first or third', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Stella Lee, Wild Card', 'stella')
      const lib = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
      game.seats[0].mainDeck = [lib('Forest', 'f1'), lib('Island', 'i1'), lib('Hill Giant', 'g1')]
      game.run('Grizzly Bears')
      expect(game.seats[0].exileCards).toHaveLength(0)
      game.run('Ornithopter')
      expect(game.zone(1, 'exileCards')).toEqual(['g1'])
      expect(game.seats[0].exileCards[0].landImpulsePermission?.kind).toBe('play')
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.zone(1, 'exileCards')).toEqual(['g1'])
    })
    it('copies your instant or sorcery for {T} only after you have cast three spells this turn', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Stella Lee, Wild Card', 'stella')
      game.run('Grizzly Bears'); game.run('Ornithopter')
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 2 })
      expect(bolt.ok, bolt.error).toBe(true)
      const boltId = game.state.stack[game.state.stack.length - 1].id
      // Two spells were cast before the Bolt, so it is the third: the copy may be made.
      const copy = game.activate('stella', { targetStackObjectId: boltId })
      expect(copy.ok, copy.error).toBe(true)
      game.trigger(copy.events ?? [])
      game.drain([])
      expect(game.seats[1].lifeTotal).toBe(14)
    })
    it('cannot copy before three spells were cast this turn', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Stella Lee, Wild Card', 'stella')
      game.run('Grizzly Bears')
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 2 })
      expect(bolt.ok, bolt.error).toBe(true)
      const boltId = game.state.stack[game.state.stack.length - 1].id
      expect(game.activate('stella', { targetStackObjectId: boltId }).ok).toBe(false)
    })
  })

  describe('S5D Umbra Stalker', () => {
    it('is as big as the number of black mana symbols in the mana costs of cards in your graveyard', () => {
      const game: any = familyTable(cards)
      const stalker = game.put(1, 'Umbra Stalker', 'stalker')
      expect(game.view(stalker).power).toBe(0)
      game.put(1, 'Doom Blade', 'blade', 'graveyardCards')
      game.put(1, 'Vampire Nighthawk', 'hawk', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Vampire Nighthawk', 'theirs', 'graveyardCards')
      const view = game.view(stalker)
      expect([view.power, view.toughness]).toEqual([3, 3])
    })
  })
})

describe("s5e-graveyard-return-and-dragons", () => {
  const table = __imp_table_1
  // S5E: Eerie returns the card from the graveyard (Fear of Infinity) and Dragons' combat damage puts a permanent card of that mana value or less from your hand onto the battlefield (Broodcaller Scourge).
  const NAMES = ['Walk-In Closet // Forgotten Cellar', 'Fear of Infinity', 'Broodcaller Scourge', 'Shivan Dragon', 'Grizzly Bears', 'Craw Wurm', 'Hill Giant', 'Island', 'Pacifism']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const entered = (game: any, id: string, name: string, typeLine: string, seatId: number) =>
    game.trigger([{ type: 'permanent-entered', cardId: id, seatId, ownerSeatId: seatId, cardName: name, name, typeLine, sourceZone: 'hand' }])

  describe('S5E Fear of Infinity', () => {
    it('returns from your graveyard to your hand when an enchantment you control enters, if you choose to', () => {
      const game = table(cards)
      game.put(1, 'Fear of Infinity', 'fear', 'graveyardCards')
      // RV42: the Aura needs something to enchant, or it goes to the graveyard (704.5m).
      game.put(1, 'Grizzly Bears', 'bears')
      Object.assign(game.put(1, 'Pacifism', 'pacifism'), { attachedToCardId: 'bears' })
      entered(game, 'pacifism', 'Pacifism', 'Enchantment — Aura', 1)
      drain(game, ['no'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['fear'])
      entered(game, 'pacifism', 'Pacifism', 'Enchantment — Aura', 1)
      drain(game, ['yes'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['fear'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual([])
    })
    it('does nothing for a creature, an opponent\'s enchantment, or from the battlefield', () => {
      const game = table(cards)
      game.put(1, 'Fear of Infinity', 'fear', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Pacifism', 'theirs')
      entered(game, 'bears', 'Grizzly Bears', 'Creature — Bear', 1)
      entered(game, 'theirs', 'Pacifism', 'Enchantment — Aura', 2)
      expect(game.state.stack).toHaveLength(0)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['fear'])
    })
    it('also returns when you fully unlock a Room, not for the first door', () => {
      const game: any = table(cards)
      game.put(1, 'Fear of Infinity', 'fear', 'graveyardCards')
      const room = { ...structuredClone(cards.get('Walk-In Closet // Forgotten Cellar')), id: 'room', ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, unlockedRoomDoors: [] }
      game.seats[0].battlefieldCards.push(room)
      const unlock = (door: number) => {
        const events: any[] = []
        const result: any = executeRuleInstruction(game.seats, game.state, { id: 'unlock', kind: 'ability', sourceCardId: 'room', controllerSeatId: 1 },
          { type: 'effectProgram', program: [{ op: 'unlockDoor', objects: { card: 'room' }, door }] }, events)
        expect(result?.error, result?.error).toBeUndefined()
        game.trigger(events)
      }
      unlock(0)
      expect(game.state.stack).toHaveLength(0)
      unlock(1)
      drain(game, ['yes'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['fear'])
    })
  })

  describe('S5E Broodcaller Scourge', () => {
    it('puts a permanent card from your hand with mana value up to the damage dealt by a Dragon onto the battlefield', () => {
      const game = table(cards)
      game.put(1, 'Broodcaller Scourge', 'scourge'); game.put(1, 'Shivan Dragon', 'dragon')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards'); game.put(1, 'Craw Wurm', 'wurm', 'handCards'); game.put(1, 'Island', 'island', 'handCards')
      attack(game, 'dragon'); drain(game)
      dealCombatDamage(game)
      // 5 damage: Grizzly Bears (2) and the Island (0) are legal, the Craw Wurm (6) is not.
      drain(game, ['bears'])
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.onBattlefield(1, 'wurm')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(15)
    })
    it('"that damage" is the damage all your Dragons dealt that player together (the 27,000 step)', () => {
      const game = table(cards)
      game.put(1, 'Broodcaller Scourge', 'scourge'); game.put(1, 'Shivan Dragon', 'dragon')
      game.put(1, 'Craw Wurm', 'wurm', 'handCards')
      attack(game, 'dragon', 'scourge'); drain(game)
      dealCombatDamage(game)
      // 5 + 5 damage: the Craw Wurm (6) is legal, though no single Dragon dealt 6.
      drain(game, ['wurm'])
      expect(game.onBattlefield(1, 'wurm')).toBeTruthy()
    })
    it('does nothing when a non-Dragon deals the damage', () => {
      const game = table(cards)
      game.put(1, 'Broodcaller Scourge', 'scourge'); game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      attack(game, 'giant'); drain(game)
      dealCombatDamage(game)
      expect(game.state.stack).toHaveLength(0)
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
    })
  })
})

describe("s5f-human-counters-and-common-color", () => {
  const table = __imp_table_1
  // S5F: a draw once each turn when counters are put on Humans you control (Cloaked Cadet), and an Aura whose +3/+3 is lost when the enchanted creature
  // shares the most common color (Heroic Defiance).
  const NAMES = ['Cloaked Cadet', 'Heroic Defiance', 'Grizzly Bears', 'Hill Giant', 'Savannah Lions', 'Serra Angel', 'Craw Wurm', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('S5F Cloaked Cadet', () => {
    it('draws a card when training puts a +1/+1 counter on it, a Human you control', () => {
      const game = table(cards)
      game.put(1, 'Cloaked Cadet', 'cadet'); game.put(1, 'Hill Giant', 'giant')
      attack(game, 'cadet', 'giant'); drain(game)
      expect(game.onBattlefield(1, 'cadet').plusOneCounters).toBe(1)
      expect(game.seats[0].handCards).toHaveLength(1)
    })
    it('does not draw when no counter is put on a Human: Training needs a creature with greater power', () => {
      const game = table(cards)
      game.put(1, 'Cloaked Cadet', 'cadet'); game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'cadet', 'bears'); drain(game)
      expect(game.onBattlefield(1, 'cadet').plusOneCounters ?? 0).toBe(0)
      expect(game.seats[0].handCards).toHaveLength(0)
    })
    it('does not draw for counters put on a creature that is not a Human', () => {
      const game = table(cards)
      game.put(1, 'Cloaked Cadet', 'cadet'); game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'counter-added', cardId: 'bears', seatId: 1, counterType: '+1/+1', amount: 1, putByCardSeatId: 1, putBySeatId: 1 }])
      drain(game)
      expect(game.seats[0].handCards).toHaveLength(0)
    })
  })

  describe('S5F Heroic Defiance', () => {
    const board = (extra?: string) => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      if (extra) game.put(2, extra, 'extra')
      const aura = game.put(1, 'Heroic Defiance', 'aura')
      aura.attachedToCardId = 'bears'
      return { game, bears }
    }
    it('gives +3/+3 unless the enchanted creature shares a color with the most common color among permanents', () => {
      // Green Bears and the white Aura tie for most common: the Bears share a color with a color tied for most common, so no bonus.
      const tied = board()
      expect([tied.game.view(tied.bears).power, tied.game.view(tied.bears).toughness]).toEqual([2, 2])
      // A second white permanent makes white the most common color alone: the green Bears get +3/+3.
      const white = board('Savannah Lions')
      expect([white.game.view(white.bears).power, white.game.view(white.bears).toughness]).toEqual([5, 5])
      // A second green permanent makes green the most common color: no bonus.
      const green = board('Craw Wurm')
      expect(green.game.view(green.bears).power).toBe(2)
    })
  })
})

describe("s5g-lore-drakkis", () => {
  // S5G: Mutate {U/R}{U/R} written in the definition, and the return of an instant or sorcery card when it mutates.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Lore Drakkis', 'Grizzly Bears', 'Lightning Bolt', 'Hill Giant', 'Island']) })
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }

  describe('S5G Lore Drakkis', () => {
    const mutate = (mana: Record<string, number>) => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      const spell = game.put(1, 'Lore Drakkis', 'drakkis', 'handCards')
      pool(game, mana)
      const cast = game.castRaw(1, 'Lore Drakkis', 'drakkis', { targetCardId: 'bears' }, { mutate: true, mutateTop: true })
      return { game, cast, spell }
    }
    it('mutates for one blue or red mana per hybrid symbol, then returns an instant or sorcery card from your graveyard', () => {
      for (const mana of [{ blue: 2 }, { red: 2 }, { blue: 1, red: 1 }] as Record<string, number>[]) {
        const { game, cast } = mutate(mana)
        expect(cast.ok, cast.error).toBe(true)
        game.resolve()
        game.drain(['bolt'])
        expect(game.zone(1, 'handCards')).toContain('bolt')
        expect(game.zone(1, 'graveyardCards')).toContain('dead')
        expect(game.view(game.onBattlefield(1, 'bears')).name).toBe('Lore Drakkis')
      }
    })
    it('cannot mutate with green mana or with one mana', () => {
      expect(mutate({ green: 2 }).cast.ok).toBe(false)
      expect(mutate({ blue: 1 }).cast.ok).toBe(false)
    })
  })
})

describe("s5h-gigantoplasm", () => {
  // S5H: enters as a copy of a creature with "{X}: This creature has base power and toughness X/X."
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Gigantoplasm', 'Hill Giant', 'Grizzly Bears', 'Island']) })

  describe('S5H Gigantoplasm', () => {
    it('copies a creature and its {X} ability sets base power and toughness to X/X', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.run('Gigantoplasm', {}, {}, ['giant'])
      const copy = game.onBattlefield(1, 'Gigantoplasm-spell')
      expect(game.view(copy).name).toBe('Hill Giant')
      expect([game.view(copy).power, game.view(copy).toughness]).toEqual([3, 3])
      game.act('Gigantoplasm-spell', { xValue: 6 })
      expect([game.view(copy).power, game.view(copy).toughness]).toEqual([6, 6])
      game.act('Gigantoplasm-spell', { xValue: 1 })
      expect([game.view(copy).power, game.view(copy).toughness]).toEqual([1, 1])
    })
    it('has no such ability when it does not copy anything', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.run('Gigantoplasm', {}, {}, [''])
      expect(game.onBattlefield(1, 'Gigantoplasm-spell')).toBeUndefined()
    })
  })
})

describe("s6a-no-missing-line", () => {
  const activateLandAbility = __imp_activateLandAbility_2
  const table = __imp_table_1
  // S6A: Commander's Insignia, Smokebraider, Harsh Mentor, The Scarlet Witch, Smoke, Plasma Bolt, Hymn of the Faller.
  const NAMES = ["Commander's Insignia", 'Smokebraider', 'Harsh Mentor', 'The Scarlet Witch', 'Smoke', 'Plasma Bolt', 'Hymn of the Faller',
    'Grizzly Bears', 'Hill Giant', 'Flamekin Harbinger', 'Prodigal Pyromancer', 'Sol Ring', 'Shock', 'Lightning Bolt', 'Island', 'Mountain', 'Doom Blade', 'Wrath of God', 'Lava Axe']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const mana = (game: any, pool: any) => { game.seats[0].manaCounters = { ...none, ...pool } }

  describe("S6A Commander's Insignia", () => {
    it('gives your creatures +1/+1 for each commander cast from the command zone, and not the opponent\'s', () => {
      const game = table(cards)
      game.put(1, "Commander's Insignia", 'insignia')
      const mine = game.put(1, 'Grizzly Bears', 'mine'); const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.view(mine).power).toBe(2)
      game.seats[0].commanderCastCounts = { commander: 2 }
      expect(game.view(mine).power).toBe(4)
      expect(game.view(mine).toughness).toBe(4)
      expect(game.view(theirs).power).toBe(2)
    })
  })

  describe('S6A Smokebraider', () => {
    it('adds two mana in any combination of colors that only Elemental spells can spend', () => {
      const game = table(cards)
      game.put(1, 'Smokebraider', 'braider')
      mana(game, {})
      const result = game.activate('braider', { colors: ['red', 'green'] })
      expect(result.ok, result.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      const pool = game.seats[0].restrictedManaCounters['chosen-type:elemental']
      expect(pool.red).toBe(1)
      expect(pool.green).toBe(1)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      expect(game.cast(1, 'Flamekin Harbinger', 'harbinger').ok).toBe(true)
    })
  })

  describe('S6A Harsh Mentor', () => {
    it('deals 2 damage to an opponent who activates a non-mana ability of a creature, and not for a mana ability', () => {
      const game = table(cards)
      game.put(1, 'Harsh Mentor', 'mentor'); game.put(2, 'Prodigal Pyromancer', 'tim'); game.put(2, 'Sol Ring', 'ring')
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const ring: any = activateLandAbility(game.seats, game.state, 2, 'ring', 0)
      expect(ring.ok, ring.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(20)
      const result: any = activateLandAbility(game.seats, game.state, 2, 'tim', 0, undefined, undefined, 1)
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
  })

  describe('S6A The Scarlet Witch', () => {
    it('makes instants and sorceries with mana value 4 or more cost {X} less, X her power', () => {
      const game = table(cards)
      game.put(1, 'The Scarlet Witch', 'witch')
      mana(game, { white: 0, colorless: 1, blue: 2 })
      // Wrath of God costs {2}{W}{W}: two less leaves {W}{W}; no white mana here.
      expect(game.cast(1, 'Wrath of God', 'wrath').ok).toBe(false)
      mana(game, { white: 2 })
      expect(game.cast(1, 'Wrath of God', 'wrath2').ok).toBe(true)
      // A spell with mana value under 4 gets no reduction.
      const cheap = table(cards)
      cheap.put(1, 'The Scarlet Witch', 'witch')
      cheap.put(2, 'Grizzly Bears', 'foe')
      mana(cheap, { black: 1 })
      expect(cheap.cast(1, 'Doom Blade', 'blade', { targetCardId: 'foe' }).ok).toBe(false)
    })
  })

  describe('S6A Smoke', () => {
    it('lets each player untap only one creature in their untap step', () => {
      const game = table(cards)
      game.put(1, 'Smoke', 'smoke')
      for (const id of ['a', 'b']) { game.put(2, 'Grizzly Bears', id); game.onBattlefield(2, id).rotation = 90 }
      game.put(2, 'Sol Ring', 'ring'); game.onBattlefield(2, 'ring').rotation = 90
      const untap: any = beginTurn(game.seats, game.state, 2)
      expect(untap.optionalUntapCardIds).toEqual(expect.arrayContaining(['a', 'b']))
      expect((advanceCombatStep(game.seats, untap) as any).error).toMatch(/no more than 1 permanent/)
      expect((advanceCombatStep(game.seats, untap, [], ['b']) as any).ok).toBe(true)
      expect(game.onBattlefield(2, 'ring').rotation).toBe(0)
    })
  })

  describe('S6A Plasma Bolt', () => {
    it('deals 2 damage, or 3 with void', () => {
      for (const voided of [false, true]) {
        const game = table(cards)
        if (voided) game.state.nonlandPermanentLeftBattlefieldThisTurn = true
        mana(game, { red: 1 })
        expect(game.cast(1, 'Plasma Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
        drain(game)
        expect(game.seats[1].lifeTotal).toBe(voided ? 17 : 18)
      }
    })
    it('a spell warped this turn is also void', () => {
      const game = table(cards)
      game.state.spellWarpedThisTurn = true
      expect(game.cast(1, 'Plasma Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })

  describe('S6A Hymn of the Faller', () => {
    it('surveils 1, draws a card and loses 1 life; with void it draws another card', () => {
      for (const voided of [false, true]) {
        const game = table(cards)
        if (voided) game.state.nonlandPermanentLeftBattlefieldThisTurn = true
        expect(game.cast(1, 'Hymn of the Faller', 'hymn').ok).toBe(true)
        game.resolve()
        // The surveil is pending before anything is drawn; keep the top card.
        expect(game.seats[0].pendingInspection).toBeTruthy()
        expect(game.seats[0].handCards).toHaveLength(0)
        const done: any = resolveInspection(game.seats[0], ['top'], [0])
        expect(done.ok, done.error).toBe(true)
        game.state.pendingInspectionSeatId = null
        drain(game)
        expect(game.seats[0].handCards).toHaveLength(voided ? 2 : 1)
        expect(game.seats[0].lifeTotal).toBe(19)
      }
    })
  })
})

describe("s6b-no-missing-line", () => {
  const table = __imp_table_1
  // S6B: Sakiko, Mother of Summer, Mark of Sakiko, Opera Love Song, Psychic Spear, Vines of Vastwood, Rootha, Scientist Supreme of A.I.M.
  const NAMES = ['Sakiko, Mother of Summer', 'Mark of Sakiko', 'Opera Love Song', 'Psychic Spear', 'Vines of Vastwood', 'Rootha, Mercurial Artist',
    'Scientist Supreme of A.I.M.', 'Grizzly Bears', 'Hill Giant', 'Spectral Sailor', 'Reach Through Mists', 'Lightning Bolt', 'Crystal Ball', 'Prodigal Pyromancer', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const damage = (game: any, id: string, combat = true) => game.trigger([{ type: 'damage-dealt', sourceCardId: id, targetSeatId: 2, amount: 2, combatDamage: combat, seatId: 1 }])
  const stackTarget = (game: any, source: string, stackObjectId: string) => activateLandAbility(game.seats, game.state, 1, source, 0, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, stackObjectId) as any

  describe('S6B Sakiko, Mother of Summer', () => {
    it('adds that much {G} when a creature you control deals combat damage to a player, and not for other damage or the opponent\'s creatures', () => {
      const game = table(cards)
      game.put(1, 'Sakiko, Mother of Summer', 'sakiko'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { ...none }
      damage(game, 'bears', false); drain(game)
      expect(game.seats[0].manaCounters.green).toBe(0)
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'giant', targetSeatId: 1, amount: 3, combatDamage: true, seatId: 2 }]); drain(game)
      expect(game.seats[0].manaCounters.green).toBe(0)
      damage(game, 'bears'); drain(game)
      expect(game.seats[0].manaCounters.green).toBe(2)
    })
  })

  describe('S6B Mark of Sakiko', () => {
    it('gives the enchanted creature the mana trigger, and no other creature', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'other')
      game.put(1, 'Mark of Sakiko', 'mark').attachedToCardId = 'bears'
      game.seats[0].manaCounters = { ...none }
      damage(game, 'other'); drain(game)
      expect(game.seats[0].manaCounters.green).toBe(0)
      damage(game, 'bears'); drain(game)
      expect(game.seats[0].manaCounters.green).toBe(2)
    })
  })

  describe('S6B Opera Love Song', () => {
    it('exiles the top two cards to play until your next end step', () => {
      const game = table(cards)
      const top = game.ids(game.seats[0].mainDeck).slice(-2)
      expect(game.cast(1, 'Opera Love Song', 'song', {}, { modeIndexes: [0] }).ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].exileCards).sort()).toEqual([...top].sort())
      expect(game.seats[0].mainDeck).toHaveLength(2)
    })
    it('gives one or two target creatures +2/+0', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b')
      const cast = game.cast(1, 'Opera Love Song', 'song', { targetCardIds: ['a', 'b'] }, { modeIndexes: [1] })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'a')).power).toBe(4)
      expect(game.view(game.onBattlefield(1, 'a')).toughness).toBe(2)
      expect(game.view(game.onBattlefield(2, 'b')).power).toBe(5)
      expect(game.cast(1, 'Opera Love Song', 'song2', { targetCardIds: [] }, { modeIndexes: [1] }).ok).toBe(false)
    })
  })

  describe('S6B Psychic Spear', () => {
    const spearTable = (...hand: [string, string][]) => c7Table(cards, (copy: any, seats: any[]) => seats[1].handCards.push(...hand.map(([name, id]) => copy(name, id, 2))))
    it('discards the Spirit or Arcane card you choose, and no other card', () => {
      const game = spearTable(['Spectral Sailor', 'spirit'], ['Reach Through Mists', 'arcane'], ['Grizzly Bears', 'bears'])
      expect(game.cast('Psychic Spear', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve(['arcane'])
      expect(game.ids(2, 'graveyardCards')).toContain('arcane')
      expect(game.ids(2, 'graveyardCards')).not.toContain('spirit')
      expect(game.ids(2, 'handCards').sort()).toEqual(['bears', 'spirit'])
    })
    it('takes nothing when the hand has no Spirit or Arcane card', () => {
      const game = spearTable(['Grizzly Bears', 'bears'])
      expect(game.cast('Psychic Spear', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2, 'handCards')).toEqual(['bears'])
      expect(game.ids(2, 'graveyardCards')).not.toContain('bears')
    })
  })

  describe('S6B Vines of Vastwood', () => {
    it("stops your opponents' spells from targeting it this turn, and +4/+4 only when kicked", () => {
      const plain = table(cards)
      plain.put(1, 'Grizzly Bears', 'bears')
      expect(plain.cast(1, 'Vines of Vastwood', 'vines', { targetCardId: 'bears' }).ok).toBe(true)
      drain(plain)
      expect(plain.view(plain.onBattlefield(1, 'bears')).power).toBe(2)
      plain.state.prioritySeatId = 2
      expect(plain.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(false)
      plain.state.prioritySeatId = 1
      expect(plain.cast(1, 'Lightning Bolt', 'bolt1', { targetCardId: 'bears' }).ok).toBe(true)
      const kicked = table(cards)
      kicked.put(1, 'Grizzly Bears', 'bears')
      expect(kicked.cast(1, 'Vines of Vastwood', 'vines', { targetCardId: 'bears' }, { costs: { optional: ['kicker'] } }).ok).toBe(true)
      drain(kicked)
      expect(kicked.view(kicked.onBattlefield(1, 'bears')).power).toBe(6)
      expect(kicked.view(kicked.onBattlefield(1, 'bears')).toughness).toBe(6)
    })
  })

  describe("S6B Vines of Vastwood on an opponent's creature (RV31)", () => {
    it("'your opponents' are the caster's: the caster may still target it, its controller (an opponent) can't", () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Vines of Vastwood', 'vines', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(2, 'giant')).keywords ?? []).not.toContain('Hexproof')
      expect(game.cast(1, 'Lightning Bolt', 'bolt1', { targetCardId: 'giant' }).ok).toBe(true)
      game.state.prioritySeatId = 2
      expect(game.cast(2, 'Lightning Bolt', 'bolt2', { targetCardId: 'giant' }).ok).toBe(false)
    })
  })

  describe('S6B Rootha, Mercurial Artist', () => {
    it('returns to hand to copy an instant or sorcery spell you control, not an opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'Rootha, Mercurial Artist', 'rootha')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      const act = stackTarget(game, 'rootha', game.state.stack.at(-1).id)
      expect(act.ok, act.error).toBe(true)
      expect(game.ids(game.seats[0].handCards)).toContain('rootha')
      expect(game.onBattlefield(1, 'rootha')).toBeUndefined()
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(14)
      const other = table(cards)
      other.put(1, 'Rootha, Mercurial Artist', 'rootha')
      other.state.prioritySeatId = 2
      expect(other.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      other.state.prioritySeatId = 1
      expect(stackTarget(other, 'rootha', other.state.stack.at(-1).id).ok).toBe(false)
    })
  })

  describe('S6B Scientist Supreme of A.I.M.', () => {
    it('pays 2 life to copy an artifact source\'s ability, once each turn and only on your turn', () => {
      const game = table(cards)
      game.put(1, 'Scientist Supreme of A.I.M.', 'sci'); game.put(1, 'Crystal Ball', 'ball')
      expect(game.activate('ball').ok).toBe(true)
      const ability = game.state.stack[0].id
      const act = stackTarget(game, 'sci', ability)
      expect(act.ok, act.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.state.stack).toHaveLength(2)
      expect(stackTarget(game, 'sci', ability).ok).toBe(false)
      const other = table(cards)
      other.put(1, 'Scientist Supreme of A.I.M.', 'sci'); other.put(1, 'Crystal Ball', 'ball')
      expect(other.activate('ball').ok).toBe(true)
      other.state.activeSeatId = 2
      expect(stackTarget(other, 'sci', other.state.stack[0].id).ok).toBe(false)
      const creature = table(cards)
      creature.put(1, 'Scientist Supreme of A.I.M.', 'sci'); creature.put(1, 'Prodigal Pyromancer', 'pyro'); creature.put(2, 'Grizzly Bears', 'bears')
      expect(creature.activate('pyro', { targetCardId: 'bears' }).ok).toBe(true)
      expect(stackTarget(creature, 'sci', creature.state.stack[0].id).ok).toBe(false)
    })
  })
})

describe("s6c-no-missing-line", () => {
  const table = __imp_table_1
  // S6C: Nylea's Intervention, Intrude on the Mind.
  const NAMES = ["Nylea's Intervention", 'Intrude on the Mind', 'Grizzly Bears', 'Serra Angel', 'Storm Crow', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe("S6C Nylea's Intervention", () => {
    it('searches for up to X land cards and puts them into your hand', () => {
      const game = table(cards)
      game.seats[0].mainDeck = []
      for (const id of ['f1', 'f2', 'f3']) game.put(1, 'Forest', id, 'mainDeck')
      game.seats[0].manaCounters = { ...none, green: 2, colorless: 2 }
      const cast = game.cast(1, "Nylea's Intervention", 'nylea', {}, { modeIndexes: [0], xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['f1', 'f2'])
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['f1', 'f2'])
      expect(game.ids(game.seats[0].mainDeck)).toEqual(['f3'])
    })
    it('deals twice X damage to each creature with flying, and none to others', () => {
      const game = table(cards)
      game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Storm Crow', 'crow'); game.put(2, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...none, green: 2, colorless: 2 }
      const cast = game.cast(1, "Nylea's Intervention", 'nylea', {}, { modeIndexes: [1], xValue: 1 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(2, 'crow')).toBeUndefined()
      expect(game.onBattlefield(1, 'angel').damageMarked).toBe(2)
      expect(game.onBattlefield(2, 'bears').damageMarked ?? 0).toBe(0)
    })
  })

  describe('S6C Intrude on the Mind', () => {
    const piles = (game: any, firstPile: string[], chosen: 'pile-one' | 'pile-two') => {
      for (let guard = 0; guard < 14 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const type = choice.decision.type
        const answered = type === 'choosePlayer' ? game.answer(choice.chooserSeatId, { seatId: 2 })
          : type === 'chooseObjects' ? game.answer(choice.chooserSeatId, { values: firstPile })
            : game.answer(choice.chooserSeatId, { value: chosen })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      }
    }
    const library = (game: any, ids: string[]) => { game.seats[0].mainDeck = []; ids.forEach((id) => game.put(1, 'Island', id, 'mainDeck')) }
    it('puts the chosen pile into your hand and makes a Thopter with a counter for each card of the other pile', () => {
      const game = table(cards)
      library(game, ['x1', 'x2', 'x3', 'x4', 'x5', 'x6'])
      expect(game.cast(1, 'Intrude on the Mind', 'intrude').ok).toBe(true)
      piles(game, ['x6', 'x5'], 'pile-two')
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['x2', 'x3', 'x4'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['intrude', 'x5', 'x6'])
      const thopter = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Thopter')
      expect(thopter).toBeTruthy()
      const view = game.view(thopter)
      expect([view.power, view.toughness]).toEqual([2, 2])
      expect(view.typeLine).toContain('Artifact')
      expect(view.keywords ?? []).toContain('Flying')
    })
    it('counts the other pile when the first pile is chosen', () => {
      const game = table(cards)
      library(game, ['x1', 'x2', 'x3', 'x4', 'x5', 'x6'])
      expect(game.cast(1, 'Intrude on the Mind', 'intrude').ok).toBe(true)
      piles(game, ['x6'], 'pile-one')
      expect(game.ids(game.seats[0].handCards)).toEqual(['x6'])
      const view = game.view(game.seats[0].battlefieldCards.find((card: any) => card.name === 'Thopter'))
      expect([view.power, view.toughness]).toEqual([4, 4])
    })
  })
})

describe("s6d-no-missing-line", () => {
  const table = __imp_table_1
  // S6D: Nexos, Hurkyl's Final Meditation.
  const NAMES = ['Nexos', "Hurkyl's Final Meditation", 'Blaze', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Sol Ring', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('S6D Nexos', () => {
    it('gives your basic lands a {T} mana ability for {C}{C} that only pays costs containing {X}', () => {
      const game = table(cards)
      game.put(1, 'Nexos', 'nexos'); game.put(1, 'Forest', 'forest'); game.put(2, 'Forest', 'theirs'); game.put(1, 'Sol Ring', 'ring')
      game.seats[0].manaCounters = { ...none }
      const granted = game.activate('forest')
      expect(granted.ok, granted.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      const total = Object.values(game.seats[0].restrictedManaCounters ?? {}).reduce((sum: number, pool: any) => sum + (pool?.colorless ?? 0), 0)
      expect(total).toBe(2)
      expect(game.onBattlefield(1, 'forest').rotation).toBe(90)
      // The ability is only on your basic lands.
      expect(game.activate('ring', { index: 5 }).ok).toBe(false)
      const opponents = table(cards)
      opponents.put(1, 'Nexos', 'nexos'); opponents.put(2, 'Forest', 'theirs')
      expect((opponents as any).activate('theirs').ok).toBe(false)
    })
  })

  describe("S6D Hurkyl's Final Meditation", () => {
    const seven = { ...none, blue: 3, colorless: 4 }
    it('returns all nonland permanents to their owners\' hands and ends the turn', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.put(2, 'Forest', 'land')
      game.seats[0].manaCounters = { ...seven }
      const cast = game.cast(1, "Hurkyl's Final Meditation", 'hurkyl')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('mine')
      expect(game.ids(game.seats[1].handCards)).toContain('theirs')
      expect(game.onBattlefield(2, 'land')).toBeTruthy()
      expect(game.onBattlefield(1, 'mine')).toBeUndefined()
      expect(game.state.step).toBe('endStep')
    })
    it('costs {3} more during turns other than yours', () => {
      const own = table(cards)
      own.seats[0].manaCounters = { ...seven }
      expect(own.cast(1, "Hurkyl's Final Meditation", 'hurkyl').ok).toBe(true)
      const other = table(cards)
      other.state.activeSeatId = 2
      other.seats[0].manaCounters = { ...seven }
      expect(other.cast(1, "Hurkyl's Final Meditation", 'hurkyl').ok).toBe(false)
      other.seats[0].manaCounters = { ...none, blue: 3, colorless: 7 }
      expect(other.cast(1, "Hurkyl's Final Meditation", 'hurkyl').ok).toBe(true)
    })
  })
})

describe("s6e-no-missing-line", () => {
  const table = __imp_table_1
  // S6E: Hermitic Herbalist.
  const NAMES = ['Hermitic Herbalist', 'Grizzly Bears', 'Lightning Bolt', 'Environmental Sciences', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('S6E Hermitic Herbalist', () => {
    it('adds one mana of any color with the first ability', () => {
      const game = table(cards)
      game.put(1, 'Hermitic Herbalist', 'herb')
      game.seats[0].manaCounters = { ...none }
      const result = game.activate('herb', { index: 0, color: 'blue' })
      expect(result.ok, result.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].manaCounters.blue).toBe(1)
    })
    it('adds two mana in any combination of colors that only Lesson spells can spend', () => {
      const game = table(cards)
      game.put(1, 'Hermitic Herbalist', 'herb')
      game.seats[0].manaCounters = { ...none }
      const result = game.activate('herb', { index: 1, colors: ['red', 'blue'] })
      expect(result.ok, result.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      const pool = game.seats[0].restrictedManaCounters['subtype-spell:lesson']
      expect(pool.red).toBe(1)
      expect(pool.blue).toBe(1)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      expect(game.cast(1, 'Environmental Sciences', 'lesson').ok).toBe(true)
    })
  })
})

describe("s6f-no-missing-line", () => {
  const table = __imp_table_1
  // S6F: Phantasmagorian, Mirror Sheen.
  const NAMES = ['Phantasmagorian', 'Mirror Sheen', 'Lightning Bolt', 'Grizzly Bears', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const stackTarget = (game: any, source: string, stackObjectId: string, hybrid?: string[]) => activateLandAbility(game.seats, game.state, 1, source, 0, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, stackObjectId, undefined, undefined, hybrid) as any

  describe('S6F Phantasmagorian', () => {
    const setup = (handSize: number) => {
      const game = table(cards)
      game.seats[1].handCards = []
      for (let index = 0; index < handSize; index += 1) game.put(2, 'Island', `h${index}`, 'handCards')
      game.seats[0].manaCounters = { ...none, black: 2, colorless: 5 }
      return game
    }
    it('is countered when a player discards three cards in response to the cast trigger', () => {
      const game = setup(3)
      expect(game.cast(1, 'Phantasmagorian', 'phantasm').ok).toBe(true)
      drain(game, ['yes', 'h0', 'h1', 'h2'])
      expect(game.seats[1].handCards).toHaveLength(0)
      expect(game.onBattlefield(1, 'phantasm')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('phantasm')
    })
    it('resolves when the players decline, and when nobody has three cards to discard', () => {
      const declined = setup(3)
      expect(declined.cast(1, 'Phantasmagorian', 'phantasm').ok).toBe(true)
      drain(declined, ['no', 'no'])
      expect(declined.onBattlefield(1, 'phantasm')).toBeTruthy()
      expect(declined.seats[1].handCards).toHaveLength(3)
      const poor = setup(2)
      expect(poor.cast(1, 'Phantasmagorian', 'phantasm').ok).toBe(true)
      drain(poor)
      expect(poor.onBattlefield(1, 'phantasm')).toBeTruthy()
    })
    it('returns from the graveyard to your hand by discarding three cards', () => {
      const game = table(cards)
      game.put(1, 'Phantasmagorian', 'phantasm', 'graveyardCards')
      for (const id of ['a', 'b']) game.put(1, 'Island', id, 'handCards')
      expect(game.activate('phantasm').ok).toBe(false)
      game.put(1, 'Island', 'c', 'handCards')
      const result = game.activate('phantasm', { costPayments: [{ cardIds: ['a', 'b', 'c'] }] })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toEqual(['phantasm'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['a', 'b', 'c'])
    })
  })

  describe('S6F Mirror Sheen', () => {
    const bolt = (target: number) => {
      const game = table(cards)
      game.put(1, 'Mirror Sheen', 'sheen')
      game.state.prioritySeatId = 2
      expect(game.cast(2, 'Lightning Bolt', 'bolt', target === 1 ? { targetSeatId: 1 } : { targetCardId: 'bears' }).ok).toBe(true)
      game.state.prioritySeatId = 1
      return game
    }
    it('copies an instant or sorcery spell that targets you', () => {
      const game = bolt(1)
      game.seats[0].manaCounters = { ...none, blue: 1, red: 1, colorless: 1 }
      const act = stackTarget(game, 'sheen', game.state.stack.at(-1).id, ['blue', 'red'])
      expect(act.ok, act.error).toBe(true)
      expect(game.state.stack.length).toBeGreaterThanOrEqual(2)
    })
    it('does not copy a spell that targets something else', () => {
      const game = table(cards)
      game.put(1, 'Mirror Sheen', 'sheen'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      game.seats[0].manaCounters = { ...none, blue: 1, red: 1, colorless: 1 }
      expect(stackTarget(game, 'sheen', game.state.stack.at(-1).id, ['blue', 'red']).ok).toBe(false)
    })
  })
})

describe("s6g-no-missing-line", () => {
  const table = __imp_table_1
  // S6G: Mythos of Snapdax.
  const NAMES = ['Mythos of Snapdax', 'Grizzly Bears', 'Hill Giant', 'Ornithopter', 'Pacifism', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('S6G Mythos of Snapdax', () => {
    const play = (pool: Record<string, number>, picks: Record<number, string[]>) => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'my-bears'); game.put(1, 'Forest', 'my-forest')
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Ornithopter', 'thopter'); game.put(2, 'Pacifism', 'pacifism')
      game.seats[0].manaCounters = { ...none, ...pool }
      expect(game.cast(1, 'Mythos of Snapdax', 'mythos').ok).toBe(true)
      game.resolve()
      const choosers: number[] = []
      for (let guard = 0; guard < 12 && game.state.pendingKeywordChoice; guard += 1) {
        const decision = game.state.pendingKeywordChoice.decision
        choosers.push(decision.chooserSeatId)
        const options = (decision.options ?? []).map((option: any) => option.value ?? option.id)
        const wanted = (picks[decision.chooserSeatId] ?? []).find((id) => options.includes(id)) ?? options[0]
        const result: any = resolvePendingKeywordChoice(game.seats, game.state, decision.chooserSeatId, { cardIds: [wanted], values: [wanted], value: wanted })
        expect(result.ok, result.error).toBe(true)
      }
      return { game, choosers }
    }
    it('has each player keep one artifact, creature, enchantment and planeswalker among nonland permanents and sacrifice the rest', () => {
      const { game, choosers } = play({ white: 2, colorless: 2 }, { 2: ['giant'] })
      expect(choosers.every((seat) => seat === 2)).toBe(true)
      expect(game.ids(game.seats[1].battlefieldCards).sort()).toEqual(['giant', 'pacifism', 'thopter'])
      expect(game.ids(game.seats[0].battlefieldCards).sort()).toEqual(['my-bears', 'my-forest'])
    })
    it('lets you choose for each player when {B}{R} was spent to cast it', () => {
      const { game, choosers } = play({ white: 2, black: 1, red: 1 }, { 1: ['bears'] })
      expect(choosers.length).toBeGreaterThan(0)
      expect(choosers.every((seat) => seat === 1)).toBe(true)
      expect(game.ids(game.seats[1].battlefieldCards).sort()).toEqual(['bears', 'pacifism', 'thopter'])
    })
  })
})

describe("s6h-no-missing-line", () => {
  const table = __imp_table_1
  // S6H: Colossal Grave-Reaver, Xenic Poltergeist.
  const NAMES = ['Colossal Grave-Reaver', 'Xenic Poltergeist', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring', 'Ornithopter', 'Bonesplitter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('S6H Colossal Grave-Reaver', () => {
    const stock = (game: any) => {
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Island', 'l1'], ['Grizzly Bears', 'c1'], ['Hill Giant', 'c2'], ['Island', 'l2']]) game.put(1, name, id, 'mainDeck')
    }
    it('mills three when it enters, then puts one of the milled creature cards onto the battlefield', () => {
      const game = table(cards)
      stock(game)
      game.put(1, 'Colossal Grave-Reaver', 'reaver')
      game.trigger([{ type: 'permanent-entered', cardId: 'reaver', seatId: 1 }])
      drain(game, ['c2'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['c1', 'l2'])
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('c2')
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('c2')
      expect(game.ids(game.seats[0].mainDeck)).toEqual(['l1'])
    })
    it('does nothing extra when no creature card was milled', () => {
      const game = table(cards)
      game.seats[0].mainDeck = []
      for (const id of ['l1', 'l2', 'l3', 'l4']) game.put(1, 'Island', id, 'mainDeck')
      game.put(1, 'Colossal Grave-Reaver', 'reaver')
      game.trigger([{ type: 'permanent-entered', cardId: 'reaver', seatId: 1 }])
      drain(game)
      expect(game.seats[0].graveyardCards).toHaveLength(3)
      expect(game.seats[0].battlefieldCards).toHaveLength(1)
    })
    it('mills three cards when it attacks', () => {
      const game = table(cards)
      stock(game)
      game.put(1, 'Colossal Grave-Reaver', 'reaver')
      attack(game, 'reaver')
      drain(game, ['c1'])
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('c1')
      expect(game.seats[0].mainDeck).toHaveLength(1)
    })
  })

  describe('S6H Xenic Poltergeist', () => {
    it('turns a noncreature artifact into an artifact creature with power and toughness equal to its mana value', () => {
      const game = table(cards)
      game.put(1, 'Xenic Poltergeist', 'ghost'); game.put(2, 'Bonesplitter', 'splitter')
      const act = game.activate('ghost', { targetCardId: 'splitter' })
      expect(act.ok, act.error).toBe(true)
      drain(game)
      const view = game.view(game.onBattlefield(2, 'splitter'))
      expect(view.typeLine).toContain('Creature')
      expect(view.typeLine).toContain('Artifact')
      expect([view.power, view.toughness]).toEqual([1, 1])
    })
    it('can\'t target an artifact that is already a creature, or a nonartifact', () => {
      const game = table(cards)
      game.put(1, 'Xenic Poltergeist', 'ghost'); game.put(2, 'Ornithopter', 'thopter'); game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('ghost', { targetCardId: 'thopter' }).ok).toBe(false)
      expect(game.activate('ghost', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("s6i-no-missing-line", () => {
  const table = __imp_table_1
  // S6I: Rat King, Verminister.
  const NAMES = ['Rat King, Verminister', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('S6I Rat King, Verminister', () => {
    it('Disappear: makes a Rat and grows at your end step if a permanent left the battlefield under your control this turn, and not otherwise', () => {
      const quiet = table(cards)
      quiet.put(1, 'Rat King, Verminister', 'king')
      advance(quiet, 'postcombatMain'); drain(quiet)
      expect(quiet.seats[0].battlefieldCards.filter((card: any) => card.name === 'Rat')).toHaveLength(0)
      const game = table(cards)
      game.put(1, 'Rat King, Verminister', 'king'); game.put(1, 'Grizzly Bears', 'bears')
      kill(game, 'bears')
      advance(game, 'postcombatMain'); drain(game)
      const rats = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Rat')
      expect(rats).toHaveLength(1)
      const view = game.view(rats[0])
      expect([view.power, view.toughness]).toEqual([1, 1])
      expect(game.onBattlefield(1, 'king').plusOneCounters).toBe(1)
    })
    it('{T}, sacrifice three Rats: returns the target creature card and every card with its name from your graveyard tapped', () => {
      const game = table(cards)
      game.put(1, 'Rat King, Verminister', 'king')
      for (const id of ['rat1', 'rat2']) game.put(1, 'Rat King, Verminister', id)
      for (const id of ['g1', 'g2']) game.put(1, 'Grizzly Bears', id, 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      const act = game.activate('king', { targetCardId: 'g1', costPayments: [{ cardIds: ['king', 'rat1', 'rat2'] }] } as any)
      expect(act.ok, act.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].battlefieldCards).sort()).toEqual(['g1', 'g2'])
      expect(game.seats[0].battlefieldCards.every((card: any) => card.rotation === 90)).toBe(true)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('giant')
    })
    it('can\'t be activated without three Rats to sacrifice', () => {
      const game = table(cards)
      game.put(1, 'Rat King, Verminister', 'king'); game.put(1, 'Rat King, Verminister', 'rat1')
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      expect(game.activate('king', { targetCardId: 'g1', costPayments: [{ cardIds: ['king', 'rat1'] }] } as any).ok).toBe(false)
    })
  })
})

describe("s6j-no-missing-line", () => {
  const table = __imp_table_1
  // S6J: Benalish Missionary, Sacred Boon.
  const NAMES = ['Sacred Boon', 'Lightning Bolt', 'Shock', 'Benalish Missionary', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('S6J Benalish Missionary', () => {
    const combat = () => {
      const game = table(cards)
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Benalish Missionary', 'missionary')
      attack(game, 'giant')
      game.seats[1].manaCounters = { ...none, white: 1, colorless: 1 }
      return game
    }
    const activate = (game: any, target: string) => { game.state.prioritySeatId = 2; game.state.passedPrioritySeatIds = []; return activateLandAbility(game.seats, game.state, 2, 'missionary', 0, target) as any }
    it('prevents all combat damage dealt by the target blocked creature', () => {
      const game = combat()
      expect(game.state.step).toBe('declareBlockers')
      block(game, 'bears', 'giant')
      const act = activate(game, 'giant')
      expect(act.ok, act.error).toBe(true)
      drain(game)
      dealCombatDamage(game)
      drain(game)
      expect(game.onBattlefield(2, 'bears').damageMarked ?? 0).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('can\'t target an unblocked attacker', () => {
      const game = combat()
      expect(activate(game, 'giant').ok).toBe(false)
    })
  })

  describe('S6J Sacred Boon', () => {
    const boon = (damageSpell: string) => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Sacred Boon', 'boon', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(game.cast(2, damageSpell, 'burn', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      return game
    }
    it('prevents 3 damage and puts a +0/+1 counter on the creature for each damage prevented at the next end step', () => {
      const game = boon('Lightning Bolt')
      expect(game.onBattlefield(1, 'bears').damageMarked ?? 0).toBe(0)
      expect(game.onBattlefield(1, 'bears').plusZeroOneCounters ?? 0).toBe(0)
      advance(game, 'postcombatMain'); drain(game)
      const bears = game.onBattlefield(1, 'bears')
      expect(bears.plusZeroOneCounters).toBe(3)
      expect([game.view(bears).power, game.view(bears).toughness]).toEqual([2, 5])
    })
    it('counts only the damage actually prevented', () => {
      const game = boon('Shock')
      advance(game, 'postcombatMain'); drain(game)
      expect(game.onBattlefield(1, 'bears').plusZeroOneCounters).toBe(2)
    })
    it('puts no counters when no damage was prevented', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Sacred Boon', 'boon', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      advance(game, 'postcombatMain'); drain(game)
      expect(game.onBattlefield(1, 'bears').plusZeroOneCounters ?? 0).toBe(0)
    })
  })
})

describe("s6k-no-missing-line", () => {
  const table = __imp_table_1
  // S6K: Overgrown Pest (and the filter `doubleFaced`).
  const NAMES = ['Overgrown Pest', 'Grizzly Bears', 'Hill Giant', 'Island', 'Delver of Secrets // Insectile Aberration']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('S6K Overgrown Pest', () => {
    const stock = (game: any, top: [string, string][]) => {
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Island', 'bottom1'], ['Island', 'bottom2'], ...top.reverse()]) game.put(1, name, id, 'mainDeck')
    }
    it('puts a double-faced card from the top five into your hand and the rest on the bottom', () => {
      const game = table(cards)
      stock(game, [['Grizzly Bears', 'a'], ['Delver of Secrets // Insectile Aberration', 'dfc'], ['Hill Giant', 'c'], ['Grizzly Bears', 'd'], ['Hill Giant', 'e']])
      game.put(1, 'Overgrown Pest', 'pest')
      game.trigger([{ type: 'permanent-entered', cardId: 'pest', seatId: 1 }])
      drain(game, ['dfc'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['dfc'])
      expect(game.seats[0].mainDeck).toHaveLength(6)
      // The other four cards went to the bottom; the two cards that were below the top five are now on top.
      expect(game.ids(game.seats[0].mainDeck).slice(0, 4).sort()).toEqual(['a', 'c', 'd', 'e'])
      expect(game.ids(game.seats[0].mainDeck).slice(-2).sort()).toEqual(['bottom1', 'bottom2'])
    })
    it('takes a land card as well, and not a plain nonland card', () => {
      const game = table(cards)
      stock(game, [['Grizzly Bears', 'a'], ['Island', 'land'], ['Hill Giant', 'c'], ['Grizzly Bears', 'd'], ['Hill Giant', 'e']])
      game.put(1, 'Overgrown Pest', 'pest')
      game.trigger([{ type: 'permanent-entered', cardId: 'pest', seatId: 1 }])
      drain(game, ['land'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['land'])
      const plain = table(cards)
      stock(plain, [['Grizzly Bears', 'a'], ['Hill Giant', 'c'], ['Grizzly Bears', 'd'], ['Hill Giant', 'e'], ['Grizzly Bears', 'f']])
      plain.put(1, 'Overgrown Pest', 'pest')
      plain.trigger([{ type: 'permanent-entered', cardId: 'pest', seatId: 1 }])
      drain(plain, ['a'])
      expect(plain.seats[0].handCards).toHaveLength(0)
    })
  })
})

describe("s6l-no-missing-line", () => {
  const table = __imp_table_1
  // S6L: Marina Vendrell.
  const NAMES = ['Marina Vendrell', 'Grizzly Bears', 'Hill Giant', 'Island', 'Pacifism', 'Bonesplitter', 'Glorious Anthem']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const room = (ownerSeatId = 1) => ({
    id: 'room-card', ownerSeatId, name: 'Ticket Booth // Tunnel of Hate', type_line: 'Enchantment — Room // Enchantment — Room', mana_cost: '{2}{R} // {1}{R}',
    scryfall_uri: 'local:Ticket Booth', rotation: 0,
    card_faces: [
      { name: 'Ticket Booth', type_line: 'Enchantment — Room', mana_cost: '{2}{R}', oracle_text: 'When you unlock this door, you gain 2 life.\n(You may cast either half. That door unlocks on the battlefield.)' },
      { name: 'Tunnel of Hate', type_line: 'Enchantment — Room', mana_cost: '{1}{R}', oracle_text: 'When you unlock this door, you lose 1 life.\n(You may cast either half. That door unlocks on the battlefield.)' }],
    unlockedRoomDoors: [0],
  })

  describe('S6L Marina Vendrell', () => {
    it('reveals the top seven when it enters: every enchantment card goes to your hand, the rest to the bottom', () => {
      const game = table(cards)
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Island', 'deep1'], ['Island', 'deep2'], ['Grizzly Bears', 'a'], ['Pacifism', 'e1'], ['Hill Giant', 'b'], ['Glorious Anthem', 'e2'], ['Bonesplitter', 'art'], ['Island', 'c'], ['Pacifism', 'e3']]) game.put(1, name, id, 'mainDeck')
      game.put(1, 'Marina Vendrell', 'marina')
      game.trigger([{ type: 'permanent-entered', cardId: 'marina', seatId: 1 }])
      drain(game)
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['e1', 'e2', 'e3'])
      // Seven cards were looked at; the two deeper cards stay on top of the rest.
      expect(game.seats[0].mainDeck).toHaveLength(6)
      expect(game.ids(game.seats[0].mainDeck).slice(0, 4).sort()).toEqual(['a', 'art', 'b', 'c'])
      expect(game.ids(game.seats[0].mainDeck).slice(-2).sort()).toEqual(['deep1', 'deep2'])
    })
    it('{T}: locks or unlocks a door of a Room you control', () => {
      const game = table(cards)
      game.put(1, 'Marina Vendrell', 'marina')
      const ticket: any = room()
      game.seats[0].battlefieldCards.push(ticket)
      const act = game.activate('marina', { targetCardId: 'room-card' })
      expect(act.ok, act.error).toBe(true)
      drain(game, ['1'])
      expect(ticket.unlockedRoomDoors).toEqual([0, 1])
      expect(game.onBattlefield(1, 'marina').rotation).toBe(90)
    })
    it('can lock an unlocked door', () => {
      const game = table(cards)
      game.put(1, 'Marina Vendrell', 'marina')
      const ticket: any = room()
      game.seats[0].battlefieldCards.push(ticket)
      expect(game.activate('marina', { targetCardId: 'room-card' }).ok).toBe(true)
      drain(game, ['0'])
      expect(ticket.unlockedRoomDoors ?? []).toEqual([])
    })
    it('can\'t target a Room an opponent controls or a nonRoom', () => {
      const game = table(cards)
      game.put(1, 'Marina Vendrell', 'marina'); game.put(1, 'Grizzly Bears', 'bears')
      game.seats[1].battlefieldCards.push(room(2))
      expect(game.activate('marina', { targetCardId: 'room-card' }).ok).toBe(false)
      expect(game.activate('marina', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("s6m-no-missing-line", () => {
  const table = __imp_table_1
  // S6M: Disturbing Conversion (and the player reference `attachedController`), Spirit Mantle.
  const NAMES = ['Disturbing Conversion', 'Spirit Mantle', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('S6M Disturbing Conversion', () => {
    it('gives the enchanted creature -X/-0, X the cards in its controller\'s graveyard, whoever controls the Aura', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Disturbing Conversion', 'conversion').attachedToCardId = 'giant'
      for (const id of ['m1', 'm2', 'm3', 'm4']) game.put(1, 'Island', id, 'graveyardCards')
      game.put(2, 'Island', 'g1', 'graveyardCards')
      const giant = game.onBattlefield(2, 'giant')
      expect([game.view(giant).power, game.view(giant).toughness]).toEqual([2, 3])
      game.put(2, 'Island', 'g2', 'graveyardCards'); game.put(2, 'Island', 'g3', 'graveyardCards'); game.put(2, 'Island', 'g4', 'graveyardCards')
      expect(game.view(giant).power).toBe(-1)
      // The creature you control is not affected.
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(2)
    })
    it('makes each player mill two cards when it enters', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.seats[0].mainDeck = []; game.seats[1].mainDeck = []
      for (const id of ['a1', 'a2', 'a3']) game.put(1, 'Island', id, 'mainDeck')
      for (const id of ['b1', 'b2', 'b3']) game.put(2, 'Island', id, 'mainDeck')
      game.put(1, 'Disturbing Conversion', 'conversion').attachedToCardId = 'giant'
      game.trigger([{ type: 'permanent-entered', cardId: 'conversion', seatId: 1 }])
      drain(game)
      expect(game.seats[0].graveyardCards).toHaveLength(2)
      expect(game.seats[1].graveyardCards).toHaveLength(2)
    })
  })

  describe('S6M Spirit Mantle', () => {
    it('gives the enchanted creature +1/+1 and protection from creatures, and not other creatures', () => {
      const game = table(cards)
      game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast(1, 'Spirit Mantle', 'mantle', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      const giant = game.view(game.onBattlefield(1, 'giant'))
      expect([giant.power, giant.toughness]).toEqual([4, 4])
      expect(giant.keywords ?? []).toContain('Protection from creatures')
      const bears = game.view(game.onBattlefield(1, 'bears'))
      expect([bears.power, bears.toughness]).toEqual([2, 2])
      expect(bears.keywords ?? []).not.toContain('Protection from creatures')
    })
  })
})

describe("s6n-no-missing-line", () => {
  // S6N: Shrieking Affliction, Tooth Collector, Hired Giant.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Shrieking Affliction', 'Island']) })
  const table = () => familyTable(cards)

  describe('S6N Shrieking Affliction', () => {
    const upkeep = (handSize: number, upkeepSeat: number) => {
      const game = table()
      game.put(1, 'Shrieking Affliction', 'affliction')
      for (let index = 0; index < handSize; index += 1) game.put(upkeepSeat, 'Island', `h${index}`, 'handCards')
      game.step('untap', upkeepSeat); game.drain()
      return game
    }
    it('makes an opponent with one or fewer cards in hand lose 3 life at their upkeep', () => {
      // The draw step comes after the upkeep, so the hand is counted as the upkeep begins.
      expect(upkeep(0, 2).seats[1].lifeTotal).toBe(17)
      expect(upkeep(1, 2).seats[1].lifeTotal).toBe(17)
    })
    it('does nothing when they hold two or more cards, or at your own upkeep', () => {
      expect(upkeep(2, 2).seats[1].lifeTotal).toBe(20)
      expect(upkeep(0, 1).seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20])
    })
  })

  describe('S6N Tooth Collector', () => {
    let more: Map<string, any>
    beforeAll(async () => { more = await loadCommanderCardMap(['Tooth Collector', 'Grizzly Bears', 'Hill Giant', 'Island', 'Shock', 'Pacifism', 'Island']) })
    const deliriumGraveyard = (game: any) => {
      for (const [name, id] of [['Grizzly Bears', 'g1'], ['Island', 'g2'], ['Shock', 'g3'], ['Pacifism', 'g4']]) game.put(1, name, id, 'graveyardCards')
    }
    it('gives a creature an opponent controls -1/-1 when it enters, and never one you control', () => {
      const game = familyTable(more)
      game.put(1, 'Tooth Collector', 'collector'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant')
      game.trigger([{ type: 'permanent-entered', cardId: 'collector', seatId: 1 }])
      game.drain()
      expect(game.view(game.onBattlefield(2, 'giant')).power).toBe(2)
      expect(game.view(game.onBattlefield(1, 'mine')).power).toBe(2)
    })
    it('with delirium, gives a creature the upkeep player controls -1/-1 at each opponent\'s upkeep', () => {
      const game = familyTable(more)
      game.put(1, 'Tooth Collector', 'collector'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.put(2, 'Grizzly Bears', 'theirs2')
      deliriumGraveyard(game)
      game.step('untap', 2); game.drain(['theirs'])
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(2)
      expect(game.view(game.onBattlefield(2, 'theirs2')).power).toBe(2)
      expect(game.view(game.onBattlefield(1, 'mine')).power).toBe(2)
    })
    it('does nothing at the upkeep without four card types in your graveyard', () => {
      const game = familyTable(more)
      game.put(1, 'Tooth Collector', 'collector'); game.put(2, 'Hill Giant', 'theirs')
      for (const [name, id] of [['Grizzly Bears', 'g1'], ['Island', 'g2'], ['Shock', 'g3']]) game.put(1, name, id, 'graveyardCards')
      game.step('untap', 2); game.drain()
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(3)
    })
  })

  describe('S6N Hired Giant', () => {
    let more: Map<string, any>
    beforeAll(async () => { more = await loadCommanderCardMap(['Hired Giant', 'Forest', 'Grizzly Bears', 'Hill Giant']) })
    const enters = () => {
      const game = familyTable(more)
      game.put(1, 'Hired Giant', 'giant')
      game.put(2, 'Forest', 'forest2', 'mainDeck'); game.put(2, 'Hill Giant', 'bears2', 'mainDeck'); game.put(1, 'Forest', 'forest1', 'mainDeck')
      game.trigger([{ type: 'permanent-entered', cardId: 'giant', seatId: 1 }])
      game.resolve()
      return game
    }
    it('lets each other player search for a land card and put it onto the battlefield, and not you', () => {
      const game = enters()
      expect(resolveLandcycling(game.seats[1], 'forest2', Math.random, false, game.state, game.seats).ok).toBe(true)
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('forest2')
      expect(game.ids(game.seats[0].mainDeck)).toContain('forest1')
      expect(game.ids(game.seats[0].battlefieldCards)).not.toContain('forest1')
    })
    it('lets an opponent decline the search, and offers no nonland card', () => {
      const game = enters()
      expect(game.seats[1].pendingLandcycling.candidateCardIds).toEqual(['forest2'])
      expect(resolveLandcycling(game.seats[1], null, Math.random, false, game.state, game.seats).ok).toBe(true)
      expect(game.ids(game.seats[1].battlefieldCards)).not.toContain('forest2')
    })
  })
})

describe("s6o-no-missing-line", () => {
  const table = __imp_table_1
  // S6O: Grand Architect.
  const NAMES = ['Grand Architect', 'Merfolk of the Pearl Trident', 'Grizzly Bears', 'Ornithopter', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('S6O Grand Architect', () => {
    it('gives other blue creatures you control +1/+1, not itself, non-blue creatures or the opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'Grand Architect', 'architect'); game.put(1, 'Merfolk of the Pearl Trident', 'merfolk'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Merfolk of the Pearl Trident', 'theirs')
      expect([game.view(game.onBattlefield(1, 'merfolk')).power, game.view(game.onBattlefield(1, 'merfolk')).toughness]).toEqual([2, 2])
      expect(game.view(game.onBattlefield(1, 'architect')).toughness).toBe(3)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(2)
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(1)
    })
    it('{U}: makes an artifact creature blue until end of turn, and only an artifact creature', () => {
      const game = table(cards)
      game.put(1, 'Grand Architect', 'architect'); game.put(1, 'Ornithopter', 'thopter'); game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...none, blue: 2 }
      expect(game.activate('architect', { index: 0, targetCardId: 'bears' }).ok).toBe(false)
      const act = game.activate('architect', { index: 0, targetCardId: 'thopter' })
      expect(act.ok, act.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'thopter')).colors).toEqual(['U'])
      // A blue Ornithopter now gets the +1/+1 too.
      expect(game.view(game.onBattlefield(1, 'thopter')).power).toBe(1)
    })
    it('tapping an untapped blue creature adds {C}{C} that only artifact spells can use', () => {
      const game = table(cards)
      game.put(1, 'Grand Architect', 'architect'); game.put(1, 'Merfolk of the Pearl Trident', 'merfolk')
      game.seats[0].manaCounters = { ...none }
      const act = game.activate('architect', { index: 1, costPayments: [{ cardIds: ['merfolk'] }] })
      expect(act.ok, act.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(game.onBattlefield(1, 'merfolk').rotation).toBe(90)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
    })
    it('can\'t tap a non-blue creature or a tapped blue one for the mana', () => {
      const game = table(cards)
      game.put(1, 'Grand Architect', 'architect'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Merfolk of the Pearl Trident', 'merfolk')
      expect(game.activate('architect', { index: 1, costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      game.onBattlefield(1, 'merfolk').rotation = 90
      expect(game.activate('architect', { index: 1, costPayments: [{ cardIds: ['merfolk'] }] }).ok).toBe(false)
    })
  })
})

describe("s6p-no-missing-line", () => {
  const table = __imp_table_1
  // S6P: Hedron-Field Purists.
  const NAMES = ['Hedron-Field Purists', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Shock', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('S6P Hedron-Field Purists', () => {
    const setup = (levels: number) => {
      const game = table(cards)
      const purists: any = game.put(1, 'Hedron-Field Purists', 'purists'); game.put(1, 'Hill Giant', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      const level = (n: number) => { for (const key of Object.keys(purists)) if (/level/i.test(key)) delete purists[key]; if (n) { purists.counters = { level: n }; purists.levelCounters = n } }
      level(levels)
      return { game, purists, level }
    }
    const burn = (game: any, spell: string, target: any) => { expect(game.cast(2, spell, `burn-${spell}`, target).ok).toBe(true); drain(game) }
    it('is a 0/3 with no ability before it has a level counter', () => {
      const { game, purists } = setup(0)
      expect([game.view(purists).power, game.view(purists).toughness]).toEqual([0, 3])
      burn(game, 'Shock', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(18)
    })
    it('at level 1 to 4 it is 1/4 and prevents 1 of the damage dealt to you or a creature you control, not an opponent\'s', () => {
      const { game, purists } = setup(2)
      expect([game.view(purists).power, game.view(purists).toughness]).toEqual([1, 4])
      burn(game, 'Shock', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(19)
      burn(game, 'Lightning Bolt', { targetCardId: 'bears' })
      expect(game.onBattlefield(1, 'bears').damageMarked).toBe(2)
      expect(game.cast(1, 'Shock', 'mine', { targetSeatId: 2 }).ok).toBe(true); drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('at level 5 it is 2/5 and prevents 2 of that damage', () => {
      const { game, purists } = setup(5)
      expect([game.view(purists).power, game.view(purists).toughness]).toEqual([2, 5])
      burn(game, 'Shock', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(20)
      burn(game, 'Lightning Bolt', { targetCardId: 'bears' })
      expect(game.onBattlefield(1, 'bears').damageMarked).toBe(1)
    })
  })
})

describe("s6q-no-missing-line", () => {
  const table = __imp_table_1
  // S6Q: Trophy Hunter (and the `where` filter of the trigger family victimDies).
  const NAMES = ['Trophy Hunter', 'Storm Crow', 'Grizzly Bears', 'Shock', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('S6Q Trophy Hunter', () => {
    it('pings a creature with flying, and gets a +1/+1 counter when that creature dies this turn', () => {
      const game = table(cards)
      game.put(1, 'Trophy Hunter', 'hunter'); game.put(2, 'Storm Crow', 'crow')
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 1 }
      const act = game.activate('hunter', { targetCardId: 'crow' })
      expect(act.ok, act.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(2, 'crow').damageMarked).toBe(1)
      game.seats[0].manaCounters = { ...none, red: 1 }
      expect(game.cast(1, 'Shock', 'shock', { targetCardId: 'crow' }).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(2, 'crow')).toBeUndefined()
      expect(game.onBattlefield(1, 'hunter').plusOneCounters).toBe(1)
    })
    it('can\'t ping a creature without flying', () => {
      const game = table(cards)
      game.put(1, 'Trophy Hunter', 'hunter'); game.put(2, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 1 }
      expect(game.activate('hunter', { targetCardId: 'bears' }).ok).toBe(false)
    })
    it('gets no counter when a creature without flying that it damaged dies', () => {
      const game = table(cards)
      game.put(1, 'Trophy Hunter', 'hunter'); game.put(2, 'Grizzly Bears', 'bears')
      attack(game, 'hunter')
      block(game, 'bears', 'hunter')
      dealCombatDamage(game)
      drain(game)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.onBattlefield(1, 'hunter').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("s6r-no-missing-line", () => {
  const table = __imp_table_1
  // S6R: Empyrial Archangel, Protector of the Crown (and the replacement modification `redirectToSource`).
  const NAMES = ['Empyrial Archangel', 'Protector of the Crown', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Shock', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe.each([['Empyrial Archangel', 8], ['Protector of the Crown', 5]] as const)('S6R %s', (name, toughness) => {
    it('is dealt all damage that would be dealt to you instead, and not the damage to your creatures or an opponent', () => {
      const game = table(cards)
      game.put(1, name, 'guard'); game.put(1, 'Grizzly Bears', 'bears'); game.view(game.onBattlefield(1, 'guard'))
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true); drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.onBattlefield(1, 'guard').damageMarked).toBe(3)
      expect(game.cast(2, 'Shock', 'shock', { targetCardId: 'bears' }).ok).toBe(true); drain(game)
      expect(game.onBattlefield(1, 'guard').damageMarked).toBe(3)
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      // Damage to the opponent is not redirected.
      expect(game.cast(1, 'Lightning Bolt', 'mine', { targetSeatId: 2 }).ok).toBe(true); drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.view(game.onBattlefield(1, 'guard')).toughness).toBe(toughness)
    })
    it('goes to you when this creature is no longer on the battlefield', () => {
      const game = table(cards)
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true); drain(game)
      expect(game.seats[0].lifeTotal).toBe(17)
    })
    it('kills the creature when the damage is lethal for it', () => {
      const game = table(cards)
      game.put(1, name, 'guard')
      game.onBattlefield(1, 'guard').damageMarked = toughness - 2; game.view(game.onBattlefield(1, 'guard'))
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true); drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.onBattlefield(1, 'guard')).toBeUndefined()
    })
  })

  describe('S6R Protector of the Crown', () => {
    it('makes you the monarch when it enters', () => {
      const game = table(cards)
      game.put(1, 'Protector of the Crown', 'guard')
      game.trigger([{ type: 'permanent-entered', cardId: 'guard', seatId: 1 }]); drain(game)
      expect(game.state.monarchSeatId).toBe(1)
    })
  })
})
