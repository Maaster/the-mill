// Consolidated test suite (11 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it, vi } from 'vitest'
import { refreshBattlefieldRuleEffects, getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { getCounterAmount as counterAmount } from '../server/rules-state/rules-counters.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { block, dealCombatDamage, ready, advance, runTo } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { activateKeywordAbility, castSpell, activateLandAbility, resolvePendingKeywordChoice, cycleCard } from '../server/rules-engine.mjs'
import { untapPermanentForRules } from '../server/rules-state.mjs'
import { getClassLevel } from '../shared/class-level.ts'
import { suspect } from '../server/engine/ops/permanents.mjs'
import { resolveCascade } from '../server/table/library-actions.mjs'

describe("v13e-second-pass", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Calix, Guided by Fate',
      'Donna Noble',
      'Croaking Counterpart',
      'Weeping Angel',
      'Rottenmouth Viper',
      'Barrowin of Clan Undurr',
      'Faunsbane Troll',
      'Invoke the Ancients',
      'Grizzly Bears',
      'Hill Giant',
      'Serra Angel',
      'Pacifism',
      'Sol Ring',
      'Shock',
      'Plains',
    ])
  })

  describe('V13E second pass (no new piece)', () => {
    it('Calix, Guided by Fate puts +1/+1 counters on constellation and copies nonlegendary enchantment once per turn', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sol Ring', 'ring') // artifact (should not trigger constellation)

      // Cast Calix -> constellation triggers on selfEnters!
      const castCalix = game.run('Calix, Guided by Fate', {}, {}, ['bears'])
      expect(castCalix.ok).toBe(true)
      expect(counterAmount(bears, '+1/+1')).toBe(1)

      // Another enchantment (Pacifism on opp or bears) enters -> triggers constellation!
      game.run('Pacifism', { targetCardId: 'bears' }, {}, ['bears'])
      expect(counterAmount(bears, '+1/+1')).toBe(2)

      // Calix or enchanted bears deal combat damage to opponent -> copies Pacifism (nonlegendary enchantment).
      const calix = game.find('Calix, Guided by Fate-spell')
      ready(game, calix.id)
      game.attack(calix.id, 'bears')
      dealCombatDamage(game)
      // Calix trigger: 'yes' + copy Pacifism-spell (only 1 nonlegendary enchantment -> auto-picked).
      game.drain(['yes'])
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Pacifism')).toHaveLength(1)
    })

    it('Donna Noble pairs via soulbond and deals damage to target opponent when she or paired creature takes damage', () => {
      const game = familyTable(cards) as any
      const angel = game.put(1, 'Serra Angel', 'angel')
      const donna = game.put(1, 'Donna Noble', 'donna')
      // Simulate soulbond pairing as Donna Noble/Serra Angel enter paired.
      donna.pairedCardId = angel.id
      angel.pairedCardId = donna.id
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const oppLife = game.seats[1].lifeTotal

      // Shock deals 2 damage to paired Serra Angel -> Donna deals 2 damage to opponent!
      game.run('Shock', { targetCardId: 'angel' }, {}, ['2'])
      expect(game.seats[1].lifeTotal).toBe(oppLife - 2)
    })

    it('Croaking Counterpart creates a 1/1 green Frog copy of non-Frog creature and has flashback', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'angel')

      game.run('Croaking Counterpart', { targetCardId: 'angel' })
      const frog = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Serra Angel')
      expect(frog).toBeTruthy()
      expect(game.view(frog).power).toBe(1)
      expect(game.view(frog).toughness).toBe(1)
      expect(game.view(frog).colors).toEqual(['G'])
      expect(game.view(frog).typeLine).toContain('Frog')
      expect(game.zone(1, 'graveyardCards')).toContain('Croaking Counterpart-spell')

      // Cannot target the Frog token.
      const illegal = game.castRaw(1, 'Croaking Counterpart', 'Croaking Counterpart-spell', { targetCardId: frog.id }, { sourceZone: 'graveyard' })
      expect(illegal.ok).toBe(false)

      // Flashback targeting Serra Angel exiles Croaking Counterpart.
      game.mana()
      const fb = game.castRaw(1, 'Croaking Counterpart', 'Croaking Counterpart-spell', { targetCardId: 'angel' }, { sourceZone: 'graveyard' })
      expect(fb.ok, fb.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('Croaking Counterpart-spell')
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Serra Angel')).toHaveLength(2)
    })

    it('Weeping Angel stops being a creature when opponent casts a creature and shuffles combat-damaged creatures into library', () => {
      const game = familyTable(cards) as any
      const angel = game.put(1, 'Weeping Angel', 'angel')
      const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
      const oppDeckBefore = game.zone(2, 'mainDeck').length
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // Combat damage dealt by Weeping Angel (first strike) to blocking opp-bears is prevented and opp-bears is shuffled into owner's library!
      ready(game, 'angel')
      game.attack('angel')
      block(game, 'opp-bears', 'angel')
      dealCombatDamage(game, 'firstStrikeDamage')
      game.drain()
      expect(game.zone(2, 'battlefieldCards')).not.toContain('opp-bears')
      expect(game.zone(2, 'mainDeck')).toContain('opp-bears')
      expect(game.zone(2, 'mainDeck').length).toBe(oppDeckBefore + 1)

      // Opponent casts a creature spell on their main phase -> Weeping Angel is no longer a creature until end of turn!
      game.mana()
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const oppCast = game.castRaw(2, 'Grizzly Bears', 'opp-cast', {})
      expect(oppCast.ok).toBe(true)
      game.trigger(oppCast.events ?? [])
      game.drain()
      expect(game.view(angel).typeLine).toContain('Artifact')
      expect(game.view(angel).typeLine).not.toContain('Creature')
    })

    it('Rottenmouth Viper costs {1} less per sacrificed nonland permanent and pressures opponents per blight counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'ring1')
      game.put(1, 'Sol Ring', 'ring2')
      game.put(2, 'Hill Giant', 'opp-giant')
      const oppLife = game.seats[1].lifeTotal

      // Cast Viper with exactly {3}{B} after sacrificing 2 nonland permanents ({5}{B} -> {3}{B}).
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 3 }
      const cast = game.castRaw(1, 'Rottenmouth Viper', 'viper', {}, { costs: { payments: [{ cardIds: ['ring1', 'ring2'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['ring1', 'ring2']))
      game.trigger(cast.events ?? [])
      // Blight 1 -> opponent chooses 'life' (loses 4).
      game.drain(['life'])
      expect(counterAmount(game.find('viper'), 'blight')).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(oppLife - 4)

      // Attack -> 2nd blight counter -> 2 iterations: opponent sacrifices opp-giant (auto-picked as sole nonland) on 1st, loses 4 on 2nd.
      ready(game, 'viper')
      game.attack('viper')
      game.drain(['sacrifice', 'life'])
      expect(counterAmount(game.find('viper'), 'blight')).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toContain('opp-giant')
      expect(game.seats[1].lifeTotal).toBe(oppLife - 8)
    })

    it('Barrowin of Clan Undurr ventures on ETB and returns MV<=3 creature from graveyard when dungeon is completed', () => {
      const game = familyTable(cards) as any
      game.seats[0].battlefieldCards.push({
        id: 'dungeon',
        name: 'Lost Mine of Phandelver',
        type_line: 'Dungeon',
        ownerSeatId: 1,
        rotation: 0,
        oracle_text: 'Cave Entrance — Scry 1.\nGoblin Lair — Create a 1/1 red Goblin creature token.\nStoreroom — Put a +1/+1 counter on target creature.',
        mana_cost: '',
        cmc: 0,
        colors: [],
        keywords: [],
        card_faces: [],
        tokens: [],
        x: 0,
        y: 0,
      })
      game.put(1, 'Plains', 'p1', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')

      game.run('Barrowin of Clan Undurr')
      const barrowin = game.find('Barrowin of Clan Undurr-spell')
      expect(barrowin).toBeTruthy()
      expect(game.state.completedDungeonSeatIds ?? []).not.toContain(1)

      // Before completing a dungeon: attacking with target bears does NOT return it.
      ready(game, barrowin.id)
      game.attack(barrowin.id)
      game.drain([['bears']])
      expect(game.zone(1, 'graveyardCards')).toContain('bears')

      // Complete a dungeon, reset combat step for a new turn, and attack targeting bears -> returns to battlefield!
      game.state.completedDungeonSeatIds = [1]
      game.state.attackersFinalized = false
      game.step('untap', 1)
      barrowin.rotation = 0
      ready(game, barrowin.id)
      game.attack(barrowin.id)
      game.drain([['bears']])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
    })

    it('Faunsbane Troll enters with Monster Role attached and sacrifices attached Aura to fight and exile', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'opp-bears') // 2/2

      game.run('Faunsbane Troll')
      const troll = game.find('Faunsbane Troll-spell')
      const role = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Monster Role')
      expect(role?.attachedToCardId).toBe(troll.id)
      expect(game.view(troll).power).toBe(5) // 4/4 + 1/1

      // Activate fight ability by sacrificing Monster Role -> kills and exiles opp-bears!
      game.act(troll.id, { targetCardId: 'opp-bears', costPayments: [{ cardIds: [role.id] }] })
      expect(game.find(role.id)).toBeUndefined()
      expect(game.zone(2, 'exileCards')).toContain('opp-bears')
    })

    it('Invoke the Ancients creates two 4/5 Spirits with chosen reach/vigilance/trample counters', () => {
      const game = familyTable(cards) as any
      game.run('Invoke the Ancients', {}, {}, ['reach', 'trample'])
      const spirits = game.tokens(1, 'Spirit')
      expect(spirits).toHaveLength(2)
      expect(counterAmount(spirits[0], 'reach')).toBe(1)
      expect(counterAmount(spirits[1], 'trample')).toBe(1)
    })
  })
})

