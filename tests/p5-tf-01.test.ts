// Consolidated test suite (6 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinitions, getCardSpellDefinition } from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'
import { advance as __imp_0_advance, attack as __imp_2_attack, block, dealCombatDamage } from './support/combat-table'
import { kill } from './support/table-helpers'
import { advance as __imp_1_advance, attack as __imp_3_attack, attackAs, drain, finishBlocks, settleToEndOfCombat } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { twoFacedTable as table } from './support/table-helpers'

describe("tf1a-two-face-authored", () => {
  const advance = __imp_0_advance
  const attack = __imp_2_attack
  // TF1A: authored two-faced cards (`faces`): split halves with Aftermath, and Adventures.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Murderous Rider // Swift End', 'Fell Horseman // Deathly Ride', 'Guardian Naga // Banishing Coils',
      'Dread Linnorm // Scale Deflection', 'Fire // Ice', 'Start // Finish', 'Refuse // Cooperate',
      'Picklock Prankster // Free the Fae', 'Thranduil, Sindarin Liege // Silvan Rally', 'Bramble Familiar // Fetch Quest',
      'Vastlands Scavenger // Bind to Life', 'Strife Scholar // Awaken the Ages', 'Emeritus of Woe // Demonic Tutor',
      'Eiganjo Dynastorian // Replenish', 'Grave Researcher // Reanimate', 'Scavenger Regent // Exude Toxin',
      'Grizzly Bears', 'Colossal Dreadmaw', 'Island', 'Forest', 'Sol Ring', 'Lightning Bolt', 'Shock', 'Pacifism', 'Opt', 'Llanowar Elves',
      'Shivan Dragon', 'Bloomvine Regent // Claim Territory', 'An Unexpected Party // At the Door', 'Most Decrepit Old Bird // Speak Secrets',
      'Callous Sell-Sword // Burn Together', 'Kellan, Inquisitive Prodigy // Tail the Suspect', 'James, Wandering Dad // Follow Him'])
  })

  describe('Adventures (TF1A)', () => {
    it('Murderous Rider: Swift End destroys and costs 2 life, then the Rider is cast from exile; dying puts it on the bottom', () => {
      const game = table(cards)
      game.put(2, 'Colossal Dreadmaw', 'maw')
      game.put(1, 'Murderous Rider // Swift End', 'rider', 'handCards')
      // Creature or planeswalker only.
      game.put(2, 'Sol Ring', 'ring')
      expect(game.castFace(1, 'rider', { targetCardId: 'ring' }).ok).toBe(false)
      game.ok(game.castFace(1, 'rider', { targetCardId: 'maw' }))
      game.drain()
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['maw'])
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.ids(game.seats[0].exileCards)).toEqual(['rider'])
      game.ok(game.castFront(1, 'rider', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      expect(game.view(game.onBattlefield(1, 'rider')).keywords).toContain('Lifelink')
      kill(game, 'rider')
      game.drain()
      expect(game.seats[0].graveyardCards).toEqual([])
      expect(game.seats[0].mainDeck[0].id).toBe('rider')
    })

    it('Fell Horseman: Deathly Ride returns a creature card from your graveyard only', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      game.put(1, 'Island', 'island', 'graveyardCards')
      game.put(1, 'Fell Horseman // Deathly Ride', 'horse', 'handCards')
      expect(game.castFace(1, 'horse', { targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.castFace(1, 'horse', { targetCardId: 'island' }).ok).toBe(false)
      game.ok(game.castFace(1, 'horse', { targetCardId: 'bears' }))
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
      game.ok(game.castFront(1, 'horse', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      kill(game, 'horse')
      game.drain()
      expect(game.seats[0].mainDeck[0].id).toBe('horse')
    })

    it('Guardian Naga: Banishing Coils exiles an artifact or enchantment; damage to the Naga is prevented on your turn only', () => {
      const game = table(cards)
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Guardian Naga // Banishing Coils', 'naga', 'handCards')
      expect(game.castFace(1, 'naga', { targetCardId: 'bears' }).ok).toBe(false)
      game.ok(game.castFace(1, 'naga', { targetCardId: 'ring' }))
      game.drain()
      expect(game.ids(game.seats[1].exileCards)).toEqual(['ring'])
      game.ok(game.castFront(1, 'naga', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      expect(game.view(game.onBattlefield(1, 'naga')).keywords).toContain('Vigilance')
      game.ok(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'naga' }))
      game.drain()
      expect(game.onBattlefield(1, 'naga').damageMarked).toBe(0)
      game.state.activeSeatId = 2
      game.ok(game.cast(2, 'Lightning Bolt', 'bolt2', { targetCardId: 'naga' }))
      game.drain()
      expect(game.onBattlefield(1, 'naga').damageMarked).toBe(3)
    })

    it('Dread Linnorm: Scale Deflection puts two counters, untaps, and gives hexproof until end of turn', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.rotation = 90
      game.put(1, 'Dread Linnorm // Scale Deflection', 'linnorm', 'handCards')
      game.ok(game.castFace(1, 'linnorm', { targetCardId: 'bears' }))
      game.drain()
      expect(bears.rotation).toBe(0)
      expect(game.view(bears)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(bears).keywords).toContain('Hexproof')
      // An opponent can't target it now.
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Shock', 'shock', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('Split halves (TF1A)', () => {
    it('Fire divides 2 damage among one or two targets; Ice taps and draws', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Fire // Ice', 'fire', 'handCards')
      game.ok(game.castHalf(1, 'fire', 0, { targetCardIds: ['bears'], targetSeatIds: [2], divisions: [1, 1] }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.onBattlefield(2, 'bears').damageMarked).toBe(1)
      const ring = game.put(2, 'Sol Ring', 'ring')
      game.put(1, 'Fire // Ice', 'ice', 'handCards')
      const hand = game.seats[0].handCards.length
      game.ok(game.castHalf(1, 'ice', 1, { targetCardId: 'ring' }))
      game.drain()
      expect(ring.rotation).toBe(90)
      expect(game.seats[0].handCards.length).toBe(hand)
    })

    it('Start makes two Warriors with vigilance; Finish is cast from the graveyard with a creature sacrificed, then exiled', () => {
      const game = table(cards)
      game.put(2, 'Colossal Dreadmaw', 'maw')
      game.put(1, 'Start // Finish', 'start', 'handCards')
      // Aftermath: not from the hand.
      expect(game.castHalf(1, 'start', 1, { targetCardId: 'maw' }).ok).toBe(false)
      game.ok(game.castHalf(1, 'start', 0))
      game.drain()
      const warriors = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Warrior')
      expect(warriors).toHaveLength(2)
      expect(game.view(warriors[0])).toMatchObject({ power: 1, toughness: 1 })
      expect(game.view(warriors[0]).keywords).toContain('Vigilance')
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['start'])
      // The sacrifice is required.
      expect(game.castHalf(1, 'start', 1, { targetCardId: 'maw' }, { sourceZone: 'aftermath' }).ok).toBe(false)
      game.ok(game.castHalf(1, 'start', 1, { targetCardId: 'maw' }, { sourceZone: 'aftermath', costs: { payments: [{ cardIds: [warriors[0].id] }] } }))
      game.drain()
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['maw'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Warrior')).toHaveLength(1)
      expect(game.ids(game.seats[0].exileCards)).toEqual(['start'])
    })

    it('Refuse deals damage equal to the spell\'s mana value to its controller; Cooperate copies from the graveyard', () => {
      const game = table(cards)
      game.put(2, 'Colossal Dreadmaw', 'maw', 'handCards')
      game.state.activeSeatId = 2
      game.ok(game.castFront(2, 'maw'))
      game.put(1, 'Refuse // Cooperate', 'refuse', 'handCards')
      game.ok(game.castHalf(1, 'refuse', 0, { stackObjectId: game.state.stack[0].id }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(14)
      game.state.activeSeatId = 1
      game.ok(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }))
      game.ok(game.castHalf(1, 'refuse', 1, { stackObjectId: game.state.stack[0].id }, { sourceZone: 'aftermath' }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(10)
      expect(game.ids(game.seats[0].exileCards)).toEqual(['refuse'])
    })
  })

  describe('mill, then take from among the milled cards (TF1A)', () => {
    it('Free the Fae puts an instant, sorcery or Faerie card into the hand; the Prankster has flying and vigilance', () => {
      const game = table(cards)
      game.stackLibrary(1, [['Island', 'i1'], ['Opt', 'opt'], ['Island', 'i2'], ['Grizzly Bears', 'b1'], ['Island', 'i3']])
      game.put(1, 'Picklock Prankster // Free the Fae', 'imp', 'handCards')
      game.ok(game.castFace(1, 'imp'))
      // Only the milled Opt is offered; the bottom Island stays.
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toEqual(['opt'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['b1', 'i2', 'i3'])
      expect(game.ids(game.seats[0].mainDeck)).toEqual(['i1'])
      game.ok(game.castFront(1, 'imp', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      expect(game.view(game.onBattlefield(1, 'imp')).keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
    })

    it('Silvan Rally takes up to two lands; Thranduil pumps other Elves and makes an Elf on landfall', () => {
      const game = table(cards)
      game.stackLibrary(1, [['Forest', 'f1'], ['Forest', 'f2'], ['Island', 'i1'], ['Opt', 'opt']])
      game.put(1, 'Thranduil, Sindarin Liege // Silvan Rally', 'thr', 'handCards')
      game.ok(game.castFace(1, 'thr', {}, { hybridManaPayments: ['green', 'blue'] }))
      game.drain(['f2,i1'])
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['f2', 'i1'])
      game.ok(game.castFront(1, 'thr', {}, { sourceZone: 'landImpulse', hybridManaPayments: ['green', 'green'] }))
      game.drain()
      const elves = game.put(1, 'Llanowar Elves', 'elves')
      expect(game.view(elves)).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(game.onBattlefield(1, 'thr'))).toMatchObject({ power: 2, toughness: 3 })
      game.put(1, 'Forest', 'land')
      game.trigger([{ type: 'permanent-entered', cardId: 'land', seatId: 1 }])
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Elf')).toHaveLength(1)
    })

    it('Fetch Quest puts a creature, enchantment or land card onto the battlefield; the Familiar taps for G and returns to hand', () => {
      const game = table(cards)
      game.stackLibrary(1, [['Opt', 'opt'], ['Island', 'i1'], ['Colossal Dreadmaw', 'maw'], ['Opt', 'o2'], ['Opt', 'o3'], ['Opt', 'o4'], ['Opt', 'o5']])
      game.put(1, 'Bramble Familiar // Fetch Quest', 'fam', 'handCards')
      game.ok(game.castFace(1, 'fam'))
      game.drain(['maw'])
      expect(game.onBattlefield(1, 'maw')).toBeTruthy()
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('maw')
      game.ok(game.castFront(1, 'fam', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      game.onBattlefield(1, 'fam').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      // The return costs a discard and a tap.
      expect(game.activate('fam', { index: 1 }).ok).toBe(false)
      game.put(1, 'Opt', 'discard', 'handCards')
      game.ok(game.activate('fam', { index: 1, discardCard: 'discard' }))
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toContain('fam')
    })
  })

  describe('prepared creatures and Omens (TF1A)', () => {
    it('Vastlands Scavenger enters prepared; its Bind to Life copy puts a milled creature onto the battlefield', () => {
      const game = table(cards)
      game.stackLibrary(1, [['Opt', 'o1'], ['Grizzly Bears', 'b1'], ['Opt', 'o2'], ['Opt', 'o3'], ['Opt', 'o4'], ['Opt', 'o5'], ['Opt', 'o6']])
      game.put(1, 'Vastlands Scavenger // Bind to Life', 'scav', 'handCards')
      game.ok(game.castFront(1, 'scav'))
      game.drain()
      expect(game.isPrepared('scav')).toBe(true)
      expect(game.view(game.onBattlefield(1, 'scav')).keywords).toContain('Deathtouch')
      game.ok(game.castCopy(1))
      expect(game.isPrepared('scav')).toBe(false)
      game.drain()
      expect(game.onBattlefield(1, 'b1')).toBeTruthy()
    })

    it('Strife Scholar: ward—pay 2 life, enters prepared, Awaken the Ages makes two 2/2 Spirits', () => {
      const game = table(cards)
      game.put(1, 'Strife Scholar // Awaken the Ages', 'scholar', 'handCards')
      game.ok(game.castFront(1, 'scholar'))
      game.drain()
      game.ok(game.castCopy(1))
      game.drain()
      const spirits = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Spirit')
      expect(spirits).toHaveLength(2)
      expect(game.view(spirits[0])).toMatchObject({ power: 2, toughness: 2, colors: ['R', 'W'] })
      game.state.activeSeatId = 2
      game.ok(game.cast(2, 'Shock', 'shock', { targetCardId: 'scholar' }))
      game.drain(['pay'])
      expect(game.seats[1].lifeTotal).toBe(18)
    })

    it('Emeritus of Woe becomes prepared at your end step only after two creatures died this turn', () => {
      const game = table(cards)
      game.put(1, 'Emeritus of Woe // Demonic Tutor', 'woe', 'handCards')
      game.ok(game.castFront(1, 'woe'))
      game.drain()
      game.ok(game.castCopy(1))
      game.drain(['deck-1-2'])
      expect(game.ids(game.seats[0].handCards)).toContain('deck-1-2')
      expect(game.isPrepared('woe')).toBe(false)
      game.put(2, 'Grizzly Bears', 'b1')
      kill(game, 'b1')
      advance(game, 'postcombatMain')
      game.drain()
      expect(game.isPrepared('woe')).toBe(false)
      game.state.step = 'precombatMain'
      game.put(2, 'Grizzly Bears', 'b2')
      kill(game, 'b2')
      advance(game, 'postcombatMain')
      game.drain()
      expect(game.isPrepared('woe')).toBe(true)
    })

    it('Eiganjo Dynastorian becomes prepared when you attack with two creatures, not one', () => {
      const game = table(cards)
      game.put(1, 'Eiganjo Dynastorian // Replenish', 'fox')
      game.put(1, 'Grizzly Bears', 'b1')
      attack(game, 'b1')
      game.drain()
      expect(game.isPrepared('fox')).toBe(false)
      game.state.step = 'precombatMain'
      game.onBattlefield(1, 'b1').rotation = 0
      attack(game, 'fox', 'b1')
      game.drain()
      expect(game.isPrepared('fox')).toBe(true)
      game.put(1, 'Pacifism', 'pac', 'graveyardCards')
      game.state.step = 'postcombatMain'
      game.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      game.ok(game.castCopy(1))
      game.drain()
      expect(game.onBattlefield(1, 'pac')).toBeTruthy()
    })

    it('Grave Researcher surveils, then is prepared with three creature cards in your graveyard; Reanimate costs life', () => {
      const game = table(cards)
      game.put(1, 'Grave Researcher // Reanimate', 'troll')
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'g2', 'graveyardCards')
      game.stackLibrary(1, [['Island', 'i1'], ['Colossal Dreadmaw', 'maw']])
      const surveil = (placement: string) => {
        game.state.step = 'untap'
        advance(game, 'untap')
        game.resolve()
        game.ok(resolveInspection(game.seats[0], [placement], [0]))
        game.state.pendingInspectionSeatId = null
        game.drain()
      }
      // Keep the Dreadmaw on top: two creature cards only.
      surveil('top')
      expect(game.isPrepared('troll')).toBe(false)
      // Into the graveyard: the third creature card.
      surveil('graveyard')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('maw')
      expect(game.isPrepared('troll')).toBe(true)
      game.state.step = 'precombatMain'
      game.put(2, 'Colossal Dreadmaw', 'theirs', 'graveyardCards')
      game.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      game.ok(game.castCopy(1, { targetCardId: 'theirs' }))
      game.drain()
      expect(game.onBattlefield(1, 'theirs')).toBeTruthy()
      expect(game.seats[0].lifeTotal).toBe(14)
    })

    it('Exude Toxin gives each non-Dragon creature -X/-X and is shuffled into the library; ward makes an opponent discard', () => {
      const game = table(cards)
      game.put(1, 'Shivan Dragon', 'dragon')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Colossal Dreadmaw', 'maw')
      game.put(1, 'Scavenger Regent // Exude Toxin', 'regent', 'handCards')
      game.ok(game.castFace(1, 'regent', {}, { xValue: 2 }))
      game.drain()
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bears'])
      expect(game.view(game.onBattlefield(2, 'maw'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.onBattlefield(1, 'dragon'))).toMatchObject({ power: 5, toughness: 5 })
      expect(game.ids(game.seats[0].mainDeck)).toContain('regent')
      expect(game.seats[0].exileCards).toEqual([])
      game.put(1, 'Scavenger Regent // Exude Toxin', 'regent2')
      game.put(2, 'Opt', 'card', 'handCards')
      game.state.activeSeatId = 2
      game.ok(game.cast(2, 'Shock', 'shock', { targetCardId: 'regent2' }))
      game.drain(['decline'])
      expect(game.onBattlefield(1, 'regent2').damageMarked).toBe(0)
    })
  })

  describe('more Adventures and an Omen (TF1A)', () => {
    it('Claim Territory puts a basic Forest onto the battlefield tapped and one into the hand, then is shuffled; Dragons entering gain 3 life', () => {
      const game = table(cards)
      game.stackLibrary(1, [['Forest', 'f1'], ['Island', 'i1'], ['Forest', 'f2']])
      game.put(1, 'Bloomvine Regent // Claim Territory', 'regent', 'handCards')
      game.ok(game.castFace(1, 'regent'))
      game.resolve()
      const searching = game.seats[0]
      expect(searching.pendingLandcycling?.candidateCardIds?.sort()).toEqual(['f1', 'f2'])
      game.drain(['f1', 'f2'])
      const lands = ['f1', 'f2'].map((id) => game.zoneOf(1, id))
      expect(lands.filter((card: any) => game.onBattlefield(1, card.id))).toHaveLength(1)
      expect(game.ids(game.seats[0].handCards).filter((id: string) => id === 'f1' || id === 'f2')).toHaveLength(1)
      expect(game.ids(game.seats[0].mainDeck)).toContain('regent')
      const regent = game.put(1, 'Bloomvine Regent // Claim Territory', 'regent2')
      game.trigger([{ type: 'permanent-entered', cardId: regent.id, seatId: 1 }])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(23)
      game.put(1, 'Shivan Dragon', 'shivan')
      game.trigger([{ type: 'permanent-entered', cardId: 'shivan', seatId: 1 }])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(26)
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 1 }])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(26)
    })

    it('At the Door makes X Dwarves; An Unexpected Party pumps the chosen type you control', () => {
      const game = table(cards)
      game.put(1, 'An Unexpected Party // At the Door', 'party', 'handCards')
      game.ok(game.castFace(1, 'party', {}, { xValue: 3 }))
      game.drain()
      const dwarves = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Dwarf')
      expect(dwarves).toHaveLength(3)
      game.ok(game.castFront(1, 'party', {}, { sourceZone: 'landImpulse' }))
      game.drain(['Dwarf'])
      expect(game.view(dwarves[0])).toMatchObject({ power: 4, toughness: 4, colors: ['R'] })
      const theirs = game.put(2, 'Grizzly Bears', 'bears')
      expect(game.view(theirs)).toMatchObject({ power: 2, toughness: 2 })
    })

    it('Speak Secrets takes an instant or sorcery; the Old Bird has threshold', () => {
      const game = table(cards)
      game.stackLibrary(1, [['Island', 'i0'], ['Grizzly Bears', 'b1'], ['Opt', 'opt'], ['Island', 'i1'], ['Island', 'i2']])
      game.put(1, 'Most Decrepit Old Bird // Speak Secrets', 'bird', 'handCards')
      game.ok(game.castFace(1, 'bird'))
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toEqual(['opt'])
      game.ok(game.castFront(1, 'bird', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      const bird = game.onBattlefield(1, 'bird')
      expect(game.view(bird)).toMatchObject({ power: 1, toughness: 1 })
      for (const index of [1, 2, 3, 4]) game.put(1, 'Island', `g${index}`, 'graveyardCards')
      expect(game.view(bird)).toMatchObject({ power: 2, toughness: 2 })
    })

    it('Burn Together deals the creature\'s power to another target, then sacrifices it; the Sell-Sword counts creatures that died under your control', () => {
      const game = table(cards)
      game.put(1, 'Colossal Dreadmaw', 'maw')
      game.put(1, 'Callous Sell-Sword // Burn Together', 'sword', 'handCards')
      // Not the same creature as both targets.
      expect(game.castFace(1, 'sword', { targetCardId: 'maw', secondTargetCardId: 'maw' }).ok).toBe(false)
      game.ok(game.castFace(1, 'sword', { targetCardId: 'maw', secondTargetSeatId: 2 }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['maw'])
      game.put(2, 'Grizzly Bears', 'theirs')
      kill(game, 'theirs')
      game.ok(game.castFront(1, 'sword', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      expect(game.view(game.onBattlefield(1, 'sword'))).toMatchObject({ power: 3, toughness: 3 })
    })

    it('Kellan destroys up to one target artifact as it attacks and draws only if you controlled it; Tail the Suspect investigates', () => {
      const setup = () => {
        const game = table(cards)
        game.put(1, 'Kellan, Inquisitive Prodigy // Tail the Suspect', 'kellan', 'handCards')
        game.ok(game.castFace(1, 'kellan'))
        game.drain()
        expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Clue'])
        game.ok(game.castFront(1, 'kellan', {}, { sourceZone: 'landImpulse' }))
        game.drain()
        game.onBattlefield(1, 'kellan').enteredTurnNumber = 0
        game.state.cardsEnteredOrChangedControlThisTurn = []
        return game
      }
      let game = setup()
      game.put(2, 'Sol Ring', 'theirs')
      let hand = game.seats[0].handCards.length
      attack(game, 'kellan')
      game.drain(['theirs'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['theirs'])
      expect(game.seats[0].handCards.length).toBe(hand)
      game = setup()
      game.put(1, 'Sol Ring', 'mine')
      hand = game.seats[0].handCards.length
      attack(game, 'kellan')
      game.drain(['mine'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('mine')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })

    it('Follow Him investigates X times; James taps for {C}{C}', () => {
      const game = table(cards)
      game.put(1, 'James, Wandering Dad // Follow Him', 'james', 'handCards')
      game.ok(game.castFace(1, 'james', {}, { xValue: 2 }))
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')).toHaveLength(2)
      game.ok(game.castFront(1, 'james', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      game.onBattlefield(1, 'james').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.ok(game.activate('james', { index: 0 }))
      game.drain()
      expect(game.seats[0].restrictedManaCounters?.['activated-abilities-only']?.colorless).toBe(2)
    })
  })
})

describe("tf1b-fused-targets", () => {
  const attack = __imp_2_attack
  // TF1B: fused split spells whose halves each have a target (702.102d): the second half's target is the spell's second
  // target; each half alone keeps its own.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Far // Away', 'Wear // Tear', 'Down // Dirty', 'Protect // Serve', 'Turn // Burn', 'Armed // Dangerous',
      'Give // Take', 'Gallifrey Falls // No More', 'Beck // Call', 'Grizzly Bears', 'Colossal Dreadmaw', 'Island', 'Sol Ring', 'Pacifism', 'Opt',
      'Llanowar Elves', 'Profit // Loss', 'Revival // Revenge', 'Carnival // Carnage', 'Boom // Bust', 'Bedeck // Bedazzle', 'Expansion // Explosion',
      'Consecrate // Consume', 'Crime // Punishment', 'Reduce // Rubble', 'Find // Finality', 'Grind // Dust', 'Forest', 'Mountain', 'Shock',
      'Hill Giant', 'Jace Beleren'])
  })

  describe('fuse with a target in each half (TF1B)', () => {
    it('Far // Away fused: returns one creature and makes a player sacrifice; each half alone too; not fused from the graveyard', () => {
      const game = table(cards)
      game.put(2, 'Colossal Dreadmaw', 'maw')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Far // Away', 'fa', 'handCards')
      // Away needs a player: a card in the second slot is refused.
      expect(game.castHalf(1, 'fa', 0, { targetCardId: 'maw', secondTargetCardId: 'bears' }, { fuse: true }).ok).toBe(false)
      game.ok(game.castHalf(1, 'fa', 0, { targetCardId: 'maw', secondTargetSeatId: 2 }, { fuse: true }))
      // Both costs were paid: {1}{U} and {2}{B}.
      expect(Object.values(game.seats[0].manaCounters).reduce((total: number, amount: any) => total + amount, 0)).toBe(54 - 5)
      game.drain(['bears'])
      expect(game.ids(game.seats[1].handCards)).toEqual(['maw'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bears'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['fa'])
      // From the graveyard it can't be fused (or cast at all).
      game.state.prioritySeatId = 1
      expect(game.castHalf(1, 'fa', 0, { targetCardId: 'maw', secondTargetSeatId: 2 }, { fuse: true, sourceZone: 'graveyard' }).ok).toBe(false)
      const second = table(cards)
      second.put(2, 'Grizzly Bears', 'bears')
      second.put(1, 'Far // Away', 'fa', 'handCards')
      second.ok(second.castHalf(1, 'fa', 1, { targetSeatId: 2 }))
      second.drain()
      expect(second.ids(second.seats[1].graveyardCards)).toEqual(['bears'])
    })

    it('Wear // Tear fused destroys an artifact and an enchantment; the halves check their own types', () => {
      const game = table(cards)
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Pacifism', 'pac')
      game.put(1, 'Wear // Tear', 'wt', 'handCards')
      expect(game.castHalf(1, 'wt', 0, { targetCardId: 'pac', secondTargetCardId: 'ring' }, { fuse: true }).ok).toBe(false)
      game.ok(game.castHalf(1, 'wt', 0, { targetCardId: 'ring', secondTargetCardId: 'pac' }, { fuse: true }))
      game.drain()
      expect(game.ids(game.seats[1].graveyardCards).sort()).toEqual(['pac', 'ring'])
    })

    it('Down // Dirty fused: a player discards two and a card returns from your graveyard', () => {
      const game = table(cards)
      for (const id of ['c1', 'c2', 'c3']) game.put(2, 'Opt', id, 'handCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      game.put(1, 'Down // Dirty', 'dd', 'handCards')
      // Your graveyard only.
      expect(game.castHalf(1, 'dd', 0, { targetSeatId: 2, secondTargetCardId: 'theirs' }, { fuse: true }).ok).toBe(false)
      game.ok(game.castHalf(1, 'dd', 0, { targetSeatId: 2, secondTargetCardId: 'bears' }, { fuse: true }))
      game.drain(['c1', 'c2'])
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
    })

    it('Protect // Serve fused on two creatures; Turn // Burn fused turns one into a 0/1 Weird and burns another target', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const maw = game.put(2, 'Colossal Dreadmaw', 'maw')
      game.put(1, 'Protect // Serve', 'ps', 'handCards')
      game.ok(game.castHalf(1, 'ps', 0, { targetCardId: 'bears', secondTargetCardId: 'maw' }, { fuse: true }))
      game.drain()
      expect(game.view(bears)).toMatchObject({ power: 4, toughness: 6 })
      expect(game.view(maw)).toMatchObject({ power: 0, toughness: 6 })
      game.put(1, 'Turn // Burn', 'tb', 'handCards')
      game.ok(game.castHalf(1, 'tb', 0, { targetCardId: 'maw', secondTargetSeatId: 2 }, { fuse: true }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      const weird = game.view(maw)
      expect(weird).toMatchObject({ colors: ['R'] })
      expect(weird.typeLine).toContain('Weird')
      expect(weird.keywords).not.toContain('Trample')
      // Base 0/1, then the -6/-0 from Serve.
      expect(weird.toughness).toBe(1)
    })

    it('Armed // Dangerous fused: +1/+1 and double strike on one creature, and all able creatures block another', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Colossal Dreadmaw', 'maw')
      game.put(1, 'Armed // Dangerous', 'ad', 'handCards')
      game.ok(game.castHalf(1, 'ad', 0, { targetCardId: 'bears', secondTargetCardId: 'maw' }, { fuse: true }))
      game.drain()
      expect(game.view(bears)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(bears).keywords).toContain('Double strike')
      expect(game.view(game.onBattlefield(1, 'maw')).keywords).toContain('All creatures able to block it do so')
    })

    it('Give // Take fused: three counters on one creature, then every +1/+1 counter removed from yours and that many cards drawn', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const elves = game.put(1, 'Llanowar Elves', 'elves')
      elves.plusOneCounters = 2
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Give // Take', 'gt', 'handCards')
      // Take: a creature you control only.
      expect(game.castHalf(1, 'gt', 0, { targetCardId: 'bears', secondTargetCardId: 'theirs' }, { fuse: true }).ok).toBe(false)
      const hand = game.seats[0].handCards.length
      game.ok(game.castHalf(1, 'gt', 0, { targetCardId: 'bears', secondTargetCardId: 'elves' }, { fuse: true }))
      game.drain()
      expect(game.view(bears)).toMatchObject({ power: 5, toughness: 5 })
      expect(game.view(elves)).toMatchObject({ power: 1, toughness: 1 })
      // The card left the hand; two were drawn.
      expect(game.seats[0].handCards.length).toBe(hand - 1 + 2)
    })

    it('Gallifrey Falls exiles a creature its damage would kill; No More phases out your creatures first when fused', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(2, 'Colossal Dreadmaw', 'maw')
      game.put(1, 'Gallifrey Falls // No More', 'gf', 'handCards')
      game.ok(game.castHalf(1, 'gf', 0, { targetCardIds: ['mine'] }, { fuse: true }))
      game.drain()
      expect(game.ids(game.seats[1].exileCards)).toEqual(['theirs'])
      expect(game.onBattlefield(2, 'maw').damageMarked).toBe(4)
      // Gallifrey Falls' half is followed first, then No More's: the damaged Bears phases out before it would die.
      expect(game.seats[0].exileCards).toEqual([])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['gf'])
      expect(game.onBattlefield(1, 'mine')).toBeUndefined()
      expect(game.seats[0].phasedOutPermanentGroups.map((group: any) => group.id)).toEqual(['mine'])
    })

    it('Beck: each creature entering this turn offers a draw; Call makes four Birds', () => {
      const game = table(cards)
      game.put(1, 'Beck // Call', 'bc', 'handCards')
      game.ok(game.castHalf(1, 'bc', 0, {}, { fuse: true }))
      const hand = game.seats[0].handCards.length
      // The four Birds entered: four offers, two taken.
      game.drain(['yes', 'no', 'yes', 'no'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Bird')).toHaveLength(4)
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      game.put(2, 'Grizzly Bears', 'theirs')
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2 }])
      game.drain(['yes'])
      expect(game.seats[0].handCards.length).toBe(hand + 3)
    })
  })

  describe('split halves with existing pieces (TF1B)', () => {
    const HYBRID = (...colors: string[]) => ({ hybridManaPayments: colors })

    it('Revival returns a creature card with mana value 3 or less; Revenge doubles your life and halves an opponent\'s, rounded up', () => {
      const game = table(cards)
      game.put(1, 'Colossal Dreadmaw', 'maw', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Revival // Revenge', 'rr', 'handCards')
      expect(game.castHalf(1, 'rr', 0, { targetCardId: 'maw' }, HYBRID('white', 'black')).ok).toBe(false)
      game.ok(game.castHalf(1, 'rr', 0, { targetCardId: 'bears' }, HYBRID('white', 'black')))
      game.drain()
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      game.seats[0].lifeTotal = 7
      game.seats[1].lifeTotal = 15
      game.put(1, 'Revival // Revenge', 'rr2', 'handCards')
      expect(game.castHalf(1, 'rr2', 1, { targetSeatId: 1 }).ok).toBe(false)
      game.ok(game.castHalf(1, 'rr2', 1, { targetSeatId: 2 }))
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(14)
      expect(game.seats[1].lifeTotal).toBe(7)
    })

    it('Carnival hits a creature and its controller for 1; Carnage deals 3 to an opponent and makes them discard two', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Carnival // Carnage', 'cc', 'handCards')
      game.ok(game.castHalf(1, 'cc', 0, { targetCardId: 'bears' }, HYBRID('red')))
      game.drain()
      expect(game.onBattlefield(2, 'bears').damageMarked).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(19)
      for (const id of ['c1', 'c2', 'c3']) game.put(2, 'Opt', id, 'handCards')
      game.put(1, 'Carnival // Carnage', 'cc2', 'handCards')
      expect(game.castHalf(1, 'cc2', 1, { targetSeatId: 1 }).ok).toBe(false)
      game.ok(game.castHalf(1, 'cc2', 1, { targetSeatId: 2 }))
      game.drain(['c1', 'c2'])
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.ids(game.seats[1].handCards)).toEqual(['c3'])
    })

    it('Boom destroys a land you control and a land you don\'t; Bust destroys all lands', () => {
      const game = table(cards)
      game.put(1, 'Forest', 'mine')
      game.put(2, 'Mountain', 'theirs')
      game.put(1, 'Boom // Bust', 'bb', 'handCards')
      expect(game.castHalf(1, 'bb', 0, { targetCardId: 'theirs', secondTargetCardId: 'mine' }).ok).toBe(false)
      game.ok(game.castHalf(1, 'bb', 0, { targetCardId: 'mine', secondTargetCardId: 'theirs' }))
      game.drain()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('mine')
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['theirs'])
      game.put(1, 'Forest', 'f2')
      game.put(2, 'Mountain', 'm2')
      game.put(1, 'Boom // Bust', 'bb2', 'handCards')
      game.ok(game.castHalf(1, 'bb2', 1))
      game.drain()
      expect(game.seats.flatMap((seat: any) => seat.battlefieldCards)).toEqual([])
    })

    it('Bedeck gives +3/-3; Bedazzle destroys a nonbasic land and deals 2 to an opponent, not to you', () => {
      const game = table(cards)
      const maw = game.put(1, 'Colossal Dreadmaw', 'maw')
      game.put(1, 'Bedeck // Bedazzle', 'bd', 'handCards')
      game.ok(game.castHalf(1, 'bd', 0, { targetCardId: 'maw' }, HYBRID('black', 'red')))
      game.drain()
      expect(game.view(maw)).toMatchObject({ power: 9, toughness: 3 })
      game.put(2, 'Sol Ring', 'ring')
      const nonbasic = game.put(2, 'Island', 'nonbasic')
      nonbasic.type_line = 'Land — Island'
      game.put(2, 'Forest', 'basic')
      game.put(1, 'Bedeck // Bedazzle', 'bd2', 'handCards')
      expect(game.castHalf(1, 'bd2', 1, { targetCardId: 'basic', secondTargetSeatId: 2 }).ok).toBe(false)
      expect(game.castHalf(1, 'bd2', 1, { targetCardId: 'nonbasic', secondTargetSeatId: 1 }).ok).toBe(false)
      game.ok(game.castHalf(1, 'bd2', 1, { targetCardId: 'nonbasic', secondTargetSeatId: 2 }))
      game.drain()
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['nonbasic'])
      expect(game.seats[1].lifeTotal).toBe(18)
    })

    it('Expansion copies a spell with mana value 4 or less; Explosion deals X to any target and a player draws X', () => {
      const game = table(cards)
      game.state.activeSeatId = 2
      game.ok(game.cast(2, 'Shock', 'shock', { targetSeatId: 1 }))
      game.put(1, 'Expansion // Explosion', 'ee', 'handCards')
      game.ok(game.castHalf(1, 'ee', 0, { stackObjectId: game.state.stack[0].id }, HYBRID('blue', 'red')))
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(16)
      game.state.activeSeatId = 1
      game.put(1, 'Expansion // Explosion', 'ee2', 'handCards')
      const hand = game.seats[0].handCards.length
      game.ok(game.castHalf(1, 'ee2', 1, { targetSeatId: 2, secondTargetSeatId: 1 }, { xValue: 2 }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].handCards.length).toBe(hand - 1 + 2)
    })

    it('Consecrate exiles a graveyard card and draws; Consume sacrifices the greatest power creature and gains its power', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'gy', 'graveyardCards')
      game.put(1, 'Consecrate // Consume', 'cc', 'handCards')
      game.ok(game.castHalf(1, 'cc', 0, { targetCardId: 'gy' }, HYBRID('white')))
      game.drain()
      expect(game.ids(game.seats[1].exileCards)).toEqual(['gy'])
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Colossal Dreadmaw', 'maw')
      game.put(1, 'Consecrate // Consume', 'cc2', 'handCards')
      game.ok(game.castHalf(1, 'cc2', 1, { targetSeatId: 2 }))
      // Only the Dreadmaw may be chosen (the Bears is offered nothing).
      game.drain(['bears'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['maw'])
      expect(game.seats[0].lifeTotal).toBe(26)
    })

    it('Crime takes a creature or enchantment card from an opponent\'s graveyard; Punishment destroys what has mana value X', () => {
      const game = table(cards)
      game.put(2, 'Pacifism', 'pac', 'graveyardCards')
      game.put(2, 'Island', 'land', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      // Pacifism needs a creature to enchant as it enters (303.4g).
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Crime // Punishment', 'cp', 'handCards')
      expect(game.castHalf(1, 'cp', 0, { targetCardId: 'land' }).ok).toBe(false)
      expect(game.castHalf(1, 'cp', 0, { targetCardId: 'mine' }).ok).toBe(false)
      game.ok(game.castHalf(1, 'cp', 0, { targetCardId: 'pac' }))
      game.drain()
      expect(game.onBattlefield(1, 'pac')).toBeTruthy()
      game.put(2, 'Colossal Dreadmaw', 'maw')
      game.put(2, 'Sol Ring', 'ring')
      game.put(1, 'Crime // Punishment', 'cp2', 'handCards')
      game.ok(game.castHalf(1, 'cp2', 1, {}, { xValue: 2 }))
      game.drain()
      // The Pacifism you took (mana value 2) is destroyed too, and goes to its owner's graveyard.
      expect(game.ids(game.seats[1].graveyardCards).sort()).toEqual(['bears', 'land', 'pac'])
      expect(game.onBattlefield(2, 'ring')).toBeTruthy()
    })

    it('Reduce counters unless {3} is paid; Rubble keeps up to three lands tapped through the next untap step', () => {
      const game = table(cards)
      game.state.activeSeatId = 2
      game.ok(game.cast(2, 'Shock', 'shock', { targetSeatId: 1 }))
      game.put(1, 'Reduce // Rubble', 'rr', 'handCards')
      game.ok(game.castHalf(1, 'rr', 0, { stackObjectId: game.state.stack[0].id }))
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.drain(['decline'])
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['shock'])
      game.state.activeSeatId = 1
      const land = game.put(2, 'Mountain', 'm1')
      land.rotation = 90
      expect(game.castHalf(1, 'rr', 1, { targetCardIds: ['m1'] }).ok).toBe(false)
      game.ok(game.castHalf(1, 'rr', 1, { targetCardIds: ['m1'] }, { sourceZone: 'aftermath' }))
      game.drain()
      expect(game.ids(game.seats[0].exileCards)).toEqual(['rr'])
      expect(land.doesNotUntapNextTurn).toBe(true)
    })

    it('Find returns up to two creature cards; Finality may put two counters on your creature, then all creatures get -4/-4', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'b1', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'b2', 'graveyardCards')
      game.put(1, 'Find // Finality', 'ff', 'handCards')
      game.ok(game.castHalf(1, 'ff', 0, { targetCardIds: ['b1', 'b2'] }, HYBRID('black', 'green')))
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toEqual(['b1', 'b2'])
      const giant = game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Colossal Dreadmaw', 'maw')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Find // Finality', 'ff2', 'handCards')
      game.ok(game.castHalf(1, 'ff2', 1))
      game.drain(['giant'])
      expect(game.view(giant)).toMatchObject({ power: 1, toughness: 1 })
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['theirs'])
      expect(game.view(game.onBattlefield(2, 'maw'))).toMatchObject({ power: 2, toughness: 2 })
    })

    it('Grind puts -1/-1 counters on up to two creatures; Dust exiles only creatures that have one', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'g1')
      game.put(2, 'Colossal Dreadmaw', 'maw')
      game.put(1, 'Grind // Dust', 'gd', 'handCards')
      game.ok(game.castHalf(1, 'gd', 0, { targetCardIds: ['g1'] }))
      game.drain()
      expect(game.view(game.onBattlefield(2, 'g1'))).toMatchObject({ power: 2, toughness: 2 })
      expect(game.castHalf(1, 'gd', 1, { targetCardIds: ['g1', 'maw'] }, { sourceZone: 'aftermath' }).ok).toBe(false)
      game.ok(game.castHalf(1, 'gd', 1, { targetCardIds: ['g1'] }, { sourceZone: 'aftermath' }))
      game.drain()
      expect(game.ids(game.seats[1].exileCards)).toEqual(['g1'])
      expect(game.onBattlefield(2, 'maw')).toBeTruthy()
    })
  })
})

