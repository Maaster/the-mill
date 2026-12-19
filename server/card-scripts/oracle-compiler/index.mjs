// Clean-room Scryfall Oracle-text compiler.
//
// Reads ONLY Scryfall catalog fields (`name`, `type_line`, `mana_cost`,
// `oracle_text`, `keywords`, `card_faces`) and produces a validated native
// card-script definition (`{ name, oracleText, face }` or `{ faces }`)
// compatible with `server/card-scripts/compile.mjs` and
// `server/card-scripts/generated/merge.mjs`.
//
// FAIL-CLOSED INVARIANT: returns `null` unless EVERY non-reminder Oracle line
// on EVERY face parses cleanly AND passes `validateCardScriptDefinition`.

import { validateCardScriptDefinition } from '../../engine/card-script-validator.mjs'
import { getOracleProfileHash } from '../../card-rules/oracle-text-normalization.mjs'
import { isTransformingCard } from '../../faces/face-facts.mjs'
import { parseSpellManaCost } from './mana.mjs'
import { tryParseKeywordLine } from './keywords.mjs'
import { stripAbilityWord, tryParseStaticOrFactLine } from './statics.mjs'
import { compileEffectBlock, compileModalBlock } from './effects.mjs'
import { tryParseChapterAt, tryParseTriggerAt } from './triggers.mjs'
import { tryParseActivatedLine } from './activated.mjs'

const PERMANENT_TYPE_PATTERNS = [
  [/\bCreature\b/i, 'creature'],
  [/\bPlaneswalker\b/i, 'planeswalker'],
  [/\bBattle\b/i, 'battle'],
  [/\bEnchantment\b/i, 'enchantment'],
  [/\bArtifact\b/i, 'artifact'],
]

function detectPermanentType(typeLine) {
  for (const [re, type] of PERMANENT_TYPE_PATTERNS) {
    if (re.test(typeLine)) return type
  }
  return null
}

/**
 * Strip balanced parenthetical reminder text from Oracle text while preserving newlines.
 */
function stripReminderText(oracleText) {
  const raw = String(oracleText ?? '')
  let out = ''
  let depth = 0
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (ch === '(') {
      depth += 1
    } else if (ch === ')') {
      if (depth > 0) depth -= 1
    } else if (depth === 0) {
      out += ch
    }
  }
  return out
}

