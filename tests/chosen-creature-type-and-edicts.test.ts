import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CR5: "becomes the creature type of your choice until end of turn" (it loses
// its other creature types), and an edict that remembers what was sacrificed
// ("If they can't, ...").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Mistform Dreamer', 'Mistform Wakecaster', 'Mistform Mask', 'Invoke Despair',
    'Undercity Plague', 'Grizzly Bears', 'Llanowar Elves', 'Pacifism', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 4 }, (_, index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const answer = (seatId: number, choice: Record<string, unknown>) => {
    expect(state.pendingKeywordChoice?.decision?.chooserSeatId).toBe(seatId)
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, choice)
    expect(response.ok, response.error).toBe(true)
  }
  const activate = (id: string, index: number) => {
    const response: any = activateLandAbility(seats, state, 1, id, index)
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const typeLine = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state).typeLine
  return { seats, state, copy, put, answer, activate, typeLine }
}

describe('becomes the creature type of your choice', () => {
  it('loses its other creature types until end of turn (Mistform Dreamer)', () => {
    const game = table()
    const dreamer = game.put(1, 'Mistform Dreamer', 'dreamer')
    game.activate('dreamer', 0)
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseName', nameKind: 'creatureType' })
    game.answer(1, { value: 'goblin' })
    expect(game.typeLine(dreamer)).toBe('Creature — Goblin')
  })

  it('changes each creature you control (Mistform Wakecaster) and the enchanted creature (Mistform Mask)', () => {
    const game = table()
    const wakecaster = game.put(1, 'Mistform Wakecaster', 'wakecaster')
    const elves = game.put(1, 'Llanowar Elves', 'elves')
    const theirs = game.put(2, 'Grizzly Bears', 'their-bears')
    game.activate('wakecaster', 1)
    game.answer(1, { value: 'Sliver' })
    expect([game.typeLine(wakecaster), game.typeLine(elves), game.typeLine(theirs)])
      .toEqual(['Creature — Sliver', 'Creature — Sliver', 'Creature — Bear'])

    const mask = table()
    const bears = mask.put(1, 'Grizzly Bears', 'bears')
    mask.put(1, 'Mistform Mask', 'mask').attachedToCardId = 'bears'
    mask.activate('mask', 0)
    mask.answer(1, { value: 'Elf' })
    expect(mask.typeLine(bears)).toBe('Creature — Elf')
  })
})

describe('an edict that remembers what was sacrificed', () => {
  it('punishes each kind the target opponent can\'t sacrifice (Invoke Despair)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Pacifism', 'pacifism')
    const spell = game.copy('Invoke Despair', 'spell', 1)
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    // A creature and an enchantment are sacrificed; no planeswalker: 2 life and one card.
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it('has the target player lose life, discard, then sacrifice a permanent (Undercity Plague)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears')
    game.seats[1].handCards.push(game.copy('Island', 'their-island', 2))
    const spell = game.copy('Undercity Plague', 'spell', 1)
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(19)
    // The target player chooses the card to discard.
    game.answer(2, { value: game.state.pendingKeywordChoice.decision.options.find((option: any) => /Island/.test(option.label)).value })
    expect(game.seats[1].handCards).toHaveLength(0)
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
  })
})
