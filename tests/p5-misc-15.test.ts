// Consolidated test suite (7 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, passPriority } from '../server/combat-rules.mjs'
import { evaluateQuantity } from '../server/engine/quantities.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { authoredByNames } from './support/authored-lookup'
import { table as baseTable, table as makeTable } from './support/c3-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("ej1c-way-cards", () => {
  const family = authoredByNames(["Way of the Pyromancer","Way of the Mentor","Way of the Necromancer","Way of the Wildspeaker","Way of the Healer","Way of the Deathbringer","Way of the Cryomancer","Avatar of Burgeoning Echoes"])

  // EJ1C: The Way of ... cards: empower on entering, loyalty counters on your planeswalkers, and loyalty abilities your planeswalkers have.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Jace Beleren', 'Lightning Bolt', 'Healing Salve', 'Chandra, Torch of Defiance']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const loyalty = (card: any) => getCounterAmount(card, 'loyalty')
  const jace = (game: any, seatId = 1) => game.tokens(seatId, 'Jace')[0]
  const enterWay = (game: any, name: string, id = 'way') => { game.enter(name, id); game.drain(); return jace(game) }
  // The index of the granted ability among the planeswalker's activated abilities (after its own two).
  const GRANTED = 2

  describe('EJ1C granted loyalty abilities', () => {
    it('Way of the Pyromancer: your planeswalkers have [+1]: Add {R}, once each turn among their loyalty abilities', () => {
      const game = table()
      const token = enterWay(game, 'Way of the Pyromancer')
      expect(loyalty(token)).toBe(2)
      const activated = game.activate(token.id, { index: GRANTED })
      expect(activated.ok, activated.error).toBe(true)
      expect(loyalty(token)).toBe(3)
      // (activate fills the pool to 20 first.)
      game.drain()
      expect(game.seats[0].manaCounters.red).toBe(21)
      // A second loyalty ability of the same permanent this turn is refused.
      expect(game.activate(token.id, { index: 0 }).ok).toBe(false)
      // A planeswalker card you control has it too (after its own three); an opponent's doesn't.
      const beleren = game.put(1, 'Jace Beleren', 'beleren')
      beleren.numberCounter = 3
      game.act('beleren', { index: 3 })
      expect(loyalty(beleren)).toBe(4)
      expect(game.seats[0].manaCounters.red).toBe(21)
      const theirs = game.put(2, 'Jace Beleren', 'theirs')
      theirs.numberCounter = 3
      expect(game.activate('theirs', { index: 3, seatId: 2 }).ok).toBe(false)
    })
    it('Way of the Wildspeaker: [−4] makes a 4/4 green Beast with trample', () => {
      const game = table()
      const token = enterWay(game, 'Way of the Wildspeaker')
      expect(loyalty(token)).toBe(7)
      game.act(token.id, { index: GRANTED })
      expect(loyalty(token)).toBe(3)
      const [beast] = game.tokens(1, 'Beast')
      expect(beast).toMatchObject({ power: 4, toughness: 4, colors: ['G'] })
      expect(game.view(beast).keywords).toContain('Trample')
    })
    it('Way of the Healer: [−2] makes a Cadet and surveils 1', () => {
      const game = table()
      const token = enterWay(game, 'Way of the Healer')
      game.act(token.id, { index: GRANTED })
      expect(loyalty(token)).toBe(3)
      expect(game.tokens(1, 'Cadet')).toHaveLength(1)
    })
    it('Way of the Deathbringer: [−2] you may sacrifice a creature; if you do, a Beast', () => {
      const game = table()
      const token = enterWay(game, 'Way of the Deathbringer')
      game.put(1, 'Grizzly Bears', 'bears')
      game.act(token.id, { index: GRANTED }, [['bears']])
      expect(game.find('bears')).toBeUndefined()
      expect(game.tokens(1, 'Beast')).toHaveLength(1)
      const other = table()
      const second = enterWay(other, 'Way of the Deathbringer')
      other.put(1, 'Grizzly Bears', 'bears')
      other.act(second.id, { index: GRANTED }, [[]])
      expect(other.find('bears')).toBeDefined()
      expect(other.tokens(1, 'Beast')).toHaveLength(0)
    })
    it('Way of the Cryomancer: [−3] copies your next instant or sorcery spell this turn', () => {
      const game = table()
      const token = enterWay(game, 'Way of the Cryomancer')
      game.act(token.id, { index: GRANTED })
      expect(loyalty(token)).toBe(2)
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(14)
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(11)
    })
    it('Avatar of Burgeoning Echoes: landfall empowers 2; [−10] puts a +1/+1 counter for each land you control', () => {
      const game = table()
      game.put(1, 'Avatar of Burgeoning Echoes', 'avatar')
      game.enter('Forest', 'forest')
      game.drain()
      const token = jace(game)
      expect(loyalty(token)).toBe(2)
      game.enter('Forest', 'their-forest', 2)
      game.drain()
      expect(loyalty(token)).toBe(2)
      expect(game.activate(token.id, { index: GRANTED, targetCardId: 'avatar' }).ok).toBe(false)
      token.numberCounter = 10
      game.put(1, 'Island', 'island')
      game.act(token.id, { index: GRANTED, targetCardId: 'avatar' })
      expect(getCounterAmount(game.find('avatar'), '+1/+1')).toBe(2)
    })
  })

  describe('EJ1C loyalty counters on your planeswalkers', () => {
    it('Way of the Mentor: whenever you gain life, each planeswalker you control gets a loyalty counter', () => {
      const game = table()
      const token = enterWay(game, 'Way of the Mentor')
      expect(loyalty(token)).toBe(5)
      const beleren = game.put(1, 'Jace Beleren', 'beleren')
      beleren.numberCounter = 3
      const theirs = game.put(2, 'Jace Beleren', 'theirs')
      theirs.numberCounter = 3
      game.run('Healing Salve', { targetSeatId: 1 }, { modeIndexes: [0] })
      expect(loyalty(token)).toBe(6)
      expect(loyalty(beleren)).toBe(4)
      expect(loyalty(theirs)).toBe(3)
      // An opponent's life gain doesn't trigger it.
      const salve = game.cast('Healing Salve', { targetSeatId: 2 }, { modeIndexes: [0] }, 2)
      expect(salve.ok, salve.error).toBe(true)
      game.trigger(salve.events ?? [])
      game.drain()
      expect(loyalty(token)).toBe(6)
    })
    it('Way of the Necromancer: whenever a creature you control dies, each planeswalker you control gets a loyalty counter', () => {
      const game = table()
      const token = enterWay(game, 'Way of the Necromancer')
      expect(loyalty(token)).toBe(2)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.kill('bears')
      game.drain()
      expect(loyalty(token)).toBe(3)
      game.kill('giant')
      game.drain()
      expect(loyalty(token)).toBe(3)
    })
  })
})

