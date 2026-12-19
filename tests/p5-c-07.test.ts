// Consolidated test suite (10 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects, getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { activateLandAbility, createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice, activateManaAbility, castSpell as __imp_castSpell_5 } from '../server/rules-engine.mjs'
import { declareBlocker, advanceCombatStep, resolveCombatDamage } from '../server/combat-rules.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { destroyCreatureForRules, destroyForRules } from '../server/rules-state/rules-destruction.mjs'
import { table as __imp_table_1 } from './support/c3-table'
import { advance, attack as __imp_attack_2, block, dealCombatDamage, drain as __imp_drain_3, finishBlocks, offered as __imp_offered_4, pass, ready, runTo, attackAs } from './support/combat-table'

describe("c2a-authored-creatures", () => {
  // C2A: authored definitions for creatures with custom enters, attack, and activated abilities.
  let cards: Map<string, any>

  const NAMES = ['Glamer Gifter', 'Dark Maze', 'Surge Mare', 'Sigardian Savior', 'Wei Assassins',
    'Grizzly Bears', 'Savannah Lions', 'Glory Seeker', 'Llanowar Elves', 'Merfolk of the Pearl Trident', 'Isamaru, Hound of Konda', 'Lightning Bolt', 'Island']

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

  describe('C2A permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Glamer Gifter', { blue: 8 }], ['Dark Maze', { blue: 8 }], ['Surge Mare', { blue: 7 }],
        ['Sigardian Savior', { white: 7 }], ['Wei Assassins', { black: 7 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card').ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Glamer Gifter', () => {
    it('makes up to one other target creature a 4/4 with all creature types until end of turn', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear')
      expect(game.cast(1, 'Glamer Gifter', 'gifter').ok).toBe(true)
      game.resolve()
      // Glamer Gifter itself is not offered: "other" target creature.
      expect(targetCardIds(game.state)?.sort()).toEqual(['bear'])
      game.answer(1, { value: 'bear' })
      game.resolve()
      const bear = game.view(game.onBattlefield(2, 'bear'))
      expect([bear.power, bear.toughness]).toEqual([4, 4])
      expect(bear.allCreatureTypes).toBe(true)
      const gifter = game.view(game.onBattlefield(1, 'gifter'))
      expect([gifter.power, gifter.toughness]).toEqual([1, 2])
      expect(gifter.allCreatureTypes).not.toBe(true)
    })
  })

  describe('Dark Maze', () => {
    it('can attack this turn for {0} and is exiled at the beginning of the next end step', () => {
      const game = table()
      game.put(1, 'Dark Maze', 'maze')
      expect(game.view(game.onBattlefield(1, 'maze')).keywords).toContain('Defender')
      const activated = game.activate('maze')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'maze')).keywords).toContain("Can attack as though it didn't have defender")
      // At the beginning of the end step it is exiled.
      expect(game.onBattlefield(1, 'maze').exileAtNextEndStepTurnNumber).toBe(game.state.turnNumber)
      game.trigger([{ type: 'end-step-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(1, 'maze')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toEqual(['maze'])
    })
  })

  describe('Surge Mare', () => {
    it('is +2/-2 for {1}{U}, and only when it can be paid', () => {
      const game = table()
      game.put(1, 'Surge Mare', 'mare')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      expect(game.activate('mare').ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 }
      const activated = game.activate('mare')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      const pumped = game.view(game.onBattlefield(1, 'mare'))
      expect([pumped.power, pumped.toughness]).toEqual([2, 3])
    })

    it('may draw then discard when it damages an opponent, but not when it damages you', () => {
      const game = table()
      game.put(1, 'Surge Mare', 'mare')
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      const damage = (targetSeatId: number) => [{ type: 'damage-dealt', sourceCardId: 'mare', sourceSeatId: 1, targetSeatId,
        targetType: 'player', amount: 2, combatDamage: true }]
      game.trigger(damage(1))
      expect(game.state.stack).toHaveLength(0)
      game.trigger(damage(2))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      // Drew a card (an Island from the library), then discards one of two.
      expect(game.seats[0].handCards).toHaveLength(2)
      game.answer(1, { value: 'bolt' })
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bolt'])
      expect(game.seats[0].handCards).toHaveLength(1)
    })

    it('can\'t be blocked by green creatures, but can by others', () => {
      const game = table()
      game.put(1, 'Surge Mare', 'mare')
      game.put(2, 'Llanowar Elves', 'elves')
      game.put(2, 'Merfolk of the Pearl Trident', 'merfolk')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'mare', defenderSeatId: 2 }]
      game.view(game.onBattlefield(1, 'mare'))
      const green: any = declareBlocker(game.seats, game.state, 2, 'elves', 'mare', { probe: true })
      expect(green.ok).toBe(false)
      const blue: any = declareBlocker(game.seats, game.state, 2, 'merfolk', 'mare', { probe: true })
      expect(blue.ok, blue.error).toBe(true)
    })
  })

  describe('Sigardian Savior', () => {
    it('returns up to two creature cards with mana value 2 or less from your graveyard when you cast it', () => {
      const game = table()
      for (const [name, id] of [['Grizzly Bears', 'bear'], ['Savannah Lions', 'lions'], ['Llanowar Elves', 'elves']]) {
        game.put(1, name, id, 'graveyardCards')
      }
      game.put(1, 'Sigardian Savior', 'gone', 'graveyardCards')
      game.put(2, 'Savannah Lions', 'their-lions', 'graveyardCards')
      expect(game.cast(1, 'Sigardian Savior', 'savior').ok).toBe(true)
      game.resolve()
      // The five-drop and the opponent's graveyard are not offered.
      expect(targetCardIds(game.state)?.sort()).toEqual(['bear', 'elves', 'lions'])
      game.answer(1, { cardIds: ['lions', 'elves'] })
      game.resolve()
      expect(game.ids(game.seats[0].battlefieldCards).sort()).toEqual(['elves', 'lions', 'savior'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['bear', 'gone'])
    })

    it('does nothing when it enters without being cast', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.put(1, 'Sigardian Savior', 'savior')
      game.trigger([{ type: 'permanent-entered', cardId: 'savior', seatId: 1, cast: false }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Wei Assassins', () => {
    it('has the targeted opponent choose a creature they control, which is destroyed', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Savannah Lions', 'lions')
      game.put(1, 'Glory Seeker', 'mine')
      expect(game.cast(1, 'Wei Assassins', 'assassins').ok).toBe(true)
      game.resolve()
      game.answer(1, { value: '2' })
      game.resolve()
      // The opponent chooses, among their own creatures only.
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(2)
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id ?? option.value).sort()
      expect(options).toEqual(['bear', 'lions'])
      game.answer(2, { cardIds: ['bear'] })
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bear'])
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['lions'])
      expect(game.ids(game.seats[0].battlefieldCards).sort()).toEqual(['assassins', 'mine'])
    })
  })
})

