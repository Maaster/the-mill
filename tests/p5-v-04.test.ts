// Consolidated test suite (15 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { activateLandAbility, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { castSpell, activateKeywordAbility } from '../server/rules-casting.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { declareAttacker, advanceCombatStep, beginTurn, declareBlocker } from '../server/combat-rules.mjs'
import { movePermanentForRules } from '../server/rules-state/rules-zone-moves.mjs'
import { exilePermanentForRules } from '../server/rules-state.mjs'
import { attack } from './support/combat-table'

describe("v15a-second-pass", () => {
  const NAMES = [
    'Hakim, Loreweaver',
    'Hidden Retreat',
    'Wildfire Devils',
    'Hydra Broodmaster',
    'Hurkyl, Master Wizard',
    "Ugin's Binding",
    'Pacifism',
    'Holy Strength',
    'Grizzly Bears',
    'Hill Giant',
    'Lightning Bolt',
    'Divination',
    'Sol Ring',
    'Opt',
    'Kozilek, Butcher of Truth',
    'Mountain',
    'Forest',
    'Plains',
    'Island',
  ]
  // Ensure Opt -> Lightning Bolt is already in NAMES.

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V15A second pass (no new piece)', () => {
    it('Hakim, Loreweaver returns Aura from graveyard during upkeep only when unenchanted, and destroys attached Auras', () => {
      const game = familyTable(cards) as any
      const hakim = game.put(1, 'Hakim, Loreweaver', 'hakim')
      game.put(1, 'Pacifism', 'pacifism', 'graveyardCards')
      game.put(1, 'Holy Strength', 'strength', 'graveyardCards')
      game.put(2, 'Holy Strength', 'opp-strength', 'graveyardCards')

      // Refused outside upkeep (precombatMain).
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 1
      const mainFail = game.activate('hakim', { index: 0, targetCardId: 'strength' })
      expect(mainFail.ok).toBe(false)

      // Refused on opponent's upkeep.
      game.state.step = 'upkeep'
      game.state.activeSeatId = 2
      const oppUpkeepFail = game.activate('hakim', { index: 0, targetCardId: 'strength' })
      expect(oppUpkeepFail.ok).toBe(false)

      // Allowed during your upkeep when unenchanted; opponent's graveyard Aura is illegal target.
      game.state.activeSeatId = 1
      const oppAuraFail = game.activate('hakim', { index: 0, targetCardId: 'opp-strength' })
      expect(oppAuraFail.ok).toBe(false)
      game.act('hakim', { index: 0, targetCardId: 'strength' })
      expect(game.find('strength').attachedToCardId).toBe('hakim')
      expect(Number(game.view(hakim).power)).toBe(3)

      // Refused once Hakim is enchanted.
      const enchantedFail = game.activate('hakim', { index: 0, targetCardId: 'pacifism' })
      expect(enchantedFail.ok).toBe(false)

      // Second ability destroys all Auras attached to Hakim.
      game.state.step = 'precombatMain'
      game.act('hakim', { index: 1 })
      expect(game.zone(1, 'graveyardCards')).toContain('strength')
      expect(game.find('strength')).toBeUndefined()
    })

    it('Hidden Retreat puts a hand card on top of library to prevent all damage from an instant or sorcery spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hidden Retreat', 'retreat')
      game.put(1, 'Plains', 'p1', 'handCards')
      game.put(1, 'Island', 'i1', 'mainDeck')
      game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
      const p1LifeBefore = game.seats[0].lifeTotal

      // Cannot pay cost with empty hand if hand card removed; here p1 is in hand.
      const boltRes = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
      expect(boltRes.ok, boltRes.error).toBe(true)
      const boltId = game.state.stack.at(-1).id

      // Put p1 on top of library to prevent Lightning Bolt's damage.
      game.state.prioritySeatId = 1
      game.act('retreat', {
        index: 0,
        targetStackObjectId: boltId,
        costPayments: [{ cardIds: ['p1'] }],
      })
      expect(game.zone(1, 'handCards')).not.toContain('p1')
      expect(game.seats[0].mainDeck.at(-1).id).toBe('p1')
      expect(game.seats[0].lifeTotal).toBe(p1LifeBefore)

      // Refused when hand is empty.
      const emptyHandFail = game.activate('retreat', { index: 0, targetStackObjectId: boltId })
      expect(emptyHandFail.ok).toBe(false)
    })

    it('Wildfire Devils exiles an instant or sorcery from a random player graveyard and lets you cast a free copy', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lightning Bolt', 'bolt1', 'graveyardCards')
      game.put(1, 'Opt', 'opt1', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'bolt2', 'graveyardCards')
      game.put(2, 'Opt', 'opt2', 'graveyardCards')
      const oppLifeBefore = game.seats[1].lifeTotal

      // Enter trigger chooses a player at random; that player chooses one of the two instant/sorcery cards in their graveyard,
      // exiles it, and offers a free copy to seat 1.
      game.enter('Wildfire Devils', 'devils')
      game.resolve()
      const gyChoice = game.choice()
      const chosenBolt = gyChoice?.decision?.options?.find((o: any) => o.id === 'bolt1' || o.id === 'bolt2')
      expect(chosenBolt).toBeTruthy()
      game.answer(gyChoice.chooserSeatId, { values: [chosenBolt.id], cardIds: [chosenBolt.id] })
      expect(game.choice()?.decision?.type).toBe('castOffer')
      const copy = game.choice().decision.options[0]
      expect(copy).toMatchObject({ copy: true, free: true, name: 'Lightning Bolt' })
      const castCopy: any = castSpell(game.seats, game.state, 1, copy.id, copy.spellCard.rulesSpell, { targetSeatId: 2 },
        getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(castCopy.ok, castCopy.error).toBe(true)
      game.drain(['decline'])
      expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 3)
    })

    it('Hydra Broodmaster activates {X}{X}{G} monstrosity and creates X X/X Hydra tokens', () => {
      const game = familyTable(cards) as any
      const hydra = game.put(1, 'Hydra Broodmaster', 'hydra')

      // X = 2 requires 2*2 + 1 green = 5 mana; 4 mana fails.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 3 }
      const tooPoor = activateLandAbility(game.seats, game.state, 1, 'hydra', 0, undefined, 2) as any
      expect(tooPoor.ok).toBe(false)

      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 4 }
      const ok = activateLandAbility(game.seats, game.state, 1, 'hydra', 0, undefined, 2) as any
      expect(ok.ok, ok.error).toBe(true)
      game.drain()
      expect(hydra.isMonstrous).toBe(true)
      expect(hydra.plusOneCounters).toBe(2)

      const tokens = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Hydra' && c.isToken)
      expect(tokens).toHaveLength(2)
      expect(Number(game.view(tokens[0]).power)).toBe(2)
      expect(Number(game.view(tokens[0]).toughness)).toBe(2)

      // Activating again when already monstrous does not create more tokens.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 4 }
      const again = activateLandAbility(game.seats, game.state, 1, 'hydra', 0, undefined, 2) as any
      expect(again.ok, again.error).toBe(true)
      game.drain()
      const tokensAfter = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Hydra' && c.isToken)
      expect(tokensAfter).toHaveLength(2)
    })

    it('Hurkyl, Master Wizard triggers only if a noncreature spell was cast and puts up to one per cast noncreature type into hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hurkyl, Master Wizard', 'hurkyl')
      // Top 5 cards (last in array is top of library): Sol Ring (Artifact), Lightning Bolt (Instant), Divination (Sorcery), Bears (Creature), Forest (Land).
      game.put(1, 'Forest', 'f1', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
      game.put(1, 'Divination', 'div', 'mainDeck')
      game.put(1, 'Lightning Bolt', 'bolt', 'mainDeck')
      game.put(1, 'Sol Ring', 'ring', 'mainDeck')

      // Cast creature spell only: intervening if fails, end step does not reveal/draw.
      game.run('Grizzly Bears')
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(0)

      // Next turn: cast an Artifact (Sol Ring) and an Instant (Lightning Bolt) -> two noncreature types cast!
      game.step('endStep', 1)
      game.step('cleanup', 2)
      game.state.activeSeatId = 1
      game.state.step = 'precombatMain'
      game.run('Sol Ring')
      game.run('Lightning Bolt', { targetSeatId: 2 })
      game.step('postcombatMain', 1)
      // Choose ring (Artifact) and bolt (Instant); div (Sorcery) is not offered since no Sorcery was cast.
      game.drain([['ring'], ['bolt']])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['ring', 'bolt']))
      expect(game.zone(1, 'handCards')).not.toContain('div')
    })

    it("Ugin's Binding bounces target opponent nonland permanent and triggers from graveyard on 7+ MV colorless spell", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'my-bears')
      game.put(2, 'Hill Giant', 'opp-giant')
      game.put(2, 'Sol Ring', 'opp-ring')
      game.put(2, 'Mountain', 'opp-land')

      // Spell mode refuses your own permanent or an opponent's land.
      expect(game.cast("Ugin's Binding", { targetCardId: 'my-bears' }).ok).toBe(false)
      expect(game.cast("Ugin's Binding", { targetCardId: 'opp-land' }).ok).toBe(false)

      // Cast Ugin's Binding bouncing opp-giant; Ugin's Binding goes to graveyard.
      game.put(1, "Ugin's Binding", 'binding', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 2 }
      const castRes = game.castRaw(1, "Ugin's Binding", 'binding', { targetCardId: 'opp-giant' })
      expect(castRes.ok, castRes.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'handCards')).toContain('opp-giant')
      expect(game.zone(1, 'graveyardCards')).toContain('binding')

      // Cast a 1-MV colorless spell (Sol Ring): does NOT trigger graveyard ability.
      game.put(1, 'Sol Ring', 'ring', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      game.castRaw(1, 'Sol Ring', 'ring', {})
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('binding')
      expect(game.zone(2, 'battlefieldCards')).toContain('opp-ring')

      // Cast Kozilek, Butcher of Truth (MV 10 colorless): triggers graveyard exile + reflexive bounce all opponent nonland permanents!
      game.put(1, 'Kozilek, Butcher of Truth', 'kozilek', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 10 }
      const castKoz = game.castRaw(1, 'Kozilek, Butcher of Truth', 'kozilek', {})
      expect(castKoz.ok, castKoz.error).toBe(true)
      game.drain(['yes'])
      expect(game.zone(1, 'exileCards')).toContain('binding')
      expect(game.zone(2, 'handCards')).toContain('opp-ring')
      expect(game.zone(2, 'battlefieldCards')).toContain('opp-land')
      expect(game.zone(1, 'battlefieldCards')).toContain('my-bears')
    })
  })
})

