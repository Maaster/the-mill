import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KA3: "<permanent> phases out" (702.26) and manifest dread (701.62).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Slip Out the Back', 'Vanishing', 'Clever Concealment', 'Manifest Dread', 'Unwanted Remake',
    'Grizzly Bears', 'Sol Ring', 'Llanowar Elves', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  let state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const put = (seat: number, name: string, id: string) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, targets: any = {}) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const answer = (seat: number, cardIds: string[]) => {
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects' })
    const answered: any = resolvePendingKeywordChoice(seats, state, seat, { cardIds })
    expect(answered.ok, answered.error).toBe(true)
    resolve()
  }
  const nextTurn = () => { state = advanceTurnWithCombat(seats, { ...state, step: 'cleanup' }) }
  const ids = (seat: number, zone = 'battlefieldCards') => seats[seat - 1][zone].map((card: any) => card.id)
  return { seats, get state() { return state }, put, cast, answer, nextTurn, ids, copy }
}

describe('phasing out', () => {
  it('Slip Out the Back: a +1/+1 counter, then the creature phases out until its controller\'s untap step', () => {
    const game = table()
    const bears = game.put(2, 'Grizzly Bears', 'bears')
    game.cast('Slip Out the Back', { targetCardId: 'bears' })
    expect(bears.plusOneCounters).toBe(1)
    expect(game.ids(2)).toEqual([])
    expect(game.seats[1].phasedOutPermanentGroups.map((group: any) => group.id)).toEqual(['bears'])
    game.nextTurn()
    expect(game.state.activeSeatId).toBe(2)
    expect(game.ids(2)).toEqual(['bears'])
    expect(bears.plusOneCounters).toBe(1)
  })

  it('Vanishing: the enchanted creature phases out with the Aura attached to it', () => {
    const game = table()
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const aura = game.put(1, 'Vanishing', 'vanishing')
    aura.attachedToCardId = bears.id
    const activated: any = activateLandAbility(game.seats, game.state, 1, aura.id)
    expect(activated.ok, activated.error).toBe(true)
    while (game.state.stack.length) expect((resolveTopOfStack(game.seats, game.state) as any).ok).toBe(true)
    expect(game.ids(1)).toEqual([])
    expect(game.seats[0].phasedOutPermanentGroups[0].cards.map((entry: any) => entry.card.id).sort()).toEqual(['bears', 'vanishing'])
  })

  it('Clever Concealment phases out any number of target nonland permanents you control', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Sol Ring', 'ring')
    game.put(1, 'Island', 'land')
    game.put(1, 'Llanowar Elves', 'elves')
    game.cast('Clever Concealment', { targetCardIds: ['bears', 'ring'] })
    expect(game.ids(1).sort()).toEqual(['elves', 'land'])
  })
})

describe('manifest dread', () => {
  it('Manifest Dread: one of the top two cards enters face down as a 2/2, the other goes to the graveyard', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Grizzly Bears', 'top-bears', 1), game.copy('Sol Ring', 'top-ring', 1))
    game.cast('Manifest Dread')
    game.answer(1, ['top-bears'])
    const manifested = game.seats[0].battlefieldCards.find((card: any) => card.id === 'top-bears')
    expect(manifested).toMatchObject({ isFlipped: true, isManifestedFaceDown: true })
    const characteristics = deriveCardCharacteristics(manifested, game.state.continuousEffects, game.seats, game.state)
    expect([characteristics.power, characteristics.toughness]).toEqual([2, 2])
    expect(game.ids(1, 'graveyardCards')).toContain('top-ring')
    expect(game.ids(1, 'graveyardCards')).not.toContain('top-bears')
    expect(game.seats[0].mainDeck.map((card: any) => card.id)).toEqual(['deck-1-1', 'deck-1-2', 'deck-1-3'])
  })

  it('Unwanted Remake: the destroyed creature\'s controller manifests dread from their own library', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears')
    game.cast('Unwanted Remake', { targetCardId: 'bears' })
    expect(game.state.pendingKeywordChoice?.seatId ?? game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    game.answer(2, ['deck-2-3'])
    expect(game.ids(2)).toEqual(['deck-2-3'])
    expect(game.ids(2, 'graveyardCards').sort()).toEqual(['bears', 'deck-2-2'])
    expect(game.ids(1)).toEqual([])
  })
})
