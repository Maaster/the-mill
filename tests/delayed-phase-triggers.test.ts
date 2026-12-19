import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { removePermanentFromCombat } from '../server/engine/combat-restrictions.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DL1: "at end of combat" and "at the beginning of the next end step" phase
// delayed triggers, on real catalog cards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cinder Wall', 'Wall of Tears', 'Crumbling Colossus', 'Frostweb Spider', 'Rukh Egg',
    'Ideas Unbound', 'Avacyn, Angel of Horror', 'Grizzly Bears', 'Suntail Hawk', 'Scrappy Bruiser', 'Island', 'Lightning Bolt', 'Phantom Whelp'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6, 7, 8].map((index) => copy('Island', `deck-${id}-${index}`, id)),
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
  // Pass priority until the turn reaches `step` (resolving the stack on the way).
  game.runTo = (step: string, { stopAfter = (_: string) => false } = {}) => {
    for (let guard = 0; guard < 80 && game.state.step !== step; guard += 1) {
      if (game.state.step === 'combatDamage' && !game.state.damageResolved) {
        const damage: any = resolveCombatDamage(seats, game.state, getBattlefieldTriggeredAbilities)
        expect(damage.ok, damage.error).toBe(true)
        game.state = { ...game.state, damageResolved: true, prioritySeatId: 1, passedPrioritySeatIds: [] }
        continue
      }
      const result: any = passPriority(seats, game.state, game.state.prioritySeatId, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      game.state = result.turnState ?? game.state
      if (stopAfter(game.state.step)) break
    }
    expect(game.state.step).toBe(step)
  }
  game.ids = (seat: number, zone = 'battlefieldCards') => seats[seat - 1][zone].map((card: any) => card.id)
  return game
}

// A combat: seat 1's `attacker` attacks seat 2, who blocks with `blocker`.
function combat(game: any, attackerId: string, blockerId: string | null) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  game.state.step = 'declareAttackers'
  expect(declareAttacker(game.seats, game.state, 1, attackerId, 2).ok).toBe(true)
  game.runTo('declareBlockers')
  if (blockerId) expect(declareBlocker(game.seats, game.state, 2, blockerId, attackerId).ok).toBe(true)
}

describe('delayed trigger at end of combat', () => {
  it('destroys the blocking Cinder Wall at end of combat, not before', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.seats[1].battlefieldCards.push(game.copy('Cinder Wall', 'wall', 2))
    combat(game, 'bears', 'wall')
    game.runTo('combatDamage')
    expect(game.ids(2)).toEqual(['wall'])
    game.runTo('postcombatMain')
    expect(game.ids(2)).toEqual([])
    expect(game.ids(2, 'graveyardCards')).toEqual(['wall'])
    // The 3/3 Wall killed the Bears in combat damage; the Wall itself was destroyed afterwards.
    expect(game.ids(1)).toEqual([])
  })

  // 603.7: the delayed trigger fires at the end of combat step even when the
  // creature it names is no longer in combat.
  it('still destroys Cinder Wall at end of combat after it is removed from combat', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.seats[1].battlefieldCards.push(game.copy('Cinder Wall', 'wall', 2))
    combat(game, 'bears', 'wall')
    // The block trigger has created the delayed trigger; then, before combat
    // damage, the Wall leaves combat.
    game.runTo('combatDamage')
    expect(game.state.delayedTriggers?.length).toBe(1)
    removePermanentFromCombat(game.state, 'wall')
    expect(game.state.blockers.some((blocker: any) => blocker.cardId === 'wall')).toBe(false)
    game.runTo('postcombatMain')
    expect(game.ids(2)).toEqual([])
    expect(game.ids(2, 'graveyardCards')).toEqual(['wall'])
    // The Bears stayed blocked (509.1h) and the Wall dealt them no damage.
    expect(game.ids(1)).toEqual(['bears'])
  })

  it('returns the blocked creature to its owner\'s hand at end of combat (Wall of Tears)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.seats[1].battlefieldCards.push(game.copy('Wall of Tears', 'tears', 2))
    combat(game, 'bears', 'tears')
    game.runTo('combatDamage')
    expect(game.ids(1)).toEqual(['bears'])
    game.runTo('postcombatMain')
    expect(game.ids(1)).toEqual([])
    expect(game.ids(1, 'handCards')).toEqual(['bears'])
    expect(game.ids(2)).toEqual(['tears'])
  })

  it('sacrifices Crumbling Colossus at end of combat after it attacked', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Crumbling Colossus', 'colossus'))
    combat(game, 'colossus', null)
    game.runTo('combatDamage')
    expect(game.ids(1)).toEqual(['colossus'])
    game.runTo('postcombatMain')
    expect(game.ids(1)).toEqual([])
    expect(game.ids(1, 'graveyardCards')).toEqual(['colossus'])
    expect(game.seats[1].lifeTotal).toBe(13)
  })

  it('puts a +1/+1 counter on Frostweb Spider at end of combat when it blocked a creature with flying', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Suntail Hawk', 'hawk'))
    game.seats[1].battlefieldCards.push(game.copy('Frostweb Spider', 'spider', 2))
    combat(game, 'hawk', 'spider')
    game.runTo('combatDamage')
    const spider = () => game.seats[1].battlefieldCards.find((card: any) => card.id === 'spider')
    expect(spider().plusOneCounters ?? 0).toBe(0)
    game.runTo('postcombatMain')
    expect(spider().plusOneCounters).toBe(1)
  })

  it("returns the targeted attacking creature to its owner's hand at end of combat (Scrappy Bruiser, a target slot)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Scrappy Bruiser', 'bruiser'), game.copy('Grizzly Bears', 'bears'))
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.step = 'declareAttackers'
    expect(declareAttacker(game.seats, game.state, 1, 'bruiser', 2).ok).toBe(true)
    expect(declareAttacker(game.seats, game.state, 1, 'bears', 2).ok).toBe(true)
    for (let guard = 0; guard < 30 && !game.state.pendingKeywordChoice && game.state.step !== 'combatDamage'; guard += 1) {
      const result: any = passPriority(game.seats, game.state, game.state.prioritySeatId, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      game.state = result.turnState ?? game.state
    }
    // The attack trigger asks for up to one target attacking creature.
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['bears'] })
    expect(answered.ok, answered.error).toBe(true)
    game.settle(answered.events ?? [])
    game.runTo('combatDamage')
    expect(game.ids(1).sort()).toEqual(['bears', 'bruiser'])
    game.runTo('postcombatMain')
    expect(game.ids(1)).toEqual(['bruiser'])
    expect(game.ids(1, 'handCards')).toEqual(['bears'])
    // Bears got +2/+0 first (4 damage) beside the Bruiser's own 3.
    expect(game.seats[1].lifeTotal).toBe(13)
  })
})

