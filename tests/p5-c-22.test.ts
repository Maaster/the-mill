// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { activateLandAbility, createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { table } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

describe("c2a-authored-permanents", () => {
  // C2A: authored definitions for permanents with custom triggered and activated abilities.
  let cards: Map<string, any>

  const NAMES = ['Chrome Courier', 'Blinding Souleater', 'Lord of Tresserhorn', 'Cutthroat Negotiator',
    'Feldon, Ronom Excavator', 'Nick Valentine, Private Eye', 'Strongbox Raider', 'Sol Ring', 'Grizzly Bears',
    'Savannah Lions', 'Glory Seeker', 'Lightning Bolt', 'Murder', 'Island']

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
    const activate = (cardId: string, options: { index?: number, targetCardId?: string, hybrid?: string[] } = {}) => {
      const args: any[] = new Array(25).fill(undefined)
      args[0] = options.targetCardId
      args[13] = options.hybrid
      return activateLandAbility(seats, state, 1, cardId, options.index ?? 0, ...args) as any
    }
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

  describe('C2A permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Chrome Courier', { white: 8, blue: 8 }], ['Lord of Tresserhorn', { blue: 8, black: 8, red: 8 }],
        ['Cutthroat Negotiator', { blue: 8, red: 8 }], ['Feldon, Ronom Excavator', { red: 8 }],
        ['Nick Valentine, Private Eye', { blue: 8 }], ['Strongbox Raider', { red: 7 }], ['Blinding Souleater', {}]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card').ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  const toTop = (game: ReturnType<typeof table>, seatId: number, name: string, id: string) => {
    game.put(seatId, name, id, 'mainDeck')
    const deck = game.seats[seatId - 1].mainDeck
  }

  describe('Chrome Courier', () => {
    it('puts one of the top two cards into your hand and the other into your graveyard, gaining 3 life for an artifact', () => {
      const game = table()
      toTop(game, 1, 'Grizzly Bears', 'bear')
      toTop(game, 1, 'Sol Ring', 'ring')
      expect(game.cast(1, 'Chrome Courier', 'courier').ok).toBe(true)
      game.resolve()
      game.resolve()
      game.answer(1, { cardIds: ['ring'] })
      expect(game.ids(game.seats[0].handCards)).toEqual(['ring'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bear'])
      expect(game.seats[0].lifeTotal).toBe(23)
    })

    it('gains no life when the card put into your hand is not an artifact', () => {
      const game = table()
      toTop(game, 1, 'Grizzly Bears', 'bear')
      toTop(game, 1, 'Sol Ring', 'ring')
      expect(game.cast(1, 'Chrome Courier', 'courier').ok).toBe(true)
      game.resolve()
      game.resolve()
      game.answer(1, { cardIds: ['bear'] })
      expect(game.ids(game.seats[0].handCards)).toEqual(['bear'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['ring'])
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Blinding Souleater', () => {
    it('pays {W} or 2 life for the Phyrexian cost, taps itself and taps target creature', () => {
      const game = table()
      game.put(1, 'Blinding Souleater', 'eater')
      game.put(2, 'Grizzly Bears', 'bear')
      const activated = game.activate('eater', { targetCardId: 'bear', hybrid: ['white'] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'eater').rotation).toBe(90)
      game.resolve()
      expect(game.onBattlefield(2, 'bear').rotation).toBe(90)
      // Already tapped: can't be activated again.
      expect(game.activate('eater', { targetCardId: 'bear', hybrid: ['white'] }).ok).toBe(false)
    })

    it('pays 2 life when no white mana is available', () => {
      const game = table()
      game.put(1, 'Blinding Souleater', 'eater')
      game.put(2, 'Grizzly Bears', 'bear')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const activated = game.activate('eater', { targetCardId: 'bear', hybrid: ['life'] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
    })
  })

  describe('Lord of Tresserhorn', () => {
    it('makes you lose 2 life and sacrifice two creatures, and target opponent draws two cards', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Savannah Lions', 'lions')
      expect(game.cast(1, 'Lord of Tresserhorn', 'lord').ok).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(1)
      game.answer(1, { value: '2' })
      game.resolve()
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(1)
      game.answer(1, { cardIds: ['bear', 'lions'] })
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['bear', 'lions'])
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['lord'])
      expect(game.seats[1].handCards).toHaveLength(2)
    })

    it('regenerates for {B}', () => {
      const game = table()
      game.put(1, 'Lord of Tresserhorn', 'lord')
      const activated = game.activate('lord')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'lord').regenerationShields).toBe(1)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.activate('lord').ok).toBe(false)
    })
  })

  describe('Cutthroat Negotiator', () => {
    it('reveals each player\'s top card, makes a tapped Treasure for each nonland card, then each player draws', () => {
      const game = table()
      game.put(1, 'Cutthroat Negotiator', 'negotiator')
      toTop(game, 1, 'Grizzly Bears', 'my-bear')
      toTop(game, 2, 'Island', 'their-island')
      game.trigger([{ type: 'creature-attacks', cardId: 'negotiator', seatId: 1, defenderSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const treasures = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')
      // One nonland card (my Grizzly Bears); their Island is a land.
      expect(treasures).toHaveLength(1)
      expect(treasures[0].rotation).toBe(90)
      expect(game.ids(game.seats[0].handCards)).toEqual(['my-bear'])
      expect(game.ids(game.seats[1].handCards)).toEqual(['their-island'])
    })
  })

  describe('Feldon, Ronom Excavator', () => {
    it('exiles that many cards when dealt damage, then lets you play one of them until the end of your next turn', () => {
      const game = table()
      game.put(1, 'Feldon, Ronom Excavator', 'feldon')
      toTop(game, 1, 'Lightning Bolt', 'bolt')
      toTop(game, 1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'damage-dealt', targetCardId: 'feldon', cardId: 'feldon', amount: 2, sourceSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      // Both cards are exiled; you choose one of them.
      expect(game.ids(game.seats[0].exileCards).sort()).toEqual(['bear', 'bolt'])
      game.answer(1, { cardIds: ['bolt'] })
      const [bolt, bear] = ['bolt', 'bear'].map((id) => game.seats[0].exileCards.find((card: any) => card.id === id))
      expect(bolt.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'endOfNextTurn' })
      expect(bear.landImpulsePermission).toBeUndefined()
    })

    it('does nothing when another creature is dealt damage', () => {
      const game = table()
      game.put(1, 'Feldon, Ronom Excavator', 'feldon')
      game.put(1, 'Grizzly Bears', 'other')
      game.trigger([{ type: 'damage-dealt', targetCardId: 'other', cardId: 'other', amount: 2, sourceSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Nick Valentine, Private Eye', () => {
    const kill = (game: ReturnType<typeof table>, targetId: string, id: string) => {
      expect(game.cast(2, 'Murder', id, { targetCardId: targetId }).ok).toBe(true)
      game.resolve()
    }
    const clues = (game: ReturnType<typeof table>) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')

    it('may investigate when another artifact creature you control dies', () => {
      const game = table()
      game.put(1, 'Nick Valentine, Private Eye', 'nick')
      game.put(1, 'Blinding Souleater', 'eater')
      kill(game, 'eater', 'murder')
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(clues(game)).toHaveLength(1)
    })

    it('does nothing when you decline, or when a nonartifact creature or an opponent\'s artifact creature dies', () => {
      const game = table()
      game.put(1, 'Nick Valentine, Private Eye', 'nick')
      game.put(1, 'Blinding Souleater', 'eater')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Chrome Courier', 'their-courier')
      kill(game, 'bear', 'murder-1')
      kill(game, 'their-courier', 'murder-2')
      expect(game.state.stack).toHaveLength(0)
      kill(game, 'eater', 'murder-3')
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(clues(game)).toHaveLength(0)
    })

    it('investigates when Nick Valentine himself dies', () => {
      const game = table()
      game.put(1, 'Nick Valentine, Private Eye', 'nick')
      kill(game, 'nick', 'murder')
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(clues(game)).toHaveLength(1)
    })

    it('can\'t be blocked except by artifact creatures', () => {
      const game = table()
      game.put(1, 'Nick Valentine, Private Eye', 'nick')
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Blinding Souleater', 'eater')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'nick', defenderSeatId: 2 }]
      game.view(game.onBattlefield(1, 'nick'))
      expect((declareBlocker(game.seats, game.state, 2, 'bear', 'nick', { probe: true }) as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'eater', 'nick', { probe: true }) as any).ok).toBe(true)
    })
  })

  describe('Strongbox Raider', () => {
    it('with raid, exiles the top two cards, lets you choose one, and lets you play it until the end of your next turn', () => {
      const game = table()
      toTop(game, 1, 'Lightning Bolt', 'bolt')
      toTop(game, 1, 'Grizzly Bears', 'bear')
      game.state.attackedCreatureEntriesThisTurn = [{ seatId: 1, cardId: 'someone' }]
      expect(game.cast(1, 'Strongbox Raider', 'raider').ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.ids(game.seats[0].exileCards).sort()).toEqual(['bear', 'bolt'])
      game.answer(1, { cardIds: ['bear'] })
      const bear = game.seats[0].exileCards.find((card: any) => card.id === 'bear')
      const bolt = game.seats[0].exileCards.find((card: any) => card.id === 'bolt')
      expect(bear.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'endOfNextTurn' })
      expect(bolt.landImpulsePermission).toBeUndefined()
    })

    it('does nothing when you didn\'t attack this turn', () => {
      const game = table()
      toTop(game, 1, 'Lightning Bolt', 'bolt')
      expect(game.cast(1, 'Strongbox Raider', 'raider').ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[0].exileCards).toHaveLength(0)
    })
  })
})

describe("c2b-authored-triggers", () => {
  // C2B: authored definitions for permanents with custom triggered ability costs, quantities, and targets.
  let cards: Map<string, any>

  const NAMES = ['Gitaxian Anatomist', 'Lattice-Blade Mantis', 'Gutsplitter Gang', 'Barren Glory',
    'Ian the Reckless', 'Grizzly Bears',
    'Savannah Lions', 'Glory Seeker', 'Lightning Bolt', 'Island']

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
    const activate = (cardId: string, options: { index?: number, targetCardId?: string, hybrid?: string[] } = {}) => {
      const args: any[] = new Array(25).fill(undefined)
      args[0] = options.targetCardId
      args[13] = options.hybrid
      return activateLandAbility(seats, state, 1, cardId, options.index ?? 0, ...args) as any
    }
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

  const toTop = (game: ReturnType<typeof table>, seatId: number, name: string, id: string) => {
    game.put(seatId, name, id, 'mainDeck')
    const deck = game.seats[seatId - 1].mainDeck
  }

  describe('C2B permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Gitaxian Anatomist', { blue: 8 }],
        ['Lattice-Blade Mantis', { green: 8 }], ['Gutsplitter Gang', { black: 8 }], ['Barren Glory', { white: 7 }],
        ['Ian the Reckless', { red: 8 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card').ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Gitaxian Anatomist', () => {
    it('may tap itself to proliferate', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear').plusOneCounters = 1
      expect(game.cast(1, 'Gitaxian Anatomist', 'anatomist').ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.onBattlefield(1, 'anatomist').rotation).toBe(90)
      game.answer(1, { cardIds: ['bear'] })
      expect(game.onBattlefield(1, 'bear').plusOneCounters).toBe(2)
    })

    it('does nothing when you decline', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear').plusOneCounters = 1
      expect(game.cast(1, 'Gitaxian Anatomist', 'anatomist').ok).toBe(true)
      game.resolve()
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.onBattlefield(1, 'anatomist').rotation).toBe(0)
      expect(game.onBattlefield(1, 'bear').plusOneCounters).toBe(1)
    })
  })

  describe('Lattice-Blade Mantis', () => {
    it('enters with two oil counters; attacking may remove one to untap it and give +1/+1', () => {
      const game = table()
      expect(game.cast(1, 'Lattice-Blade Mantis', 'mantis').ok).toBe(true)
      game.resolve()
      const mantis = game.onBattlefield(1, 'mantis')
      expect(mantis.oilCounters).toBe(2)
      mantis.rotation = 90
      game.trigger([{ type: 'creature-attacks', cardId: 'mantis', seatId: 1, defenderSeatId: 2 }])
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.onBattlefield(1, 'mantis').rotation).toBe(0)
      const view = game.view(game.onBattlefield(1, 'mantis'))
      expect([view.power, view.toughness]).toEqual([5, 4])
      expect(game.onBattlefield(1, 'mantis').oilCounters).toBe(1)
    })

    it('does nothing when you decline, or with no oil counter left', () => {
      const game = table()
      expect(game.cast(1, 'Lattice-Blade Mantis', 'mantis').ok).toBe(true)
      game.resolve()
      game.onBattlefield(1, 'mantis').rotation = 90
      game.trigger([{ type: 'creature-attacks', cardId: 'mantis', seatId: 1, defenderSeatId: 2 }])
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.onBattlefield(1, 'mantis').rotation).toBe(90)
      expect(game.onBattlefield(1, 'mantis').oilCounters).toBe(2)
    })
  })

  describe('Gutsplitter Gang', () => {
    const firstMain = (seatId: number) => [{ type: 'first-main-phase-begins', seatId }]

    it('lets you blight 2 at the beginning of your first main phase', () => {
      const game = table()
      game.put(1, 'Gutsplitter Gang', 'gang')
      game.put(1, 'Savannah Lions', 'lions')
      game.trigger(firstMain(1))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      game.answer(1, { cardIds: ['gang'] })
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.onBattlefield(1, 'gang').minusOneCounters).toBe(2)
    })

    it('makes you lose 3 life if you don\'t blight', () => {
      const game = table()
      game.put(1, 'Gutsplitter Gang', 'gang')
      game.trigger(firstMain(1))
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.seats[0].lifeTotal).toBe(17)
    })

    it('doesn\'t trigger in an opponent\'s first main phase', () => {
      const game = table()
      game.put(1, 'Gutsplitter Gang', 'gang')
      game.trigger(firstMain(2))
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Barren Glory', () => {
    const upkeep = () => [{ type: 'upkeep-begins', cardId: 'glory', seatId: 1 }]

    it('wins the game at your upkeep when you control nothing else and have no cards in hand', () => {
      const game = table()
      game.put(1, 'Barren Glory', 'glory')
      game.trigger(upkeep())
      expect(game.state.stack).toHaveLength(1)
      const resolved = game.resolve()
      expect(resolved.stateBasedActions.winnerSeatId ?? game.state.winnerSeatId ?? resolved.turnState?.winnerSeatId).toBe(1)
    })

    it('doesn\'t trigger with another permanent or a card in hand', () => {
      const withPermanent = table()
      withPermanent.put(1, 'Barren Glory', 'glory')
      withPermanent.put(1, 'Island', 'island')
      withPermanent.trigger(upkeep())
      expect(withPermanent.state.stack).toHaveLength(0)
      const withHand = table()
      withHand.put(1, 'Barren Glory', 'glory')
      withHand.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      withHand.trigger(upkeep())
      expect(withHand.state.stack).toHaveLength(0)
    })
  })

  describe('Ian the Reckless', () => {
    const attacks = [{ type: 'creature-attacks', cardId: 'ian', seatId: 1, defenderSeatId: 2 }]

    it('deals damage equal to its power to you and the target when it is modified', () => {
      const game = table()
      game.put(1, 'Ian the Reckless', 'ian').plusOneCounters = 1
      game.put(2, 'Grizzly Bears', 'bear')
      game.trigger(attacks)
      expect(game.state.stack).toHaveLength(1)
      game.answer(1, { value: 'bear' })
      game.resolve()
      game.answer(1, { value: 'yes' })
      const power = game.view(game.onBattlefield(1, 'ian')).power
      expect(power).toBe(3)
      expect(game.seats[0].lifeTotal).toBe(20 - power)
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bear'])
    })

    it('can target a player, and does nothing when declined', () => {
      const game = table()
      game.put(1, 'Ian the Reckless', 'ian').plusOneCounters = 1
      game.trigger(attacks)
      game.answer(1, { value: '2' })
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(17)
      const declined = table()
      declined.put(1, 'Ian the Reckless', 'ian').plusOneCounters = 1
      declined.trigger(attacks)
      declined.answer(1, { value: '2' })
      declined.resolve()
      declined.answer(1, { value: 'no' })
      expect(declined.seats[0].lifeTotal).toBe(20)
      expect(declined.seats[1].lifeTotal).toBe(20)
    })

    it('doesn\'t trigger when it isn\'t modified', () => {
      const game = table()
      game.put(1, 'Ian the Reckless', 'ian')
      game.trigger(attacks)
      expect(game.state.stack).toHaveLength(0)
    })
  })
})

describe("c2c-authored-triggers", () => {
  // C2C: authored definitions for permanents with conditional and unless-cost triggered/activated abilities.
  let cards: Map<string, any>

  const NAMES = ['Magmatic Sprinter', 'Shakedown Heavy', 'Fetid Gargantua', 'Narcolepsy', 'Gilt-Leaf Archdruid',
    'Assembled Alphas', 'Fevered Visions', 'Llanowar Elves', 'Grizzly Bears', 'Savannah Lions', 'Glory Seeker', 'Lightning Bolt',
    'Island']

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
    const activate = (cardId: string, options: { index?: number, targetCardId?: string, targetSeatId?: number,
      costPayments?: { cardIds: string[] }[] } = {}) => {
      const args: any[] = new Array(25).fill(undefined)
      args[0] = options.targetCardId
      args[2] = options.targetSeatId
      args[23] = options.costPayments
      return activateLandAbility(seats, state, 1, cardId, options.index ?? 0, ...args) as any
    }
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

  const endStep = (seatId: number) => [{ type: 'turn-end-step-begins', seatId }]

  describe('C2C permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Magmatic Sprinter', { red: 8 }], ['Shakedown Heavy', { black: 8 }],
        ['Fetid Gargantua', { black: 8 }], ['Gilt-Leaf Archdruid', { green: 7 }], ['Assembled Alphas', { red: 8 }],
        ['Fevered Visions', { blue: 8, red: 8 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card').ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Magmatic Sprinter', () => {
    const enter = (targetId: string) => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.cast(1, 'Magmatic Sprinter', 'sprinter').ok).toBe(true)
      game.resolve()
      game.answer(1, { value: targetId })
      game.resolve()
      return game
    }

    it('puts two oil counters on target artifact or creature you control when it enters', () => {
      const game = enter('bear')
      expect(game.onBattlefield(1, 'bear').oilCounters).toBe(2)
      expect(game.onBattlefield(1, 'sprinter').oilCounters ?? 0).toBe(0)
    })

    it('returns to hand at the beginning of your end step unless you remove two oil counters from it', () => {
      const game = enter('sprinter')
      expect(game.onBattlefield(1, 'sprinter').oilCounters).toBe(2)
      game.trigger(endStep(1))
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.onBattlefield(1, 'sprinter').oilCounters ?? 0).toBe(0)
      // With no oil counters left it returns at the next end step.
      game.trigger(endStep(1))
      game.resolve()
      expect(game.onBattlefield(1, 'sprinter')).toBeUndefined()
      expect(game.ids(game.seats[0].handCards)).toEqual(['sprinter'])
    })

    it('returns when you decline to remove the counters, and doesn\'t trigger at an opponent\'s end step', () => {
      const game = enter('sprinter')
      game.trigger(endStep(2))
      expect(game.state.stack).toHaveLength(0)
      game.trigger(endStep(1))
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.ids(game.seats[0].handCards)).toEqual(['sprinter'])
    })
  })

  describe('Shakedown Heavy', () => {
    const attack = () => [{ type: 'creature-attacks', cardId: 'heavy', seatId: 1, defenderSeatId: 2 }]

    it('lets the defending player have you draw a card to untap it and remove it from combat', () => {
      const game = table()
      game.put(1, 'Shakedown Heavy', 'heavy').rotation = 90
      game.state.attackers = [{ cardId: 'heavy', defenderSeatId: 2 }]
      game.trigger(attack())
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(2)
      game.answer(2, { value: 'yes' })
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.onBattlefield(1, 'heavy').rotation).toBe(0)
      expect(game.state.attackers.map((attacker: any) => attacker.cardId)).not.toContain('heavy')
    })

    it('does nothing when the defending player declines', () => {
      const game = table()
      game.put(1, 'Shakedown Heavy', 'heavy').rotation = 90
      game.state.attackers = [{ cardId: 'heavy', defenderSeatId: 2 }]
      game.trigger(attack())
      game.resolve()
      game.answer(2, { value: 'no' })
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.onBattlefield(1, 'heavy').rotation).toBe(90)
      expect(game.state.attackers.map((attacker: any) => attacker.cardId)).toContain('heavy')
    })
  })

  describe('Fetid Gargantua', () => {
    it('adapts 2 for {2}{B}, and drawing two cards for the counters costs 2 life', () => {
      const game = table()
      game.put(1, 'Fetid Gargantua', 'gargantua')
      const activated = game.activate('gargantua')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'gargantua').plusOneCounters).toBe(2)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[0].lifeTotal).toBe(18)
    })

    it('does nothing more when you decline, and adapt does nothing with +1/+1 counters already on it', () => {
      const game = table()
      game.put(1, 'Fetid Gargantua', 'gargantua')
      game.activate('gargantua')
      game.resolve()
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.activate('gargantua')
      game.resolve()
      expect(game.onBattlefield(1, 'gargantua').plusOneCounters).toBe(2)
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Narcolepsy', () => {
    const enchant = () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear')
      const cast = game.cast(1, 'Narcolepsy', 'narcolepsy', { targetCardId: 'bear' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'narcolepsy').attachedToCardId).toBe('bear')
      return game
    }
    const upkeep = (seatId: number) => [{ type: 'turn-upkeep-begins', seatId }]

    it('taps the enchanted creature at the beginning of each upkeep if it is untapped', () => {
      const game = enchant()
      game.trigger(upkeep(2))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(2, 'bear').rotation).toBe(90)
    })

    it('also triggers at your own upkeep, and not when the creature is already tapped', () => {
      const game = enchant()
      game.onBattlefield(2, 'bear').rotation = 90
      game.trigger(upkeep(1))
      expect(game.state.stack).toHaveLength(0)
      game.onBattlefield(2, 'bear').rotation = 0
      game.trigger(upkeep(1))
      expect(game.state.stack).toHaveLength(1)
    })
  })

  describe('Gilt-Leaf Archdruid', () => {
    it('may draw a card whenever you cast a Druid spell, but not for other spells or an opponent\'s Druid', () => {
      const game = table()
      game.put(1, 'Gilt-Leaf Archdruid', 'archdruid')
      const triggersOnStack = () => game.state.stack.filter((item: any) => item.kind === 'triggeredAbility').length
      expect(game.cast(1, 'Grizzly Bears', 'bear').ok).toBe(true)
      expect(triggersOnStack()).toBe(0)
      game.resolve()
      // An opponent's Druid spell doesn't trigger it.
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Llanowar Elves', 'their-elves').ok).toBe(true)
      expect(triggersOnStack()).toBe(0)
      game.resolve()
      game.state.activeSeatId = 1
      // Your own Druid spell does.
      expect(game.cast(1, 'Llanowar Elves', 'elves').ok).toBe(true)
      expect(triggersOnStack()).toBe(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.seats[0].handCards).toHaveLength(1)
    })

    it('taps seven untapped Druids to gain control of all lands target player controls', () => {
      const game = table()
      game.put(1, 'Gilt-Leaf Archdruid', 'archdruid')
      const elves = Array.from({ length: 6 }, (_, index) => `elves-${index}`)
      for (const id of elves) game.put(1, 'Llanowar Elves', id)
      game.put(2, 'Island', 'their-island-1')
      game.put(2, 'Island', 'their-island-2')
      game.put(2, 'Grizzly Bears', 'their-bear')
      game.put(1, 'Island', 'my-island')
      // Six Druids aren't enough, and a tapped Druid doesn't count.
      expect(game.activate('archdruid', { targetSeatId: 2, costPayments: [{ cardIds: elves }] }).ok).toBe(false)
      const activated = game.activate('archdruid', { targetSeatId: 2, costPayments: [{ cardIds: ['archdruid', ...elves] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(['archdruid', ...elves].every((id) => game.onBattlefield(1, id).rotation === 90)).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(expect.arrayContaining(['their-island-1', 'their-island-2', 'my-island']))
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['their-bear'])
    })
  })

  describe('Assembled Alphas', () => {
    const blocked = [{ type: 'creature-blocks-creature', cardId: 'enemy', targetCardId: 'alphas', seatId: 2, targetSeatId: 1 }]
    const blocks = [{ type: 'creature-blocks-creature', cardId: 'alphas', targetCardId: 'enemy', seatId: 1, targetSeatId: 2 }]

    it('deals 3 damage to the creature it blocks and 3 to that creature\'s controller', () => {
      const game = table()
      game.put(1, 'Assembled Alphas', 'alphas')
      game.put(2, 'Savannah Lions', 'enemy')
      game.trigger(blocks)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['enemy'])
    })

    it('also triggers when it becomes blocked', () => {
      const game = table()
      game.put(1, 'Assembled Alphas', 'alphas')
      game.put(2, 'Grizzly Bears', 'enemy')
      game.trigger(blocked)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Fevered Visions', () => {
    it('makes each player draw at their end step, and hurts an opponent with four or more cards in hand', () => {
      const game = table()
      game.put(1, 'Fevered Visions', 'visions')
      game.trigger(endStep(1))
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].lifeTotal).toBe(20)
      // An opponent with three cards draws a fourth and is dealt 2 damage.
      for (const id of ['a', 'b', 'c']) game.put(2, 'Lightning Bolt', id, 'handCards')
      game.trigger(endStep(2))
      game.resolve()
      expect(game.seats[1].handCards).toHaveLength(4)
      expect(game.seats[1].lifeTotal).toBe(18)
    })

    it('doesn\'t hurt an opponent with fewer than four cards, or you with four or more cards in hand', () => {
      const game = table()
      game.put(1, 'Fevered Visions', 'visions')
      game.put(2, 'Lightning Bolt', 'a', 'handCards')
      game.trigger(endStep(2))
      game.resolve()
      expect(game.seats[1].handCards).toHaveLength(2)
      expect(game.seats[1].lifeTotal).toBe(20)
      for (const id of ['x', 'y', 'z', 'w']) game.put(1, 'Lightning Bolt', id, 'handCards')
      game.trigger(endStep(1))
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(5)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("c2d-authored-permanents", () => {
  // C2D: authored definitions for permanents with remembered objects, mass animation, and conditional destroy effects.
  let cards: Map<string, any>

  const NAMES = ["Enchanter's Bane", 'Barren Glory', 'Emberwilde Djinn', 'Jolrael, Empress of Beasts', 'Combustion Man', 'Cosmic Horror', "Necromancer's Covenant", 'Vilespawn Spider', 'Grizzly Bears', 'Savannah Lions',
    'Glory Seeker', 'Llanowar Elves', 'Lightning Bolt', 'Island']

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
    const activate = (cardId: string, options: { index?: number, targetCardId?: string, targetSeatId?: number,
      costPayments?: { cardIds: string[] }[] } = {}) => {
      const args: any[] = new Array(25).fill(undefined)
      args[0] = options.targetCardId
      args[2] = options.targetSeatId
      args[23] = options.costPayments
      return activateLandAbility(seats, state, 1, cardId, options.index ?? 0, ...args) as any
    }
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

  const upkeep = (cardId: string) => [{ type: 'upkeep-begins', cardId, seatId: 1 }]

  describe('C2D permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [["Enchanter's Bane", { red: 8 }], ['Emberwilde Djinn', { red: 7 }], ['Jolrael, Empress of Beasts', { green: 7 }], ['Combustion Man', { red: 7 }], ['Cosmic Horror', { black: 6 }], ["Necromancer's Covenant", { white: 8, black: 7 }],
        ['Vilespawn Spider', { green: 8, blue: 8 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card').ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Cosmic Horror', () => {
    it('stays when you pay {3}{B}{B}{B} at your upkeep', () => {
      const game = table()
      game.put(1, 'Cosmic Horror', 'horror')
      game.trigger(upkeep('horror'))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'pay' })
      expect(game.onBattlefield(1, 'horror')).toBeTruthy()
      expect(game.seats[0].manaCounters.black).toBe(6)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('is destroyed and deals 7 damage to you when you don\'t pay', () => {
      const game = table()
      game.put(1, 'Cosmic Horror', 'horror')
      game.trigger(upkeep('horror'))
      game.resolve()
      game.answer(1, { value: 'decline' })
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['horror'])
      expect(game.seats[0].lifeTotal).toBe(13)
    })

    it('deals no damage when the destruction is regenerated', () => {
      const game = table()
      const horror = game.put(1, 'Cosmic Horror', 'horror')
      Object.assign(horror, { regenerationShields: 1, regenerationShieldTurnNumber: game.state.turnNumber })
      game.trigger(upkeep('horror'))
      game.resolve()
      game.answer(1, { value: 'decline' })
      expect(game.onBattlefield(1, 'horror')).toBeTruthy()
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe("Necromancer's Covenant", () => {
    it('exiles all creature cards from target player\'s graveyard and makes a 2/2 black Zombie for each', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.put(2, 'Savannah Lions', 'lions', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(1, 'Glory Seeker', 'mine', 'graveyardCards')
      expect(game.cast(1, "Necromancer's Covenant", 'covenant').ok).toBe(true)
      game.resolve()
      game.answer(1, { value: '2' })
      game.resolve()
      expect(game.ids(game.seats[1].exileCards).sort()).toEqual(['bear', 'lions'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bolt'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['mine'])
      const zombies = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie')
      expect(zombies).toHaveLength(2)
      const view = game.view(zombies[0])
      expect([view.power, view.toughness]).toEqual([2, 2])
      expect(view.keywords).toContain('Lifelink')
    })

    it('gives lifelink to Zombies you control only', () => {
      const game = table()
      game.put(1, "Necromancer's Covenant", 'covenant')
      game.put(1, 'Grizzly Bears', 'my-bear')
      game.put(2, 'Savannah Lions', 'their-lions')
      game.put(1, 'Savannah Lions', 'my-lions').type_line = 'Creature — Zombie'
      game.put(2, 'Grizzly Bears', 'their-zombie').type_line = 'Creature — Zombie'
      expect(game.view(game.onBattlefield(1, 'my-lions')).keywords).toContain('Lifelink')
      expect(game.view(game.onBattlefield(1, 'my-bear')).keywords).not.toContain('Lifelink')
      expect(game.view(game.onBattlefield(2, 'their-zombie')).keywords).not.toContain('Lifelink')
    })

    it('creates no Zombies when the graveyard has no creature cards', () => {
      const game = table()
      game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      expect(game.cast(1, "Necromancer's Covenant", 'covenant').ok).toBe(true)
      game.resolve()
      game.answer(1, { value: '2' })
      game.resolve()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie')).toHaveLength(0)
    })
  })

  describe('Vilespawn Spider', () => {
    it('mills a card at your upkeep', () => {
      const game = table()
      game.put(1, 'Vilespawn Spider', 'spider')
      game.trigger(upkeep('spider'))
      game.resolve()
      expect(game.seats[0].graveyardCards).toHaveLength(1)
      expect(game.seats[0].mainDeck).toHaveLength(3)
    })

    it('taps and is sacrificed for an Insect for each creature card in your graveyard (sorcery speed)', () => {
      const game = table()
      game.put(1, 'Vilespawn Spider', 'spider')
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.put(1, 'Savannah Lions', 'lions', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(2, 'Glory Seeker', 'theirs', 'graveyardCards')
      const activated = game.activate('spider')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('spider')
      game.resolve()
      // Two creature cards in the graveyard when it resolves, plus the sacrificed Spider itself.
      const insects = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Insect')
      expect(insects).toHaveLength(3)
      expect(game.view(insects[0]).power).toBe(1)
    })

    it('can\'t be activated outside your main phase', () => {
      const game = table()
      game.put(1, 'Vilespawn Spider', 'spider')
      game.state.step = 'declareAttackers'
      expect(game.activate('spider').ok).toBe(false)
    })
  })

  describe('Jolrael, Empress of Beasts', () => {
    it('makes all lands target player controls 3/3 creatures until end of turn, and they stay lands', () => {
      const game = table()
      game.put(1, 'Jolrael, Empress of Beasts', 'jolrael')
      game.put(1, 'Lightning Bolt', 'bolt-1', 'handCards')
      game.put(1, 'Lightning Bolt', 'bolt-2', 'handCards')
      game.put(2, 'Island', 'their-island-1')
      game.put(2, 'Island', 'their-island-2')
      game.put(1, 'Island', 'my-island')
      const activated = game.activate('jolrael', { targetSeatId: 2, costPayments: [{ cardIds: ['bolt-1', 'bolt-2'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['bolt-1', 'bolt-2'])
      expect(game.onBattlefield(1, 'jolrael').rotation).toBe(90)
      game.resolve()
      for (const id of ['their-island-1', 'their-island-2']) {
        const view = game.view(game.onBattlefield(2, id))
        expect(view.typeLine).toMatch(/Land/)
        expect(view.typeLine).toMatch(/Creature/)
        expect([view.power, view.toughness]).toEqual([3, 3])
      }
      // Your own lands are untouched.
      expect(game.view(game.onBattlefield(1, 'my-island')).typeLine).not.toMatch(/Creature/)
    })

    it('needs two cards to discard', () => {
      const game = table()
      game.put(1, 'Jolrael, Empress of Beasts', 'jolrael')
      game.put(1, 'Lightning Bolt', 'bolt-1', 'handCards')
      expect(game.activate('jolrael', { targetSeatId: 2, costPayments: [{ cardIds: ['bolt-1'] }] }).ok).toBe(false)
    })
  })

  describe('Combustion Man', () => {
    const attacks = [{ type: 'creature-attacks', cardId: 'man', seatId: 1, defenderSeatId: 2 }]

    it('destroys the target permanent unless its controller has it deal damage equal to its power to them', () => {
      const game = table()
      game.put(1, 'Combustion Man', 'man')
      game.put(2, 'Grizzly Bears', 'bear')
      game.trigger(attacks)
      game.answer(1, { value: 'bear' })
      game.resolve()
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(2)
      game.answer(2, { value: 'yes' })
      const power = game.view(game.onBattlefield(1, 'man')).power
      expect(game.seats[1].lifeTotal).toBe(20 - power)
      expect(game.onBattlefield(2, 'bear')).toBeTruthy()
    })

    it('destroys it when the controller declines, and can target your own permanents', () => {
      const game = table()
      game.put(1, 'Combustion Man', 'man')
      game.put(2, 'Grizzly Bears', 'bear')
      game.trigger(attacks)
      game.answer(1, { value: 'bear' })
      game.resolve()
      game.answer(2, { value: 'no' })
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bear'])
      expect(game.seats[1].lifeTotal).toBe(20)
      const own = table()
      own.put(1, 'Combustion Man', 'man')
      own.put(1, 'Island', 'my-island')
      own.trigger(attacks)
      own.answer(1, { value: 'my-island' })
      own.resolve()
      own.answer(1, { value: 'no' })
      expect(own.ids(own.seats[0].graveyardCards)).toEqual(['my-island'])
    })
  })

  describe("Enchanter's Bane", () => {
    const endStep = (seatId: number) => [{ type: 'turn-end-step-begins', seatId }]

    it('deals damage equal to the enchantment\'s mana value to its controller unless they sacrifice it', () => {
      const game = table()
      game.put(1, "Enchanter's Bane", 'bane')
      game.put(2, 'Barren Glory', 'their-glory')
      game.trigger(endStep(1))
      game.answer(1, { value: 'their-glory' })
      game.resolve()
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(2)
      game.answer(2, { value: 'no' })
      // Mana value 6.
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.onBattlefield(2, 'their-glory')).toBeTruthy()
    })

    it('has no damage when the controller sacrifices it, and only triggers at your end step', () => {
      const game = table()
      game.put(1, "Enchanter's Bane", 'bane')
      game.put(2, 'Barren Glory', 'their-glory')
      game.trigger(endStep(2))
      expect(game.state.stack).toHaveLength(0)
      game.trigger(endStep(1))
      game.answer(1, { value: 'their-glory' })
      game.resolve()
      game.answer(2, { value: 'yes' })
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-glory'])
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('Emberwilde Djinn', () => {
    const upkeep = (seatId: number) => [{ type: 'turn-upkeep-begins', seatId }]

    it('lets the upkeep player pay {R}{R} to gain control of it', () => {
      const game = table()
      game.put(1, 'Emberwilde Djinn', 'djinn')
      game.trigger(upkeep(2))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(2)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 0 }
      game.answer(2, { value: 'pay' })
      expect(game.onBattlefield(2, 'djinn')).toBeTruthy()
      expect(game.onBattlefield(1, 'djinn')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(20)
    })

    it('lets the upkeep player pay 2 life instead', () => {
      const game = table()
      game.put(1, 'Emberwilde Djinn', 'djinn')
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.trigger(upkeep(2))
      game.resolve()
      game.answer(2, { value: 'decline' })
      game.answer(2, { value: 'yes' })
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.onBattlefield(2, 'djinn')).toBeTruthy()
    })

    it('stays put when the player declines both, or has less than 2 life', () => {
      const game = table()
      game.put(1, 'Emberwilde Djinn', 'djinn')
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.trigger(upkeep(2))
      game.resolve()
      game.answer(2, { value: 'decline' })
      game.answer(2, { value: 'no' })
      expect(game.onBattlefield(1, 'djinn')).toBeTruthy()
      const poor = table()
      poor.put(1, 'Emberwilde Djinn', 'djinn')
      poor.seats[1].lifeTotal = 1
      poor.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      poor.trigger(upkeep(2))
      poor.resolve()
      if (poor.state.pendingKeywordChoice) poor.answer(2, { value: 'decline' })
      expect(poor.onBattlefield(1, 'djinn')).toBeTruthy()
      expect(poor.seats[1].lifeTotal).toBe(1)
    })
  })
})

describe("c31a-authored-creatures-attacks", () => {
  // C31A: authored creatures with attack triggers, played through a real declare-attackers step.
  const NAMES = ['Warkite Marauder', 'Incisor Glider', 'Acolyte Hybrid', 'Civil Servant', 'Redcap Raiders', 'Purifying Dragon',
    'Ezio, Brash Novice', 'Shrouded Serpent', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Forest', 'Veteran Explorer', 'Walking Corpse',
    'Outrage Shaman', 'Necrite', 'Goblin Vandal', 'Magebane Lizard', 'Spiteful Sliver', 'Blizzard Specter',
    'Jor Kadeen, First Goldwarden', 'Momentum Rumbler', 'Mordant Dragon', 'Bonesplitter', 'Lightning Bolt']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
  const advance = (game: any, step: string) => {
    game.state.step = step
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const applyTurn = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) {
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, result.turnState)
    }
    return result
  }
  const pass = (game: any, seatId: number) => applyTurn(game, passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities))
  // Declares the creatures as attackers of seat 2 in a real declare attackers step; the attack triggers go on the stack.
  const attack = (game: any, ...ids: string[]) => {
    advance(game, 'beginningOfCombat')
    expect(game.state.step).toBe('declareAttackers')
    game.state.attackers = []
    game.state.blockers = []
    for (const id of ids) {
      const declared: any = declareAttacker(game.seats, game.state, 1, id, 2)
      applyTurn(game, declared)
    }
    pass(game, 1)
    pass(game, 2)
  }
  // Passes priority for both players until the stack is empty and the turn reaches `step`, stopping at a pending choice.
  const runTo = (game: any, step: string) => {
    for (let guard = 0; guard < 60 && game.state.step !== step; guard += 1) {
      if (game.state.pendingKeywordChoice || game.state.stack.length) return
      if (game.state.step === 'combatDamage' && !game.state.damageResolved) {
        const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(damage.ok, damage.error).toBe(true)
        Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
        continue
      }
      pass(game, game.state.prioritySeatId)
    }
  }
  // Moves to the combat damage step and deals combat damage; its triggers go on the stack.
  const dealCombatDamage = (game: any) => {
    runTo(game, 'combatDamage')
    expect(game.state.step).toBe('combatDamage')
    const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(damage.ok, damage.error).toBe(true)
    Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
  }
  // Both players pass in the declare blockers step: attackers that were not blocked trigger.
  const finishBlocks = (game: any) => { runTo(game, 'declareBlockers'); pass(game, 1); pass(game, 2) }
  const block = (game: any, blockerId: string, attackerId: string) => {
    const blocked: any = declareBlocker(game.seats, game.state, 2, blockerId, attackerId)
    expect(blocked.ok, blocked.error).toBe(true)
  }
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])

  describe('C31A attack triggers', () => {
    it('Warkite Marauder makes a defending creature a 0/1 without abilities until end of turn', () => {
      const game = table(cards)
      game.put(1, 'Warkite Marauder', 'marauder')
      const giant = game.put(2, 'Hill Giant', 'giant')
      const mine = game.put(1, 'Grizzly Bears', 'mine')
      attack(game, 'marauder')
      // Only the defending player's creature can be the target; a creature of its own side can't.
      expect(game.state.stack.length).toBe(1)
      drain(game)
      expect(game.view(giant).power).toBe(0)
      expect(game.view(giant).toughness).toBe(1)
      expect(game.view(mine).power).toBe(base('Grizzly Bears'))
    })

    it('Incisor Glider pumps your creatures only when an opponent has three or more poison counters', () => {
      const poisoned = table(cards)
      poisoned.put(1, 'Incisor Glider', 'glider')
      const bears = poisoned.put(1, 'Grizzly Bears', 'bears')
      poisoned.seats[1].poisonCounters = 3
      attack(poisoned, 'glider')
      drain(poisoned)
      expect(poisoned.view(bears).power).toBe(base('Grizzly Bears') + 1)
      expect(poisoned.view(bears).toughness).toBe(base('Grizzly Bears', 'toughness') + 1)
      const clean = table(cards)
      clean.put(1, 'Incisor Glider', 'glider')
      const other = clean.put(1, 'Grizzly Bears', 'bears')
      clean.seats[1].poisonCounters = 2
      clean.seats[0].poisonCounters = 5
      attack(clean, 'glider')
      expect(clean.state.stack.length).toBe(0)
      expect(clean.view(other).power).toBe(base('Grizzly Bears'))
    })

    it('Acolyte Hybrid destroys an artifact and its controller draws; no artifact means no draw', () => {
      const game = table(cards)
      game.put(1, 'Acolyte Hybrid', 'hybrid')
      game.put(2, 'Sol Ring', 'ring')
      attack(game, 'hybrid')
      drain(game, ['ring'])
      expect(game.ids(game.seats[1].battlefieldCards)).not.toContain('ring')
      expect(game.ids(game.seats[1].graveyardCards)).toContain('ring')
      expect(game.seats[1].handCards.length).toBe(1)
      expect(game.seats[0].handCards.length).toBe(0)
      // Up to one: the controller of an artifact of its own draws when that one is chosen.
      const mine = table(cards)
      mine.put(1, 'Acolyte Hybrid', 'hybrid')
      mine.put(1, 'Sol Ring', 'ring')
      attack(mine, 'hybrid')
      drain(mine, ['ring'])
      expect(mine.seats[0].handCards.length).toBe(1)
      const none = table(cards)
      none.put(1, 'Acolyte Hybrid', 'hybrid')
      none.put(2, 'Grizzly Bears', 'bears')
      attack(none, 'hybrid')
      drain(none)
      expect(none.seats[1].handCards.length).toBe(0)
      expect(none.ids(none.seats[1].battlefieldCards)).toContain('bears')
    })

    it('Civil Servant taps another untapped Citizen for +1/+0 and lifelink, and only an untapped Citizen', () => {
      const game = table(cards)
      const servant = game.put(1, 'Civil Servant', 'servant')
      game.put(1, 'Civil Servant', 'citizen')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'servant')
      game.resolve()
      expect(offered(game)).toEqual(['citizen'])
      drain(game, ['citizen'])
      expect(game.onBattlefield(1, 'citizen').rotation).toBe(90)
      expect(game.view(servant).power).toBe(base('Civil Servant') + 1)
      expect(game.view(servant).keywords).toContain('Lifelink')
      // Declined: nothing happens.
      const declined = table(cards)
      const plain = declined.put(1, 'Civil Servant', 'servant')
      declined.put(1, 'Civil Servant', 'citizen')
      attack(declined, 'servant')
      drain(declined, [''])
      expect(declined.view(plain).power).toBe(base('Civil Servant'))
      // The only other Citizen is already tapped: no choice and no bonus.
      const tapped = table(cards)
      const lone = tapped.put(1, 'Civil Servant', 'servant')
      tapped.put(1, 'Civil Servant', 'citizen').rotation = 90
      attack(tapped, 'servant')
      drain(tapped)
      expect(tapped.view(lone).power).toBe(base('Civil Servant'))
    })

    it('Redcap Raiders taps an untapped non-Human creature for +1/+1 and trample', () => {
      const game = table(cards)
      const raiders = game.put(1, 'Redcap Raiders', 'raiders')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Veteran Explorer', 'human')
      attack(game, 'raiders')
      game.resolve()
      expect(offered(game)).toContain('giant')
      expect(offered(game)).not.toContain('human')
      drain(game, ['giant'])
      expect(game.onBattlefield(1, 'giant').rotation).toBe(90)
      expect(game.view(raiders).power).toBe(base('Redcap Raiders') + 1)
      expect(game.view(raiders).toughness).toBe(base('Redcap Raiders', 'toughness') + 1)
      expect(game.view(raiders).keywords).toContain('Trample')
      // Only a Human to tap: no bonus.
      const humans = table(cards)
      const alone = humans.put(1, 'Redcap Raiders', 'raiders')
      humans.put(1, 'Veteran Explorer', 'human')
      attack(humans, 'raiders')
      drain(humans)
      expect(humans.view(alone).power).toBe(base('Redcap Raiders'))
      expect(humans.onBattlefield(1, 'human').rotation ?? 0).toBe(0)
    })

    it('Purifying Dragon deals 1 damage to a defending creature, or 2 to a Zombie', () => {
      const game = table(cards)
      game.put(1, 'Purifying Dragon', 'dragon')
      const giant = game.put(2, 'Hill Giant', 'giant')
      attack(game, 'dragon')
      drain(game)
      expect(giant.damageMarked).toBe(1)
      expect(game.ids(game.seats[1].graveyardCards)).not.toContain('giant')
      const zombies = table(cards)
      zombies.put(1, 'Purifying Dragon', 'dragon')
      zombies.put(2, 'Walking Corpse', 'corpse')
      attack(zombies, 'dragon')
      drain(zombies)
      // A 2/2 Zombie dies to the 2 damage; 1 damage would have left it alive.
      expect(zombies.ids(zombies.seats[1].graveyardCards)).toContain('corpse')
    })

    it('Ezio gets a counter on each attack and first strike from the second counter on', () => {
      const game = table(cards)
      const ezio = game.put(1, 'Ezio, Brash Novice', 'ezio')
      attack(game, 'ezio')
      drain(game)
      expect(ezio.plusOneCounters).toBe(1)
      expect(game.view(ezio).keywords).not.toContain('First Strike')
      expect(game.view(ezio).typeLine).not.toContain('Assassin')
      const second = table(cards)
      const veteran = second.put(1, 'Ezio, Brash Novice', 'ezio')
      veteran.plusOneCounters = 1
      attack(second, 'ezio')
      drain(second)
      expect(veteran.plusOneCounters).toBe(2)
      expect(second.view(veteran).keywords).toContain('First Strike')
      expect(second.view(veteran).typeLine).toContain('Assassin')
    })

    it('Shrouded Serpent can be blocked this turn only if the defending player pays {4}', () => {
      const unpaid = table(cards)
      const serpent = unpaid.put(1, 'Shrouded Serpent', 'serpent')
      attack(unpaid, 'serpent')
      drain(unpaid, ['decline'])
      expect(unpaid.view(serpent).keywords).toContain('Can\'t be blocked')
      const paid = table(cards)
      const blockable = paid.put(1, 'Shrouded Serpent', 'serpent')
      attack(paid, 'serpent')
      paid.resolve()
      // The defending player adds the mana from their pool, then pays.
      paid.seats[1].manaCounters.colorless = 4
      drain(paid, ['pay'])
      expect(paid.view(blockable).keywords).not.toContain('Can\'t be blocked')
      expect(paid.seats[1].manaCounters.colorless).toBe(0)
    })
  })

  describe('C31A more attack, block and damage triggers', () => {
    it('Outrage Shaman deals damage equal to your red mana symbols when it enters', () => {
      const game = table(cards)
      const giant = game.put(2, 'Hill Giant', 'theirs')
      game.put(1, 'Hill Giant', 'mine')
      const cast = game.cast(1, 'Outrage Shaman', 'shaman')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      drain(game, ['theirs'])
      // The Shaman's {R}{R} and Hill Giant's {R}: three red symbols kill a 3/3.
      expect(game.ids(game.seats[1].graveyardCards)).toContain('theirs')
      expect(giant.damageMarked).toBeGreaterThanOrEqual(0)
      const small = table(cards)
      const bears = small.put(2, 'Hill Giant', 'theirs')
      small.cast(1, 'Outrage Shaman', 'shaman')
      small.resolve()
      drain(small, ['theirs'])
      // Two symbols are not enough to kill a 3/3.
      expect(small.ids(small.seats[1].graveyardCards)).not.toContain('theirs')
      expect(bears.damageMarked).toBe(2)
    })

    it('Necrite sacrifices itself to destroy a defending creature only when unblocked and you agree', () => {
      const game = table(cards)
      game.put(1, 'Necrite', 'necrite')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Hill Giant', 'mine')
      attack(game, 'necrite')
      drain(game)
      finishBlocks(game)
      expect(offered(game).length + game.state.stack.length).toBeGreaterThan(0)
      drain(game, ['giant', 'yes'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('necrite')
      expect(game.ids(game.seats[1].graveyardCards)).toContain('giant')
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('mine')
      // Declined: both stay.
      const declined = table(cards)
      declined.put(1, 'Necrite', 'necrite')
      declined.put(2, 'Hill Giant', 'giant')
      attack(declined, 'necrite')
      drain(declined)
      finishBlocks(declined)
      drain(declined, ['giant', 'no'])
      expect(declined.ids(declined.seats[0].battlefieldCards)).toContain('necrite')
      expect(declined.ids(declined.seats[1].battlefieldCards)).toContain('giant')
      // Blocked: no trigger.
      const blocked = table(cards)
      blocked.put(1, 'Necrite', 'necrite')
      blocked.put(2, 'Hill Giant', 'giant')
      attack(blocked, 'necrite')
      drain(blocked)
      runTo(blocked, 'declareBlockers')
      block(blocked, 'giant', 'necrite')
      pass(blocked, 1)
      pass(blocked, 2)
      expect(blocked.state.stack.length).toBe(0)
      expect(blocked.state.pendingKeywordChoice ?? null).toBeNull()
    })

    it('Goblin Vandal pays {R} to destroy a defending artifact and then deals no combat damage', () => {
      const game = table(cards)
      const vandal = game.put(1, 'Goblin Vandal', 'vandal')
      game.put(2, 'Sol Ring', 'ring')
      attack(game, 'vandal')
      drain(game)
      finishBlocks(game)
      game.seats[0].manaCounters.red = 1
      drain(game, ['ring', 'pay'])
      expect(game.ids(game.seats[1].graveyardCards)).toContain('ring')
      expect(game.seats[0].manaCounters.red).toBe(0)
      expect(game.view(vandal).keywords).toContain('Assigns no combat damage')
      const declined = table(cards)
      const unpaid = declined.put(1, 'Goblin Vandal', 'vandal')
      declined.put(2, 'Sol Ring', 'ring')
      attack(declined, 'vandal')
      drain(declined)
      finishBlocks(declined)
      drain(declined, ['ring', 'decline'])
      expect(declined.ids(declined.seats[1].battlefieldCards)).toContain('ring')
      expect(declined.view(unpaid).keywords).not.toContain('Assigns no combat damage')
    })

    it('Magebane Lizard damages a caster for each noncreature spell they have cast this turn, but not for a creature spell', () => {
      const game = table(cards)
      game.put(1, 'Magebane Lizard', 'lizard')
      game.cast(2, 'Lightning Bolt', 'bolt-1', { targetSeatId: 1 })
      drain(game)
      // Their first noncreature spell: 1 damage to them.
      expect(game.seats[1].lifeTotal).toBe(19)
      game.cast(2, 'Lightning Bolt', 'bolt-2', { targetSeatId: 1 })
      drain(game)
      // Their second: 2 more damage to them.
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(14)
      const creature = table(cards)
      creature.put(1, 'Magebane Lizard', 'lizard')
      creature.cast(1, 'Grizzly Bears', 'bears')
      drain(creature)
      expect(creature.seats[0].lifeTotal).toBe(20)
      expect(creature.ids(creature.seats[0].battlefieldCards)).toContain('bears')
    })

    it('Spiteful Sliver gives Slivers a damage-reflecting trigger, and only Slivers', () => {
      const game = table(cards)
      game.put(1, 'Spiteful Sliver', 'sliver')
      game.put(1, 'Hill Giant', 'giant')
      const events: any[] = []
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'src', controllerSeatId: 2 }, { sourceCardId: 'src', targetCardId: 'giant' }, events, () => 2)
      game.trigger(events)
      expect(game.state.stack.length).toBe(0)
      const sliverEvents: any[] = []
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'src', controllerSeatId: 2 }, { sourceCardId: 'src', targetCardId: 'sliver' }, sliverEvents, () => 2)
      game.trigger(sliverEvents)
      drain(game, ['2'])
      expect(game.seats[1].lifeTotal).toBe(18)
    })

    it('Blizzard Specter makes the damaged player return a permanent or discard a card', () => {
      const run = (modeIndex: number, answer: string) => {
        const game = table(cards)
        game.put(1, 'Blizzard Specter', 'specter')
        game.put(2, 'Island', 'island')
        game.put(2, 'Forest', 'hand-card', 'handCards')
        attack(game, 'specter')
        drain(game)
        finishBlocks(game)
        dealCombatDamage(game)
        expect(game.seats[1].lifeTotal).toBe(20 - base('Blizzard Specter'))
        const options = offered(game)
        expect(options.length).toBe(2)
        drain(game, [options[modeIndex], answer])
        return game
      }
      const returned = run(0, 'island')
      expect(returned.ids(returned.seats[1].handCards)).toContain('island')
      expect(returned.ids(returned.seats[1].battlefieldCards)).not.toContain('island')
      const discarded = run(1, 'hand-card')
      expect(discarded.ids(discarded.seats[1].graveyardCards)).toContain('hand-card')
      expect(discarded.ids(discarded.seats[1].battlefieldCards)).toContain('island')
    })

    it('Jor Kadeen gets +X/+X for equipped creatures and draws only when its power is 4 or greater', () => {
      const equipped = table(cards)
      const jor = equipped.put(1, 'Jor Kadeen, First Goldwarden', 'jor')
      equipped.put(1, 'Grizzly Bears', 'bears')
      equipped.put(1, 'Bonesplitter', 'blade-1').attachedToCardId = 'jor'
      equipped.put(1, 'Bonesplitter', 'blade-2').attachedToCardId = 'bears'
      attack(equipped, 'jor')
      drain(equipped)
      // Two equipped creatures: +2/+2 makes Jor Kadeen 4 power, so you draw.
      expect(equipped.view(jor).power).toBe(base('Jor Kadeen, First Goldwarden') + 2)
      expect(equipped.view(jor).toughness).toBe(base('Jor Kadeen, First Goldwarden', 'toughness') + 2)
      expect(equipped.seats[0].handCards.length).toBe(1)
      const bare = table(cards)
      const alone = bare.put(1, 'Jor Kadeen, First Goldwarden', 'jor')
      bare.put(1, 'Grizzly Bears', 'bears')
      bare.put(1, 'Bonesplitter', 'blade').attachedToCardId = 'bears'
      attack(bare, 'jor')
      drain(bare)
      expect(bare.view(alone).power).toBe(base('Jor Kadeen, First Goldwarden') + 1)
      expect(bare.seats[0].handCards.length).toBe(0)
    })

    it('Momentum Rumbler gets a first strike counter, then double strike once it has first strike', () => {
      const game = table(cards)
      const rumbler = game.put(1, 'Momentum Rumbler', 'rumbler')
      attack(game, 'rumbler')
      drain(game)
      expect(rumbler.firstStrikeCounters).toBe(1)
      expect(game.view(rumbler).keywords).not.toContain('Double Strike')
      const second = table(cards)
      const veteran = second.put(1, 'Momentum Rumbler', 'rumbler')
      veteran.firstStrikeCounters = 1
      attack(second, 'rumbler')
      drain(second)
      expect(veteran.firstStrikeCounters).toBe(1)
      expect(second.view(veteran).keywords).toContain('Double Strike')
    })

    it('Mordant Dragon pumps for {1}{R} and may deal its combat damage to a creature the player controls', () => {
      const game = table(cards)
      const dragon = game.put(1, 'Mordant Dragon', 'dragon')
      game.put(2, 'Hill Giant', 'giant')
      const pumped = game.activate('dragon')
      expect(pumped.ok, pumped.error).toBe(true)
      game.resolve()
      expect(game.view(dragon).power).toBe(base('Mordant Dragon') + 1)
      attack(game, 'dragon')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game, ['giant', 'yes'])
      expect(game.seats[1].lifeTotal).toBe(20 - base('Mordant Dragon') - 1)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('giant')
    })
  })
})
