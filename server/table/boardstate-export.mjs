import { getRedactedFaceDownStackLabel, isFaceDownStackItem } from '../faces/face-down-identity.mjs'
import { deriveCardCharacteristics, withDerivationCache } from '../rules-characteristics.mjs'
import { getPendingInteractions } from '../rules-state/pending-interaction.mjs'
import { summarizeAppliedContinuousEffects } from '../table-view.mjs'
import { isCardFaceDown } from '../view/visibility-rules.mjs'
import { importBoardstateIntoContext } from './boardstate-import.mjs'
import {
  collectHiddenCardIdentitySets,
  sanitizeForJson,
  sanitizePhasedGroupsForExport,
  sanitizeSeatForExport,
  sanitizeTurnStateForExport,
  scrubPendingChoicePayload,
  toCompactCardSpec,
} from './boardstate-redaction.mjs'

export { importBoardstateIntoContext, isCardFaceDown }

export const BOARDSTATE_EXPORT_FORMAT = 'the-mill-boardstate-export'
export const BOARDSTATE_EXPORT_SCHEMA_VERSION = 2

function buildReplayableSeedState(seats, turnState, gameLog, cardCatalog, hiddenIdentity = null) {
  return sanitizeForJson({
    reset: true,
    preserveClaims: false,
    seats: (seats ?? []).map((seat) => ({
      id: seat.id,
      occupied: Boolean(seat.resumeToken || seat.ownerSocketId),
      playerName: seat.playerName ?? null,
      playerId: seat.playerId ?? null,
      autoPassEnabled: seat.autoPassEnabled === true,
      lifeTotal: seat.lifeTotal,
      poisonCounters: seat.poisonCounters ?? 0,
      energyCounters: seat.energyCounters ?? 0,
      ticketCounters: seat.ticketCounters ?? 0,
      ...(Array.isArray(seat.stickerSheets) && seat.stickerSheets.length > 0 ? { stickerSheets: [...seat.stickerSheets] } : {}),
      speed: seat.speed ?? 0,
      isEliminated: seat.isEliminated === true,
      hasCityBlessing: seat.hasCityBlessing === true,
      openingHandLockedIn: seat.openingHandLockedIn === true,
      commanderCount: seat.commanderCount ?? 0,
      commanderCastCounts: seat.commanderCastCounts ?? {},
      partnerCount: seat.partnerCount ?? 0,
      manaCounters: seat.manaCounters ?? { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      commanderDamage: seat.commanderDamage ?? {},
      ...(seat.commanderDamageByCardId && typeof seat.commanderDamageByCardId === 'object'
        && Object.keys(seat.commanderDamageByCardId).length > 0
        ? { commanderDamageByCardId: seat.commanderDamageByCardId }
        : {}),
      commanderCard: seat.commanderCard ? toCompactCardSpec(seat.commanderCard, cardCatalog) : null,
      partnerCommanderCard: seat.partnerCommanderCard ? toCompactCardSpec(seat.partnerCommanderCard, cardCatalog) : null,
      companionCard: seat.companionCard ? toCompactCardSpec(seat.companionCard, cardCatalog) : null,
      mainDeck: (seat.mainDeck ?? []).map((c) => toCompactCardSpec(c, cardCatalog, true)).filter(Boolean),
      handCards: (seat.handCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog, true)).filter(Boolean),
      battlefieldCards: (seat.battlefieldCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog)).filter(Boolean),
      graveyardCards: (seat.graveyardCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog)).filter(Boolean),
      exileCards: (seat.exileCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog)).filter(Boolean),
      sideboardCards: (seat.sideboardCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog, true)).filter(Boolean),
      attractionPile: (seat.attractionPile ?? []).map((c) => toCompactCardSpec(c, cardCatalog, true)).filter(Boolean),
      junkyardCards: (seat.junkyardCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog)).filter(Boolean),
      ...(seat.lastAttractionRoll ? { lastAttractionRoll: seat.lastAttractionRoll } : {}),
      contraptionPile: (seat.contraptionPile ?? []).map((c) => toCompactCardSpec(c, cardCatalog, true)).filter(Boolean),
      scrapyardCards: (seat.scrapyardCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog)).filter(Boolean),
      ...(Number.isSafeInteger(seat.crankSprocket) ? { crankSprocket: seat.crankSprocket } : {}),
      phasedOutPermanentGroups: sanitizePhasedGroupsForExport(seat.phasedOutPermanentGroups, cardCatalog),
    })),
    turnState: sanitizeTurnStateForExport(turnState, cardCatalog, hiddenIdentity),
    gameLog: Array.isArray(gameLog) ? gameLog : [],
  })
}

