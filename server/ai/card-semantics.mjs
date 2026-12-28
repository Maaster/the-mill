// Compiled native card-script & activated-ability semantic introspection for AI
// candidate generation, heuristic scoring, and decision responding.
// Walks stored unified/surface AST programs with WeakMap + LRU caching, and
// falls back cleanly to serialized `rulesSpell` / `oracle_text` cues for
// synthetic unit-test mock cards that have no catalog entry.

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  getCardPower, getCardToughness, hasKeyword,
  isArtifact, isCreature, isEnchantment, isLand, isPlaneswalker,
} from './ai-card-helpers.mjs'
import { storedSurfaces } from '../card-rules/surfaces.mjs'
import { shardOf } from '../card-scripts/generated/index.mjs'
import { normalizeActivated, normalizeSpell, surfacesFromDefinition } from '../engine/card-definition.mjs'

const GENERATED_DATA_DIR = import.meta.url.startsWith('file:')
  ? join(dirname(fileURLToPath(import.meta.url)), '..', 'card-scripts', 'generated', 'data')
  : join(process.cwd(), 'server', 'card-scripts', 'generated', 'data')

const MAX_LRU_SIZE = 2048
const cardWeakCache = new WeakMap()
const cardLruCache = new Map()
const abilityWeakCache = new WeakMap()
const nameOnlyShardCache = new Map()

const UTILITY_TOKEN_NAMES = new Set(['Treasure', 'Clue', 'Food', 'Blood', 'Map', 'Powerstone', 'Gold', 'Junk', 'Shard'])
const RAMP_TOKEN_NAMES = new Set(['Treasure', 'Powerstone', 'Gold'])
const DRAW_TOKEN_NAMES = new Set(['Clue'])
const PROTECTION_KEYWORDS = new Set(['indestructible', 'hexproof', 'shroud', 'protection', 'ward'])

const EXILE_PERM_OPS = new Set(['exilePermanent', 'exileUntilSourceLeaves', 'exileUntilOpponentBecomesMonarch', 'exile'])
const COUNTER_STACK_OPS = new Set(['counter', 'counterSpell', 'exileSpellFromStack', 'returnSpellToHand', 'putSpellIntoLibrary', 'sweepStack', 'counterSpellsByBoundNames'])
const MOVE_ZONE_OPS = new Set(['move', 'returnToHand', 'moveZone'])
const GAIN_CONTROL_OPS = new Set(['gainControl', 'gainControlUntilEndOfTurn', 'gainControlWhileSource', 'exchangeControl'])
const ADD_MANA_OR_LAND_OPS = new Set(['addMana', 'playLibraryLand', 'playExiledLand'])
const RECURSION_OPS = new Set([
  'returnCreatureFromGraveyard', 'returnPermanentFromGraveyard', 'returnFromGraveyardToBattlefield',
  'returnGraveyardCardToHand', 'moveGraveyardCard', 'moveGraveyardCardToHand', 'moveChosenGraveyardCard',
  'returnBoundGraveyardCardsToHand', 'grantGraveyardCast', 'grantFlashback', 'auraFromGraveyardAttached', 'createGraveyardCopyToken',
])
const CREATE_TOKEN_OPS = new Set(['createTokens', 'createToken', 'createAttachedToken', 'createTokenCopy', 'createCardCopyToken', 'spendSourceCountersForTokens'])
const COUNTER_CHANGE_OPS = new Set(['addCounters', 'putCounters', 'doubleCounters', 'proliferate'])
const PROTECTION_OPS = new Set(['regenerate', 'preventDamage', 'preventAllDamage', 'preventDamageThisTurn', 'protectPlayerFromEverything', 'phaseOut', 'blink', 'addDamageReplacement'])
const REMOVAL_DESTINATIONS = new Set(['hand', 'library', 'libraryTop', 'libraryBottom', 'graveyard', 'exile'])

function lruGet(key) {
  if (!cardLruCache.has(key)) return undefined
  const value = cardLruCache.get(key)
  cardLruCache.delete(key)
  cardLruCache.set(key, value)
  return value
}

function lruSet(key, value) {
  if (cardLruCache.has(key)) cardLruCache.delete(key)
  else if (cardLruCache.size >= MAX_LRU_SIZE) {
    const oldest = cardLruCache.keys().next().value
    if (oldest !== undefined) cardLruCache.delete(oldest)
  }
  cardLruCache.set(key, value)
}

