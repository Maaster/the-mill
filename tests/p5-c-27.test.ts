// Consolidated test suite (4 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { table as makeTable, table } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

describe("c3a-authored-permanents", () => {
  // C3A: authored definitions for permanents (pool C3).
  let cards: Map<string, any>
  const NAMES = ['Ghostflame Sliver', 'Mystic Decree', 'Alaborn Zealot', 'Loyal Sentry', 'Leeching Sliver',
    'Mannichi, the Fevered Dream', 'Winged Sliver', 'Muscle Sliver', 'Grizzly Bears', 'Storm Crow', 'Island', 'Pegasus Charger', 'Coral Merfolk', 'Calculating Lich', 'Gustcloak Sentinel', 'Tattered Ratter', 'Rat Colony', 'Vengeant Vampire', 'Kavaron Turbodrone', 'Godtracker of Jund', 'Meglonoth', 'Souls of the Faultless', 'Ashenmoor Liege', 'Gandalf, Wandering Wizard', 'Hill Giant', 'Shock', 'Giant Growth']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('C3A permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Ghostflame Sliver', { black: 8, red: 8 }], ['Mystic Decree', { blue: 7 }],
        ['Alaborn Zealot', { white: 8 }], ['Loyal Sentry', { white: 8 }], ['Leeching Sliver', { black: 8 }],
        ['Mannichi, the Fevered Dream', { red: 8 }], ['Calculating Lich', { black: 7 }], ['Gustcloak Sentinel', { white: 7 }],
        ['Tattered Ratter', { red: 8 }], ['Vengeant Vampire', { black: 7 }], ['Kavaron Turbodrone', { red: 8 }],
        ['Godtracker of Jund', { red: 8, green: 8 }], ['Meglonoth', { red: 8, green: 8, white: 8 }], ['Souls of the Faultless', { white: 8, black: 7 }],
        ['Gandalf, Wandering Wizard', { blue: 8 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card')?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Ghostflame Sliver', () => {
    it('makes every Sliver colorless, and only Slivers', () => {
      const game = table()
      game.put(1, 'Winged Sliver', 'winged')
      game.put(2, 'Muscle Sliver', 'muscle')
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.view(game.onBattlefield(1, 'winged')).colors).toEqual(['U'])
      game.put(1, 'Ghostflame Sliver', 'ghost')
      for (const id of ['winged', 'ghost']) expect(game.view(game.onBattlefield(1, id)).colors, id).toEqual([])
      expect(game.view(game.onBattlefield(2, 'muscle')).colors).toEqual([])
      expect(game.view(game.onBattlefield(1, 'bear')).colors).toEqual(['G'])
    })
  })

  describe('Mystic Decree', () => {
    it('removes flying and islandwalk from all creatures', () => {
      const game = table()
      game.put(1, 'Winged Sliver', 'winged')
      game.put(2, 'Storm Crow', 'crow')
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.view(game.onBattlefield(2, 'crow')).keywords).toContain('Flying')
      game.put(2, 'Mystic Decree', 'decree')
      for (const [seat, id] of [[1, 'winged'], [2, 'crow']] as const) {
        expect(game.view(game.onBattlefield(seat, id)).keywords, id).not.toContain('Flying')
      }
      expect(game.view(game.onBattlefield(1, 'bear')).keywords).toEqual([])
    })
  })

  describe('Alaborn Zealot and Loyal Sentry', () => {
    it.each(['Alaborn Zealot', 'Loyal Sentry'])('%s destroys the creature it blocks and itself', (name) => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'attacker')
      game.put(2, 'Grizzly Bears', 'other')
      game.put(2, name, 'blocker')
      game.trigger([{ type: 'creature-blocks-creature', cardId: 'blocker', targetCardId: 'attacker', seatId: 2, targetSeatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(1, 'attacker')).toBeUndefined()
      expect(game.onBattlefield(2, 'blocker')).toBeUndefined()
      expect(game.onBattlefield(2, 'other')).toBeDefined()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['attacker'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['blocker'])
    })

    it('does nothing when another creature blocks', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'attacker')
      game.put(2, 'Alaborn Zealot', 'zealot')
      game.put(2, 'Grizzly Bears', 'other')
      game.trigger([{ type: 'creature-blocks-creature', cardId: 'other', targetCardId: 'attacker', seatId: 2, targetSeatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Leeching Sliver', () => {
    it('makes the defending player lose 1 life whenever a Sliver you control attacks', () => {
      const game = table()
      game.put(1, 'Leeching Sliver', 'leech')
      game.put(1, 'Winged Sliver', 'winged')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'creature-attacks', cardId: 'winged', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('ignores non-Slivers and an opponent\'s Slivers', () => {
      const game = table()
      game.put(1, 'Leeching Sliver', 'leech')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Winged Sliver', 'theirs')
      game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      game.trigger([{ type: 'creature-attacks', cardId: 'theirs', seatId: 2, defenderSeatId: 1, targetSeatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Mannichi, the Fevered Dream', () => {
    it('switches the power and toughness of each creature for {1}{R}', () => {
      const game = table()
      game.put(1, 'Mannichi, the Fevered Dream', 'mannichi')
      game.put(2, 'Pegasus Charger', 'pegasus')
      game.put(2, 'Coral Merfolk', 'merfolk')
      const before = game.view(game.onBattlefield(2, 'merfolk'))
      const activated = game.activate('mannichi')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      const after = game.view(game.onBattlefield(2, 'merfolk'))
      expect([after.power, after.toughness]).toEqual([before.toughness, before.power])
      const self = game.view(game.onBattlefield(1, 'mannichi'))
      expect([self.power, self.toughness]).toEqual([2, 1])
    })

    it('cannot be activated without {1}{R}', () => {
      const game = table()
      game.put(1, 'Mannichi, the Fevered Dream', 'mannichi')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 1 }
      expect(game.activate('mannichi').ok).toBe(false)
    })
  })

  describe('Calculating Lich', () => {
    it('makes the attacked opponent lose 1 life whenever any creature attacks them', () => {
      const game = table()
      game.put(1, 'Calculating Lich', 'lich')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(19)
    })

    it("does not trigger for a creature attacking you", () => {
      const game = table()
      game.put(1, 'Calculating Lich', 'lich')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.trigger([{ type: 'creature-attacks', cardId: 'theirs', seatId: 2, defenderSeatId: 1, targetSeatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Gustcloak Sentinel', () => {
    const blocked = [{ type: 'creature-becomes-blocked', cardId: 'sentinel', seatId: 1, defenderSeatId: 2, targetSeatId: 2,
      blockerCount: 1, blockerCardIds: ['wall'] }]

    it('may untap itself and be removed from combat when it becomes blocked', () => {
      const game = table()
      game.put(1, 'Gustcloak Sentinel', 'sentinel').rotation = 90
      game.put(2, 'Grizzly Bears', 'wall')
      game.trigger(blocked)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.onBattlefield(1, 'sentinel').rotation).toBe(0)
    })

    it('does not trigger when another creature becomes blocked', () => {
      const game = table()
      game.put(1, 'Gustcloak Sentinel', 'sentinel')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ ...blocked[0], cardId: 'bear' }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Tattered Ratter', () => {
    it('gives a Rat you control +2/+0 when it becomes blocked', () => {
      const game = table()
      game.put(1, 'Tattered Ratter', 'ratter')
      game.put(1, 'Rat Colony', 'rat')
      game.put(2, 'Grizzly Bears', 'wall')
      game.trigger([{ type: 'creature-becomes-blocked', cardId: 'rat', seatId: 1, defenderSeatId: 2, targetSeatId: 2,
        blockerCount: 1, blockerCardIds: ['wall'] }])
      expect(game.state.stack).toHaveLength(1)
      const before = game.view(game.onBattlefield(1, 'rat')).power
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'rat')).power).toBe(before + 2)
    })

    it('ignores a creature that is not a Rat and a Rat an opponent controls', () => {
      const game = table()
      game.put(1, 'Tattered Ratter', 'ratter')
      game.put(2, 'Rat Colony', 'theirs')
      game.trigger([{ type: 'creature-becomes-blocked', cardId: 'ratter', seatId: 1, defenderSeatId: 2, targetSeatId: 2, blockerCount: 1, blockerCardIds: [] }])
      game.trigger([{ type: 'creature-becomes-blocked', cardId: 'theirs', seatId: 2, defenderSeatId: 1, targetSeatId: 1, blockerCount: 1, blockerCardIds: [] }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Vengeant Vampire', () => {
    it('destroys target creature an opponent controls and gains you 4 life when it dies', () => {
      const game = table()
      game.put(1, 'Vengeant Vampire', 'vampire')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.trigger([{ type: 'creature-died', cardId: 'vampire', seatId: 1, ownerSeatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      expect(targetCardIds(game.state)?.sort()).toEqual(['theirs'])
      game.answer(1, { value: 'theirs' })
      game.resolve()
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
      expect(game.onBattlefield(1, 'mine')).toBeDefined()
      expect(game.seats[0].lifeTotal).toBe(24)
    })
  })

  describe('Kavaron Turbodrone', () => {
    it('taps to give a creature you control +1/+1 and haste, at sorcery speed only', () => {
      const game = table()
      game.put(1, 'Kavaron Turbodrone', 'drone')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      const activated = game.activate('drone', { targetCardId: 'bear' })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      const bear = game.view(game.onBattlefield(1, 'bear'))
      expect([bear.power, bear.toughness]).toEqual([3, 3])
      expect(bear.keywords).toContain('Haste')
      expect(game.onBattlefield(1, 'drone').rotation).toBe(90)
    })

    it("can't target an opponent's creature or be activated outside your main phase", () => {
      const game = table()
      game.put(1, 'Kavaron Turbodrone', 'drone')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('drone', { targetCardId: 'giant' }).ok).toBe(false)
      game.put(1, 'Grizzly Bears', 'bear')
      game.state.step = 'combat'
      expect(game.activate('drone', { targetCardId: 'bear' }).ok).toBe(false)
    })
  })

  describe('Godtracker of Jund', () => {
    const enters = (cardId: string, seatId: number) => [{ type: 'permanent-entered', cardId, seatId }]

    it('may get a +1/+1 counter when a creature you control with power 5 or greater enters', () => {
      const game = table()
      game.put(1, 'Godtracker of Jund', 'tracker')
      game.put(1, 'Meglonoth', 'big')
      game.trigger(enters('big', 1))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      const tracker = game.view(game.onBattlefield(1, 'tracker'))
      expect([tracker.power, tracker.toughness]).toEqual([3, 3])
    })

    it('ignores small creatures and creatures an opponent controls', () => {
      const game = table()
      game.put(1, 'Godtracker of Jund', 'tracker')
      game.put(1, 'Grizzly Bears', 'small')
      game.put(2, 'Meglonoth', 'theirs')
      game.trigger(enters('small', 1))
      game.trigger(enters('theirs', 2))
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Meglonoth', () => {
    it("deals damage equal to its power to the blocked creature's controller", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'attacker')
      game.put(2, 'Meglonoth', 'meglonoth')
      game.trigger([{ type: 'creature-blocks-creature', cardId: 'meglonoth', targetCardId: 'attacker', seatId: 2, targetSeatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(14)
      expect(game.seats[1].lifeTotal).toBe(20)
    })

    it('does not trigger when another creature blocks', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'attacker')
      game.put(2, 'Meglonoth', 'meglonoth')
      game.put(2, 'Hill Giant', 'giant')
      game.trigger([{ type: 'creature-blocks-creature', cardId: 'giant', targetCardId: 'attacker', seatId: 2, targetSeatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Souls of the Faultless', () => {
    const damage = (amount: number, combatDamage: boolean) => [{ type: 'damage-dealt', sourceCardId: 'attacker', targetCardId: 'souls',
      amount, combatDamage, targetIsCreature: true, targetControllerSeatId: 2, sourceControllerSeatId: 1 }]

    it('gains you that much life and drains the attacking player when dealt combat damage', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'attacker')
      game.put(2, 'Souls of the Faultless', 'souls')
      game.trigger(damage(3, true))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(23)
      expect(game.seats[0].lifeTotal).toBe(17)
    })

    it('ignores noncombat damage', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'attacker')
      game.put(2, 'Souls of the Faultless', 'souls')
      game.trigger(damage(3, false))
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Ashenmoor Liege', () => {
    it('gives other black and red creatures you control +1/+1, and not itself, green creatures or opponents\' creatures', () => {
      const game = table()
      game.put(1, 'Vengeant Vampire', 'black')
      game.put(1, 'Meglonoth', 'multi')
      game.put(1, 'Grizzly Bears', 'green')
      game.put(2, 'Hill Giant', 'theirs')
      const base = (id: string, seat: number) => { const c = game.view(game.onBattlefield(seat, id)); return [c.power, c.toughness] }
      const before = { black: base('black', 1), green: base('green', 1), theirs: base('theirs', 2) }
      game.put(1, 'Ashenmoor Liege', 'liege')
      expect(base('black', 1)).toEqual([before.black[0] + 1, before.black[1] + 1])
      expect(base('green', 1)).toEqual(before.green)
      expect(base('theirs', 2)).toEqual(before.theirs)
      expect(base('liege', 1)).toEqual([4, 1])
    })

    it('makes an opponent who targets it lose 4 life, but not you', () => {
      const game = table()
      game.put(1, 'Ashenmoor Liege', 'liege')
      game.trigger([{ type: 'spell-targeted', cardId: 'spell', targetCardId: 'liege', seatId: 2, spellCardId: 'spell', spellType: 'Instant',
        stackObjectId: 'spell-stack' }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(16)
      game.trigger([{ type: 'ability-targeted', cardId: 'mine', targetCardId: 'liege', seatId: 1, stackObjectId: 'ability-stack' }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Gandalf, Wandering Wizard', () => {
    it("shuffles into its owner's library and draws its owner three cards for {6}", () => {
      const game = table()
      game.put(1, 'Gandalf, Wandering Wizard', 'gandalf')
      const library = game.seats[0].mainDeck.length
      const activated = game.activate('gandalf')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'gandalf')).toBeUndefined()
      expect(game.seats[0].handCards).toHaveLength(3)
      // It is shuffled in first, so it may itself be one of the three cards drawn.
      expect(game.seats[0].mainDeck.length).toBe(library + 1 - 3)
      const owned = [...game.seats[0].mainDeck, ...game.seats[0].handCards].map((card: any) => card.id)
      expect(owned).toContain('gandalf')
    })

    it('needs {6}', () => {
      const game = table()
      game.put(1, 'Gandalf, Wandering Wizard', 'gandalf')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
      expect(game.activate('gandalf').ok).toBe(false)
    })
  })
})

describe("c3b-authored-permanents", () => {
  // C3B: authored definitions for permanents (pool C3).
  let cards: Map<string, any>
  const NAMES = ['Fumulus, the Infestation', 'Bloodfire Enforcers', 'Undercover Skrull', 'Spiteful Visions', 'Barbed Foliage',
    'Grizzly Bears', 'Hill Giant', 'Storm Crow', 'Shock', 'Lava Axe', 'Benalish Cavalry', 'Island', 'Mountain', 'Giant Growth',
    'Lightning Bolt', 'Winged Sliver', 'Muscle Sliver', 'Rat Colony', 'Aven Fisher', 'Manaforge Cinder', 'Circle of Elders', 'Whisperer of the Wilds', 'Servant of the Conduit', 'Steelshaper Apprentice', 'Bonesplitter', 'Hill Giant', 'Meglonoth', 'Grizzly Bears']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const energyOf = (game: any) => game.seats[0].energyCounters ?? 0
  const mana = (game: any, id: string, options: any = {}) => {
    const activated = game.activate(id, options)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }

  describe('C3B permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Fumulus, the Infestation', { black: 8 }], ['Bloodfire Enforcers', { red: 8 }],
        ['Undercover Skrull', { green: 8 }], ['Spiteful Visions', { black: 8, red: 8 }], ['Barbed Foliage', { green: 7 }], ['Circle of Elders', { green: 7 }],
        ['Whisperer of the Wilds', { green: 8 }], ['Servant of the Conduit', { green: 8 }], ['Steelshaper Apprentice', { white: 7 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card', {}, { hybridManaPayments: name === 'Spiteful Visions' ? ['black', 'red'] : [] })?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Fumulus, the Infestation', () => {
    it('creates a 1/1 flying black Insect whenever a player sacrifices a nontoken creature', () => {
      const game = table()
      game.put(1, 'Fumulus, the Infestation', 'fumulus')
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      const sacrificed = (isToken: boolean) => [{ type: 'permanent-sacrificed', cardId: 'bear', seatId: 2, reason: 'sacrifice',
        cardName: 'Grizzly Bears', typeLine: `${isToken ? 'Token ' : ''}Creature — Bear`, isToken, leftBattlefield: true,
        cardSnapshot: { ...structuredClone(bear), ...(isToken ? { isToken: true } : {}) } }]
      game.trigger(sacrificed(false))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const insect = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Insect')
      expect(insect).toBeDefined()
      const view = game.view(insect)
      expect([view.power, view.toughness, view.colors, view.keywords]).toEqual([1, 1, ['B'], ['Flying']])
      // A token isn't a nontoken creature.
      game.trigger(sacrificed(true))
      expect(game.state.stack).toHaveLength(0)
    })

    it('makes the defending player lose 1 life and you gain 1 when an Insect, Leech, Slug or Worm you control attacks', () => {
      const game = table()
      game.put(1, 'Fumulus, the Infestation', 'fumulus')
      game.trigger([{ type: 'creature-attacks', cardId: 'fumulus', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
    })

    it('ignores other creature types and an opponent\'s Insects', () => {
      const game = table()
      game.put(1, 'Fumulus, the Infestation', 'fumulus')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Bloodfire Enforcers', () => {
    it('has first strike and trample only while an instant and a sorcery are both in your graveyard', () => {
      const game = table()
      game.put(1, 'Bloodfire Enforcers', 'enforcers')
      const keywords = () => game.view(game.onBattlefield(1, 'enforcers')).keywords
      expect(keywords()).not.toContain('FirstStrike')
      game.put(1, 'Shock', 'instant', 'graveyardCards')
      expect(keywords()).not.toContain('FirstStrike')
      game.put(1, 'Shock', 'instant-2', 'graveyardCards')
      expect(keywords()).not.toContain('Trample')
      game.put(1, 'Lava Axe', 'sorcery', 'graveyardCards')
      expect(keywords()).toEqual(expect.arrayContaining(['FirstStrike', 'Trample']))
      // An opponent's graveyard does not count.
      const other = table()
      other.put(1, 'Bloodfire Enforcers', 'enforcers')
      other.put(2, 'Shock', 'instant', 'graveyardCards')
      other.put(2, 'Lava Axe', 'sorcery', 'graveyardCards')
      expect(other.view(other.onBattlefield(1, 'enforcers')).keywords).not.toContain('Trample')
    })
  })

  describe('Undercover Skrull', () => {
    it('gets +2/+2 and all creature types with two or more creature cards in your graveyard, and taps for any color', () => {
      const game = table()
      game.put(1, 'Undercover Skrull', 'skrull')
      const view = () => game.view(game.onBattlefield(1, 'skrull'))
      expect([view().power, view().toughness]).toEqual([1, 1])
      expect(view().allCreatureTypes).not.toBe(true)
      game.put(1, 'Grizzly Bears', 'dead-1', 'graveyardCards')
      expect([view().power, view().toughness]).toEqual([1, 1])
      game.put(1, 'Grizzly Bears', 'dead-2', 'graveyardCards')
      expect([view().power, view().toughness]).toEqual([3, 3])
      expect(view().allCreatureTypes).toBe(true)
    })

    it('does not count noncreature cards or an opponent\'s graveyard', () => {
      const game = table()
      game.put(1, 'Undercover Skrull', 'skrull')
      game.put(1, 'Shock', 'spell-1', 'graveyardCards')
      game.put(1, 'Shock', 'spell-2', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'theirs-1', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'theirs-2', 'graveyardCards')
      const skrull = game.view(game.onBattlefield(1, 'skrull'))
      expect([skrull.power, skrull.toughness]).toEqual([1, 1])
      expect(skrull.allCreatureTypes).not.toBe(true)
    })
  })

  describe('Spiteful Visions', () => {
    it('draws the active player an additional card at their draw step', () => {
      const game = table()
      game.put(1, 'Spiteful Visions', 'visions')
      game.trigger([{ type: 'draw-step-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.seats[0].handCards).toHaveLength(0)
    })

    it('deals 1 damage to a player whenever they draw a card', () => {
      const game = table()
      game.put(1, 'Spiteful Visions', 'visions')
      game.trigger([{ type: 'card-drawn', seatId: 2, cardId: 'drawn' }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Barbed Foliage', () => {
    const attacks = (cardId: string) => [{ type: 'creature-attacks', cardId, seatId: 1, defenderSeatId: 2, targetSeatId: 2 }]

    it('deals 1 damage to a creature without flying that attacks you, and removes flanking until end of turn', () => {
      const game = table()
      game.put(2, 'Barbed Foliage', 'foliage')
      game.put(1, 'Benalish Cavalry', 'cavalry')
      expect(game.view(game.onBattlefield(1, 'cavalry')).keywords).toContain('Flanking')
      game.trigger(attacks('cavalry'))
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      game.resolve()
      expect(game.onBattlefield(1, 'cavalry').damageMarked).toBe(1)
      expect(game.view(game.onBattlefield(1, 'cavalry')).keywords).not.toContain('Flanking')
    })

    it('does not damage an attacker with flying, and ignores creatures attacking someone else', () => {
      const game = table()
      game.put(2, 'Barbed Foliage', 'foliage')
      game.put(1, 'Storm Crow', 'crow')
      game.trigger(attacks('crow'))
      game.resolve()
      expect(game.state.stack).toHaveLength(0)
      expect(game.onBattlefield(1, 'crow').damageMarked).toBe(0)
      const own = table()
      own.put(1, 'Barbed Foliage', 'foliage')
      own.put(1, 'Grizzly Bears', 'bear')
      own.trigger(attacks('bear'))
      expect(own.state.stack).toHaveLength(0)
    })
  })

  describe('Manaforge Cinder', () => {
    const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }

    it('adds {B} or {R} for {1}, at most three times each turn', () => {
      const game = table()
      game.put(1, 'Manaforge Cinder', 'cinder')
      game.seats[0].manaCounters = { ...empty }
      const results: boolean[] = []
      for (let index = 0; index < 4; index += 1) {
        game.seats[0].manaCounters = { ...game.seats[0].manaCounters, colorless: 1 }
        results.push(mana(game, 'cinder', { color: index === 1 ? 'red' : 'black' }).ok)
      }
      expect(results).toEqual([true, true, true, false])
      // Three {1} were paid and three mana added: net zero colorless, two black and one red.
      expect(game.seats[0].manaCounters).toMatchObject({ black: 2, red: 1, colorless: 1 })
    })

    it("can't be activated without {1}", () => {
      const game = table()
      game.put(1, 'Manaforge Cinder', 'cinder')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.activate('cinder', { color: 'black' }).ok).toBe(false)
    })
  })

  describe('Circle of Elders', () => {
    const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

    it('adds {C}{C}{C} only while creatures you control have total power 8 or greater', () => {
      const game = table()
      game.put(1, 'Circle of Elders', 'circle')
      game.seats[0].manaCounters = { ...none }
      game.put(1, 'Hill Giant', 'giant-1')
      expect(game.activate('circle').ok).toBe(false)
      game.put(1, 'Hill Giant', 'giant-2')
      // 2 (Circle of Elders) + 3 + 3 = 8.
      const activated = mana(game, 'circle')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ colorless: 3 })
    })

    it("doesn't count an opponent's creatures", () => {
      const game = table()
      game.put(1, 'Circle of Elders', 'circle')
      game.seats[0].manaCounters = { ...none }
      game.put(2, 'Hill Giant', 'giant-1')
      game.put(2, 'Hill Giant', 'giant-2')
      game.put(2, 'Hill Giant', 'giant-3')
      expect(game.activate('circle').ok).toBe(false)
    })
  })

  describe('Whisperer of the Wilds', () => {
    const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

    it('adds {G}, and {G}{G} while you control a creature with power 4 or greater', () => {
      const game = table()
      game.put(1, 'Whisperer of the Wilds', 'whisperer')
      game.seats[0].manaCounters = { ...none }
      expect(game.activate('whisperer', { index: 1 }).ok).toBe(false)
      expect(mana(game, 'whisperer', { index: 0 }).ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 1 })
      const big = table()
      big.put(1, 'Whisperer of the Wilds', 'whisperer')
      big.put(1, 'Meglonoth', 'big')
      big.seats[0].manaCounters = { ...none }
      const second = mana(big, 'whisperer', { index: 1 })
      expect(second.ok, second.error).toBe(true)
      expect(big.seats[0].manaCounters).toMatchObject({ green: 2 })
    })
  })

  describe('Servant of the Conduit', () => {
    const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

    it('gets two energy counters when it enters and pays one for each mana', () => {
      const game = table()
      expect(game.cast(1, 'Servant of the Conduit', 'servant')?.ok).toBe(true)
      game.resolve()
      // The enters trigger resolves.
      game.resolve()
      expect(energyOf(game), JSON.stringify(game.state.stack)).toBe(2)
      game.seats[0].manaCounters = { ...none }
      game.state.turnNumber += 1
      game.state.cardsEnteredOrChangedControlThisTurn = []
      const paid = mana(game, 'servant', { color: 'blue' })
      expect(paid.ok, paid.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ blue: 1 })
      expect(energyOf(game)).toBe(1)
    })

    it("can't be activated without energy", () => {
      const game = table()
      game.put(1, 'Servant of the Conduit', 'servant')
      expect(game.activate('servant', { color: 'blue' }).ok).toBe(false)
    })
  })

  describe('Steelshaper Apprentice', () => {
    it('returns to hand to search for an Equipment card for {W}', () => {
      const game = table()
      game.put(1, 'Steelshaper Apprentice', 'apprentice')
      game.put(1, 'Bonesplitter', 'bonesplitter', 'mainDeck')
      const activated = game.activate('apprentice')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'apprentice')).toBeUndefined()
      expect(game.ids(game.seats[0].handCards)).toContain('apprentice')
      expect(game.resolve()).toMatchObject({ pendingLibrarySearch: true })
      // Only an Equipment card is a legal choice.
      const bear = game.put(1, 'Grizzly Bears', 'library-bear', 'mainDeck')
      expect(resolveLandcycling(game.seats[0], bear.id, Math.random, false, game.state, game.seats).ok).toBe(false)
      expect(resolveLandcycling(game.seats[0], 'bonesplitter', Math.random, false, game.state, game.seats).ok).toBe(true)
      expect(game.ids(game.seats[0].handCards)).toEqual(expect.arrayContaining(['apprentice', 'bonesplitter']))
    })
  })
})

describe("c41a-authored-creatures-combat", () => {
  const NAMES = ['Spark Elemental', 'Throat Slitter', 'Mistblade Shinobi', 'Rakshasa Debaser', 'Fathom Feeder', 'Agent Frank Horrigan', 'Grizzly Bears', 'Hill Giant', 'Walking Corpse', 'Island', 'Nazar, the Velvet Fang', 'Descendant of Kiyomaro', 'Knight of Valor', 'Mezzio Mugger', 'Rest for the Weary', 'Rulik Mons, Warren Chief', 'The Ancient One', 'Stalking Yeti', 'Grenzo, Havoc Raiser', 'Lightning Bolt']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const pick = searches.shift()
        const found: any = resolveLandcycling(searching, pick === undefined ? searching.pendingLandcycling.candidateCardIds[0] : pick || null, undefined, pick === '', game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
  const advance = (game: any, step: string) => {
    game.state.step = step
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const applyTurn = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) {
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, result.turnState)
    }
    return result
  }
  const pass = (game: any, seatId: number) => applyTurn(game, passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities))
  // Declares the creatures as attackers of seat 2 in a real declare attackers step; the attack triggers go on the stack.
  const attack = (game: any, ...ids: string[]) => {
    advance(game, 'beginningOfCombat')
    expect(game.state.step).toBe('declareAttackers')
    game.state.attackers = []
    game.state.blockers = []
    for (const id of ids) {
      const declared: any = declareAttacker(game.seats, game.state, 1, id, 2)
      applyTurn(game, declared)
    }
    pass(game, 1)
    pass(game, 2)
  }
  // Passes priority for both players until the stack is empty and the turn reaches `step`, stopping at a pending choice.
  const runTo = (game: any, step: string) => {
    for (let guard = 0; guard < 60 && game.state.step !== step; guard += 1) {
      if (game.state.pendingKeywordChoice || game.state.stack.length) return
      if (game.state.step === 'combatDamage' && !game.state.damageResolved) {
        const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(damage.ok, damage.error).toBe(true)
        Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
        continue
      }
      pass(game, game.state.prioritySeatId)
    }
  }
  // Moves to the combat damage step and deals combat damage; its triggers go on the stack.
  const dealCombatDamage = (game: any) => {
    runTo(game, 'combatDamage')
    expect(game.state.step).toBe('combatDamage')
    const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(damage.ok, damage.error).toBe(true)
    Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
  }
  // Both players pass in the declare blockers step: attackers that were not blocked trigger.
  const finishBlocks = (game: any) => { runTo(game, 'declareBlockers'); pass(game, 1); pass(game, 2) }
  const block = (game: any, blockerId: string, attackerId: string) => {
    const blocked: any = declareBlocker(game.seats, game.state, 2, blockerId, attackerId)
    expect(blocked.ok, blocked.error).toBe(true)
  }
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])

  describe('C41A combat-damage and attack triggers', () => {
    it('Spark Elemental is sacrificed at the beginning of the end step', () => {
      const game = table(cards)
      const spark = game.put(1, 'Spark Elemental', 'spark')
      expect(game.view(spark).keywords).toEqual(expect.arrayContaining(['Trample', 'Haste']))
      advance(game, 'postcombatMain')
      expect(game.state.step).toBe('endStep')
      drain(game)
      expect(game.ids(game.seats[0].battlefieldCards)).not.toContain('spark')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('spark')
    })

    it('Throat Slitter destroys a nonblack creature the damaged player controls, never a black one', () => {
      const game = table(cards)
      game.put(1, 'Throat Slitter', 'slitter')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Walking Corpse', 'corpse')
      game.put(1, 'Grizzly Bears', 'mine')
      attack(game, 'slitter')
      finishBlocks(game)
      dealCombatDamage(game)
      expect(game.seats[1].lifeTotal).toBe(20 - base('Throat Slitter'))
      expect(game.state.stack.length).toBe(1)
      drain(game, ['giant'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['giant'])
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('corpse')
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('mine')
      // Only black creatures on the other side: no legal target, nothing is destroyed.
      const black = table(cards)
      black.put(1, 'Throat Slitter', 'slitter')
      black.put(2, 'Walking Corpse', 'corpse')
      attack(black, 'slitter')
      finishBlocks(black)
      dealCombatDamage(black)
      drain(black)
      expect(black.ids(black.seats[1].battlefieldCards)).toContain('corpse')
    })

    it('Mistblade Shinobi may return a creature of the damaged player; a declined trigger leaves it, and a block stops it', () => {
      const game = table(cards)
      game.put(1, 'Mistblade Shinobi', 'shinobi')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'shinobi')
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game, ['giant', 'yes'])
      expect(game.ids(game.seats[1].handCards)).toContain('giant')
      expect(game.ids(game.seats[1].battlefieldCards)).not.toContain('giant')
      const declined = table(cards)
      declined.put(1, 'Mistblade Shinobi', 'shinobi')
      declined.put(2, 'Hill Giant', 'giant')
      attack(declined, 'shinobi')
      finishBlocks(declined)
      dealCombatDamage(declined)
      drain(declined, ['giant', 'no'])
      expect(declined.ids(declined.seats[1].battlefieldCards)).toContain('giant')
      // Blocked: no damage to the player, so no trigger.
      const blocked = table(cards)
      blocked.put(1, 'Mistblade Shinobi', 'shinobi')
      blocked.put(2, 'Hill Giant', 'giant')
      attack(blocked, 'shinobi')
      runTo(blocked, 'declareBlockers')
      block(blocked, 'giant', 'shinobi')
      dealCombatDamage(blocked)
      expect(blocked.state.stack.length).toBe(0)
    })

    it('Rakshasa Debaser takes a creature card from the defending player\'s graveyard, not from its own', () => {
      const game = table(cards)
      game.put(1, 'Rakshasa Debaser', 'debaser')
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      attack(game, 'debaser')
      drain(game, ['giant'])
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('giant')
      expect(game.ids(game.seats[1].graveyardCards)).not.toContain('giant')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('bears')
      // Only its own graveyard holds a creature: there is no target and nothing enters.
      const own = table(cards)
      own.put(1, 'Rakshasa Debaser', 'debaser')
      own.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      attack(own, 'debaser')
      drain(own)
      expect(own.ids(own.seats[0].battlefieldCards)).not.toContain('bears')
    })

    it('Fathom Feeder draws a card and makes each opponent exile the top card of their library', () => {
      const game = table(cards)
      game.put(1, 'Fathom Feeder', 'feeder')
      const top = game.seats[1].mainDeck[game.seats[1].mainDeck.length - 1].id
      const before = game.seats[1].mainDeck.length
      const done = game.activate('feeder')
      expect(done.ok, done.error).toBe(true)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[1].mainDeck.length).toBe(before - 1)
      expect(game.ids(game.seats[1].exileCards)).toContain(top)
      expect(game.seats[0].exileCards.length).toBe(0)
      // The cost is {3}{U}{B}: without that mana it can't be activated.
      const broke = table(cards)
      broke.put(1, 'Fathom Feeder', 'feeder')
      broke.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      expect(broke.activate('feeder').ok).toBe(false)
    })

    it('Agent Frank Horrigan proliferates twice when it enters and when it attacks, and is indestructible only once it attacked', () => {
      const game = table(cards)
      const frank = game.put(1, 'Agent Frank Horrigan', 'frank')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.plusOneCounters = 1
      expect(game.view(frank).keywords).not.toContain('Indestructible')
      attack(game, 'frank')
      drain(game, ['bears', 'bears'])
      expect(bears.plusOneCounters).toBe(3)
      expect(game.view(frank).keywords).toContain('Indestructible')
    })
  })

  describe('C41A counters, conditional statics, blocker pumps and impulse draws', () => {
    it('Nazar gets a feeding counter per life gain and may trade three of them for three cards and 3 life', () => {
      const game = table(cards)
      const nazar = game.put(1, 'Nazar, the Velvet Fang', 'nazar')
      for (const id of ['rest-1', 'rest-2', 'rest-3']) {
        const cast = game.cast(1, 'Rest for the Weary', id, { targetSeatId: 1 })
        expect(cast.ok, cast.error).toBe(true)
        drain(game)
      }
      expect(nazar.feedingCounters ?? nazar.counters?.feeding).toBe(3)
      // The opponent's life gain doesn't count.
      game.cast(2, 'Rest for the Weary', 'rest-opp', { targetSeatId: 2 })
      drain(game)
      expect(nazar.feedingCounters ?? nazar.counters?.feeding).toBe(3)
      attack(game, 'nazar')
      drain(game, ['yes'])
      expect(nazar.feedingCounters ?? nazar.counters?.feeding ?? 0).toBe(0)
      expect(game.seats[0].handCards.length).toBe(3)
      expect(game.seats[0].lifeTotal).toBe(20 + 12 - 3)
      // Declined, or fewer than three counters: nothing is removed and nothing is drawn.
      const few = table(cards)
      const young = few.put(1, 'Nazar, the Velvet Fang', 'nazar')
      few.cast(1, 'Rest for the Weary', 'rest', { targetSeatId: 1 })
      drain(few)
      attack(few, 'nazar')
      drain(few, ['yes'])
      expect(young.feedingCounters ?? young.counters?.feeding).toBe(1)
      expect(few.seats[0].handCards.length).toBe(0)
    })

    it('Descendant of Kiyomaro gets +1/+2 and gains 3 life from combat damage only with more cards in hand than each opponent', () => {
      const game = table(cards)
      const descendant = game.put(1, 'Descendant of Kiyomaro', 'descendant')
      expect(game.view(descendant).power).toBe(base('Descendant of Kiyomaro'))
      game.put(1, 'Island', 'hand-1', 'handCards')
      expect(game.view(descendant).power).toBe(base('Descendant of Kiyomaro') + 1)
      expect(game.view(descendant).toughness).toBe(base('Descendant of Kiyomaro', 'toughness') + 2)
      attack(game, 'descendant')
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(20 - base('Descendant of Kiyomaro') - 1)
      expect(game.seats[0].lifeTotal).toBe(23)
      // The same number of cards: no bonus and no life gain.
      const equal = table(cards)
      const plain = equal.put(1, 'Descendant of Kiyomaro', 'descendant')
      equal.put(1, 'Island', 'hand-1', 'handCards')
      equal.put(2, 'Island', 'hand-2', 'handCards')
      expect(equal.view(plain).power).toBe(base('Descendant of Kiyomaro'))
      attack(equal, 'descendant')
      finishBlocks(equal)
      dealCombatDamage(equal)
      drain(equal)
      expect(equal.seats[0].lifeTotal).toBe(20)
    })

    it('Knight of Valor shrinks blockers without flanking once per turn, and not a blocker with flanking', () => {
      const game = table(cards)
      game.put(1, 'Knight of Valor', 'knight')
      const giant = game.put(2, 'Hill Giant', 'giant')
      const other = game.put(2, 'Knight of Valor', 'guard')
      const free = game.put(2, 'Grizzly Bears', 'free')
      attack(game, 'knight')
      drain(game)
      runTo(game, 'declareBlockers')
      block(game, 'giant', 'knight')
      block(game, 'guard', 'knight')
      game.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      const pump: any = game.activate('knight')
      expect(pump.ok, pump.error).toBe(true)
      drain(game)
      expect(game.view(giant).power).toBe(base('Hill Giant') - 1)
      expect(game.view(giant).toughness).toBe(base('Hill Giant', 'toughness') - 1)
      expect(game.view(other).power).toBe(base('Knight of Valor'))
      expect(game.view(free).power).toBe(base('Grizzly Bears'))
      // Only once each turn.
      expect(game.activate('knight').ok).toBe(false)
    })

    it('Mezzio Mugger exiles the top card of each library and lets you play them this turn', () => {
      const game = table(cards)
      game.put(1, 'Mezzio Mugger', 'mugger')
      const mine = game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id
      const theirs = game.seats[1].mainDeck[game.seats[1].mainDeck.length - 1].id
      attack(game, 'mugger')
      drain(game)
      const exiled = [...game.seats[0].exileCards, ...game.seats[1].exileCards]
      expect(game.ids(exiled).sort()).toEqual([mine, theirs].sort())
      for (const card of exiled) {
        expect(card.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'endOfCurrentTurn', anyColorMana: true })
      }
      expect(game.seats[0].mainDeck.length).toBe(3)
      expect(game.seats[1].mainDeck.length).toBe(3)
    })
  })

  describe('C41A library digs, descend restrictions, mutual damage and modal damage triggers', () => {
    it('Rulik Mons puts a land from the top onto the battlefield tapped, else creates a Goblin', () => {
      const land = table(cards)
      land.put(1, 'Rulik Mons, Warren Chief', 'rulik')
      const top = land.seats[0].mainDeck[land.seats[0].mainDeck.length - 1].id
      attack(land, 'rulik')
      drain(land, [top])
      const entered = land.onBattlefield(1, top)
      expect(entered).toBeTruthy()
      expect(entered.rotation).toBe(90)
      expect(land.seats[0].battlefieldCards.some((card: any) => card.isToken)).toBe(false)
      // A nonland top card stays on the library and a 1/1 red Goblin is created.
      const spell = table(cards)
      spell.put(1, 'Rulik Mons, Warren Chief', 'rulik')
      spell.seats[0].mainDeck.push({ ...structuredClone(cards.get('Grizzly Bears')), id: 'top-bears', ownerSeatId: 1 })
      attack(spell, 'rulik')
      drain(spell)
      expect(spell.seats[0].mainDeck[spell.seats[0].mainDeck.length - 1].id).toBe('top-bears')
      const goblin = spell.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(goblin?.name).toBe('Goblin')
      expect(spell.view(goblin).power).toBe(1)
      // Declining the land also creates the Goblin ("if you didn't put a card onto the battlefield").
      const declined = table(cards)
      declined.put(1, 'Rulik Mons, Warren Chief', 'rulik')
      attack(declined, 'rulik')
      drain(declined, [''])
      expect(declined.seats[0].battlefieldCards.some((card: any) => card.isToken)).toBe(true)
      expect(declined.seats[0].mainDeck.length).toBe(4)
    })

    it('The Ancient One can attack only with eight permanent cards in your graveyard', () => {
      const few = table(cards)
      few.put(1, 'The Ancient One', 'ancient')
      for (let index = 0; index < 7; index += 1) few.put(1, 'Island', `gy-${index}`, 'graveyardCards')
      few.put(1, 'Lightning Bolt', 'gy-bolt', 'graveyardCards')
      advance(few, 'beginningOfCombat')
      few.state.attackers = []
      const refused: any = declareAttacker(few.seats, few.state, 1, 'ancient', 2)
      expect(refused.ok).toBe(false)
      const eight = table(cards)
      eight.put(1, 'The Ancient One', 'ancient')
      for (let index = 0; index < 8; index += 1) eight.put(1, 'Island', `gy-${index}`, 'graveyardCards')
      attack(eight, 'ancient')
      expect(eight.state.attackers.map((entry: any) => entry.cardId)).toEqual(['ancient'])
    })

    it('The Ancient One loots, and a discarded card makes the chosen player mill its mana value', () => {
      const game = table(cards)
      game.put(1, 'The Ancient One', 'ancient')
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      // Hill Giant has mana value 4, and the opponent's library holds exactly four cards.
      expect(game.seats[1].mainDeck.length).toBe(4)
      const done = game.activate('ancient')
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      drain(game, ['giant', '2'])
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('giant')
      expect(game.seats[1].mainDeck.length).toBe(0)
      expect(game.seats[1].graveyardCards.length).toBe(4)
    })

    it('Stalking Yeti and the creature deal damage to each other when it enters; it does nothing without a target creature', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.cast(1, 'Stalking Yeti', 'yeti')
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['bears'])
      // Each deals damage equal to its power to the other.
      expect(game.onBattlefield(1, 'yeti').damageMarked).toBe(base('Grizzly Bears'))
      expect(game.ids(game.seats[1].graveyardCards)).toContain('bears')
      // No creature of the opponent: no target, so no damage.
      const none = table(cards)
      none.cast(1, 'Stalking Yeti', 'yeti')
      drain(none)
      expect(none.onBattlefield(1, 'yeti').damageMarked).toBe(0)
    })

    it('Stalking Yeti returns to hand for {2}{S} only with snow mana and only at sorcery speed', () => {
      const game = table(cards)
      game.put(1, 'Stalking Yeti', 'yeti')
      game.seats[0].snowManaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 3, green: 0, colorless: 0 }
      expect(game.activate('yeti').ok).toBe(false)
      game.seats[0].snowManaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      const done: any = game.activate('yeti')
      expect(done.ok, done.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('yeti')
      const instant = table(cards)
      instant.put(1, 'Stalking Yeti', 'yeti')
      instant.seats[0].snowManaCounters = { white: 0, blue: 0, black: 0, red: 3, green: 0, colorless: 0 }
      instant.state.step = 'combatDamage'
      expect(instant.activate('yeti').ok).toBe(false)
    })

    it('Grenzo goads a creature of the damaged player, or exiles that player\'s top card for you to cast', () => {
      const run = (mode: number) => {
        const game = table(cards)
        game.put(1, 'Grenzo, Havoc Raiser', 'grenzo')
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(2, 'Hill Giant', 'giant')
        attack(game, 'bears')
        finishBlocks(game)
        dealCombatDamage(game)
        expect(game.seats[1].lifeTotal).toBe(20 - base('Grizzly Bears'))
        const options = offered(game)
        expect(options.length).toBe(2)
        drain(game, [options[mode], 'giant'])
        return game
      }
      const goaded = run(0)
      expect(JSON.stringify(goaded.onBattlefield(2, 'giant'))).toContain('goad')
      const exiled = run(1)
      expect(exiled.seats[1].exileCards.length + exiled.seats[0].exileCards.length).toBe(1)
      expect(exiled.seats[1].mainDeck.length).toBe(3)
      expect(JSON.stringify(exiled.onBattlefield(2, 'giant'))).not.toContain('goad')
    })
  })
})

describe("c41b-authored-creatures-combat", () => {
  const NAMES = ['Daxos of Meletis', 'Ikra Shidiqi, the Usurper', 'Moon-Circuit Hacker', 'Tomb Blade', 'Erg Raiders', 'Mirkwood Elk', 'Bioplasm', 'Nogi, Draco-Zealot', 'Kozilek, Butcher of Truth', 'Ulamog, the Infinite Gyre', 'Sabotage Strategist', 'Grizzly Bears', 'Hill Giant', 'Island', 'Llanowar Elves', 'Shivan Dragon', 'Diabolic Edict']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const pick = searches.shift()
        const found: any = resolveLandcycling(searching, pick === undefined ? searching.pendingLandcycling.candidateCardIds[0] : pick || null, undefined, pick === '', game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
  const advance = (game: any, step: string) => {
    game.state.step = step
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const applyTurn = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) {
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, result.turnState)
    }
    return result
  }
  const pass = (game: any, seatId: number) => applyTurn(game, passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities))
  // Declares the creatures as attackers of seat 2 in a real declare attackers step; the attack triggers go on the stack.
  const attack = (game: any, ...ids: string[]) => {
    advance(game, 'beginningOfCombat')
    expect(game.state.step).toBe('declareAttackers')
    game.state.attackers = []
    game.state.blockers = []
    for (const id of ids) {
      const declared: any = declareAttacker(game.seats, game.state, 1, id, 2)
      applyTurn(game, declared)
    }
    pass(game, 1)
    pass(game, 2)
  }
  // Passes priority for both players until the stack is empty and the turn reaches `step`, stopping at a pending choice.
  const runTo = (game: any, step: string) => {
    for (let guard = 0; guard < 60 && game.state.step !== step; guard += 1) {
      if (game.state.pendingKeywordChoice || game.state.stack.length) return
      if (game.state.step === 'combatDamage' && !game.state.damageResolved) {
        const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(damage.ok, damage.error).toBe(true)
        Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
        continue
      }
      pass(game, game.state.prioritySeatId)
    }
  }
  // Moves to the combat damage step and deals combat damage; its triggers go on the stack.
  const dealCombatDamage = (game: any) => {
    runTo(game, 'combatDamage')
    expect(game.state.step).toBe('combatDamage')
    const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(damage.ok, damage.error).toBe(true)
    Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
  }
  // Both players pass in the declare blockers step: attackers that were not blocked trigger.
  const finishBlocks = (game: any) => { runTo(game, 'declareBlockers'); pass(game, 1); pass(game, 2) }
  const block = (game: any, blockerId: string, attackerId: string) => {
    const blocked: any = declareBlocker(game.seats, game.state, 2, blockerId, attackerId)
    expect(blocked.ok, blocked.error).toBe(true)
  }
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])

  const topOf = (seat: any) => seat.mainDeck[seat.mainDeck.length - 1]
  const putOnTop = (game: any, seatIndex: number, name: string, id: string) => {
    game.seats[seatIndex].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatIndex + 1, rotation: 0, damageMarked: 0 })
  }
  const fullPool = () => ({ white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 })

  describe('C41B combat damage triggers', () => {
    it('Daxos exiles the top card, gains life equal to its mana value and lets you cast it; blockers with power 3 or more are refused', () => {
      const game = table(cards)
      game.put(1, 'Daxos of Meletis', 'daxos')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      putOnTop(game, 1, 'Hill Giant', 'top-giant')
      attack(game, 'daxos')
      finishBlocks(game)
      const refused: any = declareBlocker(game.seats, game.state, 2, 'giant', 'daxos')
      expect(refused.ok).toBe(false)
      dealCombatDamage(game)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20 + 4)
      const exiled = game.seats[1].exileCards.concat(game.seats[0].exileCards).find((card: any) => card.id === 'top-giant')
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'castNonland', anyColorMana: true })
      // A creature with power 2 may block: Daxos is blocked and nothing triggers.
      const blocked = table(cards)
      blocked.put(1, 'Daxos of Meletis', 'daxos')
      blocked.put(2, 'Grizzly Bears', 'bears')
      attack(blocked, 'daxos')
      runTo(blocked, 'declareBlockers')
      block(blocked, 'bears', 'daxos')
      dealCombatDamage(blocked)
      expect(blocked.state.stack.length).toBe(0)
      expect(blocked.seats[0].lifeTotal).toBe(20)
    })

    it('Ikra Shidiqi gains life equal to the toughness of any creature you control that deals combat damage to a player', () => {
      const game = table(cards)
      game.put(1, 'Ikra Shidiqi, the Usurper', 'ikra')
      game.put(1, 'Hill Giant', 'giant')
      attack(game, 'giant')
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(20 - base('Hill Giant'))
      expect(game.seats[0].lifeTotal).toBe(20 + base('Hill Giant', 'toughness'))
      // A creature of the opponent's doesn't count.
      const other = table(cards)
      other.put(2, 'Ikra Shidiqi, the Usurper', 'ikra')
      other.put(1, 'Hill Giant', 'giant')
      attack(other, 'giant')
      finishBlocks(other)
      dealCombatDamage(other)
      drain(other)
      expect(other.seats[1].lifeTotal).toBe(20 - base('Hill Giant'))
      expect(other.seats[0].lifeTotal).toBe(20)
    })

    it('Moon-Circuit Hacker may draw and then discards, unless it entered this turn', () => {
      const run = (entered: boolean, answers: string[]) => {
        const game = table(cards)
        const hacker = game.put(1, 'Moon-Circuit Hacker', 'hacker')
        game.put(1, 'Grizzly Bears', 'in-hand', 'handCards')
        attack(game, 'hacker')
        // It came under control this turn (set after the attack: a creature that just entered can't attack).
        if (entered) hacker.enteredTurnNumber = game.state.turnNumber
        finishBlocks(game)
        dealCombatDamage(game)
        drain(game, answers)
        return game
      }
      const normal = run(false, ['yes', 'in-hand'])
      expect(normal.seats[0].handCards.length).toBe(1)
      expect(normal.ids(normal.seats[0].graveyardCards)).toContain('in-hand')
      const fresh = run(true, ['yes'])
      expect(fresh.seats[0].handCards.length).toBe(2)
      const declined = run(false, ['no'])
      expect(declined.seats[0].handCards.length).toBe(1)
      expect(declined.seats[0].graveyardCards.length).toBe(0)
    })

    it('Tomb Blade makes the damaged player lose life per creature unless they sacrifice one', () => {
      const run = (answers: string[]) => {
        const game = table(cards)
        game.put(1, 'Tomb Blade', 'blade')
        game.put(2, 'Grizzly Bears', 'bears')
        game.put(2, 'Hill Giant', 'giant')
        attack(game, 'blade')
        finishBlocks(game)
        dealCombatDamage(game)
        drain(game, answers)
        return game
      }
      const damage = base('Tomb Blade')
      const lose = run([''])
      expect(lose.seats[1].lifeTotal).toBe(20 - damage - 2)
      expect(lose.seats[1].battlefieldCards.length).toBe(2)
      const sacrifice = run(['bears'])
      expect(sacrifice.seats[1].lifeTotal).toBe(20 - damage)
      expect(sacrifice.ids(sacrifice.seats[1].graveyardCards)).toEqual(['bears'])
    })
  })

  describe('C41B attack triggers and end step', () => {
    it('Erg Raiders deals 2 damage to you at your end step only if it didn\'t attack and didn\'t just enter', () => {
      const idle = table(cards)
      idle.put(1, 'Erg Raiders', 'raiders')
      advance(idle, 'postcombatMain')
      expect(idle.state.step).toBe('endStep')
      drain(idle)
      expect(idle.seats[0].lifeTotal).toBe(18)
      const attacked = table(cards)
      attacked.put(1, 'Erg Raiders', 'raiders')
      attack(attacked, 'raiders')
      drain(attacked)
      advance(attacked, 'postcombatMain')
      drain(attacked)
      expect(attacked.seats[0].lifeTotal).toBe(20)
      const fresh = table(cards)
      fresh.put(1, 'Erg Raiders', 'raiders').enteredTurnNumber = fresh.state.turnNumber
      advance(fresh, 'postcombatMain')
      drain(fresh)
      expect(fresh.seats[0].lifeTotal).toBe(20)
    })

    it('Mirkwood Elk returns an Elf card and gains life equal to its power on entering and on attacking', () => {
      const game = table(cards)
      game.put(1, 'Llanowar Elves', 'elf', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant-gy', 'graveyardCards')
      const cast = game.cast(1, 'Mirkwood Elk', 'elk')
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['elf'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['elf'])
      expect(game.seats[0].lifeTotal).toBe(20 + base('Llanowar Elves'))
      // Attacking: only a non-Elf in the graveyard, so there is no target and nothing is returned.
      const none = table(cards)
      none.put(1, 'Mirkwood Elk', 'elk')
      none.put(1, 'Hill Giant', 'giant-gy', 'graveyardCards')
      attack(none, 'elk')
      drain(none)
      expect(none.seats[0].handCards.length).toBe(0)
      expect(none.seats[0].lifeTotal).toBe(20)
      const again = table(cards)
      again.put(1, 'Mirkwood Elk', 'elk')
      again.put(1, 'Llanowar Elves', 'elf', 'graveyardCards')
      attack(again, 'elk')
      drain(again, ['elf'])
      expect(again.ids(again.seats[0].handCards)).toEqual(['elf'])
      expect(again.seats[0].lifeTotal).toBe(21)
    })

    it('Nogi becomes a 5/5 flying Dragon when attacking with three or more Dragons, and makes Dragon spells cheaper', () => {
      const game = table(cards)
      const nogi = game.put(1, 'Nogi, Draco-Zealot', 'nogi')
      for (const id of ['d1', 'd2', 'd3']) game.put(1, 'Shivan Dragon', id)
      attack(game, 'nogi')
      drain(game)
      expect(game.view(nogi).power).toBe(5)
      expect(game.view(nogi).toughness).toBe(5)
      expect(game.view(nogi).keywords).toContain('Flying')
      expect(game.view(nogi).typeLine).toContain('Dragon')
      expect(game.view(nogi).typeLine).not.toContain('Kobold')
      const few = table(cards)
      const plain = few.put(1, 'Nogi, Draco-Zealot', 'nogi')
      few.put(1, 'Shivan Dragon', 'd1')
      few.put(1, 'Shivan Dragon', 'd2')
      attack(few, 'nogi')
      expect(few.state.stack.length).toBe(0)
      expect(few.view(plain).power).toBe(base('Nogi, Draco-Zealot'))
      // Shivan Dragon costs {4}{R}{R}; with Nogi it costs {3}{R}{R}.
      const cheap = table(cards)
      cheap.put(1, 'Nogi, Draco-Zealot', 'nogi')
      cheap.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 3 }
      expect(cheap.cast(1, 'Shivan Dragon', 'dragon').ok).toBe(true)
      const full = table(cards)
      full.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 3 }
      expect(full.cast(1, 'Shivan Dragon', 'dragon').ok).toBe(false)
    })
  })

  describe('C41B cast triggers, graveyard shuffles and defender triggers', () => {
    it('Kozilek draws four cards when cast and its owner shuffles their graveyard into their library when it is put into a graveyard', () => {
      const game = table(cards)
      game.seats[0].mainDeck = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...structuredClone(cards.get('Island')), id: `lib-${id}`, ownerSeatId: 1 }))
      game.put(1, 'Island', 'old-grave', 'graveyardCards')
      const cast = game.cast(1, 'Kozilek, Butcher of Truth', 'kozilek')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(4)
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('kozilek')
      // The opponent makes you sacrifice it: Kozilek and the rest of the graveyard are shuffled into the library.
      const edict = game.cast(2, 'Diabolic Edict', 'edict', { targetSeatId: 1 })
      expect(edict.ok, edict.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual([])
      expect(game.ids(game.seats[0].battlefieldCards)).not.toContain('kozilek')
      expect(game.ids(game.seats[0].mainDeck)).toEqual(expect.arrayContaining(['kozilek', 'old-grave']))
      // Five library cards, four drawn, then Kozilek and the old graveyard card are shuffled in.
      expect(game.seats[0].mainDeck.length).toBe(1 + 2)
      // The opponent's graveyard (its Edict) is left alone.
      expect(game.ids(game.seats[1].graveyardCards)).toContain('edict')
    })

    it('Ulamog destroys a target permanent when cast and has the same graveyard shuffle', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'old-grave', 'graveyardCards')
      const cast = game.cast(1, 'Ulamog, the Infinite Gyre', 'ulamog')
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['bears'])
      expect(game.ids(game.seats[1].graveyardCards)).toContain('bears')
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('ulamog')
      expect(game.view(game.onBattlefield(1, 'ulamog')).keywords).toContain('Indestructible')
      // Ulamog's trigger does not reach its controller's own permanents unless chosen: choose nothing else.
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['old-grave'])
    })

    it('Sabotage Strategist gives creatures attacking its controller -1/-0, and exhaust adds three counters once', () => {
      const game = table(cards)
      game.put(2, 'Sabotage Strategist', 'strategist')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const mine = game.put(2, 'Grizzly Bears', 'mine')
      attack(game, 'bears')
      drain(game)
      expect(game.view(bears).power).toBe(base('Grizzly Bears') - 1)
      expect(game.view(mine).power).toBe(base('Grizzly Bears'))
      const exhaust = table(cards)
      const own = exhaust.put(1, 'Sabotage Strategist', 'strategist')
      const done: any = exhaust.activate('strategist')
      expect(done.ok, done.error).toBe(true)
      drain(exhaust)
      expect(exhaust.view(own).power).toBe(base('Sabotage Strategist') + 3)
      exhaust.seats[0].manaCounters = fullPool()
      expect(exhaust.activate('strategist').ok).toBe(false)
    })
  })
})
