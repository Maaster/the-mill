import { landConditionError } from '../engine/hideaway.mjs'
import { deriveCardCharacteristics, hasCreatureSubtype, isCreature } from '../rules-characteristics.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'

export function validateEarlyActivationConditions(seats, turnState, actorSeatId, seat, card, ability) {
  if (ability.restrictions.controlledSinceTurnStart === true
    && (turnState.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId?.[actorSeatId] ?? [])
      .includes(card.id)) {
    return { ok: false, error: 'That ability requires you to have controlled its source continuously since the beginning of your most recent turn.' }
  }
  if (ability.restrictions.noncreatureSpellCastThisTurn === true
    && !turnState.noncreatureSpellCastSeatIdsThisTurn?.includes(actorSeatId)) {
    return { ok: false, error: 'That ability requires you to have cast a noncreature spell this turn.' }
  }
  if (ability.restrictions.condition?.type === 'notYourTurn'
    && turnState.activeSeatId === actorSeatId) {
    return { ok: false, error: 'That land ability can only be activated during another player’s turn.' }
  }
  if (ability.restrictions.condition?.type === 'sourceIsCreature'
    && !isCreature(card, deriveCardCharacteristics(
      card, turnState.continuousEffects ?? [], seats, turnState,
    ))) {
    return { ok: false, error: 'That ability can only be activated while its source is a creature.' }
  }
  if (ability.restrictions.condition?.type === 'controlledCreatureFoughtThisTurn'
    && !seat.battlefieldCards.some((permanent) =>
      permanent.foughtTurnNumber === turnState.turnNumber
        && isCreature(permanent, deriveCardCharacteristics(
          permanent, turnState.continuousEffects ?? [], seats, turnState,
        )))) {
    return { ok: false, error: 'You need to control a creature that fought this turn.' }
  }
  if (ability.restrictions.condition?.type === 'sacrificedArtifactThisTurn'
    && turnState.artifactsSacrificedThisTurnBySeatId?.[actorSeatId] !== turnState.turnNumber) {
    return { ok: false, error: 'You need to have sacrificed an artifact this turn.' }
  }
  if (ability.restrictions.condition?.type === 'oilCounterChangedThisTurn'
    && turnState.oilCounterChangedThisTurn !== turnState.turnNumber) {
    return { ok: false, error: 'An oil counter must have been removed, or a permanent with an oil counter put into a graveyard, this turn.' }
  }
  if (ability.restrictions.condition?.type === 'cardLeftOwnGraveyardThisTurn'
    && turnState.cardLeftOwnGraveyardThisTurnBySeatId?.[actorSeatId] !== turnState.turnNumber) {
    return { ok: false, error: 'A card must have left your graveyard this turn.' }
  }
  if (ability.restrictions.condition?.type === 'tokenCreatedThisTurn'
    && turnState.tokensCreatedThisTurnBySeatId?.[actorSeatId] !== turnState.turnNumber) {
    return { ok: false, error: 'You must have created a token this turn.' }
  }
  if (ability.restrictions.condition?.type === 'creatureCardsInGraveyardAtLeast'
    && (seat.graveyardCards ?? []).filter((item) => item.isToken !== true
      && /\bCreature\b/i.test((item.type_line ?? '').split('//', 1)[0])).length
      < ability.restrictions.condition.minimum) {
    return { ok: false, error: 'You need six or more creature cards in your graveyard.' }
  }
  if (ability.restrictions.upkeepOnly === true && turnState.step !== 'upkeep') {
    return { ok: false, error: 'That land ability can only be activated during an upkeep step.' }
  }
  if (ability.endOfCombatOnly === true && turnState.step !== 'endOfCombat') {
    return { ok: false, error: 'That land ability can only be activated during the end of combat step.' }
  }
  return { ok: true }
}

