// Consolidated test suite (8 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { declareBlocker, advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { activateLandAbility, createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice, castSpell as __imp_castSpell_1 } from '../server/rules-engine.mjs'
import { table as makeTable } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { targetCardIds } from './support/trigger-targets'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { applyReplacementEffects } from '../server/rules-state.mjs'

describe("c19c-authored-creature-statics", () => {
  // C19C: authored creatures with static abilities (evasion, cost reductions, bonuses, characteristics).
  let cards: Map<string, any>
  const NAMES = ['Deepchannel Mentor', 'Shifting Sliver', 'Herald of Secret Streams', 'Tetsuko Umezawa, Fugitive', 'Kor Castigator', 'Taoist Mystic',
    'Sneaky Homunculus', 'Rampaging Cyclops', 'Hazy Homunculus', 'Alms Beast', 'Goblin Anarchomancer', 'Warden of Evos Isle', 'Krosan Drover',
    'Wight of Precinct Six', 'Transguild Courier', 'Broodwarden', 'Stonework Packbeast', 'Grizzly Bears', 'Hill Giant', 'Wind Drake', 'Serra Angel',
    'Craw Wurm', 'Savannah Lions', 'Mistfolk', 'Plains', 'Island', 'Mountain', 'Kozilek, Butcher of Truth', 'Shivan Dragon', 'Giant Growth']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { ...none, ...mana } }
  const keywords = (game: any, id: string, seatId = 1) => game.view(game.onBattlefield(seatId, id)).keywords
  // Seat 1 attacks seat 2; the blocker is declared by seat 2 (probe: nothing is recorded).
  const canBlock = (game: any, attackerId: string, blockerId: string) => {
    game.state.step = 'declareBlockers'
    game.state.attackers = [{ cardId: attackerId, defenderSeatId: 2 }]
    game.state.blockers = []
    game.onBattlefield(1, attackerId).rotation = 90
    game.view(game.onBattlefield(1, attackerId)) // refreshes the static effects
    const result = declareBlocker(game.seats, game.state, 2, blockerId, attackerId, { probe: true }) as any
    return result.ok === true
  }

  describe('C19C evasion statics', () => {
    it("Deepchannel Mentor makes blue creatures you control unblockable, not others", () => {
      const game = table()
      game.put(1, 'Deepchannel Mentor', 'mentor')
      game.put(1, 'Mistfolk', 'blue')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Mistfolk', 'enemy-blue')
      expect(keywords(game, 'blue')).toContain("Can't be blocked")
      expect(keywords(game, 'bears')).not.toContain("Can't be blocked")
      game.put(2, 'Mistfolk', 'their-blue')
      expect(keywords(game, 'their-blue', 2)).not.toContain("Can't be blocked")
      game.put(2, 'Grizzly Bears', 'blocker')
      expect(canBlock(game, 'blue', 'blocker')).toBe(false)
      expect(canBlock(game, 'bears', 'blocker')).toBe(true)
    })

    it('Shifting Sliver lets only Slivers block Slivers', () => {
      const game = table()
      game.put(1, 'Shifting Sliver', 'sliver')
      game.put(2, 'Shifting Sliver', 'their-sliver')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(canBlock(game, 'sliver', 'bears')).toBe(false)
      expect(canBlock(game, 'sliver', 'their-sliver')).toBe(true)
      // A non-Sliver attacker isn't restricted.
      game.put(1, 'Grizzly Bears', 'attacker')
      expect(canBlock(game, 'attacker', 'bears')).toBe(true)
    })

    it('Herald of Secret Streams makes only your creatures with +1/+1 counters unblockable', () => {
      const game = table()
      game.put(1, 'Herald of Secret Streams', 'herald')
      const grown = game.put(1, 'Grizzly Bears', 'grown')
      game.put(1, 'Grizzly Bears', 'plain')
      game.put(2, 'Grizzly Bears', 'blocker')
      expect(canBlock(game, 'grown', 'blocker')).toBe(true)
      grown.plusOneCounters = 1
      expect(canBlock(game, 'grown', 'blocker')).toBe(false)
      expect(canBlock(game, 'plain', 'blocker')).toBe(true)
    })

    it('Tetsuko Umezawa makes your creatures with power or toughness 1 or less unblockable', () => {
      const game = table()
      game.put(1, 'Tetsuko Umezawa, Fugitive', 'tetsuko')
      game.put(1, 'Savannah Lions', 'lions')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'blocker')
      expect(canBlock(game, 'lions', 'blocker')).toBe(false)
      expect(canBlock(game, 'giant', 'blocker')).toBe(true)
    })

    it('Kor Castigator can be blocked by anything but an Eldrazi Scion', () => {
      const game = table()
      game.put(1, 'Kor Castigator', 'kor')
      game.put(2, 'Grizzly Bears', 'bears')
      const scion = game.put(2, 'Grizzly Bears', 'scion')
      scion.type_line = 'Creature — Eldrazi Scion'
      const eldrazi = game.put(2, 'Grizzly Bears', 'eldrazi')
      eldrazi.type_line = 'Creature — Eldrazi'
      expect(canBlock(game, 'kor', 'bears')).toBe(true)
      expect(canBlock(game, 'kor', 'eldrazi')).toBe(true)
      expect(canBlock(game, 'kor', 'scion')).toBe(false)
    })

    it('Taoist Mystic can be blocked unless the blocker has horsemanship', () => {
      const game = table()
      game.put(1, 'Taoist Mystic', 'mystic')
      game.put(2, 'Grizzly Bears', 'bears')
      const rider = game.put(2, 'Grizzly Bears', 'rider')
      rider.keywords = ['Horsemanship']
      expect(canBlock(game, 'mystic', 'bears')).toBe(true)
      expect(canBlock(game, 'mystic', 'rider')).toBe(false)
    })

    it('Sneaky Homunculus neither blocks nor is blocked by creatures with power 2 or greater', () => {
      const game = table()
      game.put(1, 'Sneaky Homunculus', 'homunculus')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Mistfolk', 'lions')
      expect(canBlock(game, 'homunculus', 'giant')).toBe(false)
      expect(canBlock(game, 'homunculus', 'lions')).toBe(true)
      // As a blocker: it can block a power-1 attacker but not a power-2 one.
      const blocker = table()
      blocker.put(2, 'Sneaky Homunculus', 'homunculus')
      blocker.put(1, 'Mistfolk', 'lions')
      blocker.put(1, 'Grizzly Bears', 'bears')
      expect(canBlock(blocker, 'lions', 'homunculus')).toBe(true)
      expect(canBlock(blocker, 'bears', 'homunculus')).toBe(false)
    })

    it("Hazy Homunculus can't be blocked while the defender controls an untapped land", () => {
      const game = table()
      game.put(1, 'Hazy Homunculus', 'haze')
      game.put(2, 'Grizzly Bears', 'bears')
      const land = game.put(2, 'Island', 'island')
      expect(canBlock(game, 'haze', 'bears')).toBe(false)
      land.rotation = 90
      expect(canBlock(game, 'haze', 'bears')).toBe(true)
    })

    it('Alms Beast gives lifelink to its blockers and the creatures it blocks', () => {
      const game = table()
      game.put(1, 'Alms Beast', 'beast')
      game.put(2, 'Grizzly Bears', 'blocker')
      game.put(2, 'Grizzly Bears', 'bystander')
      expect(keywords(game, 'blocker', 2)).not.toContain('Lifelink')
      game.state.attackers = [{ cardId: 'beast', defenderSeatId: 2 }]
      game.state.blockers = [{ cardId: 'blocker', attackerId: 'beast' }]
      expect(keywords(game, 'blocker', 2)).toContain('Lifelink')
      expect(keywords(game, 'bystander', 2)).not.toContain('Lifelink')
      // As the blocker: the creature it blocks has lifelink.
      const other = table()
      other.put(2, 'Alms Beast', 'beast')
      other.put(1, 'Grizzly Bears', 'attacker')
      other.put(1, 'Grizzly Bears', 'bystander')
      other.state.attackers = [{ cardId: 'attacker', defenderSeatId: 2 }]
      other.state.blockers = [{ cardId: 'beast', attackerId: 'attacker' }]
      expect(keywords(other, 'attacker')).toContain('Lifelink')
      expect(keywords(other, 'bystander')).not.toContain('Lifelink')
    })
  })

  describe('C19C bonuses and characteristics', () => {
    it('Rampaging Cyclops gets -2/-0 only with two or more blockers', () => {
      const game = table()
      game.put(1, 'Rampaging Cyclops', 'cyclops')
      game.put(2, 'Grizzly Bears', 'one')
      game.put(2, 'Grizzly Bears', 'two')
      const base = game.view(game.onBattlefield(1, 'cyclops')).power
      game.state.blockers = [{ cardId: 'one', attackerId: 'cyclops' }]
      expect(game.view(game.onBattlefield(1, 'cyclops')).power).toBe(base)
      game.state.blockers.push({ cardId: 'two', attackerId: 'cyclops' })
      expect(game.view(game.onBattlefield(1, 'cyclops')).power).toBe(base - 2)
    })

    it("Wight of Precinct Six counts creature cards in your opponents' graveyards only", () => {
      const game = table()
      game.put(1, 'Wight of Precinct Six', 'wight')
      const base = game.view(game.onBattlefield(1, 'wight'))
      expect([base.power, base.toughness]).toEqual([1, 1])
      game.put(2, 'Grizzly Bears', 'dead-1', 'graveyardCards')
      game.put(2, 'Hill Giant', 'dead-2', 'graveyardCards')
      game.put(2, 'Island', 'land', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      const grown = game.view(game.onBattlefield(1, 'wight'))
      expect([grown.power, grown.toughness]).toEqual([3, 3])
    })

    it('Transguild Courier is all five colors', () => {
      const game = table()
      game.put(1, 'Transguild Courier', 'courier')
      expect([...game.view(game.onBattlefield(1, 'courier')).colors].sort()).toEqual(['B', 'G', 'R', 'U', 'W'])
    })

    it('Broodwarden gives +2/+1 to your Eldrazi Spawn only', () => {
      const game = table()
      game.put(1, 'Broodwarden', 'warden')
      const spawn = game.put(1, 'Savannah Lions', 'spawn')
      spawn.type_line = 'Token Creature — Eldrazi Spawn'
      const eldrazi = game.put(1, 'Savannah Lions', 'eldrazi')
      eldrazi.type_line = 'Creature — Eldrazi'
      const theirs = game.put(2, 'Savannah Lions', 'theirs')
      theirs.type_line = 'Token Creature — Eldrazi Spawn'
      expect(game.view(spawn)).toMatchObject({ power: 4, toughness: 2 })
      expect(game.view(eldrazi)).toMatchObject({ power: 2, toughness: 1 })
      expect(game.view(theirs)).toMatchObject({ power: 2, toughness: 1 })
    })

    it('Stonework Packbeast is also a Cleric, Rogue, Warrior and Wizard and pays {2} for any color', () => {
      const game = table()
      game.put(1, 'Stonework Packbeast', 'beast')
      const typeLine = game.view(game.onBattlefield(1, 'beast')).typeLine
      for (const type of ['Beast', 'Cleric', 'Rogue', 'Warrior', 'Wizard']) expect(typeLine).toContain(type)
      pool(game, { colorless: 1 })
      expect(game.activate('beast', { color: 'blue' }).ok).toBe(false)
      pool(game, { colorless: 2 })
      const done = game.activate('beast', { color: 'blue' })
      expect(done.ok, done.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, blue: 1 })
    })
  })

  describe('C19C spell cost reductions', () => {
    // Cast with exactly this mana: a cost the reduction doesn't cover can't be paid.
    const castWith = (game: any, name: string, mana: Record<string, number>) => {
      pool(game, mana)
      const result = game.cast(1, name, `${name}-card`)
      if (result.ok) game.resolve()
      return result
    }

    it("Goblin Anarchomancer reduces red and green spells by {1} but not others", () => {
      const game = table()
      game.put(1, 'Goblin Anarchomancer', 'src')
      expect(castWith(game, 'Hill Giant', { red: 1, colorless: 2 }).ok).toBe(true)
      expect(castWith(game, 'Grizzly Bears', { green: 1, colorless: 0 }).ok).toBe(true)
      const plain = table()
      plain.put(1, 'Goblin Anarchomancer', 'src')
      expect(castWith(plain, 'Wind Drake', { blue: 1, colorless: 1 }).ok).toBe(false)
      expect(castWith(plain, 'Wind Drake', { blue: 1, colorless: 2 }).ok).toBe(true)
    })

    it('Warden of Evos Isle reduces only creature spells with flying', () => {
      const game = table()
      game.put(1, 'Warden of Evos Isle', 'src')
      expect(castWith(game, 'Wind Drake', { blue: 1, colorless: 1 }).ok).toBe(true)
      expect(castWith(game, 'Hill Giant', { red: 1, colorless: 2 }).ok).toBe(false)
      expect(castWith(game, 'Hill Giant', { red: 1, colorless: 3 }).ok).toBe(true)
    })

    it('Krosan Drover reduces creature spells with mana value 6 or greater by {2}', () => {
      const game = table()
      game.put(1, 'Krosan Drover', 'src')
      expect(castWith(game, 'Craw Wurm', { green: 2, colorless: 2 }).ok).toBe(true)
      expect(castWith(game, 'Hill Giant', { red: 1, colorless: 2 }).ok).toBe(false)
      expect(castWith(game, 'Hill Giant', { red: 1, colorless: 3 }).ok).toBe(true)
    })
  })
})

