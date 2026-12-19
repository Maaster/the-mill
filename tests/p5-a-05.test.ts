// Consolidated test suite (27 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import { ready } from './support/combat-table'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { cycleCard } from '../server/rules-stack.mjs'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinition, refreshBattlefieldRuleEffects, getPlayerStatics } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { tapBasicLandForMana, playBasicLand } from '../server/rules-mana.mjs'
import { replacedCounterAmount } from '../server/rules-state/counter-replacements.mjs'
import { activateKeywordAbility } from '../server/rules-casting.mjs'

describe("a1o-adventure-counts", () => {
  // A1O (round 33): Candlekeep Inspiration and Sailors' Bane (`hasAdventure`, cards you own in exile and in your graveyard).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Candlekeep Inspiration', "Sailors' Bane", 'Lightning Bolt', 'Divination', 'Bonecrusher Giant // Stomp', 'Grizzly Bears', 'Hill Giant']) })
  const table = () => familyTable(cards)
  const pool = (game: any, mana: Record<string, number>) => { for (const seat of game.seats) Object.assign(seat.manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana) }
  function stock(game: any) {
    game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(1, 'Divination', 'div', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears-gy', 'graveyardCards')
    game.put(1, 'Bonecrusher Giant // Stomp', 'giant-exile', 'exileCards')
    game.put(2, 'Lightning Bolt', 'their-bolt', 'graveyardCards')
  }

  describe('A1O Candlekeep Inspiration', () => {
    it('sets your creatures to X/X for each instant, sorcery and Adventure card you own in exile and graveyard', () => {
      const game = table()
      stock(game)
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Candlekeep Inspiration', {})
      expect(game.view(game.find('mine')).power).toBe(3)
      expect(game.view(game.find('mine')).toughness).toBe(3)
      expect(game.view(game.find('theirs')).power).toBe(2)
    })
    it('counts nothing for the opponent\'s cards or creature cards', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears-gy', 'graveyardCards'); game.put(2, 'Lightning Bolt', 'their-bolt', 'graveyardCards')
      game.put(1, 'Hill Giant', 'mine')
      game.run('Candlekeep Inspiration', {})
      // X is 0: a 0/0 creature dies as a state-based action
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
    })
  })

  describe("A1O Sailors' Bane", () => {
    it('costs {1} less for each of those cards', () => {
      const game = table()
      stock(game)
      pool(game, { blue: 2, colorless: 3 })
      const refused = game.castRaw(1, "Sailors' Bane", 'bane-1', {}); expect(refused.ok).toBe(false)
      pool(game, { blue: 2, colorless: 4 })
      const cast = game.castRaw(1, "Sailors' Bane", 'bane-2', {}); expect(cast.ok, cast.error).toBe(true)
    })
    it('costs the full {7}{U}{U} with none of them', () => {
      const game = table()
      pool(game, { blue: 2, colorless: 6 })
      expect(game.castRaw(1, "Sailors' Bane", 'bane', {}).ok).toBe(false)
    })
  })
})

describe("a1p-graveyard-returns", () => {
  // A1P (round 33): Mistmoon Griffin and Ever After.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Mistmoon Griffin', 'Ever After', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']) })
  const table = () => familyTable(cards)

  describe('A1P Mistmoon Griffin', () => {
    it('exiles itself when it dies and returns the top creature card of your graveyard', () => {
      const game = table()
      game.put(1, 'Mistmoon Griffin', 'griffin'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.kill('griffin'); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('griffin')
      expect(game.zone(1, 'graveyardCards')).not.toContain('griffin')
      expect(game.find('giant')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
    it('returns nothing when there is no other creature card in your graveyard', () => {
      const game = table()
      game.put(1, 'Mistmoon Griffin', 'griffin')
      game.kill('griffin'); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('griffin')
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id !== 'griffin' && !card.isToken)).toBe(false)
    })
  })

  describe('A1P Ever After', () => {
    it('returns up to two creature cards from your graveyard as black Zombies and goes to the bottom of the library', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game.put(2, 'Serra Angel', 'theirs', 'graveyardCards')
      const cast = game.cast('Ever After', { targetCardIds: ['bears', 'giant'] }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.find('bears')).toBeTruthy(); expect(game.find('giant')).toBeTruthy()
      expect(game.view(game.find('bears')).typeLine).toMatch(/Zombie/)
      expect(game.view(game.find('giant')).colors ?? game.find('giant').colors).toContain('B')
      expect(game.zone(1, 'graveyardCards')).toContain('angel')
      expect(game.seats[0].mainDeck[0].name).toBe('Ever After')
    })
    it('cannot target a creature card in an opponent\'s graveyard', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'theirs', 'graveyardCards')
      expect(game.cast('Ever After', { targetCardIds: ['theirs'] }).ok).toBe(false)
    })
  })
})

describe("a1q-scried-or-surveilled", () => {
  // A1Q (round 33): Surveillance Phantasm and Proctor of Potential (`scriedOrSurveilledThisTurn`).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Surveillance Phantasm', 'Proctor of Potential', 'Grizzly Bears', 'Island']) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  // Finishes the surveil the game is waiting for (the card stays on top) and sends the events the library action returns.
  function finishSurveil(game: any) {
    const seat = game.seats[0]
    expect(seat.pendingInspection).toBe('surveil')
    const result: any = resolveInspection(seat, ['top'], [0])
    expect(result.ok, result.error).toBe(true)
    delete game.state.pendingInspectionSeatId
    game.trigger(result.ruleEvents ?? [])
  }

  describe('A1Q Surveillance Phantasm', () => {
    it('cannot attack before you have scried or surveilled this turn', () => {
      const game = table()
      game.put(1, 'Surveillance Phantasm', 'ghost'); ready(game, 'ghost')
      expect(() => game.attack('ghost')).toThrow(/defender/)
    })
    it('surveils for {3}{U} and then can attack as though it had no defender', () => {
      const game = table()
      game.put(1, 'Surveillance Phantasm', 'ghost'); ready(game, 'ghost')
      const result = game.activate('ghost', { index: 0 }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      finishSurveil(game)
      expect(game.state.scriedOrSurveilledTurnBySeatId?.[1]).toBe(game.state.turnNumber)
      game.attack('ghost')
      expect(game.state.attackers.some((attack: any) => attack.cardId === 'ghost')).toBe(true)
    })
  })

  describe('A1Q Proctor of Potential', () => {
    it('surveils when it or another creature you control enters', () => {
      const game = table()
      game.enter('Proctor of Potential', 'proctor'); game.resolve()
      expect(game.seats[0].pendingInspection).toBe('surveil')
    })
    it('returns from the graveyard with a finality counter only after you scried or surveilled this turn', () => {
      const game = table()
      game.put(1, 'Proctor of Potential', 'proctor', 'graveyardCards')
      expect(game.activate('proctor', { index: 0 }).ok).toBe(false)
      game.state.scriedOrSurveilledTurnBySeatId = { 1: game.state.turnNumber }
      const result = game.activate('proctor', { index: 0 }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      const back = game.find('proctor')
      expect(back).toBeTruthy()
      expect(JSON.stringify(back)).toMatch(/finality/i)
    })
  })
})

describe("a1s-optional-blight", () => {
  // A1S (round 33): an optional "blight 1" additional cost: Cinder Strike and Burning Curiosity.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Cinder Strike', 'Burning Curiosity', 'Grizzly Bears', 'Serra Angel', 'Island']) })
  const table = () => {
    const game = familyTable(cards)
    game.seats[0].mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 }))
    return game
  }
  const cast = (game: any, name: string, targets: any, blight: boolean, payments: string[] = []) => {
    game.mana()
    const result = game.castRaw(1, name, `${name}-spell`, targets, blight ? { costs: { optional: ['blight'], payments: [{ cardIds: payments }] } } : undefined)
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.drain()
  }
  const minus = (game: any, id: string) => getCounterAmount(game.find(id), '-1/-1')

  describe('A1S Cinder Strike', () => {
    it('deals 2 damage to the target creature without the blight', () => {
      const game = table(); game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Grizzly Bears', 'bears')
      cast(game, 'Cinder Strike', { targetCardId: 'angel' }, false)
      expect(game.find('angel')).toBeTruthy()
      expect(game.find('angel').damageMarked).toBe(2)
      expect(minus(game, 'bears')).toBe(0)
    })
    it('deals 4 damage when you blight 1: a -1/-1 counter on a creature you control', () => {
      const game = table(); game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Grizzly Bears', 'bears')
      cast(game, 'Cinder Strike', { targetCardId: 'angel' }, true, ['bears'])
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(minus(game, 'bears')).toBe(1)
    })
  })

  describe('A1S Burning Curiosity', () => {
    it('exiles the top two cards, or the top three with blight 1', () => {
      const plain = table(); plain.put(1, 'Grizzly Bears', 'bears')
      cast(plain, 'Burning Curiosity', {}, false)
      expect(plain.seats[0].exileCards.length).toBe(2)
      const blighted = table(); blighted.put(1, 'Grizzly Bears', 'bears')
      cast(blighted, 'Burning Curiosity', {}, true, ['bears'])
      expect(blighted.seats[0].exileCards.length).toBe(3)
      expect(minus(blighted, 'bears')).toBe(1)
    })
  })
})

describe("a1t-spiral-into-solitude", () => {
  // A1T (round 33): Spiral into Solitude.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Spiral into Solitude', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']) })
  const table = () => familyTable(cards)

  describe('A1T Spiral into Solitude', () => {
    it("stops the enchanted creature attacking and blocking, and not other creatures", () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Spiral into Solitude', 'spiral'); game.onBattlefield(1, 'spiral').attachedToCardId = 'angel'
      expect(JSON.stringify(game.view(game.find('angel')).keywords)).toMatch(/Can't block/)
      expect(JSON.stringify(game.view(game.find('bears')).keywords ?? [])).not.toMatch(/Can't block/)
      expect(() => game.attack('angel')).toThrow()
    })
    it('exiles the enchanted creature for {1}{W}, blight 1 and the sacrifice', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Spiral into Solitude', 'spiral'); game.onBattlefield(1, 'spiral').attachedToCardId = 'angel'
      game.put(1, 'Grizzly Bears', 'bears')
      const result = game.activate('spiral', { costPayments: [{ cardIds: ['bears'] }] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(2, 'exileCards')).toContain('angel')
      expect(getCounterAmount(game.find('bears'), '-1/-1')).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toContain('spiral')
    })
    it('cannot be activated without a creature of yours to blight', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Spiral into Solitude', 'spiral'); game.onBattlefield(1, 'spiral').attachedToCardId = 'angel'
      expect(game.activate('spiral', { costPayments: [{ cardIds: [] }] }).ok).toBe(false)
    })
  })
})