describe("c30a-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C30A: authored creatures that trigger when they enter or die, played through the rules engine.
  const NAMES = ['Dwarven Lightsmith', 'Warren Pilferers', 'Arena Rector', 'Vivisection Evangelist', 'Ravenous Necrotitan',
    'Chandra, Torch of Defiance', 'Goblin Piker', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Mountain',
    'Uglúk of the White Hand', 'Akoum Hellkite', 'Heartlash Cinder', 'Shipwreck Sifters', 'Patagia Viper', 'Orc Sureshot',
    'Spectral Sailor', 'Beloved Beggar // Generous Soul']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order; a library search takes the first
  // candidate unless `picks` names one.
  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const found = resolveLandcycling(searching, searches.shift() ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
        // The events of a resumed program (a discard, a draw) start their triggers as the server does.
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  // Cast a card from hand and resolve the spell so it enters through the real path.
  const castAndResolve = (game: any, name: string, id: string) => {
    const cast = game.cast(1, name, id)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const entered = (game: any, id: string, seatId = 1) => game.trigger([{ type: 'permanent-entered', cardId: id, seatId }])
  const base = (name: string) => Number(cards.get(name).power)

  describe('C30A enter triggers', () => {
    it('Dwarven Lightsmith gives creatures you control +1/+1 until end of turn, not an opponent\'s', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const giant = game.put(2, 'Hill Giant', 'giant')
      castAndResolve(game, 'Dwarven Lightsmith', 'smith')
      drain(game)
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 1)
      expect(game.view(game.onBattlefield(1, 'smith')).power).toBe(base('Dwarven Lightsmith') + 1)
      expect(game.view(giant).power).toBe(base('Hill Giant'))
    })

    it('Warren Pilferers returns a creature card and gains haste only for a Goblin card', () => {
      const game = table(cards)
      game.put(1, 'Goblin Piker', 'piker', 'graveyardCards')
      castAndResolve(game, 'Warren Pilferers', 'pilferers')
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toEqual(['piker'])
      expect(game.view(game.onBattlefield(1, 'pilferers')).keywords ?? []).toContain('Haste')
      const other = table(cards)
      other.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      castAndResolve(other, 'Warren Pilferers', 'pilferers')
      drain(other)
      expect(other.ids(other.seats[0].handCards)).toEqual(['bears'])
      expect(other.view(other.onBattlefield(1, 'pilferers')).keywords ?? []).not.toContain('Haste')
    })

    it('Vivisection Evangelist destroys an opponent\'s creature only when an opponent has three poison counters', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant')
      castAndResolve(game, 'Vivisection Evangelist', 'evangelist')
      drain(game)
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
      const poisoned = table(cards)
      poisoned.put(2, 'Hill Giant', 'giant')
      poisoned.put(1, 'Grizzly Bears', 'bears')
      poisoned.seats[1].poisonCounters = 3
      castAndResolve(poisoned, 'Vivisection Evangelist', 'evangelist')
      drain(poisoned)
      expect(poisoned.onBattlefield(2, 'giant')).toBeUndefined()
      expect(poisoned.onBattlefield(1, 'bears')).toBeTruthy()
    })

    it('Ravenous Necrotitan makes you sacrifice a creature unless an opponent has three poison counters', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      castAndResolve(game, 'Ravenous Necrotitan', 'titan')
      drain(game, ['bears'])
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.onBattlefield(1, 'titan')).toBeTruthy()
      const poisoned = table(cards)
      poisoned.put(1, 'Grizzly Bears', 'bears')
      poisoned.seats[1].poisonCounters = 3
      castAndResolve(poisoned, 'Ravenous Necrotitan', 'titan')
      drain(poisoned)
      expect(poisoned.onBattlefield(1, 'bears')).toBeTruthy()
      expect(poisoned.onBattlefield(1, 'titan')).toBeTruthy()
      // Your own poison counters don't count.
      const own = table(cards)
      own.seats[0].poisonCounters = 5
      castAndResolve(own, 'Ravenous Necrotitan', 'titan')
      drain(own)
      expect(own.onBattlefield(1, 'titan')).toBeUndefined()
    })
  })

  describe('C30A death triggers', () => {
    it('Arena Rector may exile itself to search for a planeswalker card and put it onto the battlefield', () => {
      const game = table(cards)
      game.put(1, 'Arena Rector', 'rector')
      game.put(1, 'Chandra, Torch of Defiance', 'walker', 'mainDeck')
      kill(game, 'rector')
      drain(game, ['no'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['rector'])
      expect(game.onBattlefield(1, 'walker')).toBeUndefined()
      game.put(1, 'Arena Rector', 'rector-2')
      kill(game, 'rector-2')
      drain(game, ['yes'], ['walker'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['rector-2'])
      expect(game.onBattlefield(1, 'walker')).toBeTruthy()
    })
  })

  describe('C30A more enter and death triggers', () => {
    it('Uglúk puts one counter for another creature you control that dies and two for a Goblin or Orc', () => {
      const game = table(cards)
      const ugluk = game.put(1, 'Uglúk of the White Hand', 'ugluk')
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Goblin Piker', 'piker'); game.put(1, 'Orc Sureshot', 'orc')
      game.put(2, 'Hill Giant', 'theirs')
      kill(game, 'theirs'); drain(game)
      expect(game.view(ugluk).power).toBe(base('Uglúk of the White Hand'))
      kill(game, 'bears'); drain(game)
      expect(game.view(ugluk).power).toBe(base('Uglúk of the White Hand') + 1)
      kill(game, 'piker'); drain(game)
      expect(game.view(ugluk).power).toBe(base('Uglúk of the White Hand') + 3)
      kill(game, 'orc'); drain(game)
      expect(game.view(ugluk).power).toBe(base('Uglúk of the White Hand') + 5)
      kill(game, 'ugluk'); drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('ugluk')
    })

    it('Akoum Hellkite deals 1 damage when a land enters, 2 for a Mountain, and nothing for an opponent\'s land', () => {
      const game = table(cards)
      game.put(1, 'Akoum Hellkite', 'hellkite')
      game.put(1, 'Island', 'island'); game.put(1, 'Mountain', 'mountain'); game.put(2, 'Island', 'theirs')
      entered(game, 'theirs', 2)
      expect(game.state.stack.length).toBe(0)
      entered(game, 'island')
      expect(game.state.stack.length).toBe(1)
      drain(game, ['2'])
      expect(game.seats[1].lifeTotal).toBe(19)
      entered(game, 'mountain')
      drain(game, ['2'])
      expect(game.seats[1].lifeTotal).toBe(17)
    })

    it('Heartlash Cinder gets +X/+0 for the red mana symbols among your permanents', () => {
      const game = table(cards)
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Hill Giant', 'theirs')
      castAndResolve(game, 'Heartlash Cinder', 'cinder')
      drain(game)
      expect(game.view(game.onBattlefield(1, 'cinder')).power).toBe(base('Heartlash Cinder') + 2)
    })

    it('Shipwreck Sifters loots when it enters and grows when you discard a Spirit or disturb card', () => {
      const game = table(cards)
      game.put(1, 'Island', 'keep', 'handCards')
      castAndResolve(game, 'Shipwreck Sifters', 'sifters')
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].graveyardCards.length).toBe(1)
      const sifters = game.onBattlefield(1, 'sifters')
      expect(game.view(sifters).power).toBe(base('Shipwreck Sifters'))
      const spirit = table(cards)
      const sifter = spirit.put(1, 'Shipwreck Sifters', 'sifters')
      spirit.put(1, 'Spectral Sailor', 'sailor', 'handCards')
      spirit.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: 'drawn', ownerSeatId: 1 })
      entered(spirit, 'sifters'); drain(spirit, ['sailor'])
      expect(spirit.view(sifter).power).toBe(base('Shipwreck Sifters') + 1)
      const disturb = table(cards)
      const second = disturb.put(1, 'Shipwreck Sifters', 'sifters')
      disturb.put(1, 'Beloved Beggar // Generous Soul', 'beggar', 'handCards')
      disturb.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: 'drawn', ownerSeatId: 1 })
      entered(disturb, 'sifters'); drain(disturb, ['beggar'])
      expect(disturb.view(second).power).toBe(base('Shipwreck Sifters') + 1)
    })

    it('Patagia Viper makes two Snakes and is sacrificed unless blue mana was spent', () => {
      const game = table(cards)
      castAndResolve(game, 'Patagia Viper', 'viper')
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Snake').length).toBe(2)
      expect(game.onBattlefield(1, 'viper')).toBeUndefined()
      // Paid with {U} among the mana: it stays.
      const blue = table(cards)
      blue.seats[0].manaCounters = { white: 0, blue: 3, black: 0, red: 0, green: 1, colorless: 0 }
      castAndResolve(blue, 'Patagia Viper', 'viper')
      drain(blue)
      expect(blue.seats[0].battlefieldCards.filter((card: any) => card.name === 'Snake').length).toBe(2)
      expect(blue.onBattlefield(1, 'viper')).toBeTruthy()
    })
  })
})

