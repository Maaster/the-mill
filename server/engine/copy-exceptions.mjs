import { isFaceDownObject } from './filters.mjs'
import { withoutObjectState } from '../rules-permanents.mjs'
import { deriveCardCharacteristics } from '../rules-characteristics.mjs'
// The exceptions of a token copy (707.9b), shared by the copy ops (ops/copies.mjs) and the copies of cards in other zones
// (rules-permanents.mjs createCardCopyTokenForRules).
import { noteCopyDefinedStats } from '../card-rules/card-copy.mjs'
import { NONCREATURE_SUBTYPES, noncreatureSubtypeFitsCardTypes } from './object-characteristics.mjs'

const CARD_TYPE_ORDER = ['Kindred', 'Artifact', 'Enchantment', 'Land', 'Creature']

// EF1: a copy's exceptions (707.9b: they become part of the token's copiable
// values): card types and subtypes added to its type line, a base power and
// toughness, colors added or set. Written on the token's own characteristics
// (and on its face, for a card with faces), so a copy of the token copies them too.
function withAddedTypes(typeLine, addTypes) {
  const [left, subtypeLine = ''] = String(typeLine ?? '').split(/\s+[—-]\s+/, 2)
  const words = left.trim().split(/\s+/).filter(Boolean)
  const subtypes = subtypeLine.split(/\s+/).filter(Boolean)
  for (const type of addTypes) {
    if (CARD_TYPE_ORDER.includes(type)) {
      if (words.includes(type)) continue
      const after = words.findIndex((word) => CARD_TYPE_ORDER.indexOf(word) > CARD_TYPE_ORDER.indexOf(type))
      if (after < 0) words.push(type)
      else words.splice(after, 0, type)
    } else if (!subtypes.includes(type)) {
      subtypes.push(type)
    }
  }
  return `${words.join(' ')}${subtypes.length ? ` — ${subtypes.join(' ')}` : ''}`
}
export function applyTokenCopyExceptions(token, step) {
  const faceIndex = token.isTransformed === true ? 1 : 0
  const face = Array.isArray(token.card_faces) ? token.card_faces[faceIndex] : null
  const current = (object) => (object === token && String(object.type_line ?? '').includes('//') ? faceIndex : 0)
  const editLine = (object, edit) => {
    const lines = String(object.type_line ?? '').split(/\s*\/\/\s*/)
    const index = Math.min(current(object), lines.length - 1)
    const [head, tail = ''] = lines[index].split(/\s+[—-]\s+/, 2)
    const [types, subtypes] = edit(head.trim().split(/\s+/).filter(Boolean), tail.trim().split(/\s+/).filter(Boolean))
    lines[index] = `${types.join(' ')}${subtypes.length ? ` — ${subtypes.join(' ')}` : ''}`
    object.type_line = lines.join(' // ')
  }
  for (const object of [token, ...(face ? [face] : [])]) {
    if (step.removeSupertypes) editLine(object, (types, subtypes) => [types.filter((word) => !step.removeSupertypes.includes(word)), subtypes])
    // B22 / RV44: "it's an enchantment [a Food artifact] and loses all other card types": supertypes stay, and the subtypes that
    // still fit a card type (Equipment on an artifact; 205.1a).
    if (step.setCardTypes) {
      editLine(object, (types, subtypes) => [[...(object === token ? ['Token'] : []), ...types.filter((word) => /^(Legendary|Basic|Snow|World|Ongoing)$/.test(word)), ...step.setCardTypes],
        subtypes.filter((subtype) => (NONCREATURE_SUBTYPES.has(subtype) ? noncreatureSubtypeFitsCardTypes(subtype, step.setCardTypes) : step.setCardTypes.includes('Creature')))])
      if (!step.setCardTypes.includes('Creature')) { delete object.power; delete object.toughness }
    }
    if (step.addTypes) {
      const lines = String(object.type_line ?? '').split(/\s*\/\/\s*/)
      const index = object === token && lines.length > 1 ? Math.min(faceIndex, lines.length - 1) : 0
      lines[index] = withAddedTypes(lines[index], step.addTypes)
      object.type_line = lines.join(' // ')
    }
    // V8E / RV38S (CR 205.1a / 205.3d): "except it's a 4/4 black Zombie": creature subtypes
    // are replaced while fitting noncreature subtypes (e.g., Equipment on Lion Sash) remain.
    if (step.setSubtypes) {
      const lines = String(object.type_line ?? '').split(/\s*\/\/\s*/)
      const index = object === token && lines.length > 1 ? Math.min(faceIndex, lines.length - 1) : 0
      const [head, tail = ''] = lines[index].split(/\s+[—-]\s+/, 2)
      const headTypes = head.trim().split(/\s+/).filter(Boolean)
      const keptNoncreature = tail.trim().split(/\s+/).filter((sub) =>
        NONCREATURE_SUBTYPES.has(sub) && noncreatureSubtypeFitsCardTypes(sub, headTypes)
        && !step.setSubtypes.includes(sub))
      const merged = [...keptNoncreature, ...step.setSubtypes]
      lines[index] = `${head.trim()}${merged.length ? ` — ${merged.join(' ')}` : ''}`
      object.type_line = lines.join(' // ')
    }
    if (step.addSubtypes) {
      const lines = String(object.type_line ?? '').split(/\s*\/\/\s*/)
      const index = object === token && lines.length > 1 ? Math.min(faceIndex, lines.length - 1) : 0
      const [head, tail = ''] = lines[index].split(/\s+[—-]\s+/, 2)
      const existing = tail.trim().split(/\s+/).filter(Boolean)
      const merged = [...existing, ...step.addSubtypes.filter((sub) => !existing.includes(sub))]
      lines[index] = `${head.trim()}${merged.length ? ` — ${merged.join(' ')}` : ''}`
      object.type_line = lines.join(' // ')
    }
    if (step.named !== undefined) object.name = step.named
    if (step.basePower !== undefined) object.power = String(step.basePower)
    if (step.baseToughness !== undefined) object.toughness = String(step.baseToughness)
    if (step.setColors) object.colors = [...step.setColors]
    if (step.addColors) object.colors = [...new Set([...(Array.isArray(object.colors) ? object.colors : []), ...step.addColors])]
  }
  // RV44 (707.9d): a characteristic-defining ability that defines what the copy effect sets isn't copied: the power and toughness of
  // the rules text (rules-characteristics reads `copyDefinedStats`), Devoid, Changeling.
  noteCopyDefinedStats(token, { power: step.basePower !== undefined, toughness: step.baseToughness !== undefined })
  const dropped = [
    ...(step.setColors ? ['devoid'] : []),
    ...(step.setSubtypes ? ['changeling'] : []),
    ...(Array.isArray(step.removeKeywords) ? step.removeKeywords.map((kw) => String(kw).toLocaleLowerCase('en')) : []),
  ]
  if (dropped.length) {
    for (const object of [token, ...(face ? [face] : [])]) {
      if (Array.isArray(object.keywords)) object.keywords = object.keywords.filter((keyword) => !dropped.includes(String(keyword).toLocaleLowerCase('en')))
    }
  }
  if (step.addKeywordValues && typeof step.addKeywordValues === 'object') {
    for (const object of [token, ...(face ? [face] : [])]) {
      const nextValues = { ...(object.keywordValues ?? {}) }
      for (const [key, val] of Object.entries(step.addKeywordValues)) {
        if (Number.isSafeInteger(val) && val > 0) {
          nextValues[key] = (Number.isSafeInteger(nextValues[key]) ? nextValues[key] : 0) + val
        }
      }
      object.keywordValues = nextValues
    }
  }
  if (step.tapped) token.rotation = 90
}