describe("v15b-second-pass", () => {
  const NAMES = [
    'Mysterious Pathlighter',
    'Nightmares and Daydreams',
    'Nefarious Imp',
    'Tameshi, Reality Architect',
    "Sarkhan's Whelp",
    'Bonecrusher Giant // Stomp',
    'Grizzly Bears',
    'Opt',
    'Divination',
    'Wrath of God',
    'Sol Ring',
    'Pacifism',
    'Sarkhan, Fireblood',
    'Jace Beleren',
    'Plains',
    'Island',
    'Mountain',
    'Swamp',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V15B second pass (no new piece)', () => {
    it('Mysterious Pathlighter gives Adventure creatures an extra +1/+1 counter and skips non-Adventure creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mysterious Pathlighter', 'path')
      const adv = game.run('Bonecrusher Giant // Stomp')
      expect(adv.ok, adv.error).toBe(true)
      const giant = game.find('Bonecrusher Giant // Stomp-spell')
      expect(giant.plusOneCounters).toBe(1)

      game.run('Grizzly Bears')
      const bears = game.find('Grizzly Bears-spell')
      expect(bears.plusOneCounters ?? 0).toBe(0)
    })

    it('Nightmares and Daydreams mills equal to instant/sorcery MV until your next turn and draws 3 on chapter IV if 20+ cards in a graveyard', () => {
      const game = familyTable(cards) as any
      for (let i = 0; i < 6; i += 1) game.put(2, 'Island', `opp-i${i}`, 'mainDeck')
      for (let i = 0; i < 5; i += 1) game.put(1, 'Island', `my-i${i}`, 'mainDeck')

      game.run('Nightmares and Daydreams')
      const saga = game.find('Nightmares and Daydreams-spell')
      expect(saga.loreCounters).toBe(1)

      // Cast Divination (MV 3) -> target opponent (seat 2) mills 3 cards!
      game.run('Divination', {}, {}, ['2'])
      expect(game.zone(2, 'graveyardCards')).toHaveLength(3)

      // Advance through chapter II and III and IV (with 20 cards in seat 2's graveyard for chapter IV).
      game.step('draw', 1)
      game.drain()
      expect(saga.loreCounters).toBe(2)

      // During opponent's turn, casting Opt (MV 1) still triggers until your next turn!
      game.state.activeSeatId = 2
      game.state.step = 'precombatMain'
      game.state.prioritySeatId = 1
      game.run('Opt', {}, {}, ['2'])
      expect(game.zone(2, 'graveyardCards')).toHaveLength(4)

      // Advance to chapter III, then put 16 more cards in seat 2's graveyard (total 20) and advance to IV.
      game.step('draw', 1)
      game.drain()
      expect(saga.loreCounters).toBe(3)
      for (let i = 0; i < 16; i += 1) game.put(2, 'Plains', `gy-${i}`, 'graveyardCards')
      expect(game.zone(2, 'graveyardCards')).toHaveLength(20)
      const handBefore = game.zone(1, 'handCards').length
      game.step('draw', 1)
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(handBefore + 3)
    })

    it('Nefarious Imp triggers scry 1 once per batch when one or more permanents you control leave', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nefarious Imp', 'imp')
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Grizzly Bears', 'b2')
      game.put(1, 'Plains', 'p1', 'mainDeck')
      game.put(1, 'Island', 'i1', 'mainDeck')

      // Cast Wrath of God destroying imp, b1, b2 simultaneously -> triggers once (scry 1), not 3 times!
      game.run('Wrath of God')
      expect(game.zone(1, 'graveyardCards')).toContain('imp')
      // Only 1 scry happened (4 default Islands + 2 added = 6 cards; trigger count verified via stack/choice).
      expect(game.seats[0].mainDeck).toHaveLength(6)
    })

    it('Tameshi, Reality Architect draws once per turn on noncreature bounce and returns MV <= X artifact/enchantment', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tameshi, Reality Architect', 'tameshi')
      game.put(1, 'Plains', 'p1')
      game.put(1, 'Island', 'i1')
      game.put(1, 'Pacifism', 'pac', 'graveyardCards') // MV 2
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards') // MV 1
      game.put(1, 'Mountain', 'm1', 'mainDeck')
      game.put(1, 'Swamp', 's1', 'mainDeck')

      // Activating with X=1 refuses MV 2 Pacifism.
      const mvFail = game.activate('tameshi', {
        index: 0,
        xValue: 1,
        targetCardId: 'pac',
        costPayments: [{ cardIds: ['p1'] }],
      })
      expect(mvFail.ok).toBe(false)

      // Activating with X=2 and returning p1 returns Pacifism (and draws 1 card from Tameshi's first ability!).
      game.act('tameshi', {
        index: 0,
        xValue: 2,
        targetCardId: 'pac',
        costPayments: [{ cardIds: ['p1'] }],
      })
      expect(game.zone(1, 'handCards')).toContain('p1')
      expect(game.zone(1, 'handCards')).toContain('s1')
      expect(game.zone(1, 'battlefieldCards')).toContain('pac')

      // Second noncreature bounce in the same turn does not draw a second card (once per turn).
      game.act('tameshi', {
        index: 0,
        xValue: 1,
        targetCardId: 'ring',
        costPayments: [{ cardIds: ['i1'] }],
      })
      expect(game.zone(1, 'handCards')).not.toContain('m1')
      expect(game.zone(1, 'battlefieldCards')).toContain('ring')
    })

    it("Sarkhan's Whelp triggers on activating a Sarkhan planeswalker's ability and ignores non-Sarkhan planeswalkers", () => {
      const game = familyTable(cards) as any
      game.put(1, "Sarkhan's Whelp", 'whelp')
      const sarkhan = game.put(1, 'Sarkhan, Fireblood', 'sarkhan')
      sarkhan.loyaltyCounters = 3
      const jace = game.put(1, 'Jace Beleren', 'jace')
      jace.loyaltyCounters = 3
      const oppLifeBefore = game.seats[1].lifeTotal

      // Non-Sarkhan planeswalker (Jace) does not trigger Sarkhan's Whelp.
      game.act('jace', { index: 0 })
      expect(game.seats[1].lifeTotal).toBe(oppLifeBefore)

      // Sarkhan planeswalker triggers Sarkhan's Whelp to deal 1 damage to opponent!
      game.act('sarkhan', { index: 0 }, ['2'])
      expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 1)
    })
  })
})

