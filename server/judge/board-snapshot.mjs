// Compact, strictly redacted board snapshot for the Rules Judge Bot.
// Supports both Private (`viewerSeatId = seat.id`) and Public (`viewerSeatId = null`) scopes.

import { getPlayerStatics } from '../card-rules.mjs'
import { isFaceDownInExile } from '../engine/exile-and-escape-helpers.mjs'
import { getRedactedFaceDownStackLabel } from '../faces/face-down-identity.mjs'
import { deriveCardCharacteristics, withDerivationCache } from '../rules-characteristics.mjs'
import { getPublicStackObject, getPublicTurnState, summarizeAppliedContinuousEffects } from '../table-view.mjs'
import { getPendingInteractions } from '../rules-state/pending-interaction.mjs'
import { hasSummoningSickness } from '../rules-state/serialized-action-helpers.mjs'
import {
  canViewerSeeBattlefieldCardIdentity,
  canViewerSeeExileCardIdentity,
  canViewerSeeLibraryTop,
  canViewerSeeSeatHand,
  canViewerSeeSeatPrivateZones,
  canViewerSeeStackItemIdentity,
  isPublicScope,
} from './visibility.mjs'

function playerNameOf(seats, seatId) {
  const seat = (seats ?? []).find((s) => s.id === seatId)
  return seat?.playerName || (seatId ? `Player ${seatId}` : 'None')
}

