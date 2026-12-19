import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics, isCreature } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LR4: transforming Incubator tokens (target, chosen) and exchanging control
// of the source and a target permanent (701.12).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Elvish Vatkeeper', 'Sunder the Gateway', 'Phyrexian Infiltrator', 'Grizzly Bears'])
})

const INCUBATOR = { name: 'Incubator', type_line: 'Token Artifact — Incubator', isToken: true, mana_cost: '', cmc: 0, colors: [],
  keywords: [], card_faces: [], tokens: [], oracle_text: '{2}: Transform this artifact. It transforms into a 0/0 Phyrexian artifact creature.' }

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const put = (name: string, id: string, seatIndex = 0) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const incubator = (id: string, counters: number) => {
    const card = { ...structuredClone(INCUBATOR), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0,
      plusOneCounters: counters }
    seats[0].battlefieldCards.push(card)
    return card
  }
  const activate = (cardId: string, targetCardId?: string) => {
    const activated: any = activateLandAbility(seats, state, 1, cardId, 0, targetCardId)
    expect(activated.ok, activated.error).toBe(true)
    resolve()
  }
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  const ids = (list: any[]) => list.map((card) => card.id)
  return { seats, state, copy, put, incubator, activate, resolve, characteristics, ids }
}

describe('transforming Incubator tokens', () => {
  it('transforms the target Incubator, then doubles its counters (Elvish Vatkeeper)', () => {
    const game = table()
    game.put('Elvish Vatkeeper', 'vatkeeper')
    const token = game.incubator('incubator', 2)
    game.activate('vatkeeper', 'incubator')
    expect(token.type_line).toBe('Token Artifact Creature — Phyrexian')
    expect(getCounterAmount(token, '+1/+1')).toBe(4)
    const result = game.characteristics(token)
    expect(isCreature(token, result)).toBe(true)
    expect([result.power, result.toughness]).toEqual([4, 4])
  })

  it('incubates, then transforms the Incubator token you choose (Sunder the Gateway)', () => {
    const game = table()
    const old = game.incubator('old', 1)
    const spell = game.copy('Sunder the Gateway', 'sunder')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, [], { modeIndexes: [1] })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    const created = game.seats[0].battlefieldCards.find((card: any) => card.isToken && card.id !== 'old')
    expect(getCounterAmount(created, '+1/+1')).toBe(2)
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'chooseObjects', chooserSeatId: 1 })
    expect(decision.options.map((option: any) => option.id).sort()).toEqual([created.id, 'old'].sort())
    const response: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: [created.id] })
    expect(response.ok, response.error).toBe(true)
    expect(created.type_line).toBe('Token Artifact Creature — Phyrexian')
    expect(old.type_line).toBe('Token Artifact — Incubator')
  })
})

describe('exchanging control', () => {
  it('exchanges control of the source and the target creature; neither has been controlled since the turn began (Phyrexian Infiltrator)', () => {
    const game = table()
    game.put('Phyrexian Infiltrator', 'infiltrator')
    game.put('Grizzly Bears', 'bears', 1)
    game.activate('infiltrator', 'bears')
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bears'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['infiltrator'])
    expect(game.state.cardsEnteredOrChangedControlThisTurn).toEqual(expect.arrayContaining(['bears', 'infiltrator']))
  })

  it('exchanges nothing when both are controlled by the same player (701.12a)', () => {
    const game = table()
    game.put('Phyrexian Infiltrator', 'infiltrator')
    game.put('Grizzly Bears', 'bears')
    game.activate('infiltrator', 'bears')
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['infiltrator', 'bears'])
    expect(game.state.cardsEnteredOrChangedControlThisTurn ?? []).not.toContain('bears')
  })
})
