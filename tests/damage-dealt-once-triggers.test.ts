import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TM2: "whenever <a source> deals damage" (DamageDealtOnce) triggers once for
// each source in one damage event, however many players and permanents it
// was dealt to (120.3, 603.2c); "that much" is all the damage that source dealt.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Horned Cheetah', 'Warrior Angel', 'Leyline Phantom', 'Noble Purpose',
    'Olivia\'s Attendants', 'Tamanoa', 'Essence Sliver', 'Drinker of Sorrow', 'Grizzly Bears', 'Shock', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
    attackers: [], blockers: [] }
  const put = (seat: number, name: string, id: string) => {
    const permanent = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolveAll = () => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const choice = state.pendingKeywordChoice
        const decision = choice.decision ?? choice
        const options = decision.options ?? decision.candidates ?? []
        const answer = decision.type === 'yesNo' ? { value: 'yes' }
          : decision.type === 'chooseOption' ? { value: options[0].value }
            : { cardIds: options.slice(0, decision.min ?? 1).map((option: any) => option.cardId ?? option.id ?? option.value) }
        const answered = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? choice.chooserSeatId, answer)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // Seat 1's attackers hit seat 2 unblocked (or blocked as `blockers` says).
  const combat = (attackerIds: string[], blockers: { cardId: string, attackerId: string }[] = []) => {
    state.attackers = attackerIds.map((cardId) => ({ cardId, defenderSeatId: 2 }))
    state.blockers = blockers
    state.step = 'combatDamage'
    const result: any = resolveCombatDamage(seats, state, (currentSeats: any, events: any, currentState: any) =>
      getBattlefieldTriggeredAbilities(currentSeats, events, currentState))
    expect(result.ok, result.error).toBe(true)
    const queued = state.stack.length
    resolveAll()
    return queued
  }
  // One batch of damage events, as an effect dealing damage to several recipients reports it.
  const damageBatch = (events: any[]) => {
    const queued = queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolveAll()
    return queued
  }
  return { seats, state, put, resolveAll, combat, damageBatch }
}

const damage = (sourceCardId: string, amount: number, target: { targetSeatId?: number, targetCardId?: string },
  combatDamage = false) => ({ type: 'damage-dealt', sourceCardId, sourceControllerSeatId: 1, amount, combatDamage, ...target })

describe('"whenever this deals damage" triggers', () => {
  it('gains the life its combat damage dealt (Horned Cheetah)', () => {
    const game = table()
    game.put(1, 'Horned Cheetah', 'cheetah')
    expect(game.combat(['cheetah'])).toBe(1)
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].lifeTotal).toBe(22)
  })

  it('triggers when it dies from the combat damage it deals, too (Horned Cheetah)', () => {
    const game = table()
    game.put(1, 'Horned Cheetah', 'cheetah')
    game.put(2, 'Warrior Angel', 'blocker')
    // The blocking Warrior Angel's trigger too.
    expect(game.combat(['cheetah'], [{ cardId: 'blocker', attackerId: 'cheetah' }])).toBe(2)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('cheetah')
    expect(game.seats[0].lifeTotal).toBe(22)
    expect(game.seats[1].lifeTotal).toBe(23)
  })

  it('triggers once for damage dealt to several recipients at once, for the total (Warrior Angel)', () => {
    const game = table()
    game.put(1, 'Warrior Angel', 'angel')
    game.put(2, 'Grizzly Bears', 'bears')
    expect(game.damageBatch([damage('angel', 3, { targetSeatId: 2 }), damage('angel', 2, { targetCardId: 'bears' })])).toBe(1)
    expect(game.seats[0].lifeTotal).toBe(25)
    // Another source's damage in the same batch is not counted.
    expect(game.damageBatch([damage('angel', 1, { targetSeatId: 2 }), damage('other', 4, { targetSeatId: 2 })])).toBe(1)
    expect(game.seats[0].lifeTotal).toBe(26)
  })

  it('triggers once for each creature you control that deals combat damage (Noble Purpose)', () => {
    const game = table()
    game.put(1, 'Noble Purpose', 'purpose')
    game.put(1, 'Grizzly Bears', 'b1')
    game.put(1, 'Grizzly Bears', 'b2')
    expect(game.combat(['b1', 'b2'])).toBe(2)
    expect(game.seats[0].lifeTotal).toBe(24)
    // Noncombat damage doesn't count.
    expect(game.damageBatch([damage('b1', 2, { targetSeatId: 2 })])).toBe(0)
  })

  it('returns to its owner\'s hand after dealing combat damage (Leyline Phantom)', () => {
    const game = table()
    game.put(1, 'Leyline Phantom', 'phantom')
    expect(game.combat(['phantom'])).toBe(1)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['phantom'])
  })

  it('creates that many Blood tokens when its ability deals damage (Olivia\'s Attendants)', () => {
    const game = table()
    game.put(1, 'Olivia\'s Attendants', 'attendants')
    const activation: any = activateLandAbility(game.seats, game.state, 1, 'attendants', 0, undefined, undefined, 2)
    expect(activation.ok, activation.error).toBe(true)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Blood')).toHaveLength(1)
  })

  it('gains life for a noncreature source you control, not a creature (Tamanoa)', () => {
    const game = table()
    game.put(1, 'Tamanoa', 'tamanoa')
    const shock = { ...structuredClone(cards.get('Shock')), id: 'shock', ownerSeatId: 1, rotation: 0 }
    game.seats[0].handCards.push(shock)
    const cast: any = castSpell(game.seats, game.state, 1, 'shock', getCardSpellDefinition(shock), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].lifeTotal).toBe(22)
    expect(game.combat(['tamanoa'])).toBe(0)
  })

  it('makes the controller of any Sliver that deals damage gain that much life (Essence Sliver)', () => {
    const game = table()
    game.put(2, 'Essence Sliver', 'sliver')
    expect(game.combat([])).toBe(0)
    game.state.activeSeatId = 2
    game.state.attackers = [{ cardId: 'sliver', defenderSeatId: 1 }]
    game.state.step = 'combatDamage'
    expect((resolveCombatDamage(game.seats, game.state, (s: any, e: any, t: any) =>
      getBattlefieldTriggeredAbilities(s, e, t)) as any).ok).toBe(true)
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(17)
    expect(game.seats[1].lifeTotal).toBe(23)
  })

  it('sacrifices a permanent after dealing combat damage (Drinker of Sorrow)', () => {
    const game = table()
    game.put(1, 'Drinker of Sorrow', 'drinker')
    expect(game.combat(['drinker'])).toBe(1)
    expect(game.seats[1].lifeTotal).toBe(15)
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
  })
})
