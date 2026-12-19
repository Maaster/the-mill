// Consolidated test suite (6 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { validateProgram } from '../server/engine/interpreter.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility, createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { authoredByName } from './support/authored-lookup'
import { table as makeTable } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

describe("c1a-activated-costs", () => {
  // C1A: authored definitions for creatures with custom activated ability costs and targets.
  let cards: Map<string, any>

  const NAMES = ['Flickering Spirit', 'Aethergeode Miner', 'Hand of Justice', 'Zombie Assassin', 'Lightning Mare',
    'Drillworks Mole', 'Serrated Biskelion', 'Skirsdag High Priest', 'Krovikan Sorcerer', 'Lychguard',
    'Grizzly Bears', 'Savannah Lions', 'Glory Seeker', 'Dark Ritual', 'Lightning Bolt', 'Counterspell', 'Murder',
    'Merfolk of the Pearl Trident', 'Isamaru, Hound of Konda', 'Llanowar Elves', 'Island']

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
      costPayments?: { cardIds: string[] }[] } = {}) => activateLandAbility(seats, state, 1, cardId, options.index ?? 0,
      options.targetCardId, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, options.targetCardIds, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, options.costPayments) as any
    const resolve = () => {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
      return resolved
    }
    const view = (card: any) => {
      refreshBattlefieldRuleEffects(seats, state)
      return deriveCardCharacteristics(card, state.continuousEffects, seats, state) as any
    }
    const ids = (zone: any[]) => zone.map((card: any) => card.id)
    const onBattlefield = (seatId: number, id: string) => seats[seatId - 1].battlefieldCards.find((card: any) => card.id === id)
    return { seats, state, put, cast, activate, resolve, view, ids, onBattlefield }
  }

  describe('C1A permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Flickering Spirit', { white: 8 }], ['Hand of Justice', { white: 8 }],
        ['Zombie Assassin', { black: 8 }], ['Lightning Mare', { red: 7 }], ['Krovikan Sorcerer', { blue: 8 }],
        ['Lychguard', { black: 8 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card').ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Flickering Spirit and Aethergeode Miner', () => {
    it('exiles the creature and returns it as a new object, without its counters', () => {
      const game = table()
      const spirit = game.put(1, 'Flickering Spirit', 'spirit')
      spirit.plusOneCounters = 1
      spirit.damageMarked = 1
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      const activated = game.activate('spirit')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      const returned = game.onBattlefield(1, 'spirit')
      expect(returned).toBeTruthy()
      expect(returned.plusOneCounters ?? 0).toBe(0)
      expect(returned.damageMarked ?? 0).toBe(0)
      expect(game.seats[0].exileCards).toHaveLength(0)
      // Without {3}{W} it can't be activated.
      expect(game.activate('spirit').ok).toBe(false)
    })

    it('gets two energy when it attacks, and pays two energy to blink itself', () => {
      const game = table()
      game.put(1, 'Aethergeode Miner', 'miner')
      expect(game.activate('miner').ok).toBe(false)
      game.state.step = 'declareAttackers'
      queueTriggeredAbilities(game.seats, game.state, [{ type: 'creature-attacks', cardId: 'miner', attackerSeatId: 1,
        defenderSeatId: 2, seatId: 1 }], getBattlefieldTriggeredAbilities)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].energyCounters).toBe(2)
      const activated = game.activate('miner')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].energyCounters).toBe(0)
      game.resolve()
      expect(game.onBattlefield(1, 'miner')).toBeTruthy()
    })
  })

  describe('Hand of Justice', () => {
    it('taps three untapped white creatures you control to destroy target creature', () => {
      const game = table()
      game.put(1, 'Hand of Justice', 'hand')
      for (const id of ['lions-1', 'lions-2', 'seeker']) game.put(1, id === 'seeker' ? 'Glory Seeker' : 'Savannah Lions', id)
      game.put(1, 'Grizzly Bears', 'green-bear')
      game.put(2, 'Grizzly Bears', 'enemy')
      game.put(2, 'Savannah Lions', 'enemy-lions')
      // A green creature or an opponent's white creature doesn't pay the cost.
      expect(game.activate('hand', { targetCardId: 'enemy', costPayments: [{ cardIds: ['lions-1', 'lions-2', 'green-bear'] }] }).ok)
        .toBe(false)
      expect(game.activate('hand', { targetCardId: 'enemy', costPayments: [{ cardIds: ['lions-1', 'lions-2', 'enemy-lions'] }] }).ok)
        .toBe(false)
      const activated = game.activate('hand', { targetCardId: 'enemy', costPayments: [{ cardIds: ['lions-1', 'lions-2', 'seeker'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(['hand', 'lions-1', 'lions-2', 'seeker'].every((id) => game.onBattlefield(1, id).rotation === 90)).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['enemy'])
    })
  })

  describe('Zombie Assassin', () => {
    it('exiles two graveyard cards and itself to destroy a nonblack creature, which can\'t be regenerated', () => {
      const game = table()
      game.put(1, 'Zombie Assassin', 'assassin')
      game.put(1, 'Dark Ritual', 'ritual', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'enemy')
      game.put(2, 'Zombie Assassin', 'enemy-zombie')
      expect(game.activate('assassin', { targetCardId: 'enemy-zombie', costPayments: [{ cardIds: ['ritual', 'bolt'] }] }).ok)
        .toBe(false)
      const activated = game.activate('assassin', { targetCardId: 'enemy', costPayments: [{ cardIds: ['ritual', 'bolt'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.ids(game.seats[0].exileCards).sort()).toEqual(['assassin', 'bolt', 'ritual'])
      Object.assign(game.onBattlefield(2, 'enemy'), { regenerationShields: 1, regenerationShieldTurnNumber: 2 })
      game.resolve()
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['enemy'])
    })
  })

  describe('Lightning Mare', () => {
    it('can\'t be countered, can\'t be blocked by blue creatures, and pumps itself', () => {
      const game = table()
      expect(game.cast(1, 'Lightning Mare', 'mare').ok).toBe(true)
      const spell = game.state.stack.at(-1)
      const counter = game.cast(2, 'Counterspell', 'counter', { stackObjectId: spell.id })
      expect(counter.ok, counter.error).toBe(true)
      game.resolve()
      expect(game.state.stack.map((item: any) => item.id)).toEqual([spell.id])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['counter'])
      game.state.prioritySeatId = 1
      while (game.state.stack.length > 0) game.resolve()
      const mare = game.onBattlefield(1, 'mare')
      expect(mare).toBeTruthy()
      const before = game.view(mare).power
      const restriction = game.state.continuousEffects.find((effect: any) => effect.sourceCardId === 'mare'
        && effect.operation?.type === 'restrictBlockers')
      expect(restriction?.operation.blockerFilter).toMatchObject({ hasColor: 'U' })
      expect(game.activate('mare').ok).toBe(true)
      game.resolve()
      expect(game.view(mare).power).toBe(before + 1)
    })
  })

  describe('Drillworks Mole', () => {
    it('puts a counter on itself and on up to one target commander creature you control', () => {
      const game = table()
      const mole = game.put(1, 'Drillworks Mole', 'mole')
      const commander = game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
      game.seats[0].commanderCard = commander
      game.put(1, 'Grizzly Bears', 'bear')
      // A creature that isn't your commander isn't a legal target.
      expect(game.activate('mole', { targetCardIds: ['bear'] }).ok).toBe(false)
      const activated = game.activate('mole', { targetCardIds: ['isamaru'] })
      expect(activated.ok, activated.error).toBe(true)
      while (game.state.stack.length > 0) game.resolve()
      expect(game.view(mole).power).toBe(2)
      expect(game.view(commander).power).toBe(3)
    })

    it('puts a counter on itself with no target', () => {
      const game = table()
      const mole = game.put(1, 'Drillworks Mole', 'mole')
      const activated = game.activate('mole', { targetCardIds: [] })
      expect(activated.ok, activated.error).toBe(true)
      while (game.state.stack.length > 0) game.resolve()
      expect(game.view(mole).power).toBe(2)
    })
  })

  describe('Serrated Biskelion', () => {
    it('puts a -1/-1 counter on itself and on target creature', () => {
      const game = table()
      const biskelion = game.put(1, 'Serrated Biskelion', 'biskelion')
      const bear = game.put(2, 'Grizzly Bears', 'enemy')
      const activated = game.activate('biskelion', { targetCardId: 'enemy' })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.view(biskelion)).toMatchObject({ power: 1, toughness: 1 })
      expect(game.view(bear)).toMatchObject({ power: 1, toughness: 1 })
      // It's tapped now: the {T} cost can't be paid again.
      expect(game.activate('biskelion', { targetCardId: 'enemy' }).ok).toBe(false)
    })
  })

  describe('Skirsdag High Priest', () => {
    it('makes a 5/5 flying Demon only if a creature died this turn', () => {
      const game = table()
      game.put(1, 'Skirsdag High Priest', 'priest')
      game.put(1, 'Grizzly Bears', 'bear-1')
      game.put(1, 'Savannah Lions', 'lions')
      game.put(2, 'Grizzly Bears', 'enemy')
      expect(game.activate('priest', { costPayments: [{ cardIds: ['bear-1', 'lions'] }] }).ok).toBe(false)
      expect(game.cast(1, 'Murder', 'murder', { targetCardId: 'enemy' }).ok).toBe(true)
      game.resolve()
      game.state.prioritySeatId = 1
      const activated = game.activate('priest', { costPayments: [{ cardIds: ['bear-1', 'lions'] }] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      const demon = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Demon')
      expect(game.view(demon)).toMatchObject({ power: 5, toughness: 5 })
      expect(game.view(demon).keywords).toContain('Flying')
    })
  })

  describe('Krovikan Sorcerer', () => {
    it('discards a nonblack card to draw one, and refuses a black card for that ability', () => {
      const game = table()
      game.put(1, 'Krovikan Sorcerer', 'sorcerer')
      game.put(1, 'Dark Ritual', 'ritual', 'handCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      expect(game.activate('sorcerer', { costPayments: [{ cardIds: ['ritual'] }] }).ok).toBe(false)
      const activated = game.activate('sorcerer', { costPayments: [{ cardIds: ['bolt'] }] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bolt'])
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['deck-1-4', 'ritual'])
    })

    it('discards a black card to draw two, then discards one of them', () => {
      const game = table()
      game.put(1, 'Krovikan Sorcerer', 'sorcerer')
      game.put(1, 'Dark Ritual', 'ritual', 'handCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      expect(game.activate('sorcerer', { index: 1, costPayments: [{ cardIds: ['bolt'] }] }).ok).toBe(false)
      const activated = game.activate('sorcerer', { index: 1, costPayments: [{ cardIds: ['ritual'] }] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      // Only the two drawn cards are offered.
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)
      expect(options.sort()).toEqual(['deck-1-3', 'deck-1-4'])
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['deck-1-3'] }).ok).toBe(true)
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['bolt', 'deck-1-4'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['deck-1-3', 'ritual'])
    })
  })

  describe('Lychguard', () => {
    it('is sacrificed to return all legendary creature cards from your graveyard to your hand', () => {
      const game = table()
      game.put(1, 'Lychguard', 'lychguard')
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.put(2, 'Isamaru, Hound of Konda', 'enemy-isamaru', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 2 }
      expect(game.activate('lychguard').ok).toBe(false)
      game.seats[0].manaCounters.colorless = 3
      const activated = game.activate('lychguard')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('lychguard')
      game.resolve()
      expect(game.ids(game.seats[0].handCards)).toEqual(['isamaru'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['bear', 'lychguard'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['enemy-isamaru'])
    })
  })
})

describe("c1b-activated-effects", () => {
  // C1B: authored definitions for custom activated ability effects and durations.
  let cards: Map<string, any>

  const NAMES = ['Razorgrass Invoker', 'Woeleecher', 'Wishful Merfolk', 'Karplusan Giant', 'Tome Shredder',
    "Varchild's Crusader", 'Planebound Accomplice', 'Kwain, Itinerant Meddler', 'Aura of Dominion', 'Carrionette',
    'Grizzly Bears', 'Serrated Biskelion', 'Snow-Covered Mountain', 'Mountain', 'Lightning Bolt', 'Grizzly Bears',
    'Dark Ritual', 'Wall of Stone', 'Ajani Goldmane', 'Island']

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
    const view = (card: any) => {
      refreshBattlefieldRuleEffects(seats, state)
      return deriveCardCharacteristics(card, state.continuousEffects, seats, state) as any
    }
    const ids = (zone: any[]) => zone.map((card: any) => card.id)
    const onBattlefield = (seatId: number, id: string) => seats[seatId - 1].battlefieldCards.find((card: any) => card.id === id)
    return { seats, state, put, cast, activate, resolve, view, ids, onBattlefield }
  }

  describe('C1B permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Razorgrass Invoker', { green: 8 }], ['Woeleecher', { white: 8 }],
        ['Karplusan Giant', { red: 8 }], ['Kwain, Itinerant Meddler', { white: 8, blue: 8 }],
        ['Carrionette', { black: 8 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card').ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })

    it('casts Aura of Dominion onto a creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.cast(1, 'Aura of Dominion', 'aura', { targetCardId: 'bear' }).ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'aura').attachedToCardId).toBe('bear')
    })
  })

  describe('Razorgrass Invoker', () => {
    it('pumps itself and up to one other target creature', () => {
      const game = table()
      const invoker = game.put(1, 'Razorgrass Invoker', 'invoker')
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      // Not itself as the "other" target.
      expect(game.activate('invoker', { targetCardIds: ['invoker'] }).ok).toBe(false)
      const activated = game.activate('invoker', { targetCardIds: ['bear'] })
      expect(activated.ok, activated.error).toBe(true)
      while (game.state.stack.length > 0) game.resolve()
      expect(game.view(invoker)).toMatchObject({ power: 7, toughness: 6 })
      expect(game.view(bear)).toMatchObject({ power: 5, toughness: 5 })
      game.seats[0].manaCounters.colorless = 9
      expect(game.activate('invoker', { targetCardIds: [] }).ok).toBe(true)
      while (game.state.stack.length > 0) game.resolve()
      expect(game.view(invoker)).toMatchObject({ power: 10, toughness: 9 })
    })
  })

  describe('Woeleecher', () => {
    it('removes a -1/-1 counter and gains 2 life, and gains nothing from a creature without one', () => {
      const game = table()
      game.put(1, 'Woeleecher', 'leecher')
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      bear.minusOneCounters = 1
      const plain = game.put(2, 'Grizzly Bears', 'plain')
      expect(game.view(bear).power).toBe(1)
      const activated = game.activate('leecher', { targetCardId: 'bear' })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.view(bear).power).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(22)
      game.onBattlefield(1, 'leecher').rotation = 0
      expect(game.activate('leecher', { targetCardId: 'plain' }).ok).toBe(true)
      game.resolve()
      expect(game.view(plain).power).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(22)
    })
  })

  describe('Wishful Merfolk', () => {
    it('loses defender and becomes a Human until end of turn', () => {
      const game = table()
      const merfolk = game.put(1, 'Wishful Merfolk', 'merfolk')
      expect(game.view(merfolk).keywords).toContain('Defender')
      expect(game.activate('merfolk').ok).toBe(true)
      game.resolve()
      const view = game.view(merfolk)
      expect(view.keywords).not.toContain('Defender')
      expect(view.typeLine).toMatch(/— Human$/)
      expect(view.typeLine).not.toMatch(/Merfolk/)
    })
  })

  describe('Karplusan Giant', () => {
    it('taps an untapped snow land you control for +1/+1, not a land that isn\'t snow', () => {
      const game = table()
      const giant = game.put(1, 'Karplusan Giant', 'giant')
      game.put(1, 'Mountain', 'mountain')
      game.put(1, 'Snow-Covered Mountain', 'snow')
      expect(game.activate('giant', { costPayments: [{ cardIds: ['mountain'] }] }).ok).toBe(false)
      const activated = game.activate('giant', { costPayments: [{ cardIds: ['snow'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'snow').rotation).toBe(90)
      game.resolve()
      expect(game.view(giant)).toMatchObject({ power: 4, toughness: 4 })
      // The snow land is tapped now.
      expect(game.activate('giant', { costPayments: [{ cardIds: ['snow'] }] }).ok).toBe(false)
    })
  })

  describe('Tome Shredder', () => {
    it('exiles an instant or sorcery card from your graveyard for a +1/+1 counter', () => {
      const game = table()
      const shredder = game.put(1, 'Tome Shredder', 'shredder')
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      expect(game.activate('shredder', { costPayments: [{ cardIds: ['bear'] }] }).ok).toBe(false)
      const activated = game.activate('shredder', { costPayments: [{ cardIds: ['bolt'] }] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].exileCards)).toEqual(['bolt'])
      expect(game.view(shredder)).toMatchObject({ power: 3, toughness: 3 })
    })
  })

  describe("Varchild's Crusader", () => {
    it('can\'t be blocked except by Walls this turn, and is sacrificed at the next end step', () => {
      const game = table()
      game.put(1, "Varchild's Crusader", 'crusader')
      const activated = game.activate('crusader')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      const restriction = game.state.continuousEffects.find((effect: any) => effect.targetCardId === 'crusader'
        && effect.operation?.type === 'restrictBlockers')
      expect(restriction?.operation.blockerFilter).toMatchObject({ lacksSubtype: 'Wall' })
      // The sacrifice is scheduled for this turn's end step.
      expect(game.onBattlefield(1, 'crusader').sacrificeAtNextEndStepTurnNumber).toBe(2)
    })
  })

  describe('Planebound Accomplice', () => {
    it('puts a planeswalker card from your hand onto the battlefield, or nothing when you decline', () => {
      const game = table()
      game.put(1, 'Planebound Accomplice', 'accomplice')
      game.put(1, 'Ajani Goldmane', 'ajani', 'handCards')
      game.put(1, 'Grizzly Bears', 'bear', 'handCards')
      expect(game.activate('accomplice').ok).toBe(true)
      game.resolve()
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value ?? option.id)
      expect(options).toContain('ajani')
      expect(options).not.toContain('bear')
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'ajani' }).ok).toBe(true)
      expect(game.onBattlefield(1, 'ajani').sacrificeAtNextEndStepTurnNumber).toBe(2)
      expect(game.onBattlefield(1, 'accomplice').sacrificeAtNextEndStepTurnNumber).toBeUndefined()
    })

    it('does nothing when you decline', () => {
      const game = table()
      game.put(1, 'Planebound Accomplice', 'accomplice')
      game.put(1, 'Ajani Goldmane', 'ajani', 'handCards')
      expect(game.activate('accomplice').ok).toBe(true)
      game.resolve()
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'decline' }).ok).toBe(true)
      expect(game.ids(game.seats[0].handCards)).toEqual(['ajani'])
    })
  })

  describe('Kwain, Itinerant Meddler', () => {
    it('lets each player draw, and only those who drew gain 1 life', () => {
      const game = table()
      game.put(1, 'Kwain, Itinerant Meddler', 'kwain')
      expect(game.activate('kwain').ok).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1 })
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' }).ok).toBe(true)
      expect(game.state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 2 })
      expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'no' }).ok).toBe(true)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[1].handCards).toHaveLength(0)
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[1].lifeTotal).toBe(20)
      // It's tapped: it can't be activated again.
      expect(game.activate('kwain').ok).toBe(false)
    })
  })

  describe('Aura of Dominion', () => {
    it('taps an untapped creature you control to untap the enchanted creature', () => {
      const game = table()
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Grizzly Bears', 'helper')
      game.put(2, 'Grizzly Bears', 'enemy')
      const aura = game.put(1, 'Aura of Dominion', 'aura')
      aura.attachedToCardId = 'bear'
      bear.rotation = 90
      expect(game.activate('aura', { additional: ['enemy'] }).ok).toBe(false)
      const activated = game.activate('aura', { additional: ['helper'] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'helper').rotation).toBe(90)
      game.resolve()
      expect(game.onBattlefield(1, 'bear').rotation).toBe(0)
    })
  })

  describe('Carrionette', () => {
    it('is activated only from your graveyard, and exiles itself and the target unless its controller pays {2}', () => {
      const game = table()
      game.put(1, 'Carrionette', 'carrionette')
      game.put(2, 'Grizzly Bears', 'enemy')
      expect(game.activate('carrionette', { targetCardId: 'enemy' }).ok).toBe(false)
      game.seats[0].battlefieldCards = []
      game.put(1, 'Carrionette', 'carrionette', 'graveyardCards')
      const activated = game.activate('carrionette', { targetCardId: 'enemy' })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 2 })
      expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'decline' }).ok).toBe(true)
      expect(game.ids(game.seats[0].exileCards)).toEqual(['carrionette'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['enemy'])
    })

    it('exiles neither when the creature\'s controller pays {2}', () => {
      const game = table()
      game.put(1, 'Carrionette', 'carrionette', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'enemy')
      expect(game.activate('carrionette', { targetCardId: 'enemy' }).ok).toBe(true)
      game.resolve()
      expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'pay' }).ok).toBe(true)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['carrionette'])
      expect(game.onBattlefield(2, 'enemy')).toBeTruthy()
      expect(Object.values(game.seats[1].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(52)
    })
  })
})

