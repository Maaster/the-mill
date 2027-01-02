import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import {
  FILTER_READS,
  FIXED_SELECTORS,
  LAYER_WRITES,
  colorsInclude,
  effectLayer,
  engineStaticContext,
  findBattlefieldCard,
  findEffectSource,
  hasCreatureSubtype,
  isAbilityRemoval,
  isCreature,
  state,
} from './shared.mjs'

function filterReads(filter, reads) {
  if (Array.isArray(filter)) {
    for (const entry of filter) filterReads(entry, reads)
  } else if (filter && typeof filter === 'object') {
    for (const [key, value] of Object.entries(filter)) {
      if (FILTER_READS[key]) reads.add(FILTER_READS[key])
      if (['anyOf', 'allOf', 'not'].includes(key)) filterReads(value, reads)
    }
  }
  return reads
}

// The characteristics an effect reads to decide what it applies to.
function effectReads(effect) {
  if (effect.targetCardId || effect.lockedObjects || FIXED_SELECTORS.has(effect.targetSelector)) return new Set()
  // Engine filters usually test card types even when they name none.
  if (effect.affected) return filterReads(effect.affected, new Set(['type']))
  return new Set(['type', 'color', 'control', 'name'])
}

// Whether an ability-removing effect applies to a permanent, judged from the
// permanent's characteristics at the start of the effect's layer.
function removalAppliesTo(removal, card, continuousEffects, seats, turnState, deriveCardCharacteristics, activeCache = null) {
  if (activeCache?.byRemovalApplies) {
    let row = activeCache.byRemovalApplies.get(removal)
    if (row?.has(card)) return row.get(card)
    const probe = { layer: effectLayer(removal), dependency: removal, changed: false }
    state.probeDepth += 1
    try {
      deriveCardCharacteristics(card, continuousEffects, seats, turnState, { dependencyProbe: probe })
    } finally {
      state.probeDepth -= 1
    }
    if (!row) {
      row = new Map()
      activeCache.byRemovalApplies.set(removal, row)
    }
    row.set(card, probe.changed)
    return probe.changed
  }
  const probe = { layer: effectLayer(removal), dependency: removal, changed: false }
  state.probeDepth += 1
  try {
    deriveCardCharacteristics(card, continuousEffects, seats, turnState, { dependencyProbe: probe })
  } finally {
    state.probeDepth -= 1
  }
  return probe.changed
}

const NON_SUBTYPE_AFFECTED_KEYS = new Set([
  'types',
  'anyTypes',
  'supertypes',
  'controller',
  'another',
  'tapped',
  'token',
  'nontoken',
  'colorless',
  'multicolored',
  'hasColor',
])

function affectedIgnoresAddedSubtypes(filter) {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) return false
  return Object.entries(filter).every(([key, val]) => {
    if (NON_SUBTYPE_AFFECTED_KEYS.has(key)) return true
    if (key === 'not') return affectedIgnoresAddedSubtypes(val)
    if (key === 'anyOf' || key === 'allOf') return Array.isArray(val) && val.every(affectedIgnoresAddedSubtypes)
    return false
  })
}

function isPureAddSubtypeOperation(op) {
  if (!op || typeof op !== 'object') return false
  return op.type === 'addSubtype'
    || op.type === 'addLandSubtype'
    || op.type === 'chosenCreatureTypeToAffected'
    || (op.type === 'fromSourceChoice' && op.what === 'addCreatureType')
}