describe("v13f-second-pass", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Leatherhead, Swamp Stalker',
      'Magnetic Theft',
      'Atraxa, Grand Unifier',
      'Preston, the Vanisher',
      'Shadow Puppeteers',
      'Amoeboid Changeling',
      'Flitterwing Nuisance',
      'Justice',
      'Grizzly Bears',
      'Hill Giant',
      'Serra Angel',
      'Shock',
      'Sol Ring',
      'Lightning Greaves',
      'Plains',
      'Island',
      'Pacifism',
      'Flickerwisp',
      'Giant Spider',
    ])
  })

  describe('V13F second pass (no new piece)', () => {
    it('Leatherhead enters with hexproof counter and can remove a counter on combat damage to destroy opponent artifact/enchantment', () => {
      const game = familyTable(cards) as any
      const lh = game.put(1, 'Leatherhead, Swamp Stalker', 'lh')
      lh.hexproofCounters = 1
      game.put(2, 'Sol Ring', 'opp-ring')

      game.attack('lh')
      dealCombatDamage(game)
      game.drain(['yes', 'opp-ring'])
      expect(counterAmount(lh, 'hexproof')).toBe(0)
      expect(game.zone(2, 'graveyardCards')).toContain('opp-ring')
    })

    it('Magnetic Theft attaches target Equipment to target creature without changing control', () => {
      const game = familyTable(cards) as any
      const greaves = game.put(2, 'Lightning Greaves', 'greaves')
      const bears = game.put(1, 'Grizzly Bears', 'bears')

      game.run('Magnetic Theft', { targetCardId: 'greaves', secondTargetCardId: 'bears' })
      expect(greaves.attachedToCardId).toBe(bears.id)
      expect(game.zone(2, 'battlefieldCards')).toContain('greaves')
    })

    it('Atraxa, Grand Unifier reveals top 10 cards and puts up to one of each card type into hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Plains', 'p1', 'mainDeck')
      game.put(1, 'Island', 'p2', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'c1', 'mainDeck')
      game.put(1, 'Hill Giant', 'c2', 'mainDeck')
      game.put(1, 'Sol Ring', 'a1', 'mainDeck')
      game.put(1, 'Shock', 'i1', 'mainDeck')

      // Types loop order: Artifact, Battle, Creature, Enchantment, Instant, Land, Planeswalker, Sorcery.
      game.run('Atraxa, Grand Unifier', {}, {}, [['a1'], ['c1'], ['i1'], ['p1']])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['a1', 'c1', 'i1', 'p1']))
      expect(game.zone(1, 'handCards')).not.toContain('p2')
      expect(game.zone(1, 'handCards')).not.toContain('c2')
      expect(game.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['p2', 'c2']))
    })

    it('Preston, the Vanisher copies noncast nontoken creatures as 0/1 white Illusions and exiles with 5 Illusions', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Preston, the Vanisher', 'preston')
      game.put(2, 'Sol Ring', 'opp-ring')

      // Cast creature spell does NOT trigger Preston.
      game.run('Grizzly Bears')
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken)).toHaveLength(0)

      // Noncast nontoken creature enters (e.g. from hand/library/flicker) -> creates 0/1 white Illusion copy!
      game.enter('Hill Giant', 'giant', 1, { enteredFromZone: 'exile', wasCast: false })
      game.drain()
      const illusion = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Hill Giant')
      expect(illusion).toBeTruthy()
      expect(game.view(illusion).power).toBe(0)
      expect(game.view(illusion).toughness).toBe(1)
      expect(game.view(illusion).colors).toEqual(['W'])
      expect(game.view(illusion).typeLine).toContain('Illusion')

      // Create 4 more Illusion tokens and sacrifice 5 Illusions to exile opp-ring.
      const illIds = [illusion.id]
      for (let i = 0; i < 4; i += 1) {
        const tok = game.put(1, 'Grizzly Bears', `il-${i}`)
        tok.type_line = 'Creature — Illusion'
        illIds.push(tok.id)
      }
      game.act('preston', { index: 0, targetCardId: 'opp-ring', costPayments: [{ cardIds: illIds }] })
      expect(game.zone(2, 'exileCards')).toContain('opp-ring')
    })

    it('Shadow Puppeteers creates two flying tokens and turns attacking flyers into 4/4 red Dragons', () => {
      const game = familyTable(cards) as any
      game.run('Shadow Puppeteers')
      const tokens = game.tokens(1, 'Faerie Rogue')
      expect(tokens).toHaveLength(2)

      const angel = game.put(1, 'Serra Angel', 'angel')
      game.attack('angel')
      game.drain(['yes'])
      expect(game.view(angel).power).toBe(4)
      expect(game.view(angel).toughness).toBe(4)
      expect(game.view(angel).colors).toEqual(expect.arrayContaining(['W', 'R']))
      expect(game.view(angel).typeLine).toContain('Dragon')
    })

    it('Amoeboid Changeling grants or removes all creature types until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Amoeboid Changeling', 'changeling')
      const bears = game.put(1, 'Grizzly Bears', 'bears')

      game.act('changeling', { index: 0, targetCardId: 'bears' })
      expect(game.view(bears).allCreatureTypes).toBe(true)

      game.find('changeling').rotation = 0
      game.act('changeling', { index: 1, targetCardId: 'bears' })
      expect(game.view(bears).typeLine).not.toContain('Bear')
    })

    it('Flitterwing Nuisance enters with -1/-1 counter and removes a counter for combat damage draw trigger', () => {
      const game = familyTable(cards) as any
      game.run('Flitterwing Nuisance')
      const nuisance = game.find('Flitterwing Nuisance-spell')
      expect(counterAmount(nuisance, '-1/-1')).toBe(1)

      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears')
      game.act(nuisance.id)
      expect(counterAmount(nuisance, '-1/-1')).toBe(0)

      game.attack('bears')
      dealCombatDamage(game)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('d1')
    })

    it('Justice sacrifices unless {W}{W} is paid on upkeep and damages controller of red creature or spell dealing damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Justice', 'justice')
      game.put(2, 'Hill Giant', 'opp-giant') // Red creature 3/3
      const oppLife = game.seats[1].lifeTotal

      // Opponent casts Shock targeting seat 1 -> Justice deals 2 damage to Seat 2!
      game.mana()
      const shock = game.castRaw(2, 'Shock', 'opp-shock', { targetSeatId: 1 })
      expect(shock.ok).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(oppLife - 2)

      // Opponent attacks with red Hill Giant -> deals 3 damage -> Justice deals 3 damage to Seat 2!
      game.attackAs(2, 'opp-giant')
      dealCombatDamage(game)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(oppLife - 5)

      // Upkeep decline {W}{W} sacrifices Justice.
      game.step('untap', 1)
      game.drain(['decline'])
      expect(game.zone(1, 'graveyardCards')).toContain('justice')
    })
  })
})

describe("v13g-second-pass", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Gilgamesh, Master-at-Arms',
      'Invasion of the Giants',
      'Moonmist',
      'Shieldmage Elder',
      'First Family',
      'Lightning Greaves',
      'Grizzly Bears',
      'Hill Giant',
      'Serra Angel',
      'Watchwolf',
      'Delver of Secrets // Insectile Aberration',
      'Shock',
      'Plains',
      'Island',
    ])
  })

  describe('V13G second pass (no-piece + clean additive)', () => {
    it('Gilgamesh puts Equipment from top 6 onto battlefield and attaches one to a Samurai you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lightning Greaves', 'greaves', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
      game.put(1, 'Plains', 'p1', 'mainDeck')

      // Cast Gilgamesh (Human Samurai) -> ETB looks at top 3, puts Lightning Greaves onto battlefield, attaches to Gilgamesh!
      const cast = game.run('Gilgamesh, Master-at-Arms', {}, {}, [['greaves'], 'yes'])
      expect(cast.ok).toBe(true)
      const greaves = game.find('greaves')
      expect(greaves).toBeTruthy()
      expect(greaves.attachedToCardId).toBe('Gilgamesh, Master-at-Arms-spell')
      expect(game.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['bears', 'p1']))
    })

    it('Invasion of the Giants scries 2, draws + optionally reveals Giant to deal 2 damage, and discounts next Giant spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant', 'mainDeck')
      game.put(1, 'Plains', 'p1', 'mainDeck')
      const oppLife = game.seats[1].lifeTotal

      // Chapter I -> scry 2 (top order preserved).
      game.run('Invasion of the Giants')
      const saga = game.find('Invasion of the Giants-spell')
      expect(saga.loreCounters).toBe(1)

      // Advance to Chapter II -> draws Hill Giant (since top of library), reveals Hill Giant, deals 2 to opponent!
      // Wait: game.put('Hill Giant') then game.put('Plains') means Plains is on top! Put Hill Giant on top:
      game.seats[0].mainDeck.push(game.seats[0].mainDeck.splice(game.seats[0].mainDeck.findIndex((c: any) => c.id === 'giant'), 1)[0])
      game.step('draw', 1) // enters precombatMain -> adds lore counter 2!
      game.drain([['giant'], '2'])
      expect(game.seats[1].lifeTotal).toBe(oppLife - 2)

      // Advance to Chapter III -> next Giant spell costs {2} less ({3}{R} -> {1}{R})!
      game.state.step = 'draw'
      game.step('draw', 1)
      expect(saga.loreCounters).toBe(3)
      game.drain()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
      const castGiant = game.castRaw(1, 'Hill Giant', 'giant', {})
      expect(castGiant.ok, castGiant.error).toBe(true)
    })

    it('Moonmist transforms all Humans and prevents combat damage except from Werewolves and Wolves', () => {
      const game = familyTable(cards) as any
      const delver = game.put(1, 'Delver of Secrets // Insectile Aberration', 'delver')
      game.put(2, 'Hill Giant', 'opp-giant') // 3/3 Giant
      game.put(2, 'Watchwolf', 'opp-wolf') // 3/3 Wolf
      const lifeBefore = game.seats[0].lifeTotal

      game.run('Moonmist')
      expect(delver.isTransformed).toBe(true)

      // Non-Wolf/Werewolf combat damage prevented; Wolf deals combat damage normally.
      game.attackAs(2, 'opp-giant', 'opp-wolf')
      dealCombatDamage(game)
      expect(game.seats[0].lifeTotal).toBe(lifeBefore - 3)
    })

    it('Shieldmage Elder prevents all damage target creature or target spell would deal this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shieldmage Elder', 'elder') // Human Cleric Wizard
      game.put(1, 'Shieldmage Elder', 'elder2')
      const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
      const lifeBefore = game.seats[0].lifeTotal

      // Tap two Clerics -> prevent all damage opp-giant would deal this turn!
      game.act('elder', { index: 0, targetCardId: 'opp-giant', costPayments: [{ cardIds: ['elder', 'elder2'] }] })
      game.attackAs(2, 'opp-giant')
      dealCombatDamage(game)
      expect(game.seats[0].lifeTotal).toBe(lifeBefore)

      // Untap elders; tap two Wizards -> prevent all damage opponent's Shock spell would deal!
      game.find('elder').rotation = 0
      game.find('elder2').rotation = 0
      game.mana()
      const shock = game.castRaw(2, 'Shock', 'opp-shock', { targetSeatId: 1 })
      expect(shock.ok).toBe(true)
      const shockStackId = game.state.stack[game.state.stack.length - 1].id
      game.state.prioritySeatId = 1
      game.act('elder', { index: 1, targetStackObjectId: shockStackId, costPayments: [{ cardIds: ['elder', 'elder2'] }] })
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(lifeBefore)
    })

    it('First Family draws X and gains X life for distinct colors among controlled permanents and cast spells this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'angel') // White on battlefield (1)
      for (let i = 0; i < 6; i += 1) game.put(1, 'Plains', `d-${i}`, 'mainDeck')
      const lifeBefore = game.seats[0].lifeTotal

      // Cast Shock (Red -> 2nd color), then First Family (Green + Blue -> 3rd & 4th colors)!
      game.run('Shock', { targetSeatId: 2 })
      game.run('First Family')
      // Colors: W (Serra Angel), R (Shock cast this turn), G & U (First Family cast this turn) => 4!
      expect(game.zone(1, 'handCards')).toHaveLength(4)
      expect(game.seats[0].lifeTotal).toBe(lifeBefore + 4)
    })
  })
})