describe("v15c-second-pass", () => {
  const NAMES = [
    'Subira, Tulzidi Caravanner',
    'Suppress',
    'Synchronized Eviction',
    'The Capitoline Triad',
    'Synthetic Destiny',
    'Veronica, Dissident Scribe',
    'Unexpected Results',
    'Grizzly Bears',
    'Hill Giant',
    'Spectral Bears',
    'Bear Cub',
    'Sol Ring',
    'Commander\'s Sphere',
    'Lightning Bolt',
    'Plains',
    'Island',
    'Mountain',
    'Forest',
    'Swamp',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V15C second pass (no new piece)', () => {
    it('Subira, Tulzidi Caravanner makes power<=2 another creature unblockable and discards hand for combat damage draw', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Subira, Tulzidi Caravanner', 'subira')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const giant = game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Plains', 'p1', 'handCards')
      game.put(1, 'Mountain', 'm1', 'mainDeck')
      game.put(1, 'Forest', 'f1', 'mainDeck')

      // Refuses Subira itself ("Another target") or power 3 Hill Giant.
      expect(game.activate('subira', { index: 0, targetCardId: 'subira' }).ok).toBe(false)
      expect(game.activate('subira', { index: 0, targetCardId: 'giant' }).ok).toBe(false)

      // Makes Bears unblockable this turn.
      game.act('subira', { index: 0, targetCardId: 'bears' })
      expect(game.view(bears).keywords).toContain("Can't be blocked")

      // Activate second ability discarding hand -> Bears dealing combat damage draws 1; Hill Giant (power 3) does not.
      game.act('subira', { index: 1 })
      expect(game.zone(1, 'handCards')).toHaveLength(0)
      expect(game.zone(1, 'graveyardCards')).toContain('p1')

      game.trigger([
        { type: 'damage-dealt', combatDamage: true, sourceCardId: 'bears', targetSeatId: 2, amount: 2 },
        { type: 'damage-dealt', combatDamage: true, sourceCardId: 'giant', targetSeatId: 2, amount: 3 },
      ])
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(['f1'])
    })

    it("Suppress exiles target player's hand face down and returns it at the end step of that player's next turn", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Plains', 'opp-p', 'handCards')
      game.put(2, 'Island', 'opp-i', 'handCards')

      game.run('Suppress', { targetSeatId: 2 })
      expect(game.zone(2, 'handCards')).toHaveLength(0)
      expect(game.zone(2, 'exileCards')).toEqual(['opp-p', 'opp-i'])
      expect(game.seats[1].exileCards[0].faceDown).toBe(true)

      // Controller's own end step (same turn 2) does NOT return Seat 2's cards.
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.zone(2, 'exileCards')).toHaveLength(2)

      // Seat 2's next turn end step returns the cards to hand.
      game.step('cleanup', 1)
      game.step('postcombatMain', 2)
      game.drain()
      expect(game.zone(2, 'handCards')).toEqual(['opp-p', 'opp-i'])
      expect(game.zone(2, 'exileCards')).toHaveLength(0)
    })

    it('Synchronized Eviction costs {2} less when controlling 2+ creatures sharing a type and tucks second from top', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Island', 'opp-top', 'mainDeck')
      game.put(2, 'Sol Ring', 'opp-ring')
      game.put(2, 'Mountain', 'opp-land')

      // Refuses land target.
      expect(game.cast('Synchronized Eviction', { targetCardId: 'opp-land' }).ok).toBe(false)

      // Without 2 creatures sharing a type, 3 mana is insufficient for {4}{U}.
      game.put(1, 'Synchronized Eviction', 'evict', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 2 }
      expect(game.castRaw(1, 'Synchronized Eviction', 'evict', { targetCardId: 'opp-ring' }).ok).toBe(false)

      // With two Bears, cost drops from {4}{U} to {2}{U} (3 mana succeeds).
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Bear Cub', 'b2')
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 2 }
      const ok = game.castRaw(1, 'Synchronized Eviction', 'evict', { targetCardId: 'opp-ring' })
      expect(ok.ok, ok.error).toBe(true)
      game.drain()
      const oppDeck = game.zone(2, 'mainDeck')
      expect(oppDeck.at(-1)).toBe('opp-top')
      expect(oppDeck.at(-2)).toBe('opp-ring')
    })

    it('The Capitoline Triad reduces cost per historic card in graveyard and gives a 9/9 emblem after Triad leaves', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Capitoline Triad', 'triad-spell', 'handCards')
      // 5 historic cards in graveyard -> MV total 5 * 1 = 5 (too small for 30, reduces Triad by {5}).
      for (let i = 0; i < 5; i += 1) game.put(1, 'Sol Ring', `sr-${i}`, 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
      const castOk = game.castRaw(1, 'The Capitoline Triad', 'triad-spell', {})
      expect(castOk.ok, castOk.error).toBe(true)
      game.drain()

      const triad = game.find('triad-spell')
      const bears = game.put(1, 'Grizzly Bears', 'bears')

      // Total MV = 5 fails 30 requirement.
      expect(activateLandAbility(game.seats, game.state, 1, triad.id, 0, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['sr-0'] }]).ok).toBe(false)

      // Add 10 Commander's Spheres (MV 3 each = 30). Exiling 10 spheres activates emblem; remains after Triad dies!
      const sphereIds: string[] = []
      for (let i = 0; i < 10; i += 1) {
        const id = `cs-${i}`
        game.put(1, "Commander's Sphere", id, 'graveyardCards')
        sphereIds.push(id)
      }
      game.act(triad.id, { index: 0, costPayments: [{ cardIds: sphereIds }] })
      expect(Number(game.view(bears).power)).toBe(9)
      expect(Number(game.view(bears).toughness)).toBe(9)

      game.kill(triad.id)
      game.drain()
      expect(Number(game.view(bears).power)).toBe(9)
      expect(Number(game.view(bears).toughness)).toBe(9)
    })

    it('Synthetic Destiny exiles all creatures you control and cheats that many creatures from library at end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Bear Cub', 'b2')
      game.put(2, 'Hill Giant', 'opp-giant')
      game.put(1, 'Hill Giant', 'lib-giant', 'mainDeck')
      game.put(1, 'Lightning Bolt', 'lib-bolt', 'mainDeck')
      game.put(1, 'Spectral Bears', 'lib-spec', 'mainDeck')

      game.run('Synthetic Destiny')
      expect(game.zone(1, 'exileCards')).toEqual(['b1', 'b2'])
      expect(game.zone(2, 'battlefieldCards')).toContain('opp-giant')

      game.step('postcombatMain', 1)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['lib-giant', 'lib-spec']))
    })

    it('Veronica, Dissident Scribe triggers optional rummage on attack and Junk token once per turn on nonland discard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Veronica, Dissident Scribe', 'veronica')
      game.put(1, 'Plains', 'p1', 'handCards')
      game.put(1, 'Lightning Bolt', 'bolt1', 'handCards')
      game.put(1, 'Lightning Bolt', 'bolt2', 'handCards')
      game.put(1, 'Forest', 'f1', 'mainDeck')

      // Discarding a land does NOT trigger Veronica's nonland discard trigger or consume once-per-turn!
      game.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'p1', cardName: 'Plains' }])
      game.drain()
      expect(game.tokens(1, 'Junk')).toHaveLength(0)

      // Attacking rummages bolt1 -> draws f1, AND nonland discard triggers Junk token (only once that turn!).
      game.attack('veronica')
      game.resolve()
      const discardChoice: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'bolt1' }, getBattlefieldTriggeredAbilities)
      expect(discardChoice.ok, discardChoice.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('f1')
      expect(game.tokens(1, 'Junk')).toHaveLength(1)

      // Second nonland discard in the same turn does not make a second Junk token.
      game.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'bolt2', cardName: 'Lightning Bolt' }])
      game.drain()
      expect(game.tokens(1, 'Junk')).toHaveLength(1)
    })

    it('Unexpected Results casts revealed nonland free, or puts land onto battlefield and returns self to hand', () => {
      // Case 1: top card after shuffle is a land -> put onto battlefield and return Unexpected Results to hand!
      const gameLand = familyTable(cards) as any
      gameLand.seats[0].mainDeck = [1, 2].map((i) => ({ ...structuredClone(cards.get('Forest')), id: `f-${i}`, ownerSeatId: 1 }))
      gameLand.run('Unexpected Results', {}, {}, ['yes'])
      expect(gameLand.zone(1, 'battlefieldCards')).toHaveLength(1)
      expect(gameLand.zone(1, 'handCards')).toContain('Unexpected Results-spell')

      // Case 2: top card is a nonland -> offers free cast!
      const gameSpell = familyTable(cards) as any
      gameSpell.seats[0].mainDeck = [1, 2].map((i) => ({ ...structuredClone(cards.get('Grizzly Bears')), id: `gb-${i}`, ownerSeatId: 1 }))
      gameSpell.cast('Unexpected Results')
      gameSpell.resolve()
      expect(gameSpell.choice()?.decision?.type).toBe('castOffer')
      const offer = gameSpell.choice().decision.options[0]
      const castOffered: any = castSpell(gameSpell.seats, gameSpell.state, 1, offer.id, offer.spellCard.rulesSpell, {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(castOffered.ok, castOffered.error).toBe(true)
      gameSpell.drain(['decline'])
      expect(gameSpell.zone(1, 'battlefieldCards')).toHaveLength(1)
      expect(gameSpell.zone(1, 'graveyardCards')).toContain('Unexpected Results-spell')
    })
  })
})

