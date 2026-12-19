// Canonical card-definition merger: combines the clean native base layer
// (`server/card-scripts/base/`), the deterministic clean-room Oracle compiler
// (`server/card-scripts/oracle-compiler/`), and hand-authored card scripts
// (`server/card-scripts/authored/`, compiled via `server/card-scripts/compile.mjs`)
// into runtime surfaces.
// Precedence: authored > active base > oracle-compiler.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getAuthoredCardDefinition } from '../authored/index.mjs'
import { compileOracleCardDefinition } from '../oracle-compiler/index.mjs'
import { AUTHORED_TOKEN_DEFINITIONS } from '../authored/tokens.mjs'
import { toReplacementEffects } from '../../engine/abilities.mjs'
import {
  backFaceOfDefinition, isLandBackDefinition, isSpellFaceDefinition, isSplitDefinition,
  isTransformDefinition, permanentAbilitiesOfDefinition, permanentFaceAbilities,
  permanentSpellFromFace, spellFacesOfDefinition, spellFromAbility, spellOfDefinition,
} from '../compile.mjs'
import {
  AUTHORED_RULE_FLAGS, AUTHORED_RULE_LISTS, IMPORTED_KEYWORD_ABILITIES,
  RULE_KINDS, STATIC_BOOLEAN_RULE_FLAGS,
} from './rule-flag-tables.mjs'
import {
  applyCardTextFacts,
  buildBackFaceTextFacts,
  normalizeMergedSurfaces,
  withoutLegacyClauseTags,
} from './surface-normalization.mjs'
import { validateCardScriptDefinition } from '../../engine/card-script-validator.mjs'
import { getOracleProfileHash } from '../../card-rules/oracle-text-normalization.mjs'
import { isTransformingCard } from '../../faces/face-facts.mjs'
import { isRoomCard } from '../../faces/room-rules.mjs'
import { isTransformingLandToLand, isTransformingSpellFront } from '../../engine/domains/multiface-and-rooms.mjs'
import { manaValueOf, spellFaceKind } from '../../faces/spell-faces.mjs'
import { withoutDuplicateAbilities, withoutDuplicateActivatedAbilities } from '../../card-rules.mjs'
import { isValidRuleInstruction } from '../../rules-instructions.mjs'

// RW5: the printed mana cost of a single-faced card with plain symbols only, or null.
const COLOR_NAMES = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }
function plainManaCost(card) {
  const symbols = [...String(card?.mana_cost ?? '').matchAll(/\{([^}]+)\}/g)].map((match) => match[1])
  if (symbols.length === 0 || card.card_faces?.length > 0 || !symbols.every((symbol) => /^\d+$/.test(symbol) || COLOR_NAMES[symbol])) return null
  const cost = { generic: 0 }
  for (const symbol of symbols) {
    const key = COLOR_NAMES[symbol] ?? 'generic'
    cost[key] = (cost[key] ?? 0) + (COLOR_NAMES[symbol] ? 1 : Number(symbol))
  }
  return cost
}
// RW5: a frozen spell has its printed mana cost (a few legacy definitions had another).
function withPrintedCost(card, spell) {
  const printed = spell?.manaCost ? plainManaCost(card) : null
  if (!printed) return spell
  const keys = new Set([...Object.keys(printed), ...Object.keys(spell.manaCost)])
  if ([...keys].every((key) => (printed[key] ?? 0) === (spell.manaCost[key] ?? 0))) return spell
  const { variableManaCost: _x, ...rest } = spell
  return { ...rest, manaCost: printed }
}

