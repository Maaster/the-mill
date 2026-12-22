// C3: a small two-seat table for the authored-card behavior tests (copied from the C2A tests).
import '../../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../../server/card-rules.mjs'
import { castSpell } from '../../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../../server/rules-characteristics.mjs'
import { activateLandAbility, castSpell as castEngineSpell, createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice }
  from '../../server/rules-engine.mjs'
import { resolveTopOfStack } from '../../server/rules-resolution.mjs'
import { performStateBasedActions } from '../../server/rules-state.mjs'
import { expect } from 'vitest'
import { drainStack as drain } from './table-helpers'

export function table(cards: Map<string, any>) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string, zone = 'battlefieldCards') => {
    const card = copy(name, id, seatId)
    seats[seatId - 1][zone].push(card)
    return card
  }
  const cast = (seatId: number, name: string, id: string, targets: any = {}, choices?: any) => {
    const spell = put(seatId, name, id, 'handCards')
    state.prioritySeatId = seatId
    return castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, choices) as any
  }
  const activate = (cardId: string, options: { index?: number, targetCardId?: string, targetCardIds?: string[], color?: string, colors?: string[], hybrid?: string[], discard?: string[], discardCard?: string,
    costPayments?: { cardIds: string[] }[], additional?: string[] } = {}) => activateLandAbility(seats, state, 1, cardId,
    options.index ?? 0, options.targetCardId, undefined, undefined, options.discardCard, undefined, undefined, undefined, undefined,
    options.additional,
    undefined, undefined, options.color, options.colors, options.hybrid, options.targetCardIds, undefined, undefined, options.discard,
    undefined, undefined, undefined, undefined, undefined, options.costPayments) as any
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    return resolved
  }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)
  const answer = (seatId: number, choice: any) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, seatId, choice)
    expect(answered.ok, answered.error).toBe(true)
    return answered
  }
  const view = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state) as any
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const onBattlefield = (seatId: number, id: string) => seats[seatId - 1].battlefieldCards.find((card: any) => card.id === id)
  return { seats, state, put, cast, activate, resolve, view, ids, onBattlefield, trigger, answer }
}

// TF3 (round 29): two-seat test tables for authored Rooms (709.5) and Sieges.
export function roomTable(cards: Map<string, any>) {
  const game: any = table(cards)
  game.drain = (answers: string[] = []) => drain(game, answers)
  game.ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  game.castDoor = (seatId: number, name: string, id: string, door: number, targets: any = {}) => {
    const card = game.put(seatId, name, id, 'handCards')
    game.state.prioritySeatId = seatId
    return castEngineSpell(game.seats, game.state, seatId, card.id, getCardSpellDefinition(card, door), targets, getBattlefieldTriggeredAbilities,
      { sourceZone: 'hand', roomDoorIndex: door }) as any
  }
  game.putRoom = (seatId: number, name: string, id: string, unlocked: number[]) => {
    const card = game.put(seatId, name, id)
    if (unlocked.length) card.unlockedRoomDoors = unlocked
    return card
  }
  game.unlockDoor = (id: string, door: number) => {
    const card = game.onBattlefield(1, id)
    const abilities = getCardActivatedAbilityDefinition(card)?.activatedAbilities ?? []
    const index = abilities.findIndex((ability: any) => (ability.instructions ?? []).some((instruction: any) =>
      (instruction.program ?? []).some((step: any) => step.op === 'unlockDoor' && step.door === door)))
    expect(index, `no unlock ability for door ${door}`).toBeGreaterThanOrEqual(0)
    return game.activate(id, { index })
  }
  return game
}

export function siegeTable(cards: Map<string, any>) {
  const game: any = roomTable(cards)
  game.castSiege = (name: string, id: string, answers: string[] = []) => {
    game.ok(game.cast(1, name, id))
    game.drain(answers)
    return game.onBattlefield(1, id)
  }
  game.defeat = (id: string) => {
    game.onBattlefield(1, id).defenseCounters = 0
    const result: any = performStateBasedActions(game.seats, game.state)
    game.trigger(result.events ?? [])
  }
  game.castOffered = (id: string, targets: any = {}) => {
    const card = game.seats[0].exileCards.find((item: any) => item.id === id)
    expect(card, 'the defeated Siege is in exile').toBeTruthy()
    return castEngineSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
  }
  return game
}
