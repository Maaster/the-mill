// Non-mana activated abilities (`activate-land-ability`), battlefield/zone
// keyword activations (`activate-keyword-ability`), cycling (`cycle-card`), and
// Companion (`cast-companion`) candidate generator for `candidate-actions.mjs`.

import { COLORED_MANA, solveManaForCost } from './mana-solver.mjs'
import {
  getCardPower, getCardToughness, getEffectivePower, hasKeyword,
  isArtifact, isCreature, isEnchantment, isLand, isPlaneswalker,
  isSorcerySpeedWindow, isSummoningSick, isUntapped, parseStat,
} from './ai-card-helpers.mjs'
import { evaluatePermanentThreat } from './heuristics-policy.mjs'
import { analyzeAbilitySemantics } from './card-semantics.mjs'
import {
  buildAdditionalCostPayments, getOpponentTargetedCardIdsOnStack, pickInitialTargetVariantsForSpell,
} from './spell-casting-planner.mjs'

const COLOR_CODE_MAP = {
  W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green',
  white: 'white', blue: 'blue', black: 'black', red: 'red', green: 'green',
}
const BASIC_SUBTYPE_TO_COLOR = [
  ['Plains', 'white'], ['Island', 'blue'], ['Swamp', 'black'], ['Mountain', 'red'], ['Forest', 'green'],
]

function getPreferredSeatColors(seat) {
  const counts = new Map(COLORED_MANA.map((c) => [c, 0]))
  for (const cmd of [seat.commanderCard, seat.partnerCommanderCard].filter(Boolean)) {
    for (const c of cmd.color_identity ?? cmd.colors ?? []) {
      const mapped = COLOR_CODE_MAP[c]
      if (mapped) counts.set(mapped, (counts.get(mapped) ?? 0) + 3)
    }
  }
  for (const h of seat.handCards ?? []) {
    for (const tok of String(h.mana_cost ?? '').match(/\{([WUBRG])\}/g) ?? []) {
      const mapped = COLOR_CODE_MAP[tok[1]]
      if (mapped) counts.set(mapped, (counts.get(mapped) ?? 0) + 2)
    }
  }
  return [...COLORED_MANA].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))
}

function getLandProducedColors(land) {
  const found = new Set()
  for (const c of land.landManaOptions ?? []) if (COLORED_MANA.includes(c) || c === 'colorless') found.add(c)
  for (const opt of land.landManaAbilityOptions ?? []) {
    for (const c of opt?.colors ?? []) if (COLORED_MANA.includes(c) || c === 'colorless') found.add(c)
  }
  if (land.basicLandManaColor) found.add(land.basicLandManaColor)
  const tl = land.type_line ?? ''
  for (const [sub, col] of BASIC_SUBTYPE_TO_COLOR) if (new RegExp(`\\b${sub}\\b`, 'i').test(tl)) found.add(col)
  return [...found]
}

export function resolveAbilityManaChoicePayload(seats, seat, card, ability) {
  const choiceKind = ability?.manaChoice ?? ability?.mana?.choice
  if (!choiceKind) return {}
  const preferredOrder = getPreferredSeatColors(seat)
  const pickBest = (allowed) => preferredOrder.find((c) => allowed.includes(c)) ?? allowed[0] ?? null

  if (choiceKind === 'sourceChosenColor') return COLORED_MANA.includes(card?.chosenManaColor) ? {} : null
  if (choiceKind === 'color' || choiceKind === 'colors') {
    const allowed = choiceKind === 'color' ? COLORED_MANA : (ability.manaChoiceColors ?? ability.mana?.choiceColors ?? COLORED_MANA)
    const chosen = pickBest(allowed)
    return chosen ? { manaColor: chosen } : null
  }
  if (choiceKind === 'commanderColor') {
    const allowed = [...new Set([seat.commanderCard, seat.partnerCommanderCard].filter(Boolean).flatMap((cmd) => (
      Array.isArray(cmd.color_identity) && cmd.color_identity.length > 0
        ? cmd.color_identity.map((c) => COLOR_CODE_MAP[c]).filter(Boolean)
        : (String(cmd.mana_cost ?? '').match(/[WUBRG]/g) ?? []).map((s) => COLOR_CODE_MAP[s]).filter(Boolean)
    )))]
    const chosen = pickBest(allowed)
    return chosen ? { manaColor: chosen } : null
  }
  if (choiceKind === 'legendaryPermanentColor') {
    const allowed = [...new Set((seat.battlefieldCards ?? [])
      .filter((p) => !p.isFlipped && /\bLegendary\b/i.test(p.type_line ?? '') && (isCreature(p) || isPlaneswalker(p)))
      .flatMap((p) => (p.colors ?? []).map((c) => COLOR_CODE_MAP[c]).filter(Boolean)))]
    const chosen = pickBest(allowed)
    return chosen ? { manaColor: chosen } : null
  }
  if (choiceKind === 'graveyardColor') {
    const allowed = [...new Set((seat.graveyardCards ?? []).flatMap((g) => (g.colors ?? []).map((c) => COLOR_CODE_MAP[c]).filter(Boolean)))]
    const chosen = pickBest(allowed)
    return chosen ? { manaColor: chosen } : null
  }
  if (choiceKind === 'opponentLandColor') {
    const allowed = [...new Set(seats.filter((s) => s.id !== seat.id && !s.isEliminated)
      .flatMap((s) => (s.battlefieldCards ?? []).filter(isLand).flatMap(getLandProducedColors))
      .filter((c) => COLORED_MANA.includes(c)))]
    const chosen = pickBest(allowed)
    return chosen ? { manaColor: chosen } : null
  }
  if (choiceKind === 'basicLandColor') {
    const allowed = [...new Set((seat.battlefieldCards ?? [])
      .filter((p) => isLand(p) && /\bBasic\b/i.test(p.type_line ?? '')).flatMap(getLandProducedColors)
      .filter((c) => COLORED_MANA.includes(c)))]
    const chosen = pickBest(allowed)
    return chosen ? { manaColor: chosen } : null
  }
  if (choiceKind === 'controlledLandColor' || choiceKind === 'controlledLandType') {
    const allTypes = [...new Set((seat.battlefieldCards ?? []).filter(isLand).flatMap(getLandProducedColors))]
    const allowed = choiceKind === 'controlledLandColor' ? allTypes.filter((c) => COLORED_MANA.includes(c)) : allTypes
    const chosen = pickBest(allowed)
    return chosen ? { manaColor: chosen } : null
  }
  if (choiceKind === 'colorPair' || choiceKind === 'anyColorPair') {
    const first = preferredOrder[0] ?? 'blue'
    const second = choiceKind === 'colorPair' ? (preferredOrder.find((c) => c !== first) ?? 'black') : first
    return { manaColors: [first, second] }
  }
  if (choiceKind === 'targetPlayerColor') return { manaColor: preferredOrder[0] ?? 'blue' }
  if (choiceKind === 'colorBundle') {
    const domainTypes = new Set()
    for (const p of seat.battlefieldCards ?? []) {
      if (!isLand(p)) continue
      for (const [sub] of BASIC_SUBTYPE_TO_COLOR) if (new RegExp(`\\b${sub}\\b`, 'i').test(p.type_line ?? '')) domainTypes.add(sub)
    }
    return domainTypes.size > 0
      ? { manaColors: Array.from({ length: domainTypes.size }, (_, idx) => preferredOrder[idx % preferredOrder.length]) }
      : null
  }
  if (choiceKind === 'manaBundle') {
    const count = ability.manaChoiceCount ?? ability.mana?.choiceCount
    if (!Number.isSafeInteger(count) || count < 1) return null
    const chosen = pickBest(ability.manaChoiceColors ?? ability.mana?.choiceColors ?? COLORED_MANA)
    return chosen ? { manaColors: Array.from({ length: count }, () => chosen) } : null
  }
  return null
}

