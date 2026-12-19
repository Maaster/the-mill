// Consolidated test suite (25 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell, expireEndOfTurnEffects, activateLandAbility, activateKeywordAbility } from '../server/rules-engine.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { table } from './support/c3-table'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { sacrificePermanentForRules, performStateBasedActions } from '../server/rules-state.mjs'
import { movePermanentForRules } from '../server/rules-state/rules-zone-moves.mjs'
import { castSpell as __imp_castSpell_1 } from '../server/rules-casting.mjs'
import { advance, attack, runTo } from './support/combat-table'
import { declareBlocker } from '../server/combat-rules.mjs'

describe("b17e-mindreaver", () => {
  const NAMES = ['Mindreaver', 'Giant Growth', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const top = (game: any) => game.state.stack[game.state.stack.length - 1].id
  const onDeck = (game: any, seatId: number, name: string, id: string) => {
    game.seats[seatId - 1].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatId })
  }

  describe('B17E: Mindreaver', () => {
    it('heroic exiles the top three cards of target player\'s library; {U}{U}, sacrifice counters a spell with one of their names', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mindreaver', 'reaver')
      onDeck(game, 2, 'Hill Giant', 'top-3')
      onDeck(game, 2, 'Lightning Bolt', 'top-2')
      onDeck(game, 2, 'Island', 'top-1')
      const growth = game.cast('Giant Growth', { targetCardId: 'reaver' })
      expect(growth.ok, growth.error).toBe(true)
      expect(game.stacked('reaver')).toBe(1)
      game.drain(['2'])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['top-1', 'top-2', 'top-3']))
      expect(game.seats[1].exileCards.every((card: any) => card.exiledWithCardId === 'reaver')).toBe(true)

      // The opponent casts Lightning Bolt (a name exiled with it) and then Shock (not).
      game.state.activeSeatId = 2
      game.cast('Shock', { targetSeatId: 1 }, {}, 2)
      const shockId = top(game)
      game.state.prioritySeatId = 1
      expect(game.activate('reaver', { targetStackObjectId: shockId }).ok).toBe(false)
      game.drain()
      game.state.activeSeatId = 2
      game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      const boltId = top(game)
      game.state.prioritySeatId = 1
      const life = game.seats[0].lifeTotal
      const result = game.activate('reaver', { targetStackObjectId: boltId })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(18)
      expect(game.zone(1, 'graveyardCards')).toContain('reaver')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(life)
      expect(game.zone(2, 'graveyardCards')).toContain('Lightning Bolt-spell')
    })

    it('heroic does not trigger for a spell that targets another creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mindreaver', 'reaver')
      game.put(1, 'Grizzly Bears', 'bear')
      game.cast('Giant Growth', { targetCardId: 'bear' })
      expect(game.stacked('reaver')).toBe(0)
    })
  })
})

describe("b17f-copy-cast-spells", () => {
  const NAMES = ['The Sixth Doctor', 'Donal, Herald of Wings', 'Isamaru, Hound of Konda', 'Sol Ring', 'Grizzly Bears', 'Serra Angel', 'Wind Drake', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const named = (game: any, name: string) => game.seats[0].battlefieldCards.filter((card: any) => card.name === name)

  describe('B17F: copy-on-cast triggers with copy exceptions', () => {
    it('The Sixth Doctor copies the first historic spell each turn; the copy is a nonlegendary token', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Sixth Doctor', 'doctor')
      game.run('Isamaru, Hound of Konda')
      const dogs = named(game, 'Isamaru, Hound of Konda')
      expect(dogs).toHaveLength(2)
      const token = dogs.find((card: any) => card.isToken)
      expect(token).toBeTruthy()
      expect(game.view(token).typeLine).not.toMatch(/Legendary/)
      // Only once each turn.
      game.run('Sol Ring')
      expect(named(game, 'Sol Ring')).toHaveLength(1)
      // A next turn: an artifact is historic.
      game.state.turnNumber += 1
      game.mana()
      const again = game.castRaw(1, 'Sol Ring', 'ring-2')
      expect(again.ok, again.error).toBe(true)
      game.drain()
      expect(named(game, 'Sol Ring')).toHaveLength(3)

      const plain = familyTable(cards) as any
      plain.put(1, 'The Sixth Doctor', 'doctor')
      plain.cast('Grizzly Bears')
      expect(plain.stacked('doctor')).toBe(0)
    })

    it('Donal may copy a nonlegendary flying creature spell once each turn; the copy is a 1/1 Spirit too', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Donal, Herald of Wings', 'donal')
      game.run('Serra Angel', {}, {}, ['yes'])
      const angels = named(game, 'Serra Angel')
      expect(angels).toHaveLength(2)
      const token = angels.find((card: any) => card.isToken)
      const view = game.view(token)
      expect([view.power, view.toughness]).toEqual([1, 1])
      expect(view.typeLine).toMatch(/Angel/)
      expect(view.typeLine).toMatch(/Spirit/)
      expect(view.keywords).toContain('Flying')
      const original = angels.find((card: any) => !card.isToken)
      expect(game.view(original).power).toBe(4)
      // Once each turn: the next flyer isn't copied.
      game.run('Wind Drake')
      expect(named(game, 'Wind Drake')).toHaveLength(1)

      const declined = familyTable(cards) as any
      declined.put(1, 'Donal, Herald of Wings', 'donal')
      declined.run('Wind Drake', {}, {}, ['no'])
      expect(named(declined, 'Wind Drake')).toHaveLength(1)
      // Without flying: no trigger.
      declined.cast('Grizzly Bears')
      expect(declined.stacked('donal')).toBe(0)
    })
  })
})

describe("b17g-frontline-heroism", () => {
  const NAMES = ['Frontline Heroism', 'Giant Growth', 'Prey Upon', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B17G: Frontline Heroism', () => {
    it('enters with a hasty Soldier; a spell that targets only one creature of yours makes a Soldier and a copy targeting it', () => {
      const game = familyTable(cards) as any
      game.run('Frontline Heroism')
      expect(game.tokens(1, 'Soldier')).toHaveLength(1)
      expect(game.view(game.tokens(1, 'Soldier')[0]).keywords).toContain('Haste')

      game.put(1, 'Grizzly Bears', 'bear')
      game.run('Giant Growth', { targetCardId: 'bear' })
      const soldiers = game.tokens(1, 'Soldier')
      expect(soldiers).toHaveLength(2)
      expect(game.view(game.find('bear')).power).toBe(5)
      const pumped = soldiers.map((token: any) => game.view(token).power).sort()
      expect(pumped).toEqual([1, 4])

      // Two targets, or an opponent's creature: no trigger.
      game.put(2, 'Hill Giant', 'giant')
      game.run('Prey Upon', { targetCardId: 'bear', secondTargetCardId: 'giant' })
      expect(game.tokens(1, 'Soldier')).toHaveLength(2)
      game.state.turnNumber += 1
      game.mana()
      game.put(2, 'Hill Giant', 'giant-2')
      const other = game.castRaw(1, 'Giant Growth', 'growth-2', { targetCardId: 'giant-2' })
      expect(other.ok, other.error).toBe(true)
      expect(game.stacked('Frontline Heroism-spell')).toBe(0)
    })
  })
})

describe("b17i-audacious-swap", () => {
  const NAMES = ['Audacious Swap', 'Hill Giant', 'Grizzly Bears', 'Forest', 'Sol Ring', 'Pacifism', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // Seat 2's library is the given cards, the last one on top.
  const library = (game: any, names: [string, string][]) => {
    game.seats[1].mainDeck = names.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 2 }))
  }

  describe('B17I: Audacious Swap', () => {
    it('a land on top: the owner puts it onto the battlefield ({3}{R} paid)', () => {
      // An empty library: the shuffled permanent is the top card. A land target comes right back.
      const game = familyTable(cards) as any
      game.put(2, 'Forest', 'forest')
      library(game, [])
      const cast = game.cast('Audacious Swap', { targetCardId: 'forest' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.red).toBe(19)
      game.drain()
      expect(game.seatOf('forest')).toBe(2)
      expect(game.zone(2, 'mainDeck')).toEqual([])
      expect(game.zone(2, 'exileCards')).toEqual([])
    })

    it('a nonland on top: its owner may cast it free; an enchantment can\'t be targeted; casualty copies it', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring')
      library(game, [])
      game.cast('Audacious Swap', { targetCardId: 'ring' })
      game.resolve()
      // Declined: the Sol Ring stays in exile.
      game.answer(2, { value: 'decline' })
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('ring')
      const offeredBefore = familyTable(cards) as any
      offeredBefore.put(2, 'Sol Ring', 'ring')
      library(offeredBefore, [])
      offeredBefore.cast('Audacious Swap', { targetCardId: 'ring' })
      offeredBefore.resolve()
      expect(offeredBefore.choice()?.decision?.type).toBe('castOffer')
      expect(offeredBefore.choice()?.chooserSeatId).toBe(2)
      const ring = offeredBefore.seats[1].exileCards.find((card: any) => card.id === 'ring')
      const free = castSpell(offeredBefore.seats, offeredBefore.state, 2, 'ring', getCardSpellDefinition(ring), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
      expect(free.ok, free.error).toBe(true)
      offeredBefore.drain()
      expect(offeredBefore.seatOf('ring')).toBe(2)

      const aura = familyTable(cards) as any
      aura.put(2, 'Grizzly Bears', 'bear')
      aura.put(2, 'Pacifism', 'pacifism')
      expect(aura.cast('Audacious Swap', { targetCardId: 'pacifism' }).ok).toBe(false)

      // Casualty 2: sacrifice a creature with power 2 or greater, copy the spell (new target).
      const copied = familyTable(cards) as any
      copied.put(1, 'Hill Giant', 'my-giant')
      copied.put(2, 'Grizzly Bears', 'bear')
      copied.put(2, 'Sol Ring', 'ring')
      library(copied, [])
      const cast = copied.cast('Audacious Swap', { targetCardId: 'bear' }, { casualtySacrificeCardId: 'my-giant' })
      expect(cast.ok, cast.error).toBe(true)
      expect(copied.zone(1, 'graveyardCards')).toContain('my-giant')
      // The casualty copy targets the Sol Ring (a new target).
      copied.resolve()
      copied.resolve()
      copied.answer(1, { value: 'ring' })
      if (!copied.choice()) copied.resolve()
      // The copy resolves on the Sol Ring: exiled from the (empty) library top; its owner declines to cast it.
      copied.answer(2, { value: 'decline' })
      expect(copied.zone(2, 'exileCards')).toContain('ring')
      // Then the original on the Bears: exiled, declined.
      copied.resolve()
      copied.answer(2, { value: 'decline' })
      expect(copied.zone(2, 'exileCards')).toContain('bear')
      expect(copied.find('bear')).toBeUndefined()
      expect(copied.state.stack).toHaveLength(0)
    })
  })
})

