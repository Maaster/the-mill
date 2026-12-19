import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack, resolveWardPayment } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TM1: "whenever <a permanent> (you) becomes the target of a spell (or
// ability) (an opponent controls)": the targets reported as a spell or
// ability is put on the stack, one trigger per targeted object.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Horobi, Death\'s Wail', 'Cowardice', 'Wild Defiance', 'Thunderbreak Regent',
    'Forsaken Wastes', 'Dormant Gomazoa', 'Spectral Prison', 'Cloud Cover', 'Silverfur Partisan', 'Shapers\' Sanctuary',
    'Grizzly Bears', 'Cackling Prowler', 'Prodigal Sorcerer', 'Shock', 'Disenchant', 'Giant Growth', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  for (const seat of seats) {
    for (let index = 0; index < 3; index += 1) seat.mainDeck.push(copy('Forest', `library-${seat.id}-${index}`, seat.id))
  }
  const put = (seat: number, name: string, id: string) => {
    const permanent = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  // Resolve the whole stack; "you may" answers yes.
  const resolveAll = () => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const choice = state.pendingKeywordChoice
        expect(choice.decision?.type).toBe('yesNo')
        const answered = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId, { value: 'yes' })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // Seat `caster` casts `name` with `targets`; returns how many objects went on the stack.
  const cast = (caster: number, name: string, targets: Record<string, unknown>) => {
    const spell = copy(name, `spell-${name}`, caster)
    seats[caster - 1].handCards.push(spell)
    state.prioritySeatId = caster
    const response: any = castSpell(seats, state, caster, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    return state.stack.length
  }
  const stats = (card: any) => {
    const characteristics = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [Number(characteristics.power), Number(characteristics.toughness)]
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, put, cast, resolveAll, stats, ids }
}

