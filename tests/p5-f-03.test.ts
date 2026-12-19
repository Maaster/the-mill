// Consolidated test suite (3 original files).
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { activateKeywordAbility } from '../server/rules-casting.mjs'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { kill } from './support/table-helpers'
import { attack, dealCombatDamage } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { siegeTable } from './support/tf3-table'

describe("f3c-praetors-and-sagas", () => {
  let cards: Map<string, any>
  const NAMES = [
    'Crystal Fragments // Summon: Alexander',
    'Sheoldred // The True Scriptures',
    "Jecht, Reluctant Guardian // Braska's Final Aeon",
    'Vorinclex // The Grand Evolution',
    'Elesh Norn // The Argent Etchings',
    "Tribute to Horobi // Echo of Death's Wail",
    "Joshua, Phoenix's Dominant // Phoenix, Warden of Fire",
    "Dion, Bahamut's Dominant // Bahamut, Warden of Light",
    "Clive, Ifrit's Dominant // Ifrit, Warden of Inferno",
    "Jill, Shiva's Dominant // Shiva, Warden of Ice",
    'Forest', 'Mountain', 'Island', 'Plains', 'Swamp',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Shock', 'Lightning Bolt', 'Sol Ring', 'Elite Vanguard', 'Serra Angel',
  ]
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const chapter = (game: any, id: string, number: number) => {
    const card = game.onBattlefield(1, id)
    card.loreCounters = number
    game.trigger([{ type: 'saga-chapter', cardId: id, seatId: 1, chapterNumber: number }])
  }

  const nextTurn = (game: any) => {
    game.state.turnNumber += 1
    game.state.cardsEnteredOrChangedControlThisTurn = []
    game.state.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId = {}
  }

  describe('F3C: 10 Transforming Sagas, Praetors, and Dominants (blink-transformed-counters)', () => {
    it('Crystal Fragments // Summon: Alexander: Equipment +1/+1, flips into Saga Construct with lore=1 + Ch I damage prevention + Ch III tap + SBA sac', () => {
      const game = siegeTable(cards)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.ok(game.cast(1, 'Crystal Fragments // Summon: Alexander', 'cf'))
      game.drain()
      game.ok(activateKeywordAbility(game.seats, game.state, 1, 'cf', 'equip', 'bear', getBattlefieldTriggeredAbilities))
      game.drain()
      expect(game.view(bear)).toMatchObject({ power: 3, toughness: 3 })

      // Sorcery speed only: refused on opponent's turn
      game.state.activeSeatId = 2
      expect(game.activate('cf', { index: 0 }).ok).toBe(false)
      game.state.activeSeatId = 1
      game.ok(game.activate('cf', { index: 0 }))
      game.drain()
      const alex = game.onBattlefield(1, 'cf')
      expect(alex.isTransformed).toBe(true)
      expect(alex.loreCounters).toBe(1)
      expect(game.view(alex)).toMatchObject({ power: 4, toughness: 3 })
      expect(game.view(alex).keywords).toContain('Flying')

      // Chapter I prevented all damage to creatures you control this turn (including creatures entering later!)
      const lateBear = game.put(1, 'Grizzly Bears', 'late-bear')
      game.ok(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'late-bear' }))
      game.drain()
      expect(lateBear.damageMarked).toBe(0)

      // Chapter III taps opponent's creatures, then SBA sacrifices Alexander after III
      const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
      chapter(game, 'cf', 3)
      game.drain()
      expect(oppBear.rotation).toBe(90)
      performStateBasedActions(game.seats, game.state)
      expect(game.seats[0].graveyardCards.map((c: any) => c.id)).toContain('cf')
    })

    it('Sheoldred // The True Scriptures: ETB opp sacs nontoken; flips only with opp gy >= 8; Saga I-III and returns front face up', () => {
      const game = siegeTable(cards)
      game.put(2, 'Grizzly Bears', 'opp-bear')
      game.ok(game.cast(1, 'Sheoldred // The True Scriptures', 'sheoldred'))
      game.drain(['opp-bear'])
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('opp-bear')

      // Fewer than 8 cards in opponent's graveyard -> activation refused
      expect(game.activate('sheoldred', { index: 0 }).ok).toBe(false)
      for (let i = 0; i < 7; i += 1) game.put(2, 'Swamp', `gy-${i}`, 'graveyardCards')
      game.put(2, 'Hill Giant', 'opp-giant')
      game.put(2, 'Island', 'oh1', 'handCards')
      game.put(2, 'Island', 'oh2', 'handCards')
      game.put(2, 'Island', 'oh3', 'handCards')

      // Activate flip -> enters as The True Scriptures with lore=1 -> Ch I destroys opp-giant
      game.ok(game.activate('sheoldred', { index: 0 }))
      game.drain(['opp-giant'])
      expect(game.onBattlefield(1, 'sheoldred').isTransformed).toBe(true)
      expect(game.onBattlefield(1, 'sheoldred').loreCounters).toBe(1)
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('opp-giant')

      // Ch II: opponent discards 3 and mills 3
      const deckBefore = game.seats[1].mainDeck.length
      chapter(game, 'sheoldred', 2)
      game.drain(['oh1', 'oh2', 'oh3'])
      expect(game.seats[1].handCards).toHaveLength(0)
      expect(game.seats[1].mainDeck.length).toBe(deckBefore - 3)

      // Ch III: reanimates ALL creature cards from all graveyards under your control, then returns front face up!
      chapter(game, 'sheoldred', 3)
      game.drain()
      expect(game.onBattlefield(1, 'opp-bear')).toBeTruthy()
      expect(game.onBattlefield(1, 'opp-giant')).toBeTruthy()
      const front = game.onBattlefield(1, 'sheoldred')
      expect(front.isTransformed).toBe(false)
      expect(front.type_line).toMatch(/Creature/)
      expect(game.view(front)).toMatchObject({ power: 4, toughness: 5 })
    })

    it("Jecht, Reluctant Guardian // Braska's Final Aeon: combat damage flips; back Saga I/II discard+draw, III opp sacs 2 creatures", () => {
      const game = siegeTable(cards)
      game.put(1, "Jecht, Reluctant Guardian // Braska's Final Aeon", 'jecht')
      game.put(2, 'Island', 'oh1', 'handCards')
      game.put(2, 'Island', 'oh2', 'handCards')
      game.state.turnNumber += 1
      attack(game, 'jecht')
      dealCombatDamage(game)
      const handBefore = game.seats[0].handCards.length
      game.drain(['yes', 'oh1'])
      const aeon = game.onBattlefield(1, 'jecht')
      expect(aeon.isTransformed).toBe(true)
      expect(aeon.loreCounters).toBe(1)
      expect(game.view(aeon)).toMatchObject({ power: 7, toughness: 7 })
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('oh1')

      game.put(2, 'Grizzly Bears', 'ob1')
      game.put(2, 'Hill Giant', 'ob2')
      chapter(game, 'jecht', 3)
      game.drain(['ob1,ob2'])
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['ob1', 'ob2']))
    })

    it('Vorinclex // The Grand Evolution: ETB searches 2 Forests; flips -> Ch I mills 10 & puts 2 creatures, Ch II divides 7 counters, Ch III grants fight and returns front', () => {
      const game = siegeTable(cards)
      game.seats[0].mainDeck = [
        ...Array.from({ length: 8 }, (_, i) => ({ ...structuredClone(cards.get('Island')), id: `mi-${i}`, ownerSeatId: 1, rotation: 0 })),
        { ...structuredClone(cards.get('Grizzly Bears')), id: 'mc-1', ownerSeatId: 1, rotation: 0 },
        { ...structuredClone(cards.get('Hill Giant')), id: 'mc-2', ownerSeatId: 1, rotation: 0 },
        { ...structuredClone(cards.get('Forest')), id: 'f1', ownerSeatId: 1, rotation: 0 },
        { ...structuredClone(cards.get('Forest')), id: 'f2', ownerSeatId: 1, rotation: 0 },
      ]
      game.ok(game.cast(1, 'Vorinclex // The Grand Evolution', 'vorinclex'))
      game.drain(['f1', 'f2'])
      expect(game.seats[0].handCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['f1', 'f2']))

      // Flip -> Ch I mills 10 and puts up to 2 creatures onto battlefield
      game.ok(game.activate('vorinclex', { index: 0 }))
      game.drain(['mc-1,mc-2'])
      expect(game.onBattlefield(1, 'vorinclex').isTransformed).toBe(true)
      expect(game.onBattlefield(1, 'mc-1')).toBeTruthy()
      expect(game.onBattlefield(1, 'mc-2')).toBeTruthy()

      // Ch II: distribute 7 +1/+1 counters
      chapter(game, 'vorinclex', 2)
      game.drain(['mc-1'])
      expect(game.onBattlefield(1, 'mc-1').plusOneCounters).toBe(7)

      // Ch III: grants {1}: fight to your creatures and returns Vorinclex front face up
      game.put(2, 'Grizzly Bears', 'opp-bear')
      chapter(game, 'vorinclex', 3)
      game.drain()
      expect(game.onBattlefield(1, 'vorinclex').isTransformed).toBe(false)
      expect(game.onBattlefield(1, 'mc-1').temporaryActivatedAbilities?.length).toBeGreaterThanOrEqual(1)
    })

    it('Elesh Norn // The Argent Etchings: punishes opp damage unless {1}; sac 3 flips; Ch I incubates 5x & transforms, Ch II +1/+1 double strike, Ch III board wipe + return front', () => {
      const game = siegeTable(cards)
      game.put(1, 'Elesh Norn // The Argent Etchings', 'norn')
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      game.ok(game.cast(2, 'Shock', 's1', { targetSeatId: 1 }))
      game.drain(['decline'])
      expect(game.seats[1].lifeTotal).toBe(18)

      // Refused without 3 other creatures to sacrifice
      const c1 = game.put(1, 'Grizzly Bears', 'c1')
      const c2 = game.put(1, 'Grizzly Bears', 'c2')
      expect(game.activate('norn', { index: 0, costPayments: [{ cardIds: [c1.id, c2.id] }] }).ok).toBe(false)
      const c3 = game.put(1, 'Grizzly Bears', 'c3')
      game.ok(game.activate('norn', { index: 0, costPayments: [{ cardIds: [c1.id, c2.id, c3.id] }] }))
      game.drain()
      // Ch I created 5 Incubator tokens with 2 +1/+1 counters and transformed them all into 0/0 Phyrexian creatures!
      const phyrexians = game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.isTransformed)
      expect(phyrexians).toHaveLength(5)
      expect(game.view(phyrexians[0])).toMatchObject({ power: 2, toughness: 2 })

      // Ch II: +1/+1 and double strike
      chapter(game, 'norn', 2)
      game.drain()
      expect(game.view(phyrexians[0]).keywords).toContain('Double Strike')
      expect(game.view(phyrexians[0])).toMatchObject({ power: 3, toughness: 3 })

      // Ch III: destroys non-artifact/non-land/non-Phyrexian permanents (opp Bear dies, opp Sol Ring + Forest + your Phyrexians survive), returns front face up
      game.put(2, 'Grizzly Bears', 'opp-bear')
      game.put(2, 'Sol Ring', 'opp-ring')
      game.put(2, 'Forest', 'opp-land')
      chapter(game, 'norn', 3)
      game.drain()
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('opp-bear')
      expect(game.onBattlefield(2, 'opp-ring')).toBeTruthy()
      expect(game.onBattlefield(2, 'opp-land')).toBeTruthy()
      expect(game.onBattlefield(1, 'norn').isTransformed).toBe(false)
    })

    it("Tribute to Horobi // Echo of Death's Wail: I/II give opp Rat Rogue; III transforms and steals all Rat tokens; attack optional sac draws", () => {
      const game = siegeTable(cards)
      game.ok(game.cast(1, "Tribute to Horobi // Echo of Death's Wail", 'horobi'))
      game.drain()
      chapter(game, 'horobi', 2)
      game.drain()
      expect(game.seats[1].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Rat Rogue')).toHaveLength(2)

      chapter(game, 'horobi', 3)
      game.drain()
      performStateBasedActions(game.seats, game.state)
      const echo = game.onBattlefield(1, 'horobi')
      expect(echo.isTransformed).toBe(true)
      const stolenRats = game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Rat Rogue')
      expect(stolenRats).toHaveLength(2)

      const handBefore = game.seats[0].handCards.length
      attack(game, 'horobi')
      game.drain([stolenRats[0].id])
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Rat Rogue')).toHaveLength(1)
    })

    it("Joshua, Phoenix's Dominant // Phoenix, Warden of Fire: ETB rummage up to 2; flip -> Ch I/II deal 2 each opp, Ch III reanimates MV<=6 and returns front", () => {
      const game = siegeTable(cards)
      game.put(1, 'Grizzly Bears', 'h1', 'handCards')
      game.put(1, 'Hill Giant', 'h2', 'handCards')
      game.ok(game.cast(1, "Joshua, Phoenix's Dominant // Phoenix, Warden of Fire", 'joshua'))
      game.drain(['h1', 'h2'])
      expect(game.seats[0].graveyardCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.seats[0].handCards).toHaveLength(2)

      // Activate flip (needs no summoning sickness for {T})
      nextTurn(game)
      game.ok(game.activate('joshua', { index: 0 }))
      game.drain()
      expect(game.onBattlefield(1, 'joshua').isTransformed).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(18) // Ch I dealt 2

      chapter(game, 'joshua', 2)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(16) // Ch II dealt 2

      // Ch III: return h1 (MV 2) + h2 (MV 4) = total MV 6, and return Phoenix front face up!
      chapter(game, 'joshua', 3)
      game.drain(['h1,h2'])
      expect(game.onBattlefield(1, 'h1')).toBeTruthy()
      expect(game.onBattlefield(1, 'h2')).toBeTruthy()
      expect(game.onBattlefield(1, 'joshua').isTransformed).toBe(false)
    })

    it("Dion, Bahamut's Dominant // Bahamut, Warden of Light: your-turn Knight flying + ETB Knight; flip -> Ch I/II +1/+1 & flying, Ch III destroy + return front", () => {
      const game = siegeTable(cards)
      game.ok(game.cast(1, "Dion, Bahamut's Dominant // Bahamut, Warden of Light", 'dion'))
      game.drain()
      const knight = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Knight')
      expect(knight).toBeTruthy()
      expect(game.view(game.onBattlefield(1, 'dion')).keywords).toContain('Flying')
      expect(game.view(knight).keywords).toContain('Flying')
      game.state.activeSeatId = 2
      expect(game.view(knight).keywords).not.toContain('Flying')
      game.state.activeSeatId = 1

      nextTurn(game)
      game.ok(game.activate('dion', { index: 0 }))
      game.drain()
      expect(game.onBattlefield(1, 'dion').isTransformed).toBe(true)
      expect(knight.plusOneCounters).toBe(1)
      expect(game.view(knight).keywords).toContain('Flying')

      game.put(2, 'Sol Ring', 'opp-ring')
      chapter(game, 'dion', 3)
      game.drain(['opp-ring'])
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('opp-ring')
      expect(game.onBattlefield(1, 'dion').isTransformed).toBe(false)
    })

    it("Clive, Ifrit's Dominant // Ifrit, Warden of Inferno: ETB may discard hand & draw devotion to red; flip -> Ch I fight, Ch II +4R (stays), Ch III +4R & returns front", () => {
      const game = siegeTable(cards)
      game.put(1, 'Hill Giant', 'hg') // +1 red devotion
      game.put(1, 'Island', 'h1', 'handCards')
      game.ok(game.cast(1, "Clive, Ifrit's Dominant // Ifrit, Warden of Inferno", 'clive')) // +2 red devotion = 3 total
      game.drain(['yes'])
      expect(game.seats[0].graveyardCards.map((c: any) => c.id)).toContain('h1')
      expect(game.seats[0].handCards).toHaveLength(3)

      game.put(2, 'Grizzly Bears', 'opp-bear')
      nextTurn(game)
      game.ok(game.activate('clive', { index: 0 }))
      game.drain(['opp-bear'])
      expect(game.onBattlefield(1, 'clive').isTransformed).toBe(true)
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('opp-bear')

      const redBefore = game.seats[0].manaCounters.red
      chapter(game, 'clive', 2)
      game.drain()
      expect(game.seats[0].manaCounters.red).toBe(redBefore + 4)
      expect(game.onBattlefield(1, 'clive').isTransformed).toBe(true) // only 2 lore counters, stays Saga!

      chapter(game, 'clive', 3)
      game.drain(['no'])
      expect(game.seats[0].manaCounters.red).toBe(redBefore + 8)
      expect(game.onBattlefield(1, 'clive'), JSON.stringify({ bf: game.seats[0].battlefieldCards.map((c: any) => [c.id, c.isTransformed, c.loreCounters]), gy: game.seats[0].graveyardCards.map((c: any) => c.id), ex: game.seats[0].exileCards.map((c: any) => c.id) })).toBeTruthy()
      expect(game.onBattlefield(1, 'clive').isTransformed).toBe(false) // 3 lore counters -> returned front face up!
    })

    it("Jill, Shiva's Dominant // Shiva, Warden of Ice: ETB bounces other nonland; flip -> Ch I/II unblockable, Ch III taps opp lands & returns front", () => {
      const game = siegeTable(cards)
      game.put(2, 'Sol Ring', 'opp-ring')
      game.ok(game.cast(1, "Jill, Shiva's Dominant // Shiva, Warden of Ice", 'jill'))
      game.resolve()
      const offered = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(offered).not.toContain('"jill"')
      game.drain(['opp-ring'])
      expect(game.seats[1].handCards.map((c: any) => c.id)).toContain('opp-ring')

      const mine = game.put(1, 'Grizzly Bears', 'mine')
      nextTurn(game)
      game.ok(game.activate('jill', { index: 0 }))
      game.drain(['mine'])
      expect(game.onBattlefield(1, 'jill').isTransformed).toBe(true)
      expect(game.view(mine).keywords).toContain("Can't be blocked")

      const oppLand1 = game.put(2, 'Forest', 'ol1')
      const oppLand2 = game.put(2, 'Island', 'ol2')
      chapter(game, 'jill', 3)
      game.drain()
      expect(oppLand1.rotation).toBe(90)
      expect(oppLand2.rotation).toBe(90)
      expect(game.onBattlefield(1, 'jill').isTransformed).toBe(false)
    })
  })
})