function buildDerivedDiagnostics(seats, turnState, hiddenIdentity = null, cardCatalog = null) {
  const battlefield = []
  let pendingInteractions = []
  const hiddenIds = hiddenIdentity?.hiddenIds ?? new Set()
  const hiddenNames = hiddenIdentity?.hiddenNames ?? new Set()

  try {
    const rawPending = sanitizeForJson(
      getPendingInteractions(turnState, seats, { includePregame: true }),
    )
    pendingInteractions = Array.isArray(rawPending)
      ? rawPending.map((item) => scrubPendingChoicePayload(item, hiddenIds, hiddenNames, cardCatalog))
      : rawPending
  } catch (error) {
    pendingInteractions = [{ error: error instanceof Error ? error.message : String(error) }]
  }

  withDerivationCache(seats, turnState, () => {
    for (const seat of seats ?? []) {
      for (const card of seat.battlefieldCards ?? []) {
        const faceDown = isCardFaceDown(card)
        const isRulesFaceDown = card.isMorphedFaceDown === true
          || card.isDisguisedFaceDown === true
          || card.isCloakedFaceDown === true
          || card.isManifestedFaceDown === true
          || card.isIllusionaryMaskFaceDown === true
          || card.isArtifactCreature55FaceDown === true
        const isManualFaceDown = faceDown && !isRulesFaceDown
        const appliedEffects = []
        let derived = null
        let derivationError = null
        if (turnState?.rulesEnabled !== false && !isManualFaceDown) {
          try {
            derived = deriveCardCharacteristics(
              card,
              turnState?.continuousEffects ?? [],
              seats,
              turnState,
              { collectAppliedEffects: appliedEffects },
            )
          } catch (error) {
            derivationError = error instanceof Error ? error.message : String(error)
          }
        }
        const effectsSummary = appliedEffects.length > 0
          ? summarizeAppliedContinuousEffects(appliedEffects, seats)
          : []
        battlefield.push(sanitizeForJson({
          cardId: card.id,
          seatId: seat.id,
          name: faceDown ? 'Face-down permanent' : (derived?.name ?? card.name),
          printedName: faceDown ? 'Face-down permanent' : card.name,
          tapped: (card.rotation ?? 0) !== 0,
          ...(faceDown ? { faceDown: true } : {}),
          typeLine: isManualFaceDown ? 'Creature' : (derived?.typeLine ?? (faceDown ? 'Creature' : (card.type_line ?? ''))),
          ...(!isManualFaceDown && derived?.power !== undefined && derived?.power !== null ? { power: derived.power } : {}),
          ...(!isManualFaceDown && derived?.toughness !== undefined && derived?.toughness !== null ? { toughness: derived.toughness } : {}),
          keywords: isManualFaceDown ? [] : (derived?.keywords ?? (faceDown ? [] : (card.keywords ?? []))),
          colors: isManualFaceDown ? [] : (derived?.colors ?? (faceDown ? [] : (card.colors ?? []))),
          ...(derived?.abilitiesRemoved ? { abilitiesRemoved: true } : {}),
          ...(card.damageMarked > 0 ? { damageMarked: card.damageMarked } : {}),
          ...(card.attachedToCardId ? { attachedToCardId: card.attachedToCardId } : {}),
          ...(effectsSummary.length > 0 ? { appliedEffects: effectsSummary } : {}),
          ...(derivationError ? { derivationError } : {}),
        }))
      }
    }
  })

  return {
    battlefield,
    pendingInteractions,
  }
}