// 613.8a: `dependent` depends on `dependency` (same layer) if applying
// `dependency` would change what `dependent` applies to. Each permanent
// (and this card) is checked from its characteristics at the start of the
// layer. Effects that remove abilities do not exist yet, so a dependency on
// an ability's existence cannot arise; one that changes only what an effect
// does to its objects (a counted amount) is not checked.
export function effectDependsOn(dependent, dependency, card, continuousEffects, seats, turnState, deriveCardCharacteristics, activeCache = null) {
  const layer = effectLayer(dependent)
  const writes = LAYER_WRITES[layer]
  if (!writes || effectLayer(dependency) !== layer) return false
  // Existence: the dependency removes the abilities of the dependent's
  // source.
  if (isAbilityRemoval(dependency) && dependent.isCardRuleEffect === true) {
    const source = findBattlefieldCard(seats, dependent.sourceCardId)?.card
    if (source && removalAppliesTo(dependency, source, continuousEffects, seats, turnState, deriveCardCharacteristics, activeCache)) return true
  }
  const reads = effectReads(dependent)
  // The copy layer changes everything, including the name.
  if (reads.size === 0 || (writes !== 'all' && !reads.has(writes))) return false
  // Adding a subtype (Prismatic Omen, Arcane Adaptation, Dryad of the Ilysian Grove, tribal subtype grants) never alters card types or supertypes.
  if (
    isPureAddSubtypeOperation(dependency.operation)
    && dependent.affected
    && !dependent.when
    && !dependent.condition
    && affectedIgnoresAddedSubtypes(dependent.affected)
  ) {
    return false
  }
  const objects = seats.flatMap((seat) => seat.battlefieldCards ?? [])
  if (!objects.some((object) => object.id === card.id)) objects.push(card)
  const probe = { layer, dependent, dependency, changed: false }
  // Derivations nested inside a probe do not look for dependencies again.
  state.probeDepth += 1
  try {
    for (const object of objects) {
      deriveCardCharacteristics(object, continuousEffects, seats, turnState, { dependencyProbe: probe })
      if (probe.changed) return true
    }
  } finally {
    state.probeDepth -= 1
  }
  return false
}

// Whether `from` depends on `to`, directly or through other effects.
function reaches(from, to, effects, depends) {
  const seen = new Set([from])
  const queue = [from]
  while (queue.length > 0) {
    const current = queue.shift()
    for (const other of effects) {
      if (seen.has(other) || !depends(current, other)) continue
      if (other === to) return true
      seen.add(other)
      queue.push(other)
    }
  }
  return false
}

// Apply the effects layer by layer (613.1-613.7). Within a layer, effects
// apply in timestamp order (613.7), except that an effect waits for the
// effects it depends on (613.8a); effects in a dependency loop use
// timestamp order (613.8b). The order is re-determined after each effect is
// applied (613.8c). Whether an effect applies to the card is decided when
// it is applied.
export function applyLayeredEffects(effects, applies, apply, dependsOn, exists = () => true) {
  const existing = new Set()
  const layers = new Map()
  for (const effect of effects) {
    const layer = effectLayer(effect)
    layers.set(layer, [...(layers.get(layer) ?? []), effect])
  }
  for (const layer of [...layers.keys()].sort((first, second) => first - second)) {
    const remaining = layers.get(layer).slice()
      .sort((first, second) => {
        const diff = (first.timestamp ?? 0) - (second.timestamp ?? 0)
        if (diff !== 0) return diff
        // T2-B3 (CR 613.7): when one source both removes abilities and grants abilities at the same timestamp
        // (e.g. "loses all abilities and has indestructible"), removal applies before the grant.
        if (first.sourceCardId && first.sourceCardId === second.sourceCardId) {
          const firstRem = first.operation?.type === 'removeAllAbilities' ? 0 : 1
          const secondRem = second.operation?.type === 'removeAllAbilities' ? 0 : 1
          if (firstRem !== secondRem) return firstRem - secondRem
        }
        return 0
      })
    const memo = new Map()
    const depends = (dependent, dependency) => {
      if (!memo.has(dependent)) memo.set(dependent, new Map())
      const row = memo.get(dependent)
      if (!row.has(dependency)) row.set(dependency, dependsOn(dependent, dependency))
      return row.get(dependency)
    }
    while (remaining.length > 0) {
      const next = remaining.length === 1 || !dependsOn
        ? remaining[0]
        : remaining.find((effect) => remaining.every((other) => other === effect
          || !depends(effect, other) || reaches(other, effect, remaining, depends))) ?? remaining[0]
      remaining.splice(remaining.indexOf(next), 1)
      if (!exists(next, existing)) continue
      existing.add(next)
      if (applies(next)) apply(next)
    }
  }
}

