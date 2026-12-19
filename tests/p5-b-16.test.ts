// Consolidated test suite (21 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { activateLandAbility, createRulesRuntimeState, castSpell, activateKeywordAbility } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilities, refreshBattlefieldRuleEffects, getCardSpellDefinition, getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility as __imp_activateLandAbility_1 } from '../server/rules-stack.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { attackPlaneswalkerAs } from './support/combat-table'

describe("b4a-mana-restrictions", () => {
  const NAMES = [
    'Endrider Catalyzer', 'Hired Hexblade', 'Marut', 'Geosurge', 'Cormela, Glamour Thief', 'Nix', 'Induce Paranoia',
    'Price of Loyalty', 'Troyan, Gutsy Explorer',
    'Grizzly Bears', 'Lightning Bolt', 'Ornithopter', 'Island', 'Swamp', 'Craw Wurm', 'Blaze', 'Shock', 'Murder', 'Raging Goblin',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const zero = (seat: any) => {
    for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
    seat.restrictedManaCounters = {}
    seat.landManaProvenance = []
  }
  function treasure(game: any, seatId: number, id: string) {
    game.seats[seatId - 1].battlefieldCards.push({ id, name: 'Treasure', type_line: 'Token Artifact — Treasure',
      oracle_text: '{T}, Sacrifice this token: Add one mana of any color.', colors: [], keywords: [], isToken: true,
      ownerSeatId: seatId, rotation: 0, damageMarked: 0, enteredTurnNumber: 0 })
  }
  // Activates without refilling the mana pool.
  function raw(game: any, cardId: string, index = 0, color?: string, seatId = 1) {
    const done = activateLandAbility(game.seats, game.state, seatId, cardId, index, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, color) as any
    if (done.ok) game.drain()
    return done
  }
  const power = (game: any, id: string) => deriveCardCharacteristics(game.find(id), game.state.continuousEffects ?? [], game.seats, game.state).power
  const crack = (game: any, id: string, color: string) => {
    const done = raw(game, id, 0, color)
    expect(done.ok, done.error).toBe(true)
  }
  const deck = (game: any, seatId: number, count: number) => {
    for (let index = 0; index < count; index += 1) game.put(seatId, 'Island', `lib-${seatId}-${index}`, 'mainDeck')
  }

  describe('B4A Endrider Catalyzer', () => {
    it('Max speed — {T}: Add {R}{R} only at speed 4', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Endrider Catalyzer', 'cat')
      zero(game.seats[0])
      game.seats[0].speed = 3
      expect(raw(game, 'cat').ok).toBe(false)
      expect(game.seats[0].manaCounters.red).toBe(0)
      game.seats[0].speed = 4
      const done = raw(game, 'cat')
      expect(done.ok, done.error).toBe(true)
      expect(game.seats[0].manaCounters.red).toBe(2)
    })
  })

  describe('B4A Treasure mana spent', () => {
    it('Hired Hexblade draws and loses 1 life only when Treasure mana was spent', () => {
      const game = familyTable(cards) as any
      deck(game, 1, 3)
      zero(game.seats[0])
      game.seats[0].manaCounters.black = 2
      ok(game.castRaw(1, 'Hired Hexblade', 'hex-1'))
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].lifeTotal).toBe(20)
      zero(game.seats[0])
      game.seats[0].manaCounters.black = 1
      treasure(game, 1, 'tr-1')
      crack(game, 'tr-1', 'black')
      ok(game.castRaw(1, 'Hired Hexblade', 'hex-2'))
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].lifeTotal).toBe(19)
    })

    it('Marut creates a Treasure for each mana from a Treasure spent (two), none without', () => {
      const game = familyTable(cards) as any
      zero(game.seats[0])
      game.seats[0].manaCounters.colorless = 8
      ok(game.castRaw(1, 'Marut', 'marut-1'))
      game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(0)
      zero(game.seats[0])
      game.seats[0].manaCounters.colorless = 6
      treasure(game, 1, 'tr-a'); treasure(game, 1, 'tr-b')
      crack(game, 'tr-a', 'red'); crack(game, 'tr-b', 'green')
      ok(game.castRaw(1, 'Marut', 'marut-2'))
      game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(2)
    })

    it('Price of Loyalty: control, untap, haste; +2/+0 only with Treasure mana', () => {
      const game = familyTable(cards) as any
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      bears.rotation = 90
      zero(game.seats[0])
      game.seats[0].manaCounters.red = 3
      ok(game.castRaw(1, 'Price of Loyalty', 'pol-1', { targetCardId: 'bears' }))
      game.drain()
      expect(game.seatOf('bears')).toBe(1)
      expect(game.find('bears').rotation).toBe(0)
      expect(power(game, 'bears')).toBe(2)
      const other = game.put(2, 'Grizzly Bears', 'bears-2')
      zero(game.seats[0])
      game.seats[0].manaCounters.red = 2
      treasure(game, 1, 'tr-1')
      crack(game, 'tr-1', 'red')
      ok(game.castRaw(1, 'Price of Loyalty', 'pol-2', { targetCardId: 'bears-2' }))
      game.drain()
      expect(game.seatOf('bears-2')).toBe(1)
      expect(power(game, 'bears-2')).toBe(4)
      expect(other.id).toBe('bears-2')
    })
  })

  describe('B4A spend restrictions', () => {
    it('Geosurge adds seven {R} that only artifact or creature spells may spend', () => {
      const game = familyTable(cards) as any
      zero(game.seats[0])
      game.seats[0].manaCounters.red = 4
      ok(game.castRaw(1, 'Geosurge', 'geo'))
      game.drain()
      expect(Object.values(game.seats[0].restrictedManaCounters).map((pool: any) => pool.red)).toEqual([7])
      expect(game.castRaw(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(false)
      ok(game.castRaw(1, 'Ornithopter', 'thopter'))
      game.drain()
      ok(game.castRaw(1, 'Raging Goblin', 'goblin'))
      game.drain()
      expect(Object.values(game.seats[0].restrictedManaCounters).map((pool: any) => pool.red)).toEqual([6])
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['thopter', 'goblin']))
    })

    it('Cormela adds {U}{B}{R} for {1}: instants and sorceries only; dies returns an instant or sorcery', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Cormela, Glamour Thief', 'cormela')
      zero(game.seats[0])
      expect(raw(game, 'cormela').ok).toBe(false)
      game.seats[0].manaCounters.colorless = 1
      const done = raw(game, 'cormela')
      expect(done.ok, done.error).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      expect(game.seats[0].restrictedManaCounters['instant-or-sorcery']).toMatchObject({ blue: 1, black: 1, red: 1 })
      expect(game.castRaw(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      ok(game.castRaw(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'graveyardCards')).toContain('bolt')
      game.kill('cormela')
      game.drain([['bolt']])
      expect(game.zone(1, 'handCards')).toContain('bolt')
    })

    it('Cormela\'s dies trigger may return nothing (up to one)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Cormela, Glamour Thief', 'cormela')
      game.put(1, 'Shock', 'shock', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.kill('cormela')
      expect(game.offered()).toEqual(['shock'])
      game.drain([[]])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['shock', 'bears', 'cormela']))
    })

    it('Troyan: {G}{U} only for mana value 5+ or {X} spells; loots', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Troyan, Gutsy Explorer', 'troyan')
      zero(game.seats[0])
      expect(raw(game, 'troyan').ok).toBe(true)
      expect(game.seats[0].restrictedManaCounters['mv5-or-x']).toMatchObject({ green: 1, blue: 1 })
      game.seats[0].manaCounters.green = 1
      expect(game.castRaw(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      game.seats[0].manaCounters.colorless = 3
      ok(game.castRaw(1, 'Craw Wurm', 'wurm'))
      expect(game.seats[0].restrictedManaCounters['mv5-or-x']).toMatchObject({ green: 0, blue: 0 })
      const second = familyTable(cards) as any
      second.put(1, 'Troyan, Gutsy Explorer', 'troyan')
      zero(second.seats[0])
      expect(raw(second, 'troyan').ok).toBe(true)
      second.seats[0].manaCounters.red = 1
      ok(second.castRaw(1, 'Blaze', 'fireball', { targetSeatId: 2 }, { xValue: 2 }))
      second.drain()
      expect(second.seats[1].lifeTotal).toBe(18)
      // {U}, {T}: draw, then discard.
      const third = familyTable(cards) as any
      third.put(1, 'Troyan, Gutsy Explorer', 'troyan')
      deck(third, 1, 2)
      third.put(1, 'Shock', 'shock', 'handCards')
      third.act('troyan', { index: 1 }, ['shock'])
      expect(third.zone(1, 'graveyardCards')).toContain('shock')
      expect(third.seats[0].handCards).toHaveLength(1)
    })
  })

  describe('B4A mana spent on a spell', () => {
    it('Nix counters a spell no mana was spent on, not one cast with mana', () => {
      const game = familyTable(cards) as any
      zero(game.seats[0])
      ok(game.castRaw(1, 'Ornithopter', 'thopter'))
      const thopter = game.state.stack.at(-1).id
      game.seats[0].manaCounters.blue = 1
      ok(game.castRaw(1, 'Nix', 'nix', { targetStackObjectId: thopter, stackObjectId: thopter }))
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('thopter')
      game.seats[0].manaCounters.green = 2
      ok(game.castRaw(1, 'Grizzly Bears', 'bears'))
      const bears = game.state.stack.at(-1).id; console.log('STACK', JSON.stringify(game.state.stack.map((s: any) => [s.id, s.kind, s.sourceCardId])))
      game.seats[0].manaCounters.blue = 1
      const nix2 = game.castRaw(1, 'Nix', 'nix-2', { targetStackObjectId: bears, stackObjectId: bears }); expect(nix2.ok, nix2.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
    })

    it('Induce Paranoia mills the controller X (the spell\'s mana value) only if {B} was spent', () => {
      const game = familyTable(cards) as any
      deck(game, 2, 5)
      const library = game.zone(2, 'mainDeck').length
      zero(game.seats[0])
      game.seats[0].manaCounters.blue = 4
      game.put(1, 'Grizzly Bears', 'mine')
      ok(game.castRaw(2, 'Murder', 'murder', { targetCardId: 'mine' }))
      ok(game.castRaw(1, 'Induce Paranoia', 'ip-1', { targetStackObjectId: game.state.stack.at(-1).id, stackObjectId: game.state.stack.at(-1).id }))
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(['murder'])
      expect(game.zone(2, 'mainDeck')).toHaveLength(library)
      zero(game.seats[0])
      game.seats[0].manaCounters.blue = 2
      game.seats[0].manaCounters.black = 2
      ok(game.castRaw(2, 'Murder', 'murder-2', { targetCardId: 'mine' }))
      const ip2 = game.castRaw(1, 'Induce Paranoia', 'ip-2', { targetStackObjectId: game.state.stack.at(-1).id, stackObjectId: game.state.stack.at(-1).id }); expect(ip2.ok, ip2.error).toBe(true)
      game.drain()
      // Murder has mana value 3: its controller mills three.
      expect(game.zone(2, 'graveyardCards')).toHaveLength(5)
      expect(game.zone(2, 'mainDeck')).toHaveLength(library - 3)
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
    })
  })
})