function summarizeCounters(card) {
  const out = {}
  if (Number.isInteger(card?.plusOneCounters) && card.plusOneCounters !== 0) out['+1/+1'] = card.plusOneCounters
  if (Number.isInteger(card?.minusOneCounters) && card.minusOneCounters > 0) out['-1/-1'] = card.minusOneCounters
  if (card?.showNumberCounter && Number.isFinite(card?.numberCounter)) out.counter = card.numberCounter
  const named = [
    'defenseCounters', 'fadeCounters', 'timeCounters', 'ageCounters', 'chargeCounters',
    'miningCounters', 'hatchlingCounters', 'luckCounters', 'depletionCounters',
    'levelCounters', 'shieldCounters', 'shadowCounters', 'storageCounters', 'indestructibleCounters',
  ]
  for (const key of named) {
    if (Number.isInteger(card?.[key]) && card[key] > 0) {
      out[key.replace(/Counters$/, '')] = card[key]
    }
  }
  if (card?.counters && typeof card.counters === 'object') {
    for (const [k, v] of Object.entries(card.counters)) {
      if (Number.isInteger(v) && v > 0) out[k] = v
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function summarizeManaPool(seat) {
  const active = {}
  const pool = seat?.manaCounters
  if (pool && typeof pool === 'object') {
    for (const [k, v] of Object.entries(pool)) {
      if (typeof v === 'number' && v > 0) active[k] = v
    }
  }
  const restricted = {}
  if (seat?.restrictedManaCounters && typeof seat.restrictedManaCounters === 'object') {
    for (const [restriction, rPool] of Object.entries(seat.restrictedManaCounters)) {
      if (!rPool || typeof rPool !== 'object') continue
      const activeRestricted = {}
      for (const [k, v] of Object.entries(rPool)) {
        if (typeof v === 'number' && v > 0) activeRestricted[k] = v
      }
      if (Object.keys(activeRestricted).length > 0) {
        restricted[restriction] = activeRestricted
      }
    }
  }
  if (Object.keys(restricted).length > 0) {
    active.restricted = restricted
  }
  return Object.keys(active).length > 0 ? active : undefined
}

function summarizePlayerStatics(seats, turnState, seatId) {
  if (turnState?.rulesEnabled === false) return undefined
  try {
    const statics = getPlayerStatics(seats, turnState, seatId)
    if (!statics) return undefined
    const notes = []
    if (statics.hexproof) notes.push('Player has hexproof')
    if (statics.shroud) notes.push('Player has shroud')
    if (statics.cantGainLife) notes.push('Cannot gain life')
    if (statics.cantPlayLands) notes.push('Cannot play lands')
    if (statics.playLandsFromGraveyard) notes.push('May play lands from graveyard')
    if (statics.castOnlyAsSorcery) notes.push('Can cast spells only as sorceries')
    if (statics.cantSearchLibraries) notes.push('Cannot search libraries')
    if (statics.cantLoseGame) notes.push('Cannot lose the game')
    if (statics.cantWinGame) notes.push('Cannot win the game')
    if (statics.playWithHandRevealed) notes.push('Plays with hand revealed')
    if (Number.isInteger(statics.spellsEachTurnLimit)) notes.push(`Spell limit: ${statics.spellsEachTurnLimit}/turn`)
    if (Number.isInteger(statics.noncreatureSpellsEachTurnLimit)) notes.push(`Noncreature spell limit: ${statics.noncreatureSpellsEachTurnLimit}/turn`)
    if (statics.cantCastFilters?.length > 0) notes.push(`Casting restrictions active (${statics.cantCastFilters.length})`)
    if (statics.cantActivateFilters?.length > 0) notes.push(`Activation restrictions active (${statics.cantActivateFilters.length})`)
    if (statics.attackTaxes?.length > 0) notes.push(`Attack tax active`)
    return notes.length > 0 ? notes : undefined
  } catch {
    return undefined
  }
}

function summarizeBattlefieldCard(card, seat, seats, turnState, viewerSeatId) {
  const identityVisible = canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, seat, card)
  const tapped = (card.rotation ?? 0) !== 0
  const counters = summarizeCounters(card)

  if (!identityVisible) {
    return {
      id: card.id,
      name: 'Face-down creature',
      faceDown: true,
      tapped,
      typeLine: 'Creature',
      power: 2,
      toughness: 2,
      ...(card.isCloakedFaceDown ? { keywords: ['Ward 2'] } : {}),
      ...(counters ? { counters } : {}),
    }
  }

  let derived = null
  let appliedEffects = []
  if (turnState?.rulesEnabled !== false) {
    try {
      derived = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState, { collectAppliedEffects: appliedEffects })
    } catch {
      derived = null
      appliedEffects = []
    }
  }

  const effectsSummary = appliedEffects.length > 0
    ? summarizeAppliedContinuousEffects(appliedEffects, seats).map((e) => e.sourceName ? `${e.sourceName}: ${e.description}` : e.description)
    : undefined
  const sick = hasSummoningSickness(card, turnState, derived)
  const typeLine = derived?.typeLine ?? card.type_line
  const keywords = derived?.keywords ?? card.keywords ?? []
  const colors = derived?.colors ?? card.colors ?? []
  const power = derived?.power ?? (card.power !== undefined && card.power !== null ? Number(card.power) : null)
  const toughness = derived?.toughness ?? (card.toughness !== undefined && card.toughness !== null ? Number(card.toughness) : null)

  return {
    id: card.id,
    name: derived?.name ?? card.name,
    ...(card.isFlipped ? { faceDown: true, faceDownIdentityVisible: true } : {}),
    typeLine,
    tapped,
    ...(sick ? { summoningSick: true } : {}),
    ...(power !== null && toughness !== null && !Number.isNaN(power) && !Number.isNaN(toughness) ? { pt: `${power}/${toughness}` } : {}),
    ...(colors.length > 0 ? { colors } : {}),
    ...(keywords.length > 0 ? { keywords } : {}),
    ...(derived?.abilitiesRemoved ? { abilitiesRemoved: true } : {}),
    ...(counters ? { counters } : {}),
    ...(card.attachedToCardId ? { attachedToCardId: card.attachedToCardId } : {}),
    ...(card.pairedCardId ? { pairedCardId: card.pairedCardId } : {}),
    ...(card.namedCard ? { namedCard: card.namedCard } : {}),
    ...(card.chosenCreatureType ? { chosenCreatureType: card.chosenCreatureType } : {}),
    ...(card.chosenColor ? { chosenColor: card.chosenColor } : {}),
    ...(card.damageMarked > 0 ? { damageMarked: card.damageMarked } : {}),
    ...(effectsSummary?.length ? { activeEffects: effectsSummary } : {}),
  }
}

function summarizePendingChoice(seats, turnState, viewerSeatId) {
  const parts = []
  for (const pending of getPendingInteractions(turnState, seats, { includePregame: true })) {
    switch (pending.kind) {
      case 'keywordChoice':
        parts.push(`${playerNameOf(seats, pending.seatId)} has a pending rules choice (${pending.payload?.kind ?? 'decision'})`)
        break
      case 'rhysticCavePayment':
        parts.push(`${playerNameOf(seats, pending.seatId)} must decide on mana payment`)
        break
      case 'wardPayment':
        parts.push(`${playerNameOf(seats, pending.seatId)} must decide on Ward payment`)
        break
      case 'pregame':
        parts.push(`Pregame window (${pending.payload?.phase ?? 'active'}) awaiting ${playerNameOf(seats, pending.seatId)}`)
        break
      case 'discover':
        parts.push(`${playerNameOf(seats, pending.seatId)} has pending Discover`)
        break
      case 'cascade':
        parts.push(`${playerNameOf(seats, pending.seatId)} has pending Cascade`)
        break
      case 'madness':
        parts.push(`${playerNameOf(seats, pending.seatId)} has pending Madness`)
        break
      case 'landcycling':
        parts.push(`${playerNameOf(seats, pending.seatId)} is resolving landcycling`)
        break
      case 'inspection': {
        const seat = pending.seat ?? (seats ?? []).find((s) => s.id === pending.seatId)
        const rawInspection = seat?.pendingInspection
        const inspectionLabel = typeof rawInspection === 'string' && rawInspection.trim()
          ? rawInspection.trim()
          : (rawInspection?.label ?? rawInspection?.mode ?? 'library inspection')
        const detail = seat && canViewerSeeSeatPrivateZones(seats, turnState, viewerSeatId, seat)
          ? ` (${inspectionLabel})`
          : ''
        parts.push(`${playerNameOf(seats, pending.seatId)} is inspecting cards${detail}`)
        break
      }
      default:
        break
    }
  }
  return parts.length > 0 ? parts : undefined
}

export function buildJudgeBoardSnapshot({
  seats = [],
  turnState = {},
  viewerSeatId = null,
  gameLog = [],
  maxLogEntries = 20,
} = {}) {
  return withDerivationCache(seats, turnState, () => buildJudgeBoardSnapshotUncached({
    seats,
    turnState,
    viewerSeatId,
    gameLog,
    maxLogEntries,
  }))
}

function buildJudgeBoardSnapshotUncached({
  seats = [],
  turnState = {},
  viewerSeatId = null,
  gameLog = [],
  maxLogEntries = 20,
} = {}) {
  const publicOnly = isPublicScope(viewerSeatId)
  const pubTurn = getPublicTurnState(turnState ?? {}, viewerSeatId, seats)

  const rawStack = Array.isArray(turnState?.stack) ? turnState.stack : []
  const stack = rawStack.map((rawItem, index) => {
    const item = getPublicStackObject(rawItem)
    const visible = canViewerSeeStackItemIdentity(seats, turnState, viewerSeatId, item)
    if (!visible) {
      return {
        id: item.id,
        position: index + 1,
        isTop: index === rawStack.length - 1,
        controllerSeatId: item.controllerSeatId,
        controllerName: playerNameOf(seats, item.controllerSeatId),
        label: getRedactedFaceDownStackLabel(item),
        kind: item.kind,
        faceDown: true,
      }
    }
    const formattedTargets = Array.isArray(item.targets) && item.targets.length > 0
      ? item.targets.map((t) => {
          if (t?.cardId) {
            let targetCard = null
            let targetSeat = null
            let targetZone = null
            for (const s of seats ?? []) {
              const bf = (s.battlefieldCards ?? []).find((c) => c.id === t.cardId)
              if (bf) { targetCard = bf; targetSeat = s; targetZone = 'battlefield'; break }
              const gy = (s.graveyardCards ?? []).find((c) => c.id === t.cardId)
              if (gy) { targetCard = gy; targetSeat = s; targetZone = 'graveyard'; break }
              const ex = (s.exileCards ?? []).find((c) => c.id === t.cardId)
              if (ex) { targetCard = ex; targetSeat = s; targetZone = 'exile'; break }
            }
            if (!targetCard) return { cardId: t.cardId }
            const targetVisible = targetZone === 'battlefield'
              ? canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, targetSeat, targetCard)
              : targetZone === 'exile'
                ? canViewerSeeExileCardIdentity(seats, turnState, viewerSeatId, targetCard)
                : true
            return { cardId: t.cardId, ...(targetVisible ? { name: targetCard.name } : {}) }
          }
          if (t?.stackObjectId) {
            const targetStack = rawStack.find((s) => s.id === t.stackObjectId)
            if (!targetStack) return { stackObjectId: t.stackObjectId }
            const targetVisible = canViewerSeeStackItemIdentity(seats, turnState, viewerSeatId, targetStack)
            return {
              stackObjectId: t.stackObjectId,
              label: targetVisible ? targetStack.label : getRedactedFaceDownStackLabel(targetStack),
            }
          }
          const seatId = t?.targetSeatId ?? t?.seatId
          if (typeof seatId === 'number') {
            return { seatId, playerName: playerNameOf(seats, seatId) }
          }
          return t
        })
      : undefined
    return {
      id: item.id,
      position: index + 1,
      isTop: index === rawStack.length - 1,
      controllerSeatId: item.controllerSeatId,
      controllerName: playerNameOf(seats, item.controllerSeatId),
      label: item.label ?? item.cardSnapshot?.name ?? 'Stack object',
      kind: item.kind,
      sourceCardId: item.sourceCardId ?? item.cardSnapshot?.id ?? null,
      ...(formattedTargets ? { targets: formattedTargets } : {}),
      ...(item.targetCardId ? { targetCardId: item.targetCardId } : {}),
      ...(item.targetSeatId ? { targetSeatId: item.targetSeatId } : {}),
      ...(Array.isArray(item.targetCardIds) && item.targetCardIds.length > 0 ? { targetCardIds: item.targetCardIds } : {}),
      ...(Array.isArray(item.targetSeatIds) && item.targetSeatIds.length > 0 ? { targetSeatIds: item.targetSeatIds } : {}),
    }
  })

  const seatSummaries = (seats ?? []).map((seat) => {
    const canSeeHand = canViewerSeeSeatHand(seats, turnState, viewerSeatId, seat)
    const canSeeTop = canViewerSeeLibraryTop(seats, turnState, viewerSeatId, seat)
    const handCards = seat.handCards ?? []
    const mainDeck = seat.mainDeck ?? []
    const deckCount = Array.isArray(mainDeck) ? mainDeck.length : (seat.deckCount ?? 0)
    const topCard = canSeeTop && Array.isArray(mainDeck) && mainDeck.length > 0 ? mainDeck[mainDeck.length - 1] : null

    const exile = (seat.exileCards ?? []).map((card) => {
      const visible = canViewerSeeExileCardIdentity(seats, turnState, viewerSeatId, card)
      const faceDown = isFaceDownInExile(card)
      if (!visible) {
        return {
          id: card.id,
          name: 'Face-down exiled card',
          faceDown: true,
          ...(card.hideawaySourceCardId ? { linkedHideawaySourceCardId: card.hideawaySourceCardId } : {}),
        }
      }
      return {
        id: card.id,
        name: card.name,
        ...(faceDown ? { faceDown: true, faceDownIdentityVisible: true } : {}),
        ...(card.hideawaySourceCardId ? { linkedHideawaySourceCardId: card.hideawaySourceCardId } : {}),
        ...(card.exiledWithCardId ? { exiledWithCardId: card.exiledWithCardId } : {}),
      }
    })

    const counters = {}
    if ((seat.poisonCounters ?? 0) > 0) counters.poison = seat.poisonCounters
    if ((seat.energyCounters ?? 0) > 0) counters.energy = seat.energyCounters
    if ((seat.experienceCounters ?? 0) > 0) counters.experience = seat.experienceCounters
    if ((seat.radCounters ?? 0) > 0) counters.rad = seat.radCounters
    if ((seat.speed ?? 0) > 0) counters.speed = seat.speed

    const manaPool = summarizeManaPool(seat)
    const activeStatics = summarizePlayerStatics(seats, turnState, seat.id)

    return {
      seatId: seat.id,
      playerName: playerNameOf(seats, seat.id),
      isViewer: !publicOnly && seat.id === viewerSeatId,
      isEliminated: seat.isEliminated === true,
      lifeTotal: seat.lifeTotal ?? 20,
      ...(Object.keys(counters).length > 0 ? { counters } : {}),
      ...(manaPool ? { manaPool } : {}),
      handCount: handCards.length,
      ...(canSeeHand ? {
        hand: handCards.map((c) => ({
          id: c.id,
          name: c.name,
          manaCost: c.mana_cost ?? undefined,
          typeLine: c.type_line ?? undefined,
        })),
      } : {}),
      deckCount,
      ...(topCard ? { libraryTopCard: { id: topCard.id, name: topCard.name, typeLine: topCard.type_line } } : {}),
      battlefield: (seat.battlefieldCards ?? []).map((card) => summarizeBattlefieldCard(card, seat, seats, turnState, viewerSeatId)),
      graveyard: (seat.graveyardCards ?? []).map((c) => ({ id: c.id, name: c.name, typeLine: c.type_line })),
      exile,
      ...(seat.commanderCard ? { commander: { id: seat.commanderCard.id, name: seat.commanderCard.name } } : {}),
      ...(seat.partnerCommanderCard ? { partnerCommander: { id: seat.partnerCommanderCard.id, name: seat.partnerCommanderCard.name } } : {}),
      ...(seat.companionCard ? { companion: { id: seat.companionCard.id, name: seat.companionCard.name } } : {}),
      ...(activeStatics ? { activeStatics } : {}),
    }
  })

  const pendingChoices = summarizePendingChoice(seats, turnState, viewerSeatId)
  const rawAttackers = Array.isArray(turnState?.attackers) && turnState.attackers.length > 0
    ? turnState.attackers
    : Array.isArray(turnState?.combat?.attackers) ? turnState.combat.attackers : []
  const combatAttackers = rawAttackers.length > 0
    ? rawAttackers.map((a) => ({
        attackerCardId: a.cardId ?? a.attackerCardId,
        defenderSeatId: a.defenderSeatId,
        defenderCardId: a.defenderCardId ?? null,
        blockerCardIds: Array.isArray(a.blockerIds) ? a.blockerIds : Array.isArray(a.blockers) ? a.blockers : [],
      }))
    : undefined

  const recentLog = Array.isArray(gameLog)
    ? gameLog.slice(-Math.max(0, maxLogEntries)).map((entry) => ({
        turn: entry.turnNumber ?? null,
        message: entry.message,
      }))
    : []

  return {
    scope: publicOnly ? 'public' : 'private',
    viewerSeatId: publicOnly ? null : viewerSeatId,
    viewerPlayerName: publicOnly ? null : playerNameOf(seats, viewerSeatId),
    turn: {
      turnNumber: pubTurn.turnNumber ?? 1,
      activeSeatId: pubTurn.activeSeatId ?? null,
      activePlayerName: playerNameOf(seats, pubTurn.activeSeatId),
      phase: pubTurn.phase ?? null,
      step: pubTurn.step ?? null,
      prioritySeatId: pubTurn.prioritySeatId ?? null,
      priorityPlayerName: playerNameOf(seats, pubTurn.prioritySeatId),
      rulesEnabled: pubTurn.rulesEnabled !== false,
      combatRulesEnabled: pubTurn.combatRulesEnabled !== false,
      landsPlayedThisTurn: Number.isSafeInteger(pubTurn.landPlaysThisTurn)
        ? pubTurn.landPlaysThisTurn
        : (pubTurn.landPlayUsedThisTurn ? 1 : 0),
      spellCastCountsBySeatThisTurn: pubTurn.spellCastCountsBySeatThisTurn ?? undefined,
      ...(pendingChoices ? { pendingChoices } : {}),
      ...(pubTurn.pregameStatus ? { pregameStatus: pubTurn.pregameStatus } : {}),
      ...(combatAttackers?.length ? { combatAttackers } : {}),
    },
    stack,
    seats: seatSummaries,
    recentLog,
  }
}
