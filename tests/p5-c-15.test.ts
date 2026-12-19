// Consolidated test suite (9 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { table as makeTable } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { spellFixtureTable as c7Table } from './support/table-helpers'

describe("c51d-authored-creatures-and-enchantments", () => {
  // C51D: authored creatures and enchantments: an untap-symbol damage ability with excess damage, and an end-step exile-to-play with a linked permission.
  let cards: Map<string, any>
  const NAMES = ['Vikya, Scorching Stalwart', 'Furious Rise', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Birds of Paradise']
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
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)

  // Resolves a pending scry (keeping the cards on top) and lets the rest of the stack finish.
  const finishScry = (game: any) => {
    expect(game.seats[0].pendingInspection).toBeTruthy()
    expect((resolveInspection(game.seats[0], ['top'], [0]) as any).ok).toBe(true)
    delete game.state.pendingInspectionSeatId
    delete game.state.pendingInspectionStackObjectId
  }
  const clues = (game: any, seatId: number) => named(game, seatId, 'Clue').length
  const bolt = (game: any, seatId: number, id: string, target: string, answers: any[] = []) => {
    const previous = game.state.activeSeatId
    const cast = game.cast(seatId, 'Lightning Bolt', id, { targetCardId: target })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    drain(game, answers)
    game.state.activeSeatId = previous
  }


  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('C51D', () => {
    it('Vikya deals damage equal to its power for {4}{R}, untapping itself and discarding a card, and draws on excess damage to a creature', () => {
      const run = (target: { card?: string, seat?: number }) => {
        const game: any = table()
        const vikya = game.put(1, 'Vikya, Scorching Stalwart', 'vikya')
        vikya.rotation = 90
        game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Birds of Paradise', 'bird')
        game.put(1, 'Island', 'pitch', 'handCards')
        game.seats[0].manaCounters = { ...none, red: 1, colorless: 4 }
        const hand = game.seats[0].handCards.length
        const activated = target.card
          ? game.activate('vikya', { targetCardId: target.card, discardCard: 'pitch' })
          : (activateLandAbility(game.seats, game.state, 1, 'vikya', 0, undefined, undefined, target.seat, 'pitch') as any)
        expect(activated.ok, activated.error).toBe(true)
        game.resolve()
        return { game, vikya, drew: game.seats[0].handCards.length - (hand - 1), power: Number(game.view(vikya).power) }
      }
      const probe = run({ seat: 2 })
      const power = probe.power
      expect(power).toBeGreaterThanOrEqual(2)
      expect(probe.game.seats[1].lifeTotal).toBe(20 - power)
      expect(probe.vikya.rotation).toBe(0)
      expect(probe.game.ids(probe.game.seats[0].graveyardCards)).toContain('pitch')
      expect(probe.drew).toBe(0)
      // Birds of Paradise (toughness 1) takes excess damage; Grizzly Bears and Hill Giant take it exactly or short of lethal.
      const bird = run({ card: 'bird' })
      expect(bird.game.onBattlefield(2, 'bird')).toBeUndefined()
      expect(bird.drew).toBe(1)
      const bears = run({ card: 'bears' })
      expect(bears.game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(bears.drew).toBe(power > 2 ? 1 : 0)
      const giant = run({ card: 'giant' })
      expect(giant.game.onBattlefield(2, 'giant')).toBeDefined()
      expect(giant.drew).toBe(0)
    })
    it('Vikya needs to be tapped for {Q} and a card to discard', () => {
      const game: any = table()
      const vikya = game.put(1, 'Vikya, Scorching Stalwart', 'vikya')
      game.put(1, 'Island', 'pitch', 'handCards')
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 4 }
      expect(game.activate('vikya', { targetSeatId: 2, discardCard: 'pitch' } as any).ok).toBe(false)
      vikya.rotation = 90
      expect(game.activate('vikya', { discardCard: 'missing' }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 3 }
      expect(game.activate('vikya', { discardCard: 'pitch' }).ok).toBe(false)
    })
    it('Furious Rise exiles the top card at your end step only with a power 4 creature, and a new exile ends the old permission', () => {
      const noBig = table()
      noBig.put(1, 'Furious Rise', 'rise'); noBig.put(1, 'Hill Giant', 'giant')
      nextStep(noBig, 'postcombatMain', 1); drain(noBig)
      expect(noBig.seats[0].exileCards).toHaveLength(0)
      const game: any = table()
      game.put(1, 'Furious Rise', 'rise'); game.put(1, 'Serra Angel', 'angel')
      const [firstTop, secondTop] = [game.seats[0].mainDeck.at(-1).id, game.seats[0].mainDeck.at(-2).id]
      nextStep(game, 'postcombatMain', 2); drain(game)
      expect(game.seats[0].exileCards).toHaveLength(0)
      nextStep(game, 'postcombatMain', 1); drain(game)
      const first = game.seats[0].exileCards.find((card: any) => card.id === firstTop)
      expect(first?.landImpulsePermission ?? first?.playPermission).toBeTruthy()
      nextStep(game, 'postcombatMain', 1); drain(game)
      expect(game.seats[0].exileCards.map((card: any) => card.id).sort()).toEqual([firstTop, secondTop].sort())
      expect(game.seats[0].exileCards.find((card: any) => card.id === firstTop)?.landImpulsePermission).toBeUndefined()
      expect(game.seats[0].exileCards.find((card: any) => card.id === secondTop)?.landImpulsePermission).toBeTruthy()
    })
  })
})

describe("c5b-authored-auras", () => {
  // C5B: authored Auras and enchantments (round 18).
  let cards: Map<string, any>
  const NAMES = ['Ferocity', 'Guilty Conscience', "Pretender's Claim", 'Lingering Death', 'Spreading Plague', 'Fatal Attraction',
    'Noggle the Mind', 'Withercrown', 'Grizzly Bears', 'Hill Giant', 'Pegasus Charger', 'Coral Merfolk', 'Serra Angel', 'Storm Crow',
    'Island', 'Forest', 'Plains', 'Swamp', 'Mountain', 'Walking Corpse', 'Dark Banishing', 'Wall of Wood']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const tapped = (card: any) => (card.rotation ?? 0) !== 0

  describe('C5B permanent spells', () => {
    it('casts each Aura targeting a creature and each enchantment for its mana cost', () => {
      for (const [name, cost] of [['Ferocity', { green: 8 }], ['Guilty Conscience', { white: 8 }], ["Pretender's Claim", { black: 8 }],
        ['Lingering Death', { black: 8 }], ['Fatal Attraction', { red: 8 }], ['Noggle the Mind', { blue: 8 }], ['Withercrown', { black: 8 }]] as const) {
        const game: any = table()
        game.put(2, 'Grizzly Bears', 'bears')
        expect(game.cast(1, name, 'card', { targetCardId: 'bears' })?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.onBattlefield(1, 'card')?.attachedToCardId, name).toBe('bears')
      }
      const game: any = table()
      expect(game.cast(1, 'Spreading Plague', 'plague')?.ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ black: 8 })
      game.resolve()
      expect(game.onBattlefield(1, 'plague')).toBeDefined()
    })
  })

  describe('Ferocity', () => {
    it.each(['creature-blocks', 'creature-becomes-blocked'])('may put a +1/+1 counter on the enchanted creature (%s)', (type) => {
      const game: any = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Ferocity', 'ferocity').attachedToCardId = 'bears'
      game.trigger([{ type, cardId: 'bears', seatId: 1, targetCardId: 'other', defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(3)
    })

    it('declining adds nothing, and other creatures do not trigger it', () => {
      const game: any = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Ferocity', 'ferocity').attachedToCardId = 'bears'
      game.trigger([{ type: 'creature-blocks', cardId: 'giant', seatId: 1, targetCardId: 'other' }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'creature-blocks', cardId: 'bears', seatId: 1, targetCardId: 'other' }])
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(2)
    })
  })

  describe('Guilty Conscience', () => {
    it('deals that much damage to the enchanted creature when it deals damage', () => {
      const game: any = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Guilty Conscience', 'conscience').attachedToCardId = 'giant'
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'giant', sourceSeatId: 1, targetSeatId: 2, amount: 2, combat: true }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(1, 'giant')?.damageMarked).toBe(2)
    })

    it('ignores damage dealt by other creatures', () => {
      const game: any = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Guilty Conscience', 'conscience').attachedToCardId = 'giant'
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'bears', sourceSeatId: 1, targetSeatId: 2, amount: 2, combat: true }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe("Pretender's Claim", () => {
    it('taps all lands the defending player controls when the enchanted creature becomes blocked', () => {
      const game: any = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'mine')
      game.put(2, 'Forest', 'f1')
      game.put(2, 'Plains', 'f2')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, "Pretender's Claim", 'claim').attachedToCardId = 'bears'
      game.trigger([{ type: 'creature-becomes-blocked', cardId: 'bears', seatId: 1, defenderSeatId: 2, targetSeatId: 2, blockerCount: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(tapped(game.onBattlefield(2, 'f1'))).toBe(true)
      expect(tapped(game.onBattlefield(2, 'f2'))).toBe(true)
      expect(tapped(game.onBattlefield(1, 'mine'))).toBe(false)
      expect(tapped(game.onBattlefield(2, 'giant'))).toBe(false)
    })

    it('ignores another creature becoming blocked', () => {
      const game: any = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, "Pretender's Claim", 'claim').attachedToCardId = 'bears'
      game.trigger([{ type: 'creature-becomes-blocked', cardId: 'giant', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Lingering Death', () => {
    it("makes the enchanted creature's controller sacrifice it at their end step", () => {
      const game: any = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Lingering Death', 'death').attachedToCardId = 'bears'
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.ids(game.seats[1].graveyardCards)).toContain('bears')
    })
  })

  describe('Spreading Plague', () => {
    const enter = (game: any, id: string, seatId: number) => game.trigger([{ type: 'permanent-entered', cardId: id, seatId }])

    it('destroys other creatures that share a color with the creature that entered', () => {
      const game: any = table()
      game.put(1, 'Spreading Plague', 'plague')
      game.put(1, 'Grizzly Bears', 'green-one')
      game.put(2, 'Wall of Wood', 'green-two')
      game.put(2, 'Hill Giant', 'red')
      game.put(2, 'Serra Angel', 'white')
      game.put(2, 'Walking Corpse', 'black')
      game.put(1, 'Grizzly Bears', 'newcomer')
      enter(game, 'newcomer', 1)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(1, 'green-one')).toBeUndefined()
      expect(game.onBattlefield(2, 'green-two')).toBeUndefined()
      expect(game.onBattlefield(1, 'newcomer')).toBeDefined()
      for (const [seat, id] of [[2, 'red'], [2, 'white'], [2, 'black']] as const) expect(game.onBattlefield(seat, id), id).toBeDefined()
    })

    it('shares any one color of a multicolored creature and leaves colorless creatures alone', () => {
      const game: any = table()
      game.put(1, 'Spreading Plague', 'plague')
      game.put(2, 'Hill Giant', 'red')
      game.put(2, 'Walking Corpse', 'black')
      game.put(2, 'Grizzly Bears', 'green')
      game.put(2, 'Pegasus Charger', 'white')
      const gold = game.put(1, 'Hill Giant', 'gold')
      gold.colors = ['R', 'B']
      enter(game, 'gold', 1)
      game.resolve()
      expect(game.onBattlefield(2, 'red')).toBeUndefined()
      expect(game.onBattlefield(2, 'black')).toBeUndefined()
      expect(game.onBattlefield(2, 'green')).toBeDefined()
      expect(game.onBattlefield(2, 'white')).toBeDefined()
      expect(game.onBattlefield(1, 'gold')).toBeDefined()
    })

    it('does nothing for a noncreature permanent entering', () => {
      const game: any = table()
      game.put(1, 'Spreading Plague', 'plague')
      game.put(1, 'Island', 'island')
      enter(game, 'island', 1)
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Fatal Attraction', () => {
    it('deals 2 damage when it enters and 4 damage at your upkeep', () => {
      const game: any = table()
      game.put(2, 'Wall of Wood', 'wall')
      game.put(1, 'Fatal Attraction', 'attraction').attachedToCardId = 'wall'
      game.trigger([{ type: 'permanent-entered', cardId: 'attraction', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(2, 'wall')?.damageMarked).toBe(2)
      game.trigger([{ type: 'upkeep-begins', cardId: 'attraction', seatId: 1 }])
      game.resolve()
      expect(game.onBattlefield(2, 'wall')).toBeUndefined()
      expect(game.ids(game.seats[1].graveyardCards)).toContain('wall')
    })
  })

  describe('Noggle the Mind', () => {
    it('makes the enchanted creature a colorless 1/1 Noggle without abilities', () => {
      const game: any = table()
      game.put(2, 'Serra Angel', 'angel')
      expect(game.view(game.onBattlefield(2, 'angel')).keywords).toContain('Flying')
      game.put(1, 'Noggle the Mind', 'noggle').attachedToCardId = 'angel'
      const view = game.view(game.onBattlefield(2, 'angel'))
      expect([view.power, view.toughness]).toEqual([1, 1])
      expect(view.colors).toEqual([])
      expect(view.keywords).not.toContain('Flying')
      expect(view.typeLine).toMatch(/Noggle/)
      expect(view.typeLine).not.toMatch(/Angel/)
    })
  })

  describe('Withercrown', () => {
    it('sets base power to 0 and offers a sacrifice or 1 life loss each upkeep', () => {
      const game: any = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Withercrown', 'crown').attachedToCardId = 'giant'
      const view = game.view(game.onBattlefield(1, 'giant'))
      expect([view.power, view.toughness]).toEqual([0, 3])
      game.trigger([{ type: 'upkeep-begins', cardId: 'giant', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'decline' })
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.onBattlefield(1, 'giant')).toBeDefined()
    })

    it('sacrifices the creature instead of losing life when you choose to', () => {
      const game: any = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Withercrown', 'crown').attachedToCardId = 'giant'
      game.trigger([{ type: 'upkeep-begins', cardId: 'giant', seatId: 1 }])
      game.resolve()
      game.answer(1, { value: 'giant' })
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
    })
  })
})

describe("c5c-authored-creatures", () => {
  // C5C: authored creatures (round 18).
  let cards: Map<string, any>
  const NAMES = ['Orcish Spy', 'Silumgar, the Drifting Death', 'Lowland Basilisk', 'Sultai Soothsayer', 'Pyroclastic Hellion',
    'Armored Kincaller', 'Nefarox, Overlord of Grixis', 'Sire of Stagnation', 'Grizzly Bears', 'Hill Giant',
    'Island', 'Forest', 'Mountain', 'Swamp', 'Plains', 'Serra Angel', 'Shivan Dragon', 'Wall of Wood', 'Pegasus Charger', 'Raptor Hatchling']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const tapped = (card: any) => (card.rotation ?? 0) !== 0
  // Activate with a player target or a second creature target (the shared table has neither).
  const activateWith = (game: any, cardId: string, options: { targetCardId?: string, targetSeatId?: number, secondTargetCardId?: string }) =>
    (activateLandAbility as any)(game.seats, game.state, 1, cardId, 0, options.targetCardId, undefined, options.targetSeatId,
      undefined, undefined, undefined, undefined, undefined, undefined, options.secondTargetCardId) as any

  describe('C5C permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Orcish Spy', { red: 8 }], ['Silumgar, the Drifting Death', { blue: 8, black: 8 }],
        ['Lowland Basilisk', { green: 8 }], ['Sultai Soothsayer', { black: 8, green: 8, blue: 8 }], ['Pyroclastic Hellion', { red: 8 }],
        ['Armored Kincaller', { green: 8 }], ['Nefarox, Overlord of Grixis', { black: 7 }], ['Sire of Stagnation', { blue: 8, black: 8 }]] as const) {
        const game: any = table()
        const cast = game.cast(1, name, 'card')
        expect(cast?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Orcish Spy', () => {
    it("looks at the top three cards of the target player's library without moving them", () => {
      const game: any = table()
      game.put(1, 'Orcish Spy', 'spy')
      const result = activateWith(game, 'spy', { targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[1].mainDeck).toHaveLength(4)
      expect(game.seats[1].graveyardCards).toHaveLength(0)
      expect(tapped(game.onBattlefield(1, 'spy'))).toBe(true)
    })

    it("can't be activated twice without untapping", () => {
      const game: any = table()
      game.put(1, 'Orcish Spy', 'spy')
      expect(activateWith(game, 'spy', { targetSeatId: 2 }).ok).toBe(true)
      expect(activateWith(game, 'spy', { targetSeatId: 2 }).ok).toBe(false)
    })
  })

  describe('Silumgar, the Drifting Death', () => {
    const attack = (game: any, cardId: string) =>
      game.trigger([{ type: 'creature-attacks', cardId, seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])

    it('gives creatures the defending player controls -1/-1 when a Dragon you control attacks', () => {
      const game: any = table()
      game.put(1, 'Silumgar, the Drifting Death', 'silumgar')
      game.put(1, 'Shivan Dragon', 'dragon')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'dragon')
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.view(game.onBattlefield(2, 'giant')).power).toBe(2)
      expect(game.view(game.onBattlefield(2, 'giant')).toughness).toBe(2)
      expect(game.view(game.onBattlefield(1, 'mine')).power).toBe(2)
    })

    it('ignores a creature that is not a Dragon', () => {
      const game: any = table()
      game.put(1, 'Silumgar, the Drifting Death', 'silumgar')
      game.put(1, 'Grizzly Bears', 'mine')
      attack(game, 'mine')
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Lowland Basilisk', () => {
    it('destroys a creature it dealt damage to at end of combat', () => {
      const game: any = table()
      game.put(1, 'Lowland Basilisk', 'basilisk')
      game.put(2, 'Wall of Wood', 'wall')
      game.put(2, 'Hill Giant', 'bystander')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'basilisk', targetCardId: 'wall', amount: 3, combatDamage: true,
        targetIsCreature: true, targetControllerSeatId: 2, sourceControllerSeatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(2, 'wall')).toBeDefined()
      game.trigger([{ type: 'end-of-combat-step', seatId: 1 }])
      game.resolve()
      expect(game.onBattlefield(2, 'wall')).toBeUndefined()
      expect(game.onBattlefield(2, 'bystander')).toBeDefined()
    })

    it('ignores damage to a player and damage from other creatures', () => {
      const game: any = table()
      game.put(1, 'Lowland Basilisk', 'basilisk')
      game.put(2, 'Hill Giant', 'giant')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'basilisk', targetSeatId: 2, amount: 2, combatDamage: true, sourceControllerSeatId: 1 }])
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'giant', targetCardId: 'basilisk', amount: 3, combatDamage: true,
        targetIsCreature: true, targetControllerSeatId: 1, sourceControllerSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Sultai Soothsayer', () => {
    it('puts one of the top four cards into your hand and the rest into your graveyard', () => {
      const game: any = table()
      game.put(1, 'Sultai Soothsayer', 'soothsayer')
      const deck = game.seats[0].mainDeck.map((card: any) => card.id)
      game.trigger([{ type: 'permanent-entered', cardId: 'soothsayer', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.options).toHaveLength(4)
      game.answer(1, { value: deck[0] })
      expect(game.ids(game.seats[0].handCards)).toEqual([deck[0]])
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].graveyardCards).toHaveLength(3)
      expect(game.seats[0].mainDeck).toHaveLength(0)
    })

    it('does nothing for another creature entering', () => {
      const game: any = table()
      game.put(1, 'Sultai Soothsayer', 'soothsayer')
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Pyroclastic Hellion', () => {
    it('deals 2 damage to each opponent when you return a land', () => {
      const game: any = table()
      game.put(1, 'Pyroclastic Hellion', 'hellion')
      game.put(1, 'Mountain', 'land')
      game.trigger([{ type: 'permanent-entered', cardId: 'hellion', seatId: 1 }])
      game.resolve()
      game.answer(1, { value: 'land' })
      if (game.state.stack.length > 0) game.resolve()
      expect(game.ids(game.seats[0].handCards)).toEqual(['land'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('deals no damage when you decline', () => {
      const game: any = table()
      game.put(1, 'Pyroclastic Hellion', 'hellion')
      game.put(1, 'Mountain', 'land')
      game.trigger([{ type: 'permanent-entered', cardId: 'hellion', seatId: 1 }])
      game.resolve()
      game.answer(1, { value: 'decline' })
      if (game.state.stack.length > 0) game.resolve()
      expect(game.onBattlefield(1, 'land')).toBeDefined()
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('Armored Kincaller', () => {
    it('gains 3 life when you reveal a Dinosaur card from your hand', () => {
      const game: any = table()
      game.put(1, 'Armored Kincaller', 'kincaller')
      game.put(1, 'Raptor Hatchling', 'dino', 'handCards')
      game.trigger([{ type: 'permanent-entered', cardId: 'kincaller', seatId: 1 }])
      game.resolve()
      game.answer(1, { value: 'dino' })
      expect(game.seats[0].lifeTotal).toBe(23)
    })

    it('gains 3 life when you control another Dinosaur, and nothing otherwise', () => {
      const withDino = table()
      withDino.put(1, 'Armored Kincaller', 'kincaller')
      withDino.put(1, 'Raptor Hatchling', 'dino')
      withDino.trigger([{ type: 'permanent-entered', cardId: 'kincaller', seatId: 1 }])
      withDino.resolve()
      if (withDino.state.pendingKeywordChoice) withDino.answer(1, { value: 'decline' })
      expect(withDino.seats[0].lifeTotal).toBe(23)
      const alone = table()
      alone.put(1, 'Armored Kincaller', 'kincaller')
      alone.put(1, 'Grizzly Bears', 'bears', 'handCards')
      alone.trigger([{ type: 'permanent-entered', cardId: 'kincaller', seatId: 1 }])
      alone.resolve()
      if (alone.state.pendingKeywordChoice) alone.answer(1, { value: 'decline' })
      expect(alone.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Nefarox, Overlord of Grixis', () => {
    it('makes the defending player sacrifice a creature of their choice when it attacks alone', () => {
      const game: any = table()
      game.put(1, 'Nefarox, Overlord of Grixis', 'nefarox')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.trigger([{ type: 'creature-attacks-alone', cardId: 'nefarox', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      // Exalted also triggers for a creature attacking alone.
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      game.resolve()
      game.answer(2, { value: 'bears' })
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
      expect(game.onBattlefield(1, 'nefarox')).toBeDefined()
    })

    it('ignores another creature attacking alone', () => {
      const game: any = table()
      game.put(1, 'Nefarox, Overlord of Grixis', 'nefarox')
      game.put(1, 'Grizzly Bears', 'mine')
      game.trigger([{ type: 'creature-attacks-alone', cardId: 'mine', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      // Only exalted triggers; the sacrifice ability is for Nefarox itself.
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.view(game.onBattlefield(1, 'mine')).power).toBe(3)
    })
  })

  describe('Sire of Stagnation', () => {
    it('exiles two cards from an opponent\'s library and draws two when their land enters', () => {
      const game: any = table()
      game.put(1, 'Sire of Stagnation', 'sire')
      game.put(2, 'Forest', 'forest')
      game.trigger([{ type: 'permanent-entered', cardId: 'forest', seatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].exileCards).toHaveLength(2)
      expect(game.seats[1].mainDeck).toHaveLength(2)
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[0].mainDeck).toHaveLength(2)
    })

    it('ignores your own land entering and nonland permanents', () => {
      const game: any = table()
      game.put(1, 'Sire of Stagnation', 'sire')
      game.put(1, 'Forest', 'mine')
      game.put(2, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'mine', seatId: 1 }])
      game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })
})

describe("c6b-authored-permanents", () => {
  // C6B: authored definitions for permanents (round 18, pool C6).
  let cards: Map<string, any>
  const NAMES = ['Battle of Wits', 'Hellkite Tyrant', 'Adanto Vanguard', 'Fireblade Artist', 'Marcus, Mutant Mayor',
    "Nature's Will", 'Grizzly Bears', 'Hill Giant', 'Juggernaut', 'Mountain', 'Forest', 'Island',
    'Murder']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('C6B permanent spells', () => {
    it('casts each card for its mana cost and resolves it onto the battlefield', () => {
      for (const [name, cost] of [['Battle of Wits', { blue: 7 }], ['Hellkite Tyrant', { red: 7 }], ['Adanto Vanguard', { white: 8 }],
        ['Fireblade Artist', { black: 8, red: 8 }], ['Marcus, Mutant Mayor', { green: 8, blue: 8 }],
        ["Nature's Will", { green: 7 }]] as const) {
        const game: any = table()
        expect(game.cast(1, name, 'card')?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Battle of Wits', () => {
    const library = (game: any, size: number) => {
      game.seats[0].mainDeck = Array.from({ length: size }, (_, index) => game.copy('Island', `lib-${index}`))
    }
    it('wins the game at your upkeep with 200 or more cards in your library', () => {
      const game: any = table()
      game.copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0 })
      game.put(1, 'Battle of Wits', 'wits')
      library(game, 200)
      game.trigger([{ type: 'upkeep-begins', cardId: 'wits', seatId: 1 }, { type: 'turn-upkeep-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.state.gameOver).toBe(true)
      expect(game.state.winnerSeatId).toBe(1)
    })

    it('does nothing with 199 cards in the library', () => {
      const game: any = table()
      game.copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0 })
      game.put(1, 'Battle of Wits', 'wits')
      library(game, 199)
      game.trigger([{ type: 'upkeep-begins', cardId: 'wits', seatId: 1 }, { type: 'turn-upkeep-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
      expect(game.state.gameOver).not.toBe(true)
    })
  })

  describe('Hellkite Tyrant', () => {
    const damage = [{ type: 'damage-dealt', seatId: 1, sourceCardId: 'tyrant', targetSeatId: 2, amount: 6, combatDamage: true }]
    it('gains control of all artifacts the damaged player controls when it deals combat damage to a player', () => {
      const game: any = table()
      game.put(1, 'Hellkite Tyrant', 'tyrant')
      game.put(2, 'Juggernaut', 'theirs-1')
      game.put(2, 'Juggernaut', 'theirs-2')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Juggernaut', 'mine')
      game.trigger(damage)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.ids(game.seats[0].battlefieldCards).sort()).toEqual(['mine', 'theirs-1', 'theirs-2', 'tyrant'])
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['giant'])
    })

    it('does not trigger for another creature\'s damage', () => {
      const game: any = table()
      game.put(1, 'Hellkite Tyrant', 'tyrant')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Juggernaut', 'theirs')
      game.trigger([{ ...damage[0], sourceCardId: 'bear' }])
      expect(game.state.stack).toHaveLength(0)
    })

    it('wins the game at your upkeep with twenty or more artifacts, and not with nineteen', () => {
      for (const [count, wins] of [[19, false], [20, true]] as const) {
        const game: any = table()
        game.put(1, 'Hellkite Tyrant', 'tyrant')
        for (let index = 0; index < count - 0; index += 1) game.put(1, 'Juggernaut', `art-${index}`)
        game.trigger([{ type: 'upkeep-begins', cardId: 'tyrant', seatId: 1 }, { type: 'turn-upkeep-begins', seatId: 1 }])
        expect(game.state.stack, String(count)).toHaveLength(wins ? 1 : 0)
        if (wins) {
          game.resolve()
          expect(game.state.winnerSeatId).toBe(1)
        }
      }
    })
  })

  describe('Adanto Vanguard', () => {
    it('gets +2/+0 only while it is attacking', () => {
      const game: any = table()
      const vanguard = game.put(1, 'Adanto Vanguard', 'vanguard')
      const base = game.view(vanguard)
      expect([base.power, base.toughness]).toEqual([1, 1])
      game.state.attackers = [{ cardId: 'vanguard', defenderSeatId: 2 }]
      const attacking = game.view(vanguard)
      expect([attacking.power, attacking.toughness]).toEqual([3, 1])
      game.state.attackers = []
      expect(game.view(vanguard).power).toBe(1)
    })

    it('gains indestructible until end of turn for 4 life, and cannot pay with less life', () => {
      const game: any = table()
      game.put(1, 'Adanto Vanguard', 'vanguard')
      game.seats[0].lifeTotal = 3
      expect(game.activate('vanguard').ok).toBe(false)
      game.seats[0].lifeTotal = 20
      const activated = game.activate('vanguard')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(16)
      expect(game.view(game.onBattlefield(1, 'vanguard')).keywords).toContain('Indestructible')
    })
  })

  describe('Fireblade Artist', () => {
    const upkeep = [{ type: 'upkeep-begins', cardId: 'artist', seatId: 1 }, { type: 'turn-upkeep-begins', seatId: 1 }]
    it('may sacrifice a creature at your upkeep to deal 2 damage to target opponent', () => {
      const game: any = table()
      game.put(1, 'Fireblade Artist', 'artist')
      game.put(1, 'Grizzly Bears', 'fodder')
      game.trigger(upkeep)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { cardIds: ['fodder'] })
      // the reflexive trigger goes on the stack; its only target choice (the opponent) may be asked
      if (game.state.pendingKeywordChoice) game.answer(1, { value: '2' })
      if (game.state.stack.length > 0) game.resolve()
      expect(game.onBattlefield(1, 'fodder')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(18)
    })

    it('does nothing when you choose not to sacrifice', () => {
      const game: any = table()
      game.put(1, 'Fireblade Artist', 'artist')
      game.put(1, 'Grizzly Bears', 'fodder')
      game.trigger(upkeep)
      game.resolve()
      game.answer(1, { cardIds: [] })
      expect(game.onBattlefield(1, 'fodder')).toBeDefined()
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('Marcus, Mutant Mayor', () => {
    const damage = (cardId: string, seatId = 1) => [{ type: 'damage-dealt', seatId, sourceCardId: cardId, targetSeatId: 3 - seatId, amount: 2, combatDamage: true }]
    it('puts a +1/+1 counter on a creature without one, then draws a card when it hits again', () => {
      const game: any = table()
      game.put(1, 'Marcus, Mutant Mayor', 'marcus')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger(damage('bear'))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'bear'), '+1/+1')).toBe(1)
      expect(game.seats[0].handCards).toHaveLength(0)
      game.trigger(damage('bear'))
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(getCounterAmount(game.onBattlefield(1, 'bear'), '+1/+1')).toBe(1)
    })

    it('draws immediately for a creature that already has a +1/+1 counter, and ignores an opponent\'s creature', () => {
      const game: any = table()
      game.put(1, 'Marcus, Mutant Mayor', 'marcus')
      game.put(1, 'Grizzly Bears', 'bear').counters = { '+1/+1': 2 }
      game.put(2, 'Hill Giant', 'theirs')
      game.trigger(damage('theirs', 2))
      expect(game.state.stack).toHaveLength(0)
      game.trigger(damage('bear'))
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(getCounterAmount(game.onBattlefield(1, 'bear'), '+1/+1')).toBe(2)
    })
  })

  describe("Nature's Will", () => {
    const damage = (cardIds: string[]) => cardIds.map((cardId) => ({ type: 'damage-dealt', seatId: 1, sourceCardId: cardId, targetSeatId: 2, amount: 2, combatDamage: true }))
    it('taps all lands the damaged player controls and untaps all lands you control', () => {
      const game: any = table()
      game.put(1, "Nature's Will", 'will')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Forest', 'my-land-1').rotation = 90
      game.put(1, 'Island', 'my-land-2').rotation = 90
      game.put(2, 'Forest', 'their-land-1')
      game.put(2, 'Mountain', 'their-land-2')
      game.trigger(damage(['bear']))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      for (const id of ['my-land-1', 'my-land-2']) expect(game.onBattlefield(1, id).rotation, id).toBe(0)
      for (const id of ['their-land-1', 'their-land-2']) expect(game.onBattlefield(2, id).rotation, id).toBe(90)
    })

    it('triggers once for several creatures dealing damage together, and not for an opponent\'s creature', () => {
      const game: any = table()
      game.put(1, "Nature's Will", 'will')
      game.put(1, 'Grizzly Bears', 'bear-1')
      game.put(1, 'Grizzly Bears', 'bear-2')
      game.put(2, 'Hill Giant', 'giant')
      game.trigger(damage(['bear-1', 'bear-2']))
      expect(game.state.stack).toHaveLength(1)
      game.state.stack.length = 0
      game.trigger([{ type: 'damage-dealt', seatId: 2, sourceCardId: 'giant', targetSeatId: 1, amount: 3, combatDamage: true }])
      expect(game.state.stack).toHaveLength(0)
    })
  })
})

describe("c6c-authored-permanents", () => {
  // C6C: authored definitions for permanents (round 18, pool C6).
  let cards: Map<string, any>
  const NAMES = ['Scrapbasket', 'Greenwarden of Murasa', 'Tiller Engine', "Ugin's Construct", 'Hunted Nightmare', 'Palazzo Archers',
    'Grizzly Bears', 'Hill Giant', 'Juggernaut', 'Mountain', 'Forest', 'Island', 'Storm Crow', 'Murder']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('C6C permanent spells', () => {
    it('casts each card for its mana cost and resolves it onto the battlefield', () => {
      for (const name of ['Scrapbasket', 'Greenwarden of Murasa', 'Tiller Engine', "Ugin's Construct", 'Hunted Nightmare', 'Palazzo Archers']) {
        const game: any = table()
        expect(game.cast(1, name, 'card')?.ok, name).toBe(true)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Scrapbasket', () => {
    it('becomes all colors until end of turn for {1}, and is colorless otherwise', () => {
      const game: any = table()
      const basket = game.put(1, 'Scrapbasket', 'basket')
      expect(game.view(basket).colors).toEqual([])
      const activated = game.activate('basket')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect([...game.view(basket).colors].sort()).toEqual(['B', 'G', 'R', 'U', 'W'])
    })

    it('cannot be activated without mana', () => {
      const game: any = table()
      game.put(1, 'Scrapbasket', 'basket')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.activate('basket').ok).toBe(false)
    })
  })

  describe('Greenwarden of Murasa', () => {
    it('may return target card from your graveyard to your hand when it enters', () => {
      const game: any = table()
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      game.put(2, 'Hill Giant', 'theirs', 'graveyardCards')
      game.cast(1, 'Greenwarden of Murasa', 'warden')
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      // only a card in your own graveyard is a legal target, so it is chosen without asking
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'mine' })
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.ids(game.seats[0].handCards)).toEqual(['mine'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['theirs'])
    })

    it('may exile itself when it dies to return target card from your graveyard to your hand', () => {
      const game: any = table()
      game.put(1, 'Greenwarden of Murasa', 'warden')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.cast(1, 'Murder', 'murder', { targetCardId: 'warden' })
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'giant' })
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.ids(game.seats[0].exileCards)).toEqual(['warden'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['giant'])
    })

    it('returns nothing and keeps itself in the graveyard when you decline', () => {
      const game: any = table()
      game.put(1, 'Greenwarden of Murasa', 'warden')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.cast(1, 'Murder', 'murder', { targetCardId: 'warden' })
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'giant' })
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.ids(game.seats[0].exileCards)).toEqual([])
      expect(game.ids(game.seats[0].handCards)).toEqual([])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('warden')
    })
  })

  describe('Tiller Engine', () => {
    const entered = (cardId: string, seatId = 1) => [{ type: 'permanent-entered', cardId, seatId }]
    it('offers its two modes when a land you control enters tapped', () => {
      const game: any = table()
      game.put(1, 'Tiller Engine', 'engine')
      game.put(1, 'Forest', 'land').rotation = 90
      game.put(2, 'Hill Giant', 'giant')
      game.trigger(entered('land'))
      expect(game.state.stack).toHaveLength(1)
      const options = game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.name)
      expect(options).toEqual(['Untap that land.', 'Tap target nonland permanent an opponent controls.'])
    })

    it('untaps that land with the first mode', () => {
      const game: any = table()
      game.put(1, 'Tiller Engine', 'engine')
      game.put(1, 'Forest', 'land').rotation = 90
      game.trigger(entered('land'))
      // with no nonland permanent an opponent controls, only the first mode is legal and is chosen
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(1, 'land').rotation).toBe(0)
    })

    it('taps target nonland permanent an opponent controls with the second mode', () => {
      const game: any = table()
      game.put(1, 'Tiller Engine', 'engine')
      game.put(1, 'Forest', 'land').rotation = 90
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Island', 'their-land')
      game.trigger(entered('land'))
      game.answer(1, { cardIds: ['1'] })
      game.answer(1, { value: 'giant' })
      game.resolve()
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
      expect(game.onBattlefield(2, 'their-land').rotation).toBe(0)
      expect(game.onBattlefield(1, 'land').rotation).toBe(90)
    })

    it('ignores a land that enters untapped and a land an opponent controls', () => {
      const game: any = table()
      game.put(1, 'Tiller Engine', 'engine')
      game.put(1, 'Forest', 'untapped')
      game.put(2, 'Island', 'theirs').rotation = 90
      game.trigger(entered('untapped'))
      game.trigger(entered('theirs', 2))
      expect(game.state.stack).toHaveLength(0)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
    })
  })

  describe("Ugin's Construct", () => {
    it('makes you sacrifice a permanent that is one or more colors, never a colorless one', () => {
      const game: any = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Juggernaut', 'juggernaut')
      game.put(1, 'Mountain', 'land')
      game.cast(1, "Ugin's Construct", 'construct')
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer(1, { cardIds: ['bear'] })
      expect(game.onBattlefield(1, 'bear')).toBeUndefined()
      for (const id of ['juggernaut', 'land', 'construct']) expect(game.onBattlefield(1, id), id).toBeDefined()
    })

    it('sacrifices nothing when you control only colorless permanents', () => {
      const game: any = table()
      game.put(1, 'Juggernaut', 'juggernaut')
      game.put(1, 'Mountain', 'land')
      game.cast(1, "Ugin's Construct", 'construct')
      game.resolve()
      game.resolve()
      if (game.state.pendingKeywordChoice) throw new Error('nothing should be offered')
      for (const id of ['juggernaut', 'land', 'construct']) expect(game.onBattlefield(1, id), id).toBeDefined()
    })
  })

  describe('Hunted Nightmare', () => {
    it('makes the target opponent put a deathtouch counter on a creature they control', () => {
      const game: any = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Storm Crow', 'crow')
      game.cast(1, 'Hunted Nightmare', 'nightmare')
      game.resolve()
      game.answer(1, { value: '2' })
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      game.answer(2, { cardIds: ['crow'] })
      expect(getCounterAmount(game.onBattlefield(2, 'crow'), 'deathtouch')).toBe(1)
      expect(getCounterAmount(game.onBattlefield(2, 'giant'), 'deathtouch')).toBe(0)
      expect(getCounterAmount(game.onBattlefield(1, 'mine'), 'deathtouch')).toBe(0)
      expect(game.view(game.onBattlefield(2, 'crow')).keywords).toContain('Deathtouch')
    })
  })

  describe('Palazzo Archers', () => {
    const attacks = (cardId: string, seatId: number, defenderSeatId: number) => [{ type: 'creature-attacks', cardId, seatId, defenderSeatId, targetSeatId: defenderSeatId }]
    it('deals damage equal to its power to a creature with flying that attacks you', () => {
      const game: any = table()
      game.put(1, 'Palazzo Archers', 'archers')
      game.put(2, 'Storm Crow', 'crow')
      game.trigger(attacks('crow', 2, 1))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(2, 'crow')).toBeUndefined()
    })

    it('ignores an attacker without flying, an attack on an opponent and an attack by your own creature', () => {
      const game: any = table()
      game.put(1, 'Palazzo Archers', 'archers')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Storm Crow', 'crow')
      game.put(1, 'Storm Crow', 'mine')
      game.trigger(attacks('giant', 2, 1))
      expect(game.state.stack).toHaveLength(0)
      game.trigger(attacks('mine', 1, 2))
      expect(game.state.stack).toHaveLength(0)
    })
  })
})

describe("c7a-authored-spells", () => {
  // C7A: authored instants and sorceries (spellAbility, as AS2).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Gaze of Granite', 'Strip Bare', 'Imperial Edict', 'Biorhythm', 'Strategic Betrayal',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)

  describe('C7A authored spells', () => {
    it('Gaze of Granite destroys nonland permanents with mana value X or less', () => {
      const game: any = table()
      const cast = game.cast('Gaze of Granite', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      // Mana value 2 or less: Grizzly Bears (2), Sol Ring (1) and Bonesplitter (1) die; Pacifism is mana value 2 too.
      expect(game.ids(1)).toEqual(['forest-1', 'giant-1', 'jace-1'])
      expect(game.ids(2)).toEqual(['forest-2', 'giant-2', 'jace-2'])
    })

    it('Strip Bare destroys Auras and Equipment attached to the target creature only', () => {
      const game: any = table((copy, seats) => seats[0].battlefieldCards.push(copy('Bonesplitter', 'splitter-1', 1, { attachedToCardId: 'bears-1' })))
      const cast = game.cast('Strip Bare', { targetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('splitter-2')
      expect(game.ids(2)).not.toContain('pacifism-2')
      expect(game.ids(2)).toContain('giant-2')
      expect(game.ids(1)).toContain('splitter-1')
      expect(game.cast('Strip Bare', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Imperial Edict has the target opponent choose a creature, then destroys it', () => {
      const game: any = table()
      const cast = game.cast('Imperial Edict', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['bears-2'])
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).toContain('giant-2')
      expect(game.ids(1)).toContain('bears-1')
      expect(game.cast('Imperial Edict', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('Biorhythm sets each life total to the number of creatures that player controls', () => {
      const game: any = table((copy, seats) => seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears-2b', 2)))
      const cast = game.cast('Biorhythm')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(3)
    })

    it('Strategic Betrayal makes the target opponent exile a creature and their graveyard', () => {
      const game: any = table()
      const cast = game.cast('Strategic Betrayal', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['giant-2'])
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).toContain('bears-2')
      expect(game.ids(2, 'exileCards')).toEqual(['giant-2', 'grave-2'])
      // The Pacifism on the exiled Giant falls off afterwards (state-based action), after the graveyard was exiled.
      expect(game.ids(2, 'graveyardCards')).toEqual(['pacifism-2'])
      expect(game.ids(1, 'graveyardCards')).toEqual(['Strategic Betrayal-card', 'grave-1'])
      expect(game.cast('Strategic Betrayal', { targetSeatId: 1 }).ok).toBe(false)
    })
  })
})

describe("c7b-authored-spells", () => {
  // C7B: authored instants and sorceries (spellAbility, as AS2).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Aura Finesse', 'Eaten by Spiders', 'All Is Dust', 'Mental Misstep', 'Gut Shot', 'Catastrophe',
      'Rhystic Syphon', 'Syphon Mind', 'Shed Weakness', 'Unified Will', 'Depopulate', 'Thirst for Discovery', 'Thirst for Meaning',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Wind Drake',
      'Kitchen Finks', 'Opt', 'Dark Ritual'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)

  describe('C7B authored spells', () => {
    it('Aura Finesse attaches an Aura you control to a creature and draws a card', () => {
      const game: any = table((copy, seats) => seats[0].battlefieldCards.push(copy('Pacifism', 'my-pacifism', 1, { attachedToCardId: 'giant-2' })))
      const cast = game.cast('Aura Finesse', { targetCardId: 'my-pacifism', secondTargetCardId: 'bears-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'my-pacifism').attachedToCardId).toBe('bears-2')
      expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['deck-1-3'])
      // An Aura the opponent controls is not a legal first target.
      expect(game.cast('Aura Finesse', { targetCardId: 'pacifism-2', secondTargetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Eaten by Spiders destroys a flying creature and its Equipment', () => {
      const game: any = table((copy, seats) => seats[1].battlefieldCards.push(copy('Wind Drake', 'drake-2', 2),
        copy('Bonesplitter', 'drake-splitter', 2, { attachedToCardId: 'drake-2' })))
      const cast = game.cast('Eaten by Spiders', { targetCardId: 'drake-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('drake-2')
      expect(game.ids(2)).not.toContain('drake-splitter')
      expect(game.ids(2)).toContain('splitter-2')
      expect(game.cast('Eaten by Spiders', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('All Is Dust has each player sacrifice their colored permanents only', () => {
      const game: any = table()
      expect(game.cast('All Is Dust').ok).toBe(true)
      game.resolve()
      // Bears, Giant, Jace, Bonesplitter? (colorless artifact stays), Pacifism (white) go; Forest and Sol Ring stay.
      expect(game.ids(1)).toEqual(['forest-1', 'ring-1'])
      expect(game.ids(2)).toEqual(['forest-2', 'ring-2', 'splitter-2'])
    })

    it('Mental Misstep counters a spell with mana value 1 only', () => {
      const game: any = table()
      expect(game.castAs(2, 'Opt').ok).toBe(true)
      const stackId = game.state.stack[0].id
      const cast = game.cast('Mental Misstep', { stackObjectId: stackId })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2, 'graveyardCards')).toContain('Opt-card-2')
      expect(game.state.stack).toEqual([])
      // A spell with mana value 2 is not a legal target.
      const second = table()
      expect(second.castAs(2, 'Hill Giant').ok).toBe(true)
      expect(second.cast('Mental Misstep', { stackObjectId: second.state.stack[0].id }).ok).toBe(false)
    })

    it('Gut Shot deals 1 damage to any target, paying life for the Phyrexian mana', () => {
      const game: any = table()
      game.seats[0].manaCounters.red = 0
      const cast = game.cast('Gut Shot', { targetSeatId: 2 }, { phyrexianLifePayments: { red: 1 } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(18)
      const creature = table()
      expect(creature.cast('Gut Shot', { targetCardId: 'bears-2' }).ok).toBe(true)
      creature.resolve()
      expect(creature.seats[1].battlefieldCards.find((card: any) => card.id === 'bears-2').damageMarked).toBe(1)
      expect(creature.cast('Gut Shot', { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Catastrophe destroys all lands or all creatures, not both', () => {
      const lands = table()
      expect(lands.cast('Catastrophe', {}, { modeIndexes: [0] }).ok).toBe(true)
      lands.resolve()
      expect(lands.ids(1)).toEqual(['bears-1', 'giant-1', 'jace-1', 'ring-1'])
      const creatures = table()
      expect(creatures.cast('Catastrophe', {}, { modeIndexes: [1] }).ok).toBe(true)
      creatures.resolve()
      expect(creatures.ids(1)).toEqual(['forest-1', 'jace-1', 'ring-1'])
      expect(creatures.ids(2)).toEqual(['forest-2', 'jace-2', 'ring-2', 'splitter-2'])
    })

    it('Rhystic Syphon drains 5 unless the target player pays {3}', () => {
      const declined = table()
      expect(declined.cast('Rhystic Syphon', { targetSeatId: 2 }).ok).toBe(true)
      declined.resolve(['decline'])
      expect([declined.seats[0].lifeTotal, declined.seats[1].lifeTotal]).toEqual([25, 15])
      const paid = table()
      expect(paid.cast('Rhystic Syphon', { targetSeatId: 2 }).ok).toBe(true)
      paid.resolve(['pay'])
      expect([paid.seats[0].lifeTotal, paid.seats[1].lifeTotal]).toEqual([20, 20])
      expect(paid.seats[1].manaCounters.colorless + paid.seats[1].manaCounters.white).toBeLessThan(18)
      expect(table().cast('Rhystic Syphon', {}).ok).toBe(false)
    })

    it('Syphon Mind makes each other player discard and draws a card for each', () => {
      const game: any = table((copy, seats) => {
        seats[1].handCards.push(copy('Island', 'hand-2', 2))
      })
      expect(game.cast('Syphon Mind').ok).toBe(true)
      game.resolve(['hand-2'])
      expect(game.ids(2, 'handCards')).toEqual([])
      expect(game.ids(2, 'graveyardCards')).toContain('hand-2')
      expect(game.ids(1, 'handCards')).toEqual(['deck-1-3'])
    })

    it('Shed Weakness gives +2/+2 and may remove a -1/-1 counter', () => {
      const game: any = table((copy, seats) => { seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1').counters = { '-1/-1': 2 } })
      expect(game.cast('Shed Weakness', { targetCardId: 'bears-1' }).ok).toBe(true)
      game.resolve(['yes'])
      expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1').counters['-1/-1']).toBe(1)
      const declined = table((copy, seats) => { seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1').counters = { '-1/-1': 2 } })
      expect(declined.cast('Shed Weakness', { targetCardId: 'bears-1' }).ok).toBe(true)
      declined.resolve(['no'])
      expect(declined.seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1').counters['-1/-1']).toBe(2)
      expect(table().cast('Shed Weakness', { targetCardId: 'forest-1' }).ok).toBe(false)
    })

    it('Unified Will counters a spell only if you control more creatures than its controller', () => {
      const more = table((copy, seats) => seats[0].battlefieldCards.push(copy('Grizzly Bears', 'extra-1', 1)))
      expect(more.castAs(2, 'Dark Ritual').ok).toBe(true)
      expect(more.cast('Unified Will', { stackObjectId: more.state.stack[0].id }).ok).toBe(true)
      more.resolve()
      expect(more.ids(2, 'graveyardCards')).toContain('Dark Ritual-card-2')
      expect(more.state.stack).toEqual([])
      // Equal creature counts: Dark Ritual is not countered and resolves.
      const equal = table()
      expect(equal.castAs(2, 'Dark Ritual').ok).toBe(true)
      expect(equal.cast('Unified Will', { stackObjectId: equal.state.stack[0].id }).ok).toBe(true)
      equal.resolve()
      expect(equal.ids(2, 'graveyardCards')).toContain('Dark Ritual-card-2')
      expect(equal.seats[1].manaCounters.black).toBe(11)
    })

    it('Depopulate draws for each player with a multicolored creature, then destroys all creatures', () => {
      const game: any = table((copy, seats) => seats[1].battlefieldCards.push(copy('Kitchen Finks', 'finks-2', 2)))
      expect(game.cast('Depopulate').ok).toBe(true)
      game.resolve()
      expect(game.ids(2, 'handCards')).toEqual(['deck-2-3'])
      expect(game.ids(1, 'handCards')).toEqual([])
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(1)).not.toContain('bears-1')
    })

    it('Thirst for Discovery and Thirst for Meaning draw three, then discard two unless a matching card is discarded', () => {
      const discovery = table((copy, seats) => seats[0].handCards.push(copy('Forest', 'hand-forest', 1), copy('Grizzly Bears', 'hand-bears', 1)))
      expect(discovery.cast('Thirst for Discovery').ok).toBe(true)
      discovery.resolve(['hand-forest'])
      expect(discovery.ids(1, 'handCards')).toEqual(['deck-1-1', 'deck-1-2', 'deck-1-3', 'hand-bears'])
      expect(discovery.ids(1, 'graveyardCards')).toContain('hand-forest')
      const none = table((copy, seats) => seats[0].handCards.push(copy('Grizzly Bears', 'hand-bears', 1)))
      expect(none.cast('Thirst for Meaning').ok).toBe(true)
      none.resolve()
      expect(none.seats[0].handCards.length).toBe(2)
      expect(none.seats[0].graveyardCards.length).toBe(4)
    })
  })
})

describe("c7c-authored-spells", () => {
  // C7C: authored instants and sorceries (spellAbility, as AS2).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Winter Blast', 'Provoke', 'Loyal Tutor', 'Extortion', 'Reckless Impulse', 'Restore the Peace',
      'Disorder', 'Wake the Past', 'Feast of Blood',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Serra Angel',
      'Savannah Lions', 'Serra Angel', 'Vampire Nighthawk', 'Chandra Nalaar'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const find = (game: any, seat: number, id: string) => game.seats[seat - 1].battlefieldCards.find((card: any) => card.id === id)

  describe('C7C authored spells', () => {
    it('Winter Blast taps X creatures and damages those with flying', () => {
      const game: any = table((copy, seats) => seats[1].battlefieldCards.push(copy('Serra Angel', 'drake-2', 2)))
      const cast = game.cast('Winter Blast', { targetCardIds: ['drake-2', 'bears-2'] }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(find(game, 2, 'drake-2').rotation).toBe(90)
      expect(find(game, 2, 'bears-2').rotation).toBe(90)
      expect(find(game, 2, 'drake-2').damageMarked).toBe(2)
      expect(find(game, 2, 'bears-2').damageMarked).toBe(0)
      expect(find(game, 2, 'giant-2').rotation).toBe(0)
      // X = 2 needs exactly two targets.
      expect(table().cast('Winter Blast', { targetCardIds: ['bears-2'] }, { xValue: 2 }).ok).toBe(false)
    })

    it('Provoke untaps an opposing creature, makes it block and draws a card', () => {
      const game: any = table((copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'bears-2').rotation = 90 })
      const cast = game.cast('Provoke', { targetCardId: 'bears-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(find(game, 2, 'bears-2').rotation).toBe(0)
      expect(find(game, 2, 'bears-2').mustBlockTurnNumber).toBe(2)
      expect(game.ids(1, 'handCards')).toEqual(['deck-1-3'])
      expect(table().cast('Provoke', { targetCardId: 'bears-1' }).ok).toBe(false)
    })

    it('Loyal Tutor puts a planeswalker card from the library on top', () => {
      const game: any = table((copy, seats) => seats[0].mainDeck.unshift(copy('Chandra Nalaar', 'chandra-1', 1)))
      expect(game.cast('Loyal Tutor').ok).toBe(true)
      game.resolve(['chandra-1'])
      expect(game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id).toBe('chandra-1')
      expect(game.seats[0].mainDeck.length).toBe(4)
    })

    it('Extortion makes the target player discard up to two cards of your choice', () => {
      const game: any = table((copy, seats) => seats[1].handCards.push(copy('Island', 'h1', 2), copy('Forest', 'h2', 2), copy('Sol Ring', 'h3', 2)))
      expect(game.cast('Extortion', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve(['h1,h3'])
      expect(game.ids(2, 'handCards')).toEqual(['h2'])
      expect(game.ids(2, 'graveyardCards')).toEqual(['grave-2', 'h1', 'h3'])
      expect(table().cast('Extortion', {}).ok).toBe(false)
    })

    it('Reckless Impulse exiles the top two cards of your library with permission to play them', () => {
      const game: any = table()
      expect(game.cast('Reckless Impulse').ok).toBe(true)
      game.resolve()
      expect(game.ids(1, 'exileCards')).toEqual(['deck-1-2', 'deck-1-3'])
      expect(game.seats[0].mainDeck.length).toBe(1)
    })

    it('Restore the Peace returns each creature that dealt damage this turn', () => {
      const game: any = table((copy, seats) => {
        seats[1].battlefieldCards.find((card: any) => card.id === 'bears-2').damagedTurnNumber = 2
        seats[0].battlefieldCards.find((card: any) => card.id === 'giant-1').damagedTurnNumber = 1
      })
      expect(game.cast('Restore the Peace').ok).toBe(true)
      game.resolve()
      expect(game.ids(2, 'handCards')).toEqual(['bears-2'])
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).toContain('giant-2')
      expect(game.ids(1)).toContain('giant-1')
    })

    it('Disorder damages each white creature and each player who controls one', () => {
      const game: any = table((copy, seats) => seats[1].battlefieldCards.push(copy('Savannah Lions', 'lions-2', 2), copy('Serra Angel', 'angel-2', 2)))
      expect(game.cast('Disorder').ok).toBe(true)
      game.resolve()
      expect(find(game, 2, 'angel-2').damageMarked).toBe(2)
      expect(find(game, 2, 'bears-2').damageMarked).toBe(0)
      expect(game.ids(2)).not.toContain('lions-2')
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('Wake the Past returns the artifact cards from your graveyard with haste', () => {
      const game: any = table((copy, seats) => seats[0].graveyardCards.push(copy('Sol Ring', 'gy-ring', 1), copy('Bonesplitter', 'gy-splitter', 1)))
      expect(game.cast('Wake the Past').ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toEqual(expect.arrayContaining(['gy-ring', 'gy-splitter']))
      expect(game.ids(1, 'graveyardCards')).toEqual(['Wake the Past-card', 'grave-1'])
      expect(JSON.stringify(game.state.continuousEffects)).toContain('Haste')
    })

    it('Feast of Blood needs two Vampires, then destroys a creature and gains 4 life', () => {
      expect(table().cast('Feast of Blood', { targetCardId: 'bears-2' }).ok).toBe(false)
      const game: any = table((copy, seats) => seats[0].battlefieldCards.push(copy('Vampire Nighthawk', 'vamp-a', 1), copy('Vampire Nighthawk', 'vamp-b', 1)))
      expect(game.cast('Feast of Blood', { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.seats[0].lifeTotal).toBe(24)
    })
  })
})

describe("c7d-authored-spells", () => {
  // C7D: authored instants and sorceries (spellAbility, as AS2).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Shatter the Sky', 'Light of Judgment', 'Marrow Shards', 'Vicious Rumors', 'Structural Collapse', 'Darksteel Citadel', 'Sol Ring',
      "Feudkiller's Verdict", 'Pulse of the Fields', 'Depressurize', 'Self-Inflicted Wound', 'Inspired Fire', 'Feed the Infection', 'Elven Farsight', 'Molten Influence', 'Opt', 'Dark Ritual', 'Counterspell',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Serra Angel',
      'Savannah Lions', 'Chandra Nalaar'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const find = (game: any, seat: number, id: string) => game.seats[seat - 1].battlefieldCards.find((card: any) => card.id === id)

  describe('C7D authored spells', () => {
    it('Shatter the Sky draws for each player with a power 4 creature, then destroys all creatures', () => {
      const game: any = table((copy, seats) => seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2)))
      expect(game.cast('Shatter the Sky').ok).toBe(true)
      game.resolve()
      // Seat 1 has Hill Giant (3/3) only: no card. Seat 2 has Serra Angel (4/4): one card.
      expect(game.ids(1, 'handCards')).toEqual([])
      expect(game.ids(2, 'handCards')).toEqual(['deck-2-3'])
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toContain('angel-2')
      expect(game.ids(2)).toContain('jace-2')
    })

    it('Light of Judgment deals 6 damage and may destroy one attached Equipment', () => {
      const game: any = table((copy, seats) => seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2),
        copy('Bonesplitter', 'angel-splitter', 2, { attachedToCardId: 'angel-2' })))
      const cast = game.cast('Light of Judgment', { targetCardId: 'angel-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['angel-splitter'])
      expect(game.ids(2)).not.toContain('angel-2')
      expect(game.ids(2)).not.toContain('angel-splitter')
      expect(game.ids(2)).toContain('splitter-2')
      expect(table().cast('Light of Judgment', { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Marrow Shards damages each attacking creature only', () => {
      const game: any = table((copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'bears-2').attacking = true })
      game.state.step = 'declareAttackers'
      game.state.attackers = [{ cardId: 'bears-2', seatId: 2 }]
      const cast = game.cast('Marrow Shards', {}, { phyrexianLifePayments: { white: 1 } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(find(game, 2, 'bears-2').damageMarked).toBe(1)
      expect(find(game, 2, 'giant-2').damageMarked).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(18)
    })

    it('Vicious Rumors damages, discards and mills each opponent and gains 1 life', () => {
      const game: any = table((copy, seats) => seats[1].handCards.push(copy('Forest', 'h1', 2)))
      expect(game.cast('Vicious Rumors').ok).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.ids(2, 'handCards')).toEqual([])
      expect(game.ids(2, 'graveyardCards')).toEqual(['deck-2-3', 'grave-2', 'h1'])
    })

    it('Structural Collapse makes the target player sacrifice an artifact and a land and deals 2 damage', () => {
      const game: any = table()
      expect(game.cast('Structural Collapse', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('ring-2')
      expect(game.ids(2)).not.toContain('forest-2')
      expect(game.ids(2)).toContain('splitter-2')
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(table().cast('Structural Collapse', {}).ok).toBe(false)
    })

    it('Structural Collapse: an artifact land that is the only land is the land, and another artifact goes too', () => {
      const citadel = (others: string[]) => {
        const game: any = table((copy, seats) => {
          seats[1].battlefieldCards = [copy('Darksteel Citadel', 'citadel', 2), ...others.map((name) => copy(name, name, 2))]
        })
        expect(game.cast('Structural Collapse', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].lifeTotal).toBe(18)
        return game.ids(2)
      }
      expect(citadel(['Sol Ring'])).toEqual([])
      expect(citadel(['Forest'])).toEqual([])
      expect(citadel([])).toEqual([])
    })

    it('Feudkiller\'s Verdict gains 10 life, then makes a Giant Warrior only if you have more life than an opponent', () => {
      const ahead = table()
      expect(ahead.cast('Feudkiller\'s Verdict').ok).toBe(true)
      ahead.resolve()
      expect(ahead.seats[0].lifeTotal).toBe(30)
      expect(ahead.seats[0].battlefieldCards.filter((card: any) => card.name === 'Giant Warrior').length).toBe(1)
      const behind = table()
      behind.seats[1].lifeTotal = 40
      expect(behind.cast('Feudkiller\'s Verdict').ok).toBe(true)
      behind.resolve()
      expect(behind.seats[0].lifeTotal).toBe(30)
      expect(behind.seats[0].battlefieldCards.filter((card: any) => card.name === 'Giant Warrior').length).toBe(0)
    })

    it('Pulse of the Fields returns to hand only if an opponent has more life', () => {
      const behind = table()
      behind.seats[1].lifeTotal = 40
      expect(behind.cast('Pulse of the Fields').ok).toBe(true)
      behind.resolve()
      expect(behind.seats[0].lifeTotal).toBe(24)
      expect(behind.ids(1, 'handCards')).toEqual(['Pulse of the Fields-card'])
      const level = table()
      expect(level.cast('Pulse of the Fields').ok).toBe(true)
      level.resolve()
      expect(level.ids(1, 'handCards')).toEqual([])
      expect(level.ids(1, 'graveyardCards')).toContain('Pulse of the Fields-card')
    })

    it('Depressurize destroys the creature only if its power is 0 or less afterwards', () => {
      const bears = table()
      expect(bears.cast('Depressurize', { targetCardId: 'bears-2' }).ok).toBe(true)
      bears.resolve()
      expect(bears.ids(2)).not.toContain('bears-2')
      const angel = table((copy, seats) => seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2)))
      expect(angel.cast('Depressurize', { targetCardId: 'angel-2' }).ok).toBe(true)
      angel.resolve()
      expect(angel.ids(2)).toContain('angel-2')
      expect(angel.cast('Depressurize', { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Self-Inflicted Wound sacrifices a green or white creature, and only then costs 2 life', () => {
      const game: any = table()
      expect(game.cast('Self-Inflicted Wound', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      // Grizzly Bears (green) is the only legal choice; Hill Giant is red.
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).toContain('giant-2')
      expect(game.seats[1].lifeTotal).toBe(18)
      const none = table((copy, seats) => { seats[1].battlefieldCards = seats[1].battlefieldCards.filter((card: any) => card.id !== 'bears-2') })
      expect(none.cast('Self-Inflicted Wound', { targetSeatId: 2 }).ok).toBe(true)
      none.resolve()
      expect(none.seats[1].lifeTotal).toBe(20)
      expect(table().cast('Self-Inflicted Wound', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('Inspired Fire costs {1} less for each card drawn this turn and deals 4 damage', () => {
      const onlyRed = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      const full = table()
      full.seats[0].manaCounters = { ...onlyRed }
      expect(full.cast('Inspired Fire', { targetCardId: 'giant-2' }).ok).toBe(false)
      const game: any = table()
      expect(game.cast('Feed the Infection').ok).toBe(true)
      game.resolve()
      game.seats[0].manaCounters = { ...onlyRed }
      const cast = game.cast('Inspired Fire', { targetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.cast('Inspired Fire', { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Feed the Infection draws three, loses 3 life, and drains opponents with three or more poison counters', () => {
      const game: any = table()
      game.seats[1].poisonCounters = 3
      expect(game.cast('Feed the Infection').ok).toBe(true)
      game.resolve()
      expect(game.ids(1, 'handCards')).toEqual(['deck-1-1', 'deck-1-2', 'deck-1-3'])
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.seats[1].lifeTotal).toBe(17)
      const clean = table()
      clean.seats[1].poisonCounters = 2
      expect(clean.cast('Feed the Infection').ok).toBe(true)
      clean.resolve()
      expect(clean.seats[1].lifeTotal).toBe(20)
    })

    it('Elven Farsight scries 3, then draws a card if the revealed top card is a creature', () => {
      const run = (topName: string) => {
        const game: any = table((copy, seats) => seats[0].mainDeck.push(copy(topName, 'top-1', 1)))
        expect(game.cast('Elven Farsight').ok).toBe(true)
        game.resolve(['yes'])
        return game
      }
      const creature = run('Grizzly Bears')
      expect(creature.ids(1, 'handCards')).toEqual(['top-1'])
      const land = run('Forest')
      expect(land.ids(1, 'handCards')).toEqual([])
    })

    it('Molten Influence counters an instant or sorcery unless its controller takes 4 damage', () => {
      const pays = table()
      expect(pays.castAs(2, 'Opt').ok).toBe(true)
      expect(pays.cast('Molten Influence', { stackObjectId: pays.state.stack[0].id }).ok).toBe(true)
      pays.resolve(['yes'])
      expect(pays.seats[1].lifeTotal).toBe(16)
      expect(pays.ids(2, 'graveyardCards')).toContain('Opt-card-2')
      const countered = table()
      expect(countered.castAs(2, 'Dark Ritual').ok).toBe(true)
      expect(countered.cast('Molten Influence', { stackObjectId: countered.state.stack[0].id }).ok).toBe(true)
      countered.resolve(['no'])
      expect(countered.seats[1].lifeTotal).toBe(20)
      expect(countered.seats[1].manaCounters.black).toBe(8)
      // A creature spell is not a legal target.
      const creature = table()
      expect(creature.castAs(2, 'Grizzly Bears').ok).toBe(true)
      expect(creature.cast('Molten Influence', { stackObjectId: creature.state.stack[0].id }).ok).toBe(false)
    })
  })
})