// Round 28 sweep: the printed cost of a keyword ("Dash {1}{R}", "Equip {1}",
// "Equip legendary creature {3}") on a single-faced card: the one line that starts
// with the keyword and ends with plain mana symbols; null when there is none,
// more than one, or another symbol.
function printedKeywordCost(card, keyword) {
  if (card?.card_faces?.length > 0) return null
  const name = keyword.charAt(0).toUpperCase() + keyword.slice(1)
  const text = String(card?.oracle_text ?? '').replace(/\([^)]*\)/g, '').replace(/"[^"]*"/g, '')
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line.startsWith(`${name} `) || line.startsWith(`${name}—`))
  const costs = lines.map((line) => line.match(/((?:\{[^}]+\})+)$/)?.[1]).filter(Boolean)
  return costs.length === 1 && lines.length === 1 ? plainManaCost({ mana_cost: costs[0] }) : null
}
const sameCost = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => (a[key] ?? 0) === (b[key] ?? 0))
// Round 28 sweep: a frozen spell's `<keyword>Cost` (dash, morph, foretell, recover)
// and a frozen rule's keyword ability cost (equip, outlast) as printed; a few
// legacy definitions had another (Mardu Scout, Kor Halberd).
function withPrintedKeywordCosts(card, surfaces) {
  const fixSpell = (spell) => {
    if (!spell || typeof spell !== 'object') return spell
    let fixed = spell
    for (const [key, value] of Object.entries(spell)) {
      const keyword = key.match(/^([a-z]+)Cost$/)?.[1]
      if (!keyword || keyword === 'mana' || !value || typeof value !== 'object' || Array.isArray(value)) continue
      const printed = printedKeywordCost(card, keyword)
      if (printed && !sameCost(printed, value)) fixed = { ...fixed, [key]: printed }
    }
    return fixed
  }
  surfaces.spell = fixSpell(surfaces.spell)
  const rule = surfaces.rule
  if (!rule || typeof rule !== 'object') return surfaces
  let fixedRule = rule.spell ? { ...rule, spell: fixSpell(rule.spell) } : rule
  for (const [keyword, ability] of Object.entries(rule.keywordAbilities ?? {})) {
    // Foretelling itself costs {2} (702.143a); the printed cost is the cast's.
    if (keyword === 'foretell') continue
    const printed = ability?.manaCost && typeof ability.manaCost === 'object' ? printedKeywordCost(card, keyword) : null
    if (!printed || sameCost(printed, ability.manaCost)) continue
    fixedRule = { ...fixedRule, keywordAbilities: { ...fixedRule.keywordAbilities, [keyword]: { ...ability, manaCost: printed } } }
  }
  surfaces.rule = fixedRule
  return surfaces
}

const BASE = join(process.cwd(), 'server', 'card-scripts', 'base')

const isEmpty = (value) => value === null || value === undefined || (Array.isArray(value) && value.every(isEmpty))

// The rule surface with an authored script's fields replacing the frozen ones.
function authoredRule(frozen, authored) {
  const fields = {
    ...(authored.replacementAbilities ? { replacementEffects: toReplacementEffects(authored.replacementAbilities) } : {}),
    ...Object.fromEntries(AUTHORED_RULE_LISTS.filter((key) => authored[key]).map((key) => [key, authored[key]])),
    // RV34: an authored keyword ability (Ninjutsu) in the old form.
    ...(authored.keywordAbilities ? { keywordAbilities: { ...(frozen.rule?.keywordAbilities ?? {}), ...authored.keywordAbilities } } : {}),
    ...Object.fromEntries(AUTHORED_RULE_FLAGS.filter((key) => authored[key]).map((key) => [key, true])),
  }
  return Object.keys(fields).length === 0 ? frozen.rule
    : withoutDuplicateAbilities({ ...(frozen.rule ?? {}), ...fields })
}

// The rule surface: an authored script, else an imported kind where the
// producers have none.
function mergedRule(frozen, imported, authored, importWins = false) {
  if (authored) return authoredRule(frozen, authored)
  if (!imported) return frozen.rule
  let merged = frozen.rule
  for (const kind of RULE_KINDS) {
    if (!imported[kind] || (merged?.[kind]?.length && !importWins)) continue
    merged = { ...(merged ?? {}), [kind]: imported[kind] }
  }
  // ZC23: "hexproof from <quality>", where the producers have none.
  if (imported.hexproofFromQualities && !merged?.hexproofFromQualities) {
    merged = { ...(merged ?? {}), hexproofFromQualities: imported.hexproofFromQualities }
  }
  // KT5: Champion's object, where the producers have none.
  if (imported.champion && !merged?.champion) merged = { ...(merged ?? {}), champion: imported.champion }
  // P6.1C: {W}{U}{B}{R}{G} alternative cost static from a face (Leyline of Mutation).
  if (imported.allowsAlternativeCostOfWubrg === true && !merged?.allowsAlternativeCostOfWubrg) {
    merged = { ...(merged ?? {}), allowsAlternativeCostOfWubrg: true }
  }
  // P6.2E: "Lands you control and land cards in your library are basic" (Rootpath Purifier).
  if (imported.landsAndLibraryLandsAreBasic === true && !merged?.landsAndLibraryLandsAreBasic) {
    merged = { ...(merged ?? {}), landsAndLibraryLandsAreBasic: true }
  }
  // Rule-modifying static boolean flags from face abilities.
  for (const flag of STATIC_BOOLEAN_RULE_FLAGS) {
    if (imported[flag] === true && !merged?.[flag]) {
      merged = { ...(merged ?? {}), [flag]: true }
    }
  }
  if (imported.eminenceCostReduction && !merged?.eminenceCostReduction) {
    merged = { ...(merged ?? {}), eminenceCostReduction: imported.eminenceCostReduction }
  }
  if (imported.rogueNinjutsuCost && !merged?.rogueNinjutsuCost) {
    merged = { ...(merged ?? {}), rogueNinjutsuCost: imported.rogueNinjutsuCost }
  }
  if (Number.isSafeInteger(imported.opponentSearchTopCardsLimit) && merged?.opponentSearchTopCardsLimit === undefined) {
    merged = { ...(merged ?? {}), opponentSearchTopCardsLimit: imported.opponentSearchTopCardsLimit }
  }
  if (imported.graveyardNameAliasForSpell && !merged?.graveyardNameAliasForSpell) {
    merged = { ...(merged ?? {}), graveyardNameAliasForSpell: structuredClone(imported.graveyardNameAliasForSpell) }
  }
  // Equip, Power-up (PN3), Boast (EB6), Ninjutsu (KT1) and (B27) Forecast.
  for (const keyword of IMPORTED_KEYWORD_ABILITIES) {
    if (imported.keywordAbilities?.[keyword] && (importWins || !merged?.keywordAbilities?.[keyword])) {
      merged = { ...(merged ?? {}), keywordAbilities: { ...(merged?.keywordAbilities ?? {}), [keyword]: imported.keywordAbilities[keyword] } }
    }
  }
  return merged === frozen.rule ? merged : withoutDuplicateAbilities(merged)
}

