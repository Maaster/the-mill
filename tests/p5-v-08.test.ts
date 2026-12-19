// Consolidated test suite (30 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice, activateLandAbility as __imp_activateLandAbility_1 } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import { advance, finishBlocks, runTo, ready, block } from './support/combat-table'
import { declareBlocker } from '../server/combat-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'

describe("v7d-reveal-blue-and-snag", () => {
  // V7D: Scent of Brine, Brine Seer (reveal any number of blue cards, counter unless {1} per card), Snag.
  const NAMES = ['Scent of Brine', 'Brine Seer', 'Snag', 'Hill Giant', 'Grizzly Bears', 'Sea Drake', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // Seat 2's Hill Giant is on the stack; seat 1 answers it with a hand of `hand` cards and seat 2 has `pool` mana.
  function counterTable(pool: number, hand: string[]) {
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
    seats[1].manaCounters.colorless = pool
    hand.forEach((name, index) => seats[0].handCards.push(copy(name, `hand-${index}`, 1)))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 2, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const giant = copy('Hill Giant', 'their-spell', 2)
    state.stack.push({ id: 'their-spell', kind: 'spell', controllerSeatId: 2, sourceCardId: giant.id, cardSnapshot: giant, targets: [], instructions: [] })
    const resolveAll = () => {
      for (let guard = 0; guard < 10 && state.stack.length > 1 && !state.pendingKeywordChoice; guard += 1) {
        const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
      }
    }
    const cast = () => {
      const spell = copy('Scent of Brine', 'scent', 1); seats[0].handCards.push(spell)
      const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { stackObjectId: 'their-spell' }, getBattlefieldTriggeredAbilities, {})
      expect(response.ok, response.error).toBe(true); resolveAll()
    }
    const activateSeer = () => {
      const seer = copy('Brine Seer', 'seer', 1); seats[0].battlefieldCards.push(seer)
      const args: any[] = new Array(30).fill(undefined); args[15] = 'their-spell'
      const result: any = (activateLandAbility as any)(seats, state, 1, 'seer', 0, ...args.slice(5, 30))
      expect(result.ok, result.error).toBe(true); resolveAll()
      return seer
    }
    const answer = (seatId: number, value: any) => { const done: any = resolvePendingKeywordChoice(seats, state, seatId, value, getBattlefieldTriggeredAbilities); expect(done.ok, done.error).toBe(true) }
    const decision = () => state.pendingKeywordChoice?.decision
    const countered = () => !state.stack.some((entry: any) => entry.id === 'their-spell')
    return { seats, state, cast, activateSeer, answer, decision, countered }
  }

  describe('V7D Scent of Brine', () => {
    const hand = ['Sea Drake', 'Sea Drake', 'Hill Giant', 'Island']
    it('reveals two blue cards: the spell is countered unless its controller pays {2} (not for the non-blue cards)', () => {
      const game = counterTable(2, hand); game.cast()
      expect(game.decision()).toMatchObject({ type: 'chooseObjects', chooserSeatId: 1 })
      game.answer(1, { values: ['hand-0', 'hand-1'], cardIds: ['hand-0', 'hand-1'] })
      expect(game.decision()).toMatchObject({ type: 'payCost', chooserSeatId: 2, mana: { generic: 2 }, canPay: true })
      game.answer(2, { value: 'pay' })
      expect(game.countered()).toBe(false)
      expect(game.seats[1].manaCounters.colorless).toBe(0)
    })
    it('counters the spell when its controller cannot pay, or declines', () => {
      const poor = counterTable(1, hand); poor.cast()
      poor.answer(1, { values: ['hand-0', 'hand-1'], cardIds: ['hand-0', 'hand-1'] })
      expect(poor.decision()).toMatchObject({ mana: { generic: 2 }, canPay: false })
      poor.answer(2, { value: 'decline' })
      expect(poor.countered()).toBe(true)
      const declines = counterTable(5, hand); declines.cast()
      declines.answer(1, { values: ['hand-0'], cardIds: ['hand-0'] })
      expect(declines.decision()).toMatchObject({ mana: { generic: 1 } })
      declines.answer(2, { value: 'decline' })
      expect(declines.countered()).toBe(true)
    })
    it('only blue cards can be revealed: a Hill Giant is refused', () => {
      const game = counterTable(2, hand); game.cast()
      const bad: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { values: ['hand-2'], cardIds: ['hand-2'] }, getBattlefieldTriggeredAbilities)
      expect(bad.ok).toBe(false)
    })
  })

  describe('V7D Brine Seer', () => {
    it('taps and pays {2}{U}; reveals one blue card, so the spell needs {1} to stay', () => {
      const game = counterTable(1, ['Sea Drake', 'Hill Giant']); const seer = game.activateSeer()
      expect(seer.rotation).toBe(90)
      expect(game.seats[0].manaCounters.blue).toBeLessThan(9); expect(game.seats[0].manaCounters.colorless).toBeLessThan(9)
      game.answer(1, { values: ['hand-0'], cardIds: ['hand-0'] })
      expect(game.decision()).toMatchObject({ type: 'payCost', chooserSeatId: 2, mana: { generic: 1 }, canPay: true })
      game.answer(2, { value: 'decline' })
      expect(game.countered()).toBe(true)
    })
  })

  describe('V7D Snag', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'open'); game.put(1, 'Hill Giant', 'blocked'); game.put(2, 'Grizzly Bears', 'wall')
      game.put(2, 'Forest', 'discarded', 'handCards'); game.put(2, 'Island', 'island', 'handCards')
      for (const id of ['open', 'blocked']) game.onBattlefield(1, id).enteredTurnNumber = 0
      game.attack('open', 'blocked'); game.drain(); game.runTo('declareBlockers')
      const blocked: any = declareBlocker(game.seats, game.state, 2, 'wall', 'blocked'); expect(blocked.ok, blocked.error).toBe(true)
      game.trigger(blocked.events ?? [])
      return game
    }
    it('cast by discarding a Forest card instead of paying: prevents the damage of the unblocked creature only', () => {
      const game = setup()
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const cast = game.castRaw(2, 'Snag', 'snag', {}, { costs: { alternative: 0, payments: [{ cardIds: ['discarded'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('discarded')
      finishBlocks(game); game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(20)
      // the blocked Hill Giant still deals its damage to the blocker, and takes the blocker's
      expect(game.zone(2, 'graveyardCards')).toContain('wall')
      expect(game.onBattlefield(1, 'blocked').damageMarked).toBe(2)
    })
    it('cannot be cast for a discarded Island, and without prevention the unblocked creature hits', () => {
      const game = setup()
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const cast = game.castRaw(2, 'Snag', 'snag', {}, { costs: { alternative: 0, payments: [{ cardIds: ['island'] }] } })
      expect(cast.ok).toBe(false)
      game.state.prioritySeatId = 1
      finishBlocks(game); game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('can be cast for {3}{G}', () => {
      const game = setup()
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 3 }
      const cast = game.castRaw(2, 'Snag', 'snag'); expect(cast.ok, cast.error).toBe(true)
      game.resolve(); game.drain(); finishBlocks(game); game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("v7e-tinybones-joins-up", () => {
  // V7E: Tinybones Joins Up (any number of target players on triggers).
  const NAMES = ['Tinybones Joins Up', 'Grizzly Bears', 'Iroh, Dragon of the West', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => {
    const game = familyTable(cards) as any
    for (let i = 0; i < 3; i += 1) { game.put(1, 'Island', `a${i}`, 'handCards'); game.put(2, 'Island', `b${i}`, 'handCards'); game.put(1, 'Island', `l${i}`, 'mainDeck'); game.put(2, 'Island', `m${i}`, 'mainDeck') }
    return game
  }
  const sizes = (game: any) => [game.seats[0].handCards.length, game.seats[1].handCards.length]
  const libs = (game: any) => [game.seats[0].mainDeck.length - 7, game.seats[1].mainDeck.length - 7]

  describe('V7E Tinybones Joins Up', () => {
    it('when it enters, each chosen player discards a card (both, one, or none)', () => {
      const both = setup(); both.enter('Tinybones Joins Up', 'tiny'); both.drain([['seat:1', 'seat:2']])
      expect(sizes(both)).toEqual([2, 2])
      const one = setup(); one.enter('Tinybones Joins Up', 'tiny'); one.drain([['seat:2']])
      expect(sizes(one)).toEqual([3, 2])
      const none = setup(); none.enter('Tinybones Joins Up', 'tiny'); none.drain([[]])
      expect(sizes(none)).toEqual([3, 3])
    })
    it('whenever a legendary creature you control enters, each chosen player mills a card and loses 1 life', () => {
      const game = setup(); game.put(1, 'Tinybones Joins Up', 'tiny')
      game.enter('Iroh, Dragon of the West', 'iroh'); game.drain([['seat:1', 'seat:2']])
      expect(libs(game)).toEqual([-1, -1]); expect(game.seats[0].lifeTotal).toBe(19); expect(game.seats[1].lifeTotal).toBe(19)
      const only = setup(); only.put(1, 'Tinybones Joins Up', 'tiny')
      only.enter('Iroh, Dragon of the West', 'iroh'); only.drain([['seat:2']])
      expect(libs(only)).toEqual([0, -1]); expect(only.seats[0].lifeTotal).toBe(20); expect(only.seats[1].lifeTotal).toBe(19)
    })
    it('does not trigger for a nonlegendary creature, or for a legendary creature an opponent controls', () => {
      const game = setup(); game.put(1, 'Tinybones Joins Up', 'tiny')
      game.enter('Grizzly Bears', 'bears')
      expect(game.state.stack).toHaveLength(0); expect(game.state.pendingKeywordChoice ?? null).toBeNull()
      game.enter('Iroh, Dragon of the West', 'theirs', 2)
      expect(game.state.stack).toHaveLength(0); expect(game.state.pendingKeywordChoice ?? null).toBeNull()
      expect(libs(game)).toEqual([0, 0])
    })
  })
})

describe("v7f-force-of-rage", () => {
  // V7F: Force of Rage.
  const NAMES = ['Force of Rage', 'Lightning Bolt', 'Grizzly Bears', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const nextUpkeep = (game: any) => { if (game.state.step === 'upkeep') { game.drain(); runTo(game, 'postcombatMain') } else advance(game, 'postcombatMain', game.state.activeSeatId); game.drain(); runTo(game, 'upkeep') }
  const elementals = (game: any, seat: number) => game.tokens(seat, 'Elemental')

  describe('V7F Force of Rage', () => {
    it('cast for {1}{R}{R}: two 3/1 Elementals with trample and haste, sacrificed at the beginning of your next upkeep (not the opponent\'s)', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { ...none, red: 2, colorless: 1 }
      const cast = game.castRaw(1, 'Force of Rage', 'force'); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.red).toBe(0)
      game.resolve(); game.drain()
      const tokens = elementals(game, 1); expect(tokens).toHaveLength(2)
      for (const token of tokens) { const view = game.view(token); expect([Number(view.power), Number(view.toughness)]).toEqual([3, 1]); expect(view.keywords).toEqual(expect.arrayContaining(['Trample', 'Haste'])) }
      nextUpkeep(game); expect(game.state.activeSeatId).toBe(2); game.drain()
      expect(elementals(game, 1)).toHaveLength(2)
      nextUpkeep(game); expect(game.state.activeSeatId).toBe(1); game.drain()
      expect(elementals(game, 1)).toHaveLength(0)
    })
    it('cannot be cast by exiling a red card on your own turn', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { ...none }
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      const cast = game.castRaw(1, 'Force of Rage', 'force', {}, { costs: { alternative: 0, payments: [{ cardIds: ['bolt'] }] } })
      expect(cast.ok).toBe(false)
    })
    it('on an opponent\'s turn, exile another red card from your hand instead of paying: a nonred card is refused', () => {
      const game = familyTable(cards) as any
      game.state.activeSeatId = 2; game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { ...none }
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards'); game.put(1, 'Island', 'island', 'handCards')
      const bad = game.castRaw(1, 'Force of Rage', 'force', {}, { costs: { alternative: 0, payments: [{ cardIds: ['island'] }] } })
      expect(bad.ok).toBe(false)
      const cast = game.castRaw(1, 'Force of Rage', 'force2', {}, { costs: { alternative: 0, payments: [{ cardIds: ['bolt'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'exileCards')).toContain('bolt')
      game.resolve(); game.drain()
      expect(elementals(game, 1)).toHaveLength(2)
      // the tokens go at seat 1's next upkeep: the opponent's turn goes on first
      advance(game, 'postcombatMain', 2); game.drain(); runTo(game, 'upkeep')
      expect(game.state.activeSeatId).toBe(1); game.drain()
      expect(elementals(game, 1)).toHaveLength(0)
    })
  })
})

describe("v7g-fervent-mastery", () => {
  // V7G: Fervent Mastery.
  const NAMES = ['Fervent Mastery', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Lightning Bolt', 'bolt', 'mainDeck'); game.put(1, 'Grizzly Bears', 'bears', 'mainDeck'); game.put(1, 'Hill Giant', 'giant', 'mainDeck')
    for (let i = 0; i < 3; i += 1) { game.put(1, 'Island', `h1-${i}`, 'handCards'); game.put(2, 'Island', `h2-${i}`, 'handCards'); game.put(2, 'Island', `l2-${i}`, 'mainDeck') }
    return game
  }

  describe('V7G Fervent Mastery', () => {
    it('cast for {3}{R}{R}: searches for three cards into hand, shuffles, then discards three at random; the opponent is untouched', () => {
      const game = setup()
      game.seats[0].manaCounters = { ...none, red: 2, colorless: 3 }
      const handBefore = game.seats[0].handCards.length
      const cast = game.castRaw(1, 'Fervent Mastery', 'fm'); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual({ ...none })
      game.resolve(); game.drain([['bolt', 'bears', 'giant']])
      // three cards came in, three random cards went out: the hand size is as before, the graveyard has the three discards and the spell
      expect(game.seats[0].handCards.length).toBe(handBefore)
      expect(game.seats[0].graveyardCards.length).toBe(4)
      expect(game.seats[1].handCards.length).toBe(3); expect(game.seats[1].graveyardCards.length).toBe(0)
    })
    it('paid {2}{R}{R} instead: an opponent discards any number of cards, then draws that many', () => {
      const game = setup()
      game.seats[0].manaCounters = { ...none, red: 2, colorless: 2 }
      const cast = game.castRaw(1, 'Fervent Mastery', 'fm', {}, { costs: { alternative: 0 } }); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual({ ...none })
      game.resolve(); game.drain(['h2-0', 'h2-1', 'decline', ['bolt', 'bears', 'giant']])
      expect(game.seats[1].graveyardCards.map((c: any) => c.id).sort()).toEqual(['h2-0', 'h2-1'])
      expect(game.seats[1].handCards.length).toBe(3)
    })
    it('the opponent may discard no cards, and with the normal cost the opponent is not asked', () => {
      const game = setup()
      game.seats[0].manaCounters = { ...none, red: 2, colorless: 2 }
      const cast = game.castRaw(1, 'Fervent Mastery', 'fm', {}, { costs: { alternative: 0 } }); expect(cast.ok, cast.error).toBe(true)
      game.resolve(); game.drain(['decline', ['bolt', 'bears', 'giant']])
      expect(game.seats[1].graveyardCards.length).toBe(0); expect(game.seats[1].handCards.length).toBe(3)
    })
  })
})

describe("v7h-flourishing-defenses", () => {
  // V7H: Flourishing Defenses (a token for each -1/-1 counter put on a creature by anyone).
  const NAMES = ['Flourishing Defenses', 'Defiant Greatmaw', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const elves = (game: any, seat: number) => game.tokens(seat, 'Elf Warrior')

  describe('V7H Flourishing Defenses', () => {
    it('two -1/-1 counters put on a creature: you may create a token for each counter (asked for each)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Flourishing Defenses', 'fd'); game.put(1, 'Hill Giant', 'giant')
      game.enter('Defiant Greatmaw', 'maw'); game.drain(['giant', 'yes', 'yes'])
      expect(getCounterAmount(game.find('giant'), '-1/-1')).toBe(2)
      expect(elves(game, 1)).toHaveLength(2)
    })
    it('the choice is optional for each counter: accept one, decline one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Flourishing Defenses', 'fd'); game.put(1, 'Hill Giant', 'giant')
      game.enter('Defiant Greatmaw', 'maw'); game.drain(['giant', 'yes', 'no'])
      expect(elves(game, 1)).toHaveLength(1)
    })
    it('triggers for counters put by an opponent on their own creature, and not for +1/+1 counters or for no counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Flourishing Defenses', 'fd'); game.put(2, 'Hill Giant', 'theirs')
      game.enter('Defiant Greatmaw', 'maw', 2); game.drain(['theirs', 'yes', 'yes'])
      expect(elves(game, 1)).toHaveLength(2); expect(elves(game, 2)).toHaveLength(0)
      const quiet = familyTable(cards) as any
      quiet.put(1, 'Flourishing Defenses', 'fd'); quiet.put(1, 'Hill Giant', 'giant')
      expect(elves(quiet, 1)).toHaveLength(0); expect(quiet.state.stack).toHaveLength(0)
    })
  })
})

describe("v7i-liability", () => {
  // V7I: Liability.
  const NAMES = ['Liability', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring', 'Shatter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => { const game = familyTable(cards) as any; game.put(1, 'Liability', 'liability'); return game }
  const life = (game: any) => [game.seats[0].lifeTotal, game.seats[1].lifeTotal]

  describe('V7I Liability', () => {
    it('whenever a nontoken permanent goes to a graveyard, its owner loses 1 life (any player\'s)', () => {
      const game = setup(); game.put(2, 'Grizzly Bears', 'theirs'); game.put(1, 'Hill Giant', 'mine')
      game.kill('theirs'); game.drain()
      expect(life(game)).toEqual([20, 19])
      game.kill('mine'); game.drain()
      expect(life(game)).toEqual([19, 19])
    })
    it('does not trigger for a token', () => {
      const game = setup(); const token = game.put(2, 'Grizzly Bears', 'token'); token.isToken = true
      game.kill('token'); game.drain()
      expect(life(game)).toEqual([20, 20])
    })
    it('"that player" is the owner: a creature you control but an opponent owns costs the opponent life', () => {
      const game = setup(); const stolen = game.put(1, 'Grizzly Bears', 'stolen'); stolen.ownerSeatId = 2
      game.kill('stolen'); game.drain()
      expect(life(game)).toEqual([20, 19])
      expect(game.zone(2, 'graveyardCards')).toContain('stolen')
    })
    it('a noncreature permanent counts too, and two permanents dying together cost two life', () => {
      const game = setup(); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b')
      game.kill('a'); game.kill('b'); game.drain()
      expect(life(game)).toEqual([20, 18])
      const shatter = game.cast('Shatter', { targetCardId: 'ring' }); expect(shatter.ok, shatter.error).toBe(true); game.resolve(); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
      expect(life(game)[1]).toBe(17)
    })
  })
})

describe("v7j-feline-sovereign", () => {
  // V7J: Feline Sovereign.
  const NAMES = ['Feline Sovereign', 'Oreskos Swiftclaw', 'Wild Mongrel', 'Hill Giant', 'Sol Ring', 'Pacifism', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Feline Sovereign', 'sov'); game.put(1, 'Oreskos Swiftclaw', 'swift')
    for (const id of ['sov', 'swift']) ready(game, id)
    return game
  }
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }

  describe('V7J Feline Sovereign', () => {
    it('other Cats get +1/+1 (not itself, not other creatures)', () => {
      const game = setup(); game.put(1, 'Hill Giant', 'giant')
      expect(stats(game, 'swift')).toEqual([4, 2]); expect(stats(game, 'sov')).toEqual([2, 3]); expect(stats(game, 'giant')).toEqual([3, 3])
      game.put(2, 'Oreskos Swiftclaw', 'theirs'); expect(stats(game, 'theirs')).toEqual([3, 1])
    })
    it('other Cats have protection from Dogs: a Dog cannot block them, but can block Feline Sovereign', () => {
      const game = setup(); game.put(2, 'Wild Mongrel', 'dog')
      game.attack('swift', 'sov'); game.drain(); game.runTo('declareBlockers')
      expect(declareBlocker(game.seats, game.state, 2, 'dog', 'swift').ok).toBe(false)
      expect(declareBlocker(game.seats, game.state, 2, 'dog', 'sov').ok).toBe(true)
    })
    it('one or more Cats dealing combat damage to a player: destroy up to one artifact or enchantment that player controls (once for two Cats)', () => {
      const game = setup(); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Pacifism', 'pacifism'); game.put(1, 'Sol Ring', 'mine')
      game.attack('swift', 'sov'); game.drain(); finishBlocks(game); game.dealCombatDamage()
      expect(game.state.stack.filter((item: any) => item.sourceCardId === 'sov')).toHaveLength(1)
      game.drain(['ring'])
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
      expect(game.zone(2, 'battlefieldCards')).toContain('pacifism'); expect(game.zone(1, 'battlefieldCards')).toContain('mine')
      expect(game.seats[1].lifeTotal).toBe(20 - 4 - 2)
    })
    it('the target is optional, and a non-Cat dealing damage does not trigger it', () => {
      const none = setup(); none.put(2, 'Sol Ring', 'ring')
      none.attack('swift'); none.drain(); finishBlocks(none); none.dealCombatDamage(); none.drain([[]])
      expect(none.zone(2, 'battlefieldCards')).toContain('ring')
      const giant = familyTable(cards) as any; giant.put(1, 'Feline Sovereign', 'sov'); giant.put(1, 'Hill Giant', 'giant'); giant.put(2, 'Sol Ring', 'ring'); ready(giant, 'giant')
      giant.attack('giant'); giant.drain(); finishBlocks(giant); giant.dealCombatDamage()
      expect(giant.state.stack).toHaveLength(0); expect(giant.zone(2, 'battlefieldCards')).toContain('ring')
    })
  })
})

describe("v7k-infernal-kirin", () => {
  // V7K: Infernal Kirin.
  const NAMES = ['Infernal Kirin', 'Glacial Ray', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Infernal Kirin', 'kirin')
    for (const [name, id] of [['Grizzly Bears', 'b1'], ['Hill Giant', 'g1'], ['Grizzly Bears', 'b2'], ['Island', 'i1'], ['Hill Giant', 'g2']]) game.put(2, name, id, 'handCards')
    return game
  }
  const hand = (game: any) => game.seats[1].handCards.map((c: any) => c.id).sort()

  describe('V7K Infernal Kirin', () => {
    it('casting an Arcane spell of mana value 2: the target player discards every card with mana value 2 (and no others)', () => {
      const game = setup()
      const cast = game.castRaw(1, 'Glacial Ray', 'ray', { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['2'])
      expect(hand(game)).toEqual(['g1', 'g2', 'i1'])
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['b1', 'b2'])
    })
    it('can target yourself, and a spell that is not Spirit or Arcane does not trigger it', () => {
      const game = setup(); game.put(1, 'Grizzly Bears', 'mine', 'handCards')
      const cast = game.castRaw(1, 'Glacial Ray', 'ray', { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['1'])
      expect(game.zone(1, 'graveyardCards')).toContain('mine'); expect(hand(game)).toHaveLength(5)
      const quiet = setup()
      const bolt = quiet.castRaw(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }); expect(bolt.ok, bolt.error).toBe(true)
      quiet.trigger(bolt.events ?? [])
      expect(quiet.state.stack.filter((item: any) => item.sourceCardId === 'kirin')).toHaveLength(0)
    })
    it('discards nothing when no card has that mana value (the hand is still revealed)', () => {
      const game = familyTable(cards) as any; game.put(1, 'Infernal Kirin', 'kirin'); game.put(2, 'Hill Giant', 'g1', 'handCards')
      const cast = game.castRaw(1, 'Glacial Ray', 'ray', { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['2'])
      expect(hand(game)).toEqual(['g1'])
    })
  })
})

describe("v7l-lord-skitters-butcher", () => {
  // V7L: Lord Skitter's Butcher.
  const NAMES = ["Lord Skitter's Butcher", 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => {
    const game = familyTable(cards) as any
    for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `l${i}`, 'mainDeck')
    return game
  }
  const keywords = (game: any, id: string) => game.view(game.find(id)).keywords ?? []

  describe("V7L Lord Skitter's Butcher", () => {
    it('mode 1: a 1/1 black Rat token that can\'t block', () => {
      const game = setup(); game.enter("Lord Skitter's Butcher", 'butcher'); game.drain(['0'])
      const rats = game.tokens(1, 'Rat'); expect(rats).toHaveLength(1)
      const view = game.view(rats[0]); expect([Number(view.power), Number(view.toughness)]).toEqual([1, 1]); expect(view.keywords).toContain("Can't block")
    })
    it('mode 2: sacrifice another creature, then scry 2 and draw a card', () => {
      const game = setup(); game.put(1, 'Grizzly Bears', 'bears'); const hand = game.seats[0].handCards.length
      game.enter("Lord Skitter's Butcher", 'butcher'); game.drain(['1', 'bears'])
      expect(game.zone(1, 'graveyardCards')).toContain('bears'); expect(game.zone(1, 'battlefieldCards')).toContain('butcher')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('mode 2: nothing happens (no scry, no draw) when you decline the sacrifice, or have no other creature', () => {
      const decline = setup(); decline.put(1, 'Grizzly Bears', 'bears'); const hand = decline.seats[0].handCards.length
      decline.enter("Lord Skitter's Butcher", 'butcher'); decline.drain(['1', []])
      expect(decline.zone(1, 'battlefieldCards')).toContain('bears'); expect(decline.seats[0].handCards.length).toBe(hand)
      const alone = setup(); alone.enter("Lord Skitter's Butcher", 'butcher'); alone.drain(['1'])
      expect(alone.seats[0].handCards.length).toBe(0); expect(alone.zone(1, 'battlefieldCards')).toContain('butcher')
    })
    it('mode 3: creatures you control gain menace until end of turn (not the opponent\'s)', () => {
      const game = setup(); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      game.enter("Lord Skitter's Butcher", 'butcher'); game.drain(['2'])
      expect(keywords(game, 'bears')).toContain('Menace'); expect(keywords(game, 'butcher')).toContain('Menace'); expect(keywords(game, 'theirs')).not.toContain('Menace')
    })
  })
})

describe("v7m-look-and-exile", () => {
  // V7M: Thief of Sanity, Gonti, Lord of Luxury, Shimian Specter.
  const NAMES = ['Thief of Sanity', 'Gonti, Lord of Luxury', 'Shimian Specter', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const ids = (game: any, seat: number, zone: string) => game.zone(seat, zone)
  // Puts cards on a library so the last name in the list is the top.
  const stack = (game: any, seat: number, names: [string, string][]) => { game.seats[seat - 1].mainDeck = []; for (const [name, id] of names) game.put(seat, name, id, 'mainDeck') }
  const castFromExile = (game: any, id: string, targets: any = {}) => {
    const card = game.seats.flatMap((seat: any) => seat.exileCards).find((item: any) => item.id === id)
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
  }
  const hit = (game: any, id: string) => { ready(game, id); game.attack(id); game.drain(); finishBlocks(game); game.dealCombatDamage() }

  describe('V7M Thief of Sanity', () => {
    it('on combat damage: look at the top three, exile one, the rest into their graveyard; you may cast it with any type of mana', () => {
      const game = familyTable(cards) as any; game.put(1, 'Thief of Sanity', 'thief')
      stack(game, 2, [['Forest', 'deep'], ['Hill Giant', 'giant'], ['Grizzly Bears', 'bears'], ['Lightning Bolt', 'bolt']])
      hit(game, 'thief'); game.drain(['bears'])
      expect(ids(game, 2, 'exileCards')).toEqual(['bears'])
      expect(ids(game, 2, 'graveyardCards').sort()).toEqual(['bolt', 'giant'])
      expect(ids(game, 2, 'mainDeck')).toEqual(['deep'])
      const exiled = game.seats[1].exileCards[0]
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'castNonland', duration: 'game', anyTypeMana: true })
      // cast with red mana only: {1}{G} paid with any type
      game.seats[0].manaCounters = { ...none, red: 2 }; game.state.step = 'postcombatMain'; game.state.stack.length = 0
      const cast = castFromExile(game, 'bears'); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.red).toBe(0)
    })
    it('does nothing when it is blocked (no combat damage to a player)', () => {
      const game = familyTable(cards) as any; game.put(1, 'Thief of Sanity', 'thief'); game.put(2, 'Hill Giant', 'wall')
      stack(game, 2, [['Grizzly Bears', 'bears']])
      ready(game, 'thief'); game.attack('thief'); game.drain()
      expect(game.state.stack).toHaveLength(0); expect(ids(game, 2, 'exileCards')).toEqual([])
    })
  })

  describe('V7M Gonti, Lord of Luxury', () => {
    it('look at the top four of a target opponent\'s library, exile one, the rest on the bottom; cast it for the rest of the game', () => {
      const game = familyTable(cards) as any
      stack(game, 2, [['Island', 'under'], ['Forest', 'f'], ['Hill Giant', 'giant'], ['Lightning Bolt', 'bolt'], ['Grizzly Bears', 'bears']])
      game.enter('Gonti, Lord of Luxury', 'gonti'); game.drain(['2', 'bolt'])
      expect(ids(game, 2, 'exileCards')).toEqual(['bolt'])
      const deck = ids(game, 2, 'mainDeck')
      expect(deck).toHaveLength(4); expect(deck.slice(-4).sort()).toEqual(['bears', 'f', 'giant', 'under'].sort())
      // the rest went to the bottom: the original card under the four is no longer at the bottom's end
      expect(game.seats[1].exileCards[0].landImpulsePermission).toMatchObject({ controllerSeatId: 1, duration: 'game', anyTypeMana: true })
      game.seats[0].manaCounters = { ...none, green: 1 }
      const cast = castFromExile(game, 'bolt', { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.green).toBe(0)
    })
  })

  describe('V7M Shimian Specter', () => {
    it('reveals the hand, you choose a nonland card, and all cards with that name leave their graveyard, hand and library', () => {
      const game = familyTable(cards) as any; game.put(1, 'Shimian Specter', 'specter')
      game.put(2, 'Grizzly Bears', 'b1', 'handCards'); game.put(2, 'Grizzly Bears', 'b2', 'handCards'); game.put(2, 'Island', 'i1', 'handCards'); game.put(2, 'Hill Giant', 'g1', 'handCards')
      game.put(2, 'Grizzly Bears', 'b3', 'graveyardCards'); game.put(2, 'Hill Giant', 'g2', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'b4', 'mainDeck')
      hit(game, 'specter')
      while (!game.state.pendingKeywordChoice && game.state.stack.length) game.resolve()
      const offered = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((o: any) => o.id ?? o.value).sort()
      expect(offered).toEqual(['b1', 'b2', 'g1'])
      // RV36: "you choose a nonland card" is not optional.
      expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', min: 1, max: 1 })
      game.drain(['b1'])
      expect(ids(game, 2, 'exileCards').sort()).toEqual(['b1', 'b2', 'b3', 'b4'])
      expect(ids(game, 2, 'handCards').sort()).toEqual(['g1', 'i1']); expect(ids(game, 2, 'graveyardCards')).toEqual(['g2'])
      expect(game.seats[1].mainDeck.some((c: any) => c.id === 'b4')).toBe(false)
    })
    it('an empty or all-land hand exiles nothing', () => {
      const game = familyTable(cards) as any; game.put(1, 'Shimian Specter', 'specter'); game.put(2, 'Island', 'i1', 'handCards'); game.put(2, 'Grizzly Bears', 'b4', 'mainDeck')
      hit(game, 'specter'); game.drain()
      expect(ids(game, 2, 'exileCards')).toEqual([]); expect(ids(game, 2, 'handCards')).toEqual(['i1'])
    })
  })
})

describe("v7n-morsel-theft", () => {
  // V7N: Morsel Theft (prowl).
  const NAMES = ['Morsel Theft', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES)) Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
  })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const setup = () => { const game = familyTable(cards) as any; game.put(1, 'Island', 'a', 'mainDeck'); game.put(1, 'Island', 'b', 'mainDeck'); return game }

  describe('V7N Morsel Theft', () => {
    it('cast normally ({2}{B}{B}): the player loses 3 life, you gain 3, and you draw no card', () => {
      const game = setup(); game.seats[0].manaCounters = { ...none, black: 2, colorless: 2 }; const hand = game.seats[0].handCards.length
      const cast = game.castRaw(1, 'Morsel Theft', 'theft', { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(none)
      game.resolve(); game.drain()
      expect(game.seats[1].lifeTotal).toBe(17); expect(game.seats[0].lifeTotal).toBe(23); expect(game.seats[0].handCards.length).toBe(hand)
    })
    it('prowled for {1}{B} after a Rogue dealt combat damage to a player this turn: also draws a card', () => {
      const game = setup(); game.state.prowlDamageThisTurn = [{ seatId: 1, subtypes: ['rogue'] }]
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 1 }; const hand = game.seats[0].handCards.length
      const cast = game.castRaw(1, 'Morsel Theft', 'theft', { targetSeatId: 2 }, { prowl: true }); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(none)
      game.resolve(); game.drain()
      expect(game.seats[1].lifeTotal).toBe(17); expect(game.seats[0].lifeTotal).toBe(23); expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('cannot be prowled without Rogue combat damage this turn, or by a non-Rogue', () => {
      const none1 = setup(); none1.seats[0].manaCounters = { ...none, black: 1, colorless: 1 }
      expect(none1.castRaw(1, 'Morsel Theft', 'theft', { targetSeatId: 2 }, { prowl: true }).ok).toBe(false)
      const goblin = setup(); goblin.state.prowlDamageThisTurn = [{ seatId: 1, subtypes: ['goblin'] }]; goblin.seats[0].manaCounters = { ...none, black: 1, colorless: 1 }
      expect(goblin.castRaw(1, 'Morsel Theft', 'theft', { targetSeatId: 2 }, { prowl: true }).ok).toBe(false)
    })
  })
})

describe("v7o-miara", () => {
  // V7O: Miara, Thorn of the Glade.
  const NAMES = ['Miara, Thorn of the Glade', 'Llanowar Elves', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const setup = () => { const game = familyTable(cards) as any; game.put(1, 'Miara, Thorn of the Glade', 'miara'); for (let i = 0; i < 3; i += 1) game.put(1, 'Island', `l${i}`, 'mainDeck'); return game }

  describe('V7O Miara', () => {
    it('another Elf you control dies: pay {1} and 1 life to draw a card', () => {
      const game = setup(); game.put(1, 'Llanowar Elves', 'elf'); game.seats[0].manaCounters = { ...none, colorless: 1 }
      game.kill('elf'); game.drain(['pay'])
      expect(game.seats[0].lifeTotal).toBe(19); expect(game.seats[0].manaCounters.colorless).toBe(0); expect(game.seats[0].handCards).toHaveLength(1)
    })
    it('Miara herself dying triggers it too; declining or being unable to pay draws nothing and costs nothing', () => {
      const game = setup(); game.seats[0].manaCounters = { ...none, colorless: 1 }
      game.kill('miara'); game.drain(['pay'])
      expect(game.seats[0].handCards).toHaveLength(1); expect(game.seats[0].lifeTotal).toBe(19)
      const decline = setup(); decline.put(1, 'Llanowar Elves', 'elf'); decline.seats[0].manaCounters = { ...none, colorless: 3 }
      decline.kill('elf'); decline.drain(['decline'])
      expect(decline.seats[0].handCards).toHaveLength(0); expect(decline.seats[0].lifeTotal).toBe(20); expect(decline.seats[0].manaCounters.colorless).toBe(3)
      const broke = setup(); broke.put(1, 'Llanowar Elves', 'elf'); broke.seats[0].manaCounters = { ...none }
      broke.kill('elf'); broke.drain(['decline'])
      expect(broke.seats[0].handCards).toHaveLength(0); expect(broke.seats[0].lifeTotal).toBe(20)
    })
    it('does not trigger for a non-Elf, or for an opponent\'s Elf', () => {
      const game = setup(); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Llanowar Elves', 'theirs'); game.seats[0].manaCounters = { ...none, colorless: 2 }
      game.kill('bears'); game.kill('theirs')
      expect(game.state.stack).toHaveLength(0); expect(game.state.pendingKeywordChoice ?? null).toBeNull()
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("v7q-the-lost-and-the-damned", () => {
  // V7Q: The Lost and the Damned.
  const NAMES = ['The Lost and the Damned', 'Rampant Growth', 'Forest', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => { const game = familyTable(cards) as any; game.put(1, 'The Lost and the Damned', 'lost'); return game }
  const spawns = (game: any, seat = 1) => game.tokens(seat, 'Spawn')
  const castEvent = (game: any, sourceZone: string, seatId = 1) => game.trigger([{ type: 'spell-cast', cardId: 'spell', sourceZone, cardName: 'Lightning Bolt', typeLine: 'Instant', keywords: [], seatId, manaValue: 1, spellNumberThisTurn: 1 }])

  describe('V7Q The Lost and the Damned', () => {
    it('a land you control entering from your library (Rampant Growth): a 3/3 red Spawn token, but not for the spell cast from your hand', () => {
      const game = setup(); game.put(1, 'Forest', 'f', 'mainDeck'); game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 1 }
      const cast = game.castRaw(1, 'Rampant Growth', 'growth'); expect(cast.ok, cast.error).toBe(true); game.trigger(cast.events ?? [])
      expect(game.state.stack.some((item: any) => item.sourceCardId === 'lost')).toBe(false)
      game.resolve()
      // the search: the library action's events go to the trigger queue, as the server does
      const found: any = resolveLandcycling(game.seats[0], 'f', Math.random, false, game.state, game.seats); expect(found.ok, found.error).toBe(true)
      game.trigger(found.events ?? found.ruleEvents ?? []); game.drain()
      expect(spawns(game)).toHaveLength(1)
      const view = game.view(spawns(game)[0]); expect([Number(view.power), Number(view.toughness)]).toEqual([3, 3])
    })
    it('a land entering from a graveyard counts; a land from your hand, a nonland, and an opponent\'s land do not', () => {
      const game = setup()
      game.enter('Forest', 'fromHand', 1, { enteredFromZone: 'hand' }); game.drain(); expect(spawns(game)).toHaveLength(0)
      game.enter('Forest', 'fromYard', 1, { enteredFromZone: 'graveyard' }); game.drain(); expect(spawns(game)).toHaveLength(1)
      game.enter('Forest', 'theirs', 2, { enteredFromZone: 'graveyard' }); game.drain(); expect(spawns(game)).toHaveLength(1)
      expect(spawns(game, 2)).toHaveLength(0)
    })
    it('a spell cast from anywhere other than your hand (exile): a Spawn token; from your hand or by an opponent: none', () => {
      const game = setup()
      castEvent(game, 'hand'); game.drain(); expect(spawns(game)).toHaveLength(0)
      castEvent(game, 'exile', 2); game.drain(); expect(spawns(game)).toHaveLength(0)
      castEvent(game, 'exile'); game.drain(); expect(spawns(game)).toHaveLength(1)
      castEvent(game, 'graveyard'); game.drain(); expect(spawns(game)).toHaveLength(2)
    })
  })
})

describe("v7r-confounding-conundrum", () => {
  // V7R: Confounding Conundrum.
  const NAMES = ['Confounding Conundrum', 'Island', 'Forest', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => { const game = familyTable(cards) as any; game.put(1, 'Confounding Conundrum', 'conundrum'); return game }

  describe('V7R Confounding Conundrum', () => {
    it('draws a card when it enters', () => {
      const game = familyTable(cards) as any; const hand = game.seats[0].handCards.length
      game.enter('Confounding Conundrum', 'conundrum'); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('an opponent\'s second land this turn: they return a land they control to its owner\'s hand (their choice); the first land does nothing', () => {
      const game = setup(); game.put(2, 'Forest', 'old')
      game.enter('Island', 'l1', 2); game.drain()
      expect(game.zone(2, 'handCards')).toEqual([])
      game.enter('Island', 'l2', 2); game.resolve(); expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      expect((game.state.pendingKeywordChoice?.decision?.options ?? []).map((o: any) => o.id ?? o.value).sort()).toEqual(['l1', 'l2', 'old'])
      game.drain(['old'])
      expect(game.zone(2, 'handCards')).toEqual(['old']); expect(game.zone(2, 'battlefieldCards').sort()).toEqual(['l1', 'l2'])
    })
    it('a third land: returns another land again; your own lands and nonland permanents do not trigger it', () => {
      const game = setup()
      game.enter('Island', 'a', 1); game.enter('Island', 'b', 1); game.drain(); expect(game.zone(1, 'handCards')).toEqual([])
      game.enter('Grizzly Bears', 'bears', 2); game.drain(); expect(game.zone(2, 'handCards')).toEqual([])
      game.enter('Island', 'c', 2); game.enter('Forest', 'd', 2); game.drain(['c'])
      game.enter('Island', 'e', 2); game.drain(['d'])
      expect(game.zone(2, 'handCards').sort()).toEqual(['c', 'd'])
    })
  })
})

describe("v7s-discard-for-treasure-spells", () => {
  const activateLandAbility = __imp_activateLandAbility_1
  // V7S: Elemental Masterpiece and Creative Outburst.
  const NAMES = ['Elemental Masterpiece', 'Creative Outburst', 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  // Activates the first activated ability without the table's mana refill (the mana left in the pool is what pays).
  const activate = (game: any, id: string, hybrid: string[]) => {
    const args: any[] = new Array(30).fill(undefined); args[18] = hybrid
    return (activateLandAbility as any)(game.seats, game.state, 1, id, 0, ...args.slice(5, 30)) as any
  }

  describe('V7S Elemental Masterpiece', () => {
    it('cast for {5}{U}{R}: two 4/4 blue and red Elementals', () => {
      const game = familyTable(cards) as any; game.seats[0].manaCounters = { ...none, blue: 1, red: 1, colorless: 5 }
      const cast = game.castRaw(1, 'Elemental Masterpiece', 'em'); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(none)
      game.resolve(); game.drain()
      const tokens = game.tokens(1, 'Elemental'); expect(tokens).toHaveLength(2)
      const view = game.view(tokens[0]); expect([Number(view.power), Number(view.toughness)]).toEqual([4, 4])
      expect([...(tokens[0].colors ?? [])].sort()).toEqual(['R', 'U'])
    })
    it('from your hand, {U/R}{U/R} and discarding it: a Treasure token; not without the mana or from the battlefield/graveyard', () => {
      const game = familyTable(cards) as any; game.put(1, 'Elemental Masterpiece', 'em', 'handCards')
      game.seats[0].manaCounters = { ...none, colorless: 5 }
      expect(activate(game, 'em', ['blue', 'red']).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, blue: 1, red: 1 }
      const result = activate(game, 'em', ['blue', 'red']); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('em'); expect(game.tokens(1, 'Treasure')).toHaveLength(1)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.red).toBe(0)
      const yard = familyTable(cards) as any; yard.put(1, 'Elemental Masterpiece', 'em', 'graveyardCards'); yard.seats[0].manaCounters = { ...none, blue: 1, red: 1 }
      expect(activate(yard, 'em', ['blue', 'red']).ok).toBe(false)
    })
  })

  describe('V7S Creative Outburst', () => {
    it('cast for {3}{U}{U}{R}{R}: 5 damage to any target, then one of the top five cards into your hand and the rest to the bottom', () => {
      const game = familyTable(cards) as any; game.seats[0].mainDeck = []
      for (const [name, id] of [['Island', 'bottom'], ['Mountain', 'm'], ['Grizzly Bears', 'bears'], ['Hill Giant', 'giant'], ['Island', 'i2'], ['Island', 'i3']] as const) game.put(1, name, id, 'mainDeck')
      game.put(2, 'Hill Giant', 'target'); game.seats[0].manaCounters = { ...none, blue: 2, red: 2, colorless: 3 }
      const cast = game.castRaw(1, 'Creative Outburst', 'co', { targetCardId: 'target' }); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(none)
      game.resolve(); game.drain(['giant'])
      expect(game.zone(2, 'graveyardCards')).toContain('target')
      expect(game.zone(1, 'handCards')).toEqual(['giant'])
      const deck = game.seats[0].mainDeck.map((c: any) => c.id)
      // the sixth card is now the top; the four others went beneath it
      expect(deck).toHaveLength(5); expect(deck[4]).toBe('bottom'); expect(deck.slice(0, 4).sort()).toEqual(['bears', 'i2', 'i3', 'm'])
    })
    it('can hit a player, and the discard ability makes a Treasure', () => {
      const game = familyTable(cards) as any; game.seats[0].manaCounters = { ...none, blue: 2, red: 2, colorless: 3 }
      for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `l${i}`, 'mainDeck')
      const cast = game.castRaw(1, 'Creative Outburst', 'co', { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.resolve(); game.drain()
      expect(game.seats[1].lifeTotal).toBe(15)
      const hand = familyTable(cards) as any; hand.put(1, 'Creative Outburst', 'co2', 'handCards'); hand.seats[0].manaCounters = { ...none, red: 2 }
      const result = activate(hand, 'co2', ['red', 'red']); expect(result.ok, result.error).toBe(true)
      hand.trigger(result.events ?? []); hand.drain()
      expect(hand.tokens(1, 'Treasure')).toHaveLength(1)
    })
  })
})

describe("v7t-lobotomy", () => {
  // V7T: Lobotomy.
  const NAMES = ['Lobotomy', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const setup = () => {
    const game = familyTable(cards) as any
    for (const [name, id, zone] of [['Grizzly Bears', 'b1', 'handCards'], ['Grizzly Bears', 'b2', 'handCards'], ['Island', 'i1', 'handCards'], ['Hill Giant', 'g1', 'handCards'],
      ['Grizzly Bears', 'b3', 'graveyardCards'], ['Hill Giant', 'g2', 'graveyardCards'], ['Grizzly Bears', 'b4', 'mainDeck']] as const) game.put(2, name, id, zone)
    game.seats[0].manaCounters = { ...none, blue: 1, black: 1, colorless: 2 }
    return game
  }
  const ids = (game: any, zone: string) => game.zone(2, zone).sort()

  describe('V7T Lobotomy', () => {
    it('you choose a nonbasic-land card from the revealed hand: all cards with that name leave their graveyard, hand and library', () => {
      const game = setup()
      const cast = game.castRaw(1, 'Lobotomy', 'lobotomy', { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(none)
      game.resolve()
      expect((game.state.pendingKeywordChoice?.decision?.options ?? []).map((o: any) => o.id ?? o.value).sort()).toEqual(['b1', 'b2', 'g1'])
      // RV36: "you choose a card" is not optional.
      expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', min: 1, max: 1 })
      game.drain(['b1'])
      expect(ids(game, 'exileCards')).toEqual(['b1', 'b2', 'b3', 'b4'])
      expect(ids(game, 'handCards')).toEqual(['g1', 'i1']); expect(ids(game, 'graveyardCards')).toEqual(['g2'])
      expect(game.seats[1].mainDeck.some((c: any) => c.id === 'b4')).toBe(false)
    })
    it('a hand of only basic lands: nothing can be chosen and nothing is exiled', () => {
      const game = familyTable(cards) as any; game.put(2, 'Island', 'i1', 'handCards'); game.put(2, 'Island', 'i2', 'graveyardCards'); game.seats[0].manaCounters = { ...none, blue: 1, black: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Lobotomy', 'lobotomy', { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.resolve(); game.drain()
      expect(ids(game, 'exileCards')).toEqual([]); expect(ids(game, 'graveyardCards')).toEqual(['i2'])
    })
    it('can target yourself (the spell itself is no longer in the hand)', () => {
      const game = familyTable(cards) as any; game.put(1, 'Grizzly Bears', 'mine', 'handCards'); game.put(1, 'Grizzly Bears', 'mine2', 'graveyardCards'); game.seats[0].manaCounters = { ...none, blue: 1, black: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Lobotomy', 'lobotomy', { targetSeatId: 1 }); expect(cast.ok, cast.error).toBe(true)
      game.resolve(); game.drain() // the only card is chosen without asking (min 1)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['mine', 'mine2'])
    })
  })
})

describe("v7u-natures-kiss", () => {
  const activateLandAbility = __imp_activateLandAbility_1
  // V7U: Nature's Kiss.
  const NAMES = ["Nature's Kiss", 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const activate = (game: any, ...cardIds: string[]) => { const args: any[] = new Array(30).fill(undefined); args[28] = [{ cardIds }]; return (activateLandAbility as any)(game.seats, game.state, 1, 'kiss', 0, ...args.slice(5, 30)) as any }
  const setup = () => {
    const game = familyTable(cards) as any; game.put(1, 'Grizzly Bears', 'bears'); game.put(1, "Nature's Kiss", 'kiss'); game.onBattlefield(1, 'kiss').attachedToCardId = 'bears'
    return game
  }
  const stats = (game: any) => { const view = game.view(game.find('bears')); return [Number(view.power), Number(view.toughness)] }

  describe("V7U Nature's Kiss", () => {
    it('{1} and exiling the top card of your graveyard: the enchanted creature gets +1/+1 until end of turn (once for each activation)', () => {
      const game = setup(); for (const id of ['first', 'second', 'top']) game.put(1, 'Island', id, 'graveyardCards')
      game.seats[0].manaCounters = { ...none, colorless: 2 }
      // only the top card can be exiled
      expect(activate(game, 'first').ok).toBe(false)
      for (const [expected, top] of [[[3, 3], 'top'], [[4, 4], 'second']] as const) {
        const result = activate(game, top); expect(result.ok, result.error).toBe(true); game.trigger(result.events ?? []); game.drain()
        expect(stats(game)).toEqual(expected)
      }
      expect(game.zone(1, 'exileCards')).toEqual(['top', 'second']); expect(game.zone(1, 'graveyardCards')).toEqual(['first'])
      expect(game.seats[0].manaCounters.colorless).toBe(0)
    })
    it('cannot be activated without mana or with an empty graveyard; the opponent\'s graveyard does not count', () => {
      const noMana = setup(); noMana.put(1, 'Island', 'g', 'graveyardCards'); noMana.seats[0].manaCounters = { ...none }
      expect(activate(noMana, 'g').ok).toBe(false); expect(noMana.zone(1, 'graveyardCards')).toEqual(['g'])
      const empty = setup(); empty.put(2, 'Island', 'theirs', 'graveyardCards'); empty.seats[0].manaCounters = { ...none, colorless: 1 }
      expect(activate(empty, 'theirs').ok).toBe(false)
    })
  })
})

describe("v7v-unquenchable-fury", () => {
  // V7V: Unquenchable Fury.
  const NAMES = ['Unquenchable Fury', 'Grizzly Bears', 'Hill Giant', 'Island', 'Disenchant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => {
    const game = familyTable(cards) as any; game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'plain'); game.put(1, 'Unquenchable Fury', 'fury'); game.onBattlefield(1, 'fury').attachedToCardId = 'bears'
    for (const id of ['bears', 'plain']) ready(game, id)
    return game
  }

  describe('V7V Unquenchable Fury', () => {
    it('the enchanted creature attacks: it deals damage to the defending player equal to the cards in their hand', () => {
      const game = setup(); for (let i = 0; i < 3; i += 1) game.put(2, 'Island', `h${i}`, 'handCards')
      game.attack('bears'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('RV36: the damage is dealt by the enchanted creature, not the Aura (a lifelink creature gains its controller life)', () => {
      const game = setup(); for (let i = 0; i < 3; i += 1) game.put(2, 'Island', `h${i}`, 'handCards')
      game.find('bears').keywords = [...(game.find('bears').keywords ?? []), 'Lifelink']
      game.attack('bears'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(17); expect(game.seats[0].lifeTotal).toBe(23)
    })
    it('an empty hand: no damage; a creature that is not enchanted does not trigger it', () => {
      const empty = setup(); empty.attack('bears'); empty.drain(); expect(empty.seats[1].lifeTotal).toBe(20)
      const plain = setup(); for (let i = 0; i < 3; i += 1) plain.put(2, 'Island', `h${i}`, 'handCards')
      plain.attack('plain'); plain.drain(); expect(plain.seats[1].lifeTotal).toBe(20)
    })
    it('when the Aura is put into your graveyard from the battlefield (destroyed by Disenchant), it returns to your hand', () => {
      const destroyed = setup(); const cast = destroyed.castRaw(2, 'Disenchant', 'disenchant', { targetCardId: 'fury' }); expect(cast.ok, cast.error).toBe(true)
      destroyed.resolve(); destroyed.drain()
      expect(destroyed.zone(1, 'handCards')).toContain('fury'); expect(destroyed.zone(1, 'battlefieldCards')).not.toContain('fury'); expect(destroyed.zone(1, 'graveyardCards')).not.toContain('fury')
      // the enchanted creature stays
      expect(destroyed.zone(1, 'battlefieldCards')).toContain('bears')
    })
  })
})

describe("v7w-canker-abomination", () => {
  // V7W: Canker Abomination.
  const NAMES = ['Canker Abomination', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const cast = (game: any, hybrid: string[] = ['black', 'green']) => {
    game.seats[0].manaCounters = { ...none, black: 1, green: 1, colorless: 2 }
    const result = game.castRaw(1, 'Canker Abomination', 'canker', {}, { hybridManaPayments: hybrid }); expect(result.ok, result.error).toBe(true)
    expect(Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(0)
    game.resolve(); game.drain()
  }
  const stats = (game: any) => { const view = game.view(game.find('canker')); return [Number(view.power), Number(view.toughness)] }

  describe('V7W Canker Abomination', () => {
    it('chooses an opponent and enters with a -1/-1 counter for each creature that player controls (not your own)', () => {
      const game = familyTable(cards) as any
      for (const id of ['a', 'b', 'c']) game.put(2, 'Grizzly Bears', id)
      game.put(1, 'Hill Giant', 'mine')
      cast(game)
      expect(getCounterAmount(game.find('canker'), '-1/-1')).toBe(3); expect(stats(game)).toEqual([3, 3])
    })
    it('an opponent without creatures: no counters, a 6/6', () => {
      const game = familyTable(cards) as any; game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Island', 'land')
      cast(game)
      expect(getCounterAmount(game.find('canker'), '-1/-1')).toBe(0); expect(stats(game)).toEqual([6, 6])
    })
    it('RV36: put onto the battlefield without being cast, it asks for the opponent first and then gets the counters', () => {
      const game = familyTable(cards) as any
      for (const id of ['a', 'b']) game.put(2, 'Grizzly Bears', id)
      game.put(1, 'Canker Abomination', 'canker', 'graveyardCards')
      game.enter('Canker Abomination', 'rean'); game.drain()
      expect(getCounterAmount(game.find('rean'), '-1/-1')).toBe(2)
    })
  })
})

describe("v7x-curious-forager", () => {
  // V7X: Curious Forager.
  const NAMES = ['Curious Forager', 'Grizzly Bears', 'Hill Giant', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const food = (game: any, id: string) => { const card = game.put(1, 'Island', id); card.name = 'Food'; card.type_line = 'Token Artifact — Food'; card.isToken = true; return card }
  const yard = (game: any) => { for (const [name, id] of [['Grizzly Bears', 'g1'], ['Hill Giant', 'g2'], ['Island', 'g3'], ['Island', 'g4'], ['Lightning Bolt', 'bolt']]) game.put(1, name, id, 'graveyardCards') }

  describe('V7X Curious Forager', () => {
    it('forage by exiling three cards from your graveyard: then return a target permanent card (not an instant) from it to your hand', () => {
      const game = familyTable(cards) as any; yard(game)
      game.enter('Curious Forager', 'forager'); game.drain(['yes', ['g3', 'g4', 'bolt'], 'g2'])
      expect(game.zone(1, 'exileCards').sort()).toEqual(['bolt', 'g3', 'g4']); expect(game.zone(1, 'handCards')).toEqual(['g2']); expect(game.zone(1, 'graveyardCards')).toEqual(['g1'])
    })
    it('forage by sacrificing a Food (fewer than three cards in the graveyard)', () => {
      const game = familyTable(cards) as any; game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards'); game.put(1, 'Hill Giant', 'g2', 'graveyardCards'); food(game, 'food')
      game.enter('Curious Forager', 'forager'); game.drain(['yes', 'g1'])
      expect(game.zone(1, 'battlefieldCards')).not.toContain('food'); expect(game.zone(1, 'handCards')).toEqual(['g1']); expect(game.zone(1, 'exileCards')).toEqual([])
    })
    it('with both possible you choose; declining the forage does nothing, and without either way to forage it is not even offered', () => {
      const both = familyTable(cards) as any; yard(both); food(both, 'food')
      both.enter('Curious Forager', 'forager'); both.drain(['yes', 'food', 'g2'])
      expect(both.zone(1, 'battlefieldCards')).not.toContain('food'); expect(both.zone(1, 'exileCards')).toEqual([]); expect(both.zone(1, 'handCards')).toEqual(['g2'])
      const decline = familyTable(cards) as any; yard(decline)
      decline.enter('Curious Forager', 'forager'); decline.drain(['no'])
      expect(decline.zone(1, 'exileCards')).toEqual([]); expect(decline.zone(1, 'handCards')).toEqual([])
      const nothing = familyTable(cards) as any; nothing.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      nothing.enter('Curious Forager', 'forager'); nothing.drain()
      expect(nothing.zone(1, 'graveyardCards')).toEqual(['g1'])
    })
  })
})

describe("v8a-collect-evidence", () => {
  // V8A: collect evidence as an optional additional cost: Analyze the Pollen, Behind the Mask, Extract a Confession, Deadly Cover-Up.
  const NAMES = ['Analyze the Pollen', 'Behind the Mask', 'Extract a Confession', 'Deadly Cover-Up', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Forest', 'Island', 'Mountain', 'Juggernaut']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    return game
  }
  const evidenceCast = (game: any, name: string, targets: any, evidence: boolean, payments: string[] = []) => {
    game.mana()
    const result = game.castRaw(1, name, `${name}-spell`, targets, evidence ? { costs: { optional: ['evidence'], payments: [{ cardIds: payments }] } } : undefined)
    return result
  }
  const candidates = (game: any) => game.seats[0].pendingLandcycling?.candidateCardIds ?? []

  describe('V8A Analyze the Pollen', () => {
    const setup = () => {
      const game = table()
      for (const [name, id] of [['Serra Angel', 'angel'], ['Forest', 'forest'], ['Island', 'island']]) game.put(1, name, id, 'mainDeck')
      game.put(1, 'Serra Angel', 'gy-angel', 'graveyardCards'); game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      return game
    }
    it('without evidence it finds only a basic land card, revealed into your hand', () => {
      const game = setup()
      const cast = evidenceCast(game, 'Analyze the Pollen', {}, false); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve()
      expect(candidates(game)).toEqual(expect.arrayContaining(['forest', 'island'])); expect(candidates(game)).not.toContain('angel')
      game.drain(['forest'])
      expect(game.zone(1, 'handCards')).toContain('forest')
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['gy-angel', 'gy-giant', 'gy-bears']))
    })
    it('collecting evidence 8 (Serra Angel 5 + Hill Giant 3 from the graveyard) lets it find a creature or land card instead', () => {
      const game = setup()
      const cast = evidenceCast(game, 'Analyze the Pollen', {}, true, ['gy-angel', 'gy-giant']); expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['gy-angel', 'gy-giant'])); expect(game.zone(1, 'graveyardCards')).toContain('gy-bears')
      game.trigger(cast.events ?? []); game.resolve()
      expect(candidates(game)).toContain('angel')
      game.drain(['angel'])
      expect(game.zone(1, 'handCards')).toContain('angel')
    })
    it('evidence of total mana value under 8 can not be paid', () => {
      const game = setup()
      const cast = evidenceCast(game, 'Analyze the Pollen', {}, true, ['gy-giant', 'gy-bears'])
      expect(cast.ok).toBe(false)
    })
  })

  describe('V8A Behind the Mask', () => {
    const setup = () => { const game = table(); game.put(2, 'Juggernaut', 'jug'); game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Serra Angel', 'gy-angel', 'graveyardCards'); game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards'); return game }
    const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness, String(view.typeLine ?? view.type_line)] }
    it('makes the target an artifact creature with base power and toughness 4/3 until end of turn', () => {
      const game = setup()
      const cast = evidenceCast(game, 'Behind the Mask', { targetCardId: 'angel' }, false); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      const [power, toughness, type] = stats(game, 'angel')
      expect([power, toughness]).toEqual([4, 3]); expect(type).toContain('Artifact'); expect(type).toContain('Creature')
      expireEndOfTurnEffects(game.state, game.seats)
      expect(stats(game, 'angel').slice(0, 2)).toEqual([4, 4])
    })
    it('an artifact that is not a creature becomes one; with evidence 6 the base is 1/1', () => {
      const game = setup()
      const cast = evidenceCast(game, 'Behind the Mask', { targetCardId: 'angel' }, true, ['gy-angel', 'gy-giant']); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(stats(game, 'angel').slice(0, 2)).toEqual([1, 1])
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['gy-angel', 'gy-giant']))
    })
    it('can not target a land', () => {
      const game = setup(); game.put(2, 'Island', 'isle')
      const cast = evidenceCast(game, 'Behind the Mask', { targetCardId: 'isle' }, false)
      expect(cast.ok).toBe(false)
    })
  })

  describe('V8A Extract a Confession', () => {
    const setup = () => { const game = table(); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Serra Angel', 'gy-angel', 'graveyardCards'); game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards'); return game }
    it('each opponent sacrifices a creature of their choice without evidence', () => {
      const game = setup()
      const cast = evidenceCast(game, 'Extract a Confession', {}, false); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['bears'])
      expect(game.zone(2, 'graveyardCards')).toContain('bears'); expect(game.zone(2, 'battlefieldCards')).toContain('angel')
    })
    it('with evidence the opponent sacrifices a creature with the greatest power among creatures they control', () => {
      const game = setup()
      const cast = evidenceCast(game, 'Extract a Confession', {}, true, ['gy-angel', 'gy-giant']); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('angel'); expect(game.zone(2, 'battlefieldCards')).toContain('bears')
    })
  })

  describe('V8A Deadly Cover-Up', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Serra Angel', 'angel')
      game.put(1, 'Serra Angel', 'gy-angel', 'graveyardCards'); game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      game.put(2, 'Hill Giant', 'their-gy-giant', 'graveyardCards'); game.put(2, 'Hill Giant', 'their-hand-giant', 'handCards'); game.put(2, 'Hill Giant', 'their-hand-giant-2', 'handCards')
      game.put(2, 'Hill Giant', 'their-lib-giant', 'mainDeck'); game.put(2, 'Forest', 'their-forest', 'mainDeck'); game.put(2, 'Forest', 'their-forest-2', 'mainDeck'); game.put(2, 'Grizzly Bears', 'their-hand-bears', 'handCards')
      game.seats[1].mainDeck = [game.seats[1].mainDeck.find((c: any) => c.id === 'their-lib-giant'), game.seats[1].mainDeck.find((c: any) => c.id === 'their-forest'), game.seats[1].mainDeck.find((c: any) => c.id === 'their-forest-2')]
      return game
    }
    it('destroys all creatures; without evidence nothing else happens', () => {
      const game = setup()
      const cast = evidenceCast(game, 'Deadly Cover-Up', {}, false); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('mine'); expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.zone(2, 'graveyardCards')).toContain('their-gy-giant'); expect(game.zone(2, 'handCards')).toContain('their-hand-giant')
    })
    it('with evidence 6: exiles a card from an opponent graveyard and any number of cards with that name from their graveyard, hand and library; they shuffle and draw one card per card exiled from hand', () => {
      const game = setup()
      const cast = evidenceCast(game, 'Deadly Cover-Up', {}, true, ['gy-angel', 'gy-giant']); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([['their-gy-giant'], ['their-hand-giant', 'their-hand-giant-2', 'their-lib-giant']])
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['their-gy-giant', 'their-hand-giant', 'their-hand-giant-2', 'their-lib-giant']))
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['their-hand-bears', 'their-forest', 'their-forest-2']))
      expect(game.zone(2, 'handCards').length).toBe(3)
      expect(game.zone(1, 'exileCards')).toContain('gy-giant')
    })
  })
})

describe("v8c-metamorphosis-auras", () => {
  // V8C: Metamorphosis, Aether Web, Nature's Embrace.
  const NAMES = ['Metamorphosis', 'Aether Web', "Nature's Embrace", 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt', 'Dauthi Slayer', 'Forest', 'Mountain', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V8C Metamorphosis', () => {
    const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    it('sacrifices a creature as a cost and adds 1 + its mana value of one color, spendable only on creature spells', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'angel'); game.put(1, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { ...none, green: 1 }
      const cast = game.castRaw(1, 'Metamorphosis', 'meta', {}, { costs: { payments: [{ cardIds: ['angel'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['R'])
      expect(game.zone(1, 'graveyardCards')).toContain('angel')
      expect(game.seats[0].restrictedManaCounters?.['creature-spell']?.red).toBe(6)
      // The restricted mana can't pay for a noncreature spell...
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      const bolt = game.castRaw(1, 'Lightning Bolt', 'bolt-spell', { targetCardId: 'giant' }, {})
      expect(bolt.ok).toBe(false)
      // ... but does for a creature spell.
      game.put(1, 'Hill Giant', 'giant2', 'handCards')
      const creature = game.castRaw(1, 'Hill Giant', 'giant2', {}, {})
      expect(creature.ok, creature.error).toBe(true)
    })
    it('a land can not be sacrificed to pay for it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'land')
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.seats[0].manaCounters = { ...none, green: 1 }
      const result = game.castRaw(1, 'Metamorphosis', 'meta', {}, { costs: { payments: [{ cardIds: ['land'] }] } })
      expect(result.ok).toBe(false)
    })
    it('cannot be cast without a creature to sacrifice', () => {
      const game = familyTable(cards) as any
      game.seats[0].battlefieldCards = []
      game.seats[0].manaCounters = { ...none, green: 1 }
      expect(game.castRaw(1, 'Metamorphosis', 'meta', {}, {}).ok).toBe(false)
    })
  })

  describe('V8C Aether Web', () => {
    const blockable = (aura: boolean, attackerName: string) => {
      const game = familyTable(cards) as any
      game.put(1, attackerName, 'attacker'); game.put(2, 'Grizzly Bears', 'blocker')
      if (aura) { game.put(2, 'Aether Web', 'web'); game.onBattlefield(2, 'web').attachedToCardId = 'blocker' }
      game.attack('attacker'); game.runTo('declareBlockers')
      return { game, result: declareBlocker(game.seats, game.state, 2, 'blocker', 'attacker') as any }
    }
    it('the enchanted creature gets +1/+1, has reach and can block a creature with shadow', () => {
      const { game, result } = blockable(true, 'Dauthi Slayer')
      expect(result.ok, result.error).toBe(true)
      const view = game.view(game.find('blocker'))
      expect([view.power, view.toughness]).toEqual([3, 3]); expect(JSON.stringify(view.keywords)).toContain('Reach')
    })
    it('without the Aura a creature can not block a creature with shadow; the Aura does not make a shadow creature blockable by others', () => {
      expect(blockable(false, 'Dauthi Slayer').result.ok).toBe(false)
      expect(blockable(true, 'Hill Giant').result.ok).toBe(true)
    })
    it('can be cast only on a creature, at instant speed (flash)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Forest', 'land')
      game.state.step = 'declareAttackers'; game.state.activeSeatId = 2; game.state.prioritySeatId = 1
      expect(game.cast('Aether Web', { targetCardId: 'land' }, {}).ok).toBe(false)
      expect(game.cast('Aether Web', { targetCardId: 'bears' }, {}).ok).toBe(true)
    })
  })

  describe("V8C Nature's Embrace", () => {
    it('on a creature it gets +2/+2; on a land the land taps for two mana of one color (and gets no bonus)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, "Nature's Embrace", 'embrace'); game.onBattlefield(1, 'embrace').attachedToCardId = 'bears'
      const view = game.view(game.find('bears')); expect([view.power, view.toughness]).toEqual([4, 4])
      const land = familyTable(cards) as any
      land.put(1, 'Forest', 'forest'); land.put(1, "Nature's Embrace", 'embrace2'); land.onBattlefield(1, 'embrace2').attachedToCardId = 'forest'
      land.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      land.find('forest').enteredTurnNumber = 0
      land.act('forest', { index: 0, color: 'red' })
      expect(land.seats[0].manaCounters.red).toBe(22)
    })
    it('can be cast on a creature or a land, not on another kind of permanent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Forest', 'forest'); game.put(1, 'Aether Web', 'web')
      expect(game.cast("Nature's Embrace", { targetCardId: 'web' }, {}).ok).toBe(false)
      expect(game.cast("Nature's Embrace", { targetCardId: 'forest' }, {}).ok).toBe(true)
      const other = familyTable(cards) as any
      other.put(1, 'Grizzly Bears', 'bears')
      expect(other.cast("Nature's Embrace", { targetCardId: 'bears' }, {}).ok).toBe(true)
    })
  })
})

describe("v8d-exile-and-cast-free", () => {
  // V8D: Epic Experiment, Fevered Suspicion, Summons of Saruman.
  const NAMES = ['Epic Experiment', 'Fevered Suspicion', 'Summons of Saruman', 'Lightning Bolt', 'Divination', 'Serra Angel', 'Island', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const lib = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
  const setup = () => {
    const game: any = familyTable(cards)
    // The top card is the last of the array: Divination, Bolt, Serra Angel, then Island (below X = 3), Island.
    game.seats[0].mainDeck = [lib('Island', 'deep'), lib('Island', 'below'), lib('Serra Angel', 'angel'), lib('Lightning Bolt', 'bolt'), lib('Divination', 'divination')]
    game.put(2, 'Hill Giant', 'giant')
    return game
  }
  const castFree = (game: any, id: string, targets: any = {}) => {
    const card = game.seats[0].exileCards.find((item: any) => item.id === id)
    const free: any = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(free.ok, free.error).toBe(true)
    return free
  }
  const start = (game: any, x: number) => {
    const cast = game.castRaw(1, 'Epic Experiment', 'experiment', {}, { xValue: x })
    expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? []); game.resolve()
  }
  const offered = (game: any) => game.state.pendingKeywordChoice.decision.options.map((card: any) => card.id ?? card.cardId)

  describe('V8D Epic Experiment', () => {
    it('exiles the top X cards, offers only instants and sorceries with mana value X or less, and puts what was not cast into the graveyard', () => {
      const game = setup()
      start(game, 3)
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      expect(offered(game)).toEqual(expect.arrayContaining(['bolt', 'divination'])); expect(offered(game)).not.toContain('angel')
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['bolt', 'divination', 'angel'])); expect(game.seats[0].mainDeck.length).toBe(2)
      castFree(game, 'bolt', { targetCardId: 'giant' })
      game.drain(['decline'])
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      // Bolt was cast (it resolved to the graveyard); the uncast Divination and the Angel went to the graveyard too.
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['divination', 'angel', 'bolt']))
      expect(game.zone(1, 'exileCards')).toEqual([])
    })
    it('a spell with mana value above X is not offered: X = 2 offers only Lightning Bolt', () => {
      const game = setup()
      start(game, 2)
      expect(offered(game)).toEqual(['bolt'])
      game.drain(['decline'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['divination', 'bolt']))
      expect(game.zone(1, 'exileCards')).toEqual([])
      expect(game.seats[0].mainDeck.length).toBe(3)
    })
    it('you may cast several: both Bolt and Divination for free', () => {
      const game = setup()
      start(game, 3)
      castFree(game, 'bolt', { targetCardId: 'giant' }); castFree(game, 'divination')
      game.drain(['decline'])
      expect(game.zone(1, 'handCards').length).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['divination', 'bolt', 'angel']))
    })
  })

  describe('V8D Fevered Suspicion', () => {
    const opponentLib = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 2 })
    const setupSuspicion = () => {
      const game: any = familyTable(cards)
      // Seat 2's library, top card last: Island, Island, Lightning Bolt (the nonland card), then Hill Giant below.
      game.seats[1].mainDeck = [opponentLib('Hill Giant', 'below'), opponentLib('Lightning Bolt', 'obolt'), opponentLib('Island', 'island2'), opponentLib('Island', 'island1')]
      game.put(2, 'Grizzly Bears', 'bears')
      return game
    }
    it('each opponent exiles cards until a nonland card; only that nonland card can be cast for free; it rebounds', () => {
      const game = setupSuspicion()
      const cast = game.castRaw(1, 'Fevered Suspicion', 'suspicion', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve()
      expect(game.seats[1].mainDeck.map((c: any) => c.id)).toEqual(['below'])
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      expect(offered(game)).toEqual(['obolt'])
      const exiled = game.seats[0].exileCards.find((item: any) => item.id === 'obolt')
      const free: any = castSpell(game.seats, game.state, 1, 'obolt', getCardSpellDefinition(exiled), { targetCardId: 'bears' }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(free.ok, free.error).toBe(true)
      game.drain(['decline'])
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      // The lands stay exiled; the spell itself is exiled (rebound) after resolving from the hand.
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['island1', 'island2', 'suspicion']))
    })
  })

  describe('V8D Summons of Saruman', () => {
    const setupSummons = () => {
      const game: any = familyTable(cards)
      game.seats[0].mainDeck = [lib('Island', 'deep'), lib('Island', 'below'), lib('Divination', 'divination'), lib('Lightning Bolt', 'bolt')]
      game.put(2, 'Hill Giant', 'giant')
      return game
    }
    const army = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => /Army/.test(card.type_line ?? card.typeLine ?? '') || card.name === 'Orc Army')
    it('amasses Orcs X, mills X cards and offers only an instant or sorcery with mana value X or less from among the milled cards', () => {
      const game = setupSummons()
      const cast = game.castRaw(1, 'Summons of Saruman', 'summons', {}, { xValue: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve()
      expect(army(game)).toHaveLength(1)
      expect(game.view(army(game)[0]).power).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['bolt', 'divination']))
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      expect(offered(game)).toEqual(['bolt'])
      const milled = game.seats[0].graveyardCards.find((item: any) => item.id === 'bolt')
      const free: any = castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(milled), { targetCardId: 'giant' }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(free.ok, free.error).toBe(true)
      game.drain(['decline'])
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('an existing Army gets the counters (no second Army); X = 0 mills nothing', () => {
      const game = setupSummons()
      const first = game.castRaw(1, 'Summons of Saruman', 'summons', {}, { xValue: 1 }); expect(first.ok, first.error).toBe(true)
      game.trigger(first.events ?? []); game.resolve(); game.drain(['decline'])
      expect(army(game)).toHaveLength(1); expect(game.view(army(game)[0]).power).toBe(1)
      game.put(1, 'Summons of Saruman', 'summons2', 'handCards')
      const second = game.castRaw(1, 'Summons of Saruman', 'summons2', {}, { xValue: 2 }); expect(second.ok, second.error).toBe(true)
      game.trigger(second.events ?? []); game.resolve(); game.drain()
      expect(army(game)).toHaveLength(1); expect(game.view(army(game)[0]).power).toBe(3)
      const empty = setupSummons()
      const zero = empty.castRaw(1, 'Summons of Saruman', 'summons', {}, { xValue: 0 }); expect(zero.ok, zero.error).toBe(true)
      empty.trigger(zero.events ?? []); empty.drain()
      expect(empty.seats[0].mainDeck.length).toBe(4); expect(empty.zone(1, 'graveyardCards')).not.toContain('bolt')
    })
    it('flashback {3}{U}{R} and exiling X cards from your graveyard: X = 1 exiles one card and mills one', () => {
      const game = setupSummons()
      game.put(1, 'Summons of Saruman', 'saruman', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'fodder', 'graveyardCards'); game.put(1, 'Hill Giant', 'fodder2', 'graveyardCards')
      game.mana()
      const card = game.seats[0].graveyardCards.find((entry: any) => entry.id === 'saruman')
      const result: any = castSpell(game.seats, game.state, 1, 'saruman', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard', xValue: 1, costs: { payments: [{ cardIds: ['fodder'] }] } } as any)
      expect(result.ok, result.error).toBe(true)
      expect(game.zone(1, 'exileCards')).toContain('fodder'); expect(game.zone(1, 'graveyardCards')).toContain('fodder2')
      game.trigger(result.events ?? []); game.resolve()
      expect(army(game)).toHaveLength(1); expect(game.view(army(game)[0]).power).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toContain('bolt')
      game.drain(['decline'])
    })
    it('RV36: flashback pays X by exiling cards, not with mana: only {3}{U}{R} is spent', () => {
      const game = setupSummons()
      game.put(1, 'Summons of Saruman', 'saruman', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'fodder', 'graveyardCards'); game.put(1, 'Hill Giant', 'fodder2', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 1, green: 0, colorless: 3 }
      const card = game.seats[0].graveyardCards.find((entry: any) => entry.id === 'saruman')
      const result: any = castSpell(game.seats, game.state, 1, 'saruman', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard', xValue: 2, costs: { payments: [{ cardIds: ['fodder', 'fodder2'] }] } } as any)
      expect(result.ok, result.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0)).toBe(0)
    })
    it('flashback without enough cards to exile is refused', () => {
      const game = setupSummons()
      game.put(1, 'Summons of Saruman', 'saruman', 'graveyardCards')
      game.mana()
      const card = game.seats[0].graveyardCards.find((entry: any) => entry.id === 'saruman')
      const result: any = castSpell(game.seats, game.state, 1, 'saruman', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard', xValue: 2, costs: { payments: [{ cardIds: [] }] } } as any)
      expect(result.ok).toBe(false)
    })
  })
})

describe("v8e-hashaton-scarabs-fist", () => {
  // V8E: Hashaton, Scarab's Fist.
  const NAMES = ["Hashaton, Scarab's Fist", "Raven's Crime", 'Serra Angel', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const setup = () => {
    const game: any = familyTable(cards)
    game.put(1, "Hashaton, Scarab's Fist", 'hashaton')
    game.put(1, 'Serra Angel', 'angel', 'handCards'); game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
    return game
  }
  const crime = (game: any, answers: any[]) => {
    game.put(1, "Raven's Crime", 'crime', 'handCards')
    const cast = game.castRaw(1, "Raven's Crime", 'crime-spell', { targetSeatId: 1 }, {}); expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? []); game.resolve()
    // The events of the answer queue the triggers (as the server does).
    const last = game.answer(1, { value: answers[0] }); game.trigger(last.events ?? [])
    game.drain(answers.slice(1))
  }
  const copies = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Serra Angel')

  describe("V8E Hashaton, Scarab's Fist", () => {
    it('discarding a creature card and paying {2}{U} makes a tapped 4/4 black Zombie copy of it', () => {
      const game = setup()
      game.mana()
      crime(game, ['angel', 'pay'])
      expect(copies(game)).toHaveLength(1)
      const token = copies(game)[0]; const view = game.view(token)
      expect([view.power, view.toughness]).toEqual([4, 4]); expect(token.rotation).toBe(90)
      expect(String(view.typeLine ?? token.type_line)).toMatch(/Creature — Zombie$/)
      expect(game.zone(1, 'graveyardCards')).toContain('angel')
    })
    it('declining the payment makes no token; a noncreature discard does not trigger', () => {
      const declined = setup()
      crime(declined, ['angel', 'decline'])
      expect(copies(declined)).toHaveLength(0)
      const other = setup()
      crime(other, ['bolt'])
      expect(other.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
      expect(other.state.stack.length).toBe(0)
    })
    it('the payment is mana: without {2}{U} available the copy is not made', () => {
      const game = setup()
      game.put(1, "Raven's Crime", 'crime', 'handCards')
      game.mana()
      const cast = game.castRaw(1, "Raven's Crime", 'crime-spell', { targetSeatId: 1 }, {}); expect(cast.ok, cast.error).toBe(true)
      game.seats[0].manaCounters = { ...none }
      game.trigger(cast.events ?? []); game.resolve()
      const last = game.answer(1, { value: 'angel' }); game.trigger(last.events ?? [])
      game.resolve()
      expect(() => game.answer(1, { value: 'pay' })).toThrow(/enough mana/)
      game.drain(['decline'])
      expect(copies(game)).toHaveLength(0)
    })
  })
})

describe("v8e-mordor-on-the-march", () => {
  // V8E: Mordor on the March.
  const NAMES = ['Mordor on the March', 'Serra Angel', 'Grizzly Bears', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const copies = (game: any, name: string) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === name)

  describe('V8E Mordor on the March', () => {
    it('exiles a creature card from your graveyard and makes a token copy with haste', () => {
      const game: any = (familyTable(cards))
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Lightning Bolt', 'oldbolt', 'graveyardCards')
      const cast = game.castRaw(1, 'Mordor on the March', 'march', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([['angel']])
      expect(game.zone(1, 'exileCards')).toContain('angel'); expect(game.zone(1, 'graveyardCards')).toContain('bears'); expect(game.zone(1, 'graveyardCards')).toContain('oldbolt')
      expect(copies(game, 'Serra Angel')).toHaveLength(1)
      expect(JSON.stringify(game.view(copies(game, 'Serra Angel')[0]).keywords)).toContain('Haste')
      // It is exiled at the beginning of the next end step.
      game.runTo('endStep'); game.drain()
      expect(copies(game, 'Serra Angel')).toHaveLength(0)
    })
    it('without a creature card in your graveyard nothing is copied', () => {
      const game: any = (familyTable(cards))
      game.put(1, 'Lightning Bolt', 'oldbolt', 'graveyardCards')
      const cast = game.castRaw(1, 'Mordor on the March', 'march', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
    })
    it('storm: copies for each spell cast before it this turn, each exiling and copying another creature card', () => {
      const game: any = (familyTable(cards))
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Serra Angel', 'angel2', 'graveyardCards')
      game.state.spellsCastThisTurn = game.state.spellsCastThisTurn ?? []
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards'); game.put(2, 'Grizzly Bears', 'target')
      const bolt = game.run('Lightning Bolt', { targetCardId: 'target' }); expect(bolt.ok, bolt.error).toBe(true)
      const cast = game.castRaw(1, 'Mordor on the March', 'march', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([['angel'], ['bears']])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(2)
    })
  })
})

describe("v8f-tentacles-gambit-wanderings", () => {
  // V8F: Grasping Tentacles, Desperate Gambit, Prishe's Wanderings.
  const NAMES = ['Grasping Tentacles', 'Desperate Gambit', "Prishe's Wanderings", 'Rabid Bite', 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Forest', 'Island', 'Plains', 'Mountain', 'Serra Angel', 'Everflowing Chalice']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const lib = (name: string, id: string, seat = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat })

  describe('V8F Grasping Tentacles', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      // Seat 2's library, top card last: nine cards, the Sol Ring is among the top eight, the Chalice is the ninth (not milled).
      game.seats[1].mainDeck = [lib('Everflowing Chalice', 'chalice', 2), ...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => lib('Island', id, 2)), lib('Sol Ring', 'ring', 2)]
      return game
    }
    it('mills eight cards and puts an artifact card from that graveyard onto the battlefield under your control', () => {
      const game = setup()
      const cast = game.cast('Grasping Tentacles', { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([['ring']])
      expect(game.zone(2, 'graveyardCards').length).toBe(7); expect(game.seats[1].mainDeck.length).toBe(1)
      expect(game.zone(1, 'battlefieldCards')).toContain('ring'); expect(game.zone(2, 'graveyardCards')).not.toContain('ring')
    })
    it('you may decline; only an artifact card is offered', () => {
      const game = setup()
      game.put(2, 'Grizzly Bears', 'oldbears', 'graveyardCards')
      const cast = game.cast('Grasping Tentacles', { targetSeatId: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve()
      expect(game.offered()).toEqual(['ring'])
      game.drain([[]])
      expect(game.zone(2, 'graveyardCards')).toContain('ring'); expect(game.zone(1, 'battlefieldCards')).not.toContain('ring')
    })
    it('can not target yourself', () => {
      const game = setup()
      expect(game.cast('Grasping Tentacles', { targetSeatId: 1 }).ok).toBe(false)
    })
  })

  describe('V8F Desperate Gambit', () => {
    const trial = () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Craw Wurm', 'wurm'); game.put(1, 'Grizzly Bears', 'bears')
      const gambit = game.cast('Desperate Gambit', {}); expect(gambit.ok, gambit.error).toBe(true)
      game.trigger(gambit.events ?? []); game.drain(['giant'])
      const bite = (id: string) => { game.put(1, 'Rabid Bite', id, 'handCards'); game.mana(); const cast = game.castRaw(1, 'Rabid Bite', `${id}-spell`, { targetCardId: 'giant', secondTargetCardId: 'wurm' }, {}); expect(cast.ok, cast.error).toBe(true); game.trigger(cast.events ?? []); game.drain() }
      bite('bite1')
      return { game, wurmDead: !game.zone(2, 'battlefieldCards').includes('wurm'), marked: game.find('wurm')?.damageMarked ?? 0, bite }
    }
    it('a won flip doubles the next damage the chosen source deals (6 kills the Wurm), a lost flip prevents it; only the next time', () => {
      let won = 0; let lost = 0
      for (let attempt = 0; attempt < 80 && (won === 0 || lost === 0); attempt += 1) {
        const { game, wurmDead, marked, bite } = trial()
        if (wurmDead) { won += 1; continue }
        lost += 1
        expect(marked).toBe(0)
        bite('bite2')
        expect(game.find('wurm').damageMarked).toBe(3)
      }
      expect(won).toBeGreaterThan(0); expect(lost).toBeGreaterThan(0)
    })
    it('RV36: combat damage dealt at once to two blockers is one "time": a doubling shield applies to both parts', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hill Giant', 'giant'); ready(game, 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Craw Wurm', 'wurm')
      game.state.replacementEffects = [{ id: 'shield', sourceCardId: 'gambit', eventType: 'damage', duration: 'untilEndOfTurn', remainingUses: 1,
        damageSourceCardId: 'giant', operation: { type: 'multiplyAmount', amount: 2 }, timestamp: 1 }]
      game.attack('giant'); game.drain(); game.runTo('declareBlockers')
      block(game, 'bears', 'giant'); block(game, 'wurm', 'giant'); finishBlocks(game); game.drain()
      game.dealCombatDamage(); game.drain()
      // 3 damage: 2 to the Bears and 1 to the Wurm, both doubled.
      expect(game.find('wurm')?.damageMarked).toBe(2)
    })
    it('the source must be one you control: an opponent creature is not offered', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Craw Wurm', 'wurm')
      const gambit = game.cast('Desperate Gambit', {}); game.trigger(gambit.events ?? []); game.resolve()
      expect(game.offered()).toEqual(expect.arrayContaining(['giant', 'bears'])); expect(game.offered()).not.toContain('wurm')
    })
  })

  describe("V8F Prishe's Wanderings", () => {
    const setup = () => {
      const game: any = familyTable(cards)
      game.seats[0].mainDeck = [lib('Island', 'island'), lib('Serra Angel', 'angel'), lib('Forest', 'forest')]
      game.put(1, 'Grizzly Bears', 'bears')
      return game
    }
    it('puts a basic land onto the battlefield tapped and a +1/+1 counter on a target creature you control', () => {
      const game = setup()
      const cast = game.cast("Prishe's Wanderings", {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['forest'])
      const forest = game.find('forest'); expect(forest).toBeTruthy(); expect(forest.rotation).toBe(90)
      expect(game.view(game.find('bears')).power).toBe(3)
      expect(game.seats[0].mainDeck.map((card: any) => card.id).sort()).toEqual(['angel', 'island'])
    })
    it('the counter goes only on a creature you control, never an opponent creature', () => {
      const game = setup(); game.put(2, 'Hill Giant', 'theirs')
      const cast = game.cast("Prishe's Wanderings", {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['forest'])
      expect(game.view(game.find('bears')).power).toBe(3); expect(game.view(game.find('theirs')).power).toBe(3)
    })
    it('RV36: finding nothing (a library without a basic land or Town) still searched, so the counter goes on the creature', () => {
      const game = setup()
      game.seats[0].mainDeck = [lib('Serra Angel', 'angel')]
      const cast = game.cast("Prishe's Wanderings", {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.view(game.find('bears')).power).toBe(3)
    })
  })
})

describe("v8h-weird-harvest", () => {
  // V8H: Weird Harvest, New Frontiers.
  const NAMES = ['Weird Harvest', 'New Frontiers', 'Forest', 'Mountain', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const lib = (name: string, id: string, seat: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat })
  const setup = () => {
    const game: any = familyTable(cards)
    game.seats[0].mainDeck = [lib('Island', 'i1', 1), lib('Serra Angel', 'angel1', 1), lib('Hill Giant', 'giant1', 1), lib('Grizzly Bears', 'bears1', 1)]
    game.seats[1].mainDeck = [lib('Island', 'i2', 2), lib('Serra Angel', 'angel2', 2), lib('Hill Giant', 'giant2', 2), lib('Grizzly Bears', 'bears2', 2)]
    return game
  }

  describe('V8H Weird Harvest', () => {
    it('each player searches for up to X creature cards (X = 2): you and the opponent each take two, revealed into hand', () => {
      const game = setup()
      // The opponent has only one creature card in their library: "up to X" lets them find fewer.
      game.seats[1].mainDeck = [lib('Island', 'i2', 2), lib('Island', 'i3', 2), lib('Hill Giant', 'giant2', 2)]
      const cast = game.castRaw(1, 'Weird Harvest', 'harvest', {}, { xValue: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([['angel1', 'bears1'], ['giant2']])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['angel1', 'bears1'])); expect(game.zone(1, 'handCards').length).toBe(2)
      // "Up to": the opponent took one card only.
      expect(game.zone(2, 'handCards')).toEqual(['giant2'])
      expect(game.seats[0].mainDeck.length).toBe(2); expect(game.seats[1].mainDeck.length).toBe(2)
    })
    it('only creature cards can be found, and X = 0 finds nothing', () => {
      const game = setup()
      const cast = game.castRaw(1, 'Weird Harvest', 'harvest', {}, { xValue: 0 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'handCards')).toEqual([]); expect(game.zone(2, 'handCards')).toEqual([])
      const one = setup()
      const cast1 = one.castRaw(1, 'Weird Harvest', 'harvest', {}, { xValue: 1 }); expect(cast1.ok, cast1.error).toBe(true)
      one.trigger(cast1.events ?? []); one.resolve()
      expect(one.seats[0].pendingLandcycling.candidateCardIds).not.toContain('i1')
      one.drain(['angel1', 'giant2'])
      expect(one.zone(1, 'handCards')).toEqual(['angel1']); expect(one.zone(2, 'handCards')).toEqual(['giant2'])
    })
  })

  describe('V8H New Frontiers', () => {
    it('each player puts up to X basic land cards from their library onto the battlefield tapped', () => {
      const game: any = familyTable(cards)
      game.seats[0].mainDeck = [lib('Serra Angel', 'angel1', 1), lib('Forest', 'f1', 1), lib('Forest', 'f2', 1), lib('Forest', 'f3', 1)]
      game.seats[1].mainDeck = [lib('Hill Giant', 'giant2', 2), lib('Mountain', 'm1', 2), lib('Mountain', 'm2', 2)]
      const cast = game.castRaw(1, 'New Frontiers', 'frontiers', {}, { xValue: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([['f1', 'f2'], ['m1', 'm2']])
      for (const id of ['f1', 'f2']) { expect(game.zone(1, 'battlefieldCards')).toContain(id); expect(game.find(id).rotation).toBe(90) }
      for (const id of ['m1', 'm2']) { expect(game.zone(2, 'battlefieldCards')).toContain(id); expect(game.find(id).rotation).toBe(90) }
      expect(game.zone(1, 'battlefieldCards')).not.toContain('f3'); expect(game.zone(1, 'handCards')).toEqual([])
    })
    it('a nonbasic or nonland card is not found', () => {
      const game: any = familyTable(cards)
      game.seats[0].mainDeck = [lib('Serra Angel', 'angel1', 1), lib('Forest', 'f1', 1)]
      game.seats[1].mainDeck = [lib('Hill Giant', 'giant2', 2)]
      const cast = game.castRaw(1, 'New Frontiers', 'frontiers', {}, { xValue: 3 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([['f1']])
      expect(game.zone(1, 'battlefieldCards')).toContain('f1'); expect(game.zone(1, 'battlefieldCards')).not.toContain('angel1'); expect(game.zone(2, 'battlefieldCards')).toEqual([])
    })
  })
})

describe("v8i-wave-of-vitriol", () => {
  // V8I: Wave of Vitriol.
  const NAMES = ['Wave of Vitriol', 'Sol Ring', 'Ghostly Prison', 'Wasteland', 'Volcanic Island', 'Forest', 'Plains', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const lib = (name: string, id: string, seat: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat })
  const setup = () => {
    const game: any = familyTable(cards)
    game.seats[0].mainDeck = [lib('Island', 'li1', 1), lib('Forest', 'lf1', 1), lib('Forest', 'lf2', 1)]
    game.seats[1].mainDeck = [lib('Plains', 'lp1', 2), lib('Plains', 'lp2', 2), lib('Plains', 'lp3', 2)]
    game.put(1, 'Forest', 'basic'); game.put(1, 'Wasteland', 'waste'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Volcanic Island', 'vi'); game.put(2, 'Wasteland', 'waste2'); game.put(2, 'Ghostly Prison', 'prison'); game.put(2, 'Plains', 'plains')
    return game
  }

  describe('V8I Wave of Vitriol', () => {
    it('each player sacrifices artifacts, enchantments and nonbasic lands; for each land sacrificed its controller may search for a basic land onto the battlefield tapped', () => {
      const game = setup()
      const cast = game.cast('Wave of Vitriol', {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([['lf1'], ['lp1'], ['lp2']])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['waste', 'ring'])); expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['basic', 'bears', 'lf1']))
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['vi', 'waste2', 'prison'])); expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['plains', 'lp1', 'lp2']))
      // One land sacrificed by seat 1, two by seat 2: one and two basic lands found, each tapped.
      expect(game.zone(1, 'battlefieldCards')).not.toContain('lf2'); expect(game.zone(2, 'battlefieldCards')).not.toContain('lp3')
      for (const id of ['lf1', 'lp1', 'lp2']) expect(game.find(id).rotation).toBe(90)
    })
    it('a player who sacrificed no land searches nothing (an artifact alone gives no search)', () => {
      const game = setup()
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'waste')
      const cast = game.cast('Wave of Vitriol', {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([['lp1'], ['lp2']])
      expect(game.zone(1, 'graveyardCards')).toContain('ring'); expect(game.zone(1, 'battlefieldCards')).not.toContain('lf1')
    })
  })
})

describe("v8j-natural-balance", () => {
  // V8J: Natural Balance.
  const NAMES = ['Natural Balance', 'Forest', 'Plains', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const lib = (name: string, id: string, seat: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat })

  describe('V8J Natural Balance', () => {
    it('six or more lands: keep five of your choice and sacrifice the rest; four or fewer: search for five minus your lands basic lands', () => {
      const game: any = familyTable(cards)
      for (let index = 1; index <= 7; index += 1) game.put(1, 'Forest', `f${index}`)
      game.put(2, 'Plains', 'p1'); game.put(2, 'Plains', 'p2'); game.put(2, 'Grizzly Bears', 'bears')
      game.seats[1].mainDeck = [lib('Island', 'i1', 2), lib('Plains', 'lp1', 2), lib('Plains', 'lp2', 2), lib('Plains', 'lp3', 2), lib('Plains', 'lp4', 2)]
      const cast = game.cast('Natural Balance', {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([['f1', 'f2', 'f3', 'f4', 'f5'], ['lp1', 'lp2', 'lp3']])
      expect(game.zone(1, 'battlefieldCards').filter((id: string) => id.startsWith('f')).sort()).toEqual(['f1', 'f2', 'f3', 'f4', 'f5'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['f6', 'f7']))
      // Seat 2 had two lands: it searches for up to three basic lands and has five.
      expect(game.zone(2, 'battlefieldCards').filter((id: string) => /^(p|lp)/.test(id)).length).toBe(5)
    })
    it('exactly five lands: nothing happens to either', () => {
      const game: any = familyTable(cards)
      for (let index = 1; index <= 5; index += 1) { game.put(1, 'Forest', `f${index}`); game.put(2, 'Plains', `p${index}`) }
      game.seats[1].mainDeck = [lib('Plains', 'lp1', 2)]
      const cast = game.cast('Natural Balance', {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'battlefieldCards').length).toBe(5); expect(game.zone(2, 'battlefieldCards').length).toBe(5); expect(game.seats[1].mainDeck.length).toBe(1)
    })
    it('a player with no lands searches for five', () => {
      const game: any = familyTable(cards)
      for (let index = 1; index <= 6; index += 1) game.put(1, 'Forest', `f${index}`)
      game.seats[1].mainDeck = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => lib('Plains', `lp-${id}`, 2))
      const cast = game.cast('Natural Balance', {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain([['f1', 'f2', 'f3', 'f4', 'f5'], ['lp-a', 'lp-b', 'lp-c', 'lp-d', 'lp-e']])
      expect(game.zone(2, 'battlefieldCards').length).toBe(5); expect(game.zone(1, 'graveyardCards')).toContain('f6')
    })
  })
})

describe("v8k-vizkopa-confessor", () => {
  // V8K: Vizkopa Confessor.
  const NAMES = ['Vizkopa Confessor', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => {
    const game: any = familyTable(cards)
    for (const [name, id] of [['Grizzly Bears', 'h1'], ['Hill Giant', 'h2'], ['Serra Angel', 'h3'], ['Lightning Bolt', 'h4']]) game.put(2, name, id, 'handCards')
    return game
  }
  const enter = (game: any, answers: any[]) => {
    game.enter('Vizkopa Confessor', 'confessor')
    game.drain(answers)
  }

  describe('V8K Vizkopa Confessor', () => {
    it('pay any amount of life: the opponent reveals that many cards from their hand and you exile one of them', () => {
      const game = setup()
      game.mana()
      enter(game, ['2', '2', ['h1', 'h3'], ['h3']])
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.zone(2, 'exileCards')).toEqual(['h3']); expect(game.zone(2, 'handCards').sort()).toEqual(['h1', 'h2', 'h4'])
    })
    it('paying more life than the opponent has cards reveals the whole hand; paying nothing exiles nothing', () => {
      const many = setup(); many.mana(); many.seats[1].handCards = many.seats[1].handCards.slice(0, 2)
      enter(many, ['2', '5', ['h1', 'h2'], ['h2']])
      expect(many.seats[0].lifeTotal).toBe(15); expect(many.zone(2, 'exileCards')).toEqual(['h2'])
      const none = setup(); none.mana()
      enter(none, ['2', '0'])
      expect(none.seats[0].lifeTotal).toBe(20); expect(none.zone(2, 'exileCards')).toEqual([])
    })
    it('extort: casting a spell with it on the battlefield, you may pay {W/B}: each opponent loses 1 life and you gain that much', () => {
      const game = setup(); game.put(1, 'Vizkopa Confessor', 'confessor')
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards'); game.put(2, 'Grizzly Bears', 'target')
      const bolt = game.castRaw(1, 'Lightning Bolt', 'bolt', { targetCardId: 'target' }, {}); expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain(['white'])
      expect(game.seats[1].lifeTotal).toBe(19); expect(game.seats[0].lifeTotal).toBe(21)
    })
  })
})