describe("c30b-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C30B: authored creatures with enter, landfall, end step and static abilities, played through the rules engine.
  const NAMES = ['Oran-Rief Hydra', 'Champion of Lambholt', 'Great Oak Guardian', 'Agent of Treachery', 'Watcher of the Spheres',
    'Venom, Eddie Brock', 'Guul Draz Overseer', 'Specimen Collector', 'Rhino, Terrible Trampler', 'Swamp', 'Voldaren Ambusher', 'Oildeep Gearhulk', 'Skullwinder', 'Talus Paladin', 'Expedition Envoy', 'Wind Drake', 'Vampire Interloper', 'Llanowar Elves',
    'Grizzly Bears', 'Hill Giant', 'Goblin Piker', 'Sol Ring', 'Island', 'Forest', 'Mountain']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order (a value, or the first option).
  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = choice.decision?.type === 'chooseObjects'
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const answered = game.answer(choice.chooserSeatId, multiple ? { values: pick === '' ? [] : [pick] } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
  const entered = (game: any, id: string, seatId = 1) => game.trigger([{ type: 'permanent-entered', cardId: id, seatId }])
  const castAndResolve = (game: any, name: string, id: string) => {
    const cast = game.cast(1, name, id)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  const base = (name: string) => Number(cards.get(name).power)

  describe('C30B landfall and enter triggers', () => {
    it('Oran-Rief Hydra gets one counter for a land and two for a Forest, for your lands only', () => {
      const game = table(cards)
      const hydra = game.put(1, 'Oran-Rief Hydra', 'hydra')
      game.put(1, 'Island', 'island'); game.put(1, 'Forest', 'forest'); game.put(2, 'Forest', 'theirs')
      entered(game, 'theirs', 2)
      expect(game.state.stack.length).toBe(0)
      entered(game, 'island'); drain(game)
      expect(game.view(hydra).power).toBe(base('Oran-Rief Hydra') + 1)
      entered(game, 'forest'); drain(game)
      expect(game.view(hydra).power).toBe(base('Oran-Rief Hydra') + 3)
    })

    it('Great Oak Guardian gives the target player\'s creatures +2/+2 and untaps them', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const giant = game.put(2, 'Hill Giant', 'giant')
      giant.rotation = 90
      castAndResolve(game, 'Great Oak Guardian', 'guardian')
      drain(game, ['2'])
      expect(game.view(giant).power).toBe(base('Hill Giant') + 2)
      expect(giant.rotation).toBe(0)
      expect(game.view(bears).power).toBe(base('Grizzly Bears'))
    })

    it('Agent of Treachery takes a permanent, and draws three at your end step with three permanents you don\'t own', () => {
      const game = table(cards)
      game.put(2, 'Sol Ring', 'ring')
      castAndResolve(game, 'Agent of Treachery', 'agent')
      drain(game, ['ring'])
      expect(game.onBattlefield(1, 'ring')).toBeTruthy()
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
      // The Ring is the one permanent you control but don't own: no draw at your end step yet.
      const endStep = () => game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }, { type: 'end-step-begins', seatId: 1 }])
      const deck = game.seats[0].mainDeck.length
      endStep(); drain(game)
      expect(game.seats[0].mainDeck.length).toBe(deck)
      for (const id of ['a', 'b']) game.put(1, 'Hill Giant', id).ownerSeatId = 2
      endStep(); drain(game)
      expect(game.seats[0].mainDeck.length).toBe(deck - 3)
    })

    it('Watcher of the Spheres grows for another creature with flying that enters under your control', () => {
      const game = table(cards)
      const watcher = game.put(1, 'Watcher of the Spheres', 'watcher')
      game.put(1, 'Wind Drake', 'drake'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Wind Drake', 'theirs')
      entered(game, 'bears'); entered(game, 'theirs', 2)
      expect(game.state.stack.length).toBe(0)
      entered(game, 'drake'); drain(game)
      expect(game.view(watcher).power).toBe(base('Watcher of the Spheres') + 1)
    })

    it('Voldaren Ambusher deals damage equal to your Vampires only if an opponent lost life this turn', () => {
      const noLoss = table(cards)
      noLoss.put(2, 'Hill Giant', 'giant')
      castAndResolve(noLoss, 'Voldaren Ambusher', 'ambusher')
      drain(noLoss)
      expect(noLoss.onBattlefield(2, 'giant').damageMarked).toBe(0)
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Vampire Interloper', 'vampire')
      game.state.lifeLostBySeatThisTurn = { 2: 1 }
      castAndResolve(game, 'Voldaren Ambusher', 'ambusher')
      drain(game, ['giant'])
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(2)
    })

    it('Oildeep Gearhulk makes the target player discard the card you choose, then draw', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant', 'handCards'); game.put(2, 'Island', 'island', 'handCards')
      castAndResolve(game, 'Oildeep Gearhulk', 'gearhulk')
      drain(game, ['2', 'giant'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['giant'])
      expect(game.seats[1].handCards.length).toBe(2)
      // Choosing no card: nothing is discarded and nothing drawn.
      const none = table(cards)
      none.put(2, 'Island', 'island', 'handCards')
      castAndResolve(none, 'Oildeep Gearhulk', 'gearhulk')
      drain(none, ['2', ''])
      expect(none.seats[1].graveyardCards.length).toBe(0)
      expect(none.seats[1].handCards.length).toBe(1)
    })

    it('Skullwinder returns a card of yours, then a chosen opponent returns a card of theirs', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      game.put(2, 'Hill Giant', 'theirs', 'graveyardCards'); game.put(2, 'Island', 'other', 'graveyardCards')
      castAndResolve(game, 'Skullwinder', 'snake')
      drain(game, ['mine', 'theirs'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['mine'])
      expect(game.ids(game.seats[1].handCards)).toEqual(['theirs'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['other'])
    })

    it('Talus Paladin may give your Allies lifelink and itself a counter when an Ally enters', () => {
      const game = table(cards)
      const paladin = game.put(1, 'Talus Paladin', 'paladin')
      const ally = game.put(1, 'Expedition Envoy', 'ally'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Expedition Envoy', 'theirs')
      entered(game, 'bears'); entered(game, 'theirs', 2)
      expect(game.state.stack.length).toBe(0)
      entered(game, 'ally'); drain(game, ['no', 'yes'])
      expect(game.view(ally).keywords).not.toContain('Lifelink')
      expect(game.view(paladin).power).toBe(base('Talus Paladin') + 1)
      entered(game, 'paladin'); drain(game, ['yes', 'no'])
      expect(game.view(ally).keywords).toContain('Lifelink')
      expect(game.view(paladin).power).toBe(base('Talus Paladin') + 1)
    })
  })

  describe('C30B Champion of Lambholt', () => {
    it('stops smaller creatures from blocking your creatures and grows when another creature enters', () => {
      const game = table(cards)
      const champion = game.put(1, 'Champion of Lambholt', 'champion')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Llanowar Elves', 'elves'); game.put(2, 'Hill Giant', 'giant')
      entered(game, 'bears'); drain(game)
      expect(game.view(champion).power).toBe(base('Champion of Lambholt') + 1)
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'bears', defenderSeatId: 2 }]
      expect((declareBlocker(game.seats, game.state, 2, 'elves', 'bears') as any).ok).toBe(false)
      const allowed: any = declareBlocker(game.seats, game.state, 2, 'giant', 'bears')
      expect(allowed.ok, allowed.error).toBe(true)
    })
  })

  describe('C30B dies and landfall triggers', () => {
    it('Venom grows when any other creature dies and draws a card for a Villain', () => {
      const game = table(cards)
      const venom = game.put(1, 'Venom, Eddie Brock', 'venom')
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Rhino, Terrible Trampler', 'rhino')
      const deck = game.seats[0].mainDeck.length
      kill(game, 'bears'); drain(game)
      expect(game.view(venom).power).toBe(base('Venom, Eddie Brock') + 1)
      expect(game.seats[0].mainDeck.length).toBe(deck)
      kill(game, 'rhino'); drain(game)
      expect(game.view(venom).power).toBe(base('Venom, Eddie Brock') + 2)
      expect(game.seats[0].mainDeck.length).toBe(deck - 1)
      kill(game, 'venom'); drain(game)
      expect(game.onBattlefield(1, 'venom')).toBeUndefined()
    })

    it('Guul Draz Overseer gives your other creatures +1/+0, or +2/+0 for a Swamp, not itself', () => {
      const game = table(cards)
      const overseer = game.put(1, 'Guul Draz Overseer', 'overseer')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Forest', 'forest'); game.put(1, 'Swamp', 'swamp'); game.put(2, 'Swamp', 'theirs')
      entered(game, 'theirs', 2)
      expect(game.state.stack.length).toBe(0)
      entered(game, 'forest'); drain(game)
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 1)
      entered(game, 'swamp'); drain(game)
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 3)
      expect(game.view(overseer).power).toBe(base('Guul Draz Overseer'))
    })

    it('Specimen Collector makes a Squirrel and a Crab, and copies a token you control when it dies', () => {
      const game = table(cards)
      castAndResolve(game, 'Specimen Collector', 'collector')
      drain(game)
      const named = (name: string) => game.seats[0].battlefieldCards.filter((card: any) => card.name === name)
      expect(named('Squirrel').length).toBe(1)
      expect(named('Crab').length).toBe(1)
      expect(game.view(named('Crab')[0]).toughness).toBe(3)
      kill(game, 'collector'); drain(game, [named('Crab')[0].id])
      expect(named('Crab').length).toBe(2)
      expect(named('Squirrel').length).toBe(1)
      // Without a token of yours to copy, nothing is created.
      const none = table(cards)
      none.put(1, 'Specimen Collector', 'collector')
      kill(none, 'collector'); drain(none)
      expect(none.seats[0].battlefieldCards.length).toBe(0)
    })
  })
})