describe("tf1c-adventures-and-prepared", () => {
  const advance = __imp_0_advance
  const attack = __imp_2_attack
  // TF1C: more authored two-faced cards (TF1A's form) on existing pieces: Adventures, a split card and prepared creatures.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Glamdring, Foe-hammer // Gleam of Death', 'Monster Manual // Zoological Study', 'Hide // Seek',
      'Devouring Sugarmaw // Have for Dinner', 'Two-Handed Axe // Sweeping Cleave',
      'Emeritus of Truce // Swords to Plowshares', "Inspired Skypainter // Maestro's Gift", 'Kellan, Daring Traveler // Journey On',
      'Gollum, Silent Slinker // Meager Meal', 'Brightcap Badger // Fungus Frolic', 'Grizzly Bears', 'Colossal Dreadmaw', 'Island', 'Sol Ring', 'Pacifism', 'Opt', 'Murder', 'Hill Giant'])
  })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, amount: any) => sum + amount, 0)

  describe('Adventures (TF1C)', () => {
    it('Gleam of Death takes every milled instant and sorcery; Glamdring reduces instants and sorceries by the equipped creature\'s power', () => {
      const game = table(cards)
      game.stackLibrary(1, [['Island', 'i0'], ['Opt', 'o1'], ['Grizzly Bears', 'b1'], ['Murder', 'm1'], ['Island', 'i1'], ['Opt', 'o2'], ['Island', 'i2']])
      game.put(1, 'Glamdring, Foe-hammer // Gleam of Death', 'glam', 'handCards')
      game.ok(game.castFace(1, 'glam'))
      game.drain()
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['m1', 'o1', 'o2'])
      expect(game.ids(game.seats[0].mainDeck)).toEqual(['i0'])
      game.ok(game.castFront(1, 'glam', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      // Unattached: Murder costs {1}{B}{B}.
      game.put(2, 'Grizzly Bears', 'b2')
      let before = total(game)
      game.ok(game.castFront(1, 'm1', { targetCardId: 'b2' }))
      expect(before - total(game)).toBe(3)
      game.drain()
      // Attached to a 2-power creature: {B}{B}.
      game.put(1, 'Grizzly Bears', 'bearer')
      game.onBattlefield(1, 'glam').attachedToCardId = 'bearer'
      game.put(1, 'Murder', 'm2', 'handCards')
      game.put(2, 'Grizzly Bears', 'b3')
      before = total(game)
      game.ok(game.castFront(1, 'm2', { targetCardId: 'b3' }))
      expect(before - total(game)).toBe(2)
    })

    it('Zoological Study returns a milled creature card; Monster Manual may put a creature card from your hand onto the battlefield', () => {
      const game = table(cards)
      game.stackLibrary(1, [['Island', 'i0'], ['Opt', 'o1'], ['Grizzly Bears', 'b1'], ['Island', 'i1'], ['Opt', 'o2'], ['Island', 'i2']])
      game.put(1, 'Monster Manual // Zoological Study', 'mm', 'handCards')
      game.ok(game.castFace(1, 'mm'))
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toEqual(['b1'])
      game.ok(game.castFront(1, 'mm', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      game.ok(game.activate('mm', { index: 0 }))
      game.drain(['b1'])
      expect(game.onBattlefield(1, 'b1')).toBeTruthy()
    })

    it('Have for Dinner makes a Human and a Food; the Sugarmaw taps unless you sacrifice an artifact, enchantment or token', () => {
      const game = table(cards)
      game.put(1, 'Devouring Sugarmaw // Have for Dinner', 'maw', 'handCards')
      game.ok(game.castFace(1, 'maw'))
      game.drain()
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name).sort()).toEqual(['Food', 'Human'])
      game.ok(game.castFront(1, 'maw', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      const human = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Human')
      advance(game, 'untap')
      game.drain([human.id])
      expect(game.onBattlefield(1, human.id)).toBeUndefined()
      expect(game.onBattlefield(1, 'maw').rotation).toBe(0)
      advance(game, 'untap')
      game.drain([''])
      expect(game.onBattlefield(1, 'maw').rotation).toBe(90)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Food')).toBe(true)
    })

    it('Two-Handed Axe doubles the equipped creature\'s power as it attacks; Sweeping Cleave gives your creature double strike', () => {
      const game = table(cards)
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Two-Handed Axe // Sweeping Cleave', 'axe', 'handCards')
      expect(game.castFace(1, 'axe', { targetCardId: 'theirs' }).ok).toBe(false)
      game.ok(game.castFace(1, 'axe', { targetCardId: 'giant' }))
      game.drain()
      expect(game.view(game.onBattlefield(1, 'giant')).keywords).toContain('Double strike')
      game.ok(game.castFront(1, 'axe', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      game.onBattlefield(1, 'axe').attachedToCardId = 'giant'
      attack(game, 'giant')
      game.drain()
      expect(game.view(game.onBattlefield(1, 'giant'))).toMatchObject({ power: 6, toughness: 3 })
    })

    it('Journey On makes one Map plus one per opponent with an artifact; Kellan reveals the top card as he attacks', () => {
      const game = table(cards)
      game.put(1, 'Kellan, Daring Traveler // Journey On', 'kellan', 'handCards')
      game.ok(game.castFace(1, 'kellan'))
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Map')).toHaveLength(1)
      game.put(2, 'Sol Ring', 'ring')
      game.put(1, 'Kellan, Daring Traveler // Journey On', 'kellan2', 'handCards')
      game.ok(game.castFace(1, 'kellan2'))
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Map')).toHaveLength(3)
      game.ok(game.castFront(1, 'kellan', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      game.onBattlefield(1, 'kellan').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.stackLibrary(1, [['Island', 'i0'], ['Colossal Dreadmaw', 'big'], ['Grizzly Bears', 'small']])
      attack(game, 'kellan')
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toContain('small')
      // A creature card with mana value 6: not to the hand; the "may" puts it into the graveyard.
      game.state.step = 'precombatMain'
      game.onBattlefield(1, 'kellan').rotation = 0
      game.state.attackers = []
      const second = table(cards)
      second.put(1, 'Kellan, Daring Traveler // Journey On', 'k')
      second.stackLibrary(1, [['Island', 'i0'], ['Colossal Dreadmaw', 'big']])
      attack(second, 'k')
      second.drain(['no'])
      expect(second.ids(second.seats[0].mainDeck)).toEqual(['i0', 'big'])
      const third = table(cards)
      third.put(1, 'Kellan, Daring Traveler // Journey On', 'k')
      third.stackLibrary(1, [['Island', 'i0'], ['Colossal Dreadmaw', 'big']])
      attack(third, 'k')
      third.drain(['yes'])
      expect(third.ids(third.seats[0].graveyardCards)).toEqual(['big'])
    })

    it('Meager Meal: a target player gains 2 life, with or without a creature getting a counter', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Gollum, Silent Slinker // Meager Meal', 'gollum', 'handCards')
      game.ok(game.castFace(1, 'gollum', { targetSeatId: 2, secondTargetCardId: 'bears' }))
      game.drain()
      expect(game.view(bears)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.seats[1].lifeTotal).toBe(22)
      game.put(1, 'Gollum, Silent Slinker // Meager Meal', 'gollum2', 'handCards')
      game.ok(game.castFace(1, 'gollum2', { targetSeatId: 1 }))
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(22)
      game.ok(game.castFront(1, 'gollum', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      expect(game.view(game.onBattlefield(1, 'gollum')).keywords).toContain('Menace')
    })
  })

  describe('Brightcap Badger (TF1C)', () => {
    it('Fungus Frolic makes two Saprolings; the Badger gives them "{T}: Add {G}" and makes one at your end step only', () => {
      const game = table(cards)
      game.put(1, 'Brightcap Badger // Fungus Frolic', 'badger', 'handCards')
      game.ok(game.castFace(1, 'badger'))
      game.drain()
      const saprolings = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Saproling')
      expect(saprolings()).toHaveLength(2)
      game.ok(game.castFront(1, 'badger', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      const [first] = saprolings()
      first.enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      const green = game.seats[0].manaCounters.green
      game.ok(game.activate(first.id, { index: 0 }))
      game.drain()
      expect(game.seats[0].manaCounters.green).toBe(green + 1)
      // The Bears isn't a Saproling.
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('bears', { index: 0 }).ok).toBe(false)
      advance(game, 'postcombatMain')
      game.drain()
      expect(saprolings()).toHaveLength(3)
      game.state.step = 'precombatMain'
      advance(game, 'postcombatMain', 2)
      game.drain()
      expect(saprolings()).toHaveLength(3)
    })
  })

  describe('a split card and prepared creatures (TF1C)', () => {
    it('Hide puts an artifact or enchantment on the bottom; Seek exiles a card from an opponent\'s library and gains its mana value', () => {
      const game = table(cards)
      game.put(2, 'Pacifism', 'pac')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Hide // Seek', 'hs', 'handCards')
      expect(game.castHalf(1, 'hs', 0, { targetCardId: 'bears' }).ok).toBe(false)
      game.ok(game.castHalf(1, 'hs', 0, { targetCardId: 'pac' }))
      game.drain()
      expect(game.seats[1].mainDeck[0].id).toBe('pac')
      game.stackLibrary(2, [['Island', 'i0'], ['Colossal Dreadmaw', 'maw'], ['Island', 'i1']])
      game.put(1, 'Hide // Seek', 'hs2', 'handCards')
      expect(game.castHalf(1, 'hs2', 1, { targetSeatId: 1 }).ok).toBe(false)
      game.ok(game.castHalf(1, 'hs2', 1, { targetSeatId: 2 }))
      game.drain(['maw'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['maw'])
      expect(game.seats[0].lifeTotal).toBe(26)
      expect(game.seats[1].mainDeck).toHaveLength(2)
    })

    it('Emeritus of Truce gives a target player an Inkling, then is prepared only if an opponent controls more creatures', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Grizzly Bears', 'b2')
      game.put(1, 'Emeritus of Truce // Swords to Plowshares', 'cat', 'handCards')
      game.ok(game.castFront(1, 'cat'))
      game.drain(['2'])
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Inkling')).toHaveLength(1)
      expect(game.isPrepared('cat')).toBe(true)
      game.ok(game.castCopy(1, { targetCardId: 'b1' }))
      game.drain()
      expect(game.ids(game.seats[1].exileCards)).toEqual(['b1'])
      expect(game.seats[1].lifeTotal).toBe(22)
      const other = table(cards)
      other.put(2, 'Grizzly Bears', 'b1')
      other.put(1, 'Emeritus of Truce // Swords to Plowshares', 'cat', 'handCards')
      other.ok(other.castFront(1, 'cat'))
      other.drain(['1'])
      expect(other.isPrepared('cat')).toBe(false)
    })

    it('Inspired Skypainter is prepared as it enters and when a creature token deals combat damage; Maestro\'s Gift copies with haste', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, "Inspired Skypainter // Maestro's Gift", 'sky', 'handCards')
      game.ok(game.castFront(1, 'sky'))
      game.drain()
      expect(game.isPrepared('sky')).toBe(true)
      game.ok(game.castCopy(1, { targetCardId: 'bears' }))
      game.drain()
      const token = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Grizzly Bears' && card.id !== 'bears')
      expect(game.view(token).keywords).toContain('Haste')
      expect(game.isPrepared('sky')).toBe(false)
      // The nontoken Bears deals combat damage: not prepared.
      attack(game, 'bears')
      game.drain()
      dealCombatDamage(game)
      game.drain()
      expect(game.isPrepared('sky')).toBe(false)
      const second = table(cards)
      second.put(1, "Inspired Skypainter // Maestro's Gift", 'sky')
      const tokenBears = second.put(1, 'Grizzly Bears', 'tok')
      tokenBears.isToken = true
      attack(second, 'tok')
      second.drain()
      dealCombatDamage(second)
      second.drain()
      expect(second.isPrepared('sky')).toBe(true)
    })
  })
})

describe("tf1d-split-halves", () => {
  // TF1D: more authored split cards (TF1A's form) on existing pieces.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Insult // Injury', 'Rags // Riches', 'Invert // Invent', 'Discovery // Dispersal', 'Leave // Chance',
      'Grizzly Bears', 'Colossal Dreadmaw', 'Hill Giant', 'Island', 'Sol Ring', 'Pacifism', 'Opt', 'Shock', 'Lightning Bolt', 'Murder', 'Jace Beleren'])
  })

  describe('split halves (TF1D)', () => {
    it('Insult doubles damage from your sources this turn only; Injury hits a creature and a player or planeswalker from the graveyard', () => {
      const game = table(cards)
      game.put(1, 'Insult // Injury', 'ii', 'handCards')
      game.ok(game.castHalf(1, 'ii', 0))
      game.drain()
      game.ok(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
      // An opponent's source isn't doubled.
      game.state.activeSeatId = 2
      game.ok(game.cast(2, 'Shock', 'shock2', { targetSeatId: 1 }))
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(18)
      game.state.activeSeatId = 1
      game.put(2, 'Colossal Dreadmaw', 'maw')
      expect(game.castHalf(1, 'ii', 1, { targetCardId: 'maw', secondTargetSeatId: 2 }).ok).toBe(false)
      game.ok(game.castHalf(1, 'ii', 1, { targetCardId: 'maw', secondTargetSeatId: 2 }, { sourceZone: 'aftermath' }))
      game.drain()
      // Still this turn: doubled.
      expect(game.onBattlefield(2, 'maw').damageMarked).toBe(4)
      expect(game.seats[1].lifeTotal).toBe(12)
      expect(game.ids(game.seats[0].exileCards)).toEqual(['ii'])
    })

    it('Rags gives all creatures -2/-2; Riches takes the creature each opponent chooses', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(2, 'Colossal Dreadmaw', 'maw')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Rags // Riches', 'rr', 'handCards')
      game.ok(game.castHalf(1, 'rr', 0))
      game.drain()
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['mine', 'rr'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['theirs'])
      expect(game.view(game.onBattlefield(2, 'giant'))).toMatchObject({ power: 1, toughness: 1 })
      game.ok(game.castHalf(1, 'rr', 1, {}, { sourceZone: 'aftermath' }))
      // The opponent chooses: the Hill Giant, not the Dreadmaw.
      expect(game.state.pendingKeywordChoice?.chooserSeatId ?? 2).toBe(2)
      game.drain(['giant'])
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      expect(game.onBattlefield(2, 'maw')).toBeTruthy()
    })

    it('Invert switches up to two creatures\' power and toughness; Invent finds an instant and a sorcery', () => {
      const game = table(cards)
      const giant = game.put(1, 'Hill Giant', 'giant')
      const maw = game.put(2, 'Colossal Dreadmaw', 'maw')
      giant.plusOneCounters = 0
      game.put(1, 'Invert // Invent', 'ii', 'handCards')
      game.ok(game.castHalf(1, 'ii', 0, { targetCardIds: ['giant'] }, { hybridManaPayments: ['blue'] }))
      game.drain()
      expect(game.view(giant)).toMatchObject({ power: 3, toughness: 3 })
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      bears.plusOneCounters = 1
      game.put(1, 'Invert // Invent', 'ii2', 'handCards')
      game.ok(game.castHalf(1, 'ii2', 0, { targetCardIds: ['bears'] }, { hybridManaPayments: ['red'] }))
      game.drain()
      expect(game.view(bears)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(maw)).toMatchObject({ power: 6, toughness: 6 })
      game.stackLibrary(1, [['Opt', 'opt'], ['Island', 'i1'], ['Murder', 'murder'], ['Colossal Dreadmaw', 'big']])
      game.put(1, 'Invert // Invent', 'ii3', 'handCards')
      game.ok(game.castHalf(1, 'ii3', 1))
      game.drain(['opt'])
      expect(game.ids(game.seats[0].handCards)).toContain('opt')
      expect(game.ids(game.seats[0].handCards)).not.toContain('murder')
    })

    it('Discovery surveils 2 and draws; Dispersal makes each opponent return their greatest mana value nonland permanent and discard', () => {
      const game = table(cards)
      game.put(1, 'Discovery // Dispersal', 'dd', 'handCards')
      game.ok(game.castHalf(1, 'dd', 0, {}, { hybridManaPayments: ['black'] }))
      game.resolve()
      game.ok(resolveInspection(game.seats[0], ['graveyard', 'top'], [0, 1]))
      game.state.pendingInspectionSeatId = null
      const hand = game.seats[0].handCards.length
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.seats[0].graveyardCards.length).toBe(2)
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Colossal Dreadmaw', 'maw')
      game.put(2, 'Opt', 'card', 'handCards')
      game.put(1, 'Discovery // Dispersal', 'dd2', 'handCards')
      game.ok(game.castHalf(1, 'dd2', 1))
      // Only the Dreadmaw could be returned (no choice was asked); then the discard.
      game.drain(['card'])
      expect(game.ids(game.seats[1].handCards)).toEqual(['maw'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['card'])
      expect(game.onBattlefield(2, 'bears')).toBeTruthy()
    })

    it('Leave returns any number of permanents you own; Chance discards any number and draws that many from the graveyard', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Sol Ring', 'ring')
      const stolen = game.put(1, 'Hill Giant', 'stolen')
      stolen.ownerSeatId = 2
      game.put(1, 'Leave // Chance', 'lc', 'handCards')
      expect(game.castHalf(1, 'lc', 0, { targetCardIds: ['b1', 'stolen'] }).ok).toBe(false)
      game.ok(game.castHalf(1, 'lc', 0, { targetCardIds: ['b1', 'ring'] }))
      game.drain()
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['b1', 'ring'])
      game.ok(game.castHalf(1, 'lc', 1, {}, { sourceZone: 'aftermath' }))
      game.drain(['b1', 'ring'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['b1', 'ring'])
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.ids(game.seats[0].exileCards)).toEqual(['lc'])
    })
  })
})

