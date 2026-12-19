// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardAdventureSpellDefinition, getCardSpellDefinition, hasNoMaximumHandSize } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'
import { advance, offered } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("l1a-beginning-of-a", () => {
  // L1A: "at the beginning of ..." triggers with their conditions and effects (round 28, package L1).
  let cards: Map<string, any>
  const NAMES = ['Scorpion, Seething Striker', 'Duke Ulder Ravengard', 'Sinister Gnarlbark', 'Breeding Pit', 'Feedback', 'Desecration Demon',
    'Haliya, Guided by Light', 'Wall of Resistance', 'Urborg Stalker', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Swamp',
    'Lightning Bolt', 'Shock', 'Pacifism', 'Ornithopter', 'Gravedigger',
    'Slow Motion', 'Soul Tithe', 'Canopy Gargantuan', 'Elfhame Sanctuary', 'Priest of the Wakening Sun', 'Argentum Masticore', 'Living Brain, Mechanical Marvel',
    "Summoner's Sending", 'Rent Is Due', 'Innocuous Researcher', 'Ripjaw Raptor', 'Mind Stone', 'Bonesplitter', 'Forest', 'Plains']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  // Resolves the stack, answering pending choices from `answers` (or 'no' / the first option).
  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const decision = choice.decision ?? {}
        const options = (decision.options ?? []).map((option: any) => option.value ?? option.id)
        const fallback = decision.type === 'chooseObjects' ? { cardIds: options.slice(0, decision.min ?? 0) }
          : decision.type === 'payCost' ? { value: 'decline' }
            : { value: options.includes('no') || !options.length ? 'no' : options[0] }
        answer(game, choice.chooserSeatId, answers.length ? answers.shift() : fallback)
      }
      else resolveOnce(game)
    }
  }
  // Answers a pending choice with the triggers it causes queued (as the server does).
  const answer = (game: any, seatId: number, choice: any) => {
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, seatId, choice, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
  }
  // Resolves the top of the stack with its triggers queued once (as the server does; the table's resolve queues them a second time).
  const resolveOnce = (game: any) => {
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  // Moves the game one real step on: the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const upkeep = (game: any, seat: number) => nextStep(game, 'untap', seat)
  const endStep = (game: any, seat: number) => nextStep(game, 'postcombatMain', seat)
  const beginCombat = (game: any, seat: number) => nextStep(game, 'precombatMain', seat)

  const life = (game: any, seat: number) => game.seats[seat - 1].lifeTotal
  const counters = (card: any, type: string) => getCounterAmount(card, type)
  const refill = (game: any, seat = 1) => { game.seats[seat - 1].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }
  const prompt = (game: any) => game.state.pendingKeywordChoice?.decision
  const bolt = (game: any, target: string, spell = 'Lightning Bolt') => {
    refill(game)
    const cast = game.cast(1, spell, `${spell}-${target}`, { targetCardId: target })
    expect(cast.ok, cast.error).toBe(true)
    drain(game)
  }

  describe('L1A end-step triggers', () => {
    it('Scorpion: if a creature died this turn, the target creature you control connives; nothing without a death or on the opponent\'s turn', () => {
      const quiet = table()
      quiet.put(1, 'Scorpion, Seething Striker', 'scorpion'); quiet.put(1, 'Grizzly Bears', 'bears')
      endStep(quiet, 1)
      expect(quiet.state.stack).toHaveLength(0)
      expect(prompt(quiet)).toBeUndefined()
      const game = table()
      game.put(1, 'Scorpion, Seething Striker', 'scorpion'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Serra Angel', 'pitch', 'handCards')
      bolt(game, 'giant')
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      endStep(game, 2)
      expect(game.state.stack).toHaveLength(0)
      const opponentTargets = table()
      opponentTargets.put(1, 'Scorpion, Seething Striker', 'scorpion'); opponentTargets.put(2, 'Grizzly Bears', 'theirs')
      opponentTargets.state.creaturesDiedThisTurn = 1
      endStep(opponentTargets, 1)
      expect((prompt(opponentTargets)?.options ?? []).map((option: any) => option.value)).not.toContain('theirs')
      game.state.creaturesDiedThisTurn = 1
      endStep(game, 1)
      expect(prompt(game).options.map((option: any) => option.value).sort()).toEqual(['bears', 'scorpion'])
      const hand = game.seats[0].handCards.length
      drain(game, [{ value: 'bears' }, { value: 'pitch' }])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('pitch')
      expect(game.seats[0].handCards.length).toBe(hand)
      expect(counters(game.onBattlefield(1, 'bears'), '+1/+1')).toBe(1)
    })
    it('Sinister Gnarlbark draws a card and puts a -1/-1 counter on a creature you control at your end step only', () => {
      const game = table()
      game.put(1, 'Sinister Gnarlbark', 'gnarl'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      endStep(game, 2)
      expect(game.state.stack).toHaveLength(0)
      endStep(game, 1)
      const hand = game.seats[0].handCards.length
      resolveOnce(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(prompt(game).type).toBe('chooseObjects')
      expect(prompt(game).min).toBe(1)
      expect(prompt(game).options.map((option: any) => option.id).sort()).toEqual(['bears', 'gnarl'])
      drain(game, [{ cardIds: ['bears'] }])
      expect(counters(game.onBattlefield(1, 'bears'), '-1/-1')).toBe(1)
      expect(counters(game.onBattlefield(2, 'giant'), '-1/-1')).toBe(0)
    })
    it('Breeding Pit makes a 0/1 black Thrull at your end step and is sacrificed at upkeep unless {B}{B} is paid', () => {
      const game = table()
      game.put(1, 'Breeding Pit', 'pit')
      endStep(game, 1); drain(game)
      const thrulls = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Thrull')
      expect(thrulls).toHaveLength(1)
      expect(game.view(thrulls[0])).toMatchObject({ power: 0, toughness: 1 })
      endStep(game, 2); drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Thrull')).toHaveLength(1)
      upkeep(game, 1)
      refill(game)
      drain(game, [{ value: 'pay' }])
      expect(game.onBattlefield(1, 'pit')).toBeDefined()
      expect(game.seats[0].manaCounters.black).toBe(7)
      upkeep(game, 1); drain(game, [{ value: 'decline' }])
      expect(game.onBattlefield(1, 'pit')).toBeUndefined()
    })
    it('Haliya gains 1 life for each creature or artifact you control entering, and draws at your end step only with 3 or more life gained', () => {
      const game = table()
      game.put(1, 'Haliya, Guided by Light', 'haliya')
      game.trigger([{ type: 'permanent-entered', cardId: 'haliya', seatId: 1 }]); drain(game)
      expect(life(game, 1)).toBe(21)
      game.put(1, 'Ornithopter', 'thopter')
      game.trigger([{ type: 'permanent-entered', cardId: 'thopter', seatId: 1 }]); drain(game)
      game.put(2, 'Grizzly Bears', 'theirs')
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2 }]); drain(game)
      expect(life(game, 1)).toBe(22)
      let hand = game.seats[0].handCards.length
      endStep(game, 1); drain(game)
      expect(game.seats[0].handCards.length).toBe(hand)
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 1 }]); drain(game)
      expect(life(game, 1)).toBe(23)
      hand = game.seats[0].handCards.length
      endStep(game, 1); drain(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('Wall of Resistance gets a +0/+1 counter at each end step only if it was dealt damage this turn', () => {
      const game = table()
      const wall = game.put(1, 'Wall of Resistance', 'wall')
      endStep(game, 2)
      expect(game.state.stack).toHaveLength(0)
      bolt(game, 'wall', 'Shock')
      expect(game.onBattlefield(1, 'wall')).toBeDefined()
      endStep(game, 2); drain(game)
      expect(counters(wall, '+0/+1')).toBe(1)
      expect(game.view(wall).toughness).toBe(4)
    })
  })

  describe('L1A upkeep and combat triggers', () => {
    it('Feedback deals 1 damage to the enchanted enchantment\'s controller at their upkeep only', () => {
      const game = table()
      game.put(2, 'Pacifism', 'pacifism')
      const aura = game.put(1, 'Feedback', 'feedback')
      aura.attachedToCardId = 'pacifism'
      upkeep(game, 1); drain(game)
      expect(life(game, 1)).toBe(20)
      expect(life(game, 2)).toBe(20)
      upkeep(game, 2); drain(game)
      expect(life(game, 2)).toBe(19)
      expect(life(game, 1)).toBe(20)
      // Enchant enchantment: a creature is not a legal target.
      game.put(2, 'Grizzly Bears', 'bears')
      refill(game)
      expect(game.cast(1, 'Feedback', 'second', { targetCardId: 'bears' }).ok).toBe(false)
    })
    it('Urborg Stalker deals 1 damage at each upkeep to the player only if they control a nonblack, nonland permanent', () => {
      const game = table()
      game.put(1, 'Urborg Stalker', 'stalker'); game.put(2, 'Swamp', 'swamp'); game.put(2, 'Gravedigger', 'digger')
      upkeep(game, 2)
      expect(game.state.stack).toHaveLength(0)
      upkeep(game, 1)
      expect(game.state.stack).toHaveLength(0)
      game.put(2, 'Grizzly Bears', 'bears')
      upkeep(game, 2); drain(game)
      expect(life(game, 2)).toBe(19)
      game.put(1, 'Ornithopter', 'thopter')
      upkeep(game, 1); drain(game)
      expect(life(game, 1)).toBe(19)
    })
    it('Duke Ulder gives another target creature you control haste and myriad until end of turn', () => {
      const game = table()
      game.put(1, 'Duke Ulder Ravengard', 'duke'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      beginCombat(game, 1)
      const options = (prompt(game)?.options ?? []).map((option: any) => option.value)
      expect(options).not.toContain('duke')
      expect(options).not.toContain('giant')
      drain(game, [{ value: 'bears' }])
      const keywords = (game.view(game.onBattlefield(1, 'bears')).keywords ?? []).map((keyword: string) => keyword.toLowerCase())
      expect(keywords).toEqual(expect.arrayContaining(['haste', 'myriad']))
      const empty = table()
      empty.put(2, 'Duke Ulder Ravengard', 'duke'); empty.put(2, 'Grizzly Bears', 'bears')
      beginCombat(empty, 1)
      expect(empty.state.stack).toHaveLength(0)
    })
    it('Desecration Demon: at each combat an opponent may sacrifice a creature; if one does, the Demon taps and gets a +1/+1 counter', () => {
      const game = table()
      const demon = game.put(1, 'Desecration Demon', 'demon'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      beginCombat(game, 2)
      drain(game, [{ value: 'no' }])
      expect(demon.rotation).toBe(0)
      expect(counters(demon, '+1/+1')).toBe(0)
      beginCombat(game, 1)
      resolveOnce(game)
      expect(prompt(game).chooserSeatId).toBe(2)
      drain(game, [{ value: 'yes' }, { cardIds: ['bears'] }])
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(demon.rotation).toBe(90)
      expect(counters(demon, '+1/+1')).toBe(1)
    })
  })

  describe('L1A upkeep costs and choices', () => {
    it('Slow Motion: the enchanted creature\'s controller pays {2} or sacrifices it, and the Aura returns to its owner\'s hand', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      const aura = game.put(1, 'Slow Motion', 'slow')
      aura.attachedToCardId = 'bears'
      upkeep(game, 1)
      expect(game.state.stack).toHaveLength(0)
      upkeep(game, 2)
      refill(game, 2)
      resolveOnce(game)
      expect(prompt(game).type).toBe('payCost')
      expect(prompt(game).chooserSeatId).toBe(2)
      drain(game, [{ value: 'pay' }])
      expect(game.onBattlefield(2, 'bears')).toBeDefined()
      expect(game.seats[1].manaCounters.colorless + game.seats[1].manaCounters.white + game.seats[1].manaCounters.blue
        + game.seats[1].manaCounters.black + game.seats[1].manaCounters.red + game.seats[1].manaCounters.green).toBe(52)
      upkeep(game, 2)
      drain(game, [{ value: 'decline' }])
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.ids(game.seats[0].handCards)).toContain('slow')
    })
    it('Soul Tithe asks for {X} equal to the enchanted permanent\'s mana value from its controller, or it is sacrificed', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      const aura = game.put(1, 'Soul Tithe', 'tithe')
      aura.attachedToCardId = 'giant'
      upkeep(game, 2)
      refill(game, 2)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      resolveOnce(game)
      expect(prompt(game)).toMatchObject({ type: 'payCost', chooserSeatId: 2, canPay: false, mana: { generic: 4 } })
      answer(game, 2, { value: 'decline' }); drain(game)
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      const paid = table()
      paid.put(2, 'Hill Giant', 'giant')
      paid.put(1, 'Soul Tithe', 'tithe').attachedToCardId = 'giant'
      upkeep(paid, 2)
      paid.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
      drain(paid, [{ value: 'pay' }])
      expect(paid.onBattlefield(2, 'giant')).toBeDefined()
      expect(paid.seats[1].manaCounters.colorless).toBe(0)
    })
    it('Canopy Gargantuan puts +1/+1 counters equal to each other creature\'s toughness on it, not on itself or opponents\' creatures', () => {
      const game = table()
      const big = game.put(1, 'Canopy Gargantuan', 'canopy'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      upkeep(game, 2); drain(game)
      expect(counters(game.onBattlefield(1, 'bears'), '+1/+1')).toBe(0)
      upkeep(game, 1); drain(game)
      expect(counters(game.onBattlefield(1, 'bears'), '+1/+1')).toBe(2)
      expect(counters(game.onBattlefield(1, 'giant'), '+1/+1')).toBe(3)
      expect(counters(big, '+1/+1')).toBe(0)
      expect(counters(game.onBattlefield(2, 'theirs'), '+1/+1')).toBe(0)
    })
    it('Elfhame Sanctuary: searching for a basic land skips your draw step; declining keeps it', () => {
      const declined = table()
      declined.put(1, 'Elfhame Sanctuary', 'sanctuary')
      upkeep(declined, 1); drain(declined, [{ value: 'no' }])
      let hand = declined.seats[0].handCards.length
      nextStep(declined, 'upkeep', 1); drain(declined)
      expect(declined.seats[0].handCards.length).toBe(hand + 1)
      const game = table()
      game.put(1, 'Elfhame Sanctuary', 'sanctuary')
      game.seats[0].mainDeck.push(game.put(1, 'Forest', 'basic', 'graveyardCards'))
      game.seats[0].graveyardCards.pop()
      upkeep(game, 1)
      resolveOnce(game)
      answer(game, 1, { value: 'yes' })
      const searching = game.seats[0].pendingLandcycling
      expect(searching).toBeTruthy()
      const found: any = resolveLandcycling(game.seats[0], 'basic', undefined, false, game.state, game.seats)
      expect(found.ok, found.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('basic')
      hand = game.seats[0].handCards.length
      nextStep(game, 'upkeep', 1); drain(game)
      expect(game.seats[0].handCards.length).toBe(hand)
    })
    it('Priest of the Wakening Sun gains 2 life for a revealed Dinosaur card, not without one', () => {
      const game = table()
      game.put(1, 'Priest of the Wakening Sun', 'priest'); game.put(1, 'Grizzly Bears', 'bear-card', 'handCards')
      upkeep(game, 1); drain(game)
      expect(life(game, 1)).toBe(20)
      game.put(1, 'Ripjaw Raptor', 'raptor', 'handCards')
      upkeep(game, 1)
      resolveOnce(game)
      expect(prompt(game).options.map((option: any) => option.id)).toEqual(['raptor'])
      drain(game, [{ cardIds: ['raptor'] }])
      expect(life(game, 1)).toBe(22)
      expect(game.ids(game.seats[0].handCards)).toContain('raptor')
      refill(game)
      const activated = game.activate('priest')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'priest')).toBeUndefined()
    })
    it('Argentum Masticore: no discard sacrifices it; a discard destroys a nonland permanent an opponent controls with mana value up to the discarded card\'s', () => {
      const empty = table()
      empty.put(1, 'Argentum Masticore', 'masticore')
      upkeep(empty, 1); drain(empty)
      expect(empty.onBattlefield(1, 'masticore')).toBeUndefined()
      const game = table()
      game.put(1, 'Argentum Masticore', 'masticore'); game.put(1, 'Hill Giant', 'pitch', 'handCards')
      game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Swamp', 'swamp'); game.put(1, 'Grizzly Bears', 'mine')
      upkeep(game, 1)
      resolveOnce(game)
      answer(game, 1, { value: 'pitch' })
      for (let guard = 0; guard < 5 && !prompt(game) && game.state.stack.length; guard += 1) resolveOnce(game)
      const options = (prompt(game)?.options ?? []).map((option: any) => option.value)
      expect(options).toContain('giant')
      expect(options).not.toContain('angel')
      expect(options).not.toContain('swamp')
      expect(options).not.toContain('mine')
      drain(game, [{ value: 'giant' }])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(1, 'masticore')).toBeDefined()
    })
  })

  describe('L1A combat and end-step choices', () => {
    it('Living Brain makes a target non-Equipment artifact you control a 3/3 artifact creature and untaps it', () => {
      const game = table()
      game.put(1, 'Living Brain, Mechanical Marvel', 'brain'); const stone = game.put(1, 'Mind Stone', 'stone'); game.put(1, 'Bonesplitter', 'splitter'); game.put(2, 'Mind Stone', 'theirs')
      stone.rotation = 90
      beginCombat(game, 1)
      const options = (prompt(game)?.options ?? []).map((option: any) => option.value)
      expect(options).toContain('stone')
      expect(options).not.toContain('splitter')
      expect(options).not.toContain('theirs')
      drain(game, [{ value: 'stone' }])
      expect(game.view(stone)).toMatchObject({ power: 3, toughness: 3 })
      expect(JSON.stringify(game.view(stone))).toMatch(/Creature/)
      expect(stone.rotation).toBe(0)
    })
    it('Summoner\'s Sending exiles a creature card for a 1/1 flying Spirit, with a +1/+1 counter for mana value 4 or greater; declining does nothing', () => {
      const game = table()
      game.put(1, "Summoner's Sending", 'sending'); game.put(2, 'Serra Angel', 'angel', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'bears', 'graveyardCards')
      endStep(game, 1)
      drain(game, [{ value: 'angel' }, { value: 'no' }])
      expect(game.ids(game.seats[1].graveyardCards)).toContain('angel')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Spirit')).toHaveLength(0)
      endStep(game, 1)
      drain(game, [{ value: 'angel' }, { value: 'yes' }])
      expect(game.ids(game.seats[1].exileCards)).toContain('angel')
      const [spirit] = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Spirit')
      expect(counters(spirit, '+1/+1')).toBe(1)
      expect(game.view(spirit)).toMatchObject({ power: 2, toughness: 2 })
      endStep(game, 1)
      drain(game, [{ value: 'bears' }, { value: 'yes' }])
      const spirits = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Spirit')
      expect(spirits).toHaveLength(2)
      expect(counters(spirits[1], '+1/+1')).toBe(0)
    })
    it('Rent Is Due draws when two untapped creatures are tapped, and is sacrificed otherwise', () => {
      const game = table()
      game.put(1, 'Rent Is Due', 'rent'); const bears = game.put(1, 'Grizzly Bears', 'bears'); const giant = game.put(1, 'Hill Giant', 'giant')
      endStep(game, 1)
      const hand = game.seats[0].handCards.length
      drain(game, [{ cardIds: ['bears', 'giant'] }])
      expect(bears.rotation).toBe(90)
      expect(giant.rotation).toBe(90)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.onBattlefield(1, 'rent')).toBeDefined()
      bears.rotation = 0
      endStep(game, 1)
      drain(game)
      expect(game.onBattlefield(1, 'rent')).toBeUndefined()
    })
    it('Innocuous Researcher untaps your lands at your end step if you choose, and then you can\'t cast spells until your next turn', () => {
      const game = table()
      game.put(1, 'Innocuous Researcher', 'researcher'); const forest = game.put(1, 'Forest', 'forest')
      forest.rotation = 90
      endStep(game, 1); drain(game, [{ value: 'no' }])
      expect(forest.rotation).toBe(90)
      endStep(game, 1); drain(game, [{ value: 'yes' }])
      expect(forest.rotation).toBe(0)
      refill(game)
      game.state.step = 'precombatMain'
      expect(game.cast(1, 'Lightning Bolt', 'blocked', { targetSeatId: 2 }).ok).toBe(false)
    })
    it('Innocuous Researcher\'s parley investigates for each nonland card revealed, then each player draws', () => {
      const game = table()
      game.put(1, 'Innocuous Researcher', 'researcher')
      game.seats[1].mainDeck.push(game.put(2, 'Grizzly Bears', 'top-bears', 'graveyardCards'))
      game.seats[1].graveyardCards.pop()
      const hands = [game.seats[0].handCards.length, game.seats[1].handCards.length]
      game.trigger([{ type: 'creature-attacks', cardId: 'researcher', seatId: 1, defenderSeatId: 2 }])
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')).toHaveLength(1)
      expect([game.seats[0].handCards.length, game.seats[1].handCards.length]).toEqual([hands[0] + 1, hands[1] + 1])
    })
  })
})

