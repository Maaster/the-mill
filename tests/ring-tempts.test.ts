import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RG1: the Ring tempts you (701.54) in imported spells and triggers, and The
// Ring emblem's four abilities on the Ring-bearer.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Claim the Precious', 'Birthday Escape', 'Relentless Rohirrim',
    'Grizzly Bears', 'Hill Giant', 'Wall of Wood', 'Island'])
})

// Seat 1 is the active player; seats 2 and 3 are opponents.
function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const game: any = { seats, copy }
  game.state = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [],
    continuousEffects: [] }
  game.queue = (events: any[] = []) =>
    queueTriggeredAbilities(seats, game.state, events, getBattlefieldTriggeredAbilities(seats, events, game.state))
  // Resolve the stack, stopping at a decision.
  game.settle = (events: any[] = []) => {
    game.queue(events)
    while (game.state.stack.length && !game.state.pendingKeywordChoice) {
      const result: any = resolveTopOfStack(seats, game.state)
      expect(result.ok, result.error).toBe(true)
      game.queue(result.events ?? [])
    }
  }
  game.answer = (seatId: number, answer: any) => {
    const result: any = resolvePendingKeywordChoice(seats, game.state, seatId, answer)
    expect(result.ok, result.error).toBe(true)
    game.settle(result.events ?? [])
  }
  game.cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, game.state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    game.settle(response.events ?? [])
  }
  game.level = () => game.state.ringLevelsBySeatId[1] ?? 0
  game.bearer = () => game.state.ringBearerCardIdsBySeatId[1]
  game.ids = (zone: any[]) => zone.map((card: any) => card.id)
  // Pass priority (and resolve combat damage) until `done()` holds or a decision is pending.
  game.passUntil = (done: () => boolean) => {
    for (let guard = 0; guard < 60 && !done() && !game.state.pendingKeywordChoice; guard += 1) {
      if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) {
        const damage: any = resolveCombatDamage(seats, game.state, getBattlefieldTriggeredAbilities)
        expect(damage.ok, damage.error).toBe(true)
        // As the server does after combat damage.
        game.state = { ...game.state, damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] }
        continue
      }
      const result: any = passPriority(seats, game.state, game.state.prioritySeatId, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      game.state = result.turnState ?? game.state
    }
  }
  return game
}

// Tempt the player `times` times with Birthday Escape (draw a card, the Ring tempts you).
function temptTimes(game: any, times: number, bearerId?: string) {
  for (let index = 0; index < times; index += 1) {
    game.cast('Birthday Escape', `escape-${index}`)
    if (game.state.pendingKeywordChoice) game.answer(1, { cardIds: [bearerId] })
  }
}

