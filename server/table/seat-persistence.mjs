import { spellProgramSpendEffectError } from '../engine/mana-ability-helpers.mjs'
import { MAX_SPEED } from '../rules-engine.mjs'
import { sanitizeConspiracyAgenda } from '../rules-state/conspiracy-agenda.mjs'
import { isValidManaRestriction } from '../rules-mana/mana-restrictions.mjs'
import { sanitizeSideboardCards } from '../engine/sideboard.mjs'
import { sanitizeCardStickers, STICKER_SHEET_BY_NAME } from '../engine/stickers.mjs'
import { createEmptyManaCounters, MANA_COLORS } from '../../shared/mana-cost.ts'

const BASIC_LAND_TYPES = ['Island', 'Forest', 'Swamp', 'Plains', 'Mountain']
const FETCHABLE_BASIC_LANDS = [...BASIC_LAND_TYPES, 'Wastes']
const CYCLING_SEARCH_KINDS = [
  'land-subtype',
  'land-subtypes',
  'basic-land',
  'basic-land-subtypes',
  'card-type',
  'subtype',
  'mana-value',
  'creature-mana-value',
  'name',
  'basic-land-or-gate',
]
const LAND_MANA_SPEND_EFFECT_TYPES = new Set([
  'uncounterable',
  'hasteControlledCreaturesUntilEndOfTurn',
  'hasteSpellCreature',
  'hasteSpellCreatureUntilEndOfTurn',
  'plusOneCounterOnCreature',
  'commanderCastCounters',
  'creatureSpellScry',
  'commanderCastScry',
  'experienceCounter',
  'landCounter',
  'createDeepDishPizza',
])
const LAND_MANA_RESTRICTIONS = [
  'instant-or-sorcery',
  'second-spell',
  'land-source',
]

function sanitizePersistedCard(card, { withConspiracyAgenda = false } = {}) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return card
  const copy = { ...card }
  if (withConspiracyAgenda) {
    const conspiracyAgenda = sanitizeConspiracyAgenda(card.conspiracyAgenda, card)
    delete copy.conspiracyAgenda
    if (conspiracyAgenda) copy.conspiracyAgenda = conspiracyAgenda
  }
  const stickers = sanitizeCardStickers(card.stickers)
  delete copy.stickers
  if (stickers) copy.stickers = stickers
  return copy
}

function sanitizeLastAttractionRoll(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (!Number.isSafeInteger(value.result) || value.result < 1 || value.result > 6) return null
  return {
    turnNumber: Number.isSafeInteger(value.turnNumber) && value.turnNumber >= 0 ? value.turnNumber : 0,
    result: value.result,
    visitedCardIds: Array.isArray(value.visitedCardIds)
      ? value.visitedCardIds.filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 64).slice(0, 100)
      : [],
  }
}

function isValidLandManaSpendEffect(effect) {
  return effect && typeof effect === 'object'
    && (LAND_MANA_SPEND_EFFECT_TYPES.has(effect.type) || spellProgramSpendEffectError(effect) === null)
    && (effect.spellType === undefined
      || (typeof effect.spellType === 'string' && effect.spellType.length <= 40))
    && (effect.duration === undefined || ['permanent', 'untilEndOfTurn'].includes(effect.duration))
    && (effect.amount === undefined
      || (Number.isSafeInteger(effect.amount) && effect.amount > 0 && effect.amount <= 999))
    && (effect.count === undefined
      || (Number.isSafeInteger(effect.count) && effect.count > 0 && effect.count <= 999))
}

