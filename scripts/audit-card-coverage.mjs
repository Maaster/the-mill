import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as cardRules from '../server/card-rules.mjs'
import { compileOracleCardDefinition } from '../server/card-scripts/oracle-compiler/index.mjs'
import { getBasicLandManaColor, getLandManaOptions } from '../server/rules-characteristics.mjs'
import { openReadOnlySqlite } from '../server/sqlite-compat.mjs'
import {
  formatCardCoverageCsv,
  getCatalogImportedAtDate,
  isTrackedLedgerCard,
  isVanillaCreatureCard,
  parseCardCoverageCsv,
} from './seed-card-coverage-ledger.mjs'

// The audit reads the definitions the game uses.
const derived = (read) => read
const getCardLandRulesDefinitions = derived(cardRules.getCardLandRulesDefinitions)
const getCardKeywordAbilitySummary = derived(cardRules.getCardKeywordAbilitySummary)
const getCardSpellDefinition = derived(cardRules.getCardSpellDefinition)
const isSupportedKeywordOnlyPermanent = derived(cardRules.isSupportedKeywordOnlyPermanent)

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_CATALOG_PATH = join(projectRoot, 'data', 'cards.sqlite')
const LEDGER_PATH = join(projectRoot, 'docs', 'card-coverage-ledger.csv')
const BASIC_LAND_MANA = new Map([
  ['Plains', { color: 'white', symbol: 'W' }],
  ['Island', { color: 'blue', symbol: 'U' }],
  ['Swamp', { color: 'black', symbol: 'B' }],
  ['Mountain', { color: 'red', symbol: 'R' }],
  ['Forest', { color: 'green', symbol: 'G' }],
  ['Wastes', { color: 'colorless', symbol: 'C' }],
])
function hasOracleText(text) {
  return typeof text === 'string' && text.trim().length > 0
}

function isThemeColorCatalogRow(card) {
  return card.type_line === 'Card'
    && /^\(Theme color: \{[WUBRG]\}\.\)$/.test(card.oracle_text ?? '')
}

function parseJson(value, column, cardName) {
  try {
    return JSON.parse(value)
  } catch (error) {
    throw new Error(`Card "${cardName}" has invalid ${column} JSON.`, { cause: error })
  }
}

function hasExplicitRuleDefinition(card) {
  return cardRules.getCardRuleDefinition(card)?.ruleOrigin === 'legacy'
}

function visitProgramObjects(value, onObject) {
  if (Array.isArray(value)) {
    for (const item of value) visitProgramObjects(item, onObject)
  } else if (value && typeof value === 'object') {
    onObject(value)
    for (const child of Object.values(value)) visitProgramObjects(child, onObject)
  }
}

function extractAuditInstructionTypes(effects) {
  const types = new Set()
  visitProgramObjects(effects, (node) => {
    if (typeof node.op !== 'string') return
    if (node.op === 'draw') types.add('drawCards')
    else if (node.op === 'inspectLibrary' && (node.mode === 'scry' || node.mode === 'surveil')) types.add(node.mode)
    else if (node.op === 'addCounters' && node.counterType === '+1/+1') types.add('addPlusOneCounters')
    else if (node.op === 'tap') types.add('tapPermanent')
    else types.add(node.op)
  })
  return [...types].sort()
}

function hasMatchingLocalTokens(effects, cardTokens) {
  const createdTokens = []
  visitProgramObjects(effects, (node) => {
    if (node.op === 'createTokens' && node.token && typeof node.token === 'object') {
      createdTokens.push(node.token)
    }
  })
  if (createdTokens.length === 0) return true
  if (!Array.isArray(cardTokens) || cardTokens.length === 0) return false
  return createdTokens.every((expected) => cardTokens.some((actual) => {
    if (!actual || actual.name !== expected.name) return false
    if (expected.power !== undefined && String(actual.power ?? '') !== String(expected.power)) return false
    if (expected.toughness !== undefined && String(actual.toughness ?? '') !== String(expected.toughness)) return false
    if (Array.isArray(expected.colors)) {
      const actualColors = Array.isArray(actual.colors) ? [...actual.colors].sort() : []
      const expectedColors = [...expected.colors].sort()
      if (JSON.stringify(actualColors) !== JSON.stringify(expectedColors)) return false
    }
    return true
  }))
}

