import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RV5: "mill three cards. You may put a <kind> card from among the cards milled
// this way into your hand. If you don't, ..." (remembered milled cards: Ravenous
// Gigamole, Patient Naturalist), "an opponent chooses" on a dig (Murmurs from
// Beyond), cards in exile a player owns (Warden of the Beyond, Dreadlight
// Monstrosity) and "if a card is put into exile this way" (Corpse Appraiser).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ravenous Gigamole', 'Patient Naturalist', 'Murmurs from Beyond', 'Warden of the Beyond',
    'Dreadlight Monstrosity', 'Corpse Appraiser', 'Grizzly Bears', 'Island', 'Divination'])
})

function table(deck: string[] = ['Island', 'Island', 'Island']) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    // The last card is the top of the library.
    mainDeck: deck.map((name, index) => copy(name, `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const answer = (respond: (decision: any) => any) => {
    for (let guard = 0; guard < 10 && state.pendingKeywordChoice; guard += 1) {
      const choice = state.pendingKeywordChoice
      const answered: any = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId, respond(choice.decision))
      expect(answered.ok, answered.error).toBe(true)
    }
  }
  const resolveTop = (respond: (decision: any) => any = () => ({ cardIds: [] })) => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    answer(respond)
  }
  const enter = (name: string, id: string) => {
    const source = copy(name, id, 1)
    seats[0].battlefieldCards.push(source)
    const event = { type: 'permanent-entered', cardId: source.id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    return source
  }
  const ids = (seat: any, zone: string) => seat[zone].map((card: any) => card.id)
  const characteristics = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  }
  return { seats, state, copy, resolveTop, answer, enter, ids, characteristics }
}

describe('cards milled this way (RV5)', () => {
  it('puts a milled creature card into your hand, or else a counter on Ravenous Gigamole', () => {
    const taken = table(['Island', 'Grizzly Bears', 'Island'])
    const mole = taken.enter('Ravenous Gigamole', 'mole')
    taken.resolveTop((decision) => {
      expect(decision.options.map((option: any) => option.id)).toEqual(['deck-1-1'])
      return { cardIds: ['deck-1-1'] }
    })
    expect(taken.ids(taken.seats[0], 'handCards')).toEqual(['deck-1-1'])
    expect(mole.plusOneCounters ?? 0).toBe(0)
    const declined = table(['Island', 'Grizzly Bears', 'Island'])
    const other = declined.enter('Ravenous Gigamole', 'mole')
    declined.resolveTop(() => ({ cardIds: [] }))
    expect(declined.ids(declined.seats[0], 'handCards')).toEqual([])
    expect(other.plusOneCounters).toBe(1)
  })

  it('must take a milled land, and creates a Treasure only without one (Patient Naturalist)', () => {
    const land = table(['Grizzly Bears', 'Island', 'Grizzly Bears'])
    land.enter('Patient Naturalist', 'naturalist')
    land.resolveTop((decision) => ({ cardIds: [decision.options[0].id] }))
    expect(land.ids(land.seats[0], 'handCards')).toEqual(['deck-1-1'])
    expect(land.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(0)
    const none = table(['Grizzly Bears', 'Divination', 'Grizzly Bears'])
    none.enter('Patient Naturalist', 'naturalist')
    none.resolveTop()
    expect(none.ids(none.seats[0], 'handCards')).toEqual([])
    expect(none.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(1)
  })
})

describe('an opponent chooses, and cards in exile (RV5)', () => {
  it('lets the opponent choose the card that goes to your graveyard (Murmurs from Beyond)', () => {
    const game = table(['Island', 'Grizzly Bears', 'Divination'])
    const spell = game.copy('Murmurs from Beyond', 'murmurs')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    let chooser = 0
    game.resolveTop((decision) => {
      chooser = decision.chooserSeatId
      return { cardIds: ['deck-1-1'] }
    })
    expect(chooser).toBe(2)
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(expect.arrayContaining(['deck-1-1', 'murmurs']))
    expect(game.ids(game.seats[0], 'handCards').sort()).toEqual(['deck-1-0', 'deck-1-2'])
  })

  it('gets +2/+2 only while an opponent owns a card in exile (Warden of the Beyond)', () => {
    const game = table()
    const warden = game.copy('Warden of the Beyond', 'warden')
    game.seats[0].battlefieldCards.push(warden)
    game.seats[0].exileCards.push(game.copy('Island', 'mine', 1))
    expect(game.characteristics(warden)).toMatchObject({ power: 2, toughness: 2 })
    // An opponent's card exiled in your exile zone still counts by its owner.
    game.seats[0].exileCards.push(game.copy('Island', 'theirs', 2))
    expect(game.characteristics(warden)).toMatchObject({ power: 4, toughness: 4 })
  })

  it('activates only if you own a card in exile (Dreadlight Monstrosity)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Dreadlight Monstrosity', 'crab'))
    game.seats[1].exileCards.push(game.copy('Island', 'theirs', 2))
    expect(activateLandAbility(game.seats, game.state, 1, 'crab', 0).ok).toBe(false)
    game.seats[1].exileCards.push(game.copy('Island', 'mine', 1))
    const activation: any = activateLandAbility(game.seats, game.state, 1, 'crab', 0)
    expect(activation.ok, activation.error).toBe(true)
  })

  it('looks at three cards only if a card was exiled this way (Corpse Appraiser)', () => {
    const game = table(['Island', 'Grizzly Bears', 'Divination', 'Island'])
    game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'dead', 2))
    game.enter('Corpse Appraiser', 'appraiser')
    game.answer((decision) => decision.type === 'chooseObjects' ? { cardIds: ['dead'] } : { value: 'dead' })
    game.resolveTop((decision) => ({ cardIds: [decision.options[0].id] }))
    expect(game.ids(game.seats[1], 'exileCards')).toEqual(['dead'])
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats[0].graveyardCards).toHaveLength(2)
    const none = table(['Island', 'Grizzly Bears', 'Divination', 'Island'])
    none.enter('Corpse Appraiser', 'appraiser')
    none.answer(() => ({ cardIds: [] }))
    none.resolveTop()
    expect(none.seats[0].handCards).toHaveLength(0)
    expect(none.seats[0].mainDeck).toHaveLength(4)
  })
})
