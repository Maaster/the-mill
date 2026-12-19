import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RG2: "Whenever the Ring tempts you" triggers (701.54d), and "you may pay N
// life. If you do, draw a card".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Gandalf, Friend of the Shire', 'Call of the Ring', 'Birthday Escape',
    'Crossway Troublemakers', 'Claim the Precious', 'Vampire Nighthawk', "Raiders' Spoils", 'Dromoka Warrior', 'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const game: any = { seats, copy }
  game.state = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [],
    continuousEffects: [] }
  game.queue = (events: any[] = []) =>
    queueTriggeredAbilities(seats, game.state, events, getBattlefieldTriggeredAbilities(seats, events, game.state))
  game.settle = (events: any[] = []) => {
    game.queue(events)
    while (game.state.stack.length && !game.state.pendingKeywordChoice) {
      const result: any = resolveTopOfStack(seats, game.state)
      expect(result.ok, result.error).toBe(true)
      game.queue(result.events ?? [])
    }
  }
  game.answer = (answer: any) => {
    const result: any = resolvePendingKeywordChoice(seats, game.state, 1, answer)
    expect(result.ok, result.error).toBe(true)
    game.settle(result.events ?? [])
  }
  // Birthday Escape: draw a card, then the Ring tempts you.
  game.escape = (id: string, bearerId?: string) => {
    const spell = copy('Birthday Escape', id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {},
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    game.settle(response.events ?? [])
    if (game.state.pendingKeywordChoice?.decision.type === 'chooseObjects') game.answer({ cardIds: [bearerId] })
  }
  game.hand = () => seats[0].handCards.length
  return game
}

describe('whenever the Ring tempts you', () => {
  it('draws only when you choose a creature other than Gandalf as your Ring-bearer (Gandalf, Friend of the Shire)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Gandalf, Friend of the Shire', 'gandalf'))
    // Gandalf is the only creature: it becomes the Ring-bearer, no card from Gandalf.
    game.escape('escape-1')
    expect(game.state.ringBearerCardIdsBySeatId[1]).toBe('gandalf')
    expect(game.hand()).toBe(1)
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.escape('escape-2', 'bears')
    expect(game.state.ringBearerCardIdsBySeatId[1]).toBe('bears')
    // Birthday Escape's draw, then Gandalf's.
    expect(game.hand()).toBe(3)
    game.escape('escape-3', 'gandalf')
    expect(game.hand()).toBe(4)
  })

  it('offers to pay 2 life to draw only when a creature is chosen as Ring-bearer (Call of the Ring)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Call of the Ring', 'call'))
    // No creature: the Ring tempts you, but no Ring-bearer is chosen.
    game.escape('escape-1')
    expect(game.state.ringLevelsBySeatId[1]).toBe(1)
    expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    expect(game.hand()).toBe(1)
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.escape('escape-2')
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    game.answer({ value: 'yes' })
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.hand()).toBe(3)
    // Declining keeps the life and draws nothing more.
    game.escape('escape-3')
    game.answer({ value: 'no' })
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.hand()).toBe(4)
  })

  it('pays 2 life to draw when a Vampire you control dies, only with 2 or more life (Crossway Troublemakers)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Crossway Troublemakers', 'troublemakers'))
    // Claim the Precious destroys a Vampire you control (then the Ring tempts you).
    const dies = (id: string) => {
      game.seats[0].battlefieldCards.push(game.copy('Vampire Nighthawk', id))
      const spell = game.copy('Claim the Precious', `claim-${id}`)
      game.seats[0].handCards.push(spell)
      const response: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: id },
        getBattlefieldTriggeredAbilities, {})
      expect(response.ok, response.error).toBe(true)
      game.settle(response.events ?? [])
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain(id)
    }
    dies('vampire-1')
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    game.answer({ value: 'yes' })
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.hand()).toBe(1)
    // With 1 life, 2 life can't be paid: no offer.
    game.seats[0].lifeTotal = 1
    dies('vampire-2')
    expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    expect(game.seats[0].lifeTotal).toBe(1)
    expect(game.hand()).toBe(1)
  })

  it("pays 1 life to draw when a Warrior you control deals combat damage to a player (Raiders' Spoils)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy("Raiders' Spoils", 'spoils'), game.copy('Dromoka Warrior', 'warrior'),
      game.copy('Grizzly Bears', 'bears'))
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.step = 'declareAttackers'
    expect(declareAttacker(game.seats, game.state, 1, 'warrior', 2).ok).toBe(true)
    expect(declareAttacker(game.seats, game.state, 1, 'bears', 2).ok).toBe(true)
    for (let guard = 0; guard < 30 && !game.state.pendingKeywordChoice && game.state.step !== 'endOfCombat'; guard += 1) {
      if (game.state.step === 'combatDamage' && !game.state.damageResolved) {
        const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(damage.ok, damage.error).toBe(true)
        game.state = { ...game.state, damageResolved: true, prioritySeatId: 1, passedPrioritySeatIds: [] }
        continue
      }
      const result: any = passPriority(game.seats, game.state, game.state.prioritySeatId, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      game.state = result.turnState ?? game.state
    }
    // +1/+0 each: 4 + 3 damage; one offer, for the Warrior only.
    expect(game.seats[1].lifeTotal).toBe(13)
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    game.answer({ value: 'yes' })
    expect(game.seats[0].lifeTotal).toBe(19)
    expect(game.hand()).toBe(1)
    expect(game.state.stack).toHaveLength(0)
  })
})
