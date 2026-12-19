import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { getStaticLibraryTopView } from '../server/rules-casting/library-top-permissions.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, playBasicLand } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SZ3: player statics on the top card of a library: looked at, revealed, and
// played from there.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Courser of Kruphix', "Garruk's Horde", 'Sphinx of Jwar Isle', 'Field of Dreams',
    'Future Sight', 'Forest', 'Grizzly Bears', 'Shock'])
})

const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
  rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

// Seat `owner` controls `permanent`; seat 1's library has `top` on top.
function board(permanent: string, top: string, owner = 1) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Forest', `bottom-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], landPlaysThisTurn: 0 }
  seats[owner - 1].battlefieldCards.push(copy(permanent, 'source', owner))
  seats[0].mainDeck.push(copy(top, 'top', 1))
  return { seats, state }
}

function castTop(seats: any[], state: any) {
  const card = seats[0].mainDeck.at(-1)
  const targets = card.name === 'Shock' ? { targetSeatId: 2 } : {}
  const cast: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities,
    { sourceZone: 'libraryTop' })
  return cast.ok ? true : cast.error
}

describe('statics on the top card of a library', () => {
  it('reveals the top card and plays a land from there, not a spell (Courser of Kruphix)', () => {
    const { seats, state } = board('Courser of Kruphix', 'Forest')
    expect(getStaticLibraryTopView(seats, state, seats[0])).toEqual({ revealed: true, lookedAt: false, playable: true })
    expect(getStaticLibraryTopView(seats, state, seats[1])).toEqual({ revealed: false, lookedAt: false, playable: false })
    expect(playBasicLand(seats, state, 1, 'top', { sourceZone: 'libraryTop' })).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain('top')
    const spell = board('Courser of Kruphix', 'Grizzly Bears')
    expect(getStaticLibraryTopView(spell.seats, spell.state, spell.seats[0]).playable).toBe(false)
    expect(castTop(spell.seats, spell.state)).toBe('This card has no supported permission to be cast from the top of your library.')
  })

  it('casts creature spells from the top of your library, not other spells (Garruk\'s Horde)', () => {
    const bears = board("Garruk's Horde", 'Grizzly Bears')
    expect(castTop(bears.seats, bears.state)).toBe(true)
    expect(bears.state.stack.at(-1)).toMatchObject({ kind: 'spell', cardSnapshot: { name: 'Grizzly Bears' } })
    const shock = board("Garruk's Horde", 'Shock')
    expect(castTop(shock.seats, shock.state)).toBe('This card has no supported permission to be cast from the top of your library.')
    // An opponent's Garruk's Horde gives you nothing.
    const theirs = board("Garruk's Horde", 'Grizzly Bears', 2)
    expect(castTop(theirs.seats, theirs.state)).toBe('This card has no supported permission to be cast from the top of your library.')
  })

  it('plays lands and casts spells from the top of your library (Future Sight)', () => {
    const shock = board('Future Sight', 'Shock')
    expect(castTop(shock.seats, shock.state)).toBe(true)
    const land = board('Future Sight', 'Forest')
    expect(playBasicLand(land.seats, land.state, 1, 'top', { sourceZone: 'libraryTop' })).toMatchObject({ ok: true })
  })

  it('lets only its controller look at the top card (Sphinx of Jwar Isle), or reveals every library (Field of Dreams)', () => {
    const sphinx = board('Sphinx of Jwar Isle', 'Forest')
    expect(getStaticLibraryTopView(sphinx.seats, sphinx.state, sphinx.seats[0])).toEqual({ revealed: false, lookedAt: true, playable: false })
    expect(playBasicLand(sphinx.seats, sphinx.state, 1, 'top', { sourceZone: 'libraryTop' }).ok).toBe(false)
    const field = board('Field of Dreams', 'Forest', 2)
    for (const seat of field.seats) {
      expect(getStaticLibraryTopView(field.seats, field.state, seat)).toEqual({ revealed: true, lookedAt: false, playable: false })
    }
  })
})