describe("b17j-divided-and-x-copies", () => {
  const NAMES = ['Ureni, the Song Unending', 'League Guildmage', 'Hill Giant', 'Grizzly Bears', 'Forest', 'Island', 'Divination', 'Lightning Bolt', 'Opt', 'Craw Wurm']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any) => Object.values(game.seats[0].manaCounters).reduce((total: number, value: any) => total + value, 0)

  describe('B17J: divided damage by a count; a copy of a spell with mana value X', () => {
    it('Ureni divides X damage (X = lands you control, three here) among opposing creatures', () => {
      const game = familyTable(cards) as any
      for (const id of ['f1', 'f2', 'f3']) game.put(1, 'Forest', id)
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(1, 'Grizzly Bears', 'mine')
      const cast = game.cast('Ureni, the Song Unending')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const trigger = game.state.stack.find((item: any) => item.sourceCardId === 'Ureni, the Song Unending-spell')
      expect(trigger).toBeTruthy()
      game.answer(1, { cardIds: ['giant', 'bear'] })
      expect(game.choice()?.decision?.prompt).toMatch(/Divide 3/)
      game.answer(1, { value: '1,2' })
      game.drain()
      expect(game.find('giant').damageMarked).toBe(1)
      expect(game.find('bear')).toBeUndefined()
      expect(game.find('mine')).toBeTruthy()

      // Four lands: X is 4, enough for a 6/4.
      const four = familyTable(cards) as any
      for (const id of ['f1', 'f2', 'f3', 'f4']) four.put(1, 'Forest', id)
      four.put(2, 'Craw Wurm', 'wurm')
      four.cast('Ureni, the Song Unending')
      four.resolve()
      four.drain()
      expect(four.zone(2, 'graveyardCards')).toContain('wurm')
    })

    it('League Guildmage draws for {3}{U}, {T} and copies a spell of yours with mana value X for {X}{R}, {T}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'League Guildmage', 'guild')
      const hand = game.seats[0].handCards.length
      game.act('guild', { index: 0 })
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.find('guild').rotation).toBe(90)

      const copy = familyTable(cards) as any
      copy.put(1, 'League Guildmage', 'guild')
      copy.cast('Lightning Bolt', { targetSeatId: 2 })
      const boltId = copy.state.stack[copy.state.stack.length - 1].id
      expect(copy.activate('guild', { index: 1, xValue: 2, targetStackObjectId: boltId }).ok).toBe(false)
      copy.mana()
      const ok = copy.activate('guild', { index: 1, xValue: 1, targetStackObjectId: boltId })
      expect(ok.ok, ok.error).toBe(true)
      expect(pool(copy)).toBe(118)
      copy.drain()
      expect(copy.seats[1].lifeTotal).toBe(14)
    })
  })
})

