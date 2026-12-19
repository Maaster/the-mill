import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardActivatedAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MY2: "exchange control of two target creatures" (701.12), "you may tap any
// number of untapped creatures (Gates, Vampires) you control" with what
// follows reading the tapped ones, "Tap it." after a self pump, and "you may
// cast any number of spells from among cards exiled this way".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Switcheroo', 'Ledev Champion', 'Guild Summit', 'Urge to Feed', 'Iron-Shield Elf',
    'Hellcarver Demon', 'Grizzly Bears', 'Hill Giant', 'Azorius Guildgate', 'Vampire Interloper', 'Lightning Bolt',
    'Divination', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 8 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const trigger = (event: any) => queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const answer = (value: any) => {
    const response: any = resolvePendingKeywordChoice(seats, state, 1, value)
    expect(response.ok, response.error).toBe(true)
  }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const stats = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  }
  const ids = (seatId: number, zone = 'battlefieldCards') => seats[seatId - 1][zone].map((card: any) => card.id).sort()
  return { seats, state, copy, put, trigger, resolve, answer, cast, stats, ids }
}

describe('exchanges, taps of any number, and casting any number of exiled spells', () => {
  it('exchanges control of two target creatures (Switcheroo)', () => {
    const game = table()
    game.put('Grizzly Bears', 'bears')
    game.put('Hill Giant', 'giant', 2)
    game.cast('Switcheroo', 'switcheroo', { targetCardId: 'bears', secondTargetCardId: 'giant' })
    game.resolve()
    expect(game.ids(1)).toEqual(['giant'])
    expect(game.ids(2)).toEqual(['bears'])
  })

  it('exchanges nothing when both targets have the same controller (Switcheroo, 701.12b)', () => {
    const game = table()
    game.put('Grizzly Bears', 'bears')
    game.put('Hill Giant', 'giant')
    game.cast('Switcheroo', 'switcheroo', { targetCardId: 'bears', secondTargetCardId: 'giant' })
    game.resolve()
    expect(game.ids(1)).toEqual(['bears', 'giant'])
    expect(game.ids(2)).toEqual([])
  })

  it('gets +1/+1 for each creature tapped as it attacks (Ledev Champion)', () => {
    const game = table()
    const champion = game.put('Ledev Champion', 'champion')
    const bears = game.put('Grizzly Bears', 'bears')
    const giant = game.put('Hill Giant', 'giant')
    game.put('Grizzly Bears', 'their-bears', 2)
    expect(game.trigger({ type: 'creature-attacks', cardId: 'champion', seatId: 1, defenderSeatId: 2 })).toBe(1)
    game.resolve()
    const offered = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id ?? option.value).sort()
    expect(offered).toEqual(['bears', 'champion', 'giant'].sort())
    game.answer({ values: ['bears', 'giant'] })
    expect([bears.rotation, giant.rotation]).toEqual([90, 90])
    expect(game.stats(champion)).toMatchObject({ power: 4, toughness: 4 })
  })

  it('draws a card for each Gate tapped as it enters (Guild Summit)', () => {
    const game = table()
    game.put('Guild Summit', 'summit')
    game.put('Azorius Guildgate', 'gate-1')
    game.put('Azorius Guildgate', 'gate-2')
    expect(game.trigger({ type: 'permanent-entered', cardId: 'summit', seatId: 1 })).toBe(1)
    game.resolve()
    game.answer({ values: ['gate-2'] })
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'gate-2').rotation).toBe(90)
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'gate-1').rotation).toBe(0)
  })

  it('puts a +1/+1 counter on each Vampire tapped (Urge to Feed)', () => {
    const game = table()
    const vampire = game.put('Vampire Interloper', 'vampire')
    const giant = game.put('Hill Giant', 'giant', 2)
    game.cast('Urge to Feed', 'urge', { targetCardId: 'giant' })
    game.resolve()
    expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id ?? option.value)).toEqual(['vampire'])
    game.answer({ values: ['vampire'] })
    expect(vampire.rotation).toBe(90)
    expect(game.stats(vampire)).toMatchObject({ power: 3, toughness: 2 })
    // -3/-3 on a 3/3: it dies (704.5f).
    expect(game.ids(2, 'graveyardCards')).toEqual(['giant'])
    void giant
  })

  it('gains indestructible and taps itself (Iron-Shield Elf)', () => {
    const game = table()
    const elf = game.put('Iron-Shield Elf', 'elf')
    const [ability]: any[] = getCardActivatedAbilities(elf, game.seats)
    expect(JSON.stringify(ability)).toContain(JSON.stringify([
      { op: 'modify', objects: { source: true }, addKeywords: ['Indestructible'], duration: 'untilEndOfTurn' },
      { op: 'tap', objects: { source: true } }]))
  })

  it('offers the exiled spells again after each cast until you decline (Hellcarver Demon)', () => {
    const game = table()
    game.put('Hellcarver Demon', 'demon')
    game.put('Grizzly Bears', 'bears')
    // The top of the library is the end of the list.
    game.seats[0].mainDeck = [...Array.from({ length: 5 }, (_, index) => game.copy('Forest', `deck-${index}`)),
      game.copy('Forest', 'land'), game.copy('Lightning Bolt', 'bolt'), game.copy('Divination', 'divination')]
    expect(game.trigger({ type: 'damage-dealt', sourceCardId: 'demon', targetSeatId: 2, amount: 6, combatDamage: true })).toBe(1)
    game.resolve()
    while (game.state.pendingKeywordChoice && game.state.pendingKeywordChoice.decision.type !== 'castOffer') {
      game.answer(game.state.pendingKeywordChoice.decision.type === 'orderObjects' ? { values: [] } : { values: [] })
    }
    expect(game.ids(1)).toEqual(['demon'])
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toHaveLength(6)
    const offer = game.state.pendingKeywordChoice.decision
    expect(offer.options.map((option: any) => option.id).sort()).toEqual(['bolt', 'divination'])
    const divination = game.seats[0].exileCards.find((card: any) => card.id === 'divination')
    const response: any = castSpell(game.seats, game.state, 1, 'divination', getCardSpellDefinition(divination), {}, getBattlefieldTriggeredAbilities,
      { sourceZone: 'effect' })
    expect(response.ok, response.error).toBe(true)
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'castOffer' })
    expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['bolt'])
    game.answer({ value: 'decline' })
    expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    expect(game.state.stack.filter((item: any) => item.kind === 'spell')).toHaveLength(1)
  })
})