function lookupSurfacesByNameFallback(name) {
  if (typeof name !== 'string' || name.length === 0) return null
  const key = shardOf(name)
  let byName = nameOnlyShardCache.get(key)
  if (!byName) {
    byName = new Map()
    const shardPath = join(GENERATED_DATA_DIR, `${key}.json`)
    if (existsSync(shardPath)) {
      const raw = JSON.parse(readFileSync(shardPath, 'utf8'))
      for (const [entryKey, def] of Object.entries(raw)) {
        const nulIdx = entryKey.indexOf('\0')
        const cardName = nulIdx >= 0 ? entryKey.slice(0, nulIdx) : entryKey
        if (!byName.has(cardName)) byName.set(cardName, def)
      }
    }
    nameOnlyShardCache.set(key, byName)
  }
  const found = byName.get(name)
  return found ? surfacesFromDefinition(found) : null
}

function resolveCompiledSurfaces(card) {
  if (!card || typeof card !== 'object') return null
  const direct = storedSurfaces(card)
  if (direct && direct.empty !== true) return direct
  if (typeof card.name === 'string' && card.name.length > 0) {
    const byName = lookupSurfacesByNameFallback(card.name)
    if (byName && byName.empty !== true) return byName
  }
  return null
}

function createEmptyAccumulator() {
  return {
    ops: new Set(),
    isBoardWipe: false, isSpotRemoval: false, isCounterspell: false, isCombatTrick: false,
    isRamp: false, isCardDraw: false, isTutor: false, isRecursion: false,
    isSacOutlet: false, isProtection: false, isThreat: false, isBurnOrDrain: false,
    affectsOwnBoard: false, affectsOpponentsOnly: false,
    hasOpponentHostileEffect: false, hasSelfBeneficialEffect: false,
    drawAmount: 0, damageAmount: 0, tokenCount: 0, manaProduced: 0,
  }
}

function inspectMassObjectsScope(allFilter, acc, isHostileOp) {
  if (!allFilter || typeof allFilter !== 'object') {
    if (isHostileOp) acc.affectsOwnBoard = true
    return
  }
  const ctrl = allFilter.controller
  if (ctrl === 'opponents' || ctrl === 'opponent' || allFilter.notController === 'you') {
    acc.affectsOpponentsOnly = true
  } else if (isHostileOp) {
    acc.affectsOwnBoard = true
  }
}

const numericEstimate = (val, fallback = 1) => (typeof val === 'number' && Number.isFinite(val) ? val : fallback)

function walkProgramNode(node, ctx, acc) {
  if (!node) return
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) walkProgramNode(node[i], ctx, acc)
    return
  }
  if (typeof node !== 'object') return
  if (typeof node.op === 'string') {
    acc.ops.add(node.op)
    classifyStepOp(node.op, node, ctx, acc)
  }
  for (const branchKey of ['program', 'then', 'else', 'steps', 'body', 'branches', 'cases', 'ifTrue', 'ifFalse']) {
    if (node[branchKey]) walkProgramNode(node[branchKey], ctx, acc)
  }
  if (Array.isArray(node.modes)) {
    for (const m of node.modes) {
      if (m?.instructions) walkInstructions(m.instructions, ctx, acc)
      if (m?.program) walkProgramNode(m.program, ctx, acc)
    }
  }
}

