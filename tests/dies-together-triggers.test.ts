import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TN1: "whenever one or more (other) creatures (and/or artifacts) (you
// control) die": one trigger for the permanents put into a graveyard from the
// battlefield together, and at most once a turn when the text says so.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Vengeful Townsfolk', 'Morbid Opportunist', "G'raha Tia", 'Homicide Investigator',
    'Pyroclasm', 'Wrath of God', 'Shatter', 'Shock', 'Sol Ring', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((n) => ({ ...structuredClone(cards.get('Forest')), id: `library-${id}-${n}`, ownerSeatId: id })),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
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
  // Seat `caster` casts `name` (targeting `targetCardId`) and resolves it;
  // returns how many abilities triggered while it resolved.
  const cast = (caster: number, name: string, targetCardId?: string) => {
    const spell = copy(name, `spell-${name}-${state.stack.length}-${Math.random()}`, caster)
    seats[caster - 1].handCards.push(spell)
    state.prioritySeatId = caster
    const response: any = castSpell(seats, state, caster, spell.id, getCardSpellDefinition(spell),
      targetCardId ? { targetCardId } : {}, getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    const queued = state.stack.length
    resolveAll()
    return queued
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, put, cast, ids }
}

describe('dies-together triggers', () => {
  it('puts one +1/+1 counter on it for two of your creatures dying together, not for an opponent\'s (Vengeful Townsfolk)', () => {
    const game = table()
    const townsfolk = game.put(1, 'Vengeful Townsfolk', 'townsfolk')
    game.put(1, 'Grizzly Bears', 'bear-1')
    game.put(1, 'Grizzly Bears', 'bear-2')
    game.put(2, 'Grizzly Bears', 'their-bear')
    expect(game.cast(1, 'Pyroclasm')).toBe(1)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['bear-1', 'bear-2']))
    expect(game.ids(game.seats[1].graveyardCards)).toContain('their-bear')
    expect(townsfolk.plusOneCounters).toBe(1)
    // Again, for a single creature dying on its own.
    game.put(1, 'Grizzly Bears', 'bear-3')
    expect(game.cast(1, 'Shock', 'bear-3')).toBe(1)
    expect(townsfolk.plusOneCounters).toBe(2)
    // An opponent's creature alone doesn't trigger it.
    game.put(2, 'Grizzly Bears', 'their-bear-2')
    expect(game.cast(1, 'Shock', 'their-bear-2')).toBe(0)
    expect(townsfolk.plusOneCounters).toBe(2)
  })

  it('draws one card a turn, also when it dies with them (Morbid Opportunist)', () => {
    const game = table()
    game.put(1, 'Morbid Opportunist', 'opportunist')
    game.put(1, 'Grizzly Bears', 'bear-1')
    game.put(2, 'Grizzly Bears', 'their-bear')
    expect(game.cast(1, 'Pyroclasm')).toBe(1)
    expect(game.seats[0].handCards).toHaveLength(1)
    game.put(2, 'Grizzly Bears', 'their-bear-2')
    expect(game.cast(1, 'Shock', 'their-bear-2')).toBe(0)
    expect(game.seats[0].handCards).toHaveLength(1)
    // A new turn: dying with the other creatures, it still sees them die.
    game.state.turnNumber = 3
    game.put(1, 'Grizzly Bears', 'bear-2')
    expect(game.cast(1, 'Wrath of God')).toBe(1)
    expect(game.ids(game.seats[0].graveyardCards)).toContain('opportunist')
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('triggers for a noncreature artifact put into your graveyard, but not for itself (G\'raha Tia)', () => {
    const game = table()
    game.put(1, "G'raha Tia", 'graha')
    game.put(1, 'Sol Ring', 'ring')
    expect(game.cast(1, 'Shatter', 'ring')).toBe(1)
    expect(game.ids(game.seats[0].graveyardCards)).toContain('ring')
    expect(game.seats[0].handCards).toHaveLength(1)
    game.state.turnNumber = 3
    expect(game.cast(1, 'Shock', 'graha')).toBe(0)
  })

  it('investigates for nontoken creatures you control (Homicide Investigator)', () => {
    const game = table()
    game.put(1, 'Homicide Investigator', 'investigator')
    game.put(1, 'Grizzly Bears', 'bear-1')
    game.put(1, 'Grizzly Bears', 'bear-2')
    expect(game.cast(1, 'Pyroclasm')).toBe(1)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')).toHaveLength(1)
  })
})