export function assessBasicLand(card) {
  if (typeof card?.type_line !== 'string' || !hasOracleText(card.oracle_text)
    || (card.mana_cost !== '' && card.mana_cost !== null)
    || !Array.isArray(card.keywords) || card.keywords.length > 0
    || !Array.isArray(card.card_faces) || card.card_faces.length > 0
    || hasExplicitRuleDefinition(card)) return null

  const match = /^Basic(?: Snow)? Land\s+[—-]\s+(Plains|Island|Swamp|Mountain|Forest|Wastes)$/i
    .exec(card.type_line)
  if (!match) return null
  const landType = [...BASIC_LAND_MANA.keys()]
    .find((candidate) => candidate.toLocaleLowerCase('en') === match[1].toLocaleLowerCase('en'))
  const mana = landType ? BASIC_LAND_MANA.get(landType) : null
  if (!mana || getBasicLandManaColor(card) !== mana.color) return null
  if (card.oracle_text.trim() !== `({T}: Add {${mana.symbol}}.)`) return null

  return { category: 'basic-land', instructionTypes: [] }
}

export function assessSimpleLand(card) {
  if (assessBasicLand(card)
    || hasExplicitRuleDefinition(card)
    || !Array.isArray(card?.card_faces)) return null
  const definitions = getCardLandRulesDefinitions(card)
  if (definitions.some((definition) => !definition)) return null
  if (definitions.some((definition) =>
    definition.activatedAbilities?.some((ability) =>
      ability.kind === 'damageTarget' && ability.targetKind === 'any'))) return null
  const faceIndexes = definitions.map((_, index) => index)
  if (faceIndexes.some((index) => {
    const faceCard = card.card_faces.length > 0
      ? { ...card, isTransformed: index === 1, landRulesDefinitions: definitions }
      : { ...card, landRulesDefinitions: definitions }
    return getLandManaOptions(faceCard).length === 0
      && (definitions[index].activatedAbilities?.length ?? 0) === 0
      && !definitions[index].triggeredAbility
      && (definitions[index].triggeredAbilities?.length ?? 0) === 0
      && definitions[index].chooseBasicLandTypeOnEntry !== true
  })) return null
  return {
    category: 'simple-land',
    instructionTypes: [...new Set(definitions.flatMap((definition) => [
      ...(definition.activatedAbilities ?? [])
        .filter((ability) => ability.kind === 'createToken')
        .map(() => ({ type: 'createTokens' })),
      ...(definition.activatedAbilities ?? []).flatMap((ability) => ability.instructions ?? []),
      ...(definition.triggeredAbility?.instructions ?? []),
      ...(definition.triggeredAbilities ?? []).flatMap((ability) => ability.instructions ?? []),
    ].flatMap(instructionNames)))].sort(),
  }
}

// An instruction's type; for a compiled effect program, the primitives it uses.
function instructionNames(instruction) {
  if (instruction.type !== 'effectProgram') return [instruction.type]
  const ops = []
  const visit = (value) => {
    if (Array.isArray(value)) value.forEach(visit)
    else if (value && typeof value === 'object') {
      if (typeof value.op === 'string') ops.push(value.op)
      Object.values(value).forEach(visit)
    }
  }
  visit(instruction.program)
  return ops
}

function assessRusticClachan(card) {
  if (card?.name !== 'Rustic Clachan'
    || !hasExplicitRuleDefinition(card)
    || getCardLandRulesDefinitions(card).some((definition) => !definition)) return null
  const reinforce = getCardKeywordAbilitySummary(card)?.reinforce
  if (reinforce?.sourceZone !== 'hand'
    || reinforce.manaCost?.white !== 1
    || reinforce.manaCost?.generic !== 1) return null
  return { category: 'simple-land', instructionTypes: [] }
}

export function assessVanillaCreature(card) {
  if (!isVanillaCreatureCard(card)
    || typeof card.power !== 'string' || !card.power.trim()
    || !Number.isFinite(Number(card.power))
    || typeof card.toughness !== 'string' || !card.toughness.trim()
    || !Number.isFinite(Number(card.toughness))) return null

  if (!hasSimpleCreatureSpellDefinition(card)) return null

  return { category: 'vanilla-creature', instructionTypes: [] }
}

