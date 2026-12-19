// B2 (round 39): Craft (702.167). "Craft with [materials] [cost]" means
// "[Cost], Exile this permanent, Exile [materials] from among other permanents
// you control and/or cards in your graveyard: Return this card to the
// battlefield transformed under its owner's control. Activate only as a sorcery."
//
// `parseCraftLine` reads the keyword line of a two-faced card's front face into
// the `textFacts.craft` fact (generated/merge.mjs). The fact carries
// `exileSource: true`: the activation (rules-casting.mjs) exiles the source and
// the materials as its cost, and the `craftReturned` mark returns the card
// transformed (a new object: `permanent-entered`), linking the exiled materials
// to it (702.167c: "the exiled cards used to craft it" are those cards while
// they stay in exile and the permanent stays on the battlefield).

import { deriveCardCharacteristics } from '../rules-characteristics.mjs'

const COLOR_LETTERS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }
const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }
const CARD_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']

const singular = (word) => {
  const lower = word.toLowerCase()
  if (lower === 'sorceries') return 'Sorcery'
  const base = /ies$/.test(word) ? `${word.slice(0, -3)}y` : /s$/.test(word) && !/ss$/.test(word) ? word.slice(0, -1) : word
  return base.charAt(0).toUpperCase() + base.slice(1)
}

function parseManaCost(symbols) {
  const cost = { generic: 0 }
  for (const [, symbol] of String(symbols).matchAll(/\{([^}]+)\}/g)) {
    if (/^\d+$/.test(symbol)) cost.generic += Number(symbol)
    else {
      const color = Object.entries(COLOR_LETTERS).find(([, letter]) => letter === symbol)?.[0]
      if (!color) return null
      cost[color] = (cost[color] ?? 0) + 1
    }
  }
  return cost
}

// The material phrase ("artifact", "two creatures", "one or more Dinosaurs",
// "four or more red instant and/or sorcery cards", "a Dinosaur, a Merfolk, a
// Pirate, and a Vampire", "two that share a card type", "one or more") as the
// fact's material fields, or null when the engine can't read it.
export function parseCraftMaterials(phrase) {
  const text = phrase.trim()
  if (text === 'one or more') return { materialTypes: [], materialCount: 1, anyNumber: true }
  if (/^two that share a card type$/.test(text)) return { materialTypes: [], materialCount: 2, anyNumber: false, shareCardType: true }
  const each = /^an? ([A-Z][a-z]+), an? ([A-Z][a-z]+), an? ([A-Z][a-z]+), and an? ([A-Z][a-z]+)$/.exec(text)
  if (each) return { materialTypes: each.slice(1), materialCount: 4, anyNumber: false, eachType: true }
  const spells = /^(\w+) or more (white|blue|black|red|green) instant and\/or sorcery cards$/.exec(text)
  if (spells && NUMBERS[spells[1]]) {
    return { materialTypes: ['Instant', 'Sorcery'], materialCount: NUMBERS[spells[1]], anyNumber: true,
      materialColor: COLOR_LETTERS[spells[2]], graveyardOnly: true }
  }
  const nonlandsWithAct = /^(\w+) or more nonlands with activated abilities$/.exec(text)
  if (nonlandsWithAct && NUMBERS[nonlandsWithAct[1]]) {
    return { materialTypes: [], materialCount: NUMBERS[nonlandsWithAct[1]], anyNumber: true,
      nonlandWithActivatedAbility: true }
  }
  const counted = /^(?:(\w+)( or more)? )?([A-Z]?[a-z]+)$/.exec(text)
  if (!counted) return null
  const amount = counted[1] === undefined ? 1 : NUMBERS[counted[1]]
  if (!amount || (counted[1] === undefined && /s$/.test(counted[3]))) return null
  return { materialTypes: [singular(counted[3])], materialCount: amount, anyNumber: Boolean(counted[2]) }
}

// "Craft with <materials> <cost>" on the front face: the `textFacts.craft` fact, or null.
export function parseCraftLine(frontOracleText) {
  const lines = String(frontOracleText ?? '').split('\n').filter((line) => line.startsWith('Craft with '))
  if (lines.length !== 1) return null
  const match = /^Craft with (.+?) ((?:\{[^}]+\})+)(?: \(|$)/.exec(lines[0])
  const manaCost = match ? parseManaCost(match[2]) : null
  const materials = match ? parseCraftMaterials(match[1]) : null
  if (!manaCost || !materials) return null
  return { manaCost, ...materials, materialsMayBeExiledFromGraveyard: true, exileSource: true }
}

// The keyword ability the fact gives an untransformed permanent (card-rules getCardKeywordAbilitySummary).
export function craftKeywordAbility(card, fact) {
  if (fact?.exileSource !== true || card?.isTransformed === true || !fact.manaCost) return null
  return { keyword: 'Craft', sourceZone: 'battlefield', sorcerySpeed: true, ...structuredClone(fact) }
}