function matchesGraveyardCostFilter(card, filter = 'any') {
  if (!card || card.isToken === true) return false
  const tl = card.type_line ?? ''
  switch (filter) {
    case 'any': return true
    case 'nonland': return !isLand(card)
    case 'land': return isLand(card)
    case 'creature': return isCreature(card)
    case 'artifact': return isArtifact(card)
    case 'enchantment': return isEnchantment(card)
    case 'instantOrSorcery': return /\b(?:Instant|Sorcery)\b/i.test(tl)
    case 'sorcery': return /\bSorcery\b/i.test(tl)
    case 'permanent': return /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(tl)
    case 'nonlandPermanent': return !isLand(card) && /\b(?:Artifact|Battle|Creature|Enchantment|Planeswalker)\b/i.test(tl)
    case 'creatureOrArtifact': return isCreature(card) || isArtifact(card)
    case 'historic': return isArtifact(card) || /\b(?:Legendary|Saga)\b/i.test(tl)
    default: return new RegExp(`\\b${filter}\\b`, 'i').test(tl)
  }
}

const hasGyUtility = (c) => Boolean(c?.rulesSpell?.flashback || c?.rulesSpell?.escapeCost || c?.rulesSpell?.disturb || c?.rulesSpell?.selfCastZone === 'graveyard' || c?.rulesKeywordAbilities?.unearth)

function pickDiscardCostPayload(seat, card, ability, expand) {
  if (ability.discardHandCost || ability.randomDiscardCostCount || ability.discardLastDrawnCardCost || ability.revealTwoSameColorCardsCost) return null
  const count = ability.discardCostCount ?? ability.discardCardCount ?? (ability.discardCardAsCost ? 1 : 0)
  if (!count) return {}
  const filter = ability.discardCostFilter ?? ability.discardFilter
  const hand = (seat.handCards ?? []).filter((h) => {
    if (!h || h.id === card.id) return false
    if (!filter) return true
    if (filter === 'mountainOrRed') return /\bMountain\b/i.test(h.type_line ?? '') || (h.colors ?? []).includes('R')
    if (filter === 'legendary') return /\bLegendary\b/i.test(h.type_line ?? '')
    if (filter === 'matchingLegendaryPermanent') {
      return /\bLegendary\b/i.test(h.type_line ?? '') && (seat.battlefieldCards ?? []).some((p) => p.name === h.name && /\bLegendary\b/i.test(p.type_line ?? ''))
    }
    if (filter === 'spiritOrArcane') return /\b(?:Spirit|Arcane)\b/i.test(h.type_line ?? '')
    return false
  })
  if (hand.length < count) return null
  const hasGoodFodder = hand.some((h) => hasGyUtility(h) || h.rulesSpell?.madness) || hand.filter(isLand).length >= 2
  if (!hasGoodFodder && (seat.handCards?.length ?? 0) < (expand ? count + 1 : Math.max(4, count + 2))) return null

  const score = (h) => (hasGyUtility(h) || h.rulesSpell?.madness ? -3 : isLand(h) ? 0 : 3 + Number(h.cmc ?? 0) * 0.2)
  hand.sort((a, b) => score(a) - score(b))
  const picked = hand.slice(0, count).map((h) => h.id)
  return count === 1 ? { discardCardId: picked[0] } : { discardCardIds: picked }
}