// The activated surface: imported abilities come first (where the producers'
// own parsed abilities would be), then those of the rule definition.
function mergedActivated(frozen, imported, authored, importWins = false) {
  if (authored?.activatedAbilities) {
    return { activatedAbilities: withoutDuplicateActivatedAbilities(authored.activatedAbilities) }
  }
  if (importWins && imported?.activatedAbilities) {
    return { ...(frozen.activated ?? {}),
      activatedAbilities: withoutDuplicateActivatedAbilities(imported.activatedAbilities) }
  }
  if (!imported?.activatedAbilities || frozen.blocksImportedActivated) return frozen.activated
  const activatedAbilities = withoutDuplicateActivatedAbilities([...imported.activatedAbilities,
    ...(frozen.activated?.activatedAbilities ?? [])])
  return { ...(frozen.activated ?? {}), activatedAbilities }
}

// A spell surface: authored two-faced spell or the base layer's spell.
function mergedSpell(card, door, baseSpell, spellFacesDef) {
  if (spellFacesDef) return spellOfDefinition(spellFacesDef, card, door)
  return baseSpell
}

// RV34: an authored `spellCastOptions` ({ warpCost: {...}, plotCost, morphCost, sneakCost }) adds a keyword cast
// cost to the card's existing spell, which is otherwise kept (a card whose behavior is the producers' or the
// Oracle compiler's, but whose keyword cost no producer gave it).
function withAuthoredCastOptions(card, authored, spell) {
  if (!authored?.spellCastOptions) return spell
  if (!spell) throw new Error(`Authored ${card.name}: spellCastOptions needs the card's own spell`)
  return { ...spell, ...structuredClone(authored.spellCastOptions) }
}

// AS2: an authored instant or sorcery's spell, written as a native spell
// ability (`kind: 'spell'` left out): checked by the card-script
// validator and compiled directly. It overrides the card's base and
// compiled spell (authored scripts take highest precedence).
function authoredSpell(card, authored) {
  if (!authored?.spellAbility) return null
  const ability = { kind: 'spell', ...authored.spellAbility }
  const typeLine = typeof card.type_line === 'string' ? card.type_line : ''
  const face = { name: card.name, oracleText: card.oracle_text ?? '', typeLine,
    manaCost: typeof card.mana_cost === 'string' ? card.mana_cost : '', abilities: [ability] }
  const problem = (Array.isArray(card.card_faces) && card.card_faces.length > 0 && card.card_faces.length <= 2 ? 'only a single-faced card' : null)
    ?? validateCardScriptDefinition({ name: card.name, oracleText: face.oracleText, profile: getOracleProfileHash(card),
      faces: [face] })
  const spell = problem ? null : spellFromAbility(ability, typeLine)
  if (!spell) throw new Error(`Authored spell ${card.name}: ${problem ?? 'not an instant or sorcery'}`)
  return spell
}

