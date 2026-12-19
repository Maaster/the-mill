export const SCULPTING_STEEL_COPY_FIELDS = [
  'name',
  'type_line',
  'mana_cost',
  'cmc',
  'colors',
  'keywords',
  'keywordValues',
  'keywordCosts',
  'power',
  'toughness',
  'loyalty',
  'defense',
  'oracle_text',
  'produced_mana',
  'color_indicator',
  'card_faces',
  'transformFront',
  'tokens',
  'copyDefinedStats',
  // RV45: the goad ability a copy effect added is a copiable value too (707.9a, Mocking Doppelganger).
  'goadsOthersWithSameName',
]

// RV44 (707.9d): power or toughness a copy effect sets ("except it's 1/1") replaces the characteristic-defining ability of the
// copied object ("power is equal to ..."), which then isn't copied. Part of the copy's copiable values.
export function noteCopyDefinedStats(card, { power, toughness }) {
  if (power) card.copyDefinedStats = { ...(card.copyDefinedStats ?? {}), power: true }
  if (toughness) card.copyDefinedStats = { ...(card.copyDefinedStats ?? {}), toughness: true }
}

export function getSculptingSteelOriginalCharacteristics(card) {
  return Object.fromEntries(SCULPTING_STEEL_COPY_FIELDS
    .filter((key) => Object.hasOwn(card ?? {}, key))
    .map((key) => [key, structuredClone(card[key])]))
}

export function restoreSculptingSteelCopy(card) {
  if (card?.sculptingSteelCopied !== true
    || !card.sculptingSteelOriginalCharacteristics) return false
  for (const key of SCULPTING_STEEL_COPY_FIELDS) {
    if (Object.hasOwn(card.sculptingSteelOriginalCharacteristics, key)) {
      card[key] = structuredClone(card.sculptingSteelOriginalCharacteristics[key])
    } else {
      delete card[key]
    }
  }
  // CL1: a permanent that became a copy (engine/ops/become-copy.mjs) gets its
  // own copied or granted triggered abilities back.
  if (Object.hasOwn(card, 'becameCopyOriginalTriggers')) {
    if (Array.isArray(card.becameCopyOriginalTriggers)) card.copiedTriggeredAbilities = card.becameCopyOriginalTriggers
    else delete card.copiedTriggeredAbilities
    delete card.becameCopyOriginalTriggers
  }
  delete card.copyLayers
  delete card.copiedDefinitionName
  delete card.sculptingSteelCopied
  delete card.sculptingSteelOriginalCharacteristics
  delete card.copiedActivatedAbilities
  delete card.copiedCardRuleDefinition
  delete card.copiedCardRuleStatics
  delete card.copiedCardLandRulesDefinitions
  return true
}

// The exceptions of a copy effect (707.9b), as card fields: `addTypes`
// (card types and supertypes), `addSubtypes`, `removeSupertypes`,
// `addKeywords`, `power`/`toughness`, `setColors`, and `setTypeLine` (BC1).
const SUPERTYPE_WORDS = new Set(['Basic', 'Legendary', 'Snow', 'World', 'Ongoing'])
export function applyCopyExceptions(copy, data) {
  if (!data || typeof data !== 'object') return
  const [typePart, subtypePart = ''] = String(copy.type_line ?? '').split(/\s+—\s+/, 2)
  let types = typePart.trim().split(/\s+/).filter(Boolean)
  let subtypes = subtypePart.trim().split(/\s+/).filter(Boolean)
  for (const type of data.addTypes ?? []) {
    if (types.includes(type)) continue
    // Supertypes come first in a type line (205.4a).
    if (SUPERTYPE_WORDS.has(type)) types = [type, ...types]
    else {
      const firstCardType = types.findIndex((word) => !SUPERTYPE_WORDS.has(word))
      types.splice(firstCardType < 0 ? types.length : firstCardType, 0, type)
    }
  }
  types = types.filter((type) => !(data.removeSupertypes ?? []).includes(type))
  for (const subtype of data.addSubtypes ?? []) if (!subtypes.includes(subtype)) subtypes.push(subtype)
  copy.type_line = `${types.join(' ')}${subtypes.length > 0 ? ` — ${subtypes.join(' ')}` : ''}`
  if (Array.isArray(data.addKeywords)) {
    copy.keywords = [...new Set([...(copy.keywords ?? []), ...data.addKeywords])]
  }
  const stat = (value, current) => (typeof current === 'number' ? value : String(value))
  if (Number.isSafeInteger(data.power)) copy.power = stat(data.power, copy.power)
  if (Number.isSafeInteger(data.toughness)) copy.toughness = stat(data.toughness, copy.toughness)
  noteCopyDefinedStats(copy, { power: Number.isSafeInteger(data.power), toughness: Number.isSafeInteger(data.toughness) })
  if (Array.isArray(data.setColors)) {
    copy.colors = [...data.setColors]
    if (Array.isArray(copy.keywords)) copy.keywords = copy.keywords.filter((keyword) => String(keyword).toLocaleLowerCase('en') !== 'devoid')
  }
  if (Array.isArray(data.addColors)) copy.colors = [...new Set([...(Array.isArray(copy.colors) ? copy.colors : []), ...data.addColors])]
  if (data.keepOriginalColors === true && Array.isArray(copy.sculptingSteelOriginalCharacteristics?.colors)) {
    copy.colors = [...copy.sculptingSteelOriginalCharacteristics.colors]
  }
  if (data.noManaCost === true) {
    delete copy.mana_cost
    copy.cmc = 0
  }
}

