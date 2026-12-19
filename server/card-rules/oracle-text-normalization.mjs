import { createHash } from 'node:crypto'

// Comparison form used by pinned-source importers. Preserve wording and card
// names so a different Oracle version cannot accidentally match.
export function normalizeOracleText(text) {
  return String(text ?? '')
    .normalize('NFC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

const SINGLE_FACE_PROFILE_HASH_CACHE = new Map()
const MULTI_FACE_PROFILE_HASH_CACHE = new Map()

export function getOracleProfileHash(card) {
  const rawText = card?.oracle_text ?? ''
  const rawFaces = Array.isArray(card?.card_faces) ? card.card_faces : null
  if ((!rawFaces || rawFaces.length === 0) && typeof rawText === 'string') {
    const cached = SINGLE_FACE_PROFILE_HASH_CACHE.get(rawText)
    if (cached !== undefined) return cached
    const hash = createHash('sha256').update(JSON.stringify([
      normalizeOracleText(rawText), [],
    ])).digest('hex')
    if (SINGLE_FACE_PROFILE_HASH_CACHE.size >= 60_000) SINGLE_FACE_PROFILE_HASH_CACHE.clear()
    SINGLE_FACE_PROFILE_HASH_CACHE.set(rawText, hash)
    return hash
  }
  if (rawFaces && typeof rawText === 'string') {
    let rawKey = rawText
    let allStringFaces = true
    for (let i = 0; i < rawFaces.length; i += 1) {
      const face = rawFaces[i]
      const faceName = typeof face?.name === 'string' ? face.name : ''
      const faceText = face?.oracle_text ?? ''
      if (typeof faceText !== 'string') {
        allStringFaces = false
        break
      }
      rawKey += `\0${faceName}\x01${faceText}`
    }
    if (allStringFaces) {
      const cached = MULTI_FACE_PROFILE_HASH_CACHE.get(rawKey)
      if (cached !== undefined) return cached
      const faces = rawFaces.map((face) => [
        typeof face?.name === 'string' ? face.name : '',
        normalizeOracleText(face?.oracle_text),
      ])
      const hash = createHash('sha256').update(JSON.stringify([
        normalizeOracleText(rawText), faces,
      ])).digest('hex')
      if (MULTI_FACE_PROFILE_HASH_CACHE.size >= 20_000) MULTI_FACE_PROFILE_HASH_CACHE.clear()
      MULTI_FACE_PROFILE_HASH_CACHE.set(rawKey, hash)
      return hash
    }
  }
  const faces = rawFaces ? rawFaces.map((face) => [
    typeof face?.name === 'string' ? face.name : '',
    normalizeOracleText(face?.oracle_text),
  ]) : []
  return createHash('sha256').update(JSON.stringify([
    normalizeOracleText(card?.oracle_text), faces,
  ])).digest('hex')
}