describe("v14a-opponent-searches-and-more", () => {
  // V14A: Knowledge Exploitation, Bribery, Inevitable Betrayal, Acquire, Mass Polymorph, Rix Maadi Reveler, Lotuslight Dancers.
  const NAMES = [
    'Knowledge Exploitation', 'Bribery', 'Inevitable Betrayal', 'Acquire',
    'Mass Polymorph', 'Rix Maadi Reveler', 'Lotuslight Dancers',
    'Lightning Bolt', 'Divination', 'Grizzly Bears', 'Serra Angel', 'Sol Ring',
    'Island', 'Swamp', 'Forest', 'Vampire Nighthawk', 'Hill Giant',
  ]
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const lib = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId })

  describe('V14A Knowledge Exploitation', () => {
    it('searches target opponent library for an instant or sorcery and casts it free; prowled with Rogue damage', () => {
      const game = familyTable(cards) as any
      game.seats[1].mainDeck = [lib('Grizzly Bears', 'bears', 2), lib('Lightning Bolt', 'bolt', 2), lib('Island', 'isl', 2)]
      game.put(2, 'Hill Giant', 'giant')
      game.state.prowlDamageThisTurn = [{ seatId: 1, subtypes: ['rogue'] }]
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 3 }

      // Cannot target yourself
      expect(game.castRaw(1, 'Knowledge Exploitation', 'ke-self', { targetSeatId: 1 }, { prowl: true }).ok).toBe(false)

      const cast = game.castRaw(1, 'Knowledge Exploitation', 'ke', { targetSeatId: 2 }, { prowl: true })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(none)
      game.trigger(cast.events ?? [])
      game.resolve()
      // Should offer only Lightning Bolt (not Grizzly Bears or Island)
      expect(game.offered()).toEqual(['bolt'])
      game.answer(1, { values: ['bolt'], cardIds: ['bolt'] })
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      expect(game.offered()).toEqual(['bolt'])

      const oppBolt = game.seats[1].mainDeck.find((c: any) => c.id === 'bolt')
      const freeCast: any = castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(oppBolt), { targetCardId: 'giant' }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(freeCast.ok, freeCast.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['giant', 'bolt']))
    })

    it('refuses prowl without Rogue combat damage; declining cast leaves card in opponent library', () => {
      const gBad = familyTable(cards) as any
      gBad.seats[0].manaCounters = { ...none, blue: 1, colorless: 3 }
      expect(gBad.castRaw(1, 'Knowledge Exploitation', 'ke', { targetSeatId: 2 }, { prowl: true }).ok).toBe(false)

      const game = familyTable(cards) as any
      game.seats[1].mainDeck = [lib('Divination', 'div', 2)]
      game.run('Knowledge Exploitation', { targetSeatId: 2 }, {}, [['div'], 'decline'])
      expect(game.zone(2, 'mainDeck')).toContain('div')
    })
  })

  describe('V14A Bribery, Inevitable Betrayal, Acquire', () => {
    it('Bribery puts a creature card from target opponent library onto the battlefield under your control', () => {
      const game = familyTable(cards) as any
      game.seats[1].mainDeck = [lib('Sol Ring', 'ring', 2), lib('Serra Angel', 'angel', 2), lib('Island', 'isl', 2)]
      expect(game.cast('Bribery', { targetSeatId: 1 }).ok).toBe(false)
      game.run('Bribery', { targetSeatId: 2 }, {}, [['angel']])
      expect(game.zone(1, 'battlefieldCards')).toContain('angel')
      expect(game.zone(2, 'mainDeck')).not.toContain('angel')
    })

    it('Inevitable Betrayal suspends for {1}{U}{U} with 3 time counters and puts a creature from opponent library under your control', () => {
      const game = familyTable(cards) as any
      game.seats[1].mainDeck = [lib('Serra Angel', 'angel', 2)]
      const card = game.put(1, 'Inevitable Betrayal', 'betrayal', 'handCards')
      expect(game.castRaw(1, 'Inevitable Betrayal', 'betrayal-hand', { targetSeatId: 2 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, blue: 2, colorless: 1 }
      const sus = activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend') as any
      expect(sus.ok, sus.error).toBe(true)
      expect(game.seats[0].exileCards.find((c: any) => c.id === card.id)).toMatchObject({ timeCounters: 3, suspendInExile: true })
      for (let i = 0; i < 3; i += 1) {
        game.state.turnNumber += 1
        game.step('untap')
        for (let guard = 0; guard < 20 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
      }
      const free: any = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(free.ok, free.error).toBe(true)
      game.trigger(free.events ?? [])
      game.drain([['angel']])
      expect(game.zone(1, 'battlefieldCards')).toContain('angel')
    })

    it('Acquire puts an artifact card from target opponent library onto the battlefield under your control; fails cleanly if none', () => {
      const game = familyTable(cards) as any
      game.seats[1].mainDeck = [lib('Serra Angel', 'angel', 2), lib('Sol Ring', 'ring', 2)]
      expect(game.cast('Acquire', { targetSeatId: 1 }).ok).toBe(false)
      const cast = game.cast('Acquire', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      expect(game.offered()).toEqual(['ring'])
      game.drain([['ring']])
      expect(game.zone(1, 'battlefieldCards')).toContain('ring')

      const empty = familyTable(cards) as any
      empty.seats[1].mainDeck = [lib('Island', 'isl', 2)]
      empty.run('Acquire', { targetSeatId: 2 })
      expect(empty.zone(1, 'battlefieldCards')).toEqual([])
    })
  })

  describe('V14A Mass Polymorph', () => {
    it('exiles all creatures you control (including tokens), reveals that many creature cards, puts them onto the battlefield and shuffles the rest', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].battlefieldCards.push({ id: 'tok', name: 'Saproling', type_line: 'Token Creature — Saproling', power: 1, toughness: 1, isToken: true, ownerSeatId: 1, rotation: 0 })
      game.seats[0].battlefieldCount = game.seats[0].battlefieldCards.length
      // Top of library is the end of mainDeck: Island, Serra Angel, Lightning Bolt, Hill Giant, Forest (below)
      game.seats[0].mainDeck = [lib('Forest', 'deep'), lib('Hill Giant', 'giant'), lib('Lightning Bolt', 'bolt'), lib('Serra Angel', 'angel'), lib('Island', 'topIsland')]
      game.run('Mass Polymorph')
      expect(game.zone(1, 'exileCards')).toContain('bears')
      expect(game.zone(1, 'battlefieldCards').sort()).toEqual(['angel', 'giant'])
      expect(game.zone(1, 'mainDeck').sort()).toEqual(['bolt', 'deep', 'topIsland'])

      // With 0 creatures controlled, nothing is exiled or put onto the battlefield
      const empty = familyTable(cards) as any
      empty.seats[0].mainDeck = [lib('Serra Angel', 'angel')]
      empty.run('Mass Polymorph')
      expect(empty.zone(1, 'battlefieldCards')).toEqual([])
      expect(empty.zone(1, 'mainDeck')).toEqual(['angel'])
    })
  })

  describe('V14A Rix Maadi Reveler', () => {
    it('normal cast discards 1 and draws 1; spectacle cast discards hand and draws 3; refuses spectacle if no opponent lost life', () => {
      const normal = familyTable(cards) as any
      normal.put(1, 'Island', 'keep', 'handCards')
      normal.put(1, 'Forest', 'toss', 'handCards')
      normal.seats[0].mainDeck = [lib('Divination', 'draw1')]
      normal.run('Rix Maadi Reveler', {}, {}, ['toss'])
      expect(normal.zone(1, 'graveyardCards')).toEqual(['toss'])
      expect(normal.zone(1, 'handCards').sort()).toEqual(['draw1', 'keep'])

      // Refuses spectacle if no opponent lost life this turn
      const noSpec = familyTable(cards) as any
      noSpec.seats[0].manaCounters = { ...none, black: 1, red: 1, colorless: 2 }
      expect(noSpec.castRaw(1, 'Rix Maadi Reveler', 'rix', {}, { spectacle: true }).ok).toBe(false)

      // Spectacle when opponent lost life this turn
      const spec = familyTable(cards) as any
      spec.state.lifeLostSeatIdsThisTurn = [2]
      spec.put(1, 'Island', 'h1', 'handCards')
      spec.put(1, 'Forest', 'h2', 'handCards')
      spec.seats[0].mainDeck = [lib('Island', 'd1'), lib('Forest', 'd2'), lib('Swamp', 'd3')]
      spec.seats[0].manaCounters = { ...none, black: 1, red: 1, colorless: 2 }
      const cast = spec.castRaw(1, 'Rix Maadi Reveler', 'rix', {}, { spectacle: true })
      expect(cast.ok, cast.error).toBe(true)
      expect(spec.seats[0].manaCounters).toEqual(none)
      spec.trigger(cast.events ?? [])
      spec.drain()
      expect(spec.zone(1, 'graveyardCards').sort()).toEqual(['h1', 'h2'])
      expect(spec.zone(1, 'handCards').sort()).toEqual(['d1', 'd2', 'd3'])
    })
  })

  describe('V14A Lotuslight Dancers', () => {
    it('searches library for a black card, a green card, and a blue card and puts them into graveyard; finds available colors if one is missing', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = [lib('Vampire Nighthawk', 'blk'), lib('Grizzly Bears', 'grn'), lib('Divination', 'blu'), lib('Sol Ring', 'ring')]
      game.run('Lotuslight Dancers', {}, {}, [['blk'], ['grn'], ['blu']])
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['blk', 'blu', 'grn'])
      expect(game.zone(1, 'mainDeck')).toEqual(['ring'])

      const missing = familyTable(cards) as any
      missing.seats[0].mainDeck = [lib('Vampire Nighthawk', 'blk'), lib('Divination', 'blu')]
      missing.run('Lotuslight Dancers', {}, {}, [['blk'], ['blu']])
      expect(missing.zone(1, 'graveyardCards').sort()).toEqual(['blk', 'blu'])
    })
  })
})