function classifyStepOp(op, step, ctx, acc) {
  const isMass = Boolean(step.objects && typeof step.objects === 'object' && step.objects.all !== undefined)
  const isSelfSource = step.objects?.source === true || step.card === 'sourceCard'

  if (op === 'destroy' || EXILE_PERM_OPS.has(op)) {
    if (op !== 'destroy' && isSelfSource) return
    acc.hasOpponentHostileEffect = true
    if (isMass) {
      acc.isBoardWipe = true
      inspectMassObjectsScope(step.objects.all, acc, true)
    } else if (!isSelfSource) {
      acc.isSpotRemoval = true
    }
    return
  }
  if (COUNTER_STACK_OPS.has(op)) {
    acc.isCounterspell = true
    acc.hasOpponentHostileEffect = true
    acc.affectsOpponentsOnly = true
    return
  }
  if (op === 'dealDamage' || op === 'fight') {
    acc.damageAmount = Math.max(acc.damageAmount, numericEstimate(step.amount, 3))
    acc.hasOpponentHostileEffect = true
    if (isMass) {
      acc.isBoardWipe = true
      inspectMassObjectsScope(step.objects.all, acc, true)
    } else if (op === 'fight' || step.targetCardId !== undefined || ctx.targetsPermanent) {
      acc.isSpotRemoval = true
    } else {
      acc.isBurnOrDrain = true
    }
    return
  }
  if (MOVE_ZONE_OPS.has(op)) {
    const dest = step.to ?? (op === 'returnToHand' ? 'hand' : '')
    if (!isSelfSource && REMOVAL_DESTINATIONS.has(dest)) {
      if (isMass) {
        acc.isBoardWipe = true
        acc.hasOpponentHostileEffect = true
        inspectMassObjectsScope(step.objects.all, acc, true)
      } else if (ctx.hasDeclaredTarget || step.objects?.card) {
        acc.isSpotRemoval = true
        acc.hasOpponentHostileEffect = true
      }
    }
    return
  }
  if (op === 'sacrifice') {
    const players = step.players ?? step.player
    if (players === 'eachPlayer' || players === 'all') {
      acc.isBoardWipe = true
      acc.affectsOwnBoard = true
      acc.hasOpponentHostileEffect = true
    } else if (players && players !== 'you' && players !== 'controller') {
      acc.isSpotRemoval = true
      acc.hasOpponentHostileEffect = true
      acc.affectsOpponentsOnly = true
    }
    return
  }
  if (GAIN_CONTROL_OPS.has(op)) {
    acc.isSpotRemoval = true
    acc.hasOpponentHostileEffect = true
    acc.affectsOpponentsOnly = true
    return
  }
  if (op === 'modify' || op === 'modifyPt') {
    const effect = step.effect ?? step
    const operation = effect.operation ?? step
    const p = typeof operation.power === 'number' ? operation.power : 0
    const t = typeof operation.toughness === 'number' ? operation.toughness : 0
    if (t < 0) {
      acc.hasOpponentHostileEffect = true
      if (isMass || (effect.filter && !effect.targetCardId && !ctx.hasDeclaredTarget)) {
        acc.isBoardWipe = true
        inspectMassObjectsScope(effect.filter ?? step.objects?.all, acc, true)
      } else {
        acc.isSpotRemoval = true
      }
    } else if (p > 0 || t > 0) {
      acc.hasSelfBeneficialEffect = true
      if (ctx.isInstantSpeed && !ctx.isPermanentCard) acc.isCombatTrick = true
    }
    const grantedKws = [
      ...(typeof operation.keyword === 'string' ? [operation.keyword] : []),
      ...(Array.isArray(operation.keywords) ? operation.keywords : []),
    ]
    if (grantedKws.some((kw) => typeof kw === 'string' && PROTECTION_KEYWORDS.has(kw.toLowerCase()))) {
      acc.isProtection = true
      acc.hasSelfBeneficialEffect = true
      if (ctx.isInstantSpeed && !ctx.isPermanentCard) acc.isCombatTrick = true
    }
    return
  }
  if (op === 'draw' || op === 'exileTopForPlay') {
    const players = step.players ?? step.player
    if (op === 'exileTopForPlay' || !players || players === 'you' || players === 'controller' || players === 'eachPlayer') {
      acc.isCardDraw = true
      acc.hasSelfBeneficialEffect = true
      acc.drawAmount += Math.max(1, numericEstimate(step.amount ?? step.count, 1))
    }
    return
  }
  if (op === 'searchLibrary') {
    const spec = step.spec ?? step
    const searchKind = String(spec.searchKind ?? '').toLowerCase()
    const searchVal = String(spec.searchValue ?? '')
    const isLandSearch = searchKind.includes('land') || (/\bLand\b/i.test(searchVal) && !/\bnonland\b/i.test(searchVal))
    if (isLandSearch) acc.isRamp = true
    else acc.isTutor = true
    acc.hasSelfBeneficialEffect = true
    return
  }
  if (ADD_MANA_OR_LAND_OPS.has(op)) {
    if (!ctx.isLandCard) {
      acc.isRamp = true
      acc.hasSelfBeneficialEffect = true
      acc.manaProduced = Math.max(acc.manaProduced, numericEstimate(step.amount, 1))
    }
    return
  }
  if (RECURSION_OPS.has(op)) {
    acc.isRecursion = true
    acc.hasSelfBeneficialEffect = true
    return
  }
  if (CREATE_TOKEN_OPS.has(op)) {
    const tokenName = step.token?.name ?? step.tokenName ?? ''
    const count = Math.max(1, numericEstimate(step.count ?? step.amount, 1))
    acc.hasSelfBeneficialEffect = true
    if (RAMP_TOKEN_NAMES.has(tokenName)) acc.isRamp = true
    else if (DRAW_TOKEN_NAMES.has(tokenName)) acc.isCardDraw = true
    else if (!UTILITY_TOKEN_NAMES.has(tokenName)) {
      acc.isThreat = true
      acc.tokenCount += count
    }
    return
  }
  if (COUNTER_CHANGE_OPS.has(op)) {
    if (String(step.counterType ?? '+1/+1') === '-1/-1') {
      acc.hasOpponentHostileEffect = true
      if (isMass) acc.isBoardWipe = true
      else acc.isSpotRemoval = true
    } else {
      acc.hasSelfBeneficialEffect = true
    }
    return
  }
  if (PROTECTION_OPS.has(op)) {
    acc.isProtection = true
    acc.hasSelfBeneficialEffect = true
    return
  }
  if (op === 'loseLife') {
    const players = step.players ?? step.player
    if (players && players !== 'you' && players !== 'controller') {
      acc.isBurnOrDrain = true
      acc.hasOpponentHostileEffect = true
    }
  } else if (op === 'gainLife') {
    acc.hasSelfBeneficialEffect = true
  }
}

