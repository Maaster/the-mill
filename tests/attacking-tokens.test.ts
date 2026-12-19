import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TK1: "create a token that's tapped and attacking" (508.4): the controller
// chooses what each token attacks; the tokens were never declared as
// attackers, so "whenever ... attacks" doesn't trigger for them.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Hero of Bladehold', 'War Effort', "Militia's Pride", 'Grizzly Bears', 'Jace Beleren'])
})

function table(seatCount = 2) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = Array.from({ length: seatCount }, (_, index) => index + 1).map((id) => ({ id, resumeToken: `seat-${id}`,
    playerName: `P${id}`, lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [], manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], continuousEffects: [] }
  // Answers: a chooseOption takes `pick(options)` (the first option by default).
  const resolveAll = (pick = (options: any[]) => options[0].value) => {
    const prompts: string[] = []
    while (state.stack.length || state.pendingKeywordChoice) {
      if (!state.pendingKeywordChoice) {
        const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
        continue
      }
      const choice = state.pendingKeywordChoice
      const decision = choice.decision ?? choice
      prompts.push(decision.prompt)
      const answer = decision.type === 'chooseOption' ? { value: pick(decision.options) }
        : decision.type === 'yesNo' ? { value: 'yes' }
          : decision.type === 'payCost' ? { value: 'pay' }
          : decision.type === 'orderObjects' ? { order: decision.options.map((option: any) => option.id) }
            : { value: decision.options?.[0]?.value }
      const answered: any = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? choice.chooserSeatId, answer)
      expect(answered.ok, answered.error).toBe(true)
    }
    return prompts
  }
  // passPriority and advanceCombatStep return the next turn state.
  const adopt = (result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== state) {
      for (const key of Object.keys(state)) delete state[key]
      Object.assign(state, result.turnState)
    }
  }
  const attack = (...cardIds: string[]) => {
    for (const cardId of cardIds) expect(declareAttacker(seats, state, 1, cardId, 2).ok).toBe(true)
    // Every player passes: the attackers are final and the attack triggers go on the stack.
    for (const seat of seats) adopt(passPriority(seats, state, seat.id, getBattlefieldTriggeredAbilities))
    expect(state.attackersFinalized).toBe(true)
  }
  const tokens = () => seats[0].battlefieldCards.filter((card: any) => card.isToken)
  return { seats, state, copy, resolveAll, attack, adopt, tokens }
}

describe('tokens created tapped and attacking', () => {
  it('creates two tapped Soldiers attacking the only defending player (Hero of Bladehold)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Hero of Bladehold', 'hero'))
    game.attack('hero')
    game.resolveAll()
    const soldiers = game.tokens()
    expect(soldiers.map((token: any) => [token.name, token.rotation])).toEqual([['Soldier', 90], ['Soldier', 90]])
    for (const soldier of soldiers) {
      expect(game.state.attackers).toContainEqual({ cardId: soldier.id, defenderSeatId: 2 })
      // 508.4: put onto the battlefield attacking, never declared as attackers.
      expect(game.state.attackedCardIdsThisTurn ?? []).not.toContain(soldier.id)
    }
  })

  it('lets the controller choose a planeswalker or another opponent for each token (Hero of Bladehold)', () => {
    const game = table(3)
    game.seats[0].battlefieldCards.push(game.copy('Hero of Bladehold', 'hero'))
    game.seats[1].battlefieldCards.push({ ...game.copy('Jace Beleren', 'jace', 2), loyalty: '3' })
    game.attack('hero')
    // The first Soldier attacks Jace, the second the third player.
    const picks = ['card:jace', 'seat:3']
    const prompts = game.resolveAll((options) => {
      expect(options.map((option: any) => option.value)).toEqual(['seat:2', 'seat:3', 'card:jace'])
      return picks.shift()
    })
    expect(prompts.filter((prompt) => /attacking/.test(prompt))).toHaveLength(2)
    const [first, second] = game.tokens()
    expect(game.state.attackers).toContainEqual({ cardId: first.id, defenderSeatId: 2, defenderCardId: 'jace' })
    expect(game.state.attackers).toContainEqual({ cardId: second.id, defenderSeatId: 3 })
  })

  it("doesn't trigger on the tokens' attack, and sacrifices the Warrior at the next end step (War Effort, Militia's Pride)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('War Effort', 'effort'), game.copy("Militia's Pride", 'pride'),
      game.copy('Grizzly Bears', 'bears'))
    game.attack('bears')
    // War Effort and Militia's Pride (paying {W}) each trigger once, for the Bears only.
    expect(game.state.stack).toHaveLength(2)
    game.resolveAll()
    expect(game.tokens().map((token: any) => token.name).sort()).toEqual(['Kithkin Soldier', 'Warrior'])
    expect(game.seats[0].manaCounters.white).toBe(8)
    for (const token of game.tokens()) expect(game.state.attackers).toContainEqual({ cardId: token.id, defenderSeatId: 2 })
    expect(game.state.stack).toHaveLength(0)
    // The Warrior is sacrificed at the beginning of the next end step; the Kithkin Soldier stays.
    for (let guard = 0; guard < 12 && game.state.step !== 'endStep'; guard += 1) {
      if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) {
        game.adopt(resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities))
        // The table store records the step's damage as dealt.
        game.state.damageResolved = true
      }
      game.adopt(advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities))
      game.resolveAll()
    }
    expect(game.state.step).toBe('endStep')
    // Unblocked, with War Effort's +1/+0: Bears 3, Warrior 2, Kithkin Soldier 2.
    expect(game.seats[1].lifeTotal).toBe(13)
    expect(game.tokens().map((token: any) => token.name)).toEqual(['Kithkin Soldier'])
  })

  it('creates the token but not attacking outside combat (508.4b)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Hero of Bladehold', 'hero'))
    game.state.step = 'postcombatMain'
    queueTriggeredAbilities(game.seats, game.state, [{ type: 'creature-attacks', cardId: 'hero', seatId: 1, attackIndex: 0,
      attackCount: 1, defenderSeatId: 2, targetSeatId: 2 }], getBattlefieldTriggeredAbilities)
    game.resolveAll()
    expect(game.tokens()).toHaveLength(2)
    expect(game.state.attackers).toEqual([])
  })
})