// AS3: an authored card written as a whole face definition (`face: { abilities,
// permanentSpell? }`): checked by the card-script validator and
// compiled directly. Its abilities and its spell override the
// card's base and compiled ones; keyword facts from the catalog stay.
function authoredFace(card, authored) {
  if (!authored?.face) return null
  const typeLine = typeof card.type_line === 'string' ? card.type_line : ''
  const face = { name: card.name, oracleText: card.oracle_text ?? '', typeLine,
    manaCost: typeof card.mana_cost === 'string' ? card.mana_cost : '', ...authored.face }
  const other = Object.keys(authored).find((key) => !['name', 'oracleText', 'face'].includes(key))
  const problem = (other ? `\`face\` gives the whole card; remove \`${other}\`` : null)
    ?? (Array.isArray(card.card_faces) && card.card_faces.length > 0 ? 'only a single-faced card' : null)
    ?? validateCardScriptDefinition({ name: card.name, oracleText: face.oracleText, profile: getOracleProfileHash(card),
      faces: [face] })
  const spellAbility = face.abilities?.find((ability) => ability?.kind === 'spell')
  const isPlanarType = /\b(?:Plane|Phenomenon)\b/i.test(typeLine) && !/\bPlaneswalker\b/i.test(typeLine)
  const spell = problem ? null : face.permanentSpell ? permanentSpellFromFace(face)
    : spellAbility ? spellFromAbility(spellAbility, typeLine) : null
  if (problem || (!spell && !isPlanarType)) throw new Error(`Authored card ${card.name}: ${problem ?? 'neither a permanent spell nor a spell'}`)
  return { abilities: permanentFaceAbilities(face), spell }
}

// TF1A, TF2A: an authored two-faced card (`faces: [face, face]`): the two faces in the
// face-abilities form, each as `face` is (the catalog face's name, text, type line and
// cost are filled in). Split halves (with fuse or aftermath), or a permanent with
// an Adventure, Omen or prepare spell. Checked by the card-script
// validator and compiled directly; it overrides the card's base
// and compiled abilities and spells. TF2A: or a modal card with a land on its back
// or a transforming card: its front face is the card's, its back the back surfaces.
export function authoredFacesDefinition(card, authored) {
  if (!authored?.faces) return null
  const catalogFaces = Array.isArray(card.card_faces) ? card.card_faces : []
  // B2 / P6.2C: a land with an Adventure, a transforming land-front, or a DFC with a land back (transforming or spell-front MDFC) also gives `land`.
  const allowsLandField = isLandFrontCard(card) || isTransformingLandFrontCard(card)
    || /\bLand\b/i.test(catalogFaces[1]?.type_line ?? '')
  const other = Object.keys(authored).find((key) => !['name', 'oracleText', 'faces', ...(allowsLandField ? ['land'] : [])].includes(key))
  const faces = Array.isArray(authored.faces) ? authored.faces.map((face, index) => ({ name: catalogFaces[index]?.name ?? '',
    oracleText: catalogFaces[index]?.oracle_text ?? '', typeLine: catalogFaces[index]?.type_line ?? '',
    manaCost: catalogFaces[index]?.mana_cost ?? '', ...face })) : []
  const definition = { name: card.name, oracleText: card.oracle_text ?? '', profile: getOracleProfileHash(card), faces }
  const problem = (other ? `\`faces\` gives the whole card; remove \`${other}\`` : null)
    ?? (catalogFaces.length !== 2 || faces.length !== 2 ? 'only a card with two faces' : null)
    ?? validateCardScriptDefinition(definition)
    ?? (isSpellFacesKind(definition) || isLandBackDefinition(definition) || isTransformDefinition(definition)
      || isTransformingLandBack(card, definition) || isRoomDoors(card, definition) || isLandFrontAdventure(card, definition, authored) || isTransformingLandFront(card, definition)
      || isTransformingLandToLand(card, definition) || isTransformingSpellFront(card, definition) ? null
      : 'two split halves, a permanent with a spell face, a land on the back, two permanent faces, a transforming card with a land on the back, two Room doors, or a land with an Adventure')
  if (problem) throw new Error(`Authored card ${card.name}: ${problem}`)
  if (isRoomDoors(card, definition) || isLandFrontAdventure(card, definition, authored)) return definition
  // B2 / P6.2C: a transforming land (front land -> permanent or back land): its front/back land surfaces are in `land`.
  if (isTransformingLandFront(card, definition)) {
    if (!Array.isArray(authored.land) || authored.land.length !== 1) throw new Error(`Authored card ${card.name}: a transforming land gives its land (\`land\`)`)
    return { ...definition, authoredLand: structuredClone(authored.land) }
  }
  if (isTransformingLandToLand(card, definition)) {
    if (!Array.isArray(authored.land) || authored.land.length !== 2) throw new Error(`Authored card ${card.name}: a transforming land-to-land card gives both lands (\`land\`)`)
    return { ...definition, authoredLand: structuredClone(authored.land) }
  }
  if (isTransformingLandBack(card, definition) && Array.isArray(authored.land)) {
    if (authored.land.length !== 2) throw new Error(`Authored card ${card.name}: a transforming land-back override gives [null, backLand]`)
    return { ...definition, authoredLand: structuredClone(authored.land) }
  }
  if (!isSpellFacesKind(definition) && !frontSpellOf(card, definition)) {
    throw new Error(`Authored card ${card.name}: its front face is neither a permanent spell nor a spell`)
  }
  if (isLandBackDefinition(definition) && Array.isArray(authored.land)) {
    if (authored.land.length !== 2) throw new Error(`Authored card ${card.name}: a land-back override gives [null, backLand]`)
    return { ...definition, authoredLand: structuredClone(authored.land) }
  }
  return definition
}

