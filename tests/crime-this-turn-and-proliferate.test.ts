import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TT5: "as long as (if) you've committed a crime this turn" (700.13: Slickshot
// Vault-Buster, Omenport Vigilante, Nimble Brigand, Seize the Secrets, Take
// for a Ride), "whenever an opponent commits a crime" (Patrolling
// Peacemaker), "whenever you commit a crime" from your graveyard (Forsaken
// Miner) and "whenever you proliferate" (Scheming Aspirant; Voidwing Hybrid
// from your graveyard).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Slickshot Vault-Buster', 'Omenport Vigilante', 'Nimble Brigand', 'Seize the Secrets',
    'Take for a Ride', 'Patrolling Peacemaker', 'Forsaken Miner', 'Scheming Aspirant', 'Voidwing Hybrid', 'Shock',
    'Grizzly Bears', 'Forest'])
})

const NO_MANA = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((n) => ({ ...structuredClone(cards.get('Forest')), id: `library-${id}-${n}`, ownerSeatId: id })),
    manaCounters: { ...NO_MANA } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string) => {
    const permanent = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const bury = (seat: number, name: string, id: string) => seats[seat - 1].graveyardCards.push(copy(name, id, seat))
  // Answers every decision: yes, pay, the first option, the fewest objects.
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0 || state.pendingKeywordChoice; guard += 1) {
      expect(guard).toBeLessThan(30)
      if (state.pendingKeywordChoice) {
        const choice = state.pendingKeywordChoice
        const decision = choice.decision ?? choice
        const options = decision.options ?? decision.candidates ?? []
        const answer = decision.type === 'yesNo' ? { value: 'yes' } : decision.type === 'payCost' ? { value: 'pay' }
          : decision.type === 'chooseOption' ? { value: options[0].value }
            : { cardIds: options.slice(0, decision.min ?? 0).map((option: any) => option.cardId ?? option.id ?? option.value) }
        const answered: any = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? choice.chooserSeatId, answer,
          getBattlefieldTriggeredAbilities)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // Seat `caster` casts `name` with these targets (and mana), then everything resolves.
  const tryCast = (caster: number, name: string, targets: Record<string, unknown> = {}, mana: Record<string, number> = {}) => {
    const spell = copy(name, `spell-${name}-${Math.random()}`, caster)
    seats[caster - 1].handCards.push(spell)
    seats[caster - 1].manaCounters = { ...NO_MANA, ...mana }
    state.prioritySeatId = caster
    const response: any = castSpell(seats, state, caster, spell.id, getCardSpellDefinition(spell),
      targets, getBattlefieldTriggeredAbilities, {})
    if (!response.ok) seats[caster - 1].handCards = seats[caster - 1].handCards.filter((card: any) => card.id !== spell.id)
    return response
  }
  const cast = (caster: number, name: string, targets: Record<string, unknown> = {}, mana: Record<string, number> = { red: 1 }) => {
    const response = tryCast(caster, name, targets, mana)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const derived = (id: string): any => {
    const card = seats.flatMap((seat) => seat.battlefieldCards).find((item: any) => item.id === id)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, put, bury, cast, tryCast, resolveAll, derived, ids }
}

describe("as long as (if) you've committed a crime this turn", () => {
  it('gets +2/+0 after a spell targeting an opponent\'s creature, not your own, and only this turn (Slickshot Vault-Buster)', () => {
    const game = table()
    game.put(1, 'Slickshot Vault-Buster', 'buster')
    game.put(1, 'Grizzly Bears', 'bear')
    game.put(2, 'Grizzly Bears', 'their-bear')
    const power = () => game.derived('buster').power
    expect(power()).toBe(1)
    game.cast(1, 'Shock', { targetCardId: 'bear' })
    expect(power()).toBe(1)
    game.cast(1, 'Shock', { targetCardId: 'their-bear' })
    expect(power()).toBe(3)
    game.state.turnNumber += 1
    expect(power()).toBe(1)
  })

  it("has double strike, and can't be blocked, after a crime (Omenport Vigilante, Nimble Brigand)", () => {
    const game = table()
    game.put(1, 'Omenport Vigilante', 'vigilante')
    game.put(1, 'Nimble Brigand', 'brigand')
    game.put(2, 'Grizzly Bears', 'their-bear')
    const keywords = (id: string) => (game.derived(id).keywords ?? []).map((keyword: string) => keyword.toLowerCase())
    expect(keywords('vigilante')).not.toContain('double strike')
    expect(keywords('brigand')).not.toContain("can't be blocked")
    // An opponent's crime is theirs.
    game.put(1, 'Grizzly Bears', 'bear')
    game.state.activeSeatId = 2
    game.cast(2, 'Shock', { targetCardId: 'bear' })
    expect(keywords('vigilante')).not.toContain('double strike')
    game.state.activeSeatId = 1
    game.cast(1, 'Shock', { targetCardId: 'their-bear' })
    expect(keywords('vigilante')).toContain('double strike')
    expect(keywords('brigand')).toContain("can't be blocked")
  })

  it('costs {1} less after a crime (Seize the Secrets)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'their-bear')
    expect(game.tryCast(1, 'Seize the Secrets', {}, { blue: 1, colorless: 1 }).ok).toBe(false)
    game.cast(1, 'Shock', { targetCardId: 'their-bear' })
    game.cast(1, 'Seize the Secrets', {}, { blue: 1, colorless: 1 })
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it("has flash after a crime this turn (Take for a Ride, on an opponent's turn)", () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'their-bear')
    game.state.activeSeatId = 2
    expect(game.tryCast(1, 'Take for a Ride', { targetCardId: 'their-bear' }, { red: 1, colorless: 2 }).ok).toBe(false)
    game.cast(1, 'Shock', { targetCardId: 'their-bear' }, { red: 1 })
    game.put(2, 'Grizzly Bears', 'other-bear')
    game.cast(1, 'Take for a Ride', { targetCardId: 'other-bear' }, { red: 1, colorless: 2 })
    expect(game.ids(game.seats[0].battlefieldCards)).toContain('other-bear')
  })
})