describe("a1u-snow-swampwalk", () => {
  // A1U (round 33): Legions of Lim-Dûl (snow swampwalk).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Legions of Lim-Dûl', 'Snow-Covered Swamp', 'Swamp', 'Grizzly Bears']) })
  const table = () => familyTable(cards)
  const block = (land: string) => {
    const game = table()
    game.put(1, 'Legions of Lim-Dûl', 'legions'); game.put(2, land, 'land'); game.put(2, 'Grizzly Bears', 'bear')
    game.attack('legions'); game.runTo('declareBlockers')
    return declareBlocker(game.seats, game.state, 2, 'bear', 'legions') as any
  }

  describe('A1U Legions of Lim-Dûl', () => {
    it("can't be blocked while the defending player controls a snow Swamp", () => {
      expect(block('Snow-Covered Swamp').ok).toBe(false)
    })
    it('can be blocked when the defending player controls only a nonsnow Swamp', () => {
      const blocked = block('Swamp')
      expect(blocked.ok, blocked.error).toBe(true)
    })
  })
})

describe("a1v-discard-batches", () => {
  // A1V (round 33): "whenever you discard one or more cards ... that much damage": Spider-Man, New Champion and Magmakin Artillerist.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Spider-Man, New Champion', 'Magmakin Artillerist', 'Grizzly Bears', 'Hill Giant', 'Mind Rot', 'Island']) })
  // Mind Rot on yourself: the two discards are chosen one at a time, and the events of the last answer queue the triggers (as the server does).
  function discardTwo(game: any, target: number, first: string, second: string) {
    const result = game.cast('Mind Rot', { targetSeatId: target }); expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.resolve()
    game.answer(target, { value: first })
    const last = game.answer(target, { value: second })
    game.trigger(last.events ?? [])
  }
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }

  describe('A1V Spider-Man, New Champion', () => {
    it('deals damage equal to the cards you discarded together to any target', () => {
      const game = table()
      game.put(1, 'Spider-Man, New Champion', 'spidey'); game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'c1', 'handCards'); game.put(1, 'Grizzly Bears', 'c2', 'handCards')
      const life = game.seats[1].lifeTotal
      discardTwo(game, 1, 'c1', 'c2')
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
    it('does nothing when an opponent discards', () => {
      const game = table()
      game.put(1, 'Spider-Man, New Champion', 'spidey'); game.put(2, 'Grizzly Bears', 'c1', 'handCards'); game.put(2, 'Grizzly Bears', 'c2', 'handCards')
      const life = game.seats[1].lifeTotal
      discardTwo(game, 2, 'c1', 'c2'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life)
    })
  })

  describe('A1V Magmakin Artillerist', () => {
    it('deals damage equal to the cards you discarded to each opponent', () => {
      const game = table()
      game.put(1, 'Magmakin Artillerist', 'mage')
      game.put(1, 'Grizzly Bears', 'c1', 'handCards'); game.put(1, 'Grizzly Bears', 'c2', 'handCards')
      const life = game.seats[1].lifeTotal
      discardTwo(game, 1, 'c1', 'c2'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
    it('deals 1 damage to each opponent when you cycle it', () => {
      const game = table()
      const mage = game.put(1, 'Magmakin Artillerist', 'mage', 'handCards')
      mage.keywordCosts = { Cycling: { generic: 1, red: 1 } }
      game.mana()
      const life = game.seats[1].lifeTotal
      const cycled: any = cycleCard(game.seats, game.state, 1, 'mage', getBattlefieldTriggeredAbilities)
      expect(cycled.ok, cycled.error).toBe(true)
      game.trigger(cycled.events ?? []); game.drain()
      expect(game.seats[1].lifeTotal).toBeLessThanOrEqual(life - 1)
      expect(game.zone(1, 'graveyardCards')).toContain('mage')
    })
  })
})

describe("a1w-corpse-explosion", () => {
  // A1W (round 33): Corpse Explosion.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Corpse Explosion', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Jace Beleren']) })
  const table = () => familyTable(cards)
  const pay = (...ids: string[]) => ({ costs: { payments: [{ cardIds: ids }] } })

  describe('A1W Corpse Explosion', () => {
    it("deals damage equal to the exiled creature card's power to each creature and each planeswalker", () => {
      const game = table()
      game.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Grizzly Bears', 'theirs'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Jace Beleren', 'jace'); game.find('jace').numberCounter = 5
      const result = game.cast('Corpse Explosion', {}, pay('dead'))
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('dead')
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      expect(game.find('angel')).toBeTruthy()
      expect(game.find('angel').damageMarked).toBe(3)
      expect(game.find('jace').numberCounter).toBe(2)
    })
    it('cannot be cast without a creature card in your graveyard to exile', () => {
      const game = table()
      expect(game.cast('Corpse Explosion', {}).ok).toBe(false)
    })
  })
})

describe("a1x-perfect-intimidation", () => {
  // A1X (round 33): Perfect Intimidation.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Perfect Intimidation', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']) })
  const table = () => familyTable(cards)
  const castModes = (game: any, modeIndexes: number[], modeTargets: any) => {
    game.mana()
    const result = game.castRaw(1, 'Perfect Intimidation', 'pi-spell', {}, { modeIndexes, modeTargets })
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    return result
  }

  describe('A1X Perfect Intimidation', () => {
    it('removes every kind of counter from the target creature with the second mode', () => {
      const game = table()
      const bears = game.put(2, 'Grizzly Bears', 'bears'); bears.plusOneCounters = 2; bears.minusOneCounters = 1; bears.counters = { shield: 1 }
      castModes(game, [1], { 1: { targetCardId: 'bears' } }); game.drain()
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(0)
      expect(getCounterAmount(game.find('bears'), '-1/-1')).toBe(0)
      expect(getCounterAmount(game.find('bears'), 'shield')).toBe(0)
    })
    it('makes the opponent exile two cards from their hand (their choice) with the first mode', () => {
      const game = table()
      game.seats[1].handCards = []
      for (const [name, id] of [['Island', 'h1'], ['Forest', 'h2'], ['Grizzly Bears', 'h3']]) game.put(2, name, id, 'handCards')
      castModes(game, [0], { 0: { targetSeatId: 2 } }); game.drain([['h2', 'h3']])
      expect(game.zone(2, 'exileCards').sort()).toEqual(['h2', 'h3'])
      expect(game.zone(2, 'handCards')).toEqual(['h1'])
    })
    it('does both modes at once, and cannot target yourself with the first mode', () => {
      const game = table()
      const giant = game.put(2, 'Hill Giant', 'giant'); giant.plusOneCounters = 1
      game.seats[1].handCards = []
      for (const [name, id] of [['Island', 'h1'], ['Forest', 'h2'], ['Grizzly Bears', 'h3']]) game.put(2, name, id, 'handCards')
      castModes(game, [0, 1], { 0: { targetSeatId: 2 }, 1: { targetCardId: 'giant' } }); game.drain([['h1', 'h2']])
      expect(game.zone(2, 'exileCards').sort()).toEqual(['h1', 'h2'])
      expect(getCounterAmount(game.find('giant'), '+1/+1')).toBe(0)
      const own = table()
      own.mana()
      expect(own.castRaw(1, 'Perfect Intimidation', 'pi-own', {}, { modeIndexes: [0], modeTargets: { 0: { targetSeatId: 1 } } }).ok).toBe(false)
    })
    it('exiles what is there when the opponent holds fewer than two cards', () => {
      const game = table()
      game.seats[1].handCards = []
      game.put(2, 'Island', 'only', 'handCards')
      castModes(game, [0], { 0: { targetSeatId: 2 } }); game.drain()
      expect(game.zone(2, 'exileCards')).toEqual(['only'])
      expect(game.zone(2, 'handCards')).toEqual([])
    })
  })
})

describe("a2a-player-hexproof", () => {
  // A2A (round 34): "you gain hexproof / shroud" as a player effect: Dawn's Truce, Surge of Salvation, Gilded Light, Lazotep Plating, Blossoming Calm.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(["Dawn's Truce", 'Surge of Salvation', 'Gilded Light', 'Lazotep Plating', 'Blossoming Calm', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Earthshape', 'Serra Angel']) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const keywords = (game: any, id: string) => (deriveCardCharacteristics(game.seats[0].battlefieldCards.find((card: any) => card.id === id), game.state.continuousEffects ?? [], game.seats, game.state) as any).keywords ?? []
  const bolt = (game: any, id: string, target: any) => game.castRaw(2, 'Lightning Bolt', id, target)

  describe('A2A player hexproof', () => {
    it("Dawn's Truce: you and your permanents gain hexproof; indestructible only if the gift was promised", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Forest', 'forest')
      const handBefore = game.seats[1].handCards.length
      game.run("Dawn's Truce", {}, { giftPromised: true, giftTargetSeatId: 2 })
      expect(game.seats[1].handCards.length).toBe(handBefore + 1)
      expect(bolt(game, 'b1', { targetSeatId: 1 }).ok).toBe(false)
      expect(bolt(game, 'b2', { targetCardId: 'bears' }).ok).toBe(false)
      expect(bolt(game, 'b3', { targetCardId: 'forest' }).ok).toBe(false)
      expect(keywords(game, 'bears')).toEqual(expect.arrayContaining(['Hexproof', 'Indestructible']))
      expect(keywords(game, 'forest')).toContain('Indestructible')
      game.put(2, 'Hill Giant', 'giant')
      expect(bolt(game, 'b4', { targetCardId: 'giant' }).ok).toBe(true)
    })
    it("Dawn's Truce without the gift gives no indestructible and the opponent draws nothing", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      const handBefore = game.seats[1].handCards.length
      game.run("Dawn's Truce", {}, {})
      expect(game.seats[1].handCards.length).toBe(handBefore)
      expect(bolt(game, 'b1', { targetSeatId: 1 }).ok).toBe(false)
      expect(keywords(game, 'bears')).toContain('Hexproof')
      expect(keywords(game, 'bears')).not.toContain('Indestructible')
    })
    it('a creature that enters afterwards is not hexproof (permanents you control as it resolves)', () => {
      const game = table()
      game.run("Dawn's Truce", {}, {})
      game.put(1, 'Hill Giant', 'late')
      expect(bolt(game, 'b1', { targetCardId: 'late' }).ok).toBe(true)
    })
    it('Surge of Salvation: hexproof, and damage from black and red sources to your creatures is prevented', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Surge of Salvation')
      expect(bolt(game, 'b1', { targetSeatId: 1 }).ok).toBe(false)
      expect(bolt(game, 'b2', { targetCardId: 'bears' }).ok).toBe(false)
    })
    it('Surge of Salvation prevents red damage to creatures you control, not to you', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.run('Surge of Salvation')
      // Your own Lightning Bolt (a red source) at your Bears: prevented. At yourself: not prevented. At the opponent's creature: not prevented.
      const toBears = game.castRaw(1, 'Lightning Bolt', 'b1', { targetCardId: 'bears' }); expect(toBears.ok, toBears.error).toBe(true)
      game.drain()
      expect(game.find('bears')).toBeTruthy()
      const toYou = game.castRaw(1, 'Lightning Bolt', 'b2', { targetSeatId: 1 }); expect(toYou.ok, toYou.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(17)
      const toGiant = game.castRaw(1, 'Lightning Bolt', 'b3', { targetCardId: 'giant' }); expect(toGiant.ok, toGiant.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('Gilded Light: shroud keeps even you from targeting yourself', () => {
      const game = table()
      game.run('Gilded Light')
      expect(bolt(game, 'b1', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.castRaw(1, 'Lightning Bolt', 'b2', { targetSeatId: 1 }).ok).toBe(false)
    })
    it('Gilded Light is not shroud before it resolves', () => {
      const game = table()
      expect(bolt(game, 'b1', { targetSeatId: 1 }).ok).toBe(true)
    })
    it('Lazotep Plating amasses Zombies 1 and gives hexproof', () => {
      const game = table()
      game.run('Lazotep Plating')
      const army = game.seats[0].battlefieldCards.find((card: any) => /\bArmy\b/.test(card.type_line))
      expect(army?.type_line).toMatch(/Zombie/)
      expect(army?.plusOneCounters).toBe(1)
      expect(bolt(game, 'b1', { targetSeatId: 1 }).ok).toBe(false)
      expect(bolt(game, 'b2', { targetCardId: army.id }).ok).toBe(false)
    })
    it('Blossoming Calm: hexproof until your next turn, 2 life, and it rebounds', () => {
      const game = table()
      const life = game.seats[0].lifeTotal
      game.run('Blossoming Calm')
      expect(game.seats[0].lifeTotal).toBe(life + 2)
      expect(bolt(game, 'b1', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.zone(1, 'exileCards')).toContain('Blossoming Calm-spell')
    })
    it("Earthshape: earthbends a land, then creatures with power up to that land's power and you gain hexproof", () => {
      const game = table()
      game.put(1, 'Forest', 'forest'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Serra Angel', 'angel')
      const result = game.run('Earthshape', { targetCardId: 'forest' })
      expect(result.ok, result.error).toBe(true)
      expect(keywords(game, 'forest')).toEqual(expect.arrayContaining(['Hexproof', 'Indestructible']))
      expect(keywords(game, 'bears')).toEqual(expect.arrayContaining(['Hexproof', 'Indestructible']))
      expect(keywords(game, 'giant')).toContain('Hexproof')
      expect(keywords(game, 'angel')).not.toContain('Hexproof')
      expect(bolt(game, 'b1', { targetSeatId: 1 }).ok).toBe(false)
      expect(bolt(game, 'b2', { targetCardId: 'angel' }).ok).toBe(true)
    })
  })
})

describe("a2b-entering-attacking", () => {
  // A2B (round 34): `enterAttacking` (a permanent put onto the battlefield, or a token copy created, tapped and attacking): Minion of the Mighty, Raph & Mikey, The Neutrinos, Chorale of the Void, Flamerush Rider.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Minion of the Mighty', 'Raph & Mikey, Troublemakers', 'The Neutrinos', 'Chorale of the Void', 'Flamerush Rider', 'Shivan Dragon', 'Grizzly Bears', 'Hill Giant', 'Island', 'Serra Angel']) })
  const table = () => familyTable(cards)
  const attackOf = (game: any, id: string) => game.state.attackers.find((attack: any) => attack.cardId === id)

  describe('A2B Minion of the Mighty', () => {
    it('puts a Dragon card from your hand onto the battlefield tapped and attacking with total power 6 or more', () => {
      const game = table()
      game.put(1, 'Minion of the Mighty', 'minion'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Hill Giant', 'giant2')
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards'); game.put(1, 'Grizzly Bears', 'bearsHand', 'handCards')
      for (const id of ['minion', 'giant', 'giant2']) ready(game, id)
      game.attack('minion', 'giant', 'giant2')
      expect(game.state.stack.length).toBe(1)
      game.drain(['dragon'])
      expect(game.find('dragon')).toBeTruthy()
      expect(game.find('dragon').rotation).toBe(90)
      expect(attackOf(game, 'dragon')?.defenderSeatId).toBe(2)
      expect(game.zone(1, 'handCards')).toContain('bearsHand')
    })
    it('checks the total power again as the trigger resolves (an intervening if)', () => {
      const game = table()
      game.put(1, 'Minion of the Mighty', 'minion'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Hill Giant', 'giant2')
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      for (const id of ['minion', 'giant', 'giant2']) ready(game, id)
      game.attack('minion', 'giant', 'giant2')
      expect(game.state.stack.length).toBe(1)
      game.kill('giant2')
      game.drain()
      expect(game.find('dragon')).toBeFalsy()
      expect(game.zone(1, 'handCards')).toContain('dragon')
    })
    it('does nothing below total power 6, and a declined or non-Dragon card stays in hand', () => {
      const game = table()
      game.put(1, 'Minion of the Mighty', 'minion'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      ready(game, 'minion'); ready(game, 'bears')
      game.attack('minion', 'bears')
      expect(game.state.stack.length).toBe(0)
      expect(game.zone(1, 'handCards')).toContain('dragon')
      const declined = table()
      declined.put(1, 'Minion of the Mighty', 'minion'); declined.put(1, 'Hill Giant', 'g1'); declined.put(1, 'Hill Giant', 'g2')
      declined.put(1, 'Shivan Dragon', 'dragon', 'handCards'); declined.put(1, 'Grizzly Bears', 'bearsHand', 'handCards')
      for (const id of ['minion', 'g1', 'g2']) ready(declined, id)
      declined.attack('minion', 'g1', 'g2'); declined.drain(['decline'])
      expect(declined.find('dragon')).toBeFalsy()
      expect(declined.zone(1, 'handCards')).toContain('dragon')
    })
  })

  describe('A2B Raph & Mikey, Troublemakers', () => {
    it('reveals until a creature card, which enters tapped and attacking; the rest go to the bottom', () => {
      const game = table()
      const lib = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
      game.seats[0].mainDeck = [lib('Island', 'i-bottom'), lib('Serra Angel', 'angel'), lib('Island', 'i1'), lib('Island', 'i2')]
      game.put(1, 'Raph & Mikey, Troublemakers', 'raph'); ready(game, 'raph')
      game.attack('raph'); game.drain()
      expect(game.find('angel')).toBeTruthy()
      expect(game.find('angel').rotation).toBe(90)
      expect(attackOf(game, 'angel')?.defenderSeatId).toBe(2)
      expect(game.seats[0].mainDeck.map((card: any) => card.id).sort()).toEqual(['i-bottom', 'i1', 'i2'])
      expect(game.seats[0].mainDeck.at(-1).id).toBe('i-bottom')
    })
    it('puts the whole revealed library on the bottom when there is no creature card', () => {
      const game = table()
      game.seats[0].mainDeck = ['a', 'b'].map((id) => ({ ...structuredClone(cards.get('Island')), id, ownerSeatId: 1 }))
      game.put(1, 'Raph & Mikey, Troublemakers', 'raph'); ready(game, 'raph')
      game.attack('raph'); game.drain()
      expect(game.seats[0].mainDeck).toHaveLength(2)
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['raph'])
    })
  })

  describe('A2B The Neutrinos', () => {
    it('exiles up to one creature you own and returns it tapped and attacking under your control', () => {
      const game = table()
      game.put(1, 'The Neutrinos', 'neutrinos'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'neutrinos')
      const power = game.view(game.find('neutrinos')).power
      game.attack('neutrinos')
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['neutrinos', 'bears'])
      game.drain([['bears']])
      expect(game.find('bears').rotation).toBe(90)
      expect(attackOf(game, 'bears')?.defenderSeatId).toBe(2)
      // it entered again: Alliance gives The Neutrinos +1/+0
      expect(game.view(game.find('neutrinos')).power).toBe(power + 1)
    })
    it('does nothing when you choose no creature, and cannot target a creature you control but do not own', () => {
      const game = table()
      game.put(1, 'The Neutrinos', 'neutrinos'); game.put(2, 'Grizzly Bears', 'theirs'); ready(game, 'neutrinos')
      game.attack('neutrinos')
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).not.toContain('theirs')
      game.drain([[]])
      expect(attackOf(game, 'neutrinos')).toBeTruthy()
      expect(game.state.attackers).toHaveLength(1)
    })
  })

  describe('A2B Chorale of the Void', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Chorale of the Void', 'aura'); ready(game, 'bears')
      game.find('aura').attachedToCardId = 'bears'
      game.put(2, 'Serra Angel', 'angel', 'graveyardCards'); game.put(1, 'Hill Giant', 'ours', 'graveyardCards')
      return game
    }
    it('puts a creature card from the defending player\'s graveyard onto the battlefield under your control tapped and attacking', () => {
      const game = setup()
      game.attack('bears')
      expect(game.state.pendingKeywordChoice?.decision?.options.map((option: any) => option.id) ?? game.state.stack[0]?.targets).toBeTruthy()
      game.drain(['angel'])
      expect(game.zone(1, 'battlefieldCards')).toContain('angel')
      expect(game.find('angel').rotation).toBe(90)
      expect(attackOf(game, 'angel')?.defenderSeatId).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toContain('ours')
    })
    it('is sacrificed at your end step unless a nonland permanent left the battlefield this turn (Void)', () => {
      const game = setup()
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).not.toContain('aura')
      expect(game.zone(1, 'graveyardCards')).toContain('aura')
      const saved = setup()
      saved.state.nonlandPermanentLeftBattlefieldThisTurn = true
      saved.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      saved.drain()
      expect(saved.zone(1, 'battlefieldCards')).toContain('aura')
    })
    it('cannot target a card in your own graveyard', () => {
      const game = setup()
      game.attack('bears')
      const options = game.state.pendingKeywordChoice?.decision?.options.map((option: any) => option.id) ?? []
      expect(options).not.toContain('ours')
    })
  })

  describe('A2B Flamerush Rider', () => {
    it('creates a token copy of another attacking creature tapped and attacking, exiled at end of combat', () => {
      const game = table()
      game.put(1, 'Flamerush Rider', 'rider'); game.put(1, 'Serra Angel', 'angel'); ready(game, 'rider'); ready(game, 'angel')
      game.attack('rider', 'angel')
      game.drain(['angel'])
      const copy = game.seats[0].battlefieldCards.find((card: any) => card.isToken && card.name === 'Serra Angel')
      expect(copy).toBeTruthy()
      expect(copy.rotation).toBe(90)
      expect(attackOf(game, copy.id)?.defenderSeatId).toBe(2)
      game.runTo('endOfCombat'); game.drain()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === copy.id)).toBe(false)
    })
    it('cannot target itself', () => {
      const game = table()
      game.put(1, 'Flamerush Rider', 'rider'); ready(game, 'rider')
      game.attack('rider')
      expect(game.state.stack.length).toBe(0)
    })
  })
})

