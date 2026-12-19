import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GM3: creature-or-Spacecraft (Vehicle) cards from your graveyard to the
// battlefield; "when this creature dies, return target creature card ... from
// your graveyard"; "you may put it on the top or bottom of its owner's library".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Lumen-Class Frigate', 'Seedship Broodtender', 'Driver of the Dead',
    'Arashin Sovereign', 'Murder', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (zone: 'battlefieldCards' | 'graveyardCards' | 'handCards' | 'mainDeck', name: string, id: string, seat = 1) => {
    const card = copy(name, id, seat)
    seats[seat - 1][zone].push(card)
    return card
  }
  const offered: string[][] = []
  // Resolve everything; each decision takes the next answer.
  const resolveAll = (events: any[], answers: string[] = []) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      let result: any
      if (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision
        offered.push((decision.options ?? []).map((option: any) => option.value ?? option.id))
        result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { value: answers.shift() })
      } else {
        result = resolveTopOfStack(seats, state)
      }
      expect(result.ok, result.error).toBe(true)
      const more = result.events ?? []
      queueTriggeredAbilities(seats, state, more, getBattlefieldTriggeredAbilities(seats, more, state))
    }
  }
  const murder = (targetCardId: string, answers: string[]) => {
    const spell = put('handCards', 'Murder', 'murder')
    const cast: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId }, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    resolveAll(cast.events ?? [], answers)
  }
  const ids = (cardsInZone: any[]) => cardsInZone.map((card: any) => card.id)
  return { seats, state, put, offered, resolveAll, murder, ids }
}

describe('permanent cards returned from your graveyard', () => {
  it('returns a Spacecraft card from your graveyard to the battlefield (Seedship Broodtender)', () => {
    const game = table()
    game.put('battlefieldCards', 'Seedship Broodtender', 'seedship')
    game.put('graveyardCards', 'Lumen-Class Frigate', 'gy-frigate')
    game.put('graveyardCards', 'Sol Ring', 'gy-ring')
    game.put('graveyardCards', 'Lumen-Class Frigate', 'their-frigate', 2)
    const activate = (targetCardId: string) => activateLandAbility(game.seats, game.state, 1, 'seedship', 0, targetCardId) as any
    // A noncreature, non-Spacecraft artifact card and an opponent's card are not legal targets.
    expect(activate('gy-ring').ok).toBe(false)
    expect(activate('their-frigate').ok).toBe(false)
    const activated = activate('gy-frigate')
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll(activated.events ?? [])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['gy-frigate'])
    expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['gy-ring', 'seedship'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-frigate'])
  })

  it('returns a creature card from your graveyard to the battlefield (Seedship Broodtender)', () => {
    const game = table()
    game.put('battlefieldCards', 'Seedship Broodtender', 'seedship')
    game.put('graveyardCards', 'Hill Giant', 'gy-giant')
    const activated = activateLandAbility(game.seats, game.state, 1, 'seedship', 0, 'gy-giant') as any
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll(activated.events ?? [])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['gy-giant'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['seedship'])
  })

  it('returns a creature card with mana value 2 or less from your graveyard when it dies (Driver of the Dead)', () => {
    const game = table()
    game.put('battlefieldCards', 'Driver of the Dead', 'driver')
    game.put('graveyardCards', 'Grizzly Bears', 'gy-bears')
    game.put('graveyardCards', 'Hill Giant', 'gy-giant')
    game.put('graveyardCards', 'Grizzly Bears', 'their-bears', 2)
    game.murder('driver', ['gy-bears'])
    // Only Grizzly Bears in your graveyard: not Hill Giant (mana value 4), Driver itself, or the opponent's card.
    expect(game.offered.flat()).not.toContain('their-bears')
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['gy-bears'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-bears'])
  })

  it('puts Arashin Sovereign on the top or the bottom of its owner\'s library, or leaves it', () => {
    for (const answers of [['yes', 'top'], ['yes', 'bottom'], ['no']]) {
      const game = table()
      game.put('mainDeck', 'Forest', 'library-forest')
      game.put('battlefieldCards', 'Arashin Sovereign', 'sovereign')
      game.murder('sovereign', [...answers])
      const library = game.ids(game.seats[0].mainDeck)
      if (answers[0] === 'no') {
        expect(game.ids(game.seats[0].graveyardCards)).toContain('sovereign')
        expect(library).toEqual(['library-forest'])
      } else {
        expect(game.ids(game.seats[0].graveyardCards)).not.toContain('sovereign')
        // The library's top card is its last entry.
        expect(library).toEqual(answers[1] === 'top' ? ['library-forest', 'sovereign'] : ['sovereign', 'library-forest'])
      }
    }
  })
})