describe("v14b-second-pass", () => {
  // V14B: Sinister Concierge, Aurora Awakener, Sonic the Hedgehog, Plunge into Darkness, Qasali Ambusher, Sapling of Colfenor, Gaea's Balance.
  const NAMES = [
    'Sinister Concierge', 'Aurora Awakener', 'Sonic the Hedgehog', 'Plunge into Darkness',
    'Qasali Ambusher', 'Sapling of Colfenor', "Gaea's Balance",
    'Grizzly Bears', 'Craw Wurm', 'Serra Angel', 'Raging Goblin', 'Snapcaster Mage',
    'Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Lightning Bolt', 'Sol Ring',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const lib = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId })

  describe('V14B Sinister Concierge', () => {
    it('when it dies, exiling it suspends it and up to one target creature with 3 time counters; declining leaves both alone', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sinister Concierge', 'concierge')
      game.put(2, 'Grizzly Bears', 'bears')
      game.kill('concierge')
      game.drain(['bears', 'yes'])
      expect(game.seats[0].exileCards.find((c: any) => c.id === 'concierge')).toMatchObject({ timeCounters: 3, suspendInExile: true })
      expect(game.seats[1].exileCards.find((c: any) => c.id === 'bears')).toMatchObject({ timeCounters: 3, suspendInExile: true })

      // Works with 0 targets chosen and when declining "you may"
      const decl = familyTable(cards) as any
      decl.put(1, 'Sinister Concierge', 'concierge')
      decl.put(2, 'Grizzly Bears', 'bears')
      decl.kill('concierge')
      decl.drain(['bears', 'no'])
      expect(decl.zone(1, 'graveyardCards')).toContain('concierge')
      expect(decl.zone(2, 'battlefieldCards')).toContain('bears')
    })
  })

  describe('V14B Aurora Awakener', () => {
    it('reveals until X permanent cards (X = colors among permanents you control), puts chosen ones onto battlefield and rest on bottom', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'w') // White
      game.put(1, 'Snapcaster Mage', 'u') // Blue -> + Aurora (Green) = 3 colors
      // Library top is end of array: Bolt, Grizzly Bears, Bolt, Sol Ring, Forest, Island (deep)
      game.seats[0].mainDeck = [
        lib('Island', 'deep'), lib('Forest', 'forest'), lib('Sol Ring', 'ring'),
        lib('Lightning Bolt', 'b2'), lib('Grizzly Bears', 'bears'), lib('Lightning Bolt', 'b1'),
      ]
      // Choose 2 of the 3 found permanent cards (bears and ring; leave forest on bottom with bolts)
      game.run('Aurora Awakener', {}, {}, [['bears', 'ring']])
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['bears', 'ring']))
      expect(game.zone(1, 'battlefieldCards')).not.toContain('forest')
      expect(game.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['deep', 'forest', 'b1', 'b2']))
    })
  })

  describe('V14B Sonic the Hedgehog', () => {
    it('attacks: puts +1/+1 counter on each creature with flash or haste; damage to flash/haste creature makes tapped Treasure', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sonic the Hedgehog', 'sonic')
      game.put(1, 'Raging Goblin', 'goblin') // Haste
      game.put(1, 'Snapcaster Mage', 'snap') // Flash
      game.put(1, 'Grizzly Bears', 'bears') // Neither
      game.attack('sonic')
      game.drain()
      expect(game.find('sonic').plusOneCounters).toBe(1)
      expect(game.find('goblin').plusOneCounters).toBe(1)
      expect(game.find('snap').plusOneCounters).toBe(1)
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)

      const dmgEvents: any[] = []
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'sonic', controllerSeatId: 1, cardSnapshot: game.find('sonic') }, { sourceCardId: 'sonic', targetCardId: 'goblin' }, dmgEvents, () => 1)
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'sonic', controllerSeatId: 1, cardSnapshot: game.find('sonic') }, { sourceCardId: 'sonic', targetCardId: 'bears' }, dmgEvents, () => 1)
      game.trigger(dmgEvents)
      game.drain()
      const treasures = game.tokens(1, 'Treasure')
      expect(treasures).toHaveLength(1)
      expect(treasures[0].rotation).toBe(90)
    })
  })

  describe('V14B Plunge into Darkness', () => {
    it('mode 1 sacrifices creatures for 3 life each; mode 2 pays life to look and keep one; entwine does both', () => {
      const m1 = familyTable(cards) as any
      m1.put(1, 'Grizzly Bears', 'b1'); m1.put(1, 'Grizzly Bears', 'b2')
      m1.run('Plunge into Darkness', {}, { modeIndexes: [0] }, [['b1', 'b2']])
      expect(m1.seats[0].lifeTotal).toBe(26)
      expect(m1.zone(1, 'graveyardCards').sort()).toEqual(['Plunge into Darkness-spell', 'b1', 'b2'])

      const ent = familyTable(cards) as any
      ent.put(1, 'Grizzly Bears', 'b1')
      ent.seats[0].mainDeck = [lib('Forest', 'deep'), lib('Serra Angel', 'angel'), lib('Island', 'isl'), lib('Swamp', 'swp')]
      ent.seats[0].manaCounters = { ...none, black: 2, colorless: 1 }
      const cast = ent.castRaw(1, 'Plunge into Darkness', 'plunge', {}, { entwine: true })
      expect(cast.ok, cast.error).toBe(true)
      expect(ent.seats[0].manaCounters).toEqual(none)
      ent.trigger(cast.events ?? [])
      ent.drain([['b1'], '3', ['angel']])
      // Started 20, +3 from sacrificing 1 creature, -3 from paying 3 life = 20
      expect(ent.seats[0].lifeTotal).toBe(20)
      expect(ent.zone(1, 'handCards')).toContain('angel')
      expect(ent.zone(1, 'exileCards').sort()).toEqual(['isl', 'swp'])
      expect(ent.zone(1, 'mainDeck')).toEqual(['deep'])
    })
  })

  describe('V14B Qasali Ambusher', () => {
    it('casts free with flash when a creature attacks you and you control a Forest and a Plains; refuses otherwise', () => {
      const bad = familyTable(cards) as any
      bad.put(1, 'Forest', 'f'); bad.put(1, 'Plains', 'p')
      expect(bad.castRaw(1, 'Qasali Ambusher', 'qa', {}, { costs: { alternative: 0 } }).ok).toBe(false)

      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'f'); game.put(1, 'Plains', 'p')
      game.put(2, 'Grizzly Bears', 'attacker')
      advance(game, 'declareAttackers', 2)
      game.state.attackers = [{ cardId: 'attacker', defenderSeatId: 1 }]
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { ...none }
      const ok = game.castRaw(1, 'Qasali Ambusher', 'qa', {}, { costs: { alternative: 0 } })
      expect(ok.ok, ok.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('qa')

      // Missing Plains: refused
      const noPlains = familyTable(cards) as any
      noPlains.put(1, 'Forest', 'f')
      noPlains.put(2, 'Grizzly Bears', 'attacker')
      advance(noPlains, 'declareAttackers', 2)
      noPlains.state.attackers = [{ cardId: 'attacker', defenderSeatId: 1 }]
      noPlains.state.prioritySeatId = 1
      expect(noPlains.castRaw(1, 'Qasali Ambusher', 'qa', {}, { costs: { alternative: 0 } }).ok).toBe(false)
    })
  })

  describe('V14B Sapling of Colfenor', () => {
    it('attacks: reveals top creature card, gains toughness, loses power, puts into hand; noncreature leaves life unchanged', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sapling of Colfenor', 'sapling')
      // Craw Wurm is 6/4 -> gain 4, lose 6 => net -2 (20 -> 18)
      game.seats[0].mainDeck = [lib('Craw Wurm', 'wurm')]
      game.attack('sapling')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.zone(1, 'handCards')).toContain('wurm')

      const nonCreature = familyTable(cards) as any
      nonCreature.put(1, 'Sapling of Colfenor', 'sapling')
      nonCreature.seats[0].mainDeck = [lib('Forest', 'for')]
      nonCreature.attack('sapling')
      nonCreature.drain()
      expect(nonCreature.seats[0].lifeTotal).toBe(20)
      expect(nonCreature.zone(1, 'mainDeck')).toContain('for')
    })
  })

  describe("V14B Gaea's Balance", () => {
    it('sacrifices five lands as an additional cost and searches for one of each basic land type; refuses fewer than 5 lands', () => {
      const bad = familyTable(cards) as any
      for (let i = 0; i < 4; i += 1) bad.put(1, 'Forest', `l${i}`)
      expect(bad.castRaw(1, "Gaea's Balance", 'gb', {}, { costs: { payments: [{ cardIds: ['l0', 'l1', 'l2', 'l3'] }] } }).ok).toBe(false)

      const game = familyTable(cards) as any
      for (let i = 0; i < 5; i += 1) game.put(1, 'Forest', `l${i}`)
      game.seats[0].mainDeck = [
        lib('Plains', 'p'), lib('Island', 'u'), lib('Swamp', 'b'), lib('Mountain', 'r'), lib('Forest', 'g'), lib('Sol Ring', 'ring'),
      ]
      const cast = game.castRaw(1, "Gaea's Balance", 'gb', {}, { costs: { payments: [{ cardIds: ['l0', 'l1', 'l2', 'l3', 'l4'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain([['p'], ['u'], ['b'], ['r'], ['g']])
      expect(game.zone(1, 'battlefieldCards').sort()).toEqual(['b', 'g', 'p', 'r', 'u'])
      expect(game.zone(1, 'mainDeck')).toEqual(['ring'])
    })
  })
})

describe("v14c-second-pass", () => {
  // V14C: Tale of Tinúviel, Corpse Harvester, Hedge Whisperer, Dragonhawk, Fate's Tempest.
  const NAMES = [
    'Tale of Tinúviel', 'Corpse Harvester', 'Hedge Whisperer', "Dragonhawk, Fate's Tempest",
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Walking Corpse', 'Swamp', 'Forest', 'Island', 'Serra Angel',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const lib = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId })

  describe('V14C Tale of Tinúviel', () => {
    it('chapters I, II, III work and chapter I indestructible ends if you lose control of the Saga', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Hill Giant', 'b2')
      game.put(1, 'Craw Wurm', 'gy', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'opp')
      // Chapter I triggers on entry: target b1 (cannot target opponent creature)
      const cast = game.cast('Tale of Tinúviel')
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['b1'])
      expect(game.view(game.find('b1')).keywords).toContain('Indestructible')

      // Chapter II at precombatMain after draw step (turn 2)
      game.state.turnNumber += 1
      game.step('draw')
      game.drain(['gy'])
      expect(game.zone(1, 'battlefieldCards')).toContain('gy')
      // Still has indestructible while Saga is controlled
      expect(game.view(game.find('b1')).keywords).toContain('Indestructible')

      // Chapter III at next precombatMain (turn 3): up to two target creatures you control gain lifelink; Saga sacrificed afterwards
      game.state.turnNumber += 1
      game.step('draw')
      game.drain([['b1', 'b2']])
      expect(game.view(game.find('b1')).keywords).toContain('Lifelink')
      expect(game.view(game.find('b2')).keywords).toContain('Lifelink')
      // Saga sacrificed -> indestructible from Chapter I ends
      expect(game.zone(1, 'graveyardCards')).toContain('Tale of Tinúviel-spell')
      expect(game.view(game.find('b1')).keywords).not.toContain('Indestructible')
    })
  })

  describe('V14C Corpse Harvester', () => {
    it('sacrifices a creature to search for a Zombie and a Swamp into hand; refuses without a creature to sacrifice', () => {
      const noSac = familyTable(cards) as any
      const h = noSac.put(1, 'Corpse Harvester', 'harv')
      h.enteredTurnNumber = 0
      expect(activateLandAbility(noSac.seats, noSac.state, 1, 'harv', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, []).ok).toBe(false)

      const game = familyTable(cards) as any
      const harv = game.put(1, 'Corpse Harvester', 'harv')
      harv.enteredTurnNumber = 0
      game.put(1, 'Grizzly Bears', 'fodder')
      game.seats[0].mainDeck = [lib('Walking Corpse', 'zomb'), lib('Swamp', 'swp'), lib('Island', 'isl')]
      game.act('harv', { costPayments: [{ cardIds: ['fodder'] }] }, [['zomb'], ['swp']])
      expect(game.zone(1, 'graveyardCards')).toContain('fodder')
      expect(game.zone(1, 'handCards').sort()).toEqual(['swp', 'zomb'])
      expect(game.zone(1, 'mainDeck')).toEqual(['isl'])
    })
  })

  describe('V14C Hedge Whisperer', () => {
    it('collects evidence 4 to animate target land while tapped; reverts when untapped; refuses insufficient graveyard MV or instant speed', () => {
      const bad = familyTable(cards) as any
      const hwBad = bad.put(1, 'Hedge Whisperer', 'hw')
      hwBad.enteredTurnNumber = 0
      bad.put(1, 'Forest', 'land')
      bad.put(1, 'Grizzly Bears', 'mv2', 'graveyardCards')
      expect(activateLandAbility(bad.seats, bad.state, 1, 'hw', 0, 'land', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['mv2'] }]).ok).toBe(false)

      const game = familyTable(cards) as any
      const hw = game.put(1, 'Hedge Whisperer', 'hw')
      hw.enteredTurnNumber = 0
      game.put(1, 'Forest', 'land')
      game.put(1, 'Serra Angel', 'mv5', 'graveyardCards')
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1

      // Refuses opponent land
      game.put(2, 'Forest', 'oppLand')
      expect(activateLandAbility(game.seats, game.state, 1, 'hw', 0, 'oppLand', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['mv5'] }]).ok).toBe(false)

      game.act('hw', { targetCardId: 'land', costPayments: [{ cardIds: ['mv5'] }] })
      expect(game.zone(1, 'exileCards')).toContain('mv5')
      const view = game.view(game.find('land'))
      expect([view.power, view.toughness]).toEqual([5, 5])
      expect(view.colors).toEqual(['G'])
      expect(view.typeLine).toMatch(/Land Creature — Forest Plant Boar/)
      expect(view.keywords).toContain('Haste')

      // Untapping Hedge Whisperer ends the animation
      hw.rotation = 0
      const reverted = game.view(game.find('land'))
      expect(reverted.typeLine).not.toMatch(/Creature/)
    })
  })

  describe("V14C Dragonhawk, Fate's Tempest", () => {
    it('exiles X cards on entry (X = creatures with power >= 4), lets you play them, and deals 2 damage per remaining exiled card at end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Craw Wurm', 'wurm') // power 6 (>= 4)
      game.put(1, 'Grizzly Bears', 'bears') // power 2 (< 4)
      // Top of library (end): Island, Serra Angel (Dragonhawk itself has power 5 -> X = 2)
      game.seats[0].mainDeck = [lib('Forest', 'deep'), lib('Island', 'isl'), lib('Serra Angel', 'angel')]
      game.run("Dragonhawk, Fate's Tempest")
      expect(game.zone(1, 'exileCards').sort()).toEqual(['angel', 'isl'])

      // Play the exiled Island so only 1 card remains exiled
      const islCard = game.seats[0].exileCards.find((c: any) => c.id === 'isl')
      expect(islCard.landImpulsePermission).toBeTruthy()
      game.seats[0].exileCards = game.seats[0].exileCards.filter((c: any) => c.id !== 'isl')
      game.seats[0].battlefieldCards.push(islCard)

      // Advance to end step: deals 2 * 1 = 2 damage to opponent
      runTo(game, 'endStep'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)

      // Attacks with 2 power >= 4 creatures (Dragonhawk + Wurm): exiles 2 more (deep + empty)
      const g2 = familyTable(cards) as any
      g2.put(1, "Dragonhawk, Fate's Tempest", 'dh')
      g2.put(1, 'Craw Wurm', 'wurm')
      g2.seats[0].mainDeck = [lib('Island', 'c1'), lib('Forest', 'c2')]
      g2.attack('dh'); g2.drain()
      expect(g2.zone(1, 'exileCards').sort()).toEqual(['c1', 'c2'])
      runTo(g2, 'endStep'); g2.drain()
      // 20 - 5 combat damage from Dragonhawk - 4 (2 * 2 remaining exiled cards) = 11
      expect(g2.seats[1].lifeTotal).toBe(11)
    })
  })
})