function buildSummary(seats, turnState, derived) {
  const stack = Array.isArray(turnState?.stack) ? turnState.stack : []
  return sanitizeForJson({
    turnNumber: turnState?.turnNumber ?? 0,
    step: turnState?.step ?? null,
    activeSeatId: turnState?.activeSeatId ?? null,
    prioritySeatId: turnState?.prioritySeatId ?? null,
    rulesEnabled: turnState?.rulesEnabled === true,
    gameStarted: turnState?.gameStarted === true,
    mulliganWindowOpen: turnState?.mulliganWindowOpen === true,
    gameOver: turnState?.gameOver === true,
    winnerSeatId: turnState?.winnerSeatId ?? null,
    stackCount: stack.length,
    stackItems: stack.map((item) => ({
      id: item?.id ?? null,
      kind: item?.kind ?? null,
      label: isFaceDownStackItem(item)
        ? getRedactedFaceDownStackLabel(item)
        : (item?.label ?? item?.cardSnapshot?.name ?? null),
      controllerSeatId: item?.controllerSeatId ?? null,
      sourceCardId: item?.sourceCardId ?? null,
    })),
    pendingInteractionCount: Array.isArray(derived.pendingInteractions) ? derived.pendingInteractions.length : 0,
    seats: (seats ?? []).map((seat) => ({
      id: seat.id,
      playerName: seat.playerName ?? null,
      occupied: Boolean(seat.resumeToken || seat.ownerSocketId),
      connected: Boolean(seat.ownerSocketId),
      isAi: seat.isAi === true,
      aiDifficulty: seat.isAi === true ? (seat.aiConfig?.difficulty ?? null) : null,
      isEliminated: seat.isEliminated === true,
      lifeTotal: seat.lifeTotal,
      poisonCounters: seat.poisonCounters ?? 0,
      energyCounters: seat.energyCounters ?? 0,
      counts: {
        library: seat.mainDeck?.length ?? 0,
        hand: seat.handCards?.length ?? 0,
        battlefield: seat.battlefieldCards?.length ?? 0,
        graveyard: seat.graveyardCards?.length ?? 0,
        exile: seat.exileCards?.length ?? 0,
        sideboard: seat.sideboardCards?.length ?? 0,
      },
      hasPendingChoice: Boolean(
        seat.pendingRulesChoice
        || seat.pendingDiscover
        || seat.pendingCascade
        || seat.pendingMadness
        || seat.pendingLandcycling
        || seat.pendingInspection,
      ),
    })),
  })
}

export function buildBoardstateExportFilename(exportData) {
  const turnNumber = Number.isSafeInteger(exportData?.summary?.turnNumber)
    ? exportData.summary.turnNumber
    : 0
  const iso = typeof exportData?.exportedAt === 'string'
    ? exportData.exportedAt
    : new Date().toISOString()
  const compactTimestamp = iso.replace(/[:.]/g, '-').replace(/Z$/, 'Z')
  return `mtg-boardstate-t${turnNumber}-${compactTimestamp}.json`
}

export function buildBoardstateExport(ctx, options = {}) {
  const seats = ctx.seats ?? []
  const turnState = typeof ctx.getTurnState === 'function' ? ctx.getTurnState() : (ctx.turnState ?? {})
  const gameLog = Array.isArray(ctx.log?.gameLog) ? ctx.log.gameLog : []
  const cardCatalog = ctx.cardCatalog ?? null
  const frontendVersion = typeof options.frontendVersion === 'string' && options.frontendVersion.trim().length > 0
    ? options.frontendVersion.trim().slice(0, 40)
    : undefined
  const exportedAt = new Date().toISOString()

  const hiddenIdentity = collectHiddenCardIdentitySets(seats, turnState)
  const derived = buildDerivedDiagnostics(seats, turnState, hiddenIdentity, cardCatalog)
  const summary = buildSummary(seats, turnState, derived)
  const sanitizedSeats = seats.map((seat) => sanitizeSeatForExport(seat, cardCatalog, hiddenIdentity))
  const sanitizedTurnState = sanitizeTurnStateForExport(turnState, cardCatalog, hiddenIdentity)
  const sanitizedGameLog = sanitizeForJson(gameLog)
  const seedStatePayload = buildReplayableSeedState(seats, turnState, gameLog, cardCatalog, hiddenIdentity)

  return {
    format: BOARDSTATE_EXPORT_FORMAT,
    schemaVersion: BOARDSTATE_EXPORT_SCHEMA_VERSION,
    exportedAt,
    versions: {
      backend: ctx.backendVersion ?? 'unknown',
      ...(frontendVersion ? { frontend: frontendVersion } : {}),
    },
    summary,
    derived,
    turnState: sanitizedTurnState,
    seats: sanitizedSeats,
    gameLog: sanitizedGameLog,
    seedStatePayload,
  }
}
