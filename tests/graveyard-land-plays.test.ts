import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, playBasicLand } from '../server/rules-engine.mjs'
import { getSeatPlayPermissionView } from '../server/table-view.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SZ2: "You may play lands from your graveyard" from a player static, and a
// permanent's static scoped to the battlefield zone (Mesa Lynx).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ramunap Excavator', 'Icetill Explorer', 'Mesa Lynx', 'Forest', 'Island'])
})

const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
  rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

function board(permanent: string | null, owner = 1, active = 1) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: active, prioritySeatId: active, passedPrioritySeatIds: [], stack: [], continuousEffects: [], landPlaysThisTurn: 0 }
  if (permanent) seats[owner - 1].battlefieldCards.push(copy(permanent, 'source', owner))
  seats[0].graveyardCards.push(copy('Forest', 'forest', 1), copy('Island', 'island', 1))
  return { seats, state }
}

describe('playing lands from your graveyard', () => {
  it('plays a land from your graveyard as your land play (Ramunap Excavator)', () => {
    const { seats, state } = board('Ramunap Excavator')
    expect(getSeatPlayPermissionView(seats, state, seats[0])).toEqual({ canPlayLandsFromGraveyard: true })
    expect(playBasicLand(seats, state, 1, 'forest', { sourceZone: 'graveyard' })).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain('forest')
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['island'])
    // Still one land play each turn.
    expect(playBasicLand(seats, state, 1, 'island', { sourceZone: 'graveyard' }).ok).toBe(false)
  })

  it('needs the permission, and an opponent\'s gives you none', () => {
    const none = board(null)
    expect(getSeatPlayPermissionView(none.seats, none.state, none.seats[0])).toEqual({})
    expect(playBasicLand(none.seats, none.state, 1, 'forest', { sourceZone: 'graveyard' }).ok).toBe(false)
    const theirs = board('Ramunap Excavator', 2)
    expect(getSeatPlayPermissionView(theirs.seats, theirs.state, theirs.seats[0])).toEqual({})
    expect(playBasicLand(theirs.seats, theirs.state, 1, 'forest', { sourceZone: 'graveyard' }).ok).toBe(false)
  })

  it('plays two lands from the graveyard with an additional land play (Icetill Explorer)', () => {
    const { seats, state } = board('Icetill Explorer')
    expect(playBasicLand(seats, state, 1, 'forest', { sourceZone: 'graveyard' })).toMatchObject({ ok: true })
    expect(playBasicLand(seats, state, 1, 'island', { sourceZone: 'graveyard' })).toMatchObject({ ok: true })
    expect(seats[0].graveyardCards).toEqual([])
  })
})

describe('a static explicitly scoped to the battlefield zone', () => {
  it('gets +0/+2 during turns other than yours (Mesa Lynx)', () => {
    for (const [active, toughness] of [[1, 1], [2, 3]]) {
      const { seats, state } = board('Mesa Lynx', 1, active)
      refreshBattlefieldRuleEffects(seats, state)
      const lynx = seats[0].battlefieldCards[0]
      expect(deriveCardCharacteristics(lynx, state.continuousEffects, seats, state).toughness).toBe(toughness)
    }
  })
})