// TF3 (round 29): a Room (709.5): two door faces without spells (each door's spell and
// its unlock ability are the producers'). Each door's abilities are its own surfaces
// (`roomDoors`); the permanent has those of its unlocked doors (card-rules storedSurfaces).
function isRoomDoors(card, definition) {
  return isRoomCard(card) && definition.faces.every((face) => !face.permanentSpell && !face.abilities.some((ability) => ability.kind === 'spell'))
}
function roomDoorSurfaces(card, definition) {
  const empty = emptyFrozenSurfaces({})
  return definition.faces.map((face, door) => {
    const abilities = permanentFaceAbilities(face)
    // "When you unlock this door": this door's unlocking only.
    if (abilities.triggeredAbilities) {
      abilities.triggeredAbilities = abilities.triggeredAbilities.map((trigger) => trigger.eventType === 'room-door-unlocked'
        && trigger.filterCardId === 'sourceCard' && trigger.filterFullyUnlocked === undefined ? { ...trigger, filterRoomDoorIndex: door } : trigger)
    }
    return { rule: mergedRule(empty, abilities, null, true), activated: mergedActivated(empty, abilities, null, true) }
  })
}

// B2: a land whose back face is an Adventure (715; "Town // Adventure"): the front face
// is the authored `land` surface (its entry and mana), the Adventure the `adventure` one.
const isLandFrontCard = (card) => /\bLand\b/.test(card?.card_faces?.[0]?.type_line ?? '') && spellFaceKind(card, 1) === 'adventure'
function isLandFrontAdventure(card, definition, authored) {
  return isLandFrontCard(card) && Array.isArray(authored?.land) && authored.land.length === 1
    && !definition.faces[0].permanentSpell && definition.faces[0].abilities.length === 0
    && definition.faces[1].abilities.length === 1 && definition.faces[1].abilities[0].kind === 'spell'
}
function landFrontAdventureSurfaces(card, frozenEntry, definition, authored) {
  const base = mergedCardSurfaces(card, withoutFrozenSpells(withoutFrozenAbilities(frozenEntry ?? emptyFrozenSurfaces(card))), null, false, null)
  const face = definition.faces[1]
  const spell = spellFromAbility(face.abilities[0], face.typeLine)
  if (!spell) throw new Error(`Authored card ${card.name}: its Adventure is not a spell`)
  const symbols = face.manaCost
  const adventureColors = Object.entries({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })
    .filter(([, letter]) => new RegExp(`\\{[^}]*${letter}[^}]*\\}`).test(symbols)).map(([, letter]) => letter)
  const surfaces = { ...(base ?? emptyFrozenSurfaces(card)), spell: null, land: [structuredClone(authored.land[0]), null],
    adventure: [null, { ...spell, adventureSpell: true, adventureManaValue: manaValueOf(symbols), adventureColors }] }
  checkAuthoredInstructions(card, surfaces)
  return surfaces
}

// TF1A: split halves or a permanent with a spell face.
function isSpellFacesKind(definition) {
  return isSplitDefinition(definition) || isSpellFaceDefinition(definition)
}

// The base layer's surfaces without the spells an authored two-faced card replaces.
function withoutFrozenSpells(frozen) {
  return { ...frozen, spell: null, spellDoor1: null, adventure: [null, null] }
}

