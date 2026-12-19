import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SB2: "Whenever this creature or another <subtype> you control enters / dies"
// (self-or-other subtype filter), "this creature or
// another enchantment you control", and "or
// another legendary creature you control": the source is of that kind, so the
// trigger watches every permanent of the kind.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Beregond of the Guard', 'Undead Augur', 'Agent of Erebos', 'Loran, Disciple of History',
    'Elite Vanguard', 'Grizzly Bears', 'Lightning Bolt', 'Pacifism', 'Gravecrawler', 'Isamaru, Hound of Konda', 'Sol Ring',
    'Forest'])
})

const MANA = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)), manaCounters: { ...MANA } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // Cast a card from your hand and resolve the stack (its triggers too, until a decision).
  const cast = (spell: any, targets: any = {}) => {
    seats[0].handCards.push(spell)
    refreshBattlefieldRuleEffects(seats, state)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const answer = (value: string) => {
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value)).toContain(value)
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value })
    expect(answered.ok, answered.error).toBe(true)
    resolve()
  }
  const ids = (seat: any, zone = 'battlefieldCards') => seat[zone].map((card: any) => card.id)
  const stats = (id: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    const card = seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
    const derived: any = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [Number(derived.power), Number(derived.toughness), derived.keywords.includes('Vigilance')]
  }
  return { seats, state, copy, cast, answer, ids, stats, resolve }
}

describe('this or another <kind> you control enters', () => {
  it('pumps your creatures when Beregond or another Human you control enters, not for a Bear', () => {
    const game = table()
    game.cast(game.copy('Beregond of the Guard', 'beregond'))
    expect(game.stats('beregond')).toEqual([4, 4, true])
    game.cast(game.copy('Elite Vanguard', 'vanguard'))
    expect(game.stats('beregond')).toEqual([5, 5, true])
    expect(game.stats('vanguard')).toEqual([3, 2, true])
    game.cast(game.copy('Grizzly Bears', 'bears'))
    expect(game.stats('beregond')).toEqual([5, 5, true])
    expect(game.stats('bears')).toEqual([2, 2, false])
  })

  it('exiles a graveyard when Agent of Erebos or another enchantment you control enters', () => {
    const game = table()
    game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'dead-bears', 2))
    game.seats[1].battlefieldCards.push(game.copy('Isamaru, Hound of Konda', 'isamaru', 2))
    game.cast(game.copy('Agent of Erebos', 'agent'))
    game.answer('2')
    expect(game.ids(game.seats[1], 'graveyardCards')).toEqual([])
    expect(game.ids(game.seats[1], 'exileCards')).toEqual(['dead-bears'])
    game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'dead-bears-2', 2))
    game.cast(game.copy('Pacifism', 'pacifism'), { targetCardId: 'isamaru' })
    game.answer('2')
    expect(game.ids(game.seats[1], 'exileCards')).toEqual(['dead-bears', 'dead-bears-2'])
  })

  it('returns an artifact card when Loran or another legendary creature you control enters, not for a nonlegendary one', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Sol Ring', 'ring-1'), game.copy('Sol Ring', 'ring-2'))
    game.cast(game.copy('Loran, Disciple of History', 'loran'))
    game.answer('ring-1')
    expect(game.ids(game.seats[0], 'handCards')).toEqual(['ring-1'])
    game.cast(game.copy('Grizzly Bears', 'bears'))
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    game.cast(game.copy('Isamaru, Hound of Konda', 'isamaru'))
    game.answer('ring-2')
    expect(game.ids(game.seats[0], 'handCards')).toEqual(['ring-1', 'ring-2'])
  })
})

describe('this or another <kind> you control dies', () => {
  it('draws and loses 1 life when Undead Augur or another Zombie you control dies, not for an opponent\'s', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Undead Augur', 'augur'), game.copy('Gravecrawler', 'crawler'))
    game.seats[1].battlefieldCards.push(game.copy('Gravecrawler', 'their-crawler', 2))
    game.cast(game.copy('Lightning Bolt', 'bolt-1'), { targetCardId: 'crawler' })
    expect(game.ids(game.seats[0], 'graveyardCards')).toContain('crawler')
    expect(game.seats[0].lifeTotal).toBe(19)
    expect(game.ids(game.seats[0], 'handCards')).toEqual(['deck-1-3'])
    game.cast(game.copy('Lightning Bolt', 'bolt-2'), { targetCardId: 'their-crawler' })
    expect(game.seats[0].lifeTotal).toBe(19)
    expect(game.ids(game.seats[0], 'handCards')).toEqual(['deck-1-3'])
    game.cast(game.copy('Lightning Bolt', 'bolt-3'), { targetCardId: 'augur' })
    expect(game.ids(game.seats[0], 'graveyardCards')).toContain('augur')
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.ids(game.seats[0], 'handCards')).toEqual(['deck-1-3', 'deck-1-2'])
  })
})