describe("c1c-authored-triggers", () => {
  // C1C: authored definitions for enters, dies, attack, and upkeep triggers with
  // optional costs, remembered objects, and unless-payment effects.
  let cards: Map<string, any>

  const NAMES = ['Rubblebelt Braggart', 'Gravelgill Scoundrel', 'Bleak Coven Vampires', 'Plaguecrafter',
    'Elektra, Femme Fatale', 'Crypt Lurker', 'Rooting Kavu', 'Non-Human Cannonball', 'Creeping Bloodsucker',
    'Vigil for the Lost', 'Grizzly Bears', 'Sol Ring', 'Ajani Goldmane', 'Murder', 'Lightning Bolt', 'Island']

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

  const attack = (cardId: string) => [{ type: 'creature-attacks', cardId, seatId: 1, defenderSeatId: 2 }]

  describe('C1C permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Rubblebelt Braggart', { red: 8 }], ['Gravelgill Scoundrel', { blue: 8 }],
        ['Rooting Kavu', { green: 7 }], ['Creeping Bloodsucker', { black: 8 }], ['Vigil for the Lost', { white: 8 }],
        ['Non-Human Cannonball', { red: 8 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card').ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Rubblebelt Braggart', () => {
    it('may suspect itself when it attacks, and doesn\'t trigger once suspected', () => {
      const game = table()
      const braggart = game.put(1, 'Rubblebelt Braggart', 'braggart')
      game.state.step = 'declareAttackers'
      game.trigger(attack('braggart'))
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(braggart.suspected ?? false).toBe(false)
      game.trigger(attack('braggart'))
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.view(braggart).keywords).toContain('Menace')
      game.trigger(attack('braggart'))
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Gravelgill Scoundrel', () => {
    it('can\'t be blocked if you tap another untapped creature you control', () => {
      const game = table()
      const scoundrel = game.put(1, 'Gravelgill Scoundrel', 'scoundrel')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Grizzly Bears', 'enemy')
      game.state.step = 'declareAttackers'
      game.trigger(attack('scoundrel'))
      game.resolve()
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)
      expect(options).toEqual(['bear'])
      game.answer(1, { cardIds: ['bear'] })
      expect(game.onBattlefield(1, 'bear').rotation).toBe(90)
      expect(game.view(scoundrel).keywords).toContain("Can't be blocked")
    })

    it('stays blockable when you tap nothing', () => {
      const game = table()
      const scoundrel = game.put(1, 'Gravelgill Scoundrel', 'scoundrel')
      game.put(1, 'Grizzly Bears', 'bear')
      game.state.step = 'declareAttackers'
      game.trigger(attack('scoundrel'))
      game.resolve()
      game.answer(1, { cardIds: [] })
      expect(game.onBattlefield(1, 'bear').rotation).toBe(0)
      expect(game.view(scoundrel).keywords ?? []).not.toContain("Can't be blocked")
    })
  })

  describe('Bleak Coven Vampires', () => {
    it('drains 4 with three artifacts, and doesn\'t trigger with fewer', () => {
      const game = table()
      expect(game.cast(1, 'Bleak Coven Vampires', 'vampires').ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(0)
      const game2 = table()
      for (const id of ['ring-1', 'ring-2', 'ring-3']) game2.put(1, 'Sol Ring', id)
      expect(game2.cast(1, 'Bleak Coven Vampires', 'vampires').ok).toBe(true)
      game2.resolve()
      expect(game2.state.stack).toHaveLength(1)
      game2.answer(1, { value: '2' })
      game2.resolve()
      expect(game2.seats[1].lifeTotal).toBe(16)
      expect(game2.seats[0].lifeTotal).toBe(24)
    })
  })

  describe('Plaguecrafter', () => {
    it('makes each player sacrifice a creature or planeswalker; a player with neither discards', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Lightning Bolt', 'their-card', 'handCards')
      expect(game.cast(1, 'Plaguecrafter', 'crafter').ok).toBe(true)
      game.resolve()
      game.resolve()
      // You choose among your creatures (Plaguecrafter included); the opponent has none.
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(1)
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id).sort()
      expect(options).toEqual(['bear', 'crafter'])
      game.answer(1, { cardIds: ['bear'] })
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bear'])
      // The opponent, who had nothing to sacrifice, discards.
      expect(game.state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 2 })
      game.answer(2, { value: 'their-card' })
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-card'])
      expect(game.ids(game.seats[0].handCards)).toEqual([])
    })
  })

  describe('Elektra, Femme Fatale', () => {
    it('deals 2 damage to you, then 4 damage to target creature', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'enemy')
      expect(game.cast(1, 'Elektra, Femme Fatale', 'elektra').ok).toBe(true)
      game.resolve()
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.state.stack).toHaveLength(1)
      game.answer(1, { value: 'enemy' })
      game.resolve()
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['enemy'])
    })

    it('does nothing when you decline', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'enemy')
      expect(game.cast(1, 'Elektra, Femme Fatale', 'elektra').ok).toBe(true)
      game.resolve()
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Crypt Lurker', () => {
    it('discards a creature card to draw a card; a noncreature card isn\'t offered', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear-card', 'handCards')
      game.put(1, 'Grizzly Bears', 'other-bear-card', 'handCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      expect(game.cast(1, 'Crypt Lurker', 'lurker').ok).toBe(true)
      game.resolve()
      game.resolve()
      game.answer(1, { value: 'yes' })
      const modes = game.state.pendingKeywordChoice.decision.options
      game.answer(1, { value: modes[1].value })
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)
      expect(options.sort()).toEqual(['bear-card', 'other-bear-card'])
      game.answer(1, { cardIds: ['bear-card'] })
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bear-card'])
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['bolt', 'deck-1-4', 'other-bear-card'])
    })

    it('sacrifices a creature to draw a card', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.cast(1, 'Crypt Lurker', 'lurker').ok).toBe(true)
      game.resolve()
      game.resolve()
      game.answer(1, { value: 'yes' })
      const modes = game.state.pendingKeywordChoice.decision.options
      game.answer(1, { value: modes[0].value })
      game.answer(1, { cardIds: ['bear'] })
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bear'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['deck-1-4'])
    })
  })

  describe('Rooting Kavu', () => {
    it('may be exiled when it dies to shuffle your creature cards from your graveyard into your library', () => {
      const game = table()
      game.put(1, 'Rooting Kavu', 'kavu')
      game.put(1, 'Grizzly Bears', 'dead-bear', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'old-bolt', 'graveyardCards')
      expect(game.cast(1, 'Murder', 'murder', { targetCardId: 'kavu' }).ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.ids(game.seats[0].exileCards)).toEqual(['kavu'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['murder', 'old-bolt'])
      expect(game.ids(game.seats[0].mainDeck)).toContain('dead-bear')
    })

    it('does nothing when you decline', () => {
      const game = table()
      game.put(1, 'Rooting Kavu', 'kavu')
      game.put(1, 'Grizzly Bears', 'dead-bear', 'graveyardCards')
      expect(game.cast(1, 'Murder', 'murder', { targetCardId: 'kavu' }).ok).toBe(true)
      game.resolve()
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['dead-bear', 'kavu', 'murder'])
    })
  })

  describe('Non-Human Cannonball', () => {
    it('rolls a die when it dies and deals that much damage to you on 4 or less', () => {
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const game = table()
        game.put(1, 'Non-Human Cannonball', 'cannonball')
        expect(game.cast(1, 'Murder', 'murder', { targetCardId: 'cannonball' }).ok).toBe(true)
        game.resolve()
        expect(game.state.stack).toHaveLength(1)
        const resolved = game.resolve()
        const roll = resolved.events.find((event: any) => event.type === 'dice-rolled')?.result
        expect(roll).toBeGreaterThanOrEqual(1)
        expect(roll).toBeLessThanOrEqual(6)
        expect(20 - game.seats[0].lifeTotal).toBe(roll <= 4 ? roll : 0)
      }
    })
  })

  describe('Creeping Bloodsucker', () => {
    it('deals 1 damage to each opponent at your upkeep and gains that much life', () => {
      const game = table()
      game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3' })
      game.put(1, 'Creeping Bloodsucker', 'bloodsucker')
      game.state.step = 'upkeep'
      game.trigger([{ type: 'upkeep-begins', cardId: 'bloodsucker', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[2].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(22)
    })
  })

  describe('Vigil for the Lost', () => {
    it('pays {X} when a creature you control dies to gain X life, and not for an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Vigil for the Lost', 'vigil')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Grizzly Bears', 'enemy')
      expect(game.cast(1, 'Murder', 'murder-1', { targetCardId: 'enemy' }).ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(0)
      game.state.prioritySeatId = 1
      expect(game.cast(1, 'Murder', 'murder-2', { targetCardId: 'bear' }).ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 3 })
      const manaBefore = Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)
      game.answer(1, { value: 'pay' })
      const manaAfter = Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)
      expect(manaBefore - manaAfter).toBe(3)
      expect(game.seats[0].lifeTotal).toBe(23)
    })
  })
})