function walkInstructions(instructions, baseCtx, acc) {
  if (!Array.isArray(instructions)) return
  for (const inst of instructions) {
    if (!inst || typeof inst !== 'object') continue
    const targets = Array.isArray(inst.targets) ? inst.targets : []
    const hasInstTarget = targets.length > 0 || inst.targetCardId !== undefined || inst.stackObjectId !== undefined || baseCtx.hasDeclaredTarget
    const targetsPermanent = baseCtx.targetsPermanent || inst.targetCardId !== undefined
      || targets.some((t) => t?.cardId !== undefined || t?.requireCreature || t?.requirePermanent)
    const instCtx = { ...baseCtx, hasDeclaredTarget: hasInstTarget, targetsPermanent }

    if (inst.mana && !baseCtx.isLandCard) {
      acc.isRamp = true
      acc.hasSelfBeneficialEffect = true
      acc.manaProduced = Math.max(acc.manaProduced, numericEstimate(inst.mana.amount, 1))
    }
    if (inst.effect?.operation) classifyStepOp('modify', inst, instCtx, acc)
    if (inst.clause === 'searchLibraryForCard') {
      acc.isRamp = true
      acc.hasSelfBeneficialEffect = true
    }
    if (inst.program) walkProgramNode(inst.program, instCtx, acc)
  }
}

function inspectActivatedAbilityInto(rawAbility, baseCtx, acc) {
  if (!rawAbility || typeof rawAbility !== 'object') return
  const norm = normalizeActivated(rawAbility)
  const cost = norm.cost ?? {}
  const mana = norm.mana ?? {}
  const addPerm = cost.additionalPermanent ?? rawAbility.additionalPermanentCost
  const sacrificesOther = (addPerm?.action === 'sacrifice' && cost.sacrificeSource !== true)
    || cost.sacrificeCreature === true || cost.sacrificeArtifact === true || cost.sacrificeNonlandPermanent === true
    || (Array.isArray(cost.parts) && cost.parts.some((p) => p?.sacrifice) && cost.sacrificeSource !== true)
  if (sacrificesOther && (cost.tap !== true || !baseCtx.isLandCard)) {
    acc.isSacOutlet = true
    if (cost.tap !== true) acc.hasSelfBeneficialEffect = true
  }
  if ((mana.ability === true || rawAbility.manaAbility === true) && !baseCtx.isLandCard) {
    acc.isRamp = true
    acc.hasSelfBeneficialEffect = true
    acc.manaProduced = Math.max(acc.manaProduced, 1)
  }
  const targetKind = norm.target?.kind ?? norm.target?.filter ?? rawAbility.targetKind ?? rawAbility.targetFilter
  walkInstructions(norm.effect ?? rawAbility.instructions, {
    ...baseCtx,
    hasDeclaredTarget: Boolean(targetKind),
    targetsPermanent: Boolean(targetKind && targetKind !== 'player' && targetKind !== 'stackObject'),
  }, acc)
}