describe("b4a-static-affected-sets", () => {
  const activateLandAbility = __imp_activateLandAbility_1
  // B4A: statics that affect Aura-enchanted lands and creature sets named by a filter:
  // "Enchanted land has '{T}: ...'" (Caustic Tar), "Creatures without flying can't attack" (Moat),
  // "Black creatures can't attack or block" (Light of Day), "Each untapped creature you control gets
  // +0/+2 as long as it's not attacking" (Arcades Sabboth), "Creatures that are enchanted can't attack
  // or block" (Song of Serenity).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Caustic Tar', 'Moat', 'Light of Day', 'Arcades Sabboth', 'Song of Serenity',
      'Forest', 'Grizzly Bears', 'Wind Drake', 'Walking Corpse', 'Hill Giant', 'Holy Strength'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
    const put = (seatId: number, name: string, id: string, attachedToCardId?: string) => {
      const card: any = copy(name, id, seatId)
      if (attachedToCardId) card.attachedToCardId = attachedToCardId
      seats[seatId - 1].battlefieldCards.push(card)
      refreshBattlefieldRuleEffects(seats, state)
      return card
    }
    const attacks = (id: string) => (declareAttacker(seats, state, 1, id, 2) as any).ok
    const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return { seats, state, put, attacks, characteristics }
  }

  describe('Aura grants to the enchanted land', () => {
    it('Caustic Tar: the enchanted Forest taps for "target player loses 3 life"; a bare Forest has no ability', () => {
      const game = table()
      const forest = game.put(1, 'Forest', 'forest')
      const bare = game.put(1, 'Forest', 'bare')
      game.put(1, 'Caustic Tar', 'aura', 'forest')
      expect(getCardActivatedAbilities(bare, game.seats)).toHaveLength(0)
      expect(getCardActivatedAbilities(forest, game.seats).length).toBeGreaterThan(0)
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'forest', 0, undefined, undefined, 2)
      expect(activated.ok, activated.error).toBe(true)
      expect(forest.rotation).toBe(90)
      while (game.state.stack.length) expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })

  describe('creature sets named by a filter', () => {
    it('Moat: a creature without flying can\'t attack, a flier can; without Moat both can', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Wind Drake', 'drake')
      game.put(2, 'Moat', 'moat')
      expect(game.attacks('bears')).toBe(false)
      expect(game.attacks('drake')).toBe(true)
      const control = table()
      control.put(1, 'Grizzly Bears', 'bears')
      expect(control.attacks('bears')).toBe(true)
    })

    it('Light of Day: a black creature can\'t attack, a green one can', () => {
      const game = table()
      game.put(1, 'Walking Corpse', 'corpse')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Light of Day', 'light')
      expect(game.attacks('corpse')).toBe(false)
      expect(game.attacks('bears')).toBe(true)
    })

    it('Arcades Sabboth: an untapped creature gets +0/+2, a tapped or attacking one does not', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const giant = game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Arcades Sabboth', 'arcades')
      expect(game.characteristics(bears)).toMatchObject({ power: 2, toughness: 4 })
      giant.rotation = 90
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.characteristics(giant)).toMatchObject({ power: 3, toughness: 3 })
      // Attacking: bears attacks (and taps), so it loses the bonus.
      expect(game.attacks('bears')).toBe(true)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.characteristics(bears)).toMatchObject({ power: 2, toughness: 2 })
    })

    it('Song of Serenity: an enchanted creature can\'t attack, an unenchanted one can', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Song of Serenity', 'song')
      expect(game.attacks('bears')).toBe(true)
      game.put(2, 'Holy Strength', 'aura', 'bears')
      expect(game.attacks('bears')).toBe(false)
      expect(game.attacks('giant')).toBe(true)
    })
  })
})