describe("c30c-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C30C: authored creatures with enter, landfall, upkeep and death triggers, played through the rules engine.
  const NAMES = ['Guardian of Tazeem', 'Murasa Sproutling', 'Transcendent Archaic', 'Mindwrack Demon', 'Host of the Hereafter',
    'Caller of the Claw', 'Bogardan Phoenix', 'Pattern Matcher', 'Night Incarnate', 'Tiana, Ship\'s Caretaker', 'Pacifism', 'Aeronaut\'s Wings', 'Academy Drake', 'Grizzly Bears', 'Hill Giant',
    'Llanowar Elves', 'Craw Wurm', 'Island', 'Forest', 'Mountain', 'Sol Ring', 'Pacifism']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order (a value, or the first option); a library
  // search takes the first candidate unless `picks` names one.
  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const found = resolveLandcycling(searching, searches.shift() ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = choice.decision?.type === 'chooseObjects'
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const values = pick === '' ? [] : String(pick).split(',')
        const answered = game.answer(choice.chooserSeatId, multiple ? { values } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const entered = (game: any, id: string, seatId = 1) => game.trigger([{ type: 'permanent-entered', cardId: id, seatId }])
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  const castAndResolve = (game: any, name: string, id: string, choices?: any) => {
    const cast = game.cast(1, name, id, {}, choices)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const base = (name: string) => Number(cards.get(name).power)

  describe('C30C enter and landfall triggers', () => {
    it('Guardian of Tazeem taps a creature, and keeps it tapped through its next untap step for an Island', () => {
      const game = table(cards)
      game.put(1, 'Guardian of Tazeem', 'guardian')
      const giant = game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Forest', 'forest'); game.put(1, 'Island', 'island'); game.put(2, 'Island', 'theirs')
      entered(game, 'theirs', 2)
      expect(game.state.stack.length).toBe(0)
      entered(game, 'forest'); drain(game)
      expect(giant.rotation).toBe(90)
      expect(giant.doesNotUntapNextTurn).toBeFalsy()
      giant.rotation = 0
      entered(game, 'island'); drain(game)
      expect(giant.rotation).toBe(90)
      expect(giant.doesNotUntapNextTurn).toBe(true)
    })

    it('Murasa Sproutling returns a card with a kicker ability only when it was kicked', () => {
      const plain = table(cards)
      plain.put(1, 'Academy Drake', 'drake', 'graveyardCards')
      castAndResolve(plain, 'Murasa Sproutling', 'sproutling'); drain(plain)
      expect(plain.ids(plain.seats[0].handCards)).toEqual([])
      const kicked = table(cards)
      kicked.put(1, 'Academy Drake', 'drake', 'graveyardCards'); kicked.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      castAndResolve(kicked, 'Murasa Sproutling', 'sproutling', { costs: { optional: ['kicker'] } }); drain(kicked)
      expect(kicked.ids(kicked.seats[0].handCards)).toEqual(['drake'])
      expect(kicked.ids(kicked.seats[0].graveyardCards)).toEqual(['bears'])
    })

    it('Transcendent Archaic draws a card for each color of mana spent, then discards two', () => {
      const game = table(cards)
      game.seats[0].manaCounters = { white: 1, blue: 1, black: 1, red: 0, green: 0, colorless: 4 }
      for (const id of ['a', 'b']) game.put(1, 'Island', `hand-${id}`, 'handCards')
      castAndResolve(game, 'Transcendent Archaic', 'archaic'); drain(game, ['yes'])
      // Three colors drawn, two cards discarded from the five in hand.
      expect(game.seats[0].handCards.length).toBe(3)
      expect(game.seats[0].graveyardCards.length).toBe(2)
      const declined = table(cards)
      declined.seats[0].manaCounters = { white: 1, blue: 1, black: 1, red: 0, green: 0, colorless: 4 }
      castAndResolve(declined, 'Transcendent Archaic', 'archaic'); drain(declined, ['no'])
      expect(declined.seats[0].handCards.length).toBe(0)
      expect(declined.seats[0].graveyardCards.length).toBe(0)
    })

    it('Mindwrack Demon mills four when it enters, and costs 4 life at upkeep without four card types in your graveyard', () => {
      const game = table(cards)
      castAndResolve(game, 'Mindwrack Demon', 'demon'); drain(game)
      expect(game.seats[0].graveyardCards.length).toBe(4)
      // Real turn steps: the untap step leads to your upkeep.
      const upkeep = (turn: any) => {
        turn.state.step = 'untap'
        const result: any = advanceCombatStep(turn.seats, turn.state, getBattlefieldTriggeredAbilities)
        expect(result.ok, result.error).toBe(true)
        expect(result.queuedTriggerCount).toBeGreaterThan(0)
        drain(turn)
      }
      upkeep(game)
      expect(game.seats[0].lifeTotal).toBe(16)
      for (const [type, id] of [['Hill Giant', 'creature'], ['Mountain', 'land']] as const) game.put(1, type, id, 'graveyardCards')
      const rich = table(cards)
      rich.put(1, 'Mindwrack Demon', 'demon')
      for (const [name, id] of [['Hill Giant', 'a'], ['Island', 'b']] as const) rich.put(1, name, id, 'graveyardCards')
      rich.put(1, 'Sol Ring', 'c', 'graveyardCards'); rich.put(1, 'Pacifism', 'd', 'graveyardCards')
      upkeep(rich)
      expect(rich.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('C30C death triggers and enter effects', () => {
    it('Host of the Hereafter enters with two counters and moves the counters of a dying creature of yours', () => {
      const game = table(cards)
      castAndResolve(game, 'Host of the Hereafter', 'host'); drain(game)
      const host = game.onBattlefield(1, 'host')
      expect(game.view(host).power).toBe(base('Host of the Hereafter') + 2)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'theirs')
      // No counters on it: no trigger. An opponent's creature: no trigger.
      kill(game, 'bears'); expect(game.state.stack.length).toBe(0)
      kill(game, 'theirs'); expect(game.state.stack.length).toBe(0)
      const other = game.put(1, 'Hill Giant', 'giant')
      other.counters = { '+1/+1': 1 }; other.plusOneCounters = 1
      kill(game, 'giant'); drain(game, ['host'])
      expect(game.view(host).power).toBe(base('Host of the Hereafter') + 3)
      expect(bears).toBeTruthy()
      // Its own death: the counters go onto another creature you control, or nowhere.
      const second = game.put(1, 'Grizzly Bears', 'bears-2')
      kill(game, 'host'); drain(game, ['bears-2'])
      expect(game.view(second).power).toBe(base('Grizzly Bears') + 3)
    })

    it('Caller of the Claw creates a Bear for each nontoken creature put into your graveyard this turn', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Hill Giant', 'theirs')
      kill(game, 'bears'); kill(game, 'giant'); kill(game, 'theirs')
      castAndResolve(game, 'Caller of the Claw', 'caller'); drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Bear').length).toBe(2)
      const none = table(cards)
      castAndResolve(none, 'Caller of the Claw', 'caller'); drain(none)
      expect(none.seats[0].battlefieldCards.filter((card: any) => card.name === 'Bear').length).toBe(0)
    })

    it('Bogardan Phoenix returns with a death counter once, and is exiled the second time', () => {
      const game = table(cards)
      game.put(1, 'Bogardan Phoenix', 'phoenix')
      kill(game, 'phoenix'); drain(game)
      const returned = game.onBattlefield(1, 'phoenix')
      expect(returned).toBeTruthy()
      expect(returned.deathCounters ?? returned.counters?.death).toBe(1)
      kill(game, 'phoenix'); drain(game)
      expect(game.onBattlefield(1, 'phoenix')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toEqual(['phoenix'])
    })

    it('Pattern Matcher may search for a card with the same name as another creature you control', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Grizzly Bears', 'deck-bears', 'mainDeck'); game.put(1, 'Hill Giant', 'deck-giant', 'mainDeck')
      castAndResolve(game, 'Pattern Matcher', 'matcher'); drain(game, ['bears'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['deck-bears'])
      const declined = table(cards)
      declined.put(1, 'Grizzly Bears', 'bears'); declined.put(1, 'Grizzly Bears', 'deck-bears', 'mainDeck')
      castAndResolve(declined, 'Pattern Matcher', 'matcher'); drain(declined, [''])
      expect(declined.seats[0].handCards.length).toBe(0)
    })
  })

  describe('C30C leave and graveyard triggers', () => {
    it('Night Incarnate gives all creatures -3/-3 when it leaves the battlefield, also when evoked', () => {
      const game = table(cards)
      const wurm = game.put(2, 'Craw Wurm', 'wurm'); game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Night Incarnate', 'incarnate')
      kill(game, 'incarnate'); drain(game)
      expect(game.view(wurm).power).toBe(base('Craw Wurm') - 3)
      expect(game.view(wurm).toughness).toBe(Number(cards.get('Craw Wurm').toughness) - 3)
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['giant'])
      const evoked = table(cards)
      evoked.seats[0].manaCounters = { white: 0, blue: 0, black: 4, red: 0, green: 0, colorless: 0 }
      const bears = evoked.put(2, 'Grizzly Bears', 'bears')
      castAndResolve(evoked, 'Night Incarnate', 'incarnate', { evoke: true }); drain(evoked)
      expect(evoked.onBattlefield(1, 'incarnate')).toBeUndefined()
      expect(evoked.ids(evoked.seats[1].graveyardCards)).toEqual(['bears'])
      expect(bears).toBeTruthy()
    })

    it('Tiana, Ship\'s Caretaker may return your Aura or Equipment to its owner\'s hand at the next end step', () => {
      const game = table(cards)
      game.put(1, 'Tiana, Ship\'s Caretaker', 'tiana')
      const sword = game.put(1, 'Aeronaut\'s Wings', 'sword')
      game.put(2, 'Aeronaut\'s Wings', 'theirs'); game.put(1, 'Hill Giant', 'giant')
      const leave = (id: string) => {
        const events: any[] = []
        destroyForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
        game.trigger(events)
      }
      leave('giant'); expect(game.state.stack.length).toBe(0)
      leave('theirs'); expect(game.state.stack.length).toBe(0)
      leave('sword'); drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('sword')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); drain(game, ['no'])
      expect(game.ids(game.seats[0].handCards)).not.toContain('sword')
      expect(sword).toBeTruthy()
      const again = table(cards)
      again.put(1, 'Tiana, Ship\'s Caretaker', 'tiana'); again.put(1, 'Aeronaut\'s Wings', 'wings')
      const events: any[] = []
      destroyForRules(again.seats, again.state, findBattlefieldCard(again.seats, 'wings'), {}, events)
      again.trigger(events); drain(again)
      again.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); drain(again, ['yes'])
      expect(again.ids(again.seats[0].handCards)).toEqual(['wings'])
    })
  })
})

describe("c30d-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C30D: authored creatures with enter and death triggers (searches, coin flips and more), played through the rules engine.
  const NAMES = ['Koya, Death from Above', 'Nazgûl', 'Rienne, Angel of Rebirth', 'Desecrator Hag', 'Baleful Strix', 'Gathering Throng', 'Legion Conquistador', 'Battalion Foot Soldier', 'Mutalith Vortex Beast',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order; a library search takes the first
  // candidate unless `picks` names one, and `null` in `picks` declines the search.
  function drain(game: any, answers: string[] = [], picks: (string | null)[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const pick = searches.length ? searches.shift() : searching.pendingLandcycling.candidateCardIds[0]
        const found = resolveLandcycling(searching, pick, undefined, pick === null, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = choice.decision?.type === 'chooseObjects'
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const values = pick === '' ? [] : String(pick).split(',')
        const answered = game.answer(choice.chooserSeatId, multiple ? { values } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  const castAndResolve = (game: any, name: string, id: string, choices?: any) => {
    const cast = game.cast(1, name, id, {}, choices)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const hybrid = { hybridManaPayments: ['black', 'green'] }
  const base = (name: string) => Number(cards.get(name).power)

  describe('C30D searches for any number of cards with its name', () => {
    for (const name of ['Gathering Throng', 'Legion Conquistador', 'Battalion Foot Soldier']) {
      it(`${name} may search for any number of cards with its name and put them into your hand`, () => {
        const game = table(cards)
        for (const id of ['a', 'b', 'c']) game.put(1, name, `deck-${id}`, 'mainDeck')
        game.put(1, 'Grizzly Bears', 'other', 'mainDeck')
        castAndResolve(game, name, 'cast'); drain(game, ['yes'], ['deck-a', 'deck-c', null])
        expect(game.ids(game.seats[0].handCards).sort()).toEqual(['deck-a', 'deck-c'])
        expect(game.seats[0].mainDeck.length).toBe(4 + 2)
        const declined = table(cards)
        declined.put(1, name, 'deck-a', 'mainDeck')
        castAndResolve(declined, name, 'cast'); drain(declined, ['no'])
        expect(declined.seats[0].handCards.length).toBe(0)
      })
    }
  })

  describe('C30D coin flips, Ring, statics and graveyard returns', () => {
    it('Mutalith Vortex Beast flips a coin for each opponent: a win draws a card, a loss deals 3 damage to that player', () => {
      // Seat 1's flips are decided by the game's coin; run until both outcomes have been seen.
      const seen = new Set<string>()
      for (let attempt = 0; attempt < 60 && seen.size < 2; attempt += 1) {
        const game = table(cards)
        const deck = game.seats[0].mainDeck.length
        castAndResolve(game, 'Mutalith Vortex Beast', 'beast'); drain(game)
        const drew = game.seats[0].mainDeck.length === deck - 1
        const damaged = game.seats[1].lifeTotal === 17
        expect(drew !== damaged).toBe(true)
        seen.add(drew ? 'win' : 'loss')
      }
      expect([...seen].sort()).toEqual(['loss', 'win'])
    })

    it('Nazgûl tempts you with the Ring when it enters, and each time the Ring tempts you grows each Wraith you control', () => {
      const game = table(cards)
      const first = game.put(1, 'Nazgûl', 'first')
      castAndResolve(game, 'Nazgûl', 'second'); drain(game)
      expect(game.state.ringLevelsBySeatId?.[1]).toBe(1)
      // Each of your two Nazgûl triggers: two counters on each Wraith you control.
      expect(game.view(first).power).toBe(base('Nazgûl') + 2)
      expect(game.view(game.onBattlefield(1, 'second')).power).toBe(base('Nazgûl') + 2)
      // An opponent's Wraith gets nothing; three of your Nazgûl add three more counters to each.
      const theirs = game.put(2, 'Nazgûl', 'theirs')
      castAndResolve(game, 'Nazgûl', 'third'); drain(game)
      expect(game.view(theirs).power).toBe(base('Nazgûl'))
      expect(game.view(first).power).toBe(base('Nazgûl') + 5)
      expect(game.view(game.onBattlefield(1, 'third')).power).toBe(base('Nazgûl') + 3)
    })

    it('Rienne gives your other multicolored creatures +1/+0 and returns one that dies at the next end step', () => {
      const game = table(cards)
      const rienne = game.put(1, 'Rienne, Angel of Rebirth', 'rienne')
      const strix = game.put(1, 'Baleful Strix', 'strix'); const mono = game.put(1, 'Grizzly Bears', 'bears')
      const theirs = game.put(2, 'Baleful Strix', 'theirs')
      expect(game.view(strix).power).toBe(base('Baleful Strix') + 1)
      expect(game.view(mono).power).toBe(base('Grizzly Bears'))
      expect(game.view(theirs).power).toBe(base('Baleful Strix'))
      expect(game.view(rienne).power).toBe(base('Rienne, Angel of Rebirth'))
      kill(game, 'bears'); expect(game.state.stack.length).toBe(0)
      kill(game, 'theirs'); expect(game.state.stack.length).toBe(0)
      kill(game, 'strix'); drain(game)
      expect(game.ids(game.seats[0].handCards)).toEqual([])
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); drain(game)
      expect(game.ids(game.seats[0].handCards)).toEqual(['strix'])
    })

    it('Desecrator Hag returns the creature card with the greatest power, and you choose among ties', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Island', 'island', 'graveyardCards'); game.put(2, 'Hill Giant', 'theirs', 'graveyardCards')
      castAndResolve(game, 'Desecrator Hag', 'hag', hybrid); drain(game)
      expect(game.ids(game.seats[0].handCards)).toEqual(['giant'])
      const tied = table(cards)
      tied.put(1, 'Hill Giant', 'giant-a', 'graveyardCards'); tied.put(1, 'Hill Giant', 'giant-b', 'graveyardCards'); tied.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      castAndResolve(tied, 'Desecrator Hag', 'hag', hybrid); drain(tied, ['giant-b'])
      expect(tied.ids(tied.seats[0].handCards)).toEqual(['giant-b'])
      expect(tied.ids(tied.seats[0].graveyardCards).sort()).toEqual(['bears', 'giant-a'])
    })

    it('Koya exiles up to one other creature, and it returns at the next end step unless you pay {3}{B}', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant')
      castAndResolve(game, 'Koya, Death from Above', 'koya'); drain(game, ['giant'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['giant'])
      // Not paying: the creature returns under its owner's control.
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); drain(game, ['decline'])
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
      // Paying {3}{B}: it stays exiled.
      const paid = table(cards)
      paid.put(2, 'Hill Giant', 'giant')
      castAndResolve(paid, 'Koya, Death from Above', 'koya'); drain(paid, ['giant'])
      paid.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); drain(paid, ['pay'])
      expect(paid.onBattlefield(2, 'giant')).toBeUndefined()
      expect(paid.ids(paid.seats[1].exileCards)).toEqual(['giant'])
      // Koya's own creature can't be the target: with none else, nothing is exiled.
      const none = table(cards)
      castAndResolve(none, 'Koya, Death from Above', 'koya'); drain(none)
      expect(none.onBattlefield(1, 'koya')).toBeTruthy()
    })
  })
})

describe("c30e-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C30E: authored creatures with enter and counter triggers, played through the rules engine.
  const NAMES = ['Reflector Mage', 'Regal Behemoth', 'Luminate Primordial', 'Ichorplate Golem', 'Tempting Wurm', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Pacifism', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order (a value, `a,b` for several, `` for none).
  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = choice.decision?.type === 'chooseObjects'
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const values = pick === '' ? [] : String(pick).split(',')
        const answered = game.answer(choice.chooserSeatId, multiple ? { values } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const entered = (game: any, id: string, seatId = 1) => game.trigger([{ type: 'permanent-entered', cardId: id, seatId }])
  const castAndResolve = (game: any, name: string, id: string, choices?: any) => {
    const cast = game.cast(1, name, id, {}, choices)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const base = (name: string) => Number(cards.get(name).power)

  describe('C30E enter and counter triggers', () => {
    it('Luminate Primordial exiles up to one creature of each opponent, who gains life equal to its power', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Grizzly Bears', 'mine')
      castAndResolve(game, 'Luminate Primordial', 'primordial'); drain(game, ['giant'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['giant'])
      expect(game.onBattlefield(2, 'bears')).toBeTruthy()
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
      expect(game.seats[1].lifeTotal).toBe(20 + base('Hill Giant'))
      expect(game.seats[0].lifeTotal).toBe(20)
      // With no opposing creature nothing is exiled and no life is gained.
      const none = table(cards)
      castAndResolve(none, 'Luminate Primordial', 'primordial'); drain(none)
      expect(none.seats[1].lifeTotal).toBe(20)
      expect(none.onBattlefield(1, 'primordial')).toBeTruthy()
    })

    it('Ichorplate Golem adds an oil counter to a creature that enters with one, and gives such creatures +1/+1', () => {
      const game = table(cards)
      game.put(1, 'Ichorplate Golem', 'golem')
      const oily = game.put(1, 'Grizzly Bears', 'oily'); oily.oilCounters = 1
      const plain = game.put(1, 'Hill Giant', 'plain')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs'); theirs.oilCounters = 1
      expect(game.view(oily).power).toBe(base('Grizzly Bears') + 1)
      expect(game.view(plain).power).toBe(base('Hill Giant'))
      expect(game.view(theirs).power).toBe(base('Grizzly Bears'))
      entered(game, 'plain'); entered(game, 'theirs', 2)
      expect(game.state.stack.length).toBe(0)
      entered(game, 'oily'); drain(game)
      expect(oily.oilCounters).toBe(2)
      expect(plain.oilCounters ?? 0).toBe(0)
    })

    it('Tempting Wurm lets each opponent put any number of artifact, creature, enchantment and land cards from hand onto the battlefield', () => {
      const game = table(cards)
      for (const [name, id] of [['Hill Giant', 'giant'], ['Sol Ring', 'ring'], ['Pacifism', 'aura'], ['Island', 'island']] as const) game.put(2, name, id, 'handCards')
      game.put(1, 'Grizzly Bears', 'mine', 'handCards')
      castAndResolve(game, 'Tempting Wurm', 'wurm'); drain(game, ['giant,ring,island'])
      expect(game.ids(game.seats[1].battlefieldCards).sort()).toEqual(['giant', 'island', 'ring'])
      expect(game.ids(game.seats[1].handCards)).toEqual(['aura'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['mine'])
      // Choosing none puts nothing onto the battlefield.
      const none = table(cards)
      none.put(2, 'Hill Giant', 'giant', 'handCards')
      castAndResolve(none, 'Tempting Wurm', 'wurm'); drain(none, [''])
      expect(none.seats[1].battlefieldCards.length).toBe(0)
    })

    it('Regal Behemoth makes you the monarch and adds an additional mana when you tap a land while you are the monarch', () => {
      const game = table(cards)
      for (const id of ['forest', 'forest-2']) { const land = game.put(1, 'Forest', id); land.landRulesDefinition = getCardLandRulesDefinition(land) }
      game.put(1, 'Regal Behemoth', 'behemoth')
      const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.seats[0].manaCounters = { ...empty }
      // Not the monarch yet: tapping a land adds only its own mana.
      const tap = (id: string) => {
        const tapped: any = activateManaAbility(game.seats, game.state, 1, id)
        expect(tapped.ok, tapped.error).toBe(true)
        game.trigger(tapped.events ?? [])
      }
      tap('forest')
      expect(game.state.stack.length).toBe(0)
      drain(game)
      expect(game.seats[0].manaCounters.green).toBe(1)
      game.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      castAndResolve(game, 'Regal Behemoth', 'behemoth-2'); drain(game)
      game.seats[0].manaCounters = { ...empty }
      expect(game.state.monarchSeatId).toBe(1)
      tap('forest-2')
      // Two Regal Behemoths on the table: each adds one additional mana of a color you choose.
      expect(game.state.stack.length).toBe(2)
      drain(game, ['U', 'U'])
      expect(game.seats[0].manaCounters.green).toBe(1)
      expect(game.seats[0].manaCounters.blue).toBe(2)
    })

    it('Reflector Mage returns an opponent\'s creature, whose owner can\'t cast spells with that name until your next turn', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      castAndResolve(game, 'Reflector Mage', 'mage'); drain(game, ['giant'])
      expect(game.ids(game.seats[1].handCards)).toEqual(['giant'])
      // The owner can't cast a Hill Giant, but can cast another card; you can still cast a Hill Giant.
      game.state.activeSeatId = 2
      const blocked = game.cast(2, 'Hill Giant', 'giant-2')
      expect(blocked.ok).toBe(false)
      expect(blocked.error).toMatch(/prevents you from casting/i)
      const other = game.cast(2, 'Grizzly Bears', 'bears-2')
      expect(other.ok, other.error).toBe(true)
      game.resolve()
      game.state.activeSeatId = 1
      const mine = game.cast(1, 'Hill Giant', 'giant-3')
      expect(mine.ok, mine.error).toBe(true)
      // With no opposing creature to target, nothing is returned.
      const none = table(cards)
      none.put(1, 'Grizzly Bears', 'mine')
      castAndResolve(none, 'Reflector Mage', 'mage'); drain(none)
      expect(none.onBattlefield(1, 'mine')).toBeTruthy()
    })
  })
})

describe("c30f-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C30F: authored creatures with enter triggers (destruction, a library search), played through the rules engine.
  const NAMES = ['Dream Seizer', 'Soul of Emancipation', 'Mwonvuli Beast Tracker', 'Grizzly Bears', 'Hill Giant', 'Colossal Dreadmaw',
    'Island', 'Forest', 'Sol Ring']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order (a value, `a,b` for several, `` for none); a
  // library search takes the first candidate unless `picks` names one.
  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        // With no matching card the search fails to find (declined).
        const pick = searches.shift() ?? searching.pendingLandcycling.candidateCardIds[0] ?? null
        const found = resolveLandcycling(searching, pick, undefined, pick === null, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = choice.decision?.type === 'chooseObjects'
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const values = pick === '' ? [] : String(pick).split(',')
        const answered = game.answer(choice.chooserSeatId, multiple ? { values } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const castAndResolve = (game: any, name: string, id: string, choices?: any) => {
    const cast = game.cast(1, name, id, {}, choices)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const angels = (game: any, seatIndex: number) => game.seats[seatIndex].battlefieldCards.filter((card: any) => card.name === 'Angel')

  describe('C30F enter triggers', () => {
    it('Soul of Emancipation destroys up to three other nonland permanents, and each controller creates a 3/3 Angel', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Island', 'land'); game.put(2, 'Sol Ring', 'ring')
      castAndResolve(game, 'Soul of Emancipation', 'soul'); drain(game, ['giant,mine,ring'])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(1, 'mine')).toBeUndefined()
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
      expect(game.onBattlefield(2, 'land')).toBeTruthy()
      expect(game.onBattlefield(1, 'soul')).toBeTruthy()
      // Two of the permanents were the opponent's, one was yours.
      expect(angels(game, 1).length).toBe(2)
      expect(angels(game, 0).length).toBe(1)
      expect(game.view(angels(game, 1)[0]).power).toBe(3)
      // Choosing none destroys nothing.
      const none = table(cards)
      none.put(2, 'Hill Giant', 'giant')
      castAndResolve(none, 'Soul of Emancipation', 'soul'); drain(none, [''])
      expect(none.onBattlefield(2, 'giant')).toBeTruthy()
      expect(angels(none, 1).length + angels(none, 0).length).toBe(0)
    })

    it('Mwonvuli Beast Tracker puts a creature card with deathtouch, hexproof, reach or trample on top of your library', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'plain', 'mainDeck'); game.put(1, 'Colossal Dreadmaw', 'trampler', 'mainDeck'); game.put(1, 'Island', 'island', 'mainDeck')
      // The Beast Tracker itself has reach and hexproof but isn't in the library.
      castAndResolve(game, 'Mwonvuli Beast Tracker', 'tracker'); drain(game)
      expect(game.seats[0].mainDeck.at(-1).id).toBe('trampler')
      expect(game.seats[0].handCards.length).toBe(0)
      // No matching creature card: nothing is found.
      const none = table(cards)
      none.put(1, 'Grizzly Bears', 'plain', 'mainDeck')
      castAndResolve(none, 'Mwonvuli Beast Tracker', 'tracker'); drain(none)
      expect(none.seats[0].handCards.length).toBe(0)
    })

    it('Dream Seizer may blight 1, and if you do each opponent discards a card', () => {
      const game = table(cards)
      const giant = game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Island', 'held', 'handCards'); game.put(2, 'Forest', 'also', 'handCards')
      castAndResolve(game, 'Dream Seizer', 'seizer'); drain(game, ['yes', 'giant', 'held'])
      expect(game.view(giant).power).toBe(Number(cards.get('Hill Giant').power) - 1)
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['held'])
      expect(game.ids(game.seats[1].handCards)).toEqual(['also'])
      // Declining the blight: no counter and no discard.
      const declined = table(cards)
      const second = declined.put(1, 'Hill Giant', 'giant')
      declined.put(2, 'Island', 'held', 'handCards')
      castAndResolve(declined, 'Dream Seizer', 'seizer'); drain(declined, ['no'])
      expect(declined.view(second).power).toBe(Number(cards.get('Hill Giant').power))
      expect(declined.seats[1].graveyardCards.length).toBe(0)
    })
  })
})

describe("c31d-authored-creatures-combat-4", () => {
  const table = __imp_table_1
  const attack = __imp_attack_2
  const drain = __imp_drain_3
  const offered = __imp_offered_4
  // C31D: authored creatures with attack, damage and end step triggers, played through the rules engine.
  const NAMES = ['Wolverine, Claws Out', 'Lyra, Tolarian Archangel', 'Blighted Blackthorn', 'Bishop of Binding', 'Eivor, Wolf-Kissed',
    'Vulpine Harvester', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Clockwork Hydra', 'Think Twice', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Starts combat damage; a pending "assign as though unblocked" choice finishes it when answered.
  const startDamage = (game: any) => {
    runTo(game, 'combatDamage')
    const started: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(started.ok, started.error).toBe(true)
  }
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])

  describe('C31D attack and damage triggers', () => {
    it('Wolverine doubles the power of an attacking Mutant you control and can assign his damage as though unblocked', () => {
      const game = table(cards)
      const wolverine = game.put(1, 'Wolverine, Claws Out', 'wolverine')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'wolverine', 'bears')
      drain(game)
      expect(game.view(wolverine).power).toBe(base('Wolverine, Claws Out') * 2)
      expect(game.view(bears).power).toBe(base('Grizzly Bears'))
      runTo(game, 'declareBlockers')
      block(game, 'giant', 'wolverine')
      pass(game, 1)
      pass(game, 2)
      startDamage(game)
      // Its controller chooses: Wolverine's damage reaches the player although the Giant blocks.
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
      drain(game, ['yes'])
      // Wolverine's doubled power plus the unblocked Grizzly Bears.
      expect(game.seats[1].lifeTotal).toBe(20 - base('Wolverine, Claws Out') * 2 - base('Grizzly Bears'))
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(0)
      // Declined, the damage goes to the blocker.
      const declined = table(cards)
      declined.put(1, 'Wolverine, Claws Out', 'wolverine')
      declined.put(2, 'Hill Giant', 'giant')
      attack(declined, 'wolverine')
      drain(declined)
      runTo(declined, 'declareBlockers')
      block(declined, 'giant', 'wolverine')
      pass(declined, 1)
      pass(declined, 2)
      startDamage(declined)
      drain(declined, ['no'])
      expect(declined.seats[1].lifeTotal).toBe(20)
      expect(declined.ids(declined.seats[1].graveyardCards)).toContain('giant')
      // A non-Mutant attacking alone doesn't trigger.
      const solo = table(cards)
      solo.put(1, 'Wolverine, Claws Out', 'wolverine')
      solo.put(1, 'Grizzly Bears', 'bears')
      attack(solo, 'bears')
      expect(solo.state.stack.length).toBe(0)
    })

    it('Eivor mills that many cards and may put a land card from among them onto the battlefield', () => {
      const game = table(cards)
      game.put(1, 'Eivor, Wolf-Kissed', 'eivor')
      for (let index = 0; index < 6; index += 1) game.put(1, 'Island', `extra-${index}`, 'mainDeck')
      const library = game.seats[0].mainDeck.length
      attack(game, 'eivor')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game, [''])
      expect(game.seats[1].lifeTotal).toBe(20 - base('Eivor, Wolf-Kissed'))
      expect(game.seats[0].mainDeck.length).toBe(library - base('Eivor, Wolf-Kissed'))
      expect(game.seats[0].graveyardCards.length).toBe(base('Eivor, Wolf-Kissed'))
      // Taking a land from among the milled cards.
      const land = table(cards)
      land.put(1, 'Eivor, Wolf-Kissed', 'eivor')
      for (let index = 0; index < 6; index += 1) land.put(1, 'Island', `extra-${index}`, 'mainDeck')
      attack(land, 'eivor')
      drain(land)
      finishBlocks(land)
      dealCombatDamage(land)
      land.resolve()
      const options = offered(land)
      expect(options.length).toBeGreaterThan(0)
      drain(land, [options[0]])
      expect(land.seats[0].battlefieldCards.filter((card: any) => card.name === 'Island').length).toBe(1)
      expect(land.seats[0].graveyardCards.length).toBe(base('Eivor, Wolf-Kissed') - 1)
    })

    it('Vulpine Harvester returns an artifact card with mana value up to the attacking Phyrexians\' power', () => {
      const game = table(cards)
      game.put(1, 'Vulpine Harvester', 'harvester')
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.put(1, 'Clockwork Hydra', 'hydra', 'graveyardCards')
      attack(game, 'harvester')
      drain(game, ['ring'])
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('ring')
      // Mana value 5 is more than the Fox's power of 3: it stays in the graveyard.
      const big = table(cards)
      big.put(1, 'Vulpine Harvester', 'harvester')
      big.put(1, 'Clockwork Hydra', 'hydra', 'graveyardCards')
      attack(big, 'harvester')
      drain(big, ['hydra'])
      expect(big.ids(big.seats[0].graveyardCards)).toContain('hydra')
      expect(big.ids(big.seats[0].battlefieldCards)).not.toContain('hydra')
      // Attacking with a non-Phyrexian doesn't trigger.
      const other = table(cards)
      other.put(1, 'Vulpine Harvester', 'harvester')
      other.put(1, 'Grizzly Bears', 'bears')
      other.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      attack(other, 'bears')
      expect(other.state.stack.length).toBe(0)
    })
  })

  describe('C31D enter and attack triggers with counters and exile', () => {
    it('Blighted Blackthorn may put two -1/-1 counters on a creature you control to draw a card and lose 1 life', () => {
      const game = table(cards)
      const cast = game.cast(1, 'Blighted Blackthorn', 'thorn')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      drain(game, ['thorn'])
      const thorn = game.onBattlefield(1, 'thorn')
      expect(game.view(thorn).power).toBe(base('Blighted Blackthorn') - 2)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(19)
      // Declined when attacking: nothing happens.
      const declined = table(cards)
      const unharmed = declined.put(1, 'Blighted Blackthorn', 'thorn')
      attack(declined, 'thorn')
      drain(declined, [''])
      expect(game.view(unharmed).power).toBe(base('Blighted Blackthorn'))
      expect(declined.seats[0].handCards.length).toBe(0)
      expect(declined.seats[0].lifeTotal).toBe(20)
      // Accepted when attacking, on another creature.
      const other = table(cards)
      other.put(1, 'Blighted Blackthorn', 'thorn')
      const giant = other.put(1, 'Hill Giant', 'giant')
      attack(other, 'thorn')
      drain(other, ['giant'])
      expect(other.view(giant).power).toBe(base('Hill Giant') - 2)
      expect(other.seats[0].handCards.length).toBe(1)
    })

    it('Bishop of Binding exiles an opposing creature until it leaves and pumps a Vampire by the exiled card\'s power', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast(1, 'Bishop of Binding', 'bishop')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      drain(game, ['giant'])
      expect(game.ids(game.seats[1].exileCards)).toContain('giant')
      const bishop = game.onBattlefield(1, 'bishop')
      ready(game, 'bishop')
      attack(game, 'bishop')
      drain(game, ['bishop'])
      expect(game.view(bishop).power).toBe(base('Bishop of Binding') + base('Hill Giant'))
      expect(game.view(bishop).toughness).toBe(base('Bishop of Binding', 'toughness') + base('Hill Giant'))
      // The Giant comes back when the Bishop leaves the battlefield.
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'bishop'), {}, events)
      game.trigger(events)
      drain(game)
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('giant')
    })
  })

  describe('C31D Lyra', () => {
    const draws = (game: any, count: number) => {
      for (let index = 0; index < count; index += 1) {
        const cast = game.cast(1, 'Think Twice', `draw-${index}`)
        expect(cast.ok, cast.error).toBe(true)
        drain(game)
      }
    }
    it('creates a 3/3 flying Angel at an end step only if you have drawn three or more cards this turn', () => {
      const game = table(cards)
      game.put(1, 'Lyra, Tolarian Archangel', 'lyra')
      draws(game, 3)
      advance(game, 'postcombatMain')
      drain(game)
      const angel = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Angel')
      expect(angel).toBeTruthy()
      expect(game.view(angel).power).toBe(3)
      expect(game.view(angel).keywords).toContain('Flying')
      const few = table(cards)
      few.put(1, 'Lyra, Tolarian Archangel', 'lyra')
      draws(few, 2)
      advance(few, 'postcombatMain')
      drain(few)
      expect(few.seats[0].battlefieldCards.some((card: any) => card.name === 'Angel')).toBe(false)
    })

    it('draws two cards for combat damage to a player only after {3}{U}{U}', () => {
      const run = (activate: boolean) => {
        const game = table(cards)
        game.put(1, 'Lyra, Tolarian Archangel', 'lyra')
        if (activate) {
          const activated = game.activate('lyra')
          expect(activated.ok, activated.error).toBe(true)
          game.resolve()
        }
        attack(game, 'lyra')
        drain(game)
        finishBlocks(game)
        dealCombatDamage(game)
        drain(game)
        return game
      }
      expect(run(true).seats[0].handCards.length).toBe(2)
      expect(run(false).seats[0].handCards.length).toBe(0)
    })
  })
})

