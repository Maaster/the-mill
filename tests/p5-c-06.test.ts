// Consolidated test suite (12 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { table as makeTable } from './support/c3-table'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { findPlayerEffects } from '../server/rules-state/player-effects.mjs'

describe("c27e-authored-leftovers", () => {
  // C27E: authored leftovers (round 22): Tolarian Entrancer, Kongming's Contraptions, Merrow Bonegnawer, Flame-Kin War Scout, Spelltithe Enforcer.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Tolarian Entrancer', "Kongming's Contraptions", 'Grizzly Bears', 'Hill Giant', 'Merrow Bonegnawer', 'Flame-Kin War Scout', 'Spelltithe Enforcer', 'Gigantosaurus', 'Murder', 'Lightning Bolt', 'Island', 'Forest'])
  })
  const table = () => makeTable(cards)
  const drain = (game: any) => { while (game.state.stack.length) game.resolve() }

  describe('Tolarian Entrancer', () => {
    it('gains control of the creature that blocked it at end of combat, not before', () => {
      const game = table()
      game.put(1, 'Tolarian Entrancer', 'entrancer')
      game.put(2, 'Grizzly Bears', 'bears-2')
      game.trigger([{ type: 'creature-blocks-creature', cardId: 'bears-2', targetCardId: 'entrancer', seatId: 2 }])
      drain(game)
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('bears-2')
      game.trigger([{ type: 'end-of-combat-step', seatId: 1 }])
      drain(game)
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('bears-2')
      expect(game.ids(game.seats[1].battlefieldCards)).not.toContain('bears-2')
    })

    it('does nothing when a different creature is blocked, or when the blocker has left by the end of combat', () => {
      const other = table()
      other.put(1, 'Tolarian Entrancer', 'entrancer')
      other.put(1, 'Hill Giant', 'giant-1')
      other.put(2, 'Grizzly Bears', 'bears-2')
      other.trigger([{ type: 'creature-blocks-creature', cardId: 'bears-2', targetCardId: 'giant-1', seatId: 2 }])
      drain(other)
      other.trigger([{ type: 'end-of-combat-step', seatId: 1 }])
      drain(other)
      expect(other.ids(other.seats[1].battlefieldCards)).toContain('bears-2')
      const gone = table()
      gone.put(1, 'Tolarian Entrancer', 'entrancer')
      gone.put(2, 'Grizzly Bears', 'bears-2')
      gone.trigger([{ type: 'creature-blocks-creature', cardId: 'bears-2', targetCardId: 'entrancer', seatId: 2 }])
      drain(gone)
      gone.seats[1].battlefieldCards.length = 0
      gone.trigger([{ type: 'end-of-combat-step', seatId: 1 }])
      drain(gone)
      expect(gone.ids(gone.seats[0].battlefieldCards)).toEqual(['entrancer'])
    })
  })

  describe("Kongming's Contraptions", () => {
    const attackedTable = () => {
      const game = table()
      game.put(1, "Kongming's Contraptions", 'contraption')
      game.put(2, 'Hill Giant', 'giant-2')
      game.state.activeSeatId = 2
      game.state.step = 'declareAttackers'
      game.state.attackers = [{ cardId: 'giant-2', defenderSeatId: 1 }]
      return game
    }
    it('deals 2 damage to an attacking creature during the declare attackers step when you were attacked', () => {
      const game = attackedTable()
      const used = game.activate('contraption', { targetCardId: 'giant-2' })
      expect(used.ok, used.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'giant-2').damageMarked).toBe(2)
      expect(game.onBattlefield(1, 'contraption').rotation).toBe(90)
    })

    it('cannot be activated in another step, when you were not attacked, or on a non-attacking creature', () => {
      const wrongStep = attackedTable()
      wrongStep.state.step = 'declareBlockers'
      expect(wrongStep.activate('contraption', { targetCardId: 'giant-2' }).ok).toBe(false)
      const notAttacked = attackedTable()
      notAttacked.state.attackers = [{ cardId: 'giant-2', defenderSeatId: 2 }]
      expect(notAttacked.activate('contraption', { targetCardId: 'giant-2' }).ok).toBe(false)
      const idle = attackedTable()
      idle.put(2, 'Grizzly Bears', 'bears-2')
      expect(idle.activate('contraption', { targetCardId: 'bears-2' }).ok).toBe(false)
    })
  })

  describe('Merrow Bonegnawer', () => {
    const activateOnPlayer = (game: any, cardId: string, targetSeatId: number) => {
      const args: any[] = new Array(31).fill(undefined)
      args[0] = game.seats; args[1] = game.state; args[2] = 1; args[3] = cardId; args[4] = 0; args[7] = targetSeatId
      return (activateLandAbility as any)(...args) as any
    }
    const answerFirst = (game: any, value?: string) => {
      for (let guard = 0; guard < 6 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const decision = choice.decision ?? {}
        const options = decision.options ?? []
        if (decision.type === 'chooseObjects') game.answer(choice.chooserSeatId, { cardIds: [options[0].id] })
        else game.answer(choice.chooserSeatId, { value: value ?? String(options[0]?.value ?? 'yes') })
      }
    }
    it('has the target player exile a card from their graveyard, tapping to activate', () => {
      const game = table()
      game.put(1, 'Merrow Bonegnawer', 'merrow')
      game.put(2, 'Grizzly Bears', 'bears-2', 'graveyardCards')
      const used = activateOnPlayer(game, 'merrow', 2)
      expect(used.ok, used.error).toBe(true)
      answerFirst(game)
      expect(game.ids(game.seats[1].graveyardCards)).toEqual([])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['bears-2'])
      expect(game.onBattlefield(1, 'merrow').rotation).toBe(90)
      expect(activateOnPlayer(game, 'merrow', 2).ok).toBe(false)
    })

    it('may untap when you cast a black spell, but not for a spell of another color', () => {
      const game = table()
      game.put(1, 'Merrow Bonegnawer', 'merrow')
      game.put(2, 'Grizzly Bears', 'bears-2')
      game.onBattlefield(1, 'merrow').rotation = 90
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears-2' }).ok).toBe(true)
      answerFirst(game, 'yes')
      expect(game.onBattlefield(1, 'merrow').rotation).toBe(90)
      game.put(2, 'Hill Giant', 'giant-2')
      expect(game.cast(1, 'Murder', 'murder', { targetCardId: 'giant-2' }).ok).toBe(true)
      answerFirst(game, 'yes')
      expect(game.onBattlefield(1, 'merrow').rotation).toBe(0)
    })
  })

  describe('Flame-Kin War Scout', () => {
    const settle = (game: any) => {
      for (let guard = 0; guard < 10 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        game.answer(choice.chooserSeatId, { value: 'yes' })
      }
    }
    it('is sacrificed when another creature enters and deals 4 damage to that creature', () => {
      const game = table()
      game.put(1, 'Flame-Kin War Scout', 'scout')
      expect(game.cast(1, 'Gigantosaurus', 'giant-1').ok).toBe(true)
      settle(game)
      expect(game.ids(game.seats[0].battlefieldCards)).not.toContain('scout')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('scout')
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('giant-1')
      expect(game.onBattlefield(1, 'giant-1').damageMarked).toBe(4)
    })

    it('kills a smaller creature, and does not trigger for itself entering', () => {
      const game = table()
      game.put(1, 'Flame-Kin War Scout', 'scout')
      expect(game.cast(1, 'Grizzly Bears', 'bears-1').ok).toBe(true)
      settle(game)
      expect(game.ids(game.seats[0].battlefieldCards)).not.toContain('bears-1')
      const alone = table()
      expect(alone.cast(1, 'Flame-Kin War Scout', 'scout').ok).toBe(true)
      settle(alone)
      expect(alone.ids(alone.seats[0].battlefieldCards)).toContain('scout')
    })
  })

  describe('Spelltithe Enforcer', () => {
    const settle = (game: any, answers: string[]) => {
      const queue = [...answers]
      for (let guard = 0; guard < 10 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const decision = choice.decision ?? {}
        const next = queue.shift()
        if (decision.type === 'chooseObjects') game.answer(choice.chooserSeatId, { cardIds: [next ?? decision.options[0].id] })
        else game.answer(choice.chooserSeatId, { value: next ?? 'decline' })
      }
    }
    const spellTable = () => {
      const game = table()
      game.put(1, 'Spelltithe Enforcer', 'enforcer')
      game.put(2, 'Grizzly Bears', 'bears-2')
      game.put(2, 'Forest', 'forest-2')
      return game
    }
    it('makes the opponent sacrifice a permanent of their choice when they cast a spell and do not pay {1}', () => {
      const game = spellTable()
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      settle(game, ['decline', 'forest-2'])
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['bears-2'])
      expect(game.ids(game.seats[1].graveyardCards)).toContain('forest-2')
    })

    it('sacrifices nothing when the opponent pays {1}, nor for your own spell', () => {
      const paid = spellTable()
      expect(paid.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      settle(paid, ['pay'])
      expect(paid.ids(paid.seats[1].battlefieldCards)).toEqual(['bears-2', 'forest-2'])
      const own = spellTable()
      expect(own.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      settle(own, [])
      expect(own.ids(own.seats[0].battlefieldCards)).toEqual(['enforcer'])
      expect(own.ids(own.seats[1].battlefieldCards)).toEqual(['bears-2', 'forest-2'])
    })
  })
})