describe("b4b-mana-ability-shapes", () => {
  const NAMES = [
    'Molt Tender', 'Twitching Doll', 'Vhal, Candlekeep Researcher', 'Karolina Dean, Runaway', 'Shang-Chi, Master of Kung Fu',
    'The Cabbage Merchant', 'Howlsquad Heavy', 'Troyan, Gutsy Explorer',
    'Grizzly Bears', 'Mind Stone', 'Shock', 'Island', 'Raging Goblin', 'Goblin Piker', 'Ornithopter',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const zero = (seat: any) => {
    for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
    seat.restrictedManaCounters = {}
    seat.landManaProvenance = []
  }
  function raw(game: any, cardId: string, index = 0, options: any = {}) {
    game.state.prioritySeatId = options.seatId ?? 1
    const done = activateLandAbility(game.seats, game.state, options.seatId ?? 1, cardId, index, options.targetCardId, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, options.color, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, options.costPayments) as any
    if (done.ok) { game.trigger(done.events ?? []); game.drain(options.answers ?? []) }
    return done
  }
  const deck = (game: any, seatId: number, count: number) => {
    for (let index = 0; index < count; index += 1) game.put(seatId, 'Island', `lib-${seatId}-${index}`, 'mainDeck')
  }
  const total = (seat: any) => Object.values(seat.manaCounters).reduce((sum: number, amount: any) => sum + amount, 0)

  describe('B4B Molt Tender', () => {
    it('mills a card; exiles a card from your graveyard for one mana of any color', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Molt Tender', 'molt')
      deck(game, 1, 2)
      zero(game.seats[0])
      expect(raw(game, 'molt', 1, { color: 'blue', costPayments: [{ cardIds: [] }] }).ok).toBe(false)
      ok(raw(game, 'molt', 0))
      const milled = game.zone(1, 'graveyardCards')
      expect(milled).toHaveLength(1)
      game.find('molt').rotation = 0
      ok(raw(game, 'molt', 1, { color: 'blue', costPayments: [{ cardIds: milled }] }))
      expect(game.seats[0].manaCounters.blue).toBe(1)
      expect(game.zone(1, 'exileCards')).toEqual(milled)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(0)
    })
  })

  describe('B4B Twitching Doll', () => {
    it('adds mana and puts a nest counter each time; sacrificing it makes a Spider for each counter (two)', () => {
      const game = familyTable(cards) as any
      const doll = game.put(1, 'Twitching Doll', 'doll')
      zero(game.seats[0])
      ok(raw(game, 'doll', 0, { color: 'green' }))
      expect(game.seats[0].manaCounters.green).toBe(1)
      expect(getCounterAmount(doll, 'nest')).toBe(1)
      doll.rotation = 0
      ok(raw(game, 'doll', 0, { color: 'red' }))
      expect(game.seats[0].manaCounters.red).toBe(1)
      expect(getCounterAmount(doll, 'nest')).toBe(2)
      doll.rotation = 0
      game.state.stack.push({ id: 'blocker', kind: 'spell', sourceCardId: 'x', controllerSeatId: 2 })
      expect(raw(game, 'doll', 1).ok).toBe(false)
      game.state.stack.pop()
      ok(raw(game, 'doll', 1))
      expect(game.tokens(1, 'Spider')).toHaveLength(2)
      expect(game.tokens(1, 'Spider')[0].keywords).toContain('Reach')
      expect(game.zone(1, 'graveyardCards')).toContain('doll')
    })
  })

  describe('B4B Vhal and Karolina: mana that can\'t be spent to cast spells from your hand', () => {
    it('Vhal adds {C} equal to its toughness; not for a spell from hand, fine for an ability', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vhal, Candlekeep Researcher', 'vhal')
      game.put(1, 'Mind Stone', 'stone')
      deck(game, 1, 2)
      zero(game.seats[0])
      ok(raw(game, 'vhal'))
      expect(game.seats[0].restrictedManaCounters['not-hand-spell'].colorless).toBe(3)
      expect(game.castRaw(1, 'Ornithopter', 'thopter').ok).toBe(true)
      expect(game.castRaw(1, 'Mind Stone', 'stone-2').ok).toBe(false)
      game.drain()
      ok(raw(game, 'stone', 1))
      expect(game.seats[0].restrictedManaCounters['not-hand-spell'].colorless).toBe(2)
      expect(game.seats[0].handCards.filter((card: any) => card.id.startsWith('lib-1-'))).toHaveLength(1)
    })

    it('Karolina adds {W}{U}{B}{R}{G} at the beginning of your first main phase, not for spells from hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Karolina Dean, Runaway', 'karolina')
      game.put(1, 'Shang-Chi, Master of Kung Fu', 'shang')
      zero(game.seats[0]); zero(game.seats[1])
      game.trigger([{ type: 'first-main-phase-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'first-main-phase-begins', seatId: 1 }])
      game.drain()
      expect(game.seats[0].restrictedManaCounters['not-hand-spell']).toMatchObject({ white: 1, blue: 1, black: 1, red: 1, green: 1 })
      expect(game.castRaw(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(false)
      expect(game.castRaw(1, 'Raging Goblin', 'goblin').ok).toBe(false)
    })
  })

  describe('B4B Shang-Chi', () => {
    it('two mana of one color for abilities of creature sources only; creatures\' abilities as though they had haste', () => {
      const game = familyTable(cards) as any
      const shang = game.put(1, 'Shang-Chi, Master of Kung Fu', 'shang')
      shang.enteredTurnNumber = game.state.turnNumber
      const troyan = game.put(1, 'Troyan, Gutsy Explorer', 'troyan')
      troyan.enteredTurnNumber = game.state.turnNumber
      game.put(1, 'Mind Stone', 'stone')
      deck(game, 1, 3)
      zero(game.seats[0])
      ok(raw(game, 'shang', 0, { color: 'blue' }))
      expect(game.seats[0].restrictedManaCounters['creature-ability'].blue).toBe(2)
      expect(raw(game, 'stone', 1).ok).toBe(false)
      expect(game.castRaw(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(false)
      game.put(1, 'Grizzly Bears', 'discard-me', 'handCards')
      ok(raw(game, 'troyan', 1, { answers: ['discard-me'] }))
      expect(game.seats[0].restrictedManaCounters['creature-ability'].blue).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toContain('discard-me')
    })
  })

  describe('B4B The Cabbage Merchant', () => {
    it('makes Food when an opponent casts a noncreature spell; two Foods tap for mana; sacrifices a Food when dealt combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Cabbage Merchant', 'cabbage')
      game.state.activeSeatId = 2
      game.state.step = 'precombatMain'
      const shock = game.castRaw(2, 'Shock', 'shock-1', { targetSeatId: 1 }); ok(shock)
      game.trigger(shock.events ?? []); game.drain()
      const piker = game.castRaw(2, 'Goblin Piker', 'piker'); ok(piker)
      game.trigger(piker.events ?? []); game.drain()
      expect(game.tokens(1, 'Food')).toHaveLength(1)
      const shock2 = game.castRaw(2, 'Shock', 'shock-2', { targetSeatId: 1 }); ok(shock2)
      game.trigger(shock2.events ?? []); game.drain()
      expect(game.tokens(1, 'Food')).toHaveLength(2)
      game.state.activeSeatId = 1
      zero(game.seats[0])
      const foods = game.tokens(1, 'Food').map((food: any) => food.id)
      ok(raw(game, 'cabbage', 0, { color: 'green', costPayments: [{ cardIds: foods }] }))
      expect(game.seats[0].manaCounters.green).toBe(1)
      expect(game.tokens(1, 'Food').every((food: any) => food.rotation === 90)).toBe(true)
      expect(raw(game, 'cabbage', 0, { color: 'green', costPayments: [{ cardIds: foods }] }).ok).toBe(false)
      // An attacking creature deals combat damage to you: sacrifice a Food token.
      game.state.activeSeatId = 2
      game.put(2, 'Grizzly Bears', 'attacker')
      game.attackAs(2, 'attacker')
      game.dealCombatDamage()
      game.drain()
      expect(game.tokens(1, 'Food')).toHaveLength(1)
    })
  })

  describe('B4B Howlsquad Heavy', () => {
    it('Max speed — {T}: Add {R} for each Goblin you control (two); not below max speed', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Howlsquad Heavy', 'heavy')
      game.put(1, 'Raging Goblin', 'goblin')
      game.put(1, 'Grizzly Bears', 'bears')
      zero(game.seats[0])
      game.seats[0].speed = 3
      expect(raw(game, 'heavy', 0).ok).toBe(false)
      game.seats[0].speed = 4
      ok(raw(game, 'heavy', 0))
      expect(game.seats[0].manaCounters.red).toBe(2)
      expect(total(game.seats[0])).toBe(2)
    })

    it('makes a Goblin token at the beginning of combat that must attack; other Goblins have haste', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Howlsquad Heavy', 'heavy')
      const piker = game.put(1, 'Goblin Piker', 'piker')
      piker.enteredTurnNumber = game.state.turnNumber
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain()
      const [token] = game.tokens(1, 'Goblin')
      expect(token.mustAttackTurnNumber).toBe(game.state.turnNumber)
      const keywords = (id: string) => deriveCardCharacteristics(game.find(id), game.state.continuousEffects ?? [], game.seats, game.state).keywords
      expect(keywords('piker')).toContain('Haste')
      expect(keywords(token.id)).toContain('Haste')
      expect(keywords('heavy')).not.toContain('Haste')
    })
  })
})

describe("b4b-self-conditional-statics", () => {
  // B4B: a creature's own statics under a condition: "As long as you control eight or more lands, this creature gets
  // +1/+0 and can't be blocked" (Vortex Runner), "... a Jace planeswalker" (Jace's Sentinel), "As long as this creature
  // is enchanted or equipped, it can attack as though it didn't have defender" (Novice Knight).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Vortex Runner', "Jace's Sentinel", 'Jace, the Mind Sculptor', 'Novice Knight',
      'Holy Strength', 'Island'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
    const put = (seatId: number, name: string, id: string, attachedToCardId?: string) => {
      const card: any = copy(name, id, seatId)
      if (attachedToCardId) card.attachedToCardId = attachedToCardId
      seats[seatId - 1].battlefieldCards.push(card)
      refreshBattlefieldRuleEffects(seats, state)
      return card
    }
    const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return { seats, state, put, characteristics, attacks: (id: string) => (declareAttacker(seats, state, 1, id, 2) as any).ok }
  }

  describe('conditional statics on the creature itself', () => {
    it('Vortex Runner: +1/+0 and unblockable only with eight lands', () => {
      const game = table()
      const runner = game.put(1, 'Vortex Runner', 'runner')
      for (let index = 0; index < 7; index += 1) game.put(1, 'Island', `island-${index}`)
      const basePower = game.characteristics(runner).power
      expect(game.characteristics(runner).keywords.map((keyword: string) => keyword.toLowerCase())).not.toContain("can't be blocked")
      game.put(1, 'Island', 'island-7')
      expect(game.characteristics(runner).power).toBe(basePower + 1)
      expect(game.characteristics(runner).keywords.map((keyword: string) => keyword.toLowerCase())).toContain("can't be blocked")
    })

    it("Jace's Sentinel: +1/+0 while you control a Jace planeswalker, not when only an opponent does", () => {
      const game = table()
      const sentinel = game.put(1, "Jace's Sentinel", 'sentinel')
      const basePower = game.characteristics(sentinel).power
      game.put(2, 'Jace, the Mind Sculptor', 'their-jace')
      expect(game.characteristics(sentinel).power).toBe(basePower)
      game.put(1, 'Jace, the Mind Sculptor', 'my-jace')
      expect(game.characteristics(sentinel).power).toBe(basePower + 1)
    })

    it('Novice Knight: defender stops it attacking until it is enchanted', () => {
      const game = table()
      game.put(1, 'Novice Knight', 'knight')
      expect(game.attacks('knight')).toBe(false)
      game.put(1, 'Holy Strength', 'aura', 'knight')
      expect(game.attacks('knight')).toBe(true)
    })
  })
})

