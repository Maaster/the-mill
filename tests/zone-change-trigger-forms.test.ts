import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZT1: zone-change triggers on a permanent as it left (603.10a): this creature with a quality ("dies, if it had a
// +1/+1 counter on it", "if it wasn't blocking"), owner qualities ("owned by another player", "put into your
// graveyard"), and "dies or is put into exile".
let cards: Map<string, any>

const NAMES = ['Promising Duskmage', "Basri's Lieutenant", 'Guildsworn Prowler', 'Kothophed, Soul Hoarder',
  'Kithkin Mourncaller', 'Syr Vondam, Sunstar Exemplar', 'Grizzly Bears', 'Lightning Bolt', 'Swords to Plowshares',
  'Island']

beforeAll(async () => {
  cards = await loadCommanderCardMap(NAMES)
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
    attackers: [], blockers: [] }
  const put = (seatId: number, name: string, id: string, ownerSeatId = seatId) => {
    const card = copy(name, id, ownerSeatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    return resolved
  }
  // Casts a removal spell from seat 1 at a creature and resolves it (queueing what triggers).
  const remove = (spellName: string, targetCardId: string) => {
    const spell = copy(spellName, `${spellName}-${targetCardId}`, 1)
    seats[0].handCards.push(spell)
    const cast: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    resolve()
  }
  const triggers = () => state.stack.filter((item: any) => item.kind === 'triggeredAbility')
  const answer = (choice: any) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, choice)
    expect(answered.ok, answered.error).toBe(true)
  }
  return { seats, state, put, resolve, remove, triggers, answer }
}

describe('ZT1: this creature with a quality as it left', () => {
  it('Promising Duskmage draws a card when it dies with a +1/+1 counter, not without', () => {
    const game = table()
    game.put(1, 'Promising Duskmage', 'plain')
    game.remove('Lightning Bolt', 'plain')
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('plain')
    expect(game.triggers()).toHaveLength(0)
    // A 2/3 with a +1/+1 counter and 1 damage already marked: Lightning Bolt finishes it.
    const grown = game.put(1, 'Promising Duskmage', 'grown')
    grown.plusOneCounters = 1
    grown.damageMarked = 1
    game.remove('Lightning Bolt', 'grown')
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('grown')
    expect(game.triggers()).toHaveLength(1)
    game.resolve()
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it("Basri's Lieutenant makes a Knight for another creature of yours that dies with a +1/+1 counter", () => {
    const game = table()
    game.put(1, "Basri's Lieutenant", 'lieutenant')
    game.put(1, 'Grizzly Bears', 'plain-bear')
    game.put(1, 'Grizzly Bears', 'grown-bear').plusOneCounters = 1
    game.put(2, 'Grizzly Bears', 'their-bear').plusOneCounters = 1
    game.remove('Lightning Bolt', 'plain-bear')
    game.remove('Lightning Bolt', 'their-bear')
    expect(game.triggers()).toHaveLength(0)
    game.remove('Lightning Bolt', 'grown-bear')
    expect(game.triggers()).toHaveLength(1)
    game.resolve()
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Knight')).toHaveLength(1)
  })

  it('Guildsworn Prowler draws when it dies unless it was blocking', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'attacker')
    game.put(1, 'Guildsworn Prowler', 'blocking-prowler')
    game.state.blockers.push({ cardId: 'blocking-prowler', attackerId: 'attacker' })
    game.remove('Lightning Bolt', 'blocking-prowler')
    expect(game.triggers()).toHaveLength(0)
    game.put(1, 'Guildsworn Prowler', 'idle-prowler')
    game.remove('Lightning Bolt', 'idle-prowler')
    expect(game.triggers()).toHaveLength(1)
    game.resolve()
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})

describe('ZT1: owner qualities', () => {
  it('Kothophed draws and loses 1 life for a permanent another player owns, even one you control', () => {
    const game = table()
    game.put(1, 'Kothophed, Soul Hoarder', 'kothophed')
    game.put(1, 'Grizzly Bears', 'my-bear')
    game.put(1, 'Grizzly Bears', 'borrowed-bear', 2)
    game.put(2, 'Grizzly Bears', 'their-bear')
    game.remove('Lightning Bolt', 'my-bear')
    expect(game.triggers()).toHaveLength(0)
    game.remove('Lightning Bolt', 'borrowed-bear')
    game.remove('Lightning Bolt', 'their-bear')
    expect(game.triggers()).toHaveLength(2)
    game.resolve()
    game.resolve()
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.seats[0].lifeTotal).toBe(18)
  })

  it('Kithkin Mourncaller may draw for an attacking Kithkin or Elf put into your graveyard, not a blocking one', () => {
    const game = table()
    game.put(1, 'Kithkin Mourncaller', 'mourncaller')
    game.put(1, 'Grizzly Bears', 'bear')
    game.state.attackers.push({ cardId: 'mourncaller', defenderSeatId: 2 }, { cardId: 'bear', defenderSeatId: 2 })
    game.remove('Lightning Bolt', 'bear')
    expect(game.triggers()).toHaveLength(0)
    game.put(1, 'Kithkin Mourncaller', 'home-kithkin')
    game.remove('Lightning Bolt', 'home-kithkin')
    expect(game.triggers()).toHaveLength(0)
    game.remove('Lightning Bolt', 'mourncaller')
    // The attacking Kithkin itself died: its own ability looks back (603.10a), and the other Mourncaller
    // went to the graveyard before it.
    expect(game.triggers()).toHaveLength(1)
    game.resolve()
    game.answer({ value: 'yes' })
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})

describe('ZT1: dies or is put into exile', () => {
  it('Syr Vondam grows and gains life when another creature you control dies or is exiled', () => {
    const game = table()
    game.put(1, 'Syr Vondam, Sunstar Exemplar', 'vondam')
    game.put(1, 'Grizzly Bears', 'bolted')
    game.put(1, 'Grizzly Bears', 'exiled')
    game.put(2, 'Grizzly Bears', 'their-bear')
    game.remove('Lightning Bolt', 'their-bear')
    expect(game.triggers()).toHaveLength(0)
    game.remove('Lightning Bolt', 'bolted')
    expect(game.triggers()).toHaveLength(1)
    game.resolve()
    game.remove('Swords to Plowshares', 'exiled')
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toContain('exiled')
    expect(game.triggers()).toHaveLength(1)
    game.resolve()
    const vondam = game.seats[0].battlefieldCards.find((card: any) => card.id === 'vondam')
    expect(vondam.plusOneCounters).toBe(2)
    // Swords to Plowshares gave seat 1 two life for the exiled Bears, and Vondam 1 life each time.
    expect(game.seats[0].lifeTotal).toBe(24)
  })
})