describe("eq1-mana-spent", () => {
  // EQ1: the mana spent to cast a spell: Converge, Adamant and amounts.
  let cards: Map<string, any>
  const NAMES = ['Painful Truths', 'Tajuru Stalwart', 'Ardenvale Paladin', 'Henge Walker', 'Steel Exemplar', 'Radiant Epicure', 'Tackle Artist',
    'Aberrant Manawurm', 'Muse Seeker', 'Molten Note', 'Prossh, Skyraider of Kher', 'Radiant Flames', 'Divination', 'Time Warp', 'Cloudshift', 'Counterspell',
    'Reanimate', 'Grizzly Bears', 'Hill Giant', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  function table() {
    const game = makeTable(cards)
    const drain = () => { while (game.state.stack.length && !game.state.pendingKeywordChoice) game.resolve() }
    // Cast with exactly this mana in the pool.
    const castWith = (name: string, id: string, mana: Record<string, number>, targets: any = {}, choices?: any) => {
      game.seats[0].manaCounters = { ...none, ...mana }
      const result = game.cast(1, name, id, targets, choices)
      expect(result.ok, result.error).toBe(true)
      return result
    }
    return { ...game, drain, castWith }
  }

  describe('Converge and Adamant (EQ1)', () => {
    it('counts the colors of mana spent on a spell (Painful Truths)', () => {
      for (const [mana, colors] of [[{ black: 3 }, 1], [{ black: 1, red: 1, colorless: 1 }, 2], [{ black: 1, red: 1, green: 1 }, 3]] as const) {
        const game = table()
        game.castWith('Painful Truths', 'truths', mana)
        game.drain()
        expect(game.seats[0].handCards).toHaveLength(colors)
        expect(game.seats[0].lifeTotal).toBe(20 - colors)
      }
    })

    it('enters with a counter for each color (Tajuru Stalwart), and none when it comes back without being cast', () => {
      const game = table()
      game.castWith('Tajuru Stalwart', 'stalwart', { green: 1, white: 1, blue: 1 })
      game.drain()
      expect(game.onBattlefield(1, 'stalwart').plusOneCounters).toBe(3)
      game.castWith('Cloudshift', 'cloudshift', { white: 1 }, { targetCardId: 'stalwart' })
      game.drain()
      expect(game.onBattlefield(1, 'stalwart').plusOneCounters ?? 0).toBe(0)
    })

    it('checks three mana of one color (Ardenvale Paladin, Henge Walker)', () => {
      const counters = (name: string, mana: Record<string, number>) => {
        const game = table()
        game.castWith(name, 'card', mana)
        game.drain()
        return game.onBattlefield(1, 'card').plusOneCounters ?? 0
      }
      expect(counters('Ardenvale Paladin', { white: 3, blue: 1 })).toBe(1)
      expect(counters('Ardenvale Paladin', { white: 2, blue: 2 })).toBe(0)
      expect(counters('Henge Walker', { red: 3 })).toBe(1)
      expect(counters('Henge Walker', { red: 2, green: 1 })).toBe(0)
      // Colorless isn't a color.
      expect(counters('Henge Walker', { colorless: 3 })).toBe(0)
    })

    it('enters without counters if two colors were spent (Steel Exemplar)', () => {
      const counters = (mana: Record<string, number>) => {
        const game = table()
        game.castWith('Steel Exemplar', 'exemplar', mana)
        game.drain()
        return game.onBattlefield(1, 'exemplar').plusOneCounters ?? 0
      }
      expect(counters({ colorless: 5 })).toBe(2)
      expect(counters({ colorless: 3, red: 2 })).toBe(2)
      expect(counters({ colorless: 3, red: 1, blue: 1 })).toBe(0)
    })

    it('reads it in the permanent\'s enters trigger (Radiant Epicure), not after it was reanimated', () => {
      const game = table()
      game.castWith('Radiant Epicure', 'epicure', { black: 1, red: 1, green: 1, colorless: 2 })
      game.drain()
      expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([23, 17])
      // Countered, then reanimated: no mana was spent on this permanent.
      const other = table()
      other.castWith('Radiant Epicure', 'epicure', { black: 1, red: 1, green: 1, colorless: 2 })
      expect(other.cast(2, 'Counterspell', 'counter', { stackObjectId: other.state.stack[0].id }).ok).toBe(true)
      other.drain()
      other.castWith('Reanimate', 'reanimate', { black: 1 }, { targetCardId: 'epicure' })
      other.drain()
      expect(other.onBattlefield(1, 'epicure')).toBeDefined()
      expect(other.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('the amount of mana spent (EQ1)', () => {
    it('counts the mana spent on the triggering spell (Tackle Artist, Aberrant Manawurm)', () => {
      const game = table()
      const artist = game.put(1, 'Tackle Artist', 'artist')
      const wurm = game.put(1, 'Aberrant Manawurm', 'wurm')
      const power = game.view(wurm).power
      game.castWith('Divination', 'divination', { blue: 3 })
      game.drain()
      expect(artist.plusOneCounters).toBe(1)
      expect(game.view(wurm).power).toBe(power + 3)
      game.castWith('Time Warp', 'warp', { blue: 5 }, { targetSeatId: 1 })
      game.drain()
      expect(artist.plusOneCounters).toBe(3)
      expect(game.view(wurm).power).toBe(power + 8)
    })

    it('remembers it when the spell was countered before the trigger resolves', () => {
      const game = table()
      const artist = game.put(1, 'Tackle Artist', 'artist')
      game.castWith('Time Warp', 'warp', { blue: 5 }, { targetSeatId: 1 })
      const spell = game.state.stack.find((item: any) => item.sourceCardId === 'warp')
      game.state.stack = game.state.stack.filter((item: any) => item !== spell)
      game.drain()
      expect(artist.plusOneCounters).toBe(2)
    })

    it('discards unless five mana was spent (Muse Seeker)', () => {
      const game = table()
      game.put(1, 'Muse Seeker', 'seeker')
      game.castWith('Time Warp', 'warp', { blue: 5 }, { targetSeatId: 1 })
      game.drain()
      expect(game.state.pendingKeywordChoice ?? null).toBe(null)
      expect(game.seats[0].handCards).toHaveLength(1)
    })

    it('counts X and the cost of a flashback cast (Molten Note)', () => {
      const game = table()
      const giant = game.put(2, 'Hill Giant', 'giant')
      giant.plusOneCounters = 20
      game.castWith('Molten Note', 'note', { red: 1, white: 1, colorless: 2 }, { targetCardId: 'giant', xValue: 2 }, { xValue: 2 })
      game.drain()
      expect(giant.damageMarked).toBe(4)
      const note = game.put(1, 'Molten Note', 'note-2', 'graveyardCards')
      game.seats[0].manaCounters = { ...none, red: 4, white: 4 }
      game.state.prioritySeatId = 1
      const result = castSpell(game.seats, game.state, 1, note.id, getCardSpellDefinition(note)!, { targetCardId: 'giant' },
        getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(giant.damageMarked).toBe(12)
    })

    it('counts commander tax in "when you cast this spell" (Prossh)', () => {
      const game = table()
      game.castWith('Prossh, Skyraider of Kher', 'prossh', { black: 1, red: 1, green: 1, colorless: 3 })
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Kobolds of Kher Keep')).toHaveLength(6)
    })

    it('deals damage counted by colors to each creature (Radiant Flames)', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      const giant = game.put(2, 'Hill Giant', 'giant')
      game.castWith('Radiant Flames', 'flames', { red: 2, blue: 1 })
      game.drain()
      expect(giant.damageMarked).toBe(2)
    })
  })
})

describe("ew1-entry-counters", () => {
  // EW1: entering with counters: from other permanents, chosen, escaped, cast from hand, counted; a card name chosen on entry.
  const NAMES = ['Grumgully, the Generous', 'Arwen, Weaver of Hope', 'Giada, Font of Hope', 'Serra Angel', 'Oath of Gideon', 'Jace Beleren',
    'Vampire Socialite', 'Vampire Noble', 'Grizzly Bears', 'Hill Giant', 'Elite Vanguard', 'Cloudshift', 'Ferocious Tigorilla', 'Grimdancer', 'Voracious Typhon',
    'Myojin of Cleansing Fire', 'Patched Plaything', "Boss's Chauffeur", 'Towering Titan', 'Wall of Wood', 'Inferno Project', 'Shock', 'Divination',
    'Ambitious Dragonborn', 'Unbreathing Horde', 'Walking Corpse', 'Meddling Mage', 'Nevermore', 'Hardened Scales', 'Raise the Alarm',
    'Gorma, the Gullet', 'Forest', 'Island', 'Swamp', 'Mountain', 'Plains', 'Icatian Javelineers']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = baseTable(cards)
    const refresh = () => refreshBattlefieldRuleEffects(game.seats, game.state)
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        refresh()
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = choice.decision?.options ?? choice.options ?? []
        game.answer(choice.chooserSeatId, { value: queue.shift() ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      }
    }
    const castAndResolve = (name: string, id: string, targets: any = {}, answers: string[] = []) => {
      for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 9
      refresh()
      const cast = game.cast(1, name, id, targets)
      expect(cast.ok, cast.error).toBe(true)
      drain(answers)
      return game.onBattlefield(1, id)
    }
    const kill = (id: string) => {
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
      game.trigger(events)
    }
    return { ...game, refresh, drain, castAndResolve, kill }
  }
  const counters = (card: any) => card?.plusOneCounters ?? 0

  describe('EW1 counters from other permanents', () => {
    it('gives each other non-Human creature you control a counter, however it enters (Grumgully, the Generous)', () => {
      const game = table()
      game.put(1, 'Grumgully, the Generous', 'grumgully')
      expect(counters(game.castAndResolve('Grizzly Bears', 'bears'))).toBe(1)
      expect(counters(game.castAndResolve('Elite Vanguard', 'human'))).toBe(0)
      expect(counters(game.onBattlefield(1, 'grumgully'))).toBe(0)
      // Blinked: it enters without being cast.
      game.castAndResolve('Cloudshift', 'cloudshift', { targetCardId: 'bears' })
      expect(counters(game.onBattlefield(1, 'bears'))).toBe(1)
      // Tokens (Soldiers aren't Human).
      game.castAndResolve('Raise the Alarm', 'alarm')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken).map(counters)).toEqual([1, 1])
      // An opponent's creature gets none.
      game.put(2, 'Hill Giant', 'giant')
      game.trigger([{ type: 'permanent-entered', cardId: 'giant', seatId: 2 }])
      expect(counters(game.seats[1].battlefieldCards[0])).toBe(0)
    })

    it('counts from the source as it enters (Arwen, Weaver of Hope), with counter replacements', () => {
      const game = table()
      const arwen = game.put(1, 'Arwen, Weaver of Hope', 'arwen')
      const toughness = Number(arwen.toughness)
      expect(counters(game.castAndResolve('Grizzly Bears', 'bears'))).toBe(toughness)
      arwen.plusOneCounters = 2
      expect(counters(game.castAndResolve('Grizzly Bears', 'bears-2'))).toBe(toughness + 2)
      game.put(1, 'Hardened Scales', 'scales')
      expect(counters(game.castAndResolve('Grizzly Bears', 'bears-3'))).toBe(toughness + 3)
    })

    it('counts the Angels you already control (Giada, Font of Hope)', () => {
      const game = table()
      game.put(1, 'Giada, Font of Hope', 'giada')
      expect(counters(game.castAndResolve('Serra Angel', 'angel'))).toBe(1)
      expect(counters(game.castAndResolve('Serra Angel', 'angel-2'))).toBe(2)
      game.castAndResolve('Cloudshift', 'cloudshift', { targetCardId: 'angel' })
      expect(counters(game.onBattlefield(1, 'angel'))).toBe(2)
      expect(counters(game.castAndResolve('Grizzly Bears', 'bears'))).toBe(0)
    })

    it('adds loyalty counters (Oath of Gideon) and waits for its condition (Vampire Socialite)', () => {
      cards.get('Jace Beleren').loyalty = '3'
      const game = table()
      game.put(1, 'Oath of Gideon', 'oath')
      expect(game.castAndResolve('Jace Beleren', 'jace').numberCounter).toBe(4)
      const vampires = table()
      vampires.put(1, 'Vampire Socialite', 'socialite')
      expect(counters(vampires.castAndResolve('Vampire Noble', 'noble'))).toBe(0)
      vampires.castAndResolve('Shock', 'shock', { targetSeatId: 2 })
      expect(vampires.seats[1].lifeTotal).toBe(18)
      expect(counters(vampires.castAndResolve('Vampire Noble', 'noble-2'))).toBe(1)
    })
  })

  describe('EW1 counters of its own', () => {
    it('asks for the counter it enters with (Ferocious Tigorilla, Grimdancer)', () => {
      const game = table()
      const tigorilla = game.castAndResolve('Ferocious Tigorilla', 'tigorilla', {}, ['menace'])
      expect([tigorilla.menaceCounters ?? 0, tigorilla.trampleCounters ?? 0]).toEqual([1, 0])
      const dancer = game.castAndResolve('Grimdancer', 'dancer', {}, ['menace,lifelink'])
      expect([dancer.menaceCounters ?? 0, dancer.deathtouchCounters ?? 0, dancer.lifelinkCounters ?? 0]).toEqual([1, 0, 1])
    })

    it('escapes with counters, and enters without them from hand (Voracious Typhon)', () => {
      const game = table()
      expect(counters(game.castAndResolve('Voracious Typhon', 'hand'))).toBe(0)
      const typhon = game.put(1, 'Voracious Typhon', 'escaped', 'graveyardCards')
      for (const id of ['g1', 'g2', 'g3', 'g4']) game.put(1, 'Forest', id, 'graveyardCards')
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 9
      game.state.prioritySeatId = 1
      const cast = castSpell(game.seats, game.state, 1, typhon.id, getCardSpellDefinition(typhon), { sourceZone: 'escape',
        escapeCardIds: ['g1', 'g2', 'g3', 'g4'] } as any, getBattlefieldTriggeredAbilities, { sourceZone: 'escape', escapeCardIds: ['g1', 'g2', 'g3', 'g4'] } as any) as any
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(counters(game.onBattlefield(1, 'escaped'))).toBe(3)
    })

    it('enters with counters only if cast from hand (Myojin of Cleansing Fire, Patched Plaything)', () => {
      const game = table()
      expect(game.castAndResolve('Myojin of Cleansing Fire', 'myojin').divinityCounters).toBe(1)
      const plaything = game.castAndResolve('Patched Plaything', 'plaything')
      expect(game.view(plaything).power).toBe(Number(plaything.power) - 2)
      game.castAndResolve('Cloudshift', 'cloudshift', { targetCardId: 'plaything' })
      expect(game.view(game.onBattlefield(1, 'plaything')).power).toBe(Number(plaything.power))
    })

    it('counts the battlefield and graveyard without itself', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Hill Giant', 'theirs')
      const chauffeur = game.castAndResolve("Boss's Chauffeur", 'chauffeur')
      expect(counters(chauffeur)).toBe(3)
      game.castAndResolve('Grizzly Bears', 'bears-2')
      expect(counters(chauffeur)).toBe(4)
      game.kill('chauffeur')
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Citizen')).toHaveLength(4)
      // Toughness 2 + 3 + 2 + 4 Citizens.
      expect(counters(game.castAndResolve('Towering Titan', 'titan'))).toBe(11)
    })

    it('counts cards in the graveyard (Inferno Project, Ambitious Dragonborn, Unbreathing Horde)', () => {
      const game = table()
      game.put(1, 'Shock', 'shock', 'graveyardCards')
      game.put(1, 'Divination', 'divination', 'graveyardCards')
      game.put(2, 'Divination', 'theirs', 'graveyardCards')
      expect(counters(game.castAndResolve('Inferno Project', 'project'))).toBe(4)
      const dragonborn = table()
      dragonborn.put(1, 'Grizzly Bears', 'bears')
      expect(counters(dragonborn.castAndResolve('Ambitious Dragonborn', 'one'))).toBe(2)
      dragonborn.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      expect(counters(dragonborn.castAndResolve('Ambitious Dragonborn', 'two'))).toBe(3)
      const horde = table()
      horde.put(1, 'Walking Corpse', 'corpse')
      horde.put(1, 'Walking Corpse', 'dead', 'graveyardCards')
      horde.put(1, 'Grizzly Bears', 'bears')
      const entered = horde.castAndResolve('Unbreathing Horde', 'horde')
      expect(counters(entered)).toBe(2)
      // Damage to it is prevented, and a counter is removed.
      horde.castAndResolve('Shock', 'shock', { targetCardId: 'horde' })
      expect(entered.damageMarked).toBe(0)
      expect(counters(entered)).toBe(1)
    })

    it('counts the creatures that died under your control, for nontoken creatures (Gorma, the Gullet)', () => {
      const game = table()
      game.put(1, 'Gorma, the Gullet', 'gorma')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(counters(game.castAndResolve('Hill Giant', 'giant'))).toBe(0)
      game.kill('bears')
      game.drain()
      expect(counters(game.castAndResolve('Hill Giant', 'giant-2'))).toBe(1)
      game.castAndResolve('Raise the Alarm', 'alarm')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken).map(counters)).toEqual([0, 0])
    })
  })

  describe('EW1 a card name chosen on entry', () => {
    it("stops spells with the chosen name (Meddling Mage, Nevermore), both players' and only while it is there", () => {
      for (const name of ['Meddling Mage', 'Nevermore']) {
        const game = table()
        game.refresh()
        const cast = game.cast(1, name, 'namer')
        expect(cast.ok, cast.error).toBe(true)
        game.resolve()
        expect(game.state.pendingKeywordChoice).toBeTruthy()
        game.answer(1, { value: 'Shock' })
        game.drain()
        expect(game.onBattlefield(1, 'namer').chosenCardName).toBe('Shock')
        game.refresh()
        expect(game.cast(1, 'Shock', 'mine', { targetSeatId: 2 }).ok).toBe(false)
        expect(game.cast(2, 'Shock', 'theirs', { targetSeatId: 1 }).ok).toBe(false)
        expect(game.cast(2, 'Divination', 'other').ok || game.state.activeSeatId !== 2).toBe(true)
        game.seats[0].battlefieldCards.splice(0)
        game.refresh()
        expect(game.cast(1, 'Shock', 'again', { targetSeatId: 2 }).ok).toBe(true)
      }
    })
  })
})