function sanitizePendingLandcycling(pending) {
  if (!pending || typeof pending.landType !== 'string'
    || pending.landType.length === 0 || pending.landType.length > 40
    || typeof pending.sourceCardName !== 'string'
    || !Array.isArray(pending.candidateCardIds)
    || (pending.candidateCardIds.length === 0 && pending.optionalSearch !== true)
    || pending.candidateCardIds.length > 1000
    || !pending.candidateCardIds.every((id) => typeof id === 'string' && id.length > 0)) {
    return null
  }
  const searchKind = pending.searchKind ?? 'land-subtype'
  const searchValue = pending.searchValue ?? pending.landType
  const legacyLandcycling = pending.searchKind === undefined && BASIC_LAND_TYPES.includes(pending.landType)
  if ((!legacyLandcycling && !CYCLING_SEARCH_KINDS.includes(searchKind))
    || typeof searchValue !== 'string' || searchValue.length === 0 || searchValue.length > 40) {
    return null
  }
  const keyword = typeof pending.keyword === 'string' && pending.keyword.length > 0
    ? pending.keyword
    : `${pending.landType}cycling`
  if (keyword.length > 40) return null
  if (pending.destination !== undefined
    && !['hand', 'battlefield', 'battlefieldTapped', 'graveyard'].includes(pending.destination)) return null
  if (pending.searchDestinations !== undefined
    && (!Array.isArray(pending.searchDestinations) || pending.searchDestinations.length === 0
      || pending.searchDestinations.length > 100
      || !pending.searchDestinations.every((destination) =>
        ['hand', 'libraryTop', 'battlefield', 'battlefieldTapped', 'graveyard'].includes(destination))
      || !Number.isSafeInteger(pending.searchDestinationIndex)
      || pending.searchDestinationIndex < 0
      || pending.searchDestinationIndex > pending.searchDestinations.length)) return null
  if (pending.reveal !== undefined && typeof pending.reveal !== 'boolean') return null
  if (pending.followupSearchSeatId !== undefined
    && !Number.isSafeInteger(pending.followupSearchSeatId)) return null
  return {
    ...pending,
    searchKind,
    searchValue,
    keyword,
    ...(pending.optionalSearch === true ? { optionalSearch: true } : {}),
  }
}

function sanitizePhasedOutPermanentGroups(value, validSeatIds) {
  if (!Array.isArray(value)) return []
  return value.slice(0, 200).flatMap((group) => {
    if (typeof group?.id !== 'string' || group.id.length === 0 || group.id.length > 64
      || !Array.isArray(group.cards) || group.cards.length === 0 || group.cards.length > 500) return []
    const cards = group.cards.filter((entry) =>
      Number.isSafeInteger(entry?.controllerSeatId)
      && validSeatIds.has(entry.controllerSeatId)
      && Number.isSafeInteger(entry.battlefieldIndex)
      && entry.battlefieldIndex >= 0
      && typeof entry.card?.id === 'string'
      && entry.card.id.length > 0
      && entry.card.id.length <= 64).map((entry) => ({
        ...entry,
        card: sanitizePersistedCard(entry.card, { withConspiracyAgenda: true }),
      }))
    return cards.length > 0 ? [{
      id: group.id,
      ...(Number.isSafeInteger(group.ferrisWheelSeatId) && validSeatIds.has(group.ferrisWheelSeatId)
        ? { ferrisWheelSeatId: group.ferrisWheelSeatId } : {}),
      ...(typeof group.sourceCardId === 'string' && group.sourceCardId.length <= 64
        ? { sourceCardId: group.sourceCardId } : {}),
      cards,
    }] : []
  })
}

function sanitizeCommanderDamage(value, targetSeatId) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).flatMap(([sourceId, counters]) => {
    const sourceSeatId = Number(sourceId)
    if (!Number.isSafeInteger(sourceSeatId) || sourceSeatId === targetSeatId
      || !counters || typeof counters !== 'object') return []
    const commander = counters.commander
    const partner = counters.partner
    return [[sourceSeatId, {
      commander: Number.isSafeInteger(commander) && commander >= 0 ? commander : 0,
      partner: Number.isSafeInteger(partner) && partner >= 0 ? partner : 0,
    }]]
  }))
}

function sanitizeTopCardCastPermission(permission) {
  return permission && typeof permission.cardId === 'string' && permission.cardId.length > 0
    && permission.cardId.length <= 64 && Number.isSafeInteger(permission.turnNumber)
    ? { cardId: permission.cardId, turnNumber: permission.turnNumber }
    : null
}