describe("c1d-authored-enchantments", () => {
  // C1D: authored enchantments with linked exile-all, controller-bound targets,
  // and multi-filter triggers.
  let cards: Map<string, any>

  const NAMES = ['Consulate Crackdown', 'Temporary Lockdown', 'Sigil of Sleep', 'Brokers Ascendancy',
    'Sol Ring', 'Grizzly Bears', 'Llanowar Elves', 'Serra Angel', 'Ajani Goldmane', 'Disenchant', 'Unsummon', 'Island',
    'Plains']

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const put = (seatId: number, name: string, id: string, zone = 'battlefieldCards') => {
      const card = copy(name, id, seatId)
      seats[seatId - 1][zone].push(card)
      return card
    }
    const cast = (seatId: number, name: string, id: string, targets: any = {}) => {
      const spell = put(seatId, name, id, 'handCards')
      state.prioritySeatId = seatId
      return castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets,
        getBattlefieldTriggeredAbilities) as any
    }
    const activate = (cardId: string, options: { index?: number, targetCardId?: string, targetCardIds?: string[],
      costPayments?: { cardIds: string[] }[], additional?: string[] } = {}) => activateLandAbility(seats, state, 1, cardId,
      options.index ?? 0, options.targetCardId, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      options.additional,
      undefined, undefined, undefined, undefined, undefined, options.targetCardIds, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, options.costPayments) as any
    const resolve = () => {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
      return resolved
    }
    const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)
    const answer = (seatId: number, choice: any) => {
      const answered: any = resolvePendingKeywordChoice(seats, state, seatId, choice)
      expect(answered.ok, answered.error).toBe(true)
      return answered
    }
    const view = (card: any) => {
      refreshBattlefieldRuleEffects(seats, state)
      return deriveCardCharacteristics(card, state.continuousEffects, seats, state) as any
    }
    const ids = (zone: any[]) => zone.map((card: any) => card.id)
    const onBattlefield = (seatId: number, id: string) => seats[seatId - 1].battlefieldCards.find((card: any) => card.id === id)
    return { seats, state, put, cast, activate, resolve, view, ids, onBattlefield, trigger, answer }
  }

  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()

  describe('C1D permanent spells', () => {
    it('casts each enchantment for its mana cost', () => {
      for (const [name, cost] of [['Consulate Crackdown', { white: 7 }], ['Temporary Lockdown', { white: 7 }],
        ['Brokers Ascendancy', { green: 8, white: 8, blue: 8 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card').ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Consulate Crackdown', () => {
    it('exiles your opponents\' artifacts until it leaves the battlefield', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'my-ring')
      game.put(2, 'Sol Ring', 'their-ring')
      game.put(2, 'Grizzly Bears', 'their-bear')
      expect(game.cast(1, 'Consulate Crackdown', 'crackdown').ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(ids(game.seats[1].exileCards)).toEqual(['their-ring'])
      expect(game.onBattlefield(1, 'my-ring')).toBeTruthy()
      expect(game.onBattlefield(2, 'their-bear')).toBeTruthy()
      // It leaves: the artifact returns.
      game.state.prioritySeatId = 2
      expect(game.cast(2, 'Disenchant', 'disenchant', { targetCardId: 'crackdown' }).ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'their-ring')).toBeTruthy()
      expect(game.seats[1].exileCards).toHaveLength(0)
    })

    it('exiles nothing if it left the battlefield before its trigger resolved', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'their-ring')
      expect(game.cast(1, 'Consulate Crackdown', 'crackdown').ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      game.state.prioritySeatId = 2
      expect(game.cast(2, 'Disenchant', 'disenchant', { targetCardId: 'crackdown' }).ok).toBe(true)
      game.resolve()
      game.resolve()
      expect(game.onBattlefield(2, 'their-ring')).toBeTruthy()
      expect(game.seats[1].exileCards).toHaveLength(0)
    })
  })

  describe('Temporary Lockdown', () => {
    it('exiles each nonland permanent with mana value 2 or less until it leaves', () => {
      const game = table()
      game.put(1, 'Llanowar Elves', 'my-elves')
      game.put(2, 'Grizzly Bears', 'their-bear')
      game.put(2, 'Serra Angel', 'their-angel')
      game.put(2, 'Plains', 'their-plains')
      expect(game.cast(1, 'Temporary Lockdown', 'lockdown').ok).toBe(true)
      game.resolve()
      game.resolve()
      expect(ids(game.seats[0].exileCards)).toEqual(['my-elves'])
      expect(ids(game.seats[1].exileCards)).toEqual(['their-bear'])
      expect(game.onBattlefield(2, 'their-angel')).toBeTruthy()
      expect(game.onBattlefield(2, 'their-plains')).toBeTruthy()
      expect(game.onBattlefield(1, 'lockdown')).toBeTruthy()
      game.state.prioritySeatId = 2
      expect(game.cast(2, 'Disenchant', 'disenchant', { targetCardId: 'lockdown' }).ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'my-elves')).toBeTruthy()
      expect(game.onBattlefield(2, 'their-bear')).toBeTruthy()
    })
  })

  describe('Sigil of Sleep', () => {
    it('returns a creature controlled by the damaged player, not one of yours', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'my-bear')
      game.put(1, 'Llanowar Elves', 'my-elves')
      game.put(2, 'Serra Angel', 'their-angel')
      expect(game.cast(1, 'Sigil of Sleep', 'sigil', { targetCardId: 'my-bear' }).ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'sigil').attachedToCardId).toBe('my-bear')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'my-bear', targetSeatId: 2, amount: 2, combatDamage: true }])
      expect(targetCardIds(game.state)).toEqual(['their-angel'])
      game.answer(1, { value: 'their-angel' })
      game.resolve()
      expect(game.ids(game.seats[1].handCards)).toEqual(['their-angel'])
    })

    it('doesn\'t trigger for another creature\'s damage', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'my-bear')
      game.put(1, 'Llanowar Elves', 'my-elves')
      game.put(2, 'Serra Angel', 'their-angel')
      expect(game.cast(1, 'Sigil of Sleep', 'sigil', { targetCardId: 'my-bear' }).ok).toBe(true)
      game.resolve()
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'my-elves', targetSeatId: 2, amount: 1, combatDamage: true }])
      expect(game.state.stack).toHaveLength(0)
      expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    })
  })

  describe('Brokers Ascendancy', () => {
    it('puts a +1/+1 counter on each creature you control and a loyalty counter on each planeswalker you control', () => {
      const game = table()
      game.put(1, 'Brokers Ascendancy', 'ascendancy')
      const bear = game.put(1, 'Grizzly Bears', 'my-bear')
      const ajani = game.put(1, 'Ajani Goldmane', 'ajani')
      // A planeswalker's loyalty is its numberCounter.
      ajani.numberCounter = 4
      const theirs = game.put(2, 'Grizzly Bears', 'their-bear')
      game.state.step = 'endStep'
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.view(bear)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(theirs)).toMatchObject({ power: 2, toughness: 2 })
      expect(ajani.numberCounter).toBe(5)
    })

    it('doesn\'t trigger at an opponent\'s end step', () => {
      const game = table()
      game.put(1, 'Brokers Ascendancy', 'ascendancy')
      game.state.step = 'endStep'
      game.state.activeSeatId = 2
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })
})