describe("b17k-deepwood-elder", () => {
  const NAMES = ['Deepwood Elder', 'Island', 'Mountain', 'Opt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B17K: Deepwood Elder', () => {
    it('X target lands become Forests until end of turn ({X}{G}{G}, {T}, discard paid)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Deepwood Elder', 'elder')
      game.put(2, 'Island', 'island')
      game.put(2, 'Mountain', 'mountain')
      game.put(2, 'Island', 'other')
      game.seats[0].handCards.push({ ...structuredClone(cards.get('Opt')), id: 'opt', ownerSeatId: 1 })
      // X of 2 with three targets: refused.
      expect(game.activate('elder', { xValue: 2, targetCardIds: ['island', 'mountain', 'other'], costPayments: [{ cardIds: ['opt'] }] }).ok).toBe(false)
      const result = game.activate('elder', { xValue: 2, targetCardIds: ['island', 'mountain'], costPayments: [{ cardIds: ['opt'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.white + game.seats[0].manaCounters.blue
        + game.seats[0].manaCounters.black + game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(116)
      expect(game.zone(1, 'graveyardCards')).toContain('opt')
      expect(game.find('elder').rotation).toBe(90)
      game.drain()
      expect(game.view(game.find('island')).typeLine).toMatch(/Forest/)
      expect(game.view(game.find('island')).typeLine).not.toMatch(/Island/)
      expect(game.view(game.find('mountain')).typeLine).toMatch(/Forest/)
      expect(game.view(game.find('other')).typeLine).toMatch(/Island/)
      expireEndOfTurnEffects(game.state, game.seats)
      expect(game.view(game.find('island')).typeLine).toMatch(/Island/)
    })
  })
})

describe("b17l-brush-off", () => {
  const NAMES = ['Brush Off', 'Lightning Bolt', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const top = (game: any) => game.state.stack[game.state.stack.length - 1].id
  function opponentCasts(name: string, targets: any = {}) {
    const game = familyTable(cards) as any
    game.state.activeSeatId = 2
    expect(game.cast(name, targets, {}, 2).ok).toBe(true)
    game.state.prioritySeatId = 1
    return { game, id: top(game) }
  }
  const exactly = (game: any, mana: any) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }

  describe('B17L: Brush Off', () => {
    it('costs {1}{U} for an instant or sorcery spell target and counters it', () => {
      const { game, id } = opponentCasts('Lightning Bolt', { targetSeatId: 1 })
      const spell = { ...structuredClone(cards.get('Brush Off')), id: 'brush', ownerSeatId: 1 }
      game.seats[0].handCards.push(spell)
      exactly(game, { blue: 1 })
      expect(game.castRaw(1, 'Brush Off', 'brush-a', { targetStackObjectId: id, stackObjectId: id }).ok).toBe(false)
      exactly(game, { blue: 1, colorless: 1 })
      const cast = game.castRaw(1, 'Brush Off', 'brush-b', { targetStackObjectId: id, stackObjectId: id })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('costs the full {2}{U}{U} for a creature spell', () => {
      const { game, id } = opponentCasts('Grizzly Bears')
      exactly(game, { blue: 2, colorless: 1 })
      expect(game.castRaw(1, 'Brush Off', 'brush-a', { targetStackObjectId: id, stackObjectId: id }).ok).toBe(false)
      exactly(game, { blue: 2, colorless: 2 })
      expect(game.castRaw(1, 'Brush Off', 'brush-b', { targetStackObjectId: id, stackObjectId: id }).ok).toBe(true)
      game.drain()
      expect(game.seats[1].battlefieldCards.some((card: any) => card.name === 'Grizzly Bears')).toBe(false)
    })
  })
})

describe("b17m-flash-if-targets", () => {
  const NAMES = ['Flash Photography', 'Timely Ward', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // Seat 2's turn, seat 1 has priority: only flash speed.
  const theirTurn = (game: any) => { game.state.activeSeatId = 2; game.state.prioritySeatId = 1 }

  describe('B17M: flash if it targets', () => {
    it('Flash Photography: at instant speed only when it targets your permanent; copies target permanent; flashback {4}{U}{U}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      theirTurn(game)
      expect(game.cast('Flash Photography', { targetCardId: 'giant' }).ok).toBe(false)
      const flashed = familyTable(cards) as any
      flashed.put(1, 'Grizzly Bears', 'bear')
      theirTurn(flashed)
      const cast = flashed.cast('Flash Photography', { targetCardId: 'bear' })
      expect(cast.ok, cast.error).toBe(true)
      expect(flashed.seats[0].manaCounters.blue).toBe(18)
      flashed.drain()
      expect(flashed.tokens(1, 'Grizzly Bears')).toHaveLength(1)

      // Your own turn: any permanent (an opponent's too); then flashback from the graveyard.
      const own = familyTable(cards) as any
      own.put(2, 'Hill Giant', 'giant')
      own.run('Flash Photography', { targetCardId: 'giant' })
      expect(own.tokens(1, 'Hill Giant')).toHaveLength(1)
      const card = own.seats[0].graveyardCards.find((item: any) => item.name === 'Flash Photography')
      expect(card).toBeTruthy()
      own.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 3 }
      expect((castSpell(own.seats, own.state, 1, card.id, getCardSpellDefinition(card), { targetCardId: 'giant' }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any).ok).toBe(false)
      own.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 4 }
      const back = castSpell(own.seats, own.state, 1, card.id, getCardSpellDefinition(card), { targetCardId: 'giant' }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
      expect(back.ok, back.error).toBe(true)
      own.drain()
      expect(own.tokens(1, 'Hill Giant')).toHaveLength(2)
      expect(own.zone(1, 'exileCards')).toContain(card.id)
    })

    it('Timely Ward: flash only on a commander; enchanted creature has indestructible', () => {
      const game = familyTable(cards) as any
      const commander = game.put(1, 'Hill Giant', 'commander')
      game.seats[0].commanderIds = ['commander']
      game.put(1, 'Grizzly Bears', 'bear')
      theirTurn(game)
      expect(game.cast('Timely Ward', { targetCardId: 'bear' }).ok).toBe(false)
      const cast = game.cast('Timely Ward', { targetCardId: 'commander' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.view(commander).keywords).toContain('Indestructible')
      // Lightning Bolt plus 3 damage: lethal damage, but it isn't destroyed.
      commander.damageMarked = 3
      game.state.activeSeatId = 1
      game.run('Lightning Bolt', { targetCardId: 'commander' })
      expect(game.find('commander')).toBeTruthy()
    })
  })
})

describe("b17n-spectral-adversary", () => {
  const NAMES = ['Spectral Adversary', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B17N: Spectral Adversary', () => {
    it('pays {1}{U} twice: two +1/+1 counters and up to two other targets phase out', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Forest', 'forest')
      const cast = game.cast('Spectral Adversary')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.resolve()
      game.answer(1, { value: '2', number: 2 })
      expect(game.choice()?.decision?.mana).toEqual({ generic: 2, blue: 2 })
      game.answer(1, { value: 'pay' })
      expect(game.choice()?.decision?.max).toBe(2)
      expect(game.offered()).not.toContain('forest')
      expect(game.offered()).not.toContain('Spectral Adversary-spell')
      game.answer(1, { cardIds: ['bear', 'ring'] })
      game.drain()
      const adversary = game.find('Spectral Adversary-spell')
      expect(adversary.plusOneCounters).toBe(2)
      const phased = (id: string) => (game.seats[1].phasedOutPermanentGroups ?? []).some((group: any) => group.id === id)
      expect(phased('bear')).toBe(true)
      expect(phased('ring')).toBe(true)
      expect(phased('giant')).toBe(false)
    })

    it('paying zero times: nothing', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear')
      game.cast('Spectral Adversary')
      game.resolve()
      game.resolve()
      game.answer(1, { value: '0', number: 0 })
      game.drain(['decline'])
      expect(game.find('Spectral Adversary-spell').plusOneCounters ?? 0).toBe(0)
      expect(game.state.stack).toHaveLength(0)
    })
  })
})

describe("b17o-tidebinder-and-bioshift", () => {
  const NAMES = ["Tishana's Tidebinder", 'Bioshift', 'Prodigal Sorcerer', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B17O: Tishana\'s Tidebinder and Bioshift', () => {
    it("Tishana's Tidebinder counters an ability; its creature source loses all abilities while the Tidebinder remains", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Prodigal Sorcerer', 'sorcerer')
      game.mana()
      game.state.prioritySeatId = 2
      expect(game.activate('sorcerer', { seatId: 2, targetSeatId: 1 }).ok).toBe(true)
      const abilityId = game.state.stack[game.state.stack.length - 1].id
      game.state.prioritySeatId = 1
      const cast = game.cast("Tishana's Tidebinder")
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(19)
      game.resolve()
      game.drain([abilityId])
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.state.stack).toHaveLength(0)
      const sorcerer = game.find('sorcerer')
      sorcerer.rotation = 0
      game.state.prioritySeatId = 2
      expect(game.activate('sorcerer', { seatId: 2, targetSeatId: 1 }).ok).toBe(false)
      // The Tidebinder leaves: the abilities come back.
      game.kill("Tishana's Tidebinder-spell")
      game.drain()
      game.state.prioritySeatId = 2
      expect(game.activate('sorcerer', { seatId: 2, targetSeatId: 1 }).ok).toBe(true)
    })

    it('Bioshift moves any number of +1/+1 counters between two creatures with the same controller', () => {
      const game = familyTable(cards) as any
      const giant = game.put(1, 'Hill Giant', 'giant')
      giant.plusOneCounters = 3
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Grizzly Bears', 'their-bear')
      expect(game.cast('Bioshift', { targetGroups: [{ cardId: 'giant' }, { cardId: 'their-bear' }] }, { hybridManaPayments: ['green'] }).ok).toBe(false)
      const cast = game.cast('Bioshift', { targetGroups: [{ cardId: 'giant' }, { cardId: 'bear' }] }, { hybridManaPayments: ['blue'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[0].manaCounters.blue).toBe(19)
      // Two of the three counters move.
      game.drain(['giant\u0000+1/+1', 'giant\u0000+1/+1', 'done'])
      expect(game.find('giant').plusOneCounters).toBe(1)
      expect(game.find('bear').plusOneCounters).toBe(2)
    })
  })
})

describe("b17p-return-the-favor", () => {
  const NAMES = ['Return the Favor', 'Lightning Bolt', 'Prodigal Sorcerer', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any) => Object.values(game.seats[0].manaCounters).reduce((total: number, value: any) => total + value, 0)
  const top = (game: any) => game.state.stack[game.state.stack.length - 1].id

  describe('B17P: Return the Favor', () => {
    it('mode 1 ({R}{R} + {1}): copies an opponent\'s instant (new target: the opponent)', () => {
      const game = familyTable(cards) as any
      game.state.activeSeatId = 2
      game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      const boltId = top(game)
      game.state.prioritySeatId = 1
      const cast = game.cast('Return the Favor', {}, { modeIndexes: [0], modeTargets: [{ targetStackObjectId: boltId, stackObjectId: boltId }] })
      expect(cast.ok, cast.error).toBe(true)
      expect(pool(game)).toBe(117)
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(17)
    })

    it('mode 2 ({R}{R} + {1}): changes the single target of an opponent ability', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Prodigal Sorcerer', 'sorcerer')
      game.put(1, 'Grizzly Bears', 'bear')
      game.mana()
      game.state.prioritySeatId = 2
      expect(game.activate('sorcerer', { seatId: 2, targetCardId: 'bear' }).ok).toBe(true)
      const pingId = top(game)
      game.state.prioritySeatId = 1
      const cast = game.cast('Return the Favor', {}, { modeIndexes: [1], modeTargets: [undefined, { targetStackObjectId: pingId, stackObjectId: pingId }] })
      expect(cast.ok, cast.error).toBe(true)
      expect(pool(game)).toBe(117)
      game.resolve()
      expect(game.offered()).toContain('seat:2')
      game.drain(['seat:2'])
      expect(game.find('bear').damageMarked ?? 0).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(19)
    })

    it('both modes cost {R}{R}{1}{1}; mode 1 refuses a creature spell', () => {
      const game = familyTable(cards) as any
      game.state.activeSeatId = 2
      game.cast('Grizzly Bears', {}, {}, 2)
      const bearsId = top(game)
      game.state.prioritySeatId = 1
      expect(game.cast('Return the Favor', {}, { modeIndexes: [0], modeTargets: [{ targetStackObjectId: bearsId, stackObjectId: bearsId }] }).ok).toBe(false)

      const both = familyTable(cards) as any
      both.state.activeSeatId = 2
      both.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      const boltId = top(both)
      both.state.prioritySeatId = 1
      const cast = both.cast('Return the Favor', {}, { modeIndexes: [0, 1], modeTargets: [{ targetStackObjectId: boltId, stackObjectId: boltId }, { targetStackObjectId: boltId, stackObjectId: boltId }] })
      expect(cast.ok, cast.error).toBe(true)
      expect(pool(both)).toBe(116)
      // The original Bolt is redirected to seat 2 (its only other legal target); the copy's new target is seat 2 too.
      both.resolve()
      expect(both.state.stack.find((item: any) => item.id === boltId).targets[0].seatId).toBe(2)
      both.drain(['2'])
      expect(both.seats[1].lifeTotal).toBe(14)
      expect(both.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("b17q-sevinnes-reclamation", () => {
  const NAMES = ["Sevinne's Reclamation", 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const toGraveyard = (game: any, name: string, id: string) => {
    game.seats[0].graveyardCards.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
  }

  describe("B17Q: Sevinne's Reclamation", () => {
    it('from hand: returns a permanent card with mana value 3 or less, no copy; mana value 4 is refused', () => {
      const game = familyTable(cards) as any
      toGraveyard(game, 'Grizzly Bears', 'bear')
      toGraveyard(game, 'Hill Giant', 'giant')
      expect(game.cast("Sevinne's Reclamation", { targetCardId: 'giant' }).ok).toBe(false)
      game.run("Sevinne's Reclamation", { targetCardId: 'bear' })
      expect(game.find('bear')).toBeTruthy()
      expect(game.state.stack).toHaveLength(0)
    })

    it('flashback {4}{W}: may copy itself, the copy returns another card', () => {
      const game = familyTable(cards) as any
      toGraveyard(game, 'Grizzly Bears', 'bear')
      toGraveyard(game, 'Sol Ring', 'ring')
      toGraveyard(game, "Sevinne's Reclamation", 'reclaim')
      const card = game.seats[0].graveyardCards.find((item: any) => item.id === 'reclaim')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      expect((castSpell(game.seats, game.state, 1, 'reclaim', getCardSpellDefinition(card), { targetCardId: 'bear' }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any).ok).toBe(false)
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
      const cast = castSpell(game.seats, game.state, 1, 'reclaim', getCardSpellDefinition(card), { targetCardId: 'bear' }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['yes'])
      expect(game.find('bear')).toBeTruthy()
      expect(game.find('ring')).toBeTruthy()
      expect(game.zone(1, 'exileCards')).toContain('reclaim')
    })
  })
})

describe("b17r-replicate-spells", () => {
  const NAMES = ['Mists of Lórien', 'Stream of Thought', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Wind Drake', 'Island', 'Opt']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // loadCommanderCardMap leaves out keyword costs: the printed replicate costs.
    cards.get('Mists of Lórien').keywordCosts = { Replicate: { generic: 0, blue: 1 } }
    cards.get('Stream of Thought').keywordCosts = { Replicate: { generic: 2, blue: 2 } }
  })
  const pool = (game: any) => Object.values(game.seats[0].manaCounters).reduce((total: number, value: any) => total + value, 0)

  describe('B17R: replicate spells', () => {
    it('Mists of Lórien returns the target and each other nonland permanent with its mana value; replicated once, a second target', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear') // 2
      game.put(1, 'Grizzly Bears', 'my-bear') // 2
      game.put(2, 'Sol Ring', 'ring') // 1
      game.put(2, 'Wind Drake', 'drake') // 3
      game.put(2, 'Island', 'island') // 0
      game.put(2, 'Hill Giant', 'giant') // 4
      const cast = game.cast('Mists of Lórien', { targetCardId: 'bear' }, { replicateCount: 1 })
      expect(cast.ok, cast.error).toBe(true)
      // {2}{U} + replicate {U}.
      expect(pool(game)).toBe(116)
      game.drain(['drake'])
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['bear', 'drake']))
      expect(game.zone(1, 'handCards')).toContain('my-bear')
      expect(game.find('ring')).toBeTruthy()
      expect(game.find('island')).toBeTruthy()
      expect(game.find('giant')).toBeTruthy()
      // A land can't be the target.
      expect(game.cast('Mists of Lórien', { targetCardId: 'island' }).ok).toBe(false)
    })

    it('Stream of Thought: target player mills four, you shuffle up to four graveyard cards back; replicated twice for three mills', () => {
      const game = familyTable(cards) as any
      game.seats[1].mainDeck = Array.from({ length: 12 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 2 }))
      for (const id of ['g1', 'g2', 'g3', 'g4', 'g5']) game.seats[0].graveyardCards.push({ ...structuredClone(cards.get('Opt')), id, ownerSeatId: 1 })
      const cast = game.cast('Stream of Thought', { targetSeatId: 2 }, { replicateCount: 2 })
      expect(cast.ok, cast.error).toBe(true)
      // {U} + two replicate {2}{U}{U}.
      expect(pool(game)).toBe(111)
      const library = game.seats[0].mainDeck.length
      // Each copy: keep its target, then the choice of graveyard cards (four from the first copy, none after).
      game.drain(['keep', ['g1', 'g2', 'g3', 'g4'], 'keep', [], []])
      expect(game.seats[1].mainDeck).toHaveLength(0)
      expect(game.seats[1].graveyardCards).toHaveLength(12)
      expect(game.seats[0].mainDeck.length).toBe(library + 4)
      expect(game.zone(1, 'graveyardCards')).toEqual(['g5', 'Stream of Thought-spell'])
    })
  })
})

describe("b17s-myojin-of-towering-might", () => {
  const NAMES = ['Myojin of Towering Might', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // The activation with a division of the amount among the targets (activateLandAbility's `targetDivisions`).
  const divide = (game: any, targetCardIds: string[], targetDivisions: number[]) => activateLandAbility(game.seats, game.state, 1, 'myojin', 0,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    targetCardIds, undefined, undefined, undefined, undefined, undefined, undefined, undefined, targetDivisions) as any

  describe('B17S: Myojin of Towering Might', () => {
    it('enters with an indestructible counter from hand; removing it divides eight +1/+1 counters among your creatures, which gain trample', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Hill Giant', 'theirs')
      game.mana()
      const cast = game.castRaw(1, 'Myojin of Towering Might', 'myojin', {})
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.green).toBe(17)
      game.drain()
      expect(getCounterAmount(game.find('myojin'), 'indestructible')).toBe(1)
      // Their creature can't be a target.
      expect(divide(game, ['bear', 'theirs'], [4, 4]).ok).toBe(false)
      expect(divide(game, ['bear', 'giant'], [4, 3]).ok).toBe(false)
      const result = divide(game, ['bear', 'giant'], [5, 3])
      expect(result.ok, result.error).toBe(true)
      expect(getCounterAmount(game.find('myojin'), 'indestructible')).toBe(0)
      game.drain()
      expect(game.find('bear').plusOneCounters).toBe(5)
      expect(game.find('giant').plusOneCounters).toBe(3)
      expect(game.view(game.find('bear')).keywords).toContain('Trample')
      expect(game.view(game.find('giant')).keywords).toContain('Trample')
      expect(game.view(game.find('myojin')).keywords).not.toContain('Trample')
    })

    it('has no counter, and so no ability, when it was not cast from your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Myojin of Towering Might', 'myojin')
      game.put(1, 'Grizzly Bears', 'bear')
      expect(divide(game, ['bear'], [8]).ok).toBe(false)
    })
  })
})

describe("b17t-bazaar-of-wonders", () => {
  const NAMES = ['Bazaar of Wonders', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island', 'Opt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B17T: Bazaar of Wonders', () => {
    it('exiles all graveyards as it enters ({3}{U}{U} paid)', () => {
      const game = familyTable(cards) as any
      game.seats[0].graveyardCards.push({ ...structuredClone(cards.get('Opt')), id: 'g1', ownerSeatId: 1 })
      game.seats[1].graveyardCards.push({ ...structuredClone(cards.get('Opt')), id: 'g2', ownerSeatId: 2 })
      const cast = game.cast('Bazaar of Wonders')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(18)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('g1')
      expect(game.zone(2, 'exileCards')).toContain('g2')
    })

    it('counters a spell whose name is in a graveyard or on a nontoken permanent; other spells resolve', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bazaar of Wonders', 'bazaar')
      game.put(2, 'Grizzly Bears', 'their-bear')
      game.seats[1].graveyardCards.push({ ...structuredClone(cards.get('Lightning Bolt')), id: 'old-bolt', ownerSeatId: 2 })
      // Grizzly Bears on the battlefield: a Grizzly Bears spell is countered.
      game.run('Grizzly Bears')
      expect(game.zone(1, 'graveyardCards')).toContain('Grizzly Bears-spell')
      // A Lightning Bolt in a graveyard: countered.
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(20)
      // Hill Giant: nothing shares its name: it resolves.
      game.run('Hill Giant')
      expect(game.find('Hill Giant-spell')).toBeTruthy()
    })

    it('a token with the same name does not count', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bazaar of Wonders', 'bazaar')
      const token = game.put(2, 'Grizzly Bears', 'token-bear')
      token.isToken = true
      game.run('Grizzly Bears')
      expect(game.find('Grizzly Bears-spell')).toBeTruthy()
    })
  })
})