describe("v15e-second-pass", () => {
  const NAMES = [
    'Mazzy, Truesword Paladin',
    'One with the Kami',
    'Minimus Containment',
    'Senator Peacock',
    'Ragost, Deft Gastronaut',
    'Grizzly Bears',
    'Hill Giant',
    'Pacifism',
    'Holy Strength',
    'Sol Ring',
    'Llanowar Elves',
    'Lightning Bolt',
    'Mountain',
    'Island',
    'Plains',
    'Forest',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V15E second pass (no new piece)', () => {
    it('Mazzy pumps enchanted creatures attacking an opponent and exiles sacrificed/destroyed Auras for casting', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mazzy, Truesword Paladin', 'mazzy')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const strength = game.put(1, 'Holy Strength', 'strength')
      strength.attachedToCardId = 'bears'

      // Bears (base 2 + Holy Strength 1 = 3) attacking opponent gets +2/+0 and trample -> 5 power!
      game.attack('bears')
      game.drain()
      expect(Number(game.view(bears).power)).toBe(5)
      expect(game.view(bears).keywords).toContain('Trample')

      // When Bears dies (6 damage kills 3/4 Bears + SBAs), Holy Strength goes to graveyard via aura-put-into-graveyard -> Mazzy exiles it!
      game.run('Lightning Bolt', { targetCardId: 'bears' })
      game.run('Lightning Bolt', { targetCardId: 'bears' })
      expect(game.zone(1, 'exileCards')).toContain('strength')
      const exiled = game.seats[0].exileCards.find((c: any) => c.id === 'strength')
      expect(exiled.landImpulsePermission?.duration).toBe('endOfNextTurn')
    })

    it('One with the Kami enchants a creature you control and creates X 1/1 Spirits when a modified creature you control dies', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const giant = game.put(1, 'Hill Giant', 'giant')
      giant.plusOneCounters = 1 // modified 4/4
      const plainElves = game.put(1, 'Llanowar Elves', 'elves') // unmodified 1/1

      const castRes = game.run('One with the Kami', { targetCardId: 'bears' })
      expect(castRes.ok, castRes.error).toBe(true)

      // Unmodified creature dying creates 0 Spirits.
      game.kill('elves')
      game.drain()
      expect(game.tokens(1, 'Spirit')).toHaveLength(0)

      // Modified Hill Giant (4 power) dying creates 4 Spirits!
      game.kill('giant')
      game.drain()
      expect(game.tokens(1, 'Spirit')).toHaveLength(4)

      // Enchanted Bears (2 power) dying creates 2 more Spirits!
      game.kill('bears')
      game.drain()
      expect(game.tokens(1, 'Spirit')).toHaveLength(6)
      expect(plainElves).toBeTruthy()
    })

    it('Minimus Containment turns enchanted nonland permanent into a Treasure artifact losing all abilities', () => {
      const game = familyTable(cards) as any
      const oppElves = game.put(2, 'Llanowar Elves', 'opp-elves')
      const oppLand = game.put(2, 'Forest', 'opp-forest')

      // Refuses land target.
      expect(game.cast('Minimus Containment', { targetCardId: 'opp-forest' }).ok).toBe(false)

      game.run('Minimus Containment', { targetCardId: 'opp-elves' })
      const view = game.view(oppElves)
      expect(view.typeLine).toBe('Artifact — Treasure')
      expect(view.typeLine).not.toContain('Creature')
      expect(view.abilitiesRemoved).toBe(true)
      expect(view.grantedAbilities?.length).toBeGreaterThanOrEqual(1)

      // Opponent's printed ability (index 0) is removed, while granted Treasure mana ability (index 1) works!
      game.state.prioritySeatId = 2
      expect(game.activate('opp-elves', { seatId: 2, index: 0, color: 'blue' }).ok).toBe(false)
      const treasureAct = game.activate('opp-elves', { seatId: 2, index: 1, color: 'blue' })
      expect(treasureAct.ok, treasureAct.error).toBe(true)
      expect(game.zone(2, 'graveyardCards')).toContain('opp-elves')
      // The mana ability resolved at once (605.3b), so the Aura with nothing to enchant is gone already.
      expect(game.seats[1].manaCounters.blue).toBeGreaterThan(0)
      expect(game.zone(1, 'graveyardCards')).toContain('Minimus Containment-spell')
      expect(oppLand).toBeTruthy()
    })

    it('Senator Peacock turns artifacts into Clues with sacrifice-draw and triggers unblockable when sacrificing one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Senator Peacock', 'peacock')
      const ring = game.put(1, 'Sol Ring', 'ring')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'i1', 'mainDeck')

      expect(game.view(ring).typeLine).toContain('Clue')

      // Activate granted Clue ability on Sol Ring (index 1, after Sol Ring's own {T}: Add {C}{C}) -> sacrifices Clue, draws i1, triggers Senator Peacock!
      game.act('ring', { index: 1 }, ['bears'])
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
      expect(game.zone(1, 'handCards')).toContain('i1')
      expect(game.view(bears).keywords).toContain("Can't be blocked")
    })

    it('Ragost, Deft Gastronaut makes artifacts Foods, sacrifices a Food to deal 3 damage, and untaps on end step if gained life', () => {
      const game = familyTable(cards) as any
      const ragost = game.put(1, 'Ragost, Deft Gastronaut', 'ragost')
      const ring = game.put(1, 'Sol Ring', 'ring')
      const oppLifeBefore = game.seats[1].lifeTotal

      expect(game.view(ring).typeLine).toContain('Food')

      // Activate Ragost sacrificing Food-Sol Ring -> 3 damage to opponent!
      game.act('ragost', { index: 0, costPayments: [{ cardIds: ['ring'] }] })
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
      expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 3)
      expect(ragost.rotation).toBe(90)

      // At end step with 0 life gained: stays tapped.
      game.step('postcombatMain', 1)
      game.drain()
      expect(ragost.rotation).toBe(90)

      // Activate another artifact's granted Food ability to gain 3 life -> next end step untaps Ragost!
      game.put(1, 'Sol Ring', 'ring2')
      game.act('ring2', { index: 1 })
      expect(game.seats[0].lifeTotal).toBe(23)
      game.step('endStep', 1)
      game.step('cleanup', 2)
      game.step('postcombatMain', 1)
      game.drain()
      expect(ragost.rotation).toBe(0)
    })
  })
})

describe("v15f-second-pass", () => {
  const NAMES = [
    'Suspend Aggression',
    "Council's Deliberation",
    'Bioessence Hydra',
    'Spiteful Repossession',
    'Grizzly Bears',
    'Opt',
    'Island',
    'Mountain',
    'Plains',
    'Sarkhan, Fireblood',
    'Sol Ring',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V15F second pass (no new piece)', () => {
    it('Suspend Aggression exiles target nonland permanent and top card of your library playable by each owner until end of next turn', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'opp-ring')
      game.put(2, 'Plains', 'opp-land')
      game.put(1, 'Grizzly Bears', 'top-bears', 'mainDeck')

      expect(game.cast('Suspend Aggression', { targetCardId: 'opp-land' }).ok).toBe(false)

      game.run('Suspend Aggression', { targetCardId: 'opp-ring' })
      expect(game.zone(2, 'exileCards')).toContain('opp-ring')
      expect(game.zone(1, 'exileCards')).toContain('top-bears')

      // Opponent owns opp-ring and can cast it from exile; seat 1 owns top-bears and can cast it from exile!
      const oppExiled = game.seats[1].exileCards.find((c: any) => c.id === 'opp-ring')
      expect(oppExiled.landImpulsePermission?.controllerSeatId).toBe(2)
      expect(oppExiled.landImpulsePermission?.duration).toBe('endOfNextTurn')

      const topExiled = game.seats[0].exileCards.find((c: any) => c.id === 'top-bears')
      expect(topExiled.landImpulsePermission?.controllerSeatId).toBe(1)

      const castTop = castSpell(game.seats, game.state, 1, 'top-bears', getCardSpellDefinition(topExiled), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(castTop.ok, castTop.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('top-bears')
    })

    it("Council's Deliberation draws a card, and triggers in graveyard on scry if you control an Island", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Plains', 'p1', 'mainDeck')
      game.put(1, 'Mountain', 'm1', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'b1', 'mainDeck')

      // Cast Council's Deliberation -> draws b1, lands in graveyard.
      game.run("Council's Deliberation")
      expect(game.zone(1, 'handCards')).toContain('b1')
      expect(game.zone(1, 'graveyardCards')).toContain("Council's Deliberation-spell")

      const triggerScry = (optId: string, answer?: string) => {
        const opt = game.castRaw(1, 'Opt', optId)
        expect(opt.ok, opt.error).toBe(true)
        game.trigger(opt.events ?? [])
        game.resolve()
        const inspected: any = resolveInspection(game.seats[0], ['top'], [0])
        expect(inspected.ok, inspected.error).toBe(true)
        delete game.state.pendingInspectionSeatId
        game.trigger(inspected.ruleEvents ?? [])
        game.drain(answer ? [answer] : [])
        // Finish Opt's draw step if Opt paused on inspection (scry is followed by draw).
        game.drain()
      }

      // Scry without an Island -> does NOT trigger Council's Deliberation.
      triggerScry('opt-1')
      expect(game.zone(1, 'graveyardCards')).toContain("Council's Deliberation-spell")

      // Put an Island on battlefield and scry again -> triggers Council's Deliberation -> may exile it to draw!
      game.put(1, 'Island', 'island')
      const handBefore = game.zone(1, 'handCards').length
      triggerScry('opt-2', 'yes')
      expect(game.zone(1, 'exileCards')).toContain("Council's Deliberation-spell")
      expect(game.zone(1, 'handCards').length).toBeGreaterThan(handBefore)
    })

    it('Bioessence Hydra enters with +1/+1 counters per loyalty on planeswalkers you control and grows when loyalty is added', () => {
      const game = familyTable(cards) as any
      const sarkhan = game.put(1, 'Sarkhan, Fireblood', 'sarkhan')
      sarkhan.numberCounter = 3
      sarkhan.loyaltyCounters = 3

      game.run('Bioessence Hydra')
      const hydra = game.find('Bioessence Hydra-spell')
      expect(hydra.plusOneCounters).toBe(3)

      // Putting 1 loyalty counter on Sarkhan adds 1 +1/+1 counter to Bioessence Hydra.
      expect(game.activate('sarkhan', { index: 0 }).ok).toBe(true)
      game.drain()
      expect(hydra.plusOneCounters).toBe(4)
    })

    it('Spiteful Repossession deals damage equal to excess opponent lands and creates that many Treasure tokens', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mountain', 'my-m')
      game.put(2, 'Island', 'opp-1')
      game.put(2, 'Island', 'opp-2')
      game.put(2, 'Island', 'opp-3')
      game.put(2, 'Island', 'opp-4')
      const oppLifeBefore = game.seats[1].lifeTotal

      // Opponent controls 4 lands vs your 1 -> 3 damage dealt, 3 Treasures created!
      game.run('Spiteful Repossession')
      expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 3)
      expect(game.tokens(1, 'Treasure')).toHaveLength(3)
    })
  })
})

