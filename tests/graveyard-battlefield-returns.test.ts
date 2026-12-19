import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

// GT2: a card returned from a graveyard to the battlefield under its owner's
// control (Kenrith), a land from any graveyard under yours (Restore), and an
// Equipment card returned attached to the source (Magnetic Snuffler), or that
// you may attach (Auriok Survivors).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Kenrith, the Returned King', 'Restore', 'Magnetic Snuffler', 'Auriok Survivors',
    'Bonesplitter', 'Grizzly Bears', 'Forest', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].graveyardCards.push(copy('Bonesplitter', 'splitter', 1), copy('Sol Ring', 'dead-ring', 1))
  seats[1].graveyardCards.push(copy('Grizzly Bears', 'their-bears', 2), copy('Forest', 'their-forest', 2))
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const answer = (value: unknown) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, value)
    expect(answered.ok, answered.error).toBe(true)
  }
  const enter = (name: string, id: string) => {
    const source = copy(name, id, 1)
    seats[0].battlefieldCards.push(source)
    const event = { type: 'permanent-entered', cardId: source.id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    return source
  }
  const find = (id: string) => {
    for (const seat of seats) {
      for (const zone of ['battlefieldCards', 'graveyardCards', 'handCards']) {
        const card = seat[zone].find((entry: any) => entry.id === id)
        if (card) return { seatId: seat.id, zone, card }
      }
    }
    return undefined
  }
  return { seats, state, copy, resolve, answer, enter, find }
}

describe('returns from a graveyard to the battlefield (GT2)', () => {
  it("puts a creature card from an opponent's graveyard onto the battlefield under its owner's control (Kenrith)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Kenrith, the Returned King', 'kenrith', 1))
    // Its fifth ability: {4}{B}.
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'kenrith', 4, 'their-bears')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.find('their-bears')).toMatchObject({ seatId: 2, zone: 'battlefieldCards' })
    // Not a creature card: not a legal target.
    const land: any = activateLandAbility(game.seats, game.state, 1, 'kenrith', 4, 'their-forest')
    expect(land.ok).toBe(false)
  })

  it("puts a land card from an opponent's graveyard onto the battlefield under your control (Restore)", () => {
    const game = table()
    const card = game.copy('Restore', 'restore', 1)
    game.seats[0].handCards.push(card)
    expect(castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), { targetCardId: 'their-bears' },
      getBattlefieldTriggeredAbilities, {}).ok).toBe(false)
    const cast: any = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card),
      { targetCardId: 'their-forest' }, getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.find('their-forest')).toMatchObject({ seatId: 1, zone: 'battlefieldCards' })
  })

  it('returns an Equipment card attached to Magnetic Snuffler', () => {
    const game = table()
    game.enter('Magnetic Snuffler', 'snuffler')
    // Only the Equipment card in your graveyard can be chosen.
    expect(targetCardIds(game.state)).toEqual(['splitter'])
    game.answer({ value: 'splitter' })
    game.resolve()
    const splitter = game.find('splitter')
    expect(splitter).toMatchObject({ seatId: 1, zone: 'battlefieldCards' })
    expect(splitter?.card.attachedToCardId).toBe('snuffler')
  })

  it('returns the Equipment unattached when Magnetic Snuffler is gone', () => {
    const game = table()
    game.enter('Magnetic Snuffler', 'snuffler')
    game.answer({ value: 'splitter' })
    game.seats[0].graveyardCards.push(game.seats[0].battlefieldCards.shift())
    game.resolve()
    const splitter = game.find('splitter')
    expect(splitter).toMatchObject({ seatId: 1, zone: 'battlefieldCards' })
    expect(splitter?.card.attachedToCardId).toBeUndefined()
  })

  it('lets you return the Equipment and then choose whether to attach it (Auriok Survivors)', () => {
    const attach = table()
    attach.enter('Auriok Survivors', 'survivors')
    attach.answer({ value: 'splitter' })
    attach.resolve()
    // "You may return ..." then "you may attach it".
    attach.answer({ value: 'yes' })
    attach.answer({ value: 'yes' })
    attach.resolve()
    expect(attach.find('splitter')?.card.attachedToCardId).toBe('survivors')
    const keep = table()
    keep.enter('Auriok Survivors', 'survivors')
    keep.answer({ value: 'splitter' })
    keep.resolve()
    keep.answer({ value: 'yes' })
    keep.answer({ value: 'no' })
    keep.resolve()
    expect(keep.find('splitter')).toMatchObject({ zone: 'battlefieldCards' })
    expect(keep.find('splitter')?.card.attachedToCardId).toBeUndefined()
    const decline = table()
    decline.enter('Auriok Survivors', 'survivors')
    decline.answer({ value: 'splitter' })
    decline.resolve()
    decline.answer({ value: 'no' })
    decline.resolve()
    expect(decline.find('splitter')).toMatchObject({ zone: 'graveyardCards' })
  })
})