export function extractOracleLines(oracleText) {
  return stripReminderText(oracleText)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

const VALID_SPELL_CATALOG_KEYWORDS = new Set([
  'Cycling', 'Convoke', 'Storm', 'Cascade', 'Devoid', 'Delve', 'Improvise',
  'Undaunted', 'Split second', 'Assist', 'Gravestorm', 'Ripple', 'Bargain',
  'Miracle', 'Suspend', 'Splice', 'Awaken',
])

function normalizeSpellCatalogKeywords(list) {
  const out = []
  for (const kw of list) {
    const cap = kw.charAt(0).toUpperCase() + kw.slice(1)
    if (VALID_SPELL_CATALOG_KEYWORDS.has(cap) || /^(?:Basic land|[A-Z][a-z]+)cycling$/.test(cap)) {
      if (!out.includes(cap)) out.push(cap)
    }
  }
  return out
}

function compileFaceData(faceInput, { allowEmptyPermanentCost = false, isSecondFace = false } = {}) {
  const typeLine = String(faceInput?.type_line ?? '')
  if (!typeLine || /\bLand\b/i.test(typeLine) || /\bRoom\b/i.test(typeLine) || /\bToken\b/i.test(typeLine)) {
    return { face: null, reason: 'excluded-type', unparsed: [] }
  }

  const isInstant = /\bInstant\b/i.test(typeLine)
  const isSorcery = /\bSorcery\b/i.test(typeLine)
  const isInstantOrSorcery = (isInstant || isSorcery) && !(isInstant && isSorcery)
  const permanentType = isInstantOrSorcery ? null : detectPermanentType(typeLine)
  const isPermanent = permanentType !== null

  if (!isPermanent && !isInstantOrSorcery) {
    return { face: null, reason: 'unsupported-type', unparsed: [] }
  }

  const rawMana = String(faceInput?.mana_cost ?? '')
  let parsedMana
  if (rawMana.trim() === '' && allowEmptyPermanentCost && isPermanent) {
    parsedMana = { manaCost: { generic: 0 } }
  } else {
    parsedMana = parseSpellManaCost(rawMana, { allowNoManaCost: true })
  }
  if (!parsedMana) {
    return { face: null, reason: 'mana-cost', unparsed: [rawMana] }
  }

  const oracleText = String(faceInput?.oracle_text ?? '')
  const lines = extractOracleLines(oracleText)

  const ctx = {
    card: faceInput,
    cardName: String(faceInput?.name ?? ''),
    typeLine,
    isPermanent,
    isInstantOrSorcery,
    permanentType,
    isSecondFace,
    hasX: parsedMana.variableManaCost === true,
    permanentSpell: isPermanent ? { permanentType, ...parsedMana } : {},
    spellExtras: isInstantOrSorcery ? { ...parsedMana } : {},
    abilities: [],
    catalogKeywords: [],
    parseGrantedAbility: null,
  }

  // Helper for quoted granted abilities ("Enchanted creature has '{T}: ...'")
  ctx.parseGrantedAbility = (innerText) => {
    const innerCtx = {
      ...ctx,
      cardName: '',
      typeLine: 'Creature',
      isPermanent: true,
      isInstantOrSorcery: false,
      permanentType: 'creature',
      hasX: false,
      parseGrantedAbility: null,
    }
    const innerAct = tryParseActivatedLine(innerText, innerCtx)
    if (innerAct) return [innerAct]
    const innerTrig = tryParseTriggerAt([innerText], 0, innerCtx)
    if (innerTrig && innerTrig.consumed === 1) return innerTrig.abilities
    return null
  }

  const remainingLines = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (tryParseKeywordLine(line, ctx)) continue
    if (tryParseStaticOrFactLine(line, ctx)) continue
    if (isPermanent) {
      const chap = tryParseChapterAt(lines, i, ctx)
      if (chap) {
        ctx.abilities.push(...chap.abilities)
        i += chap.consumed - 1
        continue
      }
      const trig = tryParseTriggerAt(lines, i, ctx)
      if (trig) {
        ctx.abilities.push(...trig.abilities)
        i += trig.consumed - 1
        continue
      }
      const act = tryParseActivatedLine(line, ctx)
      if (act) {
        ctx.abilities.push(act)
        continue
      }
    }
    remainingLines.push(line)
  }

  if (isInstantOrSorcery) {
    if (remainingLines.length === 0) {
      return { face: null, reason: 'spell-empty', unparsed: lines }
    }
    const strippedSpellLines = remainingLines.map((l) => stripAbilityWord(l))
    let spellBody = null
    if (/^choose\s+/i.test(strippedSpellLines[0])) {
      spellBody = compileModalBlock(strippedSpellLines, ctx, { isSpell: true })
    } else {
      spellBody = compileEffectBlock(strippedSpellLines.join(' '), ctx)
    }
    if (!spellBody) {
      return { face: null, reason: 'unparsed-lines', unparsed: remainingLines }
    }
    const spellCatalogKws = normalizeSpellCatalogKeywords(ctx.catalogKeywords)
    const spellAbility = {
      kind: 'spell',
      ...ctx.spellExtras,
      ...(spellCatalogKws.length > 0 ? { catalogKeywords: spellCatalogKws } : {}),
      ...spellBody,
    }
    return { face: { abilities: [spellAbility] }, reason: null, unparsed: [] }
  }

  if (remainingLines.length > 0) {
    return { face: null, reason: 'unparsed-lines', unparsed: remainingLines }
  }
  if (/\bAura\b/i.test(typeLine) && ctx.permanentSpell.enchant === undefined) {
    return { face: null, reason: 'aura-missing-enchant', unparsed: [] }
  }
  return {
    face: { permanentSpell: ctx.permanentSpell, abilities: ctx.abilities },
    reason: null,
    unparsed: [],
  }
}

