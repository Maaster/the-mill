// MF1: facts of a multi-face card's faces that the local catalog lacks. The
// catalog's source lists keywords for the whole card only, and no colors for
// the faces of an Adventure, Omen or Prepare card, so each face's keywords come
// from its own keyword lines ("Flying, ward {2}") and, for a permanent face
// with an instant or sorcery face, its colors from its mana cost (105.2).
// Keywords whose rules depend on the layout (Fuse,
// Aftermath, Craft, ...) are left to the code that reads that layout.

const SIMPLE = new Map(['Flying', 'Trample', 'Menace', 'Vigilance', 'Lifelink', 'Flash', 'Deathtouch', 'First strike',
  'Double strike', 'Defender', 'Reach', 'Haste', 'Prowess', 'Hexproof', 'Indestructible', 'Shroud', 'Extort', 'Skulk',
  'Intimidate', 'Devoid', 'Changeling', 'Infect', 'Wither', 'Fear', 'Shadow', 'Horsemanship', 'Exalted', 'Persist',
  'Undying', 'Myriad', 'Melee', 'Training', 'Dethrone', 'Flanking', 'Mentor', 'Riot', 'Evolve', 'Exploit',
  // TD2 / P6.2C
  'Daybound', 'Nightbound', 'Living metal']
  .map((keyword) => [keyword.toLowerCase(), keyword]))
const NUMERIC = new Map(['Ward', 'Toxic', 'Firebending', 'Bushido', 'Annihilator', 'Afflict', 'Mobilize', 'Crew', 'Modular']
  .map((keyword) => [keyword.toLowerCase(), keyword]))

// One item of a keyword line: { keyword, value? }, or null.
function keywordItem(text) {
  const simple = SIMPLE.get(text.toLowerCase())
  if (simple) return { keyword: simple }
  const numeric = /^([a-z]+) (?:\{(\d+)\}|(\d+))$/i.exec(text)
  const keyword = numeric ? NUMERIC.get(numeric[1].toLowerCase()) : undefined
  if (keyword) return { keyword, value: Number(numeric[2] ?? numeric[3]) }
  // TD3: Disturb (its cost is on the definition).
  if (/^disturb (?:\{[^}]+\})+$/i.test(text)) return { keyword: 'Disturb' }
  // P6.2C: More Than Meets the Eye (CR 702.162; its cost is on the definition).
  if (/^more than meets the eye (?:\{[^}]+\})+$/i.test(text)) return { keyword: 'More Than Meets the Eye' }
  const protection = /^protection from (?:(white|blue|black|red|green|multicolored|monocolored|everything|artifacts|creatures|enchantments|instants|sorceries|planeswalkers|lands)|([A-Z][a-z]+))$/.exec(text.replace(/^Protection from /, 'protection from '))
  if (protection) {
    const quality = protection[1] ? protection[1].toLowerCase() : protection[2]
    return { keyword: `Protection from ${quality}` }
  }
  return null
}

// The keywords on a face's keyword lines, with their numbers.
export function faceKeywords(oracleText) {
  const keywords = []
  const values = {}
  for (const line of String(oracleText ?? '').split('\n')) {
    const text = line.replace(/\s*\([^)]*\)/g, '').trim()
    if (!text) continue
    const items = text.split(/[,;]\s*/).map(keywordItem)
    if (items.some((item) => item === null)) continue
    for (const { keyword, value } of items) {
      if (!keywords.includes(keyword)) keywords.push(keyword)
      if (value !== undefined) values[keyword] = value
    }
  }
  return { keywords, values }
}

// The keywords a face's keyword lines print more than once, with how often.
export function faceKeywordCounts(oracleText) {
  const counts = {}
  for (const line of String(oracleText ?? '').split('\n')) {
    const items = line.replace(/\s*\([^)]*\)/g, '').trim().split(/[,;]\s*/).map(keywordItem)
    if (items.some((item) => item === null)) continue
    for (const { keyword } of items) counts[keyword.toLowerCase()] = (counts[keyword.toLowerCase()] ?? 0) + 1
  }
  return Object.fromEntries(Object.entries(counts).filter(([, count]) => count > 1))
}

export function costColors(manaCost) {
  return ['W', 'U', 'B', 'R', 'G'].filter((color) => new RegExp(`\\{[^}]*${color}[^}]*\\}`).test(manaCost ?? ''))
}

const isSpellType = (typeLine) => /\b(?:Instant|Sorcery)\b/.test(String(typeLine ?? '').split('—', 1)[0])