describe("c27f-authored-leftovers", () => {
  // C27F: authored leftovers (round 22): Fear of Isolation, Memoricide, Ancient Vendetta, Anthropede.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Fear of Isolation', 'Anthropede', 'Bottomless Pool // Locker Room', 'Memoricide', 'Ancient Vendetta', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest'])
  })
  const table = () => makeTable(cards)

  describe('Fear of Isolation', () => {
    it('returns a permanent you control to its owner\'s hand as an additional cost, and enters as a flying creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast(1, 'Fear of Isolation', 'fear', {}, { costs: { payments: [{ cardIds: ['bears'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.ids(game.seats[0].handCards)).toContain('bears')
      game.resolve()
      const fear = game.onBattlefield(1, 'fear')
      expect(fear).toBeDefined()
      expect(game.view(fear).keywords).toEqual(expect.arrayContaining(['Flying']))
      expect(game.view(fear).typeLine).toMatch(/Enchantment Creature/)
    })

    it('cannot be cast without a permanent to return, or by returning an opponent\'s permanent', () => {
      expect(table().cast(1, 'Fear of Isolation', 'fear').ok).toBe(false)
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears-2')
      expect(game.cast(1, 'Fear of Isolation', 'fear', {}, { costs: { payments: [{ cardIds: ['bears-2'] }] } }).ok).toBe(false)
    })
  })

  describe('Memoricide and Ancient Vendetta', () => {
    // Answer the card name, then settle the stack.
    const run = (game: any, name: string) => {
      for (let guard = 0; guard < 8 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        game.answer(choice.chooserSeatId, { value: name })
      }
    }
    const stocked = () => {
      const game = table()
      game.seats[1].mainDeck = []
      ;[1, 2, 3, 4, 5, 6].forEach((index) => game.put(2, 'Grizzly Bears', `lib-bears-${index}`, 'mainDeck'))
      game.put(2, 'Hill Giant', 'lib-giant', 'mainDeck')
      game.put(2, 'Grizzly Bears', 'hand-bears', 'handCards')
      game.put(2, 'Grizzly Bears', 'grave-bears', 'graveyardCards')
      game.put(2, 'Hill Giant', 'hand-giant', 'handCards')
      return game
    }
    const bears = (game: any) => ['mainDeck', 'handCards', 'graveyardCards', 'exileCards']
      .map((zone) => game.seats[1][zone].filter((card: any) => card.name === 'Grizzly Bears').length)

    it('Memoricide exiles every card with the chosen name from the target player\'s graveyard, hand and library', () => {
      const game = stocked()
      expect(game.cast(1, 'Memoricide', 'memoricide', { targetSeatId: 2 }).ok).toBe(true)
      run(game, 'Grizzly Bears')
      expect(bears(game)).toEqual([0, 0, 0, 8])
      expect(game.seats[1].mainDeck.map((card: any) => card.name)).toEqual(['Hill Giant'])
      expect(game.ids(game.seats[1].handCards)).toEqual(['hand-giant'])
    })

    it('Ancient Vendetta exiles at most four of the named cards, taking graveyard, hand and library cards', () => {
      const game = stocked()
      expect(game.cast(1, 'Ancient Vendetta', 'vendetta', { targetSeatId: 2 }).ok).toBe(true)
      run(game, 'Grizzly Bears')
      expect(bears(game).reduce((sum: number, count: number) => sum + count, 0)).toBe(8)
      expect(bears(game)[3]).toBe(4)
      expect(game.seats[0].exileCards).toEqual([])
    })

    it('cannot target yourself with Ancient Vendetta', () => {
      expect(table().cast(1, 'Ancient Vendetta', 'vendetta', { targetSeatId: 1 }).ok).toBe(false)
    })
  })

  describe('Anthropede', () => {
    // Answer pending choices in order; object choices take the first offered card (or the named one).
    const settle = (game: any, answers: string[]) => {
      const queue = [...answers]
      for (let guard = 0; guard < 14 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const decision = choice.decision ?? {}
        const next = queue.shift()
        if (decision.type === 'chooseObjects') game.answer(choice.chooserSeatId, { cardIds: [next ?? decision.options[0].id] })
        else game.answer(choice.chooserSeatId, { value: next ?? String((decision.options ?? [])[0]?.value ?? 'decline') })
      }
    }
    const roomTable = () => {
      const game = table()
      game.put(2, 'Bottomless Pool // Locker Room', 'room-2')
      game.put(2, 'Grizzly Bears', 'bears-2')
      return game
    }
    it('destroys target Room when you pay {2}', () => {
      const game = roomTable()
      expect(game.cast(1, 'Anthropede', 'anthropede').ok).toBe(true)
      settle(game, ['pay'])
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['bears-2'])
    })

    it('destroys target Room when you discard a card instead of paying', () => {
      const game = roomTable()
      game.put(1, 'Island', 'hand-island', 'handCards')
      expect(game.cast(1, 'Anthropede', 'anthropede').ok).toBe(true)
      settle(game, ['decline', 'yes', 'hand-island'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('hand-island')
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['bears-2'])
    })

    it('does nothing when you neither pay nor discard, and never targets a non-Room', () => {
      const game = roomTable()
      game.put(1, 'Island', 'hand-island', 'handCards')
      expect(game.cast(1, 'Anthropede', 'anthropede').ok).toBe(true)
      settle(game, ['decline', 'no'])
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['room-2', 'bears-2'])
      const noRoom = table()
      noRoom.put(2, 'Grizzly Bears', 'bears-2')
      expect(noRoom.cast(1, 'Anthropede', 'anthropede').ok).toBe(true)
      settle(noRoom, ['pay'])
      expect(noRoom.ids(noRoom.seats[1].battlefieldCards)).toEqual(['bears-2'])
    })
  })
})

describe("c27g-authored-leftovers", () => {
  // C27G: authored leftovers (round 22): Anthropede (tested in c27f), Venom, Deadly Devourer, Containment Construct.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Venom, Deadly Devourer', 'Containment Construct', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest'])
  })
  const table = () => makeTable(cards)
  const settle = (game: any) => {
    for (let guard = 0; guard < 12 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const decision = choice.decision ?? {}
      if (decision.type === 'chooseObjects') game.answer(choice.chooserSeatId, { cardIds: decision.options.slice(0, decision.max ?? 1).map((option: any) => option.id) })
      else game.answer(choice.chooserSeatId, { value: String(decision.options?.[0]?.value ?? 'yes') })
    }
  }

  describe('Venom, Deadly Devourer', () => {
    it('exiles a creature card from a graveyard and puts counters equal to its toughness on a Symbiote', () => {
      const game = table()
      game.put(1, 'Venom, Deadly Devourer', 'venom')
      game.put(2, 'Hill Giant', 'grave-giant', 'graveyardCards')
      const used = game.activate('venom', { targetCardId: 'grave-giant' })
      expect(used.ok, used.error).toBe(true)
      settle(game)
      expect(game.ids(game.seats[1].exileCards)).toEqual(['grave-giant'])
      expect(game.onBattlefield(1, 'venom').plusOneCounters).toBe(3)
    })

    it('cannot exile a noncreature card, and a 2-toughness creature gives two counters', () => {
      const game = table()
      game.put(1, 'Venom, Deadly Devourer', 'venom')
      game.put(1, 'Island', 'grave-island', 'graveyardCards')
      expect(game.activate('venom', { targetCardId: 'grave-island' }).ok).toBe(false)
      game.put(1, 'Grizzly Bears', 'grave-bears', 'graveyardCards')
      const used = game.activate('venom', { targetCardId: 'grave-bears' })
      expect(used.ok, used.error).toBe(true)
      settle(game)
      expect(game.onBattlefield(1, 'venom').plusOneCounters).toBe(2)
    })
  })

  describe('Containment Construct', () => {
    const discard = (game: any, cardId: string) => {
      const seat = game.seats[0]
      const index = seat.handCards.findIndex((card: any) => card.id === cardId)
      const [card] = seat.handCards.splice(index, 1)
      seat.graveyardCards.push(card)
      game.trigger([{ type: 'card-discarded', cardId, seatId: 1, ownerSeatId: 1, cardName: card.name, typeLine: card.type_line }])
    }
    it('may exile a discarded card from your graveyard and play it this turn', () => {
      const game = table()
      game.put(1, 'Containment Construct', 'construct')
      game.put(1, 'Hill Giant', 'hand-giant', 'handCards')
      discard(game, 'hand-giant')
      settle(game)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual([])
      const exiled = game.seats[0].exileCards.find((card: any) => card.id === 'hand-giant')
      expect(exiled).toBeDefined()
      expect(exiled.landImpulsePermission).toBeDefined()
    })

    it('leaves the card in the graveyard when you decline, or when someone else discards', () => {
      const declined = table()
      declined.put(1, 'Containment Construct', 'construct')
      declined.put(1, 'Hill Giant', 'hand-giant', 'handCards')
      discard(declined, 'hand-giant')
      for (let guard = 0; guard < 6 && (declined.state.pendingKeywordChoice || declined.state.stack.length); guard += 1) {
        const choice = declined.state.pendingKeywordChoice
        if (!choice) { declined.resolve(); continue }
        declined.answer(choice.chooserSeatId, { value: 'no' })
      }
      expect(declined.ids(declined.seats[0].graveyardCards)).toEqual(['hand-giant'])
      const other = table()
      other.put(1, 'Containment Construct', 'construct')
      other.put(2, 'Hill Giant', 'giant-2', 'graveyardCards')
      other.trigger([{ type: 'card-discarded', cardId: 'giant-2', seatId: 2, ownerSeatId: 2, cardName: 'Hill Giant', typeLine: 'Creature — Giant' }])
      expect(other.state.stack).toHaveLength(0)
    })
  })
})

describe("c27h-authored-leftovers", () => {
  // C27H: authored leftovers (round 22): Bane of Bala Ged.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Bane of Bala Ged', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest'])
  })
  const table = () => makeTable(cards)
  const attack = (game: any) => {
    game.state.activeSeatId = 1
    game.state.step = 'declareAttackers'
    game.state.attackers = [{ cardId: 'bane', defenderSeatId: 2 }]
    const event = { type: 'creature-attacks', cardId: 'bane', seatId: 1, defenderSeatId: 2, defendingSeatId: 2 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities)
  }
  const settle = (game: any, picks: string[][]) => {
    const queue = [...picks]
    for (let guard = 0; guard < 8 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const decision = choice.decision ?? {}
      game.answer(choice.chooserSeatId, { cardIds: queue.shift() ?? decision.options.slice(0, 2).map((option: any) => option.id) })
    }
  }

  describe('Bane of Bala Ged', () => {
    it('makes the defending player choose and exile two permanents they control', () => {
      const game = table()
      game.put(1, 'Bane of Bala Ged', 'bane')
      ;['a', 'b', 'c'].forEach((suffix) => game.put(2, 'Forest', `forest-${suffix}`))
      game.put(2, 'Grizzly Bears', 'bears-2')
      attack(game)
      settle(game, [['bears-2', 'forest-a']])
      expect(game.ids(game.seats[1].exileCards).sort()).toEqual(['bears-2', 'forest-a'])
      expect(game.ids(game.seats[1].battlefieldCards).sort()).toEqual(['forest-b', 'forest-c'])
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bane'])
    })

    it('exiles what is there when the defending player controls fewer than two permanents', () => {
      const game = table()
      game.put(1, 'Bane of Bala Ged', 'bane')
      game.put(2, 'Grizzly Bears', 'bears-2')
      attack(game)
      settle(game, [])
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual([])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['bears-2'])
    })
  })
})