function hasSimpleCreatureSpellDefinition(card) {
  const spell = getCardSpellDefinition(card)
  const supportedSpellFields = new Set([
    'speed',
    'permanentType',
    'manaCost',
    'instructions',
    'phyrexianManaSymbols',
    'hybridManaSymbols',
    'variableManaCost',
    'ravenous',
    'fabricate',
    'modular',
    'backup',
    'riot',
    'devour',
    'morphCost',
    'amplify',
    'sunburst',
    'graft',
  ])
  const hasRavenousKeyword = Array.isArray(card?.keywords)
    && card.keywords.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'ravenous')
  const hasRavenousSpellPath = spell?.variableManaCost === true && spell?.ravenous === true
  if (!spell || spell.speed !== 'sorcery' || spell.permanentType !== 'creature'
    || !spell.manaCost || typeof spell.manaCost !== 'object' || Array.isArray(spell.manaCost)
    || !Array.isArray(spell.instructions) || spell.instructions.length > 0
    || hasRavenousKeyword !== hasRavenousSpellPath
    || Object.keys(spell).some((key) => !supportedSpellFields.has(key))) return false
  return true
}

export function assessKeywordOnlyCreature(card) {
  if (!isSupportedKeywordOnlyPermanent(card)
    || !/\bCreature\b/i.test(card.type_line)
    || typeof card.power !== 'string' || !card.power.trim()
    || !Number.isFinite(Number(card.power))
    || typeof card.toughness !== 'string' || !card.toughness.trim()
    || !Number.isFinite(Number(card.toughness))
    || !hasSimpleCreatureSpellDefinition(card)) return null

  return {
    category: 'keyword-only-creature',
    keywords: [...card.keywords].map((keyword) => keyword.toLocaleLowerCase('en')).sort(),
    instructionTypes: [],
  }
}

export function assessCompiledOracleCard(card) {
  if (typeof card?.name !== 'string' || typeof card?.type_line !== 'string'
    || /\bToken\b/i.test(card.type_line)
    || hasExplicitRuleDefinition(card)) return null

  const compiled = compileOracleCardDefinition(card)
  if (!compiled) return null
  const faces = compiled.faces ?? (compiled.face ? [compiled.face] : [])
  const effects = faces.flatMap((face) => (face.abilities ?? []).flatMap((ability) => ability.effect ?? []))
  if (!hasMatchingLocalTokens(effects, card.tokens)) return null

  return {
    category: 'compiled-oracle-card',
    instructionTypes: extractAuditInstructionTypes(effects),
  }
}

export function assessKeywordOnlyPermanent(card) {
  if (typeof card?.name !== 'string' || typeof card?.type_line !== 'string'
    || !hasOracleText(card?.oracle_text)
    || !isSupportedKeywordOnlyPermanent(card)
    || hasExplicitRuleDefinition(card)) return null

  const keywords = card.keywords.map((keyword) =>
    typeof keyword === 'string' ? keyword.toLocaleLowerCase('en') : '')
  if (getCardSpellDefinition(card)) return null

  return { category: 'keyword-only-permanent', keywords: [...keywords].sort() }
}

export function assessSupportedCard(card) {
  return assessBasicLand(card)
    ?? assessSimpleLand(card)
    ?? assessRusticClachan(card)
    ?? assessVanillaCreature(card)
    ?? assessKeywordOnlyCreature(card)
}

function queryAllRows(database, sql) {
  const statement = database.prepare(sql)
  if (typeof statement.all === 'function') {
    return statement.all()
  }
  const rows = []
  try {
    while (statement.step()) {
      rows.push(statement.getAsObject())
    }
    return rows
  } finally {
    statement.free()
  }
}