function pickGraveyardCostPayload(seat, ability, excludedCardId = null) {
  const count = ability.graveyardCostCount
  const minMv = ability.graveyardCostTotalManaValue
  if (count === undefined && minMv === undefined) return {}
  const filter = ability.graveyardCostFilter ?? ability.graveyardFilter ?? 'any'
  const pool = (seat.graveyardCards ?? []).filter((g) => g && g.id !== excludedCardId && matchesGraveyardCostFilter(g, filter))
  if (pool.length === 0) return null
  const score = (g) => (hasGyUtility(g) ? 10 : 0) + Number(g.cmc ?? 0) * 0.1
  pool.sort((a, b) => score(a) - score(b))
  if (Number.isSafeInteger(count)) return pool.length >= count ? { graveyardCostCardIds: pool.slice(0, count).map((g) => g.id) } : null
  if (Number.isSafeInteger(minMv) && minMv > 0) {
    pool.sort((a, b) => (hasGyUtility(a) ? 1 : 0) - (hasGyUtility(b) ? 1 : 0) || Number(b.cmc ?? 0) - Number(a.cmc ?? 0))
    const picked = []
    let sum = 0
    for (const g of pool) {
      picked.push(g.id)
      sum += Number.isSafeInteger(g.cmc) ? g.cmc : 0
      if (sum >= minMv) return { graveyardCostCardIds: picked }
    }
  }
  return null
}

function pickSacrificeLandPayload(seat, ability, isLandFetch, expand) {
  const needDesert = ability.sacrificeDesertCost === true
  const needBasic = ability.sacrificeBasicLandCost === true
  if (!needDesert && !needBasic && ability.sacrificeLandCost !== true) return { payload: {}, excludedIds: [] }
  const allLands = (seat.battlefieldCards ?? []).filter((p) => !p.isFlipped && isLand(p))
  if (!isLandFetch && allLands.length < (expand ? 3 : 5)) return null
  const eligible = allLands.filter((p) => (!needDesert || /\bDesert\b/i.test(p.type_line ?? '')) && (!needBasic || /\bBasic\b/i.test(p.type_line ?? '')))
  if (eligible.length === 0) return null
  eligible.sort((a, b) => Number(isUntapped(a)) - Number(isUntapped(b)))
  return { payload: { sacrificeLandCardId: eligible[0].id }, excludedIds: [eligible[0].id] }
}

function matchesAdditionalPermFilter(p, card, spec) {
  const tl = p.type_line ?? ''
  const f = spec.filter
  const sub = spec.subtype === 'chosen' ? card.chosenCreatureType : spec.subtype
  const ok = f === 'creature' ? isCreature(p)
    : f === 'bird' ? isCreature(p) && /\bBird\b/i.test(tl)
      : f === 'cleric' ? isCreature(p) && /\bCleric\b/i.test(tl)
        : f === 'land' ? isLand(p)
          : f === 'gate' ? isLand(p) && /\bGate\b/i.test(tl)
            : f === 'artifact' ? isArtifact(p)
              : f === 'treasure' ? isArtifact(p) && /\bTreasure\b/i.test(tl)
                : f === 'artifactToken' ? p.isToken === true && isArtifact(p) && (!spec.subtype || new RegExp(`\\b${spec.subtype}\\b`, 'i').test(tl))
                  : f === 'token' ? p.isToken === true
                    : f === 'artifactOrCreature' ? isArtifact(p) || isCreature(p)
                      : f === 'artifactCreatureOrVehicle' ? isArtifact(p) && (isCreature(p) || /\bVehicle\b/i.test(tl))
                        : f === 'mountOrVehicle' ? /\bVehicle\b/i.test(tl) || (isCreature(p) && /\bMount\b/i.test(tl))
                          : f === 'nonlandPermanent' ? !isLand(p) && (isArtifact(p) || isCreature(p) || isEnchantment(p) || isPlaneswalker(p))
                            : f === 'legendaryPermanent' ? /\bLegendary\b/i.test(tl)
                              : f === 'permanent' ? true
                                : f === 'subtype' ? Boolean(sub && new RegExp(`\\b${sub}\\b`, 'i').test(tl))
                                  : false
  if (!ok) return false
  if (spec.nontokenOnly === true && p.isToken === true) return false
  if (spec.snow === true && !/\bSnow\b/i.test(tl)) return false
  if (spec.legendary === true && !/\bLegendary\b/i.test(tl)) return false
  if (spec.cardName && p.name !== spec.cardName) return false
  if (Array.isArray(spec.cardNames) && !spec.cardNames.includes(p.name)) return false
  if (spec.action === 'tap' && !isUntapped(p)) return false
  if ((spec.action === 'untap' || spec.requireTapped === true) && isUntapped(p)) return false
  return true
}