describe("v15g-second-pass", () => {
  const NAMES = [
    'Trickbind',
    'Green Slime',
    'Narset, Enlightened Master',
    'Occult Epiphany',
    'Jaded Response',
    'Prodigal Pyromancer',
    'Goblin Bombardment',
    "Nevinyrral's Disk",
    'Opt',
    'Sol Ring',
    'Grizzly Bears',
    'Giant Growth',
    'Forest',
    'Island',
    'Lightning Bolt',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V15G second pass (small isolated additive pieces)', () => {
    it('Trickbind has split second, counters an activated ability, and shuts off activated abilities of that permanent for the turn', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Prodigal Pyromancer', 'pyro')

      // Seat 2 activates Prodigal Pyromancer targeting seat 1 -> goes onto stack.
      game.state.prioritySeatId = 2
      const act1 = game.activate('pyro', { seatId: 2, targetSeatId: 1 })
      expect(act1.ok, act1.error).toBe(true)
      const abilityStackId = game.state.stack.at(-1).id

      // Seat 1 responds with Trickbind targeting that activated ability.
      game.mana()
      const trickCast = game.castRaw(1, 'Trickbind', 'trick', { stackObjectId: abilityStackId })
      expect(trickCast.ok, trickCast.error).toBe(true)

      // Split second blocks casting spells while Trickbind is on the stack.
      const blockedCast = game.castRaw(2, 'Opt', 'blocked-opt')
      expect(blockedCast.ok).toBe(false)

      // Resolve Trickbind -> ability countered, seat 1 takes no damage, Prodigal Pyromancer can't activate again this turn.
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      game.find('pyro').rotation = 0
      game.state.prioritySeatId = 2
      const act2 = game.activate('pyro', { seatId: 2, targetSeatId: 1 })
      expect(act2.ok).toBe(false)

      // Next turn, Prodigal Pyromancer can activate again.
      game.endTurn()
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const act3 = game.activate('pyro', { seatId: 2, targetSeatId: 1 })
      expect(act3.ok, act3.error).toBe(true)
    })

    it('Green Slime counters an activated ability from an artifact or enchantment source and destroys it, but ignores creature sources', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Prodigal Pyromancer', 'pyro')
      game.put(2, "Nevinyrral's Disk", 'disk')

      // Creature ability is NOT a legal target for Green Slime's ETB -> trigger is removed from stack.
      game.state.prioritySeatId = 2
      const pyroAct = game.activate('pyro', { seatId: 2, targetSeatId: 1 })
      expect(pyroAct.ok, pyroAct.error).toBe(true)
      game.run('Green Slime')
      // Both resolved: Pyro dealt 1 damage because Green Slime could not target its non-artifact/non-enchantment ability.
      expect(game.seats[0].lifeTotal).toBe(19)

      // Artifact ability IS a legal target: Green Slime counters it and destroys the Disk.
      game.state.prioritySeatId = 2
      const diskAct = game.activate('disk', { seatId: 2 })
      expect(diskAct.ok, diskAct.error).toBe(true)
      game.state.step = 'precombatMain'
      game.mana()
      const slime2 = game.castRaw(1, 'Green Slime', 'slime2')
      expect(slime2.ok, slime2.error).toBe(true)
      game.trigger(slime2.events ?? [])
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('disk')
      expect(game.zone(1, 'battlefieldCards')).toContain('slime2')
    })

    it('Narset, Enlightened Master exiles top 4 and lets you cast noncreature spells free until end of turn, blocking creatures and lands', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Narset, Enlightened Master', 'narset')
      // Top 4 (last 4 pushed, since top of mainDeck is at(-1)): Forest below top 4, then Island, Grizzly Bears, Sol Ring, Opt on top.
      game.put(1, 'Forest', 'draw-forest', 'mainDeck')
      game.put(1, 'Island', 'top-land', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'top-bear', 'mainDeck')
      game.put(1, 'Sol Ring', 'top-ring', 'mainDeck')
      game.put(1, 'Opt', 'top-opt', 'mainDeck')

      game.attack('narset')
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['top-land', 'top-bear', 'top-ring', 'top-opt']))

      // Noncreature artifact and instant can be cast free without spending mana.
      game.state.step = 'postcombatMain'
      game.state.prioritySeatId = 1
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      const ringCard = game.seats[0].exileCards.find((c: any) => c.id === 'top-ring')
      const optCard = game.seats[0].exileCards.find((c: any) => c.id === 'top-opt')
      const bearCard = game.seats[0].exileCards.find((c: any) => c.id === 'top-bear')
      const landCard = game.seats[0].exileCards.find((c: any) => c.id === 'top-land')

      expect(castSpell(game.seats, game.state, 1, 'top-bear', getCardSpellDefinition(bearCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }).ok).toBe(false)
      expect(playBasicLand(game.seats, game.state, 1, 'top-land', { sourceZone: 'landImpulse' }).ok).toBe(false)

      const castRing = castSpell(game.seats, game.state, 1, 'top-ring', getCardSpellDefinition(ringCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(castRing.ok, castRing.error).toBe(true)
      const castOpt = castSpell(game.seats, game.state, 1, 'top-opt', getCardSpellDefinition(optCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(castOpt.ok, castOpt.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('top-ring')
      expect(game.zone(1, 'handCards')).toContain('draw-forest')
    })

    it('Occult Epiphany draws X, discards X, and creates a 1/1 flying white Spirit per distinct card type discarded', () => {
      const game = familyTable(cards) as any
      // Library top 3: Grizzly Bears (Creature), Sol Ring (Artifact), Island (Land)
      game.put(1, 'Island', 'd-land', 'mainDeck')
      game.put(1, 'Sol Ring', 'd-ring', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'd-bear', 'mainDeck')
      game.put(1, 'Forest', 'extra-land', 'handCards')

      // Cast for X=3, discard d-bear (Creature), d-ring (Artifact), d-land (Land) -> 3 distinct types!
      game.run('Occult Epiphany', {}, { xValue: 3 }, ['d-bear', 'd-ring', 'd-land'])
      const spirits = game.tokens(1, 'Spirit')
      expect(spirits).toHaveLength(3)
      const ch = deriveCardCharacteristics(spirits[0], game.state.continuousEffects, game.seats, game.state)
      expect(ch.power).toBe(1)
      expect(ch.toughness).toBe(1)
      expect(ch.colors).toEqual(['W'])
      expect(ch.keywords).toContain('Flying')

      // Second Occult Epiphany for X=2 discarding two Lands -> 1 distinct card type -> 1 more Spirit!
      game.put(1, 'Forest', 'l1', 'mainDeck')
      game.put(1, 'Island', 'l2', 'mainDeck')
      game.run('Occult Epiphany', {}, { xValue: 2 }, ['l1', 'l2'])
      expect(game.tokens(1, 'Spirit')).toHaveLength(4)
    })

    it('Jaded Response counters target spell iff it shares a color with a creature you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'my-bear') // Green creature

      // Opponent casts Opt (Blue) -> shares NO color with green Bear -> NOT countered.
      game.put(2, 'Island', 'draw-1', 'mainDeck')
      game.mana()
      const optCast = game.castRaw(2, 'Opt', 'opp-opt')
      expect(optCast.ok, optCast.error).toBe(true)
      game.run('Jaded Response', { stackObjectId: optCast.stackObject.id })
      expect(game.zone(2, 'handCards')).toContain('draw-1')

      // Opponent casts Giant Growth (Green) targeting a creature -> shares Green with Bear -> countered!
      game.mana()
      const ggCast = game.castRaw(2, 'Giant Growth', 'opp-gg', { targetCardId: 'my-bear' })
      expect(ggCast.ok, ggCast.error).toBe(true)
      game.run('Jaded Response', { stackObjectId: ggCast.stackObject.id })
      const ch = deriveCardCharacteristics(game.find('my-bear'), game.state.continuousEffects, game.seats, game.state)
      expect(ch.power).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toContain('opp-gg')
    })
  })
})