describe("b17u-advocates", () => {
  const NAMES = ['Spurnmage Advocate', 'Nullmage Advocate', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Opt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const toGraveyard = (game: any, seatId: number, name: string, id: string) => {
    game.seats[seatId - 1].graveyardCards.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatId })
  }

  // activateLandAbility's last argument: the chosen target groups.
  const withGroups = (game: any, cardId: string, targetGroups: any[]) => {
    game.mana()
    return activateLandAbility(game.seats, game.state, 1, cardId, 0, ...Array.from({ length: 25 }, () => undefined), targetGroups) as any
  }

  describe('B17U: Spurnmage and Nullmage Advocate', () => {
    it('Nullmage Advocate returns two cards from an opponent\'s graveyard to their hand and destroys an artifact', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nullmage Advocate', 'nullmage')
      game.put(2, 'Sol Ring', 'ring')
      toGraveyard(game, 2, 'Opt', 'o1')
      toGraveyard(game, 2, 'Island', 'o2')
      toGraveyard(game, 1, 'Opt', 'mine')
      // Your own graveyard, or only one card: refused.
      expect(withGroups(game, 'nullmage', [{ cardIds: ['o1', 'mine'] }, { cardId: 'ring' }]).ok).toBe(false)
      const result = withGroups(game, 'nullmage', [{ cardIds: ['o1', 'o2'] }, { cardId: 'ring' }])
      expect(result.ok, result.error).toBe(true)
      expect(game.find('nullmage').rotation).toBe(90)
      game.drain()
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['o1', 'o2']))
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
    })

    it('Spurnmage Advocate destroys target attacking creature; a creature that isn\'t attacking is refused', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Spurnmage Advocate', 'spurn')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bear')
      toGraveyard(game, 2, 'Opt', 'o1')
      toGraveyard(game, 2, 'Island', 'o2')
      game.state.activeSeatId = 2
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'giant', defenderSeatId: 1 }]
      game.state.prioritySeatId = 1
      expect(withGroups(game, 'spurn', [{ cardIds: ['o1', 'o2'] }, { cardId: 'bear' }]).ok).toBe(false)
      const result = withGroups(game, 'spurn', [{ cardIds: ['o1', 'o2'] }, { cardId: 'giant' }])
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['o1', 'o2']))
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.find('bear')).toBeTruthy()
    })
  })
})

