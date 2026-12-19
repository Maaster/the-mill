// RV46: the creatures that attacked this turn (`turnState.attackedCardIdsThisTurn`), each as the object it was: a card that left the
// battlefield and came back didn't attack (400.7). Each is listed by `attackedKey`: its card id, followed by how often the card had
// left the battlefield when it had ever left it.

export type AttackedCardLike = {
  id: string
  battlefieldExits?: number
}

export type AttackedTurnStateLike = {
  attackedCardIdsThisTurn?: string[]
}

export function attackedKey(card: AttackedCardLike | undefined | null): string | undefined {
  if (!card) return undefined
  return typeof card.battlefieldExits === 'number' && Number.isSafeInteger(card.battlefieldExits) && card.battlefieldExits > 0
    ? `${card.id}:${card.battlefieldExits}`
    : card.id
}

export function noteAttacked(
  turnState: AttackedTurnStateLike,
  card: AttackedCardLike | undefined | null,
): void {
  const attacked = turnState.attackedCardIdsThisTurn ??= []
  const key = attackedKey(card)
  if (key !== undefined && !attacked.includes(key)) attacked.push(key)
}

export function attackedThisTurn(
  turnState: AttackedTurnStateLike | undefined | null,
  card: AttackedCardLike | undefined | null,
): boolean {
  const key = attackedKey(card)
  if (key === undefined) return false
  return (turnState?.attackedCardIdsThisTurn ?? []).includes(key)
}
