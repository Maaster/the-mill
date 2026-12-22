// PZ1: the spells cast this turn (turnState.spellsCastThisTurn), each with the
// characteristics it was cast with: `{ seatId, cardId, name, typeLine, colors }`,
// recorded by castSpell (rules-casting.mjs) and cleared each turn.

import { matchesObject } from './filters.mjs'
import { printedManaCost } from './object-characteristics.mjs'
import { resolvePlayers, resolveSource } from './refs.mjs'
import { manaSpentOnSource, sanitizeManaSpent } from '../rules-mana/mana-restrictions.mjs'
import { manaValueOf } from '../faces/spell-faces.mjs'

export const SPELLS_CAST_THIS_TURN_LIMIT = 500

// The entry castSpell records for a spell it put on the stack.
export function spellCastEntry(seatId, card, characteristics, manaSpent) {
  return {
    seatId,
    cardId: String(card.id ?? '').slice(0, 64),
    name: String(characteristics?.name ?? card.name ?? '').slice(0, 200),
    typeLine: String(characteristics?.typeLine ?? card.type_line ?? '').slice(0, 300),
    colors: (characteristics?.colors ?? card.colors ?? []).filter((color) => /^[WUBRG]$/.test(color)),
    // O22: its keywords as it was cast ("the first spell with flying you cast each turn").
    ...(Array.isArray(characteristics?.keywords) && characteristics.keywords.length > 0
      ? { keywords: characteristics.keywords.filter((keyword) => typeof keyword === 'string').slice(0, 24).map((keyword) => keyword.slice(0, 60)) } : {}),
    // V9A: its mana value as it was cast ("a spell with mana value 4 or greater"; {X} counts 0 here).
    manaValue: Number.isSafeInteger(card.cmc) && card.cmc >= 0 ? card.cmc : manaValueOf(card.mana_cost ?? card.card_faces?.[0]?.mana_cost),
    // EQ1: the mana spent to cast it.
    ...(manaSpent && Object.keys(manaSpent).length > 0 ? { manaSpent } : {}),
    // T5J: {X} in its mana cost ("your first spell with {X} in its mana cost each turn").
    ...(/\{X\}/.test(printedManaCost(card)) ? { hasX: true } : {}),
  }
}

export function recordSpellCast(turnState, seatId, card, characteristics, manaSpent, originZone, kicked = false, faceDown = false) {
  const fromZone = originZone
  const entries = turnState.spellsCastThisTurn ??= []
  if (entries.length < SPELLS_CAST_THIS_TURN_LIMIT) {
    // AA1: Addendum — it was cast during its caster's own main phase (a fact of the cast, not of the resolution).
    entries.push({ ...spellCastEntry(seatId, card, characteristics, manaSpent),
      // R1G: cast from its caster's hand (server/engine/cast-origin.mjs).
      ...(originZone === 'hand' ? { fromHand: true } : {}),
      // L7: the zone it was cast from, for "a spell from your hand".
      ...(typeof fromZone === 'string' && /^[a-zA-Z]{1,20}$/.test(fromZone) ? { fromZone } : {}),
      ...(kicked === true ? { kicked: true } : {}),
      ...(faceDown === true ? { faceDown: true } : {}),
      ...(turnState.activeSeatId === seatId && ['precombatMain', 'postcombatMain'].includes(turnState.step) ? { mainPhase: true } : {}) })
  }
}

// AA1: "if you cast this spell during your main phase": the resolving spell, or the permanent that spell became
// (an Aura's enters trigger), was cast in its caster's main phase. A copy wasn't cast (707.10); a permanent that
// left and came back wasn't cast either (its remembered cast is of an earlier visit, 400.7).
export function castDuringMainPhase(ctx) {
  const stackObject = ctx.stackObject
  if (stackObject?.spellCopy === true) return false
  const sourceCardId = stackObject?.sourceCardId
  if (stackObject?.kind !== 'spell') {
    const permanent = (ctx.seats ?? []).flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === sourceCardId)
    if (!permanent?.castManaSpent || permanent.castManaSpent.exits !== (permanent.battlefieldExits ?? 0)) return false
  }
  return (ctx.turnState?.spellsCastThisTurn ?? []).findLast((entry) => entry.cardId === sourceCardId)?.mainPhase === true
}

// EQ1: the mana spent on the latest spell cast this turn with this card.
export function manaSpentOnCard(turnState, cardId) {
  return (turnState?.spellsCastThisTurn ?? []).findLast((entry) => entry.cardId === cardId)?.manaSpent ?? null
}