describe("b4c-colors-among-and-activations", () => {
  const NAMES = ['Faeburrow Elder', 'Bloom Tender', 'Elrond, Moon-Reader', 'Grizzly Bears', 'Raging Goblin', 'Mind Stone', 'Island',
    'Troyan, Gutsy Explorer', 'Shock', 'Llanowar Elves', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const zero = (seat: any) => {
    for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
    seat.restrictedManaCounters = {}
  }
  function raw(game: any, cardId: string, index = 0, options: any = {}) {
    game.state.prioritySeatId = 1
    const done = activateLandAbility(game.seats, game.state, 1, cardId, index, options.targetCardId, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      options.targetCardIds) as any
    if (done.ok) { game.trigger(done.events ?? []); game.drain(options.answers ?? []) }
    return done
  }
  const stats = (game: any, id: string) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const view = deriveCardCharacteristics(game.find(id), game.state.continuousEffects ?? [], game.seats, game.state)
    return [view.power, view.toughness]
  }

  describe('B4C for each color among permanents you control', () => {
    it('Faeburrow Elder: +1/+1 per color and one mana of each color (two colors, then three)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Faeburrow Elder', 'elder')
      game.put(2, 'Raging Goblin', 'their-goblin')
      zero(game.seats[0])
      expect(stats(game, 'elder')).toEqual([2, 2])
      ok(raw(game, 'elder'))
      expect(game.seats[0].manaCounters).toMatchObject({ green: 1, white: 1, red: 0, blue: 0, black: 0 })
      game.put(1, 'Raging Goblin', 'goblin')
      expect(stats(game, 'elder')).toEqual([3, 3])
      game.find('elder').rotation = 0
      zero(game.seats[0])
      ok(raw(game, 'elder'))
      expect(game.seats[0].manaCounters).toMatchObject({ green: 1, white: 1, red: 1, blue: 0, black: 0 })
    })

    it('Bloom Tender adds nothing for colorless permanents and one per color otherwise', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bloom Tender', 'tender')
      game.put(1, 'Mind Stone', 'stone')
      game.put(1, 'Llanowar Elves', 'elves')
      zero(game.seats[0])
      ok(raw(game, 'tender'))
      expect(Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(1)
      expect(game.seats[0].manaCounters.green).toBe(1)
      game.put(1, 'Troyan, Gutsy Explorer', 'troyan')
      game.find('tender').rotation = 0
      zero(game.seats[0])
      ok(raw(game, 'tender'))
      expect(game.seats[0].manaCounters).toMatchObject({ green: 1, blue: 1, white: 0 })
    })
  })

  describe('B4C Elrond, Moon-Reader', () => {
    it('draws when you activate an ability of a creature, once each turn; not for a noncreature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Elrond, Moon-Reader', 'elrond')
      game.put(1, 'Mind Stone', 'stone')
      game.put(1, 'Llanowar Elves', 'elves')
      game.put(1, 'Bloom Tender', 'tender')
      for (let index = 0; index < 4; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      const hand = () => game.seats[0].handCards.length
      ok(raw(game, 'stone', 0))
      expect(hand()).toBe(0)
      ok(raw(game, 'elves', 0))
      expect(hand()).toBe(1)
      ok(raw(game, 'tender', 0))
      expect(hand()).toBe(1)
    })

    it('{5}{U}{U}: exiles up to two other nonland permanents you control; they return at the next end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Elrond, Moon-Reader', 'elrond')
      game.put(1, 'Mind Stone', 'stone')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Forest', 'forest')
      expect(game.activate('elrond', { targetCardIds: ['forest'] }).ok).toBe(false)
      game.act('elrond', { targetCardIds: ['stone', 'bears'] })
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['stone', 'bears']))
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['stone', 'bears', 'elrond']))
    })
  })
})

describe("b4d-mana-combinations", () => {
  const NAMES = ['Axebane Guardian', 'Vivi Ornitier', 'Klauth, Unrivaled Ancient', 'Wall of Wood', 'Grizzly Bears', 'Shock', 'Raging Goblin', 'Mind Stone']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const zero = (seat: any) => {
    for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
    seat.restrictedManaCounters = {}
  }
  function raw(game: any, cardId: string, colors?: string[], seatId = 1) {
    game.state.prioritySeatId = seatId
    const done = activateLandAbility(game.seats, game.state, seatId, cardId, 0, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, colors) as any
    if (done.ok) { game.trigger(done.events ?? []); game.drain() }
    return done
  }

  describe('B4D Axebane Guardian', () => {
    it('adds X mana in any combination of colors, X the creatures you control with defender (two)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Axebane Guardian', 'axe')
      game.put(1, 'Wall of Wood', 'wall')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Wall of Wood', 'their-wall')
      zero(game.seats[0])
      expect(raw(game, 'axe', ['red', 'blue', 'green']).ok).toBe(false)
      ok(raw(game, 'axe', ['red', 'blue']))
      expect(game.seats[0].manaCounters).toMatchObject({ red: 1, blue: 1, green: 0 })
    })
  })

  describe('B4D Vivi Ornitier', () => {
    it('{0}: X mana of {U} and/or {R}, X its power; only during your turn and once each turn', () => {
      const game = familyTable(cards) as any
      const vivi = game.put(1, 'Vivi Ornitier', 'vivi')
      zero(game.seats[0])
      expect(raw(game, 'vivi', ['green']).ok).toBe(false)
      expect(raw(game, 'vivi', ['blue']).ok).toBe(false)
      game.state.activeSeatId = 2
      expect(raw(game, 'vivi', []).ok).toBe(false)
      game.state.activeSeatId = 1
      ok(raw(game, 'vivi', []))
      expect(raw(game, 'vivi', []).ok).toBe(false)
      // Two noncreature spells: two counters, 1 damage to the opponent each time; power 2.
      const game2 = familyTable(cards) as any
      const vivi2 = game2.put(1, 'Vivi Ornitier', 'vivi')
      for (const id of ['shock-1', 'shock-2']) {
        const cast = ok(game2.castRaw(1, 'Shock', id, { targetSeatId: 2 }))
        game2.trigger(cast.events ?? [])
        game2.drain()
      }
      const creature = ok(game2.castRaw(1, 'Raging Goblin', 'goblin'))
      game2.trigger(creature.events ?? [])
      game2.drain()
      expect(getCounterAmount(vivi2, '+1/+1')).toBe(2)
      expect(game2.seats[1].lifeTotal).toBe(20 - 4 - 2)
      zero(game2.seats[0])
      ok(raw(game2, 'vivi', ['blue', 'red']))
      expect(game2.seats[0].manaCounters).toMatchObject({ blue: 1, red: 1 })
      expect(vivi.id).toBe('vivi')
    })
  })

  describe('B4D Klauth, Unrivaled Ancient', () => {
    it('adds X mana (total power of attackers, two creatures) only for spells; it stays until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Klauth, Unrivaled Ancient', 'klauth')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Mind Stone', 'stone')
      zero(game.seats[0])
      game.attack('klauth', 'bears')
      game.drain(['R', 'R', 'G', 'G', 'G', 'U'])
      const pool = game.seats[0].restrictedManaCounters.spell
      expect(pool).toMatchObject({ red: 2, green: 3, blue: 1 })
      expect(Object.values(pool).reduce((a: number, b: any) => a + b, 0)).toBe(6)
      // Not for an ability.
      game.state.prioritySeatId = 1
      expect((activateLandAbility(game.seats, game.state, 1, 'stone', 1) as any).ok).toBe(false)
      // Still there as the step ends (ordinary mana empties).
      game.seats[0].manaCounters.black = 1
      game.seats[0].restrictedManaCounters['instant-or-sorcery'] = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      game.step(game.state.step, 1)
      expect(game.seats[0].manaCounters.black).toBe(0)
      expect(game.seats[0].restrictedManaCounters['instant-or-sorcery'].red).toBe(0)
      expect(game.seats[0].restrictedManaCounters.spell).toMatchObject({ red: 2, green: 3, blue: 1 })
      expect(game.castRaw(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
    })
  })
})