export function validateActivationRestrictionConditions(seats, turnState, actorSeatId, seat, card, ability, xValue) {
  const condition = ability.restrictions.condition
  if (condition?.type === 'creaturesEnteredThisTurnAtLeast'
    && (turnState.creaturesEnteredThisTurnBySeatId?.[actorSeatId] ?? 0) < condition.minimum) {
    return {
      ok: false,
      error: `That ability requires at least ${condition.minimum} creatures to have entered under your control this turn.`,
    }
  }
  if (condition?.type === 'creatureDiedThisTurn' && (turnState.creaturesDiedThisTurn ?? 0) < 1) {
    return { ok: false, error: 'That ability requires a creature to have died this turn.' }
  }
  if (condition?.type === 'completedDungeon'
    && !(turnState.completedDungeonSeatIds ?? []).includes(actorSeatId)) {
    return { ok: false, error: 'That ability requires you to have completed a dungeon this game.' }
  }
  if (condition?.type === 'instantOrSorcerySpellCastThisTurn'
    && !(turnState.instantSorceryCastSeatIdsThisTurn ?? []).includes(actorSeatId)) {
    return { ok: false, error: 'That ability requires you to have cast an instant or sorcery spell this turn.' }
  }
  if (condition?.type === 'sourceCounterCountAtLeast'
    && getCounterAmount(card, condition.counterType) < condition.minimum) {
    return {
      ok: false,
      error: `That ability requires at least ${condition.minimum} ${condition.counterType} counters on it.`,
    }
  }
  if (condition?.type === 'sourceCounterCountAtMost'
    && getCounterAmount(card, condition.counterType) > condition.maximum) {
    return {
      ok: false,
      error: `That ability requires no more than ${condition.maximum} ${condition.counterType} counters on it.`,
    }
  }
  if (condition?.type === 'sourceHasExiledCard'
    && !seats.some((candidate) => (candidate.exileCards ?? []).some((exiledCard) =>
      exiledCard.exiledWithCardId === card.id))) {
    return { ok: false, error: 'That ability requires a card exiled with its source permanent.' }
  }
  if (condition?.type === 'sourceExiledArtifactManaValueEqualsX') {
    const imprinted = seats.flatMap((candidate) => candidate.exileCards ?? [])
      .find((exiledCard) => exiledCard.exiledWithCardId === card.id
        && exiledCard.id === card.imprintedCardId
        && /\bArtifact\b/i.test((exiledCard.type_line ?? '').split('//', 1)[0]))
    if (!imprinted || !Number.isSafeInteger(xValue) || xValue !== imprinted.cmc) {
      return { ok: false, error: 'X must equal the mana value of the artifact exiled with Prototype Portal.' }
    }
  }
  if (condition?.type === 'sourceImprintedCreatureManaValueEqualsX') {
    const imprinted = seats.flatMap((candidate) => candidate.exileCards ?? [])
      .find((exiledCard) => exiledCard.exiledWithCardId === card.id
        && exiledCard.id === card.imprintedCardId
        && /\bCreature\b/i.test((exiledCard.type_line ?? '').split('//', 1)[0]))
    if (!imprinted || !Number.isSafeInteger(xValue) || xValue !== imprinted.cmc) {
      return { ok: false, error: 'X must equal the mana value of the creature exiled with Soul Foundry.' }
    }
  }
  if (condition?.type === 'attractionVisitAvailable'
    && card.attractionVisitedTurnNumber === turnState.turnNumber) {
    return { ok: false, error: 'You have already visited this Attraction this turn.' }
  }
  if (condition?.type === 'controlledSameNameLandCountAtLeast') {
    const landsByName = new Map()
    for (const permanent of seat.battlefieldCards ?? []) {
      if (!/\bLand\b/i.test((permanent.type_line ?? '').split('—', 1)[0])) continue
      const name = permanent.name ?? ''
      landsByName.set(name, (landsByName.get(name) ?? 0) + 1)
    }
    if (![...landsByName.values()].some((count) => count >= condition.minimum)) {
      return { ok: false, error: `That ability requires at least ${condition.minimum} lands with the same name.` }
    }
  }
  if (condition?.type === 'distinctBasicSphereLocusLandNamesAtLeast') {
    const names = new Set((seat.battlefieldCards ?? [])
      .filter((permanent) => {
        const front = (permanent.type_line ?? '').split('//', 1)[0]
        const [types, subtypes = ''] = front.split('—', 2)
        return /\bLand\b/i.test(types)
          && (/\bBasic\b/i.test(types) || /\b(?:Sphere|Locus)\b/i.test(subtypes))
      })
      .map((permanent) => (permanent.name ?? '').toLocaleLowerCase('en'))
      .filter(Boolean))
    if (names.size < condition.minimum) {
      return { ok: false, error: `That ability requires at least ${condition.minimum} lands with different names among your basic, Sphere, and Locus lands.` }
    }
  }
  if (condition?.type === 'graveyardCount' && (seat.graveyardCards?.length ?? 0) < condition.minimum) {
    return { ok: false, error: `That ability requires at least ${condition.minimum} cards in your graveyard.` }
  }
  if (condition?.type === 'emptyHand' && (seat.handCards?.length ?? 0) > 0) {
    return { ok: false, error: 'That ability requires you to have no cards in your hand.' }
  }
  if (condition?.type === 'energyPaidOrLostAtLeast'
    && (turnState.energyPaidOrLostBySeatIdThisTurn?.[actorSeatId] ?? 0) < condition.minimum) {
    return { ok: false, error: `That ability requires at least ${condition.minimum} energy paid or lost this turn.` }
  }
  if (condition?.type === 'handSizeAtLeast' && (seat.handCards?.length ?? 0) < condition.minimum) {
    return { ok: false, error: `That ability requires at least ${condition.minimum} cards in your hand.` }
  }
  if (condition?.type === 'controlledPermanentColorsAtLeast') {
    const colors = new Set((seat.battlefieldCards ?? []).flatMap((permanent) =>
      deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState).colors ?? []))
    if (colors.size < condition.minimum) {
      return { ok: false, error: `That ability requires at least ${condition.minimum} colors among permanents you control.` }
    }
  }
  if (condition?.type === 'cityBlessing'
    && seat.hasCityBlessing !== true
    && (seat.battlefieldCards?.length ?? 0) < 10) {
    return { ok: false, error: 'That ability requires the city\'s blessing.' }
  }
  if (condition?.type === 'controlledCreaturePowerAtLeast'
    || condition?.type === 'controlledCreatureToughnessAtLeast') {
    const stat = condition.type === 'controlledCreaturePowerAtLeast' ? 'power' : 'toughness'
    const hasCreatureWithStat = seat.battlefieldCards.some((permanent) => {
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      return isCreature(permanent, characteristics)
        && Number.isSafeInteger(characteristics[stat])
        && characteristics[stat] >= condition.minimum
    })
    if (!hasCreatureWithStat) {
      return { ok: false, error: `That ability requires a creature with ${stat} ${condition.minimum} or greater.` }
    }
  }
  const landCondition = landConditionError(seats, turnState, actorSeatId, condition)
  if (landCondition) return { ok: false, error: landCondition }
  if (condition?.type === 'graveyardCardTypes') {
    const cardTypes = new Set((seat.graveyardCards ?? []).flatMap((graveyardCard) => {
      const typeLine = graveyardCard.type_line ?? ''
      const typeLineBeforeSubtypes = typeLine.split(/\s+[—-]\s+/, 1)[0]
      return typeLineBeforeSubtypes
        .split(/\s+/)
        .filter((type) =>
          ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Land', 'Planeswalker', 'Sorcery', 'Tribal']
            .includes(type))
    }))
    if (cardTypes.size < condition.minimum) {
      return {
        ok: false,
        error: `That ability requires at least ${condition.minimum} card types among cards in your graveyard.`,
      }
    }
  }
  if (condition?.type === 'caveCount') {
    const caveCount = (seat.battlefieldCards ?? []).filter((item) =>
      item.id !== card.id && /\bCave\b/i.test(item.type_line ?? '')).length
      + (seat.graveyardCards ?? []).filter((item) => /\bCave\b/i.test(item.type_line ?? '')).length
    if (caveCount < condition.minimum) {
      return { ok: false, error: `That ability requires at least ${condition.minimum} other Caves across your battlefield and graveyard.` }
    }
  }
  if (condition?.type === 'controlledPermanentTypeCountAtLeast') {
    const { permanentType, minimum } = condition
    const count = (seat.battlefieldCards ?? []).filter((permanent) => {
      const typeLine = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState).typeLine
      const [cardTypes = ''] = typeLine.split(/\s+[—-]\s+/, 2)
      return cardTypes.trim().split(/\s+/)
        .some((type) => type.toLocaleLowerCase('en') === permanentType)
    }).length
    if (count < minimum) {
      return { ok: false, error: `That ability requires you to control at least ${minimum} ${permanentType}s.` }
    }
  }
  if (condition?.type === 'controlledCreatureSubtype') {
    const { subtype } = condition
    if (typeof subtype !== 'string'
      || !seat.battlefieldCards.some((permanent) =>
        hasCreatureSubtype(
          permanent,
          subtype,
          deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState),
        ))) {
      return { ok: false, error: `That ability requires you to control a ${subtype} creature.` }
    }
  }
  if (condition?.type === 'controlledLegendaryCreature'
    && !seat.battlefieldCards.some((permanent) =>
      isCreature(permanent, deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState))
      && /\bLegendary\b/i.test(permanent.type_line ?? ''))) {
    return { ok: false, error: 'That ability requires you to control a legendary creature.' }
  }
  if (condition?.type === 'opponentPermanentTypeCountAtLeast') {
    const { permanentType, minimum } = condition
    const opponentHasRequiredCount = seats.some((opponent) => {
      if (opponent.id === actorSeatId || opponent.isEliminated === true) return false
      const count = (opponent.battlefieldCards ?? []).filter((permanent) => {
        const typeLine = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState).typeLine
        const [cardTypes = ''] = typeLine.split(/\s+[—-]\s+/, 2)
        return cardTypes.trim().split(/\s+/)
          .some((type) => type.toLocaleLowerCase('en') === permanentType)
      }).length
      return count >= minimum
    })
    if (!opponentHasRequiredCount) {
      return { ok: false, error: `That ability requires an opponent to control at least ${minimum} ${permanentType}s.` }
    }
  }
  if (condition?.type === 'opponentPoisonCountersAtLeast'
    && !seats.some((opponent) => opponent.id !== actorSeatId && !opponent.isEliminated
      && Number.isSafeInteger(opponent.poisonCounters)
      && opponent.poisonCounters >= condition.minimum)) {
    return {
      ok: false,
      error: `That ability requires an opponent to have at least ${condition.minimum} poison counters.`,
    }
  }
  if (condition?.type === 'controlledArtifactCountAtLeast') {
    const count = seat.battlefieldCards.filter((permanent) => {
      const typeLine = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState).typeLine
      return /\bArtifact\b/i.test(typeLine.split(/\s+[—-]/, 1)[0])
    }).length
    if (count < condition.minimum) {
      return { ok: false, error: `That ability requires you to control at least ${condition.minimum} artifacts.` }
    }
  }
  if (condition?.type === 'controlledSubtypeAtLeast') {
    const count = seat.battlefieldCards.filter((permanent) => {
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      const [types = '', subtypes = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
      return /\bCreature\b/i.test(types)
        && subtypes.split(/\s+/).some((subtype) =>
          subtype.toLocaleLowerCase('en') === condition.subtype.toLocaleLowerCase('en'))
    }).length
    if (count < condition.minimum) {
      return { ok: false, error: `That ability requires you to control a ${condition.subtype}.` }
    }
  }
  if (condition?.type === 'maxSpeed' && (seat.speed ?? 0) < condition.minimum) {
    return { ok: false, error: `That ability requires speed ${condition.minimum}.` }
  }
  if (condition?.type === 'chargeCountersAtLeast'
    && (Number.isSafeInteger(card.chargeCounters) ? card.chargeCounters : 0) < condition.minimum) {
    return { ok: false, error: `That ability requires at least ${condition.minimum} charge counters on this land.` }
  }
  if (condition?.type === 'unlockCountersAtLeast'
    && getCounterAmount(card, 'unlock') < condition.minimum) {
    return { ok: false, error: `That ability requires ${condition.minimum} unlock counters.` }
  }
  if (condition?.type === 'opponentHitByLegendaryCreatureThisTurn'
    && !(turnState.legendaryCreatureCombatDamageSeatIdsThisTurn ?? []).some((entry) =>
      entry.seatId === actorSeatId && entry.turnNumber === turnState.turnNumber)) {
    return { ok: false, error: 'An opponent must have been dealt combat damage by a legendary creature this turn.' }
  }
  if (condition?.type === 'controlledWhitePermanentCountAtLeast') {
    const count = seat.battlefieldCards.filter((permanent) => {
      const colors = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState).colors
      return colors.some((color) => ['W', 'white'].includes(color))
    }).length
    if (count < condition.minimum) {
      return { ok: false, error: `That ability requires at least ${condition.minimum} white permanents.` }
    }
  }
  if (condition?.type === 'controlledColorPermanentCountAtLeast') {
    const { color, minimum } = condition
    const colorCode = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[color]
    const count = seat.battlefieldCards.filter((permanent) => {
      const colors = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState).colors
      return colors.some((item) => item === color || item === colorCode)
    }).length
    if (count < minimum) {
      return { ok: false, error: `That ability requires at least ${minimum} ${color} permanents.` }
    }
  }
  if (ability.sacrificedCreatureStat !== undefined
    && (!['power', 'toughness'].includes(ability.sacrificedCreatureStat)
      || ability.cost.additionalPermanent?.action !== 'sacrifice'
      || !['cleric', 'creature'].includes(ability.cost.additionalPermanent.filter)
      || ability.cost.additionalPermanent.count !== 1)) {
    return { ok: false, error: 'That ability has an unsupported sacrificed-creature value.' }
  }
  if (condition?.type === 'opponentControlsTwoMoreLands') {
    const getLandCount = (player) => (player.battlefieldCards ?? []).filter((permanent) => {
      const typeLine = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState).typeLine
      return /\bLand\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
    }).length
    const ownLandCount = getLandCount(seat)
    const opponentHasLead = seats.some((opponent) =>
      opponent.id !== actorSeatId && opponent.resumeToken && !opponent.isEliminated
      && getLandCount(opponent) >= ownLandCount + 2)
    if (!opponentHasLead) {
      return { ok: false, error: 'That ability requires an opponent to control at least two more lands than you.' }
    }
  }
  if (condition?.type === 'controlledSubtypeCountAtLeast') {
    const count = seat.battlefieldCards.filter((permanent) =>
      hasCreatureSubtype(
        permanent,
        condition.subtype,
        deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState),
      )).length
    if (count < condition.minimum) {
      return {
        ok: false,
        error: `That ability requires you to control at least ${condition.minimum} ${condition.subtype}${condition.minimum === 1 ? '' : 's'}.`,
      }
    }
  }
  if (condition?.type === 'controlLegendaryCreature'
    && !seat.battlefieldCards.some((permanent) => {
      const typeLine = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState).typeLine
      return /\bLegendary\b/i.test(typeLine) && isCreature(permanent, { typeLine })
    })) {
    return { ok: false, error: 'That ability requires you to control a legendary creature.' }
  }
  if (condition?.type === 'creatureSubtypeEnteredThisTurn') {
    const { subtypes } = condition
    const enteredCreature = turnState.creatureSubtypeEntriesThisTurn?.some((entry) =>
      entry.seatId === actorSeatId
      && entry.subtypes.some((subtype) => subtypes.includes(subtype)))
    if (!enteredCreature) {
      return {
        ok: false,
        error: 'That ability requires a Bird, Frog, Otter, or Rat to have entered under your control this turn.',
      }
    }
  }
  return { ok: true }
}