describe("ex2-exert", () => {
  // EX2: "You may exert this creature as it attacks. When you do, ..." and
  // "Whenever you exert a creature, ..." (701.43): the choice as the attacker is
  // declared, the exerted creature doesn't untap next time, and the triggers.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Hooded Brawler', 'Trueheart Twins', 'Battlefield Scavenger', 'Grizzly Bears'])
  })

  function table(names: Record<string, string>) {
    const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    for (const [id, name] of Object.entries(names)) seats[0].battlefieldCards.push(copy(name, id))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
    refreshBattlefieldRuleEffects(seats, state)
    const attack = (id: string, exert?: boolean) =>
      declareAttacker(seats, state, 1, id, 2, undefined, undefined, undefined, undefined, exert) as any
    // The active player passes after declaring attackers: the triggers go on the stack.
    const finish = () => {
      for (const seatId of [1, 2]) {
        const passed: any = passPriority(seats, state, seatId, getBattlefieldTriggeredAbilities)
        expect(passed.ok, passed.error).toBe(true)
        for (const key of Object.keys(state)) delete state[key]
        Object.assign(state, passed.turnState)
      }
      return state.stack.filter((item: any) => item.kind === 'triggeredAbility').map((item: any) => item.sourceCardId).sort()
    }
    const resolveAll = () => {
      for (let guard = 0; state.stack.length > 0; guard += 1) {
        expect(guard).toBeLessThan(10)
        const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
      }
    }
    const card = (id: string) => seats[0].battlefieldCards.find((item: any) => item.id === id)
    const power = (id: string) => Number(deriveCardCharacteristics(card(id), state.continuousEffects ?? [], seats, state).power)
    return { seats, state, attack, finish, resolveAll, card, power }
  }

  describe('exert as it attacks (EX2)', () => {
    it('exerts as it attacks: "when you do" it gets +2/+2, and it won\'t untap next time (Hooded Brawler)', () => {
      const game = table({ brawler: 'Hooded Brawler' })
      expect(game.attack('brawler', true).ok).toBe(true)
      expect(game.finish()).toEqual(['brawler'])
      game.resolveAll()
      expect(game.power('brawler')).toBe(5)
      expect(game.card('brawler').doesNotUntapNextTurn).toBe(true)
    })

    it('attacks without exerting: no trigger, it untaps as usual', () => {
      const game = table({ brawler: 'Hooded Brawler' })
      expect(game.attack('brawler').ok).toBe(true)
      expect(game.finish()).toEqual([])
      expect(game.power('brawler')).toBe(3)
      expect(game.card('brawler').doesNotUntapNextTurn).toBeUndefined()
    })

    it('can\'t exert a creature without the ability', () => {
      const game = table({ bears: 'Grizzly Bears' })
      expect(game.attack('bears', true).ok).toBe(false)
      expect(game.state.attackers).toEqual([])
    })

    it('triggers "whenever you exert a creature" for another creature and for itself (Trueheart Twins, Battlefield Scavenger)', () => {
      const game = table({ brawler: 'Hooded Brawler', twins: 'Trueheart Twins', scavenger: 'Battlefield Scavenger' })
      expect(game.attack('brawler', true).ok).toBe(true)
      expect(game.attack('scavenger', true).ok).toBe(true)
      // The Brawler's "when you do"; the Twins and the Scavenger, once for each exerted creature.
      expect(game.finish()).toEqual(['brawler', 'scavenger', 'scavenger', 'twins', 'twins'])
    })
  })
})