describe("f3d-dfc-planeswalkers", () => {
  let cards: Map<string, any>
  const NAMES = [
    'Grist, Voracious Larva // Grist, the Plague Swarm',
    'Liliana, Heretical Healer // Liliana, Defiant Necromancer',
    'Ajani, Nacatl Pariah // Ajani, Nacatl Avenger',
    'Nissa, Vastwood Seer // Nissa, Sage Animist',
    'The Legend of Yangchen // Avatar Yangchen',
    'Forest', 'Mountain', 'Island', 'Plains', 'Swamp',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Shock', 'Sol Ring', 'Pacifism', 'Savannah Lions', 'Isamaru, Hound of Konda', 'Doom Blade',
  ]
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const chapter = (game: any, id: string, number: number) => {
    const card = game.onBattlefield(1, id)
    card.loreCounters = number
    game.trigger([{ type: 'saga-chapter', cardId: id, seatId: 1, chapterNumber: number }])
  }

  const nextTurn = (game: any) => {
    game.state.turnNumber += 1
    game.state.cardsEnteredOrChangedControlThisTurn = []
    game.state.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId = {}
    game.state.spellCastCountsBySeatThisTurn = {}
    game.state.spellsCastThisTurn = []
    delete game.state.loyaltyActivatedCardIdsThisTurn
  }

  describe('F3D: DFC Planeswalkers and The Legend of Yangchen', () => {
    it('Grist, Voracious Larva // Grist, the Plague Swarm: GY creature entry flips with loyalty 3; +1/+deathtouch, -2, -6, low-loyalty & once-per-turn refusals', () => {
      const game = siegeTable(cards)
      game.put(1, 'Grist, Voracious Larva // Grist, the Plague Swarm', 'grist')
      // Creature entering from graveyard triggers Grist -> pay {G} -> returns transformed as PW with starting loyalty 3!
      game.put(1, 'Grizzly Bears', 'gy-bear')
      game.trigger([{ type: 'permanent-entered', cardId: 'gy-bear', seatId: 1, ownerSeatId: 1, typeLine: 'Creature — Bear', enteredFromZone: 'graveyard', enteredFromSeatId: 1 }])
      game.drain(['pay'])
      const pw = game.onBattlefield(1, 'grist')
      expect(pw.isTransformed).toBe(true)
      expect(pw.numberCounter).toBe(3)

      // Low-loyalty refusal: -6 refused at loyalty 3
      expect(game.activate('grist', { index: 2 }).ok).toBe(false)

      // +1: creates 1/1 Insect, mills 2 (including a black card Doom Blade -> gets deathtouch counter!)
      game.seats[0].mainDeck = [
        { ...structuredClone(cards.get('Forest')), id: 'm1', ownerSeatId: 1, rotation: 0 },
        { ...structuredClone(cards.get('Doom Blade')), id: 'm2', ownerSeatId: 1, rotation: 0 },
      ]
      game.ok(game.activate('grist', { index: 0 }))
      game.drain()
      expect(pw.numberCounter).toBe(4)
      const insect = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Insect')
      expect(insect).toBeTruthy()
      expect(insect.deathtouchCounters).toBe(1)

      // Once-per-turn refusal: activating a second loyalty ability on the same turn fails!
      game.put(2, 'Sol Ring', 'opp-ring')
      expect(game.activate('grist', { index: 1, targetCardId: 'opp-ring' }).ok).toBe(false)

      // Next turn: -2 destroys artifact or enchantment
      nextTurn(game)
      game.ok(game.activate('grist', { index: 1, targetCardId: 'opp-ring' }))
      game.drain()
      expect(pw.numberCounter).toBe(2)
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('opp-ring')

      // Next turn: bump loyalty to 6 and activate -6 -> creates 1/1 B/G Insect copies of creature cards in your graveyard
      nextTurn(game)
      pw.numberCounter = 6
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      game.put(1, 'Craw Wurm', 'gy-wurm', 'graveyardCards')
      game.ok(game.activate('grist', { index: 2 }))
      game.drain()
      const copies = game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.id !== insect.id)
      expect(copies).toHaveLength(2)
      expect(game.view(copies[0])).toMatchObject({ power: 1, toughness: 1 })
      expect(game.view(copies[0]).typeLine).toMatch(/Insect/)
    })

    it('Liliana, Heretical Healer // Liliana, Defiant Necromancer: another nontoken dying flips + Zombie; +2, -X (nonlegendary only), -8 emblem, refusals', () => {
      const game = siegeTable(cards)
      game.put(1, 'Liliana, Heretical Healer // Liliana, Defiant Necromancer', 'lili')
      game.put(1, 'Grizzly Bears', 'bear')
      kill(game, 'bear')
      game.drain()
      const pw = game.onBattlefield(1, 'lili')
      expect(pw.isTransformed).toBe(true)
      expect(pw.numberCounter).toBe(3)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.isToken && c.name === 'Zombie')).toBe(true)

      // Low-loyalty refusal (-8 refused at loyalty 3)
      expect(game.activate('lili', { index: 2 }).ok).toBe(false)

      // +2: each player discards a card
      game.put(1, 'Island', 'h1', 'handCards')
      game.put(2, 'Mountain', 'h2', 'handCards')
      game.ok(game.activate('lili', { index: 0 }))
      game.drain(['h1', 'h2'])
      expect(pw.numberCounter).toBe(5)
      expect(game.seats[0].graveyardCards.map((c: any) => c.id)).toContain('h1')
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('h2')

      // Once-per-turn refusal
      expect(activateLandAbility(game.seats, game.state, 1, 'lili', 1, 'bear', 2).ok).toBe(false)

      // Next turn: -X returns nonlegendary creature MV X (bear MV 2), rejects Legendary (Isamaru MV 1)
      nextTurn(game)
      game.put(1, 'Isamaru, Hound of Konda', 'gy-legend', 'graveyardCards')
      expect(activateLandAbility(game.seats, game.state, 1, 'lili', 1, 'gy-legend', 1).ok).toBe(false)
      game.ok(activateLandAbility(game.seats, game.state, 1, 'lili', 1, 'bear', 2))
      game.drain()
      expect(pw.numberCounter).toBe(3)
      expect(game.onBattlefield(1, 'bear')).toBeTruthy()

      // Next turn: -8 emblem returns dying creature at next end step under your control
      nextTurn(game)
      pw.numberCounter = 8
      game.ok(game.activate('lili', { index: 2 }))
      game.drain()
      game.put(2, 'Hill Giant', 'opp-giant')
      kill(game, 'opp-giant')
      game.drain()
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.onBattlefield(1, 'opp-giant')).toBeTruthy()
    })

    it('Ajani, Nacatl Pariah // Ajani, Nacatl Avenger: ETB Cat, Cat dying flips; +2, 0 (+red reflexive damage), -4 sac rest, refusals', () => {
      const game = siegeTable(cards)
      game.ok(game.cast(1, 'Ajani, Nacatl Pariah // Ajani, Nacatl Avenger', 'ajani'))
      game.drain()
      const cat = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Cat Warrior')
      expect(cat).toBeTruthy()
      kill(game, cat.id)
      game.drain(['yes'])
      const pw = game.onBattlefield(1, 'ajani')
      expect(pw.isTransformed).toBe(true)
      expect(pw.numberCounter).toBe(3)

      // Low-loyalty refusal: -4 refused at loyalty 3
      expect(game.activate('ajani', { index: 2 }).ok).toBe(false)

      // 0: creates Cat Warrior; with another red permanent (Hill Giant), deals damage = creatures you control (2)
      game.put(1, 'Hill Giant', 'red-giant')
      game.ok(game.activate('ajani', { index: 1 }))
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(18) // 2 creatures (Cat Warrior + Hill Giant)

      // Once-per-turn refusal
      expect(game.activate('ajani', { index: 0 }).ok).toBe(false)

      // Next turn: +2 puts +1/+1 counter on each Cat you control
      nextTurn(game)
      game.ok(game.activate('ajani', { index: 0 }))
      game.drain()
      expect(pw.numberCounter).toBe(5)
      const newCat = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Cat Warrior')
      expect(newCat.plusOneCounters).toBe(1)

      // Next turn: -4 opponent keeps 1 creature + 1 artifact, sacrifices extras (lands untouched)
      nextTurn(game)
      game.put(2, 'Grizzly Bears', 'oc1')
      game.put(2, 'Hill Giant', 'oc2')
      game.put(2, 'Sol Ring', 'oa1')
      game.put(2, 'Forest', 'ol1')
      game.ok(game.activate('ajani', { index: 2 }))
      game.drain(['oc1'])
      expect(game.onBattlefield(2, 'oa1')).toBeTruthy()
      expect(game.onBattlefield(2, 'oc1')).toBeTruthy()
      expect(game.onBattlefield(2, 'ol1')).toBeTruthy()
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('oc2')
    })

    it('Nissa, Vastwood Seer // Nissa, Sage Animist: ETB Forest search; 7th land flips; +1 land/hand, -2 Ashaya, -7 animate lands, refusals', () => {
      const game = siegeTable(cards)
      game.seats[0].mainDeck = [
        { ...structuredClone(cards.get('Grizzly Bears')), id: 'top-bear', ownerSeatId: 1, rotation: 0 },
        { ...structuredClone(cards.get('Forest')), id: 'lib-f', ownerSeatId: 1, rotation: 0 },
      ]
      game.ok(game.cast(1, 'Nissa, Vastwood Seer // Nissa, Sage Animist', 'nissa'))
      game.drain(['yes', 'lib-f'])
      expect(game.seats[0].handCards.map((c: any) => c.id)).toContain('lib-f')

      // Put 6 lands on battlefield, then play 7th land -> triggers Nissa flip!
      for (let i = 1; i <= 6; i += 1) game.put(1, 'Forest', `f${i}`)
      const played: any = playBasicLand(game.seats, game.state, 1, 'lib-f')
      game.ok(played)
      game.trigger([...(played.events ?? []), { type: 'permanent-entered', cardId: 'lib-f', seatId: 1, typeLine: 'Basic Land — Forest' }])
      game.drain()
      const pw = game.onBattlefield(1, 'nissa')
      expect(pw.isTransformed).toBe(true)
      expect(pw.numberCounter).toBe(3)

      // Low-loyalty refusal: -7 refused at loyalty 3
      expect(game.activate('nissa', { index: 2, targetCardIds: ['f1'] }).ok).toBe(false)

      // +1: top card is Grizzly Bears (nonland) -> puts into hand
      game.ok(game.activate('nissa', { index: 0 }))
      game.drain()
      expect(pw.numberCounter).toBe(4)
      expect(game.seats[0].handCards.map((c: any) => c.id)).toContain('top-bear')

      // Once-per-turn refusal
      expect(game.activate('nissa', { index: 1 }).ok).toBe(false)

      // Next turn: -2 creates Ashaya, 4/4 legendary green Elemental
      nextTurn(game)
      game.ok(game.activate('nissa', { index: 1 }))
      game.drain()
      expect(pw.numberCounter).toBe(2)
      const ashaya = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Ashaya, the Awoken World')
      expect(ashaya).toBeTruthy()
      expect(game.view(ashaya)).toMatchObject({ power: 4, toughness: 4 })

      // Next turn: -7 untaps lands and makes them 6/6 Elemental creatures permanently
      nextTurn(game)
      pw.numberCounter = 7
      game.onBattlefield(1, 'f1').rotation = 90
      game.ok(game.activate('nissa', { index: 2, targetCardIds: ['f1', 'f2'] }))
      game.drain()
      expect(game.onBattlefield(1, 'f1').rotation).toBe(0)
      expect(game.view(game.onBattlefield(1, 'f1'))).toMatchObject({ power: 6, toughness: 6 })
      expect(game.view(game.onBattlefield(1, 'f1')).typeLine).toMatch(/Land/)
      expect(game.view(game.onBattlefield(1, 'f1')).typeLine).toMatch(/Creature/)
    })

    it('The Legend of Yangchen // Avatar Yangchen: I exiles MV>=3 opp permanents; II mutual draw 3; III transforms; back airbends on 2nd spell', () => {
      const game = siegeTable(cards)
      game.put(2, 'Hill Giant', 'opp-giant') // MV 4
      game.put(2, 'Grizzly Bears', 'opp-bear') // MV 2
      game.put(2, 'Craw Wurm', 'opp-wurm') // MV 6
      game.ok(game.cast(1, 'The Legend of Yangchen // Avatar Yangchen', 'yangchen'))
      game.drain(['opp-giant', 'opp-wurm'])
      expect(game.seats[1].exileCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['opp-giant', 'opp-wurm']))
      expect(game.onBattlefield(2, 'opp-bear')).toBeTruthy()

      // Ch II: mutual draw 3
      const h1 = game.seats[0].handCards.length
      const h2 = game.seats[1].handCards.length
      chapter(game, 'yangchen', 2)
      game.drain(['2', 'yes'])
      expect(game.seats[0].handCards.length).toBe(h1 + 3)
      expect(game.seats[1].handCards.length).toBe(h2 + 3)

      // Ch III: transforms into Avatar Yangchen (4/5 Flying)
      chapter(game, 'yangchen', 3)
      game.drain()
      performStateBasedActions(game.seats, game.state)
      const avatar = game.onBattlefield(1, 'yangchen')
      expect(avatar.isTransformed).toBe(true)
      expect(game.view(avatar)).toMatchObject({ power: 4, toughness: 5 })
      expect(game.view(avatar).keywords).toContain('Flying')

      // Casting 1st spell does not trigger; casting 2nd spell triggers Airbend on opp-bear!
      nextTurn(game)
      game.ok(game.cast(1, 'Shock', 's1', { targetSeatId: 2 }))
      game.drain()
      expect(game.onBattlefield(2, 'opp-bear')).toBeTruthy()
      game.ok(game.cast(1, 'Shock', 's2', { targetSeatId: 2 }))
      game.drain(['opp-bear'])
      const airbent = game.seats[1].exileCards.find((c: any) => c.id === 'opp-bear')
      expect(airbent).toBeTruthy()
      expect(airbent.airbendCastPermission).toBeTruthy()
    })
  })
})