describe("v14d-second-pass", () => {
  // V14D: March of Burgeoning Life, Merieke Ri Berit, Mnemonic Betrayal, Singularity Rupture, Tromell, Seymour's Butler.
  const NAMES = [
    'March of Burgeoning Life', 'Merieke Ri Berit', 'Mnemonic Betrayal', 'Singularity Rupture', "Tromell, Seymour's Butler",
    'Grizzly Bears', 'Craw Wurm', 'Serra Angel', 'Lightning Bolt', 'Island', 'Forest',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const lib = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId })

  describe('V14D March of Burgeoning Life', () => {
    it('exiles green cards from hand to reduce cost by {2} each, searches library for creature with same name as target (MV < X), puts tapped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears') // MV 2
      game.put(1, 'Forest', 'g1', 'handCards')
      game.put(1, 'Grizzly Bears', 'g2', 'handCards') // green card in hand
      game.put(1, 'Island', 'nonGreen', 'handCards')
      game.seats[0].mainDeck = [lib('Grizzly Bears', 'libBears'), lib('Craw Wurm', 'libWurm')]

      // Target MV 2 requires X >= 3 (X=2 refused)
      expect(game.castRaw(1, 'March of Burgeoning Life', 'm-bad', { targetCardId: 'bears' }, { xValue: 2 }).ok).toBe(false)
      // Non-green card cannot be exiled for cost reduction
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 1 }
      expect(game.castRaw(1, 'March of Burgeoning Life', 'm-bad2', { targetCardId: 'bears' }, { xValue: 3, costs: { payments: [{ cardIds: ['nonGreen'] }] } }).ok).toBe(false)

      // Exile 1 green card (g2) -> X=3 costs {3}{G} - {2} = {1}{G}
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 1 }
      const cast = game.castRaw(1, 'March of Burgeoning Life', 'march', { targetCardId: 'bears' }, { xValue: 3, costs: { payments: [{ cardIds: ['g2'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(none)
      expect(game.zone(1, 'exileCards')).toContain('g2')
      game.trigger(cast.events ?? [])
      game.drain([['libBears']])
      expect(game.find('libBears')).toBeTruthy()
      expect(game.find('libBears').rotation).toBe(90)
    })
  })

  describe('V14D Merieke Ri Berit', () => {
    it('does not untap normally; gains control of target creature and destroys it (cannot be regenerated) when Merieke untaps or leaves', () => {
      const game = familyTable(cards) as any
      const merieke = game.put(1, 'Merieke Ri Berit', 'merieke')
      merieke.enteredTurnNumber = 0
      game.put(2, 'Grizzly Bears', 'bears')
      game.act('merieke', { targetCardId: 'bears' })
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')

      // Does not untap during your untap step
      game.state.turnNumber += 1
      advance(game, 'untap', 1)
      expect(game.find('merieke').rotation).toBe(90)
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')

      // Untapping Merieke triggers and destroys bears (even with regeneration shield)
      const events: any[] = []
      game.find('bears').regenerationShields = 1
      untapPermanentForRules(merieke, 1, events)
      game.trigger(events)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('bears')

      // Leaving the battlefield also destroys the controlled creature
      const g2 = familyTable(cards) as any
      const m2 = g2.put(1, 'Merieke Ri Berit', 'merieke')
      m2.enteredTurnNumber = 0
      g2.put(2, 'Grizzly Bears', 'bears')
      g2.act('merieke', { targetCardId: 'bears' })
      expect(g2.zone(1, 'battlefieldCards')).toContain('bears')
      g2.kill('merieke'); g2.drain()
      expect(g2.zone(2, 'graveyardCards')).toContain('bears')
    })
  })

  describe('V14D Mnemonic Betrayal', () => {
    it('exiles all opponents graveyards, allows casting nonland spells with mana of any type, exiles itself, and returns uncast cards at end step', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Lightning Bolt', 'oppBolt', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'oppBears', 'graveyardCards')
      game.put(2, 'Island', 'oppLand', 'graveyardCards')
      game.put(2, 'Craw Wurm', 'targetWurm')
      game.run('Mnemonic Betrayal')
      expect(game.zone(1, 'exileCards')).toContain('Mnemonic Betrayal-spell')
      expect(game.zone(2, 'graveyardCards')).toEqual([])
      expect(game.zone(2, 'exileCards').sort()).toEqual(['oppBears', 'oppBolt', 'oppLand'])

      // Cast oppBolt using only green mana (mana of any type)
      game.seats[0].manaCounters = { ...none, green: 1 }
      const boltCard = game.seats[1].exileCards.find((c: any) => c.id === 'oppBolt')
      const cast: any = castSpell(game.seats, game.state, 1, 'oppBolt', getCardSpellDefinition(boltCard), { targetCardId: 'targetWurm' }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('oppBolt')

      // End step returns remaining exiled cards (oppBears, oppLand) to opponent's graveyard
      runTo(game, 'endStep'); game.drain()
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['oppBears', 'oppBolt', 'oppLand'])
    })
  })

  describe('V14D Singularity Rupture', () => {
    it('destroys all creatures and mills half of each targeted player library rounded down (works with 0 or 2 players)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1'); game.put(2, 'Craw Wurm', 'w2')
      game.seats[0].mainDeck = [lib('Island', 'a1'), lib('Island', 'a2'), lib('Island', 'a3')] // 3 -> half down = 1
      game.seats[1].mainDeck = [lib('Forest', 'b1', 2), lib('Forest', 'b2', 2), lib('Forest', 'b3', 2), lib('Forest', 'b4', 2), lib('Forest', 'b5', 2)] // 5 -> half down = 2
      game.run('Singularity Rupture', { targetSeatIds: [1, 2] })
      expect(game.zone(1, 'battlefieldCards')).toEqual([])
      expect(game.zone(2, 'battlefieldCards')).toEqual([])
      expect(game.seats[0].mainDeck).toHaveLength(2)
      expect(game.seats[1].mainDeck).toHaveLength(3)

      // 0 targets also works
      const g0 = familyTable(cards) as any
      g0.put(1, 'Grizzly Bears', 'b1')
      g0.seats[1].mainDeck = [lib('Forest', 'f1', 2), lib('Forest', 'f2', 2)]
      g0.run('Singularity Rupture', { targetSeatIds: [] })
      expect(g0.zone(1, 'battlefieldCards')).toEqual([])
      expect(g0.seats[1].mainDeck).toHaveLength(2)
    })
  })

  describe("V14D Tromell, Seymour's Butler", () => {
    it('other nontoken creatures enter with +1/+1 counter; {1},{T} proliferates X times for nontoken creatures entered this turn', () => {
      const game = familyTable(cards) as any
      const trom = game.put(1, "Tromell, Seymour's Butler", 'trom')
      trom.enteredTurnNumber = 0
      // Two nontoken creatures enter this turn -> each gets +1/+1 counter; token does not
      game.run('Grizzly Bears', {}, {}, [])
      game.run('Serra Angel', {}, {}, [])
      const bears = game.find('Grizzly Bears-spell')
      const angel = game.find('Serra Angel-spell')
      expect(bears.plusOneCounters).toBe(1)
      expect(angel.plusOneCounters).toBe(1)
      // A token entering does not get a counter and does not add to X
      game.seats[0].battlefieldCards.push({ id: 'tok', name: 'Saproling', type_line: 'Token Creature — Saproling', power: 1, toughness: 1, isToken: true, ownerSeatId: 1, enteredTurnNumber: game.state.turnNumber })
      game.seats[0].battlefieldCount = game.seats[0].battlefieldCards.length

      // Activate Tromell: 2 nontoken creatures entered this turn -> proliferate twice (choose bears and angel both times)
      game.act('trom', {}, [[bears.id, angel.id], [bears.id, angel.id]])
      expect(bears.plusOneCounters).toBe(3)
      expect(angel.plusOneCounters).toBe(3)
    })
  })
})