// TF2D: a transforming card whose back face is a land (Ixalan's flip-side lands):
// the back has no spell; its abilities other than the producers' stored land
// mana (the `land` surface) are its own face's.
function isTransformingLandBack(card, definition) {
  return isTransformingCard(card) && Boolean(definition.faces[0].permanentSpell) && !definition.faces[1].permanentSpell
    && /\bLand\b/.test(definition.faces[1].typeLine)
}
// B2: a transforming card whose front face is a land (Westvale Abbey): the front has
// no spell; its mana is the authored `land` surface and its other abilities its own
// face's; the back is a permanent face.
const isTransformingLandFrontCard = (card) => isTransformingCard(card) && /\bLand\b/.test(card?.card_faces?.[0]?.type_line ?? '')
function isTransformingLandFront(card, definition) {
  return isTransformingLandFrontCard(card) && !definition.faces[0].permanentSpell && Boolean(definition.faces[1].permanentSpell)
}
// P6.2B: a transforming permanent whose back face is an instant or sorcery (Invasion of Alara // Awaken the Maelstrom).
function isTransformingSpellBack(card, definition) {
  return isTransformingCard(card) && Boolean(definition.faces[0]?.permanentSpell)
    && !definition.faces[1]?.permanentSpell
    && definition.faces[1]?.abilities?.length === 1 && definition.faces[1].abilities[0].kind === 'spell'
}
// The front face's spell and abilities of an authored two-faced card.
function frontSpellOf(card, definition) {
  if (isTransformingLandFront(card, definition) || isTransformingLandToLand(card, definition)) return null
  if (isTransformingSpellFront(card, definition)) {
    const spellAbility = definition.faces[0].abilities.find((ability) => ability?.kind === 'spell')
    return spellFromAbility(spellAbility, definition.faces[0].typeLine)
  }
  return isTransformingLandBack(card, definition) || isTransformingSpellBack(card, definition)
    ? permanentSpellFromFace(definition.faces[0]) : spellOfDefinition(definition, card, 0)
}
function frontAbilitiesOf(card, definition) {
  return (isTransformingLandBack(card, definition) || isTransformingLandFront(card, definition)
    || isTransformingLandToLand(card, definition) || isTransformingSpellFront(card, definition)
    || isTransformingSpellBack(card, definition)
    ? permanentFaceAbilities(definition.faces[0])
    : permanentAbilitiesOfDefinition(definition)) ?? {}
}
function landFrontBackOf(card, definition) {
  if (definition && (isTransformingLandFront(card, definition) || isTransformingSpellFront(card, definition))) {
    return { abilities: permanentFaceAbilities(definition.faces[1]), spell: permanentSpellFromFace(definition.faces[1]) }
  }
  if (definition && isTransformingLandToLand(card, definition)) {
    return { abilities: permanentFaceAbilities(definition.faces[1]), spell: null }
  }
  return null
}
function landBackFaceOf(card, definition) {
  return definition && isTransformingLandBack(card, definition)
    ? { abilities: permanentFaceAbilities(definition.faces[1]), spell: null } : null
}
function spellBackFaceOf(card, definition) {
  if (!definition || !isTransformingSpellBack(card, definition)) return null
  const face = definition.faces[1]
  const spell = spellFromAbility(face.abilities[0], face.typeLine)
  return spell ? { abilities: {}, spell } : null
}

// The producers' surfaces without the abilities an authored face replaces.
function withoutFrozenAbilities(frozen) {
  const omit = (object, keys) => {
    const rest = Object.fromEntries(Object.entries(object ?? {}).filter(([key]) => !keys.includes(key)))
    return Object.keys(rest).length ? rest : null
  }
  return { ...frozen, rule: omit(frozen.rule, [...RULE_KINDS, 'activatedAbilities']), activated: omit(frozen.activated, ['activatedAbilities']) }
}

// The frozen entry of a card the producers gave nothing (such cards have no
// entry in `frozen/`). The empty forms are the producers'.
export function emptyFrozenSurfaces(card) {
  const faces = Array.isArray(card?.card_faces) ? card.card_faces.length : 0
  return {
    rule: null,
    spell: null,
    ...(faces > 1 ? { spellDoor1: null, adventure: Array(faces).fill(null) } : {}),
    activated: null,
    land: Array(Math.max(faces, 1)).fill(null),
  }
}

// W2D: an authored token written in the face-abilities form (`abilities`):
// checked by the card-script validator and compiled as a permanent's abilities.
function importedFormToken(name, oracleText, permanentType = 'creature', abilities) {
  const face = { name, oracleText, typeLine: '', manaCost: '', abilities,
    permanentSpell: { permanentType, manaCost: { generic: 0 } } }
  const problem = validateCardScriptDefinition({ name, oracleText, profile: '0'.repeat(64), faces: [face] })
  if (problem) throw new Error(`Authored token ${name}: ${problem}`)
  const compiled = permanentFaceAbilities(face)
  return { rule: mergedRule({ rule: null }, compiled, null, true), spell: null,
    activated: mergedActivated({ activated: null }, compiled, null, true), land: [null] }
}