describe("l1b-beginning-of-a", () => {
  // L1B: "at the beginning of ..." triggers: monarch Courts, energy, counts of this turn, distributions and casts (round 28, package L1).
  let cards: Map<string, any>
  const NAMES = ['Karn, Legacy Reforged', 'Descendant of Masumaro', 'Court of Ardenvale', 'Court of Bounty', 'Lockjaw, Slobbering Teleporter',
    'Iridescent Hornbeetle', 'Maralen of the Mornsong', 'Frontier Siege', 'Feast of the Victorious Dead', 'Galvanoth',
    'Voltstorm Angel', 'Rampaging Aetherhood', 'Chisei, Heart of Oceans', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Swamp',
    'Lightning Bolt', 'Divination', 'Mind Stone', 'Sol Ring', 'Bonesplitter', 'Ornithopter', 'Pacifism', 'Birds of Paradise', 'Gravedigger']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  // Resolves the stack, answering pending choices from `answers` (or 'no' / the first option).
  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const decision = choice.decision ?? {}
        const options = (decision.options ?? []).map((option: any) => option.value ?? option.id)
        const fallback = decision.type === 'chooseObjects' ? { cardIds: options.slice(0, decision.min ?? 0) }
          : decision.type === 'payCost' ? { value: 'decline' }
            : { value: options.includes('no') || !options.length ? 'no' : options[0] }
        answer(game, choice.chooserSeatId, answers.length ? answers.shift() : fallback)
      }
      else resolveOnce(game)
    }
  }
  // Answers a pending choice with the triggers it causes queued (as the server does).
  const answer = (game: any, seatId: number, choice: any) => {
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, seatId, choice, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
  }
  // Resolves the top of the stack with its triggers queued once (as the server does; the table's resolve queues them a second time).
  const resolveOnce = (game: any) => {
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  // Moves the game one real step on: the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const upkeep = (game: any, seat: number) => nextStep(game, 'untap', seat)
  const endStep = (game: any, seat: number) => nextStep(game, 'postcombatMain', seat)
  const beginCombat = (game: any, seat: number) => nextStep(game, 'precombatMain', seat)

  const life = (game: any, seat: number) => game.seats[seat - 1].lifeTotal
  const counters = (card: any, type: string) => getCounterAmount(card, type)
  const refill = (game: any, seat = 1) => { game.seats[seat - 1].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }
  const prompt = (game: any) => game.state.pendingKeywordChoice?.decision
  const bolt = (game: any, target: string, spell = 'Lightning Bolt') => {
    refill(game)
    const cast = game.cast(1, spell, `${spell}-${target}`, { targetCardId: target })
    expect(cast.ok, cast.error).toBe(true)
    drain(game)
  }


  describe('L1B upkeep triggers', () => {
    it('Karn is as big as the greatest mana value among your artifacts and adds {C} per artifact at your upkeep, kept for artifact spells', () => {
      const game = table()
      const karn = game.put(1, 'Karn, Legacy Reforged', 'karn'); game.put(1, 'Mind Stone', 'stone'); game.put(2, 'Bonesplitter', 'theirs')
      expect(game.view(karn)).toMatchObject({ power: 5, toughness: 5 })
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      upkeep(game, 1); drain(game)
      const restricted = () => game.seats[0].restrictedManaCounters?.powerstone?.colorless ?? 0
      expect(restricted()).toBe(2)
      nextStep(game, 'upkeep', 1)
      nextStep(game, 'draw', 1)
      expect(game.state.step).toBe('precombatMain')
      expect(restricted()).toBe(2)
      expect(game.cast(1, 'Grizzly Bears', 'bears-spell').ok).toBe(false)
      const ring = game.cast(1, 'Sol Ring', 'ring-spell')
      expect(ring.ok, ring.error).toBe(true)
      expect(restricted()).toBe(1)
      const other = table()
      other.put(2, 'Karn, Legacy Reforged', 'karn')
      upkeep(other, 1)
      expect(other.state.stack).toHaveLength(0)
    })
    it('Descendant of Masumaro adds a counter per card in your hand, then removes one per card in the target opponent\'s hand', () => {
      const game = table()
      const monk = game.put(1, 'Descendant of Masumaro', 'monk')
      for (const id of ['a', 'b', 'c']) game.put(1, 'Island', `mine-${id}`, 'handCards')
      game.put(2, 'Island', 'theirs-a', 'handCards')
      upkeep(game, 1); drain(game, [{ value: '2' }])
      expect(counters(monk, '+1/+1')).toBe(2)
      upkeep(game, 2); drain(game)
      expect(counters(monk, '+1/+1')).toBe(2)
    })
    it('Court of Ardenvale returns a permanent card with mana value 3 or less to hand, or to the battlefield while you are the monarch', () => {
      const game = table()
      game.put(1, 'Court of Ardenvale', 'court'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      upkeep(game, 1)
      const options = (prompt(game)?.options ?? []).map((option: any) => option.value)
      expect(options).toContain('bears')
      expect(options).not.toContain('angel')
      expect(options).not.toContain('bolt')
      drain(game, [{ value: 'bears' }])
      expect(game.ids(game.seats[0].handCards)).toContain('bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'court', seatId: 1 }]); drain(game)
      expect(game.state.monarchSeatId ?? game.state.monarch).toBe(1)
      game.seats[0].handCards = game.seats[0].handCards.filter((card: any) => card.id !== 'bears')
      game.put(1, 'Grizzly Bears', 'bears-2', 'graveyardCards')
      upkeep(game, 1); drain(game, [{ value: 'bears-2' }])
      expect(game.onBattlefield(1, 'bears-2')).toBeDefined()
    })
    it('Court of Bounty puts a land from hand, or a creature or land while you are the monarch; declining puts nothing', () => {
      const game = table()
      game.put(1, 'Court of Bounty', 'court'); game.put(1, 'Forest', 'forest', 'handCards'); game.put(1, 'Hill Giant', 'giant', 'handCards')
      upkeep(game, 1)
      resolveOnce(game)
      let options = (prompt(game)?.options ?? []).map((option: any) => option.value)
      expect(options).toContain('forest')
      expect(options).not.toContain('giant')
      drain(game, [{ value: options.find((value: string) => value !== 'forest' && !/giant/.test(value)) ?? 'decline' }])
      expect(game.onBattlefield(1, 'forest')).toBeUndefined()
      game.trigger([{ type: 'permanent-entered', cardId: 'court', seatId: 1 }]); drain(game)
      upkeep(game, 1)
      resolveOnce(game)
      options = (prompt(game)?.options ?? []).map((option: any) => option.value)
      expect(options).toContain('giant')
      drain(game, [{ value: 'giant' }])
      expect(game.onBattlefield(1, 'giant')).toBeDefined()
    })
    it('Maralen stops draws and makes each player lose 3 life and search for a card at their draw step', () => {
      const game = table()
      game.put(1, 'Maralen of the Mornsong', 'maralen')
      game.view(game.onBattlefield(1, 'maralen'))
      const hand = game.seats[1].handCards.length
      nextStep(game, 'upkeep', 2)
      resolveOnce(game)
      expect(life(game, 2)).toBe(17)
      expect(life(game, 1)).toBe(20)
      expect(game.seats[1].pendingLandcycling).toBeTruthy()
      const found: any = resolveLandcycling(game.seats[1], game.seats[1].pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
      expect(found.ok, found.error).toBe(true)
      drain(game)
      expect(game.seats[1].handCards.length).toBe(hand + 1)
    })
    it('Galvanoth may cast the top card for free only if it is an instant or sorcery', () => {
      const game = table()
      game.put(1, 'Galvanoth', 'galvanoth')
      game.seats[0].mainDeck.push(game.put(1, 'Divination', 'divination', 'graveyardCards')); game.seats[0].graveyardCards.pop()
      const hand = game.seats[0].handCards.length
      upkeep(game, 1)
      resolveOnce(game)
      answer(game, 1, { value: 'yes' })
      expect(prompt(game).type).toBe('castOffer')
      expect(prompt(game).options.map((option: any) => option.id)).toEqual(['divination'])
      refill(game)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const card = game.seats[0].mainDeck.find((entry: any) => entry.id === 'divination')
      const cast: any = castSpell(game.seats, game.state, 1, 'divination', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      answer(game, 1, { value: 'decline' })
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('divination')
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      const creature = table()
      creature.put(1, 'Galvanoth', 'galvanoth')
      creature.seats[0].mainDeck.push(creature.put(1, 'Grizzly Bears', 'top-bears', 'graveyardCards')); creature.seats[0].graveyardCards.pop()
      upkeep(creature, 1); resolveOnce(creature); answer(creature, 1, { value: 'yes' })
      expect(prompt(creature)).toBeUndefined()
      drain(creature)
      expect(creature.seats[0].mainDeck.at(-1).id).toBe('top-bears')
      expect(creature.onBattlefield(1, 'top-bears')).toBeUndefined()
    })
    it('Rampaging Aetherhood gets energy equal to its power and pays any amount of it for counters', () => {
      const game = table()
      const hydra = game.put(1, 'Rampaging Aetherhood', 'hydra')
      upkeep(game, 1); drain(game, [{ value: 3 }])
      expect(counters(hydra, '+1/+1')).toBe(3)
      expect(game.seats[0].energyCounters).toBe(1)
      upkeep(game, 1); drain(game, [{ value: 0 }])
      expect(counters(hydra, '+1/+1')).toBe(3)
      expect(game.seats[0].energyCounters).toBe(8)
    })
    it('Chisei is sacrificed unless a counter is removed from a permanent you control', () => {
      const game = table()
      game.put(1, 'Chisei, Heart of Oceans', 'chisei'); const bears = game.put(1, 'Grizzly Bears', 'bears')
      upkeep(game, 1); drain(game)
      expect(game.onBattlefield(1, 'chisei')).toBeUndefined()
      const kept = table()
      kept.put(1, 'Chisei, Heart of Oceans', 'chisei'); const mine = kept.put(1, 'Grizzly Bears', 'bears'); kept.put(2, 'Grizzly Bears', 'theirs')
      mine.plusOneCounters = 2
      kept.onBattlefield(2, 'theirs').plusOneCounters = 1
      upkeep(kept, 1)
      resolveOnce(kept)
      expect(prompt(kept).options.map((option: any) => option.id)).toEqual(['bears'])
      drain(kept, [{ cardIds: ['bears'] }, { value: '+1/+1' }])
      expect(kept.onBattlefield(1, 'chisei')).toBeDefined()
      expect(counters(mine, '+1/+1')).toBe(1)
      expect(bears).toBeDefined()
    })
  })

  describe('L1B combat and end-step triggers', () => {
    it('Lockjaw: with a noncreature spell cast this turn, a +1/+1 counter, then it and up to one other creature you control can\'t be blocked', () => {
      const quiet = table()
      quiet.put(1, 'Lockjaw, Slobbering Teleporter', 'lockjaw')
      beginCombat(quiet, 1)
      expect(quiet.state.stack).toHaveLength(0)
      const game = table()
      const lockjaw = game.put(1, 'Lockjaw, Slobbering Teleporter', 'lockjaw'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      refill(game)
      const cast = game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      beginCombat(game, 1)
      resolveOnce(game)
      expect(counters(lockjaw, '+1/+1')).toBe(1)
      const options = (prompt(game)?.options ?? []).map((option: any) => option.id)
      expect(options).toEqual(['bears'])
      drain(game, [{ cardIds: ['bears'] }])
      const keywords = (card: any) => (game.view(card).keywords ?? []).map((keyword: string) => keyword.toLowerCase())
      expect(keywords(lockjaw)).toContain("can't be blocked")
      expect(keywords(game.onBattlefield(1, 'bears'))).toContain("can't be blocked")
      expect(keywords(game.onBattlefield(2, 'giant'))).not.toContain("can't be blocked")
    })
    it('Iridescent Hornbeetle makes an Insect for each +1/+1 counter you put on creatures you control this turn', () => {
      const none = table()
      none.put(1, 'Iridescent Hornbeetle', 'beetle')
      endStep(none, 1); drain(none)
      expect(none.seats[0].battlefieldCards.filter((card: any) => card.name === 'Insect')).toHaveLength(0)
      const game = table()
      game.put(1, 'Iridescent Hornbeetle', 'beetle'); game.put(1, 'Rampaging Aetherhood', 'hydra')
      upkeep(game, 1); drain(game, [{ value: 2 }])
      endStep(game, 1); drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Insect')).toHaveLength(2)
    })
    it('Frontier Siege: Khans adds {G}{G} at each of your main phases; Dragons lets an entering flyer fight', () => {
      const game = table()
      game.put(1, 'Frontier Siege', 'siege').chosenOption = 'Khans'
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      nextStep(game, 'draw', 1); drain(game)
      expect(game.seats[0].manaCounters.green).toBe(2)
      game.seats[0].manaCounters.green = 0
      nextStep(game, 'endOfCombat', 1)
      drain(game)
      expect(game.state.step).toBe('postcombatMain')
      expect(game.seats[0].manaCounters.green).toBe(2)
      const dragons = table()
      dragons.put(1, 'Frontier Siege', 'siege').chosenOption = 'Dragons'
      dragons.put(2, 'Grizzly Bears', 'bears')
      dragons.put(1, 'Serra Angel', 'angel')
      dragons.trigger([{ type: 'permanent-entered', cardId: 'angel', seatId: 1 }])
      drain(dragons, [{ value: 'bears' }, { value: 'yes' }])
      expect(dragons.onBattlefield(2, 'bears')).toBeUndefined()
      dragons.put(1, 'Hill Giant', 'giant')
      dragons.trigger([{ type: 'permanent-entered', cardId: 'giant', seatId: 1 }])
      expect(dragons.state.stack).toHaveLength(0)
      const khans = table()
      khans.put(1, 'Frontier Siege', 'siege').chosenOption = 'Khans'
      khans.put(1, 'Serra Angel', 'angel')
      khans.trigger([{ type: 'permanent-entered', cardId: 'angel', seatId: 1 }])
      expect(khans.state.stack).toHaveLength(0)
    })
    it('Feast of the Victorious Dead gains life and distributes counters equal to the creatures that died, and does nothing without a death', () => {
      const quiet = table()
      quiet.put(1, 'Feast of the Victorious Dead', 'feast')
      endStep(quiet, 1)
      expect(quiet.state.stack).toHaveLength(0)
      const game = table()
      game.put(1, 'Feast of the Victorious Dead', 'feast'); const bears = game.put(1, 'Grizzly Bears', 'bears'); const giant = game.put(1, 'Hill Giant', 'giant')
      for (const id of ['x', 'y', 'z']) game.put(2, 'Grizzly Bears', `victim-${id}`)
      for (const id of ['x', 'y', 'z']) { refill(game); game.cast(1, 'Lightning Bolt', `bolt-${id}`, { targetCardId: `victim-${id}` }); drain(game) }
      expect(game.state.creaturesDiedThisTurn).toBe(3)
      endStep(game, 1)
      resolveOnce(game)
      expect(life(game, 1)).toBe(23)
      expect(prompt(game).type).toBe('distribute')
      drain(game, [{ distribution: { 'card:bears': 1, 'card:giant': 2 } }])
      expect(counters(bears, '+1/+1')).toBe(1)
      expect(counters(bears, '+1/+1') + counters(giant, '+1/+1')).toBe(3)
    })
    it('Voltstorm Angel gets three energy, then pays {E}{E} at combat for one mode', () => {
      const game = table()
      const angel = game.put(1, 'Voltstorm Angel', 'angel'); const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'angel', seatId: 1 }]); drain(game)
      expect(game.seats[0].energyCounters).toBe(3)
      beginCombat(game, 1)
      drain(game, [{ value: 'yes' }, { value: 'team' }])
      expect(game.seats[0].energyCounters).toBe(1)
      expect(game.view(bears)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(angel)).toMatchObject({ power: 4, toughness: 4 })
      beginCombat(game, 1)
      expect(game.state.stack.length).toBe(1)
      drain(game)
      expect(prompt(game)).toBeUndefined()
      expect(game.seats[0].energyCounters).toBe(1)
    })
  })
})

describe("l2b-beginning-of-steps", () => {
  // L2B: end-step and upkeep lines with life-gain conditions, optional payments, sacrifices and a leveler.
  let cards: Map<string, any>
  const NAMES = ['Witch of the Moors', 'Shanna, Purifying Blade', 'Unnatural Hunger', 'Apathy', 'Blood Hound', 'Draco', 'Lighthouse Chronologist', 'Errant Minion', 'Necrodominance', 'Precognition', 'Shock',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Mountain', 'Plains', 'Forest', 'Swamp']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: options.includes('no') || !options.length ? 'no' : options[0] })
      }
      else game.resolve()
    }
  }
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const upkeep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'untap', seatId); drain(game, answers) }
  const endStep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'postcombatMain', seatId); drain(game, answers) }
  const gained = (game: any, seatId: number, amount: number) => { game.state.lifeGainedBySeatThisTurn = { [seatId]: amount } }

  describe('L2B Witch of the Moors', () => {
    it('after life gain, each opponent sacrifices a creature and you return up to one creature card', () => {
      const game = table()
      game.put(1, 'Witch of the Moors', 'witch')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      gained(game, 1, 2)
      endStep(game, 1, [{ cardIds: ['angel'], values: ['angel'] }, { cardIds: ['bears'], values: ['bears'] }])
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.ids(game.seats[1].graveyardCards)).toContain('bears')
      expect(game.ids(game.seats[0].handCards)).toContain('angel')
    })
    it('does nothing without life gained, or at an opponent\'s end step', () => {
      const game = table()
      game.put(1, 'Witch of the Moors', 'witch')
      game.put(2, 'Grizzly Bears', 'bears')
      endStep(game, 1)
      expect(game.onBattlefield(2, 'bears')).toBeDefined()
      gained(game, 1, 2)
      endStep(game, 2)
      expect(game.onBattlefield(2, 'bears')).toBeDefined()
    })
  })

  describe('L2B Shanna, Purifying Blade', () => {
    it('pays X to draw X cards, at most the life gained this turn', () => {
      const game = table()
      game.put(1, 'Shanna, Purifying Blade', 'shanna')
      gained(game, 1, 3)
      nextStep(game, 'postcombatMain', 1)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
      drain(game, [{ value: 2 }, { value: 'pay' }])
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[0].manaCounters.colorless).toBe(3)
    })
    it('offers nothing when no life was gained', () => {
      const game = table()
      game.put(1, 'Shanna, Purifying Blade', 'shanna')
      endStep(game, 1)
      expect(game.seats[0].handCards).toHaveLength(0)
    })
  })

  describe('L2B Unnatural Hunger', () => {
    const setup = () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Unnatural Hunger', 'hunger').attachedToCardId = 'giant'
      return game
    }
    it('deals the enchanted creature\'s power to its controller unless they sacrifice another creature', () => {
      const hurt = setup()
      upkeep(hurt, 2, [{ cardIds: [], values: [] }])
      expect(hurt.seats[1].lifeTotal).toBe(17)
      const fed = setup()
      upkeep(fed, 2, [{ cardIds: ['bears'], values: ['bears'] }])
      expect(fed.seats[1].lifeTotal).toBe(20)
      expect(fed.onBattlefield(2, 'bears')).toBeUndefined()
      expect(fed.onBattlefield(2, 'giant')).toBeDefined()
    })
    it('only triggers on the enchanted creature\'s controller\'s upkeep', () => {
      const game = setup()
      upkeep(game, 1)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('L2B Apathy', () => {
    it('keeps the creature tapped unless its controller discards at random to untap it', () => {
      const game = table()
      const giant = game.put(2, 'Hill Giant', 'giant')
      giant.rotation = 90
      game.put(1, 'Apathy', 'apathy').attachedToCardId = 'giant'
      game.put(2, 'Island', 'h0', 'handCards')
      upkeep(game, 2, [{ value: 'no' }])
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
      expect(game.seats[1].handCards).toHaveLength(1)
      upkeep(game, 2, [{ value: 'yes' }])
      expect(game.onBattlefield(2, 'giant').rotation).toBe(0)
      expect(game.seats[1].handCards).toHaveLength(0)
      expect(game.seats[1].graveyardCards).toHaveLength(1)
    })
    it('offers nothing with an empty hand', () => {
      const game = table()
      const giant = game.put(2, 'Hill Giant', 'giant')
      giant.rotation = 90
      game.put(1, 'Apathy', 'apathy').attachedToCardId = 'giant'
      upkeep(game, 2)
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
    })
  })

  describe('L2B Blood Hound', () => {
    it('may put counters equal to the damage dealt to you, and loses them at your end step', () => {
      const game = table()
      game.put(1, 'Blood Hound', 'hound')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'x', targetSeatId: 1, amount: 3 }])
      drain(game, [{ value: 'yes' }])
      expect(game.onBattlefield(1, 'hound').plusOneCounters).toBe(3)
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'x', targetSeatId: 2, amount: 3 }])
      drain(game, [{ value: 'yes' }])
      expect(game.onBattlefield(1, 'hound').plusOneCounters).toBe(3)
      endStep(game, 2)
      expect(game.onBattlefield(1, 'hound').plusOneCounters).toBe(3)
      endStep(game, 1)
      expect(game.onBattlefield(1, 'hound').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('L2B Draco', () => {
    it('is sacrificed at your upkeep unless you pay {10} less {2} per basic land type', () => {
      const game = table()
      game.put(1, 'Draco', 'draco')
      game.put(1, 'Island', 'i')
      game.put(1, 'Mountain', 'm')
      nextStep(game, 'untap', 1)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 6 }
      drain(game, [{ value: 'pay' }])
      expect(game.onBattlefield(1, 'draco')).toBeDefined()
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      nextStep(game, 'untap', 1)
      drain(game, [{ value: 'decline' }])
      expect(game.onBattlefield(1, 'draco')).toBeUndefined()
    })
    it('costs {2} less per basic land type', () => {
      const game = table()
      game.put(1, 'Island', 'i')
      game.put(1, 'Mountain', 'm')
      game.put(1, 'Forest', 'f')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 10 }
      expect(game.cast(1, 'Draco', 'draco').ok).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
    })
  })

  describe('L2B Lighthouse Chronologist', () => {
    it('is 2/4 at level 4 and 3/5 at level 7, taking an extra turn at others\' end steps only at level 7', () => {
      const game = table()
      const chrono = game.put(1, 'Lighthouse Chronologist', 'chrono')
      expect(game.view(chrono).power).toBe(1)
      chrono.counters = { level: 4 }
      expect([game.view(chrono).power, game.view(chrono).toughness]).toEqual([2, 4])
      endStep(game, 2)
      expect(game.state.extraTurnSeatIds ?? []).toHaveLength(0)
      chrono.counters = { level: 7 }
      expect([game.view(chrono).power, game.view(chrono).toughness]).toEqual([3, 5])
      endStep(game, 1)
      expect(game.state.extraTurnSeatIds ?? []).toHaveLength(0)
      endStep(game, 2)
      expect(game.state.extraTurnSeatIds).toEqual([1])
    })
  })

  describe('L2B Errant Minion', () => {
    const run = (paid: number, mana: number) => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Errant Minion', 'minion').attachedToCardId = 'giant'
      nextStep(game, 'untap', 2)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: mana }
      drain(game, paid > 0 ? [{ value: paid }, { value: 'pay' }] : [{ value: 0 }])
      return game
    }
    it('prevents as much of the 2 damage as the mana paid', () => {
      expect(run(0, 0).seats[1].lifeTotal).toBe(18)
      const one = run(1, 3)
      expect(one.seats[1].lifeTotal).toBe(19)
      expect(one.seats[1].manaCounters.colorless).toBe(2)
      expect(run(2, 3).seats[1].lifeTotal).toBe(20)
    })
    it('only happens on the enchanted creature\'s controller\'s upkeep', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Errant Minion', 'minion').attachedToCardId = 'giant'
      upkeep(game, 1)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('L2B Necrodominance', () => {
    it('pays life at your end step to draw that many cards, and only at your own end step', () => {
      const game = table()
      game.put(1, 'Necrodominance', 'necro')
      endStep(game, 2)
      expect(game.seats[0].handCards).toHaveLength(0)
      endStep(game, 1, [{ value: 3 }])
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.seats[0].handCards).toHaveLength(3)
      endStep(game, 1, [{ value: 0 }])
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.seats[0].handCards).toHaveLength(3)
    })
    it('exiles your cards and tokens instead of putting them into your graveyard, but not an opponent\'s', () => {
      const game = table()
      game.put(1, 'Necrodominance', 'necro')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(2, 'Shock', 'shock', 'handCards')
      expect(game.cast(2, 'Shock', 'shock2', { targetCardId: 'mine' }).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'mine')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toContain('mine')
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('mine')
      expect(game.cast(1, 'Shock', 'shock3', { targetCardId: 'theirs' }).ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('theirs')
      expect(game.ids(game.seats[0].exileCards)).toContain('shock3')
    })
    it('skips your draw step, and sets your maximum hand size to five', () => {
      const game = table()
      game.put(1, 'Necrodominance', 'necro')
      nextStep(game, 'upkeep', 1)
      drain(game)
      expect(game.seats[0].handCards).toHaveLength(0)
      const control = table()
      nextStep(control, 'upkeep', 1)
      drain(control)
      expect(control.seats[0].handCards).toHaveLength(1)
      expect(hasNoMaximumHandSize(game.seats, 1, game.state)).toBe(false)
    })
  })

  describe('L2B Precognition', () => {
    it('may look at the top card of an opponent\'s library and put it on the bottom, only on your upkeep', () => {
      const game = table()
      game.put(1, 'Precognition', 'cog')
      const top = game.seats[1].mainDeck.at(-1).id
      upkeep(game, 2)
      expect(game.seats[1].mainDeck.at(-1).id).toBe(top)
      upkeep(game, 1, [{ value: '2' }, { value: 'yes' }, { value: 'no' }])
      expect(game.seats[1].mainDeck.at(-1).id).toBe(top)
      upkeep(game, 1, [{ value: '2' }, { value: 'yes' }, { value: 'yes' }])
      expect(game.seats[1].mainDeck.at(-1).id).not.toBe(top)
      expect(game.seats[1].mainDeck[0].id).toBe(top)
    })
  })
})