describe("a2d-same-type-mana", () => {
  // A2D (round 34): "adds one mana of any type that land produced" (`additionalManaWhenTapped` with `sameAsProduced`).
  const NAMES = ['Mana Flare', 'Heartbeat of Spring', 'Dictate of Karametra', 'Zhur-Taa Ancient', 'Lavaleaper', 'Forest', 'Mountain', 'Island', 'Karplusan Forest', 'Sol Ring', 'Llanowar Elves', 'Grizzly Bears', 'Snow-Covered Forest', 'Karplusan Forest', 'Dimir Aqueduct', "Mirari's Wake", 'Nikya of the Old Ways', 'Zendikar Resurgent', 'Lightning Bolt', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const put = (seatId: number, name: string, id: string) => {
      const card = game.put(seatId, name, id)
      if (/\bLand\b/.test(card.type_line)) card.landRulesDefinition = getCardLandRulesDefinition(card)
      return card
    }
    return { ...game, put }
  }
  // A land through the land mana path (the option `index` of a land with several), any other mana ability through the land ability.
  const tap = (game: any, seatId: number, id: string, color?: string, index = 0) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const permanent = game.seats[seatId - 1].battlefieldCards.find((card: any) => card.id === id)
    game.state.prioritySeatId = seatId
    const land = /\bLand\b/.test(permanent.type_line)
    const args: any[] = new Array(25).fill(undefined)
    args[11] = color
    const result: any = land ? tapBasicLandForMana(game.seats, game.state, seatId, id, color, index === 0 ? undefined : index)
      : (activateLandAbility as any)(game.seats, game.state, seatId, id, index, ...args)
    expect(result.ok, result.error).toBe(true)
    for (let guard = 0; guard < 5 && game.state.stack.length; guard += 1) game.resolve()
    return result
  }
  const mana = (game: any, seatId: number) => game.seats[seatId - 1].manaCounters

  describe('A2D same-type mana', () => {
    it.each(['Mana Flare', 'Heartbeat of Spring', 'Dictate of Karametra', 'Zhur-Taa Ancient'])('%s: tapping a land adds one more mana of the type it produced, for any player', (name) => {
      const game = table()
      game.put(1, name, 'src'); game.put(1, 'Forest', 'forest'); game.put(2, 'Mountain', 'mountain')
      tap(game, 1, 'forest')
      expect(mana(game, 1)).toMatchObject({ green: 2, red: 0 })
      tap(game, 2, 'mountain')
      expect(mana(game, 2)).toMatchObject({ red: 2, green: 0 })
      expect(mana(game, 1).green).toBe(2)
    })
    it('does not trigger for a permanent that is not a land', () => {
      const game = table()
      game.put(1, 'Mana Flare', 'src'); game.put(1, 'Sol Ring', 'ring')
      tap(game, 1, 'ring')
      expect(mana(game, 1).colorless).toBe(2)
      const elves = table()
      elves.put(1, 'Mana Flare', 'src'); elves.put(1, 'Llanowar Elves', 'elves'); elves.find('elves').enteredTurnNumber = 0
      tap(elves, 1, 'elves')
      expect(mana(elves, 1).green).toBe(1)
    })
    it('a land with a color choice adds one more of the color chosen', () => {
      const game = table()
      game.put(1, 'Mana Flare', 'src'); game.put(1, 'Karplusan Forest', 'karplusan')
      tap(game, 1, 'karplusan', undefined, 1)
      expect(mana(game, 1)).toMatchObject({ red: 2, green: 0 })
    })
    it('a land that produces two types in one tap adds one more mana of one of those types', () => {
      const game = table()
      game.put(1, 'Mana Flare', 'src'); game.put(1, 'Dimir Aqueduct', 'aqueduct')
      tap(game, 1, 'aqueduct')
      const pool = mana(game, 1)
      expect(pool.blue + pool.black).toBe(3)
      expect(pool.blue).toBeGreaterThanOrEqual(1); expect(pool.black).toBeGreaterThanOrEqual(1)
      expect(pool.red + pool.green + pool.white + pool.colorless).toBe(0)
    })
    it('two of them add two more', () => {
      const game = table()
      game.put(1, 'Mana Flare', 'a'); game.put(1, 'Heartbeat of Spring', 'b'); game.put(1, 'Forest', 'forest')
      tap(game, 1, 'forest')
      expect(mana(game, 1).green).toBe(3)
    })
    it('Lavaleaper: only a basic land, and all creatures have haste', () => {
      const game = table()
      game.put(1, 'Lavaleaper', 'src'); game.put(1, 'Forest', 'forest'); game.put(1, 'Karplusan Forest', 'karplusan'); game.put(1, 'Grizzly Bears', 'bears')
      tap(game, 1, 'forest')
      expect(mana(game, 1).green).toBe(2)
      tap(game, 1, 'karplusan', undefined, 1)
      expect(mana(game, 1).red).toBe(1)
      expect(game.view(game.find('bears')).keywords).toContain('Haste')
    })
    it("Mirari's Wake: only for your lands, and your creatures get +1/+1", () => {
      const game = table()
      game.put(1, "Mirari's Wake", 'wake'); game.put(1, 'Forest', 'forest'); game.put(2, 'Mountain', 'mountain'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'theirs')
      tap(game, 1, 'forest')
      expect(mana(game, 1).green).toBe(2)
      tap(game, 2, 'mountain')
      expect(mana(game, 2).red).toBe(1)
      expect([game.view(game.find('bears')).power, game.view(game.find('theirs')).power]).toEqual([3, 2])
    })
    it("Nikya of the Old Ways: your lands add the extra mana, and you can't cast noncreature spells", () => {
      const game = table()
      game.put(1, 'Nikya of the Old Ways', 'nikya'); game.put(1, 'Forest', 'forest')
      tap(game, 1, 'forest')
      expect(mana(game, 1).green).toBe(2)
      game.mana()
      expect(game.castRaw(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(false)
      expect(game.castRaw(1, 'Hill Giant', 'giant').ok).toBe(true)
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt2', { targetSeatId: 1 }).ok).toBe(true)
    })
    it('Zendikar Resurgent: your land adds a mana and a creature spell draws a card', () => {
      const game = table()
      game.put(1, 'Zendikar Resurgent', 'resurgent'); game.put(1, 'Forest', 'forest')
      tap(game, 1, 'forest')
      expect(mana(game, 1).green).toBe(2)
      const before = game.seats[0].handCards.length
      game.mana()
      const cast = game.castRaw(1, 'Grizzly Bears', 'cub'); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.seats[0].handCards.length).toBe(before + 1)
    })
  })
})