describe("tf2a-land-back-fronts", () => {
  // TF2A: authored modal cards with a land on the back (`faces`): the front is
  // the authored spell or permanent, the back the stored land.
  const NAMES = ['Boggart Trawler // Boggart Bog', 'Bridgeworks Battle // Tanglespan Bridgeworks', 'Drowner of Truth // Drowned Jungle',
    'Hydroelectric Specimen // Hydroelectric Laboratory', 'Malakir Rebirth // Malakir Mire', 'Pelakka Predation // Pelakka Caverns',
    'Spikefield Hazard // Spikefield Cave', 'Sundering Eruption // Volcanic Fissure', 'Valakut Awakening // Valakut Stoneforge',
    'Bloodsoaked Insight // Sanguine Morass', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt', 'Murder', 'Island', 'Forest',
    'Mountain', 'Plains', 'Swamp', 'Sol Ring', 'Divination', 'Cancel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = makeTable(cards)
    // Resolve everything, answering each pending choice with the given values in order (else the first option).
    const step = () => {
      const resolved = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
      expect(resolved.ok, resolved.error).toBe(true)
    }
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice
        || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
        const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
        const choice = game.state.pendingKeywordChoice
        if (searching && !choice) {
          const found = resolveLandcycling(searching, queue.shift() ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false,
            game.state, game.seats) as any
          expect(found.ok, found.error).toBe(true)
        } else if (choice) {
          const options = choice.decision?.options ?? choice.options ?? []
          const pick = queue.shift() ?? options[0]?.value ?? options[0]?.id ?? 'yes'
          const multiple = ['chooseObjects', 'orderObjects'].includes(choice.decision?.type)
          const answered = game.answer(choice.chooserSeatId, multiple ? { values: pick === '' ? [] : String(pick).split(',') } : { value: pick })
          if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
        } else step()
      }
    }
    const settle = () => { performStateBasedActions(game.seats, game.state) }
    const castFrom = (seatId: number, card: any, targets: any = {}, choices: any = {}) => {
      game.state.prioritySeatId = seatId
      return castSpell(game.seats, game.state, seatId, card.id, getCardSpellDefinition(card)!, targets, getBattlefieldTriggeredAbilities, choices) as any
    }
    const playLand = (name: string, id: string) => {
      const card = game.put(1, name, id, 'handCards')
      card.landRulesDefinitions = getCardLandRulesDefinitions(card)
      return playBasicLand(game.seats, game.state, 1, id, { faceIndex: 1, payLifeForUntapped: false }, getBattlefieldTriggeredAbilities) as any
    }
    return { ...game, drain, step, settle, castFrom, playLand }
  }

  describe('authored modal cards with a land back (TF2A)', () => {
    it('Boggart Trawler exiles the target player\'s graveyard as it enters; its back is played as a land', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'dead-bears', 'graveyardCards')
      game.put(1, 'Hill Giant', 'my-giant', 'graveyardCards')
      expect(game.cast(1, 'Boggart Trawler // Boggart Bog', 'trawler').ok).toBe(true)
      // The trigger targets a player: the opponent.
      game.drain(['2'])
      expect(game.onBattlefield(1, 'trawler')).toBeTruthy()
      expect(game.seats[1].graveyardCards).toHaveLength(0)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['my-giant'])
      // Played as its land, it has no enters trigger.
      const played = game.playLand('Boggart Trawler // Boggart Bog', 'bog')
      expect(played.ok, played.error).toBe(true)
      expect(game.view(game.onBattlefield(1, 'bog')).typeLine).toBe('Land')
      expect(game.state.stack).toHaveLength(0)
    })

    it('Bridgeworks Battle pumps your creature and fights up to one creature you don\'t control', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Bridgeworks Battle // Tanglespan Bridgeworks', 'battle', { targetCardId: 'bears', secondTargetCardId: 'giant' }).ok).toBe(true)
      game.drain(); game.settle()
      // The 4/4 Bears deal 4 to the 3/3 Giant and take 3.
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(1, 'bears').damageMarked).toBe(3)
      expect(game.view(game.onBattlefield(1, 'bears'))).toMatchObject({ power: 4, toughness: 4 })
      // Up to one: no fight.
      const alone = table()
      alone.put(1, 'Grizzly Bears', 'bears')
      expect(alone.cast(1, 'Bridgeworks Battle // Tanglespan Bridgeworks', 'battle', { targetCardId: 'bears' }).ok).toBe(true)
      alone.drain()
      expect(alone.view(alone.onBattlefield(1, 'bears'))).toMatchObject({ power: 4, toughness: 4 })
      // Not an opponent's creature as the first target.
      const wrong = table()
      wrong.put(2, 'Grizzly Bears', 'their-bears')
      expect(wrong.cast(1, 'Bridgeworks Battle // Tanglespan Bridgeworks', 'battle', { targetCardId: 'their-bears' }).ok).toBe(false)
    })

    it('Drowner of Truth makes two Spawn only when {C} was spent to cast it', () => {
      const spawn = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Eldrazi Spawn')
      const game = table()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 5 }
      expect(game.cast(1, 'Drowner of Truth // Drowned Jungle', 'drowner', {}, { hybridManaPayments: ['green', 'green'] }).ok).toBe(true)
      expect(game.state.stack.length).toBe(2)
      game.drain()
      expect(spawn(game)).toHaveLength(2)
      expect(game.view(game.onBattlefield(1, 'drowner'))).toMatchObject({ power: 7, toughness: 6 })
      const none = table()
      none.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 5, colorless: 0 }
      expect(none.cast(1, 'Drowner of Truth // Drowned Jungle', 'drowner', {}, { hybridManaPayments: ['blue', 'blue'] }).ok).toBe(true)
      expect(none.state.stack.length).toBe(1)
      none.drain()
      expect(spawn(none)).toHaveLength(0)
      expect(none.onBattlefield(1, 'drowner')).toBeTruthy()
    })

    it('Hydroelectric Specimen has flash and may move a single-target instant to itself', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      const bolt = game.state.stack.at(-1).id
      // Flash: cast with the Bolt on the stack.
      expect(game.cast(1, 'Hydroelectric Specimen // Hydroelectric Laboratory', 'specimen').ok).toBe(true)
      game.step()
      expect(game.onBattlefield(1, 'specimen')).toBeTruthy()
      game.drain([bolt, 'yes'])
      game.settle()
      expect(game.onBattlefield(1, 'bears').damageMarked).toBe(0)
      expect(game.onBattlefield(1, 'specimen').damageMarked).toBe(3)
      // "You may": declined, the Bolt keeps its target.
      const keep = table()
      keep.put(1, 'Grizzly Bears', 'bears')
      expect(keep.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      const kept = keep.state.stack.at(-1).id
      expect(keep.cast(1, 'Hydroelectric Specimen // Hydroelectric Laboratory', 'specimen').ok).toBe(true)
      keep.step()
      keep.drain([kept, 'no'])
      keep.settle()
      expect(keep.onBattlefield(1, 'bears')).toBeUndefined()
      expect(keep.onBattlefield(1, 'specimen').damageMarked).toBe(0)
    })

    it('Malakir Rebirth costs 2 life and returns the creature tapped when it dies this turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Malakir Rebirth // Malakir Mire', 'rebirth', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      const bears = game.onBattlefield(1, 'bears')
      expect(bears).toBeTruthy()
      expect(bears.rotation).toBe(90)
      // Played as its land, it enters tapped.
      const played = game.playLand('Malakir Rebirth // Malakir Mire', 'mire')
      expect(played.ok, played.error).toBe(true)
      expect(game.onBattlefield(1, 'mire').rotation).toBe(90)
    })

    it('Pelakka Predation makes an opponent discard a card with mana value 3 or greater that you choose', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears', 'handCards'); game.put(2, 'Serra Angel', 'angel', 'handCards'); game.put(2, 'Hill Giant', 'giant', 'handCards')
      expect(game.cast(1, 'Pelakka Predation // Pelakka Caverns', 'predation', { targetSeatId: 2 }).ok).toBe(true)
      const choice = () => game.state.pendingKeywordChoice
      game.step()
      const values = (choice()?.decision?.options ?? []).map((option: any) => option.value ?? option.id)
      expect(values).toEqual(expect.arrayContaining(['angel', 'giant']))
      expect(values).not.toContain('bears')
      game.drain(['angel'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['angel'])
      expect(game.ids(game.seats[1].handCards)).toEqual(['bears', 'giant'])
      // Not yourself.
      expect(table().cast(1, 'Pelakka Predation // Pelakka Caverns', 'predation', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('Spikefield Hazard deals 1 damage to any target and exiles a permanent it damaged that would die', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Spikefield Hazard // Spikefield Cave', 'hazard', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.onBattlefield(2, 'bears').damageMarked).toBe(1)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain(); game.settle()
      expect(game.ids(game.seats[1].exileCards)).toContain('bears')
      expect(game.ids(game.seats[1].graveyardCards)).not.toContain('bears')
      const face = table()
      expect(face.cast(1, 'Spikefield Hazard // Spikefield Cave', 'hazard', { targetSeatId: 2 }).ok).toBe(true)
      face.drain()
      expect(face.seats[1].lifeTotal).toBe(19)
    })

    it('Sundering Eruption destroys a land, offers its controller a basic land, and stops creatures without flying from blocking', () => {
      const game = table()
      game.put(2, 'Forest', 'their-forest'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel')
      game.seats[1].mainDeck.push(game.put(2, 'Mountain', 'their-mountain', 'exileCards'))
      game.seats[1].exileCards = []
      expect(game.cast(1, 'Sundering Eruption // Volcanic Fissure', 'eruption', { targetCardId: 'their-forest' }).ok).toBe(true)
      game.step()
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      game.drain(['yes', 'their-mountain'])
      expect(game.ids(game.seats[1].graveyardCards)).toContain('their-forest')
      expect(game.view(game.onBattlefield(2, 'bears')).keywords).toContain("Can't block")
      expect(game.view(game.onBattlefield(2, 'angel')).keywords ?? []).not.toContain("Can't block")
      // Not a creature.
      expect(table().cast(1, 'Sundering Eruption // Volcanic Fissure', 'eruption', { targetCardId: 'deck-2-1' }).ok).toBe(false)
    })

    it('Valakut Awakening bottoms any number of cards from your hand and draws that many plus one', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'a', 'handCards'); game.put(1, 'Hill Giant', 'b', 'handCards'); game.put(1, 'Murder', 'c', 'handCards')
      expect(game.cast(1, 'Valakut Awakening // Valakut Stoneforge', 'awakening').ok).toBe(true)
      game.drain(['a,b'])
      expect(game.ids(game.seats[0].handCards)).toContain('c')
      expect(game.seats[0].handCards).toHaveLength(4)
      expect(game.ids(game.seats[0].mainDeck).slice(0, 2).sort()).toEqual(['a', 'b'])
      const none = table()
      expect(none.cast(1, 'Valakut Awakening // Valakut Stoneforge', 'awakening').ok).toBe(true)
      none.drain([''])
      expect(none.seats[0].handCards).toHaveLength(1)
    })

    it('Bloodsoaked Insight costs less for the life your opponents lost and lets you play the three exiled cards', () => {
      const game = table()
      game.seats[1].lifeTotal = 15
      game.state.lifeLostBySeatThisTurn = { 2: 5 }
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 }
      const card = game.put(1, 'Bloodsoaked Insight // Sanguine Morass', 'insight', 'handCards')
      const cheap = game.castFrom(1, card, { targetSeatId: 2 }, { hybridManaPayments: ['black', 'black'] })
      expect(cheap.ok, cheap.error).toBe(true)
      game.drain()
      const exiled = game.seats[0].exileCards.filter((entry: any) => entry.landImpulsePermission?.controllerSeatId === 1)
      expect(exiled).toHaveLength(3)
      expect(exiled.every((entry: any) => entry.landImpulsePermission.anyTypeMana === true)).toBe(true)
      expect(game.seats[1].mainDeck).toHaveLength(1)
      // Without life lost it costs all seven.
      const full = table()
      full.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 }
      expect(full.cast(1, 'Bloodsoaked Insight // Sanguine Morass', 'insight', { targetSeatId: 2 }, { hybridManaPayments: ['black', 'black'] }).ok).toBe(false)
      expect(table().cast(1, 'Bloodsoaked Insight // Sanguine Morass', 'insight', { targetSeatId: 1 }, { hybridManaPayments: ['black', 'red'] }).ok).toBe(false)
    })
  })
})