export function hydrateSavedSeats(savedSeats, defaultSeats) {
  const validSeatIds = new Set(defaultSeats.map((seat) => seat.id))

  return defaultSeats.map((defaultSeat) => {
    const savedSeat = savedSeats.find((seat) => seat?.id === defaultSeat.id)
    if (!savedSeat || typeof savedSeat !== 'object') return defaultSeat

    const handCards = Array.isArray(savedSeat.handCards)
      ? savedSeat.handCards.map((card) => sanitizePersistedCard(card))
      : defaultSeat.handCards
    const pendingInspection = [
      'scry',
      'surveil',
      'explore',
      'reorder',
      'fertileThicket',
      'planarAtlas',
      'aladdinsLamp',
      'chooseToHand',
    ].includes(savedSeat.pendingInspection)
      ? savedSeat.pendingInspection
      : null
    const pendingInspectionTargetCardId = pendingInspection === 'explore'
      && typeof savedSeat.pendingInspectionTargetCardId === 'string'
      && savedSeat.pendingInspectionTargetCardId.length > 0
      && savedSeat.pendingInspectionTargetCardId.length <= 64
      ? savedSeat.pendingInspectionTargetCardId
      : undefined
    const pendingInspectionCount = Number.isInteger(savedSeat.pendingInspectionCount) && savedSeat.pendingInspectionCount > 0
      ? savedSeat.pendingInspectionCount
      : pendingInspection ? 1 : 0
    const manaCounters = Object.fromEntries(MANA_COLORS.map((color) => {
      const count = savedSeat.manaCounters?.[color]
      return [color, Number.isSafeInteger(count) && count >= 0 ? count : (defaultSeat.manaCounters?.[color] ?? 0)]
    }))
    const snowManaCounters = Object.fromEntries(MANA_COLORS.map((color) => {
      const count = savedSeat.snowManaCounters?.[color]
      return [color, Number.isSafeInteger(count) && count >= 0
        ? Math.min(count, manaCounters[color])
        : 0]
    }))
    const endOfTurnManaCounters = Object.fromEntries(MANA_COLORS.map((color) => {
      const count = savedSeat.endOfTurnManaCounters?.[color]
      return [color, Number.isSafeInteger(count) && count >= 0
        ? Math.min(count, manaCounters[color])
        : 0]
    }))
    const manaRestrictionKeys = [...new Set([
      ...LAND_MANA_RESTRICTIONS,
      ...Object.keys(savedSeat.restrictedManaCounters ?? {}).filter(isValidManaRestriction),
    ])]
    const restrictedManaCounters = Object.fromEntries(manaRestrictionKeys.map((restriction) => [
      restriction,
      Object.fromEntries(MANA_COLORS.map((color) => {
        const amount = savedSeat.restrictedManaCounters?.[restriction]?.[color]
        return [color, Number.isSafeInteger(amount) && amount >= 0 ? amount : 0]
      })),
    ]))
    const landManaProvenance = []
    const provenanceCount = new Map()
    if (Array.isArray(savedSeat.landManaProvenance)) {
      for (const entry of savedSeat.landManaProvenance.slice(0, 500)) {
        const restriction = entry?.spellRestriction
        if (!MANA_COLORS.includes(entry?.color)
          || typeof entry.sourceCardId !== 'string' || entry.sourceCardId.length > 64
          || typeof entry.sourceCardName !== 'string' || entry.sourceCardName.length > 120
          || !Number.isSafeInteger(entry.sourceSeatId)
          || !defaultSeats.some((seat) => seat.id === entry.sourceSeatId)
          || !isValidLandManaSpendEffect(entry.effect)
            && !(entry.manaSourceType === 'artifact'
              && (entry.artifactManaEffect === undefined
                || entry.artifactManaEffect === 'jadeOrbDragon'))
            && entry.fromTreasure !== true
          || (restriction !== undefined && !isValidManaRestriction(restriction))) continue
        const provenanceKey = `${restriction ?? 'unrestricted'}:${entry.color}`
        const available = restriction
          ? restrictedManaCounters[restriction][entry.color]
          : manaCounters[entry.color]
        const count = provenanceCount.get(provenanceKey) ?? 0
        if (count >= available) continue
        provenanceCount.set(provenanceKey, count + 1)
        landManaProvenance.push({
          color: entry.color,
          sourceCardId: entry.sourceCardId,
          sourceCardName: entry.sourceCardName,
          sourceSeatId: entry.sourceSeatId,
          ...(entry.manaSourceType === 'artifact' ? { manaSourceType: 'artifact' } : {}),
          ...(entry.fromTreasure === true ? { fromTreasure: true } : {}),
          ...(entry.artifactManaEffect
            ? { artifactManaEffect: entry.artifactManaEffect }
            : {}),
          ...(restriction ? { spellRestriction: restriction } : {}),
          ...(entry.effect ? { effect: structuredClone(entry.effect) } : {}),
          ...(Number.isSafeInteger(entry.activation) && entry.activation > 0 ? { activation: entry.activation } : {}),
        })
      }
    }
    return {
      ...defaultSeat,
      ownerSocketId: null,
      resumeToken: typeof savedSeat.resumeToken === 'string' ? savedSeat.resumeToken : null,
      playerName: typeof savedSeat.playerName === 'string' ? savedSeat.playerName : null,
      ...(typeof savedSeat.playerId === 'string' && savedSeat.playerId.length > 0 && savedSeat.playerId.length <= 64
        ? { playerId: savedSeat.playerId }
        : {}),
      ...(savedSeat.isAi === true ? { isAi: true } : {}),
      ...(savedSeat.aiConfig && typeof savedSeat.aiConfig === 'object'
        ? {
          aiConfig: {
            policy: typeof savedSeat.aiConfig.policy === 'string' ? savedSeat.aiConfig.policy.slice(0, 32) : 'v1',
            difficulty: ['easy', 'medium', 'hard'].includes(savedSeat.aiConfig.difficulty)
              ? savedSeat.aiConfig.difficulty
              : (['easy', 'medium', 'hard'].includes(savedSeat.aiConfig.policy)
                ? savedSeat.aiConfig.policy
                : null),
            ...(Number.isFinite(savedSeat.aiConfig.stepDelayMs) && savedSeat.aiConfig.stepDelayMs >= 10
              ? { stepDelayMs: Math.min(10000, Math.floor(savedSeat.aiConfig.stepDelayMs)) }
              : {}),
            ...(typeof savedSeat.aiConfig.deckName === 'string'
              ? { deckName: savedSeat.aiConfig.deckName.slice(0, 80) }
              : {}),
          },
        }
        : {}),
      ...(typeof savedSeat.autoPassEnabled === 'boolean'
        ? { autoPassEnabled: savedSeat.autoPassEnabled }
        : {}),
      isEliminated: savedSeat.isEliminated === true,
      mainDeck: Array.isArray(savedSeat.mainDeck) ? savedSeat.mainDeck : defaultSeat.mainDeck,
      ...(Number.isSafeInteger(savedSeat.startingDeckSize) && savedSeat.startingDeckSize >= 0
        ? { startingDeckSize: savedSeat.startingDeckSize }
        : (Number.isSafeInteger(defaultSeat.startingDeckSize) && defaultSeat.startingDeckSize >= 0
          ? { startingDeckSize: defaultSeat.startingDeckSize }
          : {})),
      sideboard: Array.isArray(savedSeat.sideboard) ? savedSeat.sideboard : defaultSeat.sideboard,
      ...(Array.isArray(savedSeat.sideboardCards) || Array.isArray(defaultSeat.sideboardCards)
        ? { sideboardCards: Array.isArray(savedSeat.sideboardCards)
          ? sanitizeSideboardCards(savedSeat.sideboardCards, defaultSeat.id)
          : defaultSeat.sideboardCards }
        : {}),
      fetchableBasicLands: Array.isArray(savedSeat.fetchableBasicLands)
        ? [...new Set(savedSeat.fetchableBasicLands.filter((type) => FETCHABLE_BASIC_LANDS.includes(type)))]
        : (defaultSeat.fetchableBasicLands ?? []),
      pendingDiscover: Number.isSafeInteger(savedSeat.pendingDiscover?.manaValue)
        && savedSeat.pendingDiscover.manaValue >= 0
        && typeof savedSeat.pendingDiscover.card?.id === 'string'
        ? savedSeat.pendingDiscover
        : null,
      pendingCascade: Number.isSafeInteger(savedSeat.pendingCascade?.manaValue)
        && savedSeat.pendingCascade.manaValue >= 0
        && typeof savedSeat.pendingCascade.card?.id === 'string'
        && Array.isArray(savedSeat.pendingCascade.exiledCards)
        && savedSeat.pendingCascade.exiledCards.every((card) => typeof card?.id === 'string')
        && savedSeat.pendingCascade.exiledCount === savedSeat.pendingCascade.exiledCards.length + 1
        ? savedSeat.pendingCascade
        : null,
      pendingMadness: typeof savedSeat.pendingMadness?.card?.id === 'string'
        ? savedSeat.pendingMadness
        : null,
      pendingLandcycling: sanitizePendingLandcycling(savedSeat.pendingLandcycling),
      attractionPile: Array.isArray(savedSeat.attractionPile) ? savedSeat.attractionPile : (defaultSeat.attractionPile ?? []),
      ...(Array.isArray(savedSeat.junkyardCards) && savedSeat.junkyardCards.length > 0
        ? { junkyardCards: savedSeat.junkyardCards }
        : Array.isArray(defaultSeat.junkyardCards) && defaultSeat.junkyardCards.length > 0
          ? { junkyardCards: defaultSeat.junkyardCards }
          : {}),
      ...(sanitizeLastAttractionRoll(savedSeat.lastAttractionRoll)
        ? { lastAttractionRoll: sanitizeLastAttractionRoll(savedSeat.lastAttractionRoll) }
        : {}),
      contraptionPile: Array.isArray(savedSeat.contraptionPile) ? savedSeat.contraptionPile : (defaultSeat.contraptionPile ?? []),
      ...(Array.isArray(savedSeat.scrapyardCards) && savedSeat.scrapyardCards.length > 0
        ? { scrapyardCards: savedSeat.scrapyardCards }
        : Array.isArray(defaultSeat.scrapyardCards) && defaultSeat.scrapyardCards.length > 0
          ? { scrapyardCards: defaultSeat.scrapyardCards }
          : {}),
      ...(Number.isSafeInteger(savedSeat.crankSprocket) && savedSeat.crankSprocket >= 1 && savedSeat.crankSprocket <= 3
        ? { crankSprocket: savedSeat.crankSprocket }
        : {}),
      ...(Array.isArray(savedSeat.planarDeck) && savedSeat.planarDeck.length > 0
        ? { planarDeck: savedSeat.planarDeck.filter((p) => p && typeof p === 'object' && typeof p.id === 'string').slice(0, 300) }
        : Array.isArray(defaultSeat.planarDeck) && defaultSeat.planarDeck.length > 0
          ? { planarDeck: defaultSeat.planarDeck }
          : {}),
      ...(Array.isArray(savedSeat.planarGraveyard) && savedSeat.planarGraveyard.length > 0
        ? { planarGraveyard: savedSeat.planarGraveyard.filter((p) => p && typeof p === 'object' && typeof p.id === 'string').slice(0, 300) }
        : Array.isArray(defaultSeat.planarGraveyard) && defaultSeat.planarGraveyard.length > 0
          ? { planarGraveyard: defaultSeat.planarGraveyard }
          : {}),
      commanderCard: typeof savedSeat.commanderCard?.id === 'string' ? sanitizePersistedCard(savedSeat.commanderCard) : null,
      partnerCommanderCard: typeof savedSeat.partnerCommanderCard?.id === 'string'
        ? sanitizePersistedCard(savedSeat.partnerCommanderCard)
        : null,
      commanderIds: Array.isArray(savedSeat.commanderIds)
        ? savedSeat.commanderIds.filter((id) => typeof id === 'string' && id.length <= 64).slice(0, 4)
        : [savedSeat.commanderCard?.id, savedSeat.partnerCommanderCard?.id].filter((id) => typeof id === 'string'),
      companionCard: typeof savedSeat.companionCard?.id === 'string' ? sanitizePersistedCard(savedSeat.companionCard) : null,
      companionHasBeenCast: savedSeat.companionHasBeenCast === true,
      commanderCount: Number.isSafeInteger(savedSeat.commanderCount) && savedSeat.commanderCount >= 0
        ? savedSeat.commanderCount
        : (defaultSeat.commanderCount ?? 0),
      partnerCount: Number.isSafeInteger(savedSeat.partnerCount) && savedSeat.partnerCount >= 0
        ? savedSeat.partnerCount
        : (defaultSeat.partnerCount ?? 0),
      manaCounters,
      endOfTurnManaCounters,
      snowManaCounters,
      restrictedManaCounters,
      landManaProvenance,
      experienceCounters: Number.isSafeInteger(savedSeat.experienceCounters)
        ? Math.max(0, Math.min(999999, savedSeat.experienceCounters))
        : (defaultSeat.experienceCounters ?? 0),
      ticketCounters: Number.isSafeInteger(savedSeat.ticketCounters)
        ? Math.max(0, Math.min(999999, savedSeat.ticketCounters))
        : (defaultSeat.ticketCounters ?? 0),
      ...(Array.isArray(savedSeat.stickerSheets) && savedSeat.stickerSheets.length > 0
        ? { stickerSheets: savedSeat.stickerSheets.filter((name) => typeof name === 'string' && STICKER_SHEET_BY_NAME.has(name)).slice(0, 3) }
        : Array.isArray(defaultSeat.stickerSheets) && defaultSeat.stickerSheets.length > 0
          ? { stickerSheets: defaultSeat.stickerSheets }
          : {}),
      commanderCastCounts: savedSeat.commanderCastCounts
        && typeof savedSeat.commanderCastCounts === 'object'
        && !Array.isArray(savedSeat.commanderCastCounts)
        ? Object.fromEntries(Object.entries(savedSeat.commanderCastCounts)
          .filter(([cardId, count]) => cardId.length <= 64
            && Number.isSafeInteger(count) && count >= 0 && count <= 999)
          .slice(0, 10))
        : (defaultSeat.commanderCastCounts ?? {}),
      commanderDamage: sanitizeCommanderDamage(savedSeat.commanderDamage, defaultSeat.id),
      ...(savedSeat.commanderDamageByCardId
        && typeof savedSeat.commanderDamageByCardId === 'object'
        && !Array.isArray(savedSeat.commanderDamageByCardId)
        ? {
          commanderDamageByCardId: Object.fromEntries(Object.entries(savedSeat.commanderDamageByCardId)
            .filter(([cardId, dmg]) => cardId.length > 0 && cardId.length <= 64
              && Number.isSafeInteger(dmg) && dmg > 0 && dmg <= 999999)
            .slice(0, 20)),
        }
        : {}),
      lifeTotal: Number.isFinite(savedSeat.lifeTotal) ? savedSeat.lifeTotal : defaultSeat.lifeTotal,
      speed: Number.isSafeInteger(savedSeat.speed) && savedSeat.speed >= 0
        ? Math.min(MAX_SPEED, savedSeat.speed)
        : Number.isSafeInteger(defaultSeat.speed) && defaultSeat.speed >= 0
          ? Math.min(MAX_SPEED, defaultSeat.speed)
          : 0,
      poisonCounters: Number.isSafeInteger(savedSeat.poisonCounters) && savedSeat.poisonCounters >= 0
        ? savedSeat.poisonCounters
        : (defaultSeat.poisonCounters ?? 0),
      energyCounters: Number.isSafeInteger(savedSeat.energyCounters) && savedSeat.energyCounters >= 0
        ? savedSeat.energyCounters
        : (defaultSeat.energyCounters ?? 0),
      radCounters: Number.isSafeInteger(savedSeat.radCounters) && savedSeat.radCounters >= 0
        ? savedSeat.radCounters
        : (defaultSeat.radCounters ?? 0),
      hasCityBlessing: savedSeat.hasCityBlessing === true,
      ...(savedSeat.hasEnduringStory === true ? { hasEnduringStory: true } : {}),
      ...(savedSeat.openingHandLockedIn === true ? { openingHandLockedIn: true } : {}),
      // B20: the names of the dungeons the player completed (309.7; "if you haven't completed Tomb of Annihilation").
      ...(Array.isArray(savedSeat.completedDungeonNames) ? { completedDungeonNames: savedSeat.completedDungeonNames
        .filter((name) => typeof name === 'string' && name.length > 0 && name.length <= 120).slice(0, 10) } : {}),
      // B20: the names of the cards the player cycled this game, with a count each ("cycled a card named Yidaro four or more times").
      ...(savedSeat.cycledCardNames && typeof savedSeat.cycledCardNames === 'object' && !Array.isArray(savedSeat.cycledCardNames)
        ? { cycledCardNames: Object.fromEntries(Object.entries(savedSeat.cycledCardNames).filter(([name, count]) =>
          name.length > 0 && name.length <= 120 && Number.isSafeInteger(count) && count > 0 && count <= 999).slice(0, 50)) } : {}),
      handCards,
      handCount: handCards.length,
      graveyardCount: Number.isInteger(savedSeat.graveyardCount) ? savedSeat.graveyardCount : defaultSeat.graveyardCount,
      graveyardCards: Array.isArray(savedSeat.graveyardCards)
        ? savedSeat.graveyardCards.map((card) => sanitizePersistedCard(card))
        : (defaultSeat.graveyardCards ?? []),
      exileCount: Number.isInteger(savedSeat.exileCount) ? savedSeat.exileCount : (defaultSeat.exileCount ?? 0),
      exileCards: Array.isArray(savedSeat.exileCards)
        ? savedSeat.exileCards.map((card) => sanitizePersistedCard(card))
        : (defaultSeat.exileCards ?? []),
      battlefieldCards: Array.isArray(savedSeat.battlefieldCards)
        ? savedSeat.battlefieldCards.map((card) => sanitizePersistedCard(card, { withConspiracyAgenda: true }))
        : defaultSeat.battlefieldCards,
      phasedOutPermanentGroups: sanitizePhasedOutPermanentGroups(
        savedSeat.phasedOutPermanentGroups,
        validSeatIds,
      ),
      pendingInspection,
      pendingInspectionCount,
      ...(pendingInspectionTargetCardId ? { pendingInspectionTargetCardId } : {}),
      ...(Number.isSafeInteger(savedSeat.planetariumLookAtTopCardTurnNumber)
        ? { planetariumLookAtTopCardTurnNumber: savedSeat.planetariumLookAtTopCardTurnNumber } : {}),
      ...(sanitizeTopCardCastPermission(savedSeat.planetariumTopCardPermission)
        ? { planetariumTopCardPermission: sanitizeTopCardCastPermission(savedSeat.planetariumTopCardPermission) } : {}),
      ...(sanitizeTopCardCastPermission(savedSeat.temporalAperturePermission)
        ? { temporalAperturePermission: sanitizeTopCardCastPermission(savedSeat.temporalAperturePermission) } : {}),
      ...(Array.isArray(savedSeat.aladdinsLampDrawReplacements) ? {
        aladdinsLampDrawReplacements: savedSeat.aladdinsLampDrawReplacements.filter((replacement) =>
          Number.isSafeInteger(replacement?.amount) && replacement.amount >= 1
          && Number.isSafeInteger(replacement?.turnNumber))
          .map((replacement) => ({ amount: replacement.amount,
            turnNumber: replacement.turnNumber,
            ...(typeof replacement.sourceCardId === 'string'
              ? { sourceCardId: replacement.sourceCardId } : {}) }))
      } : {}),
      ...(savedSeat.pendingAladdinsLampDraw
        && Number.isSafeInteger(savedSeat.pendingAladdinsLampDraw.remainingDrawCount)
          ? { pendingAladdinsLampDraw: { ...savedSeat.pendingAladdinsLampDraw } }
          : {}),
    }
  })
}

