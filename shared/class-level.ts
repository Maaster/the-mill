// R45 (716.2): a Class's level is a designation of the permanent, not a counter: proliferate, counter doublers and counter
// removal don't see it, and it isn't copied (a token copy of a level 3 Class is level 1). It belongs to the object
// that gained it (400.7): `classLevel` names the card and how often it had left the battlefield, so a Class that comes
// back, and a copy of one, is level 1 again. A permanent that gained no level is level 1.

export type ClassLevelRecord = {
  level: number
  cardId: string
  exits: number
}

export type ClassLevelCardLike = {
  id: string
  type_line?: string
  classLevel?: ClassLevelRecord
  battlefieldExits?: number
}

const exitsOf = (card: ClassLevelCardLike | undefined | null): number =>
  typeof card?.battlefieldExits === 'number' && Number.isSafeInteger(card.battlefieldExits)
    ? card.battlefieldExits
    : 0

export function getClassLevel(card: ClassLevelCardLike | undefined | null): number {
  const gained = card?.classLevel
  return gained && card && gained.cardId === card.id && gained.exits === exitsOf(card) && Number.isSafeInteger(gained.level)
    ? gained.level
    : 1
}

// The permanent's level becomes `level`; false when it already was.
export function setClassLevel(card: ClassLevelCardLike | undefined | null, level: number): boolean {
  if (!card || getClassLevel(card) === level) return false
  card.classLevel = { level, cardId: card.id, exits: exitsOf(card) }
  return true
}

export function getClassLevelLabel(card: ClassLevelCardLike): string | null {
  if (!/\bClass\b/.test(card.type_line ?? '')) return null
  return `Level ${getClassLevel(card)}`
}