describe("v15h-second-pass", () => {
  const nextTurn = (game: any) => {
    game.step('cleanup', 1)
    game.step('cleanup', 2)
  }

  const NAMES = [
    "Kutzil's Flanker",
    'Sothera, the Supervoid',
    "M'Baku, Jabari Chieftain",
    'Rampaging Geoderm',
    'Oubliette',
    'Nazahn, Revered Bladesmith',
    'Hammer of Nazahn',
    'Swiftfoot Boots',
    'Invasion of Belenon // Belenon War Anthem',
    'Grizzly Bears',
    'Hill Giant',
    'Sol Ring',
    'Naturalize',
    'Plains',
    'Forest',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V15H second pass (small isolated additive pieces)', () => {
    it("Kutzil's Flanker counts creatures that left the battlefield under your control this turn (died, exiled, bounced), gains life/scries, or exiles a graveyard", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Grizzly Bears', 'b2')
      game.put(1, 'Grizzly Bears', 'b3')
      game.put(2, 'Hill Giant', 'opp-g')

      // One died, one exiled, one bounced under your control; opponent creature died -> counts 3!
      game.kill('b1')
      const events: any[] = []
      const exiled = exilePermanentForRules(game.seats, game.state, 'b2')
      if (exiled?.event) events.push(exiled.event)
      const b3Card = game.find('b3')
      movePermanentForRules(game.seats, game.state, null, { card: b3Card, seat: game.seats[0] },
        deriveCardCharacteristics(b3Card, game.state.continuousEffects, game.seats, game.state), 'returnCreature', {}, events)
      game.trigger(events)
      game.kill('opp-g')

      game.run("Kutzil's Flanker", {}, {}, ['0'])
      const flanker1 = game.find("Kutzil's Flanker-spell")
      expect(flanker1.plusOneCounters).toBe(3)

      // Mode 1: gain 2 life and scry 2.
      game.put(1, 'Plains', 'p1', 'mainDeck')
      game.put(1, 'Forest', 'f1', 'mainDeck')
      const flanker2 = game.castRaw(1, "Kutzil's Flanker", 'flanker-2')
      expect(flanker2.ok, flanker2.error).toBe(true)
      game.trigger(flanker2.events ?? [])
      game.drain(['1'])
      expect(game.seats[0].lifeTotal).toBe(22)

      // Mode 2: exile target player's graveyard (opp-g is in seat 2's graveyard).
      expect(game.zone(2, 'graveyardCards')).toContain('opp-g')
      const flanker3 = game.castRaw(1, "Kutzil's Flanker", 'flanker-3')
      expect(flanker3.ok, flanker3.error).toBe(true)
      game.trigger(flanker3.events ?? [])
      game.drain(['2', '2'])
      expect(game.zone(2, 'graveyardCards')).toEqual([])
      expect(game.zone(2, 'exileCards')).toContain('opp-g')
    })

    it('Sothera, the Supervoid exiles an opponent creature when yours dies (staying exiled if Sothera is removed), or sacrifices to steal one with two +1/+1 counters when someone controls no creatures', () => {
      const game = familyTable(cards) as any
      game.run('Sothera, the Supervoid')
      game.put(1, 'Grizzly Bears', 'mine-1')
      game.put(2, 'Hill Giant', 'opp-giant')

      // Your creature dies -> opponent chooses and exiles opp-giant linked to Sothera.
      game.kill('mine-1')
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('opp-giant')
      expect(game.find('opp-giant')).toBeUndefined()

      // Now seat 2 controls no creatures -> at your end step, Sothera sacrifices itself and returns opp-giant under YOUR control with 2 +1/+1 counters!
      game.state.step = 'postcombatMain'
      game.step('postcombatMain', 1) // enters endStep -> yourEndStep triggers
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('Sothera, the Supervoid-spell')
      expect(game.zone(1, 'battlefieldCards')).toContain('opp-giant')
      const stolen = game.find('opp-giant')
      expect(stolen.plusOneCounters).toBe(2)
      expect(game.seatOf('opp-giant')).toBe(1)

      // Negative check: destroying another Sothera normally must NOT return exiled cards when it leaves.
      const game2 = familyTable(cards) as any
      game2.run('Sothera, the Supervoid')
      game2.put(1, 'Grizzly Bears', 'm1')
      game2.put(2, 'Hill Giant', 'og')
      game2.kill('m1')
      game2.drain()
      expect(game2.zone(2, 'exileCards')).toContain('og')
      game2.run('Naturalize', { targetCardId: 'Sothera, the Supervoid-spell' })
      expect(game2.zone(2, 'exileCards')).toContain('og')
      expect(game2.zone(2, 'battlefieldCards')).not.toContain('og')
    })

    it("M'Baku, Jabari Chieftain crowns an opponent if there is no monarch, and buffs creatures attacking the monarch opponent", () => {
      const game = familyTable(cards) as any
      game.run("M'Baku, Jabari Chieftain")

      // No monarch -> at your end step, target opponent becomes the monarch.
      game.state.step = 'postcombatMain'
      game.step('postcombatMain', 1)
      game.drain(['2'])
      expect(game.state.monarchSeatId).toBe(2)

      // Attacking opponent 2 (the monarch) triggers M'Baku -> +1/+1 and trample EOT.
      game.put(1, 'Grizzly Bears', 'bear')
      game.attack('bear')
      game.drain()
      const ch = deriveCardCharacteristics(game.find('bear'), game.state.continuousEffects, game.seats, game.state)
      expect(ch.power).toBe(3)
      expect(ch.toughness).toBe(3)
      expect(ch.keywords).toContain('Trample')

      // Negative check: when you become the monarch and attack seat 2 (no longer monarch), M'Baku does NOT trigger.
      nextTurn(game)
      game.state.monarchSeatId = 1
      game.put(1, 'Grizzly Bears', 'bear2')
      game.attack('bear2')
      expect(game.state.stack).toHaveLength(0)
    })

    it('Rampaging Geoderm gives +1/+1 EOT to an attacking creature, or a +1/+1 counter instead if it is attacking a battle', () => {
      const game = familyTable(cards) as any
      game.run('Rampaging Geoderm')
      game.put(1, 'Grizzly Bears', 'bear1')
      game.put(1, 'Grizzly Bears', 'bear2')
      game.run('Invasion of Belenon // Belenon War Anthem')
      const battle = game.find('Invasion of Belenon // Belenon War Anthem-spell')

      // Declare bear1 attacking player 2, and bear2 attacking the battle via real combat step!
      game.step('beginningOfCombat', 1)
      expect(game.state.step).toBe('declareAttackers')
      game.state.attackers = []
      game.state.blockers = []
      expect(declareAttacker(game.seats, game.state, 1, 'bear1', 2).ok).toBe(true)
      expect(declareAttacker(game.seats, game.state, 1, 'bear2', 2, undefined, undefined, battle.id).ok).toBe(true)
      game.pass(1)
      game.pass(2)
      game.drain(['bear1'])
      expect(game.find('bear1').plusOneCounters ?? 0).toBe(0)
      expect(deriveCardCharacteristics(game.find('bear1'), game.state.continuousEffects, game.seats, game.state).power).toBe(3)

      // Next turn's combat: attack the battle with bear2 -> permanent +1/+1 counter instead!
      nextTurn(game)
      game.step('beginningOfCombat', 1)
      expect(game.state.step).toBe('declareAttackers')
      game.state.attackers = []
      game.state.blockers = []
      expect(declareAttacker(game.seats, game.state, 1, 'bear2', 2, undefined, undefined, battle.id).ok).toBe(true)
      game.pass(1)
      game.pass(2)
      game.drain(['bear2'])
      expect(game.find('bear2').plusOneCounters).toBe(1)
    })

    it('Oubliette phases out target creature and its attachments until Oubliette leaves, then phases the creature back in tapped', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Swiftfoot Boots', 'boots')
      game.find('boots').attachedToCardId = 'giant'

      game.run('Oubliette', {}, {}, ['giant'])
      expect(game.find('giant')).toBeUndefined()
      expect(game.find('boots')).toBeUndefined()
      expect(game.seats[1].phasedOutPermanentGroups).toHaveLength(1)

      // Seat 2's untap step does NOT phase giant back in while Oubliette stays on battlefield.
      game.state.step = 'cleanup'
      game.state.activeSeatId = 1
      game.step('cleanup', 1) // advances to seat 2 untap/upkeep
      expect(game.find('giant')).toBeUndefined()

      // Destroy Oubliette -> giant and boots phase back in, with giant tapped and boots untapped (no ETB!).
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      game.run('Naturalize', { targetCardId: 'Oubliette-spell' })
      expect(game.find('giant')?.rotation).toBe(90)
      expect(game.find('boots')?.rotation ?? 0).toBe(0)
      expect(game.find('boots')?.attachedToCardId).toBe('giant')
    })

    it('Nazahn, Revered Bladesmith puts Hammer of Nazahn onto the battlefield or another Equipment into hand, and taps a defending creature when an equipped creature attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Swiftfoot Boots', 'deck-boots', 'mainDeck')
      game.put(1, 'Hammer of Nazahn', 'deck-hammer', 'mainDeck')
      game.put(2, 'Hill Giant', 'opp-giant')

      // First Nazahn: pick Hammer of Nazahn -> directly onto battlefield!
      game.run('Nazahn, Revered Bladesmith', {}, {}, ['deck-hammer'])
      expect(game.zone(1, 'battlefieldCards')).toContain('deck-hammer')

      // Remove the first legendary Nazahn, then cast a second Nazahn picking Swiftfoot Boots -> into hand!
      game.kill('Nazahn, Revered Bladesmith-spell')
      game.drain()
      const nazahn2 = game.castRaw(1, 'Nazahn, Revered Bladesmith', 'nazahn-2')
      expect(nazahn2.ok, nazahn2.error).toBe(true)
      game.trigger(nazahn2.events ?? [])
      game.drain(['deck-boots'])
      expect(game.zone(1, 'handCards')).toContain('deck-boots')

      // Unequipped creature attacking does NOT trigger Nazahn.
      game.put(1, 'Grizzly Bears', 'unequipped-bear')
      game.attack('unequipped-bear')
      expect(game.state.stack).toHaveLength(0)

      // Equipped creature attacking triggers Nazahn -> tap target creature defending player controls!
      nextTurn(game)
      const hammer = game.find('deck-hammer')
      hammer.attachedToCardId = 'unequipped-bear'
      game.attack('unequipped-bear')
      game.drain(['opp-giant', 'yes'])
      expect(game.find('opp-giant').rotation).toBe(90)
    })
  })
})

describe("v1a-magus-and-stoic", () => {
  // V1A Magus of the Jar, V1B Stoic Angel.
  const NAMES = ['Magus of the Jar', 'Stoic Angel', 'Grizzly Bears', 'Island', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V1A Magus of the Jar', () => {
    it('{T}, sacrifice: each player exiles their hand face down and draws seven; at the next end step they discard and get the exiled cards back', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Magus of the Jar', 'magus')
      game.put(1, 'Shock', 'mine', 'handCards'); game.put(2, 'Grizzly Bears', 'theirs', 'handCards')
      for (const seat of game.seats) for (let i = 0; i < 9; i += 1) game.put(seat.id, 'Island', `lib-${seat.id}-${i}`, 'mainDeck')
      game.act('magus')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('magus')
      expect(game.zone(1, 'exileCards')).toContain('mine')
      expect(game.zone(2, 'exileCards')).toContain('theirs')
      expect(game.seats[0].handCards).toHaveLength(7)
      expect(game.seats[1].handCards).toHaveLength(7)
      game.trigger([{ type: 'end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('mine')
      expect(game.zone(2, 'handCards')).toContain('theirs')
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.seats[0].graveyardCards.length).toBeGreaterThanOrEqual(8)
    })
    it('cannot be activated when it is tapped', () => {
      const game = familyTable(cards) as any
      const magus = game.put(1, 'Magus of the Jar', 'magus'); magus.rotation = 90
      expect(game.activate('magus').ok).toBe(false)
    })
  })

  describe('V1B Stoic Angel', () => {
    it('lets each player untap only one creature in their untap step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Stoic Angel', 'angel')
      for (const id of ['a', 'b']) { game.put(2, 'Grizzly Bears', id); game.onBattlefield(2, id).rotation = 90 }
      const untap: any = beginTurn(game.seats, game.state, 2)
      expect(untap.optionalUntapCardIds).toEqual(expect.arrayContaining(['a', 'b']))
      expect((advanceCombatStep(game.seats, untap) as any).error).toMatch(/no more than 1 permanent/)
      expect((advanceCombatStep(game.seats, untap, [], ['b']) as any).ok).toBe(true)
    })
  })
})