// The stored tokens: the frozen ones and the authored ones
// (authored/tokens.mjs), by `name\0profile`, sorted.
function storedTokens(frozenTokens) {
  const tokens = new Map(Object.entries(frozenTokens))
  for (const { name, oracleText, rule, activatedAbilities, replacesFrozen, abilities, permanentType, textFacts } of AUTHORED_TOKEN_DEFINITIONS) {
    const key = `${name}\0${getOracleProfileHash({ name, oracle_text: oracleText })}`
    // KT3: an authored token may replace a stale frozen one only when it says so.
    if (tokens.has(key) !== (replacesFrozen === true)) {
      throw new Error(replacesFrozen ? `Authored token replaces no stored token: ${name}` : `Authored token already stored: ${name}`)
    }
    // ED9: `textFacts`: facts the engine reads from a card's text (a Vehicle's crew amount).
    const facts = textFacts ? { textFacts: structuredClone(textFacts) } : {}
    if (abilities) {
      tokens.set(key, { ...importedFormToken(name, oracleText, permanentType, abilities), ...facts })
      continue
    }
    tokens.set(key, { rule: rule ?? null, spell: null,
      activated: activatedAbilities ? { activatedAbilities } : null, land: [null], ...facts })
  }
  return new Map([...tokens].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
}

// The clean native base layer: `name\0profile` -> entry, and the stored tokens.
export function loadBaseLayer() {
  const entries = new Map()
  for (const file of readdirSync(BASE).filter((name) => name.endsWith('.json') && name !== 'tokens.json').sort()) {
    for (const [key, entry] of Object.entries(JSON.parse(readFileSync(join(BASE, file), 'utf8')))) entries.set(key, entry)
  }
  return { entries, tokens: storedTokens(withoutLegacyClauseTags(JSON.parse(readFileSync(join(BASE, 'tokens.json'), 'utf8')))) }
}

// TD1: the back face's surfaces of an authored transforming card, or null: what
// the permanent has while that face is up.
function backFaceSurfaces(card, definition = null) {
  const back = definition ? backFaceOfDefinition(definition) ?? landBackFaceOf(card, definition) ?? landFrontBackOf(card, definition) ?? spellBackFaceOf(card, definition) : null
  if (!back) return null
  const empty = emptyFrozenSurfaces({})
  // A keyword printed more than once ("prowess, prowess"), and Crew N on authored transforming Vehicle backs.
  const textFacts = buildBackFaceTextFacts(card.card_faces[1].oracle_text, Boolean(definition))
  return { rule: mergedRule(empty, back.abilities, null), spell: back.spell, activated: mergedActivated(empty, back.abilities, null),
    land: [null], ...(textFacts ? { textFacts } : {}) }
}

// The card's stored surfaces, or null when all are empty.
// Precedence: authored > active base > oracle-compiler.
export function mergeCardSurfaces(card, baseEntry) {
  const hasActiveBase = Boolean(baseEntry && (baseEntry.spell || baseEntry.rule || baseEntry.activated || baseEntry.land?.[0]))
  const allowStoredLandBack = Boolean(baseEntry?.land?.[1])
  const authoredDefinition = getAuthoredCardDefinition(card)
    ?? (!hasActiveBase ? compileOracleCardDefinition(card, { allowStoredLandBack }) : null)
  const facesDefinition = authoredFacesDefinition(card, authoredDefinition)
  // TF1A: split halves or a spell face: compile directly from the authored faces.
  if (facesDefinition && isSpellFacesKind(facesDefinition) && !isTransformingSpellBack(card, facesDefinition)) {
    return mergedCardSurfaces(card,
      withoutFrozenSpells(withoutFrozenAbilities(baseEntry ?? emptyFrozenSurfaces(card))),
      null, facesDefinition, null)
  }
  if (facesDefinition && isLandFrontAdventure(card, facesDefinition, authoredDefinition)) {
    return landFrontAdventureSurfaces(card, baseEntry, facesDefinition, authoredDefinition)
  }
  // TF3 (round 29): a Room: the base layer's door spells and unlock abilities, and each door's own surfaces.
  if (facesDefinition && isRoomDoors(card, facesDefinition)) {
    const { triggers, ...frozen } = baseEntry ?? emptyFrozenSurfaces(card)
    const { roomDoors: _legacyDoors, ...otherTriggers } = triggers ?? {}
    const base = mergedCardSurfaces(card, { ...frozen, ...(Object.keys(otherTriggers).length ? { triggers: otherTriggers } : {}) }, null, null, null)
    const roomDoors = roomDoorSurfaces(card, facesDefinition)
    for (const door of roomDoors) checkAuthoredInstructions(card, door)
    return withoutLegacyClauseTags({ ...(base ?? emptyFrozenSurfaces(card)), roomDoors })
  }
  return mergedCardSurfaces(card, baseEntry, facesDefinition ? null : authoredDefinition, null, facesDefinition)
}

// TF2A: `facesDefinition`, an authored modal or transforming card: its front face is
// the card's, its back face the back surfaces. `spellFacesDef` is an authored
// split/adventure/omen/prepare card.
function mergedCardSurfaces(card, frozenEntry, authoredDefinition, spellFacesDef, facesDefinition) {
  const faces = Array.isArray(card?.card_faces) ? card.card_faces.length : 0
  const wholeFace = facesDefinition ? { abilities: frontAbilitiesOf(card, facesDefinition),
    spell: frontSpellOf(card, facesDefinition) } : authoredFace(card, authoredDefinition)
  const authored = wholeFace ? null : authoredDefinition
  const frozen = wholeFace ? withoutFrozenAbilities(frozenEntry ?? emptyFrozenSurfaces(card)) : frozenEntry ?? emptyFrozenSurfaces(card)
  const compiled = wholeFace ? wholeFace.abilities : spellFacesDef ? permanentAbilitiesOfDefinition(spellFacesDef) : null
  const compiledWins = wholeFace !== null || spellFacesDef !== null
  // An authored instant or sorcery brings its spell (AS2); an authored
  // permanent with no other spell surface brings its own (AS1).
  const spell = wholeFace?.spell ?? authoredSpell(card, authored) ?? withPrintedCost(card, mergedSpell(card, 0, frozen.spell, spellFacesDef))
    ?? (authored?.permanentSpell ? structuredClone(authored.permanentSpell) : null)
  const castSpell = withAuthoredCastOptions(card, authored, spell)
  const giftSpell = castSpell && !castSpell.gift && frozen.textFacts?.gift && authoredDefinition
    ? { ...castSpell, gift: structuredClone(frozen.textFacts.gift) } : castSpell
  const surfaces = {
    rule: mergedRule(frozen, compiled, authored, compiledWins),
    spell: giftSpell && authored?.entryCounters ? { ...giftSpell, entryCounters: authored.entryCounters } : giftSpell,
    ...(faces > 1 ? {
      spellDoor1: mergedSpell(card, 1, frozen.spellDoor1, spellFacesDef),
      // MF1: an authored Adventure's or Omen's spell face.
      adventure: frozen.adventure?.some(Boolean) ? frozen.adventure : (spellFacesDef ? spellFacesOfDefinition(spellFacesDef) : null) ?? frozen.adventure,
    } : {}),
    activated: mergedActivated(frozen, compiled, authored, compiledWins),
    land: facesDefinition?.authoredLand
      ? (facesDefinition.authoredLand.length === 2 ? structuredClone(facesDefinition.authoredLand) : [...structuredClone(facesDefinition.authoredLand), null])
      : authored?.land ? structuredClone(authored.land) : frozen.land,
    ...(frozen.triggers ? { triggers: frozen.triggers } : {}),
    ...(frozen.textFacts ? { textFacts: frozen.textFacts } : {}),
  }
  applyCardTextFacts(card, surfaces, { hasTwoFaceDef: Boolean(facesDefinition) })
  const back = backFaceSurfaces(card, facesDefinition)
  if (back) surfaces.back = back
  // MF2: the land on the back of a modal card is the base layer's.
  if (faces === 2 && compiled && /\bLand\b/i.test(card.card_faces[1].type_line ?? '') && !surfaces.land?.[1]) {
    throw new Error(`Card ${card.name}: its land face has no stored land definition`)
  }
  if (!wholeFace) {
    withPrintedKeywordCosts(card, surfaces)
  } else if (surfaces.rule?.keywordAbilities) {
    const tmp = { spell: null, rule: surfaces.rule }
    withPrintedKeywordCosts(card, tmp)
    surfaces.rule = tmp.rule
  }
  if (authoredDefinition || spellFacesDef) checkAuthoredInstructions(card, surfaces)
  return Object.values(surfaces).every(isEmpty)
    ? null
    : normalizeMergedSurfaces(card, surfaces)
}

export { normalizeMergedSurfaces }

// An authored instruction the runtime would refuse (a label over the length
// limit, a malformed step) makes its ability silently do nothing: the trigger
// isn't queued, the spell or ability fails. Stop the generation instead.
function checkAuthoredInstructions(card, surfaces) {
  const lists = [
    ...(surfaces.rule?.triggeredAbilities ?? []).map((ability) => ability?.instructions),
    ...(surfaces.activated?.activatedAbilities ?? []).map((ability) => ability?.instructions),
    ...(surfaces.land ?? []).map((entry) => entry?.triggeredAbility?.instructions),
    surfaces.spell?.instructions,
    // TF1A: an authored card's second half or spell face.
    surfaces.spellDoor1?.instructions, ...(surfaces.adventure ?? []).map((face) => face?.instructions),
  ].filter(Array.isArray)
  const invalid = lists.flat().find((instruction) => !isValidRuleInstruction(instruction))
  if (invalid) {
    throw new Error(`Authored ${card.name}: an instruction the engine would skip (${String(invalid?.label ?? invalid?.type).slice(0, 80)})`)
  }
}
