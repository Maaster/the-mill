import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CR4: a step reading what a Destroy destroyed ("if an artifact is destroyed
// this way", "if a permanent you controlled or a token was destroyed this
// way"), the target as it last existed ("if that creature was blue or
// black", "if that land was nonbasic"), and what a Sacrifice sacrificed ("If
// you can't, ...", "If that player doesn't, ...").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Smashing Success', 'Break the Spell', "Gloomwidow's Feast", 'Helldozer', 'Lord of the Pit',
    'Pillar Tombs of Aku', 'Ravenous Vampire', 'Sol Ring', 'Pacifism', 'Forest', 'Island', 'Ancient Tomb', 'Grizzly Bears',
    'Serra Angel', 'Wind Drake', 'Darksteel Myr'])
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
  const cast = (name: string, targetCardId: string) => {
    const spell = copy(name, 'spell', 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId })
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const answer = (seatId: number, choice: Record<string, unknown>) => {
    expect(state.pendingKeywordChoice?.decision?.chooserSeatId).toBe(seatId)
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, choice)
    expect(response.ok, response.error).toBe(true)
  }
  // From the untap step to the upkeep of `seatId`, resolving its upkeep trigger up to its first choice.
  const upkeep = (seatId: number) => {
    state.step = 'untap'
    state.activeSeatId = seatId
    state.prioritySeatId = seatId
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(advanced.queuedTriggerCount).toBe(1)
    if (advanced.turnState && advanced.turnState !== state) Object.assign(state, advanced.turnState)
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const tokens = (seatId: number) => seats[seatId - 1].battlefieldCards.filter((card: any) => card.isToken).map((card: any) => card.name)
  const ids = (seatId: number) => seats[seatId - 1].battlefieldCards.map((card: any) => card.id)
  return { seats, state, put, cast, answer, upkeep, tokens, ids }
}

describe('what a Destroy destroyed', () => {
  it('creates a Treasure only when an artifact is destroyed (Smashing Success)', () => {
    const artifact = table()
    artifact.put(2, 'Sol Ring', 'ring')
    artifact.cast('Smashing Success', 'ring')
    expect(artifact.tokens(1)).toEqual(['Treasure'])
    const land = table()
    land.put(2, 'Forest', 'forest')
    land.cast('Smashing Success', 'forest')
    expect(land.ids(2)).toEqual([])
    expect(land.tokens(1)).toEqual([])
    // An indestructible artifact isn't destroyed: no Treasure.
    const kept = table()
    kept.put(2, 'Darksteel Myr', 'myr')
    kept.cast('Smashing Success', 'myr')
    expect(kept.ids(2)).toEqual(['myr'])
    expect(kept.tokens(1)).toEqual([])
  })

  it('draws only when a permanent you controlled was destroyed (Break the Spell)', () => {
    const own = table()
    own.put(1, 'Grizzly Bears', 'bears')
    own.put(1, 'Pacifism', 'pacifism').attachedToCardId = 'bears'
    own.cast('Break the Spell', 'pacifism')
    expect(own.seats[0].handCards).toHaveLength(1)
    const theirs = table()
    theirs.put(2, 'Pacifism', 'their-pacifism')
    theirs.cast('Break the Spell', 'their-pacifism')
    expect(theirs.ids(2)).toEqual([])
    expect(theirs.seats[0].handCards).toHaveLength(0)
  })
})

describe('the destroyed target as it last existed', () => {
  it('creates a Spider when that creature was blue (Gloomwidow\'s Feast)', () => {
    const blue = table()
    blue.put(2, 'Wind Drake', 'drake')
    blue.cast("Gloomwidow's Feast", 'drake')
    expect(blue.ids(2)).toEqual([])
    expect(blue.tokens(1)).toEqual(['Spider'])
    const white = table()
    white.put(2, 'Serra Angel', 'angel')
    white.cast("Gloomwidow's Feast", 'angel')
    expect(white.ids(2)).toEqual([])
    expect(white.tokens(1)).toEqual([])
  })

  it('untaps when that land was nonbasic (Helldozer)', () => {
    const destroy = (land: string) => {
      const game = table()
      const helldozer = game.put(1, 'Helldozer', 'helldozer')
      game.put(2, land, 'land')
      const response: any = activateLandAbility(game.seats, game.state, 1, 'helldozer', 0, 'land')
      expect(response.ok, response.error).toBe(true)
      expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
      expect(game.ids(2)).toEqual([])
      return helldozer.rotation
    }
    expect(destroy('Ancient Tomb')).toBe(0)
    expect(destroy('Forest')).toBe(90)
  })
})

describe('what a Sacrifice sacrificed', () => {
  it('deals 7 damage only when you can\'t sacrifice another creature (Lord of the Pit)', () => {
    const alone = table()
    alone.put(1, 'Lord of the Pit', 'lord')
    alone.upkeep(1)
    expect(alone.seats[0].lifeTotal).toBe(13)
    const fed = table()
    fed.put(1, 'Lord of the Pit', 'lord')
    fed.put(1, 'Grizzly Bears', 'bears')
    fed.upkeep(1)
    expect(fed.ids(1)).toEqual(['lord'])
    expect(fed.seats[0].lifeTotal).toBe(20)
  })

  it('makes the upkeep player lose 5 life and sacrifices itself if they don\'t sacrifice (Pillar Tombs of Aku)', () => {
    const game = table()
    game.put(1, 'Pillar Tombs of Aku', 'tombs')
    game.put(2, 'Grizzly Bears', 'bears')
    game.upkeep(2)
    game.answer(2, { cardIds: [] })
    expect(game.seats[1].lifeTotal).toBe(15)
    expect(game.ids(1)).toEqual([])
    expect(game.ids(2)).toEqual(['bears'])

    const paid = table()
    paid.put(1, 'Pillar Tombs of Aku', 'tombs')
    paid.put(2, 'Grizzly Bears', 'bears')
    paid.upkeep(2)
    paid.answer(2, { cardIds: ['bears'] })
    expect(paid.seats[1].lifeTotal).toBe(20)
    expect(paid.ids(1)).toEqual(['tombs'])
  })

  it('grows when you sacrifice, and taps when you don\'t (Ravenous Vampire)', () => {
    const game = table()
    const vampire = game.put(1, 'Ravenous Vampire', 'vampire')
    game.put(1, 'Grizzly Bears', 'bears')
    game.upkeep(1)
    game.answer(1, { cardIds: ['bears'] })
    expect(vampire.plusOneCounters).toBe(1)
    expect(vampire.rotation).toBe(0)
    const declined = table()
    const hungry = declined.put(1, 'Ravenous Vampire', 'vampire')
    declined.put(1, 'Grizzly Bears', 'bears')
    declined.upkeep(1)
    declined.answer(1, { cardIds: [] })
    expect(hungry.plusOneCounters ?? 0).toBe(0)
    expect(hungry.rotation).toBe(90)
  })
})