// The card's faces with those facts filled in where the catalog has none.
export function withFaceFacts(faces) {
  if (!Array.isArray(faces) || faces.length !== 2) return faces
  const permanentWithSpell = !isSpellType(faces[0]?.type_line) && isSpellType(faces[1]?.type_line)
  return faces.map((face) => {
    if (!face || typeof face !== 'object') return face
    const { keywords, values } = faceKeywords(face.oracle_text)
    const ownKeywords = Array.isArray(face.keywords) && face.keywords.length > 0
      ? [...face.keywords, ...keywords.filter((kw) => !face.keywords.some((existing) =>
        typeof existing === 'string' && existing.toLowerCase() === kw.toLowerCase()))]
      : keywords
    const colors = permanentWithSpell && !(Array.isArray(face.colors) && face.colors.length > 0)
      && !ownKeywords.includes('Devoid') ? costColors(face.mana_cost) : face.colors
    return { ...face, keywords: ownKeywords, keywordValues: { ...values, ...(face.keywordValues ?? {}) },
      ...(colors === undefined ? {} : { colors }) }
  })
}

const TRANSFORM_WORDS = /\btransform(?:s|ed|ing)?\b|\bconvert(?:s|ed|ing)?\b|\bmore than meets the eye\b|\bdaybound\b|\bdisturb\b|\bcraft with\b/i

// TD1 / P6.2C: a transforming double-faced card: two permanent faces (or a sorcery/instant front
// with a permanent back, e.g. Esper Origins, Startled Awake) whose text says so
// (a modal double-faced card's doesn't).
export function isTransformingCard(card) {
  const faces = card?.card_faces
  if (!Array.isArray(faces) || faces.length !== 2) return false
  // CR 310.11b: every Siege is a transforming double-faced card (including those with a Sorcery back face or no reminder text).
  if (typeof faces[0]?.type_line === 'string' && /\bBattle\b/i.test(faces[0].type_line) && /\bSiege\b/i.test(faces[0].type_line)) {
    return true
  }
  return typeof faces[0]?.type_line === 'string' && typeof faces[1]?.type_line === 'string'
    && !isSpellType(faces[1].type_line)
    && faces.some((face) => TRANSFORM_WORDS.test(face.oracle_text ?? ''))
}

// TF2C: a flip card (710): two permanent halves in one frame, the lower one
// without a mana cost, the upper one's text saying it flips (not transforming).
export function isFlipCard(card) {
  const faces = card?.card_faces
  if (!Array.isArray(faces) || faces.length !== 2 || isTransformingCard(card)
    || !faces.every((face) => typeof face?.type_line === 'string' && !isSpellType(face.type_line) && !/\bLand\b/.test(face.type_line))
    || faces[1].mana_cost) return false
  const text = faces[0].oracle_text ?? ''
  if (/\bflip (?:it|this creature)\b|\bflipped\b/i.test(text)) return true
  const shortName = String(faces[0].name ?? '').split(',')[0].trim()
  return shortName.length > 0 && text.toLowerCase().includes(`flip ${shortName.toLowerCase()}`)
}

// TF2C: both halves of a flip card have the card's colors (its mana cost's;
// the catalog gives its halves none).
function flipColors(card, faces) {
  if (!isFlipCard({ ...card, card_faces: faces }) || !Array.isArray(card.colors)) return faces
  return faces.map((face) => Array.isArray(face.colors) && face.colors.length > 0 ? face : { ...face, colors: [...card.colors] })
}

// TD3: a transforming card whose faces have different card types (no land) is
// its front face outside the battlefield (712.8a): its own type line too.
function frontTypeLine(card, faces) {
  const types = faces.map((face) => String(face?.type_line ?? '').split('—', 1)[0].trim())
  return types[0] !== types[1] && !types.some((type) => /\bLand\b/.test(type)) && isTransformingCard({ ...card, card_faces: faces })
    ? { type_line: faces[0].type_line } : {}
}

// A multi-face card with its faces' facts; the card's own keywords and
// keyword values are its front face's (the card as it is outside the
// battlefield), as the catalog gives them for the cards it knows.
export function withCardFaceFacts(card) {
  const withFacts = withFaceFacts(card?.card_faces)
  if (withFacts === card?.card_faces || !Array.isArray(withFacts)) return card
  const faces = flipColors(card, withFacts)
  const frontKeywords = faces[0]?.keywords ?? []
  const mergedCardKeywords = Array.isArray(card.keywords) && card.keywords.length > 0
    ? [...card.keywords, ...frontKeywords.filter((kw) => !card.keywords.some((existing) =>
      typeof existing === 'string' && existing.toLowerCase() === kw.toLowerCase()))]
    : [...frontKeywords]
  return { ...card, ...frontTypeLine(card, faces), card_faces: faces,
    keywords: mergedCardKeywords,
    ...(card.keywordValues ? { keywordValues: { ...faces[0]?.keywordValues, ...card.keywordValues } } : {}) }
}

// A nonland modal double-faced card with a land on its back, which may be played as that land (712.12).
export function hasPlayableLandBack(card) {
  const faces = card?.card_faces
  return Array.isArray(faces) && faces.length === 2 && !/\bLand\b/i.test(faces[0]?.type_line ?? '')
    && /\bLand\b/i.test(faces[1]?.type_line ?? '') && !isTransformingCard(card)
}