describe("c2-authored-programs", () => {
  // C2: every effect program of the package's authored definitions passes the
  // engine's program schema (a program that fails it is dropped at trigger
  // time without an error, so a behavior test alone may miss a typo).
  const C2_NAMES = [
    "Glamer Gifter",
    "Dark Maze",
    "Surge Mare",
    "Sigardian Savior",
    "Wei Assassins",
    "Chrome Courier",
    "Blinding Souleater",
    "Lord of Tresserhorn",
    "Cutthroat Negotiator",
    "Feldon, Ronom Excavator",
    "Nick Valentine, Private Eye",
    "Strongbox Raider",
    "Gitaxian Anatomist",
    "Lattice-Blade Mantis",
    "Gutsplitter Gang",
    "Barren Glory",
    "Ian the Reckless",
    "Magmatic Sprinter",
    "Shakedown Heavy",
    "Fetid Gargantua",
    "Narcolepsy",
    "Gilt-Leaf Archdruid",
    "Assembled Alphas",
    "Fevered Visions",
    "Vilespawn Spider",
    "Cosmic Horror",
    "Necromancer's Covenant",
    "Jolrael, Empress of Beasts",
    "Combustion Man",
    "Enchanter's Bane",
    "Emberwilde Djinn"
  ]

  function programs(definition: any) {
    return [...(definition.activatedAbilities ?? []), ...(definition.triggeredAbilities ?? [])]
      .flatMap((ability: any) => ability.instructions ?? [])
      .filter((instruction: any) => instruction.type === 'effectProgram')
      .map((instruction: any) => instruction.program)
  }

  describe('C2 authored definitions', () => {
    for (const name of C2_NAMES) {
      it(`${name}: every effect program passes the program schema`, () => {
        const definition = authoredByName(name)
        const found = programs(definition)
        expect(found.length).toBeGreaterThan(0)
        for (const program of found) expect(validateProgram(program)).toBeNull()
      })
    }
  })
})