// Whether the effect applies to this card, judged on its characteristics
// at the moment the effect is applied (after earlier layers and earlier
// effects in the same layer).
export function createEffectApplies(ctx) {
  const {
    card,
    continuousEffects,
    seats,
    turnState,
    derived,
    cardController,
    cardGraveyardOwner,
    deriveCardCharacteristics,
  } = ctx
  const b22Begun = new Set()
  return (effect) => {
    if (effect.targetCardId && effect.targetCardId !== card.id) return false
    if (effect.targetSelector === 'sourcePermanent' && effect.sourceCardId !== card.id) return false
    if (effect.lockedObjects
      && !effect.lockedObjects.some((object) => object.cardId === card.id && object.exits === (card.battlefieldExits ?? 0))) {
      return false
    }
    if (!findEffectSource(seats, effect, turnState)) return false
    // An engine condition ("as long as ...") the effect applies under.
    if (effect.when) {
      const whenCache = ctx.whenCache
      let holds
      if (whenCache?.has(effect)) {
        holds = whenCache.get(effect)
      } else {
        holds = Boolean(state.engineStatics.evaluateCondition && state.engineStatics.evaluateCondition(
          engineStaticContext(effect, continuousEffects, seats, turnState), effect.when))
        if (whenCache) whenCache.set(effect, holds)
      }
      if (!holds) return false
    }
    if (effect.condition?.type === 'duringOtherPlayersTurn'
      && (!Number.isSafeInteger(turnState.activeSeatId)
        || turnState.activeSeatId === effect.controllerSeatId)) return false
    if (effect.condition?.type === 'duringControllerTurn'
      && turnState.activeSeatId !== effect.controllerSeatId) return false
    if (effect.condition?.type === 'controllerControlsSubtype') {
      const source = findBattlefieldCard(seats, effect.sourceCardId)
      const sourceController = source?.seat
      if (!sourceController?.battlefieldCards?.some((controlledCard) =>
        hasCreatureSubtype(controlledCard, effect.condition.subtype))) {
        return false
      }
    }
    if (effect.condition?.type === 'controllerControlsNamedPermanentCountAtLeast') {
      const source = findBattlefieldCard(seats, effect.sourceCardId)
      if (!source || typeof effect.condition.cardName !== 'string'
        || !Number.isSafeInteger(effect.condition.minimum)
        || source.seat.battlefieldCards.filter((permanent) =>
          permanent.name === effect.condition.cardName).length < effect.condition.minimum) {
        return false
      }
    }
    if (effect.condition?.type === 'controllerControlsArtifactCountAtLeast') {
      const source = findBattlefieldCard(seats, effect.sourceCardId)
      if (!source || !Number.isSafeInteger(effect.condition.minimum)
        || source.seat.battlefieldCards.filter((permanent) =>
          /\bArtifact\b/i.test((permanent.type_line ?? '').split(/\s+[—-]\s+/, 1)[0])).length
          < effect.condition.minimum) {
        return false
      }
    }
    if (effect.condition?.type === 'sourceTapped'
      && findBattlefieldCard(seats, effect.sourceCardId)?.card.rotation !== 90) return false
    if (effect.condition?.type === 'sourceCounterCountAtLeast') {
      const source = findBattlefieldCard(seats, effect.sourceCardId)?.card
      if (!source
        || !Number.isSafeInteger(effect.condition.minimum)
        || getCounterAmount(source, effect.condition.counterType) < effect.condition.minimum) {
        return false
      }
    }
    if (effect.condition?.type === 'attachedCreatureTapped'
      || effect.condition?.type === 'attachedCreatureUntapped') {
      const source = findBattlefieldCard(seats, effect.sourceCardId)
      const attached = source?.card.attachedToCardId
        ? findBattlefieldCard(seats, source.card.attachedToCardId)
        : null
      if (!attached
        || (effect.condition.type === 'attachedCreatureTapped'
          ? attached.card.rotation !== 90
          : attached.card.rotation === 90)) return false
    }
    // B22 (613.6): the pieces of one static that began to apply to this object in an earlier layer keep applying in later ones
    // ("each noncreature artifact is an artifact creature with ...": the 7b piece applies although it is a creature by then).
    const begunKey = typeof effect.b22Ability === 'string' ? `${effect.sourceCardId}|${effect.b22Ability}` : null
    if (begunKey && b22Begun.has(begunKey)) return true
    if (effect.affected && begunKey) {
      const matches = Boolean(cardController && state.engineStatics.matchesObject) && state.engineStatics.matchesObject(
        { ...engineStaticContext(effect, continuousEffects, seats, turnState),
          characteristicsOverride: { cardId: card.id, characteristics: derived } },
        card, cardController, effect.affected)
      if (matches) b22Begun.add(begunKey)
      return matches
    }
    if (effect.affected) {
      return Boolean(cardController && state.engineStatics.matchesObject) && state.engineStatics.matchesObject(
        { ...engineStaticContext(effect, continuousEffects, seats, turnState),
          characteristicsOverride: { cardId: card.id, characteristics: derived } },
        card, cardController, effect.affected)
    }
    // RV43: the objects fixed as the effect began (611.2c).
    if (effect.lockedObjects) {
      return effect.lockedObjects.some((object) => object.cardId === card.id && object.exits === (card.battlefieldExits ?? 0))
    }
    if (effect.targetCardId) return effect.targetCardId === card.id
    if (effect.targetSelector === 'attachedCreature') {
      const source = findBattlefieldCard(seats, effect.sourceCardId)
      if (source?.card.attachedToCardId === card.id) return true
      // #407 (Solaflora, Intergalactic Icon): Auras and Equipment you control attached to Solaflora
      // affect other creatures you control as though attached to them.
      if (source && cardController && source.seat.id === cardController.id && isCreature(card, derived)
        && typeof state.cardHasRuleLookup === 'function') {
        const host = (cardController.battlefieldCards ?? []).find((perm) =>
          perm.id === source.card.attachedToCardId && perm.id !== card.id
          && state.cardHasRuleLookup(perm, 'shareAttachmentsCountersStickers') === true)
        if (host) return true
      }
      return false
    }
    if (effect.targetSelector === 'sourcePermanent') {
      return effect.sourceCardId === card.id
    }
    if (effect.targetSelector === 'allCards') return true
    if (effect.targetSelector === 'allPermanents') return cardController != null
    const isCreatureCard = isCreature(card, derived)
    const isLandCard = /\bLand\b/i.test(derived.typeLine)
    const baseTypeLine = (card.type_line ?? '').split('//', 1)[0].split(/\s+[—-]/, 1)[0]
    if (effect.targetSelector === 'creatureCardsInYourGraveyard') {
      return isCreatureCard && cardGraveyardOwner?.id === effect.controllerSeatId
    }
    const isNonlandPermanent = /\b(?:Artifact|Battle|Creature|Enchantment|Planeswalker)\b/i
      .test(baseTypeLine) && !/\bLand\b/i.test(baseTypeLine)
    if (effect.targetSelector === 'nonlandPermanentsYouControl') {
      return isNonlandPermanent && effect.controllerSeatId === cardController?.id
    }
    if (effect.targetSelector === 'nonlandPermanentSpellsYouControl') {
      return isNonlandPermanent && (turnState.stack ?? []).some((stackObject) =>
        stackObject.kind === 'spell'
        && stackObject.controllerSeatId === effect.controllerSeatId
        && stackObject.cardSnapshot?.id === card.id)
    }
    if (effect.targetSelector === 'nonlandPermanentCardsYouOwnOutsideBattlefield') {
      if (!isNonlandPermanent || cardController) return false
      const owner = seats.find((seat) => seat.id === card.ownerSeatId
        || [seat.handCards, seat.graveyardCards, seat.exileCards, seat.mainDeck]
          .some((zone) => zone?.some((item) => item.id === card.id)))
      return owner?.id === effect.controllerSeatId
    }
    if (effect.targetSelector === 'creatureTokens') {
      return isCreatureCard && card.isToken === true
    }
    if (effect.targetSelector === 'creatureSpellsYouCast') {
      if (!isCreatureCard || cardController) return false
      return (turnState.stack ?? []).some((item) =>
        item.kind === 'spell' && item.cardSnapshot?.id === card.id && item.controllerSeatId === effect.controllerSeatId)
    }
    if (effect.targetSelector === 'creatureCardsYouOwnOutsideBattlefieldOrStack') {
      if (!isCreatureCard || cardController) return false
      const onStack = (turnState.stack ?? []).some((item) => item.cardSnapshot?.id === card.id)
      if (onStack) return false
      const owner = seats.find((seat) => seat.id === card.ownerSeatId)
      return owner?.id === effect.controllerSeatId
        && [
          owner.handCards,
          owner.graveyardCards,
          owner.exileCards,
          owner.mainDeck,
          [owner.commanderCard, owner.partnerCommanderCard, owner.companionCard, ...(owner.commandZoneCards ?? [])].filter(Boolean),
        ].some((zone) => zone?.some((item) => item.id === card.id))
    }
    if (effect.targetSelector === 'allLands') return isLandCard && Boolean(cardController)
    if (effect.targetSelector === 'swamps') {
      const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]/, 2)
      return isLandCard && /\bLand\b/i.test(cardTypes) && /\bSwamp\b/i.test(subtypeLine)
    }
    if (effect.targetSelector === 'permanentsOpponentsControl') {
      return cardController != null && effect.controllerSeatId !== cardController.id
    }
    if (effect.targetSelector === 'equipmentWithName') {
      return /\bEquipment\b/i.test(derived.typeLine)
        && Array.isArray(effect.cardNames)
        && effect.cardNames.some((name) =>
          typeof name === 'string'
          && name.toLocaleLowerCase('en') === derived.name?.toLocaleLowerCase('en'))
    }
    if (effect.targetSelector === 'equipmentYouControl') {
      return effect.controllerSeatId === cardController?.id
        && /\bEquipment\b/i.test(derived.typeLine)
    }
    if (effect.targetSelector === 'artifactsYouControl') {
      return effect.controllerSeatId === cardController?.id
        && /\bArtifact\b/i.test(derived.typeLine)
    }
    if (effect.targetSelector === 'otherArtifactsYouControl') {
      return card.id !== effect.sourceCardId
        && effect.controllerSeatId === cardController?.id
        && /\bArtifact\b/i.test(derived.typeLine)
    }
    if (effect.targetSelector === 'creaturesSharingColorWithAttachedCreature'
      || effect.targetSelector === 'creaturesSharingSubtypeWithAttachedCreature') {
      const source = findBattlefieldCard(seats, effect.sourceCardId)
      const equipped = source?.card.attachedToCardId
        ? findBattlefieldCard(seats, source.card.attachedToCardId)
        : null
      if (!isCreatureCard || !source || !equipped) return false
      const equippedCharacteristics = deriveCardCharacteristics(
        equipped.card,
        [],
        seats,
        turnState,
      )
      if (effect.targetSelector === 'creaturesSharingColorWithAttachedCreature') {
        return derived.colors.some((color) => equippedCharacteristics.colors.includes(color))
      }
      const attachedSubtypes = equippedCharacteristics.typeLine
        .split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/).filter(Boolean) ?? []
      const targetSubtypes = derived.typeLine
        .split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/).filter(Boolean) ?? []
      return (equippedCharacteristics.allCreatureTypes && derived.allCreatureTypes)
        || attachedSubtypes.some((subtype) => hasCreatureSubtype(card, subtype, derived))
        || targetSubtypes.some((subtype) =>
          hasCreatureSubtype(equipped.card, subtype, equippedCharacteristics))
    }
    if (effect.targetSelector === 'legendaryCreaturesYouControl'
      || effect.targetSelector === 'tappedLegendaryCreaturesYouControl') {
      return isCreatureCard
        && effect.controllerSeatId === cardController?.id
        && /\bLegendary\b/i.test(derived.typeLine)
        && (effect.targetSelector !== 'tappedLegendaryCreaturesYouControl'
          || card.rotation === 90 && card.id !== effect.sourceCardId)
        && (!effect.requiredColor || colorsInclude(derived.colors, effect.requiredColor))
    }
    if (effect.targetSelector === 'otherLegendaryPermanentsYouControl') {
      return card.id !== effect.sourceCardId
        && effect.controllerSeatId === cardController?.id
        && /\bLegendary\b/i.test(derived.typeLine)
    }
    if (!isCreatureCard) return false
    if (effect.targetSelector === 'multicoloredCreaturesYouControl') {
      return effect.controllerSeatId === cardController?.id && derived.colors.length > 1
    }
    if (effect.targetSelector === 'nontokenCreaturesYouControl') {
      return card.isToken !== true && effect.controllerSeatId === cardController?.id
    }
    if (effect.targetSelector === 'attackingCreatures') {
      return (turnState.attackers ?? []).some((attacker) => attacker.cardId === card.id)
    }
    if (effect.targetSelector === 'creaturesSharingColorWithControllerLibraryTop') {
      if (effect.controllerSeatId !== cardController?.id) return false
      const controller = seats.find((seat) => seat.id === effect.controllerSeatId)
      const topCard = controller?.mainDeck?.at(-1)
      if (!topCard) return false
      const topCharacteristics = deriveCardCharacteristics(
        topCard,
        continuousEffects,
        seats,
        turnState,
        { skipDynamicPowerToughness: true },
      )
      return isCreature(topCard, topCharacteristics)
        && derived.colors.some((color) => topCharacteristics.colors.includes(color))
    }
    if (effect.targetSelector === 'creatureTokensYouControl') {
      return card.isToken === true && effect.controllerSeatId === cardController?.id
    }
    if (effect.targetSelector === 'creaturesOfSubtypeYouControl') {
      return effect.controllerSeatId === cardController?.id
        && typeof effect.requiredSubtype === 'string'
        && hasCreatureSubtype(card, effect.requiredSubtype, derived)
    }
    if (effect.requiredColor && !colorsInclude(derived.colors, effect.requiredColor)) return false
    if (effect.requiredSourceChosenColor) {
      const source = findBattlefieldCard(seats, effect.sourceCardId)
      if (!source?.card.chosenManaColor
        || !colorsInclude(derived.colors, source.card.chosenManaColor)) return false
    }
    if (effect.requiredSourceChosenCreatureType) {
      const source = findBattlefieldCard(seats, effect.sourceCardId)
      if (!source?.card.chosenCreatureType
        || !hasCreatureSubtype(card, source.card.chosenCreatureType, derived)) return false
    }
    if (effect.targetSelector === 'allCreatures') {
      return effect.requiredSubtype === undefined
        || typeof effect.requiredSubtype === 'string' && hasCreatureSubtype(card, effect.requiredSubtype, derived)
    }
    if (effect.targetSelector === 'attackingCreaturesYouControl') {
      const attackingIds = new Set((turnState.attackers ?? []).map((attacker) => attacker.cardId))
      return effect.controllerSeatId === cardController?.id && attackingIds.has(card.id)
    }
    if (effect.targetSelector === 'creaturesAttackingController') {
      return (turnState.attackers ?? []).some((attacker) =>
        attacker.cardId === card.id
        && attacker.defenderSeatId === effect.controllerSeatId)
    }
    if (effect.targetSelector === 'equippedCreaturesYouControl') {
      return effect.controllerSeatId === cardController?.id
        && seats.some((seat) => seat.battlefieldCards.some((candidate) =>
          candidate.attachedToCardId === card.id
          && /\bEquipment\b/i.test(candidate.type_line ?? '')))
    }
    if (effect.targetSelector === 'creaturesYouControl') return effect.controllerSeatId === cardController?.id
    if (effect.targetSelector === 'colorlessCreaturesYouControl') {
      return effect.controllerSeatId === cardController?.id && derived.colors.length === 0
    }
    if (effect.targetSelector === 'otherCreaturesYouControl') {
      return effect.controllerSeatId === cardController?.id
        && effect.sourceCardId !== card.id
        && (effect.requiredSubtype === undefined
          || hasCreatureSubtype(card, effect.requiredSubtype, derived))
    }
    if (effect.targetSelector === 'otherArtifactCreaturesYouControl') {
      return effect.controllerSeatId === cardController?.id
        && effect.sourceCardId !== card.id
        && /\bArtifact\b/i.test(derived.typeLine.split(/\s+[—-]/, 1)[0])
        && /\bCreature\b/i.test(derived.typeLine.split(/\s+[—-]/, 1)[0])
    }
    if (effect.targetSelector === 'otherCreaturesExceptAttachedYouControl') {
      const source = findBattlefieldCard(seats, effect.sourceCardId)
      return effect.controllerSeatId === cardController?.id
        && effect.sourceCardId !== card.id
        && source?.card.attachedToCardId !== card.id
    }
    if (effect.targetSelector === 'creaturesOpponentsControl') {
      return effect.controllerSeatId !== cardController?.id
    }
    return false
  }
}