const typeLineOf = (card, seats, turnState) => {
  const derived = seats && turnState ? deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState) : null
  return String(derived?.typeLine ?? card.card_faces?.[0]?.type_line ?? card.type_line ?? '').split('//')[0]
}
const colorsOf = (card, seats, turnState) => {
  const derived = seats && turnState ? deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState) : null
  return derived?.colors ?? card.card_faces?.[0]?.colors ?? card.colors ?? []
}
const hasTypeWord = (typeLine, word) => new RegExp(`(?:^|[\\s—-])${word}(?:$|[\\s—-])`, 'i').test(typeLine)
const cardTypesOf = (typeLine) => CARD_TYPES.filter((type) => hasTypeWord(typeLine.split(/\s+[—-]\s+/)[0], type))

// Whether one material may be exiled for this fact (`typeLine` and `colors` as the object is now).
function hasActivatedAbilityText(card) {
  if (!card) return false
  if (Array.isArray(card.copiedActivatedAbilities) && card.copiedActivatedAbilities.length > 0) return true
  const raw = String(card.oracle_text ?? card.card_faces?.[0]?.oracle_text ?? '')
  // Strip reminder text in parentheses; activated abilities have "Cost: Effect" (CR 602.1)
  const stripped = raw.replace(/\([^)]*\)/g, '')
  if (/(?:^|\n)[^:\n]+:\s/.test(stripped)) return true
  const kws = Array.isArray(card.keywords) ? card.keywords : []
  return kws.some((k) => /^(?:Equip|Cycling|Channel|Ninjutsu|Boast|Encore|Crew|Saddle|Station|Craft|Level up|Outlast|Unearth|Eternalize|Embalm|Scavenge|Transmute|Reconfigure|Fortify|Adapt|Monstrosity|Exhaust|Bloodrush|Forecast|Reinforce|Morph|Disguise|Foretell|Plot)$/i.test(String(k)))
}

function isEligible(fact, typeLine, colors, card) {
  if (fact.nonlandWithActivatedAbility) {
    return !hasTypeWord(typeLine, 'Land') && hasActivatedAbilityText(card)
  }
  if (fact.materialColor && !colors.includes(fact.materialColor)) return false
  if (fact.eachType || fact.shareCardType || fact.materialTypes.length === 0) {
    return !fact.eachType || fact.materialTypes.some((type) => hasTypeWord(typeLine, type))
  }
  return fact.materialTypes.some((type) => hasTypeWord(typeLine, type))
}

// Every object the activation may exile as a material: other permanents the
// player controls and cards in their graveyard.
export function craftMaterialCandidates(seats, turnState, seat, source, fact) {
  const battlefield = fact.graveyardOnly ? [] : (seat.battlefieldCards ?? [])
    .filter((candidate) => candidate.id !== source.id)
    .map((candidate) => ({ card: candidate, source: 'battlefield', typeLine: typeLineOf(candidate, seats, turnState),
      colors: colorsOf(candidate, seats, turnState) }))
  const graveyard = (seat.graveyardCards ?? [])
    .map((candidate) => ({ card: candidate, source: 'graveyard', typeLine: typeLineOf(candidate),
      colors: colorsOf(candidate) }))
  return [...battlefield, ...graveyard].filter((entry) => isEligible(fact, entry.typeLine, entry.colors, entry.card))
}

// Whether `selected` (candidate entries) can each fill a different one of the named types.
function fillsEachType(selected, types) {
  const assign = (index, used) => index === selected.length
    || types.some((type, slot) => !used.has(slot) && hasTypeWord(selected[index].typeLine, type)
      && assign(index + 1, new Set([...used, slot])))
  return selected.length === types.length && assign(0, new Set())
}

// The chosen materials (candidate entries), or an error.
export function selectCraftMaterials(seats, turnState, seat, source, fact, costCardIds) {
  if (!Array.isArray(costCardIds) || costCardIds.length > 200 || new Set(costCardIds).size !== costCardIds.length) {
    return { ok: false, error: `${source.name} needs a valid Craft material selection.` }
  }
  const candidates = craftMaterialCandidates(seats, turnState, seat, source, fact)
  const selected = costCardIds.map((id) => candidates.find((entry) => entry.card.id === id))
  const counted = selected.length >= fact.materialCount && (fact.anyNumber || selected.length === fact.materialCount)
  const shared = !fact.shareCardType || cardTypesOf(selected[0]?.typeLine ?? '')
    .some((type) => selected.every((entry) => entry && cardTypesOf(entry.typeLine).includes(type)))
  if (!counted || !selected.every(Boolean) || !shared || (fact.eachType && !fillsEachType(selected, fact.materialTypes))) {
    return { ok: false, error: `Craft requires ${fact.anyNumber ? 'at least ' : ''}${fact.materialCount} eligible material${fact.materialCount === 1 ? '' : 's'}.` }
  }
  return { ok: true, selected }
}

// The exiled cards used to craft this permanent (702.167c): cards in exile linked to
// it since it last entered the battlefield.
export function craftMaterialsOf(seats, permanent) {
  if (!permanent || !Number.isSafeInteger(permanent.craftedExits)) return []
  if ((permanent.battlefieldExits ?? 0) !== permanent.craftedExits) return []
  return seats.flatMap((seat) => (seat.exileCards ?? []).filter((card) => card.craftedIntoCardId === permanent.id
    && card.craftedIntoExits === permanent.craftedExits))
}