describe("a2e-reveal-under-your-control", () => {
  // A2E (round 34): the top of another player's library revealed until a card; you put it onto the battlefield under your control (`digResolve` with `underYourControl`).
  const NAMES = ['Telemin Performance', 'Jhoira, Weatherlight Corsair', 'Curse of Unbinding', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring', 'Serra Angel', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const lib = (name: string, id: string, owner = 2) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: owner })
  // Top first: the entries as written, left to right.
  const stackLibrary = (game: any, seatId: number, ...entries: [string, string][]) => { game.seats[seatId - 1].mainDeck = entries.map(([name, id]) => lib(name, id, seatId)).reverse() }
  const deckIds = (game: any, seatId: number) => game.seats[seatId - 1].mainDeck.map((card: any) => card.id)

  describe('A2E Telemin Performance', () => {
    it('puts the first creature card of their library onto the battlefield under your control and the other revealed cards into their graveyard', () => {
      const game = familyTable(cards)
      stackLibrary(game, 2, ['Island', 'i1'], ['Sol Ring', 'ring'], ['Serra Angel', 'angel'], ['Island', 'i2'])
      const result = game.run('Telemin Performance', { targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      expect(game.zone(1, 'battlefieldCards')).toContain('angel')
      expect(game.zone(2, 'battlefieldCards')).not.toContain('angel')
      expect(game.find('angel').ownerSeatId).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['i1', 'ring']))
      expect(deckIds(game, 2)).toEqual(['i2'])
    })
    it('needs an opponent as its target', () => {
      const game = familyTable(cards)
      const result = game.castRaw(1, 'Telemin Performance', 'spell', { targetSeatId: 1 })
      expect(result.ok).toBe(false)
    })
    it('puts the whole library into the graveyard when there is no creature card', () => {
      const game = familyTable(cards)
      stackLibrary(game, 2, ['Island', 'i1'], ['Sol Ring', 'ring'])
      game.run('Telemin Performance', { targetSeatId: 2 })
      expect(deckIds(game, 2)).toEqual([])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['i1', 'ring']))
    })
  })

  describe('A2E Jhoira, Weatherlight Corsair', () => {
    it('on attack puts the first historic permanent card under your control, loses life equal to its mana value, the rest to the bottom', () => {
      const game = familyTable(cards)
      stackLibrary(game, 2, ['Grizzly Bears', 'bears'], ['Sol Ring', 'ring'], ['Island', 'i1'], ['Island', 'deep'])
      game.put(1, 'Jhoira, Weatherlight Corsair', 'jhoira'); ready(game, 'jhoira')
      const life = game.seats[0].lifeTotal
      game.attack('jhoira')
      game.drain([2])
      expect(game.zone(1, 'battlefieldCards')).toContain('ring')
      expect(game.seats[0].lifeTotal).toBe(life - 1)
      expect(deckIds(game, 2).sort()).toEqual(['bears', 'deep', 'i1'])
      expect(deckIds(game, 2)[0]).toBe('bears')
    })
    it('does the same when it enters', () => {
      const game = familyTable(cards)
      stackLibrary(game, 2, ['Hill Giant', 'giant'], ['Sol Ring', 'ring'])
      game.enter('Jhoira, Weatherlight Corsair', 'jhoira')
      game.drain([2])
      expect(game.zone(1, 'battlefieldCards')).toContain('ring')
    })
  })

  describe('A2E Curse of Unbinding', () => {
    it('at the enchanted player\'s upkeep, puts their first creature card under your control and the rest into their graveyard', () => {
      const game = familyTable(cards)
      game.run('Curse of Unbinding', { targetSeatId: 2 })
      stackLibrary(game, 2, ['Island', 'i1'], ['Hill Giant', 'giant'], ['Island', 'i2'])
      game.step('untap', 1); game.drain()
      expect(game.zone(1, 'battlefieldCards')).not.toContain('giant')
      game.step('untap', 2); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game.zone(2, 'graveyardCards')).toContain('i1')
      expect(deckIds(game, 2)).toEqual(['i2'])
    })
  })
})