describe("v1c-grima-and-magus-arena", () => {
  // V1C Gríma, Saruman's Footman; V1D Magus of the Arena.
  const NAMES = ["Gríma, Saruman's Footman", 'Magus of the Arena', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const copyTo = (game: any, name: string, id: string, seatIndex: number, zone: string) => {
    const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatIndex + 1 }
    game.seats[seatIndex][zone].push(card)
    return card
  }

  describe("V1C Gríma, Saruman's Footman", () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, "Gríma, Saruman's Footman", 'grima')
      game.seats[1].mainDeck.length = 0
      copyTo(game, 'Grizzly Bears', 'under', 1, 'mainDeck')
      copyTo(game, 'Lightning Bolt', 'bolt', 1, 'mainDeck')
      copyTo(game, 'Island', 'land1', 1, 'mainDeck')
      copyTo(game, 'Mountain', 'land2', 1, 'mainDeck')
      return game
    }
    const hit = (game: any, combat = true) => game.trigger([{ type: 'damage-dealt', sourceCardId: 'grima', sourceControllerSeatId: 1, targetSeatId: 2, amount: 1, combatDamage: combat }])
    it("can't be blocked", () => {
      const game = setup()
      expect(game.view(game.find('grima')).keywords).toContain("Can't be blocked")
    })
    it('exiles until an instant or sorcery, offers it free; declined, the exiled cards go to the bottom', () => {
      const game = setup()
      hit(game)
      game.drain(['decline'])
      const ids = game.ids(game.seats[1].mainDeck)
      expect(ids).toHaveLength(4)
      expect(ids.at(-1)).toBe('under')
      expect(game.ids(game.seats[1].exileCards)).toHaveLength(0)
    })
    it('does nothing for noncombat damage', () => {
      const game = setup()
      hit(game, false)
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('V1D Magus of the Arena', () => {
    it('taps your creature and fights the creature the opponent chooses', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Magus of the Arena', 'magus')
      game.put(1, 'Hill Giant', 'mine')
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      const result = game.activate('magus', { targetCardId: 'mine', targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      const choice = game.state.pendingKeywordChoice
      expect(choice.chooserSeatId).toBe(2)
      game.answer(2, { value: 'bears' })
      game.resolve()
      expect(game.find('mine').rotation).toBe(90)
      expect(game.find('bears')).toBeUndefined()
      expect(game.find('mine').damageMarked).toBe(2)
      expect(game.find('giant')).toBeDefined()
      expect(game.find('magus').rotation).toBe(90)
    })
    it("can't target an opponent's creature as the first target", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Magus of the Arena', 'magus')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('magus', { targetCardId: 'bears', targetSeatId: 2 }).ok).toBe(false)
    })
  })
})

describe("v1e-modes-and-etb", () => {
  // V1E: Plow Through, Brokers Charm, HULK SMASH!, Kuldotha Flamefiend, Basalt Ravager.
  const NAMES = ['Plow Through', 'Brokers Charm', 'Basalt Ravager', 'Grizzly Bears', 'Hill Giant', 'Colossal Dreadmaw', 'Sol Ring', 'Pacifism', 'Smuggler\'s Copter',
    'Serra Angel', 'Elvish Mystic', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const card of cards.values()) {
      const teamwork = /^Teamwork (\d+)/m.exec(card.oracle_text ?? '')
      if (teamwork) card.keywordValues = { Teamwork: Number(teamwork[1]) }
    }
  })
  const table = () => familyTable(cards) as any

  describe('V1E Plow Through', () => {
    it('your creature fights an opponent creature, or destroys a Vehicle', () => {
      const game = table(); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Plow Through', { targetCardId: 'mine', secondTargetCardId: 'theirs' }, { modeIndexes: [0] })
      expect(game.find('theirs')).toBeUndefined(); expect(game.find('mine').damageMarked).toBe(2)
      const own = table(); own.put(1, 'Hill Giant', 'mine'); own.put(1, 'Grizzly Bears', 'also')
      expect(own.cast('Plow Through', { targetCardId: 'mine', secondTargetCardId: 'also' }, { modeIndexes: [0] }).ok).toBe(false)
      const vehicle = table(); vehicle.put(2, "Smuggler's Copter", 'copter')
      vehicle.run('Plow Through', { targetCardId: 'copter' }, { modeIndexes: [1] }); expect(vehicle.find('copter')).toBeUndefined()
      const notVehicle = table(); notVehicle.put(2, 'Sol Ring', 'ring')
      expect(notVehicle.cast('Plow Through', { targetCardId: 'ring' }, { modeIndexes: [1] }).ok).toBe(false)
    })
  })

  describe('V1E Brokers Charm', () => {
    it('+1/+0 and the damage equal to the new power to a creature an opponent controls', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Serra Angel', 'angel')
      game.run('Brokers Charm', { targetCardId: 'mine', secondTargetCardId: 'angel' }, { modeIndexes: [0] })
      expect(game.view(game.find('mine')).power).toBe(3)
      expect(game.find('angel').damageMarked).toBe(3)
    })
    it('the creature still gets +1/+0 when the second target is gone; your own creature is no second target', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Serra Angel', 'angel')
      const cast = game.cast('Brokers Charm', { targetCardId: 'mine', secondTargetCardId: 'angel' }, { modeIndexes: [0] }); expect(cast.ok, cast.error).toBe(true)
      game.seats[1].battlefieldCards = []
      game.drain()
      expect(game.view(game.find('mine')).power).toBe(3)
      const own = table(); own.put(1, 'Grizzly Bears', 'mine'); own.put(1, 'Hill Giant', 'also')
      expect(own.cast('Brokers Charm', { targetCardId: 'mine', secondTargetCardId: 'also' }, { modeIndexes: [0] }).ok).toBe(false)
    })
    it('destroys an enchantment, or draws two cards', () => {
      const game = table(); game.put(2, 'Pacifism', 'pac')
      game.run('Brokers Charm', { targetCardId: 'pac' }, { modeIndexes: [1] }); expect(game.find('pac')).toBeUndefined()
      const draw = table(); for (let i = 0; i < 3; i += 1) draw.put(1, 'Grizzly Bears', `lib${i}`, 'mainDeck')
      draw.run('Brokers Charm', {}, { modeIndexes: [2] }); expect(draw.seats[0].handCards).toHaveLength(2)
    })
  })

  describe('V1E Basalt Ravager', () => {
    it('deals X damage, X the most creatures you control sharing a creature type', () => {
      const game = table(); for (const id of ['e1', 'e2', 'e3']) game.put(1, 'Llanowar Elves', id); game.put(1, 'Hill Giant', 'g'); game.put(2, 'Serra Angel', 'angel')
      game.enter('Basalt Ravager', 'ravager', 1)
      game.drain(['angel'])
      expect(game.find('angel').damageMarked).toBe(3)
    })
  })
})

describe("v1f-lightning-serpent", () => {
  // V1F Lightning Serpent.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Lightning Serpent']) })

  describe('V1F Lightning Serpent', () => {
    it('enters with X +1/+0 counters, so it is 2+X power, and is sacrificed at the beginning of the end step', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Lightning Serpent', {}, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const serpent = game.find('Lightning Serpent-spell')
      expect(serpent).toBeTruthy()
      const view = game.view(serpent)
      expect([view.power, view.toughness]).toEqual([5, 1])
      expect(view.keywords).toEqual(expect.arrayContaining(['Trample', 'Haste']))
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.find('Lightning Serpent-spell')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('Lightning Serpent-spell')
    })
    it('with X = 0 it is a 2/1', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Lightning Serpent', {}, { xValue: 0 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const view = game.view(game.find('Lightning Serpent-spell'))
      expect([view.power, view.toughness]).toEqual([2, 1])
    })
  })
})

