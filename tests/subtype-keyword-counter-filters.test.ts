import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EF3: filters naming a type after "Permanent." / "Card." ("as long as you
// control a Dragon", "if you control another Elf", "an Equipment"), first
// strike and infect qualifiers, and oil and quest counters.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dragonloft Idol', "Dwynen's Elite", 'Weapons Trainer', 'Kwende, Pride of Femeref',
    'Oil-Gorger Troll', 'Beastmaster Ascension', 'Burn the Impure', 'Shivan Dragon', 'Llanowar Elves', 'Bonesplitter', 'White Knight',
    'Grizzly Bears', 'Plague Stinger', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [1, 2, 3].map((index) => copy('Grizzly Bears', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seat = 1) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  const resolveAll = () => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolveAll()
  }
  const view = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state) as any
  }
  return { seats, state, copy, put, resolveAll, trigger, view }
}

describe('subtype, keyword and counter filters', () => {
  it('gets +1/+1, flying and trample only while you control a Dragon (Dragonloft Idol)', () => {
    const game = table()
    const idol = game.put('Dragonloft Idol', 'idol')
    expect([game.view(idol).power, game.view(idol).keywords.includes('Flying')]).toEqual([3, false])
    game.put('Shivan Dragon', 'dragon')
    const view = game.view(idol)
    expect([view.power, view.toughness]).toEqual([4, 4])
    expect(view.keywords).toEqual(expect.arrayContaining(['Flying', 'Trample']))
  })

  it('makes an Elf Warrior only if you control another Elf (Dwynen\'s Elite)', () => {
    const game = table()
    const tokens = () => game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
    game.put("Dwynen's Elite", 'elite')
    game.trigger([{ type: 'permanent-entered', cardId: 'elite', seatId: 1 }])
    expect(tokens()).toHaveLength(0)
    game.put('Llanowar Elves', 'elves')
    game.put("Dwynen's Elite", 'elite-2')
    game.trigger([{ type: 'permanent-entered', cardId: 'elite-2', seatId: 1 }])
    expect(tokens().map((card: any) => card.name)).toEqual(['Elf Warrior'])
  })

  it('gives other creatures +1/+0 while you control an Equipment (Weapons Trainer)', () => {
    const game = table()
    game.put('Weapons Trainer', 'trainer')
    const bears = game.put('Grizzly Bears', 'bears')
    expect(game.view(bears).power).toBe(2)
    game.put('Bonesplitter', 'bonesplitter')
    expect(game.view(bears).power).toBe(3)
  })

  it('gives your creatures with first strike double strike (Kwende, Pride of Femeref)', () => {
    const game = table()
    game.put('Kwende, Pride of Femeref', 'kwende')
    const knight = game.put('White Knight', 'knight')
    const bears = game.put('Grizzly Bears', 'bears')
    expect(game.view(knight).keywords).toContain('Double Strike')
    expect(game.view(bears).keywords).not.toContain('Double Strike')
  })

  it('draws only if you control a permanent with an oil counter (Oil-Gorger Troll)', () => {
    const game = table()
    game.put('Oil-Gorger Troll', 'troll')
    game.trigger([{ type: 'permanent-entered', cardId: 'troll', seatId: 1 }])
    expect([game.seats[0].lifeTotal, game.seats[0].handCards.length]).toEqual([23, 0])
    adjustPermanentCounter(game.put('Sol Ring', 'ring'), 'oil', 1)
    game.put('Oil-Gorger Troll', 'troll-2')
    game.trigger([{ type: 'permanent-entered', cardId: 'troll-2', seatId: 1 }])
    expect([game.seats[0].lifeTotal, game.seats[0].handCards.length]).toEqual([26, 1])
  })

  it('pumps your creatures at seven quest counters (Beastmaster Ascension)', () => {
    const game = table()
    const ascension = game.put('Beastmaster Ascension', 'ascension')
    const bears = game.put('Grizzly Bears', 'bears')
    adjustPermanentCounter(ascension, 'quest', 6)
    expect(game.view(bears).power).toBe(2)
    adjustPermanentCounter(ascension, 'quest', 1)
    expect([game.view(bears).power, game.view(bears).toughness]).toEqual([7, 7])
  })

  it('also damages the controller of a creature with infect (Burn the Impure)', () => {
    const game = table()
    game.put('Plague Stinger', 'stinger', 2)
    game.put('Grizzly Bears', 'bears', 2)
    const cast = (target: string) => {
      const spell = game.copy('Burn the Impure', `burn-${target}`)
      game.seats[0].handCards.push(spell)
      const response: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: target },
        getBattlefieldTriggeredAbilities)
      expect(response.ok, response.error).toBe(true)
      game.resolveAll()
    }
    cast('bears')
    expect(game.seats[1].lifeTotal).toBe(20)
    cast('stinger')
    expect(game.seats[1].lifeTotal).toBe(17)
  })
})