describe("a2g-clockwork", () => {
  // A2G (round 34): Clockwork Avian, Beast, Steed and Swarm (+1/+0 counters that wear off in combat and are wound back up in your upkeep).
  const NAMES = ['Clockwork Avian', 'Clockwork Beast', 'Clockwork Steed', 'Clockwork Swarm', 'Grizzly Bears', 'Wall of Wood', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const counters = (game: any, id: string) => game.find(id).plusOneZeroCounters ?? 0
  const view = (game: any, id: string) => game.view(game.find(id))
  const upkeep = (game: any, id: string, x: number, answer: number | undefined) => {
    game.state.step = 'upkeep'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1; game.state.stack = []
    game.find(id).rotation = 0
    const result = game.activate(id, { xValue: x })
    if (!result.ok) return result
    game.drain(answer === undefined ? [] : [String(answer)])
    return result
  }

  describe('A2G Clockwork creatures', () => {
    it('Avian enters with four +1/+0 counters and flying', () => {
      const game = table(); game.run('Clockwork Avian')
      const id = 'Clockwork Avian-spell'
      expect(counters(game, id)).toBe(4)
      expect(view(game, id).power).toBe(4)
      expect(view(game, id).keywords).toContain('Flying')
    })
    it('loses a counter at end of combat when it attacked, and when it blocked, not when it did neither', () => {
      const game = table(); game.put(1, 'Clockwork Beast', 'beast'); game.find('beast').plusOneZeroCounters = 7; ready(game, 'beast')
      game.put(1, 'Clockwork Avian', 'idle'); game.find('idle').plusOneZeroCounters = 4
      game.attack('beast'); game.runTo('endOfCombat'); game.drain()
      expect(counters(game, 'beast')).toBe(6)
      expect(counters(game, 'idle')).toBe(4)
    })
    it('loses a counter at end of combat when it blocked', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears'); game.put(2, 'Clockwork Beast', 'beast'); game.find('beast').plusOneZeroCounters = 7
      game.attack('bears'); game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, 'beast', 'bears') as any).ok).toBe(true)
      game.runTo('endOfCombat'); game.drain()
      expect(counters(game, 'beast')).toBe(6)
    })
    it('only during your upkeep: puts up to X counters, never more than the card allows', () => {
      const game = table(); game.put(1, 'Clockwork Avian', 'avian'); game.find('avian').plusOneZeroCounters = 1
      const noUpkeep = (() => { game.state.step = 'precombatMain'; game.mana(); return game.activate('avian', { xValue: 2 }) })()
      expect(noUpkeep.ok).toBe(false)
      expect(upkeep(game, 'avian', 2, 2).ok).toBe(true)
      expect(counters(game, 'avian')).toBe(3)
      // two more paid for, room for one: the choice stops at one
      expect(upkeep(game, 'avian', 3, 1).ok).toBe(true)
      expect(counters(game, 'avian')).toBe(4)
    })
    it('puts fewer than X, or none, when you choose to', () => {
      const game = table(); game.put(1, 'Clockwork Beast', 'beast'); game.find('beast').plusOneZeroCounters = 2
      upkeep(game, 'beast', 4, 1)
      expect(counters(game, 'beast')).toBe(3)
      upkeep(game, 'beast', 2, 0)
      expect(counters(game, 'beast')).toBe(3)
    })
    it("Steed can't be blocked by artifact creatures, Swarm not by Walls", () => {
      const steed = table(); steed.put(1, 'Clockwork Steed', 'steed'); ready(steed, 'steed'); steed.put(2, 'Clockwork Beast', 'beast'); steed.put(2, 'Grizzly Bears', 'bears')
      steed.attack('steed'); steed.runTo('declareBlockers')
      expect((declareBlocker(steed.seats, steed.state, 2, 'beast', 'steed') as any).ok).toBe(false)
      expect((declareBlocker(steed.seats, steed.state, 2, 'bears', 'steed') as any).ok).toBe(true)
      const swarm = table(); swarm.put(1, 'Clockwork Swarm', 'swarm'); ready(swarm, 'swarm'); swarm.put(2, 'Wall of Wood', 'wall'); swarm.put(2, 'Grizzly Bears', 'bears')
      swarm.attack('swarm'); swarm.runTo('declareBlockers')
      expect((declareBlocker(swarm.seats, swarm.state, 2, 'wall', 'swarm') as any).ok).toBe(false)
      expect((declareBlocker(swarm.seats, swarm.state, 2, 'bears', 'swarm') as any).ok).toBe(true)
    })
  })
})

describe("a2h-homarid", () => {
  // A2H (round 34): Homarid (tide counters).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Homarid', 'Island']) })
  const size = (game: any) => { refreshBattlefieldRuleEffects(game.seats, game.state); const view = game.view(game.find('Homarid-spell')); return [view.power, view.toughness] }
  const tides = (game: any) => game.find('Homarid-spell').tideCounters ?? 0

  describe('A2H Homarid', () => {
    it('enters with a tide counter (-1/-1), gets one each upkeep, is +1/+1 with exactly three and loses them all at four', () => {
      const game = familyTable(cards); game.run('Homarid')
      expect(tides(game)).toBe(1)
      const base = size(game)
      const upkeep = () => { game.step('untap', 1); game.drain() }
      upkeep(); expect(tides(game)).toBe(2)
      expect(size(game)).toEqual([base[0] + 1, base[1] + 1])
      upkeep(); expect(tides(game)).toBe(3)
      expect(size(game)).toEqual([base[0] + 2, base[1] + 2])
      upkeep(); game.drain()
      expect(tides(game)).toBe(0)
      expect(size(game)).toEqual([base[0] + 1, base[1] + 1])
    })
    it('gets no counter in an opponent\'s upkeep', () => {
      const game = familyTable(cards); game.run('Homarid')
      game.step('untap', 2); game.drain()
      expect(tides(game)).toBe(1)
    })
  })
})