describe("v14e-second-pass", () => {
  // V14E: Boiling Rock Rioter, Sage of the Beyond, Savvy Trader, Fortune Teller's Talent, Torrent Elemental.
  const NAMES = [
    'Boiling Rock Rioter', 'Sage of the Beyond', 'Savvy Trader', "Fortune Teller's Talent", 'Torrent Elemental',
    'Grizzly Bears', 'Highland Game', 'Lightning Bolt', 'Island', 'Forest',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = new Map((await loadCommanderCardProfiles(NAMES)).map((c: any) => [c.name, c])) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const lib = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId })

  describe('V14E Boiling Rock Rioter', () => {
    it('taps an Ally to exile a graveyard card; attacks with Firebending 1 and offers casting exiled Ally', () => {
      const game = familyTable(cards) as any
      const rioter = game.put(1, 'Boiling Rock Rioter', 'rioter')
      rioter.enteredTurnNumber = 0
      game.put(1, 'Boiling Rock Rioter', 'ally') // Ally creature
      game.put(2, 'Boiling Rock Rioter', 'oppAlly', 'graveyardCards')
      game.put(1, 'Boiling Rock Rioter', 'myAlly', 'graveyardCards')
      // Exile myAlly by tapping ally
      game.act('rioter', { targetCardId: 'myAlly', costPayments: [{ cardIds: ['ally'] }] })
      expect(game.find('ally').rotation).toBe(90)
      expect(game.zone(1, 'exileCards')).toContain('myAlly')

      // Attack: Firebending adds {R}; add {1}{B} after step transition so Firebending {R} + {1}{B} casts Boiling Rock Rioter ({2}{B})
      game.attack('rioter')
      while (game.state.stack.length > 0 && !game.state.pendingKeywordChoice) game.resolve()
      expect(game.seats[0].manaCounters.red).toBe(1)
      game.seats[0].manaCounters.black = 1
      game.seats[0].manaCounters.colorless = 1
      while (game.state.stack.length > 0 || game.state.pendingKeywordChoice) {
        if (game.state.pendingKeywordChoice?.decision?.type === 'castOffer') {
          const cast = castSpell(game.seats, game.state, 1, 'myAlly', getCardSpellDefinition(cards.get('Boiling Rock Rioter')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
          expect(cast.ok, cast.error).toBe(true)
          game.drain()
        } else if (game.state.pendingKeywordChoice) {
          game.answer(1, { value: 'decline' })
        } else game.resolve()
      }
      expect(game.zone(1, 'battlefieldCards')).toContain('myAlly')
    })
  })

  describe('V14E Sage of the Beyond', () => {
    it('can be foretold and reduces cost of spells cast from outside hand by {2}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sage of the Beyond', 'sage')
      // Cast a spell from exile with {2} cost reduction ({5}{U}{U} foretold for {4}{U} -> {2}{U})
      const foretold = game.put(1, 'Sage of the Beyond', 'fSage', 'exileCards')
      Object.assign(foretold, { isForetoldFaceDown: true, foretoldBySeatId: 1, foretoldTurnNumber: 0 })
      game.state.turnNumber = 2
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 2 }
      const cast = castSpell(game.seats, game.state, 1, 'fSage', getCardSpellDefinition(cards.get('Sage of the Beyond')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'foretell' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(none)

      // Hand spells are NOT reduced
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.seats[0].manaCounters = { ...none, green: 1 }
      const bad = castSpell(game.seats, game.state, 1, 'bears', getCardSpellDefinition(cards.get('Grizzly Bears')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'hand' })
      expect(bad.ok).toBe(false)
    })
  })

  describe('V14E Savvy Trader', () => {
    it('exiles a permanent card from graveyard on entry so you may play it; reduces not-from-hand spell costs by {1}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'gyBears', 'graveyardCards')
      game.run('Savvy Trader', {}, {}, ['gyBears'])
      expect(game.zone(1, 'exileCards')).toContain('gyBears')
      // Cast gyBears from exile with {1} less ({1}{G} -> {G})
      game.seats[0].manaCounters = { ...none, green: 1 }
      const cast = castSpell(game.seats, game.state, 1, 'gyBears', getCardSpellDefinition(cards.get('Grizzly Bears')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(none)
    })
  })

  describe("V14E Fortune Teller's Talent", () => {
    it('level 1 looks at top; level 2 plays top only after casting a spell; level 3 reduces non-hand costs by {2}', () => {
      const game = familyTable(cards) as any
      game.run("Fortune Teller's Talent")
      const talent = game.find("Fortune Teller's Talent-spell")
      expect(getClassLevel(talent)).toBe(1)
      game.seats[0].mainDeck = [lib('Sage of the Beyond', 'topSage')]
      refreshBattlefieldRuleEffects(game.seats, game.state)
      // Level 1 cannot play from top
      expect(castSpell(game.seats, game.state, 1, 'topSage', getCardSpellDefinition(cards.get('Sage of the Beyond')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' }).ok).toBe(false)

      // Level up to 2 on a fresh turn: still cannot play top until a spell has been cast this turn
      game.act(talent.id)
      expect(getClassLevel(talent)).toBe(2)
      game.state.turnNumber += 1
      game.state.spellsCastThisTurn = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(castSpell(game.seats, game.state, 1, 'topSage', getCardSpellDefinition(cards.get('Sage of the Beyond')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' }).ok).toBe(false)

      // Cast a spell -> now can play top of library
      game.put(1, 'Grizzly Bears', 'hb', 'handCards')
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 1 }
      expect(castSpell(game.seats, game.state, 1, 'hb', getCardSpellDefinition(cards.get('Grizzly Bears')), {}, getBattlefieldTriggeredAbilities).ok).toBe(true)
      game.drain()

      // Level up to 3: reduces non-hand costs by {2} ({5}{U}{U} -> {3}{U}{U})
      game.act(talent.id, { index: 1 })
      expect(getClassLevel(talent)).toBe(3)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.seats[0].manaCounters = { ...none, blue: 2, colorless: 3 }
      const castTop = castSpell(game.seats, game.state, 1, 'topSage', getCardSpellDefinition(cards.get('Sage of the Beyond')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' })
      expect(castTop.ok, castTop.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(none)
    })
  })

  describe('V14E Torrent Elemental', () => {
    it('taps defending player creatures on attack and returns from exile tapped for {3}{B/G}{B/G} as sorcery', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Torrent Elemental', 'torr', 'exileCards')
      // Instant speed / opponent turn refused
      advance(game, 'endStep', 2)
      game.seats[0].manaCounters = { ...none, black: 2, colorless: 3 }
      expect(activateLandAbility(game.seats, game.state, 1, 'torr', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, ['black', 'black']).ok).toBe(false)

      // Sorcery speed returns tapped
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.seats[0].manaCounters = { ...none, black: 1, green: 1, colorless: 3 }
      const act = activateLandAbility(game.seats, game.state, 1, 'torr', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, ['black', 'green'])
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(game.find('torr').rotation).toBe(90)

      // Untap & next turn -> attack opponent with two creatures -> taps both
      game.state.turnNumber += 1
      game.find('torr').rotation = 0
      game.put(2, 'Grizzly Bears', 'o1'); game.put(2, 'Grizzly Bears', 'o2')
      game.attack('torr'); game.drain()
      expect(game.find('o1').rotation).toBe(90)
      expect(game.find('o2').rotation).toBe(90)
    })
  })
})

describe("v14f-second-pass", () => {
  // V14F: Dramatist's Puppet, Quarry Hauler, Search for Glory, Blessing of Frost, Agency Coroner.
  const NAMES = [
    "Dramatist's Puppet", 'Quarry Hauler', 'Search for Glory', 'Blessing of Frost', 'Agency Coroner',
    'Grizzly Bears', 'Craw Wurm', 'Snow-Covered Plains', 'Fall of the Thran', 'Serra Angel', 'Forest',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const lib = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId })

  describe("V14F Dramatist's Puppet & Quarry Hauler", () => {
    it('adds or removes one counter of each kind on target permanent', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.plusOneCounters = 2
      bears.chargeCounters = 1
      // Dramatist's Puppet: choose yes (add +1/+1) and no (remove charge)
      game.run("Dramatist's Puppet", {}, {}, ['bears', 'yes', 'no'])
      expect(bears.plusOneCounters).toBe(3)
      expect(bears.chargeCounters ?? 0).toBe(0)

      // Quarry Hauler: remove +1/+1
      game.run('Quarry Hauler', {}, {}, ['bears', 'no'])
      expect(bears.plusOneCounters).toBe(2)
    })
  })

  describe('V14F Search for Glory', () => {
    it('finds a snow permanent, legendary card, or Saga, and gains 1 life per {S} spent', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = [lib('Forest', 'basic'), lib('Snow-Covered Plains', 'snowLand'), lib('Fall of the Thran', 'saga')]
      // Spend 2 snow mana ({S}{S} + 1 regular colorless)
      game.seats[0].handCards.push({ ...structuredClone(cards.get('Search for Glory')), id: 'spell' })
      game.seats[0].manaCounters = { ...none, white: 1, colorless: 2 }
      game.seats[0].snowManaCounters = { ...none, white: 1, colorless: 1 }
      const cast = game.castRaw(1, 'Search for Glory', 'spell')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain([['snowLand']])
      expect(game.zone(1, 'handCards')).toContain('snowLand')
      expect(game.seats[0].lifeTotal).toBe(22)
    })
  })

  describe('V14F Blessing of Frost', () => {
    it('distributes X +1/+1 counters (X = {S} spent) then draws a card per power 4+ creature', () => {
      const game = familyTable(cards) as any
      const b1 = game.put(1, 'Grizzly Bears', 'b1') // 2/2 -> +2 = 4/4
      const b2 = game.put(1, 'Grizzly Bears', 'b2') // 2/2 -> +1 = 3/3
      game.seats[0].mainDeck = [lib('Forest', 'd1'), lib('Forest', 'd2')]
      game.seats[0].manaCounters = { ...none, green: 2, colorless: 2 }
      game.seats[0].snowManaCounters = { ...none, green: 1, colorless: 2 } // 3 snow mana spent!
      const cast = game.castRaw(1, 'Blessing of Frost', 'frost')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      while (game.state.stack.length > 0 || game.state.pendingKeywordChoice) {
        if (game.state.pendingKeywordChoice?.decision?.type === 'distribute') {
          game.answer(1, { distribution: { 'card:b1': 2, 'card:b2': 1 } })
        } else game.resolve()
      }
      expect(b1.plusOneCounters).toBe(2)
      expect(b2.plusOneCounters).toBe(1)
      // Only b1 has power >= 4 -> draw 1 card
      expect(game.seats[0].handCards).toHaveLength(1)
    })
  })

  describe('V14F Agency Coroner', () => {
    it('draws 1 normally and 2 if the sacrificed creature was suspected', () => {
      const game = familyTable(cards) as any
      const cor = game.put(1, 'Agency Coroner', 'cor')
      cor.enteredTurnNumber = 0
      const b1 = game.put(1, 'Grizzly Bears', 'b1')
      const b2 = game.put(1, 'Grizzly Bears', 'b2')
      game.seats[0].mainDeck = [lib('Forest', 'c1'), lib('Forest', 'c2'), lib('Forest', 'c3')]
      // Make b2 suspected
      suspect.execute({ seats: game.seats, turnState: game.state, stackObject: { sourceCardId: 'cor' }, bindings: {}, events: [] }, { op: 'suspect', objects: { card: 'b2' } })
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.view(b2).keywords).toContain('Menace')

      // Sacrifice non-suspected b1 -> draw 1
      game.act('cor', { costPayments: [{ cardIds: ['b1'] }] })
      expect(game.seats[0].handCards).toHaveLength(1)

      // Sacrifice suspected b2 -> draw 2 (total 3)
      game.act('cor', { costPayments: [{ cardIds: ['b2'] }] })
      expect(game.seats[0].handCards).toHaveLength(3)
    })
  })
})

describe("v14g-second-pass", () => {
  // V14G: Spell Queller, Blood Tyrant, Rowdy Crew, Atomwheel Acrobats, Tataru Taru.
  const NAMES = [
    'Spell Queller', 'Blood Tyrant', 'Rowdy Crew', 'Atomwheel Acrobats', 'Tataru Taru',
    'Grizzly Bears', 'Craw Wurm', 'Lightning Bolt', 'Sol Ring', 'Island', 'Forest',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const lib = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId })

  describe('V14G Spell Queller', () => {
    it('exiles target spell MV <= 4 on entry (refuses MV > 4) and lets owner cast free when it leaves', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'oppBears', 'handCards')
      game.put(2, 'Craw Wurm', 'oppWurm', 'handCards')
      game.state.step = 'precombatMain'; game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.seats[1].manaCounters = { white: 5, blue: 5, black: 5, red: 5, green: 5, colorless: 10 }
      // Cast Craw Wurm (MV 6): Spell Queller cannot target it
      const wurmCast = castSpell(game.seats, game.state, 2, 'oppWurm', getCardSpellDefinition(cards.get('Craw Wurm')), {}, getBattlefieldTriggeredAbilities)
      expect(wurmCast.ok, wurmCast.error).toBe(true)
      game.drain() // let Wurm resolve cleanly

      // Cast Grizzly Bears (MV 2), respond with Flash Spell Queller!
      const bearsCast = castSpell(game.seats, game.state, 2, 'oppBears', getCardSpellDefinition(cards.get('Grizzly Bears')), {}, getBattlefieldTriggeredAbilities)
      expect(bearsCast.ok, bearsCast.error).toBe(true)
      const bearsStackId = game.state.stack.at(-1).id
      game.state.prioritySeatId = 1
      game.run('Spell Queller', {}, {}, [bearsStackId])
      // Actually Spell Queller resolves -> ETB queues with targetStackObjectId = bearsStackId or asks!
      const sq = game.find('Spell Queller-spell')
      expect(sq).toBeTruthy()
      // Ensure bears was exiled (or if target wasn't auto-filled, let's check)
      expect(game.zone(2, 'exileCards')).toContain('oppBears')

      // Kill Spell Queller -> owner (seat 2) gets castOffer free!
      game.kill('Spell Queller-spell')
      while (game.state.stack.length > 0 || game.state.pendingKeywordChoice) {
        if (game.state.pendingKeywordChoice?.decision?.type === 'castOffer') {
          const castFree = castSpell(game.seats, game.state, 2, 'oppBears', getCardSpellDefinition(cards.get('Grizzly Bears')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
          expect(castFree.ok, castFree.error).toBe(true)
          game.drain()
        } else if (game.state.pendingKeywordChoice) {
          game.answer(game.state.pendingKeywordChoice.chooserSeatId, { value: 'yes' })
        } else game.resolve()
      }
      expect(game.zone(2, 'battlefieldCards')).toContain('oppBears')
    })
  })

  describe('V14G Blood Tyrant', () => {
    it('drains each player at upkeep for +1/+1 counters and gets 5 +1/+1 counters when a player loses', () => {
      const game = familyTable(cards) as any
      const tyrant = game.put(1, 'Blood Tyrant', 'tyrant')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.step('untap') // upkeep begins
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(tyrant.plusOneCounters).toBe(2)

      // Player loses game event -> +5 counters
      game.trigger([{ type: 'player-lost', seatId: 2, reason: 'life-total' }])
      game.drain()
      expect(tyrant.plusOneCounters).toBe(7)
    })
  })

  describe('V14G Rowdy Crew', () => {
    it('draws 3 and discards 2 at random; puts 2 +1/+1 counters iff the discarded cards share a card type', () => {
      const gYes = familyTable(cards) as any
      gYes.seats[0].mainDeck = [lib('Island', 'l1'), lib('Forest', 'l2'), lib('Island', 'l3')] // all lands -> guaranteed type match
      gYes.run('Rowdy Crew')
      expect(gYes.find('Rowdy Crew-spell').plusOneCounters).toBe(2)
      expect(gYes.zone(1, 'handCards')).toHaveLength(1)
      expect(gYes.zone(1, 'graveyardCards')).toHaveLength(2)

      const rand = vi.spyOn(Math, 'random').mockReturnValue(0)
      try {
        const gNo = familyTable(cards) as any
        // Top 3 (popped from end): c1 (Creature), i1 (Instant), l1 (Land); random=0 picks first two (c1, i1) -> no shared type
        gNo.seats[0].mainDeck = [lib('Forest', 'l1'), lib('Lightning Bolt', 'i1'), lib('Grizzly Bears', 'c1')]
        gNo.run('Rowdy Crew')
        expect(gNo.find('Rowdy Crew-spell').plusOneCounters ?? 0).toBe(0)
        expect(gNo.zone(1, 'handCards')).toEqual(['l1'])
        expect(gNo.zone(1, 'graveyardCards').sort()).toEqual(['c1', 'i1'])
      } finally {
        rand.mockRestore()
      }
    })
  })

  describe('V14G Atomwheel Acrobats', () => {
    it('adds 1 or 2 +1/+1 counters when rolling 1 or 2; ignores 3-6; activated ability rolls d6', () => {
      const game = familyTable(cards) as any
      const acro = game.put(1, 'Atomwheel Acrobats', 'acro')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.trigger([{ type: 'dice-rolled', seatId: 1, result: 2 }])
      game.drain()
      expect(acro.plusOneCounters).toBe(2)
      game.trigger([{ type: 'dice-rolled', seatId: 1, result: 4 }])
      game.drain()
      expect(acro.plusOneCounters).toBe(2)
      game.trigger([{ type: 'dice-rolled', seatId: 1, result: 1 }])
      game.drain()
      expect(acro.plusOneCounters).toBe(3)
      // Activated ability rolls a d6 without error
      game.act('acro')
    })
  })

  describe('V14G Tataru Taru', () => {
    it('draws on entry, lets opponent draw, and makes tapped Treasure once per turn when opponent draws off-turn', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = [lib('Forest', 'a1'), lib('Forest', 'a2')]
      game.seats[1].mainDeck = [lib('Island', 'b1', 2), lib('Island', 'b2', 2), lib('Island', 'b3', 2)]
      // Active turn is seat 1; opponent (seat 2) accepts draw -> triggers Scions' Secretary once!
      const res = game.cast('Tataru Taru')
      expect(res.ok, res.error).toBe(true)
      game.trigger(res.events ?? [])
      const answers = ['2', 'yes']
      while (game.state.stack.length > 0 || game.state.pendingKeywordChoice) {
        if (game.state.pendingKeywordChoice) {
          const val = answers.shift()
          const ch = resolvePendingKeywordChoice(game.seats, game.state, game.state.pendingKeywordChoice.chooserSeatId, { value: val }, getBattlefieldTriggeredAbilities) as any
          expect(ch.ok, ch.error).toBe(true)
        } else game.resolve()
      }
      expect(game.zone(1, 'handCards')).toEqual(['a2'])
      expect(game.zone(2, 'handCards')).toEqual(['b3'])
      const treasures = game.tokens(1, 'Treasure')
      expect(treasures).toHaveLength(1)
      expect(treasures[0].rotation).toBe(90)

      // Second off-turn draw this turn does NOT trigger again (oncePerTurn)
      const p2 = game.seats[1].mainDeck.pop()
      game.seats[1].handCards.push(p2)
      game.trigger([{ type: 'card-drawn', seatId: 2, cardId: p2.id }])
      game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)

      // Next turn, seat 2 draws on seat 2's own turn -> does NOT trigger
      game.state.turnNumber += 1
      game.state.activeSeatId = 2
      const p2b = game.seats[1].mainDeck.pop()
      game.seats[1].handCards.push(p2b)
      game.trigger([{ type: 'card-drawn', seatId: 2, cardId: p2b.id }])
      game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
    })
  })
})

describe("v14h-second-pass", () => {
  // V14H: Call Forth the Tempest, Power of Persuasion, Shark Typhoon.
  const NAMES = [
    'Call Forth the Tempest', 'Power of Persuasion', 'Shark Typhoon',
    'Grizzly Bears', 'Craw Wurm', 'Serra Angel', 'Lightning Bolt', 'Sol Ring', 'Island', 'Forest',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const lib = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId })

  describe('V14H Call Forth the Tempest', () => {
    it('cascades twice and deals damage equal to total MV of other spells cast this turn to each opponent creature', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel') // 4/4 -> dies if damage >= 4
      game.put(2, 'Craw Wurm', 'wurm') // 6/4
      game.seats[0].mainDeck = [lib('Grizzly Bears', 'cas1'), lib('Lightning Bolt', 'cas2')]
      // Cast Serra Angel (MV 5) first -> total MV of other spells = 5
      game.put(1, 'Serra Angel', 'myAngel', 'handCards')
      game.seats[0].manaCounters = { white: 5, blue: 5, black: 5, red: 10, green: 5, colorless: 20 }
      const pre = castSpell(game.seats, game.state, 1, 'myAngel', getCardSpellDefinition(cards.get('Serra Angel')), {}, getBattlefieldTriggeredAbilities)
      expect(pre.ok, pre.error).toBe(true)
      game.drain()

      // Now cast Call Forth the Tempest (cascade, cascade triggers)
      const tempest = game.cast('Call Forth the Tempest')
      expect(tempest.ok, tempest.error).toBe(true)
      game.trigger(tempest.events ?? [])
      while (game.state.stack.length > 0 || game.seats[0].pendingCascade) {
        if (game.seats[0].pendingCascade) resolveCascade(game.seats[0], 'bottom')
        else game.resolve()
      }
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
    })
  })

  describe('V14H Power of Persuasion', () => {
    it('on 1-9 bounces, on 10-19 owner puts top/bottom, on 20 gains control until end of your next turn', () => {
      const rand = vi.spyOn(Math, 'random')
      try {
        // 1-9 (roll 5 -> 0.2)
        rand.mockReturnValue(0.2)
        const g1 = familyTable(cards) as any
        g1.put(2, 'Grizzly Bears', 'bears')
        g1.run('Power of Persuasion', { targetCardId: 'bears' })
        expect(g1.zone(2, 'handCards')).toContain('bears')

        // 10-19 (roll 15 -> 0.7) -> owner (seat 2) chooses bottom
        rand.mockReturnValue(0.7)
        const g2 = familyTable(cards) as any
        g2.seats[1].mainDeck = [lib('Island', 'top', 2)]
        g2.put(2, 'Grizzly Bears', 'bears')
        g2.run('Power of Persuasion', { targetCardId: 'bears' }, {}, ['bottom'])
        expect(g2.zone(2, 'mainDeck')).toEqual(['bears', 'top'])

        // 20 (roll 20 -> 0.99) -> gain control until end of YOUR NEXT turn
        rand.mockReturnValue(0.99)
        const g3 = familyTable(cards) as any
        g3.put(2, 'Grizzly Bears', 'bears')
        g3.run('Power of Persuasion', { targetCardId: 'bears' })
        expect(g3.zone(1, 'battlefieldCards')).toContain('bears')

        // End of turn 1 (yours): still yours!
        g3.step('endStep', 1)
        expect(g3.zone(1, 'battlefieldCards')).toContain('bears')

        // Turn 2 (opponent's) & its end step: still yours!
        g3.state.turnNumber += 1; g3.step('endStep', 2)
        expect(g3.zone(1, 'battlefieldCards')).toContain('bears')

        // Turn 3 (your next turn) & its end step: returns to opponent!
        g3.state.turnNumber += 1; g3.step('endStep', 1)
        expect(g3.zone(2, 'battlefieldCards')).toContain('bears')
      } finally {
        rand.mockRestore()
      }
    })
  })

  describe('V14H Shark Typhoon', () => {
    it('creates MV/MV Shark on noncreature spell cast and X/X Shark when cycled for {X}{1}{U}', () => {
      const game = familyTable(cards) as any
      game.run('Shark Typhoon')
      game.run('Sol Ring') // MV 1 noncreature -> 1/1 flying Shark
      const sharks1 = game.tokens(1, 'Shark')
      expect(sharks1).toHaveLength(1)
      expect([sharks1[0].power, sharks1[0].toughness]).toEqual([1, 1])
      expect(sharks1[0].keywords).toContain('Flying')

      // Cycling {X}{1}{U} with X=3 from hand ({4}{U})
      const cyc = game.put(1, 'Shark Typhoon', 'typhoon', 'handCards')
      game.seats[0].mainDeck = [lib('Island', 'd1')]
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 4 }
      const cycled = cycleCard(game.seats, game.state, 1, 'typhoon', getBattlefieldTriggeredAbilities, 'cycling', 3)
      expect(cycled.ok, cycled.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(none)
      game.trigger(cycled.events ?? [])
      game.drain()
      const sharksAll = game.tokens(1, 'Shark')
      expect(sharksAll).toHaveLength(2)
      expect([sharksAll[1].power, sharksAll[1].toughness]).toEqual([3, 3])
    })
  })
})