// --- Merged from copiable.mjs ---
// RV43 (707.2): the copiable values of a permanent or card: what is printed on it, as changed by copy effects, its face-down status
// and its "as this enters" exceptions, without counters, other effects, attachments or anything chosen or paid for it.

const PROBE_ID = 'copiable-values'

export function copiableCharacteristics(seats, turnState, card) {
  const clean = withoutObjectState(structuredClone(card))
  clean.id = PROBE_ID
  for (const field of Object.keys(clean)) if (/Counters$/.test(field)) delete clean[field]
  for (const field of ['counters', 'numberCounter', 'attachedToCardId', 'attachedToSeatId', 'powerModifier', 'toughnessModifier',
    'enlistPowerBonus']) delete clean[field]
  const effects = (turnState.continuousEffects ?? []).filter((effect) => effect.layer === 'copy' && effect.targetCardId === card.id
    && effect.duration !== 'whileSourceAttachedToTarget').map((effect) => ({ ...effect, targetCardId: PROBE_ID }))
  const copiable = deriveCardCharacteristics(clean, effects, seats, turnState)
  // A "*" is copied as the ability that defines it; the number shown until then is the permanent's own.
  const printed = card.card_faces?.[card.isTransformed === true ? 1 : 0] ?? card
  if (/\*/.test(`${printed.power ?? card.power ?? ''}${printed.toughness ?? card.toughness ?? ''}`)) {
    const current = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    return { ...copiable, power: current.power, toughness: current.toughness }
  }
  return copiable
}

