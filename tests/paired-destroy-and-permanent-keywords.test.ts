import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TQ5: "Destroy target creature and target land" (two targets, each destroyed
// in its own part: 608.2b), and keyword grants on a permanent that need not
// be a creature ("target permanent you control gains hexproof and
// indestructible until end of turn").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Spiteful Blow', 'Stomp and Howl', 'Plague Spores', "Tamiyo's Safekeeping",
    "Blacksmith's Skill", 'Grizzly Bears', 'Forest', 'Sol Ring', 'Pacifism', 'Ornithopter', 'Island'])
})

// The opponent (seat 2) controls a Grizzly Bears, a Forest, a Sol Ring and a
// Pacifism; you (seat 1) control a Sol Ring and an Ornithopter.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: id === 1 ? [copy('Sol Ring', 'my-ring', 1), copy('Ornithopter', 'thopter', 1)]
      : [copy('Grizzly Bears', 'bears', 2), copy('Forest', 'forest', 2), copy('Sol Ring', 'ring', 2), copy('Pacifism', 'pacifism', 2)],
    graveyardCards: [], exileCards: [], mainDeck: [copy('Island', `deck-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targets: Record<string, unknown>) => {
    const card = copy(name, `${name}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  const graveyard = (seat: number) => seats[seat - 1].graveyardCards.map((card: any) => card.id)
  const battlefield = (seat: number) => seats[seat - 1].battlefieldCards.map((card: any) => card.id)
  return { seats, state, cast, resolve, graveyard, battlefield }
}

describe('destroying two targets (TQ5)', () => {
  it('destroys the creature and the land (Spiteful Blow)', () => {
    const game = table()
    const cast = game.cast('Spiteful Blow', { targetCardId: 'bears', secondTargetCardId: 'forest' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.graveyard(2).sort()).toEqual(['bears', 'forest'])
  })

  it('refuses targets of the wrong kind (Stomp and Howl)', () => {
    const game = table()
    expect(game.cast('Stomp and Howl', { targetCardId: 'pacifism', secondTargetCardId: 'ring' }).ok).toBe(false)
    expect(game.cast('Stomp and Howl', { targetCardId: 'ring', secondTargetCardId: 'pacifism' }).ok).toBe(true)
    game.resolve()
    expect(game.graveyard(2).sort()).toEqual(['pacifism', 'ring'])
  })

  it('still destroys the land when the creature is gone (Plague Spores, 608.2b)', () => {
    const game = table()
    expect(game.cast('Plague Spores', { targetCardId: 'bears', secondTargetCardId: 'forest' }).ok).toBe(true)
    game.seats[1].handCards.push(game.seats[1].battlefieldCards.shift())
    game.resolve()
    expect(game.graveyard(2)).toEqual(['forest'])
  })
})

describe('keywords for a permanent that need not be a creature (TQ5)', () => {
  it('makes a noncreature artifact indestructible, so it survives a destroy (Tamiyo\'s Safekeeping)', () => {
    const game = table()
    expect(game.cast("Tamiyo's Safekeeping", { targetCardId: 'my-ring' }).ok).toBe(true)
    game.resolve()
    expect(game.seats[0].lifeTotal).toBe(22)
    // Your own Stomp and Howl may still target it (hexproof stops only
    // opponents); it is indestructible, the Pacifism is destroyed.
    const cast = game.cast('Stomp and Howl', { targetCardId: 'my-ring', secondTargetCardId: 'pacifism' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.battlefield(1)).toContain('my-ring')
    expect(game.graveyard(2)).toEqual(['pacifism'])
  })

  it('refuses a permanent you don\'t control (Tamiyo\'s Safekeeping)', () => {
    const game = table()
    expect(game.cast("Tamiyo's Safekeeping", { targetCardId: 'ring' }).ok).toBe(false)
  })

  it('gives an artifact creature +2/+2 too, and a noncreature artifact only the keywords (Blacksmith\'s Skill)', () => {
    const creature = table()
    expect(creature.cast("Blacksmith's Skill", { targetCardId: 'thopter' }).ok).toBe(true)
    creature.resolve()
    const effects = JSON.stringify(creature.state.continuousEffects)
    expect(effects).toContain('Indestructible')
    expect(creature.state.continuousEffects.some((effect: any) => JSON.stringify(effect).includes('thopter')
      && JSON.stringify(effect).includes('"power":2'))).toBe(true)
    const artifact = table()
    expect(artifact.cast("Blacksmith's Skill", { targetCardId: 'my-ring' }).ok).toBe(true)
    artifact.resolve()
    expect(JSON.stringify(artifact.state.continuousEffects)).not.toContain('"power":2')
  })
})