describe("b4e-mana-spent-and-granted", () => {
  const NAMES = ['Tundra Fumarole', 'Mm\'menon, the Right Hand', 'Unblinking Observer', 'Grizzly Bears', 'Mind Stone', 'Sol Ring', 'Opt',
    'Gutter Skulker // Gutter Shortcut', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const zero = (seat: any) => {
    for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
    seat.snowManaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    seat.restrictedManaCounters = {}
  }
  function raw(game: any, cardId: string, index = 0) {
    game.state.prioritySeatId = 1
    const done = activateLandAbility(game.seats, game.state, 1, cardId, index) as any
    if (done.ok) { game.trigger(done.events ?? []); game.drain() }
    return done
  }

  describe('B4E Tundra Fumarole', () => {
    it('deals 4 damage and adds {C} for each {S} spent (two), kept as steps end; none without snow mana', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      zero(game.seats[0])
      game.seats[0].manaCounters.red = 3
      game.seats[0].snowManaCounters.red = 2
      ok(game.castRaw(1, 'Tundra Fumarole', 'fumarole', { targetCardId: 'bears' }))
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      expect(game.seats[0].manaCounters.colorless).toBe(2)
      game.step('precombatMain', 1)
      expect(game.seats[0].manaCounters.colorless).toBe(2)
      const second = familyTable(cards) as any
      second.put(2, 'Grizzly Bears', 'bears')
      zero(second.seats[0])
      second.seats[0].manaCounters.red = 3
      ok(second.castRaw(1, 'Tundra Fumarole', 'fumarole', { targetCardId: 'bears' }))
      second.drain()
      expect(second.seats[0].manaCounters.colorless).toBe(0)
    })
  })

  describe('B4E Mm\'menon, the Right Hand', () => {
    it('artifacts you control tap for {U} spendable only on spells cast from anywhere other than your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mm\'menon, the Right Hand', 'mmenon')
      game.put(1, 'Mind Stone', 'stone')
      game.put(2, 'Mind Stone', 'their-stone')
      zero(game.seats[0])
      ok(raw(game, 'stone', 2))
      expect(game.seats[0].restrictedManaCounters['nonhand-spell'].blue).toBe(1)
      game.state.prioritySeatId = 2
      expect((activateLandAbility(game.seats, game.state, 2, 'their-stone', 2) as any).ok).toBe(false)
      expect(game.castRaw(1, 'Opt', 'opt').ok).toBe(false)
      const ring = game.put(1, 'Sol Ring', 'ring', 'mainDeck')
      game.seats[0].mainDeck = [...game.seats[0].mainDeck.filter((card: any) => card.id !== 'ring'), ring]
      const fromTop = castSpell(game.seats, game.state, 1, 'ring', getCardSpellDefinition(ring)!, {}, getBattlefieldTriggeredAbilities,
        { sourceZone: 'libraryTop' }) as any
      ok(fromTop)
      expect(game.seats[0].restrictedManaCounters['nonhand-spell'].blue).toBe(0)
    })
  })

  describe('B4E Unblinking Observer', () => {
    it('{U} for an instant or sorcery or a disturb cost, not a creature spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Unblinking Observer', 'observer')
      game.put(1, 'Island', 'lib-1', 'mainDeck')
      zero(game.seats[0])
      ok(raw(game, 'observer'))
      expect(game.castRaw(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      ok(game.castRaw(1, 'Opt', 'opt'))
      expect(game.seats[0].restrictedManaCounters['any-of:disturb-cost|instant-or-sorcery'].blue).toBe(0)
      // Disturb {3}{U}: three ordinary mana and the Observer's {U}.
      const second = familyTable(cards) as any
      second.put(1, 'Unblinking Observer', 'observer')
      second.put(1, 'Grizzly Bears', 'bears')
      zero(second.seats[0])
      ok(raw(second, 'observer'))
      second.seats[0].manaCounters.colorless = 3
      const skulker = second.put(1, 'Gutter Skulker // Gutter Shortcut', 'skulker', 'graveyardCards')
      second.state.prioritySeatId = 1
      ok(castSpell(second.seats, second.state, 1, 'skulker', getCardSpellDefinition(skulker)!, { targetCardId: 'bears' },
        getBattlefieldTriggeredAbilities, { sourceZone: 'disturb' }))
      expect(second.seats[0].restrictedManaCounters['any-of:disturb-cost|instant-or-sorcery'].blue).toBe(0)
    })
  })
})

describe("b4f-x-mana-color", () => {
  const NAMES = ['Crypt Rats', 'Crimson Hellkite', 'Consume Spirit', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const pool = (seat: any, mana: Record<string, number>) => {
    for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = mana[color] ?? 0
  }
  function raw(game: any, cardId: string, xValue: number, targetCardId?: string) {
    game.state.prioritySeatId = 1
    const done = activateLandAbility(game.seats, game.state, 1, cardId, 0, targetCardId, xValue) as any
    if (done.ok) { game.trigger(done.events ?? []); game.drain() }
    return done
  }

  describe('B4F spend only one color on X', () => {
    it('Consume Spirit: X paid only with black; X damage and X life (X = 2)', () => {
      const game = familyTable(cards) as any
      pool(game.seats[0], { black: 2, red: 3 })
      expect(game.castRaw(1, 'Consume Spirit', 'cs-1', { targetSeatId: 2 }, { xValue: 2 }).ok).toBe(false)
      pool(game.seats[0], { black: 3, red: 1 })
      game.seats[0].lifeTotal = 10
      ok(game.castRaw(1, 'Consume Spirit', 'cs-2', { targetSeatId: 2 }, { xValue: 2 }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(12)
      expect(game.seats[0].manaCounters).toMatchObject({ black: 0, red: 0 })
    })

    it('Crypt Rats: {X} only black; X damage to each creature and each player (X = 2)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Crypt Rats', 'rats')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      pool(game.seats[0], { red: 2, colorless: 2 })
      expect(raw(game, 'rats', 2).ok).toBe(false)
      pool(game.seats[0], { black: 2 })
      ok(raw(game, 'rats', 2))
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      expect(game.zone(1, 'graveyardCards')).toContain('rats')
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
      expect(game.find('giant').damageMarked).toBe(2)
      expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([18, 18])
    })

    it('Crimson Hellkite: {X}, {T}: X damage to target creature, X only red (X = 3)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Crimson Hellkite', 'kite')
      game.put(2, 'Hill Giant', 'giant')
      pool(game.seats[0], { black: 3 })
      expect(raw(game, 'kite', 3, 'giant').ok).toBe(false)
      pool(game.seats[0], { red: 3 })
      ok(raw(game, 'kite', 3, 'giant'))
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
  })
})

describe("b4g-mana-ability-locks", () => {
  const NAMES = ['Birchlore Rangers', 'Hand to Hand', 'Llanowar Elves', 'Grizzly Bears', 'Shock', 'Mind Stone', 'Island', 'Lightning Bolt', 'Divination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const zero = (seat: any) => { for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0 }
  function raw(game: any, cardId: string, index = 0, options: any = {}) {
    game.state.prioritySeatId = options.seatId ?? 1
    const done = activateLandAbility(game.seats, game.state, options.seatId ?? 1, cardId, index, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, options.color, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, options.costPayments) as any
    if (done.ok) { game.trigger(done.events ?? []); game.drain() }
    return done
  }

  describe('B4G Birchlore Rangers', () => {
    it('taps two untapped Elves for one mana of any color; not with one Elf or a non-Elf', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Birchlore Rangers', 'rangers')
      game.put(1, 'Llanowar Elves', 'elves')
      game.put(1, 'Grizzly Bears', 'bears')
      zero(game.seats[0])
      expect(raw(game, 'rangers', 0, { color: 'blue', costPayments: [{ cardIds: ['rangers', 'bears'] }] }).ok).toBe(false)
      ok(raw(game, 'rangers', 0, { color: 'blue', costPayments: [{ cardIds: ['rangers', 'elves'] }] }))
      expect(game.seats[0].manaCounters.blue).toBe(1)
      expect([game.find('rangers').rotation, game.find('elves').rotation]).toEqual([90, 90])
    })

    it('morph {G}: cast face down for {3}, turned face up for {G}', () => {
      const game = familyTable(cards) as any
      zero(game.seats[0])
      game.seats[0].manaCounters.colorless = 3
      ok(game.castRaw(1, 'Birchlore Rangers', 'rangers', {}, { morph: true }))
      game.drain()
      expect(game.find('rangers').isMorphedFaceDown).toBe(true)
      zero(game.seats[0])
      game.state.prioritySeatId = 1
      expect((activateKeywordAbility(game.seats, game.state, 1, 'rangers', 'morph', undefined, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      game.seats[0].manaCounters.green = 1
      ok(activateKeywordAbility(game.seats, game.state, 1, 'rangers', 'morph', undefined, getBattlefieldTriggeredAbilities))
      expect(game.find('rangers').isMorphedFaceDown).not.toBe(true)
    })
  })

  describe('B4G Hand to Hand', () => {
    it('during combat: no instants and no non-mana abilities for any player; mana abilities and outside combat are fine', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hand to Hand', 'hth')
      game.put(2, 'Mind Stone', 'stone')
      game.put(2, 'Llanowar Elves', 'elves')
      for (let index = 0; index < 3; index += 1) game.put(2, 'Island', `lib-${index}`, 'mainDeck')
      game.state.step = 'declareBlockers'
      expect(game.castRaw(2, 'Shock', 'shock', { targetSeatId: 1 }).ok).toBe(false)
      expect(raw(game, 'stone', 1, { seatId: 2 }).ok).toBe(false)
      ok(raw(game, 'elves', 0, { seatId: 2 }))
      game.state.step = 'precombatMain'
      ok(game.castRaw(2, 'Shock', 'shock-2', { targetSeatId: 1 }))
      game.drain()
      ok(raw(game, 'stone', 1, { seatId: 2 }))
    })
  })
})

describe("b4h-equipment-and-gates", () => {
  const NAMES = ['Ronin, Shadow Stalker', 'Sage of the Maze', 'Bonesplitter', 'Grizzly Bears', 'Hill Giant', 'Azorius Guildgate', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const zero = (seat: any) => { for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0; seat.restrictedManaCounters = {} }
  function raw(game: any, cardId: string, index = 0, options: any = {}) {
    game.state.prioritySeatId = 1
    const done = activateLandAbility(game.seats, game.state, 1, cardId, index, options.targetCardId, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, options.color, options.colors, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, options.costPayments) as any
    if (done.ok) { game.trigger(done.events ?? []); game.drain() }
    return done
  }
  const view = (game: any, id: string) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return deriveCardCharacteristics(game.find(id), game.state.continuousEffects ?? [], game.seats, game.state)
  }
  const RESTRICTION = 'any-of:equipment-spell|equip-ability'

  describe('B4H Ronin, Shadow Stalker', () => {
    it('pays 2 life for two mana of one color, once each turn, for Equipment spells and equip abilities only', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ronin, Shadow Stalker', 'ronin')
      game.put(1, 'Grizzly Bears', 'bears')
      zero(game.seats[0])
      ok(raw(game, 'ronin', 0, { color: 'black' }))
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[0].restrictedManaCounters[RESTRICTION].black).toBe(2)
      expect(raw(game, 'ronin', 0, { color: 'black' }).ok).toBe(false)
      expect(game.castRaw(1, 'Hill Giant', 'giant').ok).toBe(false)
      ok(game.castRaw(1, 'Bonesplitter', 'splitter'))
      game.drain()
      expect(game.seats[0].restrictedManaCounters[RESTRICTION].black).toBe(1)
      game.state.prioritySeatId = 1
      ok(activateKeywordAbility(game.seats, game.state, 1, 'splitter', 'equip', 'bears'))
      game.drain()
      expect(game.seats[0].restrictedManaCounters[RESTRICTION].black).toBe(0)
      expect(game.find('splitter').attachedToCardId).toBe('bears')
    })

    it('{T}, sacrifice an Equipment attached to Ronin: target creature gets -4/-4 (sorcery speed); not an Equipment on another creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ronin, Shadow Stalker', 'ronin')
      game.put(1, 'Grizzly Bears', 'bears')
      const other = game.put(1, 'Bonesplitter', 'other')
      other.attachedToCardId = 'bears'
      game.put(2, 'Hill Giant', 'giant')
      expect(raw(game, 'ronin', 1, { targetCardId: 'giant', costPayments: [{ cardIds: ['other'] }] }).ok).toBe(false)
      const mine = game.put(1, 'Bonesplitter', 'mine')
      mine.attachedToCardId = 'ronin'
      ok(raw(game, 'ronin', 1, { targetCardId: 'giant', costPayments: [{ cardIds: ['mine'] }] }))
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
  })

  describe('B4H Sage of the Maze', () => {
    it('adds two mana in any combination; animates a land as X/X (twice the Gates, two Gates: 4/4) with haste; a Gate untaps it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sage of the Maze', 'sage')
      game.put(1, 'Azorius Guildgate', 'gate-1')
      game.put(1, 'Azorius Guildgate', 'gate-2')
      game.put(1, 'Forest', 'forest')
      zero(game.seats[0])
      expect(raw(game, 'sage', 0, { colors: ['red'] }).ok).toBe(false)
      ok(raw(game, 'sage', 0, { colors: ['red', 'green'] }))
      expect(game.seats[0].manaCounters).toMatchObject({ red: 1, green: 1 })
      ok(raw(game, 'sage', 2, { costPayments: [{ cardIds: ['gate-1'] }] }))
      expect(game.find('sage').rotation).toBe(0)
      expect(raw(game, 'sage', 2, { costPayments: [{ cardIds: ['forest'] }] }).ok).toBe(false)
      ok(raw(game, 'sage', 1, { targetCardId: 'forest' }))
      const forest = view(game, 'forest')
      expect([forest.power, forest.toughness]).toEqual([4, 4])
      expect(forest.keywords).toContain('Haste')
      expect(forest.typeLine).toMatch(/Land/)
      expect(forest.typeLine).toMatch(/Citizen/)
    })
  })
})

