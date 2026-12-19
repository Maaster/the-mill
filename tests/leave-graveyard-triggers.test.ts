import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TM3: "whenever one or more (creature / artifact) cards leave your
// graveyard (during your turn)": one trigger for cards leaving together, when
// one of them is of the named kind; only its controller's graveyard counts.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Willow Geist', 'Rot Farm Mortipede', 'Attuned Hunter', 'Imotekh the Stormlord',
    'Undead Hand Ninja', 'Raise Dead', 'Regrowth', 'Cremate', 'Grizzly Bears', 'Ornithopter', 'Forest', 'Shock'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string) => {
    const permanent = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const bury = (seat: number, name: string, id: string) => seats[seat - 1].graveyardCards.push(copy(name, id, seat))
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
  // Seat `caster` casts `name` targeting `targetCardId` and resolves it; returns
  // how many abilities triggered while it resolved.
  const cast = (caster: number, name: string, targetCardId: string) => {
    if (cards.get(name).type_line === 'Sorcery') state.activeSeatId = caster
    const spell = copy(name, `spell-${name}`, caster)
    seats[caster - 1].handCards.push(spell)
    state.prioritySeatId = caster
    const response: any = castSpell(seats, state, caster, spell.id, getCardSpellDefinition(spell), { targetCardId },
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    const queued = state.stack.length
    resolveAll()
    return queued
  }
  const stats = (card: any) => {
    const characteristics = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [Number(characteristics.power), Number(characteristics.toughness)]
  }
  return { seats, state, put, bury, cast, stats }
}

describe('leaves-your-graveyard triggers', () => {
  it('puts a +1/+1 counter on it when any card leaves your graveyard (Willow Geist)', () => {
    const game = table()
    const geist = game.put(1, 'Willow Geist', 'geist')
    game.bury(1, 'Forest', 'dead-forest')
    expect(game.cast(1, 'Regrowth', 'dead-forest')).toBe(1)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toContain('dead-forest')
    expect(geist.plusOneCounters).toBe(1)
  })

  it('triggers for a creature card only, and not for an opponent\'s graveyard (Rot Farm Mortipede)', () => {
    const game = table()
    const mortipede = game.put(1, 'Rot Farm Mortipede', 'mortipede')
    const [power] = game.stats(mortipede)
    game.bury(1, 'Forest', 'dead-forest')
    expect(game.cast(1, 'Regrowth', 'dead-forest')).toBe(0)
    game.bury(2, 'Grizzly Bears', 'their-bear')
    expect(game.cast(2, 'Raise Dead', 'their-bear')).toBe(0)
    game.bury(1, 'Grizzly Bears', 'dead-bear')
    expect(game.cast(1, 'Raise Dead', 'dead-bear')).toBe(1)
    expect(game.stats(mortipede)[0]).toBe(power + 1)
  })

  it('drains each opponent when a creature card leaves your graveyard (Undead Hand Ninja)', () => {
    const game = table()
    game.put(1, 'Undead Hand Ninja', 'ninja')
    game.bury(1, 'Grizzly Bears', 'dead-bear')
    expect(game.cast(1, 'Raise Dead', 'dead-bear')).toBe(1)
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(21)
  })

  it('creates two Necron Warriors when an artifact card leaves your graveyard (Imotekh the Stormlord)', () => {
    const game = table()
    game.put(1, 'Imotekh the Stormlord', 'imotekh')
    game.bury(1, 'Grizzly Bears', 'dead-bear')
    expect(game.cast(1, 'Raise Dead', 'dead-bear')).toBe(0)
    game.bury(1, 'Ornithopter', 'dead-thopter')
    expect(game.cast(1, 'Regrowth', 'dead-thopter')).toBe(1)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Necron Warrior')).toHaveLength(2)
  })

  it('triggers only during your turn (Attuned Hunter)', () => {
    const game = table()
    const hunter = game.put(1, 'Attuned Hunter', 'hunter')
    for (const id of ['f1', 'f2']) game.bury(1, 'Forest', id)
    game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Forest')), id: 'library-forest', ownerSeatId: 1 })
    game.seats[1].mainDeck.push({ ...structuredClone(cards.get('Forest')), id: 'their-forest', ownerSeatId: 2 })
    expect(game.cast(1, 'Cremate', 'f1')).toBe(1)
    expect(hunter.plusOneCounters).toBe(1)
    // An opponent's turn: an instant exiling a card from your graveyard.
    game.state.activeSeatId = 2
    expect(game.cast(2, 'Cremate', 'f2')).toBe(0)
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toEqual(['f1', 'f2'])
    expect(hunter.plusOneCounters).toBe(1)
  })
})
