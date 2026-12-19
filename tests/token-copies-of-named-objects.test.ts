import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EF2: token copies of an object an ability names: the trigger's card (as it
// last existed on the battlefield once it has left, 608.2h), the creature
// an Aura enchants, each creature of a kind you control, and an exiled card.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Necroduality', 'Ratadrabik of Urborg', 'Followed Footsteps', 'Séance', 'Rhys the Redeemed',
    'Multiversal Incursion', 'Diregraf Ghoul', 'Isamaru, Hound of Konda', 'Grizzly Bears', 'Lightning Bolt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seat = 1) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  // Answer each open choice: the picked card, "yes", or the first option.
  const resolveAll = (pick?: string) => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision ?? state.pendingKeywordChoice
        const chooser = state.pendingKeywordChoice.chooserSeatId ?? 1
        const options = decision.options ?? []
        const answer = decision.type === 'yesNo' ? { value: 'yes' } : decision.type === 'chooseObjects' ? { cardIds: [pick ?? options[0].cardId ?? options[0].id] }
          : { value: options.some((option: any) => option.value === pick) ? pick
            : options.some((option: any) => option.value === 'yes') ? 'yes' : options[0].value }
        const answered: any = resolvePendingKeywordChoice(seats, state, chooser, answer)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const trigger = (events: any[], pick?: string) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolveAll(pick)
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const tokens = (seat = 1) => seats[seat - 1].battlefieldCards.filter((card: any) => card.isToken)
  const view = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, copy, put, resolveAll, trigger, cast, tokens, view }
}

describe('token copies of named objects', () => {
  it('copies the nontoken Zombie that entered, not other creatures (Necroduality)', () => {
    const game = table()
    game.put('Necroduality', 'necroduality')
    game.put('Grizzly Bears', 'bears')
    game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 1 }])
    expect(game.tokens()).toHaveLength(0)
    game.put('Diregraf Ghoul', 'ghoul')
    game.trigger([{ type: 'permanent-entered', cardId: 'ghoul', seatId: 1 }])
    expect(game.tokens().map((card: any) => card.name)).toEqual(['Diregraf Ghoul'])
  })

  it('copies a legendary creature that died, from its last known information, as a 2/2 black Zombie (Ratadrabik of Urborg)', () => {
    const game = table()
    game.put('Ratadrabik of Urborg', 'ratadrabik')
    game.put('Isamaru, Hound of Konda', 'isamaru')
    game.cast('Lightning Bolt', { targetCardId: 'isamaru' })
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('isamaru')
    const [token] = game.tokens()
    const view: any = game.view(token)
    expect(token.name).toBe('Isamaru, Hound of Konda')
    expect(view.typeLine).toBe('Creature — Dog Zombie')
    expect(view.colors).toEqual(['W', 'B'])
    expect([view.power, view.toughness]).toEqual([2, 2])
  })

  it('copies the enchanted creature, an opponent\'s too, at your upkeep (Followed Footsteps)', () => {
    const game = table()
    game.put('Grizzly Bears', 'bears', 2)
    const aura = game.put('Followed Footsteps', 'footsteps')
    aura.attachedToCardId = 'bears'
    game.trigger([{ type: 'upkeep-begins', cardId: 'footsteps', seatId: 1 }])
    expect(game.tokens().map((card: any) => card.name)).toEqual(['Grizzly Bears'])
    expect(game.tokens(2)).toHaveLength(0)
  })

  it('copies the creature card it exiled from your graveyard as a Spirit, exiled at the next end step (Séance)', () => {
    const game = table()
    game.put('Séance', 'seance')
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'))
    game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }], 'bears')
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toEqual(['bears'])
    const [token] = game.tokens()
    expect(token.name).toBe('Grizzly Bears')
    expect(game.view(token).typeLine).toMatch(/— Bear Spirit$/)
    expect(token.exileAtNextEndStepTurnNumber).toBe(2)
  })

  it('copies each creature token you control once (Rhys the Redeemed)', () => {
    const game = table()
    game.put('Rhys the Redeemed', 'rhys')
    for (const id of ['wolf-1', 'wolf-2']) {
      game.seats[0].battlefieldCards.push({ id, name: 'Wolf', type_line: 'Token Creature — Wolf', power: '2', toughness: '2',
        colors: ['G'], keywords: [], isToken: true, ownerSeatId: 1, rotation: 0, x: 0, y: 0, enteredTurnNumber: 1, mana_cost: '',
        cmc: 0, card_faces: [], tokens: [], oracle_text: '' })
    }
    const args: any[] = new Array(25).fill(undefined)
    args[13] = ['green', 'white']
    const response: any = activateLandAbility(game.seats, game.state, 1, 'rhys', 1, ...args)
    expect(response.ok, response.error).toBe(true)
    game.resolveAll()
    expect(game.tokens().map((card: any) => card.name)).toEqual(['Wolf', 'Wolf', 'Wolf', 'Wolf'])
  })

  it('copies each nontoken creature you control as nonlegendary (Multiversal Incursion)', () => {
    const game = table()
    game.put('Isamaru, Hound of Konda', 'isamaru')
    game.put('Grizzly Bears', 'bears')
    game.put('Grizzly Bears', 'bears-2', 2)
    game.cast('Multiversal Incursion')
    const copies = game.tokens()
    expect(copies.map((card: any) => card.name).sort()).toEqual(['Grizzly Bears', 'Isamaru, Hound of Konda'])
    expect(copies.every((card: any) => !/Legendary/.test((game.view(card) as any).typeLine))).toBe(true)
    expect(game.tokens(2)).toHaveLength(0)
  })
})