describe("c20c-authored-enchantments", () => {
  // C20C: authored enchantments (face form, AS3): statics with an Aura's land condition, upkeep damage per player, block triggers, mana, and two target players.
  let cards: Map<string, any>
  const NAMES = ['Goblin Caves', 'Karma', 'Ancient Runes', "Infiltrator's Magemark", 'Righteous Indignation', 'Sanctum of Fruitful Harvest',
    'Gleaming Splendor', 'Grizzly Bears', 'Hill Giant', 'Mountain', 'Swamp', 'Island', 'Sol Ring', 'Vampire Nighthawk', 'Goblin Piker',
    'Serra Angel', 'Wall of Omens', 'Shrine of Burning Rage', 'Sanctum of Tranquil Light', 'Mogg Fanatic']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const drain = (game: any, answer = 'yes') => {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) game.answer(choice.chooserSeatId, { value: answer })
      else game.resolve()
    }
  }

  describe('C20C casting', () => {
    it('casts the permanents for their mana cost', () => {
      for (const [name, cost] of [['Karma', { white: 2, colorless: 2 }], ['Ancient Runes', { red: 1, colorless: 2 }], ['Righteous Indignation', { white: 1, colorless: 2 }],
        ['Sanctum of Fruitful Harvest', { green: 1, colorless: 2 }], ['Gleaming Splendor', { white: 1, colorless: 1 }]] as const) {
        const game = table()
        const result = game.cast(1, name, 'card')
        expect(result?.ok, `${name}: ${result?.error}`).toBe(true)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('C20C Goblin Caves', () => {
    it("gives Goblin creatures +0/+2 only while the enchanted land is a basic Mountain, for every Goblin", () => {
      const game = table()
      game.put(1, 'Mountain', 'mountain')
      game.put(1, 'Goblin Piker', 'piker')
      game.put(2, 'Goblin Piker', 'their-piker')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Goblin Caves', 'caves').attachedToCardId = 'mountain'
      expect(stats(game, 'piker')).toEqual([2, 3])
      expect(stats(game, 'their-piker')).toEqual([2, 3])
      expect(stats(game, 'bears')).toEqual([2, 2])
      // Another land: the condition fails.
      const other = table()
      other.put(1, 'Island', 'island')
      other.put(1, 'Goblin Piker', 'piker')
      other.put(1, 'Goblin Caves', 'caves').attachedToCardId = 'island'
      expect(stats(other, 'piker')).toEqual([2, 1])
    })
  })

  describe('C20C Karma and Ancient Runes', () => {
    const upkeep = (game: any, seatId: number) => { game.trigger([{ type: 'turn-upkeep-begins', seatId }]); drain(game) }
    it('Karma deals each player at their upkeep damage equal to the Swamps they control', () => {
      const game = table()
      game.put(1, 'Karma', 'karma')
      game.put(1, 'Swamp', 's1')
      game.put(2, 'Swamp', 's2')
      game.put(2, 'Swamp', 's3')
      game.put(2, 'Mountain', 'm')
      upkeep(game, 2)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
      upkeep(game, 1)
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.seats[1].lifeTotal).toBe(18)
      // Nothing to deal with no Swamps.
      const none = table()
      none.put(1, 'Karma', 'karma')
      upkeep(none, 1)
      expect(none.seats[0].lifeTotal).toBe(20)
    })
    it('Ancient Runes deals each player at their upkeep damage equal to the artifacts they control', () => {
      const game = table()
      game.put(1, 'Ancient Runes', 'runes')
      game.put(1, 'Sol Ring', 'ring-1')
      game.put(2, 'Sol Ring', 'ring-2')
      game.put(2, 'Sol Ring', 'ring-3')
      game.put(2, 'Swamp', 'swamp')
      upkeep(game, 2)
      expect(game.seats[1].lifeTotal).toBe(18)
      upkeep(game, 1)
      expect(game.seats[0].lifeTotal).toBe(19)
    })
  })

  describe("C20C Infiltrator's Magemark", () => {
    it("gives enchanted creatures you control +1/+1 and makes them unblockable except by creatures with defender", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(2, 'Wall of Omens', 'wall')
      game.put(2, 'Hill Giant', 'blocker')
      game.put(1, "Infiltrator's Magemark", 'mark').attachedToCardId = 'bears'
      // The Aura's controller's creatures that are enchanted: Bears (enchanted by the Magemark itself).
      expect(stats(game, 'bears')).toEqual([3, 3])
      expect(stats(game, 'giant')).toEqual([3, 3])
      game.state.step = 'declareBlockers'
      game.state.activeSeatId = 1
      game.state.attackers = [{ cardId: 'bears', defenderSeatId: 2 }, { cardId: 'giant', defenderSeatId: 2 }]
      game.state.blockers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareBlocker(game.seats, game.state, 2, 'blocker', 'bears') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'wall', 'bears') as any).ok).toBe(true)
      expect((declareBlocker(game.seats, game.state, 2, 'blocker', 'giant') as any).ok).toBe(true)
    })
  })

  describe('C20C Righteous Indignation', () => {
    const blocked = (game: any, attacker: string, blockers: string[]) => {
      game.trigger([{ type: 'creature-becomes-blocked', cardId: attacker, seatId: 1, defenderSeatId: 2, blockerCount: blockers.length,
        blockerCardIds: blockers, combatCreatureCardIds: blockers }])
      drain(game)
    }
    it('gives each blocking creature +1/+1 when it blocks a black or red creature, not other creatures', () => {
      const game = table()
      game.put(1, 'Righteous Indignation', 'ri')
      game.put(1, 'Vampire Nighthawk', 'black')
      game.put(1, 'Hill Giant', 'red')
      game.put(1, 'Serra Angel', 'white')
      game.put(2, 'Grizzly Bears', 'blocker-1')
      game.put(2, 'Grizzly Bears', 'blocker-2')
      blocked(game, 'white', ['blocker-1'])
      expect(stats(game, 'blocker-1')).toEqual([2, 2])
      blocked(game, 'black', ['blocker-1', 'blocker-2'])
      expect(stats(game, 'blocker-1')).toEqual([3, 3])
      expect(stats(game, 'blocker-2')).toEqual([3, 3])
      blocked(game, 'red', ['blocker-2'])
      expect(stats(game, 'blocker-2')).toEqual([4, 4])
      expect(stats(game, 'blocker-1')).toEqual([3, 3])
    })
  })

  describe('C20C Sanctum of Fruitful Harvest', () => {
    it('adds one mana of a chosen color for each Shrine you control at the beginning of your first main phase', () => {
      const game = table()
      game.put(1, 'Sanctum of Fruitful Harvest', 'harvest')
      const shrine = game.put(1, 'Island', 'shrine')
      shrine.type_line = 'Enchantment — Shrine'
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.trigger([{ type: 'first-main-phase-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'first-main-phase-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      drain(game, 'R')
      expect(game.seats[0].manaCounters.red).toBe(2)
    })
  })

  describe('C20C Gleaming Splendor', () => {
    it("creates a Treasure when an opponent draws their second card each turn, not the first or yours", () => {
      const game = table()
      game.put(1, 'Gleaming Splendor', 'gs')
      game.trigger([{ type: 'card-drawn', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'card-drawn', seatId: 2 }])
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => /Treasure/.test(card.name))).toHaveLength(1)
      game.trigger([{ type: 'card-drawn', seatId: 1 }])
      game.trigger([{ type: 'card-drawn', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
    })
    it('lets two different target players each draw a card for {2}{W}, and refuses the same player twice', () => {
      const game = table()
      game.put(1, 'Gleaming Splendor', 'gs')
      const activate = (seats: number[]) => {
        const args: any[] = [game.seats, game.state, 1, 'gs', 0]
        args[20] = seats
        return (activateLandAbility as any)(...args)
      }
      expect(activate([2, 2]).ok).toBe(false)
      expect(activate([2]).ok).toBe(false)
      const result = activate([1, 2])
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.seats.map((seat: any) => seat.handCards.length)).toEqual([1, 1])
    })
  })
})

describe("c20d-authored-enchantments", () => {
  // C20D: authored enchantments (face form, AS3): Auras counting with `equippedBySource` ("the permanent this Aura is attached to") and a damage replacement for it.
  let cards: Map<string, any>
  const NAMES = ['Inviolability', 'Bravado', 'Blessing of the Nephilim', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Vampire Nighthawk', 'Island',
    'Sol Ring', 'Plains', 'Mountain', 'Swamp', 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const aura = (game: any, seatId: number, name: string, host: string) => {
    const card = game.put(seatId, name, `aura-${host}`)
    card.attachedToCardId = host
    return card
  }

  describe('C20D casting', () => {
    it('casts Inviolability, Bravado and Blessing of the Nephilim on a creature, and refuses a land', () => {
      for (const [name, cost] of [['Inviolability', { white: 1, colorless: 1 }], ['Bravado', { red: 1, colorless: 1 }], ['Blessing of the Nephilim', { white: 1 }]] as const) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(1, 'Island', 'island')
        expect(game.cast(1, name, 'bad', { targetCardId: 'island' }).ok, name).toBe(false)
        const result = game.cast(1, name, 'aura', { targetCardId: 'bears' })
        expect(result.ok, `${name}: ${result.error}`).toBe(true)
        game.resolve()
        expect(find(game, 'aura')?.attachedToCardId, name).toBe('bears')
      }
    })
  })

  describe('C20D Inviolability', () => {
    const hit = (game: any, targetCardId: string, amount = 3) => dealDamageForRules(game.seats, game.state, { sourceCardId: 'src', controllerSeatId: 2 },
      { sourceCardId: 'src', targetCardId }, [], () => amount)
    it('prevents all damage dealt to the enchanted creature and no other creature or player', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'host')
      game.put(1, 'Grizzly Bears', 'other')
      game.put(2, 'Hill Giant', 'src')
      aura(game, 1, 'Inviolability', 'host')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      hit(game, 'host')
      expect(find(game, 'host').damageMarked).toBe(0)
      hit(game, 'other', 1)
      expect(find(game, 'other').damageMarked).toBe(1)
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'src', controllerSeatId: 2 }, { sourceCardId: 'src', targetSeatId: 1 }, [], () => 2)
      expect(game.seats[0].lifeTotal).toBe(18)
    })
    it('protects the creature even when an opponent controls it, and stops when the Aura leaves', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'host')
      game.put(2, 'Hill Giant', 'src')
      aura(game, 1, 'Inviolability', 'host')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      hit(game, 'host')
      expect(find(game, 'host').damageMarked).toBe(0)
      game.seats[0].battlefieldCards = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      hit(game, 'host')
      expect(find(game, 'host').damageMarked).toBe(3)
    })
  })

  describe('C20D Bravado', () => {
    it('gives +1/+1 for each other creature you control: the enchanted creature itself is not counted', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'host')
      aura(game, 1, 'Bravado', 'host')
      expect(stats(game, 'host')).toEqual([2, 2])
      game.put(1, 'Hill Giant', 'a')
      game.put(1, 'Serra Angel', 'b')
      game.put(2, 'Hill Giant', 'theirs')
      expect(stats(game, 'host')).toEqual([4, 4])
    })
    it("counts all the creatures you control when the enchanted creature is an opponent's", () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'host')
      game.put(1, 'Hill Giant', 'a')
      game.put(1, 'Serra Angel', 'b')
      game.put(2, 'Hill Giant', 'theirs')
      aura(game, 1, 'Bravado', 'host')
      expect(stats(game, 'host')).toEqual([4, 4])
    })
  })

  describe('C20D Blessing of the Nephilim', () => {
    it('gives +1/+1 for each of the enchanted creature\'s colors', () => {
      const mono = table()
      mono.put(1, 'Serra Angel', 'host')
      aura(mono, 1, 'Blessing of the Nephilim', 'host')
      expect(stats(mono, 'host')).toEqual([5, 5])
      const noColor = table()
      // A colorless creature gets nothing.
      const colorless = noColor.put(1, 'Grizzly Bears', 'host')
      colorless.colors = []
      aura(noColor, 1, 'Blessing of the Nephilim', 'host')
      expect(stats(noColor, 'host')).toEqual([2, 2])
      const gold = table()
      const two = gold.put(1, 'Hill Giant', 'host')
      two.colors = ['R', 'G']
      aura(gold, 1, 'Blessing of the Nephilim', 'host')
      expect(stats(gold, 'host')).toEqual([5, 5])
    })
  })
})

