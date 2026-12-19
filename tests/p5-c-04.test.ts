// Consolidated test suite (11 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { table as __imp_table_1 } from './support/c3-table'

describe("c22a-authored-spells-hands-and-libraries", () => {
  // C22A: authored instants and sorceries (spellAbility): hand, discard and library effects.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Duress', 'Lay Bare the Heart', 'Never Happened', 'Winds of Change', 'Laquatus\'s Creativity', 'Windfall',
      'Ill-Gotten Gains', 'Make a Wish', 'Stunted Growth', 'Agonizing Memories',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Lightning Bolt', 'Shock'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const hand = (seat: number, game: any) => game.ids(seat, 'handCards')

  describe('C22A authored spells', () => {
    it('Duress discards a noncreature, nonland card chosen from the target opponent\'s hand', () => {
      const game = table((copy, seats) => seats[1].handCards.push(copy('Lightning Bolt', 'bolt-h', 2), copy('Grizzly Bears', 'bears-h', 2), copy('Forest', 'forest-h', 2)))
      expect(game.cast('Duress', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.cast('Duress', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve(['bolt-h'])
      expect(hand(2, game)).toEqual(['bears-h', 'forest-h'])
      expect(game.ids(2, 'graveyardCards')).toContain('bolt-h')
      const none = table((copy, seats) => seats[1].handCards.push(copy('Grizzly Bears', 'bears-h', 2), copy('Forest', 'forest-h', 2)))
      none.cast('Duress', { targetSeatId: 2 })
      none.resolve()
      expect(hand(2, none)).toEqual(['bears-h', 'forest-h'])
    })

    it('Lay Bare the Heart cannot take a legendary or a land card', () => {
      const game = table((copy, seats) => seats[1].handCards.push(copy('Jace Beleren', 'jace-h', 2), copy('Lightning Bolt', 'bolt-h', 2), copy('Forest', 'forest-h', 2)))
      expect(game.cast('Lay Bare the Heart', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(hand(2, game)).toEqual(['forest-h', 'jace-h'])
      expect(game.ids(2, 'graveyardCards')).toContain('bolt-h')
      const none = table((copy, seats) => seats[1].handCards.push(copy('Jace Beleren', 'jace-h', 2), copy('Forest', 'forest-h', 2)))
      none.cast('Lay Bare the Heart', { targetSeatId: 2 })
      none.resolve()
      expect(hand(2, none)).toEqual(['forest-h', 'jace-h'])
    })

    it('Never Happened exiles a nonland card from the opponent\'s hand or graveyard', () => {
      const setup = (copy: any, seats: any[]) => {
        seats[1].handCards.push(copy('Lightning Bolt', 'bolt-h', 2), copy('Forest', 'forest-h', 2))
        seats[1].graveyardCards.push(copy('Shock', 'shock-g', 2))
      }
      const fromGraveyard = table(setup)
      expect(fromGraveyard.cast('Never Happened', { targetSeatId: 1 }).ok).toBe(false)
      expect(fromGraveyard.cast('Never Happened', { targetSeatId: 2 }).ok).toBe(true)
      fromGraveyard.resolve(['shock-g'])
      expect(fromGraveyard.ids(2, 'exileCards')).toEqual(['shock-g'])
      expect(hand(2, fromGraveyard)).toEqual(['bolt-h', 'forest-h'])
      const fromHand = table(setup)
      fromHand.cast('Never Happened', { targetSeatId: 2 })
      fromHand.resolve(['bolt-h'])
      expect(fromHand.ids(2, 'exileCards')).toEqual(['bolt-h'])
      expect(fromHand.ids(2, 'graveyardCards')).toContain('shock-g')
      expect(hand(2, fromHand)).toEqual(['forest-h'])
    })

    it('Winds of Change shuffles each hand into its library and draws as many cards', () => {
      const game = table((copy, seats) => {
        seats[0].handCards.push(copy('Forest', 'f1', 1), copy('Forest', 'f2', 1), copy('Forest', 'f3', 1))
        seats[1].handCards.push(copy('Shock', 's1', 2))
      })
      expect(game.cast('Winds of Change').ok).toBe(true)
      game.resolve()
      expect(hand(1, game)).toHaveLength(3)
      expect(hand(2, game)).toHaveLength(1)
      expect(game.seats[0].mainDeck).toHaveLength(3)
      expect(game.seats[1].mainDeck).toHaveLength(3)
      const empty = table()
      empty.cast('Winds of Change')
      empty.resolve()
      expect(hand(1, empty)).toHaveLength(0)
      expect(hand(2, empty)).toHaveLength(0)
    })

    it('Laquatus\'s Creativity draws cards equal to the target player\'s hand, then discards that many', () => {
      const game = table((copy, seats) => seats[1].handCards.push(copy('Forest', 'f1', 2), copy('Shock', 's1', 2)))
      expect(game.cast('Laquatus\'s Creativity', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(hand(2, game)).toHaveLength(2)
      expect(game.seats[1].mainDeck).toHaveLength(1)
      expect(game.ids(2, 'graveyardCards')).toHaveLength(3)
      const empty = table()
      empty.cast('Laquatus\'s Creativity', { targetSeatId: 2 })
      empty.resolve()
      expect(hand(2, empty)).toHaveLength(0)
      expect(empty.seats[1].mainDeck).toHaveLength(3)
    })

    it('Windfall makes every player draw the greatest number of cards any player discarded', () => {
      const game = table((copy, seats) => {
        seats[0].handCards.push(copy('Forest', 'f1', 1), copy('Forest', 'f2', 1))
        seats[1].handCards.push(copy('Shock', 's1', 2), copy('Shock', 's2', 2), copy('Shock', 's3', 2), copy('Shock', 's4', 2))
        seats[0].mainDeck.push(copy('Island', 'x1', 1), copy('Island', 'x2', 1))
        seats[1].mainDeck.push(copy('Island', 'y1', 2), copy('Island', 'y2', 2))
      })
      expect(game.cast('Windfall').ok).toBe(true)
      game.resolve()
      expect(hand(1, game)).toHaveLength(4)
      expect(hand(2, game)).toHaveLength(4)
      expect(game.ids(2, 'graveyardCards')).toEqual(expect.arrayContaining(['s1', 's2', 's3', 's4']))
      const small = table((copy, seats) => seats[0].handCards.push(copy('Forest', 'f1', 1)))
      small.cast('Windfall')
      small.resolve()
      expect(hand(1, small)).toHaveLength(1)
      expect(hand(2, small)).toHaveLength(1)
    })

    it('Ill-Gotten Gains exiles itself, empties both hands and returns up to three cards from each graveyard', () => {
      const game = table((copy, seats) => {
        seats[0].handCards.push(copy('Forest', 'f1', 1))
        seats[0].graveyardCards.push(copy('Shock', 'a', 1), copy('Shock', 'b', 1), copy('Lightning Bolt', 'c', 1), copy('Island', 'd', 1))
      })
      expect(game.cast('Ill-Gotten Gains').ok).toBe(true)
      game.resolve(['a,b,c', 'grave-2'])
      expect(game.ids(1, 'exileCards')).toContain('Ill-Gotten Gains-card')
      expect(hand(1, game)).toEqual(['a', 'b', 'c'])
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['d', 'f1']))
      expect(hand(2, game)).toEqual(['grave-2'])
    })

    it('Make a Wish returns two cards at random from your graveyard', () => {
      const game = table((copy, seats) => seats[0].graveyardCards.push(copy('Shock', 'a', 1), copy('Shock', 'b', 1)))
      expect(game.cast('Make a Wish').ok).toBe(true)
      game.resolve()
      expect(hand(1, game)).toHaveLength(2)
      expect(game.ids(1, 'graveyardCards')).toHaveLength(2)
      const one = table()
      one.cast('Make a Wish')
      one.resolve()
      expect(hand(1, one)).toEqual(['grave-1'])
    })

    it('Stunted Growth puts three cards chosen by the target player on top of their library', () => {
      const game = table((copy, seats) => seats[1].handCards.push(copy('Forest', 'a', 2), copy('Shock', 'b', 2), copy('Shock', 'c', 2), copy('Island', 'd', 2)))
      expect(game.cast('Stunted Growth', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve(['a,b,c'])
      expect(hand(2, game)).toEqual(['d'])
      expect(game.seats[1].mainDeck.slice(-3).map((card: any) => card.id).sort()).toEqual(['a', 'b', 'c'])
      expect(game.seats[1].mainDeck).toHaveLength(6)
    })

    it('Agonizing Memories puts two cards chosen by you from the target player\'s hand on top of their library', () => {
      const game = table((copy, seats) => seats[1].handCards.push(copy('Forest', 'a', 2), copy('Shock', 'b', 2), copy('Island', 'c', 2)))
      expect(game.cast('Agonizing Memories', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve(['b,c'])
      expect(hand(2, game)).toEqual(['a'])
      expect(game.seats[1].mainDeck.slice(-2).map((card: any) => card.id).sort()).toEqual(['b', 'c'])
    })
  })
})

describe("c22b-authored-spells-counterspells-and-library-moves", () => {
  // C22B: authored instants and sorceries (spellAbility): counterspells with a payment, a count or a delayed rider, and library moves.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Spell Stutter', 'Dazzling Denial', 'Stubborn Denial', 'Access Denied', 'Spell Swindle', 'Glorious Gale', 'Mana Drain',
      'Reinterpret', 'Rites of Refusal', 'Telim\'Tor\'s Edict', 'Lat-Nam\'s Legacy', 'Consign to Dream', 'Ether Well',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Shock', 'Lightning Bolt',
      'Spellstutter Sprite', 'Birds of Paradise', 'Serra Angel', 'Isamaru, Hound of Konda'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  // The opponent casts a spell; the returned id is its stack object.
  const opposing = (game: any, name = 'Hill Giant', targets: Record<string, unknown> = {}) => {
    expect(game.castAs(2, name, targets).ok).toBe(true)
    return game.state.stack.at(-1).id as string
  }
  const mana = (game: any, seat = 2) => Object.values(game.seats[seat - 1].manaCounters).reduce((sum: number, value: any) => sum + value, 0) as number
  const countered = (game: any, name = 'Hill Giant') => game.ids(2, 'graveyardCards').includes(`${name}-card-2`)
  const onBattlefield = (game: any, name = 'Hill Giant') => game.ids(2).includes(`${name}-card-2`)
  // Pass priority (resolving the stack) until the turn reaches `step`, in the table's own state object.
  const runTo = (game: any, step: string, turn?: number) => {
    for (let guard = 0; guard < 80 && !(game.state.step === step && (turn === undefined || game.state.turnNumber === turn)); guard += 1) {
      if (game.state.step === 'combatDamage' && !game.state.damageResolved) {
        const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(damage.ok, damage.error).toBe(true)
        Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
        continue
      }
      const result: any = passPriority(game.seats, game.state, game.state.prioritySeatId, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      Object.assign(game.state, result.turnState ?? {})
    }
    expect(game.state.step).toBe(step)
  }

  describe('C22B counterspells', () => {
    it('Spell Stutter counters unless its controller pays {2} plus {1} for each Faerie you control', () => {
      const run = (faeries: number, answer: string) => {
        const game = table((copy, seats) => { for (let i = 0; i < faeries; i += 1) seats[0].battlefieldCards.push(copy('Spellstutter Sprite', `sprite-${i}`, 1)) })
        const id = opposing(game)
        const before = mana(game)
        expect(game.cast('Spell Stutter', { stackObjectId: id }).ok).toBe(true)
        game.resolve([answer])
        return { game, spent: before - mana(game) }
      }
      const declined = run(2, 'decline')
      expect(countered(declined.game)).toBe(true)
      const paidTwo = run(2, 'pay')
      expect(onBattlefield(paidTwo.game)).toBe(true)
      expect(paidTwo.spent).toBe(4)
      expect(run(0, 'pay').spent).toBe(2)
    })

    it('Dazzling Denial asks for {4} instead of {2} while you control a Bird', () => {
      const run = (bird: boolean) => {
        const game = table((copy, seats) => { if (bird) seats[0].battlefieldCards.push(copy('Birds of Paradise', 'bird-1', 1)) })
        const id = opposing(game)
        const before = mana(game)
        expect(game.cast('Dazzling Denial', { stackObjectId: id }).ok).toBe(true)
        game.resolve(['pay'])
        expect(onBattlefield(game)).toBe(true)
        return before - mana(game)
      }
      expect(run(false)).toBe(2)
      expect(run(true)).toBe(4)
    })

    it('Stubborn Denial hits only noncreature spells, and counters outright with a power 4 creature (Ferocious)', () => {
      const game = table()
      expect(game.cast('Stubborn Denial', { stackObjectId: opposing(game) }).ok).toBe(false)
      const paid = table()
      const bolt = opposing(paid, 'Shock', { targetSeatId: 1 })
      expect(paid.cast('Stubborn Denial', { stackObjectId: bolt }).ok).toBe(true)
      paid.resolve(['pay'])
      expect(paid.seats[0].lifeTotal).toBe(18)
      const ferocious = table((copy, seats) => seats[0].battlefieldCards.push(copy('Serra Angel', 'angel-1', 1)))
      const shock = opposing(ferocious, 'Shock', { targetSeatId: 1 })
      expect(ferocious.cast('Stubborn Denial', { stackObjectId: shock }).ok).toBe(true)
      ferocious.resolve()
      expect(countered(ferocious, 'Shock')).toBe(true)
      expect(ferocious.seats[0].lifeTotal).toBe(20)
    })

    it('Access Denied and Spell Swindle make tokens equal to the countered spell\'s mana value', () => {
      const run = (name: string, spell: string) => {
        const game = table()
        expect(game.cast(name, { stackObjectId: opposing(game, spell) }).ok).toBe(true)
        game.resolve()
        expect(countered(game, spell)).toBe(true)
        return game
      }
      const thopters = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Thopter')
      const four = run('Access Denied', 'Hill Giant')
      expect(thopters(four)).toHaveLength(4)
      expect(thopters(four)[0].keywords ?? []).toContain('Flying')
      expect(thopters(run('Access Denied', 'Grizzly Bears'))).toHaveLength(2)
      const treasures = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')
      expect(treasures(run('Spell Swindle', 'Hill Giant'))).toHaveLength(4)
      expect(treasures(run('Spell Swindle', 'Grizzly Bears'))).toHaveLength(2)
    })

    it('Glorious Gale counters only creature spells, and the Ring tempts you for a legendary one', () => {
      const plain = table()
      expect(plain.cast('Glorious Gale', { stackObjectId: opposing(plain, 'Shock', { targetSeatId: 1 }) }).ok).toBe(false)
      const none = table()
      expect(none.cast('Glorious Gale', { stackObjectId: opposing(none, 'Hill Giant') }).ok).toBe(true)
      none.resolve()
      expect(countered(none)).toBe(true)
      expect(none.state.ringLevelsBySeatId?.[1] ?? 0).toBe(0)
      const legendary = table()
      expect(legendary.cast('Glorious Gale', { stackObjectId: opposing(legendary, 'Isamaru, Hound of Konda') }).ok).toBe(true)
      legendary.resolve()
      expect(countered(legendary, 'Isamaru, Hound of Konda')).toBe(true)
      expect(legendary.state.ringLevelsBySeatId?.[1]).toBe(1)
    })

    it('Reinterpret counters a spell and offers a free spell of equal or lesser mana value from your hand', () => {
      const game = table((copy, seats) => seats[0].handCards.push(copy('Shock', 'shock-h', 1), copy('Hill Giant', 'giant-h', 1)))
      expect(game.cast('Reinterpret', { stackObjectId: opposing(game, 'Grizzly Bears') }).ok).toBe(true)
      const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(countered(game, 'Grizzly Bears')).toBe(true)
      const offer = game.state.pendingKeywordChoice?.decision
      expect(offer).toMatchObject({ type: 'castOffer' })
      expect(offer.options.map((option: any) => option.id)).toEqual(['shock-h'])
      const before = mana(game, 1)
      const free = castSpell(game.seats, game.state, 1, 'shock-h', getCardSpellDefinition(offer.options[0].spellCard), { targetSeatId: 2 }, [], { sourceZone: 'effect' }) as any
      expect(free.ok, free.error).toBe(true)
      expect(mana(game, 1)).toBe(before)
    })

    it('Rites of Refusal counters unless its controller pays {3} for each card you discarded', () => {
      const run = (answer: string) => {
        const game = table((copy, seats) => seats[0].handCards.push(copy('Forest', 'f1', 1), copy('Forest', 'f2', 1)))
        const id = opposing(game)
        const before = mana(game)
        expect(game.cast('Rites of Refusal', { stackObjectId: id }).ok).toBe(true)
        game.resolve(['f1', 'f2', answer])
        return { game, spent: before - mana(game) }
      }
      const paid = run('pay')
      expect(onBattlefield(paid.game)).toBe(true)
      expect(paid.spent).toBe(6)
      expect(paid.game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['f1', 'f2']))
      expect(countered(run('decline').game)).toBe(true)
    })
  })

  describe('C22B delayed draws and mana', () => {
    it('Telim\'Tor\'s Edict exiles a permanent you own or control and draws at the next upkeep', () => {
      expect(table().cast('Telim\'Tor\'s Edict', { targetCardId: 'giant-2' }).ok).toBe(false)
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Grizzly Bears', 'stolen', 1)))
      expect(game.cast('Telim\'Tor\'s Edict', { targetCardId: 'stolen' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('stolen')
      expect(game.ids(1, 'exileCards')).toContain('stolen')
      expect(game.ids(1, 'handCards')).toHaveLength(0)
      runTo(game, 'upkeep', 3)
      game.resolve()
      expect(game.ids(1, 'handCards')).toHaveLength(1)
    })

    it('Lat-Nam\'s Legacy shuffles a card from your hand into your library and then draws two at the next upkeep', () => {
      const game = table((copy, seats) => seats[0].handCards.push(copy('Forest', 'f1', 1)))
      expect(game.cast('Lat-Nam\'s Legacy').ok).toBe(true)
      game.resolve(['f1'])
      expect(game.ids(1, 'handCards')).toHaveLength(0)
      expect(game.seats[0].mainDeck).toHaveLength(4)
      runTo(game, 'upkeep', 3)
      game.resolve()
      expect(game.ids(1, 'handCards')).toHaveLength(2)
      const empty = table()
      empty.cast('Lat-Nam\'s Legacy')
      empty.resolve()
      runTo(empty, 'upkeep', 3)
      empty.resolve()
      expect(empty.ids(1, 'handCards')).toHaveLength(0)
    })

    it('Mana Drain counters a spell and adds {C} equal to its mana value at the beginning of your next main phase (here the second one)', () => {
      const game = table()
      expect(game.cast('Mana Drain', { stackObjectId: opposing(game) }).ok).toBe(true)
      game.resolve()
      expect(countered(game)).toBe(true)
      expect(game.state.delayedTriggers).toHaveLength(1)
      expect(game.state.step).toBe('precombatMain')
      runTo(game, 'postcombatMain', 2)
      game.resolve()
      expect(game.seats[0].manaCounters.colorless).toBe(4)
    })
  })

  describe('C22B library moves', () => {
    it('Consign to Dream returns a permanent to hand, or to the top of the library when it is red or green', () => {
      const run = (target: string) => {
        const game = table()
        expect(game.cast('Consign to Dream', { targetCardId: target }).ok).toBe(true)
        game.resolve()
        return game
      }
      const green = run('bears-2')
      expect(green.seats[1].mainDeck.at(-1).id).toBe('bears-2')
      expect(green.ids(2, 'handCards')).toHaveLength(0)
      const red = run('giant-2')
      expect(red.seats[1].mainDeck.at(-1).id).toBe('giant-2')
      const colorless = run('ring-2')
      expect(colorless.ids(2, 'handCards')).toEqual(['ring-2'])
      expect(colorless.seats[1].mainDeck).toHaveLength(3)
    })

    it('Ether Well puts a creature on top of its owner\'s library, a red one on the bottom if you choose', () => {
      const top = table()
      expect(top.cast('Ether Well', { targetCardId: 'bears-2' }).ok).toBe(true)
      top.resolve()
      expect(top.seats[1].mainDeck.at(-1).id).toBe('bears-2')
      const bottomRed = table()
      bottomRed.cast('Ether Well', { targetCardId: 'giant-2' })
      bottomRed.resolve(['yes'])
      expect(bottomRed.seats[1].mainDeck[0].id).toBe('giant-2')
      const topRed = table()
      topRed.cast('Ether Well', { targetCardId: 'giant-2' })
      topRed.resolve(['no'])
      expect(topRed.seats[1].mainDeck.at(-1).id).toBe('giant-2')
      expect(table().cast('Ether Well', { targetCardId: 'ring-2' }).ok).toBe(false)
    })
  })
})

describe("c22c-authored-spells-counts-and-damage", () => {
  // C22C: authored instants and sorceries (spellAbility): counts of named or controlled cards, optional targets and per-player choices.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Turn to Mist', 'Flame Burst', 'Muscle Burst', 'Growth Cycle', 'Electrostatic Bolt', 'Gold Rush', 'Temporary Truce', 'Mind Bomb', 'Debt to the Kami', 'Doomfall', 'Legions to Ashes',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Alpha Myr', 'Shock', 'Lightning Bolt'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const characteristics = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  // Pass priority (resolving the stack) until the turn reaches `step`, in the table's own state object.
  const runTo = (game: any, step: string) => {
    for (let guard = 0; guard < 80 && game.state.step !== step; guard += 1) {
      if (game.state.step === 'combatDamage' && !game.state.damageResolved) {
        const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(damage.ok, damage.error).toBe(true)
        Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
        continue
      }
      const result: any = passPriority(game.seats, game.state, game.state.prioritySeatId, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      Object.assign(game.state, result.turnState ?? {})
    }
    expect(game.state.step).toBe(step)
  }
  const hand = (seat: number, game: any) => game.ids(seat, 'handCards')

  describe('C22C named-card counts', () => {
    it('Flame Burst deals 2 plus the number of cards named Flame Burst in all graveyards', () => {
      const plain = table()
      expect(plain.cast('Flame Burst', { targetSeatId: 2 }).ok).toBe(true)
      plain.resolve()
      expect(plain.seats[1].lifeTotal).toBe(18)
      const more = table((copy, seats) => { seats[0].graveyardCards.push(copy('Flame Burst', 'fb-1', 1)); seats[1].graveyardCards.push(copy('Flame Burst', 'fb-2', 2)) })
      more.cast('Flame Burst', { targetSeatId: 2 })
      more.resolve()
      expect(more.seats[1].lifeTotal).toBe(16)
    })

    it('Muscle Burst gives +3/+3 plus +1/+1 for each card named Muscle Burst in all graveyards', () => {
      const plain = table()
      expect(plain.cast('Muscle Burst', { targetCardId: 'bears-1' }).ok).toBe(true)
      plain.resolve()
      expect(characteristics(plain, 'bears-1').power).toBe(5)
      const more = table((copy, seats) => { seats[0].graveyardCards.push(copy('Muscle Burst', 'mb-1', 1)); seats[1].graveyardCards.push(copy('Muscle Burst', 'mb-2', 2)) })
      more.cast('Muscle Burst', { targetCardId: 'bears-1' })
      more.resolve()
      expect(characteristics(more, 'bears-1')).toMatchObject({ power: 7, toughness: 7 })
      expect(table().cast('Muscle Burst', { targetCardId: 'jace-1' }).ok).toBe(false)
    })

    it('Growth Cycle gets an additional +2/+2 for each Growth Cycle in your graveyard only', () => {
      const game = table((copy, seats) => { seats[0].graveyardCards.push(copy('Growth Cycle', 'gc-1', 1), copy('Growth Cycle', 'gc-2', 1)); seats[1].graveyardCards.push(copy('Growth Cycle', 'gc-3', 2)) })
      expect(game.cast('Growth Cycle', { targetCardId: 'bears-1' }).ok).toBe(true)
      game.resolve()
      expect(characteristics(game, 'bears-1')).toMatchObject({ power: 9, toughness: 9 })
      const plain = table()
      plain.cast('Growth Cycle', { targetCardId: 'bears-1' })
      plain.resolve()
      expect(characteristics(plain, 'bears-1').power).toBe(5)
    })

    it('Electrostatic Bolt deals 2 damage to a creature, 4 to an artifact creature', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Alpha Myr', 'myr-2', 2)))
      expect(game.cast('Electrostatic Bolt', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(permanent(game, 'giant-2').damageMarked).toBe(2)
      const artifact = table((copy, seats) => seats[1].battlefieldCards.push(copy('Alpha Myr', 'myr-2', 2, { type_line: 'Artifact Creature — Myr', power: 7, toughness: 7 })))
      artifact.cast('Electrostatic Bolt', { targetCardId: 'myr-2' })
      artifact.resolve()
      expect(permanent(artifact, 'myr-2').damageMarked).toBe(4)
    })

    it('Gold Rush makes a Treasure, then gives +2/+2 for each Treasure you control; the target is optional', () => {
      const treasure = (copy: any, id: string) => copy('Sol Ring', id, 1, { type_line: 'Artifact — Treasure' })
      const game = table((copy, seats) => seats[0].battlefieldCards.push(treasure(copy, 't1'), treasure(copy, 't2')))
      expect(game.cast('Gold Rush', { targetCardIds: ['bears-1'] }).ok).toBe(true)
      game.resolve()
      expect(characteristics(game, 'bears-1')).toMatchObject({ power: 8, toughness: 8 })
      const bare = table()
      expect(bare.cast('Gold Rush').ok).toBe(true)
      bare.resolve()
      expect(bare.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(1)
      const single = table()
      single.cast('Gold Rush', { targetCardIds: ['bears-1'] })
      single.resolve()
      expect(characteristics(single, 'bears-1').power).toBe(4)
    })
  })

  describe('C22C targets and players', () => {
    it('Turn to Mist exiles a creature and returns it at the beginning of the next end step', () => {
      const game = table()
      expect(game.cast('Turn to Mist', { targetCardId: 'bears-2' }, { hybridManaPayments: ['white'] }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2, 'exileCards')).toContain('bears-2')
      runTo(game, 'endStep')
      game.resolve()
      expect(game.ids(2)).toContain('bears-2')
      expect(game.ids(2, 'exileCards')).not.toContain('bears-2')
      expect(table().cast('Turn to Mist', { targetCardId: 'jace-2' }, { hybridManaPayments: ['white'] }).ok).toBe(false)
    })

    it('Temporary Truce lets each player draw up to two cards and gain 2 life for each card less than two', () => {
      const game = table()
      expect(game.cast('Temporary Truce').ok).toBe(true)
      game.resolve(['2', '0'])
      expect(hand(1, game)).toHaveLength(2)
      expect(hand(2, game)).toHaveLength(0)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(24)
      const one = table()
      one.cast('Temporary Truce')
      one.resolve(['1', '1'])
      expect(one.seats[0].lifeTotal).toBe(22)
      expect(hand(2, one)).toHaveLength(1)
    })

    it('Mind Bomb deals each player 3 minus the cards they discarded', () => {
      const game = table((copy, seats) => { seats[0].handCards.push(copy('Forest', 'a', 1), copy('Forest', 'b', 1)); seats[1].handCards.push(copy('Forest', 'c', 2)) })
      expect(game.cast('Mind Bomb').ok).toBe(true)
      game.resolve(['a', 'b', 'decline'])
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['a', 'b']))
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(hand(2, game)).toEqual(['c'])
    })
  })

  describe('C22C exile effects', () => {
    it('Debt to the Kami has the opponent exile a creature or an enchantment they control, of their choice', () => {
      const creature = table()
      expect(creature.cast('Debt to the Kami', {}, { modeIndexes: [0], modeTargets: { 0: { targetSeatId: 1 } } }).ok).toBe(false)
      expect(creature.cast('Debt to the Kami', {}, { modeIndexes: [0], modeTargets: { 0: { targetSeatId: 2 } } }).ok).toBe(true)
      creature.resolve(['bears-2'])
      expect(creature.ids(2, 'exileCards')).toEqual(['bears-2'])
      expect(creature.ids(2)).toContain('giant-2')
      const enchantment = table()
      enchantment.cast('Debt to the Kami', {}, { modeIndexes: [1], modeTargets: { 1: { targetSeatId: 2 } } })
      enchantment.resolve()
      expect(enchantment.ids(2, 'exileCards')).toEqual(['pacifism-2'])
      expect(enchantment.ids(2)).toContain('giant-2')
    })

    it('Doomfall either makes the opponent exile a creature or exiles a nonland card from their revealed hand', () => {
      const hands = (copy: any, seats: any[]) => seats[1].handCards.push(copy('Lightning Bolt', 'bolt-h', 2), copy('Forest', 'forest-h', 2))
      const hand2 = table(hands)
      expect(hand2.cast('Doomfall', {}, { modeIndexes: [1], modeTargets: { 1: { targetSeatId: 2 } } }).ok).toBe(true)
      hand2.resolve()
      expect(hand2.ids(2, 'exileCards')).toEqual(['bolt-h'])
      expect(hand(2, hand2)).toEqual(['forest-h'])
      const creature = table(hands)
      creature.cast('Doomfall', {}, { modeIndexes: [0], modeTargets: { 0: { targetSeatId: 2 } } })
      creature.resolve(['giant-2'])
      expect(creature.ids(2, 'exileCards')).toEqual(['giant-2'])
      expect(hand(2, creature)).toEqual(['bolt-h', 'forest-h'])
    })

    it('Legions to Ashes exiles the nonland permanent and every token with the same name that player controls', () => {
      const token = (copy: any, id: string, owner: number) => copy('Grizzly Bears', id, owner, { isToken: true, token: true })
      const game = table((copy, seats) => seats[1].battlefieldCards.push(token(copy, 'tok-2a', 2), token(copy, 'tok-2b', 2)))
      seats(game)
      expect(game.cast('Legions to Ashes', { targetCardId: 'forest-2' }).ok).toBe(false)
      expect(game.cast('Legions to Ashes', { targetCardId: 'bears-1' }).ok).toBe(false)
      const cast = game.cast('Legions to Ashes', { targetCardId: 'bears-2' }, { hybridManaPayments: [] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).not.toContain('tok-2a')
      expect(game.ids(2)).not.toContain('tok-2b')
      expect(game.ids(2)).toContain('giant-2')
      expect(game.ids(1)).toContain('bears-1')
    })
  })

  function seats(game: any) {
    game.seats[0].battlefieldCards.push({ ...structuredClone(game.seats[1].battlefieldCards.find((card: any) => card.id === 'tok-2a')), id: 'tok-1', ownerSeatId: 1 })
  }
})

describe("c22d-authored-spells-graveyards-and-halving", () => {
  // C22D: authored instants and sorceries (spellAbility): returns from graveyards, halving effects, edicts and per-player choices.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Pyrrhic Revival', 'Pox Plague', 'Fraying Omnipotence', 'Brought Back', 'Pull from the Deep', 'Nurgle\'s Conscription',
      'Descent of the Dragons', 'Will of the All-Hunter', 'Urborg Justice', 'Grave Consequences', 'Rofellos\'s Gift',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Shock', 'Lightning Bolt', 'Divination'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const characteristics = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const hand = (seat: number, game: any) => game.ids(seat, 'handCards')
  const dragons = (game: any, seat: number) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === 'Dragon')
  // Resolve the stack, answering each pending choice in order: a list of card ids for an object choice (empty for none), a string for an option.
  const answer = (game: any, answers: (string[] | string)[]) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const next = queue.shift()
        const reply = choice.decision?.type === 'chooseObjects' ? { cardIds: Array.isArray(next) ? next : [] } : { value: next }
        const answered: any = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, reply)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // A creature dies to a spell the opponent casts at it.
  const kill = (game: any, target: string, spell = 'Lightning Bolt') => {
    expect(game.castAs(2, spell, { targetCardId: target }).ok).toBe(true)
    game.resolve()
    expect(game.ids(1)).not.toContain(target)
  }

  describe('C22D returns from graveyards', () => {
    it('Pyrrhic Revival returns every creature card from each graveyard with a -1/-1 counter', () => {
      const game = table((copy, seats) => {
        seats[0].graveyardCards.push(copy('Grizzly Bears', 'gb-1', 1))
        seats[1].graveyardCards.push(copy('Hill Giant', 'hg-2', 2), copy('Grizzly Bears', 'gb-2', 2))
      })
      const cast = game.cast('Pyrrhic Revival', {}, { hybridManaPayments: ['white', 'white', 'white'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('gb-1')
      expect(game.ids(2)).toEqual(expect.arrayContaining(['hg-2', 'gb-2']))
      expect(characteristics(game, 'gb-1')).toMatchObject({ power: 1, toughness: 1 })
      expect(characteristics(game, 'hg-2')).toMatchObject({ power: 2, toughness: 2 })
      expect(game.ids(1, 'graveyardCards')).not.toContain('gb-1')
      expect(game.ids(2, 'graveyardCards')).toEqual(['grave-2'])
    })

    it('Brought Back returns up to two permanent cards put into your graveyard from the battlefield this turn, tapped', () => {
      const game = table((copy, seats) => seats[0].graveyardCards.push(copy('Grizzly Bears', 'stale', 1)))
      kill(game, 'bears-1')
      expect(game.cast('Brought Back', { targetCardIds: ['stale'] }).ok).toBe(false)
      expect(game.cast('Brought Back', { targetCardIds: ['grave-1'] }).ok).toBe(false)
      const cast = game.cast('Brought Back', { targetCardIds: ['bears-1'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('bears-1')
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['stale', 'grave-1']))
      expect(permanent(game, 'bears-1').rotation).not.toBe(0)
    })

    it('Pull from the Deep returns an instant and a sorcery card from your graveyard and exiles itself', () => {
      const game = table((copy, seats) => seats[0].graveyardCards.push(copy('Shock', 'shock-g', 1), copy('Divination', 'div-g', 1)))
      const wrong = table((copy, seats) => seats[0].graveyardCards.push(copy('Shock', 'shock-g', 1), copy('Divination', 'div-g', 1)))
      expect(wrong.cast('Pull from the Deep', { targetCardId: 'div-g', secondTargetCardId: 'shock-g' }).ok).toBe(false)
      const cast = game.cast('Pull from the Deep', { targetCardId: 'shock-g', secondTargetCardId: 'div-g' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(hand(1, game)).toEqual(['div-g', 'shock-g'])
      expect(game.ids(1, 'exileCards')).toContain('Pull from the Deep-card')
      expect(game.ids(1, 'graveyardCards')).toEqual(['grave-1'])
    })

    it('Nurgle\'s Conscription takes a creature card from an opponent\'s graveyard tapped and exiles that graveyard', () => {
      const game = table((copy, seats) => {
        seats[0].graveyardCards.push(copy('Grizzly Bears', 'mine', 1))
        seats[1].graveyardCards.push(copy('Hill Giant', 'hg-2', 2), copy('Shock', 'shock-2', 2))
      })
      expect(game.cast('Nurgle\'s Conscription', { targetCardId: 'mine' }).ok).toBe(false)
      const cast = game.cast('Nurgle\'s Conscription', { targetCardId: 'hg-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('hg-2')
      expect(permanent(game, 'hg-2').rotation).not.toBe(0)
      expect(game.ids(2, 'graveyardCards')).toEqual([])
      expect(game.ids(2, 'exileCards')).toEqual(expect.arrayContaining(['grave-2', 'shock-2']))
      expect(game.ids(1, 'graveyardCards')).toContain('mine')
    })

    it('Rofellos\'s Gift returns an enchantment card for each green card revealed', () => {
      const setup = (copy: any, seats: any[]) => {
        seats[0].handCards.push(copy('Grizzly Bears', 'b1', 1), copy('Grizzly Bears', 'b2', 1), copy('Forest', 'f1', 1))
        seats[0].graveyardCards.push(copy('Pacifism', 'pa', 1), copy('Pacifism', 'pb', 1), copy('Pacifism', 'pc', 1))
      }
      const two = table(setup)
      expect(two.cast('Rofellos\'s Gift').ok).toBe(true)
      answer(two, [['b1', 'b2'], ['pa', 'pb']])
      expect(hand(1, two)).toEqual(['b1', 'b2', 'f1', 'pa', 'pb'])
      expect(two.ids(1, 'graveyardCards')).toContain('pc')
      const none = table(setup)
      none.cast('Rofellos\'s Gift')
      answer(none, [[], []])
      expect(hand(1, none)).toEqual(['b1', 'b2', 'f1'])
    })
  })

  describe('C22D halving and edicts', () => {
    it('Pox Plague halves life, hand and permanents for every player, rounding down', () => {
      const game = table((copy, seats) => seats[0].handCards.push(copy('Forest', 'h1', 1), copy('Forest', 'h2', 1), copy('Forest', 'h3', 1)))
      expect(game.cast('Pox Plague').ok).toBe(true)
      answer(game, ['h1', ['bears-1', 'giant-1'], ['bears-2', 'jace-2', 'forest-2']])
      expect(game.seats[0].lifeTotal).toBe(10)
      expect(game.seats[1].lifeTotal).toBe(10)
      expect(hand(1, game)).toHaveLength(2)
      expect(game.ids(1, 'graveyardCards')).toContain('h1')
      expect(game.seats[0].battlefieldCards).toHaveLength(3)
      expect(game.seats[1].battlefieldCards).toHaveLength(4)
    })

    it('Fraying Omnipotence halves life, hand and creatures, rounding up', () => {
      const game = table((copy, seats) => {
        seats[0].lifeTotal = 15
        seats[0].handCards.push(copy('Forest', 'h1', 1), copy('Forest', 'h2', 1), copy('Forest', 'h3', 1))
        seats[1].battlefieldCards.push(copy('Grizzly Bears', 'extra-2', 2))
      })
      expect(game.cast('Fraying Omnipotence').ok).toBe(true)
      answer(game, ['h1', 'h2', ['bears-1'], ['bears-2', 'giant-2']])
      expect(game.seats[0].lifeTotal).toBe(7)
      expect(game.seats[1].lifeTotal).toBe(10)
      expect(hand(1, game)).toEqual(['h3'])
      expect(game.ids(1)).toContain('giant-1')
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2).filter((id: string) => /bears|giant|extra/.test(id))).toEqual(['extra-2'])
      expect(game.ids(2)).toContain('jace-2')
    })

    it('Descent of the Dragons destroys any number of creatures and each controller gets a 4/4 flying Dragon', () => {
      const game = table()
      const cast = game.cast('Descent of the Dragons', { targetCardIds: ['bears-1', 'giant-2', 'bears-2'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toContain('giant-2')
      expect(dragons(game, 1)).toHaveLength(1)
      expect(dragons(game, 2)).toHaveLength(2)
      expect(dragons(game, 2)[0].keywords ?? []).toContain('Flying')
      expect(table().cast('Descent of the Dragons', { targetCardIds: ['jace-2'] }).ok).toBe(false)
    })

    it('Urborg Justice makes the opponent sacrifice a creature for each creature put into your graveyard this turn', () => {
      const run = (fallen: string[]) => {
        const picks = fallen.length === 0 ? [] : [['bears-2', 'giant-2'].slice(0, fallen.length)]
        const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Grizzly Bears', 'extra-2', 2)))
        for (const id of fallen) kill(game, id)
        // An opponent's creature dying does not count.
        expect(game.cast('Urborg Justice', { targetSeatId: 2 }).ok).toBe(true)
        answer(game, picks)
        return game
      }
      const none = run([])
      expect(none.ids(2)).toEqual(expect.arrayContaining(['bears-2', 'giant-2', 'extra-2']))
      const one = run(['bears-1'])
      expect(one.ids(2).filter((id: string) => /bears|giant|extra/.test(id))).toHaveLength(2)
      const two = run(['bears-1', 'giant-1'])
      expect(two.ids(2).filter((id: string) => /bears|giant|extra/.test(id))).toHaveLength(1)
      expect(table().cast('Urborg Justice', { targetSeatId: 1 }).ok).toBe(false)
      const ownTurn = table()
      expect(ownTurn.castAs(1, 'Lightning Bolt', { targetCardId: 'bears-2' }).ok).toBe(true)
      ownTurn.resolve()
      ownTurn.cast('Urborg Justice', { targetSeatId: 2 })
      ownTurn.resolve()
      expect(ownTurn.ids(2)).toContain('giant-2')
    })

    it('Grave Consequences lets each player exile graveyard cards, then costs 1 life per card left, and you draw', () => {
      const game = table((copy, seats) => {
        seats[0].graveyardCards.push(copy('Shock', 'a', 1), copy('Shock', 'b', 1))
        seats[1].graveyardCards.push(copy('Shock', 'c', 2))
      })
      expect(game.cast('Grave Consequences').ok).toBe(true)
      answer(game, [['a', 'b'], []])
      expect(game.ids(1, 'exileCards')).toEqual(['a', 'b'])
      expect(game.ids(2, 'exileCards')).toEqual([])
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(hand(1, game)).toHaveLength(1)
    })
  })

  describe('C22D pump', () => {
    it('Will of the All-Hunter gives +2/+2, or two +1/+1 counters to a blocking creature', () => {
      const game = table()
      expect(game.cast('Will of the All-Hunter', { targetCardId: 'bears-1' }).ok).toBe(true)
      game.resolve()
      expect(characteristics(game, 'bears-1')).toMatchObject({ power: 4, toughness: 4 })
      expect(permanent(game, 'bears-1').plusOneCounters ?? 0).toBe(0)
      const blocking = table()
      blocking.state.blockers = [{ cardId: 'bears-1', attackerCardId: 'giant-2' }]
      blocking.cast('Will of the All-Hunter', { targetCardId: 'bears-1' })
      blocking.resolve()
      expect(permanent(blocking, 'bears-1').plusOneCounters).toBe(2)
      expect(characteristics(blocking, 'bears-1')).toMatchObject({ power: 4, toughness: 4 })
      expect(table().cast('Will of the All-Hunter', { targetCardId: 'jace-1' }).ok).toBe(false)
    })
  })
})

describe("c22e-authored-spells-names-and-hands", () => {
  // C22E: authored instants and sorceries (spellAbility): chosen card names, a counted exile and an alternative cost.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Predict', 'Lammastide Weave', 'Brain Pry', 'Ruinous Intrusion', 'Mind Swords',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Swamp', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Shock', 'Lightning Bolt'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const characteristics = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const hand = (seat: number, game: any) => game.ids(seat, 'handCards')
  const manaTotal = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0) as number

  describe('C22E chosen names', () => {
    it('Predict draws two when the milled card has the chosen name, otherwise one', () => {
      const run = (name: string) => {
        const game = table()
        expect(game.cast('Predict', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve([name])
        expect(game.ids(2, 'graveyardCards')).toHaveLength(2)
        return game
      }
      expect(hand(1, run('Island'))).toHaveLength(2)
      expect(hand(1, run('Forest'))).toHaveLength(1)
    })

    it('Lammastide Weave gains life equal to the milled card\'s mana value when it has the chosen name, and always draws', () => {
      const run = (name: string) => {
        const game = table((copy, seats) => seats[1].mainDeck.push(copy('Hill Giant', 'top-2', 2)))
        expect(game.cast('Lammastide Weave', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve([name])
        expect(game.ids(2, 'graveyardCards')).toContain('top-2')
        expect(hand(1, game)).toHaveLength(1)
        return game
      }
      expect(run('Hill Giant').seats[0].lifeTotal).toBe(24)
      expect(run('Island').seats[0].lifeTotal).toBe(20)
    })

    it('Brain Pry has the target player discard a card with the chosen name, or you draw a card', () => {
      const setup = (copy: any, seats: any[]) => seats[1].handCards.push(copy('Shock', 'shock-h', 2), copy('Forest', 'forest-h', 2))
      const hit = table(setup)
      expect(hit.cast('Brain Pry', { targetSeatId: 2 }).ok).toBe(true)
      hit.resolve(['Shock'])
      expect(hand(2, hit)).toEqual(['forest-h'])
      expect(hit.ids(2, 'graveyardCards')).toContain('shock-h')
      expect(hand(1, hit)).toHaveLength(0)
      const miss = table(setup)
      miss.cast('Brain Pry', { targetSeatId: 2 })
      miss.resolve(['Lightning Bolt'])
      expect(hand(2, miss)).toEqual(['forest-h', 'shock-h'])
      expect(hand(1, miss)).toHaveLength(1)
    })
  })

  describe('C22E exile and alternative cost', () => {
    it('Ruinous Intrusion exiles an artifact or enchantment and gives a creature you control counters equal to its mana value', () => {
      const game = table()
      expect(game.cast('Ruinous Intrusion', { targetCardId: 'giant-2', secondTargetCardId: 'bears-1' }).ok).toBe(false)
      expect(table().cast('Ruinous Intrusion', { targetCardId: 'pacifism-2', secondTargetCardId: 'bears-2' }).ok).toBe(false)
      const cast = game.cast('Ruinous Intrusion', { targetCardId: 'pacifism-2', secondTargetCardId: 'bears-1' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2, 'exileCards')).toContain('pacifism-2')
      expect(characteristics(game, 'bears-1')).toMatchObject({ power: 4, toughness: 4 })
      const artifact = table()
      artifact.cast('Ruinous Intrusion', { targetCardId: 'ring-2', secondTargetCardId: 'bears-1' })
      artifact.resolve()
      expect(characteristics(artifact, 'bears-1').power).toBe(3)
    })

    it('Mind Swords makes each player exile two cards from their hand, and can be cast by sacrificing a creature with a Swamp', () => {
      const setup = (copy: any, seats: any[]) => {
        seats[0].handCards.push(copy('Forest', 'a', 1), copy('Forest', 'b', 1), copy('Forest', 'c', 1))
        seats[1].handCards.push(copy('Forest', 'd', 2))
      }
      const game = table(setup)
      expect(game.cast('Mind Swords').ok).toBe(true)
      game.resolve(['a,b', 'd'])
      expect(game.ids(1, 'exileCards')).toEqual(['a', 'b'])
      expect(hand(1, game)).toEqual(['c'])
      expect(game.ids(2, 'exileCards')).toEqual(['d'])
      const swamp = table((copy, seats) => { setup(copy, seats); seats[0].battlefieldCards.push(copy('Swamp', 'swamp-1', 1)) })
      const before = manaTotal(swamp)
      const cast = swamp.cast('Mind Swords', {}, { costs: { alternative: 0, payments: [{ cardIds: ['bears-1'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(manaTotal(swamp)).toBe(before)
      expect(swamp.ids(1)).not.toContain('bears-1')
      expect(table(setup).cast('Mind Swords', {}, { costs: { alternative: 0, payments: [{ cardIds: ['bears-1'] }] } }).ok).toBe(false)
    })
  })
})

describe("c23a-authored-spells-removal", () => {
  // C23A: authored instants and sorceries (spellAbility): damage, bounce, destroy and counter spells.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Incinerate', 'Flame Spill', 'Pigment Storm', 'Boomerang Basics', 'Geistwave', 'Bile Blight',
      'Choking Sands', 'Public Execution', 'Deprive', 'Familiar\'s Ruse', 'Disappearing Act', 'Seismic Wave',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Swamp', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Dark Ritual',
      'Reliquary Tower'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => {
    const characteristics = deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
    return [characteristics.power, characteristics.toughness]
  }

  describe('C23A authored spells', () => {
    it('Incinerate deals 3 damage to any target and the creature loses regeneration', () => {
      const game = table()
      const cast = game.cast('Incinerate', { targetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2, 'graveyardCards')).toContain('giant-2')
      const player = table()
      expect(player.cast('Incinerate', { targetSeatId: 2 }).ok).toBe(true)
      player.resolve()
      expect(player.seats[1].lifeTotal).toBe(17)
      expect(table().cast('Incinerate', { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Flame Spill and Pigment Storm deal the excess damage to the creature\'s controller', () => {
      const game = table()
      expect(game.cast('Flame Spill', { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      // Grizzly Bears has toughness 2: 4 damage, 2 of it excess.
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.seats[1].lifeTotal).toBe(18)
      const storm = table()
      expect(storm.cast('Pigment Storm', { targetCardId: 'giant-2' }).ok).toBe(true)
      storm.resolve()
      // Hill Giant has toughness 3: 5 damage, 2 excess.
      expect(storm.ids(2)).not.toContain('giant-2')
      expect(storm.seats[1].lifeTotal).toBe(18)
      expect(table().cast('Flame Spill', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Boomerang Basics and Geistwave bounce a nonland permanent and draw only for your own', () => {
      for (const name of ['Boomerang Basics', 'Geistwave']) {
        const theirs = table()
        expect(theirs.cast(name, { targetCardId: 'giant-2' }).ok).toBe(true)
        theirs.resolve()
        expect(theirs.ids(2, 'handCards')).toContain('giant-2')
        expect(theirs.ids(1, 'handCards')).toEqual([])
        const mine = table()
        expect(mine.cast(name, { targetCardId: 'giant-1' }).ok).toBe(true)
        mine.resolve()
        expect(mine.ids(1, 'handCards')).toEqual(['deck-1-3', 'giant-1'])
        expect(mine.seats[0].mainDeck).toHaveLength(2)
        expect(table().cast(name, { targetCardId: 'forest-2' }).ok).toBe(false)
      }
    })

    it('Bile Blight gives -3/-3 to the target and each creature with its name', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears-2b', 2)))
      game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears-1b', 1))
      expect(game.cast('Bile Blight', { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      // Every Grizzly Bears (2/2) dies to -3/-3, whoever controls it; the other creatures stay.
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).not.toContain('bears-2b')
      expect(game.ids(1)).not.toContain('bears-1b')
      expect(game.ids(2)).toContain('giant-2')
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(1)).toContain('giant-1')
      expect(stats(game, 'giant-2')).toEqual([3, 3])
      expect(table().cast('Bile Blight', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Choking Sands destroys a non-Swamp land and hurts the controller only for a nonbasic one', () => {
      const basic = table()
      expect(basic.cast('Choking Sands', { targetCardId: 'forest-2' }).ok).toBe(true)
      basic.resolve()
      expect(basic.ids(2)).not.toContain('forest-2')
      expect(basic.seats[1].lifeTotal).toBe(20)
      const nonbasic = table((copy, seats) => seats[1].battlefieldCards.push(copy('Reliquary Tower', 'tower-2', 2)))
      expect(nonbasic.cast('Choking Sands', { targetCardId: 'tower-2' }).ok).toBe(true)
      nonbasic.resolve()
      expect(nonbasic.ids(2)).not.toContain('tower-2')
      expect(nonbasic.seats[1].lifeTotal).toBe(18)
      const swamp = table((copy, seats) => seats[1].battlefieldCards.push(copy('Swamp', 'swamp-2', 2)))
      expect(swamp.cast('Choking Sands', { targetCardId: 'swamp-2' }).ok).toBe(false)
      expect(swamp.cast('Choking Sands', { targetCardId: 'giant-2' }).ok).toBe(false)
    })

    it('Public Execution destroys an opponent creature and shrinks the others', () => {
      const game = table()
      expect(game.cast('Public Execution', { targetCardId: 'giant-1' }).ok).toBe(false)
      expect(game.cast('Public Execution', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(stats(game, 'bears-2')).toEqual([0, 2])
      expect(stats(game, 'bears-1')).toEqual([2, 2])
    })

    it('Seismic Wave deals 2 damage to any target and 1 to each nonartifact creature of an opponent', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Sol Ring', 'ring-2b', 2)))
      const cast = game.cast('Seismic Wave', { targetSeatId: 2, secondTargetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(permanent(game, 'bears-2').damageMarked).toBe(1)
      expect(permanent(game, 'giant-2').damageMarked).toBe(1)
      expect(permanent(game, 'bears-1').damageMarked).toBe(0)
      expect(table().cast('Seismic Wave', { targetSeatId: 2, secondTargetSeatId: 1 }).ok).toBe(false)
    })

    it('Deprive, Familiar\'s Ruse and Disappearing Act counter a spell after returning a land, creature or permanent', () => {
      const cases: [string, string, string][] = [['Deprive', 'forest-1', 'bears-1'], ['Familiar\'s Ruse', 'bears-1', 'forest-1'],
        ['Disappearing Act', 'ring-1', 'ring-2']]
      for (const [name, paying, wrong] of cases) {
        const game = table()
        expect(game.castAs(2, 'Dark Ritual').ok).toBe(true)
        const target = { stackObjectId: game.state.stack[0].id }
        expect(game.cast(name, target).ok).toBe(false)
        if (name !== 'Disappearing Act') expect(game.cast(name, target, { costs: { payments: [{ cardIds: [wrong] }] } }).ok).toBe(false)
        const cast = game.cast(name, target, { costs: { payments: [{ cardIds: [paying] }] } })
        expect(cast.ok, cast.error).toBe(true)
        expect(game.ids(1, 'handCards')).toContain(paying)
        game.resolve()
        expect(game.ids(2, 'graveyardCards')).toContain('Dark Ritual-card-2')
        expect(game.state.stack).toEqual([])
      }
    })
  })
})

describe("c23b-authored-spells-pumps-and-animation", () => {
  // C23B: authored instants and sorceries (spellAbility): animation, pumps with attachments, damage from power and optional sacrifices.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Suit Up', 'Mind Transfer Protocol', 'I Am Iron Man', 'Start Your Engines', 'Resolute Strike', 'Vow to Erebor',
      'Battlefield Improvisation', 'Full Steam Ahead', 'Fleeting Flight', 'Insatiable Appetite', 'Pippin\'s Bravery', 'Run Away Together',
      'Self-Destruct', 'Verdant Rebirth', 'Incinerate',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const derived = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const stats = (game: any, id: string) => [derived(game, id).power, derived(game, id).toughness]
  const vehicle = (copy: any, id: string, seat: number) => copy('Sol Ring', id, seat, { type_line: 'Artifact — Vehicle' })
  const food = (copy: any, id: string, seat: number) => copy('Sol Ring', id, seat, { type_line: 'Artifact — Food' })

  describe('C23B authored spells', () => {
    it('Suit Up, Mind Transfer Protocol and I Am Iron Man make an artifact creature with base power and toughness and draw', () => {
      const suit = table((copy, seats) => seats[0].battlefieldCards.push(vehicle(copy, 'vehicle-1', 1)))
      expect(suit.cast('Suit Up', { targetCardId: 'ring-1' }).ok).toBe(false)
      expect(suit.cast('Suit Up', { targetCardId: 'jace-1' }).ok).toBe(false)
      expect(suit.cast('Suit Up', { targetCardId: 'vehicle-1' }).ok).toBe(true)
      suit.resolve()
      expect(derived(suit, 'vehicle-1').typeLine).toMatch(/Creature/)
      expect(stats(suit, 'vehicle-1')).toEqual([4, 5])
      expect(suit.ids(1, 'handCards')).toContain('deck-1-3')
      const creature = table()
      expect(creature.cast('Suit Up', { targetCardId: 'bears-2' }).ok).toBe(true)
      creature.resolve()
      expect(derived(creature, 'bears-2').typeLine).toMatch(/^(?=.*Artifact)(?=.*Creature)/)
      expect(stats(creature, 'bears-2')).toEqual([4, 5])
      const protocol = table()
      expect(protocol.cast('Mind Transfer Protocol', { targetCardId: 'jace-1' }).ok).toBe(false)
      expect(protocol.cast('Mind Transfer Protocol', { targetCardId: 'ring-1' }).ok).toBe(true)
      protocol.resolve()
      expect(derived(protocol, 'ring-1').typeLine).toMatch(/^(?=.*Artifact)(?=.*Creature)/)
      expect(stats(protocol, 'ring-1')).toEqual([4, 5])
      expect(protocol.ids(1, 'handCards')).toContain('deck-1-3')
      const iron = table()
      expect(iron.cast('I Am Iron Man', { targetCardId: 'bears-1' }).ok).toBe(true)
      iron.resolve()
      expect(stats(iron, 'bears-1')).toEqual([4, 4])
      expect(derived(iron, 'bears-1').keywords).toContain('Flying')
      expect(iron.ids(1, 'handCards')).toContain('deck-1-3')
    })

    it('Start Your Engines animates your Vehicles and gives your creatures +2/+0', () => {
      const game = table((copy, seats) => seats[0].battlefieldCards.push(vehicle(copy, 'vehicle-1', 1)))
      game.seats[1].battlefieldCards.push(vehicle(game.copy, 'vehicle-2', 2))
      expect(game.cast('Start Your Engines').ok).toBe(true)
      game.resolve()
      expect(derived(game, 'vehicle-1').typeLine).toMatch(/Creature/)
      expect(derived(game, 'vehicle-2').typeLine).not.toMatch(/Creature/)
      expect(stats(game, 'bears-1')).toEqual([4, 2])
      expect(stats(game, 'bears-2')).toEqual([2, 2])
    })

    it('Resolute Strike and Vow to Erebor attach an Equipment only to a Warrior or Dwarf', () => {
      const withBonesplitter = (copy: any, seats: any[]) => {
        seats[0].battlefieldCards.push(copy('Bonesplitter', 'splitter-1', 1))
        seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1').type_line = 'Creature — Human Warrior'
        seats[0].battlefieldCards.find((card: any) => card.id === 'giant-1').type_line = 'Creature — Dwarf'
      }
      const warrior = table(withBonesplitter)
      expect(warrior.cast('Resolute Strike', { targetCardId: 'bears-1' }).ok).toBe(true)
      warrior.resolve(['splitter-1'])
      expect(stats(warrior, 'bears-1')).toEqual([6, 4])
      expect(permanent(warrior, 'splitter-1').attachedToCardId).toBe('bears-1')
      const plain = table(withBonesplitter)
      expect(plain.cast('Resolute Strike', { targetCardId: 'giant-1' }).ok).toBe(true)
      plain.resolve(['splitter-1'])
      expect(stats(plain, 'giant-1')).toEqual([5, 5])
      expect(permanent(plain, 'splitter-1').attachedToCardId).toBeUndefined()
      const dwarf = table(withBonesplitter)
      dwarf.seats[0].battlefieldCards.find((card: any) => card.id === 'giant-1').rotation = 90
      expect(dwarf.cast('Vow to Erebor', { targetCardId: 'giant-2' }).ok).toBe(false)
      expect(dwarf.cast('Vow to Erebor', { targetCardId: 'giant-1' }).ok).toBe(true)
      dwarf.resolve(['splitter-1'])
      expect(permanent(dwarf, 'giant-1').rotation).toBe(0)
      expect(stats(dwarf, 'giant-1')).toEqual([7, 5])
      expect(permanent(dwarf, 'splitter-1').attachedToCardId).toBe('giant-1')
    })

    it('Battlefield Improvisation attaches Equipment only to an attacking creature', () => {
      const setup = (copy: any, seats: any[]) => seats[0].battlefieldCards.push(copy('Bonesplitter', 'splitter-1', 1), copy('Bonesplitter', 'splitter-1b', 1))
      const attacking = table(setup)
      attacking.state.attackers = [{ cardId: 'bears-1' }]
      expect(attacking.cast('Battlefield Improvisation', { targetCardId: 'bears-1' }).ok).toBe(true)
      attacking.resolve(['splitter-1,splitter-1b'])
      expect(stats(attacking, 'bears-1')).toEqual([8, 4])
      expect(permanent(attacking, 'splitter-1').attachedToCardId).toBe('bears-1')
      expect(permanent(attacking, 'splitter-1b').attachedToCardId).toBe('bears-1')
      const idle = table(setup)
      expect(idle.cast('Battlefield Improvisation', { targetCardId: 'bears-1' }).ok).toBe(true)
      idle.resolve(['splitter-1'])
      expect(stats(idle, 'bears-1')).toEqual([4, 4])
      expect(permanent(idle, 'splitter-1').attachedToCardId).toBeUndefined()
    })

    it('Full Steam Ahead gives each of your creatures +2/+2, trample and a one-blocker limit', () => {
      const game = table()
      expect(game.cast('Full Steam Ahead').ok).toBe(true)
      game.resolve()
      expect(stats(game, 'bears-1')).toEqual([4, 4])
      expect(stats(game, 'giant-1')).toEqual([5, 5])
      expect(derived(game, 'bears-1').keywords).toContain('Trample')
      expect(derived(game, 'bears-1').cantBeBlockedByMoreThanOne).toBe(true)
      expect(stats(game, 'bears-2')).toEqual([2, 2])
      expect(derived(game, 'bears-2').keywords).not.toContain('Trample')
    })

    it('Fleeting Flight puts a +1/+1 counter, gives flying and prevents combat damage to the creature', () => {
      const game = table()
      expect(game.cast('Fleeting Flight', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.cast('Fleeting Flight', { targetCardId: 'bears-1' }).ok).toBe(true)
      game.resolve()
      expect(stats(game, 'bears-1')).toEqual([3, 3])
      expect(derived(game, 'bears-1').keywords).toContain('Flying')
      expect((game.state.replacementEffects ?? []).some((effect: any) => effect.targetCardId === 'bears-1' && effect.combatDamageOnly === true)).toBe(true)
    })

    it('Insatiable Appetite and Pippin\'s Bravery pump more when you sacrifice a Food', () => {
      for (const [name, big, small] of [['Insatiable Appetite', 5, 3], ['Pippin\'s Bravery', 4, 2]] as [string, number, number][]) {
        const fed = table((copy, seats) => seats[0].battlefieldCards.push(food(copy, 'food-1', 1)))
        expect(fed.cast(name, { targetCardId: 'bears-1' }).ok).toBe(true)
        fed.resolve(['food-1'])
        expect(stats(fed, 'bears-1')).toEqual([2 + big, 2 + big])
        expect(fed.ids(1)).not.toContain('food-1')
        const hungry = table()
        expect(hungry.cast(name, { targetCardId: 'bears-1' }).ok).toBe(true)
        hungry.resolve()
        expect(stats(hungry, 'bears-1')).toEqual([2 + small, 2 + small])
        expect(table().cast(name, { targetCardId: 'jace-1' }).ok).toBe(false)
      }
    })

    it('Run Away Together returns two creatures controlled by different players', () => {
      const game = table()
      expect(game.cast('Run Away Together', { targetCardIds: ['bears-1', 'giant-1'] }).ok).toBe(false)
      expect(game.cast('Run Away Together', { targetCardIds: ['bears-1'] }).ok).toBe(false)
      const cast = game.cast('Run Away Together', { targetCardIds: ['bears-1', 'giant-2'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1, 'handCards')).toContain('bears-1')
      expect(game.ids(2, 'handCards')).toEqual(['giant-2'])
      expect(game.ids(1)).not.toContain('bears-1')
    })

    it('Self-Destruct has your creature deal damage equal to its power to another target and to itself', () => {
      const game = table()
      expect(game.cast('Self-Destruct', { targetCardId: 'giant-2', secondTargetCardId: 'bears-2' }).ok).toBe(false)
      expect(game.cast('Self-Destruct', { targetCardId: 'giant-1', secondTargetCardId: 'giant-1' }).ok).toBe(false)
      const cast = game.cast('Self-Destruct', { targetCardId: 'giant-1', secondTargetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(1)).not.toContain('giant-1')
      const player = table()
      expect(player.cast('Self-Destruct', { targetCardId: 'bears-1', secondTargetSeatId: 2 }).ok).toBe(true)
      player.resolve()
      expect(player.seats[1].lifeTotal).toBe(18)
      expect(player.ids(1)).not.toContain('bears-1')
    })

    it('Verdant Rebirth returns the creature to its owner\'s hand if it dies this turn and draws a card', () => {
      const game = table()
      expect(game.cast('Verdant Rebirth', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1, 'handCards')).toContain('deck-1-3')
      expect(game.cast('Incinerate', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2, 'handCards')).toEqual(['giant-2'])
      expect(table().cast('Verdant Rebirth', { targetCardId: 'ring-1' }).ok).toBe(false)
    })
  })
})

describe("c23c-authored-spells-taps-zones-and-control", () => {
  // C23C: authored instants and sorceries (spellAbility): tapping creatures for a count, graveyard returns, mana, control and zone changes.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Harmony of Nature', 'Marshaling the Troops', 'Devout Invocation', 'Reanimate', 'Echoing Return', 'Cabal Ritual',
      'Rite of Flame', 'Wrong Turn', 'Fateful Handoff', 'Ghostway', 'Divine Gambit', 'Armed and Armored', 'Fold into Aether',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Dark Ritual'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)

  describe('C23C authored spells', () => {
    it('Harmony of Nature and Marshaling the Troops gain 4 life for each creature tapped this way', () => {
      for (const name of ['Harmony of Nature', 'Marshaling the Troops']) {
        const game = table()
        permanent(game, 'giant-1').rotation = 90
        expect(game.cast(name).ok).toBe(true)
        // The tapped Hill Giant is not a choice; both Bears-1 is.
        game.resolve(['bears-1'])
        expect(permanent(game, 'bears-1').rotation).toBe(90)
        expect(game.seats[0].lifeTotal).toBe(24)
        expect(game.seats[1].lifeTotal).toBe(20)
        const several = table((copy, seats) => seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bears-1b', 1)))
        expect(several.cast(name).ok).toBe(true)
        several.resolve(['bears-1,bears-1b,giant-1'])
        expect(several.seats[0].lifeTotal).toBe(32)
      }
    })

    it('Devout Invocation creates a 4/4 flying Angel for each creature tapped this way', () => {
      const game = table()
      expect(game.cast('Devout Invocation').ok).toBe(true)
      game.resolve(['bears-1,giant-1'])
      const angels = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Angel')
      expect(angels).toHaveLength(2)
      expect(angels[0]).toMatchObject({ power: 4, toughness: 4 })
      expect(permanent(game, 'giant-1').rotation).toBe(90)
      const none = table()
      for (const id of ['bears-1', 'giant-1']) permanent(none, id).rotation = 90
      expect(none.cast('Devout Invocation').ok).toBe(true)
      none.resolve()
      expect(none.seats[0].battlefieldCards.filter((card: any) => card.name === 'Angel')).toHaveLength(0)
    })

    it('Reanimate returns a creature card from any graveyard under your control and costs life equal to its mana value', () => {
      const game = table((copy, seats) => seats[1].graveyardCards.push(copy('Hill Giant', 'dead-giant', 2)))
      expect(game.cast('Reanimate', { targetCardId: 'grave-2' }).ok).toBe(false)
      expect(game.cast('Reanimate', { targetCardId: 'dead-giant' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('dead-giant')
      expect(game.ids(2, 'graveyardCards')).not.toContain('dead-giant')
      expect(game.seats[0].lifeTotal).toBe(16)
    })

    it('Echoing Return returns the creature card and every card with its name from your graveyard', () => {
      const setup = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Grizzly Bears', 'dead-a', 1), copy('Grizzly Bears', 'dead-b', 1), copy('Hill Giant', 'dead-c', 1))
      const game = table((copy, seats) => { setup(copy, seats); seats[1].graveyardCards.push(copy('Grizzly Bears', 'dead-theirs', 2)) })
      expect(game.cast('Echoing Return', { targetCardId: 'dead-theirs' }).ok).toBe(false)
      expect(game.cast('Echoing Return', { targetCardId: 'dead-a' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1, 'handCards')).toEqual(expect.arrayContaining(['dead-a', 'dead-b']))
      expect(game.ids(1, 'handCards')).not.toContain('dead-c')
      expect(game.ids(1, 'graveyardCards')).toContain('dead-c')
      expect(game.ids(2, 'graveyardCards')).toContain('dead-theirs')
    })

    it('Cabal Ritual adds three black mana, five with threshold', () => {
      const base = table()
      expect(base.cast('Cabal Ritual').ok).toBe(true)
      base.resolve()
      const full = table((copy, seats) => { for (let index = 0; index < 6; index += 1) seats[0].graveyardCards.push(copy('Island', `fill-${index}`, 1)) })
      expect(full.seats[0].graveyardCards).toHaveLength(7)
      expect(full.cast('Cabal Ritual').ok).toBe(true)
      full.resolve()
      expect(full.seats[0].manaCounters.black - base.seats[0].manaCounters.black).toBe(2)
    })

    it('Rite of Flame adds {R}{R} and {R} for each Rite of Flame in each graveyard', () => {
      const base = table()
      expect(base.cast('Rite of Flame').ok).toBe(true)
      base.resolve()
      const more = table((copy, seats) => { seats[0].graveyardCards.push(copy('Rite of Flame', 'rite-a', 1)); seats[1].graveyardCards.push(copy('Rite of Flame', 'rite-b', 2)) })
      expect(more.cast('Rite of Flame').ok).toBe(true)
      more.resolve()
      expect(base.seats[0].manaCounters.red).toBe(9 - 1 + 2)
      expect(more.seats[0].manaCounters.red).toBe(9 - 1 + 4)
    })

    it('Wrong Turn gives an opponent control of target creature', () => {
      const game = table()
      expect(game.cast('Wrong Turn', { targetSeatId: 1, secondTargetCardId: 'bears-1' }).ok).toBe(false)
      expect(game.cast('Wrong Turn', { targetSeatId: 2, secondTargetCardId: 'jace-1' }).ok).toBe(false)
      const cast = game.cast('Wrong Turn', { targetSeatId: 2, secondTargetCardId: 'giant-1' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).toContain('giant-1')
      expect(game.ids(1)).not.toContain('giant-1')
    })

    it('Fateful Handoff draws cards equal to the mana value and gives the permanent to an opponent', () => {
      const game = table()
      expect(game.cast('Fateful Handoff', { targetCardId: 'bears-2' }).ok).toBe(false)
      expect(game.cast('Fateful Handoff', { targetCardId: 'bears-1' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1, 'handCards')).toEqual(expect.arrayContaining(['deck-1-3', 'deck-1-2']))
      expect(game.ids(2)).toContain('bears-1')
      expect(game.ids(1)).not.toContain('bears-1')
    })

    it('Ghostway exiles each creature you control until the next end step and leaves the others', () => {
      const game = table()
      expect(game.cast('Ghostway').ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(1)).not.toContain('giant-1')
      expect(game.ids(1, 'exileCards')).toEqual(expect.arrayContaining(['bears-1', 'giant-1']))
      expect(game.seats[0].exileCards.every((card: any) => card.returnFromExileAtNextEndStep === true && card.returnFromExileControllerSeatId === 1)).toBe(true)
      expect(game.ids(2)).toContain('giant-2')
      expect(game.ids(1)).toContain('jace-1')
    })

    it('Divine Gambit exiles an opponent permanent and lets its controller put a permanent card from hand onto the battlefield', () => {
      const game = table((copy, seats) => seats[1].handCards.push(copy('Forest', 'hand-forest', 2), copy('Dark Ritual', 'hand-ritual', 2)))
      expect(game.cast('Divine Gambit', { targetCardId: 'giant-1' }).ok).toBe(false)
      expect(game.cast('Divine Gambit', { targetCardId: 'forest-2' }).ok).toBe(false)
      expect(game.cast('Divine Gambit', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve(['hand-forest'])
      expect(game.ids(2, 'exileCards')).toContain('giant-2')
      expect(game.ids(2)).toContain('hand-forest')
      expect(game.ids(2, 'handCards')).toEqual(['hand-ritual'])
    })

    it('Armed and Armored animates your Vehicles and attaches Equipment to a Dwarf you choose', () => {
      const game = table((copy, seats) => {
        seats[0].battlefieldCards.push(copy('Sol Ring', 'vehicle-1', 1, { type_line: 'Artifact — Vehicle' }), copy('Bonesplitter', 'splitter-1', 1))
        seats[0].battlefieldCards.find((card: any) => card.id === 'giant-1').type_line = 'Creature — Dwarf'
      })
      expect(game.cast('Armed and Armored').ok).toBe(true)
      // The only Dwarf is chosen without a question.
      game.resolve(['splitter-1'])
      expect(permanent(game, 'giant-1').attachedToCardId).toBeUndefined()
      expect(permanent(game, 'splitter-1').attachedToCardId).toBe('giant-1')
      const types = (id: string) => (game.state.continuousEffects.filter((effect: any) => effect.targetCardId === id)).length
      expect(types('vehicle-1')).toBeGreaterThan(0)
      expect(types('bears-1')).toBe(0)
    })

    it('Fold into Aether counters a spell and its controller may put a creature card from their hand onto the battlefield', () => {
      const game = table((copy, seats) => seats[1].handCards.push(copy('Grizzly Bears', 'hand-bears', 2)))
      expect(game.castAs(2, 'Dark Ritual').ok).toBe(true)
      expect(game.cast('Fold into Aether', { stackObjectId: 'nothing' }).ok).toBe(false)
      expect(game.cast('Fold into Aether', { stackObjectId: game.state.stack[0].id }).ok).toBe(true)
      game.resolve(['hand-bears'])
      expect(game.ids(2, 'graveyardCards')).toContain('Dark Ritual-card-2')
      expect(game.ids(2)).toContain('hand-bears')
    })
  })
})

describe("c23d-authored-spells-copies-lands-and-requirements", () => {
  // C23D: authored instants and sorceries (spellAbility): token copies, land destruction, counts of opposing permanents, combat requirements and proliferate.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Clone Legion', 'Feast of Worms', 'Curious Herd', 'Oketra\'s Last Mercy', 'Aggravate', 'Mark for Death',
      'Warriors\' Lesson', 'Expansion Algorithm', 'Fade from History',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const names = (game: any, seat: number) => game.seats[seat - 1].battlefieldCards.map((card: any) => card.name).sort()

  describe('C23D authored spells', () => {
    it('Clone Legion creates a token copy of each creature target player controls', () => {
      const game = table()
      expect(game.cast('Clone Legion', {}).ok).toBe(false)
      const cast = game.cast('Clone Legion', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const tokens = game.seats[0].battlefieldCards.filter((card: any) => card.isToken === true)
      expect(tokens.map((card: any) => card.name).sort()).toEqual(['Grizzly Bears', 'Hill Giant'])
      expect(names(game, 2)).toEqual(names(table(), 2))
    })

    it('Feast of Worms destroys a land and makes the controller sacrifice another only if it was legendary', () => {
      const plain = table()
      expect(plain.cast('Feast of Worms', { targetCardId: 'giant-2' }).ok).toBe(false)
      expect(plain.cast('Feast of Worms', { targetCardId: 'forest-2' }).ok).toBe(true)
      plain.resolve()
      expect(plain.ids(2)).not.toContain('forest-2')
      const legendary = table((copy, seats) => seats[1].battlefieldCards.push(copy('Forest', 'legend-2', 2, { type_line: 'Legendary Land — Forest' }),
        copy('Island', 'island-2', 2), copy('Island', 'island-2b', 2)))
      expect(legendary.cast('Feast of Worms', { targetCardId: 'legend-2' }).ok).toBe(true)
      legendary.resolve(['island-2b'])
      expect(legendary.ids(2)).not.toContain('legend-2')
      expect(legendary.ids(2)).not.toContain('island-2b')
      expect(legendary.ids(2)).toEqual(expect.arrayContaining(['forest-2', 'island-2']))
    })

    it('Curious Herd creates a Beast for each artifact the target opponent controls', () => {
      const game = table()
      expect(game.cast('Curious Herd', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.cast('Curious Herd', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      // Sol Ring and Bonesplitter.
      const beasts = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Beast')
      expect(beasts).toHaveLength(2)
      expect(beasts[0]).toMatchObject({ power: 3, toughness: 3 })
    })

    it('Oketra\'s Last Mercy sets your life to your starting life total and stops your lands untapping', () => {
      const game = table((copy, seats) => { seats[0].lifeTotal = 7; seats[0].startingLifeTotal = 40 })
      expect(game.cast('Oketra\'s Last Mercy').ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(40)
      // A player effect: every land you control stays tapped in your next untap step (also one that enters later).
      const locks = (game.state.playerEffects ?? []).filter((effect: any) => effect.kind === 'landsDontUntapNextUntapStep')
      expect(locks.map((effect: any) => effect.seatId)).toEqual([1])
      expect(game.seats[1].lifeTotal).toBe(20)
    })

    it('Aggravate damages each creature target player controls and makes them attack', () => {
      const game = table()
      expect(game.cast('Aggravate', {}).ok).toBe(false)
      expect(game.cast('Aggravate', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(permanent(game, 'bears-2').damageMarked).toBe(1)
      expect(permanent(game, 'giant-2').damageMarked).toBe(1)
      expect(permanent(game, 'bears-2').mustAttackTurnNumber).toBe(2)
      expect(permanent(game, 'giant-2').mustAttackTurnNumber).toBe(2)
      expect(permanent(game, 'bears-1').damageMarked).toBe(0)
      expect(permanent(game, 'bears-1').mustAttackTurnNumber).toBeUndefined()
    })

    it('Mark for Death untaps the creature, makes it block and stops the controller\'s other creatures blocking', () => {
      const game = table()
      permanent(game, 'giant-2').rotation = 90
      expect(game.cast('Mark for Death', { targetCardId: 'giant-1' }).ok).toBe(false)
      expect(game.cast('Mark for Death', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(permanent(game, 'giant-2').rotation).toBe(0)
      expect(permanent(game, 'giant-2').mustBlockTurnNumber).toBe(2)
      const derived = (id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
      expect(derived('bears-2').keywords).toContain('Can\'t block')
      expect(derived('giant-2').keywords).not.toContain('Can\'t block')
      expect(derived('bears-1').keywords).not.toContain('Can\'t block')
    })

    it('Warriors\' Lesson grants the draw trigger to up to two creatures you control', () => {
      const game = table()
      expect(game.cast('Warriors\' Lesson', { targetCardIds: ['bears-1', 'giant-2'] }).ok).toBe(false)
      expect(game.cast('Warriors\' Lesson', { targetCardIds: ['bears-1', 'giant-1', 'bears-1'] }).ok).toBe(false)
      const cast = game.cast('Warriors\' Lesson', { targetCardIds: ['bears-1', 'giant-1'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      for (const id of ['bears-1', 'giant-1']) {
        const granted = (permanent(game, id).copiedTriggeredAbilities ?? []).filter((trigger: any) => trigger.granted)
        expect(granted).toHaveLength(1)
        expect(granted[0].untilTurnNumber).toBe(2)
      }
      expect(permanent(game, 'bears-2').copiedTriggeredAbilities ?? []).toHaveLength(0)
    })

    it('Expansion Algorithm proliferates X times', () => {
      const game = table()
      permanent(game, 'giant-1').counters = { '+1/+1': 1 }
      const cast = game.cast('Expansion Algorithm', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['giant-1', 'giant-1'])
      expect(permanent(game, 'giant-1').counters['+1/+1']).toBe(3)
      const none = table()
      permanent(none, 'giant-1').counters = { '+1/+1': 1 }
      expect(none.cast('Expansion Algorithm', {}, { xValue: 0 }).ok).toBe(true)
      none.resolve()
      expect(permanent(none, 'giant-1').counters['+1/+1']).toBe(1)
    })

    it('Fade from History gives a Bear to each player with an artifact or enchantment, then destroys them all', () => {
      const game = table((copy, seats) => seats[0].battlefieldCards.splice(seats[0].battlefieldCards.findIndex((card: any) => card.id === 'ring-1'), 1))
      expect(game.cast('Fade from History').ok).toBe(true)
      game.resolve()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Bear')).toHaveLength(0)
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Bear')).toHaveLength(1)
      expect(game.ids(2)).not.toContain('ring-2')
      expect(game.ids(2)).not.toContain('pacifism-2')
      const both = table()
      expect(both.cast('Fade from History').ok).toBe(true)
      both.resolve()
      expect(both.seats[0].battlefieldCards.filter((card: any) => card.name === 'Bear')).toHaveLength(1)
      expect(both.ids(1)).not.toContain('ring-1')
      expect(both.ids(1)).toContain('giant-1')
    })
  })
})

describe("c23e-authored-spells-simultaneous-choices", () => {
  // C23E: authored sorceries (spellAbility) in which each player chooses a land of each basic land type and the choices are applied together.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Planar Overlay', 'Global Ruin',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Mountain', 'Swamp', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Dark Ritual'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)

  describe('C23E authored spells', () => {
    it('Planar Overlay returns one land of each basic land type each player controls', () => {
      const game = table((copy, seats) => {
        seats[0].battlefieldCards.push(copy('Island', 'island-1', 1), copy('Island', 'island-1b', 1), copy('Mountain', 'mountain-1', 1))
        seats[1].battlefieldCards.push(copy('Swamp', 'swamp-2', 2))
      })
      expect(game.cast('Planar Overlay').ok).toBe(true)
      game.resolve(['island-1b'])
      // One Island (of two), the Forest, the Mountain of seat 1; the Forest and the Swamp of seat 2.
      expect(game.ids(1, 'handCards')).toEqual(expect.arrayContaining(['island-1b', 'mountain-1', 'forest-1']))
      expect(game.ids(1, 'handCards')).not.toContain('island-1')
      expect(game.ids(1)).toContain('island-1')
      expect(game.ids(2, 'handCards')).toEqual(expect.arrayContaining(['swamp-2', 'forest-2']))
      expect(game.ids(1)).toContain('giant-1')
    })

    it('Global Ruin keeps one land of each basic land type per player and sacrifices the rest', () => {
      const game = table((copy, seats) => {
        seats[0].battlefieldCards.push(copy('Island', 'island-1', 1), copy('Island', 'island-1b', 1), copy('Forest', 'forest-1b', 1), copy('Mountain', 'mountain-1', 1))
        seats[1].battlefieldCards.push(copy('Swamp', 'swamp-2', 2), copy('Swamp', 'swamp-2b', 2))
      })
      expect(game.cast('Global Ruin').ok).toBe(true)
      // Choices in order Plains, Island, Swamp, Mountain, Forest: seat 1 Island (two), Mountain (one: automatic), Forest (two); seat 2 Swamp (two), Forest (one: automatic).
      game.resolve(['island-1b', 'forest-1b', 'swamp-2b'])
      expect(game.ids(1)).toEqual(expect.arrayContaining(['forest-1b', 'island-1b', 'mountain-1']))
      expect(game.ids(1)).not.toContain('forest-1')
      expect(game.ids(1)).not.toContain('island-1')
      expect(game.ids(2)).toEqual(expect.arrayContaining(['forest-2', 'swamp-2b']))
      expect(game.ids(2)).not.toContain('swamp-2')
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['forest-1', 'island-1']))
      expect(game.ids(1)).toContain('giant-1')
    })
  })
})

describe("c24a-authored-creature-triggers-2", () => {
  const table = __imp_table_1
  // C24A: authored creatures with end-step, upkeep and search triggers, played through the rules engine.
  const NAMES = ['Sphinx Sovereign', 'Furnace Punisher', 'Vaultguard Trooper', 'Narset, Jeskai Waymaster', 'Curse-Marred Demon',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Sol Ring']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order (a value, or the first option).
  function drain(game: any, answers: string[] = [], searchPick?: string) {
    const queue = [...answers]
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) { resolveLandcycling(searching, searchPick, undefined, false, game.state, game.seats); continue }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }
  const endStep = (game: any, seatId = 1) => game.trigger([{ type: 'turn-end-step-begins', seatId }])
  const upkeep = (game: any, seatId: number) => game.trigger([{ type: 'turn-upkeep-begins', seatId }])

  describe('C24A end-step triggers', () => {
    it('Sphinx Sovereign gains you 3 life when untapped, and drains each opponent when tapped', () => {
      const game = table(cards)
      game.put(1, 'Sphinx Sovereign', 'sphinx')
      endStep(game)
      drain(game)
      expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([23, 20])
      game.onBattlefield(1, 'sphinx').rotation = 90
      endStep(game)
      drain(game)
      expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([23, 17])
      // Only at the beginning of your own end step.
      endStep(game, 2)
      expect(game.state.stack.length).toBe(0)
    })

    it('Vaultguard Trooper may discard your hand and draw two only with two or more tapped creatures', () => {
      const game = table(cards)
      game.put(1, 'Vaultguard Trooper', 'trooper')
      for (const id of ['a', 'b', 'c']) game.put(1, 'Island', id, 'handCards')
      const tapped = game.put(1, 'Grizzly Bears', 'bears')
      tapped.rotation = 90
      endStep(game)
      expect(game.state.stack.length).toBe(0)
      game.onBattlefield(1, 'trooper').rotation = 90
      endStep(game)
      drain(game, ['no'])
      expect(game.seats[0].handCards.length).toBe(3)
      endStep(game)
      drain(game, ['yes'])
      expect(game.seats[0].handCards.length).toBe(2)
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['a', 'b', 'c'])
    })

    it('Narset may discard your hand and draw a card for each spell you cast this turn', () => {
      const game = table(cards)
      game.put(1, 'Narset, Jeskai Waymaster', 'narset')
      for (const id of ['a', 'b']) game.put(1, 'Island', id, 'handCards')
      game.put(1, 'Grizzly Bears', 'bears-card', 'handCards')
      expect(game.cast(1, 'Hill Giant', 'giant').ok).toBe(true)
      game.resolve()
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      game.resolve()
      endStep(game)
      drain(game, ['no'])
      expect(game.seats[0].handCards.length).toBe(3)
      endStep(game)
      drain(game, ['yes'])
      expect(game.seats[0].handCards.length).toBe(2)
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['a', 'b', 'bears-card'])
    })
  })

  describe('C24A upkeep triggers', () => {
    it('Furnace Punisher damages each player at their upkeep unless they control two or more basic lands', () => {
      const game = table(cards)
      game.put(1, 'Furnace Punisher', 'punisher')
      game.put(1, 'Island', 'a'); game.put(1, 'Forest', 'b')
      game.put(2, 'Island', 'c'); game.put(2, 'Sol Ring', 'ring')
      upkeep(game, 1)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
      upkeep(game, 2)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      game.put(2, 'Forest', 'd')
      upkeep(game, 2)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
  })

  describe('C24A search trigger', () => {
    it('Curse-Marred Demon searches for any card into your hand, then discards a card at random', () => {
      const game = table(cards)
      game.put(1, 'Curse-Marred Demon', 'demon')
      game.put(1, 'Sol Ring', 'ring-deck', 'mainDeck')
      game.put(1, 'Island', 'held', 'handCards')
      game.trigger([{ type: 'permanent-entered', cardId: 'demon', seatId: 1 }])
      drain(game, [], 'ring-deck')
      // The hand held one card and the search added one; one of the two was discarded at random.
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].graveyardCards.length).toBe(1)
      expect(game.seats[0].mainDeck.some((card: any) => card.id === 'ring-deck')).toBe(false)
    })
  })
})