describe("ey1-entry-choices", () => {
  const family = authoredByNames(["Alloy Golem","Shifting Sky","Ward Sliver","Voice of All","Order of the Stars","Diamond Mare","Diamond Knight","Curse of Wizardry","Pentarch Paladin","Lurebound Scarecrow","Chameleon Spirit","Prismatic Ward","Story Circle","Prismatic Circle","Circle of Affliction","Shared Triumph","Engineered Plague","Rally the Ranks","Plague Engineer","Cover of Darkness","Steely Resolve","Radiant Destiny","Adaptive Automaton","Xenograft","An-Zerrin Ruins","Collective Inferno","Circle of Solace","Kindred Discovery","Species Specialist","Bloodline Pretender","From the Rubble","Kindred Boon","Metallic Mimic","Etchings of the Chosen","Molten Echoes","Titan of Littjara","Realmwalker","Declaration of Naught","Silverquill Silencer","Convincing Mirage","Phantasmal Terrain","Realmwright","Roots of Life","Nyxathid","Pallimud","Lost Order of Jarkeld","Haunting Apparition","Skyshroud War Beast","Entropic Specter","Saskia the Unyielding","Stuffy Doll","Palace Siege","Citadel Siege","Outpost Siege","Frostcliff Siege","Barrensteppe Siege","Battle of Hoover Dam","Phenomenon Investigators"])

  // EY1: a choice made as a permanent enters, and what uses it.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Shock', 'Lightning Bolt', 'Forest', 'Island', 'Plains', 'Swamp', 'Mountain', 'Llanowar Elves', 'Elvish Mystic', 'Ornithopter',
    'Elite Vanguard', 'Savannah Lions', 'Goblin Piker', 'Craw Wurm', 'Reanimate', 'Walking Corpse', 'Divination', 'Healing Salve', 'Wind Drake', 'Raging Goblin', 'Predatory Sliver', 'Wild Nacatl', 'Elvish Warrior', 'Cloudshift', 'Wasteland']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })

  // The card on the battlefield of seat 1 with its choice made.
  function table(name?: string, choice: any = {}) {
    const game = familyTable(cards)
    if (name) Object.assign(game.put(1, name, 'source'), choice)
    const hit = (sourceCardId: string, to: { seat?: number, card?: string }, amount: number) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      expect(dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) },
        { sourceCardId, ...(to.card ? { targetCardId: to.card } : { targetSeatId: to.seat }) }, events, () => amount)).toBeUndefined()
      game.trigger(events)
    }
    const stats = (id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
    const has = (id: string, keyword: string) => game.view(game.find(id)).keywords.some((entry: string) => entry.toLowerCase() === keyword.toLowerCase())
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const counters = (id: string, type = '+1/+1') => game.find(id)?.counters?.[type] ?? game.find(id)?.plusOneCounters ?? 0
    return { ...game, hit, stats, has, life, counters }
  }
  const color = (name: string) => ({ chosenManaColor: name })
  const type = (name: string) => ({ chosenCreatureType: name })
  const option = (name: string) => ({ chosenOption: name })
  const player = (id: number) => ({ chosenOpponentSeatId: id })

  describe('EY1 the choice', () => {
    it('is made as a cast permanent enters, for each kind of choice', () => {
      for (const [name, answer, field, value] of [['Alloy Golem', 'R', 'chosenManaColor', 'red'], ['Shared Triumph', 'Goblin', 'chosenCreatureType', 'Goblin'], ['Nyxathid', '2', 'chosenOpponentSeatId', 2],
        ['Saskia the Unyielding', '2', 'chosenOpponentSeatId', 2], ['Realmwright', 'Swamp', 'chosenOption', 'Swamp'], ['Palace Siege', 'Dragons', 'chosenOption', 'Dragons']] as const) {
        const game = table()
        const cast = game.cast(name, {}, {})
        expect(cast.ok, `${name}: ${cast.error}`).toBe(true)
        game.resolve()
        const choice = game.choice()
        if (choice) {
          const offered = game.offered()
          game.answer(choice.chooserSeatId, { value: offered.find((entry: any) => String(entry).toLowerCase() === answer.toLowerCase() || String(entry).endsWith(answer)) ?? answer })
        }
        game.drain()
        const entered = game.find(`${name}-spell`)
        expect(entered, name).toBeTruthy()
        expect(entered[field], name).toBe(value)
      }
    })
    it('is made when it is put onto the battlefield another way', () => {
      const game = table()
      game.put(1, 'Voice of All', 'voice', 'graveyardCards')
      game.run('Reanimate', { targetCardId: 'voice' }, {}, ['B'])
      expect(game.has('voice', 'Protection from black')).toBe(true)
    })
  })

  describe('EY1 a chosen color', () => {
    it('sets colors (Alloy Golem, Shifting Sky)', () => {
      const golem = table('Alloy Golem', color('blue'))
      expect(golem.view(golem.find('source')).colors).toEqual(['U'])
      const sky = table('Shifting Sky', color('black'))
      sky.put(2, 'Grizzly Bears', 'bears')
      sky.put(2, 'Forest', 'forest')
      expect(sky.view(sky.find('bears')).colors).toEqual(['B'])
      expect(sky.view(sky.find('forest')).colors).toEqual([])
    })
    it('gives protection (Ward Sliver, Voice of All, Order of the Stars)', () => {
      for (const name of ['Voice of All', 'Order of the Stars', 'Ward Sliver']) {
        const game = table(name, color('red'))
        game.state.activeSeatId = 2
        expect(game.cast('Shock', { targetCardId: 'source' }, {}, 2).ok, name).toBe(false)
        const other = table(name, color('blue'))
        other.state.activeSeatId = 2
        expect(other.cast('Shock', { targetCardId: 'source' }, {}, 2).ok, name).toBe(true)
      }
      const slivers = table('Ward Sliver', color('red'))
      slivers.put(2, 'Predatory Sliver', 'sliver')
      slivers.put(2, 'Grizzly Bears', 'bears')
      expect([slivers.has('sliver', 'Protection from red'), slivers.has('bears', 'Protection from red')]).toEqual([true, false])
    })
    it('triggers on spells of the color (Diamond Mare, Diamond Knight, Curse of Wizardry)', () => {
      const mare = table('Diamond Mare', color('red'))
      mare.run('Shock', { targetSeatId: 2 })
      expect(mare.life(1)).toBe(21)
      mare.run('Divination')
      expect(mare.life(1)).toBe(21)
      const knight = table('Diamond Knight', color('blue'))
      knight.run('Divination')
      knight.run('Shock', { targetSeatId: 2 })
      expect(knight.counters('source')).toBe(1)
      const curse = table('Curse of Wizardry', color('red'))
      curse.state.activeSeatId = 2
      const cast = curse.cast('Shock', { targetSeatId: 1 }, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      curse.trigger(cast.events ?? [])
      curse.drain()
      expect(curse.life(2)).toBe(19)
    })
    it('limits targets, counts and states (Pentarch Paladin, Lurebound Scarecrow, Chameleon Spirit)', () => {
      const paladin = table('Pentarch Paladin', color('green'))
      paladin.put(2, 'Grizzly Bears', 'bears')
      paladin.put(2, 'Hill Giant', 'giant')
      expect(paladin.activate('source', { targetCardId: 'giant' }).ok).toBe(false)
      paladin.act('source', { targetCardId: 'bears' })
      expect(paladin.find('bears')).toBeUndefined()
      const scarecrow = table('Lurebound Scarecrow', color('green'))
      scarecrow.put(1, 'Grizzly Bears', 'bears')
      scarecrow.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 1, typeLine: 'Creature' }])
      scarecrow.drain()
      expect(scarecrow.find('source')).toBeTruthy()
      scarecrow.kill('bears')
      scarecrow.drain()
      expect(scarecrow.find('source')).toBeUndefined()
      const spirit = table('Chameleon Spirit', color('green'))
      spirit.put(2, 'Grizzly Bears', 'a')
      spirit.put(2, 'Craw Wurm', 'b')
      spirit.put(1, 'Llanowar Elves', 'own')
      expect(spirit.stats('source')).toEqual([2, 2])
    })
    it('prevents or answers damage (Prismatic Ward, Story Circle, Prismatic Circle, Circle of Affliction)', () => {
      const ward = table('Prismatic Ward', { ...color('red'), attachedToCardId: 'angel' })
      ward.put(1, 'Serra Angel', 'angel')
      ward.put(2, 'Hill Giant', 'giant')
      ward.put(2, 'Grizzly Bears', 'bears')
      ward.hit('giant', { card: 'angel' }, 2)
      ward.hit('bears', { card: 'angel' }, 1)
      expect(ward.find('angel').damageMarked).toBe(1)
      for (const name of ['Story Circle', 'Prismatic Circle']) {
        const game = table(name, color('red'))
        game.put(2, 'Hill Giant', 'giant')
        game.put(2, 'Goblin Piker', 'piker')
        game.put(2, 'Grizzly Bears', 'bears')
        expect(game.activate('source').ok, name).toBe(true)
        game.resolve()
        expect(game.offered(), name).toEqual(expect.arrayContaining(['giant', 'piker']))
        expect(game.offered(), name).not.toContain('bears')
        game.drain(['giant'])
        game.hit('giant', { seat: 1 }, 3)
        expect(game.life(1), name).toBe(20)
        game.hit('giant', { seat: 1 }, 3)
        expect(game.life(1), name).toBe(17)
      }
      const affliction = table('Circle of Affliction', color('red'))
      affliction.put(2, 'Hill Giant', 'giant')
      affliction.put(2, 'Grizzly Bears', 'bears')
      affliction.hit('bears', { seat: 1 }, 1)
      expect(affliction.state.stack).toHaveLength(0)
      affliction.hit('giant', { seat: 1 }, 1)
      const seatTwo = affliction.offered().find((value: any) => String(value).endsWith('2'))
      affliction.drain(affliction.choice() ? [seatTwo ?? 'seat:2', 'pay'] : ['pay'])
      expect([affliction.life(1), affliction.life(2)]).toEqual([19, 19])
    })
  })

  describe('EY1 a chosen creature type', () => {
    it('changes creatures of the type (Shared Triumph, Engineered Plague, Rally the Ranks, Plague Engineer, Cover of Darkness, Steely Resolve, Xenograft, Adaptive Automaton, Radiant Destiny)', () => {
      const boards = (name: string) => { const game = table(name, type('Elf')); game.put(1, 'Elvish Warrior', 'mine'); game.put(2, 'Elvish Warrior', 'theirs'); game.put(1, 'Hill Giant', 'giant'); return game }
      const deltas = (name: string) => { const game = boards(name); return [game.stats('mine')[0], game.stats('theirs')[0], game.stats('giant')[0]] }
      expect(deltas('Shared Triumph')).toEqual([3, 3, 3])
      expect(deltas('Engineered Plague')).toEqual([1, 1, 3])
      expect(deltas('Rally the Ranks')).toEqual([3, 2, 3])
      expect(deltas('Plague Engineer')).toEqual([2, 1, 3])
      expect(deltas('Adaptive Automaton')).toEqual([3, 2, 3])
      expect(deltas('Radiant Destiny')).toEqual([3, 2, 3])
      const automaton = boards('Adaptive Automaton')
      expect(automaton.view(automaton.find('source')).typeLine).toMatch(/Elf/)
      expect(automaton.stats('source')).toEqual([2, 2])
      const cover = boards('Cover of Darkness')
      expect([cover.has('mine', 'Fear'), cover.has('giant', 'Fear')]).toEqual([true, false])
      const resolve = boards('Steely Resolve')
      expect(resolve.cast('Shock', { targetCardId: 'theirs' }).ok).toBe(false)
      const graft = boards('Xenograft')
      expect(graft.view(graft.find('giant')).typeLine).toMatch(/Elf/)
      expect(graft.view(graft.find('giant')).typeLine).toMatch(/Giant/)
      const destiny = boards('Radiant Destiny')
      expect(destiny.has('mine', 'Vigilance')).toBe(false)
    })
    it('An-Zerrin Ruins keeps them tapped, Metallic Mimic adds counters, Collective Inferno doubles, Circle of Solace prevents', () => {
      const ruins = table('An-Zerrin Ruins', type('Elf'))
      ruins.put(1, 'Elvish Warrior', 'elf').rotation = 90
      ruins.put(1, 'Hill Giant', 'giant').rotation = 90
      Object.assign(ruins.state, { step: 'cleanup', activeSeatId: 2, prioritySeatId: 2, attackers: [], blockers: [] })
      refreshBattlefieldRuleEffects(ruins.seats, ruins.state)
      const advanced: any = advanceCombatStep(ruins.seats, ruins.state, getBattlefieldTriggeredAbilities)
      expect(advanced.ok, advanced.error).toBe(true)
      expect([ruins.find('elf').rotation, ruins.find('giant').rotation]).toEqual([90, 0])
      const mimic = table('Metallic Mimic', type('Elf'))
      mimic.run('Elvish Warrior')
      mimic.run('Hill Giant')
      expect([mimic.counters('Elvish Warrior-spell'), mimic.counters('Hill Giant-spell')]).toEqual([1, 0])
      const inferno = table('Collective Inferno', type('Goblin'))
      inferno.put(1, 'Goblin Piker', 'goblin')
      inferno.put(1, 'Hill Giant', 'giant')
      inferno.hit('goblin', { seat: 2 }, 2)
      inferno.hit('giant', { seat: 2 }, 2)
      expect(inferno.life(2)).toBe(14)
      const solace = table('Circle of Solace', type('Giant'))
      solace.put(2, 'Hill Giant', 'giant')
      solace.put(2, 'Grizzly Bears', 'bears')
      solace.act('source')
      solace.hit('bears', { seat: 1 }, 1)
      solace.hit('giant', { seat: 1 }, 3)
      expect(solace.life(1)).toBe(19)
      solace.hit('giant', { seat: 1 }, 3)
      expect(solace.life(1)).toBe(16)
    })
    it('triggers on creatures of the type (Kindred Discovery, Species Specialist, Bloodline Pretender, Molten Echoes, Titan of Littjara)', () => {
      const discovery = table('Kindred Discovery', type('Elf'))
      discovery.enter('Elvish Warrior', 'elf')
      discovery.enter('Hill Giant', 'giant')
      discovery.drain()
      expect(discovery.seats[0].handCards).toHaveLength(1)
      discovery.put(1, 'Llanowar Elves', 'ready')
      discovery.put(1, 'Goblin Piker', 'goblin')
      discovery.attack('ready', 'goblin')
      discovery.drain()
      expect(discovery.seats[0].handCards).toHaveLength(2)
      const specialist = table('Species Specialist', type('Elf'))
      specialist.put(2, 'Elvish Warrior', 'elf')
      specialist.put(1, 'Hill Giant', 'giant')
      specialist.kill('giant')
      expect(specialist.state.stack).toHaveLength(0)
      specialist.kill('elf')
      specialist.drain(['yes'])
      expect(specialist.seats[0].handCards).toHaveLength(1)
      const pretender = table('Bloodline Pretender', type('Elf'))
      pretender.enter('Elvish Warrior', 'elf')
      pretender.enter('Hill Giant', 'giant')
      pretender.drain()
      expect(pretender.counters('source')).toBe(1)
      const echoes = table('Molten Echoes', type('Elf'))
      echoes.enter('Elvish Warrior', 'elf')
      echoes.drain()
      expect(echoes.tokens(1, 'Elvish Warrior')).toHaveLength(1)
      expect(echoes.view(echoes.tokens(1, 'Elvish Warrior')[0]).keywords).toContain('Haste')
      echoes.step('postcombatMain')
      echoes.drain()
      expect(echoes.tokens(1, 'Elvish Warrior')).toHaveLength(0)
      const titan = table('Titan of Littjara', type('Elf'))
      titan.put(1, 'Elvish Warrior', 'a')
      titan.put(1, 'Llanowar Elves', 'b')
      titan.put(1, 'Hill Giant', 'giant')
      titan.attack('source')
      titan.drain(['yes'])
      expect(titan.seats[0].handCards).toHaveLength(1)
      expect(titan.seats[0].graveyardCards).toHaveLength(1)
    })
    it('limits cards, costs and casts (From the Rubble, Kindred Boon, Etchings of the Chosen, Realmwalker)', () => {
      const rubble = table('From the Rubble', type('Elf'))
      rubble.put(1, 'Elvish Warrior', 'elf', 'graveyardCards')
      rubble.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      rubble.step('postcombatMain')
      expect(rubble.offered()).not.toContain('giant')
      rubble.drain(rubble.offered().includes('elf') ? ['elf'] : [])
      expect(rubble.seatOf('elf')).toBe(1)
      expect(rubble.find('elf').finalityCounters).toBe(1)
      const boon = table('Kindred Boon', type('Elf'))
      boon.put(1, 'Elvish Warrior', 'elf')
      boon.put(1, 'Hill Giant', 'giant')
      expect(boon.activate('source', { targetCardId: 'giant' }).ok).toBe(false)
      boon.act('source', { targetCardId: 'elf' })
      expect([boon.has('elf', 'Indestructible'), boon.has('giant', 'Indestructible')]).toEqual([true, false])
      const etchings = table('Etchings of the Chosen', type('Elf'))
      etchings.put(1, 'Elvish Warrior', 'elf')
      etchings.put(1, 'Hill Giant', 'giant')
      expect(etchings.stats('elf')[0]).toBe(3)
      expect(etchings.activate('source', { targetCardId: 'giant', costPayments: [{ cardIds: ['giant'] }] }).ok).toBe(false)
      etchings.act('source', { targetCardId: 'giant', costPayments: [{ cardIds: ['elf'] }] })
      expect(etchings.has('giant', 'Indestructible')).toBe(true)
      const walker = table('Realmwalker', type('Elf'))
      const top = walker.put(1, 'Elvish Warrior', 'top', 'mainDeck')
      void top
      const castTop = (game: any, id: string) => {
        game.mana()
        refreshBattlefieldRuleEffects(game.seats, game.state)
        const card = game.seats[0].mainDeck.at(-1)
        expect(card.id).toBe(id)
        return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' } as any) as any
      }
      const castElf = castTop(walker, 'top')
      expect(castElf.ok, castElf.error).toBe(true)
      const wrong = table('Realmwalker', type('Elf'))
      wrong.put(1, 'Hill Giant', 'giant', 'mainDeck')
      expect(castTop(wrong, 'giant').ok).toBe(false)
    })
  })

  describe('EY1 a chosen name', () => {
    it('Declaration of Naught counters and Silverquill Silencer punishes', () => {
      const declaration = table('Declaration of Naught', { chosenCardName: 'Divination' })
      declaration.state.activeSeatId = 2
      expect(declaration.castRaw(2, 'Divination', 'divination').ok).toBe(true)
      declaration.state.prioritySeatId = 1
      declaration.act('source', { targetStackObjectId: declaration.state.stack[0].id })
      expect(declaration.seats[1].handCards).toHaveLength(0)
      const other = table('Declaration of Naught', { chosenCardName: 'Shock' })
      other.state.activeSeatId = 2
      expect(other.castRaw(2, 'Divination', 'divination').ok).toBe(true)
      other.state.prioritySeatId = 1
      expect(other.activate('source', { targetStackObjectId: other.state.stack[0].id }).ok).toBe(false)
      const silencer = table('Silverquill Silencer', { chosenCardName: 'Divination' })
      silencer.state.activeSeatId = 2
      const cast = silencer.cast('Divination', {}, {}, 2)
      expect(cast.ok).toBe(true)
      silencer.trigger(cast.events ?? [])
      silencer.drain()
      expect([silencer.life(2), silencer.seats[0].handCards.length]).toEqual([17, 1])
    })
  })

  describe('EY1 a chosen land type', () => {
    it('Convincing Mirage, Phantasmal Terrain, Realmwright and Roots of Life', () => {
      for (const name of ['Convincing Mirage', 'Phantasmal Terrain']) {
        const game = table(name, { ...option('Swamp'), attachedToCardId: 'forest' })
        game.put(2, 'Forest', 'forest')
        expect(game.view(game.find('forest')).typeLine, name).toMatch(/Swamp/)
        expect(game.view(game.find('forest')).typeLine, name).not.toMatch(/Forest/)
      }
      const wright = table('Realmwright', option('Island'))
      wright.put(1, 'Forest', 'forest')
      wright.put(2, 'Forest', 'theirs')
      expect(wright.view(wright.find('forest')).typeLine).toMatch(/Forest.*Island|Island.*Forest/)
      expect(wright.view(wright.find('theirs')).typeLine).not.toMatch(/Island/)
      const roots = table('Roots of Life', option('Island'))
      roots.put(2, 'Island', 'island')
      roots.put(2, 'Swamp', 'swamp')
      roots.trigger([{ type: 'permanent-became-tapped', cardId: 'swamp', seatId: 2 }])
      expect(roots.state.stack).toHaveLength(0)
      roots.trigger([{ type: 'permanent-became-tapped', cardId: 'island', seatId: 2 }])
      roots.drain()
      expect(roots.life(1)).toBe(21)
    })
  })

  describe('EY1 a chosen player', () => {
    it('counts that player\'s cards and permanents (Nyxathid, Pallimud, Lost Order of Jarkeld, Haunting Apparition, Skyshroud War Beast, Entropic Specter)', () => {
      const setup = (name: string) => {
        const game = table(name, player(2))
        game.put(2, 'Shock', 'h1', 'handCards')
        game.put(2, 'Shock', 'h2', 'handCards')
        game.put(2, 'Forest', 'f1').rotation = 90
        game.put(2, 'Wasteland', 'w1')
        game.put(2, 'Grizzly Bears', 'bears')
        game.put(2, 'Grizzly Bears', 'dead', 'graveyardCards')
        game.put(2, 'Hill Giant', 'dead-red', 'graveyardCards')
        game.put(1, 'Hill Giant', 'own')
        return game
      }
      expect(setup('Nyxathid').stats('source')).toEqual([5, 5])
      expect(setup('Pallimud').stats('source')[0]).toBe(1)
      expect(setup('Lost Order of Jarkeld').stats('source')).toEqual([2, 2])
      expect(setup('Haunting Apparition').stats('source')[0]).toBe(2)
      expect(setup('Skyshroud War Beast').stats('source')).toEqual([1, 1])
      const specter = setup('Entropic Specter')
      expect(specter.stats('source')).toEqual([2, 2])
      specter.attack('source')
      specter.dealCombatDamage()
      specter.drain()
      expect(specter.seats[1].handCards).toHaveLength(1)
    })
    it('deals the damage to that player (Saskia, Stuffy Doll)', () => {
      const saskia = table('Saskia the Unyielding', player(2))
      saskia.put(1, 'Hill Giant', 'giant')
      saskia.attack('giant')
      saskia.dealCombatDamage()
      saskia.drain()
      expect(saskia.life(2)).toBe(14)
      const doll = table('Stuffy Doll', player(2))
      doll.put(1, 'Hill Giant', 'giant')
      doll.hit('giant', { card: 'source' }, 3)
      doll.drain()
      expect(doll.life(2)).toBe(17)
      doll.act('source')
      doll.drain()
      expect(doll.life(2)).toBe(16)
    })
  })

  describe('EY1 one of two names', () => {
    it('Palace Siege and Citadel Siege', () => {
      const khans = table('Palace Siege', option('Khans'))
      khans.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      khans.trigger([{ type: 'upkeep-begins', cardId: 'source', seatId: 1 }])
      khans.drain(khans.offered().includes('giant') ? ['giant'] : [])
      expect(khans.zone(1, 'handCards')).toContain('giant')
      expect(khans.life(2)).toBe(20)
      const dragons = table('Palace Siege', option('Dragons'))
      dragons.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      dragons.trigger([{ type: 'upkeep-begins', cardId: 'source', seatId: 1 }])
      dragons.drain()
      expect([dragons.life(1), dragons.life(2), dragons.zone(1, 'graveyardCards')]).toEqual([22, 18, ['giant']])
      const citadel = table('Citadel Siege', option('Khans'))
      citadel.put(1, 'Grizzly Bears', 'bears')
      citadel.step('precombatMain')
      citadel.drain(citadel.offered().includes('bears') ? ['bears'] : [])
      expect(citadel.counters('bears')).toBe(2)
      const tapper = table('Citadel Siege', option('Dragons'))
      tapper.put(2, 'Grizzly Bears', 'theirs')
      tapper.step('precombatMain', 1)
      expect(tapper.state.stack).toHaveLength(0)
      tapper.step('precombatMain', 2)
      tapper.drain(tapper.offered().includes('theirs') ? ['theirs'] : [])
      expect(tapper.find('theirs').rotation).toBe(90)
    })
    it('Outpost Siege and Frostcliff Siege', () => {
      const outpost = table('Outpost Siege', option('Khans'))
      outpost.trigger([{ type: 'upkeep-begins', cardId: 'source', seatId: 1 }])
      outpost.drain()
      expect(outpost.seats[0].exileCards).toHaveLength(1)
      const burn = table('Outpost Siege', option('Dragons'))
      burn.put(1, 'Grizzly Bears', 'bears')
      burn.kill('bears')
      const seatTwo = burn.offered().find((value: any) => /2$/.test(String(value)) && !String(value).includes('deck'))
      burn.drain(burn.choice() ? [seatTwo] : [])
      expect(burn.life(2)).toBe(19)
      const jeskai = table('Frostcliff Siege', option('Jeskai'))
      jeskai.put(1, 'Grizzly Bears', 'a')
      jeskai.put(1, 'Hill Giant', 'b')
      jeskai.attack('a', 'b')
      jeskai.dealCombatDamage()
      jeskai.drain()
      expect(jeskai.seats[0].handCards).toHaveLength(1)
      expect(jeskai.stats('a')[0]).toBe(2)
      const temur = table('Frostcliff Siege', option('Temur'))
      temur.put(1, 'Grizzly Bears', 'a')
      expect([temur.stats('a')[0], temur.has('a', 'Trample'), temur.has('a', 'Haste')]).toEqual([3, true, true])
    })
    it('Barrensteppe Siege, Battle of Hoover Dam and Phenomenon Investigators', () => {
      const abzan = table('Barrensteppe Siege', option('Abzan'))
      abzan.put(1, 'Grizzly Bears', 'bears')
      abzan.step('postcombatMain')
      abzan.drain()
      expect(abzan.counters('bears')).toBe(1)
      const mardu = table('Barrensteppe Siege', option('Mardu'))
      mardu.put(1, 'Grizzly Bears', 'bears')
      mardu.put(2, 'Hill Giant', 'giant')
      mardu.step('postcombatMain')
      mardu.drain()
      expect(mardu.find('giant')).toBeTruthy()
      const died = table('Barrensteppe Siege', option('Mardu'))
      died.put(1, 'Grizzly Bears', 'bears')
      died.put(2, 'Hill Giant', 'giant')
      died.kill('bears')
      died.drain()
      died.step('postcombatMain')
      died.drain()
      expect(died.find('giant')).toBeUndefined()
      const ncr = table('Battle of Hoover Dam', option('NCR'))
      ncr.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      ncr.put(1, 'Craw Wurm', 'wurm', 'graveyardCards')
      ncr.step('postcombatMain')
      expect(ncr.offered()).not.toContain('wurm')
      ncr.drain(ncr.offered().includes('bears') ? ['bears'] : [])
      expect(ncr.seatOf('bears')).toBe(1)
      const legion = table('Battle of Hoover Dam', option('Legion'))
      legion.put(1, 'Grizzly Bears', 'bears')
      legion.put(1, 'Hill Giant', 'giant')
      legion.kill('bears')
      legion.drain(legion.offered().includes('giant') ? ['giant'] : [])
      expect(legion.counters('giant')).toBe(2)
      const believe = table('Phenomenon Investigators', option('Believe'))
      believe.put(1, 'Grizzly Bears', 'bears')
      believe.kill('bears')
      believe.drain()
      expect(believe.tokens(1, 'Horror')).toHaveLength(1)
      const doubt = table('Phenomenon Investigators', option('Doubt'))
      doubt.put(1, 'Sol Ring', 'ring')
      doubt.step('postcombatMain')
      doubt.drain([['ring']])
      expect(doubt.zone(1, 'handCards')).toContain('ring')
      expect(doubt.seats[0].handCards).toHaveLength(2)
    })
  })
})