describe("c21c-authored-planeswalkers", () => {
  // C21C: authored planeswalkers (Saheeli, Sublime Artificer; Lord Windgrace) Basri, Devoted Paladin, Deadly Complication and Ashling, the Extinguisher.
  let cards: Map<string, any>
  const NAMES = ['Saheeli, Sublime Artificer', 'Lord Windgrace', 'Grizzly Bears', 'Llanowar Elves', 'Island', 'Forest', 'Sol Ring',
    'Shock', 'Bonesplitter', 'Mountain', 'Deadly Complication', 'Basri, Devoted Paladin', 'Ashling, the Extinguisher']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const answerFirst = (game: any) => {
    for (let guard = 0; guard < 8 && game.state.pendingKeywordChoice; guard += 1) {
      const choice = game.state.pendingKeywordChoice
      const decision = choice.decision ?? {}
      const options = decision.options ?? choice.options ?? []
      if (decision.type === 'chooseObjects') game.answer(choice.chooserSeatId, { cardIds: options.slice(0, decision.max ?? 1).map((option: any) => option.id) })
      else game.answer(choice.chooserSeatId, { value: String(options[0]?.value ?? 'yes') })
    }
  }
  const drain = (game: any) => { for (let guard = 0; guard < 10 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) { if (game.state.pendingKeywordChoice) answerFirst(game); else game.resolve() } }
  const activateWith = (game: any, cardId: string, index: number, targetCardId?: string, secondTargetCardId?: string, targetCardIds?: string[]) => {
    const args: any[] = new Array(31).fill(undefined)
    Object.assign(args, { 0: game.seats, 1: game.state, 2: 1, 3: cardId, 4: index, 5: targetCardId, 14: secondTargetCardId, 19: targetCardIds })
    return (activateLandAbility as any)(...args) as any
  }
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }

  describe('C21C planeswalker spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Saheeli, Sublime Artificer', {}], ['Lord Windgrace', { black: 8, red: 8, green: 8 }], ['Basri, Devoted Paladin', { white: 7 }], ['Ashling, the Extinguisher', { black: 7 }]] as const) {
        const game = table()
        const casted = game.cast(1, name, 'card', {}, name.startsWith('Saheeli') ? { hybridManaPayments: ['blue', 'red'] } : undefined)
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Saheeli, Sublime Artificer', () => {
    it('makes a Servo whenever you cast a noncreature spell, but not a creature spell', () => {
      const game = table()
      game.view(walker(game, 'Saheeli, Sublime Artificer', 'saheeli', 5))
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 })?.ok).toBe(true)
      drain(game)
      const servos = () => game.seats[0].battlefieldCards.filter((card: any) => /Servo/.test(card.type_line ?? card.name))
      expect(servos()).toHaveLength(1)
      expect(game.cast(1, 'Grizzly Bears', 'bears')?.ok).toBe(true)
      drain(game)
      expect(servos()).toHaveLength(1)
    })
    it('-2 makes your artifact a copy of another artifact or creature you control until end of turn, and it stays an artifact', () => {
      const game = table()
      const saheeli = walker(game, 'Saheeli, Sublime Artificer', 'saheeli', 5)
      const ring = game.put(1, 'Sol Ring', 'ring')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      expect(activateWith(game, 'saheeli', 0, 'bear', 'ring').ok).toBe(false) // the first target must be an artifact
      expect(activateWith(game, 'saheeli', 0, 'ring', 'ring').ok).toBe(false) // another
      const started = activateWith(game, 'saheeli', 0, 'ring', 'bear')
      expect(started.ok, started.error).toBe(true)
      drain(game)
      expect(saheeli.numberCounter).toBe(3)
      const view = game.view(ring)
      expect(view).toMatchObject({ power: 2, toughness: 2 })
      expect(view.typeLine ?? view.type_line).toMatch(/Artifact/)
      expect(view.typeLine ?? view.type_line).toMatch(/Creature/)
      expect(game.view(bear)).toMatchObject({ power: 2, toughness: 2 })
    })
  })

  describe('Lord Windgrace', () => {
    it('+2 discards a card and draws a card, and an extra one when a land was discarded', () => {
      const lootWith = (discard: string) => {
        const game = table()
        walker(game, 'Lord Windgrace', 'windgrace', 5)
        game.put(1, discard, 'held', 'handCards')
        game.seats[0].mainDeck = [game.put(1, 'Forest', 'd1', 'mainDeck'), game.put(1, 'Forest', 'd2', 'mainDeck'), game.put(1, 'Forest', 'd3', 'mainDeck')]
        expect(game.activate('windgrace', { index: 0 }).ok).toBe(true)
        drain(game)
        return game
      }
      expect(lootWith('Island').seats[0].handCards).toHaveLength(2)
      expect(lootWith('Grizzly Bears').seats[0].handCards).toHaveLength(1)
    })
    it('-3 returns up to two target land cards from your graveyard to the battlefield, and refuses a nonland card', () => {
      const game = table()
      const windgrace = walker(game, 'Lord Windgrace', 'windgrace', 5)
      game.put(1, 'Forest', 'f1', 'graveyardCards')
      game.put(1, 'Island', 'f2', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.put(2, 'Mountain', 'theirs', 'graveyardCards')
      expect(game.activate('windgrace', { index: 1, targetCardIds: ['bear'] }).ok).toBe(false)
      expect(game.activate('windgrace', { index: 1, targetCardIds: ['theirs'] }).ok).toBe(false)
      const started = game.activate('windgrace', { index: 1, targetCardIds: ['f1', 'f2'] })
      expect(started.ok, started.error).toBe(true)
      drain(game)
      expect(windgrace.numberCounter).toBe(2)
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(expect.arrayContaining(['f1', 'f2']))
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bear'])
    })
    it('-11 destroys up to six nonland permanents and creates six forestwalking Cats once', () => {
      const game = table()
      walker(game, 'Lord Windgrace', 'windgrace', 11)
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Forest', 'forest')
      expect(game.activate('windgrace', { index: 2, targetCardIds: ['forest'] }).ok).toBe(false)
      const started = game.activate('windgrace', { index: 2, targetCardIds: ['bear', 'ring'] })
      expect(started.ok, started.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['forest'])
      const cats = game.seats[0].battlefieldCards.filter((card: any) => /Cat Warrior/.test(card.type_line ?? ''))
      expect(cats).toHaveLength(6)
      expect(game.view(cats[0])).toMatchObject({ power: 2, toughness: 2 })
      expect(JSON.stringify(game.view(cats[0]))).toMatch(/Forestwalk/i)
    })
    it('-11 with no targets still creates the six Cats', () => {
      const game = table()
      walker(game, 'Lord Windgrace', 'windgrace', 11)
      expect(game.activate('windgrace', { index: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => /Cat Warrior/.test(card.type_line ?? ''))).toHaveLength(6)
    })
  })

  describe('Deadly Complication', () => {
    const suspect = (game: any, id: string) => game.state.continuousEffects.push({ targetCardId: id, duration: 'permanent', layer: 'ability',
      operation: { type: 'addKeywords', keywords: ['Menace', "Can't block"] }, designation: 'suspected', id: `suspected-${id}`, timestamp: 1 })
    it('destroys a creature with the first mode alone', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear')
      const casted = game.cast(1, 'Deadly Complication', 'spell', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'bear' } } })
      expect(casted?.ok, casted?.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('bear')
    })
    it('puts a counter on a suspected creature you control with the second mode, and it may stop being suspected', () => {
      const game = table()
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      suspect(game, 'bear')
      const casted = game.cast(1, 'Deadly Complication', 'spell', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'bear' } } })
      expect(casted?.ok, casted?.error).toBe(true)
      game.resolve()
      answerFirst(game)
      expect(game.view(bear)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.state.continuousEffects.some((effect: any) => effect.designation === 'suspected')).toBe(false)
    })
    it('refuses a creature that is not suspected or not yours for the second mode, and does both modes at once', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'plain')
      game.put(2, 'Grizzly Bears', 'theirs')
      suspect(game, 'theirs')
      expect(game.cast(1, 'Deadly Complication', 'a', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'plain' } } })?.ok).toBe(false)
      expect(game.cast(1, 'Deadly Complication', 'b', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'theirs' } } })?.ok).toBe(false)
      const fresh = table()
      fresh.put(2, 'Llanowar Elves', 'elf')
      const mine = fresh.put(1, 'Grizzly Bears', 'mine')
      suspect(fresh, 'mine')
      const both = fresh.cast(1, 'Deadly Complication', 'both', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'elf' }, 1: { targetCardId: 'mine' } } })
      expect(both?.ok, both?.error).toBe(true)
      drain(fresh)
      expect(fresh.ids(fresh.seats[1].graveyardCards)).toContain('elf')
      expect(fresh.view(mine)).toMatchObject({ power: 3, toughness: 3 })
    })
  })

  describe('Basri, Devoted Paladin', () => {
    it('+1 puts a +1/+1 counter on up to one creature and gives it vigilance until end of turn', () => {
      const game = table()
      const basri = walker(game, 'Basri, Devoted Paladin', 'basri', 3)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('basri', { index: 0, targetCardIds: ['bear'] }).ok).toBe(true)
      drain(game)
      expect(basri.numberCounter).toBe(4)
      expect(game.view(bear)).toMatchObject({ power: 3, toughness: 3 })
      expect(JSON.stringify(game.view(bear))).toMatch(/Vigilance/i)
      game.state.turnNumber += 2
      expect(game.activate('basri', { index: 0, targetCardIds: [] }).ok).toBe(true) // up to one: none
      drain(game)
      expect(basri.numberCounter).toBe(5)
    })
    it('-1 puts a +1/+1 counter on each creature that attacks this turn, whoever controls it', () => {
      const game = table()
      const basri = walker(game, 'Basri, Devoted Paladin', 'basri', 3)
      const mine = game.put(1, 'Grizzly Bears', 'mine')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      const idle = game.put(1, 'Grizzly Bears', 'idle')
      expect(game.activate('basri', { index: 1 }).ok).toBe(true)
      drain(game)
      expect(basri.numberCounter).toBe(2)
      game.trigger([{ type: 'creature-attacks', cardId: 'mine', seatId: 1 }])
      drain(game)
      game.trigger([{ type: 'creature-attacks', cardId: 'theirs', seatId: 2 }])
      drain(game)
      expect(game.view(mine)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(theirs)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(idle)).toMatchObject({ power: 2, toughness: 2 })
    })
    it('-6 gives your creatures +2/+2 and flying until end of turn', () => {
      const game = table()
      walker(game, 'Basri, Devoted Paladin', 'basri', 6)
      const mine = game.put(1, 'Grizzly Bears', 'mine')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.activate('basri', { index: 2 }).ok).toBe(true)
      drain(game)
      expect(game.view(mine)).toMatchObject({ power: 4, toughness: 4 })
      expect(JSON.stringify(game.view(mine))).toMatch(/Flying/i)
      expect(game.view(theirs)).toMatchObject({ power: 2, toughness: 2 })
    })
    it('can\'t pay more loyalty than it has', () => {
      const game = table()
      walker(game, 'Basri, Devoted Paladin', 'basri', 5)
      expect(game.activate('basri', { index: 2 }).ok).toBe(false)
    })
  })

  describe('Ashling, the Extinguisher', () => {
    it('makes the damaged player sacrifice the creature you choose', () => {
      const game = table()
      game.put(1, 'Ashling, the Extinguisher', 'ashling')
      game.put(2, 'Grizzly Bears', 'a')
      game.put(2, 'Llanowar Elves', 'b')
      game.put(1, 'Grizzly Bears', 'mine')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'ashling', targetSeatId: 2, amount: 4, combatDamage: true }])
      drain(game)
      expect(game.seats[1].battlefieldCards).toHaveLength(1)
      expect(game.seats[1].graveyardCards).toHaveLength(1)
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(expect.arrayContaining(['ashling', 'mine']))
      expect(game.seats[0].graveyardCards).toHaveLength(0)
    })
    it('does not trigger on noncombat damage or damage to a creature', () => {
      const game = table()
      game.put(1, 'Ashling, the Extinguisher', 'ashling')
      game.put(2, 'Grizzly Bears', 'a')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'ashling', targetSeatId: 2, amount: 2 }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'ashling', targetCardId: 'a', amount: 4, combatDamage: true }])
      expect(game.state.stack.length).toBe(0)
    })
  })
})

