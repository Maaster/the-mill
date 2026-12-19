// TF3 (round 29): two-seat test tables for authored Rooms (709.5) and Sieges.
import { expect } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardSpellDefinition } from '../../server/card-rules.mjs'
import { castSpell } from '../../server/rules-engine.mjs'
import { performStateBasedActions } from '../../server/rules-state.mjs'
import { table as c3Table } from './c3-table'
import { drainStack as drain } from './table-helpers'

export function roomTable(cards: Map<string, any>) {
  const game: any = c3Table(cards)
  game.drain = (answers: string[] = []) => drain(game, answers)
  game.ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  // Cast one door of a Room from the hand (709.5c: the other door stays locked).
  game.castDoor = (seatId: number, name: string, id: string, door: number, targets: any = {}) => {
    const card = game.put(seatId, name, id, 'handCards')
    game.state.prioritySeatId = seatId
    return castSpell(game.seats, game.state, seatId, card.id, getCardSpellDefinition(card, door), targets, getBattlefieldTriggeredAbilities,
      { sourceZone: 'hand', roomDoorIndex: door }) as any
  }
  // A Room on the battlefield with these doors unlocked (no trigger).
  game.putRoom = (seatId: number, name: string, id: string, unlocked: number[]) => {
    const card = game.put(seatId, name, id)
    if (unlocked.length) card.unlockedRoomDoors = unlocked
    return card
  }
  // Pay a locked door's cost to unlock it (the special action, as a sorcery).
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
  // Cast the Siege from the hand and resolve it (and its enter trigger, answering with `answers`).
  game.castSiege = (name: string, id: string, answers: string[] = []) => {
    game.ok(game.cast(1, name, id))
    game.drain(answers)
    return game.onBattlefield(1, id)
  }
  // Remove its last defense counter (combat damage or an effect), then the state-based actions.
  game.defeat = (id: string) => {
    game.onBattlefield(1, id).defenseCounters = 0
    const result: any = performStateBasedActions(game.seats, game.state)
    game.trigger(result.events ?? [])
  }
  // Answer the offer to cast it transformed (`cast: false` declines).
  game.castOffered = (id: string, targets: any = {}) => {
    const card = game.seats[0].exileCards.find((item: any) => item.id === id)
    expect(card, 'the defeated Siege is in exile').toBeTruthy()
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
  }
  return game
}