function readCatalogCards(database) {
  const tokenRows = queryAllRows(database, `
    SELECT id, name, type_line, scryfall_uri, power, toughness, colors
    FROM cards
    WHERE type_line LIKE '%Token%' OR type_line LIKE '%Emblem%'
  `)
  const tokenCards = new Map()
  for (const row of tokenRows) {
    const token = {
      ...row,
      colors: parseJson(row.colors, 'token colors', row.name),
    }
    tokenCards.set(token.id, token)
  }
  const importedAtDate = getCatalogImportedAtDate(database)
  const rows = queryAllRows(database, `
    SELECT id, name, type_line, scryfall_uri, mana_cost, keywords, keyword_values,
      keyword_costs, oracle_text, card_faces, power, toughness, all_parts, produced_mana, legalities, released_at
    FROM cards
    ORDER BY name, id
  `)
  const cards = []

  for (const row of rows) {
    const legalities = parseJson(row.legalities, 'legalities', row.name)
    if (!legalities || typeof legalities !== 'object' || Array.isArray(legalities)
      || typeof legalities.commander !== 'string') {
      throw new Error(`Card "${row.name}" has no Commander legality data; refresh the card catalog.`)
    }
    const spoilerContext = importedAtDate
      ? { typeLine: row.type_line, releasedAt: row.released_at, importedAtDate }
      : null
    if (!isTrackedLedgerCard(row.name, legalities.commander, spoilerContext)) continue
    const card = {
      ...row,
      keywords: parseJson(row.keywords, 'keywords', row.name),
      keywordValues: parseJson(row.keyword_values, 'keyword values', row.name),
      keywordCosts: parseJson(row.keyword_costs, 'keyword costs', row.name),
      card_faces: parseJson(row.card_faces, 'face data', row.name),
      produced_mana: parseJson(row.produced_mana, 'produced mana', row.name),
      tokens: parseJson(row.all_parts, 'related card data', row.name)
        .filter((part) => part.component === 'token' || /^Emblem(?:\s|$)/i.test(part.type_line ?? ''))
        .map((part) => tokenCards.get(part.id) ?? part),
    }
    if (!Array.isArray(card.card_faces)) throw new Error(`Card "${card.name}" has invalid face data.`)
    if (hasOracleText(card.oracle_text)
      || card.card_faces.some((face) => hasOracleText(face.oracle_text))
      || isVanillaCreatureCard(card)) {
      cards.push(card)
    }
  }
  return cards
}

export function auditCardCoverageRows(ledgerRows, cards) {
  const printingsByName = new Map()
  for (const card of cards) {
    let entry = printingsByName.get(card.name)
    if (!entry) {
      entry = {
        count: 0,
        nonTokenCount: 0,
        allSupported: true,
        allKeywordOnlyPartial: true,
        categories: new Set(),
        keywords: new Set(),
        instructionTypes: new Set(),
      }
      printingsByName.set(card.name, entry)
    }
    entry.count += 1
    if (/\bToken\b/i.test(card.type_line ?? '') || isThemeColorCatalogRow(card)) continue
    entry.nonTokenCount += 1

    const assessment = assessSupportedCard(card)
    const partialAssessment = assessment ? null : assessKeywordOnlyPermanent(card)
    if (!assessment) {
      entry.allSupported = false
      if (!partialAssessment) entry.allKeywordOnlyPartial = false
    } else {
      entry.allKeywordOnlyPartial = false
      entry.categories.add(assessment.category)
      for (const instructionType of assessment.instructionTypes) entry.instructionTypes.add(instructionType)
      for (const keyword of assessment.keywords ?? []) entry.keywords.add(keyword)
    }
    if (partialAssessment) {
      entry.categories.add(partialAssessment.category)
      for (const keyword of partialAssessment.keywords) entry.keywords.add(keyword)
    }
  }

  const ledgerNames = new Set()
  let newlyFull = 0
  let promotedPartial = 0
  let newlyPartial = 0
  for (const row of ledgerRows) {
    if (ledgerNames.has(row.card_name)) throw new Error(`Duplicate ledger entry for "${row.card_name}".`)
    ledgerNames.add(row.card_name)
    const entry = printingsByName.get(row.card_name)
    if (!entry || entry.count !== Number(row.printings)) {
      throw new Error(`Ledger/catalog printing count mismatch for "${row.card_name}".`)
    }
    if (entry.nonTokenCount === 0) continue
    const isAuditedKeywordPartial = row.coverage_status === 'partial' && !String(row.exclusion_reason ?? '').trim()
    if (row.coverage_status !== 'unassessed' && !isAuditedKeywordPartial) continue

    if (!entry.allSupported && entry.allKeywordOnlyPartial) {
      if (row.coverage_status === 'unassessed') {
        row.coverage_status = 'partial'
        row.test_evidence = 'tests/combat-rules.test.ts; tests/rules-engine-01.test.ts'
        newlyPartial += 1
      }
      continue
    }
    if (!entry.allSupported) continue

    if (row.coverage_status === 'partial') promotedPartial += 1
    row.coverage_status = 'full'
    const tests = []
    if (entry.categories.has('basic-land')) {
      tests.push('tests/rules-engine-01.test.ts')
    }
    if (entry.categories.has('simple-land')) {
      tests.push('tests/rules-engine-01.test.ts', 'tests/card-coverage-ledger.test.ts')
      if (entry.instructionTypes.has('createTokens')) {
        tests.push('tests/activated-land-token-and-utility-cohort.test.ts')
      }
    }
    if (entry.categories.has('vanilla-creature')) {
      tests.push('tests/rules-engine-01.test.ts')
    }
    if (entry.categories.has('keyword-only-creature')) {
      tests.push('tests/combat-rules.test.ts', 'tests/rules-engine-01.test.ts')
      if (entry.keywords.has('modular') || entry.keywords.has('cumulative upkeep')) {
        tests.push('tests/counter-keywords-01.test.ts')
      }
    }
    row.test_evidence = [...new Set(tests)].join('; ')
    newlyFull += 1
  }

  if (ledgerNames.size !== printingsByName.size) {
    throw new Error('The ledger and catalog contain different tracked card-name universes.')
  }
  return {
    catalogNamesChecked: printingsByName.size,
    newlyFull,
    promotedPartial,
    newlyPartial,
    full: ledgerRows.filter((row) => row.coverage_status === 'full').length,
    partial: ledgerRows.filter((row) => row.coverage_status === 'partial').length,
    unsupported: ledgerRows.filter((row) => row.coverage_status === 'unsupported').length,
    unassessed: ledgerRows.filter((row) => row.coverage_status === 'unassessed').length,
  }
}

