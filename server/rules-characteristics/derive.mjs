// B16: a granted afterlife, rampage, renown or bushido number (getKeywordValue).
import { isGrantableNumericKeyword } from '../engine/keyword-counters.mjs'
import { keepCantBeBlocked, setsCantBeBlocked } from '../engine/combat-restrictions.mjs'
import { buildP65eLayeredEffects } from '../engine/domains/zone-statics-and-locks.mjs'
import { applyStickerLayerEffect, buildStickerLayerEffects } from '../engine/sticker-layers.mjs'
import { applyAttachedModifiers } from './attachments.mjs'
import {
  applyLayeredEffects,
  createEffectApplies,
  createEffectExists,
  effectDependsOn,
} from './effect-matching.mjs'
import { applyAbilityEffect, buildKeywordCounterEffects } from './layer-abilities.mjs'
import { applyPowerToughnessEffect, applyPtCounters } from './layer-pt.mjs'
import {
  applyCopyTextTypeColorEffect,
  initializeDerivedCharacteristics,
} from './layers-copy-type-color.mjs'
import {
  applyPostLayerColorStatics,
  applyPostLayerKeywordStatics,
  applyPostLayerMetadata,
  applyPostLayerPowerToughnessStatics,
  applyPostLayerTextStatics,
  applyPostLayerTypeStatics,
} from './post-layer-statics.mjs'
import {
  chosenOperation,
  effectLayer,
  findBattlefieldCard,
  hasCreatureSubtype,
  isAbilityRemoval,
  isCreature,
  readsStaticCda,
  readsStaticNonCda,
  state,
} from './shared.mjs'

const abilityLossInProgress = new Set()
let abilityLossCycleCounter = 0

// 'all' when the permanent has lost all its abilities, 'rulesText' when a
// basic land type replaced its rules text (305.7: it keeps its land types'
// mana abilities), otherwise null.
export function abilityLoss(card, seats, turnState) {
  const effects = turnState?.continuousEffects ?? []
  if (!card) return null
  const frame = resolveCacheFrame(seats, turnState, effects)
  if (frame) {
    frame.removals ??= effects.filter(isAbilityRemoval)
    if (frame.removals.length === 0) return null
  } else if (!effects.some(isAbilityRemoval)) {
    return null
  }
  if (typeof card.id === 'string' && abilityLossInProgress.has(card.id)) {
    abilityLossCycleCounter += 1
    return null
  }
  if (
    state.probeDepth === 0
    && !state.evaluatingBasePtQuantity
    && frame
  ) {
    const askingThisCard = frame === frame.root && typeof card.id === 'string' && state.hasManaAbilityAskingIds.has(card.id)
    const cached = askingThisCard
      ? (state.hasManaAbilityAskingIds.size === 1 ? frame.byCardAskingMana.get(card) : undefined)
      : frame.byCard.get(card)
    if (cached) {
      return cached.derived.abilitiesRemoved === true ? 'all' : cached.derived.rulesTextAbilitiesRemoved === true ? 'rulesText' : null
    }
  }
  if (typeof card.id === 'string') abilityLossInProgress.add(card.id)
  try {
    const derived = deriveCardCharacteristics(card, effects, seats, turnState)
    return derived.abilitiesRemoved === true ? 'all' : derived.rulesTextAbilitiesRemoved === true ? 'rulesText' : null
  } finally {
    if (typeof card.id === 'string') abilityLossInProgress.delete(card.id)
  }
}

// A permanent whose own static, triggered, activated (other than a basic
// land type's mana ability), and replacement abilities do not function.
export function hasLostAllAbilities(card, seats, turnState) {
  return abilityLoss(card, seats, turnState) !== null
}

