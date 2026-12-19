import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { triggerTargetView } from './support/trigger-targets'

// ED8: Role tokens (303.7), imported: an Aura token created attached to a
// creature, with its Role's abilities; a player's newer Role on a permanent puts
// their older one into the graveyard (303.7c). Spiteful Hexmage (Cursed), Lord
// Skitter's Blessing (Wicked), Protective Parents (Young Hero), Eriette's Whisper.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Spiteful Hexmage', "Lord Skitter's Blessing", 'Protective Parents', 'Hill Giant',
    "Eriette's Whisper", 'Grizzly Bears', 'Return Triumphant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const trigger = (events: any[], targetId?: string) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    if (targetId && triggerTargetView(state)) expect(resolvePendingKeywordChoice(seats, state, 1, { value: targetId }).ok).toBe(true)
    resolve()
  }
  const sba = () => {
    const result: any = performStateBasedActions(seats, state)
    if (result?.events?.length) trigger(result.events)
  }
  const roles = (hostId: string) => seats.flatMap((seat) => seat.battlefieldCards)
    .filter((card: any) => /\bRole\b/.test(card.type_line ?? '') && card.attachedToCardId === hostId)
  const size = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, copy, resolve, trigger, sba, roles, size }
}

describe('Role tokens (ED8)', () => {
  it("puts a Cursed Role on the target creature, then the Wicked Role replaces it; the Wicked Role's death costs opponents 1 life", () => {
    const game = table()
    const giant = game.copy('Hill Giant', 'giant')
    game.seats[0].battlefieldCards.push(giant, game.copy('Spiteful Hexmage', 'hexmage'))
    game.trigger([{ type: 'permanent-entered', cardId: 'hexmage', seatId: 1 }], 'giant')
    expect(game.roles('giant').map((role: any) => role.name)).toEqual(['Cursed Role'])
    // Hill Giant (3/3) with base power and toughness 1/1.
    expect(game.size(giant)).toMatchObject({ power: 1, toughness: 1 })
    game.seats[0].battlefieldCards.push(game.copy("Lord Skitter's Blessing", 'blessing'))
    game.trigger([{ type: 'permanent-entered', cardId: 'blessing', seatId: 1 }], 'giant')
    game.sba()
    // 303.7c: only the newest Role of that player stays.
    expect(game.roles('giant').map((role: any) => role.name)).toEqual(['Wicked Role'])
    expect(game.size(giant)).toMatchObject({ power: 4, toughness: 4 })
    // The giant dies; the Wicked Role goes to the graveyard and each opponent loses 1 life.
    const events: any[] = []
    expect(executeRuleInstruction(game.seats, game.state, { id: 'kill', kind: 'spell', controllerSeatId: 2, sourceCardId: 'kill-source',
      instructions: [], targets: [] }, { type: 'effectProgram', program: [{ op: 'destroy', objects: { card: 'giant' } }] }, events)).toBeNull()
    game.trigger(events)
    game.sba()
    expect(game.roles('giant')).toEqual([])
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it("gives the creature the Young Hero Role's attack trigger (a +1/+1 counter while its toughness is 3 or less)", () => {
    const game = table()
    const bears = game.copy('Grizzly Bears', 'bears')
    game.seats[0].battlefieldCards.push(bears, game.copy('Protective Parents', 'parents'))
    const events: any[] = []
    expect(executeRuleInstruction(game.seats, game.state, { id: 'kill', kind: 'spell', controllerSeatId: 2, sourceCardId: 'kill-source',
      instructions: [], targets: [] }, { type: 'effectProgram', program: [{ op: 'destroy', objects: { card: 'parents' } }] }, events)).toBeNull()
    game.trigger(events, 'bears')
    expect(game.roles('bears').map((role: any) => role.name)).toEqual(['Young Hero Role'])
    game.trigger([{ type: 'creature-attacks', cardId: 'bears', seatId: 1, defendingSeatId: 2 }])
    expect(bears.plusOneCounters).toBe(1)
    expect(game.size(bears)).toMatchObject({ power: 3, toughness: 3 })
    // Toughness 3: still "3 or less", a second counter.
    game.trigger([{ type: 'creature-attacks', cardId: 'bears', seatId: 1, defendingSeatId: 2 }])
    expect(bears.plusOneCounters).toBe(2)
    // Toughness 4: no more.
    game.trigger([{ type: 'creature-attacks', cardId: 'bears', seatId: 1, defendingSeatId: 2 }])
    expect(bears.plusOneCounters).toBe(2)
  })

  it('returns a creature card with Return Triumphant and attaches the Young Hero Role to it', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'))
    game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
    const spell = game.copy('Return Triumphant', 'triumphant')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bears' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('bears')
    expect(game.roles('bears').map((role: any) => role.name)).toEqual(['Young Hero Role'])
  })

  it("creates no Role when Eriette's Whisper's \"up to one target creature\" has none (303.4f)", () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Grizzly Bears', 'their-1', 2), game.copy('Grizzly Bears', 'their-2', 2))
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 3 }
    const spell = game.copy("Eriette's Whisper", 'whisper')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
    // The opponent chooses the two cards to discard.
    // The opponent chooses the two cards to discard, one at a time.
    for (const cardId of ['their-1', 'their-2']) {
      expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { value: cardId }).ok).toBe(true)
    }
    game.resolve()
    expect(game.seats[1].handCards).toHaveLength(0)
    expect(game.seats.flatMap((seat: any) => seat.battlefieldCards).filter((card: any) => card.isToken)).toEqual([])
    expect(game.seats[1].lifeTotal).toBe(20)
  })
})