describe("b4i-colored-costs-only", () => {
  const NAMES = ['Jegantha, the Wellspring', 'Grizzly Bears', 'Llanowar Elves', 'Troyan, Gutsy Explorer', 'Island', 'Mind Stone']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const zero = (seat: any) => { for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0; seat.restrictedManaCounters = {} }
  function raw(game: any, cardId: string, index = 0) {
    game.state.prioritySeatId = 1
    const done = activateLandAbility(game.seats, game.state, 1, cardId, index) as any
    if (done.ok) { game.trigger(done.events ?? []); game.drain() }
    return done
  }

  describe('B4I Jegantha, the Wellspring', () => {
    it('adds {W}{U}{B}{R}{G} that pays colored symbols of spells and abilities, never the generic part', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Jegantha, the Wellspring', 'jegantha')
      game.put(1, 'Troyan, Gutsy Explorer', 'troyan')
      game.put(1, 'Mind Stone', 'stone')
      game.put(1, 'Island', 'lib', 'mainDeck')
      zero(game.seats[0])
      ok(raw(game, 'jegantha'))
      expect(game.seats[0].restrictedManaCounters['colored-costs-only']).toMatchObject({ white: 1, blue: 1, black: 1, red: 1, green: 1 })
      // {1}{G}: the {G} only; the {1} needs other mana.
      expect(game.castRaw(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      expect(raw(game, 'stone', 1).ok).toBe(false)
      game.seats[0].manaCounters.colorless = 1
      ok(game.castRaw(1, 'Grizzly Bears', 'bears-2'))
      game.drain()
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      // An ability's colored symbol: Troyan's {U}.
      game.put(1, 'Island', 'discard-me', 'handCards')
      ok(raw(game, 'troyan', 1))
      expect(game.seats[0].restrictedManaCounters['colored-costs-only']).toMatchObject({ blue: 0, green: 0, white: 1 })
    })

    it('pays the colored symbol with it and the generic part with ordinary mana of the same color', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Jegantha, the Wellspring', 'jegantha')
      zero(game.seats[0])
      ok(raw(game, 'jegantha'))
      game.seats[0].manaCounters.green = 1
      ok(game.castRaw(1, 'Grizzly Bears', 'bears'))
      expect(game.seats[0].manaCounters.green).toBe(0)
      expect(game.seats[0].restrictedManaCounters['colored-costs-only'].green).toBe(0)
    })

    it('casts for {4}{R/G}', () => {
      const game = familyTable(cards) as any
      zero(game.seats[0])
      game.seats[0].manaCounters.colorless = 4
      game.seats[0].manaCounters.red = 1
      ok(game.castRaw(1, 'Jegantha, the Wellspring', 'j', {}, { hybridManaPayments: ['red'] }))
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('j')
    })
  })
})