describe("l3a-cast-triggers", () => {
  // L3A: cast triggers the engine already runs (round 28, line package L3).
  let cards: Map<string, any>
  const NAMES = ['Mana Cannons', 'Aang, the Last Airbender', 'Reflections of Littjara', 'Mendicant Core, Guidelight', 'Celestial Kirin', "Dovin's Acuity",
    "Lumaret's Favor", 'Hero of Leina Tower', "Kozilek's Return", 'Djinn of the Fountain', 'Ramos, Dragon Engine', 'Jenson Carthalion, Druid Exile', 'Kor Spiritdancer',
    'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Lightning Helix', 'Island', 'Sol Ring', 'Ornithopter', 'Giant Growth', 'Glacial Ray', 'Kami of Ancient Law',
    'Mascot Exhibition', 'Revitalize', 'Ulamog\'s Crusher', 'Coalition Victory', 'Divination', 'Pacifism', 'Llanowar Elves', 'Holy Strength', 'Opt',
    'Gwenna, Eyes of Gaea', "Lozhan, Dragons' Legacy", 'Nether Void', 'In the Eye of Chaos', 'Cephalid Shrine', 'Esper Sentinel', 'The Queen of Dale', 'Bonecrusher Giant // Stomp', 'Shivan Dragon', 'Swamp']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  // Resolves the stack, answering choices from `answers` (a value, or { values }), else the first option or "no".
  const settle = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats[0].pendingInspection); guard += 1) {
      if (game.seats[0].pendingInspection) {
        expect((resolveInspection(game.seats[0], ['top'], [0]) as any).ok).toBe(true)
        delete game.state.pendingInspectionSeatId
        delete game.state.pendingInspectionStackObjectId
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const next = queue.length ? queue.shift() : undefined
        game.answer(choice.chooserSeatId, next === undefined ? { value: options.includes('no') ? 'no' : options[0] } : typeof next === 'object' ? next : { value: next })
      } else game.resolve()
    }
  }
  const cast = (game: any, seatId: number, name: string, id: string, targets: any = {}, choices?: any) => {
    const result = game.cast(seatId, name, id, targets, choices)
    expect(result.ok, result.error).toBe(true)
    return result
  }
  const power = (game: any, card: any) => Number(game.view(card).power)
  const toughness = (game: any, card: any) => Number(game.view(card).toughness)
  const counters = (card: any) => Number(card?.counters?.['+1/+1'] ?? card?.plusOneCounters ?? 0)

  describe('L3A cast triggers', () => {
    it('Mana Cannons deals damage equal to a multicolored spell\'s colors, not for a one-color spell', () => {
      const game = table()
      game.put(1, 'Mana Cannons', 'cannons')
      const giant = game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Lightning Helix', 'helix', { targetSeatId: 2 })
      expect(game.state.stack.length).toBe(2)
      settle(game, ['giant'])
      expect(giant.damageMarked).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(17)
      cast(game, 1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(game.state.stack.length).toBe(1)
    })
    it('Aang airbends up to one other nonland permanent and gains lifelink for a Lesson spell only', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Aang, the Last Airbender', 'aang')
      game.resolve()
      expect(offered(game)).not.toContain('aang')
      settle(game, [{ values: ['giant'] }])
      expect(game.ids(game.seats[1].exileCards)).toContain('giant')
      const aang = game.onBattlefield(1, 'aang')
      cast(game, 1, 'Opt', 'opt')
      settle(game)
      expect(game.view(aang).keywords ?? []).not.toContain('Lifelink')
      cast(game, 1, 'Mascot Exhibition', 'lesson')
      settle(game)
      expect(game.view(aang).keywords ?? []).toContain('Lifelink')
    })
    it('Reflections of Littjara copies a spell of the chosen type only', () => {
      const game = table()
      cast(game, 1, 'Reflections of Littjara', 'reflections')
      settle(game, ['Bear'])
      expect(game.onBattlefield(1, 'reflections').chosenCreatureType).toBe('Bear')
      cast(game, 1, 'Hill Giant', 'giant')
      expect(game.state.stack.length).toBe(1)
      settle(game)
      cast(game, 1, 'Grizzly Bears', 'bears')
      expect(game.state.stack.length).toBe(2)
      settle(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(2)
    })
    it('Mendicant Core: power from artifacts; at max speed it may pay {1} to copy an artifact spell', () => {
      const game = table()
      const core = game.put(1, 'Mendicant Core, Guidelight', 'core')
      expect(power(game, core)).toBe(1)
      cast(game, 1, 'Ornithopter', 'thopter')
      expect(game.state.stack.length).toBe(1)
      settle(game)
      expect(power(game, core)).toBe(2)
      game.seats[0].speed = 4
      cast(game, 1, 'Ornithopter', 'thopter2')
      expect(game.state.stack.length).toBe(2)
      settle(game, ['decline'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Ornithopter')).toHaveLength(2)
      cast(game, 1, 'Ornithopter', 'thopter3')
      settle(game, ['pay'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Ornithopter')).toHaveLength(4)
    })
    it('Celestial Kirin destroys every permanent with the Spirit or Arcane spell\'s mana value', () => {
      const game = table()
      game.put(1, 'Celestial Kirin', 'kirin')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Glacial Ray', 'ray', { targetSeatId: 2 })
      settle(game)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
      expect(game.onBattlefield(1, 'kirin')).toBeDefined()
      cast(game, 1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(game.state.stack.length).toBe(1)
    })
    it('Dovin\'s Acuity gains 2 and draws; may return to hand for an instant in your main phase only', () => {
      const game = table()
      const hand = game.seats[0].handCards.length
      cast(game, 1, "Dovin's Acuity", 'acuity')
      settle(game)
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      game.state.step = 'beginningOfCombat'
      cast(game, 1, 'Lightning Bolt', 'bolt1', { targetSeatId: 2 })
      expect(game.state.stack.length).toBe(1)
      settle(game)
      game.state.step = 'postcombatMain'
      cast(game, 1, 'Lightning Bolt', 'bolt2', { targetSeatId: 2 })
      expect(game.state.stack.length).toBe(2)
      settle(game, ['no'])
      expect(game.onBattlefield(1, 'acuity')).toBeDefined()
      cast(game, 1, 'Lightning Bolt', 'bolt3', { targetSeatId: 2 })
      settle(game, ['yes'])
      expect(game.onBattlefield(1, 'acuity')).toBeUndefined()
      expect(game.ids(game.seats[0].handCards)).toContain('acuity')
    })
    it('Lumaret\'s Favor is copied only if you gained life this turn', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      cast(game, 1, "Lumaret's Favor", 'favor1', { targetCardId: 'bears' })
      settle(game)
      expect([power(game, bears), toughness(game, bears)]).toEqual([4, 6])
      const other = table()
      const bears2 = other.put(1, 'Grizzly Bears', 'bears')
      cast(other, 1, 'Revitalize', 'salve')
      settle(other)
      expect(other.seats[0].lifeTotal).toBe(23)
      cast(other, 1, "Lumaret's Favor", 'favor2', { targetCardId: 'bears' })
      settle(other)
      expect([power(other, bears2), toughness(other, bears2)]).toEqual([6, 10])
    })
    it('Hero of Leina Tower: pay X for X counters when your spell targets it; not for a spell targeting another creature', () => {
      const game = table()
      const hero = game.put(1, 'Hero of Leina Tower', 'hero')
      game.put(1, 'Grizzly Bears', 'bears')
      cast(game, 1, 'Giant Growth', 'growth1', { targetCardId: 'bears' })
      expect(game.state.stack.length).toBe(1)
      settle(game)
      cast(game, 1, 'Giant Growth', 'growth2', { targetCardId: 'hero' })
      expect(game.state.stack.length).toBe(2)
      const mana = game.seats[0].manaCounters.colorless
      settle(game, [{ value: '3' }, 'pay'])
      expect(counters(game.onBattlefield(1, 'hero'))).toBe(3)
      expect(power(game, hero)).toBe(1 + 3 + 3)
    })
    it('Kozilek\'s Return deals 2 to each creature; from the graveyard an Eldrazi spell of 7+ lets you exile it for 5 to each', () => {
      const game = table()
      const giant = game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, "Kozilek's Return", 'return')
      settle(game)
      expect(giant.damageMarked).toBe(2)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('return')
      game.put(2, 'Grizzly Bears', 'bears2')
      cast(game, 1, 'Grizzly Bears', 'mybears')
      expect(game.state.stack.length).toBe(1)
      settle(game)
      cast(game, 1, "Ulamog's Crusher", 'crusher')
      expect(game.state.stack.length).toBe(2)
      settle(game, ['yes'])
      expect(game.ids(game.seats[0].exileCards)).toContain('return')
      expect(game.onBattlefield(2, 'bears2')).toBeUndefined()
      expect(game.onBattlefield(1, 'crusher')).toBeDefined()
    })
    it('Djinn of the Fountain chooses one mode for an instant or sorcery', () => {
      const game = table()
      const djinn = game.put(1, 'Djinn of the Fountain', 'djinn')
      cast(game, 1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      settle(game, [{ cardIds: ['0'] }])
      expect(power(game, djinn)).toBe(5)
      cast(game, 1, 'Grizzly Bears', 'bears')
      expect(game.state.stack.length).toBe(1)
      settle(game)
      cast(game, 1, 'Opt', 'opt')
      settle(game, [{ cardIds: ['1'] }])
      expect(game.onBattlefield(1, 'djinn')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toContain('djinn')
    })
    it('Ramos gets a counter for each color of the spell; removes five for ten mana once each turn', () => {
      const game = table()
      const ramos = game.put(1, 'Ramos, Dragon Engine', 'ramos')
      cast(game, 1, 'Lightning Helix', 'helix', { targetSeatId: 2 })
      settle(game)
      expect(counters(ramos)).toBe(2)
      cast(game, 1, 'Sol Ring', 'ring')
      settle(game)
      expect(counters(ramos)).toBe(2)
      cast(game, 1, 'Coalition Victory', 'victory')
      game.state.stack.splice(0, game.state.stack.length - 1)
      game.resolve()
      expect(counters(ramos)).toBe(7)
      game.state.stack.length = 0
      const white = game.seats[0].manaCounters.white
      expect(game.activate('ramos').ok).toBe(true)
      expect(game.state.stack).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(counters(ramos)).toBe(2)
      expect(game.seats[0].manaCounters.white).toBe(white + 2)
      ramos.plusOneCounters = 6
      expect(game.activate('ramos').ok).toBe(false)
      game.state.turnNumber += 1
      expect(game.activate('ramos').ok).toBe(true)
      expect(game.state.stack).toEqual([])
      expect(counters(ramos)).toBe(1)
    })
    it('Jenson scries for a multicolored spell and makes an Angel only for a five-color spell; taps for WUBRG', () => {
      const game = table()
      game.put(1, 'Jenson Carthalion, Druid Exile', 'jenson')
      cast(game, 1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(game.state.stack.length).toBe(1)
      settle(game)
      cast(game, 1, 'Lightning Helix', 'helix', { targetSeatId: 2 })
      settle(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Angel')).toHaveLength(0)
      cast(game, 1, 'Coalition Victory', 'victory')
      game.resolve()
      settle(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Angel')).toHaveLength(1)
    })
    it('Kor Spiritdancer may draw for an Aura spell, not for another spell, and grows with Auras on it', () => {
      const game = table()
      const dancer = game.put(1, 'Kor Spiritdancer', 'dancer')
      const hand = game.seats[0].handCards.length
      cast(game, 1, 'Grizzly Bears', 'bears')
      expect(game.state.stack.length).toBe(1)
      settle(game)
      cast(game, 1, 'Holy Strength', 'strength', { targetCardId: 'dancer' })
      expect(game.state.stack.length).toBe(2)
      settle(game, ['yes'])
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect([power(game, dancer), toughness(game, dancer)]).toEqual([0 + 1 + 2, 2 + 2 + 2])
    })
    it('Gwenna: two mana for creature spells; a counter and untap for a creature spell with power 5 or greater only', () => {
      const game = table()
      const gwenna = game.put(1, 'Gwenna, Eyes of Gaea', 'gwenna')
      gwenna.rotation = 90
      cast(game, 1, 'Hill Giant', 'giant')
      settle(game)
      expect(counters(gwenna)).toBe(0)
      expect(gwenna.rotation).toBe(90)
      cast(game, 1, 'Shivan Dragon', 'dragon')
      settle(game)
      expect(counters(gwenna)).toBe(1)
      expect(gwenna.rotation).toBe(0)
      const activated = game.activate('gwenna', { colors: ['red', 'green'] })
      expect(activated.ok, activated.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(Object.values(game.seats[0].restrictedManaCounters?.creature ?? {}).reduce((a: number, b: any) => a + Number(b), 0)).toBe(2)
    })
    it('Lozhan deals the spell\'s mana value for a Dragon or an Adventure spell, not for another spell, and can\'t target a commander', () => {
      const game = table()
      game.put(1, "Lozhan, Dragons' Legacy", 'lozhan')
      const commander = game.put(2, 'Hill Giant', 'commander')
      game.seats[1].commanderCard = commander
      const giant = game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Shivan Dragon', 'dragon')
      expect(game.state.stack.length).toBe(2)
      expect(offered(game)).not.toContain('commander')
      settle(game, ['giant'])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      const stomp = game.put(1, 'Bonecrusher Giant // Stomp', 'stomp', 'handCards')
      const adventure = castSpell(game.seats, game.state, 1, stomp.id, getCardAdventureSpellDefinition(stomp, 1), { targetSeatId: 2 },
        getBattlefieldTriggeredAbilities, { sourceZone: 'hand', adventureFaceIndex: 1 }) as any
      expect(adventure.ok, adventure.error).toBe(true)
      expect(game.state.stack.length).toBe(2)
      settle(game)
      cast(game, 1, 'Grizzly Bears', 'bears')
      expect(game.state.stack.length).toBe(1)
      void giant
    })
    it('Nether Void counters any player\'s spell unless that player pays {3}', () => {
      const game = table()
      game.put(1, 'Nether Void', 'void')
      game.state.activeSeatId = 2
      cast(game, 2, 'Grizzly Bears', 'bears')
      settle(game, ['decline'])
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.ids(game.seats[1].graveyardCards)).toContain('bears')
      const before = game.seats[1].manaCounters.colorless + game.seats[1].manaCounters.white
      cast(game, 2, 'Hill Giant', 'giant')
      settle(game, ['pay'])
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
      void before
    })
    it('In the Eye of Chaos taxes instants by their mana value, not sorceries', () => {
      const game = table()
      game.put(1, 'In the Eye of Chaos', 'eye')
      game.state.activeSeatId = 2
      cast(game, 2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
      expect(game.state.stack.length).toBe(2)
      settle(game, ['decline'])
      expect(game.seats[0].lifeTotal).toBe(20)
      cast(game, 2, 'Divination', 'div')
      expect(game.state.stack.length).toBe(1)
    })
    it('Cephalid Shrine counters unless the caster pays one per card of that name in all graveyards', () => {
      const game = table()
      game.put(1, 'Cephalid Shrine', 'shrine')
      game.put(1, 'Lightning Bolt', 'old1', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'old2', 'graveyardCards')
      cast(game, 2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
      const pending = () => game.state.pendingKeywordChoice
      game.resolve()
      expect(pending()?.decision?.mana).toEqual({ generic: 2 })
      settle(game, ['decline'])
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('Esper Sentinel draws for an opponent\'s first noncreature spell each turn unless they pay {X}, X its power', () => {
      const game = table()
      game.put(1, 'Esper Sentinel', 'sentinel')
      game.state.activeSeatId = 2
      const hand = game.seats[0].handCards.length
      cast(game, 2, 'Grizzly Bears', 'bears')
      expect(game.state.stack.length).toBe(1)
      settle(game)
      cast(game, 2, 'Divination', 'opt')
      expect(game.state.stack.length).toBe(2)
      settle(game, ['decline'])
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      cast(game, 2, 'Divination', 'opt2')
      expect(game.state.stack.length).toBe(1)
      settle(game)
      cast(game, 1, 'Opt', 'myopt')
      expect(game.state.stack.length).toBe(1)
    })
    it('The Queen of Dale recruits for an opponent\'s first noncreature spell: a token only for a nonland discard', () => {
      const game = table()
      game.put(1, 'The Queen of Dale', 'queen')
      game.state.activeSeatId = 2
      game.put(1, 'Swamp', 'land', 'handCards')
      cast(game, 2, 'Divination', 'opt')
      expect(game.state.stack.length).toBe(2)
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      const values = (choice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
      expect(values).toContain('land')
      settle(game, ['land'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Human Soldier')).toHaveLength(0)
      cast(game, 2, 'Divination', 'opt2')
      expect(game.state.stack.length).toBe(1)
      settle(game)
      const other = table()
      other.put(1, 'The Queen of Dale', 'queen')
      other.state.activeSeatId = 2
      other.put(1, 'Grizzly Bears', 'spare', 'handCards')
      cast(other, 2, 'Divination', 'div')
      expect(other.state.stack.length).toBe(2)
      settle(other, ['spare'])
      expect(other.seats[0].battlefieldCards.filter((card: any) => card.name === 'Human Soldier')).toHaveLength(1)
    })
  })
})

describe("l3c-cast-spells-and-taxes", () => {
  // L3C: "when you cast this spell" on permanents and spells, and cast triggers with counts the engine runs.
  let cards: Map<string, any>
  const NAMES = ['Supernatural Rescue', 'Hatchery Spider', 'Bruna, the Fading Light', 'Superior Foes of Spider-Man', 'Show of Confidence', 'Photon Blast Barrage',
    'Ancestral Communion', 'Genesis Hydra', 'Brain Gorgers', 'Bloodbond March', 'Charitable Levy', 'Magmablood Archaic',
    'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island', 'Plains', 'Kami of Ancient Law', 'Llanowar Elves', 'Serra Angel', 'Sol Ring', 'Divination', 'Lightning Helix', 'Ornithopter',
    'Speed, Young Avenger', 'Widespread Thieving', 'Mindmoil', 'Arjun, the Shifting Flame', "Sunbird's Invocation", 'Kiora, Sovereign of the Deep', 'Raging Goblin', 'Shock', 'Spawning Kraken']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  const settle = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 80 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const next = queue.length ? queue.shift() : undefined
        game.answer(choice.chooserSeatId, next === undefined ? { value: options.includes('no') ? 'no' : options.includes('keep') ? 'keep' : options[0] }
          : typeof next === 'object' ? next : { value: next })
      } else game.resolve()
    }
  }
  const cast = (game: any, seatId: number, name: string, id: string, targets: any = {}, choices?: any) => {
    const result = game.cast(seatId, name, id, targets, choices)
    expect(result.ok, result.error).toBe(true)
    return result
  }
  const counters = (card: any, kind = '+1/+1') => Number(kind === '+1/+1' ? card?.plusOneCounters ?? 0 : card?.[`${kind}Counters`] ?? 0)
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)
  // Puts these cards on top of the seat's library, the first one on top.
  const stack = (game: any, seatId: number, names: string[]) => names.slice().reverse().forEach((name, index) =>
    game.seats[seatId - 1].mainDeck.push({ ...structuredClone(cards.get(name)), id: `top-${seatId}-${name}-${index}`, ownerSeatId: seatId }))

  describe('L3C cast spells and taxes', () => {
    it('Supernatural Rescue: flash only with a Spirit; taps up to two creatures you don\'t control as it is cast; +1/+2', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const giant = game.put(2, 'Hill Giant', 'giant')
      game.state.activeSeatId = 2
      expect(game.cast(1, 'Supernatural Rescue', 'rescue1', { targetCardId: 'bears' }).ok).toBe(false)
      game.put(1, 'Kami of Ancient Law', 'kami')
      cast(game, 1, 'Supernatural Rescue', 'rescue2', { targetCardId: 'bears' })
      expect(offered(game)).not.toContain('bears')
      settle(game, [{ values: ['giant'] }])
      expect(giant.rotation).toBe(90)
      expect([Number(game.view(bears).power), Number(game.view(bears).toughness)]).toEqual([3, 4])
    })
    it('Hatchery Spider reveals X (creature cards in your graveyard) and may put a green permanent card with mana value X or less', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'dead1', 'graveyardCards')
      game.put(1, 'Hill Giant', 'dead2', 'graveyardCards')
      stack(game, 1, ['Serra Angel', 'Llanowar Elves'])
      cast(game, 1, 'Hatchery Spider', 'spider')
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      expect(offered(game)).toEqual(['top-1-Llanowar Elves-0'])
      settle(game, [{ values: ['top-1-Llanowar Elves-0'] }])
      expect(named(game, 1, 'Llanowar Elves')).toHaveLength(1)
      expect(named(game, 1, 'Hatchery Spider')).toHaveLength(1)
      expect(game.seats[0].mainDeck[0].name).toBe('Serra Angel')
    })
    it('Bruna may return an Angel or Human creature card as it is cast, not another creature card', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      cast(game, 1, 'Bruna, the Fading Light', 'bruna')
      expect(offered(game)).toEqual(['angel'])
      settle(game, ['angel', 'yes'])
      expect(game.onBattlefield(1, 'angel')).toBeDefined()
      expect(game.onBattlefield(1, 'bruna')).toBeDefined()
    })
    it('Superior Foes may exile the top card for a spell with mana value 4 or more, playable until another is exiled', () => {
      const game = table()
      game.put(1, 'Superior Foes of Spider-Man', 'foes')
      cast(game, 1, 'Grizzly Bears', 'bears')
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      const top = game.seats[0].mainDeck.at(-1).id
      cast(game, 1, 'Hill Giant', 'giant')
      expect(game.state.stack).toHaveLength(2)
      settle(game, ['yes'])
      expect(game.ids(game.seats[0].exileCards)).toContain(top)
    })
    it('Show of Confidence is copied once for each other instant and sorcery you cast this turn', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      cast(game, 1, 'Show of Confidence', 'show1', { targetCardId: 'bears' })
      settle(game)
      expect(counters(bears)).toBe(1)
      cast(game, 1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      settle(game)
      cast(game, 1, 'Show of Confidence', 'show2', { targetCardId: 'bears' })
      settle(game)
      // The first Show of Confidence and the bolt: two copies and the spell.
      expect(counters(bears)).toBe(1 + 3)
      expect(game.view(bears).keywords ?? []).toContain('Vigilance')
    })
    it('Photon Blast Barrage is copied X times', () => {
      const game = table()
      const giant = game.put(2, 'Serra Angel', 'giant')
      cast(game, 1, 'Photon Blast Barrage', 'barrage', { targetCardId: 'giant' }, { xValue: 2 })
      settle(game)
      expect(giant.damageMarked ?? 0).toBe(3)
      const other = table()
      const giant2 = other.put(2, 'Hill Giant', 'giant')
      cast(other, 1, 'Photon Blast Barrage', 'barrage', { targetCardId: 'giant' }, { xValue: 0 })
      settle(other)
      expect(giant2.damageMarked ?? 0).toBe(1)
    })
    it('Ancestral Communion is copied only while you control your commander', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'dead1', 'graveyardCards')
      game.put(1, 'Hill Giant', 'dead2', 'graveyardCards')
      cast(game, 1, 'Ancestral Communion', 'communion1', { targetCardId: 'dead1' })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      expect(game.ids(game.seats[0].handCards)).toContain('dead1')
      const commander = game.put(1, 'Kami of Ancient Law', 'commander')
      game.seats[0].commanderCard = commander
      cast(game, 1, 'Ancestral Communion', 'communion2', { targetCardId: 'dead2' })
      expect(game.state.stack).toHaveLength(2)
      settle(game)
      expect(game.ids(game.seats[0].handCards)).toContain('dead2')
      const theirs = table()
      const their = theirs.put(1, 'Kami of Ancient Law', 'their-commander', 'battlefieldCards')
      their.ownerSeatId = 2
      theirs.seats[1].commanderCard = their
      theirs.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
      cast(theirs, 1, 'Ancestral Communion', 'communion', { targetCardId: 'dead' })
      expect(theirs.state.stack).toHaveLength(1)
    })
    it('Genesis Hydra reveals X and may put a nonland permanent card with mana value X or less; enters with X counters', () => {
      const game = table()
      stack(game, 1, ['Island', 'Hill Giant', 'Grizzly Bears'])
      cast(game, 1, 'Genesis Hydra', 'hydra', {}, { xValue: 3 })
      game.resolve()
      // Hill Giant's mana value is 4, the Island a land.
      expect(offered(game)).toEqual(['top-1-Grizzly Bears-0'])
      settle(game, [{ values: ['top-1-Grizzly Bears-0'] }])
      expect(named(game, 1, 'Grizzly Bears')).toHaveLength(1)
      expect(counters(game.onBattlefield(1, 'hydra'))).toBe(3)
      expect(game.seats[0].mainDeck.map((card: any) => card.name)).toEqual(expect.arrayContaining(['Hill Giant', 'Island']))
    })
    it('Brain Gorgers is countered if any player sacrifices a creature, and resolves if none does', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Brain Gorgers', 'gorgers1')
      settle(game, [{ values: [] }, { values: [] }])
      expect(game.onBattlefield(1, 'gorgers1')).toBeDefined()
      cast(game, 1, 'Brain Gorgers', 'gorgers2')
      settle(game, [{ values: [] }, { values: ['giant'] }])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(1, 'gorgers2')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('gorgers2')
    })
    it('Bloodbond March returns every card with the creature spell\'s name from each graveyard', () => {
      const game = table()
      game.put(1, 'Bloodbond March', 'march')
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      game.put(2, 'Hill Giant', 'other', 'graveyardCards')
      cast(game, 1, 'Divination', 'div')
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Grizzly Bears', 'bears')
      settle(game)
      expect(game.onBattlefield(1, 'mine')).toBeDefined()
      expect(game.onBattlefield(2, 'theirs')).toBeDefined()
      expect(game.ids(game.seats[1].graveyardCards)).toContain('other')
    })
    it('Charitable Levy taxes noncreature spells and at three collection counters is sacrificed for a card and a Plains', () => {
      const game = table()
      const levy = game.put(1, 'Charitable Levy', 'levy')
      game.put(1, 'Plains', 'plains', 'mainDeck')
      game.seats[0].mainDeck.unshift(game.seats[0].mainDeck.pop())
      const before = Object.values(game.seats[1].manaCounters).reduce((a: number, b: any) => a + Number(b), 0)
      cast(game, 2, 'Lightning Bolt', 'bolt1', { targetSeatId: 1 })
      expect(before - Object.values(game.seats[1].manaCounters).reduce((a: number, b: any) => a + Number(b), 0)).toBe(2)
      settle(game)
      cast(game, 1, 'Grizzly Bears', 'bears')
      settle(game)
      expect(counters(levy, 'collection')).toBe(1)
      cast(game, 2, 'Lightning Bolt', 'bolt2', { targetSeatId: 1 })
      settle(game)
      const hand = game.seats[0].handCards.length
      cast(game, 1, 'Sol Ring', 'ring')
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.seats[0].pendingLandcycling?.candidateCardIds).toContain('plains')
      expect((resolveLandcycling(game.seats[0], 'plains', Math.random, false, game.state, game.seats) as any).ok).toBe(true)
      settle(game)
      expect(game.onBattlefield(1, 'levy')).toBeUndefined()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.onBattlefield(1, 'plains')?.rotation).toBe(90)
    })
    it('Magmablood Archaic gives your creatures +1/+0 for each color of mana spent on an instant or sorcery', () => {
      const game = table()
      const archaic = game.put(1, 'Magmablood Archaic', 'archaic')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      cast(game, 1, 'Lightning Helix', 'helix', { targetSeatId: 2 })
      settle(game)
      expect(Number(game.view(bears).power)).toBe(4)
      cast(game, 1, 'Ornithopter', 'thopter')
      expect(game.state.stack).toHaveLength(1)
      void archaic
    })
    it('Speed, Young Avenger: pay {1}, then a creature with haste can be blocked only by creatures with haste; no pay, no target', () => {
      const game = table()
      game.put(1, 'Speed, Young Avenger', 'speed')
      game.put(1, 'Raging Goblin', 'goblin')
      game.put(1, 'Grizzly Bears', 'bears')
      cast(game, 1, 'Lightning Bolt', 'bolt1', { targetSeatId: 2 })
      game.resolve()
      game.answer(1, { value: 'pay' })
      expect(offered(game)).toContain('goblin')
      expect(offered(game)).not.toContain('bears')
      settle(game, ['goblin'])
      const goblin = game.view(game.onBattlefield(1, 'goblin'))
      expect(game.state.continuousEffects).toEqual(expect.arrayContaining([expect.objectContaining({ targetCardId: 'goblin', duration: 'untilEndOfTurn',
        operation: { type: 'restrictBlockers', blockerFilter: { types: ['Creature'], lacksKeyword: 'Haste' } } })]))
      void goblin
      const before = game.state.continuousEffects.length
      cast(game, 1, 'Lightning Bolt', 'bolt2', { targetSeatId: 2 })
      settle(game, ['decline'])
      expect(game.state.continuousEffects.length).toBe(before)
    })
    it('Widespread Thieving makes a Treasure for a multicolored spell and, for {W}{U}{B}{R}{G}, lets you play the hidden card', () => {
      const game = table()
      const thieving = game.put(1, 'Widespread Thieving', 'thieving')
      const hidden = game.put(1, 'Hill Giant', 'hidden', 'exileCards')
      Object.assign(hidden, { isHideawayFaceDown: true, hideawaySourceCardId: 'thieving' })
      thieving.hideawayCardId = 'hidden'
      cast(game, 1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Lightning Helix', 'helix', { targetSeatId: 2 })
      settle(game, ['decline'])
      expect(named(game, 1, 'Treasure')).toHaveLength(1)
      expect(hidden.landImpulsePermission).toBeUndefined()
      cast(game, 1, 'Lightning Helix', 'helix2', { targetSeatId: 2 })
      game.resolve()
      game.answer(1, { value: 'pay' })
      expect(named(game, 1, 'Treasure')).toHaveLength(2)
      // RV45 (608.2g): cast while the ability resolves.
      expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'castOffer', chooserSeatId: 1, options: [{ id: 'hidden', free: true }] })
      expect(hidden.landImpulsePermission).toBeUndefined()
    })
    it('Mindmoil and Arjun put your hand on the bottom in the order you choose and draw that many', () => {
      for (const name of ['Mindmoil', 'Arjun, the Shifting Flame']) {
        const game = table()
        game.put(1, name, 'engine')
        game.put(1, 'Hill Giant', 'h1', 'handCards')
        game.put(1, 'Grizzly Bears', 'h2', 'handCards')
        const tops = game.seats[0].mainDeck.slice(-2).map((card: any) => card.id)
        cast(game, 1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
        game.resolve()
        expect(game.state.pendingKeywordChoice?.decision?.type).toBe('orderObjects')
        game.answer(1, { values: ['h2', 'h1'] })
        settle(game)
        expect(game.ids(game.seats[0].handCards).sort(), name).toEqual(tops.sort())
        expect(game.ids(game.seats[0].mainDeck).slice(0, 2), name).toEqual(['h2', 'h1'])
      }
    })
    it('Sunbird\'s Invocation casts a revealed spell with mana value X or less free, only for a spell cast from your hand', () => {
      const game = table()
      game.put(1, "Sunbird's Invocation", 'invocation')
      stack(game, 1, ['Island', 'Shock', 'Hill Giant'])
      // An opponent's spell from their hand: not yours.
      cast(game, 2, 'Lightning Bolt', 'their-bolt', { targetSeatId: 1 })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Grizzly Bears', 'bears')
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      expect(offered(game)).toEqual(['top-1-Shock-1'])
      game.answer(1, { value: 'decline' })
      settle(game)
      expect(game.seats[0].mainDeck.slice(0, 2).map((card: any) => card.name).sort()).toEqual(['Island', 'Shock'])
    })
    it('Kiora looks at X for a Kraken, Leviathan, Octopus or Serpent spell from your hand and offers a spell with lesser mana value', () => {
      const game = table()
      game.put(1, 'Kiora, Sovereign of the Deep', 'kiora')
      cast(game, 1, 'Grizzly Bears', 'bears')
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      stack(game, 1, ['Hill Giant', 'Spawning Kraken', 'Shock', 'Island'])
      cast(game, 1, 'Spawning Kraken', 'kraken')
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      expect(offered(game).sort()).toEqual(['top-1-Hill Giant-3', 'top-1-Shock-1'].sort())
      game.answer(1, { value: 'decline' })
      settle(game)
    })
  })
})