describe("b17v-kalamax-the-stormsire", () => {
  const NAMES = ['Kalamax, the Stormsire', 'Lightning Bolt', 'Shock', 'Divination', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B17V: Kalamax, the Stormsire', () => {
    it('tapped: copies the first instant each turn and gets a +1/+1 counter for the copy; the second instant is not copied', () => {
      const game = familyTable(cards) as any
      const kalamax = game.put(1, 'Kalamax, the Stormsire', 'kalamax')
      kalamax.rotation = 90
      game.run('Lightning Bolt', { targetSeatId: 2 }, {}, ['keep'])
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.find('kalamax').plusOneCounters).toBe(1)
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(12)
      expect(game.find('kalamax').plusOneCounters).toBe(1)
    })

    it('untapped: no copy; a sorcery first does not stop the first instant from being copied', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kalamax, the Stormsire', 'kalamax')
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.find('kalamax').plusOneCounters ?? 0).toBe(0)

      const sorcery = familyTable(cards) as any
      const tapped = sorcery.put(1, 'Kalamax, the Stormsire', 'kalamax')
      tapped.rotation = 90
      sorcery.run('Divination')
      sorcery.run('Shock', { targetSeatId: 2 }, {}, ['keep'])
      expect(sorcery.seats[1].lifeTotal).toBe(16)
    })
  })
})

describe("b17x-spelltwine", () => {
  const NAMES = ['Spelltwine', 'Lightning Bolt', 'Divination', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const toGraveyard = (game: any, seatId: number, name: string, id: string) => {
    game.seats[seatId - 1].graveyardCards.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatId })
  }
  // Cast the offered copy (its option's spell card) without paying.
  const castOffered = (game: any, targets: any = {}) => {
    const option = game.choice().decision.options[0]
    const result = castSpell(game.seats, game.state, 1, option.id, option.spellCard.rulesSpell, targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
    expect(result.ok, result.error).toBe(true)
  }

  describe('B17X: Spelltwine', () => {
    it('exiles an instant from your graveyard and a sorcery from an opponent\'s, casts both copies free, then exiles itself', () => {
      const game = familyTable(cards) as any
      toGraveyard(game, 1, 'Lightning Bolt', 'bolt')
      toGraveyard(game, 2, 'Divination', 'div')
      const cast = game.cast('Spelltwine', { targetCardId: 'bolt', secondTargetCardId: 'div' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(19)
      game.resolve()
      expect(game.choice()?.decision?.type).toBe('chooseOption')
      game.answer(1, { value: 'mineFirst' })
      expect(game.choice()?.decision?.type).toBe('castOffer')
      const before = { ...game.seats[0].manaCounters }
      castOffered(game, { targetSeatId: 2 })
      expect(game.choice()?.decision?.type).toBe('castOffer')
      castOffered(game)
      expect(game.seats[0].manaCounters).toEqual(before)
      const hand = game.seats[0].handCards.length
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['bolt', 'Spelltwine-spell']))
      expect(game.zone(2, 'exileCards')).toContain('div')
    })

    it("a creature card or a card from your own graveyard as the second target is refused", () => {
      const game = familyTable(cards) as any
      toGraveyard(game, 1, 'Lightning Bolt', 'bolt')
      toGraveyard(game, 1, 'Divination', 'my-div')
      toGraveyard(game, 2, 'Grizzly Bears', 'bear')
      expect(game.cast('Spelltwine', { targetCardId: 'bolt', secondTargetCardId: 'my-div' }).ok).toBe(false)
      expect(game.cast('Spelltwine', { targetCardId: 'bolt', secondTargetCardId: 'bear' }).ok).toBe(false)
    })
  })
})

describe("b18-permanent-casts", () => {
  // B18: every B18 permanent card cast for its mana cost (the cost is paid; it enters).
  const NAMES = ['Moira and Teshar', 'Head of the Hunt', 'Nemata, Primeval Warden', 'Gisa, Glorious Resurrector', 'Llanowar Greenwidow', 'Yavimaya Dryad', 'Breathless Knight', 'Kalitas, Traitor of Ghet', 'Ravenous Slime', 'Void Maw', 'Sovereigns of Lost Alara', 'Arachnus Spinner', 'Boreas Charger']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  const CASES: [string, number, Record<string, number>][] = [["Moira and Teshar", 5, {"white": 1, "black": 1}], ["Head of the Hunt", 4, {"black": 2}], ["Nemata, Primeval Warden", 4, {"black": 1, "green": 1}], ["Gisa, Glorious Resurrector", 4, {"black": 2}], ["Llanowar Greenwidow", 3, {"green": 1}], ["Yavimaya Dryad", 3, {"green": 2}], ["Breathless Knight", 3, {"white": 1, "black": 1}], ["Kalitas, Traitor of Ghet", 4, {"black": 2}], ["Ravenous Slime", 3, {"green": 1}], ["Void Maw", 6, {"black": 2}], ["Sovereigns of Lost Alara", 6, {"white": 1, "blue": 1}], ["Arachnus Spinner", 6, {"green": 1}], ["Boreas Charger", 3, {"white": 1}]]

  describe('B18 permanents cast for their mana cost', () => {
    for (const [name, total, colored] of CASES) {
      it(`${name} costs ${total} mana`, () => {
        const game = table(cards)
        library(game, 1, [['Island', 'i1'], ['Island', 'i2']])
        const before = { ...game.seats[0].manaCounters }
        const cast = game.cast(1, name, 'it')
        expect(cast.ok, cast.error).toBe(true)
        expect(spent(before, game.seats[0].manaCounters)).toBe(total)
        for (const [color, amount] of Object.entries(colored)) expect(before[color] - game.seats[0].manaCounters[color], color).toBeGreaterThanOrEqual(amount)
        game.resolve()
        expect(game.onBattlefield(1, 'it')).toBeTruthy()
        const poor = table(cards)
        poor.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: total - 1 }
        expect(poor.cast(1, name, 'it').ok).toBe(false)
      })
    }
  })
})

