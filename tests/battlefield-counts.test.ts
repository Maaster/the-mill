import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// B2B: battlefield counts with an attached, named or snow filter and the
// arithmetic modifiers (zone-count quantities),
// checked by number.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Eternal Flame', 'Slash of Light', 'Skred', 'Cleric of the Forward Order',
    'Prophet of the Scarab', 'Loxodon Punisher', 'Champion of the Flame', 'Bonesplitter', 'Rancor', 'Mountain', 'Island',
    'Snow-Covered Island', 'Timberpack Wolf', 'Grizzly Bears', 'Craw Wurm', 'Gravecrawler', 'Lightning Bolt'])
})

function table(pool: Record<string, number> = {}) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6, 7, 8].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].manaCounters = { ...seats[0].manaCounters, ...pool }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatIndex: number, ...names: string[]) => names.map((name, index) => {
    const entry = copy(name, `bf-${seatIndex}-${seats[seatIndex].battlefieldCards.length}-${index}`, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(entry)
    return entry
  })
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities) as any
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const enters = (name: string, id: string) => {
    seats[0].battlefieldCards.push(copy(name, id))
    const event = { type: 'permanent-entered', cardId: id, seatId: 1 }
    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const characteristics = (entry: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(entry, state.continuousEffects, seats, state)
  }
  return { seats, state, copy, put, cast, enters, characteristics }
}

describe('battlefield counts', () => {
  it('deals X to the opponent and half X, rounded up, to you (Eternal Flame)', () => {
    const game = table({ red: 2, colorless: 2 })
    game.put(0, 'Mountain', 'Mountain', 'Mountain', 'Island')
    game.put(1, 'Mountain')
    game.cast('Eternal Flame', 'flame', { targetSeatId: 2 })
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([18, 17])
  })

  it('adds the Equipment you control to the creatures you control (Slash of Light)', () => {
    const game = table({ white: 1, colorless: 1 })
    game.put(0, 'Grizzly Bears', 'Grizzly Bears', 'Bonesplitter', 'Island')
    game.put(1, 'Grizzly Bears', 'Bonesplitter')
    const wurm = game.put(1, 'Craw Wurm')[0]
    game.cast('Slash of Light', 'slash', { targetCardId: wurm.id })
    expect(game.seats[1].battlefieldCards.find((entry: any) => entry.id === wurm.id)?.damageMarked).toBe(3)
  })

  it('counts the snow permanents you control (Skred)', () => {
    const game = table({ red: 1 })
    game.put(0, 'Snow-Covered Island', 'Snow-Covered Island', 'Island')
    game.put(1, 'Snow-Covered Island')
    const wurm = game.put(1, 'Craw Wurm')[0]
    game.cast('Skred', 'skred', { targetCardId: wurm.id })
    expect(game.seats[1].battlefieldCards.find((entry: any) => entry.id === wurm.id)?.damageMarked).toBe(2)
  })

  it('gains 2 life for each creature you control with its name (Cleric of the Forward Order)', () => {
    const game = table()
    game.put(0, 'Cleric of the Forward Order', 'Grizzly Bears')
    game.put(1, 'Cleric of the Forward Order')
    game.enters('Cleric of the Forward Order', 'cleric')
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([24, 20])
  })

  it('draws the greater of the Zombies you control and the Zombie cards in your graveyard (Prophet of the Scarab)', () => {
    const fewer = table()
    fewer.seats[0].graveyardCards.push(fewer.copy('Gravecrawler', 'gy-1'), fewer.copy('Gravecrawler', 'gy-2'),
      fewer.copy('Gravecrawler', 'gy-3'))
    fewer.enters('Prophet of the Scarab', 'prophet')
    // One Zombie on the battlefield (the Prophet), three Zombie cards in the graveyard.
    expect(fewer.seats[0].handCards).toHaveLength(3)

    const more = table()
    more.put(0, 'Gravecrawler', 'Gravecrawler')
    more.seats[0].graveyardCards.push(more.copy('Gravecrawler', 'gy-1'))
    more.enters('Prophet of the Scarab', 'prophet')
    expect(more.seats[0].handCards).toHaveLength(3)
  })

  it('gets +2/+2 for each Equipment attached to it, not to another creature (Loxodon Punisher)', () => {
    const game = table()
    const [punisher, bears] = game.put(0, 'Loxodon Punisher', 'Grizzly Bears')
    const [first, second, third] = game.put(0, 'Bonesplitter', 'Bonesplitter', 'Bonesplitter')
    first.attachedToCardId = punisher.id
    second.attachedToCardId = punisher.id
    third.attachedToCardId = bears.id
    const derived = game.characteristics(punisher)
    // 2/2, +4/+4 from the two Equipment attached to it (toughness: Bonesplitter adds power only).
    expect(derived.toughness).toBe(6)
  })

  it('counts Auras and Equipment attached to it (Champion of the Flame)', () => {
    const game = table()
    const [champion] = game.put(0, 'Champion of the Flame')
    const [aura, equipment] = game.put(0, 'Rancor', 'Bonesplitter')
    aura.attachedToCardId = champion.id
    equipment.attachedToCardId = champion.id
    const derived = game.characteristics(champion)
    // 1/1, +4/+4 for the two attachments (toughness: Rancor and Bonesplitter add power only).
    expect(derived.toughness).toBe(5)
  })

  it('gets +1/+1 for each other creature you control with its name, never below +0 (Timberpack Wolf)', () => {
    const game = table()
    const [alone] = game.put(0, 'Timberpack Wolf')
    expect([game.characteristics(alone).power, game.characteristics(alone).toughness]).toEqual([2, 2])
    const [second, third] = game.put(0, 'Timberpack Wolf', 'Timberpack Wolf')
    game.put(1, 'Timberpack Wolf')
    expect(game.characteristics(second).toughness).toBe(4)
    expect(game.characteristics(third).power).toBe(4)
  })
})