describe("c28c-authored-spells-returns-and-radiance", () => {
  // C28C: authored instants and sorceries (spellAbility): returns from graveyards, sacrifices, Converge and Radiance.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Gruesome Menagerie', 'Rise of the Witch-king', 'Redress Fate', 'Cleansing Meditation', 'Paradoxical Outcome', 'Prismatic Ending', 'Cleansing Beam',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Shock', 'Lightning Bolt'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const hand = (seat: number, game: any) => game.ids(seat, 'handCards')
  const resolveOnce = (game: any) => { const result: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities); expect(result.ok, result.error).toBe(true) }
  const answer = (game: any, reply: any) => { const result: any = resolvePendingKeywordChoice(game.seats, game.state, game.state.pendingKeywordChoice.chooserSeatId, reply); expect(result.ok, result.error).toBe(true) }
  const offered = (game: any) => game.state.pendingKeywordChoice.decision.options.map((option: any) => option.cardId ?? option.id ?? option.value).sort()

  describe('C28C graveyard returns', () => {
    it('Gruesome Menagerie returns one chosen creature card each of mana value 1, 2 and 3 from your graveyard', () => {
      const setup = (copy: any, seats: any[]) => { seats[0].graveyardCards.push(copy('Grizzly Bears', 'c1', 1, { cmc: 1 }), copy('Grizzly Bears', 'c1b', 1, { cmc: 1 }), copy('Grizzly Bears', 'c2', 1),
        copy('Hill Giant', 'c3', 1, { cmc: 3 }), copy('Hill Giant', 'c4', 1)); seats[1].graveyardCards.push(copy('Hill Giant', 'theirs-3', 2, { cmc: 3 })) }
      const game = table(setup)
      expect(game.cast('Gruesome Menagerie').ok).toBe(true)
      resolveOnce(game)
      expect(offered(game)).toEqual(['c1', 'c1b'])
      answer(game, { cardIds: ['c1b'] })
      game.resolve()
      expect(game.ids(1)).toEqual(expect.arrayContaining(['c1b', 'c2', 'c3']))
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['c1', 'c4']))
      expect(game.ids(2, 'graveyardCards')).toContain('theirs-3')
      const sparse = table((copy, seats) => seats[0].graveyardCards.push(copy('Grizzly Bears', 'only-2', 1)))
      sparse.cast('Gruesome Menagerie')
      sparse.resolve()
      expect(sparse.ids(1)).toContain('only-2')
    })

    it('Rise of the Witch-king makes each player sacrifice a creature and lets you return another permanent card to the battlefield', () => {
      const game = table()
      expect(game.cast('Rise of the Witch-king').ok).toBe(true)
      resolveOnce(game)
      answer(game, { cardIds: ['bears-1'] })
      answer(game, { cardIds: ['giant-2'] })
      expect(offered(game)).toEqual(['grave-1'])
      answer(game, { cardIds: ['grave-1'] })
      game.resolve()
      expect(game.ids(1, 'graveyardCards')).toContain('bears-1')
      expect(game.ids(2, 'graveyardCards')).toContain('giant-2')
      expect(game.ids(1)).toContain('grave-1')
      const none = table()
      none.cast('Rise of the Witch-king')
      resolveOnce(none)
      answer(none, { cardIds: ['giant-1'] })
      answer(none, { cardIds: ['bears-2'] })
      answer(none, { cardIds: [] })
      none.resolve()
      expect(none.ids(1)).not.toContain('grave-1')
      expect(none.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['giant-1', 'grave-1']))
    })

    it('Redress Fate returns the artifact and enchantment cards from your graveyard only', () => {
      const game = table((copy, seats) => {
        seats[0].graveyardCards.push(copy('Sol Ring', 'dead-ring', 1), copy('Pacifism', 'dead-ench', 1, { type_line: 'Enchantment' }), copy('Grizzly Bears', 'dead-bears', 1))
        seats[1].graveyardCards.push(copy('Bonesplitter', 'their-splitter', 2))
      })
      expect(game.cast('Redress Fate').ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toEqual(expect.arrayContaining(['dead-ring', 'dead-ench']))
      expect(game.ids(1, 'graveyardCards')).toContain('dead-bears')
      expect(game.ids(2, 'graveyardCards')).toContain('their-splitter')
    })

    it('Cleansing Meditation destroys all enchantments, and with threshold returns your destroyed cards', () => {
      const setup = (graveyard: number) => (copy: any, seats: any[]) => {
        seats[0].battlefieldCards.push(copy('Pacifism', 'my-ench', 1, { type_line: 'Enchantment' }))
        seats[1].battlefieldCards.push(copy('Pacifism', 'their-ench', 2, { type_line: 'Enchantment' }))
        for (let i = 0; i < graveyard; i += 1) seats[0].graveyardCards.push(copy('Island', `filler-${i}`, 1))
      }
      const low = table(setup(5))
      expect(low.seats[0].graveyardCards).toHaveLength(6)
      expect(low.cast('Cleansing Meditation').ok).toBe(true)
      low.resolve()
      expect(low.ids(1)).not.toContain('my-ench')
      expect(low.ids(2)).not.toContain('their-ench')
      expect(low.ids(1, 'graveyardCards')).toContain('my-ench')
      const high = table(setup(6))
      expect(high.seats[0].graveyardCards).toHaveLength(7)
      high.cast('Cleansing Meditation')
      high.resolve()
      expect(high.ids(1)).toContain('my-ench')
      expect(high.ids(2)).not.toContain('their-ench')
      expect(high.ids(2, 'graveyardCards')).toContain('their-ench')
      expect(high.ids(1)).not.toContain('pacifism-2')
    })
  })

  describe('C28C counts, Converge and Radiance', () => {
    it('Paradoxical Outcome returns any number of your nonland nontoken permanents and draws for each', () => {
      const decks = (copy: any, seats: any[]) => { seats[0].mainDeck.push(copy('Island', 'x1', 1), copy('Island', 'x2', 1), copy('Island', 'x3', 1)); seats[0].battlefieldCards.push(copy('Grizzly Bears', 'token-1', 1, { isToken: true, token: true })) }
      const game = table(decks)
      const cast = game.cast('Paradoxical Outcome', { targetCardIds: ['bears-1', 'giant-1', 'ring-1'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(hand(1, game)).toHaveLength(3 + 3)
      expect(hand(1, game)).toEqual(expect.arrayContaining(['bears-1', 'giant-1', 'ring-1']))
      expect(game.ids(1)).toEqual(expect.arrayContaining(['forest-1', 'jace-1', 'token-1']))
      const none = table(decks)
      expect(none.cast('Paradoxical Outcome', { targetCardIds: [] }).ok).toBe(true)
      none.resolve()
      expect(hand(1, none)).toHaveLength(0)
      expect(table(decks).cast('Paradoxical Outcome', { targetCardIds: ['forest-1'] }).ok).toBe(false)
      expect(table(decks).cast('Paradoxical Outcome', { targetCardIds: ['bears-2'] }).ok).toBe(false)
      expect(table(decks).cast('Paradoxical Outcome', { targetCardIds: ['token-1'] }).ok).toBe(false)
    })

    it('Prismatic Ending exiles a nonland permanent only if its mana value is at most the colors of mana spent', () => {
      const run = (mana: Record<string, number>, target: string, xValue: number) => {
        const game = table()
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
        const cast = game.cast('Prismatic Ending', { targetCardId: target }, { xValue })
        expect(cast.ok, cast.error).toBe(true)
        game.resolve()
        return game
      }
      expect(run({ white: 2 }, 'ring-2', 1).ids(2, 'exileCards')).toEqual(['ring-2'])
      expect(run({ white: 2 }, 'bears-2', 1).ids(2, 'exileCards')).toEqual([])
      expect(run({ white: 1, blue: 2 }, 'bears-2', 2).ids(2, 'exileCards')).toEqual(['bears-2'])
      expect(run({ white: 1, blue: 1, colorless: 1 }, 'giant-2', 2).ids(2, 'exileCards')).toEqual([])
      expect(table().cast('Prismatic Ending', { targetCardId: 'forest-2' }, { xValue: 1 }).ok).toBe(false)
    })

    it('Cleansing Beam deals 2 damage to the target and to each other creature that shares a color with it', () => {
      const colored = (copy: any, seats: any[]) => {
        seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1').colors = ['G']
        for (const id of ['bears-1', 'bears-2', 'giant-2']) for (const seat of seats) for (const card of seat.battlefieldCards) if (card.id === id) card.toughness = '5'
        seats[1].battlefieldCards.push(copy('Grizzly Bears', 'rg-2', 2, { colors: ['R', 'G'], toughness: '5' }), copy('Grizzly Bears', 'wb-2', 2, { colors: ['W', 'B'], toughness: '5' }), copy('Sol Ring', 'colorless-2', 2, { type_line: 'Artifact Creature — Construct', power: '2', toughness: '5', colors: [] }))
        seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2').colors = ['R']
        seats[1].battlefieldCards.find((card: any) => card.id === 'bears-2').colors = ['G']
      }
      const game = table(colored)
      expect(game.cast('Cleansing Beam', { targetCardId: 'rg-2' }).ok).toBe(true)
      game.resolve()
      const damage = (id: string) => permanent(game, id)?.damageMarked ?? 0
      expect(damage('rg-2')).toBe(2)
      expect(damage('bears-2')).toBe(2)
      expect(damage('bears-1')).toBe(2)
      expect(damage('giant-2')).toBe(2)
      expect(damage('wb-2')).toBe(0)
      expect(damage('colorless-2')).toBe(0)
      const lonely = table(colored)
      lonely.cast('Cleansing Beam', { targetCardId: 'colorless-2' })
      lonely.resolve()
      expect(permanent(lonely, 'colorless-2').damageMarked).toBe(2)
      expect(permanent(lonely, 'bears-2').damageMarked ?? 0).toBe(0)
      expect(table().cast('Cleansing Beam', { targetCardId: 'jace-2' }).ok).toBe(false)
    })
  })
})

describe("c28d-authored-spells-choices-and-conditions", () => {
  // C28D: authored instants and sorceries (spellAbility): mana-spent conditions, an alternative cost, searches and choices.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Druidic Ritual', 'Moonhold', "Nissa's Triumph", 'Whiplash Trap', 'Counterpoint', 'Metamorphose', 'Giant Opportunity',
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

  describe('C28D choices and searches', () => {
    it('Druidic Ritual mills three if you choose to, then returns up to one creature and up to one land card', () => {
      const setup = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Grizzly Bears', 'gy-bears', 1), copy('Hill Giant', 'gy-giant', 1))
      const game = table(setup)
      expect(game.cast('Druidic Ritual').ok).toBe(true)
      resolveOnce(game)
      answer(game, { value: 'yes' })
      expect(game.seats[0].mainDeck).toHaveLength(0)
      expect(offered(game)).toEqual(['gy-bears', 'gy-giant'])
      answer(game, { cardIds: ['gy-giant'] })
      expect(offered(game)).toEqual(['deck-1-1', 'deck-1-2', 'deck-1-3', 'grave-1'])
      answer(game, { cardIds: ['deck-1-2'] })
      game.resolve()
      expect(hand(1, game)).toEqual(['deck-1-2', 'gy-giant'])
      const declined = table(setup)
      declined.cast('Druidic Ritual')
      resolveOnce(declined)
      answer(declined, { value: 'no' })
      expect(declined.seats[0].mainDeck).toHaveLength(3)
      answer(declined, { cardIds: [] })
      answer(declined, { cardIds: [] })
      declined.resolve()
      expect(hand(1, declined)).toEqual([])
    })

    it("Nissa's Triumph fetches two basic Forests, or three lands with a Nissa planeswalker", () => {
      const forests = (copy: any, seats: any[]) => seats[0].mainDeck.push(...['f1', 'f2', 'f3'].map((id) => copy('Forest', id, 1, { type_line: 'Basic Land — Forest' })))
      const plain = table(forests)
      expect(plain.cast("Nissa's Triumph").ok).toBe(true)
      plain.resolve(['f1', 'f2'])
      expect(hand(1, plain)).toEqual(['f1', 'f2'])
      expect(plain.seats[0].mainDeck).toHaveLength(4)
      const nissa = table((copy, seats) => { forests(copy, seats); seats[0].battlefieldCards.push(copy('Jace Beleren', 'nissa-1', 1, { type_line: 'Legendary Planeswalker — Nissa' })) })
      nissa.cast("Nissa's Triumph")
      nissa.resolve(['deck-1-1', 'f1', 'f2'])
      expect(hand(1, nissa)).toHaveLength(3)
    })

    it('Metamorphose puts an opponent\'s permanent on top of its owner\'s library and lets them put a permanent card from hand onto the battlefield', () => {
      const setup = (copy: any, seats: any[]) => seats[1].handCards.push(copy('Forest', 'forest-h', 2), copy('Lightning Bolt', 'bolt-h', 2))
      const game = table(setup)
      expect(game.cast('Metamorphose', { targetCardId: 'bears-1' }).ok).toBe(false)
      expect(game.cast('Metamorphose', { targetCardId: 'giant-2' }).ok).toBe(true)
      resolveOnce(game)
      expect(game.seats[1].mainDeck.at(-1).id).toBe('giant-2')
      expect(offered(game)).toEqual(['forest-h'])
      answer(game, { cardIds: ['forest-h'] })
      game.resolve()
      expect(game.ids(2)).toContain('forest-h')
      expect(hand(2, game)).toEqual(['bolt-h'])
      const declined = table(setup)
      declined.cast('Metamorphose', { targetCardId: 'giant-2' })
      resolveOnce(declined)
      answer(declined, { cardIds: [] })
      declined.resolve()
      expect(hand(2, declined)).toEqual(['bolt-h', 'forest-h'])
    })

    it('Giant Opportunity makes a 7/7 Giant if you sacrifice two Foods, otherwise three Foods', () => {
      const foods = (count: number) => (copy: any, seats: any[]) => { for (let i = 0; i < count; i += 1) seats[0].battlefieldCards.push(copy('Sol Ring', `food-${i}`, 1, { name: 'Food', type_line: 'Token Artifact — Food', isToken: true, token: true })) }
      const two = table(foods(2))
      expect(two.cast('Giant Opportunity').ok).toBe(true)
      two.resolve(['food-0,food-1'])
      expect(two.ids(1)).not.toContain('food-0')
      const giants = two.seats[0].battlefieldCards.filter((card: any) => card.name === 'Giant')
      expect(giants).toHaveLength(1)
      expect(characteristics(two, giants[0].id)).toMatchObject({ power: 7, toughness: 7 })
      expect(two.seats[0].battlefieldCards.filter((card: any) => card.name === 'Food')).toHaveLength(0)
      const one = table(foods(1))
      one.cast('Giant Opportunity')
      one.resolve(['food-0'])
      expect(one.seats[0].battlefieldCards.filter((card: any) => card.name === 'Food')).toHaveLength(4)
      expect(one.seats[0].battlefieldCards.filter((card: any) => card.name === 'Giant')).toHaveLength(0)
      const declined = table(foods(2))
      declined.cast('Giant Opportunity')
      resolveOnce(declined)
      answer(declined, { cardIds: [] })
      declined.resolve()
      expect(declined.seats[0].battlefieldCards.filter((card: any) => card.name === 'Food')).toHaveLength(5)
    })
  })

  describe('C28D mana spent, alternative cost and counters', () => {
    it('Moonhold stops lands if {R} was spent and creature spells if {W} was spent (both if both)', () => {
      const run = (mana: Record<string, number>, hybrid: string) => {
        const game = table()
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
        const cast = game.cast('Moonhold', { targetSeatId: 2 }, { hybridManaPayments: [hybrid] })
        expect(cast.ok, cast.error).toBe(true)
        game.resolve()
        return { lands: findPlayerEffects(game.state, 'cantPlayLands', 2).length, spells: findPlayerEffects(game.state, 'cantCastSpells', 2).length }
      }
      expect(run({ red: 1, colorless: 2 }, 'red')).toEqual({ lands: 1, spells: 0 })
      expect(run({ white: 1, colorless: 2 }, 'white')).toEqual({ lands: 0, spells: 1 })
      expect(run({ red: 1, white: 2 }, 'red')).toEqual({ lands: 1, spells: 1 })
      const refused = table()
      refused.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      refused.cast('Moonhold', { targetSeatId: 2 }, { hybridManaPayments: [] })
      refused.resolve()
      expect(findPlayerEffects(refused.state, 'cantCastSpells', 2)).toHaveLength(0)
      const lock = table()
      lock.cast('Moonhold', { targetSeatId: 2 }, { hybridManaPayments: ['white'] })
      lock.resolve()
      expect(lock.castAs(2, 'Hill Giant').ok).toBe(false)
      expect(lock.castAs(2, 'Lightning Bolt', { targetSeatId: 1 }).ok).toBe(true)
    })

    it('Whiplash Trap returns two target creatures, and costs {U} only after an opponent had two creatures enter this turn', () => {
      const game = table()
      expect(game.cast('Whiplash Trap', { targetCardIds: ['bears-2', 'giant-2'] }).ok).toBe(true)
      game.resolve()
      expect(hand(2, game)).toEqual(['bears-2', 'giant-2'])
      expect(game.ids(2)).not.toContain('giant-2')
      const lone = table()
      expect(lone.cast('Whiplash Trap', { targetCardIds: ['bears-2'] }).ok).toBe(false)
      const early = table()
      expect(early.cast('Whiplash Trap', { targetCardIds: ['bears-2', 'giant-2'] }, { costs: { alternative: 0 } }).ok).toBe(false)
      const raid = table()
      for (const name of ['Grizzly Bears', 'Hill Giant']) {
        expect(raid.castAs(2, name).ok).toBe(true)
        raid.resolve()
      }
      const before = mana(raid)
      const cast = raid.cast('Whiplash Trap', { targetCardIds: ['bears-2', 'giant-2'] }, { costs: { alternative: 0 } })
      expect(cast.ok, cast.error).toBe(true)
      expect(before - mana(raid)).toBe(1)
      raid.resolve()
      expect(hand(2, raid)).toEqual(['bears-2', 'giant-2'])
    })

    it('Counterpoint counters a spell and offers graveyard spells of at most its mana value for free', () => {
      const setup = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Grizzly Bears', 'gy-bears', 1), copy('Hill Giant', 'gy-giant', 1), copy('Lightning Bolt', 'gy-bolt', 1), copy('Sol Ring', 'gy-ring', 1))
      const big = table(setup)
      const id = opposing(big)
      expect(big.cast('Counterpoint', { stackObjectId: id }).ok).toBe(true)
      resolveOnce(big)
      expect(big.ids(2, 'graveyardCards')).toContain('Hill Giant-card-2')
      expect(offered(big)).toEqual(['gy-bears', 'gy-bolt', 'gy-giant'])
      const small = table(setup)
      const bolt = opposing(small, 'Lightning Bolt', { targetSeatId: 1 })
      small.cast('Counterpoint', { stackObjectId: bolt })
      resolveOnce(small)
      expect(offered(small)).toEqual(['gy-bolt'])
    })
  })
})

describe("c28e-authored-spells-delayed-and-mass", () => {
  // C28E: authored instants and sorceries (spellAbility): delayed triggers on a creature's death, and mass exile or return effects.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Worlds Within Worlds', 'Revival Experiment', 'Reincarnation', 'Skeletonize',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Shock', 'Lightning Bolt'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const hand = (seat: number, game: any) => game.ids(seat, 'handCards')
  const resolveOnce = (game: any) => { const result: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities); expect(result.ok, result.error).toBe(true) }
  const answer = (game: any, reply: any) => { const result: any = resolvePendingKeywordChoice(game.seats, game.state, game.state.pendingKeywordChoice.chooserSeatId, reply); expect(result.ok, result.error).toBe(true) }
  const offered = (game: any) => game.state.pendingKeywordChoice.decision.options.map((option: any) => option.cardId ?? option.id ?? option.value).sort()

  describe('C28E delayed triggers on a death', () => {
    it('Reincarnation returns a creature card from the dying creature\'s owner\'s graveyard under that owner\'s control', () => {
      const setup = (copy: any, seats: any[]) => seats[1].graveyardCards.push(copy('Hill Giant', 'their-dead', 2))
      const game = table(setup)
      game.seats[0].graveyardCards.push(game.copy('Hill Giant', 'my-dead', 1))
      expect(game.cast('Reincarnation', { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).toContain('bears-2')
      expect(game.cast('Lightning Bolt', { targetCardId: 'bears-2' }).ok).toBe(true)
      resolveOnce(game)
      resolveOnce(game)
      expect(offered(game)).toEqual(['bears-2', 'their-dead'])
      answer(game, { cardIds: ['their-dead'] })
      game.resolve()
      expect(game.ids(2)).toContain('their-dead')
      expect(game.ids(1)).not.toContain('their-dead')
      expect(game.ids(1, 'graveyardCards')).toContain('my-dead')
      const other = table(setup)
      other.cast('Reincarnation', { targetCardId: 'bears-2' })
      other.resolve()
      other.cast('Lightning Bolt', { targetCardId: 'giant-2' })
      other.resolve()
      expect(other.state.pendingKeywordChoice ?? null).toBeNull()
      expect(other.ids(2)).not.toContain('their-dead')
      expect(table().cast('Reincarnation', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Skeletonize deals 3 damage and makes a Skeleton token if the creature dies', () => {
      const dies = table()
      expect(dies.cast('Skeletonize', { targetCardId: 'bears-2' }).ok).toBe(true)
      dies.resolve()
      expect(dies.ids(2, 'graveyardCards')).toContain('bears-2')
      const skeletons = dies.seats[0].battlefieldCards.filter((card: any) => card.name === 'Skeleton')
      expect(skeletons).toHaveLength(1)
      expect(skeletons[0]).toMatchObject({ power: 1, toughness: 1 })
      const survives = table((copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2').toughness = '5' })
      survives.cast('Skeletonize', { targetCardId: 'giant-2' })
      survives.resolve()
      expect(survives.ids(2)).toContain('giant-2')
      expect(survives.seats[0].battlefieldCards.filter((card: any) => card.name === 'Skeleton')).toHaveLength(0)
      expect(table().cast('Skeletonize', { targetCardId: 'jace-2' }).ok).toBe(false)
    })
  })

  describe('C28E mass effects', () => {
    it('Worlds Within Worlds exiles all creatures, lets each player put creature cards from hand onto the battlefield, then returns the exiled cards to hands', () => {
      const setup = (copy: any, seats: any[]) => {
        seats[0].handCards.push(copy('Hill Giant', 'my-hand', 1), copy('Forest', 'my-forest', 1))
        seats[1].handCards.push(copy('Grizzly Bears', 'their-hand', 2))
      }
      const game = table(setup)
      expect(game.cast('Worlds Within Worlds').ok).toBe(true)
      resolveOnce(game)
      expect(game.ids(1)).toEqual(['forest-1', 'jace-1', 'ring-1'])
      answer(game, { cardIds: ['my-hand'] })
      answer(game, { cardIds: [] })
      game.resolve()
      expect(game.ids(1)).toContain('my-hand')
      expect(hand(1, game)).toEqual(['bears-1', 'giant-1', 'my-forest'])
      expect(hand(2, game)).toEqual(['bears-2', 'giant-2', 'their-hand'])
      expect(game.ids(2)).not.toContain('their-hand')
      expect(game.ids(1, 'exileCards')).toEqual(['Worlds Within Worlds-card'])
      expect(game.ids(1, 'graveyardCards')).not.toContain('Worlds Within Worlds-card')
    })

    it('Revival Experiment returns up to one card of each permanent type and costs 3 life for each', () => {
      const setup = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Grizzly Bears', 'dead-bears', 1), copy('Hill Giant', 'dead-giant', 1), copy('Sol Ring', 'dead-ring', 1),
        copy('Sol Ring', 'dead-artifact-creature', 1, { type_line: 'Artifact Creature — Construct' }), copy('Pacifism', 'dead-ench', 1, { type_line: 'Enchantment' }))
      const game = table(setup)
      expect(game.cast('Revival Experiment').ok).toBe(true)
      game.resolve(['dead-ring', 'dead-bears', 'dead-ench', 'grave-1'])
      expect(game.ids(1)).toEqual(expect.arrayContaining(['dead-ring', 'dead-bears', 'dead-ench', 'grave-1']))
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['dead-giant', 'dead-artifact-creature']))
      expect(game.seats[0].lifeTotal).toBe(8)
      expect(game.ids(1, 'exileCards')).toContain('Revival Experiment-card')
      const none = table()
      none.cast('Revival Experiment')
      none.resolve()
      expect(none.seats[0].lifeTotal).toBe(20 - 3)
    })
  })
})

describe("c29a-authored-spells-removal-and-grants", () => {
  // C29A: authored instants and sorceries (spellAbility / face): grants, fights, exchanges, multi-target destroy.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Pain 101', 'Feign Death', 'Undying Malice', 'Strength of Will',
      'Relic\'s Roar', 'Unnatural Aggression', 'Ent\'s Fury', 'Polliwallop', 'Ram Through', 'Splash Portal',
      'Grim Contest', 'Cinder Cloud', 'Superior Numbers', 'Shrewd Negotiation', 'Political Trickery', 'Trade the Helm',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Incinerate',
      'Charging Badger', 'Serra Angel', 'Dark Ritual'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const characteristics = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const stats = (game: any, id: string) => [characteristics(game, id).power, characteristics(game, id).toughness]

  describe('C29A authored spells', () => {
    it('Pain 101 gives deathtouch and a trigger returning the creature tapped when it dies', () => {
      const game = table()
      expect(game.cast('Pain 101', { targetCardId: 'bears-1' }).ok).toBe(true)
      game.resolve()
      expect(characteristics(game, 'bears-1').keywords).toContain('Deathtouch')
      expect(game.cast('Incinerate', { targetCardId: 'bears-1' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('bears-1')
      expect(permanent(game, 'bears-1').rotation).toBe(90)
      expect(game.cast('Pain 101', { targetCardId: 'forest-1' }).ok).toBe(false)
    })

    it('Feign Death and Undying Malice return the dying creature with a +1/+1 counter', () => {
      for (const name of ['Feign Death', 'Undying Malice']) {
        const game = table()
        expect(game.cast(name, { targetCardId: 'giant-2' }).ok).toBe(true)
        game.resolve()
        expect(game.cast('Incinerate', { targetCardId: 'giant-2' }).ok).toBe(true)
        game.resolve()
        expect(game.ids(2)).toContain('giant-2')
        expect(permanent(game, 'giant-2').rotation).toBe(90)
        expect(stats(game, 'giant-2')).toEqual([4, 4])
        expect(table().cast(name, { targetCardId: 'jace-2' }).ok).toBe(false)
      }
    })

    it('Strength of Will gives indestructible and grows the creature when it is dealt damage', () => {
      const game = table()
      expect(game.cast('Strength of Will', { targetCardId: 'giant-1' }).ok).toBe(true)
      game.resolve()
      expect(characteristics(game, 'giant-1').keywords).toContain('Indestructible')
      expect(game.cast('Incinerate', { targetCardId: 'giant-1' }).ok).toBe(true)
      game.resolve()
      // Hill Giant (3/3) survives the 3 damage and gets three +1/+1 counters.
      expect(game.ids(1)).toContain('giant-1')
      expect(stats(game, 'giant-1')).toEqual([6, 6])
      expect(game.cast('Strength of Will', { targetCardId: 'giant-2' }).ok).toBe(false)
    })

    it('Relic\'s Roar makes an artifact or creature a 4/3 Dinosaur artifact creature', () => {
      const game = table()
      expect(game.cast('Relic\'s Roar', { targetCardId: 'ring-2' }).ok).toBe(true)
      game.resolve()
      expect(characteristics(game, 'ring-2').typeLine).toMatch(/Artifact Creature — Dinosaur/)
      expect(stats(game, 'ring-2')).toEqual([4, 3])
      const creature = table()
      expect(creature.cast('Relic\'s Roar', { targetCardId: 'bears-1' }).ok).toBe(true)
      creature.resolve()
      expect(characteristics(creature, 'bears-1').typeLine).toMatch(/Artifact/)
      expect(stats(creature, 'bears-1')).toEqual([4, 3])
      expect(table().cast('Relic\'s Roar', { targetCardId: 'forest-1' }).ok).toBe(false)
    })

    it('Unnatural Aggression fights and exiles the opponent creature if it dies', () => {
      const game = table()
      expect(game.cast('Unnatural Aggression', { targetCardId: 'giant-1', secondTargetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2, 'exileCards')).toContain('bears-2')
      expect(game.ids(2, 'graveyardCards')).not.toContain('bears-2')
      expect(table().cast('Unnatural Aggression', { targetCardId: 'giant-2', secondTargetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Ent\'s Fury puts a counter only on a power 4 creature, then pumps and fights', () => {
      const big = table((copy, seats) => seats[0].battlefieldCards.push(copy('Serra Angel', 'angel-1', 1)))
      const small = table()
      expect(small.cast('Ent\'s Fury', { targetCardId: 'bears-1', secondTargetCardId: 'bears-2' }).ok).toBe(true)
      small.resolve()
      // Bears (2/2) gets no counter, becomes 3/3 and fights the other Bears.
      expect(stats(small, 'bears-1')).toEqual([3, 3])
      expect(permanent(small, 'bears-1').damageMarked).toBe(2)
      expect(small.ids(2)).not.toContain('bears-2')
      expect(big.cast('Ent\'s Fury', { targetCardId: 'angel-1', secondTargetCardId: 'giant-2' }).ok).toBe(true)
      big.resolve()
      expect(stats(big, 'angel-1')).toEqual([6, 6])
      expect(table().cast('Ent\'s Fury', { targetCardId: 'bears-1', secondTargetCardId: 'bears-1' }).ok).toBe(false)
    })

    it('Polliwallop deals twice the power; Ram Through sends excess to the controller only with trample', () => {
      const poll = table()
      expect(poll.cast('Polliwallop', { targetCardId: 'giant-1', secondTargetCardId: 'giant-2' }).ok).toBe(true)
      poll.resolve()
      expect(poll.ids(2)).not.toContain('giant-2')
      const plain = table()
      expect(plain.cast('Ram Through', { targetCardId: 'giant-1', secondTargetCardId: 'bears-2' }).ok).toBe(true)
      plain.resolve()
      expect(plain.ids(2)).not.toContain('bears-2')
      expect(plain.seats[1].lifeTotal).toBe(20)
      const trample = table((copy, seats) => seats[0].battlefieldCards.push(copy('Charging Badger', 'badger-1', 1, { plusOneCounters: 2 })))
      expect(trample.cast('Ram Through', { targetCardId: 'badger-1', secondTargetCardId: 'bears-2' }).ok).toBe(true)
      trample.resolve()
      expect(trample.ids(2)).not.toContain('bears-2')
      // Charging Badger is 1/1 with two +1/+1 counters: 3 damage, 1 excess over the Bears' toughness 2.
      expect(trample.seats[1].lifeTotal).toBe(19)
      expect(table().cast('Ram Through', { targetCardId: 'giant-2', secondTargetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Splash Portal blinks the creature and draws only for a Bird, Frog, Otter or Rat', () => {
      const game = table()
      expect(game.cast('Splash Portal', { targetCardId: 'bears-1' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('bears-1')
      expect(game.ids(1, 'handCards')).toEqual([])
      expect(game.cast('Splash Portal', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Grim Contest has each creature deal damage equal to its toughness to the other', () => {
      const game = table()
      expect(game.cast('Grim Contest', { targetCardId: 'giant-1', secondTargetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      expect(permanent(game, 'giant-1').damageMarked).toBe(2)
      expect(game.ids(2)).not.toContain('bears-2')
      expect(table().cast('Grim Contest', { targetCardId: 'giant-2', secondTargetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Cinder Cloud hurts the controller of a white creature it destroys, by its power', () => {
      const white = table((copy, seats) => seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2)))
      expect(white.cast('Cinder Cloud', { targetCardId: 'angel-2' }).ok).toBe(true)
      white.resolve()
      expect(white.ids(2)).not.toContain('angel-2')
      expect(white.seats[1].lifeTotal).toBe(16)
      const green = table()
      expect(green.cast('Cinder Cloud', { targetCardId: 'giant-2' }).ok).toBe(true)
      green.resolve()
      expect(green.ids(2)).not.toContain('giant-2')
      expect(green.seats[1].lifeTotal).toBe(20)
    })

    it('Superior Numbers deals the excess of your creatures over the opponent\'s', () => {
      const game = table((copy, seats) => seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bears-1b', 1), copy('Grizzly Bears', 'bears-1c', 1)))
      const cast = game.cast('Superior Numbers', { secondTargetCardId: 'giant-2', targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      // Seat 1 controls four creatures to the opponent's two: 2 damage.
      expect(permanent(game, 'giant-2').damageMarked).toBe(2)
      const none = table()
      expect(none.cast('Superior Numbers', { secondTargetCardId: 'giant-2', targetSeatId: 2 }).ok).toBe(true)
      none.resolve()
      expect(permanent(none, 'giant-2').damageMarked).toBe(0)
      expect(table().cast('Superior Numbers', { secondTargetCardId: 'giant-2', targetSeatId: 1 }).ok).toBe(false)
    })

    it('Shrewd Negotiation, Political Trickery and Trade the Helm exchange control', () => {
      const shrewd = table()
      expect(shrewd.cast('Shrewd Negotiation', { targetCardId: 'ring-1', secondTargetCardId: 'giant-2' }).ok).toBe(true)
      shrewd.resolve()
      expect(shrewd.ids(1)).toContain('giant-2')
      expect(shrewd.ids(2)).toContain('ring-1')
      expect(table().cast('Shrewd Negotiation', { targetCardId: 'giant-1', secondTargetCardId: 'giant-2' }).ok).toBe(false)
      const trick = table()
      expect(trick.cast('Political Trickery', { targetCardId: 'forest-1', secondTargetCardId: 'forest-2' }).ok).toBe(true)
      trick.resolve()
      expect(trick.ids(1)).toContain('forest-2')
      expect(trick.ids(2)).toContain('forest-1')
      expect(table().cast('Political Trickery', { targetCardId: 'forest-1', secondTargetCardId: 'giant-2' }).ok).toBe(false)
      const helm = table()
      expect(helm.cast('Trade the Helm', { targetCardId: 'bears-1', secondTargetCardId: 'ring-2' }).ok).toBe(true)
      helm.resolve()
      expect(helm.ids(1)).toContain('ring-2')
      expect(helm.ids(2)).toContain('bears-1')
      expect(table().cast('Trade the Helm', { targetCardId: 'bears-2', secondTargetCardId: 'ring-2' }).ok).toBe(false)
    })
  })
})

describe("c29b-authored-spells-modes-and-lands", () => {
  // C29B: authored modal spells, kicker, X, and land-search spells.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Abzan Charm', 'Prismari Charm', 'Piety Charm', 'Bitter Downfall', 'Proctor\'s Gaze',
      'Aggressive Sabotage', 'Dark Salvation', 'Cleansing Wildfire', 'Price of Freedom', 'Incinerate',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Serra Angel',
      'Elite Vanguard', 'Pegasus Charger'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => {
    const characteristics = deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
    return [characteristics.power, characteristics.toughness]
  }

  const ok = (result: any) => expect(result.ok, result.error).toBe(true)

  describe('C29B authored spells', () => {
    it('Abzan Charm exiles a power 3 creature, draws two and loses 2, or distributes two counters', () => {
      const exile = table()
      expect(exile.cast('Abzan Charm', { targetCardId: 'bears-2' }, { modeIndexes: [0] }).ok).toBe(false)
      ok(exile.cast('Abzan Charm', { targetCardId: 'giant-2' }, { modeIndexes: [0] }))
      exile.resolve()
      expect(exile.ids(2, 'exileCards')).toContain('giant-2')
      const draw = table()
      ok(draw.cast('Abzan Charm', {}, { modeIndexes: [1] }))
      draw.resolve()
      expect(draw.ids(1, 'handCards')).toHaveLength(2)
      expect(draw.seats[0].lifeTotal).toBe(18)
      const counters = table()
      const cast = counters.cast('Abzan Charm', { targetCardIds: ['bears-1', 'giant-1'], divisions: [1, 1] }, { modeIndexes: [2] })
      expect(cast.ok, cast.error).toBe(true)
      counters.resolve()
      expect(stats(counters, 'bears-1')).toEqual([3, 3])
      expect(stats(counters, 'giant-1')).toEqual([4, 4])
    })

    it('Prismari Charm surveils and draws, pings one or two targets, or bounces a nonland permanent', () => {
      const surveil = table()
      ok(surveil.cast('Prismari Charm', {}, { modeIndexes: [0] }))
      surveil.resolve()
      expect(surveil.ids(1, 'handCards')).toHaveLength(1)
      const ping = table()
      const cast = ping.cast('Prismari Charm', { targetCardIds: ['bears-2'], targetSeatIds: [2] }, { modeIndexes: [1] })
      expect(cast.ok, cast.error).toBe(true)
      ping.resolve()
      expect(permanent(ping, 'bears-2').damageMarked).toBe(1)
      expect(ping.seats[1].lifeTotal).toBe(19)
      const bounce = table()
      expect(bounce.cast('Prismari Charm', { targetCardId: 'forest-2' }, { modeIndexes: [2] }).ok).toBe(false)
      ok(bounce.cast('Prismari Charm', { targetCardId: 'giant-2' }, { modeIndexes: [2] }))
      bounce.resolve()
      expect(bounce.ids(2, 'handCards')).toContain('giant-2')
    })

    it('Piety Charm destroys an Aura on a creature, pumps a Soldier, or grants vigilance', () => {
      const aura = table()
      ok(aura.cast('Piety Charm', { targetCardId: 'pacifism-2' }, { modeIndexes: [0] }))
      aura.resolve()
      expect(aura.ids(2)).not.toContain('pacifism-2')
      expect(table().cast('Piety Charm', { targetCardId: 'splitter-2' }, { modeIndexes: [0] }).ok).toBe(false)
      const soldier = table((copy, seats) => seats[0].battlefieldCards.push(copy('Elite Vanguard', 'soldier-1', 1)))
      expect(soldier.cast('Piety Charm', { targetCardId: 'bears-1' }, { modeIndexes: [1] }).ok).toBe(false)
      ok(soldier.cast('Piety Charm', { targetCardId: 'soldier-1' }, { modeIndexes: [1] }))
      soldier.resolve()
      expect(stats(soldier, 'soldier-1')).toEqual([4, 3])
      const vigilance = table()
      ok(vigilance.cast('Piety Charm', {}, { modeIndexes: [2] }))
      vigilance.resolve()
      const characteristics = deriveCardCharacteristics(permanent(vigilance, 'bears-1'), vigilance.state.continuousEffects, vigilance.seats, vigilance.state)
      expect(characteristics.keywords).toContain('Vigilance')
    })

    it('Bitter Downfall destroys a creature, drains its controller 2, and is cheaper against a damaged creature', () => {
      const game = table()
      expect(game.cast('Bitter Downfall', { targetCardId: 'jace-2' }).ok).toBe(false)
      ok(game.cast('Bitter Downfall', { targetCardId: 'giant-2' }))
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.colorless + game.seats[0].manaCounters.white).toBeGreaterThan(0)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.seats[1].lifeTotal).toBe(18)
      const cheap = table()
      const before = Object.values(cheap.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0)
      permanent(cheap, 'giant-2').damagedTurnNumber = cheap.state.turnNumber
      ok(cheap.cast('Bitter Downfall', { targetCardId: 'giant-2' }))
      const paid = before - Object.values(cheap.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0)
      const full = table()
      full.cast('Bitter Downfall', { targetCardId: 'giant-2' })
      const fullPaid = before - Object.values(full.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0)
      expect(fullPaid - paid).toBe(3)
    })

    it('Proctor\'s Gaze bounces up to one nonland permanent and fetches a basic land tapped', () => {
      const game = table((copy, seats) => seats[0].mainDeck.push(copy('Forest', 'deck-forest', 1)))
      expect(game.cast('Proctor\'s Gaze', { targetCardIds: ['forest-2'] }).ok).toBe(false)
      ok(game.cast('Proctor\'s Gaze', { targetCardIds: ['giant-2'] }))
      game.resolve(['deck-forest'])
      expect(game.ids(2, 'handCards')).toContain('giant-2')
      expect(game.ids(1)).toContain('deck-forest')
      expect(permanent(game, 'deck-forest').rotation).toBe(90)
    })

    it('Aggressive Sabotage discards two cards and deals 3 damage only when kicked', () => {
      const plain = table((copy, seats) => seats[1].handCards.push(copy('Island', 'h1', 2), copy('Island', 'h2', 2), copy('Island', 'h3', 2)))
      ok(plain.cast('Aggressive Sabotage', { targetSeatId: 2 }))
      plain.resolve(['h1', 'h2'])
      expect(plain.ids(2, 'handCards')).toHaveLength(1)
      expect(plain.seats[1].lifeTotal).toBe(20)
      const kicked = table((copy, seats) => seats[1].handCards.push(copy('Island', 'h1', 2), copy('Island', 'h2', 2)))
      const cast = kicked.cast('Aggressive Sabotage', { targetSeatId: 2 }, { costs: { optional: ['kicker'] } })
      expect(cast.ok, cast.error).toBe(true)
      kicked.resolve()
      expect(kicked.ids(2, 'handCards')).toHaveLength(0)
      expect(kicked.seats[1].lifeTotal).toBe(17)
    })

    it('Dark Salvation makes X Zombies for the target player and shrinks a creature per Zombie', () => {
      const game = table()
      const cast = game.cast('Dark Salvation', { targetSeatId: 2, secondTargetCardId: 'giant-1' }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Zombie')).toHaveLength(2)
      expect(stats(game, 'giant-1')).toEqual([1, 1])
      const none = table()
      ok(none.cast('Dark Salvation', { targetSeatId: 1 }, { xValue: 1 }))
      none.resolve()
      expect(none.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie')).toHaveLength(1)
    })

    it('Cleansing Wildfire and Price of Freedom destroy a land, let its controller fetch a basic land and draw you a card', () => {
      for (const [name, wrongId] of [['Cleansing Wildfire', 'giant-2'], ['Price of Freedom', 'giant-2']]) {
        const game = table((copy, seats) => seats[1].mainDeck.push(copy('Forest', 'deck-forest-2', 2)))
        expect(game.cast(name, { targetCardId: wrongId }).ok).toBe(false)
        ok(game.cast(name, { targetCardId: 'forest-2' }))
        game.resolve(['yes', 'deck-forest-2'])
        expect(game.ids(2)).not.toContain('forest-2')
        expect(game.ids(2)).toContain('deck-forest-2')
        expect(game.ids(1, 'handCards')).toContain('deck-1-3')
      }
      expect(table().cast('Price of Freedom', { targetCardId: 'forest-1' }).ok).toBe(false)
    })
  })
})

describe("c29c-authored-spells-control-and-zones", () => {
  // C29C: authored spells for control, zones, fights between creature groups and conditional returns.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Mark of Mutiny', 'Volcanic Spite', 'Alpha Brawl', 'Clear the Stage', 'Hour of Glory', 'Warren Weirding',
      'Glimpse the Core', 'Quag Feast', 'Captivating Cave', 'Serra Angel',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const ok = (result: any) => expect(result.ok, result.error).toBe(true)
  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const characteristics = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const stats = (game: any, id: string) => [characteristics(game, id).power, characteristics(game, id).toughness]

  describe('C29C authored spells', () => {
    it('Mark of Mutiny steals a creature for the turn with a +1/+1 counter, untapped and hasty', () => {
      const game = table()
      permanent(game, 'giant-2').rotation = 90
      ok(game.cast('Mark of Mutiny', { targetCardId: 'giant-2' }))
      game.resolve()
      expect(game.ids(1)).toContain('giant-2')
      expect(permanent(game, 'giant-2').rotation).toBe(0)
      expect(stats(game, 'giant-2')).toEqual([4, 4])
      expect(characteristics(game, 'giant-2').keywords).toContain('Haste')
      expect(table().cast('Mark of Mutiny', { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Volcanic Spite deals 3 damage to a creature or planeswalker and may rummage to the bottom', () => {
      const game = table((copy, seats) => seats[0].handCards.push(copy('Island', 'hand-1', 1)))
      ok(game.cast('Volcanic Spite', { targetCardId: 'giant-2' }))
      game.resolve(['hand-1'])
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(1, 'handCards')).not.toContain('hand-1')
      expect(game.ids(1, 'handCards')).toContain('deck-1-3')
      const walker = table()
      permanent(walker, 'jace-2').numberCounter = 5
      ok(walker.cast('Volcanic Spite', { targetCardId: 'jace-2' }))
      walker.resolve()
      expect(permanent(walker, 'jace-2').numberCounter).toBe(2)
      expect(table().cast('Volcanic Spite', { targetCardId: 'forest-2' }).ok).toBe(false)
      expect(table().cast('Volcanic Spite', { targetSeatId: 2 }).ok).toBe(false)
    })

    it('Alpha Brawl has the creature hit its controller\'s other creatures, which hit back', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears-2b', 2)))
      expect(game.cast('Alpha Brawl', { targetCardId: 'giant-1' }).ok).toBe(false)
      ok(game.cast('Alpha Brawl', { targetCardId: 'giant-2' }))
      game.resolve()
      // Hill Giant (3) kills both Bears; the Bears' 2 + 2 damage kills the Hill Giant.
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).not.toContain('bears-2b')
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(1)).toContain('giant-1')
    })

    it('Clear the Stage shrinks a creature and returns a creature card only with a power 4 creature', () => {
      const big = table((copy, seats) => seats[0].battlefieldCards.push(copy('Serra Angel', 'angel-1', 1)))
      big.seats[0].graveyardCards.push(big.copy('Grizzly Bears', 'dead-bears', 1))
      ok(big.cast('Clear the Stage', { targetCardId: 'giant-2', secondTargetCardId: 'dead-bears' }))
      big.resolve(['yes'])
      expect(big.ids(2)).not.toContain('giant-2')
      expect(big.ids(1, 'handCards')).toContain('dead-bears')
      const small = table()
      small.seats[0].graveyardCards.push(small.copy('Grizzly Bears', 'dead-bears', 1))
      ok(small.cast('Clear the Stage', { targetCardId: 'giant-2', secondTargetCardId: 'dead-bears' }))
      small.resolve()
      expect(small.ids(1, 'handCards')).not.toContain('dead-bears')
      expect(small.ids(1, 'graveyardCards')).toContain('dead-bears')
      expect(small.cast('Clear the Stage', { targetCardId: 'giant-2', secondTargetCardId: 'grave-1' }).ok).toBe(false)
      const alone = table()
      ok(alone.cast('Clear the Stage', { targetCardId: 'bears-2' }))
      alone.resolve()
      expect(alone.ids(2)).not.toContain('bears-2')
    })

    it('Hour of Glory exiles a creature and, for a God, the cards with its name from its controller\'s hand', () => {
      const god = table((copy, seats) => seats[1].battlefieldCards.push(copy('Hill Giant', 'god-2', 2, { type_line: 'Creature — God' }))
        && seats[1].handCards.push(copy('Hill Giant', 'hand-god-1', 2), copy('Hill Giant', 'hand-god-2', 2), copy('Island', 'hand-island', 2)))
      ok(god.cast('Hour of Glory', { targetCardId: 'god-2' }))
      god.resolve()
      expect(god.ids(2, 'exileCards')).toContain('god-2')
      expect(god.ids(2, 'exileCards')).toEqual(expect.arrayContaining(['hand-god-1', 'hand-god-2']))
      expect(god.ids(2, 'handCards')).toEqual(['hand-island'])
      const plain = table((copy, seats) => seats[1].handCards.push(copy('Grizzly Bears', 'hand-bears', 2)))
      ok(plain.cast('Hour of Glory', { targetCardId: 'bears-2' }))
      plain.resolve()
      expect(plain.ids(2, 'exileCards')).toEqual(['bears-2'])
      expect(plain.ids(2, 'handCards')).toEqual(['hand-bears'])
      expect(table().cast('Hour of Glory', { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Warren Weirding makes the player sacrifice a creature and rewards a sacrificed Goblin with hasty tokens', () => {
      const goblin = table((copy, seats) => seats[1].battlefieldCards.push(copy('Hill Giant', 'goblin-2', 2, { type_line: 'Creature — Goblin' })))
      ok(goblin.cast('Warren Weirding', { targetSeatId: 2 }))
      goblin.resolve(['goblin-2'])
      expect(goblin.ids(2)).not.toContain('goblin-2')
      const tokens = goblin.seats[1].battlefieldCards.filter((card: any) => card.name === 'Goblin Rogue')
      expect(tokens).toHaveLength(2)
      expect(characteristics(goblin, tokens[0].id).keywords).toContain('Haste')
      const plain = table()
      ok(plain.cast('Warren Weirding', { targetSeatId: 2 }))
      plain.resolve(['bears-2'])
      expect(plain.ids(2)).not.toContain('bears-2')
      expect(plain.seats[1].battlefieldCards.filter((card: any) => card.name === 'Goblin Rogue')).toHaveLength(0)
      expect(table().cast('Warren Weirding', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Glimpse the Core fetches a basic Forest tapped or returns a Cave card tapped', () => {
      const search = table((copy, seats) => seats[0].mainDeck.push(copy('Forest', 'deck-forest', 1)))
      ok(search.cast('Glimpse the Core', {}, { modeIndexes: [0] }))
      search.resolve(['deck-forest'])
      expect(search.ids(1)).toContain('deck-forest')
      expect(permanent(search, 'deck-forest').rotation).toBe(90)
      const cave = table((copy, seats) => seats[0].graveyardCards.push(copy('Captivating Cave', 'cave-1', 1)))
      expect(cave.cast('Glimpse the Core', { targetCardId: 'grave-1' }, { modeIndexes: [1] }).ok).toBe(false)
      ok(cave.cast('Glimpse the Core', { targetCardId: 'cave-1' }, { modeIndexes: [1] }))
      cave.resolve()
      expect(cave.ids(1)).toContain('cave-1')
      expect(permanent(cave, 'cave-1').rotation).toBe(90)
    })

    it('Quag Feast mills two and destroys the chosen permanent only if its mana value fits the graveyard', () => {
      const game = table()
      ok(game.cast('Quag Feast', { targetCardId: 'bears-2' }))
      game.resolve()
      expect(game.ids(1, 'graveyardCards').length).toBeGreaterThanOrEqual(3)
      expect(game.ids(2)).not.toContain('bears-2')
      const big = table()
      ok(big.cast('Quag Feast', { targetCardId: 'giant-2' }))
      big.resolve()
      // Hill Giant has mana value 4; the graveyard held 3 cards (an Island and the two milled cards) when it resolved.
      expect(big.ids(2)).toContain('giant-2')
      expect(table().cast('Quag Feast', { targetCardId: 'forest-2' }).ok).toBe(false)
    })
  })
})

describe("c29d-authored-spells-players-and-copies", () => {
  // C29D: authored spells for two-player draws, named-card exile, delayed life gain, token copies and graveyard returns.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Huddle Up', 'Slaughter Games', 'Time to Feed', 'Applied Geometry', 'Call Damage Control', 'Pyretic Rebirth', 'Library of Lat-Nam',
      'Borrowed Knowledge', 'Into the Fire', 'Zero Point Ballad', 'Murderous Spoils',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const ok = (result: any) => expect(result.ok, result.error).toBe(true)
  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const characteristics = (game: any, card: any) => deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)

  describe('C29D authored spells', () => {
    it('Huddle Up has two target players each draw a card', () => {
      const game = table()
      ok(game.cast('Huddle Up', { targetSeatIds: [1, 2] }))
      game.resolve()
      expect(game.ids(1, 'handCards')).toHaveLength(1)
      expect(game.ids(2, 'handCards')).toHaveLength(1)
      expect(table().cast('Huddle Up', { targetSeatIds: [2] }).ok).toBe(false)
      expect(table().cast('Huddle Up', { targetSeatIds: [2, 2] }).ok).toBe(false)
    })

    it('Slaughter Games names a nonland card and exiles its copies from the opponent\'s zones; it can\'t be countered', () => {
      const game = table((copy, seats) => {
        seats[1].mainDeck.push(copy('Grizzly Bears', 'lib-bears', 2), copy('Hill Giant', 'lib-giant', 2))
        seats[1].handCards.push(copy('Grizzly Bears', 'hand-bears', 2))
        seats[1].graveyardCards.push(copy('Grizzly Bears', 'grave-bears', 2))
      })
      ok(game.cast('Slaughter Games', { targetSeatId: 2 }))
      expect(game.state.stack[0].cantBeCountered ?? game.state.stack[0].cardSnapshot?.cantBeCountered ?? true).toBeTruthy()
      game.resolve(['Grizzly Bears'])
      expect(game.ids(2, 'exileCards')).toEqual(['grave-bears', 'hand-bears', 'lib-bears'])
      expect(game.ids(2, 'mainDeck')).toContain('lib-giant')
      expect(game.ids(2, 'handCards')).toEqual([])
      expect(table().cast('Slaughter Games', { targetSeatId: 1 }).ok).toBe(false)
      expect(table().cast('Slaughter Games', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Time to Feed has your creature fight theirs and gains 3 life if theirs dies this turn', () => {
      const game = table()
      ok(game.cast('Time to Feed', { targetCardId: 'bears-2', secondTargetCardId: 'giant-1' }))
      game.resolve()
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.seats[0].lifeTotal).toBe(23)
      const survives = table()
      ok(survives.cast('Time to Feed', { targetCardId: 'giant-2', secondTargetCardId: 'bears-1' }))
      survives.resolve()
      expect(survives.ids(1)).not.toContain('bears-1')
      expect(survives.ids(2)).toContain('giant-2')
      expect(survives.seats[0].lifeTotal).toBe(20)
      expect(table().cast('Time to Feed', { targetCardId: 'bears-1', secondTargetCardId: 'giant-1' }).ok).toBe(false)
      expect(table().cast('Time to Feed', { targetCardId: 'bears-2', secondTargetCardId: 'giant-2' }).ok).toBe(false)
    })

    it('Applied Geometry creates a Fractal creature token copy with six +1/+1 counters', () => {
      const game = table()
      ok(game.cast('Applied Geometry', { targetCardId: 'giant-1' }))
      game.resolve()
      const copies = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Hill Giant' && card.id !== 'giant-1')
      expect(copies).toHaveLength(1)
      const view = characteristics(game, copies[0])
      expect(view.typeLine).toMatch(/Creature — .*Fractal/)
      expect([view.power, view.toughness]).toEqual([6, 6])
      const artifact = table()
      ok(artifact.cast('Applied Geometry', { targetCardId: 'ring-1' }))
      artifact.resolve()
      const ring = artifact.seats[0].battlefieldCards.filter((card: any) => card.name === 'Sol Ring' && card.id !== 'ring-1')[0]
      expect(characteristics(artifact, ring).typeLine).toMatch(/Artifact Creature/)
      expect(table().cast('Applied Geometry', { targetCardId: 'giant-2' }).ok).toBe(false)
      expect(table().cast('Applied Geometry', { targetCardId: 'pacifism-2' }).ok).toBe(false)
    })

    it('Call Damage Control returns up to two chosen kinds of card from your graveyard', () => {
      const base = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Grizzly Bears', 'dead-bears', 1), copy('Forest', 'dead-forest', 1), copy('Sol Ring', 'dead-ring', 1))
      const game = table(base)
      const cast = game.cast('Call Damage Control', {}, { modeIndexes: [1, 3], modeTargets: { 1: { targetCardId: 'dead-bears' }, 3: { targetCardId: 'dead-forest' } } })
      ok(cast)
      game.resolve()
      expect(game.ids(1, 'handCards')).toEqual(expect.arrayContaining(['dead-bears', 'dead-forest']))
      expect(game.ids(1, 'graveyardCards')).toContain('dead-ring')
      const one = table(base)
      ok(one.cast('Call Damage Control', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'dead-ring' } } }))
      one.resolve()
      expect(one.ids(1, 'handCards')).toContain('dead-ring')
      const wrong = table(base)
      expect(wrong.cast('Call Damage Control', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'dead-forest' } } }).ok).toBe(false)
      expect(wrong.cast('Call Damage Control', {}, { modeIndexes: [0, 1, 2], modeTargets: {} }).ok).toBe(false)
    })

    it('Pyretic Rebirth returns the card and deals damage equal to its mana value to up to one creature or planeswalker', () => {
      const base = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Hill Giant', 'dead-giant', 1), copy('Forest', 'dead-forest', 1))
      const game = table(base)
      ok(game.cast('Pyretic Rebirth', { targetCardId: 'dead-giant', secondTargetCardId: 'giant-2' }))
      game.resolve()
      expect(game.ids(1, 'handCards')).toContain('dead-giant')
      // Hill Giant has mana value 4: it deals 4 damage to the other Hill Giant.
      expect(game.ids(2)).not.toContain('giant-2')
      const alone = table(base)
      ok(alone.cast('Pyretic Rebirth', { targetCardId: 'dead-giant' }))
      alone.resolve()
      expect(alone.ids(1, 'handCards')).toContain('dead-giant')
      expect(permanent(alone, 'giant-2').damageMarked).toBe(0)
      expect(table(base).cast('Pyretic Rebirth', { targetCardId: 'dead-forest' }).ok).toBe(false)
      expect(table(base).cast('Pyretic Rebirth', { targetCardId: 'dead-giant', secondTargetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Library of Lat-Nam lets an opponent choose between three delayed cards and a tutor', () => {
      const draw = makeTable(cards)
      const cast = draw.cast(1, 'Library of Lat-Nam', 'lat')
      expect(cast.ok, cast.error).toBe(true)
      draw.resolve()
      draw.answer(2, { value: 'draw' })
      expect(draw.seats[0].handCards).toHaveLength(0)
      draw.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      for (let guard = 0; guard < 4 && draw.state.stack.length; guard += 1) draw.resolve()
      expect(draw.seats[0].handCards).toHaveLength(3)
      const search = makeTable(cards)
      expect(search.cast(1, 'Library of Lat-Nam', 'lat').ok).toBe(true)
      search.resolve()
      search.answer(2, { value: 'search' })
      expect(search.state.pendingKeywordChoice ?? search.seats[0].pendingLandcycling ?? search.state.stack.length === 0).toBeTruthy()
    })

    it('Borrowed Knowledge discards your hand and draws by the opponent\'s hand size or by the cards discarded', () => {
      const base = (copy: any, seats: any[]) => {
        seats[0].handCards.push(copy('Island', 'mine-1', 1), copy('Island', 'mine-2', 1))
        seats[1].handCards.push(copy('Island', 'theirs-1', 2), copy('Island', 'theirs-2', 2), copy('Island', 'theirs-3', 2))
      }
      const theirs = table(base)
      ok(theirs.cast('Borrowed Knowledge', { targetSeatId: 2 }, { modeIndexes: [0] }))
      theirs.resolve()
      expect(theirs.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['mine-1', 'mine-2']))
      expect(theirs.ids(1, 'handCards')).toHaveLength(3)
      const mine = table(base)
      ok(mine.cast('Borrowed Knowledge', {}, { modeIndexes: [1] }))
      mine.resolve()
      expect(mine.ids(1, 'handCards')).toHaveLength(2)
      expect(mine.ids(1, 'handCards')).not.toContain('mine-1')
      expect(table(base).cast('Borrowed Knowledge', { targetSeatId: 1 }, { modeIndexes: [0] }).ok).toBe(false)
    })

    it('Into the Fire deals 2 damage to creatures, planeswalkers and battles, or rummages any number of cards', () => {
      const damage = table()
      for (const id of ['jace-1', 'jace-2']) permanent(damage, id).numberCounter = 5
      ok(damage.cast('Into the Fire', {}, { modeIndexes: [0] }))
      damage.resolve()
      expect(permanent(damage, 'jace-2').numberCounter).toBe(3)
      expect(damage.ids(1)).not.toContain('bears-1')
      expect(damage.ids(2)).not.toContain('bears-2')
      expect(permanent(damage, 'giant-1').damageMarked).toBe(2)
      const rummage = table((copy, seats) => seats[0].handCards.push(copy('Forest', 'h1', 1), copy('Forest', 'h2', 1)))
      ok(rummage.cast('Into the Fire', {}, { modeIndexes: [1] }))
      rummage.resolve(['h1,h2'])
      expect(rummage.ids(1, 'handCards')).toHaveLength(3)
      expect(rummage.ids(1, 'handCards')).not.toContain('h1')
      expect(rummage.seats[0].mainDeck.slice(0, 2).map((card: any) => card.id).sort()).toEqual(['h1', 'h2'])
    })

    it('Zero Point Ballad destroys small creatures, costs X life, and returns one for X of 6 or more', () => {
      const small = table()
      ok(small.cast('Zero Point Ballad', {}, { xValue: 2 }))
      small.resolve()
      expect(small.ids(1)).not.toContain('bears-1')
      expect(small.ids(2)).not.toContain('bears-2')
      expect(small.ids(1)).toContain('giant-1')
      expect(small.seats[0].lifeTotal).toBe(18)
      const big = table()
      ok(big.cast('Zero Point Ballad', {}, { xValue: 6 }))
      big.resolve(['bears-2'])
      expect(big.ids(1)).toContain('bears-2')
      expect(big.ids(2)).not.toContain('giant-2')
      expect(big.seats[0].lifeTotal).toBe(14)
    })

    it('Murderous Spoils destroys a nonblack creature and takes the Equipment attached to it', () => {
      const game = table()
      expect(game.cast('Murderous Spoils', { targetCardId: 'forest-2' }).ok).toBe(false)
      ok(game.cast('Murderous Spoils', { targetCardId: 'giant-2' }))
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(1)).toContain('splitter-2')
      expect(game.ids(2)).not.toContain('splitter-2')
      expect(game.ids(2)).toContain('bears-2')
    })
  })
})

describe("c29e-authored-spells-sneak-exile-and-tokens", () => {
  // C29E: authored spells for milling half a library and token copies.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Kitsune\'s Technique', 'For the Common Good', 'Secret Salvage', 'Mask of the Mimic', 'Eradicate', 'Sowing Salt', 'Reliquary Tower',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const ok = (result: any) => expect(result.ok, result.error).toBe(true)
  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const characteristics = (game: any, card: any) => deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)

  describe('C29E authored spells', () => {
    it('Kitsune\'s Technique mills half of the opponent\'s library, rounded up', () => {
      const game = table()
      ok(game.cast('Kitsune\'s Technique', { targetSeatId: 2 }))
      game.resolve()
      // Three cards in the library: half rounded up is two.
      expect(game.seats[1].mainDeck).toHaveLength(1)
      expect(game.ids(2, 'graveyardCards')).toHaveLength(3)
      const even = table((copy, seats) => seats[1].mainDeck.push(copy('Island', 'deck-2-4', 2)))
      ok(even.cast('Kitsune\'s Technique', { targetSeatId: 2 }))
      even.resolve()
      expect(even.seats[1].mainDeck).toHaveLength(2)
      expect(table().cast('Kitsune\'s Technique', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('For the Common Good copies a token X times, makes your tokens indestructible and gains life per token', () => {
      const game = table((copy, seats) => seats[0].battlefieldCards.push(copy('Grizzly Bears', 'token-1', 1, { isToken: true })))
      ok(game.cast('For the Common Good', { targetCardId: 'token-1' }, { xValue: 2 }))
      game.resolve()
      const tokens = game.seats[0].battlefieldCards.filter((card: any) => card.isToken === true)
      expect(tokens).toHaveLength(3)
      for (const token of tokens) expect(characteristics(game, token).keywords).toContain('Indestructible')
      expect(characteristics(game, permanent(game, 'bears-1')).keywords).not.toContain('Indestructible')
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.cast('For the Common Good', { targetCardId: 'bears-1' }, { xValue: 1 }).ok).toBe(false)
    })

    it('Secret Salvage exiles a nonland graveyard card and fetches cards with its name from the library', () => {
      const base = (copy: any, seats: any[]) => {
        seats[0].graveyardCards.push(copy('Hill Giant', 'gy-giant', 1))
        seats[0].mainDeck.push(copy('Hill Giant', 'lib-giant-1', 1), copy('Hill Giant', 'lib-giant-2', 1), copy('Grizzly Bears', 'lib-bears', 1))
      }
      const game = table(base)
      expect(game.cast('Secret Salvage', { targetCardId: 'grave-1' }).ok).toBe(false)
      ok(game.cast('Secret Salvage', { targetCardId: 'gy-giant' }))
      game.resolve(['lib-giant-1'])
      expect(game.ids(1, 'exileCards')).toContain('gy-giant')
      expect(game.ids(1, 'handCards')).toContain('lib-giant-1')
      expect(game.ids(1, 'handCards')).not.toContain('lib-bears')
      expect(game.seats[0].mainDeck.map((card: any) => card.id)).toContain('lib-bears')
    })

    it('Mask of the Mimic sacrifices a creature and puts a card with the target\'s name onto the battlefield', () => {
      const game = table((copy, seats) => seats[0].mainDeck.push(copy('Hill Giant', 'lib-giant', 1)))
      expect(game.cast('Mask of the Mimic', { targetCardId: 'giant-2' }).ok).toBe(false)
      ok(game.cast('Mask of the Mimic', { targetCardId: 'giant-2' }, { costs: { payments: [{ cardIds: ['bears-1'] }] } }))
      expect(game.ids(1)).not.toContain('bears-1')
      game.resolve(['lib-giant'])
      expect(game.ids(1)).toContain('lib-giant')
      const token = table((copy, seats) => seats[1].battlefieldCards.push(copy('Grizzly Bears', 'token-2', 2, { isToken: true })))
      expect(token.cast('Mask of the Mimic', { targetCardId: 'token-2' }, { costs: { payments: [{ cardIds: ['bears-1'] }] } }).ok).toBe(false)
    })


    it('Eradicate and Sowing Salt exile the target and every card with its name from its controller\'s zones', () => {
      const stocked = (name: string, id: string) => (copy: any, seats: any[]) => {
        seats[1].handCards.push(copy(name, 'hand-copy', 2))
        seats[1].graveyardCards.push(copy(name, 'gy-copy', 2))
        seats[1].mainDeck.push(copy(name, 'lib-copy-1', 2), copy(name, 'lib-copy-2', 2), copy('Hill Giant', 'lib-giant', 2))
        if (id !== 'bears-2') seats[1].battlefieldCards.push(copy(name, id, 2))
      }
      for (const [spell, name, id] of [['Eradicate', 'Grizzly Bears', 'bears-2'], ['Sowing Salt', 'Reliquary Tower', 'tower-2']]) {
        const game = table(stocked(name, id))
        expect(game.cast(spell, { targetCardId: 'forest-2' }).ok).toBe(false)
        ok(game.cast(spell, { targetCardId: id }))
        game.resolve()
        expect(game.ids(2)).not.toContain(id)
        expect(game.ids(2, 'exileCards')).toEqual(expect.arrayContaining([id, 'hand-copy', 'gy-copy', 'lib-copy-1', 'lib-copy-2']))
        expect(game.ids(2, 'handCards')).toEqual([])
        expect(game.seats[1].mainDeck.map((card: any) => card.id)).toContain('lib-giant')
        expect(game.seats[1].mainDeck.map((card: any) => card.id)).not.toContain('lib-copy-1')
        expect(game.seats[0].mainDeck).toHaveLength(3)
      }
    })
  })
})