describe("b18b-library-searches", () => {
  // B18B: library search variants written with the existing search pieces, played through the rules engine.
  const NAMES = ['From the Ashes', "Firemind's Foresight", 'Journey for the Elixir', "Nissa's Encouragement", 'Scouting Trek', 'Quiet Speculation', 'Gifts Ungiven',
    'Forest', 'Plains', 'Island', 'Mountain', 'Swamp', 'Evolving Wilds', 'Command Tower', 'Jiang Yanggu', 'Brambleweft Behemoth', 'Nissa, Genesis Mage',
    'Lightning Bolt', 'Shock', 'Counterspell', 'Cancel', 'Think Twice', 'Deep Analysis', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Divination']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  describe('B18B library search variants', () => {
    it('From the Ashes destroys nonbasic lands; each controller may search for a basic land for each one destroyed', () => {
      const game = table(cards)
      game.put(1, 'Evolving Wilds', 'w1'); game.put(1, 'Forest', 'basic1')
      game.put(2, 'Evolving Wilds', 'w2'); game.put(2, 'Command Tower', 't2')
      library(game, 1, [['Plains', 'p1'], ['Grizzly Bears', 'b1']])
      library(game, 2, [['Island', 'i1'], ['Swamp', 's1'], ['Grizzly Bears', 'b2']])
      const before = { ...game.seats[0].manaCounters }
      const cast = game.cast(1, 'From the Ashes', 'ashes')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(4)
      expect(before.red - game.seats[0].manaCounters.red).toBe(1)
      // Seat 1 finds a Plains; seat 2 (two lands destroyed) finds an Island and declines the second search.
      drain(game, ['p1', 'i1', 'none'])
      expect(ids(game.seats[0].battlefieldCards).sort()).toEqual(['basic1', 'p1'])
      expect(ids(game.seats[1].battlefieldCards)).toEqual(['i1'])
      expect(game.onBattlefield(1, 'p1').rotation).toBe(0)
      expect(ids(game.seats[0].graveyardCards)).toContain('w1')
      expect(ids(game.seats[1].graveyardCards).sort()).toEqual(['t2', 'w2'])
      expect(ids(game.seats[1].mainDeck).sort()).toEqual(['b2', 's1'])
    })

    it('From the Ashes: no nonbasic land, no search', () => {
      const game = table(cards)
      game.put(1, 'Forest', 'basic1')
      library(game, 1, [['Plains', 'p1']])
      expect(game.cast(1, 'From the Ashes', 'ashes').ok).toBe(true)
      drain(game)
      expect(ids(game.seats[0].battlefieldCards)).toEqual(['basic1'])
      expect(ids(game.seats[0].mainDeck)).toEqual(['p1'])
    })

    it("Firemind's Foresight finds instants with mana values 3, 2 and 1 in turn; a missing value finds nothing", () => {
      const game = table(cards)
      library(game, 1, [['Cancel', 'mv3'], ['Counterspell', 'mv2'], ['Lightning Bolt', 'mv1'], ['Shock', 'mv1b'], ['Divination', 'sorc3'], ['Island', 'isl']])
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, "Firemind's Foresight", 'ff').ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(7)
      const search = () => game.seats[0].pendingLandcycling
      game.resolve()
      expect(search().candidateCardIds).toEqual(['mv3'])
      drain(game, ['mv3', 'mv2', 'mv1'])
      expect(ids(game.seats[0].handCards).sort()).toEqual(['mv1', 'mv2', 'mv3'])
      expect(ids(game.seats[0].mainDeck).sort()).toEqual(['isl', 'mv1b', 'sorc3'])
      const other = table(cards)
      library(other, 1, [['Counterspell', 'mv2'], ['Divination', 'sorc3']])
      expect(other.cast(1, "Firemind's Foresight", 'ff').ok).toBe(true)
      // Nothing with mana value 3 or 1: the searches find nothing.
      drain(other, ['none', 'mv2', 'none'])
      expect(ids(other.seats[0].handCards)).toEqual(['mv2'])
    })

    it('Journey for the Elixir finds a basic land and Jiang Yanggu in the library or the graveyard', () => {
      const game = table(cards)
      library(game, 1, [['Forest', 'f1'], ['Grizzly Bears', 'b1'], ['Jiang Yanggu', 'jiang']])
      game.put(1, 'Plains', 'gy-plains', 'graveyardCards')
      expect(game.cast(1, 'Journey for the Elixir', 'journey').ok).toBe(true)
      // The basic land from the graveyard, Jiang from the library.
      // No Jiang in the graveyard: only the library is searched for it.
      drain(game, [{ values: ['gy-plains'] }, 'jiang'])
      expect(ids(game.seats[0].handCards).sort()).toEqual(['gy-plains', 'jiang'])
      expect(ids(game.seats[0].mainDeck).sort()).toEqual(['b1', 'f1'])
    })

    it('Journey for the Elixir: a nonbasic land is not found', () => {
      const game = table(cards)
      library(game, 1, [['Evolving Wilds', 'ew'], ['Jiang Yanggu', 'jiang']])
      expect(game.cast(1, 'Journey for the Elixir', 'journey').ok).toBe(true)
      expect(game.seats[0].mainDeck.length).toBe(2)
      drain(game, ['none', 'jiang'])
      expect(ids(game.seats[0].handCards)).toEqual(['jiang'])
      expect(ids(game.seats[0].mainDeck)).toEqual(['ew'])
    })

    it("Nissa's Encouragement finds the three named cards from the library and the graveyard", () => {
      const game = table(cards)
      library(game, 1, [['Forest', 'f1'], ['Brambleweft Behemoth', 'beh'], ['Plains', 'p1']])
      game.put(1, 'Nissa, Genesis Mage', 'gy-nissa', 'graveyardCards')
      game.put(1, 'Island', 'gy-island', 'graveyardCards')
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, "Nissa's Encouragement", 'enc').ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(5)
      drain(game, ['f1', 'beh', { values: ['gy-nissa'] }])
      expect(ids(game.seats[0].handCards).sort()).toEqual(['beh', 'f1', 'gy-nissa'])
      expect(ids(game.seats[0].graveyardCards).sort()).toEqual(['enc', 'gy-island'])
      expect(ids(game.seats[0].mainDeck)).toEqual(['p1'])
    })

    it('Scouting Trek puts any number of basic lands on top after the shuffle', () => {
      const game = table(cards)
      library(game, 1, [['Forest', 'f1'], ['Grizzly Bears', 'b1'], ['Plains', 'p1'], ['Evolving Wilds', 'ew'], ['Hill Giant', 'g1'], ['Island', 'i1']])
      expect(game.cast(1, 'Scouting Trek', 'trek').ok).toBe(true)
      drain(game, ['f1', 'p1', 'none'])
      const deck = ids(game.seats[0].mainDeck)
      expect(deck.length).toBe(6)
      expect(deck.slice(-2).sort()).toEqual(['f1', 'p1'])
    })

    it('Quiet Speculation puts up to three cards with flashback from target player\'s library into their graveyard', () => {
      const game = table(cards)
      library(game, 2, [['Think Twice', 't1'], ['Deep Analysis', 'd1'], ['Think Twice', 't2'], ['Think Twice', 't3'], ['Lightning Bolt', 'bolt']])
      expect(game.cast(1, 'Quiet Speculation', 'qs', { targetSeatId: 2 }).ok).toBe(true)
      const choice: any[] = []
      game.resolve()
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)
      expect(options.sort()).toEqual(['d1', 't1', 't2', 't3'])
      expect(game.state.pendingKeywordChoice.decision.max).toBe(3)
      choice.push({ values: ['t1', 'd1', 't3'] })
      drain(game, choice)
      expect(ids(game.seats[1].graveyardCards).sort()).toEqual(['d1', 't1', 't3'])
      expect(ids(game.seats[1].mainDeck).sort()).toEqual(['bolt', 't2'])
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['qs'])
    })

    it('Gifts Ungiven: up to four cards with different names; the opponent puts two into your graveyard, the rest go to your hand', () => {
      const game = table(cards)
      library(game, 1, [['Lightning Bolt', 'bolt'], ['Lightning Bolt', 'bolt2'], ['Counterspell', 'cs'], ['Grizzly Bears', 'bears'], ['Sol Ring', 'ring'], ['Island', 'isl']])
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, 'Gifts Ungiven', 'gifts', { targetSeatId: 2 }).ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(4)
      game.resolve()
      for (const id of ['bolt', 'cs', 'bears', 'ring']) {
        if (!game.seats[0].pendingLandcycling) game.resolve()
        expect(resolveLandcycling(game.seats[0], id, undefined, false, game.state, game.seats).ok).toBe(true)
      }
      if (!game.state.pendingKeywordChoice) game.resolve()
      // The target opponent chooses among the four revealed cards.
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(2)
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id).sort()).toEqual(['bears', 'bolt', 'cs', 'ring'])
      drain(game, [{ values: ['bolt', 'ring'] }])
      expect(ids(game.seats[0].graveyardCards).sort()).toEqual(['bolt', 'gifts', 'ring'])
      expect(ids(game.seats[0].handCards).sort()).toEqual(['bears', 'cs'])
      expect(ids(game.seats[0].mainDeck).sort()).toEqual(['bolt2', 'isl'])
    })

    it('Gifts Ungiven: a second card with a name already found is not offered; it can\'t target you', () => {
      const game = table(cards)
      library(game, 1, [['Lightning Bolt', 'bolt'], ['Lightning Bolt', 'bolt2'], ['Island', 'isl']])
      expect(game.cast(1, 'Gifts Ungiven', 'bad', { targetSeatId: 1 }).ok).toBe(false)
      game.seats[0].handCards = []
      expect(game.cast(1, 'Gifts Ungiven', 'gifts', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      resolveLandcycling(game.seats[0], 'bolt', undefined, false, game.state, game.seats)
      expect(game.seats[0].pendingLandcycling.candidateCardIds).not.toContain('bolt2')
      drain(game, ['none'])
      // One card found: the opponent's choice takes it.
      expect(ids(game.seats[0].graveyardCards).sort()).toEqual(['bolt', 'gifts'])
      expect(game.seats[0].handCards.length).toBe(0)
    })
  })
})

describe("b18c-same-name-searches", () => {
  // B18C: same-name searches, played through the rules engine.
  const NAMES = ['Doubling Chant', 'Clarion Ultimatum', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Forest', 'Island', 'Plains', 'Llanowar Elves']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  describe('B18C same-name searches', () => {
    it('Doubling Chant searches once for each creature you control, for a creature card with its name', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Sol Ring', 'ring'); game.put(2, 'Llanowar Elves', 'their-elves')
      library(game, 1, [['Grizzly Bears', 'lib-bears'], ['Hill Giant', 'lib-giant'], ['Sol Ring', 'lib-ring'], ['Llanowar Elves', 'lib-elves'], ['Grizzly Bears', 'lib-bears2']])
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, 'Doubling Chant', 'chant').ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(6)
      game.resolve()
      // Two searches (two creatures): Bears offers both Bears, nothing else; the second search is declined.
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id).sort()).toEqual(['lib-bears', 'lib-bears2'])
      drain(game, [{ values: ['lib-bears'] }, { values: [] }])
      expect(ids(game.seats[0].battlefieldCards).sort()).toEqual(['bears', 'giant', 'lib-bears', 'ring'])
      expect(game.onBattlefield(1, 'lib-bears').rotation).toBe(0)
      expect(ids(game.seats[0].mainDeck).sort()).toEqual(['lib-bears2', 'lib-elves', 'lib-giant', 'lib-ring'])
    })

    it('Clarion Ultimatum: five chosen permanents, a tapped card with the same name for each one you search for', () => {
      const game = table(cards)
      for (const [name, id] of [['Grizzly Bears', 'b'], ['Hill Giant', 'g'], ['Sol Ring', 'r'], ['Forest', 'f'], ['Island', 'i'], ['Plains', 'p']] as [string, string][]) game.put(1, name, id)
      library(game, 1, [['Sol Ring', 'lib-ring'], ['Forest', 'lib-forest'], ['Plains', 'lib-plains'], ['Hill Giant', 'lib-giant']])
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, 'Clarion Ultimatum', 'clarion').ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(7)
      expect(before.white - game.seats[0].manaCounters.white).toBe(3)
      game.resolve()
      expect(game.state.pendingKeywordChoice.decision.min).toBe(5)
      // Plains isn't chosen: no card named Plains is found.
      drain(game, [{ values: ['b', 'g', 'r', 'f', 'i'] }, { values: ['lib-giant'] }, { values: ['lib-ring'] }, { values: ['lib-forest'] }])
      for (const id of ['lib-giant', 'lib-ring', 'lib-forest']) expect(game.onBattlefield(1, id)?.rotation, id).toBe(90)
      expect(ids(game.seats[0].mainDeck)).toEqual(['lib-plains'])
    })
  })
})