describe("a2i-counters-plus-one", () => {
  // A2I (round 34): "that many plus one" counter-placement replacements: Doc Samson, Benevolent Hydra.
  const NAMES = ['Doc Samson, Super Psychiatrist', 'Benevolent Hydra', 'Battlegrowth', 'Grim Affliction', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const place = (game: any, seatId: number, id: string, counterType: string, amount: number) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const seat = game.seats[seatId - 1]
    return (replacedCounterAmount as any)(game.seats, game.state, seat, seat.battlefieldCards.find((card: any) => card.id === id), counterType, amount).amount
  }

  describe('A2I counters plus one', () => {
    it('Doc Samson: one more of every kind of counter on a permanent you control, not on an opponent\'s', () => {
      const game = table(); game.put(1, 'Doc Samson, Super Psychiatrist', 'doc'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Sol Ring', 'ring')
      game.run('Battlegrowth', { targetCardId: 'bears' })
      expect(game.find('bears').plusOneCounters).toBe(2)
      game.run('Battlegrowth', { targetCardId: 'giant' })
      expect(game.find('giant').plusOneCounters).toBe(1)
      expect(place(game, 1, 'ring', 'charge', 1)).toBe(2)
      expect(place(game, 1, 'bears', '-1/-1', 1)).toBe(2)
      expect(place(game, 2, 'giant', 'charge', 1)).toBe(1)
    })
    it("Doc Samson: {T}: adds X mana of one color, X being its power", () => {
      const game = table(); game.put(1, 'Doc Samson, Super Psychiatrist', 'doc'); game.find('doc').enteredTurnNumber = 0
      const power = game.view(game.find('doc')).power
      const result = (game as any).activate('doc', { color: 'green' })
      expect(result.ok, result.error).toBe(true)
      for (let guard = 0; guard < 5 && game.state.stack.length; guard += 1) game.resolve()
      expect(power).toBe(3)
      expect(game.seats[0].manaCounters.green).toBe(20 + power) // the table's pool of 20, plus X
    })
    it('Benevolent Hydra: one more +1/+1 counter on another creature you control, not on itself or an opponent\'s', () => {
      const game = table(); game.put(1, 'Benevolent Hydra', 'hydra'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      expect(place(game, 1, 'bears', '+1/+1', 1)).toBe(2)
      expect(place(game, 1, 'hydra', '+1/+1', 1)).toBe(1)
      expect(place(game, 2, 'giant', '+1/+1', 1)).toBe(1)
      expect(place(game, 1, 'bears', '-1/-1', 1)).toBe(1)
    })
    it('Benevolent Hydra: {T}, remove a counter from it: a +1/+1 counter on another target creature you control (one more with its own effect)', () => {
      const game = table(); game.put(1, 'Benevolent Hydra', 'hydra'); game.find('hydra').plusOneCounters = 2; game.find('hydra').enteredTurnNumber = 0
      game.put(1, 'Grizzly Bears', 'bears')
      const result = (game as any).activate('hydra', { targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.find('hydra').plusOneCounters).toBe(1)
      expect(game.find('bears').plusOneCounters).toBe(2)
      const self = (game as any).activate('hydra', { targetCardId: 'hydra' })
      expect(self.ok).toBe(false)
    })
    it('Benevolent Hydra enters with X +1/+1 counters, without the extra one for itself', () => {
      const game = table()
      const result = game.run('Benevolent Hydra', {}, { xValue: 3 })
      expect(result.ok, result.error).toBe(true)
      expect(game.find('Benevolent Hydra-spell').plusOneCounters).toBe(3)
    })
  })
})

describe("a2j-cant-play-lands", () => {
  // A2J (round 34): "You can't play lands" / "Players can't play lands" (a static player effect).
  const NAMES = ['Aggressive Mining', 'Territorial Dispute', 'Forest', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const play = (game: any, seatId: number, id: string) => {
    game.put(seatId, 'Forest', id, 'handCards')
    game.state.activeSeatId = seatId; game.state.prioritySeatId = seatId; game.state.step = 'precombatMain'; game.state.stack = []
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return (playBasicLand as any)(game.seats, game.state, seatId, id) as any
  }

  describe('A2J you can\'t play lands', () => {
    it('Aggressive Mining stops you from playing lands, not your opponents', () => {
      const game = table(); game.run('Aggressive Mining')
      expect(play(game, 1, 'mine').ok).toBe(false)
      expect(play(game, 2, 'theirs').ok, 'an opponent plays a land').toBe(true)
    })
    it('a land can be played before it is there', () => {
      const game = table()
      expect(play(game, 1, 'mine').ok).toBe(true)
    })
    it('Aggressive Mining: sacrifice a land to draw two cards, once each turn', () => {
      const game = table(); game.run('Aggressive Mining'); game.put(1, 'Forest', 'f1'); game.put(1, 'Forest', 'f2')
      const hand = game.seats[0].handCards.length
      const first = game.activate('Aggressive Mining-spell', { index: 0, costPayments: [{ cardIds: ['f1'] }] }); expect(first.ok, first.error).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      expect(game.zone(1, 'graveyardCards')).toContain('f1')
      expect(game.activate('Aggressive Mining-spell', { index: 0, costPayments: [{ cardIds: ['f2'] }] }).ok).toBe(false)
    })
    it('Territorial Dispute stops every player; its upkeep asks for a land or sacrifices it', () => {
      const game = table(); game.run('Territorial Dispute')
      expect(play(game, 1, 'mine').ok).toBe(false)
      expect(play(game, 2, 'theirs').ok).toBe(false)
      game.put(1, 'Forest', 'land')
      game.step('untap', 1); game.drain(['land'])
      expect(game.zone(1, 'graveyardCards')).toContain('land')
      expect(game.zone(1, 'battlefieldCards')).toContain('Territorial Dispute-spell')
      game.step('untap', 1); game.drain([])
      expect(game.zone(1, 'graveyardCards')).toContain('Territorial Dispute-spell')
    })
  })
})

describe("a2k-allosaurus-shepherd", () => {
  // A2K (round 34): Allosaurus Shepherd.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Allosaurus Shepherd', 'Llanowar Elves', 'Hill Giant', 'Grizzly Bears', 'Counterspell', 'Island']) })
  const table = () => familyTable(cards)
  // Seat 1 casts `name`, seat 2 counters it with Counterspell; true when the spell resolved onto the battlefield anyway.
  const counterAttempt = (game: any, name: string) => {
    const cast = game.castRaw(1, name, 'victim', {}); expect(cast.ok, cast.error).toBe(true)
    const stackId = game.state.stack.find((item: any) => item.sourceCardId === 'victim')?.id
    game.state.prioritySeatId = 2
    const counter = game.castRaw(2, 'Counterspell', 'counter', { targetStackObjectId: stackId, stackObjectId: stackId }); expect(counter.ok, counter.error).toBe(true)
    game.drain()
    return game.zone(1, 'battlefieldCards').includes('victim')
  }

  describe('A2K Allosaurus Shepherd', () => {
    it("can't be countered itself", () => {
      const game = table(); game.mana()
      const cast = game.castRaw(1, 'Allosaurus Shepherd', 'shepherd', {}); expect(cast.ok, cast.error).toBe(true)
      expect(game.state.stack.at(-1).cardSnapshot?.cantBeCountered).toBe(true)
    })
    it("green spells you control can't be countered; other spells can", () => {
      const control = table(); game_mana(control)
      expect(counterAttempt(control, 'Llanowar Elves')).toBe(false)
      const green = table(); green.put(1, 'Allosaurus Shepherd', 'shepherd'); game_mana(green)
      expect(counterAttempt(green, 'Llanowar Elves')).toBe(true)
      const red = table(); red.put(1, 'Allosaurus Shepherd', 'shepherd'); game_mana(red)
      expect(counterAttempt(red, 'Hill Giant')).toBe(false)
    })
    it('{4}{G}{G}: your Elves become 5/5 Dinosaurs until end of turn; other creatures and the opponent\'s Elves do not', () => {
      const game = table(); game.put(1, 'Allosaurus Shepherd', 'shepherd'); game.put(1, 'Llanowar Elves', 'elves'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Llanowar Elves', 'theirs')
      const result = game.activate('shepherd'); expect(result.ok, result.error).toBe(true)
      game.drain()
      expect([game.view(game.find('elves')).power, game.view(game.find('elves')).toughness]).toEqual([5, 5])
      expect([game.view(game.find('shepherd')).power, game.view(game.find('shepherd')).toughness]).toEqual([5, 5])
      expect(game.view(game.find('elves')).typeLine).toMatch(/Dinosaur/)
      expect(game.view(game.find('bears')).power).toBe(2)
      expect(game.view(game.find('theirs')).power).toBe(1)
    })
  })
  function game_mana(game: any) { game.mana() }
})

describe("a2l-kabira-vindicator", () => {
  // A2L (round 34): Kabira Vindicator (level up).
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Kabira Vindicator', 'Grizzly Bears'])
    // The map leaves out the catalog's keyword costs: Level up {2}{W}.
    cards.get('Kabira Vindicator').keywordCosts = { 'Level up': { generic: 2, white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
  })
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }

  describe('A2L Kabira Vindicator', () => {
    it('is its printed size below level 2, 3/6 with +1/+1 for others at levels 2-4, 4/8 with +2/+2 from level 5', () => {
      const game = familyTable(cards); game.put(1, 'Kabira Vindicator', 'kabira'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'theirs')
      const printed = size(game, 'kabira')
      expect(size(game, 'bears')).toEqual([2, 2])
      game.find('kabira').levelCounters = 1
      expect(size(game, 'kabira')).toEqual(printed); expect(size(game, 'bears')).toEqual([2, 2])
      game.find('kabira').levelCounters = 2
      expect(size(game, 'kabira')).toEqual([3, 6]); expect(size(game, 'bears')).toEqual([3, 3]); expect(size(game, 'theirs')).toEqual([2, 2])
      game.find('kabira').levelCounters = 4
      expect(size(game, 'kabira')).toEqual([3, 6])
      game.find('kabira').levelCounters = 5
      expect(size(game, 'kabira')).toEqual([4, 8]); expect(size(game, 'bears')).toEqual([4, 4])
    })
    it('level up {2}{W} puts a level counter on it, only as a sorcery', () => {
      const game = familyTable(cards); game.put(1, 'Kabira Vindicator', 'kabira')
      game.state.step = 'precombatMain'; game.state.stack = []
      game.mana()
      const result = (activateKeywordAbility as any)(game.seats, game.state, 1, 'kabira', 'levelUp'); expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.find('kabira').levelCounters).toBe(1)
      game.state.step = 'declareAttackers'
      game.mana()
      expect(((activateKeywordAbility as any)(game.seats, game.state, 1, 'kabira', 'levelUp')).ok).toBe(false)
    })
  })
})

describe("a2m-cases", () => {
  // A2M (round 34): Cases (to solve at your end step, solved abilities).
  const NAMES = ['Case of the Crimson Pulse', 'Case of the Locked Hothouse', 'Case of the Shattered Pact', 'Case of the Stashed Skeleton', 'Case of the Uneaten Feast', 'Case of the Gateway Express',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves', 'Vampire Nighthawk', 'Mulldrifter', 'Forest', 'Island', 'Plains', "Angel's Mercy", 'Lightning Bolt', 'Divination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const ID = (name: string) => `${name}-spell`
  const endStep = (game: any) => { game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain() }
  const solved = (game: any, name: string) => game.find(ID(name)).isCaseSolved === true

  describe('A2M Case of the Crimson Pulse', () => {
    it('discards a card then draws two as it enters; solved at the end step only with no cards in hand; then rummages every upkeep', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      const entered = game.run('Case of the Crimson Pulse', {}, {}, ['bears']); expect(entered.ok, entered.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.seats[0].handCards.length).toBe(2)
      endStep(game); expect(solved(game, 'Case of the Crimson Pulse')).toBe(false)
      game.seats[0].handCards = []
      endStep(game); expect(solved(game, 'Case of the Crimson Pulse')).toBe(true)
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.step('untap', 1); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      expect(game.seats[0].handCards.length).toBe(2)
    })
    it('does nothing in an upkeep while unsolved', () => {
      const game = table(); game.run('Case of the Crimson Pulse'); game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.step('untap', 1); game.drain()
      expect(game.zone(1, 'handCards')).toContain('giant')
    })
  })

  describe('A2M Case of the Locked Hothouse', () => {
    it('an additional land play from the start; at seven lands it is solved and lets you look at and play from the top of your library', () => {
      const game = table(); game.run('Case of the Locked Hothouse')
      endStep(game); expect(solved(game, 'Case of the Locked Hothouse')).toBe(false)
      const statics = () => { refreshBattlefieldRuleEffects(game.seats, game.state); return getPlayerStatics(game.seats, game.state, 1) as any }
      expect(statics().additionalLandPlays).toBe(1)
      expect(statics().lookAtTopOfLibrary).toBe(false)
      expect(statics().topOfLibraryPlayFilters).toHaveLength(0)
      for (let index = 0; index < 6; index += 1) game.put(1, 'Forest', `land-${index}`)
      endStep(game); expect(solved(game, 'Case of the Locked Hothouse')).toBe(false)
      game.put(1, 'Forest', 'land-6')
      endStep(game); expect(solved(game, 'Case of the Locked Hothouse')).toBe(true)
      expect(statics().lookAtTopOfLibrary).toBe(true)
      expect(statics().topOfLibraryPlayFilters).toHaveLength(1)
      expect(statics().additionalLandPlays).toBe(1)
    })
  })

  describe('A2M Case of the Shattered Pact', () => {
    it('searches for a basic land; solved with five colors among your permanents; then gives a creature flying, double strike and vigilance at your combat', () => {
      const game = table(); game.put(1, 'Forest', 'forest', 'mainDeck')
      const entered = game.run('Case of the Shattered Pact', {}, {}, ['forest']); expect(entered.ok, entered.error).toBe(true)
      expect(game.zone(1, 'handCards')).toContain('forest')
      for (const [name, id] of [['Llanowar Elves', 'g'], ['Hill Giant', 'r'], ['Serra Angel', 'w'], ['Vampire Nighthawk', 'b']] as const) game.put(1, name, id)
      endStep(game); expect(solved(game, 'Case of the Shattered Pact')).toBe(false)
      // not solved: the combat trigger isn't there
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }]); game.drain()
      expect(game.view(game.find('g')).keywords ?? []).not.toContain('Double strike')
      game.put(1, 'Mulldrifter', 'u')
      endStep(game); expect(solved(game, 'Case of the Shattered Pact')).toBe(true)
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }]); game.drain(['g'])
      expect(game.view(game.find('g')).keywords).toEqual(expect.arrayContaining(['Flying', 'Double strike', 'Vigilance']))
    })
  })

  describe('A2M Case of the Stashed Skeleton', () => {
    it('creates a suspected 2/1 Skeleton; solved once you control no suspected Skeleton; then sacrifice it to tutor, as a sorcery', () => {
      const game = table()
      const entered = game.run('Case of the Stashed Skeleton'); expect(entered.ok, entered.error).toBe(true)
      const skeleton = game.tokens(1, 'Skeleton')[0]
      expect(skeleton).toBeTruthy()
      expect(game.view(skeleton).keywords).toEqual(expect.arrayContaining(['Menace']))
      endStep(game); expect(solved(game, 'Case of the Stashed Skeleton')).toBe(false)
      game.kill(skeleton.id)
      endStep(game); expect(solved(game, 'Case of the Stashed Skeleton')).toBe(true)
      game.state.step = 'precombatMain'; game.state.stack = []
      const result = game.activate(ID('Case of the Stashed Skeleton'), { index: 0 }); expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain(ID('Case of the Stashed Skeleton'))
      expect(game.seats[0].handCards.length).toBe(1)
    })
    it("the tutor isn't there while the Case is unsolved", () => {
      const game = table(); game.run('Case of the Stashed Skeleton')
      game.state.step = 'precombatMain'; game.state.stack = []
      expect(game.activate(ID('Case of the Stashed Skeleton'), { index: 0 }).ok).toBe(false)
    })
  })

  describe('A2M Case of the Uneaten Feast', () => {
    it('gains 1 life when a creature enters; solved after 5 life this turn; then sacrifice it so creature cards in your graveyard can be cast', () => {
      const game = table(); game.run('Case of the Uneaten Feast')
      const life = game.seats[0].lifeTotal
      game.enter('Grizzly Bears', 'bears'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life + 1)
      endStep(game); expect(solved(game, 'Case of the Uneaten Feast')).toBe(false)
      game.run("Angel's Mercy")
      endStep(game); expect(solved(game, 'Case of the Uneaten Feast')).toBe(true)
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      const result = game.activate(ID('Case of the Uneaten Feast'), { index: 0 }); expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.find(ID('Case of the Uneaten Feast'))).toBeFalsy()
      expect(game.seats[0].graveyardCards.find((card: any) => card.id === 'giant').graveyardCastPermission).toBeTruthy()
    })
  })

  describe('A2M Case of the Gateway Express', () => {
    it('each creature you control deals 1 damage to the target; solved when three creatures attacked this turn; then +1/+0 for your creatures', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b'); game.put(2, 'Grizzly Bears', 'theirs')
      const entered = game.run('Case of the Gateway Express', {}, {}, ['theirs']); expect(entered.ok, entered.error).toBe(true)
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      endStep(game); expect(solved(game, 'Case of the Gateway Express')).toBe(false)
      game.state.attackedCreatureEntriesThisTurn = [{ seatId: 1, cardId: 'a' }, { seatId: 1, cardId: 'b' }]
      endStep(game); expect(solved(game, 'Case of the Gateway Express')).toBe(false)
      game.state.attackedCreatureEntriesThisTurn.push({ seatId: 2, cardId: 'theirs' })
      endStep(game); expect(solved(game, 'Case of the Gateway Express')).toBe(true)
      expect(game.view(game.find('a')).power).toBe(3)
    })
    it('only a creature you do not control can be chosen', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'a'); game.put(2, 'Grizzly Bears', 'theirs'); game.put(2, 'Hill Giant', 'giant')
      const cast = game.castRaw(1, 'Case of the Gateway Express', 'case', {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve()
      const options = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
      expect(options.sort()).toEqual(['giant', 'theirs'])
    })
  })
})