describe('the Ring tempts you', () => {
  it('destroys the target, then you choose your Ring-bearer among your creatures (Claim the Precious)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Hill Giant', 'giant'))
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'enemy', 2))
    game.cast('Claim the Precious', 'claim', { targetCardId: 'enemy' })
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['enemy'])
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseObjects', chooserSeatId: 1,
      min: 1, max: 1 })
    expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id).sort()).toEqual(['bears', 'giant'])
    game.answer(1, { cardIds: ['giant'] })
    expect(game.level()).toBe(1)
    expect(game.bearer()).toBe('giant')
    const giant = game.seats[0].battlefieldCards.find((card: any) => card.id === 'giant')
    const bears = game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears')
    expect(deriveCardCharacteristics(giant, [], game.seats, game.state).typeLine).toMatch(/^Legendary Creature/)
    expect(deriveCardCharacteristics(bears, [], game.seats, game.state).typeLine).not.toMatch(/Legendary/)
  })

  it('tempts you with no creature, and each time again the emblem gains its next ability, up to four (Birthday Escape)', () => {
    const game = table()
    game.cast('Birthday Escape', 'escape-a')
    expect(game.level()).toBe(1)
    expect(game.bearer()).toBeUndefined()
    expect(game.seats[0].handCards).toHaveLength(1)
    // The only creature becomes the Ring-bearer without a prompt; the same one can be chosen again.
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    temptTimes(game, 4)
    expect(game.level()).toBe(4)
    expect(game.bearer()).toBe('bears')
  })

  it('tempts you when the creature enters, and it can be its own Ring-bearer (Relentless Rohirrim)', () => {
    const game = table()
    game.cast('Relentless Rohirrim', 'rohirrim')
    expect(game.level()).toBe(1)
    expect(game.bearer()).toBe('rohirrim')
  })

  it("can't be blocked by creatures with greater power, and stops being the Ring-bearer when it leaves", () => {
    const game = table()
    const bears = game.copy('Grizzly Bears', 'bears')
    game.seats[0].battlefieldCards.push(bears)
    temptTimes(game, 1)
    const giant = game.copy('Hill Giant', 'enemy-giant', 2)
    const wall = game.copy('Wall of Wood', 'wall', 2)
    game.seats[1].battlefieldCards.push(giant, wall)
    expect(canBlockAttacker(game.seats, game.state, giant, bears, game.seats[1])).toBe(false)
    expect(canBlockAttacker(game.seats, game.state, wall, bears, game.seats[1])).toBe(true)
    // It dies: it is no longer the Ring-bearer, and coming back makes it a new object.
    game.seats[0].battlefieldCards.splice(0, 1)
    game.seats[0].graveyardCards.push(bears)
    game.queue([{ type: 'creature-died', cardId: 'bears', seatId: 1 }])
    expect(game.bearer()).toBeUndefined()
    game.seats[0].graveyardCards.splice(0, 1)
    game.seats[0].battlefieldCards.push(bears)
    expect(canBlockAttacker(game.seats, game.state, giant, bears, game.seats[1])).toBe(true)
    expect(deriveCardCharacteristics(bears, [], game.seats, game.state).typeLine).not.toMatch(/Legendary/)
  })

  it('loots when the Ring-bearer attacks and makes each opponent lose 3 life on combat damage', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    temptTimes(game, 4)
    const hand = game.seats[0].handCards.map((card: any) => card.id)
    game.state.step = 'declareAttackers'
    expect(declareAttacker(game.seats, game.state, 1, 'bears', 2).ok).toBe(true)
    game.passUntil(() => game.state.stack.length > 0)
    expect(game.state.stack.map((item: any) => item.label)).toEqual(['The Ring: draw a card, then discard a card'])
    game.passUntil(() => game.state.stack.length === 0)
    // Draw a card, then discard a card: discard the card just drawn.
    const drawn = game.seats[0].handCards.find((card: any) => !hand.includes(card.id))
    expect(drawn).toBeDefined()
    game.answer(1, { value: drawn.id })
    expect(game.ids(game.seats[0].handCards)).toEqual(hand)
    expect(game.ids(game.seats[0].graveyardCards)).toContain(drawn.id)
    game.passUntil(() => game.state.stack.length > 0)
    expect(game.state.step).toBe('combatDamage')
    expect(game.state.stack.map((item: any) => item.label)).toEqual(['The Ring: each opponent loses 3 life'])
    game.passUntil(() => game.state.stack.length === 0)
    expect(game.seats[1].lifeTotal).toBe(20 - 2 - 3)
    expect(game.seats[2].lifeTotal).toBe(17)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it("makes the blocking creature's controller sacrifice it at end of combat", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    temptTimes(game, 3)
    game.seats[1].battlefieldCards.push(game.copy('Wall of Wood', 'wall', 2))
    game.state.step = 'declareAttackers'
    expect(declareAttacker(game.seats, game.state, 1, 'bears', 2).ok).toBe(true)
    game.passUntil(() => game.state.stack.length > 0)
    game.passUntil(() => game.state.stack.length === 0)
    game.answer(1, { value: game.seats[0].handCards[0].id })
    game.passUntil(() => game.state.step === 'declareBlockers')
    expect(declareBlocker(game.seats, game.state, 2, 'wall', 'bears').ok).toBe(true)
    game.passUntil(() => game.state.stack.length > 0)
    expect(game.state.stack.map((item: any) => item.label))
      .toEqual(['The Ring: the blocking creature is sacrificed at end of combat'])
    game.passUntil(() => game.state.step === 'endOfCombat')
    // The wall survived combat damage.
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['wall'])
    game.passUntil(() => game.state.stack.length === 0 && game.state.step !== 'endOfCombat')
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual([])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['wall'])
    // Level 3: no life loss.
    expect(game.seats[1].lifeTotal).toBe(20)
  })
})