describe("b18d-search-under-other-control", () => {
  // B18D: searches that put a card onto the battlefield under another player's control, played through the rules engine.
  const NAMES = ['Yavimaya Dryad', 'Verdant Mastery', 'Forest', 'Island', 'Plains', 'Mountain', 'Swamp', 'Grizzly Bears', 'Overgrown Tomb', 'Evolving Wilds']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  const lands = (game: any, seat: number) => game.seats[seat - 1].battlefieldCards.map((card: any) => card.id).sort()

  describe('B18D search onto the battlefield under another player\'s control', () => {
    it('Yavimaya Dryad puts a Forest card (Overgrown Tomb included) tapped under target player\'s control', () => {
      const game = table(cards)
      library(game, 1, [['Overgrown Tomb', 'tomb'], ['Island', 'isl'], ['Forest', 'f1']])
      const before = { ...game.seats[0].manaCounters }
      const cast = game.cast(1, 'Yavimaya Dryad', 'dryad')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(3)
      game.resolve()
      // The trigger targets a player as it is put on the stack.
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value)).toEqual(['1', '2'])
      drain(game, ['2', 'yes', { values: ['tomb'] }])
      const tomb = game.onBattlefield(2, 'tomb')
      expect(tomb).toBeTruthy()
      expect(tomb.rotation).toBe(90)
      expect(tomb.ownerSeatId).toBe(1)
      expect(ids(game.seats[0].mainDeck).sort()).toEqual(['f1', 'isl'])
    })

    it('Yavimaya Dryad: the search may be declined, and an Island is not a Forest card', () => {
      const game = table(cards)
      library(game, 1, [['Island', 'isl'], ['Forest', 'f1']])
      expect(game.cast(1, 'Yavimaya Dryad', 'dryad').ok).toBe(true)
      game.resolve()
      drain(game, ['2', 'no'])
      expect(ids(game.seats[0].mainDeck).sort()).toEqual(['f1', 'isl'])
      expect(game.seats[1].battlefieldCards.length).toBe(0)
      const other = table(cards)
      library(other, 1, [['Island', 'isl'], ['Forest', 'f1']])
      expect(other.cast(1, 'Yavimaya Dryad', 'dryad').ok).toBe(true)
      other.resolve()
      drain(other, ['2', 'yes'])
      // The only offered card is the Forest; the default answer takes it.
      expect(other.onBattlefield(2, 'f1')).toBeTruthy()
    })

    it('Verdant Mastery for {5}{G}: two basic lands tapped under your control, the rest to your hand', () => {
      const game = table(cards)
      library(game, 1, [['Forest', 'f1'], ['Plains', 'p1'], ['Island', 'i1'], ['Swamp', 's1'], ['Mountain', 'm1'], ['Evolving Wilds', 'ew']])
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, 'Verdant Mastery', 'vm').ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(6)
      game.resolve()
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id).sort()
      expect(options).toEqual(['f1', 'i1', 'm1', 'p1', 's1'])
      drain(game, [{ values: ['f1', 'p1', 'i1', 's1'] }, { values: ['f1', 'p1'] }])
      expect(lands(game, 1)).toEqual(['f1', 'p1'])
      expect(game.onBattlefield(1, 'f1').rotation).toBe(90)
      expect(lands(game, 2)).toEqual([])
      expect(ids(game.seats[0].handCards).sort()).toEqual(['i1', 's1'])
      expect(ids(game.seats[0].mainDeck).sort()).toEqual(['ew', 'm1'])
    })

    it('Verdant Mastery for {3}{G}: one land goes tapped under an opponent\'s control', () => {
      const game = table(cards)
      library(game, 1, [['Forest', 'f1'], ['Plains', 'p1'], ['Island', 'i1'], ['Swamp', 's1']])
      const before = { ...game.seats[0].manaCounters }
      const cast = game.cast(1, 'Verdant Mastery', 'vm', {}, { costs: { alternative: 0 } })
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(4)
      expect(before.green - game.seats[0].manaCounters.green).toBe(1)
      game.resolve()
      drain(game, [{ values: ['f1', 'p1', 'i1', 's1'] }, { values: ['s1'] }, { values: ['f1', 'p1'] }])
      expect(lands(game, 2)).toEqual(['s1'])
      expect(game.onBattlefield(2, 's1').rotation).toBe(90)
      expect(lands(game, 1)).toEqual(['f1', 'p1'])
      expect(ids(game.seats[0].handCards)).toEqual(['i1'])
    })
  })
})

describe("b18e-dichotomancy", () => {
  // B18E: Dichotomancy, played through the rules engine.
  const NAMES = ['Dichotomancy', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Forest', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  describe('B18E Dichotomancy', () => {
    it('searches target opponent\'s library for a card named as each of their tapped nonland permanents, onto the battlefield under your control', () => {
      const game = table(cards)
      const bears = game.put(2, 'Grizzly Bears', 'their-bears'); bears.rotation = 90
      const ring = game.put(2, 'Sol Ring', 'their-ring'); ring.rotation = 90
      game.put(2, 'Hill Giant', 'their-giant')
      const forest = game.put(2, 'Forest', 'their-forest'); forest.rotation = 90
      library(game, 2, [['Grizzly Bears', 'lib-bears'], ['Sol Ring', 'lib-ring'], ['Hill Giant', 'lib-giant'], ['Forest', 'lib-forest']])
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, 'Dichotomancy', 'dicho', { targetSeatId: 2 }).ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(9)
      game.resolve()
      // Two searches: the untapped Hill Giant and the tapped Forest (a land) are not searched for.
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['lib-bears'])
      drain(game, [{ values: ['lib-bears'] }, { values: ['lib-ring'] }])
      expect(game.onBattlefield(1, 'lib-bears')).toBeTruthy()
      expect(game.onBattlefield(1, 'lib-ring')).toBeTruthy()
      expect(game.onBattlefield(1, 'lib-bears').ownerSeatId).toBe(2)
      expect(ids(game.seats[1].mainDeck).sort()).toEqual(['lib-forest', 'lib-giant'])
    })

    it('can\'t target you; suspend 3 costs {1}{U}{U} and exiles it with three time counters', () => {
      const game = table(cards)
      expect(game.cast(1, 'Dichotomancy', 'bad', { targetSeatId: 1 }).ok).toBe(false)
      game.seats[0].handCards = []
      const card = game.put(1, 'Dichotomancy', 'dicho', 'handCards')
      card.keywordCosts = { ...(card.keywordCosts ?? {}), Suspend: { generic: 1, blue: 2 } }
      const before = { ...game.seats[0].manaCounters }
      const suspended: any = activateKeywordAbility(game.seats, game.state, 1, 'dicho', 'suspend')
      expect(suspended.ok, suspended.error).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(3)
      expect(before.blue - game.seats[0].manaCounters.blue).toBe(2)
      const exiled = game.seats[0].exileCards.find((item: any) => item.id === 'dicho')
      expect(getCounterAmount(exiled, 'time')).toBe(3)
    })
  })
})