function pickAdditionalPermanentCostPayload(seat, card, ability, sourceLeavesOrTaps, expand, turnState = null) {
  const doomedIds = turnState ? getOpponentTargetedCardIdsOnStack(turnState, seat?.id) : new Set()
  if (turnState?.step === 'declareBlockers') {
    for (const b of turnState.blockers ?? []) if (typeof b?.cardId === 'string') doomedIds.add(b.cardId)
  }
  if (ability.sacrificeCreaturePowerDraw === true) {
    const creatures = (seat.battlefieldCards ?? []).filter((p) =>
      p.id !== card.id && isCreature(p) && (doomedIds.has(p.id) || (seat.commanderCard?.id !== p.id && seat.partnerCommanderCard?.id !== p.id)))
    if (creatures.length === 0) return null
    creatures.sort((a, b) => (doomedIds.has(a.id) ? -25 : evaluatePermanentThreat(a, seat)) - (doomedIds.has(b.id) ? -25 : evaluatePermanentThreat(b, seat)))
    if (!doomedIds.has(creatures[0].id) && !creatures[0].isToken && evaluatePermanentThreat(creatures[0], seat) > (expand ? 5.5 : 3.5)) return null
    return { payload: { sacrificeCreatureCardId: creatures[0].id }, excludedIds: [creatures[0].id] }
  }
  const spec = ability.additionalPermanentCost
  if (!spec) return { payload: {}, excludedIds: [] }
  if (!Number.isSafeInteger(spec.count) || spec.count < 0) {
    if ((spec.count === 'any' || spec.count === 'waterbend') && (spec.minimumCount ?? 0) === 0) {
      return { payload: { additionalPermanentCostCardIds: [] }, excludedIds: [] }
    }
    return null
  }
  if (spec.count === 0) return { payload: { additionalPermanentCostCardIds: [] }, excludedIds: [] }

  const allowSource = ability.allowSourceAdditionalCost === true && !sourceLeavesOrTaps
  const isDestructive = ['sacrifice', 'exile', 'returnToHand'].includes(spec.action)
  const pool = (seat.battlefieldCards ?? []).filter((p) => {
    if (!p || p.isFlipped || (p.id === card.id && !allowSource)) return false
    if (isDestructive && !doomedIds.has(p.id) && (seat.commanderCard?.id === p.id || seat.partnerCommanderCard?.id === p.id)) return false
    return matchesAdditionalPermFilter(p, card, spec)
  })
  if (pool.length < spec.count) return null
  const score = (p) => (isDestructive && doomedIds.has(p.id)
    ? -25
    : p.isToken && !isCreature(p) ? -3 : p.isToken ? -1 + Math.max(0, getEffectivePower(p)) * 0.4 : evaluatePermanentThreat(p, seat))
  pool.sort((a, b) => score(a) - score(b))
  const picked = pool.slice(0, spec.count)
  if (isDestructive && picked.some((p) => !doomedIds.has(p.id) && !p.isToken && evaluatePermanentThreat(p, seat) > (expand ? 4.5 : 2.5))) return null
  const ids = picked.map((p) => p.id)
  return { payload: { additionalPermanentCostCardIds: ids }, excludedIds: (isDestructive || spec.action === 'tap') ? ids : [] }
}