describe("b4j-outlaw-mana", () => {
  const NAMES = ['Discreet Retreat', 'Forest', 'Hired Hexblade', 'Grizzly Bears', 'Cormela, Glamour Thief', 'Mind Stone', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const zero = (seat: any) => { for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0; seat.restrictedManaCounters = {} }
  function raw(game: any, cardId: string, index = 0, color?: string) {
    game.state.prioritySeatId = 1
    const done = activateLandAbility(game.seats, game.state, 1, cardId, index, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, color) as any
    if (done.ok) { game.trigger(done.events ?? []); game.drain() }
    return done
  }
  const enchant = (game: any) => {
    game.put(1, 'Forest', 'forest')
    const aura = game.put(1, 'Discreet Retreat', 'retreat')
    aura.attachedToCardId = 'forest'
  }

  describe('B4J Discreet Retreat', () => {
    it('the enchanted land taps for two mana of one color for outlaw spells and abilities of outlaw sources only', () => {
      const game = familyTable(cards) as any
      enchant(game)
      game.put(1, 'Cormela, Glamour Thief', 'cormela')
      game.put(1, 'Mind Stone', 'stone')
      for (let index = 0; index < 3; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      zero(game.seats[0])
      ok(raw(game, 'forest', 0, 'black'))
      expect(game.seats[0].restrictedManaCounters.outlaw.black).toBe(2)
      expect(game.castRaw(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      expect(raw(game, 'stone', 1).ok).toBe(false)
      ok(raw(game, 'cormela', 0))
      expect(game.seats[0].restrictedManaCounters.outlaw.black).toBe(1)
      game.seats[0].manaCounters.colorless = 1
      ok(game.castRaw(1, 'Hired Hexblade', 'hexblade', {}))
      expect(game.seats[0].restrictedManaCounters.outlaw.black).toBe(0)
    })

    it('draws and loses 1 life for your first outlaw spell each turn only', () => {
      const game = familyTable(cards) as any
      enchant(game)
      for (let index = 0; index < 3; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      const cast = (name: string, id: string) => { const done = ok(game.castRaw(1, name, id)); game.trigger(done.events ?? []); game.drain() }
      cast('Grizzly Bears', 'bears')
      expect(game.seats[0].handCards).toHaveLength(0)
      cast('Hired Hexblade', 'hex-1')
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].lifeTotal).toBe(19)
      cast('Hired Hexblade', 'hex-2')
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].lifeTotal).toBe(19)
    })
  })
})

describe("b4k-petty-larceny", () => {
  const NAMES = ['Petty Larceny', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B4K Petty Larceny', () => {
    it('exiles the top two of target opponent\'s library face down, playable with mana of any type; creates a Treasure', () => {
      const game = familyTable(cards) as any
      game.seats[1].mainDeck = []
      game.put(2, 'Island', 'under', 'mainDeck'); game.put(2, 'Grizzly Bears', 'bearsTop', 'mainDeck'); game.put(2, 'Hill Giant', 'giantTop', 'mainDeck')
      expect(game.castRaw(1, 'Petty Larceny', 'pl-0', { targetSeatId: 1 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...EMPTY, black: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Petty Larceny', 'pl', { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true); game.drain()
      const exiled = game.seats[0].exileCards.filter((card: any) => card.landImpulsePermission)
      expect(exiled.map((card: any) => card.id).sort()).toEqual(['bearsTop', 'giantTop'])
      expect(exiled.every((card: any) => card.isHideawayFaceDown === true && card.landImpulsePermission.anyTypeMana === true)).toBe(true)
      expect(game.seats[1].mainDeck.map((card: any) => card.id)).toEqual(['under'])
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
      game.seats[0].manaCounters = { ...EMPTY, colorless: 2 }
      const bears = game.seats[0].exileCards.find((card: any) => card.id === 'bearsTop')
      game.state.prioritySeatId = 1
      const played: any = (castSpell as any)(game.seats, game.state, 1, 'bearsTop', getCardSpellDefinition(bears), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(played.ok, played.error).toBe(true)
    })

    it('freerunning {1}{B} only after combat damage to a player by an Assassin or commander this turn', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { ...EMPTY, black: 1, colorless: 1 }
      expect(game.castRaw(1, 'Petty Larceny', 'pl-1', { targetSeatId: 2 }, { freerunning: true }).ok).toBe(false)
      game.state.combatDamageSeatIdsThisTurn = [1]
      game.state.prowlDamageThisTurn = [{ seatId: 1, subtypes: ['human', 'assassin'], changeling: false }]
      const cast = game.castRaw(1, 'Petty Larceny', 'pl-2', { targetSeatId: 2 }, { freerunning: true })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ black: 0, colorless: 0 })
    })
  })
})

describe("b4l-electro", () => {
  const NAMES = ['Electro, Assaulting Battery', 'Shock', 'Grizzly Bears', 'Opt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B4L Electro, Assaulting Battery', () => {
    it('adds {R} for each instant or sorcery you cast (two), not a creature spell; red mana stays as steps end, blue does not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Electro, Assaulting Battery', 'electro')
      game.put(1, 'Island', 'lib-1', 'mainDeck')
      game.seats[0].manaCounters = { ...EMPTY, red: 1 }
      const shock = game.castRaw(1, 'Shock', 'shock', { targetSeatId: 2 }); expect(shock.ok, shock.error).toBe(true)
      game.trigger(shock.events ?? []); game.drain()
      expect(game.seats[0].manaCounters.red).toBe(1)
      game.seats[0].manaCounters.blue = 1
      const opt = game.castRaw(1, 'Opt', 'opt'); expect(opt.ok, opt.error).toBe(true)
      game.trigger(opt.events ?? []); game.drain()
      expect(game.seats[0].manaCounters.red).toBe(2)
      game.seats[0].manaCounters.green = 1
      game.seats[0].manaCounters.colorless = 1
      const bears = game.castRaw(1, 'Grizzly Bears', 'bears'); expect(bears.ok, bears.error).toBe(true)
      game.trigger(bears.events ?? []); game.drain()
      expect(game.seats[0].manaCounters.red).toBe(2)
      game.seats[0].manaCounters.blue = 1
      game.step('precombatMain', 1)
      expect(game.seats[0].manaCounters).toMatchObject({ red: 2, blue: 0 })
    })

    it('when it leaves the battlefield you may pay {X} (two); when you do, it deals X damage to target player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Electro, Assaulting Battery', 'electro')
      game.seats[0].manaCounters = { ...EMPTY, colorless: 2 }
      game.kill('electro')
      game.drain(['2', 'pay', 2])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      const declined = familyTable(cards) as any
      declined.put(1, 'Electro, Assaulting Battery', 'electro')
      declined.kill('electro')
      declined.drain(['0'])
      expect(declined.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("b4m-rosheen", () => {
  const NAMES = ['Rosheen, Roaring Prophet', 'Blaze', 'Mind Stone', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B4M Rosheen, Roaring Prophet', () => {
    it('mills six as it enters and may put a card with {X} from among them into your hand', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      for (let index = 0; index < 5; index += 1) game.put(1, 'Island', `isl-${index}`, 'mainDeck')
      game.put(1, 'Blaze', 'blaze-top', 'mainDeck')
      game.put(1, 'Blaze', 'blaze-deep', 'mainDeck')
      game.seats[0].mainDeck.unshift(game.seats[0].mainDeck.pop())
      game.enter('Rosheen, Roaring Prophet', 'rosheen')
      expect(game.offered()).toEqual([])
      game.drain([['blaze-top']])
      expect(game.zone(1, 'handCards')).toEqual(['blaze-top'])
      expect(game.zone(1, 'graveyardCards')).toHaveLength(5)
      expect(game.zone(1, 'mainDeck')).toEqual(['blaze-deep'])
    })

    it('reveals {X} cards for {C}{C} each (two), spendable only on costs with {X}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rosheen, Roaring Prophet', 'rosheen')
      game.put(1, 'Mind Stone', 'stone')
      game.put(1, 'Blaze', 'blaze-1', 'handCards')
      game.put(1, 'Blaze', 'blaze-2', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY }
      game.state.prioritySeatId = 1
      const done = activateLandAbility(game.seats, game.state, 1, 'rosheen', 0) as any
      expect(done.ok, done.error).toBe(true)
      expect(done.waitingForChoice).toBe(true) // a mana ability resolves at once (605.3b)
      expect(game.offered()).toEqual(['blaze-1', 'blaze-2'])
      game.drain([['blaze-1', 'blaze-2']])
      expect(game.seats[0].restrictedManaCounters['x-cost'].colorless).toBe(4)
      expect(game.castRaw(1, 'Mind Stone', 'stone-2').ok).toBe(false)
      game.seats[0].manaCounters.red = 1
      const blaze = game.castRaw(1, 'Blaze', 'blaze-3', { targetSeatId: 2 }, { xValue: 4 })
      expect(blaze.ok, blaze.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
    })
  })
})

describe("b4n-cave-mana", () => {
  const NAMES = ['Bat Colony', 'Hidden Courtyard', 'Wastes', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const tap = (game: any, id: string) => {
    game.state.prioritySeatId = 1
    const done = tapBasicLandForMana(game.seats, game.state, 1, id, 'white') as any
    expect(done.ok, done.error).toBe(true)
    game.drain()
  }

  describe('B4N Bat Colony', () => {
    it('creates a flying Bat for each mana from a Cave spent to cast it (two), none from other lands', () => {
      const game = familyTable(cards) as any
      for (const id of ['cave-1', 'cave-2']) { const cave = game.put(1, 'Hidden Courtyard', id); cave.enteredTurnNumber = 0; cave.rotation = 0; cave.landRulesDefinition = getCardLandRulesDefinition(cave) }
      game.seats[0].manaCounters = { ...EMPTY, colorless: 1 }
      tap(game, 'cave-1'); tap(game, 'cave-2')
      expect(game.seats[0].manaCounters.white).toBe(2)
      const cast = game.castRaw(1, 'Bat Colony', 'colony'); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.tokens(1, 'Bat')).toHaveLength(2)
      expect(game.tokens(1, 'Bat')[0].keywords).toContain('Flying')
      const other = familyTable(cards) as any
      other.seats[0].manaCounters = { ...EMPTY, white: 1, colorless: 2 }
      const plain = other.castRaw(1, 'Bat Colony', 'colony'); expect(plain.ok, plain.error).toBe(true)
      other.drain()
      expect(other.tokens(1, 'Bat')).toHaveLength(0)
    })

    it('puts a +1/+1 counter on target creature you control whenever a Cave you control enters, not another land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bat Colony', 'colony')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.enter('Wastes', 'wastes')
      game.drain()
      expect(getCounterAmount(bears, '+1/+1')).toBe(0)
      game.enter('Hidden Courtyard', 'cave')
      game.drain(['bears'])
      expect(getCounterAmount(bears, '+1/+1')).toBe(1)
      game.enter('Hidden Courtyard', 'their-cave', 2)
      game.drain()
      expect(getCounterAmount(bears, '+1/+1')).toBe(1)
    })
  })
})

