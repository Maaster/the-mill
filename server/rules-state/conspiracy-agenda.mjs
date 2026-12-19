const MAX_CHOSEN_NAME_LENGTH = 120

function getAgendaType(card) {
  if (!/\bConspiracy\b/i.test(card?.type_line ?? '')) return null
  const oracleText = card?.oracle_text ?? ''
  if (/\bDouble agenda\b/i.test(oracleText)) return 'double'
  if (/\bHidden agenda\b/i.test(oracleText)) return 'hidden'
  return null
}

function sanitizeChosenNames(type, names) {
  const expectedCount = type === 'hidden' ? 1 : type === 'double' ? 2 : 0
  if (!expectedCount || !Array.isArray(names) || names.length !== expectedCount) return null
  const cleanNames = names.map((name) => typeof name === 'string' ? name.trim() : '')
  if (cleanNames.some((name) => name.length === 0 || name.length > MAX_CHOSEN_NAME_LENGTH)) return null
  if (type === 'double'
    && cleanNames[0].toLocaleLowerCase('en') === cleanNames[1].toLocaleLowerCase('en')) return null
  return cleanNames
}

export function sanitizeConspiracyAgenda(agenda, card) {
  const cardAgendaType = getAgendaType(card)
  if (!cardAgendaType || agenda?.type !== cardAgendaType || typeof agenda.revealed !== 'boolean') return null
  const chosenNames = sanitizeChosenNames(cardAgendaType, agenda.chosenNames)
  if (!chosenNames) return null
  return { type: cardAgendaType, chosenNames, revealed: agenda.revealed }
}

export function setConspiracyAgenda(seat, cardId, type, chosenNames) {
  const card = seat?.battlefieldCards?.find((item) => item.id === cardId)
  if (!card) return { ok: false, error: 'That Conspiracy card is not on your battlefield.' }
  if (getAgendaType(card) !== type) {
    return { ok: false, error: 'That Conspiracy card does not have the selected agenda ability.' }
  }
  if (card.conspiracyAgenda) return { ok: false, error: 'An agenda has already been chosen for that card.' }
  const names = sanitizeChosenNames(type, chosenNames)
  if (!names) {
    return {
      ok: false,
      error: type === 'double'
        ? 'Double agenda requires two distinct card names.'
        : 'Hidden agenda requires one card name.',
    }
  }
  card.conspiracyAgenda = { type, chosenNames: names, revealed: false }
  return { ok: true }
}

export function revealConspiracyAgenda(seat, cardId) {
  const card = seat?.battlefieldCards?.find((item) => item.id === cardId)
  if (!card || !card.conspiracyAgenda) {
    return { ok: false, error: 'That Conspiracy card has no chosen agenda to reveal.' }
  }
  const agenda = sanitizeConspiracyAgenda(card.conspiracyAgenda, card)
  if (!agenda) return { ok: false, error: 'That Conspiracy card has an invalid agenda.' }
  card.conspiracyAgenda = { ...agenda, revealed: true }
  return { ok: true }
}

export function serializeConspiracyAgenda(agenda, card, isOwner) {
  const cleanAgenda = sanitizeConspiracyAgenda(agenda, card)
  if (!cleanAgenda) return undefined
  if (cleanAgenda.revealed || isOwner) return cleanAgenda
  return { type: cleanAgenda.type, revealed: false }
}