// The recorded entries, cleaned (for the turn-state sanitizer).
export function sanitizeSpellsCastThisTurn(entries) {
  return Array.isArray(entries)
    ? entries.filter((entry) => entry && Number.isSafeInteger(entry.seatId) && typeof entry.typeLine === 'string')
      .slice(0, SPELLS_CAST_THIS_TURN_LIMIT)
      .map((entry) => ({ seatId: entry.seatId, cardId: String(entry.cardId ?? ''), name: String(entry.name ?? ''),
        typeLine: entry.typeLine, colors: Array.isArray(entry.colors) ? entry.colors.filter((color) => /^[WUBRG]$/.test(color)) : [],
        ...(Array.isArray(entry.keywords) && entry.keywords.length > 0 ? { keywords: entry.keywords.filter((keyword) => typeof keyword === 'string').slice(0, 24).map((keyword) => keyword.slice(0, 60)) } : {}),
        ...(Number.isSafeInteger(entry.manaValue) && entry.manaValue >= 0 ? { manaValue: entry.manaValue } : {}),
        ...(entry.mainPhase === true ? { mainPhase: true } : {}),
        ...(entry.fromHand === true ? { fromHand: true } : {}),
        ...(entry.hasX === true ? { hasX: true } : {}),
        ...(entry.kicked === true ? { kicked: true } : {}),
        ...(entry.faceDown === true ? { faceDown: true } : {}),
        ...(typeof entry.fromZone === 'string' && /^[a-zA-Z]{1,20}$/.test(entry.fromZone) ? { fromZone: entry.fromZone } : {}),
        ...(sanitizeManaSpent(entry.manaSpent) ? { manaSpent: sanitizeManaSpent(entry.manaSpent) } : {}) }))
    : []
}

// RV46S (400.7): where in the history the ability's or spell's source itself was cast, -1 when that object wasn't cast (a permanent
// that left and came back, a copy). An earlier cast of the same card was another spell.
function ownCastIndex(ctx, history) {
  const stackObject = ctx.stackObject
  if (stackObject?.spellCopy === true) return -1
  const source = stackObject?.kind === 'spell' ? null : resolveSource(ctx, { lookup: 'battlefieldOrSnapshot' })
  if (source && !manaSpentOnSource({ kind: 'source' }, source)) return -1
  return history.findLastIndex((entry) => entry.cardId === stackObject?.sourceCardId)
}

// `{ spellsCastThisTurn: { players?, where? } }`: how many spells these
// players (all by default) cast this turn that matched `where` as they were
// cast (the filter reads types, colors and the caster as controller).
// R1G: `fromHand`, only the spells cast from their caster's hand. L7: `from`, 'hand' or 'notHand'.
export function countSpellsCastThisTurn(ctx, { players = 'all', where, fromHand, from, beforeCard, otherThanSource, totalManaValue, greatestManaValue } = {}) {
  const seats = resolvePlayers(ctx, players)
  // V2: `beforeCard` (a card id, or a binding holding the card): only the spells cast before that card's spell ("each other spell you've cast before it this turn").
  const history = ctx.turnState.spellsCastThisTurn ?? []
  const limit = beforeCard === undefined ? history.length
    : history.findLastIndex((entry) => entry.cardId === (typeof beforeCard === 'string' ? beforeCard : [ctx.bindings?.[beforeCard.binding]].flat()[0]?.cardId))
  if (limit < 0) return 0
  const own = otherThanSource === true ? ownCastIndex(ctx, history) : -1
  const matched = history.slice(0, limit).filter((entry, index) => {
    const seat = seats.find((candidate) => candidate.id === entry.seatId)
    if (!seat) return false
    if (index === own) return false
    if (fromHand === true && entry.fromHand !== true) return false
    // L7: `from: 'hand'`: cast from a hand; 'notHand': cast from anywhere else.
    if (from !== undefined && (from === 'hand') !== (entry.fromZone === 'hand')) return false
    if (!where) return true
    const card = { id: `cast:${entry.cardId}`, name: entry.name, type_line: entry.typeLine, colors: entry.colors,
      color_identity: entry.colors, keywords: Array.isArray(entry.keywords) ? entry.keywords : [], card_faces: [], tokens: [], mana_cost: entry.hasX === true ? '{X}' : '', cmc: entry.manaValue ?? 0,
      ...(entry.kicked === true ? { isKicked: true } : {}),
      ...(entry.faceDown === true ? { faceDown: true } : {}) }
    return matchesObject(ctx, card, seat, where)
  })
  if (greatestManaValue === true) {
    return matched.reduce((best, entry) => Math.max(best, Number.isSafeInteger(entry.manaValue) && entry.manaValue >= 0 ? entry.manaValue : 0), 0)
  }
  return totalManaValue === true
    ? matched.reduce((sum, entry) => sum + (Number.isSafeInteger(entry.manaValue) && entry.manaValue >= 0 ? entry.manaValue : 0), 0)
    : matched.length
}
