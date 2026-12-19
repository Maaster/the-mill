import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TN3: "whenever you commit a crime" (700.13): a spell or a triggered ability
// of yours targeting an opponent, something they control or a card in their
// graveyard; once each turn when the text says so.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Raven of Fell Omens', 'Overzealous Muscle', 'Sharktocrab', 'Shock', 'Cremate',
    'Battlegrowth', 'Grizzly Bears', 'Forest'])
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
        const answered = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? choice.chooserSeatId, answer,
          getBattlefieldTriggeredAbilities)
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
  const bury = (seat: number, name: string, id: string) => seats[seat - 1].graveyardCards.push(copy(name, id, seat))
  return { seats, state, put, cast, ids, bury }
}

describe('commit-a-crime triggers', () => {
  it('drains once each turn for a spell targeting an opponent\'s creature, not your own (Raven of Fell Omens)', () => {
    const game = table()
    game.put(1, 'Raven of Fell Omens', 'raven')
    game.put(1, 'Grizzly Bears', 'bear')
    game.put(2, 'Grizzly Bears', 'their-bear')
    expect(game.cast(1, 'Shock', 'bear')).toBe(0)
    expect(game.seats[1].lifeTotal).toBe(20)
    expect(game.cast(1, 'Shock', 'their-bear')).toBe(1)
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(21)
    game.put(2, 'Grizzly Bears', 'their-bear-2')
    expect(game.cast(1, 'Shock', 'their-bear-2')).toBe(0)
    expect(game.seats[1].lifeTotal).toBe(19)
  })

  it('counts a card in an opponent\'s graveyard as a crime, and not one in yours', () => {
    const game = table()
    game.put(1, 'Raven of Fell Omens', 'raven')
    game.bury(1, 'Forest', 'my-forest')
    game.bury(2, 'Forest', 'their-forest')
    expect(game.cast(1, 'Cremate', 'my-forest')).toBe(0)
    expect(game.seats[1].lifeTotal).toBe(20)
    expect(game.cast(1, 'Cremate', 'their-forest')).toBe(1)
    expect(game.ids(game.seats[1].exileCards)).toContain('their-forest')
    expect(game.seats[1].lifeTotal).toBe(19)
  })

  it('counts a triggered ability of yours targeting an opponent\'s creature (Sharktocrab)', () => {
    const game = table()
    game.put(1, 'Raven of Fell Omens', 'raven')
    game.put(1, 'Sharktocrab', 'sharktocrab')
    const theirs = game.put(2, 'Grizzly Bears', 'their-bear')
    // Battlegrowth on your own creature isn't a crime; Sharktocrab's trigger
    // targeting the opponent's Bears is.
    game.cast(1, 'Battlegrowth', 'sharktocrab')
    expect(theirs.rotation).toBe(90)
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(21)
  })

  it('gains indestructible only for a crime during your turn (Overzealous Muscle)', () => {
    const game = table()
    const muscle = game.put(1, 'Overzealous Muscle', 'muscle')
    game.put(2, 'Grizzly Bears', 'their-bear')
    game.state.activeSeatId = 2
    expect(game.cast(1, 'Shock', 'their-bear')).toBe(0)
    expect(deriveCardCharacteristics(muscle, game.state.continuousEffects, game.seats, game.state).keywords)
      .not.toContain('Indestructible')
    game.state.activeSeatId = 1
    game.put(2, 'Grizzly Bears', 'their-bear-2')
    expect(game.cast(1, 'Shock', 'their-bear-2')).toBe(1)
    expect(deriveCardCharacteristics(muscle, game.state.continuousEffects, game.seats, game.state).keywords)
      .toContain('Indestructible')
  })
})