describe('crime triggers and proliferate triggers', () => {
  it("proliferates when an opponent commits a crime, not you; you proliferate, so it drains (Patrolling Peacemaker, Scheming Aspirant)", () => {
    const game = table()
    // It enters with two +1/+1 counters.
    game.put(1, 'Patrolling Peacemaker', 'peacemaker').plusOneCounters = 2
    game.put(1, 'Scheming Aspirant', 'aspirant')
    game.put(1, 'Grizzly Bears', 'bear')
    game.put(2, 'Grizzly Bears', 'their-bear')
    game.cast(1, 'Shock', { targetCardId: 'their-bear' })
    expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([20, 20])
    game.state.activeSeatId = 2
    game.cast(2, 'Shock', { targetCardId: 'bear' })
    expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([22, 18])
  })

  it('returns to your hand from your graveyard when you proliferate (Voidwing Hybrid)', () => {
    const game = table()
    // It enters with two +1/+1 counters.
    game.put(1, 'Patrolling Peacemaker', 'peacemaker').plusOneCounters = 2
    game.bury(1, 'Voidwing Hybrid', 'hybrid')
    game.put(1, 'Grizzly Bears', 'bear')
    game.state.activeSeatId = 2
    game.cast(2, 'Shock', { targetCardId: 'bear' })
    expect(game.ids(game.seats[0].handCards)).toEqual(['hybrid'])
  })

  it('may pay {B} to return from your graveyard to the battlefield when you commit a crime (Forsaken Miner)', () => {
    const game = table()
    game.bury(1, 'Forsaken Miner', 'miner')
    game.put(2, 'Grizzly Bears', 'their-bear')
    game.cast(1, 'Shock', { targetCardId: 'their-bear' }, { red: 1, black: 1 })
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['miner'])
  })
})