describe("tf2b-disturb", () => {
  const advance = __imp_1_advance
  const attack = __imp_3_attack
  // TF2B: Disturb with an Aura on the back (cast from the graveyard as an Aura spell with its target), and Disturb cards
  // authored as two faces.
  const NAMES = ['Binding Geist // Spectral Binding', 'Distracting Geist // Clever Distraction', 'Dorothea, Vengeful Victim // Dorothea\'s Retribution',
    'Drogskol Infantry // Drogskol Armaments', 'Kindly Ancestor // Ancestor\'s Embrace', 'Lantern Bearer // Lanterns\' Lift',
    'Mirrorhall Mimic // Ghastly Mimicry', 'Mischievous Catgeist // Catlike Curiosity', 'Twinblade Geist // Twinblade Invocation',
    'Faithbound Judge // Sinner\'s Judgment', 'Devoted Grafkeeper // Departed Soulkeeper', 'Baithook Angler // Hook-Haunt Drifter',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = makeTable(cards)
    const settle = () => { const result: any = performStateBasedActions(game.seats, game.state); game.trigger(result?.events ?? []) }
    const disturb = (name: string, id: string, targets: any = {}, seatId = 1) => {
      const card = game.put(seatId, name, id, 'graveyardCards')
      game.state.prioritySeatId = seatId
      return castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(card)!, targets, getBattlefieldTriggeredAbilities,
        { sourceZone: 'disturb' }) as any
    }
    const aura = (id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
    return { ...game, settle, disturb, aura }
  }

  describe('Disturb onto an Aura back (TF2B)', () => {
    it('Kindly Ancestor is cast from the graveyard as Ancestor\'s Embrace, needs a creature target, attaches, and is exiled when it would die', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.disturb('Kindly Ancestor // Ancestor\'s Embrace', 'no-target').ok).toBe(false)
      const game2 = table()
      game2.put(1, 'Grizzly Bears', 'bears')
      game2.put(1, 'Island', 'land')
      expect(game2.disturb('Kindly Ancestor // Ancestor\'s Embrace', 'land-target', { targetCardId: 'land' }).ok).toBe(false)
      const cast = game.disturb('Kindly Ancestor // Ancestor\'s Embrace', 'ancestor', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.state.stack[0].cardSnapshot).toMatchObject({ type_line: 'Enchantment — Aura' })
      drain(game)
      const embrace = game.aura('ancestor')
      expect(embrace).toMatchObject({ attachedToCardId: 'bears', isTransformed: true })
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Lifelink')
      // The creature dies: the Aura would go to the graveyard and is exiled instead, its front face up.
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      game.settle(); game.settle()
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('ancestor')
      const exiled = game.seats[0].exileCards.find((card: any) => card.id === 'ancestor')
      expect(exiled).toBeTruthy()
      expect(exiled.isTransformed).not.toBe(true)
    })

    it('the Aura backs give the enchanted creature their bonuses', () => {
      const rows: [string, any, string[]][] = [
        ['Binding Geist // Spectral Binding', { power: 0, toughness: 2 }, []],
        ['Drogskol Infantry // Drogskol Armaments', { power: 4, toughness: 4 }, []],
        ['Lantern Bearer // Lanterns\' Lift', { power: 3, toughness: 3 }, ['Flying']],
        ['Twinblade Geist // Twinblade Invocation', { power: 2, toughness: 2 }, ['Double Strike']],
      ]
      for (const [name, stats, keywords] of rows) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        const cast = game.disturb(name, 'aura', { targetCardId: 'bears' })
        expect(cast.ok, `${name}: ${cast.error}`).toBe(true)
        drain(game)
        expect(game.aura('aura')?.attachedToCardId, name).toBe('bears')
        const view = game.view(game.onBattlefield(1, 'bears'))
        expect(view, name).toMatchObject(stats)
        for (const keyword of keywords) expect(view.keywords, name).toContain(keyword)
      }
    })

    it('a creature back still disturbs as before (Baithook Angler)', () => {
      const game = table()
      const cast = game.disturb('Baithook Angler // Hook-Haunt Drifter', 'angler')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'angler'))).toMatchObject({ power: 1, toughness: 2, typeLine: 'Creature — Spirit' })
    })
  })

  describe('Disturb fronts and backs (TF2B)', () => {
    it('Binding Geist gives an opponent\'s creature -2/-0 when it attacks', () => {
      const game = table()
      game.put(1, 'Binding Geist // Spectral Binding', 'geist')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'geist')
      drain(game, ['giant'])
      expect(game.view(game.onBattlefield(2, 'giant'))).toMatchObject({ power: 1, toughness: 3 })
    })

    it('Distracting Geist and Clever Distraction tap a creature of the defending player when the creature attacks', () => {
      const game = table()
      game.put(1, 'Distracting Geist // Clever Distraction', 'geist')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'geist')
      drain(game, ['giant'])
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
      const aura = table()
      aura.put(1, 'Grizzly Bears', 'bears'); aura.put(2, 'Hill Giant', 'giant')
      expect(aura.disturb('Distracting Geist // Clever Distraction', 'distraction', { targetCardId: 'bears' }).ok).toBe(true)
      drain(aura)
      attack(aura, 'bears')
      drain(aura, ['giant'])
      expect(aura.onBattlefield(2, 'giant').rotation).toBe(90)
    })

    it('Mischievous Catgeist and Catlike Curiosity draw on combat damage to a player', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.disturb('Mischievous Catgeist // Catlike Curiosity', 'curiosity', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      attack(game, 'bears')
      finishBlocks(game)
      settleToEndOfCombat(game)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[1].lifeTotal).toBe(18)
      const front = table()
      front.put(1, 'Mischievous Catgeist // Catlike Curiosity', 'cat')
      attack(front, 'cat')
      finishBlocks(front)
      settleToEndOfCombat(front)
      expect(front.seats[0].handCards).toHaveLength(1)
    })

    it('Dorothea is sacrificed at end of combat after attacking; Dorothea\'s Retribution makes an attacking 4/4 Spirit that is sacrificed then', () => {
      const game = table()
      game.put(1, 'Dorothea, Vengeful Victim // Dorothea\'s Retribution', 'dorothea')
      attack(game, 'dorothea')
      drain(game)
      finishBlocks(game)
      settleToEndOfCombat(game)
      expect(game.onBattlefield(1, 'dorothea')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('dorothea')
      const aura = table()
      aura.put(1, 'Grizzly Bears', 'bears')
      expect(aura.disturb('Dorothea, Vengeful Victim // Dorothea\'s Retribution', 'retribution', { targetCardId: 'bears' }).ok).toBe(true)
      drain(aura)
      attack(aura, 'bears')
      drain(aura, ['2'])
      const spirit = aura.seats[0].battlefieldCards.find((card: any) => card.name === 'Spirit')
      expect(spirit).toBeTruthy()
      expect(spirit.rotation).toBe(90)
      expect(aura.state.attackers.map((entry: any) => entry.cardId ?? entry.attackerCardId ?? entry)).toEqual(expect.arrayContaining([spirit.id]))
      finishBlocks(aura)
      settleToEndOfCombat(aura)
      expect(aura.seats[1].lifeTotal).toBe(14)
      expect(aura.seats[0].battlefieldCards.some((card: any) => card.name === 'Spirit')).toBe(false)
      expect(aura.onBattlefield(1, 'bears')).toBeTruthy()
    })

    it('Mirrorhall Mimic enters as a Spirit copy; Ghastly Mimicry copies the enchanted creature as a Spirit each upkeep', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Mirrorhall Mimic // Ghastly Mimicry', 'mimic').ok).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
      game.answer(1, { values: ['giant'] })
      drain(game)
      const mimic = game.view(game.onBattlefield(1, 'mimic'))
      expect(mimic).toMatchObject({ power: 3, toughness: 3 })
      expect(mimic.typeLine).toMatch(/Giant/)
      expect(mimic.typeLine).toMatch(/Spirit/)
      const aura = table()
      aura.put(1, 'Grizzly Bears', 'bears')
      expect(aura.disturb('Mirrorhall Mimic // Ghastly Mimicry', 'mimicry', { targetCardId: 'bears' }).ok).toBe(true)
      drain(aura)
      advance(aura, 'untap', 1)
      drain(aura)
      const copies = aura.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears' && card.id !== 'bears')
      expect(copies).toHaveLength(1)
      expect(aura.view(copies[0]).typeLine).toMatch(/Bear Spirit|Spirit/)
      // Not on the opponent's upkeep.
      advance(aura, 'untap', 2)
      drain(aura)
      expect(aura.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(2)
    })

    it('Faithbound Judge counts judgment up to three and then may attack; Sinner\'s Judgment makes the enchanted player lose at three', () => {
      const game = table()
      game.put(1, 'Faithbound Judge // Sinner\'s Judgment', 'judge')
      for (let turn = 0; turn < 4; turn += 1) { advance(game, 'untap', 1); drain(game) }
      expect(game.onBattlefield(1, 'judge').counters?.judgment ?? game.onBattlefield(1, 'judge').judgmentCounters).toBe(3)
      const fresh = table()
      fresh.put(1, 'Faithbound Judge // Sinner\'s Judgment', 'judge')
      advance(fresh, 'untap', 1); drain(fresh)
      expect(fresh.view(fresh.onBattlefield(1, 'judge')).keywords).not.toContain('Can attack as though it didn\'t have defender')
      expect(game.view(game.onBattlefield(1, 'judge')).keywords).toContain('Can attack as though it didn\'t have defender')

      const curse = table()
      const cast = curse.disturb('Faithbound Judge // Sinner\'s Judgment', 'judgment', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      drain(curse)
      expect(curse.aura('judgment')).toBeTruthy()
      for (let turn = 0; turn < 2; turn += 1) { advance(curse, 'untap', 1); drain(curse) }
      expect(curse.seats[1].isEliminated ?? false).toBe(false)
      advance(curse, 'untap', 2); drain(curse)
      expect(curse.seats[1].isEliminated ?? false).toBe(false)
      advance(curse, 'untap', 1); drain(curse)
      // The enchanted player loses (a loss the state-based actions apply).
      expect(curse.seats[1].isEliminated).toBe(true)
      expect(curse.seats[0].isEliminated ?? false).toBe(false)
      expect(curse.state.winnerSeatId).toBe(1)
    })

    it('Devoted Grafkeeper mills two, taps an opponent\'s creature when you cast a spell from your graveyard; Departed Soulkeeper blocks only fliers', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Devoted Grafkeeper // Departed Soulkeeper', 'graf').ok).toBe(true)
      drain(game)
      expect(game.seats[0].graveyardCards).toHaveLength(2)
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.disturb('Kindly Ancestor // Ancestor\'s Embrace', 'ancestor', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game, ['giant'])
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
      // A spell from the hand: no trigger.
      const hand = table()
      hand.put(1, 'Devoted Grafkeeper // Departed Soulkeeper', 'graf')
      hand.put(2, 'Hill Giant', 'giant')
      expect(hand.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      expect(hand.state.stack).toHaveLength(1)

      const back = table()
      expect(back.disturb('Devoted Grafkeeper // Departed Soulkeeper', 'keeper').ok).toBe(true)
      drain(back)
      const keeper = back.view(back.onBattlefield(1, 'keeper'))
      expect(keeper).toMatchObject({ power: 3, toughness: 1 })
      expect(keeper.keywords).toContain('Flying')
      back.put(2, 'Hill Giant', 'giant'); back.put(2, 'Serra Angel', 'angel')
      attackAs(back, 2, 'giant', 'angel')
      expect((declareBlocker(back.seats, back.state, 1, 'keeper', 'giant') as any).ok).toBe(false)
      expect((declareBlocker(back.seats, back.state, 1, 'keeper', 'angel') as any).ok).toBe(true)
    })
  })
})