describe("f3e-additive-piece-cards", () => {
  let cards: Map<string, any>
  const NAMES = [
    'Invasion of Kaladesh // Aetherwing, Golden-Scale Flagship',
    'Invasion of Amonkhet // Lazotep Convert',
    'Invasion of Ravnica // Guildpact Paragon',
    'Nicol Bolas, the Ravager // Nicol Bolas, the Arisen',
    'Hidetsugu Consumes All // Vessel of the All-Consuming',
    'The Fall of Lord Konda // Fragment of Konda',
    'Chandra, Fire of Kaladesh // Chandra, Roaring Flame',
    'Forest', 'Mountain', 'Island', 'Plains', 'Swamp',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Shock', 'Lightning Bolt', 'Sol Ring', 'Savannah Lions', 'Lightning Helix', 'Boros Charm', 'Serra Angel',
  ]
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const defeatAndCastBack = (game: any, id: string, answers: string[] = []) => {
    game.defeat(id)
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    game.ok(game.castOffered(id))
    game.drain(answers)
  }

  const chapter = (game: any, id: string, number: number) => {
    const card = game.onBattlefield(1, id)
    card.loreCounters = number
    game.trigger([{ type: 'saga-chapter', cardId: id, seatId: 1, chapterNumber: number }])
  }

  const nextTurn = (game: any) => {
    game.state.turnNumber += 1
    game.state.cardsEnteredOrChangedControlThisTurn = []
    game.state.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId = {}
    game.state.spellCastCountsBySeatThisTurn = {}
    game.state.spellsCastThisTurn = []
    delete game.state.loyaltyActivatedCardIdsThisTurn
  }

  describe('F3E: 7 cards unlocked by F3 additive engine pieces', () => {
    it('Invasion of Kaladesh // Aetherwing, Golden-Scale Flagship (back-face-crew): ETB Thopter; back has power = artifacts & Crew 1', () => {
      const game = siegeTable(cards)
      game.castSiege('Invasion of Kaladesh // Aetherwing, Golden-Scale Flagship', 'kaladesh')
      const thopter = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Thopter')
      expect(thopter).toBeTruthy()
      expect(game.view(thopter)).toMatchObject({ power: 1, toughness: 1 })
      expect(game.view(thopter).keywords).toContain('Flying')

      defeatAndCastBack(game, 'kaladesh')
      const ship = game.onBattlefield(1, 'kaladesh')
      expect(ship.isTransformed).toBe(true)
      game.put(1, 'Sol Ring', 'ring')
      // Artifacts: Thopter + Sol Ring + Aetherwing = 3!
      expect(game.view(ship)).toMatchObject({ power: 3, toughness: 4 })
      expect(game.view(ship).keywords).toContain('Flying')

      // Crew 1 with Thopter (power 1) turns Aetherwing into an artifact creature!
      const crewed: any = activateKeywordAbility(game.seats, game.state, 1, 'kaladesh', 'crew', undefined, [], [thopter.id])
      game.ok(crewed)
      game.drain()
      expect(game.view(ship).typeLine).toMatch(/Creature/)
    })

    it('Invasion of Amonkhet // Lazotep Convert (copy-exception-add-colors): mills 3, opp discards, you draw; back enters as 4/4 black Zombie copy keeping original colors', () => {
      const game = siegeTable(cards)
      game.put(2, 'Mountain', 'oh1', 'handCards')
      const h1 = game.seats[0].handCards.length
      game.castSiege('Invasion of Amonkhet // Lazotep Convert', 'amonkhet', ['oh1'])
      expect(game.seats[0].graveyardCards).toHaveLength(3)
      expect(game.seats[1].graveyardCards).toHaveLength(4) // 3 milled + 1 discarded
      expect(game.seats[0].handCards.length).toBe(h1 + 1)

      // Put Serra Angel (White, Flying, Vigilance) in opponent's graveyard -> Lazotep Convert enters as 4/4 black+white Angel Zombie with Flying & Vigilance!
      game.put(2, 'Serra Angel', 'gy-angel', 'graveyardCards')
      defeatAndCastBack(game, 'amonkhet', ['gy-angel'])
      const copy = game.onBattlefield(1, 'amonkhet')
      expect(game.view(copy)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(copy).colors).toEqual(expect.arrayContaining(['W', 'B']))
      expect(game.view(copy).typeLine).toMatch(/Zombie/)
      expect(game.view(copy).keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
    })

    it('Invasion of Ravnica // Guildpact Paragon (filter-color-count): exiles non-2-color nonland; back triggers on exactly-2-color spell', () => {
      const game = siegeTable(cards)
      game.put(2, 'Grizzly Bears', 'mono-g') // 1 color -> legal!
      const twoColor = game.put(2, 'Grizzly Bears', 'two-color')
      twoColor.colors = ['R', 'W'] // 2 colors -> NOT legal!
      game.ok(game.cast(1, 'Invasion of Ravnica // Guildpact Paragon', 'ravnica'))
      game.resolve()
      const offered = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(offered).toContain('"mono-g"')
      expect(offered).not.toContain('"two-color"')
      game.drain(['mono-g'])
      expect(game.seats[1].exileCards.map((c: any) => c.id)).toContain('mono-g')

      defeatAndCastBack(game, 'ravnica')
      game.seats[0].mainDeck = [
        { ...structuredClone(cards.get('Island')), id: 'd1', ownerSeatId: 1, rotation: 0 },
        { ...structuredClone(cards.get('Shock')), id: 'd2', ownerSeatId: 1, rotation: 0 },
        { ...structuredClone(cards.get('Boros Charm')), id: 'd3', ownerSeatId: 1, rotation: 0 },
      ]
      // Casting monocolored Shock does NOT trigger Guildpact Paragon
      game.ok(game.cast(1, 'Shock', 's1', { targetSeatId: 2 }))
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(0)

      // Casting 2-color Lightning Helix DOES trigger Guildpact Paragon and finds Boros Charm (2 colors), not Shock (1 color)
      game.ok(game.cast(1, 'Lightning Helix', 'lh1', { targetSeatId: 2 }))
      game.resolve() // resolves Guildpact Paragon trigger -> choose 2-color card
      const digOffered = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(digOffered).toContain('"d3"')
      expect(digOffered).not.toContain('"d2"')
      game.drain(['d3'])
      expect(game.seats[0].handCards.map((c: any) => c.id)).toContain('d3')
    })

    it('Nicol Bolas, the Ravager // Nicol Bolas, the Arisen (exile-library-leave-bottom): ETB opp discards; flip with loyalty 7; +2, -3, -4, -12, refusals', () => {
      const game = siegeTable(cards)
      game.put(2, 'Hill Giant', 'oh1', 'handCards')
      game.ok(game.cast(1, 'Nicol Bolas, the Ravager // Nicol Bolas, the Arisen', 'bolas'))
      game.drain(['oh1'])
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('oh1')

      // Flip into Nicol Bolas, the Arisen with starting loyalty 7!
      game.ok(game.activate('bolas', { index: 0 }))
      game.drain()
      const pw = game.onBattlefield(1, 'bolas')
      expect(pw.isTransformed).toBe(true)
      expect(pw.numberCounter).toBe(7)

      // Low-loyalty refusal: -12 refused at loyalty 7
      expect(activateLandAbility(game.seats, game.state, 1, 'bolas', 3, undefined, undefined, 2).ok).toBe(false)

      // +2: draw two cards
      const hBefore = game.seats[0].handCards.length
      game.ok(game.activate('bolas', { index: 0 }))
      game.drain()
      expect(pw.numberCounter).toBe(9)
      expect(game.seats[0].handCards.length).toBe(hBefore + 2)

      // Once-per-turn refusal
      expect(game.activate('bolas', { index: 2, targetCardId: 'oh1' }).ok).toBe(false)

      // Next turn: -3 deals 10 damage to creature
      nextTurn(game)
      game.put(2, 'Craw Wurm', 'wurm')
      game.ok(game.activate('bolas', { index: 1, targetCardId: 'wurm' }))
      game.drain()
      expect(pw.numberCounter).toBe(6)
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('wurm')

      // Next turn: -4 reanimates creature from opponent's graveyard under your control
      nextTurn(game)
      game.ok(game.activate('bolas', { index: 2, targetCardId: 'wurm' }))
      game.drain()
      expect(pw.numberCounter).toBe(2)
      expect(game.onBattlefield(1, 'wurm')).toBeTruthy()

      // Next turn: bump loyalty to 12 and activate -12 -> exiles all but the bottom card of opponent's library!
      nextTurn(game)
      pw.numberCounter = 12
      game.seats[1].mainDeck = [
        { ...structuredClone(cards.get('Swamp')), id: 'bottom-card', ownerSeatId: 2, rotation: 0 },
        { ...structuredClone(cards.get('Island')), id: 'mid-card', ownerSeatId: 2, rotation: 0 },
        { ...structuredClone(cards.get('Mountain')), id: 'top-card', ownerSeatId: 2, rotation: 0 },
      ]
      game.ok(activateLandAbility(game.seats, game.state, 1, 'bolas', 3, undefined, undefined, 2))
      game.drain()
      expect(game.seats[1].mainDeck.map((c: any) => c.id)).toEqual(['bottom-card'])
      expect(game.seats[1].exileCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['mid-card', 'top-card']))
    })

    it('Hidetsugu Consumes All // Vessel of the All-Consuming (source-damage-watcher): I wipes MV<=1 nonlands; II exiles GYs; III transforms; back grows & loses game at 10+ damage', () => {
      const game = siegeTable(cards)
      game.put(2, 'Sol Ring', 'mv1-ring')
      game.put(2, 'Savannah Lions', 'mv1-lion')
      game.put(2, 'Grizzly Bears', 'mv2-bear')
      game.put(2, 'Forest', 'mv0-land')
      game.ok(game.cast(1, 'Hidetsugu Consumes All // Vessel of the All-Consuming', 'hidetsugu'))
      game.drain()
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['mv1-ring', 'mv1-lion']))
      expect(game.onBattlefield(2, 'mv2-bear')).toBeTruthy()
      expect(game.onBattlefield(2, 'mv0-land')).toBeTruthy()

      // Ch II: exile all graveyards
      chapter(game, 'hidetsugu', 2)
      game.drain()
      expect(game.seats[1].graveyardCards).toHaveLength(0)
      expect(game.seats[1].exileCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['mv1-ring', 'mv1-lion']))

      // Ch III: transform into Vessel of the All-Consuming (3/3 Trample)
      chapter(game, 'hidetsugu', 3)
      game.drain()
      performStateBasedActions(game.seats, game.state)
      const vessel = game.onBattlefield(1, 'hidetsugu')
      expect(vessel.isTransformed).toBe(true)
      expect(game.view(vessel).keywords).toContain('Trample')

      // Deal 3 combat damage (< 10): gets +1/+1 counter, opponent does NOT lose
      nextTurn(game)
      attack(game, 'hidetsugu')
      dealCombatDamage(game)
      game.drain()
      expect(vessel.plusOneCounters).toBe(1)
      expect(game.seats[1].pendingLossReason).toBeUndefined()

      // Now give Vessel +6/+6 counters (power 10) on a fresh turn -> deals 10 combat damage -> opponent loses the game!
      nextTurn(game)
      vessel.rotation = 0
      vessel.plusOneCounters = 7 // 3 + 7 = 10 power
      attack(game, 'hidetsugu')
      dealCombatDamage(game)
      game.drain()
      expect(game.seats[1].isEliminated).toBe(true)
      expect(game.state.gameOver).toBe(true)
    })

    it('The Fall of Lord Konda // Fragment of Konda (restore-owner-control-all): I exiles opp MV>=4; II restores ALL owned permanents (including tokens & noncreatures); III transforms; back dies draws', () => {
      const game = siegeTable(cards)
      game.put(2, 'Hill Giant', 'opp-mv4')
      game.put(2, 'Grizzly Bears', 'opp-mv2')
      game.ok(game.cast(1, 'The Fall of Lord Konda // Fragment of Konda', 'konda'))
      game.resolve()
      const offered = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(offered).toContain('"opp-mv4"')
      expect(offered).not.toContain('"opp-mv2"')
      game.drain(['opp-mv4'])
      expect(game.seats[1].exileCards.map((c: any) => c.id)).toContain('opp-mv4')

      // Ch II: stolen artifact & token owned by seat 1 currently controlled by seat 2 BOTH return to seat 1!
      const stolenRing = game.put(2, 'Sol Ring', 'stolen-ring')
      stolenRing.ownerSeatId = 1
      const stolenToken = game.put(2, 'Grizzly Bears', 'stolen-token')
      stolenToken.ownerSeatId = 1
      stolenToken.isToken = true
      chapter(game, 'konda', 2)
      game.drain()
      expect(game.onBattlefield(1, 'stolen-ring')).toBeTruthy()
      expect(game.onBattlefield(1, 'stolen-token')).toBeTruthy()

      // Ch III: transform into Fragment of Konda (1/3 Defender, dies -> draw)
      chapter(game, 'konda', 3)
      game.drain()
      performStateBasedActions(game.seats, game.state)
      const frag = game.onBattlefield(1, 'konda')
      expect(frag.isTransformed).toBe(true)
      expect(game.view(frag).keywords).toContain('Defender')
      const hBefore = game.seats[0].handCards.length
      kill(game, 'konda')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hBefore + 1)
    })

    it('Chandra, Fire of Kaladesh // Chandra, Roaring Flame (source-damage-watcher): pings + red-spell untap -> flips at 3 damage; +1, -2, -7 emblem, refusals', () => {
      const game = siegeTable(cards)
      game.put(1, 'Chandra, Fire of Kaladesh // Chandra, Roaring Flame', 'chandra')

      // Ping 1 -> stays front face (only 1 damage dealt)
      game.ok(activateLandAbility(game.seats, game.state, 1, 'chandra', 0, undefined, undefined, 2))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.onBattlefield(1, 'chandra').isTransformed).not.toBe(true)
      expect(game.onBattlefield(1, 'chandra').rotation).toBe(90)

      // Cast red spell (Shock) -> untaps Chandra!
      game.ok(game.cast(1, 'Shock', 's1', { targetSeatId: 2 }))
      game.drain()
      expect(game.onBattlefield(1, 'chandra').rotation).toBe(0)

      // Ping 2 -> still only 2 damage dealt by Chandra -> stays front face
      game.ok(activateLandAbility(game.seats, game.state, 1, 'chandra', 0, undefined, undefined, 2))
      game.drain()
      expect(game.onBattlefield(1, 'chandra').isTransformed).not.toBe(true)

      // Cast another red spell -> untaps Chandra -> Ping 3 -> 3 damage dealt this turn -> FLIPS into Chandra, Roaring Flame with loyalty 4!
      game.ok(game.cast(1, 'Shock', 's2', { targetSeatId: 2 }))
      game.drain()
      game.ok(activateLandAbility(game.seats, game.state, 1, 'chandra', 0, undefined, undefined, 2))
      game.drain()
      const pw = game.onBattlefield(1, 'chandra')
      expect(pw.isTransformed).toBe(true)
      expect(pw.numberCounter).toBe(4)

      // Low-loyalty refusal: -7 refused at loyalty 4
      expect(game.activate('chandra', { index: 2 }).ok).toBe(false)

      // +1 deals 2 damage to opponent
      const oppLife = game.seats[1].lifeTotal
      game.ok(activateLandAbility(game.seats, game.state, 1, 'chandra', 0, undefined, undefined, 2))
      game.drain()
      expect(pw.numberCounter).toBe(5)
      expect(game.seats[1].lifeTotal).toBe(oppLife - 2)

      // Once-per-turn refusal
      game.put(2, 'Grizzly Bears', 'opp-bear')
      expect(game.activate('chandra', { index: 1, targetCardId: 'opp-bear' }).ok).toBe(false)

      // Next turn: -2 deals 2 damage to target creature
      nextTurn(game)
      game.ok(game.activate('chandra', { index: 1, targetCardId: 'opp-bear' }))
      game.drain()
      expect(pw.numberCounter).toBe(3)
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toContain('opp-bear')

      // Next turn: bump loyalty to 7 and activate -7 -> deals 6 to opponent AND gives upkeep 3-damage colorless emblem!
      nextTurn(game)
      pw.numberCounter = 7
      const lifeBeforeUlt = game.seats[1].lifeTotal
      game.ok(game.activate('chandra', { index: 2 }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(lifeBeforeUlt - 6)
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(lifeBeforeUlt - 9)
    })
  })
})