describe("fl1-paired-opponent-or-planeswalker", () => {
  // FL1: a trigger with "target opponent or planeswalker" beside a second target.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(["Burning Sun's Avatar", 'Manticore of the Gauntlet', 'Grizzly Bears', 'Hill Giant', 'Domri Rade', 'Island'])
  })

  function table() {
    const game = makeTable(cards)
    // Answer each target choice with the first of `wanted` that is offered; what was offered is returned.
    const enter = (name: string, wanted: (value: string) => boolean) => {
      const card = game.put(1, name, 'source')
      game.trigger([{ type: 'permanent-entered', cardId: 'source', seatId: 1, cardName: card.name, scryfallUri: card.scryfall_uri, typeLine: card.type_line }])
      const offered: string[][] = []
      for (let guard = 0; guard < 6 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const decision = game.state.pendingKeywordChoice?.decision
        if (!decision) { game.resolve(); continue }
        const values = decision.options.map((option: any) => option.value)
        offered.push(values)
        game.answer(1, { value: values.find(wanted) ?? values[0] })
      }
      performStateBasedActions(game.seats, game.state)
      return offered
    }
    return { ...game, enter }
  }

  describe('a trigger with target opponent or planeswalker and a second target (FL1)', () => {
    it('Burning Sun\'s Avatar damages the opponent and a creature', () => {
      const game = table()
      const giant = game.put(2, 'Hill Giant', 'giant')
      giant.plusOneCounters = 2
      const offered = game.enter("Burning Sun's Avatar", (value) => value === 'giant' || /2/.test(value) && value !== 'source')
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(giant.damageMarked).toBe(3)
      // Not its controller; the second target may be nothing.
      expect(offered.length).toBeGreaterThan(0)
    })

    it('Manticore of the Gauntlet puts a counter on your creature and may damage your own planeswalker', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const domri = game.put(1, 'Domri Rade', 'domri')
      domri.numberCounter = 5
      domri.loyalty = '5'
      const offered = game.enter('Manticore of the Gauntlet', (value) => value === 'bears' || value === 'domri' || /bears.*domri|domri/.test(value))
      expect(bears.minusOneCounters).toBe(1)
      expect(JSON.stringify(offered)).toContain('domri')
      expect(JSON.stringify(offered)).not.toContain('giant')
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(domri.numberCounter).toBe(2)
    })
  })
})

