import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GM2: cards you choose from your graveyard as the effect resolves: "return a
// creature card from your graveyard to the battlefield, then return another
// creature card ... to your hand", "return a Pirate card ..., then do the
// same for Vampire, Dinosaur, and Merfolk", "exile two cards from your graveyard".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Blood for Bones', "Grim Captain's Call", 'Bloodcurdler', 'Grizzly Bears',
    'Hill Giant', 'Forest', 'Fathom Fleet Captain', 'Vampire Nighthawk', 'Merfolk Looter', 'Ripjaw Raptor'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (zone: 'battlefieldCards' | 'graveyardCards' | 'handCards', name: string, id: string, seat = 1) => {
    const card = copy(name, id, seat)
    seats[seat - 1][zone].push(card)
    return card
  }
  const offered: string[][] = []
  // Resolve everything; each object choice takes the next answer from `picks`.
  const resolveAll = (events: any[], picks: string[][]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      let result: any
      if (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision
        offered.push((decision.options ?? []).map((option: any) => option.id ?? option.value))
        result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { values: picks.shift() })
      } else {
        result = resolveTopOfStack(seats, state)
      }
      expect(result.ok, result.error).toBe(true)
      const more = result.events ?? []
      queueTriggeredAbilities(seats, state, more, getBattlefieldTriggeredAbilities(seats, more, state))
    }
  }
  const ids = (cardsInZone: any[]) => cardsInZone.map((card: any) => card.id)
  return { seats, state, put, offered, resolveAll, ids }
}

describe('cards chosen from your graveyard', () => {
  it('returns one creature card to the battlefield and another to your hand (Blood for Bones)', () => {
    const game = table()
    game.put('battlefieldCards', 'Grizzly Bears', 'bears')
    game.put('graveyardCards', 'Hill Giant', 'gy-giant')
    game.put('graveyardCards', 'Forest', 'gy-forest')
    game.put('graveyardCards', 'Hill Giant', 'their-giant', 2)
    const spell = game.put('handCards', 'Blood for Bones', 'blood')
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell),
      {}, [], { costs: { payments: [{ cardIds: ['bears'] }] } })
    expect(cast.ok, cast.error).toBe(true)
    // The sacrificed Grizzly Bears is in your graveyard by the time the spell resolves.
    // The second choice has one card left (another than the first): taken without asking.
    game.resolveAll(cast.events ?? [], [['bears']])
    expect(game.offered).toEqual([['gy-giant', 'bears']])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bears'])
    expect(game.ids(game.seats[0].handCards)).toEqual(['gy-giant'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['gy-forest', 'blood'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-giant'])
  })

  it('returns a Pirate, a Vampire, a Dinosaur and a Merfolk card (Grim Captain\'s Call)', () => {
    const game = table()
    game.put('graveyardCards', 'Fathom Fleet Captain', 'gy-pirate')
    game.put('graveyardCards', 'Vampire Nighthawk', 'gy-vampire')
    game.put('graveyardCards', 'Merfolk Looter', 'gy-merfolk')
    game.put('graveyardCards', 'Grizzly Bears', 'gy-bears')
    game.put('graveyardCards', 'Ripjaw Raptor', 'their-dinosaur', 2)
    const spell = game.put('handCards', "Grim Captain's Call", 'call')
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, [], {})
    expect(cast.ok, cast.error).toBe(true)
    // One card of each type is there (none for Dinosaur in your graveyard): each is chosen without asking.
    game.resolveAll(cast.events ?? [], [['gy-pirate'], ['gy-vampire'], ['gy-merfolk']])
    expect(game.ids(game.seats[0].handCards).sort()).toEqual(['gy-merfolk', 'gy-pirate', 'gy-vampire'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['gy-bears', 'call'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-dinosaur'])
  })

  it('exiles two cards from your graveyard at your end step with threshold (Bloodcurdler)', () => {
    const game = table()
    game.put('battlefieldCards', 'Bloodcurdler', 'curdler')
    for (let index = 0; index < 7; index += 1) game.put('graveyardCards', 'Forest', `gy-forest-${index}`)
    game.put('graveyardCards', 'Forest', 'their-forest', 2)
    game.state.step = 'postcombatMain'
    const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    // The end step trigger is on the stack already.
    Object.assign(game.state, advanced.turnState)
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll([], [['gy-forest-0', 'gy-forest-3']])
    expect(game.offered[0]).toHaveLength(7)
    expect(game.ids(game.seats[0].exileCards)).toEqual(['gy-forest-0', 'gy-forest-3'])
    expect(game.seats[0].graveyardCards).toHaveLength(5)
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-forest'])
  })
})