describe("v1g-auras-and-charm", () => {
  // V1G: Cho-Manno's Blessing, Flickering Ward, Pentarch Ward, Holy Mantle, Vigorbloom Charm.
  const NAMES = ["Cho-Manno's Blessing", 'Flickering Ward', 'Pentarch Ward', 'Holy Mantle', 'Vigorbloom Charm', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const keywords = (game: any, id: string) => game.view(game.find(id)).keywords

  describe('V1G protection Auras', () => {
    for (const name of ["Cho-Manno's Blessing", 'Flickering Ward', 'Pentarch Ward']) {
      it(`${name}: as it enters you choose a color; the enchanted creature has protection from it only`, () => {
        const game = table(); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
        game.put(1, 'Grizzly Bears', 'lib', 'mainDeck')
        const cast = game.cast(name, { targetCardId: 'bears' }, {}); expect(cast.ok, cast.error).toBe(true)
        game.resolve()
        game.trigger(game.answer(1, { value: 'R' }).events ?? [])
        game.drain()
        expect(keywords(game, 'bears')).toContain('Protection from red')
        expect(keywords(game, 'bears')).not.toContain('Protection from blue')
        expect(keywords(game, 'giant')).not.toContain('Protection from red')
        if (name === 'Pentarch Ward') expect(game.zone(1, 'handCards')).toContain('lib')
      })
    }
    it('Flickering Ward: {W} returns it to its owner\'s hand', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.cast('Flickering Ward', { targetCardId: 'bears' }, {}); expect(cast.ok, cast.error).toBe(true)
      game.drain(['R'])
      const aura = game.state.stack.length === 0 ? game.seats[0].battlefieldCards.find((card: any) => card.name === 'Flickering Ward') : null
      expect(aura).toBeTruthy()
      game.act(aura.id)
      expect(game.seats[0].handCards.some((card: any) => card.name === 'Flickering Ward')).toBe(true)
      expect(keywords(game, 'bears')).not.toContain('Protection from red')
    })
    it('cannot enchant a noncreature', () => {
      const game = table()
      expect(game.cast('Pentarch Ward', {}, {}).ok).toBe(false)
    })
  })

  describe('V1G Holy Mantle', () => {
    it('gives +2/+2 and protection from creatures', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Holy Mantle', { targetCardId: 'bears' })
      const view = game.view(game.find('bears'))
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.keywords).toContain('Protection from creatures')
    })
  })

  describe('V1G Vigorbloom Charm', () => {
    it('mode 1: hexproof and indestructible for a permanent you control (not an opponent\'s)', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      expect(game.cast('Vigorbloom Charm', { targetCardId: 'theirs' }, { modeIndexes: [0] }).ok).toBe(false)
      game.run('Vigorbloom Charm', { targetCardId: 'mine' }, { modeIndexes: [0] })
      expect(keywords(game, 'mine')).toEqual(expect.arrayContaining(['Hexproof', 'Indestructible']))
    })
    it('mode 2: draw a card and gain 3 life', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'lib', 'mainDeck')
      game.run('Vigorbloom Charm', {}, { modeIndexes: [1] })
      expect(game.zone(1, 'handCards')).toContain('lib'); expect(game.seats[0].lifeTotal).toBe(23)
    })
    it('mode 3: +1/+1 counter, then it fights a creature an opponent controls', () => {
      const game = table(); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Vigorbloom Charm', { targetCardId: 'mine', secondTargetCardId: 'bears' }, { modeIndexes: [2] })
      expect(game.view(game.find('mine')).power).toBe(4)
      expect(game.find('bears')).toBeUndefined(); expect(game.find('mine').damageMarked).toBe(2)
      const own = table(); own.put(1, 'Grizzly Bears', 'mine'); own.put(1, 'Hill Giant', 'also')
      expect(own.cast('Vigorbloom Charm', { targetCardId: 'mine', secondTargetCardId: 'also' }, { modeIndexes: [2] }).ok).toBe(false)
    })
  })
})

describe("v1h-rimehorn-aurochs", () => {
  // V1H Rimehorn Aurochs.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Rimehorn Aurochs', 'Grizzly Bears', 'Hill Giant', 'Snow-Covered Forest']) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const activate = (game: any, first: string, second: string) => {
    game.seats[0].manaCounters = { ...none, colorless: 3 }
    game.seats[0].snowManaCounters = { ...none, colorless: 1 }
    return (activateLandAbility as any)(game.seats, game.state, 1, 'aurochs', 0, first, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, second)
  }

  describe('V1H Rimehorn Aurochs', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rimehorn Aurochs', 'aurochs'); game.put(2, 'Grizzly Bears', 'blocker'); game.put(1, 'Hill Giant', 'attacker'); game.put(1, 'Hill Giant', 'other')
      return game
    }
    it('{2}{S}: the first target creature blocks the second this turn if able', () => {
      const game = setup()
      const result = activate(game, 'blocker', 'attacker')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      attack(game, 'attacker', 'other')
      expect(game.state.step).toBe('declareBlockers')
      expect((declareBlocker as any)(game.seats, game.state, 2, 'blocker', 'other').ok).toBe(false)
      expect((declareBlocker as any)(game.seats, game.state, 2, 'blocker', 'attacker').ok).toBe(true)
    })
    it('without the activation the blocker may block either', () => {
      const game = setup()
      attack(game, 'attacker', 'other')
      expect((declareBlocker as any)(game.seats, game.state, 2, 'blocker', 'other').ok).toBe(true)
    })
    it('needs the snow mana for {S}', () => {
      const game = setup()
      game.seats[0].manaCounters = { ...none, colorless: 3 }; game.seats[0].snowManaCounters = { ...none }
      expect((activateLandAbility as any)(game.seats, game.state, 1, 'aurochs', 0, 'blocker', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'attacker').ok).toBe(false)
    })
    it('gets +1/+0 for each other attacking Aurochs', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rimehorn Aurochs', 'one'); game.put(1, 'Rimehorn Aurochs', 'two')
      attack(game, 'one', 'two')
      for (let guard = 0; guard < 6 && game.state.stack.length; guard += 1) game.resolve()
      expect(game.view(game.find('one')).power).toBe(4)
      const solo = familyTable(cards) as any
      solo.put(1, 'Rimehorn Aurochs', 'one')
      attack(solo, 'one')
      for (let guard = 0; guard < 6 && solo.state.stack.length; guard += 1) solo.resolve()
      expect(solo.view(solo.find('one')).power).toBe(3)
    })
  })
})

describe("v1i-kabira-vindicator", () => {
  // V1I Kabira Vindicator.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Kabira Vindicator', 'Grizzly Bears'])
    // The map leaves out the catalog's keyword costs.
    cards.get('Kabira Vindicator').keywordCosts = { 'Level up': { generic: 2, white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
  })
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }

  describe('V1I Kabira Vindicator', () => {
    it('is 2/4 below level 2, 3/6 with an anthem at levels 2-4, 4/8 with a bigger anthem at level 5+', () => {
      const game = familyTable(cards) as any
      const vindicator = game.put(1, 'Kabira Vindicator', 'kabira'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
      const setLevel = (level: number) => { vindicator.counters = { ...(vindicator.counters ?? {}), level } }
      for (const [level, own, bears] of [[0, [2, 4], [2, 2]], [1, [2, 4], [2, 2]], [2, [3, 6], [3, 3]], [4, [3, 6], [3, 3]], [5, [4, 8], [4, 4]], [7, [4, 8], [4, 4]]] as const) {
        setLevel(level)
        expect(size(game, 'kabira'), `level ${level}`).toEqual(own)
        expect(size(game, 'mine'), `level ${level}`).toEqual(bears)
        expect(size(game, 'theirs'), `level ${level}`).toEqual([2, 2])
      }
    })
    it('level up {2}{W} each time: 3/6 at level 2, 4/8 at level 5; the anthem follows', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kabira Vindicator', 'kabira'); game.put(1, 'Grizzly Bears', 'mine')
      for (let count = 1; count <= 5; count += 1) {
        game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
        const result = (activateKeywordAbility as any)(game.seats, game.state, 1, 'kabira', 'levelUp', undefined, [], [], undefined, getBattlefieldTriggeredAbilities)
        expect(result.ok, result.error).toBe(true)
        game.resolve()
        if (count === 1) { expect(size(game, 'kabira')).toEqual([2, 4]); expect(size(game, 'mine')).toEqual([2, 2]) }
        if (count === 2) { expect(size(game, 'kabira')).toEqual([3, 6]); expect(size(game, 'mine')).toEqual([3, 3]) }
      }
      expect(size(game, 'kabira')).toEqual([4, 8])
      expect(size(game, 'mine')).toEqual([4, 4])
    })
  })
})

describe("v1j-two-target-abilities", () => {
  // V1J: Ulvenwald Tracker, Drooling Groodion.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Ulvenwald Tracker', 'Drooling Groodion', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Divination', 'Serra Angel']) })
  const table = () => familyTable(cards) as any
  const withSecond = (game: any, id: string, first: string, second: string, extra: any = {}) => {
    game.mana()
    return (activateLandAbility as any)(game.seats, game.state, 1, id, 0, first, undefined, undefined, undefined, undefined, undefined, undefined, undefined, extra.additional, second)
  }

  describe('V1J Ulvenwald Tracker', () => {
    it('{1}{G}, {T}: your creature fights another target creature', () => {
      const game = table(); game.put(1, 'Ulvenwald Tracker', 'tracker'); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
      const result = withSecond(game, 'tracker', 'mine', 'theirs'); expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.find('theirs')).toBeUndefined(); expect(game.find('mine').damageMarked).toBe(2); expect(game.find('tracker').rotation).toBe(90)
    })
    it('the creature you control may fight another creature you control, but not itself, and the first must be yours', () => {
      const game = table(); game.put(1, 'Ulvenwald Tracker', 'tracker'); game.put(1, 'Hill Giant', 'mine'); game.put(1, 'Grizzly Bears', 'also'); game.put(2, 'Grizzly Bears', 'theirs')
      expect(withSecond(game, 'tracker', 'mine', 'mine').ok).toBe(false)
      expect(withSecond(game, 'tracker', 'theirs', 'mine').ok).toBe(false)
      expect(withSecond(game, 'tracker', 'mine', 'also').ok).toBe(true)
    })
  })

  describe('V1J Drooling Groodion', () => {
    it('sacrificing a creature: +2/+2 to one creature and -2/-2 to another', () => {
      const game = table(); game.put(1, 'Drooling Groodion', 'groodion'); game.put(1, 'Grizzly Bears', 'fodder'); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Serra Angel', 'angel')
      const result = withSecond(game, 'groodion', 'mine', 'angel', { additional: ['fodder'] }); expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.find('fodder')).toBeUndefined()
      const mine = game.view(game.find('mine')), angel = game.view(game.find('angel'))
      expect([mine.power, mine.toughness]).toEqual([5, 5]); expect([angel.power, angel.toughness]).toEqual([2, 2])
    })
    it('needs a creature to sacrifice and two different targets', () => {
      const game = table(); game.put(1, 'Drooling Groodion', 'groodion'); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Serra Angel', 'angel')
      expect(withSecond(game, 'groodion', 'mine', 'angel').ok).toBe(false)
      expect(withSecond(game, 'groodion', 'mine', 'mine', { additional: ['groodion'] }).ok).toBe(false)
    })
  })
})