describe("hq1-one-opponent", () => {
  // HQ1: the most or least of one opponent, the times an ability has resolved this turn, the triggering spell's mana value.
  const NAMES = ['Apostle of Invasion', 'Avatar of Fury', 'Avatar of Might', 'Loyal Warhound', 'Land Tax', 'Omnath, Locus of Creation', 'Thor, God of Thunder',
    'Metallurgic Summonings', 'Saruman, the White Hand', 'Veiled Sentry', 'Smuggler\'s Share', 'Needlebite Trap', 'Kitsune Bonesetter', 'Inner-Flame Igniter',
    'Scythecat Cub', 'Grizzly Bears', 'Hill Giant', 'Divination', 'Blaze', 'Forest', 'Plains', 'Island', 'Guul Draz Vampire', 'Vampire Lacerator', 'Hagra Mauling // Hagra Broodpit',
    'Ertai\'s Scorn', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  function table() {
    const game = baseTable(cards)
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = choice.decision?.options ?? []
        game.answer(choice.chooserSeatId, { value: queue.shift() ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      }
    }
    const castWith = (name: string, id: string, mana: Record<string, number>, targets: any = {}, choices?: any, seatId = 1) => {
      game.seats[seatId - 1].manaCounters = { ...none, ...mana }
      return game.cast(seatId, name, id, targets, choices)
    }
    const land = (id: string) => {
      game.put(1, 'Forest', id)
      game.trigger([{ type: 'permanent-entered', cardId: id, seatId: 1, typeLine: 'Basic Land — Forest', sourceZone: 'hand' }])
    }
    return { ...game, drain, castWith, land }
  }

  describe('HQ1 one opponent', () => {
    it('reads each opponent alone, not all together', () => {
      const game = table()
      const third = { ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', poisonCounters: 2, battlefieldCards: [], handCards: [] }
      game.seats.push(third)
      game.seats[1].poisonCounters = 2
      const ctx: any = { seats: game.seats, turnState: game.state, stackObject: { controllerSeatId: 1 }, bindings: {}, events: [] }
      const most = { amongOpponents: 'most', of: { poison: 'you' } }
      expect(evaluateQuantity(ctx, most)).toBe(2)
      third.poisonCounters = 5
      expect(evaluateQuantity(ctx, most)).toBe(5)
      expect(evaluateQuantity(ctx, { amongOpponents: 'least', of: { poison: 'you' } })).toBe(2)
      expect(evaluateQuantity(ctx, { opponentsWhere: { compare: { poison: 'you' }, is: 'gte', to: 3 } })).toBe(1)
    })
    it('applies a static condition (Apostle of Invasion, Guul Draz Vampire)', () => {
      const game = table()
      const apostle = game.put(1, 'Apostle of Invasion', 'apostle')
      const vampire = game.put(1, 'Guul Draz Vampire', 'vampire')
      expect(game.view(apostle).keywords).not.toContain('Double Strike')
      expect(game.view(vampire).power).toBe(1)
      // Your own poison and life don't count.
      game.seats[0].poisonCounters = 3
      game.seats[0].lifeTotal = 5
      expect(game.view(apostle).keywords).not.toContain('Double Strike')
      expect(game.view(vampire).power).toBe(1)
      game.seats[1].poisonCounters = 3
      game.seats[1].lifeTotal = 10
      expect(game.view(apostle).keywords.map((word: string) => word.toLowerCase())).toContain('double strike')
      expect(game.view(vampire).power).toBe(3)
    })
    it('reduces a cost (Avatar of Fury, Avatar of Might, Hagra Mauling)', () => {
      const game = table()
      expect(game.castWith('Avatar of Fury', 'fury', { red: 2 }).ok).toBe(false)
      for (let index = 0; index < 7; index += 1) game.put(2, 'Island', `island-${index}`)
      expect(game.castWith('Avatar of Fury', 'fury2', { red: 2 }).ok).toBe(true)
      const might = table()
      might.put(1, 'Grizzly Bears', 'mine')
      for (let index = 0; index < 4; index += 1) might.put(2, 'Grizzly Bears', `bears-${index}`)
      expect(might.castWith('Avatar of Might', 'might', { green: 2 }).ok).toBe(false)
      might.put(2, 'Grizzly Bears', 'fifth')
      expect(might.castWith('Avatar of Might', 'might2', { green: 2 }).ok).toBe(true)
      const mauling = table()
      mauling.put(1, 'Grizzly Bears', 'bears')
      expect(mauling.castWith('Hagra Mauling // Hagra Broodpit', 'mauling', { black: 3 }, { targetCardId: 'bears' }).ok).toBe(true)
      const withBasic = table()
      withBasic.put(1, 'Grizzly Bears', 'bears')
      withBasic.put(2, 'Island', 'basic')
      expect(withBasic.castWith('Hagra Mauling // Hagra Broodpit', 'mauling', { black: 3 }, { targetCardId: 'bears' }).ok).toBe(false)
    })
    it('checks an intervening if (Loyal Warhound, Land Tax)', () => {
      for (const [theirs, triggers] of [[1, 0], [2, 1]] as const) {
        const game = table()
        game.put(1, 'Plains', 'mine')
        for (let index = 0; index < theirs; index += 1) game.put(2, 'Island', `island-${index}`)
        game.castWith('Loyal Warhound', 'hound', { white: 2 })
        game.resolve()
        expect(game.state.stack).toHaveLength(triggers)
        const tax = table()
        tax.put(1, 'Land Tax', 'tax')
        tax.put(1, 'Plains', 'mine')
        for (let index = 0; index < theirs; index += 1) tax.put(2, 'Island', `island-${index}`)
        tax.trigger([{ type: 'upkeep-begins', cardId: 'tax', seatId: 1 }])
        expect(tax.state.stack).toHaveLength(triggers)
      }
    })
    it('restricts an activation (Kitsune Bonesetter)', () => {
      const game = table()
      game.put(1, 'Kitsune Bonesetter', 'kitsune').enteredTurnNumber = 0
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'a', 'handCards')
      game.put(2, 'Island', 'b', 'handCards')
      expect(getCardActivatedAbilities(game.onBattlefield(1, 'kitsune'), game.seats)).toBeTruthy()
      expect(game.activate('kitsune', { targetCardId: 'bears' }).ok).toBe(false)
      game.put(1, 'Island', 'c', 'handCards')
      expect(game.activate('kitsune', { targetCardId: 'bears' }).ok).toBe(true)
    })
    it('loses 1 life each upkeep unless an opponent has 10 or less (Vampire Lacerator)', () => {
      const game = table()
      game.put(1, 'Vampire Lacerator', 'lacerator')
      game.trigger([{ type: 'upkeep-begins', cardId: 'lacerator', seatId: 1 }])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(19)
      game.seats[1].lifeTotal = 10
      game.trigger([{ type: 'upkeep-begins', cardId: 'lacerator', seatId: 1 }])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(19)
    })
  })

  describe('HQ1 times this ability has resolved this turn', () => {
    it('does the first, second and third thing in turn, and starts again next turn (Omnath)', () => {
      const game = table()
      game.put(1, 'Omnath, Locus of Creation', 'omnath')
      game.seats[0].manaCounters = { ...none }
      game.land('l1'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(24)
      game.land('l2'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(game.seats[0].manaCounters).toMatchObject({ red: 1, green: 1, white: 1, blue: 1 })
      expect(game.seats[1].lifeTotal).toBe(20)
      game.land('l3'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
      game.land('l4'); game.drain()
      expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([24, 16])
      game.state.turnNumber += 1
      game.land('l5'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(28)
    })
    it('counts each permanent on its own and a resolution, not a trigger (Scythecat Cub, Inner-Flame Igniter)', () => {
      const game = table()
      game.put(1, 'Scythecat Cub', 'cub')
      game.land('l1'); game.drain(['cub'])
      expect(game.onBattlefield(1, 'cub').plusOneCounters).toBe(1)
      game.onBattlefield(1, 'cub').plusOneCounters = 3
      game.land('l2'); game.drain(['cub'])
      expect(game.onBattlefield(1, 'cub').plusOneCounters).toBe(6)
      game.land('l3'); game.drain(['cub'])
      expect(game.onBattlefield(1, 'cub').plusOneCounters).toBe(7)
      const igniter = table()
      const card = igniter.put(1, 'Inner-Flame Igniter', 'igniter')
      for (let index = 0; index < 3; index += 1) {
        expect(igniter.view(card).keywords.map((word: string) => word.toLowerCase())).not.toContain('first strike')
        expect(igniter.activate('igniter').ok).toBe(true)
        igniter.drain()
      }
      expect(igniter.view(card).keywords.map((word: string) => word.toLowerCase())).toContain('first strike')
      expect(igniter.view(card).power).toBe(5)
    })
  })

  describe('HQ1 the triggering spell\'s mana value', () => {
    it('deals that much damage, X included (Thor)', () => {
      const game = table()
      game.put(1, 'Thor, God of Thunder', 'thor')
      expect(game.castWith('Blaze', 'blaze', { red: 4 }, { targetSeatId: 2 }, { xValue: 3 }).ok).toBe(true)
      expect(game.state.pendingKeywordChoice).toBeTruthy()
      game.answer(1, { value: '2' })
      game.resolve()
      // Blaze for X = 3 has mana value 4.
      expect(game.seats[1].lifeTotal).toBe(16)
    })
    it('makes an X/X token and amasses X (Metallurgic Summonings, Saruman)', () => {
      const game = table()
      game.put(1, 'Metallurgic Summonings', 'summonings')
      expect(game.castWith('Divination', 'divination', { blue: 3 }).ok).toBe(true)
      game.resolve()
      const token = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect([game.view(token).power, game.view(token).toughness]).toEqual([3, 3])
      const saruman = table()
      saruman.put(1, 'Saruman, the White Hand', 'saruman')
      expect(saruman.castWith('Divination', 'divination', { blue: 3 }).ok).toBe(true)
      saruman.resolve()
      const army = saruman.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(army.plusOneCounters).toBe(3)
    })
    it('becomes an Illusion of that size (Veiled Sentry)', () => {
      const game = table()
      game.put(1, 'Veiled Sentry', 'sentry')
      game.state.activeSeatId = 2
      expect(game.castWith('Divination', 'divination', { blue: 3 }, {}, undefined, 2).ok).toBe(true)
      game.resolve()
      const view = game.view(game.onBattlefield(1, 'sentry'))
      expect([view.power, view.toughness, /Illusion/.test(view.typeLine), /Enchantment/.test(view.typeLine)]).toEqual([3, 3, true, false])
    })
  })

  describe('HQ1 opponents for whom something holds', () => {
    it("draws for each opponent who drew two or more cards (Smuggler's Share)", () => {
      for (const [drawn, cardsDrawn] of [[1, 0], [2, 1]] as const) {
        const game = table()
        game.put(1, "Smuggler's Share", 'share')
        const events = Array.from({ length: drawn }, () => ({ type: 'card-drawn', seatId: 2, cardId: 'deck-2-1' }))
        game.trigger(events)
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        game.drain()
        expect(game.seats[0].handCards).toHaveLength(cardsDrawn)
        expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toEqual([])
      }
    })
  })
})