function compileTwoFaceCard(card, { collectDiagnostics = false, allowStoredLandBack = false } = {}) {
  const faces = card.card_faces
  if (!Array.isArray(faces) || faces.length !== 2) {
    return collectDiagnostics ? { definition: null, reason: 'multi-face', unparsed: [] } : null
  }
  const f0 = faces[0]
  const f1 = faces[1]
  const t0 = String(f0?.type_line ?? '')
  const t1 = String(f1?.type_line ?? '')
  if (/\bRoom\b/i.test(t0) || /\bLand\b/i.test(t0) || /\bBattle\b/i.test(t0)) {
    return collectDiagnostics ? { definition: null, reason: 'multi-face-excluded', unparsed: [] } : null
  }

  const isLandBack = /\bLand\b/i.test(t1) && !isTransformingCard(card)
  const isTransform = isTransformingCard(card)
  const isSplitOrSpellFace = !isTransform && !isLandBack && /\b(?:Instant|Sorcery)\b/i.test(t1)

  if (!isLandBack && !isTransform && !isSplitOrSpellFace) {
    return collectDiagnostics ? { definition: null, reason: 'multi-face-unsupported', unparsed: [] } : null
  }

  const res0 = compileFaceData(f0)
  if (!res0.face) {
    return collectDiagnostics ? { definition: null, reason: res0.reason, unparsed: res0.unparsed } : null
  }

  let face1
  if (isLandBack) {
    const landLines = extractOracleLines(f1?.oracle_text)
    if (landLines.length > 0 && !allowStoredLandBack) {
      return collectDiagnostics ? { definition: null, reason: 'land-back-uncompiled', unparsed: landLines } : null
    }
    face1 = { typeLine: 'Land', abilities: [] }
  } else {
    const res1 = compileFaceData(f1, { allowEmptyPermanentCost: isTransform, isSecondFace: true })
    if (!res1.face) {
      return collectDiagnostics ? { definition: null, reason: res1.reason, unparsed: res1.unparsed } : null
    }
    face1 = res1.face
  }

  const oracleText = `${f0?.oracle_text ?? ''}\n//\n${f1?.oracle_text ?? ''}`
  const validationFaces = [
    { name: f0?.name ?? '', oracleText: f0?.oracle_text ?? '', typeLine: t0, manaCost: f0?.mana_cost ?? '', ...res0.face },
    { name: f1?.name ?? '', oracleText: f1?.oracle_text ?? '', typeLine: isLandBack ? 'Land' : t1, manaCost: f1?.mana_cost ?? '', ...face1 },
  ]
  const error = validateCardScriptDefinition({
    name: card.name,
    oracleText,
    profile: getOracleProfileHash(card),
    faces: validationFaces,
  })
  if (error) {
    return collectDiagnostics ? { definition: null, reason: `validation:${error}`, unparsed: [] } : null
  }

  const candidate = { name: card.name, oracleText, faces: [res0.face, face1] }
  return collectDiagnostics ? { definition: candidate, reason: null, unparsed: [] } : candidate
}

function compileSingleFace(card, { collectDiagnostics = false, allowStoredLandBack = false } = {}) {
  if (Array.isArray(card?.card_faces) && card.card_faces.length > 0) {
    return compileTwoFaceCard(card, { collectDiagnostics, allowStoredLandBack })
  }

  const res = compileFaceData(card)
  if (!res.face) {
    return collectDiagnostics ? { definition: null, reason: res.reason, unparsed: res.unparsed } : null
  }

  const oracleText = String(card?.oracle_text ?? '')
  const candidate = { name: String(card.name), oracleText, face: res.face }
  const validationFace = {
    name: String(card.name),
    oracleText,
    typeLine: String(card.type_line ?? ''),
    manaCost: String(card.mana_cost ?? ''),
    ...res.face,
  }
  const error = validateCardScriptDefinition({
    name: String(card.name),
    oracleText,
    profile: getOracleProfileHash(card),
    faces: [validationFace],
  })
  if (error) {
    return collectDiagnostics ? { definition: null, reason: `validation:${error}`, unparsed: [] } : null
  }

  return collectDiagnostics ? { definition: candidate, reason: null, unparsed: [] } : candidate
}

/**
 * Compile a Scryfall catalog card cleanly from its Oracle text, or return null
 * if any line is not completely supported by the clean-room compiler.
 */
export function compileOracleCardDefinition(card, { allowStoredLandBack = false } = {}) {
  if (!card || card.isToken) return null
  return compileSingleFace(card, { collectDiagnostics: false, allowStoredLandBack })
}

/**
 * Diagnostic entry point for `scripts/cards/compiler-report.mjs`.
 */
export function diagnoseOracleCard(card, { allowStoredLandBack = false } = {}) {
  if (!card || card.isToken) return { definition: null, reason: 'token', unparsed: [] }
  return compileSingleFace(card, { collectDiagnostics: true, allowStoredLandBack })
}