describe("a2n-sagas", () => {
  // A2N (round 34): The Princess Takes Flight, Fall of the Thran.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['The Princess Takes Flight', 'Fall of the Thran', 'Kiora Bests the Sea God', 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island']) })
  const lore = (game: any, id: string) => game.find(id).counters?.lore ?? game.find(id).loreCounters ?? 0
  const chapter = (game: any, answers: any[] = []) => { game.step('draw'); game.drain(answers) }
  const lands = (game: any, seatId: number) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => /\bLand\b/.test(card.type_line)).length

  describe('A2N The Princess Takes Flight', () => {
    const id = 'The Princess Takes Flight-spell'
    it('exiles a creature (I), pumps one of yours (II), and returns the exiled card under its owner\'s control (III)', () => {
      const game = familyTable(cards) as any; game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears')
      game.run('The Princess Takes Flight', {}, {}, [['giant']])
      expect(lore(game, id)).toBe(1)
      expect(game.zone(2, 'exileCards')).toContain('giant')
      chapter(game, ['bears'])
      expect([game.view(game.find('bears')).power, game.view(game.find('bears')).toughness]).toEqual([4, 4])
      expect(game.view(game.find('bears')).keywords).toContain('Flying')
      chapter(game)
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
      expect(game.zone(2, 'exileCards')).not.toContain('giant')
    })
    it('chapter I may exile nothing, and then chapter III returns nothing', () => {
      const game = familyTable(cards) as any; game.put(2, 'Hill Giant', 'giant')
      game.run('The Princess Takes Flight', {}, {}, [[]])
      expect(game.zone(2, 'exileCards')).not.toContain('giant')
      chapter(game); chapter(game)
      expect(game.zone(2, 'battlefieldCards')).toEqual(['giant'])
    })
  })

  describe('A2N Fall of the Thran', () => {
    const id = 'Fall of the Thran-spell'
    it('destroys all lands (I), then each player returns two land cards from their graveyard (II and III)', () => {
      const game = familyTable(cards) as any
      for (const seatId of [1, 2]) { for (let index = 0; index < 3; index += 1) game.put(seatId, 'Forest', `f${seatId}-${index}`) }
      game.run('Fall of the Thran')
      expect(lands(game, 1)).toBe(0); expect(lands(game, 2)).toBe(0)
      expect(game.zone(1, 'graveyardCards').filter((card: string) => card.startsWith('f1')).length).toBe(3)
      chapter(game)
      expect(game.seats[1].battlefieldCards.map((card: any) => card.id).sort()).toEqual(['f2-0', 'f2-1'])
      expect(lands(game, 1)).toBe(2); expect(lands(game, 2)).toBe(2)
      chapter(game)
      expect(lands(game, 1)).toBe(3); expect(lands(game, 2)).toBe(3)
      expect(game.find(id)).toBeFalsy() // sacrificed after chapter III
    })
    it('a player with one land card in their graveyard returns just that one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'f1-0'); game.put(2, 'Forest', 'f2-0'); game.put(2, 'Forest', 'f2-1')
      game.run('Fall of the Thran')
      chapter(game)
      expect(lands(game, 1)).toBe(1); expect(lands(game, 2)).toBe(2)
    })
  })

  describe('A2N Kiora Bests the Sea God', () => {
    const id = 'Kiora Bests the Sea God-spell'
    it('creates an 8/8 hexproof Kraken (I), taps down an opponent\'s nonland permanents (II), gains control of a permanent of theirs and untaps it (III)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Forest', 'forest')
      game.run('Kiora Bests the Sea God')
      const kraken = game.tokens(1, 'Kraken')
      expect(kraken).toHaveLength(1)
      expect([game.view(kraken[0]).power, game.view(kraken[0]).toughness]).toEqual([8, 8])
      expect(game.view(kraken[0]).keywords).toContain('Hexproof')
      chapter(game, [2])
      expect(game.find('bears').rotation).toBe(90); expect(game.find('ring').rotation).toBe(90)
      expect(game.find('forest').rotation ?? 0).not.toBe(90)
      expect(game.find('bears').doesNotUntapNextTurn).toBe(true); expect(game.find('ring').doesNotUntapNextTurn).toBe(true)
      expect(game.find('forest').doesNotUntapNextTurn).toBeFalsy()
      game.find('bears').rotation = 90
      chapter(game, ['bears'])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.find('bears').rotation ?? 0).not.toBe(90)
      expect(game.find(id)).toBeFalsy()
    })
  })
})

describe("a2o-auras", () => {
  // A2O (round 34): Necrogen Communion, Cloak of Invisibility.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Necrogen Communion', 'Cloak of Invisibility', 'Grizzly Bears', 'Hill Giant', 'Wall of Wood']) })
  const table = () => familyTable(cards) as any

  describe('A2O Necrogen Communion', () => {
    it('gives toxic 2 to your creature (2 poison counters when it deals combat damage to a player)', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears')
      game.run('Necrogen Communion', { targetCardId: 'bears' })
      expect(game.find('Necrogen Communion-spell').attachedToCardId).toBe('bears')
      game.attack('bears'); game.dealCombatDamage(); game.drain()
      expect(game.seats[1].poisonCounters).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it("can't enchant a creature you don't control", () => {
      const game = table(); game.put(2, 'Hill Giant', 'giant')
      expect(game.castRaw(1, 'Necrogen Communion', 'aura', { targetCardId: 'giant' }).ok).toBe(false)
    })
    it('returns the creature to the battlefield under your control when it dies', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Necrogen Communion', { targetCardId: 'bears' })
      game.kill('bears'); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.zone(1, 'graveyardCards')).not.toContain('bears')
    })
  })

  describe('A2O Cloak of Invisibility', () => {
    it("can't be blocked except by Walls", () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Wall of Wood', 'wall')
      game.run('Cloak of Invisibility', { targetCardId: 'bears' })
      game.attack('bears'); game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, 'giant', 'bears') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'wall', 'bears') as any).ok).toBe(true)
    })
    it('gives the enchanted creature phasing', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Cloak of Invisibility', { targetCardId: 'bears' })
      expect(game.view(game.find('bears')).keywords).toContain('Phasing')
    })
  })
})

