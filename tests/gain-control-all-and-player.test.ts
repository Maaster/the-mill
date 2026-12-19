import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SV3: "gain control of all <kind> [until end of turn]. [Untap them. They gain
// haste until end of turn.]" (Broadcast Takeover, Mob Rule, Brand, Subjugate
// the Hobbits), "target opponent gains control of this creature" (Sleeper
// Agent, Humble Defector) and "target opponent gains control of all other
// permanents you control" (Sky Swallower). A permanent that changes control is
// removed from combat (506.4).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Broadcast Takeover', 'Mob Rule', 'Brand', 'Subjugate the Hobbits', 'Sleeper Agent',
    'Humble Defector', 'Sky Swallower', 'Ornithopter', 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[0].mainDeck.push(copy('Island', 'island-1', 1), copy('Island', 'island-2', 1))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // `owner` owns it; it is on `seat`'s battlefield.
  const put = (seat: number, name: string, id: string, { tapped = false, owner = seat } = {}) => {
    const permanent = { ...copy(name, id, owner), rotation: tapped ? 90 : 0 }
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  // Answers a trigger's target choice with the opponent.
  const resolveAll = () => {
    for (let guard = 0; guard < 20 && (state.stack.length > 0 || state.pendingKeywordChoice); guard += 1) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => String(option.value))
        const answered = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId,
          { value: options.includes('2') ? '2' : options[0] })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (seat: number, name: string, id: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, id, seat)
    seats[seat - 1].handCards.push(spell)
    state.prioritySeatId = seat
    return castSpell(seats, state, seat, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const ids = (seat: number) => seats[seat - 1].battlefieldCards.map((card: any) => card.id).sort()
  const keywords = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state).keywords
  return { seats, state, put, cast, resolveAll, ids, keywords }
}

describe('gain control of all (SV3)', () => {
  it('takes the opponents\' artifacts until end of turn, untaps them and gives them haste (Broadcast Takeover)', () => {
    const game = table()
    const ring = game.put(2, 'Sol Ring', 'ring', { tapped: true })
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(1, 'Ornithopter', 'mine', { tapped: true })
    expect(game.cast(1, 'Broadcast Takeover', 'takeover').ok).toBe(true)
    game.resolveAll()
    expect(game.ids(1)).toEqual(['mine', 'ring'])
    expect(ring.rotation).toBe(0)
    expect(ring.temporaryControlReturnSeatId).toBe(2)
    expect(game.keywords(ring)).toContain('Haste')
    // "Them" are the artifacts taken: your own tapped artifact stays tapped.
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'mine').rotation).toBe(90)
  })

  it('takes the creatures with power 4 or greater, or 3 or less (Mob Rule)', () => {
    const game = table()
    game.put(2, 'Craw Wurm', 'wurm', { tapped: true })
    game.put(2, 'Grizzly Bears', 'bears')
    const card = { ...structuredClone(cards.get('Mob Rule')), id: 'mob', ownerSeatId: 1 }
    game.seats[0].handCards.push(card)
    const response: any = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), {},
      getBattlefieldTriggeredAbilities, { modeIndexes: [0] })
    expect(response.ok, response.error).toBe(true)
    game.resolveAll()
    expect(game.ids(1)).toEqual(['wurm'])
    expect(game.ids(2)).toEqual(['bears'])
  })

  it('takes back every permanent you own and removes it from combat (Brand, 506.4)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'stolen', { owner: 1 })
    game.put(2, 'Hill Giant', 'giant')
    game.state.step = 'declareBlockers'
    game.state.activeSeatId = 2
    game.state.attackers = [{ cardId: 'stolen', defenderSeatId: 1 }, { cardId: 'giant', defenderSeatId: 1 }]
    expect(game.cast(1, 'Brand', 'brand').ok).toBe(true)
    game.resolveAll()
    expect(game.ids(1)).toEqual(['stolen'])
    expect(game.ids(2)).toEqual(['giant'])
    expect(game.state.attackers.map((attacker: any) => attacker.cardId)).toEqual(['giant'])
  })

  it('takes each noncommander creature with mana value 3 or less (Subjugate the Hobbits)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears')
    const commander = game.put(2, 'Hill Giant', 'commander')
    game.seats[1].commanderCard = commander
    game.put(2, 'Craw Wurm', 'wurm')
    expect(game.cast(1, 'Subjugate the Hobbits', 'subjugate').ok).toBe(true)
    game.resolveAll()
    expect(game.ids(1)).toEqual(['bears'])
    expect(game.ids(2)).toEqual(['commander', 'wurm'])
  })
})

describe('target opponent gains control (SV3)', () => {
  it('gives itself to the target opponent as it enters (Sleeper Agent)', () => {
    const game = table()
    expect(game.cast(1, 'Sleeper Agent', 'agent').ok).toBe(true)
    game.resolveAll()
    expect(game.ids(1)).toEqual([])
    expect(game.ids(2)).toEqual(['agent'])
  })

  it('draws two cards and gives itself to the target opponent (Humble Defector)', () => {
    const game = table()
    game.put(1, 'Humble Defector', 'defector')
    const activation: any = activateLandAbility(game.seats, game.state, 1, 'defector', 0, undefined, undefined, 2)
    expect(activation.ok, activation.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['island-1', 'island-2'])
    expect(game.ids(2)).toEqual(['defector'])
  })

  it('gives all your other permanents to the target opponent (Sky Swallower)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Sol Ring', 'ring')
    expect(game.cast(1, 'Sky Swallower', 'swallower').ok).toBe(true)
    game.resolveAll()
    expect(game.ids(1)).toEqual(['swallower'])
    expect(game.ids(2)).toEqual(['bears', 'ring'])
  })
})
