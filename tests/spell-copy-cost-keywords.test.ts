import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { castSpell as castSpellAnsweringOffers, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KW4: Conspire (702.78), Casualty N (702.153) and Cipher (702.99) on imported
// instants and sorceries.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Burn Trail', 'Join the Maestros', 'Shadow Slice', 'Hill Giant', 'Goblin Piker',
    'Grizzly Bears', 'Llanowar Elves', 'Island', 'Ghastly Discovery', 'Coral Merfolk', 'Wind Drake', 'Cut of the Profits'])
})

const emptyPool = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table(pool: Record<string, number>) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { ...emptyPool } }))
  seats[0].manaCounters = { ...emptyPool, ...pool }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}, choices: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
      choices) as any
  }
  const answer = (choice: object) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, choice)
    expect(answered.ok, answered.error).toBe(true)
  }
  const resolveTop = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    return resolved
  }
  return { seats, state, copy, cast, answer, resolveTop }
}

describe('spell-copying cost keywords on imported spells', () => {
  it('taps two creatures that share a color to copy the spell with conspire (Ghastly Discovery)', () => {
    const game = table({ blue: 1, colorless: 2 })
    game.seats[0].battlefieldCards.push(game.copy('Coral Merfolk', 'merfolk'), game.copy('Wind Drake', 'drake'))
    game.seats[0].handCards.push(game.copy('Grizzly Bears', 'spare-1'), game.copy('Grizzly Bears', 'spare-2'))
    expect(getCardSpellSummary(game.copy('Ghastly Discovery', 'summary'), game.seats)).toMatchObject({ conspire: true })
    const response = game.cast('Ghastly Discovery', 'discovery', {}, { conspireCardIds: ['merfolk', 'drake'] })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].battlefieldCards.every((entry: any) => entry.rotation === 90)).toBe(true)
    expect(game.state.stack.map((item: any) => item.kind)).toEqual(['spell', 'triggeredAbility'])
    // The conspire trigger copies the spell; the copy, then the spell, each draw two and discard one.
    game.resolveTop()
    expect(game.state.stack.map((item: any) => item.label)).toEqual(['Ghastly Discovery', 'Ghastly Discovery copy'])
    game.resolveTop()
    game.answer({ value: 'spare-1' })
    game.resolveTop()
    game.answer({ value: 'spare-2' })
    expect(game.state.stack).toEqual([])
    // Two Grizzly Bears in hand, four cards drawn, two discarded.
    expect(game.seats[0].handCards).toHaveLength(4)
    expect(game.seats[0].graveyardCards.map((entry: any) => entry.id)).toEqual(expect.arrayContaining(['spare-1', 'spare-2', 'discovery']))
  })

  it('needs two untapped creatures sharing a color with it for conspire (Ghastly Discovery)', () => {
    const game = table({ blue: 1, colorless: 2 })
    game.seats[0].battlefieldCards.push(game.copy('Coral Merfolk', 'merfolk'), game.copy('Grizzly Bears', 'bears'))
    const refused = game.cast('Ghastly Discovery', 'discovery', {}, { conspireCardIds: ['merfolk', 'bears'] })
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/share a color/)
    expect(game.seats[0].battlefieldCards.every((entry: any) => entry.rotation === 0)).toBe(true)
  })

  it('sacrifices a creature with enough power to copy the spell with casualty (Join the Maestros)', () => {
    const weak = table({ black: 1, colorless: 4 })
    weak.seats[0].battlefieldCards.push(weak.copy('Llanowar Elves', 'elves'))
    const refused = weak.cast('Join the Maestros', 'maestros', {}, { casualtySacrificeCardId: 'elves' })
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/power 2 or greater/)
    expect(weak.seats[0].battlefieldCards.map((entry: any) => entry.id)).toEqual(['elves'])

    const game = table({ black: 1, colorless: 4 })
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    const response = game.cast('Join the Maestros', 'maestros', {}, { casualtySacrificeCardId: 'bears' })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((entry: any) => entry.id)).toContain('bears')
    while (game.state.stack.length > 0) game.resolveTop()
    expect(game.seats[0].battlefieldCards.map((entry: any) => entry.name)).toEqual(['Ogre Warrior', 'Ogre Warrior'])
  })

  it('copies X with the spell for casualty (Cut of the Profits)', () => {
    const game = table({ black: 2, colorless: 2 })
    game.seats[0].battlefieldCards.push(game.copy('Hill Giant', 'giant'))
    const response = game.cast('Cut of the Profits', 'cut', {}, { xValue: 2, casualtySacrificeCardId: 'giant' })
    expect(response.ok, response.error).toBe(true)
    while (game.state.stack.length > 0) game.resolveTop()
    // X = 2 for the spell and its copy: four cards drawn, four life lost.
    expect(game.seats[0].handCards).toHaveLength(4)
    expect(game.seats[0].lifeTotal).toBe(16)
  })

  it('encodes the spell on a creature and casts a copy on combat damage with cipher (Shadow Slice)', () => {
    const game = table({ black: 1, colorless: 4 })
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    expect(game.cast('Shadow Slice', 'slice', { targetSeatId: 2 }).ok).toBe(true)
    game.resolveTop()
    expect(game.seats[1].lifeTotal).toBe(17)
    // Then you may exile it encoded on a creature you control.
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseObjects', min: 0, max: 1 })
    game.answer({ cardIds: ['bears'] })
    expect(game.seats[0].exileCards.map((entry: any) => entry.id)).toEqual(['slice'])
    expect(game.seats[0].graveyardCards).toEqual([])

    // Whenever that creature deals combat damage to a player, you may cast a copy for free.
    const events = [{ type: 'damage-dealt', sourceCardId: 'bears', targetSeatId: 2, amount: 2, combatDamage: true }]
    expect(queueTriggeredAbilities(game.seats, game.state, events,
      getBattlefieldTriggeredAbilities(game.seats, events, game.state))).toBe(1)
    game.resolveTop()
    const offer = game.state.pendingKeywordChoice.decision
    expect(offer).toMatchObject({ type: 'castOffer', options: [{ name: 'Shadow Slice', copy: true }] })
    const copy: any = castSpellAnsweringOffers(game.seats, game.state, 1, offer.options[0].id, getCardSpellDefinition(offer.options[0].spellCard),
      { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(copy.ok, copy.error).toBe(true)
    expect(game.state.stack.map((item: any) => item.label)).toEqual(['Shadow Slice'])
    expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
    game.resolveTop()
    expect(game.seats[1].lifeTotal).toBe(14)
    // The copy isn't a card: nothing more is encoded, and the card stays exiled.
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.seats[0].exileCards.map((entry: any) => entry.id)).toEqual(['slice'])
  })


  it('may encode a cipher spell cast from another zone than the hand (Shadow Slice from the graveyard)', () => {
    const game = table({ black: 1, colorless: 4 })
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    // An effect's permission to cast it from the graveyard this turn.
    const slice: any = { ...game.copy('Shadow Slice', 'slice'), graveyardCastPermission: { controllerSeatId: 1, grantedAtTurnNumber: 2 } }
    game.seats[0].graveyardCards.push(slice)
    const response: any = castSpell(game.seats, game.state, 1, slice.id, getCardSpellDefinition(slice), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities, { sourceZone: 'graveyardPermission' })
    expect(response.ok, response.error).toBe(true)
    game.resolveTop()
    expect(game.seats[1].lifeTotal).toBe(17)
    // 702.99a: the spell is represented by a card, so it may be encoded wherever it was cast from.
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseObjects', min: 0, max: 1 })
    game.answer({ cardIds: ['bears'] })
    expect(game.seats[0].exileCards.map((entry: any) => entry.id)).toEqual(['slice'])
    expect(game.seats[0].battlefieldCards[0].cipherEncodedCardId).toBe('slice')
  })
})