// --- Merged from copied-face.mjs ---
// What a copy of a permanent takes its values from (707.2, 707.8): the face that is up, or a nameless 2/2 creature with no abilities
// for a face-down one. Only for a copy that has a single face: a token copy of a double-faced permanent keeps both faces.

const FACE_DOWN_FIELDS = ['isMorphedFaceDown', 'isDisguisedFaceDown', 'isCloakedFaceDown', 'isManifestedFaceDown', 'isMegamorphFaceDown',
  'isIllusionaryMaskFaceDown', 'faceDown', 'isFaceDown']
const CARD_FIELDS = ['mana_cost', 'cmc', 'keywordValues', 'keywordCosts', 'loyalty', 'defense', 'produced_mana', 'color_indicator',
  'card_faces', 'transformFront', 'tokens', 'layout', 'backImageUrl', 'scryfall_uri', 'landRulesDefinition', 'landRulesDefinitions',
  'copyDefinedStats', 'copiedDefinitionName', 'copiedCardRuleDefinition', 'copiedCardRuleStatics', 'copiedCardLandRulesDefinitions',
  'copiedActivatedAbilities', 'isTransformed']

export const faceDownPermanent = (card) => isFaceDownObject(card)

export function faceDownCopyValues(card) {
  const view = structuredClone(card)
  for (const field of [...FACE_DOWN_FIELDS, ...CARD_FIELDS]) delete view[field]
  const triggers = (view.copiedTriggeredAbilities ?? []).filter((trigger) => trigger.granted === true)
  if (triggers.length > 0) view.copiedTriggeredAbilities = triggers
  else delete view.copiedTriggeredAbilities
  return Object.assign(view, { name: 'Face-down creature', hasNoName: true, type_line: 'Creature', oracle_text: '', power: '2', toughness: '2',
    colors: [], keywords: [], imageUrl: '/card-back.webp' })
}

// The back face of a transformed permanent as a single-faced card.
export function upFaceValues(card) {
  const face = card.isTransformed === true ? card.card_faces?.[1] : null
  if (!face) return card
  const { card_faces: _faces, transformFront: _front, ...view } = structuredClone(card)
  for (const field of ['name', 'type_line', 'oracle_text', 'power', 'toughness', 'loyalty', 'defense', 'colors', 'mana_cost',
    'keywords', 'keywordValues', 'keywordCosts']) {
    if (face[field] !== undefined) view[field] = structuredClone(face[field])
    else if (field !== 'name') delete view[field]
  }
  return view
}
