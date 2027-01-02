// Characteristic layer helpers for supertypes and land type overrides (B12).
// Kept in a dedicated module so server/rules-characteristics.mjs stays localized.

export const BASIC_LAND_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']
export const BASIC_LAND_TYPE_SET = new Set(BASIC_LAND_TYPES.map((type) => type.toLocaleLowerCase('en')))

// All nonbasic land types (CR 205.3i) for "loses all land types" and "is every land type".
export const NONBASIC_LAND_TYPES = [
  'Cave', 'Cloud', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine',
  'Planet', 'Power-Plant', 'Sphere', 'Tower', 'Town', "Urza's",
]
export const ALL_LAND_TYPES = [...BASIC_LAND_TYPES, ...NONBASIC_LAND_TYPES]
export const ALL_LAND_TYPE_SET = new Set(ALL_LAND_TYPES.map((type) => type.toLocaleLowerCase('en')))

export const SUPPORTED_SUPERTYPES = ['Snow', 'Legendary']

export function applySupertypeChange(derived, operation) {
  const supertype = operation?.supertype
  if (!SUPPORTED_SUPERTYPES.includes(supertype)) return false
  const [cardTypes = '', subtypeLine] = derived.typeLine.split(/\s+[—-]\s+/, 2)
  const types = cardTypes.split(/\s+/).filter(Boolean)
  const lower = supertype.toLocaleLowerCase('en')
  if (operation.type === 'addSupertype') {
    if (!types.some((type) => type.toLocaleLowerCase('en') === lower)) {
      types.unshift(supertype)
      derived.typeLine = `${types.join(' ')}${subtypeLine ? ` — ${subtypeLine}` : ''}`
    }
    return true
  }
  if (operation.type === 'removeSupertype') {
    const filtered = types.filter((type) => type.toLocaleLowerCase('en') !== lower)
    derived.typeLine = `${filtered.join(' ')}${subtypeLine ? ` — ${subtypeLine}` : ''}`
    return true
  }
  return false
}

// CR 305.7 & CR 205.3i: setting one or more basic land types removes all existing
// land types (basic and nonbasic) and rules-text abilities, keeping non-land subtypes (such as Saga).
export function applyBasicLandSubtypes(derived, subtypes) {
  if (!Array.isArray(subtypes) || subtypes.length === 0 || !/\bLand\b/i.test(derived.typeLine)) return false
  const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
  const kept = subtypeLine.split(/\s+/).filter((subtype) =>
    subtype && !ALL_LAND_TYPE_SET.has(subtype.toLocaleLowerCase('en')))
  for (const subtype of subtypes) {
    if (typeof subtype === 'string' && BASIC_LAND_TYPE_SET.has(subtype.trim().toLocaleLowerCase('en'))) {
      kept.push(subtype.trim())
    }
  }
  derived.typeLine = `${cardTypes} — ${[...new Set(kept)].join(' ')}`
  derived.keywords = []
  derived.rulesTextAbilitiesRemoved = true
  return true
}

// "Loses all land types" (e.g. Lithoform Blight, Alpine Moon): removes all basic
// and nonbasic land subtypes from the type line while keeping non-land subtypes.
export function applyLoseAllLandTypes(derived) {
  if (!/\bLand\b/i.test(derived.typeLine)) return false
  const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
  const kept = subtypeLine.split(/\s+/).filter((subtype) =>
    subtype && !ALL_LAND_TYPE_SET.has(subtype.toLocaleLowerCase('en')))
  derived.typeLine = kept.length > 0 ? `${cardTypes} — ${kept.join(' ')}` : cardTypes
  return true
}

// "Is every land type in addition to its other types" (e.g. Omo, Queen of Vesuva).
export function applyAllLandTypes(derived) {
  if (!/\bLand\b/i.test(derived.typeLine)) return false
  derived.allLandTypes = true
  const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
  const existing = subtypeLine.split(/\s+/).filter(Boolean)
  const existingLower = new Set(existing.map((subtype) => subtype.toLocaleLowerCase('en')))
  for (const landType of ALL_LAND_TYPES) {
    if (!existingLower.has(landType.toLocaleLowerCase('en'))) {
      existing.push(landType)
    }
  }
  derived.typeLine = `${cardTypes} — ${existing.join(' ')}`
  return true
}