const EXCEPTION_WORDS = ['addTypes', 'addSubtypes', 'removeSupertypes', 'addKeywords']
export function copyExceptionsOk(exceptions) {
  if (exceptions === undefined) return true
  if (!exceptions || typeof exceptions !== 'object' || Array.isArray(exceptions)) return false
  return Object.entries(exceptions).every(([key, value]) => {
    if (EXCEPTION_WORDS.includes(key)) return Array.isArray(value) && value.length <= 8 && value.every((word) => typeof word === 'string' && word.length <= 40)
    if (key === 'power' || key === 'toughness') return Number.isSafeInteger(value) && value >= 0 && value <= 99
    if (key === 'noManaCost' || key === 'keepOriginalColors') return value === true
    if (key === 'ifEmbalmed') return copyExceptionsOk(value)
    return (key === 'setColors' || key === 'addColors') && Array.isArray(value) && value.length <= 5 && value.every((color) => /^[WUBRG]$/.test(color))
  })
}

// Attachment profile fields that belong to an attached Equipment's copiable
// definition so copying another Equipment (or reverting when a copy layer ends)
// refreshes legacy equip bonuses immediately (CR 707.2 / 613.2a).
export const COPY_ATTACHED_PROFILE_FIELDS = [
  'attachedPowerBonus',
  'attachedToughnessBonus',
  'attachedGrantedKeywords',
  'attachedGrantedKeywordValues',
  'attachedGrantedHexproofFromQualities',
  'attachedBasePower',
  'attachedBaseToughness',
  'attachedBasePowerFromControllerLifeTotal',
  'attachedBaseToughnessFromControllerLifeTotal',
  'attachedScaling',
]

// BC1: copy effects with a duration. `copyLayers` holds the copy state of a
// permanent before its first such effect, then one entry per effect since, in
// order; when one ends, the last that is left applies again (613.2a).
const COPY_STATE_FIELDS = [...SCULPTING_STEEL_COPY_FIELDS, ...COPY_ATTACHED_PROFILE_FIELDS,
  'copiedActivatedAbilities', 'copiedCardRuleDefinition', 'copiedCardRuleStatics',
  'copiedCardLandRulesDefinitions', 'copiedDefinitionName', 'sculptingSteelCopied', 'sculptingSteelOriginalCharacteristics',
  'becameCopyOriginalTriggers']
const ungranted = (card) => (card.copiedTriggeredAbilities ?? []).filter((trigger) => trigger.granted !== true)
const copyState = (card) => ({
  fields: Object.fromEntries(COPY_STATE_FIELDS.filter((field) => Object.hasOwn(card, field)).map((field) => [field, structuredClone(card[field])])),
  triggers: structuredClone(ungranted(card)),
})

export function addCopyLayer(card, until, apply) {
  const layers = card.copyLayers ?? (until ? [{ state: copyState(card) }] : null)
  apply()
  if (!layers) return
  card.copyLayers = [...layers, { ...(until ? { until } : {}), state: copyState(card) }]
}

// Ends the copy effects `ended(until)` holds for.
export function expireCopyLayers(card, ended) {
  if (!Array.isArray(card?.copyLayers)) return false
  const left = card.copyLayers.filter((layer) => !layer.until || !ended(layer.until))
  if (left.length === card.copyLayers.length) return false
  if (left.at(-1) !== card.copyLayers.at(-1)) {
    const { fields, triggers } = left.at(-1).state
    for (const field of COPY_STATE_FIELDS) {
      if (Object.hasOwn(fields, field)) card[field] = structuredClone(fields[field])
      else delete card[field]
    }
    const all = [...(card.copiedTriggeredAbilities ?? []).filter((trigger) => trigger.granted === true), ...structuredClone(triggers)]
    if (all.length > 0) card.copiedTriggeredAbilities = all
    else delete card.copiedTriggeredAbilities
  }
  if (left.some((layer) => layer.until)) card.copyLayers = left
  else delete card.copyLayers
  return true
}