describe("c31e-authored-creatures-combat-5", () => {
  const table = __imp_table_1
  const attack = __imp_attack_2
  const drain = __imp_drain_3
  const offered = __imp_offered_4
  // C31E: authored creatures with mana, search and sacrifice triggers on attacks, blocks and damage, played through the rules engine.
  const NAMES = ['Photon, Mighty Marvel', 'Grand Warlord Radha', 'Rootwater Thief', 'Labyrinth Raptor', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  const empty = () => ({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 })

  describe('C31E mana triggers', () => {
    it('Photon adds that much mana of one color for combat damage to a player and keeps it through steps', () => {
      const game = table(cards)
      game.put(1, 'Photon, Mighty Marvel', 'photon')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'photon')
      drain(game)
      finishBlocks(game)
      game.seats[0].manaCounters = empty()
      expect(game.seats[0].manaCounters.green).toBe(0)
      dealCombatDamage(game)
      game.resolve()
      expect(offered(game)).toEqual(['W', 'U', 'B', 'R', 'G'])
      drain(game, ['G'])
      expect(game.seats[1].lifeTotal).toBe(20 - base('Photon, Mighty Marvel'))
      expect(game.seats[0].manaCounters.green).toBe(base('Photon, Mighty Marvel'))
      // The mana stays as the steps and phases end.
      runTo(game, 'endOfCombat')
      pass(game, 1)
      pass(game, 2)
      expect(game.state.step).not.toBe('combatDamage')
      expect(game.seats[0].manaCounters.green).toBe(base('Photon, Mighty Marvel'))
    })

    it('Grand Warlord Radha adds mana for the attacking creatures in any combination of {R} and {G}', () => {
      const game = table(cards)
      game.put(1, 'Grand Warlord Radha', 'radha')
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = empty()
      game.put(1, 'Hill Giant', 'idle')
      attack(game, 'radha', 'bears')
      drain(game, ['1'])
      // Two creatures attack: one {R} chosen, the other mana is {G}.
      expect(game.seats[0].manaCounters.red).toBe(1)
      expect(game.seats[0].manaCounters.green).toBe(1)
      const all = table(cards)
      all.put(1, 'Grand Warlord Radha', 'radha')
      all.seats[0].manaCounters = empty()
      attack(all, 'radha')
      drain(all, ['0'])
      expect(all.seats[0].manaCounters.red).toBe(0)
      expect(all.seats[0].manaCounters.green).toBe(1)
      // Creatures of the opponent attacking don't trigger it.
      const other = table(cards)
      other.put(1, 'Grand Warlord Radha', 'radha')
      other.put(2, 'Grizzly Bears', 'bears')
      other.seats[0].manaCounters = empty()
      attackAs(other, 2, 'bears')
      expect(other.state.stack.length).toBe(0)
      expect(other.seats[0].manaCounters.red + other.seats[0].manaCounters.green).toBe(0)
    })
  })

  describe('C31E damage and blocked triggers', () => {
    it('Rootwater Thief may pay {2} to exile a card from that player\'s library, and gains flying for {U}', () => {
      const game = table(cards)
      game.put(1, 'Rootwater Thief', 'thief')
      attack(game, 'thief')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      game.resolve()
      game.seats[0].manaCounters.colorless = 2
      const library = game.seats[1].mainDeck.length
      const choices = offered(game)
      expect(choices).toEqual(['pay', 'decline'].filter((entry) => choices.includes(entry)))
      drain(game, ['pay', game.seats[1].mainDeck[0].id])
      expect(game.seats[1].mainDeck.length).toBe(library - 1)
      expect(game.seats[1].exileCards.length).toBe(1)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      // Declined: the library is untouched.
      const declined = table(cards)
      declined.put(1, 'Rootwater Thief', 'thief')
      attack(declined, 'thief')
      drain(declined)
      finishBlocks(declined)
      dealCombatDamage(declined)
      drain(declined, ['decline'])
      expect(declined.seats[1].mainDeck.length).toBe(4)
      // {U}: flying until end of turn.
      const flying = table(cards)
      const thief = flying.put(1, 'Rootwater Thief', 'thief')
      expect(flying.view(thief).keywords).not.toContain('Flying')
      const activated = flying.activate('thief')
      expect(activated.ok, activated.error).toBe(true)
      flying.resolve()
      expect(flying.view(thief).keywords).toContain('Flying')
    })

    it('Labyrinth Raptor makes the defender sacrifice a creature blocking a creature with menace, and pumps menace creatures', () => {
      const game = table(cards)
      const raptor = game.put(1, 'Labyrinth Raptor', 'raptor')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      attack(game, 'raptor')
      drain(game)
      runTo(game, 'declareBlockers')
      block(game, 'giant', 'raptor')
      block(game, 'bears', 'raptor')
      pass(game, 1)
      pass(game, 2)
      // The defending player chooses which blocker to sacrifice.
      expect(game.state.stack.length + (game.state.pendingKeywordChoice ? 1 : 0)).toBeGreaterThan(0)
      game.resolve()
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(2)
      expect(offered(game).sort()).toEqual(['bears', 'giant'])
      drain(game, ['bears'])
      expect(game.ids(game.seats[1].graveyardCards)).toContain('bears')
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('giant')
      // {B}{R}: creatures you control with menace get +1/+0.
      game.seats[0].manaCounters = { ...empty(), black: 1, red: 1 }
      const activated = game.activate('raptor')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.view(raptor).power).toBe(base('Labyrinth Raptor') + 1)
    })
  })
})

