import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { castSpell as castSpellAnsweringOffers, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Cast-from-zone (PL1): "you may cast target instant card from your graveyard
// without paying its mana cost; exile it instead", and "you may cast a spell
// [with mana value N or less] from your hand without paying its mana cost",
// offered while the ability resolves.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Torrential Gearhulk', 'Omnispell Adept', "Baral's Expertise", 'Shock',
    'Grizzly Bears', 'Craterhoof Behemoth', 'Forest'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0,
    damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => ({ ...copy('Forest', `library-${id}-${index}`), ownerSeatId: id })),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const queue = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  // Resolve until a decision is open or the stack is empty.
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      queue(resolved.events ?? [])
    }
  }
  const castFromOffer = (cardId: string, targets: Record<string, unknown> = {}) => {
    const card = [...seats[0].graveyardCards, ...seats[0].handCards].find((item: any) => item.id === cardId)
    return castSpellAnsweringOffers(seats, state, 1, cardId, getCardSpellDefinition(card), targets, [], { sourceZone: 'effect' }) as any
  }
  const offered = () => (state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id)
  return { seats, state, copy, queue, resolve, castFromOffer, offered }
}

describe('casting spells offered by effects', () => {
  it('casts the target instant from your graveyard for free, then exiles it (Torrential Gearhulk)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Shock', 'shock'))
    game.seats[0].battlefieldCards.push(game.copy('Torrential Gearhulk', 'gearhulk'))
    game.queue([{ type: 'permanent-entered', cardId: 'gearhulk', seatId: 1 }])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'shock' }).ok).toBe(true)
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'castOffer',
      options: [expect.objectContaining({ id: 'shock', zone: 'graveyard', free: true, exileOnResolve: true })] })
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const response = game.castFromOffer('shock', { targetSeatId: 2 })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toContain('shock')
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).not.toContain('shock')
  })

  it('offers only instant and sorcery cards from your hand (Omnispell Adept)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Omnispell Adept', 'adept'))
    game.seats[0].handCards.push(game.copy('Shock', 'shock'), game.copy('Grizzly Bears', 'bears'))
    const response: any = activateLandAbility(game.seats, game.state, 1, 'adept', 0)
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.offered()).toEqual(['shock'])
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    expect(game.castFromOffer('shock', { targetSeatId: 2 }).ok).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('shock')
  })

  it('offers only spells with mana value 4 or less (Baral\'s Expertise)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy("Baral's Expertise", 'expertise'), game.copy('Grizzly Bears', 'bears'),
      game.copy('Craterhoof Behemoth', 'hoof'))
    const card = game.seats[0].handCards[0]
    const response: any = castSpell(game.seats, game.state, 1, 'expertise', getCardSpellDefinition(card), {})
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.offered()).toEqual(['bears'])
    expect(game.castFromOffer('bears').ok).toBe(true)
    game.resolve()
    expect(game.seats[0].battlefieldCards.map((item: any) => item.id)).toContain('bears')
  })
})