describe("a3a-copies-for-players", () => {
  // A3A: token copies created under another player's control (Life of the Party, Fractured Identity, Tempt with Reflections).
  const NAMES = ['Life of the Party', 'Fractured Identity', 'Tempt with Reflections', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Forest', 'Parallel Evolution']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A3A Life of the Party', () => {
    it('gives each opponent a goaded token copy when it enters', () => {
      const game = familyTable(cards) as any
      game.enter('Life of the Party', 'party'); game.drain()
      for (const seatId of [2, 3].filter((id) => game.seats[id - 1])) {
        const copies = game.tokens(seatId, 'Life of the Party')
        expect(copies).toHaveLength(1)
        expect(game.view(copies[0]).goadedBySeatIds).toEqual([1])
      }
      expect(game.tokens(1, 'Life of the Party')).toHaveLength(0)
    })
    it('gets +X/+0 for the creatures you control when it attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Life of the Party', 'party'); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b')
      const before = Number(game.view(game.find('party')).power)
      game.attack('party'); game.drain()
      expect(Number(game.view(game.find('party')).power)).toBe(before + 3)
    })
    it('does nothing for a token', () => {
      const game = familyTable(cards) as any
      const card = game.put(1, 'Life of the Party', 'party'); card.isToken = true
      game.trigger([{ type: 'permanent-entered', cardId: 'party', seatId: 1, ownerSeatId: 1, cardName: 'Life of the Party', typeLine: card.type_line, sourceZone: 'hand' }])
      game.drain()
      expect(game.tokens(2, 'Life of the Party')).toHaveLength(0)
    })
  })

  describe('A3A Fractured Identity', () => {
    it('exiles the permanent and gives each other player a copy', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.run('Fractured Identity', { targetCardId: 'giant' })
      expect(game.zone(2, 'battlefieldCards')).not.toContain('giant')
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(1)
      expect(game.tokens(2, 'Hill Giant')).toHaveLength(0)
    })
    it('gives the caster nothing back for its own permanent but a copy to the others', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'ring')
      game.run('Fractured Identity', { targetCardId: 'ring' })
      expect(game.tokens(1, 'Sol Ring')).toHaveLength(0)
      expect(game.tokens(2, 'Sol Ring')).toHaveLength(1)
    })
    it('cannot target a land', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Forest', 'forest')
      const result = game.cast('Fractured Identity', { targetCardId: 'forest' })
      expect(result.ok).toBe(false)
    })
  })

  describe('A3A Tempt with Reflections', () => {
    it('makes a copy for you and for each opponent who accepts, and one more for you each', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Tempt with Reflections', { targetCardId: 'bears' }, {}, ['yes'])
      expect(game.tokens(2, 'Grizzly Bears')).toHaveLength(1)
      const opponents = 1
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(1 + opponents)
    })
    it('makes only your copy when the opponents decline', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Tempt with Reflections', { targetCardId: 'bears' }, {}, ['no'])
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(1)
      expect(game.tokens(2, 'Grizzly Bears')).toHaveLength(0)
    })
    it('cannot target an opponent\'s creature', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.cast('Tempt with Reflections', { targetCardId: 'theirs' }).ok).toBe(false)
    })
  })

  describe('A3A Parallel Evolution', () => {
    it('gives each creature token\'s controller a copy, and none for nontokens', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'nontoken')
      const mine = game.put(1, 'Grizzly Bears', 'mine'); mine.isToken = true
      const theirs = game.put(2, 'Hill Giant', 'theirs'); theirs.isToken = true
      game.run('Parallel Evolution')
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(2)
      expect(game.tokens(2, 'Hill Giant')).toHaveLength(2)
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(0)
    })
  })
})

describe("a3b-base-power-toughness", () => {
  // A3B: the base power and toughness filter (Duskana, the Rage Mother; Bess, Soul Nourisher).
  const NAMES = ['Duskana, the Rage Mother', 'Bess, Soul Nourisher', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Giant Growth']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const power = (game: any, id: string) => Number(game.view(game.find(id)).power)

  describe('A3B base power and toughness', () => {
    it('Duskana draws for each of your 2/2s when it enters and pumps a 2/2 that attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      const hand = game.seats[0].handCards.length
      game.enter('Duskana, the Rage Mother', 'duskana'); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      game.attack('bears', 'giant'); game.drain()
      expect(power(game, 'bears')).toBe(5)
      expect(power(game, 'giant')).toBe(3)
    })
    it('does not count a base 1/1 that has a +1/+1 counter (current 2/2)', () => {
      const game = familyTable(cards) as any
      const elf = game.put(1, 'Llanowar Elves', 'elf'); elf.plusOneCounters = 1; elf.showPlusOneCounters = true
      const hand = game.seats[0].handCards.length
      game.enter('Duskana, the Rage Mother', 'duskana'); game.drain()
      expect(power(game, 'elf')).toBe(2)
      expect(game.seats[0].handCards.length).toBe(hand)
    })
    it('Bess grows when another base 1/1 enters and pumps the base 1/1s when it attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bess, Soul Nourisher', 'bess'); game.put(1, 'Llanowar Elves', 'elf')
      game.enter('Llanowar Elves', 'elf2'); game.drain()
      expect(game.find('bess').plusOneCounters).toBe(1)
      game.enter('Grizzly Bears', 'bears'); game.drain()
      expect(game.find('bess').plusOneCounters).toBe(1)
      game.attack('bess'); game.drain()
      expect(power(game, 'elf')).toBe(2)
      expect(power(game, 'elf2')).toBe(2)
      expect(power(game, 'bears')).toBe(2)
    })
  })
})

describe("a3c-flood-counters", () => {
  // A3C: a flood counter that adds Island to the land's types (Aquitect's Will, Xolatoyac, the Smiling Flood).
  const NAMES = ["Aquitect's Will", 'Xolatoyac, the Smiling Flood', 'Forest', 'Island', 'Grizzly Bears', 'Merfolk Looter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const types = (game: any, id: string) => game.view(game.find(id)).typeLine

  describe('A3C flood counters', () => {
    it("Aquitect's Will makes a Forest a Forest Island and draws with a Merfolk", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'forest'); game.put(1, 'Merfolk Looter', 'looter')
      const hand = game.seats[0].handCards.length
      game.run("Aquitect's Will", { targetCardId: 'forest' })
      expect(types(game, 'forest')).toMatch(/Forest/)
      expect(types(game, 'forest')).toMatch(/Island/)
      expect(game.find('forest').floodCounters).toBe(1)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('draws nothing without a Merfolk, and cannot target a creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'forest'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast("Aquitect's Will", { targetCardId: 'bears' }).ok).toBe(false)
      const hand = game.seats[0].handCards.length
      game.run("Aquitect's Will", { targetCardId: 'forest' })
      expect(game.seats[0].handCards.length).toBe(hand)
    })
    it('Xolatoyac floods a land when it enters and when it attacks, and untaps permanents with counters at your end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'forest'); game.put(1, 'Grizzly Bears', 'bears')
      game.enter('Xolatoyac, the Smiling Flood', 'xola'); game.drain()
      expect(game.find('forest').floodCounters).toBe(1)
      expect(types(game, 'forest')).toMatch(/Island/)
      game.find('xola').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = (game.state.cardsEnteredOrChangedControlThisTurn ?? []).filter((entry: string) => entry !== 'xola')
      game.attack('xola'); game.drain()
      expect(game.find('forest').floodCounters).toBe(2)
      const bears = game.find('bears'); bears.plusOneCounters = 1; bears.rotation = 90
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain()
      expect(game.find('bears').rotation).toBe(0)
      const idle = game.put(1, 'Grizzly Bears', 'idle'); idle.rotation = 90
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }]); game.drain()
      expect(game.find('idle').rotation).toBe(90)
    })
  })
})

describe("a3d-choose-up-to-one", () => {
  // A3D: "choose up to one" on a triggered ability (Sawblade Slinger).
  const NAMES = ['Sawblade Slinger', 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Walking Corpse']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const labels = (game: any) => game.offered()

  describe('A3D choose up to one', () => {
    it('Sawblade Slinger destroys an opponent artifact when that mode is chosen', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring')
      game.enter('Sawblade Slinger', 'slinger')
      expect(game.choice()).toBeTruthy()
      expect(labels(game).length).toBe(2)
      game.drain(['0', 'ring'])
      expect(game.zone(2, 'battlefieldCards')).not.toContain('ring')
    })
    it('Sawblade Slinger fights a Zombie when that mode is chosen', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Walking Corpse', 'zombie')
      game.enter('Sawblade Slinger', 'slinger')
      game.drain(['1', 'zombie'])
      expect(game.zone(2, 'graveyardCards')).toContain('zombie')
    })
    it('does nothing when no mode is chosen', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Walking Corpse', 'zombie')
      game.enter('Sawblade Slinger', 'slinger')
      game.drain(['2'])
      expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['ring', 'zombie']))
    })
    it('does not offer a mode without a legal target', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.enter('Sawblade Slinger', 'slinger')
      game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
    })
  })
})

describe("a3e-library-third-from-top", () => {
  // A3E: a permanent put into its owner's library third from the top (Shattered Ego, Borborygmos and Fblthp).
  const NAMES = ['Shattered Ego', 'Borborygmos and Fblthp', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const library = (game: any, seat: number) => game.seats[seat - 1].mainDeck.map((card: any) => card.id)

  describe('A3E library third from the top', () => {
    it('Shattered Ego gives -3/-0 and puts the creature third from the top of its owner\'s library', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      const aura = game.put(1, 'Shattered Ego', 'ego'); aura.attachedToCardId = 'giant'
      expect(Number(game.view(game.find('giant')).power)).toBe(0)
      const before = library(game, 2)
      game.act('ego', { index: 0 })
      expect(game.zone(2, 'battlefieldCards')).not.toContain('giant')
      const after = library(game, 2)
      expect(after.length).toBe(before.length + 1)
      expect(after[after.length - 3]).toBe('giant')
    })
    it('Borborygmos draws, discards lands and deals twice that much damage', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Forest', 'f1', 'handCards'); game.put(1, 'Island', 'f2', 'handCards'); game.put(1, 'Grizzly Bears', 'keep', 'handCards')
      game.enter('Borborygmos and Fblthp', 'bf')
      game.drain([['f1', 'f2'], 'giant'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['f1', 'f2']))
      expect(game.zone(1, 'handCards')).toContain('keep')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('Borborygmos deals no damage when no land is discarded, and returns itself third from the top', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.enter('Borborygmos and Fblthp', 'bf')
      game.drain([[]])
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
      const before = library(game, 1)
      game.act('bf', { index: 0 })
      expect(game.zone(1, 'battlefieldCards')).not.toContain('bf')
      const after = library(game, 1)
      expect(after[after.length - 3]).toBe('bf')
      expect(after.length).toBe(before.length + 1)
    })
  })
})
