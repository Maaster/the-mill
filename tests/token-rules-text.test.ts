import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TX1: imported effects that create tokens with rules text of their own, read
// from their stored token definitions: Lander, Pest, Mercenary, Mutagen, Junk.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Galactic Wayfarer', 'Professor of Zoomancy', 'Prickly Pair', 'Crustacean Commando',
    'Boomer Scrapper', 'Mona Lisa, Ever Adaptable', 'Grizzly Bears', 'Forest', 'Island'])
})

function enter(name: string) {
  const copy = (cardName: string, id: string) =>
    ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].mainDeck.push(copy('Island', 'deck-island'), copy('Forest', 'deck-forest'))
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bears'), copy(name, 'source'))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length && !seats[0].pendingLandcycling) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  trigger([{ type: 'permanent-entered', cardId: 'source', seatId: 1 }])
  const tokens = (tokenName: string) => seats[0].battlefieldCards.filter((card: any) => card.name === tokenName)
  const power = (id: string) => {
    const card = seats[0].battlefieldCards.find((item: any) => item.id === id)
    return Number(deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state).power)
  }
  return { seats, state, tokens, resolve, trigger, power, copy }
}

describe('tokens with rules text from imported effects (TX1)', () => {
  it('creates a Lander that searches for a basic land and puts it onto the battlefield tapped (Galactic Wayfarer)', () => {
    const game = enter('Galactic Wayfarer')
    const [lander] = game.tokens('Lander')
    expect(lander).toMatchObject({ isToken: true })
    game.seats[0].manaCounters.colorless = 1
    expect(activateLandAbility(game.seats, game.state, 1, lander.id, 0).ok).toBe(false)
    game.seats[0].manaCounters.colorless = 2
    expect(activateLandAbility(game.seats, game.state, 1, lander.id, 0)).toMatchObject({ ok: true })
    expect(game.tokens('Lander')).toHaveLength(0)
    game.resolve()
    expect(game.seats[0].pendingLandcycling?.candidateCardIds).toEqual(['deck-island', 'deck-forest'])
    expect(resolveLandcycling(game.seats[0], 'deck-forest', () => 0, false, game.state, game.seats))
      .toMatchObject({ ok: true, found: true, destination: 'battlefieldTapped' })
    expect(game.seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: 'deck-forest', rotation: 90 }))
  })

  it('creates a Pest that gains you 1 life when it dies (Professor of Zoomancy)', () => {
    const game = enter('Professor of Zoomancy')
    const [pest] = game.tokens('Pest')
    expect([pest.power, pest.toughness].map(String)).toEqual(['1', '1'])
    pest.damageMarked = 1
    const { events } = performStateBasedActions(game.seats, game.state) as any
    expect(game.tokens('Pest')).toHaveLength(0)
    game.trigger(events)
    expect(game.seats[0].lifeTotal).toBe(21)
  })

  it('creates a Mercenary that taps to give a creature you control +1/+0, only as a sorcery (Prickly Pair)', () => {
    const game = enter('Prickly Pair')
    const [mercenary] = game.tokens('Mercenary')
    // A creature token's {T} ability waits out summoning sickness (rule 302.6).
    expect(activateLandAbility(game.seats, game.state, 1, mercenary.id, 0, 'bears').ok).toBe(false)
    mercenary.enteredTurnNumber = 1
    game.state.cardsEnteredOrChangedControlThisTurn = []
    game.state.step = 'declareAttackers'
    expect(activateLandAbility(game.seats, game.state, 1, mercenary.id, 0, 'bears').ok).toBe(false)
    game.state.step = 'precombatMain'
    expect(game.power('bears')).toBe(2)
    const activated: any = activateLandAbility(game.seats, game.state, 1, mercenary.id, 0, 'bears')
    expect(activated.ok, activated.error).toBe(true)
    expect(mercenary.rotation).toBe(90)
    game.resolve()
    expect(game.power('bears')).toBe(3)
  })

  it('creates a Mutagen that puts a +1/+1 counter on target creature (Crustacean Commando)', () => {
    const game = enter('Crustacean Commando')
    const [mutagen] = game.tokens('Mutagen')
    game.seats[0].manaCounters.colorless = 1
    expect(activateLandAbility(game.seats, game.state, 1, mutagen.id, 0, 'bears')).toMatchObject({ ok: true })
    expect(game.tokens('Mutagen')).toHaveLength(0)
    game.resolve()
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears').plusOneCounters).toBe(1)
  })

  it('creates a Junk that exiles the top card of your library to play this turn (Boomer Scrapper)', () => {
    const game = enter('Boomer Scrapper')
    expect(game.seats[0].lifeTotal).toBe(19)
    const [junk] = game.tokens('Junk')
    expect(activateLandAbility(game.seats, game.state, 1, junk.id, 0)).toMatchObject({ ok: true })
    game.resolve()
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toEqual(['deck-forest'])
  })

  it('creates a Mutagen whenever a player casts a creature spell (Mona Lisa, Ever Adaptable)', () => {
    const game = enter('Mona Lisa, Ever Adaptable')
    expect(game.tokens('Mutagen')).toHaveLength(0)
    const spell = game.copy('Grizzly Bears', 'cast-bears')
    game.seats[0].handCards.push(spell)
    game.seats[0].manaCounters.green = 2
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.tokens('Mutagen')).toHaveLength(1)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('cast-bears')
  })
})