function buildAbilityTargetSummary(ability) {
  if (ability.targetGroups === true) return { targetGroups: true }
  const declared = (ability.instructions ?? [])
    .filter((inst) => inst?.type === 'effectProgram' && Array.isArray(inst.targets))
    .flatMap((inst) => inst.targets)
  if (declared.length === 1 && !ability.targetKind && !ability.targetFilter && !ability.graveyardTargetFilter) {
    const d = declared[0]
    if (d.randomTarget === true || d.opponentChooses === true || Number.isSafeInteger(d.maxTargets)) return null
    const targetController = d.requireController ? 'controller' : (d.requireOpponentControlled || d.requireOpponent) ? 'opponent' : undefined
    if (d.stackObjectId) return { targetKind: 'spell' }
    if (d.zone === 'graveyard') return { targetKind: 'graveyardCard', ...(d.where ? { targetWhere: d.where } : {}), ...(targetController ? { targetController } : {}) }
    if (d.seatId && !d.cardId) return { targetKind: 'player', ...(targetController ? { targetController } : {}) }
    if (d.seatId && d.cardId) return { targetKind: 'any' }
    const targetKind = d.requireCreature ? 'creature' : d.requireArtifact ? 'artifact' : d.requireEnchantment ? 'enchantment'
      : d.requireLand ? 'land' : d.requirePlaneswalker ? 'planeswalker'
        : (d.requireNonland || d.requireNonlandPermanent) ? 'nonlandPermanent' : d.requireAnyDamageTarget ? 'any' : 'permanent'
    return { targetKind, ...(targetController ? { targetController } : {}), ...(d.where ? { targetWhere: d.where } : {}) }
  }
  if (ability.graveyardTargetFilter) {
    return { targetKind: 'graveyardCard', isLegacyGraveyardTarget: true, targetController: ability.graveyardTargetController ?? 'controller' }
  }
  const rawKind = ability.targetKind ?? ability.targetFilter
  if (!rawKind) return null
  if (rawKind === 'stackObject') return { targetKind: 'spell', isStackAbilityTarget: true }
  if (rawKind === 'player') return { targetKind: 'player', ...(ability.targetController ? { targetController: ability.targetController } : {}) }
  if (rawKind === 'playerOrPlaneswalker' || rawKind === 'anyDamageTarget') return { targetKind: 'any' }
  if (['creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'nonlandPermanent', 'permanent'].includes(rawKind)) {
    return { targetKind: rawKind, ...(ability.targetController ? { targetController: ability.targetController } : {}) }
  }
  return null
}

function solveManaExcludingCards(seats, seat, costInput, excludedCardIds, turnState) {
  if (!excludedCardIds || excludedCardIds.length === 0) return solveManaForCost(seats, seat, costInput, { turnState })
  const exSet = new Set(excludedCardIds)
  const virtualSeat = { ...seat, battlefieldCards: (seat.battlefieldCards ?? []).filter((c) => !exSet.has(c.id)) }
  return solveManaForCost(seats.map((s) => (s.id === seat.id ? virtualSeat : s)), virtualSeat, costInput, { turnState })
}

function isBeneficialSacrificeSourceAbility(ability, sem, seat) {
  if (sem.isRamp || sem.isCardDraw || sem.isSpotRemoval || sem.isBoardWipe || sem.isCounterspell
    || sem.isTutor || sem.isRecursion || sem.isProtection || sem.isThreat) return true
  if (sem.ops.includes('gainLife')) return (seat.lifeTotal ?? 20) <= 32
  return /\b(?:draw|search|destroy|exile|damage|token|return|counter|indestructible|hexproof|investigate|gain \d+ life)\b/i.test(String(ability.label ?? ''))
}

function selectCrewCreatures(seat, vehicleCard, requiredAmount, turnState) {
  if (!Number.isSafeInteger(requiredAmount) || requiredAmount < 1) return null
  const pool = (seat.battlefieldCards ?? []).filter((c) => c.id !== vehicleCard.id && isCreature(c) && isUntapped(c) && getEffectivePower(c) > 0)
  if (pool.length === 0) return null
  const sickExact = pool.find((c) => isSummoningSick(c, turnState) && getEffectivePower(c) === requiredAmount)
  if (sickExact) return [sickExact.id]
  pool.sort((a, b) => {
    const aSick = isSummoningSick(a, turnState) ? 0 : 1
    const bSick = isSummoningSick(b, turnState) ? 0 : 1
    if (aSick !== bSick) return aSick - bSick
    const aExact = getEffectivePower(a) === requiredAmount ? 0 : 1
    const bExact = getEffectivePower(b) === requiredAmount ? 0 : 1
    return aExact !== bExact ? aExact - bExact : getEffectivePower(a) - getEffectivePower(b)
  })
  const picked = []
  let sum = 0
  for (const c of pool) {
    picked.push(c.id)
    sum += getEffectivePower(c)
    if (sum >= requiredAmount) return picked
  }
  return null
}

function filterAndRankEquipTargets(seat, equipCard, equipDef) {
  const attachedSet = new Set((seat.battlefieldCards ?? []).filter((c) => typeof c.attachedToCardId === 'string').map((c) => c.attachedToCardId))
  const candidates = (seat.battlefieldCards ?? []).filter((c) => {
    if (!isCreature(c) || c.id === equipCard.attachedToCardId || hasKeyword(c, 'Shroud')) return false
    const tl = c.type_line ?? ''
    if (equipDef.targetRestriction === 'legendaryCreature' && !/\bLegendary\b/i.test(tl)) return false
    if (equipDef.targetRestriction === 'commander' && seat.commanderCard?.id !== c.id && seat.partnerCommanderCard?.id !== c.id) return false
    if (equipDef.targetRestriction === 'creatureToken' && c.isToken !== true) return false
    if (equipDef.targetSubtype && !new RegExp(`\\b${equipDef.targetSubtype}\\b`, 'i').test(tl)) return false
    if (Number.isSafeInteger(equipDef.targetPowerAtLeast) && getCardPower(c) < equipDef.targetPowerAtLeast) return false
    if (Number.isSafeInteger(equipDef.targetToughnessAtLeast) && getCardToughness(c) < equipDef.targetToughnessAtLeast) return false
    return true
  })
  candidates.sort((a, b) => (evaluatePermanentThreat(b, seat) + (attachedSet.has(b.id) ? 0 : 2.5))
    - (evaluatePermanentThreat(a, seat) + (attachedSet.has(a.id) ? 0 : 2.5)))
  return candidates
}

export function getActivateAbilityActions(seats, turnState, seat, rng, failedKeys, activationCounts, options = {}) {
  const actions = []
  const expand = options.expandCandidates === true
  const canSorcery = isSorcerySpeedWindow(turnState, seat.id, { requirePriority: false })
  const inCombat = ['beginningOfCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(turnState.step ?? '')

  for (const card of seat.battlefieldCards ?? []) {
    if (card.isFlipped || card.isMorphedFaceDown || card.isDisguisedFaceDown || card.isCloakedFaceDown || card.isManifestedFaceDown) {
      const kw = card.rulesKeywordAbilities ?? {}
      for (const flipName of ['morph', 'disguise', 'turnFaceUp']) {
        const def = kw[flipName]
        if (!def?.manaCost || def.costParts?.length) continue
        if (flipName === 'morph' && !card.isMorphedFaceDown && !hasKeyword(card, 'Morph') && !hasKeyword(card, 'Megamorph')) continue
        if (flipName === 'turnFaceUp' && !card.isCloakedFaceDown && !card.isManifestedFaceDown) continue
        const key = `kw:${card.id}:${flipName}`
        if ((activationCounts.get(key) ?? 0) >= 1 || failedKeys.has(key)) continue
        const solved = solveManaForCost(seats, seat, def.manaCost, { turnState })
        if (!solved.canPay) continue
        actions.push({
          kind: 'activate-keyword-ability', event: 'activate-keyword-ability',
          payload: { cardId: card.id, abilityName: flipName, ...(def.x === true ? { exhaustXValue: 1 } : {}) },
          manaPlan: solved.selections, actionKey: key, capKey: key, cardId: card.id,
          cardName: card.name ?? 'Face-down creature', label: `Turn ${card.name ?? 'face-down creature'} face up (${flipName})`, weight: 28,
        })
      }
      if (card.isFlipped) continue
    }

    const abilities = Array.isArray(card.landActivatedAbilities) ? card.landActivatedAbilities : []
    abilities.forEach((ability, abilityIndex) => {
      if (!ability || ability.unpayable || (ability.activationZone && ability.activationZone !== 'battlefield')) return
      if (ability.exileSpellYouControlCost || ability.secondTargetFilter || ability.chooseModeOnActivation) return
      if (ability.removeCounterFromSecondTargetCost || ability.removeCountersFromSecondTargetCost) return

      const tapsSource = ability.untapSource !== true && ability.tapCost !== false
      if ((ability.tapCost && (!isUntapped(card) || isSummoningSick(card, turnState))) || (!ability.tapCost && ability.tapCost !== false && !isUntapped(card))) return
      if ((ability.untapSource && isUntapped(card)) || (ability.upkeepOnly && turnState.step !== 'upkeep') || (ability.endOfCombatOnly && turnState.step !== 'endOfCombat')) return
      if ((ability.combatOnly && !inCombat) || ((ability.yourTurnOnly || ability.requiresControllerTurn) && turnState.activeSeatId !== seat.id)) return
      if ((ability.sorceryOnly || ability.sorcerySpeed) && !canSorcery) return
      if (ability.oncePerTurn && card.activatedAbilityTurnNumbersByIndex?.[abilityIndex] === turnState.turnNumber) return
      if ((ability.oncePerObject || ability.exhaustAbility) && card.activatedAbilityUsedIndexes?.includes(abilityIndex)) return
      if (((ability.lifeCost ?? 0) > 0 && (seat.lifeTotal ?? 20) <= ability.lifeCost + 3) || (ability.energyCost ?? 0) > (seat.energyCounters ?? 0)) return
      if (ability.removeCounterCost) {
        const ct = ability.removeCounterCost.counterType
        const reqAmt = Number(ability.removeCounterCost.amount ?? 1)
        const curAmt = Number(card.counters?.[ct] ?? (ct === '+1/+1' ? card.plusOneCounters : ct === 'charge' ? card.chargeCounters : 0) ?? 0)
        if (ct === 'any' || !Number.isSafeInteger(reqAmt) || curAmt < reqAmt) return
      }
      if (typeof ability.loyaltyCost === 'number') {
        if (!canSorcery || card.loyaltyAbilityActivatedThisTurn || card.loyaltyAbilityActivationTurnNumber === turnState.turnNumber || card.loyaltyAbilityTurnNumber === turnState.turnNumber) return
        const currentLoyalty = Number.isSafeInteger(card.numberCounter) ? card.numberCounter : parseStat(card.loyalty ?? card.counters?.loyalty)
        if (ability.loyaltyCost < 0 && currentLoyalty + ability.loyaltyCost < 0) return
      }

      const sem = analyzeAbilitySemantics(card, ability)
      if ((seat.battlefieldCards?.length ?? 0) >= 24 && sem.ops?.some((op) => op === 'createTokens' || op === 'createToken')) return
      const isLandFetch = ability.instructions?.some((inst) => inst?.clause === 'searchLibraryForCard' || inst?.program?.some?.((s) => s?.op === 'searchLibrary')) === true
      const sacrificesSource = ability.sacrificeSource === true
      if (sacrificesSource && !isLandFetch && !isBeneficialSacrificeSourceAbility(ability, sem, seat)) return

      const manaChoicePayload = resolveAbilityManaChoicePayload(seats, seat, card, ability)
      const discardPayload = manaChoicePayload && pickDiscardCostPayload(seat, card, ability, expand)
      const sacLand = discardPayload && pickSacrificeLandPayload(seat, ability, isLandFetch, expand)
      const sourceLeavesOrTaps = tapsSource || sacrificesSource || ability.exileSource === true || ability.returnSourceToHand === true
      const addPerm = sacLand && pickAdditionalPermanentCostPayload(seat, card, ability, sourceLeavesOrTaps, expand, turnState)
      if (!manaChoicePayload || !discardPayload || !sacLand || !addPerm) return

      let costPaymentsPayload = {}
      if (Array.isArray(ability.costPartDescriptions) && ability.costPartDescriptions.length > 0) {
        const payments = buildAdditionalCostPayments(seat, card.id, ability.costPartDescriptions, {
          excludeIds: [...sacLand.excludedIds, ...addPerm.excludedIds],
          turnState,
        })
        if (payments === null) return
        costPaymentsPayload = { costPayments: payments }
      }

      const targetSummary = buildAbilityTargetSummary(ability)
      let targetPayloads = [{ payload: {}, suffix: '' }]
      if (targetSummary && !targetSummary.targetGroups) {
        const tVariants = pickInitialTargetVariantsForSpell(seats, turnState, seat, card, targetSummary, rng, {
          maxVariants: expand ? 3 : 1, polarityOverride: sem.polarity !== 'neutral' ? sem.polarity : null,
        })
        if (tVariants.length === 0) return
        targetPayloads = tVariants.map((tv) => (
          targetSummary.isLegacyGraveyardTarget && tv.targets.targetCardId ? { payload: { graveyardCardId: tv.targets.targetCardId }, suffix: tv.suffix, gyTargetId: tv.targets.targetCardId }
            : tv.targets.stackObjectId ? { payload: { targetStackObjectId: tv.targets.stackObjectId }, suffix: tv.suffix }
              : { payload: tv.targets, suffix: tv.suffix }
        ))
      }

      const capKey = `ability:${card.id}:${abilityIndex}`
      if ((activationCounts.get(capKey) ?? 0) >= 2) return
      const solved = solveManaExcludingCards(seats, seat, ability.manaCost ?? {}, [...(sourceLeavesOrTaps ? [card.id] : []), ...sacLand.excludedIds, ...addPerm.excludedIds], turnState)
      if (!solved.canPay) return

      const weight = isLandFetch ? 80 : typeof ability.loyaltyCost === 'number' ? 35
        : sem.isManaAbility ? (sacrificesSource ? 3 : 4)
          : (sem.isBoardWipe || sem.isSpotRemoval || sem.isCounterspell) ? 32
            : (sem.isCardDraw || sem.isTutor || sem.isRecursion) ? 26 : sacrificesSource ? 20 : 15

      for (const tp of targetPayloads) {
        const gyCostPayload = pickGraveyardCostPayload(seat, ability, tp.gyTargetId ?? null)
        if (!gyCostPayload) continue
        const actionKey = (!expand || !tp.suffix || tp.suffix === 'base') ? `activate:${card.id}:${abilityIndex}` : `activate:${card.id}:${abilityIndex}:${tp.suffix}`
        if (failedKeys.has(actionKey)) continue
        actions.push({
          kind: 'activate-land-ability', event: 'activate-land-ability',
          payload: {
            cardId: card.id, abilityIndex, ...manaChoicePayload, ...discardPayload, ...gyCostPayload,
            ...sacLand.payload, ...addPerm.payload, ...costPaymentsPayload, ...tp.payload, askTargetGroups: true,
          },
          manaPlan: solved.selections, actionKey, capKey, cardId: card.id, cardName: card.name, semantics: sem,
          label: `Activate ${card.name} ability #${abilityIndex}${ability.label ? ` (${ability.label})` : ''}`, weight,
        })
      }
    })

    const kw = card.rulesKeywordAbilities
    if (!kw || typeof kw !== 'object') continue

    if (kw.equip && canSorcery) {
      const equipDef = Array.isArray(kw.equip.manaCosts)
        ? { ...kw.equip, ...(typeof kw.equip.manaCosts[0] === 'object' && 'manaCost' in kw.equip.manaCosts[0] ? kw.equip.manaCosts[0] : { manaCost: kw.equip.manaCosts[0] }) }
        : kw.equip
      const hasExtraCost = Boolean(equipDef.discardCardAsCost || equipDef.sacrificeCreatureAsCost || equipDef.sacrificeArtifactAsCost || equipDef.sacrificeNonlandPermanentAsCost || equipDef.removeCounterCost)
      const capKey = `kw:${card.id}:equip`
      if (!hasExtraCost && (activationCounts.get(capKey) ?? 0) < 1) {
        const rankedTargets = filterAndRankEquipTargets(seat, card, equipDef)
        if (rankedTargets.length > 0) {
          const solved = solveManaForCost(seats, seat, equipDef.manaCost ?? {}, { turnState })
          if (solved.canPay) {
            for (const tgt of (expand ? rankedTargets.slice(0, 3) : [rankedTargets[0]])) {
              const actionKey = expand ? `kw:${card.id}:equip:${tgt.id}` : `kw:${card.id}:equip`
              if (failedKeys.has(actionKey)) continue
              actions.push({
                kind: 'activate-keyword-ability', event: 'activate-keyword-ability',
                payload: { cardId: card.id, abilityName: 'equip', targetCardId: tgt.id, ...(Array.isArray(kw.equip.manaCosts) ? { keywordCostIndex: 0 } : {}), askTargetGroups: true },
                manaPlan: solved.selections, actionKey, capKey, cardId: card.id, cardName: card.name,
                label: `Equip ${card.name} to ${tgt.name}`, weight: 18,
              })
            }
          }
        }
      }
    }

    for (const kwName of ['adapt', 'monstrosity', 'outlast', 'levelUp', 'clue', 'blood']) {
      const def = kw[kwName]
      if (!def || ((kwName === 'outlast' || kwName === 'levelUp') && !canSorcery)) continue
      if ((kwName === 'outlast' && (!isUntapped(card) || isSummoningSick(card, turnState))) || (kwName === 'blood' && !isUntapped(card))) continue
      if ((kwName === 'adapt' && Number(card.plusOneCounters ?? card.counters?.['+1/+1'] ?? 0) > 0) || (kwName === 'monstrosity' && card.isMonstrous === true)) continue
      const bloodDiscard = kwName === 'blood' ? pickDiscardCostPayload(seat, card, { discardCostCount: 1 }, expand) : {}
      if (!bloodDiscard || (kwName === 'blood' && !bloodDiscard.discardCardId)) continue
      const key = `kw:${card.id}:${kwName}`
      if ((activationCounts.get(key) ?? 0) >= 1 || failedKeys.has(key)) continue
      const solved = solveManaExcludingCards(seats, seat, def.manaCost ?? {}, ['clue', 'blood', 'outlast'].includes(kwName) ? [card.id] : [], turnState)
      if (!solved.canPay) continue
      actions.push({
        kind: 'activate-keyword-ability', event: 'activate-keyword-ability',
        payload: { cardId: card.id, abilityName: kwName, ...bloodDiscard, askTargetGroups: true },
        manaPlan: solved.selections, actionKey: key, capKey: key, cardId: card.id, cardName: card.name,
        label: kwName === 'clue' ? `Sacrifice ${card.name} to draw a card` : `Activate ${kwName} on ${card.name}`,
        weight: kwName === 'clue' ? 26 : kwName === 'levelUp' ? 20 : 16,
      })
    }

    for (const kwName of ['crew', 'saddle']) {
      const def = kw[kwName]
      if (!def || (kwName === 'saddle' && !canSorcery)) continue
      if (kwName === 'crew') {
        if (isCreature(card) || (def.oncePerTurn && card.crewActivatedTurnNumber === turnState.turnNumber)) continue
        const relevant = (turnState.activeSeatId === seat.id && ['precombatMain', 'beginningOfCombat', 'declareAttackers'].includes(turnState.step ?? ''))
          || (turnState.activeSeatId !== seat.id && ['declareAttackers', 'declareBlockers'].includes(turnState.step ?? ''))
        if (!relevant && !expand) continue
      }
      const key = `kw:${card.id}:${kwName}`
      if ((activationCounts.get(key) ?? 0) >= 1 || failedKeys.has(key)) continue
      const crewCardIds = selectCrewCreatures(seat, card, def.amount ?? def.value ?? 1, turnState)
      if (!crewCardIds) continue
      const solved = solveManaExcludingCards(seats, seat, def.manaCost ?? {}, crewCardIds, turnState)
      if (!solved.canPay) continue
      actions.push({
        kind: 'activate-keyword-ability', event: 'activate-keyword-ability',
        payload: { cardId: card.id, abilityName: kwName, crewCardIds },
        manaPlan: solved.selections, actionKey: key, capKey: key, cardId: card.id, cardName: card.name,
        label: `${kwName === 'crew' ? 'Crew' : 'Saddle'} ${card.name}`, weight: 22,
      })
    }

    if (kw.boast && turnState.activeSeatId === seat.id) {
      const attacked = (turnState.attackedCardIdsThisTurn ?? []).includes(card.id) || (turnState.attackers ?? []).some((a) => a.cardId === card.id)
      const key = `kw:${card.id}:boast`
      if (attacked && !(turnState.boastedCardIdsThisTurn ?? []).includes(card.id) && (activationCounts.get(key) ?? 0) < 1 && !failedKeys.has(key)) {
        const tSum = buildAbilityTargetSummary(kw.boast)
        const tvs = (tSum && !tSum.targetGroups) ? pickInitialTargetVariantsForSpell(seats, turnState, seat, card, tSum, rng, { maxVariants: 1 }) : [{ targets: {} }]
        if (tvs.length > 0) {
          const solved = solveManaForCost(seats, seat, kw.boast.manaCost ?? {}, { turnState })
          if (solved.canPay) {
            actions.push({
              kind: 'activate-keyword-ability', event: 'activate-keyword-ability',
              payload: { cardId: card.id, abilityName: 'boast', ...tvs[0].targets },
              manaPlan: solved.selections, actionKey: key, capKey: key, cardId: card.id, cardName: card.name,
              label: `Boast with ${card.name}`, weight: 26,
            })
          }
        }
      }
    }

    if (Array.isArray(kw.exhaust)) {
      for (const entry of kw.exhaust) {
        if (!entry || entry.used || ((entry.sorcerySpeed || entry.sorceryOnly) && !canSorcery)) continue
        const idx = entry.abilityIndex ?? 0
        const key = `kw:${card.id}:exhaust:${idx}`
        if ((activationCounts.get(key) ?? 0) >= 1 || failedKeys.has(key)) continue
        let tPayload = {}
        if (entry.targetFilter === 'anyDamageTarget') {
          const tvs = pickInitialTargetVariantsForSpell(seats, turnState, seat, card, { targetKind: 'any' }, rng, { maxVariants: 1, polarityOverride: 'hostile' })
          if (tvs.length === 0) continue
          tPayload = tvs[0].targets
        } else if (entry.targetPlayerChoice === 'anyNumber') {
          tPayload = { targetSeatIds: seats.filter((s) => s.id !== seat.id && s.occupied !== false && !s.isEliminated).map((s) => s.id) }
        }
        const solved = solveManaForCost(seats, seat, entry.manaCost ?? {}, { turnState })
        if (!solved.canPay) continue
        actions.push({
          kind: 'activate-keyword-ability', event: 'activate-keyword-ability',
          payload: { cardId: card.id, abilityName: 'exhaust', exhaustAbilityIndex: idx, ...(entry.manaCostX ? { exhaustXValue: 1 } : {}), ...tPayload },
          manaPlan: solved.selections, actionKey: key, capKey: key, cardId: card.id, cardName: card.name,
          label: `Activate Exhaust #${idx} on ${card.name}`, weight: 27,
        })
      }
    }
  }

  if (canSorcery) {
    for (const card of seat.graveyardCards ?? []) {
      const kw = card.rulesKeywordAbilities
      if (!kw || typeof kw !== 'object') continue
      for (const kwName of ['unearth', 'embalm', 'eternalize', 'encore']) {
        const def = kw[kwName]
        if (!def || (def.energyCost ?? 0) > (seat.energyCounters ?? 0) || (kwName !== 'unearth' && !isCreature(card))) continue
        const key = `kw:${card.id}:${kwName}`
        if ((activationCounts.get(key) ?? 0) >= 1 || failedKeys.has(key)) continue
        const solved = solveManaForCost(seats, seat, def.manaCost ?? {}, { turnState })
        if (!solved.canPay) continue
        actions.push({
          kind: 'activate-keyword-ability', event: 'activate-keyword-ability',
          payload: { cardId: card.id, abilityName: kwName },
          manaPlan: solved.selections, actionKey: key, capKey: key, cardId: card.id, cardName: card.name,
          label: `Activate ${kwName} on ${card.name} (graveyard)`, weight: 28,
        })
      }
    }
  }

  if (expand) {
    for (const card of seat.handCards ?? []) {
      if (card.rulesCycling?.manaCost) {
        const key = `cycle:${card.id}`
        if (!failedKeys.has(key) && (activationCounts.get(key) ?? 0) < 1) {
          const solved = solveManaForCost(seats, seat, card.rulesCycling.manaCost, { turnState })
          if (solved.canPay) {
            actions.push({
              kind: 'cycle-card', event: 'cycle-card', payload: { cardId: card.id },
              manaPlan: solved.selections, actionKey: key, capKey: key, cardId: card.id, cardName: card.name,
              label: `Cycle ${card.name}`, weight: 14,
            })
          }
        }
      }
      if (card.rulesKeywordAbilities?.plot && canSorcery) {
        const key = `kw:${card.id}:plot`
        if (!failedKeys.has(key) && (activationCounts.get(key) ?? 0) < 1) {
          const solved = solveManaForCost(seats, seat, card.rulesKeywordAbilities.plot.manaCost ?? {}, { turnState })
          if (solved.canPay) {
            actions.push({
              kind: 'activate-keyword-ability', event: 'activate-keyword-ability',
              payload: { cardId: card.id, abilityName: 'plot' },
              manaPlan: solved.selections, actionKey: key, capKey: key, cardId: card.id, cardName: card.name,
              label: `Plot ${card.name}`, weight: 16,
            })
          }
        }
      }
    }
  }

  if (canSorcery && seat.companionCard && !seat.companionHasBeenCast) {
    const key = `companion:${seat.companionCard.id}`
    if (!failedKeys.has(key) && (activationCounts.get(key) ?? 0) < 1) {
      const solved = solveManaForCost(seats, seat, { generic: 3 }, { turnState })
      if (solved.canPay) {
        actions.push({
          kind: 'cast-companion', event: 'cast-companion', payload: {},
          manaPlan: solved.selections, actionKey: key, capKey: key, cardId: seat.companionCard.id,
          cardName: seat.companionCard.name, label: `Put Companion ${seat.companionCard.name} into hand ({3})`, weight: 18,
        })
      }
    }
  }

  return actions
}
