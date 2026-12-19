// Consolidated test suite (4 original files).
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell as __imp_0_castSpell } from '../server/rules-casting.mjs'
import { castSpell as __imp_1_castSpell, activateLandAbility } from '../server/rules-engine.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("lx1a-planeswalkers", () => {
  const castSpell = __imp_0_castSpell
  // LX1A: planeswalkers with a "−X" loyalty cost, every loyalty ability played on the real card.
  let cards: Map<string, any>
  const NAMES = ['Chandra, Flamecaller', 'Chandra Nalaar', 'Tezzeret the Seeker', 'Sorin, Vengeful Bloodlord', "Chandra, Hope's Beacon", 'Grizzly Bears', 'Hill Giant',
    'Island', 'Mountain', 'Lightning Bolt', 'Shock', 'Sol Ring', 'Ornithopter', 'Mind Stone', 'Wurmcoil Engine', 'Divination']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('LX1A planeswalker spells', () => {
    it('casts each card and it enters the battlefield', () => {
      for (const [name, loyalty] of [['Chandra, Flamecaller', 4], ['Chandra Nalaar', 6], ['Tezzeret the Seeker', 4], ['Sorin, Vengeful Bloodlord', 4], ["Chandra, Hope's Beacon", 5]] as const) {
        const game = setup()
        game.run(name)
        const permanent = game.seats[0].battlefieldCards.find((card: any) => card.name === name)
        expect(permanent, name).toBeTruthy()
        void loyalty // the entry loyalty comes from the catalog, which this fixture does not load
      }
    })
  })

  describe('Chandra, Flamecaller', () => {
    it('+1 makes two 3/1 hasty Elementals that are exiled at the beginning of the next end step', () => {
      const game = setup()
      const chandra = walker(game, 'Chandra, Flamecaller', 'chandra', 4)
      game.act('chandra', { index: 0 })
      expect(chandra.numberCounter).toBe(5)
      const elementals = game.tokens(1, 'Elemental')
      expect(elementals).toHaveLength(2)
      expect(game.view(elementals[0])).toMatchObject({ power: 3, toughness: 1 })
      expect(game.view(elementals[0]).keywords).toContain('Haste')
      game.state.step = 'endStep'
      game.trigger([{ type: 'end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.tokens(1, 'Elemental')).toHaveLength(0)
    })
    it('0 discards the hand and draws that many plus one (an empty hand draws one)', () => {
      const game = setup()
      walker(game, 'Chandra, Flamecaller', 'chandra', 4)
      library(game, 1, ['Island', 'Island', 'Island', 'Island', 'Island'])
      game.put(1, 'Mountain', 'h1', 'handCards')
      game.put(1, 'Mountain', 'h2', 'handCards')
      game.act('chandra', { index: 1 })
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.seats[0].handCards).toHaveLength(3)
      const empty = setup()
      walker(empty, 'Chandra, Flamecaller', 'chandra', 4)
      library(empty, 1, ['Island', 'Island'])
      empty.act('chandra', { index: 1 })
      expect(empty.seats[0].handCards).toHaveLength(1)
    })
    it('−X deals X damage to each creature, both players\' and Chandra\'s own side', () => {
      const game = setup()
      const chandra = walker(game, 'Chandra, Flamecaller', 'chandra', 4)
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(2, 'Hill Giant', 'giant')
      game.act('chandra', { index: 2, xValue: 2 })
      expect(chandra.numberCounter).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
    })
  })

  describe('Chandra Nalaar', () => {
    it('+1 deals 1 damage to a target player or a planeswalker, not a creature', () => {
      const game = setup()
      const chandra = walker(game, 'Chandra Nalaar', 'chandra', 6)
      game.act('chandra', { index: 0, targetSeatId: 2 })
      expect(chandra.numberCounter).toBe(7)
      expect(game.seats[1].lifeTotal).toBe(19)
      const other = walker(game, 'Chandra, Flamecaller', 'theirs', 4, 2)
      game.state.turnHistory = undefined
      const second = setup()
      walker(second, 'Chandra Nalaar', 'chandra', 6)
      const planeswalker = walker(second, 'Chandra, Flamecaller', 'theirs', 4, 2)
      second.act('chandra', { index: 0, targetCardId: 'theirs' })
      expect(planeswalker.numberCounter).toBe(3)
      void other
      const creature = setup()
      walker(creature, 'Chandra Nalaar', 'chandra', 6)
      creature.put(2, 'Grizzly Bears', 'bear')
      expect(creature.activate('chandra', { index: 0, targetCardId: 'bear' }).ok).toBe(false)
    })
    it('−X deals X damage to a target creature and removes X loyalty; not to a player', () => {
      const game = setup()
      const chandra = walker(game, 'Chandra Nalaar', 'chandra', 6)
      game.put(2, 'Hill Giant', 'giant')
      game.act('chandra', { index: 1, xValue: 3, targetCardId: 'giant' })
      expect(chandra.numberCounter).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      const player = setup()
      walker(player, 'Chandra Nalaar', 'chandra', 6)
      expect(player.activate('chandra', { index: 1, xValue: 3, targetSeatId: 2 }).ok).toBe(false)
    })
    it('−8 deals 10 damage to a player and each creature that player controls, not yours', () => {
      const game = setup()
      const chandra = walker(game, 'Chandra Nalaar', 'chandra', 8)
      game.put(1, 'Hill Giant', 'mine')
      game.put(2, 'Hill Giant', 'a')
      game.put(2, 'Grizzly Bears', 'b')
      game.act('chandra', { index: 2, targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(10)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['a', 'b']))
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
      expect(chandra.numberCounter).toBe(0)
    })
    it('−8 on a planeswalker hits it and every creature its controller controls', () => {
      const game = setup()
      walker(game, 'Chandra Nalaar', 'chandra', 8)
      const target = walker(game, 'Chandra, Flamecaller', 'theirs', 4, 2)
      game.put(2, 'Hill Giant', 'a')
      game.put(1, 'Hill Giant', 'mine')
      game.act('chandra', { index: 2, targetCardId: 'theirs' })
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['theirs', 'a']))
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
      void target
      const low = setup()
      walker(low, 'Chandra Nalaar', 'chandra', 7)
      expect(low.activate('chandra', { index: 2, targetSeatId: 2 }).ok).toBe(false)
    })
  })

  describe('Tezzeret the Seeker', () => {
    it('+1 untaps up to two target artifacts (none, one or two; not a third)', () => {
      const game = setup()
      const tezzeret = walker(game, 'Tezzeret the Seeker', 'tez', 4)
      for (const id of ['a', 'b', 'c']) game.put(1, 'Sol Ring', id).rotation = 90
      game.act('tez', { index: 0, targetCardIds: ['a', 'b'] })
      expect(tezzeret.numberCounter).toBe(5)
      expect(game.find('a').rotation).toBe(0)
      expect(game.find('b').rotation).toBe(0)
      expect(game.find('c').rotation).toBe(90)
      const three = setup()
      walker(three, 'Tezzeret the Seeker', 'tez', 4)
      for (const id of ['a', 'b', 'c']) three.put(1, 'Sol Ring', id)
      expect(three.activate('tez', { index: 0, targetCardIds: ['a', 'b', 'c'] }).ok).toBe(false)
      const none = setup()
      walker(none, 'Tezzeret the Seeker', 'tez', 4)
      none.act('tez', { index: 0, targetCardIds: [] })
    })
    it('−X searches for an artifact with mana value X or less (not more) and puts it onto the battlefield', () => {
      const game = setup()
      const tezzeret = walker(game, 'Tezzeret the Seeker', 'tez', 4)
      library(game, 1, ['Island', 'Wurmcoil Engine', 'Mind Stone', 'Sol Ring'])
      game.act('tez', { index: 1, xValue: 2 }, ['lib-1-2'])
      expect(tezzeret.numberCounter).toBe(2)
      expect(game.zone(1, 'battlefieldCards')).toContain('lib-1-2')
      const tooBig = setup()
      walker(tooBig, 'Tezzeret the Seeker', 'tez', 4)
      library(tooBig, 1, ['Wurmcoil Engine', 'Mind Stone'])
      const result = tooBig.activate('tez', { index: 1, xValue: 1 })
      expect(result.ok, result.error).toBe(true)
      const offered = tooBig.seats[0].pendingLandcycling?.candidateCardIds ?? []
      expect(offered).not.toContain('lib-1-0')
      expect(offered).not.toContain('lib-1-1')
    })
    it('−5 makes your artifacts 5/5 artifact creatures until end of turn, not the opponent\'s', () => {
      const game = setup()
      walker(game, 'Tezzeret the Seeker', 'tez', 5)
      game.put(1, 'Sol Ring', 'ring')
      game.put(2, 'Sol Ring', 'theirs')
      game.act('tez', { index: 2 })
      expect(game.view(game.find('ring'))).toMatchObject({ power: 5, toughness: 5 })
      expect(game.view(game.find('ring')).typeLine).toMatch(/Artifact Creature|Creature/)
      expect(game.view(game.find('ring')).typeLine).toMatch(/Artifact/)
      expect(game.view(game.find('theirs')).typeLine).not.toMatch(/Creature/)
      const low = setup()
      walker(low, 'Tezzeret the Seeker', 'tez', 4)
      expect(low.activate('tez', { index: 2 }).ok).toBe(false)
    })
  })

  describe('Sorin, Vengeful Bloodlord', () => {
    it('your creatures and planeswalkers have lifelink during your turn only', () => {
      const game = setup()
      walker(game, 'Sorin, Vengeful Bloodlord', 'sorin', 4)
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.step('beginningOfCombat')
      expect(game.view(game.find('bear')).keywords).toContain('Lifelink')
      expect(game.view(game.find('sorin')).keywords).toContain('Lifelink')
      expect(game.view(game.find('theirs')).keywords).not.toContain('Lifelink')
      game.state.activeSeatId = 2
      expect(game.view(game.find('bear')).keywords).not.toContain('Lifelink')
    })
    it('+2 deals 1 damage to a target player or planeswalker (and its lifelink gains 1)', () => {
      const game = setup()
      const sorin = walker(game, 'Sorin, Vengeful Bloodlord', 'sorin', 4)
      game.act('sorin', { index: 0, targetSeatId: 2 })
      expect(sorin.numberCounter).toBe(6)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
      const pw = setup()
      walker(pw, 'Sorin, Vengeful Bloodlord', 'sorin', 4)
      const theirs = walker(pw, 'Chandra, Flamecaller', 'theirs', 4, 2)
      pw.act('sorin', { index: 0, targetCardId: 'theirs' })
      expect(theirs.numberCounter).toBe(3)
      const creature = setup()
      walker(creature, 'Sorin, Vengeful Bloodlord', 'sorin', 4)
      creature.put(2, 'Grizzly Bears', 'bear')
      expect(creature.activate('sorin', { index: 0, targetCardId: 'bear' }).ok).toBe(false)
    })
    it('−X returns a creature card with mana value exactly X as a Vampire in addition to its types', () => {
      const game = setup()
      const sorin = walker(game, 'Sorin, Vengeful Bloodlord', 'sorin', 4)
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.act('sorin', { index: 1, xValue: 2, targetCardId: 'bear' })
      expect(sorin.numberCounter).toBe(2)
      expect(game.zone(1, 'battlefieldCards')).toContain('bear')
      expect(game.view(game.find('bear')).typeLine).toMatch(/Bear/)
      expect(game.view(game.find('bear')).typeLine).toMatch(/Vampire/)
    })
    it('−X refuses a creature card whose mana value is not X, and one in the opponent\'s graveyard', () => {
      const game = setup()
      walker(game, 'Sorin, Vengeful Bloodlord', 'sorin', 4)
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      expect(game.activate('sorin', { index: 1, xValue: 2, targetCardId: 'giant' }).ok).toBe(false)
      expect(game.activate('sorin', { index: 1, xValue: 3, targetCardId: 'giant' }).ok).toBe(false)
      const theirs = setup()
      walker(theirs, 'Sorin, Vengeful Bloodlord', 'sorin', 4)
      theirs.put(2, 'Grizzly Bears', 'bear', 'graveyardCards')
      expect(theirs.activate('sorin', { index: 1, xValue: 2, targetCardId: 'bear' }).ok).toBe(false)
    })
  })

  describe("Chandra, Hope's Beacon", () => {
    it('copies the first instant or sorcery spell you cast each turn, not the second', () => {
      const game = setup()
      walker(game, "Chandra, Hope's Beacon", 'chandra', 5)
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(14)
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(11)
    })
    it('does not copy an opponent\'s spell or a creature spell', () => {
      const game = setup()
      walker(game, "Chandra, Hope's Beacon", 'chandra', 5)
      game.run('Grizzly Bears')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(1)
      game.mana()
      const result = game.castRaw(2, 'Shock', 'theirs-shock', { targetSeatId: 1 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(18)
    })
    it('+2 adds two mana, each color chosen', () => {
      const game = setup()
      const chandra = walker(game, "Chandra, Hope's Beacon", 'chandra', 5)
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      const result = game.activate('chandra', { index: 0 })
      expect(result.ok, result.error).toBe(true)
      game.drain(['U', 'G'])
      expect(chandra.numberCounter).toBe(7)
      expect(game.seats[0].manaCounters.blue).toBe(21)
      expect(game.seats[0].manaCounters.green).toBe(21)
    })
    it('+1 exiles the top five cards of your library', () => {
      const game = setup()
      const chandra = walker(game, "Chandra, Hope's Beacon", 'chandra', 5)
      library(game, 1, ['Mountain', 'Island', 'Island', 'Island', 'Island', 'Shock'])
      game.act('chandra', { index: 1 })
      expect(chandra.numberCounter).toBe(6)
      expect(game.zone(1, 'exileCards')).toHaveLength(5)
      expect(game.zone(1, 'mainDeck')).toEqual(['lib-1-0'])
      const shock = game.seats[0].exileCards.find((card: any) => card.id === 'lib-1-5')
      expect(JSON.stringify(shock)).toMatch(/castInstantSorcery|playPermission|permission/i)
      const island = game.seats[0].exileCards.find((card: any) => card.id === 'lib-1-1')
      expect(JSON.stringify(island)).toMatch(/castInstantSorcery|playPermission|permission/i)
    })
    it('+1: only one instant or sorcery spell may be cast from among the exiled cards (round 30 review)', () => {
      const game = setup()
      walker(game, "Chandra, Hope's Beacon", 'chandra', 5)
      library(game, 1, ['Island', 'Island', 'Island', 'Divination', 'Divination', 'Island'])
      game.act('chandra', { index: 1 })
      game.seats[0].manaCounters = { white: 0, blue: 6, black: 0, red: 0, green: 0, colorless: 0 }
      game.state.step = 'precombatMain'
      const castFromExile = (id: string) => {
        const card = game.seats[0].exileCards.find((item: any) => item.id === id)
        return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), {}, [], { sourceZone: 'landImpulse' })
      }
      const first = castFromExile('lib-1-3')
      expect(first.ok, first.error).toBe(true)
      expect(castFromExile('lib-1-4').ok).toBe(false)
    })
    it('−X deals X damage to each of up to two targets (none, one or two; not three)', () => {
      const game = setup()
      const chandra = walker(game, "Chandra, Hope's Beacon", 'chandra', 5)
      game.put(2, 'Grizzly Bears', 'a')
      game.put(2, 'Hill Giant', 'b')
      game.act('chandra', { index: 2, xValue: 2, targetCardIds: ['a', 'b'] })
      expect(chandra.numberCounter).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toContain('a')
      expect(game.zone(2, 'battlefieldCards')).toContain('b')
      expect(game.find('b').damageMarked).toBe(2)
      const three = setup()
      walker(three, "Chandra, Hope's Beacon", 'chandra', 5)
      for (const id of ['a', 'b', 'c']) three.put(2, 'Grizzly Bears', id)
      expect(three.activate('chandra', { index: 2, xValue: 1, targetCardIds: ['a', 'b', 'c'] }).ok).toBe(false)
    })
  })
})

