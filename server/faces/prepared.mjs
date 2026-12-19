// MF3: prepared permanents. While a permanent with a prepare spell (its second
// face, an instant or sorcery) is prepared, its controller may cast a copy of
// that spell; doing so unprepares it.
//
// Being prepared is a designation kept as one continuous effect on the
// permanent (`designation: 'prepared'`, as suspected; it shows as the keyword
// "Prepared"), so it ends when the permanent leaves the battlefield. The copy is
// a card-like object in its controller's exile (`prepareCopy`) with the exile
// play permission; `syncPreparedCopies` keeps exactly one per prepared
// permanent each time state-based actions are checked.

import { randomUUID } from 'node:crypto'

export const PREPARED_DESIGNATION = 'prepared'

export function isPrepared(turnState, cardId) {
  return (turnState?.continuousEffects ?? []).some((effect) => effect.designation === PREPARED_DESIGNATION
    && effect.targetCardId === cardId)
}

// Only a permanent with a prepare spell can become prepared: a double-faced
// card whose second face is an instant or sorcery that isn't an Adventure or Omen.
export function hasPrepareSpell(card) {
  const faces = card?.card_faces
  if (!Array.isArray(faces) || faces.length !== 2 || !/\bprepared\b/i.test(faces[0]?.oracle_text ?? '')) return false
  return /^(?:Instant|Sorcery)(?: — (?!.*\b(?:Adventure|Omen|Vengeance)\b).*)?$/.test(String(faces[1]?.type_line ?? ''))
}

export function setPrepared(turnState, card, prepared, sourceCardId) {
  if (!prepared) {
    turnState.continuousEffects = (turnState.continuousEffects ?? []).filter((effect) =>
      !(effect.designation === PREPARED_DESIGNATION && effect.targetCardId === card.id))
    return
  }
  if (!hasPrepareSpell(card) || isPrepared(turnState, card.id)) return
  turnState.continuousEffects ??= []
  turnState.continuousEffects.push({
    targetCardId: card.id,
    ...(typeof sourceCardId === 'string' ? { sourceCardId } : {}),
    duration: 'permanent',
    layer: 'ability',
    operation: { type: 'addKeywords', keywords: ['Prepared'] },
    designation: PREPARED_DESIGNATION,
    id: randomUUID(),
    timestamp: turnState.nextEffectTimestamp ?? 1,
  })
  turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
}

const COPY_FIELDS = ['name', 'type_line', 'oracle_text', 'mana_cost', 'cmc', 'colors', 'keywords', 'keywordValues', 'keywordCosts',
  'card_faces', 'power', 'toughness', 'imageUrl', 'backImageUrl', 'scryfall_uri', 'set', 'rarity']

export function syncPreparedCopies(seats, turnState) {
  if (!(turnState?.continuousEffects ?? []).some((effect) => effect.designation === PREPARED_DESIGNATION)
    && !seats.some((seat) => (seat.exileCards ?? []).some((card) => card.prepareCopy))) return
  const wanted = new Map()
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const card of seat.battlefieldCards ?? []) {
      if (isPrepared(turnState, card.id)) wanted.set(card.id, { seat, card })
    }
  }
  for (const seat of seats) {
    const cards = seat.exileCards ?? []
    const kept = cards.filter((card) => {
      if (!card.prepareCopy) return true
      if (wanted.get(card.prepareCopy.sourceCardId)?.seat.id !== seat.id) return false
      wanted.delete(card.prepareCopy.sourceCardId)
      return true
    })
    if (kept.length !== cards.length) {
      seat.exileCards = kept
      seat.exileCount = kept.length
    }
  }
  for (const { seat, card } of wanted.values()) {
    const id = `prepare-${randomUUID()}`
    const copy = Object.fromEntries(COPY_FIELDS.filter((field) => card[field] !== undefined)
      .map((field) => [field, structuredClone(card[field])]))
    seat.exileCards ??= []
    seat.exileCards.push({ ...copy, id, ownerSeatId: seat.id, prepareCopy: { sourceCardId: card.id },
      landImpulsePermission: { controllerSeatId: seat.id, sourceCardId: card.id, kind: 'castNonland', duration: 'game',
        allowNormalMana: true, grantedAtTurnNumber: 0 } })
    seat.exileCount = seat.exileCards.length
  }
}
