import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CC1: "<players> can't cast <spells> [during your turn]" and "can't cast more
// than one spell each turn" from a permanent on the battlefield.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Steel Golem', 'Llawan, Cephalid Empress', 'Dragonlord Dromoka', 'Rule of Law',
    'Grizzly Bears', 'Wind Drake', 'Shock'])
})

// Seat `owner` controls `permanent`; seat 1 tries to cast `name` on seat `active`'s turn
// after casting `castBefore` spells this turn.
function tryCast(permanent: string, name: string, { owner = 1, active = 1, castBefore = 0 } = {}) {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: active, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
    spellCastCountsBySeatThisTurn: castBefore ? { 1: castBefore } : {} }
  seats[owner - 1].battlefieldCards.push(copy(permanent, 'source', owner))
  const spell = copy(name, 'spell', 1)
  seats[0].handCards.push(spell)
  const targets = name === 'Shock' ? { targetSeatId: 2 } : {}
  const cast: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, {})
  return cast.ok ? true : cast.error
}

describe('statics that stop players casting spells', () => {
  it('stops its controller casting creature spells, not other spells (Steel Golem)', () => {
    expect(tryCast('Steel Golem', 'Grizzly Bears')).toBe('Steel Golem prevents you from casting that spell.')
    expect(tryCast('Steel Golem', 'Shock')).toBe(true)
    // An opponent's Steel Golem doesn't stop you.
    expect(tryCast('Steel Golem', 'Grizzly Bears', { owner: 2, active: 1 })).toBe(true)
  })

  it('stops opponents casting blue creature spells only (Llawan, Cephalid Empress)', () => {
    expect(tryCast('Llawan, Cephalid Empress', 'Wind Drake', { owner: 2 })).toBe('Llawan, Cephalid Empress prevents you from casting that spell.')
    expect(tryCast('Llawan, Cephalid Empress', 'Grizzly Bears', { owner: 2 })).toBe(true)
    expect(tryCast('Llawan, Cephalid Empress', 'Wind Drake')).toBe(true)
  })

  it('stops opponents casting spells during its controller\'s turn only (Dragonlord Dromoka)', () => {
    expect(tryCast('Dragonlord Dromoka', 'Shock', { owner: 2, active: 2 })).toBe('Dragonlord Dromoka prevents you from casting that spell.')
    expect(tryCast('Dragonlord Dromoka', 'Shock', { owner: 2, active: 1 })).toBe(true)
  })

  it('allows one spell each turn, counting spells cast before it (Rule of Law)', () => {
    expect(tryCast('Rule of Law', 'Shock', { owner: 2 })).toBe(true)
    expect(tryCast('Rule of Law', 'Shock', { owner: 2, castBefore: 1 })).toBe('You can\'t cast more than one spell each turn.')
  })
})