describe('becomes-the-target triggers', () => {
  it('destroys a creature when a spell targets it (Horobi, Death\'s Wail)', () => {
    const game = table()
    game.put(2, 'Horobi, Death\'s Wail', 'horobi')
    game.put(1, 'Grizzly Bears', 'bears')
    expect(game.cast(1, 'Giant Growth', { targetCardId: 'bears' })).toBe(2)
    game.resolveAll()
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual([])
    expect(game.ids(game.seats[0].graveyardCards)).toContain('bears')
  })

  it('returns a creature to its owner\'s hand when an activated ability targets it (Cowardice)', () => {
    const game = table()
    game.put(1, 'Cowardice', 'cowardice')
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Prodigal Sorcerer', 'sorcerer')
    game.state.prioritySeatId = 2
    const activation: any = activateLandAbility(game.seats, game.state, 2, 'sorcerer', 0, 'bears')
    expect(activation.ok, activation.error).toBe(true)
    expect(game.state.stack).toHaveLength(2)
    game.resolveAll()
    expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['cowardice'])
  })

  it('triggers Ward for an activated ability targeting the permanent, and counters it unpaid (Cackling Prowler)', () => {
    const game = table()
    // The catalog loader gives the structured Ward value (card-catalog.mjs keywordValues).
    game.put(1, 'Cackling Prowler', 'prowler').keywordValues = { Ward: 2 }
    game.put(2, 'Prodigal Sorcerer', 'sorcerer')
    game.state.prioritySeatId = 2
    const activation: any = activateLandAbility(game.seats, game.state, 2, 'sorcerer', 0, 'prowler')
    expect(activation.ok, activation.error).toBe(true)
    expect(game.state.stack).toHaveLength(2)
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.state.pendingWardPayment).toMatchObject({ payerSeatId: 2, amount: 2 })
    expect(resolveWardPayment(game.seats, game.state, 2, false)).toMatchObject({ ok: true, paid: false })
    expect(game.state.stack).toEqual([])
    expect(game.seats[0].battlefieldCards[0].damageMarked).toBe(0)
  })

  it('gives +3/+3 for an instant or sorcery spell only (Wild Defiance)', () => {
    const game = table()
    game.put(1, 'Wild Defiance', 'defiance')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    // The trigger resolves first: a 5/5 survives the Shock.
    expect(game.cast(2, 'Shock', { targetCardId: 'bears' })).toBe(2)
    game.resolveAll()
    expect(game.stats(bears)).toEqual([5, 5])
    expect(bears.damageMarked).toBe(2)
    // An ability is not an instant or sorcery spell.
    const other = table()
    other.put(1, 'Wild Defiance', 'defiance')
    other.put(1, 'Grizzly Bears', 'bears')
    other.put(2, 'Prodigal Sorcerer', 'sorcerer')
    other.state.prioritySeatId = 2
    expect((activateLandAbility(other.seats, other.state, 2, 'sorcerer', 0, 'bears') as any).ok).toBe(true)
    expect(other.state.stack).toHaveLength(1)
  })

  it('deals 3 damage to the opponent whose spell targets a Dragon you control, not for your own (Thunderbreak Regent)', () => {
    const game = table()
    game.put(1, 'Thunderbreak Regent', 'regent')
    expect(game.cast(2, 'Shock', { targetCardId: 'regent' })).toBe(2)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.cast(1, 'Shock', { targetCardId: 'regent' })).toBe(1)
  })

  it('makes the controller of a spell that targets it lose 5 life (Forsaken Wastes)', () => {
    const game = table()
    game.put(1, 'Forsaken Wastes', 'wastes')
    expect(game.cast(2, 'Disenchant', { targetCardId: 'wastes' })).toBe(2)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(15)
    expect(game.seats[0].lifeTotal).toBe(20)
    expect(game.ids(game.seats[0].graveyardCards)).toContain('wastes')
  })

  it('may untap when you become the target of a spell, not a permanent you control (Dormant Gomazoa)', () => {
    const game = table()
    const gomazoa = game.put(1, 'Dormant Gomazoa', 'gomazoa')
    gomazoa.rotation = 90
    game.put(1, 'Grizzly Bears', 'bears')
    expect(game.cast(2, 'Shock', { targetCardId: 'bears' })).toBe(1)
    game.resolveAll()
    expect(gomazoa.rotation).toBe(90)
    expect(game.cast(2, 'Shock', { targetSeatId: 1 })).toBe(2)
    game.resolveAll()
    expect(gomazoa.rotation).toBe(0)
    expect(game.seats[0].lifeTotal).toBe(18)
  })

  it('is sacrificed when a spell targets the enchanted creature (Spectral Prison)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears')
    const prison = game.put(1, 'Spectral Prison', 'prison')
    prison.attachedToCardId = 'bears'
    expect(game.cast(2, 'Giant Growth', { targetCardId: 'bears' })).toBe(2)
    game.resolveAll()
    expect(game.ids(game.seats[0].graveyardCards)).toContain('prison')
  })

  it('may return another permanent you control an opponent targets, and the spell does nothing (Cloud Cover)', () => {
    const game = table()
    game.put(1, 'Cloud Cover', 'cover')
    game.put(1, 'Grizzly Bears', 'bears')
    expect(game.cast(2, 'Shock', { targetCardId: 'bears' })).toBe(2)
    game.resolveAll()
    expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
    // Not for its controller's own spell, nor for Cloud Cover itself.
    game.put(1, 'Grizzly Bears', 'bears-2')
    expect(game.cast(1, 'Giant Growth', { targetCardId: 'bears-2' })).toBe(1)
    game.resolveAll()
    expect(game.cast(2, 'Disenchant', { targetCardId: 'cover' })).toBe(1)
  })

  it('creates a Wolf when an instant targets a Wolf you control, not another creature (Silverfur Partisan)', () => {
    const game = table()
    game.put(1, 'Silverfur Partisan', 'partisan')
    game.put(1, 'Grizzly Bears', 'bears')
    expect(game.cast(2, 'Giant Growth', { targetCardId: 'bears' })).toBe(1)
    game.resolveAll()
    expect(game.cast(1, 'Giant Growth', { targetCardId: 'partisan' })).toBe(2)
    game.resolveAll()
    const wolves = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Wolf')
    expect(wolves).toHaveLength(1)
  })

  it('may draw a card when an opponent targets a creature you control (Shapers\' Sanctuary)', () => {
    const game = table()
    game.put(1, 'Shapers\' Sanctuary', 'sanctuary')
    game.put(1, 'Grizzly Bears', 'bears')
    expect(game.cast(2, 'Shock', { targetCardId: 'bears' })).toBe(2)
    game.resolveAll()
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})