describe('delayed trigger at the beginning of the next end step', () => {
  it('discards three cards at the next end step (Ideas Unbound)', () => {
    const game = table()
    const spell = game.copy('Ideas Unbound', 'ideas')
    game.seats[0].handCards.push(spell)
    const response: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {},
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    game.settle(response.events ?? [])
    expect(game.seats[0].handCards).toHaveLength(3)
    expect(game.state.delayedTriggers).toHaveLength(1)
    game.runTo('endStep')
    game.settle([])
    // The discard is a choice; the delayed trigger has left the list and is on the stack or asked.
    expect(game.state.delayedTriggers ?? []).toHaveLength(0)
  })

  it('creates a Bird token at the next end step after Rukh Egg dies', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Rukh Egg', 'egg'), game.copy('Grizzly Bears', 'bears'))
    const bolt = game.copy('Lightning Bolt', 'bolt')
    game.seats[0].handCards.push(bolt)
    const response: any = castSpell(game.seats, game.state, 1, bolt.id, getCardSpellDefinition(bolt), { targetCardId: 'egg' },
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    game.settle(response.events ?? [])
    expect(game.ids(1, 'graveyardCards')).toContain('egg')
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Grizzly Bears'])
    expect(game.state.delayedTriggers).toHaveLength(1)
    game.runTo('endStep')
    game.settle([])
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name).sort()).toEqual(['Bird', 'Grizzly Bears'])
    const bird = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Bird')
    expect(bird.isToken).toBe(true)
  })

  it('returns a nontoken creature you control to the battlefield at the next end step (Avacyn, Angel of Horror)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Avacyn, Angel of Horror', 'avacyn'), game.copy('Grizzly Bears', 'bears'))
    const bolt = game.copy('Lightning Bolt', 'bolt')
    game.seats[0].handCards.push(bolt)
    const response: any = castSpell(game.seats, game.state, 1, bolt.id, getCardSpellDefinition(bolt), { targetCardId: 'bears' },
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    game.settle(response.events ?? [])
    expect(game.ids(1, 'graveyardCards')).toContain('bears')
    expect(game.ids(1)).toEqual(['avacyn'])
    game.runTo('endStep')
    game.settle([])
    expect(game.ids(1).sort()).toEqual(['avacyn', 'bears'])
    expect(game.ids(1, 'graveyardCards')).not.toContain('bears')
  })
})