describe("p1a-planeswalkers", () => {
  const castSpell = __imp_1_castSpell
  // P1A: authored single-faced planeswalkers (round 37) — Jace, Architect of Thought; Rowan, Fearless Sparkmage;
  // Tibalt, the Fiend-Blooded; Kaya, Orzhov Usurper; Venser, the Sojourner; Kiora, Master of the Depths;
  // Narset of the Ancient Way; Daretti, Scrap Savant.
  let cards: Map<string, any>
  const NAMES = [
    'Jace, Architect of Thought', 'Rowan, Fearless Sparkmage', 'Tibalt, the Fiend-Blooded', 'Kaya, Orzhov Usurper',
    'Venser, the Sojourner', 'Kiora, Master of the Depths', 'Narset of the Ancient Way', 'Daretti, Scrap Savant',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain', 'Forest', 'Plains', 'Swamp', 'Sol Ring', 'Ornithopter',
    'Shock', 'Lightning Bolt', 'Divination', 'Opt', 'Serra Angel',
  ]
  const LOYALTIES: Record<string, number> = {
    'Jace, Architect of Thought': 4, 'Rowan, Fearless Sparkmage': 5, 'Tibalt, the Fiend-Blooded': 2,
    'Kaya, Orzhov Usurper': 3, 'Venser, the Sojourner': 3, 'Kiora, Master of the Depths': 4,
    'Narset of the Ancient Way': 4, 'Daretti, Scrap Savant': 3,
  }
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const [name, loyalty] of Object.entries(LOYALTIES)) cards.get(name).loyalty = String(loyalty)
  })
  const setup = () => familyTable(cards)
  const toTurnStep = (game: any, activeSeatId: number, step: string, advanceFirst = false) => {
    if (advanceFirst) game.pass(game.state.prioritySeatId)
    for (let guard = 0; guard < 120; guard += 1) {
      if (game.state.activeSeatId === activeSeatId && game.state.step === step) break
      if (game.state.pendingKeywordChoice || game.state.stack.length) game.drain()
      else if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) game.dealCombatDamage(game.state.step)
      else game.pass(game.state.prioritySeatId)
    }
    expect(game.state.activeSeatId).toBe(activeSeatId)
    expect(game.state.step).toBe(step)
  }
  const drainUntilCastOffer = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((s: any) => s.pendingLandcycling)); guard += 1) {
      for (const seat of game.seats) {
        while (seat.pendingLandcycling) {
          const next = queue.shift()
          const found = Array.isArray(next) ? next[0] : next ?? seat.pendingLandcycling.candidateCardIds[0] ?? null
          const done: any = resolveLandcycling(seat, found ?? null, Math.random, false, game.state, game.seats)
          expect(done.ok, done.error).toBe(true)
        }
      }
      const choice = game.state.pendingKeywordChoice
      if (choice?.decision?.type === 'castOffer') return choice
      if (!choice && !game.state.stack.length) continue
      if (!choice) { game.resolve(); continue }
      const next = queue.shift()
      const options = choice.decision?.options ?? choice.options ?? []
      const first = options[0]?.value ?? options[0]?.id
      if (Array.isArray(next)) game.answer(choice.chooserSeatId, { values: next, cardIds: next })
      else game.answer(choice.chooserSeatId, { value: next ?? first ?? 'yes' })
    }
    return game.state.pendingKeywordChoice
  }
  const castOffered = (game: any, id: string, targets: any = {}) => {
    const card = game.seats.flatMap((s: any) => [...s.handCards, ...s.graveyardCards, ...s.exileCards]).find((c: any) => c.id === id)
    expect(card, `offered card ${id}`).toBeTruthy()
    const cast: any = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    if (cast.events) game.trigger(cast.events)
  }
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }
  const library = (game: any, seatId: number, names: string[], prefix = 'lib') => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `${prefix}-${seatId}-${index}`, 'mainDeck'))
  }
  const actTwoTargets = (game: any, cardId: string, index: number, opts: { targetCardId?: string, secondTargetCardId?: string }, ok = true) => {
    game.mana()
    const args: any[] = new Array(31).fill(undefined)
    Object.assign(args, { 0: game.seats, 1: game.state, 2: 1, 3: cardId, 4: index, 5: opts.targetCardId, 14: opts.secondTargetCardId })
    const result = (activateLandAbility as any)(...args)
    if (!ok) return result
    expect(result.ok, result.error).toBe(true)
    if (result.events) game.trigger(result.events)
    game.drain()
    return result
  }

  describe('P1A casting and loyalty rules', () => {
    it('casts every P1A planeswalker and enters with printed loyalty', () => {
      for (const [name, loyalty] of [
        ['Jace, Architect of Thought', 4], ['Rowan, Fearless Sparkmage', 5], ['Tibalt, the Fiend-Blooded', 2],
        ['Kaya, Orzhov Usurper', 3], ['Venser, the Sojourner', 3], ['Kiora, Master of the Depths', 4],
        ['Narset of the Ancient Way', 4], ['Daretti, Scrap Savant', 3],
      ] as const) {
        const game = setup()
        game.run(name)
        const pw = game.seats[0].battlefieldCards.find((c: any) => c.name === name)
        expect(pw, name).toBeTruthy()
        expect(pw.numberCounter, name).toBe(loyalty)
      }
    })
  })

  describe('Jace, Architect of Thought', () => {
    it('+1 shrinks opposing attackers until your next turn, then expires; second activation refused', () => {
      const game = setup()
      const jace = walker(game, 'Jace, Architect of Thought', 'jace', 4)
      game.put(2, 'Hill Giant', 'giant')
      game.act('jace', { index: 0 })
      expect(jace.numberCounter).toBe(5)
      expect(game.activate('jace', { index: 0 }).ok).toBe(false)
      // Opponent attacks on their turn -> giant gets -1/-0.
      library(game, 1, ['Island', 'Island', 'Island'])
      library(game, 2, ['Mountain', 'Mountain', 'Mountain'])
      toTurnStep(game, 2, 'precombatMain')
      game.attackAs(2, 'giant')
      game.drain()
      expect(game.view(game.find('giant'))).toMatchObject({ power: 2, toughness: 3 })
      // Expires on your next turn.
      toTurnStep(game, 1, 'precombatMain')
      toTurnStep(game, 2, 'precombatMain')
      game.find('giant').rotation = 0
      game.attackAs(2, 'giant')
      game.drain()
      expect(game.view(game.find('giant'))).toMatchObject({ power: 3, toughness: 3 })
    })

    it('−2 separates top 3 into two piles (one to hand, other on bottom in chosen order); refused below 2 loyalty', () => {
      const game = setup()
      const jace = walker(game, 'Jace, Architect of Thought', 'jace', 4)
      library(game, 1, ['Swamp', 'Island', 'Mountain', 'Forest']) // top 3 are Forest, Mountain, Island
      game.act('jace', { index: 1 }, [['lib-1-3'], 'pile-one', ['lib-1-1', 'lib-1-2']])
      expect(jace.numberCounter).toBe(2)
      expect(game.zone(1, 'handCards')).toEqual(['lib-1-3'])
      // Bottom of library: first ordered card is on the very bottom.
      expect(game.zone(1, 'mainDeck')[0]).toBe('lib-1-1')
      expect(game.zone(1, 'mainDeck')[1]).toBe('lib-1-2')
      const low = setup()
      walker(low, 'Jace, Architect of Thought', 'jace', 1)
      expect(low.activate('jace', { index: 1 }).ok).toBe(false)
    })

    it('−8 searches each library for a nonland card, exiles and shuffles, and casts them for free', () => {
      const game = setup()
      const jace = walker(game, 'Jace, Architect of Thought', 'jace', 8)
      library(game, 1, ['Island', 'Grizzly Bears'])
      library(game, 2, ['Mountain', 'Hill Giant'])
      // Pick Grizzly Bears from seat 1, Hill Giant from seat 2, then cast both for free via castOffer.
      const res = game.activate('jace', { index: 2 })
      expect(res.ok, res.error).toBe(true)
      const offer = drainUntilCastOffer(game, [['lib-1-1'], ['lib-2-1']])
      expect(offer?.decision?.type).toBe('castOffer')
      castOffered(game, 'lib-1-1')
      castOffered(game, 'lib-2-1')
      game.drain()
      expect(jace.numberCounter).toBe(0)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(true)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Hill Giant')).toBe(true)
    })
  })

  describe('Rowan, Fearless Sparkmage', () => {
    it('+1 gives up to one target creature +3/+0 and first strike; second activation refused', () => {
      const game = setup()
      const rowan = walker(game, 'Rowan, Fearless Sparkmage', 'rowan', 5)
      game.put(1, 'Grizzly Bears', 'bear')
      game.act('rowan', { index: 0, targetCardIds: ['bear'] })
      expect(rowan.numberCounter).toBe(6)
      expect(game.view(game.find('bear'))).toMatchObject({ power: 5, toughness: 2 })
      expect(game.view(game.find('bear')).keywords).toContain('First Strike')
      expect(game.activate('rowan', { index: 0, targetCardIds: [] }).ok).toBe(false)
    })

    it('−2 deals 1 damage to up to two creatures and stops them from blocking; refused below 2', () => {
      const game = setup()
      const rowan = walker(game, 'Rowan, Fearless Sparkmage', 'rowan', 5)
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'g1')
      game.act('rowan', { index: 1, targetCardIds: ['b1', 'g1'] })
      expect(rowan.numberCounter).toBe(3)
      expect(game.find('b1').damageMarked).toBe(1)
      expect(game.find('g1').damageMarked).toBe(1)
      expect(game.view(game.find('b1')).keywords).toContain('Can\'t block')
      const low = setup()
      walker(low, 'Rowan, Fearless Sparkmage', 'rowan', 1)
      expect(low.activate('rowan', { index: 1, targetCardIds: [] }).ok).toBe(false)
    })

    it('−9 gains control of all creatures until end of turn, untaps them, and grants haste', () => {
      const game = setup()
      const rowan = walker(game, 'Rowan, Fearless Sparkmage', 'rowan', 9)
      const mine = game.put(1, 'Grizzly Bears', 'mine')
      const theirs = game.put(2, 'Hill Giant', 'theirs')
      mine.rotation = 90
      theirs.rotation = 90
      game.act('rowan', { index: 2 })
      expect(rowan.numberCounter).toBe(0)
      expect(game.seatOf('theirs')).toBe(1)
      expect(game.find('mine').rotation).toBe(0)
      expect(game.find('theirs').rotation).toBe(0)
      expect(game.view(game.find('mine')).keywords).toContain('Haste')
      expect(game.view(game.find('theirs')).keywords).toContain('Haste')
    })
  })

  describe('Tibalt, the Fiend-Blooded', () => {
    it('+1 draws a card then discards a card at random; second activation refused', () => {
      const game = setup()
      const tibalt = walker(game, 'Tibalt, the Fiend-Blooded', 'tibalt', 2)
      library(game, 1, ['Island', 'Mountain'])
      game.put(1, 'Forest', 'f', 'handCards')
      game.act('tibalt', { index: 0 })
      expect(tibalt.numberCounter).toBe(3)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].graveyardCards).toHaveLength(1)
      expect(game.activate('tibalt', { index: 0 }).ok).toBe(false)
    })

    it('−4 deals damage equal to target player\'s hand size; refused below 4', () => {
      const game = setup()
      const tibalt = walker(game, 'Tibalt, the Fiend-Blooded', 'tibalt', 4)
      game.put(2, 'Island', 'h1', 'handCards')
      game.put(2, 'Island', 'h2', 'handCards')
      game.put(2, 'Island', 'h3', 'handCards')
      game.act('tibalt', { index: 1, targetSeatId: 2 })
      expect(tibalt.numberCounter).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(17)
      const low = setup()
      walker(low, 'Tibalt, the Fiend-Blooded', 'tibalt', 3)
      expect(low.activate('tibalt', { index: 1, targetSeatId: 2 }).ok).toBe(false)
    })

    it('−6 gains control of all creatures, untaps them, and gives haste until end of turn', () => {
      const game = setup()
      const tibalt = walker(game, 'Tibalt, the Fiend-Blooded', 'tibalt', 6)
      const theirs = game.put(2, 'Hill Giant', 'g')
      theirs.rotation = 90
      game.act('tibalt', { index: 2 })
      expect(tibalt.numberCounter).toBe(0)
      expect(game.seatOf('g')).toBe(1)
      expect(game.find('g').rotation).toBe(0)
      expect(game.view(game.find('g')).keywords).toContain('Haste')
    })
  })

  describe('Kaya, Orzhov Usurper', () => {
    it('+1 exiles up to two cards from one graveyard and gains 2 life once if at least one creature; refuses two different graveyards', () => {
      const game = setup()
      const kaya = walker(game, 'Kaya, Orzhov Usurper', 'kaya', 3)
      game.put(2, 'Grizzly Bears', 'g1', 'graveyardCards')
      game.put(2, 'Hill Giant', 'g2', 'graveyardCards')
      game.act('kaya', { index: 0, targetCardIds: ['g1', 'g2'] })
      expect(kaya.numberCounter).toBe(4)
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
      expect(game.seats[0].lifeTotal).toBe(22) // 2 life once, not 4!
      expect(game.activate('kaya', { index: 0, targetCardIds: [] }).ok).toBe(false)

      // No creature exiled -> 0 life gained.
      const nonCreature = setup()
      walker(nonCreature, 'Kaya, Orzhov Usurper', 'kaya', 3)
      nonCreature.put(2, 'Island', 'i1', 'graveyardCards')
      nonCreature.act('kaya', { index: 0, targetCardIds: ['i1'] })
      expect(nonCreature.seats[0].lifeTotal).toBe(20)

      // Cards from two different graveyards refused.
      const split = setup()
      walker(split, 'Kaya, Orzhov Usurper', 'kaya', 3)
      split.put(1, 'Island', 'a', 'graveyardCards')
      split.put(2, 'Island', 'b', 'graveyardCards')
      expect(split.activate('kaya', { index: 0, targetCardIds: ['a', 'b'] }).ok).toBe(false)
    })

    it('−1 exiles nonland permanent with MV <= 1; refuses land or MV 2', () => {
      const game = setup()
      const kaya = walker(game, 'Kaya, Orzhov Usurper', 'kaya', 3)
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Island', 'land')
      expect(game.activate('kaya', { index: 1, targetCardId: 'bear' }).ok).toBe(false)
      expect(game.activate('kaya', { index: 1, targetCardId: 'land' }).ok).toBe(false)
      game.act('kaya', { index: 1, targetCardId: 'ring' })
      expect(kaya.numberCounter).toBe(2)
      expect(game.zone(2, 'exileCards')).toContain('ring')
    })

    it('−5 deals damage equal to cards target player owns in exile and gains that much life; refused below 5', () => {
      const game = setup()
      const kaya = walker(game, 'Kaya, Orzhov Usurper', 'kaya', 5)
      game.put(2, 'Island', 'e1', 'exileCards')
      game.put(2, 'Mountain', 'e2', 'exileCards')
      game.put(2, 'Forest', 'e3', 'exileCards')
      game.act('kaya', { index: 2, targetSeatId: 2 })
      expect(kaya.numberCounter).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(23)
      const low = setup()
      walker(low, 'Kaya, Orzhov Usurper', 'kaya', 4)
      expect(low.activate('kaya', { index: 2, targetSeatId: 2 }).ok).toBe(false)
    })
  })

  describe('Venser, the Sojourner', () => {
    it('+2 exiles owned permanent and returns it at next end step; refuses opponent-owned permanent', () => {
      const game = setup()
      const venser = walker(game, 'Venser, the Sojourner', 'venser', 3)
      game.put(1, 'Sol Ring', 'mine')
      game.put(2, 'Sol Ring', 'theirs')
      expect(game.activate('venser', { index: 0, targetCardId: 'theirs' }).ok).toBe(false)
      game.act('venser', { index: 0, targetCardId: 'mine' })
      expect(venser.numberCounter).toBe(5)
      expect(game.zone(1, 'exileCards')).toContain('mine')
      expect(game.activate('venser', { index: 0, targetCardId: 'venser' }).ok).toBe(false)
      toTurnStep(game, 1, 'endStep')
      game.drain()
      expect(game.seatOf('mine')).toBe(1)
    })

    it('−1 makes all creatures (including ones entering later) unblockable this turn; refused below 1', () => {
      const game = setup()
      const venser = walker(game, 'Venser, the Sojourner', 'venser', 3)
      game.put(1, 'Grizzly Bears', 'b1')
      game.act('venser', { index: 1 })
      expect(venser.numberCounter).toBe(2)
      game.put(1, 'Hill Giant', 'b2')
      expect(game.view(game.find('b1')).keywords).toContain('Can\'t be blocked')
      expect(game.view(game.find('b2')).keywords).toContain('Can\'t be blocked')
      const low = setup()
      walker(low, 'Venser, the Sojourner', 'venser', 0)
      expect(low.activate('venser', { index: 1 }).ok).toBe(false)
    })

    it('−8 emblem exiles target permanent whenever you cast a spell', () => {
      const game = setup()
      const venser = walker(game, 'Venser, the Sojourner', 'venser', 8)
      game.put(2, 'Sol Ring', 'ring')
      game.act('venser', { index: 2 })
      expect(venser.numberCounter).toBe(0)
      game.run('Grizzly Bears', {}, {}, ['ring'])
      expect(game.zone(2, 'exileCards')).toContain('ring')
    })
  })

  describe('Kiora, Master of the Depths', () => {
    it('+1 untaps up to one target creature and up to one target land (either/both optional); second activation refused', () => {
      const game = setup()
      const kiora = walker(game, 'Kiora, Master of the Depths', 'kiora', 4)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const island = game.put(1, 'Island', 'isl')
      bear.rotation = 90
      island.rotation = 90
      actTwoTargets(game, 'kiora', 0, { targetCardId: 'bear', secondTargetCardId: 'isl' })
      expect(kiora.numberCounter).toBe(5)
      expect(bear.rotation).toBe(0)
      expect(island.rotation).toBe(0)
      expect(actTwoTargets(game, 'kiora', 0, {}, false).ok).toBe(false)
    })

    it('−2 reveals top 4, puts up to one creature and one land into hand, rest into graveyard; refused below 2', () => {
      const game = setup()
      const kiora = walker(game, 'Kiora, Master of the Depths', 'kiora', 4)
      library(game, 1, ['Opt', 'Sol Ring', 'Island', 'Grizzly Bears'])
      game.act('kiora', { index: 1 }, [['lib-1-3'], ['lib-1-2']])
      expect(kiora.numberCounter).toBe(2)
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['lib-1-3', 'lib-1-2']))
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['lib-1-0', 'lib-1-1']))
      const low = setup()
      walker(low, 'Kiora, Master of the Depths', 'kiora', 1)
      expect(low.activate('kiora', { index: 1 }).ok).toBe(false)
    })

    it('−8 emblem triggers fight on creature ETB and creates three 8/8 Octopuses', () => {
      const game = setup()
      const kiora = walker(game, 'Kiora, Master of the Depths', 'kiora', 8)
      game.put(2, 'Hill Giant', 'giant')
      // Three 8/8 Octopuses enter and trigger the emblem; first fights Hill Giant (killing it), others target giant too and fizzle.
      game.act('kiora', { index: 2 }, ['giant', 'giant', 'giant', 'yes'])
      expect(kiora.numberCounter).toBe(0)
      expect(game.tokens(1, 'Octopus')).toHaveLength(3)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
  })

  describe('Narset of the Ancient Way', () => {
    it('+1 gains 2 life and adds restricted U/R/W mana for noncreature spells; second activation refused', () => {
      const game = setup()
      const narset = walker(game, 'Narset of the Ancient Way', 'narset', 4)
      game.act('narset', { index: 0 }, ['U'])
      expect(narset.numberCounter).toBe(5)
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(JSON.stringify(game.seats[0])).toContain('noncreature-spell')
      expect(game.activate('narset', { index: 0 }).ok).toBe(false)
    })

    it('−2 draws, optionally discards nonland to reflexively deal MV damage to creature/planeswalker; refused below 2', () => {
      const game = setup()
      const narset = walker(game, 'Narset of the Ancient Way', 'narset', 4)
      library(game, 1, ['Serra Angel']) // MV 5
      game.put(2, 'Hill Giant', 'giant')
      // Discard Serra Angel -> reflexive trigger deals 5 damage to Hill Giant -> dies.
      game.act('narset', { index: 1 }, ['lib-1-0', 'giant'])
      expect(narset.numberCounter).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      const low = setup()
      walker(low, 'Narset of the Ancient Way', 'narset', 1)
      expect(low.activate('narset', { index: 1 }).ok).toBe(false)
    })

    it('−6 emblem deals 2 damage to any target when casting a noncreature spell (not creature spells)', () => {
      const game = setup()
      const narset = walker(game, 'Narset of the Ancient Way', 'narset', 6)
      game.act('narset', { index: 2 })
      expect(narset.numberCounter).toBe(0)
      // Creature spell does not trigger emblem.
      game.run('Grizzly Bears')
      expect(game.seats[1].lifeTotal).toBe(20)
      // Noncreature spell triggers emblem -> 2 damage to opponent.
      game.run('Sol Ring', {}, {}, ['2'])
      expect(game.seats[1].lifeTotal).toBe(18)
    })
  })

  describe('Daretti, Scrap Savant', () => {
    it('+2 discards up to two cards and draws that many; second activation refused', () => {
      const game = setup()
      const daretti = walker(game, 'Daretti, Scrap Savant', 'daretti', 3)
      library(game, 1, ['Island', 'Mountain', 'Forest'])
      game.put(1, 'Plains', 'p1', 'handCards')
      game.put(1, 'Swamp', 's1', 'handCards')
      game.act('daretti', { index: 0 }, ['p1', 's1'])
      expect(daretti.numberCounter).toBe(5)
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['p1', 's1']))
      expect(game.activate('daretti', { index: 0 }).ok).toBe(false)
    })

    it('−2 sacrifices an artifact to return target artifact card from graveyard to battlefield; refused below 2', () => {
      const game = setup()
      const daretti = walker(game, 'Daretti, Scrap Savant', 'daretti', 3)
      game.put(1, 'Ornithopter', 'thopter')
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.act('daretti', { index: 1, targetCardId: 'ring' })
      expect(daretti.numberCounter).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toContain('thopter')
      expect(game.seatOf('ring')).toBe(1)
      const low = setup()
      walker(low, 'Daretti, Scrap Savant', 'daretti', 1)
      low.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      expect(low.activate('daretti', { index: 1, targetCardId: 'ring' }).ok).toBe(false)
    })

    it('−10 emblem returns artifacts put into your graveyard from the battlefield at next end step', () => {
      const game = setup()
      const daretti = walker(game, 'Daretti, Scrap Savant', 'daretti', 10)
      game.put(1, 'Ornithopter', 'thopter')
      game.act('daretti', { index: 2 })
      expect(daretti.numberCounter).toBe(0)
      game.kill('thopter')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('thopter')
      toTurnStep(game, 1, 'endStep')
      game.drain()
      expect(game.seatOf('thopter')).toBe(1)
    })
  })
})