describe("c20a-authored-enchantments", () => {
  // C20A: authored enchantments (face form, AS3): Auras with conditional or flat statics, triggers and activated abilities.
  let cards: Map<string, any>
  const NAMES = ['Steal Artifact', 'Reverence', 'Armistice', 'Aether Flash', 'Fecundity', 'Extra Arms', 'Disappear',
    'Death Pits of Rath', 'Powerstone Minefield', 'Prismatic Omen', 'Phyrexian Boon', "Serra's Boon", 'Clutch of Undeath',
    'Gift of Fangs', "Tahngarth's Rage", 'Nyx Infusion', 'Sea Legs', "Mishra's Domination", 'Sun Clasp', 'Dizzying Gaze', 'Mighty Emergence',
    'Soul Snare', 'Repercussion', "Ajani's Anguish", 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Sol Ring',
    'Zombie Cutthroat', 'Vampire Nighthawk', 'Hopeful Eidolon', 'Craw Wurm', 'Brazen Buccaneers']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const stats = (game: any, id: string) => {
    const view = game.view(game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id))
    return [view.power, view.toughness]
  }
  const keywords = (game: any, id: string) => game.view(game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)).keywords
  const aura = (game: any, seatId: number, name: string, host: string) => {
    const card = game.put(seatId, name, `aura-${host}`)
    card.attachedToCardId = host
    return card
  }
  const activate = (game: any, id: string, targetCardId?: string, targetSeatId?: number, seatId = 1) =>
    activateLandAbility(game.seats, game.state, seatId, id, 0, targetCardId, undefined, targetSeatId) as any
  const drain = (game: any, answer = 'yes') => {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) game.answer(choice.chooserSeatId, { value: answer })
      else game.resolve()
    }
  }

  describe('C20A casting', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Reverence', { white: 2, colorless: 2 }], ['Armistice', { white: 1, colorless: 2 }],
        ['Aether Flash', { red: 2, colorless: 2 }], ['Fecundity', { green: 1, colorless: 2 }], ['Death Pits of Rath', { black: 2, colorless: 3 }],
        ['Powerstone Minefield', { red: 1, white: 1, colorless: 2 }], ['Prismatic Omen', { green: 1, colorless: 1 }], ['Mighty Emergence', { green: 1, colorless: 2 }],
        ['Soul Snare', { white: 1 }], ['Repercussion', { red: 2, colorless: 1 }]] as const) {
        const game = table()
        const result = game.cast(1, name, 'card')
        expect(result?.ok, `${name}: ${result?.error}`).toBe(true)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('C20A Steal Artifact', () => {
    it('gives you control of the enchanted artifact, and enchants only an artifact', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Steal Artifact', 'steal-bad', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast(1, 'Steal Artifact', 'steal', { targetCardId: 'ring' }).ok).toBe(true)
      game.resolve()
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('ring')
      expect(game.ids(game.seats[1].battlefieldCards)).not.toContain('ring')
    })
  })

  describe('C20A Reverence', () => {
    const combat = (name: string) => {
      const game = table()
      game.put(1, name, 'enchantment')
      game.put(1, 'Grizzly Bears', 'bears-1')
      game.put(1, 'Hill Giant', 'giant-1')
      game.put(2, 'Grizzly Bears', 'bears-2')
      game.put(2, 'Hill Giant', 'giant-2')
      game.put(2, 'Serra Angel', 'angel-2')
      game.put(1, 'Serra Angel', 'angel-1')
      return game
    }
    const attack = (game: any, attackerSeat: number, id: string, defender: number) => {
      for (const seat of game.seats) for (const card of seat.battlefieldCards) card.rotation = 0
      game.state.step = 'declareAttackers'
      game.state.activeSeatId = attackerSeat
      game.state.prioritySeatId = attackerSeat
      game.state.passedPrioritySeatIds = []
      game.state.attackers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const result = declareAttacker(game.seats, game.state, attackerSeat, id, defender) as any
      return result.ok
    }

    it("Reverence: creatures with power 2 or less can't attack you; bigger ones and other players are unaffected", () => {
      const game = combat('Reverence')
      expect(attack(game, 2, 'bears-2', 1)).toBe(false)
      expect(attack(game, 2, 'giant-2', 1)).toBe(true)
      // It protects only its controller: seat 1's own small creature attacks seat 2.
      expect(attack(game, 1, 'bears-1', 2)).toBe(true)
    })

  })

  describe('C20A Armistice', () => {
    it('draws you a card and gives the target opponent 3 life for {3}{W}{W}', () => {
      const game = table()
      game.put(1, 'Armistice', 'armistice')
      const hand = game.seats[0].handCards.length
      expect(activate(game, 'armistice', undefined, 2).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.seats[1].lifeTotal).toBe(23)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('needs {3}{W}{W} and an opponent as the target', () => {
      const game = table()
      game.put(1, 'Armistice', 'armistice')
      expect(activate(game, 'armistice', undefined, 1).ok).toBe(false)
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(activate(game, 'armistice', undefined, 2).ok).toBe(false)
    })
  })

  describe('C20A Aether Flash and Powerstone Minefield', () => {
    it('Aether Flash deals 2 damage to each creature that enters', () => {
      const game = table()
      game.put(1, 'Aether Flash', 'flash')
      game.put(2, 'Hill Giant', 'giant')
      game.trigger([{ type: 'permanent-entered', cardId: 'giant', seatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(2)
      // A land entering does nothing.
      game.put(2, 'Island', 'island')
      game.trigger([{ type: 'permanent-entered', cardId: 'island', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })

    it('Powerstone Minefield deals 2 damage to each creature that attacks or blocks', () => {
      const game = table()
      game.put(1, 'Powerstone Minefield', 'mines')
      game.put(1, 'Hill Giant', 'attacker')
      game.put(2, 'Hill Giant', 'blocker')
      game.trigger([{ type: 'creature-attacks', cardId: 'attacker', seatId: 1, defenderSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(1, 'attacker').damageMarked).toBe(2)
      expect(game.onBattlefield(2, 'blocker').damageMarked ?? 0).toBe(0)
      game.trigger([{ type: 'creature-blocks', cardId: 'blocker', seatId: 2, combatCreatureCardIds: ['attacker', 'blocker'] }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(2, 'blocker').damageMarked).toBe(2)
    })
  })

  describe('C20A Fecundity', () => {
    it("lets the dying creature's controller draw, and only if they choose to", () => {
      const game = table()
      game.put(1, 'Fecundity', 'fecundity')
      game.trigger([{ type: 'creature-died', cardId: 'theirs', seatId: 2, ownerSeatId: 2, destination: 'graveyard' }])
      expect(game.state.stack).toHaveLength(1)
      drain(game, 'yes')
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.seats[0].handCards).toHaveLength(0)
      game.trigger([{ type: 'creature-died', cardId: 'mine', seatId: 1, ownerSeatId: 1, destination: 'graveyard' }])
      drain(game, 'no')
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[1].handCards).toHaveLength(1)
    })
  })

  describe('C20A Extra Arms', () => {
    it('deals 2 damage to a chosen target when the enchanted creature attacks, not when another does', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'other')
      game.put(2, 'Hill Giant', 'victim')
      aura(game, 1, 'Extra Arms', 'bears')
      game.trigger([{ type: 'creature-attacks', cardId: 'other', seatId: 1, defenderSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'creature-attacks', cardId: 'bears', seatId: 1, defenderSeatId: 2 }])
      const choice = game.state.pendingKeywordChoice
      if (choice) game.answer(choice.chooserSeatId, { value: 'victim' })
      drain(game)
      expect(game.onBattlefield(2, 'victim').damageMarked).toBe(2)
    })
  })

  describe('C20A Disappear and Sun Clasp', () => {
    it('Disappear returns the enchanted creature and itself to their owners hands for {U}', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Disappear', 'bears')
      expect(activate(game, 'aura-bears').ok).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[1].handCards)).toEqual(['bears'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['aura-bears'])
      expect(game.seats[0].battlefieldCards).toHaveLength(0)
    })
    it('Disappear needs {U}', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Disappear', 'bears')
      game.seats[0].manaCounters.blue = 0
      expect(activate(game, 'aura-bears').ok).toBe(false)
    })
    it('Sun Clasp gives +1/+3 and returns the enchanted creature for {W}, leaving the Aura to fall off', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Sun Clasp', 'bears')
      expect(stats(game, 'bears')).toEqual([3, 5])
      expect(activate(game, 'aura-bears').ok).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
      expect(game.seats[0].manaCounters.white).toBe(8)
    })
  })

  describe('C20A Death Pits of Rath and Repercussion', () => {
    const damage = (game: any, creatureId: string, controllerSeatId: number, amount: number) =>
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'src', targetCardId: creatureId, targetIsCreature: true,
        targetControllerSeatId: controllerSeatId, amount, seatId: controllerSeatId === 1 ? 2 : 1 }])
    it("Death Pits destroys any creature that's dealt damage, yours or an opponent's", () => {
      const game = table()
      game.put(1, 'Death Pits of Rath', 'pits')
      game.put(1, 'Hill Giant', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      damage(game, 'mine', 1, 1)
      drain(game)
      expect(game.onBattlefield(1, 'mine')).toBeUndefined()
      damage(game, 'theirs', 2, 1)
      drain(game)
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
      expect(game.onBattlefield(1, 'pits')).toBeDefined()
    })
    it("Repercussion deals the damage dealt to a creature to that creature's controller", () => {
      const game = table()
      game.put(1, 'Repercussion', 'rep')
      game.put(1, 'Hill Giant', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      damage(game, 'theirs', 2, 3)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
      damage(game, 'mine', 1, 2)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(18)
    })
  })

  describe('C20A Prismatic Omen', () => {
    it('makes lands you control every basic land type, and not an opponent\'s', () => {
      const game = table()
      game.put(1, 'Prismatic Omen', 'omen')
      game.put(1, 'Island', 'mine')
      game.put(2, 'Island', 'theirs')
      const mine = game.view(game.onBattlefield(1, 'mine'))
      for (const type of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']) expect(mine.typeLine).toContain(type)
      expect(game.view(game.onBattlefield(2, 'theirs')).typeLine).not.toContain('Forest')
    })
  })

  describe('C20A conditional Auras', () => {
    const on = (aura_: string, creature: string, base: number[], expected: number[]) => {
      const game = table()
      game.put(1, creature, 'host')
      expect(stats(game, 'host')).toEqual(base)
      aura(game, 1, aura_, 'host')
      expect(stats(game, 'host')).toEqual(expected)
    }
    it('Phyrexian Boon: +2/+1 on a black creature, otherwise -1/-2', () => {
      on('Phyrexian Boon', 'Vampire Nighthawk', [2, 3], [4, 4])
      on('Phyrexian Boon', 'Hill Giant', [3, 3], [2, 1])
    })
    it("Serra's Boon: +1/+2 on a white creature, otherwise -2/-1", () => {
      on("Serra's Boon", 'Serra Angel', [4, 4], [5, 6])
      on("Serra's Boon", 'Hill Giant', [3, 3], [1, 2])
    })
    it('Clutch of Undeath: +3/+3 on a Zombie, otherwise -3/-3', () => {
      on('Clutch of Undeath', 'Zombie Cutthroat', [3, 4], [6, 7])
      on('Clutch of Undeath', 'Craw Wurm', [6, 4], [3, 1])
    })
    it('Gift of Fangs: +2/+2 on a Vampire, otherwise -2/-2', () => {
      on('Gift of Fangs', 'Vampire Nighthawk', [2, 3], [4, 5])
      on('Gift of Fangs', 'Hill Giant', [3, 3], [1, 1])
    })
    it('Nyx Infusion: +2/+2 on an enchantment creature, otherwise -2/-2', () => {
      on('Nyx Infusion', 'Hopeful Eidolon', [1, 1], [3, 3])
      on('Nyx Infusion', 'Hill Giant', [3, 3], [1, 1])
    })
    it('Sea Legs: +0/+2 on a Pirate, otherwise -2/-0', () => {
      on('Sea Legs', 'Brazen Buccaneers', [2, 2], [2, 4])
      on('Sea Legs', 'Hill Giant', [3, 3], [1, 3])
    })
    it("Tahngarth's Rage: +3/+0 while attacking, otherwise -2/-1", () => {
      const game = table()
      game.put(1, 'Hill Giant', 'host')
      aura(game, 1, "Tahngarth's Rage", 'host')
      expect(stats(game, 'host')).toEqual([1, 2])
      game.state.step = 'declareAttackers'
      game.state.attackers = [{ cardId: 'host', defenderSeatId: 2 }]
      expect(stats(game, 'host')).toEqual([6, 3])
    })
    it("Mishra's Domination: +2/+2 while you control the creature, otherwise it can't block", () => {
      const own = table()
      own.put(1, 'Hill Giant', 'host')
      aura(own, 1, "Mishra's Domination", 'host')
      expect(stats(own, 'host')).toEqual([5, 5])
      expect(keywords(own, 'host')).not.toContain("Can't block")
      const other = table()
      other.put(2, 'Hill Giant', 'host')
      aura(other, 1, "Mishra's Domination", 'host')
      expect(stats(other, 'host')).toEqual([3, 3])
      expect(keywords(other, 'host')).toContain("Can't block")
    })
  })

  describe('C20A Dizzying Gaze, Mighty Emergence, Soul Snare', () => {
    it('Dizzying Gaze: the enchanted creature deals 1 damage to a target creature with flying for {R}', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Dizzying Gaze', 'giant')
      expect(activate(game, 'aura-giant', 'bears').ok).toBe(false)
      expect(activate(game, 'aura-giant', 'angel').ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'angel').damageMarked).toBe(1)
    })
    it('Mighty Emergence: you may put two +1/+1 counters on your entering creature with power 5 or greater', () => {
      const game = table()
      game.put(1, 'Mighty Emergence', 'emergence')
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Craw Wurm', 'theirs')
      game.trigger([{ type: 'permanent-entered', cardId: 'giant', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'permanent-entered', cardId: 'wurm', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      drain(game, 'yes')
      expect(stats(game, 'wurm')).toEqual([8, 6])
    })
    it("Soul Snare: sacrifices itself to exile a creature that's attacking you, and only one that is", () => {
      const game = table()
      game.put(1, 'Soul Snare', 'snare')
      game.put(2, 'Grizzly Bears', 'attacker')
      game.put(2, 'Hill Giant', 'idle')
      game.state.step = 'declareAttackers'
      game.state.activeSeatId = 2
      game.state.attackers = [{ cardId: 'attacker', defenderSeatId: 1 }]
      expect(activate(game, 'snare', 'idle').ok).toBe(false)
      expect(activate(game, 'snare', 'attacker').ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'snare')).toBeUndefined()
      expect(game.onBattlefield(2, 'attacker')).toBeUndefined()
      expect(game.ids(game.seats[1].exileCards)).toEqual(['attacker'])
    })
  })

  describe("C20A Ajani's Anguish", () => {
    it('deals X damage to any target when it enters and gives your creatures trample', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast(1, "Ajani's Anguish", 'anguish', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      if (choice) game.answer(choice.chooserSeatId, { value: 'giant' })
      drain(game)
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(2)
      expect(keywords(game, 'bears')).toContain('Trample')
    })
  })
})

describe("c20b-authored-enchantments", () => {
  // C20B: authored enchantments (face form, AS3): Auras that grant triggers or abilities, upkeep and state triggers, an any-player activation.
  let cards: Map<string, any>
  const NAMES = ['Phantom Wings', 'Ghostly Wings', 'Sixth Sense', 'Sunbond', 'Light of Promise', 'Dust Corona', "Nylea's Presence",
    'Way of the Thief', 'Opal Avenger', 'Hidden Predators', 'Hobble', 'Mind Unbound', 'Instill Furor', "Endbringer's Revel",
    'Morgul-Knife Wound', 'Brink of Madness', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Craw Wurm', 'Vampire Nighthawk', 'Island',
    'Forest', 'Swamp', 'Plains', 'Mountain', 'Tropical Island', 'Sol Ring']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const aura = (game: any, seatId: number, name: string, host: string) => {
    const card = game.put(seatId, name, `aura-${host}`)
    card.attachedToCardId = host
    return card
  }
  const activate = (game: any, id: string, targetCardId?: string, seatId = 1, discardCardId?: string) =>
    activateLandAbility(game.seats, game.state, seatId, id, 0, targetCardId, undefined, undefined, discardCardId) as any
  const drain = (game: any, answer = 'yes') => {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) game.answer(choice.chooserSeatId, { value: answer })
      else game.resolve()
    }
  }
  const upkeep = (game: any, cardId: string, seatId = 1) => game.trigger([{ type: 'upkeep-begins', cardId, seatId }])
  // The engine adds the state-check event itself whenever events are queued.
  const stateCheck = (game: any) => game.trigger([])

  describe('C20B casting', () => {
    it('casts the permanents for their mana cost', () => {
      for (const [name, cost] of [['Opal Avenger', { white: 1, colorless: 2 }], ['Hidden Predators', { green: 1 }], ['Mind Unbound', { blue: 2, colorless: 4 }],
        ["Endbringer's Revel", { black: 1, colorless: 2 }], ['Brink of Madness', { black: 2, colorless: 2 }]] as const) {
        const game = table()
        const result = game.cast(1, name, 'card')
        expect(result?.ok, `${name}: ${result?.error}`).toBe(true)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('C20B flying Auras', () => {
    it('Phantom Wings gives flying and is sacrificed to return the enchanted creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Phantom Wings', 'bears')
      expect(game.view(find(game, 'bears')).keywords).toContain('Flying')
      expect(activate(game, 'aura-bears').ok).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('aura-bears')
    })
    it('Ghostly Wings gives +1/+1 and flying, and discarding a card returns the enchanted creature (a card is required)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Ghostly Wings', 'bears')
      expect(stats(game, 'bears')).toEqual([3, 3])
      expect(game.view(find(game, 'bears')).keywords).toContain('Flying')
      expect(activate(game, 'aura-bears').ok).toBe(false)
      game.put(1, 'Island', 'spare', 'handCards')
      const result = game.activate('aura-bears', { costPayments: [{ cardIds: ['spare'] }] })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('spare')
      expect(game.ids(game.seats[0].handCards)).toContain('bears')
    })
  })

  describe('C20B Auras that grant a trigger', () => {
    const combatDamage = (game: any, id: string) => game.trigger([{ type: 'damage-dealt', sourceCardId: id, targetSeatId: 2, amount: 2, combatDamage: true, seatId: 1 }])
    it('Sixth Sense: the enchanted creature draws its controller a card on combat damage to a player, if they choose', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'other')
      aura(game, 1, 'Sixth Sense', 'bears')
      combatDamage(game, 'other')
      expect(game.state.stack).toHaveLength(0)
      combatDamage(game, 'bears')
      drain(game, 'no')
      expect(game.seats[0].handCards).toHaveLength(0)
      combatDamage(game, 'bears')
      drain(game, 'yes')
      expect(game.seats[0].handCards).toHaveLength(1)
    })
    for (const name of ['Sunbond', 'Light of Promise']) {
      it(`${name}: the enchanted creature gets that many +1/+1 counters when its controller gains life`, () => {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(2, 'Hill Giant', 'giant')
        aura(game, 1, name, 'bears')
        game.trigger([{ type: 'life-changed', seatId: 1, delta: 3 }])
        drain(game)
        expect(stats(game, 'bears')).toEqual([5, 5])
        // An opponent's life gain, and a life loss, add nothing.
        game.trigger([{ type: 'life-changed', seatId: 2, delta: 4 }])
        game.trigger([{ type: 'life-changed', seatId: 1, delta: -2 }])
        drain(game)
        expect(stats(game, 'bears')).toEqual([5, 5])
      })
    }
    it('Instill Furor: the enchanted creature is sacrificed at its controller\'s end step unless it attacked', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Instill Furor', 'bears')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(game)
      expect(find(game, 'bears')).toBeUndefined()
      const attacked = table()
      attacked.put(1, 'Grizzly Bears', 'bears')
      attacked.state.attackedCardIdsThisTurn = ['bears']
      aura(attacked, 1, 'Instill Furor', 'bears')
      attacked.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(attacked)
      expect(find(attacked, 'bears')).toBeDefined()
    })
    it("Morgul-Knife Wound: -3/-0, and at upkeep its controller pays 2 life or the creature is exiled", () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      aura(game, 1, 'Morgul-Knife Wound', 'giant')
      expect(stats(game, 'giant')).toEqual([0, 3])
      upkeep(game, 'aura-giant')
      drain(game, 'yes')
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(find(game, 'giant')).toBeDefined()
      upkeep(game, 'aura-giant')
      drain(game, 'no')
      expect(find(game, 'giant')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toEqual(['giant'])
      expect(game.seats[0].lifeTotal).toBe(18)
    })
    it('Morgul-Knife Wound exiles the creature when its controller has less than 2 life', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      aura(game, 1, 'Morgul-Knife Wound', 'giant')
      game.seats[0].lifeTotal = 1
      upkeep(game, 'aura-giant')
      drain(game, 'yes')
      expect(find(game, 'giant')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(1)
    })
  })

  describe('C20B static Auras', () => {
    it("Dust Corona: +2/+0 and can't be blocked by creatures with flying", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Dust Corona', 'bears')
      expect(stats(game, 'bears')).toEqual([4, 2])
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'giant')
      game.state.step = 'declareBlockers'
      game.state.activeSeatId = 1
      game.state.attackers = [{ cardId: 'bears', defenderSeatId: 2 }]
      game.state.blockers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareBlocker(game.seats, game.state, 2, 'angel', 'bears') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'giant', 'bears') as any).ok).toBe(true)
    })
    it("Nylea's Presence: draws a card as it enters and the enchanted land is every basic land type", () => {
      const game = table()
      game.put(2, 'Island', 'island')
      const hand = game.seats[0].handCards.length
      expect(game.cast(1, "Nylea's Presence", 'presence', { targetCardId: 'island' }).ok).toBe(true)
      game.resolve()
      drain(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      for (const type of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']) expect(game.view(find(game, 'island')).typeLine).toContain(type)
    })
    it("Way of the Thief: +2/+2, and can't be blocked only while you control a Gate", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Way of the Thief', 'bears')
      expect(stats(game, 'bears')).toEqual([4, 4])
      expect(game.view(find(game, 'bears')).keywords).not.toContain("Can't be blocked")
      const gate = game.put(1, 'Island', 'gate')
      gate.type_line = 'Land — Gate'
      expect(game.view(find(game, 'bears')).keywords).toContain("Can't be blocked")
      const theirs = table()
      theirs.put(1, 'Grizzly Bears', 'bears')
      aura(theirs, 1, 'Way of the Thief', 'bears')
      theirs.put(2, 'Island', 'gate').type_line = 'Land — Gate'
      expect(theirs.view(find(theirs, 'bears')).keywords).not.toContain("Can't be blocked")
    })
    it("Hobble: draws a card as it enters; the creature can't attack, and can't block if it's black", () => {
      const game = table()
      game.put(2, 'Vampire Nighthawk', 'bat')
      game.put(2, 'Hill Giant', 'giant')
      const hand = game.seats[0].handCards.length
      expect(game.cast(1, 'Hobble', 'hobble', { targetCardId: 'giant' }).ok).toBe(true)
      game.resolve()
      drain(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      game.state.step = 'declareAttackers'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      game.state.passedPrioritySeatIds = []
      game.state.attackers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 2, 'giant', 1) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 2, 'bat', 1) as any).ok).toBe(true)
      aura(game, 1, 'Hobble', 'bat')
      expect(game.view(find(game, 'bat')).keywords).toContain("Can't block")
      expect(game.view(find(game, 'giant')).keywords).not.toContain("Can't block")
    })
  })

  describe('C20B upkeep and state triggers', () => {
    it('Mind Unbound: a lore counter each upkeep, then a card for each lore counter', () => {
      const game = table()
      game.put(1, 'Mind Unbound', 'mind')
      upkeep(game, 'mind')
      drain(game)
      expect(game.seats[0].handCards).toHaveLength(1)
      upkeep(game, 'mind')
      drain(game)
      expect(game.seats[0].handCards).toHaveLength(3)
      expect(game.onBattlefield(1, 'mind').loreCounters).toBe(2)
    })
    it('Brink of Madness: with no cards in hand at your upkeep it is sacrificed and the target opponent discards their hand', () => {
      const game = table()
      game.put(1, 'Brink of Madness', 'brink')
      game.put(2, 'Island', 'h1', 'handCards')
      game.put(2, 'Island', 'h2', 'handCards')
      game.put(1, 'Island', 'mine', 'handCards')
      upkeep(game, 'brink')
      expect(game.state.stack).toHaveLength(0)
      game.seats[0].handCards = []
      upkeep(game, 'brink')
      const choice = game.state.pendingKeywordChoice
      if (choice) game.answer(choice.chooserSeatId, { value: String(2) })
      drain(game)
      expect(game.onBattlefield(1, 'brink')).toBeUndefined()
      expect(game.seats[1].handCards).toHaveLength(0)
      expect(game.seats[1].graveyardCards.length).toBe(2)
    })
    it('Opal Avenger becomes a 3/5 Soldier creature when you have 10 or less life, and not before', () => {
      const game = table()
      game.put(1, 'Opal Avenger', 'avenger')
      game.seats[0].lifeTotal = 11
      stateCheck(game)
      expect(game.state.stack).toHaveLength(0)
      game.seats[0].lifeTotal = 10
      stateCheck(game)
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      const view = game.view(find(game, 'avenger'))
      expect([view.power, view.toughness]).toEqual([3, 5])
      expect(view.typeLine).toContain('Soldier')
      expect(view.typeLine).not.toContain('Enchantment')
      // It is no longer an enchantment, so the trigger doesn't happen again.
      stateCheck(game)
      expect(game.state.stack).toHaveLength(0)
    })
    it('Hidden Predators becomes a 4/4 Beast creature when an opponent controls a creature with power 4 or greater', () => {
      const game = table()
      game.put(1, 'Hidden Predators', 'predators')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Craw Wurm', 'mine')
      stateCheck(game)
      expect(game.state.stack).toHaveLength(0)
      game.put(2, 'Craw Wurm', 'wurm')
      stateCheck(game)
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      const view = game.view(find(game, 'predators'))
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.typeLine).toContain('Beast')
    })
  })

  describe("C20B Endbringer's Revel", () => {
    it('lets any player pay {4} at sorcery speed to return a creature card from a graveyard to its owner\'s hand', () => {
      const game = table()
      game.put(1, "Endbringer's Revel", 'revel')
      game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
      game.state.prioritySeatId = 2
      game.state.activeSeatId = 2
      const result = activateLandAbility(game.seats, game.state, 2, 'revel', 0, 'dead') as any
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].handCards)).toEqual(['dead'])
    })
    it('is refused at instant speed, for a card that is not a creature, and without {4}', () => {
      const game = table()
      game.put(1, "Endbringer's Revel", 'revel')
      game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
      game.put(1, 'Island', 'land', 'graveyardCards')
      expect(activate(game, 'revel', 'land').ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      expect(activate(game, 'revel', 'dead').ok).toBe(false)
      game.seats[0].manaCounters.colorless = 4
      game.state.step = 'declareAttackers'
      expect(activate(game, 'revel', 'dead').ok).toBe(false)
    })
  })
})