describe("b18f-searches-and-entries", () => {
  // B18F: searches and entries written from neighbours, played through the rules engine.
  const NAMES = ['Wan Shi Tong, Librarian', 'Breathless Knight', 'Unlucky Cabbage Merchant', 'Winds of Abandon', 'Gruesome Encore', 'Rampant Growth', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Plains']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  const plus = (card: any) => getCounterAmount(card, '+1/+1')

  describe('B18F searches and entries', () => {
    it('Wan Shi Tong enters with X +1/+1 counters and draws half X rounded down (X = 3 and X = 4)', () => {
      for (const [x, draws] of [[3, 1], [4, 2]]) {
        const game = table(cards)
        library(game, 1, [['Island', 'a'], ['Island', 'b'], ['Island', 'c']])
        const before = { ...game.seats[0].manaCounters }
        const cast = game.cast(1, 'Wan Shi Tong, Librarian', 'wan', {}, { xValue: x })
        expect(cast.ok, cast.error).toBe(true)
        expect(spent(before, game.seats[0].manaCounters)).toBe(x + 2)
        drain(game)
        expect(plus(game.onBattlefield(1, 'wan'))).toBe(x)
        expect(game.seats[0].handCards.length).toBe(draws)
      }
    })

    it('Wan Shi Tong grows and draws whenever an opponent searches their library, not when you do', () => {
      const game = table(cards)
      game.put(1, 'Wan Shi Tong, Librarian', 'wan')
      library(game, 1, [['Forest', 'mine'], ['Island', 'a']])
      library(game, 2, [['Forest', 'theirs'], ['Island', 'b']])
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Rampant Growth', 'growth').ok).toBe(true)
      drain(game, ['theirs'])
      expect(plus(game.onBattlefield(1, 'wan'))).toBe(1)
      expect(game.seats[0].handCards.length).toBe(1)
      game.state.activeSeatId = 1
      expect(game.cast(1, 'Rampant Growth', 'growth2').ok).toBe(true)
      drain(game, ['mine'])
      expect(plus(game.onBattlefield(1, 'wan'))).toBe(1)
    })

    it('Breathless Knight gets a counter when it or another creature you control enters from a graveyard, not from a hand', () => {
      const game = table(cards)
      game.put(1, 'Breathless Knight', 'knight')
      game.put(2, 'Hill Giant', 'their-giant', 'graveyardCards')
      expect(game.cast(1, 'Gruesome Encore', 'encore', { targetCardId: 'their-giant' }).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'their-giant')).toBeTruthy()
      expect(plus(game.onBattlefield(1, 'knight'))).toBe(1)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(plus(game.onBattlefield(1, 'knight'))).toBe(1)
    })

    it('Unlucky Cabbage Merchant makes a Food; sacrificing a Food may fetch a tapped basic land, and the Merchant goes into the library', () => {
      const game = table(cards)
      library(game, 1, [['Forest', 'f1'], ['Island', 'i1']])
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, 'Unlucky Cabbage Merchant', 'merchant').ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(2)
      drain(game)
      const food = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Food')
      expect(food).toBeTruthy()
      const life = game.seats[0].lifeTotal
      const sac = game.activate(food.id)
      expect(sac.ok, sac.error).toBe(true)
      drain(game, ['yes', 'f1'])
      expect(game.seats[0].lifeTotal).toBe(life + 3)
      expect(game.onBattlefield(1, 'f1')?.rotation).toBe(90)
      expect(game.onBattlefield(1, 'merchant')).toBeUndefined()
      expect(ids(game.seats[0].mainDeck).sort()).toEqual(['i1', 'merchant'])
    })

    it('Unlucky Cabbage Merchant stays when you decline the search', () => {
      const game = table(cards)
      library(game, 1, [['Forest', 'f1']])
      expect(game.cast(1, 'Unlucky Cabbage Merchant', 'merchant').ok).toBe(true)
      drain(game)
      const food = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Food')
      expect(game.activate(food.id).ok).toBe(true)
      drain(game, ['no'])
      expect(game.onBattlefield(1, 'merchant')).toBeTruthy()
      expect(ids(game.seats[0].mainDeck)).toEqual(['f1'])
    })

    it('Winds of Abandon exiles a creature you don\'t control; its controller fetches a tapped basic land; it can\'t target your creature', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      library(game, 2, [['Plains', 'p2'], ['Hill Giant', 'g2']])
      expect(game.cast(1, 'Winds of Abandon', 'bad', { targetCardId: 'mine' }).ok).toBe(false)
      game.seats[0].handCards = []
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, 'Winds of Abandon', 'winds', { targetCardId: 'theirs' }).ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(2)
      drain(game, ['p2'])
      expect(ids(game.seats[1].exileCards)).toEqual(['theirs'])
      expect(game.onBattlefield(2, 'p2')?.rotation).toBe(90)
    })

    it('Winds of Abandon overloaded for {4}{W}{W}: each creature you don\'t control, a land for each', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'g1'); game.put(2, 'Grizzly Bears', 'g2')
      library(game, 2, [['Plains', 'p2'], ['Forest', 'f2'], ['Hill Giant', 'g3']])
      const before = { ...game.seats[0].manaCounters }
      const cast = game.cast(1, 'Winds of Abandon', 'winds', {}, { overload: true })
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(6)
      drain(game, ['p2', 'f2'])
      expect(ids(game.seats[1].exileCards).sort()).toEqual(['g1', 'g2'])
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
      expect(game.seats[1].battlefieldCards.map((card: any) => card.id).sort()).toEqual(['f2', 'p2'])
    })
  })
})

describe("b18g-dies-replacement-programs", () => {
  const castSpell = __imp_castSpell_1
  // B18G: dies exile replacements that run a program as part of the replacement, played through the rules engine.
  const NAMES = ['Kalitas, Traitor of Ghet', 'Ravenous Slime', 'Hill Giant', 'Grizzly Bears', 'Vampire Nighthawk', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        // The initiative's Secret Entrance: find nothing.
        const found: any = resolveLandcycling(searching, null, undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
    return events
  }
  const sacrifice = (game: any, id: string) => {
    const left: any = sacrificePermanentForRules(game.seats, game.state, id)
    game.trigger([left.event])
    return left
  }
  const bounce = (game: any, id: string) => {
    const events: any[] = []
    const target = findBattlefieldCard(game.seats, id)
    const error = movePermanentForRules(game.seats, game.state, { controllerSeatId: 1 }, target, game.view(target.card), 'returnPermanent', {}, events)
    expect(error).toBeUndefined()
    game.trigger(events)
    return events
  }
  const toUpkeep = (game: any) => { advance(game, 'untap', 1); drain(game) }
  const toEndStep = (game: any) => { advance(game, 'postcombatMain', 1); drain(game) }
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const pool = (game: any, seat = 1) => ({ ...game.seats[seat - 1].manaCounters })

  const plus = (card: any) => getCounterAmount(card, '+1/+1')
  const lethal = (game: any, id: string) => {
    const target = findBattlefieldCard(game.seats, id)
    target.card.damageMarked = 99
    const result: any = performStateBasedActions(game.seats, game.state)
    game.trigger(result.events ?? [])
    return result.events ?? []
  }

  describe('B18G dies replacements with a program', () => {
    it('Kalitas exiles an opponent\'s dying nontoken creature and makes a 2/2 Zombie at once; tokens and your creatures die normally', () => {
      const game = table(cards)
      game.put(1, 'Kalitas, Traitor of Ghet', 'kalitas')
      game.put(2, 'Hill Giant', 'g1'); game.put(2, 'Grizzly Bears', 'g2'); game.put(1, 'Grizzly Bears', 'mine')
      game.view(game.onBattlefield(1, 'kalitas'))
      kill(game, 'g1')
      // The Zombie is made as part of the replacement: nothing goes on the stack.
      expect(game.state.stack.length).toBe(0)
      expect(named(game, 1, 'Zombie').length).toBe(1)
      lethal(game, 'g2')
      sacrifice(game, 'mine')
      drain(game)
      expect(ids(game.seats[1].exileCards).sort()).toEqual(['g1', 'g2'])
      const zombies = named(game, 1, 'Zombie')
      expect(zombies.length).toBe(2)
      expect(game.view(zombies[0]).power).toBe(2)
      expect(ids(game.seats[0].graveyardCards)).toEqual(['mine'])
      // A token creature an opponent controls isn't exiled and makes no Zombie.
      const token = game.put(2, 'Grizzly Bears', 'their-token'); token.isToken = true
      kill(game, 'their-token'); drain(game)
      expect(named(game, 1, 'Zombie').length).toBe(2)
    })

    it('Kalitas: {2}{B}, sacrifice another Vampire or Zombie: two +1/+1 counters', () => {
      const game = table(cards)
      game.put(1, 'Kalitas, Traitor of Ghet', 'kalitas'); game.put(1, 'Vampire Nighthawk', 'hawk'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('kalitas', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      const before = pool(game)
      const done = game.activate('kalitas', { costPayments: [{ cardIds: ['hawk'] }] })
      expect(done.ok, done.error).toBe(true)
      expect(before.black - pool(game).black).toBe(1)
      drain(game)
      expect(plus(game.onBattlefield(1, 'kalitas'))).toBe(2)
      expect(ids(game.seats[0].graveyardCards)).toEqual(['hawk'])
    })

    it('Ravenous Slime exiles an opponent\'s dying creature and gets counters equal to its power (3, then 2)', () => {
      const game = table(cards)
      game.put(1, 'Ravenous Slime', 'slime')
      game.put(2, 'Hill Giant', 'g1'); game.put(2, 'Grizzly Bears', 'g2'); game.put(1, 'Grizzly Bears', 'mine')
      game.view(game.onBattlefield(1, 'slime'))
      kill(game, 'g1')
      expect(plus(game.onBattlefield(1, 'slime'))).toBe(3)
      lethal(game, 'g2')
      expect(plus(game.onBattlefield(1, 'slime'))).toBe(5)
      expect(ids(game.seats[1].exileCards).sort()).toEqual(['g1', 'g2'])
      kill(game, 'mine')
      expect(plus(game.onBattlefield(1, 'slime'))).toBe(5)
      expect(ids(game.seats[0].graveyardCards)).toEqual(['mine'])
    })

    it('Ravenous Slime can\'t be blocked by a creature with power 2 or less', () => {
      const game = table(cards)
      game.put(1, 'Ravenous Slime', 'slime'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      attack(game, 'slime')
      runTo(game, 'declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, 'bears', 'slime') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'giant', 'slime') as any).ok).toBe(true)
    })
  })
})