function applyFallbackTextAndSummaryCues(card, acc, baseCtx) {
  const rs = card?.rulesSpell
  if (rs && (rs.targetKind ?? rs.target?.kind) === 'spell') {
    acc.isCounterspell = true
    acc.hasOpponentHostileEffect = true
    acc.affectsOpponentsOnly = true
  }
  if (!baseCtx.isLandCard && ((card?.landManaAbilityOptions?.length ?? 0) > 0 || (card?.landManaOptions?.length ?? 0) > 0)) {
    acc.isRamp = true
    acc.hasSelfBeneficialEffect = true
    acc.manaProduced = Math.max(acc.manaProduced, 1)
  }
  const rawText = [
    card?.oracle_text ?? '',
    ...(Array.isArray(card?.card_faces) ? card.card_faces.map((f) => f?.oracle_text ?? '') : []),
  ].join('\n')
  if (!rawText) return

  if (/\b(?:destroy|exile|return)\s+all\s+(?:nonland\s+)?(?:creatures|permanents|artifacts|enchantments)\b/i.test(rawText)
    || /\ball\s+creatures\s+get\s+-\d+\/-\d+/i.test(rawText)
    || /\bdeals?\s+(?:\d+|X)\s+damage\s+to\s+each\s+creature\b/i.test(rawText)) {
    acc.isBoardWipe = true
    acc.hasOpponentHostileEffect = true
    if (/\byou\s+don't\s+control\b|\ban\s+opponent\s+controls\b/i.test(rawText)) acc.affectsOpponentsOnly = true
    else acc.affectsOwnBoard = true
  }
  if (/\bcounter\s+target\s+(?:[a-z]+\s+)*spell\b/i.test(rawText)) {
    acc.isCounterspell = true
    acc.hasOpponentHostileEffect = true
    acc.affectsOpponentsOnly = true
  }
  if (!acc.isBoardWipe && (
    /\b(?:destroy|exile)\s+target\s+(?:[a-z]+\s+)*(?:creature|permanent|artifact|enchantment|planeswalker)\b/i.test(rawText)
    || /\bdeals?\s+(?:\d+|X)\s+damage\s+to\s+(?:any\s+target|target\s+creature|target\s+planeswalker)\b/i.test(rawText)
    || /\btarget\s+creature\s+gets\s+-\d+\/-\d+/i.test(rawText)
    || /\breturn\s+target\s+(?:[a-z]+\s+)*(?:creature|nonland\s+permanent|permanent)\s+.*to\s+its\s+owner's\s+hand\b/i.test(rawText)
  )) {
    acc.isSpotRemoval = true
    acc.hasOpponentHostileEffect = true
  }
  if (baseCtx.isInstantSpeed && !baseCtx.isPermanentCard && /\btarget\s+creature\s+(?:you\s+control\s+)?gets\s+\+\d+\/\+\d+/i.test(rawText)) {
    acc.isCombatTrick = true
    acc.hasSelfBeneficialEffect = true
  }
  if (!baseCtx.isLandCard && (
    /\badd\s+\{[WUBRGC]\}/i.test(rawText) || /\badd\s+(?:one|two|three)\s+mana\b/i.test(rawText)
    || /\bsearch\s+your\s+library\s+for\s+(?:a|up\s+to\s+\w+)\s+(?:basic\s+)?(?:land|Plains|Island|Swamp|Mountain|Forest)\b/i.test(rawText)
  )) {
    acc.isRamp = true
    acc.hasSelfBeneficialEffect = true
  }
  if (/\bdraw\s+(?:a|two|three|four|\d+|X)\s+cards?\b/i.test(rawText)) {
    acc.isCardDraw = true
    acc.hasSelfBeneficialEffect = true
  }
  if (!acc.isRamp && /\bsearch\s+your\s+library\s+for\s+a\s+card\b/i.test(rawText)) {
    acc.isTutor = true
    acc.hasSelfBeneficialEffect = true
  }
  if (/\breturn\s+target\s+.*card\s+from\s+your\s+graveyard\s+to\s+(?:the\s+battlefield|your\s+hand)\b/i.test(rawText)) {
    acc.isRecursion = true
    acc.hasSelfBeneficialEffect = true
  }
  if (baseCtx.isPermanentCard && /\bsacrifice\s+(?:a|another)\s+(?:creature|artifact|permanent)\s*:/i.test(rawText)) {
    acc.isSacOutlet = true
    acc.hasSelfBeneficialEffect = true
  }
  if (/\bgains?\s+(?:indestructible|hexproof|protection)\b/i.test(rawText)) {
    acc.isProtection = true
    acc.hasSelfBeneficialEffect = true
  }
}

function finalizeSemantics(card, acc, { hasCompiledScript = false, isPermanentCard = false, isLandCard = false, modeSemantics = null } = {}) {
  if (isPermanentCard && !isLandCard) {
    if (isPlaneswalker(card)) acc.isThreat = true
    else if (isCreature(card)) {
      const power = getCardPower(card)
      const toughness = getCardToughness(card)
      const cmc = Number(card?.cmc ?? 0)
      if (power >= 3 || cmc >= 4 || power + toughness >= 6
        || (hasKeyword(card, 'Flying') && power >= 2) || (hasKeyword(card, 'Deathtouch') && power >= 2)) {
        acc.isThreat = true
      }
    }
  }

  const roles = []
  if (acc.isBoardWipe) roles.push('boardWipe')
  if (acc.isCounterspell) roles.push('counterspell')
  if (acc.isSpotRemoval) roles.push('spotRemoval')
  if (acc.isCombatTrick) roles.push('combatTrick')
  if (acc.isSacOutlet) roles.push('sacOutlet')
  if (acc.isTutor) roles.push('tutor')
  if (acc.isRamp) roles.push('ramp')
  if (acc.isCardDraw) roles.push('cardDraw')
  if (acc.isRecursion) roles.push('recursion')
  if (acc.isProtection) roles.push('protection')
  if (acc.isThreat) roles.push('threat')
  if (acc.isBurnOrDrain && roles.length === 0) roles.push('burn')
  if (isLandCard && roles.length === 0) roles.push('land')
  if (roles.length === 0) roles.push('utility')

  let polarity = 'neutral'
  if (acc.isCounterspell || acc.isSpotRemoval || acc.isBoardWipe || acc.isBurnOrDrain) {
    polarity = (acc.hasSelfBeneficialEffect && !acc.hasOpponentHostileEffect) ? 'beneficial' : 'hostile'
  } else if (acc.hasSelfBeneficialEffect || acc.isCombatTrick || acc.isRamp || acc.isCardDraw
    || acc.isTutor || acc.isRecursion || acc.isProtection || acc.isSacOutlet || acc.isThreat) {
    polarity = 'beneficial'
  }

  let impact = 1.5
  if (acc.isBoardWipe) impact = Math.max(impact, acc.affectsOpponentsOnly ? 9.0 : 8.0)
  if (acc.isCounterspell) impact = Math.max(impact, 6.5)
  if (acc.isTutor) impact = Math.max(impact, 7.0)
  if (acc.isSpotRemoval) impact = Math.max(impact, 5.5)
  if (acc.isRamp) impact = Math.max(impact, 4.5 + Math.min(2.5, acc.manaProduced * 0.8))
  if (acc.isCardDraw) impact = Math.max(impact, 3.5 + Math.min(4.0, acc.drawAmount * 1.1))
  if (acc.isRecursion || acc.isSacOutlet) impact = Math.max(impact, 5.0)
  if (acc.isProtection) impact = Math.max(impact, 4.5)
  if (acc.isCombatTrick) impact = Math.max(impact, 3.8)
  if (acc.isThreat) {
    const powerBonus = isCreature(card) ? Math.min(4.0, Math.max(0, getCardPower(card)) * 0.5) : 2.5
    impact = Math.max(impact, 4.0 + powerBonus + Math.min(2.5, acc.tokenCount * 0.7))
  }

  return {
    roles, roleSet: new Set(roles), primaryRole: roles[0], hasCompiledScript, ops: [...acc.ops],
    isLandCard,
    isBoardWipe: acc.isBoardWipe, isSpotRemoval: acc.isSpotRemoval, isCounterspell: acc.isCounterspell,
    isCombatTrick: acc.isCombatTrick, isRamp: acc.isRamp, isCardDraw: acc.isCardDraw,
    isTutor: acc.isTutor, isRecursion: acc.isRecursion, isSacOutlet: acc.isSacOutlet,
    isProtection: acc.isProtection, isThreat: acc.isThreat,
    affectsOwnBoard: acc.affectsOwnBoard, affectsOpponentsOnly: acc.affectsOpponentsOnly,
    estimatedImpact: Number(impact.toFixed(2)), polarity,
    ...(modeSemantics ? { modes: modeSemantics } : {}),
  }
}

export function analyzeModeSemantics(card, mode, modeIndex = 0) {
  const acc = createEmptyAccumulator()
  const isPermanentCard = isCreature(card) || isArtifact(card) || isEnchantment(card) || isPlaneswalker(card)
  const isInstantSpeed = /\bInstant\b/i.test(card?.type_line ?? '') || hasKeyword(card, 'Flash') || card?.rulesSpell?.speed === 'instant'
  const baseCtx = {
    isPermanentCard, isLandCard: isLand(card), isInstantSpeed,
    hasDeclaredTarget: Boolean(mode?.targetKind || mode?.targetGroups || mode?.targetRequirements),
    targetsPermanent: Boolean(mode?.targetKind && mode.targetKind !== 'player' && mode.targetKind !== 'spell'),
  }
  if (Array.isArray(mode?.instructions)) walkInstructions(mode.instructions, baseCtx, acc)
  if (typeof mode?.label === 'string' && acc.ops.size === 0) {
    applyFallbackTextAndSummaryCues({ ...card, oracle_text: mode.label, card_faces: undefined }, acc, baseCtx)
  }
  return {
    modeIndex, label: mode?.label ?? `Mode ${modeIndex + 1}`,
    ...finalizeSemantics(card, acc, { hasCompiledScript: acc.ops.size > 0, isPermanentCard, isLandCard: baseCtx.isLandCard }),
  }
}

export function analyzeAbilitySemantics(card, ability) {
  if (!ability || typeof ability !== 'object') {
    return finalizeSemantics(card, createEmptyAccumulator(), { hasCompiledScript: false })
  }
  const cached = abilityWeakCache.get(ability)
  if (cached && cached.cardName === (card?.name ?? '')) return cached.result

  const acc = createEmptyAccumulator()
  const isLandCard = isLand(card)
  const baseCtx = {
    isPermanentCard: true, isLandCard,
    isInstantSpeed: !(ability.sorcerySpeed || ability.sorceryOnly || typeof ability.loyaltyCost === 'number'),
    hasDeclaredTarget: false, targetsPermanent: false,
  }
  inspectActivatedAbilityInto(ability, baseCtx, acc)
  if (acc.ops.size === 0 && typeof ability.label === 'string') {
    applyFallbackTextAndSummaryCues({ ...card, oracle_text: ability.label, card_faces: undefined }, acc, baseCtx)
  }
  const norm = normalizeActivated(ability)
  const base = finalizeSemantics(card, acc, { hasCompiledScript: acc.ops.size > 0, isPermanentCard: false, isLandCard })
  const result = {
    ...base,
    isManaAbility: Boolean(norm.mana?.ability === true || ability.manaAbility === true),
    isLoyaltyAbility: typeof (norm.cost?.loyalty ?? ability.loyaltyCost) === 'number',
    sacrificesSource: Boolean((norm.cost?.sacrificeSource ?? ability.sacrificeSource) === true),
  }
  abilityWeakCache.set(ability, { cardName: card?.name ?? '', result })
  return result
}

export function analyzeCardSemantics(card) {
  if (!card || typeof card !== 'object') {
    return finalizeSemantics({}, createEmptyAccumulator(), { hasCompiledScript: false })
  }
  const hasDynamicOverlay = Boolean(card.copiedCardRuleDefinition || card.textBoxExchange || card.mutateStack || card.sculptingSteelCopied)
  const weakHit = cardWeakCache.get(card)
  if (weakHit && weakHit.name === card.name && weakHit.oracle === card.oracle_text && weakHit.transformed === Boolean(card.isTransformed)) {
    return weakHit.result
  }

  const surfaces = resolveCompiledSurfaces(card)
  const lruKey = (!hasDynamicOverlay && Boolean(surfaces || card.oracle_text))
    ? `${card.name ?? ''}\0${card.oracle_text ?? ''}\0${card.type_line ?? ''}\0${card.isTransformed ? 1 : 0}`
    : null
  if (lruKey) {
    const lruHit = lruGet(lruKey)
    if (lruHit) {
      cardWeakCache.set(card, { name: card.name, oracle: card.oracle_text, transformed: Boolean(card.isTransformed), result: lruHit })
      return lruHit
    }
  }

  const acc = createEmptyAccumulator()
  const inferredLandOnly = !card.type_line && Boolean(surfaces && !surfaces.spell && surfaces.land?.[0])
  const inferredPermanentType = !card.type_line ? (surfaces?.spell?.permanentType ?? null) : null
  const inferredManaCost = surfaces?.spell?.manaCost ?? null
  const inferredCmc = inferredManaCost && typeof inferredManaCost === 'object'
    ? Object.entries(inferredManaCost).reduce((s, [k, v]) => (k !== 'hybrid' && typeof v === 'number' ? s + v : s), 0)
    : (typeof card.cmc === 'number' ? card.cmc : null)
  const isLandCard = isLand(card) || inferredLandOnly
  const isPermanentCard = isLandCard || Boolean(inferredPermanentType)
    || isCreature(card) || isArtifact(card) || isEnchantment(card) || isPlaneswalker(card)
  if (!card.type_line && (inferredPermanentType === 'planeswalker' || (inferredPermanentType === 'creature' && (inferredCmc ?? 0) >= 4))) {
    acc.isThreat = true
  }
  const isInstantSpeed = /\bInstant\b/i.test(card.type_line ?? '') || hasKeyword(card, 'Flash')
    || card.rulesSpell?.speed === 'instant' || card.rulesSpell?.flash === true || surfaces?.spell?.speed === 'instant'
  const baseCtx = {
    isPermanentCard, isLandCard, isInstantSpeed,
    hasDeclaredTarget: Boolean(card.rulesSpell?.targetKind || card.rulesSpell?.pairedTargetRequirements?.length),
    targetsPermanent: Boolean(card.rulesSpell?.targetKind && !['player', 'spell'].includes(card.rulesSpell.targetKind)),
  }

  let modeSemantics = null
  if (surfaces) {
    for (const rawSpell of [surfaces.spell, surfaces.spellDoor1, surfaces.adventure?.[1], surfaces.back?.spell].filter(Boolean)) {
      const spell = normalizeSpell(rawSpell)
      const tKind = spell?.target?.kind
      const spellCtx = {
        ...baseCtx,
        isInstantSpeed: baseCtx.isInstantSpeed || spell?.speed === 'instant',
        hasDeclaredTarget: baseCtx.hasDeclaredTarget || Boolean(tKind),
        targetsPermanent: baseCtx.targetsPermanent || Boolean(tKind && !['player', 'spell'].includes(tKind)),
      }
      walkInstructions(spell?.effect, spellCtx, acc)
      if (spell?.effects && typeof spell.effects === 'object') {
        for (const extraInsts of Object.values(spell.effects)) walkInstructions(extraInsts, spellCtx, acc)
      }
      if (Array.isArray(spell?.modes) && spell.modes.length > 0) {
        const analyzedModes = spell.modes.map((m, idx) => {
          walkInstructions(m?.instructions, spellCtx, acc)
          return analyzeModeSemantics(card, m, idx)
        })
        if (!modeSemantics) modeSemantics = analyzedModes
      }
    }
    for (const list of [surfaces.activated?.activatedAbilities, surfaces.back?.activated?.activatedAbilities, surfaces.land?.[0]?.activatedAbilities, surfaces.land?.[1]?.activatedAbilities]) {
      if (Array.isArray(list)) for (const ab of list) inspectActivatedAbilityInto(ab, baseCtx, acc)
    }
    if (!isLandCard) {
      for (const ld of [surfaces.land?.[0], surfaces.land?.[1]].filter(Boolean)) {
        if ((ld.productions?.length ?? 0) > 0 || (ld.manaProductions?.length ?? 0) > 0) {
          acc.isRamp = true
          acc.hasSelfBeneficialEffect = true
          acc.manaProduced = Math.max(acc.manaProduced, 1)
        }
      }
    }
    for (const trig of [...(surfaces.rule?.triggeredAbilities ?? []), ...(surfaces.back?.rule?.triggeredAbilities ?? [])]) {
      walkInstructions(trig?.instructions ?? trig?.effect, baseCtx, acc)
    }
  }

  if (Array.isArray(card.landActivatedAbilities)) {
    for (const ab of card.landActivatedAbilities) inspectActivatedAbilityInto(ab, baseCtx, acc)
  }
  if (!modeSemantics && Array.isArray(card.rulesSpell?.modes) && card.rulesSpell.modes.length > 0) {
    modeSemantics = card.rulesSpell.modes.map((m, idx) => analyzeModeSemantics(card, m, idx))
    for (const ms of modeSemantics) {
      if (ms.isBoardWipe) acc.isBoardWipe = true
      if (ms.isSpotRemoval) acc.isSpotRemoval = true
      if (ms.isCounterspell) acc.isCounterspell = true
      if (ms.isCardDraw) acc.isCardDraw = true
      if (ms.isRamp) acc.isRamp = true
      if (ms.isRecursion) acc.isRecursion = true
      if (ms.affectsOwnBoard) acc.affectsOwnBoard = true
      if (ms.affectsOpponentsOnly) acc.affectsOpponentsOnly = true
      if (ms.polarity === 'hostile') acc.hasOpponentHostileEffect = true
      if (ms.polarity === 'beneficial') acc.hasSelfBeneficialEffect = true
    }
  }
  if (!surfaces || acc.ops.size === 0) applyFallbackTextAndSummaryCues(card, acc, baseCtx)

  const baseResult = finalizeSemantics(card, acc, { hasCompiledScript: Boolean(surfaces), isPermanentCard, isLandCard, modeSemantics })
  const result = {
    ...baseResult,
    ...(inferredCmc !== null ? { inferredCmc } : {}),
    ...(inferredManaCost ? { inferredManaCost } : {}),
    ...(surfaces?.land?.[0]?.manaProductions ? { landManaProductions: surfaces.land[0].manaProductions } : {}),
  }
  if (lruKey) lruSet(lruKey, result)
  cardWeakCache.set(card, { name: card.name, oracle: card.oracle_text, transformed: Boolean(card.isTransformed), result })
  return result
}