export async function auditCardCoverage(
  catalogPath = process.env.CARD_DATABASE_PATH ?? DEFAULT_CATALOG_PATH,
  ledgerPath = LEDGER_PATH,
  { write = false } = {},
) {
  if (!existsSync(ledgerPath)) throw new Error(`Coverage ledger does not exist: ${ledgerPath}`)
  const ledgerRows = parseCardCoverageCsv(readFileSync(ledgerPath, 'utf8'))
  const database = await openReadOnlySqlite(catalogPath)
  try {
    const summary = auditCardCoverageRows(ledgerRows, readCatalogCards(database))
    if (write) {
      writeFileSync(ledgerPath, formatCardCoverageCsv(ledgerRows), { encoding: 'utf8' })
    }
    const modeLabel = write ? 'wrote' : 'checked (read-only; pass --write to update ledger)'
    console.log(
      `Checked ${summary.catalogNamesChecked} card names [${modeLabel}]; ${summary.newlyFull} newly full and `
      + `${summary.newlyPartial} newly partial (${summary.promotedPartial} promoted from partial; `
      + `${summary.full} full, ${summary.partial} partial, `
      + `${summary.unsupported} unsupported, ${summary.unassessed} still unassessed).`,
    )
    return summary
  } finally {
    database.close()
  }
}

export function parseAuditArgs(argv = process.argv.slice(2)) {
  let write = false
  let help = false
  for (const arg of argv) {
    if (arg === '--write') write = true
    else if (arg === '--check') write = false
    else if (arg === '--help' || arg === '-h') help = true
    else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`)
  }
  return { write, help }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { write, help } = parseAuditArgs(process.argv.slice(2))
    if (help) {
      console.log(`Usage: node scripts/audit-card-coverage.mjs [--check | --write]
  --check  (default) Read-only audit; does not mutate docs/card-coverage-ledger.csv
  --write  Persist audited status updates to docs/card-coverage-ledger.csv`)
    } else {
      await auditCardCoverage(undefined, undefined, { write })
    }
  } catch (err) {
    console.error(err.message)
    process.exit(1)
  }
}
