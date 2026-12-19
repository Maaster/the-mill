export function getRoomDoorFaces(card) {
  const faces = card?.card_faces
  if (!Array.isArray(faces) || faces.length !== 2
    || faces.some((face) => !/\bRoom\b/i.test(face?.type_line ?? ''))) {
    return null
  }
  return faces
}

export function isRoomCard(card) {
  return getRoomDoorFaces(card) !== null
}

export function getUnlockedRoomDoors(card) {
  const faces = getRoomDoorFaces(card)
  if (!faces || !Array.isArray(card.unlockedRoomDoors)) return []
  return [...new Set(card.unlockedRoomDoors.filter((index) =>
    Number.isSafeInteger(index) && index >= 0 && index < faces.length))].sort()
}

export function setRoomDoorUnlocked(card, doorIndex, unlocked) {
  const faces = getRoomDoorFaces(card)
  if (!faces || !Number.isSafeInteger(doorIndex) || doorIndex < 0 || doorIndex >= faces.length
    || typeof unlocked !== 'boolean') return false
  const unlockedDoors = new Set(getUnlockedRoomDoors(card))
  if (unlocked) unlockedDoors.add(doorIndex)
  else unlockedDoors.delete(doorIndex)
  if (unlockedDoors.size === 0) delete card.unlockedRoomDoors
  else card.unlockedRoomDoors = [...unlockedDoors].sort()
  return true
}

export function controlledUnlockedRoomDoorNames(seats, seatId) {
  const names = new Set()
  const seat = (seats ?? []).find((candidate) => candidate.id === seatId)
  if (!seat) return names
  for (const card of seat.battlefieldCards ?? []) {
    const faces = getRoomDoorFaces(card)
    if (!faces) continue
    for (const doorIndex of getUnlockedRoomDoors(card)) {
      const doorName = faces[doorIndex]?.name
      if (typeof doorName === 'string' && doorName.length > 0) names.add(doorName)
    }
  }
  return names
}

export function cardSharesNameWithControlledRoom(seats, seatId, card) {
  const controlledNames = controlledUnlockedRoomDoorNames(seats, seatId)
  if (controlledNames.size === 0 || !card) return false
  const faceNames = Array.isArray(card.card_faces) && card.card_faces.length > 0
    ? card.card_faces.map((face) => face?.name).filter((name) => typeof name === 'string' && name.length > 0)
    : (typeof card.name === 'string' && card.name.length > 0 ? [card.name] : [])
  return faceNames.some((name) => controlledNames.has(name))
}