describe("c31f-authored-creatures-combat-6", () => {
  const castSpell = __imp_castSpell_5
  const table = __imp_table_1
  const attack = __imp_attack_2
  const drain = __imp_drain_3
  const offered = __imp_offered_4
  // C31F: authored creatures with free-cast and blocked triggers, played through the rules engine.
  const NAMES = ['Diviner of Mist', 'Epistolary Librarian', 'She-Hulk, Wallbreaker', 'Wolverine, Claws Out', 'Grizzly Bears', 'Hill Giant',
    'Think Twice', 'Lightning Bolt', 'Craw Wurm', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Casts an offered card for free through the cast action, as the offer asks.
  const castOffered = (game: any, id: string) => {
    const card = [...game.seats[0].handCards, ...game.seats[0].graveyardCards].find((entry: any) => entry.id === id)
    const cast: any = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
  }
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])

  describe('C31F attack triggers that cast spells for free', () => {
    it('Epistolary Librarian casts a spell from hand with mana value up to the number of attackers for free', () => {
      const game = table(cards)
      game.put(1, 'Epistolary Librarian', 'librarian')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Think Twice', 'spell', 'handCards')
      game.put(1, 'Craw Wurm', 'wurm', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      attack(game, 'librarian', 'bears')
      game.resolve()
      // Two attackers: only the mana value 2 spell (not the 6) can be cast for free.
      expect(game.state.pendingKeywordChoice.decision.type).toBe('castOffer')
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)
      expect(options).toEqual(['spell'])
      castOffered(game, 'spell')
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('spell')
      expect(game.ids(game.seats[0].handCards)).toContain('wurm')
      // Think Twice drew a card.
      expect(game.seats[0].handCards.length).toBe(2)
      expect(game.seats[0].mainDeck.length).toBe(3)
      // Attacking alone: a mana value 2 spell is too expensive, nothing is cast.
      const alone = table(cards)
      alone.put(1, 'Epistolary Librarian', 'librarian')
      alone.put(1, 'Think Twice', 'spell', 'handCards')
      attack(alone, 'librarian')
      drain(alone)
      expect(alone.ids(alone.seats[0].handCards)).toEqual(['spell'])
    })

    it('Diviner of Mist mills four cards and may cast an instant or sorcery with mana value 4 or less from the graveyard for free', () => {
      const game = table(cards)
      game.put(1, 'Diviner of Mist', 'diviner')
      game.put(1, 'Think Twice', 'spell', 'graveyardCards')
      game.put(1, 'Craw Wurm', 'wurm', 'graveyardCards')
      for (let index = 0; index < 6; index += 1) game.put(1, 'Island', `extra-${index}`, 'mainDeck')
      attack(game, 'diviner')
      game.resolve()
      // Four cards are milled from the ten.
      expect(game.seats[0].mainDeck.length).toBe(6)
      // The creature card is not offered.
      expect(game.state.pendingKeywordChoice.decision.type).toBe('castOffer')
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['spell'])
      castOffered(game, 'spell')
      drain(game)
      // Cast for free from the graveyard, it is exiled instead of going back to the graveyard.
      expect(game.ids(game.seats[0].exileCards)).toContain('spell')
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('spell')
      // Think Twice resolved: a card was drawn.
      expect(game.seats[0].handCards.length).toBe(1)
      // An instant with mana value 5 or more would not be offered.
      const none = table(cards)
      none.put(1, 'Diviner of Mist', 'diviner')
      none.put(1, 'Craw Wurm', 'wurm', 'graveyardCards')
      attack(none, 'diviner')
      drain(none)
      expect(none.state.pendingKeywordChoice ?? null).toBeNull()
      expect(none.seats[0].mainDeck.length).toBe(0)
      expect(none.seats[0].graveyardCards.length).toBe(5)
    })
  })

  describe('C31F She-Hulk', () => {
    it('gives other Heroes trample and counters a blocked Hero for each blocker', () => {
      const game = table(cards)
      const shehulk = game.put(1, 'She-Hulk, Wallbreaker', 'shehulk')
      const wolverine = game.put(1, 'Wolverine, Claws Out', 'wolverine')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.view(wolverine).keywords).toContain('Trample')
      // She-Hulk has trample herself, but not through her own static ability.
      expect(game.view(shehulk).keywords).toContain('Trample')
      attack(game, 'wolverine')
      drain(game)
      runTo(game, 'declareBlockers')
      block(game, 'giant', 'wolverine')
      block(game, 'bears', 'wolverine')
      pass(game, 1)
      pass(game, 2)
      drain(game)
      expect(wolverine.plusOneCounters).toBe(2)
      // Not blocked: no counters.
      const unblocked = table(cards)
      unblocked.put(1, 'She-Hulk, Wallbreaker', 'shehulk')
      const free = unblocked.put(1, 'Wolverine, Claws Out', 'wolverine')
      attack(unblocked, 'wolverine')
      drain(unblocked)
      runTo(unblocked, 'declareBlockers')
      pass(unblocked, 1)
      pass(unblocked, 2)
      drain(unblocked)
      expect(free.plusOneCounters ?? 0).toBe(0)
      // Without She-Hulk a Hero has no trample.
      const alone = table(cards)
      const plain = alone.put(1, 'Wolverine, Claws Out', 'wolverine')
      expect(alone.view(plain).keywords).not.toContain('Trample')
      expect(base('She-Hulk, Wallbreaker')).toBeGreaterThan(0)
    })
  })
})
