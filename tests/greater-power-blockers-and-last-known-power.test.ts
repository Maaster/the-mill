import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ET7: "can't be blocked by creatures with greater power" and "can't block
// creatures with power greater than this creature's power" (the attacker's or
// blocker's power as the block is declared), and "when this creature dies, ...
// equal to its power": its power as it last existed on the battlefield, with
// its pumps (608.2h).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Prehistoric Pet', 'Silumgar Assassin', 'Spitfire Handler', 'Goblin Fireleaper',
    'Jack of Hearts, Volatile Hero', 'Rhovanion Rampager', 'Giant Growth', 'Murder', 'Llanowar Elves', 'Grizzly Bears',
    'Hill Giant', 'Enormous Baloth', 'Feed the Pack', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((n) => ({ ...structuredClone(cards.get('Forest')), id: `library-${id}-${n}`, ownerSeatId: id })),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  // Answers each decision with its first option(s): `pick` names the cards to choose when given.
  const resolveAll = (pick: string[] = []) => {
    for (let guard = 0; state.stack.length > 0 || state.pendingKeywordChoice; guard += 1) {
      expect(guard).toBeLessThan(20)
      if (state.pendingKeywordChoice) {
        const choice = state.pendingKeywordChoice
        const decision = choice.decision ?? choice
        const options = decision.options ?? decision.candidates ?? []
        const ids = options.map((option: any) => option.cardId ?? option.id ?? option.value)
        const picked = ids.filter((id: string) => pick.includes(id))
        const answer = decision.type === 'yesNo' ? { value: 'yes' }
          : decision.type === 'chooseOption' ? { value: options[0].value }
            : { cardIds: picked.length > 0 ? picked : ids.slice(0, decision.min ?? 1) }
        const answered: any = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? choice.chooserSeatId, answer)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (caster: number, name: string, targetCardId: string) => {
    const spell = copy(name, `spell-${name}-${Math.random()}`, caster)
    seats[caster - 1].handCards.push(spell)
    state.prioritySeatId = caster
    const response: any = castSpell(seats, state, caster, spell.id, getCardSpellDefinition(spell), { targetCardId },
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const attack = (attackerId: string) => {
    state.step = 'declareAttackers'
    expect((declareAttacker(seats, state, 1, attackerId, 2) as any).ok).toBe(true)
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, advanced.turnState)
    refreshBattlefieldRuleEffects(seats, state)
  }
  const block = (blockerId: string, attackerId: string) => (declareBlocker(seats, state, 2, blockerId, attackerId) as any).ok
  return { seats, state, put, cast, attack, block, resolveAll }
}

describe('creatures with greater power can\'t block it', () => {
  it('lets only creatures with at most its power block (Prehistoric Pet, 1/2)', () => {
    const game = table()
    game.put(1, 'Prehistoric Pet', 'pet')
    game.put(2, 'Llanowar Elves', 'elves')
    game.put(2, 'Grizzly Bears', 'bears')
    game.attack('pet')
    expect(game.block('bears', 'pet')).toBe(false)
    expect(game.block('elves', 'pet')).toBe(true)
  })

  it('compares with its current power (Silumgar Assassin, 2/1)', () => {
    const game = table()
    game.put(1, 'Silumgar Assassin', 'assassin')
    game.put(2, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'bears')
    game.attack('assassin')
    expect(game.block('giant', 'assassin')).toBe(false)
    expect(game.block('bears', 'assassin')).toBe(true)
  })

  it('can\'t block creatures with greater power than its own (Spitfire Handler, 1/1)', () => {
    const game = table()
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    const handler = game.put(1, 'Spitfire Handler', 'handler')
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Llanowar Elves', 'elves')
    game.state.step = 'declareAttackers'
    expect((declareAttacker(game.seats, game.state, 2, 'bears', 1) as any).ok).toBe(true)
    expect((declareAttacker(game.seats, game.state, 2, 'elves', 1) as any).ok).toBe(true)
    const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, advanced.turnState)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(Number(handler.power)).toBe(1)
    expect((declareBlocker(game.seats, game.state, 1, 'handler', 'bears') as any).ok).toBe(false)
    expect((declareBlocker(game.seats, game.state, 1, 'handler', 'elves') as any).ok).toBe(true)
  })
})

describe('"equal to its power" as it dies', () => {
  it('deals damage equal to its pumped power to the target (Goblin Fireleaper)', () => {
    const game = table()
    game.put(1, 'Goblin Fireleaper', 'fireleaper')
    const baloth = game.put(2, 'Enormous Baloth', 'baloth')
    game.cast(1, 'Giant Growth', 'fireleaper')
    game.cast(1, 'Murder', 'fireleaper')
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('fireleaper')
    expect(baloth.damageMarked).toBe(4)
  })

  it('deals damage equal to its power to each creature (Jack of Hearts)', () => {
    const game = table()
    game.put(1, 'Jack of Hearts, Volatile Hero', 'jack')
    const baloth = game.put(2, 'Enormous Baloth', 'baloth')
    game.put(2, 'Grizzly Bears', 'bears')
    game.cast(1, 'Giant Growth', 'jack')
    game.cast(1, 'Murder', 'jack')
    expect(baloth.damageMarked).toBe(5)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('bears')
  })

  it('amasses Goblins equal to its power (Rhovanion Rampager)', () => {
    const game = table()
    game.put(1, 'Rhovanion Rampager', 'rampager')
    game.cast(1, 'Giant Growth', 'rampager')
    game.cast(1, 'Murder', 'rampager')
    const army = game.seats[0].battlefieldCards.find((card: any) => /Army/.test(card.type_line))
    expect(army?.type_line).toMatch(/Goblin Army/)
    expect(army?.plusOneCounters).toBe(6)
  })

  it('puts counters equal to the sacrificed creature\'s power on it as it attacks (Rhovanion Rampager)', () => {
    const game = table()
    const rampager = game.put(1, 'Rhovanion Rampager', 'rampager')
    game.put(1, 'Enormous Baloth', 'baloth')
    game.attack('rampager')
    const event = { type: 'creature-attacks', cardId: 'rampager', seatId: 1 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event],
      getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    game.resolveAll(['baloth'])
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('baloth')
    expect(rampager.plusOneCounters).toBe(7)
  })

  it('creates Wolves equal to the sacrificed creature\'s toughness, not its own (Feed the Pack)', () => {
    const game = table()
    game.put(1, 'Feed the Pack', 'feed')
    game.put(1, 'Enormous Baloth', 'baloth')
    const event = { type: 'turn-end-step-begins', seatId: 1 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event],
      getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    game.resolveAll(['baloth'])
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('baloth')
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Wolf')).toHaveLength(7)
  })
})