describe("c21d-authored-planeswalkers", () => {
  // C21D: authored planeswalkers (Jace, Memory Adept; The Wanderer; The Royal Scions; Kaya, Geist Hunter).
  let cards: Map<string, any>
  const NAMES = ['Jace, Memory Adept', 'Grizzly Bears', 'Llanowar Elves', 'Island', 'Forest', 'Sol Ring', 'The Wanderer', 'Shock', 'Lightning Bolt', 'Savannah Lions', 'The Royal Scions', 'Kaya, Geist Hunter', 'Archangel Elspeth']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const answerFirst = (game: any) => {
    for (let guard = 0; guard < 8 && game.state.pendingKeywordChoice; guard += 1) {
      const choice = game.state.pendingKeywordChoice
      const decision = choice.decision ?? {}
      const options = decision.options ?? choice.options ?? []
      if (decision.type === 'chooseObjects') game.answer(choice.chooserSeatId, { cardIds: options.slice(0, decision.max ?? 1).map((option: any) => option.id) })
      else game.answer(choice.chooserSeatId, { value: String(options[0]?.value ?? 'yes') })
    }
  }
  const drain = (game: any) => { for (let guard = 0; guard < 10 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) { if (game.state.pendingKeywordChoice) answerFirst(game); else game.resolve() } }
  const activateWith = (game: any, cardId: string, index: number, options: { targetCardId?: string, targetSeatId?: number, targetCardIds?: string[], targetSeatIds?: number[] } = {}) => {
    const args: any[] = new Array(31).fill(undefined)
    Object.assign(args, { 0: game.seats, 1: game.state, 2: 1, 3: cardId, 4: index, 5: options.targetCardId, 7: options.targetSeatId, 19: options.targetCardIds, 20: options.targetSeatIds })
    return (activateLandAbility as any)(...args) as any
  }
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }
  const library = (game: any, seatId: number, count: number) => {
    game.seats[seatId - 1].mainDeck = Array.from({ length: count }, (_, index) => game.put(seatId, 'Island', `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('C21D planeswalker spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Jace, Memory Adept', { blue: 7 }], ['The Wanderer', { white: 8 }], ['The Royal Scions', { blue: 8, red: 8 }], ['Kaya, Geist Hunter', { white: 8, black: 8 }]] as const) {
        const game = table()
        const casted = game.cast(1, name, 'card')
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Jace, Memory Adept', () => {
    it('+1 draws a card and makes a target player mill a card', () => {
      const game = table()
      const jace = walker(game, 'Jace, Memory Adept', 'jace', 4)
      library(game, 1, 5)
      library(game, 2, 5)
      expect(activateWith(game, 'jace', 0, { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(jace.numberCounter).toBe(5)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[1].mainDeck).toHaveLength(4)
      expect(game.seats[1].graveyardCards).toHaveLength(1)
    })
    it('0 makes a target player (you too) mill ten cards', () => {
      const game = table()
      walker(game, 'Jace, Memory Adept', 'jace', 4)
      library(game, 2, 15)
      expect(activateWith(game, 'jace', 1, { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[1].mainDeck).toHaveLength(5)
      expect(game.seats[1].graveyardCards).toHaveLength(10)
      expect(game.seats[0].graveyardCards).toHaveLength(0)
    })
    it('-7 makes any number of target players each draw twenty cards, and none is allowed', () => {
      const game = table()
      const jace = walker(game, 'Jace, Memory Adept', 'jace', 7)
      library(game, 1, 25)
      library(game, 2, 25)
      const started = activateWith(game, 'jace', 2, { targetSeatIds: [1, 2] })
      expect(started.ok, started.error).toBe(true)
      drain(game)
      expect(jace.numberCounter).toBe(0)
      expect(game.seats[0].handCards).toHaveLength(20)
      expect(game.seats[1].handCards).toHaveLength(20)
      const solo = table()
      walker(solo, 'Jace, Memory Adept', 'jace', 7)
      library(solo, 1, 25)
      library(solo, 2, 25)
      expect(activateWith(solo, 'jace', 2, { targetSeatIds: [2] }).ok).toBe(true)
      drain(solo)
      expect(solo.seats[0].handCards).toHaveLength(0)
      expect(solo.seats[1].handCards).toHaveLength(20)
      const nobody = table()
      walker(nobody, 'Jace, Memory Adept', 'jace', 7)
      expect(activateWith(nobody, 'jace', 2, { targetSeatIds: [] }).ok).toBe(true)
    })
    it('can\'t pay more loyalty than it has', () => {
      const game = table()
      walker(game, 'Jace, Memory Adept', 'jace', 6)
      expect(activateWith(game, 'jace', 2, { targetSeatIds: [2] }).ok).toBe(false)
    })
  })

  describe('The Wanderer', () => {
    const shock = (game: any, seatId: number, target: { targetSeatId?: number, targetCardId?: string }, id: string) => {
      const casted = game.cast(seatId, 'Shock', id, target)
      expect(casted?.ok, casted?.error).toBe(true)
      game.resolve()
    }
    it('prevents noncombat damage to you and your other permanents, but not to opponents or to The Wanderer itself', () => {
      const game = table()
      const wanderer = walker(game, 'The Wanderer', 'wanderer', 5)
      game.view(wanderer)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      shock(game, 2, { targetSeatId: 1 }, 'a')
      expect(game.seats[0].lifeTotal).toBe(20)
      shock(game, 2, { targetCardId: 'bear' }, 'b')
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('bear')
      expect(bear.damageMarked ?? 0).toBe(0)
      shock(game, 1, { targetSeatId: 2 }, 'c')
      expect(game.seats[1].lifeTotal).toBe(18)
      shock(game, 1, { targetCardId: 'theirs' }, 'd')
      expect(game.ids(game.seats[1].graveyardCards)).toContain('theirs')
      expect(theirs).toBeDefined()
      // Damage to The Wanderer itself (a planeswalker no Shock can target here) is not prevented.
      const onSelf = applyReplacementEffects(game.seats, game.state, { type: 'damage', targetCardId: 'wanderer', amount: 2, sourceCardId: 'x' }) as any
      expect(onSelf.event.amount, JSON.stringify(onSelf.event)).toBe(2)
    })
    it('does not prevent combat damage', () => {
      const game = table()
      game.view(walker(game, 'The Wanderer', 'wanderer', 5))
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const combat = applyReplacementEffects(game.seats, game.state, { type: 'damage', targetSeatId: 1, amount: 3, combatDamage: true, sourceCardId: 'x' }) as any
      expect(combat.event.amount, JSON.stringify(combat.event)).toBe(3)
      const noncombat = applyReplacementEffects(game.seats, game.state, { type: 'damage', targetSeatId: 1, amount: 3, sourceCardId: 'x' }) as any
      expect(noncombat.event.amount ?? 0, JSON.stringify(noncombat.event)).toBe(0)
      const combatOnBear = applyReplacementEffects(game.seats, game.state, { type: 'damage', targetCardId: bear.id, amount: 2, combatDamage: true, sourceCardId: 'x' }) as any
      expect(combatOnBear.event.amount).toBe(2)
    })
    it('-2 exiles a creature with power 4 or greater and refuses a smaller one', () => {
      const game = table()
      const wanderer = walker(game, 'The Wanderer', 'wanderer', 5)
      const big = game.put(2, 'Grizzly Bears', 'big')
      big.power = 4
      big.toughness = 4
      game.put(2, 'Savannah Lions', 'small')
      expect(game.activate('wanderer', { index: 0, targetCardId: 'small' }).ok).toBe(false)
      expect(game.activate('wanderer', { index: 0, targetCardId: 'big' }).ok).toBe(true)
      drain(game)
      expect(wanderer.numberCounter).toBe(3)
      expect(game.ids(game.seats[1].exileCards)).toContain('big')
    })
  })

  describe('The Royal Scions', () => {
    it('+1 draws a card then discards a card', () => {
      const game = table()
      const scions = walker(game, 'The Royal Scions', 'scions', 3)
      library(game, 1, 5)
      game.put(1, 'Forest', 'held', 'handCards')
      expect(game.activate('scions', { index: 0 }).ok).toBe(true)
      drain(game)
      expect(scions.numberCounter).toBe(4)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].graveyardCards).toHaveLength(1)
    })
    it('the other +1 gives a creature +2/+0, first strike and trample until end of turn', () => {
      const game = table()
      const scions = walker(game, 'The Royal Scions', 'scions', 3)
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      expect(game.activate('scions', { index: 1, targetCardId: 'bear' }).ok).toBe(true)
      drain(game)
      expect(scions.numberCounter).toBe(4)
      expect(game.view(bear)).toMatchObject({ power: 4, toughness: 2 })
      expect(JSON.stringify(game.view(bear))).toMatch(/First strike/i)
      expect(JSON.stringify(game.view(bear))).toMatch(/Trample/i)
    })
    it('-8 draws four cards and, when you do, deals damage equal to the cards in your hand to any target', () => {
      const game = table()
      walker(game, 'The Royal Scions', 'scions', 8)
      library(game, 1, 10)
      game.put(1, 'Forest', 'held', 'handCards')
      expect(game.activate('scions', { index: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(5)
      expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption' })
      game.answer(1, { value: '2' })
      expect(game.seats[1].lifeTotal).toBe(20)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(15)
    })
    it('can\'t pay more loyalty than it has', () => {
      const game = table()
      walker(game, 'The Royal Scions', 'scions', 7)
      expect(game.activate('scions', { index: 2 }).ok).toBe(false)
    })
  })

  describe('Kaya, Geist Hunter', () => {
    const tokenOf = (game: any, seatId: number, word: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => new RegExp(word).test(card.type_line ?? ''))
    it('+1 gives your creatures deathtouch until end of turn and a counter on up to one of your creature tokens', () => {
      const game = table()
      const kaya = walker(game, 'Kaya, Geist Hunter', 'kaya', 3)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      const token = game.put(1, 'Grizzly Bears', 'token')
      token.isToken = true
      expect(game.activate('kaya', { index: 0, targetCardIds: ['bear'] }).ok).toBe(false) // not a token
      expect(game.activate('kaya', { index: 0, targetCardIds: ['theirs'] }).ok).toBe(false)
      expect(game.activate('kaya', { index: 0, targetCardIds: ['token'] }).ok).toBe(true)
      drain(game)
      expect(kaya.numberCounter).toBe(4)
      expect(JSON.stringify(game.view(bear))).toMatch(/Deathtouch/i)
      expect(JSON.stringify(game.view(theirs))).not.toMatch(/Deathtouch/i)
      expect(game.view(token)).toMatchObject({ power: 3, toughness: 3 })
      game.state.turnNumber += 2
      expect(game.activate('kaya', { index: 0, targetCardIds: [] }).ok).toBe(true)
    })
    it('-2 doubles the tokens you create until end of turn', () => {
      const game = table()
      const kaya = walker(game, 'Kaya, Geist Hunter', 'kaya', 3)
      walker(game, 'Archangel Elspeth', 'elspeth', 4)
      walker(game, 'Archangel Elspeth', 'theirs', 4, 2)
      game.view(kaya)
      expect(game.activate('kaya', { index: 1 }).ok).toBe(true)
      drain(game)
      expect(kaya.numberCounter).toBe(1)
      expect(game.activate('elspeth', { index: 0 }).ok).toBe(true)
      drain(game)
      expect(tokenOf(game, 1, 'Soldier')).toHaveLength(2)
    })
    it('-6 exiles every graveyard and makes a 1/1 flying Spirit for each card exiled', () => {
      const game = table()
      walker(game, 'Kaya, Geist Hunter', 'kaya', 6)
      game.put(1, 'Grizzly Bears', 'a', 'graveyardCards')
      game.put(1, 'Island', 'b', 'graveyardCards')
      game.put(2, 'Llanowar Elves', 'c', 'graveyardCards')
      expect(game.activate('kaya', { index: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].graveyardCards).toHaveLength(1) // Kaya herself, at 0 loyalty, goes there after
      expect(game.seats[1].graveyardCards).toHaveLength(0)
      expect(game.ids(game.seats[0].exileCards).concat(game.ids(game.seats[1].exileCards)).sort()).toEqual(['a', 'b', 'c'])
      const spirits = tokenOf(game, 1, 'Spirit')
      expect(spirits).toHaveLength(3)
      expect(game.view(spirits[0])).toMatchObject({ power: 1, toughness: 1 })
      expect(JSON.stringify(game.view(spirits[0]))).toMatch(/Flying/i)
    })
  })
})

describe("c21e-authored-leftovers", () => {
  const castSpell = __imp_castSpell_1
  // C21E: authored enchantments and spells from the leftover cards of the earlier pools.
  let cards: Map<string, any>
  const NAMES = ['Rising Waters', "Elminster's Simulacrum", 'Grizzly Bears', 'Llanowar Elves', 'Island', 'Forest', 'Savannah Lions', 'West Coast Expansion', 'Reversal of Fortune', 'Shock', 'Lightning Bolt', 'Celestial Mantle', 'Abomination', 'Goblin Piker']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const answerFirst = (game: any) => {
    for (let guard = 0; guard < 8 && game.state.pendingKeywordChoice; guard += 1) {
      const choice = game.state.pendingKeywordChoice
      const decision = choice.decision ?? {}
      const options = decision.options ?? choice.options ?? []
      if (decision.type === 'chooseObjects') game.answer(choice.chooserSeatId, { cardIds: options.slice(0, decision.max ?? 1).map((option: any) => option.id) })
      else game.answer(choice.chooserSeatId, { value: String(options[0]?.value ?? 'yes') })
    }
  }
  const drain = (game: any) => { for (let guard = 0; guard < 10 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) { if (game.state.pendingKeywordChoice) answerFirst(game); else game.resolve() } }

  describe('C21E spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Rising Waters', { blue: 8 }], ["Elminster's Simulacrum", { blue: 7 }], ['West Coast Expansion', { blue: 7 }], ['Reversal of Fortune', { red: 7 }], ['Celestial Mantle', { white: 6 }], ['Abomination', { black: 7 }]] as const) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'host')
        const casted = game.cast(1, name, 'card', name === 'Reversal of Fortune' ? { targetSeatId: 2 } : name === 'Celestial Mantle' ? { targetCardId: 'host' } : {})
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
      }
    })
  })

  describe('Rising Waters', () => {
    it('stops lands untapping in their controllers\' untap steps, but not other permanents', () => {
      const game = table()
      game.put(1, 'Rising Waters', 'waters')
      const forest = game.put(2, 'Forest', 'forest')
      const island = game.put(2, 'Island', 'island')
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      for (const card of [forest, island, bear]) card.rotation = 90
      expect(game.view(forest).doesNotUntap).toBe(true)
      expect(game.view(bear).doesNotUntap).toBeFalsy()
      advanceTurnWithCombat(game.seats, game.state, 1)
      expect(forest.rotation).toBe(90)
      expect(island.rotation).toBe(90)
      expect(bear.rotation).toBe(0)
    })
    it('untaps a land the player chooses at each player\'s upkeep, only for the player whose upkeep it is', () => {
      const game = table()
      game.put(1, 'Rising Waters', 'waters')
      const mine = game.put(1, 'Forest', 'mine')
      const mine2 = game.put(1, 'Island', 'mine2')
      const theirs = game.put(2, 'Forest', 'theirs')
      for (const card of [mine, mine2, theirs]) card.rotation = 90
      game.state.activeSeatId = 2
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      drain(game)
      expect(theirs.rotation).toBe(0)
      expect(mine.rotation).toBe(90)
      game.state.activeSeatId = 1
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      drain(game)
      expect([mine.rotation, mine2.rotation].filter((rotation) => rotation === 0)).toHaveLength(1)
    })
  })

  describe("Elminster's Simulacrum", () => {
    const copies = (game: any, name: string) => game.seats[0].battlefieldCards.filter((card: any) => card.name === name)
    it('creates a token copy of one target creature an opponent controls, and refuses your own or two of the same opponent\'s', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Llanowar Elves', 'elf')
      game.put(1, 'Savannah Lions', 'mine')
      expect(game.cast(1, "Elminster's Simulacrum", 'a', { targetCardIds: ['mine'] })?.ok).toBe(false)
      expect(game.cast(1, "Elminster's Simulacrum", 'b', { targetCardIds: ['bear', 'elf'] })?.ok).toBe(false)
      const casted = game.cast(1, "Elminster's Simulacrum", 'c', { targetCardIds: ['bear'] })
      expect(casted?.ok, casted?.error).toBe(true)
      drain(game)
      expect(copies(game, 'Grizzly Bears')).toHaveLength(1)
      expect(copies(game, 'Grizzly Bears')[0].isToken).toBe(true)
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(expect.arrayContaining(['bear', 'elf']))
    })
    it('may choose no target', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear')
      const casted = game.cast(1, "Elminster's Simulacrum", 'c', { targetCardIds: [] })
      expect(casted?.ok, casted?.error).toBe(true)
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
    })
  })

  describe('West Coast Expansion', () => {
    const library = (game: any, count: number) => {
      game.seats[0].mainDeck = Array.from({ length: count }, (_, index) => game.put(1, 'Island', `lib-${index}`, 'mainDeck'))
    }
    const cast = (game: any, xValue: number) => {
      const casted = game.cast(1, 'West Coast Expansion', 'spell', {}, { xValue })
      expect(casted?.ok, casted?.error).toBe(true)
      return game.resolve()
    }
    it('draws X cards and offers no free Hero spell below X = 5', () => {
      const game = table()
      library(game, 10)
      const hero = game.put(1, 'Grizzly Bears', 'hero', 'handCards')
      hero.type_line = 'Creature — Human Hero'
      cast(game, 3)
      expect(game.seats[0].handCards).toHaveLength(4)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
    })
    it('with X of 5 or more offers a Hero spell from your hand, castable without paying its mana cost, and a non-Hero is not offered', () => {
      const game = table()
      library(game, 10)
      const hero = game.put(1, 'Grizzly Bears', 'hero', 'handCards')
      hero.type_line = 'Creature — Human Hero'
      game.put(1, 'Llanowar Elves', 'elf', 'handCards')
      cast(game, 5)
      const manaAfterSpell = { ...game.seats[0].manaCounters }
      expect(game.seats[0].handCards).toHaveLength(2 + 5)
      expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'castOffer' })
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['hero'])
      const free = castSpell(game.seats, game.state, 1, 'hero', getCardSpellDefinition(hero), {}, [], { sourceZone: 'effect' }) as any
      expect(free.ok, free.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(manaAfterSpell) // the Hero spell cost nothing
      expect(game.state.stack.some((item: any) => item.cardSnapshot?.id === 'hero')).toBe(true)
    })
  })

  describe('Reversal of Fortune', () => {
    it('offers a copy of an instant or sorcery card in the opponent\'s hand, castable for free, and leaves their hand alone', () => {
      const game = table()
      const shock = game.put(2, 'Shock', 'shock', 'handCards')
      game.put(2, 'Grizzly Bears', 'bear', 'handCards')
      game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
      const casted = game.cast(1, 'Reversal of Fortune', 'reversal', { targetSeatId: 2 })
      expect(casted?.ok, casted?.error).toBe(true)
      game.resolve()
      const offer = game.state.pendingKeywordChoice?.decision
      expect(offer).toMatchObject({ type: 'castOffer' })
      expect(offer.options.map((option: any) => option.name).sort()).toEqual(['Lightning Bolt', 'Shock'])
      expect(offer.options.every((option: any) => option.copy === true)).toBe(true)
      const manaAfterSpell = { ...game.seats[0].manaCounters }
      const chosen = offer.options.find((option: any) => option.name === 'Shock')
      const free = castSpell(game.seats, game.state, 1, chosen.id, getCardSpellDefinition(chosen.spellCard), { targetSeatId: 2 }, [], { sourceZone: 'effect' }) as any
      expect(free.ok, free.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(manaAfterSpell)
      expect(game.ids(game.seats[1].handCards).sort()).toEqual(['bear', 'bolt', 'shock'])
      expect(shock).toBeDefined()
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('offers nothing when the opponent\'s hand has no instant or sorcery', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear', 'handCards')
      const casted = game.cast(1, 'Reversal of Fortune', 'reversal', { targetSeatId: 2 })
      expect(casted?.ok, casted?.error).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
    })
    it('can\'t target yourself', () => {
      const game = table()
      expect(game.cast(1, 'Reversal of Fortune', 'reversal', { targetSeatId: 1 })?.ok).toBe(false)
    })
  })

  describe('Celestial Mantle', () => {
    const damage = (game: any, sourceCardId: string, targetSeatId: number, sourceControllerSeatId: number, extra: any = {}) =>
      game.trigger([{ type: 'damage-dealt', sourceCardId, targetSeatId, amount: 5, combatDamage: true, sourceControllerSeatId, ...extra }])
    it('gives +3/+3 and doubles the enchanted creature\'s controller\'s life total when it deals combat damage to a player', () => {
      const game = table()
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const casted = game.cast(1, 'Celestial Mantle', 'mantle', { targetCardId: 'bear' })
      expect(casted?.ok, casted?.error).toBe(true)
      game.resolve()
      expect(game.view(bear)).toMatchObject({ power: 5, toughness: 5 })
      damage(game, 'bear', 2, 1)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(40)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('doubles the life total of the enchanted creature\'s controller, not the Aura\'s, and ignores damage to a creature or noncombat damage', () => {
      const game = table()
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      const casted = game.cast(1, 'Celestial Mantle', 'mantle', { targetCardId: 'theirs' })
      expect(casted?.ok, casted?.error).toBe(true)
      game.resolve()
      expect(game.view(theirs)).toMatchObject({ power: 5, toughness: 5 })
      damage(game, 'theirs', 1, 2)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(40)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'theirs', targetSeatId: 1, amount: 2, sourceControllerSeatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'theirs', targetCardId: 'bear', amount: 5, combatDamage: true, sourceControllerSeatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('Abomination', () => {
    const blocks = (game: any, blockerId: string, attackerId: string) => game.trigger([{ type: 'creature-blocks-creature', cardId: blockerId, targetCardId: attackerId, seatId: 2 }])
    const endOfCombat = (game: any) => { game.trigger([{ type: 'end-of-combat-step', seatId: 1 }]); drain(game) }
    it('destroys a green creature it blocks at end of combat, not before', () => {
      const game = table()
      game.put(1, 'Abomination', 'abomination')
      game.put(2, 'Grizzly Bears', 'bears')
      blocks(game, 'abomination', 'bears')
      drain(game)
      expect(game.onBattlefield(2, 'bears')).toBeDefined()
      endOfCombat(game)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.onBattlefield(1, 'abomination')).toBeDefined()
    })
    it('destroys a white creature that blocks it at end of combat', () => {
      const game = table()
      game.put(1, 'Abomination', 'abomination')
      game.put(2, 'Savannah Lions', 'lions')
      blocks(game, 'lions', 'abomination')
      drain(game)
      endOfCombat(game)
      expect(game.onBattlefield(2, 'lions')).toBeUndefined()
      expect(game.onBattlefield(1, 'abomination')).toBeDefined()
    })
    it('ignores a creature that is neither green nor white, and other creatures\' blocks', () => {
      const game = table()
      game.put(1, 'Abomination', 'abomination')
      game.put(2, 'Goblin Piker', 'piker')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Savannah Lions', 'friend')
      blocks(game, 'abomination', 'piker')
      blocks(game, 'piker', 'abomination')
      blocks(game, 'bears', 'friend')
      expect(game.state.stack.length).toBe(0)
      endOfCombat(game)
      expect(game.onBattlefield(2, 'piker')).toBeDefined()
      expect(game.onBattlefield(2, 'bears')).toBeDefined()
    })
  })
})

describe("c21f-authored-leftovers", () => {
  // C21F: authored spells from the leftover cards of the earlier pools.
  let cards: Map<string, any>
  const NAMES = ['Tip the Scales', 'Grizzly Bears', 'Llanowar Elves', 'Island', 'Forest', 'Savannah Lions', 'Hill Giant', "Lich-Knights' Conquest", 'Sol Ring', 'Shriekwood Devourer', "Momo's Heist", 'Ghazbán Ogre', 'Conjured Currency']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const answerFirst = (game: any) => {
    for (let guard = 0; guard < 8 && game.state.pendingKeywordChoice; guard += 1) {
      const choice = game.state.pendingKeywordChoice
      const decision = choice.decision ?? {}
      const options = decision.options ?? choice.options ?? []
      if (decision.type === 'chooseObjects') game.answer(choice.chooserSeatId, { cardIds: options.slice(0, decision.max ?? 1).map((option: any) => option.id) })
      else game.answer(choice.chooserSeatId, { value: String(options[0]?.value ?? 'yes') })
    }
  }
  const drain = (game: any) => { for (let guard = 0; guard < 12 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) { if (game.state.pendingKeywordChoice) answerFirst(game); else game.resolve() } }

  describe('C21F spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Tip the Scales', { black: 8 }], ["Lich-Knights' Conquest", { black: 8 }], ['Shriekwood Devourer', { green: 7 }], ["Momo's Heist", { red: 8 }], ['Ghazbán Ogre', { green: 8 }], ['Conjured Currency', { blue: 8 }]] as const) {
        const game = table()
        game.put(2, 'Sol Ring', 'artifact')
        const casted = game.cast(1, name, 'card', name === "Momo's Heist" ? { targetCardId: 'artifact' } : {})
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
      }
    })
  })

  describe('Tip the Scales', () => {
    it('sacrifices a creature, then gives all creatures -X/-X where X is its toughness', () => {
      const game = table()
      const giant = game.put(1, 'Hill Giant', 'giant') // 3/3
      const theirs = game.put(2, 'Grizzly Bears', 'bears') // 2/2
      const survivor = game.put(2, 'Hill Giant', 'big') // 3/3
      const casted = game.cast(1, 'Tip the Scales', 'spell')
      expect(casted?.ok, casted?.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('giant')
      expect(giant).toBeDefined()
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(expect.arrayContaining(['bears', 'big'])) // -3/-3 kills both
      expect(theirs).toBeDefined()
      expect(survivor).toBeDefined()
    })
    it('a small sacrifice leaves bigger creatures standing', () => {
      const game = table()
      game.put(1, 'Llanowar Elves', 'elf') // toughness 1
      const big = game.put(2, 'Hill Giant', 'big')
      game.put(2, 'Llanowar Elves', 'theirs')
      const casted = game.cast(1, 'Tip the Scales', 'spell')
      expect(casted?.ok, casted?.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('elf')
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['theirs'])
      expect(game.view(big)).toMatchObject({ power: 2, toughness: 2 })
    })
    it('does nothing more when you control no creature to sacrifice', () => {
      const game = table()
      const big = game.put(2, 'Hill Giant', 'big')
      const casted = game.cast(1, 'Tip the Scales', 'spell')
      expect(casted?.ok, casted?.error).toBe(true)
      drain(game)
      expect(game.view(big)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.seats[1].graveyardCards).toHaveLength(0)
    })
  })

  describe("Lich-Knights' Conquest", () => {
    it('sacrifices the artifacts, enchantments and tokens you choose and returns that many creature cards from your graveyard', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Grizzly Bears', 'token').isToken = true
      game.put(1, 'Island', 'island')
      game.put(1, 'Grizzly Bears', 'creature') // a nontoken, nonartifact creature stays
      game.put(1, 'Savannah Lions', 'g1', 'graveyardCards')
      game.put(1, 'Hill Giant', 'g2', 'graveyardCards')
      game.put(1, 'Llanowar Elves', 'g3', 'graveyardCards')
      game.put(1, 'Island', 'g4', 'graveyardCards')
      game.put(2, 'Hill Giant', 'theirs', 'graveyardCards')
      const casted = game.cast(1, "Lich-Knights' Conquest", 'spell')
      expect(casted?.ok, casted?.error).toBe(true)
      game.resolve()
      const offered = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id).sort()
      expect(offered).toEqual(['ring', 'token']) // only artifacts, enchantments and tokens you control
      answerFirst(game)
      const back = game.ids(game.seats[0].battlefieldCards).filter((id: string) => ['g1', 'g2', 'g3'].includes(id))
      expect(back).toHaveLength(2) // two permanents were sacrificed
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(expect.arrayContaining(['island', 'creature']))
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['theirs'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['ring', 'g4']))
    })
    it('returns nothing when you sacrifice nothing', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Savannah Lions', 'g1', 'graveyardCards')
      const casted = game.cast(1, "Lich-Knights' Conquest", 'spell')
      expect(casted?.ok, casted?.error).toBe(true)
      game.resolve()
      game.answer(1, { cardIds: [] })
      drain(game)
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['ring'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['g1']))
    })
    it('can\'t return more creature cards than your graveyard holds', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Grizzly Bears', 'token').isToken = true
      game.put(1, 'Savannah Lions', 'g1', 'graveyardCards')
      const casted = game.cast(1, "Lich-Knights' Conquest", 'spell')
      expect(casted?.ok, casted?.error).toBe(true)
      game.resolve()
      drain(game)
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['g1'])
    })
  })

  describe('Shriekwood Devourer', () => {
    const attack = (game: any, ids: string[]) => {
      game.state.attackers = ids.map((cardId) => ({ cardId, defenderSeatId: 2 }))
      game.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ids, defenderSeatId: 2 }])
    }
    const tapped = (game: any, count: number) => Array.from({ length: count }, (_, index) => {
      const land = game.put(1, 'Forest', `land-${index}`)
      land.rotation = 90
      return land
    })
    it('untaps up to X lands, X being the greatest power among the attackers, and not more', () => {
      const game = table()
      game.put(1, 'Shriekwood Devourer', 'devourer')
      game.put(1, 'Hill Giant', 'giant') // power 3
      game.put(1, 'Grizzly Bears', 'bears')
      const lands = tapped(game, 5)
      attack(game, ['giant', 'bears'])
      expect(game.state.stack.length).toBe(1)
      drain(game)
      expect(lands.filter((land: any) => land.rotation === 0)).toHaveLength(3)
    })
    it('only untaps your tapped lands, and fewer when fewer are tapped', () => {
      const game = table()
      game.put(1, 'Shriekwood Devourer', 'devourer')
      game.put(1, 'Hill Giant', 'giant')
      const lands = tapped(game, 2)
      const theirs = game.put(2, 'Forest', 'theirs')
      theirs.rotation = 90
      attack(game, ['giant'])
      drain(game)
      expect(lands.every((land: any) => land.rotation === 0)).toBe(true)
      expect(theirs.rotation).toBe(90)
    })
    it('does not trigger when an opponent attacks', () => {
      const game = table()
      game.put(1, 'Shriekwood Devourer', 'devourer')
      game.put(2, 'Hill Giant', 'giant')
      game.state.attackers = [{ cardId: 'giant', defenderSeatId: 1 }]
      game.trigger([{ type: 'attackers-declared', seatId: 2, attackerCardIds: ['giant'], defenderSeatId: 1 }])
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe("Momo's Heist", () => {
    it('gains control of an artifact for good, untaps it, gives it haste and marks it for sacrifice at the next end step', () => {
      const game = table()
      const ring = game.put(2, 'Sol Ring', 'ring')
      ring.rotation = 90
      const casted = game.cast(1, "Momo's Heist", 'heist', { targetCardId: 'ring' })
      expect(casted?.ok, casted?.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'ring')).toBeDefined()
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
      expect(game.onBattlefield(1, 'ring').rotation).toBe(0)
      expect(JSON.stringify(game.view(game.onBattlefield(1, 'ring')))).toMatch(/Haste/i)
      expect(game.onBattlefield(1, 'ring').sacrificeAtNextEndStepTurnNumber).toBe(2)
    })
    it('only targets an artifact', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast(1, "Momo's Heist", 'heist', { targetCardId: 'bears' })?.ok).toBe(false)
    })
  })

  describe('Ghazbán Ogre', () => {
    const upkeep = (game: any) => game.trigger([{ type: 'upkeep-begins', cardId: 'ogre', seatId: 1 }])
    it('goes to the player with the most life at its controller\'s upkeep', () => {
      const game = table()
      game.put(1, 'Ghazbán Ogre', 'ogre')
      game.seats[1].lifeTotal = 25
      upkeep(game)
      expect(game.state.stack.length).toBe(1)
      drain(game)
      expect(game.onBattlefield(2, 'ogre')).toBeDefined()
      expect(game.onBattlefield(1, 'ogre')).toBeUndefined()
    })
    it('stays when its controller has the most life, or when the highest life is tied', () => {
      const game = table()
      game.put(1, 'Ghazbán Ogre', 'ogre')
      upkeep(game) // 20 and 20: no player has more life than each other player
      expect(game.state.stack.length).toBe(0)
      game.seats[0].lifeTotal = 30
      upkeep(game)
      drain(game)
      expect(game.onBattlefield(1, 'ogre')).toBeDefined()
    })
  })

  describe('Conjured Currency', () => {
    const upkeep = (game: any) => game.trigger([{ type: 'upkeep-begins', cardId: 'currency', seatId: 1 }])
    it('may exchange control of itself and a permanent you neither own nor control', () => {
      const game = table()
      game.put(1, 'Conjured Currency', 'currency')
      game.put(2, 'Grizzly Bears', 'theirs')
      upkeep(game)
      drain(game)
      expect(game.onBattlefield(2, 'currency')).toBeDefined()
      expect(game.onBattlefield(1, 'theirs')).toBeDefined()
      expect(game.onBattlefield(1, 'currency')).toBeUndefined()
    })
    it('has no legal target when the only other permanents are yours or owned by you', () => {
      const game = table()
      game.put(1, 'Conjured Currency', 'currency')
      game.put(1, 'Grizzly Bears', 'mine')
      const stolen = game.put(2, 'Grizzly Bears', 'stolen')
      stolen.ownerSeatId = 1
      upkeep(game)
      drain(game)
      expect(game.onBattlefield(1, 'currency')).toBeDefined()
      expect(game.onBattlefield(2, 'stolen')).toBeDefined()
    })
  })
})