export function getKeywordValue(card, keyword, seats = [], turnState = {}) {
  if (card?.monumentToPerfectionAnimated === true
    && keyword.toLocaleLowerCase('en') === 'toxic') return 9
  if (keyword.toLocaleLowerCase('en') === 'station'
    && /\bSpacecraft\b/i.test(card?.type_line ?? '')
    && card?.keywords?.some((item) => typeof item === 'string'
      && item.toLocaleLowerCase('en') === 'station')) {
    const creatureThreshold = /\bartifact creature at ([1-9]\d*)\+/i.exec(String(card.oracle_text ?? ''))
    if (creatureThreshold) return Number(creatureThreshold[1])
    const thresholdLines = [...String(card.oracle_text ?? '').matchAll(/^\s*([1-9]\d*)\+\s*\|/gm)]
    const stationThreshold = thresholdLines.map((match) => Number(match[1]))
      .filter((amount) => Number.isSafeInteger(amount) && amount > 0)
    if (stationThreshold.length > 0) return Math.max(...stationThreshold)
  }
  if (keyword.toLocaleLowerCase('en') === 'firebending'
    && Number.isSafeInteger(card?.landGrantedFirebendingUntilEndOfTurn)
    && card.landGrantedFirebendingUntilEndOfTurn > 0) {
    return card.landGrantedFirebendingUntilEndOfTurn
  }
  if ((card?.isDisguisedFaceDown === true || card?.isCloakedFaceDown === true)
    && keyword.toLocaleLowerCase('en') === 'ward') return 2
  const faces = card?.card_faces
  const currentFace = Array.isArray(faces) && faces.length > 0
    ? faces[card.isTransformed === true ? 1 : 0]
    : null
  const values = currentFace?.keywordValues ?? card?.keywordValues
  const entry = values && typeof values === 'object' && !Array.isArray(values)
    ? Object.entries(values).find(([name]) =>
      name.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))
    : null
  const oracleTeamworkValue = keyword.toLocaleLowerCase('en') === 'teamwork'
    ? (() => {
      const m = String(currentFace?.oracle_text ?? card?.oracle_text ?? '').match(/\bTeamwork\s+(\d+)\b/i)
      return m ? Number(m[1]) : null
    })()
    : null
  const lowerKeyword = keyword.toLocaleLowerCase('en')
  const isGrantable = ['toxic', 'poisonous', 'frenzy', 'absorb'].includes(lowerKeyword)
    || isGrantableNumericKeyword(keyword)
  // A1G: the number a static ability granted (needs the game: without seats the printed number only).
  const grantedValue = seats.length > 0 && card && typeof card === 'object' && isGrantable
    ? deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).grantedKeywordValues?.[
      keyword.charAt(0).toLocaleUpperCase('en') + keyword.slice(1).toLocaleLowerCase('en')] ?? null : null
  const faceKeywords = currentFace?.keywords ?? card?.keywords
  const hasPrintedKeywordOnFace = !Array.isArray(faceKeywords)
    || faceKeywords.some((item) => typeof item === 'string' && item.toLocaleLowerCase('en') === lowerKeyword)
  const printedValue = (grantedValue === null || hasPrintedKeywordOnFace)
    && Number.isSafeInteger(entry?.[1]) && entry[1] >= 0 && entry[1] <= 999
    ? entry[1]
    : (Number.isSafeInteger(oracleTeamworkValue) && oracleTeamworkValue >= 1 && oracleTeamworkValue <= 99 ? oracleTeamworkValue : null)
  const attachedValues = Object.values(card?.attachedEquipmentModifiersBySourceId ?? {})
    .map((modifier) => modifier?.keywordValues)
    .filter((attached) => attached && typeof attached === 'object' && !Array.isArray(attached))
    .map((attached) => Object.entries(attached).find(([name]) =>
      name.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))?.[1])
    .filter((value) => Number.isSafeInteger(value) && value >= 0 && value <= 999)
  const powerBasedGrants = Object.values(card?.attachedEquipmentModifiersBySourceId ?? {})
    .filter((modifier) =>
      Array.isArray(modifier?.keywordValuesFromAttachedCreaturePower)
      && modifier.keywordValuesFromAttachedCreaturePower.some((name) =>
        typeof name === 'string'
        && name.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en')))
  if (printedValue === null && attachedValues.length === 0 && powerBasedGrants.length === 0 && grantedValue === null) {
    return null
  }
  const powerValue = powerBasedGrants.length > 0
    ? deriveCardCharacteristics(
      card,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    ).power
    : 0
  if (powerBasedGrants.length > 0 && !Number.isSafeInteger(powerValue)) return null
  const total = (printedValue ?? 0) + (grantedValue ?? 0)
    + attachedValues.reduce((sum, value) => sum + value, 0)
    + Math.max(0, powerValue ?? 0) * powerBasedGrants.length
  return total <= 999 ? total : null
}

export function getPartyMemberCount(seatId, seats, continuousEffects = [], turnState = {}) {
  const seat = seats.find((candidate) => candidate.id === seatId)
  if (!seat) return 0
  const partyMembers = []
  for (const candidate of seat.battlefieldCards ?? []) {
    const characteristics = deriveCardCharacteristics(
      candidate,
      continuousEffects,
      seats,
      turnState,
      { skipDynamicPowerToughness: true },
    )
    if (!isCreature(candidate, characteristics)) continue
    const roles = ['Cleric', 'Rogue', 'Warrior', 'Wizard']
      .filter((role) => hasCreatureSubtype(candidate, role, characteristics))
    if (roles.length > 0) partyMembers.push({ roles })
  }
  const partyMembersByRole = new Map()
  const assignPartyMember = (member, seenRoles = new Set()) => {
    for (const role of member.roles) {
      if (seenRoles.has(role)) continue
      seenRoles.add(role)
      const assignedMember = partyMembersByRole.get(role)
      if (!assignedMember || assignPartyMember(assignedMember, seenRoles)) {
        partyMembersByRole.set(role, member)
        return true
      }
    }
    return false
  }
  for (const member of partyMembers) assignPartyMember(member)
  return partyMembersByRole.size
}

export function countLandsWithSubtype(seats, subtype, turnState = {}, controllerSeatId, excludeCardId) {
  if (!Array.isArray(seats) || typeof subtype !== 'string' || subtype.length === 0) return 0
  const continuousEffects = turnState.continuousEffects ?? []
  return seats.reduce((count, seat) => {
    if (controllerSeatId !== undefined && seat.id !== controllerSeatId) return count
    return count + (seat.battlefieldCards ?? []).filter((card) => {
      if (card.id === excludeCardId) return false
      const typeLine = deriveCardCharacteristics(
        card,
        continuousEffects,
        seats,
        turnState,
      ).typeLine
      const [cardTypes, subtypes = ''] = typeLine.split(/\s+[—-]\s+/, 2)
      return /\bLand\b/i.test(cardTypes)
        && subtypes.split(/\s+/).some((candidate) =>
          candidate.toLocaleLowerCase('en') === subtype.toLocaleLowerCase('en'))
    }).length
  }, 0)
}

let activeDerivationCache = null

function createCacheFrame(seats, turnState, continuousEffects, root = null) {
  const frame = {
    seats,
    turnState,
    continuousEffects,
    byCard: new Map(),
    byCardSkipDyn: new Map(),
    byCardCdaSkip: new Map(),
    byCardAskingMana: new Map(),
    byCardSkipDeps: new Map(),
    byPlayerStatics: new Map(),
    byHasManaAbility: new Map(),
    byEffectWhen: new Map(),
    byEffectDepends: new Map(),
    byRemovalApplies: new Map(),
    removals: null,
    battlefieldIndex: null,
    root: null,
    staticViews: null,
  }
  frame.root = root ?? frame
  return frame
}

function frameMatches(frame, seats, turnState, continuousEffects) {
  if (!frame || frame.seats !== seats || frame.turnState !== turnState) return false
  if (continuousEffects === undefined) return true
  return continuousEffects === frame.continuousEffects
    || (continuousEffects.length === 0 && frame.continuousEffects.length === 0)
}

function resolveCacheFrame(seats, turnState, continuousEffects) {
  if (!activeDerivationCache || activeDerivationCache.seats !== seats) return null
  if (frameMatches(activeDerivationCache, seats, turnState, continuousEffects)) return activeDerivationCache
  const views = activeDerivationCache.staticViews
  if (!views) return null
  if (frameMatches(views.nonCda, seats, turnState, continuousEffects)) return views.nonCda
  if (frameMatches(views.cda, seats, turnState, continuousEffects)) return views.cda
  return null
}

state.getStaticTurnState = (seats, turnState, continuousEffects, isCda) => {
  const current = resolveCacheFrame(seats, turnState, continuousEffects)
  if (!current) return null
  const root = current.root
  root.staticViews ??= { nonCda: null, cda: null }
  // Algebraic idempotence: nonCda effects are a subset of cda effects, so any static
  // evaluation nested inside nonCda stays in nonCda; cda -> nonCda transitions to nonCda.
  const useNonCda = !isCda || current === root.staticViews.nonCda
  if (useNonCda) {
    if (!root.staticViews.nonCda) {
      const filtered = root.continuousEffects.filter(readsStaticNonCda)
      const subTurnState = { ...root.turnState, continuousEffects: filtered }
      const subFrame = createCacheFrame(seats, subTurnState, filtered, root)
      subFrame.battlefieldIndex = root.battlefieldIndex
      root.staticViews.nonCda = subFrame
    }
    return root.staticViews.nonCda.turnState
  }
  if (!root.staticViews.cda) {
    const filtered = root.continuousEffects.filter(readsStaticCda)
    const subTurnState = { ...root.turnState, continuousEffects: filtered }
    const subFrame = createCacheFrame(seats, subTurnState, filtered, root)
    subFrame.battlefieldIndex = root.battlefieldIndex
    root.staticViews.cda = subFrame
  }
  return root.staticViews.cda.turnState
}

export function getActiveDerivationCache(seats, turnState) {
  return resolveCacheFrame(seats, turnState, undefined)
}

function getBattlefieldIndex(cache) {
  if (!cache || !Array.isArray(cache.seats)) return null
  if (cache.battlefieldIndex) return cache.battlefieldIndex
  const seatByCardId = new Map()
  const attachmentsByTargetId = new Map()
  const ruleStatics = state.cardRuleStaticsLookup ? new Set() : null
  let hasLifecraftEngine = false
  let hasIllusionaryTerrain = false
  const lookupStatics = state.cardRuleStaticsLookup
  for (const seat of cache.seats) {
    for (const perm of seat.battlefieldCards ?? []) {
      if (perm && typeof perm.id === 'string') {
        seatByCardId.set(perm.id, seat)
      }
      if (typeof perm?.attachedToCardId === 'string') {
        let list = attachmentsByTargetId.get(perm.attachedToCardId)
        if (!list) {
          list = []
          attachmentsByTargetId.set(perm.attachedToCardId, list)
        }
        list.push({ seat, card: perm })
      }
      if (state.cardHasRuleLookup?.(perm, 'vehiclesAreChosenCreatureType') === true) hasLifecraftEngine = true
      if (typeof perm?.chosenSecondBasicLandType === 'string' && perm.chosenSecondBasicLandType.length > 0) {
        hasIllusionaryTerrain = true
      }
      if (ruleStatics) {
        const list = lookupStatics(perm)
        if (list) {
          for (let i = 0; i < list.length; i += 1) ruleStatics.add(list[i])
        }
      }
    }
  }
  cache.battlefieldIndex = {
    seatByCardId,
    attachmentsByTargetId,
    ruleStatics,
    hasLifecraftEngine,
    hasIllusionaryTerrain,
  }
  return cache.battlefieldIndex
}

export function withDerivationCache(seats, turnState, fn) {
  if (resolveCacheFrame(seats, turnState, turnState?.continuousEffects ?? [])) {
    return fn()
  }
  const previous = activeDerivationCache
  activeDerivationCache = createCacheFrame(seats, turnState, turnState?.continuousEffects ?? [])
  try {
    return fn()
  } finally {
    activeDerivationCache = previous
  }
}

export function deriveCardCharacteristics(
  card,
  continuousEffects = [],
  seats = [],
  turnState = {},
  options = {},
) {
  if (
    activeDerivationCache === null
    && Array.isArray(seats)
    && seats.length > 0
    && turnState !== null
    && typeof turnState === 'object'
    && Array.isArray(continuousEffects)
    && !options?.dependencyProbe
  ) {
    activeDerivationCache = createCacheFrame(seats, turnState, continuousEffects)
    try {
      return deriveCardCharacteristics(card, continuousEffects, seats, turnState, options)
    } finally {
      activeDerivationCache = null
    }
  }

  const resolvedFrame = resolveCacheFrame(seats, turnState, continuousEffects)
  const cycleCountAtStart = abilityLossCycleCounter
  const isSkipDepsMode = options?.skipDependencies === true || state.probeDepth > 0
  const isSingleAskingRootCard = (
    !isSkipDepsMode
    && resolvedFrame !== null
    && resolvedFrame === resolvedFrame.root
    && card !== null
    && typeof card === 'object'
    && typeof card.id === 'string'
    && state.hasManaAbilityAskingIds.size === 1
    && state.hasManaAbilityAskingIds.has(card.id)
    && !options?.skipDynamicPowerToughness
    && state.cdaEvaluating.size === 0
  )
  const canReadCardCache = (
    resolvedFrame !== null
    && card !== null
    && typeof card === 'object'
    && !options?.dependencyProbe
    && !state.evaluatingBasePtQuantity
    && !(typeof card.id === 'string' && abilityLossInProgress.has(card.id))
    && (!isSkipDepsMode || (!options?.skipDynamicPowerToughness && state.cdaEvaluating.size === 0 && state.hasManaAbilityAskingIds.size === 0))
    && (isSingleAskingRootCard || !(resolvedFrame === resolvedFrame.root && typeof card.id === 'string' && state.hasManaAbilityAskingIds.has(card.id)))
  )
  const canWriteCardCache = (
    resolvedFrame !== null
    && card !== null
    && typeof card === 'object'
    && !options?.dependencyProbe
    && !state.evaluatingBasePtQuantity
    && (!isSkipDepsMode || (!options?.skipDynamicPowerToughness && state.cdaEvaluating.size === 0 && state.hasManaAbilityAskingIds.size === 0))
    && (isSingleAskingRootCard || resolvedFrame !== resolvedFrame.root || state.hasManaAbilityAskingIds.size === 0)
  )
  const selectBucket = () => (
    isSkipDepsMode
      ? resolvedFrame.byCardSkipDeps
      : isSingleAskingRootCard
        ? resolvedFrame.byCardAskingMana
        : options?.skipDynamicPowerToughness === true
          ? resolvedFrame.byCardSkipDyn
          : state.cdaEvaluating.size > 0
            ? resolvedFrame.byCardCdaSkip
            : resolvedFrame.byCard
  )
  const readBucket = canReadCardCache ? selectBucket() : null
  if (readBucket) {
    const cached = readBucket.get(card)
    if (cached) {
      if (Array.isArray(options.collectAppliedEffects) && cached.appliedEffects.length > 0) {
        options.collectAppliedEffects.push(...cached.appliedEffects)
      }
      return cached.derived
    }
  }
  const cacheBucket = canWriteCardCache ? selectBucket() : null
  const capturedAppliedEffects = cacheBucket ? [] : null

  const battlefieldIndex = resolvedFrame
    ? getBattlefieldIndex(resolvedFrame.root)
    : (activeDerivationCache !== null && seats === activeDerivationCache.seats
      ? getBattlefieldIndex(activeDerivationCache.root)
      : null)
  const canWriteDependsCache = (
    resolvedFrame !== null
    && !options?.dependencyProbe
    && !isSkipDepsMode
    && !state.evaluatingBasePtQuantity
    && (resolvedFrame !== resolvedFrame.root || state.hasManaAbilityAskingIds.size === 0)
  )
  const ctx = {
    card,
    continuousEffects,
    seats,
    turnState,
    options,
    activeCache: resolvedFrame,
    whenCache: resolvedFrame ? resolvedFrame.byEffectWhen : null,
    derived: null,
    battlefieldController: null,
    battlefieldIndex,
    cardController: null,
    cardGraveyardOwner: null,
    counterModifier: 0,
    keywordsThatCannotBeGained: new Set(),
    blockAllKeywordGains: false,
    deriveCardCharacteristics,
    abilityLoss,
    getKeywordValue,
    getPartyMemberCount,
  }

  initializeDerivedCharacteristics(ctx)
  applyAttachedModifiers(ctx)

  const effectApplies = createEffectApplies(ctx)
  const applyEffect = (effect) => {
    const operation = effect.operation?.type === 'fromSourceChoice' ? chosenOperation(effect, seats) : effect.operation
    if (!operation || typeof operation.type !== 'string') return
    if (!effect.__ptCounters && !effect.__keywordCounter && !effect.__syntheticP65e) {
      if (Array.isArray(options.collectAppliedEffects)) {
        options.collectAppliedEffects.push({ effect, operation })
      }
      if (capturedAppliedEffects) {
        capturedAppliedEffects.push({ effect, operation })
      }
    }
    if (applyCopyTextTypeColorEffect(ctx, effect, operation)) return
    if (applyPowerToughnessEffect(ctx, effect, operation)) return
    applyAbilityEffect(ctx, effect, operation)
  }

  // A dependency probe (613.8a): with this card at the start of the probed
  // layer, does applying `dependency` change whether `dependent` applies?
  const effectExists = createEffectExists(ctx)

  const probe = options.dependencyProbe
  if (probe) {
    applyLayeredEffects(continuousEffects.filter((effect) => effectLayer(effect) < probe.layer),
      effectApplies, applyEffect, null, effectExists)
    if (probe.dependent === undefined) {
      probe.changed = effectApplies(probe.dependency)
      return ctx.derived
    }
    const before = effectApplies(probe.dependent)
    if (effectApplies(probe.dependency)) {
      applyEffect(probe.dependency)
      probe.changed = probe.changed || before !== effectApplies(probe.dependent)
    }
    return ctx.derived
  }

  let cantBeBlocked = false
  const keywordCounterEffects = [...buildKeywordCounterEffects(card)]
  // #407 (Solaflora, Intergalactic Icon): counters on Solaflora affect other creatures you control.
  if (ctx.battlefieldController && /\bCreature\b/i.test(card.type_line ?? '') && typeof state.cardHasRuleLookup === 'function') {
    for (const perm of ctx.battlefieldController.battlefieldCards ?? []) {
      if (perm.id !== card.id && (perm.keywordCounters || perm.counters) && state.cardHasRuleLookup(perm, 'shareAttachmentsCountersStickers', seats, turnState) === true) {
        keywordCounterEffects.push(...buildKeywordCounterEffects(perm))
      }
    }
  }
  const stickerLayerEffects = buildStickerLayerEffects(card, seats, state.cardHasRuleLookup)
  const p65eLayeredEffects = options.skipDynamicPowerToughness !== true
    ? buildP65eLayeredEffects(card, seats, turnState, {
      cardHasRule: state.cardHasRuleLookup,
      hasLostAllAbilities: (source) => hasLostAllAbilities(source, seats, turnState),
      isOnBattlefield: Boolean(ctx.battlefieldController),
    })
    : []
  const postLayerStages = [
    { __postLayerStage: 'text', layer: 30.5 },
    { __postLayerStage: 'type', layer: 40.5 },
    { __postLayerStage: 'color', layer: 50.5 },
    { __postLayerStage: 'ability', layer: 60.5 },
    { __postLayerStage: 'attachedPt', layer: 72.55 },
    { __postLayerStage: 'pt', layer: 72.6 },
  ]
  const layeredWithCounters = [
    ...continuousEffects,
    ...keywordCounterEffects,
    ...stickerLayerEffects,
    ...p65eLayeredEffects,
    ...postLayerStages,
    { __ptCounters: true, layer: 72.5 },
  ]
  const isSyntheticStage = (effect) => effect.__ptCounters === true
    || effect.__keywordCounter === true
    || effect.__stickerEffect === true
    || effect.__syntheticP65e === true
    || typeof effect.__postLayerStage === 'string'
  applyLayeredEffects(
    layeredWithCounters,
    (effect) => isSyntheticStage(effect) || effectApplies(effect),
    (effect) => {
      if (effect.__ptCounters === true) applyPtCounters(ctx)
      else if (effect.__stickerEffect === true) applyStickerLayerEffect(ctx, effect, isCreature)
      else if (effect.__postLayerStage === 'text') applyPostLayerTextStatics(ctx)
      else if (effect.__postLayerStage === 'type') applyPostLayerTypeStatics(ctx)
      else if (effect.__postLayerStage === 'color') applyPostLayerColorStatics(ctx)
      else if (effect.__postLayerStage === 'ability') applyPostLayerKeywordStatics(ctx)
      else if (effect.__postLayerStage === 'attachedPt') applyAttachedModifiers(ctx, { ptOnly: true })
      else if (effect.__postLayerStage === 'pt') applyPostLayerPowerToughnessStatics(ctx)
      else {
        applyEffect(effect)
        cantBeBlocked ||= setsCantBeBlocked(effect)
      }
    },
    options.skipDependencies === true || state.probeDepth > 0
      ? null
      : (dependent, dependency) => {
        if (isSyntheticStage(dependent) || isSyntheticStage(dependency)) return false
        const cacheMap = ctx.activeCache && ctx.battlefieldController ? ctx.activeCache.byEffectDepends : null
        if (cacheMap) {
          let row = cacheMap.get(dependent)
          if (row?.has(dependency)) return row.get(dependency)
          const depCycleStart = abilityLossCycleCounter
          const val = effectDependsOn(dependent, dependency, card, continuousEffects, seats, turnState, deriveCardCharacteristics, ctx.activeCache)
          if (canWriteDependsCache && abilityLossCycleCounter === depCycleStart) {
            if (!row) {
              row = new Map()
              cacheMap.set(dependent, row)
            }
            row.set(dependency, val)
          }
          return val
        }
        return effectDependsOn(dependent, dependency, card, continuousEffects, seats, turnState, deriveCardCharacteristics, ctx.activeCache)
      },
    (effect, existing) => isSyntheticStage(effect) || effectExists(effect, existing),
  )
  if (cantBeBlocked) keepCantBeBlocked(ctx.derived)

  applyPostLayerMetadata(ctx)
  if (cacheBucket && abilityLossCycleCounter === cycleCountAtStart) {
    cacheBucket.set(card, { derived: ctx.derived, appliedEffects: capturedAppliedEffects })
  }
  return ctx.derived
}