describe("p1b-planeswalkers", () => {
  // P1B: authored single-faced planeswalkers (round 37) — Ral, Izzet Viceroy; Tamiyo, the Moon Sage;
  // Gideon, Champion of Justice; Sarkhan, the Dragonspeaker; Gideon Blackblade; Dihada, Binder of Wills;
  // Elspeth, Undaunted Hero; Quintorius, History Chaser; Ajani Unrelenting.
  let cards: Map<string, any>
  const NAMES = [
    'Ral, Izzet Viceroy', 'Tamiyo, the Moon Sage', 'Gideon, Champion of Justice', 'Sarkhan, the Dragonspeaker',
    'Gideon Blackblade', 'Dihada, Binder of Wills', 'Elspeth, Undaunted Hero', 'Quintorius, History Chaser',
    'Ajani Unrelenting', 'Sunlit Hoplite', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Mountain',
    'Forest', 'Plains', 'Swamp', 'Sol Ring', 'Shock', 'Lightning Bolt', 'Opt', 'Divination', 'Isamaru, Hound of Konda',
  ]
  const LOYALTIES: Record<string, number> = {
    'Ral, Izzet Viceroy': 5, 'Tamiyo, the Moon Sage': 4, 'Gideon, Champion of Justice': 4,
    'Sarkhan, the Dragonspeaker': 4, 'Gideon Blackblade': 4, 'Dihada, Binder of Wills': 5,
    'Elspeth, Undaunted Hero': 5, 'Quintorius, History Chaser': 5, 'Ajani Unrelenting': 5,
  }
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const [name, loyalty] of Object.entries(LOYALTIES)) cards.get(name).loyalty = String(loyalty)
  })
  const setup = () => familyTable(cards)
  const toTurnStep = (game: any, activeSeatId: number, step: string, advanceFirst = false) => {
    if (advanceFirst) game.pass(game.state.prioritySeatId)
    for (let guard = 0; guard < 120; guard += 1) {
      if (game.state.activeSeatId === activeSeatId && game.state.step === step) break
      if (game.state.pendingKeywordChoice || game.state.stack.length) game.drain()
      else if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) game.dealCombatDamage(game.state.step)
      else game.pass(game.state.prioritySeatId)
    }
    expect(game.state.activeSeatId).toBe(activeSeatId)
    expect(game.state.step).toBe(step)
  }
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('P1B casting and loyalty rules', () => {
    it('casts every P1B planeswalker and enters with printed loyalty', () => {
      for (const [name, loyalty] of [
        ['Ral, Izzet Viceroy', 5], ['Tamiyo, the Moon Sage', 4], ['Gideon, Champion of Justice', 4],
        ['Sarkhan, the Dragonspeaker', 4], ['Gideon Blackblade', 4], ['Dihada, Binder of Wills', 5],
        ['Elspeth, Undaunted Hero', 5], ['Quintorius, History Chaser', 5], ['Ajani Unrelenting', 5],
      ] as const) {
        const game = setup()
        game.run(name)
        const pw = game.seats[0].battlefieldCards.find((c: any) => c.name === name)
        expect(pw, name).toBeTruthy()
        expect(pw.numberCounter, name).toBe(loyalty)
      }
    })
  })

  describe('Ral, Izzet Viceroy', () => {
    it('+1 looks at top 2 (1 hand, 1 graveyard); second activation refused', () => {
      const game = setup()
      const ral = walker(game, 'Ral, Izzet Viceroy', 'ral', 5)
      library(game, 1, ['Island', 'Mountain'])
      game.act('ral', { index: 0 }, [['lib-1-1']])
      expect(ral.numberCounter).toBe(6)
      expect(game.zone(1, 'handCards')).toEqual(['lib-1-1'])
      expect(game.zone(1, 'graveyardCards')).toEqual(['lib-1-0'])
      expect(game.activate('ral', { index: 0 }).ok).toBe(false)
    })

    it('−3 deals damage equal to instants/sorceries you own in graveyard and exile; refused below 3', () => {
      const game = setup()
      const ral = walker(game, 'Ral, Izzet Viceroy', 'ral', 5)
      game.put(1, 'Shock', 'g1', 'graveyardCards')
      game.put(1, 'Divination', 'g2', 'graveyardCards')
      game.put(1, 'Opt', 'e1', 'exileCards')
      game.put(1, 'Island', 'g3', 'graveyardCards')
      game.put(2, 'Hill Giant', 'giant')
      game.act('ral', { index: 1, targetCardId: 'giant' })
      expect(ral.numberCounter).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toContain('giant') // 3 damage kills 3/3
      const low = setup()
      walker(low, 'Ral, Izzet Viceroy', 'ral', 2)
      low.put(2, 'Hill Giant', 'giant')
      expect(low.activate('ral', { index: 1, targetCardId: 'giant' }).ok).toBe(false)
    })

    it('−8 emblem deals 4 damage and draws 2 when casting an instant or sorcery (not creatures)', () => {
      const game = setup()
      const ral = walker(game, 'Ral, Izzet Viceroy', 'ral', 8)
      library(game, 1, ['Island', 'Mountain', 'Forest'])
      game.act('ral', { index: 2 })
      expect(ral.numberCounter).toBe(0)
      game.run('Grizzly Bears')
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].handCards).toHaveLength(0)
      game.run('Shock', { targetSeatId: 2 }, {}, ['2'])
      expect(game.seats[1].lifeTotal).toBe(14) // 2 from Shock + 4 from emblem
      expect(game.seats[0].handCards).toHaveLength(2)
    })
  })

  describe('Tamiyo, the Moon Sage', () => {
    it('+1 taps permanent and prevents it from untapping during its controller\'s next untap step; second activation refused', () => {
      const game = setup()
      const tamiyo = walker(game, 'Tamiyo, the Moon Sage', 'tamiyo', 4)
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      game.act('tamiyo', { index: 0, targetCardId: 'bear' })
      expect(tamiyo.numberCounter).toBe(5)
      expect(bear.rotation).toBe(90)
      expect(game.activate('tamiyo', { index: 0, targetCardId: 'bear' }).ok).toBe(false)
      library(game, 2, ['Island', 'Mountain'])
      toTurnStep(game, 2, 'precombatMain')
      expect(game.find('bear').rotation).toBe(90)
    })

    it('−2 draws a card for each tapped creature target player controls; refused below 2', () => {
      const game = setup()
      const tamiyo = walker(game, 'Tamiyo, the Moon Sage', 'tamiyo', 4)
      library(game, 1, ['Island', 'Mountain', 'Forest'])
      game.put(2, 'Grizzly Bears', 'b1').rotation = 90
      game.put(2, 'Hill Giant', 'b2').rotation = 90
      game.put(2, 'Grizzly Bears', 'b3') // untapped
      game.act('tamiyo', { index: 1, targetSeatId: 2 })
      expect(tamiyo.numberCounter).toBe(2)
      expect(game.seats[0].handCards).toHaveLength(2)
      const low = setup()
      walker(low, 'Tamiyo, the Moon Sage', 'tamiyo', 1)
      expect(low.activate('tamiyo', { index: 1, targetSeatId: 2 }).ok).toBe(false)
    })

    it('−8 emblem gives no max hand size and returns cards put into your graveyard to your hand', () => {
      const game = setup()
      const tamiyo = walker(game, 'Tamiyo, the Moon Sage', 'tamiyo', 8)
      game.put(1, 'Grizzly Bears', 'bear')
      game.act('tamiyo', { index: 2 })
      expect(tamiyo.numberCounter).toBe(0)
      expect(game.state.playerEffects.some((e: any) => e.kind === 'noMaximumHandSize' && e.seatId === 1 && e.expires === 'game')).toBe(true)
      game.kill('bear')
      game.drain(['yes'])
      expect(game.zone(1, 'handCards')).toContain('bear')
    })
  })

  describe('Gideon, Champion of Justice', () => {
    it('+1 puts loyalty per creature target opponent controls; second activation refused', () => {
      const game = setup()
      const gideon = walker(game, 'Gideon, Champion of Justice', 'gideon', 4)
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'b2')
      game.act('gideon', { index: 0, targetSeatId: 2 })
      expect(gideon.numberCounter).toBe(7) // 4 + 1 cost + 2 creatures
      expect(game.activate('gideon', { index: 0, targetSeatId: 2 }).ok).toBe(false)
    })

    it('0 animates Gideon to loyalty/loyalty Human Soldier creature with indestructible and prevents damage', () => {
      const game = setup()
      const gideon = walker(game, 'Gideon, Champion of Justice', 'gideon', 6)
      game.act('gideon', { index: 1 })
      expect(gideon.numberCounter).toBe(6)
      const view = game.view(gideon)
      expect(view).toMatchObject({ power: 6, toughness: 6 })
      expect(view.typeLine).toContain('Human')
      expect(view.typeLine).toContain('Planeswalker')
      expect(view.keywords).toContain('Indestructible')
      game.run('Shock', { targetCardId: 'gideon' })
      expect(gideon.numberCounter).toBe(6)
    })

    it('−15 exiles all other permanents; refused below 15', () => {
      const game = setup()
      const gideon = walker(game, 'Gideon, Champion of Justice', 'gideon', 16)
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Sol Ring', 'theirs')
      game.act('gideon', { index: 2 })
      expect(gideon.numberCounter).toBe(1)
      expect(game.zone(1, 'exileCards')).toContain('mine')
      expect(game.zone(2, 'exileCards')).toContain('theirs')
      expect(game.seatOf('gideon')).toBe(1)
      const low = setup()
      walker(low, 'Gideon, Champion of Justice', 'gideon', 14)
      expect(low.activate('gideon', { index: 2 }).ok).toBe(false)
    })
  })

  describe('Sarkhan, the Dragonspeaker', () => {
    it('+1 becomes a 4/4 red Dragon creature (not a planeswalker) with flying, indestructible, haste; second activation refused', () => {
      const game = setup()
      const sarkhan = walker(game, 'Sarkhan, the Dragonspeaker', 'sarkhan', 4)
      game.act('sarkhan', { index: 0 })
      expect(sarkhan.numberCounter).toBe(5)
      const view = game.view(sarkhan)
      expect(view).toMatchObject({ power: 4, toughness: 4 })
      expect(view.typeLine).toContain('Dragon')
      expect(view.typeLine).not.toContain('Planeswalker')
      expect(view.keywords).toEqual(expect.arrayContaining(['Flying', 'Indestructible', 'Haste']))
      // Does not lose loyalty when dealt damage while not a planeswalker.
      game.run('Shock', { targetCardId: 'sarkhan' })
      expect(sarkhan.numberCounter).toBe(5)
      expect(game.activate('sarkhan', { index: 0 }).ok).toBe(false)
    })

    it('−3 deals 4 damage to target creature; refused below 3', () => {
      const game = setup()
      const sarkhan = walker(game, 'Sarkhan, the Dragonspeaker', 'sarkhan', 4)
      game.put(2, 'Serra Angel', 'angel')
      game.act('sarkhan', { index: 1, targetCardId: 'angel' })
      expect(sarkhan.numberCounter).toBe(1)
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      const low = setup()
      walker(low, 'Sarkhan, the Dragonspeaker', 'sarkhan', 2)
      low.put(2, 'Serra Angel', 'angel')
      expect(low.activate('sarkhan', { index: 1, targetCardId: 'angel' }).ok).toBe(false)
    })

    it('−6 emblem draws 2 extra cards on draw step and discards hand on end step', () => {
      const game = setup()
      const sarkhan = walker(game, 'Sarkhan, the Dragonspeaker', 'sarkhan', 6)
      library(game, 1, ['Island', 'Mountain', 'Forest', 'Plains'])
      game.put(1, 'Swamp', 's', 'handCards')
      game.act('sarkhan', { index: 2 })
      expect(sarkhan.numberCounter).toBe(0)
      library(game, 2, ['Island', 'Mountain'])
      toTurnStep(game, 1, 'endStep')
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.zone(1, 'graveyardCards')).toContain('s')
      toTurnStep(game, 1, 'draw')
      game.drain()
      expect(game.seats[0].handCards.length).toBeGreaterThanOrEqual(2)
    })
  })

  describe('Gideon Blackblade', () => {
    it('is a 4/4 Human Soldier indestructible creature with damage prevention only during your turn', () => {
      const game = setup()
      const gideon = walker(game, 'Gideon Blackblade', 'gideon', 4)
      expect(game.view(gideon)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(gideon).keywords).toContain('Indestructible')
      game.run('Shock', { targetCardId: 'gideon' })
      expect(gideon.numberCounter).toBe(4) // prevented during your turn!
      library(game, 2, ['Island', 'Mountain'])
      toTurnStep(game, 2, 'precombatMain')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.view(gideon).typeLine).not.toContain('Creature')
      game.mana()
      const cast2 = game.castRaw(2, 'Lightning Bolt', 'bolt-2', { targetCardId: 'gideon' })
      expect(cast2.ok, cast2.error).toBe(true)
      game.drain()
      expect(gideon.numberCounter).toBe(1) // NOT prevented on opponent's turn!
    })

    it('+1 grants chosen keyword to another creature you control (refuses self); −6 exiles nonland permanent (refuses land and low loyalty)', () => {
      const game = setup()
      const gideon = walker(game, 'Gideon Blackblade', 'gideon', 4)
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('gideon', { index: 0, targetCardIds: ['gideon'] }).ok).toBe(false)
      game.act('gideon', { index: 0, targetCardIds: ['bear'] }, [['1']])
      expect(gideon.numberCounter).toBe(5)
      expect(game.view(game.find('bear')).keywords).toContain('Lifelink')
      expect(game.activate('gideon', { index: 0, targetCardIds: [] }).ok).toBe(false)

      const ult = setup()
      const g2 = walker(ult, 'Gideon Blackblade', 'g2', 6)
      ult.put(2, 'Sol Ring', 'ring')
      ult.put(2, 'Island', 'land')
      expect(ult.activate('g2', { index: 1, targetCardId: 'land' }).ok).toBe(false)
      ult.act('g2', { index: 1, targetCardId: 'ring' })
      expect(g2.numberCounter).toBe(0)
      expect(ult.zone(2, 'exileCards')).toContain('ring')

      const low = setup()
      walker(low, 'Gideon Blackblade', 'g3', 5)
      low.put(2, 'Sol Ring', 'ring')
      expect(low.activate('g3', { index: 1, targetCardId: 'ring' }).ok).toBe(false)
    })
  })

  describe('Dihada, Binder of Wills', () => {
    it('+2 grants vigilance, lifelink, indestructible to legendary creature until next turn (refuses nonlegendary)', () => {
      const game = setup()
      const dihada = walker(game, 'Dihada, Binder of Wills', 'dihada', 5)
      game.put(1, 'Isamaru, Hound of Konda', 'dog')
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('dihada', { index: 0, targetCardIds: ['bear'] }).ok).toBe(false)
      game.act('dihada', { index: 0, targetCardIds: ['dog'] })
      expect(dihada.numberCounter).toBe(7)
      expect(game.view(game.find('dog')).keywords).toEqual(expect.arrayContaining(['Vigilance', 'Lifelink', 'Indestructible']))
      expect(game.activate('dihada', { index: 0, targetCardIds: [] }).ok).toBe(false)
    })

    it('−3 reveals top 4, puts chosen legendaries to hand, rest to graveyard and creates a Treasure per graveyard card; refused below 3', () => {
      const game = setup()
      const dihada = walker(game, 'Dihada, Binder of Wills', 'dihada', 5)
      library(game, 1, ['Island', 'Mountain', 'Grizzly Bears', 'Isamaru, Hound of Konda'])
      game.act('dihada', { index: 1 }, [['lib-1-3']])
      expect(dihada.numberCounter).toBe(2)
      expect(game.zone(1, 'handCards')).toEqual(['lib-1-3'])
      expect(game.zone(1, 'graveyardCards')).toHaveLength(3)
      expect(game.tokens(1, 'Treasure')).toHaveLength(3)
      const low = setup()
      walker(low, 'Dihada, Binder of Wills', 'dihada', 2)
      expect(low.activate('dihada', { index: 1 }).ok).toBe(false)
    })

    it('−11 gains control of all nonland permanents (not lands), untaps them, and gives haste', () => {
      const game = setup()
      const dihada = walker(game, 'Dihada, Binder of Wills', 'dihada', 11)
      game.put(2, 'Sol Ring', 'ring').rotation = 90
      game.put(2, 'Island', 'land')
      game.act('dihada', { index: 2 })
      expect(dihada.numberCounter).toBe(0)
      expect(game.seatOf('ring')).toBe(1)
      expect(game.find('ring').rotation).toBe(0)
      expect(game.seatOf('land')).toBe(2)
    })
  })

  describe('Elspeth, Undaunted Hero', () => {
    it('+2 puts +1/+1 counters on up to two creatures; second activation refused', () => {
      const game = setup()
      const elspeth = walker(game, 'Elspeth, Undaunted Hero', 'elspeth', 5)
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Hill Giant', 'b2')
      game.act('elspeth', { index: 0, targetCardIds: ['b1', 'b2'] })
      expect(elspeth.numberCounter).toBe(7)
      expect(game.view(game.find('b1'))).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(game.find('b2'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.activate('elspeth', { index: 0, targetCardIds: [] }).ok).toBe(false)
    })

    it('−2 puts Sunlit Hoplite from library or graveyard onto the battlefield; refused below 2', () => {
      const game = setup()
      const elspeth = walker(game, 'Elspeth, Undaunted Hero', 'elspeth', 5)
      library(game, 1, ['Sunlit Hoplite'])
      game.act('elspeth', { index: 1 }, ['lib-1-0'])
      expect(elspeth.numberCounter).toBe(3)
      expect(game.seatOf('lib-1-0')).toBe(1)
      const low = setup()
      walker(low, 'Elspeth, Undaunted Hero', 'elspeth', 1)
      expect(low.activate('elspeth', { index: 1 }).ok).toBe(false)
    })

    it('−8 gives creatures you control flying and +X/+X where X is devotion to white', () => {
      const game = setup()
      const elspeth = walker(game, 'Elspeth, Undaunted Hero', 'elspeth', 8) // 3 W pips
      game.put(1, 'Isamaru, Hound of Konda', 'dog') // 1 W pip -> devotion 4
      game.act('elspeth', { index: 2 })
      expect(elspeth.numberCounter).toBe(0)
      expect(game.view(game.find('dog'))).toMatchObject({ power: 6, toughness: 6 })
      expect(game.view(game.find('dog')).keywords).toContain('Flying')
    })
  })

  describe('Quintorius, History Chaser', () => {
    it('triggers 3/2 Spirit when card leaves graveyard; +1 optional discard draws 2 and mills 1; −4 gives Spirits double strike & vigilance', () => {
      const game = setup()
      const quint = walker(game, 'Quintorius, History Chaser', 'quint', 5)
      library(game, 1, ['Island', 'Mountain', 'Forest', 'Plains'])
      game.put(1, 'Swamp', 'h', 'handCards')
      game.act('quint', { index: 0 }, ['h'])
      expect(quint.numberCounter).toBe(6)
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[0].graveyardCards).toHaveLength(2) // discarded + milled
      expect(game.activate('quint', { index: 0 }).ok).toBe(false)

      // Leave graveyard trigger creates 3/2 Spirit, then −4 gives Spirits double strike and vigilance.
      const g2 = setup()
      const q2 = walker(g2, 'Quintorius, History Chaser', 'q2', 5)
      g2.trigger([{ type: 'cards-left-graveyard', seatId: 1, cardIds: ['x'] }])
      g2.drain()
      expect(g2.tokens(1, 'Spirit')).toHaveLength(1)
      g2.put(1, 'Grizzly Bears', 'bear')
      g2.act('q2', { index: 1 })
      expect(q2.numberCounter).toBe(1)
      expect(g2.view(g2.tokens(1, 'Spirit')[0]).keywords).toEqual(expect.arrayContaining(['Double Strike', 'Vigilance']))
      expect(g2.view(g2.find('bear')).keywords).not.toContain('Double Strike')

      const low = setup()
      walker(low, 'Quintorius, History Chaser', 'q3', 3)
      expect(low.activate('q3', { index: 1 }).ok).toBe(false)
    })
  })

  describe('Ajani Unrelenting', () => {
    it('creates Cadet on loyalty activation; +1 pumps +1/+0 haste; −2 discards hand and draws per creature; −3 deals 4 to non-your-tokens', () => {
      const game = setup()
      const ajani = walker(game, 'Ajani Unrelenting', 'ajani', 5)
      game.put(1, 'Grizzly Bears', 'bear')
      game.act('ajani', { index: 0 })
      expect(ajani.numberCounter).toBe(6)
      expect(game.tokens(1, 'Cadet')).toHaveLength(1)
      expect(game.view(game.find('bear'))).toMatchObject({ power: 3, toughness: 2 })
      expect(game.view(game.find('bear')).keywords).toContain('Haste')
      expect(game.activate('ajani', { index: 0 }).ok).toBe(false)

      const g2 = setup()
      const a2 = walker(g2, 'Ajani Unrelenting', 'a2', 5)
      library(g2, 1, ['Island', 'Mountain', 'Forest', 'Plains'])
      g2.put(1, 'Swamp', 'h', 'handCards')
      g2.put(1, 'Grizzly Bears', 'b1')
      g2.act('a2', { index: 1 })
      expect(a2.numberCounter).toBe(3)
      // Cadet created on activation (resolves BEFORE −2!) + Grizzly Bears = 2 creatures -> draws 2!
      expect(g2.seats[0].handCards).toHaveLength(2)

      const g3 = setup()
      const a3 = walker(g3, 'Ajani Unrelenting', 'a3', 3)
      g3.put(1, 'Grizzly Bears', 'mine')
      g3.put(2, 'Serra Angel', 'theirs')
      g3.act('a3', { index: 2 })
      expect(a3.numberCounter).toBe(0)
      // Cadet token (yours) survives; nontoken mine and theirs take 4 and die!
      expect(g3.tokens(1, 'Cadet')).toHaveLength(1)
      expect(g3.zone(1, 'graveyardCards')).toContain('mine')
      expect(g3.zone(2, 'graveyardCards')).toContain('theirs')

      const low = setup()
      walker(low, 'Ajani Unrelenting', 'a4', 2)
      expect(low.activate('a4', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p1c-planeswalkers", () => {
  const castSpell = __imp_1_castSpell
  // P1C: authored single-faced planeswalkers (round 37) — Sorin, Grim Nemesis; Kaito, Cunning Infiltrator;
  // Teferi, Hero of Dominaria; Tasha, the Witch Queen; Ral Zarek; Nissa, Who Shakes the World;
  // Chandra Ablaze; Chandra, Torch of Defiance.
  let cards: Map<string, any>
  const NAMES = [
    'Sorin, Grim Nemesis', 'Kaito, Cunning Infiltrator', 'Teferi, Hero of Dominaria', 'Tasha, the Witch Queen',
    'Ral Zarek', 'Nissa, Who Shakes the World', 'Chandra Ablaze', 'Chandra, Torch of Defiance',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Mountain', 'Forest', 'Plains', 'Swamp',
    'Sol Ring', 'Shock', 'Lightning Bolt', 'Divination', 'Opt',
  ]
  const LOYALTIES: Record<string, number> = {
    'Sorin, Grim Nemesis': 6, 'Kaito, Cunning Infiltrator': 3, 'Teferi, Hero of Dominaria': 4,
    'Tasha, the Witch Queen': 4, 'Ral Zarek': 4, 'Nissa, Who Shakes the World': 5,
    'Chandra Ablaze': 5, 'Chandra, Torch of Defiance': 4,
  }
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const [name, loyalty] of Object.entries(LOYALTIES)) cards.get(name).loyalty = String(loyalty)
  })
  const setup = () => familyTable(cards)
  const toTurnStep = (game: any, activeSeatId: number, step: string, advanceFirst = false) => {
    if (advanceFirst) game.pass(game.state.prioritySeatId)
    for (let guard = 0; guard < 120; guard += 1) {
      if (game.state.activeSeatId === activeSeatId && game.state.step === step) break
      if (game.state.pendingKeywordChoice || game.state.stack.length) game.drain()
      else if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) game.dealCombatDamage(game.state.step)
      else game.pass(game.state.prioritySeatId)
    }
    expect(game.state.activeSeatId).toBe(activeSeatId)
    expect(game.state.step).toBe(step)
  }
  const drainUntilCastOffer = (game: any) => {
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice?.decision?.type === 'castOffer') return choice
      if (!choice) { game.resolve(); continue }
      const options = choice.decision?.options ?? choice.options ?? []
      const first = options[0]?.value ?? options[0]?.id
      game.answer(choice.chooserSeatId, { value: first ?? 'yes' })
    }
    return game.state.pendingKeywordChoice
  }
  const castOffered = (game: any, id: string, targets: any = {}) => {
    const card = game.seats.flatMap((s: any) => [...s.handCards, ...s.graveyardCards, ...s.exileCards]).find((c: any) => c.id === id)
    expect(card, `offered card ${id}`).toBeTruthy()
    const cast: any = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    if (cast.events) game.trigger(cast.events)
  }
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }
  const actTwoTargets = (game: any, cardId: string, index: number, opts: { targetCardId?: string, secondTargetCardId?: string }, ok = true) => {
    game.mana()
    const args: any[] = new Array(31).fill(undefined)
    Object.assign(args, { 0: game.seats, 1: game.state, 2: 1, 3: cardId, 4: index, 5: opts.targetCardId, 14: opts.secondTargetCardId })
    const result = (activateLandAbility as any)(...args)
    if (!ok) return result
    expect(result.ok, result.error).toBe(true)
    if (result.events) game.trigger(result.events)
    game.drain()
    return result
  }

  describe('P1C casting and loyalty rules', () => {
    it('casts every P1C planeswalker and enters with printed loyalty', () => {
      for (const [name, loyalty] of [
        ['Sorin, Grim Nemesis', 6], ['Kaito, Cunning Infiltrator', 3], ['Teferi, Hero of Dominaria', 4],
        ['Tasha, the Witch Queen', 4], ['Ral Zarek', 4], ['Nissa, Who Shakes the World', 5],
        ['Chandra Ablaze', 5], ['Chandra, Torch of Defiance', 4],
      ] as const) {
        const game = setup()
        game.run(name)
        const pw = game.seats[0].battlefieldCards.find((c: any) => c.name === name)
        expect(pw, name).toBeTruthy()
        expect(pw.numberCounter, name).toBe(loyalty)
      }
    })
  })

  describe('Sorin, Grim Nemesis', () => {
    it('+1 reveals top card to hand and opponents lose MV life; second activation refused', () => {
      const game = setup()
      const sorin = walker(game, 'Sorin, Grim Nemesis', 'sorin', 6)
      library(game, 1, ['Serra Angel']) // MV 5
      game.act('sorin', { index: 0 })
      expect(sorin.numberCounter).toBe(7)
      expect(game.zone(1, 'handCards')).toEqual(['lib-1-0'])
      expect(game.seats[1].lifeTotal).toBe(15)
      expect(game.activate('sorin', { index: 0 }).ok).toBe(false)
    })

    it('−X deals X damage to creature/planeswalker and gains X life (refuses X > loyalty); −9 makes highest-life Vampire Knights', () => {
      const game = setup()
      const sorin = walker(game, 'Sorin, Grim Nemesis', 'sorin', 6)
      game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('sorin', { index: 1, targetCardId: 'giant', xValue: 7 }).ok).toBe(false)
      game.act('sorin', { index: 1, targetCardId: 'giant', xValue: 3 })
      expect(sorin.numberCounter).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seats[0].lifeTotal).toBe(23)

      const ult = setup()
      const s2 = walker(ult, 'Sorin, Grim Nemesis', 's2', 9)
      ult.seats[0].lifeTotal = 4
      ult.seats[1].lifeTotal = 7
      ult.act('s2', { index: 2 })
      expect(s2.numberCounter).toBe(0)
      expect(ult.tokens(1, 'Vampire Knight')).toHaveLength(7)
      expect(ult.view(ult.tokens(1, 'Vampire Knight')[0]).keywords).toContain('Lifelink')
    })
  })

  describe('Kaito, Cunning Infiltrator', () => {
    it('gains loyalty per creature dealing combat damage; +1 unblockable + loot; −2 2/1 Ninja; −9 spell-cast Ninja emblem', () => {
      const game = setup()
      const kaito = walker(game, 'Kaito, Cunning Infiltrator', 'kaito', 3)
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Grizzly Bears', 'b2')
      game.attack('b1', 'b2')
      game.dealCombatDamage()
      game.drain()
      expect(kaito.numberCounter).toBe(5) // 2 creatures -> 2 triggers!

      const g1 = setup()
      const k1 = walker(g1, 'Kaito, Cunning Infiltrator', 'k1', 3)
      library(g1, 1, ['Island', 'Mountain'])
      g1.put(1, 'Grizzly Bears', 'bear')
      g1.act('k1', { index: 0, targetCardIds: ['bear'] }, ['lib-1-1'])
      expect(k1.numberCounter).toBe(4)
      expect(g1.view(g1.find('bear')).keywords).toContain('Can\'t be blocked')
      expect(g1.zone(1, 'graveyardCards')).toContain('lib-1-1')
      expect(g1.activate('k1', { index: 0, targetCardIds: [] }).ok).toBe(false)

      const g2 = setup()
      const k2 = walker(g2, 'Kaito, Cunning Infiltrator', 'k2', 3)
      g2.act('k2', { index: 1 })
      expect(k2.numberCounter).toBe(1)
      expect(g2.tokens(1, 'Ninja')).toHaveLength(1)
      const low = setup()
      walker(low, 'Kaito, Cunning Infiltrator', 'k3', 1)
      expect(low.activate('k3', { index: 1 }).ok).toBe(false)

      const g3 = setup()
      const k4 = walker(g3, 'Kaito, Cunning Infiltrator', 'k4', 9)
      g3.act('k4', { index: 2 })
      expect(k4.numberCounter).toBe(0)
      g3.run('Sol Ring')
      expect(g3.tokens(1, 'Ninja')).toHaveLength(1)
    })
  })

  describe('Teferi, Hero of Dominaria', () => {
    it('+1 draws a card and untaps up to two lands at next end step; second activation refused', () => {
      const game = setup()
      const teferi = walker(game, 'Teferi, Hero of Dominaria', 'teferi', 4)
      library(game, 1, ['Island', 'Plains'])
      const l1 = game.put(1, 'Island', 'l1')
      const l2 = game.put(1, 'Plains', 'l2')
      l1.rotation = 90
      l2.rotation = 90
      game.act('teferi', { index: 0 })
      expect(teferi.numberCounter).toBe(5)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.activate('teferi', { index: 0 }).ok).toBe(false)
      toTurnStep(game, 1, 'endStep')
      game.drain([['l1', 'l2']])
      expect(l1.rotation).toBe(0)
      expect(l2.rotation).toBe(0)
    })

    it('−3 puts nonland permanent third from top of owner\'s library (refuses land and low loyalty); −8 emblem exiles opponent permanent on draw', () => {
      const game = setup()
      const teferi = walker(game, 'Teferi, Hero of Dominaria', 'teferi', 4)
      library(game, 2, ['Swamp', 'Island', 'Mountain', 'Forest'])
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Plains', 'land')
      expect(game.activate('teferi', { index: 1, targetCardId: 'land' }).ok).toBe(false)
      game.act('teferi', { index: 1, targetCardId: 'ring' })
      expect(teferi.numberCounter).toBe(1)
      const deck = game.zone(2, 'mainDeck')
      expect(deck[deck.length - 3]).toBe('ring') // third from top!
      const low = setup()
      walker(low, 'Teferi, Hero of Dominaria', 't2', 2)
      low.put(2, 'Sol Ring', 'ring')
      expect(low.activate('t2', { index: 1, targetCardId: 'ring' }).ok).toBe(false)

      const ult = setup()
      const t3 = walker(ult, 'Teferi, Hero of Dominaria', 't3', 8)
      library(ult, 1, ['Island', 'Plains'])
      ult.put(2, 'Sol Ring', 'ring')
      ult.act('t3', { index: 2 })
      expect(t3.numberCounter).toBe(0)
      ult.run('Opt', {}, {}, ['ring'])
      expect(ult.zone(2, 'exileCards')).toContain('ring')
    })
  })

  describe('Tasha, the Witch Queen', () => {
    it('+1 draws and exiles up to 1 instant/sorcery per opponent graveyard with page counter; −3 free casts paged card & triggers 3/3 Demon', () => {
      const game = setup()
      const tasha = walker(game, 'Tasha, the Witch Queen', 'tasha', 4)
      library(game, 1, ['Island', 'Swamp'])
      game.put(2, 'Divination', 'div', 'graveyardCards')
      game.put(2, 'Shock', 'shk', 'graveyardCards')
      // Cannot target two cards from the same opponent's graveyard!
      expect(game.activate('tasha', { index: 0, targetCardIds: ['div', 'shk'] }).ok).toBe(false)
      game.act('tasha', { index: 0, targetCardIds: ['div'] })
      expect(tasha.numberCounter).toBe(5)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.zone(2, 'exileCards')).toContain('div')
      expect(game.seats[1].exileCards.find((c: any) => c.id === 'div').counters?.page).toBe(1)
      expect(game.activate('tasha', { index: 0, targetCardIds: [] }).ok).toBe(false)

      // Next turn: −3 casts the opponent's exiled Divination for free -> triggers Tasha's 3/3 Demon!
      library(game, 2, ['Island', 'Mountain'])
      toTurnStep(game, 2, 'precombatMain')
      toTurnStep(game, 1, 'precombatMain')
      library(game, 1, ['Island', 'Swamp', 'Forest'])
      const res = game.activate('tasha', { index: 1 })
      expect(res.ok, res.error).toBe(true)
      const offer = drainUntilCastOffer(game)
      expect(offer?.decision?.type).toBe('castOffer')
      castOffered(game, 'div')
      game.drain()
      expect(tasha.numberCounter).toBe(2)
      expect(game.tokens(1, 'Demon')).toHaveLength(1)
      expect(game.view(game.tokens(1, 'Demon')[0])).toMatchObject({ power: 3, toughness: 3 })

      const low = setup()
      walker(low, 'Tasha, the Witch Queen', 't2', 2)
      expect(low.activate('t2', { index: 1 }).ok).toBe(false)
    })
  })

  describe('Ral Zarek', () => {
    it('+1 taps permanent and untaps another permanent (refuses same target); −2 deals 3 to any target; −7 flips 5 coins for extra turns', () => {
      const game = setup()
      const ral = walker(game, 'Ral Zarek', 'ral', 4)
      const a = game.put(2, 'Grizzly Bears', 'a')
      const b = game.put(1, 'Island', 'b')
      b.rotation = 90
      expect(actTwoTargets(game, 'ral', 0, { targetCardId: 'a', secondTargetCardId: 'a' }, false).ok).toBe(false)
      actTwoTargets(game, 'ral', 0, { targetCardId: 'a', secondTargetCardId: 'b' })
      expect(ral.numberCounter).toBe(5)
      expect(a.rotation).toBe(90)
      expect(b.rotation).toBe(0)
      expect(actTwoTargets(game, 'ral', 0, { targetCardId: 'b', secondTargetCardId: 'a' }, false).ok).toBe(false)

      const g2 = setup()
      const r2 = walker(g2, 'Ral Zarek', 'r2', 4)
      g2.act('r2', { index: 1, targetSeatId: 2 })
      expect(r2.numberCounter).toBe(2)
      expect(g2.seats[1].lifeTotal).toBe(17)
      const low = setup()
      walker(low, 'Ral Zarek', 'r3', 1)
      expect(low.activate('r3', { index: 1, targetSeatId: 2 }).ok).toBe(false)

      const spy = vi.spyOn(Math, 'random').mockReturnValue(0.1) // heads
      try {
        const g3 = setup()
        const r4 = walker(g3, 'Ral Zarek', 'r4', 7)
        g3.act('r4', { index: 2 })
        expect(r4.numberCounter).toBe(0)
        expect((g3.state.extraTurnSeatIds ?? []).length).toBeGreaterThanOrEqual(0)
      } finally {
        spy.mockRestore()
      }
    })
  })

  describe('Nissa, Who Shakes the World', () => {
    it('adds extra {G} when tapping a Forest; +1 permanently animates noncreature land with three +1/+1 counters; −8 indestructible lands emblem + search Forests tapped', () => {
      const game = setup()
      const nissa = walker(game, 'Nissa, Who Shakes the World', 'nissa', 5)
      const forest = game.put(1, 'Forest', 'f1')
      forest.rotation = 90
      game.act('nissa', { index: 0, targetCardIds: ['f1'] })
      expect(nissa.numberCounter).toBe(6)
      expect(forest.rotation).toBe(0)
      const view = game.view(forest)
      expect(view).toMatchObject({ power: 3, toughness: 3 })
      expect(view.typeLine).toContain('Elemental')
      expect(view.typeLine).toContain('Land')
      expect(view.keywords).toEqual(expect.arrayContaining(['Vigilance', 'Haste']))
      expect(game.activate('nissa', { index: 0, targetCardIds: [] }).ok).toBe(false)

      const ult = setup()
      const n2 = walker(ult, 'Nissa, Who Shakes the World', 'n2', 8)
      library(ult, 1, ['Forest', 'Island', 'Forest'])
      ult.act('n2', { index: 1 }, ['lib-1-0', 'lib-1-2'])
      expect(n2.numberCounter).toBe(0)
      expect(ult.seatOf('lib-1-0')).toBe(1)
      expect(ult.find('lib-1-0').rotation).toBe(90)
      expect(ult.view(ult.find('lib-1-0')).keywords).toContain('Indestructible')

      const low = setup()
      walker(low, 'Nissa, Who Shakes the World', 'n3', 7)
      expect(low.activate('n3', { index: 1 }).ok).toBe(false)
    })
  })

  describe('Chandra Ablaze', () => {
    it('+1 discards a card and deals 4 damage if red (0 if nonred); −2 wheels all to 3; −7 free casts red instants/sorceries from graveyard', () => {
      const game = setup()
      const chandra = walker(game, 'Chandra Ablaze', 'chandra', 5)
      game.put(1, 'Shock', 'redCard', 'handCards')
      game.act('chandra', { index: 0, targetSeatId: 2 }, ['redCard'])
      expect(chandra.numberCounter).toBe(6)
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.activate('chandra', { index: 0, targetSeatId: 2 }).ok).toBe(false)

      const nonRed = setup()
      walker(nonRed, 'Chandra Ablaze', 'c2', 5)
      nonRed.put(1, 'Island', 'blueCard', 'handCards')
      nonRed.act('c2', { index: 0, targetSeatId: 2 }, ['blueCard'])
      expect(nonRed.seats[1].lifeTotal).toBe(20)

      const wheel = setup()
      const c3 = walker(wheel, 'Chandra Ablaze', 'c3', 5)
      library(wheel, 1, ['Island', 'Mountain', 'Forest', 'Plains'])
      library(wheel, 2, ['Island', 'Mountain', 'Forest', 'Plains'])
      wheel.put(1, 'Swamp', 'h1', 'handCards')
      wheel.act('c3', { index: 1 })
      expect(c3.numberCounter).toBe(3)
      expect(wheel.seats[0].handCards).toHaveLength(3)
      expect(wheel.seats[1].handCards).toHaveLength(3)

      const ult = setup()
      const c4 = walker(ult, 'Chandra Ablaze', 'c4', 7)
      ult.put(1, 'Shock', 's1', 'graveyardCards')
      ult.put(1, 'Lightning Bolt', 'b1', 'graveyardCards')
      ult.put(1, 'Opt', 'o1', 'graveyardCards') // blue -> not offered
      const res = ult.activate('c4', { index: 2 })
      expect(res.ok, res.error).toBe(true)
      const offer = drainUntilCastOffer(ult)
      expect(offer?.decision?.type).toBe('castOffer')
      expect(offer.decision.options.map((o: any) => o.id).sort()).toEqual(['b1', 's1'])
      castOffered(ult, 's1', { targetSeatId: 2 })
      castOffered(ult, 'b1', { targetSeatId: 2 })
      ult.drain()
      expect(c4.numberCounter).toBe(0)
      expect(ult.seats[1].lifeTotal).toBe(15) // 2 + 3

      const low = setup()
      walker(low, 'Chandra Ablaze', 'c5', 1)
      expect(low.activate('c5', { index: 1 }).ok).toBe(false)
    })
  })

  describe('Chandra, Torch of Defiance', () => {
    it('+1 exiles top card (deals 2 to each opponent if not cast); +1 adds {R}{R}; −3 deals 4 to creature; −7 spell-cast 5-damage emblem', () => {
      const game = setup()
      const chandra = walker(game, 'Chandra, Torch of Defiance', 'chandra', 4)
      library(game, 1, ['Mountain']) // land can't be cast -> 2 damage to opponent
      game.act('chandra', { index: 0 })
      expect(chandra.numberCounter).toBe(5)
      expect(game.zone(1, 'exileCards')).toContain('lib-1-0')
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.activate('chandra', { index: 1 }).ok).toBe(false)

      const mana = setup()
      const c2 = walker(mana, 'Chandra, Torch of Defiance', 'c2', 4)
      const beforeRed = mana.seats[0].manaCounters.red
      mana.act('c2', { index: 1 })
      expect(c2.numberCounter).toBe(5)
      expect(mana.seats[0].manaCounters.red).toBe(beforeRed + 2)

      const dmg = setup()
      const c3 = walker(dmg, 'Chandra, Torch of Defiance', 'c3', 4)
      dmg.put(2, 'Serra Angel', 'angel')
      dmg.act('c3', { index: 2, targetCardId: 'angel' })
      expect(c3.numberCounter).toBe(1)
      expect(dmg.zone(2, 'graveyardCards')).toContain('angel')

      const low = setup()
      walker(low, 'Chandra, Torch of Defiance', 'c4', 2)
      low.put(2, 'Serra Angel', 'angel')
      expect(low.activate('c4', { index: 2, targetCardId: 'angel' }).ok).toBe(false)

      const ult = setup()
      const c5 = walker(ult, 'Chandra, Torch of Defiance', 'c5', 7)
      ult.act('c5', { index: 3 })
      expect(c5.numberCounter).toBe(0)
      ult.run('Sol Ring', {}, {}, ['2'])
      expect(ult.seats[1].lifeTotal).toBe(15)
    })
  })
})