export function serializeSeatsForSave(seats) {
  return seats.map((seat) => ({
    id: seat.id,
    resumeToken: seat.resumeToken,
    playerName: seat.playerName,
    ...(typeof seat.playerId === 'string' && seat.playerId ? { playerId: seat.playerId } : {}),
    ...(seat.isAi === true ? { isAi: true } : {}),
    ...(seat.isAi === true && seat.aiConfig && typeof seat.aiConfig === 'object'
      ? { aiConfig: { ...seat.aiConfig } }
      : {}),
    ...(typeof seat.autoPassEnabled === 'boolean' ? { autoPassEnabled: seat.autoPassEnabled } : {}),
    isEliminated: seat.isEliminated === true,
    mainDeck: seat.mainDeck,
    ...(Number.isSafeInteger(seat.startingDeckSize) && seat.startingDeckSize >= 0
      ? { startingDeckSize: seat.startingDeckSize }
      : {}),
    sideboard: seat.sideboard,
    ...(Array.isArray(seat.sideboardCards) ? { sideboardCards: seat.sideboardCards } : {}),
    fetchableBasicLands: seat.fetchableBasicLands ?? [],
    pendingDiscover: seat.pendingDiscover ?? null,
    pendingCascade: seat.pendingCascade ?? null,
    pendingMadness: seat.pendingMadness ?? null,
    pendingLandcycling: seat.pendingLandcycling ?? null,
    attractionPile: seat.attractionPile ?? [],
    ...(Array.isArray(seat.junkyardCards) && seat.junkyardCards.length > 0 ? { junkyardCards: seat.junkyardCards } : {}),
    ...(sanitizeLastAttractionRoll(seat.lastAttractionRoll) ? { lastAttractionRoll: sanitizeLastAttractionRoll(seat.lastAttractionRoll) } : {}),
    contraptionPile: seat.contraptionPile ?? [],
    ...(Array.isArray(seat.scrapyardCards) && seat.scrapyardCards.length > 0 ? { scrapyardCards: seat.scrapyardCards } : {}),
    ...(Number.isSafeInteger(seat.crankSprocket) && seat.crankSprocket >= 1 && seat.crankSprocket <= 3 ? { crankSprocket: seat.crankSprocket } : {}),
    ...(Array.isArray(seat.planarDeck) && seat.planarDeck.length > 0
      ? { planarDeck: seat.planarDeck.filter((p) => p && typeof p === 'object' && typeof p.id === 'string').slice(0, 300) }
      : {}),
    ...(Array.isArray(seat.planarGraveyard) && seat.planarGraveyard.length > 0
      ? { planarGraveyard: seat.planarGraveyard.filter((p) => p && typeof p === 'object' && typeof p.id === 'string').slice(0, 300) }
      : {}),
    commanderCard: seat.commanderCard ? sanitizePersistedCard(seat.commanderCard) : null,
    partnerCommanderCard: seat.partnerCommanderCard ? sanitizePersistedCard(seat.partnerCommanderCard) : null,
    commanderIds: Array.isArray(seat.commanderIds) ? seat.commanderIds : [],
    companionCard: seat.companionCard ? sanitizePersistedCard(seat.companionCard) : null,
    companionHasBeenCast: seat.companionHasBeenCast === true,
    commanderCount: seat.commanderCount ?? 0,
    partnerCount: seat.partnerCount ?? 0,
    manaCounters: seat.manaCounters ?? createEmptyManaCounters(),
    endOfTurnManaCounters: seat.endOfTurnManaCounters ?? createEmptyManaCounters(),
    restrictedManaCounters: seat.restrictedManaCounters ?? {},
    snowManaCounters: seat.snowManaCounters ?? createEmptyManaCounters(),
    landManaProvenance: Array.isArray(seat.landManaProvenance) ? seat.landManaProvenance : [],
    experienceCounters: Number.isSafeInteger(seat.experienceCounters) ? seat.experienceCounters : 0,
    ticketCounters: Number.isSafeInteger(seat.ticketCounters) ? seat.ticketCounters : 0,
    ...(Array.isArray(seat.stickerSheets) && seat.stickerSheets.length > 0
      ? { stickerSheets: seat.stickerSheets }
      : {}),
    commanderCastCounts: seat.commanderCastCounts ?? {},
    commanderDamage: seat.commanderDamage ?? {},
    ...(seat.commanderDamageByCardId && typeof seat.commanderDamageByCardId === 'object'
      && Object.keys(seat.commanderDamageByCardId).length > 0
      ? { commanderDamageByCardId: seat.commanderDamageByCardId }
      : {}),
    lifeTotal: seat.lifeTotal,
    speed: Number.isSafeInteger(seat.speed) && seat.speed >= 0
      ? Math.min(MAX_SPEED, seat.speed)
      : 0,
    poisonCounters: seat.poisonCounters ?? 0,
    energyCounters: seat.energyCounters ?? 0,
    radCounters: seat.radCounters ?? 0,
    hasCityBlessing: seat.hasCityBlessing === true,
    ...(seat.hasEnduringStory === true ? { hasEnduringStory: true } : {}),
    ...(seat.openingHandLockedIn === true ? { openingHandLockedIn: true } : {}),
    ...(Array.isArray(seat.completedDungeonNames) ? { completedDungeonNames: seat.completedDungeonNames } : {}),
    ...(seat.cycledCardNames && typeof seat.cycledCardNames === 'object' ? { cycledCardNames: seat.cycledCardNames } : {}),
    handCards: (seat.handCards ?? []).map((card) => sanitizePersistedCard(card)),
    graveyardCount: seat.graveyardCount,
    graveyardCards: (seat.graveyardCards ?? []).map((card) => sanitizePersistedCard(card)),
    exileCount: seat.exileCount ?? 0,
    exileCards: (seat.exileCards ?? []).map((card) => sanitizePersistedCard(card)),
    battlefieldCards: (seat.battlefieldCards ?? []).map((card) => sanitizePersistedCard(card, { withConspiracyAgenda: true })),
    phasedOutPermanentGroups: (seat.phasedOutPermanentGroups ?? []).map((group) => ({
      id: group.id,
      ...(Number.isSafeInteger(group.ferrisWheelSeatId) ? { ferrisWheelSeatId: group.ferrisWheelSeatId } : {}),
      ...(typeof group.sourceCardId === 'string' ? { sourceCardId: group.sourceCardId } : {}),
      cards: group.cards.map((entry) => ({
        ...entry,
        card: sanitizePersistedCard(entry.card, { withConspiracyAgenda: true }),
      })),
    })),
    pendingInspection: seat.pendingInspection,
    pendingInspectionCount: seat.pendingInspectionCount ?? 0,
    ...(typeof seat.pendingInspectionTargetCardId === 'string' && seat.pendingInspectionTargetCardId
      ? { pendingInspectionTargetCardId: seat.pendingInspectionTargetCardId }
      : {}),
    ...(Number.isSafeInteger(seat.planetariumLookAtTopCardTurnNumber)
      ? { planetariumLookAtTopCardTurnNumber: seat.planetariumLookAtTopCardTurnNumber } : {}),
    ...(sanitizeTopCardCastPermission(seat.planetariumTopCardPermission)
      ? { planetariumTopCardPermission: sanitizeTopCardCastPermission(seat.planetariumTopCardPermission) } : {}),
    ...(sanitizeTopCardCastPermission(seat.temporalAperturePermission)
      ? { temporalAperturePermission: sanitizeTopCardCastPermission(seat.temporalAperturePermission) } : {}),
    ...(Array.isArray(seat.aladdinsLampDrawReplacements)
      ? { aladdinsLampDrawReplacements: seat.aladdinsLampDrawReplacements } : {}),
    ...(seat.pendingAladdinsLampDraw
      ? { pendingAladdinsLampDraw: seat.pendingAladdinsLampDraw }
      : {}),
  }))
}
