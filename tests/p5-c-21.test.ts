// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, advanceTurnWithCombat, declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { activateLandAbility, performStateBasedActions, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { cycleCard } from '../server/rules-stack.mjs'
import { applyReplacementEffects } from '../server/rules-state.mjs'
import { table as makeTable } from './support/c3-table'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("c26a-authored-enchantments", () => {
  // C26A: authored Auras (face form, AS3): attached counts, damage triggers, damage prevention, a granted trigger, conditional shroud, an untap grant.
  let cards: Map<string, any>
  const NAMES = ["Auramancer's Guise", 'Alpha Status', 'Armadillo Cloak', 'Spiteful Shadows', 'Ghostly Possession', 'Ghostly Touch', 'Spectral Cloak',
    'Urban Burgeoning', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Sol Ring']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const keywords = (game: any, id: string) => game.view(find(game, id)).keywords
  const aura = (game: any, seatId: number, name: string, host: string, id = `aura-${name}-${host}`) => {
    const card = game.put(seatId, name, id)
    card.attachedToCardId = host
    return card
  }
  const drain = (game: any, answer = 'yes') => {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) game.answer(choice.chooserSeatId, { value: answer })
      else game.resolve()
    }
  }
  const dealt = (game: any, sourceCardId: string, spec: any, amount = 3) => {
    const events: any[] = []
    dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: 2 }, { sourceCardId, ...spec }, events, () => amount)
    return events
  }

  describe('C26A casting', () => {
    it('casts each Aura on a legal permanent for its mana cost and refuses an illegal one', () => {
      const costs: Record<string, any> = { "Auramancer's Guise": { blue: 2, colorless: 2 }, 'Alpha Status': { green: 1, colorless: 2 },
        'Armadillo Cloak': { green: 1, white: 1, colorless: 1 }, 'Spiteful Shadows': { black: 1, colorless: 1 },
        'Ghostly Possession': { white: 1, colorless: 2 }, 'Ghostly Touch': { blue: 1, colorless: 1 }, 'Spectral Cloak': { blue: 2 }, 'Urban Burgeoning': { green: 1 } }
      for (const [name, cost] of Object.entries(costs)) {
        const game = table()
        const land = name === 'Urban Burgeoning'
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(1, 'Island', 'island')
        const wrong = game.cast(1, name, 'bad', { targetCardId: land ? 'bears' : 'island' })
        expect(wrong.ok, name).toBe(false)
        const before = structuredClone(game.seats[0].manaCounters)
        const result = game.cast(1, name, 'aura', { targetCardId: land ? 'island' : 'bears' })
        expect(result.ok, `${name}: ${result.error}`).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
        game.resolve()
        expect(find(game, 'aura')?.attachedToCardId, name).toBe(land ? 'island' : 'bears')
      }
    })
  })

  describe("C26A Auramancer's Guise", () => {
    it('gives +2/+2 for each Aura attached to the enchanted creature and vigilance', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'other')
      aura(game, 1, "Auramancer's Guise", 'bears')
      expect(stats(game, 'bears')).toEqual([4, 4])
      expect(keywords(game, 'bears')).toContain('Vigilance')
      aura(game, 2, 'Spectral Cloak', 'bears')
      expect(stats(game, 'bears')).toEqual([6, 6])
      aura(game, 1, 'Spectral Cloak', 'other')
      expect(stats(game, 'bears')).toEqual([6, 6])
      expect(stats(game, 'other')).toEqual([3, 3])
    })
  })

  describe('C26A Alpha Status', () => {
    it('gives +2/+2 for each other creature on the battlefield sharing a creature type, whoever controls it', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Alpha Status', 'bears')
      expect(stats(game, 'bears')).toEqual([2, 2])
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Island', 'land')
      expect(stats(game, 'bears')).toEqual([4, 4])
      game.put(1, 'Grizzly Bears', 'mine')
      expect(stats(game, 'bears')).toEqual([6, 6])
    })
  })

  describe('C26A Armadillo Cloak', () => {
    it('gives +2/+2 and trample and gains its controller life equal to the damage the enchanted creature deals', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'host')
      game.put(1, 'Grizzly Bears', 'other')
      aura(game, 1, 'Armadillo Cloak', 'host')
      expect(stats(game, 'host')).toEqual([5, 5])
      expect(keywords(game, 'host')).toContain('Trample')
      game.trigger(dealt(game, 'other', { targetSeatId: 2 }, 2))
      expect(game.state.stack).toHaveLength(0)
      game.trigger(dealt(game, 'host', { targetSeatId: 1 }, 4))
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20 - 4 + 4)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
  })

  describe('C26A Spiteful Shadows', () => {
    it('deals the damage dealt to the enchanted creature to its controller, not for another creature', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'host')
      game.put(2, 'Grizzly Bears', 'other')
      game.put(1, 'Serra Angel', 'src')
      aura(game, 1, 'Spiteful Shadows', 'host')
      game.trigger(dealt(game, 'src', { targetCardId: 'other' }, 1))
      expect(game.state.stack).toHaveLength(0)
      game.trigger(dealt(game, 'src', { targetCardId: 'host' }, 2))
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('C26A Ghostly Possession', () => {
    const amountAfter = (game: any, sourceCardId: string, targetCardId: string, combatDamage: boolean) => (applyReplacementEffects(game.seats, game.state,
      { type: 'damage', sourceCardId, sourceControllerSeatId: 2, targetCardId, amount: 3, combatDamage, sourceIsCreature: true, sourceColors: [] }) as any).event.amount
    it('gives flying and prevents combat damage dealt to and by the enchanted creature, but not other damage', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'host')
      game.put(2, 'Hill Giant', 'src')
      game.put(2, 'Grizzly Bears', 'victim')
      aura(game, 1, 'Ghostly Possession', 'host')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(keywords(game, 'host')).toContain('Flying')
      expect(amountAfter(game, 'src', 'host', true)).toBe(0)
      expect(amountAfter(game, 'host', 'victim', true)).toBe(0)
      expect(amountAfter(game, 'src', 'host', false)).toBe(3)
      expect(amountAfter(game, 'host', 'victim', false)).toBe(3)
      expect(amountAfter(game, 'src', 'victim', true)).toBe(3)
    })
  })

  describe('C26A Ghostly Touch', () => {
    // Answers each pending choice: the target (the Island), the "may" (yes or no) and the tap/untap mode (by label).
    const attackWith = (mode: string, may = 'yes', attacker = 'host') => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'host')
      game.put(1, 'Hill Giant', 'other')
      const land = game.put(2, 'Island', 'land')
      land.rotation = mode === 'Untap' ? 90 : 0
      aura(game, 1, 'Ghostly Touch', 'host')
      game.trigger([{ type: 'creature-attacks', cardId: attacker, seatId: 1, defenderSeatId: 2 }])
      for (let guard = 0; guard < 10 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        const labels = (choice.decision?.options ?? []).map((option: any) => option.label)
        const value = options.includes('land') ? 'land' : labels.includes(mode) ? options[labels.indexOf(mode)] : may
        game.answer(choice.chooserSeatId, { value })
      }
      return land
    }
    it('taps a target permanent when the enchanted creature attacks', () => {
      expect(attackWith('Tap').rotation).toBe(90)
    })
    it('untaps a target permanent when the enchanted creature attacks', () => {
      expect(attackWith('Untap').rotation).toBe(0)
    })
    it('does nothing when the controller declines, and does not trigger for another attacking creature', () => {
      expect(attackWith('Tap', 'no').rotation).toBe(0)
      const game = table()
      game.put(1, 'Grizzly Bears', 'host')
      game.put(1, 'Hill Giant', 'other')
      aura(game, 1, 'Ghostly Touch', 'host')
      game.trigger([{ type: 'creature-attacks', cardId: 'other', seatId: 1, defenderSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('C26A Spectral Cloak', () => {
    it('gives shroud only while the enchanted creature is untapped', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Spectral Cloak', 'bears')
      expect(keywords(game, 'bears')).toContain('Shroud')
      bears.rotation = 90
      expect(keywords(game, 'bears')).not.toContain('Shroud')
      bears.rotation = 0
      expect(keywords(game, 'bears')).toContain('Shroud')
    })
  })

  describe('C26A Urban Burgeoning', () => {
    it("untaps the enchanted land during each other player's untap step, not a land without the Aura", () => {
      const game = table()
      const enchanted = game.put(1, 'Forest', 'forest')
      const plain = game.put(1, 'Island', 'island')
      enchanted.rotation = 90
      plain.rotation = 90
      aura(game, 1, 'Urban Burgeoning', 'forest')
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      game.state.step = 'end'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const next = advanceTurnWithCombat(game.seats, game.state) as any
      expect(next.activeSeatId).toBe(2)
      expect(enchanted.rotation).toBe(0)
      expect(plain.rotation).toBe(90)
    })
  })

  const NAMES_2 = ['Frozen in Ice', 'Primal Order', 'Mark of Eviction', 'Face of Divinity', 'Snow Devil', 'Vicious Shadows', 'Snow-Covered Island',
    'Wall of Omens', 'Mountain', 'Swamp']
  let cards2: Map<string, any>
  beforeAll(async () => { cards2 = await loadCommanderCardMap(NAMES_2) })
  const table2 = () => makeTable(new Map([...cards, ...cards2]))

  // Moves the game one real step on (untap to upkeep, postcombat main to end step): the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }

  describe('C26A Frozen in Ice', () => {
    const untapStepOf = (game: any, activeSeatId: number) => {
      game.state.activeSeatId = activeSeatId === 1 ? 2 : 1
      game.state.prioritySeatId = game.state.activeSeatId
      game.state.step = 'end'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((advanceTurnWithCombat(game.seats, game.state) as any).activeSeatId).toBe(activeSeatId)
    }
    it("taps the enchanted creature as it enters, takes its abilities and keeps it tapped through its controller's untap step", () => {
      const game = table2()
      const angel = game.put(2, 'Serra Angel', 'angel')
      expect(game.cast(1, 'Frozen in Ice', 'ice', { targetCardId: 'angel' }).ok).toBe(true)
      game.resolve()
      drain(game)
      expect(angel.rotation).toBe(90)
      expect(keywords(game, 'angel')).not.toContain('Flying')
      expect(keywords(game, 'angel')).not.toContain('Vigilance')
      untapStepOf(game, 2)
      expect(angel.rotation).toBe(90)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'ice')
      untapStepOf(game, 2)
      expect(angel.rotation).toBe(0)
      expect(keywords(game, 'angel')).toContain('Flying')
    })
  })

  describe('C26A Primal Order', () => {
    it('deals each player at their upkeep damage equal to their nonbasic lands, basic lands not counted', () => {
      const game = table2()
      game.put(1, 'Primal Order', 'po')
      game.put(2, 'Mountain', 'basic')
      game.put(2, 'Snow-Covered Island', 'snow')
      game.put(2, 'Sol Ring', 'ring')
      const nonbasic = game.put(2, 'Wall of Omens', 'wall')
      nonbasic.type_line = 'Land'
      nextStep(game, 'untap', 2)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(20 - 1 - 0)
      nextStep(game, 'untap', 1)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('C26A Mark of Eviction', () => {
    it("returns the enchanted creature and every Aura attached to it to their owners' hands at your upkeep, and no other permanent", () => {
      const game = table2()
      game.put(2, 'Grizzly Bears', 'host')
      game.put(2, 'Hill Giant', 'other')
      aura(game, 1, 'Mark of Eviction', 'host', 'mark')
      aura(game, 2, 'Spectral Cloak', 'host', 'cloak')
      aura(game, 1, 'Spectral Cloak', 'other', 'other-cloak')
      nextStep(game, 'untap', 1)
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      expect(game.ids(game.seats[1].handCards).sort()).toEqual(['cloak', 'host'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['mark'])
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['other'])
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['other-cloak'])
    })
    it("does not trigger at another player's upkeep", () => {
      const game = table2()
      game.put(2, 'Grizzly Bears', 'host')
      aura(game, 1, 'Mark of Eviction', 'host', 'mark')
      nextStep(game, 'untap', 2)
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('C26A Face of Divinity', () => {
    it('gives +2/+2, and first strike and lifelink only while another Aura is attached', () => {
      const game = table2()
      game.put(1, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Face of Divinity', 'bears')
      expect(stats(game, 'bears')).toEqual([4, 4])
      expect(keywords(game, 'bears')).not.toContain('First Strike')
      expect(keywords(game, 'bears')).not.toContain('Lifelink')
      aura(game, 2, 'Spectral Cloak', 'bears')
      expect(keywords(game, 'bears')).toEqual(expect.arrayContaining(['First Strike', 'Lifelink']))
    })
  })

  describe('C26A Snow Devil', () => {
    it('gives flying, and first strike only while blocking and you control a snow land', () => {
      const game = table2()
      game.put(1, 'Hill Giant', 'giant')
      aura(game, 1, 'Snow Devil', 'giant')
      expect(keywords(game, 'giant')).toContain('Flying')
      game.state.blockers = [{ cardId: 'giant', attackerId: 'x' }]
      expect(keywords(game, 'giant')).not.toContain('First Strike')
      game.put(2, 'Snow-Covered Island', 'their-snow')
      expect(keywords(game, 'giant')).not.toContain('First Strike')
      game.put(1, 'Island', 'plain')
      expect(keywords(game, 'giant')).not.toContain('First Strike')
      game.put(1, 'Snow-Covered Island', 'snow')
      expect(keywords(game, 'giant')).toContain('First Strike')
      game.state.blockers = []
      expect(keywords(game, 'giant')).not.toContain('First Strike')
    })
  })

  describe('C26A Vicious Shadows', () => {
    const dies = (game: any, id: string) => game.trigger([{ type: 'creature-died', cardId: id, seatId: 1, ownerSeatId: 1, destination: 'graveyard' }])
    const resolveChoosing = (game: any, targetSeat: number, may: string) => {
      for (let guard = 0; guard < 10 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = (choice.decision?.options ?? []).map((option: any) => String(option.value))
        game.answer(choice.chooserSeatId, { value: options.includes(String(targetSeat)) ? targetSeat : may })
      }
    }
    it('deals damage equal to the cards in the target player\'s hand when a creature dies, if you choose to', () => {
      const game = table2()
      game.put(1, 'Vicious Shadows', 'vs')
      for (let i = 0; i < 3; i += 1) game.put(2, 'Island', `hand-${i}`, 'handCards')
      dies(game, 'gone')
      resolveChoosing(game, 2, 'yes')
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('does nothing when you decline', () => {
      const game = table2()
      game.put(1, 'Vicious Shadows', 'vs')
      for (let i = 0; i < 3; i += 1) game.put(2, 'Island', `hand-${i}`, 'handCards')
      dies(game, 'gone')
      resolveChoosing(game, 2, 'no')
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("c26b-authored-enchantments", () => {
  // C26B: authored enchantments (face form, AS3): per-player step damage, upkeep copy, control Auras, a creature-entering mana trigger, attack pumps, type-changing statics.
  let cards: Map<string, any>
  const NAMES = ['Extravagant Replication', 'Storm World', 'Citadel of Pain', 'Sanctum of Calm Waters', 'Domestication', 'Crystallization', "Maze's Mantle",
    'Life and Limb', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Sol Ring', 'Plains',
    'Llanowar Elves', 'Birds of Paradise', 'Saproling Migration', 'Elvish Warrior', 'Wirewood Elf', 'Goblin Piker', 'Shrine of Burning Rage', 'Sanctum of Tranquil Light',
    'Blightbelly Rat', 'Armadillo Cloak', 'Spirit Link', 'Howl of the Hunt', 'Talons of Falkenrath', "Patriarch's Desire", 'Insubordination', 'Dega Sanctuary', 'Goblin Shrine', 'Vampire Nighthawk', 'Mountain']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const keywords = (game: any, id: string) => game.view(find(game, id)).keywords
  const aura = (game: any, seatId: number, name: string, host: string, id = `aura-${name}-${host}`) => {
    const card = game.put(seatId, name, id)
    card.attachedToCardId = host
    return card
  }
  const drain = (game: any, answer = 'yes') => {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        // A yes/no answer, or the first listed option (a card to discard, a target).
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        game.answer(choice.chooserSeatId, { value: options.length && !options.includes(answer) ? options[0] : answer })
      } else game.resolve()
    }
  }
  // Moves the game one real step on (untap to upkeep, postcombat main to end step, ...): the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }

  describe('C26B casting', () => {
    it('casts each card for its mana cost', () => {
      const plain: Array<[string, any]> = [['Extravagant Replication', { blue: 2, colorless: 4 }], ['Storm World', { red: 1 }], ['Citadel of Pain', { red: 1, colorless: 2 }],
        ['Sanctum of Calm Waters', { blue: 1, colorless: 3 }], ['Life and Limb', { green: 1, colorless: 3 }]]
      for (const [name, cost] of plain) {
        const game = table()
        const before = structuredClone(game.seats[0].manaCounters)
        const result = game.cast(1, name, 'card')
        expect(result?.ok, `${name}: ${result?.error}`).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
      for (const [name, cost] of [['Domestication', { blue: 2, colorless: 2 }], ['Crystallization', { white: 1 }], ["Maze's Mantle", { green: 1, colorless: 2 }]] as const) {
        const game = table()
        game.put(2, 'Grizzly Bears', 'bears')
        game.put(1, 'Island', 'island')
        expect(game.cast(1, name, 'bad', { targetCardId: 'island' }).ok, name).toBe(false)
        const result = game.cast(1, name, 'aura', { targetCardId: 'bears' }, name === 'Crystallization' ? { hybridManaPayments: ['green'] } : undefined)
        expect(result.ok, `${name}: ${result.error}`).toBe(true)
        game.resolve()
        drain(game)
        expect(find(game, 'aura')?.attachedToCardId, name).toBe('bears')
      }
    })
  })

  describe('C26B Extravagant Replication', () => {
    it("copies another target nonland permanent you control at your upkeep, not at an opponent's", () => {
      const game = table()
      game.put(1, 'Extravagant Replication', 'er')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Island', 'island')
      nextStep(game, 'untap', 2)
      expect(game.state.stack).toHaveLength(0)
      nextStep(game, 'untap', 1)
      expect(game.state.stack).toHaveLength(1)
      const choice = game.state.pendingKeywordChoice
      if (choice) game.answer(choice.chooserSeatId, { value: 'giant' })
      drain(game)
      const giants = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Hill Giant')
      expect(giants).toHaveLength(2)
      expect(giants.filter((card: any) => card.isToken)).toHaveLength(1)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Island')).toHaveLength(1)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Extravagant Replication')).toHaveLength(1)
    })
  })

  describe('C26B Storm World and Citadel of Pain', () => {
    it('Storm World deals each player at their upkeep 4 minus the cards in their hand, never less than 0', () => {
      const game = table()
      game.put(1, 'Storm World', 'sw')
      for (let i = 0; i < 3; i += 1) game.put(2, 'Island', `h-${i}`, 'handCards')
      nextStep(game, 'untap', 2)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(19)
      for (let i = 0; i < 3; i += 1) game.put(1, 'Island', `m-${i}`, 'handCards')
      for (let i = 0; i < 2; i += 1) game.put(1, 'Island', `n-${i}`, 'handCards')
      nextStep(game, 'untap', 1)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
      const empty = table()
      empty.put(1, 'Storm World', 'sw')
      nextStep(empty, 'untap', 2)
      drain(empty)
      expect(empty.seats[1].lifeTotal).toBe(16)
    })
    it('Citadel of Pain deals each player at their end step damage equal to their untapped lands', () => {
      const game = table()
      game.put(1, 'Citadel of Pain', 'cp')
      game.put(2, 'Island', 'a')
      game.put(2, 'Island', 'b').rotation = 90
      game.put(2, 'Forest', 'c')
      game.put(2, 'Sol Ring', 'ring')
      nextStep(game, 'postcombatMain', 2)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.put(1, 'Plains', 'p')
      nextStep(game, 'postcombatMain', 1)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(19)
    })
  })

  describe('C26B Sanctum of Calm Waters', () => {
    it('lets you draw a card for each Shrine you control at your first main phase, then discard a card; declining does nothing', () => {
      const game = table()
      game.put(1, 'Sanctum of Calm Waters', 'sanctum')
      const shrine = game.put(1, 'Island', 'shrine')
      shrine.type_line = 'Enchantment — Shrine'
      game.put(1, 'Island', 'hand', 'handCards')
      nextStep(game, 'draw', 2)
      expect(game.state.stack).toHaveLength(0)
      nextStep(game, 'draw', 1)
      expect(game.state.stack).toHaveLength(1)
      drain(game, 'yes')
      // Two Shrines (the Sanctum itself is one): draw 2, discard 1.
      expect(game.seats[0].handCards.length + game.seats[0].graveyardCards.length).toBe(3)
      expect(game.seats[0].graveyardCards).toHaveLength(1)
      const declined = table()
      declined.put(1, 'Sanctum of Calm Waters', 'sanctum')
      declined.put(1, 'Island', 'hand', 'handCards')
      nextStep(declined, 'draw', 1)
      drain(declined, 'no')
      expect(declined.seats[0].handCards).toHaveLength(1)
      expect(declined.seats[0].graveyardCards).toHaveLength(0)
    })
  })

  describe('C26B Domestication', () => {
    it('gives you control of the enchanted creature, and sacrifices itself at your end step only if the creature has power 4 or greater', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Serra Angel', 'angel')
      expect(game.cast(1, 'Domestication', 'dom-bears', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('bears')
      expect(game.cast(1, 'Domestication', 'dom-angel', { targetCardId: 'angel' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('angel')
      nextStep(game, 'postcombatMain', 2)
      expect(game.state.stack).toHaveLength(0)
      nextStep(game, 'postcombatMain', 1)
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['dom-angel'])
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['angel'])
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(expect.arrayContaining(['bears', 'dom-bears']))
    })
    it("sacrifices the Aura when a pumped creature reaches power 4 and not before", () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      aura(game, 1, 'Domestication', 'giant')
      nextStep(game, 'postcombatMain', 1)
      expect(game.state.stack).toHaveLength(0)
      aura(game, 2, 'Armadillo Cloak', 'giant')
      nextStep(game, 'postcombatMain', 1)
      expect(game.state.stack).toHaveLength(1)
    })
  })

  describe('C26B Crystallization', () => {
    it("stops the enchanted creature attacking or blocking, and exiles it when a spell or ability targets it", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Hill Giant', 'attacker')
      aura(game, 1, 'Crystallization', 'bears')
      game.state.step = 'declareAttackers'
      game.state.attackers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 1, 'bears', 2) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 1, 'giant', 2) as any).ok).toBe(true)
      const blocking = table()
      blocking.put(2, 'Grizzly Bears', 'bears')
      blocking.put(2, 'Hill Giant', 'giant')
      blocking.put(1, 'Hill Giant', 'attacker')
      aura(blocking, 1, 'Crystallization', 'bears')
      blocking.state.step = 'declareAttackers'
      blocking.state.attackers = []
      refreshBattlefieldRuleEffects(blocking.seats, blocking.state)
      expect((declareAttacker(blocking.seats, blocking.state, 1, 'attacker', 2) as any).ok).toBe(true)
      blocking.state.step = 'declareBlockers'
      expect((declareBlocker(blocking.seats, blocking.state, 2, 'bears', 'attacker') as any).ok).toBe(false)
      expect((declareBlocker(blocking.seats, blocking.state, 2, 'giant', 'attacker') as any).ok).toBe(true)
    })
    it('exiles the enchanted creature when a spell or an ability targets it, but not another creature', () => {
      for (const type of ['spell-targeted', 'ability-targeted']) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(1, 'Hill Giant', 'giant')
        aura(game, 1, 'Crystallization', 'bears')
        game.trigger([{ type, cardId: 'x', targetCardId: 'giant', seatId: 2 }])
        expect(game.state.stack, type).toHaveLength(0)
        game.trigger([{ type, cardId: 'x', targetCardId: 'bears', seatId: 2 }])
        drain(game)
        expect(game.onBattlefield(1, 'bears'), type).toBeUndefined()
        expect(game.ids(game.seats[0].exileCards), type).toEqual(['bears'])
      }
    })
  })

  describe("C26B Maze's Mantle", () => {
    it('gives +2/+2 and flash, and hexproof until end of turn only when the creature has toxic as it enters', () => {
      expect(cards.get("Maze's Mantle").keywords).toContain('Flash')
      const toxic = table()
      toxic.put(1, 'Blightbelly Rat', 'myr')
      const toxicBase = stats(toxic, 'myr')
      expect(toxic.view(find(toxic, 'myr')).keywords).toContain('Toxic')
      expect(toxic.cast(1, "Maze's Mantle", 'mantle', { targetCardId: 'myr' }).ok).toBe(true)
      toxic.resolve()
      drain(toxic)
      expect(keywords(toxic, 'myr')).toContain('Hexproof')
      expect(stats(toxic, 'myr')).toEqual([toxicBase[0] + 2, toxicBase[1] + 2])
      const plain = table()
      plain.put(1, 'Grizzly Bears', 'bears')
      expect(plain.cast(1, "Maze's Mantle", 'mantle', { targetCardId: 'bears' }).ok).toBe(true)
      plain.resolve()
      drain(plain)
      expect(keywords(plain, 'bears')).not.toContain('Hexproof')
      expect(stats(plain, 'bears')).toEqual([4, 4])
    })
  })

  describe('C26B Life and Limb', () => {
    it('makes every Forest and every Saproling a 1/1 green Saproling creature and Forest land, and nothing else', () => {
      const game = table()
      game.put(1, 'Life and Limb', 'lal')
      game.put(1, 'Forest', 'forest')
      game.put(2, 'Forest', 'their-forest')
      game.put(1, 'Island', 'island')
      const saproling = game.put(2, 'Grizzly Bears', 'sap')
      saproling.type_line = 'Creature — Saproling'
      game.put(1, 'Hill Giant', 'giant')
      for (const id of ['forest', 'their-forest', 'sap']) {
        const view = game.view(find(game, id))
        expect([view.power, view.toughness], id).toEqual([1, 1])
        expect(view.typeLine, id).toMatch(/Creature/)
        expect(view.typeLine, id).toMatch(/Land/)
        expect(view.typeLine, id).toMatch(/Saproling/)
        expect(view.typeLine, id).toMatch(/Forest/)
        expect(view.colors, id).toEqual(['G'])
      }
      expect(game.view(find(game, 'island')).typeLine).not.toMatch(/Creature/)
      expect(stats(game, 'giant')).toEqual([3, 3])
    })
  })

  describe('C26B Spirit Link', () => {
    it('gains its controller life equal to the damage the enchanted creature deals, not for another creature', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'host')
      game.put(1, 'Grizzly Bears', 'other')
      aura(game, 1, 'Spirit Link', 'host')
      const dealt = (sourceCardId: string, amount: number) => game.trigger([{ type: 'damage-dealt', sourceCardId, targetSeatId: 1, amount, seatId: 2 }])
      dealt('other', 2)
      expect(game.state.stack).toHaveLength(0)
      dealt('host', 3)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('C26B Howl of the Hunt', () => {
    const cast = (typeLine: string) => {
      const game = table()
      const host = game.put(1, 'Grizzly Bears', 'host')
      host.type_line = typeLine
      host.rotation = 90
      expect(game.cast(1, 'Howl of the Hunt', 'howl', { targetCardId: 'host' }).ok).toBe(true)
      game.resolve()
      drain(game)
      return { game, host }
    }
    it('untaps a Wolf or Werewolf as it enters, gives +2/+2 and vigilance, and leaves another creature tapped', () => {
      expect(cards.get('Howl of the Hunt').keywords).toContain('Flash')
      for (const typeLine of ['Creature — Wolf', 'Creature — Werewolf']) {
        const { game, host } = cast(typeLine)
        expect(host.rotation, typeLine).toBe(0)
        expect(stats(game, 'host')).toEqual([4, 4])
        expect(keywords(game, 'host')).toContain('Vigilance')
      }
      const { host } = cast('Creature — Bear')
      expect(host.rotation).toBe(90)
    })
  })

  describe('C26B Talons of Falkenrath', () => {
    it('gives the enchanted creature "{1}{R}: +2/+0 until end of turn", usable repeatedly and only with mana', () => {
      expect(cards.get('Talons of Falkenrath').keywords).toContain('Flash')
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Talons of Falkenrath', 'bears')
      expect(game.activate('bears').ok).toBe(true)
      game.resolve()
      expect(stats(game, 'bears')).toEqual([4, 2])
      expect(game.activate('bears').ok).toBe(true)
      game.resolve()
      expect(stats(game, 'bears')).toEqual([6, 2])
      game.seats[0].manaCounters.red = 0
      expect(game.activate('bears').ok).toBe(false)
    })
  })

  describe("C26B Patriarch's Desire", () => {
    it('gives +2/-2, and another +2/-2 with seven or more cards in your graveyard (not the creature controller\'s)', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      aura(game, 1, "Patriarch's Desire", 'giant')
      expect(stats(game, 'giant')).toEqual([5, 1])
      for (let i = 0; i < 6; i += 1) game.put(2, 'Island', `their-gy-${i}`, 'graveyardCards')
      expect(stats(game, 'giant')).toEqual([5, 1])
      for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `gy-${i}`, 'graveyardCards')
      expect(stats(game, 'giant')).toEqual([5, 1])
      game.put(1, 'Island', 'gy-6', 'graveyardCards')
      expect(stats(game, 'giant')).toEqual([7, -1])
    })
  })

  describe('C26B Insubordination', () => {
    it("deals 2 damage to the enchanted creature's controller at their end step unless it attacked this turn", () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      aura(game, 1, 'Insubordination', 'giant')
      nextStep(game, 'postcombatMain', 1)
      expect(game.state.stack).toHaveLength(0)
      nextStep(game, 'postcombatMain', 2)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
      const attacked = table()
      attacked.put(2, 'Hill Giant', 'giant')
      aura(attacked, 1, 'Insubordination', 'giant')
      attacked.state.attackedCardIdsThisTurn = ['giant']
      nextStep(attacked, 'postcombatMain', 2)
      drain(attacked)
      expect(attacked.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('C26B Dega Sanctuary', () => {
    const upkeepLife = (...permanents: string[]) => {
      const game = table()
      game.put(1, 'Dega Sanctuary', 'ds')
      permanents.forEach((name, index) => game.put(1, name, `p-${index}`))
      game.put(2, 'Serra Angel', 'theirs')
      nextStep(game, 'untap', 1)
      drain(game)
      return game.seats[0].lifeTotal
    }
    it('gains 2 life with a black or a red permanent, 4 with both, none with neither (an opponent\'s permanents do not count)', () => {
      expect(upkeepLife()).toBe(20)
      expect(upkeepLife('Hill Giant')).toBe(22)
      expect(upkeepLife('Vampire Nighthawk')).toBe(22)
      expect(upkeepLife('Hill Giant', 'Vampire Nighthawk')).toBe(24)
      expect(upkeepLife('Hill Giant', 'Hill Giant')).toBe(22)
      expect(upkeepLife('Grizzly Bears')).toBe(20)
      const other = table()
      other.put(1, 'Dega Sanctuary', 'ds')
      other.put(2, 'Hill Giant', 'theirs')
      nextStep(other, 'untap', 2)
      expect(other.state.stack).toHaveLength(0)
    })
  })

  describe('C26B Goblin Shrine', () => {
    it('gives every Goblin +1/+0 only while the enchanted land is a basic Mountain, and pings every Goblin when it leaves', () => {
      const game = table()
      const mountain = game.put(1, 'Mountain', 'mountain')
      game.put(1, 'Goblin Piker', 'piker')
      game.put(2, 'Goblin Piker', 'their-piker')
      game.put(2, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Goblin Shrine', 'mountain', 'shrine')
      expect(stats(game, 'piker')).toEqual([3, 1])
      expect(stats(game, 'their-piker')).toEqual([3, 1])
      expect(stats(game, 'bears')).toEqual([2, 2])
      mountain.type_line = 'Land'
      expect(stats(game, 'piker')).toEqual([2, 1])
      mountain.type_line = 'Basic Land — Mountain'
      // The enchanted land leaves: the Aura is put into the graveyard by a state-based action and its trigger goes on the stack.
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'mountain')
      const sba: any = performStateBasedActions(game.seats, game.state)
      game.trigger(sba.events ?? [])
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('shrine')
      // Each 2/1 Goblin took 1 damage and died; the Bears took none.
      expect(find(game, 'piker')).toBeUndefined()
      expect(find(game, 'their-piker')).toBeUndefined()
      expect(find(game, 'bears').damageMarked).toBe(0)
    })
  })
})

describe("c26e-authored-enchantments", () => {
  // C26E: authored enchantments (face form, AS3): a granted annihilator, a coin flip that moves control, a granted spell copy, control-change and sacrifice triggers on targeting.
  let cards: Map<string, any>
  const NAMES = ['Eldrazi Conscription', 'Goblin Festival', 'Dual Casting', 'Fractured Loyalty', 'Dismiss into Dream', "Stark's Ingenuity", 'Lurking Skirge', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant',
    'Serra Angel', 'Island', 'Forest', 'Mountain', 'Sol Ring']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const keywords = (game: any, id: string) => game.view(find(game, id)).keywords
  const aura = (game: any, seatId: number, name: string, host: string, id = `aura-${name}-${host}`) => {
    const card = game.put(seatId, name, id)
    card.attachedToCardId = host
    return card
  }
  const drain = (game: any, answer = 'yes') => {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value ?? option.id)
        game.answer(choice.chooserSeatId, { value: options.length && !options.includes(answer) ? options[0] : answer })
      } else game.resolve()
    }
  }

  describe('C26E casting', () => {
    it('casts each Aura on a creature for its mana cost and refuses a land', () => {
      for (const [name, cost] of [['Eldrazi Conscription', { colorless: 8 }], ['Dual Casting', { red: 1, colorless: 1 }], ['Fractured Loyalty', { red: 1, colorless: 1 }]] as const) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(1, 'Island', 'island')
        expect(game.cast(1, name, 'bad', { targetCardId: 'island' }).ok, name).toBe(false)
        const before = structuredClone(game.seats[0].manaCounters)
        expect(game.cast(1, name, 'aura', { targetCardId: 'bears' }).ok, name).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
        game.resolve()
        expect(find(game, 'aura')?.attachedToCardId, name).toBe('bears')
      }
      for (const [name, cost] of [['Goblin Festival', { red: 1, colorless: 1 }], ['Dismiss into Dream', { blue: 1, colorless: 6 }]] as const) {
        const game = table()
        const before = structuredClone(game.seats[0].manaCounters)
        expect(game.cast(1, name, 'card').ok, name).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards)).toContain('card')
      }
    })
  })

  describe('C26E Eldrazi Conscription', () => {
    it('gives +10/+10 and trample, and the defending player sacrifices two permanents of their choice when it attacks', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'host')
      aura(game, 1, 'Eldrazi Conscription', 'host')
      expect(stats(game, 'host')).toEqual([12, 12])
      expect(keywords(game, 'host')).toContain('Trample')
      for (const id of ['a', 'b', 'c']) game.put(2, 'Island', id)
      game.trigger([{ type: 'creature-attacks', cardId: 'host', seatId: 1, defenderSeatId: 2 }])
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice?.chooserSeatId).toBe(2)
      game.answer(2, { cardIds: ['a', 'c'] })
      drain(game)
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['b'])
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('host')
    })
    it('does not trigger for another attacking creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'host')
      game.put(1, 'Hill Giant', 'other')
      aura(game, 1, 'Eldrazi Conscription', 'host')
      game.put(2, 'Island', 'a')
      game.trigger([{ type: 'creature-attacks', cardId: 'other', seatId: 1, defenderSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('C26E Goblin Festival', () => {
    it('deals 1 damage to the target, and when you lose the coin flip an opponent gains control of it (the flip is random: run until both results are seen)', () => {
      let kept = 0
      let lost = 0
      for (let attempt = 0; attempt < 60 && (kept === 0 || lost === 0); attempt += 1) {
        const game = table()
        game.put(1, 'Goblin Festival', 'gf')
        const args: any[] = [game.seats, game.state, 1, 'gf', 0, undefined, undefined, 2]
        const result = (activateLandAbility as any)(...args)
        expect(result.ok, result.error).toBe(true)
        drain(game, '2')
        expect(game.seats[1].lifeTotal).toBe(19)
        if (game.ids(game.seats[0].battlefieldCards).includes('gf')) kept += 1
        else {
          lost += 1
          expect(game.ids(game.seats[1].battlefieldCards)).toContain('gf')
        }
      }
      expect(kept).toBeGreaterThan(0)
      expect(lost).toBeGreaterThan(0)
    })
    it('needs {2}', () => {
      const game = table()
      game.put(1, 'Goblin Festival', 'gf')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      const args: any[] = [game.seats, game.state, 1, 'gf', 0, undefined, undefined, 2]
      expect((activateLandAbility as any)(...args).ok).toBe(false)
    })
  })

  describe('C26E Dual Casting', () => {
    it('lets the enchanted creature copy an instant or sorcery spell you control for {R} and {T}', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'host')
      aura(game, 1, 'Dual Casting', 'host')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      const boltId = game.state.stack[game.state.stack.length - 1].id
      const args: any[] = [game.seats, game.state, 1, 'host', 0]
      args[15] = boltId
      const result = (activateLandAbility as any)(...args)
      expect(result.ok, result.error).toBe(true)
      expect(find(game, 'host').rotation).toBe(90)
      drain(game, '2')
      expect(game.seats[1].lifeTotal).toBe(14)
    })
    it("refuses a spell you don't control and a tapped creature", () => {
      const game = table()
      const host = game.put(1, 'Grizzly Bears', 'host')
      aura(game, 1, 'Dual Casting', 'host')
      game.state.prioritySeatId = 2
      game.state.activeSeatId = 2
      game.seats[1].handCards.push({ ...structuredClone(cards.get('Lightning Bolt')), id: 'their-bolt', ownerSeatId: 2, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      const boltId = game.state.stack[game.state.stack.length - 1].id
      const args: any[] = [game.seats, game.state, 1, 'host', 0]
      args[15] = boltId
      expect((activateLandAbility as any)(...args).ok).toBe(false)
      host.rotation = 90
      expect((activateLandAbility as any)(...args).ok).toBe(false)
    })
  })

  describe('C26E Fractured Loyalty', () => {
    it('gives control of the enchanted creature to the controller of the spell or ability that targets it', () => {
      for (const type of ['spell-targeted', 'ability-targeted']) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'host')
        game.put(1, 'Hill Giant', 'other')
        aura(game, 1, 'Fractured Loyalty', 'host')
        game.trigger([{ type, cardId: 'x', targetCardId: 'other', seatId: 2 }])
        expect(game.state.stack, type).toHaveLength(0)
        game.trigger([{ type, cardId: 'x', targetCardId: 'host', seatId: 2 }])
        drain(game)
        expect(game.ids(game.seats[1].battlefieldCards), type).toContain('host')
        expect(game.ids(game.seats[0].battlefieldCards), type).not.toContain('host')
        expect(game.ids(game.seats[0].battlefieldCards), type).toContain('other')
      }
    })
  })

  describe('C26E Dismiss into Dream', () => {
    it("makes your opponents' creatures Illusions that are sacrificed when they become the target of a spell or ability, and leaves your own alone", () => {
      const game = table()
      game.put(1, 'Dismiss into Dream', 'dream')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.put(2, 'Serra Angel', 'angel')
      expect(game.view(find(game, 'theirs')).typeLine).toMatch(/Illusion/)
      expect(game.view(find(game, 'mine')).typeLine).not.toMatch(/Illusion/)
      for (const type of ['spell-targeted', 'ability-targeted']) {
        game.trigger([{ type, cardId: 'x', targetCardId: 'mine', seatId: 2 }])
        expect(game.state.stack, type).toHaveLength(0)
      }
      game.trigger([{ type: 'spell-targeted', cardId: 'x', targetCardId: 'theirs', seatId: 1 }])
      drain(game)
      expect(find(game, 'theirs')).toBeUndefined()
      expect(find(game, 'angel')).toBeDefined()
      game.trigger([{ type: 'ability-targeted', cardId: 'x', targetCardId: 'angel', seatId: 2 }])
      drain(game)
      expect(find(game, 'angel')).toBeUndefined()
    })
  })

  describe("C26E Stark's Ingenuity", () => {
    const castOn = (answerX: number, pay = 'pay') => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, "Stark's Ingenuity", 'bad', { targetCardId: 'giant' }).ok).toBe(false)
      // The refused card stays in hand.
      game.seats[0].handCards = []
      expect(game.cast(1, "Stark's Ingenuity", 'aura', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      // The enters trigger is on the stack: resolving it asks for X.
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice?.decision?.type).toBe('chooseNumber')
      game.answer(1, { value: String(answerX) })
      if (game.state.pendingKeywordChoice?.decision?.type === 'payCost') {
        // The draws happen as the payment is answered: their events queue the draw triggers.
        const answered: any = game.answer(1, { value: pay })
        if (answered.events?.length) game.trigger(answered.events)
      }
      return game
    }
    it('lets you pay {X} as it enters to draw X cards, and each card drawn puts a +1/+1 counter on the enchanted creature', () => {
      const game = castOn(2)
      const mana = game.seats[0].manaCounters
      expect(Object.values(mana).reduce((total: number, value: any) => total + value, 0)).toBe(54 - 3 - 2)
      drainAll(game)
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(stats(game, 'bears')).toEqual([4, 4])
    })
    it('draws nothing for X = 0 or when you decline to pay', () => {
      const zero = castOn(0)
      drainAll(zero)
      expect(zero.seats[0].handCards).toHaveLength(0)
      expect(stats(zero, 'bears')).toEqual([2, 2])
      const declined = castOn(2, 'decline')
      drainAll(declined)
      expect(declined.seats[0].handCards).toHaveLength(0)
      expect(stats(declined, 'bears')).toEqual([2, 2])
    })
    it("puts a counter for each card you draw, not for an opponent's draw", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      aura(game, 1, "Stark's Ingenuity", 'bears')
      game.trigger([{ type: 'card-drawn', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'card-drawn', seatId: 1 }])
      drainAll(game)
      expect(stats(game, 'bears')).toEqual([3, 3])
    })
  })
  const drainAll = (game: any) => { for (let guard = 0; guard < 20 && game.state.stack.length; guard += 1) game.resolve() }

  describe('C26E Lurking Skirge', () => {
    const died = (game: any, ownerSeatId: number) => game.trigger([{ type: 'creature-died', cardId: 'gone', seatId: ownerSeatId, ownerSeatId, destination: 'graveyard' }])
    it("becomes a 3/2 Phyrexian Imp creature with flying, for good, when a creature is put into an opponent's graveyard, and not for your own", () => {
      const game = table()
      game.put(1, 'Lurking Skirge', 'skirge')
      expect(game.view(find(game, 'skirge')).typeLine).not.toMatch(/Creature/)
      died(game, 1)
      expect(game.state.stack).toHaveLength(0)
      died(game, 2)
      drain(game)
      const view = game.view(find(game, 'skirge'))
      // It becomes only a creature (no "in addition to its other types"; the 27,000 step, as Lurking Evil in RV33).
      expect(view.typeLine).not.toMatch(/Enchantment/)
      expect(view.typeLine).toMatch(/Creature/)
      expect(view.typeLine).toMatch(/Phyrexian Imp/)
      expect([view.power, view.toughness]).toEqual([3, 2])
      expect(view.keywords).toContain('Flying')
      game.state.continuousEffects = game.state.continuousEffects.filter((effect: any) => effect.duration === 'permanent')
      expect(game.view(find(game, 'skirge')).typeLine).toMatch(/Creature/)
    })
  })
})

describe("c28a-authored-spells-counts", () => {
  // C28A: authored instants and sorceries (spellAbility): poison conditions, mass effects, blinks and greatest-value sacrifices.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Distorted Curiosity', 'Return of the Nightstalkers', 'Hour of Devastation', 'Essence Flux', "Siren's Ruse", 'Anoint with Affliction', 'Break Under Pressure',
      'Crib Swap', 'Rise from the Grave', 'Call a Surprise Witness', 'Electrodominance', 'Venarian Glimmer', 'Sudden Disappearance', 'Open the Vaults', 'Nightsnare',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Swamp', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Abyssal Nightstalker', 'Feral Shadow', 'Shock', 'Lightning Bolt'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const characteristics = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const manaLeft = (game: any) => Object.values(game.seats[0].manaCounters).reduce((total: number, value: any) => total + value, 0) as number
  const hand = (seat: number, game: any) => game.ids(seat, 'handCards')
  // Resolve the top of the stack once (stopping at a pending choice), and answer a pending choice.
  const resolveOnce = (game: any) => { const result: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities); expect(result.ok, result.error).toBe(true) }
  const answer = (game: any, reply: any) => { const result: any = resolvePendingKeywordChoice(game.seats, game.state, game.state.pendingKeywordChoice.chooserSeatId, reply); expect(result.ok, result.error).toBe(true) }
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

  describe('C28A conditions', () => {
    it('Distorted Curiosity draws two and costs {2} less only while an opponent has three poison counters', () => {
      const decks = (copy: any, seats: any[]) => { seats[0].mainDeck.push(copy('Island', 'x1', 1), copy('Island', 'x2', 1)) }
      const plain = table(decks)
      const before = manaLeft(plain)
      expect(plain.cast('Distorted Curiosity').ok).toBe(true)
      expect(before - manaLeft(plain)).toBe(3)
      plain.resolve()
      expect(hand(1, plain)).toHaveLength(2)
      const poisoned = table(decks)
      poisoned.seats[1].poisonCounters = 3
      const start = manaLeft(poisoned)
      expect(poisoned.cast('Distorted Curiosity').ok).toBe(true)
      expect(start - manaLeft(poisoned)).toBe(1)
      const two = table(decks)
      two.seats[1].poisonCounters = 2
      const first = manaLeft(two)
      two.cast('Distorted Curiosity')
      expect(first - manaLeft(two)).toBe(3)
      const own = table(decks)
      own.seats[0].poisonCounters = 5
      const mine = manaLeft(own)
      own.cast('Distorted Curiosity')
      expect(mine - manaLeft(own)).toBe(3)
    })

    it('Anoint with Affliction exiles a creature with mana value 3 or less, or any creature whose controller has three poison counters', () => {
      const small = table()
      expect(small.cast('Anoint with Affliction', { targetCardId: 'bears-2' }).ok).toBe(true)
      small.resolve()
      expect(small.ids(2, 'exileCards')).toEqual(['bears-2'])
      const big = table()
      big.cast('Anoint with Affliction', { targetCardId: 'giant-2' })
      big.resolve()
      expect(big.ids(2)).toContain('giant-2')
      expect(big.ids(2, 'exileCards')).toEqual([])
      const poisoned = table()
      poisoned.seats[1].poisonCounters = 3
      poisoned.cast('Anoint with Affliction', { targetCardId: 'giant-2' })
      poisoned.resolve()
      expect(poisoned.ids(2, 'exileCards')).toEqual(['giant-2'])
      const mild = table()
      mild.seats[1].poisonCounters = 2
      mild.cast('Anoint with Affliction', { targetCardId: 'giant-2' })
      mild.resolve()
      expect(mild.ids(2)).toContain('giant-2')
      expect(table().cast('Anoint with Affliction', { targetCardId: 'jace-2' }).ok).toBe(false)
    })
  })

  describe('C28A mass and graveyard effects', () => {
    it('Return of the Nightstalkers returns your Nightstalkers, leaves others, then destroys only your Swamps', () => {
      const swamp = (copy: any, id: string, owner: number) => copy('Forest', id, owner, { type_line: 'Basic Land — Swamp' })
      const game = table((copy, seats) => {
        seats[0].graveyardCards.push(copy('Abyssal Nightstalker', 'ns-1', 1), copy('Feral Shadow', 'ns-2', 1), copy('Grizzly Bears', 'gb-1', 1))
        seats[1].graveyardCards.push(copy('Abyssal Nightstalker', 'ns-3', 2))
        seats[0].battlefieldCards.push(swamp(copy, 'swamp-1', 1))
        seats[1].battlefieldCards.push(swamp(copy, 'swamp-2', 2))
      })
      expect(game.cast('Return of the Nightstalkers').ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toEqual(expect.arrayContaining(['ns-1', 'ns-2', 'forest-1']))
      expect(game.ids(1)).not.toContain('swamp-1')
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['gb-1', 'swamp-1']))
      expect(game.ids(2)).toContain('swamp-2')
      expect(game.ids(2, 'graveyardCards')).toContain('ns-3')
    })

    it('Hour of Devastation deals 5 to every creature and non-Bolas planeswalker, through indestructible', () => {
      const game = table((copy, seats) => {
        seats[0].battlefieldCards.push(copy('Grizzly Bears', 'ind-1', 1, { keywords: ['Indestructible'], oracle_text: 'Indestructible' }))
        seats[1].battlefieldCards.push(copy('Jace Beleren', 'bolas-2', 2, { type_line: 'Legendary Planeswalker — Bolas', numberCounter: 6 }))
      })
      for (const id of ['jace-1', 'jace-2']) permanent(game, id).numberCounter = 3
      expect(game.cast('Hour of Devastation').ok).toBe(true)
      game.resolve()
      for (const id of ['bears-1', 'bears-2', 'giant-1', 'giant-2', 'ind-1', 'jace-1', 'jace-2']) expect(game.ids(Number(id.slice(-1)))).not.toContain(id)
      expect(game.ids(2)).toContain('bolas-2')
      expect(game.ids(1)).toEqual(expect.arrayContaining(['forest-1', 'ring-1']))
    })
  })

  describe('C28A blinks and edicts', () => {
    it('Essence Flux blinks your creature and adds a +1/+1 counter only to a Spirit', () => {
      const game = table((copy, seats) => seats[0].battlefieldCards.push(copy('Grizzly Bears', 'spirit-1', 1, { type_line: 'Creature — Spirit' })))
      expect(game.cast('Essence Flux', { targetCardId: 'spirit-1' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('spirit-1')
      expect(characteristics(game, 'spirit-1')).toMatchObject({ power: 3, toughness: 3 })
      const plain = table()
      plain.cast('Essence Flux', { targetCardId: 'bears-1' })
      plain.resolve()
      expect(plain.ids(1)).toContain('bears-1')
      expect(characteristics(plain, 'bears-1')).toMatchObject({ power: 2, toughness: 2 })
      expect(table().cast('Essence Flux', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it("Siren's Ruse blinks your creature and draws a card only if it was a Pirate", () => {
      const deck = (copy: any, seats: any[]) => { seats[0].mainDeck.push(copy('Island', 'd1', 1)); seats[0].battlefieldCards.push(copy('Grizzly Bears', 'pirate-1', 1, { type_line: 'Creature — Human Pirate' })) }
      const game = table(deck)
      expect(game.cast("Siren's Ruse", { targetCardId: 'pirate-1' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('pirate-1')
      expect(hand(1, game)).toHaveLength(1)
      const plain = table(deck)
      plain.cast("Siren's Ruse", { targetCardId: 'bears-1' })
      plain.resolve()
      expect(hand(1, plain)).toHaveLength(0)
      expect(table().cast("Siren's Ruse", { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Break Under Pressure makes the opponent sacrifice a creature or planeswalker of the greatest mana value, and you gain 2', () => {
      const game = table()
      expect(game.cast('Break Under Pressure', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.cast('Break Under Pressure', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve(['giant-2'])
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).toEqual(expect.arrayContaining(['bears-2', 'jace-2']))
      expect(game.seats[0].lifeTotal).toBe(22)
      const only = table((copy, seats) => { seats[1].battlefieldCards = seats[1].battlefieldCards.filter((card: any) => card.id !== 'giant-2') })
      only.cast('Break Under Pressure', { targetSeatId: 2 })
      only.resolve(['jace-2'])
      expect(only.ids(2)).not.toContain('jace-2')
      expect(only.ids(2)).toContain('bears-2')
    })
  })

  describe('C28A graveyard returns', () => {
    it('Crib Swap exiles a creature and gives its controller a 1/1 Shapeshifter', () => {
      const game = table()
      expect(game.cast('Crib Swap', { targetCardId: 'jace-2' }).ok).toBe(false)
      expect(game.cast('Crib Swap', { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2, 'exileCards')).toEqual(['bears-2'])
      const tokens = game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Shapeshifter')
      expect(tokens).toHaveLength(1)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Shapeshifter')).toHaveLength(0)
    })

    it('Rise from the Grave puts any graveyard creature under your control as a black Zombie', () => {
      const game = table((copy, seats) => seats[1].graveyardCards.push(copy('Hill Giant', 'dead-giant', 2)))
      expect(game.cast('Rise from the Grave', { targetCardId: 'grave-2' }).ok).toBe(false)
      expect(game.cast('Rise from the Grave', { targetCardId: 'dead-giant' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('dead-giant')
      expect(game.ids(2, 'graveyardCards')).not.toContain('dead-giant')
      const raised = characteristics(game, 'dead-giant')
      expect(raised.colors).toEqual(expect.arrayContaining(['R', 'B']))
      expect(raised.typeLine).toMatch(/Giant/)
      expect(raised.typeLine).toMatch(/Zombie/)
    })

    it('Call a Surprise Witness returns your creature of mana value 3 or less with a flying counter, as a Spirit', () => {
      const game = table((copy, seats) => {
        seats[0].graveyardCards.push(copy('Grizzly Bears', 'dead-bears', 1), copy('Hill Giant', 'dead-giant', 1))
        seats[1].graveyardCards.push(copy('Grizzly Bears', 'their-bears', 2))
      })
      expect(game.cast('Call a Surprise Witness', { targetCardId: 'dead-giant' }).ok).toBe(false)
      expect(game.cast('Call a Surprise Witness', { targetCardId: 'their-bears' }).ok).toBe(false)
      expect(game.cast('Call a Surprise Witness', { targetCardId: 'dead-bears' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('dead-bears')
      expect(characteristics(game, 'dead-bears').typeLine).toMatch(/Spirit/)
      expect(characteristics(game, 'dead-bears').keywords.map((keyword: string) => keyword.toLowerCase())).toContain('flying')
    })

    it('Open the Vaults returns artifact and enchantment cards from all graveyards under their owners and leaves creatures', () => {
      const game = table((copy, seats) => {
        seats[0].graveyardCards.push(copy('Sol Ring', 'dead-ring', 1), copy('Grizzly Bears', 'dead-bears', 1))
        seats[1].graveyardCards.push(copy('Bonesplitter', 'dead-splitter', 2))
      })
      expect(game.cast('Open the Vaults').ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('dead-ring')
      expect(game.ids(2)).toContain('dead-splitter')
      expect(game.ids(1, 'graveyardCards')).toContain('dead-bears')
      expect(game.ids(1, 'graveyardCards')).not.toContain('dead-ring')
    })
  })

  describe('C28A hands, X and exile', () => {
    it('Electrodominance deals X damage and offers only spells with mana value X or less from your hand', () => {
      const setup = (copy: any, seats: any[]) => seats[0].handCards.push(copy('Grizzly Bears', 'bears-h', 1), copy('Hill Giant', 'giant-h', 1))
      const game = table(setup)
      expect(game.cast('Electrodominance', { targetSeatId: 2 }, { xValue: 2 }).ok).toBe(true)
      resolveOnce(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'castOffer' })
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['bears-h'])
      const big = table(setup)
      big.cast('Electrodominance', { targetCardId: 'bears-2' }, { xValue: 4 })
      resolveOnce(big)
      expect(permanent(big, 'bears-2').damageMarked).toBe(4)
      expect(big.state.pendingKeywordChoice.decision.options.map((option: any) => option.id).sort()).toEqual(['bears-h', 'giant-h'])
    })

    it('Venarian Glimmer discards a nonland card with mana value X or less that you choose from the revealed hand', () => {
      const setup = (copy: any, seats: any[]) => seats[1].handCards.push(copy('Grizzly Bears', 'bears-h', 2), copy('Hill Giant', 'giant-h', 2), copy('Forest', 'forest-h', 2))
      const game = table(setup)
      expect(game.cast('Venarian Glimmer', { targetSeatId: 2 }, { xValue: 2 }).ok).toBe(true)
      game.resolve() // only one card qualifies, so it is chosen without a prompt
      expect(game.ids(2, 'graveyardCards')).toContain('bears-h')
      expect(hand(2, game)).toEqual(['forest-h', 'giant-h'])
      const bigger = table(setup)
      bigger.cast('Venarian Glimmer', { targetSeatId: 2 }, { xValue: 4 })
      resolveOnce(bigger)
      expect(bigger.state.pendingKeywordChoice.decision.options.map((option: any) => option.cardId ?? option.id).sort()).toEqual(['bears-h', 'giant-h'])
    })

    it('Nightsnare discards the nonland card you choose, or two cards if you choose none', () => {
      const setup = (copy: any, seats: any[]) => seats[1].handCards.push(copy('Lightning Bolt', 'bolt-h', 2), copy('Forest', 'forest-h', 2), copy('Shock', 'shock-h', 2))
      const chosen = table(setup)
      expect(chosen.cast('Nightsnare', { targetSeatId: 2 }).ok).toBe(true)
      resolveOnce(chosen)
      expect(chosen.state.pendingKeywordChoice.decision.options.map((option: any) => option.cardId ?? option.id).sort()).toEqual(['bolt-h', 'shock-h'])
      answer(chosen, { cardIds: ['bolt-h'] })
      chosen.resolve()
      expect(hand(2, chosen)).toEqual(['forest-h', 'shock-h'])
      const none = table(setup)
      none.cast('Nightsnare', { targetSeatId: 2 })
      resolveOnce(none)
      answer(none, { cardIds: [] })
      none.resolve(['forest-h', 'shock-h'])
      expect(hand(2, none)).toEqual(['bolt-h'])
      expect(none.ids(2, 'graveyardCards')).toEqual(expect.arrayContaining(['forest-h', 'shock-h']))
      expect(table(setup).cast('Nightsnare', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('Sudden Disappearance exiles the nonland permanents of the target player and returns them at the next end step', () => {
      const game = table()
      expect(game.cast('Sudden Disappearance', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).toEqual(['forest-2'])
      expect(game.ids(2, 'exileCards')).toEqual(expect.arrayContaining(['bears-2', 'giant-2', 'jace-2', 'ring-2']))
      expect(game.ids(1)).toContain('bears-1')
      runTo(game, 'endStep')
      game.resolve()
      expect(game.ids(2)).toEqual(expect.arrayContaining(['bears-2', 'giant-2', 'jace-2', 'ring-2', 'forest-2']))
      expect(game.ids(2, 'exileCards')).toEqual([])
    })
  })
})

describe("c28b-authored-spells-hands-and-graveyards", () => {
  // C28B: authored instants and sorceries (spellAbility, face): legendary casts, hand and graveyard choices, counters and cycling.
  let cards: Map<string, any>
  // The commander fixture leaves out keyword costs (the catalog's, for the cards cycled here).
  const CYCLING_COSTS: Record<string, Record<string, number>> = { Complicate: { generic: 2, blue: 1 }, 'Decree of Savagery': { generic: 4, green: 2 } }

  beforeAll(async () => {
    cards = await loadCommanderCardMap(["Primevals' Glorious Rebirth", 'Whispers of Emrakul', "Black Sun's Twilight", 'Heated Argument', "Regent's Authority", 'Concerted Defense', 'Complicate', 'Decree of Savagery',
      'Soul Search', "Gandalf's Sanction", 'Terminus', 'Last March of the Ents', 'Restorative Technique', 'Deadly Brew', 'Last Rites', 'Reckoner Shakedown', "Specter's Shriek",
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Shock', 'Lightning Bolt'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const characteristics = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const hand = (seat: number, game: any) => game.ids(seat, 'handCards')
  const resolveOnce = (game: any) => { const result: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities); expect(result.ok, result.error).toBe(true) }
  const answer = (game: any, reply: any) => { const result: any = resolvePendingKeywordChoice(game.seats, game.state, game.state.pendingKeywordChoice.chooserSeatId, reply); expect(result.ok, result.error).toBe(true) }
  const offered = (game: any) => game.state.pendingKeywordChoice.decision.options.map((option: any) => option.cardId ?? option.id ?? option.value).sort()
  const mana = (game: any, seat = 1) => Object.values(game.seats[seat - 1].manaCounters).reduce((sum: number, value: any) => sum + value, 0) as number
  const opposing = (game: any, name = 'Hill Giant', targets: Record<string, unknown> = {}) => {
    expect(game.castAs(2, name, targets).ok).toBe(true)
    return game.state.stack.at(-1).id as string
  }

  describe('C28B graveyards', () => {
    it("Primevals' Glorious Rebirth needs a legendary creature or planeswalker and returns only your legendary permanent cards", () => {
      const setup = (copy: any, seats: any[]) => {
        seats[0].graveyardCards.push(copy('Hill Giant', 'legend-giant', 1, { type_line: 'Legendary Creature — Giant' }), copy('Sol Ring', 'legend-ring', 1, { type_line: 'Legendary Artifact' }),
          copy('Grizzly Bears', 'plain-bears', 1), copy('Lightning Bolt', 'legend-bolt', 1, { type_line: 'Legendary Sorcery' }))
        seats[1].graveyardCards.push(copy('Hill Giant', 'their-legend', 2, { type_line: 'Legendary Creature — Giant' }))
      }
      const without = table((copy, seats) => { setup(copy, seats); seats[0].battlefieldCards = seats[0].battlefieldCards.filter((card: any) => card.id !== 'jace-1') })
      expect(without.cast("Primevals' Glorious Rebirth").ok).toBe(false)
      const game = table(setup)
      const cast = game.cast("Primevals' Glorious Rebirth")
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1)).toEqual(expect.arrayContaining(['legend-giant', 'legend-ring']))
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['plain-bears', 'legend-bolt']))
      expect(game.ids(2, 'graveyardCards')).toContain('their-legend')
    })

    it("Black Sun's Twilight gives -X/-X to up to one creature and returns a creature card of mana value X or less tapped only for X of 5 or more", () => {
      const setup = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Hill Giant', 'dead-giant', 1), copy('Hill Giant', 'dead-big', 1, { cmc: 6 }), copy('Hill Giant', 'dead-huge', 1, { cmc: 7 }))
      const small = table(setup)
      expect(small.cast("Black Sun's Twilight", { targetCardIds: ['giant-2'] }, { xValue: 2 }).ok).toBe(true)
      small.resolve()
      expect(characteristics(small, 'giant-2')).toMatchObject({ power: 1, toughness: 1 })
      expect(small.ids(1)).not.toContain('dead-giant')
      const dies = table(setup)
      dies.cast("Black Sun's Twilight", { targetCardIds: ['bears-2'] }, { xValue: 4 })
      dies.resolve()
      expect(dies.ids(2, 'graveyardCards')).toContain('bears-2')
      expect(dies.ids(1)).not.toContain('dead-giant')
      const big = table(setup)
      expect(big.cast("Black Sun's Twilight", { targetCardIds: ['giant-2'] }, { xValue: 6 }).ok).toBe(true)
      resolveOnce(big)
      expect(offered(big)).toEqual(['dead-big', 'dead-giant'])
      answer(big, { cardIds: ['dead-big'] })
      big.resolve()
      expect(big.ids(2, 'graveyardCards')).toContain('giant-2')
      expect(big.ids(1)).toContain('dead-big')
      expect(permanent(big, 'dead-big').rotation).toBe(90)
      expect(big.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['dead-giant', 'dead-huge']))
      const none = table(setup)
      expect(none.cast("Black Sun's Twilight", {}, { xValue: 5 }).ok).toBe(true)
      none.resolve(['dead-giant'])
      expect(none.ids(1)).toContain('dead-giant')
    })

    it('Heated Argument deals 6 damage to a creature and 2 more to its controller only if you exile a card from your graveyard', () => {
      const paid = table()
      expect(paid.cast('Heated Argument', { targetCardId: 'giant-2' }).ok).toBe(true)
      paid.resolve(['grave-1'])
      expect(paid.ids(2, 'graveyardCards')).toContain('giant-2')
      expect(paid.seats[1].lifeTotal).toBe(18)
      expect(paid.ids(1, 'exileCards')).toEqual(['grave-1'])
      const declined = table()
      declined.cast('Heated Argument', { targetCardId: 'giant-2' })
      resolveOnce(declined)
      answer(declined, { cardIds: [] })
      declined.resolve()
      expect(declined.ids(2, 'graveyardCards')).toContain('giant-2')
      expect(declined.seats[1].lifeTotal).toBe(20)
      expect(declined.ids(1, 'graveyardCards')).toContain('grave-1')
      expect(declined.ids(1, 'exileCards')).toEqual([])
      expect(table().cast('Heated Argument', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Gandalf\'s Sanction deals damage equal to your instants and sorceries and sends the excess to the controller', () => {
      const spells = (copy: any, seats: any[]) => { seats[0].graveyardCards.push(copy('Lightning Bolt', 'g1', 1), copy('Shock', 'g2', 1), copy('Lightning Bolt', 'g3', 1), copy('Shock', 'g4', 1)); seats[1].graveyardCards.push(copy('Lightning Bolt', 'theirs', 2)) }
      const game = table(spells)
      expect(game.cast("Gandalf's Sanction", { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2, 'graveyardCards')).toContain('bears-2')
      expect(game.seats[1].lifeTotal).toBe(18)
      const none = table()
      none.cast("Gandalf's Sanction", { targetCardId: 'bears-2' })
      none.resolve()
      expect(permanent(none, 'bears-2').damageMarked ?? 0).toBe(0)
      expect(none.seats[1].lifeTotal).toBe(20)
      expect(table().cast("Gandalf's Sanction", { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Terminus puts every creature on the bottom of its owner\'s library and leaves other permanents', () => {
      const game = table()
      expect(game.cast('Terminus').ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toEqual(['forest-1', 'jace-1', 'ring-1'])
      expect(game.ids(2)).toEqual(expect.arrayContaining(['forest-2', 'jace-2', 'ring-2']))
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.seats[0].mainDeck.slice(0, 2).map((card: any) => card.id).sort()).toEqual(['bears-1', 'giant-1'])
      expect(game.seats[0].mainDeck).toHaveLength(5)
    })
  })

  describe('C28B hands', () => {
    it('Whispers of Emrakul discards one card at random, or two with delirium', () => {
      const handful = (copy: any, seats: any[]) => seats[1].handCards.push(copy('Lightning Bolt', 'h1', 2), copy('Shock', 'h2', 2), copy('Forest', 'h3', 2))
      const plain = table(handful)
      expect(plain.cast('Whispers of Emrakul', { targetSeatId: 2 }).ok).toBe(true)
      plain.resolve()
      expect(hand(2, plain)).toHaveLength(2)
      const delirium = table((copy, seats) => {
        handful(copy, seats)
        seats[0].graveyardCards.push(copy('Lightning Bolt', 'd1', 1), copy('Grizzly Bears', 'd2', 1), copy('Sol Ring', 'd3', 1))
      })
      delirium.cast('Whispers of Emrakul', { targetSeatId: 2 })
      delirium.resolve()
      expect(hand(2, delirium)).toHaveLength(1)
      expect(table().cast('Whispers of Emrakul', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('Soul Search exiles a chosen nonland card and makes a Spirit only for mana value 1 or less', () => {
      const cheap = table((copy, seats) => seats[1].handCards.push(copy('Lightning Bolt', 'bolt-h', 2), copy('Forest', 'forest-h', 2)))
      expect(cheap.cast('Soul Search', { targetSeatId: 2 }).ok).toBe(true)
      cheap.resolve()
      expect(cheap.ids(2, 'exileCards')).toEqual(['bolt-h'])
      expect(hand(2, cheap)).toEqual(['forest-h'])
      const spirits = cheap.seats[0].battlefieldCards.filter((card: any) => card.name === 'Spirit')
      expect(spirits).toHaveLength(1)
      const dear = table((copy, seats) => seats[1].handCards.push(copy('Hill Giant', 'giant-h', 2)))
      dear.cast('Soul Search', { targetSeatId: 2 })
      dear.resolve()
      expect(dear.ids(2, 'exileCards')).toEqual(['giant-h'])
      expect(dear.seats[0].battlefieldCards.filter((card: any) => card.name === 'Spirit')).toHaveLength(0)
    })

    it('Last Rites discards the cards you choose and takes as many nonland cards from the revealed hand', () => {
      const setup = (copy: any, seats: any[]) => {
        seats[0].handCards.push(copy('Forest', 'mine-1', 1), copy('Island', 'mine-2', 1))
        seats[1].handCards.push(copy('Lightning Bolt', 'bolt-h', 2), copy('Shock', 'shock-h', 2), copy('Forest', 'forest-h', 2))
      }
      const game = table(setup)
      expect(game.cast('Last Rites', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve(['mine-1', 'mine-2', 'bolt-h,shock-h'])
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['mine-1', 'mine-2']))
      expect(game.ids(2, 'graveyardCards')).toEqual(expect.arrayContaining(['bolt-h', 'shock-h']))
      expect(hand(2, game)).toEqual(['forest-h'])
      const nothing = table(setup)
      nothing.cast('Last Rites', { targetSeatId: 2 })
      nothing.resolve(['decline'])
      expect(nothing.ids(2, 'graveyardCards')).toEqual(['grave-2'])
      expect(hand(2, nothing)).toHaveLength(3)
    })

    it('Reckoner Shakedown discards the chosen card, or puts two +1/+1 counters on your creature when you choose none', () => {
      const setup = (copy: any, seats: any[]) => seats[1].handCards.push(copy('Lightning Bolt', 'bolt-h', 2), copy('Forest', 'forest-h', 2))
      const chosen = table(setup)
      expect(chosen.cast('Reckoner Shakedown', { targetSeatId: 2 }).ok).toBe(true)
      chosen.resolve()
      expect(chosen.ids(2, 'graveyardCards')).toContain('bolt-h')
      expect(characteristics(chosen, 'bears-1').power).toBe(2)
      const none = table(setup)
      none.cast('Reckoner Shakedown', { targetSeatId: 2 })
      resolveOnce(none)
      answer(none, { cardIds: [] })
      none.resolve(['bears-1'])
      expect(hand(2, none)).toEqual(['bolt-h', 'forest-h'])
      expect(characteristics(none, 'bears-1')).toMatchObject({ power: 4, toughness: 4 })
      expect(table(setup).cast('Reckoner Shakedown', { targetSeatId: 1 }).ok).toBe(false)
    })

    it("Specter's Shriek exiles the chosen card and makes you exile a card from your hand only if it is nonblack", () => {
      const setup = (copy: any, seats: any[]) => {
        seats[0].handCards.push(copy('Forest', 'mine-h', 1))
        seats[1].handCards.push(copy('Lightning Bolt', 'bolt-h', 2), copy('Shock', 'black-h', 2, { colors: ['B'] }))
      }
      const nonblack = table(setup)
      expect(nonblack.cast("Specter's Shriek", { targetSeatId: 2 }).ok).toBe(true)
      resolveOnce(nonblack)
      answer(nonblack, { cardIds: ['bolt-h'] })
      nonblack.resolve()
      expect(nonblack.ids(2, 'exileCards')).toEqual(['bolt-h'])
      expect(nonblack.ids(1, 'exileCards')).toEqual(['mine-h'])
      const black = table(setup)
      black.cast("Specter's Shriek", { targetSeatId: 2 })
      resolveOnce(black)
      answer(black, { cardIds: ['black-h'] })
      black.resolve()
      expect(black.ids(2, 'exileCards')).toEqual(['black-h'])
      expect(hand(1, black)).toEqual(['mine-h'])
      const declined = table(setup)
      declined.cast("Specter's Shriek", { targetSeatId: 2 })
      resolveOnce(declined)
      answer(declined, { cardIds: [] })
      declined.resolve()
      expect(hand(2, declined)).toHaveLength(2)
      expect(hand(1, declined)).toEqual(['mine-h'])
    })
  })

  describe('C28B choices, counters and counterspells', () => {
    it("Regent's Authority gives +2/+2, or a counter and +1/+1 to an enchantment or legendary creature", () => {
      const setup = (copy: any, seats: any[]) => seats[0].battlefieldCards.push(copy('Grizzly Bears', 'legend-1', 1, { type_line: 'Legendary Creature — Human' }), copy('Grizzly Bears', 'ench-1', 1, { type_line: 'Enchantment Creature — Spirit' }))
      const plain = table(setup)
      expect(plain.cast("Regent's Authority", { targetCardId: 'bears-1' }).ok).toBe(true)
      plain.resolve()
      expect(characteristics(plain, 'bears-1')).toMatchObject({ power: 4, toughness: 4 })
      expect(permanent(plain, 'bears-1').plusOneCounters ?? 0).toBe(0)
      for (const id of ['legend-1', 'ench-1']) {
        const special = table(setup)
        special.cast("Regent's Authority", { targetCardId: id })
        special.resolve()
        expect(characteristics(special, id)).toMatchObject({ power: 4, toughness: 4 })
        expect(permanent(special, id).plusOneCounters).toBe(1)
      }
    })

    it('Concerted Defense counters a noncreature spell unless its controller pays {1} plus {1} per party member', () => {
      const party = (copy: any, seats: any[]) => seats[0].battlefieldCards.push(copy('Grizzly Bears', 'cleric-1', 1, { type_line: 'Creature — Human Cleric' }), copy('Grizzly Bears', 'wizard-1', 1, { type_line: 'Creature — Human Wizard' }), copy('Grizzly Bears', 'wizard-2', 1, { type_line: 'Creature — Human Wizard' }))
      const run = (setup: any, answerWith: string) => {
        const game = table(setup)
        const id = opposing(game, 'Bonesplitter')
        const before = mana(game, 2)
        expect(game.cast('Concerted Defense', { stackObjectId: id }).ok).toBe(true)
        game.resolve([answerWith])
        return { game, spent: before - mana(game, 2), countered: game.ids(2, 'graveyardCards').includes('Bonesplitter-card-2') }
      }
      const paid = run(party, 'pay')
      expect(paid.countered).toBe(false)
      expect(paid.spent).toBe(3)
      expect(run(party, 'decline').countered).toBe(true)
      expect(run(undefined, 'pay').spent).toBe(1)
      const creature = table()
      const giant = opposing(creature, 'Hill Giant')
      expect(creature.cast('Concerted Defense', { stackObjectId: giant }).ok).toBe(false)
    })

    it('Complicate counters unless the controller pays {3}; cycling it counters unless they pay {1}', () => {
      const run = (answerWith: string) => {
        const game = table()
        const id = opposing(game)
        const before = mana(game, 2)
        expect(game.cast('Complicate', { stackObjectId: id }).ok).toBe(true)
        game.resolve([answerWith])
        return { game, spent: before - mana(game, 2), countered: game.ids(2, 'graveyardCards').includes('Hill Giant-card-2') }
      }
      expect(run('decline').countered).toBe(true)
      const paid = run('pay')
      expect(paid.countered).toBe(false)
      expect(paid.spent).toBe(3)
      const game = table()
      const id = opposing(game)
      const card = { ...game.copy('Complicate', 'complicate-h', 1), keywordCosts: { Cycling: CYCLING_COSTS.Complicate } }
      game.seats[0].handCards.push(card)
      const before = mana(game, 2)
      const cycled = cycleCard(game.seats, game.state, 1, card.id, getBattlefieldTriggeredAbilities, undefined, 0) as any
      expect(cycled.ok, cycled.error).toBe(true)
      game.resolve([id, 'yes', 'pay'])
      expect(game.ids(2, 'graveyardCards')).not.toContain('Hill Giant-card-2')
      expect(before - mana(game, 2)).toBe(1)
    })

    it('Decree of Savagery puts four +1/+1 counters on each of your creatures; cycling it puts four on a target creature', () => {
      const game = table()
      expect(game.cast('Decree of Savagery').ok).toBe(true)
      game.resolve()
      expect(characteristics(game, 'bears-1')).toMatchObject({ power: 6, toughness: 6 })
      expect(characteristics(game, 'giant-1')).toMatchObject({ power: 7, toughness: 7 })
      expect(characteristics(game, 'bears-2')).toMatchObject({ power: 2, toughness: 2 })
      const cycling = table()
      const card = { ...cycling.copy('Decree of Savagery', 'decree-h', 1), keywordCosts: { Cycling: CYCLING_COSTS['Decree of Savagery'] } }
      cycling.seats[0].handCards.push(card)
      const cycled = cycleCard(cycling.seats, cycling.state, 1, card.id, getBattlefieldTriggeredAbilities, undefined, 0) as any
      expect(cycled.ok, cycled.error).toBe(true)
      cycling.resolve(['bears-2', 'yes'])
      expect(characteristics(cycling, 'bears-2')).toMatchObject({ power: 6, toughness: 6 })
      expect(characteristics(cycling, 'bears-1')).toMatchObject({ power: 2, toughness: 2 })
    })

    it('Last March of the Ents cannot be countered, draws your greatest toughness and puts chosen creature cards from your hand onto the battlefield', () => {
      const setup = (copy: any, seats: any[]) => {
        seats[0].handCards.push(copy('Grizzly Bears', 'bears-h', 1), copy('Hill Giant', 'giant-h', 1), copy('Lightning Bolt', 'bolt-h', 1))
        seats[0].mainDeck.push(copy('Island', 'x1', 1), copy('Island', 'x2', 1))
      }
      const game = table(setup)
      expect(game.cast('Last March of the Ents').ok).toBe(true)
      expect(game.state.stack.at(-1).cardSnapshot.cantBeCountered).toBe(true)
      resolveOnce(game)
      expect(hand(1, game)).toHaveLength(3 + 3)
      expect(offered(game)).toEqual(['bears-h', 'giant-h'])
      answer(game, { cardIds: ['bears-h', 'giant-h'] })
      game.resolve()
      expect(game.ids(1)).toEqual(expect.arrayContaining(['bears-h', 'giant-h']))
      expect(hand(1, game)).toContain('bolt-h')
      const none = table(setup)
      none.cast('Last March of the Ents')
      resolveOnce(none)
      answer(none, { cardIds: [] })
      none.resolve()
      expect(none.ids(1)).not.toContain('bears-h')
    })

    it('Restorative Technique gains 2 life, fetches a basic land tapped and puts a +1/+1 counter on up to one creature', () => {
      const lands = (copy: any, seats: any[]) => seats[0].mainDeck.push(copy('Forest', 'deck-forest', 1, { type_line: 'Basic Land — Forest' }))
      const game = table(lands)
      expect(game.cast('Restorative Technique', { targetSeatId: 1, secondTargetCardId: 'bears-1' }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.ids(1)).toContain('deck-1-1')
      expect(permanent(game, 'deck-1-1').rotation).toBe(90)
      expect(characteristics(game, 'bears-1')).toMatchObject({ power: 3, toughness: 3 })
      const bare = table(lands)
      expect(bare.cast('Restorative Technique', { targetSeatId: 2 }).ok).toBe(true)
      bare.resolve()
      expect(bare.seats[1].lifeTotal).toBe(22)
      expect(characteristics(bare, 'bears-1').power).toBe(2)
    })

    it('Deadly Brew makes each player sacrifice a creature or planeswalker and lets you return another permanent card to your hand', () => {
      const game = table()
      expect(game.cast('Deadly Brew').ok).toBe(true)
      resolveOnce(game)
      answer(game, { cardIds: ['bears-1'] })
      answer(game, { cardIds: ['jace-2'] })
      expect(offered(game)).toEqual(['grave-1'])
      answer(game, { cardIds: ['grave-1'] })
      game.resolve()
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toContain('jace-2')
      expect(game.ids(1, 'graveyardCards')).toContain('bears-1')
      expect(hand(1, game)).toEqual(['grave-1'])
      const skipped = table()
      skipped.cast('Deadly Brew')
      resolveOnce(skipped)
      answer(skipped, { cardIds: ['giant-1'] })
      answer(skipped, { cardIds: ['bears-2'] })
      answer(skipped, { cardIds: [] })
      skipped.resolve()
      expect(hand(1, skipped)).toEqual([])
      expect(skipped.ids(2)).not.toContain('bears-2')
    })
  })
})