describe("b4o-kalain", () => {
  const NAMES = ['Kalain, Reclusive Painter', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const crack = (game: any, id: string, color: string) => {
    game.state.prioritySeatId = 1
    const done = activateLandAbility(game.seats, game.state, 1, id, 0, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, color) as any
    expect(done.ok, done.error).toBe(true)
    game.drain()
  }

  describe('B4O Kalain, Reclusive Painter', () => {
    it('creates a Treasure as it enters; other creatures enter with a +1/+1 counter per Treasure mana spent on them (two)', () => {
      const game = familyTable(cards) as any
      game.enter('Kalain, Reclusive Painter', 'kalain')
      game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
      const treasure = game.tokens(1, 'Treasure')[0]
      game.seats[0].battlefieldCards.push({ ...structuredClone(treasure), id: 'treasure-2' })
      const [first, second] = game.tokens(1, 'Treasure').map((token: any) => token.id)
      game.seats[0].manaCounters = { ...EMPTY, red: 2 }
      crack(game, first, 'red'); crack(game, second, 'red')
      const giant = game.castRaw(1, 'Hill Giant', 'giant'); expect(giant.ok, giant.error).toBe(true)
      game.drain()
      // Two of the four mana came from Treasures.
      expect(getCounterAmount(game.find('giant'), '+1/+1')).toBe(2)
      game.seats[0].manaCounters = { ...EMPTY, green: 2 }
      const bears = game.castRaw(1, 'Grizzly Bears', 'bears'); expect(bears.ok, bears.error).toBe(true)
      game.drain()
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(0)
      expect(getCounterAmount(game.find('kalain'), '+1/+1')).toBe(0)
    })
  })
})

describe("b4p-foraging-wickermaw", () => {
  const NAMES = ['Foraging Wickermaw', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const activate = (game: any) => {
    game.state.prioritySeatId = 1
    return activateLandAbility(game.seats, game.state, 1, 'wickermaw', 0) as any
  }

  describe('B4P Foraging Wickermaw', () => {
    it('surveils 1 as it enters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'top', 'mainDeck')
      game.enter('Foraging Wickermaw', 'wickermaw')
      game.resolve()
      expect(game.seats[0].pendingInspection).toBeTruthy()
      expect(game.seats[0].pendingInspectionCount ?? 1).toBe(1)
      game.drain()
    })

    it('{1}: one mana of the chosen color; it becomes that color until end of turn; once each turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Foraging Wickermaw', 'wickermaw')
      game.seats[0].manaCounters = { ...EMPTY }
      expect(activate(game).ok).toBe(false)
      game.seats[0].manaCounters.colorless = 2
      const done = activate(game); expect(done.ok, done.error).toBe(true)
      game.drain(['G'])
      expect(game.seats[0].manaCounters).toMatchObject({ green: 1, colorless: 1 })
      const view = deriveCardCharacteristics(game.find('wickermaw'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(view.colors).toEqual(['G'])
      expect(activate(game).ok).toBe(false)
    })
  })
})

describe("b4r-gilanra", () => {
  const NAMES = ['Gilanra, Caller of Wirewood', 'Craw Wurm', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const tap = (game: any) => {
    game.state.prioritySeatId = 1
    const done = activateLandAbility(game.seats, game.state, 1, 'gilanra', 0) as any
    expect(done.ok, done.error).toBe(true)
    game.drain()
  }

  describe('B4R Gilanra, Caller of Wirewood', () => {
    it('draws when its {G} is spent on a spell with mana value 6 or greater, not on a smaller spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gilanra, Caller of Wirewood', 'gilanra')
      for (let index = 0; index < 3; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      game.seats[0].manaCounters = { ...EMPTY, green: 1 }
      tap(game)
      expect(game.seats[0].manaCounters.green).toBe(2)
      const bears = game.castRaw(1, 'Grizzly Bears', 'bears'); expect(bears.ok, bears.error).toBe(true)
      game.trigger(bears.events ?? []); game.drain()
      expect(game.seats[0].handCards).toHaveLength(0)
      game.find('gilanra').rotation = 0
      game.seats[0].manaCounters = { ...EMPTY, green: 1, colorless: 4 }
      tap(game)
      const wurm = game.castRaw(1, 'Craw Wurm', 'wurm'); expect(wurm.ok, wurm.error).toBe(true)
      game.trigger(wurm.events ?? []); game.drain()
      expect(game.seats[0].handCards).toHaveLength(1)
    })
  })
})

describe("b4s-combat-locks", () => {
  const NAMES = ['Yuriko, Blade of the Mighty', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Mind Stone', 'Llanowar Elves', 'Island', 'Ajani Goldmane']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => deriveCardCharacteristics(game.find(id), game.state.continuousEffects ?? [], game.seats, game.state).keywords
  const raw = (game: any, seatId: number, id: string, index: number) => {
    game.state.prioritySeatId = seatId
    return activateLandAbility(game.seats, game.state, seatId, id, index) as any
  }

  describe('B4S Yuriko, Blade of the Mighty', () => {
    it('during combat players can\'t cast spells or activate non-mana abilities; mana abilities still work', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Yuriko, Blade of the Mighty', 'yuriko')
      game.put(2, 'Mind Stone', 'stone')
      game.put(2, 'Llanowar Elves', 'elves')
      game.put(2, 'Island', 'lib', 'mainDeck')
      game.state.step = 'declareAttackers'
      expect(game.castRaw(2, 'Shock', 'shock', { targetSeatId: 1 }).ok).toBe(false)
      expect(raw(game, 2, 'stone', 1).ok).toBe(false)
      expect(raw(game, 2, 'elves', 0).ok).toBe(true)
      game.drain()
      game.state.step = 'precombatMain'
      expect(raw(game, 2, 'stone', 1).ok).toBe(true)
    })

    it('a creature you control attacking a player alone gains double strike; not two attackers, not a planeswalker', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Yuriko, Blade of the Mighty', 'yuriko')
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain()
      expect(keywords(game, 'bears')).toContain('Double Strike')
      const pair = familyTable(cards) as any
      pair.put(1, 'Yuriko, Blade of the Mighty', 'yuriko')
      pair.put(1, 'Grizzly Bears', 'bears')
      pair.put(1, 'Hill Giant', 'giant')
      pair.attack('bears', 'giant')
      pair.drain()
      expect(keywords(pair, 'bears')).not.toContain('Double Strike')
      const walker = familyTable(cards) as any
      walker.put(1, 'Yuriko, Blade of the Mighty', 'yuriko')
      walker.put(1, 'Grizzly Bears', 'bears')
      walker.put(2, 'Ajani Goldmane', 'ajani')
      attackPlaneswalkerAs(walker, 1, 'bears', 'ajani')
      walker.drain()
      expect(keywords(walker, 'bears')).not.toContain('Double Strike')
    })
  })
})

describe("b4t-activation-counts", () => {
  const NAMES = ['Farrelite Priest', 'Initiates of the Ebon Hand']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const activate = (game: any, id: string) => {
    game.state.prioritySeatId = 1
    const done = activateLandAbility(game.seats, game.state, 1, id, 0) as any
    expect(done.ok, done.error).toBe(true)
    game.drain()
  }

  describe.each([['Farrelite Priest', 'white'], ['Initiates of the Ebon Hand', 'black']])('B4T %s', (name, color) => {
    it('adds one mana for {1}; three activations keep it, the fourth sacrifices it at the next end step', () => {
      const game = familyTable(cards) as any
      game.put(1, name, 'priest')
      game.seats[0].manaCounters = { ...EMPTY, colorless: 4 }
      expect((activateLandAbility(game.seats, game.state, 1, 'priest', 0) as any).ok).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters[color]).toBe(1)
      activate(game, 'priest'); activate(game, 'priest')
      expect(game.seats[0].manaCounters[color]).toBe(3)
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('priest')
      const fourth = familyTable(cards) as any
      fourth.put(1, name, 'priest')
      fourth.seats[0].manaCounters = { ...EMPTY, colorless: 4 }
      for (let index = 0; index < 4; index += 1) activate(fourth, 'priest')
      expect(fourth.seats[0].manaCounters).toMatchObject({ colorless: 0, [color]: 4 })
      expect(fourth.zone(1, 'battlefieldCards')).toContain('priest')
      // {1} unpaid: no fifth activation.
      fourth.seats[0].manaCounters = { ...EMPTY }
      expect((activateLandAbility(fourth.seats, fourth.state, 1, 'priest', 0) as any).ok).toBe(false)
      fourth.step('postcombatMain', 1)
      fourth.drain()
      expect(fourth.zone(1, 'graveyardCards')).toContain('priest')
    })
  })
})