// Static abilities whose source has lost its abilities do not exist
// (613.8a "existence"), except that an ability whose effect began to apply
// in an earlier layer keeps applying (613.6). Pieces of one ability share
// an `ability` key.
export function createEffectExists(ctx) {
  const { continuousEffects, seats, turnState, deriveCardCharacteristics, activeCache } = ctx
  let removals
  if (activeCache) {
    activeCache.removals ??= continuousEffects.filter(isAbilityRemoval)
    removals = activeCache.removals
  } else {
    removals = continuousEffects.filter(isAbilityRemoval)
  }
  const begun = new Set()
  const localMemo = activeCache ? null : new Map()
  const removes = (removal, source) => {
    if (activeCache) {
      return removalAppliesTo(removal, source, continuousEffects, seats, turnState, deriveCardCharacteristics, activeCache)
    }
    const key = `${removal.id}|${source.id}`
    if (!localMemo.has(key)) {
      localMemo.set(key, removalAppliesTo(removal, source, continuousEffects, seats, turnState, deriveCardCharacteristics, null))
    }
    return localMemo.get(key)
  }
  return (effect, existing) => {
    if (removals.length === 0 || effect.isCardRuleEffect !== true || typeof effect.sourceCardId !== 'string') return true
    const key = effect.ability === undefined ? null : `${effect.sourceCardId}|${effect.ability}`
    if (key && begun.has(key)) return true
    const source = findBattlefieldCard(seats, effect.sourceCardId)?.card
    const exists = !source || !removals.some((removal) => removal !== effect && existing.has(removal)
      && removes(removal, source))
    if (exists && key) begun.add(key)
    return exists
  }
}
